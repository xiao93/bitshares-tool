import { describe, expect, it } from 'vitest';
import { formatInteger, toInteger } from './amount.ts';
import { chunkItems, PROPOSAL_BATCH } from './chunk.ts';
import { parseCsv } from './csv.ts';
import { expirationError, expirationFromHours, expirationFromLocalInput } from './expiration.ts';
import { operationsForChunk, previewNextBatch, proposalCreateOperation } from './ops.ts';
import { findProposalId, findProposalIds, pollProposalId, proposalMatches } from './proposal.ts';
import { assignChunks, lookupAccount, resolveRows, totalsByAsset, type ResolvedRow } from './rows.ts';
import type { ChainReader } from './node.ts';
import { SAMPLE_CSV } from './sample.ts';

function okRow(overrides: Partial<ResolvedRow> = {}): ResolvedRow {
  return {
    id: '1-1',
    line: 2,
    to: 'alice',
    amount: '1.5',
    asset: 'BTS',
    memo: '',
    status: 'ok',
    message: '可提交',
    toId: '1.2.20',
    toName: 'alice',
    assetId: '1.3.0',
    assetSymbol: 'BTS',
    precision: 5,
    amountInt: '150000',
    amountDisplay: '1.50000',
    ...overrides,
  };
}

describe('amounts', () => {
  it('converts human decimals with the asset precision', () => {
    expect(toInteger('1', 5)).toBe('100000');
    expect(toInteger('1.5', 5)).toBe('150000');
    expect(toInteger('0.00001', 5)).toBe('1');
    expect(toInteger('1,234.50', 4)).toBe('12345000');
    expect(toInteger('.5', 5)).toBe('50000');
    expect(formatInteger('150000', 5)).toBe('1.50000');
    expect(formatInteger('1', 0)).toBe('1');
  });

  it('rejects zero, extra decimals, and overflow', () => {
    expect(() => toInteger('0', 5)).toThrow(/大于 0/);
    expect(() => toInteger('1.234567', 5)).toThrow(/精度 5/);
    expect(() => toInteger('abc', 5)).toThrow(/格式不正确/);
    expect(() => toInteger('92233720368547.75808', 5)).toThrow(/最大值/);
  });
});

describe('csv', () => {
  it('parses a header, a BOM, blank lines, and a quoted comma', () => {
    const result = parseCsv(`\uFEFF to , amount , asset , memo \n\nalice, 1.5 , bts , hello\n"bob",2,CNY,"工资, 三月"\n`);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.rows).toHaveLength(2);
    expect(result.rows[0]).toMatchObject({ to: 'alice', amount: '1.5', asset: 'bts', memo: 'hello' });
    expect(result.rows[1].memo).toBe('工资, 三月');
  });

  it('accepts Chinese headers and a missing asset column', () => {
    const result = parseCsv('收款账户,金额,备注\n1.2.0,0.2,附言\n');
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.rows[0]).toMatchObject({ to: '1.2.0', amount: '0.2', asset: '', memo: '附言' });
  });

  it('treats a headerless file as to, amount, asset, memo', () => {
    const result = parseCsv('alice;1;BTS;hi\n');
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.rows[0]).toMatchObject({ to: 'alice', amount: '1', asset: 'BTS', memo: 'hi' });
  });

  it('parses the downloadable sample', () => {
    const result = parseCsv(SAMPLE_CSV);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.rows).toHaveLength(2);
    expect(result.rows[1].memo).toContain(',');
  });

  it('reports empty files and files that only have a header', () => {
    expect(parseCsv('\uFEFF \n').ok).toBe(false);
    expect(parseCsv('to,amount,asset,memo\n').ok).toBe(false);
    expect(parseCsv('only-a-name\n').ok).toBe(false);
  });
});

