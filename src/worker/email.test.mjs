import { test } from 'node:test';
import assert from 'node:assert/strict';
import configuratore from '../data/prova/dimmi-configuratore.json' with { type: 'json' };
import domande from '../data/dimmi-domande.json' with { type: 'json' };
import tecniche from '../data/prova/tecniche-altre.json' with { type: 'json' };
import { dettaglioPrezzo } from '../lib/prezzo.mjs';
import { CHIAVI_EMAIL, componiCommissione, componiContatto,
  linkPosta, componiRichiesta, firmaFoto, inviaEmail, nomePerOggetto, spedisciAllArtista } from './email.mjs';
import { TESTI } from './testi-prova.mjs';

const ctx = { testi: TESTI, domande, tecnicheAltre: tecniche.tecniche };

const RISPOSTE = {
  forma: 'orizzontale',
  misura: 'media',
  soggetto: 'animale',
  tecnica: 'olio',
  tecnicaAltra: null,
  perChi: 'regalo',
  messaggio: 'Auguri, Anna!\nTi voglio bene.',
  dove: 'soggiorno',
  quando: 'data',
  data: '2026-12-20',
  cap: '01100',
  consegna: 'mano',
  estero: false,
  altro: 'Il gatto si chiama Briciola.',
};

function commissione(over = {}, rispostaOver = {}) {
  const risposte = { ...RISPOSTE, ...rispostaOver };
  const altra = risposte.tecnica === 'altra';
  const stima = dettaglioPrezzo(configuratore, {
    forma: risposte.forma,
    misura: risposte.misura,
    tecnica: altra ? null : risposte.tecnica,
    tecnicaAltra: altra ? risposte.tecnicaAltra : null,
  });
  return {
    contatto: { name: 'Maria Rossi', email: 'maria@example.com' },
    risposte,
    stima,
    comune: 'Viterbo',
    entro: true,
    consegna: risposte.estero ? 'estero' : risposte.consegna,
    cap: risposte.estero ? null : risposte.cap,
    fotoUrl: 'https://x.supabase.co/storage/v1/object/sign/foto-commissioni/a.jpg?token=T',
    provvisorio: true,
    ...over,
  };
}

test('every email key the code uses exists in docs/copy-it.md', () => {
  for (const k of CHIAVI_EMAIL) assert.ok(TESTI[k], k);
});

test('the contact email: labelled lines, message, reply hint, signature', () => {
  const { subject, text } = componiContatto({ name: 'Mario', email: 'mario@example.com', message: 'Ciao!\nUn ritratto?', page: '/contatti' }, TESTI, linkPosta('https://sito.example', 'messaggio', 'm1'));
  assert.equal(subject, 'Nuovo messaggio da Mario');
  assert.equal(
    text,
    'Hai ricevuto un nuovo messaggio dal sito.\n\nNome: Mario\nEmail: mario@example.com\nPagina: /contatti\n\nMessaggio:\nCiao!\nUn ritratto?\n\nRispondi dalla tua area del sito e non da questa email, così tutto resta nella richiesta. Quella di Mario è qui: https://sito.example/area-artista/posta/#messaggio/m1\n\nCasa di Marina\n',
  );
  assert.ok(!componiContatto({ name: 'M', email: 'm@e.it', message: 'x', page: null }, TESTI).text.includes('Pagina'));
});

test('the subject name loses line breaks, is trimmed and cut at 60 characters', () => {
  assert.equal(nomePerOggetto('  Mario\r\nBcc: x@y.it  '), 'Mario Bcc: x@y.it');
  assert.equal(nomePerOggetto('a'.repeat(80)).length, 60);
  const { subject } = componiContatto({ name: 'Mario\nBcc: evil@x.it', email: 'm@e.it', message: 'x', page: null }, TESTI);
  assert.ok(!/[\r\n]/.test(subject));
});

test('the purchase email: one line per painting, a priceless one on request, the total', () => {
  const items = [
    { slug: 'everest', numero: 3, titolo: 'Everest', prezzo_eur: 150 },
    { slug: 'senza', numero: 20, titolo: 'Senza prezzo', prezzo_eur: null },
  ];
  const { subject, text } = componiRichiesta({ name: 'Mario', email: 'm@e.it', message: 'Questi due.', page: '/in-vendita' }, items, null, TESTI);
  assert.equal(subject, "Richiesta d'acquisto da Mario");
  assert.match(text, /Quadri:\nn\. 3 · Everest · 150 €\nn\. 20 · Senza prezzo · prezzo su richiesta\n/);
  assert.ok(!text.includes('Totale'));
  const priced = componiRichiesta({ name: 'Mario', email: 'm@e.it', message: '', page: null }, [items[0]], 1250.5, TESTI).text;
  assert.match(priced, /Totale: 1\.251 €/);
});

