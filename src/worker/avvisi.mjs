// The emails that depend on time (0.7-T13, D296, D297, ADR-015), and the waiting
// list behind one of them:
//   POST /api/avviso   a visitor asks to be told if a reserved painting comes back
//   POST /api/avvisi   sends what is due: called by the database every 15 minutes
//                      (supabase/scripts/pianifica-avvisi.sql)
// The second is public and carries nothing: `prendi_avvisi` gives each email to one
// caller only, so calling it again sends nothing twice. Reading /api/disponibilita
// starts the same work now and then, in case the database's timer stops.
// `deps.manda` is what a call starts: since 0.8-T6 `mandaTutto` of novita.mjs, which
// sends these emails and the news.
// Nothing personal is logged.
import { componi, emailValida } from '../lib/account.mjs';
import { verificaAccesso } from './account-auth.mjs';
import { MITTENTE, RESEND_URL, TIMEOUT_MS, salutoSicuro, vestiPerPersona } from './email.mjs';
import { PROJECT_REF, SECRET_ENV_NAME, contentTypeOf, createMemoryRateLimiter, isForeignOrigin, jsonResponse, parseJsonObject, plainResponse, readBodyCapped, connessioneDi } from './api-common.mjs';

/** Every `email.avviso.*` key the code reads. */
export const CHIAVI_AVVISO = [
  'saluto', 'saluto_senza_nome', 'link', 'firma',
  'riserva.oggetto', 'riserva.uno', 'riserva.piu', 'riserva.link',
  'ritorno.oggetto', 'ritorno.uno', 'ritorno.piu', 'ritorno.dopo', 'ritorno.unica',
].map((k) => `email.avviso.${k}`);

const NO_STORE = { 'Cache-Control': 'no-store' };
/** One isolate does not start the work again within this time from a page's reading. */
export const PAUSA_MS = 5 * 60_000;
let ultimoGiro = -Infinity;
const limiteAvviso = createMemoryRateLimiter({ max: 10 });

const servizio = (env) => {
  const target = env.TARGET === 'prod' ? 'prod' : 'dev';
  const secret = env[SECRET_ENV_NAME[target]];
  return secret ? { secret, base: `https://${PROJECT_REF[target]}.supabase.co/rest/v1` } : null;
};

