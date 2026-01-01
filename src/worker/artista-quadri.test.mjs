import { before, test } from 'node:test';
import assert from 'node:assert/strict';
import { MAX_BYTE_FOTO } from '../lib/editor-quadri.mjs';
import { USER_ID, chiaviProva } from './account-prova.mjs';
import { conModifiche, modificheMostrate } from './artista-quadri.mjs';
import { handleApiRequest } from './contact-handler.mjs';

const ORIGIN = 'https://preview.example.workers.dev';
const UUID = '0e8f1c5a-1111-4222-8333-944445555666';
const ORA = Date.parse('2026-12-22T10:00:00Z');
const EDITOR = [
  { numero: 1, slug: 'everest', titolo: 'Everest', alt: 'Dipinto di Marina Esempio: Everest', in_vendita: false, stato: 'disponibile', pubblicato: true },
  { numero: 2, slug: 'hana', titolo: 'Hana', alt: 'Una ragazza', in_vendita: true, prezzo_eur: 100, stato: 'disponibile', pubblicato: false },
];
const testi = { 'quadri.alt_default': 'Dipinto di Marina Esempio: {titolo}' };

let chiavi;
before(async () => {
  chiavi = await chiaviProva();
});

/** Supabase and GitHub in memory; `righe` newest first. */
function mondo({ righe = [], ruolo = 'artista', nelSecchio = [`${UUID}.jpg`], elenco = [] } = {}) {
  const m = { scritte: [], caricate: [], avvii: 0, tolte: null };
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
    if (p.startsWith('/storage/v1/object/sign/foto-quadri/')) {
      const nome = p.split('/').at(-1);
      return nelSecchio.includes(nome) ? json({ signedURL: `/object/sign/foto-quadri/${nome}?token=t` }) : json({}, 400);
    }
    if (p === '/storage/v1/object/list/foto-quadri') return json(elenco);
    if (p === '/storage/v1/object/foto-quadri' && options.method === 'DELETE') {
      m.tolte = JSON.parse(options.body).prefixes;
      return json([]);
    }
    if (p.startsWith('/storage/v1/object/foto-quadri/')) {
      m.caricate.push({ nome: p.split('/').at(-1), tipo: options.headers['Content-Type'], byte: options.body.length });
      return json({ Key: 'x' });
    }
    throw new Error(`unexpected call: ${url}`);
  };
  return m;
}

async function chiama(percorso, { m = mondo(), method = 'GET', body, env = {} } = {}) {
  const attese = [];
  const headers = { Authorization: `Bearer ${await chiavi.token({})}`, ...(body instanceof Uint8Array ? { 'Content-Length': String(body.length) } : { 'Content-Type': 'application/json' }) };
  const req = new Request(`${ORIGIN}/api/artista/${percorso}`, { method, headers, body: body && !(body instanceof Uint8Array) ? JSON.stringify(body) : body });
  const res = await handleApiRequest(req, { TARGET: 'dev', IS_COMING_SOON: false, SUPABASE_SECRET_KEY_DEV: 's', GITHUB_TOKEN_CONTENUTI: 'g', ...env }, {
    fetchImpl: m.fetchImpl, jwks: chiavi.jwks, editor: EDITOR, testi, now: () => ORA, waitUntil: (p) => attese.push(p),
  });
  await Promise.all(attese);
  return { stato: res.status, dati: await res.json(), m };
}
const salva = (chiave, dati, m) => chiama('quadri/modifica', { m, method: 'POST', body: { chiave, dati } });
const aggiungi = (dati, m) => chiama('quadri/nuovo', { m, method: 'POST', body: { dati } });
const riga = (extra) => ({ id: 'x', creato_il: '2026-12-22T09:00:00Z', aggiornata_il: '2026-12-22T09:00:00Z', tipo: 'quadro', chiave: 'everest', dati: {}, stato: 'in-attesa', esito: null, commit_sha: null, ...extra });

