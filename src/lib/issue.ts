import { toInteger } from './amount.ts';
import { DIRECT_BATCH, PROPOSAL_BATCH } from './chunk.ts';
import { errorMessage } from './errors.ts';
import { expirationError } from './expiration.ts';
import type { ChainReader } from './node.ts';
import { PLACEHOLDER_ACCOUNT, proposalCreateOperation, type Operation } from './ops.ts';

export const ISSUE_ROW_LIMIT = 10000;
export const ZERO_FEE = { amount: 0, asset_id: '1.3.0' };

const ACCOUNT_ID = /^1\.2\.(?:0|[1-9]\d*)$/;
const ACCOUNT_NAME = /^[a-z][a-z0-9.-]{0,62}$/;
const ASSET_ID = /^1\.3\.(?:0|[1-9]\d*)$/;
const MEMO_MAX = 2048;
const ACCOUNT_HEADERS = new Set(['account', 'to', 'recipient', '账户', '账号', '收款', '收款账户', '收款账号']);
const AMOUNT_HEADERS = new Set(['amount', 'qty', 'quantity', '金额', '数量']);
const MEMO_HEADERS = new Set(['memo', 'note', '备注', '附言']);

export type IssueDraft = { line: number; account: string; amount: string; memo: string };
export type IssueRow = IssueDraft & {
  status: 'ok' | 'error';
  message: string;
  accountId?: string;
  accountName?: string;
  amountInt?: string;
};

export const ISSUE_TEXT: Record<string, [string, string]> = {
  empty: ['没有发行数据。', 'There is nothing to issue.'],
  delimiter: ['没有找到分隔符。请使用逗号、分号或制表符。', 'No delimiter found. Use commas, semicolons, or tabs.'],
  quotes: ['CSV 里有未闭合的引号。', 'The CSV has an unclosed quote.'],
  header_only: ['只有表头，没有发行数据。', 'The file has a header but no rows.'],
  columns: ['没有表头时请按 account,amount,memo 排列，memo 可以省略。', 'Without a header, use account, amount, memo. Memo can be omitted.'],
  too_many: [`一次最多 ${ISSUE_ROW_LIMIT} 行。`, `At most ${ISSUE_ROW_LIMIT} rows.`],
  account_missing: ['缺少收款账户。', 'Missing account.'],
  account_format: ['账户格式不正确。', 'Invalid account.'],
  account_unknown: ['账户不存在。', 'Account not found.'],
  memo: ['备注超过 2048 字节。', 'Memo is longer than 2048 bytes.'],
  amount: ['金额必须大于 0。', 'Amount must be greater than 0.'],
  supply: ['超过剩余可发行量。', 'This exceeds the remaining supply.'],
  asset: ['资产编号必须是 1.3.x。', 'The asset id must be 1.3.x.'],
  issuer: ['发行者必须是 1.2.x。', 'The issuer must be 1.2.x.'],
  batch: [`直接发行一笔交易最多 ${DIRECT_BATCH} 笔。`, `One issue transaction holds at most ${DIRECT_BATCH} rows.`],
  proposal_batch: [`一个提案最多 ${PROPOSAL_BATCH} 笔发行。`, `One proposal holds at most ${PROPOSAL_BATCH} issues.`],
  none: ['没有可以发行的行。', 'There is nothing to issue.'],
};

export function issueText(lang: 'zh' | 'en', code: string): string {
  const known = ISSUE_TEXT[code];
  if (!known) return code;
  return lang === 'en' ? known[1] : known[0];
}

function memoBytes(memo: string): number {
  return new TextEncoder().encode(memo).length;
}

function detectDelimiter(line: string): string | null {
  const candidates = [',', '\t', ';', '，'];
  let best: string | null = null;
  let bestCount = 0;
  for (const delimiter of candidates) {
    let count = 0;
    let quoted = false;
    for (let index = 0; index < line.length; index += 1) {
      const char = line[index];
      if (char === '"') quoted = !quoted;
      else if (!quoted && char === delimiter) count += 1;
    }
    if (count > bestCount) {
      best = delimiter;
      bestCount = count;
    }
  }
  return best;
}

