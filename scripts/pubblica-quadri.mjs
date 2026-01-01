// Writes the changes of paintings saved in the artist area into content/quadri/
// (0.7-T4, ADR-013). Called by scripts/pubblica-contenuti.mjs, one row of
// `modifiche_contenuti` at a time.
//
// The row was checked by the Worker, and everything is checked again here: the
// row is data, and only a slug that matches a painting's own picks a folder.
// Nothing is written before the whole change is known to be valid, so a refused
// change leaves no trace. The encoding rules are those of the upload Action
// (D81, D85, D176, D191, D196).
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import sharp from 'sharp';
import { FORMATI_FOTO, MAX_BYTE_FOTO, PERCORSO_FOTO, QUADRO_NUOVO, SLUG, applicaCampi, latoMinimo, storiaDaMarkdown, storiaInMarkdown, validaCampi } from '../src/lib/editor-quadri.mjs';
import { riconosci } from '../src/lib/foto-formati.mjs';
import { predefinita } from '../src/lib/inquadratura.mjs';
import { decodeHeic } from './heic.mjs';
import { encodeArchivePhoto, encodeOriginal, encodeZoomPhoto, fileHq, highestNumero, parseIndexMd, removeHq, renderIndexMd, ritagliaArchivio, ritagliaFoto } from './process-uploads.mjs';
import { ErroreModifica } from './pubblica-comune.mjs';

export const CARTELLA_QUADRI = 'content/quadri';
const FORMATO_ENCODER = { jpeg: 'jpg', png: 'png', webp: 'webp', heic: 'heic' };

/** Every painting: { cartella, dati, storia }, by slug. */
export function leggiQuadri(radice) {
  const dir = join(radice, CARTELLA_QUADRI);
  const quadri = new Map();
  for (const cartella of existsSync(dir) ? readdirSync(dir).sort() : []) {
    const file = join(dir, cartella, 'index.md');
    if (!existsSync(file)) continue;
    const { data, body } = parseIndexMd(readFileSync(file, 'utf8'));
    if (typeof data.slug === 'string') quadri.set(data.slug, { cartella, dati: data, storia: body });
  }
  return quadri;
}

function campiValidi(dati, opzioni) {
  const { valori, errori } = validaCampi(dati, opzioni);
  if (Object.keys(errori).length > 0) throw new ErroreModifica('campi', { valori: { campi: Object.keys(errori).join(', ') } });
  return valori;
}

/** The photo's bytes and format. A link that is not the project's private bucket is never opened. */
export async function prendiFoto(foto, { origineFoto, fetchImpl }) {
  const { percorso, link } = foto ?? {};
  if (typeof percorso !== 'string' || !PERCORSO_FOTO.test(percorso) || typeof link !== 'string') throw new ErroreModifica('foto_mancante');
  let url;
  try {
    url = new URL(link);
  } catch {
    throw new ErroreModifica('foto_mancante');
  }
  if (url.origin !== origineFoto || url.pathname !== `/storage/v1/object/sign/foto-quadri/${percorso}`) throw new ErroreModifica('foto_mancante');
  const res = await fetchImpl(url, { redirect: 'error', signal: AbortSignal.timeout(120000) });
  // 4xx: the link has expired or the photo is gone. Anything else may pass at the next run.
  if (res.status >= 400 && res.status < 500 && res.status !== 429) throw new ErroreModifica('foto_mancante');
  if (!res.ok) throw new Error(`photo download: ${res.status}`);
  const bytes = Buffer.from(await res.arrayBuffer());
  const formato = riconosci(bytes);
  if (bytes.length > MAX_BYTE_FOTO || !Object.hasOwn(FORMATI_FOTO, formato)) throw new ErroreModifica('foto_illeggibile');
  return { bytes, formato: FORMATO_ENCODER[formato] };
}

