// Which paintings are reserved or sold right now (0.7-T3, D216, ADR-015). The
// page is built with the published state; an answer of Marina's reserves a
// painting for 72 hours without a new build, so the white wall and the cart ask
// `/api/disponibilita` when they open, when the visitor comes back to the page
// and every few minutes. A reservation that ends is simply no longer in the
// answer. When it cannot be read, what was known stays: the published state at
// first, and the Worker refuses a request for a painting that is taken.

export const EVENTO_DISPONIBILITA = 'casa-di-marina:disponibilita';
export const OGNI_MS = 5 * 60_000;
const TIMEOUT_MS = 10_000;

const STATI = new Set(['riservato', 'venduto']);
let stati = {};
let avviata = false;

/** @returns {'riservato' | 'venduto' | null} null: as published */
export const statoQuadro = (slug) => (Object.hasOwn(stati, slug) ? stati[slug] : null);

function imposta(nuovi) {
  const puliti = Object.fromEntries(Object.entries(nuovi).filter(([, stato]) => STATI.has(stato)));
  const uguali = Object.keys(puliti).length === Object.keys(stati).length && Object.entries(puliti).every(([slug, stato]) => stati[slug] === stato);
  if (uguali) return;
  stati = puliti;
  document.dispatchEvent(new CustomEvent(EVENTO_DISPONIBILITA));
}

/** What a refused request says about its paintings, before the next reading. */
export const segnaDisponibilita = (nuovi) => imposta({ ...stati, ...nuovi });

export async function aggiornaDisponibilita({ fetch: doFetch = globalThis.fetch } = {}) {
  try {
    const risposta = await doFetch('/api/disponibilita', { cache: 'no-store', signal: AbortSignal.timeout(TIMEOUT_MS) });
    const dati = risposta.ok ? await risposta.json() : null;
    if (dati?.quadri && typeof dati.quadri === 'object') imposta(dati.quadri);
  } catch {
    /* what was known stays */
  }
}

/** Starts reading, once per page. */
export function initDisponibilita() {
  if (avviata) return;
  avviata = true;
  const seVisibile = () => {
    if (!document.hidden) aggiornaDisponibilita();
  };
  aggiornaDisponibilita();
  document.addEventListener('visibilitychange', seVisibile);
  window.addEventListener('online', seVisibile);
  setInterval(seVisibile, OGNI_MS);
}
