#!/usr/bin/env node
// Turns the files in uploads/inbox/ into painting entries in content/quadri/
// (0.3-T3, D48). Run by .github/workflows/upload-quadri.yml; see docs/uploads.md.
//
// Every image becomes content/quadri/<NN>-<slug>/{originale.<ext>,index.md};
// processed files (image + its details .txt) are removed from the inbox.
// Anything it cannot process is left untouched and reported as a warning.
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, extname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import sharp from 'sharp';
import { ritaglio } from '../src/lib/ritaglio.mjs';
import { LATO_MINIMO, LATO_MINIMO_VENDITA, LIMITI, slugify, stripAccents, uniqueSlug } from '../src/lib/editor-quadri.mjs';
import { checkProporzioni, formatPrezzo } from '../src/lib/quadro-dettagli.mjs';
import { folderArchive, ghArchive } from './archivio-foto.mjs';
import { inboxFiles, renderMarker } from './arrivi.mjs';
import { decodeHeic } from './heic.mjs';

export { slugify, stripAccents, uniqueSlug };

// Windows keeps cached input files open, which would block deleting them.
sharp.cache(false);

// D81: hallway originals stay under 1 MiB; sale originals keep quality for zooming.
export const MAX_LONG_SIDE = 4000;
export const HALLWAY_MAX_BYTES = 1024 * 1024;
const HALLWAY_QUALITIES = [88, 82, 76, 70];
const HALLWAY_FALLBACK_QUALITY = 76;
const HALLWAY_FALLBACK_SIDES = [3200, 2560, 2048];
// D85: the high-quality photo (`alta-qualita.*`) of a painting for sale, for zooming.
export const HQ_MAX_LONG_SIDE = 6000;
export const HQ_QUALITY = 92;
// D196: the zoom photo on the site is at most 15 MiB; the archive keeps up to 25 MiB.
export const ZOOM_MAX_BYTES = 15 * 1024 * 1024;
const ZOOM_QUALITY = 85;
const ZOOM_FALLBACK_SIDES = [5000, 4000];
// D197: a photo under 1600 px on the long side is flagged, under 3000 px for a painting for sale.
export const MIN_LONG_SIDE = LATO_MINIMO;
export const MIN_LONG_SIDE_SALE = LATO_MINIMO_VENDITA;
// D176, D191: the archived photo is the D85 encoding, re-encoded as JPEG when over 25 MiB.
export const ARCHIVE_MAX_BYTES = 25 * 1024 * 1024;
const ARCHIVE_FALLBACK_QUALITIES = [92, 85];
// D175, D192: tags in the details file.
export const MAX_ETICHETTE = LIMITI.etichette;
export const MAX_ETICHETTA_LENGTH = LIMITI.etichetta;
const HQ_SUFFIX = /[-_]hq$/i;
const HQ_FILE = /^alta-qualita\./;
// D195: iPhone photos are decoded to raw pixels and stored as JPEG.
const IMAGE_FORMATS = { '.jpg': 'jpg', '.jpeg': 'jpg', '.png': 'png', '.webp': 'webp', '.heic': 'heic', '.heif': 'heic' };
const SHEET_EXTENSION = '.xlsx';
// "Segnaposto · Collina", or "Segnaposto ritratto" (placeholder 08 has no details file).
const PLACEHOLDER_TITLE = /^Segnaposto(?: ·| |$)/;
const DEFAULT_ALT_TEMPLATE = 'Dipinto di Marina Esempio: {titolo}';
const KNOWN_KEYS = ['titolo', 'anno', 'tecnica', 'dimensioni', 'forma', 'alt', 'provvisoria', 'in_vendita', 'etichette', 'foto_piccola', 'tela', 'profondita'];

const collator = new Intl.Collator('it', { numeric: true, sensitivity: 'base' });

