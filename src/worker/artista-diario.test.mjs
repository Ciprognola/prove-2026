import { before, test } from 'node:test';
import assert from 'node:assert/strict';
import { USER_ID, chiaviProva } from './account-prova.mjs';
import { conModificheDiario, modificheDiarioMostrate } from './artista-diario.mjs';
import { handleApiRequest } from './contact-handler.mjs';

const ORIGIN = 'https://preview.example.workers.dev';
const UUID = '0e8f1c5a-1111-4222-8333-944445555666';
const ORA = Date.parse('2026-12-22T10:00:00Z');
const pagina = (id, ordine, extra = {}) => ({ id, ordine, titolo: id.toUpperCase(), pubblicata: true, testo: 'Ciao.', foto: [], video: false, audio: false, da_confermare: [], ...extra });
const DIARIO = [pagina('uno', 10, { foto: [{ file: './mare.jpg', alt: 'Mare' }] }), pagina('due', 20), pagina('tre', 30, { pubblicata: false })];

let chiavi;
before(async () => {
  chiavi = await chiaviProva();
});

/** Supabase, GitHub and the built files in memory; `righe` newest first. */
function mondo({ righe = [], ruolo = 'artista', elenco = [] } = {}) {
  const m = { scritte: [], avvii: 0, aperte: [], tolte: null };
  m.fetchImpl = async (url, options = {}) => {
    const u = new URL(url);
    const p = u.pathname;
    const json = (dati, status = 200) => new Response(JSON.stringify(dati), { status });
    if (u.host === 'api.github.com') {
      m.avvii += 1;
      return new Response(null, { status: 204 });
    }
    if (p === '/rest/v1/profili') return json([{ nome: 'Marina', ruolo, chiuso_il: null }]);
    if (p === '/rest/v1/modifiche_contenuti') {
      if (options.method !== 'POST') return json(righe);
      const nuove = JSON.parse(options.body).map((r) => ({ id: `n${m.scritte.length}`, stato: 'in-attesa', ...r }));
      m.scritte.push(...nuove);
      return json(nuove, 201);
    }
    if (p.startsWith('/storage/v1/object/sign/foto-quadri/')) return p.endsWith(`${UUID}.jpg`) ? json({ signedURL: `/object/sign/foto-quadri/${UUID}.jpg?token=t` }) : json({}, 400);
    if (p === '/storage/v1/object/list/foto-quadri') return json(elenco);
    if (p === '/storage/v1/object/foto-quadri' && options.method === 'DELETE') {
      m.tolte = JSON.parse(options.body).prefixes;
      return json([]);
    }
    if (p === `/storage/v1/object/foto-quadri/${UUID}.jpg`) {
      m.aperte.push('bucket');
      return new Response('foto', { headers: { 'Content-Type': 'image/jpeg' } });
    }
    throw new Error(`unexpected call: ${url}`);
  };
  m.ASSETS = {
    fetch: async (url) => {
      m.aperte.push(new URL(url).pathname);
      return new Response('foto', { headers: { 'Content-Type': 'image/jpeg' } });
    },
  };
  return m;
}

async function chiama(percorso, { m = mondo(), body } = {}) {
  const attese = [];
  const req = new Request(`${ORIGIN}/api/artista/${percorso}`, { method: body ? 'POST' : 'GET', headers: { Authorization: `Bearer ${await chiavi.token({})}`, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) });
  const res = await handleApiRequest(req, { TARGET: 'dev', IS_COMING_SOON: false, SUPABASE_SECRET_KEY_DEV: 's', GITHUB_TOKEN_CONTENUTI: 'g', ASSETS: m.ASSETS }, { fetchImpl: m.fetchImpl, jwks: chiavi.jwks, diario: DIARIO, now: () => ORA, waitUntil: (p) => attese.push(p) });
  await Promise.all(attese);
  return { stato: res.status, dati: res.headers.get('Content-Type').startsWith('image') ? await res.text() : await res.json(), m };
}
const salva = (chiave, dati, m) => chiama('diario/modifica', { m, body: { chiave, dati } });
const nuova = (dati, m) => chiama('diario/nuova', { m, body: { dati } });
const riga = (extra) => ({ id: 'x', creato_il: '2026-12-22T09:00:00Z', aggiornata_il: '2026-12-22T09:00:00Z', tipo: 'diario', chiave: 'uno', dati: {}, stato: 'in-attesa', esito: null, commit_sha: null, ...extra });

