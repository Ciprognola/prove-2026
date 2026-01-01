import { test } from 'node:test';
import assert from 'node:assert/strict';
import capIt from '../data/cap-it.json' with { type: 'json' };
import confineReale from '../data/consegna-confine.json' with { type: 'json' };
import configuratore from '../data/prova/dimmi-configuratore.json' with { type: 'json' };
import tecnicheAltre from '../data/prova/tecniche-altre.json' with { type: 'json' };
import { handleApiRequest } from './contact-handler.mjs';
import { createMemoryRateLimiter } from './api-common.mjs';
import { MAX_ANTEPRIMA_BYTES, MAX_FOTO_BYTES, handleCommissione, vistaDiversa } from './commissione-handler.mjs';
import { ENV_EMAIL, TESTI, conEmail, makeWaitUntil } from './testi-prova.mjs';
import { CASI_TOKEN, USER_ID, chiaviProva, conProfilo } from './account-prova.mjs';

const ORIGIN = 'https://preview.example.workers.dev';
const DEV_SECRET = 'sb_secret_dev_test';
const NOW = Date.UTC(2026, 9, 21, 10, 0, 0);
const UUID = '0b1c2d3e-4f50-4a6b-8c7d-9e0f1a2b3c4d';
const FOTO_PATH = `2026-10/${UUID}.jpg`;
const ANTEPRIMA_PATH = `2026-10/${UUID}-anteprima.jpg`;
const EMAIL = 'maria.rossi@example.com';

const JPEG_HEAD = [0xff, 0xd8, 0xff, 0xe0];
/** A small blob that passes for a JPEG: starts with the SOI marker. */
const jpeg = (size = 800) => new File([new Uint8Array([...JPEG_HEAD, ...new Uint8Array(size)])], 'foto.jpg', { type: 'image/jpeg' });

const RISPOSTE = {
  forma: 'orizzontale',
  misura: 'media',
  foto: true,
  soggetto: 'animale',
  tecnica: 'olio',
  tecnicaAltra: null,
  perChi: 'me',
  messaggio: '',
  dove: 'soggiorno',
  quando: 'unmese',
  data: '',
  cap: '01100',
  comune: 'Viterbo',
  consegna: 'mano',
  estero: false,
  altro: 'Il gatto si chiama Briciola.',
};

const dati = (extra = {}, risposte = {}) => ({
  name: 'Maria Rossi',
  email: EMAIL,
  risposte: { ...RISPOSTE, ...risposte },
  website: '',
  started_at: NOW - 10_000,
  ...extra,
});

function baseEnv(overrides = {}) {
  return { TARGET: 'dev', IS_COMING_SOON: false, SUPABASE_SECRET_KEY_DEV: DEV_SECRET, ...overrides };
}

/**
 * A multipart POST. The length is set by hand, as a browser's would be.
 * `datiRaw` replaces the JSON string; `foto: null` leaves the photo out.
 */
async function richiesta({ dati: d = dati(), datiRaw, foto = jpeg(), anteprima = null, method = 'POST', origin = ORIGIN, ip, contentLength, url = `${ORIGIN}/api/commissione` } = {}) {
  const form = new FormData();
  form.append('dati', datiRaw ?? JSON.stringify(d));
  if (foto) form.append('foto', foto, 'foto.jpg');
  if (anteprima !== null) form.append('anteprima', anteprima);
  const probe = new Request(url, { method: 'POST', body: form });
  const body = await probe.arrayBuffer();
  const headers = { 'Content-Type': probe.headers.get('content-type') };
  if (contentLength !== null) headers['Content-Length'] = String(contentLength ?? body.byteLength);
  if (origin) headers.Origin = origin;
  if (ip) headers['CF-Connecting-IP'] = ip;
  return new Request(url, { method, headers, body: method === 'GET' ? undefined : body });
}

/** A fake Supabase: the count query, the Storage upload and delete, and the insert. */
function makeFetch({ countTotal = 0, uploadOk = true, insertOk = true, throwOnUpload = false, anteprimaUploadOk = true, throwOnAnteprima = false, throwOnInsert = false, throwOnCount = false, conAccount = false } = {}) {
  const calls = [];
  const fetchImpl = async (url, options = {}) => {
    const u = String(url);
    // The question and the guest's profile (0.9-T15) are apart from the calls the tests count.
    if (u.includes('/rpc/')) {
      (calls.rpc ??= []).push([u.split('/rpc/')[1], JSON.parse(options.body)]);
      return new Response(u.endsWith('email_con_account') ? JSON.stringify(conAccount) : null, { status: conAccount === null ? 500 : 200 });
    }
    if (u.includes('/profili_ospite?')) return new Response('[]', { status: 200 });
    calls.push({ url: u, options });
    if (u.includes('select=id')) {
      if (throwOnCount) throw new Error('network down');
      return new Response(null, { status: 200, headers: { 'Content-Range': `0-0/${countTotal}` } });
    }
    if (u.includes('/storage/v1/')) {
      if (options.method === 'DELETE') return new Response(null, { status: 200 });
      if (u.endsWith('-anteprima.jpg')) {
        if (throwOnAnteprima) throw new Error('network down');
        return new Response(null, { status: anteprimaUploadOk ? 200 : 500 });
      }
      if (throwOnUpload) throw new Error('network down');
      return new Response(null, { status: uploadOk ? 200 : 500 });
    }
    if (throwOnInsert) throw new Error('network down');
    return new Response(null, { status: insertOk ? 201 : 500 });
  };
  return { fetchImpl, calls };
}

function deps(overrides = {}) {
  const { fetchImpl, calls } = makeFetch(overrides.fetchOptions);
  return {
    fetchImpl,
    now: () => NOW,
    uuid: () => UUID,
    rateLimiter: overrides.rateLimiter ?? createMemoryRateLimiter({ max: 1000 }),
    configuratore,
    tecnicheAltre: tecnicheAltre.tecniche,
    capData: capIt.cap,
    confine: confineReale.parti,
    calls,
  };
}

const insertOf = (d) => JSON.parse(d.calls.find((c) => c.url.endsWith('/rest/v1/commission_requests') && c.options.method === 'POST').options.body);
const noStore = (res) => assert.equal(res.headers.get('Cache-Control'), 'no-store');

