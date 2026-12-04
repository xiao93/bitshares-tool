import { formatInteger, toInteger } from './amount.ts';
import type { Operation } from './ops.ts';
import type { ChainReader } from './node.ts';

export const MAX_SHARE_SUPPLY = 10n ** 15n;
export const CORE_ASSET_ID = '1.3.0';
export const NEW_ASSET_PLACEHOLDER_ID = '1.3.1';
export const CORE_PRECISION = 5;

export const PROTOCOL_DEFAULT_FEE_BTS = {
  symbol3: '500000',
  symbol4: '300000',
  longSymbol: '5000',
} as const;

export type AssetBit = {
  key: string;
  mask: number;
  group: 'uia' | 'bitasset';
  kind: 'enable' | 'disable';
};

export const ASSET_BITS: readonly AssetBit[] = [
  { key: 'charge_market_fee', mask: 0x01, group: 'uia', kind: 'enable' },
  { key: 'white_list', mask: 0x02, group: 'uia', kind: 'enable' },
  { key: 'override_authority', mask: 0x04, group: 'uia', kind: 'enable' },
  { key: 'transfer_restricted', mask: 0x08, group: 'uia', kind: 'enable' },
  { key: 'disable_confidential', mask: 0x40, group: 'uia', kind: 'enable' },
  { key: 'lock_max_supply', mask: 0x200, group: 'uia', kind: 'disable' },
  { key: 'disable_new_supply', mask: 0x400, group: 'uia', kind: 'disable' },
  { key: 'disable_force_settle', mask: 0x10, group: 'bitasset', kind: 'enable' },
  { key: 'global_settle', mask: 0x20, group: 'bitasset', kind: 'enable' },
  { key: 'witness_fed_asset', mask: 0x80, group: 'bitasset', kind: 'enable' },
  { key: 'committee_fed_asset', mask: 0x100, group: 'bitasset', kind: 'enable' },
  { key: 'disable_mcr_update', mask: 0x800, group: 'bitasset', kind: 'disable' },
  { key: 'disable_icr_update', mask: 0x1000, group: 'bitasset', kind: 'disable' },
  { key: 'disable_mssr_update', mask: 0x2000, group: 'bitasset', kind: 'disable' },
  { key: 'disable_bsrm_update', mask: 0x4000, group: 'bitasset', kind: 'disable' },
  { key: 'disable_collateral_bidding', mask: 0x8000, group: 'bitasset', kind: 'disable' },
];

const ENABLE_MASK = ASSET_BITS.filter((bit) => bit.kind === 'enable').reduce((mask, bit) => mask | bit.mask, 0);
const KNOWN_MASK = ASSET_BITS.reduce((mask, bit) => mask | bit.mask, 0);

export type SymbolError = 'empty' | 'length' | 'charset' | 'start' | 'end' | 'dot' | 'bit';

export function normalizeSymbol(raw: string): string {
  return raw.trim().toUpperCase();
}

export function validateSymbol(raw: string): SymbolError | null {
  const symbol = normalizeSymbol(raw);
  if (!symbol) return 'empty';
  if (symbol.length < 3 || symbol.length > 16) return 'length';
  if (!/^[A-Z0-9.]+$/.test(symbol)) return 'charset';
  if ((symbol.match(/\./g) ?? []).length > 1) return 'dot';
  if (!/^[A-Z]/.test(symbol)) return 'start';
  if (!/[A-Z0-9]$/.test(symbol)) return 'end';
  if (symbol.startsWith('BIT')) return 'bit';
  return null;
}

export function validatePrecision(value: number): 'precision' | null {
  if (!Number.isInteger(value) || value < 0 || value > 12) return 'precision';
  return null;
}

export function permissionMask(keys: readonly string[]): number {
  return keys.reduce((mask, key) => mask | (ASSET_BITS.find((bit) => bit.key === key)?.mask ?? 0), 0);
}

