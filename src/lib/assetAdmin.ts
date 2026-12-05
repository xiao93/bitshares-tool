import { toInteger } from './amount.ts';
import { validatePermissionFlags } from './asset.ts';
import { ZERO_FEE, accountOrPlaceholder } from './propose.ts';
import type { Operation } from './ops.ts';

const ACCOUNT_ID = /^1\.2\.(?:0|[1-9]\d*)$/;
const ASSET_ID = /^1\.3\.(?:0|[1-9]\d*)$/;
const FEE_MAX = 10000;
const OVERRIDE_FLAG = 0x04;
const WHITE_LIST_FLAG = 0x02;

export type CoreRate = {
  base: { amount: string; asset_id: string };
  quote: { amount: string; asset_id: string };
};

export type AssetOptions = {
  maxSupply: string;
  marketFeePercent: number;
  maxMarketFee: string;
  permissions: number;
  flags: number;
  coreExchangeRate: CoreRate;
  whitelistAuthorities: string[];
  blacklistAuthorities: string[];
  whitelistMarkets: string[];
  blacklistMarkets: string[];
  description: string;
  extensions: Record<string, unknown>;
};

export type AssetOptionDraft = {
  description: string;
  marketFeePercent: number;
  maxMarketFee: string;
  takerFeePercent: number | null;
  flags: number;
  whitelistAuthorities: string[];
  blacklistAuthorities: string[];
  whitelistMarkets: string[];
  blacklistMarkets: string[];
};

export type OptionChange = { field: string; from: string; to: string };

export const ASSET_ADMIN_TEXT: Record<string, [string, string]> = {
  account: ['账户必须是 1.2.x。', 'The account must be 1.2.x.'],
  asset: ['资产编号必须是 1.3.x。', 'The asset id must be 1.3.x.'],
  amount: ['数量必须大于 0。', 'The amount must be greater than 0.'],
  balance: ['不能超过账户余额。', 'The amount is larger than the balance.'],
  fees: ['不能超过已累积的市场手续费。', 'The amount is larger than the accumulated market fees.'],
  unchanged: ['没有改动，不必签名。', 'Nothing changed.'],
  flags: ['当前开关超出了发行权限，或包含不能作为开关的位。', 'Flags are outside the issuer permissions, or include a permission-only bit.'],
  market_fee_percent: ['挂单费必须是 0 到 10000 的整数。', 'Maker fee must be an integer from 0 to 10000.'],
  taker_fee_percent: ['吃单费必须是 0 到 10000 的整数。', 'Taker fee must be an integer from 0 to 10000.'],
  max_market_fee: ['市场费上限必须是大于 0 的整数。', 'Max market fee must be an integer greater than 0.'],
  market_overlap: ['白名单市场和黑名单市场不能重叠。', 'Whitelist markets and blacklist markets must not overlap.'],
  whitelist_flag: ['填写白名单或黑名单机构时，必须打开白名单开关。', 'Whitelist or blacklist authorities require the whitelist flag.'],
  list: ['名单里的编号格式不正确。', 'A list entry is not a valid id.'],
  override: ['这个资产没有打开发行人强制转账开关。', 'This asset does not have the override-transfer flag on.'],
  same_issuer: ['新发行者不能是现在的发行者。', 'The new issuer is already the issuer.'],
  owner_key: ['更换发行者必须由当前发行者的所有者权限签名，活跃权限不够。', 'Changing the issuer must be signed by the current issuer owner key. The active key is not enough.'],
};

export function assetAdminText(lang: 'zh' | 'en', code: string): string {
  const known = ASSET_ADMIN_TEXT[code];
  return known ? (lang === 'en' ? known[1] : known[0]) : code;
}

function integerString(value: unknown): string | null {
  if (typeof value === 'bigint') return value.toString();
  if (typeof value === 'number' && Number.isFinite(value)) return String(Math.trunc(value));
  if (typeof value === 'string' && /^\d+$/.test(value)) return value;
  return null;
}

