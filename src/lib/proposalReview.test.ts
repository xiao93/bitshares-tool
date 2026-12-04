import { describe, expect, it } from 'vitest';
import { proposalUpdateOperation } from './ops.ts';
import {
  approvalChoice,
  approvalSide,
  classifyLookup,
  explainProposalOps,
  matchAccountId,
  otherAuthorityPending,
  parseChainTime,
  parseProposal,
  parseProposals,
  reviewState,
  sortProposals,
} from './proposalReview.ts';

const now = Date.parse('2026-12-05T12:00:00Z');
const expiration = '2026-12-05T18:00:00';
const review = '2026-12-05T12:00:00';

function proposal(extra: Record<string, unknown> = {}) {
  return {
    id: '1.10.20',
    expiration_time: expiration,
    review_period_time: review,
    proposer: '1.2.5',
    required_active_approvals: ['1.2.10', '1.2.2', '1.2.2'],
    available_active_approvals: ['1.2.10', { id: '1.2.3', name: 'cara' }],
    required_owner_approvals: ['1.2.8'],
    available_owner_approvals: [],
    available_key_approvals: ['BTS111'],
    proposed_transaction: {
      operations: [
        [0, {
          from: '1.2.17',
          to: '1.2.0',
          amount: { amount: '150000', asset_id: '1.3.0' },
          extensions: [],
        }],
        ['proposal_create', {
          fee_paying_account: '1.2.5',
          expiration_time: expiration,
          proposed_ops: [[
            'transfer',
            { from: '1.2.9', to: '1.2.0', amount: { amount: '100000', asset_id: '1.3.0' }, extensions: [] },
          ]],
          extensions: [],
        }],
      ],
    },
    ...extra,
  };
}

describe('proposal_update', () => {
  const body = {
    fee: { amount: 0, asset_id: '1.3.0' },
    fee_paying_account: '1.2.5',
    proposal: '1.10.7',
    active_approvals_to_add: [] as string[],
    active_approvals_to_remove: [] as string[],
    owner_approvals_to_add: [] as string[],
    owner_approvals_to_remove: [] as string[],
    key_approvals_to_add: [] as string[],
    key_approvals_to_remove: [] as string[],
    extensions: [],
  };

  it('adds an active approval', () => {
    const operation = proposalUpdateOperation({
      feePayingAccount: '1.2.5',
      proposal: '1.10.7',
      activeApprovalsToAdd: ['1.2.5', '1.2.5'],
    });
    expect(operation[0]).toBe('proposal_update');
    expect(operation[1]).toEqual({ ...body, active_approvals_to_add: ['1.2.5'] });
  });

  it('removes an active approval and adds an owner approval', () => {
    expect(proposalUpdateOperation({
      feePayingAccount: '1.2.5',
      proposal: '1.10.7',
      activeApprovalsToRemove: ['1.2.9'],
    })[1]).toEqual({ ...body, active_approvals_to_remove: ['1.2.9'] });
    expect(proposalUpdateOperation({
      feePayingAccount: '1.2.5',
      proposal: '1.10.7',
      ownerApprovalsToAdd: ['1.2.8'],
    })[1]).toEqual({ ...body, owner_approvals_to_add: ['1.2.8'] });
    expect(proposalUpdateOperation({
      feePayingAccount: '1.2.5',
      proposal: '1.10.7',
      ownerApprovalsToRemove: ['1.2.8'],
    })[1]).toEqual({ ...body, owner_approvals_to_remove: ['1.2.8'] });
  });

  it('rejects an empty update, a bad id, and adding plus removing the same account', () => {
    expect(() => proposalUpdateOperation({ feePayingAccount: 'alice', proposal: '1.10.7', activeApprovalsToAdd: ['1.2.1'] })).toThrow(/账户格式不正确/);
    expect(() => proposalUpdateOperation({ feePayingAccount: '1.2.5', proposal: '1.2.1', activeApprovalsToAdd: ['1.2.1'] })).toThrow(/提案编号不正确/);
    expect(() => proposalUpdateOperation({ feePayingAccount: '1.2.5', proposal: '1.10.7' })).toThrow(/批准名单是空的/);
    expect(() => proposalUpdateOperation({
      feePayingAccount: '1.2.5',
      proposal: '1.10.7',
      activeApprovalsToAdd: ['bob'],
    })).toThrow(/账户格式不正确：bob/);
    expect(() => proposalUpdateOperation({
      feePayingAccount: '1.2.5',
      proposal: '1.10.7',
      activeApprovalsToAdd: ['1.2.1'],
      activeApprovalsToRemove: ['1.2.1'],
    })).toThrow(/不能同时添加和撤回/);
  });
});

