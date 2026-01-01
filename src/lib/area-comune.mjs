// What the pages of the area share in the browser (0.9.5-T1): texts, euro, links, the
// next step, and one view at a time chosen by the address's hash.
import { sessioneSalvata } from './account-client.mjs';
import { componi } from './account.mjs';
import { apiArtista, areaAperta } from './area-artista-client.mjs';

const FRECCIA = 'M9.500 6l6 6-6 6';
const SPUNTA = 'M5 12.500l4.500 4.500L19 7.500';
/** Steps shown one under the other; past these the section's own page is easier to read. */
const PASSI = 5;

export function el(nome, classe, ...figli) {
  const nodo = document.createElement(nome);
  if (classe) nodo.className = classe;
  nodo.append(...figli.filter((f) => f !== null && f !== undefined));
  return nodo;
}

export function icona(d, lato = 24) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  for (const [k, v] of Object.entries({ viewBox: '0 0 24 24', width: lato, height: lato, 'aria-hidden': 'true', focusable: 'false' })) svg.setAttribute(k, v);
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('d', d);
  svg.append(path);
  return svg;
}

export const euro = (n) => `${n.toLocaleString('it-IT', { minimumFractionDigits: Number.isInteger(n) ? 0 : 2, maximumFractionDigits: 2 })} €`;
export const numero = (n) => n.toLocaleString('it-IT');
export const nomeMese = (m, anno = false) => new Intl.DateTimeFormat('it-IT', { timeZone: 'UTC', month: 'long', ...(anno ? { year: 'numeric' } : {}) }).format(Date.parse(`${m}-01T00:00:00Z`));
export const nomeGiorno = (g) => new Intl.DateTimeFormat('it-IT', { timeZone: 'UTC', day: 'numeric', month: 'long' }).format(Date.parse(`${g}T00:00:00Z`));

/** The address to share; a page of a painting is `quadri/<slug>`. */
export const linkDi = (c) => `${location.origin}/${c.pagina ?? 'home'}${c.pagina?.startsWith('quadri/') ? '/' : ''}?da=${c.codice}`;

/** Copies, and says so on the button; without the permission the link itself is shown to be copied by hand. */
export async function copia(testo, bottone, testi) {
  const prima = (bottone.dataset.prima ??= bottone.textContent);
  try {
    await navigator.clipboard.writeText(testo);
    bottone.textContent = testi['area.visite.campagne.copiato'];
    setTimeout(() => (bottone.textContent = prima), 2000);
  } catch {
    const pronto = el('output', 'ges__pronto', testo);
    if (!bottone.nextElementSibling?.classList.contains('ges__pronto')) bottone.after(pronto);
  }
}

/** A line of a list: a name, a line under it, a number with its word. `href` or a click opens it. */
export function riga({ nome, sotto, valore, parola, href, foto = null, nuova = false }) {
  const nodo = el(href ? 'a' : 'div', 'ges__riga', foto, el('span', '', el('strong', '', nome), sotto ? el('small', '', sotto) : null), el('b', '', valore, parola ? el('small', '', parola) : null), href ? icona(FRECCIA, 20) : null);
  if (href) nodo.href = href;
  nodo.toggleAttribute('data-nuova', nuova);
  return el('li', '', nodo);
}

/**
 * The one next step, and a way to the others.
 * @param {HTMLElement} dove
 * @param {{ passi: { titolo: string, sotto?: string, premi: string, href: string }[], niente: object, tutti: string }} dati
 *   `niente`: the step shown when nothing waits; `tutti`: the page that lists them when they are many;
 *   `tx` and `tanti` read `area.inizio.*`
 */