test('201, and the three calls: count, photo upload, insert', async () => {
  const d = deps();
  const res = await handleCommissione(await richiesta(), baseEnv(), d);
  assert.equal(res.status, 201);
  assert.deepEqual(await res.json(), { ok: true });
  noStore(res);
  assert.equal(d.calls.length, 3);

  assert.match(d.calls[0].url, /^https:\/\/aaaaaaaaaaaaaaaaaaaa\.supabase\.co\/rest\/v1\/commission_requests\?select=id&created_at=gte\./);
  assert.equal(d.calls[0].options.headers.Prefer, 'count=exact');

  const upload = d.calls[1];
  assert.equal(upload.url, `https://aaaaaaaaaaaaaaaaaaaa.supabase.co/storage/v1/object/foto-commissioni/${FOTO_PATH}`);
  assert.equal(upload.options.method, 'POST');
  assert.deepEqual(upload.options.headers, { apikey: DEV_SECRET, 'Content-Type': 'image/jpeg', 'x-upsert': 'false' });
  assert.ok(upload.options.body instanceof Blob, 'the photo goes up as the File itself');
  assert.equal(upload.options.body.size, 4 + 800);

  const insert = d.calls[2];
  assert.equal(insert.url, 'https://aaaaaaaaaaaaaaaaaaaa.supabase.co/rest/v1/commission_requests');
  assert.deepEqual(insert.options.headers, { apikey: DEV_SECRET, 'Content-Type': 'application/json', Prefer: 'return=minimal' });
  const row = JSON.parse(insert.options.body);
  assert.equal(row.name, 'Maria Rossi');
  assert.equal(row.email, EMAIL);
  assert.equal(row.tecnica, 'olio');
  assert.equal(row.tecnica_altra, null);
  assert.equal(row.stima_eur, 310); // media orizzontale 250 + olio 60
  assert.equal(row.stima.totale, 310);
  assert.equal(row.stima.da, false);
  assert.equal(row.stima.provvisorio, true);
  assert.equal(row.stima.tela.base, 250);
  assert.equal(row.consegna, 'mano');
  assert.equal(row.cap, '01100');
  assert.equal(row.comune, capIt.cap['01100'][0]);
  assert.equal(row.entro, true);
  assert.equal(row.foto_path, FOTO_PATH);
  assert.equal(row.risposte.altro, 'Il gatto si chiama Briciola.');
  assert.equal('foto' in row.risposte, false);
  assert.equal('comune' in row.risposte, false);
});

const urlOggetto = (percorso) => `https://aaaaaaaaaaaaaaaaaaaa.supabase.co/storage/v1/object/foto-commissioni/${percorso}`;
const anteprimaJpeg = (size = 600) => new File([new Uint8Array([...JPEG_HEAD, ...new Uint8Array(size)])], 'anteprima.jpg', { type: 'image/jpeg' });

test('the preview goes up after the photo with the same uuid, and its path is in the row (D164)', async () => {
  const d = deps();
  const res = await handleCommissione(await richiesta({ anteprima: anteprimaJpeg() }), baseEnv(), d);
  assert.equal(res.status, 201);
  assert.equal(d.calls.length, 4);
  assert.equal(d.calls[1].url, urlOggetto(FOTO_PATH));
  const up = d.calls[2];
  assert.equal(up.url, urlOggetto(ANTEPRIMA_PATH));
  assert.equal(up.options.method, 'POST');
  assert.deepEqual(up.options.headers, { apikey: DEV_SECRET, 'Content-Type': 'image/jpeg', 'x-upsert': 'false' });
  assert.ok(up.options.body instanceof Blob, 'the preview goes up as the File itself');
  assert.equal(up.options.body.size, 4 + 600);
  const row = JSON.parse(d.calls[3].options.body);
  assert.equal(row.foto_path, FOTO_PATH);
  assert.equal(row.anteprima_path, ANTEPRIMA_PATH);
});

test('without a preview: three calls and no anteprima_path in the row', async () => {
  const d = deps();
  const res = await handleCommissione(await richiesta(), baseEnv(), d);
  assert.equal(res.status, 201);
  assert.equal(d.calls.length, 3);
  assert.equal('anteprima_path' in insertOf(d), false);
});

test('an invalid preview (not a JPEG, over 1 MiB, empty, plain text) is ignored: the request is stored without it', async () => {
  const invalidi = [
    new File([new Uint8Array(500)], 'a.jpg', { type: 'image/jpeg' }),
    anteprimaJpeg(MAX_ANTEPRIMA_BYTES), // 4 bytes of marker over the limit
    new File([], 'a.jpg', { type: 'image/jpeg' }),
    'non sono un file',
  ];
  for (const anteprima of invalidi) {
    const d = deps();
    const errori = [];
    const original = console.error;
    console.error = (m) => errori.push(m);
    let res;
    try {
      res = await handleCommissione(await richiesta({ anteprima }), baseEnv(), d);
    } finally {
      console.error = original;
    }
    assert.equal(res.status, 201);
    assert.equal(d.calls.length, 3, 'no preview upload');
    assert.equal('anteprima_path' in insertOf(d), false);
    assert.equal(errori.filter((m) => m.includes('anteprima')).length, 1);
    assert.ok(errori.includes('commissione anteprima scartata'));
  }
});

test('a preview of exactly 1 MiB is accepted', async () => {
  const d = deps();
  const exact = anteprimaJpeg(MAX_ANTEPRIMA_BYTES - 4);
  assert.equal(exact.size, MAX_ANTEPRIMA_BYTES);
  const res = await handleCommissione(await richiesta({ anteprima: exact }), baseEnv(), d);
  assert.equal(res.status, 201);
  assert.equal(insertOf(d).anteprima_path, ANTEPRIMA_PATH);
});

test('a preview upload that fails or throws: the row is stored without it', async () => {
  for (const fetchOptions of [{ anteprimaUploadOk: false }, { throwOnAnteprima: true }]) {
    const d = deps({ fetchOptions });
    const res = await handleCommissione(await richiesta({ anteprima: anteprimaJpeg() }), baseEnv(), d);
    assert.equal(res.status, 201);
    assert.equal('anteprima_path' in insertOf(d), false);
    assert.equal(insertOf(d).foto_path, FOTO_PATH);
  }
});

test('the insert failing deletes the photo and the stored preview', async () => {
  const d = deps({ fetchOptions: { insertOk: false } });
  const res = await handleCommissione(await richiesta({ anteprima: anteprimaJpeg() }), baseEnv(), d);
  assert.equal(res.status, 503);
  const dels = d.calls.filter((c) => c.options.method === 'DELETE').map((c) => c.url);
  assert.deepEqual(dels, [urlOggetto(FOTO_PATH), urlOggetto(ANTEPRIMA_PATH)]);
});

