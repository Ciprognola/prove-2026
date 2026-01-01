// 0.5-T6 (D62, D152): build-time lists for the service worker and the
// background preload. Pure functions over the built HTML/CSS/JS text, used by
// the `astro:build:done` hook in astro.config.mjs; no dependency, a careful
// tokenizer over Astro's own output.

import crypto from 'node:crypto';

const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr']);
const TOKEN = /<!--[\s\S]*?-->|<(script|style)\b((?:[^>"']|"[^"]*"|'[^']*')*)>([\s\S]*?)<\/\1\s*>|<(\/?)([a-zA-Z][\w:-]*)((?:[^>"']|"[^"]*"|'[^']*')*)>/g;
const ATTR = /([^\s"'=<>/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g;
// Files this site serves from its own folders.
const FILE_IN_TEXT = /\/(?:_astro|img)\/[\w./@%+-]*\.[a-z0-9]+/gi;

export function parseAttrs(text) {
  const attrs = {};
  for (const m of text.matchAll(ATTR)) attrs[m[1].toLowerCase()] = decode(m[2] ?? m[3] ?? m[4] ?? '');
  return attrs;
}

function decode(v) {
  return v.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>');
}

/** Every URL of a srcset value (`a.webp 480w, b.webp 768w`). */
export function srcsetUrls(srcset) {
  return String(srcset ?? '')
    .split(',')
    .map((part) => part.trim().split(/\s+/)[0])
    .filter(Boolean);
}

/** A same-origin path (query and hash dropped), or null for anything else. */
export function sameOriginPath(url) {
  if (typeof url !== 'string' || !url.startsWith('/') || url.startsWith('//')) return null;
  return url.split(/[?#]/)[0];
}

const hasExtension = (p) => /\.[a-z0-9]+$/i.test(p);

function orientationOf(attrs) {
  const fromData = attrs['data-orientamento'];
  if (fromData === 'orizzontale' || fromData === 'verticale') return fromData;
  for (const token of String(attrs.class ?? '').split(/\s+/)) {
    const m = /--(orizzontale|verticale)$/.exec(token);
    if (m) return m[1];
  }
  return null;
}

/**
 * One built page: its images (as the preload needs them) and the files it
 * links or mentions. Orientation comes from the nearest element (or ancestor)
 * with a `--orizzontale`/`--verticale` class or a `data-orientamento`.
 * @param {string} html
 */
export function extractPage(html) {
  const immagini = [];
  const css = [];
  const js = [];
  const riferimenti = new Set();
  const stack = [];
  let picture = null;
  const currentOrientation = () => {
    for (let i = stack.length - 1; i >= 0; i--) if (stack[i].orientamento) return stack[i].orientamento;
    return null;
  };
  const ref = (v) => {
    const p = sameOriginPath(v);
    if (p && hasExtension(p)) riferimenti.add(p);
  };
  const withOrientation = (item) => {
    const o = currentOrientation();
    return o ? { ...item, orientamento: o } : item;
  };

  for (const m of html.matchAll(TOKEN)) {
    if (m[0].startsWith('<!--')) continue;
    if (m[1]) {
      // <script> / <style>: only a linked module script matters.
      if (m[1] === 'script') {
        const a = parseAttrs(m[2]);
        if (a.src) {
          ref(a.src);
          if (a.type === 'module' && sameOriginPath(a.src)) js.push(sameOriginPath(a.src));
        }
      }
      continue;
    }
    const closing = m[4] === '/';
    const name = m[5].toLowerCase();
    if (closing) {
      // Close up to the matching open element (Astro's output is well formed).
      for (let i = stack.length - 1; i >= 0; i--) {
        if (stack[i].name === name) {
          stack.length = i;
          break;
        }
      }
      if (name === 'picture' && picture) {
        const img = picture.img;
        if (img && (img.srcset || img.src)) immagini.push(withOrientation({ tipo: 'picture', sources: picture.sources, img }));
        picture = null;
      }
      continue;
    }
    const a = parseAttrs(m[6]);
    for (const [key, value] of Object.entries(a)) {
      if (/(^|-)src$/.test(key)) ref(value);
      if (/(^|-)srcset$/.test(key)) srcsetUrls(value).forEach(ref);
    }
    if (name === 'link' && a.href) {
      ref(a.href);
      if ((a.rel ?? '').split(/\s+/).includes('stylesheet') && sameOriginPath(a.href)) css.push(sameOriginPath(a.href));
    }
    if (!VOID.has(name)) stack.push({ name, orientamento: orientationOf(a) });
    const own = VOID.has(name) ? orientationOf(a) : null;
    const orientation = own ?? currentOrientation();
    const tag = (item) => (orientation ? { ...item, orientamento: orientation } : item);

    if (name === 'picture') picture = { sources: [], img: null };
    else if (name === 'source' && picture) {
      const s = { srcset: a.srcset ?? '' };
      for (const k of ['type', 'media', 'sizes']) if (a[k]) s[k] = a[k];
      picture.sources.push(s);
    } else if (name === 'img') {
      const img = {};
      for (const k of ['srcset', 'sizes', 'src']) if (a[k]) img[k] = a[k];
      if (!img.srcset && !(img.src && sameOriginPath(img.src))) continue;
      if (picture) {
        picture.img = img;
      } else immagini.push(tag({ tipo: 'img', ...img }));
    }

    // A sprite: a `data-<name>-srcset` that is not a zoom file.
    for (const key of Object.keys(a)) {
      const sp = /^data-(.+)-srcset$/.exec(key);
      if (!sp || sp[1].includes('zoom') || !a[key]) continue;
      const item = { tipo: 'sprite', srcset: a[key], sizes: a[`data-${sp[1]}-sizes`] ?? '100vw' };
      const src = a[`data-${sp[1]}-src`];
      if (src) item.src = src;
      immagini.push(tag(item));
    }
  }

  return { immagini: dedupe(immagini), css: unique(css), js: unique(js), riferimenti };
}

function unique(list) {
  return [...new Set(list)];
}

function dedupe(items) {
  const seen = new Set();
  return items.filter((i) => {
    const k = JSON.stringify(i);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

/** `.woff2` files a stylesheet loads (`url(...)`). */
export function fontsInCss(text) {
  const out = [];
  for (const m of text.matchAll(/url\(\s*["']?([^"')]+\.woff2)(?:\?[^"')]*)?["']?\s*\)/gi)) {
    const p = sameOriginPath(m[1]);
    if (p) out.push(p);
  }
  return unique(out);
}

/** Files named in a text (HTML, CSS or JS) under /_astro/ or /img/. */
export function filesInText(text) {
  return unique(text.match(FILE_IN_TEXT) ?? []);
}

/**
 * The chunks a script pulls in: relative `import("./x.js")` / `from"./x.js"`
 * specifiers, followed to a fixpoint (`textFiles` has every built script).
 * @param {string[]} start paths of scripts
 * @param {Record<string, string>} textFiles
 */
export function scriptClosure(start, textFiles) {
  const seen = new Set();
  const queue = [...start];
  while (queue.length > 0) {
    const path = queue.pop();
    if (seen.has(path)) continue;
    seen.add(path);
    const folder = path.slice(0, path.lastIndexOf('/') + 1);
    for (const m of (textFiles[path] ?? '').matchAll(/(?:import\s*\(|from\s*|import\s*)["'`]\.\/([\w.@%+-]+\.js)["'`]/g)) queue.push(folder + m[1]);
  }
  return [...seen];
}

/** The URL of a built HTML file: `home/index.html` → `/home`. */
export function urlOfHtml(file) {
  const p = `/${file.replace(/\\/g, '/')}`.replace(/\/index\.html$/, '').replace(/\.html$/, '');
  return p === '' ? '/' : p;
}

/**
 * The manifest the service worker and the client read.
 * @param {{ pages: Record<string, string>, textFiles: Record<string, string>, pagine: string[], escludi?: string[] }} input
 *   `pages`: every built page's HTML keyed by its URL; `textFiles`: the CSS
 *   and JS files by path; `pagine`: the URLs to preload, in order; `escludi`:
 *   scripts left out of the manifest, with what only they import (0.6-T5: the
 *   supabase-js chunk, see `supabaseChunks()`).
 */
export function buildManifest({ pages, textFiles, pagine, escludi = [] }) {
  const tutti = new Set();
  const css = new Set();
  const js = new Set();
  const font = new Set();
  const perPage = [];

  const readText = (path) => textFiles[path] ?? '';
  for (const [url, html] of Object.entries(pages)) {
    const page = extractPage(html);
    page.riferimenti.forEach((r) => tutti.add(r));
    filesInText(html).forEach((r) => tutti.add(r));
    if (!pagine.includes(url)) continue;
    page.css.forEach((c) => css.add(c));
    page.js.forEach((j) => js.add(j));
    // Scripts named inside inline module scripts (dynamic imports) count too.
    filesInText(html).filter((f) => f.endsWith('.js')).forEach((j) => js.add(j));
    perPage.push([url, page.immagini]);
  }
  // An excluded script is not followed: what only it imports stays out too.
  const seguibili = { ...textFiles, ...Object.fromEntries(escludi.map((j) => [j, ''])) };
  for (const j of scriptClosure([...js], seguibili)) js.add(j);
  for (const j of escludi) js.delete(j);
  // Fonts and files named by stylesheets and scripts are referenced too.
  for (const path of [...css, ...js]) {
    const text = readText(path);
    filesInText(text).forEach((r) => tutti.add(r));
    if (path.endsWith('.css')) fontsInCss(text).forEach((f) => font.add(f));
  }
  for (const path of Object.keys(textFiles)) {
    if (tutti.has(path)) filesInText(textFiles[path]).forEach((r) => tutti.add(r));
  }
  font.forEach((f) => tutti.add(f));
  css.forEach((f) => tutti.add(f));
  js.forEach((f) => tutti.add(f));
  for (const j of escludi) tutti.delete(j);

  const sortedPages = pagine.filter((u) => perPage.some(([p]) => p === u)).map((u) => ({ url: u, immagini: perPage.find(([p]) => p === u)[1] }));
  const body = {
    pagine: sortedPages,
    css: [...css].sort(),
    js: [...js].sort(),
    font: [...font].sort(),
    tutti: [...tutti].sort(),
  };
  const hash = crypto.createHash('sha256');
  for (const url of Object.keys(pages).sort()) hash.update(url).update(pages[url]);
  hash.update(JSON.stringify(body));
  return { versione: hash.digest('hex').slice(0, 12), ...body };
}

/**
 * The output chunks of the supabase-js package loaded only by a dynamic import
 * (0.6-T5, ADR-014): `account-client.mjs` imports it when the sign-in popup
 * opens, so the background preload must not fetch it. Read from the client
 * build's own module graph (a Vite/Rollup output bundle), not from file names.
 * @param {Record<string, { type: string, fileName: string, isDynamicEntry?: boolean, facadeModuleId?: string | null }>} bundle
 * @returns {string[]} the paths as served, e.g. `/_astro/dist.AbC123.js`
 */
export function supabaseChunks(bundle) {
  return Object.values(bundle)
    .filter((chunk) => chunk.type === 'chunk' && chunk.isDynamicEntry && /[\\/]node_modules[\\/]@supabase[\\/]supabase-js[\\/]/.test(chunk.facadeModuleId ?? ''))
    .map((chunk) => `/${chunk.fileName}`);
}

/** The service worker: the template with the version baked in. */
export function renderWorker(template, versione) {
  return template.replace(/__VERSIONE__/g, versione);
}

const OFF_WORKER = `// Off switch (D152): removes the caches and the registration, then does nothing.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const names = await caches.keys();
      await Promise.all(names.filter((n) => n.startsWith('casa-')).map((n) => caches.delete(n)));
      await self.registration.unregister();
    })(),
  );
});
`;

/**
 * What the build writes: `sw.js`, and `precarica.json` when the worker is on.
 * @param {{ attivo: boolean, comingSoon: boolean, template: string, pages: Record<string,string>, textFiles: Record<string,string>, pagine: string[], escludi?: string[] }} o
 * @returns {{ sw: string, manifest: object | null }}
 */
export function buildOutputs({ attivo, comingSoon, template, pages, textFiles, pagine, escludi = [] }) {
  if (!attivo || comingSoon) return { sw: OFF_WORKER, manifest: null };
  const manifest = buildManifest({ pages, textFiles, pagine, escludi });
  return { sw: renderWorker(template, manifest.versione), manifest };
}

/** Errors in src/data/precarica.json; [] when valid. */
export function validatePrecarica(c) {
  if (!c || typeof c !== 'object') return ['config missing'];
  const errors = [];
  if (typeof c.attivo !== 'boolean') errors.push('attivo must be true or false');
  if (!Array.isArray(c.pagine) || c.pagine.length === 0 || !c.pagine.every((p) => typeof p === 'string' && p.startsWith('/'))) {
    errors.push('pagine must be a non-empty list of paths starting with /');
  }
  return errors;
}
