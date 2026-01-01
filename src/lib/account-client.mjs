// DOM wiring of the sign-in popup and the /accedi/ page (0.6-T5, ADR-014,
// D205, D231). The pure rules are in account.mjs. supabase-js is imported
// dynamically, only when it is needed: the popup opens, /accedi/ loads, or a
// session is already stored on this device (its `localStorage` key exists;
// only its presence is read). A first visit that never opens the popup
// downloads no Supabase code.
//
// Account data never comes from Supabase directly: the name, the role and
// everything else come from the Worker's /api/account/* with the access token.
//
// 0.6-T6: the signed-in view is the profile (D208): the ♡ paintings, with their
// titles and links from /account-quadri.json, fetched when the profile opens,
// and the requests from GET /api/account/richieste. "Elimina il mio account"
// closes the account (D220); signing in to a closed account offers to reopen
// it. While signed in, account-sync.mjs (imported only then) keeps ♡, cart,
// `visti` and the hint in step with the account (D209). `tokenAccesso()` lets
// the request forms send the token (D210); `invitoRichiesta()` is the line they
// show after a request sent signed out. The reminder to sign in (D234) runs on
// every page with the menu.
//
// 0.7-T3 (D219): registering asks for no password; it is chosen behind the link
// in the email, for everyone, so nothing tells an email with a guest profile
// from another and nobody can set the password of someone else's.
//
// 0.9.1-T11 (D405): the cart and "Dimmi il tuo quadro" need an account before they
// send. `chiediAccesso({ invio })` opens the popup on "crea", where the visitor
// chooses the password and goes on at once; the email is confirmed afterwards (D406).
import {
  CHIAVE_PROMEMORIA,
  chiaveErrore,
  chiaveSessione,
  componi,
  dataItaliana,
  decidiPromemoria,
  leggiLinkConferma,
  leggiLinkEmail,
  leggiLinkProvvisorio,
  passwordCasuale,
  statoPromemoria,
  validaCampi,
} from './account.mjs';
import { RUOLI_AREA_ARTISTA } from './area-artista.mjs';
import { CHIAVE_HA_ACCOUNT, annota, entra, haAccount, leggi, scrivi, segnaAccount } from './account-dispositivo.mjs';
import { cuoriNelConto } from './cuori.mjs';
import { EVENTO_PREFERENZE, browserStorage, createPreferenze, readPreferenze } from './quadri-preferenze.mjs';
import { EVENTO_QUADRO, entraQuadro } from './quadro-salvato.mjs';
import { creaNovitaProfilo } from './novita-profilo-client.mjs';
import { leggiRitorno, salvaRitorno } from './ritorno.mjs';
import { creaRichieste } from './richieste-client.mjs';
import { creaScontiProfilo, scontiDopoSync, scontiFine } from './sconti-client.mjs';

const meta = (name) => document.querySelector(`meta[name="${name}"]`)?.getAttribute('content') ?? '';

let clientPromise = null;

/** The Supabase client, created once on first use. */
function client() {
  clientPromise ??= import('@supabase/supabase-js').then(({ createClient }) => {
    const supabase = createClient(meta('supabase-url'), meta('supabase-chiave'), {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false },
    });
    // Keeps the menu in step, also when a stored session turns out expired.
    supabase.auth.onAuthStateChange((evento, sessione) => {
      aggiornaMenu(Boolean(sessione));
      if (!sessione) fermaSync();
    });
    return supabase;
  });
  return clientPromise;
}

/** True when a Supabase session is stored on this device (nothing is downloaded to know it). */
export function sessioneSalvata() {
  const chiave = chiaveSessione(meta('supabase-url'));
  try {
    return chiave !== null && localStorage.getItem(chiave) !== null;
  } catch {
    return false;
  }
}

/**
 * The id of the account signed in on this device, or null, read from the stored
 * session: it is needed offline too, when supabase-js may not load (0.6-T9).
 */
export function utenteSalvato() {
  const chiave = chiaveSessione(meta('supabase-url'));
  try {
    const id = JSON.parse(localStorage.getItem(chiave) ?? 'null')?.user?.id;
    return typeof id === 'string' && id ? id : null;
  } catch {
    return null;
  }
}

/** True for a guest's session that still has the temporary password (0.7-T13, D295): the Worker takes it as signed out. */
const provvisoria = (sessione) => Boolean(sessione?.user?.app_metadata?.password_provvisoria);

/** True until the account's email is confirmed (0.9.1-T11, D406). */
const daConfermare = (sessione) => Boolean(sessione?.user?.app_metadata?.email_da_confermare);

/**
 * Name and email of the account signed in on this device, or null, from the
 * stored session, so offline too: the cart does not ask for them again (D298).
 * `daConfermare`: nobody has confirmed yet that the email is theirs (D406).
 * @returns {{ nome: string, email: string, daConfermare: boolean } | null}
 */
export function utenteNoto() {
  try {
    const sessione = JSON.parse(localStorage.getItem(chiaveSessione(meta('supabase-url'))) ?? 'null');
    const { email, user_metadata: dati } = sessione?.user ?? {};
    if (!email || provvisoria(sessione)) return null;
    return { nome: typeof dati?.nome === 'string' ? dati.nome.trim() : '', email, daConfermare: daConfermare(sessione) };
  } catch {
    return null;
  }
}

/**
 * The current session, or null. Without a stored one it downloads nothing;
 * with one, supabase-js refreshes an expired token first.
 */
export async function sessioneAccesso() {
  if (!sessioneSalvata()) return null;
  try {
    const supabase = await client();
    const { data } = await supabase.auth.getSession();
    return data.session ?? null;
  } catch {
    return null;
  }
}

/** The current access token, or null. */
export async function tokenAccesso() {
  return (await sessioneAccesso())?.access_token ?? null;
}

/** A new token for the session of now, when the Worker refuses the one there is: the account may have changed since. Null when there is none. */
export async function rinnovaSessione() {
  if (!sessioneSalvata()) return null;
  try {
    const { data } = await (await client()).auth.refreshSession();
    return data.session ?? null;
  } catch {
    return null;
  }
}

