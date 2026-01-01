// The other painting methods of Q4 (0.5-T3d, D136): the searchable list in
// src/data/tecniche-altre.json, the search over it, the easel's tone filter and
// the build-time validation. Browser-free, so it runs under node --test.
// The visitor's subject is always their photo: a method only changes how it is
// painted (the engine mode `aspetto`, and an optional grey or sepia `tono`).
import { riempi } from './percorso.mjs';
import { formattaImporto } from './prezzo.mjs';

/** The painting engine's modes a method can borrow (dipinto-tecniche.mjs). */
export const ASPETTI = ['acquerello', 'acrilico', 'olio', 'tempera'];
export const TONI = ['grigio', 'seppia'];
/** The Q4 cards and "Decidi tu": a method may not reuse their ids. */
export const ID_RISERVATI = ['acquerello', 'acrilico', 'olio', 'decidi'];
export const MAX_SUGGERIMENTI = 8;

/** Lower case, no accents, single spaces: what the search compares. */
export function normalizza(testo) {
  return String(testo ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

const èAlfanumerico = (c) => /[a-z0-9]/.test(c);

/**
 * The methods that match what the visitor typed: first those with a word that
 * starts with it, then those that only contain it; each group in alphabetical
 * order. Case and accents do not matter. Nothing typed gives nothing.
 * @param {string} testo
 * @param {{ nome: string }[]} voci
 * @param {number} [max]
 */
export function cercaTecniche(testo, voci, max = MAX_SUGGERIMENTI) {
  const ago = normalizza(testo);
  if (!ago) return [];
  const inizioParola = [];
  const contiene = [];
  for (const voce of voci) {
    const nome = normalizza(voce.nome);
    let da = nome.indexOf(ago);
    let primaParola = false;
    const trovata = da >= 0;
    while (da >= 0) {
      if (da === 0 || !èAlfanumerico(nome[da - 1])) {
        primaParola = true;
        break;
      }
      da = nome.indexOf(ago, da + 1);
    }
    if (!trovata) continue;
    (primaParola ? inizioParola : contiene).push({ voce, nome });
  }
  const ordine = (a, b) => (a.nome < b.nome ? -1 : a.nome > b.nome ? 1 : 0);
  return [...inizioParola.sort(ordine), ...contiene.sort(ordine)].slice(0, Math.max(0, max)).map((x) => x.voce);
}

/** The CSS filter of a method's tone for the easel's canvas; '' for none. */
export function filtroTono(tono) {
  if (tono === 'grigio') return 'grayscale(1)';
  if (tono === 'seppia') return 'sepia(1)';
  return '';
}

/** `dimmi.altra.nota` with its `{euro}` filled from the configurator's fixed surcharge. */
export function notaSupplemento(testo, config) {
  return riempi(testo, { euro: formattaImporto(config.supplementoAltraTecnica) });
}

/**
 * Errors in tecniche-altre.json; [] when valid. The build fails on any.
 * @param {object} data
 * @param {{ riservati?: string[] }} [ctx] ids a method may not use
 */
export function validateTecnicheAltre(data, { riservati = ID_RISERVATI } = {}) {
  const errors = [];
  const e = (m) => errors.push(m);
  if (!data || !Array.isArray(data.tecniche)) return ['"tecniche" must be an array'];
  if (data.tecniche.length === 0) e('"tecniche" is empty');
  const ids = new Set();
  const nomi = new Set();
  data.tecniche.forEach((t, i) => {
    const dove = `tecniche[${i}]${typeof t?.id === 'string' ? ` (${t.id})` : ''}`;
    if (!t || typeof t !== 'object') return e(`${dove}: not an object`);
    if (typeof t.id !== 'string' || !/^[a-z0-9-]+$/.test(t.id)) e(`${dove}: id must match ^[a-z0-9-]+$`);
    else if (riservati.includes(t.id)) e(`${dove}: id "${t.id}" is one of the Q4 cards`);
    else if (ids.has(t.id)) e(`${dove}: duplicate id "${t.id}"`);
    else ids.add(t.id);
    if (typeof t.nome !== 'string' || t.nome.trim() === '') e(`${dove}: nome is empty`);
    else if (nomi.has(normalizza(t.nome))) e(`${dove}: duplicate nome "${t.nome}"`);
    else nomi.add(normalizza(t.nome));
    if (!ASPETTI.includes(t.aspetto)) e(`${dove}: aspetto "${t.aspetto}" must be one of ${ASPETTI.join(', ')}`);
    if (t.tono !== null && !TONI.includes(t.tono)) e(`${dove}: tono "${t.tono}" must be null or one of ${TONI.join(', ')}`);
  });
  return errors;
}
