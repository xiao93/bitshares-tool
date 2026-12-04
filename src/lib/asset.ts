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
  /** These bits are rejected by the chain if they appear in flags. */
  permissionOnly?: boolean;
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
  { key: 'global_settle', mask: 0x20, group: 'bitasset', kind: 'enable', permissionOnly: true },
  { key: 'witness_fed_asset', mask: 0x80, group: 'bitasset', kind: 'enable' },
  { key: 'committee_fed_asset', mask: 0x100, group: 'bitasset', kind: 'enable' },
  { key: 'disable_mcr_update', mask: 0x800, group: 'bitasset', kind: 'disable', permissionOnly: true },
  { key: 'disable_icr_update', mask: 0x1000, group: 'bitasset', kind: 'disable', permissionOnly: true },
  { key: 'disable_mssr_update', mask: 0x2000, group: 'bitasset', kind: 'disable', permissionOnly: true },
  { key: 'disable_bsrm_update', mask: 0x4000, group: 'bitasset', kind: 'disable', permissionOnly: true },
  { key: 'disable_collateral_bidding', mask: 0x8000, group: 'bitasset', kind: 'disable' },
];

const ENABLE_MASK = ASSET_BITS.filter((bit) => bit.kind === 'enable').reduce((mask, bit) => mask | bit.mask, 0);
const KNOWN_MASK = ASSET_BITS.reduce((mask, bit) => mask | bit.mask, 0);
export const PERMISSION_ONLY_MASK = ASSET_BITS.filter((bit) => bit.permissionOnly).reduce((mask, bit) => mask | bit.mask, 0);
export const DEFAULT_UIA_PERMISSIONS = ['charge_market_fee', 'white_list', 'override_authority', 'transfer_restricted', 'disable_confidential'] as const;
export const WHITE_LIST_FLAG = 0x02;
const FEE_PERCENT_MAX = 10000;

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

export function validatePermissionFlags(permissions: number, flags: number): 'unknown_bit' | 'flag_without_permission' | 'permission_only_flag' | 'feed_conflict' | null {
  if ((permissions & ~KNOWN_MASK) !== 0 || (flags & ~KNOWN_MASK) !== 0) return 'unknown_bit';
  if ((flags & PERMISSION_ONLY_MASK) !== 0) return 'permission_only_flag';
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
  whitelistMarketFeeSharing: string[];
  whitelistMarkets: string[];
  blacklistMarkets: string[];
  bitasset: BitassetDraft | null;
  isPredictionMarket: boolean;
  /** Preview may omit a real 1.2.x issuer. The operation then uses the placeholder 1.2.x. */
  allowMissingIssuer?: boolean;
};

function boundedInt(value: number, max: number, label: string, errors: string[]): number | null {
  if (!Number.isInteger(value) || value < 0 || value > max) {
    errors.push(label);
    return null;
  }
  return value;
}

