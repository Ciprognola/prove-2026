import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateContact } from './contact-validation.mjs';

const VALID = { name: 'Mario', email: 'mario@example.com', message: 'Ciao!', page: '/contatti' };

test('accepts a well-formed submission and trims values', () => {
  const result = validateContact({ ...VALID, name: '  Mario  ' });
  assert.equal(result.valid, true);
  assert.deepEqual(result.errors, { name: undefined, email: undefined, message: undefined, page: undefined });
  assert.equal(result.values.name, 'Mario');
});

test('page is optional and becomes null when empty', () => {
  const result = validateContact({ ...VALID, page: '  ' });
  assert.equal(result.valid, true);
  assert.equal(result.values.page, null);
});

test('rejects an empty name as required', () => {
  const result = validateContact({ ...VALID, name: '' });
  assert.equal(result.valid, false);
  assert.equal(result.errors.name, 'required');
});

test('rejects a name over 100 characters as too_long', () => {
  const result = validateContact({ ...VALID, name: 'x'.repeat(101) });
  assert.equal(result.errors.name, 'too_long');
});

test('accepts a name at exactly 100 characters', () => {
  const result = validateContact({ ...VALID, name: 'x'.repeat(100) });
  assert.equal(result.errors.name, undefined);
});

test('rejects an empty email as required', () => {
  const result = validateContact({ ...VALID, email: '' });
  assert.equal(result.errors.email, 'required');
});

test('rejects a malformed email', () => {
  for (const bad of ['not-an-email', 'missing-at.example.com', 'two@@example.com', 'no-domain@', '@no-local.com']) {
    const result = validateContact({ ...VALID, email: bad });
    assert.equal(result.errors.email, 'email_invalid', `expected "${bad}" to be invalid`);
  }
});

test('rejects an email over 254 characters as too_long, before the format check', () => {
  const longEmail = `${'x'.repeat(250)}@a.co`; // well-formed, just too long
  const result = validateContact({ ...VALID, email: longEmail });
  assert.equal(result.errors.email, 'too_long');
});

test('rejects an empty message as required', () => {
  const result = validateContact({ ...VALID, message: '' });
  assert.equal(result.errors.message, 'required');
});

test('rejects a message over 4000 characters as too_long', () => {
  const result = validateContact({ ...VALID, message: 'x'.repeat(4001) });
  assert.equal(result.errors.message, 'too_long');
});

test('accepts a message at exactly 4000 characters', () => {
  const result = validateContact({ ...VALID, message: 'x'.repeat(4000) });
  assert.equal(result.errors.message, undefined);
});

test('rejects a page over 200 characters as too_long', () => {
  const result = validateContact({ ...VALID, page: `/${'x'.repeat(200)}` });
  assert.equal(result.errors.page, 'too_long');
});

test('missing input fields are treated as empty, not a throw', () => {
  const result = validateContact({});
  assert.equal(result.valid, false);
  assert.equal(result.errors.name, 'required');
  assert.equal(result.errors.email, 'required');
  assert.equal(result.errors.message, 'required');
  assert.equal(result.errors.page, undefined);
});
