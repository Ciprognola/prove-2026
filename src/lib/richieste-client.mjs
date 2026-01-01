// "Le tue richieste" in the profile, and one request open (0.7-T2, 0.7-T12, 0.7-T15,
// 0.9-T18, 0.9.1-T7, D208, D290–D293, D377, D393): where it is and what comes next, the one form with everything the customer has to
// say (risposta-richiesta-client.mjs), and Marina's answers as they were emailed, folded while
// there is something to pay, and the customer's own. Used by account-client.mjs. Everything
// is built with textContent.
import { componi, dataItaliana } from './account.mjs';
import { creaConsegna } from './consegna-richiesta-client.mjs';
import { formattaEuro } from './posta.mjs';
import { creaRisposta } from './risposta-richiesta-client.mjs';
import { importoScontato } from './sconti-prezzo.mjs';
import { TAPPE, chiaveTappa } from './tappe.mjs';
import { chiaveCosa, toccaAlCliente } from './tappe-cliente.mjs';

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
 *   riempi: Function, chiama: (path: string, opzioni?: object) => Promise<any>, nomeCliente: () => string }} vista
 */
export function creaRichieste({ root, tx, mostra, occupato, riempi, chiama, nomeCliente }) {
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
  let daAprire = new URLSearchParams(location.hash.slice(1)).get('richiesta');

  const p = (classe, parole) => el('p', { class: classe }, parole);
  const daPagare = (r) => r.daPagare === true || r.quadri.some((o) => o.daPagare);
  /** The state of the whole request, when it is not told painting by painting. */
  const statoIntero = (r) => (r.stato && r.stato !== 'inviata' ? r.stato : r.risposte.length > 0 ? 'risposta' : 'inviata');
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
        p('', passo(`poi.${chiaveCosa(g)}`, { importo: formattaEuro(g.importo) ?? '' })),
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
      el('span', { class: 'account__voce-meta' }, dataItaliana(r.data)),
      r.sintesi && (solo || !(deciso(r) && r.quadri.length > 1)) ? el('span', { class: 'account__voce-sintesi' }, r.sintesi) : null,
      solo
        ? [tracciato(solo), el('span', { class: 'account__voce-stato' }, passo(`adesso.${chiaveCosa(solo)}`))]
        : deciso(r)
          ? r.quadri.map((o) => [
              r.quadri.length > 1 ? el('span', {}, `«${o.titolo}»`) : null,
              el('span', { class: 'account__voce-stato' }, o.pagamento_il && ['accettata', 'controproposta'].includes(o.stato) ? testo('pagamento_detto_breve') : testo(`stato.${o.stato}`, { importo: formattaEuro(o.importo_eur) ?? '' })),
            ])
          : el('span', { class: 'account__voce-stato' }, r.pagamento_il && ['accettata', 'controproposta'].includes(r.stato) ? testo('pagamento_detto_breve') : testo(`stato.${statoIntero(r)}`, { importo: formattaEuro(r.importo_eur) ?? '' })),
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
    const { percento, prezzo_eur, totale_eur } = o.sconto;
    // Waiting for Marina no amount is on screen yet; later it is right above.
    const chiave = o.stato === 'inviata' ? 'chiesto' : importoScontato(o.sconto, o.importo_eur) ? 'applicato' : 'compreso';
    return nota(componi(tx(`sconti.prezzo.richiesta.${['rifiutata', 'superata', 'scaduta'].includes(o.stato) ? 'reso' : chiave}`), { percento: String(percento), prezzo: formattaEuro(prezzo_eur), totale: formattaEuro(totale_eur) }));
  }
  const testa = (parole) => el(Sotto, { class: 'richiesta__testa' }, parole);

  const { blocchiSpedizione, sezioneIndirizzo, bloccoIndirizzo } = creaConsegna({ el, testa, testo: (chiave, valori) => componi(tx(`account.${chiave}`), valori), occupato, chiama, nomeCliente, prefisso: root.dataset.account });
  const risposte = creaRisposta({ el, testa, tx, testo, occupato, chiama, prefisso: root.dataset.account, notaSconto, sezioneIndirizzo, ricarica: carica, apri });

  function bloccoPagato(o, r) {
    const blocco = el('div', { class: 'richiesta__blocco richiesta__blocco--fatto' }, testa(o === r ? testo('tuo.commissione') : testo('tuo', { titolo: o.titolo })), p('', testo('tuo.testo', { importo: formattaEuro(o.importo_eur) })));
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

  /** Her email as sent; the link to this very page, needed only in the email, reads as words. */
  function risposta(r, a, aperta) {
    const link = new RegExp(`https?://\\S+#richiesta=${r.id}`, 'g');
    return el(
      'details',
      { class: 'richiesta__risposta', open: aperta },
      el('summary', {}, testo('mia_risposta', { data: dataItaliana(a.data) })),
      a.testo ? p('account__voce-parole', a.testo.replace(link, testo('questa_pagina'))) : null,
      a.quadri.map((q) => p('account__voce-parole', `«${q.titolo}»: ${q.testo}`)),
    );
  }

  /** What the customer wrote from here. */
  function scritto(s, aperta) {
    return el(
      'details',
      { class: 'richiesta__risposta', open: aperta },
      el('summary', {}, testo('mio_messaggio', { data: dataItaliana(s.data) })),
      s.scelta ? p('account__voce-parole', testo(`scrivi.${s.scelta}`)) : null,
      s.testo ? p('account__voce-parole', s.testo) : null,
    );
  }

  const pagati = (r) => (r.quadri.length > 0 ? r.quadri : [r]).filter((o) => o.stato === 'pagata');

  /** `detto`: they have just said they paid, so what happens next is read out. `fermo`: drawn again under the reader, whose focus stays. */
  function apri(id, { avviso, tono, detto = false, fermo = false } = {}) {
    const r = richieste.find((x) => x.id === id);
    aperta = r ? id : null;
    if (!r) return mostra('dentro', { avviso: `${T}non_trovata`, tono: 'errore' });
    const righe = r.quadri.length > 0 ? r.quadri : [r];
    const dette = righe.filter((o) => tenuta(o) && o.pagamento_il);
    const pagate = pagati(r);
    const altre = righe.filter((o) => !o.daPagare && !dette.includes(o) && !pagate.includes(o));
    const paga = Boolean(r.pagamento) && daPagare(r);
    const chiusa = paga || dette.length > 0 || pagate.length > 0;
    const inAttesa = r.risposte.length === 0 && !deciso(r) && statoIntero(r) === 'inviata';
    // Hers and theirs, the newest first; the form comes right after the newest.
    const scambio = [...r.risposte.map((a) => ({ data: a.data, disegna: (aperta) => risposta(r, a, aperta) })), ...r.scritti.map((s) => ({ data: s.data, disegna: (aperta) => scritto(s, aperta) }))]
      .sort((a, b) => new Date(b.data).getTime() - new Date(a.data).getTime())
      .map((voce, i) => voce.disegna(!chiusa && i === 0));
    vista.dataset.titolo = testo(r.tipo);
    // A new element each time, so replaceChildren gets no null.
    vista.replaceChildren(
      ...[
        el('button', { type: 'button', class: 'richiesta__apri', onclick: () => torna(id) }, testo('indietro')),
        // Always there, like the shipments below, so a step that arrives while it is open is read out.
        el('div', { class: 'richiesta__spedizioni', 'data-percorso': true, 'aria-live': 'polite' }, blocchiPercorso(r)),
        paga ? risposte.modulo(r, true) : null,
        ...pagate.map((o) => bloccoPagato(o, r)),
        el('div', { class: 'richiesta__spedizioni', 'data-spedizioni': true, 'aria-live': 'polite' }, blocchiSpedizione(pagate)),
        bloccoIndirizzo(r),
        altre.length > 0
          ? el(
              'ul',
              { class: 'richiesta__altri' },
              altre.map((o) =>
                el('li', {}, el('span', {}, o === r ? r.sintesi || testo(r.tipo) : o.titolo), el('span', { class: 'account__voce-stato' }, testo(`stato.${o === r ? statoIntero(r) : o.stato}`, { importo: formattaEuro(o.importo_eur) ?? '' })), o === r ? null : notaSconto(o)),
              ),
            )
          : null,
        // Only a message, or a request older than the steps, has none.
        inAttesa && r.percorso.length === 0 ? p('', testo('attesa')) : null,
        ...scambio.slice(0, 1),
        paga ? null : risposte.modulo(r, false),
        ...scambio.slice(1),
        nota(testo('inviata_il', { data: dataItaliana(r.data) })),
      ].filter(Boolean),
    );
    mostra('richiesta', { avviso, tono, focus: Boolean(avviso) });
    if (avviso || fermo) return;
    // The title, not the first field: the request is to be read first.
    const primo = detto ? vista.querySelector('.richiesta__testa') : null;
    primo?.setAttribute('tabindex', '-1');
    (primo ?? titolo).focus();
  }

  /** Back on the open request, for example from the email or the carrier's page: a new step shows by itself. */
  async function aggiorna() {
    const id = aperta;
    if (document.hidden || !id || vista.getClientRects().length === 0 || Date.now() - letta < 5000) return;
    letta = Date.now();
    let nuove;
    try {
      nuove = await chiama('richieste');
    } catch {
      return; // What is on screen stays.
    }
    const prima = richieste.find((r) => r.id === id);
    const r = Array.isArray(nuove) ? nuove.find((x) => x.id === id) : null;
    if (aperta !== id || vista.hidden || !prima || !r || JSON.stringify(prima) === JSON.stringify(r)) return;
    richieste = nuove;
    riempi(elenco, vuoto, richieste.map(voce));
    // Someone who is filling in the form keeps what they have in hand; only the steps change.
    if (vista.querySelector('button:disabled') || vista.querySelector('[data-scrivi]')?.contains(document.activeElement) || risposte.inCorso(id)) {
      vista.querySelector('[data-percorso]').replaceChildren(...blocchiPercorso(r));
      vista.querySelector('[data-spedizioni]').replaceChildren(...blocchiSpedizione(pagati(r)));
    } else apri(id, { fermo: true });
  }
  document.addEventListener('visibilitychange', aggiorna);
  window.addEventListener('focus', aggiorna);

  function torna(id) {
    aperta = null;
    mostra('dentro', { focus: false });
    (elenco.querySelector(`[data-richiesta-id="${CSS.escape(id)}"]`) ?? titolo).focus();
  }

  /** `/accedi/#richiesta=<id>`, the link in the emails, also next to a temporary password: opens it once. */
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
    apri(id);
  }

  const svuota = () => {
    richieste = [];
    aperta = null;
    risposte.svuota();
    vista.replaceChildren();
    riempi(elenco, vuoto, []);
  };
  return { carica, apri, apriDaIndirizzo, svuota };
}
