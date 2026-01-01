// What the customer has to say on an open request, in one form with one button
// (0.9.1-T4, D389): how to pay and "Ho pagato" (0.7-T15, D292, D293), a yes or a
// no (0.9-T18, D377), the delivery address (consegna-richiesta-client.mjs), words.
// One send, so one email to Marina. Whatever is missing can be sent later from the
// same form. The buyer only says which of the two ways they used: no field takes
// payment data. Used by richieste-client.mjs, which gives its helpers.
import { formattaEuro, momento, TESTO_CLIENTE_MAX } from './posta.mjs';
import { METODI_PAGAMENTO, SCELTE_CLIENTE, riservata } from './offerte.mjs';

/** What is being written on a request, kept while the page is open. */
const bozzaNuova = () => ({
  testo: '',
  metodo: null,
  /** `pagato`, or one of SCELTE_CLIENTE. */
  passo: null,
  /** The paintings, by id, this payment does not cover. */
  esclusi: new Set(),
  /** The address fields as typed; null while the saved one is shown. */
  indirizzo: null,
  toccata: false,
});

/**
 * @param {{ el: Function, testa: Function, tx: (chiave: string) => string, testo: (chiave: string, valori?: object) => string,
 *   occupato: Function, chiama: Function, prefisso: string, notaSconto: Function, sezioneIndirizzo: Function,
 *   ricarica: () => Promise<void>, apri: (id: string, opzioni?: object) => void }} aiuti
 */