async function rpc(nome, corpo, { env, fetchImpl }) {
  const { secret, base } = servizio(env);
  const res = await fetchImpl(`${base}/rpc/${nome}`, {
    method: 'POST',
    headers: { apikey: secret, 'Content-Type': 'application/json' },
    body: JSON.stringify(corpo),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const testo = await res.text();
  const dati = testo ? JSON.parse(testo) : null;
  if (!res.ok) throw Object.assign(new Error(nome), { codice: dati?.code === 'P0001' ? dati.message : null });
  return dati;
}

/** The rows of one person and one kind are one email. */
export function raggruppa(righe) {
  const gruppi = new Map();
  for (const riga of righe) {
    const chiave = `${riga.tipo} ${riga.email}`;
    gruppi.set(chiave, [...(gruppi.get(chiave) ?? []), riga]);
  }
  return [...gruppi.values()];
}

/** The email of one group: { to, subject, text }. */
export function componiAvviso(righe, testi, origin) {
  const { tipo, email, nome } = righe[0];
  const tx = (chiave, valori) => componi(testi[`email.avviso.${chiave}`], valori);
  const titoli = righe.map((r) => `«${r.titolo}»`).join(', ');
  const blocchi = [
    salutoSicuro(nome, testi['email.avviso.saluto'], testi['email.avviso.saluto_senza_nome']),
    tx(`${tipo}.${righe.length === 1 ? 'uno' : 'piu'}`, { titoli }),
    ...(tipo === 'ritorno' ? [tx('ritorno.dopo')] : []),
    // Still theirs to pay, at the price agreed: a new request from the wall would be at the full one.
    tipo === 'riserva' ? tx('riserva.link', { link: `${origin}/accedi/` }) : tx('link', { link: `${origin}/in-vendita/` }),
  ];
  if (tipo === 'ritorno') blocchi.push(tx('ritorno.unica'));
  blocchi.push(tx('firma'));
  return { to: email, subject: tx(`${tipo}.oggetto`), text: `${blocchi.join('\n\n')}\n` };
}

async function spedisci(env, righe, testi, origin, fetchImpl) {
  try {
    const { to, ...email } = componiAvviso(righe, testi, origin);
    const vestita = await vestiPerPersona({ to, ...email }, env, testi, origin);
    const res = await fetchImpl(RESEND_URL, {
      method: 'POST',
      headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json', 'Idempotency-Key': `avviso-${righe.map((r) => r.id).sort()[0]}` },
      body: JSON.stringify({ from: MITTENTE, to: [to], reply_to: env.EMAIL_ARTISTA, ...vestita }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) console.error(`avviso non inviato (${res.status})`);
    return res.ok;
  } catch {
    console.error('avviso non inviato (errore)');
    return false;
  }
}

/** Sends what is due. Never throws: what fails is taken again by a later call. */
export async function mandaAvvisi(env, { fetchImpl, testi, catalogo, origin }) {
  // Without the email settings nothing is taken, so nothing is lost. Nor on a branch's
  // preview, which shares the database with `dev`: its links would lead to that preview.
  if (!env.PRINCIPALE || !servizio(env) || !env.RESEND_API_KEY || !env.EMAIL_ARTISTA) return;
  try {
    const righe = await rpc('prendi_avvisi', { p_in_vendita: Object.keys(catalogo) }, { env, fetchImpl });
    for (const gruppo of raggruppa(righe ?? [])) {
      if (await spedisci(env, gruppo, testi, origin, fetchImpl)) await rpc('segna_avvisi', { p_ids: gruppo.map((r) => r.id) }, { env, fetchImpl });
    }
  } catch {
    console.error('avvisi: giro non riuscito');
  }
}

/** From a page's reading of the availability: at most once every PAUSA_MS per isolate. */
export function avvisiOgniTanto(request, env, deps) {
  const { fetchImpl = globalThis.fetch, now = () => Date.now(), waitUntil = () => {}, testi = {}, catalogo = {}, quadri = {}, manda = mandaAvvisi } = deps;
  if (now() - ultimoGiro < PAUSA_MS) return;
  ultimoGiro = now();
  waitUntil(manda(env, { fetchImpl, testi, catalogo, quadri, origin: new URL(request.url).origin }));
}

export async function handleAvvisi(request, env, deps = {}) {
  const { fetchImpl = globalThis.fetch, waitUntil = () => {}, testi = {}, catalogo = {}, quadri = {}, manda = mandaAvvisi, togliFoto = async () => {} } = deps;
  if (request.method !== 'POST') return plainResponse(405, 'Method not allowed');
  waitUntil(manda(env, { fetchImpl, testi, catalogo, quadri, origin: new URL(request.url).origin }));
  // 0.9-T6: the same timer deletes the photos past their time.
  waitUntil(togliFoto(env, { fetchImpl }));
  return jsonResponse(202, { ok: true }, NO_STORE);
}

/**
 * { quadro, email } → 201 { esito: 'ok' }. Signed in, the account's email is used
 * and `esito` may be 'tuo': the painting is held for this person. 409 with
 * `stato` 'libero' or 'venduto' when it is not reserved any more.
 */
export async function handleAvviso(request, env, deps = {}) {
  const { fetchImpl = globalThis.fetch, now = () => Date.now(), rateLimiter = limiteAvviso, catalogo = {} } = deps;
  if (request.method !== 'POST') return plainResponse(405, 'Method not allowed');
  if (isForeignOrigin(request)) return plainResponse(403, 'Forbidden');
  if (contentTypeOf(request) !== 'application/json') return jsonResponse(415, { errore: 'formato' }, NO_STORE);
  const testo = await readBodyCapped(request, 2048);
  if (testo === null) return jsonResponse(413, { errore: 'troppo' }, NO_STORE);
  const corpo = parseJsonObject(testo);
  const quadro = corpo?.quadro;
  if (typeof quadro !== 'string') return jsonResponse(400, { errore: 'dati' }, NO_STORE);

  const ip = connessioneDi(request);
  if (!rateLimiter.check(ip, now())) return jsonResponse(429, { errore: 'troppi' }, NO_STORE);
  rateLimiter.record(ip, now());

  const utente = await verificaAccesso(request, env, deps).catch(() => null);
  const email = utente?.email ?? corpo.email;
  if (!emailValida(email)) return jsonResponse(400, { errore: 'email' }, NO_STORE);
  if (!Object.hasOwn(catalogo, quadro)) return jsonResponse(409, { errore: 'stato', stato: 'venduto' }, NO_STORE);
  if (!servizio(env)) return jsonResponse(503, { errore: 'servizio' }, NO_STORE);
  try {
    const esito = await rpc(
      'chiedi_avviso',
      { p_quadro: quadro, p_titolo: catalogo[quadro].titolo, p_email: email.trim(), p_accesso: Boolean(utente) },
      { env, fetchImpl },
    );
    if (esito === 'libero' || esito === 'venduto') return jsonResponse(409, { errore: 'stato', stato: esito }, NO_STORE);
    return jsonResponse(201, { esito }, NO_STORE);
  } catch (errore) {
    if (errore?.codice === 'limite') return jsonResponse(429, { errore: 'troppi' }, NO_STORE);
    console.error('avviso non salvato');
    return jsonResponse(502, { errore: 'servizio' }, NO_STORE);
  }
}