/** A new photo opened and encoded for the archive, whole. */
async function apriFoto({ bytes, formato }, { inVendita, piccolaOk }) {
  let src;
  let archivio;
  try {
    src = formato === 'heic' ? await decodeHeic(bytes) : bytes;
    archivio = await encodeArchivePhoto(src, formato);
  } catch {
    throw new ErroreModifica('foto_illeggibile');
  }
  const lato = Math.max(archivio.pixels.width, archivio.pixels.height);
  // D197: a small photo only when she accepted it.
  if (lato < latoMinimo(inVendita) && !piccolaOk) throw new ErroreModifica('foto_piccola', { valori: { lato, minimo: latoMinimo(inVendita) } });
  return { src, archivio };
}

const togli = (dir, re) => {
  for (const f of readdirSync(dir)) if (re.test(f)) rmSync(join(dir, f));
};

/** Puts a file in the archive after the checks: until then it waits in `lavoro`. */
function archivia(slug, contenuto, ext, { lavoro, daArchiviare }) {
  const file = join(lavoro, `${slug}-${daArchiviare.size}.${ext}`);
  writeFileSync(file, contenuto);
  daArchiviare.set(slug, file);
}

/**
 * The files of the painting's photo, fitted to its size (0.7-T11, D286):
 * `originale` is what the site shows. When that is a part of the photo, the
 * whole one stays next to it as `intera.jpg`, so that the framing can be changed
 * later, and `q.inquadratura` says which part. The archive always holds the whole.
 * @param {Buffer | object} src the whole photo, as the encoders take it
 * @param {{ buffer: Buffer, ext: string } | null} intera the whole photo as already published, null to encode it from `src`
 */
async function scriviFoto(dir, q, src, { intera = null } = {}) {
  let parte;
  let originale;
  let tutta;
  try {
    parte = await ritagliaFoto(src, q);
    originale = parte === src && intera ? intera : await encodeOriginal(parte);
    tutta = parte === src ? null : intera?.ext === 'jpg' ? intera : await encodeOriginal(src);
  } catch {
    throw new ErroreModifica('foto_illeggibile');
  }
  togli(dir, /^(?:originale|intera)\./);
  writeFileSync(join(dir, `originale.${originale.ext}`), originale.buffer);
  q.immagine = `originale.${originale.ext}`;
  if (tutta) {
    writeFileSync(join(dir, 'intera.jpg'), tutta.buffer);
    q.inquadratura ??= predefinita();
  } else {
    delete q.inquadratura;
  }
}

async function scriviZoom(dir, archivio, q) {
  const zoom = await encodeZoomPhoto(await ritagliaArchivio(archivio, q));
  removeHq(dir);
  writeFileSync(join(dir, `alta-qualita.${zoom.ext}`), zoom.buffer);
}

const daFile = async (file) => {
  const buffer = readFileSync(file);
  const { width, height } = await sharp(buffer).metadata();
  return { buffer, ext: extname(file).slice(1), pixels: { width, height }, warnings: [] };
};
const aspetto = ({ pixels }) => pixels.width / pixels.height;

/** The archived photo of a published painting: the one waiting to be archived, or the one in the archive; null when there is none.
 * `come`: the whole photo a framing is about. The archive may hold another shot of the painting (an `-HQ` upload), which is then no use. */
async function daArchivio(slug, { archivio, lavoro, daArchiviare }, come = null) {
  const file = daArchiviare.get(slug) ?? (await archivio.get(slug, join(lavoro, 'get')));
  const foto = file ? await daFile(file) : null;
  return foto && come && Math.abs(aspetto(foto) / aspetto(come) - 1) > 0.01 ? null : foto;
}

/**
 * A change to a painting.
 * @returns {Promise<string[]>} notes for Marina, keys of `area.pubblica.avviso.*`
 * @throws {ErroreModifica} when it cannot be published
 */