describe('resolution and chunking', () => {
  const reader: ChainReader = {
    url: 'wss://example',
    async call(method, params) {
      const keys = params[0] as string[];
      if (method === 'get_accounts') {
        return keys.map((key) =>
          key === 'committee-account' || key === '1.2.0' ? { id: '1.2.0', name: 'committee-account' } : null,
        );
      }
      if (method === 'get_assets') {
        return keys.map((key) => {
          if (key === 'BTS' || key === '1.3.0') return { id: '1.3.0', symbol: 'BTS', precision: 5 };
          if (key === 'CNY') return { id: '1.3.113', symbol: 'CNY', precision: 4 };
          return null;
        });
      }
      throw new Error(`unexpected ${method}`);
    },
  };

  it('resolves names, default core asset, decimals, and flags bad rows', async () => {
    const parsed = parseCsv(
      [
        'to,amount,asset,memo',
        'Committee-Account,1.5,bts,工资',
        '1.2.0,0.25,,',
        'missing-account,1,BTS,',
        'committee-account,1.234567,BTS,太细',
        'committee-account,0,CNY,',
        ',1,BTS,',
        'committee-account,2,NOPE,',
      ].join('\n'),
    );
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const rows = await resolveRows(reader, parsed.rows);
    expect(rows.map((row) => row.status)).toEqual(['ok', 'ok', 'error', 'error', 'error', 'error', 'error']);
    expect(rows[0]).toMatchObject({
      toId: '1.2.0',
      toName: 'committee-account',
      assetId: '1.3.0',
      assetSymbol: 'BTS',
      amountInt: '150000',
      chunk: 1,
    });
    expect(rows[1]).toMatchObject({ assetId: '1.3.0', assetSymbol: 'BTS', amountInt: '25000', chunk: 1 });
    expect(rows[2].message).toMatch(/不存在/);
    expect(rows[3].message).toMatch(/精度/);
    expect(rows[4].message).toMatch(/大于 0/);
    expect(rows[5].message).toMatch(/缺少收款账户/);
    expect(rows[6].message).toMatch(/资产不存在/);
    expect(totalsByAsset(rows)).toEqual([
      expect.objectContaining({ symbol: 'BTS', display: '1.75000', count: 2 }),
    ]);
  });

  it('looks up an account by name or id', async () => {
    const reader: ChainReader = {
      url: null,
      async call(_method, params) {
        const key = (params[0] as string[])[0];
        if (key === 'alice' || key === '1.2.8') return [{ id: '1.2.8', name: 'alice' }];
        return [null];
      },
    };
    await expect(lookupAccount(reader, 'Alice')).resolves.toEqual({ id: '1.2.8', name: 'alice' });
    await expect(lookupAccount(reader, 'missing')).rejects.toThrow(/不存在/);
  });

  it('numbers only valid rows and splits every proposal confirmation', () => {
    const rows = assignChunks(
      Array.from({ length: 2101 }, (_, index) => okRow({ id: String(index), line: index + 1 })),
    );
    expect(rows[0].chunk).toBe(1);
    expect(rows[2099].chunk).toBe(1);
    expect(rows[2100].chunk).toBe(2);
    expect(chunkItems(rows, 10)).toHaveLength(211);
  });
});

