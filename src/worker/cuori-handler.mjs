// /api/cuori (0.8-T4, D235, D306, ADR-016): how many ♡ each painting has. Public,
// so it says only a painting's slug and a number, never who.
//   GET                            → { cuori: { <slug>: n } }, published paintings only
//   POST { quadro, browser, piace }  a signed-out ♡, put or taken away; it counts 24 hours
//   DELETE { browser }               the signed-out ♡ of a browser, once an account holds them
// A signed-in ♡ never comes here: it counts from `preferenze`. The address leaves
// only as a keyed hash, and nothing about the visitor is logged.
import {
  PROJECT_REF,
  SECRET_ENV_NAME,
  contentTypeOf,
  createMemoryRateLimiter,
  idBrowserValido,
  isForeignOrigin,
  jsonResponse,
  parseJsonObject,
  plainResponse,
  readBodyCapped,
  connessioneDi,
  rete,
} from './api-common.mjs';
import { TIMEOUT_MS } from './email.mjs';

const NO_STORE = { 'Cache-Control': 'no-store' };
const limiteCuori = createMemoryRateLimiter({ max: 120 });

export { rete };

/** The keyed hash of a connection. The key is the server's own; each use has a name of its own, so two uses never match. */
export async function improntaConnessione(ip, secret, nome = 'cuori') {
  const enc = new TextEncoder();
  const chiave = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const firma = await crypto.subtle.sign('HMAC', chiave, enc.encode(`${nome}:${rete(ip)}`));
  return [...new Uint8Array(firma)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export async function handleCuori(request, env, deps = {}) {
  const { fetchImpl = globalThis.fetch, now = () => Date.now(), rateLimiter = limiteCuori, quadri = {} } = deps;
  const { method } = request;
  if (!['GET', 'POST', 'DELETE'].includes(method)) return plainResponse(405, 'Method not allowed');
  const target = env.TARGET === 'prod' ? 'prod' : 'dev';
  const secret = env[SECRET_ENV_NAME[target]];
  if (!secret) return jsonResponse(503, { errore: 'servizio' }, NO_STORE);

  const rpc = async (nome, corpo) => {
    const res = await fetchImpl(`https://${PROJECT_REF[target]}.supabase.co/rest/v1/rpc/${nome}`, {
      method: 'POST',
      headers: { apikey: secret, 'Content-Type': 'application/json' },
      body: JSON.stringify(corpo),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const testo = await res.text();
    const dati = testo ? JSON.parse(testo) : null;
    if (!res.ok) throw Object.assign(new Error(nome), { codice: dati?.code === 'P0001' ? dati.message : null });
    return dati;
  };

  try {
    if (method === 'GET') {
      const righe = await rpc('conta_cuori', {});
      if (!Array.isArray(righe)) throw new Error('conta_cuori');
      const cuori = Object.fromEntries(righe.filter((r) => Object.hasOwn(quadri, r.quadro)).map((r) => [r.quadro, r.cuori]));
      return jsonResponse(200, { cuori }, NO_STORE);
    }

    if (isForeignOrigin(request)) return plainResponse(403, 'Forbidden');
    if (contentTypeOf(request) !== 'application/json') return jsonResponse(415, { errore: 'formato' }, NO_STORE);
    const testo = await readBodyCapped(request, 1024);
    if (testo === null) return jsonResponse(413, { errore: 'troppo' }, NO_STORE);
    const corpo = parseJsonObject(testo);
    const browser = idBrowserValido(corpo?.browser);
    if (!browser) return jsonResponse(400, { errore: 'dati' }, NO_STORE);

    const ip = connessioneDi(request);
    if (!rateLimiter.check(ip, now())) return jsonResponse(429, { errore: 'troppi' }, NO_STORE);
    rateLimiter.record(ip, now());

    if (method === 'DELETE') {
      await rpc('togli_cuori', { p_browser: browser });
      return jsonResponse(200, { ok: true }, NO_STORE);
    }
    const { quadro, piace } = corpo;
    if (typeof quadro !== 'string' || !Object.hasOwn(quadri, quadro) || typeof piace !== 'boolean') return jsonResponse(400, { errore: 'dati' }, NO_STORE);
    await rpc('metti_cuore', { p_quadro: quadro, p_browser: browser, p_connessione: await improntaConnessione(ip, secret), p_piace: piace });
    return jsonResponse(200, { ok: true }, NO_STORE);
  } catch (errore) {
    if (errore?.codice === 'limite') return jsonResponse(429, { errore: 'troppi' }, NO_STORE);
    console.error('cuori: servizio non riuscito');
    return jsonResponse(502, { errore: 'servizio' }, NO_STORE);
  }
}
