import { describe, expect, it } from 'vitest';
import { expirationFromHours } from './expiration.ts';
import {
  allowedVestingWithdraw,
  buildTicketCreate,
  buildTicketUpdate,
  buildVestingWithdrawals,
  parseVestingPolicy,
  ticketUpdateProblem,
  ticketValueMultiplier,
} from './lock.ts';
import { proposeOperation } from './propose.ts';

const now = Date.parse('2026-12-04T18:00:00Z');
const nowSeconds = Math.trunc(now / 1000);

describe('tickets and vesting', () => {
  it('creates a core ticket and refuses liquid or a forever ticket update', () => {
    const created = buildTicketCreate({ account: '', allowPlaceholder: true, target: 'lock_360_days', amount: '100000' });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    expect(created.operation).toEqual(['ticket_create', {
      fee: { amount: 0, asset_id: '1.3.0' },
      account: '1.2.x',
      target_type: 2,
      amount: { amount: '100000', asset_id: '1.3.0' },
      extensions: [],
    }]);
    expect(buildTicketCreate({ account: '1.2.5', allowPlaceholder: false, target: 'liquid', amount: '1' }).ok).toBe(false);
    expect(ticketValueMultiplier('liquid')).toBe(0);
    expect(ticketValueMultiplier('lock_720_days')).toBe(8);
    expect(ticketUpdateProblem({
      currentType: 'lock_forever', currentTarget: 'lock_forever', newTarget: 'liquid', ticketAmount: '10',
    })).toBe('forever');
    const updated = buildTicketUpdate({
      account: '1.2.5', allowPlaceholder: false, ticket: '1.18.4',
      currentType: 'lock_360_days', currentTarget: 'lock_360_days', newTarget: 'liquid', ticketAmount: '100', amountForNew: '40',
    });
    expect(updated.ok).toBe(true);
    if (!updated.ok) return;
    expect(updated.operation[1].amount_for_new_target).toEqual({ amount: '40', asset_id: '1.3.0' });
    expect(buildTicketUpdate({
      account: '1.2.5', allowPlaceholder: false, ticket: '1.18.4',
      currentType: 'lock_360_days', currentTarget: 'lock_360_days', newTarget: 'liquid', ticketAmount: '100', amountForNew: '140',
    }).ok).toBe(false);
  });

  it('computes linear, CDD, and instant withdrawable amounts at head time', () => {
    const linear = parseVestingPolicy(['linear', {
      begin_timestamp: '2026-01-01T00:00:00',
      vesting_cliff_seconds: 0,
      vesting_duration_seconds: 100,
      begin_balance: '1000',
    }]);
    expect(linear?.kind).toBe('linear');
    if (!linear || linear.kind !== 'linear') return;
    const begin = linear.beginTimestamp;
    expect(allowedVestingWithdraw(linear, 1000n, begin)).toBe(0n);
    expect(allowedVestingWithdraw(linear, 1000n, begin + 40)).toBe(400n);
    expect(allowedVestingWithdraw(linear, 700n, begin + 40)).toBe(100n);
    expect(allowedVestingWithdraw(linear, 700n, begin + 100)).toBe(700n);

    const cdd = parseVestingPolicy([1, {
      vesting_seconds: 10,
      start_claim: '2026-01-01T00:00:00',
      coin_seconds_earned: '0',
      coin_seconds_earned_last_update: '2026-01-01T00:00:00',
    }]);
    expect(cdd?.kind).toBe('cdd');
    if (!cdd || cdd.kind !== 'cdd') return;
    expect(allowedVestingWithdraw(cdd, 100n, cdd.startClaim)).toBe(0n);
    expect(allowedVestingWithdraw(cdd, 100n, cdd.lastUpdate + 4)).toBe(40n);
    expect(allowedVestingWithdraw(cdd, 100n, cdd.lastUpdate + 50)).toBe(100n);
    expect(allowedVestingWithdraw({ kind: 'instant' }, 12n, nowSeconds)).toBe(12n);

    const batch = buildVestingWithdrawals({
      owner: '1.2.5',
      allowPlaceholder: false,
      rows: [
        { id: '1.13.2', amount: '40', assetId: '1.3.0', allowed: 40n },
        { id: '1.13.3', amount: '0', assetId: '1.3.0', allowed: 0n },
      ],
    });
    expect(batch.ok).toBe(true);
    if (!batch.ok) return;
    expect(batch.operations).toHaveLength(1);
    expect(batch.operations[0][0]).toBe('vesting_balance_withdraw');
    const proposal = proposeOperation({
      feePayer: '', allowPlaceholder: true, expiration: expirationFromHours(24, now), operation: batch.operations[0], now,
    });
    expect(proposal.ok).toBe(true);
  });
});
