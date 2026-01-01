// Pure rules of the sign-in popup and the /accedi/ page (0.6-T5, ADR-014):
// field checks, the map from Supabase Auth errors to `docs/copy-it.md` keys,
// and reading the token of a confirmation or reset link; 0.6-T6 adds the
// reminder's timing (D234) and the dates of the
// profile. No DOM, no network: `account-client.mjs` does the wiring.

import { emailValida } from './testo-visitatore.mjs';

export const NOME_MAX = 100;
export const PASSWORD_MIN = 8;
/** Bytes: Supabase Auth refuses a longer one. */
export const PASSWORD_MAX = 72;

export { emailValida };

/**
 * Checks the fields a view shows; only the ones present in `campi` are checked.
 * @param {{ nome?: string, email?: string, password?: string }} campi
 * @returns {Record<string, string>} field → copy key; empty when valid
 */
export function validaCampi(campi) {
  const errori = {};
  if ('nome' in campi) {
    const nome = typeof campi.nome === 'string' ? campi.nome.trim() : '';
    if (nome.length < 1 || nome.length > NOME_MAX) errori.nome = 'account.errore.nome';
  }
  if ('email' in campi && !emailValida(campi.email)) errori.email = 'account.errore.email';
  if ('password' in campi && (typeof campi.password !== 'string' || campi.password.length < PASSWORD_MIN)) {
    errori.password = 'account.errore.password_corta';
  }
  return errori;
}

const LINK_SCADUTO = new Set(['otp_expired', 'otp_disabled', 'flow_state_expired', 'flow_state_not_found', 'bad_jwt']);
const TROPPI = new Set(['over_email_send_rate_limit', 'over_request_rate_limit']);

/**
 * The copy key for an error from `supabase.auth.*` or from a `fetch` to the
 * Worker. `error.code` and `error.status` are those of supabase-js's
 * `AuthApiError`; a failed `fetch` (TypeError) or supabase-js's
 * `AuthRetryableFetchError` is a network failure.
 * @param {{ code?: string, status?: number, name?: string } | null | undefined} error
 * @param {{ verifica?: boolean }} [opzioni] `verifica`: the error comes from `verifyOtp`
 */
export function chiaveErrore(error, { verifica = false } = {}) {
  if (!error) return 'account.errore.generico';
  const { code, status, name } = error;
  if (name === 'TypeError' || name === 'AuthRetryableFetchError' || (name !== undefined && status === 0)) {
    return 'account.errore.rete';
  }
  if (code === 'invalid_credentials') return 'account.errore.credenziali';
  if (code === 'email_not_confirmed') return 'account.non_confermata.testo';
  if (TROPPI.has(code) || status === 429) return 'account.errore.troppi';
  if (code === 'weak_password') return 'account.errore.password_corta';
  if (code === 'same_password') return 'account.errore.password_uguale';
  if (code === 'email_address_invalid') return 'account.errore.email';
  if (LINK_SCADUTO.has(code)) return 'account.link_scaduto';
  // verifyOtp answers 403 (or 400 on older servers) for a token that is used or unknown.
  if (verifica && (status === 400 || status === 403 || status === 404)) return 'account.link_scaduto';
  return 'account.errore.generico';
}

/**
 * The token of a confirmation (`email`) or reset (`recovery`) link, or null.
 * @param {string | URL} url
 * @returns {{ tokenHash: string, tipo: 'email' | 'recovery' } | null}
 */
export function leggiLinkEmail(url) {
  let params;
  try {
    params = new URL(url).searchParams;
  } catch {
    return null;
  }
  const tokenHash = params.get('token_hash');
  const tipo = params.get('type');
  if (!tokenHash || !/^[\w-]{1,256}$/.test(tokenHash)) return null;
  if (tipo !== 'email' && tipo !== 'recovery') return null;
  return { tokenHash, tipo };
}

/** The button of an offer's email (0.9.2-T3, D445): `token` is the offer and its signature. After the `#`, so no server receives it. */
export const linkOfferta = (origin, token) => `${origin}/accedi/#offerta=${token}`;

/**
 * Reads `linkOfferta()`'s link, or null.
 * @param {string | URL} url
 * @returns {{ tipo: 'offerta', token: string } | null}
 */
export function leggiLinkOfferta(url) {
  const m = /^#offerta=([0-9a-f-]{36}\.[0-9a-f]{64})$/.exec(URL.canParse(url) ? new URL(url).hash : '');
  return m ? { tipo: 'offerta', token: m[1] } : null;
}

/** The link that confirms the email of an account (0.9.1-T11, D406): it works only for who is signed in to it. After the `#`, so no server receives it. */
export const linkConferma = (origin, token) => `${origin}/accedi/#conferma=${token}`;

/**
 * Reads `linkConferma()`'s link, or null.
 * @param {string | URL} url
 * @returns {{ tipo: 'conferma_email', token: string } | null}
 */
export function leggiLinkConferma(url) {
  const m = /^#conferma=([0-9a-f]{64})$/.exec(URL.canParse(url) ? new URL(url).hash : '');
  return m ? { tipo: 'conferma_email', token: m[1] } : null;
}