/** On `window`: the account signed in here has just been given its name. */
export const EVENTO_NOME = 'casa-di-marina:nome';

/**
 * Keeps the name typed in a form when the account signed in here has none (0.9.1-T3),
 * so it is asked once. Never throws: if it is not kept, the next form asks again.
 * @param {string} nome
 */
export async function ricordaNome(nome) {
  const chi = utenteNoto();
  const utente = utenteSalvato();
  if (!chi || chi.nome || !nome?.trim()) return;
  try {
    const sessione = await sessioneAccesso();
    if (!sessione || sessione.user.id !== utente) return;
    // The forms read it from the stored session, which this changes at once; the Worker writes the profile's.
    const { nome: salvato } = await api(sessione, 'nome', { method: 'POST', body: { nome } });
    const { error } = await (await client()).auth.updateUser({ data: { nome: salvato } });
    if (!error) window.dispatchEvent(new CustomEvent(EVENTO_NOME));
  } catch {
    /* asked again */
  }
}

/** The menu's "Accedi" item reads "Il mio account" while signed in. */
function aggiornaMenu(dentro) {
  for (const link of document.querySelectorAll('[data-nav-accedi]')) {
    const testo = dentro ? link.dataset.labelAccount : link.dataset.labelAccedi;
    if (testo) link.textContent = testo;
  }
  if (dentro) segnaAccount(browserStorage());
  else {
    scrivi(browserStorage(), CHIAVE_AREA, null);
    scrivi(browserStorage(), CHIAVE_GESTORE, null);
    scontiFine();
  }
  mostraVoceArea();
}

// ---- "Area artista" in the menu (0.7-T11, D287) ----

/** The id of the account that opens the artist area, so that the menu knows at once on the next page. Only the menu reads it: the Worker checks the role. */
const CHIAVE_AREA = 'casa-di-marina.area-artista';
/** The id of the account that is the gestore's: for it the area is called "Gestisci sito" (D350). */
const CHIAVE_GESTORE = 'casa-di-marina.area-gestore';
/** The account whose role was already asked for in this tab. */
const CHIAVE_AREA_CHIESTA = 'casa-di-marina.area-chiesta';

/** True when the account signed in here is known to open the artist area; also why its visits are not counted (0.8-T5). */
export function apreArea() {
  const utente = utenteSalvato();
  return utente !== null && leggi(browserStorage(), CHIAVE_AREA) === utente;
}

function mostraVoceArea() {
  const aperta = apreArea();
  for (const voce of document.querySelectorAll('[data-nav-area]')) voce.hidden = !aperta;
  nominaArea(aperta && leggi(browserStorage(), CHIAVE_GESTORE) === utenteSalvato());
}

/** Writes the area's name for who is signed in, wherever the page shows it: a text, a label, the page's title. */
function nominaArea(gestore) {
  for (const el of document.querySelectorAll('[data-nome-gestore]')) {
    const etichetta = el.hasAttribute('aria-label');
    const ora = etichetta ? el.getAttribute('aria-label') : el.textContent;
    el.dataset.nomeArtista ??= ora;
    const nome = gestore ? el.dataset.nomeGestore : el.dataset.nomeArtista;
    if (etichetta) el.setAttribute('aria-label', nome);
    // The home's title is a greeting once the area is open.
    else if (ora === el.dataset.nomeArtista || ora === el.dataset.nomeGestore) el.textContent = nome;
    if (el.tagName === 'H1') document.title = document.title.replace(gestore ? el.dataset.nomeArtista : el.dataset.nomeGestore, nome);
  }
}

/** The role as the Worker just told it. */
export function ricordaRuolo(utenteId, ruolo) {
  scrivi(browserStorage(), CHIAVE_AREA, RUOLI_AREA_ARTISTA.includes(ruolo) ? utenteId : null);
  scrivi(browserStorage(), CHIAVE_GESTORE, ruolo === 'gestore' ? utenteId : null);
  // The discounts are for buyers: Marina and the gestore see none (D372).
  if (apreArea()) scontiFine();
  try {
    window.sessionStorage.setItem(CHIAVE_AREA_CHIESTA, utenteId);
  } catch {
    /* asked again on the next page */
  }
  mostraVoceArea();
}

/** Asks for the role once per visit; a role given or taken away shows at the next one. */
async function chiediRuolo(sessione) {
  try {
    if (window.sessionStorage.getItem(CHIAVE_AREA_CHIESTA) === sessione.user.id) return;
    const profilo = await api(sessione, 'profilo');
    ricordaRuolo(sessione.user.id, profilo.chiuso ? null : profilo.ruolo);
  } catch {
    /* the menu keeps what it knew */
  }
}

/** Tells the page that someone signed in or out (the artist area shows another view, 0.7-T1). */
function annunciaAccesso() {
  window.dispatchEvent(new CustomEvent('casa-di-marina:accesso'));
}

/**
 * A call to /api/account/<path> with the session's token; throws with `status` on a non-2xx.
 * A refused token is renewed once: until its email is confirmed an account's token is
 * looked up, and it may have been confirmed on another device (D406).
 */
async function api(sessione, path, { method = 'GET', body = {} } = {}, rinnovata = false) {
  const headers = { Authorization: `Bearer ${sessione.access_token}` };
  if (method !== 'GET') headers['Content-Type'] = 'application/json';
  const risposta = await fetch(`/api/account/${path}`, { method, headers, body: method === 'GET' ? undefined : JSON.stringify(body), cache: 'no-store' });
  if (risposta.status === 401 && !rinnovata && daConfermare(sessione)) {
    const nuova = await rinnovaSessione();
    if (nuova?.user.id === sessione.user.id) return api(nuova, path, { method, body }, true);
  }
  if (!risposta.ok) throw Object.assign(new Error(path), { status: risposta.status });
  return risposta.json();
}

/** The same with the session of now. */
export async function chiamaConSessione(path, opzioni) {
  const sessione = await sessioneAccesso();
  if (!sessione) throw Object.assign(new Error(path), { status: 401 });
  return api(sessione, path, opzioni);
}

