// The three discounts in the browser (0.9-T4, D354, ADR-018), only while signed in: the
// bar in the header, the message when one is unlocked, and the profile's list.
//
// The Worker decides; this file asks when there may be something new: after a sign-in,
// once a painting or a page just seen has been saved, after a sign-up to the
// newsletter, and every ten minutes at most otherwise.
//
// Every answer goes through one event on `document`, `sconti:letti`, with
// { origine, utente, dati }: the cart sends its own (origine 'carrello') and reads these.
import { CHIAVE_DA_SALVARE, leggi, scrivi } from './account-dispositivo.mjs';
import { componi } from './account.mjs';
import { EVENTO_PREFERENZE, browserStorage, readPreferenze } from './quadri-preferenze.mjs';
import { VALIDA_MS, barra, daRichiedere, rispostaValida } from './sconti-barra.mjs';
import { accese, fraseManca, sbloccato, scontiChiusi } from './sconti.mjs';
import { accendi, chiudiSpente } from './stelle.mjs';

export const EVENTO_SCONTI = 'sconti:letti';
/** On `window`: someone signed up here, from the popup, the page or the profile. */
export const EVENTO_NEWSLETTER = 'casa-di-marina:newsletter';
/** The last answer, with whose it is: the bar is there at once on the next page. */
const CHIAVE_SCONTI = 'casa-di-marina.sconti';
/** This browser already signed up once: the form no longer promises a first email. */
const CHIAVE_NEWSLETTER = 'casa-di-marina.newsletter';
/** Who used this browser has bought: nothing is left to unlock (D402), and signed out nothing promises it either. */
const CHIAVE_CHIUSI = 'casa-di-marina.sconti-chiusi';
/** Paintings walked past one after the other are one question. */
const RITARDO_MS = 1500;
const ATTESA_SALVATO_MS = 10_000;

// `liste`: how long the browser's lists were when `dati` was asked for; `chieste`: the same, for the question on its way.
let conto = null; // { utente, chiama, dati, liste, chieste, inCorso }
let timer = 0;

function tenuti(utente) {
  try {
    const t = JSON.parse(leggi(browserStorage(), CHIAVE_SCONTI) ?? 'null');
    return t && t.utente === utente && rispostaValida(t.dati) ? t : null;
  } catch {
    return null;
  }
}

const contaListe = () => {
  const { visti, diario } = readPreferenze(browserStorage());
  return { visti: visti.length, diario: diario.length };
};

export const chiusiQui = () => leggi(browserStorage(), CHIAVE_CHIUSI) === '1';

/** True when a first sign-up may still earn the 5% here, as far as this browser knows. */
export function primaNewsletter() {
  if (leggi(browserStorage(), CHIAVE_NEWSLETTER) === '1' || (!conto && chiusiQui())) return false;
  return !conto?.dati || conto.dati.sconti.find((s) => s.tipo === 'newsletter').stato === 'bloccato';
}

/** After a sign-up here. */
export function iscrittaNewsletter() {
  scrivi(browserStorage(), CHIAVE_NEWSLETTER, '1');
  window.dispatchEvent(new CustomEvent(EVENTO_NEWSLETTER));
}

/** Asks the Worker and tells the page; the answer, or null. One question at a time. */
export function chiediSconti(origine) {
  const mio = conto;
  if (!mio) return Promise.resolve(null);
  mio.chieste ??= contaListe();
  mio.inCorso ??= mio
    .chiama('sconti')
    .then((dati) => {
      if (conto !== mio || !rispostaValida(dati)) return null;
      document.dispatchEvent(new CustomEvent(EVENTO_SCONTI, { detail: { origine, utente: mio.utente, dati } }));
      return dati;
    })
    .catch(() => null)
    .finally(() => {
      mio.inCorso = null;
      mio.chieste = null;
    });
  return mio.inCorso;
}