test('the request limit is 4 MiB: a photo of 2.5 MB with a preview of 1 MiB fits', async () => {
  const d = deps();
  const foto = new File([new Uint8Array([...JPEG_HEAD, ...new Uint8Array(MAX_FOTO_BYTES - 4)])], 'foto.jpg', { type: 'image/jpeg' });
  const res = await handleCommissione(await richiesta({ foto, anteprima: anteprimaJpeg(MAX_ANTEPRIMA_BYTES - 4) }), baseEnv(), d);
  assert.equal(res.status, 201);
});

test('the photo’s framing is stored with the answers; a missing one is stored as the centre crop', async () => {
  const framed = deps();
  const inquadratura = { cx: 0.3125, cy: 0.7, scala: 2.5 };
  const res = await handleCommissione(await richiesta({ dati: dati({}, { inquadratura }) }), baseEnv(), framed);
  assert.equal(res.status, 201);
  assert.deepEqual(insertOf(framed).risposte.inquadratura, inquadratura);

  const centred = deps();
  assert.equal((await handleCommissione(await richiesta(), baseEnv(), centred)).status, 201);
  assert.deepEqual(insertOf(centred).risposte.inquadratura, { cx: 0.5, cy: 0.5, scala: 1 });
});

test('a photo shown whole on the canvas (a framing below 1) is stored as given', async () => {
  const d = deps();
  const inquadratura = { cx: 0.5, cy: 0.5, scala: 0.4 };
  assert.equal((await handleCommissione(await richiesta({ dati: dati({}, { inquadratura }) }), baseEnv(), d)).status, 201);
  assert.deepEqual(insertOf(d).risposte.inquadratura, inquadratura);
  const troppo = deps();
  const res = await handleCommissione(await richiesta({ dati: dati({}, { inquadratura: { cx: 0.5, cy: 0.5, scala: 0.05 } }) }), baseEnv(), troppo);
  assert.equal(res.status, 400);
  assert.deepEqual((await res.json()).campi, ['inquadratura']);
});

test('a wrong framing is a 400 "dati" naming the field; nothing is uploaded', async () => {
  const d = deps();
  const res = await handleCommissione(await richiesta({ dati: dati({}, { inquadratura: { cx: 3, cy: 0.5, scala: 1 } }) }), baseEnv(), d);
  assert.equal(res.status, 400);
  const body = await res.json();
  assert.equal(body.errore, 'dati');
  assert.deepEqual(body.campi, ['inquadratura']);
  assert.equal(d.calls.some((c) => c.url.includes('/storage/')), false);
});

test('the stored estimate ignores a price sent in the request', async () => {
  const d = deps();
  const fake = dati({ stima_eur: 1, stima: { totale: 1 }, prezzo: 1 }, { prezzo: 1, stima_eur: 1, totale: 1 });
  const res = await handleCommissione(await richiesta({ dati: fake }), baseEnv(), d);
  assert.equal(res.status, 201);
  const row = insertOf(d);
  assert.equal(row.stima_eur, 310);
  assert.equal(row.stima.totale, 310);
  assert.equal('prezzo' in row.risposte, false);
});

test('the stored entro and comune ignore the browser’s', async () => {
  const d = deps();
  // Milano is far beyond the hand-delivery limit: whatever the browser says, entro is false.
  const fake = dati({ entro: true, comune: 'Viterbo' }, { cap: '20121', comune: 'Viterbo', entro: true, consegna: 'spedizione' });
  const res = await handleCommissione(await richiesta({ dati: fake }), baseEnv(), d);
  assert.equal(res.status, 201);
  const row = insertOf(d);
  assert.equal(row.entro, false);
  assert.equal(row.comune, capIt.cap['20121'][0]);
  assert.notEqual(row.comune, 'Viterbo');
});

test('hand delivery claimed beyond the limit is refused', async () => {
  const d = deps();
  const res = await handleCommissione(await richiesta({ dati: dati({}, { cap: '20121', consegna: 'mano' }) }), baseEnv(), d);
  assert.equal(res.status, 400);
  assert.deepEqual(await res.json(), { ok: false, errore: 'dati', campi: ['consegna'] });
  assert.equal(d.calls.length, 0);
});

test('"mano-straordinaria" beyond the limit is stored', async () => {
  const d = deps();
  const res = await handleCommissione(await richiesta({ dati: dati({}, { cap: '20121', consegna: 'mano-straordinaria' }) }), baseEnv(), d);
  assert.equal(res.status, 201);
  assert.equal(insertOf(d).consegna, 'mano-straordinaria');
});

test('a CAP the data does not know leaves entro and comune null', async () => {
  const d = deps({});
  d.capData = { '01100': capIt.cap['01100'] };
  const res = await handleCommissione(await richiesta({ dati: dati({}, { cap: '99999', consegna: 'spedizione' }) }), baseEnv(), d);
  assert.equal(res.status, 201);
  const row = insertOf(d);
  assert.equal(row.cap, '99999');
  assert.equal(row.comune, null);
  assert.equal(row.entro, null);
});

test('a visitor abroad is stored as "estero", with no CAP', async () => {
  const d = deps();
  const res = await handleCommissione(await richiesta({ dati: dati({}, { estero: true, cap: '', consegna: null, paese: 'FR', citta: 'Lione' }) }), baseEnv(), d);
  assert.equal(res.status, 201);
  const row = insertOf(d);
  assert.equal(row.consegna, 'estero');
  assert.deepEqual([row.risposte.paese, row.risposte.citta], ['FR', 'Lione']);
  assert.equal(row.cap, null);
  assert.equal(row.comune, null);
  assert.equal(row.entro, null);
});

test('another painting method: its id is stored and the fixed surcharge is added', async () => {
  const d = deps();
  const res = await handleCommissione(await richiesta({ dati: dati({}, { tecnica: 'altra', tecnicaAltra: 'gouache' }) }), baseEnv(), d);
  assert.equal(res.status, 201);
  const row = insertOf(d);
  assert.equal(row.tecnica, 'altra');
  assert.equal(row.tecnica_altra, 'gouache');
  assert.equal(row.stima_eur, 350); // 250 + supplementoAltraTecnica 100
});

test('"decidi tu" is stored as the lowest total, with da', async () => {
  const d = deps();
  const res = await handleCommissione(await richiesta({ dati: dati({}, { tecnica: 'decidi' }) }), baseEnv(), d);
  assert.equal(res.status, 201);
  const row = insertOf(d);
  assert.equal(row.stima_eur, 250);
  assert.equal(row.stima.da, true);
});

