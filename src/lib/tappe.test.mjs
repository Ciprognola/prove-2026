import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PROSSIMI, TAPPE, acquistiInOrdine, chiaveProssimo, chiaveTappa, percorsoAcquisto, tappaDi, tappeDi } from './tappe.mjs';
import { MODI } from './spedizioni.mjs';
import { parseCopy } from './copy-parse.mjs';

const ORA = Date.parse('2026-12-23T12:00:00Z');
const DOPO = '2027-01-03T12:00:00Z';
const PRIMA = '2026-12-20T12:00:00Z';
const quadro = (extra) => ({ titolo: 'Everest', stato: 'inviata', importo_eur: 100, pagamento_il: null, pagabile_fino: null, modo: 'spedizione', passo: null, ...extra });

test('every state of a painting has its step, and who moves next', () => {
  const casi = [
    [{}, 1, 'rispondi', 'te'],
    [{ stato: 'accettata', pagabile_fino: DOPO }, 2, 'attesa', 'cliente'],
    [{ stato: 'controproposta', pagabile_fino: DOPO }, 2, 'attesa', 'cliente'],
    [{ stato: 'accettata', pagabile_fino: DOPO, pagamento_il: PRIMA }, 2, 'pagamento', 'te'],
    [{ stato: 'accettata', pagabile_fino: PRIMA }, null, 'scaduta', null],
    [{ stato: 'accettata', pagabile_fino: PRIMA, pagamento_il: PRIMA }, 2, 'scaduta_pagata', 'te'],
    [{ stato: 'pagata', pagabile_fino: PRIMA }, 3, 'prepara', 'te'],
    [{ stato: 'pagata', passo: 'preparazione' }, 3, 'spedisci', 'te'],
    [{ stato: 'pagata', passo: 'spedita' }, 4, 'viaggio', 'cliente'],
    [{ stato: 'pagata', passo: 'pronta', modo: 'ritiro' }, 4, 'viaggio', 'cliente'],
    [{ stato: 'pagata', passo: 'consegnata' }, TAPPE.length, 'consegnato', null],
    [{ stato: 'rifiutata' }, null, 'rifiutata', null],
    [{ stato: 'superata' }, null, 'superata', null],
    [{ stato: 'rinunciata' }, null, 'rinunciata', null],
  ];
  for (const [extra, tappa, cosa, chi] of casi) {
    assert.deepEqual(tappaDi(quadro(extra), ORA), { tappa, cosa }, JSON.stringify(extra));
    assert.equal(PROSSIMI[cosa], chi);
  }
  // A commission has no 14 days, so it never runs out.
  assert.equal(tappaDi({ titolo: null, stato: 'accettata', modo: 'mano', passo: null }, ORA).cosa, 'attesa');
});

test('a commission is painted between the payment and the delivery (D512)', () => {
  const su = tappeDi('commissione');
  const casi = [
    [null, 'dipinto', 'inizia', 'te'],
    ['pittura', 'dipinto', 'dipingi', 'te'],
    ['preparazione', 'spedizione', 'spedisci', 'te'],
    ['spedita', 'consegna', 'viaggio', 'cliente'],
    ['consegnata', undefined, 'consegnato', null],
  ];
  for (const [passo, nome, cosa, chi] of casi) {
    const t = tappaDi(quadro({ stato: 'pagata', passo, daDipingere: true }), ORA);
    assert.deepEqual([su[t.tappa], t.cosa, PROSSIMI[t.cosa]], [nome, cosa, chi]);
  }
  assert.equal(tappaDi(quadro({ stato: 'pagata', passo: 'consegnata', daDipingere: true }), ORA).tappa, su.length);
  assert.ok(!tappeDi('acquisto').includes('dipinto'));
});

test('paintings at different points: one journey each, and the most urgent thing to do', () => {
  const p = percorsoAcquisto({ cose: [quadro({ titolo: 'A', stato: 'pagata', passo: 'spedita' }), quadro({ titolo: 'B', stato: 'accettata', pagabile_fino: DOPO, pagamento_il: PRIMA }), quadro({ titolo: 'C', stato: 'accettata', pagabile_fino: DOPO, pagamento_il: PRIMA }), quadro({ titolo: 'D', stato: 'rifiutata' })] }, ORA);
  assert.deepEqual(p.gruppi.map((g) => [g.cosa, g.titoli, g.importo]), [['pagamento', ['B', 'C'], 200], ['viaggio', ['A'], 100]]);
  assert.deepEqual(p.chiusi, [{ titolo: 'D', cosa: 'rifiutata' }]);
  assert.deepEqual([p.prossimo.cosa, p.sezione], ['pagamento', 'te']);
});

