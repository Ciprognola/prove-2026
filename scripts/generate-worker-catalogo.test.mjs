import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildCatalogo, buildDiario, buildEditor, buildPagine, buildQuadri, renderCatalogo } from './generate-worker-catalogo.mjs';
import { storiaDaMarkdown } from '../src/lib/editor-quadri.mjs';
import { parseIndexMd } from './process-uploads.mjs';

function painting(dir, folder, fields) {
  mkdirSync(join(dir, folder), { recursive: true });
  const lines = Object.entries(fields).map(([k, v]) => `${k}: ${typeof v === 'string' ? JSON.stringify(v) : v}`);
  writeFileSync(join(dir, folder, 'index.md'), `---\n${lines.join('\n')}\n---\nLa mia storia.\n`);
}

const base = { numero: 1, titolo: 'Everest', slug: 'everest', in_vendita: true, stato: 'disponibile', pubblicato: true, prezzo_eur: 150 };

test('keeps only published, for-sale, available paintings', () => {
  const dir = mkdtempSync(join(tmpdir(), 'catalogo-'));
  try {
    painting(dir, '01-everest', base);
    painting(dir, '02-maiko', { ...base, numero: 2, titolo: 'Maiko', slug: 'maiko', prezzo_eur: 99.5 });
    painting(dir, '03-corridoio', { ...base, numero: 3, titolo: 'Corridoio', slug: 'corridoio', in_vendita: false });
    painting(dir, '04-riservato', { ...base, numero: 4, titolo: 'Riservato', slug: 'riservato', stato: 'riservato' });
    painting(dir, '05-venduto', { ...base, numero: 5, titolo: 'Venduto', slug: 'venduto', stato: 'venduto' });
    painting(dir, '06-bozza', { ...base, numero: 6, titolo: 'Bozza', slug: 'bozza', pubblicato: false });
    mkdirSync(join(dir, '07-vuota'));
    assert.deepEqual(buildCatalogo(dir), {
      everest: { numero: 1, titolo: 'Everest', prezzo_eur: 150 },
      maiko: { numero: 2, titolo: 'Maiko', prezzo_eur: 99.5 },
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('price is null when missing or hidden (the price as published)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'catalogo-'));
  try {
    const { prezzo_eur: _omitted, ...senza } = base;
    painting(dir, '01-senza', { ...senza, slug: 'senza', titolo: 'Senza' });
    painting(dir, '02-nascosto', { ...base, numero: 2, slug: 'nascosto', titolo: 'Nascosto', prezzo_visibile: false });
    const catalogo = buildCatalogo(dir);
    assert.equal(catalogo.senza.prezzo_eur, null);
    assert.equal(catalogo.nascosto.prezzo_eur, null);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a missing content folder gives an empty catalogue', () => {
  assert.deepEqual(buildCatalogo(join(tmpdir(), 'does-not-exist-catalogo')), {});
});

test('the generated module exports CATALOGO', () => {
  const text = renderCatalogo({ everest: { numero: 1, titolo: 'Everest', prezzo_eur: null } });
  assert.match(text, /^export const CATALOGO = \{/m);
  assert.match(text, /do not edit/);
});

test('QUADRI (0.6-T6): a painting not for sale is in QUADRI but not in CATALOGO; an unpublished one is in neither', () => {
  const dir = mkdtempSync(join(tmpdir(), 'catalogo-'));
  try {
    painting(dir, '01-everest', base);
    painting(dir, '02-corridoio', { ...base, numero: 2, titolo: 'Corridoio', slug: 'corridoio', in_vendita: false });
    painting(dir, '03-venduto', { ...base, numero: 3, titolo: 'Venduto', slug: 'venduto', stato: 'venduto' });
    painting(dir, '04-bozza', { ...base, numero: 4, titolo: 'Bozza', slug: 'bozza', pubblicato: false });
    const catalogo = buildCatalogo(dir);
    const quadri = buildQuadri(dir);
    assert.deepEqual(quadri, {
      everest: { numero: 1, titolo: 'Everest' },
      corridoio: { numero: 2, titolo: 'Corridoio' },
      venduto: { numero: 3, titolo: 'Venduto' },
    });
    assert.ok(!Object.hasOwn(catalogo, 'corridoio'));
    assert.ok(!Object.hasOwn(catalogo, 'bozza') && !Object.hasOwn(quadri, 'bozza'));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('the generated module exports QUADRI too', () => {
  const text = renderCatalogo({}, { everest: { numero: 1, titolo: 'Everest' } });
  assert.match(text, /^export const QUADRI = \{/m);
  assert.match(text, /"titolo": "Everest"/);
});

test('the editor gets every painting, unpublished ones too, with the story as she typed it (0.7-T4)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'editor-'));
  mkdirSync(join(dir, '02-b'));
  mkdirSync(join(dir, '01-a'));
  writeFileSync(join(dir, '02-b', 'index.md'), '---\nnumero: 2\ntitolo: "B"\nslug: "b"\nimmagine: "./originale.jpg"\npubblicato: false\n---\n\nUna \\*storia\\*\\\na capo\n');
  writeFileSync(join(dir, '01-a', 'index.md'), '---\nnumero: 1\ntitolo: "A"\nslug: "a"\npubblicato: true\n---\n');
  assert.deepEqual(buildEditor(dir), [
    { numero: 1, titolo: 'A', slug: 'a', pubblicato: true },
    { numero: 2, titolo: 'B', slug: 'b', pubblicato: false, storia: 'Una *storia*\na capo' },
  ]);
  rmSync(dir, { recursive: true });
});

test("the diary (0.9): published pages in order, and the real ones keep the content model's rules", () => {
  const dir = mkdtempSync(join(tmpdir(), 'diario-'));
  for (const [id, ordine, pubblicata] of [['zeta', 10, true], ['alfa', 20, true], ['bozza', 5, false]]) {
    mkdirSync(join(dir, id));
    writeFileSync(join(dir, id, 'index.md'), `---\nordine: ${ordine}\ntitolo: "x"\npubblicata: ${pubblicata}\n---\n`);
  }
  assert.deepEqual(buildPagine(dir), ['zeta', 'alfa']);
  assert.deepEqual(buildPagine(join(dir, 'manca')), []);
  // The editor gets every page, with the fields it shows and empty lists for what is missing.
  assert.deepEqual(buildDiario(dir)[0], { id: 'bozza', ordine: 5, titolo: 'x', pubblicata: false, testo: '', foto: [], video: false, audio: false, da_confermare: [] });
  rmSync(dir, { recursive: true });

  const ordini = [];
  for (const id of readdirSync('content/diario')) {
    const { data, body } = parseIndexMd(readFileSync(join('content/diario', id, 'index.md'), 'utf8'));
    assert.match(id, /^[a-z0-9]+(-[a-z0-9]+)*$/);
    // As she typed it: the file escapes what Markdown would format.
    const testo = storiaDaMarkdown(body);
    assert.ok(testo.length <= 450, `${id}: ${testo.length} characters`);
    ordini.push(data.ordine);
    const file = [...(data.foto ?? []).map((f) => f.file), data.video?.file, data.video?.copertina, data.audio?.file].filter(Boolean);
    for (const f of file) assert.ok(existsSync(join('content/diario', id, f)), `${id}: ${f}`);
  }
  assert.equal(new Set(ordini).size, ordini.length);
});
