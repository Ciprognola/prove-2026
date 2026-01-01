// The outbox on the page (0.6-T7, D211): when to send what is kept, the popup
// about an earlier visit's requests, and the line that says what happened. The
// rules and the storage are in posta-in-uscita.mjs. Loaded on every page
// (PostaInUscitaDialog.astro, mounted by BaseLayout); the three forms import
// `accoda()` and `testoPosta()` from here. Every visitor-facing string comes
// from the dialog's `data-posta-testi` (docs/copy-it.md, `posta.*`).
//
// By itself the page sends only this visit's requests: when the connection
// comes back, when the page loads online and when a back-off runs out. What an
// earlier visit left is offered in the popup ("Invia ora", "Elimina",
// "Più tardi"). One sender at a time across tabs, where the browser has locks.
import { PROMEMORIA_RIPROVA_MS, componi, dataItaliana } from './account.mjs';
import { sessioneAccesso, utenteNoto, utenteSalvato } from './account-client.mjs';
import { segnaAccount } from './account-dispositivo.mjs';
import { titoloDaSlug } from './carrello.mjs';
import { inviaCommissione } from './commissione-client.mjs';
import {
  INDIRIZZI,
  NOME_LUCCHETTO,
  PRIMA_PROVA_TIMEOUT_MS,
  RIPRESE_MS,
  aggiornaQuadro,
  creaArchivio,
  diVisitaPrecedente,
  inviaJson,
  inviaOra,
  inviaScadute,
  nonPiuInVendita,
  nuovoRecord,
  prossimaRipresa,
  prossimaScadenza,
  siOffre,
  tokenPerRecord,
  tokenSicuro,
  visitaCorrente,
} from './posta-in-uscita.mjs';
import { browserStorage } from './quadri-preferenze.mjs';
import { quadroAspetta, quadroDaRiprendere, quadroInviato } from './quadro-salvato.mjs';
import { contaRichiesta } from './visite-client.mjs';

/** Set once the popup was put off, so it is not shown again in this visit. */
const CHIAVE_DOPO = 'casa-di-marina.posta-dopo';
const AVVISO_MS = 15_000;
/** On `document`, for each kept request that arrived or was refused: `detail` is { id, tipo, esito, conferma } (0.6-T8); `conferma`: it waits for the button in its email (D445). */
export const EVENTO_POSTA = 'casa-di-marina:posta';
// Never again sooner than this, even if a record could not be rewritten.
const ATTESA_MINIMA_MS = 30_000;

const quadro = { quadroInviato, quadroDaRiprendere, quadroAspetta };
const archivio = creaArchivio();
const inLinea = () => navigator.onLine !== false;

let visitaPagina = null;
const visita = () => (visitaPagina ??= visitaCorrente(() => window.sessionStorage));

let testi = null;

/** A `posta.*` string of docs/copy-it.md, or '' on a page without the outbox. */
export function testoPosta(chiave) {
  if (!testi) {
    try {
      testi = JSON.parse(document.querySelector('[data-posta-testi]')?.getAttribute('data-posta-testi') || 'null');
    } catch {
      testi = null;
    }
  }
  return testi?.[chiave] ?? '';
}

/**
 * One attempt at a kept request, with the session of this moment when the request is that account's (0.6-T9).
 * A purchase request or a commission made signed in goes only with its account (0.9.1-T11, D405): signed out, it
 * waits (`accesso`); signed in but with no token to be had, the connection is what is missing (`riprova`). One made
 * signed out goes as it is, and its email follows (0.9.2-T3, D445); `accesso` when that email has an account.
 */