test('the commission email with a card technique', () => {
  const { subject, text } = componiCommissione(commissione(), ctx);
  assert.equal(subject, 'Nuova richiesta di un quadro da Maria Rossi');
  assert.match(text, /Che tela immagini\?: Orizzontale, Media\n/);
  assert.match(text, /Quale tecnica preferisci\?: Olio\n/);
  assert.match(text, /È un regalo\n/);
  assert.match(text, /Messaggio per il biglietto:\nAuguri, Anna!\nTi voglio bene\.\n/);
  assert.ok(text.indexOf('Messaggio per il biglietto') > text.indexOf('Una data precisa'));
  assert.match(text, /Una data precisa \(2026-12-20\)\n/);
  assert.match(text, /Totale: 310 €\nI prezzi del sito sono ancora provvisori\./);
  assert.match(text, /Consegna: Consegna a mano\nCAP 01100 · Viterbo\nDentro la zona di consegna a mano\./);
  assert.match(text, /Foto di riferimento: https:\/\/x\.supabase\.co\/.*\nAnteprima approvata dal cliente: L'anteprima non è arrivata con questa richiesta\.\nI link restano validi 30 giorni\./);
  assert.ok(text.endsWith('Casa di Marina\n'));
});

test('the commission email with the preview stored: both links, the note once after them (D164)', () => {
  const url = 'https://x.supabase.co/storage/v1/object/sign/foto-commissioni/a-anteprima.jpg?token=U';
  const { text } = componiCommissione(commissione({ anteprima: { salvata: true, url } }), ctx);
  const blocco = text.slice(text.indexOf('Foto di riferimento'), text.indexOf('Rispondi dalla'));
  assert.equal(
    blocco,
    `Foto di riferimento: https://x.supabase.co/storage/v1/object/sign/foto-commissioni/a.jpg?token=T\nAnteprima approvata dal cliente: ${url}\nI link restano validi 30 giorni.\n\n`,
  );
});

test('the commission email with a stored preview whose link failed (D164)', () => {
  const { text } = componiCommissione(commissione({ anteprima: { salvata: true, url: null } }), ctx);
  assert.match(text, /Anteprima approvata dal cliente: L'anteprima è salvata con la richiesta, ma il link non è stato creato\.\nI link restano validi 30 giorni\./);
});

test('the commission email with another painting method names it', () => {
  const { text } = componiCommissione(commissione({}, { tecnica: 'altra', tecnicaAltra: 'seppia' }), ctx);
  assert.match(text, /Quale tecnica preferisci\?: Seppia\n/);
  assert.match(text, /\nSeppia: \d+ €\n/);
});

test('the commission email for a visitor abroad, with no photo link and final prices', () => {
  const { text } = componiCommissione(
    commissione({ entro: null, fotoUrl: null, provvisorio: false, comune: null }, { estero: true, cap: '', consegna: null }),
    ctx,
  );
  assert.match(text, /Consegna: Vivo fuori dall'Italia\nZona di consegna non verificata\./);
  assert.match(text, /Foto di riferimento: La foto è salvata con la richiesta, ma il link non è stato creato\./);
  assert.match(text, /Anteprima approvata dal cliente: L'anteprima non è arrivata con questa richiesta\./);
  assert.ok(!text.includes('provvisori'));
  assert.ok(!text.includes('30 giorni'));
});

test('an answer without a label prints its raw value', () => {
  const { text } = componiCommissione(commissione({}, { dove: 'cantina' }), ctx);
  assert.match(text, /Dove lo appenderai\?: cantina\n/);
});

test('inviaEmail posts the Resend request and is true on a 2xx', async () => {
  let seen;
  const ok = await inviaEmail(
    { apiKey: 're_k', to: 'info@marinaesempio.com', replyTo: 'm@e.it', subject: 'S', text: 'T' },
    { fetchImpl: async (url, options) => ((seen = { url, options }), new Response('{}', { status: 200 })) },
  );
  assert.equal(ok, true);
  assert.equal(seen.url, 'https://api.resend.com/emails');
  assert.equal(seen.options.method, 'POST');
  assert.equal(seen.options.headers.Authorization, 'Bearer re_k');
  assert.equal(seen.options.headers['Content-Type'], 'application/json');
  assert.deepEqual(JSON.parse(seen.options.body), {
    from: 'Casa di Marina <avvisi@posta.marinaesempio.com>',
    to: ['info@marinaesempio.com'],
    reply_to: 'm@e.it',
    subject: 'S',
    text: 'T',
  });
  assert.ok(seen.options.signal instanceof AbortSignal);
});

test('inviaEmail is false on a 4xx; a throw is the caller’s to catch', async () => {
  const args = { apiKey: 'k', to: 'a@b.it', replyTo: 'c@d.it', subject: 'S', text: 'T' };
  assert.equal(await inviaEmail(args, { fetchImpl: async () => new Response('{}', { status: 422 }) }), false);
  await assert.rejects(
    inviaEmail(args, {
      fetchImpl: async () => {
        throw new Error('down');
      },
    }),
  );
});

test('firmaFoto posts the signing request and builds the absolute URL', async () => {
  let seen;
  const url = await firmaFoto(
    { projectUrl: 'https://p.supabase.co', secret: 'sb_secret', path: '2026-10/a.jpg' },
    {
      fetchImpl: async (u, o) => (
        (seen = { u, o }), new Response(JSON.stringify({ signedURL: '/object/sign/foto-commissioni/2026-10/a.jpg?token=T' }), { status: 200 })
      ),
    },
  );
  assert.equal(seen.u, 'https://p.supabase.co/storage/v1/object/sign/foto-commissioni/2026-10/a.jpg');
  assert.equal(seen.o.method, 'POST');
  assert.equal(seen.o.headers.apikey, 'sb_secret');
  assert.deepEqual(JSON.parse(seen.o.body), { expiresIn: 2592000 });
  assert.equal(url, 'https://p.supabase.co/storage/v1/object/sign/foto-commissioni/2026-10/a.jpg?token=T');
});

test('firmaFoto is null on a failure, a throw or a malformed answer', async () => {
  const args = { projectUrl: 'https://p.supabase.co', secret: 's', path: 'a.jpg' };
  assert.equal(await firmaFoto(args, { fetchImpl: async () => new Response('{}', { status: 400 }) }), null);
  assert.equal(await firmaFoto(args, { fetchImpl: async () => new Response('{}', { status: 200 }) }), null);
  assert.equal(
    await firmaFoto(args, {
      fetchImpl: async () => {
        throw new Error('down');
      },
    }),
    null,
  );
});

test('spedisciAllArtista logs one fixed line when unconfigured or failing, nothing personal', async () => {
  const lines = [];
  const orig = console.error;
  console.error = (...a) => lines.push(a.join(' '));
  try {
    const build = () => ({ subject: 'Mario', text: 'mario@example.com', replyTo: 'mario@example.com' });
    const env = { RESEND_API_KEY: 'k', EMAIL_ARTISTA: 'a@b.it' };
    await spedisciAllArtista({}, build, { fetchImpl: async () => assert.fail('no call') });
    await spedisciAllArtista(env, build, { fetchImpl: async () => new Response('{}', { status: 500 }) });
    await spedisciAllArtista(env, build, {
      fetchImpl: async () => {
        throw new Error('mario@example.com');
      },
    });
  } finally {
    console.error = orig;
  }
  assert.deepEqual(lines, ['email non configurata', 'email non inviata (500)', 'email non inviata (errore)']);
});

test('the commission email says when the visitor saw another price or size (0.7-T5, D272)', () => {
  const stima = dettaglioPrezzo(configuratore, { forma: 'orizzontale', misura: 'media', tecnica: 'olio' });
  const testo = (extra) => componiCommissione({ contatto: { name: 'Maria', email: 'maria@example.com' }, risposte: RISPOSTE, stima: { ...stima, ...extra }, entro: null, consegna: 'ritiro', cap: '01100', fotoUrl: null }, ctx).text;
  assert.match(testo({ vista: { larghezzaCm: 60, altezzaCm: 40, totale: 1200 } }), /ha visto 60×40 cm e 1\.200 €/);
  assert.doesNotMatch(testo({}), /ha visto/);
});