// ---- The sync with the account (account-sync.mjs, D209) ----

/** How long a sign-out waits for a change that is still being saved. */
const ATTESA_SALVA_MS = 4000;

/** What is kept on this device becomes this account's, without what another account left (0.7-T9, D285). */
async function prendiDispositivo(utenteId) {
  const storage = browserStorage();
  entra(storage, createPreferenze(storage), utenteId);
  if (await entraQuadro(utenteId)) window.dispatchEvent(new CustomEvent(EVENTO_QUADRO));
}

let sync = null; // { utenteId, istanza: Promise, avviata: Promise }

/**
 * Starts the sync for this user, once per page; `accesso` after a sign-in
 * (merges). Resolves when its first run (merge or mirror) is over, ok or not.
 */
function avviaSync(utenteId, { accesso = false } = {}) {
  if (sync && sync.utenteId === utenteId && !accesso) return sync.avviata;
  fermaSync();
  const corrente = { utenteId };
  corrente.istanza = import('./account-sync.mjs').then(({ creaSync }) => {
    const storage = browserStorage();
    // Only ever this account's token: another tab may have signed someone else in.
    const token = async () => {
      const sessione = await sessioneAccesso();
      return sessione?.user?.id === utenteId ? sessione.access_token : null;
    };
    return creaSync({ utenteId, token, prefs: createPreferenze(storage), storage });
  });
  corrente.avviata = corrente.istanza.then((istanza) => (sync === corrente ? istanza.avvia({ accesso }) : null)).catch(() => null);
  // The account holds this device's ♡ now: the signed-out ones stop counting (0.8-T4).
  corrente.avviata.then((modo) => (modo && sync === corrente ? cuoriNelConto({ storage: browserStorage() }) : null)).catch(() => {});
  sync = corrente;
  // The discounts are read once what was seen here is saved (0.9-T4).
  corrente.avviata.then((modo) => sync === corrente && !apreArea() && scontiDopoSync({ utente: utenteId, modo, chiama: chiamaConSessione }));
  return corrente.avviata;
}

function fermaSync() {
  const vecchio = sync;
  sync = null;
  vecchio?.istanza.then((istanza) => istanza.ferma()).catch(() => {});
}

/** Before a sign-out: a ♡ of a moment ago reaches the account, or it would be lost to the next one that signs in here. */
async function salvaPrimaDiUscire() {
  const istanza = await sync?.istanza.catch(() => null);
  if (!istanza) return;
  await Promise.race([istanza.salvaSubito(), new Promise((resolve) => setTimeout(resolve, ATTESA_SALVA_MS))]);
}

async function dimenticaUnione() {
  const { dimenticaUnione: dimentica } = await import('./account-sync.mjs');
  dimentica(browserStorage());
}

// ---- The line under a request's thank-you text (D210) ----

function testiAccount() {
  try {
    return JSON.parse(document.querySelector('[data-account-testi]')?.getAttribute('data-account-testi') || '{}');
  } catch {
    return {};
  }
}

/**
 * The invitation to sign in after a message sent signed out, or null. `segui`: after a purchase or a
 * commission, the way to follow it (0.9.1-T7), and that the email is still to confirm (D406). Null on a
 * page without the account popup. Visitor text from docs/copy-it.md, set with textContent.
 */
export function invitoRichiesta({ segui = false } = {}) {
  if (!segui && sessioneSalvata()) return null;
  const testi = testiAccount();
  const chi = utenteNoto();
  const testo = !segui ? testi['account.invito_richiesta'] : chi?.daConfermare ? componi(testi['account.email.mandata'], chi) : '';
  if (testo === undefined) return null;
  // A span (shown as a block): the thank-you texts it goes into are paragraphs.
  const riga = document.createElement('span');
  riga.className = 'account-invito';
  riga.dataset.accountInvito = '';
  const link = document.createElement('a');
  link.href = '/accedi';
  link.textContent = testi[segui ? 'account.percorso.segui' : 'nav.accedi'] ?? '';
  riga.append(testo ? `${testo} ` : '', link);
  return riga;
}

/** Puts the invitation at the end of `contenitore` (the thank-you text), once. */
export function mostraInvito(contenitore, opzioni) {
  if (!contenitore) return;
  contenitore.querySelector('[data-account-invito]')?.remove();
  const invito = invitoRichiesta(opzioni);
  if (invito) contenitore.append(invito);
}

function redirect() {
  return `${location.origin}/accedi/`;
}

let quadriPromise = null;

/** slug → { titolo, href } for the ♡ list, fetched once per page when the profile opens. */
function quadriDelSito() {
  quadriPromise ??= fetch('/account-quadri.json')
    .then((r) => (r.ok ? r.json() : {}))
    .catch(() => {
      quadriPromise = null;
      return {};
    });
  return quadriPromise;
}

