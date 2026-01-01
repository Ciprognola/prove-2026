// The rules of the paintings editor (0.7-T4, ADR-013), the same in the browser,
// in the Worker and in the publishing Action. Pure: no DOM, no network, no disk.
//
// A change holds only the changed fields, with the names of
// docs/content-model.md plus `storia` (the body, as plain text); null removes an
// optional one. The slug and the number are not fields: they never change.
// Every error is a word; its text is `area.quadri.errore.<word>` in docs/copy-it.md.

import { leggiInquadratura } from './ritaglio.mjs';

export const LIMITI = { titolo: 120, tecnica: 100, alt: 500, storia: 10000, etichette: 20, etichetta: 40, misura: 1000, profondita: 10, prezzo: 999999 };
export const FORME = ['rettangolare', 'tondo'];
export const STATI = ['disponibile', 'riservato', 'venduto'];
/** The formats a photo is accepted in, by the names of `riconosci` (foto-formati.mjs). */
export const FORMATI_FOTO = { jpeg: { ext: 'jpg', tipo: 'image/jpeg' }, png: { ext: 'png', tipo: 'image/png' }, webp: { ext: 'webp', tipo: 'image/webp' }, heic: { ext: 'heic', tipo: 'image/heic' } };
/** As the private bucket `foto-quadri` and the photo archive (ADR-012). */
export const MAX_BYTE_FOTO = 25 * 1024 * 1024;
export const PERCORSO_FOTO = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}\.(jpg|png|webp|heic)$/;
/** D197: the long side under which a photo is small, and for a painting on sale. */
export const LATO_MINIMO = 1600;
export const LATO_MINIMO_VENDITA = 3000;
export const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;

export const latoMinimo = (inVendita) => (inVendita ? LATO_MINIMO_VENDITA : LATO_MINIMO);

