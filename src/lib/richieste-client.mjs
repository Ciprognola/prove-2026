// "Le tue richieste" in the profile, and one request open (0.7-T2, 0.7-T12, 0.7-T15,
// 0.9-T18, 0.9.1-T7, D208, D290–D293, D377, D393): where it is and what comes next, what is
// asked of the customer (risposta-richiesta-client.mjs), how it is delivered
// (consegna-richiesta-client.mjs), and the chat with Marina (0.9.1-T12,
// D410, chat-client.mjs), which holds her answers too. A message from "Contatti" is a support
// ticket: only the chat. Used by account-client.mjs. Everything is built with textContent.
import { componi, dataItaliana } from './account.mjs';
import { creaChat } from './chat-client.mjs';
import { creaConsegna } from './consegna-richiesta-client.mjs';
import { formattaEuro } from './posta.mjs';
import { creaRisposta } from './risposta-richiesta-client.mjs';
import { importoScontato } from './sconti-prezzo.mjs';
import { TAPPE, chiaveTappa } from './tappe.mjs';
import { chiaveCosa, chiavePoi, toccaAlCliente } from './tappe-cliente.mjs';

const T = 'account.richiesta.';

function el(nome, attributi = {}, ...figli) {
  const nodo = document.createElement(nome);
  for (const [chiave, valore] of Object.entries(attributi)) {
    if (valore === null || valore === undefined || valore === false) continue;
    if (chiave.startsWith('on')) nodo.addEventListener(chiave.slice(2), valore);
    else nodo.setAttribute(chiave, valore === true ? '' : valore);
  }
  nodo.append(...figli.flat(Infinity).filter((f) => f !== null && f !== undefined && f !== ''));
  return nodo;
}

/**
 * @param {{ root: HTMLElement, tx: (chiave: string) => string, mostra: Function, occupato: Function,
 *   riempi: Function, chiama: (path: string, opzioni?: object) => Promise<any> }} vista
 */
