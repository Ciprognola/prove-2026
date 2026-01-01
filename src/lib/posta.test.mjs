import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TESTI } from '../worker/testi-prova.mjs';
import { CHIAVI_RISPOSTA, componiRisposta, datiPagamento } from './posta-email.mjs';
import { altrePersone, annullabile, controllaRisposta, emailSbagliata, formattaEuro, giornoItaliano, haScritto, leggiImporto, momento, momentoBreve, sceltePerOfferta, statoVoce } from './posta.mjs';

const ORA = Date.parse('2026-12-22T04:10:00Z');
const ID = '11111111-1111-4111-8111-111111111111';
const ID2 = '22222222-2222-4222-8222-222222222222';
const fra = (ore) => new Date(ORA + ore * 3_600_000).toISOString();

test('amounts: as an Italian writes them, cents only when there are some', () => {
  for (const [scritto, atteso] of [['250', 250], ['1.250', 1250], ['1.250,50', 1250.5], ['1250,5', 1250.5], ['150.5', 150.5], [' 300 € ', 300], ['0,01', 0.01]]) assert.equal(leggiImporto(scritto), atteso, scritto);
  for (const no of ['', '0', '-5', 'abc', '1.25.0', '10,555', '1e3', '999999999', null]) assert.equal(leggiImporto(no), null, String(no));
  for (const [n, atteso] of [[1250, '1.250 €'], ['150.50', '150,50 €'], [0.05, '0,05 €'], ['1000000.10', '1.000.000,10 €'], [null, null]]) assert.equal(formattaEuro(n), atteso);
});

test('moments are in Italian time, summer and winter, and the sale day too', () => {
  assert.equal(momento('2026-12-22T04:10:00Z'), 'martedì 22 dicembre alle 05:10');
  assert.equal(momento('2026-07-01T22:30:00Z'), 'giovedì 2 luglio alle 00:30');
  assert.equal(momento(null), '');
  const ora = new Date('2026-12-22T22:30:00Z');
  assert.equal(momentoBreve('2026-12-22T04:10:00Z', ora), '05:10');
  assert.equal(momentoBreve('2026-12-21T04:10:00Z', ora), '21 dic');
  assert.equal(momentoBreve(null, ora), '');
  assert.equal(giornoItaliano('2026-12-31T23:30:00Z'), '2027-01-01');
});

test("another person's offer: sold, reserved, still payable, or nothing", () => {
  const tenuta = (r, p) => ({ stato: 'accettata', riservata_fino: fra(r), pagabile_fino: fra(p), richiesta_id: ID });
  assert.equal(altrePersone([{ stato: 'pagata' }], ORA).vincolo, 'venduto');
  assert.deepEqual(altrePersone([tenuta(1, 200), { stato: 'inviata' }], ORA), { vincolo: 'riservato', fino: fra(1), richiesta: ID, inAttesa: 1 });
  assert.equal(altrePersone([tenuta(-1, 200)], ORA).vincolo, 'pagabile');
  assert.equal(altrePersone([tenuta(-300, -1)], ORA).vincolo, null);
});

test('only the possible answers are offered', () => {
  const o = (extra) => ({ stato: 'inviata', offerta_eur: '100.00', domanda: null, altre: { vincolo: null }, ...extra });
  assert.deepEqual(sceltePerOfferta(o(), ORA), ['accettata', 'controproposta', 'rifiutata']);
  assert.deepEqual(sceltePerOfferta(o({ offerta_eur: null }), ORA), ['controproposta', 'rifiutata']);
  assert.deepEqual(sceltePerOfferta(o({ altre: { vincolo: 'riservato' }, domanda: 'Quanto pesa?' }), ORA), ['rifiutata', 'chiarimento']);
  assert.deepEqual(sceltePerOfferta(o({ altre: { vincolo: 'pagabile' } }), ORA), ['accettata', 'controproposta', 'rifiutata']);
  assert.deepEqual(sceltePerOfferta(o({ stato: 'accettata', riservata_fino: fra(1), pagabile_fino: fra(200) }), ORA), ['rifiutata', 'pagata']);
  assert.deepEqual(sceltePerOfferta(o({ stato: 'accettata', riservata_fino: fra(-300), pagabile_fino: fra(-1) }), ORA), []);
  assert.deepEqual(sceltePerOfferta(o({ stato: 'pagata' }), ORA), []);
});