describe('proposal approval state', () => {
  const side = approvalSide(['1.2.2', '1.2.2', '1.2.10', 'nope'], ['1.2.10', '1.2.3']);

  it('lists who approved and who is still missing, in id order', () => {
    expect(side).toEqual({
      required: ['1.2.2', '1.2.10'],
      available: ['1.2.3', '1.2.10'],
      missing: ['1.2.2'],
    });
    expect(parseChainTime('2026-12-05 12:00:00')).toBe(now);
    expect(reviewState(expiration, review, now - 1)).toBe('pending');
    expect(reviewState(expiration, review, now)).toBe('in_review');
    expect(reviewState(expiration, review, Date.parse(`${expiration}Z`))).toBe('expired');
    expect(reviewState(expiration, null, now)).toBe('none');
  });

  it('blocks new approvals during review and still allows removal of an approval that is already there', () => {
    expect(approvalChoice('1.2.2', side, 'pending')).toEqual({ approve: true, remove: false, reason: 'ok' });
    expect(approvalChoice('1.2.2', side, 'in_review')).toEqual({ approve: false, remove: false, reason: 'review' });
    expect(approvalChoice('1.2.10', side, 'pending')).toEqual({ approve: false, remove: true, reason: 'already' });
    expect(approvalChoice('1.2.10', side, 'in_review')).toEqual({ approve: false, remove: true, reason: 'already' });
    expect(approvalChoice('1.2.3', side, 'none')).toEqual({ approve: false, remove: true, reason: 'already' });
    expect(approvalChoice('1.2.3', side, 'in_review')).toEqual({ approve: false, remove: true, reason: 'already' });
    expect(approvalChoice('1.2.4', side, 'in_review')).toEqual({ approve: false, remove: false, reason: 'not_required' });
    expect(approvalChoice('1.2.2', side, 'expired')).toEqual({ approve: false, remove: false, reason: 'expired' });
    expect(approvalChoice('1.2.10', side, 'expired')).toEqual({ approve: false, remove: false, reason: 'expired' });
    expect(approvalChoice('1.2.4', side, 'pending')).toEqual({ approve: false, remove: false, reason: 'not_required' });
    expect(approvalChoice(null, side, 'pending')).toEqual({ approve: false, remove: false, reason: 'unknown_account' });
  });

  it('points at the other authority when that side is the one still missing', () => {
    const owner = approvalSide(['1.2.8'], []);
    expect(otherAuthorityPending('1.2.8', side, owner)).toBe(true);
    expect(otherAuthorityPending('1.2.2', side, owner)).toBe(false);
    expect(otherAuthorityPending('1.2.8', owner, side)).toBe(false);
  });

  it('parses a proposal, keeps the proposer only when present, and explains nested operations', () => {
    const parsed = parseProposal(proposal(), now);
    expect(parsed).toMatchObject({
      id: '1.10.20',
      proposer: '1.2.5',
      expirationTime: expiration,
      reviewPeriodTime: review,
      review: 'in_review',
      keyApprovals: ['BTS111'],
      operationsReadable: true,
      inlineNames: { '1.2.3': 'cara' },
    });
    expect(parsed?.active).toEqual(side);
    expect(parsed?.owner.missing).toEqual(['1.2.8']);
    expect(parseProposal({ ...proposal(), proposer: undefined }, now)?.proposer).toBeNull();
    expect(parseProposal({ id: '1.2.1' }, now)).toBeNull();
    expect(parseProposals([null, proposal(), { id: 'nope' }, { ...proposal(), id: '1.10.4' }], now).map((item) => item.id)).toEqual(['1.10.20', '1.10.4']);
    expect(sortProposals(parseProposals([proposal(), { ...proposal(), id: '1.10.4' }], now)).map((item) => item.id)).toEqual(['1.10.20', '1.10.4']);

    const explained = explainProposalOps(parsed?.operations ?? [], { '1.3.0': { precision: 5, symbol: 'BTS' } }, {
      '1.2.17': 'alice',
      '1.2.0': 'committee-account',
      '1.2.9': 'bob',
      '1.2.5': 'fee',
    });
    expect(explained.ok).toBe(true);
    if (!explained.ok) return;
    expect(explained.decoded[0].lines[0][0]).toBe('alice (1.2.17) 把 1.5 BTS 转给 committee-account (1.2.0)。');
    expect(explained.decoded[1].name).toBe('proposal_create');
    expect(explained.decoded[1].nested[0].lines[0][0]).toBe('bob (1.2.9) 把 1 BTS 转给 committee-account (1.2.0)。');
    expect(explained.decoded[0].lines[0][1]).toContain('1.5 BTS');
  });

  it('classifies a lookup and matches the account whose approval will be written', () => {
    expect(classifyLookup(' 1.10.20 ')).toEqual({ kind: 'proposal', id: '1.10.20' });
    expect(classifyLookup('Alice')).toEqual({ kind: 'account', key: 'alice' });
    expect(classifyLookup('1.2.17')).toEqual({ kind: 'account', key: '1.2.17' });
    expect(classifyLookup('')).toEqual({ kind: 'empty' });
    expect(classifyLookup('1.2.x')).toEqual({ kind: 'invalid' });
    const wallet = { id: '1.2.5', name: 'alice' };
    expect(matchAccountId('', { '1.2.4': 'bob' }, wallet)).toBe('1.2.5');
    expect(matchAccountId('bob', { '1.2.4': 'bob' }, wallet)).toBe('1.2.4');
    expect(matchAccountId('1.2.9', {}, null)).toBe('1.2.9');
    expect(matchAccountId('cara', { '1.2.4': 'bob' }, wallet)).toBeNull();
    expect(matchAccountId('', {}, null)).toBeNull();
  });

  it('leaves an unreadable proposal without invented operations', () => {
    const parsed = parseProposal({ id: '1.10.1', expiration_time: expiration, proposed_transaction: {} }, now);
    expect(parsed?.operationsReadable).toBe(false);
    expect(parsed?.operations).toEqual([]);
    expect(explainProposalOps([], {}, {})).toEqual({ ok: false, error: 'empty' });
  });
});
