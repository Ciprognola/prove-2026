// The filters of "I miei quadri" (0.5.6-T2, D174, D188, D189) and, since 0.6-T8
// (D201), of the white wall. `applicaFiltro`
// runs before the corridor reads its paintings: it takes the choice from the
// page address and removes the paintings that don't match from the wall, so
// everything index-based downstream works on the hanging set unchanged (their
// "Salta a…" tiles stay: the menu draws from the whole room). `createFiltri`
// is the filter section at the top of the "Salta a…" dialog: the choice is
// made there, narrows the grid and is counted live, and is confirmed by
// replacing the address (the room reloads rehung; Back still leaves it). The
// pure rules are in filtri-quadri.mjs, the groups in src/data/filtri-quadri.json.
import filtri from '../data/filtri-quadri.json';
import { corrisponde, daIndirizzo, haScelta, inIndirizzo, nessunaScelta } from './filtri-quadri.mjs';
import { saltaLabel } from './salta-a.mjs';

const ANNUNCIO = 'corridoio-filtri-annuncio';
const ANNUNCIO_MAX_MS = 15000;

/**
 * Hangs only the paintings that match the address's choice. Returns the
 * room's paintings with their groups (`tutti`, all of them, for the counts),
 * the choice in force (`scelta`: empty when no filter is on, or when the
 * address matches nothing, which hangs everything) and how many hang.
 * `selettore`: the element of one painting (the white wall's is `[data-item]`, 0.6-T8).
 */
export function applicaFiltro(root, search = location.search, selettore = '[data-quadro]') {
  const figures = [...root.querySelectorAll(selettore)];
  const tutti = figures.map((el) => ({
    el,
    slug: el.dataset.slug ?? '',
    posizione: Number(el.dataset.posizione),
    gruppi: { tecnica: (el.dataset.tecnica ?? '').split(/\s+/).filter(Boolean), misura: el.dataset.misura || null },
  }));
  let scelta = daIndirizzo(search, filtri);
  const appesi = tutti.filter((q) => corrisponde(q.gruppi, scelta));
  const attiva = haScelta(scelta) && appesi.length > 0;
  if (attiva) {
    for (const q of tutti) if (!appesi.includes(q)) q.el.remove();
  } else {
    scelta = nessunaScelta();
  }
  return {
    tutti: tutti.map(({ el, ...q }) => q),
    scelta,
    attiva,
    appesi: attiva ? appesi.length : tutti.length,
  };
}

