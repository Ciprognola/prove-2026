// The one thing to do on an open request that waits for a payment (0.7-T15, D292, D293):
// the total, the way to pay, then "Ho pagato". A "later" or a no (0.9-T18, D377) is folded
// below it (0.9.2-T4, D452). How it is delivered and what that costs is said, not asked: the
// price and the shipping make the total (0.9.1-T10, D401). Words go in the chat below it
// (0.9.1-T12, D410). The buyer only says which of the two ways they used: no field takes
// payment data. Used by richieste-client.mjs, which gives its helpers.
import { formattaEuro, momento } from './posta.mjs';
import { somma } from './spedizioni.mjs';
import { METODI_PAGAMENTO, riservata } from './offerte.mjs';

/** What is being written on a request, kept while the page is open. */
const bozzaNuova = () => ({
  metodo: null,
  /** The paintings, by id, this payment does not cover. */
  esclusi: new Set(),
  toccata: false,
});

/**
 * @param {{ el: Function, testa: Function, tx: (chiave: string) => string, testo: (chiave: string, valori?: object) => string,
 *   occupato: Function, chiama: Function, prefisso: string, notaSconto: Function,
 *   ricarica: () => Promise<void>, apri: (id: string, opzioni?: object) => void }} aiuti
 */
export function creaRisposta({ el, testa, tx, testo, occupato, chiama, prefisso, notaSconto, ricarica, apri }) {
  const bozze = new Map();
  function bozzaDi(r) {
    if (!bozze.has(r.id)) bozze.set(r.id, bozzaNuova());
    return bozze.get(r.id);
  }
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

  /** The price, the shipping and their total: what `scelti` cost. `sconto`: the note under the price. */
  function conto(scelti, quadri, sconto = null) {
    const prezzo = somma(scelti.map((o) => o.importo_eur));
    const totale = somma(scelti.map((o) => o.consegna.totale_eur));
    const costo = somma(scelti.map((o) => o.consegna.spedizione_eur));
    const modi = [...new Set(scelti.map((o) => o.consegna.modo))];
    const modo = costo > 0 || modi.length !== 1 ? 'spedizione' : modi[0];
    const riga = (nome, valore, classe = null, sotto = null) => el('div', { class: classe }, el('dt', {}, nome, sotto), el('dd', {}, valore));
    return [
      riga(testo(quadri > 1 ? 'conto.quadri' : 'conto.quadro'), formattaEuro(prezzo) ?? '', null, sconto),
      scelti.length > 0 ? riga(tx(`account.consegna.titolo.${modo}`), costo > 0 ? formattaEuro(costo) : testo(modo === 'spedizione' ? 'conto.compresa' : 'conto.gratis')) : null,
      riga(testo('conto.totale'), formattaEuro(totale) ?? '', 'richiesta__importo'),
    ].filter(Boolean);
  }

  /**
   * Sends one thing, then shows the request again. `sbaglio`: says what went wrong; `fatto`: how
   * it opens again. The same thing keeps its id: sent again after a lost connection, it arrives once.
   */
  async function spedisci(r, dati, { sbaglio, fatto }) {
    const bozza = bozzaDi(r);
    const impronta = JSON.stringify(dati);
    if (bozza.impronta !== impronta) Object.assign(bozza, { impronta, id: crypto.randomUUID() });
    try {
      await chiama('risposta', { method: 'POST', body: { id: bozza.id, tipo: r.tipo, richiesta: r.id, metodo: null, offerte: null, scelta: null, ...dati } });
    } catch (e) {
      if (e.status === 429) return sbaglio('chat.limite');
      if (e.status !== 409 && e.status !== 404) return sbaglio(e.status ? 'account.errore.generico' : 'account.errore.rete');
      // Nothing was stored: the request is to be looked at again.
      bozze.delete(r.id);
      await ricarica();
      return apri(r.id, { avviso: 'account.richiesta.scrivi.cambiata', tono: 'errore' });
    }
    bozze.delete(r.id);
    await ricarica();
    apri(r.id, fatto);
  }

  /** Giving up a purchase (D486): the paintings are free at once, so it asks once more, naming them. Null for a commission. */
  function rinuncio(r, prima = []) {
    if (r.tipo !== 'acquisto') return null;
    // The same ones the database frees: what is not answered yet, and what they have not said they paid.
    const lasciati = r.quadri.filter((o) => o.stato === 'inviata' || o.daPagare);
    const errore = el('p', { class: 'richiesta__errore', role: 'alert' });
    const si = el('button', { type: 'button', class: 'richiesta__primario', onclick: () => occupato(si, manda) }, testo('scrivi.rinuncia.si'));
    const no = el('button', { type: 'button', class: 'richiesta__apri', onclick: () => chiedi(false) }, testo('scrivi.rinuncia.no'));
    const premi = el('button', { type: 'button', class: 'richiesta__apri', onclick: () => chiedi(true) }, testo('scrivi.rinuncia'));
    const domanda = el(
      'div',
      { class: 'richiesta__piega', role: 'group', hidden: true },
      el('p', {}, testo(lasciati.length === 1 ? 'scrivi.rinuncia.sicuro' : 'scrivi.rinuncia.sicuro_piu', { titoli: lasciati.map((o) => `«${o.titolo}»`).join(', ') })),
      errore,
      si,
      no,
    );
    const altri = [...prima, premi];
    function chiedi(aperta) {
      // While they decide, a new step does not draw the page again under them.
      bozzaDi(r).toccata = aperta;
      domanda.hidden = !aperta;
      for (const nodo of altri) nodo.hidden = aperta;
      (aperta ? si : premi).focus();
    }
    const manda = () =>
      spedisci(r, { scelta: 'rinuncia' }, {
        sbaglio: (chiave) => {
          errore.textContent = tx(chiave);
          si.focus();
        },
        fatto: { avviso: 'account.richiesta.scrivi.rinunciato' },
      });
    return el('details', { class: 'richiesta__altro' }, el('summary', {}, testo('scrivi.scelta')), altri, domanda);
  }

  /** The form of a request with something that waits for their payment. */
  function modulo(r) {
    const bozza = bozzaDi(r);
    const voci = r.quadri.length > 0 ? r.quadri.filter((o) => o.daPagare) : [r];
    const quadri = r.quadri.length > 0;
    const piu = voci.length > 1;
    const { intestatario, iban, paypal } = r.pagamento;
    const errore = el('p', { class: 'richiesta__errore', role: 'alert' });
    const importo = el('dl', { class: 'richiesta__conto', 'aria-live': piu ? 'polite' : null });
    const dettagli = el('div', { class: 'richiesta__dettagli', hidden: true });
    const pagato = el('button', { type: 'submit', class: 'richiesta__primario' }, testo('paga.fatto'));
    const scelti = () => voci.filter((o) => !bozza.esclusi.has(o.id));
    // The order number says who pays and for what (D403).
    const causale = testo('paga.causale_ordine', { numero: r.numero });

    /** What changes with the paintings and the way to pay; "Ho pagato" comes with the way. */
    function disegna() {
      importo.replaceChildren(...conto(scelti(), piu ? scelti().length : 1, piu || !quadri ? null : notaSconto(voci[0])));
      dettagli.hidden = !bozza.metodo;
      if (!bozza.metodo) return;
      const righe = bozza.metodo === 'iban' ? [['iban', daCopiare(iban, testo('paga.copia_iban'))], ['intestatario', intestatario]] : [['paypal', daCopiare(paypal, testo('paga.copia_paypal'))]];
      dettagli.replaceChildren(
        el('dl', {}, [...righe, ['causale', daCopiare(causale, testo('paga.copia_causale'), causale)]].map(([nome, valore]) => [el('dt', {}, testo(`paga.${nome}`)), el('dd', {}, valore)])),
        el('p', {}, testo('paga.poi')),
        pagato,
      );
    }

    const sbaglio = (chiave, dove) => {
      errore.textContent = tx(chiave);
      dove.focus();
    };

    /** `scelta`: "accetta" or "rinuncia", or null for "Ho pagato". */
    async function manda(pulsante, scelta) {
      errore.textContent = '';
      if (!scelta && scelti().length === 0) return sbaglio('account.richiesta.paga.scegli_quadro', pulsante);
      await spedisci(r, scelta ? { scelta } : { metodo: bozza.metodo, offerte: quadri ? scelti().map((o) => o.id) : null }, {
        sbaglio: (chiave) => sbaglio(chiave, pulsante),
        fatto: scelta ? { avviso: 'account.richiesta.scrivi.fatto' } : { detto: true },
      });
    }
    const dico = (scelta, parole) => el('button', { type: 'button', class: 'richiesta__apri', onclick: ({ currentTarget: suo }) => occupato(suo, () => manda(suo, scelta)) }, testo(parole));

    const limiti = new Set(voci.map(scadenza));
    const stesso = limiti.size === 1;
    disegna();
    return el(
      'form',
      {
        class: 'richiesta__blocco richiesta__modulo richiesta__blocco--paga',
        'data-scrivi': true,
        'aria-label': testo('paga.come'),
        novalidate: true,
        oninput: () => (bozza.toccata = true),
        onsubmit: (e) => {
          e.preventDefault();
          e.stopPropagation();
          if (bozza.metodo) occupato(pagato, () => manda(pagato, null));
        },
      },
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
        : voci[0].stato === 'controproposta'
          ? nota(testo('paga.proposta'))
          : null,
      importo,
      stesso && !limiti.has('') ? el('p', {}, [...limiti][0]) : null,
      scelte('metodo', testo('paga.come'), METODI_PAGAMENTO.map((m) => [m, testo(`paga.metodo.${m}`)]), bozza.metodo, (m) => {
        bozza.metodo = m;
        disegna();
      }),
      dettagli,
      errore,
      // A yes is about one thing; with more, they pay some and write about the others. Giving up is about all.
      rinuncio(r, piu ? [] : [dico('accetta', 'paga.dopo')]) ??
        el('details', { class: 'richiesta__altro' }, el('summary', {}, testo('scrivi.scelta')), dico('accetta', 'paga.dopo'), dico('rinuncia', 'scrivi.rinuncia')),
    );
  }

  return {
    modulo,
    rinuncio,
    /** True when the customer has something in hand on this request. */
    inCorso: (id) => bozze.get(id)?.toccata === true,
    svuota: () => bozze.clear(),
  };
}
