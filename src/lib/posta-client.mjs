// Marina's inbox in the browser (0.7-T2, D247–D253, ADR-015): the purchases, each
// with its journey and the one thing to do next (0.9.1-T5, D388, tappe.mjs), the messages, one
// request at a time (`#acquisto/<id>`, so the phone's back button returns to the
// list), and the answer: she decides, then edits the email the site prepared
// and sends it; it leaves exactly as she reads it (0.7-T12, D290). The rules are in posta.mjs, the email's words in
// posta-email.mjs, both shared with the Worker. Everything a visitor wrote enters
// the page as text, never as HTML.
import { sessioneSalvata, utenteSalvato } from './account-client.mjs';
import { componi } from './account.mjs';
import { ErroreArea, apiArtista, areaAperta } from './area-artista-client.mjs';
import { RISPOSTE_POSSIBILI, domandaAperta, pagamentoDaControllare, riservata, statoOfferta } from './offerte.mjs';
import { CORPO_MAX, OGGETTO_MAX, TESTO_MAX, TESTO_QUADRO_MAX, TIPI, controllaRisposta, formattaEuro, haScritto, leggiImporto, momento, momentoBreve, sceltePerOfferta, uuidValido } from './posta.mjs';
import { componiRisposta } from './posta-email.mjs';
import { importoScontato } from './sconti-prezzo.mjs';
import { TAPPE, acquistiInOrdine, chiaveProssimo, chiaveTappa, percorsoAcquisto } from './tappe.mjs';
import { bloccoSpedizione } from './spedizione-artista-client.mjs';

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
    if (!bozze.has(chiave)) bozze.set(chiave, { quadri: {}, commissione: {}, testo: '' });
    return bozze.get(chiave);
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
  /** The part of the open request each next step is in; the others start from the top. */
  const PASSO = { pagamento: '/pagamento', attesa: '/pagamento', prepara: '/spedizione', spedisci: '/spedizione', indirizzo: '/spedizione', viaggio: '/spedizione', email_ferma: '/messaggi' };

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
      v.indirizzo === false && prossimo.cosa === 'prepara' && prossimo.modo === 'spedizione' ? segno(testi['area.spedizione.indirizzo.manca'], 'domanda') : null,
    ].filter(Boolean);
    return el(
      'li',
      {},
      el(
        'a',
        { href: `#${v.tipo}/${v.id}${PASSO[prossimo.cosa] ?? ''}`, class: `posta__voce posta__acquisto${nuova ? ' posta__voce--nuova' : ''}`, 'data-prossimo': prossimo.cosa },
        el('span', { class: 'posta__nome' }, v.nome),
        el('span', { class: 'posta__quando', title: momento(v.data) }, momentoBreve(v.data, Date.now())),
        el('span', { class: 'posta__meta' }, [v.tipo === 'commissione' ? tx('uno.commissione') : null, v.sintesi, importo].filter(Boolean).join(' · ')),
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
    if (dove === 'archivio') {
      if (acquisti.length > 0) parti.push(parte(tx('acquisti'), elencoDi(acquisti.map(acquisto))));
      if (messaggi.length > 0) parti.push(parte(tx('messaggi'), elencoDi(messaggi.map(voce))));
    } else {
      // How many wait for her, on each tab; the archive leaves them as they were.
      const aspettano = { acquisti: te.length, messaggi: messaggi.filter((v) => v.posta !== 'risposta' || v.emailFerma).length };
      for (const [nome, n] of Object.entries(aspettano)) root.querySelector(`[data-posta-quanti="${nome}"]`).textContent = n > 0 ? String(n) : '';
    }
    q('lista').replaceChildren(...parti);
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

  // ---- One request ----

  function svuotaDettaglio() {
    immagini.forEach((u) => URL.revokeObjectURL(u));
    immagini = [];
    dettaglio.replaceChildren();
  }

  const torna = () => el('a', { href: '#', class: 'posta__link' }, tx('indietro'));

  /** A part of the open request, closed until it is needed. */
  const sezione = (titolo, contenuto, aperta) => {
    const nodo = el('details', { class: 'posta__blocco posta__sezione' }, el('summary', {}, el('h3', {}, titolo)), contenuto);
    nodo.open = aperta;
    return nodo;
  };
  function apriSezione(nodo) {
    nodo.open = true;
    nodo.querySelector('summary').focus({ preventScroll: true });
    nodo.scrollIntoView({ block: 'start' });
  }

  /** The journey of the open request, from what /posta/apri says. */
  function percorsoDi(r) {
    const cose = r.commissione
      ? [{ ...r.commissione, titolo: null, importo_eur: r.commissione.importo_eur ?? r.commissione.stima_eur, modo: r.commissione.spedizione?.modo ?? r.commissione.modo, passo: r.commissione.spedizione?.stato ?? null }]
      : r.offerte.map((o) => ({ ...o, importo_eur: o.importo_eur ?? o.offerta_eur ?? o.prezzo_eur, domanda: domandaAperta(o), modo: o.spedizione?.modo ?? 'spedizione', passo: o.spedizione?.stato ?? null }));
    return percorsoAcquisto({ cose, indirizzo: Boolean(r.indirizzo), scritto: haScritto({ scritti: r.scritti, inviate: r.risposte }), emailFerma: r.risposte.some((a) => a.emailFerma) }, Date.now());
  }

  /** What to do now, with its button: a payment is confirmed from here, the rest opens the right part. */
  function bloccoProssimo(r, percorso, { modulo, risposta, consegna, messaggi }) {
    const p = percorso.prossimo;
    const pulsante = (testo, onclick, secondario = false) => el('button', { type: 'button', class: `posta__pulsante${secondario ? ' posta__pulsante--secondario' : ''}`, onclick }, testo);
    const conferma = () => {
      risposta.open = true;
      modulo.conferma();
    };
    const scrivi = () => {
      risposta.open = true;
      modulo.scrivi();
    };
    const pagata = [r.commissione, ...(r.offerte ?? [])].find((o) => o && pagamentoDaControllare(o));
    const gruppo = percorso.gruppi.find((g) => g.cosa === p.cosa);
    const importo = formattaEuro(gruppo?.importo || null) ?? '';
    const spiega = tx(`prossimo.${p.cosa}.testo`, { nome: r.nome, importo, ...(pagata ? detto(pagata) : {}), fino: momento(p.fino) });
    const ultimo = haScritto({ scritti: r.scritti, inviate: r.risposte }) ? r.scritti.at(-1) : null;
    const azioni = {
      pagamento: () => [pulsante(tx('prossimo.pagamento.conferma'), conferma), pulsante(tx('prossimo.pagamento.no', { nome: r.nome }), scrivi, true)],
      attesa: () => [pulsante(azione(p), conferma, true)],
      email_ferma: () => [pulsante(azione(p), () => apriSezione(messaggi))],
    }[p.cosa] ?? (() => (!p.chi ? [] : consegna && PASSO[p.cosa] === '/spedizione' ? [pulsante(azione(p), () => apriSezione(consegna), p.chi === 'cliente')] : [pulsante(azione(p), () => apriSezione(risposta))]));
    return el(
      'div',
      { class: 'posta__adesso', 'data-chi': p.chi ?? 'fine', 'data-prossimo': p.cosa },
      el('p', { class: 'posta__meta' }, tx(`adesso.${p.chi ?? 'fine'}`)),
      el('p', { class: 'posta__adesso-titolo' }, frase(percorso)),
      spiega ? el('p', {}, spiega) : null,
      ultimo
        ? el('div', { class: 'posta__domanda' }, ultimo.scelta ? el('p', {}, el('strong', {}, tx(`scritto.${ultimo.scelta}`))) : null, ultimo.testo ? el('p', { class: 'posta__scritto' }, ultimo.testo) : null)
        : null,
      el('div', { class: 'posta__azioni' }, azioni()),
    );
  }

  /** `passo`: from the list or the home, straight to the shipment or to the messages; a payment is at the top. */
  async function mostraRichiesta(tipo, id, { focus = true, passo = null } = {}) {
    const mio = ++giro;
    vistaElenco.hidden = true;
    dettaglio.hidden = false;
    svuotaDettaglio();
    dettaglio.append(torna(), el('p', { role: 'status' }, tx('carico')));
    let r;
    try {
      r = await apiArtista('posta/apri', { method: 'POST', body: { tipo, id } });
    } catch (errore) {
      if (mio !== giro) return;
      dettaglio.replaceChildren(torna());
      avvisa(testoErrore(errore), { errore: true, focus: true });
      return;
    }
    if (mio !== giro) return;
    const percorso = tipo === 'messaggio' ? null : percorsoDi(r);
    const cosa = percorso?.prossimo.cosa ?? 'rispondi';
    const modulo = moduloRisposta(r);
    const spedizione = bloccoSpedizione(r, {
      el,
      campo,
      segno,
      testi,
      fatto: async (parole, errore) => {
        avvisa(parole, { errore, focus: mio === giro });
        if (mio === giro) await mostraRichiesta(r.tipo, r.id, { focus: false });
        else if (dettaglio.hidden) mostraElenco();
      },
      ricarica: async (parole) => {
        avvisa(parole, { errore: true, focus: true });
        if (mio === giro) await mostraRichiesta(r.tipo, r.id, { focus: false });
      },
    });
    const daRispondere = ['rispondi', 'scritto', 'domanda', 'scaduta_pagata'].includes(cosa);
    const parti = {
      modulo,
      richiesta: r.commissione ? sezione(tx('richiesta'), bloccoCommissione(r.commissione), cosa === 'rispondi') : null,
      risposta: sezione(tx(cosa === 'rispondi' ? 'rispondi' : 'rispondi.ancora', { nome: r.nome }), modulo.nodo, daRispondere),
      consegna: spedizione ? sezione(testi['area.spedizione.titolo'], spedizione, PASSO[cosa] === '/spedizione') : null,
      messaggi: r.risposte.length > 0 || r.scritti.length > 0 ? sezione(tx(r.scritti.length > 0 ? 'gia.scambio' : 'gia'), bloccoRisposte(r), ['scritto', 'email_ferma'].includes(cosa)) : null,
    };
    const titolo = el('h2', { tabindex: '-1' }, tx('da', { nome: r.nome }));
    dettaglio.replaceChildren(
      ...[
        torna(),
        el(
          'div',
          { class: 'posta__blocco' },
          titolo,
          el('p', { class: 'posta__meta' }, `${tx(`uno.${tipo}`)} · ${tx('scritta', { data: momento(r.data) })}`),
          el('p', {}, el('a', { href: `mailto:${encodeURIComponent(r.email).replaceAll('%40', '@')}` }, r.email)),
          r.accountChiuso ? el('p', { class: 'posta__meta' }, tx('account_chiuso')) : null,
          r.aggiornata_il ? el('p', {}, tx('aggiornata', { data: momento(r.aggiornata_il) })) : null,
          r.offerte ? el('p', {}, el('strong', {}, [r.offerte.map((o) => o.titolo).join(', '), formattaEuro(percorso.gruppi.reduce((somma, g) => somma + g.importo, 0) || null)].filter(Boolean).join(' · '))) : null,
          percorso ? [tracciati(percorso), bloccoProssimo(r, percorso, parti)] : null,
        ),
        r.messaggio ? el('div', { class: 'posta__blocco' }, el('h3', {}, tx('messaggio')), el('p', { class: 'posta__scritto' }, r.messaggio)) : null,
        // What the next step needs comes first.
        ...(PASSO[cosa] === '/spedizione' ? [parti.consegna, parti.messaggi, parti.richiesta, parti.risposta] : [parti.richiesta, parti.messaggi, parti.risposta, parti.consegna]),
        el(
          'button',
          { type: 'button', class: 'posta__link', onclick: (e) => archivia(r, e.currentTarget) },
          tx(r.posta === 'archiviata' ? 'ripristina' : 'archivia'),
        ),
      ].filter(Boolean),
    );
    const arrivo = { spedizione: parti.consegna, messaggi: parti.messaggi }[passo];
    if (arrivo) apriSezione(arrivo);
    else if (focus) titolo.focus();
  }

  async function archivia(r, pulsante) {
    const verso = r.posta !== 'archiviata';
    pulsante.disabled = true;
    try {
      await apiArtista('posta/archivia', { method: 'POST', body: { tipo: r.tipo, id: r.id, archivia: verso } });
      avvisa(tx(verso ? 'archiviata' : 'ripristinata'));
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

  /** When and how the buyer says they paid, while she has not confirmed it (D292). */
  const detto = (riga) => (pagamentoDaControllare(riga) ? { data: momento(riga.pagamento_il), metodo: tx(`metodo.${riga.pagamento_metodo}`) } : null);

  function bloccoCommissione(c) {
    const dati = (coppie) => el('dl', { class: 'posta__dati' }, coppie.map(([nome, valore]) => [el('dt', {}, nome), el('dd', { class: 'posta__scritto' }, valore)]));
    // The first line of these two blocks repeats their title, as in the email.
    const senzaTitolo = (testo) => testo.slice(testo.indexOf('\n') + 1);
    return el(
      'div',
      { class: 'posta__blocco' },
      el('h4', {}, tx('commissione.risposte')),
      dati([
        ...c.risposte,
        ...(c.biglietto ? [[tx('commissione.biglietto'), c.biglietto]] : []),
        [tx('commissione.stima'), senzaTitolo(c.stima)],
        [tx('commissione.consegna'), c.consegna.replace(/^[^:\n]*: /, '')],
      ]),
      el(
        'div',
        { class: 'posta__foto' },
        foto(c.foto, tx('commissione.foto'), tx('commissione.apri_foto'), tx('commissione.foto_no')),
        foto(c.anteprima, tx('commissione.anteprima'), tx('commissione.apri_anteprima'), tx(c.conAnteprima ? 'commissione.foto_no' : 'commissione.anteprima_no')),
      ),
      el('p', { class: 'posta__segni' }, segno(tx(`commissione.${c.stato}`, { importo: formattaEuro(c.importo_eur) }), c.stato === 'inviata' ? '' : 'fatto'), detto(c) ? segno(tx('pagamento'), 'domanda') : null),
      detto(c) ? el('p', {}, tx('spiega.pagamento_commissione', detto(c))) : null,
    );
  }

  function bloccoRisposte(r) {
    const riga = (a) => {
      const esiti = a.tipo === 'superata' ? [tx('gia.superata', { titoli: a.esiti.map((e) => `«${e.titolo}»`).join(', ') })] : [];
      if (a.tipo === 'richiesta') {
        for (const e of a.esiti) esiti.push(`«${e.titolo}»: ${tx(`esito.${e.risposta}`, { importo: formattaEuro(e.importo_eur) })}${e.testo && !a.corpo ? `\n${e.testo}` : ''}`);
      } else if (a.tipo !== 'messaggio' && a.tipo !== 'superata') {
        esiti.push(tx(`esito.${a.tipo}`, { importo: formattaEuro(a.importo_eur) }));
      }
      const stato = el('p', { role: 'status' }, tx(a.email_stato === 'inviata' ? 'gia.email_ok' : a.emailFerma ? 'gia.email_no' : 'gia.email_volo'));
      return el(
        'li',
        { class: 'posta__scheda' },
        el('p', { class: 'posta__meta' }, a.autore ? tx('gia.quando', { autore: a.autore, data: momento(a.creato_il) }) : momento(a.creato_il)),
        esiti.map((e) => el('p', { class: 'posta__scritto' }, e)),
        a.corpo ? el('details', {}, el('summary', { class: 'posta__link' }, tx('gia.leggi')), el('p', { class: 'posta__scritto' }, a.corpo)) : a.testo ? el('p', { class: 'posta__scritto' }, a.testo) : null,
        stato,
        a.emailFerma ? el('button', { type: 'button', class: 'posta__link', onclick: (e) => rimanda(a, e.currentTarget, stato) }, tx('gia.rimanda')) : null,
      );
    };
    /** What the customer wrote from their request (D377). */
    const scritto = (s) =>
      el(
        'li',
        { class: 'posta__scheda posta__scheda--domanda', 'data-scritto': true },
        el('p', { class: 'posta__meta' }, tx('scritto.quando', { nome: r.nome, data: momento(s.creato_il) })),
        s.scelta ? el('p', {}, el('strong', {}, tx(`scritto.${s.scelta}`))) : null,
        s.testo ? el('p', { class: 'posta__scritto' }, s.testo) : null,
      );
    const scambio = [...r.risposte.map((a) => [a.creato_il, riga(a)]), ...r.scritti.map((s) => [s.creato_il, scritto(s)])].sort(([a], [b]) => new Date(a).getTime() - new Date(b).getTime());
    return el('ul', { class: 'posta__risposte' }, scambio.map(([, nodo]) => nodo));
  }

  async function rimanda(a, pulsante, stato) {
    pulsante.disabled = true;
    stato.textContent = tx('invio');
    try {
      const { email } = await apiArtista('posta/email', { method: 'POST', body: { risposta: a.id } });
      stato.textContent = tx(email ? 'gia.rimandata' : 'gia.rimandata_no');
      if (email) return pulsante.remove();
    } catch (errore) {
      stato.textContent = testoErrore(errore);
    }
    pulsante.disabled = false;
  }

  // ---- The answer ----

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

  /** The choice, the amount and the words for one painting (or for the commission, without words of its own). */
  function decisione({ legenda, scelte, bozza, salva, domanda = false, conParole = true }) {
    const importo = campo(tx('campo.importo'), { valore: bozza.importo, oninput: (e) => salva({ importo: e.target.value }) });
    const parole = conParole ? campo('', { valore: bozza.parole, righe: 3, max: TESTO_QUADRO_MAX, oninput: (e) => salva({ parole: e.target.value }) }) : null;
    const nome = `posta-scelta-${++numero}`;
    let scelta = scelte.some(([v]) => v === bozza.scelta) ? bozza.scelta : '';
    const aggiorna = () => {
      importo.nodo.hidden = scelta !== 'controproposta';
      if (!parole) return;
      parole.nodo.hidden = scelta === '';
      const motivo = scelta === 'rifiutata';
      parole.etichetta(tx(motivo ? 'campo.motivo' : domanda ? 'campo.domanda' : 'campo.parole'), motivo ? tx('campo.motivo_aiuto') : '');
    };
    const radio = scelte.map(([valore, testo]) => {
      const input = el('input', {
        type: 'radio',
        name: nome,
        value: valore,
        onchange: () => {
          scelta = valore;
          salva({ scelta });
          aggiorna();
        },
      });
      input.checked = valore === scelta;
      return el('label', { class: 'posta__scelta' }, input, el('span', {}, testo));
    });
    aggiorna();
    return {
      scelte: scelte.map(([v]) => v),
      scegli: (valore) => {
        scelta = valore;
        for (const nodo of radio) nodo.firstChild.checked = nodo.firstChild.value === valore;
        salva({ scelta });
        aggiorna();
      },
      nodo: el('fieldset', { class: 'posta__blocco posta__scelte' }, el('legend', {}, legenda), radio, importo.nodo, parole?.nodo),
      importo,
      parole,
      leggi: () => ({ risposta: scelta || null, importo_eur: scelta === 'controproposta' ? leggiImporto(importo.input.value) : null, testo: scelta && parole ? parole.input.value.trim() || null : null }),
    };
  }

  function schedaQuadro(o, r, bozza) {
    const ora = Date.now();
    const stato = statoOfferta(o, ora);
    const aperta = domandaAperta(o);
    const importi = { importo: formattaEuro(o.importo_eur), riservata: momento(o.riservata_fino), pagabile: momento(o.pagabile_fino) };
    const pagamento = detto(o);
    const spiega = pagamento ? 'pagamento' : { accettata: true, controproposta: true }[stato] ? (riservata(o, ora) ? 'riservata' : 'pagabile') : stato;
    const inAttesa = o.altre.inAttesa;
    const scelte = sceltePerOfferta(o, ora);
    const conAltri = scelte.length > 0 && stato !== 'pagata';
    const etichette = { accettata: { importo: formattaEuro(o.offerta_eur) }, pagata: { importo: importi.importo } };
    const scelta =
      scelte.length > 0
        ? decisione({
            legenda: tx('scelta.quadro', { titolo: o.titolo }),
            scelte: [['', tx('scelta.niente')], ...scelte.map((s) => [s, tx(`scelta.${s}`, etichette[s])])],
            bozza: (bozza.quadri[o.id] ??= {}),
            salva: (parte) => Object.assign(bozza.quadri[o.id], parte),
            domanda: aperta,
          })
        : null;
    const sconto = o.sconto;
    const sc = (chiave, valori) => componi(testi[`sconti.prezzo.area.${chiave}`], valori);
    const scontata = importoScontato(sconto, o.offerta_eur);
    const offerta = scontata ? sc('offerta', { importo: formattaEuro(o.offerta_eur) }) : !o.offerta_eur ? tx('offerta_no') : Number(o.offerta_eur) === Number(o.prezzo_eur) ? tx('offerta_piena', { importo: formattaEuro(o.offerta_eur) }) : tx('offerta', { importo: formattaEuro(o.offerta_eur) });
    const nodo = el(
      'div',
      { class: `posta__scheda${aperta ? ' posta__scheda--domanda' : ''}` },
      el('h4', {}, o.titolo),
      el('p', { class: 'posta__segni' }, segno(tx(`offerta.${stato}`, importi), stato === 'inviata' ? '' : 'fatto'), aperta ? segno(tx('domanda_aperta'), 'domanda') : null, pagamento ? segno(tx('pagamento'), 'domanda') : null),
      el('p', {}, el('strong', {}, offerta)),
      el('p', { class: 'posta__meta' }, Number(o.prezzo_eur) > 0 ? tx('prezzo', { importo: formattaEuro(o.prezzo_eur) }) : tx('prezzo_no')),
      sconto
        ? el(
            'p',
            { class: 'posta__meta', 'data-sconto': true },
            sc('dettaglio', { percento: String(sconto.percento), sconto: formattaEuro(sconto.sconto_eur), motivi: sconto.tipi.map((t) => sc(`tipo.${t}`)).join(', ') }),
            stato === 'controproposta' || scelte.includes('controproposta') ? ` ${sc('proposta')}` : null,
          )
        : null,
      sconto?.guarda ? el('p', { class: 'posta__domanda', 'data-sconto-guarda': true }, sc('guarda')) : null,
      o.domanda ? el('div', { class: 'posta__domanda' }, el('p', { class: 'posta__meta' }, tx('domanda')), el('p', { class: 'posta__scritto' }, o.domanda)) : null,
      testi[`area.posta.spiega.${spiega}`] ? el('p', {}, tx(`spiega.${spiega}`, { ...importi, ...pagamento })) : null,
      conAltri && o.altre.vincolo
        ? el('p', {}, tx(`altri.${o.altre.vincolo}`, { fino: momento(o.altre.fino) }), o.altre.richiesta ? [' ', el('a', { href: `#acquisto/${o.altre.richiesta}` }, tx('altri.vedi'))] : null)
        : null,
      conAltri && inAttesa > 0 ? el('p', { class: 'posta__meta' }, inAttesa === 1 ? tx('altri.attesa_una') : tx('altri.attesa', { n: inAttesa })) : null,
      scelta?.nodo,
    );
    return { offerta: o, nodo, scelta };
  }

  function moduloRisposta(r) {
    const chiave = chiaveBozza(r);
    const bozza = bozzaDi(r);

    const schede = (r.offerte ?? []).map((o) => schedaQuadro(o, r, bozza));
    const scelteCommissione = r.commissione ? RISPOSTE_POSSIBILI[r.commissione.stato] : [];
    const commissione =
      scelteCommissione.length > 0
        ? decisione({
            legenda: tx('scelta.commissione'),
            scelte: [
              ['', tx('scelta.solo_testo')],
              ...scelteCommissione.map((s) => [
                s,
                s === 'accettata'
                  ? tx('scelta.accettata_da', { importo: formattaEuro(r.commissione.stima_eur) })
                  : tx(s === 'pagata' ? 'scelta.pagata_commissione' : `scelta.${s}`, { importo: formattaEuro(r.commissione.importo_eur) }),
              ]),
            ],
            bozza: bozza.commissione,
            salva: (parte) => Object.assign(bozza.commissione, parte),
            conParole: false,
          })
        : null;
    const testo = campo(tx(r.tipo === 'messaggio' ? 'campo.testo_messaggio' : 'campo.testo', { nome: r.nome }), {
      valore: bozza.testo,
      righe: 6,
      max: TESTO_MAX,
      oninput: (e) => (bozza.testo = e.target.value),
    });
    const errore = el('p', { class: 'posta__errore', role: 'alert' });

    function leggi() {
      const esiti = schede
        .filter((s) => s.scelta)
        .map((s) => ({ offerta: s.offerta.id, ...s.scelta.leggi() }))
        .filter((e) => e.risposta);
      const scelta = commissione?.leggi() ?? { risposta: null, importo_eur: null };
      return { tipo: r.tipo, richiesta: r.id, testo: testo.input.value.trim() || null, esiti, risposta: scelta.risposta, importo_eur: scelta.importo_eur };
    }

    /** The whole answer with its email. The same one keeps its id, so sending it again after a lost connection stores it once. */
    function completa(dati) {
      const intera = { ...dati, email: { oggetto: bozza.email.oggetto.trim(), corpo: bozza.email.corpo.trim() } };
      const impronta = JSON.stringify(intera);
      if (bozza.impronta !== impronta) Object.assign(bozza, { impronta, id: crypto.randomUUID() });
      return { id: bozza.id, ...intera };
    }

    /** Shows what is wrong next to its field; true when the answer can go. */
    function controlla(dati) {
      testo.sbaglio('');
      errore.textContent = '';
      for (const s of [...schede.map((x) => x.scelta), commissione]) {
        s?.importo.sbaglio('');
        s?.parole?.sbaglio('');
      }
      const esito = controllaRisposta({ id: crypto.randomUUID(), ...dati });
      if (!esito.errore) return true;
      const scelta = esito.offerta ? schede.find((s) => s.offerta.id === esito.offerta).scelta : commissione;
      let dove = testo;
      let parola = esito.errore;
      if (parola === 'importo') dove = scelta.importo;
      if (esito.offerta && parola !== 'importo') dove = scelta.parole;
      if (parola === 'testo') parola = scelta.leggi().risposta === 'chiarimento' ? 'testo_domanda' : 'testo_motivo';
      if (parola === 'vuota' && r.tipo === 'messaggio') parola = 'testo_messaggio';
      dove.sbaglio(tx(`errore.${parola}`));
      dove.input.focus();
      return false;
    }

    const modulo = el(
      'form',
      {
        class: 'posta__blocco',
        novalidate: true,
        onsubmit: (e) => {
          e.preventDefault();
          const dati = leggi();
          if (controlla(dati)) mostraAnteprima(dati);
        },
      },
      schede.map((s) => s.nodo),
      r.conAccount ? el('p', { class: 'posta__meta' }, tx('con_account')) : null,
      schede.some((s) => s.scelta) ? el('p', {}, tx('rispondi.intro')) : null,
      commissione?.nodo,
      testo.nodo,
      errore,
      el('div', { class: 'posta__azioni' }, el('button', { type: 'submit', class: 'posta__pulsante' }, tx('controlla'))),
    );
    const anteprima = el('div', { class: 'posta__blocco', hidden: true });

    function mostraAnteprima(dati) {
      avvisa('');
      const perId = new Map((r.offerte ?? []).map((o) => [o.id, o]));
      const importo = (risposta, scritto, offerto, concordato) => ({ accettata: offerto, controproposta: scritto, pagata: concordato })[risposta] ?? null;
      const riga = {
        tipo: dati.esiti.length > 0 ? 'richiesta' : (dati.risposta ?? 'messaggio'),
        testo: dati.testo,
        importo_eur: r.commissione ? importo(dati.risposta, dati.importo_eur, r.commissione.stima_eur, r.commissione.importo_eur) : null,
        esiti: dati.esiti.map((e) => {
          const o = perId.get(e.offerta);
          return { ...e, titolo: o.titolo, importo_eur: importo(e.risposta, e.importo_eur, o.offerta_eur, o.importo_eur) };
        }),
      };
      const { subject, text } = componiRisposta(
        riga,
        { nome: r.nome, conAccount: r.conAccount, data: r.data, messaggio: r.tipo === 'messaggio' ? r.messaggio : null, domande: Object.fromEntries((r.offerte ?? []).map((o) => [o.id, o.domanda])),
          pagamento: r.pagamento,
          sconti: Object.fromEntries((r.offerte ?? []).filter((o) => o.sconto).map((o) => [o.id, o.sconto])),
          link: r.conAccount ? `${location.origin}/accedi/#richiesta=${r.id}` : null,
        },
        testi,
      );
      // Her edits stay while her choices are the same; other choices make another email.
      const pronta = { oggetto: subject, corpo: text.trim() };
      const base = JSON.stringify(pronta);
      const cambiata = (e) => Boolean(e) && JSON.stringify({ oggetto: e.oggetto, corpo: e.corpo }) !== e.base;
      const rifatta = bozza.email?.base !== base && cambiata(bozza.email);
      if (bozza.email?.base !== base) bozza.email = { ...pronta, base };
      const ripristina = el('button', {
        type: 'button',
        class: 'posta__link',
        onclick: () => {
          Object.assign(bozza.email, pronta);
          oggetto.input.value = pronta.oggetto;
          corpo.input.value = pronta.corpo;
          ripristina.hidden = true;
          corpo.input.focus();
        },
      }, tx('anteprima.ripristina'));
      const scrivi = (parte) => {
        Object.assign(bozza.email, parte);
        ripristina.hidden = !cambiata(bozza.email);
      };
      ripristina.hidden = !cambiata(bozza.email);
      const oggetto = campo(tx('anteprima.campo_oggetto'), { valore: bozza.email.oggetto, max: OGGETTO_MAX, inputmode: 'text', class: 'posta__oggetto', oninput: (e) => scrivi({ oggetto: e.target.value }) });
      const corpo = campo(tx('anteprima.campo_testo'), { valore: bozza.email.corpo, max: CORPO_MAX, righe: 16, class: 'posta__email', oninput: (e) => scrivi({ corpo: e.target.value }) });
      const senzaRisposta = dati.testo ? [] : dati.esiti.filter((e) => !e.testo && domandaAperta(perId.get(e.offerta)));
      const titolo = el('h3', { tabindex: '-1' }, tx('anteprima'));
      const errore = el('p', { class: 'posta__errore', role: 'alert' });
      const invia = el('button', { type: 'button', class: 'posta__pulsante', onclick: () => {
            const intera = completa(dati);
            const sbaglio = controllaRisposta(intera).errore;
            errore.textContent = sbaglio ? tx(`errore.${sbaglio}`) : '';
            if (!sbaglio) return spedisci(intera, { invia, blocca: [invia, modifica, ripristina, oggetto.input, corpo.input], errore });
            (bozza.email.oggetto.trim() ? corpo : oggetto).input.focus();
          } }, tx('anteprima.invia'));
      const modifica = el('button', { type: 'button', class: 'posta__pulsante posta__pulsante--secondario', onclick: () => chiudiAnteprima() }, tx('anteprima.modifica'));
      anteprima.replaceChildren(
        titolo,
        el('p', {}, tx('anteprima.intro')),
        ...senzaRisposta.map((e) => el('p', { class: 'posta__errore' }, tx('anteprima.domanda', { titolo: perId.get(e.offerta).titolo }))),
        ...(dati.esiti.some((e) => e.risposta === 'pagata') ? [el('p', {}, tx('anteprima.pagata'))] : []),
        el('p', { class: 'posta__meta' }, tx('anteprima.a', { email: r.email })),
        rifatta ? el('p', { class: 'posta__errore' }, tx('anteprima.rifatta')) : '',
        oggetto.nodo,
        corpo.nodo,
        ripristina,
        errore,
        el('div', { class: 'posta__azioni' }, invia, modifica),
      );
      modulo.hidden = true;
      anteprima.hidden = false;
      titolo.focus();
    }

    function chiudiAnteprima({ focus = true } = {}) {
      anteprima.hidden = true;
      modulo.hidden = false;
      if (focus) testo.input.focus();
    }

    async function spedisci(dati, { invia, blocca, errore }) {
      const mio = giro;
      const ferma = (si) => blocca.forEach((nodo) => (nodo.disabled = si));
      ferma(true);
      invia.textContent = tx('invio');
      errore.textContent = '';
      try {
        const esito = await apiArtista('posta/rispondi', { method: 'POST', body: dati });
        bozze.delete(chiave);
        const righe = [tx(esito.email ? 'inviata' : 'inviata.email_no')];
        if (esito.avvisi > 0) righe.push(tx(esito.avvisiFermi > 0 ? 'inviata.avvisi_no' : 'inviata.avvisi'));
        if (!esito.vetrina) righe.push(tx('inviata.vetrina_no'));
        // She may have gone back to the list meanwhile: say it there, open nothing.
        avvisa(righe.join(' '), { errore: !esito.email || esito.avvisiFermi > 0 || !esito.vetrina, focus: mio === giro });
        if (mio === giro) await mostraRichiesta(r.tipo, r.id, { focus: false });
        else if (dettaglio.hidden) mostraElenco();
      } catch (sbaglio) {
        const parola = sbaglio instanceof ErroreArea ? sbaglio.errore : null;
        if (['riservato', 'venduto', 'stato'].includes(parola)) {
          const titolo = (r.offerte ?? []).find((o) => o.quadro === sbaglio.quadro)?.titolo;
          avvisa(tx(`errore.${parola !== 'stato' && !titolo ? 'stato' : parola}`, { titolo }), { errore: true, focus: true });
          if (mio === giro) await mostraRichiesta(r.tipo, r.id, { focus: false });
          return;
        }
        ferma(false);
        invia.textContent = tx('anteprima.invia');
        // Not reached, or a server error: it may be stored already; the same id makes a retry safe.
        const incerto = !(sbaglio instanceof ErroreArea) || sbaglio.stato === 0 || sbaglio.stato >= 500;
        errore.textContent = tx(parola === 'non_trovata' ? 'errore.non_trovata' : incerto ? 'errore.invio' : 'errore.risposta');
        invia.focus();
      }
    }

    /** The money arrived: straight to the email that says so. Several paintings and no word from the buyer: she chooses which. */
    function conferma() {
      const pagabili = schede.filter((s) => s.scelta?.scelte.includes('pagata'));
      const dette = pagabili.filter((s) => pagamentoDaControllare(s.offerta));
      const giuste = dette.length > 0 ? dette : pagabili.length === 1 ? pagabili : [];
      if (giuste.length === 0 && !commissione) {
        if (!anteprima.hidden) chiudiAnteprima();
        (pagabili[0]?.nodo.querySelector('input') ?? testo.input).focus();
        return;
      }
      for (const s of giuste) s.scelta.scegli('pagata');
      commissione?.scegli('pagata');
      const dati = leggi();
      if (controlla(dati)) return mostraAnteprima(dati);
      chiudiAnteprima({ focus: false });
    }

    /** Only words, for instance to say that no money came: a "paid" chosen before does not stay. */
    function scrivi() {
      for (const s of [...schede.map((x) => x.scelta), commissione]) if (s?.leggi().risposta === 'pagata') s.scegli('');
      chiudiAnteprima();
    }

    return { nodo: el('div', { class: 'posta__blocco' }, modulo, anteprima), conferma, scrivi };
  }

  // ---- Where we are ----

  function segui({ focus = true } = {}) {
    const [tipo, id, passo] = location.hash.slice(1).split('/');
    if (TIPI.includes(tipo) && uuidValido(id)) {
      avvisa('');
      return mostraRichiesta(tipo, id, { focus, passo });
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
    window.addEventListener('hashchange', () => segui());
    segui({ focus: false });
    // Signed out, or someone else signed in: nothing of the inbox stays in the page.
    let utente = utenteSalvato();
    window.addEventListener('casa-di-marina:accesso', () => {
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