describe('operations and proposals', () => {
  const now = Date.parse('2026-12-04T18:00:00Z');

  it('builds transfer and proposal operations without a fee', () => {
    const silent = okRow({ memo: '' });
    const noted = okRow({ id: '2', memo: 'hello', toId: '1.2.30', amountInt: '1', assetId: '1.3.113' });
    const transfers = operationsForChunk('transfer', '1.2.5', '1.2.5', [silent, noted], null);
    expect(transfers).toHaveLength(2);
    expect(transfers[0][1]).not.toHaveProperty('memo');
    expect(transfers[0][1]).not.toHaveProperty('fee');
    expect(transfers[1][1].memo).toBe('hello');

    const [proposal] = operationsForChunk('proposal', '1.2.5', '1.2.5', [silent], expirationFromHours(24, now));
    expect(proposal[0]).toBe('proposal_create');
    expect(proposal[1]).toMatchObject({
      fee_paying_account: '1.2.5',
      expiration_time: '2026-12-05T18:00:00',
    });
    expect(proposal[1].proposed_ops).toEqual([transfers[0]]);
  });

  it('puts up to 2100 proposed transfers in one proposal and keeps a different source', () => {
    const rows = Array.from({ length: 25 }, (_, index) => okRow({
      id: String(index),
      toId: `1.2.${index + 10}`,
      amountInt: String(index + 1),
    }));
    const ops = operationsForChunk('proposal', '1.2.5', '1.2.9', rows, '2026-12-05T18:00:00');
    expect(ops).toHaveLength(1);
    expect(ops[0][0]).toBe('proposal_create');
    expect(ops[0][1].fee_paying_account).toBe('1.2.5');
    const inner = ops[0][1].proposed_ops as [string, { from: string }][];
    expect(inner).toHaveLength(25);
    expect(inner[0][1].from).toBe('1.2.9');
    const full = Array.from({ length: PROPOSAL_BATCH }, (_, index) => okRow({ id: `p${index}` }));
    const fullOps = operationsForChunk('proposal', '1.2.5', '1.2.9', full, '2026-12-05T18:00:00');
    expect(fullOps).toHaveLength(1);
    expect(fullOps[0][1].proposed_ops).toHaveLength(2100);
    expect(() => operationsForChunk('proposal', '1.2.5', '1.2.9', [...full, okRow({ id: 'extra' })], '2026-12-05T18:00:00')).toThrow(/2100/);
    expect(() => operationsForChunk('transfer', '1.2.5', '1.2.9', [okRow()], null)).toThrow(/只能从当前连接的账户/);
    const direct = Array.from({ length: 2100 }, (_, index) => okRow({ id: `d${index}` }));
    expect(operationsForChunk('transfer', '1.2.5', '1.2.5', direct, null)).toHaveLength(2100);
    expect(() => operationsForChunk('transfer', '1.2.5', '1.2.5', [...direct, okRow({ id: 'extra' })], null)).toThrow(/2100/);
  });

  it('previews the next confirmation with a placeholder account', () => {
    const rows = Array.from({ length: 120 }, (_, index) => okRow({ id: `p${index}`, toId: `1.2.${index + 10}` }));
    const direct = previewNextBatch({
      mode: 'transfer',
      validRows: rows,
      feePayer: '',
      transferFrom: '',
      expiration: null,
    });
    expect(direct).toHaveLength(120);
    expect(direct.every((op) => op[0] === 'transfer' && op[1].from === '1.2.x')).toBe(true);

    const proposed = previewNextBatch({
      mode: 'proposal',
      validRows: rows,
      feePayer: '1.2.x',
      transferFrom: '1.2.17',
      expiration: '2026-12-05T18:00:00',
    });
    expect(proposed).toHaveLength(1);
    expect(proposed[0][0]).toBe('proposal_create');
    expect(proposed[0][1]).toMatchObject({
      fee_paying_account: '1.2.x',
      expiration_time: '2026-12-05T18:00:00',
    });
    const inner = proposed[0][1].proposed_ops as [string, { from: string }][];
    expect(inner).toHaveLength(120);
    expect(inner[0][1].from).toBe('1.2.17');
  });

  it('wraps one operation in proposal_create', () => {
    const inner = operationsForChunk('transfer', '1.2.9', '1.2.9', [okRow()], null)[0];
    const proposal = proposalCreateOperation('1.2.5', '2026-12-05T18:00:00', [inner]);
    expect(proposal[0]).toBe('proposal_create');
    expect(proposal[1]).toMatchObject({
      fee_paying_account: '1.2.5',
      expiration_time: '2026-12-05T18:00:00',
      extensions: [],
    });
    expect(proposal[1].proposed_ops).toEqual([inner]);
    expect((proposal[1].proposed_ops as [string, { from: string }][])[0][1].from).toBe('1.2.9');
  });

  it('rejects an expiration that is too soon or too far', () => {
    expect(expirationError(expirationFromHours(24, now), now)).toBeNull();
    expect(expirationError(expirationFromHours(0.1, now), now)).toMatch(/30 分钟/);
    expect(expirationError('2026-12-04T18:00:00', now)).toMatch(/30 分钟/);
    expect(expirationFromLocalInput('')).toBeNull();
  });

  it('matches a stored proposal even when the node adds a fee and uses a numeric op id', async () => {
    const row = okRow();
    const stored = {
      id: '1.10.42',
      expiration_time: '2026-12-05T18:00:00',
      proposed_transaction: {
        operations: [
          [0, { fee: { amount: '482', asset_id: '1.3.0' }, from: '1.2.5', to: '1.2.20', amount: { amount: '150000', asset_id: '1.3.0' }, extensions: [] }],
        ],
      },
    };
    expect(proposalMatches(stored, '2026-12-05T18:00:00', '1.2.5', [row])).toBe(true);
    expect(findProposalId([stored, { ...stored, id: '1.10.7' }], '2026-12-05T18:00:00', '1.2.5', [row])).toBe('1.10.42');
    const other = {
      ...stored,
      id: '1.10.43',
      proposed_transaction: {
        operations: [
          [0, { from: '1.2.5', to: '1.2.21', amount: { amount: '1', asset_id: '1.3.0' }, extensions: [] }],
        ],
      },
    };
    const second = okRow({ toId: '1.2.21', amountInt: '1' });
    expect(findProposalIds([stored, other], '2026-12-05T18:00:00', '1.2.5', [[row], [second]])).toEqual(['1.10.42', '1.10.43']);

    let calls = 0;
    const reader: ChainReader = {
      url: null,
      async call() {
        calls += 1;
        return calls === 1 ? [] : [stored];
      },
    };
    const id = await pollProposalId(reader, '1.2.5', '2026-12-05T18:00:00', '1.2.5', [row], {
      attempts: 3,
      pause: async () => {},
    });
    expect(id).toBe('1.10.42');
    expect(calls).toBe(2);
  });
});
