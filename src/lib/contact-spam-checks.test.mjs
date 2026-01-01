import { test } from 'node:test';
import assert from 'node:assert/strict';
import { attesaMinima, honeypotTripped, submittedTooFast, MIN_FILL_MS, STARTED_AT_SENZA_JS } from './contact-spam-checks.mjs';

test('honeypot: empty or missing value is not tripped', () => {
  assert.equal(honeypotTripped(''), false);
  assert.equal(honeypotTripped('   '), false);
  assert.equal(honeypotTripped(undefined), false);
});

test('honeypot: any filled-in value trips it', () => {
  assert.equal(honeypotTripped('http://spam.example'), true);
  assert.equal(honeypotTripped('x'), true);
});

test('too fast: just under the threshold is still too fast', () => {
  assert.equal(submittedTooFast(1000, 1000 + MIN_FILL_MS - 1), true);
});

test('too fast: exactly at or past the threshold is fine', () => {
  assert.equal(submittedTooFast(1000, 1000 + MIN_FILL_MS), false);
  assert.equal(submittedTooFast(1000, 1000 + MIN_FILL_MS + 1), false);
});

test('too fast: missing or malformed timestamp fails open to "too fast"', () => {
  assert.equal(submittedTooFast(undefined, 999_999_999), true);
  assert.equal(submittedTooFast('not-a-number', 999_999_999), true);
  assert.equal(submittedTooFast('0', 999_999_999), true);
  assert.equal(submittedTooFast('-5', 999_999_999), true);
});

test('the no-JS value is a fixed "time unknown" that is never too fast', () => {
  assert.equal(STARTED_AT_SENZA_JS, 1);
  assert.equal(submittedTooFast(STARTED_AT_SENZA_JS, Date.now()), false);
  assert.equal(submittedTooFast(String(STARTED_AT_SENZA_JS), Date.now()), false);
});

test('attesaMinima: a quick send waits until it is not too fast, any other goes at once', () => {
  for (const passati of [0, 1000, MIN_FILL_MS]) {
    const attesa = attesaMinima(1000, 1000 + passati);
    assert.ok(attesa > 0 && !submittedTooFast(1000, 1000 + passati + attesa));
  }
  assert.equal(attesaMinima(1000, 1000 + 10_000), 0);
  assert.equal(attesaMinima('', 10_000), 0);
  assert.equal(attesaMinima(20_000, 10_000), 0, 'the clock went back');
});