test('only the artist area roles reach the paintings', async () => {
  for (const [metodo, percorso] of [['GET', 'quadri'], ['POST', 'quadri/modifica'], ['POST', 'quadri/nuovo'], ['POST', 'quadri/foto']]) {
    const { stato, m } = await chiama(percorso, { m: mondo({ ruolo: 'utente' }), method: metodo, body: metodo === 'POST' ? { chiave: 'everest', dati: { anno: 2020 } } : undefined });
    assert.equal(stato, 403);
    assert.deepEqual([m.scritte.length, m.caricate.length, m.avvii], [0, 0, 0]);
  }
});

test('the list has every painting, with what is waiting on top', async () => {
  const righe = [riga({ dati: { anno: 2022 } }), riga({ dati: { anno: 2021, titolo: 'K2' } }), riga({ chiave: 'hana', stato: 'rifiutata', dati: { anno: 1 }, esito: 'no' })];
  const { dati } = await chiama('quadri', { m: mondo({ righe }) });
  const [everest, hana] = dati.quadri;
  assert.deepEqual([everest.titolo, everest.anno, everest.alt, everest.in_arrivo], ['K2', 2022, 'Dipinto di Marina Esempio: K2', true]);
  assert.deepEqual([hana.anno, hana.in_arrivo], [undefined, false]);
  assert.deepEqual(dati.modifiche.map((x) => [x.titolo, x.mostra]), [['K2', 'attesa'], ['K2', 'attesa'], ['Hana', 'rifiutata']]);
});

test('a change is stored with its author and starts the publishing', async () => {
  const { stato, dati, m } = await salva('hana', { prezzo_eur: 120, stato: 'riservato' });
  assert.equal(stato, 201);
  assert.equal(dati.avviata, true);
  assert.equal(m.avvii, 1);
  assert.deepEqual([m.scritte[0].autore_id, m.scritte[0].tipo, m.scritte[0].chiave, m.scritte[0].dati], [USER_ID, 'quadro', 'hana', { prezzo_eur: 120, stato: 'riservato' }]);
});

test('invalid changes are refused before they are stored', async () => {
  for (const [chiave, corpo, atteso, errore] of [
    ['hana', { prezzo_eur: -1, anno: 'x' }, 400, { errore: 'campi', campi: { prezzo_eur: 'prezzo', anno: 'anno' } }],
    ['hana', { slug: 'altro' }, 400, { errore: 'campi', campi: { slug: 'valore' } }],
    ['hana', {}, 400, { errore: 'niente' }],
    ['hana', [], 400, { errore: 'dati' }],
    ['hana', null, 400, { errore: 'dati' }],
    ['hana', { foto: '../../x.jpg' }, 400, { errore: 'campi', campi: { foto: 'foto_mancante' } }],
    ['hana', { foto: { link: 'https://cattivo.example' } }, 400, { errore: 'campi', campi: { foto: 'foto_mancante' } }],
    ['hana', { foto: `${UUID}.png` }, 400, { errore: 'campi', campi: { foto: 'foto_mancante' } }],
    ['inesistente', { anno: 2020 }, 404, { errore: 'quadro' }],
    [{ a: 1 }, { anno: 2020 }, 404, { errore: 'quadro' }],
  ]) {
    const { stato, dati, m } = await salva(chiave, corpo);
    assert.equal(stato, atteso, JSON.stringify(corpo));
    assert.deepEqual(dati, errore);
    assert.deepEqual([m.scritte.length, m.avvii], [0, 0]);
  }
});

