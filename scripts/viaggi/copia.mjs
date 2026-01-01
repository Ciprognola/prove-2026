// A full copy of the site on this computer, to try the journeys of docs/journeys.md on (0.9.6).
// Real: the built pages (`npm run build` first), the Worker's code, every migration on a Postgres of
// its own, PostgREST. Simulated: Supabase Auth and storage, Resend, GitHub. No email leaves, nothing
// outside this computer is reached.
//
//   const copia = await avviaCopia({ numero: 1 });   // several can run side by side
//   copia.origine, copia.posta, copia.q(sql, valori), copia.passa({ ore: 72 }), copia.giro(), copia.chiudi()
//
// Needs the Postgres programs (PG_BIN) and PostgREST (POSTGREST, or found in /nix/store).
import { execFileSync, spawn } from 'node:child_process';
import { createHash, createHmac, randomBytes, randomUUID } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair } from 'jose';
import pg from 'pg';
import { componi } from '../../src/lib/account.mjs';
import { parseCopy } from '../../src/lib/copy-parse.mjs';
import { SUPABASE_PUBBLICO } from '../../src/lib/supabase-pubblico.mjs';
import { modelli } from '../email-accesso.mjs';

const RADICE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const PG_BIN = process.env.PG_BIN ?? '/usr/lib/postgresql/16/bin';
const PG_CARTELLA = '/tmp/viaggi-postgres';
const PG_PORTA = 55432;
const SEGRETO_JWT = 'solo-per-la-copia-su-questo-computer-0123456789';
const SEGRETA = 'chiave-segreta-della-copia';
/** With `daSola`: where the copy itself answers for Supabase, and the script that keeps a page's errors. */
const SUPABASE_QUI = '/supabase-della-copia';
const ERRORI_QUI = '/errori-della-copia.js';
export const { url: SUPABASE, chiave: PUBBLICA } = SUPABASE_PUBBLICO.dev;
export const EMAIL_MARINA = 'marina@prova.test';
export const EMAIL_PAPA = 'papa@prova.test';
export const PASSWORD = 'acquerello-2026';
const TIPI = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.png': 'image/png', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.woff': 'font/woff', '.xml': 'application/xml', '.txt': 'text/plain; charset=utf-8', '.wasm': 'application/wasm', '.mp4': 'video/mp4', '.mp3': 'audio/mpeg', '.vtt': 'text/vtt' };

// ---- Postgres ----

const comePostgres = (programma, argomenti) => execFileSync('su', ['postgres', '-s', '/bin/sh', '-c', [path.join(PG_BIN, programma), ...argomenti].map((a) => `'${a}'`).join(' ')], { stdio: 'pipe' });
const collega = (database) => new pg.Client({ host: '127.0.0.1', port: PG_PORTA, user: 'postgres', database });

/** The server and the model database with every migration; made once, then copied for each journey. */
export async function preparaPostgres() {
  if (!existsSync(path.join(PG_CARTELLA, 'PG_VERSION'))) comePostgres('initdb', ['-D', PG_CARTELLA, '-A', 'trust', '-E', 'UTF8']);
  try {
    comePostgres('pg_ctl', ['-D', PG_CARTELLA, 'status']);
  } catch {
    comePostgres('pg_ctl', ['-D', PG_CARTELLA, '-w', '-l', `${PG_CARTELLA}/registro.txt`, '-o', `-p ${PG_PORTA} -c fsync=off -k /tmp`, 'start']);
  }
  const admin = collega('postgres');
  await admin.connect();
  for (const [ruolo, opzioni] of [['anon', 'nologin noinherit'], ['authenticated', 'nologin noinherit'], ['service_role', 'nologin noinherit bypassrls'], ['authenticator', 'login noinherit']]) {
    if ((await admin.query('select 1 from pg_roles where rolname = $1', [ruolo])).rowCount === 0) await admin.query(`create role ${ruolo} ${opzioni}`);
  }
  await admin.query('grant anon, authenticated, service_role to authenticator');
  await admin.query('drop database if exists modello with (force)');
  await admin.query('create database modello');
  await admin.end();
  const db = collega('modello');
  await db.connect();
  await db.query(`
    create schema auth;
    create table auth.users (id uuid primary key, email text unique, email_confirmed_at timestamptz, encrypted_password text,
      raw_app_meta_data jsonb not null default '{}', raw_user_meta_data jsonb not null default '{}', created_at timestamptz default now(), last_sign_in_at timestamptz);
    create schema storage;
    create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
    grant usage on schema public to anon, authenticated, service_role;
    alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
    alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
    alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
  `);
  const migrazioni = path.join(RADICE, 'supabase/migrations');
  for (const file of readdirSync(migrazioni).sort()) await db.query(readFileSync(path.join(migrazioni, file), 'utf8'));
  await db.end();
}

