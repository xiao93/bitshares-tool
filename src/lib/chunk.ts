export const CHUNK_SIZE = 10;

export function chunkItems<T>(items: readonly T[], size = CHUNK_SIZE): T[][] {
  if (size < 1) throw new Error('批次大小必须大于 0');
  const groups: T[][] = [];
  for (let index = 0; index < items.length; index += size) {
    groups.push(items.slice(index, index + size));
  }
  return groups;
}
