// Whose lists these are, on a device more than one account uses (0.7-T9, D285,
// ADR-014). The ♡, the cart, the paintings seen and the white-wall hint stay in
// the browser after a sign-out (D234), and a sign-in merges what it finds there
// (D209). This file remembers which of them came from an account, so that the
// next account to sign in takes over only what a signed-out visitor added:
//
// - `annota()` after every change: signed in, everything here is that account's;
//   signed out, what is still here of the last account's stays its own, and
//   anything added is nobody's yet;
// - `entra()` before an account uses the lists: another account's part goes away
//   (it is in that account), the rest becomes this one's.
//
// Pure rules over a storage, loaded on every page; nothing here uses the network.
import { readPreferenze } from './quadri-preferenze.mjs';

export const CHIAVE_DI = 'casa-di-marina.account-di';
export const CHIAVE_UNITO = 'casa-di-marina.account-unito';
export const CHIAVE_DA_SALVARE = 'casa-di-marina.account-da-salvare';
// The white-wall hint acknowledgement (D108/D139), as muro-bianco-client.mjs stores it.
export const CHIAVE_AIUTO = 'casa-di-marina.muro-aiuto';

/** '1' once this browser's visitor has an account (0.7-T16, D303). It does not say whose: no email, no id. */
export const CHIAVE_HA_ACCOUNT = 'casa-di-marina.ha-account';

const LISTE = ['piace', 'carrello', 'visti', 'diario'];

export function leggi(storage, chiave) {
  try {
    return storage?.getItem(chiave) ?? null;
  } catch {
    return null;
  }
}

export function scrivi(storage, chiave, valore) {
  try {
    if (valore === null) storage?.removeItem(chiave);
    else storage?.setItem(chiave, valore);
  } catch {
    /* no storage: nothing is kept, so nothing can reach another account */
  }
}

/** True once a checkout made an account, or someone signed in, on this browser. */
export const haAccount = (storage) => leggi(storage, CHIAVE_HA_ACCOUNT) === '1';

/** Notes that this browser's visitor has an account; `false` when it was closed. */
export const segnaAccount = (storage, presente = true) => scrivi(storage, CHIAVE_HA_ACCOUNT, presente ? '1' : null);

function sulDispositivo(storage) {
  const { piace, carrello, visti, diario } = readPreferenze(storage);
  return { piace, carrello, visti, diario, aiuto_muro: leggi(storage, CHIAVE_AIUTO) === '1' };
}

/** The account the lists came from and its part of them, or null. */
export function leggiDi(storage) {
  try {
    const di = JSON.parse(leggi(storage, CHIAVE_DI) ?? 'null');
    // Written before 0.9: no page of the diary came from that account.
    if (di) di.diario ??= [];
    if (typeof di?.utente === 'string' && LISTE.every((l) => Array.isArray(di[l]))) return di;
  } catch {
    /* unreadable: as if it were not there */
  }
  // A device signed in before 0.7-T9 has only the merge marker: its lists mirror that account.
  const unito = leggi(storage, CHIAVE_UNITO);
  return unito ? { utente: unito, ...sulDispositivo(storage) } : null;
}

const scriviDi = (storage, di) => scrivi(storage, CHIAVE_DI, JSON.stringify(di));

/**
 * The lists changed. `utente`: the account signed in on this device, or null.
 * @param {Storage | null} storage
 * @param {string | null} utente
 */
export function annota(storage, utente) {
  const ora = sulDispositivo(storage);
  if (utente) return scriviDi(storage, { utente, ...ora });
  const di = leggiDi(storage);
  if (!di) return;
  // Taken off and put back while signed out is the visitor's own choice, no longer the account's.
  const resto = Object.fromEntries(LISTE.map((l) => [l, di[l].filter((s) => ora[l].includes(s))]));
  scriviDi(storage, { utente: di.utente, ...resto, aiuto_muro: di.aiuto_muro === true && ora.aiuto_muro });
}

/**
 * `utente` is about to use the lists on this device. Resolves whose they are
 * before anything is merged, shown or saved. Returns whether another account's
 * part was taken away.
 * @param {Storage | null} storage
 * @param {{ sostituisci(liste: object, origine?: string): void }} prefs
 * @param {string} utente
 */
export function entra(storage, prefs, utente) {
  const di = leggiDi(storage);
  const altrui = di !== null && di.utente !== utente;
  if (altrui) {
    const ora = sulDispositivo(storage);
    if (di.aiuto_muro) scrivi(storage, CHIAVE_AIUTO, null);
    // Both belong to the other account's sync.
    scrivi(storage, CHIAVE_DA_SALVARE, null);
    scrivi(storage, CHIAVE_UNITO, null);
    prefs.sostituisci(Object.fromEntries(LISTE.map((l) => [l, ora[l].filter((s) => !di[l].includes(s))])), 'account');
  }
  annota(storage, utente);
  return altrui;
}

