import { test } from 'node:test';
import assert from 'node:assert/strict';
import { campagneCon, conti, cosaFare, euroDaTesto } from './gestione.mjs';

const ORA = Date.parse('2026-12-24T10:00:00Z');
const PERIODO = { da: '2026-11-25', a: '2026-12-24' };
const link = (codice, creata_il = '2026-12-01T10:00:00Z') => ({ codice, nome: codice.toUpperCase(), pagina: 'home', canale: 'altro', a_pagamento: codice === 'pagata', creata_il });
const GESTIONE = {
  campagne: [link('a'), link('b'), link('pagata'), link('ferma', '2026-12-18T10:00:00Z'), link('ieri', '2026-12-23T10:00:00Z')],
  spese: [
    { id: 1, giorno: '2026-12-02', importo_eur: 30.1, codice: 'a', voce: null },
    { id: 2, giorno: '2026-10-02', importo_eur: 20, codice: 'b', voce: null },
    { id: 3, giorno: '2026-12-03', importo_eur: 12.2, codice: null, voce: 'Dominio' },
  ],
  vendite: [
    { giorno: '2026-12-10', importo_eur: 250, codice: 'a' },
    { giorno: '2026-12-11', importo_eur: 100, codice: null },
    { giorno: '2026-10-11', importo_eur: 80, codice: 'b' },
  ],
};
const CONTATE = [{ chiave: 'b', n: 400, richieste: 1 }, { chiave: 'a', n: 62, richieste: 4 }, { chiave: 'altrove', n: 5, richieste: 0 }, { chiave: 'pagata', n: 4, richieste: 0 }];

test('the campaign with the most requests comes first, unused links and codes made elsewhere are there too', () => {
  const r = campagneCon(GESTIONE, CONTATE, PERIODO);
  assert.deepEqual(r.map((c) => [c.nome, c.visite, c.richieste, c.ogni, c.vendite, c.ricavi, c.spesa, c.spesaManca]), [
    ['A', 62, 4, 16, 1, 250, 30.1, false],
    ['B', 400, 1, 400, 0, 0, 0, false],
    ['altrove', 5, 0, null, 0, 0, 0, false],
    ['PAGATA', 4, 0, null, 0, 0, 0, true],
    ['FERMA', 0, 0, null, 0, 0, 0, false],
    ['IERI', 0, 0, null, 0, 0, 0, false],
  ]);
});

test('money in, out and left; the sales without a campaign are said apart', () => {
  assert.deepEqual(conti(GESTIONE, PERIODO), { ricavi: 350, spese: 42.3, restano: 307.7, vendite: 2, sciolte: { n: 1, ricavi: 100 } });
});

test('what to do next is only what the numbers say', () => {
  const campagne = campagneCon(GESTIONE, CONTATE, PERIODO);
  const fare = cosaFare({ campagne, newsletter: { iscritti: 38, ultima: '2026-11-10T10:00:00Z' }, ora: ORA });
  assert.deepEqual(fare.map((f) => [f.cosa, f.campagna?.codice ?? null]), [['spesa', 'pagata'], ['fermo', 'ferma'], ['migliore', 'a'], ['newsletter', null]]);
  assert.deepEqual([fare[2].n, fare[2].tutte], [4, 5]);
  // Few numbers, a tie or a recent newsletter: nothing is said.
  const pari = campagneCon({ ...GESTIONE, campagne: [] }, [{ chiave: 'a', n: 9, richieste: 3 }, { chiave: 'b', n: 9, richieste: 3 }], PERIODO);
  assert.deepEqual(cosaFare({ campagne: pari, newsletter: { iscritti: 38, ultima: '2026-12-10T10:00:00Z' }, ora: ORA }), []);
  assert.deepEqual(cosaFare({ campagne: [], newsletter: null, ora: ORA }), [{ cosa: 'primo' }]);
});

test('visits without a request are a line only when many, and paid for', () => {
  const con = (n, importo_eur) => cosaFare({ campagne: campagneCon({ campagne: [link('g')], spese: [{ giorno: '2026-12-02', importo_eur, codice: 'g' }], vendite: [] }, [{ chiave: 'g', n, richieste: 0 }], PERIODO), newsletter: null, ora: ORA }).map((f) => f.cosa);
  assert.deepEqual([con(100, 45), con(99, 45), con(100, 0)], [['senza'], [], []]);
});

test('a cost as people type it', () => {
  assert.deepEqual(['45', '45,50', '45.5', ' 1.200 €', '1.200,50', '0', '', '-3', 'dieci', '1,234'].map(euroDaTesto), [45, 45.5, 45.5, 1200, 1200.5, 0, null, null, null, null]);
});
