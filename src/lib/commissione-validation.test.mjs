import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { creaRisposte } from './percorso.mjs';
import { validaContatto, validaRisposte } from './commissione-validation.mjs';

const leggi = (nome) => JSON.parse(readFileSync(new URL(`../data/${nome}`, import.meta.url), 'utf8'));
const domande = leggi('dimmi-domande.json');
const configuratore = leggi('prova/dimmi-configuratore.json');
const tecnicheAltre = leggi('prova/tecniche-altre.json').tecniche;
const oggi = new Date(2026, 9, 21);

const ctx = { domande, configuratore, tecnicheAltre, oggi };
const valida = (modifiche = {}) => validaRisposte({ ...rispostePiene(), ...modifiche }, ctx);

/** The shape `getRisposte()` of percorso-client.mjs returns at the end of the journey. */
function rispostePiene() {
  return {
    ...creaRisposte(),
    forma: 'orizzontale',
    misura: 'media',
    foto: true,
    soggetto: 'animale',
    tecnica: 'olio',
    perChi: 'regalo',
    messaggio: 'Buon compleanno!',
    dove: 'soggiorno',
    quando: 'data',
    data: '2026-12-01',
    cap: '01100',
    comune: 'Viterbo',
    consegna: 'mano',
    altro: 'Il gatto si chiama Briciola.',
  };
}

test('a full valid answers object passes and is cleaned', () => {
  const esito = valida();
  assert.equal(esito.ok, true);
  assert.deepEqual(esito.errori, []);
  assert.deepEqual(esito.valori, {
    forma: 'orizzontale',
    misura: 'media',
    soggetto: 'animale',
    tecnica: 'olio',
    tecnicaAltra: null,
    perChi: 'regalo',
    messaggio: 'Buon compleanno!',
    dove: 'soggiorno',
    quando: 'data',
    data: '2026-12-01',
    estero: false,
    cap: '01100',
    consegna: 'mano',
    altro: 'Il gatto si chiama Briciola.',
    inquadratura: { cx: 0.5, cy: 0.5, scala: 1 },
  });
});

test('the photo’s framing: kept as given, the centre crop when missing', () => {
  const data = { cx: 0.3125, cy: 0.7, scala: 2.5 };
  assert.deepEqual(valida({ inquadratura: data }).valori.inquadratura, data);
  assert.notEqual(valida({ inquadratura: data }).valori.inquadratura, data, 'a copy, not the object it was given');
  const senza = rispostePiene();
  delete senza.inquadratura;
  const esito = validaRisposte(senza, ctx);
  assert.equal(esito.ok, true);
  assert.deepEqual(esito.valori.inquadratura, { cx: 0.5, cy: 0.5, scala: 1 });
  // The edges of the ranges are allowed.
  for (const bordo of [{ cx: 0, cy: 1, scala: 1 }, { cx: 1, cy: 0, scala: 4 }, { cx: 0.5, cy: 0.5, scala: 0.1 }]) assert.equal(valida({ inquadratura: bordo }).ok, true);
});

test('a photo shown smaller than the canvas is a valid framing (D162), down to 0.1', () => {
  const data = { cx: 0.5, cy: 0.5, scala: 0.4 };
  assert.deepEqual(valida({ inquadratura: data }).valori.inquadratura, data);
  assert.equal(valida({ inquadratura: { cx: 0.5, cy: 0.5, scala: 0.99 } }).ok, true);
  assert.equal(valida({ inquadratura: { cx: 0.5, cy: 0.5, scala: 0.05 } }).ok, false);
  assert.equal(valida({ inquadratura: { cx: 0.5, cy: 0.5, scala: 5 } }).ok, false);
});

