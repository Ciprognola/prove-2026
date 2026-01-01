// ♡ and cart for the paintings, kept in the visitor's browser (0.3-T7, D46),
// and the paintings already seen, for "Salta a…" (0.3-T9, D47).
// One versioned key; paintings by `slug` (numbering changes when the
// placeholders go, slugs do not), so the account (0.6) can merge these in.
// Every storage access is guarded: without storage (private mode, blocked
// cookies) the page still works and the choices last until the page closes.
//
// 0.9 (ADR-018): the pages read of Marina's diary live here too, so the account
// takes them over with the same rules. A state stored before has none.
//
// 0.6-T6: every call re-reads the stored state, so what the account sync
// writes elsewhere on the page is seen at once, and every write dispatches
// `casa-di-marina:preferenze` on `window` with `detail.origine`: 'locale' for
// the visitor's own changes (the sync saves them to the account), 'account'
// for what the sync writes (the scene clients redraw).

export const STORAGE_KEY = 'casa-di-marina.quadri';
export const VERSION = 1;
export const EVENTO_PREFERENZE = 'casa-di-marina:preferenze';

/** Tells the page that the stored lists changed. */
export function annunciaPreferenze(origine) {
  const w = globalThis.window;
  if (w && typeof w.dispatchEvent === 'function') w.dispatchEvent(new CustomEvent(EVENTO_PREFERENZE, { detail: { origine } }));
}

function empty() {
  return { v: VERSION, piace: [], carrello: [], visti: [], diario: [] };
}

/** Reads the saved state; anything missing or unreadable gives an empty one. */
export function readPreferenze(storage) {
  let raw = null;
  try {
    raw = storage?.getItem(STORAGE_KEY) ?? null;
  } catch {
    return empty();
  }
  if (!raw) return empty();
  try {
    const data = JSON.parse(raw);
    if (!data || data.v !== VERSION) return empty();
    const list = (v) => (Array.isArray(v) ? [...new Set(v.filter((s) => typeof s === 'string' && s.length > 0))] : []);
    return { v: VERSION, piace: list(data.piace), carrello: list(data.carrello), visti: list(data.visti), diario: list(data.diario) };
  } catch {
    return empty();
  }
}

function write(storage, state) {
  try {
    storage?.setItem(STORAGE_KEY, JSON.stringify(state));
    return true;
  } catch {
    return false;
  }
}

/**
 * The preferences store. `storage`: window.localStorage, or anything with
 * getItem/setItem (null when blocked: then it only lives in memory).
 */
export function createPreferenze(storage) {
  let state = readPreferenze(storage);
  // After a failed read or write the memory copy is the only right one.
  let soloMemoria = false;

  /** The current state: re-read from storage while it works. */
  function attuale() {
    if (!storage || soloMemoria) return state;
    try {
      storage.getItem(STORAGE_KEY);
    } catch {
      soloMemoria = true;
      return state;
    }
    state = readPreferenze(storage);
    return state;
  }

  function salva(next, origine = 'locale') {
    state = next;
    if (!write(storage, state)) soloMemoria = true;
    annunciaPreferenze(origine);
  }

  function toggle(list, slug) {
    const cur = attuale();
    const has = cur[list].includes(slug);
    salva({ ...cur, [list]: has ? cur[list].filter((s) => s !== slug) : [...cur[list], slug] });
    return !has;
  }

  return {
    piace: (slug) => attuale().piace.includes(slug),
    nelCarrello: (slug) => attuale().carrello.includes(slug),
    togglePiace: (slug) => toggle('piace', slug),
    toggleCarrello: (slug) => toggle('carrello', slug),
    /** Takes a painting out of the cart (0.4-T4); true when it was in it. */
    rimuoviDalCarrello(slug) {
      const cur = attuale();
      if (!cur.carrello.includes(slug)) return false;
      salva({ ...cur, carrello: cur.carrello.filter((s) => s !== slug) });
      return true;
    },
    /** Empties the cart (0.4-T4), after a purchase request was sent. */
    svuotaCarrello() {
      const cur = attuale();
      if (cur.carrello.length === 0) return false;
      salva({ ...cur, carrello: [] });
      return true;
    },
    visto: (slug) => attuale().visti.includes(slug),
    /** Marks a painting as seen; true when it was not seen before. */
    segnaVisto(slug) {
      const cur = attuale();
      if (typeof slug !== 'string' || slug.length === 0 || cur.visti.includes(slug)) return false;
      salva({ ...cur, visti: [...cur.visti, slug] });
      return true;
    },
    /** Marks pages of Marina's diary as read, by id (0.9, ADR-018); true when one was new. */
    segnaPagine(...pagine) {
      const cur = attuale();
      const nuove = pagine.filter((p) => typeof p === 'string' && p.length > 0 && !cur.diario.includes(p));
      if (nuove.length === 0) return false;
      salva({ ...cur, diario: [...cur.diario, ...new Set(nuove)] });
      return true;
    },
    /** Replaces the lists (0.6-T6: the account sync, `origine` 'account'). */
    sostituisci({ piace = [], carrello = [], visti = [], diario = [] }, origine = 'account') {
      const list = (v) => [...new Set(v.filter((s) => typeof s === 'string' && s.length > 0))];
      salva({ v: VERSION, piace: list(piace), carrello: list(carrello), visti: list(visti), diario: list(diario) }, origine);
    },
    get state() {
      return attuale();
    },
  };
}

/** localStorage when it works, else null (some browsers throw on access). */
export function browserStorage() {
  try {
    const s = window.localStorage;
    const probe = `${STORAGE_KEY}.probe`;
    s.setItem(probe, '1');
    s.removeItem(probe);
    return s;
  } catch {
    return null;
  }
}
