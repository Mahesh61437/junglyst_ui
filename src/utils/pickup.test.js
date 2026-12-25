import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pickupCoverage, shippingLabel, applyPickup, parsePincodePrefixes, PICKUP_NEXT_STEPS } from './pickup.js';

const cart = {
  subtotal: 500,
  shipping_total: 130,
  grand_total: 630,
  seller_groups: { a: { shipping_fee: 80, nudge: {} }, b: { shipping_fee: 50 } },
};

test('leaves the cart untouched when nothing is picked up', () => {
  assert.equal(applyPickup(cart, []), cart);
});

test('drops shipping only for pick-up sellers', () => {
  const result = applyPickup(cart, ['a']);
  assert.equal(result.seller_groups.a.shipping_fee, 0);
  assert.equal(result.seller_groups.a.nudge, null);
  assert.equal(result.seller_groups.b.shipping_fee, 50);
  assert.equal(result.shipping_total, 50);
  assert.equal(result.grand_total, 550);
  assert.equal(cart.seller_groups.a.shipping_fee, 80);
});

test('a picked-up seller has no pending fee', () => {
  const pending = { ...cart, seller_groups: { a: { shipping_fee: 0, shipping_pending: true } } };
  assert.equal(applyPickup(pending, ['a']).shipping_pending, false);
});

test('charges nothing when every seller is picked up', () => {
  assert.equal(applyPickup(cart, ['a', 'b']).grand_total, 500);
});

test('parses PIN code prefixes and removes duplicates', () => {
  assert.deepEqual(parsePincodePrefixes(' 560, 562106\n560 '), ['560', '562106']);
  assert.deepEqual(parsePincodePrefixes(''), []);
});

test('pick-up orders end as delivered', () => {
  assert.equal(PICKUP_NEXT_STEPS.ready_for_pickup.status, 'delivered');
  assert.equal(PICKUP_NEXT_STEPS.delivered, undefined);
});

test('pickupCoverage reads the server value or the sub-orders', () => {
  const pickup = { fulfilment_method: 'pickup' };
  const delivery = { fulfilment_method: 'delivery' };
  assert.equal(pickupCoverage({ pickup_coverage: 'all' }), 'all');
  assert.equal(pickupCoverage({ sub_orders: [pickup, pickup] }), 'all');
  assert.equal(pickupCoverage({ sub_orders: [pickup, delivery] }), 'some');
  assert.equal(pickupCoverage({ sub_orders: [delivery] }), 'none');
  assert.equal(pickupCoverage(undefined), 'none');
});

test('shippingLabel says self pick-up only when nothing is delivered', () => {
  assert.equal(shippingLabel('0.00', 'all'), 'SELF PICK-UP');
  assert.equal(shippingLabel(0, 'some'), 'COMPLIMENTARY');
  assert.equal(shippingLabel('0.00', 'none'), 'COMPLIMENTARY');
  assert.equal(shippingLabel('80.00', 'some'), '₹80');
});
