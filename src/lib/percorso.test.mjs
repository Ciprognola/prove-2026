import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { STAGE_COUNT } from './dipinto-tecniche.mjs';
import {
  FINE,
  SCELTA,
  chiamateStudio,
  creaRisposte,
  dataLunga,
  dataMinima,
  domandaDelPasso,
  domandaValida,
  faseDelPasso,
  passi,
  passoPrecedente,
  passoSuccessivo,
  progresso,
  riempi,
  risposteRipristinate,
  validateDomande,
  vistaDomanda,
} from './percorso.mjs';

const read = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf-8'));
const config = read('../data/prova/dimmi-configuratore.json');
const cfg = read('../data/dimmi-domande.json');
const copy = readFileSync(new URL('../../docs/copy-it.md', import.meta.url), 'utf-8');
const chiaviDelCopy = new Set([...copy.matchAll(/^\|\s*`([a-z0-9_.]+)`\s*\|/gim)].map((m) => m[1]));
const contesto = { tele: config.tele, tecniche: config.tecniche, haChiave: (k) => chiaviDelCopy.has(k) };
const domande = cfg.domande;
const domanda = (id) => domande.find((d) => d.id === id);

test('the shipped questions file is valid and every string key is in docs/copy-it.md', () => {
  assert.deepEqual(validateDomande(cfg, contesto), []);
});

test('steps: the choice box, nine questions, the end', () => {
  assert.deepEqual(passi(domande), [SCELTA, 'q1', 'q2', 'q3', 'q4', 'q5', 'q6', 'q7', 'q8', 'q9', FINE]);
  assert.equal(passoSuccessivo(domande, SCELTA), 'q1');
  assert.equal(passoSuccessivo(domande, 'q9'), FINE);
  assert.equal(passoSuccessivo(domande, FINE), FINE);
  assert.equal(passoPrecedente(domande, 'q1'), SCELTA);
  assert.equal(passoPrecedente(domande, FINE), 'q9');
  assert.equal(passoPrecedente(domande, SCELTA), SCELTA);
});

test('progress reads n of 9 on the questions only', () => {
  assert.equal(progresso(SCELTA), null);
  assert.equal(progresso(FINE), null);
  assert.equal(progresso('q1'), 1);
  assert.equal(progresso('q9'), 9);
});

test('stage on the easel: a further one at every step from Q2, finished at the last question, empty before Q2', () => {
  assert.equal(faseDelPasso(SCELTA), 0);
  assert.equal(faseDelPasso('q1'), 0);
  assert.deepEqual([2, 3, 4, 5, 6, 7, 8, 9].map((n) => faseDelPasso(`q${n}`)), [1, 2, 3, 5, 6, 7, 8, STAGE_COUNT]);
  assert.equal(faseDelPasso(FINE), STAGE_COUNT);
});

test('Q1 needs a shape and a size', () => {
  const r = creaRisposte();
  assert.equal(domandaValida(domanda('q1'), r), false);
  r.forma = 'tondo';
  assert.equal(domandaValida(domanda('q1'), r), false);
  r.misura = 'piccola';
  assert.equal(domandaValida(domanda('q1'), r), true);
});

test('Q2 needs a photo', () => {
  const r = creaRisposte();
  assert.equal(domandaValida(domanda('q2'), r), false);
  r.foto = true;
  assert.equal(domandaValida(domanda('q2'), r), true);
});

test('Q3, Q4 need one choice', () => {
  const r = creaRisposte();
  for (const [id, campo, valore] of [['q3', 'soggetto', 'animale'], ['q4', 'tecnica', 'olio']]) {
    assert.equal(domandaValida(domanda(id), r), false, id);
    r[campo] = valore;
    assert.equal(domandaValida(domanda(id), r), true, id);
  }
});

