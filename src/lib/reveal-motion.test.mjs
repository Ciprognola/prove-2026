import { test } from 'node:test';
import assert from 'node:assert/strict';
import { shouldSkipReveal, shouldSkipTransition } from './reveal-motion.mjs';

test('reveal plays for a first-time visitor with no motion preference', () => {
  assert.equal(shouldSkipReveal({ prefersReducedMotion: false, hasSeenReveal: false }), false);
});

test('reveal is skipped for a returning visitor', () => {
  assert.equal(shouldSkipReveal({ prefersReducedMotion: false, hasSeenReveal: true }), true);
});

test('reveal is skipped when reduced motion is preferred, even for a first-time visitor', () => {
  assert.equal(shouldSkipReveal({ prefersReducedMotion: true, hasSeenReveal: false }), true);
});

test('reveal is skipped when both reduced motion and a prior visit apply', () => {
  assert.equal(shouldSkipReveal({ prefersReducedMotion: true, hasSeenReveal: true }), true);
});

test('the Entra transition plays by default', () => {
  assert.equal(shouldSkipTransition({ prefersReducedMotion: false }), false);
});

test('the Entra transition is skipped under reduced motion', () => {
  assert.equal(shouldSkipTransition({ prefersReducedMotion: true }), true);
});
