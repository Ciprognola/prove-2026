import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  corrisponde,
  daIndirizzo,
  gruppiQuadro,
  haScelta,
  inIndirizzo,
  latoLungo,
  limitiMisura,
  nessunaScelta,
  opzioniOfferte,
  validateFiltri,
} from './filtri-quadri.mjs';

const filtri = JSON.parse(readFileSync(new URL('../data/filtri-quadri.json', import.meta.url), 'utf8'));
const scelta = (tecnica = [], misura = []) => ({ tecnica, misura });
const size = (larghezza, altezza) => ({ larghezza, altezza });

test('the filters file is valid; the order is the one the dialog shows', () => {
  assert.deepEqual(validateFiltri(filtri), []);
  assert.deepEqual(filtri.tecnica.map((o) => o.id), ['acquerello', 'acrilico', 'olio', 'altre']);
  assert.deepEqual(filtri.misura.map((o) => [o.id, o.finoA]), [['piccolo', 40], ['medio', 70], ['grande', undefined]]);
});

test('an invalid filters file is reported', () => {
  const bad = (change) => {
    const f = structuredClone(filtri);
    change(f);
    return validateFiltri(f);
  };
  assert.ok(validateFiltri(null).length > 0);
  assert.ok(bad((f) => (f.tecnica = [])).length > 0);
  assert.ok(bad((f) => (f.tecnica[1].id = 'olio')).some((e) => e.includes('duplicate')));
  assert.ok(bad((f) => (f.tecnica[0].id = 'Acqua-rello')).some((e) => e.includes('lower-case')));
  assert.ok(bad((f) => (f.tecnica[0].parole = [])).some((e) => e.includes('only the last')));
  assert.ok(bad((f) => (f.tecnica[3].parole = ['altro'])).some((e) => e.includes('catch-all')));
  assert.ok(bad((f) => (f.tecnica[0].parole = 'acquerello')).length > 0);
  assert.ok(bad((f) => (f.misura[1].finoA = 40)).some((e) => e.includes('above the previous')));
  assert.ok(bad((f) => delete f.misura[0].finoA).length > 0);
  assert.ok(bad((f) => (f.misura[2].finoA = 100)).some((e) => e.includes('no limit')));
});

test('known techniques fall in the groups they should', () => {
  const expected = {
    'Acrilico su tela': ['acrilico'],
    'Olio e acrilico su tela': ['acrilico', 'olio'],
    'Olio ed acrilico su tela': ['acrilico', 'olio'],
    'Spatola acrilico ed olii': ['acrilico', 'olio'],
    'Olio su tela': ['olio'],
    'Olio su tela di Juta': ['olio'],
    'Olio su tavola': ['olio'],
    'Acquerello su carta': ['acquerello'],
    'Tempera su tavola': ['altre'],
  };
  for (const [tecnica, ids] of Object.entries(expected)) {
    assert.deepEqual(gruppiQuadro({ tecnica }, filtri).tecnica, ids, tecnica);
  }
});

test('every painting in content/quadri/ lands in at least one existing technique group', () => {
  // No fixed list of techniques: a new technique falls in "altre" and passes.
  const root = new URL('../../content/quadri/', import.meta.url);
  const ids = new Set(filtri.tecnica.map((o) => o.id));
  for (const dir of readdirSync(root, { withFileTypes: true })) {
    if (!dir.isDirectory()) continue;
    const text = readFileSync(new URL(`${dir.name}/index.md`, root), 'utf8');
    const m = /^tecnica:\s*"?(.+?)"?\s*$/m.exec(text);
    if (!m) continue;
    const groups = gruppiQuadro({ tecnica: m[1] }, filtri).tecnica;
    assert.ok(groups.length > 0 && groups.every((g) => ids.has(g)), `${dir.name}: ${m[1]}`);
  }
});

