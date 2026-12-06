import {
  FEE_PERCENT_MAX,
  buildPoolExchange,
  minAfterSlippage,
  quoteSwap,
  type MarketFeeSpec,
  type PoolState,
} from './amm.ts';
import { expirationError } from './expiration.ts';
import { PLACEHOLDER_ACCOUNT, proposalCreateOperation, type Operation } from './ops.ts';

export const CORE_ASSET_ID = '1.3.0';

/** One direct transaction or one proposal holds at most this many pool swaps. */
export const DUST_PACK = 100;

export type QuotedPool = { id: string; state: PoolState };

export type SwapLeg = {
  poolId: string;
  sellAsset: string;
  sellAmount: string;
  receiveAsset: string;
  minReceive: string;
  expected: bigint;
};

export type DustPlan =
  | { ok: true; kind: 'direct' | 'hop'; legs: SwapLeg[]; expectedBts: bigint; minBts: bigint }
  | { ok: false; reason: 'no_pool' | 'zero_out' | 'amount' | 'slippage' };

export type HopCandidate = {
  midAsset: string;
  midFee: MarketFeeSpec;
  firstPools: readonly QuotedPool[];
  secondPools: readonly QuotedPool[];
};

/** Protocol id of liquidity_pool_exchange. */
export const POOL_EXCHANGE_OP = 63;

export function liquidityPoolExchangeFee(globalProperties: unknown): bigint | null {
  if (!globalProperties || typeof globalProperties !== 'object') return null;
  const parameters = (globalProperties as { parameters?: { current_fees?: { scale?: unknown; parameters?: unknown } } }).parameters;
  const fees = parameters?.current_fees;
  const list = fees?.parameters;
  if (!Array.isArray(list)) return null;
  const entry = list.find((item) => Array.isArray(item) && Number(item[0]) === POOL_EXCHANGE_OP);
  if (!entry || typeof entry[1] !== 'object' || !entry[1]) return null;
  const raw = (entry[1] as { fee?: unknown }).fee;
  const fee = typeof raw === 'bigint' ? raw : typeof raw === 'number' && Number.isFinite(raw) ? BigInt(Math.trunc(raw)) : typeof raw === 'string' && /^\d+$/.test(raw) ? BigInt(raw) : null;
  if (fee === null) return null;
  const scaleRaw = fees?.scale;
  const scale = typeof scaleRaw === 'number' && Number.isFinite(scaleRaw) ? BigInt(Math.trunc(scaleRaw)) : typeof scaleRaw === 'string' && /^\d+$/.test(scaleRaw) ? BigInt(scaleRaw) : 10000n;
  return fee * scale / 10000n;
}

export function routeCoreFee(legCount: number, feePerOperation: bigint): bigint {
  return feePerOperation * BigInt(Math.max(0, legCount));
}

function quoteLeg(
  pool: PoolState,
  sellAsset: string,
  sellAmount: bigint,
  sellFee: MarketFeeSpec,
  receiveFee: MarketFeeSpec,
  slippage: number,
): { expected: bigint; minReceive: bigint } | null {
  try {
    const expected = quoteSwap(pool, sellAsset, sellAmount, sellFee, receiveFee);
    const minReceive = minAfterSlippage(expected, slippage);
    if (minReceive <= 0n) return null;
    return { expected, minReceive };
  } catch (error) {
    if (error instanceof Error && error.message === 'slippage') throw error;
    return null;
  }
}

function bestDirect(input: {
  pools: readonly QuotedPool[];
  sellAsset: string;
  sellAmount: bigint;
  sellFee: MarketFeeSpec;
  btsFee: MarketFeeSpec;
  slippage: number;
}): SwapLeg | null {
  let best: SwapLeg | null = null;
  for (const pool of input.pools) {
    if (pool.state.assetA !== input.sellAsset && pool.state.assetB !== input.sellAsset) continue;
    if (pool.state.assetA !== CORE_ASSET_ID && pool.state.assetB !== CORE_ASSET_ID) continue;
    const quoted = quoteLeg(pool.state, input.sellAsset, input.sellAmount, input.sellFee, input.btsFee, input.slippage);
    if (!quoted) continue;
    if (best && quoted.expected <= best.expected) continue;
    best = {
      poolId: pool.id,
      sellAsset: input.sellAsset,
      sellAmount: input.sellAmount.toString(),
      receiveAsset: CORE_ASSET_ID,
      minReceive: quoted.minReceive.toString(),
      expected: quoted.expected,
    };
  }
  return best;
}

