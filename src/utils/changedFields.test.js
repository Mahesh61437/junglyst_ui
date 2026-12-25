import { test } from 'node:test';
import assert from 'node:assert/strict';
import { changedFields } from './changedFields.js';

test('keeps only edited fields, including cleared and nested ones', () => {
  const saved = { fee: '60', other: '90', list: ['KL'], map: { TN: 10 } };
  const current = { fee: null, other: '90', list: ['KL'], map: { TN: 20 } };
  assert.deepEqual(changedFields(current, saved), { fee: null, map: { TN: 20 } });
  assert.deepEqual(changedFields(saved, saved), {});
});