test('technique words: whole words, case and accents ignored, several groups at once', () => {
  const t = (tecnica) => gruppiQuadro({ tecnica }, filtri).tecnica;
  assert.deepEqual(t('Acquerello su carta'), ['acquerello']);
  assert.deepEqual(t('ACQUERELLI e Olio'), ['acquerello', 'olio']);
  assert.deepEqual(t('Olio e acrilico su tela'), ['acrilico', 'olio']);
  // Ids come in the order of the data file, whatever the order in the text.
  assert.deepEqual(t('olii, acrilici, acquerello'), ['acquerello', 'acrilico', 'olio']);
  // Whole words only: "oliologia" and "coli" are not "oli".
  assert.deepEqual(t('Oliologia, coli'), ['altre']);
  assert.deepEqual(t('Acrilicò su tela'), ['acrilico']);
  // No listed word, or none at all, is "altre".
  assert.deepEqual(t('Tecnica mista'), ['altre']);
  assert.deepEqual(t('Pastelli'), ['altre']);
  assert.deepEqual(t(''), ['altre']);
  assert.deepEqual(t(undefined), ['altre']);
  assert.deepEqual(gruppiQuadro({}, filtri).tecnica, ['altre']);
});

test('a watercolour fixture belongs to Acquerello', () => {
  const g = gruppiQuadro({ tecnica: 'Acquerello su carta', dimensioni_cm: size(30, 40) }, filtri);
  assert.deepEqual(g, { tecnica: ['acquerello'], misura: 'piccolo' });
});

test('size: the long side, ≤ 40 piccolo, ≤ 70 medio, above grande; the boundaries', () => {
  const m = (w, h) => gruppiQuadro({ dimensioni_cm: size(w, h) }, filtri).misura;
  assert.equal(m(30, 40), 'piccolo');
  assert.equal(m(40, 40), 'piccolo'); // 40 is still piccolo
  assert.equal(m(40.5, 20), 'medio');
  assert.equal(m(50, 70), 'medio'); // 70 is still medio
  assert.equal(m(70, 50), 'medio'); // the long side, either way round
  assert.equal(m(70.5, 10), 'grande');
  assert.equal(m(100, 70), 'grande');
  assert.equal(m(300, 200), 'grande');
});

test('a tondo uses its diameter; a missing or unusable size has no Misura', () => {
  // A tondo stores its diameter as both sides.
  assert.equal(gruppiQuadro({ forma: 'tondo', dimensioni_cm: size(50, 50) }, filtri).misura, 'medio');
  assert.equal(gruppiQuadro({ forma: 'tondo', dimensioni_cm: size(80, 80) }, filtri).misura, 'grande');
  assert.equal(gruppiQuadro({ tecnica: 'Olio' }, filtri).misura, null);
  assert.equal(gruppiQuadro({ dimensioni_cm: size(0, 40) }, filtri).misura, null);
  assert.equal(gruppiQuadro({ dimensioni_cm: size(Number.NaN, 40) }, filtri).misura, null);
  assert.equal(latoLungo(undefined), null);
  assert.equal(latoLungo(size(20, 35)), 35);
});

test('matching: OR inside a group, AND across groups, an empty group is no condition', () => {
  const g = (tecnica, misura) => ({ tecnica, misura });
  const mixedBig = g(['acrilico', 'olio'], 'grande');
  const olioSmall = g(['olio'], 'piccolo');
  const noSize = g(['acrilico'], null);
  // Nothing chosen: everything hangs.
  for (const x of [mixedBig, olioSmall, noSize]) assert.equal(corrisponde(x, nessunaScelta()), true);
  // OR inside a group.
  assert.equal(corrisponde(olioSmall, scelta(['acrilico', 'olio'])), true);
  assert.equal(corrisponde(olioSmall, scelta(['acrilico'])), false);
  assert.equal(corrisponde(mixedBig, scelta(['olio'])), true);
  assert.equal(corrisponde(olioSmall, scelta([], ['piccolo', 'grande'])), true);
  assert.equal(corrisponde(olioSmall, scelta([], ['medio', 'grande'])), false);
  // AND across groups.
  assert.equal(corrisponde(mixedBig, scelta(['acrilico'], ['grande'])), true);
  assert.equal(corrisponde(olioSmall, scelta(['olio'], ['grande'])), false);
  assert.equal(corrisponde(mixedBig, scelta(['acquerello'], ['grande'])), false);
  // A painting with no size matches no Misura, but any Tecnica.
  assert.equal(corrisponde(noSize, scelta([], ['piccolo', 'medio', 'grande'])), false);
  assert.equal(corrisponde(noSize, scelta(['acrilico'])), true);
  assert.equal(haScelta(nessunaScelta()), false);
  assert.equal(haScelta(scelta([], ['medio'])), true);
});

