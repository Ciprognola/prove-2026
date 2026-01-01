// Marina's answer in an open request (0.7-T2, D247, D252; one screen since 0.9.1-T8,
// D396): she picks, writes if she wants, and sends. Nobody edits an email: the site
// writes a short one that leads to the request. With a price she says how it is delivered
// and who pays for that, starting from an estimate (0.9.1-T10, D401), and she may raise the
// discount (D402). Used by posta-client.mjs, which gives
// its helpers.
import { RISPOSTE_POSSIBILI, domandaAperta } from './offerte.mjs';
import { TESTO_MAX, TESTO_QUADRO_MAX, conConsegna, controllaRisposta, formattaEuro, leggiImporto, momento, sceltePerOfferta } from './posta.mjs';
import { importoScontato, prezzoScontato } from './sconti-prezzo.mjs';
import { somma, totaleDi } from './spedizioni.mjs';
import { componi } from './account.mjs';

/** What she decides here; a payment has its own button. */
const DECISIONI = ['accettata', 'controproposta', 'rifiutata'];
/** How she gives it, as she chooses it: by carrier, paid by the buyer or by her, or the two ways without one. */
const CONSEGNE = ['pagata', 'compresa', 'ritiro', 'mano'];

let numero = 0;

/**
 * @param {object} r the answer of /posta/apri
 * @param {{ offerte?: object[], commissione?: boolean }} su what this form is about; nothing: only words
 * @param {{ el: Function, campo: Function, tx: Function, testi: Record<string, string>, bozza: object, manda: (dati: object, parole: string, posto: HTMLElement, sbaglio: (testo: string) => void) => void }} aiuti
 *   `bozza`: what she has typed, kept by the caller; `manda`: sends it after the few seconds to think again
 */
