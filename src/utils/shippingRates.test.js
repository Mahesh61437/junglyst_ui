import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  changedRates, itemClasses, needsArea, quoteShipping, toRatesForm, toRatesPayload, validateRates,
} from './shippingRates.js';
import { calculateFinancials } from './cartFinancials.js';

const SLAB = { tier1_max: 1000, tier1_fee: 99, tier2_max: 2000, tier2_fee: 49, show_nudge_products: false };
const both = (light, heavy) => ({ light, heavy });
const TABLE = {
  all: both({ fee: 100 }, { fee: 300 }),
  south: both(SLAB, { fee: 150 }),
  KL: both({ fee: 20 }, { fee: 90 }),
};
const KERALA = { region: 'south', stateCode: 'KL' };
const KARNATAKA = { region: 'south', stateCode: 'KA' };
const DELHI = { region: 'north', stateCode: 'DL' };

const fee = (area, classes = ['light'], subtotal = 500) => quoteShipping(TABLE, area, classes, subtotal).fee;

describe('quoting', () => {
  test('state beats region, which beats All India', () => {
    assert.equal(fee(KERALA), 20);
    assert.equal(fee(KARNATAKA), 99);
    assert.equal(fee(DELHI), 100);
  });

  test('order value steps down to free', () => {
    assert.deepEqual([999, 1000, 1999, 2000].map(v => fee(KARNATAKA, ['light'], v)), [99, 49, 49, 0]);
  });

  test('a mixed order pays the higher price once', () => {
    assert.equal(fee(KARNATAKA, ['light', 'heavy']), 150);
    assert.deepEqual(itemClasses('hybrid'), ['light', 'heavy']);
  });

  test('needs the address only when the price depends on it', () => {
    assert.equal(needsArea({ all: {} }, null), false);
    assert.equal(needsArea(TABLE, { region: 'south', stateCode: null }), true);
    assert.equal(needsArea(TABLE, KERALA), false);
  });
});

describe('editing', () => {
  test('round-trips a table', () => {
    assert.deepEqual(toRatesPayload(toRatesForm(TABLE)), TABLE);
  });

  test('sends only changed and removed areas', () => {
    const form = toRatesForm(TABLE);
    assert.deepEqual(changedRates(form, TABLE), {});

    form.south.heavy.fee = '175';
    delete form.KL;
    assert.deepEqual(changedRates(form, TABLE), { south: both(SLAB, { fee: 175 }), KL: null });
  });

  test('a store without prices starts with a free All India row that is sent on save', () => {
    assert.deepEqual(changedRates(toRatesForm({}), {}), { all: both({ fee: 0 }, { fee: 0 }) });
  });

  test('names the box that is wrong', () => {
    const form = toRatesForm(TABLE);
    form.south.light.tier2_max = '10';
    assert.match(validateRates(form, area => area), /south, light items: the second order value/);
    form.south.light.tier2_max = '2000';
    form.KL.heavy.fee = '-1';
    assert.match(validateRates(form, area => area), /KL, heavy items/);
  });
});

describe('cart shipping', () => {
  const item = (id, category, price = 300) => ({
    id,
    quantity: 1,
    product: { id: `p${id}`, seller: { id: 's1', store_name: 'Store' } },
    variant: { id: `v${id}`, price, stock: 5, item_category: category },
  });
  const cart = (items, rates, area) => calculateFinancials(items, null, { s1: { delivery: { rates } } }, area);

  test('uses the price table and nudges toward a cheaper step', () => {
    const group = cart([item(1, 'light')], TABLE, KARNATAKA).seller_groups.s1;
    assert.equal(group.shipping_fee, 99);
    assert.match(group.nudge.message, /drop shipping/);
  });

  test('makes no promise when light and heavy follow different prices', () => {
    const group = cart([item(1, 'light'), item(2, 'heavy')], TABLE, KARNATAKA).seller_groups.s1;
    assert.equal(group.shipping_fee, 150);
    assert.equal(group.nudge, null);
  });

  test('waits for a state when prices depend on it', () => {
    const result = cart([item(1, 'light')], TABLE, null);
    assert.equal(result.shipping_pending, true);
    assert.equal(result.shipping_total, 0);
  });

  test('a seller without prices ships free', () => {
    const group = cart([item(1, 'heavy')], {}, KERALA).seller_groups.s1;
    assert.equal(group.shipping_fee, 0);
    assert.equal(group.nudge.type, 'free');
  });
});