function idList(value: unknown, pattern: RegExp): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === 'string' && pattern.test(item));
}

function sortIds(ids: readonly string[]): string[] {
  return [...new Set(ids)].sort((a, b) => Number(a.split('.')[2] ?? 0) - Number(b.split('.')[2] ?? 0));
}

function sameIds(left: readonly string[], right: readonly string[]): boolean {
  const a = sortIds(left);
  const b = sortIds(right);
  return a.length === b.length && a.every((id, index) => id === b[index]);
}

export function parseAssetOptions(raw: unknown): AssetOptions | null {
  if (!raw || typeof raw !== 'object') return null;
  const options = raw as Record<string, unknown>;
  const maxSupply = integerString(options.max_supply);
  const maxMarketFee = integerString(options.max_market_fee);
  const rate = options.core_exchange_rate as { base?: { amount?: unknown; asset_id?: unknown }; quote?: { amount?: unknown; asset_id?: unknown } } | undefined;
  const baseAmount = integerString(rate?.base?.amount);
  const quoteAmount = integerString(rate?.quote?.amount);
  if (!maxSupply || !maxMarketFee || !baseAmount || !quoteAmount) return null;
  if (typeof rate?.base?.asset_id !== 'string' || typeof rate.quote?.asset_id !== 'string') return null;
  const extensions = options.extensions && typeof options.extensions === 'object' && !Array.isArray(options.extensions)
    ? { ...(options.extensions as Record<string, unknown>) }
    : {};
  return {
    maxSupply,
    marketFeePercent: Number(options.market_fee_percent ?? 0),
    maxMarketFee,
    permissions: Number(options.issuer_permissions ?? 0),
    flags: Number(options.flags ?? 0),
    coreExchangeRate: {
      base: { amount: baseAmount, asset_id: rate.base.asset_id },
      quote: { amount: quoteAmount, asset_id: rate.quote.asset_id },
    },
    whitelistAuthorities: idList(options.whitelist_authorities, ACCOUNT_ID),
    blacklistAuthorities: idList(options.blacklist_authorities, ACCOUNT_ID),
    whitelistMarkets: idList(options.whitelist_markets, ASSET_ID),
    blacklistMarkets: idList(options.blacklist_markets, ASSET_ID),
    description: typeof options.description === 'string' ? options.description : '',
    extensions,
  };
}

export function takerFee(options: AssetOptions): number | null {
  const value = options.extensions.taker_fee_percent;
  return typeof value === 'number' && Number.isInteger(value) ? value : null;
}

export function optionChanges(current: AssetOptions, draft: AssetOptionDraft): OptionChange[] {
  const changes: OptionChange[] = [];
  const push = (field: string, from: string, to: string) => {
    if (from !== to) changes.push({ field, from, to });
  };
  push('description', current.description, draft.description);
  push('market_fee_percent', String(current.marketFeePercent), String(draft.marketFeePercent));
  push('max_market_fee', current.maxMarketFee, draft.maxMarketFee);
  push('taker_fee_percent', takerFee(current)?.toString() ?? '', draft.takerFeePercent?.toString() ?? '');
  push('flags', String(current.flags), String(draft.flags));
  push('whitelist_authorities', sortIds(current.whitelistAuthorities).join(','), sortIds(draft.whitelistAuthorities).join(','));
  push('blacklist_authorities', sortIds(current.blacklistAuthorities).join(','), sortIds(draft.blacklistAuthorities).join(','));
  push('whitelist_markets', sortIds(current.whitelistMarkets).join(','), sortIds(draft.whitelistMarkets).join(','));
  push('blacklist_markets', sortIds(current.blacklistMarkets).join(','), sortIds(draft.blacklistMarkets).join(','));
  return changes;
}

function listError(ids: readonly string[], pattern: RegExp): boolean {
  return ids.some((id) => !pattern.test(id));
}

