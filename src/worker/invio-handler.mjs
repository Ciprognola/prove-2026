// The email of an offer, pressed (0.9.2-T3, D445, ADR-015).
//   POST /api/account/invio           { token }            → what the link opens
//                                     { token, password }  → the account, and the offer to Marina
//                                     { token } signed in  → the offer to Marina
//   POST /api/account/invio/rimanda   { id_browser }       → the same email again
//   POST /api/account/invio/stato     { id_browser }       → whether it has left, for the page that waits
//
// The link was read in that inbox, so the email is confirmed by using it. Until then
// nothing reaches Marina and no account exists. What the offer asked for is checked again
// here: a painting sold or reserved meanwhile stays out, and the visitor is told.
import { PASSWORD_MAX, PASSWORD_MIN } from '../lib/account.mjs';
import { accountPerInviare } from './account-auth.mjs';
import { nomeProfilo } from './account-handler.mjs';
import { registraOspite } from './account-provvisorio.mjs';
import { connessioneDi, contentTypeOf, createMemoryRateLimiter, idBrowserValido, isForeignOrigin, jsonResponse, parseJsonObject, readBodyCapped } from './api-common.mjs';
import { registraCommissione } from './commissione-handler.mjs';
import { leggiDisponibilita } from './disponibilita-handler.mjs';
import { TIMEOUT_MS } from './email.mjs';
import { firmaOfferta, mandaOfferta, progetto, rpc } from './offerta-sospesa.mjs';
import { registraRichiesta } from './richiesta-handler.mjs';

/** Per connection: a password mistyped, a page opened again. The link itself cannot be guessed. */
const limiteInvii = createMemoryRateLimiter({ max: 30 });

const risposta = (status, body) => jsonResponse(status, body, { 'Cache-Control': 'no-store' });

/** Compares without telling by its time how much is right. */
function uguali(a, b) {
  if (a.length !== b.length) return false;
  let diverse = 0;
  for (let i = 0; i < b.length; i += 1) diverse |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diverse === 0;
}

/** The offer a link opens, or null: unknown, over, or signed for another email. */
async function leggiDaToken(token, env, deps) {
  const m = /^([0-9a-f-]{36})\.([0-9a-f]{64})$/.exec(typeof token === 'string' ? token : '');
  if (!m || !idBrowserValido(m[1])) return null;
  const riga = await rpc('leggi_sospesa', { p_id: m[1] }, env, deps);
  return riga && uguali(m[2], await firmaOfferta(riga, progetto(env).secret)) ? riga : null;
}

/** The paintings of a purchase that can still be asked for, and the names of the others. */
async function dividiQuadri(riga, env, { fetchImpl, catalogo, now }) {
  const { secret, rest } = progetto(env);
  const stati = await leggiDisponibilita({ fetchImpl, base: rest, secret, ora: now() });
  const libero = (q) => Object.hasOwn(catalogo, q.slug) && !Object.hasOwn(stati, q.slug);
  return { liberi: riga.dati.quadri.filter(libero), andati: riga.dati.quadri.filter((q) => !libero(q)).map((q) => riga.dati.titoli?.[q.slug] ?? catalogo[q.slug]?.titolo ?? q.slug) };
}