/**
 * The link in the email with a guest's temporary password (0.7-T14, D302). What it
 * carries is after the `#`: the browser never sends that part to a server.
 * @param {string} origin
 * @param {{ email: string, password: string }} accesso
 */
export function linkProvvisorio(origin, { email, password }) {
  return `${origin}/accedi/#provvisoria=${encodeURIComponent(password)}&email=${encodeURIComponent(email)}`;
}

/**
 * Reads `linkProvvisorio()`'s link, or null.
 * @param {string | URL} url
 * @returns {{ tipo: 'provvisoria', email: string, password: string } | null}
 */
export function leggiLinkProvvisorio(url) {
  let dati;
  try {
    dati = new URLSearchParams(new URL(url).hash.slice(1));
  } catch {
    return null;
  }
  // A "+" in an email is a plus: URLSearchParams reads one that was not encoded as a space.
  const email = (dati.get('email') ?? '').trim().replace(/ /g, '+');
  const password = (dati.get('provvisoria') ?? '').trim();
  return emailValida(email) && password ? { tipo: 'provvisoria', email, password } : null;
}

/**
 * A password nobody knows (0.7-T3, D219): an account is created with one, and its
 * owner chooses the real one behind the link in their email. 47 characters, under
 * the 72 Supabase Auth accepts.
 */
export function passwordCasuale(cripto = globalThis.crypto) {
  return `${btoa(String.fromCharCode(...cripto.getRandomValues(new Uint8Array(32))))}aA1`;
}

// No 0/o, 1/l/i: it is read in an email and typed on a phone.
const LETTERE = 'abcdefghjkmnpqrstuvwxyz';
const CIFRE = '23456789';

/**
 * The temporary password of a guest's account (0.7-T13, D295): "kmtr-8362-bxqa-4759",
 * about 60 bits, easy to copy by hand.
 */
export function passwordProvvisoria(cripto = globalThis.crypto) {
  const scegli = (alfabeto) => {
    // Rejection, so every character is equally likely.
    const limite = 256 - (256 % alfabeto.length);
    for (;;) {
      const [n] = cripto.getRandomValues(new Uint8Array(1));
      if (n < limite) return alfabeto[n % alfabeto.length];
    }
  };
  const gruppo = (alfabeto) => Array.from({ length: 4 }, () => scegli(alfabeto)).join('');
  return [LETTERE, CIFRE, LETTERE, CIFRE, LETTERE].map(gruppo).join('-');
}

/** supabase-js's `localStorage` key for a project's session: `sb-<ref>-auth-token`. */
export function chiaveSessione(supabaseUrl) {
  try {
    return `sb-${new URL(supabaseUrl).hostname.split('.')[0]}-auth-token`;
  } catch {
    return null;
  }
}

/** Fills `{segnaposto}`s in a copy string. */
export function componi(testo, valori = {}) {
  return String(testo).replace(/\{(\w+)\}/g, (tutto, nome) => (nome in valori ? String(valori[nome]) : tutto));
}

// ---- 0.6-T6: the reminder to sign in (D234) ----

export const PROMEMORIA_DOPO_MS = 10 * 60 * 1000;
export const PROMEMORIA_RIPROVA_MS = 5000;
/** `sessionStorage`: the visit's start and whether the reminder was shown. */
export const CHIAVE_PROMEMORIA = 'casa-di-marina.promemoria';

/** The visit's state from its stored value; a missing or unreadable one starts now. */
export function statoPromemoria(raw, ora) {
  try {
    const dato = JSON.parse(raw ?? '');
    if (dato && Number.isFinite(dato.inizio) && dato.inizio <= ora) return { inizio: dato.inizio, mostrato: dato.mostrato === true };
  } catch {
    /* a new visit */
  }
  return { inizio: ora, mostrato: false };
}

/**
 * Whether to show the reminder now.
 * @param {{ ora: number, inizio: number, mostrato: boolean, dentro: boolean, haQuadri: boolean, dialogoAperto: boolean, nascosta?: boolean, viaggio: boolean }} s
 *   `dentro`: signed in, or known to have an account (D303); `nascosta`: this tab is in the background; `haQuadri`: a ♡ or a painting in the cart; `viaggio`: the "Dimmi il tuo quadro" journey is on this page
 * @returns {{ azione: 'mostra' } | { azione: 'aspetta', tra: number } | { azione: 'mai' }}
 *   'mai' is for this page only: the next page decides again
 */
export function decidiPromemoria({ ora, inizio, mostrato, dentro, haQuadri, dialogoAperto, nascosta = false, viaggio }) {
  if (mostrato || dentro || viaggio) return { azione: 'mai' };
  const resta = inizio + PROMEMORIA_DOPO_MS - ora;
  if (resta > 0) return { azione: 'aspetta', tra: resta };
  if (!haQuadri || dialogoAperto || nascosta) return { azione: 'aspetta', tra: PROMEMORIA_RIPROVA_MS };
  return { azione: 'mostra' };
}

/** A date as the profile shows it: "2 novembre 2026". */
export function dataItaliana(valore) {
  const d = new Date(valore);
  return Number.isFinite(d.getTime()) ? new Intl.DateTimeFormat('it-IT', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Europe/Rome' }).format(d) : '';
}
