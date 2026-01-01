// The public ♡ count in the browser (0.8-T4, D235, D306, ADR-016). No DOM:
// `cuori-client.mjs` draws the number and `account-client.mjs` calls
// `cuoriNelConto()` when a sign-in has saved the lists.
//
// The ♡ themselves stay where they were (quadri-preferenze.mjs). What is kept
// here is only for the count of a signed-out visitor: a random id made for this
// alone, and which ♡ the site accepted and when, because each counts 24 hours.
// A ♡ the site refused or never received still shows as pressed.
import { CHIAVE_DA_SALVARE, leggi, leggiDi, scrivi } from './account-dispositivo.mjs';
import { readPreferenze } from './quadri-preferenze.mjs';

export const CHIAVE_CUORI = 'casa-di-marina.cuori';
/** On `window`: this device's ♡ are now counted from the account. */
export const EVENTO_CUORI = 'casa-di-marina:cuori';
export const DURATA_MS = 24 * 3_600_000;
const TIMEOUT_MS = 10_000;

/** { browser, messi: { <slug>: when } } with only what still counts, or null. */
export function leggiRegistro(storage, ora) {
  try {
    const { browser, messi } = JSON.parse(leggi(storage, CHIAVE_CUORI) ?? 'null');
    if (typeof browser !== 'string') return null;
    return { browser, messi: Object.fromEntries(Object.entries(messi ?? {}).filter(([, quando]) => ora - quando < DURATA_MS)) };
  } catch {
    return null;
  }
}

const manda = (fetchImpl, method, corpo) =>
  fetchImpl('/api/cuori', {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(corpo),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });

/**
 * After the sync's first run: the account holds this device's ♡, so its
 * signed-out ones stop counting. If the lists were not saved, or this fails, the
 * next page tries again; after 24 hours they stop by themselves.
 */
export async function cuoriNelConto({ storage, fetchImpl = globalThis.fetch, finestra = globalThis.window }) {
  if (leggi(storage, CHIAVE_DA_SALVARE) === '1') return;
  const registro = leggiRegistro(storage, 0);
  if (registro) {
    const risposta = await manda(fetchImpl, 'DELETE', { browser: registro.browser }).catch(() => null);
    if (!risposta?.ok) return;
    scrivi(storage, CHIAVE_CUORI, null);
  }
  finestra?.dispatchEvent(new CustomEvent(EVENTO_CUORI));
}

const uguali = (a, b) => a.size === b.size && [...a].every((x) => b.has(x));

/**
 * The numbers of one page: read once, then moved by the visitor's own ♡.
 * @param {{
 *   storage: Storage | null, dentro: () => boolean, suCambio?: () => void,
 *   fetchImpl?: typeof fetch, ora?: () => number, nuovoId?: () => string,
 * }} opzioni `dentro`: signed in now; `suCambio`: the numbers changed
 */
export function creaCuori({ storage, dentro, suCambio = () => {}, fetchImpl = (...a) => globalThis.fetch(...a), ora = () => Date.now(), nuovoId = () => crypto.randomUUID() }) {
  let lettura = null;
  let altri = null; // slug → the ♡ of everybody else; null while unknown
  let miei = new Set(); // this visitor's ♡ that count
  let delConto = new Set(); // those counted from an account: never sent from here
  let visti = null; // whose ♡, and which, the reading was made with
  let coda = Promise.resolve();

  const piace = () => new Set(readPreferenze(storage).piace);

  function carica() {
    if (lettura) return lettura;
    const mia = dentro();
    const lista = piace();
    delConto = new Set(mia ? lista : (leggiDi(storage)?.piace ?? []));
    const messi = mia ? {} : (leggiRegistro(storage, ora())?.messi ?? {});
    const contati = new Set([...lista].filter((s) => delConto.has(s) || Object.hasOwn(messi, s)));
    miei = new Set(contati);
    visti = { mia, lista };
    const questa = (async () => {
      try {
        const risposta = await fetchImpl('/api/cuori', { cache: 'no-store', signal: AbortSignal.timeout(TIMEOUT_MS) });
        const dati = risposta.ok ? await risposta.json() : null;
        if (!dati?.cuori || typeof dati.cuori !== 'object') throw new Error('cuori');
        if (lettura !== questa) return;
        altri = new Map(Object.entries(dati.cuori).map(([slug, n]) => [slug, n - (contati.has(slug) ? 1 : 0)]));
        suCambio();
      } catch {
        // No number now; the next painting opened asks again.
        if (lettura === questa) lettura = null;
      }
    })();
    lettura = questa;
    return questa;
  }

  async function spedisci(slug, acceso) {
    if (dentro() || !storage) return;
    const registro = leggiRegistro(storage, ora()) ?? { browser: nuovoId(), messi: {} };
    if (!acceso && !Object.hasOwn(registro.messi, slug)) return;
    const risposta = await manda(fetchImpl, 'POST', { quadro: slug, browser: registro.browser, piace: acceso });
    if (!risposta.ok) return;
    if (acceso) registro.messi[slug] = ora();
    else delete registro.messi[slug];
    scrivi(storage, CHIAVE_CUORI, JSON.stringify(registro));
  }

  return {
    /** Asks for the numbers, once per page (again only after a failure). */
    carica,
    /** How many ♡ the painting has; null when it is not known. */
    numero: (slug) => (altri === null ? null : Math.max(0, altri.get(slug) ?? 0) + (miei.has(slug) ? 1 : 0)),
    /** The visitor pressed ♡ (already stored). Resolves when the site has heard of it, or not. */
    premuto(slug, acceso) {
      if (acceso) miei.add(slug);
      else miei.delete(slug);
      if (visti?.mia === dentro()) visti.lista = piace();
      if (!dentro() && !delConto.has(slug)) {
        // After the reading, which must not find it yet, and one at a time: the last press wins.
        coda = coda.then(() => lettura).then(() => spedisci(slug, acceso)).catch(() => {});
      }
      return coda;
    },
    /** The account's ♡ arrived on this device: the numbers are read again if that changes them. */
    nelConto() {
      if (!lettura || (visti.mia === dentro() && uguali(visti.lista, piace()))) return lettura;
      lettura = null;
      return carica();
    },
  };
}
