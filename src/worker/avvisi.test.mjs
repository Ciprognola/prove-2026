import { test } from 'node:test';
import assert from 'node:assert/strict';
import { handleApiRequest } from './contact-handler.mjs';
import { CHIAVI_AVVISO, componiAvviso, raggruppa } from './avvisi.mjs';
import { createMemoryRateLimiter } from './api-common.mjs';
import { chiaviProva } from './account-prova.mjs';
import { ENV_EMAIL, TESTI, conEmail, makeWaitUntil } from './testi-prova.mjs';

const ORIGIN = 'https://preview.example.workers.dev';
const ENV = { TARGET: 'dev', IS_COMING_SOON: false, PRINCIPALE: true, SUPABASE_SECRET_KEY_DEV: 'segreto', ...ENV_EMAIL };
const CATALOGO = { maiko: { numero: 1, titolo: 'Maiko', prezzo_eur: 200 }, parigi: { numero: 2, titolo: 'Parigi', prezzo_eur: 100 } };
const { jwks, token } = await chiaviProva();
const riga = (id, tipo, quadro, email, nome = null) => ({ id, tipo, quadro, titolo: CATALOGO[quadro].titolo, email, nome });

function prova({ dovuti = [], esito = 'ok', erroreDb = null, resendStatus = 200, rateLimiter = createMemoryRateLimiter({ max: 100 }) } = {}) {
  const calls = [];
  const layer = conEmail(
    async (url, options = {}) => {
      const nome = String(url).split('/rpc/')[1];
      calls.push({ nome, corpo: JSON.parse(options.body) });
      if (erroreDb) return new Response(JSON.stringify(erroreDb), { status: 400 });
      if (nome === 'prendi_avvisi') return new Response(JSON.stringify(dovuti));
      if (nome === 'chiedi_avviso') return new Response(JSON.stringify(esito));
      return new Response(null, { status: 204 });
    },
    { resendStatus },
  );
  const w = makeWaitUntil();
  const manda = (percorso, corpo, { headers = {}, env = ENV, method = 'POST' } = {}) =>
    handleApiRequest(
      new Request(`${ORIGIN}${percorso}`, { method, headers: { 'Content-Type': 'application/json', ...headers }, body: method === 'POST' ? JSON.stringify(corpo) : undefined }),
      env,
      { fetchImpl: layer.fetchImpl, jwks, rateLimiter, waitUntil: w.waitUntil, testi: TESTI, catalogo: CATALOGO },
    );
  return { calls, emails: layer.emails, w, manda };
}

test('one email a person and kind, then each is marked as sent', async () => {
  const dovuti = [riga('1', 'riserva', 'maiko', 'uno@example.com', 'Uno'), riga('2', 'riserva', 'parigi', 'uno@example.com', 'Uno'), riga('3', 'ritorno', 'maiko', 'due@example.com')];
  const { calls, emails, w, manda } = prova({ dovuti });
  assert.equal((await manda('/api/avvisi', {})).status, 202);
  await w.settle();
  assert.deepEqual(calls[0], { nome: 'prendi_avvisi', corpo: { p_in_vendita: ['maiko', 'parigi'] } });
  assert.deepEqual(emails.map((e) => [e.body.to[0], e.options.headers['Idempotency-Key']]), [['uno@example.com', 'avviso-1'], ['due@example.com', 'avviso-3']]);
  assert.deepEqual(emails.map((e) => e.body.reply_to), ['info@marinaesempio.com', 'info@marinaesempio.com']);
  assert.deepEqual(calls.slice(1).map((c) => c.corpo.p_ids), [['1', '2'], ['3']]);
});

test('an email that fails is not marked; without the email settings nothing is taken', async () => {
  const errore = console.error;
  console.error = () => {};
  try {
    const { calls, w, manda } = prova({ dovuti: [riga('1', 'ritorno', 'maiko', 'uno@example.com')], resendStatus: 500 });
    await manda('/api/avvisi', {});
    await w.settle();
    assert.deepEqual(calls.map((c) => c.nome), ['prendi_avvisi']);
  } finally {
    console.error = errore;
  }
  // Nor on a branch's preview, whose links would lead there (0.9-T8).
  for (const manca of [{ RESEND_API_KEY: undefined }, { PRINCIPALE: false }]) {
    const senza = prova();
    await senza.manda('/api/avvisi', {}, { env: { ...ENV, ...manca } });
    await senza.w.settle();
    assert.equal(senza.calls.length, 0);
  }
});

