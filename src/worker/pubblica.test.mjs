import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ErroreSupabase } from './artista-handler.mjs';
import { avviaPubblicazione, leggiModifiche, pubblica } from './pubblica.mjs';

const TOKEN = 'token-di-prova';
const env = (extra = {}) => ({ TARGET: 'dev', GITHUB_TOKEN_CONTENUTI: TOKEN, BUILD_SHA: null, BUILD_DATA: null, ...extra });

function ctx({ ambiente = env(), fetchImpl = async () => new Response(null, { status: 204 }), json } = {}) {
  return {
    env: ambiente,
    deps: { fetchImpl },
    utente: { id: 'utente-1' },
    rest: 'https://db.example/rest/v1',
    leggi: { apikey: 'segreta' },
    scrivi: { apikey: 'segreta', 'Content-Type': 'application/json' },
    json,
  };
}

test('the start names only the workflow and the branch of the build', async () => {
  const chiamate = [];
  const fetchImpl = async (url, options) => {
    chiamate.push({ url, options });
    return new Response(null, { status: 204 });
  };
  assert.equal(await avviaPubblicazione(env(), { fetchImpl }), true);
  assert.equal(chiamate[0].url, 'https://api.github.com/repos/utente/sito-prova/actions/workflows/pubblica-contenuti.yml/dispatches');
  assert.equal(chiamate[0].options.body, '{"ref":"dev"}');
  assert.equal(chiamate[0].options.headers.Authorization, `Bearer ${TOKEN}`);
});

test('no start from production or without the token; a refusal or a fault is false, not an error', async () => {
  const mai = async () => assert.fail('no call expected');
  assert.equal(await avviaPubblicazione(env({ TARGET: 'prod' }), { fetchImpl: mai }), false);
  assert.equal(await avviaPubblicazione(env({ GITHUB_TOKEN_CONTENUTI: undefined }), { fetchImpl: mai }), false);
  assert.equal(await avviaPubblicazione(env(), { fetchImpl: async () => new Response('{}', { status: 404 }) }), false);
  assert.equal(await avviaPubblicazione(env(), { fetchImpl: async () => { throw new Error('rete'); } }), false);
});

test('stores the changes with their author, then starts once', async () => {
  let scritte;
  let avvii = 0;
  const c = ctx({
    fetchImpl: async () => {
      avvii += 1;
      return new Response(null, { status: 500 });
    },
    json: async (url, options) => {
      assert.match(url, /\/modifiche_contenuti\?select=/);
      scritte = JSON.parse(options.body);
      return scritte.map((r, i) => ({ id: String(i), stato: 'in-attesa', ...r }));
    },
  });
  const esito = await pubblica(c, [
    { tipo: 'quadro', chiave: 'everest', dati: { anno: 2020 }, stato: 'pubblicata' },
    { tipo: 'impostazioni-dimmi', chiave: 'configuratore', dati: {} },
  ]);
  assert.deepEqual(scritte[0], { autore_id: 'utente-1', tipo: 'quadro', chiave: 'everest', dati: { anno: 2020 } }, 'nothing but the four columns');
  assert.equal(avvii, 1);
  assert.equal(esito.avviata, false, 'a failed start does not fail the save');
  assert.deepEqual(esito.modifiche.map((m) => m.mostra), ['attesa', 'attesa']);
});

test('a change that could not be stored starts nothing', async () => {
  const c = ctx({
    fetchImpl: async () => assert.fail('no start expected'),
    json: async () => { throw new ErroreSupabase(); },
  });
  await assert.rejects(pubblica(c, [{ tipo: 'quadro', chiave: 'everest', dati: {} }]), ErroreSupabase);
});

test('reads the latest changes of the asked kinds', async () => {
  let indirizzo;
  const c = ctx({
    json: async (url) => {
      indirizzo = url;
      return [{ stato: 'rifiutata', esito: 'x' }];
    },
  });
  assert.deepEqual(await leggiModifiche(c, { tipi: ['quadro', 'quadro-nuovo'], limite: 5 }), [{ stato: 'rifiutata', esito: 'x', mostra: 'rifiutata' }]);
  assert.match(indirizzo, /tipo=in\.\(quadro,quadro-nuovo\)&order=creato_il\.desc,id\.desc&limit=5$/);
});
