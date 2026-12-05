import { quoteSwap, type MarketFeeSpec, type PoolState } from './amm.ts';
import { explainDocument, parseDocument, type AssetBook, type DecodedOp } from './decode.ts';

export const HISTORY_PAGE = 100;
export const CORE_ASSET_ID = '1.3.0';

export type HistoryItem = { id: string; op: unknown };

export function historyParams(accountId: string, start = '1.11.0', limit = HISTORY_PAGE): unknown[] {
  return [accountId, '1.11.0', limit, start];
}

export function readHistoryPage(result: unknown): HistoryItem[] {
  if (!Array.isArray(result)) return [];
  const items: HistoryItem[] = [];
  for (const item of result) {
    if (Array.isArray(item) && typeof item[0] === 'string') {
      items.push({ id: item[0], op: item[1] });
      continue;
    }
    if (item && typeof item === 'object' && 'id' in item) {
      const record = item as { id?: unknown; op?: unknown };
      if (typeof record.id === 'string') items.push({ id: record.id, op: record.op });
    }
  }
  return items;
}

export function nextHistoryCursor(page: readonly HistoryItem[], limit = HISTORY_PAGE): string | null {
  if (page.length < limit) return null;
  return page[page.length - 1]?.id ?? null;
}

export function explainHistoryOp(op: unknown, book: AssetBook = {}): DecodedOp | null {
  const parsed = parseDocument(JSON.stringify(op));
  if (!parsed.ok) return null;
  return explainDocument(parsed.document, book)[0] ?? null;
}

export function estimateDirectBts(input: {
  pool: PoolState;
  sellAsset: string;
  sellAmount: bigint;
  sellFee: MarketFeeSpec;
  btsFee: MarketFeeSpec;
}): bigint | null {
  try {
    const quoted = quoteSwap(input.pool, input.sellAsset, input.sellAmount, input.sellFee, input.btsFee);
    return quoted > 0n ? quoted : null;
  } catch {
    return null;
  }
}

export function readFullAccount(result: unknown, id: string): Record<string, unknown> | null {
  if (Array.isArray(result)) {
    for (const entry of result) {
      if (!Array.isArray(entry) || !entry[1] || typeof entry[1] !== 'object') continue;
      const body = entry[1] as { account?: { id?: string } };
      if (body.account?.id === id || entry[0] === id) return entry[1] as Record<string, unknown>;
    }
  }
  if (result && typeof result === 'object' && id in result) {
    const body = (result as Record<string, unknown>)[id];
    return body && typeof body === 'object' ? body as Record<string, unknown> : null;
  }
  return null;
}

function csvCell(value: string): string {
  if (/[",\n\r]/.test(value)) return `"${value.replaceAll('"', '""')}"`;
  return value;
}

export function toCsv(headers: readonly string[], rows: readonly (readonly string[])[]): string {
  const lines = [headers, ...rows].map((row) => row.map((cell) => csvCell(cell)).join(','));
  return `\uFEFF${lines.join('\n')}\n`;
}

export function balancesCsv(rows: readonly { symbol: string; id: string; amount: string; bts: string }[]): string {
  return toCsv(['symbol', 'asset_id', 'amount', 'estimated_bts'], rows.map((row) => [row.symbol, row.id, row.amount, row.bts]));
}

export function historyCsv(rows: readonly { id: string; summary: string }[]): string {
  return toCsv(['id', 'summary'], rows.map((row) => [row.id, row.summary]));
}
