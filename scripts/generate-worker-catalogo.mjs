#!/usr/bin/env node
// Bakes the paintings that can be requested into the Worker bundle at build
// time (0.4-T4, D90, D91): `/api/richiesta` builds every stored item (title,
// price) from this catalogue and never from the request body. Reads every
// `content/quadri/*/index.md`, keeps `pubblicato && in_vendita && stato ===
// 'disponibile'`, and writes `src/worker/catalogo.generated.mjs`. Run
// automatically before `astro build` (see package.json); safe to re-run.
//
// The price is the one the site publishes: null when it is missing or hidden
// (`prezzo_visibile: false`), exactly what the cart drawer shows.
//
// 0.6-T6: the same file also exports QUADRI, every published painting (for
// sale or not), slug → { numero, titolo }: the account's ♡ and `visti` lists
// are checked against it, and the profile takes its titles and links from it.
//
// 0.9 (ADR-018): and PAGINE_DIARIO, the ids of the diary's published pages, in
// order: what an account has read, and "the whole diary", are checked against it.
// And DIARIO, every page with its fields, hidden ones too, for the diary editor
// (0.9-T12): only the artist area's route hands it out, after the role check.
import { mkdirSync, readFileSync, readdirSync, existsSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { inOrdine } from '../src/lib/editor-diario.mjs';
import { storiaDaMarkdown } from '../src/lib/editor-quadri.mjs';
import { parseIndexMd } from './process-uploads.mjs';

const OUT_FILE = 'src/worker/catalogo.generated.mjs';

/** @returns {Record<string, { numero: number, titolo: string, prezzo_eur: number | null }>} */
export function buildCatalogo(contentDir = 'content/quadri') {
  const catalogo = {};
  if (!existsSync(contentDir)) return catalogo;
  for (const folder of readdirSync(contentDir).sort()) {
    const file = join(contentDir, folder, 'index.md');
    if (!existsSync(file)) continue;
    const { data } = parseIndexMd(readFileSync(file, 'utf8'));
    if (data.pubblicato !== true || data.in_vendita !== true || (data.stato ?? 'disponibile') !== 'disponibile') continue;
    if (typeof data.slug !== 'string' || typeof data.titolo !== 'string' || !Number.isInteger(data.numero)) continue;
    const shown = typeof data.prezzo_eur === 'number' && data.prezzo_eur >= 0 && data.prezzo_visibile !== false;
    catalogo[data.slug] = { numero: data.numero, titolo: data.titolo, prezzo_eur: shown ? data.prezzo_eur : null };
  }
  return catalogo;
}

/** Every published painting (0.6-T6). @returns {Record<string, { numero: number, titolo: string }>} */
export function buildQuadri(contentDir = 'content/quadri') {
  const quadri = {};
  if (!existsSync(contentDir)) return quadri;
  for (const folder of readdirSync(contentDir).sort()) {
    const file = join(contentDir, folder, 'index.md');
    if (!existsSync(file)) continue;
    const { data } = parseIndexMd(readFileSync(file, 'utf8'));
    if (data.pubblicato !== true) continue;
    if (typeof data.slug !== 'string' || typeof data.titolo !== 'string' || !Number.isInteger(data.numero)) continue;
    quadri[data.slug] = { numero: data.numero, titolo: data.titolo };
  }
  return quadri;
}

/**
 * Every painting with all its fields, unpublished ones too, for the paintings
 * editor (0.7-T4): only the artist area's route hands it out, after the role check.
 */
export function buildEditor(contentDir = 'content/quadri') {
  const quadri = [];
  if (!existsSync(contentDir)) return quadri;
  for (const folder of readdirSync(contentDir).sort()) {
    const file = join(contentDir, folder, 'index.md');
    if (!existsSync(file)) continue;
    const { data, body } = parseIndexMd(readFileSync(file, 'utf8'));
    const { immagine: _immagine, foto_provvisoria: _provvisoria, in_offerta: _offerta, ...campi } = data;
    if (typeof data.slug === 'string') quadri.push({ ...campi, ...(body ? { storia: storiaDaMarkdown(body) } : {}) });
  }
  return quadri.sort((a, b) => a.numero - b.numero);
}

/** Every page of the diary, in reading order, as the editor needs it. A page's id is its folder. */
export function buildDiario(contentDir = 'content/diario') {
  if (!existsSync(contentDir)) return [];
  const pagine = readdirSync(contentDir)
    .filter((id) => existsSync(join(contentDir, id, 'index.md')))
    .map((id) => {
      const { data, body } = parseIndexMd(readFileSync(join(contentDir, id, 'index.md'), 'utf8'));
      return {
        id,
        ordine: data.ordine,
        titolo: data.titolo,
        pubblicata: data.pubblicata === true,
        testo: storiaDaMarkdown(body),
        foto: data.foto ?? [],
        video: Boolean(data.video),
        audio: Boolean(data.audio),
        da_confermare: data.da_confermare ?? [],
      };
    });
  return inOrdine(pagine);
}

/** The ids of the published pages, in reading order. @returns {string[]} */
export function buildPagine(contentDir = 'content/diario') {
  return buildDiario(contentDir).filter((p) => p.pubblicata).map((p) => p.id);
}

export function renderCatalogo(catalogo, quadri = {}, editor = [], pagine = [], diario = []) {
  return `// Generated by scripts/generate-worker-catalogo.mjs at build time — do not edit.
export const CATALOGO = ${JSON.stringify(catalogo, null, 2)};
export const QUADRI = ${JSON.stringify(quadri, null, 2)};
export const EDITOR = ${JSON.stringify(editor)};
export const PAGINE_DIARIO = ${JSON.stringify(pagine)};
export const DIARIO = ${JSON.stringify(diario)};
`;
}

function main() {
  const catalogo = buildCatalogo();
  const quadri = buildQuadri();
  mkdirSync(dirname(OUT_FILE), { recursive: true });
  writeFileSync(OUT_FILE, renderCatalogo(catalogo, quadri, buildEditor(), buildPagine(), buildDiario()));
  console.log(`${OUT_FILE}: ${Object.keys(catalogo).length} painting(s) can be requested, ${Object.keys(quadri).length} published`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main();
