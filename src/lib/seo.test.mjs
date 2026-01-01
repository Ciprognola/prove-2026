import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { parseCopy } from './copy-parse.mjs';
import { PAGINE_INDICE, idPagina, indirizzoPagina } from './seo.ts';

test('every page has one address, with the final slash', () => {
  for (const p of ['/diario', '/diario/', '/diario/index.html', '/diario.html', 'diario']) assert.equal(indirizzoPagina(p), 'https://marinaesempio.com/diario/', p);
  assert.equal(idPagina('/area-artista/posta/'), 'area-artista/posta');
});

test('every page worth finding exists and has its own description, short enough to be shown', () => {
  const testi = parseCopy(readFileSync('docs/copy-it.md', 'utf8'));
  const pagine = readdirSync('src/pages').filter((f) => f.endsWith('.astro')).map((f) => f.slice(0, -6));
  assert.deepEqual(pagine.filter((p) => !PAGINE_INDICE.includes(p)).sort(), ['404', 'accedi']);
  for (const p of PAGINE_INDICE) {
    assert.ok(pagine.includes(p), p);
    assert.ok(testi[`seo.${p.replaceAll('-', '_')}`]?.length <= 160, `seo.${p}`);
  }
});