test('the address: both groups, comma-separated, ids in the data file\'s order', () => {
  assert.deepEqual(daIndirizzo('?tecnica=olio,acrilico&misura=grande', filtri), scelta(['acrilico', 'olio'], ['grande']));
  assert.deepEqual(daIndirizzo('tecnica=olio', filtri), scelta(['olio']));
  assert.deepEqual(daIndirizzo('?misura=grande,piccolo&n=4', filtri), scelta([], ['piccolo', 'grande']));
  assert.deepEqual(daIndirizzo('', filtri), nessunaScelta());
  assert.deepEqual(daIndirizzo('?n=3', filtri), nessunaScelta());
  assert.equal(inIndirizzo(scelta(['acrilico', 'olio'], ['grande'])), 'tecnica=acrilico,olio&misura=grande');
  assert.equal(inIndirizzo(scelta([], ['medio'])), 'misura=medio');
  assert.equal(inIndirizzo(nessunaScelta()), '');
  // With the data file, the order is the file's.
  assert.equal(inIndirizzo(scelta(['olio', 'acrilico'], ['grande', 'piccolo']), filtri), 'tecnica=acrilico,olio&misura=piccolo,grande');
  // Round trip.
  const chosen = scelta(['acquerello', 'olio'], ['piccolo', 'medio']);
  assert.deepEqual(daIndirizzo(`?${inIndirizzo(chosen)}`, filtri), chosen);
});

test('the address: unknown values are dropped, and so is everything else', () => {
  assert.deepEqual(daIndirizzo('?tecnica=olio,tempera,,OLIO&misura=enorme', filtri), scelta(['olio']));
  assert.deepEqual(daIndirizzo('?tecnica=__proto__,constructor&misura=', filtri), nessunaScelta());
  assert.deepEqual(daIndirizzo('?tecnica=olio&tecnica=acrilico', filtri), scelta(['olio'])); // the first one counts
  assert.deepEqual(daIndirizzo('?tecnica=%00%FF', filtri), nessunaScelta());
});

test('offered options: only what the room has, a group only with two or more', () => {
  const room = [
    { tecnica: ['acrilico'], misura: 'grande' },
    { tecnica: ['acrilico', 'olio'], misura: 'grande' },
    { tecnica: ['olio'], misura: 'medio' },
    { tecnica: ['altre'], misura: null },
  ];
  assert.deepEqual(opzioniOfferte(room, filtri), { tecnica: ['acrilico', 'olio', 'altre'], misura: ['medio', 'grande'] });
  // No watercolour in the room: no Acquerello. Order stays the file's.
  assert.ok(!opzioniOfferte(room, filtri).tecnica.includes('acquerello'));
  // A single option filters nothing: the group is hidden.
  const same = [{ tecnica: ['acrilico'], misura: 'grande' }, { tecnica: ['acrilico'], misura: 'grande' }];
  assert.deepEqual(opzioniOfferte(same, filtri), { tecnica: [], misura: [] });
  assert.deepEqual(opzioniOfferte([], filtri), { tecnica: [], misura: [] });
  // Paintings without a size offer no Misura at all.
  assert.deepEqual(opzioniOfferte([{ tecnica: ['olio'], misura: null }, { tecnica: ['acrilico'], misura: null }], filtri).misura, []);
});

test('the limits shown in the Misura labels: fino, and da (the previous limit + 1; "oltre" the previous limit)', () => {
  assert.deepEqual(limitiMisura('piccolo', filtri), { da: null, fino: 40 });
  assert.deepEqual(limitiMisura('medio', filtri), { da: 41, fino: 70 });
  assert.deepEqual(limitiMisura('grande', filtri), { da: 70, fino: null });
  assert.equal(limitiMisura('enorme', filtri), null);
});
