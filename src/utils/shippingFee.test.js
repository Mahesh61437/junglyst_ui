import { test } from 'node:test';
import assert from 'node:assert/strict';
import { shippingFeeLabel } from './shippingFee.js';

test('labels known fees', () => {
  assert.equal(shippingFeeLabel(0, false), 'FREE');
  assert.equal(shippingFeeLabel(0, false, 'COMPLIMENTARY'), 'COMPLIMENTARY');
  assert.equal(shippingFeeLabel(60, false), '₹60');
});

test('never calls an unknown fee free', () => {
  assert.equal(shippingFeeLabel(0, true), 'AT CHECKOUT');
  assert.equal(shippingFeeLabel(40, true), '₹40 + more at checkout');
});
