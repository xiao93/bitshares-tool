import { formatInteger, INT64_MAX, normalizeAmount, toInteger } from './amount.ts';
import { PLACEHOLDER_ACCOUNT, type Operation } from './ops.ts';

const ACCOUNT_ID = /^1\.2\.(?:0|[1-9]\d*)$/;
const ASSET_ID = /^1\.3\.(?:0|[1-9]\d*)$/;
const ORDER_ID = /^1\.7\.(?:0|[1-9]\d*)$/;
const MIN_EXPIRATION_MS = 60_000;

export function orderExpirationError(expiration: string, now = Date.now()): string | null {
  const time = Date.parse(`${expiration}Z`);
  if (!Number.isFinite(time)) return 'expiration';
  if (time < now + MIN_EXPIRATION_MS) return 'expiration_soon';
  return null;
}

function accountOf(account: string, allowPlaceholder: boolean): string | null {
  if (ACCOUNT_ID.test(account)) return account;
  if (allowPlaceholder && (account === '' || account === PLACEHOLDER_ACCOUNT)) return PLACEHOLDER_ACCOUNT;
  return null;
}

export function scaleDecimal(value: string): { numerator: bigint; denominator: bigint } | null {
  const normalized = normalizeAmount(value);
  if (normalized === null) return null;
  const [whole, fraction = ''] = normalized.split('.');
  return {
    numerator: BigInt(whole + fraction),
    denominator: 10n ** BigInt(fraction.length),
  };
}

/** Receive-asset units for selling `sellAmount` at `price` receive-units per 1 sell-unit. Rounds half up. */
export function minReceiveForPrice(sellAmount: bigint, sellPrecision: number, price: string, receivePrecision: number): bigint {
  if (sellAmount <= 0n) throw new Error('amount');
  if (!Number.isInteger(sellPrecision) || !Number.isInteger(receivePrecision) || sellPrecision < 0 || receivePrecision < 0) {
    throw new Error('precision');
  }
  const scaled = scaleDecimal(price);
  if (!scaled || scaled.numerator <= 0n) throw new Error('price');
  const numerator = sellAmount * scaled.numerator * (10n ** BigInt(receivePrecision));
  const denominator = scaled.denominator * (10n ** BigInt(sellPrecision));
  const received = (numerator + denominator / 2n) / denominator;
  if (received <= 0n) throw new Error('min_receive_positive');
  if (received > INT64_MAX) throw new Error('amount');
  return received;
}

export function humanPrice(sellAmount: bigint, sellPrecision: number, receiveAmount: bigint, receivePrecision: number): string {
  if (sellAmount <= 0n || receiveAmount <= 0n) return '0';
  const places = 8;
  const scaled = receiveAmount * (10n ** BigInt(sellPrecision + places)) / (sellAmount * (10n ** BigInt(receivePrecision)));
  const text = formatInteger(scaled.toString(), places);
  return text.replace(/0+$/, '').replace(/\.$/, '');
}

export function buildLimitOrderCreate(input: {
  seller: string;
  allowPlaceholder: boolean;
  sellAsset: string;
  sellAmount: string;
  receiveAsset: string;
  minReceive: string;
  expiration: string;
  fillOrKill: boolean;
}): { ok: true; operation: Operation } | { ok: false; errors: string[] } {
  const errors: string[] = [];
  const seller = accountOf(input.seller, input.allowPlaceholder);
  if (!seller) errors.push('account');
  if (!ASSET_ID.test(input.sellAsset) || !ASSET_ID.test(input.receiveAsset)) errors.push('asset');
  if (input.sellAsset === input.receiveAsset) errors.push('same_asset');
  if (!/^[1-9]\d*$/.test(input.sellAmount)) errors.push('amount');
  if (!/^[1-9]\d*$/.test(input.minReceive)) errors.push('min_receive_positive');
  const expirationProblem = orderExpirationError(input.expiration);
  if (expirationProblem) errors.push(expirationProblem);
  if (errors.length > 0 || !seller) return { ok: false, errors };
  return {
    ok: true,
    operation: ['limit_order_create', {
      seller,
      amount_to_sell: { amount: input.sellAmount, asset_id: input.sellAsset },
      min_to_receive: { amount: input.minReceive, asset_id: input.receiveAsset },
      expiration: input.expiration,
      fill_or_kill: input.fillOrKill,
      extensions: [],
    }],
  };
}

export function buildLimitOrderCancel(input: {
  account: string;
  allowPlaceholder: boolean;
  order: string;
}): { ok: true; operation: Operation } | { ok: false; errors: string[] } {
  const errors: string[] = [];
  const account = accountOf(input.account, input.allowPlaceholder);
  if (!account) errors.push('account');
  if (!ORDER_ID.test(input.order)) errors.push('order');
  if (errors.length > 0 || !account) return { ok: false, errors };
  return {
    ok: true,
    operation: ['limit_order_cancel', {
      fee_paying_account: account,
      order: input.order,
      extensions: [],
    }],
  };
}

