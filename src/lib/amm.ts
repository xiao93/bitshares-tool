import { toInteger } from './amount.ts';
import type { Operation } from './ops.ts';

export const FEE_PERCENT_MAX = 10000;
export const PLACEHOLDER_ACCOUNT = '1.2.x';

export type MarketFeeSpec = {
  enabled: boolean;
  makerPercent: number;
  takerPercent: number;
  maxFee: bigint;
};

export type PoolState = {
  assetA: string;
  assetB: string;
  balanceA: bigint;
  balanceB: bigint;
  takerFeePercent: number;
  withdrawalFeePercent: number;
  virtualValue: bigint;
  shareSupply: bigint;
};

export function marketFee(amount: bigint, spec: MarketFeeSpec, maker: boolean): bigint {
  if (!spec.enabled || amount <= 0n) return 0n;
  const percent = maker ? spec.makerPercent : spec.takerPercent;
  if (!Number.isInteger(percent) || percent < 0 || percent > FEE_PERCENT_MAX) {
    throw new Error('fee_percent');
  }
  let fee = amount * BigInt(percent) / 10000n;
  if (fee > spec.maxFee) fee = spec.maxFee;
  if (fee < 0n) fee = 0n;
  return fee;
}

export function quoteSwap(pool: PoolState, sellAssetId: string, sellAmount: bigint, sellFee: MarketFeeSpec, receiveFee: MarketFeeSpec): bigint {
  if (sellAmount <= 0n) throw new Error('amount');
  if (sellAssetId !== pool.assetA && sellAssetId !== pool.assetB) throw new Error('sell_asset');
  if (pool.balanceA <= 0n || pool.balanceB <= 0n || pool.virtualValue <= 0n) throw new Error('pool_empty');
  const sellingA = sellAssetId === pool.assetA;
  const makerFee = marketFee(sellAmount, sellFee, true);
  if (makerFee >= sellAmount) throw new Error('maker_fee');
  const receivedByPool = sellAmount - makerFee;
  const balanceIn = sellingA ? pool.balanceA : pool.balanceB;
  const balanceOut = sellingA ? pool.balanceB : pool.balanceA;
  const newIn = balanceIn + receivedByPool;
  const newOut = (pool.virtualValue + newIn - 1n) / newIn;
  if (newOut > balanceOut) throw new Error('pool_empty');
  const delta = balanceOut - newOut;
  const poolTakerFee = delta * BigInt(pool.takerFeePercent) / 10000n;
  if (poolTakerFee > delta) throw new Error('fee_percent');
  const poolPays = delta - poolTakerFee;
  const takerMarketFee = marketFee(poolPays, receiveFee, false);
  if (takerMarketFee > poolPays) throw new Error('taker_fee');
  return poolPays - takerMarketFee;
}

export function minAfterSlippage(amount: bigint, slippageHundredths: number): bigint {
  if (!Number.isInteger(slippageHundredths) || slippageHundredths < 0 || slippageHundredths > FEE_PERCENT_MAX) {
    throw new Error('slippage');
  }
  return amount * BigInt(FEE_PERCENT_MAX - slippageHundredths) / 10000n;
}

export function matchingDeposit(amount: bigint, thisBalance: bigint, otherBalance: bigint): bigint {
  if (amount <= 0n) throw new Error('amount');
  if (thisBalance <= 0n || otherBalance <= 0n) return 0n;
  return amount * otherBalance / thisBalance;
}

export function quoteDeposit(pool: PoolState, amountA: bigint, amountB: bigint): { usedA: bigint; usedB: bigint; shares: bigint } {
  if (amountA <= 0n || amountB <= 0n) throw new Error('amount');
  if (pool.balanceA === 0n && pool.balanceB === 0n) {
    const shares = amountA > amountB ? amountA : amountB;
    return { usedA: amountA, usedB: amountB, shares };
  }
  if (pool.shareSupply <= 0n) throw new Error('pool_empty');
  const ifA = pool.shareSupply * amountA / pool.balanceA;
  const ifB = pool.shareSupply * amountB / pool.balanceB;
  const shares = ifA < ifB ? ifA : ifB;
  if (shares <= 0n) throw new Error('amount');
  const usedA = (shares * pool.balanceA + pool.shareSupply - 1n) / pool.shareSupply;
  const usedB = (shares * pool.balanceB + pool.shareSupply - 1n) / pool.shareSupply;
  return { usedA, usedB, shares };
}