test('a new painting gets a free address and a link to its photo; sent twice, it is stored once', async () => {
  const foto = `${UUID}.jpg`;
  const { stato, dati, m } = await aggiungi({ titolo: 'Èverest!', foto, foto_piccola: true });
  assert.equal(stato, 201);
  assert.equal(dati.modifica.chiave, 'everest-2');
  assert.deepEqual(m.scritte[0].dati, { titolo: 'Èverest!', foto: { percorso: foto, link: `https://aaaaaaaaaaaaaaaaaaaa.supabase.co/storage/v1/object/sign/foto-quadri/${foto}?token=t` }, foto_piccola: true });

  const gia = riga({ id: 'prima', tipo: 'quadro-nuovo', chiave: 'everest-2', dati: m.scritte[0].dati });
  const ancora = await aggiungi({ titolo: 'Èverest!', foto }, mondo({ righe: [gia] }));
  assert.equal(ancora.dati.modifica.id, 'prima');
  assert.equal(ancora.m.scritte.length, 0);
  const altra = await aggiungi({ titolo: 'Everest', foto }, mondo({ righe: [{ ...gia, stato: 'rifiutata' }] }));
  assert.equal(altra.m.scritte.length, 1, 'a refused one can be sent again');

  assert.deepEqual((await aggiungi({ titolo: ' ' })).dati.campi, { titolo: 'vuoto', foto: 'foto_mancante' });
});

test('a photo is stored by what its bytes are, and nothing else is', async () => {
  const jpeg = new Uint8Array(5000).fill(1);
  jpeg.set([0xff, 0xd8, 0xff]);
  const { stato, dati, m } = await chiama('quadri/foto', { method: 'POST', body: jpeg });
  assert.equal(stato, 201);
  assert.match(dati.percorso, /^[0-9a-f-]{36}\.jpg$/);
  assert.deepEqual(m.caricate, [{ nome: dati.percorso, tipo: 'image/jpeg', byte: 5000 }]);

  const html = new TextEncoder().encode('<html><script>alert(1)</script>');
  const no = await chiama('quadri/foto', { method: 'POST', body: html });
  assert.deepEqual([no.stato, no.dati, no.m.caricate.length], [415, { errore: 'foto_formato' }, 0]);
  const grande = new Uint8Array(MAX_BYTE_FOTO + 1);
  grande.set([0xff, 0xd8, 0xff]);
  assert.equal((await chiama('quadri/foto', { method: 'POST', body: grande })).stato, 413);
});

test('photos already on the site and forgotten ones are deleted, the others stay', async () => {
  const nomi = ['a', 'b', 'c', 'd'].map((x) => `${UUID.slice(0, -1)}${x}.jpg`);
  const foto = (percorso) => ({ foto: { percorso, link: 'x' } });
  const righe = [riga({ stato: 'pubblicata', commit_sha: 'a'.repeat(40), dati: foto(nomi[0]) }), riga({ stato: 'rifiutata', dati: foto(nomi[1]) }), riga({ dati: foto(nomi[2]) })];
  const elenco = [...nomi.map((name, i) => ({ name, created_at: i === 3 ? '2026-12-01T00:00:00Z' : '2026-12-22T08:00:00Z' })), { name: 'altro.txt', created_at: '2020-01-01T00:00:00Z' }];
  const primaDelSito = await chiama('quadri', { m: mondo({ righe, elenco }) });
  assert.equal(primaDelSito.m.tolte, null, 'pushed but not built yet: the preview still needs it (0.7-T11)');
  const { m } = await chiama('quadri', { m: mondo({ righe, elenco }), env: { BUILD_SHA: 'a'.repeat(40) } });
  assert.deepEqual(m.tolte, [nomi[0], nomi[3]]);
});

test('a new painting shows before it is published, and an online change is not applied twice', () => {
  const opzioni = { oggi: '2026-12-22', modelloAlt: '{titolo}' };
  const modifiche = [
    { tipo: 'quadro', chiave: 'mare', dati: { anno: 2026 }, mostra: 'attesa' },
    { tipo: 'quadro-nuovo', chiave: 'mare', dati: { titolo: 'Mare', foto: {} }, mostra: 'corso' },
    { tipo: 'quadro', chiave: 'everest', dati: { titolo: 'Vecchio' }, mostra: 'online' },
  ];
  const quadri = conModifiche(EDITOR, modifiche, opzioni);
  assert.deepEqual(quadri.map((q) => q.titolo), ['Everest', 'Hana', 'Mare']);
  assert.deepEqual([quadri[2].anno, quadri[2].nuovo, 'foto' in quadri[2]], [2026, true, false]);
});