test('where a request stands in the inbox', () => {
  assert.equal(statoVoce({ status: 'new' }), 'nuova');
  assert.equal(statoVoce({ status: 'new', aggiornata_il: fra(0) }), 'aggiornata');
  assert.equal(statoVoce({ status: 'read' }), 'da-rispondere');
  assert.equal(statoVoce({ status: 'answered', offerte: [{ stato: 'accettata' }, { stato: 'inviata' }] }), 'da-completare');
  assert.equal(statoVoce({ status: 'answered', offerte: [{ stato: 'rifiutata', domanda: 'x', domanda_chiusa_il: null }] }), 'da-completare');
  assert.equal(statoVoce({ status: 'answered', offerte: [{ stato: 'rifiutata' }] }), 'risposta');
  assert.equal(statoVoce({ status: 'answered' }), 'risposta');
  assert.equal(statoVoce({ status: 'archived' }), 'archiviata');
});

test('an answer is checked before it leaves', () => {
  const base = { id: ID, richiesta: ID2, tipo: 'acquisto', testo: null, esiti: [] };
  const esito = (e, extra = {}) => controllaRisposta({ ...base, esiti: [{ offerta: ID, ...e }], ...extra });
  const consegna = { modo: 'spedizione', spedizione_eur: 18.5 };
  assert.equal(esito({ risposta: 'accettata' }, { consegna }).errore, null);
  assert.deepEqual(esito({ risposta: 'rifiutata', testo: '  ' }), { errore: 'testo', offerta: ID });
  assert.equal(esito({ risposta: 'rifiutata' }, { testo: 'Lo tengo io' }).errore, null);
  assert.deepEqual(esito({ risposta: 'chiarimento' }), { errore: 'testo', offerta: ID });
  for (const importo_eur of [null, 0, '100', NaN, 1e12]) assert.equal(esito({ risposta: 'controproposta', importo_eur }).errore, 'importo');
  assert.equal(esito({ risposta: 'superata' }).errore, 'risposta');
  assert.equal(esito({ risposta: 'accettata', testo: 'x'.repeat(2001) }).errore, 'lungo');
  assert.equal(controllaRisposta(base).errore, 'vuota');
  assert.equal(controllaRisposta({ ...base, testo: 'x'.repeat(4001) }).errore, 'lungo');
  assert.equal(controllaRisposta({ ...base, esiti: [{ offerta: ID, risposta: 'accettata' }, { offerta: ID, risposta: 'accettata' }] }).errore, 'risposta');
  assert.equal(controllaRisposta({ ...base, tipo: 'messaggio', testo: 'Ciao', risposta: 'accettata' }).errore, 'risposta');
  const comm = { ...base, tipo: 'commissione' };
  assert.equal(controllaRisposta({ ...comm, risposta: 'rifiutata' }).errore, 'testo');
  assert.equal(controllaRisposta({ ...comm, risposta: 'controproposta' }).errore, 'importo');
  assert.equal(controllaRisposta({ ...comm, risposta: 'accettata', consegna }).errore, null);
  // With a price goes how it is delivered, and never without one (D401).
  for (const [sbagliata, errore] of [[undefined, 'consegna'], [{ modo: 'piccione', spedizione_eur: 0 }, 'consegna'], [{ modo: 'ritiro', spedizione_eur: 5 }, 'consegna'], [{ modo: 'spedizione' }, 'costo'], [{ modo: 'spedizione', spedizione_eur: -1 }, 'costo'], [{ modo: 'spedizione', spedizione_eur: 10_000 }, 'costo']]) {
    assert.equal(esito({ risposta: 'accettata' }, { consegna: sbagliata }).errore, errore, JSON.stringify(sbagliata));
    assert.equal(controllaRisposta({ ...comm, risposta: 'accettata', consegna: sbagliata }).errore, errore);
  }
  for (const modo of ['spedizione', 'ritiro', 'mano']) assert.equal(esito({ risposta: 'accettata' }, { consegna: { modo, spedizione_eur: 0 } }).errore, null, modo);
  assert.equal(esito({ risposta: 'pagata' }, { consegna }).errore, 'risposta');
  // Her extra discount goes with a yes, in the three steps there are (D402).
  for (const sconto of [5, 10, 15]) assert.equal(esito({ risposta: 'accettata', sconto }, { consegna }).errore, null);
  for (const sconto of [0, 20, 7, '15']) assert.equal(esito({ risposta: 'accettata', sconto }, { consegna }).errore, 'risposta', String(sconto));
  assert.equal(esito({ risposta: 'controproposta', importo_eur: 90, sconto: 15 }, { consegna }).errore, 'risposta');
  for (const storto of [{ id: 'x' }, { richiesta: "1' or 1" }, { tipo: 'altro' }, { testo: 5 }, { esiti: 'x' }, { esiti: [null] }]) assert.equal(controllaRisposta({ ...base, testo: 'a', ...storto }).errore, 'risposta', JSON.stringify(storto));
});