test('Q4 shows four cards: Acquerello, Acrilico, Olio and Decidi tu, no Tempera (D135)', () => {
  assert.deepEqual(domanda('q4').opzioni.map((o) => o.valore), ['acquerello', 'acrilico', 'olio', 'decidi']);
  assert.deepEqual(config.tecniche.map((t) => t.id), ['acquerello', 'acrilico', 'olio', 'decidi']);
  assert.ok(!chiaviDelCopy.has('dimmi.tecnica.tempera') && !chiaviDelCopy.has('dimmi.tecnica.tempera.descr'));
});

test('Q4 is valid with a card or with another painting method, and not with "altra" alone (D136)', () => {
  const r = creaRisposte();
  assert.equal(domandaValida(domanda('q4'), r), false);
  r.tecnica = 'olio';
  assert.equal(domandaValida(domanda('q4'), r), true);
  r.tecnica = 'altra';
  assert.equal(domandaValida(domanda('q4'), r), false, 'a method must be chosen');
  r.tecnicaAltra = 'carboncino';
  assert.equal(domandaValida(domanda('q4'), r), true);
  r.tecnica = null;
  assert.equal(domandaValida(domanda('q4'), r), false, 'no card and no method: Avanti stays off');
});

test('Q4 cannot offer a technique the configurator lacks, or lack one it has', () => {
  const tempera = { ...cfg, domande: domande.map((d) => (d.id === 'q4' ? { ...d, opzioni: [...d.opzioni, { valore: 'tempera', testo: 'dimmi.tecnica.acquerello', descrizione: 'dimmi.tecnica.acquerello.descr' }] } : d)) };
  assert.match(validateDomande(tempera, contesto).join(), /technique "tempera" is not in dimmi-configuratore.json/);
});

test('Q5: a gift needs no occasion, which is optional', () => {
  const r = creaRisposte();
  assert.equal(domandaValida(domanda('q5'), r), false);
  r.perChi = 'regalo';
  assert.equal(domandaValida(domanda('q5'), r), true);
  r.messaggio = 'Buon compleanno!';
  assert.equal(domandaValida(domanda('q5'), r), true);
});

test('Q7: "Una data precisa" needs a date at least 14 days away', () => {
  const oggi = new Date(2026, 9, 20); // 20 October 2026
  const r = creaRisposte();
  assert.equal(domandaValida(domanda('q7'), r, { oggi }), false);
  r.quando = 'unmese';
  assert.equal(domandaValida(domanda('q7'), r, { oggi }), true);
  r.quando = 'data';
  assert.equal(domandaValida(domanda('q7'), r, { oggi }), false);
  r.data = '2026-10-30';
  assert.equal(domandaValida(domanda('q7'), r, { oggi }), false, 'too soon');
  r.data = '2026-11-03';
  assert.equal(domandaValida(domanda('q7'), r, { oggi }), true, 'exactly 14 days');
  r.data = 'domani';
  assert.equal(domandaValida(domanda('q7'), r, { oggi }), false);
});

test('the earliest date is today plus 14 days, across month and year ends', () => {
  assert.equal(dataMinima(new Date(2026, 9, 20), 14), '2026-11-03');
  assert.equal(dataMinima(new Date(2026, 11, 25), 14), '2027-01-08');
  assert.equal(dataMinima(new Date(2028, 1, 20), 14), '2028-03-05');
});

test('Q8: a CAP and a delivery, or abroad', () => {
  const r = creaRisposte();
  assert.equal(domandaValida(domanda('q8'), r), false);
  r.cap = '06100';
  assert.equal(domandaValida(domanda('q8'), r), false, 'CAP without a choice');
  r.consegna = 'spedizione';
  assert.equal(domandaValida(domanda('q8'), r), true);
  r.cap = '0610';
  assert.equal(domandaValida(domanda('q8'), r), false, 'short CAP');
  const estero = creaRisposte();
  estero.estero = true;
  assert.equal(domandaValida(domanda('q8'), estero), false, 'abroad: where?');
  Object.assign(estero, { paese: 'FR', citta: ' ' });
  assert.equal(domandaValida(domanda('q8'), estero), false);
  estero.citta = 'Lione';
  assert.equal(domandaValida(domanda('q8'), estero), true, 'abroad: no choice of delivery');
});