/** One container: the popup's panel or the body of /accedi/. */
function creaVista(root) {
  const testi = JSON.parse(root.dataset.accountTesti || '{}');
  const tx = (chiave) => testi[chiave] ?? '';
  const titolo = root.querySelector('[data-account-titolo]');
  const messaggio = root.querySelector('[data-account-messaggio]');
  const viste = [...root.querySelectorAll('[data-vista]')];
  let attuale = null;

  function avvisa(chiave, { tono = 'info', valori, focus = false } = {}) {
    messaggio.textContent = chiave ? componi(tx(chiave), valori) : '';
    messaggio.dataset.tono = tono;
    if (chiave && focus) messaggio.focus();
  }

  function pulisciErrori(scope) {
    for (const span of scope.querySelectorAll('[data-errore]')) span.textContent = '';
    for (const input of scope.querySelectorAll('input[aria-invalid]')) input.removeAttribute('aria-invalid');
  }

  function mostra(nome, { avviso, tono, valori, focus = true } = {}) {
    attuale = nome;
    for (const vista of viste) vista.hidden = vista.dataset.vista !== nome;
    const vista = viste.find((v) => v.dataset.vista === nome);
    titolo.textContent = vista?.dataset.titolo ?? '';
    pulisciErrori(root);
    avvisa(avviso, { tono, valori });
    if (!focus || !vista) return;
    if (avviso) messaggio.focus();
    else (vista.querySelector('form input') ?? titolo).focus();
  }

  let inCorso = false;
  async function occupato(pulsante, lavoro) {
    inCorso = true;
    const etichetta = pulsante.textContent;
    const tutti = root.querySelectorAll('button');
    tutti.forEach((b) => (b.disabled = true));
    pulsante.textContent = tx('account.attendi');
    try {
      return await lavoro();
    } finally {
      inCorso = false;
      pulsante.textContent = etichetta;
      tutti.forEach((b) => (b.disabled = false));
    }
  }

  /** Shows the field errors of a form; true when the fields are valid. */
  function controlla(form, campi) {
    pulisciErrori(form);
    const errori = validaCampi(campi);
    let primo = null;
    for (const [campo, chiave] of Object.entries(errori)) {
      const input = form.elements.namedItem(campo);
      form.querySelector(`[data-errore="${campo}"]`).textContent = tx(chiave);
      input?.setAttribute('aria-invalid', 'true');
      primo ??= input;
    }
    primo?.focus();
    return primo === null;
  }

  return { root, tx, mostra, avvisa, occupato, controlla, messaggio, attuale: () => attuale, inCorso: () => inCorso };
}

