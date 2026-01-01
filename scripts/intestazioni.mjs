// The security headers of every page and file (0.6-T9), written into
// `dist/_headers`, which Cloudflare Workers static assets apply. The Worker's
// own /api/* answers do not go through this file.
//
// Why a Content-Security-Policy: the visitor's session is in the browser's
// storage (ADR-014), so a foreign script on a page could take it. The policy
// lets only the site's own scripts run and lets the pages talk only to the site
// and to the build's Supabase project. The inline scripts Astro writes into the
// pages are allowed one by one, by their hash, read from the built pages: a new
// one is picked up at the next build.
import { createHash } from 'node:crypto';

/** Cloudflare refuses longer lines in `_headers`. */
export const RIGA_MAX = 2000;

const SCRIPT = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
const TIPI_ESEGUITI = new Set(['', 'module', 'text/javascript']);

/** The CSP hashes of the inline scripts of these pages, sorted, once each. */
export function hashScriptInline(pagine) {
  const hash = new Set();
  for (const html of pagine) {
    for (const [, attributi, codice] of html.matchAll(SCRIPT)) {
      if (/\ssrc\s*=/i.test(attributi) || codice === '') continue;
      const tipo = /\stype\s*=\s*["']?([^"'\s>]*)/i.exec(attributi)?.[1].toLowerCase() ?? '';
      if (!TIPI_ESEGUITI.has(tipo)) continue; // data, such as application/json
      hash.add(`'sha256-${createHash('sha256').update(codice).digest('base64')}'`);
    }
  }
  return [...hash].sort();
}

/** @param {{ pagine: string[], supabaseUrl?: string | null }} opzioni `supabaseUrl`: null when the pages have no sign-in */
export function politicaContenuti({ pagine, supabaseUrl = null }) {
  return [
    "default-src 'self'",
    // 'wasm-unsafe-eval': the HEIC decoder is WebAssembly (D161); it does not allow eval().
    ["script-src 'self' 'wasm-unsafe-eval'", ...hashScriptInline(pagine)].join(' '),
    // The scenes position things with style attributes.
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    ["connect-src 'self' blob: data:", supabaseUrl].filter(Boolean).join(' '),
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; ');
}

/** The content of `_headers`; `noindex` for every build but the coming-soon one. */
export function fileIntestazioni({ pagine, supabaseUrl = null, noindex = false }) {
  const righe = [
    ...(noindex ? ['X-Robots-Tag: noindex'] : []),
    `Content-Security-Policy: ${politicaContenuti({ pagine, supabaseUrl })}`,
    'X-Frame-Options: DENY',
    'X-Content-Type-Options: nosniff',
    'Referrer-Policy: strict-origin-when-cross-origin',
    'Permissions-Policy: camera=(), microphone=(), geolocation=()',
  ].map((riga) => `  ${riga}`);
  const lunga = righe.find((riga) => riga.length > RIGA_MAX);
  if (lunga) throw new Error(`_headers: a line is over ${RIGA_MAX} characters (${lunga.length}): ${lunga.slice(0, 60)}…`);
  return `/*\n${righe.join('\n')}\n`;
}