export function validatePermissionFlags(permissions: number, flags: number): 'unknown_bit' | 'flag_without_permission' | 'feed_conflict' | null {
  if ((permissions & ~KNOWN_MASK) !== 0 || (flags & ~KNOWN_MASK) !== 0) return 'unknown_bit';
  if ((flags & ~permissions & ENABLE_MASK) !== 0) return 'flag_without_permission';
  const witness = 0x80;
  const committee = 0x100;
  if ((permissions & witness) !== 0 && (permissions & committee) !== 0) return 'feed_conflict';
  return null;
}

export type BitassetDraft = {
  shortBackingAsset: string;
  feedLifetimeSec: number;
  minimumFeeds: number;
  forceSettlementDelaySec: number;
  forceSettlementOffsetPercent: number;
  maximumForceSettlementVolume: number;
  initialCollateralRatio: number | null;
  maintenanceCollateralRatio: number | null;
  maximumShortSqueezeRatio: number | null;
  marginCallFeeRatio: number | null;
  forceSettleFeePercent: number | null;
  blackSwanResponseMethod: number | null;
};

export type AssetCreateDraft = {
  issuer: string;
  symbol: string;
  precision: number;
  description: string;
  maxSupplyHuman: string;
  marketFeePercent: number;
  takerFeePercent: number | null;
  maxMarketFeeHuman: string | null;
  rewardPercent: number | null;
  coreAmountHuman: string;
  assetAmountHuman: string;
  permissions: number;
  flags: number;
  whitelistAuthorities: string[];
  blacklistAuthorities: string[];
  whitelistMarkets: string[];
  blacklistMarkets: string[];
  bitasset: BitassetDraft | null;
  isPredictionMarket: boolean;
};

function uint16(value: number, label: string, errors: string[]): number | null {
  if (!Number.isInteger(value) || value < 0 || value > 65535) {
    errors.push(`${label}`);
    return null;
  }
  return value;
}

function optionalUint(value: number | null, max: number, label: string, errors: string[]): number | null {
  if (value === null) return null;
  if (!Number.isInteger(value) || value < 0 || value > max) {
    errors.push(`${label}`);
    return null;
  }
  return value;
}

export function humanSupplyCap(precision: number): string {
  return formatInteger(MAX_SHARE_SUPPLY.toString(), precision);
}

