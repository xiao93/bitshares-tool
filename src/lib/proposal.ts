import type { ChainReader } from './node.ts';
import type { ResolvedRow } from './rows.ts';

function normalizeTime(value: unknown): string {
  return String(value ?? '')
    .trim()
    .replace(' ', 'T')
    .replace(/Z$/, '')
    .slice(0, 19);
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function unwrapOperation(value: unknown): { name: string; data: Record<string, unknown> } | null {
  let current = value;
  const wrapped = asRecord(current);
  if (wrapped && 'op' in wrapped) current = wrapped.op;
  if (!Array.isArray(current) || current.length < 2) return null;
  const [name, data] = current;
  const record = asRecord(data);
  if (!record) return null;
  const label = name === 0 || name === '0' || name === 'transfer' ? 'transfer' : String(name);
  return { name: label, data: record };
}

function sameAmount(value: unknown, amount: string, assetId: string): boolean {
  const record = asRecord(value);
  if (!record) return false;
  return String(record.amount) === amount && String(record.asset_id) === assetId;
}

export function proposalMatches(
  proposal: unknown,
  expiration: string,
  from: string,
  rows: readonly ResolvedRow[],
): boolean {
  const record = asRecord(proposal);
  if (!record) return false;
  if (normalizeTime(record.expiration_time) !== normalizeTime(expiration)) return false;
  const transaction = asRecord(record.proposed_transaction);
  const operations = transaction?.operations;
  if (!Array.isArray(operations) || operations.length !== rows.length) return false;
  for (let index = 0; index < rows.length; index += 1) {
    const row = rows[index];
    const operation = unwrapOperation(operations[index]);
    if (!operation || operation.name !== 'transfer') return false;
    if (String(operation.data.from) !== from) return false;
    if (String(operation.data.to) !== row.toId) return false;
    if (!row.amountInt || !row.assetId) return false;
    if (!sameAmount(operation.data.amount, row.amountInt, row.assetId)) return false;
  }
  return true;
}

export function findProposalId(
  list: unknown,
  expiration: string,
  from: string,
  rows: readonly ResolvedRow[],
): string | null {
  if (!Array.isArray(list)) return null;
  let bestId: string | null = null;
  let bestNumber = -1;
  for (const item of list) {
    if (!proposalMatches(item, expiration, from, rows)) continue;
    const id = String(asRecord(item)?.id ?? '');
    if (!id) continue;
    const number = Number(id.split('.')[2] ?? NaN);
    const rank = Number.isFinite(number) ? number : 0;
    if (!bestId || rank >= bestNumber) {
      bestId = id;
      bestNumber = rank;
    }
  }
  return bestId;
}

export async function pollProposalId(
  reader: ChainReader,
  accountId: string,
  expiration: string,
  from: string,
  rows: readonly ResolvedRow[],
  options?: { attempts?: number; pause?: () => Promise<void>; cancelled?: () => boolean },
): Promise<string | null> {
  const attempts = options?.attempts ?? 8;
  const pause = options?.pause ?? (() => new Promise((resolve) => setTimeout(resolve, 3000)));
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    if (options?.cancelled?.()) return null;
    try {
      const list = await reader.call('get_proposed_transactions', [accountId]);
      const id = findProposalId(list, expiration, from, rows);
      if (id) return id;
    } catch {
      /* try again until the transaction is in a block, or the attempts run out */
    }
    if (attempt < attempts - 1) await pause();
  }
  return null;
}
