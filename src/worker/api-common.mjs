// Pieces shared by the `/api/*` handlers (0.4-T4, ADR-009): `contact-handler.mjs`
// and `richiesta-handler.mjs`. Moved out of the contact handler unchanged —
// responses, the memory rate limiter, the Supabase project refs, and the
// request checks both endpoints perform in the same order.

export const MAX_BODY_BYTES = 16 * 1024;
export const RATE_LIMIT_MAX = 5;
export const RATE_LIMIT_WINDOW_MS = 10 * 60 * 1000;
export const GLOBAL_CAP_MAX = 50;
export const GLOBAL_CAP_WINDOW_MS = 60 * 60 * 1000;

// Public project refs (not secret, ADR-009) — the dev/prod split this
// chooses between is itself baked in at build time, never from the request.
export const PROJECT_REF = {
  dev: 'aaaaaaaaaaaaaaaaaaaa',
  prod: 'bbbbbbbbbbbbbbbbbbbb',
};

export const SECRET_ENV_NAME = {
  dev: 'SUPABASE_SECRET_KEY_DEV',
  prod: 'SUPABASE_SECRET_KEY_PROD',
};

/** A per-isolate, best-effort sliding-window limiter — the documented
 * fallback for the Workers Rate Limiting binding, whose availability on the
 * Free plan isn't confirmed anywhere in Cloudflare's docs as of this task
 * (ADR-009). Not a strict guarantee across Cloudflare's distributed edge;
 * the DB's global hourly cap is the real backstop. */
export function createMemoryRateLimiter({ max = RATE_LIMIT_MAX, windowMs = RATE_LIMIT_WINDOW_MS } = {}) {
  const hits = new Map();
  let prossimaPulizia = 0;
  const pulisci = (now) => {
    if (now < prossimaPulizia) return;
    prossimaPulizia = now + windowMs;
    for (const [key, volte] of hits) if (volte.every((t) => now - t >= windowMs)) hits.delete(key);
  };
  return {
    check(key, now) {
      const recent = (hits.get(key) ?? []).filter((t) => now - t < windowMs);
      hits.set(key, recent);
      return recent.length < max;
    },
    record(key, now) {
      pulisci(now);
      const recent = hits.get(key) ?? [];
      recent.push(now);
      hits.set(key, recent);
    },
  };
}

/** One connection: an IPv4 address, or the first half of an IPv6 one, because a home has all of the second. */
export function rete(ip) {
  if (!ip.includes(':') || ip.includes('.')) return ip;
  const [prima, dopo] = ip.toLowerCase().split('::');
  const gruppi = prima ? prima.split(':') : [];
  if (dopo !== undefined) {
    const coda = dopo ? dopo.split(':') : [];
    while (gruppi.length + coda.length < 8) gruppi.push('0');
    gruppi.push(...coda);
  }
  return gruppi.slice(0, 4).map((g) => g.replace(/^0+(?=.)/, '')).join(':');
}

/** Whom a limit counts (0.9-T8): the connection the request comes from. */
export const connessioneDi = (request) => rete(request.headers.get('CF-Connecting-IP') || 'unknown');

export function jsonResponse(status, body, extraHeaders = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'X-Content-Type-Options': 'nosniff', ...extraHeaders },
  });
}

export function redirectResponse(location) {
  return new Response(null, { status: 303, headers: { Location: location } });
}

export function plainResponse(status, text) {
  return new Response(text, { status, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
}

export function pickErrors(errors) {
  const out = {};
  for (const [field, code] of Object.entries(errors)) {
    if (code) out[field] = code;
  }
  return out;
}

/** The request's media type, lower-cased, without parameters. */
export function contentTypeOf(request) {
  return (request.headers.get('Content-Type') || '').split(';')[0].trim().toLowerCase();
}

/** True when the request carries an Origin that is not this Worker's own. */
export function isForeignOrigin(request) {
  const origin = request.headers.get('Origin');
  return Boolean(origin) && origin !== new URL(request.url).origin;
}

/**
 * Reads the body as text, or returns null when it is over the size cap. It
 * stops reading at the cap (0.6-T9): an oversized body never fills the memory.
 */
export async function readBodyCapped(request, max = MAX_BODY_BYTES) {
  if (Number(request.headers.get('Content-Length')) > max) return null;
  if (!request.body) return '';
  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let bytes = 0;
  let testo = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return testo + decoder.decode();
    bytes += value.byteLength;
    if (bytes > max) {
      await reader.cancel().catch(() => {});
      return null;
    }
    testo += decoder.decode(value, { stream: true });
  }
}

/** Parses a JSON object body; null for anything that is not a plain object. */
export function parseJsonObject(bodyText) {
  try {
    const value = JSON.parse(bodyText || '{}');
    return value === null || typeof value !== 'object' || Array.isArray(value) ? null : value;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// 0.6-T7 (D211, ADR-009): the id made in the browser, so a request sent again
// is stored once and emails once. Without one (the no-JS form, older pages)
// the handlers insert exactly as before.
// ---------------------------------------------------------------------------

const ID_BROWSER = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** The id when it is a lowercase UUID string, as `crypto.randomUUID()` makes; null otherwise (never a reason to refuse). */
export function idBrowserValido(value) {
  return typeof value === 'string' && ID_BROWSER.test(value) ? value : null;
}

/** True when a row with this browser id is already stored; throws when that cannot be known. */
export async function giaRicevuta({ fetchImpl, base, tabella, secret, idBrowser }) {
  const res = await fetchImpl(`${base}/${tabella}?id_browser=eq.${idBrowser}&select=id&limit=1`, { headers: { apikey: secret } });
  const righe = res.ok ? await res.json() : null;
  if (!Array.isArray(righe)) throw new Error('lookup');
  return righe.length > 0;
}

/**
 * The insert of one request. With a browser id a row already holding it is left
 * alone (`on conflict do nothing`, which needs no update grant) and the answer
 * lists what was written (`campi`); without one, a plain insert.
 */
export function richiestaInserimento({ base, tabella, secret, idBrowser, riga, campi = 'id' }) {
  return {
    url: idBrowser ? `${base}/${tabella}?on_conflict=id_browser&select=${campi}` : `${base}/${tabella}`,
    options: {
      method: 'POST',
      headers: { apikey: secret, 'Content-Type': 'application/json', Prefer: idBrowser ? 'resolution=ignore-duplicates,return=representation' : 'return=minimal' },
      body: JSON.stringify({ ...riga, ...(idBrowser ? { id_browser: idBrowser } : {}) }),
    },
  };
}

/**
 * What a successful insert wrote. `doppione`: nothing, because another send with the
 * same id got there first; `id`: the new row's, or null when the answer does not say;
 * `numero`: its order number, when it was asked for.
 */
export async function esitoInserimento(res, idBrowser) {
  const righe = idBrowser ? await res.json().catch(() => null) : null;
  return { doppione: Array.isArray(righe) && righe.length === 0, id: righe?.[0]?.id ?? null, numero: righe?.[0]?.numero ?? null };
}

export function parseContentRangeTotal(headerValue) {
  if (!headerValue) return null;
  const match = /\/(\d+)$/.exec(headerValue);
  return match ? Number(match[1]) : null;
}
