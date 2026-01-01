// "Le tue richieste" in the profile, and one request open (0.7-T2, 0.7-T12, 0.7-T15,
// 0.9-T18, D208, D290–D293, D377): its state, how to pay outside the site, "Ho pagato", and Marina's
// answers as they were emailed, folded while there is something to pay, and the customer's own. Used by account-client.mjs. The buyer only says
// which of the two ways they used: no field takes payment data. Everything is
// built with textContent.
import { componi, dataItaliana } from './account.mjs';
import { creaConsegna } from './consegna-richiesta-client.mjs';
import { METODI_PAGAMENTO, SCELTE_CLIENTE, riservata } from './offerte.mjs';
import { TESTO_CLIENTE_MAX, formattaEuro, momento } from './posta.mjs';
import { importoScontato } from './sconti-prezzo.mjs';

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
  let daAprire = new URLSearchParams(location.hash.slice(1)).get('richiesta');
  /** What the customer is writing, per request: a redraw keeps it. */
  const bozze = new Map();

  const p = (classe, parole) => el('p', { class: classe }, parole);
  const daPagare = (r) => r.daPagare === true || r.quadri.some((o) => o.daPagare);
  /** The state of the whole request, when it is not told painting by painting. */
  const statoIntero = (r) => (r.stato && r.stato !== 'inviata' ? r.stato : r.risposte.length > 0 ? 'risposta' : 'inviata');
  const deciso = (r) => r.quadri.some((o) => o.stato !== 'inviata');

  // ---- The list ----

  function voce(r) {
    const nome = testo(r.tipo);
    return el(
      'li',
      { class: 'account__voce' },
      el('span', { class: 'account__voce-titolo' }, nome),
      el('span', { class: 'account__voce-meta' }, dataItaliana(r.data)),
      r.sintesi && !(deciso(r) && r.quadri.length > 1) ? el('span', { class: 'account__voce-sintesi' }, r.sintesi) : null,
      deciso(r)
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
  // One thing at a time: what to pay and by when, then the way to pay, then its
  // details with "Ho pagato". Nothing is said twice; Marina's email stays folded.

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

  const { blocchiSpedizione, bloccoIndirizzo } = creaConsegna({
    el,
    testa,
    testo: (chiave, valori) => componi(tx(`account.${chiave}`), valori),
    occupato,
    chiama,
    prefisso: root.dataset.account,
    ricarica: async (id, avviso) => {
      await carica();
      apri(id, { avviso, tono: 'errore' });
    },
  });

  /** Copies and says so on the button; without the right to copy, how to do it by hand. */
  function daCopiare(valore, etichetta) {
    const esito = el('span', { role: 'status', class: 'account__voce-meta' });
    const copia = async () => {
      try {
        await navigator.clipboard.writeText(valore.replaceAll(' ', ''));
        esito.textContent = testo('paga.copiato');
      } catch {
        esito.textContent = testo('paga.copia_no');
      }
    };
    return [el('span', { class: 'richiesta__valore' }, valore), el('button', { type: 'button', class: 'richiesta__apri', 'aria-label': etichetta, onclick: copia }, testo('paga.copia')), esito];
  }

  /** Until when it is reserved; past the 72 hours, that it is on sale again. A commission has no limit. */
  const scadenza = (o) => (!o.riservata_fino ? '' : riservata(o, Date.now()) ? testo('entro', { riservata: momento(o.riservata_fino) }) : testo('dopo_riserva'));

  function bloccoPagamento(r) {
    const quadri = r.quadri.filter((o) => o.daPagare);
    const voci = quadri.length > 0 ? quadri : [r];
    const piu = voci.length > 1;
    const { intestatario, iban, paypal } = r.pagamento;
    const importo = el('p', { class: 'richiesta__importo', 'aria-live': piu ? 'polite' : null });
    const errore = el('p', { class: 'richiesta__errore', role: 'alert' });
    const dettagli = el('div', { class: 'richiesta__dettagli', hidden: true });
    const caselle = piu ? voci.map((o) => el('input', { type: 'checkbox', value: o.id, checked: true, onchange: () => conta() })) : [];
    const scelti = () => (piu ? voci.filter((_, i) => caselle[i].checked) : voci);
    const causale = () => (quadri.length > 0 ? scelti().map((o) => o.titolo).join(', ') : testo('paga.causale_commissione'));
    let metodo = null;

    function conta() {
      const totale = formattaEuro(scelti().reduce((somma, o) => somma + Number(o.importo_eur), 0)) ?? '';
      importo.textContent = piu ? testo('paga.totale', { importo: totale }) : totale;
      if (metodo) disegnaDettagli();
    }

    function disegnaDettagli() {
      const righe = metodo === 'iban' ? [['iban', daCopiare(iban, testo('paga.copia_iban'))], ['intestatario', intestatario]] : [['paypal', daCopiare(paypal, testo('paga.copia_paypal'))]];
      dettagli.hidden = false;
      dettagli.replaceChildren(
        el('dl', {}, [...righe, ['causale', causale()]].map(([nome, valore]) => [el('dt', {}, testo(`paga.${nome}`)), el('dd', {}, valore)])),
        p('', testo(`paga.poi.${metodo}`)),
        errore,
        el('button', { type: 'button', class: 'richiesta__primario', onclick: (e) => occupato(e.currentTarget, haPagato) }, testo('paga.fatto')),
      );
    }

    async function haPagato() {
      errore.textContent = '';
      if (scelti().length === 0) {
        errore.textContent = testo('paga.scegli_quadro');
        return;
      }
      try {
        await chiama('pagamento', { method: 'POST', body: { tipo: r.tipo, id: r.id, metodo, ...(quadri.length > 0 ? { offerte: scelti().map((o) => o.id) } : {}) } });
      } catch (sbaglio) {
        if (sbaglio.status !== 409 && sbaglio.status !== 404) {
          errore.textContent = tx(sbaglio.status ? 'account.errore.generico' : 'account.errore.rete');
          return;
        }
        await carica();
        return apri(r.id, { avviso: `${T}paga.cambiata`, tono: 'errore' });
      }
      await carica();
      apri(r.id, { detto: true });
    }

    const limiti = new Set(voci.map(scadenza));
    const stesso = limiti.size === 1;
    conta();
    return el(
      'div',
      { class: 'richiesta__blocco richiesta__blocco--paga' },
      testa(piu ? testo('paga.piu') : testo(quadri.length > 0 ? `per_te.${voci[0].stato}` : `commissione.${r.stato}`, { titolo: voci[0].titolo })),
      piu
        ? el(
            'fieldset',
            {},
            el('legend', { class: 'richiesta__nascosto' }, testo('paga.quali')),
            voci.map((o, i) =>
              el(
                'label',
                { class: 'richiesta__quadro' },
                caselle[i],
                el('span', {}, o.titolo, o.stato === 'controproposta' ? nota(testo('paga.proposta')) : null, notaSconto(o), stesso ? null : nota(scadenza(o))),
                el('span', { class: 'richiesta__prezzo' }, formattaEuro(o.importo_eur)),
              ),
            ),
          )
        : quadri.length === 0 && r.sintesi
          ? p('', r.sintesi)
          : null,
      importo,
      piu || quadri.length === 0 ? null : notaSconto(voci[0]),
      stesso && !limiti.has('') ? p('', [...limiti][0]) : null,
      el(
        'fieldset',
        { class: 'richiesta__metodi' },
        el('legend', {}, testo('paga.come')),
        METODI_PAGAMENTO.map((m) =>
          el(
            'label',
            { class: 'richiesta__metodo' },
            el('input', {
              type: 'radio',
              name: `${root.dataset.account}-metodo`,
              value: m,
              onchange: () => {
                metodo = m;
                errore.textContent = '';
                disegnaDettagli();
              },
            }),
            el('span', {}, testo(`paga.metodo.${m}`)),
          ),
        ),
      ),
      dettagli,
    );
  }

  const fatto = (titoloBlocco, parole) => el('div', { class: 'richiesta__blocco richiesta__blocco--fatto' }, testa(titoloBlocco), p('', parole));

  /** Everything she still has to check, in one block. */
  function bloccoControllo(dette, r) {
    const importo = formattaEuro(dette.reduce((somma, o) => somma + Number(o.importo_eur), 0));
    return fatto(testo('controllo'), testo('controllo.testo', { importo, titoli: dette.map((o) => `«${o === r ? testo(r.tipo) : o.titolo}»`).join(', ') }));
  }

  function bloccoPagato(o, r) {
    const blocco = fatto(o === r ? testo('tuo.commissione') : testo('tuo', { titolo: o.titolo }), testo('tuo.testo', { importo: formattaEuro(o.importo_eur) }));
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

  /** "Rispondimi": words, and a yes or a no while one thing waits for their payment (D377). */
  function bloccoScrivi(r) {
    const bozza = bozze.get(r.id) ?? { testo: '', scelta: null };
    bozze.set(r.id, bozza);
    const aperte = (r.quadri.length > 0 ? r.quadri : [r]).filter((o) => o.daPagare);
    const conScelta = aperte.length === 1;
    const prefisso = `${root.dataset.account}-scrivi`;
    const errore = el('p', { class: 'richiesta__errore', role: 'alert', id: `${prefisso}-errore` });
    const campo = el('textarea', { id: prefisso, rows: 4, maxlength: TESTO_CLIENTE_MAX, 'aria-describedby': `${prefisso}-errore`, oninput: (e) => (bozza.testo = e.target.value) });
    campo.value = bozza.testo;
    const sbaglio = (chiave) => {
      errore.textContent = tx(chiave);
      campo.focus();
    };

    async function manda() {
      errore.textContent = '';
      const dati = { tipo: r.tipo, richiesta: r.id, testo: bozza.testo.trim() || null, scelta: conScelta ? bozza.scelta : null };
      if (!dati.testo && !dati.scelta) return sbaglio(`${T}scrivi.${conScelta ? 'vuoto' : 'vuoto_testo'}`);
      // The same words keep their id: sent again after a lost connection, they arrive once.
      const impronta = JSON.stringify(dati);
      if (bozza.impronta !== impronta) Object.assign(bozza, { impronta, id: crypto.randomUUID() });
      try {
        await chiama('scrivi', { method: 'POST', body: { id: bozza.id, ...dati } });
      } catch (e) {
        if (e.status === 429) return sbaglio(`${T}scrivi.limite`);
        if (e.status !== 409 && e.status !== 404) return sbaglio(e.status ? 'account.errore.generico' : 'account.errore.rete');
        bozza.scelta = null;
        await carica();
        return apri(r.id, { avviso: `${T}scrivi.cambiata`, tono: 'errore' });
      }
      bozze.delete(r.id);
      await carica();
      apri(r.id, { avviso: `${T}scrivi.fatto` });
    }

    const pulsante = el('button', { type: 'submit', class: 'richiesta__primario' }, testo('scrivi.invia'));
    return el(
      'form',
      {
        class: 'richiesta__blocco richiesta__modulo',
        'data-scrivi': true,
        novalidate: true,
        onsubmit: (e) => {
          e.preventDefault();
          e.stopPropagation();
          occupato(pulsante, manda);
        },
      },
      testa(testo(r.risposte.length > 0 ? 'scrivi.rispondi' : 'scrivi')),
      conScelta
        ? el(
            'fieldset',
            { class: 'richiesta__metodi' },
            el('legend', {}, testo('scrivi.scelta')),
            SCELTE_CLIENTE.map((s) =>
              el('label', { class: 'richiesta__metodo' }, el('input', { type: 'radio', name: `${prefisso}-scelta`, value: s, checked: bozza.scelta === s, onchange: () => (bozza.scelta = s) }), el('span', {}, testo(`scrivi.${s}`))),
            ),
          )
        : null,
      el('div', { class: 'richiesta__campo' }, el('label', { for: prefisso }, testo('scrivi.campo')), campo),
      errore,
      pulsante,
    );
  }

  const pagati = (r) => (r.quadri.length > 0 ? r.quadri : [r]).filter((o) => o.stato === 'pagata');

  /** `detto`: "Ho pagato" was just pressed, so what happens next is read out. `fermo`: drawn again under the reader, whose focus stays. */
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
        dette.length > 0 ? bloccoControllo(dette, r) : null,
        paga ? bloccoPagamento(r) : null,
        ...pagate.map((o) => bloccoPagato(o, r)),
        // Always there, so a step that arrives while it is open is read out.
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
        inAttesa ? p('', testo('attesa')) : null,
        ...scambio.slice(0, 1),
        bloccoScrivi(r),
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
    // Someone who is typing or paying keeps what they have in hand; only the steps change.
    const scrive = vista.querySelector('[data-scrivi]');
    if (vista.querySelector('form:not([data-scrivi]), input[type="radio"]:checked, button:disabled') || scrive?.contains(document.activeElement) || bozze.get(id)?.testo) vista.querySelector('[data-spedizioni]').replaceChildren(...blocchiSpedizione(pagati(r)));
    else apri(id, { fermo: true });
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
    bozze.clear();
    vista.replaceChildren();
    riempi(elenco, vuoto, []);
  };
  return { carica, apri, apriDaIndirizzo, svuota };
}
