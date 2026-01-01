// "I miei quadri in vendita" in the browser (0.4-T3, rebuilt in 0.4-T6): the
// camera walks sideways along the white wall, one painting at a time (D92,
// D93), and zooms into a painting the way the hallway does, the whole scene
// moving in towards it (D97). The layout is computed here from the scene's
// size and src/data/muro-bianco-scena.json (never per frame); the math is in
// muro-bianco.mjs, the walk's lock and background mix in corridoio-walk.mjs
// (the hallway's), the cart in quadri-preferenze.mjs and carrello-client.mjs.
// The animals (muro-animali-client.mjs) are loaded when the page is idle.
//
// 0.6-T8 (D108, D201): a tap on a painting, or its "Vedi", opens the hallway's
// "Vedi" here: the camera moves up to the painting and the details panel opens
// beside it (`vista`). The zoom starts from there or from the wall and goes
// back to where it started. "Salta a…" and its filters are the hallway's too.
import { EVENTO_PREFERENZE, annunciaPreferenze, browserStorage, createPreferenze } from './quadri-preferenze.mjs';
import { EVENTO_CARRELLO, annunciaCarrello } from './carrello-client.mjs';
import { EASINGS, zoomLayout } from './corridoio-geometry.mjs';
import { createWalkController } from './corridoio-walk.mjs';
import { applicaFiltro, createFiltri } from './filtri-quadri-client.mjs';
import { EVENTO_DISPONIBILITA, statoQuadro } from './disponibilita-client.mjs';
import { riempiPannello } from './quadro-pannello-client.mjs';
import { guardaQuadro } from './visite-client.mjs';
import { ascoltaSwipe } from './swipe.mjs';
import { createSaltaMenu } from './salta-a-client.mjs';
import { isUnlocked, menuEntries, planJump } from './salta-a.mjs';
import {
  AIUTO_ATTESA_MS,
  AIUTO_DURATA_MS,
  cameraCss,
  cameraTra,
  clampPan,
  coverBand,
  eyeMap,
  postoEtichette,
  fitSize,
  maxScale,
  mostraAiuto,
  stripShift,
  vistaCamera,
  wallPositions,
  wallScale,
  zoomAround,
  zoomOfferto,
} from './muro-bianco.mjs';
import { mulberry32 } from './animali.mjs';
import { spargiArredi } from './muro-arredi.mjs';
import { quadroDaIndirizzo } from './link-quadro.mjs';
import muroArredi from '../data/muro-arredi.json';

const DOUBLE_TAP_MS = 350;
const DOUBLE_TAP_PX = 30;
const TAP_MOVE_PX = 10;
const TAP_MS = 300;
// A slow press still opens a painting; only the double tap asks for quick ones.
const PRESS_MS = 1000;
const PINCH_START_RATIO = 1.12;
const DOUBLE_TAP_SCALE = 2.5;
const WHEEL_GAP_MS = 80;
const COOL_MS = 150;
const JUMP_IMAGE_MS = 2500;
const AIUTO_KEY = 'casa-di-marina.muro-aiuto';
const PRELOAD_NEIGHBOURS = 1;

const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

/** The pixel width of the srcset candidate the browser picked (naturalWidth is in CSS px there). */
function candidateWidth(srcset, currentSrc) {
  for (const part of srcset.split(',')) {
    const [url, descriptor] = part.trim().split(/\s+/);
    if (url && currentSrc.endsWith(url) && /^\d+w$/.test(descriptor ?? '')) return Number.parseInt(descriptor, 10);
  }
  return null;
}

function isTypingTarget(el) {
  return el instanceof Element && Boolean(el.closest('input, textarea, select, [contenteditable="true"]'));
}

/**
 * @param {HTMLElement} root the `[data-muro]` section
 * @param {ReturnType<typeof createPreferenze>} [prefs] the store shared with the cart drawer (0.4-T4)
 * @param {{ scena: object }} options `scena`: muro-bianco-scena.json
 */