// ---- The email ----

const LINK = 'https://sito.example/accedi/#richiesta=1';
const chi = { nome: 'Mario', numero: 'K7XQ2M', link: null, sito: 'https://sito.example' };
const riga = (extra) => ({ tipo: 'richiesta', creato_il: '2026-12-22T04:10:00Z', testo: null, esiti: null, importo_eur: null, ...extra });

test('every email string exists and no placeholder is left in any email', () => {
  for (const k of CHIAVI_RISPOSTA) assert.ok(TESTI[k], k);
  const esiti = ['accettata', 'controproposta', 'rifiutata', 'pagata', 'chiarimento'].map((risposta) => ({ offerta: ID, titolo: 'Everest', risposta, importo_eur: 100, testo: 'x' }));
  for (const r of [riga({ esiti }), riga({ tipo: 'superata', esiti }), riga({ tipo: 'messaggio', testo: 'Ciao' }), ...['accettata', 'controproposta', 'rifiutata', 'pagata'].map((tipo) => riga({ tipo, testo: 'x', importo_eur: 100 }))]) {
    for (const link of [LINK, null]) {
      const { subject, text } = componiRisposta(r, { ...chi, link, data: ORA, messaggio: 'Buongiorno', domande: { [ID]: 'Quanto pesa?' }, pagamento: datiPagamento(TESTI) }, TESTI);
      assert.doesNotMatch(subject + text, /\{\w+\}|undefined|null/);
    }
  }
});

const PAGAMENTO = datiPagamento(TESTI);

test('who has no account reads everything in one email: an outcome per painting, the 72 hours once, never the 14 days (D291)', () => {
  const { subject, text } = componiRisposta(
    riga({
      testo: 'Grazie per avermi scritto!',
      esiti: [
        { offerta: ID, titolo: 'Everest', risposta: 'accettata', importo_eur: 250, testo: 'Pesa due chili.' },
        { offerta: ID2, titolo: 'Barca', risposta: 'rifiutata', importo_eur: null, testo: 'Lo tengo io.' },
      ],
    }),
    { ...chi, domande: { [ID]: 'Quanto pesa?', [ID2]: null }, pagamento: PAGAMENTO },
    TESTI,
  );
  assert.equal(subject, 'La mia risposta alla tua richiesta');
  assert.match(text, /^Ciao Mario,\n\nGrazie per avermi scritto!\n\n.*«Everest».*250 €.*\nMi hai chiesto: "Quanto pesa\?"\nPesa due chili\.\n\n.*«Barca».*\nLo tengo io\.\n\n/);
  assert.equal(text.split('72 ore').length, 2);
  assert.match(text, /torna in vendita/);
  assert.doesNotMatch(text, /14 giorni/);
});

test('who has no account reads how to pay and how to tell her; two paintings add up (D292)', () => {
  const uno = { offerta: ID, titolo: 'Everest', risposta: 'accettata', importo_eur: 250 };
  const testo = (r) => componiRisposta(r, { ...chi, pagamento: PAGAMENTO }, TESTI).text;
  const due = testo(riga({ esiti: [uno, { offerta: ID2, titolo: 'Barca', risposta: 'controproposta', importo_eur: 100.5 }] }));
  for (const parte of [PAGAMENTO.iban, PAGAMENTO.paypal, PAGAMENTO.intestatario, '350,50 €', '«Everest», «Barca»']) assert.ok(due.includes(parte), parte);
  assert.match(testo(riga({ esiti: [uno] })), /rispondendo a questa email/);
  assert.doesNotMatch(testo(riga({ esiti: [uno] })), /In tutto/);
  for (const r of [riga({ esiti: [{ ...uno, risposta: 'rifiutata', testo: 'No' }] }), riga({ esiti: [{ ...uno, risposta: 'pagata' }] }), riga({ tipo: 'messaggio', testo: 'Ciao' })]) assert.ok(!testo(r).includes(PAGAMENTO.iban));
});

