// What the cart keeps in this browser about the purchase requests (0.7-T3):
// - the id of the last one sent, which goes with the next as `precedente`, so a
//   request Marina has not opened yet is updated instead of doubled (D251);
// - the message typed in the drawer and not sent yet, for this visit (0.7-T14).
// Both are written with the account signed in at that moment, or null, and are
// read back only for the same one: on a shared device they never reach someone
// else (0.7-T9). Only a message typed signed out passes to the account that signs
// in, as the cart does. Without storage nothing is kept and nothing throws.

export const CHIAVE_ULTIMA = 'casa-di-marina.ultima-richiesta';
export const CHIAVE_MESSAGGIO = 'casa-di-marina.carrello-messaggio';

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
    /** @returns {string} as typed */
    messaggio() {
      const testo = leggi(sessione, CHIAVE_MESSAGGIO, utente()) ?? leggi(sessione, CHIAVE_MESSAGGIO, null);
      return typeof testo === 'string' ? testo : '';
    },
    salvaMessaggio: (testo) => scrivi(sessione, CHIAVE_MESSAGGIO, utente(), testo || null),
  };
}
