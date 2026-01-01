// The rules of the "Dimmi il tuo quadro" settings (0.7-T5, D270-D272): what
// Marina may change in src/data/dimmi-configuratore.json and
// src/data/tecniche-altre.json, checked the same way in her browser, in the
// Worker, in the publishing Action and at build time. Pure: no DOM, no network.
//
// Everything else in the two files (the delivery area, the currency, the
// sample images, the notes, `massimo`) is not hers to change: `componi…` takes
// it from the current file.
import scena from '../data/studio-scena.json' with { type: 'json' };
import { ASPETTI, ID_RISERVATI, TONI, normalizza } from './tecniche-altre.mjs';
import { èOfferta } from './offerta-dimmi.mjs';

export const CHIAVI = ['configuratore', 'tecniche-altre'];
export const FORME = ['orizzontale', 'verticale', 'tondo'];
export const MISURE = ['piccola', 'media', 'grande'];
export const CM_MIN = 10;
/** The largest canvas the studio's easel can hold (studio-scena.json). */
export const CM_MAX = scena.maxCanvasCm;
export const EURO_MAX = 100_000;
export const NOME_MAX = 60;
export const TECNICHE_MAX = 80;

const NOMI_CARTE = ['Acquerello', 'Acrilico', 'Olio', 'Decidi tu'];
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/**
 * The number typed in a field: "1.250", "1250", "1.250 €", "70 cm", "150,00".
 * null when it is not a whole number (then the field says so).
 */
export function leggiNumero(testo) {
  const s = String(testo ?? '')
    .replace(/€|cm/gi, '')
    .replace(/\s/g, '')
    .replace(/,0{1,2}$/, '');
  if (!/^(\d+|\d{1,3}(\.\d{3})+)$/.test(s)) return null;
  const n = Number(s.replaceAll('.', ''));
  return Number.isSafeInteger(n) ? n : null;
}

// --- The part of the files she edits ------------------------------------------

export const parteConfiguratore = (file) => ({
  provvisorio: file.provvisorio === true,
  minimo: file.minimo,
  supplementoAltraTecnica: file.supplementoAltraTecnica,
  tele: file.tele.map((t) => ({ forma: t.forma, misura: t.misura, larghezzaCm: t.larghezzaCm, altezzaCm: t.altezzaCm, base: t.base, offerta: èOfferta(t) })),
  tecniche: file.tecniche.map((t) => ({ id: t.id, supplemento: t.supplemento, offerta: èOfferta(t) })),
});

export const parteTecnicheAltre = (file) => file.tecniche.map((t) => ({ id: t.id, nome: t.nome, aspetto: t.aspetto, tono: t.tono, offerta: èOfferta(t) }));

/** The file's version; one written before 0.7-T5 has none. */
export const versioneDi = (file) => (Number.isSafeInteger(file?.versione) && file.versione >= 0 ? file.versione : 0);

// --- The rules ----------------------------------------------------------------
// An error is { campo, errore, valori? }: `campo` the field ("tele.3.base",
// "tecniche.0.supplemento", "altre.5.nome", "minimo"), `errore` the end of the
// copy key `area.dimmi.errore.<errore>`, `valori` what fills its placeholders.

const intero = (n, min, max) => Number.isSafeInteger(n) && n >= min && n <= max;