test('a wrong framing is reported as "inquadratura"', () => {
  const sbagliate = [
    null,
    'x',
    [],
    {},
    { cx: 0.5, cy: 0.5 },
    { cx: 1.01, cy: 0.5, scala: 1 },
    { cx: -0.01, cy: 0.5, scala: 1 },
    { cx: 0.5, cy: 2, scala: 1 },
    { cx: 0.5, cy: 0.5, scala: 0.099 },
    { cx: 0.5, cy: 0.5, scala: 0 },
    { cx: 0.5, cy: 0.5, scala: -1 },
    { cx: 0.5, cy: 0.5, scala: 4.01 },
    { cx: '0.5', cy: 0.5, scala: 1 },
    { cx: 0.5, cy: 0.5, scala: NaN },
    { cx: 0.5, cy: 0.5, scala: Infinity },
    { cx: 0.5, cy: null, scala: 1 },
    { cx: 0.5, cy: 0.5, scala: 1, extra: 1 },
  ];
  for (const inquadratura of sbagliate) {
    const esito = valida({ inquadratura });
    assert.equal(esito.ok, false, JSON.stringify(inquadratura));
    assert.deepEqual(esito.errori, ['inquadratura'], JSON.stringify(inquadratura));
  }
});

test('an empty journey fails on the first answers', () => {
  const esito = validaRisposte(creaRisposte(), ctx);
  assert.equal(esito.ok, false);
  for (const campo of ['forma', 'misura', 'soggetto', 'tecnica', 'perChi', 'dove', 'quando', 'cap', 'consegna']) {
    assert.ok(esito.errori.includes(campo), campo);
  }
});

test('anything but an object is rejected', () => {
  for (const no of [null, undefined, 'x', 7, []]) assert.deepEqual(validaRisposte(no, ctx).errori, ['risposte']);
});

test('unknown keys are dropped, and so are the photo flag and the browser’s comune', () => {
  const { valori } = valida({ prezzo: 1, stima: { totale: 1 }, entro: true, extra: 'x' });
  for (const chiave of ['prezzo', 'stima', 'entro', 'extra', 'foto', 'comune']) assert.equal(chiave in valori, false, chiave);
});

test('each choice must be one of its question’s options', () => {
  for (const [campo, valore] of [
    ['forma', 'quadrata'],
    ['misura', 'gigante'],
    ['soggetto', 'drago'],
    ['perChi', 'nemico'],
    ['dove', 'garage'],
    ['quando', 'ieri'],
    ['tecnica', 'pastello-cosmico'],
  ]) {
    const esito = valida({ [campo]: valore });
    assert.equal(esito.ok, false, campo);
    assert.ok(esito.errori.includes(campo), campo);
  }
});

test('a value that is not a string is not an option', () => {
  for (const campo of ['forma', 'soggetto', 'dove']) assert.equal(valida({ [campo]: { $ne: 1 } }).ok, false, campo);
});

test('a card technique carries no other method; "decidi" is a card', () => {
  const esito = valida({ tecnica: 'decidi', tecnicaAltra: 'gouache' });
  assert.equal(esito.ok, true);
  assert.equal(esito.valori.tecnicaAltra, null);
});

test('another method needs an id of tecniche-altre.json', () => {
  const ok = valida({ tecnica: 'altra', tecnicaAltra: 'gouache' });
  assert.equal(ok.ok, true);
  assert.equal(ok.valori.tecnica, 'altra');
  assert.equal(ok.valori.tecnicaAltra, 'gouache');
  assert.deepEqual(valida({ tecnica: 'altra', tecnicaAltra: 'olio' }).errori, ['tecnicaAltra']);
  assert.deepEqual(valida({ tecnica: 'altra', tecnicaAltra: null }).errori, ['tecnicaAltra']);
  assert.deepEqual(valida({ tecnica: 'altra', tecnicaAltra: 'Gouache' }).errori, ['tecnicaAltra']);
});

test('messaggio: at most 300 characters, and only for a gift', () => {
  assert.equal(valida({ messaggio: 'x'.repeat(300) }).ok, true);
  assert.equal(valida({ messaggio: 'x'.repeat(300) }).valori.messaggio.length, 300);
  assert.deepEqual(valida({ messaggio: 'x'.repeat(301) }).errori, ['messaggio']);
  assert.deepEqual(valida({ messaggio: 5 }).errori, ['messaggio']);
  const perMe = valida({ perChi: 'me', messaggio: 'Buon compleanno!' });
  assert.equal(perMe.ok, true);
  assert.equal(perMe.valori.messaggio, '');
});

test('messaggio is optional, trimmed, and keeps its line breaks', () => {
  const vuoto = valida({ messaggio: '' });
  assert.equal(vuoto.ok, true);
  assert.equal(vuoto.valori.messaggio, '');
  assert.equal(valida({ messaggio: '  Ciao\nMamma  ' }).valori.messaggio, 'Ciao\nMamma');
});

