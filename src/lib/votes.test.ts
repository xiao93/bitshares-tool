import { describe, expect, it } from 'vitest';
import { expirationFromHours } from './expiration.ts';
import { proposeOperation } from './propose.ts';
import { PROXY_TO_SELF, buildVoteUpdate, sortVoteIds } from './votes.ts';

const now = Date.parse('2026-12-04T18:00:00Z');

describe('voting account update', () => {
  it('sorts vote ids by type then instance, not as text', () => {
    expect(sortVoteIds(['1:2', '0:10', '0:2', '2:1', '0:2', 'nope'])).toEqual(['0:2', '0:10', '1:2', '2:1']);
    expect(PROXY_TO_SELF).toBe('1.2.5');
  });

  it('keeps memo_key and other option fields, and writes sorted votes', () => {
    const current = {
      memo_key: `BTS${'A'.repeat(50)}`,
      voting_account: '1.2.5',
      num_witness: 1,
      num_committee: 1,
      votes: ['1:2'],
      extensions: [],
    };
    const built = buildVoteUpdate({
      account: '',
      allowPlaceholder: true,
      current,
      votingAccount: '1.2.17',
      numWitness: 2,
      numCommittee: 1,
      votes: ['2:3', '0:1', '1:4'],
    });
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    const options = built.operation[1].new_options as { memo_key: string; voting_account: string; votes: string[]; extensions: unknown[] };
    expect(options.memo_key).toBe(current.memo_key);
    expect(options.voting_account).toBe('1.2.17');
    expect(options.votes).toEqual(['0:1', '1:4', '2:3']);
    expect(options.extensions).toEqual([]);
    expect(built.operation[1].fee).toEqual({ amount: 0, asset_id: '1.3.0' });
    expect(buildVoteUpdate({
      account: '1.2.5', allowPlaceholder: false, current, votingAccount: '1.2.5', numWitness: 1, numCommittee: 1, votes: ['1:2'],
    }).ok).toBe(false);
    const proposal = proposeOperation({
      feePayer: '1.2.5', allowPlaceholder: false, expiration: expirationFromHours(24, now), operation: built.operation, now,
    });
    expect(proposal.ok).toBe(true);
  });
});