export function stripAccents(text) {
  return text.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

export function slugify(text) {
  return stripAccents(text)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/** `slug`, or `slug-2`, `slug-3`… when it is already in the `taken` set. */
export function uniqueSlug(slug, taken) {
  const base = slug || 'quadro';
  let candidate = base;
  for (let n = 2; taken.has(candidate); n += 1) candidate = `${base}-${n}`;
  return candidate;
}

/** Today as the content files write it, by the clock in Italy. */
export const oggiInItalia = (ms = Date.now()) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Rome' }).format(ms);

export const altPredefinito = (modello, titolo) => modello.split('{titolo}').join(titolo);

// ---- Text ----

// Control characters, and the invisible ones that break a line or reorder it.
const INVISIBILI = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u200b\u200e\u200f\u2028-\u202e\u2060-\u2069\ufeff]/g;
const pulito = (testo) => testo.toWellFormed().replace(/\r\n?/g, '\n').replace(INVISIBILI, '').normalize('NFC');
const unaRiga = (testo) => pulito(testo).replace(/\s+/g, ' ').trim();
/** Her words in paragraphs: single spaces, at most one empty line. */
export const paragrafi = (testo) => pulito(testo).replace(/[^\S\n]+/g, ' ').replace(/ ?\n ?/g, '\n').replace(/\n{3,}/g, '\n\n').trim();

/** Her words as Markdown that shows exactly them: no HTML, no formatting, line breaks kept. The renderer still turns a plain web address into a link. */
export function storiaInMarkdown(testo) {
  return testo
    .split('\n')
    .map((riga) =>
      riga
        .replace(/[\\`*_[\]<>&~|#$]/g, '\\$&')
        .replace(/^([-+=:])/, '\\$1')
        .replace(/^(\d+)([.)])/, '$1\\$2'),
    )
    .join('\n')
    .replace(/([^\n])\n(?=[^\n])/g, '$1\\\n');
}

/** The inverse, for the editor's text box. */
export const storiaDaMarkdown = (markdown) => markdown.replace(/\\(\n|[!-/:-@[-`{-~])/g, '$1');

// ---- One field at a time ----

/** A field that is not right; the message is the error's word. Shared with editor-diario.mjs. */
export class ErroreCampo extends Error {}
const no = (codice) => {
  throw new ErroreCampo(codice);
};
/** A text of 1 to `max` characters, on one line unless `fai` says otherwise. */
export const testoTra = (max, fai = unaRiga) => (v) => {
  if (typeof v !== 'string') no('valore');
  const t = fai(v);
  if (!t) no('vuoto');
  if (t.length > max) no('lungo');
  return t;
};
const booleano = (v) => (typeof v === 'boolean' ? v : no('valore'));
const unoDi = (lista) => (v) => (lista.includes(v) ? v : no('valore'));
const decimali = (v, cifre) => Math.abs(v * 10 ** cifre - Math.round(v * 10 ** cifre)) < 1e-6;
const misura = (v) => typeof v === 'number' && v > 0 && v <= LIMITI.misura && decimali(v, 1);

const CAMPI = {
  titolo: { leggi: (v) => (slugify(testoTra(LIMITI.titolo)(v)) ? unaRiga(v) : no('titolo')) },
  anno: { nullo: true, leggi: (v) => (Number.isInteger(v) && v >= 1900 && v <= new Date().getFullYear() + 1 ? v : no('anno')) },
  tecnica: { nullo: true, leggi: testoTra(LIMITI.tecnica) },
  dimensioni_cm: {
    nullo: true,
    leggi: (v) => {
      if (!v || typeof v !== 'object' || !misura(v.larghezza) || !misura(v.altezza)) no('misure');
      return { larghezza: v.larghezza, altezza: v.altezza };
    },
  },
  etichette: {
    leggi: (v) => {
      if (!Array.isArray(v) || v.some((e) => typeof e !== 'string')) no('valore');
      const etichette = [...new Set(v.map((e) => unaRiga(e).toLocaleLowerCase('it')).filter(Boolean))];
      if (etichette.length > LIMITI.etichette) no('etichette_troppe');
      if (etichette.some((e) => [...e].length > LIMITI.etichetta)) no('etichetta_lunga');
      return etichette;
    },
  },
  forma: { leggi: unoDi(FORME) },
  // On a stretched canvas, and its depth in cm (D69); null: the usual one.
  tela: { leggi: booleano },
  profondita: { nullo: true, leggi: (v) => (typeof v === 'number' && v > 0 && v <= LIMITI.profondita && decimali(v, 1) ? v : no('profondita')) },
  // Which part of the photo shows (0.7-T11); null: fitted in the middle.
  inquadratura: { nullo: true, leggi: (v) => leggiInquadratura(v) ?? no('valore') },
  alt: { leggi: testoTra(LIMITI.alt) },
  storia: { nullo: true, leggi: testoTra(LIMITI.storia, paragrafi) },
  in_vendita: { leggi: booleano },
  prezzo_eur: { nullo: true, leggi: (v) => (typeof v === 'number' && v > 0 && v <= LIMITI.prezzo && decimali(v, 2) ? v : no('prezzo')) },
  prezzo_visibile: { leggi: booleano },
  stato: { leggi: unoDi(STATI) },
  venduto_il: { nullo: true, leggi: (v) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)) ? v : no('valore')) },
  pubblicato: { leggi: booleano },
};

/** The fields a change may hold, `foto` and `foto_piccola` apart. */
export const NOMI_CAMPI = Object.keys(CAMPI);

/**
 * Checks and cleans the fields of a change. `foto` and `foto_piccola` are left
 * out: who calls checks them (the Worker signs the photo's link itself).
 * @param {Record<string, unknown>} dati
 * @param {{ nuovo?: boolean }} [opzioni] a new painting needs a title
 * @returns {{ valori: Record<string, any>, errori: Record<string, string> }}
 */
