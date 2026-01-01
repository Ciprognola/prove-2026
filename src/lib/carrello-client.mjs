// The cart button and drawer on "I miei quadri in vendita" (0.4-T4, D89–D91):
// shows what is in the cart, lets the visitor take paintings out, and sends
// the purchase request to `/api/richiesta`. The wall's toggles and the drawer
// share one preferences store (the page passes it in); they tell each other
// about changes with a `carrello:cambiato` event on `document`. Markup and
// every visitor-facing string come from CarrelloDrawer.astro (docs/copy-it.md);
// nothing Italian is written here. Titles and prices are shown with
// `textContent`, never as HTML.
//
// 0.6-T6: signed in, the request carries the access token (D210); sent signed
// out, the thank-you text gets the invitation to sign in. When the account
// sync rewrites the lists, the cart and the wall's toggles redraw.
//
// 0.6-T7 (D211): a request that cannot reach the site is kept in the outbox,
// with its own copy of the paintings, and sent later; the cart empties as on a
// sent one. Deleting it from the outbox does not refill the cart.
//
// 0.7-T3: a painting reserved or sold meanwhile leaves the cart
// (disponibilita-client.mjs). The id of the last request goes with the next, so one
// Marina has not opened yet is updated (D251).
//
// 0.7-T14: no offer and no question per painting (D300).
//
// 0.9.2-T3 (D445, D446): one form for everyone. Signed out it asks name, email and
// country, the address only if they want; the offer then waits for the button in their
// email, and the drawer says so (controlla-email-client.mjs). The paintings leave the
// cart only once it has left. With an email that has an account they sign in over the
// drawer, and the same offer leaves by itself.
//
// 0.9-T3 (D360): signed in, the account's free discounts are shown on the most
// expensive painting. What the drawer shows is an estimate; the Worker decides, and
// its answer says what was taken off. The buyer can keep them for later.
import { formatPrezzo } from './quadro-dettagli.mjs';
import { dividiMancanti, etichettaPulsante, righeCarrello, titoloDaSlug, totaleCarrello } from './carrello.mjs';
import { componi } from './account.mjs';
import { attesaMinima } from './contact-spam-checks.mjs';
import { creaControlla } from './controlla-email-client.mjs';
import { elencoPaesi, indirizzoIniziato, righeIndirizzo, spedisceIn } from './indirizzo.mjs';
import { validateRichiesta } from './richiesta-validation.mjs';
import { segnaAccount } from './account-dispositivo.mjs';
import { EVENTO_NOME, chiediAccesso, mostraInvito, ricordaNome, rinnovaSessione, tokenAccesso, utenteNoto, utenteSalvato } from './account-client.mjs';
import { EVENTO_DISPONIBILITA, aggiornaDisponibilita, segnaDisponibilita, statoQuadro } from './disponibilita-client.mjs';
import { inviaJson, nonPiuInVendita, nuovoId } from './posta-in-uscita.mjs';
import { EVENTO_POSTA, accoda, testoPosta } from './posta-in-uscita-client.mjs';
import { campagnaDellaVisita, contaRichiesta } from './visite-client.mjs';
import { EVENTO_PREFERENZE, browserStorage } from './quadri-preferenze.mjs';
import { creaRichiestaLocale } from './richiesta-locale.mjs';
import { leggiRitorno, togliRitorno } from './ritorno.mjs';
import { percentoLibero, scontoPrevisto } from './sconti.mjs';

export const EVENTO_CARRELLO = 'carrello:cambiato';
/**
 * Someone read GET /api/account/sconti: { origine, utente, dati }, on `document`. That
 * call also unlocks, and only its own answer says what (`nuovi`), so it is shared.
 */
export const EVENTO_SCONTI = 'sconti:letti';

/** The page and the part of the address that open the drawer, for who comes back from another tab. */
const RITORNO = '/in-vendita#carrello';

const capitalize = (code) => code.charAt(0).toUpperCase() + code.slice(1);

/** Tells the wall (and the drawer) that the cart changed. */
export function annunciaCarrello(origine) {
  document.dispatchEvent(new CustomEvent(EVENTO_CARRELLO, { detail: { origine } }));
}

