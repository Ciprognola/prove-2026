// What the customer has to say on an open request, in one form with one button
// (0.9.1-T4, D389): how to pay and "Ho pagato" (0.7-T15, D292, D293), a yes or a
// no (0.9-T18, D377). How it is delivered and what that costs is said, not asked: the
// price and the shipping make the total (0.9.1-T10, D401). Words go in the chat below it
// (0.9.1-T12, D410). One send, so one email to Marina. Whatever is missing can be sent later
// from the same form. The buyer only says which of the two ways they used: no field takes
// payment data. Used by richieste-client.mjs, which gives its helpers.
import { formattaEuro, momento } from './posta.mjs';
import { somma } from './spedizioni.mjs';
import { METODI_PAGAMENTO, SCELTE_CLIENTE, riservata } from './offerte.mjs';

/** What is being written on a request, kept while the page is open. */
const bozzaNuova = () => ({
  metodo: null,
  /** `pagato`, or one of SCELTE_CLIENTE. */
  passo: null,
  /** The paintings, by id, this payment does not cover. */
  esclusi: new Set(),
  toccata: false,
});

/**
 * @param {{ el: Function, testa: Function, tx: (chiave: string) => string, testo: (chiave: string, valori?: object) => string,
 *   occupato: Function, chiama: Function, prefisso: string, notaSconto: Function, comeArriva: Function,
 *   ricarica: () => Promise<void>, apri: (id: string, opzioni?: object) => void }} aiuti
 */
