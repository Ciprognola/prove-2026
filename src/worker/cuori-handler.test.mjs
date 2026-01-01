import { test } from 'node:test';
import assert from 'node:assert/strict';
import { handleApiRequest } from './contact-handler.mjs';
import { improntaConnessione, rete } from './cuori-handler.mjs';

const ENV = { TARGET: 'dev', IS_COMING_SOON: false, SUPABASE_SECRET_KEY_DEV: 'segreto' };
const BROWSER = '11111111-1111-4111-8111-111111111111';
const quadri = { everest: {}, maiko: {} };
const libero = { check: () => true, record: () => {} };

async function chiama(metodo, corpo, { risposta = null, stato = 200, env = ENV, headers = {}, rateLimiter = libero } = {}) {
  const calls = [];
  const fetchImpl = async (url, options) => {
    calls.push({ url: String(url), corpo: JSON.parse(options.body), chiave: options.headers.apikey });
    // A `void` function answers 204 with no body.
    return risposta === null ? new Response(null, { status: 204 }) : new Response(JSON.stringify(risposta), { status: stato });
  };
  const errore = console.error;
  console.error = () => {};
  try {
    const res = await handleApiRequest(
      new Request('https://sito.example/api/cuori', {
        method: metodo,
        headers: { ...(corpo ? { 'Content-Type': 'application/json' } : {}), 'CF-Connecting-IP': '203.0.113.7', ...headers },
        body: corpo ? JSON.stringify(corpo) : undefined,
      }),
      env,
      { fetchImpl, quadri, rateLimiter },
    );
    return { res, calls };
  } finally {
    console.error = errore;
  }
}

test('GET: slug and number, published paintings only', async () => {
  const { res, calls } = await chiama('GET', null, { risposta: [{ quadro: 'everest', cuori: 3 }, { quadro: 'nascosto', cuori: 9 }] });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('Cache-Control'), 'no-store');
  assert.deepEqual(await res.json(), { cuori: { everest: 3 } });
  assert.match(calls[0].url, /\/rpc\/conta_cuori$/);
});

test('POST: the ♡ goes on with a hash, never the address', async () => {
  const { res, calls } = await chiama('POST', { quadro: 'everest', browser: BROWSER, piace: true });
  assert.equal(res.status, 200);
  assert.match(calls[0].url, /\/rpc\/metti_cuore$/);
  assert.deepEqual(calls[0].corpo, { p_quadro: 'everest', p_browser: BROWSER, p_connessione: await improntaConnessione('203.0.113.7', 'segreto'), p_piace: true });
  assert.match(calls[0].corpo.p_connessione, /^[0-9a-f]{64}$/);
  assert.notEqual(calls[0].corpo.p_connessione, await improntaConnessione('203.0.113.7', 'altra'));
});

test('DELETE: the ♡ of one browser', async () => {
  const { res, calls } = await chiama('DELETE', { browser: BROWSER });
  assert.equal(res.status, 200);
  assert.match(calls[0].url, /\/rpc\/togli_cuori$/);
  assert.deepEqual(calls[0].corpo, { p_browser: BROWSER });
});

test('what is not valid never reaches the database', async () => {
  for (const corpo of [{}, { quadro: 'nascosto', browser: BROWSER, piace: true }, { quadro: 'constructor', browser: BROWSER, piace: true }, { quadro: 'everest', browser: 'x', piace: true }, { quadro: 'everest', browser: BROWSER, piace: 1 }]) {
    const { res, calls } = await chiama('POST', corpo);
    assert.equal(res.status, 400, JSON.stringify(corpo));
    assert.equal(calls.length, 0);
  }
  const giusto = { quadro: 'everest', browser: BROWSER, piace: true };
  assert.equal((await chiama('POST', giusto, { headers: { Origin: 'https://altro.example' } })).res.status, 403);
  assert.equal((await chiama('POST', giusto, { headers: { 'Content-Type': 'text/plain' } })).res.status, 415);
  assert.equal((await chiama('POST', { ...giusto, altro: 'x'.repeat(1100) })).res.status, 413);
  assert.equal((await chiama('POST', giusto, { rateLimiter: { check: () => false } })).res.status, 429);
  assert.equal((await chiama('PUT', giusto)).res.status, 405);
});

test('the limit, a failure, no secret, coming soon', async () => {
  const giusto = { quadro: 'everest', browser: BROWSER, piace: true };
  assert.equal((await chiama('POST', giusto, { risposta: { code: 'P0001', message: 'limite' }, stato: 400 })).res.status, 429);
  assert.equal((await chiama('POST', giusto, { risposta: { code: 'XX000' }, stato: 500 })).res.status, 502);
  assert.equal((await chiama('GET', null, { risposta: {}, stato: 500 })).res.status, 502);
  assert.equal((await chiama('GET', null, { env: { ...ENV, SUPABASE_SECRET_KEY_DEV: undefined } })).res.status, 503);
  assert.equal((await chiama('GET', null, { env: { ...ENV, IS_COMING_SOON: true } })).res.status, 404);
});

test('one connection: the whole IPv4 address, the network half of an IPv6 one', () => {
  assert.equal(rete('203.0.113.7'), '203.0.113.7');
  assert.equal(rete('2001:db8:0:12:aaaa:bbbb:cccc:dddd'), '2001:db8:0:12');
  assert.equal(rete('2001:0DB8::1'), '2001:db8:0:0');
  assert.equal(rete('2001:db8:0:12::'), '2001:db8:0:12');
  assert.equal(rete('::1'), '0:0:0:0');
});