test('who has an account reads what changed and one button: no 72 hours, no bank details, not her words (D396)', () => {
  const esito = (risposta, extra) => ({ offerta: ID, titolo: 'Everest', risposta, importo_eur: 100, testo: null, ...extra });
  const casi = [
    [riga({ esiti: [esito('accettata')] }), 'La mia risposta alla tua richiesta', ['«Everest» è per te, a 100 €.'], 'breve.paga'],
    [riga({ testo: 'Un segreto', esiti: [esito('controproposta'), esito('rifiutata', { titolo: 'Barca' })] }), 'La mia risposta alla tua richiesta', ['Per «Everest» ti propongo 100 €.', 'Mi dispiace, per «Barca» devo dirti di no.', 'Ti ho lasciato anche un messaggio. [Entra sul sito per vederlo](https://sito.example/accedi/#richiesta=1)'], 'breve.paga'],
    [riga({ esiti: [esito('pagata')] }), 'Ho ricevuto il tuo pagamento', ['Ho ricevuto il pagamento: «Everest» è tuo. Grazie!'], 'breve.consegna'],
    [riga({ testo: 'Un segreto', esiti: [esito('chiarimento')] }), 'La mia risposta alla tua richiesta', ['Ho risposto alla tua domanda su «Everest».'], 'breve.leggi'],
    [riga({ tipo: 'messaggio', testo: 'Un segreto' }), 'Ti ho scritto un messaggio', ['Ti ho scritto un messaggio.'], 'breve.leggi'],
    [riga({ tipo: 'controproposta', importo_eur: 300 }), 'La mia risposta per il tuo quadro', ['Per dipingere il tuo quadro ti propongo 300 €.'], 'breve.paga_commissione'],
    [riga({ tipo: 'pagata', importo_eur: 300 }), 'Ho ricevuto il tuo pagamento', ['Ho ricevuto il pagamento per il tuo quadro. Grazie!'], 'breve.consegna'],
  ];
  for (const [r, oggetto, righe, poi] of casi) {
    const { subject, text } = componiRisposta(r, { ...chi, link: LINK, pagamento: PAGAMENTO, messaggio: 'Buongiorno', data: ORA }, TESTI);
    assert.equal(subject, oggetto);
    assert.equal(text, `Ciao Mario,\n\n${righe.join('\n')}\n\n${TESTI[`email.risposta.${poi}`].replace('{link}', LINK)}\n\nNumero d'ordine: K7XQ2M\n\nA presto, Marina\n`);
  }
});

test('how it is delivered, and what they pay in all, with the painting and the shipping (D401)', () => {
  const uno = { offerta: ID, titolo: 'Everest', risposta: 'accettata', importo_eur: 100 };
  const due = { offerta: ID2, titolo: 'Barca', risposta: 'accettata', importo_eur: 50.5 };
  for (const link of [LINK, null]) {
    const testo = (consegna, esiti = [uno]) => componiRisposta(riga({ consegna, esiti }), { ...chi, link, pagamento: PAGAMENTO }, TESTI).text;
    assert.match(testo({ modo: 'spedizione', spedizione_eur: 18.5 }), /Con la spedizione \(18,50 €\) in tutto sono 118,50 €\./);
    const insieme = testo({ modo: 'spedizione', spedizione_eur: '18.50' }, [uno, due]);
    assert.match(insieme, /in tutto sono 169 €/);
    assert.doesNotMatch(insieme, /150,50/, 'one total only');
    assert.match(testo({ modo: 'spedizione', spedizione_eur: 0 }), /La spedizione è compresa nel prezzo\./);
    assert.match(testo({ modo: 'ritiro', spedizione_eur: 0 }), /Vieni a ritirarlo da me/);
    assert.match(testo({ modo: 'mano', spedizione_eur: 0 }), /Te lo porto io/);
    assert.doesNotMatch(testo(null), /pedizione/, 'an answer from before says nothing of it');
    assert.equal(testo({ modo: 'mano', spedizione_eur: 0 }).includes('Nella causale scrivi: Ordine K7XQ2M.'), !link);
  }
  assert.match(componiRisposta(riga({ tipo: 'controproposta', importo_eur: 300, consegna: { modo: 'spedizione', spedizione_eur: 20 } }), { ...chi, link: LINK }, TESTI).text, /in tutto sono 320 €/);
});