export function buildAssetCreate(draft: AssetCreateDraft): { ok: true; operation: Operation } | { ok: false; errors: string[] } {
  const errors: string[] = [];
  const symbolError = validateSymbol(draft.symbol);
  if (symbolError) errors.push(`symbol:${symbolError}`);
  if (validatePrecision(draft.precision)) errors.push('precision');
  if (!/^1\.2\.(?:0|[1-9]\d*)$/.test(draft.issuer)) errors.push('issuer');
  const permissionError = validatePermissionFlags(draft.permissions, draft.flags);
  if (permissionError) errors.push(permissionError);
  if (draft.isPredictionMarket && !draft.bitasset) errors.push('prediction_requires_bitasset');

  const marketFee = uint16(draft.marketFeePercent, 'market_fee_percent', errors);
  const takerFee = optionalUint(draft.takerFeePercent, 65535, 'taker_fee_percent', errors);
  const reward = optionalUint(draft.rewardPercent, 65535, 'reward_percent', errors);

  let maxSupply = '';
  let maxMarketFee = '';
  let coreAmount = '';
  let assetAmount = '';
  if (!errors.includes('precision')) {
    try {
      maxSupply = toInteger(draft.maxSupplyHuman, draft.precision);
      if (BigInt(maxSupply) > MAX_SHARE_SUPPLY) errors.push('max_supply');
    } catch {
      errors.push('max_supply');
    }
    try {
      maxMarketFee = toInteger(draft.maxMarketFeeHuman ?? draft.maxSupplyHuman, draft.precision);
      if (maxMarketFee && BigInt(maxMarketFee) > MAX_SHARE_SUPPLY) errors.push('max_market_fee');
    } catch {
      errors.push('max_market_fee');
    }
    try {
      coreAmount = toInteger(draft.coreAmountHuman, CORE_PRECISION);
    } catch {
      errors.push('core_exchange_rate');
    }
    try {
      assetAmount = toInteger(draft.assetAmountHuman, draft.precision);
    } catch {
      errors.push('core_exchange_rate');
    }
  }

  const whitelist = new Set(draft.whitelistMarkets);
  if (draft.blacklistMarkets.some((id) => whitelist.has(id))) errors.push('market_overlap');

  let bitasset: Record<string, unknown> | null = null;
  if (draft.bitasset) {
    const item = draft.bitasset;
    if (!/^1\.3\.(?:0|[1-9]\d*)$/.test(item.shortBackingAsset)) errors.push('short_backing_asset');
    if (!Number.isInteger(item.feedLifetimeSec) || item.feedLifetimeSec < 0) errors.push('feed_lifetime_sec');
    if (!Number.isInteger(item.minimumFeeds) || item.minimumFeeds < 0 || item.minimumFeeds > 255) errors.push('minimum_feeds');
    if (!Number.isInteger(item.forceSettlementDelaySec) || item.forceSettlementDelaySec < 0) errors.push('force_settlement_delay_sec');
    uint16(item.forceSettlementOffsetPercent, 'force_settlement_offset_percent', errors);
    uint16(item.maximumForceSettlementVolume, 'maximum_force_settlement_volume', errors);
    const ext: Record<string, number> = {};
    const icr = optionalUint(item.initialCollateralRatio, 65535, 'initial_collateral_ratio', errors);
    const mcr = optionalUint(item.maintenanceCollateralRatio, 65535, 'maintenance_collateral_ratio', errors);
    const mssr = optionalUint(item.maximumShortSqueezeRatio, 65535, 'maximum_short_squeeze_ratio', errors);
    const mcall = optionalUint(item.marginCallFeeRatio, 65535, 'margin_call_fee_ratio', errors);
    const settleFee = optionalUint(item.forceSettleFeePercent, 65535, 'force_settle_fee_percent', errors);
    const bsrm = optionalUint(item.blackSwanResponseMethod, 3, 'black_swan_response_method', errors);
    if (icr !== null) ext.initial_collateral_ratio = icr;
    if (mcr !== null) ext.maintenance_collateral_ratio = mcr;
    if (mssr !== null) ext.maximum_short_squeeze_ratio = mssr;
    if (mcall !== null) ext.margin_call_fee_ratio = mcall;
    if (settleFee !== null) ext.force_settle_fee_percent = settleFee;
    if (bsrm !== null) ext.black_swan_response_method = bsrm;
    bitasset = {
      feed_lifetime_sec: item.feedLifetimeSec,
      minimum_feeds: item.minimumFeeds,
      force_settlement_delay_sec: item.forceSettlementDelaySec,
      force_settlement_offset_percent: item.forceSettlementOffsetPercent,
      maximum_force_settlement_volume: item.maximumForceSettlementVolume,
      short_backing_asset: item.shortBackingAsset,
      extensions: ext,
    };
  }

  if (errors.length > 0 || marketFee === null || !maxSupply || !maxMarketFee || !coreAmount || !assetAmount) {
    return { ok: false, errors: [...new Set(errors)] };
  }

  const extensions: Record<string, number> = {};
  if (reward !== null) extensions.reward_percent = reward;
  if (takerFee !== null) extensions.taker_fee_percent = takerFee;

  const operation: Operation = ['asset_create', {
    issuer: draft.issuer,
    symbol: normalizeSymbol(draft.symbol),
    precision: draft.precision,
    common_options: {
      max_supply: maxSupply,
      market_fee_percent: marketFee,
      max_market_fee: maxMarketFee,
      issuer_permissions: draft.permissions,
      flags: draft.flags,
      core_exchange_rate: {
        base: { amount: coreAmount, asset_id: CORE_ASSET_ID },
        quote: { amount: assetAmount, asset_id: NEW_ASSET_PLACEHOLDER_ID },
      },
      whitelist_authorities: draft.whitelistAuthorities,
      blacklist_authorities: draft.blacklistAuthorities,
      whitelist_markets: draft.whitelistMarkets,
      blacklist_markets: draft.blacklistMarkets,
      description: draft.description,
      extensions,
    },
    bitasset_opts: bitasset,
    is_prediction_market: draft.isPredictionMarket,
    extensions: [],
  }];
  return { ok: true, operation };
}

