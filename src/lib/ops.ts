import { batchSize, DIRECT_BATCH, PROPOSAL_BATCH } from './chunk.ts';
import type { ResolvedRow } from './rows.ts';

export type Operation = [string, Record<string, unknown>];
export type SubmitMode = 'transfer' | 'proposal';

export const PLACEHOLDER_ACCOUNT = '1.2.x';

const ACCOUNT_ID = /^1\.2\.(?:0|[1-9]\d*)$/;
const PROPOSAL_ID = /^1\.10\.(?:0|[1-9]\d*)$/;

function uniqueStrings(value: readonly string[] | undefined, invalid: (item: string) => Error): string[] {
  const out: string[] = [];
  for (const item of value ?? []) {
    if (!item.trim()) throw invalid(item);
    if (!out.includes(item)) out.push(item);
  }
  return out;
}

function overlaps(left: readonly string[], right: readonly string[]): boolean {
  const seen = new Set(left);
  return right.some((item) => seen.has(item));
}

/** protocol operation 23. Fee amount 0 is filled in by the wallet before broadcast. */
export function proposalUpdateOperation(input: {
  feePayingAccount: string;
  proposal: string;
  activeApprovalsToAdd?: readonly string[];
  activeApprovalsToRemove?: readonly string[];
  ownerApprovalsToAdd?: readonly string[];
  ownerApprovalsToRemove?: readonly string[];
  keyApprovalsToAdd?: readonly string[];
  keyApprovalsToRemove?: readonly string[];
}): Operation {
  if (!ACCOUNT_ID.test(input.feePayingAccount)) throw new Error(`账户格式不正确：${input.feePayingAccount}`);
  if (!PROPOSAL_ID.test(input.proposal)) throw new Error(`提案编号不正确：${input.proposal}`);
  const activeAdd = uniqueStrings(input.activeApprovalsToAdd, (item) => new Error(`账户格式不正确：${item}`));
  const activeRemove = uniqueStrings(input.activeApprovalsToRemove, (item) => new Error(`账户格式不正确：${item}`));
  const ownerAdd = uniqueStrings(input.ownerApprovalsToAdd, (item) => new Error(`账户格式不正确：${item}`));
  const ownerRemove = uniqueStrings(input.ownerApprovalsToRemove, (item) => new Error(`账户格式不正确：${item}`));
  const keyAdd = uniqueStrings(input.keyApprovalsToAdd, () => new Error('密钥批准无效'));
  const keyRemove = uniqueStrings(input.keyApprovalsToRemove, () => new Error('密钥批准无效'));
  for (const id of [...activeAdd, ...activeRemove, ...ownerAdd, ...ownerRemove]) {
    if (!ACCOUNT_ID.test(id)) throw new Error(`账户格式不正确：${id}`);
  }
  if (overlaps(activeAdd, activeRemove) || overlaps(ownerAdd, ownerRemove) || overlaps(keyAdd, keyRemove)) {
    throw new Error('不能同时添加和撤回同一个批准');
  }
  if (activeAdd.length + activeRemove.length + ownerAdd.length + ownerRemove.length + keyAdd.length + keyRemove.length === 0) {
    throw new Error('批准名单是空的');
  }
  return ['proposal_update', {
    fee: { amount: 0, asset_id: '1.3.0' },
    fee_paying_account: input.feePayingAccount,
    proposal: input.proposal,
    active_approvals_to_add: activeAdd,
    active_approvals_to_remove: activeRemove,
    owner_approvals_to_add: ownerAdd,
    owner_approvals_to_remove: ownerRemove,
    key_approvals_to_add: keyAdd,
    key_approvals_to_remove: keyRemove,
    extensions: [],
  }];
}

export function proposalCreateOperation(
  feePayer: string,
  expirationTime: string,
  proposedOps: readonly Operation[],
): Operation {
  if (!expirationTime) throw new Error('缺少提议到期时间');
  if (proposedOps.length === 0) throw new Error('提议里没有操作');
  if (proposedOps.length > PROPOSAL_BATCH) throw new Error(`一个提议最多 ${PROPOSAL_BATCH} 个操作`);
  return [
    'proposal_create',
    {
      fee_paying_account: feePayer,
      expiration_time: expirationTime,
      proposed_ops: [...proposedOps],
      extensions: [],
    },
  ];
}

export function transferOperation(from: string, row: ResolvedRow): Operation {
  if (!row.toId || !row.amountInt || !row.assetId) throw new Error('转账数据还没有核对完成');
  const data: Record<string, unknown> = {
    from,
    to: row.toId,
    amount: { amount: row.amountInt, asset_id: row.assetId },
    extensions: [],
  };
  if (row.memo) data.memo = row.memo;
  return ['transfer', data];
}

export function proposalOperation(
  feePayer: string,
  transferFrom: string,
  rows: readonly ResolvedRow[],
  expirationTime: string,
): Operation {
  if (rows.length === 0) throw new Error('提议里没有转账');
  if (rows.length > PROPOSAL_BATCH) throw new Error(`一个提议最多 ${PROPOSAL_BATCH} 笔转账`);
  return proposalCreateOperation(feePayer, expirationTime, rows.map((row) => transferOperation(transferFrom, row)));
}

export function previewNextBatch(input: {
  mode: SubmitMode;
  validRows: readonly ResolvedRow[];
  feePayer: string;
  transferFrom: string;
  expiration: string | null;
}): Operation[] {
  const payer = input.feePayer.trim() || PLACEHOLDER_ACCOUNT;
  const from = input.mode === 'transfer' ? payer : (input.transferFrom.trim() || payer);
  const rows = input.validRows.slice(0, batchSize(input.mode));
  return operationsForChunk(input.mode, payer, from, rows, input.expiration);
}

export function operationsForChunk(
  mode: SubmitMode,
  feePayer: string,
  transferFrom: string,
  rows: readonly ResolvedRow[],
  expirationTime: string | null,
): Operation[] {
  if (rows.length === 0) throw new Error('这一批没有转账');
  if (mode === 'transfer') {
    if (transferFrom !== feePayer) throw new Error('直接转账只能从当前连接的账户转出');
    if (rows.length > DIRECT_BATCH) throw new Error(`直接转账每次确认最多 ${DIRECT_BATCH} 笔`);
    return rows.map((row) => transferOperation(feePayer, row));
  }
  if (rows.length > PROPOSAL_BATCH) throw new Error(`提议每次确认最多 ${PROPOSAL_BATCH} 笔`);
  return [proposalOperation(feePayer, transferFrom, rows, expirationTime ?? '')];
}
