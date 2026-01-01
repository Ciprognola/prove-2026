// What the cart keeps in this browser about the purchase requests (0.7-T3):
// - the id of the last one sent, which goes with the next as `precedente`, so a
//   request Marina has not opened yet is updated instead of doubled (D251);
// - what was typed in the drawer and not sent yet, for this visit (0.7-T14; every
//   field since 0.9.1-T11, because making the account comes in between).
// - the offer that waits for the button in its email (0.9.2-T3, D445), seven days as the
//   offer itself, so the cart opened again says so.
// They are written with the account signed in at that moment, or null, and are
// read back only for the same one: on a shared device they never reach someone
// else (0.7-T9). Only what was typed signed out passes to the account that signs
// in, as the cart does. Without storage nothing is kept and nothing throws.

export const CHIAVE_ULTIMA = 'casa-di-marina.ultima-richiesta';
export const CHIAVE_ATTESA = 'casa-di-marina.offerta-in-attesa';
const ATTESA_MS = 7 * 24 * 60 * 60 * 1000;
export const CHIAVE_BOZZA = 'casa-di-marina.carrello-bozza';

function leggi(storage, chiave, utente) {
  try {
    const dato = JSON.parse(storage().getItem(chiave) ?? 'null');
    return dato && dato.utente === utente ? dato.valore : null;
  } catch {
    return null;
  }
}

function scrivi(storage, chiave, utente, valore) {
  try {
    if (valore === null) storage().removeItem(chiave);
    else storage().setItem(chiave, JSON.stringify({ utente, valore }));
  } catch {
    /* not kept */
  }
}

/**
 * @param {{ utente: () => string | null, locale?: () => Storage, sessione?: () => Storage }} env
 *   getters: reading `localStorage` itself can throw
 */
export function creaRichiestaLocale({ utente, locale = () => globalThis.localStorage, sessione = () => globalThis.sessionStorage }) {
  return {
    /** @returns {string | null} */
    ultima() {
      const id = leggi(locale, CHIAVE_ULTIMA, utente());
      return typeof id === 'string' ? id : null;
    },
    segnaUltima: (id) => scrivi(locale, CHIAVE_ULTIMA, utente(), id),
    /** @returns {{ id: string, email: string, quadri: string[] } | null} */
    attesa() {
      const a = leggi(locale, CHIAVE_ATTESA, utente());
      return a && a.scade > Date.now() && typeof a.id === 'string' && typeof a.email === 'string' && Array.isArray(a.quadri) ? a : null;
    },
    segnaAttesa: (a) => scrivi(locale, CHIAVE_ATTESA, utente(), { ...a, scade: Date.now() + ATTESA_MS }),
    /** Without an id, whichever it is. */
    dimenticaAttesa(id = null) {
      if (id === null || leggi(locale, CHIAVE_ATTESA, utente())?.id === id) scrivi(locale, CHIAVE_ATTESA, utente(), null);
    },
    /** @returns {Record<string, string>} field → text, as typed */
    bozza() {
      const dati = leggi(sessione, CHIAVE_BOZZA, utente()) ?? leggi(sessione, CHIAVE_BOZZA, null);
      return dati && typeof dati === 'object' ? dati : {};
    },
    /** @param {Record<string, string> | null} dati null: nothing is left to send */
    salvaBozza: (dati) => scrivi(sessione, CHIAVE_BOZZA, utente(), dati),
  };
}
