import { describe, expect, it } from 'vitest';
import { expirationFromHours } from './expiration.ts';
import {
  buildLimitOrderCancel,
  buildLimitOrderCreate,
  buildLimitOrderUpdate,
  humanPrice,
  minReceiveForPrice,
  orderExpirationError,
} from './trade.ts';

const now = Date.parse('2026-12-04T18:00:00Z');
const ahead = expirationFromHours(24);

describe('limit order price', () => {
  it('derives min_to_receive from price and both precisions', () => {
    expect(minReceiveForPrice(150000n, 5, '0.07', 4)).toBe(1050n);
    expect(minReceiveForPrice(1n, 0, '0.5', 0)).toBe(1n);
    expect(() => minReceiveForPrice(1n, 0, '0.4', 0)).toThrow(/min_receive_positive/);
    expect(humanPrice(150000n, 5, 1050n, 4)).toBe('0.07');
  });
});

describe('limit order operations', () => {
  it('builds a create preview with a placeholder seller and rejects a zero minimum', () => {
    const expiration = ahead;
    const created = buildLimitOrderCreate({
      seller: '',
      allowPlaceholder: true,
      sellAsset: '1.3.0',
      sellAmount: '100000',
      receiveAsset: '1.3.113',
      minReceive: '700',
      expiration,
      fillOrKill: false,
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    expect(created.operation[0]).toBe('limit_order_create');
    expect(created.operation[1]).toMatchObject({
      seller: '1.2.x',
      amount_to_sell: { amount: '100000', asset_id: '1.3.0' },
      min_to_receive: { amount: '700', asset_id: '1.3.113' },
      expiration,
      fill_or_kill: false,
      extensions: [],
    });
    const zero = buildLimitOrderCreate({
      seller: '1.2.5',
      allowPlaceholder: false,
      sellAsset: '1.3.0',
      sellAmount: '100000',
      receiveAsset: '1.3.113',
      minReceive: '0',
      expiration,
      fillOrKill: true,
    });
    expect(zero.ok).toBe(false);
    if (zero.ok) return;
    expect(zero.errors).toContain('min_receive_positive');
    expect(orderExpirationError(expirationFromHours(0, now), now)).toBe('expiration_soon');
  });

  it('cancels by order id and omits unchanged update fields', () => {
    const cancelled = buildLimitOrderCancel({ account: '', allowPlaceholder: true, order: '1.7.10' });
    expect(cancelled.ok).toBe(true);
    if (!cancelled.ok) return;
    expect(cancelled.operation[1]).toEqual({
      fee_paying_account: '1.2.x',
      order: '1.7.10',
      extensions: [],
    });

    const updated = buildLimitOrderUpdate({
      seller: '1.2.5',
      allowPlaceholder: false,
      order: '1.7.10',
      sellAsset: '1.3.0',
      receiveAsset: '1.3.113',
      currentForSale: 100000n,
      newPrice: null,
      deltaAmount: null,
      expiration: ahead,
    });
    expect(updated.ok).toBe(true);
    if (!updated.ok) return;
    expect(updated.operation[1]).toMatchObject({ seller: '1.2.5', order: '1.7.10', new_expiration: ahead });
    expect(updated.operation[1]).not.toHaveProperty('new_price');
    expect(updated.operation[1]).not.toHaveProperty('delta_amount_to_sell');

    const priced = buildLimitOrderUpdate({
      seller: '1.2.5',
      allowPlaceholder: false,
      order: '1.7.10',
      sellAsset: '1.3.0',
      receiveAsset: '1.3.113',
      currentForSale: 100000n,
      newPrice: { sellAmount: '100000', receiveAmount: '800' },
      deltaAmount: null,
      expiration: null,
    });
    expect(priced.ok).toBe(true);
    if (!priced.ok) return;
    expect(priced.operation[1]).toMatchObject({
      new_price: {
        base: { amount: '100000', asset_id: '1.3.0' },
        quote: { amount: '800', asset_id: '1.3.113' },
      },
    });
    expect(priced.operation[1]).not.toHaveProperty('new_expiration');

    const wiped = buildLimitOrderUpdate({
      seller: '1.2.5',
      allowPlaceholder: false,
      order: '1.7.10',
      sellAsset: '1.3.0',
      receiveAsset: '1.3.113',
      currentForSale: 100n,
      newPrice: null,
      deltaAmount: '-100',
      expiration: null,
    });
    expect(wiped.ok).toBe(false);
    if (wiped.ok) return;
    expect(wiped.errors).toContain('delta_wipes_order');
  });
});
