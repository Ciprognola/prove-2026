import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { SEZIONI, vistaPerRisposta } from './area-artista.mjs';
import { parseCopy } from './copy-parse.mjs';

test('every section has its texts, and a ready one has its page', () => {
  const testi = parseCopy(readFileSync('docs/copy-it.md', 'utf8'));
  for (const { id, href, pronta } of SEZIONI) {
    assert.ok(testi[`area.${id}.titolo`] && testi[`area.${id}.menu`], id);
    assert.equal(href, `/area-artista/${id}`);
    if (pronta) assert.ok(existsSync(`src/pages${href}.astro`), `${href} has no page`);
  }
});

test('no session or a closed account asks to sign in, another role is refused, the rest stays with the page', () => {
  assert.equal(vistaPerRisposta({ stato: 401, errore: 'accesso' }), 'fuori');
  assert.equal(vistaPerRisposta({ stato: 403, errore: 'chiuso' }), 'fuori');
  assert.equal(vistaPerRisposta({ stato: 403, errore: 'ruolo' }), 'vietato');
  for (const stato of [0, 200, 400, 404, 409, 502]) assert.equal(vistaPerRisposta({ stato }), null);
});