export function disegnaPassi(dove, { passi, niente, tutti, tx, tanti }) {
  const carta = ({ titolo, sotto, premi, href }, sopra) => {
    const vai = el('a', 'ges__primo', premi);
    vai.href = href;
    return el('div', 'ges__carta ges__passo', el('div', '', sopra ? el('small', '', sopra) : null, el('strong', '', titolo), sotto ? el('small', '', sotto) : null), vai);
  };
  if (passi.length === 0) {
    const nodo = carta(niente);
    nodo.classList.add('ges__passo--fatto');
    nodo.querySelector('.ges__primo').className = 'ges__secondo';
    nodo.querySelector('strong').prepend(icona(SPUNTA));
    return dove.replaceChildren(nodo);
  }
  const [primo, ...altri] = passi;
  dove.replaceChildren(carta(primo, tx('passo')));
  if (altri.length === 0) return undefined;
  const tanteCose = altri.length >= PASSI;
  const resto = el(tanteCose ? 'a' : 'button', 'ges__link', tanti('altre', altri.length));
  if (tanteCose) resto.href = tutti;
  else {
    resto.type = 'button';
    resto.addEventListener('click', () => {
      const nuovi = altri.map((p) => carta(p));
      resto.replaceWith(...nuovi);
      nuovi[0].querySelector('a').focus();
    });
  }
  dove.append(resto);
  return undefined;
}

/** @param {HTMLElement} root with `data-testi`; `tx` reads `area.<prefisso>.*` */
export function strumenti(root, { prefisso = 'gestisci' } = {}) {
  const testi = JSON.parse(root.dataset.testi);
  const tx = (chiave, valori) => componi(testi[`area.${prefisso}.${chiave}`] ?? '', valori);
  return {
    testi,
    tx,
    tanti: (chiave, n, valori) => tx(`${chiave}.${n === 1 ? 'uno' : 'tanti'}`, { n: numero(n), ...valori }),
    q: (nome) => root.querySelector(`[data-g="${nome}"]`),
  };
}

/**
 * Runs a page: `carica()` reads the data, `mostra(nome, resto)` fills the view the
 * hash names (`#campagna/x` → 'campagna', 'x') and returns the view to show.
 * `ruolo`: only for who has it, as a first page is; the others open to both.
 */
export function pagina(root, { carica, mostra = () => '', errore = null, ruolo = null }) {
  let dentro = false;
  let giro = 0; // the newest load wins
  const riquadro = root.querySelector('[data-g="errore"]');
  function vai({ fuoco = true } = {}) {
    const [nome, ...resto] = decodeURIComponent(location.hash.slice(1)).split('/');
    const vista = mostra(nome, resto.join('/')) ?? '';
    const viste = [...root.querySelectorAll('[data-vista]')];
    if (viste.length === 0) return;
    for (const v of viste) v.hidden = v.dataset.vista !== vista;
    // The page's own title only stands over its first view.
    const h1 = document.querySelector('.area h1');
    if (h1) h1.hidden = vista !== '';
    if (!fuoco) return;
    window.scrollTo(0, 0);
    root.querySelector(`[data-vista="${vista}"] h1[tabindex]`)?.focus({ preventScroll: true });
  }
  async function parti() {
    const mio = ++giro;
    if (riquadro) riquadro.hidden = true;
    try {
      await carica();
    } catch {
      if (mio !== giro) return;
      if (riquadro) riquadro.hidden = false;
      errore?.();
      return;
    }
    if (mio !== giro) return;
    vai({ fuoco: dentro });
    dentro = true;
  }
  const suo = (chi) => ruolo === null || chi?.ruolo === ruolo;
  window.addEventListener('hashchange', () => dentro && vai());
  for (const b of root.querySelectorAll('[data-indietro]')) b.addEventListener('click', () => (location.hash = ''));
  root.querySelector('[data-g="riprova"]')?.addEventListener('click', parti);
  areaAperta.then((chi) => {
    if (suo(chi)) parti();
    // Signed out, or someone else signed in: nothing of the area stays in the page.
    window.addEventListener('casa-di-marina:accesso', async () => {
      dentro = false;
      giro++;
      for (const v of root.querySelectorAll('[data-vista]')) v.hidden = true;
      root.querySelector('[data-g="passi"]')?.replaceChildren();
      if (!sessioneSalvata()) return;
      const adesso = await apiArtista('accesso').catch(() => null);
      if (adesso && suo(adesso)) parti();
    });
  });
  return { ricarica: carica, vai };
}