function storage() {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

/**
 * The filter section of the "Salta a…" dialog. `state` is applicaFiltro()'s
 * result; `button` the "Salta a…" pill, which carries the count when a filter
 * is on ("Salta a… (4 di 12)"); `getPosizione()` the room number of the
 * painting the visitor is on; `announce` the polite live region.
 */
export function createFiltri({ state, button, dialog, getPosizione, announce }) {
  const d = dialog.dataset;
  const toggle = dialog.querySelector('[data-filtri-apri]');
  const section = dialog.querySelector('[data-filtri-sezione]');
  const checks = [...dialog.querySelectorAll('input[data-filtri-gruppo]')];
  const mostra = dialog.querySelector('[data-filtri-mostra]');
  const azzera = dialog.querySelector('[data-filtri-azzera]');
  const stato = dialog.querySelector('[data-filtri-stato]');
  const tiles = [...dialog.querySelectorAll('[data-salta-voce]')];
  const nessuno = dialog.querySelector('[data-salta-nessuno]');
  const nomi = new Map(checks.map((c) => [`${c.dataset.filtriGruppo}:${c.dataset.filtriId}`, c.dataset.nome ?? c.dataset.filtriId]));
  const totale = state.tutti.length;
  const gruppi = new Map(state.tutti.map((q) => [String(q.posizione), q.gruppi]));
  // The pill's words, beside its icon (0.9.2-T6).
  const parole = button.querySelector('[data-salta-parole]') ?? button;
  const plain = parole.textContent.trim();

  const conta = (scelta) => state.tutti.filter((q) => corrisponde(q.gruppi, scelta)).length;

  /** The choice as the boxes show it, in the data file's order. */
  function leggi() {
    const scelta = nessunaScelta();
    for (const c of checks) if (c.checked) scelta[c.dataset.filtriGruppo].push(c.dataset.filtriId);
    return scelta;
  }

  /** The count on the main button (also for a screen reader), and the grid narrowed to the ticks. */
  function aggiorna() {
    const scelta = leggi();
    const n = conta(scelta);
    const text = n === 0 ? d.nessuno : n === 1 ? d.mostraUno : (d.mostra ?? '').replace('{n}', String(n));
    mostra.disabled = n === 0;
    mostra.textContent = text;
    if (stato) stato.textContent = text;
    azzera.hidden = !(haScelta(scelta) || state.attiva);
    for (const li of tiles) li.hidden = !corrisponde(gruppi.get(li.dataset.posizione) ?? { tecnica: [], misura: null }, scelta);
    if (nessuno) nessuno.hidden = n !== 0;
  }

  /** The disclosure: "Filtra i quadri", or the chosen labels when a filter is on. */
  function etichetta() {
    let text = d.pulsante ?? toggle.textContent;
    if (state.attiva) {
      const elenco = [...state.scelta.tecnica.map((id) => nomi.get(`tecnica:${id}`)), ...state.scelta.misura.map((id) => nomi.get(`misura:${id}`))];
      text = (d.pulsanteAttivi ?? '{elenco}').replace('{elenco}', elenco.filter(Boolean).join(', '));
    }
    toggle.textContent = text;
  }

  /** The "Salta a…" pill: plain, or with the count when a filter is on. Ellipsised on a narrow screen; the full text stays its name. */
  function pillola() {
    const text = saltaLabel(plain, button.dataset.etichettaFiltri, { attiva: state.attiva, appesi: state.appesi, totale });
    parole.textContent = text;
    if (state.attiva) button.title = text;
    else button.removeAttribute('title');
    button.dataset.attivo = state.attiva ? 'true' : 'false';
  }

  function espandi(open) {
    toggle.setAttribute('aria-expanded', String(open));
    section.hidden = !open;
  }

  /**
   * Just before "Salta a…" opens: the section closed, the boxes as the filter
   * in force has them (whatever was ticked and not applied is dropped), the
   * grid narrowed to them.
   */
  function prepara() {
    espandi(false);
    for (const c of checks) c.checked = state.scelta[c.dataset.filtriGruppo].includes(c.dataset.filtriId);
    aggiorna();
  }

  /**
   * Reloads the room with `scelta`, on `posizione` if given, else on the
   * painting the visitor is on if it still matches.
   */
  function applica(scelta, posizione = null) {
    if (posizione === null && inIndirizzo(scelta) === inIndirizzo(state.scelta)) {
      dialog.close();
      return;
    }
    const qui = state.tutti.find((q) => q.posizione === (posizione ?? getPosizione()));
    const url = new URL(location.href);
    const parts = [];
    if (qui && corrisponde(qui.gruppi, scelta)) parts.push(`n=${qui.posizione}`);
    const filter = inIndirizzo(scelta, filtri);
    if (filter) parts.push(filter);
    for (const [key, value] of url.searchParams) {
      if (!['n', 'tecnica', 'misura'].includes(key)) parts.push(`${encodeURIComponent(key)}=${encodeURIComponent(value)}`);
    }
    try {
      storage()?.setItem(ANNUNCIO, String(Date.now()));
    } catch {
      // No storage: the room reloads without the announcement.
    }
    // replace, not assign: Back still leaves the room.
    location.replace(`${url.pathname}${parts.length > 0 ? `?${parts.join('&')}` : ''}${url.hash}`);
  }

  toggle.addEventListener('click', () => espandi(section.hidden));
  mostra.addEventListener('click', () => {
    if (!mostra.disabled) applica(leggi());
  });
  azzera.addEventListener('click', () => {
    if (state.attiva) {
      applica(nessunaScelta());
      return;
    }
    // Nothing is on yet: only the boxes are cleared.
    for (const c of checks) c.checked = false;
    aggiorna();
    mostra.focus();
  });
  for (const c of checks) c.addEventListener('change', aggiorna);

  etichetta();
  pillola();
  espandi(false);

  // After the reload that applied a choice: once, through the polite live region.
  try {
    const at = Number(storage()?.getItem(ANNUNCIO));
    storage()?.removeItem(ANNUNCIO);
    if (announce && at > 0 && Date.now() - at < ANNUNCIO_MAX_MS) {
      const text = state.appesi === 1 ? d.annuncioUno : (d.annuncio ?? '').replace('{n}', String(state.appesi));
      // Set a moment after the load, so a screen reader that was still
      // reading the new page picks it up as a change.
      setTimeout(() => {
        announce.textContent = (text ?? '').replace('{totale}', String(totale));
      }, 600);
    }
  } catch {
    // No storage: nothing to announce.
  }

  return {
    prepara,
    /** Whether the boxes differ from the filter in force. */
    cambiata: () => inIndirizzo(leggi()) !== inIndirizzo(state.scelta),
    /** A tile chosen while the boxes differ: apply them and open the room on that painting. */
    scegli: (posizione) => applica(leggi(), posizione),
  };
}