/** @returns {{ campo: string, errore: string, valori?: object }[]} */
export function erroriConfiguratore(c, { massimo = null } = {}) {
  const errori = [];
  const e = (campo, errore, valori) => errori.push(valori ? { campo, errore, valori } : { campo, errore });
  if (!isObject(c) || !Array.isArray(c.tele) || !Array.isArray(c.tecniche) || !c.tele.every(isObject) || !c.tecniche.every(isObject)) return [{ campo: '', errore: 'dati' }];
  const euro = (campo, n, min = 0) => {
    if (!intero(n, min, EURO_MAX)) e(campo, 'euro', { min, max: EURO_MAX });
  };

  if (typeof c.provvisorio !== 'boolean') e('', 'dati');
  euro('minimo', c.minimo);
  if (massimo !== null && c.minimo > massimo) e('minimo', 'massimo', { max: massimo });
  euro('altra', c.supplementoAltraTecnica);

  const viste = new Set();
  c.tele.forEach((t, i) => {
    const prima = errori.length;
    if (!FORME.includes(t.forma) || !MISURE.includes(t.misura) || viste.has(`${t.forma} ${t.misura}`) || typeof t.offerta !== 'boolean') return e('', 'dati');
    viste.add(`${t.forma} ${t.misura}`);
    for (const lato of t.forma === 'tondo' ? ['larghezzaCm'] : ['larghezzaCm', 'altezzaCm']) {
      if (!intero(t[lato], CM_MIN, CM_MAX)) e(`tele.${i}.${lato}`, 'cm', { min: CM_MIN, max: CM_MAX });
    }
    euro(`tele.${i}.base`, t.base, 1);
    if (errori.length > prima) return;
    if (t.forma === 'orizzontale' && t.larghezzaCm <= t.altezzaCm) e(`tele.${i}.larghezzaCm`, 'orizzontale');
    if (t.forma === 'verticale' && t.altezzaCm <= t.larghezzaCm) e(`tele.${i}.altezzaCm`, 'verticale');
    if (t.forma === 'tondo' && t.altezzaCm !== t.larghezzaCm) e(`tele.${i}.larghezzaCm`, 'dati');
  });
  if (viste.size !== FORME.length * MISURE.length && !errori.some((x) => x.errore === 'dati')) e('', 'dati');
  if (errori.length === 0) {
    // Piccola, Media, Grande must say the truth among the canvases on offer.
    for (const forma of FORME) {
      let prima = null;
      for (const misura of MISURE) {
        const i = c.tele.findIndex((t) => t.forma === forma && t.misura === misura);
        const t = c.tele[i];
        if (!t.offerta) continue;
        if (prima && t.larghezzaCm * t.altezzaCm <= prima.larghezzaCm * prima.altezzaCm) e(`tele.${i}.larghezzaCm`, `misura.${misura}`);
        prima = t;
      }
    }
  }
  if (c.tele.every((t) => t.offerta === false)) e('tele', 'nessuna_tela');

  const ids = c.tecniche.map((t) => t.id);
  if (ids.length !== ID_RISERVATI.length || !ID_RISERVATI.every((id) => ids.includes(id))) e('', 'dati');
  c.tecniche.forEach((t, i) => {
    if (typeof t.offerta !== 'boolean') return e('', 'dati');
    if (t.id === 'decidi') {
      if (t.supplemento !== null) e('', 'dati');
    } else euro(`tecniche.${i}.supplemento`, t.supplemento);
  });
  if (c.tecniche.every((t) => t.id === 'decidi' || t.offerta === false)) e('tecniche', 'nessuna_tecnica');
  return errori;
}

/** @returns {{ campo: string, errore: string, valori?: object }[]} */
export function erroriTecnicheAltre(voci) {
  const errori = [];
  const e = (campo, errore, valori) => errori.push(valori ? { campo, errore, valori } : { campo, errore });
  if (!Array.isArray(voci) || voci.length === 0 || !voci.every(isObject)) return [{ campo: '', errore: 'dati' }];
  if (voci.length > TECNICHE_MAX) e('altre', 'troppe', { max: TECNICHE_MAX });
  const nomi = new Set(NOMI_CARTE.map(normalizza));
  voci.forEach((v, i) => {
    const nome = typeof v.nome === 'string' ? v.nome : '';
    if (nome.trim() === '') e(`altre.${i}.nome`, 'nome_vuoto');
    else if (nome.length > NOME_MAX || /\p{C}|[<>]/u.test(nome) || !/[a-z0-9]/.test(normalizza(nome))) e(`altre.${i}.nome`, 'nome', { max: NOME_MAX });
    else if (nomi.has(normalizza(nome))) e(`altre.${i}.nome`, 'nome_doppio');
    else nomi.add(normalizza(nome));
    if (!ASPETTI.includes(v.aspetto) || (v.tono !== null && !TONI.includes(v.tono)) || typeof v.offerta !== 'boolean') e('', 'dati');
  });
  return errori;
}

