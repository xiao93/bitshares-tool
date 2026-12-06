import { describe, expect, it } from 'vitest';
import type { MarketFeeSpec, PoolState } from './amm.ts';
import { expirationFromHours } from './expiration.ts';
import { DUST_PACK, choosePoolPlan, hopLegSlippage, liquidityPoolExchangeFee, packDustPlans, sortDustByBtsValue, wrapDustProposal, type QuotedPool } from './dust.ts';
import { minAfterSlippage, quoteSwap } from './amm.ts';
import type { Operation } from './ops.ts';

const noFee: MarketFeeSpec = { enabled: false, makerPercent: 0, takerPercent: 0, maxFee: 0n };
const core = '1.3.0';
const coin = '1.3.113';
const mid = '1.3.121';

function pool(id: string, assetA: string, assetB: string, balanceA: bigint, balanceB: bigint): QuotedPool {
  const state: PoolState = {
    assetA, assetB, balanceA, balanceB,
    takerFeePercent: 0, withdrawalFeePercent: 0,
    virtualValue: balanceA * balanceB, shareSupply: 1000n,
  };
  return { id, state };
}

describe('dust to BTS', () => {
  it('uses the direct pool with the better BTS output and ignores a richer two-hop path', () => {
    const thin = pool('1.19.1', coin, core, 1_000_000n, 1_000_000n);
    const deep = pool('1.19.2', core, coin, 5_000_000n, 1_000_000n);
    const hopFirst = pool('1.19.3', coin, mid, 1_000_000n, 1_000_000n);
    const hopSecond = pool('1.19.4', mid, core, 1_000_000n, 9_000_000n);
    const plan = choosePoolPlan({
      sellAsset: coin, sellAmount: 10_000n, sellFee: noFee, btsFee: noFee, slippage: 100,
      directPools: [thin, deep],
      hops: [{ midAsset: mid, midFee: noFee, firstPools: [hopFirst], secondPools: [hopSecond] }],
    });
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    expect(plan.kind).toBe('direct');
    expect(plan.legs).toHaveLength(1);
    expect(plan.legs[0].poolId).toBe('1.19.2');
    expect(plan.legs[0].receiveAsset).toBe(core);
    expect(plan.legs[0].minReceive).toBe(minAfterSlippage(plan.expectedBts, 100).toString());
    expect(plan.minBts).toBe(plan.expectedBts * 9900n / 10000n);
    expect(plan.legs.every((leg) => leg.poolId.startsWith('1.19.'))).toBe(true);
  });

  it('uses a two-pool path only when no direct BTS pool can pay', () => {
    const first = pool('1.19.5', coin, mid, 1_000_000n, 1_000_000n);
    const second = pool('1.19.6', core, mid, 2_000_000n, 1_000_000n);
    const plan = choosePoolPlan({
      sellAsset: coin, sellAmount: 10_000n, sellFee: noFee, btsFee: noFee, slippage: 100,
      directPools: [],
      hops: [{ midAsset: mid, midFee: noFee, firstPools: [first], secondPools: [second] }],
    });
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    expect(plan.kind).toBe('hop');
    expect(plan.legs.map((leg) => leg.poolId)).toEqual(['1.19.5', '1.19.6']);
    const legSlip = hopLegSlippage(100);
    expect(legSlip).toBe(50);
    const midMin = minAfterSlippage(plan.legs[0].expected, legSlip);
    expect(plan.legs[0].minReceive).toBe(midMin.toString());
    expect(plan.legs[1].sellAmount).toBe(plan.legs[0].minReceive);
    expect(BigInt(plan.legs[1].sellAmount) < plan.legs[0].expected).toBe(true);
    const quotedMin = quoteSwap(second.state, mid, midMin, noFee, noFee);
    expect(plan.legs[1].minReceive).toBe(minAfterSlippage(quotedMin, legSlip).toString());
    expect(plan.minBts).toBe(BigInt(plan.legs[1].minReceive));
    expect(plan.minBts * 10000n >= plan.expectedBts * 9900n).toBe(true);
    expect(plan.legs[1].receiveAsset).toBe(core);

    const thinSecond = pool('1.19.7', mid, core, 100_000n, 100_000n);
    const deepSecond = pool('1.19.8', mid, core, 100_000n, 9_000_000n);
    const best = choosePoolPlan({
      sellAsset: coin, sellAmount: 10_000n, sellFee: noFee, btsFee: noFee, slippage: 100,
      directPools: [],
      hops: [{ midAsset: mid, midFee: noFee, firstPools: [first], secondPools: [thinSecond, deepSecond] }],
    });
    expect(best.ok).toBe(true);
    if (!best.ok) return;
    expect(best.legs[1].poolId).toBe('1.19.8');
    expect(liquidityPoolExchangeFee({
      parameters: { current_fees: { scale: 10000, parameters: [[63, { fee: '50000' }]] } },
    })).toBe(50000n);
  });

  it('splits two-hop slippage so the combined worst case does not exceed the chosen slippage', () => {
    for (const slippage of [0, 1, 50, 100, 250, 1000, 5000, 9999, 10000]) {
      const leg = hopLegSlippage(slippage);
      const retain = 10000 - leg;
      expect(retain * retain).toBeGreaterThanOrEqual((10000 - slippage) * 10000);
      expect(leg).toBeLessThanOrEqual(slippage);
    }
    expect(hopLegSlippage(0)).toBe(0);
    expect(hopLegSlippage(1)).toBe(0);
    expect(hopLegSlippage(100)).toBe(50);

    const tinyFirst = pool('1.19.11', coin, mid, 1_000n, 1_000n);
    const tinySecond = pool('1.19.12', mid, core, 1_000n, 1_000n);
    const small = choosePoolPlan({
      sellAsset: coin, sellAmount: 10n, sellFee: noFee, btsFee: noFee, slippage: 100,
      directPools: [],
      hops: [{ midAsset: mid, midFee: noFee, firstPools: [tinyFirst], secondPools: [tinySecond] }],
    });
    expect(small.ok).toBe(true);
    if (!small.ok) return;
    expect(small.legs[0].expected).toBe(9n);
    expect(small.legs[0].minReceive).toBe('8');
    expect(small.legs[1].sellAmount).toBe('8');
    expect(small.minBts).toBe(minAfterSlippage(quoteSwap(tinySecond.state, mid, 8n, noFee, noFee), 50));

    const oneFirst = pool('1.19.13', coin, mid, 10n, 21n);
    const oneSecond = pool('1.19.14', mid, core, 10n, 32n);
    const unit = choosePoolPlan({
      sellAsset: coin, sellAmount: 1n, sellFee: noFee, btsFee: noFee, slippage: 100,
      directPools: [],
      hops: [{ midAsset: mid, midFee: noFee, firstPools: [oneFirst], secondPools: [oneSecond] }],
    });
    expect(unit.ok).toBe(true);
    if (!unit.ok) return;
    expect(unit.legs[0].expected).toBe(1n);
    expect(unit.legs[0].minReceive).toBe('1');
    expect(unit.legs[1].sellAmount).toBe('1');
    expect(unit.minBts).toBe(1n);
  });

  it('sorts by the pool BTS estimate, largest first, and parks coins with no estimate', () => {
    const rich = choosePoolPlan({
      sellAsset: coin, sellAmount: 100_000n, sellFee: noFee, btsFee: noFee, slippage: 100,
      directPools: [pool('1.19.2', coin, core, 5_000_000n, 5_000_000n)], hops: [],
    });
    const small = choosePoolPlan({
      sellAsset: coin, sellAmount: 1_000n, sellFee: noFee, btsFee: noFee, slippage: 100,
      directPools: [pool('1.19.1', coin, core, 1_000_000n, 1_000_000n)], hops: [],
    });
    const hop = choosePoolPlan({
      sellAsset: coin, sellAmount: 10_000n, sellFee: noFee, btsFee: noFee, slippage: 100,
      directPools: [],
      hops: [{
        midAsset: mid, midFee: noFee,
        firstPools: [pool('1.19.5', coin, mid, 1_000_000n, 1_000_000n)],
        secondPools: [pool('1.19.6', mid, core, 1_000_000n, 1_000_000n)],
      }],
    });
    expect(rich.ok && small.ok && hop.ok).toBe(true);
    if (!rich.ok || !small.ok || !hop.ok) return;
    expect(rich.expectedBts > hop.expectedBts && hop.expectedBts > small.expectedBts).toBe(true);
    const input = [
      { id: '1.3.50', symbol: 'ZEPH', expectedBts: null },
      { id: '1.3.9', symbol: 'SMALL', expectedBts: small.expectedBts },
      { id: '1.3.20', symbol: 'USD', expectedBts: small.expectedBts },
      { id: '1.3.10', symbol: 'USD', expectedBts: small.expectedBts },
      { id: '1.3.3', symbol: 'RICH', expectedBts: rich.expectedBts },
      { id: '1.3.8', symbol: 'HOP', expectedBts: hop.expectedBts },
      { id: '1.3.4', symbol: 'BETA', expectedBts: 0n },
      { id: '1.3.2', symbol: 'BETA', expectedBts: null },
    ];
    const sorted = sortDustByBtsValue(input);
    expect(sorted.map((item) => item.symbol)).toEqual(['RICH', 'HOP', 'SMALL', 'USD', 'USD', 'BETA', 'BETA', 'ZEPH']);
    expect(sorted.filter((item) => item.symbol === 'USD').map((item) => item.id)).toEqual(['1.3.10', '1.3.20']);
    expect(sorted.filter((item) => item.symbol === 'BETA').map((item) => item.id)).toEqual(['1.3.2', '1.3.4']);
    expect(input.map((item) => item.id)).toEqual(['1.3.50', '1.3.9', '1.3.20', '1.3.10', '1.3.3', '1.3.8', '1.3.4', '1.3.2']);
    expect(DUST_PACK).toBe(100);
  });

  it('marks a coin with no pool path, and refuses a minimum of 0', () => {
    const none = choosePoolPlan({
      sellAsset: coin, sellAmount: 10_000n, sellFee: noFee, btsFee: noFee, slippage: 100,
      directPools: [], hops: [],
    });
    expect(none).toEqual({ ok: false, reason: 'no_pool' });
    const zero = choosePoolPlan({
      sellAsset: coin, sellAmount: 10_000n, sellFee: noFee, btsFee: noFee, slippage: 10000,
      directPools: [pool('1.19.2', coin, core, 1_000_000n, 1_000_000n)],
      hops: [],
    });
    expect(zero).toEqual({ ok: false, reason: 'zero_out' });
  });

  it('packs several pool swaps into one transaction and keeps a two-hop pair together', () => {
    const direct = choosePoolPlan({
      sellAsset: coin, sellAmount: 1000n, sellFee: noFee, btsFee: noFee, slippage: 50,
      directPools: [pool('1.19.2', coin, core, 1_000_000n, 1_000_000n)], hops: [],
    });
    const plans = Array.from({ length: 12 }, () => direct);
    const packed = packDustPlans({ account: '1.2.5', plans, limit: 10 });
    expect(packed.ok).toBe(true);
    if (!packed.ok) return;
    expect(packed.operations).toHaveLength(10);
    expect(packed.remaining).toBe(2);
    expect(packed.operations.every((op) => op[0] === 'liquidity_pool_exchange')).toBe(true);
    expect(JSON.stringify(packed.operations)).not.toContain('limit_order');

    const hop = choosePoolPlan({
      sellAsset: coin, sellAmount: 1000n, sellFee: noFee, btsFee: noFee, slippage: 50,
      directPools: [],
      hops: [{
        midAsset: mid, midFee: noFee,
        firstPools: [pool('1.19.5', coin, mid, 1_000_000n, 1_000_000n)],
        secondPools: [pool('1.19.6', mid, core, 1_000_000n, 1_000_000n)],
      }],
    });
    const mixed = packDustPlans({ account: '1.2.5', plans: [hop, hop, hop, hop, hop, hop], limit: 10 });
    expect(mixed.ok).toBe(true);
    if (!mixed.ok) return;
    expect(mixed.operations).toHaveLength(10);
    expect(mixed.packed).toBe(5);
    expect(mixed.remaining).toBe(1);

    const many = Array.from({ length: DUST_PACK + 1 }, () => direct);
    const capped = packDustPlans({ account: '1.2.5', plans: many });
    expect(capped.ok).toBe(true);
    if (!capped.ok) return;
    expect(capped.operations).toHaveLength(DUST_PACK);
    expect(capped.remaining).toBe(1);
    const hops = Array.from({ length: 51 }, () => hop);
    const hopPack = packDustPlans({ account: '1.2.5', plans: hops });
    expect(hopPack.ok).toBe(true);
    if (!hopPack.ok) return;
    expect(hopPack.operations).toHaveLength(100);
    expect(hopPack.packed).toBe(50);
    expect(hopPack.remaining).toBe(1);
    expect(hopPack.operations[98][1]).toMatchObject({ pool: '1.19.5' });
    expect(hopPack.operations[99][1]).toMatchObject({ pool: '1.19.6' });
  });

  it('wraps the packed pool swaps in one proposal without splitting a two-hop', () => {
    const now = Date.parse('2026-12-04T18:00:00Z');
    const direct = choosePoolPlan({
      sellAsset: coin, sellAmount: 1000n, sellFee: noFee, btsFee: noFee, slippage: 50,
      directPools: [pool('1.19.2', coin, core, 1_000_000n, 1_000_000n)], hops: [],
    });
    const hop = choosePoolPlan({
      sellAsset: coin, sellAmount: 1000n, sellFee: noFee, btsFee: noFee, slippage: 50,
      directPools: [],
      hops: [{
        midAsset: mid, midFee: noFee,
        firstPools: [pool('1.19.5', coin, mid, 1_000_000n, 1_000_000n)],
        secondPools: [pool('1.19.6', mid, core, 1_000_000n, 1_000_000n)],
      }],
    });
    const packed = packDustPlans({ account: '1.2.9', plans: [direct, hop] });
    expect(packed.ok).toBe(true);
    if (!packed.ok) return;
    const proposal = wrapDustProposal({
      feePayer: '',
      allowPlaceholder: true,
      expiration: expirationFromHours(24, now),
      operations: packed.operations,
      now,
    });
    expect(proposal.ok).toBe(true);
    if (!proposal.ok) return;
    expect(proposal.operation[0]).toBe('proposal_create');
    expect(proposal.operation[1]).toMatchObject({
      fee_paying_account: '1.2.x',
      expiration_time: expirationFromHours(24, now),
    });
    const inner = proposal.operation[1].proposed_ops as [string, { account: string; pool: string }][];
    expect(inner.map((op) => op[0])).toEqual(['liquidity_pool_exchange', 'liquidity_pool_exchange', 'liquidity_pool_exchange']);
    expect(inner.every((op) => op[1].account === '1.2.9')).toBe(true);
    expect(inner.map((op) => op[1].pool)).toEqual(['1.19.2', '1.19.5', '1.19.6']);
    const hundred = Array.from({ length: DUST_PACK }, (_, index): Operation => ['liquidity_pool_exchange', {
      account: '1.2.9', pool: '1.19.2', amount_to_sell: { amount: String(index + 1), asset_id: coin },
      min_to_receive: { amount: '1', asset_id: core }, extensions: [],
    }]);
    const wide = wrapDustProposal({
      feePayer: '1.2.5', allowPlaceholder: false, expiration: expirationFromHours(24, now), operations: hundred, now,
    });
    expect(wide.ok).toBe(true);
    if (!wide.ok) return;
    expect(wide.operation[1].proposed_ops).toHaveLength(DUST_PACK);
    const tooMany = wrapDustProposal({
      feePayer: '1.2.5', allowPlaceholder: false, expiration: expirationFromHours(24, now),
      operations: [...hundred, hundred[0]], now,
    });
    expect(tooMany.ok).toBe(false);
    if (tooMany.ok) return;
    expect(tooMany.errors).toContain('pack');
    const tooSoon = wrapDustProposal({
      feePayer: '1.2.5',
      allowPlaceholder: false,
      expiration: expirationFromHours(0.1, now),
      operations: packed.operations,
      now,
    });
    expect(tooSoon.ok).toBe(false);
  });
});