export type AssetFeeSchedule = {
  symbol3: bigint;
  symbol4: bigint;
  longSymbol: bigint;
  pricePerKbyte: bigint;
  scale: bigint;
};

function asBig(value: unknown): bigint | null {
  if (typeof value === 'bigint') return value;
  if (typeof value === 'number' && Number.isFinite(value)) return BigInt(Math.trunc(value));
  if (typeof value === 'string' && /^-?\d+$/.test(value)) return BigInt(value);
  return null;
}

export function parseAssetCreateFees(globalProperties: unknown): AssetFeeSchedule | null {
  if (!globalProperties || typeof globalProperties !== 'object') return null;
  const parameters = (globalProperties as { parameters?: { current_fees?: { scale?: unknown; parameters?: unknown } } }).parameters;
  const fees = parameters?.current_fees;
  const list = fees?.parameters;
  if (!Array.isArray(list)) return null;
  const entry = list.find((item) => Array.isArray(item) && Number(item[0]) === 10);
  if (!entry || typeof entry[1] !== 'object' || !entry[1]) return null;
  const body = entry[1] as Record<string, unknown>;
  const symbol3 = asBig(body.symbol3);
  const symbol4 = asBig(body.symbol4);
  const longSymbol = asBig(body.long_symbol);
  const pricePerKbyte = asBig(body.price_per_kbyte);
  if (symbol3 === null || symbol4 === null || longSymbol === null || pricePerKbyte === null) return null;
  return { symbol3, symbol4, longSymbol, pricePerKbyte, scale: asBig(fees?.scale) ?? 10000n };
}

export function estimateCreateFee(schedule: AssetFeeSchedule, symbol: string, descriptionBytes: number): { base: bigint; data: bigint; total: bigint } {
  const raw = symbol.length <= 3 ? schedule.symbol3 : symbol.length === 4 ? schedule.symbol4 : schedule.longSymbol;
  const base = raw * schedule.scale / 10000n;
  const bytes = BigInt(Math.max(0, descriptionBytes));
  const data = (bytes * schedule.pricePerKbyte * schedule.scale / 10000n + 1023n) / 1024n;
  return { base, data, total: base + data };
}

export function formatCoreFee(raw: bigint): string {
  return formatInteger(raw.toString(), CORE_PRECISION);
}

export function splitList(text: string): string[] {
  return [...new Set(text.split(/[\s,，]+/).map((item) => item.trim()).filter(Boolean))];
}

export async function resolveAccountIds(reader: ChainReader, inputs: readonly string[]): Promise<string[]> {
  const ids: string[] = [];
  for (const input of inputs) {
    if (/^1\.2\.(?:0|[1-9]\d*)$/.test(input)) {
      const result = await reader.call('get_accounts', [[input], false]);
      const object = Array.isArray(result) ? result[0] as { id?: unknown } | null : null;
      if (!object?.id) throw new Error(`账户不存在：${input}`);
      ids.push(String(object.id));
    } else {
      const name = input.toLowerCase();
      const result = await reader.call('get_accounts', [[name], false]);
      const object = Array.isArray(result) ? result[0] as { id?: unknown } | null : null;
      if (!object?.id) throw new Error(`账户不存在：${input}`);
      ids.push(String(object.id));
    }
  }
  return ids;
}

export async function resolveAssetIds(reader: ChainReader, inputs: readonly string[]): Promise<string[]> {
  if (inputs.length === 0) return [];
  const keys = inputs.map((input) => (/^1\.3\.(?:0|[1-9]\d*)$/.test(input) ? input : input.toUpperCase()));
  const result = await reader.call('get_assets', [keys, false]);
  if (!Array.isArray(result)) throw new Error('资产查询失败');
  return keys.map((key, index) => {
    const object = result[index] as { id?: unknown } | null;
    if (!object?.id) throw new Error(`资产不存在：${key}`);
    return String(object.id);
  });
}
