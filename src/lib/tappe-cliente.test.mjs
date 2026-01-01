import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { COSE_CLIENTE, chiaveCosa, chiavePoi, percorsoCliente, toccaAlCliente } from './tappe-cliente.mjs';
import { chiaveTappa, coseDi, percorsoAcquisto, tappeDi } from './tappe.mjs';
import { METODI_PAGAMENTO } from './offerte.mjs';
import { MODI } from './spedizioni.mjs';
import { parseCopy } from './copy-parse.mjs';

const ORA = Date.parse('2026-12-23T12:00:00Z');
const DOPO = '2027-01-03T12:00:00Z';
const PRIMA = '2026-12-20T12:00:00Z';
const offerta = (extra) => ({ titolo: 'Everest', stato: 'inviata', importo_eur: 100, pagamento_il: null, pagabile_fino: null, spedizioni: null, ...extra });
const acquisto = (offerte, extra) => ({ offerte: [offerte].flat().map(offerta), indirizzi: { id: 'x' }, inviate: [], scritti: [], ...extra });
const cose = (tipo, riga) => percorsoCliente(tipo, riga, ORA).map((g) => g.cosa);
const spedizione = (stato, modo = 'spedizione') => ({ stato: 'pagata', spedizioni: { modo, stato } });

test('from the request to the delivery: the step is the one Marina sees, for a painting and for a commission', () => {
  const casi = [
    [{}, 1, 'rispondi', false],
    [{ stato: 'accettata', pagabile_fino: DOPO }, 2, 'attesa', true],
    [{ stato: 'controproposta', pagabile_fino: DOPO }, 2, 'attesa', true],
    [{ stato: 'accettata', pagabile_fino: DOPO, pagamento_il: PRIMA }, 2, 'pagamento', false],
    [{ stato: 'pagata' }, 3, 'prepara', false, 'inizia'],
    [spedizione('preparazione'), 3, 'spedisci', false],
    [spedizione('spedita'), 4, 'viaggio', false],
    [spedizione('pronta', 'ritiro'), 4, 'viaggio', true],
    [spedizione('pronta', 'mano'), 4, 'viaggio', false],
    [spedizione('consegnata'), 5, 'consegnato', false],
  ];
  // A commission has one step more, the painting itself (D512): what follows it is one later.
  const spostata = (tipo, tappa, cosa) => (tipo === 'commissione' && ['spedisci', 'viaggio', 'consegnato'].includes(cosa) ? tappa + 1 : tappa);
  for (const [extra, tappa, cosa, tocca, sua = cosa] of casi) {
    for (const [tipo, riga] of [['acquisto', acquisto(extra)], ['commissione', { ...offerta(extra), consegna: 'spedizione', indirizzi: { id: 'x' } }]]) {
      const [g, ...altri] = percorsoCliente(tipo, riga, ORA);
      assert.deepEqual([g.tappa, g.cosa, toccaAlCliente(g), altri.length], [spostata(tipo, tappa, cosa), tipo === 'commissione' ? sua : cosa, tocca, 0], `${tipo} ${JSON.stringify(extra)}`);
      assert.equal(g.tappa, percorsoAcquisto({ cose: coseDi(tipo, riga) }, ORA).gruppi[0].tappa);
    }
  }
});

test('what the customer is told differently from Marina, on the same step', () => {
  // She has written, not decided.
  assert.deepEqual(cose('acquisto', acquisto({}, { inviate: [{ tipo: 'richiesta', creato_il: PRIMA }] })), ['risposto']);
  // Paid, a request from before D400 with no address: nothing is asked of them.
  assert.deepEqual(cose('acquisto', acquisto({ stato: 'pagata' }, { indirizzi: null })), ['prepara']);
  assert.deepEqual(cose('commissione', { ...offerta({ stato: 'pagata' }), consegna: 'ritiro' }), ['inizia']);
  assert.deepEqual(cose('commissione', { ...offerta(spedizione('pittura')), consegna: 'spedizione' }), ['dipingi']);
  // Said to be paid, and her 14 days are over: she still has to look.
  const [g] = percorsoCliente('acquisto', acquisto({ stato: 'accettata', pagabile_fino: PRIMA, pagamento_il: PRIMA }), ORA);
  assert.deepEqual([g.tappa, g.cosa], [2, 'pagamento']);
  assert.ok(!('fino' in g), 'the 14 days are not told');
});

