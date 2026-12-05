import { describe, expect, it } from 'vitest';
import { expirationFromHours } from './expiration.ts';
import {
  buildAccountAuthorities,
  parseAuthority,
  sameAuthority,
  signerCanSatisfy,
  totalWeight,
  type Authority,
} from './authority.ts';
import { proposeOperation } from './propose.ts';

const now = Date.parse('2026-12-04T18:00:00Z');
const key = `BTS${'1'.repeat(50)}`;

function authority(partial: Partial<Authority> = {}): Authority {
  return {
    weightThreshold: 1,
    accountAuths: [{ id: '1.2.5', weight: 1 }],
    keyAuths: [],
    addressAuths: [],
    ...partial,
  };
}

describe('account authority update', () => {
  it('parses an authority and rejects a threshold above the total weight', () => {
    const parsed = parseAuthority({
      weight_threshold: 2,
      account_auths: [['1.2.5', 1], ['1.2.8', 1]],
      key_auths: [[key, 1]],
      address_auths: [],
    });
    expect(parsed?.accountAuths).toHaveLength(2);
    expect(totalWeight(parsed!)).toBe(3);
    expect(signerCanSatisfy(parsed!, ['1.2.5'])).toBe(false);
    expect(signerCanSatisfy(parsed!, ['1.2.5', '1.2.8'])).toBe(true);
    const tooHigh = buildAccountAuthorities({
      account: '1.2.5',
      allowPlaceholder: false,
      owner: null,
      active: authority({ weightThreshold: 3, accountAuths: [{ id: '1.2.5', weight: 1 }] }),
      signerIds: ['1.2.5'],
      confirmUnsafe: true,
    });
    expect(tooHigh.ok).toBe(false);
    if (tooHigh.ok) return;
    expect(tooHigh.errors).toContain('threshold');
  });

  it('refuses an authority the signer cannot satisfy unless that is confirmed', () => {
    const active = authority({ accountAuths: [{ id: '1.2.9', weight: 1 }] });
    const blocked = buildAccountAuthorities({
      account: '1.2.5', allowPlaceholder: false, owner: null, active, signerIds: ['1.2.5'], confirmUnsafe: false,
    });
    expect(blocked.ok).toBe(false);
    if (blocked.ok) return;
    expect(blocked.errors).toContain('unsafe');
    const allowed = buildAccountAuthorities({
      account: '1.2.5', allowPlaceholder: false, owner: null, active, signerIds: ['1.2.5'], confirmUnsafe: true,
    });
    expect(allowed.ok).toBe(true);
    if (!allowed.ok) return;
    expect(allowed.operation[0]).toBe('account_update');
    expect(allowed.operation[1].fee).toEqual({ amount: 0, asset_id: '1.3.0' });
    expect(allowed.operation[1]).not.toHaveProperty('owner');
    const preview = buildAccountAuthorities({
      account: '', allowPlaceholder: true, owner: null, active, signerIds: [], confirmUnsafe: false,
    });
    expect(preview.ok).toBe(true);
  });

  it('warns when owner authority is included and can be proposed', () => {
    const owner = authority();
    const built = buildAccountAuthorities({
      account: '1.2.5', allowPlaceholder: false, owner, active: null, signerIds: ['1.2.5'], confirmUnsafe: false,
    });
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    expect(built.warnings).toContain('owner_change');
    expect(sameAuthority(owner, owner)).toBe(true);
    const proposal = proposeOperation({
      feePayer: '1.2.8', allowPlaceholder: false, expiration: expirationFromHours(6, now), operation: built.operation, now,
    });
    expect(proposal.ok).toBe(true);
    if (!proposal.ok) return;
    expect((proposal.operation[1].proposed_ops as [string, unknown][])[0][0]).toBe('account_update');
  });
});
