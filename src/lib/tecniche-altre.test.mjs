import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { TECNICHE } from './dipinto-tecniche.mjs';
import { ASPETTI, ID_RISERVATI, MAX_SUGGERIMENTI, cercaTecniche, filtroTono, normalizza, validateTecnicheAltre } from './tecniche-altre.mjs';

const read = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf-8'));
const dati = read('../data/prova/tecniche-altre.json');
const config = read('../data/prova/dimmi-configuratore.json');
const voci = dati.tecniche;
const nomi = (risultati) => risultati.map((v) => v.nome);

// --- The shipped list -------------------------------------------------------

test('the shipped list is valid, and no method ever leaves it (D270)', () => {
  const inUso = read('../data/tecniche-altre.json');
  assert.deepEqual(validateTecnicheAltre(inUso), []);
  const ids = inUso.tecniche.map((v) => v.id);
  for (const { id } of voci) assert.ok(ids.includes(id), id);
});

test('the list used in the tests is the PO\'s first 26 methods, in order', () => {
  assert.deepEqual(
    voci.map((v) => v.id),
    ['tempera', 'gouache', 'bianco-e-nero', 'seppia', 'grisaille', 'monocromo', 'matita', 'matite-colorate', 'carboncino', 'sanguigna', 'pastello-secco', 'pastello-a-olio', 'inchiostro-di-china', 'inchiostro-acquerellato', 'penna-a-sfera', 'spatola', 'materico', 'velature', 'puntinismo', 'encausto', 'tecnica-mista', 'collage', 'aerografo', 'vernice-spray', 'smalto', 'foglia-oro'],
  );
  const per = Object.fromEntries(voci.map((v) => [v.id, v]));
  assert.deepEqual(per['carboncino'], { id: 'carboncino', nome: 'Carboncino', aspetto: 'acrilico', tono: 'grigio' });
  assert.deepEqual(per['tempera'], { id: 'tempera', nome: 'Tempera', aspetto: 'tempera', tono: null });
  assert.deepEqual(per['sanguigna'], { id: 'sanguigna', nome: 'Sanguigna', aspetto: 'acrilico', tono: 'seppia' });
  assert.equal(per['foglia-oro'].nome, "Con foglia d'oro");
});

test('no method reuses a card, and every aspetto is a mode of the painting engine', () => {
  const carte = config.tecniche.map((t) => t.id);
  for (const v of voci) {
    assert.ok(!carte.includes(v.id), v.id);
    assert.ok(ASPETTI.includes(v.aspetto), v.id);
    assert.ok(TECNICHE[v.aspetto], `${v.id}: the engine has a "${v.aspetto}" mode`);
  }
  assert.deepEqual([...ID_RISERVATI].sort(), ['acquerello', 'acrilico', 'decidi', 'olio']);
});

test('the engine keeps its tempera mode: Tempera and Gouache reach it through the list (D135)', () => {
  assert.ok(TECNICHE.tempera);
  assert.deepEqual(voci.filter((v) => v.aspetto === 'tempera').map((v) => v.id), ['tempera', 'gouache']);
});

// --- Search -----------------------------------------------------------------

test('"temp" finds Tempera first', () => {
  assert.equal(cercaTecniche('temp', voci)[0].nome, 'Tempera');
});

test('"bianco" finds Bianco e nero; "CARBON" finds Carboncino; "seppia" finds Seppia', () => {
  assert.deepEqual(nomi(cercaTecniche('bianco', voci)), ['Bianco e nero']);
  assert.deepEqual(nomi(cercaTecniche('CARBON', voci)), ['Carboncino']);
  assert.deepEqual(nomi(cercaTecniche('seppia', voci)), ['Seppia']);
});

test('case and accents do not matter', () => {
  assert.deepEqual(nomi(cercaTecniche('MATÌTA', voci)), nomi(cercaTecniche('matita', voci)));
  assert.equal(cercaTecniche('mátita', voci)[0].nome, 'Matita (grafite)');
  assert.equal(cercaTecniche('  gouache  ', voci)[0].nome, 'Gouache');
  assert.equal(cercaTecniche('foglia d\'oro', voci)[0].nome, "Con foglia d'oro");
  assert.equal(normalizza('Àèìòù  Tecnica '), 'aeiou tecnica');
});

test('a word that starts with the text comes before one that only contains it; each group is alphabetical', () => {
  const lista = [{ nome: 'Zebra' }, { nome: 'Rame' }, { nome: 'Arte rara' }, { nome: 'Zebrato' }, { nome: 'Sabbia' }];
  assert.deepEqual(nomi(cercaTecniche('ra', lista)), ['Arte rara', 'Rame', 'Zebra', 'Zebrato']);
  assert.deepEqual(nomi(cercaTecniche('bra', lista)), ['Zebra', 'Zebrato'].slice(0, 1).concat(['Zebrato']));
  // Real list: a word starting with "ola" ("Pastello a olio" has "olio"); "olio" is also inside no other name.
  assert.deepEqual(nomi(cercaTecniche('olio', voci)), ['Pastello a olio']);
});