export function creaRisposta({ el, testa, tx, testo, occupato, chiama, prefisso, notaSconto, comeArriva, ricarica, apri }) {
  const bozze = new Map();
  const nota = (parole) => el('p', { class: 'account__voce-meta' }, parole);

  /** Copies and says so on the button; without the right to copy, how to do it by hand. */
  function daCopiare(valore, etichetta, copiato = valore.replaceAll(' ', '')) {
    const esito = el('span', { role: 'status', class: 'account__voce-meta' });
    const copia = async () => {
      try {
        await navigator.clipboard.writeText(copiato);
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

  /** The price, the shipping and their total: what `scelti` cost. */
  function conto(scelti, quadri) {
    const prezzo = somma(scelti.map((o) => o.importo_eur));
    const totale = somma(scelti.map((o) => o.consegna.totale_eur));
    const costo = somma(scelti.map((o) => o.consegna.spedizione_eur));
    const modi = [...new Set(scelti.map((o) => o.consegna.modo))];
    const modo = costo > 0 || modi.length !== 1 ? 'spedizione' : modi[0];
    const riga = (nome, valore, classe = null) => el('div', { class: classe }, el('dt', {}, nome), el('dd', {}, valore));
    return [
      riga(testo(quadri > 1 ? 'conto.quadri' : 'conto.quadro'), formattaEuro(prezzo) ?? ''),
      scelti.length > 0 ? riga(tx(`account.consegna.titolo.${modo}`), costo > 0 ? formattaEuro(costo) : testo(modo === 'spedizione' ? 'conto.compresa' : 'conto.gratis')) : null,
      riga(testo('conto.totale'), formattaEuro(totale) ?? '', 'richiesta__importo'),
    ].filter(Boolean);
  }

  /** What to pay, how, and where they are with it. */
  function sezionePagamento(r, voci, bozza) {
    const quadri = r.quadri.length > 0;
    const piu = voci.length > 1;
    const { intestatario, iban, paypal } = r.pagamento;
    const importo = el('dl', { class: 'richiesta__conto', 'aria-live': piu ? 'polite' : null });
    const dettagli = el('div', { class: 'richiesta__dettagli', hidden: true });
    const scelti = () => voci.filter((o) => !bozza.esclusi.has(o.id));
    // The order number says who pays and for what (D403).
    const causale = testo('paga.causale_ordine', { numero: r.numero });

    function disegna() {
      importo.replaceChildren(...conto(scelti(), piu ? scelti().length : 1));
      dettagli.hidden = !bozza.metodo;
      if (!bozza.metodo) return;
      const righe = bozza.metodo === 'iban' ? [['iban', daCopiare(iban, testo('paga.copia_iban'))], ['intestatario', intestatario]] : [['paypal', daCopiare(paypal, testo('paga.copia_paypal'))]];
      dettagli.replaceChildren(
        el('dl', {}, [...righe, ['causale', daCopiare(causale, testo('paga.copia_causale'), causale)]].map(([nome, valore]) => [el('dt', {}, testo(`paga.${nome}`)), el('dd', {}, valore)])),
        el('p', {}, testo(`paga.poi.${bozza.metodo}`)),
      );
    }

    const limiti = new Set(voci.map(scadenza));
    const stesso = limiti.size === 1;
    const metodi = scelte('metodo', testo('paga.come'), METODI_PAGAMENTO.map((m) => [m, testo(`paga.metodo.${m}`)]), bozza.metodo, (m) => {
      bozza.metodo = m;
      disegna();
    });
    const cambiaPasso = (passo) => (bozza.passo = passo);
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
        el('div', { class: 'richiesta__sezione' }, comeArriva(r, voci, (parole) => el('p', {}, el('strong', {}, parole)))),
        stesso && !limiti.has('') ? el('p', {}, [...limiti][0]) : null,
        el('p', {}, testo('paga.intro')),
        metodi,
        dettagli,
        passi,
      ],
    };
  }

  /** The form of a request with something that waits for their payment. */
  function modulo(r) {
    if (!bozze.has(r.id)) bozze.set(r.id, bozzaNuova());
    const bozza = bozze.get(r.id);
    const voci = r.quadri.length > 0 ? r.quadri.filter((o) => o.daPagare) : [r];
    const piu = voci.length > 1;
    const id = `${prefisso}-scrivi`;
    const errore = el('p', { class: 'richiesta__errore', role: 'alert', id: `${id}-errore` });
    const pagamento = sezionePagamento(r, voci, bozza);
    const pulsante = el('button', { type: 'submit', class: 'richiesta__primario' }, testo('scrivi.invia'));

    const sbaglio = (chiave, dove = pulsante) => {
      errore.textContent = tx(chiave);
      dove.focus();
    };

    async function manda() {
      errore.textContent = '';
      const pagato = bozza.passo === 'pagato';
      const scelta = !piu && SCELTE_CLIENTE.includes(bozza.passo) ? bozza.passo : null;
      if (pagato && !bozza.metodo) return sbaglio('account.richiesta.paga.scegli_metodo', pagamento.metodi.querySelector('input'));
      if (pagato && pagamento.scelti().length === 0) return sbaglio('account.richiesta.paga.scegli_quadro');
      const dati = {
        tipo: r.tipo,
        richiesta: r.id,
        metodo: pagato ? bozza.metodo : null,
        offerte: pagato && r.quadri.length > 0 ? pagamento.scelti().map((o) => o.id) : null,
        scelta,
      };
      if (!pagato && !scelta) return sbaglio('account.richiesta.scrivi.vuoto');
      // The same things keep their id: sent again after a lost connection, they arrive once.
      const impronta = JSON.stringify(dati);
      if (bozza.impronta !== impronta) Object.assign(bozza, { impronta, id: crypto.randomUUID() });
      try {
        await chiama('risposta', { method: 'POST', body: { id: bozza.id, ...dati } });
      } catch (e) {
        if (e.status === 429) return sbaglio('chat.limite');
        if (e.status !== 409 && e.status !== 404) return sbaglio(e.status ? 'account.errore.generico' : 'account.errore.rete');
        // Nothing was stored: the answer is to be chosen again.
        bozza.passo = null;
        await ricarica();
        return apri(r.id, { avviso: 'account.richiesta.scrivi.cambiata', tono: 'errore' });
      }
      bozze.delete(r.id);
      await ricarica();
      apri(r.id, pagato ? { detto: true } : { avviso: 'account.richiesta.scrivi.fatto' });
    }

    const titolo = piu
      ? testo('paga.piu')
      : testo(r.quadri.length > 0 ? `per_te.${voci[0].stato}` : `commissione.${r.stato}`, { titolo: voci[0].titolo });
    return el(
      'form',
      {
        class: 'richiesta__blocco richiesta__modulo richiesta__blocco--paga',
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
      pagamento.nodi,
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
