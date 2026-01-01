// Writes the changes of the diary saved in the artist area into content/diario/
// (0.9-T12, D363, ADR-013, ADR-018). Called by scripts/pubblica-contenuti.mjs,
// one row of `modifiche_contenuti` at a time.
//
// As for the paintings: the row is data and is checked again here, only the id
// of a page that exists picks a folder, and nothing is written before the whole
// change is known to be valid. A page's folder is never renamed or deleted
// (readers' accounts remember it), and its video and audio stay as they are.
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';
import { PAGINA_NUOVA, applicaOrdine, applicaPagina, fileDaPercorso, fotoSconosciute, inOrdine, numeriOrdine, ordineValido, paginaVuota, prossimoOrdine, validaPagina } from '../src/lib/editor-diario.mjs';
import { SLUG, storiaDaMarkdown, storiaInMarkdown } from '../src/lib/editor-quadri.mjs';
import { decodeHeic } from './heic.mjs';
import { encodeOriginal, parseIndexMd } from './process-uploads.mjs';
import { ErroreModifica } from './pubblica-comune.mjs';
import { prendiFoto } from './pubblica-quadri.mjs';

export const CARTELLA_DIARIO = 'content/diario';

/** Every page: { id, ordine, dati, corpo }, by id. `dati` are the fields as the file has them. */
export function leggiPagine(radice) {
  const base = join(radice, CARTELLA_DIARIO);
  const pagine = new Map();
  for (const id of existsSync(base) ? readdirSync(base).sort() : []) {
    const file = join(base, id, 'index.md');
    if (!SLUG.test(id) || !existsSync(file)) continue;
    const { data, body } = parseIndexMd(readFileSync(file, 'utf8'));
    pagine.set(id, { id, ordine: data.ordine, dati: data, corpo: body });
  }
  return pagine;
}

/** A page's file: one field on each line, as JSON, in the order they had. Fields it does not know are kept. */
export function scriviPagina(dati, corpo) {
  const righe = Object.entries(dati)
    .filter(([, v]) => v !== undefined && !(Array.isArray(v) && v.length === 0))
    .map(([nome, v]) => `${nome}: ${JSON.stringify(v)}`);
  return `---\n${righe.join('\n')}\n---\n${corpo ? `\n${corpo}\n` : ''}`;
}

const cartella = (ctx, id) => join(ctx.radice, CARTELLA_DIARIO, id);

function valoriDi(dati, opzioni) {
  const { valori, errori } = validaPagina(dati, opzioni);
  if (Object.keys(errori).length > 0) throw new ErroreModifica('pagina_campi', { valori: { campi: Object.keys(errori).join(', ') } });
  return valori;
}

/** The long side of a photo on a page: enough for a sharp screen, and light for a phone. */
const LATO_FOTO = 2000;

/** A photo ready for its page: upright, a JPEG under 1 MiB, without the camera's data. */
async function preparaFoto({ bytes, formato }) {
  const heic = formato === 'heic' ? await decodeHeic(bytes) : null;
  const { data, info } = await (heic ? sharp(heic.data, { raw: heic.raw }) : sharp(bytes))
    .rotate()
    .flatten({ background: '#ffffff' })
    .resize({ width: LATO_FOTO, height: LATO_FOTO, fit: 'inside', withoutEnlargement: true })
    .raw()
    .toBuffer({ resolveWithObject: true });
  return (await encodeOriginal({ data, raw: { width: info.width, height: info.height, channels: info.channels } })).buffer;
}

/** The new photos of a change, ready to be written: file name → bytes. */
async function nuoveFoto(foto, dir, ctx) {
  const pronte = new Map();
  for (const f of foto ?? []) {
    if (!f.percorso) continue;
    const nome = fileDaPercorso(f.percorso).slice(2);
    // Already there: a run that pushed and stopped before closing the change.
    if (existsSync(join(dir, nome))) continue;
    const presa = await prendiFoto(f, ctx);
    try {
      pronte.set(nome, await preparaFoto(presa));
    } catch {
      throw new ErroreModifica('foto_illeggibile');
    }
  }
  return pronte;
}

/** Checks the page as it would be and writes it. */
async function scrivi(ctx, id, { prima, dati, corpo, valori, visibili }) {
  if (fotoSconosciute(prima, valori).length > 0) throw new ErroreModifica('foto_mancante');
  const dopo = applicaPagina(prima, valori);
  if (paginaVuota(dopo)) throw new ErroreModifica('pagina_vuota');
  if (!dopo.pubblicata && visibili === 0) throw new ErroreModifica('diario_vuoto');
  const dir = cartella(ctx, id);
  const foto = await nuoveFoto(valori.foto, dir, ctx);

  mkdirSync(dir, { recursive: true });
  for (const [nome, bytes] of foto) writeFileSync(join(dir, nome), bytes);
  const nuovi = { ...dati, titolo: dopo.titolo, pubblicata: dopo.pubblicata, foto: dopo.foto, da_confermare: dopo.da_confermare };
  writeFileSync(join(dir, 'index.md'), scriviPagina(nuovi, 'testo' in valori ? storiaInMarkdown(dopo.testo) : corpo));
  const usati = new Set([...dopo.foto.map((f) => f.file), dati.video?.copertina]);
  for (const { file } of prima.foto) if (!usati.has(file)) rmSync(join(dir, file), { force: true });
}

/** A change to a page. @throws {ErroreModifica} when it cannot be published */
export async function applicaDiario({ chiave, dati }, ctx) {
  const pagine = leggiPagine(ctx.radice);
  const pagina = pagine.get(chiave);
  if (!pagina) throw new ErroreModifica('pagina_mancante');
  const { titolo, pubblicata, foto = [], da_confermare = [], video, audio } = pagina.dati;
  await scrivi(ctx, chiave, {
    prima: { titolo, pubblicata, foto, da_confermare, video, audio, testo: storiaDaMarkdown(pagina.corpo) },
    dati: pagina.dati,
    corpo: pagina.corpo,
    valori: valoriDi(dati),
    visibili: [...pagine.values()].filter((p) => p.id !== chiave && p.dati.pubblicata === true).length,
  });
}

/** A new page, at the end: `chiave` is its id, chosen by the Worker. */
export async function applicaDiarioNuovo({ chiave, dati }, ctx) {
  if (typeof chiave !== 'string' || !SLUG.test(chiave)) throw new ErroreModifica('pagina_mancante');
  if (existsSync(cartella(ctx, chiave))) throw new ErroreModifica('pagina_doppia');
  const pagine = [...leggiPagine(ctx.radice).values()];
  await scrivi(ctx, chiave, {
    prima: PAGINA_NUOVA,
    dati: { ordine: prossimoOrdine(pagine) },
    corpo: '',
    valori: valoriDi(dati, { nuova: true }),
    visibili: pagine.filter((p) => p.dati.pubblicata === true).length,
  });
}

/** The order of the pages: only `ordine` changes, and only where it is another. */
export async function applicaDiarioOrdine({ dati }, ctx) {
  if (!ordineValido(dati.pagine)) throw new ErroreModifica('pagina_campi', { valori: { campi: 'ordine' } });
  const pagine = leggiPagine(ctx.radice);
  const ids = applicaOrdine(inOrdine([...pagine.values()]).map((p) => p.id), dati.pagine);
  for (const [id, ordine] of numeriOrdine(ids)) {
    const p = pagine.get(id);
    if (p.ordine !== ordine) writeFileSync(join(cartella(ctx, id), 'index.md'), scriviPagina({ ...p.dati, ordine }, p.corpo));
  }
}
