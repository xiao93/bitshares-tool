import { amountFailure, formatInteger, normalizeAmount, toInteger } from './amount.ts';
import { WALLET_OPS_PER_LEVEL } from './chunk.ts';
import { errorMessage } from './errors.ts';
import type { ParsedRow } from './csv.ts';
import type { ChainReader } from './node.ts';

export type RowStatus = 'checking' | 'ok' | 'error';

export type ResolvedRow = ParsedRow & {
  status: RowStatus;
  message: string;
  toId?: string;
  toName?: string;
  assetId?: string;
  assetSymbol?: string;
  precision?: number;
  amountInt?: string;
  amountDisplay?: string;
  chunk?: number;
};

export type AssetTotal = {
  assetId: string;
  symbol: string;
  precision: number;
  amountInt: string;
  display: string;
  count: number;
};

const ACCOUNT_ID = /^1\.2\.(?:0|[1-9]\d*)$/;
const ASSET_ID = /^1\.3\.(?:0|[1-9]\d*)$/;
const ACCOUNT_NAME = /^[a-z][a-z0-9.-]{0,62}$/;
const ASSET_SYMBOL = /^[A-Z][A-Z0-9.]{0,31}$/;
const MEMO_MAX_BYTES = 2048;
const BATCH = 80;

type AccountRecord = { id: string; name: string };
type AssetRecord = { id: string; symbol: string; precision: number };

type Draft = {
  row: ParsedRow;
  error?: string;
  amount?: string;
  toQuery?: string;
  assetQuery?: string;
};

function memoBytes(memo: string): number {
  return new TextEncoder().encode(memo).length;
}

function inspect(row: ParsedRow): Draft {
  const memo = row.memo.trim();
  const amountError = amountFailure(row.amount);
  if (!row.to.trim()) return { row, error: '缺少收款账户' };
  if (amountError) return { row, error: amountError };
  if (memo && memoBytes(memo) > MEMO_MAX_BYTES) return { row, error: '备注超过 2048 字节' };

  const toRaw = row.to.trim();
  let toQuery: string;
  if (ACCOUNT_ID.test(toRaw)) toQuery = toRaw;
  else {
    const name = toRaw.toLowerCase();
    if (!ACCOUNT_NAME.test(name)) return { row, error: `账户格式不正确：${toRaw}` };
    toQuery = name;
  }

  const assetRaw = row.asset.trim();
  let assetQuery: string;
  if (!assetRaw) assetQuery = '1.3.0';
  else if (ASSET_ID.test(assetRaw)) assetQuery = assetRaw;
  else {
    const symbol = assetRaw.toUpperCase();
    if (!ASSET_SYMBOL.test(symbol)) return { row, error: `资产格式不正确：${assetRaw}` };
    assetQuery = symbol;
  }

  return { row: { ...row, to: toRaw, amount: row.amount.trim(), asset: assetRaw, memo }, amount: normalizeAmount(row.amount) ?? undefined, toQuery, assetQuery };
}

function unique(values: string[]): string[] {
  return [...new Set(values)];
}

export async function lookupAccount(reader: ChainReader, input: string): Promise<{ id: string; name: string }> {
  const raw = input.trim();
  if (!raw) throw new Error('请填写转出账户');
  const key = ACCOUNT_ID.test(raw) ? raw : raw.toLowerCase();
  if (!ACCOUNT_ID.test(key) && !ACCOUNT_NAME.test(key)) throw new Error(`账户格式不正确：${raw}`);
  const result = await reader.call('get_accounts', [[key], false]);
  const object = Array.isArray(result) ? result[0] : null;
  if (!object || typeof object !== 'object' || !('id' in object) || !('name' in object) || !object.id || !object.name) {
    throw new Error(`账户不存在：${raw}`);
  }
  return { id: String(object.id), name: String(object.name) };
}

export function assignChunks(rows: ResolvedRow[], size = WALLET_OPS_PER_LEVEL): ResolvedRow[] {
  let chunk = 0;
  let used = 0;
  return rows.map((row) => {
    if (row.status !== 'ok') return { ...row, chunk: undefined };
    if (used === 0 || used >= size) {
      chunk += 1;
      used = 0;
    }
    used += 1;
    return { ...row, chunk };
  });
}

