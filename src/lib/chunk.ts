/** CubWallet rejects more than 10 operations at the transaction level and inside each proposed_ops list. */
export const WALLET_OPS_PER_LEVEL = 10;

/** Direct transfers are top-level operations, so one confirmation can send at most 10. */
export const DIRECT_BATCH = WALLET_OPS_PER_LEVEL;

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
