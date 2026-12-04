import { describe, expect, it } from 'vitest';
import { explainDocument, parseDocument } from './decode.ts';

const bts = { '1.3.0': { precision: 5, symbol: 'BTS' } };

describe('decode operations', () => {
  it('explains a named transfer in human units and a numeric id', () => {
    const named = parseDocument(JSON.stringify(['transfer', {
      from: '1.2.17', to: '1.2.0', amount: { amount: '150000', asset_id: '1.3.0' }, memo: '工资', extensions: [],
    }]));
    expect(named.ok).toBe(true);
    if (!named.ok) return;
    const [op] = explainDocument(named.document, bts);
    expect(op.lines[0][0]).toBe('1.2.17 把 1.5 BTS 转给 1.2.0。');
    expect(op.lines[1][0]).toContain('工资');

    const numbered = parseDocument(JSON.stringify([0, {
      from: '1.2.17', to: '1.2.0', amount: { amount: '150000', asset_id: '1.3.0' }, extensions: [],
    }]));
    expect(numbered.ok).toBe(true);
    if (!numbered.ok) return;
    expect(explainDocument(numbered.document, bts)[0].name).toBe('transfer');
    const proposalId = parseDocument(JSON.stringify([22, { fee_paying_account: '1.2.1', expiration_time: '2026-12-05T18:00:00', proposed_ops: [], extensions: [] }]));
    const updateId = parseDocument(JSON.stringify([77, { seller: '1.2.1', order: '1.7.1' }]));
    expect(proposalId.ok && updateId.ok).toBe(true);
    if (!proposalId.ok || !updateId.ok) return;
    expect(explainDocument(proposalId.document)[0].name).toBe('proposal_create');
    expect(explainDocument(updateId.document)[0].name).toBe('limit_order_update');
  });

  it('says when the precision is unknown', () => {
    const parsed = parseDocument(JSON.stringify(['transfer', {
      from: '1.2.1', to: '1.2.2', amount: { amount: '150000', asset_id: '1.3.113' }, extensions: [],
    }]));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(explainDocument(parsed.document)[0].lines[0][0]).toContain('原始整数 150000');
    expect(explainDocument(parsed.document)[0].lines[0][0]).toContain('精度未知');
  });

  it('expands a proposal and its nested transfer', () => {
    const parsed = parseDocument(JSON.stringify({
      operations: [['proposal_create', {
        fee_paying_account: '1.2.5',
        expiration_time: '2026-12-05T18:00:00',
        proposed_ops: [{ op: ['transfer', { from: '1.2.9', to: '1.2.0', amount: { amount: '100000', asset_id: '1.3.0' }, extensions: [] }] }],
        extensions: [],
      }]],
    }));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.document.kind).toBe('transaction');
    const [proposal] = explainDocument(parsed.document, bts);
    expect(proposal.lines[0][0]).toContain('1.2.5 发起提案');
    expect(proposal.lines[0][0]).toContain('1 个操作');
    expect(proposal.nested[0].lines[0][0]).toBe('1.2.9 把 1 BTS 转给 1.2.0。');
    expect(proposal.lines[0][1]).toContain('creates a proposal');
  });

  it('rejects invalid JSON and an unknown operation without throwing', () => {
    expect(parseDocument('{').ok).toBe(false);
    expect(parseDocument('').ok).toBe(false);
    const unknown = parseDocument(JSON.stringify([999, {}]));
    expect(unknown.ok).toBe(true);
    if (!unknown.ok) return;
    const [op] = explainDocument(unknown.document);
    expect(op.known).toBe(false);
    expect(op.lines[0][0]).toContain('不认识');
  });
});