export async function applicaQuadro({ chiave, dati }, ctx) {
  const trovato = leggiQuadri(ctx.radice).get(chiave);
  if (!trovato) throw new ErroreModifica('quadro_mancante');
  const valori = campiValidi(dati);
  const dir = join(ctx.radice, CARTELLA_QUADRI, trovato.cartella);
  const prima = { ...trovato.dati, storia: storiaDaMarkdown(trovato.storia) };
  // Another photo: the framing of the old one says nothing about it.
  if (dati.foto) delete prima.inquadratura;
  const q = applicaCampi(prima, valori, ctx);
  const storia = 'storia' in valori ? storiaInMarkdown(q.storia ?? '') : trovato.storia;
  const inVendita = q.in_vendita === true;
  const avvisi = [];

  if (dati.foto) {
    const foto = await apriFoto(await prendiFoto(dati.foto, ctx), { inVendita, piccolaOk: dati.foto_piccola === true });
    q.foto_provvisoria = false;
    await scriviFoto(dir, q, foto.src);
    removeHq(dir);
    if (inVendita) await scriviZoom(dir, foto.archivio, q);
    archivia(chiave, foto.archivio.buffer, foto.archivio.ext, ctx);
  } else {
    q.immagine = String(q.immagine).replace(/^\.\//, '');
    const zoomAttuale = fileHq(dir);
    const eraIntera = !existsSync(join(dir, 'intera.jpg'));
    if (zoomAttuale && eraIntera && !ctx.daArchiviare.has(chiave) && !(await ctx.archivio.has(chiave))) {
      // D87: the zoom photo is never lost when it is the only copy.
      archivia(chiave, readFileSync(join(dir, zoomAttuale)), extname(zoomAttuale).slice(1), ctx);
    }
    const riquadra = ['inquadratura', 'dimensioni_cm', 'forma'].some((nome) => nome in valori);
    if (riquadra) {
      const intera = await daFile(join(dir, eraIntera ? q.immagine : 'intera.jpg'));
      const grande = await daArchivio(chiave, ctx, intera);
      await scriviFoto(dir, q, (grande ?? intera).buffer, { intera });
      // A zoom photo of the whole painting stays right until a part of it shows.
      if (!eraIntera || q.inquadratura) removeHq(dir);
    }
    if (!inVendita) {
      removeHq(dir);
    } else if (!fileHq(dir)) {
      // D176: back on sale, or for the first time: the zoom photo comes from the archive.
      const tutta = q.inquadratura ? await daFile(join(dir, 'intera.jpg')) : null;
      const grande = await daArchivio(chiave, ctx, tutta);
      if (grande) await scriviZoom(dir, grande, q);
      else avvisi.push('zoom');
    }
  }
  writeFileSync(join(dir, 'index.md'), renderIndexMd(q, storia));
  return avvisi;
}

/** A new painting: `chiave` is its slug, chosen by the Worker; the number follows the highest one. */
export async function applicaQuadroNuovo({ chiave, dati }, ctx) {
  if (typeof chiave !== 'string' || !SLUG.test(chiave)) throw new ErroreModifica('quadro_mancante');
  if (leggiQuadri(ctx.radice).has(chiave)) throw new ErroreModifica('titolo_doppio');
  const valori = campiValidi(dati, { nuovo: true });
  const q = applicaCampi(QUADRO_NUOVO, valori, ctx);
  const foto = await apriFoto(await prendiFoto(dati.foto, ctx), { inVendita: q.in_vendita === true, piccolaOk: dati.foto_piccola === true });

  const base = join(ctx.radice, CARTELLA_QUADRI);
  const numero = highestNumero(base) + 1;
  const dir = join(base, `${String(numero).padStart(2, '0')}-${chiave}`);
  mkdirSync(dir, { recursive: true });
  try {
    await scriviFoto(dir, q, foto.src);
    if (q.in_vendita === true) await scriviZoom(dir, foto.archivio, q);
  } catch (errore) {
    // A refused change leaves no trace.
    rmSync(dir, { recursive: true });
    throw errore;
  }
  archivia(chiave, foto.archivio.buffer, foto.archivio.ext, ctx);
  Object.assign(q, { numero, slug: chiave, pubblicato_il: ctx.oggi });
  writeFileSync(join(dir, 'index.md'), renderIndexMd(q, storiaInMarkdown(q.storia ?? '')));
  return [];
}