test('only the artist area roles reach the diary, hidden pages included', async () => {
  for (const [percorso, body] of [['diario'], ['diario/foto?pagina=uno&file=mare.jpg'], ['diario/modifica', { chiave: 'uno', dati: { titolo: 'x' } }], ['diario/nuova', { dati: { titolo: 'x', testo: 'x' } }], ['diario/ordine', { pagine: ['due', 'uno'] }]]) {
    const { stato, m } = await chiama(percorso, { m: mondo({ ruolo: 'utente' }), body });
    assert.deepEqual([stato, m.scritte.length, m.avvii, m.aperte.length], [403, 0, 0, 0], percorso);
  }
});

test('the pages come in order with what is waiting on top', async () => {
  const righe = [
    riga({ tipo: 'diario-ordine', chiave: 'ordine', dati: { pagine: ['nuova', 'due', 'uno', 'tre'] } }),
    riga({ dati: { testo: null } }),
    riga({ tipo: 'diario-nuovo', chiave: 'nuova', dati: { titolo: 'Nuova', testo: 'Sì' } }),
    riga({ chiave: 'due', stato: 'rifiutata', esito: 'no', dati: { titolo: 'No', foto: [{ percorso: `${UUID}.jpg`, link: 'https://segreto' }] } }),
  ];
  const { dati } = await chiama('diario', { m: mondo({ righe }) });
  assert.deepEqual(dati.pagine.map((p) => [p.id, p.titolo, p.testo, p.in_arrivo]), [['nuova', 'Nuova', 'Sì', true], ['due', 'DUE', 'Ciao.', false], ['uno', 'UNO', '', true], ['tre', 'TRE', 'Ciao.', false]]);
  assert.deepEqual(dati.modifiche.map((m) => [m.tipo, m.titolo, m.mostra]), [['diario-ordine', null, 'attesa'], ['diario', 'UNO', 'attesa'], ['diario-nuovo', 'Nuova', 'attesa'], ['diario', 'No', 'rifiutata']]);
  assert.ok(!JSON.stringify(dati).includes('segreto'), 'the link of a photo stays in the Worker');
});

test('a change is stored with its author, its photo linked by the Worker, and starts the publishing', async () => {
  const { stato, m } = await salva('uno', { titolo: ' Il  mare ', foto: [{ percorso: `${UUID}.jpg`, link: 'https://cattivo.example', didascalia: 'Onde' }, { file: './mare.jpg', alt: 'Mare' }] });
  assert.deepEqual([stato, m.avvii], [201, 1]);
  assert.deepEqual(m.scritte[0], {
    id: 'n0', stato: 'in-attesa', autore_id: USER_ID, tipo: 'diario', chiave: 'uno',
    dati: { titolo: 'Il mare', foto: [{ percorso: `${UUID}.jpg`, didascalia: 'Onde', link: `https://aaaaaaaaaaaaaaaaaaaa.supabase.co/storage/v1/object/sign/foto-quadri/${UUID}.jpg?token=t` }, { file: './mare.jpg', alt: 'Mare' }] },
  });
});

test('what is not right is refused before it is stored', async () => {
  for (const [chiave, dati, stato, atteso] of [
    ['manca', { titolo: 'x' }, 404, { errore: 'pagina' }],
    ['uno', [], 400, { errore: 'dati' }],
    ['uno', {}, 400, { errore: 'niente' }],
    ['uno', { ordine: 1, titolo: '' }, 400, { errore: 'campi', campi: { ordine: 'valore', titolo: 'vuoto' } }],
    ['due', { foto: [{ file: './mare.jpg' }] }, 400, { errore: 'campi', campi: { foto: 'foto_mancante' } }],
    ['due', { foto: [{ percorso: `${UUID}.png` }] }, 400, { errore: 'campi', campi: { foto: 'foto_mancante' } }],
    ['due', { testo: null }, 400, { errore: 'campi', campi: { testo: 'pagina_vuota' } }],
  ]) {
    const { stato: s, dati: d, m } = await salva(chiave, dati);
    assert.deepEqual([s, d, m.scritte.length], [stato, atteso, 0], JSON.stringify(dati));
  }
  assert.equal((await salva('due', { pubblicata: false })).stato, 201);
  const m = mondo({ righe: [riga({ dati: { pubblicata: false } })] });
  assert.deepEqual((await salva('due', { pubblicata: false }, m)).dati.campi, { pubblicata: 'ultima' });
});