test('a commission has the payment, not the 72 hours (D216)', () => {
  const { text } = componiRisposta(riga({ tipo: 'accettata', importo_eur: 300 }), { ...chi, pagamento: PAGAMENTO }, TESTI);
  assert.ok(text.includes(PAGAMENTO.iban));
  assert.doesNotMatch(text, /72 ore|14 giorni/);
});

test('the payment details are placeholders nobody can pay to, until the PO sets the real ones', () => {
  // Fails when the real values arrive: then delete this test (D291).
  assert.match(PAGAMENTO.iban, /^IT00/);
  assert.match(PAGAMENTO.paypal, /@example\.com$/);
});

test('a payment to check keeps the request open for Marina (D292)', () => {
  const o = { stato: 'accettata', domanda: null };
  assert.equal(statoVoce({ status: 'answered', offerte: [o] }), 'risposta');
  assert.equal(statoVoce({ status: 'answered', offerte: [{ ...o, pagamento_il: ORA }] }), 'da-completare');
  assert.equal(statoVoce({ status: 'answered', offerte: [{ ...o, stato: 'pagata', pagamento_il: ORA }] }), 'risposta');
  assert.equal(statoVoce({ status: 'answered', stato: 'accettata', pagamento_il: ORA }), 'da-completare');
});

test('an email she writes needs a subject and a text, on one line and within limits (D290)', () => {
  const con = emailSbagliata;
  assert.equal(con({ oggetto: 'Ciao', corpo: 'Ciao' }), null);
  assert.equal(con({ oggetto: ' ', corpo: 'Ciao' }), 'email_vuota');
  assert.equal(con({ oggetto: 'Ciao', corpo: '\n' }), 'email_vuota');
  assert.equal(con({ oggetto: 'a'.repeat(201), corpo: 'x' }), 'lungo');
  assert.equal(con({ oggetto: 'a', corpo: 'x'.repeat(12_001) }), 'lungo');
  for (const storta of [null, 'x', { oggetto: 'a' }, { oggetto: 'a\nBcc: x', corpo: 'x' }]) assert.equal(con(storta), 'risposta');
});

test('a missed painting is named without saying who has it; a plain reply quotes the message', () => {
  assert.match(componiRisposta(riga({ tipo: 'superata', esiti: [{ titolo: 'Everest' }, { titolo: 'Barca' }] }), chi, TESTI).text, /«Everest», «Barca»/);
  const { text } = componiRisposta(riga({ tipo: 'messaggio', testo: 'Sì!' }), { ...chi, data: '2026-12-20T10:00:00Z', messaggio: 'Prima riga\r\nseconda {nome}' }, TESTI);
  assert.match(text, /Sì!/);
  assert.ok(text.endsWith('Il tuo messaggio del 20 dicembre 2026:\n> Prima riga\n> seconda {nome}\n'));
});

test('what a visitor or Marina typed is never read as a placeholder', () => {
  const { text } = componiRisposta(riga({ esiti: [{ offerta: ID, titolo: 'A', risposta: 'chiarimento', testo: '{nome} {importo}' }] }), { ...chi, nome: '{domanda}', domande: { [ID]: '$& {domanda}' } }, TESTI);
  assert.match(text, /Ciao \{domanda\},/);
  assert.match(text, /\{nome\} \{importo\}/);
  assert.match(text, /"\$& \{domanda\}"/);
});

