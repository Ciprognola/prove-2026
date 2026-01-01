import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { parseCopy } from './copy-parse.mjs';
import { PAGINE, campagna, codiceDaNome, confronto, meseFinoA, normalizzaHost, oggiInItalia, paginaDaPercorso, periodo, periodoPrima, periodoValido, provenienza, riepilogo, tettoScala, visitaDellaPagina, vociDaCorpo, èBot } from './visite.mjs';

const sito = { quadri: { everest: {}, maiko: {} }, host: 'marinaesempio.com' };

test('every public page is counted, has a name for the gestore, and nothing else counts', () => {
  const pagine = readdirSync('src/pages').filter((f) => f.endsWith('.astro') && f !== '404.astro').map((f) => f.replace('.astro', ''));
  assert.deepEqual([...PAGINE].sort(), pagine.sort());
  const testi = parseCopy(readFileSync('docs/copy-it.md', 'utf8'));
  for (const p of PAGINE) assert.ok(testi[`area.visite.pagina.${p.replaceAll('-', '_')}`], p);
  assert.equal(paginaDaPercorso('/in-vendita/'), 'in-vendita');
  assert.equal(paginaDaPercorso('/area-artista/visite/'), null);
  assert.equal(paginaDaPercorso('/'), null);
});

test('only the host of the other site is kept, under one name', () => {
  assert.equal(provenienza('https://l.facebook.com/l.php?u=segreto', 'x.it'), 'facebook.com');
  assert.equal(provenienza('https://www.google.it/', 'x.it'), 'google.com');
  assert.equal(provenienza('android-app://com.google.android.gm/', 'x.it'), 'mail.google.com');
  assert.equal(provenienza('', 'x.it'), 'diretto');
  assert.equal(provenienza('https://x.it/home', 'x.it'), null);
  assert.equal(provenienza('http://localhost/', 'x.it'), 'altro');
  assert.equal(normalizzaHost('mail.google.com'), 'mail.google.com');
  assert.equal(normalizzaHost('m.it'), 'm.it');
  for (const no of ['<b>.it', 'a..it', '-a.it', 'x', `${'a'.repeat(120)}.it`, 7]) assert.equal(normalizzaHost(no), null, String(no));
});

test('a campaign code is short and plain', () => {
  assert.equal(campagna('?n=3&da=Volantino-Natale'), 'volantino-natale');
  for (const no of ['', '?da=', '?da=a%20b', '?da=a/b', `?da=${'a'.repeat(41)}`]) assert.equal(campagna(no), null, no);
});

test('a visit starts from outside, on another day or with another campaign', () => {
  const ora = { giorno: '2027-01-10', da: 'facebook.com', campagna: null };
  assert.deepEqual(visitaDellaPagina(null, ora), { visita: ora, nuova: true });
  const dentro = { ...ora, da: null };
  assert.deepEqual(visitaDellaPagina(ora, dentro), { visita: ora, nuova: false });
  // The same tab reloaded, or back from another site, on the same day.
  assert.equal(visitaDellaPagina(ora, { ...ora, da: 'paypal.com' }).nuova, false);
  assert.deepEqual(visitaDellaPagina(ora, { ...dentro, giorno: '2027-01-11' }), { visita: { ...ora, giorno: '2027-01-11' }, nuova: true });
  assert.equal(visitaDellaPagina(ora, { ...ora, campagna: 'natale' }).nuova, true);
  assert.equal(visitaDellaPagina({ ...ora, campagna: 'natale' }, { ...ora, campagna: 'natale' }).nuova, false);
  assert.equal(visitaDellaPagina(null, dentro).nuova, false, 'a link of this site opened in a new tab');
});

test('a message adds only what the site publishes', () => {
  assert.deepEqual(vociDaCorpo({ pagina: 'home', visita: true, da: 'facebook.com', campagna: 'natale', nome: 'Anna' }, sito), [
    { tipo: 'pagina', chiave: 'home' },
    { tipo: 'provenienza', chiave: 'facebook.com' },
    { tipo: 'campagna', chiave: 'natale' },
  ]);
  assert.deepEqual(vociDaCorpo({ pagina: 'area-artista', quadro: 'everest', da: 'x.it' }, sito), [{ tipo: 'quadro', chiave: 'everest' }]);
  assert.deepEqual(vociDaCorpo({ visita: true, da: 'www.marinaesempio.com' }, sito), [{ tipo: 'provenienza', chiave: 'altro' }]);
  assert.deepEqual(vociDaCorpo({ richiesta: true, da: 'diretto', campagna: 'natale' }, sito), [
    { tipo: 'richiesta-provenienza', chiave: 'diretto' },
    { tipo: 'richiesta-provenienza', chiave: 'da/natale' },
  ]);
  assert.deepEqual(vociDaCorpo({ richiesta: 'true', visita: 1, quadro: 'toString', campagna: {} }, sito), []);
});