function isqrt(value: bigint): bigint {
  if (value < 2n) return value;
  let guess = 1n << BigInt((value.toString(2).length + 1) >> 1);
  for (;;) {
    const next = (guess + value / guess) >> 1n;
    if (next >= guess) return guess;
    guess = next;
  }
}

/**
 * Per-leg tolerance for a two-hop route, in the same hundredths-of-a-percent units as slippage.
 * s_leg = 1 - sqrt(1 - s), rounded down so (1 - s_leg)^2 is never below 1 - s.
 */
export function hopLegSlippage(slippageHundredths: number): number {
  if (!Number.isInteger(slippageHundredths) || slippageHundredths < 0 || slippageHundredths > FEE_PERCENT_MAX) {
    throw new Error('slippage');
  }
  const retain = FEE_PERCENT_MAX - slippageHundredths;
  const product = BigInt(retain) * BigInt(FEE_PERCENT_MAX);
  const floor = isqrt(product);
  const root = floor * floor === product ? floor : floor + 1n;
  const capped = root > BigInt(FEE_PERCENT_MAX) ? BigInt(FEE_PERCENT_MAX) : root;
  return Number(BigInt(FEE_PERCENT_MAX) - capped);
}

function retainFloor(amount: bigint, slippageHundredths: number, atLeastOne: boolean): bigint {
  const kept = minAfterSlippage(amount, hopLegSlippage(slippageHundredths));
  if (kept > 0n) return kept;
  return atLeastOne && amount > 0n ? 1n : 0n;
}

function quoteExpected(
  pool: PoolState,
  sellAsset: string,
  sellAmount: bigint,
  sellFee: MarketFeeSpec,
  receiveFee: MarketFeeSpec,
): bigint | null {
  try {
    const expected = quoteSwap(pool, sellAsset, sellAmount, sellFee, receiveFee);
    return expected > 0n ? expected : null;
  } catch (error) {
    if (error instanceof Error && error.message === 'slippage') throw error;
    return null;
  }
}

function bestHop(input: {
  hops: readonly HopCandidate[];
  sellAsset: string;
  sellAmount: bigint;
  sellFee: MarketFeeSpec;
  btsFee: MarketFeeSpec;
  slippage: number;
}): [SwapLeg, SwapLeg] | null {
  let best: [SwapLeg, SwapLeg] | null = null;
  for (const hop of input.hops) {
    if (hop.midAsset === CORE_ASSET_ID || hop.midAsset === input.sellAsset) continue;
    for (const firstPool of hop.firstPools) {
      const midExpected = quoteExpected(firstPool.state, input.sellAsset, input.sellAmount, input.sellFee, hop.midFee);
      if (!midExpected) continue;
      const midMin = retainFloor(midExpected, input.slippage, true);
      if (midMin <= 0n) continue;
      for (const secondPool of hop.secondPools) {
        const btsExpected = quoteExpected(secondPool.state, hop.midAsset, midExpected, hop.midFee, input.btsFee);
        const btsFromMin = quoteExpected(secondPool.state, hop.midAsset, midMin, hop.midFee, input.btsFee);
        if (!btsExpected || !btsFromMin) continue;
        const minFinal = retainFloor(btsFromMin, input.slippage, false);
        if (minFinal <= 0n) continue;
        if (best && btsExpected <= best[1].expected) continue;
        best = [
          {
            poolId: firstPool.id,
            sellAsset: input.sellAsset,
            sellAmount: input.sellAmount.toString(),
            receiveAsset: hop.midAsset,
            minReceive: midMin.toString(),
            expected: midExpected,
          },
          {
            poolId: secondPool.id,
            sellAsset: hop.midAsset,
            sellAmount: midMin.toString(),
            receiveAsset: CORE_ASSET_ID,
            minReceive: minFinal.toString(),
            expected: btsExpected,
          },
        ];
      }
    }
  }
  return best;
}

export type DustValueRank = {
  id: string;
  symbol: string;
  /** Positive BTS units from choosePoolPlan. Null, zero, or negative means no usable estimate. */
  expectedBts: bigint | null;
};

function rankedBts(value: bigint | null): bigint | null {
  return value !== null && value > 0n ? value : null;
}

function compareRankKey(a: DustValueRank, b: DustValueRank): number {
  if (a.symbol !== b.symbol) return a.symbol < b.symbol ? -1 : 1;
  if (a.id !== b.id) return a.id < b.id ? -1 : 1;
  return 0;
}