test('given up: nothing to do, unless something else of the order goes on (D486)', () => {
  const via = quadro({ titolo: 'B', stato: 'rinunciata' });
  assert.deepEqual([percorsoAcquisto({ cose: [via] }, ORA)].map((p) => [p.prossimo.cosa, p.prossimo.chi, p.sezione]), [['rinunciata', null, 'conclusi']]);
  assert.equal(percorsoAcquisto({ cose: [via, quadro({ stato: 'accettata', pagabile_fino: DOPO, pagamento_il: PRIMA })] }, ORA).prossimo.cosa, 'pagamento');
});

test('a message, a question or a stuck email brings back even what was over; a payment still comes first', () => {
  const finita = [quadro({ stato: 'pagata', passo: 'consegnata' })];
  assert.equal(percorsoAcquisto({ cose: finita }, ORA).sezione, 'conclusi');
  assert.equal(percorsoAcquisto({ cose: finita, scritto: true }, ORA).prossimo.cosa, 'scritto');
  assert.equal(percorsoAcquisto({ cose: finita, emailFerma: true }, ORA).prossimo.cosa, 'email_ferma');
  assert.equal(percorsoAcquisto({ cose: [quadro({ stato: 'accettata', pagabile_fino: DOPO, domanda: true })] }, ORA).prossimo.cosa, 'domanda');
  assert.equal(percorsoAcquisto({ cose: [quadro({ stato: 'accettata', pagabile_fino: DOPO, pagamento_il: PRIMA })], scritto: true, emailFerma: true }, ORA).prossimo.cosa, 'pagamento');
  assert.equal(percorsoAcquisto({ cose: [quadro({ stato: 'accettata', pagabile_fino: DOPO })] }, ORA).prossimo.fino, DOPO);
});

test('the list: payments first, then the newest; messages stay out, what is filed away undelivered comes in once', () => {
  const voce = (id, data, cosa, extra) => ({ tipo: 'acquisto', id, nome: id, data, cose: [quadro(cosa)], ...extra });
  const consegna = (id) => ({ tipo: 'commissione', id, nome: id, dal: PRIMA, indirizzo: true, cose: [{ titolo: 'olio', modo: 'spedizione', stato: null }] });
  const { te, cliente, conclusi } = acquistiInOrdine({
    voci: [voce('nuova', '2026-12-23T10:00:00Z', {}), voce('pagata', '2026-12-01T10:00:00Z', { stato: 'accettata', pagabile_fino: DOPO, pagamento_il: PRIMA }), voce('attesa', PRIMA, { stato: 'accettata', pagabile_fino: DOPO }), voce('no', PRIMA, { stato: 'rifiutata' }), { tipo: 'messaggio', id: 'm', data: PRIMA }],
    consegne: [consegna('archiviata'), consegna('attesa')],
  }, ORA);
  assert.deepEqual(te.map((v) => v.id), ['pagata', 'nuova', 'archiviata']);
  assert.equal(te[2].percorso.prossimo.cosa, 'inizia', 'a commission filed away is still to be painted');
  assert.deepEqual([cliente.map((v) => v.id), conclusi.map((v) => v.id)], [['attesa'], ['no']]);
});

test('every step and every next thing has its words', () => {
  const testi = parseCopy(readFileSync('docs/copy-it.md', 'utf8'));
  for (const modo of MODI) {
    for (const t of tappeDi('commissione')) assert.ok(testi[`area.posta.tappa.${chiaveTappa(t, modo)}`], t);
    for (const [cosa, chi] of Object.entries(PROSSIMI)) {
      const chiave = `area.posta.prossimo.${chiaveProssimo({ cosa, modo })}`;
      assert.ok(testi[chiave], chiave);
      if (chi) assert.ok(testi[`${chiave}.azione`], `${chiave}.azione`);
    }
  }
});
