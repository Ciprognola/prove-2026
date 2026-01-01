// GET /api/disponibilita (0.7-T3, D216, ADR-015): which paintings for sale are
// reserved or sold right now. Public, so it says only that: a painting's slug
// and its state, never who, how much or until when. The published site stays the
// base: only paintings it offers as available are named, and a page that cannot
// read this keeps showing what was published.
//
// Nothing ends a reservation: `riservata_fino` is compared with the clock at
// every read, so the painting is back on sale the moment it passes.
import { avvisiOgniTanto } from './avvisi.mjs';
import { riservata } from '../lib/offerte.mjs';
import { PROJECT_REF, SECRET_ENV_NAME, jsonResponse, plainResponse } from './api-common.mjs';

/**
 * slug → 'riservato' | 'venduto' for the paintings an offer holds now. Throws
 * when it cannot be known.
 * @returns {Promise<Record<string, 'riservato' | 'venduto'>>}
 */
export async function leggiDisponibilita({ fetchImpl, base, secret, ora }) {
  const adesso = encodeURIComponent(new Date(ora).toISOString());
  const res = await fetchImpl(
    `${base}/offerte?select=quadro,stato,riservata_fino&or=(stato.eq.pagata,and(stato.in.(accettata,controproposta),riservata_fino.gt.${adesso}))`,
    { headers: { apikey: secret, Accept: 'application/json' } },
  );
  const righe = res.ok ? await res.json() : null;
  if (!Array.isArray(righe)) throw new Error('disponibilita');
  const stati = {};
  for (const riga of righe) {
    if (riga.stato === 'pagata') stati[riga.quadro] = 'venduto';
    else if (riservata(riga, ora)) stati[riga.quadro] ??= 'riservato';
  }
  return stati;
}

export async function handleDisponibilita(request, env, deps = {}) {
  const { fetchImpl = globalThis.fetch, now = () => Date.now(), catalogo = {} } = deps;
  const noStore = { 'Cache-Control': 'no-store' };
  if (request.method !== 'GET') return plainResponse(405, 'Method not allowed');
  const target = env.TARGET === 'prod' ? 'prod' : 'dev';
  const secret = env[SECRET_ENV_NAME[target]];
  if (!secret) return jsonResponse(503, { errore: 'servizio' }, noStore);
  avvisiOgniTanto(request, env, deps);
  try {
    const stati = await leggiDisponibilita({ fetchImpl, base: `https://${PROJECT_REF[target]}.supabase.co/rest/v1`, secret, ora: now() });
    const quadri = Object.fromEntries(Object.entries(stati).filter(([slug]) => Object.hasOwn(catalogo, slug)));
    return jsonResponse(200, { quadri }, noStore);
  } catch {
    console.error('disponibilita read failed');
    return jsonResponse(502, { errore: 'servizio' }, noStore);
  }
}
