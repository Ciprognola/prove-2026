// The chat of one request in the browser (0.9.1-T12, D410, ADR-023), the same for the
// customer (richieste-client.mjs) and for Marina (posta-client.mjs), who give it their
// words, their calls and how a line reads. While the page is in view it asks for what is
// new every few seconds (chat.mjs). A line shows at once and says if it did not leave;
// trying again uses the same id, so it can never arrive twice. Everything is text, never HTML.
import { CHAT_MAX, attesa, daQuando, unisci } from './chat.mjs';
import { giornoItaliano } from './posta.mjs';

const ORA = new Intl.DateTimeFormat('it-IT', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Rome' });
const GIORNO = new Intl.DateTimeFormat('it-IT', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'Europe/Rome' });
const GIORNO_ANNO = new Intl.DateTimeFormat('it-IT', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Europe/Rome' });

let numero = 0;

/**
 * @param {{ el: Function, tx: (chiave: string) => string, io: 'cliente' | 'marina', titolo: string, Titolo?: string,
 *   nome: (riga: { chi: string, autore?: string }) => string, disegna: (riga: object) => (Node | null)[], salta?: (riga: object) => boolean,
 *   leggi: (dopo: string | null) => Promise<{ righe: object[], chiusa: boolean, impronta: string }>,
 *   scrivi?: ((id: string, testo: string) => Promise<{ data: string }>) | null,
 *   alCambio?: (perche: 'stato' | 'arrivo' | 'invio') => boolean | Promise<boolean>, bozza?: { testo?: string }, vuota?: string, nota?: string, chiusa?: string }} parti
 *   `tx` reads `chat.*`; `scrivi` missing: only to read; `salta`: lines shown elsewhere on the page;
 *   `alCambio`: the rest of the page may be old; false when it cannot be drawn now, and it is called again
 */
export function creaChat({ el, tx, io, titolo, Titolo = 'h3', nome, disegna, salta = () => false, leggi, scrivi = null, alCambio = () => true, bozza = {}, vuota = '', nota = '', chiusa = '' }) {
  const id = `chat-${++numero}`;
  let righe = [];
  /** Lines of this page that the site has not confirmed: { id, testo, stato: 'invio' | 'fermo', perche }. */
  const inUscita = new Map();
  const nodi = new Map();
  let letta = false;
  let impronta = null;
  let daDire = null; // why `alCambio` still has to be called
  let timer = null;
  let attiva = false;
  let inCorso = false;
  let ultimaVita = Date.now();
  let meta = null; // the line to go to, once it is here
  let daMostrare = false;
  const alCentro = () => nodo.scrollIntoView({ block: 'center' });

  const elenco = el('ol', { class: 'chat__righe' });
  const finestra = el('div', { class: 'chat__finestra', role: 'log', 'aria-live': 'off', 'aria-labelledby': `${id}-titolo`, tabindex: '0', onscroll: () => inFondo() && (nuovi.hidden = true) }, elenco);
  const stato = el('p', { class: 'chat__nota', role: 'status' }, tx('carico'));
  const nuovi = el('button', { type: 'button', class: 'chat__nuovi', hidden: true, onclick: () => scendi() }, tx('nuovi'));
  const chiuso = el('p', { class: 'chat__nota', hidden: true }, chiusa);
  const campo = el('textarea', {
    id: `${id}-campo`,
    rows: 2,
    maxlength: CHAT_MAX,
    oninput: () => {
      bozza.testo = campo.value;
      ultimaVita = Date.now();
    },
    // With a real keyboard Enter sends, as in any chat; on a phone it starts a new line.
    onkeydown: (e) => {
      if (e.key !== 'Enter' || e.shiftKey || e.isComposing || !matchMedia('(pointer: fine)').matches) return;
      e.preventDefault();
      manda();
    },
  });
  campo.value = bozza.testo ?? '';
  const modulo = scrivi
    ? el(
        'form',
        {
          class: 'chat__scrivi',
          novalidate: true,
          onsubmit: (e) => {
            e.preventDefault();
            e.stopPropagation();
            manda();
          },
        },
        el('label', { for: `${id}-campo` }, tx('campo')),
        campo,
        el('button', { type: 'submit', class: 'chat__invia' }, tx('invia')),
        nota ? el('p', { class: 'chat__nota' }, nota) : null,
      )
    : null;
  const nodo = el('section', { class: 'chat', 'data-chat': io, 'aria-labelledby': `${id}-titolo` }, el(Titolo, { class: 'chat__titolo', id: `${id}-titolo` }, titolo), el('div', { class: 'chat__quadro' }, finestra, nuovi), stato, chiuso, modulo);

  // ---- The lines ----

  const inFondo = () => finestra.scrollHeight - finestra.scrollTop - finestra.clientHeight < 40;
  function scendi() {
    finestra.scrollTop = finestra.scrollHeight;
    nuovi.hidden = true;
  }

  function nomeGiorno(data) {
    const ora = Date.now();
    const giorno = giornoItaliano(data);
    if (giorno === giornoItaliano(ora)) return tx('oggi');
    if (giorno === giornoItaliano(ora - 24 * 60 * 60 * 1000)) return tx('ieri');
    return (ora - data > 300 * 24 * 60 * 60 * 1000 ? GIORNO_ANNO : GIORNO).format(data);
  }

  function riga(r) {
    const contenuto = disegna(r).filter(Boolean);
    return el(
      'li',
      { class: `chat__riga${r.chi === io ? ' chat__riga--mia' : ''}`, 'data-riga': r.id, tabindex: '-1' },
      el('p', { class: 'chat__chi' }, `${nome(r)}, ${ORA.format(new Date(r.data))}`),
      contenuto,
    );
  }

  const rigaInUscita = (u) =>
    el(
      'li',
      { class: 'chat__riga chat__riga--mia', 'data-riga': u.id, 'data-stato': u.stato },
      el('p', { class: 'chat__testo' }, u.testo),
      u.stato === 'invio'
        ? el('p', { class: 'chat__chi' }, tx('invio'))
        : el('p', { class: 'chat__fermo', role: 'alert' }, `${tx(u.perche)} `, el('button', { type: 'button', class: 'chat__riprova', onclick: () => spedisci(u) }, tx('riprova'))),
    );

  /** Puts in the page only what changed, so a screen reader reads each line once. */
  function disegnaRighe() {
    const voci = [];
    let giorno = null;
    for (const r of righe) {
      if (salta(r)) continue;
      const data = new Date(r.data);
      const suo = giornoItaliano(data);
      if (suo !== giorno) voci.push([`giorno/${suo}/${nomeGiorno(data)}`, () => el('li', { class: 'chat__giorno' }, nomeGiorno(data))]);
      giorno = suo;
      voci.push([r.id, () => riga(r)]);
    }
    for (const u of inUscita.values()) voci.push([`${u.id}/${u.stato}/${u.perche}`, () => rigaInUscita(u)]);
    const chiavi = new Set(voci.map(([chiave]) => chiave));
    for (const [chiave, vecchio] of nodi) {
      if (chiavi.has(chiave)) continue;
      vecchio.remove();
      nodi.delete(chiave);
    }
    let qui = elenco.firstChild;
    for (const [chiave, fai] of voci) {
      if (!nodi.has(chiave)) nodi.set(chiave, fai());
      const suo = nodi.get(chiave);
      if (suo === qui) qui = qui.nextSibling;
      else elenco.insertBefore(suo, qui);
    }
    finestra.hidden = voci.length === 0;
  }

  function mostraMeta() {
    if (!daMostrare || !letta) return;
    daMostrare = false;
    const suo = nodi.get(meta);
    meta = null;
    if (!suo) return alCentro();
    finestra.scrollTop = suo.offsetTop - finestra.offsetTop - 8;
    suo.classList.add('chat__riga--qui');
    suo.focus({ preventScroll: true });
    alCentro();
  }

  // ---- Asking ----

  const inVista = () => !document.hidden && nodo.isConnected && nodo.getClientRects().length > 0;

  async function chiedi() {
    clearTimeout(timer);
    if (!attiva || inCorso) return;
    if (inVista()) {
      inCorso = true;
      try {
        ricevi(await leggi(daQuando(righe)));
      } catch {
        if (attiva) stato.textContent = tx('non_carico');
      }
      inCorso = false;
      if (daDire && attiva && (await alCambio(daDire)) !== false) daDire = null;
    }
    if (!attiva) return;
    clearTimeout(timer);
    timer = setTimeout(chiedi, attesa(Date.now() - ultimaVita));
  }

  function ricevi(dati) {
    if (!attiva) return;
    const prima = !letta;
    const sotto = prima || inFondo();
    const esito = unisci(righe, dati.righe);
    righe = esito.righe;
    for (const r of esito.arrivate) inUscita.delete(r.id);
    const altrui = esito.arrivate.filter((r) => r.chi !== io);
    letta = true;
    disegnaRighe();
    if (prima) finestra.setAttribute('aria-live', 'polite');
    else if (altrui.length > 0) {
      ultimaVita = Date.now();
      daDire = 'arrivo';
    }
    if (impronta !== null && dati.impronta !== impronta) daDire = 'stato';
    impronta = dati.impronta;
    chiuso.hidden = !dati.chiusa || !chiusa;
    stato.textContent = righe.some((r) => !salta(r)) || inUscita.size > 0 ? '' : vuota;
    if (sotto) scendi();
    else if (altrui.length > 0) nuovi.hidden = false;
    mostraMeta();
  }

  // ---- Writing ----

  function manda() {
    const testo = campo.value.trim();
    if (!testo) return campo.focus();
    campo.value = '';
    bozza.testo = '';
    campo.focus();
    return spedisci({ id: crypto.randomUUID(), testo });
  }

  async function spedisci(u) {
    Object.assign(u, { stato: 'invio', perche: '' });
    inUscita.set(u.id, u);
    ultimaVita = Date.now();
    stato.textContent = '';
    disegnaRighe();
    scendi();
    try {
      const { data } = await scrivi(u.id, u.testo);
      inUscita.delete(u.id);
      ({ righe } = unisci(righe, [{ id: u.id, data, chi: io, testo: u.testo }]));
      chiuso.hidden = true;
      daDire ??= 'invio';
    } catch (errore) {
      // It may have arrived all the same: then the next reading takes it from here.
      if (inUscita.has(u.id)) Object.assign(u, { stato: 'fermo', perche: (errore?.status ?? errore?.stato) === 429 ? 'limite' : 'non_partito' });
    }
    if (!attiva) return;
    disegnaRighe();
    scendi();
    chiedi();
  }

  const alRitorno = () => !document.hidden && chiedi();

  return {
    nodo,
    /** Starts asking; again after the node was put back in the page. */
    avvia() {
      if (!attiva) {
        attiva = true;
        document.addEventListener('visibilitychange', alRitorno);
      }
      if (letta) scendi();
      mostraMeta();
      chiedi();
    },
    ferma() {
      attiva = false;
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', alRitorno);
    },
    /** Shows this line, or the chat when there is no such line, as soon as the lines are here. */
    vai(riga) {
      meta = riga;
      daMostrare = true;
      mostraMeta();
    },
    scrivi() {
      alCentro();
      campo.focus({ preventScroll: true });
    },
    /** Remembers where the writer was in the chat; what it returns puts them back, after the page was drawn again. */
    fuoco() {
      const dove = document.activeElement;
      if (!nodo.contains(dove)) return () => {};
      const { selectionStart: da, selectionEnd: a } = dove;
      const alto = nodo.getBoundingClientRect().top;
      return () => {
        // Whatever changed above it, the chat stays under their eyes.
        window.scrollBy({ top: nodo.getBoundingClientRect().top - alto, behavior: 'instant' });
        dove.focus({ preventScroll: true });
        if (dove === campo) campo.setSelectionRange(da, a);
      };
    },
  };
}