/**
 * @param {{ state: { carrello: string[] }, rimuoviDalCarrello(slug: string): boolean, svuotaCarrello(): boolean }} prefs
 */
export function initCarrello(prefs, root = document) {
  const button = root.querySelector('[data-carrello-apri]');
  const dialog = root.querySelector('[data-carrello-dialog]');
  const catalogoEl = root.querySelector('[data-carrello-catalogo]');
  if (!(button instanceof HTMLElement) || !(dialog instanceof HTMLDialogElement) || !catalogoEl) return null;

  /** @type {{ slug: string, numero: number, titolo: string, meta: string, prezzo: string | null, prezzo_eur: number | null, thumb: string }[]} */
  let pubblicati;
  try {
    pubblicati = JSON.parse(catalogoEl.textContent || '[]');
  } catch {
    return null;
  }
  /** What can be requested now: the published paintings that nobody holds. */
  const catalogo = () => pubblicati.filter((p) => !statoQuadro(p.slug));
  const titoloDi = (slug) => pubblicati.find((p) => p.slug === slug)?.titolo ?? titoloDaSlug(slug);

  const q = (selector) => dialog.querySelector(selector);
  const list = q('[data-carrello-lista]');
  const corpo = q('[data-carrello-corpo]');
  const vuotoEl = q('[data-carrello-vuoto]');
  const successoEl = q('[data-carrello-successo]');
  const avvisoEl = q('[data-carrello-avviso]');
  const totaleEl = q('[data-carrello-totale]');
  const form = q('[data-carrello-form]');
  const submit = q('[data-carrello-invia]');
  const startedAt = q('[data-carrello-started-at]');
  const controllaEl = q('[data-carrello-controlla]');
  const countEl = button.querySelector('[data-carrello-conta]');
  if (!list || !corpo || !vuotoEl || !successoEl || !avvisoEl || !totaleEl || !(form instanceof HTMLFormElement) || !submit) return null;

  const texts = {
    rimuovi: dialog.dataset.testoRimuovi,
    suRichiesta: dialog.dataset.testoSuRichiesta,
    totale: dialog.dataset.testoTotale,
    prezzo: dialog.dataset.testoPrezzo,
    nonDisponibili: dialog.dataset.testoNonDisponibili,
    riservati: dialog.dataset.testoRiservati,
    aggiornata: dialog.dataset.testoAggiornata,
    numero: dialog.dataset.testoNumero,
    noto: dialog.dataset.testoNoto,
    errore: dialog.dataset.testoErrore,
    limite: dialog.dataset.testoLimite,
    coda: dialog.dataset.testoCoda,
    codaLimite: dialog.dataset.testoCodaLimite,
    sconto: dialog.dataset.testoSconto,
    scontoPrezzo: dialog.dataset.testoScontoPrezzo,
    scontoUno: dialog.dataset.testoScontoUno,
    scontoPiu: dialog.dataset.testoScontoPiu,
    scontoImpegnato: dialog.dataset.testoScontoImpegnato,
    scontoFatto: dialog.dataset.testoScontoFatto,
    scontoNo: dialog.dataset.testoScontoNo,
    grazie: successoEl.textContent,
  };

  let sending = false;
  let showingSuccess = false;
  let attesa = null; // the offer whose email the drawer is showing: { id, email, quadri, ferma } (D445)
  let inCoda = null; // the kept request the drawer is talking about (0.6-T8)
  let returnFocusTo = null;

  const locale = creaRichiestaLocale({ utente: utenteSalvato });

  const righe = () => righeCarrello(prefs.state.carrello, catalogo()).righe;

  // ---- The account's discounts (0.9-T3) ----
  let sconti = null; // { utente, lista }: whose they are, so another account never sees them
  const usa = q('[data-carrello-sconto-usa]');
  const scontiMiei = () => (sconti && utenteNoto() && sconti.utente === utenteSalvato() ? sconti.lista : []);
  /** What the request would get now, or null. */
  const previsto = () => (usa.checked ? scontoPrevisto(righe(), scontiMiei()) : null);

  /** Asks for them; what is on screen stays when it cannot. */
  async function caricaSconti() {
    const utente = utenteNoto() ? utenteSalvato() : null;
    const token = utente ? await tokenAccesso() : null;
    if (!token) return;
    try {
      const res = await fetch('/api/account/sconti', { headers: { Authorization: `Bearer ${token}` }, cache: 'no-store' });
      const dati = res.ok ? await res.json() : null;
      // The answer is of the account that asked, even if someone else signed in meanwhile.
      if (Array.isArray(dati?.sconti)) document.dispatchEvent(new CustomEvent(EVENTO_SCONTI, { detail: { origine: 'carrello', utente, dati } }));
    } catch {
      /* the request gets its discounts all the same: the Worker applies them */
    }
  }
  document.addEventListener(EVENTO_SCONTI, (event) => {
    const { utente, dati } = event.detail ?? {};
    if (!utente || !Array.isArray(dati?.sconti)) return;
    sconti = { utente, lista: dati.sconti };
    if (dialog.open && !sending && !showingSuccess) renderPrezzi();
  });

  // ---- The cart button: visible when the cart has paintings (and the zoom is closed) ----
  // The wall tells it about the zoom with a `muro:zoom` event on `document` (0.4-T6).
  let zoomOpen = false;
  function updateButton() {
    const { righe: rows, mancanti } = righeCarrello(prefs.state.carrello, catalogo());
    const n = rows.length;
    // While the drawer is open the button stays, so closing can return focus to it. With only
    // paintings that left sale it stays too: opening the drawer says so and takes them out (0.6-T8).
    button.hidden = zoomOpen || (n === 0 && mancanti.length === 0 && !dialog.open);
    if (countEl) countEl.textContent = String(n);
    button.setAttribute('aria-label', etichettaPulsante(n, { uno: button.dataset.testoUno, molti: button.dataset.testoMolti }));
  }

  document.addEventListener('muro:zoom', (event) => {
    zoomOpen = Boolean(event.detail?.open);
    updateButton();
  });

  // ---- Drawer content ----
  function setAvviso(text, tono = 'errore') {
    avvisoEl.textContent = text;
    avvisoEl.dataset.tono = tono;
  }

  function span(className, text) {
    const el = document.createElement('span');
    el.className = className;
    el.textContent = text;
    return el;
  }

  function renderRow(quadro) {
    const li = document.createElement('li');
    li.className = 'carrello__riga';
    li.dataset.slug = quadro.slug;

    const img = new Image(64, 64);
    img.src = quadro.thumb;
    img.alt = '';
    img.decoding = 'async';

    const text = document.createElement('div');
    text.className = 'carrello__riga-testo';
    text.append(span('carrello__riga-titolo', quadro.titolo));
    if (quadro.meta) text.append(span('carrello__riga-meta', quadro.meta));
    text.append(span('carrello__riga-prezzo', ''));

    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'carrello__rimuovi';
    remove.dataset.carrelloRimuovi = quadro.slug;
    remove.setAttribute('aria-label', texts.rimuovi.replace('{titolo}', quadro.titolo));
    remove.textContent = '×';

    li.append(img, text, remove);
    return li;
  }

  /** The prices of the rows, the discount and the total; the rows stay, so the focus does too. */
  function renderPrezzi() {
    const rows = righe();
    const sconto = previsto();
    const euro = (n) => formatPrezzo(n, texts.prezzo);
    for (const riga of list.children) {
      const quadro = rows.find((r) => r.slug === riga.dataset.slug);
      if (!quadro) continue;
      const suo = sconto?.slug === quadro.slug;
      riga.querySelector('.carrello__riga-prezzo').textContent = suo ? componi(texts.scontoPrezzo, { totale: euro(sconto.totale_eur), prezzo: euro(quadro.prezzo_eur) }) : (quadro.prezzo ?? texts.suRichiesta);
    }

    const lista = scontiMiei();
    const libero = percentoLibero(lista);
    const conPrezzo = rows.some((r) => r.prezzo_eur > 0);
    const quanti = lista.filter((s) => s.stato === 'libero').length;
    q('[data-carrello-sconto]').hidden = !conPrezzo || libero === 0;
    q('[data-carrello-sconto-testo]').textContent = componi(quanti === 1 ? texts.scontoUno : texts.scontoPiu, { percento: String(libero) });
    const impegnati = lista.filter((s) => s.stato === 'impegnato');
    const impegnatoEl = q('[data-carrello-sconto-impegnato]');
    impegnatoEl.hidden = !conPrezzo || impegnati.length === 0;
    impegnatoEl.textContent = componi(texts.scontoImpegnato, { percento: String(impegnati.reduce((somma, s) => somma + s.percento, 0)), titoli: [...new Set(impegnati.map((s) => `«${s.quadro}»`))].join(', ') });

    const rigaSconto = q('[data-carrello-sconto-riga]');
    rigaSconto.hidden = !sconto;
    rigaSconto.replaceChildren();
    if (sconto) {
      const titolo = rows.find((r) => r.slug === sconto.slug).titolo;
      rigaSconto.append(span('', componi(texts.sconto, { percento: String(sconto.percento), titolo })), span('carrello__sconto-valore', `−${euro(sconto.sconto_eur)}`));
    }

    const intero = totaleCarrello(rows);
    const total = intero === null || !sconto ? intero : Math.round((intero - sconto.sconto_eur) * 100) / 100;
    totaleEl.hidden = total === null;
    totaleEl.replaceChildren();
    if (total === null) return;
    totaleEl.append(span('carrello__totale-etichetta', texts.totale), span('carrello__totale-valore', formatPrezzo(total, texts.prezzo)));
  }

  /** Takes out of the cart what can no longer be requested, and says why; false when there was nothing. */
  function togliMancanti(slugs = righeCarrello(prefs.state.carrello, catalogo()).mancanti) {
    if (slugs.length === 0) return false;
    for (const slug of slugs) prefs.rimuoviDalCarrello(slug);
    const { riservati, altri } = dividiMancanti(slugs, statoQuadro);
    const riga = (testo, elenco) => (elenco.length > 0 ? testo.replace('{titoli}', elenco.map(titoloDi).join(', ')) : '');
    setAvviso([riga(texts.riservati, riservati), riga(texts.nonDisponibili, altri)].filter(Boolean).join(' '));
    avvisoEl.scrollIntoView({ block: 'center' }); // the visitor may be at the form's end
    annunciaCarrello('drawer');
    return true;
  }

  function render() {
    const rows = righe();
    list.replaceChildren(...rows.map(renderRow));
    renderPrezzi();

    const empty = rows.length === 0;
    successoEl.hidden = !showingSuccess;
    controllaEl.hidden = attesa === null;
    vuotoEl.hidden = showingSuccess || attesa !== null || !empty;
    corpo.hidden = showingSuccess || attesa !== null || empty;
  }

  list.addEventListener('click', (event) => {
    const remove = event.target instanceof Element ? event.target.closest('[data-carrello-rimuovi]') : null;
    if (!remove) return;
    const rows = [...list.children];
    const index = rows.indexOf(remove.closest('li'));
    prefs.rimuoviDalCarrello(remove.dataset.carrelloRimuovi);
    render();
    updateButton();
    annunciaCarrello('drawer');
    // Focus moves to the next row's remove button, else the previous one, else the empty message.
    const remaining = [...list.querySelectorAll('[data-carrello-rimuovi]')];
    (remaining[Math.min(index, remaining.length - 1)] ?? vuotoEl).focus();
  });

  usa.addEventListener('change', renderPrezzi);
  q('[data-carrello-accedi]').addEventListener('click', () => accedi());

  // ---- "Controlla la tua email" (D445) ----
  const testiControlla = JSON.parse(dialog.dataset.testiControlla || '{}');
  /** The offer waits for its email: this takes the form's place, which stays filled in behind it. */
  function mostraControlla({ id, email, quadri }) {
    attesa?.ferma();
    const { nodi, ferma } = creaControlla({
      id,
      email,
      tx: (chiave) => testiControlla[chiave] ?? '',
      classi: { link: 'carrello__link' },
      correggi: () => {
        attesa = null;
        locale.dimenticaAttesa();
        render();
        (corpo.hidden ? vuotoEl : form.elements.email).focus();
      },
      partita: () => {
        attesa = null;
        locale.dimenticaAttesa();
        consegnata(texts.grazie, { inviata: true, quadri });
      },
    });
    attesa = { id, email, quadri, ferma };
    q('[data-carrello-controlla-corpo]').replaceChildren(...nodi);
    render();
  }
  /** What still waits from before, unless the cart has changed since: then there is a new offer to make. */
  function riprendiAttesa() {
    const a = locale.attesa();
    const nelCarrello = righe().map((r) => r.slug);
    if (attesa || !a || utenteNoto() || nelCarrello.length === 0 || nelCarrello.some((slug) => !a.quadri.includes(slug))) return;
    mostraControlla(a);
  }

  // ---- Open and close ----
  function open() {
    // Sold, reserved or removed since the painting went into the cart (D91).
    if (!togliMancanti()) setAvviso('');
    aggiornaDisponibilita(); // a change arrives with its event
    showingSuccess = false;
    clearErrors();
    if (startedAt) startedAt.value = String(Date.now());
    returnFocusTo = document.activeElement;
    aggiornaMittente();
    usa.checked = true;
    caricaSconti();
    riempiPaesi();
    riprendiBozza();
    caricaLuogo();
    riprendiAttesa();
    render();
    dialog.showModal();
  }

  function close() {
    dialog.close();
  }

  // Native <dialog> returns focus only roughly; if the button is gone (the cart
  // was emptied) focus goes to the wall instead of being lost.
  dialog.addEventListener('close', () => {
    attesa?.ferma();
    attesa = null;
    updateButton();
    const target = returnFocusTo instanceof HTMLElement && !returnFocusTo.hidden && returnFocusTo.isConnected ? returnFocusTo : document.querySelector('[data-muro]');
    target?.focus({ preventScroll: true });
  });

  // A click that lands on the <dialog> element itself is a click on the ::backdrop.
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) close();
  });
  // The wall turns a vertical wheel into "next painting"; inside the drawer it must just scroll.
  dialog.addEventListener('wheel', (event) => event.stopPropagation());

  button.addEventListener('click', open);
  q('[data-carrello-chiudi]')?.addEventListener('click', close);

  document.addEventListener(EVENTO_CARRELLO, (event) => {
    updateButton();
    if (dialog.open && event.detail?.origine !== 'drawer') render();
  });
  // The account sync wrote the lists (0.6-T6): the same path as any other change.
  window.addEventListener(EVENTO_PREFERENZE, (event) => {
    if (event.detail?.origine === 'account') annunciaCarrello('account');
  });

  // A painting in the cart was reserved or sold while the page was open, or is free again (0.7-T3).
  document.addEventListener(EVENTO_DISPONIBILITA, () => {
    updateButton();
    if (!dialog.open || showingSuccess || sending) return;
    const conFuoco = dialog.contains(document.activeElement);
    if (!togliMancanti()) return;
    render();
    if (conFuoco && !dialog.contains(document.activeElement)) (corpo.hidden ? vuotoEl : list).focus();
  });

  // 0.6-T8: the kept request arrived while the drawer still says it has not.
  document.addEventListener(EVENTO_POSTA, (event) => {
    if (inCoda === null || event.detail.id !== inCoda || event.detail.esito !== 'ok') return;
    inCoda = null;
    // Signed out, what comes next is in their email (D445): the outbox says it.
    successoEl.textContent = event.detail.conferma ? testoPosta('posta.conferma') : texts.grazie;
    if (!event.detail.conferma) mostraInvito(successoEl, { segui: true });
  });

  // ---- The form ----
  const mittente = q('[data-carrello-mittente]');
  // What is typed survives a reload, or the email opened to look for the password (0.7-T14).
  const campiBozza = () => [...form.elements].filter((el) => el.name && !['website', 'started_at'].includes(el.name));
  const bozza = () => Object.fromEntries(campiBozza().map((el) => [el.name, el.value]));
  for (const evento of ['input', 'change']) form.addEventListener(evento, () => locale.salvaBozza(bozza()));
  function riprendiBozza() {
    const dati = { ...leggiRitorno(utenteNoto()?.email)?.dati, ...locale.bozza() };
    // Something was typed since this page was opened: that is the newest.
    if (campiBozza().some((el) => (el instanceof HTMLSelectElement ? !el.options[el.selectedIndex]?.defaultSelected : el.value !== ''))) return;
    for (const el of campiBozza()) {
      if (typeof dati[el.name] !== 'string') continue;
      el.value = dati[el.name];
      if (el.value) el.closest('details')?.setAttribute('open', '');
    }
    secondoPaese();
  }

  // ---- Where the painting goes (D390, D400) ----
  const { paese } = form.elements;
  const indirizzoEl = q('.carrello__indirizzo');
  const notoEl = q('[data-carrello-noto]');
  const luogoEl = q('[data-carrello-luogo]');
  const altriCampi = ['via', 'cap', 'citta', 'provincia', 'telefono', 'note'].map((nome) => form.elements[nome]);
  /** Abroad there may be no postcode, and no "provincia": they are not asked for as in Italy. */
  function secondoPaese() {
    const italia = paese.value === 'IT';
    form.elements.cap.inputMode = italia ? 'numeric' : 'text';
    for (const campo of [form.elements.cap, form.elements.provincia]) {
      campo.labels[0].textContent = campo.labels[0].dataset[italia ? 'italia' : 'estero'];
      campo.dataset.serve = String(italia);
    }
    segnaServono();
  }
  /** Started, the address is asked for whole (D446); the line about the country alone is for who gives only that. */
  function segnaServono() {
    const iniziato = indirizzoIniziato(Object.fromEntries(altriCampi.map((campo) => [campo.name, campo.value])));
    for (const campo of altriCampi) campo.required = iniziato && campo.dataset.serve === 'true';
    q('[data-carrello-solo-paese]').hidden = iniziato;
  }
  form.addEventListener('input', segnaServono);
  // A field written again is not wrong any more, until the next send.
  form.addEventListener('input', ({ target }) => {
    if (!target.hasAttribute('aria-invalid')) return;
    target.removeAttribute('aria-invalid');
    form.querySelector(`[data-carrello-errore="${target.name}"]`).textContent = '';
  });
  /** An address we know is one line, not eight fields. */
  function mostraNoto(si) {
    notoEl.hidden = !si;
    luogoEl.hidden = si;
    if (si) notoEl.querySelector('span').textContent = componi(texts.noto, { indirizzo: righeIndirizzo({ destinatario: '', ...Object.fromEntries([paese, ...altriCampi].map((c) => [c.name, c.value])) }).filter(Boolean).join(', ') });
  }
  q('[data-carrello-cambia]').addEventListener('click', () => {
    mostraNoto(false);
    indirizzoEl.open = true;
    paese.focus();
  });
  paese.addEventListener('change', secondoPaese);
  /** Every country, once: they weigh too much to be in the page. The one there stays the default. */
  function riempiPaesi() {
    if (paese.options.length > 1) return;
    const scelto = paese.value;
    paese.replaceChildren(...elencoPaesi().map(([codice, nome]) => new Option(nome, codice, codice === scelto)));
    paese.value = scelto;
  }
  function svuotaLuogo() {
    paese.value = 'IT';
    for (const campo of altriCampi) campo.value = '';
    indirizzoEl.open = false;
    mostraNoto(false);
    secondoPaese();
  }
  /** The address of their last request; what is typed meanwhile stays. */
  async function caricaLuogo() {
    const scritto = () => paese.value !== 'IT' || altriCampi.some((campo) => campo.value);
    const utente = utenteNoto() ? utenteSalvato() : null;
    const token = utente && !scritto() ? await tokenAccesso() : null;
    if (!token) return;
    try {
      const res = await fetch('/api/account/luogo', { headers: { Authorization: `Bearer ${token}` }, cache: 'no-store' });
      const luogo = res.ok ? (await res.json()).luogo : null;
      if (!luogo || !spedisceIn(luogo.paese) || utente !== utenteSalvato() || scritto()) return;
      paese.value = luogo.paese;
      // A town alone is not an address: only the country is of use (D446).
      for (const campo of altriCampi) campo.value = luogo.via ? (luogo[campo.name] ?? '') : '';
      secondoPaese();
      mostraNoto(Boolean(luogo.via));
    } catch {
      /* they write it */
    }
  }

  let daAccount = false; // the fields hold the account's name and email

  /** Name and email come from the account and are not asked here (D298, D405); an account without a name is asked for it. */
  function aggiornaMittente() {
    const chi = utenteNoto();
    const { name, email } = form.elements;
    if (daAccount && !chi) {
      name.value = email.value = '';
      svuotaLuogo();
    }
    daAccount = chi !== null;
    if (chi) {
      if (chi.nome) name.value = chi.nome;
      email.value = chi.email;
    }
    q('[data-carrello-campo="nome"]').hidden = Boolean(chi?.nome);
    q('[data-carrello-campo="email"]').hidden = chi !== null;
    q('[data-carrello-entra]').hidden = chi !== null;
    mittente.hidden = !chi?.nome;
    if (chi?.nome) mittente.textContent = componi(mittente.dataset.testo, chi);
  }
  aggiornaMittente();
  window.addEventListener(EVENTO_NOME, aggiornaMittente);
  window.addEventListener('casa-di-marina:accesso', () => {
    aggiornaMittente();
    if (!dialog.open || showingSuccess) return;
    renderPrezzi();
    caricaSconti();
    caricaLuogo();
  });

  function clearErrors() {
    for (const el of form.querySelectorAll('[data-carrello-errore]')) el.textContent = '';
    for (const input of dialog.querySelectorAll('[aria-invalid]')) input.removeAttribute('aria-invalid');
  }

  /** Shows field errors; returns true when something was left to show as a general message. */
  function showErrors(errors) {
    let general = false;
    for (const [field, code] of Object.entries(errors)) {
      if (!code) continue;
      const el = form.querySelector(`[data-carrello-errore="${field}"]`);
      if (!el) {
        general = true;
        continue;
      }
      el.textContent = el.dataset[`msg${capitalize(code)}`] ?? '';
      if (altriCampi.includes(form.elements[field])) indirizzoEl.open = true;
      if (luogoEl.contains(form.elements[field])) mostraNoto(false);
      form.elements[field]?.setAttribute('aria-invalid', 'true');
    }
    dialog.querySelector('[aria-invalid="true"]')?.focus();
    return general;
  }

  function setSending(on) {
    sending = on;
    submit.disabled = on;
    submit.textContent = on ? submit.dataset.labelSending : submit.dataset.labelSend;
  }

  /** The request is out of the visitor's hands (sent, or kept to be sent): what was in it leaves the cart and `testo` takes the form's place. */
  function consegnata(testo, { inviata, id = null, quadri }) {
    inCoda = id;
    if (inviata) segnaAccount(browserStorage()); // it was sent from one (D405)
    for (const slug of quadri) prefs.rimuoviDalCarrello(slug);
    locale.dimenticaAttesa();
    locale.salvaBozza(null);
    togliRitorno();
    showingSuccess = true;
    form.reset();
    svuotaLuogo();
    successoEl.textContent = testo;
    if (inviata) mostraInvito(successoEl, { segui: true });
    render();
    annunciaCarrello('drawer');
    successoEl.focus();
  }

  /** Over the drawer: the buyer signs in for their discounts and their address. */
  async function accedi() {
    const dentro = await chiediAccesso({ avviso: 'sconti.prezzo.carrello.accedi', email: form.elements.email.value.trim() });
    if (!dentro || !dialog.open) return;
    aggiornaMittente();
    render();
    if (corpo.hidden) vuotoEl.focus();
    else submit.focus();
  }

  async function send() {
    if (sending) return;
    clearErrors();
    setAvviso('');
    aggiornaMittente(); // signed in or out since the drawer opened, in another tab too

    // What is asked for now: signing in may add to the cart what the account had in its own (D301).
    const rows = righe();
    const data = Object.fromEntries(new FormData(form).entries());
    const quadri = rows.map(({ slug }) => slug);
    const payload = { ...data, quadri, page: dialog.dataset.pagina, usa_sconti: usa.checked || q('[data-carrello-sconto]').hidden };
    const atteso = previsto() !== null;
    const { valid, errors, values } = validateRichiesta(payload);
    if (!valid) {
      if (showErrors(errors)) setAvviso(texts.errore);
      return;
    }

    setSending(true);
    try {
      // Signed in there is nothing to fill in, so "Invia" can come at once.
      await new Promise((resolve) => setTimeout(resolve, attesaMinima(data.started_at)));
      // One id per press of "Invia", kept for every retry.
      const dati = { ...payload, id_browser: nuovoId(), precedente: locale.ultima(), ...campagnaDellaVisita() };
      const manda = () => inviaJson('/api/richiesta', dati, { token: tokenAccesso });
      let { esito, status, body } = await manda();
      const senzaConto = () => status === 409 && ['accesso', 'chiuso'].includes(body?.error);
      // Signed in here, but not for the Worker: the token may be from before a change of the account.
      if (senzaConto() && body.error === 'accesso' && utenteNoto() && (await rinnovaSessione())) ({ esito, status, body } = await manda());
      if (senzaConto()) {
        // The email has an account (D445), the session is over, or the account is closed: the popup says which.
        const bozzaOra = bozza();
        const dentro = await chiediAccesso({ avviso: 'account.accedi.email_nota', email: values.email, invio: { ritorno: { href: RITORNO, dati: () => bozzaOra } } });
        if (!dentro || !dialog.open) return;
        aggiornaMittente();
        render();
        ({ esito, status, body } = await manda());
        if (senzaConto()) {
          setAvviso(texts.errore);
          return;
        }
      }

      if (esito === 'ok' && body?.conferma === true) {
        locale.segnaUltima(dati.id_browser);
        const offerta = { id: dati.id_browser, email: values.email, quadri };
        locale.segnaAttesa(offerta);
        mostraControlla(offerta);
        controllaEl.querySelector('h3').focus();
        return;
      }
      if (esito === 'ok') {
        ricordaNome(data.name);
        locale.segnaUltima(dati.id_browser);
        if (body?.aggiornata !== true) contaRichiesta(); // an updated one was counted when it was new
        // What the Worker took off, which is what counts; or that nothing was, when the cart said otherwise.
        const sconto = body?.sconto;
        const detto = sconto
          ? componi(texts.scontoFatto, { percento: String(sconto.percento), titolo: sconto.titolo, totale: formatPrezzo(sconto.totale_eur, texts.prezzo), prezzo: formatPrezzo(sconto.prezzo_eur, texts.prezzo) })
          : atteso && sconto === null
            ? texts.scontoNo
            : '';
        consegnata([body?.aggiornata === true ? texts.aggiornata : texts.grazie, body?.numero ? componi(texts.numero, { numero: body.numero }) : '', detto].filter(Boolean).join(' '), { inviata: true, quadri });
        return;
      }
      if (esito === 'riprova' || esito === 'limite') {
        const titoli = Object.fromEntries(rows.map((r) => [r.slug, r.titolo]));
        if (await accoda({ id: dati.id_browser, tipo: 'richiesta', esito, dati, titoli })) {
          locale.segnaUltima(dati.id_browser);
          consegnata(esito === 'limite' ? texts.codaLimite : texts.coda, { inviata: false, id: dati.id_browser, quadri });
          return;
        }
        setAvviso(esito === 'limite' ? texts.limite : texts.errore);
        return;
      }
      if (status === 409) {
        const slugs = nonPiuInVendita({ status, body });
        if (slugs.length === 0) {
          setAvviso(texts.errore);
          return;
        }
        if (body?.stati && typeof body.stati === 'object') segnaDisponibilita(body.stati);
        togliMancanti(slugs);
        const hadForm = !corpo.hidden;
        render();
        if (hadForm && corpo.hidden) vuotoEl.focus();
        return;
      }
      if (status === 400) {
        if (!body?.errors || showErrors(body.errors)) setAvviso(texts.errore);
        return;
      }
      setAvviso(texts.errore);
    } catch {
      setAvviso(texts.errore);
    } finally {
      setSending(false);
    }
  }

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    send();
  });

  updateButton();
  if (window.location.hash === '#carrello') {
    history.replaceState(history.state, '', window.location.pathname + window.location.search);
    open();
  }
  return { open, close, render, updateButton };
}