async function invia(record, opzioni = {}) {
  if (record.tipo === 'messaggio') return inviaJson(INDIRIZZI.messaggio, record.dati, { token: async () => tokenPerRecord(record, await sessioneAccesso()), ...opzioni });
  const pronto = await tokenSicuro(async () => tokenPerRecord(record, await sessioneAccesso()));
  if (!pronto && record.utente) return record.utente === utenteSalvato() ? { esito: 'riprova', status: 'rete' } : { esito: 'accesso' };
  const token = async () => pronto;
  if (record.tipo === 'richiesta') {
    const risultato = await inviaJson(INDIRIZZI.richiesta, { ...record.dati, differita: true }, { token, ...opzioni });
    return risultato.status === 409 && ['accesso', 'chiuso'].includes(risultato.body?.error) ? { ...risultato, esito: 'accesso' } : risultato;
  }
  const { stato, conferma } = await inviaCommissione({ ...record.dati, differita: true, foto: record.foto, anteprima: record.anteprima ?? null }, { token });
  return { esito: stato === 'dati' ? 'rifiutata' : stato, body: { conferma } };
}

let inFila = Promise.resolve();

/** Runs `lavoro` after the ones before it, holding the cross-tab lock where there is one. */
function unoAllaVolta(lavoro) {
  const esegui = () => (navigator.locks?.request ? navigator.locks.request(NOME_LUCCHETTO, lavoro) : lavoro());
  const turno = inFila.then(esegui);
  inFila = turno.catch(() => {});
  return turno;
}

// ---- The line that says what happened -----------------------------------------

let timerAvviso = 0;

function avvisa(righe) {
  const avviso = document.querySelector('[data-posta-avviso]');
  if (!avviso || righe.length === 0) return;
  avviso.replaceChildren(
    ...righe.map((testo) => {
      const riga = document.createElement('span');
      riga.textContent = testo;
      return riga;
    }),
  );
  // Above an open dialog too (on a phone the contact popup covers the page): the top layer, last in.
  const sopra = typeof avviso.showPopover === 'function';
  if (sopra) {
    avviso.popover = 'manual';
    if (avviso.matches(':popover-open')) avviso.hidePopover();
    avviso.showPopover();
  }
  clearTimeout(timerAvviso);
  timerAvviso = setTimeout(() => {
    if (sopra) {
      avviso.hidePopover();
      avviso.popover = null;
    }
    avviso.replaceChildren();
  }, AVVISO_MS);
}

function testoRifiuto({ record, status, body }) {
  const slugs = record.tipo === 'richiesta' ? nonPiuInVendita({ status, body }) : [];
  if (slugs.length === 0) return testoPosta('posta.rifiutata');
  const titoli = slugs.map((slug) => record.titoli?.[slug] ?? titoloDaSlug(slug));
  return componi(testoPosta('posta.rifiutata.non_disponibili'), { titoli: titoli.join(', ') });
}

/** What follows a round of attempts: the saved painting, the line, the open popup. */
async function concludi(eventi) {
  const righe = new Set();
  for (const evento of eventi) {
    await aggiornaQuadro(evento.record, evento.body?.conferma === true ? 'conferma' : evento.esito, quadro);
    if (evento.esito === 'ok') {
      const conferma = evento.body?.conferma === true;
      righe.add(testoPosta(conferma ? 'posta.conferma' : 'posta.inviata'));
      if (!conferma && evento.body?.aggiornata !== true) contaRichiesta();
    }
    else if (evento.esito === 'rifiutata') righe.add(testoRifiuto(evento));
    else if (evento.esito === 'accesso') righe.add(testoPosta('posta.accesso'));
    // The form that said "kept" can now say what happened.
    if (evento.esito === 'ok' || evento.esito === 'rifiutata') {
      const { id, tipo } = evento.record;
      const conferma = evento.body?.conferma === true;
      if (tipo !== 'messaggio' && evento.esito === 'ok' && !conferma) segnaAccount(browserStorage()); // sent from one (D405)
      document.dispatchEvent(new CustomEvent(EVENTO_POSTA, { detail: { id, tipo, esito: evento.esito, conferma } }));
    }
  }
  avvisa([...righe].filter(Boolean));
  if (eventi.length > 0) await popup?.ridisegna();
}

// ---- Sending by itself ----------------------------------------------------------

let timer = 0;

async function pianifica() {
  const quando = prossimaScadenza(await archivio.tutti(), visita());
  clearTimeout(timer);
  if (quando !== null) timer = setTimeout(() => giro('scadenza'), Math.max(ATTESA_MINIMA_MS, quando - Date.now()));
}