test('the photo path is <YYYY-MM>/<uuid>.jpg from the clock', async () => {
  const d = deps();
  d.now = () => Date.UTC(2027, 0, 3, 10);
  const res = await handleCommissione(await richiesta({ dati: dati({ started_at: Date.UTC(2027, 0, 3, 10) - 10_000 }, { cap: '01100' }) }), baseEnv(), d);
  assert.equal(res.status, 201);
  assert.equal(insertOf(d).foto_path, `2027-01/${UUID}.jpg`);
});

test('405 for anything but POST', async () => {
  const d = deps();
  const res = await handleCommissione(await richiesta({ method: 'GET' }), baseEnv(), d);
  assert.equal(res.status, 405);
  assert.equal(res.headers.get('Allow'), 'POST');
  noStore(res);
  assert.equal(d.calls.length, 0);
});

test('403 for a foreign Origin', async () => {
  const d = deps();
  const res = await handleCommissione(await richiesta({ origin: 'https://evil.example' }), baseEnv(), d);
  assert.equal(res.status, 403);
  noStore(res);
  assert.equal(d.calls.length, 0);
});

test('a request without an Origin is accepted (same-origin form posts may omit it)', async () => {
  const res = await handleCommissione(await richiesta({ origin: null }), baseEnv(), deps());
  assert.equal(res.status, 201);
});

test('413 over 4 MiB, and without a length', async () => {
  const d = deps();
  const big = await handleCommissione(await richiesta({ contentLength: 4 * 1024 * 1024 + 1 }), baseEnv(), d);
  assert.equal(big.status, 413);
  noStore(big);
  const none = await handleCommissione(await richiesta({ contentLength: null }), baseEnv(), d);
  assert.equal(none.status, 413);
  const exact = await handleCommissione(await richiesta({ contentLength: 4 * 1024 * 1024 }), baseEnv(), d);
  assert.equal(exact.status, 201);
});

test('a body that is not multipart is a 400 "dati"', async () => {
  const req = new Request(`${ORIGIN}/api/commissione`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: ORIGIN, 'Content-Length': '2' },
    body: '{}',
  });
  const res = await handleCommissione(req, baseEnv(), deps());
  assert.equal(res.status, 400);
  assert.equal((await res.json()).errore, 'dati');
});

test('the honeypot gets a success-shaped 201 and nothing is stored', async () => {
  const d = deps();
  const res = await handleCommissione(await richiesta({ dati: dati({ website: 'http://spam.example' }) }), baseEnv(), d);
  assert.equal(res.status, 201);
  assert.deepEqual(await res.json(), { ok: true });
  assert.equal(d.calls.length, 0);
});

test('a too-fast submission, or one without started_at, is dropped the same way', async () => {
  for (const extra of [{ started_at: NOW - 500 }, { started_at: undefined }]) {
    const d = deps();
    const res = await handleCommissione(await richiesta({ dati: dati(extra) }), baseEnv(), d);
    assert.equal(res.status, 201);
    assert.equal(d.calls.length, 0);
  }
});

test('the limiter: 3 per 10 minutes per IP, then 429; another IP is unaffected', async () => {
  const rateLimiter = createMemoryRateLimiter({ max: 3, windowMs: 10 * 60 * 1000 });
  const d = deps({ rateLimiter });
  for (let i = 0; i < 3; i += 1) {
    assert.equal((await handleCommissione(await richiesta({ ip: '1.2.3.4' }), baseEnv(), d)).status, 201);
  }
  const blocked = await handleCommissione(await richiesta({ ip: '1.2.3.4' }), baseEnv(), d);
  assert.equal(blocked.status, 429);
  assert.deepEqual(await blocked.json(), { ok: false, errore: 'troppi' });
  noStore(blocked);
  assert.equal((await handleCommissione(await richiesta({ ip: '5.6.7.8' }), baseEnv(), d)).status, 201);
});

test('the default limiter is 3 per 10 minutes', async () => {
  const d = deps();
  delete d.rateLimiter;
  const ip = '9.9.9.9';
  const statuses = [];
  for (let i = 0; i < 4; i += 1) statuses.push((await handleCommissione(await richiesta({ ip }), baseEnv(), d)).status);
  assert.deepEqual(statuses, [201, 201, 201, 429]);
});

test('400 "dati" with the names of the wrong fields', async () => {
  const d = deps();
  const res = await handleCommissione(await richiesta({ dati: dati({ name: '', email: 'x' }, { forma: 'quadrata', cap: '12' }) }), baseEnv(), d);
  assert.equal(res.status, 400);
  const body = await res.json();
  assert.equal(body.ok, false);
  assert.equal(body.errore, 'dati');
  assert.deepEqual(body.campi.sort(), ['cap', 'email', 'forma', 'name']);
  noStore(res);
  assert.equal(d.calls.length, 0);
});

test('400 "dati" for malformed JSON and for answers that are not an object', async () => {
  for (const options of [{ datiRaw: '{nope' }, { datiRaw: '[]' }, { dati: dati({ risposte: 'x' }) }, { dati: dati({ risposte: null }) }]) {
    const d = deps();
    const res = await handleCommissione(await richiesta(options), baseEnv(), d);
    assert.equal(res.status, 400);
    assert.equal((await res.json()).errore, 'dati');
    assert.equal(d.calls.length, 0);
  }
});

test('400 "dati" for a "dati" part over 16 KiB', async () => {
  const res = await handleCommissione(await richiesta({ dati: dati({}, { altro: 'x'.repeat(17_000) }) }), baseEnv(), deps());
  assert.equal(res.status, 400);
  assert.equal((await res.json()).errore, 'dati');
});

test('400 "foto" when the photo is missing, empty, over 2.5 MB or not a JPEG', async () => {
  const cases = [
    ['missing', null],
    ['empty', new File([], 'foto.jpg', { type: 'image/jpeg' })],
    ['too big', new File([new Uint8Array([...JPEG_HEAD, ...new Uint8Array(MAX_FOTO_BYTES)])], 'foto.jpg', { type: 'image/jpeg' })],
    ['a PNG', new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 0, 0])], 'foto.jpg', { type: 'image/jpeg' })],
    ['text', new File(['ciao'], 'foto.jpg', { type: 'image/jpeg' })],
  ];
  for (const [label, foto] of cases) {
    const d = deps();
    // The too-big case sends more than 3 MiB only if the length is honest; give it room.
    const res = await handleCommissione(await richiesta({ foto, contentLength: 1000 }), baseEnv(), d);
    assert.equal(res.status, 400, label);
    assert.deepEqual(await res.json(), { ok: false, errore: 'foto' }, label);
    noStore(res);
    assert.equal(d.calls.length, 0, label);
  }
});

