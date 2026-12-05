import { describe, expect, it } from 'vitest';
import { expirationFromHours } from './expiration.ts';
import {
  buildAssetClaimFees,
  buildAssetReserve,
  buildAssetUpdate,
  buildAssetUpdateIssuer,
  buildOverrideTransfer,
  optionChanges,
  parseAssetOptions,
  type AssetOptions,
} from './assetAdmin.ts';
import { proposeOperation } from './propose.ts';

const now = Date.parse('2026-12-04T18:00:00Z');

const current: AssetOptions = {
  maxSupply: '100000000000',
  marketFeePercent: 0,
  maxMarketFee: '100000000000',
  permissions: 0x07,
  flags: 0,
  coreExchangeRate: {
    base: { amount: '100000', asset_id: '1.3.0' },
    quote: { amount: '100000', asset_id: '1.3.113' },
  },
  whitelistAuthorities: [],
  blacklistAuthorities: [],
  whitelistMarkets: [],
  blacklistMarkets: [],
  description: 'old',
  extensions: {},
};

const draft = {
  description: 'old',
  marketFeePercent: 0,
  maxMarketFee: '100000000000',
  takerFeePercent: null as number | null,
  flags: 0,
  whitelistAuthorities: [] as string[],
  blacklistAuthorities: [] as string[],
  whitelistMarkets: [] as string[],
  blacklistMarkets: [] as string[],
};

describe('asset administration', () => {
  it('updates only changed options and keeps the core exchange rate', () => {
    const parsed = parseAssetOptions({
      max_supply: '100000000000',
      market_fee_percent: 0,
      max_market_fee: '100000000000',
      issuer_permissions: 0x07,
      flags: 0,
      core_exchange_rate: current.coreExchangeRate,
      whitelist_authorities: [],
      blacklist_authorities: [],
      whitelist_markets: [],
      blacklist_markets: [],
      description: 'old',
      extensions: { taker_fee_percent: 10 },
    });
    expect(parsed?.extensions.taker_fee_percent).toBe(10);
    expect(optionChanges(current, draft)).toEqual([]);
    const updated = buildAssetUpdate({
      issuer: '',
      allowPlaceholder: true,
      assetId: '1.3.113',
      current,
      draft: { ...draft, description: 'new', marketFeePercent: 50, takerFeePercent: 20, flags: 1 },
    });
    expect(updated.ok).toBe(true);
    if (!updated.ok) return;
    expect(updated.changes.map((change) => change.field)).toEqual(['description', 'market_fee_percent', 'taker_fee_percent', 'flags']);
    const options = updated.operation[1].new_options as { core_exchange_rate: unknown; issuer_permissions: number; extensions: { taker_fee_percent: number } };
    expect(options.core_exchange_rate).toEqual(current.coreExchangeRate);
    expect(options.issuer_permissions).toBe(current.permissions);
    expect(options.extensions.taker_fee_percent).toBe(20);
    expect(updated.operation[1].fee).toEqual({ amount: 0, asset_id: '1.3.0' });
    expect(buildAssetUpdate({ issuer: '1.2.5', allowPlaceholder: false, assetId: '1.3.113', current, draft }).ok).toBe(false);
  });

  it('burns only up to the balance and claims only accumulated fees', () => {
    const burn = buildAssetReserve({ payer: '1.2.5', allowPlaceholder: false, assetId: '1.3.113', amount: '10', balance: 10n });
    expect(burn.ok).toBe(true);
    if (!burn.ok) return;
    expect(burn.operation[0]).toBe('asset_reserve');
    expect(buildAssetReserve({ payer: '1.2.5', allowPlaceholder: false, assetId: '1.3.113', amount: '11', balance: 10n }).ok).toBe(false);
    const claim = buildAssetClaimFees({ issuer: '1.2.5', allowPlaceholder: false, assetId: '1.3.113', amount: '4', available: 4n });
    expect(claim.ok).toBe(true);
    if (!claim.ok) return;
    expect(claim.operation[0]).toBe('asset_claim_fees');
    expect(buildAssetClaimFees({ issuer: '1.2.5', allowPlaceholder: false, assetId: '1.3.113', amount: '5', available: 4n }).ok).toBe(false);
  });

  it('allows override transfer only when the flag is on, and warns on issuer change', () => {
    expect(buildOverrideTransfer({
      issuer: '1.2.5', allowPlaceholder: false, from: '1.2.8', to: '1.2.9', assetId: '1.3.113', amount: '1', overrideEnabled: false,
    }).ok).toBe(false);
    const forced = buildOverrideTransfer({
      issuer: '1.2.5', allowPlaceholder: false, from: '1.2.8', to: '1.2.9', assetId: '1.3.113', amount: '1', memo: '收回', overrideEnabled: true,
    });
    expect(forced.ok).toBe(true);
    if (!forced.ok) return;
    expect(forced.operation[0]).toBe('override_transfer');
    expect(forced.operation[1].memo).toBe('收回');
    const change = buildAssetUpdateIssuer({ issuer: '1.2.5', allowPlaceholder: false, assetId: '1.3.113', newIssuer: '1.2.9' });
    expect(change.ok).toBe(true);
    if (!change.ok) return;
    expect(change.warning).toBe('owner_key');
    expect(change.operation[0]).toBe('asset_update_issuer');
    const proposal = proposeOperation({
      feePayer: '',
      allowPlaceholder: true,
      expiration: expirationFromHours(24, now),
      operation: change.operation,
      now,
    });
    expect(proposal.ok).toBe(true);
    if (!proposal.ok) return;
    expect(proposal.operation[0]).toBe('proposal_create');
    expect((proposal.operation[1].proposed_ops as OperationLike[])[0][0]).toBe('asset_update_issuer');
  });
});

type OperationLike = [string, unknown];