export function initMuro(root, prefs = createPreferenze(browserStorage()), { scena } = {}) {
  const camera = root.querySelector('[data-camera]');
  const parete = root.querySelector('[data-parete]');
  // The filter in the address takes the paintings that don't match off the wall
  // before anything reads them; each keeps its number and its size (D174).
  const filtro = applicaFiltro(root, window.location.search, '[data-item]');
  const items = [...root.querySelectorAll('[data-item]')];
  const prev = root.querySelector('[data-prec]');
  const next = root.querySelector('[data-succ]');
  const stato = root.querySelector('[data-stato]');
  const riduci = root.querySelector('[data-riduci]');
  const titolo = root.querySelector('.muro__titolo');
  const farfalleLayer = root.querySelector('[data-farfalle]');
  const cartButton = root.querySelector('[data-carrello-apri]');
  const cartDialog = root.querySelector('[data-carrello-dialog]');
  const pannello = root.querySelector('[data-vista]');
  const salta = root.querySelector('[data-salta]');
  const saltaDialog = root.querySelector('[data-salta-menu]');
  const stripA = root.querySelector('[data-sfondo="a"]');
  if (!scena || !camera || !parete || items.length === 0 || !riduci || !farfalleLayer) return null;

  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const portraitQuery = window.matchMedia('(orientation: portrait)');
  const imageOrientations = (root.dataset.fondo ?? '').split(' ').filter(Boolean);
  const sizesCm = items.map((item) => ({
    w: Number.parseFloat(item.style.getPropertyValue('--w-cm')) || 60,
    h: Number.parseFloat(item.style.getPropertyValue('--h-cm')) || 60,
  }));
  // The whole room's largest painting, also with a filter on: the scale stays the same.
  const maxCm = {
    w: Number.parseFloat(root.style.getPropertyValue('--max-w-cm')) || Math.max(...sizesCm.map((s) => s.w)),
    h: Number.parseFloat(root.style.getPropertyValue('--max-h-cm')) || Math.max(...sizesCm.map((s) => s.h)),
  };
  root.style.setProperty('--ui-fade', `${scena.zoom.uiFadeMs}ms`);

  // The state the animals and the capture scripts read.
  let cameraX = 0; // cm along the wall
  let walking = null;
  let ghost = null;
  let crossfading = false;
  /** @type {null | object} */
  let zoom = null;
  /** "Vedi": { phase: 'in' | 'open' | 'out', item, skip }; stays 'open' under a zoom that started from it.
   * @type {null | { phase: string, item: HTMLElement, skip: boolean }} */
  let vista = null;
  let risincronizzaPannello = () => {};
  const daVicino = () => Boolean(zoom || vista);
  const inMovimento = () => Boolean((zoom && zoom.phase !== 'open') || (vista && vista.phase !== 'open'));
  let pendingLayout = false;
  let animali = null;
  const rm = () => reduceMotion.matches;

  // ---- Cart toggle (D84) ----
  // The cart drawer (0.4-T4) shares `prefs`; it and the toggles tell each other
  // about a change with an event on `document`.
  const toggles = [...root.querySelectorAll('[data-carrello]')];
  const syncToggle = (button) => {
    const inCart = prefs.nelCarrello(button.dataset.slug);
    button.setAttribute('aria-pressed', String(inCart));
    button.setAttribute('aria-label', inCart ? root.dataset.testoNelCarrello : root.dataset.testoAggiungi);
    button.querySelector('[data-carrello-parole]').textContent = inCart ? root.dataset.testoNelCarrello : root.dataset.testoAggiungiBreve;
  };
  for (const button of toggles) {
    syncToggle(button);
    button.addEventListener('click', () => {
      prefs.toggleCarrello(button.dataset.slug);
      syncToggle(button);
      annunciaCarrello('muro');
    });
  }
  document.addEventListener(EVENTO_CARRELLO, () => {
    toggles.forEach(syncToggle);
    risincronizzaPannello();
    animali?.dialog(); // the cart button appears and goes: the free wall changes
  });

  // ---- Reserved and sold (0.7-T3, D216) ----
  // The waiting list is in the panel of "Vedi" (0.7-T13, D297).
  for (const el of root.querySelectorAll('[data-avvisami]')) {
    el.addEventListener('click', () => el.closest('[data-item]').querySelector('[data-vedi]').click());
  }
  // The published state is in the page; an answer of Marina's, or a reservation
  // that ends, arrives while it is open.
  for (const el of root.querySelectorAll('[data-prezzo-testo]')) el.dataset.pubblicato = el.textContent;
  document.addEventListener(EVENTO_DISPONIBILITA, () => {
    for (const button of toggles) {
      const item = button.closest('[data-item]');
      const stato = statoQuadro(button.dataset.slug);
      const testo = stato === 'venduto' ? root.dataset.testoVenduto : root.dataset.testoRiservato;
      const conFuoco = document.activeElement === button;
      button.hidden = stato !== null;
      if (conFuoco && stato) item.querySelector('[data-vedi]').focus({ preventScroll: true });
      const prezzo = item.querySelector('[data-prezzo-testo]');
      if (prezzo) prezzo.textContent = stato ? testo : prezzo.dataset.pubblicato;
      // A painting shown without a price has no card: the state goes in the button's place.
      const tenuto = item.querySelector('[data-tenuto]');
      tenuto.hidden = stato === null || prezzo !== null;
      tenuto.textContent = tenuto.hidden ? '' : testo;
      item.querySelector('[data-avvisami]').hidden = stato !== 'riservato';
    }
    if (vista) riempiVista(vista.item);
    scheduleLayout(); // the cards changed size
  });

  // The account sync may rewrite ♡ while the panel is open (0.6-T6).
  window.addEventListener(EVENTO_PREFERENZE, (event) => {
    if (event.detail?.origine === 'account') risincronizzaPannello();
  });

  // ---- Zoom hint (D139, D150): one popup after 7 s at rest, once per browser ----
  const hintZone = root.querySelector('[data-aiuto]');
  let hintCard = null;
  let hintCloseTimer = 0;
  let hintTimer = 0;
  let hintAcc = 0; // ms at rest on this painting so far
  let hintSince = null; // when the clock last started, null while paused
  let hintShown = false;
  let zoomedOnce = false;
  const hintSeen = () => {
    try {
      return window.localStorage.getItem(AIUTO_KEY) === '1';
    } catch {
      return false;
    }
  };
  const hintRemember = () => {
    try {
      window.localStorage.setItem(AIUTO_KEY, '1');
      // 0.6-T6 (D209): the account sync saves the acknowledgement too.
      annunciaPreferenze('locale');
    } catch {
      /* no storage: the hint may come back next visit */
    }
  };
  /** A dialog other than the details panel, which is part of the scene. */
  const dialogOpen = () => [...document.querySelectorAll('dialog[open]')].some((d) => d !== pannello);
  const hintBlocked = () => daVicino() || controller.busy || crossfading || document.hidden || dialogOpen();

  function hintStop() {
    clearTimeout(hintTimer);
    if (hintSince !== null) hintAcc += performance.now() - hintSince;
    hintSince = null;
  }

  function hideHint() {
    clearTimeout(hintCloseTimer);
    hintCard?.remove();
    hintCard = null;
  }

  /** Runs the 7 s clock while the painting rests, pauses it otherwise; hides the popup when something takes over. */
  function hintSync() {
    if (hintCard && hintBlocked()) hideHint();
    if (hintBlocked() || hintShown || zoomedOnce || hintSeen()) {
      hintStop();
      return;
    }
    if (hintSince === null) {
      hintSince = performance.now();
      hintTimer = setTimeout(hintFire, Math.max(0, AIUTO_ATTESA_MS - hintAcc));
    }
  }

  /** A step, a zoom or a rotation: the count starts again. */
  function hintRestart() {
    hintStop();
    hintAcc = 0;
    hideHint();
    hintSync();
  }

  function hintFire() {
    if (hintSince === null) return;
    hintSince = null;
    hintAcc = AIUTO_ATTESA_MS;
    const show = mostraAiuto({
      visto: hintShown || hintSeen(),
      giaZoomato: zoomedOnce,
      fermoMs: hintAcc,
      visibile: !document.hidden,
    });
    if (show) showHint();
  }

  /** Under the current painting's label; above the painting if there is no room; never over the painting or the arrows. */
  function placeHint() {
    if (!hintCard) return;
    const item = items[controller.index];
    const s = root.getBoundingClientRect();
    const quadro = item.querySelector('[data-quadro]').getBoundingClientRect();
    const label = item.querySelector('.muro__cartellino').getBoundingClientRect();
    const gap = 12;
    const width = Math.min(288, L.W - 2 * (0.02 * L.W + 48 + 8));
    hintCard.style.width = `${width}px`;
    const height = hintCard.offsetHeight;
    let top = label.bottom - s.top + gap;
    if (top + height > L.H - 4) {
      const above = quadro.top - s.top - gap - height;
      // Better over the room's title for a moment than cut off, or over the buttons.
      top = above >= 0 ? above : L.H - height - 4;
    }
    hintCard.style.left = `${Math.round((L.W - width) / 2)}px`;
    hintCard.style.top = `${Math.round(top)}px`;
  }

  function showHint() {
    if (!hintZone) return;
    hintShown = true;
    hintRemember();
    const card = document.createElement('div');
    card.className = 'muro__consiglio-carta';
    const text = document.createElement('span');
    text.textContent = root.dataset.testoAiuto ?? '';
    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'muro__consiglio-chiudi';
    close.textContent = root.dataset.testoAiutoChiudi ?? '';
    close.addEventListener('click', hideHint);
    card.append(text, close);
    hintZone.append(card);
    hintCard = card;
    placeHint();
    void card.offsetWidth; // the fade starts from opacity 0
    card.classList.add('muro__consiglio-carta--dentro');
    hintCloseTimer = setTimeout(hideHint, AIUTO_DURATA_MS);
  }

  document.addEventListener('visibilitychange', hintSync);
  new MutationObserver(hintSync).observe(document.body, { subtree: true, attributes: true, attributeFilter: ['open'] });

  // ---------------------------------------------------------------------
  // Layout: the wall in px for this scene (on load, resize and rotation)
  // ---------------------------------------------------------------------
  const stripCopies = [];
  /** What stands along the wall on this visit, each in its gap: 0 left of painting 1, then after each one (0.9.3-T3, D478). */
  const arredi = [];

  function mettiArredi() {
    const modelli = new Map([...root.querySelectorAll('[data-arredo]')].map((el) => [el.dataset.arredo, el]));
    if (modelli.size === 0) return;
    // Repeatable for the capture scripts, never on the production site.
    const seme = new URLSearchParams(window.location.search).get('seed');
    const caso = root.dataset.seed === 'si' && seme !== null && Number.isInteger(Number(seme)) ? mulberry32(Number(seme)) : Math.random;
    for (const { nome, spazio, specchio } of spargiArredi(items.length + 1, muroArredi, caso)) {
      const modello = modelli.get(nome);
      const el = muroArredi.piante.includes(nome) ? modello.cloneNode(true) : modello;
      el.hidden = false;
      el.classList.toggle('muro__arredo--specchio', specchio);
      if (el !== modello) modello.before(el);
      arredi.push({ el, spazio });
    }
  }

  function buildStrip() {
    if (!stripA) return;
    const middle = stripA.querySelector('[data-copia]');
    if (!middle) return;
    middle.dataset.copia = '0';
    // One copy each side covers the scene wherever the strip is, one more what "Vedi" and the zoom show of it.
    for (const slot of [-2, -1, 0, 1, 2]) {
      const copy = slot === 0 ? middle : middle.cloneNode(true);
      copy.dataset.copia = String(slot);
      stripA.append(copy);
      stripCopies.push(copy);
    }
  }

  /** Between which rows (scene px) the paintings and their labels must stay. */
  function bordiEtichette(orientation, beamBottomY, basso) {
    const gap = 8;
    // In portrait the painting hangs under the title, in landscape beside it.
    const sopra = titolo && orientation === 'verticale' ? titolo.offsetTop + titolo.offsetHeight : beamBottomY;
    return { alto: Math.max(0, sopra) + gap, basso: basso - gap };
  }

  function computeLayout() {
    const W = root.clientWidth;
    const H = root.clientHeight;
    const orientation = portraitQuery.matches ? 'verticale' : 'orizzontale';
    const o = scena.orientations[orientation];
    const view = { W, H };
    const hasImage = imageOrientations.includes(orientation);
    const band = coverBand(hasImage ? o : null, view);
    const quota = muroArredi.quota[orientation];

    // The title sits under the beam, never on it.
    root.style.setProperty('--fascia', `${Math.max(0, Math.round(band.beamBottomY))}px`);

    // The air under the paintings: it counts in their labels' height, so it comes first.
    root.style.setProperty('--aria', `${Math.round(Math.min(24, Math.max(10, H * 0.034)))}px`);

    // 1. Each painting's size; 2. its label and card, measured once.
    let k = wallScale(view, maxCm, o.fill);
    let wPx = [];
    let hPx = [];
    const misura = () => {
      wPx = items.map((_, i) => Math.round(sizesCm[i].w * k));
      hPx = items.map((_, i) => Math.round(sizesCm[i].h * k));
      items.forEach((item, i) => {
        item.style.width = `${wPx[i]}px`;
        item.style.height = `${hPx[i]}px`;
        // On a small painting the price card would hide the picture: the page's style puts it below.
        item.classList.toggle('muro__item--piccolo', wPx[i] < scena.cartellinoSottoPx);
      });
    };
    misura();

    // The labels end inside the scene. A smaller scale makes
    // more paintings small, with a longer label, so it is worked out until it holds.
    const bordi = bordiEtichette(orientation, band.beamBottomY, H);
    let eyeY = o.eyeLine * H;
    for (let giro = 0; giro < 4; giro++) {
      const posto = postoEtichette(
        items.map((item, i) => {
          const label = item.querySelector('.muro__cartellino');
          return { hCm: sizesCm[i].h, sottoPx: label ? label.offsetTop + label.offsetHeight - hPx[i] : 0 };
        }),
        { eyeY: o.eyeLine * H, k, ...bordi },
      );
      eyeY = posto.eyeY;
      if (posto.k === k) break;
      k = posto.k;
      misura();
    }
    const eyeLine = eyeY / H;
    root.style.setProperty('--eye-line', eyeLine.toFixed(5)); // the arrows follow it
    const { yOf, hOf } = eyeMap(eyeLine, view, k, scena.eyeHeightCm);
    const boxes = items.map((item, i) => {
      const label = item.querySelector('.muro__cartellino');
      const card = item.querySelector('.muro__prezzo');
      const labelW = label ? label.offsetWidth : 0;
      // The card overhangs the painting's corner by a quarter of its size.
      const overhangX = card ? card.offsetWidth * 0.25 : 0;
      const overhangY = card ? card.offsetHeight * 0.25 : 0;
      const labelBottom = label ? label.offsetTop + label.offsetHeight : hPx[i];
      return {
        labelPx: Math.max(labelW, wPx[i] + 2 * overhangX),
        // From the painting's top to the lowest of its label and card.
        depthPx: Math.max(labelBottom, hPx[i] + overhangY),
        sporgenza: { x: overhangX, y: overhangY },
      };
    });

    // 3. Where each painting hangs along the wall (cm), and its box for the geckos.
    const xCm = wallPositions(
      items.map((_, i) => ({ wCm: sizesCm[i].w, labelPx: boxes[i].labelPx })),
      view,
      k,
      scena.spacing.marginPx,
      2 * quota * W,
    );
    const m = scena.gechi.labelMarginCm;
    const obstacles = items.map((_, i) => {
      const half = Math.max(wPx[i], boxes[i].labelPx) / 2 / k + m;
      const topY = eyeY - hPx[i] / 2;
      return { z0: xCm[i] - half, z1: xCm[i] + half, h0: hOf(topY + boxes[i].depthPx) - m, h1: hOf(topY) + m };
    });
    const largest = {
      halfCm: Math.max(...obstacles.map((r) => (r.z1 - r.z0) / 2)),
      h0: Math.min(...obstacles.map((r) => r.h0)),
      h1: Math.max(...obstacles.map((r) => r.h1)),
    };

    // 4. Place every painting on the wall (wall px: painting i's centre at xCm[i] * k).
    items.forEach((item, i) => {
      item.style.left = `${Math.round(xCm[i] * k - wPx[i] / 2)}px`;
      item.style.top = `${Math.round(eyeY - hPx[i] / 2)}px`;
    });

    // The plants and animals (0.9.3-T3), between the paintings; the geckos keep off them.
    arredi.forEach(({ el, spazio }) => {
      const x = (spazio === 0 ? -quota : quota) * W + xCm[Math.max(0, spazio - 1)] * k;
      el.style.left = `${x.toFixed(2)}px`;
      const [half, top] = [el.offsetWidth / 2 / k, el.offsetTop];
      obstacles.push({ z0: x / k - half, z1: x / k + half, h0: hOf(top + el.offsetHeight), h1: hOf(top) });
    });

    // 5. The background strip: its copies, each as `cover` draws it.
    const place = band.place;
    if (place && stripCopies.length > 0) {
      for (const copy of stripCopies) {
        const slot = Number(copy.dataset.copia);
        // A little over each other: no hairline of the page's colour between two of them.
        copy.style.left = `${place.x + slot * (place.width - 1.5)}px`;
        copy.style.top = `${place.y}px`;
        copy.style.width = `${place.width}px`;
        copy.style.height = `${place.height}px`;
        copy.style.right = 'auto';
        copy.style.bottom = 'auto';
        copy.style.transform = slot % 2 === 0 ? '' : 'scaleX(-1)';
        const img = copy.querySelector('img');
        if (img) img.sizes = `${Math.ceil(place.width)}px`;
      }
    }

    return {
      W,
      H,
      orientation,
      k,
      eyeY,
      yOf,
      hOf,
      xCm,
      wPx,
      hPx,
      obstacles,
      largest,
      beamBottomY: band.beamBottomY,
      skirtingTopY: band.skirtingTopY,
      copyW: place ? place.width : W,
      hasStrip: Boolean(place) && stripCopies.length > 0,
      // Live, kept by the walk, the zoom and the controller:
      index: L?.index ?? 0,
      cameraX,
      moving: Boolean(walking) || crossfading,
      sporgenze: boxes.map((b) => b.sporgenza),
      zooming: daVicino(),
    };
  }

  /** The wall's translation for a camera `x` cm along it. */
  const wallX = (x) => L.W / 2 - x * L.k;

  /** Puts the wall where the camera is (rounded at rest, so text stays sharp). */
  function placeWall(x, { round = true } = {}) {
    cameraX = x;
    L.cameraX = x;
    const px = wallX(x);
    parete.style.transform = `translate3d(${(round ? Math.round(px) : px).toFixed(2)}px, 0, 0)`;
    // The painted wall goes along with what hangs on it.
    if (L.hasStrip) stripA.style.transform = `translate3d(${stripShift(x, L.k, L.copyW).toFixed(2)}px, 0, 0)`;
  }

  buildStrip();
  mettiArredi();
  /** @type {ReturnType<typeof computeLayout>} */
  let L = null;
  L = computeLayout();

  /** D150: whether each painting reaches the minimum zoom on this screen; the zoom is offered only then. */
  function refreshOffered() {
    const dpr = window.devicePixelRatio || 1;
    for (const item of items) {
      const max = maxScale(Number(item.dataset.zoomWidth), fitFor(item).fitted.w, dpr, scena.zoom.dprMassimo);
      item.dataset.zoomMax = max.toFixed(2); // for the tests and the capture scripts
      item.dataset.zoom = zoomOfferto(max, scena.zoom.minimoOfferto) ? 'si' : 'no';
    }
  }
  refreshOffered();

  // ---------------------------------------------------------------------
  // At rest: the current painting, the arrows and the status line
  // ---------------------------------------------------------------------
  // The number in the room, which a filtered wall keeps (D174).
  const posizione = (index) => Number(items[index].dataset.posizione);
  const statusText = (index) => root.dataset.testoPosizione.replace('{n}', String(posizione(index))).replace('{totale}', String(filtro.tutti.length));

  function preload(index) {
    for (let j = index - PRELOAD_NEIGHBOURS; j <= index + PRELOAD_NEIGHBOURS; j++) {
      for (const img of items[j]?.querySelectorAll('.muro__img') ?? []) if (img.loading === 'lazy') img.loading = 'eager';
    }
  }

  /** The arrows (0.9.2-T2, D440): just outside the edges of the painting. Moved at rest, while they cannot be seen (0.9.2-T9, D464). */
  function posaFrecce(index) {
    const lato = prev?.offsetWidth || next?.offsetWidth;
    if (!lato) return;
    const x = L.wPx[index] / 2 + (L.W < 600 ? 4 : 12);
    root.style.setProperty('--freccia-x', `${Math.min(x, L.W / 2 - lato - 2)}px`);
  }

  function setCurrent(index) {
    L.index = index;
    items.forEach((item, i) => {
      item.toggleAttribute('data-current', i === index);
      item.removeAttribute('data-cammino');
    });
    const last = items.length - 1;
    for (const [button, hide, other] of [[prev, index === 0, next], [next, index === last, prev]]) {
      if (!button) continue;
      if (hide && document.activeElement === button) other?.focus();
      button.hidden = hide;
    }
    posaFrecce(index);
    if (stato) stato.textContent = statusText(index);
    preload(index);
    guardaQuadro(items[index].dataset.slug);
  }

  const startIndex = quadroDaIndirizzo(window.location.search, { posizioni: items.map((_, i) => posizione(i)), slugs: items.map((item) => item.dataset.slug) });

  // ---------------------------------------------------------------------
  // Walk (D92): one painting per step, the hallway's duration and easing
  // ---------------------------------------------------------------------
  const controller = createWalkController({
    count: items.length,
    index: startIndex,
    run: (from, to, done, kind) => runWalk(from, to, done, kind),
    onChange: ({ index, busy }) => {
      L.moving = Boolean(walking) || crossfading || busy;
      root.classList.toggle('muro--camminando', busy);
      if (busy) {
        hintRestart();
        return;
      }
      setCurrent(index);
      hintRestart();
      animali?.rest();
      if (pendingLayout) relayout();
    },
  });

  /** A step, or a jump of "Salta a…" (D201): a near painting is walked to, a far one fades (planJump). */
  function runWalk(from, to, done, kind) {
    const w = scena.walk;
    const reduced = rm();
    const plan =
      kind === 'jump'
        ? planJump(from, to, scena.saltaA, { reducedMotion: reduced, stepMs: w.durationMs })
        : { kind: reduced ? 'crossfade' : 'walk', steps: 1, durationMs: reduced ? w.reducedMotionMs : w.durationMs };
    items[from].setAttribute('data-cammino', '');
    items[to].setAttribute('data-cammino', '');
    animali?.walk(to, plan.kind === 'fade' ? plan.outMs + plan.inMs : plan.durationMs);
    if (plan.kind === 'fade') {
      fadeJump(from, to, plan, done);
      return;
    }
    if (plan.kind === 'crossfade') {
      const start = () => crossfade(from, to, done, plan.durationMs);
      if (kind === 'jump') pictureReady(to).then(start);
      else start();
      return;
    }
    // The paintings walked past are seen too.
    for (let i = Math.min(from, to) + 1; i < Math.max(from, to); i++) items[i].setAttribute('data-cammino', '');
    preload(to);
    parete.style.willChange = 'transform';
    if (stripA) stripA.style.willChange = 'transform';
    walking = { from, to, t0: null, done, last: L.xCm[from], steps: plan.steps, durationMs: plan.durationMs };
    L.moving = true;
    requestAnimationFrame(tick);
  }

  function tick(now) {
    if (!walking) return;
    const w = scena.walk;
    if (walking.t0 === null) walking.t0 = now;
    const t = Math.min(1, (now - walking.t0) / walking.durationMs);
    const p = EASINGS[w.easing](t);
    const x = L.xCm[walking.from] + p * (L.xCm[walking.to] - L.xCm[walking.from]);
    placeWall(x, { round: false });
    // The wall moves on screen by minus the camera's move; the butterflies follow it a little.
    animali?.nudge((walking.last - x) * L.k);
    walking.last = x;
    animali?.draw();
    if (t < 1) {
      requestAnimationFrame(tick);
      return;
    }
    const { done, to } = walking;
    walking = null;
    placeWall(L.xCm[to]);
    parete.style.willChange = '';
    if (stripA) stripA.style.willChange = '';
    animali?.draw();
    done();
  }

  /** Reduced motion: a short crossfade between the old wall (a clone, with its stretch of painted wall) and the new, still locked. */
  function crossfade(from, to, done, duration) {
    ghost?.remove();
    ghost = parete.cloneNode(false);
    ghost.removeAttribute('data-parete');
    ghost.style.transform = '';
    ghost.setAttribute('aria-hidden', 'true');
    ghost.inert = true;
    ghost.classList.add('muro__parete--ghost');
    const vecchia = parete.cloneNode(true);
    vecchia.removeAttribute('data-parete');
    if (stripA) {
      const sfondo = stripA.cloneNode(true);
      sfondo.removeAttribute('data-sfondo');
      ghost.append(sfondo);
    }
    ghost.append(vecchia);
    parete.after(ghost);
    items[from].removeAttribute('data-cammino');
    placeWall(L.xCm[to]);
    crossfading = true;
    L.moving = true;
    animali?.draw();
    let t0 = null;
    const step = (now) => {
      if (t0 === null) t0 = now;
      const t = duration <= 0 ? 1 : Math.min(1, (now - t0) / duration);
      ghost.style.opacity = String(1 - t);
      if (t < 1) {
        requestAnimationFrame(step);
        return;
      }
      ghost.remove();
      ghost = null;
      crossfading = false;
      done();
    };
    requestAnimationFrame(step);
  }

  /** The picture of painting `index` decoded, or the time is up. */
  function pictureReady(index) {
    preload(index);
    const img = items[index].querySelector('.muro__img');
    const decoded = img?.decode ? img.decode().catch(() => {}) : Promise.resolve();
    return Promise.race([decoded, new Promise((resolve) => setTimeout(resolve, JUMP_IMAGE_MS))]);
  }

  /** A far jump (D47): the scene fades out, the camera is set at the target, the scene fades back in. */
  function fadeJump(from, to, plan, done) {
    const ready = pictureReady(to);
    const fade = (ms, opacity, end) => {
      let t0 = null;
      const step = (now) => {
        if (t0 === null) t0 = now;
        const t = Math.min(1, (now - t0) / ms);
        camera.style.opacity = String(opacity(t));
        if (t < 1) requestAnimationFrame(step);
        else end();
      };
      requestAnimationFrame(step);
    };
    crossfading = true;
    L.moving = true;
    fade(plan.outMs, (t) => 1 - t, () => {
      items[from].removeAttribute('data-cammino');
      items[from].removeAttribute('data-current');
      placeWall(L.xCm[to]);
      animali?.draw();
      ready.then(() =>
        fade(plan.inMs, (t) => t, () => {
          camera.style.opacity = '';
          crossfading = false;
          done();
        }),
      );
    });
  }

  function go(delta) {
    if (daVicino()) return false;
    return controller.go(delta);
  }

  // ---- Input: buttons, keys, wheel, swipe (each is one step) ----
  prev?.addEventListener('click', () => go(-1));
  next?.addEventListener('click', () => go(1));

  document.addEventListener('keydown', (e) => {
    if (hintCard && e.key === 'Escape') hideHint();
    if (zoom) {
      if (e.key === 'Escape') {
        e.preventDefault();
        closeZoom();
      } else if (e.key === 'Tab' || e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        e.preventDefault();
        if (e.key === 'Tab' && zoom.phase === 'open') riduci.focus();
      }
      return;
    }
    if (vista) {
      // The contact or account popup over the scene keeps its own Escape.
      if (e.key !== 'Escape' || dialogOpen()) return;
      e.preventDefault();
      closeVista();
      return;
    }
    if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    if (isTypingTarget(e.target) || document.querySelector('dialog[open]')) return;
    e.preventDefault();
    go(e.key === 'ArrowRight' ? 1 : -1);
  });

  // Wheel: one painting per notch, whichever axis is stronger and whichever
  // way it turns. The sum is reset once a step starts, and nothing counts
  // until the walk has ended and the wheel's own tail (inertia) has died down.
  // Ctrl/⌘ + wheel zooms.
  let wheelAcc = 0;
  let wheelLast = 0;
  let wheelHeld = false;
  root.addEventListener(
    'wheel',
    (e) => {
      if (zoom) {
        e.preventDefault();
        if (zoom.phase !== 'open') return;
        if (e.ctrlKey || e.metaKey) {
          zoomByWheel(e);
        } else {
          const pan = clampPan({ x: zoom.state.x - e.deltaX, y: zoom.state.y - e.deltaY }, zoom.state.scale, zoom.fitted, zoom.view);
          zoom.state = { ...zoom.state, x: pan.x, y: pan.y };
          paint();
        }
        return;
      }
      if (e.ctrlKey || e.metaKey) {
        const item = e.target instanceof Element ? e.target.closest('[data-item]') : null;
        if (item && item === items[controller.index] && item.dataset.zoom === 'si' && e.target.closest('[data-quadro]')) {
          e.preventDefault();
          openZoom(item);
        }
        return;
      }
      if (e.target instanceof Element && e.target.closest('dialog')) return;
      e.preventDefault();
      if (vista) return;
      const now = performance.now();
      const gap = now - wheelLast;
      wheelLast = now;
      if (controller.busy) {
        // Ignored, not queued; the events that follow are its tail.
        wheelAcc = 0;
        wheelHeld = true;
        return;
      }
      if (wheelHeld) {
        if (gap < WHEEL_GAP_MS) return;
        wheelHeld = false;
      }
      if (gap > 250) wheelAcc = 0;
      const d = Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
      wheelAcc += e.deltaMode === 1 ? d * 16 : d;
      if (Math.abs(wheelAcc) >= scena.input.wheelStep) {
        const direction = wheelAcc > 0 ? 1 : -1;
        wheelAcc = 0;
        wheelHeld = true;
        go(direction);
      }
    },
    { passive: false },
  );

  // Swipe (0.8-T12: shared with the corridor). A mouse drag works here too.
  ascoltaSwipe(root, { vai: go, attivo: () => !daVicino(), minPx: scena.input.swipePx, mouse: true });

  // ---------------------------------------------------------------------
  // Zoom (D97, D85): the camera moves in; the photo takes over for pinch and pan
  // ---------------------------------------------------------------------
  let coolTimer = 0;
  /** `will-change` only while something moves; off 150 ms after, so the browser repaints sharp. */
  function warm() {
    clearTimeout(coolTimer);
    camera.style.willChange = 'transform';
  }
  function cool() {
    clearTimeout(coolTimer);
    coolTimer = setTimeout(() => {
      camera.style.willChange = '';
    }, COOL_MS);
  }

  /** The fit of `item` in this scene: its size and the zoom that fits it. */
  function fitFor(item) {
    const i = items.indexOf(item);
    const aspect = Number(item.dataset.aspect) || 1;
    const view = { W: L.W, H: L.H };
    const target = fitSize(aspect, view, scena.zoom.fitMargin);
    const s0 = Math.min(target.w / L.wPx[i], target.h / L.hPx[i]);
    const fitted = { w: L.wPx[i] * s0, h: L.hPx[i] * s0 };
    return { fitted, s0, view: { w: L.W, h: L.H } };
  }

  /** What cannot be pressed now. The status line stays reachable for screen readers (it announces the zoom). */
  function syncInert(item) {
    const vicino = daVicino();
    for (const el of [prev, next, salta]) if (el) el.inert = vicino;
    for (const el of item.querySelectorAll('.muro__cartellino')) el.inert = vicino;
    for (const el of item.querySelectorAll('[data-lente]')) el.inert = Boolean(zoom);
  }

  /** The camera at rest on the current painting (the identity), and in "Vedi" on `item`. */
  const cameraRiposo = () => ({ cx: L.W / 2, cy: L.eyeY, s: 1 });
  function cameraVista(item) {
    const i = items.indexOf(item);
    return vistaCamera({ w: L.wPx[i], h: L.hPx[i] }, L.sporgenze[i], zoomLayout({ zoom: scena.vista }, L.W, L.H).painting);
  }
  let camAttuale = null; // null: at rest
  const misuraFissa = root.querySelectorAll('.muro__item :is(.muro__prezzo, .muro__lente)');
  function drawCamera(c) {
    camAttuale = c;
    camera.style.transform = c ? cameraCss(c, L.W / 2, L.eyeY) : '';
    // In "Vedi" the price card and the lens stay in view at their own size. Set on them, not
    // on the scene: there it restyled the whole page at every frame (0.9.6-T3).
    const scala = c && vista ? (1 / c.s).toFixed(5) : null;
    for (const el of misuraFissa) {
      if (scala) el.style.setProperty('--contro-scala', scala);
      else el.style.removeProperty('--contro-scala');
    }
  }

  const cameraNow = () => ({ cx: L.W / 2 + zoom.state.x, cy: L.H / 2 + zoom.state.y, s: zoom.s0 * zoom.state.scale });

  function paint({ animate = false } = {}) {
    if (!zoom || zoom.phase !== 'open') return;
    warm();
    camera.style.transition = animate && !rm() ? 'transform 0.25s ease' : 'none';
    drawCamera(cameraNow());
    cool();
  }

  let sharpToken = 0;
  /** A sharper photo of `item` for a painting `width` CSS px wide on screen. */
  async function loadSharp(item, width) {
    const hq = item.querySelector('[data-hq]');
    if (!hq || !item.dataset.zoomSrcset) return;
    const token = (sharpToken += 1);
    const big = new Image();
    big.decoding = 'async';
    big.sizes = `${Math.round(width)}px`;
    big.srcset = item.dataset.zoomSrcset;
    try {
      await big.decode();
    } catch {
      return; // the wall's photo stays
    }
    const aperto = zoom ?? vista;
    if (aperto?.item !== item || sharpToken !== token) return;
    hq.removeAttribute('srcset');
    hq.src = big.currentSrc;
    if (zoom) zoom.loadedWidth = candidateWidth(item.dataset.zoomSrcset, big.currentSrc);
    if (aperto.phase === 'open') hq.hidden = false;
  }

  /** Shows the sharp photo, if it has arrived; never while the camera first moves in. */
  function showSharp(item) {
    const hq = item.querySelector('[data-hq]');
    if (hq?.getAttribute('src')) hq.hidden = false;
  }

  function setScale(scale, point, { animate = false } = {}) {
    if (!zoom || zoom.phase !== 'open') return;
    const target = Math.min(zoom.max, Math.max(1, scale));
    const nextState = zoomAround(zoom.state, point, target);
    const pan = clampPan(nextState, target, zoom.fitted, zoom.view);
    zoom.state = { scale: target, x: pan.x, y: pan.y };
    paint({ animate });
    if (target > zoom.loadedScale * 1.15) {
      zoom.loadedScale = target;
      loadSharp(zoom.item, zoom.fitted.w * target);
    }
  }

  let mossa = 0; // a new move replaces the one that runs

  /** One timed move: frame(t) for t in [0, 1], honouring a skip of `ctx` (the zoom or "Vedi"); then done(). */
  function animate(ctx, duration, frame, done) {
    const id = (mossa += 1);
    let t0 = null;
    const step = (now) => {
      if (mossa !== id) return;
      if (t0 === null) t0 = now;
      let t = duration <= 0 ? 1 : Math.min(1, (now - t0) / duration);
      if (ctx.skip) t = 1;
      frame(t);
      if (t < 1) requestAnimationFrame(step);
      else done();
    };
    requestAnimationFrame(step);
  }

  /** The camera from where it is to `a`. */
  function moveCamera(ctx, a, done) {
    const z = scena.zoom;
    const da = camAttuale ?? cameraRiposo();
    ctx.skip = false;
    camera.style.transition = 'none';
    camera.style.opacity = '';
    if (rm()) {
      // No camera move: the scene fades out for half the time, jumps, fades in.
      let jumped = false;
      animate(ctx, z.reducedMotionMs, (t) => {
        if (t >= 0.5 && !jumped) {
          jumped = true;
          drawCamera(a);
        }
        camera.style.opacity = String(t < 0.5 ? 1 - 2 * t : 2 * t - 1);
      }, () => {
        camera.style.opacity = '';
        done();
      });
      return;
    }
    warm();
    animate(ctx, z.durationMs, (t) => drawCamera(cameraTra(da, a, EASINGS[z.easing](t))), () => {
      cool();
      done();
    });
  }

  /** Leaving the wall for a painting, by "Vedi" or straight by the zoom. */
  function avvicinati(item) {
    L.zooming = true;
    syncInert(item);
    zoomedOnce = true;
    hintRemember();
    hintRestart();
    document.dispatchEvent(new CustomEvent('muro:zoom', { detail: { open: true } }));
    animali?.zoom('in');
  }

  /** Back on the wall: the untouched resting picture. `focus`: what opened the painting. */
  function riposa(item, focus) {
    const hq = item.querySelector('[data-hq]');
    if (hq) hq.hidden = true; // its src stays
    drawCamera(null);
    camera.style.transition = '';
    root.classList.remove('muro--zoom', 'muro--ui-fuori', 'muro--vista');
    zoom = null;
    vista = null;
    risincronizzaPannello = () => {};
    L.zooming = false;
    syncInert(item);
    if (stato) stato.textContent = statusText(controller.index);
    document.dispatchEvent(new CustomEvent('muro:zoom', { detail: { open: false } }));
    (focus && getComputedStyle(focus).display !== 'none' ? focus : root).focus({ preventScroll: true });
    animali?.zoom(null);
    hintRestart();
    if (pendingLayout) relayout();
  }

  // ---------------------------------------------------------------------
  // The phone's back button closes what is open instead of leaving the room, as in the
  // hallway (0.9.6-T3): "Vedi" and the zoom have a history entry each.
  // ---------------------------------------------------------------------
  let voci = 0;
  /** Steps back made by the page itself, whose `popstate` is still to come. */
  let ritorni = 0;

  function annotaVoce() {
    voci += 1;
    history.pushState({ ...history.state, vedi: voci }, '');
  }

  /** Closed on the page: its entry goes too. */
  function togliVoce() {
    if (voci === 0) return;
    voci -= 1;
    ritorni += 1;
    history.back();
  }

  window.addEventListener('popstate', () => {
    if (ritorni > 0) {
      ritorni -= 1;
      return;
    }
    if (voci === 0) return;
    voci -= 1;
    const aperto = zoom ?? vista;
    if (!aperto) return;
    // The entry is gone already. Still on its way to the painting: straight there, and back out.
    aperto.indietro = true;
    if (aperto.phase === 'in') aperto.skip = true;
    else if (aperto === zoom) closeZoom();
    else closeVista();
  });

  // A link followed from "Vedi" takes the place of its entry: "back" returns to the painting.
  window.addEventListener('click', (e) => {
    const link = e.target instanceof Element ? e.target.closest('a[href]') : null;
    if (!link || voci === 0 || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || (link.target && link.target !== '_self') || link.origin !== location.origin) return;
    e.preventDefault();
    location.replace(link.href);
  });

  // ---------------------------------------------------------------------
  // "Vedi" (0.6-T8, D108): the hallway's camera move and details panel. The
  // panel is not modal: the painting beside it still takes the zoom's gestures.
  // ---------------------------------------------------------------------
  const pannelloBox = pannello?.querySelector('[data-zoom-panel]');

  function placePanel() {
    const r = zoomLayout({ zoom: scena.vista }, L.W, L.H).panel;
    Object.assign(pannelloBox.style, { left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, maxHeight: `${r.height}px` });
  }

  function showPanel() {
    placePanel();
    pannello.show();
    pannelloBox.scrollTop = 0;
    pannello.querySelector('[data-zoom-titolo]').focus({ preventScroll: true });
  }

  function riempiVista(item) {
    risincronizzaPannello = riempiPannello({
      root,
      dialog: pannello,
      slug: item.dataset.slug,
      titolo: item.getAttribute('aria-label') ?? '',
      prefs,
      prezzo: false, // the price card stays in view (D108)
      suCarrello: () => annunciaCarrello('vista'),
    });
  }

  function openVista(item) {
    if (!pannello || daVicino() || controller.busy || crossfading || item !== items[controller.index]) return false;
    vista = { phase: 'in', item, skip: false, indietro: false };
    annotaVoce();
    root.classList.add('muro--vista');
    riempiVista(item);
    avvicinati(item);
    const a = cameraVista(item);
    loadSharp(item, L.wPx[items.indexOf(item)] * a.s);
    moveCamera(vista, a, () => {
      vista.phase = 'open';
      showSharp(item);
      pannelloBox.style.opacity = '0';
      showPanel();
      animate(vista, scena.zoom.uiFadeMs, (t) => (pannelloBox.style.opacity = String(t)), () => {
        pannelloBox.style.opacity = '';
      });
      if (pendingLayout) relayout();
      if (vista.indietro) closeVista();
    });
    return true;
  }

  function closeVista() {
    if (!vista || zoom) return;
    if (vista.phase !== 'open') {
      vista.skip = true; // a press during a move jumps to its end
      return;
    }
    const { item } = vista;
    vista.phase = 'out';
    vista.skip = false;
    if (!vista.indietro) togliVoce();
    animate(vista, scena.zoom.uiFadeMs, (t) => (pannelloBox.style.opacity = String(1 - t)), () => {
      pannello.close();
      pannelloBox.style.opacity = '';
      animali?.zoom('out');
      const skip = vista.skip;
      moveCamera(vista, cameraRiposo(), () => riposa(item, item.querySelector('[data-vedi]')));
      vista.skip = skip;
    });
  }

  pannello?.querySelector('[data-zoom-chiudi]').addEventListener('click', closeVista);

  function openZoom(item, { point, scale = 1, pinch = false } = {}) {
    if (zoom || controller.busy || crossfading || item.dataset.zoom !== 'si' || !item.dataset.zoomSrcset) return false;
    if (item !== items[controller.index] || (vista && vista.phase !== 'open')) return false;
    const fit = fitFor(item);
    const max = maxScale(Number(item.dataset.zoomWidth), fit.fitted.w, window.devicePixelRatio || 1, scena.zoom.dprMassimo);
    const rect = item.querySelector('[data-quadro]').getBoundingClientRect();
    zoom = {
      phase: 'in',
      item,
      ...fit,
      state: { scale: 1, x: 0, y: 0 },
      max,
      loadedScale: Math.min(DOUBLE_TAP_SCALE, max),
      loadedWidth: null,
      skip: false,
      after: null,
      indietro: false,
    };
    annotaVoce();
    if (scale > 1 && point) {
      // `point` is a client position on the painting as it is now: where it is, relative to the painting's centre once fitted.
      zoom.after = {
        scale,
        rel: { x: ((point.x - rect.left) / rect.width - 0.5) * fit.fitted.w, y: ((point.y - rect.top) / rect.height - 0.5) * fit.fitted.h },
      };
    }
    root.classList.add('muro--zoom', 'muro--ui-fuori');
    if (vista) {
      if (pannello.open) pannello.close();
      pannelloBox.style.opacity = '';
      syncInert(item);
    } else {
      avvicinati(item);
    }
    loadSharp(item, zoom.fitted.w * zoom.loadedScale);
    moveCamera(zoom, cameraNow(), () => {
      zoom.phase = 'open';
      showSharp(item);
      riduci.hidden = false;
      if (!pinch) riduci.focus({ preventScroll: true });
      if (stato) stato.textContent = root.dataset.testoDialogo.replace('{titolo}', zoom.item.getAttribute('aria-label') ?? '');
      if (zoom.after) {
        const { scale: s, rel } = zoom.after;
        zoom.after = null;
        setScale(s, rel, { animate: true });
      }
      if (zoom.indietro) closeZoom();
    });
    return true;
  }

  function closeZoom() {
    if (!zoom) return;
    if (zoom.phase !== 'open') {
      zoom.skip = true; // a press during a move jumps to its end
      return;
    }
    const { item } = zoom;
    zoom.phase = 'out';
    if (!zoom.indietro) togliVoce();
    riduci.hidden = true;
    pointers.clear();
    gesture = null;
    if (vista) {
      // It started from "Vedi": back there.
      moveCamera(zoom, cameraVista(item), () => {
        zoom = null;
        root.classList.remove('muro--zoom', 'muro--ui-fuori');
        syncInert(item);
        showPanel();
        if (pendingLayout) relayout();
      });
      return;
    }
    animali?.zoom('out');
    moveCamera(zoom, cameraRiposo(), () => riposa(item, item.querySelector('[data-vedi]')));
  }

  const toCenter = (clientX, clientY) => {
    const r = root.getBoundingClientRect();
    return { x: clientX - r.left - r.width / 2, y: clientY - r.top - r.height / 2 };
  };

  function zoomByWheel(e) {
    if (!zoom || zoom.phase !== 'open') return;
    const factor = Math.exp(-e.deltaY * (e.deltaMode === 1 ? 0.05 : 0.01));
    setScale(zoom.state.scale * factor, toCenter(e.clientX, e.clientY));
  }

  riduci.addEventListener('click', closeZoom);
  root.addEventListener('click', (e) => {
    const lens = e.target instanceof Element ? e.target.closest('[data-lente]') : null;
    if (lens) {
      openZoom(lens.closest('[data-item]'));
      return;
    }
    const vedi = e.target instanceof Element ? e.target.closest('[data-vedi]') : null;
    if (vedi) {
      openVista(vedi.closest('[data-item]'));
      return;
    }
    // A click on the wall around the painting and the panel closes "Vedi", as in the hallway.
    if (chiudibile && vista && !zoom && e.target instanceof Element && !e.target.closest('[data-quadro], dialog, button')) closeVista();
  });

  // ---- Pointers on the painting: drag to pan, pinch, double tap ----
  /** @type {Map<number, { x: number, y: number, startX: number, startY: number, startT: number }>} */
  const pointers = new Map();
  /** @type {null | { type: 'pan' | 'pinch', dist?: number, state?: object, mid?: {x:number,y:number} }} */
  let gesture = null;
  let wallItem = null; // the zoomable painting a gesture started on
  let lastTap = null;
  let chiudibile = false; // "Vedi" was already open when the press began

  const points = () => [...pointers.values()];
  const mid = (a, b) => toCenter((a.x + b.x) / 2, (a.y + b.y) / 2);

  function beginPinch() {
    const [a, b] = points();
    gesture = { type: 'pinch', dist: Math.max(1, distance(a, b)), state: zoom ? { ...zoom.state } : null, mid: mid(a, b) };
  }

  function trackDown(e, item) {
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY, startX: e.clientX, startY: e.clientY, startT: performance.now() });
    wallItem = item;
    if (pointers.size === 2) beginPinch();
    else if (zoom?.phase === 'open') gesture = { type: 'pan' };
  }

  root.addEventListener('pointerdown', (e) => {
    chiudibile = vista?.phase === 'open' && !zoom;
    if (!(e.target instanceof Element)) return;
    if (!zoom && vista && vista.phase !== 'open') {
      const here = { x: e.clientX, y: e.clientY };
      const doppio = vista.phase === 'in' && lastTap && performance.now() - lastTap.t < DOUBLE_TAP_MS && distance(lastTap, here) < DOUBLE_TAP_PX;
      lastTap = null;
      e.preventDefault();
      if (doppio && vista.item.dataset.zoom === 'si') {
        // A double tap on the wall: the first tap started "Vedi", the second goes on to the zoom.
        vista.phase = 'open';
        openZoom(vista.item, { point: here, scale: DOUBLE_TAP_SCALE });
      } else {
        vista.skip = true; // a tap during the move jumps to its end
      }
      return;
    }
    if (zoom) {
      if (zoom.phase !== 'open') {
        zoom.skip = true; // a tap during the move jumps to its end
        e.preventDefault();
        return;
      }
      if (e.target.closest('button')) return;
      trackDown(e, zoom.item);
      return;
    }
    const item = e.target.closest('[data-item]');
    if (!item || item !== items[controller.index]) return;
    if (!e.target.closest('[data-quadro]') || e.target.closest('button')) return;
    trackDown(e, item);
  });

  window.addEventListener('pointermove', (e) => {
    const p = pointers.get(e.pointerId);
    if (!p) return;
    const dx = e.clientX - p.x;
    const dy = e.clientY - p.y;
    p.x = e.clientX;
    p.y = e.clientY;
    if (pointers.size >= 2) {
      const [a, b] = points();
      if (!zoom) {
        // A pinch out on the painting starts the zoom (D85: only here).
        if (wallItem && gesture && distance(a, b) > gesture.dist * PINCH_START_RATIO) {
          if (openZoom(wallItem, { pinch: true })) gesture = null;
        }
        return;
      }
      if (zoom.phase !== 'open') return;
      if (gesture?.type !== 'pinch') beginPinch();
      const ratio = distance(a, b) / gesture.dist;
      const m = mid(a, b);
      const target = Math.min(zoom.max, Math.max(1, gesture.state.scale * ratio));
      const around = zoomAround(gesture.state, gesture.mid, target);
      const pan = clampPan({ x: around.x + (m.x - gesture.mid.x), y: around.y + (m.y - gesture.mid.y) }, target, zoom.fitted, zoom.view);
      zoom.state = { scale: target, x: pan.x, y: pan.y };
      paint();
      if (target > zoom.loadedScale * 1.15) {
        zoom.loadedScale = target;
        loadSharp(zoom.item, zoom.fitted.w * target);
      }
      return;
    }
    if (zoom?.phase === 'open' && gesture?.type === 'pan') {
      const pan = clampPan({ x: zoom.state.x + dx, y: zoom.state.y + dy }, zoom.state.scale, zoom.fitted, zoom.view);
      zoom.state = { ...zoom.state, x: pan.x, y: pan.y };
      paint();
    }
  });

  function endPointer(e, cancelled) {
    const p = pointers.get(e.pointerId);
    if (!p) return;
    pointers.delete(e.pointerId);
    const fermo = !cancelled && distance({ x: e.clientX, y: e.clientY }, { x: p.startX, y: p.startY }) < TAP_MOVE_PX;
    const durata = performance.now() - p.startT;
    const wasTap = fermo && durata < TAP_MS;
    // One finger, or the mouse's main button, on a painting on the wall: "Vedi" (D108).
    if (fermo && durata < PRESS_MS && pointers.size === 0 && !gesture && !daVicino() && wallItem && e.button === 0) openVista(wallItem);
    if (pointers.size === 1 && zoom?.phase === 'open') {
      gesture = { type: 'pan' };
    } else if (pointers.size === 0) {
      gesture = null;
    }
    if (!wasTap || pointers.size > 0) {
      if (pointers.size === 0) lastTap = null;
      return;
    }
    const now = performance.now();
    const here = { x: e.clientX, y: e.clientY };
    if (lastTap && now - lastTap.t < DOUBLE_TAP_MS && distance(lastTap, here) < DOUBLE_TAP_PX) {
      lastTap = null;
      if (zoom?.phase === 'open') {
        const target = zoom.state.scale > 1.05 ? 1 : Math.min(DOUBLE_TAP_SCALE, zoom.max);
        setScale(target, toCenter(here.x, here.y), { animate: true });
      } else if (!zoom && vista?.phase === 'open' && wallItem) {
        openZoom(wallItem, { point: here, scale: DOUBLE_TAP_SCALE });
      }
    } else {
      lastTap = { ...here, t: now };
    }
  }

  window.addEventListener('pointerup', (e) => endPointer(e, false));
  window.addEventListener('pointercancel', (e) => endPointer(e, true));

  // ---------------------------------------------------------------------
  // Resize and rotation: lay the wall out again (at rest, never mid-move)
  // ---------------------------------------------------------------------
  function relayout() {
    pendingLayout = false;
    L = computeLayout();
    refreshOffered();
    placeWall(L.xCm[controller.index]);
    posaFrecce(controller.index);
    hintRestart();
    if (zoom) {
      const fit = fitFor(zoom.item);
      Object.assign(zoom, fit);
      zoom.max = maxScale(Number(zoom.item.dataset.zoomWidth), fit.fitted.w, window.devicePixelRatio || 1, scena.zoom.dprMassimo);
      const pan = clampPan(zoom.state, zoom.state.scale, zoom.fitted, zoom.view);
      zoom.state = { ...zoom.state, x: pan.x, y: pan.y };
      paint();
    } else if (vista) {
      drawCamera(cameraVista(vista.item));
      placePanel();
    }
    animali?.layout();
  }

  let layoutRaf = 0;
  function scheduleLayout() {
    if (layoutRaf) return;
    layoutRaf = requestAnimationFrame(() => {
      layoutRaf = 0;
      const busy = controller.busy || crossfading || inMovimento();
      if (busy) {
        pendingLayout = true;
        return;
      }
      relayout();
    });
  }

  if ('ResizeObserver' in window) {
    new ResizeObserver(() => {
      const orientation = portraitQuery.matches ? 'verticale' : 'orizzontale';
      if (root.clientWidth === L.W && root.clientHeight === L.H && orientation === L.orientation) return;
      scheduleLayout();
    }).observe(root);
  } else {
    window.addEventListener('resize', scheduleLayout);
  }
  // Text widths change when the fonts arrive: measure the labels again then.
  document.fonts?.ready.then(scheduleLayout, () => {});

  // ---------------------------------------------------------------------
  // First picture, then the animals when the page is idle (D94, D95)
  // ---------------------------------------------------------------------
  // "Salta a…" (D201): the hallway's menu and filters, over this wall's paintings.
  if (salta && saltaDialog && isUnlocked(0, items.length, scena.saltaA, filtro.tutti.length)) {
    const filtri = saltaDialog.querySelector('[data-filtri-sezione]')
      ? createFiltri({
          state: filtro,
          button: salta,
          dialog: saltaDialog,
          getPosizione: () => posizione(controller.index),
          announce: root.querySelector('[data-salta-annuncio]'),
        })
      : null;
    const appesi = items.map((item) => ({ posizione: Number(item.dataset.posizione), titolo: item.getAttribute('aria-label') ?? '' }));
    const menu = createSaltaMenu({
      dialog: saltaDialog,
      button: salta,
      getEntries: () => menuEntries(appesi, new Set(), controller.index, { progressive: false }),
      onOpen: () => filtri?.prepara(),
      onChoose: (n) => {
        // Boxes ticked and not applied: the choice applies them and opens the wall on that painting.
        if (filtri?.cambiata()) filtri.scegli(n);
        else controller.jump(appesi.findIndex((q) => q.posizione === n));
      },
    });
    salta.hidden = false;
    salta.addEventListener('click', () => {
      if (!controller.busy && !crossfading && !daVicino()) menu.open();
    });
  }

  setCurrent(startIndex);
  placeWall(L.xCm[startIndex]);
  root.classList.add('muro--pronto');
  hintSync();

  const wallApi = {
    scene: root,
    parete,
    farfalleLayer,
    frame: () => L,
    /** The fixed controls in scene px: both arrows (a hidden one mirrored), title, "Salta a…", cart button. */
    rects() {
      const s = root.getBoundingClientRect();
      const rel = (el) => {
        if (!el || el.hidden || el.getClientRects().length === 0) return null;
        const r = el.getBoundingClientRect();
        return { left: r.left - s.left, top: r.top - s.top, right: r.right - s.left, bottom: r.bottom - s.top };
      };
      let a = rel(prev);
      let b = rel(next);
      if (a && !b) b = { ...a, left: L.W - a.right, right: L.W - a.left };
      else if (b && !a) a = { ...b, left: L.W - b.right, right: L.W - b.left };
      return [a, b, rel(titolo), rel(salta), rel(cartButton)].filter(Boolean);
    },
    /** The open cart drawer's panel, in scene px (it hides what is behind it). */
    drawer() {
      if (!(cartDialog instanceof HTMLDialogElement) || !cartDialog.open) return null;
      const s = root.getBoundingClientRect();
      const r = cartDialog.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) return null;
      return { left: r.left - s.left, top: r.top - s.top, right: r.right - s.left, bottom: r.bottom - s.top };
    },
  };

  if (cartDialog instanceof HTMLElement) {
    new MutationObserver(() => animali?.dialog()).observe(cartDialog, { attributes: true, attributeFilter: ['open'] });
  }

  function loadAnimali() {
    if (animali || !scena.animali?.attivi) return;
    const idle = window.requestIdleCallback ?? ((cb) => setTimeout(cb, 300));
    idle(
      () => {
        import('./muro-animali-client.mjs').then(
          ({ createMuroAnimali }) => {
            const options = { reducedMotion: rm() };
            // Repeatable animals for the capture scripts, never on the production site.
            const seedParam = new URLSearchParams(window.location.search).get('seed');
            if (root.dataset.seed === 'si' && seedParam !== null && Number.isInteger(Number(seedParam))) options.seed = Number(seedParam);
            animali = createMuroAnimali(scena, wallApi, options);
            animali.revealed();
            if (daVicino()) animali.zoom('in'); // opened before they were loaded
          },
          () => {},
        );
      },
      { timeout: 1000 },
    );
  }
  loadAnimali();

  return {
    prefs,
    go,
    openVista,
    closeVista,
    openZoom,
    closeZoom,
    setScale,
    get current() {
      return controller.index;
    },
    get zoom() {
      return zoom;
    },
    /** Read by the capture scripts. */
    get state() {
      return {
        index: controller.index,
        busy: controller.busy,
        cameraX,
        k: L.k,
        vista: vista?.phase ?? null,
        zoom: { phase: zoom?.phase ?? null, scale: zoom?.state.scale ?? 1 },
      };
    },
    get animali() {
      return animali ? animali.state : null;
    },
    /** The animals' handle, for the capture scripts that force a phase. */
    get animaliHandle() {
      return animali;
    },
  };
}
