/** One proposal_create still holds at most 10 transfers, and one proposal confirmation holds 10 of those. */
export const WALLET_OPS_PER_LEVEL = 10;

/** Direct transfer: one transaction may contain up to 2000 transfer operations. */
export const DIRECT_BATCH = 2000;

/**
 * One proposal confirmation can hold 10 proposal_create operations,
 * and each of those can hold 10 transfers.
 */
export const PROPOSAL_BATCH = WALLET_OPS_PER_LEVEL * WALLET_OPS_PER_LEVEL;

export function batchSize(mode: 'transfer' | 'proposal'): number {
  return mode === 'transfer' ? DIRECT_BATCH : PROPOSAL_BATCH;
}

export function chunkItems<T>(items: readonly T[], size = WALLET_OPS_PER_LEVEL): T[][] {
  if (size < 1) throw new Error('批次大小必须大于 0');
  const groups: T[][] = [];
  for (let index = 0; index < items.length; index += size) {
    groups.push(items.slice(index, index + size));
  }
  return groups;
}
