import { formatInteger, toInteger } from './amount.ts';
import type { Operation } from './ops.ts';
import { ZERO_FEE, accountOrPlaceholder } from './propose.ts';

export const RATIO_DENOM = 1000n;
const ASSET_ID = /^1\.3\.(?:0|[1-9]\d*)$/;

export const DEBT_TEXT: Record<string, [string, string]> = {
  account: ['账户必须是 1.2.x。', 'The account must be 1.2.x.'],
  asset: ['资产编号必须是 1.3.x。', 'The asset id must be 1.3.x.'],
  amount: ['数量格式不正确。', 'The amount is not valid.'],
  negative: ['抵押或债务不能变成负数。', 'Collateral or debt would become negative.'],
  close: ['要平仓必须同时把抵押和债务都减到 0。', 'Closing a position requires both collateral and debt to reach 0.'],
  below_mcr: ['调整后的抵押率低于维持抵押率，链上会拒绝。', 'The resulting collateral ratio is below the maintenance ratio, which the chain rejects.'],
  no_feed: ['没有可用喂价，不能判断抵押率。', 'There is no feed, so the collateral ratio cannot be checked.'],
  empty: ['抵押和债务都没有变化。', 'Collateral and debt are both unchanged.'],
  target: ['目标抵押率必须是不小于维持抵押率、且不超过 65535 的整数。', 'Target collateral ratio must be an integer from the maintenance ratio up to 65535.'],
};

export function debtText(lang: 'zh' | 'en', code: string): string {
  const known = DEBT_TEXT[code];
  return known ? (lang === 'en' ? known[1] : known[0]) : code;
}

export function signedUnits(human: string, precision: number): string | null {
  const trimmed = human.trim();
  if (!trimmed || trimmed === '0' || trimmed === '-0') return '0';
  const negative = trimmed.startsWith('-');
  const body = negative ? trimmed.slice(1) : trimmed;
  try {
    const value = toInteger(body, precision);
    return negative ? `-${value}` : value;
  } catch {
    return null;
  }
}

/** Collateral ratio in maintenance-ratio units (1000 = 1.00). Null when there is no debt or no feed. */
export function collateralRatio(collateral: bigint, debt: bigint, feedBase: bigint, feedQuote: bigint): bigint | null {
  if (debt <= 0n || feedBase <= 0n || feedQuote <= 0n || collateral < 0n) return null;
  return collateral * feedQuote * RATIO_DENOM / (debt * feedBase);
}

/** Feed or call price as collateral units per 1 whole debt unit, shown with up to 8 decimals. */
export function unitsPerDebt(collateral: bigint, collateralPrecision: number, debt: bigint, debtPrecision: number, numeratorScale = RATIO_DENOM, divider = RATIO_DENOM): string | null {
  if (debt <= 0n || divider <= 0n) return null;
  const scale = 8;
  const numerator = collateral * (10n ** BigInt(debtPrecision + scale)) * numeratorScale;
  const denominator = debt * (10n ** BigInt(collateralPrecision)) * divider;
  if (denominator === 0n) return null;
  const text = formatInteger((numerator / denominator).toString(), scale);
  return text.replace(/0+$/, '').replace(/\.$/, '');
}

export function feedPrice(feedBase: bigint, collateralPrecision: number, feedQuote: bigint, debtPrecision: number): string | null {
  return unitsPerDebt(feedBase, collateralPrecision, feedQuote, debtPrecision);
}

export function liquidationPrice(collateral: bigint, collateralPrecision: number, debt: bigint, debtPrecision: number, maintenanceRatio: number): string | null {
  if (!Number.isInteger(maintenanceRatio) || maintenanceRatio <= 0) return null;
  return unitsPerDebt(collateral, collateralPrecision, debt, debtPrecision, RATIO_DENOM, BigInt(maintenanceRatio));
}

export function applyDeltas(collateral: bigint, debt: bigint, deltaCollateral: bigint, deltaDebt: bigint): { ok: true; collateral: bigint; debt: bigint } | { ok: false; error: 'negative' } {
  const nextCollateral = collateral + deltaCollateral;
  const nextDebt = debt + deltaDebt;
  if (nextCollateral < 0n || nextDebt < 0n) return { ok: false, error: 'negative' };
  return { ok: true, collateral: nextCollateral, debt: nextDebt };
}

export function positionError(input: {
  collateral: bigint;
  debt: bigint;
  feedBase: bigint;
  feedQuote: bigint;
  maintenanceRatio: number | null;
}): string | null {
  if (input.debt === 0n && input.collateral === 0n) return null;
  if (input.debt === 0n || input.collateral === 0n) return 'close';
  if (input.maintenanceRatio === null || input.feedBase <= 0n || input.feedQuote <= 0n) return 'no_feed';
  const ratio = collateralRatio(input.collateral, input.debt, input.feedBase, input.feedQuote);
  if (ratio === null || ratio < BigInt(input.maintenanceRatio)) return 'below_mcr';
  return null;
}

export function buildCallOrderUpdate(input: {
  account: string;
  allowPlaceholder: boolean;
  collateralAsset: string;
  debtAsset: string;
  deltaCollateral: string;
  deltaDebt: string;
  targetCollateralRatio?: number | null;
  maintenanceRatio?: number | null;
}): { ok: true; operation: Operation } | { ok: false; errors: string[] } {
  const errors: string[] = [];
  const account = accountOrPlaceholder(input.account, input.allowPlaceholder);
  if (!account) errors.push('account');
  if (!ASSET_ID.test(input.collateralAsset) || !ASSET_ID.test(input.debtAsset)) errors.push('asset');
  if (!/^-?(?:0|[1-9]\d*)$/.test(input.deltaCollateral) || !/^-?(?:0|[1-9]\d*)$/.test(input.deltaDebt)) errors.push('amount');
  const target = input.targetCollateralRatio ?? null;
  if (target !== null && (!Number.isInteger(target) || target < 0 || target > 65535)) errors.push('target');
  if (target !== null && input.maintenanceRatio != null && target < input.maintenanceRatio) errors.push('target');
  if (input.deltaCollateral === '0' && input.deltaDebt === '0' && target === null) errors.push('empty');
  if (errors.length > 0 || !account) return { ok: false, errors: [...new Set(errors)] };
  return {
    ok: true,
    operation: ['call_order_update', {
      fee: { ...ZERO_FEE },
      funding_account: account,
      delta_collateral: { amount: input.deltaCollateral, asset_id: input.collateralAsset },
      delta_debt: { amount: input.deltaDebt, asset_id: input.debtAsset },
      extensions: target === null ? {} : { target_collateral_ratio: target },
    }],
  };
}
