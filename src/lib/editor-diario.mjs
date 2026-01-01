// The rules of the diary editor (0.9-T12, D363), the same in the browser, in the
// Worker and in the publishing Action. Pure: no DOM, no network, no disk.
//
// A change to a page holds only the changed fields, with the names of
// docs/content-model.md plus `testo` (the body, as plain text) and `confermate`
// (the lines of `da_confermare` she has checked). `foto` is always the whole
// list: a photo already on the page is { file }, a new one { percorso }, its
// name in the private bucket. The page's id, video and audio are not fields.
// Every error is a word; its text is `area.diario.errore.<word>` in docs/copy-it.md.
import { ErroreCampo, PERCORSO_FOTO, paragrafi, slugify, testoTra } from './editor-quadri.mjs';

export const LIMITI_DIARIO = { titolo: 60, testo: 450, foto: 3, didascalia: 80, alt: 300, confermate: 50, pagine: 500 };
/** The change that holds the order of the pages. */
export const CHIAVE_ORDINE = 'ordine';
export const FILE_FOTO = /^\.\/[a-z0-9]+(?:-[a-z0-9]+)*\.(?:jpg|png|webp)$/;

/** The file a new photo becomes: known before it is published, so a second change can already name it. */
export const fileDaPercorso = (percorso) => `./foto-${percorso.replace(/\.[a-z]+$/, '')}.jpg`;

const no = (codice) => {
  throw new ErroreCampo(codice);
};
const booleano = (v) => (typeof v === 'boolean' ? v : no('valore'));
const facoltativo = (v, max) => (v === undefined || v === null || v === '' ? null : testoTra(max)(v));

function leggiFoto(v) {
  if (!Array.isArray(v)) no('valore');
  if (v.length > LIMITI_DIARIO.foto) no('foto_troppe');
  const foto = v.map((f) => {
    if (!f || typeof f !== 'object') no('valore');
    const nuova = f.percorso !== undefined;
    if (nuova ? typeof f.percorso !== 'string' || !PERCORSO_FOTO.test(f.percorso) : typeof f.file !== 'string' || !FILE_FOTO.test(f.file)) no('foto_mancante');
    const didascalia = facoltativo(f.didascalia, LIMITI_DIARIO.didascalia);
    const alt = facoltativo(f.alt, LIMITI_DIARIO.alt);
    return {
      // `link` is written by the Worker and checked by the Action.
      ...(nuova ? { percorso: f.percorso, ...(typeof f.link === 'string' ? { link: f.link } : {}) } : { file: f.file }),
      ...(alt ? { alt } : {}),
      ...(didascalia ? { didascalia } : {}),
    };
  });
  if (new Set(foto.map((f) => f.file ?? fileDaPercorso(f.percorso))).size < foto.length) no('valore');
  return foto;
}

const CAMPI = {
  titolo: (v) => {
    const titolo = testoTra(LIMITI_DIARIO.titolo)(v);
    return slugify(titolo) ? titolo : no('titolo');
  },
  testo: (v) => (v === null ? null : testoTra(LIMITI_DIARIO.testo, paragrafi)(v)),
  pubblicata: booleano,
  foto: leggiFoto,
  confermate: (v) => (Array.isArray(v) && v.length <= LIMITI_DIARIO.confermate && v.every((x) => typeof x === 'string') ? v : no('valore')),
};

/**
 * Checks and cleans a change to a page.
 * @param {Record<string, unknown>} dati
 * @param {{ nuova?: boolean }} [opzioni] a new page needs a title
 * @returns {{ valori: Record<string, any>, errori: Record<string, string> }}
 */
export function validaPagina(dati, { nuova = false } = {}) {
  const valori = {};
  const errori = {};
  for (const [nome, valore] of Object.entries(dati)) {
    try {
      valori[nome] = Object.hasOwn(CAMPI, nome) ? CAMPI[nome](valore) : no('valore');
    } catch (errore) {
      if (!(errore instanceof ErroreCampo)) throw errore;
      errori[nome] = errore.message;
    }
  }
  if (nuova && !('titolo' in dati)) errori.titolo = 'vuoto';
  return { valori, errori };
}

export const PAGINA_NUOVA = { titolo: '', pubblicata: true, foto: [], da_confermare: [], testo: '', video: false, audio: false };

/** Photos as the page keeps them. A photo nobody described takes its caption, or the page's title. */
const fotoScritte = (foto, titolo) =>
  foto.map((f) => ({ file: f.file ?? fileDaPercorso(f.percorso), alt: f.alt ?? f.didascalia ?? titolo, ...(f.didascalia ? { didascalia: f.didascalia } : {}) }));

/** The page after a change: the one the editor shows while it waits, and the one the Action writes. */
export function applicaPagina(attuale, valori) {
  const { confermate = [], ...campi } = valori;
  const p = { ...attuale, ...campi };
  p.testo = p.testo ?? '';
  if (campi.foto) p.foto = fotoScritte(campi.foto, p.titolo);
  p.da_confermare = (attuale.da_confermare ?? []).filter((riga) => !confermate.includes(riga));
  return p;
}

/** The photos of a change that are neither new nor on the page. */
export const fotoSconosciute = (attuale, valori) => (valori.foto ?? []).filter((f) => f.file && !(attuale.foto ?? []).some((x) => x.file === f.file));

/** True for a page with nothing to read, look at or hear under its title. */
export const paginaVuota = (p) => !p.testo && !p.foto?.length && !p.video && !p.audio;

const uguali = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** Only what differs from the page. `valori` from `validaPagina`. */
export function paginaCambiata(attuale, valori) {
  const dopo = applicaPagina(attuale, valori);
  const prima = applicaPagina(attuale, { foto: attuale.foto ?? [] });
  return Object.fromEntries(
    Object.entries(valori).filter(([nome]) => (nome === 'confermate' ? dopo.da_confermare.length < prima.da_confermare.length : !uguali(prima[nome], dopo[nome]))),
  );
}

// ---- The order ----

/** The pages in reading order, as src/lib/diario.ts sorts them. */
export const inOrdine = (pagine) => [...pagine].sort((a, b) => a.ordine - b.ordine || a.id.localeCompare(b.id));

export const ordineValido = (v) => Array.isArray(v) && v.length > 0 && v.length <= LIMITI_DIARIO.pagine && v.every((id) => typeof id === 'string') && new Set(v).size === v.length;

/**
 * The ids in the order she chose. A page she did not see (added meanwhile) stays
 * after the one it followed; an id that is not a page is left out.
 */
export function applicaOrdine(attuali, scelto) {
  const ids = scelto.filter((id) => attuali.includes(id));
  attuali.forEach((id, i) => {
    if (!ids.includes(id)) ids.splice(i === 0 ? 0 : ids.indexOf(attuali[i - 1]) + 1, 0, id);
  });
  return ids;
}

/** The `ordine` of each id: steps of 10. */
export const numeriOrdine = (ids) => new Map(ids.map((id, i) => [id, (i + 1) * 10]));
export const prossimoOrdine = (pagine) => (Math.floor(Math.max(0, ...pagine.map((p) => p.ordine)) / 10) + 1) * 10;