export function creaRisposta({ el, testa, tx, testo, occupato, chiama, prefisso, notaSconto, sezioneIndirizzo, ricarica, apri }) {
  const bozze = new Map();
  const nota = (parole) => el('p', { class: 'account__voce-meta' }, parole);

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

  /** Big buttons, one choice: radios with a legend. */
  const scelte = (nome, legenda, voci, attuale, alCambio) =>
    el(
      'fieldset',
      { class: 'richiesta__metodi' },
      el('legend', {}, legenda),
      voci.map(([valore, parole]) => el('label', { class: 'richiesta__metodo' }, el('input', { type: 'radio', name: `${prefisso}-${nome}`, value: valore, checked: attuale === valore, onchange: () => alCambio(valore) }), el('span', {}, parole))),
    );

  /** What to pay, how, and where they are with it. `alPasso` runs when that last answer changes. */
  function sezionePagamento(r, voci, bozza, alPasso) {
    const quadri = r.quadri.length > 0;
    const piu = voci.length > 1;
    const { intestatario, iban, paypal } = r.pagamento;
    const importo = el('p', { class: 'richiesta__importo', 'aria-live': piu ? 'polite' : null });
    const dettagli = el('div', { class: 'richiesta__dettagli', hidden: true });
    const scelti = () => voci.filter((o) => !bozza.esclusi.has(o.id));
    const causale = () => (quadri ? scelti().map((o) => o.titolo).join(', ') : testo('paga.causale_commissione'));

    function disegna() {
      const totale = formattaEuro(scelti().reduce((somma, o) => somma + Number(o.importo_eur), 0)) ?? '';
      importo.textContent = piu ? testo('paga.totale', { importo: totale }) : totale;
      dettagli.hidden = !bozza.metodo;
      if (!bozza.metodo) return;
      const righe = bozza.metodo === 'iban' ? [['iban', daCopiare(iban, testo('paga.copia_iban'))], ['intestatario', intestatario]] : [['paypal', daCopiare(paypal, testo('paga.copia_paypal'))]];
      dettagli.replaceChildren(
        el('dl', {}, [...righe, ['causale', causale()]].map(([nome, valore]) => [el('dt', {}, testo(`paga.${nome}`)), el('dd', {}, valore)])),
        el('p', {}, testo(`paga.poi.${bozza.metodo}`)),
      );
    }

    const limiti = new Set(voci.map(scadenza));
    const stesso = limiti.size === 1;
    const metodi = scelte('metodo', testo('paga.come'), METODI_PAGAMENTO.map((m) => [m, testo(`paga.metodo.${m}`)]), bozza.metodo, (m) => {
      bozza.metodo = m;
      disegna();
    });
    const cambiaPasso = (passo) => {
      bozza.passo = passo;
      alPasso();
    };
    // A yes or a no is about one thing; with more, they say which ones they paid, or write.
    const passi = piu
      ? el('label', { class: 'richiesta__quadro' }, el('input', { type: 'checkbox', checked: bozza.passo === 'pagato', onchange: (e) => cambiaPasso(e.target.checked ? 'pagato' : null) }), el('span', {}, testo('paga.fatto')))
      : scelte('passo', testo('scrivi.scelta'), [['pagato', testo('paga.fatto')], ...SCELTE_CLIENTE.map((s) => [s, testo(s === 'accetta' ? 'paga.dopo' : `scrivi.${s}`)])], bozza.passo, cambiaPasso);
    if (!piu) passi.classList.add('richiesta__metodi--lista');
    disegna();
    return {
      metodi,
      scelti,
      nodi: [
        piu
          ? el(
              'fieldset',
              {},
              el('legend', { class: 'richiesta__nascosto' }, testo('paga.quali')),
              voci.map((o) =>
                el(
                  'label',
                  { class: 'richiesta__quadro' },
                  el('input', {
                    type: 'checkbox',
                    value: o.id,
                    checked: !bozza.esclusi.has(o.id),
                    onchange: (e) => {
                      bozza.esclusi[e.target.checked ? 'delete' : 'add'](o.id);
                      disegna();
                    },
                  }),
                  el('span', {}, o.titolo, o.stato === 'controproposta' ? nota(testo('paga.proposta')) : null, notaSconto(o), stesso ? null : nota(scadenza(o))),
                  el('span', { class: 'richiesta__prezzo' }, formattaEuro(o.importo_eur)),
                ),
              ),
            )
          : !quadri && r.sintesi
            ? el('p', {}, r.sintesi)
            : null,
        importo,
        piu || !quadri ? null : notaSconto(voci[0]),
        stesso && !limiti.has('') ? el('p', {}, [...limiti][0]) : null,
        el('p', {}, testo('paga.intro')),
        metodi,
        dettagli,
        passi,
      ],
    };
  }

  /** The form of a request. `paga`: something waits for their payment. */
  function modulo(r, paga) {
    if (!bozze.has(r.id)) bozze.set(r.id, bozzaNuova());
    const bozza = bozze.get(r.id);
    const voci = !paga ? [] : r.quadri.length > 0 ? r.quadri.filter((o) => o.daPagare) : [r];
    const piu = voci.length > 1;
    const id = `${prefisso}-scrivi`;
    const errore = el('p', { class: 'richiesta__errore', role: 'alert', id: `${id}-errore` });
    const rinuncia = () => paga && !piu && bozza.passo === 'rinuncia';
    const recapito = r.indirizzo?.serve ? sezioneIndirizzo(r, bozza) : null;
    // Who gives up has nothing to pay and nowhere to send it to.
    const aggiorna = () => {
      if (recapito) recapito.nodo.hidden = rinuncia();
    };
    const pagamento = paga ? sezionePagamento(r, voci, bozza, aggiorna) : null;
    aggiorna();
    const campo = el('textarea', { id, rows: 4, maxlength: TESTO_CLIENTE_MAX, 'aria-describedby': `${id}-errore`, oninput: (e) => (bozza.testo = e.target.value) });
    campo.value = bozza.testo;
    const pulsante = el('button', { type: 'submit', class: 'richiesta__primario' }, testo('scrivi.invia'));

    const sbaglio = (chiave, dove = campo) => {
      errore.textContent = tx(chiave);
      dove.focus();
    };

    async function manda() {
      errore.textContent = '';
      const pagato = paga && bozza.passo === 'pagato';
      const scelta = paga && !piu && SCELTE_CLIENTE.includes(bozza.passo) ? bozza.passo : null;
      if (pagato && !bozza.metodo) return sbaglio('account.richiesta.paga.scegli_metodo', pagamento.metodi.querySelector('input'));
      if (pagato && pagamento.scelti().length === 0) return sbaglio('account.richiesta.paga.scegli_quadro');
      const indirizzo = recapito && !rinuncia() ? recapito.leggi() : null;
      if (indirizzo === false) return; // The wrong fields say so, and the first has the focus.
      const dati = {
        tipo: r.tipo,
        richiesta: r.id,
        metodo: pagato ? bozza.metodo : null,
        offerte: pagato && r.quadri.length > 0 ? pagamento.scelti().map((o) => o.id) : null,
        indirizzo,
        testo: bozza.testo.trim() || null,
        scelta,
      };
      if (!pagato && !indirizzo && !dati.testo && !scelta) return sbaglio(`account.richiesta.scrivi.${paga || recapito ? 'vuoto' : 'vuoto_testo'}`);
      // The same things keep their id: sent again after a lost connection, they arrive once.
      const impronta = JSON.stringify(dati);
      if (bozza.impronta !== impronta) Object.assign(bozza, { impronta, id: crypto.randomUUID() });
      try {
        await chiama('risposta', { method: 'POST', body: { id: bozza.id, ...dati } });
      } catch (e) {
        if (e.status === 429) return sbaglio('account.richiesta.scrivi.limite', pulsante);
        if (e.status !== 409 && e.status !== 404) return sbaglio(e.status ? 'account.errore.generico' : 'account.errore.rete', pulsante);
        // Nothing was stored: the words and the address stay, the answer is to be chosen again.
        bozza.passo = null;
        await ricarica();
        return apri(r.id, { avviso: 'account.richiesta.scrivi.cambiata', tono: 'errore' });
      }
      bozze.delete(r.id);
      await ricarica();
      apri(r.id, pagato ? { detto: true } : { avviso: 'account.richiesta.scrivi.fatto' });
    }

    const titolo = !paga
      ? testo(r.risposte.length > 0 ? 'scrivi.rispondi' : 'scrivi')
      : piu
        ? testo('paga.piu')
        : testo(r.quadri.length > 0 ? `per_te.${voci[0].stato}` : `commissione.${r.stato}`, { titolo: voci[0].titolo });
    return el(
      'form',
      {
        class: `richiesta__blocco richiesta__modulo${paga ? ' richiesta__blocco--paga' : ''}`,
        'data-scrivi': true,
        novalidate: true,
        oninput: () => (bozza.toccata = true),
        // One send for everything: Enter in a field must not send it half written.
        onkeydown: (e) => {
          if (e.key === 'Enter' && e.target instanceof HTMLInputElement) e.preventDefault();
        },
        onsubmit: (e) => {
          e.preventDefault();
          e.stopPropagation();
          occupato(pulsante, manda);
        },
      },
      testa(titolo),
      pagamento?.nodi,
      recapito?.nodo,
      el('div', { class: 'richiesta__campo' }, el('label', { for: id }, testo(paga || recapito ? 'scrivi.campo_facoltativo' : 'scrivi.campo')), campo),
      errore,
      pulsante,
    );
  }

  return {
    modulo,
    /** True when the customer has something in hand on this request. */
    inCorso: (id) => bozze.get(id)?.toccata === true,
    svuota: () => bozze.clear(),
  };
}