test('the start of any word counts, not only the first', () => {
  assert.ok(nomi(cercaTecniche('nero', voci)).includes('Bianco e nero'));
  assert.ok(nomi(cercaTecniche('colorate', voci)).includes('Matite colorate'));
  // "tite" is inside "Matita"? no, "Matite": inside, not at a word start
  const sottostringa = cercaTecniche('ite', voci);
  assert.ok(nomi(sottostringa).includes('Matite colorate'));
});

test('empty or whitespace-only text gives nothing; so does a name that is not a method', () => {
  assert.deepEqual(cercaTecniche('', voci), []);
  assert.deepEqual(cercaTecniche('   ', voci), []);
  assert.deepEqual(cercaTecniche(undefined, voci), []);
  assert.deepEqual(cercaTecniche('picasso', voci), []);
  assert.deepEqual(cercaTecniche('cubismo', voci), []);
});

test('at most `max` results, 8 by default', () => {
  assert.equal(MAX_SUGGERIMENTI, 8);
  assert.equal(cercaTecniche('a', voci).length, 8);
  assert.equal(cercaTecniche('a', voci, 3).length, 3);
  assert.equal(cercaTecniche('a', voci, 100).length, voci.filter((v) => normalizza(v.nome).includes('a')).length);
  assert.deepEqual(cercaTecniche('a', voci, 0), []);
});

test('the results are the list\'s own objects', () => {
  assert.equal(cercaTecniche('carboncino', voci)[0], voci.find((v) => v.id === 'carboncino'));
});

// --- Tone ------------------------------------------------------------------

test('tone filters: grigio and seppia for the easel, nothing otherwise', () => {
  assert.equal(filtroTono('grigio'), 'grayscale(1)');
  assert.equal(filtroTono('seppia'), 'sepia(1)');
  assert.equal(filtroTono(null), '');
  assert.equal(filtroTono(undefined), '');
});

// --- Validation: an invalid file fails the build -----------------------------

const valida = () => ({ tecniche: [{ id: 'a-b', nome: 'A B', aspetto: 'olio', tono: null }, { id: 'c', nome: 'C', aspetto: 'tempera', tono: 'grigio' }] });
const con = (cambia) => {
  const d = valida();
  cambia(d);
  return validateTecnicheAltre(d);
};

test('a valid file has no errors', () => {
  assert.deepEqual(validateTecnicheAltre(valida()), []);
});

test('duplicate ids, bad ids, empty names, duplicate names, unknown aspetto or tono are errors', () => {
  assert.match(con((d) => (d.tecniche[1].id = 'a-b'))[0], /duplicate id/);
  for (const id of ['A-b', 'a b', 'è', 'a_b', '', 5, null]) assert.match(con((d) => (d.tecniche[1].id = id))[0], /id must match/, String(id));
  for (const nome of ['', '   ', null, 7]) assert.match(con((d) => (d.tecniche[1].nome = nome))[0], /nome is empty/, String(nome));
  assert.match(con((d) => (d.tecniche[1].nome = ' a  b '))[0], /duplicate nome/);
  assert.match(con((d) => (d.tecniche[1].nome = 'À b'))[0], /duplicate nome/, 'accents and case do not make a name different');
  for (const aspetto of ['pastello', 'Olio', '', null, undefined]) assert.match(con((d) => (d.tecniche[1].aspetto = aspetto))[0], /aspetto/, String(aspetto));
  for (const tono of ['rosso', 'Grigio', '', undefined, 0]) assert.match(con((d) => (d.tecniche[1].tono = tono))[0], /tono/, String(tono));
});

test('an id equal to a card is an error', () => {
  for (const id of ['acquerello', 'acrilico', 'olio', 'decidi']) assert.match(con((d) => (d.tecniche[1].id = id))[0], /one of the Q4 cards/, id);
  // The page passes the configurator's own cards too.
  assert.match(validateTecnicheAltre(valida(), { riservati: ['a-b'] })[0], /one of the Q4 cards/);
});

test('a missing or empty list is an error', () => {
  assert.deepEqual(validateTecnicheAltre(null), ['"tecniche" must be an array']);
  assert.deepEqual(validateTecnicheAltre({}), ['"tecniche" must be an array']);
  assert.deepEqual(validateTecnicheAltre({ tecniche: [] }), ['"tecniche" is empty']);
  assert.match(validateTecnicheAltre({ tecniche: [null] })[0], /not an object/);
});

test('the page validates the file at build time and throws, so an invalid file fails the build', () => {
  const pagina = readFileSync(new URL('../pages/dimmi-il-tuo-quadro.astro', import.meta.url), 'utf-8');
  assert.match(pagina, /validateTecnicheAltre\(/);
  assert.match(pagina, /throw new Error\(`src\/data\/tecniche-altre\.json is invalid/);
});
