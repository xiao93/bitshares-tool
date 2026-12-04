import { describe, expect, it } from 'vitest';
import {
  buildPoolCreate,
  buildPoolExchange,
  buildPoolUpdate,
  marketFee,
  minAfterSlippage,
  quoteDeposit,
  quoteSwap,
  quoteWithdraw,
  validateFeePercent,
  type PoolState,
} from './amm.ts';

const noFee = { enabled: false, makerPercent: 0, takerPercent: 0, maxFee: 0n };

const pool: PoolState = {
  assetA: '1.3.0',
  assetB: '1.3.113',
  balanceA: 10000n,
  balanceB: 20000n,
  takerFeePercent: 100,
  withdrawalFeePercent: 50,
  virtualValue: 10000n * 20000n,
  shareSupply: 5000n,
};

describe('amm quotes', () => {
  it('charges maker fee before the pool and taker fee after', () => {
    const sellFee = { enabled: true, makerPercent: 1000, takerPercent: 0, maxFee: 100000n };
    const received = quoteSwap(pool, '1.3.0', 1000n, sellFee, noFee);
    const maker = marketFee(1000n, sellFee, true);
    expect(maker).toBe(100n);
    const newIn = 10000n + 900n;
    const newOut = (pool.virtualValue + newIn - 1n) / newIn;
    const delta = 20000n - newOut;
    const afterPoolFee = delta - delta * 100n / 10000n;
    expect(received).toBe(afterPoolFee);
    expect(received < delta).toBe(true);
  });

  it('applies slippage and withdrawal fee', () => {
    expect(minAfterSlippage(10000n, 100)).toBe(9900n);
    const out = quoteWithdraw(pool, 2500n);
    const grossA = 2500n * 10000n / 5000n;
    expect(out.amountA).toBe(grossA - grossA * 50n / 10000n);
    expect(quoteWithdraw(pool, 5000n)).toEqual({ amountA: 10000n, amountB: 20000n });
  });

  it('uses the smaller side when depositing into a live pool', () => {
    const quoted = quoteDeposit(pool, 1000n, 1000n);
    expect(quoted.shares).toBe(250n);
    expect(quoted.usedB).toBeGreaterThan(quoted.usedA);
  });
});

describe('amm operations', () => {
  it('rejects fee percents above 10000 and builds create, swap, and update shapes', () => {
    expect(validateFeePercent(10000)).toBe(true);
    expect(validateFeePercent(10001)).toBe(false);
    const created = buildPoolCreate({
      account: '',
      allowPlaceholder: true,
      assetA: '1.3.0',
      assetB: '1.3.113',
      shareAsset: '1.3.200',
      takerFeePercent: 10001,
      withdrawalFeePercent: 10,
    });
    expect(created.ok).toBe(false);
    const ok = buildPoolCreate({
      account: '1.2.5',
      allowPlaceholder: false,
      assetA: '1.3.0',
      assetB: '1.3.113',
      shareAsset: '1.3.200',
      takerFeePercent: 20,
      withdrawalFeePercent: 0,
    });
    expect(ok.ok && ok.operation[0]).toBe('liquidity_pool_create');
    const swap = buildPoolExchange({
      account: '',
      allowPlaceholder: true,
      pool: '1.19.2',
      sellAsset: '1.3.0',
      sellAmount: '100000',
      receiveAsset: '1.3.113',
      minReceive: '1',
    });
    expect(swap.ok).toBe(true);
    if (!swap.ok) return;
    expect(swap.operation[1]).toMatchObject({
      account: '1.2.x',
      pool: '1.19.2',
      amount_to_sell: { amount: '100000', asset_id: '1.3.0' },
      min_to_receive: { amount: '1', asset_id: '1.3.113' },
      extensions: [],
    });
    const update = buildPoolUpdate({
      account: '1.2.5',
      allowPlaceholder: false,
      pool: '1.19.2',
      takerFeePercent: 30,
      withdrawalFeePercent: 5,
      currentWithdrawalFeePercent: 0,
    });
    expect(update.ok).toBe(false);
    const zeroed = buildPoolUpdate({
      account: '1.2.5',
      allowPlaceholder: false,
      pool: '1.19.2',
      takerFeePercent: 30,
      withdrawalFeePercent: 0,
      currentWithdrawalFeePercent: 50,
    });
    expect(zeroed.ok && zeroed.operation[0]).toBe('liquidity_pool_update');
  });

  it('sorts reversed asset ids by instance number', () => {
    const created = buildPoolCreate({
      account: '1.2.5',
      allowPlaceholder: false,
      assetA: '1.3.113',
      assetB: '1.3.20',
      shareAsset: '1.3.200',
      takerFeePercent: 20,
      withdrawalFeePercent: 0,
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    expect(created.swapped).toBe(true);
    expect(created.operation[1]).toMatchObject({ asset_a: '1.3.20', asset_b: '1.3.113' });
  });

  it('rejects a minimum received amount of 0', () => {
    const swap = buildPoolExchange({
      account: '',
      allowPlaceholder: true,
      pool: '1.19.2',
      sellAsset: '1.3.0',
      sellAmount: '100000',
      receiveAsset: '1.3.113',
      minReceive: '0',
    });
    expect(swap.ok).toBe(false);
    if (swap.ok) return;
    expect(swap.errors).toContain('min_receive_positive');
  });

  it('omits blank update fields and blocks a taker change while withdrawal fee remains', () => {
    const takerOnly = buildPoolUpdate({
      account: '1.2.5',
      allowPlaceholder: false,
      pool: '1.19.2',
      takerFeePercent: 30,
      withdrawalFeePercent: null,
      currentWithdrawalFeePercent: 0,
    });
    expect(takerOnly.ok).toBe(true);
    if (!takerOnly.ok) return;
    expect(takerOnly.operation[1]).toMatchObject({ taker_fee_percent: 30 });
    expect(takerOnly.operation[1]).not.toHaveProperty('withdrawal_fee_percent');

    const blocked = buildPoolUpdate({
      account: '1.2.5',
      allowPlaceholder: false,
      pool: '1.19.2',
      takerFeePercent: 30,
      withdrawalFeePercent: null,
      currentWithdrawalFeePercent: 50,
    });
    expect(blocked.ok).toBe(false);
    if (blocked.ok) return;
    expect(blocked.errors).toContain('taker_requires_zero_withdrawal');
  });
});
