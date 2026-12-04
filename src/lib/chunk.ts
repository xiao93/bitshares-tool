/** Direct transfer: one transaction may contain up to 2100 transfer operations. */
export const DIRECT_BATCH = 2100;

/**
 * One batch-transfer proposal confirmation is a single proposal_create
 * holding up to this many transfers. It is not 10 proposals of this size.
 */
export const PROPOSAL_BATCH = DIRECT_BATCH;

export function batchSize(mode: 'transfer' | 'proposal'): number {
  return mode === 'transfer' ? DIRECT_BATCH : PROPOSAL_BATCH;
}

export function chunkItems<T>(items: readonly T[], size: number): T[][] {
  if (size < 1) throw new Error('批次大小必须大于 0');
  const groups: T[][] = [];
  for (let index = 0; index < items.length; index += size) {
    groups.push(items.slice(index, index + size));
  }
  return groups;
}
