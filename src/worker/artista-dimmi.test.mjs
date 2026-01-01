import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { handleArtista } from './artista-handler.mjs';
import { chiaviProva } from './account-prova.mjs';
import configuratore from '../data/prova/dimmi-configuratore.json' with { type: 'json' };
import tecnicheAltre from '../data/prova/tecniche-altre.json' with { type: 'json' };

let chiavi;
before(async () => {
  chiavi = await chiaviProva();
});

/** Supabase with a queue; `righe` newest first. */
function banco(righe = [], ruolo = 'artista') {
  const inserite = [];
  let avvii = 0;
  const fetchImpl = async (url, options = {}) => {
    const u = new URL(url);
    if (u.hostname === 'api.github.com') {
      avvii += 1;
      return new Response(null, { status: 204 });
    }
    if (u.pathname.endsWith('/profili')) return Response.json([{ nome: 'Marina', ruolo, chiuso_il: null }]);
    assert.ok(u.pathname.endsWith('/modifiche_contenuti'), url);
    if (options.method === 'POST') {
      const nuove = JSON.parse(options.body).map((r, i) => ({ id: `n${i}`, creato_il: '2026-12-22T03:00:00Z', stato: 'in-attesa', esito: null, commit_sha: null, ...r }));
      inserite.push(...nuove);
      righe = [...nuove, ...righe];
      return Response.json(nuove, { status: 201 });
    }
    const chiave = u.searchParams.get('chiave')?.replace('eq.', '');
    if (!chiave) return Response.json(righe.slice(0, 5));
    return Response.json(righe.filter((r) => r.chiave === chiave && r.stato !== 'rifiutata').slice(0, 1).map(({ dati }) => ({ dati })));
  };
  const chiama = async (method = 'GET', body) => {
    const headers = { Authorization: `Bearer ${await chiavi.token({})}`, ...(body ? { 'Content-Type': 'application/json' } : {}) };
    const req = new Request('https://preview.example.workers.dev/api/artista/dimmi', { method, headers, body: body && JSON.stringify(body) });
    const env = { TARGET: 'dev', SUPABASE_SECRET_KEY_DEV: 'sb_secret_dev_test', GITHUB_TOKEN_CONTENUTI: 'ghp_test' };
    const res = await handleArtista(req, env, { fetchImpl, jwks: chiavi.jwks, configuratore, tecnicheAltre });
    return { stato: res.status, dati: await res.json() };
  };
  return { chiama, inserite, avvii: () => avvii };
}

const corpo = ({ versioni, configuratore: c, tecnicheAltre: a }) => structuredClone({ versioni, configuratore: c, tecnicheAltre: a });

test('the settings are read, without the parts that are not hers', async () => {
  const { stato, dati } = await banco().chiama();
  assert.equal(stato, 200);
  assert.deepEqual(dati.versioni, { configuratore: configuratore.versione, tecnicheAltre: tecnicheAltre.versione });
  assert.equal(dati.configuratore.tele.length, 9);
  assert.equal('consegnaCap' in dati.configuratore, false);
  assert.deepEqual(dati.modifiche, []);
});

test('a visitor gets nothing', async () => {
  const b = banco([], 'utente');
  assert.equal((await b.chiama()).stato, 403);
  assert.equal((await b.chiama('PUT', {})).stato, 403);
});

test('a save queues only the file that changed, whole, and starts the Action once', async () => {
  const b = banco();
  const v = corpo((await b.chiama()).dati);
  v.configuratore.tele[1].base = 275;
  const { stato, dati } = await b.chiama('PUT', v);
  assert.equal(stato, 200);
  assert.deepEqual([dati.salvate, dati.avviata, b.avvii()], [1, true, 1]);
  assert.equal(dati.versioni.configuratore, configuratore.versione + 1);
  assert.equal(b.inserite.length, 1);
  assert.equal(b.inserite[0].chiave, 'configuratore');
  assert.equal(b.inserite[0].dati.tele[1].base, 275);
  assert.equal(b.inserite[0].dati.consegnaCap, configuratore.consegnaCap);
  assert.equal(JSON.stringify(dati.modifiche).includes('autore'), false);
});

test('a second save builds on the first, published or not', async () => {
  const b = banco();
  const v = corpo((await b.chiama()).dati);
  v.configuratore.tele[1].base = 275;
  const w = corpo((await b.chiama('PUT', v)).dati);
  assert.deepEqual(w, corpo((await b.chiama()).dati));
  w.configuratore.tele[2].base = 450;
  w.tecnicheAltre.push({ nome: 'Affresco', aspetto: 'tempera', tono: null, offerta: true });
  const { dati } = await b.chiama('PUT', w);
  assert.equal(dati.salvate, 2);
  assert.deepEqual(b.inserite.at(-2).dati.tele.slice(1, 3).map((t) => t.base), [275, 450]);
  assert.equal(b.inserite.at(-1).dati.tecniche.at(-1).id, 'affresco');
});

test('a refused change does not count', async () => {
  const dati = { ...configuratore, versione: configuratore.versione + 1, minimo: 999 };
  const b = banco([{ id: 'r', chiave: 'configuratore', creato_il: '2026-12-22T02:00:00Z', stato: 'rifiutata', esito: 'Motivo', dati }]);
  const letto = (await b.chiama()).dati;
  assert.equal(letto.configuratore.minimo, configuratore.minimo);
  assert.deepEqual([letto.modifiche[0].mostra, letto.modifiche[0].esito], ['rifiutata', 'Motivo']);
});

test('two people at once: the second is told, and nothing is stored', async () => {
  const b = banco();
  const v = corpo((await b.chiama()).dati);
  const w = structuredClone(v);
  v.configuratore.minimo = 160;
  await b.chiama('PUT', v);
  w.configuratore.minimo = 170;
  assert.deepEqual(await b.chiama('PUT', w), { stato: 409, dati: { errore: 'cambiate' } });
  assert.equal(b.inserite.length, 1);
});

test('wrong values, a missing method and an empty body store nothing', async () => {
  const b = banco();
  const v = corpo((await b.chiama()).dati);
  const con = (cambia) => { const x = structuredClone(v); cambia(x); return b.chiama('PUT', x); };
  const { stato, dati } = await con((x) => { x.configuratore.tele[0].base = 1.5; });
  assert.deepEqual([stato, dati.errore, dati.errori[0].campo], [400, 'valori', 'tele.0.base']);
  assert.equal((await con((x) => x.tecnicheAltre.pop())).stato, 400);
  assert.equal((await con((x) => { x.configuratore = null; })).stato, 400);
  assert.equal((await con((x) => { delete x.tecnicheAltre; })).stato, 400);
  assert.equal((await b.chiama('PUT', {})).stato, 409);
  assert.deepEqual((await con(() => {})).dati.salvate, 0);
  assert.deepEqual([b.inserite.length, b.avvii()], [0, 0]);
});