test('a new page gets a free id, never one in use; sent twice, it is one page', async () => {
  const { stato, m } = await nuova({ titolo: 'Uno', testo: 'Ciao' });
  assert.deepEqual([stato, m.scritte[0].tipo, m.scritte[0].chiave], [201, 'diario-nuovo', 'uno-2']);
  assert.deepEqual((await nuova({ titolo: 'Sola' })).dati.campi, { testo: 'pagina_vuota' });
  assert.deepEqual((await nuova({ titolo: 'X', foto: [{ file: './mare.jpg' }] })).dati.campi, { foto: 'foto_mancante' });
  const gia = riga({ tipo: 'diario-nuovo', chiave: 'uno-2', dati: { titolo: 'Uno', testo: 'Ciao', pubblicata: true } });
  const due = await nuova({ titolo: 'Uno', testo: 'Ciao' }, mondo({ righe: [gia] }));
  assert.deepEqual([due.stato, due.dati.modifica.chiave, due.m.scritte.length], [201, 'uno-2', 0]);
  assert.equal((await nuova({ titolo: 'Uno', testo: 'Altro' }, mondo({ righe: [gia] }))).m.scritte[0].chiave, 'uno-3');
});

test('the order is stored whole, and only when it is another', async () => {
  const ordina = (pagine) => chiama('diario/ordine', { body: { pagine } });
  const { stato, m } = await ordina(['tre', 'uno', 'altra', 'due']);
  assert.deepEqual([stato, m.scritte[0].chiave, m.scritte[0].dati], [201, 'ordine', { pagine: ['tre', 'uno', 'due'] }]);
  assert.deepEqual((await ordina(['uno', 'due', 'tre'])).dati, { errore: 'niente' });
  for (const no of [[], ['uno', 'uno'], 'uno', undefined]) assert.equal((await ordina(no)).stato, 400);
});

test('a photo comes from the bucket until it is on the site, and only by a clean name', async () => {
  const righe = [riga({ dati: { foto: [{ percorso: `${UUID}.jpg` }] } })];
  const foto = async (q, r = righe) => {
    const { stato, m } = await chiama(`diario/foto?${q}`, { m: mondo({ righe: r }) });
    return [stato, ...m.aperte];
  };
  assert.deepEqual(await foto(`pagina=uno&file=foto-${UUID}.jpg`), [200, 'bucket']);
  assert.deepEqual(await foto(`pagina=uno&file=foto-${UUID}.jpg`, []), [200, `/api/artista/diario-foto/uno/foto-${UUID}.jpg.jpg`]);
  assert.deepEqual(await foto('pagina=uno&file=mare.jpg'), [200, '/api/artista/diario-foto/uno/mare.jpg.jpg']);
  for (const q of ['pagina=../x&file=mare.jpg', 'pagina=uno&file=../mare.jpg', 'pagina=uno&file=index.md', '']) assert.deepEqual(await foto(q), [404]);
});

test('a photo already on the site leaves the bucket', async () => {
  const online = riga({ stato: 'pubblicata', commit_sha: 'a', dati: { foto: [{ percorso: `${UUID}.jpg` }] } });
  const elenco = [{ name: `${UUID}.jpg`, created_at: '2026-12-22T09:00:00Z' }];
  const m = mondo({ righe: [{ ...online }], elenco });
  await chiama('diario', { m });
  assert.equal(m.tolte, null, 'not while the site is still being built');
  assert.deepEqual(modificheDiarioMostrate([{ ...online, mostra: 'online' }], DIARIO, ORA).map((x) => x.mostra), ['online']);
});

test('a refused change goes away once it is put right', () => {
  const no = riga({ mostra: 'rifiutata', dati: { titolo: 'x' } });
  assert.equal(modificheDiarioMostrate([no], DIARIO, ORA).length, 1);
  assert.equal(modificheDiarioMostrate([riga({ mostra: 'attesa' }), no], DIARIO, ORA).length, 1);
  // A page called "Ordine" is not the order.
  assert.equal(modificheDiarioMostrate([riga({ tipo: 'diario-ordine', chiave: 'ordine', mostra: 'attesa', dati: { pagine: [] } }), { ...no, chiave: 'ordine' }], DIARIO, ORA).length, 2);
  assert.deepEqual(conModificheDiario(DIARIO, [no]).map((p) => p.titolo), ['UNO', 'DUE', 'TRE']);
});