function parseTable(text: string, delimiter: string): { rows: { line: number; values: string[] }[]; error?: string } {
  const rows: { line: number; values: string[] }[] = [];
  let values: string[] = [];
  let cell = '';
  let line = 1;
  let rowLine = 1;
  let quoted = false;
  const pushCell = () => {
    values.push(cell.trim());
    cell = '';
  };
  const pushRow = () => {
    pushCell();
    if (values.some((value) => value !== '')) rows.push({ line: rowLine, values });
    values = [];
    rowLine = line;
  };
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (char === '"') {
      if (quoted && text[index + 1] === '"') {
        cell += '"';
        index += 1;
      } else quoted = !quoted;
    } else if (!quoted && char === delimiter) pushCell();
    else if (!quoted && (char === '\n' || char === '\r')) {
      if (char === '\r' && text[index + 1] === '\n') index += 1;
      line += 1;
      pushRow();
      rowLine = line;
    } else cell += char;
  }
  if (quoted) return { rows, error: 'quotes' };
  if (cell !== '' || values.length > 0) pushRow();
  return { rows };
}

function headerMap(values: string[]): { account: number; amount: number; memo: number } | null {
  const keys = values.map((value) => value.trim().toLowerCase());
  const account = keys.findIndex((key) => ACCOUNT_HEADERS.has(key));
  const amount = keys.findIndex((key) => AMOUNT_HEADERS.has(key));
  if (account < 0 || amount < 0) return null;
  const memo = keys.findIndex((key) => MEMO_HEADERS.has(key));
  return { account, amount, memo };
}

export function parseIssueList(text: string): { ok: true; rows: IssueDraft[] } | { ok: false; error: string } {
  const source = text.replace(/^\uFEFF/, '').trim();
  if (!source) return { ok: false, error: 'empty' };
  const first = source.split(/\r?\n/).find((line) => line.trim()) ?? '';
  const delimiter = detectDelimiter(first);
  if (!delimiter) return { ok: false, error: 'delimiter' };
  const table = parseTable(source, delimiter);
  if (table.error) return { ok: false, error: table.error };
  if (table.rows.length === 0) return { ok: false, error: 'empty' };
  const header = headerMap(table.rows[0].values);
  const body = header ? table.rows.slice(1) : table.rows;
  if (body.length === 0) return { ok: false, error: 'header_only' };
  if (body.length > ISSUE_ROW_LIMIT) return { ok: false, error: 'too_many' };
  const rows: IssueDraft[] = [];
  for (const record of body) {
    const values = record.values;
    if (!header && (values.length < 2 || values.length > 3)) return { ok: false, error: 'columns' };
    const account = header ? (values[header.account] ?? '') : values[0];
    const amount = header ? (values[header.amount] ?? '') : values[1];
    const memo = header ? (header.memo >= 0 ? values[header.memo] ?? '' : '') : (values[2] ?? '');
    rows.push({ line: record.line, account: account.trim(), amount: amount.trim(), memo: memo.trim() });
  }
  return { ok: true, rows };
}

function bad(draft: IssueDraft, message: string): IssueRow {
  return { ...draft, status: 'error', message };
}

export function inspectIssueRow(draft: IssueDraft): IssueRow {
  const memo = draft.memo.trim();
  if (memo && memoBytes(memo) > MEMO_MAX) return bad(draft, 'memo');
  const raw = draft.account.trim();
  if (!raw) return bad(draft, 'account_missing');
  const account = ACCOUNT_ID.test(raw) ? raw : raw.toLowerCase();
  if (!ACCOUNT_ID.test(account) && !ACCOUNT_NAME.test(account)) return bad({ ...draft, account: raw }, 'account_format');
  if (!draft.amount.trim()) return bad({ ...draft, account }, 'amount');
  return { ...draft, account, memo, status: 'ok', message: '' };
}

export function applyPrecision(row: IssueRow, precision: number): IssueRow {
  if (row.status !== 'ok') return row;
  try {
    const amountInt = toInteger(row.amount, precision);
    return { ...row, amountInt, message: '' };
  } catch (error) {
    return { ...row, status: 'error', message: errorMessage(error) };
  }
}

export function remainingSupply(maxSupply: bigint, currentSupply: bigint): bigint {
  return currentSupply >= maxSupply ? 0n : maxSupply - currentSupply;
}

export function applySupplyCap(rows: readonly IssueRow[], remaining: bigint): IssueRow[] {
  let used = 0n;
  return rows.map((row) => {
    if (row.status !== 'ok' || !row.amountInt) return row;
    const amount = BigInt(row.amountInt);
    if (used + amount > remaining) return { ...row, status: 'error', message: 'supply' };
    used += amount;
    return row;
  });
}