test('bots say so, browsers do not', () => {
  for (const ua of ['', null, 'Mozilla/5.0 (compatible; Googlebot/2.1)', 'facebookexternalhit/1.1', 'Mozilla/5.0 HeadlessChrome/120']) assert.equal(èBot(ua), true, String(ua));
  for (const ua of ['Mozilla/5.0 (Linux; Android 13; CUBOT P80) Chrome/120 Mobile', 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) [FBAN/FBIOS]']) assert.equal(èBot(ua), false, ua);
});

test('periods', () => {
  assert.equal(oggiInItalia(Date.parse('2026-12-31T23:30:00Z')), '2027-01-01');
  assert.deepEqual(periodo('1', '2027-01-10'), { da: '2027-01-10', a: '2027-01-10' });
  assert.deepEqual(periodo('30', '2027-01-10'), { da: '2026-12-12', a: '2027-01-10' });
  assert.deepEqual(periodo('12m', '2027-12-31'), { da: '2027-01-01', a: '2027-12-31' });
  assert.deepEqual(periodo('12m', '2027-02-10'), { da: '2026-03-01', a: '2027-02-10' });
  assert.equal(periodoValido('2028-01-01', '2028-12-31'), true); // a leap year
  for (const [da, a] of [['2027-01-02', '2027-01-01'], ['2026-01-01', '2027-01-02'], ['2027-02-30', '2027-03-01'], ['', ''], [null, '2027-01-01']]) assert.equal(periodoValido(da, a), false, `${da} ${a}`);
});

test('the summary adds up, with every day and what each source brought', () => {
  const r = riepilogo(
    {
      totali: [
        { tipo: 'campagna', chiave: 'natale', n: 2 },
        { tipo: 'pagina', chiave: 'home', n: 5 },
        { tipo: 'pagina', chiave: 'in-vendita', n: 7 },
        { tipo: 'provenienza', chiave: 'diretto', n: 3 },
        { tipo: 'provenienza', chiave: 'facebook.com', n: 4 },
        { tipo: 'richiesta', chiave: 'acquisto', n: 2 },
        { tipo: 'richiesta-provenienza', chiave: 'da/natale', n: 1 },
        { tipo: 'richiesta-provenienza', chiave: 'instagram.com', n: 1 },
      ],
      giorni: [
        { giorno: '2027-01-01', tipo: 'provenienza', n: 6 },
        { giorno: '2027-01-01', tipo: 'pagina', n: 12 },
        { giorno: '2027-01-03', tipo: 'provenienza', n: 1 },
      ],
    },
    '2027-01-01',
    '2027-01-03',
  );
  assert.deepEqual([r.visite, r.guardati, r.inviate], [7, 0, 2]);
  assert.deepEqual(r.colonne, [{ quando: '2027-01-01', n: 6 }, { quando: '2027-01-02', n: 0 }, { quando: '2027-01-03', n: 1 }]);
  assert.deepEqual(r.provenienze, [
    { chiave: 'facebook.com', n: 4, richieste: 0 },
    { chiave: 'diretto', n: 3, richieste: 0 },
    { chiave: 'instagram.com', n: 0, richieste: 1 },
  ]);
  assert.deepEqual(r.campagne, [{ chiave: 'natale', n: 2, richieste: 1 }]);
  assert.deepEqual(r.pagine.map((p) => p.chiave), ['in-vendita', 'home']);
  const anno = riepilogo({ totali: [], giorni: [{ giorno: '2026-05-09', tipo: 'provenienza', n: 2 }] }, '2026-02-01', '2027-01-10');
  assert.equal(anno.perMese, true);
  assert.equal(anno.colonne.length, 12);
  assert.deepEqual(anno.colonne[3], { quando: '2026-05', n: 2 });
});

test('sites counted under an old name join the new one', () => {
  const r = riepilogo({ totali: [{ tipo: 'provenienza', chiave: 'com.facebook.katana', n: 2 }, { tipo: 'provenienza', chiave: 'facebook.com', n: 3 }, { tipo: 'provenienza', chiave: 'diretto', n: 1 }], giorni: [] }, '2027-01-01', '2027-01-01');
  assert.deepEqual(r.provenienze.map((p) => [p.chiave, p.n]), [['facebook.com', 5], ['diretto', 1]]);
  assert.equal(normalizzaHost('www.pinterest.co.uk'), 'pinterest.com');
});

test('a period is compared with as many days before it, and percentages wait for enough visits', () => {
  assert.deepEqual(periodoPrima('2027-01-10', '2027-01-16'), { da: '2027-01-03', a: '2027-01-09' });
  assert.deepEqual(periodoPrima('2027-01-10', '2027-01-10'), { da: '2027-01-09', a: '2027-01-09' });
  assert.deepEqual(meseFinoA('2027-01-31'), { da: '2027-01-01', a: '2027-01-31' });
  assert.deepEqual(confronto(12, 10), { verso: 'su', differenza: 2, percento: null });
  assert.deepEqual(confronto(75, 100), { verso: 'giu', differenza: 25, percento: 25 });
  assert.deepEqual(confronto(30, 30), { verso: 'pari', differenza: 0, percento: null });
});

test('a campaign name becomes a code the site counts', () => {
  assert.equal(codiceDaNome('  Volantino di Natale: Città! '), 'volantino-di-natale-citta');
  assert.equal(campagna(`?da=${codiceDaNome('È'.repeat(60))}`), 'e'.repeat(40));
  for (const no of ['', ' - ', '!!']) assert.equal(codiceDaNome(no), null);
});

test('the scale ends on a round number', () => {
  assert.deepEqual([0, 3, 5, 11, 22, 41, 60, 61, 950, 1000].map(tettoScala), [4, 4, 6, 20, 30, 50, 60, 80, 1000, 1000]);
});
