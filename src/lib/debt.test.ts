import { describe, expect, it } from 'vitest';
import { expirationFromHours } from './expiration.ts';
import {
  applyDeltas,
  buildCallOrderUpdate,
  collateralRatio,
  feedPrice,
  liquidationPrice,
  positionError,
  signedUnits,
} from './debt.ts';
import { proposeOperation } from './propose.ts';

const now = Date.parse('2026-12-04T18:00:00Z');

describe('call order update', () => {
  it('computes collateral ratio, feed price, and liquidation price', () => {
    expect(collateralRatio(2_000n, 1_000n, 1n, 1n)).toBe(2_000n);
    expect(feedPrice(20_000n, 5, 10_000n, 4)).toBe('0.2');
    expect(liquidationPrice(2_000n, 0, 1_000n, 0, 1_000)).toBe('2');
    expect(positionError({ collateral: 2_000n, debt: 1_000n, feedBase: 1n, feedQuote: 1n, maintenanceRatio: 1_750 })).toBeNull();
    expect(positionError({ collateral: 1_500n, debt: 1_000n, feedBase: 1n, feedQuote: 1n, maintenanceRatio: 1_750 })).toBe('below_mcr');
    expect(positionError({ collateral: 0n, debt: 0n, feedBase: 1n, feedQuote: 1n, maintenanceRatio: 1_750 })).toBeNull();
    expect(positionError({ collateral: 10n, debt: 0n, feedBase: 1n, feedQuote: 1n, maintenanceRatio: 1_750 })).toBe('close');
  });

  it('builds a call_order_update and blocks a result under the maintenance ratio', () => {
    expect(signedUnits('-1.5', 5)).toBe('-150000');
    expect(signedUnits('', 5)).toBe('0');
    const next = applyDeltas(2_000n, 1_000n, -100n, 0n);
    expect(next.ok).toBe(true);
    const built = buildCallOrderUpdate({
      account: '',
      allowPlaceholder: true,
      collateralAsset: '1.3.0',
      debtAsset: '1.3.121',
      deltaCollateral: '-100',
      deltaDebt: '0',
      targetCollateralRatio: 2200,
      maintenanceRatio: 1750,
    });
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    expect(built.operation[0]).toBe('call_order_update');
    expect(built.operation[1].fee).toEqual({ amount: 0, asset_id: '1.3.0' });
    expect(built.operation[1].extensions).toEqual({ target_collateral_ratio: 2200 });
    expect(buildCallOrderUpdate({
      account: '1.2.5', allowPlaceholder: false, collateralAsset: '1.3.0', debtAsset: '1.3.121',
      deltaCollateral: '0', deltaDebt: '0', maintenanceRatio: 1750,
    }).ok).toBe(false);
    expect(buildCallOrderUpdate({
      account: '1.2.5', allowPlaceholder: false, collateralAsset: '1.3.0', debtAsset: '1.3.121',
      deltaCollateral: '0', deltaDebt: '0', targetCollateralRatio: 1000, maintenanceRatio: 1750,
    }).ok).toBe(false);
    const proposal = proposeOperation({
      feePayer: '1.2.5', allowPlaceholder: false, expiration: expirationFromHours(24, now), operation: built.operation, now,
    });
    expect(proposal.ok).toBe(true);
  });
});