export function moduloRisposta(r, { offerte = [], commissione = false }, { el, campo, tx, testi, bozza, manda }) {
  const ora = Date.now();
  bozza.quadri ??= {};
  const piu = offerte.length > 1;
  const errore = el('p', { class: 'posta__errore', role: 'alert' });
  let avvisata = false; // a question left without an answer is said once

  /** One of a few ways, a line each. */
  const radio = (nome, valori, scelto, etichetta, cambia) =>
    valori.map((valore) => {
      const input = el('input', { type: 'radio', name: nome, value: String(valore), onchange: () => cambia(valore) });
      input.checked = valore === scelto;
      return el('label', { class: 'posta__scelta' }, input, el('span', {}, etichetta(valore)));
    });

  const testo = campo('', { valore: bozza.testo ?? '', righe: 3, max: TESTO_MAX, oninput: (e) => (bozza.testo = e.target.value) });
  const invia = el('button', { type: 'submit', class: 'posta__pulsante' }, tx('manda', { nome: r.nome }));
  const nota = el('p', { class: 'posta__meta' }, tx(r.conAccount ? 'manda.nota' : 'manda.nota_email', { nome: r.nome }));
  const consegna = sceltaConsegna((bozza.consegna ??= {}));
  const fondo = el('div', { class: 'posta__blocco' }, consegna.nodo, testo.nodo, errore, el('div', { class: 'posta__azioni' }, invia), nota);

  /**
   * How it is delivered and what the buyer pays for it (D401). The cost starts from the
   * estimate of what she is giving a price to, or from what she said before, and is hers to correct.
   */
  function sceltaConsegna(salvata) {
    const cose = commissione ? [r.commissione] : offerte;
    const detta = cose.find((o) => o.consegna_modo);
    const primaDi = (modo, costo) => (modo !== 'spedizione' ? modo : detta && !(costo > 0) ? 'compresa' : 'pagata');
    salvata.scelta ??= primaDi(detta?.consegna_modo ?? r.commissione?.modo ?? 'spedizione', somma(cose.map((o) => o.spedizione_eur)));
    let prezzate = [];
    const costo = campo(tx('consegna.costo'), {
      valore: '',
      oninput: (e) => {
        salvata.costo = e.target.value;
        riassumi();
      },
    });
    const stima = el('p', { class: 'posta__meta' });
    const conto = el('p', { 'aria-live': 'polite' });
    const nodo = el(
      'fieldset',
      { class: 'posta__scelte', 'data-consegna': true },
      el('legend', {}, tx('consegna')),
      radio(`posta-consegna-${++numero}`, CONSEGNE, salvata.scelta, (v) => tx(`consegna.${v}`, { nome: r.nome }), (v) => {
        salvata.scelta = v;
        mostra();
        if (v === 'pagata') costo.input.focus();
      }),
      r.vicino ? el('p', { class: 'posta__meta' }, tx('consegna.vicino', { nome: r.nome })) : null,
      stima,
      costo.nodo,
      conto,
    );
    const conCosto = () => salvata.scelta === 'pagata';
    const leggiCosto = () => (conCosto() ? leggiImporto(costo.input.value) : 0);

    function riassumi() {
      costo.sbaglio('');
      const prezzi = prezzate.map((p) => p.prezzo);
      const cifra = leggiCosto();
      const pronto = prezzi.every((p) => p > 0) && cifra !== null;
      const importi = pronto && { nome: r.nome, prezzo: formattaEuro(somma(prezzi)), costo: formattaEuro(cifra), totale: formattaEuro(totaleDi({ importo_eur: somma(prezzi), spedizione_eur: cifra })) };
      conto.textContent = pronto ? tx(conCosto() ? 'consegna.conto' : 'consegna.conto_solo', importi) : '';
    }
    function mostra(nuove = prezzate) {
      prezzate = nuove;
      nodo.hidden = prezzate.length === 0;
      costo.nodo.hidden = !conCosto();
      const stime = prezzate.map((p) => p.cosa.stimaSpedizione);
      const intera = stime.length > 0 && stime.every(Boolean);
      stima.hidden = salvata.scelta !== 'pagata' && salvata.scelta !== 'compresa';
      stima.textContent = intera
        ? [tx(stime.length > 1 ? 'consegna.stima_pacchi' : 'consegna.stima', { costo: formattaEuro(somma(stime.map((s) => s.costo_eur))), kg: stime.reduce((tot, s) => tot + s.kg, 0), pacchi: stime.length }), r.costiProvvisori ? tx('consegna.prova') : ''].filter(Boolean).join(' ')
        : tx('consegna.stima_no');
      if (salvata.costo === undefined) {
        const prima = somma(prezzate.map((p) => p.cosa.spedizione_eur));
        const proposto = prima > 0 ? prima : intera ? somma(stime.map((s) => s.costo_eur)) : null;
        costo.input.value = proposto === null ? '' : String(proposto).replace('.', ',');
      } else costo.input.value = salvata.costo;
      riassumi();
    }
    return {
      nodo,
      mostra,
      riassumi,
      leggi: () => (nodo.hidden ? null : { modo: ['pagata', 'compresa'].includes(salvata.scelta) ? 'spedizione' : salvata.scelta, spedizione_eur: leggiCosto() }),
      /** She said the buyer pays it, and not how much. */
      controlla() {
        if (nodo.hidden || !conCosto() || leggiCosto() > 0) return true;
        costo.sbaglio(tx('errore.costo'));
        costo.input.focus();
        return false;
      },
    };
  }

  /** The choices for one painting or the commission; `salvata`: her draft for it; `intero`: what "Accetto" is worth. */
  function scelta(valori, etichette, salvata, { legenda, intero, aiutoImporto = '' }) {
    if (valori.length === 0) return null;
    const importo = campo(tx('campo.importo'), { valore: salvata.importo ?? '', aiuto: aiutoImporto, oninput: (e) => {
      salvata.importo = e.target.value;
      prezza();
    } });
    if (!valori.includes(salvata.scelta)) salvata.scelta = null;
    importo.nodo.hidden = salvata.scelta !== 'controproposta';
    const nome = `posta-scelta-${++numero}`;
    const scritte = {};
    const tasti = valori.map((valore) => {
      const input = el('input', {
        type: 'radio',
        name: nome,
        value: valore,
        onchange: () => {
          salvata.scelta = valore;
          importo.nodo.hidden = valore !== 'controproposta';
          aggiorna();
          if (valore === 'controproposta') importo.input.focus();
        },
      });
      input.checked = valore === salvata.scelta;
      return el('label', { class: 'posta__tasto' }, input, (scritte[valore] = el('span', {}, etichette[valore])));
    });
    return {
      importo,
      scritte,
      prezzo: () => (salvata.scelta === 'accettata' ? Number(intero()) : leggiImporto(importo.input.value)),
      nodo: el('fieldset', { class: 'posta__decidi' }, el('legend', { class: 'posta__invisibile' }, legenda), el('div', { class: 'posta__tasti' }, tasti), importo.nodo),
      leggi: () => ({ risposta: salvata.scelta, importo_eur: salvata.scelta === 'controproposta' ? leggiImporto(importo.input.value) : null }),
    };
  }

  const schede = offerte.map((o) => {
    const salvata = (bozza.quadri[o.id] ??= {});
    const aperta = domandaAperta(o);
    const valori = sceltePerOfferta(o, ora).filter((s) => DECISIONI.includes(s));
    const sc = (chiave, valoriTesto) => componi(testi[`sconti.prezzo.area.${chiave}`], valoriTesto);
    const sconto = o.sconto;
    const regala = r.regalo?.offerta === o.id && valori.includes('accettata');
    const accetta = () => (regala && salvata.sconto ? prezzoScontato(o.prezzo_eur, salvata.sconto) : o.offerta_eur);
    const propone = scelta(valori, Object.fromEntries(valori.map((s) => [s, tx(`scelta.${s}`, { importo: formattaEuro(o.offerta_eur) })])), salvata, {
      legenda: tx('scelta.quadro', { titolo: o.titolo }),
      intero: accetta,
      aiutoImporto: sconto ? sc('proposta') : '',
    });
    // Up to 15% she can add to it herself, before they pay (D402).
    const scriviAccetta = () => propone && (propone.scritte.accettata.textContent = tx('scelta.accettata', { importo: formattaEuro(accetta()) }));
    const regalo = regala
      ? el(
          'fieldset',
          { class: 'posta__scelte', 'data-regalo': true },
          el('legend', {}, sc('regalo')),
          radio(`posta-sconto-${++numero}`, [0, ...r.regalo.percenti], salvata.sconto ?? 0, (p) => (p > 0 ? sc('regalo.fino', { percento: String(p), totale: formattaEuro(prezzoScontato(o.prezzo_eur, p)) }) : sconto ? sc('regalo.suo', { percento: String(sconto.percento), totale: formattaEuro(o.offerta_eur) }) : sc('regalo.niente')), (p) => {
            salvata.sconto = p || null;
            scriviAccetta();
            prezza();
          }),
        )
      : null;
    if (regalo) scriviAccetta();
    // With several paintings each question has its own answer; with one, the message is the answer.
    const parole = piu && aperta ? campo(tx('campo.domanda'), { valore: salvata.parole ?? '', righe: 2, max: TESTO_QUADRO_MAX, oninput: (e) => (salvata.parole = e.target.value) }) : null;
    const intero = Number(o.prezzo_eur) > 0 ? formattaEuro(o.prezzo_eur) : null;
    const cifra = importoScontato(sconto, o.offerta_eur)
      ? sc('offerta', { importo: formattaEuro(o.offerta_eur) })
      : !o.offerta_eur
        ? tx('offerta_no')
        : Number(o.offerta_eur) === Number(o.prezzo_eur)
          ? tx('offerta_piena', { importo: intero })
          : tx('offerta', { importo: formattaEuro(o.offerta_eur) });
    const vincolo = valori.length > 0 ? o.altre.vincolo : null;
    const inAttesa = valori.length > 0 ? o.altre.inAttesa : 0;
    const nodo = el(
      'div',
      { class: piu ? 'posta__scheda' : 'posta__blocco' },
      piu ? el('h4', {}, o.titolo) : null,
      o.stato === 'inviata' ? el('p', {}, el('strong', {}, cifra), intero && Number(o.offerta_eur) !== Number(o.prezzo_eur) ? ` ${tx('prezzo', { importo: intero })}` : null) : null,
      o.stato === 'inviata' && sconto ? el('p', { class: 'posta__meta', 'data-sconto': true }, sc('dettaglio', { percento: String(sconto.percento), sconto: formattaEuro(sconto.sconto_eur), motivi: sconto.tipi.map((t) => sc(`tipo.${t}`)).join(', ') })) : null,
      o.stato === 'inviata' && sconto?.guarda ? el('p', { class: 'posta__domanda', 'data-sconto-guarda': true }, sc('guarda')) : null,
      aperta ? el('div', { class: 'posta__domanda' }, el('p', { class: 'posta__meta' }, tx('domanda')), el('p', { class: 'posta__scritto' }, o.domanda)) : null,
      vincolo ? el('p', {}, tx(`altri.${vincolo}`, { fino: momento(o.altre.fino) }), o.altre.richiesta ? [' ', el('a', { href: `#acquisto/${o.altre.richiesta}` }, tx('altri.vedi'))] : null) : null,
      inAttesa > 0 ? el('p', { class: 'posta__meta' }, inAttesa === 1 ? tx('altri.attesa_una') : tx('altri.attesa', { n: inAttesa })) : null,
      propone?.nodo,
      regalo,
      parole?.nodo,
    );
    return { offerta: o, nodo, propone, regalo, parole, aperta };
  });

  const c = r.commissione;
  const perCommissione = commissione
    ? scelta(
        RISPOSTE_POSSIBILI[c.stato].filter((s) => DECISIONI.includes(s)),
        { accettata: tx('scelta.accettata', { importo: formattaEuro(c.stima_eur) }), controproposta: tx('scelta.controproposta'), rifiutata: tx('scelta.rifiutata') },
        (bozza.commissione ??= {}),
        { legenda: tx('scelta.commissione'), intero: () => c.stima_eur },
      )
    : null;

  const scelte = () => [...schede.map((s) => s.propone), perCommissione].filter(Boolean).map((p) => p.leggi().risposta);
  const domandaSola = !piu && Boolean(schede[0]?.aperta);
  const decide = schede.some((s) => s.propone) || Boolean(perCommissione);

  /** What she is giving a price to, with that price. */
  function prezza() {
    const con = [...schede.filter((s) => s.propone).map((s) => [s.offerta, s.propone]), ...(perCommissione ? [[c, perCommissione]] : [])];
    consegna.mostra(con.filter(([, p]) => conConsegna(p.leggi().risposta)).map(([cosa, p]) => ({ cosa, prezzo: p.prezzo() })));
  }

  /** The field for her words: it comes with a choice, and says what it is for. */
  function aggiorna() {
    const fatte = scelte().filter(Boolean);
    for (const s of schede) if (s.regalo) s.regalo.hidden = s.propone.leggi().risposta !== 'accettata';
    prezza();
    fondo.hidden = decide && fatte.length === 0 && !schede.some((s) => s.aperta);
    testo.etichetta(domandaSola ? tx('campo.domanda') : fatte.includes('rifiutata') ? tx('campo.motivo', { nome: r.nome }) : tx(decide ? 'campo.testo' : 'campo.testo_messaggio', { nome: r.nome }));
    testo.sbaglio('');
    errore.textContent = '';
  }

  function leggi() {
    const parole = testo.input.value.trim() || null;
    const esiti = schede.flatMap(({ offerta, propone, regalo, parole: sue, aperta }) => {
      const { risposta, importo_eur } = propone?.leggi() ?? { risposta: null, importo_eur: null };
      const dette = sue?.input.value.trim() || null;
      if (risposta) return [{ offerta: offerta.id, risposta, importo_eur, testo: dette, ...(regalo && risposta === 'accettata' && bozza.quadri[offerta.id].sconto ? { sconto: bozza.quadri[offerta.id].sconto } : {}) }];
      // Words without a decision answer the question and leave the rest as it is (D252).
      return aperta && (dette || (domandaSola && parole)) ? [{ offerta: offerta.id, risposta: 'chiarimento', importo_eur: null, testo: dette }] : [];
    });
    return { tipo: r.tipo, richiesta: r.id, testo: parole, esiti, consegna: consegna.leggi(), ...(perCommissione?.leggi() ?? { risposta: null, importo_eur: null }) };
  }

  /** Shows what is wrong next to its field; true when the answer can go. */
  function controlla(dati) {
    aggiorna();
    for (const s of [...schede.map((x) => x.propone), perCommissione]) s?.importo.sbaglio('');
    const conCosto = consegna.controlla();
    const { errore: parola, offerta } = controllaRisposta({ id: crypto.randomUUID(), ...dati });
    if (parola === 'importo') {
      const dove = (offerta ? schede.find((s) => s.offerta.id === offerta).propone : perCommissione).importo;
      dove.sbaglio(tx('errore.importo'));
      dove.input.focus();
      return false;
    }
    if (!conCosto) return false;
    if (parola) {
      testo.sbaglio(tx({ testo: 'errore.testo_motivo', vuota: decide ? 'errore.vuota' : 'errore.testo_messaggio' }[parola] ?? `errore.${parola}`));
      testo.input.focus();
      return false;
    }
    const muta = dati.testo ? null : schede.find((s) => s.aperta && dati.esiti.some((e) => e.offerta === s.offerta.id && !e.testo));
    if (muta && !avvisata) {
      avvisata = true;
      const dove = muta.parole ?? testo;
      dove.sbaglio(tx('errore.domanda'));
      dove.input.focus();
      return false;
    }
    return true;
  }

  const modulo = el(
    'form',
    {
      class: 'posta__blocco',
      novalidate: true,
      onsubmit: (e) => {
        e.preventDefault();
        const dati = leggi();
        if (controlla(dati)) manda(dati, tx('sospeso.risposta', { nome: r.nome }), modulo, (parole) => {
          errore.textContent = parole;
          invia.focus();
        });
      },
    },
    schede.map((s) => s.nodo),
    perCommissione?.nodo,
    fondo,
  );
  aggiorna();
  return { nodo: modulo, scrivi: () => testo.input.focus() };
}