let timerRipresa = 0;

function riprovaTra(ms, ripresa) {
  clearTimeout(timerRipresa);
  timerRipresa = setTimeout(() => giro('ripresa', ripresa), ms);
}

/** @param {'online' | 'ripresa' | 'avvio' | 'scadenza' | 'accesso'} motivo */
async function giro(motivo, ripresa = 0) {
  // Offline nothing is tried: the `online` event starts the next round.
  if (!inLinea()) return;
  let attesa = null;
  const prima = motivo !== 'scadenza' && ripresa === 0;
  await unoAllaVolta(async () => {
    const eventi = await inviaScadute({ archivio, invia: (r) => invia(r, prima ? { timeoutMs: PRIMA_PROVA_TIMEOUT_MS } : {}), visita: visita(), motivo, inLinea });
    attesa = motivo === 'scadenza' ? null : prossimaRipresa(eventi, ripresa);
    await concludi(eventi);
  }).catch(() => {});
  await pianifica();
  // The connection is announced before it works: a few quick tries before the long waits.
  if (attesa !== null) riprovaTra(attesa, ripresa + 1);
}

/**
 * Keeps a request that did not get there. Resolves to false when the browser
 * cannot keep it (then the form says what it said before 0.6-T7). `lega` writes
 * what belongs to the record (the saved painting) before anything may send it.
 * @param {{ id: string, tipo: 'messaggio' | 'richiesta' | 'commissione', esito: 'riprova' | 'limite', dati: object, foto?: Blob, anteprima?: Blob | null, titoli?: Record<string, string> }} campi
 * @param {{ lega?: () => Promise<unknown> }} [opzioni]
 */
export async function accoda(campi, { lega } = {}) {
  const record = nuovoRecord({ ...campi, visita: visita(), utente: utenteSalvato() }, Date.now());
  if (!(await archivio.aggiungi(lega ? { ...record, sospesa: true } : record))) return false;
  if (lega) {
    try {
      await lega();
    } catch {
      /* the request is kept either way */
    }
    await archivio.aggiorna(record);
  }
  await pianifica();
  // The browser believes it is online, so no `online` event may follow (airplane mode just off, a weak line).
  if (campi.esito === 'riprova' && inLinea()) riprovaTra(RIPRESE_MS.errore[0], 1);
  return true;
}

// ---- The popup about an earlier visit ---------------------------------------------

let popup = null;

function dopoInQuestaVisita() {
  try {
    return window.sessionStorage.getItem(CHIAVE_DOPO) === '1';
  } catch {
    return false;
  }
}

function rimanda() {
  try {
    window.sessionStorage.setItem(CHIAVE_DOPO, '1');
  } catch {
    /* without storage it is offered again at the next page */
  }
}