/** "03-barca_sul-lago.jpg" → "Barca sul lago". */
export function titleFromFilename(fileName) {
  const base = basename(fileName, extname(fileName))
    .replace(/^\d+[\s._-]*/, '')
    .replace(/[-_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!base) return 'Senza titolo';
  return base.charAt(0).toUpperCase() + base.slice(1);
}

function parseNumber(text) {
  const n = Number(text.replace(',', '.'));
  return Number.isFinite(n) && n > 0 ? n : null;
}

/** A price in euro: `450`, `450,50`, `450 €`, `450 EUR`; null when invalid. */
export function parsePrezzo(text) {
  const p = String(text).trim().match(PRICE_RE);
  return p ? parseNumber(p[1]) : null;
}

const MEASURE_RE = /^(\d+(?:[.,]\d+)?)\s*[xX×]\s*(\d+(?:[.,]\d+)?)$/;
const ROUND_RE = /^(?:tondo|ø)\s*(\d+(?:[.,]\d+)?)$/iu;
const PRICE_RE = /^(\d+(?:[.,]\d{1,2})?)\s*(?:eur|euro|€)?$/iu;
const upperFirst = (text) => text.charAt(0).toLocaleUpperCase('it') + text.slice(1);

/**
 * Reads the details a file name carries (D73):
 * `titolo-tecnica-misure` or `titolo-tecnica-misure-In_vendita-prezzoEUR`,
 * underscores are spaces, `misure` is `LxH` in cm or `tondo50` / `Ø50`.
 * Returns { fields, warnings, matched }; `matched` is false when there is no
 * measure segment, and then only the old title-from-name fallback is used.
 */
export function parseFilename(fileName) {
  let base = basename(fileName, extname(fileName)).normalize('NFC');
  const dup = extname(base).toLowerCase();
  if (IMAGE_FORMATS[dup]) base = base.slice(0, -dup.length);
  const segments = base.split('-').map((s) => s.replace(/_/g, ' ').replace(/\s+/g, ' ').trim());

  let at = -1;
  let measure = null;
  for (let i = 2; i < segments.length && at === -1; i += 1) {
    const d = segments[i].match(MEASURE_RE);
    const r = segments[i].match(ROUND_RE);
    if (d && parseNumber(d[1]) && parseNumber(d[2])) {
      at = i;
      measure = { dimensioni_cm: { larghezza: parseNumber(d[1]), altezza: parseNumber(d[2]) } };
    } else if (r && parseNumber(r[1])) {
      at = i;
      const diametro = parseNumber(r[1]);
      measure = { forma: 'tondo', dimensioni_cm: { larghezza: diametro, altezza: diametro } };
    }
  }
  const titleParts = at === -1 ? [] : segments.slice(0, at - 1);
  const titolo = titleParts.join('-');
  if (!titolo) {
    return {
      fields: { titolo: titleFromFilename(fileName) },
      warnings: ['nome del file non nel formato titolo-tecnica-misure'],
      matched: false,
    };
  }

  const warnings = [];
  const fields = { titolo: upperFirst(titolo), ...measure };
  if (titleParts.length > 1) warnings.push('titolo con trattino, controlla');
  if (segments[at - 1]) fields.tecnica = upperFirst(segments[at - 1]);

  const rest = segments.slice(at + 1);
  let i = 0;
  if (rest[i] && /^in vendita$/i.test(rest[i])) {
    fields.in_vendita = true;
    i += 1;
    const p = rest[i]?.match(PRICE_RE);
    if (p && parseNumber(p[1])) {
      fields.prezzo_eur = parseNumber(p[1]);
      i += 1;
    } else {
      warnings.push('«In vendita» senza un prezzo valido (prezzo omesso)');
    }
  }
  for (const extra of rest.slice(i)) warnings.push(`parte del nome ignorata: «${extra}»`);
  return { fields, warnings, matched: true };
}

/**
 * D192: `etichette: Mare, Paesaggio  ligure` → ["mare", "paesaggio ligure"].
 * Trimmed, inner spaces collapsed, lowercased (Italian locale), duplicates
 * dropped, order kept. A tag over 40 characters, or any tag past the 20th, is
 * dropped with a warning.
 */
export function parseEtichette(value) {
  const tags = [];
  const warnings = [];
  for (const part of value.split(',')) {
    const tag = part.replace(/\s+/g, ' ').trim().toLocaleLowerCase('it');
    if (!tag || tags.includes(tag)) continue;
    if ([...tag].length > MAX_ETICHETTA_LENGTH) {
      warnings.push(`etichetta troppo lunga (oltre ${MAX_ETICHETTA_LENGTH} caratteri), omessa: «${tag.slice(0, 20)}…»`);
    } else if (tags.length >= MAX_ETICHETTE) {
      warnings.push(`troppe etichette (al massimo ${MAX_ETICHETTE}), omessa: «${tag}»`);
    } else {
      tags.push(tag);
    }
  }
  return { tags, warnings };
}

/**
 * Parses a details file. Invalid or unknown values never throw: the field is
 * left out and a warning is returned.
 */
export function parseDetails(text) {
  const warnings = [];
  const fields = {};
  // D197: accepts a small photo on purpose; a setting of this run, never stored in index.md.
  let fotoPiccolaOk;
  const lines = text.replace(/^﻿/, '').split(/\r?\n/);
  const sep = lines.findIndex((line) => line.trim() === '---');
  const head = sep === -1 ? lines : lines.slice(0, sep);
  const story = sep === -1 ? '' : lines.slice(sep + 1).join('\n').trim();

  for (const line of head) {
    if (!line.trim()) continue;
    const m = line.match(/^([^:]+):(.*)$/);
    if (!m) {
      warnings.push(`Riga non riconosciuta nei dettagli: «${line.trim()}»`);
      continue;
    }
    const key = stripAccents(m[1].trim().toLowerCase());
    const value = m[2].trim();
    if (!KNOWN_KEYS.includes(key)) {
      warnings.push(`Chiave sconosciuta nei dettagli: «${m[1].trim()}» (ignorata)`);
      continue;
    }
    if (!value) continue;

    if (key === 'anno') {
      if (/^\d{4}$/.test(value)) fields.anno = Number(value);
      else warnings.push(`anno non valido: «${value}» (campo omesso)`);
    } else if (key === 'dimensioni') {
      const d = value.match(/^(\d+(?:[.,]\d+)?)\s*[xX×]\s*(\d+(?:[.,]\d+)?)$/);
      const larghezza = d && parseNumber(d[1]);
      const altezza = d && parseNumber(d[2]);
      if (larghezza && altezza) fields.dimensioni_cm = { larghezza, altezza };
      else warnings.push(`dimensioni non valide: «${value}» (campo omesso; usa «larghezza x altezza»)`);
    } else if (key === 'forma') {
      const f = stripAccents(value.toLowerCase());
      if (f === 'rettangolare' || f === 'tondo') fields.forma = f;
      else warnings.push(`forma non valida: «${value}» (uso «rettangolare»)`);
    } else if (key === 'in_vendita') {
      const v = stripAccents(value.toLowerCase());
      if (v === 'si') fields.in_vendita = true;
      else if (v === 'no') fields.in_vendita = false;
      else warnings.push(`in_vendita non valido: «${value}» (campo omesso; usa «sì» o «no»)`);
    } else if (key === 'etichette') {
      const { tags, warnings: tagWarnings } = parseEtichette(value);
      if (tags.length) fields.etichette = tags;
      warnings.push(...tagWarnings);
    } else if (key === 'tela') {
      const v = stripAccents(value.toLowerCase());
      if (v === 'si') fields.tela = true;
      else if (v === 'no') fields.tela = false;
      else warnings.push(`tela non valida: «${value}» (campo omesso; usa «sì» o «no»)`);
    } else if (key === 'profondita') {
      const cm = /^\d+(?:[.,]\d+)?(?:\s*cm)?$/i.test(value) ? parseNumber(value.replace(/\s*cm$/i, '')) : null;
      if (cm && cm <= LIMITI.profondita) fields.profondita = cm;
      else warnings.push(`profondita non valida: «${value}» (campo omesso; in cm, al massimo ${LIMITI.profondita})`);
    } else if (key === 'provvisoria') {
      const p = stripAccents(value.toLowerCase());
      if (p === 'si') fields.foto_provvisoria = true;
      else if (p === 'no') fields.foto_provvisoria = false;
      else warnings.push(`provvisoria non valida: «${value}» (uso «no»)`);
    } else if (key === 'foto_piccola') {
      const f = stripAccents(value.toLowerCase());
      if (f === 'si') fotoPiccolaOk = true;
      else if (f === 'no') fotoPiccolaOk = false;
      else warnings.push(`foto_piccola non valido: «${value}» (uso «no»; usa «sì» o «no»)`);
    } else {
      fields[key] = value;
    }
  }
  return { fields, story, hasStory: sep !== -1, fotoPiccolaOk, warnings };
}

/** Highest `numero` already used by a folder in content/quadri/, or 0. */
export function highestNumero(contentDir) {
  if (!existsSync(contentDir)) return 0;
  let max = 0;
  for (const entry of readdirSync(contentDir, { withFileTypes: true })) {
    const m = entry.isDirectory() && entry.name.match(/^(\d+)-/);
    if (m) max = Math.max(max, Number(m[1]));
  }
  return max;
}

/**
 * Deletes the placeholder paintings ("Segnaposto · …", D49) from
 * content/quadri/. Returns how many folders were removed.
 */
export function removePlaceholders(contentDir) {
  if (!existsSync(contentDir)) return 0;
  let removed = 0;
  for (const entry of readdirSync(contentDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const indexPath = join(contentDir, entry.name, 'index.md');
    if (!existsSync(indexPath)) continue;
    const m = readFileSync(indexPath, 'utf8').match(/^titolo:\s*(".*")\s*$/m);
    let titolo = '';
    try {
      titolo = m ? JSON.parse(m[1]) : '';
    } catch {
      continue;
    }
    if (PLACEHOLDER_TITLE.test(titolo)) {
      rmSync(join(contentDir, entry.name), { recursive: true, force: true });
      removed += 1;
    }
  }
  return removed;
}

/** slug → folder name, for every folder in content/quadri/. */
function existingFolders(contentDir) {
  const folders = new Map();
  if (!existsSync(contentDir)) return folders;
  for (const entry of readdirSync(contentDir, { withFileTypes: true })) {
    const m = entry.isDirectory() && entry.name.match(/^\d+-(.+)$/);
    if (m) folders.set(m[1], entry.name);
  }
  return folders;
}

/** Lists processable images (file-name order) and warnings for everything else. */
export function scanInbox(inboxDir, contentDir) {
  const warnings = [];
  const files = existsSync(inboxDir)
    ? readdirSync(inboxDir, { withFileTypes: true })
        .filter((e) => e.isFile() && e.name !== '.gitkeep')
        .map((e) => e.name)
    : [];
  files.sort((a, b) => collator.compare(a, b));

  const images = [];
  const sheets = [];
  const texts = new Map();
  for (const name of files) {
    const ext = extname(name).toLowerCase();
    if (IMAGE_FORMATS[ext]) images.push(name);
    else if (ext === '.txt') texts.set(basename(name, extname(name)).toLowerCase(), name);
    // D182: library sheets; "~$…" is Excel's lock file for an open sheet.
    else if (ext === SHEET_EXTENSION && !name.startsWith('~$')) sheets.push(name);
    else warnings.push(`File non supportato, lasciato nella cartella: ${name}`);
  }

  const used = new Set();
  const items = images.map((name) => {
    const base = basename(name, extname(name));
    const key = base.toLowerCase();
    const detailsName = texts.has(key) && !used.has(key) ? texts.get(key) : null;
    if (detailsName) used.add(key);
    return { name, base, format: IMAGE_FORMATS[extname(name).toLowerCase()], detailsName, hq: HQ_SUFFIX.test(base) };
  });
  // D100: a details file alone updates the painting whose title it carries.
  const folders = existingFolders(contentDir);
  const textItems = [];
  for (const [key, name] of texts) {
    if (used.has(key)) continue;
    const slug = slugify(titleFromFilename(name));
    if (contentDir && slug && folders.has(slug)) textItems.push({ name, detailsName: name, folder: folders.get(slug) });
    else warnings.push(`File di dettagli senza quadro corrispondente, lasciato nella cartella: ${name}`);
  }
  return { items, textItems, sheets, warnings };
}

/**
 * What the encoders take as a photo: a file path, a buffer, or the raw pixels
 * of a decoded HEIC picture (D195).
 */
function openImage(src) {
  return typeof src === 'string' || Buffer.isBuffer(src) ? sharp(src) : sharp(src.data, { raw: src.raw });
}

/**
 * The part of a photo that shows on the site (0.7-T11, D286), as the encoders
 * take it: raw upright pixels, or `src` untouched when the whole photo shows.
 */
export async function ritagliaFoto(src, quadro) {
  const { autoOrient } = await openImage(src).metadata();
  const parte = ritaglio(quadro, autoOrient.width, autoOrient.height);
  if (!parte) return src;
  const { data, info } = await openImage(src).rotate().flatten({ background: '#ffffff' }).extract(parte).raw().toBuffer({ resolveWithObject: true });
  return { data, raw: { width: info.width, height: info.height, channels: info.channels } };
}

/** The archived photo as the zoom of a painting takes it: the same part the site shows. */
export async function ritagliaArchivio(photo, quadro) {
  const parte = quadro.inquadratura ? await ritagliaFoto(photo.buffer, quadro) : photo.buffer;
  return parte === photo.buffer ? photo : { ...photo, ...(await encodeHighQuality(parte, photo.ext)), warnings: photo.warnings };
}

/** A received photo as the encoders take it: its path, or its decoded pixels for HEIC (D195). */
export async function loadSource(path, format) {
  return format === 'heic' ? decodeHeic(readFileSync(path)) : path;
}

function basePipeline(input, side) {
  return openImage(input)
    .rotate()
    .flatten({ background: '#ffffff' })
    .resize({ width: side, height: side, fit: 'inside', withoutEnlargement: true });
}

/**
 * Hallway rule (D81): a JPEG under `maxBytes`. Long side at most 4000 px,
 * quality 88 → 82 → 76 → 70; if still too big, quality 76 at 3200 → 2560 →
 * 2048 px. The first result under the limit wins; never below 2048 px.
 * Encodes into buffers and measures them; nothing is written here.
 */
export async function encodeUnder(input, maxBytes = HALLWAY_MAX_BYTES) {
  const attempt = async (side, quality) => {
    const { data, info } = await basePipeline(input, side).jpeg({ quality }).toBuffer({ resolveWithObject: true });
    return { buffer: data, width: info.width, height: info.height, quality, overLimit: data.length > maxBytes };
  };
  let result;
  for (const quality of HALLWAY_QUALITIES) {
    result = await attempt(MAX_LONG_SIDE, quality);
    if (!result.overLimit) return result;
  }
  for (const side of HALLWAY_FALLBACK_SIDES) {
    result = await attempt(side, HALLWAY_FALLBACK_QUALITY);
    if (!result.overLimit) return result;
  }
  return result;
}

/**
 * Encodes a painting's normal photo (D81, D85): always `originale.jpg` under
 * 1 MiB, for sale or not. Rotates by EXIF and strips all metadata. Returns a
 * buffer, not a file.
 */
export async function encodeOriginal(srcPath) {
  const r = await encodeUnder(srcPath);
  const warnings = r.overLimit ? ['oltre 1 MB anche a 2048 px'] : [];
  return { buffer: r.buffer, ext: 'jpg', pixels: { width: r.width, height: r.height }, warnings };
}

/**
 * Encodes the high-quality photo of a painting for sale (D85): long side at
 * most 6000 px, JPEG/WebP quality 92, PNG kept, no byte cap, no metadata.
 */
export async function encodeHighQuality(srcPath, format, quality = HQ_QUALITY) {
  // A HEIC photo is stored as JPEG (D195).
  const ext = format === 'heic' ? 'jpg' : format;
  let pipeline = openImage(srcPath).rotate().resize({
    width: HQ_MAX_LONG_SIDE,
    height: HQ_MAX_LONG_SIDE,
    fit: 'inside',
    withoutEnlargement: true,
  });
  if (ext === 'png') pipeline = pipeline.png();
  else if (ext === 'webp') pipeline = pipeline.webp({ quality });
  else pipeline = pipeline.jpeg({ quality });
  const { data, info } = await pipeline.toBuffer({ resolveWithObject: true });
  // A photo that is too small is reported by the caller (D197), not here.
  return { buffer: data, ext, pixels: { width: info.width, height: info.height }, warnings: [] };
}

/**
 * The photo that goes to the archive (D176, D191): the D85 encoding of the
 * received file; when that is over 25 MiB, JPEG at quality 92, then 85. `encode`
 * is injectable for tests. A photo still over the limit after quality 85 is
 * returned with a warning rather than lost.
 */
export async function encodeArchivePhoto(srcPath, format, encode = encodeHighQuality) {
  let result = await encode(srcPath, format);
  if (result.buffer.length <= ARCHIVE_MAX_BYTES) return result;
  const warnings = [...result.warnings];
  for (const quality of ARCHIVE_FALLBACK_QUALITIES) {
    result = await encode(srcPath, 'jpg', quality);
    if (result.buffer.length <= ARCHIVE_MAX_BYTES) return { ...result, warnings: [...warnings, ...result.warnings] };
  }
  return { ...result, warnings: [...warnings, 'foto in archivio oltre 25 MiB anche a qualità 85'] };
}

async function reencodeJpeg(bytes, side, quality) {
  const { data, info } = await sharp(bytes)
    .resize({ width: side, height: side, fit: 'inside', withoutEnlargement: true })
    .jpeg({ quality })
    .toBuffer({ resolveWithObject: true });
  return { buffer: data, pixels: { width: info.width, height: info.height } };
}

/**
 * The zoom photo of a painting for sale (D196): the archived photo itself when
 * it is at most 15 MiB; otherwise a JPEG at quality 85, then with the long side
 * at 5000 px, then at 4000 px, until it fits. `reencode(bytes, side, quality)`
 * is injectable for tests. Still over the limit at 4000 px: returned with a warning.
 */
export async function encodeZoomPhoto(photo, reencode = reencodeJpeg) {
  if (photo.buffer.length <= ZOOM_MAX_BYTES) return photo;
  const longSide = Math.max(photo.pixels.width, photo.pixels.height);
  let result;
  for (const side of [longSide, ...ZOOM_FALLBACK_SIDES.filter((s) => s < longSide)]) {
    result = await reencode(photo.buffer, side, ZOOM_QUALITY);
    if (result.buffer.length <= ZOOM_MAX_BYTES) return { ...photo, ...result, ext: 'jpg' };
  }
  return { ...photo, ...result, ext: 'jpg', warnings: [...photo.warnings, 'foto per lo zoom oltre 15 MiB anche a 4000 px'] };
}

const megabytes = (bytes) => (bytes / (1024 * 1024)).toFixed(1).replace('.', ',');

/** D196: the warning for a received or archived photo over 15 MiB, or null. */
export function bigPhotoWarning(titolo, ...sizes) {
  const biggest = Math.max(...sizes);
  return biggest > ZOOM_MAX_BYTES ? `«${titolo}»: foto grande (${megabytes(biggest)} MB), sul sito ridotta per lo zoom; in archivio resta intera` : null;
}

/** Title of an `-HQ` file: its first dash-separated segment, underscores as spaces. */
export function hqTitle(base) {
  const first = base.replace(HQ_SUFFIX, '').split('-')[0].replace(/_/g, ' ').replace(/\s+/g, ' ').trim();
  return first.charAt(0).toLocaleUpperCase('it') + first.slice(1);
}

/**
 * A painting (back) on sale with no new photo (D176): its zoom photo is rebuilt
 * from the archive. `trovata` is false when the archive has nothing for it.
 * `quadro`: its fields, for the part of the photo it shows (0.7-T11).
 * Throws when the archive cannot be read.
 */
export async function zoomDaArchivio({ dir, slug, archive, work, quadro = {} }) {
  const got = await archive.get(slug, join(work, 'get'));
  if (!got) return { trovata: false, warnings: [] };
  const ext = extname(got).slice(1).toLowerCase();
  const bytes = readFileSync(got);
  if (!quadro.inquadratura && bytes.length <= ZOOM_MAX_BYTES) {
    copyFileSync(got, join(dir, `alta-qualita.${ext}`));
    return { trovata: true, warnings: [] };
  }
  const { width, height } = await sharp(bytes).metadata();
  const zoom = await encodeZoomPhoto(await ritagliaArchivio({ buffer: bytes, ext, pixels: { width, height }, warnings: [] }, quadro));
  writeFileSync(join(dir, `alta-qualita.${zoom.ext}`), zoom.buffer);
  return { trovata: true, warnings: zoom.warnings };
}

/** The painting's zoom photo in its folder, or null. */
export function fileHq(dir) {
  return readdirSync(dir).find((f) => HQ_FILE.test(f)) ?? null;
}

export function removeHq(dir) {
  let removed = false;
  for (const f of readdirSync(dir)) {
    if (HQ_FILE.test(f)) {
      rmSync(join(dir, f));
      removed = true;
    }
  }
  return removed;
}

function hasHq(dir) {
  return fileHq(dir) !== null;
}

/** Reads an index.md written by renderIndexMd (or by hand). */
export function parseIndexMd(text) {
  const m = text.replace(/^﻿/, '').match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (!m) return { data: {}, body: '' };
  const data = {};
  let nested = null;
  for (const line of m[1].split(/\r?\n/)) {
    const sub = nested && line.match(/^\s+(\w+):\s*(.*)$/);
    if (sub) {
      data[nested][sub[1]] = Number(sub[2]);
      continue;
    }
    const kv = line.match(/^(\w+):\s*(.*)$/);
    if (!kv) continue;
    const [, key, raw] = kv;
    nested = null;
    if (raw === '') {
      nested = key;
      data[key] = {};
    } else if (/^["[{]/.test(raw)) {
      try {
        data[key] = JSON.parse(raw);
      } catch {
        data[key] = raw;
      }
    } else if (raw === 'true' || raw === 'false') data[key] = raw === 'true';
    else if (/^-?\d+(?:\.\d+)?$/.test(raw)) data[key] = Number(raw);
    else data[key] = raw;
  }
  return { data, body: m[2].trim() };
}

const q = (value) => JSON.stringify(value);

export function renderIndexMd(entry, story) {
  const lines = [
    '---',
    `numero: ${entry.numero}`,
    `titolo: ${q(entry.titolo)}`,
    `slug: ${q(entry.slug)}`,
  ];
  if (entry.anno) lines.push(`anno: ${entry.anno}`);
  if (entry.tecnica) lines.push(`tecnica: ${q(entry.tecnica)}`);
  if (entry.dimensioni_cm) {
    lines.push('dimensioni_cm:');
    lines.push(`  larghezza: ${entry.dimensioni_cm.larghezza}`);
    lines.push(`  altezza: ${entry.dimensioni_cm.altezza}`);
  }
  if (entry.inquadratura) {
    lines.push('inquadratura:', ...['cx', 'cy', 'scala'].map((k) => `  ${k}: ${entry.inquadratura[k]}`));
  }
  if (entry.etichette?.length) lines.push(`etichette: [${entry.etichette.map(q).join(', ')}]`);
  if (entry.tela) {
    lines.push('tela: true');
    if (entry.profondita) lines.push(`profondita: ${entry.profondita}`);
  }
  lines.push(
    `forma: ${entry.forma}`,
    `immagine: ${q(`./${entry.immagine}`)}`,
    `alt: ${q(entry.alt)}`,
    `foto_provvisoria: ${entry.foto_provvisoria}`,
    `in_vendita: ${entry.in_vendita === true}`,
    ...(entry.prezzo_eur ? [`prezzo_eur: ${entry.prezzo_eur}`] : []),
    ...(entry.prezzo_visibile === undefined ? [] : [`prezzo_visibile: ${entry.prezzo_visibile}`]),
    `stato: ${entry.stato ?? 'disponibile'}`,
    ...(entry.venduto_il ? [`venduto_il: ${entry.venduto_il}`] : []),
    ...(entry.in_offerta === undefined ? [] : [`in_offerta: ${entry.in_offerta}`]),
    `pubblicato_il: ${entry.pubblicato_il}`,
    `pubblicato: ${entry.pubblicato ?? true}`,
    '---',
    '',
  );
  return lines.join('\n') + '\n' + (story ? `${story}\n` : '');
}

/**
 * Processes the whole inbox. Returns { entries, warnings }; processed source
 * files are deleted from the inbox, everything else is left untouched.
 */
/**
 * D105: the line for "Misure da controllare" when a stated size does not match
 * the photo, or null. The stored size is never changed by this check.
 */
export function misureWarning(titolo, dimensioni_cm, widthPx, heightPx, forma) {
  const c = checkProporzioni(dimensioni_cm, widthPx, heightPx, 0.03, forma);
  const l = dimensioni_cm?.larghezza;
  const a = dimensioni_cm?.altezza;
  if (c.kind === 'invertite') {
    return `«${titolo}»: misure ${l} x ${a} cm, ma la foto è ${widthPx >= heightPx ? 'orizzontale' : 'verticale'}: forse ${a} x ${l} cm?`;
  }
  if (c.kind === 'diverse') {
    return `«${titolo}»: le proporzioni della foto (${widthPx} x ${heightPx} px) non corrispondono alle misure ${l} x ${a} cm: controlla le misure o il ritaglio della foto`;
  }
  return null;
}

/** Writes a received photo (as encoded) to a temp file and puts it in the archive. */
async function archivePhoto(archive, work, slug, photo) {
  const path = join(work, `foto.${photo.ext}`);
  writeFileSync(path, photo.buffer);
  await archive.put(slug, path);
}

/**
 * Processes the whole inbox (D176, D191). `archive` is one of the adapters of
 * scripts/archivio-foto.mjs: every accepted painting photo and `-HQ` photo is
 * archived, and a painting that ends the run for sale gets its `alta-qualita.*`
 * from the photo received now or, failing that, from the archive. Returns
 * { entries, warnings, removed, hqUpdates, hqRemoved, misure, zoomFromArchive,
 * archiveFailures }; processed source files are deleted from the inbox,
 * everything else is left untouched.
 */
export async function processInbox({
  inboxDir,
  contentDir,
  archive,
  today = new Date().toISOString().slice(0, 10),
  altTemplate = DEFAULT_ALT_TEMPLATE,
}) {
  if (!archive) throw new Error('processInbox: archive is required');
  const work = mkdtempSync(join(tmpdir(), 'quadri-'));
  try {
    return await runInbox({ inboxDir, contentDir, archive, today, altTemplate, work });
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

async function runInbox({ inboxDir, contentDir, archive, today, altTemplate, work }) {
  const scan = scanInbox(inboxDir, contentDir);
  const warnings = [...scan.warnings];
  const entries = [];
  // D182, D198: with a library sheet in the inbox, its rows decide which photos
  // become paintings and in which order; photos it does not name are left aside.
  const sheets = await readSheets(inboxDir, scan.sheets, warnings);
  let queue;
  let hqItems;
  if (sheets.length) {
    const byName = new Map(scan.items.map((i) => [fileKey(i.name), i]));
    const named = new Set();
    queue = [];
    for (const sheet of sheets) {
      for (const row of sheet.rows) {
        const item = byName.get(fileKey(row.foto));
        if (!item) {
          warnings.push(`riga ${row.riga}: foto «${row.foto}» non trovata, caricala e la riga verrà elaborata`);
          continue;
        }
        named.add(item.name);
        queue.push({ item, row, sheet });
      }
    }
    for (const item of scan.items) {
      if (!item.hq && !named.has(item.name)) warnings.push(`${item.name}: foto non presente nel foglio, lasciata nella cartella`);
    }
    hqItems = scan.items.filter((i) => i.hq && !named.has(i.name));
  } else {
    queue = scan.items.filter((i) => !i.hq).map((item) => ({ item }));
    hqItems = scan.items.filter((i) => i.hq);
  }
  // D49: the first real upload replaces the placeholder set.
  const removed = queue.length > 0 ? removePlaceholders(contentDir) : 0;
  const folders = existingFolders(contentDir);
  const createdNow = new Set();
  let numero = highestNumero(contentDir);

  const hqUpdates = [];
  const hqRemoved = [];
  const misure = [];
  const zoomFromArchive = [];
  const fotoPiccole = [];
  // Inbox files to delete once every painting is written (a photo may be named by two rows).
  const consumed = new Set();
  let archiveFailures = 0;
  // folder → what this run did to the painting's photo; the zoom photo is
  // settled at the end, once every painting's sale status is final.
  const touched = new Map();
  const touch = (folder, titolo, slug, source) => {
    const t = touched.get(folder) ?? { photo: null, archived: null, hqUpdate: null };
    Object.assign(t, { titolo, slug, source });
    touched.set(folder, t);
    return t;
  };
  const archiveFailed = (titolo, err) => {
    archiveFailures += 1;
    warnings.push(`«${titolo}»: foto non salvata in archivio, rilancia l'Action`);
    console.error(`archivio: «${titolo}»: ${err.message}`);
  };

  for (const { item, row, sheet } of queue) {
    const itemWarnings = [];
    const named = parseFilename(item.name);
    let fields = named.fields;
    let story = '';
    let detailsTitle = false;
    let fotoPiccolaOk = false;
    if (row) {
      // D182: the row's fields win over the file name's; a name that does not
      // follow the format (IMG_1234.jpg) says nothing and is not reported.
      fields = { ...(named.matched ? named.fields : {}), ...row.fields };
      story = row.story;
      fotoPiccolaOk = row.fotoPiccolaOk;
      warnings.push(...row.warnings);
      if (named.matched) itemWarnings.push(...named.warnings);
    } else {
      itemWarnings.push(...named.warnings);
    }
    if (item.detailsName) {
      // A details file for the same photo still wins over the row.
      const parsed = parseDetails(readFileSync(join(inboxDir, item.detailsName), 'utf8'));
      fields = { ...fields, ...parsed.fields };
      story = parsed.story || story;
      fotoPiccolaOk = parsed.fotoPiccolaOk ?? fotoPiccolaOk;
      detailsTitle = Boolean(parsed.fields.titolo);
      itemWarnings.push(...parsed.warnings);
    }
    const titolo = fields.titolo;
    const inVendita = fields.in_vendita === true;

    let encoded;
    let photo;
    let received;
    try {
      const src = await loadSource(join(inboxDir, item.name), item.format);
      encoded = await encodeOriginal(src);
      photo = await encodeArchivePhoto(src, item.format);
      received = statSync(join(inboxDir, item.name)).size;
    } catch (err) {
      warnings.push(`${item.name}: immagine non elaborabile (${err.message}), lasciata nella cartella`);
      continue;
    }
    itemWarnings.push(...encoded.warnings);
    const immagine = `originale.${encoded.ext}`;

    // D82: the same title replaces the painting instead of adding a duplicate.
    const baseSlug = slugify(titolo);
    const existingFolder = baseSlug ? folders.get(baseSlug) : undefined;
    let entry;
    let folder;
    let azione;
    if (existingFolder) {
      folder = existingFolder;
      const dir = join(contentDir, folder);
      const prev = parseIndexMd(readFileSync(join(dir, 'index.md'), 'utf8'));
      const old = prev.data;
      const sameBatch = createdNow.has(folder);
      if (sameBatch) {
        itemWarnings.push("stesso titolo di un altro file di questa consegna, vale l'ultimo");
        const at = entries.findIndex((e) => e.folder === folder);
        if (at !== -1) entries.splice(at, 1);
      }
      if (old.in_vendita && !inVendita) itemWarnings.push('era in vendita, ora non più (nome senza «In vendita»)');
      const defaultAlt = altTemplate.replace('{titolo}', old.titolo ?? '');
      for (const f of readdirSync(dir)) if (/^(?:originale|intera)\./.test(f)) rmSync(join(dir, f));
      entry = {
        numero: old.numero ?? Number(folder.match(/^\d+/)[0]),
        titolo,
        slug: baseSlug,
        anno: fields.anno ?? old.anno,
        tecnica: fields.tecnica ?? old.tecnica,
        dimensioni_cm: fields.dimensioni_cm ?? old.dimensioni_cm,
        tela: fields.tela ?? old.tela,
        profondita: fields.profondita ?? old.profondita,
        etichette: fields.etichette ?? old.etichette,
        in_vendita: inVendita,
        prezzo_eur: fields.prezzo_eur ?? old.prezzo_eur, // D199: the price stays while not for sale
        forma: fields.forma ?? (fields.dimensioni_cm ? 'rettangolare' : (old.forma ?? 'rettangolare')),
        immagine,
        alt: fields.alt || (old.alt && old.alt !== defaultAlt ? old.alt : altTemplate.replace('{titolo}', titolo)),
        foto_provvisoria: fields.foto_provvisoria ?? false,
        prezzo_visibile: old.prezzo_visibile,
        stato: old.stato,
        venduto_il: old.venduto_il,
        in_offerta: old.in_offerta,
        pubblicato_il: old.pubblicato_il ?? today,
        pubblicato: old.pubblicato,
      };
      story = story || prev.body;
      azione = sameBatch ? 'nuovo' : 'aggiornato';
    } else {
      const slug = uniqueSlug(baseSlug, new Set(folders.keys()));
      numero += 1;
      folder = `${String(numero).padStart(2, '0')}-${slug}`;
      mkdirSync(join(contentDir, folder), { recursive: true });
      folders.set(slug, folder);
      createdNow.add(folder);
      entry = {
        numero,
        titolo,
        slug,
        anno: fields.anno,
        tecnica: fields.tecnica,
        dimensioni_cm: fields.dimensioni_cm,
        tela: fields.tela,
        profondita: fields.profondita,
        etichette: fields.etichette,
        in_vendita: inVendita,
        prezzo_eur: fields.prezzo_eur,
        forma: fields.forma ?? 'rettangolare',
        immagine,
        alt: fields.alt || altTemplate.replace('{titolo}', titolo),
        foto_provvisoria: fields.foto_provvisoria ?? false,
        pubblicato_il: today,
      };
      azione = 'nuovo';
    }
    const dir = join(contentDir, folder);
    writeFileSync(join(dir, immagine), encoded.buffer);
    writeFileSync(join(dir, 'index.md'), renderIndexMd(entry, story));
    {
      const m = misureWarning(entry.titolo, entry.dimensioni_cm, encoded.pixels.width, encoded.pixels.height, entry.forma);
      if (m) misure.push(m);
    }
    // D176: the photo as received goes to the archive; the zoom photo is settled below.
    const t = touch(folder, entry.titolo, entry.slug, item.name);
    Object.assign(t, { photo, archived: null, hqUpdate: null, fotoPiccolaOk });
    try {
      await archivePhoto(archive, work, entry.slug, photo);
      t.archived = { lato: Math.max(photo.pixels.width, photo.pixels.height) };
    } catch (err) {
      archiveFailed(entry.titolo, err);
    }
    consumed.add(item.name);
    if (item.detailsName) consumed.add(item.detailsName);

    entries.push({ ...entry, folder, azione, source: item.name, pixels: encoded.pixels, hasDetails: Boolean(item.detailsName) });
    if (sheet) sheet.elaborate += 1;
    const big = bigPhotoWarning(entry.titolo, received, photo.buffer.length);
    if (big) warnings.push(big);
    for (const w of itemWarnings) warnings.push(`${item.name}: ${w}`);
    if (!named.matched && !row) {
      if (!item.detailsName) warnings.push(`${item.name}: nessun file di dettagli, titolo ricavato dal nome del file`);
      else if (!detailsTitle) warnings.push(`${item.name}: nessun titolo nei dettagli, titolo ricavato dal nome del file`);
    }
  }

  for (const name of consumed) rmSync(join(inboxDir, name), { force: true });
  // A sheet leaves the inbox only when every one of its rows is done (D198).
  for (const sheet of sheets) {
    if (sheet.righe !== null && sheet.elaborate === sheet.righe) rmSync(join(inboxDir, sheet.file));
  }

  // D100: details files alone. Only the keys the file sets change; the story
  // changes only when the file has a `---` section. Image, number, slug and
  // date are never touched.
  for (const item of scan.textItems) {
    const dir = join(contentDir, item.folder);
    const prev = parseIndexMd(readFileSync(join(dir, 'index.md'), 'utf8'));
    const old = prev.data;
    const parsed = parseDetails(readFileSync(join(inboxDir, item.detailsName), 'utf8'));
    const f = parsed.fields;
    const inVendita = f.in_vendita ?? old.in_vendita === true;
    const entry = {
      ...old,
      numero: old.numero ?? Number(item.folder.match(/^\d+/)[0]),
      immagine: String(old.immagine ?? '').replace(/^\.\//, ''),
      titolo: f.titolo ?? old.titolo,
      anno: f.anno ?? old.anno,
      tecnica: f.tecnica ?? old.tecnica,
      dimensioni_cm: f.dimensioni_cm ?? old.dimensioni_cm,
      tela: f.tela ?? old.tela,
      profondita: f.profondita ?? old.profondita,
      etichette: f.etichette ?? old.etichette,
      forma: f.forma ?? (f.dimensioni_cm ? 'rettangolare' : (old.forma ?? 'rettangolare')),
      alt: f.alt ?? old.alt,
      foto_provvisoria: f.foto_provvisoria ?? old.foto_provvisoria ?? false,
      in_vendita: inVendita,
      prezzo_eur: old.prezzo_eur, // D199
    };
    const itemWarnings = [...parsed.warnings];
    if (inVendita && !entry.prezzo_eur) itemWarnings.push('in vendita senza un prezzo');
    if (f.in_vendita === false && old.in_vendita === true) itemWarnings.push('era in vendita, ora non più');
    writeFileSync(join(dir, 'index.md'), renderIndexMd(entry, parsed.hasStory ? parsed.story : prev.body));
    if (f.dimensioni_cm || f.forma) {
      // D100: check the new size against the existing original.
      const original = readdirSync(dir).find((n) => /^originale\./.test(n));
      if (original) {
        const meta = await sharp(join(dir, original)).metadata();
        const m = misureWarning(entry.titolo, entry.dimensioni_cm, meta.width, meta.height, entry.forma);
        if (m) misure.push(m);
      }
    }
    rmSync(join(inboxDir, item.detailsName));
    touch(item.folder, entry.titolo, item.folder.match(/^\d+-(.+)$/)[1], item.name);
    entries.push({ ...entry, folder: item.folder, azione: 'testo', source: item.name, hasDetails: true });
    for (const w of itemWarnings) warnings.push(`${item.name}: ${w}`);
  }

  // D85, D176: `-HQ` photos go last, so they see the sale status this batch
  // ends with. An `-HQ` photo of any painting replaces its archived photo; it
  // also becomes the zoom photo when the painting is for sale.
  for (const item of hqItems) {
    const titolo = hqTitle(item.base);
    const slug = slugify(titolo);
    const folder = slug ? folders.get(slug) : undefined;
    if (!folder) {
      warnings.push(`${item.name}: foto HQ senza quadro corrispondente, lasciata nella cartella`);
      continue;
    }
    const old = parseIndexMd(readFileSync(join(contentDir, folder, 'index.md'), 'utf8')).data;
    let hq;
    let received;
    try {
      hq = await encodeArchivePhoto(await loadSource(join(inboxDir, item.name), item.format), item.format);
      received = statSync(join(inboxDir, item.name)).size;
    } catch (err) {
      warnings.push(`${item.name}: immagine non elaborabile (${err.message}), lasciata nella cartella`);
      continue;
    }
    const t = touch(folder, old.titolo ?? titolo, slug, item.name);
    Object.assign(t, { photo: hq, archived: null });
    try {
      await archivePhoto(archive, work, slug, hq);
      t.archived = { lato: Math.max(hq.pixels.width, hq.pixels.height) };
    } catch (err) {
      archiveFailed(t.titolo, err);
    }
    rmSync(join(inboxDir, item.name));
    t.hqUpdate = { titolo: t.titolo, folder, pixels: hq.pixels, zoom: false };
    hqUpdates.push(t.hqUpdate);
    const big = bigPhotoWarning(t.titolo, received, hq.buffer.length);
    if (big) warnings.push(big);
    for (const w of hq.warnings) warnings.push(`${item.name}: ${w}`);
  }

  // D176: settle every touched painting's zoom photo from its final state.
  for (const [folder, t] of touched) {
    const dir = join(contentDir, folder);
    const idx = parseIndexMd(readFileSync(join(dir, 'index.md'), 'utf8')).data;
    const titolo = idx.titolo ?? t.titolo;
    const sale = idx.in_vendita === true;
    if (t.hqUpdate) t.hqUpdate.zoom = sale;
    if (t.photo) {
      // D197: judged on the final sale status, since a sale needs a bigger photo.
      const lato = Math.max(t.photo.pixels.width, t.photo.pixels.height);
      if (lato < (sale ? MIN_LONG_SIDE_SALE : MIN_LONG_SIDE)) {
        fotoPiccole.push({ titolo, lato, accettata: t.fotoPiccolaOk === true, file: t.source });
      }
    }
    if (sale) {
      if (t.photo) {
        // (a) the photo received in this run, as archived; re-encoded when over 15 MiB (D196).
        removeHq(dir);
        const zoom = await encodeZoomPhoto(await ritagliaArchivio(t.photo, idx));
        writeFileSync(join(dir, `alta-qualita.${zoom.ext}`), zoom.buffer);
        for (const w of zoom.warnings) {
          if (!t.photo.warnings.includes(w) || !t.hqUpdate) warnings.push(`${t.source}: ${w}`);
        }
      } else if (!hasHq(dir)) {
        // (b) back on sale, or a details file alone: rebuild it from the archive.
        let zoom;
        try {
          zoom = await zoomDaArchivio({ dir, slug: t.slug, archive, work, quadro: idx });
        } catch (err) {
          archiveFailed(titolo, err);
          continue;
        }
        if (zoom.trovata) {
          for (const w of zoom.warnings) warnings.push(`«${titolo}»: ${w}`);
          zoomFromArchive.push(titolo);
        } else {
          // (c) nothing archived: the white wall zooms with the normal photo.
          warnings.push(
            `«${titolo}»: nessuna foto in archivio, zoom con la foto normale; carica ${titolo.replace(/\s+/g, '_')}-HQ.jpg per lo zoom completo`,
          );
        }
      }
    } else if (hasHq(dir)) {
      // D87: leaving sale removes the zoom photo, but never the only copy of it.
      try {
        if (!(await archive.has(t.slug))) {
          await archive.put(t.slug, join(dir, fileHq(dir)));
        }
        removeHq(dir);
        hqRemoved.push(titolo);
      } catch (err) {
        archiveFailed(titolo, err);
      }
    }
  }
  for (const e of entries) {
    e.hq = hasHq(join(contentDir, e.folder));
    if (e.azione !== 'testo') e.archivio = touched.get(e.folder).archived;
  }
  return {
    entries,
    warnings,
    removed,
    hqUpdates,
    hqRemoved,
    misure,
    zoomFromArchive,
    archiveFailures,
    fotoPiccole,
    sheets: sheets.map((x) => ({ file: x.file, elaborate: x.elaborate, rimaste: x.righe === null ? null : x.righe - x.elaborate })),
    leftovers: inboxFiles(inboxDir),
  };
}

/** Case- and normalisation-insensitive key for matching a sheet's «Foto» to a file name. */
const fileKey = (name) => name.normalize('NFC').toLowerCase();

/** Reads the library sheets of the inbox (D182); an unreadable one is kept, with a warning. */
async function readSheets(inboxDir, names, warnings) {
  const sheets = [];
  if (!names.length) return sheets;
  const { readLibreria } = await import('./libreria.mjs');
  for (const file of names) {
    try {
      const read = await readLibreria(join(inboxDir, file));
      warnings.push(...read.warnings);
      sheets.push({ file, rows: read.rows, righe: read.rows.length + read.skipped, elaborate: 0 });
    } catch (err) {
      warnings.push(`${file}: foglio non leggibile (${err.message}), lasciato nella cartella`);
      sheets.push({ file, rows: [], righe: null, elaborate: 0 });
    }
  }
  return sheets;
}

export function prTitle(entries, hqUpdates = [], { libreria = false } = {}) {
  // D182: a run that read a library sheet.
  if (libreria && entries.length > 0) return `Libreria: ${entries.length} quadri`;
  if (entries.length === 0 && hqUpdates.length > 0) {
    return hqUpdates.length === 1 ? `Foto HQ: ${hqUpdates[0].titolo}` : `Foto HQ: ${hqUpdates.length} quadri`;
  }
  if (entries.length > 0 && entries.every((e) => e.azione === 'testo')) {
    return entries.length === 1 ? `Dettagli: ${entries[0].titolo}` : `Dettagli: ${entries.length} quadri`;
  }
  return entries.length === 1 ? `Nuovi quadri: ${entries[0].titolo}` : `Nuovi quadri: ${entries.length} dipinti`;
}

/** D197: how many small photos there are, and how many of them are accepted on purpose. */
export function contaFotoPiccole(fotoPiccole) {
  return { totale: fotoPiccole.length, accettate: fotoPiccole.filter((f) => f.accettata).length };
}

/**
 * The pull request description. `arrivi` is set when the inbox was read from
 * the branch `arrivi` (D194): the PR then holds no inbox file, and ends with a
 * hidden marker listing `leftovers`, the files this run left in the inbox.
 */
export function renderPrBody(
  entries,
  warnings,
  { repo, branch, removed = 0, hqUpdates = [], hqRemoved = [], misure = [], zoomFromArchive = [], fotoPiccole = [], sheets = [], arrivi = false, leftovers = [] } = {},
) {
  const cell = (s) => String(s).replace(/\|/g, '\\|');
  const rows = entries.map((e) => {
    const dim = e.dimensioni_cm ? `${e.dimensioni_cm.larghezza} × ${e.dimensioni_cm.altezza} cm` : '—';
    const link = repo && branch ? ` ([immagine](https://github.com/${repo}/blob/${branch}/content/quadri/${e.folder}/${e.immagine}))` : '';
    const tecnica = e.tecnica ? cell(e.tecnica) : '—';
    const prezzo = e.in_vendita && e.prezzo_eur ? formatPrezzo(e.prezzo_eur) : '—';
    // D191: whether the photo reached the archive; a details file alone has no photo.
    const archivio = e.azione === 'testo' ? '—' : e.archivio ? `sì · ${e.archivio.lato} px` : 'no';
    return `| ${e.numero} | ${e.azione ?? 'nuovo'} | ${cell(e.titolo)}${link} | ${tecnica} | ${dim} | ${e.forma} | ${e.in_vendita ? 'sì' : 'no'} | ${prezzo} | ${e.foto_provvisoria ? 'sì' : 'no'} | ${e.hq ? 'sì' : '—'} | ${archivio} |`;
  });
  const out = [];
  if (misure.length) {
    out.push('## Misure da controllare', '', ...misure.map((m) => `- ${m}`), '', 'Il quadro è mostrato intero; correggi le misure con un file .txt (D100) se servono.', '');
  }
  if (fotoPiccole.length) {
    out.push('## Foto piccole', '', ...fotoPiccole.map((f) => `- ${f.titolo}: lato lungo ${f.lato} px${f.accettata ? ' · accettata' : ''}`), '');
    if (fotoPiccole.some((f) => !f.accettata)) {
      out.push('Per accettare una foto piccola scrivi «sì» in «Foto piccola ok» del foglio, o `foto_piccola: sì` nel file di dettagli, e carica di nuovo.', '');
    }
  }
  const added = entries.filter((e) => e.azione === undefined || e.azione === 'nuovo').length;
  const updated = entries.length - added;
  const count = (k) => `${k} ${k === 1 ? 'dipinto' : 'dipinti'}`;
  const verb = added && updated
    ? `Aggiunge ${count(added)} e ne aggiorna ${updated} in`
    : updated ? `Aggiorna ${count(updated)} in` : `Aggiunge ${count(added)} a`;
  out.push(
    arrivi
      ? `Questa PR è generata dall'Action \`upload-quadri\` (0.3-T3). ${verb} \`content/quadri/\`; le foto restano sul ramo \`arrivi\` e non entrano nella storia di \`dev\`.`
      : `Questa PR è generata dall'Action \`upload-quadri\` (0.3-T3). ${verb} \`content/quadri/\` e svuota \`uploads/inbox/\`.`,
    '',
    '| N. | Azione | Titolo | Tecnica | Dimensioni | Forma | In vendita | Prezzo | Provvisoria | HQ | Archivio |',
    '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |',
    ...rows,
    '',
  );
  for (const sheet of sheets) {
    if (sheet.rimaste !== null) out.push(`Foglio ${sheet.file}: ${sheet.elaborate} righe elaborate, ${sheet.rimaste} rimaste`, '');
  }
  if (removed > 0) out.push(`Rimossi ${removed} segnaposto (D49)`, '');
  for (const h of hqUpdates) {
    out.push(h.zoom === false ? `Foto in archivio aggiornata: ${h.titolo}` : `Foto HQ aggiornata: ${h.titolo} (${h.pixels.width} × ${h.pixels.height} px)`, '');
  }
  for (const titolo of zoomFromArchive) out.push(`Foto zoom dall'archivio: ${titolo}`, '');
  for (const titolo of hqRemoved) out.push(`Foto HQ rimossa: ${titolo} (D87)`, '');
  if (warnings.length) {
    out.push('## Avvisi', '', ...warnings.map((w) => `- ${w}`), '');
  }
  out.push('Per pubblicare: **Squash and merge**. Per correggere un campo dopo il merge, modifica `index.md` in una nuova PR (`docs/uploads.md`).');
  // D194: after the merge the Action puts these files back on a fresh `arrivi`.
  if (arrivi) out.push('', renderMarker(leftovers));
  return out.join('\n') + '\n';
}

function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  return i !== -1 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

function readAltTemplate(copyPath) {
  if (!existsSync(copyPath)) return DEFAULT_ALT_TEMPLATE;
  const m = readFileSync(copyPath, 'utf8').match(/^\|\s*`quadri\.alt_default`\s*\|\s*(.+?)\s*\|/m);
  return m ? m[1] : DEFAULT_ALT_TEMPLATE;
}

async function main() {
  const inboxDir = arg('inbox', 'uploads/inbox');
  const contentDir = arg('content', 'content/quadri');
  // D191: the release archive inside the Action, a local folder everywhere else.
  const archive = process.env.GITHUB_ACTIONS
    ? ghArchive({ repo: process.env.GITHUB_REPOSITORY })
    : folderArchive(arg('archive-dir', '.archivio-foto'));
  // D194: the inbox was read from the branch `arrivi` (checked out apart from `dev`).
  const arrivi = process.argv.includes('--arrivi');
  const result = await processInbox({
    inboxDir,
    contentDir,
    archive,
    altTemplate: readAltTemplate(arg('copy', 'docs/copy-it.md')),
  });
  const repo = process.env.GITHUB_REPOSITORY;
  const body = renderPrBody(result.entries, result.warnings, { repo, branch: 'upload/inbox', removed: result.removed, hqUpdates: result.hqUpdates, hqRemoved: result.hqRemoved, misure: result.misure, zoomFromArchive: result.zoomFromArchive, fotoPiccole: result.fotoPiccole, sheets: result.sheets, arrivi, leftovers: result.leftovers });
  const bodyPath = arg('body');
  if (bodyPath) writeFileSync(bodyPath, body);
  const reportPath = arg('report');
  if (reportPath) {
    writeFileSync(
      reportPath,
      JSON.stringify({
        count: result.entries.length + result.hqUpdates.length,
        title: result.entries.length + result.hqUpdates.length ? prTitle(result.entries, result.hqUpdates, { libreria: result.sheets.length > 0 }) : '',
        warnings: result.warnings,
        archiveFailures: result.archiveFailures,
        fotoPiccole: contaFotoPiccole(result.fotoPiccole),
        sheets: result.sheets,
        leftovers: result.leftovers,
      }),
    );
  }
  console.log(`Processed ${result.entries.length} painting(s), ${result.warnings.length} warning(s).`);
  for (const w of result.warnings) console.log(`warning: ${w}`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
