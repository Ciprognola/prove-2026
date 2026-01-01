// What the cart keeps in this browser about the purchase requests (0.7-T3):
// - the id of the last one sent, which goes with the next as `precedente`, so a
//   request Marina has not opened yet is updated instead of doubled (D251);
// - what was typed in the drawer and not sent yet, for this visit (0.7-T14; every
//   field since 0.9.1-T11, because making the account comes in between).
// Both are written with the account signed in at that moment, or null, and are
// read back only for the same one: on a shared device they never reach someone
// else (0.7-T9). Only what was typed signed out passes to the account that signs
// in, as the cart does. Without storage nothing is kept and nothing throws.

export const CHIAVE_ULTIMA = 'casa-di-marina.ultima-richiesta';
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
    /** @returns {Record<string, string>} field → text, as typed */
    bozza() {
      const dati = leggi(sessione, CHIAVE_BOZZA, utente()) ?? leggi(sessione, CHIAVE_BOZZA, null);
      return dati && typeof dati === 'object' ? dati : {};
    },
    /** @param {Record<string, string> | null} dati null: nothing is left to send */
    salvaBozza: (dati) => scrivi(sessione, CHIAVE_BOZZA, utente(), dati),
  };
}