function creaPopup(dialog) {
  const elenco = dialog.querySelector('[data-posta-elenco]');
  const stato = dialog.querySelector('[data-posta-stato]');
  const titolo = dialog.querySelector('[data-posta-titolo]');
  const pulsanteInvia = dialog.querySelector('[data-posta-invia]');
  let ids = [];
  let inCorso = false;
  let tornaA = null;

  function riga(record, n) {
    const li = document.createElement('li');
    li.className = 'posta-dialog__riga';
    const testo = document.createElement('span');
    testo.id = `posta-riga-${n}`;
    testo.textContent = componi(testoPosta('posta.dialogo.riga'), { tipo: testoPosta(`posta.tipo.${record.tipo}`), data: dataItaliana(record.creataIl) });
    const elimina = document.createElement('button');
    elimina.type = 'button';
    elimina.className = 'posta-dialog__elimina';
    elimina.dataset.postaElimina = record.id;
    elimina.setAttribute('aria-describedby', testo.id);
    elimina.textContent = testoPosta('posta.dialogo.elimina');
    elimina.disabled = inCorso;
    li.append(testo, elimina);
    return li;
  }

  /** The listed records still kept; with none left the popup closes. */
  async function ridisegna() {
    if (!dialog.open) return;
    const rimasti = (await archivio.tutti()).filter((r) => ids.includes(r.id));
    if (rimasti.length === 0) {
      dialog.close();
      return;
    }
    elenco.replaceChildren(...rimasti.map(riga));
  }

  function occupato(si) {
    inCorso = si;
    for (const b of dialog.querySelectorAll('button')) b.disabled = si;
  }

  async function inviaTutto() {
    if (inCorso) return;
    occupato(true);
    stato.textContent = testoPosta('posta.dialogo.invio');
    let eventi = [];
    try {
      await unoAllaVolta(async () => {
        eventi = await inviaOra({ archivio, ids, invia, visita: visita(), inLinea });
      });
    } catch {
      eventi = [];
    }
    occupato(false);
    const rimasto = eventi.find((e) => ['riprova', 'limite', 'accesso'].includes(e.esito));
    stato.textContent = !rimasto ? '' : rimasto.esito === 'accesso' ? testoPosta('posta.accesso') : testoPosta(rimasto.esito === 'limite' ? `posta.coda.${rimasto.record.tipo === 'messaggio' ? 'messaggio' : 'richiesta'}_limite` : 'posta.dialogo.offline');
    await concludi(eventi);
    await ridisegna();
    // The disabled buttons dropped the focus.
    if (dialog.open) pulsanteInvia.focus();
    await pianifica();
  }

  async function elimina(id) {
    const posizione = [...elenco.querySelectorAll('[data-posta-elimina]')].findIndex((b) => b.dataset.postaElimina === id);
    const record = await archivio.leggi(id);
    await archivio.togli(id);
    if (record) await aggiornaQuadro(record, 'eliminata', quadro);
    await ridisegna();
    if (!dialog.open) return;
    const restanti = elenco.querySelectorAll('[data-posta-elimina]');
    (restanti[Math.min(posizione, restanti.length - 1)] ?? titolo).focus();
  }

  dialog.addEventListener('click', (event) => {
    const bersaglio = event.target instanceof Element ? event.target.closest('button') : null;
    if (!bersaglio) return;
    if (bersaglio.dataset.postaElimina) elimina(bersaglio.dataset.postaElimina);
    else if (bersaglio.hasAttribute('data-posta-invia')) inviaTutto();
    else if (bersaglio.hasAttribute('data-posta-dopo')) dialog.close();
  });

  // "Più tardi", Escape, or nothing left: not again in this visit.
  dialog.addEventListener('close', () => {
    rimanda();
    if (tornaA instanceof HTMLElement && tornaA.isConnected) tornaA.focus();
  });

  /** Opens when an earlier visit left something, once no other dialog is open. */
  async function offri() {
    // The "Dimmi il tuo quadro" page is the journey: it waits for the next page.
    if (dopoInQuestaVisita() || document.querySelector('[data-studio]')) return;
    const vecchie = (await archivio.tutti()).filter((r) => diVisitaPrecedente(r, visita()) && siOffre(r, utenteSalvato()));
    if (vecchie.length === 0) return;
    if (document.querySelector('dialog[open]')) {
      setTimeout(offri, PROMEMORIA_RIPROVA_MS);
      return;
    }
    ids = vecchie.map((r) => r.id);
    elenco.replaceChildren(...vecchie.map(riga));
    stato.textContent = '';
    tornaA = document.activeElement;
    dialog.showModal();
    titolo.focus();
  }

  return { offri, ridisegna };
}

export function initPosta() {
  visita();
  const dialog = document.querySelector('[data-posta-dialog]');
  if (dialog instanceof HTMLDialogElement) popup = creaPopup(dialog);
  window.addEventListener('online', () => giro('online'));
  // What waited for its account (0.9.1-T11); the event tells of a sign-out too.
  window.addEventListener('casa-di-marina:accesso', () => utenteNoto() && giro('accesso'));
  // Back on the page (a phone may have slept through the `online` event).
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) giro('ripresa');
  });
  if (inLinea()) giro('avvio');
  popup?.offri();
}