function initVista(v, { pagina }) {
  const { root, tx, mostra, avvisa, occupato, controlla, messaggio } = v;
  let emailInAttesa = '';
  /** The email's link: Supabase Auth's (one-time token) or the one with a guest's temporary password (0.7-T14, D302). */
  let link = pagina ? (leggiLinkEmail(location.href) ?? leggiLinkProvvisorio(location.href) ?? leggiLinkConferma(location.href)) : null;
  let verificato = false;
  /** The request that waits for an account (0.9.1-T11): { ritorno: { href, dati() } }, or null. */
  let invio = null;
  /** The account was made here, for that request. */
  let nuovo = false;

  /** One row of the profile's lists, built with textContent only. */
  function voce(parti) {
    const li = document.createElement('li');
    li.className = 'account__voce';
    li.append(...parti.filter(Boolean));
    return li;
  }

  function span(classe, testo) {
    const el = document.createElement('span');
    el.className = classe;
    el.textContent = testo;
    return el;
  }

  function riempi(elenco, vuoto, voci) {
    elenco.replaceChildren(...voci);
    vuoto.hidden = voci.length > 0;
  }

  async function disegnaPiace() {
    const elenco = root.querySelector('[data-profilo-piace]');
    const vuoto = root.querySelector('[data-profilo-piace-vuoto]');
    const slugs = createPreferenze(browserStorage()).state.piace;
    const quadri = slugs.length > 0 ? await quadriDelSito() : {};
    // Only paintings the site still shows; newest ♡ first.
    const voci = slugs
      .filter((slug) => quadri[slug])
      .reverse()
      .map((slug) => {
        const { titolo, href } = quadri[slug];
        if (!href) return voce([span('account__voce-titolo', titolo)]);
        const a = document.createElement('a');
        a.href = href;
        a.textContent = titolo;
        return voce([a]);
      });
    riempi(elenco, vuoto, voci);
  }

  // The requests and what can be done with each one (0.7-T12): richieste-client.mjs.
  const richieste = creaRichieste({ ...v, riempi, chiama: chiamaConSessione });
  // What the account wants by email (0.8-T6).
  const novita = creaNovitaProfilo({ root, chiama: chiamaConSessione });
  const sconti = creaScontiProfilo({ root, tx });

  /** The profile, or the closed-account view; `accesso`: this follows a sign-in (the sync merges). */
  async function mostraDentro(avviso, { accesso = false } = {}) {
    const supabase = await client();
    const { data } = await supabase.auth.getSession();
    const sessione = data.session;
    if (!sessione) return mostra('accedi');
    aggiornaMenu(true);
    if (provvisoria(sessione)) return mostra('prima_password', { avviso });
    if (link?.tipo === 'conferma_email') avviso = await confermaEmail();
    await prendiDispositivo(sessione.user.id);
    let profilo;
    try {
      profilo = await api(sessione, 'profilo');
    } catch (errore) {
      // Signed in, but the profile could not be read: still offer "Esci".
      profilo = { nome: sessione.user.user_metadata?.nome || sessione.user.email, email: sessione.user.email, chiuso: false, nonLetto: true };
      if (!avviso) avviso = chiaveErrore(errore);
    }
    if (!profilo.nonLetto) ricordaRuolo(sessione.user.id, profilo.chiuso ? null : profilo.ruolo);
    if (profilo.chiuso) {
      fermaSync();
      root.querySelector('[data-testo-chiuso]').textContent = componi(tx('account.chiuso.testo'), { data: dataItaliana(profilo.riapribile_fino) });
      return mostra('chiuso', { avviso });
    }
    root.querySelector('[data-testo-dentro]').textContent = componi(tx('account.dentro.testo'), profilo);
    root.querySelector('[data-area-artista]').hidden = !RUOLI_AREA_ARTISTA.includes(profilo.ruolo);
    const daFare = root.querySelector('[data-da-confermare]');
    daFare.hidden = profilo.da_confermare !== true;
    daFare.querySelector('p').textContent = componi(tx('account.email.da_confermare'), profilo);
    const torna = root.querySelector('[data-torna-invio]');
    const ritorno = pagina ? leggiRitorno(profilo.email) : null;
    torna.hidden = ritorno === null;
    if (ritorno) torna.querySelector('a').href = ritorno.href;
    root.querySelector('[data-sconti-sezione]').hidden = RUOLI_AREA_ARTISTA.includes(profilo.ruolo);
    const tono = avviso?.startsWith('account.errore') ? 'errore' : 'info';
    if (profilo.nonLetto) {
      richieste.svuota();
      novita.svuota();
      sconti.svuota();
      await disegnaPiace();
      return mostra('dentro', { avviso, tono });
    }
    // Both lists follow the sync's first run: a merge may add paintings, and it links the
    // requests sent while signed out (0.6-T8: read before that, they were missing until the next load).
    await avviaSync(sessione.user.id, { accesso });
    // Someone waits to send: the popup closes and the profile is not looked at.
    if (invio && accesso) return annunciaAccesso();
    await Promise.all([richieste.carica(), disegnaPiace(), novita.carica(), sconti.carica()]);
    mostra('dentro', { avviso, tono });
    // The link in the answer's email names a request (0.7-T12).
    if (pagina) await richieste.apriDaIndirizzo();
    if (accesso) annunciaAccesso();
  }

  // The ♡ list stays right while the profile is open (a ♡ in the hallway, a merge).
  window.addEventListener('casa-di-marina:preferenze', () => {
    if (v.attuale() === 'dentro') disegnaPiace();
  });

  const errore = (e, opzioni) => avvisa(chiaveErrore(e, opzioni), { tono: 'errore', focus: true });

  /** Signs out on this device; `forza`: also when Supabase cannot be reached (the account is already closed). */
  async function esciLocale({ forza = false } = {}) {
    await salvaPrimaDiUscire();
    const utente = utenteSalvato();
    if (utente) await prendiDispositivo(utente);
    const supabase = await client();
    const { error } = await supabase.auth.signOut({ scope: 'local' });
    if (error && !forza) throw error;
    fermaSync();
    if (error) {
      // supabase-js keeps the session when the logout call fails: drop the stored one.
      const chiave = chiaveSessione(meta('supabase-url'));
      try {
        if (chiave) localStorage.removeItem(chiave);
      } catch {
        /* nothing stored to drop */
      }
    }
    await dimenticaUnione().catch(() => {});
    richieste.svuota();
    novita.svuota();
    sconti.svuota();
    aggiornaMenu(false);
    annunciaAccesso();
  }

  /** The guest's own link (D219): the Worker sends it only if there is a guest profile, and never says so. */
  const linkOspite = (email, registrazione = false) =>
    fetch('/api/account/ospite', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, registrazione }) }).catch(() => null);

  /** The link that confirms the account's email, once its owner is in (D406): the key of what to say. Without a link the session itself proves it. */
  async function confermaEmail() {
    try {
      await chiamaConSessione('conferma', { method: 'POST', body: { token: link?.token } });
      dimenticaLink();
      await rinnovaSessione();
      // Older requests sent with this email are theirs only now (D210).
      await chiamaConSessione('collega', { method: 'POST' }).catch(() => {});
      return 'account.email.confermata';
    } catch (e) {
      if (e.status !== 400) return chiaveErrore(e);
      dimenticaLink();
      return 'account.errore.altra_email';
    }
  }

  /** The way to a first password, or a new one, for who has a request to send: it stays as it is meanwhile. */
  async function mandaLinkPassword(email) {
    const supabase = await client();
    const [{ error }] = await Promise.all([supabase.auth.resetPasswordForEmail(email, { redirectTo: redirect() }), linkOspite(email)]);
    if (error) throw error;
    salvaRitorno({ href: invio.ritorno.href, dati: invio.ritorno.dati?.() ?? null, email });
    emailInAttesa = email;
    root.querySelector('[data-testo-link]').textContent = componi(tx('account.crea.link_mandato'), { email });
  }

  /** The link has been used, or is of no use: it leaves the address too. */
  function dimenticaLink() {
    if (['provvisoria', 'conferma_email'].includes(link?.tipo)) history.replaceState(null, '', location.pathname);
    link = null;
  }

  /** The link with the temporary password (D302): it signs in only now that a new one has been chosen. */
  async function confermaProvvisoria(form) {
    const password = form.elements.password.value;
    if (!controlla(form, { password, ripeti: form.elements.ripeti.value })) return;
    const { email, password: provvisoriaDelLink } = link;
    const supabase = await client();
    const { data, error } = await supabase.auth.signInWithPassword({ email, password: provvisoriaDelLink });
    if (error?.code === 'invalid_credentials') {
      dimenticaLink();
      form.reset();
      return apriAccedi({ avviso: 'account.conferma.gia_usata', email });
    }
    if (error) return errore(error);
    await cambiaProvvisoria(form, data.session, password);
  }

  /** "Accedi" with the email already written. */
  function apriAccedi({ avviso, email }) {
    mostra('accedi', { avviso, focus: false });
    const campi = root.querySelector('form[data-azione="accedi"]').elements;
    if (email) campi.email.value = email;
    messaggio.focus();
  }

  /**
   * Replaces a guest's temporary password (0.7-T13, D295) through the Worker,
   * which alone can take the mark off the account, then signs in with the new one.
   */
  async function cambiaProvvisoria(form, sessione, password) {
    const risposta = await fetch('/api/account/password', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${sessione.access_token}` },
      body: JSON.stringify({ password }),
    });
    const { errore: motivo } = await risposta.json().catch(() => ({}));
    if (risposta.status === 410) {
      dimenticaLink();
      await esciLocale({ forza: true });
      root.querySelector('form[data-azione="reset"]').elements.email.value = sessione.user.email;
      return mostra('reset', { avviso: 'account.prima_password.scaduta' });
    }
    if (motivo === 'uguale') return errore({ code: 'same_password' });
    if (motivo === 'password') return errore({ code: 'weak_password' });
    if (!risposta.ok) throw Object.assign(new Error('password'), { status: risposta.status });
    form.reset();
    dimenticaLink();
    const supabase = await client();
    const { error } = await supabase.auth.signInWithPassword({ email: sessione.user.email, password });
    if (error) {
      await esciLocale({ forza: true });
      return mostra('accedi', { avviso: 'account.prima_password.rientra' });
    }
    await mostraDentro('account.prima_password.fatta', { accesso: true });
  }

  /**
   * The views of an email link: the link is used only when a password was
   * chosen, and the two follow each other, so the account never opens with a
   * password someone else set before (0.7-T3, D219).
   */
  async function scegliPassword(form, { type, fatta }) {
    const password = form.elements.password.value;
    const ripeti = form.elements.ripeti.value;
    if (!controlla(form, { password, ripeti })) return;
    const supabase = await client();
    if (!verificato) {
      const { error } = await supabase.auth.verifyOtp({ token_hash: link.tokenHash, type });
      if (error) {
        const chiave = chiaveErrore(error, { verifica: true });
        return chiave === 'account.link_scaduto' ? mostra('scaduto') : errore(error);
      }
      verificato = true;
      history.replaceState(null, '', location.pathname);
    }
    const { data } = await supabase.auth.getSession();
    if (provvisoria(data.session)) return cambiaProvvisoria(form, data.session, password);
    const { error } = await supabase.auth.updateUser({ password });
    // An account registered before 0.7 already had a password: confirming it with the same one is fine.
    if (error && !(type === 'email' && error.code === 'same_password')) return errore(error);
    form.reset();
    link = null;
    // The link proved the inbox (D406).
    if (daConfermare(data.session)) await confermaEmail();
    await mostraDentro(fatta, { accesso: true });
  }

  const azioni = {
    async accedi(form) {
      const email = form.elements.email.value.trim();
      const password = form.elements.password.value;
      if (!controlla(form, { email, password })) return;
      const supabase = await client();
      let { error } = await supabase.auth.signInWithPassword({ email, password });
      // A temporary password copied from the email often brings a space with it.
      if (error?.code === 'invalid_credentials' && password.trim() !== password) {
        ({ error } = await supabase.auth.signInWithPassword({ email, password: password.trim() }));
      }
      if (error?.code === 'email_not_confirmed') {
        emailInAttesa = email;
        return mostra('non_confermata');
      }
      if (error) return errore(error);
      form.reset();
      await mostraDentro(undefined, { accesso: true });
    },

    /**
     * The account a request needs (0.9.1-T11, D405): made by the Worker, then signed in to with the
     * password just chosen. An email that has an account is tried with that password first.
     */
    async crea(form) {
      const [nome, email] = [form.elements.nome.value.trim(), form.elements.email.value.trim()];
      const password = form.elements.password.value;
      if (!controlla(form, { nome, email, password, ripeti: form.elements.ripeti.value })) return;
      const risposta = await fetch('/api/account/nuovo', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ nome, email, password }) });
      const { errore: motivo, senza_password: senzaPassword } = await risposta.json().catch(() => ({}));
      if (motivo === 'password') return errore({ code: 'weak_password' });
      if (motivo === 'email') return errore({ code: 'email_address_invalid' });
      const giaSua = risposta.status === 409;
      if (!risposta.ok && !giaSua) return errore({ status: risposta.status });
      const supabase = await client();
      const { error } = await supabase.auth.signInWithPassword({ email, password });
      if (error && giaSua && error.code === 'invalid_credentials') {
        if (!senzaPassword) return apriAccedi({ avviso: 'account.accedi.email_nota', email });
        await mandaLinkPassword(email);
        form.reset();
        return mostra('link_mandato');
      }
      if (error) return errore(error);
      form.reset();
      nuovo = !giaSua;
      await mostraDentro(undefined, { accesso: true });
    },

    async registrati(form) {
      const nome = form.elements.nome.value.trim();
      const email = form.elements.email.value.trim();
      if (!controlla(form, { nome, email })) return;
      const supabase = await client();
      const [{ data, error }] = await Promise.all([
        supabase.auth.signUp({
          email,
          // The real one is chosen behind the link, by whoever reads this email (0.7-T3, D219).
          password: passwordCasuale(),
          options: { data: { nome }, emailRedirectTo: redirect() },
        }),
        // Supabase Auth sends nothing to an email that has an account, and a guest may have one (D295).
        linkOspite(email, true),
      ]);
      if (error) return errore(error);
      form.reset();
      if (data.session) return mostraDentro(undefined, { accesso: true });
      emailInAttesa = email;
      root.querySelector('[data-testo-inviata]').textContent = componi(tx('account.registrati.inviata'), { email });
      mostra('inviata');
    },

    async reset(form) {
      const email = form.elements.email.value.trim();
      if (!controlla(form, { email })) return;
      const supabase = await client();
      const [{ error }] = await Promise.all([supabase.auth.resetPasswordForEmail(email, { redirectTo: redirect() }), linkOspite(email)]);
      // The same neutral answer whether the email exists or not; only a
      // network failure or a rate limit is worth saying.
      const chiave = error ? chiaveErrore(error) : null;
      if (chiave === 'account.errore.rete' || chiave === 'account.errore.troppi') return errore(error);
      if (invio) salvaRitorno({ href: invio.ritorno.href, dati: invio.ritorno.dati?.() ?? null, email });
      avvisa('account.reset.inviata', { focus: true });
    },

    async prima_password(form) {
      const password = form.elements.password.value;
      if (!controlla(form, { password, ripeti: form.elements.ripeti.value })) return;
      const sessione = await sessioneAccesso();
      if (!sessione) return mostra('accedi');
      await cambiaProvvisoria(form, sessione, password);
    },

    conferma: (form) => (link.tipo === 'provvisoria' ? confermaProvvisoria(form) : scegliPassword(form, { type: 'email', fatta: 'account.conferma.fatta' })),
    nuova_password: (form) => scegliPassword(form, { type: 'recovery', fatta: 'account.nuova_password.fatta' }),
  };

  const pulsanti = {
    async rimanda() {
      const supabase = await client();
      const { error } = await supabase.auth.resend({
        type: 'signup',
        email: emailInAttesa,
        options: { emailRedirectTo: redirect() },
      });
      if (error) return errore(error);
      avvisa('account.non_confermata.rimandata', { focus: true });
    },

    async rimanda_password() {
      await mandaLinkPassword(emailInAttesa);
      avvisa('account.non_confermata.rimandata', { focus: true });
    },

    async rimanda_conferma() {
      await chiamaConSessione('conferma/rimanda', { method: 'POST' });
      avvisa('account.non_confermata.rimandata', { focus: true });
    },

    async esci() {
      await esciLocale();
      mostra('accedi', { avviso: 'account.uscito' });
    },

    /** D220: closes the account, then signs out here; the browser keeps its lists. */
    async chiudi() {
      const supabase = await client();
      const { data } = await supabase.auth.getSession();
      if (!data.session) return mostra('accedi');
      await api(data.session, 'chiudi', { method: 'POST' });
      await esciLocale({ forza: true });
      segnaAccount(browserStorage(), false);
      mostra('accedi', { avviso: 'account.chiuso.fatto' });
    },

    async riapri() {
      const supabase = await client();
      const { data } = await supabase.auth.getSession();
      if (!data.session) return mostra('accedi');
      await api(data.session, 'riapri', { method: 'POST' });
      await mostraDentro(undefined, { accesso: true });
    },
  };

  root.addEventListener('submit', (event) => {
    const form = event.target;
    if (!(form instanceof HTMLFormElement) || !azioni[form.dataset.azione]) return;
    event.preventDefault();
    const pulsante = form.querySelector('[type="submit"]');
    avvisa(null);
    occupato(pulsante, () => azioni[form.dataset.azione](form)).catch((e) => errore(e));
  });

  root.addEventListener('click', (event) => {
    const bersaglio = event.target instanceof Element ? event.target.closest('button') : null;
    if (!bersaglio || !root.contains(bersaglio)) return;
    if (bersaglio.dataset.vai) {
      // Who has a request to send makes the account here, without the email's link first (D405).
      const vai = bersaglio.dataset.vai === 'registrati' && invio ? 'crea' : bersaglio.dataset.vai;
      // The email just typed is not asked for again.
      const [da, a] = [v.attuale(), vai].map((azione) => root.querySelector(`form[data-azione="${azione}"]`)?.elements.email);
      if (da?.value.trim() && a) a.value = da.value;
      return mostra(vai);
    }
    if (bersaglio.hasAttribute('data-mostra')) {
      // D232: "Mostra" shows and hides both password fields of the form.
      const visibile = bersaglio.getAttribute('aria-pressed') !== 'true';
      for (const idCampo of (bersaglio.getAttribute('aria-controls') ?? '').split(/\s+/).filter(Boolean)) {
        const input = root.querySelector(`#${idCampo}`);
        if (input) input.type = visibile ? 'text' : 'password';
      }
      bersaglio.setAttribute('aria-pressed', String(visibile));
      bersaglio.textContent = tx(visibile ? 'account.password.nascondi' : 'account.password.mostra');
      return;
    }
    const azione = pulsanti[bersaglio.dataset.azionePulsante];
    if (azione) {
      avvisa(null);
      occupato(bersaglio, azione).catch((e) => errore(e));
    }
  });

  /**
   * The first view: the email link's, the signed-in one, or "Accedi"; `vista` asks for one (the
   * reminder), `avviso` and `email` open "Accedi" with a line and the email already written (the cart, D301);
   * `invio`: a request waits for an account, so "crea" (0.9.1-T11).
   */
  async function apri({ focus = true, vista, avviso, email, invio: daInviare = null } = {}) {
    invio = daInviare;
    nuovo = false;
    // The same email again, by someone who has already chosen a password and is signed in: straight to the request.
    if (link?.tipo === 'provvisoria' && utenteNoto()?.email?.toLowerCase() === link.email.toLowerCase()) dimenticaLink();
    if (link?.tipo === 'provvisoria') return mostra('conferma', { focus, avviso: 'account.conferma.chi', valori: { email: link.email } });
    if (link && link.tipo !== 'conferma_email') return mostra(link.tipo === 'email' ? 'conferma' : 'nuova_password', { focus });
    if (!sessioneSalvata()) {
      if (link) apriAccedi({ avviso: 'account.email.entra' });
      else if (avviso) apriAccedi({ avviso, email });
      else mostra(invio ? 'crea' : (vista ?? 'accedi'), { focus });
      client();
      return;
    }
    try {
      await mostraDentro();
    } catch (e) {
      mostra('accedi', { focus });
      errore(e);
    }
  }

  /** Someone who was here to sign in did it in another tab, for example from the email's link. */
  function guardaAltreSchede() {
    if (v.inCorso() || !['crea', 'accedi', 'reset', 'link_mandato', 'inviata', 'prima_password'].includes(v.attuale()) || !utenteNoto()) return;
    occupato(root.querySelector('[data-azione-pulsante="rimanda_password"]'), () => mostraDentro(undefined, { accesso: true })).catch((e) => errore(e));
  }

  return { apri, guardaAltreSchede, nuovo: () => nuovo };
}

