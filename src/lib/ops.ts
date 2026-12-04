import { batchSize, chunkItems, DIRECT_BATCH, PROPOSAL_BATCH, WALLET_OPS_PER_LEVEL } from './chunk.ts';
import type { ResolvedRow } from './rows.ts';

export type Operation = [string, Record<string, unknown>];
export type SubmitMode = 'transfer' | 'proposal';

export const PLACEHOLDER_ACCOUNT = '1.2.x';

export function proposalCreateOperation(
  feePayer: string,
  expirationTime: string,
  proposedOps: readonly Operation[],
): Operation {
  if (!expirationTime) throw new Error('缺少提议到期时间');
  if (proposedOps.length === 0) throw new Error('提议里没有操作');
  if (proposedOps.length > WALLET_OPS_PER_LEVEL) throw new Error(`一个提议最多 ${WALLET_OPS_PER_LEVEL} 个操作`);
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
  if (rows.length > WALLET_OPS_PER_LEVEL) throw new Error(`一个提议最多 ${WALLET_OPS_PER_LEVEL} 笔转账`);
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
  const groups = chunkItems(rows, WALLET_OPS_PER_LEVEL);
  if (groups.length > WALLET_OPS_PER_LEVEL) throw new Error(`一次确认最多 ${WALLET_OPS_PER_LEVEL} 个提议`);
  return groups.map((group) => proposalOperation(feePayer, transferFrom, group, expirationTime ?? ''));
}