export function localPreview(rows: ParsedRow[]): ResolvedRow[] {
  return assignChunks(
    rows.map((row) => {
      const draft = inspect(row);
      if (draft.error) return { ...draft.row, status: 'error', message: draft.error };
      return { ...draft.row, status: 'checking', message: '正在核对' };
    }),
  );
}

function readObject(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== 'object') return null;
  return value as Record<string, unknown>;
}

async function fetchMap(
  reader: ChainReader,
  method: string,
  keys: string[],
  pick: (key: string, value: unknown) => void,
): Promise<void> {
  for (let index = 0; index < keys.length; index += BATCH) {
    const slice = keys.slice(index, index + BATCH);
    const result = await reader.call(method, [slice, false]);
    if (!Array.isArray(result)) throw new Error('节点返回的数据无法识别');
    slice.forEach((key, itemIndex) => pick(key, result[itemIndex]));
  }
}

export async function resolveRows(reader: ChainReader, rows: ParsedRow[]): Promise<ResolvedRow[]> {
  const drafts = rows.map(inspect);
  const accounts = new Map<string, AccountRecord>();
  const assets = new Map<string, AssetRecord>();
  const accountKeys = unique(drafts.flatMap((draft) => (draft.toQuery ? [draft.toQuery] : [])));
  const assetKeys = unique(drafts.flatMap((draft) => (draft.assetQuery ? [draft.assetQuery] : [])));

  await Promise.all([
    fetchMap(reader, 'get_accounts', accountKeys, (key, value) => {
      const object = readObject(value);
      if (!object || object.id === undefined || object.name === undefined) return;
      const record = { id: String(object.id), name: String(object.name) };
      accounts.set(key, record);
      accounts.set(record.id, record);
      accounts.set(record.name, record);
    }),
    fetchMap(reader, 'get_assets', assetKeys, (key, value) => {
      const object = readObject(value);
      if (!object || object.id === undefined || object.symbol === undefined) return;
      const precision = Number(object.precision);
      if (!Number.isInteger(precision) || precision < 0) return;
      const record = { id: String(object.id), symbol: String(object.symbol), precision };
      assets.set(key, record);
      assets.set(record.id, record);
      assets.set(record.symbol.toUpperCase(), record);
    }),
  ]);

  const resolved = drafts.map((draft) => finish(draft, accounts, assets));
  return assignChunks(resolved);
}

function finish(draft: Draft, accounts: Map<string, AccountRecord>, assets: Map<string, AssetRecord>): ResolvedRow {
  if (draft.error) return { ...draft.row, status: 'error', message: draft.error };
  const account = draft.toQuery ? accounts.get(draft.toQuery) : undefined;
  if (!account) return { ...draft.row, status: 'error', message: `账户不存在：${draft.row.to}` };
  const asset = draft.assetQuery ? assets.get(draft.assetQuery) : undefined;
  if (!asset) {
    return { ...draft.row, status: 'error', message: `资产不存在：${draft.row.asset || '1.3.0'}` };
  }
  try {
    const amountInt = toInteger(draft.amount ?? draft.row.amount, asset.precision);
    return {
      ...draft.row,
      status: 'ok',
      message: '可提交',
      toId: account.id,
      toName: account.name,
      assetId: asset.id,
      assetSymbol: asset.symbol,
      precision: asset.precision,
      amountInt,
      amountDisplay: formatInteger(amountInt, asset.precision),
    };
  } catch (error) {
    return { ...draft.row, status: 'error', message: errorMessage(error) };
  }
}

export function totalsByAsset(rows: readonly ResolvedRow[]): AssetTotal[] {
  const groups = new Map<string, { symbol: string; precision: number; sum: bigint; count: number }>();
  for (const row of rows) {
    if (row.status !== 'ok' || !row.assetId || !row.amountInt || row.precision === undefined) continue;
    const current = groups.get(row.assetId) ?? {
      symbol: row.assetSymbol ?? row.assetId,
      precision: row.precision,
      sum: 0n,
      count: 0,
    };
    current.sum += BigInt(row.amountInt);
    current.count += 1;
    groups.set(row.assetId, current);
  }
  return [...groups.entries()].map(([assetId, group]) => ({
    assetId,
    symbol: group.symbol,
    precision: group.precision,
    amountInt: group.sum.toString(),
    display: formatInteger(group.sum.toString(), group.precision),
    count: group.count,
  }));
}
