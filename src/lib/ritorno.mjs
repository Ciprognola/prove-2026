// The way back to a request that waits for a password (0.9.1-T11, D405). Someone whose
// account has no password yet gets a link by email, which often opens in another tab:
// there /accedi/ offers to go back, and what was typed in the first tab is found again.
//
// It may hold an address, so it is kept for one hour, the life of that link, and is read
// back only for the account with the email it was written for. Without storage nothing is
// kept and nothing throws.
export const CHIAVE_RITORNO = 'casa-di-marina.ritorno-richiesta';
export const RITORNO_MS = 60 * 60 * 1000;

const pulita = (email) => (typeof email === 'string' ? email.trim().toLowerCase() : '');

/**
 * @param {{ href: string, dati?: Record<string, string> | null, email: string }} ritorno `href`: a path of this site
 * @param {{ storage?: () => Storage, ora?: number }} [env] a getter: reading `localStorage` itself can throw
 */
export function salvaRitorno({ href, dati = null, email }, { storage = () => globalThis.localStorage, ora = Date.now() } = {}) {
  try {
    storage().setItem(CHIAVE_RITORNO, JSON.stringify({ href, dati, email: pulita(email), scade: ora + RITORNO_MS }));
  } catch {
    /* not kept: the first tab still has everything */
  }
}

export function togliRitorno({ storage = () => globalThis.localStorage } = {}) {
  try {
    storage().removeItem(CHIAVE_RITORNO);
  } catch {
    /* nothing to take away */
  }
}

/**
 * What waits for the account with this email, or null. What is over is taken away.
 * @param {string | null | undefined} email
 * @returns {{ href: string, dati: Record<string, string> | null } | null}
 */
export function leggiRitorno(email, { storage = () => globalThis.localStorage, ora = Date.now() } = {}) {
  try {
    const r = JSON.parse(storage().getItem(CHIAVE_RITORNO) ?? 'null');
    if (!r) return null;
    if (!(r.scade > ora)) {
      togliRitorno({ storage });
      return null;
    }
    // Only a path of this site: it becomes a link.
    if (!pulita(email) || r.email !== pulita(email) || !/^\/(?!\/)/.test(r.href)) return null;
    return { href: r.href, dati: r.dati && typeof r.dati === 'object' ? r.dati : null };
  } catch {
    return null;
  }
}