function trovaPostgrest() {
  if (process.env.POSTGREST) return process.env.POSTGREST;
  const cartella = existsSync('/nix/store') && readdirSync('/nix/store').find((f) => /-postgrest-[\d.]+-bin$/.test(f));
  if (!cartella) throw new Error('PostgREST is missing: set POSTGREST');
  return path.join('/nix/store', cartella, 'bin/postgrest');
}

// ---- The simulated Supabase Auth ----

const impronta = (password) => createHash('sha256').update(password).digest('hex');
const json = (stato, corpo) => new Response(corpo === null ? null : JSON.stringify(corpo), { status: stato, headers: { 'Content-Type': 'application/json' } });

function creaAuth({ q, firma, spedisci }) {
  /** token_hash → { id, tipo }, and refresh token → { id, amr }; both work once. */
  const link = new Map();
  const rinnovi = new Map();
  const testi = parseCopy(readFileSync(path.join(RADICE, 'docs/copy-it.md'), 'utf8'));
  const [conferma, recupero] = modelli(testi, 'dev');
  const una = async (sql, valori) => (await q(sql, valori))[0] ?? null;
  const perEmail = (email) => una('select * from auth.users where email = $1', [String(email).trim().toLowerCase()]);
  const perId = (id) => una('select * from auth.users where id = $1', [id]);
  const mostra = (u) => ({
    id: u.id, aud: 'authenticated', role: 'authenticated', email: u.email, email_confirmed_at: u.email_confirmed_at, confirmed_at: u.email_confirmed_at,
    app_metadata: { provider: 'email', providers: ['email'], ...u.raw_app_meta_data }, user_metadata: u.raw_user_meta_data, identities: [{ id: u.id, provider: 'email' }], created_at: u.created_at,
  });
  const errore = (stato, codice, msg = codice) => json(stato, { code: stato, error_code: codice, msg });
  const scrivi = (tipo, u, dove) => {
    const hash = randomBytes(28).toString('hex');
    link.set(hash, { id: u.id, tipo });
    const { oggetto, html } = tipo === 'email' ? conferma : recupero;
    const valori = { '.Data.nome': u.raw_user_meta_data?.nome ?? '', '.RedirectTo': dove, '.TokenHash': hash };
    const pieno = html.replace(/\{\{ (\S+) \}\}/g, (_, v) => valori[v] ?? '');
    spedisci({ to: [u.email], subject: componi(oggetto, {}), html: pieno, da: 'Supabase' });
  };
  const sessione = async (u, metodo) => {
    await q('update auth.users set last_sign_in_at = now() where id = $1', [u.id]);
    const utente = mostra(u);
    const access_token = await firma({ email: u.email, app_metadata: utente.app_metadata, user_metadata: utente.user_metadata, role: 'authenticated', amr: [{ method: metodo, timestamp: Math.floor(Date.now() / 1000) }], session_id: randomUUID() }, u.id);
    const refresh_token = randomBytes(9).toString('hex');
    rinnovi.set(refresh_token, { id: u.id, metodo });
    return json(200, { access_token, token_type: 'bearer', expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, refresh_token, user: utente });
  };
  const chiudiSessioni = (id) => {
    for (const [token, s] of rinnovi) if (s.id === id) rinnovi.delete(token);
  };
  const cambia = async (u, corpo, { admin }) => {
    if (corpo.password !== undefined) {
      if (corpo.password.length < 8) return errore(422, 'weak_password');
      if (!admin && impronta(corpo.password) === u.encrypted_password) return errore(422, 'same_password');
      await q('update auth.users set encrypted_password = $2 where id = $1', [u.id, impronta(corpo.password)]);
      if (admin) chiudiSessioni(u.id);
    }
    if (corpo.email_confirm) await q('update auth.users set email_confirmed_at = coalesce(email_confirmed_at, now()) where id = $1', [u.id]);
    // As GoTrue: the keys sent are merged, a null one is taken away.
    if (admin && corpo.app_metadata) await q('update auth.users set raw_app_meta_data = jsonb_strip_nulls(raw_app_meta_data || $2) where id = $1', [u.id, corpo.app_metadata]);
    const dati = corpo.user_metadata ?? corpo.data;
    if (dati) await q('update auth.users set raw_user_meta_data = jsonb_strip_nulls(raw_user_meta_data || $2) where id = $1', [u.id, dati]);
    return json(200, mostra(await perId(u.id)));
  };

  return async function auth(request, url, chi) {
    const rotta = `${request.method} ${url.pathname.slice('/auth/v1'.length)}`;
    const corpo = ['POST', 'PUT'].includes(request.method) ? JSON.parse((await request.text()) || '{}') : {};
    const dove = url.searchParams.get('redirect_to') ?? corpo.redirect_to ?? '';
    const admin = /^(\w+) \/admin\/users\/?([\w-]*)$/.exec(rotta);
    if (admin) {
      if (chi !== 'service_role') return errore(403, 'not_admin');
      if (admin[1] === 'POST') {
        if (await perEmail(corpo.email)) return errore(422, 'email_exists');
        if ((corpo.password ?? '').length < 8) return errore(422, 'weak_password');
        const u = await una('insert into auth.users (id, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data) values ($1, $2, $3, case when $4 then now() end, $5, $6) returning *', [randomUUID(), corpo.email.trim().toLowerCase(), impronta(corpo.password), corpo.email_confirm === true, corpo.app_metadata ?? {}, corpo.user_metadata ?? {}]);
        return json(200, mostra(u));
      }
      const u = await perId(admin[2]);
      if (!u) return errore(404, 'user_not_found');
      if (admin[1] === 'GET') return json(200, mostra(u));
      if (admin[1] === 'PUT') return cambia(u, corpo, { admin: true });
      if (admin[1] === 'DELETE') {
        await q('delete from auth.users where id = $1', [u.id]);
        chiudiSessioni(u.id);
        return json(200, {});
      }
    }
    if (rotta === 'POST /signup') {
      const c = await perEmail(corpo.email);
      if (corpo.password.length < 8) return errore(422, 'weak_password');
      // An address already confirmed gets an answer that looks the same, and no email.
      if (c?.email_confirmed_at) return json(200, { ...mostra(c), id: randomUUID(), identities: [] });
      const u = c ?? (await una('insert into auth.users (id, email, encrypted_password, raw_user_meta_data) values ($1, $2, $3, $4) returning *', [randomUUID(), corpo.email.trim().toLowerCase(), impronta(corpo.password), corpo.data ?? {}]));
      scrivi('email', u, dove);
      return json(200, mostra(u));
    }
    if (rotta === 'POST /resend') {
      const u = await perEmail(corpo.email);
      if (u && !u.email_confirmed_at) scrivi('email', u, dove);
      return json(200, {});
    }
    if (rotta === 'POST /recover') {
      const u = await perEmail(corpo.email);
      if (u) scrivi('recovery', u, dove);
      return json(200, {});
    }
    if (rotta === 'POST /verify') {
      const trovato = link.get(corpo.token_hash);
      const u = trovato && trovato.tipo === corpo.type ? await perId(trovato.id) : null;
      if (!u) return errore(403, 'otp_expired', 'Email link is invalid or has expired');
      link.delete(corpo.token_hash);
      await q('update auth.users set email_confirmed_at = coalesce(email_confirmed_at, now()) where id = $1', [u.id]);
      return sessione(await perId(u.id), 'otp');
    }
    if (rotta === 'POST /token' && url.searchParams.get('grant_type') === 'password') {
      const u = await perEmail(corpo.email);
      if (!u || u.encrypted_password !== impronta(corpo.password)) return errore(400, 'invalid_credentials', 'Invalid login credentials');
      if (!u.email_confirmed_at) return errore(400, 'email_not_confirmed', 'Email not confirmed');
      return sessione(u, 'password');
    }
    if (rotta === 'POST /token') {
      const s = rinnovi.get(corpo.refresh_token);
      const u = s && (await perId(s.id));
      if (!u) return errore(400, 'refresh_token_not_found', 'Invalid Refresh Token');
      rinnovi.delete(corpo.refresh_token);
      return sessione(u, s.metodo);
    }
    const utente = chi?.sub ? await perId(chi.sub) : null;
    if (rotta === 'POST /logout') {
      if (utente && url.searchParams.get('scope') !== 'local') chiudiSessioni(utente.id);
      return json(204, null);
    }
    if (rotta.endsWith(' /user')) {
      if (!utente) return errore(403, 'user_not_found');
      return request.method === 'PUT' ? cambia(utente, corpo, { admin: false }) : json(200, mostra(utente));
    }
    return errore(404, 'not_found', rotta);
  };
}

