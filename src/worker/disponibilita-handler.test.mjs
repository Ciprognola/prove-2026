import { test } from 'node:test';
import assert from 'node:assert/strict';
import { handleApiRequest } from './contact-handler.mjs';

const ORA = Date.parse('2026-12-22T10:00:00Z');
const tra = (ms) => new Date(ORA + ms).toISOString();
const ENV = { TARGET: 'dev', IS_COMING_SOON: false, SUPABASE_SECRET_KEY_DEV: 'segreto' };
const catalogo = { everest: {}, maiko: {}, parigi: {} };

function chiama({ righe = [], stato = 200, env = ENV, metodo = 'GET', ora = ORA } = {}) {
  const calls = [];
  const fetchImpl = async (url, options) => {
    calls.push({ url: String(url), options });
    return new Response(JSON.stringify(righe), { status: stato });
  };
  return handleApiRequest(new Request('https://sito.example/api/disponibilita', { method: metodo }), env, { fetchImpl, now: () => ora, catalogo }).then((res) => ({ res, calls }));
}

test('slugs and states only, and only for paintings the site sells', async () => {
  const righe = [
    { quadro: 'everest', stato: 'accettata', riservata_fino: tra(1000), nome: 'Mario', importo_eur: 100 },
    { quadro: 'maiko', stato: 'pagata', riservata_fino: tra(1000) },
    { quadro: 'non-pubblicato', stato: 'pagata', riservata_fino: null },
  ];
  const { res, calls } = await chiama({ righe });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('Cache-Control'), 'no-store');
  assert.deepEqual(await res.json(), { quadri: { everest: 'riservato', maiko: 'venduto' } });
  assert.match(calls[0].url, /\/offerte\?select=quadro,stato,riservata_fino&or=\(stato\.eq\.pagata,and\(stato\.in\.\(accettata,controproposta\),riservata_fino\.gt\.2026-12-22T10%3A00%3A00\.000Z\)\)$/);
});

test('the reservation ends by itself when its 72 hours have passed', async () => {
  const righe = [{ quadro: 'everest', stato: 'controproposta', riservata_fino: tra(72 * 3_600_000) }];
  assert.deepEqual(await (await chiama({ righe, ora: ORA + 72 * 3_600_000 - 1 })).res.json(), { quadri: { everest: 'riservato' } });
  assert.deepEqual(await (await chiama({ righe, ora: ORA + 72 * 3_600_000 })).res.json(), { quadri: {} });
});

test('a failed read, no secret, another method, coming soon', async () => {
  const errore = console.error;
  console.error = () => {};
  try {
    assert.equal((await chiama({ stato: 500 })).res.status, 502);
  } finally {
    console.error = errore;
  }
  assert.equal((await chiama({ env: { ...ENV, SUPABASE_SECRET_KEY_DEV: undefined } })).res.status, 503);
  assert.equal((await chiama({ metodo: 'POST' })).res.status, 405);
  assert.equal((await chiama({ env: { ...ENV, IS_COMING_SOON: true } })).res.status, 404);
});
