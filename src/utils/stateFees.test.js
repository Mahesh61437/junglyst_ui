import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  isValidFee, toStateFeeInputs, withStateFee, findInvalidStateFee, toStateFeePayload,
} from './stateFees.js';

describe('state delivery fees', () => {
  test('accepts whole rupees from 0 to 5000 only', () => {
    for (const fee of ['0', '1', '5000']) assert.equal(isValidFee(fee), true, fee);
    for (const fee of ['-1', '5001', '10.5', 'abc']) assert.equal(isValidFee(fee), false, fee);
  });

  test('loads server fees as input text, keeping zero', () => {
    assert.deepEqual(toStateFeeInputs({ TN: 0, KL: 40 }), { KL: '40', TN: '0' });
    assert.deepEqual(toStateFeeInputs(undefined), {});
  });

  test('clearing and retyping a fee leaves the form unchanged', () => {
    const saved = toStateFeeInputs({ KL: 40, TN: 25 });
    const retyped = withStateFee(withStateFee(saved, 'KL', ''), 'KL', '40');
    assert.equal(JSON.stringify(retyped), JSON.stringify(saved));
  });

  test('a blank value removes the state without touching the original', () => {
    const inputs = { KL: '40' };
    assert.deepEqual(withStateFee(inputs, 'KL', ''), {});
    assert.deepEqual(inputs, { KL: '40' });
  });

  test('only deliverable states can block a save', () => {
    const inputs = { KL: '-5', TN: '25' };
    assert.equal(findInvalidStateFee(inputs, ['KL', 'TN']), 'KL');
    assert.equal(findInvalidStateFee(inputs, ['TN']), null);
  });

  test('payload sends numbers and drops unusable values', () => {
    assert.deepEqual(toStateFeePayload({ KL: '-5', TN: '0', KA: '30' }), { TN: 0, KA: 30 });
  });
});