test('Q9 is always valid and Q10 is optional', () => {
  const r = creaRisposte();
  assert.equal(domandaValida(domanda('q9'), r), true);
  assert.equal(domandaValida(domanda('q10'), r), true);
});

test('the answers start with every field the request will need', () => {
  assert.deepEqual(Object.keys(creaRisposte()).sort(), ['altro', 'cap', 'citta', 'comune', 'consegna', 'data', 'estero', 'forma', 'foto', 'inquadratura', 'messaggio', 'misura', 'paese', 'perChi', 'quando', 'soggetto', 'tecnica', 'tecnicaAltra']);
  assert.deepEqual(creaRisposte().inquadratura, { cx: 0.5, cy: 0.5, scala: 1 });
});

test('the question for a step is the one at that position', () => {
  assert.equal(domandaDelPasso(domande, 'q3').id, 'q3');
  assert.equal(domandaDelPasso(domande, SCELTA), null);
});

const testi = Object.fromEntries([...copy.matchAll(/^\|\s*`([a-z0-9_.]+)`\s*\|\s*(.+?)\s*\|\s*(?:draft|ok)\s*\|$/gim)].map((m) => [m[1], m[2]]));

test('reordering two options in the config reorders the page, with no code change', () => {
  const prima = vistaDomanda(domanda('q3'), { testi, config }).opzioni.map((o) => o.valore);
  assert.deepEqual(prima, ['persona', 'persone', 'animale', 'luogo', 'altro']);
  const mescolata = structuredClone(domanda('q3'));
  [mescolata.opzioni[0], mescolata.opzioni[3]] = [mescolata.opzioni[3], mescolata.opzioni[0]];
  const dopo = vistaDomanda(mescolata, { testi, config }).opzioni;
  assert.deepEqual(dopo.map((o) => o.valore), ['luogo', 'persone', 'animale', 'persona', 'altro']);
  assert.equal(dopo[0].testo, 'Un luogo o un paesaggio');
  assert.equal(validateDomande({ domande: domande.map((d) => (d.id === 'q3' ? mescolata : d)) }, contesto).length, 0);
});

test('Q1 size chips tell their cm for the shape', () => {
  const orizzontale = vistaDomanda(domanda('q1'), { testi, config, forma: 'orizzontale' }).gruppi[1].opzioni.map((o) => o.testo);
  assert.deepEqual(orizzontale, ['Piccola · 40 × 30 cm', 'Media · 70 × 50 cm', 'Grande · 100 × 80 cm']);
  const tondo = vistaDomanda(domanda('q1'), { testi, config, forma: 'tondo' }).gruppi[1].opzioni.map((o) => o.testo);
  assert.deepEqual(tondo, ['Piccola · Ø 40 cm', 'Media · Ø 60 cm', 'Grande · Ø 80 cm']);
});

test('the Q5 and Q7 follow-ups come through the view with their labels', () => {
  const q5 = vistaDomanda(domanda('q5'), { testi, config }).opzioni.find((o) => o.valore === 'regalo');
  assert.equal(q5.segue.etichetta, 'Vuoi scrivere un messaggio? (facoltativo)');
  assert.equal(q5.segue.tipo, 'testoLungo');
  assert.equal(q5.segue.max, 300);
  assert.match(q5.segue.suggerimento, /biglietto/);
  const q7 = vistaDomanda(domanda('q7'), { testi, config }).opzioni.find((o) => o.valore === 'data');
  assert.equal(q7.segue.tipo, 'data');
  assert.equal(q7.segue.minGiorni, 14);
});