test('the answer to a discounted painting: taken off, already counted, or still theirs (0.9-T3)', () => {
  const sconti = { [ID]: { tipi: ['quadri'], percento: 15, prezzo_eur: 150, sconto_eur: 22.5, totale_eur: 127.5 } };
  const testo = (esito, altro = { sconti }) => componiRisposta(riga({ esiti: [{ offerta: ID, titolo: 'Everest', ...esito }] }), { ...chi, ...altro }, TESTI).text;
  const no = testo({ risposta: 'rifiutata', testo: 'Lo tengo io.' });
  assert.ok(no.indexOf('Lo tengo io.') < no.indexOf('resta tuo'), 'her reason stays next to the no');
  assert.match(testo({ risposta: 'accettata', importo_eur: 127.5 }), /a 127,50 €\.\nHo già tolto il 15% di sconto: senza costa 150 €\./);
  assert.match(testo({ risposta: 'controproposta', importo_eur: 120 }), /120 €\.\nLo sconto del 15% è già compreso\./);
  assert.match(testo({ risposta: 'rifiutata', testo: 'No' }), /sconto del 15% resta tuo/);
  // What she gave of it goes with the no; what they earned stays (D402).
  const regalato = (regalo) => ({ sconti: { [ID]: { ...sconti[ID], regalo } } });
  assert.match(testo({ risposta: 'rifiutata', testo: 'No' }, regalato(10)), /sconto del 5% resta tuo/);
  assert.doesNotMatch(testo({ risposta: 'rifiutata', testo: 'No' }, regalato(15)), /resta tuo/);
  for (const e of [{ risposta: 'pagata', importo_eur: 127.5 }, { risposta: 'chiarimento', testo: 'Sì' }]) assert.doesNotMatch(testo(e), /sconto/);
  assert.doesNotMatch(testo({ risposta: 'accettata', importo_eur: 150 }, {}), /sconto/);
});

test('who has an account is sent to their request, never to a reply by email; who has none can only reply (D377)', () => {
  const righe = [{ tipo: 'messaggio', testo: 'Ciao' }, { tipo: 'rifiutata', testo: 'No' }, { tipo: 'controproposta', importo_eur: 90 }];
  for (const riga of righe) {
    const testo = (extra) => componiRisposta(riga, { nome: 'Vera', data: '2026-12-22T10:00:00Z', ...extra }, TESTI).text;
    const con = testo({ link: 'https://sito/r' });
    assert.ok(con.includes('https://sito/r') && !/rispondi a questa email|rispondendo a questa/.test(con), con);
    assert.match(testo({ link: null }), /rispondi a questa email|rispondendo a questa/);
  }
});

test("the last word: the customer's, until she answers (D377)", () => {
  const il = (giorno, extra) => ({ creato_il: `2026-12-${giorno}T10:00:00Z`, ...extra });
  assert.equal(haScritto({}), false);
  assert.equal(haScritto({ scritti: [il(10)], inviate: [il(11, { tipo: 'superata' })] }), true);
  assert.equal(haScritto({ scritti: [il(10)], inviate: [il(11, { tipo: 'messaggio' })] }), false);
  assert.equal(haScritto({ scritti: [il(10), il(12)], inviate: [il(11, { tipo: 'messaggio' })] }), true);
});

test('"va bene, pago più avanti" alone asks nothing of her; with words it does (0.9.1-T8)', () => {
  const si = { creato_il: '2026-12-10T10:00:00Z', scelta: 'accetta', testo: null };
  assert.equal(haScritto({ scritti: [si] }), false);
  assert.equal(haScritto({ scritti: [{ ...si, testo: 'Quando?' }] }), true);
  assert.equal(haScritto({ scritti: [{ ...si, scelta: 'rinuncia' }] }), true);
});

test('a "rinuncio" that has freed the paintings asks nothing of her; words, before or after it, do (D486)', () => {
  const il = (giorno, extra) => ({ creato_il: `2026-12-${giorno}T10:00:00Z`, scelta: null, testo: null, ...extra });
  const no = il(10, { scelta: 'rinuncia' });
  const offerte = [{ stato: 'rinunciata' }, { stato: 'pagata' }];
  assert.equal(haScritto({ scritti: [no], offerte }), false);
  assert.equal(haScritto({ scritti: [no], offerte: [{ stato: 'accettata' }] }), true);
  assert.equal(haScritto({ scritti: [no, il(11, { testo: 'Scusa' })], offerte }), true);
  assert.equal(haScritto({ scritti: [il('09', { testo: 'Quando?' }), no], offerte }), true);
  assert.equal(haScritto({ scritti: [{ ...no, testo: 'Scusa' }], offerte }), true);
});

test('a payment can be taken back until something leaves (D398)', () => {
  for (const [cosa, atteso] of [[{ stato: 'pagata', passo: null }, true], [{ stato: 'pagata', passo: 'preparazione' }, true], [{ stato: 'pagata', passo: 'pittura' }, true], [{ stato: 'pagata', passo: 'spedita' }, false], [{ stato: 'accettata', passo: null }, false]]) assert.equal(annullabile(cosa), atteso);
});