export function quoteWithdraw(pool: PoolState, shareAmount: bigint): { amountA: bigint; amountB: bigint } {
  if (shareAmount <= 0n) throw new Error('amount');
  if (pool.shareSupply <= 0n || shareAmount > pool.shareSupply) throw new Error('shares');
  if (shareAmount === pool.shareSupply) return { amountA: pool.balanceA, amountB: pool.balanceB };
  const grossA = shareAmount * pool.balanceA / pool.shareSupply;
  const grossB = shareAmount * pool.balanceB / pool.shareSupply;
  const feeA = grossA * BigInt(pool.withdrawalFeePercent) / 10000n;
  const feeB = grossB * BigInt(pool.withdrawalFeePercent) / 10000n;
  return { amountA: grossA - feeA, amountB: grossB - feeB };
}

export function validateFeePercent(value: number): boolean {
  return Number.isInteger(value) && value >= 0 && value <= FEE_PERCENT_MAX;
}

function assetInstance(id: string): bigint {
  return BigInt(id.slice(id.lastIndexOf('.') + 1));
}

export function orderPoolAssets(assetA: string, assetB: string): { assetA: string; assetB: string; swapped: boolean } {
  if (assetInstance(assetA) < assetInstance(assetB)) return { assetA, assetB, swapped: false };
  if (assetInstance(assetA) === assetInstance(assetB)) return { assetA, assetB, swapped: false };
  return { assetA: assetB, assetB: assetA, swapped: true };
}

function accountOf(account: string, allowPlaceholder: boolean): string | null {
  if (/^1\.2\.(?:0|[1-9]\d*)$/.test(account)) return account;
  if (allowPlaceholder && (account === '' || account === PLACEHOLDER_ACCOUNT)) return PLACEHOLDER_ACCOUNT;
  return null;
}

function positiveAmount(human: string, precision: number): string | null {
  try {
    return toInteger(human, precision);
  } catch {
    return null;
  }
}

export function buildPoolExchange(input: {
  account: string;
  allowPlaceholder: boolean;
  pool: string;
  sellAsset: string;
  sellAmount: string;
  receiveAsset: string;
  minReceive: string;
}): { ok: true; operation: Operation } | { ok: false; errors: string[] } {
  const errors: string[] = [];
  const account = accountOf(input.account, input.allowPlaceholder);
  if (!account) errors.push('account');
  if (!/^1\.19\.(?:0|[1-9]\d*)$/.test(input.pool)) errors.push('pool');
  if (!/^1\.3\.(?:0|[1-9]\d*)$/.test(input.sellAsset) || !/^1\.3\.(?:0|[1-9]\d*)$/.test(input.receiveAsset)) errors.push('asset');
  if (input.sellAsset === input.receiveAsset) errors.push('same_asset');
  if (!/^[1-9]\d*$|^0$/.test(input.sellAmount) || BigInt(input.sellAmount || '0') <= 0n) errors.push('amount');
  if (!/^\d+$/.test(input.minReceive)) errors.push('min_receive');
  else if (BigInt(input.minReceive) <= 0n) errors.push('min_receive_positive');
  if (errors.length > 0 || !account) return { ok: false, errors };
  return {
    ok: true,
    operation: ['liquidity_pool_exchange', {
      account,
      pool: input.pool,
      amount_to_sell: { amount: input.sellAmount, asset_id: input.sellAsset },
      min_to_receive: { amount: input.minReceive, asset_id: input.receiveAsset },
      extensions: [],
    }],
  };
}

