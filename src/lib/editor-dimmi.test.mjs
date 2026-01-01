import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  CM_MAX,
  componiConfiguratore,
  componiTecnicheAltre,
  erroriConfiguratore,
  erroriTecnicheAltre,
  leggiNumero,
  parteConfiguratore,
  parteTecnicheAltre,
  uguali,
  validateConfiguratore,
} from './editor-dimmi.mjs';
import { parseCopy } from './copy-parse.mjs';

const read = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf-8'));
const file = read('../data/prova/dimmi-configuratore.json');
const altre = read('../data/prova/tecniche-altre.json');
const testi = parseCopy(readFileSync('docs/copy-it.md', 'utf8'));

const con = (cambia, opzioni) => {
  const c = parteConfiguratore(structuredClone(file));
  cambia(c);
  const errori = erroriConfiguratore(c, opzioni);
  for (const { errore } of errori) assert.ok(testi[`area.dimmi.errore.${errore}`], `area.dimmi.errore.${errore} is in docs/copy-it.md`);
  return errori.map((x) => `${x.campo} ${x.errore}`);
};
const conAltre = (cambia) => {
  const v = parteTecnicheAltre(structuredClone(altre));
  cambia(v);
  const errori = erroriTecnicheAltre(v);
  for (const { errore } of errori) assert.ok(testi[`area.dimmi.errore.${errore}`], `area.dimmi.errore.${errore} is in docs/copy-it.md`);
  return errori.map((x) => `${x.campo} ${x.errore}`);
};
const tela = (c, forma, misura) => c.tele.find((t) => t.forma === forma && t.misura === misura);

// Marina changes the committed files: every other test reads the frozen copies in src/data/prova/.
test('the committed files are valid', () => {
  assert.deepEqual(validateConfiguratore(read('../data/dimmi-configuratore.json')), []);
  assert.deepEqual(erroriTecnicheAltre(parteTecnicheAltre(read('../data/tecniche-altre.json'))), []);
  assert.deepEqual(validateConfiguratore(file), []);
  assert.deepEqual(con(() => {}), []);
  assert.deepEqual(conAltre(() => {}), []);
});

test('numbers are read as an Italian writes them', () => {
  for (const [testo, n] of [['250', 250], ['1.250', 1250], [' 1.250 € ', 1250], ['70 cm', 70], ['150,00', 150], ['0', 0], ['1.250.000', 1250000]]) assert.equal(leggiNumero(testo), n, testo);
  for (const testo of ['', ' ', 'abc', '-5', '12,5', '1.25', '1e3', '0x10', '12 a', '99999999999999999999', null, undefined]) assert.equal(leggiNumero(testo), null, String(testo));
});

test('a price must be a whole number of euros within reason', () => {
  for (const base of [0, -1, 1.5, null, NaN, '250', 100_001]) assert.deepEqual(con((c) => (c.tele[0].base = base)), ['tele.0.base euro'], String(base));
  for (const n of [-1, 1.5, null, '0']) {
    assert.deepEqual(con((c) => (c.tecniche[0].supplemento = n)), ['tecniche.0.supplemento euro']);
    assert.deepEqual(con((c) => (c.supplementoAltraTecnica = n)), ['altra euro']);
  }
  assert.deepEqual(con((c) => (c.minimo = null)), ['minimo euro']);
  assert.deepEqual(con((c) => (c.minimo = 0)), []);
  assert.deepEqual(con((c) => (c.minimo = 500), { massimo: 400 }), ['minimo massimo']);
});

test('a canvas fits the easel, keeps its shape, and its size says the truth', () => {
  assert.deepEqual(con((c) => (tela(c, 'orizzontale', 'grande').larghezzaCm = CM_MAX + 1)), ['tele.2.larghezzaCm cm']);
  assert.deepEqual(con((c) => (tela(c, 'orizzontale', 'piccola').altezzaCm = 5)), ['tele.0.altezzaCm cm']);
  assert.deepEqual(con((c) => (tela(c, 'orizzontale', 'piccola').altezzaCm = 40)), ['tele.0.larghezzaCm orizzontale']);
  assert.deepEqual(con((c) => (tela(c, 'verticale', 'piccola').altezzaCm = 20)), ['tele.3.altezzaCm verticale']);
  assert.deepEqual(con((c) => Object.assign(tela(c, 'tondo', 'media'), { larghezzaCm: 40, altezzaCm: 40 })), ['tele.7.larghezzaCm misura.media']);
  assert.deepEqual(con((c) => Object.assign(tela(c, 'tondo', 'media'), { larghezzaCm: 40, altezzaCm: 40, offerta: false })), [], 'one switched off does not count');
});

