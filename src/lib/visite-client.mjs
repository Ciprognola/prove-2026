// The visit counts in the browser (0.8-T5, D184, D309, ADR-016). BaseLayout
// starts it on every page; the corridor and the white wall say which painting
// the visitor stopped at, the forms that a request was sent.
//
// No cookie and no id. The open tab remembers where the visit came from
// (`sessionStorage`), so that a request can be told apart by source; closing the
// tab forgets it. Whoever opens the artist area is not counted. Every failure is
// silent: a count is never worth a word to the visitor, or a wait.
import { apreArea } from './account-client.mjs';
import { campagna, oggiInItalia, paginaDaPercorso, provenienza, visitaDellaPagina } from './visite.mjs';

const CHIAVE_VISITA = 'casa-di-marina.visita';
/** Left by a painting's link (src/pages/quadri/[slug]/index.astro): the site it was opened from, '' for none. */
const CHIAVE_LINK = 'casa-di-marina.link-da';
/** A painting counts once the visitor has stayed at it this long: walking past does not. */
const SOSTA_MS = 1500;

/** Only the built preview or live site, a real browser, and not the people who run the site. */
const siConta = () => !import.meta.env?.DEV && !navigator.webdriver && Boolean(document.querySelector('meta[name="supabase-url"]')) && !apreArea();

let visita = null;
const guardati = new Set();
let sosta = 0;

function leggiVisita() {
  try {
    const v = JSON.parse(window.sessionStorage.getItem(CHIAVE_VISITA) ?? 'null');
    return typeof v?.giorno === 'string' ? v : null;
  } catch {
    return null;
  }
}

/** The page before this one; for who came through a painting's link, the page before the link. */
function paginaPrima() {
  try {
    const host = window.sessionStorage.getItem(CHIAVE_LINK);
    window.sessionStorage.removeItem(CHIAVE_LINK);
    if (host !== null) return host && `https://${host}/`;
  } catch {
    /* no storage: this site's own link comes before */
  }
  return document.referrer;
}

function manda(dati) {
  if (!siConta()) return;
  // Everything is sent when it happens: with a service worker, Chromium drops what a page sends while it is being left.
  try {
    navigator.sendBeacon('/api/visita', new Blob([JSON.stringify(dati)], { type: 'application/json' }));
  } catch {
    /* not counted */
  }
}

function contaPagina() {
  const pagina = paginaDaPercorso(location.pathname);
  if (!pagina || !siConta()) return;
  const esito = visitaDellaPagina(leggiVisita(), {
    giorno: oggiInItalia(new Date()),
    da: provenienza(paginaPrima(), location.hostname),
    campagna: campagna(location.search),
  });
  visita = esito.visita;
  try {
    window.sessionStorage.setItem(CHIAVE_VISITA, JSON.stringify(visita));
  } catch {
    /* no storage: only this page knows the source */
  }
  manda({ pagina, ...(esito.nuova ? { visita: true, da: visita.da, campagna: visita.campagna } : {}) });
}

/** The visitor stopped in front of this painting; it counts once per page opened. */
export function guardaQuadro(slug) {
  clearTimeout(sosta);
  if (!slug || guardati.has(slug)) return;
  sosta = setTimeout(() => {
    guardati.add(slug);
    manda({ quadro: slug });
  }, SOSTA_MS);
}

/** The campaign that brought this visit, to be sent with a request; `{}` when there is none. */
export function campagnaDellaVisita() {
  const codice = (visita ?? leggiVisita())?.campagna;
  return codice ? { campagna: codice } : {};
}

/** A request or a message arrived: the source of this visit brought it. The request itself is counted by the database. */
export function contaRichiesta() {
  const { da, campagna: codice } = visita ?? leggiVisita() ?? {};
  if (da || codice) manda({ richiesta: true, da, campagna: codice });
}

export function initVisite() {
  contaPagina();
  window.addEventListener('pageshow', (event) => {
    if (event.persisted) contaPagina(); // back to a page the browser had kept
  });
}
