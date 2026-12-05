import { describe, expect, it } from 'vitest';
import type { MarketFeeSpec, PoolState } from './amm.ts';
import {
  balancesCsv,
  estimateDirectBts,
  explainHistoryOp,
  historyParams,
  nextHistoryCursor,
  readFullAccount,
  readHistoryPage,
} from './explore.ts';

const noFee: MarketFeeSpec = { enabled: false, makerPercent: 0, takerPercent: 0, maxFee: 0n };

describe('account explorer', () => {
  it('pages account history and explains an operation', () => {
    expect(historyParams('1.2.5', '1.11.20', 100)).toEqual(['1.2.5', '1.11.0', 100, '1.11.20']);
    const page = readHistoryPage([
      { id: '1.11.9', op: ['transfer', { from: '1.2.5', to: '1.2.0', amount: { amount: '100000', asset_id: '1.3.0' }, extensions: [] }] },
      ['1.11.8', [0, { from: '1.2.5', to: '1.2.1', amount: { amount: '1', asset_id: '1.3.0' }, extensions: [] }]],
    ]);
    expect(page.map((item) => item.id)).toEqual(['1.11.9', '1.11.8']);
    expect(nextHistoryCursor(page, 2)).toBe('1.11.8');
    expect(nextHistoryCursor(page, 100)).toBeNull();
    const explained = explainHistoryOp(page[0].op, { '1.3.0': { precision: 5, symbol: 'BTS' } });
    expect(explained?.lines[0][0]).toContain('1 BTS');
  });

  it('estimates BTS from a direct pool and exports CSV', () => {
    const pool: PoolState = {
      assetA: '1.3.113', assetB: '1.3.0', balanceA: 1_000_000n, balanceB: 1_000_000n,
      takerFeePercent: 0, withdrawalFeePercent: 0, virtualValue: 1_000_000n * 1_000_000n, shareSupply: 1n,
    };
    const estimate = estimateDirectBts({ pool, sellAsset: '1.3.113', sellAmount: 1_000n, sellFee: noFee, btsFee: noFee });
    expect(estimate !== null && estimate > 0n).toBe(true);
    expect(estimateDirectBts({ ...{ pool, sellAsset: '1.3.9', sellAmount: 1_000n, sellFee: noFee, btsFee: noFee } })).toBeNull();
    const csv = balancesCsv([{ symbol: 'CNY', id: '1.3.113', amount: '1.5', bts: '2' }]);
    expect(csv.startsWith('\uFEFF')).toBe(true);
    expect(csv).toContain('CNY,1.3.113,1.5,2');
    const full = readFullAccount([['1.2.5', { account: { id: '1.2.5' }, balances: [] }]], '1.2.5');
    expect(full?.account).toMatchObject({ id: '1.2.5' });
  });
});
