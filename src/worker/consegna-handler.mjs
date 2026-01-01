// Core logic for POST /api/consegna (0.5-T3b, ADR-009, D119, D120, D137): the
// CAP check of the journey's Q8. Takes a CAP, finds it in the committed
// GeoNames dataset (`src/data/cap-it.json`, passed in by `index.js`) and says
// the comune and whether it is within the hand-delivery limit: `consegnaManoKm`
// from the boundary of the area of CAP `consegnaCap` (one comune, its boundary
// committed in `src/data/consegna-confine.json`, also passed in by `index.js`).
// A city reveals no house, so nothing here is a secret.
//
// A 200 holds exactly `{ ok, comune, entro }`: never a distance, coordinates,
// province or region. The client (`src/lib/consegna-client.mjs`) fixes the
// contract; every answer other than 200 and 400 `cap` reads there as "not
// available". Writes nothing and needs no database.
import config from '../data/dimmi-configuratore.json' with { type: 'json' };
import { contentTypeOf, createMemoryRateLimiter, isForeignOrigin, jsonResponse, parseJsonObject, readBodyCapped, connessioneDi } from './api-common.mjs';

export const CHECK_LIMIT_MAX = 20;
export const CHECK_LIMIT_WINDOW_MS = 10 * 60 * 1000;
// Km per degree of latitude, and of longitude at the equator (scaled by cos(lat)).
const KM_PER_DEG_LAT = 110.57;
const KM_PER_DEG_LON = 111.32;

// Its own limiter instance: a visitor may try a few CAPs (20 checks / 10 min).
const sharedRateLimiter = createMemoryRateLimiter({ max: CHECK_LIMIT_MAX, windowMs: CHECK_LIMIT_WINDOW_MS });

/**
 * Distance in km from a point to the boundary area: 0 inside it, otherwise the
 * shortest distance to any edge. Computed in a local equirectangular plane
 * centred on the point, which is accurate to well under 1 % at these distances.
 * @param {number} lat
 * @param {number} lon
 * @param {number[][][]} parti rings of [lon, lat] points; a point is inside when an odd number of rings (even-odd rule) hold it, so holes work
 * @returns {number} Infinity when there are no rings
 */
export function distanzaDalConfineKm(lat, lon, parti) {
  const kmLon = KM_PER_DEG_LON * Math.cos((lat * Math.PI) / 180);
  let dentro = false;
  let minimo = Infinity;
  for (const anello of parti) {
    for (let i = 0, j = anello.length - 1; i < anello.length; j = i, i += 1) {
      const [lonA, latA] = anello[j];
      const [lonB, latB] = anello[i];
      // Even-odd crossing test of a ray towards +lon, in degrees.
      if (latA > lat !== (latB > lat) && lon < ((lonB - lonA) * (lat - latA)) / (latB - latA) + lonA) dentro = !dentro;
      // The edge in the plane around the point, which is the origin.
      const ax = (lonA - lon) * kmLon;
      const ay = (latA - lat) * KM_PER_DEG_LAT;
      const bx = (lonB - lon) * kmLon;
      const by = (latB - lat) * KM_PER_DEG_LAT;
      const dx = bx - ax;
      const dy = by - ay;
      const len2 = dx * dx + dy * dy;
      const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len2));
      minimo = Math.min(minimo, Math.hypot(ax + t * dx, ay + t * dy));
    }
  }
  return dentro ? 0 : minimo;
}

const risposta = (status, body, headers = {}) => jsonResponse(status, body, { 'Cache-Control': 'no-store', ...headers });

export async function handleConsegna(request, _env, deps = {}) {
  const { now = () => Date.now(), rateLimiter = sharedRateLimiter, capData = {}, confine = [], consegnaManoKm = config.consegnaManoKm } = deps;

  if (request.method !== 'POST') {
    return risposta(405, { ok: false, errore: 'metodo' }, { Allow: 'POST' });
  }
  if (isForeignOrigin(request)) {
    return risposta(403, { ok: false, errore: 'origine' });
  }
  if (contentTypeOf(request) !== 'application/json') {
    return risposta(400, { ok: false, errore: 'richiesta' });
  }
  const bodyText = await readBodyCapped(request);
  if (bodyText === null) {
    return risposta(413, { ok: false, errore: 'richiesta' });
  }
  const fields = parseJsonObject(bodyText);
  if (fields === null) {
    return risposta(400, { ok: false, errore: 'richiesta' });
  }

  const clientIp = connessioneDi(request);
  if (!rateLimiter.check(clientIp, now())) {
    return risposta(429, { ok: false, errore: 'troppi' });
  }
  rateLimiter.record(clientIp, now());

  const { cap } = fields;
  if (typeof cap !== 'string' || !/^\d{5}$/.test(cap) || !Object.hasOwn(capData, cap)) {
    return risposta(400, { ok: false, errore: 'cap' });
  }
  const [comune, lat, lon] = capData[cap];

  const entro = distanzaDalConfineKm(lat, lon, confine) <= consegnaManoKm;
  return risposta(200, { ok: true, comune, entro });
}