// ---- The simulated storage ----

function creaStorage() {
  const file = new Map();
  return {
    file,
    async rispondi(request, url) {
      const via = url.pathname.slice('/storage/v1/object/'.length);
      if (via.startsWith('sign/')) {
        const nome = via.slice(5);
        if (request.method === 'POST') return file.has(nome) ? json(200, { signedURL: `/object/sign/${nome}?token=copia` }) : json(400, { error: 'not_found' });
        const f = file.get(nome);
        return f ? new Response(f.dati, { headers: { 'Content-Type': f.tipo } }) : json(400, { error: 'not_found' });
      }
      if (via.startsWith('list/')) {
        const bucket = via.slice(5);
        const { prefix = '' } = await request.json();
        const righe = [...file].filter(([n]) => n.startsWith(`${bucket}/${prefix}`)).map(([n, f]) => ({ name: n.slice(bucket.length + 1), id: n, created_at: f.il, updated_at: f.il, metadata: { size: f.dati.length } }));
        return json(200, righe);
      }
      if (request.method === 'DELETE') {
        const corpo = await request.text();
        const nomi = corpo ? JSON.parse(corpo).prefixes.map((p) => `${via}/${p}`) : [via];
        for (const n of nomi) file.delete(n);
        return json(200, nomi.map((name) => ({ name })));
      }
      if (request.method === 'GET') {
        const f = file.get(via);
        return f ? new Response(f.dati, { headers: { 'Content-Type': f.tipo } }) : json(400, { error: 'not_found' });
      }
      if (file.has(via) && request.headers.get('x-upsert') !== 'true') return json(400, { statusCode: '409', error: 'Duplicate' });
      file.set(via, { dati: Buffer.from(await request.arrayBuffer()), tipo: request.headers.get('content-type') ?? '', il: new Date().toISOString() });
      return json(200, { Key: via });
    },
  };
}

