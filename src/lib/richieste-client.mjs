// "Le tue richieste" in the account, the one shown on its first page, and one request open
// (0.7-T2, 0.7-T12, 0.7-T15, 0.9-T18, 0.9.1-T7, 0.9.2-T4, D208, D290–D293, D377, D393, D450–D452):
// where it is, the one thing asked of the customer (risposta-richiesta-client.mjs), the chat
// with the delivery folded after it (consegna-richiesta-client.mjs). The chat is 0.9.1-T12's
// (D410, chat-client.mjs), which holds her answers too. A message from "Contatti" is a support
// ticket: only the chat. Used by account-client.mjs. Everything is built with textContent.
import { componi, dataItaliana } from './account.mjs';
import { creaChat } from './chat-client.mjs';
import { creaConsegna } from './consegna-richiesta-client.mjs';
import { formattaEuro } from './posta.mjs';
import { creaIndirizzoManca } from './indirizzo-manca-client.mjs';
import { creaRisposta } from './risposta-richiesta-client.mjs';
import { importoScontato } from './sconti-prezzo.mjs';
import { chiaveTappa, tappeDi } from './tappe.mjs';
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
 *   riempi: Function, riga: (testo: string) => void, chiama: (path: string, opzioni?: object) => Promise<any> }} vista
 */
