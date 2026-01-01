// The book of Marina's diary (0.9-T1, 0.9-T17, D242), without the page: which
// pages are open, how a sheet bends while it turns, and where "back" leads.
// The page itself is diario-client.mjs, the sheet diario-foglio.mjs.
//
// Page 0 is the cover. Open, the book has two sides: the inside of the cover
// (the endpaper) faces page 1, then 2 faces 3, and so on. On a phone one page
// is in view at a time and every turn shows the next one.

/** Where an entry point writes the address the diary was opened from. */
export const CHIAVE_DA = 'casa-di-marina.diario-da';
export const RITORNO_PREDEFINITO = '/ingresso';
/** The address the studio's zoom arrives at: the book is open already. */
export const ARRIVO_STUDIO = '#studio';

/**
 * The address the "back" link leads to: a path of this site, else the hall.
 * @param {string | null | undefined} da what the entry point wrote
 */
export function indirizzoRitorno(da) {
  if (typeof da !== 'string' || !/^\/(?![/\\])/.test(da)) return RITORNO_PREDEFINITO;
  try {
    const url = new URL(da, 'https://casa.invalid');
    // The browser drops tabs and new lines, so "/\t/altro.it" would leave the site.
    if (url.origin !== 'https://casa.invalid' || /^\/diario\/?$/.test(url.pathname)) return RITORNO_PREDEFINITO;
    return url.pathname + url.search + url.hash;
  } catch {
    return RITORNO_PREDEFINITO;
  }
}

/** How many sheets are turned when page `posto` is open. */
export const giriDi = (posto, doppia) => (!doppia || posto === 0 ? posto : Math.floor(posto / 2) + 1);

/** The most sheets that can be turned; `ultima` is the last page's number. */
export const giriMassimi = (ultima, doppia) => giriDi(ultima, doppia);

/** The pages that can be read after `giri` turns, in order; [0] is the cover. */
export function pagineAperte(giri, ultima, doppia) {
  if (giri === 0) return [0];
  const pagine = doppia ? [2 * giri - 2, 2 * giri - 1] : [giri];
  return pagine.filter((n) => n >= 1 && n <= ultima);
}

/** The page to remember after `giri` turns: the first of those open. */
export const postoDi = (giri, doppia) => (doppia && giri > 0 ? Math.max(2 * giri - 2, 1) : giri);

/**
 * The first page still to read, leaving out those open now; −1 when none.
 * @param {string[]} ids every page, in order
 * @param {string[]} lette
 * @param {string[]} aperte
 */
export const primaDaLeggere = (ids, lette, aperte = []) => ids.findIndex((id) => !lette.includes(id) && !aperte.includes(id));

/** Two pages side by side when the table is wide enough for both. */
export const conDuePagine = (larghezza, altezza) => larghezza >= 720 && larghezza > altezza * 1.15;

/** The least room around the diary's pages: the boards, and some of the table (CSS px). */
export const margini = (largo) => (largo >= 1100 ? { x: 290, sopra: 62, sotto: 88 } : largo >= 720 ? { x: 84, sopra: 28, sotto: 30 } : { x: 40, sopra: 18, sotto: 22 });

/** The size of one page on a table of this size (CSS px). */
export function misuraPagina(larghezza, altezza, doppia) {
  const alto = Math.min(altezza, doppia ? 760 : 860);
  const voluto = doppia ? Math.max(alto * 0.9, 470) : Math.max(alto * 0.8, 340);
  return { largo: Math.round(Math.min(doppia ? larghezza / 2 : larghezza, voluto)), alto: Math.round(alto) };
}

// --- The sheet --------------------------------------------------------------

const morbido = (x) => {
  const t = Math.min(1, Math.max(0, x));
  return t * t * (3 - 2 * t);
};
/** How far the free edge runs ahead of the spine, as a share of the turn. */
const ANTICIPO = 0.3;

/**
 * The angle (degrees) of each strip of a sheet, from the spine outwards, at
 * `p` from 0 (lying on the right) to 1 (on the left). The free edge leads, so
 * the paper bends, whichever way it goes; a board (`rigido`) stays straight.
 */
export function angoli(p, strisce, { verso = 1, rigido = false } = {}) {
  if (verso < 0) return angoli(1 - p, strisce, { rigido }).map((a) => 180 - a);
  if (rigido) return Array(strisce).fill(180 * p);
  const dorso = 180 * morbido((p - ANTICIPO) / (1 - ANTICIPO));
  const orlo = 180 * morbido(p / (1 - ANTICIPO));
  return Array.from({ length: strisce }, (_, i) => dorso + (orlo - dorso) * ((i + 0.5) / strisce) ** 1.15);
}

/** Where the free edge is, seen from above: 1 on the right, −1 on the left. */
export const orloDi = (p, opzioni) => angoli(p, 12, opzioni).reduce((s, a) => s + Math.cos((a * Math.PI) / 180), 0) / 12;

/** The turn that puts the free edge at `x` (1 to −1): what makes the paper follow the finger. */
export function giroPerOrlo(x, opzioni) {
  let [da, a] = [0, 1];
  for (let i = 0; i < 18; i++) {
    const m = (da + a) / 2;
    if (orloDi(m, opzioni) > x) da = m;
    else a = m;
  }
  return (da + a) / 2;
}

/**
 * A page let go: does it turn (true) or fall back? `fatto`: how much of its
 * own way it has gone, 0 to 1; `spinta`: its speed that way, in pages a second.
 */
export const siGira = (fatto, spinta) => (Math.abs(spinta) > 0.45 ? spinta > 0 : fatto > 0.4);