test('a refused change is shown, without its link, until something newer replaces it', () => {
  const no = riga({ mostra: 'rifiutata', esito: 'perché', dati: { anno: 1, foto: { percorso: 'p.jpg', link: 'segreto' } } });
  const [vista] = modificheMostrate([no], EDITOR, ORA);
  assert.deepEqual([vista.dati, vista.percorso, JSON.stringify(vista).includes('segreto')], [{ anno: 1 }, 'p.jpg', false]);
  assert.equal(modificheMostrate([riga({ mostra: 'attesa' }), no], EDITOR, ORA).length, 1);
  assert.equal(modificheMostrate([{ ...no, creato_il: '2026-11-01T00:00:00Z' }], EDITOR, ORA).length, 0);
  assert.equal(modificheMostrate(Array.from({ length: 30 }, () => riga({ mostra: 'online' })), EDITOR, ORA).length, 10);
});

test('the whole photo: the one waiting, then the one of the build, only for the artist area (0.7-T11)', async () => {
  const chiesti = [];
  const ASSETS = {
    fetch: async (url) => {
      chiesti.push(new URL(url).pathname);
      return url.pathname.endsWith('/everest.jpg') ? new Response('intera', { headers: { 'Content-Type': 'image/jpeg' } }) : new Response('<html>', { status: 404, headers: { 'Content-Type': 'text/html' } });
    },
  };
  const prendi = async (slug, { righe = [], ruolo = 'artista' } = {}) => {
    const m = mondo({ righe, ruolo });
    const fetchImpl = (url, options) =>
      new URL(url).pathname === `/storage/v1/object/foto-quadri/${UUID}.heic` ? Promise.resolve(new Response('in attesa', { headers: { 'Content-Type': 'image/heic' } })) : m.fetchImpl(url, options);
    const req = new Request(`${ORIGIN}/api/artista/quadri/intera?slug=${encodeURIComponent(slug)}`, { headers: { Authorization: `Bearer ${await chiavi.token({})}` } });
    return handleApiRequest(req, { TARGET: 'dev', IS_COMING_SOON: false, SUPABASE_SECRET_KEY_DEV: 's', ASSETS }, { fetchImpl, jwks: chiavi.jwks, editor: EDITOR, testi, now: () => ORA });
  };
  assert.equal((await prendi('everest', { ruolo: 'utente' })).status, 403);
  assert.equal(chiesti.length, 0);
  const res = await prendi('everest');
  assert.deepEqual([res.status, res.headers.get('Cache-Control'), await res.text()], [200, 'no-store', 'intera']);
  assert.equal(await (await prendi('everest', { righe: [riga({ dati: { foto: { percorso: `${UUID}.heic`, link: 'x' } } })] })).text(), 'in attesa');
  assert.equal(await (await prendi('everest', { righe: [riga({ stato: 'rifiutata', dati: { foto: { percorso: `${UUID}.heic`, link: 'x' } } })] })).text(), 'intera');
  assert.equal((await prendi('hana')).status, 404);
  chiesti.length = 0;
  assert.equal((await prendi('../../quadri')).status, 404);
  assert.equal(chiesti.length, 0);
});

test('a framing is saved as three numbers; another photo starts from its middle', async () => {
  const { stato, m } = await salva('everest', { inquadratura: { cx: 0.25, cy: 0.111111, scala: 1.5, altro: 1 } });
  assert.equal(stato, 201);
  assert.deepEqual(m.scritte[0].dati, { inquadratura: { cx: 0.25, cy: 0.1111, scala: 1.5 } });
  assert.deepEqual((await salva('everest', { inquadratura: { cx: 9, cy: 0, scala: 1 } })).dati.campi, { inquadratura: 'valore' });
  const modifiche = [riga({ mostra: 'in-attesa', dati: { foto: { percorso: 'x' } } }), riga({ mostra: 'in-attesa', dati: { inquadratura: { cx: 0, cy: 0, scala: 2 } } })];
  const [q] = conModifiche(EDITOR, modifiche, { oggi: '2026-12-22', modelloAlt: '{titolo}' });
  assert.equal(q.inquadratura, undefined);
});
