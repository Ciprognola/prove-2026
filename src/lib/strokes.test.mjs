import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hashSeed, mulberry32 } from './strokes.mjs';

test('the same seed gives the same numbers, another seed others', () => {
  const tre = (seme) => Array.from({ length: 3 }, mulberry32(seme));
  assert.deepEqual(tre(42), tre(42));
  assert.notDeepEqual(tre(42), tre(43));
  for (const v of tre(42)) assert.ok(v >= 0 && v < 1);
});

test('hashSeed turns a text into a stable whole number', () => {
  assert.equal(hashSeed('esterno'), hashSeed('esterno'));
  assert.notEqual(hashSeed('esterno'), hashSeed('interno'));
  assert.ok(Number.isInteger(hashSeed('esterno')) && hashSeed('esterno') >= 0);
});