export function buildPoolDeposit(input: {
  account: string;
  allowPlaceholder: boolean;
  pool: string;
  assetA: string;
  assetB: string;
  amountA: string;
  amountB: string;
}): { ok: true; operation: Operation } | { ok: false; errors: string[] } {
  const errors: string[] = [];
  const account = accountOf(input.account, input.allowPlaceholder);
  if (!account) errors.push('account');
  if (!/^1\.19\.(?:0|[1-9]\d*)$/.test(input.pool)) errors.push('pool');
  if (BigInt(input.amountA || '0') <= 0n || BigInt(input.amountB || '0') <= 0n) errors.push('amount');
  if (errors.length > 0 || !account) return { ok: false, errors };
  return {
    ok: true,
    operation: ['liquidity_pool_deposit', {
      account,
      pool: input.pool,
      amount_a: { amount: input.amountA, asset_id: input.assetA },
      amount_b: { amount: input.amountB, asset_id: input.assetB },
      extensions: [],
    }],
  };
}

export function buildPoolWithdraw(input: {
  account: string;
  allowPlaceholder: boolean;
  pool: string;
  shareAsset: string;
  shareAmount: string;
}): { ok: true; operation: Operation } | { ok: false; errors: string[] } {
  const errors: string[] = [];
  const account = accountOf(input.account, input.allowPlaceholder);
  if (!account) errors.push('account');
  if (!/^1\.19\.(?:0|[1-9]\d*)$/.test(input.pool)) errors.push('pool');
  if (BigInt(input.shareAmount || '0') <= 0n) errors.push('amount');
  if (errors.length > 0 || !account) return { ok: false, errors };
  return {
    ok: true,
    operation: ['liquidity_pool_withdraw', {
      account,
      pool: input.pool,
      share_amount: { amount: input.shareAmount, asset_id: input.shareAsset },
      extensions: [],
    }],
  };
}

export function buildPoolCreate(input: {
  account: string;
  allowPlaceholder: boolean;
  assetA: string;
  assetB: string;
  shareAsset: string;
  takerFeePercent: number;
  withdrawalFeePercent: number;
}): { ok: true; operation: Operation; swapped: boolean } | { ok: false; errors: string[] } {
  const errors: string[] = [];
  const account = accountOf(input.account, input.allowPlaceholder);
  if (!account) errors.push('account');
  if (![input.assetA, input.assetB, input.shareAsset].every((id) => /^1\.3\.(?:0|[1-9]\d*)$/.test(id))) errors.push('asset');
  if (input.assetA === input.assetB || input.shareAsset === input.assetA || input.shareAsset === input.assetB) errors.push('same_asset');
  if (!validateFeePercent(input.takerFeePercent)) errors.push('taker_fee_percent');
  if (!validateFeePercent(input.withdrawalFeePercent)) errors.push('withdrawal_fee_percent');
  if (errors.length > 0 || !account) return { ok: false, errors };
  const ordered = orderPoolAssets(input.assetA, input.assetB);
  return {
    ok: true,
    swapped: ordered.swapped,
    operation: ['liquidity_pool_create', {
      account,
      asset_a: ordered.assetA,
      asset_b: ordered.assetB,
      share_asset: input.shareAsset,
      taker_fee_percent: input.takerFeePercent,
      withdrawal_fee_percent: input.withdrawalFeePercent,
      extensions: [],
    }],
  };
}

export function buildPoolUpdate(input: {
  account: string;
  allowPlaceholder: boolean;
  pool: string;
  takerFeePercent: number | null;
  withdrawalFeePercent: number | null;
  currentWithdrawalFeePercent: number;
}): { ok: true; operation: Operation } | { ok: false; errors: string[] } {
  const errors: string[] = [];
  const account = accountOf(input.account, input.allowPlaceholder);
  if (!account) errors.push('account');
  if (!/^1\.19\.(?:0|[1-9]\d*)$/.test(input.pool)) errors.push('pool');
  if (input.takerFeePercent === null && input.withdrawalFeePercent === null) errors.push('empty_update');
  if (input.takerFeePercent !== null && !validateFeePercent(input.takerFeePercent)) errors.push('taker_fee_percent');
  if (input.withdrawalFeePercent !== null && input.withdrawalFeePercent !== 0) errors.push('withdrawal_only_zero');
  if (input.takerFeePercent !== null && input.currentWithdrawalFeePercent !== 0 && input.withdrawalFeePercent !== 0) {
    errors.push('taker_requires_zero_withdrawal');
  }
  if (errors.length > 0 || !account) return { ok: false, errors };
  const body: Record<string, unknown> = { account, pool: input.pool, extensions: [] };
  if (input.takerFeePercent !== null) body.taker_fee_percent = input.takerFeePercent;
  if (input.withdrawalFeePercent !== null) body.withdrawal_fee_percent = input.withdrawalFeePercent;
  return { ok: true, operation: ['liquidity_pool_update', body] };
}