function initDialog(dialog) {
  const vista = initVista(creaVista(dialog.querySelector('[data-account]')), { pagina: false });
  const chiudi = dialog.querySelector('[data-account-chiudi]');
  let tornaA = null;

  function apri(opzioni, da) {
    tornaA = da ?? document.activeElement;
    if (!dialog.open) dialog.showModal();
    vista.apri(opzioni);
  }

  // Delegated, so links added later (the invitation after a request) open it too.
  document.addEventListener('click', (event) => {
    const trigger = event.target instanceof Element ? event.target.closest('a[href="/accedi"]') : null;
    if (!trigger || dialog.contains(trigger) || event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey) return;
    event.preventDefault();
    apri({}, trigger);
  });
  // Signed in from the artist area's gate: the page underneath is what she came for (0.9-T11).
  window.addEventListener('casa-di-marina:accesso', () => {
    if (dialog.open && document.querySelector('[data-area]') && apreArea()) dialog.close();
  });
  dialog.addEventListener('close', () => {
    if (tornaA instanceof HTMLElement && tornaA.isConnected) tornaA.focus();
  });
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) dialog.close();
  });
  chiudi?.addEventListener('click', () => dialog.close());
  // `storage` tells of the other tabs; a phone may freeze this one, so it looks again when it is back.
  const guarda = () => dialog.open && vista.guardaAltreSchede();
  window.addEventListener('storage', (event) => event.key === chiaveSessione(meta('supabase-url')) && event.newValue && guarda());
  window.addEventListener('pageshow', guarda);
  document.addEventListener('visibilitychange', () => !document.hidden && guarda());

  /** Opens the popup over the page and closes it once someone is in: 'nuovo' when the account was made there, 'dentro', or false when it is closed before. */
  function chiedi(opzioni) {
    apri(opzioni);
    return new Promise((resolve) => {
      const smetti = new AbortController();
      const fine = (dentro) => {
        smetti.abort();
        if (dialog.open) dialog.close();
        resolve(dentro);
      };
      // It also tells of a sign-out, for example of a temporary password that is over.
      window.addEventListener('casa-di-marina:accesso', () => utenteNoto() && fine(vista.nuovo() ? 'nuovo' : 'dentro'), { signal: smetti.signal });
      dialog.addEventListener('close', () => fine(false), { signal: smetti.signal });
    });
  }

  return { apri, chiedi };
}