/** Waits until the sync has saved what was just seen; false when it could not. */
async function salvato() {
  for (let attesa = 0; attesa < ATTESA_SALVATO_MS; attesa += 500) {
    if (leggi(browserStorage(), CHIAVE_DA_SALVARE) !== '1') return true;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  return false;
}

/**
 * The account's lists are in step with this browser's: called by account-client.mjs
 * after every start of the sync.
 * @param {{ utente: string, modo: 'unisci' | 'rispecchia' | null, chiama: (path: string) => Promise<any> }} opzioni `modo` null: the sync did not work
 */
export function scontiDopoSync({ utente, modo, chiama }) {
  const t = tenuti(utente);
  if (conto?.utente !== utente) conto = { utente, chiama, dati: t?.dati ?? null, liste: t?.liste ?? contaListe(), chieste: null, inCorso: null };
  disegnaBarra();
  if (modo && (modo === 'unisci' || !t || !(Date.now() - t.quando < VALIDA_MS))) chiediSconti('sito');
  // Seen while the sync was starting, or just before leaving the last page.
  else richiediSeCresciute();
}

/** Asks again, once what is new is saved, when a list that may unlock something has grown. */
function richiediSeCresciute() {
  if (!conto?.dati || !daRichiedere(conto.dati, conto.liste, contaListe())) return;
  clearTimeout(timer);
  timer = setTimeout(async () => {
    if (await salvato()) chiediSconti('sito');
  }, RITARDO_MS);
}

/** Signed out: nothing of the account stays on the page or in the browser. */
export function scontiFine() {
  conto = null;
  clearTimeout(timer);
  scrivi(browserStorage(), CHIAVE_SCONTI, null);
  disegnaBarra();
  chiudiNuovo();
}

// ---- The bar and the message ----

const riquadro = () => document.querySelector('[data-sconti-barra]');
const testi = () => JSON.parse(riquadro().dataset.testi);

function disegnaBarra() {
  const root = riquadro();
  if (!root) return;
  const b = conto?.dati ? barra(conto.dati) : null;
  const cEra = !root.hidden;
  root.hidden = !b || b.finito;
  if (root.hidden) return;
  // Only what is unlocked while the bar is there glows, not what it opens with.
  accendi(root, b.accese, cEra ? undefined : b.accese);
  root.querySelector('[data-sconti-percento]').textContent = `${b.percento}%`;
  chiudiSpente(root, b.chiusi);
  root.setAttribute('aria-label', componi(testi()[b.chiusi ? 'sconti.barra.etichetta_chiusi' : 'sconti.barra.etichetta'], { accese: b.accese, percento: b.percento, massimo: b.massimo }));
}

const nuovo = () => document.querySelector('[data-sconti-nuovo]');

function chiudiNuovo() {
  const el = nuovo();
  if (!el || el.hidden) return;
  el.hidePopover?.();
  el.hidden = true;
}

/**
 * The message with the stars: the ones of `tipi` glow.
 * @param {string[]} tipi what to tell about
 * @param {string[]} fatti every kind unlocked, `tipi` included
 * @param {{ gia?: string[], negati?: string[], chiusi?: boolean, ospite?: boolean }} [opzioni] `gia`: which of
 *   `tipi` the account had before, told only to who has just asked for them; `negati`: which it
 *   cannot have any more (D402); `chiusi`: nothing else can be unlocked; `ospite`: nobody is signed in
 */
export function festeggia(tipi, fatti, { gia = [], negati = [], chiusi = false, ospite = false } = {}) {
  const el = nuovo();
  if (!el || tipi.length === 0) return;
  // Over an open popup it could be read but not pressed: it waits.
  const aperto = document.querySelector('dialog[open]');
  if (aperto) {
    aperto.addEventListener('close', () => (ospite || conto) && festeggia(tipi, fatti, { gia, negati, chiusi, ospite }), { once: true });
    return;
  }
  const tx = testi();
  el.hidden = false;
  el.showPopover?.();
  el.querySelector('[data-sconti-nuovo-testo]').replaceChildren(
    ...[...new Set(tipi.map((tipo) => (negati.includes(tipo) ? 'sconti.ospite.chiuso' : gia.includes(tipo) ? 'sconti.ospite.gia' : `sconti.nuovo.${tipo}`)))].map((chiave) => {
      const p = document.createElement('p');
      p.textContent = tx[chiave];
      return p;
    }),
  );
  // Only a no: nothing to count and nothing to use.
  const soloNo = tipi.every((tipo) => negati.includes(tipo));
  el.querySelector('[data-sconti-nuovo-conto]').textContent = soloNo ? '' : componi(tx[chiusi ? 'sconti.conto_chiusi' : 'sconti.conto'], { accese: fatti.length });
  el.querySelector('[data-sconti-nuovo-manca]').textContent = negati.length > 0 ? '' : fraseManca(fatti, (chiave) => tx[chiave], chiusi);
  el.querySelector('[data-sconti-nuovo-come]').textContent = soloNo ? '' : tx[ospite ? 'sconti.nuovo.ospite' : 'sconti.nuovo.come'];
  el.querySelector('[data-sconti-nuovo-vedi]').textContent = tx[ospite ? 'sconti.nuovo.accedi' : 'sconti.nuovo.vedi'];
  accendi(el, fatti.length, fatti.length - (tipi.length - gia.length - negati.length));
  chiudiSpente(el, chiusi);
}

/** What a guest has just asked for by signing in, until an answer has it (sconti-ospite-client.mjs). */
let chiesti = [];

/** The next answers tell about these discounts also when the account already had them. @param {string[] | null} tipi */
export function raccontaSconti(tipi) {
  chiesti = tipi ?? [];
}

export function initSconti() {
  document.addEventListener(EVENTO_SCONTI, ({ detail }) => {
    if (!conto || detail?.utente !== conto.utente || !rispostaValida(detail.dati)) return;
    conto.dati = detail.dati;
    conto.liste = conto.chieste ?? conto.liste;
    scrivi(browserStorage(), CHIAVE_SCONTI, JSON.stringify({ utente: conto.utente, quando: Date.now(), liste: conto.liste, dati: detail.dati }));
    const chiusi = scontiChiusi(detail.dati.sconti);
    scrivi(browserStorage(), CHIAVE_CHIUSI, chiusi ? '1' : null);
    disegnaBarra();
    const nuovi = detail.dati.nuovi ?? [];
    // Before the sync is over the account does not have them yet: they stay asked for.
    const avuti = detail.dati.sconti.filter((s) => sbloccato(s) && chiesti.includes(s.tipo)).map((s) => s.tipo);
    const negati = detail.dati.sconti.filter((s) => s.stato === 'chiuso' && chiesti.includes(s.tipo)).map((s) => s.tipo);
    chiesti = chiesti.filter((tipo) => !avuti.includes(tipo) && !negati.includes(tipo));
    const gia = avuti.filter((tipo) => !nuovi.includes(tipo));
    const fatti = detail.dati.sconti.filter(sbloccato).map((s) => s.tipo);
    festeggia([...nuovi, ...gia, ...negati], fatti, { gia, negati, chiusi });
  });

  window.addEventListener(EVENTO_PREFERENZE, (event) => {
    if (event.detail?.origine === 'locale') richiediSeCresciute();
  });

  window.addEventListener(EVENTO_NEWSLETTER, () => {
    const newsletter = conto?.dati?.sconti.find((s) => s.tipo === 'newsletter');
    if (conto && (!newsletter || newsletter.stato === 'bloccato')) chiediSconti('newsletter');
  });

  nuovo()?.addEventListener('click', (event) => {
    if (event.target.closest('[data-sconti-nuovo-chiudi], a')) chiudiNuovo();
  });
}

// ---- The profile ----

/** The list of the profile. `tx`: a text of AccediDialog.astro by key. */
export function creaScontiProfilo({ root, tx }) {
  const elenco = root.querySelector('[data-sconti-profilo]');
  const errore = root.querySelector('[data-sconti-errore]');

  function disegna({ sconti, quadri, diario }) {
    const contati = { quadri, diario };
    const quante = accese(sconti);
    accendi(root.querySelector('[data-sconti-sezione]'), quante, quante);
    const chiusi = scontiChiusi(sconti);
    chiudiSpente(root.querySelector('[data-sconti-sezione]'), chiusi);
    root.querySelector('[data-sconti-conto]').textContent = chiusi && quante === 0 ? '' : componi(tx(chiusi ? 'sconti.conto_chiusi' : 'sconti.conto'), { accese: quante });
    root.querySelector('[data-sconti-regole]').textContent = tx(chiusi ? 'sconti.regole_chiusi' : 'sconti.regole');
    for (const s of sconti) {
      const voce = elenco.querySelector(`[data-sconto="${s.tipo}"]`);
      if (!voce) continue;
      const c = contati[s.tipo];
      voce.dataset.stato = s.stato;
      voce.querySelector('[data-sconto-stato]').textContent = s.stato === 'bloccato' && c ? componi(tx(`sconti.${s.tipo}.progresso`), c) : componi(tx(`sconti.stato.${s.stato}`), { quadro: s.quadro ?? '' });
      voce.querySelector('[data-sconto-vai]').hidden = s.stato !== 'bloccato';
    }
    elenco.hidden = false;
    errore.hidden = true;
  }

  document.addEventListener(EVENTO_SCONTI, ({ detail }) => {
    if (conto && detail?.utente === conto.utente && rispostaValida(detail.dati)) disegna(detail.dati);
  });
  // The newsletter's choice is a little below, in the same profile.
  elenco.querySelector('button[data-sconto-vai]')?.addEventListener('click', () => {
    const casella = root.querySelector('[data-scelta="lettera"]');
    casella?.closest('label')?.scrollIntoView({ block: 'center' });
    casella?.focus();
  });

  return {
    async carica() {
      if (await chiediSconti('profilo')) return;
      elenco.hidden = true;
      errore.hidden = false;
    },
    svuota() {
      elenco.hidden = true;
      errore.hidden = true;
    },
  };
}