/** Largest BTS estimate first. Coins without a usable route follow, ordered by symbol then asset id. */
export function sortDustByBtsValue<T extends DustValueRank>(coins: readonly T[]): T[] {
  return coins.map((coin, index) => ({ coin, index })).sort((a, b) => {
    const left = rankedBts(a.coin.expectedBts);
    const right = rankedBts(b.coin.expectedBts);
    if (left !== null && right === null) return -1;
    if (left === null && right !== null) return 1;
    if (left !== null && right !== null && left !== right) return left > right ? -1 : 1;
    const key = compareRankKey(a.coin, b.coin);
    return key !== 0 ? key : a.index - b.index;
  }).map((item) => item.coin);
}

/** Pick the direct pool or two-hop route that returns the most BTS. No three-pool routes. */
export function choosePoolPlan(input: {
  sellAsset: string;
  sellAmount: bigint;
  sellFee: MarketFeeSpec;
  btsFee: MarketFeeSpec;
  directPools: readonly QuotedPool[];
  hops: readonly HopCandidate[];
  slippage: number;
}): DustPlan {
  if (input.sellAmount <= 0n) return { ok: false, reason: 'amount' };
  if (!Number.isInteger(input.slippage)) return { ok: false, reason: 'slippage' };
  const shared = {
    sellAsset: input.sellAsset,
    sellAmount: input.sellAmount,
    sellFee: input.sellFee,
    btsFee: input.btsFee,
    slippage: input.slippage,
  };
  let direct: SwapLeg | null = null;
  let hop: [SwapLeg, SwapLeg] | null = null;
  try {
    direct = bestDirect({ ...shared, pools: input.directPools });
    if (!direct) hop = bestHop({ ...shared, hops: input.hops });
  } catch (error) {
    if (error instanceof Error && error.message === 'slippage') return { ok: false, reason: 'slippage' };
    throw error;
  }
  if (direct && (!hop || direct.expected >= hop[1].expected)) {
    return { ok: true, kind: 'direct', legs: [direct], expectedBts: direct.expected, minBts: BigInt(direct.minReceive) };
  }
  if (hop) return { ok: true, kind: 'hop', legs: hop, expectedBts: hop[1].expected, minBts: BigInt(hop[1].minReceive) };
  const hadPool = input.directPools.length > 0 || input.hops.length > 0;
  return { ok: false, reason: hadPool ? 'zero_out' : 'no_pool' };
}

export function packDustPlans(input: {
  account: string;
  plans: readonly DustPlan[];
  limit?: number;
}): { ok: true; operations: Operation[]; packed: number; remaining: number } | { ok: false; errors: string[] } {
  const limit = input.limit ?? DUST_PACK;
  const ready = input.plans.filter((plan): plan is Extract<DustPlan, { ok: true }> => plan.ok);
  const packed: Extract<DustPlan, { ok: true }>[] = [];
  let count = 0;
  for (const plan of ready) {
    if (count + plan.legs.length > limit) break;
    packed.push(plan);
    count += plan.legs.length;
  }
  const operations: Operation[] = [];
  for (const plan of packed) {
    for (const leg of plan.legs) {
      const built = buildPoolExchange({
        account: input.account,
        allowPlaceholder: false,
        pool: leg.poolId,
        sellAsset: leg.sellAsset,
        sellAmount: leg.sellAmount,
        receiveAsset: leg.receiveAsset,
        minReceive: leg.minReceive,
      });
      if (!built.ok) return built;
      operations.push(built.operation);
    }
  }
  return { ok: true, operations, packed: packed.length, remaining: ready.length - packed.length };
}

/** One proposal holds the already packed pool swaps. A two-hop pair stays inside this proposal. */
export function wrapDustProposal(input: {
  feePayer: string;
  allowPlaceholder: boolean;
  expiration: string;
  operations: readonly Operation[];
  now?: number;
}): { ok: true; operation: Operation } | { ok: false; errors: string[] } {
  const feePayer = /^1\.2\.(?:0|[1-9]\d*)$/.test(input.feePayer)
    ? input.feePayer
    : input.allowPlaceholder && (input.feePayer === '' || input.feePayer === PLACEHOLDER_ACCOUNT)
      ? PLACEHOLDER_ACCOUNT
      : null;
  if (!feePayer) return { ok: false, errors: ['account'] };
  const expirationProblem = expirationError(input.expiration, input.now);
  if (expirationProblem) return { ok: false, errors: [expirationProblem] };
  if (input.operations.length === 0) return { ok: false, errors: ['none'] };
  if (input.operations.length > DUST_PACK) return { ok: false, errors: ['pack'] };
  if (input.operations.some((op) => op[0] !== 'liquidity_pool_exchange')) return { ok: false, errors: ['not_pool'] };
  return { ok: true, operation: proposalCreateOperation(feePayer, input.expiration, input.operations) };
}