export function validaCampi(dati, { nuovo = false } = {}) {
  const valori = {};
  const errori = {};
  for (const [nome, valore] of Object.entries(dati)) {
    if (nome === 'foto' || nome === 'foto_piccola') continue;
    const campo = Object.hasOwn(CAMPI, nome) ? CAMPI[nome] : null;
    if (!campo) {
      errori[nome] = 'valore';
    } else if (valore === null) {
      if (campo.nullo) valori[nome] = null;
      else errori[nome] = 'vuoto';
    } else {
      try {
        valori[nome] = campo.leggi(valore);
      } catch (errore) {
        if (!(errore instanceof ErroreCampo)) throw errore;
        errori[nome] = errore.message;
      }
    }
  }
  if (nuovo && !('titolo' in dati)) errori.titolo = 'vuoto';
  return { valori, errori };
}

// ---- A painting with a change applied ----

export const QUADRO_NUOVO = { etichette: [], forma: 'rettangolare', foto_provvisoria: false, in_vendita: false, stato: 'disponibile', pubblicato: true };

/**
 * The painting after a change: the one the editor shows while it waits, and the
 * one the Action writes. The date of a sale follows the state, a round painting
 * has one measure, and a description nobody wrote follows the title.
 * @param {Record<string, any>} attuale
 * @param {Record<string, any>} valori from `validaCampi`
 * @param {{ oggi: string, modelloAlt: string }} opzioni
 */
export function applicaCampi(attuale, valori, { oggi, modelloAlt }) {
  const q = { ...attuale, ...valori };
  if (q.stato !== 'venduto') q.venduto_il = null;
  else q.venduto_il ??= oggi;
  if (q.forma === 'tondo' && q.dimensioni_cm) {
    const diametro = Math.max(q.dimensioni_cm.larghezza, q.dimensioni_cm.altezza);
    q.dimensioni_cm = { larghezza: diametro, altezza: diametro };
  }
  // Not on a canvas: nothing to say, and no depth.
  if (!q.tela) q.tela = q.profondita = null;
  if (!valori.alt && (!attuale.alt || attuale.alt === altPredefinito(modelloAlt, attuale.titolo ?? ''))) q.alt = altPredefinito(modelloAlt, q.titolo);
  for (const [nome, valore] of Object.entries(q)) if (valore === null || valore === undefined) delete q[nome];
  return q;
}

const uguali = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const PREDEFINITI = { etichette: [], prezzo_visibile: true, tela: false };

/** Only the fields of `valori` that differ from the painting. */
export function soloCambiati(attuale, valori) {
  return Object.fromEntries(Object.entries(valori).filter(([nome, valore]) => !uguali(attuale[nome] ?? PREDEFINITI[nome], valore)));
}

// ---- What she types ----

/** A number as an Italian writes it: "30,5", "1.250", "450 €"; null when empty, NaN when it is not one. */
export function leggiNumero(testo) {
  const t = String(testo).replace(/€|cm|\s/gi, '');
  if (t === '') return null;
  if (/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(t)) return Number(t.replace(/\./g, '').replace(',', '.'));
  return /^\d+([.,]\d+)?$/.test(t) ? Number(t.replace(',', '.')) : NaN;
}

export const scriviNumero = (n) => (typeof n === 'number' ? String(n).replace('.', ',') : '');

/** A title from a photo's file name, or '' when the name says nothing ("IMG_1234.jpg"). */
export function titoloDaFile(nome) {
  const base = nome.replace(/\.[a-z0-9]+$/i, '').split('-')[0].replace(/_/g, ' ').replace(/\s+/g, ' ').trim();
  if (!/\p{L}{3}/u.test(base) || /^(img|image|dsc|dscn|pxl|photo|foto|whatsapp|screenshot|schermata|scan)(?!\p{L})/iu.test(base) || /^[\da-f\s]+$/i.test(base)) return '';
  return base.charAt(0).toLocaleUpperCase('it') + base.slice(1);
}