export function creaRichieste({ root, tx, mostra, occupato, riempi, chiama }) {
  const elenco = root.querySelector('[data-profilo-richieste]');
  const vuoto = root.querySelector('[data-profilo-richieste-vuoto]');
  const vista = root.querySelector('[data-vista="richiesta"]');
  const titolo = root.querySelector('[data-account-titolo]');
  const Sotto = root.dataset.account === 'dialog' ? 'h3' : 'h2';
  const testo = (chiave, valori) => componi(tx(T + chiave), valori);
  let richieste = [];
  let aperta = null; // the id of the request on screen
  let letta = 0;
  /** The request a link of an email names. Read at once: the sign-in cleans the address. */
  const nelLink = new URLSearchParams(location.hash.slice(1));
  let daAprire = nelLink.get('richiesta');
  /** The chat on screen, kept when its request is drawn again: { id, chat }. */
  let conversazione = null;
  /** What is being written in each chat, while the page is open. */
  const bozzeChat = new Map();

  const p = (classe, parole) => el('p', { class: classe }, parole);
  const daPagare = (r) => r.daPagare === true || r.quadri.some((o) => o.daPagare);
  const ultima = (righe) => Math.max(0, ...righe.map((m) => Date.parse(m.data)));
  /** The state of the whole request, when it is not told painting by painting. */
  const statoIntero = (r) => (r.chiusa ? 'chiusa' : r.stato && r.stato !== 'inviata' ? r.stato : ultima(r.risposte) > ultima(r.scritti) ? 'risposta' : 'inviata');
  /** What they pay or paid, the shipping too (D401). */
  const importoDi = (o) => formattaEuro(o.consegna?.totale_eur ?? o.importo_eur) ?? '';
  const deciso = (r) => r.quadri.some((o) => o.stato !== 'inviata');

  // ---- Where it is (0.9.1-T7, D393): the five steps of Marina's Posta, in the customer's words ----

  const passo = (chiave, valori) => componi(tx(`account.percorso.${chiave}`), valori);

  /** The five steps on one line; said in one sentence to a screen reader. */
  function tracciato(g) {
    const nomi = TAPPE.map((t) => passo(`tappa.${chiaveTappa(t, g.modo)}`));
    return [
      el('span', { class: 'richiesta__nascosto' }, g.tappa < TAPPE.length ? passo('passo', { n: g.tappa + 1, su: TAPPE.length, tappa: nomi[g.tappa] }) : passo('finito')),
      el(
        'ol',
        { class: 'richiesta__tappe', 'data-tocca': toccaAlCliente(g), 'aria-hidden': 'true' },
        nomi.map((nome, i) => el('li', { 'data-tappa': i < g.tappa ? 'fatta' : i === g.tappa ? 'ora' : 'dopo' }, nome)),
      ),
    ];
  }

  /** At the top of the open request: for each point its paintings are at, the steps, what happens now and what comes next. */
  function blocchiPercorso(r) {
    const divisi = r.percorso.length > 1 || r.quadri.length > r.percorso.reduce((n, g) => n + g.titoli.length, 0);
    const blocchi = r.percorso.map((g) =>
      el(
        'div',
        { class: `richiesta__blocco richiesta__percorso${toccaAlCliente(g) ? ' richiesta__percorso--tocca' : ''}` },
        divisi && g.titoli.length > 0 ? el('p', { class: 'richiesta__di' }, g.titoli.map((t) => `«${t}»`).join(', ')) : null,
        tracciato(g),
        testa(passo(`adesso.${chiaveCosa(g)}`)),
        p('', passo(`poi.${chiavePoi(g)}`, { importo: formattaEuro(g.importo) ?? '' })),
      ),
    );
    if (r.percorso.some((g) => g.tappa < TAPPE.length)) blocchi.push(nota(passo('da_qui')));
    return blocchi;
  }

  // ---- The list ----

  function voce(r) {
    const nome = testo(r.tipo);
    // One point for all of it: its steps say more than a word. At more points, a word for each painting.
    const solo = r.percorso.length === 1 && r.quadri.length <= r.percorso[0].titoli.length ? r.percorso[0] : null;
    return el(
      'li',
      { class: 'account__voce' },
      el('span', { class: 'account__voce-titolo' }, nome),
      el('span', { class: 'account__voce-meta' }, [dataItaliana(r.data), r.numero ? testo('numero_breve', { numero: r.numero }) : ''].filter(Boolean).join(' · ')),
      r.sintesi && (solo || !(deciso(r) && r.quadri.length > 1)) ? el('span', { class: 'account__voce-sintesi' }, r.sintesi) : null,
      solo
        ? [tracciato(solo), el('span', { class: 'account__voce-stato' }, passo(`adesso.${chiaveCosa(solo)}`))]
        : deciso(r)
          ? r.quadri.map((o) => [
              r.quadri.length > 1 ? el('span', {}, `«${o.titolo}»`) : null,
              el('span', { class: 'account__voce-stato' }, o.pagamento_il && ['accettata', 'controproposta'].includes(o.stato) ? testo('pagamento_detto_breve') : testo(`stato.${o.stato}`, { importo: importoDi(o) })),
            ])
          : el('span', { class: 'account__voce-stato' }, r.pagamento_il && ['accettata', 'controproposta'].includes(r.stato) ? testo('pagamento_detto_breve') : testo(`stato.${statoIntero(r)}`, { importo: importoDi(r) })),
      r.nuovo ? el('span', { class: 'account__voce-stato' }, testo('nuovo_messaggio')) : null,
      el('button', { type: 'button', class: 'richiesta__apri', 'data-richiesta-id': r.id, 'aria-label': `${testo(daPagare(r) ? 'apri_paga' : 'apri')}: ${r.sintesi || nome}`, onclick: () => apri(r.id) }, testo(daPagare(r) ? 'apri_paga' : 'apri')),
    );
  }

  async function carica() {
    try {
      richieste = await chiama('richieste');
      if (!Array.isArray(richieste)) richieste = [];
    } catch {
      richieste = [];
    }
    riempi(elenco, vuoto, richieste.map(voce));
  }

  // ---- One request (0.7-T15, D293) ----
  // First what is asked of them, in one form; nothing is said twice; Marina's email stays folded.

  const tenuta = (o) => ['accettata', 'controproposta'].includes(o.stato);
  const nota = (parole) => p('account__voce-meta', parole);
  /** The discount on a painting (0.9-T3): what it took off, that the price includes it, or that it was not used. */
  function notaSconto(o) {
    if (!o.sconto) return null;
    const { percento, regalo, prezzo_eur, totale_eur } = o.sconto;
    // Waiting for Marina no amount is on screen yet; later it is right above.
    const chiave = o.stato === 'inviata' ? 'chiesto' : importoScontato(o.sconto, o.importo_eur) ? 'applicato' : 'compreso';
    const reso = ['rifiutata', 'superata', 'scaduta'].includes(o.stato);
    // Only their own part goes back to them; what she added was for this painting (D402).
    if (reso && percento === regalo) return null;
    const parole = reso ? 'reso' : chiave === 'applicato' && regalo > 0 ? (regalo === percento ? 'regalo_tutto' : 'regalo') : chiave;
    return nota(componi(tx(`sconti.prezzo.richiesta.${parole}`), { percento: String(reso ? percento - regalo : percento), regalo: String(regalo), prezzo: formattaEuro(prezzo_eur), totale: formattaEuro(totale_eur) }));
  }
  const testa = (parole) => el(Sotto, { class: 'richiesta__testa' }, parole);

  const { blocchiSpedizione, comeArriva, bloccoConsegna } = creaConsegna({ el, testa, testo: (chiave, valori) => componi(tx(`account.${chiave}`), valori), occupato, chiama });
  const risposte = creaRisposta({ el, testa, tx, testo, occupato, chiama, prefisso: root.dataset.account, notaSconto, comeArriva, ricarica: carica, apri });

  function bloccoPagato(o, r) {
    const blocco = el('div', { class: 'richiesta__blocco richiesta__blocco--fatto' }, testa(o === r ? testo('tuo.commissione') : testo('tuo', { titolo: o.titolo })), p('', testo(o.consegna?.spedizione_eur > 0 ? 'tuo.testo_spedizione' : 'tuo.testo', { importo: importoDi(o) })));
    if (o !== r && o.sconto) blocco.append(notaSconto(o));
    // The gift-wrap (D308, 0.8-T3); afterwards the same button shows the painting again.
    const pulsante = el('button', { type: 'button', class: o.regalo === 'aperto' ? 'richiesta__apri' : 'richiesta__primario', onclick: () => regalo() }, tx(`regalo.${o.regalo === 'aperto' ? 'rivedi' : 'scarta'}`));
    async function regalo() {
      const { mostraRegalo } = await import('./regalo-client.mjs');
      mostraRegalo({
        tipo: r.tipo,
        id: r.id,
        offerta: o === r ? null : { id: o.id, quadro: o.quadro, titolo: o.titolo },
        aperto: o.regalo === 'aperto',
        chiama,
        alAperto: () => {
          o.regalo = 'aperto';
          pulsante.textContent = tx('regalo.rivedi');
          pulsante.className = 'richiesta__apri';
        },
      });
    }
    blocco.append(pulsante);
    return blocco;
  }

  /** A line of the chat, in words. Until 0.9.1 her answer was a whole email: it stays folded, and its link to this very page reads as words. */
  function parole(id, m) {
    if (m.intera) return [el('details', {}, el('summary', {}, testo('mia_risposta', { data: dataItaliana(m.data) })), p('chat__testo', m.testo.replace(new RegExp(`https?://\\S+#richiesta=${id}`, 'g'), testo('questa_pagina'))))];
    return [
      m.scelta ? el('p', {}, el('strong', {}, testo(`scrivi.${m.scelta}`))) : null,
      m.testo ? p('chat__testo', m.testo) : null,
      ...(m.quadri ?? []).map((q) => p('chat__testo', `«${q.titolo}»: ${q.testo}`)),
    ];
  }

  /** The chat of a request: the same one while it stays open. */
  function chatDi(r) {
    if (conversazione?.id === r.id) return conversazione.chat;
    conversazione?.chat.ferma();
    if (!bozzeChat.has(r.id)) bozzeChat.set(r.id, {});
    const chat = creaChat({
      el,
      tx: (chiave) => tx(`chat.${chiave}`),
      io: 'cliente',
      titolo: tx('chat.titolo'),
      Titolo: Sotto,
      nome: (m) => tx(m.chi === 'cliente' ? 'chat.tu' : 'chat.marina'),
      disegna: (m) => parole(r.id, m),
      leggi: (dopo) => chiama(`chat?${new URLSearchParams({ tipo: r.tipo, id: r.id, ...(dopo ? { dopo } : {}) })}`),
      scrivi: (id, parole) => chiama('chat', { method: 'POST', body: { id, tipo: r.tipo, richiesta: r.id, testo: parole } }),
      // Words change nothing else on this page.
      alCambio: (perche) => perche !== 'stato' || aggiorna({ subito: true }),
      bozza: bozzeChat.get(r.id),
      vuota: tx('chat.vuota'),
      nota: tx('chat.nota'),
      chiusa: r.tipo === 'messaggio' ? tx('chat.chiusa') : '',
    });
    conversazione = { id: r.id, chat };
    return chat;
  }

  const pagati = (r) => (r.quadri.length > 0 ? r.quadri : [r]).filter((o) => o.stato === 'pagata');

  /** `detto`: they have just said they paid, so what happens next is read out. `fermo`: drawn again under the reader, whose focus stays. */
  function apri(id, { avviso, tono, detto = false, fermo = false, messaggio } = {}) {
    const r = richieste.find((x) => x.id === id);
    aperta = r ? id : null;
    if (!r) return mostra('dentro', { avviso: `${T}non_trovata`, tono: 'errore' });
    r.nuovo = false;
    const righe = r.quadri.length > 0 ? r.quadri : [r];
    const dette = righe.filter((o) => tenuta(o) && o.pagamento_il);
    const pagate = pagati(r);
    const altre = r.tipo === 'messaggio' ? [] : righe.filter((o) => !o.daPagare && !dette.includes(o) && !pagate.includes(o));
    const paga = Boolean(r.pagamento) && daPagare(r);
    const inAttesa = r.tipo !== 'messaggio' && r.risposte.length === 0 && !deciso(r) && statoIntero(r) === 'inviata';
    const chat = chatDi(r);
    const ritrova = chat.fuoco();
    vista.dataset.titolo = testo(r.tipo);
    // A new element each time, so replaceChildren gets no null.
    vista.replaceChildren(
      ...[
        el('button', { type: 'button', class: 'richiesta__apri', onclick: () => torna(id) }, testo('indietro')),
        // Always there, like the shipments below, so a step that arrives while it is open is read out.
        el('div', { class: 'richiesta__spedizioni', 'data-percorso': true, 'aria-live': 'polite' }, blocchiPercorso(r)),
        paga ? risposte.modulo(r) : null,
        ...pagate.map((o) => bloccoPagato(o, r)),
        el('div', { class: 'richiesta__spedizioni', 'data-spedizioni': true, 'aria-live': 'polite' }, blocchiSpedizione(pagate)),
        paga ? null : bloccoConsegna(r),
        altre.length > 0
          ? el(
              'ul',
              { class: 'richiesta__altri' },
              altre.map((o) =>
                el('li', {}, el('span', {}, o === r ? r.sintesi || testo(r.tipo) : o.titolo), el('span', { class: 'account__voce-stato' }, testo(`stato.${o === r ? statoIntero(r) : o.stato}`, { importo: importoDi(o) })), o === r ? null : notaSconto(o)),
              ),
            )
          : null,
        // Only a request older than the steps has none.
        inAttesa && r.percorso.length === 0 ? p('', testo('attesa')) : null,
        el('div', { class: 'richiesta__blocco' }, chat.nodo),
        nota([r.numero ? testo('numero', { numero: r.numero }) : '', testo('inviata_il', { data: dataItaliana(r.data) })].filter(Boolean).join(' ')),
      ].filter(Boolean),
    );
    mostra('richiesta', { avviso, tono, focus: Boolean(avviso) });
    if (messaggio !== undefined) chat.vai(messaggio);
    chat.avvia();
    ritrova();
    // Read now: the list says so when they go back.
    riempi(elenco, vuoto, richieste.map(voce));
    if (avviso || fermo || messaggio) return;
    // The title, not the first field: the request is to be read first.
    const primo = detto ? vista.querySelector('.richiesta__testa') : null;
    primo?.setAttribute('tabindex', '-1');
    (primo ?? titolo).focus();
  }

  /**
   * Back on the open request, for example from the email or the carrier's page, or when the chat
   * sees that something changed (`subito`): a new step shows by itself. False when it was not read.
   */
  async function aggiorna({ subito = false } = {}) {
    const id = aperta;
    if (document.hidden || !id || vista.getClientRects().length === 0 || (!subito && Date.now() - letta < 5000)) return false;
    letta = Date.now();
    let nuove;
    try {
      nuove = await chiama('richieste');
    } catch {
      return false; // What is on screen stays.
    }
    const prima = richieste.find((r) => r.id === id);
    const r = Array.isArray(nuove) ? nuove.find((x) => x.id === id) : null;
    if (aperta !== id || vista.hidden || !prima || !r || JSON.stringify(prima) === JSON.stringify({ ...r, nuovo: false })) return true;
    richieste = nuove;
    riempi(elenco, vuoto, richieste.map(voce));
    // Someone who is filling in the form keeps what they have in hand; only the steps change.
    if (vista.querySelector('button:disabled') || vista.querySelector('[data-scrivi]')?.contains(document.activeElement) || risposte.inCorso(id)) {
      vista.querySelector('[data-percorso]').replaceChildren(...blocchiPercorso(r));
      vista.querySelector('[data-spedizioni]').replaceChildren(...blocchiSpedizione(pagati(r)));
    } else apri(id, { fermo: true });
    return true;
  }
  document.addEventListener('visibilitychange', () => aggiorna());
  window.addEventListener('focus', () => aggiorna());

  function chiudiChat() {
    conversazione?.chat.ferma();
    conversazione = null;
  }

  function torna(id) {
    aperta = null;
    chiudiChat();
    mostra('dentro', { focus: false });
    (elenco.querySelector(`[data-richiesta-id="${CSS.escape(id)}"]`) ?? titolo).focus();
  }

  /** `/accedi/#richiesta=<id>`, with `&messaggio=<id>` for one line of the chat (D413): the link in the emails, also next to a temporary password: opens it once. */
  async function apriDaIndirizzo() {
    const id = daAprire;
    if (!id) return;
    daAprire = null;
    history.replaceState(null, '', location.pathname);
    // Sent signed out, from another device: it joins the account now (D210).
    if (!richieste.some((r) => r.id === id)) {
      await chiama('collega', { method: 'POST' }).catch(() => null);
      await carica();
    }
    apri(id, { messaggio: nelLink.get('messaggio') ?? undefined });
  }

  const svuota = () => {
    richieste = [];
    aperta = null;
    chiudiChat();
    bozzeChat.clear();
    risposte.svuota();
    vista.replaceChildren();
    riempi(elenco, vuoto, []);
  };
  return { carica, apri, apriDaIndirizzo, svuota };
}