test('something is always left to choose', () => {
  assert.deepEqual(con((c) => c.tele.forEach((t) => (t.offerta = false))), ['tele nessuna_tela']);
  assert.deepEqual(con((c) => c.tecniche.forEach((t) => (t.offerta = t.id === 'decidi'))), ['tecniche nessuna_tecnica']);
  assert.deepEqual(con((c) => c.tele.forEach((t, i) => (t.offerta = i === 4))), []);
  assert.deepEqual(conAltre((v) => v.forEach((t) => (t.offerta = false))), [], 'the other methods can all be off');
});

test('a form that is not the page\'s is refused, never a crash', () => {
  for (const x of [null, undefined, 5, [], {}, { tele: [], tecniche: [] }, { tele: [null], tecniche: [null] }]) {
    assert.ok(erroriConfiguratore(x).some((e) => e.errore === 'dati'), JSON.stringify(x));
    assert.ok(erroriTecnicheAltre(x).length > 0);
  }
  assert.ok(con((c) => c.tele.pop()).includes(' dati'));
  assert.ok(con((c) => (c.tele[0].forma = 'quadrata')).includes(' dati'));
  assert.ok(con((c) => (c.tele[1] = { ...c.tele[0] })).includes(' dati'));
  assert.ok(con((c) => (c.tecniche[0].id = 'tempera')).includes(' dati'));
  assert.ok(con((c) => (c.tecniche.find((t) => t.id === 'decidi').supplemento = 5)).includes(' dati'));
});

test('a method needs a plain name of its own', () => {
  const nuova = (nome) => conAltre((v) => v.push({ nome, aspetto: 'olio', tono: null, offerta: true }));
  assert.deepEqual(nuova('Affresco'), []);
  assert.deepEqual(nuova("Olio sull'ardesia \"grezza\" --- ${{ x }}"), [], 'odd signs are only text');
  for (const nome of ['', '   ', undefined]) assert.deepEqual(nuova(nome), ['altre.26.nome nome_vuoto']);
  for (const nome of ['x'.repeat(61), 'a\nb', '<b>', '---', 'a\u202eb']) assert.deepEqual(nuova(nome), ['altre.26.nome nome'], JSON.stringify(nome));
  for (const nome of ['tempera', ' TÈMPERA ', 'Olio', 'decidi tu']) assert.deepEqual(nuova(nome), ['altre.26.nome nome_doppio'], nome);
  assert.deepEqual(conAltre((v) => (v[0].aspetto = 'cubismo')), [' dati']);
});

test('the new file keeps what is not hers and says what is off', () => {
  const parte = parteConfiguratore(file);
  parte.tele[0].offerta = false;
  parte.tele[1].base = 300;
  parte.tecniche[1].offerta = false;
  const nuovo = componiConfiguratore(file, parte);
  assert.equal(nuovo.versione, (file.versione ?? 0) + 1);
  for (const k of ['nota', 'valuta', 'consegnaCap', 'consegnaComuneIstat', 'consegnaManoKm', 'massimo']) assert.deepEqual(nuovo[k], file[k], k);
  assert.equal(nuovo.tele[0].offerta, false);
  assert.equal('offerta' in nuovo.tele[1], false);
  assert.equal(nuovo.tele[1].base, 300);
  assert.equal(nuovo.tecniche[1].campione, file.tecniche[1].campione);
  assert.ok(uguali(parteConfiguratore(nuovo), parte));
});

test('a method is never removed; a new one gets an id of its own at the end', () => {
  const voci = parteTecnicheAltre(altre);
  assert.equal(componiTecnicheAltre(altre, voci.slice(1)), null);
  assert.equal(componiTecnicheAltre(altre, [...voci, { ...voci[0] }]), null);
  assert.equal(componiTecnicheAltre(altre, voci.map((v, i) => (i === 0 ? { ...v, id: '../x' } : v))), null);
  const nuova = (nome) => ({ nome, aspetto: 'olio', tono: null, offerta: true });
  const nuovo = componiTecnicheAltre(altre, [nuova('Olio  su legno'), ...voci, nuova('Olio'), nuova('Altra'), nuova('Olio su légno!')]);
  assert.deepEqual(nuovo.tecniche.slice(voci.length).map((t) => [t.id, t.nome]), [['olio-su-legno', 'Olio su legno'], ['olio-2', 'Olio'], ['altra-2', 'Altra'], ['olio-su-legno-2', 'Olio su légno!']]);
  assert.deepEqual(nuovo.tecniche.slice(0, voci.length), altre.tecniche);
});

test('equality ignores the order of the keys, as jsonb does', () => {
  assert.ok(uguali({ a: 1, b: [{ c: null, d: 2 }] }, { b: [{ d: 2, c: null }], a: 1 }));
  for (const [a, b] of [[{ a: 1 }, { a: 1, b: undefined }], [[1, 2], [2, 1]], [{ a: null }, {}], [[], {}], [null, {}], [1, '1']]) assert.equal(uguali(a, b), false);
});