export async function resolveIssueAccounts(reader: ChainReader, rows: readonly IssueRow[]): Promise<IssueRow[]> {
  const keys = [...new Set(rows.filter((row) => row.status === 'ok').map((row) => row.account))];
  const found = new Map<string, { id: string; name: string }>();
  for (let index = 0; index < keys.length; index += 80) {
    const slice = keys.slice(index, index + 80);
    const result = await reader.call('get_accounts', [slice, false]);
    if (!Array.isArray(result)) throw new Error('节点返回的数据无法识别');
    slice.forEach((key, item) => {
      const object = result[item] as { id?: unknown; name?: unknown } | null;
      if (object?.id && object.name) found.set(key, { id: String(object.id), name: String(object.name) });
    });
  }
  return rows.map((row) => {
    if (row.status !== 'ok') return row;
    const account = found.get(row.account);
    if (!account) return { ...row, status: 'error', message: 'account_unknown' };
    return { ...row, accountId: account.id, accountName: account.name };
  });
}

function payerOf(account: string, allowPlaceholder: boolean): string | null {
  if (ACCOUNT_ID.test(account)) return account;
  if (allowPlaceholder && (account === '' || account === PLACEHOLDER_ACCOUNT)) return PLACEHOLDER_ACCOUNT;
  return null;
}

export function buildAssetIssue(input: {
  issuer: string;
  allowPlaceholder: boolean;
  assetId: string;
  to: string;
  amount: string;
  memo?: string;
}): { ok: true; operation: Operation } | { ok: false; errors: string[] } {
  const errors: string[] = [];
  const issuer = payerOf(input.issuer, input.allowPlaceholder);
  if (!issuer) errors.push('issuer');
  if (!ASSET_ID.test(input.assetId)) errors.push('asset');
  if (!ACCOUNT_ID.test(input.to)) errors.push('account_format');
  if (!/^[1-9]\d*$/.test(input.amount)) errors.push('amount');
  const memo = input.memo?.trim() ?? '';
  if (memo && memoBytes(memo) > MEMO_MAX) errors.push('memo');
  if (errors.length > 0 || !issuer) return { ok: false, errors };
  const body: Record<string, unknown> = {
    fee: { ...ZERO_FEE },
    issuer,
    asset_to_issue: { amount: input.amount, asset_id: input.assetId },
    issue_to_account: input.to,
    extensions: [],
  };
  if (memo) body.memo = memo;
  return { ok: true, operation: ['asset_issue', body] };
}

export function buildIssueOperations(input: {
  issuer: string;
  allowPlaceholder: boolean;
  assetId: string;
  rows: readonly IssueRow[];
  limit?: number;
}): { ok: true; operations: Operation[] } | { ok: false; errors: string[] } {
  const limit = input.limit ?? DIRECT_BATCH;
  const ready = input.rows.filter((row) => row.status === 'ok' && row.accountId && row.amountInt);
  if (ready.length === 0) return { ok: false, errors: ['none'] };
  if (ready.length > limit) return { ok: false, errors: ['batch'] };
  const operations: Operation[] = [];
  for (const row of ready) {
    const built = buildAssetIssue({
      issuer: input.issuer,
      allowPlaceholder: input.allowPlaceholder,
      assetId: input.assetId,
      to: row.accountId ?? '',
      amount: row.amountInt ?? '',
      memo: row.memo,
    });
    if (!built.ok) return built;
    operations.push(built.operation);
  }
  return { ok: true, operations };
}

export function buildIssueProposal(input: {
  feePayer: string;
  allowPlaceholder: boolean;
  issuer: string;
  assetId: string;
  rows: readonly IssueRow[];
  expiration: string;
  now?: number;
}): { ok: true; operation: Operation } | { ok: false; errors: string[] } {
  const payer = payerOf(input.feePayer, input.allowPlaceholder);
  if (!payer) return { ok: false, errors: ['issuer'] };
  const ready = input.rows.filter((row) => row.status === 'ok' && row.accountId && row.amountInt);
  if (ready.length > PROPOSAL_BATCH) return { ok: false, errors: ['proposal_batch'] };
  const built = buildIssueOperations({
    issuer: input.issuer,
    allowPlaceholder: input.allowPlaceholder,
    assetId: input.assetId,
    rows: ready,
    limit: PROPOSAL_BATCH,
  });
  if (!built.ok) return built;
  const expirationProblem = expirationError(input.expiration, input.now);
  if (expirationProblem) return { ok: false, errors: [expirationProblem] };
  return { ok: true, operation: proposalCreateOperation(payer, input.expiration, built.operations) };
}