// ---- The site's pages, as Cloudflare serves them ----

function intestazioniPagine(DIST) {
  const righe = readFileSync(path.join(DIST, '_headers'), 'utf8').split('\n').filter((r) => r.startsWith('  '));
  return righe.map((r) => [r.slice(2, r.indexOf(':')), r.slice(r.indexOf(':') + 2)]);
}

function fileDi(DIST, pathname) {
  const f = path.join(DIST, path.normalize(decodeURIComponent(pathname)));
  if (!f.startsWith(DIST)) return null;
  if (existsSync(f) && statSync(f).isFile()) return f;
  const indice = path.join(f, 'index.html');
  return existsSync(indice) ? indice : null;
}

/**
 * `radice`: the folder of the built site, this one or a variant (varianti.mjs).
 * `daSola`: for browsers whose calls to Supabase cannot be caught (altri-browser.mjs); the copy answers them itself.
 * `ctx.waitUntil` keeps what the Worker does after its answer.
 */
export async function avviaCopia({ numero = 0, muto = true, radice = RADICE, daSola = false } = {}) {
  const DIST = path.join(radice, 'dist');
  const filePagina = (pathname) => fileDi(DIST, pathname);
  const base = `viaggi_${numero}`;
  const porte = { sito: 4500 + numero, rest: 4700 + numero };
  const admin = collega('postgres');
  await admin.connect();
  await admin.query(`drop database if exists ${base} with (force)`);
  await admin.query(`create database ${base} template modello`);
  const db = new pg.Pool({ host: '127.0.0.1', port: PG_PORTA, user: 'postgres', database: base, max: 4 });
  db.on('error', () => {});
  const q = async (sql, valori) => (await db.query(sql, valori)).rows;

  const rest = spawn(trovaPostgrest(), [], {
    env: { PGRST_DB_URI: `postgres://authenticator@127.0.0.1:${PG_PORTA}/${base}`, PGRST_DB_SCHEMAS: 'public', PGRST_DB_ANON_ROLE: 'anon', PGRST_JWT_SECRET: SEGRETO_JWT, PGRST_SERVER_PORT: String(porte.rest), PGRST_SERVER_HOST: '127.0.0.1', PGRST_LOG_LEVEL: 'error', PGRST_DB_POOL: '6', PATH: process.env.PATH, LANG: 'C.UTF-8' },
    stdio: muto ? 'ignore' : 'inherit',
  });
  const hs256 = (ruolo) => {
    const parti = [{ alg: 'HS256', typ: 'JWT' }, { role: ruolo }].map((p) => Buffer.from(JSON.stringify(p)).toString('base64url')).join('.');
    return `${parti}.${createHmac('sha256', SEGRETO_JWT).update(parti).digest('base64url')}`;
  };
  const gettoni = { anon: hs256('anon'), service_role: hs256('service_role') };

  const { privateKey, publicKey } = await generateKeyPair('ES256');
  const jwk = { ...(await exportJWK(publicKey)), kid: 'copia', alg: 'ES256', use: 'sig' };
  const firma = (dati, sub) => new SignJWT(dati).setProtectedHeader({ alg: 'ES256', kid: 'copia' }).setSubject(sub).setIssuer(`${SUPABASE}/auth/v1`).setAudience('authenticated').setIssuedAt().setExpirationTime('1h').sign(privateKey);

  /** Every email, oldest first: { a, oggetto, testo, html, link }. */
  const posta = [];
  const spedisci = (e) => {
    const html = e.html ?? '';
    const link = [...`${html} ${e.text ?? ''}`.matchAll(/https?:\/\/[^\s"<>]+/g)].map((m) => m[0].replaceAll('&amp;', '&'));
    posta.push({ a: [e.to].flat()[0], oggetto: e.subject, testo: e.text ?? '', html, link: [...new Set(link)], il: new Date(), dati: e });
  };
  const auth = creaAuth({ q, firma, spedisci });
  const storage = creaStorage();
  const avviate = [];
  /** What is out of order now, for the journeys about failures: 'posta', 'database', 'auth', 'storage', 'github'. */
  const guasti = new Set();
  const guasto = () => json(503, { message: 'out of order' });

  /** Supabase, asked by the Worker or by the browser. */
  async function supabase(request) {
    const url = new URL(request.url);
    const chiave = request.headers.get('apikey');
    const portato = /^Bearer (\S+)$/.exec(request.headers.get('authorization') ?? '')?.[1];
    let chi = chiave === SEGRETA ? 'service_role' : null;
    if (portato?.split('.').length === 3) chi = JSON.parse(Buffer.from(portato.split('.')[1], 'base64url').toString());
    if (url.pathname.endsWith('/jwks.json')) return json(200, { keys: [jwk] });
    if (url.pathname.startsWith('/auth/v1/')) return guasti.has('auth') ? guasto() : auth(request, url, chi);
    if (url.pathname.startsWith('/storage/v1/')) return guasti.has('storage') ? guasto() : storage.rispondi(request, url);
    if (guasti.has('database')) return guasto();
    const headers = new Headers(request.headers);
    for (const h of ['host', 'content-length', 'connection']) headers.delete(h);
    headers.set('authorization', `Bearer ${chi === 'service_role' ? gettoni.service_role : gettoni.anon}`);
    const corpo = ['GET', 'HEAD'].includes(request.method) ? undefined : await request.arrayBuffer();
    return fetch(`http://127.0.0.1:${porte.rest}${url.pathname.slice('/rest/v1'.length)}${url.search}`, { method: request.method, headers, body: corpo });
  }

  /** What the Worker reaches outside itself. */
  async function fetchImpl(dove, opzioni) {
    const request = new Request(dove, opzioni);
    const url = new URL(request.url);
    if (url.origin === SUPABASE) return supabase(request);
    if (url.hostname === 'api.resend.com') {
      if (guasti.has('posta')) return guasto();
      const corpo = await request.json();
      for (const e of [corpo].flat()) spedisci(e);
      return json(200, Array.isArray(corpo) ? { data: corpo.map(() => ({ id: randomUUID() })) } : { id: randomUUID() });
    }
    if (url.hostname === 'api.github.com') {
      if (guasti.has('github')) return guasto();
      avviate.push(url.pathname);
      return new Response(null, { status: 204 });
    }
    throw new Error(`the copy does not reach ${url.origin}`);
  }

  const richiedi = createRequire(import.meta.url);
  const [{ handleApiRequest }, ambiente, catalogo, { togliFotoScadute }, { mandaTutto }, { TESTI }] = await Promise.all(
    ['contact-handler', 'env-target.generated', 'catalogo.generated', 'foto-scadute', 'novita', 'testi.generated'].map((f) => import(pathToFileURL(path.join(radice, `src/worker/${f}.mjs`)))),
  );
  const dopo = new Set();
  const env = {
    TARGET: 'dev', IS_COMING_SOON: false, PRINCIPALE: true, BUILD_SHA: ambiente.BUILD_SHA, BUILD_DATA: ambiente.BUILD_DATA,
    SUPABASE_SECRET_KEY_DEV: SEGRETA, RESEND_API_KEY: 'copia', EMAIL_ARTISTA: EMAIL_MARINA, GITHUB_TOKEN_CONTENUTI: 'copia',
    ASSETS: { fetch: async (u) => { const f = filePagina(new URL(u).pathname); return f ? new Response(readFileSync(f)) : new Response(null, { status: 404 }); } },
  };
  const deps = {
    fetchImpl, jwks: createLocalJWKSet({ keys: [jwk] }),
    catalogo: catalogo.CATALOGO, quadri: catalogo.QUADRI, pagine: catalogo.PAGINE_DIARIO, editor: catalogo.EDITOR, diario: catalogo.DIARIO,
    capData: richiedi('../../src/data/cap-it.json').cap, confine: richiedi('../../src/data/consegna-confine.json').parti,
    testi: TESTI, manda: mandaTutto, togliFoto: togliFotoScadute,
    waitUntil: (p) => { dopo.add(p); p.finally(() => dopo.delete(p)).catch(() => {}); },
  };
  const api = (request) => handleApiRequest(request, env, deps);

  const intestazioni = intestazioniPagine(DIST);
  const origine = `http://localhost:${porte.sito}`;
  /** Every call to /api/* of the visitors: { metodo, via, stato }. */
  const chiamate = [];
  /** Every page and file asked for. */
  const pagine = [];
  /** Rules for the journeys about bad connections and new versions: { via: RegExp, ritardo?, stato?, risponde?: a JSON answer, cambia?: (testo) => testo }. */
  const regole = [];
  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url, origine);
      const regola = regole.findLast((r) => r.via.test(url.pathname));
      if (regola?.ritardo) await new Promise((r) => setTimeout(r, regola.ritardo));
      if (regola?.risponde) return res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(regola.risponde));
      if (regola?.stato) return res.writeHead(regola.stato).end();
      if (daSola && url.pathname === ERRORI_QUI) {
        return res.writeHead(200, { 'Content-Type': 'text/javascript' }).end("for (const n of ['error', 'unhandledrejection']) addEventListener(n, (e) => { sessionStorage.setItem('errori-della-copia', (sessionStorage.getItem('errori-della-copia') ?? '') + location.pathname + ' ' + (e.message ?? e.reason) + '\\n'); });");
      }
      if (daSola && url.pathname.startsWith(SUPABASE_QUI)) {
        const pezzi = [];
        for await (const p of req) pezzi.push(p);
        const risposta = await supabase(new Request(SUPABASE + url.pathname.slice(SUPABASE_QUI.length) + url.search, { method: req.method, headers: new Headers(Object.entries(req.headers)), body: ['GET', 'HEAD'].includes(req.method) ? undefined : Buffer.concat(pezzi) }));
        res.writeHead(risposta.status, Object.fromEntries(risposta.headers));
        return res.end(Buffer.from(await risposta.arrayBuffer()));
      }
      if (url.pathname.startsWith('/api/') && !filePagina(url.pathname)) {
        const pezzi = [];
        for await (const p of req) pezzi.push(p);
        const headers = new Headers(Object.entries(req.headers).filter(([n]) => !n.startsWith(':')));
        // Each visitor has a connection of its own, as on Cloudflare.
        headers.set('CF-Connecting-IP', req.headers['x-prova-ip'] ?? '203.0.113.7');
        const request = new Request(url, { method: req.method, headers, body: ['GET', 'HEAD'].includes(req.method) ? undefined : Buffer.concat(pezzi) });
        const risposta = await api(request);
        chiamate.push({ metodo: req.method, via: url.pathname, stato: risposta.status });
        res.writeHead(risposta.status, Object.fromEntries(risposta.headers));
        res.end(Buffer.from(await risposta.arrayBuffer()));
        return;
      }
      if (url.pathname === '/') return res.writeHead(302, { Location: `/home${url.search}` }).end();
      const f = filePagina(url.pathname);
      // `auto-trailing-slash`: a folder's page answers with the slash.
      if (f?.endsWith('index.html') && !url.pathname.endsWith('/')) return res.writeHead(307, { Location: `${url.pathname}/${url.search}` }).end();
      const pagina = f ?? path.join(DIST, '404.html');
      let dati = regola?.cambia ? Buffer.from(regola.cambia(readFileSync(pagina, 'utf8'))) : readFileSync(pagina);
      if (daSola && /\.(html|m?js)$/.test(pagina)) dati = Buffer.from(dati.toString().replaceAll(SUPABASE, origine + SUPABASE_QUI).replace('<head>', `<head><script src="${ERRORI_QUI}"></script>`));
      pagine.push(url.pathname);
      const testa = Object.fromEntries([...intestazioni, ['Content-Type', TIPI[path.extname(pagina)] ?? 'application/octet-stream'], ['ETag', `"${createHash('md5').update(dati).digest('hex')}"`], ['Accept-Ranges', 'bytes'], ['Cache-Control', 'public, max-age=0, must-revalidate']]);
      const tratto = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? '');
      if (f && tratto) {
        const da = Number(tratto[1] || 0);
        const a = Math.min(Number(tratto[2] || dati.length - 1), dati.length - 1);
        return res.writeHead(206, { ...testa, 'Content-Range': `bytes ${da}-${a}/${dati.length}` }).end(dati.subarray(da, a + 1));
      }
      if (f && req.headers['if-none-match'] === testa.ETag) return res.writeHead(304, testa).end();
      res.writeHead(f ? 200 : 404, testa).end(dati);
    } catch (errore) {
      console.error('copia:', errore);
      if (!res.headersSent) res.writeHead(500);
      res.end();
    }
  });
  await new Promise((fatto) => server.listen(porte.sito, fatto));
  for (let i = 0; ; i += 1) {
    const pronta = await fetch(`http://127.0.0.1:${porte.rest}/`).then((r) => r.ok, () => false);
    if (pronta) break;
    if (i > 100) throw new Error('PostgREST does not start');
    await new Promise((r) => setTimeout(r, 100));
  }

  const copia = {
    origine, posta, q, storage, guasti, avviate, chiamate, pagine, regole, supabase, api, env,
    /** Waits for what the Worker does after answering: emails, mostly. */
    async finito() {
      while (dopo.size > 0) await Promise.allSettled([...dopo]);
    },
    /** An account whose password is already chosen, with the profile the first sign-in makes. */
    async account({ email, nome, ruolo = 'utente', password = PASSWORD }) {
      const u = await (await supabase(new Request(`${SUPABASE}/auth/v1/admin/users`, { method: 'POST', headers: { apikey: SEGRETA }, body: JSON.stringify({ email, password, email_confirm: true, user_metadata: { nome } }) }))).json();
      await q('insert into public.profili (id, nome, ruolo) values ($1, $2, $3)', [u.id, nome, ruolo]);
      return u.id;
    },
    /** Time goes by: every date in the database moves back by that much. */
    async passa({ ore = 0, giorni = 0 }) {
      const minuti = (ore + giorni * 24) * 60;
      await db.query(`do $$
        declare r record;
        begin
          set local session_replication_role = replica;
          for r in select table_schema s, table_name t, string_agg(format(case when data_type = 'date' then '%1$I = %1$I - ${Math.floor(minuti / 1440)}' else '%1$I = %1$I - interval ''${minuti} minutes''' end, column_name), ', ') as che
            from information_schema.columns join information_schema.tables using (table_schema, table_name)
            where table_schema in ('public', 'auth') and table_type = 'BASE TABLE' and data_type in ('timestamp with time zone', 'date') and is_generated = 'NEVER' group by 1, 2
          loop execute format('update %I.%I set %s', r.s, r.t, r.che); end loop;
          update auth.users set raw_app_meta_data = jsonb_set(raw_app_meta_data, '{password_provvisoria}', to_jsonb((raw_app_meta_data ->> 'password_provvisoria')::timestamptz - interval '${minuti} minutes'))
            where raw_app_meta_data ? 'password_provvisoria';
        end $$`);
    },
    /** What the database's timer asks every 15 minutes. */
    async giro() {
      const r = await api(new Request(`${origine}/api/avvisi`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '203.0.113.1' }, body: '{}' }));
      await copia.finito();
      return r;
    },
    /** The last email to this address, waiting for it a moment. */
    async ultima(a, oggetto = /./) {
      for (let i = 0; i < 80; i += 1) {
        const e = posta.findLast((m) => m.a === a && oggetto.test(m.oggetto));
        if (e) return e;
        await new Promise((r) => setTimeout(r, 100));
      }
      throw new Error(`no email to ${a} (${oggetto}); there are: ${posta.map((m) => `${m.a}: ${m.oggetto}`).join(' | ') || 'none'}`);
    },
    async chiudi() {
      server.closeAllConnections();
      await new Promise((fatto) => server.close(fatto));
      rest.kill();
      await db.end();
      await admin.query(`drop database if exists ${base} with (force)`);
      await admin.end();
    },
  };
  return copia;
}