test('placeholders in copy strings are filled', () => {
  assert.equal(riempi('Domanda {n} di {tot}', { n: 3, tot: 10 }), 'Domanda 3 di 10');
  assert.equal(riempi('Sei a meno di {km} km da me: posso portartelo a mano.', { km: config.consegnaManoKm }), 'Sei a meno di 30 km da me: posso portartelo a mano.');
});

test('both hand-delivery lines of Q8 read 30 km, from the configurator (D137)', () => {
  assert.equal(config.consegnaManoKm, 30);
  const testi = new Map([...copy.matchAll(/^\|\s*`([a-z0-9_.]+)`\s*\|\s*(.+?)\s*\|\s*(?:draft|ok)\s*\|/gim)].map((m) => [m[1], m[2]]));
  for (const chiave of ['dimmi.q8.mano.entro', 'dimmi.q8.mano.oltre']) {
    assert.match(riempi(testi.get(chiave), { km: config.consegnaManoKm }), /\b30 km\b/, chiave);
  }
});

// --- An invalid config is reported -----------------------------------------

const errori = (mutate) => {
  const copia = structuredClone(cfg);
  mutate(copia);
  return validateDomande(copia, contesto);
};

test('an invalid config is reported with a clear message', () => {
  assert.match(errori((c) => c.domande.pop()).join('; '), /exactly 9 questions/);
  assert.match(errori((c) => (c.domande[2].tipo = 'quiz')).join('; '), /unknown tipo "quiz"/);
  assert.match(errori((c) => (c.domande[2].titolo = 'dimmi.q3.manca')).join('; '), /"dimmi\.q3\.manca" is not in docs\/copy-it\.md/);
  assert.match(errori((c) => c.domande[2].opzioni.push({ valore: 'persona', testo: 'dimmi.q3.altro' })).join('; '), /duplicate valore "persona"/);
  assert.match(errori((c) => (c.domande[2].campo = 'sconosciuto')).join('; '), /campo "sconosciuto" must be one of/);
  assert.match(errori((c) => (c.domande[5].campo = 'perChi')).join('; '), /campo "perChi" is used twice/);
  assert.match(errori((c) => c.domande[3].opzioni.pop()).join('; '), /technique "decidi" of dimmi-configuratore\.json is missing/);
  assert.match(errori((c) => (c.domande[3].opzioni[0].valore = 'pastello')).join('; '), /technique "pastello" is not in dimmi-configuratore\.json/);
  assert.match(errori((c) => c.domande[0].forme.push({ valore: 'esagono', testo: 'dimmi.forma.tondo' })).join('; '), /esagono × piccola is not a canvas/);
  assert.match(errori((c) => ([c.domande[0], c.domande[1]] = [c.domande[1], c.domande[0]])).join('; '), /first question must be the canvas/);
  assert.match(errori((c) => (c.domande[8].max = 0)).join('; '), /max must be a positive integer/);
  assert.match(errori((c) => (c.domande[5].opzioni[3].segue.minGiorni = -1)).join('; '), /minGiorni/);
  assert.match(validateDomande({}, contesto).join('; '), /"domande" must be an array/);
});

const altre = [{ id: 'carboncino', aspetto: 'carboncino', tono: 'grigio' }];
const rispostePiene = () => ({ ...creaRisposte(), forma: 'tondo', misura: 'grande', foto: true, inquadratura: { cx: 0.4, cy: 0.6, scala: 2.5 }, tecnica: 'olio', cap: '01100', comune: 'Viterbo', consegna: 'spedizione', altro: 'Una nota' });

test('resume: the answers come back whole, framing and delivery included', () => {
  const salvate = rispostePiene();
  const r = risposteRipristinate(JSON.parse(JSON.stringify(salvate)));
  assert.deepEqual(r, salvate);
  assert.deepEqual(r.inquadratura, { cx: 0.4, cy: 0.6, scala: 2.5 });
  assert.equal(r.cap, '01100');
  assert.equal(r.consegna, 'spedizione');
});