/** The sign-in popup of this page, once `initAccount()` has run. */
let popup = null;

/**
 * Asks to sign in over the page (0.7-T14, D301), or for a request to make the account (0.9.1-T11, D405).
 * @param {{ avviso?: string, email?: string, invio?: { ritorno: { href: string, dati?: () => Record<string, string> } } }} opzioni
 *   `avviso`: an `account.*` text key; `invio`: a request waits, and `ritorno` is where to find it from another tab
 * @returns {Promise<'nuovo' | 'dentro' | false>}
 */
export async function chiediAccesso(opzioni) {
  return popup ? popup.chiedi(opzioni) : false;
}

/**
 * D234: once per visit, after 10 minutes, a visitor without an account and with a ♡
 * or the cart is reminded to sign in. Never once the browser knows of an account, and
 * a reminder already open closes when another tab signs in or makes one (0.7-T16, D303).
 */
function initPromemoria(promemoria, account) {
  let sessione;
  try {
    sessione = window.sessionStorage;
    sessione.getItem(CHIAVE_PROMEMORIA);
  } catch {
    return; // without storage it never shows
  }
  const leggi = () => statoPromemoria(sessione.getItem(CHIAVE_PROMEMORIA), Date.now());
  const salva = (stato) => {
    try {
      sessione.setItem(CHIAVE_PROMEMORIA, JSON.stringify(stato));
      return true;
    } catch {
      return false;
    }
  };
  if (!salva(leggi())) return;

  function haQuadri() {
    const { piace, carrello } = readPreferenze(browserStorage());
    return piace.length > 0 || carrello.length > 0;
  }

  const conAccount = () => sessioneSalvata() || haAccount(browserStorage());

  function controlla() {
    const stato = leggi();
    const decisione = decidiPromemoria({
      ora: Date.now(),
      ...stato,
      dentro: conAccount(),
      haQuadri: haQuadri(),
      dialogoAperto: Boolean(document.querySelector('dialog[open]')),
      nascosta: document.hidden,
      // The "Dimmi il tuo quadro" page is the journey: it waits for the next page.
      viaggio: Boolean(document.querySelector('[data-studio]')),
    });
    if (decisione.azione === 'aspetta') setTimeout(controlla, decisione.tra);
    if (decisione.azione !== 'mostra') return;
    if (!salva({ ...stato, mostrato: true })) return;
    promemoria.showModal();
    promemoria.querySelector('#promemoria-testo')?.focus();
  }

  // `storage` tells of the other tabs; a phone may freeze this one, so it looks again when it is back.
  const chiudiSeInutile = () => {
    if (promemoria.open && conAccount()) promemoria.close();
  };
  // Only the two keys that matter: `browserStorage()` writes a probe, which would call the tabs back and forth.
  const chiavi = [chiaveSessione(meta('supabase-url')), CHIAVE_HA_ACCOUNT];
  window.addEventListener('storage', (event) => {
    if (event.newValue !== null && chiavi.includes(event.key)) chiudiSeInutile();
  });
  window.addEventListener('pageshow', chiudiSeInutile);
  document.addEventListener('visibilitychange', chiudiSeInutile);

  promemoria.addEventListener('click', (event) => {
    const scelta = event.target instanceof Element ? event.target.closest('[data-promemoria]')?.dataset.promemoria : null;
    if (!scelta) return;
    const da = document.activeElement;
    promemoria.close();
    if (scelta !== 'dopo') account.apri({ vista: scelta }, da);
  });

  controlla();
}