export function buildAssetUpdate(input: {
  issuer: string;
  allowPlaceholder: boolean;
  assetId: string;
  current: AssetOptions;
  draft: AssetOptionDraft;
}): { ok: true; operation: Operation; changes: OptionChange[] } | { ok: false; errors: string[] } {
  const errors: string[] = [];
  const issuer = accountOrPlaceholder(input.issuer, input.allowPlaceholder);
  if (!issuer) errors.push('account');
  if (!ASSET_ID.test(input.assetId)) errors.push('asset');
  if (!Number.isInteger(input.draft.marketFeePercent) || input.draft.marketFeePercent < 0 || input.draft.marketFeePercent > FEE_MAX) {
    errors.push('market_fee_percent');
  }
  if (input.draft.takerFeePercent !== null && (!Number.isInteger(input.draft.takerFeePercent) || input.draft.takerFeePercent < 0 || input.draft.takerFeePercent > FEE_MAX)) {
    errors.push('taker_fee_percent');
  }
  if (!/^[1-9]\d*$/.test(input.draft.maxMarketFee)) errors.push('max_market_fee');
  if (validatePermissionFlags(input.current.permissions, input.draft.flags)) errors.push('flags');
  if (listError(input.draft.whitelistAuthorities, ACCOUNT_ID) || listError(input.draft.blacklistAuthorities, ACCOUNT_ID)) errors.push('list');
  if (listError(input.draft.whitelistMarkets, ASSET_ID) || listError(input.draft.blacklistMarkets, ASSET_ID)) errors.push('list');
  if (input.draft.whitelistMarkets.some((id) => input.draft.blacklistMarkets.includes(id))) errors.push('market_overlap');
  if ((input.draft.whitelistAuthorities.length > 0 || input.draft.blacklistAuthorities.length > 0) && (input.draft.flags & WHITE_LIST_FLAG) === 0) {
    errors.push('whitelist_flag');
  }
  const changes = optionChanges(input.current, input.draft);
  if (changes.length === 0) errors.push('unchanged');
  if (errors.length > 0 || !issuer) return { ok: false, errors: [...new Set(errors)] };
  const extensions = { ...input.current.extensions };
  if (input.draft.takerFeePercent === null) delete extensions.taker_fee_percent;
  else extensions.taker_fee_percent = input.draft.takerFeePercent;
  return {
    ok: true,
    changes,
    operation: ['asset_update', {
      fee: { ...ZERO_FEE },
      issuer,
      asset_to_update: input.assetId,
      new_options: {
        max_supply: input.current.maxSupply,
        market_fee_percent: input.draft.marketFeePercent,
        max_market_fee: input.draft.maxMarketFee,
        issuer_permissions: input.current.permissions,
        flags: input.draft.flags,
        core_exchange_rate: input.current.coreExchangeRate,
        whitelist_authorities: sortIds(input.draft.whitelistAuthorities),
        blacklist_authorities: sortIds(input.draft.blacklistAuthorities),
        whitelist_markets: sortIds(input.draft.whitelistMarkets),
        blacklist_markets: sortIds(input.draft.blacklistMarkets),
        description: input.draft.description,
        extensions,
      },
      extensions: [],
    }],
  };
}

export function buildAssetReserve(input: {
  payer: string;
  allowPlaceholder: boolean;
  assetId: string;
  amount: string;
  balance?: bigint;
}): { ok: true; operation: Operation } | { ok: false; errors: string[] } {
  const errors: string[] = [];
  const payer = accountOrPlaceholder(input.payer, input.allowPlaceholder);
  if (!payer) errors.push('account');
  if (!ASSET_ID.test(input.assetId)) errors.push('asset');
  if (!/^[1-9]\d*$/.test(input.amount)) errors.push('amount');
  else if (input.balance !== undefined && BigInt(input.amount) > input.balance) errors.push('balance');
  if (errors.length > 0 || !payer) return { ok: false, errors };
  return {
    ok: true,
    operation: ['asset_reserve', {
      fee: { ...ZERO_FEE },
      payer,
      amount_to_reserve: { amount: input.amount, asset_id: input.assetId },
      extensions: [],
    }],
  };
}

