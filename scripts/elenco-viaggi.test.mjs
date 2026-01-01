// docs/journeys.md as the PO's review page and the tests read it (0.9.6-T3).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { leggiViaggi } from './viaggi/elenco.mjs';

const voci = leggiViaggi(readFileSync(new URL('../docs/journeys.md', import.meta.url), 'utf8')).map((r) => ({ nome: r.nome, voci: r.gruppi.flatMap((g) => g.voci) }));

test('every release has its journeys, each with an expected behaviour', () => {
  assert.deepEqual(voci.map((r) => r.nome), ['confirm', '0.9.6', '0.9.7', '0.9.8', '0.9.9']);
  for (const { voci: sue } of voci) {
    assert.ok(sue.length > 0);
    for (const v of sue) assert.ok(v.cosa && v.atteso, v.id);
  }
});

test('no journey has the name of another: results and the PO\'s ticks are kept by it', () => {
  const nomi = voci.flatMap((r) => r.voci.map((v) => v.id));
  assert.equal(new Set(nomi).size, nomi.length);
});