test('a photo of exactly 2.5 MB is accepted', async () => {
  const foto = new File([new Uint8Array([...JPEG_HEAD, ...new Uint8Array(MAX_FOTO_BYTES - JPEG_HEAD.length)])], 'foto.jpg', { type: 'image/jpeg' });
  const res = await handleCommissione(await richiesta({ foto, contentLength: 1000 }), baseEnv(), deps());
  assert.equal(res.status, 201);
});

test('a "foto" that is plain text, not a file, is refused', async () => {
  const form = new FormData();
  form.append('dati', JSON.stringify(dati()));
  form.append('foto', 'ffd8ff');
  const probe = new Request(`${ORIGIN}/api/commissione`, { method: 'POST', body: form });
  const body = await probe.arrayBuffer();
  const req = new Request(`${ORIGIN}/api/commissione`, {
    method: 'POST',
    headers: { 'Content-Type': probe.headers.get('content-type'), 'Content-Length': String(body.byteLength), Origin: ORIGIN },
    body,
  });
  const res = await handleCommissione(req, baseEnv(), deps());
  assert.equal(res.status, 400);
  assert.equal((await res.json()).errore, 'foto');
});

test('503 "nondisponibile" when the secret key is missing; nothing is called', async () => {
  const d = deps();
  const res = await handleCommissione(await richiesta(), baseEnv({ SUPABASE_SECRET_KEY_DEV: undefined }), d);
  assert.equal(res.status, 503);
  assert.deepEqual(await res.json(), { ok: false, errore: 'nondisponibile' });
  noStore(res);
  assert.equal(d.calls.length, 0);
});

test('prod uses its own project and secret', async () => {
  const d = deps();
  const res = await handleCommissione(await richiesta(), baseEnv({ TARGET: 'prod', SUPABASE_SECRET_KEY_PROD: 'sb_secret_prod' }), d);
  assert.equal(res.status, 201);
  assert.ok(d.calls.every((c) => c.url.startsWith('https://bbbbbbbbbbbbbbbbbbbb.supabase.co/')));
  assert.ok(d.calls.every((c) => c.options.headers.apikey === 'sb_secret_prod'));
});

test('429 when 20 requests came in during the last hour; nothing is uploaded', async () => {
  const d = deps({ fetchOptions: { countTotal: 20 } });
  const res = await handleCommissione(await richiesta(), baseEnv(), d);
  assert.equal(res.status, 429);
  assert.deepEqual(await res.json(), { ok: false, errore: 'troppi' });
  assert.equal(d.calls.length, 1);
  const ok = deps({ fetchOptions: { countTotal: 19 } });
  assert.equal((await handleCommissione(await richiesta(), baseEnv(), ok)).status, 201);
});

test('503 when the upload fails: no insert, nothing to delete', async () => {
  for (const fetchOptions of [{ uploadOk: false }, { throwOnUpload: true }, { throwOnCount: true }]) {
    const d = deps({ fetchOptions });
    const res = await handleCommissione(await richiesta(), baseEnv(), d);
    assert.equal(res.status, 503);
    assert.equal(d.calls.some((c) => c.options.method === 'DELETE'), false);
    assert.equal(d.calls.some((c) => c.url.endsWith('/rest/v1/commission_requests') && c.options.method === 'POST'), false);
  }
});

test('503 when the insert fails, and the uploaded photo is deleted', async () => {
  for (const fetchOptions of [{ insertOk: false }, { throwOnInsert: true }]) {
    const d = deps({ fetchOptions });
    const res = await handleCommissione(await richiesta(), baseEnv(), d);
    assert.equal(res.status, 503);
    assert.deepEqual(await res.json(), { ok: false, errore: 'nondisponibile' });
    const del = d.calls.at(-1);
    assert.equal(del.options.method, 'DELETE');
    assert.equal(del.url, `https://aaaaaaaaaaaaaaaaaaaa.supabase.co/storage/v1/object/foto-commissioni/${FOTO_PATH}`);
    assert.equal(del.options.headers.apikey, DEV_SECRET);
  }
});

test('a cleanup that fails does not change the answer', async () => {
  const { fetchImpl } = makeFetch({ insertOk: false });
  const d = {
    ...deps(),
    fetchImpl: async (url, options) => {
      if (options?.method === 'DELETE') throw new Error('network down');
      return fetchImpl(url, options);
    },
  };
  const res = await handleCommissione(await richiesta(), baseEnv(), d);
  assert.equal(res.status, 503);
});

test('no log line carries the email or the photo path', async () => {
  const lines = [];
  const original = { error: console.error, warn: console.warn, log: console.log, info: console.info };
  for (const level of Object.keys(original)) console[level] = (...args) => lines.push(args.map(String).join(' '));
  try {
    for (const fetchOptions of [{}, { uploadOk: false }, { throwOnUpload: true }, { insertOk: false }, { throwOnInsert: true }, { throwOnCount: true }]) {
      await handleCommissione(await richiesta(), baseEnv(), deps({ fetchOptions }));
    }
  } finally {
    Object.assign(console, original);
  }
  assert.ok(lines.length > 0, 'the failure paths log something');
  for (const line of lines) {
    assert.equal(line.includes(EMAIL), false, line);
    assert.equal(line.includes('Maria'), false, line);
    assert.equal(line.includes(FOTO_PATH), false, line);
    assert.equal(line.includes(UUID), false, line);
    assert.equal(line.includes('.jpg'), false, line);
  }
});

test('the router: /api/commissione is handled, and is a 404 while coming-soon', async () => {
  const d = deps();
  const res = await handleApiRequest(await richiesta(), baseEnv(), d);
  assert.equal(res.status, 201);

  const closed = await handleApiRequest(await richiesta(), baseEnv({ IS_COMING_SOON: true }), d);
  assert.equal(closed.status, 404);
  noStore(closed);
  assert.equal(d.calls.length, 3, 'nothing more was called');

  const other = await handleApiRequest(new Request(`${ORIGIN}/api/altro`, { method: 'POST' }), baseEnv({ IS_COMING_SOON: true }), d);
  assert.equal(other.status, 404);
});