test('what they pay has the shipping in it, and the wait depends on how they paid (D401)', () => {
  const [g] = percorsoCliente('acquisto', acquisto([{ stato: 'accettata', pagabile_fino: DOPO, pagamento_il: PRIMA, pagamento_metodo: 'iban', spedizione_eur: '18.50' }, { titolo: 'B', stato: 'accettata', pagabile_fino: DOPO, pagamento_il: PRIMA, pagamento_metodo: 'iban', spedizione_eur: 0 }]), ORA);
  assert.deepEqual([g.importo, chiavePoi(g)], [218.5, 'pagamento.iban']);
  assert.equal(chiavePoi({ ...g, metodo: null }), 'pagamento');
});

test('who gives up a commission is not asked to pay, until she answers or they change their mind', () => {
  const attesa = { stato: 'accettata', importo_eur: 100 };
  const no = { scelta: 'rinuncia', creato_il: '2026-12-21T12:00:00Z' };
  const dopo = '2026-12-22T12:00:00Z';
  const con = (scritti, inviate = [{ tipo: 'richiesta', creato_il: PRIMA }]) => cose('commissione', { ...attesa, scritti, inviate });
  assert.deepEqual(con([no]), ['rinunciato']);
  assert.deepEqual(con([no, { scelta: null, creato_il: dopo }]), ['rinunciato']);
  assert.deepEqual(con([no, { scelta: 'accetta', creato_il: dopo }]), ['attesa']);
  assert.deepEqual(con([no], [{ tipo: 'messaggio', creato_il: dopo }]), ['attesa']);
});

test('a purchase given up is over at once; what was paid goes on (D486)', () => {
  const scritti = [{ scelta: 'rinuncia', creato_il: '2026-12-21T12:00:00Z' }];
  assert.deepEqual(cose('acquisto', acquisto({ stato: 'rinunciata' }, { scritti })), []);
  assert.deepEqual(cose('acquisto', acquisto([{ stato: 'rinunciata' }, { titolo: 'B', stato: 'accettata', pagabile_fino: DOPO, pagamento_il: PRIMA }], { scritti })), ['pagamento']);
});

test('paintings at different points: what waits for the customer comes first; what ended without a sale has no steps', () => {
  const riga = acquisto([{ titolo: 'A', stato: 'accettata', pagabile_fino: DOPO, pagamento_il: PRIMA }, { titolo: 'B', stato: 'accettata', pagabile_fino: DOPO }, { titolo: 'C', stato: 'rifiutata' }]);
  assert.deepEqual(percorsoCliente('acquisto', riga, ORA).map((g) => [g.cosa, g.titoli]), [['attesa', ['B']], ['pagamento', ['A']]]);
  assert.deepEqual(cose('acquisto', acquisto({ stato: 'superata' })), []);
  assert.deepEqual(cose('acquisto', { items: [] }), []);
  assert.deepEqual(cose('messaggio', { message: 'Ciao' }), []);
});

test('every step has its words, and its name is the one in Posta', () => {
  const testi = parseCopy(readFileSync('docs/copy-it.md', 'utf8'));
  for (const modo of MODI) {
    for (const t of tappeDi('commissione')) assert.equal(testi[`account.percorso.tappa.${chiaveTappa(t, modo)}`], testi[`area.posta.tappa.${chiaveTappa(t, modo)}`]);
    for (const metodo of METODI_PAGAMENTO) assert.ok(testi[`account.percorso.poi.${chiavePoi({ cosa: 'pagamento', modo, metodo })}`], metodo);
    for (const cosa of COSE_CLIENTE) for (const parte of ['adesso', 'poi']) assert.ok(testi[`account.percorso.${parte}.${chiaveCosa({ cosa, modo })}`], `${parte}.${cosa}.${modo}`);
  }
});