test('resume: an old journey\'s occasione comes back as the gift message (D165)', () => {
  assert.equal(risposteRipristinate({ perChi: 'regalo', occasione: 'Compleanno' }).messaggio, 'Compleanno');
  assert.equal(risposteRipristinate({ perChi: 'regalo', occasione: 'Vecchio', messaggio: 'Nuovo' }).messaggio, 'Nuovo');
  assert.equal('occasione' in risposteRipristinate({ occasione: 'x' }), false);
});

test('resume: the photo counts as chosen, an old record with missing fields gets the empty answers, unknown keys go', () => {
  const r = risposteRipristinate({ forma: 'orizzontale', misura: 'media', strano: 1 });
  assert.equal(r.foto, true);
  assert.equal(r.cap, '');
  assert.deepEqual(r.inquadratura, creaRisposte().inquadratura);
  assert.equal('strano' in r, false);
});

test('resume: another painting method that is no longer listed is dropped, a listed one is kept', () => {
  const con = { ...rispostePiene(), tecnica: 'altra', tecnicaAltra: 'carboncino' };
  assert.equal(risposteRipristinate(con, { tecnicheAltre: altre }).tecnicaAltra, 'carboncino');
  const tolta = risposteRipristinate(con, { tecnicheAltre: [] });
  assert.equal(tolta.tecnica, null);
  assert.equal(tolta.tecnicaAltra, null);
});

test('answers → studio calls: canvas, a technique card, the framing, and the end-card stage', () => {
  const c = chiamateStudio(rispostePiene(), { tecnicheAltre: altre });
  assert.deepEqual(c.tela, { forma: 'tondo', misura: 'grande' });
  assert.deepEqual(c.tecnica, { id: 'olio', altra: null });
  assert.deepEqual(c.inquadratura, { cx: 0.4, cy: 0.6, scala: 2.5 });
  assert.equal(c.fase, faseDelPasso(FINE));
});

test('answers → studio calls: another method carries its look and tone; an unknown one is none', () => {
  const r = { ...rispostePiene(), tecnica: 'altra', tecnicaAltra: 'carboncino' };
  assert.deepEqual(chiamateStudio(r, { tecnicheAltre: altre }).tecnica, { id: 'altra', altra: { id: 'carboncino', aspetto: 'carboncino', tono: 'grigio' } });
  assert.deepEqual(chiamateStudio(r, { tecnicheAltre: [] }).tecnica, { id: null, altra: null });
  assert.deepEqual(chiamateStudio({ ...rispostePiene(), tecnica: null }).tecnica, { id: null, altra: null });
});

test('the sent date is an Italian long date', () => {
  assert.equal(dataLunga('2026-10-26T12:00:00.000Z'), '26 ottobre 2026');
  assert.equal(dataLunga('2026-03-01T12:00:00.000Z'), '1 marzo 2026');
  assert.equal(dataLunga('non è una data'), '');
  assert.equal(dataLunga(undefined), '');
});

test('where the painting will hang is on hold (D515): not asked, not kept from an older saved painting, its words still there', () => {
  assert.ok(!domande.some((d) => d.campo === 'dove'));
  assert.deepEqual(cfg.sospese.map((d) => d.campo), ['dove']);
  assert.equal('dove' in risposteRipristinate({ forma: 'tondo', dove: 'camera' }), false);
  const senzaTesto = { ...cfg, sospese: [{ ...cfg.sospese[0], titolo: 'dimmi.manca' }] };
  assert.match(validateDomande(senzaTesto, contesto).join(), /sospese\[0\].*"dimmi.manca" is not in/);
  const doppia = { ...cfg, sospese: [{ ...cfg.sospese[0], campo: 'quando' }] };
  assert.match(validateDomande(doppia, contesto).join(), /asked by another question/);
});