test('the words: every key exists, nothing left unfilled, a name on one line', () => {
  for (const chiave of CHIAVI_AVVISO) assert.ok(TESTI[chiave], chiave);
  const righe = [riga('1', 'riserva', 'maiko', 'uno@example.com', 'Uno\nBcc: x'), riga('2', 'riserva', 'parigi', 'uno@example.com', 'Uno\nBcc: x'), riga('3', 'ritorno', 'maiko', 'due@example.com')];
  for (const gruppo of raggruppa(righe)) {
    const { subject, text } = componiAvviso(gruppo, TESTI, ORIGIN);
    assert.doesNotMatch(subject + text, /\{\w+\}|undefined|\nBcc/);
    assert.ok(text.includes('«Maiko»') && text.includes(`${ORIGIN}/${gruppo[0].tipo === 'riserva' ? 'accedi' : 'in-vendita'}/`));
  }
});

test('asking to be told: by email signed out, by the account signed in', async () => {
  const fuori = prova();
  const res = await fuori.manda('/api/avviso', { quadro: 'maiko', email: ' due@example.com ' });
  assert.deepEqual([res.status, await res.json()], [201, { esito: 'ok' }]);
  assert.deepEqual(fuori.calls[0].corpo, { p_quadro: 'maiko', p_titolo: 'Maiko', p_email: 'due@example.com', p_accesso: false });

  const dentro = prova({ esito: 'tuo' });
  const res2 = await dentro.manda('/api/avviso', { quadro: 'maiko', email: 'altra@example.com' }, { headers: { Authorization: `Bearer ${await token()}` } });
  assert.deepEqual(await res2.json(), { esito: 'tuo' });
  assert.deepEqual([dentro.calls[0].corpo.p_email, dentro.calls[0].corpo.p_accesso], ['maria@example.com', true]);
});

test('refused: back on sale or sold meanwhile, bad data, too many, another site, a database that fails', async () => {
  for (const stato of ['libero', 'venduto']) {
    const res = await prova({ esito: stato }).manda('/api/avviso', { quadro: 'maiko', email: 'a@b.it' });
    assert.deepEqual([res.status, (await res.json()).stato], [409, stato]);
  }
  const { calls, manda } = prova();
  assert.equal((await manda('/api/avviso', { quadro: 'non-in-vendita', email: 'a@b.it' })).status, 409);
  assert.equal((await manda('/api/avviso', { quadro: 'maiko', email: 'no' })).status, 400);
  assert.equal((await manda('/api/avviso', { email: 'a@b.it' })).status, 400);
  assert.equal((await manda('/api/avviso', { quadro: 'maiko', email: 'a@b.it' }, { headers: { Origin: 'https://evil.example' } })).status, 403);
  assert.equal((await manda('/api/avviso', null, { method: 'GET' })).status, 405);
  assert.equal((await manda('/api/avvisi', null, { method: 'GET' })).status, 405);
  assert.equal(calls.length, 0);
  assert.equal((await prova({ erroreDb: { code: 'P0001', message: 'limite' } }).manda('/api/avviso', { quadro: 'maiko', email: 'a@b.it' })).status, 429);
  const errore = console.error;
  console.error = () => {};
  try {
    assert.equal((await prova({ erroreDb: { message: 'x' } }).manda('/api/avviso', { quadro: 'maiko', email: 'a@b.it' })).status, 502);
  } finally {
    console.error = errore;
  }
  const uno = prova({ rateLimiter: createMemoryRateLimiter({ max: 1 }) });
  assert.equal((await uno.manda('/api/avviso', { quadro: 'maiko', email: 'a@b.it' })).status, 201);
  assert.equal((await uno.manda('/api/avviso', { quadro: 'maiko', email: 'a@b.it' })).status, 429);
});