test('every answer carries Cache-Control: no-store', async () => {
  const cases = [
    [await richiesta(), baseEnv(), deps()],
    [await richiesta({ method: 'GET' }), baseEnv(), deps()],
    [await richiesta({ origin: 'https://evil.example' }), baseEnv(), deps()],
    [await richiesta({ contentLength: 10 ** 9 }), baseEnv(), deps()],
    [await richiesta({ dati: dati({ website: 'x' }) }), baseEnv(), deps()],
    [await richiesta({ dati: dati({ name: '' }) }), baseEnv(), deps()],
    [await richiesta({ foto: null }), baseEnv(), deps()],
    [await richiesta(), baseEnv({ SUPABASE_SECRET_KEY_DEV: '' }), deps()],
    [await richiesta(), baseEnv({ IS_COMING_SOON: true }), deps()],
  ];
  for (const [req, env, d] of cases) noStore(await handleCommissione(req, env, d));
});

// ---------------------------------------------------------------------------
// Request email to the artist (0.5-T7, D154)
// ---------------------------------------------------------------------------

function emailDeps(fetchOptions, resendOptions) {
  const base = deps({ fetchOptions });
  const layer = conEmail(base.fetchImpl, resendOptions);
  const w = makeWaitUntil();
  return { d: { ...base, fetchImpl: layer.fetchImpl, waitUntil: w.waitUntil, testi: TESTI }, layer, w };
}
const emailEnv = (extra = {}) => baseEnv({ ...ENV_EMAIL, ...extra });

test('a stored request signs the photo link, then sends one email with it', async () => {
  const { d, layer, w } = emailDeps();
  const res = await handleCommissione(await richiesta(), emailEnv(), d);
  assert.equal(res.status, 201);
  assert.deepEqual(await res.json(), { ok: true });
  await w.settle();
  assert.equal(layer.signs.length, 1);
  assert.equal(layer.signs[0].url, `https://aaaaaaaaaaaaaaaaaaaa.supabase.co/storage/v1/object/sign/foto-commissioni/${FOTO_PATH}`);
  assert.equal(layer.emails.length, 1);
  const { body } = layer.emails[0];
  assert.deepEqual(body.to, ['info@marinaesempio.com']);
  assert.equal(body.reply_to, EMAIL);
  assert.equal(body.subject, 'Nuova richiesta di un quadro da Maria Rossi');
  assert.match(body.text, /Foto di riferimento: https:\/\/aaaaaaaaaaaaaaaaaaaa\.supabase\.co\/storage\/v1\/object\/sign\/foto-commissioni\/x\.jpg\?token=T\n/);
  assert.match(body.text, /Totale: 310 €/);
  assert.match(body.text, /Dentro la zona di consegna a mano\./);
  assert.ok(!body.text.includes(FOTO_PATH), 'the stored path is not in the email');
});

