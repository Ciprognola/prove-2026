import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { aspettano, daFare, passi, piuAmati, statoVendite } from './inizio.mjs';
import { parseCopy } from './copy-parse.mjs';

const voce = (id, altro) => ({ tipo: 'acquisto', id, nome: `N${id}`, sintesi: 'Hana', posta: 'risposta', domande: 0, pagamento: false, emailFerma: false, ...altro });
const consegna = (id, ...stati) => ({ tipo: 'acquisto', id, nome: `N${id}`, cose: stati.map((stato, i) => ({ titolo: `Q${i}`, modo: 'spedizione', stato })) });

test('each request is under what it waits for; answered and travelling ones are not', () => {
  const r = daFare({
    voci: [voce('a'), voce('b', { posta: 'da-rispondere' }), voce('c', { posta: 'nuova' }), voce('d', { posta: 'da-completare', domande: 1, pagamento: true }), voce('e', { posta: 'da-completare', pagamento: true }), voce('f', { emailFerma: true }), voce('g', { posta: 'da-completare' })],
    consegne: [consegna('h', 'spedita', null), consegna('i', 'spedita'), consegna('l', 'pronta')],
  });
  assert.deepEqual(r.rispondi.map((v) => [v.id, v.perche]), [['b', 'rispondi'], ['c', 'acquisto'], ['d', 'domanda'], ['f', 'email_ferma'], ['g', 'completa']]);
  assert.deepEqual(r.pagamenti.map((v) => v.id), ['d', 'e']);
  assert.deepEqual(r.consegne.map((v) => [v.id, v.sintesi]), [['h', 'Q1']]);
  assert.equal(r.inViaggio, 3);
});

test('a commission is painted before it is delivered: to begin, then under way, last of all (D512)', () => {
  const quadro = (id, stato) => ({ ...consegna(id, stato), tipo: 'commissione' });
  const gruppi = daFare({ voci: [], consegne: [quadro('a', 'pittura'), quadro('b', null), quadro('c', 'preparazione'), quadro('d', 'spedita'), consegna('e', null)] });
  assert.deepEqual(passi(gruppi).map((p) => [p.gruppo, p.id, p.sintesi]), [['consegne', 'c', 'Q0'], ['consegne', 'e', 'Q0'], ['inizia', 'b', 'Q0'], ['dipingi', 'a', 'Q0']]);
  assert.equal(gruppi.inViaggio, 1);
});

test('every reason has its words', () => {
  const testi = parseCopy(readFileSync('docs/copy-it.md', 'utf8'));
  for (const g of ['rispondi', 'pagamenti', 'consegne', 'inizia', 'dipingi']) for (const k of [g, `${g}.premi`]) assert.ok(testi[`area.inizio.passo.${k}`], k);
  for (const p of ['email_ferma', 'domanda', 'acquisto', 'commissione', 'messaggio', 'rispondi', 'completa']) assert.ok(testi[`area.inizio.perche.${p}`], p);
});

test('what an offer holds now corrects only what is published as available', () => {
  assert.deepEqual(statoVendite({ a: 'disponibile', b: 'disponibile', c: 'venduto', d: 'riservato' }, { b: 'riservato', c: 'riservato', altro: 'venduto' }), { disponibile: 1, riservato: 2, venduto: 1 });
});

test('the most loved paintings, without those nobody chose', () => {
  assert.deepEqual(piuAmati({ a: 1, b: 5, c: 0, d: 1 }, 2), [{ slug: 'b', n: 5 }, { slug: 'a', n: 1 }]);
});

test('who waits for a word comes before payments and deliveries, and a person in two groups counts once', () => {
  const gruppi = daFare({ voci: [voce('a', { pagamento: true }), voce('b', { posta: 'nuova', pagamento: true })], consegne: [consegna('c', null)] });
  assert.deepEqual(passi(gruppi).map((p) => [p.gruppo, p.id]), [['rispondi', 'b'], ['pagamenti', 'a'], ['pagamenti', 'b'], ['consegne', 'c']]);
  assert.equal(aspettano(gruppi), 3);
});
