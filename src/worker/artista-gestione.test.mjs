import { before, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { handleApiRequest } from './contact-handler.mjs';
import { chiaviProva } from './account-prova.mjs';
import { segnaCampagna } from './artista-gestione.mjs';

const ORIGIN = 'https://sito.example';
const ENV = { TARGET: 'dev', IS_COMING_SOON: false, SUPABASE_SECRET_KEY_DEV: 'segreto' };
const quadri = { everest: { numero: 1, titolo: 'Everest' } };
let chiavi;
before(async () => {
  chiavi = await chiaviProva();
});

async function chiama(percorso, { ruolo = 'gestore', body, db = () => new Response(null, { status: 204 }) } = {}) {
  const chiamate = [];
  const fetchImpl = async (url, options = {}) => {
    if (String(url).includes('/profili?')) return Response.json([{ nome: 'Prova', ruolo, chiuso_il: null }]);
    chiamate.push({ nome: String(url).split('/rpc/')[1], corpo: JSON.parse(options.body) });
    return db();
  };
  const req = new Request(`${ORIGIN}/api/artista/gestione${percorso}`, {
    method: body ? 'POST' : 'GET',
    headers: { Authorization: `Bearer ${await chiavi.token({})}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body && JSON.stringify(body),
  });
  const res = await handleApiRequest(req, ENV, { fetchImpl, jwks: chiavi.jwks, quadri, now: () => Date.parse('2027-01-10T12:00:00Z') });
  return { stato: res.status, dati: await res.json(), chiamate };
}
const LINK = { codice: 'volantino', nome: ' Volantino ', pagina: 'home', canale: 'volantino', a_pagamento: false };
const SPESA = { id: randomUUID(), giorno: '2027-01-10', importo_eur: 45.5, codice: 'volantino', voce: null };

test('both roles read and write; a visitor reaches nothing', async () => {
  const tutto = { campagne: [], spese: [], vendite: [] };
  for (const ruolo of ['gestore', 'artista']) {
    assert.deepEqual((await chiama('', { ruolo, db: () => Response.json(tutto) })).dati, tutto);
    assert.equal((await chiama('/spesa', { ruolo, body: SPESA })).stato, 200);
  }
  for (const [percorso, body] of [['', undefined], ['/link', LINK], ['/spesa', SPESA], ['/spesa/elimina', { id: SPESA.id }]]) {
    const { stato, chiamate } = await chiama(percorso, { ruolo: 'utente', body });
    assert.equal(stato, 403);
    assert.equal(chiamate.length, 0);
  }
});

test('a link opens a page or a published painting, and a code is used once', async () => {
  const { stato, chiamate } = await chiama('/link', { body: LINK });
  assert.equal(stato, 200);
  assert.deepEqual(chiamate, [{ nome: 'crea_campagna', corpo: { p_codice: 'volantino', p_nome: 'Volantino', p_pagina: 'home', p_canale: 'volantino', p_a_pagamento: false } }]);
  assert.equal((await chiama('/link', { body: { ...LINK, pagina: 'quadri/everest' } })).stato, 200);
  const doppia = await chiama('/link', { body: LINK, db: () => Response.json({ code: 'P0001', message: 'doppia' }, { status: 400 }) });
  assert.deepEqual([doppia.stato, doppia.dati.errore], [409, 'doppia']);
  for (const no of [{ codice: 'A B' }, { nome: ' ' }, { nome: 'x'.repeat(61) }, { pagina: 'quadri/inventato' }, { pagina: 'quadri/toString' }, { pagina: 'https://altrove.example' }, { canale: 'tv' }, { a_pagamento: 'si' }]) {
    const r = await chiama('/link', { body: { ...LINK, ...no } });
    assert.equal(r.stato, 400, JSON.stringify(no));
    assert.equal(r.chiamate.length, 0);
  }
});

test('a cost is for a campaign or for one thing, never in the future', async () => {
  const { chiamate } = await chiama('/spesa', { body: { ...SPESA, codice: null, voce: ' Dominio ' } });
  assert.deepEqual(chiamate, [{ nome: 'scrivi_spesa', corpo: { p_id: SPESA.id, p_giorno: '2027-01-10', p_importo: 45.5, p_codice: null, p_voce: 'Dominio' } }]);
  for (const no of [{ id: 'x' }, { giorno: '2027-01-11' }, { giorno: '2027-02-30' }, { importo_eur: '45' }, { importo_eur: -1 }, { importo_eur: 1e6 }, { voce: 'Stampe' }, { codice: null }, { codice: null, voce: ' ' }]) {
    const r = await chiama('/spesa', { body: { ...SPESA, ...no } });
    assert.equal(r.stato, 400, JSON.stringify(no));
    assert.equal(r.chiamate.length, 0);
  }
  assert.deepEqual((await chiama('/spesa/elimina', { body: { id: SPESA.id } })).chiamate, [{ nome: 'elimina_spesa', corpo: { p_id: SPESA.id } }]);
});

test('a campaign that cannot be stored never becomes an error of the request', async (t) => {
  const log = t.mock.method(console, 'error', () => {});
  const dati = { tipo: 'acquisto', richiesta: 'riga', campagna: 'volantino' };
  await segnaCampagna(dati, ENV, { fetchImpl: async () => new Response(null, { status: 500 }) });
  await segnaCampagna(dati, ENV, { fetchImpl: async () => { throw new Error('rete'); } });
  assert.equal(log.mock.callCount(), 2);
});