/** Makes the account with the password just chosen, or gives it to the one that had none; its id, or the word of what is wrong. */
async function preparaAccount({ riga, password, stato }, env, { fetchImpl, now }) {
  const { secret, url, rest } = progetto(env);
  const chiama = (dove, metodo, corpo, headers = {}) =>
    fetchImpl(dove, { method: metodo, headers: { apikey: secret, 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(corpo), signal: AbortSignal.timeout(TIMEOUT_MS) });
  // The guest profile says that the email has an account: "Registrati" then sends its owner a link (D219).
  if (!stato && !(await registraOspite({ email: riga.email, nome: riga.nome }, env, { fetchImpl }))) throw new Error('ospite');
  const res = stato
    ? await chiama(`${url}/auth/v1/admin/users/${encodeURIComponent(stato.id)}`, 'PUT', { password, email_confirm: true, user_metadata: { nome: riga.nome }, app_metadata: { password_provvisoria: null, email_da_confermare: null } })
    : await chiama(`${url}/auth/v1/admin/users`, 'POST', { email: riga.email, password, email_confirm: true, user_metadata: { nome: riga.nome } });
  if (res.status === 422) {
    const { error_code: codice } = await res.json().catch(() => ({}));
    // Made a moment ago, by a second press of the same button.
    return { errore: codice === 'weak_password' ? 'password' : 'accesso' };
  }
  if (!res.ok) throw new Error(`auth ${res.status}`);
  const id = stato?.id ?? (await res.json()).id;
  if (!stato) {
    await chiama(`${rest}/profili_ospite?email=eq.${encodeURIComponent(riga.email)}`, 'PATCH', { account_creato_il: new Date(now()).toISOString() }, { Prefer: 'return=minimal' });
  }
  // The request belongs to a profile; signing in would have made it.
  const profilo = await chiama(`${rest}/profili`, 'POST', { id, nome: nomeProfilo(riga.nome, riga.email) }, { Prefer: 'resolution=ignore-duplicates,return=minimal' });
  if (!profilo.ok) throw new Error('profilo');
  return { account: { id, email: riga.email } };
}

/** The offer becomes a request; the answer to give. */
async function manda({ riga, account, clientIp, origin }, env, deps) {
  let res;
  let andati = [];
  let quadri = [];
  if (riga.tipo === 'commissione') {
    res = await registraCommissione({ ...riga.dati, contatto: { name: riga.nome, email: account.email }, fotoPath: riga.foto_path, anteprimaPath: riga.anteprima_path, idBrowser: riga.id_browser, account, origin }, env, deps);
  } else {
    const divisi = await dividiQuadri(riga, env, deps);
    andati = divisi.andati;
    quadri = divisi.liberi.map((q) => q.slug);
    if (divisi.liberi.length === 0) return risposta(200, { stato: 'esauriti', email: riga.email, andati });
    const { messaggio, pagina, luogo, precedente, usa, campagna } = riga.dati;
    res = await registraRichiesta(
      { values: { name: riga.nome, email: account.email, message: messaggio, page: pagina, luogo, quadri: divisi.liberi }, idBrowser: riga.id_browser, precedente, usa, campagna, account, clientIp, origin },
      env,
      deps,
    );
  }
  const fatto = await res.json();
  if (res.status !== 201) throw new Error(`invio ${res.status}`);
  await rpc('chiudi_sospesa', { p_id: riga.id, p_richiesta: fatto.richiesta ?? null }, env, deps).catch(() => console.error('offerta sospesa non chiusa'));
  return risposta(200, { stato: 'inviata', tipo: riga.tipo, email: riga.email, richiesta: fatto.richiesta ?? null, id_browser: riga.id_browser, numero: fatto.numero ?? null, quadri, ...(andati.length > 0 ? { andati } : {}) });
}

export async function handleInvio(request, env, deps = {}) {
  const contesto = { ...deps, fetchImpl: deps.fetchImpl ?? globalThis.fetch, now: deps.now ?? (() => Date.now()), catalogo: deps.catalogo ?? {} };
  const { now, testi = {}, rateLimiterInvii = limiteInvii } = contesto;
  if (request.method !== 'POST') return risposta(405, { errore: 'metodo' });
  if (isForeignOrigin(request)) return risposta(403, { errore: 'origine' });
  if (contentTypeOf(request) !== 'application/json') return risposta(415, { errore: 'formato' });
  const testo = await readBodyCapped(request, 2048);
  if (testo === null) return risposta(413, { errore: 'troppo' });
  const corpo = parseJsonObject(testo);
  if (!corpo) return risposta(400, { errore: 'dati' });
  if (!progetto(env).secret) return risposta(503, { errore: 'servizio' });
  const clientIp = connessioneDi(request);
  const { pathname, origin } = new URL(request.url);

  let account = null;
  try {
    if (pathname !== '/api/account/invio') {
      const id = idBrowserValido(corpo.id_browser);
      if (!id) return risposta(400, { errore: 'dati' });
      if (pathname.endsWith('/stato')) return risposta(200, { inviata: Boolean((await rpc('leggi_sospesa', { p_id_browser: id }, env, contesto))?.inviata_il) });
      const riga = await rpc('rimanda_sospesa', { p_id_browser: id }, env, contesto).catch((errore) => {
        if (errore.motivo) return errore.motivo;
        throw errore;
      });
      if (typeof riga === 'string') return risposta(429, { errore: riga });
      if (!riga) return risposta(410, { errore: 'scaduto' });
      const partita = await mandaOfferta({ ...riga, titoli: Object.values(riga.dati.titoli ?? {}) }, env, { ...contesto, testi, origin });
      return partita ? risposta(200, { ok: true }) : risposta(502, { errore: 'servizio' });
    }

    if (!limiteOk(rateLimiterInvii, clientIp, now())) return risposta(429, { errore: 'troppi' });
    const riga = await leggiDaToken(corpo.token, env, contesto);
    if (!riga) return risposta(410, { errore: 'scaduto' });
    if (riga.inviata_il) return risposta(200, { stato: 'inviata', gia: true, tipo: riga.tipo, email: riga.email, richiesta: riga.richiesta_id, id_browser: riga.id_browser });

    // Signed in with that very email: nothing more to ask.
    const accesso = request.headers.has('Authorization') ? await accountPerInviare(request, env, deps) : {};
    if (accesso.errore === 'chiuso') return risposta(409, { errore: 'chiuso' });
    if (accesso.account?.email.toLowerCase() === riga.email) return await manda({ riga, account: accesso.account, clientIp, origin }, env, contesto);

    const stato = await rpc('stato_account', { p_email: riga.email }, env, contesto);
    if (corpo.password === undefined || stato?.password) {
      const divisi = riga.tipo === 'acquisto' ? await dividiQuadri(riga, env, contesto) : null;
      if (divisi?.liberi.length === 0) return risposta(200, { stato: 'esauriti', email: riga.email, andati: divisi.andati });
      return risposta(200, { stato: stato?.password ? 'accesso' : 'password', tipo: riga.tipo, email: riga.email, ...(divisi?.andati.length > 0 ? { andati: divisi.andati } : {}) });
    }
    const { password } = corpo;
    if (typeof password !== 'string' || password.length < PASSWORD_MIN || new TextEncoder().encode(password).length > PASSWORD_MAX) return risposta(400, { errore: 'password' });
    const fatto = await preparaAccount({ riga, password, stato }, env, contesto);
    if (fatto.errore === 'password') return risposta(400, { errore: 'password' });
    if (fatto.errore) return risposta(200, { stato: 'accesso', tipo: riga.tipo, email: riga.email });
    account = fatto.account;
    return await manda({ riga, account, clientIp, origin }, env, contesto);
  } catch (errore) {
    console.error(`offerta non mandata (${errore instanceof Error ? errore.message : 'errore'})`);
    // `account`: the password is chosen, so the page signs in with it and tries again.
    return risposta(502, { errore: 'servizio', account: account !== null });
  }
}

function limiteOk(limite, chi, ora) {
  if (!limite.check(chi, ora)) return false;
  limite.record(chi, ora);
  return true;
}
