// POST /api/visita (0.8-T5, D184, D309, ADR-016): adds to the site's daily
// totals. Public. What arrives says which page, which painting and which other
// site, never who; the address of the connection is used only by the limiter, in
// memory, and never stored or logged. The answer is always 204 and leaves before
// the database is asked: a count that fails is nobody's business.
import { vociDaCorpo, èBot } from '../lib/visite.mjs';
import { PROJECT_REF, SECRET_ENV_NAME, contentTypeOf, createMemoryRateLimiter, isForeignOrigin, parseJsonObject, plainResponse, readBodyCapped, connessioneDi } from './api-common.mjs';

const MAX_BODY = 2 * 1024;
/** Far above a visitor's walk, and room for a family behind one address. */
const limitatore = createMemoryRateLimiter({ max: 120, windowMs: 60_000 });

export async function handleVisita(request, env, deps = {}) {
  const { fetchImpl = globalThis.fetch, now = () => Date.now(), quadri = {}, waitUntil = () => {}, limiteVisite = limitatore } = deps;
  if (request.method !== 'POST') return plainResponse(405, 'Method not allowed');
  if (isForeignOrigin(request)) return plainResponse(403, 'Forbidden');
  if (contentTypeOf(request) !== 'application/json') return plainResponse(415, 'Unsupported content type');
  const testo = await readBodyCapped(request, MAX_BODY);
  if (testo === null) return plainResponse(413, 'Payload too large');

  const fatto = new Response(null, { status: 204, headers: { 'Cache-Control': 'no-store' } });
  const corpo = parseJsonObject(testo);
  const secret = env[SECRET_ENV_NAME[env.TARGET === 'prod' ? 'prod' : 'dev']];
  if (!corpo || !secret || èBot(request.headers.get('User-Agent'))) return fatto;
  const voci = vociDaCorpo(corpo, { quadri, host: new URL(request.url).hostname });
  if (voci.length === 0) return fatto;
  const chi = connessioneDi(request);
  if (!limiteVisite.check(chi, now())) return fatto;
  limiteVisite.record(chi, now());

  waitUntil(conta({ fetchImpl, target: env.TARGET === 'prod' ? 'prod' : 'dev', secret, voci }));
  return fatto;
}

async function conta({ fetchImpl, target, secret, voci }) {
  try {
    const res = await fetchImpl(`https://${PROJECT_REF[target]}.supabase.co/rest/v1/rpc/conta`, {
      method: 'POST',
      headers: { apikey: secret, 'Content-Type': 'application/json' },
      body: JSON.stringify({ p_voci: voci }),
    });
    if (!res.ok) console.error('visit count failed upstream');
  } catch {
    console.error('visit count threw');
  }
}
