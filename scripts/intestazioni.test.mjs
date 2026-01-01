import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { fileIntestazioni, hashScriptInline, politicaContenuti } from './intestazioni.mjs';

const sha = (s) => `'sha256-${createHash('sha256').update(s).digest('base64')}'`;
const SUPABASE = 'https://progetto.supabase.co';

test('hashes every inline script that runs, once, exactly as written', () => {
  const uno = '\n  try { a(); } catch {}\n';
  const due = 'b()';
  const pagine = [
    `<script>${uno}</script><script type="module" src="/_astro/x.js"></script><script type="application/json">{"a":1}</script>`,
    `<script type="module">${due}</script><script>${uno}</script>`,
  ];
  assert.deepEqual(hashScriptInline(pagine), [sha(uno), sha(due)].sort());
});

test('the policy allows no foreign or unlisted script, no framing, and only the given Supabase project', () => {
  const csp = politicaContenuti({ pagine: ['<script>a()</script>'], supabaseUrl: SUPABASE });
  const regole = Object.fromEntries(csp.split('; ').map((r) => [r.split(' ')[0], r.split(' ').slice(1)]));
  assert.deepEqual(regole['script-src'], ["'self'", "'wasm-unsafe-eval'", sha('a()')]);
  assert.deepEqual(regole['connect-src'], ["'self'", 'blob:', 'data:', SUPABASE]);
  assert.deepEqual(regole['frame-ancestors'], ["'none'"]);
  assert.deepEqual(regole['object-src'], ["'none'"]);
  assert.ok(!politicaContenuti({ pagine: [] }).includes('supabase'));
});

test('_headers: one rule for every path, noindex only when asked', () => {
  const con = fileIntestazioni({ pagine: [], noindex: true });
  assert.ok(con.startsWith('/*\n  X-Robots-Tag: noindex\n'));
  for (const nome of ['Content-Security-Policy', 'X-Frame-Options', 'X-Content-Type-Options', 'Referrer-Policy']) assert.ok(con.includes(`\n  ${nome}: `), nome);
  assert.ok(!fileIntestazioni({ pagine: [] }).includes('X-Robots-Tag'));
});

test('a line Cloudflare would refuse fails the build', () => {
  const pagine = Array.from({ length: 40 }, (_, i) => `<script>f(${i})</script>`);
  assert.throws(() => fileIntestazioni({ pagine }), /over 2000/);
});
