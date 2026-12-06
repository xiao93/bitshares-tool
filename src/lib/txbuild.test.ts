import { describe, expect, it } from 'vitest';
import type { Operation } from './ops.ts';
import { MAX_TX_BYTES, MAX_TX_OPS, blankOperationBody, operationNames, transactionByteSize, validateOperation } from './txbuild.ts';

describe('transaction builder', () => {
  it('lists the chain operations and validates a transfer', () => {
    const names = operationNames();
    expect(names[0]).toBe('transfer');
    expect(names).toContain('account_update');
    expect(names).toContain('call_order_update');
    expect(names.length).toBeGreaterThan(60);
    const body = {
      fee: { amount: 0, asset_id: '1.3.0' },
      from: '1.2.5',
      to: '1.2.6',
      amount: { amount: 100, asset_id: '1.3.0' },
      extensions: [],
    };
    expect(validateOperation('transfer', body)).toBeNull();
    expect(validateOperation('transfer', { fee: { amount: 0, asset_id: '1.3.0' } })).toMatch(/from/);
    const blank = blankOperationBody('transfer');
    expect(blank.fee).toEqual({ amount: 0, asset_id: '1.3.0' });
    expect(blank.extensions).toEqual([]);
    expect(blank.memo).toBeUndefined();
    expect(validateOperation('transfer', blank)).toBeNull();
  });

  it('measures serialized size and enforces the operation cap', () => {
    const op: Operation = ['transfer', {
      fee: { amount: 0, asset_id: '1.3.0' },
      from: '1.2.5',
      to: '1.2.6',
      amount: { amount: '100', asset_id: '1.3.0' },
      extensions: [],
    }];
    const sized = transactionByteSize([op]);
    expect(sized.ok).toBe(true);
    if (!sized.ok) return;
    expect(sized.bytes).toBeGreaterThan(10);
    expect(sized.bytes).toBeLessThan(MAX_TX_BYTES);
    expect(MAX_TX_OPS).toBe(2100);
    const tooMany = transactionByteSize(Array.from({ length: MAX_TX_OPS + 1 }, () => op));
    expect(tooMany.ok).toBe(false);
  });
});