// --- From the form to the new file --------------------------------------------

const senzaOfferta = (voce, offerta) => (offerta ? voce : { ...voce, offerta: false });

/** The new dimmi-configuratore.json: her values over the current file, one version later. The values are already checked. */
export function componiConfiguratore(file, parte) {
  const tele = file.tele.map((t) => {
    const n = parte.tele.find((x) => x.forma === t.forma && x.misura === t.misura);
    return senzaOfferta({ forma: t.forma, misura: t.misura, larghezzaCm: n.larghezzaCm, altezzaCm: n.altezzaCm, base: n.base }, n.offerta);
  });
  const tecniche = file.tecniche.map((t) => {
    const n = parte.tecniche.find((x) => x.id === t.id);
    return senzaOfferta({ id: t.id, supplemento: n.supplemento, campione: t.campione }, n.offerta);
  });
  return { ...file, versione: versioneDi(file) + 1, provvisorio: parte.provvisorio, supplementoAltraTecnica: parte.supplementoAltraTecnica, minimo: parte.minimo, tele, tecniche };
}

/** An id for a new method from its name: "Olio su legno" → "olio-su-legno", with a number when it is taken. */
export function idDaNome(nome, presi) {
  const base = normalizza(nome).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'tecnica';
  let id = base;
  for (let n = 2; presi.has(id); n += 1) id = `${base}-${n}`;
  return id;
}

/**
 * The new tecniche-altre.json, or null when a method of the current file is
 * missing or unknown: one is switched off, never removed (D270). A voice
 * without `id` is new, and goes at the end.
 */
export function componiTecnicheAltre(file, voci) {
  const attuali = file.tecniche.map((t) => t.id);
  const inviati = voci.filter((v) => v.id !== undefined && v.id !== null).map((v) => v.id);
  if (inviati.length !== attuali.length || new Set(inviati).size !== inviati.length || !attuali.every((id) => inviati.includes(id))) return null;
  const presi = new Set([...ID_RISERVATI, 'altra', ...attuali]);
  const scrivi = (id, v) => senzaOfferta({ id, nome: v.nome.replace(/\s+/g, ' ').trim(), aspetto: v.aspetto, tono: v.tono }, v.offerta);
  const tecniche = attuali.map((id) => scrivi(id, voci.find((v) => v.id === id)));
  for (const v of voci) {
    if (v.id !== undefined && v.id !== null) continue;
    const id = idDaNome(v.nome, presi);
    presi.add(id);
    tecniche.push(scrivi(id, v));
  }
  return { ...file, versione: versioneDi(file) + 1, tecniche };
}

/** Whether two values hold the same JSON; the order of the keys does not count (Postgres' jsonb changes it). */
export function uguali(a, b) {
  if (Array.isArray(a) || Array.isArray(b)) return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((x, i) => uguali(x, b[i]));
  if (isObject(a) && isObject(b)) {
    const chiavi = Object.keys(a);
    return chiavi.length === Object.keys(b).length && chiavi.every((k) => Object.hasOwn(b, k) && uguali(a[k], b[k]));
  }
  return a === b;
}

/** Errors of the committed dimmi-configuratore.json as lines of text; [] when valid. The build fails on any. */
export function validateConfiguratore(file) {
  if (!isObject(file) || !Array.isArray(file.tele) || !Array.isArray(file.tecniche)) return ['"tele" and "tecniche" must be arrays'];
  return erroriConfiguratore(parteConfiguratore(file), { massimo: file.massimo ?? null }).map((x) => `${x.campo || 'file'}: ${x.errore}`);
}