export function creaRichieste({ root, tx, mostra, occupato, riempi, riga, chiama }) {
  const elenco = root.querySelector('[data-profilo-richieste]');
  const vuoto = root.querySelector('[data-profilo-richieste-vuoto]');
  const primo = root.querySelector('[data-primo]');
  const vista = root.querySelector('[data-vista="richiesta"]');
  const titolo = root.querySelector('[data-account-titolo]');
  const Sotto = root.dataset.account === 'dialog' ? 'h3' : 'h2';
  const testo = (chiave, valori) => componi(tx(T + chiave), valori);
  let richieste = [];
  let aperta = null; // the id of the request on screen
  let letta = 0;
  /** The page the open request was opened from. */
  let daDove = 'richieste';
  /** The folded parts left open, `<id>/<name>`. */
  const aperti = new Set();
  /** The request a link of an email names. Read at once: the sign-in cleans the address. */
  const nelLink = new URLSearchParams(location.hash.slice(1));
  let daAprire = nelLink.get('richiesta');
  /** The chat on screen, kept when its request is drawn again: { id, chat }. */
  let conversazione = null;
  /** What is being written in each chat, while the page is open. */
  const bozzeChat = new Map();

  const p = (classe, parole) => el('p', { class: classe }, parole);
  const daPagare = (r) => r.daPagare === true || r.quadri.some((o) => o.daPagare);
  /** True when the next move on it is theirs. */
  const tocca = (r) => r.percorso.some(toccaAlCliente);
  /** True when a gift box has arrived and waits to be opened. */
  const daAprirsi = (r) => [r, ...r.quadri].some((o) => o.regalo === 'chiuso');
  const ultima = (righe) => Math.max(0, ...righe.map((m) => Date.parse(m.data)));
  /** The state of the whole request, when it is not told painting by painting. */
  const statoIntero = (r) => (r.chiusa ? 'chiusa' : r.stato && r.stato !== 'inviata' ? r.stato : ultima(r.risposte) > ultima(r.scritti) ? 'risposta' : 'inviata');
  /** What they pay or paid, the shipping too (D401). */
  const importoDi = (o) => formattaEuro(o.consegna?.totale_eur ?? o.importo_eur) ?? '';
  const deciso = (r) => r.quadri.some((o) => o.stato !== 'inviata');

  // ---- Where it is (0.9.1-T7, D393): the five steps of Marina's Posta, in the customer's words ----

  const passo = (chiave, valori) => componi(tx(`account.percorso.${chiave}`), valori);

  /** The steps on one line; said in one sentence to a screen reader. */
  function tracciato(g, tipo) {
    const nomi = tappeDi(tipo).map((t) => passo(`tappa.${chiaveTappa(t, g.modo)}`));
    return [
      el('span', { class: 'richiesta__nascosto' }, g.tappa < nomi.length ? passo('passo', { n: g.tappa + 1, su: nomi.length, tappa: nomi[g.tappa] }) : passo('finito')),
      el(
        'ol',
        { class: 'richiesta__tappe', 'data-sei': nomi.length === 6, 'data-tocca': toccaAlCliente(g), 'aria-hidden': 'true' },
        nomi.map((nome, i) => el('li', { 'data-tappa': i < g.tappa ? 'fatta' : i === g.tappa ? 'ora' : 'dopo' }, nome)),
      ),
    ];
  }

  const nomi = (titoli) => titoli.map((t) => `«${t}»`).join(', ');

  /** At the top of the open request: for each point its paintings are at, the steps and what happens now. What to pay says the rest by itself. `suoi`: the points where it is their turn, or the others. */
  function blocchiPercorso(r, suoi) {
    const divisi = r.percorso.length > 1 || r.quadri.length > r.percorso.reduce((n, g) => n + g.titoli.length, 0);
    return r.percorso.filter((g) => toccaAlCliente(g) === suoi).map((g) =>
      el(
        'div',
        { class: 'richiesta__percorso' },
        divisi && g.titoli.length > 0 ? p('richiesta__di', nomi(g.titoli)) : null,
        tracciato(g, r.tipo),
        testa(passo(`adesso.${chiaveCosa(g)}`)),
        g.cosa === 'attesa' && r.pagamento ? null : p('', passo(`poi.${chiavePoi(g)}`, { importo: formattaEuro(g.importo) ?? '' })),
      ),
    );
  }

  // ---- The list, and the one on the first page (0.9.2-T4, D450) ----

  const nomeDi = (r) => (r.tipo === 'commissione' ? testo('commissione') : r.sintesi || testo(r.tipo));
  const sottoNome = (r) => [r.tipo === 'commissione' ? r.sintesi : r.tipo === 'messaggio' ? testo('messaggio') : '', r.numero ? testo('numero_breve', { numero: r.numero }) : '', dataItaliana(r.data)].filter(Boolean).join(' · ');

  /** One line for where it is: the point that needs them first; a purchase that ended says how. */
  function puntoDi(r) {
    if (r.nuovo && !tocca(r)) return testo('nuovo_messaggio');
    if (daAprirsi(r) && !tocca(r)) return tx('regalo.titolo');
    if (r.percorso.length > 0) return passo(`adesso.${chiaveCosa(r.percorso[0])}`);
    const stati = [...new Set(r.quadri.map((o) => o.stato))];
    if (!deciso(r)) return testo(`stato.${statoIntero(r)}`, { importo: importoDi(r) });
    return stati.length === 1 ? testo(`stato.${stati[0]}`, { importo: importoDi(r.quadri[0]) }) : testo('stato.chiusa');
  }

  const stato = (r) => el('span', { class: `account__voce-stato${tocca(r) || r.nuovo ? ' account__voce-stato--tocca' : ''}` }, puntoDi(r));

  const voce = (r) =>
    el(
      'li',
      {},
      el(
        'button',
        { type: 'button', class: 'richiesta__voce', 'data-richiesta-id': r.id, onclick: () => apri(r.id, { da: 'richieste' }) },
        el('span', { class: 'richiesta__voce-nome' }, nomeDi(r)),
        el('span', { class: 'account__voce-meta' }, sottoNome(r)),
        stato(r),
        r.nuovo && tocca(r) ? el('span', { class: 'account__voce-stato' }, testo('nuovo_messaggio')) : null,
      ),
    );

  /** Theirs to move, then something to read, then what is under way; what is over is only in the list. */
  const urgenza = (r) => (tocca(r) ? 0 : r.nuovo || daAprirsi(r) ? 1 : r.percorso.some((g) => g.cosa !== 'consegnato') ? 2 : null);

  function disegnaPrimo() {
    const r = richieste.reduce((a, b) => (urgenza(b) !== null && (a === null || urgenza(b) < urgenza(a)) ? b : a), null);
    primo.hidden = r === null;
    if (!r) return primo.replaceChildren();
    const g = r.percorso[0];
    primo.classList.toggle('account__primo--tocca', tocca(r));
    primo.replaceChildren(
      ...[
        el(Sotto, { class: 'richiesta__testa' }, nomeDi(r)),
        g ? tracciato(g, r.tipo) : null,
        el('p', { class: 'account__primo-adesso' }, puntoDi(r)),
        el('button', { type: 'button', class: 'richiesta__primario', 'data-richiesta-id': r.id, onclick: () => apri(r.id, { da: 'dentro' }) }, testo(tocca(r) && daPagare(r) && !manca.serve(r) ? 'apri_paga' : 'apri')),
      ].flat().filter(Boolean),
    );
  }

  /** The list, the first page's request and the line of its tile. */
  function disegnaElenco() {
    riempi(elenco, vuoto, richieste.map(voce));
    disegnaPrimo();
    const n = richieste.length;
    riga(richieste.some((r) => r.nuovo) ? testo('nuovo_messaggio') : n > 0 ? componi(tx(n === 1 ? 'account.tessera.una_richiesta' : 'account.tessera.richieste'), { n }) : '');
  }

  async function carica() {
    try {
      richieste = await chiama('richieste');
      if (!Array.isArray(richieste)) richieste = [];
    } catch {
      richieste = [];
    }
    disegnaElenco();
  }

  // ---- One request (0.7-T15, D293) ----
  // The steps, the one thing to do now, the chat; the rest is folded (0.9.2-T4, D451).

  const nota = (parole) => p('account__voce-meta', parole);
  /** The discount on a painting (0.9-T3): what it took off, that the price includes it, or that it was not used. */
  function notaSconto(o) {
    if (!o.sconto) return null;
    const { percento, regalo, prezzo_eur, totale_eur } = o.sconto;
    // Waiting for Marina no amount is on screen yet; later it is right above.
    const chiave = o.stato === 'inviata' ? 'chiesto' : importoScontato(o.sconto, o.importo_eur) ? 'applicato' : 'compreso';
    const reso = ['rifiutata', 'superata', 'scaduta', 'rinunciata'].includes(o.stato);
    // Only their own part goes back to them; what she added was for this painting (D402).
    if (reso && percento === regalo) return null;
    const parole = reso ? 'reso' : chiave === 'applicato' && regalo > 0 ? (regalo === percento ? 'regalo_tutto' : 'regalo') : chiave;
    return nota(componi(tx(`sconti.prezzo.richiesta.${parole}`), { percento: String(reso ? percento - regalo : percento), regalo: String(regalo), prezzo: formattaEuro(prezzo_eur), totale: formattaEuro(totale_eur) }));
  }
  const testa = (parole) => el(Sotto, { class: 'richiesta__testa' }, parole);

  const { blocchiSpedizione, consegna } = creaConsegna({ el, testa, testo: (chiave, valori) => componi(tx(`account.${chiave}`), valori), occupato, chiama });
  const risposte = creaRisposta({ el, testa, tx, testo, occupato, chiama, prefisso: root.dataset.account, notaSconto, ricarica: carica, apri });
  // The address asked before paying (0.9.2-T3, D447).
  const manca = creaIndirizzoManca({ el, testa, tx: (chiave, valori) => componi(tx(chiave), valori), occupato, chiama, prefisso: root.dataset.account, nome: () => root.querySelector('[data-dato="nome"]')?.textContent ?? '', ricarica: carica, apri });

  function bloccoPagato(o, r) {
    const blocco = el('div', { class: 'richiesta__blocco richiesta__blocco--fatto' }, testa(o === r ? testo('tuo.commissione') : testo('tuo', { titolo: o.titolo })), p('', testo(o.consegna?.spedizione_eur > 0 ? 'tuo.testo_spedizione' : 'tuo.testo', { importo: importoDi(o) })));
    if (o !== r && o.sconto) blocco.append(notaSconto(o));
    if (!o.regalo) return blocco;
    // The gift box (D308, D460): closed while it travels, to open when it has arrived; then the painting again.
    const scatola = o.regalo === 'aperto' ? null : document.querySelector('[data-regalo] [data-parte="davanti"]')?.cloneNode(true);
    if (scatola) blocco.append(el('div', { class: `richiesta__pacco${o.regalo === 'chiuso' ? ' regalo__dondola' : ''}`, 'aria-hidden': 'true', onclick: regalo }, scatola));
    blocco.append(el('button', { type: 'button', 'data-regalo-di': o.id ?? r.id, class: o.regalo === 'chiuso' ? 'richiesta__primario' : 'richiesta__apri', onclick: regalo }, tx(`regalo.${{ viaggio: 'arrivato', chiuso: 'scarta', aperto: 'rivedi' }[o.regalo]}`)));
    async function regalo() {
      const { mostraRegalo } = await import('./regalo-client.mjs');
      mostraRegalo({
        tipo: r.tipo,
        id: r.id,
        offerta: o === r ? null : { id: o.id, quadro: o.quadro, titolo: o.titolo },
        stato: o.regalo,
        chiama,
        // The steps may have moved too: read again, or at least the box stays open.
        alAperto: async () => {
          if (!(await aggiorna({ subito: true }))) o.regalo = 'aperto';
          // The page was drawn again: back to the button they came from.
          if (document.activeElement === document.body) vista.querySelector(`[data-regalo-di="${CSS.escape(o.id ?? r.id)}"]`)?.focus();
        },
      });
    }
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

  /** A folded part, made the first time it is opened. */
  function piega(id, nome, titolo, crea) {
    const chiave = `${id}/${nome}`;
    const corpo = el('div', { class: 'richiesta__piega' });
    let fatto = false;
    const svela = () => {
      if (!fatto) corpo.append(...[crea()].flat(Infinity).filter(Boolean));
      fatto = true;
    };
    if (aperti.has(chiave)) svela();
    const nodo = el('details', { class: 'richiesta__altro', open: aperti.has(chiave) }, el('summary', {}, titolo), corpo);
    nodo.addEventListener('toggle', () => {
      if (!nodo.isConnected) return;
      aperti[nodo.open ? 'add' : 'delete'](chiave);
      if (nodo.open) svela();
    });
    return nodo;
  }

  /** The one thing to do now, or null. After giving up a commission they can still pay, but the page no longer asks. */
  function cosaFare(r) {
    if (!r.pagamento || !daPagare(r)) return null;
    const modulo = manca.serve(r) ? manca.modulo(r, risposte.rinuncio(r)) : risposte.modulo(r);
    return r.percorso.some((g) => ['attesa', 'indirizzo'].includes(g.cosa)) ? modulo : piega(r.id, 'paga', testo('paga.ripenso'), () => modulo);
  }

  const pagati = (r) => (r.quadri.length > 0 ? r.quadri : [r]).filter((o) => o.stato === 'pagata');

  /** `detto`: they have just said they paid, so what happens next is read out. `fermo`: drawn again under the reader, whose focus stays. `da`: the page to go back to. */
  function apri(id, { avviso, tono, detto = false, fermo = false, messaggio, da = daDove } = {}) {
    const r = richieste.find((x) => x.id === id);
    aperta = r ? id : null;
    if (!r) return mostra('dentro', { avviso: `${T}non_trovata`, tono: 'errore' });
    r.nuovo = false;
    daDove = da;
    const righe = r.quadri.length > 0 ? r.quadri : [r];
    const pagate = pagati(r);
    // The steps at the top already tell of the others.
    const inCammino = r.percorso.flatMap((g) => g.titoli);
    const altre = r.tipo === 'messaggio' || (r.quadri.length === 0 && r.percorso.length > 0) ? [] : righe.filter((o) => !inCammino.includes(o.titolo));
    const inAttesa = r.tipo !== 'messaggio' && r.risposte.length === 0 && !deciso(r) && statoIntero(r) === 'inviata';
    const chat = chatDi(r);
    const ritrova = chat.fuoco();
    vista.dataset.titolo = r.tipo === 'acquisto' && righe.length === 1 ? nomeDi(r) : testo(r.tipo);
    const trasporto = r.tipo === 'messaggio' ? null : consegna(r, pagate);
    const dettagli = [r.tipo === 'commissione' ? r.sintesi : '', r.numero ? testo('numero_breve', { numero: r.numero }) : '', dataItaliana(r.data)].filter(Boolean).join(' · ');
    const percorsi = [true, false].map((suoi) => el('div', { class: 'richiesta__spedizioni', 'data-percorso': true, 'aria-live': 'polite' }, blocchiPercorso(r, suoi)));
    // A new element each time, so replaceChildren gets no null.
    vista.replaceChildren(
      ...[
        nota(dettagli),
        el(
          'div',
          { class: `richiesta__pagina${r.tipo === 'messaggio' ? '' : ' richiesta__pagina--due'}` },
          el(
            'div',
            { class: 'richiesta__fatti' },
            // Always there, like the shipments below, so a step that arrives while it is open is read out.
            percorsi[0],
            cosaFare(r),
            percorsi[1],
            el('div', { class: 'richiesta__spedizioni', 'data-spedizioni': true, 'aria-live': 'polite' }, blocchiSpedizione(pagate)),
            pagate.map((o) => bloccoPagato(o, r)),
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
          ),
          el('div', { class: 'richiesta__chat' }, chat.nodo),
          trasporto ? el('div', { class: 'richiesta__resto' }, piega(r.id, 'consegna', testo('consegna'), trasporto)) : null,
        ),
      ].filter(Boolean),
    );
    mostra('richiesta', { avviso, tono, focus: Boolean(avviso) });
    if (messaggio !== undefined) chat.vai(messaggio);
    chat.avvia();
    ritrova();
    // Read now: the list says so when they go back.
    disegnaElenco();
    if (avviso || fermo || messaggio) return;
    // The title, not the first field: the request is to be read first.
    const fatto = detto ? vista.querySelector('.richiesta__testa') : null;
    fatto?.setAttribute('tabindex', '-1');
    (fatto ?? titolo).focus();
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
    disegnaElenco();
    // Someone who is filling in the form keeps what they have in hand; only the steps change.
    if (vista.querySelector('button:disabled') || vista.querySelector('[data-scrivi]')?.contains(document.activeElement) || risposte.inCorso(id) || manca.inCorso(id)) {
      vista.querySelectorAll('[data-percorso]').forEach((nodo, i) => nodo.replaceChildren(...blocchiPercorso(r, i === 0)));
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

  /** The open request is left: its chat stops asking. */
  function lascia() {
    aperta = null;
    chiudiChat();
  }

  /** Back to the page it was opened from. */
  function torna() {
    const id = aperta;
    lascia();
    mostra(daDove, { focus: false });
    (root.querySelector(`[data-vista="${daDove}"] [data-richiesta-id="${CSS.escape(id ?? '')}"]`) ?? titolo).focus();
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
    apri(id, { da: 'dentro', messaggio: nelLink.get('messaggio') ?? undefined });
  }

  const svuota = () => {
    richieste = [];
    lascia();
    aperti.clear();
    bozzeChat.clear();
    risposte.svuota();
    manca.svuota();
    vista.replaceChildren();
    disegnaElenco();
  };
  return { carica, apri, apriDaIndirizzo, lascia, torna, svuota };
}