test('an old occasione key is dropped, not refused', () => {
  const esito = valida({ occasione: 'Compleanno' });
  assert.equal(esito.ok, true);
  assert.equal('occasione' in esito.valori, false);
});

test('altro: at most 1000 characters, optional', () => {
  assert.equal(valida({ altro: 'x'.repeat(1000) }).ok, true);
  assert.deepEqual(valida({ altro: 'x'.repeat(1001) }).errori, ['altro']);
  assert.equal(valida({ altro: '' }).ok, true);
  assert.deepEqual(valida({ altro: ['a'] }).errori, ['altro']);
});

test('a date is required with "Una data precisa" and not otherwise', () => {
  assert.deepEqual(valida({ data: '' }).errori, ['data']);
  assert.deepEqual(valida({ data: 'domani' }).errori, ['data']);
  assert.deepEqual(valida({ data: '2026-02-30' }).errori, ['data']);
  assert.deepEqual(valida({ data: 20261201 }).errori, ['data']);
  const senza = valida({ quando: 'unmese', data: '' });
  assert.equal(senza.ok, true);
  assert.equal(senza.valori.data, '');
  // A stale date left behind by another choice is not stored.
  assert.equal(valida({ quando: 'unmese', data: '2026-12-01' }).valori.data, '');
});

test('the date is at least today + 13 days (the journey asks for 14; one day of slack)', () => {
  assert.equal(valida({ data: '2026-11-03' }).ok, true); // 21 Oct + 13
  assert.deepEqual(valida({ data: '2026-11-02' }).errori, ['data']); // + 12
  assert.equal(valida({ data: '2026-11-04' }).ok, true);
});

test('the CAP is five digits unless the visitor is abroad', () => {
  for (const cap of ['0110', '011000', '0110a', '', ' 01100', null]) assert.deepEqual(valida({ cap }).errori, ['cap'], String(cap));
  const estero = valida({ estero: true, cap: 'qualsiasi', consegna: 'mano', paese: 'FR', citta: ' Lione ' });
  assert.equal(estero.ok, true);
  assert.equal(estero.valori.cap, '');
  assert.equal(estero.valori.consegna, null);
  assert.equal(estero.valori.estero, true);
  assert.deepEqual([estero.valori.paese, estero.valori.citta], ['FR', 'Lione']);
  assert.deepEqual(valida({ estero: true }).errori, ['paese'], 'abroad, the country is enough (D446)');
  assert.deepEqual(valida({ estero: true, paese: 'IT', citta: 'Roma' }).errori, ['paese']);
  assert.ok(!('paese' in valida({ paese: 'FR', citta: 'Lione' }).valori), 'in Italy the CAP says it');
});

test('the delivery must be one of the four', () => {
  for (const consegna of ['spedizione', 'ritiro', 'mano', 'mano-straordinaria']) assert.equal(valida({ consegna }).ok, true, consegna);
  assert.deepEqual(valida({ consegna: 'drone' }).errori, ['consegna']);
  assert.deepEqual(valida({ consegna: null }).errori, ['consegna']);
});

test('estero must be a boolean', () => {
  assert.deepEqual(valida({ estero: 'false' }).errori.includes('estero'), true);
});

test('the contact: name and email by the contact form’s rules', () => {
  const ok = validaContatto({ name: '  Maria Rossi ', email: ' maria@example.com ' });
  assert.deepEqual(ok, { ok: true, errori: [], valori: { name: 'Maria Rossi', email: 'maria@example.com' } });
  assert.deepEqual(validaContatto({ name: '', email: 'maria@example.com' }).errori, ['name']);
  assert.deepEqual(validaContatto({ name: 'x'.repeat(101), email: 'maria@example.com' }).errori, ['name']);
  assert.deepEqual(validaContatto({ name: 'Maria', email: 'maria' }).errori, ['email']);
  assert.deepEqual(validaContatto({ name: 'Maria', email: `${'a'.repeat(250)}@example.com` }).errori, ['email']);
  assert.deepEqual(validaContatto({}).errori, ['name', 'email']);
  assert.deepEqual(validaContatto({ name: 5, email: {} }).errori, ['name', 'email']);
});
