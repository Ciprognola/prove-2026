// The 5% a visitor earned without an account (0.9-T16, D375, ADR-018): the pure rules.
// It stays in the browser with the lists it comes from, until an email takes it.
import { sbloccati } from './sconti.mjs';

/**
 * For which discounts the popup opens by itself. An empty list leaves only the button in
 * the header; `quadri` is the PM's reading of the request and can go without other changes.
 */
export const APRE_DA_SOLO = ['diario', 'quadri'];

/** { presi, offerti }: what already went into an account from here, and what the popup already told. */
export function statoOspite(testo) {
  try {
    const { presi, offerti } = JSON.parse(testo ?? '{}');
    return { presi: Array.isArray(presi) ? presi : [], offerti: Array.isArray(offerti) ? offerti : [] };
  } catch {
    return { presi: [], offerti: [] };
  }
}

/**
 * The discounts that wait for an email. `di`: the part of the lists that came from the
 * last account signed in here (account-dispositivo.mjs): what it earned is already its own.
 */
export function daPrendere({ liste, di, presi }, pubblicati) {
  const giaDi = di ? sbloccati(di, pubblicati) : [];
  return sbloccati(liste, pubblicati).filter((tipo) => !presi.includes(tipo) && !giaDi.includes(tipo));
}