export function buildLimitOrderUpdate(input: {
  seller: string;
  allowPlaceholder: boolean;
  order: string;
  sellAsset: string;
  receiveAsset: string;
  currentForSale: bigint;
  newPrice: { sellAmount: string; receiveAmount: string } | null;
  deltaAmount: string | null;
  expiration: string | null;
}): { ok: true; operation: Operation } | { ok: false; errors: string[] } {
  const errors: string[] = [];
  const seller = accountOf(input.seller, input.allowPlaceholder);
  if (!seller) errors.push('account');
  if (!ORDER_ID.test(input.order)) errors.push('order');
  if (!ASSET_ID.test(input.sellAsset) || !ASSET_ID.test(input.receiveAsset) || input.sellAsset === input.receiveAsset) errors.push('asset');
  if (input.newPrice === null && input.deltaAmount === null && input.expiration === null) errors.push('empty_update');
  let delta = 0n;
  if (input.deltaAmount !== null) {
    if (!/^-?[1-9]\d*$/.test(input.deltaAmount)) errors.push('delta');
    else delta = BigInt(input.deltaAmount);
  }
  if (input.deltaAmount !== null && input.currentForSale + delta <= 0n) errors.push('delta_wipes_order');
  if (input.expiration !== null) {
    const problem = orderExpirationError(input.expiration);
    if (problem) errors.push(problem);
  }
  if (input.newPrice) {
    if (!/^[1-9]\d*$/.test(input.newPrice.sellAmount) || !/^[1-9]\d*$/.test(input.newPrice.receiveAmount)) errors.push('price');
  }
  if (errors.length > 0 || !seller) return { ok: false, errors };
  const body: Record<string, unknown> = { seller, order: input.order, extensions: [] };
  if (input.newPrice) {
    body.new_price = {
      base: { amount: input.newPrice.sellAmount, asset_id: input.sellAsset },
      quote: { amount: input.newPrice.receiveAmount, asset_id: input.receiveAsset },
    };
  }
  if (input.deltaAmount !== null) body.delta_amount_to_sell = { amount: input.deltaAmount, asset_id: input.sellAsset };
  if (input.expiration !== null) body.new_expiration = input.expiration;
  return { ok: true, operation: ['limit_order_update', body] };
}

export function parseOrderAmount(human: string, precision: number): string | null {
  try {
    return toInteger(human, precision);
  } catch {
    return null;
  }
}

export const TRADE_ERROR_TEXT: Record<string, [string, string]> = {
  account: ['请先连接钱包，账户必须是 1.2.x。', 'Connect a wallet. The account must be 1.2.x.'],
  asset: ['请填写两个不同的资产，编号是 1.3.x。', 'Enter two different assets. Ids look like 1.3.x.'],
  same_asset: ['卖出和收到的资产不能相同。', 'The asset you sell and the asset you receive must differ.'],
  amount: ['卖出数量必须大于 0。', 'The amount to sell must be greater than 0.'],
  price: ['价格必须大于 0，表示每卖出 1 个最少收到多少。', 'Price must be greater than 0: how much you receive for each 1 you sell.'],
  precision: ['资产精度无效。', 'The asset precision is invalid.'],
  min_receive_positive: ['链上要求最少收到的数量大于 0。请提高价格或增加卖出数量。', 'The chain requires the minimum received to be greater than 0. Raise the price or sell more.'],
  expiration: ['到期时间无效。', 'That expiration is not valid.'],
  expiration_soon: ['链上要求到期时间不早于当前区块。请至少留 1 分钟，避免签名时已经过期。', 'The chain requires the expiration to be no earlier than the current block. Leave at least 1 minute so it is still in the future when you sign.'],
  order: ['订单编号必须是 1.7.x。', 'The order id must be 1.7.x.'],
  empty_update: ['请至少修改价格、数量或到期时间中的一项。', 'Change the price, the amount, or the expiration.'],
  delta: ['数量变化必须是非 0 的整数，减少时加负号。', 'The amount change must be a non-zero number. Use a minus sign to reduce it.'],
  delta_wipes_order: ['减少后的剩余数量必须大于 0。想全部撤下请用撤单。', 'The remaining amount must stay above 0. Cancel the order to remove all of it.'],
  market: ['请先选择两个资产并载入订单簿。', 'Choose both assets and load the order book first.'],
  node: ['公共节点还没有连上。', 'The public node is not connected yet.'],
};
