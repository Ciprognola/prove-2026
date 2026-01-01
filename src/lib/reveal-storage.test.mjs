import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hasSeenReveal, markRevealSeen } from './reveal-storage.mjs';

function workingStorage() {
  const map = new Map();
  return {
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => map.set(key, value),
  };
}

function blockedStorage() {
  return {
    getItem: () => {
      throw new DOMException('blocked');
    },
    setItem: () => {
      throw new DOMException('blocked');
    },
  };
}

test('a first-time visitor has not seen the reveal', () => {
  const storage = workingStorage();
  assert.equal(hasSeenReveal(storage), false);
});

test('marking the reveal seen is remembered on the same storage', () => {
  const storage = workingStorage();
  markRevealSeen(storage);
  assert.equal(hasSeenReveal(storage), true);
});

test('blocked storage: hasSeenReveal returns false instead of throwing', () => {
  const storage = blockedStorage();
  assert.doesNotThrow(() => hasSeenReveal(storage));
  assert.equal(hasSeenReveal(storage), false);
});

test('blocked storage: markRevealSeen does not throw', () => {
  const storage = blockedStorage();
  assert.doesNotThrow(() => markRevealSeen(storage));
});

test('no storage at all (null): both functions are no-ops, not failures', () => {
  assert.doesNotThrow(() => markRevealSeen(null));
  assert.equal(hasSeenReveal(null), false);
});