export function buildPoolDelete(input: {
  account: string;
  allowPlaceholder: boolean;
  pool: string;
  empty: boolean;
}): { ok: true; operation: Operation } | { ok: false; errors: string[] } {
  const errors: string[] = [];
  const account = accountOf(input.account, input.allowPlaceholder);
  if (!account) errors.push('account');
  if (!/^1\.19\.(?:0|[1-9]\d*)$/.test(input.pool)) errors.push('pool');
  if (!input.empty) errors.push('pool_not_empty');
  if (errors.length > 0 || !account) return { ok: false, errors };
  return {
    ok: true,
    operation: ['liquidity_pool_delete', { account, pool: input.pool, extensions: [] }],
  };
}

export function parseHuman(human: string, precision: number): string | null {
  return positiveAmount(human, precision);
}

export const AMM_ERROR_TEXT: Record<string, [string, string]> = {
  account: ['请先连接钱包，账户必须是 1.2.x。', 'Connect a wallet. The account must be 1.2.x.'],
  pool: ['池子编号必须是 1.19.x。', 'The pool id must be 1.19.x.'],
  asset: ['资产编号必须是 1.3.x。', 'Asset ids must be 1.3.x.'],
  same_asset: ['两个资产不能相同，份额资产也不能和池子资产相同。', 'The two assets must differ, and the share asset must be a third asset.'],
  amount: ['数量必须大于 0。', 'The amount must be greater than 0.'],
  min_receive: ['最少收到的数量无效。', 'The minimum received amount is invalid.'],
  min_receive_positive: ['链上要求最少收到的数量大于 0。请降低滑点，或增加卖出数量。', 'The chain requires the minimum received to be greater than 0. Lower the slippage or increase the sell amount.'],
  taker_fee_percent: ['吃单费必须是 0 到 10000 的整数，10000 表示 100%。', 'Taker fee must be an integer from 0 to 10000, where 10000 means 100%.'],
  withdrawal_fee_percent: ['撤出费必须是 0 到 10000 的整数，10000 表示 100%。', 'Withdrawal fee must be an integer from 0 to 10000, where 10000 means 100%.'],
  withdrawal_only_zero: ['链上更新时，撤出费只能改成 0。', 'On chain, the withdrawal fee can only be updated to 0.'],
  taker_requires_zero_withdrawal: ['只有当前撤出费已经是 0，或者这次更新同时把撤出费设为 0 时，才能修改吃单费。', 'The taker fee can be changed only when the current withdrawal fee is 0, or when this update also sets the withdrawal fee to 0.'],
  empty_update: ['请至少填写一个要修改的费率。', 'Enter at least one fee to update.'],
  pool_not_empty: ['只有两边余额都是 0 的池子才能删除，而且账户必须是份额资产的发行者。', 'Only an empty pool can be deleted, and the account must be the share asset issuer.'],
  pool_empty: ['池子还没有流动性，不能按这个价格兑换。', 'The pool has no liquidity, so this exchange cannot be priced.'],
  maker_fee: ['卖出资产的市场费太高，池子收不到数量。', 'The maker market fee leaves nothing for the pool.'],
  taker_fee: ['收到资产的市场费不低于兑换所得。', 'The taker market fee is not smaller than the amount received.'],
  sell_asset: ['卖出的资产不是这个池子的一边。', 'The sold asset is not one side of this pool.'],
  slippage: ['滑点必须是 0 到 10000，100 表示 1%。', 'Slippage must be from 0 to 10000, where 100 means 1%.'],
  shares: ['份额不能超过池子当前的份额总量。', 'Share amount cannot exceed the current share supply.'],
  fee_percent: ['费率超出 0 到 10000。', 'A fee percent is outside 0 to 10000.'],
};