export function initAccount() {
  const pagina = document.querySelector('[data-account="pagina"]');
  const dialog = document.querySelector('[data-accedi-dialog]');

  // Every ♡ and cart change is noted as this account's, or as a signed-out visitor's (0.7-T9); offline too.
  window.addEventListener(EVENTO_PREFERENZE, (event) => {
    if (event.detail?.origine === 'locale') annota(browserStorage(), utenteSalvato());
  });

  if (sessioneSalvata()) {
    aggiornaMenu(true);
    const utente = utenteSalvato();
    if (utente) prendiDispositivo(utente);
    // Confirms the stored session (it may have expired), then keeps the lists in step with the account.
    client()
      .then((supabase) => supabase.auth.getSession())
      .then(({ data }) => {
        if (!data.session || provvisoria(data.session)) return;
        avviaSync(data.session.user.id);
        chiediRuolo(data.session);
      })
      .catch(() => {});
  }

  if (pagina) {
    // On /accedi/ the page itself is the form: the menu link just reloads it.
    initVista(creaVista(pagina), { pagina: true }).apri({ focus: false });
    // Another email's link opened in this same tab changes only the part after the `#`.
    window.addEventListener('hashchange', () => /[#&](richiesta|provvisoria|conferma)=/.test(location.hash) && location.reload());
  } else if (dialog instanceof HTMLDialogElement) {
    const account = initDialog(dialog);
    popup = account;
    const promemoria = document.querySelector('[data-promemoria-dialog]');
    if (promemoria instanceof HTMLDialogElement) initPromemoria(promemoria, account);
  }
}
