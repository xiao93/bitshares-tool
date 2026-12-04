import { describe, expect, it } from 'vitest';
import {
  buildAssetCreate,
  estimateCreateFee,
  parseAssetCreateFees,
  permissionMask,
  validatePermissionFlags,
  validatePrecision,
  validateSymbol,
  type AssetCreateDraft,
} from './asset.ts';

function draft(overrides: Partial<AssetCreateDraft> = {}): AssetCreateDraft {
  return {
    issuer: '1.2.100',
    symbol: 'MY.A',
    precision: 5,
    description: 'demo',
    maxSupplyHuman: '1000',
    marketFeePercent: 100,
    takerFeePercent: 50,
    maxMarketFeeHuman: null,
    rewardPercent: null,
    coreAmountHuman: '1',
    assetAmountHuman: '2',
    permissions: permissionMask(['charge_market_fee', 'white_list', 'lock_max_supply']),
    flags: permissionMask(['charge_market_fee', 'white_list']),
    whitelistAuthorities: ['1.2.0'],
    blacklistAuthorities: [],
    whitelistMarketFeeSharing: ['1.2.17'],
    whitelistMarkets: ['1.3.0'],
    blacklistMarkets: ['1.3.113'],
    bitasset: null,
    isPredictionMarket: false,
    ...overrides,
  };
}

describe('asset symbol and precision', () => {
  it('accepts a normal symbol and rejects the protocol limits', () => {
    expect(validateSymbol('abc')).toBeNull();
    expect(validateSymbol('A.B1')).toBeNull();
    expect(validateSymbol('AB')).toBe('length');
    expect(validateSymbol('A'.repeat(17))).toBe('length');
    expect(validateSymbol('1ABC')).toBe('start');
    expect(validateSymbol('AB.')).toBe('end');
    expect(validateSymbol('A.B.C')).toBe('dot');
    expect(validateSymbol('BITGOLD')).toBe('bit');
    expect(validateSymbol('A B')).toBe('charset');
    expect(validateSymbol('')).toBe('empty');
  });

  it('keeps precision inside 0 to 12', () => {
    expect(validatePrecision(0)).toBeNull();
    expect(validatePrecision(12)).toBeNull();
    expect(validatePrecision(-1)).toBe('precision');
    expect(validatePrecision(13)).toBe('precision');
    expect(validatePrecision(1.5)).toBe('precision');
  });
});

describe('asset_create payload', () => {
  it('builds permissions, flags, fees and the placeholder core exchange rate', () => {
    const result = buildAssetCreate(draft());
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.operation[0]).toBe('asset_create');
    const body = result.operation[1];
    expect(body.symbol).toBe('MY.A');
    expect(body.precision).toBe(5);
    expect(body.bitasset_opts).toBeNull();
    const options = body.common_options as {
      max_supply: string;
      max_market_fee: string;
      market_fee_percent: number;
      issuer_permissions: number;
      flags: number;
      core_exchange_rate: { base: { asset_id: string; amount: string }; quote: { asset_id: string; amount: string } };
      extensions: { taker_fee_percent?: number; whitelist_market_fee_sharing?: string[] };
    };
    expect(options.max_supply).toBe('100000000');
    expect(options.max_market_fee).toBe('100000000');
    expect(options.issuer_permissions).toBe(0x01 | 0x02 | 0x200);
    expect(options.flags).toBe(0x01 | 0x02);
    expect(options.extensions.taker_fee_percent).toBe(50);
    expect(options.extensions.whitelist_market_fee_sharing).toEqual(['1.2.17']);
    expect(options.core_exchange_rate.base).toEqual({ amount: '100000', asset_id: '1.3.0' });
    expect(options.core_exchange_rate.quote.asset_id).toBe('1.3.1');
    expect(options.core_exchange_rate.quote.amount).toBe('200000');
  });

  it('rejects permission-only bits in flags even when the permission is set', () => {
    expect(validatePermissionFlags(0x20, 0x20)).toBe('permission_only_flag');
    expect(validatePermissionFlags(0x800, 0x800)).toBe('permission_only_flag');
    const result = buildAssetCreate(draft({ permissions: 0x20, flags: 0x20 }));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors).toContain('permission_only_flag');
  });

  it('requires the whitelist flag when authority lists are filled', () => {
    const result = buildAssetCreate(draft({ flags: 0, whitelistAuthorities: ['1.2.0'] }));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors).toContain('whitelist_flag_required');
  });

  it('rejects a zero supply, a zero exchange rate, and a fee above 100%', () => {
    expect(buildAssetCreate(draft({ maxSupplyHuman: '0' })).ok).toBe(false);
    expect(buildAssetCreate(draft({ coreAmountHuman: '0' })).ok).toBe(false);
    const fee = buildAssetCreate(draft({ marketFeePercent: 10001 }));
    expect(fee.ok).toBe(false);
    if (fee.ok) return;
    expect(fee.errors).toContain('market_fee_percent');
  });

  it('rejects a flag that the issuer permission does not allow', () => {
    expect(validatePermissionFlags(0, 0x01)).toBe('flag_without_permission');
    const result = buildAssetCreate(draft({ permissions: 0, flags: 0x01 }));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors).toContain('flag_without_permission');
  });

  it('includes bitasset options only when that section is enabled', () => {
    const off = buildAssetCreate(draft());
    expect(off.ok && off.operation[1].bitasset_opts).toBeNull();
    const on = buildAssetCreate(draft({
      bitasset: {
        shortBackingAsset: '1.3.0',
        feedLifetimeSec: 86400,
        minimumFeeds: 1,
        forceSettlementDelaySec: 86400,
        forceSettlementOffsetPercent: 0,
        maximumForceSettlementVolume: 2000,
        initialCollateralRatio: 1750,
        maintenanceCollateralRatio: null,
        maximumShortSqueezeRatio: null,
        marginCallFeeRatio: null,
        forceSettleFeePercent: null,
        blackSwanResponseMethod: 0,
      },
    }));
    expect(on.ok).toBe(true);
    if (!on.ok) return;
    const opts = on.operation[1].bitasset_opts as { short_backing_asset: string; extensions: { initial_collateral_ratio: number; black_swan_response_method: number } };
    expect(opts.short_backing_asset).toBe('1.3.0');
    expect(opts.extensions.initial_collateral_ratio).toBe(1750);
    expect(opts.extensions.black_swan_response_method).toBe(0);
  });

  it('rejects overlapping market lists and a supply above the protocol cap', () => {
    const overlap = buildAssetCreate(draft({ whitelistMarkets: ['1.3.0'], blacklistMarkets: ['1.3.0'] }));
    expect(overlap.ok).toBe(false);
    const huge = buildAssetCreate(draft({ precision: 0, maxSupplyHuman: '1000000000000001' }));
    expect(huge.ok).toBe(false);
    if (huge.ok) return;
    expect(huge.errors).toContain('max_supply');
  });
});

describe('asset create fee schedule', () => {
  it('reads operation 10 from global properties and scales it', () => {
    const schedule = parseAssetCreateFees({
      parameters: {
        current_fees: {
          scale: 10000,
          parameters: [[10, { symbol3: '100000', symbol4: '40000', long_symbol: 5000, price_per_kbyte: 1024 }]],
        },
      },
    });
    expect(schedule).not.toBeNull();
    if (!schedule) return;
    const estimate = estimateCreateFee(schedule, 'ABCD', 1024);
    expect(estimate.base).toBe(40000n);
    expect(estimate.data).toBe(1024n);
  });
});
