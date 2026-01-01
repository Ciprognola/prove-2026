import { test } from 'node:test';
import assert from 'node:assert/strict';
import { connessioneDi, createMemoryRateLimiter } from './api-common.mjs';

const da = (ip) => new Request('https://x.example/', ip ? { headers: { 'CF-Connecting-IP': ip } } : {});

test('a limit counts a home, not each of its IPv6 addresses (0.9-T8)', () => {
  const limite = createMemoryRateLimiter({ max: 5 });
  for (let i = 0; i < 5; i += 1) limite.record(connessioneDi(da(`2001:db8:1:2::${i}`)), 0);
  assert.equal(limite.check(connessioneDi(da('2001:db8:1:2:ffff::9')), 1), false);
  assert.equal(limite.check(connessioneDi(da('2001:db8:1:3::1')), 1), true);
  assert.equal(connessioneDi(da('203.0.113.7')), '203.0.113.7');
  assert.equal(connessioneDi(da()), 'unknown');
});

test('the limiter lets go of the connections whose time is over', () => {
  const tenute = new Set();
  const Mappa = globalThis.Map;
  globalThis.Map = class extends Mappa {
    set(k, v) { tenute.add(k); return super.set(k, v); }
    delete(k) { tenute.delete(k); return super.delete(k); }
  };
  try {
    const limite = createMemoryRateLimiter({ max: 1, windowMs: 1000 });
    for (let i = 0; i < 50; i += 1) limite.record(`ip${i}`, 10);
    assert.equal(tenute.size, 50);
    limite.record('nuovo', 5000);
    assert.deepEqual([...tenute], ['nuovo']);
    assert.equal(limite.check('nuovo', 5001), false);
  } finally {
    globalThis.Map = Mappa;
  }
});