function uint16(value: number, label: string, errors: string[]): number | null {
  return boundedInt(value, 65535, label, errors);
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
  const issuerReady = /^1\.2\.(?:0|[1-9]\d*)$/.test(draft.issuer);
  if (!issuerReady && !draft.allowMissingIssuer) errors.push('issuer');
  const permissionError = validatePermissionFlags(draft.permissions, draft.flags);
  if (permissionError) errors.push(permissionError);
  if (draft.isPredictionMarket && !draft.bitasset) errors.push('prediction_requires_bitasset');

  const marketFee = boundedInt(draft.marketFeePercent, FEE_PERCENT_MAX, 'market_fee_percent', errors);
  const takerFee = optionalUint(draft.takerFeePercent, FEE_PERCENT_MAX, 'taker_fee_percent', errors);
  const reward = optionalUint(draft.rewardPercent, FEE_PERCENT_MAX, 'reward_percent', errors);
  if ((draft.whitelistAuthorities.length > 0 || draft.blacklistAuthorities.length > 0) && (draft.flags & WHITE_LIST_FLAG) === 0) {
    errors.push('whitelist_flag_required');
  }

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

  const extensions: Record<string, number | string[]> = {};
  if (reward !== null) extensions.reward_percent = reward;
  if (takerFee !== null) extensions.taker_fee_percent = takerFee;
  if (draft.whitelistMarketFeeSharing.length > 0) extensions.whitelist_market_fee_sharing = draft.whitelistMarketFeeSharing;

  const operation: Operation = ['asset_create', {
    issuer: issuerReady ? draft.issuer : '1.2.x',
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

export const ASSET_ERROR_TEXT: Record<string, [string, string]> = {
  'symbol:empty': ['请填写资产符号。', 'Enter an asset symbol.'],
  'symbol:length': ['符号长度必须是 3 到 16 位。', 'The symbol must be 3 to 16 characters.'],
  'symbol:charset': ['符号只能包含大写字母、数字和最多一个点。', 'The symbol can contain only letters, digits, and at most one dot.'],
  'symbol:start': ['符号必须以字母开头。', 'The symbol must start with a letter.'],
  'symbol:end': ['符号必须以字母或数字结尾。', 'The symbol must end with a letter or digit.'],
  'symbol:dot': ['符号里最多只能有一个点。', 'The symbol can contain at most one dot.'],
  'symbol:bit': ['符号不能以 BIT 开头。', 'The symbol must not start with BIT.'],
  precision: ['精度必须是 0 到 12 的整数。', 'Precision must be an integer from 0 to 12.'],
  issuer: ['发行者必须是已连接账户的 1.2.x 编号。', 'The issuer must be the connected account id, 1.2.x.'],
  unknown_bit: ['权限或开关里有未知的位。', 'Permissions or flags contain an unknown bit.'],
  flag_without_permission: ['当前开关打开时，对应的权限也必须打开。', 'A flag can be on only when its permission is also on.'],
  permission_only_flag: ['全局清算和几项锁定位只能写在权限里，不能作为当前开关。', 'Global settlement and several lock bits can only be permissions, not flags.'],
  feed_conflict: ['见证人喂价和委员会喂价不能同时打开。', 'Witness feed and committee feed cannot both be enabled.'],
  prediction_requires_bitasset: ['预测市场必须同时启用智能资产。', 'A prediction market also requires smartcoin options.'],
  market_fee_percent: ['挂单费必须是 0 到 10000 的整数，10000 表示 100%。', 'Maker fee must be an integer from 0 to 10000, where 10000 means 100%.'],
  taker_fee_percent: ['吃单费必须是 0 到 10000 的整数，10000 表示 100%。', 'Taker fee must be an integer from 0 to 10000, where 10000 means 100%.'],
  reward_percent: ['奖励比例必须是 0 到 10000 的整数，10000 表示 100%。', 'Reward percent must be an integer from 0 to 10000, where 10000 means 100%.'],
  max_supply: ['最大供应量必须大于 0，并且不能超过 1e15 个最小单位。', 'Max supply must be greater than 0 and cannot exceed 1e15 smallest units.'],
  max_market_fee: ['市场费上限必须大于 0，并且不能超过 1e15 个最小单位。', 'Max market fee must be greater than 0 and cannot exceed 1e15 smallest units.'],
  core_exchange_rate: ['核心兑换率的两边数量都必须大于 0。', 'Both amounts in the core exchange rate must be greater than 0.'],
  market_overlap: ['允许的交易对和禁止的交易对不能重叠。', 'Whitelist markets and blacklist markets must not overlap.'],
  whitelist_flag_required: ['填写了白名单或黑名单机构时，必须打开白名单的当前开关。', 'Whitelist or blacklist authorities require the whitelist flag to be on.'],
  node_required: ['名单和抵押资产需要先连上公共节点才能解析。', 'Connect the public node before account or asset names can be resolved.'],
  short_backing_asset: ['抵押资产必须是 1.3.x。', 'The backing asset must be an asset id, 1.3.x.'],
  feed_lifetime_sec: ['喂价有效期必须是不小于 0 的整数秒。', 'Feed lifetime must be a whole number of seconds, zero or more.'],
  minimum_feeds: ['最少喂价数必须是 0 到 255 的整数。', 'Minimum feeds must be an integer from 0 to 255.'],
  force_settlement_delay_sec: ['强平延迟必须是不小于 0 的整数秒。', 'Force-settlement delay must be a whole number of seconds, zero or more.'],
  force_settlement_offset_percent: ['强平偏移必须是 0 到 65535 的整数。', 'Force-settlement offset must be an integer from 0 to 65535.'],
  maximum_force_settlement_volume: ['每周期强平量必须是 0 到 65535 的整数。', 'Maximum force-settlement volume must be an integer from 0 to 65535.'],
  initial_collateral_ratio: ['初始抵押率必须是 0 到 65535 的整数。', 'Initial collateral ratio must be an integer from 0 to 65535.'],
  maintenance_collateral_ratio: ['维持抵押率必须是 0 到 65535 的整数。', 'Maintenance collateral ratio must be an integer from 0 to 65535.'],
  maximum_short_squeeze_ratio: ['强平抵押率必须是 0 到 65535 的整数。', 'Maximum short squeeze ratio must be an integer from 0 to 65535.'],
  margin_call_fee_ratio: ['追保费必须是 0 到 65535 的整数。', 'Margin call fee must be an integer from 0 to 65535.'],
  force_settle_fee_percent: ['强平费必须是 0 到 65535 的整数。', 'Force-settle fee must be an integer from 0 to 65535.'],
  black_swan_response_method: ['黑天鹅处理必须是 0、1、2 或 3。', 'Black swan response must be 0, 1, 2, or 3.'],
};

export function assetErrorText(lang: 'zh' | 'en', code: string): string {
  const known = ASSET_ERROR_TEXT[code];
  if (!known) return code;
  return lang === 'en' ? known[1] : known[0];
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
