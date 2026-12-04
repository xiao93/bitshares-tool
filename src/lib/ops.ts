import { CHUNK_SIZE } from './chunk.ts';
import type { ResolvedRow } from './rows.ts';

export type Operation = [string, Record<string, unknown>];
export type SubmitMode = 'transfer' | 'proposal';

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

export function proposalOperation(from: string, rows: readonly ResolvedRow[], expirationTime: string): Operation {
  if (!expirationTime) throw new Error('缺少提议到期时间');
  if (rows.length === 0) throw new Error('提议里没有转账');
  if (rows.length > CHUNK_SIZE) throw new Error(`一笔提议最多 ${CHUNK_SIZE} 笔转账`);
  return [
    'proposal_create',
    {
      fee_paying_account: from,
      expiration_time: expirationTime,
      proposed_ops: rows.map((row) => transferOperation(from, row)),
      extensions: [],
    },
  ];
}

export function operationsForChunk(
  mode: SubmitMode,
  from: string,
  rows: readonly ResolvedRow[],
  expirationTime: string | null,
): Operation[] {
  if (rows.length === 0) throw new Error('这一批没有转账');
  if (rows.length > CHUNK_SIZE) throw new Error(`每一批最多 ${CHUNK_SIZE} 笔`);
  if (mode === 'transfer') return rows.map((row) => transferOperation(from, row));
  return [proposalOperation(from, rows, expirationTime ?? '')];
}
