import { describe, expect, it } from 'vitest';
import { expirationFromHours } from './expiration.ts';
import { DIRECT_BATCH, PROPOSAL_BATCH } from './chunk.ts';
import {
  applyPrecision,
  applySupplyCap,
  buildAssetIssue,
  buildIssueOperations,
  buildIssueProposal,
  inspectIssueRow,
  parseIssueList,
  remainingSupply,
  resolveIssueAccounts,
  type IssueRow,
} from './issue.ts';
import type { ChainReader } from './node.ts';

const now = Date.parse('2026-12-04T18:00:00Z');

function ready(partial: Partial<IssueRow> & Pick<IssueRow, 'accountId' | 'amountInt'>): IssueRow {
  return {
    line: 1,
    account: partial.accountId ?? '',
    amount: '1',
    memo: '',
    status: 'ok',
    message: '',
    ...partial,
  };
}

describe('asset_issue batch', () => {
  it('parses account,amount,memo and a header in either language', () => {
    const plain = parseIssueList('alice,1.5\n1.2.8,2,工资');
    expect(plain.ok).toBe(true);
    if (!plain.ok) return;
    expect(plain.rows).toEqual([
      { line: 1, account: 'alice', amount: '1.5', memo: '' },
      { line: 2, account: '1.2.8', amount: '2', memo: '工资' },
    ]);
    const headed = parseIssueList('账户,金额,备注\nBob,3,hello');
    expect(headed.ok).toBe(true);
    if (!headed.ok) return;
    expect(headed.rows[0]).toMatchObject({ account: 'Bob', amount: '3', memo: 'hello' });
    expect(parseIssueList('only-one-column').ok).toBe(false);
  });

  it('builds asset_issue with a zero core fee and an optional memo', () => {
    const named = buildAssetIssue({
      issuer: '',
      allowPlaceholder: true,
      assetId: '1.3.113',
      to: '1.2.8',
      amount: '150000',
      memo: '工资',
    });
    expect(named.ok).toBe(true);
    if (!named.ok) return;
    expect(named.operation).toEqual(['asset_issue', {
      fee: { amount: 0, asset_id: '1.3.0' },
      issuer: '1.2.x',
      asset_to_issue: { amount: '150000', asset_id: '1.3.113' },
      issue_to_account: '1.2.8',
      memo: '工资',
      extensions: [],
    }]);
    const quiet = buildAssetIssue({
      issuer: '1.2.5', allowPlaceholder: false, assetId: '1.3.113', to: '1.2.8', amount: '1',
    });
    expect(quiet.ok).toBe(true);
    if (!quiet.ok) return;
    expect(quiet.operation[1]).not.toHaveProperty('memo');
    expect(buildAssetIssue({ issuer: 'alice', allowPlaceholder: false, assetId: '1.3.113', to: '1.2.8', amount: '1' }).ok).toBe(false);
  });

  it('refuses a batch that overflows remaining supply and caps a transaction at 2100', () => {
    expect(remainingSupply(1_000_000n, 400_000n)).toBe(600_000n);
    expect(remainingSupply(10n, 10n)).toBe(0n);
    const inspected = ['1', '2', '3'].map((amount, index) => applyPrecision(inspectIssueRow({
      line: index + 1, account: 'alice', amount, memo: '',
    }), 0));
    expect(inspected.every((row) => row.status === 'ok')).toBe(true);
    const capped = applySupplyCap(inspected, 4n);
    expect(capped.map((row) => row.status)).toEqual(['ok', 'ok', 'error']);
    expect(capped[2].message).toBe('supply');

    const one = ready({ accountId: '1.2.8', amountInt: '1' });
    const many = Array.from({ length: DIRECT_BATCH + 1 }, () => one);
    expect(buildIssueOperations({
      issuer: '1.2.5', allowPlaceholder: false, assetId: '1.3.113', rows: many,
    }).ok).toBe(false);
    const fit = buildIssueOperations({
      issuer: '1.2.5', allowPlaceholder: false, assetId: '1.3.113', rows: many.slice(0, DIRECT_BATCH),
    });
    expect(fit.ok).toBe(true);
    if (!fit.ok) return;
    expect(fit.operations).toHaveLength(DIRECT_BATCH);
    expect(fit.operations[0][0]).toBe('asset_issue');
    expect(PROPOSAL_BATCH).toBe(DIRECT_BATCH);
  });

  it('wraps up to 2100 issues in one proposal_create', () => {
    const rows = [ready({ accountId: '1.2.8', amountInt: '10', memo: 'a' })];
    const proposal = buildIssueProposal({
      feePayer: '',
      allowPlaceholder: true,
      issuer: '1.2.5',
      assetId: '1.3.113',
      rows,
      expiration: expirationFromHours(24, now),
      now,
    });
    expect(proposal.ok).toBe(true);
    if (!proposal.ok) return;
    expect(proposal.operation[0]).toBe('proposal_create');
    expect(proposal.operation[1]).toMatchObject({ fee_paying_account: '1.2.x' });
    const inner = proposal.operation[1].proposed_ops as [string, { issuer: string }][];
    expect(inner).toHaveLength(1);
    expect(inner[0][0]).toBe('asset_issue');
    expect(inner[0][1].issuer).toBe('1.2.5');
    const tooMany = buildIssueProposal({
      feePayer: '1.2.5',
      allowPlaceholder: false,
      issuer: '1.2.5',
      assetId: '1.3.113',
      rows: Array.from({ length: PROPOSAL_BATCH + 1 }, () => rows[0]),
      expiration: expirationFromHours(24, now),
      now,
    });
    expect(tooMany.ok).toBe(false);
  });

  it('resolves account names and leaves unknown ones invalid', async () => {
    const rows = [applyPrecision(inspectIssueRow({ line: 1, account: 'Alice', amount: '1', memo: '' }), 5)];
    const reader: ChainReader = {
      url: null,
      async call() {
        return [{ id: '1.2.8', name: 'alice' }];
      },
    };
    const resolved = await resolveIssueAccounts(reader, rows);
    expect(resolved[0]).toMatchObject({ status: 'ok', accountId: '1.2.8', accountName: 'alice', account: 'alice' });
    const missing = await resolveIssueAccounts({ url: null, async call() { return [null]; } }, rows);
    expect(missing[0].status).toBe('error');
    expect(missing[0].message).toBe('account_unknown');
  });
});