export function buildOverrideTransfer(input: {
  issuer: string;
  allowPlaceholder: boolean;
  from: string;
  to: string;
  assetId: string;
  amount: string;
  memo?: string;
  overrideEnabled: boolean;
}): { ok: true; operation: Operation } | { ok: false; errors: string[] } {
  const errors: string[] = [];
  const issuer = accountOrPlaceholder(input.issuer, input.allowPlaceholder);
  if (!issuer) errors.push('account');
  if (!input.overrideEnabled) errors.push('override');
  if (!ACCOUNT_ID.test(input.from) || !ACCOUNT_ID.test(input.to)) errors.push('account');
  if (!ASSET_ID.test(input.assetId)) errors.push('asset');
  if (!/^[1-9]\d*$/.test(input.amount)) errors.push('amount');
  if (errors.length > 0 || !issuer) return { ok: false, errors: [...new Set(errors)] };
  const body: Record<string, unknown> = {
    fee: { ...ZERO_FEE },
    issuer,
    from: input.from,
    to: input.to,
    amount: { amount: input.amount, asset_id: input.assetId },
    extensions: [],
  };
  if (input.memo?.trim()) body.memo = input.memo.trim();
  return { ok: true, operation: ['override_transfer', body] };
}

export function buildAssetUpdateIssuer(input: {
  issuer: string;
  allowPlaceholder: boolean;
  assetId: string;
  newIssuer: string;
}): { ok: true; operation: Operation; warning: 'owner_key' } | { ok: false; errors: string[] } {
  const errors: string[] = [];
  const issuer = accountOrPlaceholder(input.issuer, input.allowPlaceholder);
  if (!issuer) errors.push('account');
  if (!ASSET_ID.test(input.assetId)) errors.push('asset');
  if (!ACCOUNT_ID.test(input.newIssuer)) errors.push('account');
  if (issuer && input.newIssuer === issuer) errors.push('same_issuer');
  if (errors.length > 0 || !issuer) return { ok: false, errors: [...new Set(errors)] };
  return {
    ok: true,
    warning: 'owner_key',
    operation: ['asset_update_issuer', {
      fee: { ...ZERO_FEE },
      issuer,
      asset_to_update: input.assetId,
      new_issuer: input.newIssuer,
      extensions: [],
    }],
  };
}

export function buildAssetClaimFees(input: {
  issuer: string;
  allowPlaceholder: boolean;
  assetId: string;
  amount: string;
  available?: bigint;
}): { ok: true; operation: Operation } | { ok: false; errors: string[] } {
  const errors: string[] = [];
  const issuer = accountOrPlaceholder(input.issuer, input.allowPlaceholder);
  if (!issuer) errors.push('account');
  if (!ASSET_ID.test(input.assetId)) errors.push('asset');
  if (!/^[1-9]\d*$/.test(input.amount)) errors.push('amount');
  else if (input.available !== undefined && BigInt(input.amount) > input.available) errors.push('fees');
  if (errors.length > 0 || !issuer) return { ok: false, errors };
  return {
    ok: true,
    operation: ['asset_claim_fees', {
      fee: { ...ZERO_FEE },
      issuer,
      amount_to_claim: { amount: input.amount, asset_id: input.assetId },
      extensions: [],
    }],
  };
}

export function humanToInteger(human: string, precision: number): string | null {
  try {
    return toInteger(human, precision);
  } catch {
    return null;
  }
}

export function overrideEnabled(flags: number): boolean {
  return (flags & OVERRIDE_FLAG) !== 0;
}

export { sameIds };
