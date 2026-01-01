// 0.5-T6 (D62, D152): registers the service worker and, on the first visit to
// each site version on a normal connection, preloads every page's images for
// this screen in the background, with a thin progress bar. The pure rules are
// in precarica.mjs; the build writes /precarica.json (scripts/precarica-build.mjs).

import { chiaveFatto, connessioneNormale, daPrecaricare, immaginiPerSchermo } from './precarica.mjs';

const CONCURRENTI = 4;
const BARRA_DOPO_MS = 500;
const SVANISCI_DOPO_MS = 250;

const connessione = () => navigator.connection;
const normale = () => {
  const c = connessione();
  return connessioneNormale({ saveData: c?.saveData, effectiveType: c?.effectiveType, downlink: c?.downlink });
};

function leggi(chiave) {
  try {
    return localStorage.getItem(chiave);
  } catch {
    return null;
  }
}

function scrivi(chiave, valore) {
  try {
    localStorage.setItem(chiave, valore);
  } catch {
    // No storage: the run may repeat on later visits, which is cheap (all cached).
  }
}

/** The bar: shown only when the run is still going after 500 ms. */
function creaBarra(etichetta) {
  const barra = document.createElement('div');
  barra.className = 'precarica-barra';
  barra.setAttribute('role', 'progressbar');
  barra.setAttribute('aria-label', etichetta);
  barra.setAttribute('aria-valuemin', '0');
  barra.setAttribute('aria-valuemax', '100');
  barra.setAttribute('aria-valuenow', '0');
  barra.hidden = true;
  const riempi = document.createElement('div');
  riempi.className = 'precarica-barra__riempi';
  barra.append(riempi);
  // Inside `main`, so that it sits in a landmark (axe's "region" rule); it is fixed, so it takes no space.
  (document.getElementById('main') ?? document.body).append(barra);

  let visibile = false;
  let finita = false;
  const timer = setTimeout(() => {
    if (finita) return;
    visibile = true;
    barra.hidden = false;
  }, BARRA_DOPO_MS);

  return {
    imposta(quota) {
      const pct = Math.round(Math.min(1, Math.max(0, quota)) * 100);
      barra.setAttribute('aria-valuenow', String(pct));
      riempi.style.transform = `scaleX(${pct / 100})`;
    },
    fine() {
      finita = true;
      clearTimeout(timer);
      this.imposta(1);
      if (!visibile || matchMedia('(prefers-reduced-motion: reduce)').matches) return barra.remove();
      barra.classList.add('precarica-barra--svanisce');
      setTimeout(() => barra.remove(), SVANISCI_DOPO_MS);
    },
    annulla() {
      finita = true;
      clearTimeout(timer);
      barra.remove();
    },
  };
}

function caricaFile(url) {
  return fetch(url, { credentials: 'same-origin' })
    .then((r) => r.arrayBuffer())
    .catch(() => {});
}

/** A detached <picture> or <img>: the browser picks the file it would show here. */
function caricaImmagine(item) {
  return new Promise((resolve) => {
    const img = document.createElement('img');
    img.addEventListener('load', resolve, { once: true });
    img.addEventListener('error', resolve, { once: true });
    img.decoding = 'async';
    const metti = (el, attrs) => {
      for (const [k, v] of Object.entries(attrs)) if (v) el.setAttribute(k, v);
    };
    if (item.tipo === 'picture') {
      const picture = document.createElement('picture');
      for (const s of item.sources) {
        const source = document.createElement('source');
        metti(source, s);
        picture.append(source);
      }
      picture.append(img);
      metti(img, { sizes: item.img.sizes, srcset: item.img.srcset });
      if (item.img.src) img.src = item.img.src;
    } else {
      metti(img, { sizes: item.sizes, srcset: item.srcset });
      if (item.src) img.src = item.src;
    }
    if (!img.getAttribute('src') && !img.getAttribute('srcset') && item.tipo !== 'picture') resolve();
  });
}

async function eseguiPool(lavori, { fermo, progresso }) {
  let prossimo = 0;
  const lavoratore = async () => {
    while (!fermo() && prossimo < lavori.length) {
      const lavoro = lavori[prossimo++];
      await lavoro();
      progresso();
    }
  };
  await Promise.all(Array.from({ length: CONCURRENTI }, lavoratore));
}

async function precarica(etichetta) {
  const risposta = await fetch('/precarica.json', { cache: 'no-store' });
  if (!risposta.ok) return;
  const elenco = await risposta.json();
  const chiave = chiaveFatto(elenco.versione);
  if (leggi(chiave)) return;

  let fermato = false;
  const ferma = () => {
    fermato = true;
  };
  addEventListener('pagehide', ferma, { once: true });
  connessione()?.addEventListener?.('change', () => {
    if (!normale()) ferma();
  });

  const verticale = matchMedia('(orientation: portrait)').matches;
  const pagine = daPrecaricare(elenco, location.pathname);
  const risorse = [...elenco.css, ...elenco.js, ...elenco.font];
  const lavori = [];
  pagine.forEach((p, i) => {
    lavori.push(() => caricaFile(p.url));
    for (const immagine of immaginiPerSchermo(p.immagini, verticale)) lavori.push(() => caricaImmagine(immagine));
    if (i === 0) for (const r of risorse) lavori.push(() => caricaFile(r));
  });
  if (pagine.length === 0) for (const r of risorse) lavori.push(() => caricaFile(r));

  const barra = creaBarra(etichetta);
  let fatti = 0;
  await eseguiPool(lavori, {
    fermo: () => fermato,
    progresso: () => barra.imposta(++fatti / lavori.length),
  });
  if (fermato) return barra.annulla();
  barra.fine();
  scrivi(chiave, '1');
}

function quandoInattivo(fn) {
  if ('requestIdleCallback' in window) requestIdleCallback(fn, { timeout: 2000 });
  else setTimeout(fn, 1500);
}

async function controllato() {
  await navigator.serviceWorker.ready;
  if (navigator.serviceWorker.controller) return true;
  return new Promise((resolve) => {
    const tempo = setTimeout(() => resolve(false), 4000);
    navigator.serviceWorker.addEventListener(
      'controllerchange',
      () => {
        clearTimeout(tempo);
        resolve(true);
      },
      { once: true },
    );
  });
}

function avvia() {
  // The layout adds the label only in preview builds with `attivo` on; `astro dev` registers nothing.
  const etichetta = document.querySelector('meta[name="precarica-etichetta"]')?.getAttribute('content');
  if (!etichetta || import.meta.env?.DEV || !('serviceWorker' in navigator)) return;
  const parti = async () => {
    try {
      await navigator.serviceWorker.register('/sw.js', { scope: '/' });
      // The worker keeps what the pages fetch even when nothing is preloaded.
      if (!normale() || !(await controllato())) return;
      quandoInattivo(() => precarica(etichetta).catch(() => {}));
    } catch {
      // No service worker (private window, blocked): the site works without.
    }
  };
  if (document.readyState === 'complete') parti();
  else addEventListener('load', parti, { once: true });
}

avvia();