test('a stored preview is signed in parallel with the photo and linked in the email (D164)', async () => {
  const { d, layer, w } = emailDeps();
  const res = await handleCommissione(await richiesta({ anteprima: anteprimaJpeg() }), emailEnv(), d);
  assert.equal(res.status, 201);
  await w.settle();
  assert.deepEqual(layer.signs.map((x) => x.url.split('/sign/foto-commissioni/')[1]).sort(), [ANTEPRIMA_PATH, FOTO_PATH].sort());
  const { text } = layer.emails[0].body;
  assert.match(text, /Anteprima approvata dal cliente: https:\/\/aaaaaaaaaaaaaaaaaaaa\.supabase\.co\/storage\/v1\/object\/sign\//);
  assert.equal(text.split('30 giorni').length - 1, 1);
});

test('a request without a preview says so in the email', async () => {
  const { d, layer, w } = emailDeps();
  await handleCommissione(await richiesta(), emailEnv(), d);
  await w.settle();
  assert.equal(layer.signs.length, 1);
  assert.match(layer.emails[0].body.text, /Anteprima approvata dal cliente: L'anteprima non è arrivata con questa richiesta\./);
});

test('a failed signing still sends the email, without the link', async () => {
  const { d, layer, w } = emailDeps({}, { signOk: false });
  const res = await handleCommissione(await richiesta(), emailEnv(), d);
  assert.equal(res.status, 201);
  await w.settle();
  assert.equal(layer.emails.length, 1);
  assert.match(layer.emails[0].body.text, /il link non è stato creato/);
});

test('no email for a honeypot, a too-fast, an invalid, a cap hit, a failed upload or a failed insert', async () => {
  const cases = [
    [{ dati: dati({ website: 'http://spam' }) }, undefined],
    [{ dati: dati({ started_at: NOW - 100 }) }, undefined],
    [{ dati: dati({}, { forma: 'esagonale' }) }, undefined],
    [{}, { countTotal: 20 }],
    [{}, { uploadOk: false }],
    [{}, { insertOk: false }],
    [{}, { throwOnInsert: true }],
  ];
  for (const [opts, fetchOptions] of cases) {
    const { d, layer, w } = emailDeps(fetchOptions);
    await handleCommissione(await richiesta(opts), emailEnv(), d);
    await w.settle();
    assert.equal(layer.emails.length, 0);
    assert.equal(layer.signs.length, 0);
    assert.equal(w.tasks.length, 0);
  }
  const { d, layer, w } = emailDeps();
  d.rateLimiter = createMemoryRateLimiter({ max: 0 });
  assert.equal((await handleCommissione(await richiesta(), emailEnv(), d)).status, 429);
  await w.settle();
  assert.equal(layer.emails.length, 0);
});

test('no email while coming-soon', async () => {
  const { d, layer, w } = emailDeps();
  const res = await handleApiRequest(await richiesta(), emailEnv({ IS_COMING_SOON: true }), d);
  assert.equal(res.status, 404);
  await w.settle();
  assert.equal(layer.emails.length, 0);
  assert.equal(layer.signs.length, 0);
});

test('without the Resend secrets the request still succeeds and nothing is sent', async () => {
  const { d, layer, w } = emailDeps();
  const orig = console.error;
  console.error = () => {};
  try {
    const res = await handleCommissione(await richiesta(), baseEnv(), d);
    assert.equal(res.status, 201);
    await w.settle();
  } finally {
    console.error = orig;
  }
  assert.equal(layer.emails.length, 0);
  assert.equal(layer.signs.length, 0);
});

test('a Resend error or throw does not change the answer, and the log has no personal data', async () => {
  for (const resendOptions of [{ resendStatus: 500 }, { resendThrows: true }]) {
    const { d, w } = emailDeps({}, resendOptions);
    const lines = [];
    const orig = console.error;
    console.error = (...a) => lines.push(a.join(' '));
    try {
      const res = await handleCommissione(await richiesta(), emailEnv(), d);
      assert.equal(res.status, 201);
      assert.deepEqual(await res.json(), { ok: true });
      await w.settle();
    } finally {
      console.error = orig;
    }
    assert.equal(lines.length, 1);
    assert.match(lines[0], /^email non inviata \((500|errore)\)$/);
  }
});

// ---- 0.6-T6 (D210): an optional token links the commission to the account ----

const prova = await chiaviProva();
for (const [label, opzioniToken, opzioniProfilo, collegata] of CASI_TOKEN) {
  test(`${label}: 201, stored ${collegata ? 'with' : 'without'} utente_id`, async () => {
    const d = deps();
    const req = await richiesta();
    if (opzioniToken) req.headers.set('Authorization', `Bearer ${await prova.token(opzioniToken)}`);
    const res = await handleCommissione(req, baseEnv(), { ...d, jwks: prova.jwks, fetchImpl: conProfilo(d.fetchImpl, opzioniProfilo) });
    assert.equal(res.status, 201);
    const sent = insertOf(d);
    if (collegata) assert.equal(sent.utente_id, USER_ID);
    else assert.equal('utente_id' in sent, false);
  });
}

// ---------------------------------------------------------------------------
// 0.6-T7 (D211): the id made in the browser
// ---------------------------------------------------------------------------

const ID = '5f0e8a52-7c1b-4d0e-9a3f-2b6c4d8e1f90';

/**
 * A fake Supabase that remembers browser ids: the lookup, the count, Storage and
 * `on conflict do nothing`. `gara`: another retry wins between the lookup and the
 * insert. `insert`: 'ok' | 'rifiutato' | 'lancia' (throws); `scrittaComunque`:
 * the row is written although the insert fails. `lookupDopo`: the status of the
 * lookups after the first.
 */
function tabellaConId({ gara = false, countTotal = 0, insert = 'ok', scrittaComunque = false, lookupStatus = 200, lookupDopo = 200 } = {}) {
  const ids = new Set();
  const calls = [];
  let ricerche = 0;
  const fetchImpl = async (url, options = {}) => {
    const u = String(url);
    if (u.includes('/rpc/')) return new Response(u.endsWith('email_con_account') ? 'false' : null, { status: 200 });
    if (u.includes('/profili_ospite?')) return new Response('[]', { status: 200 });
    calls.push({ url: u, options });
    if (u.includes('?id_browser=eq.')) {
      ricerche += 1;
      const id = u.split('eq.')[1].split('&')[0];
      return new Response(JSON.stringify(ids.has(id) ? [{ id: 'riga' }] : []), { status: ricerche === 1 ? lookupStatus : lookupDopo });
    }
    if (u.includes('created_at=gte.')) return new Response(null, { status: 200, headers: { 'Content-Range': `0-0/${countTotal}` } });
    if (u.includes('/storage/v1/')) return new Response(null, { status: 200 });
    const riga = JSON.parse(options.body);
    if (insert !== 'ok') {
      if (scrittaComunque) ids.add(riga.id_browser);
      if (insert === 'lancia') throw new Error('network down');
      return new Response(null, { status: 500 });
    }
    if (!u.includes('on_conflict=id_browser')) return new Response(null, { status: 201 });
    if (gara || ids.has(riga.id_browser)) return new Response('[]', { status: 201 });
    ids.add(riga.id_browser);
    return new Response(JSON.stringify([{ id: 'riga' }]), { status: 201 });
  };
  return { fetchImpl, calls, ids };
}

function depsConId(opzioni) {
  const tabella = tabellaConId(opzioni);
  const layer = conEmail(tabella.fetchImpl);
  const w = makeWaitUntil();
  return { d: { ...deps(), fetchImpl: layer.fetchImpl, waitUntil: w.waitUntil, testi: TESTI }, tabella, layer, w };
}
const conId = async (id = ID, extra = {}) => richiesta({ dati: dati({ id_browser: id }), ...extra });
const metodi = (calls) => calls.map((c) => c.options.method ?? 'GET');
const cancellate = (calls) => calls.filter((c) => c.options.method === 'DELETE').map((c) => c.url.split('/foto-commissioni/')[1]);

async function zitto(fn) {
  const errore = console.error;
  console.error = () => {};
  try {
    return await fn();
  } finally {
    console.error = errore;
  }
}

test('a first send with an id uploads, stores and emails; the same id again is a 201 with no upload, no insert, no second email', async () => {
  const { d, tabella, layer, w } = depsConId();
  const prima = await handleCommissione(await conId(), emailEnv(), d);
  assert.equal(prima.status, 201);
  assert.deepEqual(metodi(tabella.calls), ['GET', 'GET', 'POST', 'POST'], 'lookup, count, upload, insert');
  assert.match(tabella.calls[0].url, /\/commission_requests\?id_browser=eq\.5f0e8a52-7c1b-4d0e-9a3f-2b6c4d8e1f90&select=id&limit=1$/);
  const insert = tabella.calls[3];
  assert.match(insert.url, /\/rest\/v1\/commission_requests\?on_conflict=id_browser&select=id$/);
  assert.equal(insert.options.headers.Prefer, 'resolution=ignore-duplicates,return=representation');
  assert.equal(JSON.parse(insert.options.body).id_browser, ID);

  const seconda = await handleCommissione(await conId(), emailEnv(), d);
  assert.equal(seconda.status, 201);
  assert.deepEqual(await seconda.json(), { ok: true });
  noStore(seconda);
  assert.equal(tabella.calls.length, 5, 'the retry only looks the id up');
  await w.settle();
  assert.equal(layer.emails.length, 1);
});

test('a stored id is answered even when the hourly cap is full', async () => {
  const { d, tabella } = depsConId({ countTotal: 20 });
  tabella.ids.add(ID);
  assert.equal((await handleCommissione(await conId(), emailEnv(), d)).status, 201);
  assert.equal(tabella.calls.length, 1);
});

test('two retries arriving together: 201, the photo and preview just uploaded are deleted, no email', async () => {
  const { d, tabella, layer, w } = depsConId({ gara: true });
  const res = await handleCommissione(await conId(ID, { anteprima: anteprimaJpeg() }), emailEnv(), d);
  assert.equal(res.status, 201);
  assert.deepEqual(cancellate(tabella.calls), [FOTO_PATH, ANTEPRIMA_PATH]);
  await w.settle();
  assert.equal(layer.emails.length, 0);
  assert.equal(layer.signs.length, 0);
});

test('a lookup that fails is a 503 before any upload', async () => {
  const { d, tabella } = depsConId({ lookupStatus: 400 });
  const res = await zitto(async () => handleCommissione(await conId(), emailEnv(), d));
  assert.equal(res.status, 503);
  assert.equal(tabella.calls.length, 1);
});

test('with an id, a failed insert deletes the upload only when the table confirms there is no row', async () => {
  for (const insert of ['rifiutato', 'lancia']) {
    const { d, tabella } = depsConId({ insert });
    assert.equal((await zitto(async () => handleCommissione(await conId(), emailEnv(), d))).status, 503);
    assert.deepEqual(cancellate(tabella.calls), [FOTO_PATH], insert);
  }
});

test('a row written although the insert failed keeps its photo, and so does an unknown outcome', async () => {
  for (const opzioni of [{ insert: 'lancia', scrittaComunque: true }, { insert: 'lancia', lookupDopo: 500 }]) {
    const { d, tabella, layer, w } = depsConId(opzioni);
    assert.equal((await zitto(async () => handleCommissione(await conId(), emailEnv(), d))).status, 503);
    assert.deepEqual(cancellate(tabella.calls), []);
    await w.settle();
    assert.equal(layer.emails.length, 0);
  }
});

test('a malformed id is treated as absent, never refused', async () => {
  for (const male of [ID.toUpperCase(), 'abc', '', 42, null]) {
    const { d, tabella } = depsConId();
    assert.equal((await handleCommissione(await conId(male), emailEnv(), d)).status, 201, String(male));
    assert.deepEqual(metodi(tabella.calls), ['GET', 'POST', 'POST'], String(male));
    assert.ok(!tabella.calls[2].url.includes('on_conflict'), String(male));
    assert.ok(!('id_browser' in JSON.parse(tabella.calls[2].options.body)), String(male));
  }
});

test('without an id the upstream requests are exactly as before', async () => {
  const { d, tabella } = depsConId();
  await handleCommissione(await richiesta(), baseEnv(), d);
  assert.equal(tabella.calls.length, 3);
  const insert = tabella.calls[2];
  assert.equal(insert.url, 'https://aaaaaaaaaaaaaaaaaaaa.supabase.co/rest/v1/commission_requests');
  assert.deepEqual(Object.keys(insert.options), ['method', 'headers', 'body']);
  assert.deepEqual(insert.options.headers, { apikey: DEV_SECRET, 'Content-Type': 'application/json', Prefer: 'return=minimal' });
  assert.deepEqual(Object.keys(JSON.parse(insert.options.body)), ['name', 'email', 'risposte', 'tecnica', 'tecnica_altra', 'stima_eur', 'stima', 'consegna', 'cap', 'comune', 'entro', 'foto_path']);
});

test('what the visitor saw is kept only when the settings have changed since (0.7-T5, D272)', () => {
  const stima = { tela: { larghezzaCm: 70, altezzaCm: 50 }, totale: 290 };
  const uguale = { larghezzaCm: 70, altezzaCm: 50, totale: 290 };
  assert.equal(vistaDiversa(uguale, stima), null);
  assert.deepEqual(vistaDiversa({ ...uguale, totale: 250, altro: 'x' }, stima), { ...uguale, totale: 250 });
  assert.deepEqual(vistaDiversa({ ...uguale, altezzaCm: 60 }, stima), { ...uguale, altezzaCm: 60 });
  for (const vista of [undefined, null, 5, {}, { ...uguale, totale: '1' }, { ...uguale, totale: -1 }, { ...uguale, larghezzaCm: 1e9 }]) assert.equal(vistaDiversa(vista, stima), null);
});

// ---- 0.9-T15 (D373): an account for every request, as in the cart ----

test('signed out with an email that has an account: 409 `accesso`, no photo uploaded, nothing stored, no email', async () => {
  const { d, layer, w } = emailDeps({ conAccount: true });
  const res = await handleCommissione(await richiesta(), emailEnv(), d);
  assert.equal(res.status, 409);
  assert.deepEqual(await res.json(), { ok: false, errore: 'accesso' });
  await w.settle();
  assert.deepEqual(d.calls.map((c) => c.options.method ?? 'GET'), ['GET'], 'only the count');
  assert.equal(layer.emails.length, 0);
});

test('a new email becomes a guest with an account; signed in, or with an email that has one, nobody does', async () => {
  const { d, w } = emailDeps();
  assert.equal((await handleCommissione(await richiesta(), emailEnv(), d)).status, 201);
  await w.settle();
  assert.deepEqual(d.calls.rpc, [['email_con_account', { p_email: EMAIL }], ['registra_ospite', { p_email: EMAIL, p_nome: 'Maria Rossi' }]]);

  const prova = await chiaviProva();
  const dentro = emailDeps({ conAccount: true });
  const req = await richiesta();
  req.headers.set('Authorization', `Bearer ${await prova.token()}`);
  assert.equal((await handleCommissione(req, emailEnv(), { ...dentro.d, jwks: prova.jwks, fetchImpl: conProfilo(dentro.d.fetchImpl) })).status, 201);
  await dentro.w.settle();
  assert.equal(dentro.d.calls.rpc, undefined);
  assert.equal(insertOf(dentro.d).email, 'maria@example.com', 'the email of the account, whatever the form says');
  assert.equal(insertOf(dentro.d).utente_id, USER_ID);
});

test('signed in there is nothing to type: a quick send is stored, signed out it is dropped as a script', async () => {
  const prova = await chiaviProva();
  for (const conToken of [true, false]) {
    const { d } = emailDeps();
    const req = await richiesta({ dati: dati({ started_at: NOW - 500 }) });
    if (conToken) req.headers.set('Authorization', `Bearer ${await prova.token()}`);
    assert.equal((await handleCommissione(req, emailEnv(), { ...d, jwks: prova.jwks, fetchImpl: conProfilo(d.fetchImpl) })).status, 201);
    assert.equal(d.calls.some((c) => c.url.endsWith('/rest/v1/commission_requests')), conToken);
  }
});

test('a send with nobody at the form is stored, and its answer does not say the email is known', async () => {
  const risposte = [];
  for (const conAccount of [true, false]) {
    const { d, w } = emailDeps({ conAccount });
    const res = await handleCommissione(await richiesta({ dati: dati({ differita: true }) }), emailEnv(), d);
    risposte.push([res.status, await res.text()]);
    await w.settle();
    assert.ok(insertOf(d));
    assert.deepEqual(d.calls.rpc.map(([nome]) => nome), ['registra_ospite']);
  }
  assert.deepEqual(risposte[0], risposte[1]);
});

test('when the account cannot be looked up nothing is stored: 503, and the browser tries again', async () => {
  const { d } = emailDeps({ conAccount: null });
  assert.equal((await zitto(async () => handleCommissione(await richiesta(), emailEnv(), d))).status, 503);
  assert.equal(d.calls.length, 1);
});
