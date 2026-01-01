// Marina's inbox in the browser (0.7-T2, D247–D253, ADR-015): the purchases, each
// with its journey and the one thing to do next (0.9.1-T5, D388, tappe.mjs), the messages, one
// request at a time (`#acquisto/<id>`, so the phone's back button returns to the
// list). An open request is the journey, the one thing to do with its button, what they
// told each other, and the rest in closed lines (0.9.1-T8, D396). What they told each other
// is a chat (0.9.1-T12, D410, chat-client.mjs) when the customer has an account; the others
// are answered by email. A message from "Contatti" is a support ticket, closed when done. Every press that emails
// the customer waits a few seconds first (ripensamento-client.mjs). The answer's form is
// risposta-artista-client.mjs, the delivery spedizione-artista-client.mjs, the rules
// posta.mjs, shared with the Worker. Everything a visitor wrote enters the page as text,
// never as HTML.
import { sessioneSalvata, tokenAccesso, utenteNoto, utenteSalvato } from './account-client.mjs';
import { componi } from './account.mjs';
import { ErroreArea, apiArtista, areaAperta } from './area-artista-client.mjs';
import { creaChat } from './chat-client.mjs';
import { testoLuogo } from './indirizzo.mjs';
import { domandaAperta, pagamentoDaControllare, riservata, statoOfferta } from './offerte.mjs';
import { TIPI, annullabile, formattaEuro, haScritto, momento, momentoBreve, soloSi, uuidValido } from './posta.mjs';
import { creaRipensamento } from './ripensamento-client.mjs';
import { moduloRisposta } from './risposta-artista-client.mjs';
import { creaConsegna } from './spedizione-artista-client.mjs';
import { somma, totaleDi } from './spedizioni.mjs';
import { TAPPE, acquistiInOrdine, chiaveProssimo, chiaveTappa, percorsoAcquisto, tappaDi } from './tappe.mjs';

/** el('p', { class: 'x', hidden: true, onclick: fn }, 'text', node, …); null children are skipped. */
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

