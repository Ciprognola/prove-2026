import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseContactQueryStatus } from './contact-query-status.mjs';

test('no query string: no status', () => {
  assert.equal(parseContactQueryStatus(''), null);
});

test('?inviato=1: success', () => {
  assert.equal(parseContactQueryStatus('?inviato=1'), 'success');
});

test('?errore=limite: rate_limited', () => {
  assert.equal(parseContactQueryStatus('?errore=limite'), 'rate_limited');
});

test('?errore=1: generic error', () => {
  assert.equal(parseContactQueryStatus('?errore=1'), 'error');
});

test('unrelated query params: no status', () => {
  assert.equal(parseContactQueryStatus('?foo=bar'), null);
});

test('success takes priority if both were somehow present', () => {
  assert.equal(parseContactQueryStatus('?inviato=1&errore=1'), 'success');
});
