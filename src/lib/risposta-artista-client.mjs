// Marina's answer in an open request (0.7-T2, D247, D252; one screen since 0.9.1-T8,
// D396): she picks, writes if she wants, and sends. Nobody edits an email: the site
// writes a short one that leads to the request. Used by posta-client.mjs, which gives
// its helpers.
import { RISPOSTE_POSSIBILI, domandaAperta } from './offerte.mjs';
import { TESTO_MAX, TESTO_QUADRO_MAX, controllaRisposta, formattaEuro, leggiImporto, momento, sceltePerOfferta } from './posta.mjs';
import { importoScontato } from './sconti-prezzo.mjs';
import { componi } from './account.mjs';

/** What she decides here; a payment has its own button. */
const DECISIONI = ['accettata', 'controproposta', 'rifiutata'];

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

  const testo = campo('', { valore: bozza.testo ?? '', righe: 3, max: TESTO_MAX, oninput: (e) => (bozza.testo = e.target.value) });
  const invia = el('button', { type: 'submit', class: 'posta__pulsante' }, tx('manda', { nome: r.nome }));
  const nota = el('p', { class: 'posta__meta' }, tx(r.conAccount ? 'manda.nota' : 'manda.nota_email', { nome: r.nome }));
  const fondo = el('div', { class: 'posta__blocco' }, testo.nodo, errore, el('div', { class: 'posta__azioni' }, invia), nota);

  /** The choices for one painting or the commission; `salvata`: her draft for it. */
  function scelta(valori, etichette, salvata, { legenda, aiutoImporto = '' }) {
    if (valori.length === 0) return null;
    const importo = campo(tx('campo.importo'), { valore: salvata.importo ?? '', aiuto: aiutoImporto, oninput: (e) => (salvata.importo = e.target.value) });
    if (!valori.includes(salvata.scelta)) salvata.scelta = null;
    importo.nodo.hidden = salvata.scelta !== 'controproposta';
    const nome = `posta-scelta-${++numero}`;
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
      return el('label', { class: 'posta__tasto' }, input, el('span', {}, etichette[valore]));
    });
    return {
      importo,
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
    const propone = scelta(valori, Object.fromEntries(valori.map((s) => [s, tx(`scelta.${s}`, { importo: formattaEuro(o.offerta_eur) })])), salvata, {
      legenda: tx('scelta.quadro', { titolo: o.titolo }),
      aiutoImporto: sconto ? sc('proposta') : '',
    });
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
      parole?.nodo,
    );
    return { offerta: o, nodo, propone, parole, aperta };
  });

  const c = r.commissione;
  const perCommissione = commissione
    ? scelta(
        RISPOSTE_POSSIBILI[c.stato].filter((s) => DECISIONI.includes(s)),
        { accettata: tx('scelta.accettata', { importo: formattaEuro(c.stima_eur) }), controproposta: tx('scelta.controproposta'), rifiutata: tx('scelta.rifiutata') },
        (bozza.commissione ??= {}),
        { legenda: tx('scelta.commissione') },
      )
    : null;

  const scelte = () => [...schede.map((s) => s.propone), perCommissione].filter(Boolean).map((p) => p.leggi().risposta);
  const domandaSola = !piu && Boolean(schede[0]?.aperta);
  const decide = schede.some((s) => s.propone) || Boolean(perCommissione);

  /** The field for her words: it comes with a choice, and says what it is for. */
  function aggiorna() {
    const fatte = scelte().filter(Boolean);
    fondo.hidden = decide && fatte.length === 0 && !schede.some((s) => s.aperta);
    testo.etichetta(domandaSola ? tx('campo.domanda') : fatte.includes('rifiutata') ? tx('campo.motivo', { nome: r.nome }) : tx(decide ? 'campo.testo' : 'campo.testo_messaggio', { nome: r.nome }));
    testo.sbaglio('');
    errore.textContent = '';
  }

  function leggi() {
    const parole = testo.input.value.trim() || null;
    const esiti = schede.flatMap(({ offerta, propone, parole: sue, aperta }) => {
      const { risposta, importo_eur } = propone?.leggi() ?? { risposta: null, importo_eur: null };
      const dette = sue?.input.value.trim() || null;
      if (risposta) return [{ offerta: offerta.id, risposta, importo_eur, testo: dette }];
      // Words without a decision answer the question and leave the rest as it is (D252).
      return aperta && (dette || (domandaSola && parole)) ? [{ offerta: offerta.id, risposta: 'chiarimento', importo_eur: null, testo: dette }] : [];
    });
    return { tipo: r.tipo, richiesta: r.id, testo: parole, esiti, ...(perCommissione?.leggi() ?? { risposta: null, importo_eur: null }) };
  }

  /** Shows what is wrong next to its field; true when the answer can go. */
  function controlla(dati) {
    aggiorna();
    for (const s of [...schede.map((x) => x.propone), perCommissione]) s?.importo.sbaglio('');
    const { errore: parola, offerta } = controllaRisposta({ id: crypto.randomUUID(), ...dati });
    if (parola === 'importo') {
      const dove = (offerta ? schede.find((s) => s.offerta.id === offerta).propone : perCommissione).importo;
      dove.sbaglio(tx('errore.importo'));
      dove.input.focus();
      return false;
    }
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