export function initPostaArtista() {
  const root = document.querySelector('[data-posta]');
  if (!root) return;
  const testi = JSON.parse(root.dataset.postaTestiArea);
  const tx = (chiave, valori) => componi(testi[`area.posta.${chiave}`] ?? '', valori);
  const q = (nome) => root.querySelector(`[data-posta-${nome}]`);
  const vistaElenco = q('elenco-vista');
  const dettaglio = q('dettaglio');
  const avviso = q('esito');

  let voci = [];
  let consegne = [];
  let troncata = false;
  /** `acquisti`, `messaggi` or `archivio`; a reload may keep the choice. */
  let dove = root.querySelector('input[name="posta-dove"]:checked')?.value ?? 'acquisti';
  let giro = 0; // the newest load wins
  let immagini = []; // object URLs to release
  /** What she has typed, per request, kept while the page is open. */
  const bozze = new Map();
  const chiaveBozza = (r) => `${r.tipo}/${r.id}`;
  function bozzaDi(r) {
    const chiave = chiaveBozza(r);
    if (!bozze.has(chiave)) bozze.set(chiave, {});
    return bozze.get(chiave);
  }

  /** The chat on screen, kept when its request is drawn again: { chiave, chat, senzaApertura }. */
  let conversazione = null;
  /** The open request as it was drawn, to draw it again only when it changed. */
  let aspetto = null;
  let salvo = 0; // changes on their way to the site

  const ripensamento = creaRipensamento({ el, tx });
  // A page that is closing has no time to look for the token: it is ready before the wait ends.
  let gettone = null;
  function conAttesa(cosa) {
    gettone = null;
    tokenAccesso().then((token) => (gettone = token));
    ripensamento.avvia(cosa);
  }

  function avvisa(testo, { errore = false, focus = false } = {}) {
    avviso.textContent = testo;
    avviso.dataset.tono = errore ? 'errore' : 'info';
    if (focus) avviso.focus();
  }
  const testoErrore = (errore) =>
    errore instanceof ErroreArea && errore.errore === 'non_trovata' ? tx('errore.non_trovata') : tx('errore.rete');

  // ---- The list ----

  const segno = (testo, tipo) => el('span', { class: `posta__segno${tipo ? ` posta__segno--${tipo}` : ''}` }, testo);

  function voce(v) {
    const nuova = v.posta === 'nuova' || v.posta === 'aggiornata';
    return el(
      'li',
      {},
      el(
        'a',
        { href: `#${v.tipo}/${v.id}`, class: `posta__voce${nuova ? ' posta__voce--nuova' : ''}` },
        el('span', { class: 'posta__nome' }, v.nome),
        el('span', { class: 'posta__quando', title: momento(v.data) }, momentoBreve(v.data, Date.now())),
        el('span', { class: 'posta__meta posta__sintesi' }, [tx(`uno.${v.tipo}`), v.sintesi].filter(Boolean).join(' · ')),
        el(
          'span',
          { class: 'posta__segni' },
          segno(tx(`stato.${v.posta.replaceAll('-', '_')}`), nuova ? 'nuova' : v.posta === 'risposta' ? 'fatto' : ''),
          v.domande > 0 ? segno(v.domande === 1 ? tx('domanda_una') : tx('domande', { n: v.domande }), 'domanda') : null,
          v.pagamento ? segno(tx('pagamento'), 'domanda') : null,
          v.scritto ? segno(tx('scritto'), 'domanda') : null,
          v.emailFerma ? segno(tx('email_ferma'), 'nuova') : null,
        ),
      ),
    );
  }

  /** The five steps of what is at the same point; said in one sentence to a screen reader. */
  function tracciato(g) {
    const nomi = TAPPE.map((t) => tx(`tappa.${chiaveTappa(t, g.modo)}`));
    const adesso = g.tappa < TAPPE.length ? tx('tappa.adesso', { n: g.tappa + 1, su: TAPPE.length, tappa: nomi[g.tappa] }) : tx('tappa.finito');
    return el(
      'div',
      {},
      el('span', { class: 'posta__invisibile' }, adesso),
      el(
        'ol',
        { class: 'posta__tappe', 'data-chi': g.chi ?? 'fine', 'aria-hidden': 'true' },
        nomi.map((nome, i) => el('li', { 'data-tappa': i < g.tappa ? 'fatta' : i === g.tappa ? 'ora' : 'dopo' }, nome)),
      ),
    );
  }

  /** The journeys of one request: one, or one for each point its paintings are at. */
  const tracciati = ({ gruppi, chiusi }) => [
    gruppi.map((g) => el('div', { class: 'posta__tratto' }, gruppi.length > 1 || chiusi.length > 0 ? el('p', { class: 'posta__meta' }, g.titoli.join(', ')) : null, tracciato(g))),
    gruppi.length > 0 ? chiusi.map((c) => el('p', { class: 'posta__meta' }, tx('tappa.chiuso', { titolo: c.titolo, come: tx(`prossimo.${c.cosa}`) }))) : null,
  ];

  /** What comes next, naming the paintings when the others are elsewhere. */
  function frase({ prossimo, gruppi }) {
    const come = tx(`prossimo.${chiaveProssimo(prossimo)}`);
    const titoli = gruppi.length > 1 ? (gruppi.find((g) => g.cosa === prossimo.cosa)?.titoli ?? []) : [];
    return titoli.length > 0 ? tx('tappa.chiuso', { titolo: titoli.join(', '), come }) : come;
  }
  const azione = (p) => tx(`prossimo.${chiaveProssimo(p)}.azione`);
  /** One purchase: who, what, where it is and the one thing to do. */
  function acquisto(v) {
    const { prossimo, gruppi } = v.percorso;
    const nuova = v.posta === 'nuova' || v.posta === 'aggiornata';
    const importo = formattaEuro(gruppi.reduce((somma, g) => somma + g.importo, 0) || null);
    const altro = [
      nuova ? segno(tx(`stato.${v.posta}`), 'nuova') : null,
      v.scritto && prossimo.cosa !== 'scritto' ? segno(tx('scritto'), 'domanda') : null,
      v.domande > 0 && prossimo.cosa !== 'domanda' ? segno(v.domande === 1 ? tx('domanda_una') : tx('domande', { n: v.domande }), 'domanda') : null,
      v.emailFerma && prossimo.cosa !== 'email_ferma' ? segno(tx('email_ferma'), 'nuova') : null,
    ].filter(Boolean);
    return el(
      'li',
      {},
      el(
        'a',
        { href: `#${v.tipo}/${v.id}`, class: `posta__voce posta__acquisto${nuova ? ' posta__voce--nuova' : ''}`, 'data-prossimo': prossimo.cosa },
        el('span', { class: 'posta__nome' }, v.nome),
        el('span', { class: 'posta__quando', title: momento(v.data) }, momentoBreve(v.data, Date.now())),
        el('span', { class: 'posta__meta' }, [v.tipo === 'commissione' ? tx('uno.commissione') : null, v.sintesi, importo, v.luogo ? testoLuogo(v.luogo) : null].filter(Boolean).join(' · ')),
        altro.length > 0 ? el('span', { class: 'posta__segni' }, altro) : null,
        tracciati(v.percorso),
        el('span', { class: 'posta__prossimo' }, el('strong', {}, frase(v.percorso)), prossimo.chi ? el('span', { class: `posta__fai${prossimo.chi === 'te' ? '' : ' posta__fai--piano'}` }, azione(prossimo)) : null),
      ),
    );
  }

  const elencoDi = (righe) => el('ul', { class: 'posta__elenco' }, righe);
  const parte = (titolo, contenuto) => el('section', { class: 'posta__parte' }, el('h3', {}, titolo), contenuto);
  const conta = (chiave, n) => `${tx(chiave)}${n > 0 ? ` (${n})` : ''}`;

  function disegnaElenco() {
    const messaggi = voci.filter((v) => v.tipo === 'messaggio');
    const { te, cliente, conclusi } = acquistiInOrdine({ voci, consegne: dove === 'archivio' ? [] : consegne }, Date.now());
    const acquisti = [...te, ...cliente, ...conclusi];
    const parti = [];
    if (dove === 'messaggi' && messaggi.length > 0) parti.push(elencoDi(messaggi.map(voce)));
    if (dove === 'acquisti' && acquisti.length > 0) {
      parti.push(parte(conta('parte.te', te.length), te.length > 0 ? elencoDi(te.map(acquisto)) : el('p', {}, tx('parte.te_niente'))));
      if (cliente.length > 0) parti.push(parte(conta('parte.cliente', cliente.length), elencoDi(cliente.map(acquisto))));
      if (conclusi.length > 0) parti.push(el('details', { class: 'posta__parte' }, el('summary', {}, el('h3', {}, conta('parte.conclusi', conclusi.length))), elencoDi(conclusi.map(acquisto))));
    }
    // Drawn again under her: what was open and in hand stays so.
    const conclusiAperti = q('lista').querySelector('details')?.open;
    const inMano = document.activeElement?.closest?.('[data-posta-lista] a')?.getAttribute('href');
    if (dove === 'archivio') {
      if (acquisti.length > 0) parti.push(parte(tx('acquisti'), elencoDi(acquisti.map(acquisto))));
      if (messaggi.length > 0) parti.push(parte(tx('messaggi'), elencoDi(messaggi.map(voce))));
    } else {
      // How many wait for her, on each tab; the archive leaves them as they were.
      const aspettano = { acquisti: te.length, messaggi: messaggi.filter((v) => v.posta !== 'risposta' || v.emailFerma).length };
      for (const [nome, n] of Object.entries(aspettano)) root.querySelector(`[data-posta-quanti="${nome}"]`).textContent = n > 0 ? String(n) : '';
    }
    q('lista').replaceChildren(...parti);
    if (conclusiAperti && q('lista').querySelector('details')) q('lista').querySelector('details').open = true;
    if (inMano) q('lista').querySelector(`a[href="${CSS.escape(inMano)}"]`)?.focus({ preventScroll: true });
    q('vuota').textContent = tx({ acquisti: 'vuota.acquisti', messaggi: 'vuota', archivio: 'archivio_vuoto' }[dove]);
    q('vuota').hidden = parti.length > 0;
    q('troncata').hidden = !troncata;
    q('elenco-titolo').textContent = tx(dove);
  }

  async function mostraElenco({ focus = false } = {}) {
    const mio = ++giro;
    dettaglio.hidden = true;
    vistaElenco.hidden = false;
    svuotaDettaglio();
    if (voci.length === 0) {
      q('vuota').textContent = tx('carico');
      q('vuota').hidden = false;
    }
    if (focus) q('elenco-titolo').focus();
    try {
      const dati = await apiArtista(`posta${dove === 'archivio' ? '?archivio=1' : ''}`);
      if (mio !== giro) return;
      ({ voci, troncata, consegne } = dati);
      disegnaElenco();
    } catch (errore) {
      if (mio !== giro) return;
      disegnaElenco();
      q('vuota').hidden = true;
      avvisa(testoErrore(errore), { errore: true });
    }
  }

  /** While the list is in view it is read again every minute, and when she comes back to it. */
  async function rinfresca() {
    if (document.hidden || vistaElenco.hidden || !sessioneSalvata()) return;
    const mio = giro;
    const dati = await apiArtista(`posta${dove === 'archivio' ? '?archivio=1' : ''}`).catch(() => null);
    if (!dati || mio !== giro || JSON.stringify([dati.voci, dati.consegne]) === JSON.stringify([voci, consegne])) return;
    ({ voci, troncata, consegne } = dati);
    disegnaElenco();
  }

  // ---- One request ----

  function svuotaDettaglio() {
    conversazione?.chat.ferma();
    conversazione = null;
    aspetto = null;
    immagini.forEach((u) => URL.revokeObjectURL(u));
    immagini = [];
    dettaglio.replaceChildren();
  }

  const torna = () => el('a', { href: '#', class: 'posta__link' }, tx('indietro'));
  const pulsante = (testo, onclick, secondario = false) => el('button', { type: 'button', class: `posta__pulsante${secondario ? ' posta__pulsante--secondario' : ''}`, onclick }, testo);

  /** A line of "Altro": closed until she needs it. */
  const riga = (titolo, contenuto) => (contenuto ? el('details', { class: 'posta__riga' }, el('summary', {}, titolo), contenuto) : null);
  function apriRiga(nodo) {
    nodo.open = true;
    nodo.scrollIntoView({ block: 'center' });
  }

  /** What is bought in the open request, as its journey (tappe.mjs) and its delivery read it. */
  function coseDi(r) {
    const c = r.commissione;
    if (c) return [{ ...c, id: null, titolo: null, importo_eur: totaleDi({ ...c, importo_eur: c.importo_eur ?? c.stima_eur }), modo: c.spedizione?.modo ?? c.modo, passo: c.spedizione?.stato ?? null }];
    return (r.offerte ?? []).map((o) => ({ ...o, concordato: o.importo_eur, importo_eur: totaleDi({ ...o, importo_eur: o.importo_eur ?? o.offerta_eur ?? o.prezzo_eur }), domanda: domandaAperta(o), modo: o.spedizione?.modo ?? o.consegna_modo ?? 'spedizione', passo: o.spedizione?.stato ?? null }));
  }

  /**
   * One change that is stored: the page then says how it went and shows the request as it
   * is now. Answers null, or in words why it was not stored; the same change keeps its id,
   * so pressing again after a lost connection counts once.
   */
  const chiamate = new Map();
  async function registra(r, percorso, dati, { fatto, prefisso = 'area.posta.' }) {
    const mio = giro;
    const token = gettone;
    gettone = null;
    const impronta = JSON.stringify([percorso, dati]);
    if (!chiamate.has(impronta)) chiamate.set(impronta, crypto.randomUUID());
    // She may have gone back to the list meanwhile: say it there, open nothing.
    const mostraDopo = async () => {
      if (mio === giro) await mostraRichiesta(r.tipo, r.id, { focus: false });
      else if (dettaglio.hidden) await mostraElenco();
    };
    salvo++;
    try {
      const esito = await apiArtista(percorso, { method: 'POST', body: { id: chiamate.get(impronta), ...dati }, keepalive: true, token });
      chiamate.delete(impronta);
      const { parole, errore } = fatto(esito);
      await mostraDopo();
      avvisa(parole, { errore, focus: mio === giro - 1 });
      return null;
    } catch (sbaglio) {
      const parola = sbaglio instanceof ErroreArea ? sbaglio.errore : null;
      if (['riservato', 'venduto', 'stato'].includes(parola)) {
        chiamate.delete(impronta);
        const titolo = (r.offerte ?? []).find((o) => o.quadro === sbaglio.quadro)?.titolo;
        await mostraDopo();
        avvisa(tx(`errore.${parola !== 'stato' && !titolo ? 'stato' : parola}`, { titolo }), { errore: true, focus: true });
        return null;
      }
      if (mio !== giro) {
        avvisa(tx('errore.persa', { nome: r.nome }), { errore: true });
        return null;
      }
      // Not reached, or a server error: it may be stored already; the same id makes a retry safe.
      const incerto = !(sbaglio instanceof ErroreArea) || sbaglio.stato === 0 || sbaglio.stato >= 500;
      if (parola === 'non_trovata') return tx('errore.non_trovata');
      return testi[`${prefisso}errore.${incerto ? 'invio' : 'risposta'}`];
    } finally {
      salvo--;
    }
  }

  /** An answer, after the few seconds to think again. */
  function manda(r, dati, parole, posto, sbaglio) {
    conAttesa({
      posto,
      parole,
      sbaglio,
      esegui: () =>
        registra(r, 'posta/rispondi', dati, {
          fatto: (esito) => {
            bozze.delete(chiaveBozza(r));
            const righe = [tx(esito.email ? 'inviata' : 'inviata.email_no', { nome: r.nome })];
            if (esito.avvisi > 0) righe.push(tx(esito.avvisiFermi > 0 ? 'inviata.avvisi_no' : 'inviata.avvisi'));
            if (!esito.vetrina) righe.push(tx('inviata.vetrina_no'));
            return { parole: righe.join(' '), errore: !esito.email || esito.avvisiFermi > 0 || !esito.vetrina };
          },
        }),
    });
  }

  /** A step of the delivery: at once when it is only on the site, after the few seconds when it emails. */
  function mandaPasso(r, dati, posto, sbaglio) {
    const esegui = () =>
      registra(r, 'posta/spedizione', dati, {
        prefisso: 'area.spedizione.',
        fatto: ({ email }) => ({ parole: componi(testi[`area.spedizione.${email === null ? 'fatto' : email ? 'fatto.email' : 'fatto.email_no'}`], { nome: r.nome }), errore: email === false }),
      });
    if (dati.avvisa) return conAttesa({ posto, parole: tx('sospeso.spedizione', { nome: r.nome }), esegui, sbaglio });
    for (const b of posto.querySelectorAll('button')) b.disabled = true;
    return esegui().then((errore) => {
      if (errore === null) return;
      for (const b of posto.querySelectorAll('button')) b.disabled = false;
      sbaglio(errore);
    });
  }

  /**
   * One button about some of the paintings, or the commission; with several and no hint,
   * she ticks which. `premi(quali, posto, sbaglio)`.
   */
  function conQuali(cose, scelte, testo, premi, { secondario = false, altro = null } = {}) {
    const errore = el('p', { class: 'posta__errore', role: 'alert' });
    const caselle = cose.map((o) => {
      const casella = el('input', { type: 'checkbox' });
      casella.checked = scelte.includes(o);
      return casella;
    });
    const posto = el(
      'div',
      { class: 'posta__blocco' },
      cose.length > 1 ? el('fieldset', { class: 'posta__scelte' }, el('legend', {}, tx('quali')), cose.map((o, i) => el('label', { class: 'posta__scelta' }, caselle[i], el('span', {}, `${o.titolo} · ${formattaEuro(o.importo_eur)}`)))) : null,
      errore,
      el(
        'div',
        { class: 'posta__azioni' },
        pulsante(testo, () => {
          const quali = cose.length > 1 ? cose.filter((_, i) => caselle[i].checked) : cose;
          errore.textContent = quali.length === 0 ? testi['area.spedizione.errore.quadri'] : '';
          if (quali.length > 0) premi(quali, posto, (parole) => (errore.textContent = parole));
        }, secondario),
        altro,
      ),
    );
    return posto;
  }

  /** "I soldi sono arrivati": the site says so, the painting is sold, the buyer gets a short email (D397). */
  function confermaPagamento(r, cose, { secondario = false, altro = null } = {}) {
    const pagabili = cose.filter((o) => ['accettata', 'controproposta'].includes(o.stato) && (r.commissione || statoOfferta(o, Date.now()) !== 'scaduta'));
    const dette = pagabili.filter(pagamentoDaControllare);
    const invia = (quali, posto, sbaglio) =>
      manda(
        r,
        { tipo: r.tipo, richiesta: r.id, testo: null, esiti: r.commissione ? [] : quali.map((o) => ({ offerta: o.id, risposta: 'pagata', importo_eur: null, testo: null })), risposta: r.commissione ? 'pagata' : null, importo_eur: null },
        tx('sospeso.pagamento', { nome: r.nome }),
        posto,
        sbaglio,
      );
    return conQuali(pagabili, dette.length > 0 ? dette : pagabili.length === 1 ? pagabili : [], tx('prossimo.pagamento.conferma'), invia, { secondario, altro });
  }

  /** The payment she confirmed by mistake (D398); null once something has left. */
  function togliPagamento(r, cose) {
    const quali = cose.filter(annullabile);
    if (quali.length === 0) return null;
    const togli = (scelte, posto, sbaglio) =>
      conAttesa({
        posto,
        parole: tx('sospeso.annulla_pagamento', { nome: r.nome }),
        sbaglio,
        esegui: () =>
          registra(r, 'posta/annulla', { tipo: r.tipo, richiesta: r.id, offerte: r.commissione ? null : scelte.map((o) => o.id) }, {
            fatto: ({ email, vetrina }) => ({ parole: [tx(email ? 'annullato' : 'annullato.email_no', { nome: r.nome }), vetrina ? '' : tx('inviata.vetrina_no')].join(' ').trim(), errore: !email || !vetrina }),
          }),
      });
    return el('div', { class: 'posta__blocco' }, el('p', {}, tx(r.commissione ? 'annulla.testo_commissione' : 'annulla.testo', { nome: r.nome })), conQuali(quali, quali.length === 1 ? quali : [], tx('annulla.premi'), togli, { secondario: true }));
  }

  /** What the customer wrote after her last answer. */
  function ultimeParole(r) {
    const ultima = Math.max(0, ...r.risposte.filter((a) => a.tipo !== 'superata').map((a) => new Date(a.creato_il).getTime()));
    return r.scritti.filter((s) => new Date(s.creato_il).getTime() > ultima && !soloSi(s));
  }
  const detteDa = (s) => el('div', { class: 'posta__domanda' }, s.scelta ? el('p', {}, el('strong', {}, tx(`scritto.${s.scelta}`))) : null, s.testo ? el('p', { class: 'posta__scritto' }, s.testo) : null);

  /**
   * The one thing to do now, done from here. `scrivi`: goes to the chat, or opens the message form of "Altro";
   * `consegna`: the delivery (spedizione-artista-client.mjs).
   */
  function azioneDi(r, percorso, cose, { modulo, consegna, scrivi, archivio }) {
    const p = percorso.prossimo;
    const ora = Date.now();
    const alPunto = cose.filter((o) => o.stato === 'pagata' && o.modo === p.modo && tappaDi(o, ora).cosa === p.cosa);
    const mandaParole = () => pulsante(tx('scrivi', { nome: r.nome }), scrivi, true);
    const arriva = () => el('p', { class: 'posta__meta' }, consegna.comeArriva(p.modo));
    switch (p.cosa) {
      case 'rispondi':
        return [r.commissione ? riassunto(r.commissione) : null, modulo({ offerte: r.offerte?.filter((o) => o.stato === 'inviata'), commissione: Boolean(r.commissione) })];
      case 'domanda':
        return modulo({ offerte: r.offerte.filter(domandaAperta) });
      case 'scaduta_pagata':
        return r.conAccount ? el('div', { class: 'posta__azioni' }, pulsante(tx('scrivi', { nome: r.nome }), scrivi)) : modulo({});
      case 'scritto': {
        const parole = ultimeParole(r);
        const tenute = cose.filter((o) => ['accettata', 'controproposta'].includes(o.stato) && (r.commissione || statoOfferta(o, ora) !== 'scaduta'));
        // They gave up: closing it needs no words of hers.
        const lascia = parole.at(-1)?.scelta === 'rinuncia' && tenute.length > 0;
        const chiudi = (quali, posto, sbaglio) =>
          manda(
            r,
            { tipo: r.tipo, richiesta: r.id, testo: tx('rinuncia.motivo'), esiti: r.commissione ? [] : quali.map((o) => ({ offerta: o.id, risposta: 'rifiutata', importo_eur: null, testo: null })), risposta: r.commissione ? 'rifiutata' : null, importo_eur: null },
            tx('sospeso.rinuncia', { nome: r.nome }),
            posto,
            sbaglio,
          );
        if (lascia) return [r.conAccount ? null : parole.map(detteDa), conQuali(tenute, tenute, tx('rinuncia.premi'), chiudi, { altro: mandaParole() })];
        if (!r.conAccount) return [parole.map(detteDa), modulo({})];
        return el('div', { class: 'posta__azioni' }, pulsante(tx('chat.rispondi'), scrivi), pulsante(tx('chat.gestita'), (e) => gestita(r, e.currentTarget), true));
      }
      case 'pagamento':
        return confermaPagamento(r, cose, { altro: pulsante(tx('prossimo.pagamento.no'), scrivi, true) });
      case 'attesa':
        return confermaPagamento(r, cose, { secondario: true });
      case 'prepara':
      case 'spedisci':
        return [p.modo === 'spedizione' ? null : arriva(), p.modo === 'ritiro' ? null : consegna.indirizzo(), consegna.avanti(alPunto)];
      case 'viaggio':
        return consegna.avanti(alPunto);
      default:
        return r.posta === 'archiviata' ? null : el('div', { class: 'posta__azioni' }, archivio());
    }
  }

  /** Emails that have not left: said apart, so what comes next stays where it is. */
  function emailFerme(r) {
    const ferme = r.risposte.filter((a) => a.emailFerma);
    if (ferme.length === 0) return null;
    const stato = el('p', { role: 'status', class: 'posta__meta' });
    return el(
      'div',
      { class: 'posta__blocco posta__ferma' },
      el('h3', {}, tx('prossimo.email_ferma')),
      stato,
      el('div', { class: 'posta__azioni' }, pulsante(tx('prossimo.email_ferma.azione'), (e) => rimanda(r, ferme, e.currentTarget, stato), true)),
    );
  }

  /** `allaChat`: opened from the email of a new message. */
  async function mostraRichiesta(tipo, id, { focus = true, allaChat = false } = {}) {
    const mio = ++giro;
    vistaElenco.hidden = true;
    dettaglio.hidden = false;
    // The same request again stays in view until it is read: she may be writing in the chat.
    if (conversazione?.chiave !== `${tipo}/${id}`) {
      svuotaDettaglio();
      dettaglio.append(torna(), el('p', { role: 'status' }, tx('carico')));
    }
    let r;
    try {
      r = await apiArtista('posta/apri', { method: 'POST', body: { tipo, id } });
    } catch (errore) {
      if (mio !== giro) return;
      svuotaDettaglio();
      dettaglio.append(torna());
      avvisa(testoErrore(errore), { errore: true, focus: true });
      return;
    }
    if (mio !== giro) return;
    disegnaRichiesta(r, focus && !allaChat);
    if (allaChat) conversazione?.chat.vai(null);
  }

  /** What decides how an open request is drawn; its pictures have a new address at each reading, and the chat reads its own lines. */
  const aspettoDi = ({ risposte, scritti, ...r }) =>
    JSON.stringify([{ ...r, commissione: r.commissione && { ...r.commissione, foto: null, anteprima: null } }, risposte.some((a) => a.emailFerma), haScritto({ scritti, inviate: risposte, conversazioni: r }), scritti.at(-1)?.scelta]);

  /** The chat saw that the request changed. False when it cannot be drawn again now, because she is in the middle of something. */
  async function rileggi({ tipo, id }) {
    const occupata = () => ripensamento.inCorso() || salvo > 0 || (document.activeElement?.matches('input, textarea, select') && !conversazione?.chat.nodo.contains(document.activeElement));
    if (occupata()) return false;
    const mio = giro;
    const r = await apiArtista('posta/apri', { method: 'POST', body: { tipo, id } }).catch(() => null);
    if (mio !== giro) return true;
    if (!r || occupata()) return false;
    if (aspettoDi(r) === aspetto) return true;
    const aperte = [...dettaglio.querySelectorAll('.posta__riga[open] > summary')].map((s) => s.textContent);
    disegnaRichiesta(r, false);
    for (const s of dettaglio.querySelectorAll('.posta__riga > summary')) if (aperte.includes(s.textContent)) s.parentElement.open = true;
    return true;
  }

  /** "Non serve rispondere": it stops waiting for her (D412). */
  async function gestita(r, pulsante) {
    pulsante.disabled = true;
    try {
      await apiArtista('posta/gestita', { method: 'POST', body: { tipo: r.tipo, id: r.id } });
      await mostraRichiesta(r.tipo, r.id, { focus: false });
      avvisa(tx('chat.gestita_fatto'), { focus: true });
    } catch (errore) {
      pulsante.disabled = false;
      avvisa(testoErrore(errore), { errore: true, focus: true });
    }
  }

  /** What a line of hers decided, in words. */
  function decisione(a) {
    if (a.tipo === 'superata') return [tx('gia.superata', { titoli: a.esiti.map((e) => `«${e.titolo}»`).join(', ') })];
    if (a.tipo === 'richiesta') return a.esiti.flatMap((e) => [`«${e.titolo}»: ${tx(`esito.${e.risposta}`, { importo: formattaEuro(e.importo_eur) })}`, ...(e.testo && !a.corpo ? [e.testo] : [])]);
    return a.tipo === 'messaggio' ? [] : [tx(`esito.${a.tipo}`, { importo: formattaEuro(a.importo_eur) })];
  }

  /** The chat of the open request: the same one while it stays open. */
  function chatDi(r, { senzaApertura }) {
    const chiave = chiaveBozza(r);
    if (conversazione?.chiave === chiave) {
      conversazione.senzaApertura = senzaApertura;
      return conversazione.chat;
    }
    const bozza = bozzaDi(r);
    const questa = { chiave, senzaApertura, chat: null };
    const parole = (testo) => (testo ? el('p', { class: 'chat__testo' }, testo) : null);
    questa.chat = creaChat({
      el,
      tx: (parola) => testi[`chat.${parola}`] ?? '',
      io: 'marina',
      titolo: tx('chat.titolo', { nome: r.nome }),
      nome: (a) => (a.chi === 'cliente' ? r.nome : a.tipo === 'superata' ? tx('gia.sito') : a.autore && a.autore !== utenteNoto()?.nome ? a.autore : testi['chat.tu']),
      disegna: (a) =>
        a.chi === 'cliente'
          ? [a.scelta ? el('p', {}, el('strong', {}, tx(`scritto.${a.scelta}`))) : null, parole(a.testo)]
          : // Until 0.9.1 the whole email was hers and is kept as it left.
            [...(a.tipo ? decisione(a) : []).map(parole), a.corpo ? el('details', {}, el('summary', {}, tx('gia.leggi')), parole(a.corpo)) : parole(a.testo)],
      // The steps of the delivery are in the journey above.
      salta: (a) => a.tipo === 'spedizione' || (a.tipo === 'apertura' && questa.senzaApertura),
      leggi: async (dopo) => {
        const dati = await apiArtista(`posta/chat?${new URLSearchParams({ tipo: r.tipo, id: r.id, ...(dopo ? { dopo } : {}) })}`);
        return { ...dati, righe: dati.righe.map((a) => ({ ...a, data: a.creato_il })) };
      },
      scrivi: (id, testo) => apiArtista('posta/chat', { method: 'POST', body: { id, tipo: r.tipo, richiesta: r.id, testo } }),
      alCambio: () => rileggi(r),
      bozza: (bozza.chat ??= {}),
      vuota: tx('chat.vuota', { nome: r.nome }),
      nota: tx('chat.nota', { nome: r.nome }),
      chiusa: tx(r.tipo === 'messaggio' ? 'chat.chiusa' : 'chat.archiviata', { nome: r.nome }),
    });
    conversazione = questa;
    return questa.chat;
  }

  function disegnaRichiesta(r, focus) {
    aspetto = aspettoDi(r);
    const messaggio = r.tipo === 'messaggio';
    const cose = coseDi(r);
    const percorso = messaggio ? null : percorsoAcquisto({ cose, scritto: haScritto({ scritti: r.scritti, inviate: r.risposte, conversazioni: r }) }, Date.now());
    const p = percorso?.prossimo ?? null;
    const bozza = bozzaDi(r);
    const moduloDi = (chiave, su) => moduloRisposta(r, su, { el, campo, tx, testi, bozza: (bozza[chiave] ??= {}), manda: (...cosa) => manda(r, ...cosa) });
    const consegna = messaggio ? null : creaConsegna(r, cose, { el, campo, segno, testi, registra: (...cosa) => mandaPasso(r, ...cosa) });
    const archivio = () => pulsante(tx(`${r.posta === 'archiviata' ? 'ripristina' : 'archivia'}${messaggio ? '.messaggio' : ''}`), (e) => archivia(r, e.currentTarget), true);

    // Only words, by email: the main thing for a message, otherwise a line of "Altro". With an account they are the chat.
    const daScrivere = r.conAccount ? false : messaggio ? r.posta !== 'risposta' && r.posta !== 'archiviata' : ['scaduta_pagata', 'scritto'].includes(p.cosa) && ultimeParole(r).at(-1)?.scelta !== 'rinuncia';
    const parole = daScrivere || r.conAccount ? null : moduloDi('parole', {});
    const rigaScrivi = parole && riga(tx('scrivi', { nome: r.nome }), parole.nodo);
    const scrivi = () => {
      if (r.conAccount) return chat.scrivi();
      apriRiga(rigaScrivi);
      parole.scrivi();
    };

    // The delivery of what is not the next step, or an address already there.
    const decise = (r.offerte ?? []).filter((o) => ['accettata', 'controproposta'].includes(statoOfferta(o, Date.now())));
    const cambia = decise.length > 0 || ['accettata', 'controproposta'].includes(r.commissione?.stato) ? moduloDi('cambia', { offerte: decise, commissione: Boolean(r.commissione) }).nodo : null;
    const mostrato = p && ['prepara', 'spedisci'].includes(p.cosa) && p.modo !== 'ritiro';
    const parti = consegna ? [mostrato ? null : consegna.indirizzo(), consegna.correggi()].filter(Boolean) : [];

    const altro = [
      r.commissione && p.cosa !== 'rispondi' ? riga(tx('richiesta'), el('div', { class: 'posta__blocco' }, riassunto(r.commissione), tutteLeRisposte(r.commissione))) : null,
      rigaScrivi,
      riga(tx('cambia'), cambia),
      parti.length > 0 ? riga(testi['area.spedizione.titolo'], el('div', { class: 'posta__blocco' }, parti)) : null,
      riga(tx('annulla'), togliPagamento(r, cose)),
      messaggio || (p?.chi === null && r.posta !== 'archiviata') ? null : el('div', { class: 'posta__azioni' }, archivio()),
    ].filter(Boolean);

    const titolo = el('h2', { tabindex: '-1' }, r.nome);
    const totale = percorso ? formattaEuro(percorso.gruppi.reduce((somma, g) => somma + g.importo, 0) || null) : null;
    const cosa = r.commissione ? r.commissione.sintesi : (r.offerte ?? []).map((o) => o.titolo).join(', ');
    // What is shown with the thing to do is not said twice.
    const qui = messaggio ? daScrivere : p.cosa === 'scritto';
    const conMessaggio = messaggio ? daScrivere && r.risposte.length === 0 : p.cosa === 'rispondi' && r.risposte.length === 0;
    const chat = r.conAccount ? chatDi(r, { senzaApertura: conMessaggio }) : null;
    const ritrova = chat?.fuoco();
    const scambio = chat ? el('div', { class: 'posta__blocco' }, chat.nodo) : bloccoScambio(r, { senza: qui ? ultimeParole(r) : [], messaggio: !conMessaggio });
    immagini.forEach((u) => URL.revokeObjectURL(u));
    immagini = [];
    dettaglio.replaceChildren(
      ...[
        torna(),
        el(
          'div',
          { class: 'posta__blocco' },
          titolo,
          messaggio ? null : el('p', {}, el('strong', {}, [cosa, totale].filter(Boolean).join(' · '))),
          messaggio ? null : comeLoDai(cose),
          r.luogo ? el('p', {}, tx('luogo', { luogo: testoLuogo(r.luogo) })) : null,
          el('p', { class: 'posta__meta' }, [r.numero ? tx('numero', { numero: r.numero }) : null, r.tipo === 'acquisto' ? null : tx(`uno.${r.tipo}`), tx('scritta', { data: momento(r.data) })].filter(Boolean).join(' · ')),
          r.accountChiuso ? el('p', { class: 'posta__meta' }, tx('account_chiuso')) : null,
          percorso ? tracciati(percorso) : null,
          messaggio ? el('div', { class: 'posta__azioni' }, archivio()) : null,
        ),
        emailFerme(r),
        messaggio && !daScrivere
          ? null
          : el(
              'div',
              { class: 'posta__blocco posta__adesso', 'data-chi': p ? (p.chi ?? 'fine') : 'te', 'data-prossimo': p?.cosa ?? 'messaggio' },
              el('h3', { class: 'posta__adesso-titolo' }, p ? frase(percorso) : tx('messaggio.rispondi')),
              messaggio && conMessaggio ? el('p', { class: 'posta__scritto' }, r.messaggio) : null,
              p && spiega(r, p, cose) ? el('p', {}, spiega(r, p, cose)) : null,
              !messaggio && conMessaggio && r.messaggio ? el('div', { class: 'posta__domanda' }, el('p', { class: 'posta__scritto' }, r.messaggio)) : null,
              messaggio ? [ultimeParole(r).map(detteDa), moduloDi('parole', {}).nodo] : azioneDi(r, percorso, cose, { modulo: (su) => moduloDi('risposta', su).nodo, consegna, scrivi, archivio }),
            ),
        scambio,
        el('div', { class: 'posta__blocco posta__altro' }, el('h3', {}, tx('altro')), el('p', { class: 'posta__meta' }, el('a', { href: `mailto:${encodeURIComponent(r.email).replaceAll('%40', '@')}` }, r.email)), altro),
      ].filter(Boolean),
    );
    chat?.avvia();
    ritrova?.();
    if (focus) titolo.focus();
  }

  /** How she said she gives it, and what of the total is the shipping (D401); null before her answer. */
  function comeLoDai(cose) {
    const dette = cose.filter((o) => o.consegna_modo && ['accettata', 'controproposta', 'pagata'].includes(o.stato));
    if (dette.length === 0) return null;
    const costo = somma(dette.map((o) => o.spedizione_eur));
    const modi = [...new Set(dette.map((o) => o.modo))];
    return el('p', {}, modi.map((modo) => tx(modo !== 'spedizione' ? `come.${modo}` : costo > 0 ? 'come.pagata' : 'come.compresa', { costo: formattaEuro(costo) })).join(' '));
  }

  /** One sentence under what comes next, when the title is not enough. */
  function spiega(r, p, cose) {
    const pagata = cose.find(pagamentoDaControllare);
    const importo = formattaEuro(cose.filter(pagamentoDaControllare).reduce((somma, o) => somma + Number(o.importo_eur), 0) || null) ?? '';
    const attese = p.cosa === 'attesa' ? cose.filter((o) => ['accettata', 'controproposta'].includes(o.stato) && o.riservata_fino) : [];
    const tenuta = attese.find((o) => riservata(o, Date.now()));
    const righe = [
      tx(`prossimo.${p.cosa}.testo`, { nome: r.nome, importo, ...(pagata ? { data: momento(pagata.pagamento_il), metodo: tx(`metodo.${pagata.pagamento_metodo}`) } : {}) }),
      attese.length > 0 ? tx(tenuta ? 'attesa.riservata' : 'attesa.pagabile', { fino: momento(tenuta ? tenuta.riservata_fino : attese[0].pagabile_fino) }) : '',
    ];
    return righe.filter(Boolean).join(' ');
  }

  async function archivia(r, pulsante) {
    const verso = r.posta !== 'archiviata';
    pulsante.disabled = true;
    try {
      await apiArtista('posta/archivia', { method: 'POST', body: { tipo: r.tipo, id: r.id, archivia: verso } });
      avvisa(tx(`${verso ? 'archiviata' : 'ripristinata'}${r.tipo === 'messaggio' ? '.messaggio' : ''}`));
      location.hash = '';
    } catch (errore) {
      pulsante.disabled = false;
      avvisa(testoErrore(errore), { errore: true, focus: true });
    }
  }

  /** The photo is fetched as data: the page's policy lets no image load from another host. */
  function foto(indirizzo, titolo, apri, mancante) {
    const figura = el('figure', {}, el('figcaption', { class: 'posta__meta' }, titolo));
    if (!indirizzo) {
      figura.append(el('p', {}, mancante));
      return figura;
    }
    const mio = giro;
    fetch(indirizzo)
      .then((res) => (res.ok ? res.blob() : Promise.reject(new Error('foto'))))
      .then((blob) => {
        if (mio !== giro) return;
        const url = URL.createObjectURL(blob);
        immagini.push(url);
        figura.append(el('img', { src: url, alt: titolo }), el('a', { href: url, target: '_blank', class: 'posta__link' }, apri));
      })
      .catch(() => {
        if (mio === giro) figura.append(el('p', {}, tx('commissione.foto_no')));
      });
    return figura;
  }

  // The first line of these two blocks repeats their title, as in the email.
  const senzaTitolo = (testo) => testo.slice(testo.indexOf('\n') + 1);
  const dati = (coppie) => el('dl', { class: 'posta__dati' }, coppie.map(([nome, valore]) => [el('dt', {}, nome), el('dd', { class: 'posta__scritto' }, valore)]));

  /** What she needs to answer a commission: the photo, the preview, the price they saw, the delivery; the rest on request. */
  const riassunto = (c) =>
    el(
      'div',
      { class: 'posta__blocco' },
      el(
        'div',
        { class: 'posta__foto' },
        foto(c.foto, tx('commissione.foto'), tx('commissione.apri_foto'), tx('commissione.foto_no')),
        foto(c.anteprima, tx('commissione.anteprima'), tx('commissione.apri_anteprima'), tx(c.conAnteprima ? 'commissione.foto_no' : 'commissione.anteprima_no')),
      ),
      dati([
        [tx('commissione.stima'), senzaTitolo(c.stima)],
        [tx('commissione.consegna'), c.consegna.replace(/^[^:\n]*: /, '')],
      ]),
      c.stato === 'inviata' ? riga(tx('commissione.risposte'), tutteLeRisposte(c)) : null,
    );
  const tutteLeRisposte = (c) => dati([...c.risposte, ...(c.biglietto ? [[tx('commissione.biglietto'), c.biglietto]] : [])]);

  // ---- What they told each other ----

  /** How many of the last messages show at once; the others open on request. */
  const ULTIMI = 3;

  /**
   * Who said what, for who has no account: the oldest first, as short lines. The steps of the delivery are in the
   * journey above, so they are here only when their email has not left. `senza`: words
   * already shown; `messaggio`: whether the message of the request is here too.
   */
  function bloccoScambio(r, { senza, messaggio }) {
    const mia = (a) =>
      el(
        'li',
        { class: 'posta__detto posta__detto--mio' },
        el('p', { class: 'posta__meta' }, `${a.autore ?? tx('gia.sito')}, ${momentoBreve(a.creato_il, Date.now())}`),
        decisione(a).map((e) => el('p', { class: 'posta__scritto' }, e)),
        // Until 0.9.1 the whole email was hers and is kept as it left.
        a.corpo && a.tipo !== 'spedizione' ? el('details', {}, el('summary', { class: 'posta__link' }, tx('gia.leggi')), el('p', { class: 'posta__scritto' }, a.corpo)) : a.testo ? el('p', { class: 'posta__scritto' }, a.testo) : null,
        a.emailFerma ? el('p', { class: 'posta__errore' }, tx('gia.email_no')) : null,
      );
    const sua = (data, contenuto) => el('li', { class: 'posta__detto', 'data-scritto': true }, el('p', { class: 'posta__meta' }, `${r.nome}, ${momentoBreve(data, Date.now())}`), contenuto);
    const righe = [
      ...(r.messaggio && messaggio ? [[r.data, () => sua(r.data, el('p', { class: 'posta__scritto' }, r.messaggio))]] : []),
      ...r.risposte.filter((a) => a.tipo !== 'spedizione' || a.emailFerma).map((a) => [a.creato_il, () => mia(a)]),
      ...r.scritti.filter((s) => !senza.includes(s)).map((s) => [s.creato_il, () => sua(s.creato_il, [s.scelta ? el('p', {}, el('strong', {}, tx(`scritto.${s.scelta}`))) : null, s.testo ? el('p', { class: 'posta__scritto' }, s.testo) : null])]),
    ].sort(([a], [b]) => new Date(a).getTime() - new Date(b).getTime()).map(([, disegna]) => disegna());
    if (righe.length === 0) return null;
    const prima = righe.length > ULTIMI + 1 ? righe.splice(0, righe.length - ULTIMI) : [];
    return el(
      'div',
      { class: 'posta__blocco' },
      el('h3', {}, tx('gia.scambio')),
      prima.length > 0 ? el('details', {}, el('summary', { class: 'posta__link' }, tx('gia.prima', { n: prima.length })), el('ul', { class: 'posta__detti' }, prima)) : null,
      el('ul', { class: 'posta__detti' }, righe),
    );
  }

  /** The emails that have not left, again; then the request as it is now. */
  async function rimanda(r, ferme, pulsante, stato) {
    const mio = giro;
    pulsante.disabled = true;
    stato.textContent = tx('invio');
    try {
      const esiti = await Promise.all(ferme.map((a) => apiArtista('posta/email', { method: 'POST', body: { risposta: a.id } })));
      const partite = esiti.every((e) => e.email);
      if (partite && mio === giro) {
        await mostraRichiesta(r.tipo, r.id, { focus: false });
        return avvisa(tx('gia.rimandata'), { focus: true });
      }
      stato.textContent = tx(partite ? 'gia.rimandata' : 'gia.rimandata_no');
    } catch (errore) {
      stato.textContent = testoErrore(errore);
    }
    pulsante.disabled = false;
  }

  // ---- A field ----

  let numero = 0;
  /** A labelled text field with its own error line. */
  function campo(etichetta, { valore = '', max, righe = 0, aiuto = null, oninput, ...altri }) {
    const id = `posta-campo-${++numero}`;
    const attributi = { id, 'aria-describedby': `${id}-aiuto ${id}-errore`, oninput, ...altri };
    const input = righe > 0 ? el('textarea', { ...attributi, rows: righe, maxlength: max }) : el('input', { inputmode: 'decimal', autocomplete: 'off', ...attributi, maxlength: max });
    input.value = valore;
    const label = el('label', { for: id }, etichetta);
    const errore = el('p', { class: 'posta__errore', id: `${id}-errore` });
    const nota = el('p', { class: 'posta__meta', id: `${id}-aiuto` }, aiuto);
    return {
      nodo: el('div', { class: 'posta__campo' }, label, input, nota, errore),
      input,
      etichetta: (testo, aiutoNuovo = '') => {
        label.textContent = testo;
        nota.textContent = aiutoNuovo;
      },
      sbaglio: (testo) => {
        errore.textContent = testo;
        if (testo) input.setAttribute('aria-invalid', 'true');
        else input.removeAttribute('aria-invalid');
      },
    };
  }

  // ---- Where we are ----

  function segui({ focus = true } = {}) {
    const [tipo, id, parte] = location.hash.slice(1).split('/');
    if (TIPI.includes(tipo) && uuidValido(id)) {
      avvisa('');
      return mostraRichiesta(tipo, id, { focus, allaChat: parte === 'chat' });
    }
    return mostraElenco({ focus });
  }

  for (const radio of root.querySelectorAll('input[name="posta-dove"]')) {
    radio.addEventListener('change', () => {
      const altraPosta = (dove === 'archivio') !== (radio.value === 'archivio');
      dove = radio.value;
      avvisa('');
      if (!altraPosta) return disegnaElenco();
      voci = [];
      consegne = [];
      q('lista').replaceChildren();
      return mostraElenco();
    });
  }
  q('aggiorna').addEventListener('click', () => {
    avvisa('');
    mostraElenco();
  });

  areaAperta.then(() => {
    window.addEventListener('hashchange', () => {
      // What she pressed is done before anything else is shown, never forgotten.
      ripensamento.subito();
      segui();
    });
    window.addEventListener('pagehide', () => ripensamento.subito());
    document.addEventListener('visibilitychange', () => (document.hidden ? ripensamento.subito() : rinfresca()));
    setInterval(rinfresca, 60 * 1000);
    segui({ focus: false });
    // Signed out, or someone else signed in: nothing of the inbox stays in the page.
    let utente = utenteSalvato();
    window.addEventListener('casa-di-marina:accesso', () => {
      ripensamento.annulla({ focus: false });
      giro++;
      voci = [];
      consegne = [];
      q('lista').replaceChildren();
      for (const n of root.querySelectorAll('[data-posta-quanti]')) n.textContent = '';
      svuotaDettaglio();
      const adesso = utenteSalvato();
      if (adesso && adesso !== utente) bozze.clear();
      utente = adesso ?? utente;
      if (sessioneSalvata()) segui({ focus: false });
    });
  });
}
