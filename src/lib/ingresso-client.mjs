// Drives both hall frames (0.2-T11 landscape, 0.2-T13 portrait): keeps each
// frame's hotspot layer aligned with the image's actual rendered content
// box, and plays a zoom-toward-the-doorway transition on click, reusing the
// transition module built for the home reveal's "Entra" (0.2-T10). Called
// once per `.ingresso-frame` (`data-ingresso-frame`); CSS alone decides
// which frame is visible (`@media (orientation: portrait)`), so rotating
// the device swaps frames with no reload and no script involvement beyond
// the resize listener below re-syncing whichever frame just became
// visible. Progressive enhancement: every hotspot is already a real
// `<a href>` positioned by the build as a reasonable default, so a visitor
// with JavaScript disabled still reaches every page, just without exact
// alignment or the animation.
import gsap from 'gsap';
import { shouldSkipTransition } from './reveal-motion.mjs';
import { runFadeTransition, runZoomTransition, defaultNavigate, watchBackNavigation } from './scene-transition.mjs';
import { computePortraitFrame, portaDelGesto } from './ingresso-hotspots.mjs';
import { FERMA, STRISCIATA_MS, STRISCIATA_PASSO_MS, freccia, momento, via } from './strisciata.mjs';
import { BORDO_PX, paginaIngrandita } from './swipe.mjs';
import usciteConfig from '../data/ingresso-uscite.json';
import { discardTurn, prepareTurn, resetTurn, runTurn } from './turn-client.mjs';
import scena from '../data/corridoio-scena.json';
import { initCavalletto } from './ingresso-cavalletto-client.mjs';

const TRANSITION_SECONDS = 0.8;
// runZoomTransition's defaults: the easel's tween must match them.
const ZOOM_SCALE = 1.5;
const ZOOM_BRIGHTNESS = 2.6;

function prefersReducedMotion() {
  return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/** The image's visible content box within its own layout box, as CSS
 * `object-fit: contain` would paint it: letterboxed on one axis whenever
 * the frame's aspect ratio differs from the image's own. Used for the
 * landscape frame (0.2-T11). */
export function containBox({ frameWidth, frameHeight, naturalWidth, naturalHeight }) {
  if (!frameWidth || !frameHeight || !naturalWidth || !naturalHeight) {
    return { left: 0, top: 0, width: frameWidth ?? 0, height: frameHeight ?? 0 };
  }
  const frameRatio = frameWidth / frameHeight;
  const imageRatio = naturalWidth / naturalHeight;
  if (imageRatio > frameRatio) {
    const width = frameWidth;
    const height = frameWidth / imageRatio;
    return { left: 0, top: (frameHeight - height) / 2, width, height };
  }
  const height = frameHeight;
  const width = frameHeight * imageRatio;
  return { left: (frameWidth - width) / 2, top: 0, width, height };
}

function decode(img) {
  if (typeof img.decode === 'function') return img.decode();
  if (img.complete) return Promise.resolve();
  return new Promise((resolve, reject) => {
    img.addEventListener('load', () => resolve(), { once: true });
    img.addEventListener('error', () => reject(new Error('image failed to load')), { once: true });
  });
}

// On a touch screen, where nothing can be pointed at: an arrow slides from each tile into its room, as
// a finger would, and the room lights up; one room after the other, soon after the hall has appeared
// and then again and again while nobody touches the screen (0.9.2-T1, D421; D454; the arrow D462).
const LUCE_DOPO_MS = 1000;
const LUCE_OGNI_MS = 7000;
const LUCE_VOLTE = 20;

/** The arrows from the tiles into the doors (strisciata.mjs). */
function preparaFrecce(luci, scena) {
  const livello = scena.querySelector('[data-ingresso-frecce]');
  let fotogramma = 0;
  const strade = () => {
    const s = scena.getBoundingClientRect();
    return [...luci.querySelectorAll('[data-luce]')].flatMap((luce) => {
      const gruppo = livello?.querySelector(`[data-freccia="${luce.dataset.luce}"]`);
      const tessera = scena.querySelector(`[data-stanza="${luce.dataset.luce}"]`);
      if (!gruppo || !tessera) return [];
      const t = tessera.getBoundingClientRect();
      const p = luce.lastElementChild.getBoundingClientRect();
      // From under the tile to the floor just inside the opening.
      const da = { x: t.left + t.width / 2 - s.left, y: t.top + 10 - s.top };
      const a = { x: p.left + p.width / 2 - s.left, y: Math.min(da.y - 40, p.top + p.height * 0.66 - s.top) };
      return [{ gruppo, strada: via(da, a) }];
    });
  };
  const disegna = ({ gruppo, strada }, dove) => {
    const f = freccia(strada, dove);
    gruppo.style.opacity = dove.opacita.toFixed(3);
    for (const forma of gruppo.querySelectorAll('path')) forma.setAttribute('d', f.d);
    for (const sfuma of gruppo.querySelectorAll('linearGradient')) {
      sfuma.setAttribute('x1', f.coda.x.toFixed(1));
      sfuma.setAttribute('y1', f.coda.y.toFixed(1));
      sfuma.setAttribute('x2', f.punta.x.toFixed(1));
      sfuma.setAttribute('y2', f.punta.y.toFixed(1));
    }
  };
  const ferma = () => {
    cancelAnimationFrame(fotogramma);
    for (const gruppo of livello?.children ?? []) gruppo.style.opacity = '0';
  };
  return {
    ferma,
    /** Reduced motion: all three at once, still. */
    mostra: () => strade().forEach((v) => disegna(v, FERMA)),
    lancia() {
      ferma();
      const tutte = strade();
      const inizio = performance.now();
      const passo = (ora) => {
        const ms = ora - inizio;
        tutte.forEach((v, i) => disegna(v, momento(Math.min(1, Math.max(0, (ms - i * STRISCIATA_PASSO_MS) / STRISCIATA_MS)))));
        if (ms < STRISCIATA_MS + (tutte.length - 1) * STRISCIATA_PASSO_MS) fotogramma = requestAnimationFrame(passo);
      };
      fotogramma = requestAnimationFrame(passo);
    },
  };
}

/** @returns {() => void} stops what is moving */
function passaLuce(luci, frame, scena) {
  const conMouse = matchMedia('(hover: hover) and (min-width: 900px)');
  const frecce = preparaFrecce(luci, scena);
  const visibile = () => !conMouse.matches && frame.getBoundingClientRect().width > 0;
  if (prefersReducedMotion()) {
    // Still arrows, until the first touch.
    const mostra = () => (visibile() ? frecce.mostra() : frecce.ferma());
    const via = () => {
      window.removeEventListener('resize', mostra);
      frecce.ferma();
    };
    window.addEventListener('resize', mostra);
    document.addEventListener('pointerdown', via, { once: true, passive: true });
    requestAnimationFrame(mostra);
    return via;
  }
  let volte = 0;
  let timer = 0;
  const spegni = () => {
    luci.classList.remove('ingresso-luci--passa');
    frecce.ferma();
  };
  const programma = (ms) => {
    clearTimeout(timer);
    if (volte < LUCE_VOLTE) timer = setTimeout(passa, ms);
  };
  function passa() {
    if (!document.hidden && visibile() && !document.querySelector('dialog[open], [popover]:popover-open')) {
      volte += 1;
      luci.classList.add('ingresso-luci--passa');
      frecce.lancia();
    }
    programma(LUCE_OGNI_MS);
  }
  luci.addEventListener('animationend', (event) => {
    if (event.target === luci.lastElementChild) spegni();
  });
  // A touch stops it, and the wait starts again.
  document.addEventListener('pointerdown', () => {
    spegni();
    volte = 0;
    programma(LUCE_OGNI_MS);
  }, { passive: true });
  programma(LUCE_DOPO_MS);
  return () => {
    clearTimeout(timer);
    spegni();
  };
}

/** A finger that moves from the floor or a tile towards a door goes in (0.9.2-T6, D454). */
function ascoltaGesto(scena, { attivo, porte, entra }) {
  let da = null;
  scena.addEventListener('touchstart', (event) => {
    const t = event.touches[0];
    const libero = event.touches.length === 1 && attivo() && !paginaIngrandita() && t.clientX >= BORDO_PX && t.clientX <= window.innerWidth - BORDO_PX;
    da = libero ? { x: t.clientX, y: t.clientY } : null;
  }, { passive: true });
  scena.addEventListener('touchmove', (event) => {
    if (!da || !event.cancelable) return;
    const t = event.touches[0];
    // Where the page has nothing to scroll, the browser leaves the movement to us.
    const root = document.documentElement;
    if (root.scrollHeight <= root.clientHeight + 1 && portaDelGesto(da, { x: t.clientX, y: t.clientY }, porte(), { minPx: 4 })) event.preventDefault();
  }, { passive: false });
  scena.addEventListener('touchend', (event) => {
    const t = event.changedTouches[0];
    const id = da && attivo() ? portaDelGesto(da, { x: t.clientX, y: t.clientY }, porte()) : null;
    da = null;
    if (id) entra(event, id);
  });
  scena.addEventListener('touchcancel', () => (da = null));
}

export function initIngressoUscite(frame) {
  const image = frame.querySelector('[data-ingresso-image]');
  const mist = frame.querySelector('[data-ingresso-mist]');
  const hotspotsLayer = frame.querySelector('[data-ingresso-hotspots]');
  const hotspots = frame.querySelectorAll('[data-ingresso-hotspot]');

  if (!image || !mist || !hotspotsLayer || hotspots.length === 0) return;

  // 0.5-T5, D148: the visitor's saved painting on the easel; set below, once the turn's preparation exists.
  let easelLayer = null;

  const fit = frame.dataset.fit === 'portrait-cover' ? 'portrait-cover' : 'contain';

  function syncLayout() {
    const frameRect = frame.getBoundingClientRect();
    if (frameRect.width === 0 || frameRect.height === 0) return; // this frame isn't the visible one right now

    const box =
      fit === 'portrait-cover'
        ? computePortraitFrame({
            frameWidth: frameRect.width,
            frameHeight: frameRect.height,
            naturalWidth: Number(frame.dataset.naturalWidth) || image.naturalWidth,
            naturalHeight: Number(frame.dataset.naturalHeight) || image.naturalHeight,
            minX: Number(frame.dataset.safeMinX) || 0,
            maxX: Number(frame.dataset.safeMaxX) || 100,
            minY: Number(frame.dataset.safeMinY) || 0,
          })
        : containBox({
            frameWidth: frameRect.width,
            frameHeight: frameRect.height,
            naturalWidth: image.naturalWidth,
            naturalHeight: image.naturalHeight,
          });

    if (fit === 'portrait-cover') {
      // The capped-crop cover fit isn't a standard CSS object-fit mode, so
      // the image's own box is sized/positioned directly; the frame clips
      // any part that extends past its edges, and the frame's own
      // background (the sampled ceiling colour) shows through the gap.
      image.style.width = `${box.width}px`;
      image.style.height = `${box.height}px`;
      image.style.left = `${box.left}px`;
      image.style.top = `${box.top}px`;
    }

    hotspotsLayer.style.left = `${box.left}px`;
    hotspotsLayer.style.top = `${box.top}px`;
    hotspotsLayer.style.width = `${box.width}px`;
    hotspotsLayer.style.height = `${box.height}px`;

    // 0.5-T5: the easel's layer lies over exactly the same box (the hall image's content box).
    if (easelLayer) {
      easelLayer.style.left = `${box.left}px`;
      easelLayer.style.top = `${box.top}px`;
      easelLayer.style.width = `${box.width}px`;
      easelLayer.style.height = `${box.height}px`;
    }
  }

  // 0.3-T6: the turn's overlay is prepared ahead (invisible), so the turn
  // starts the moment the doorway is chosen; rebuilt after a resize.
  const turnExit = usciteConfig.find((u) => u.turn);
  const turnHotspot = turnExit && frame.querySelector(`[data-ingresso-hotspot][data-id="${turnExit.id}"]`);
  const hallPage = frame.closest('.ingresso-page');
  let prepared = null;
  let prepareTimer;
  function schedulePrepare() {
    clearTimeout(prepareTimer);
    discardTurn(prepared);
    prepared = null;
    if (!turnHotspot || !hallPage || prefersReducedMotion()) return;
    prepareTimer = setTimeout(() => {
      if (frame.getBoundingClientRect().width === 0) return; // not the visible frame
      prepared = prepareTurn({ hallPage, hallFrame: frame, doorway: turnExit.frames[fit === 'portrait-cover' ? 'verticale' : 'orizzontale'] });
    }, 400);
  }

  // The easel appearing or going changes what the turn's overlay has to copy.
  easelLayer = initCavalletto(frame, {
    onChange: schedulePrepare,
    // The painting stands inside the studio (0.9-T13): choosing it goes in through the same door.
    onApri: (event, indirizzo) => {
      const porta = [...hotspots].find((h) => h.dataset.id === 'dimmi');
      if (porta) entra(event, porta, indirizzo);
    },
  }).layer;

  decode(image)
    .then(syncLayout)
    .then(schedulePrepare)
    .catch(() => {
      // Image failed to decode: leave the build-time fallback positions in place.
    });

  window.addEventListener('resize', syncLayout);
  window.addEventListener('orientationchange', syncLayout);
  window.addEventListener('resize', schedulePrepare);

  // 0.2-T14: back/forward-cache restore after a hotspot's zoom leaves this
  // frame's image scaled/brightened and its mist visible — reset to idle.
  watchBackNavigation({
    gsap,
    target: image,
    mist,
    root: frame,
    onReset: () => {
      uscendo = false;
      resetTurn();
      gsap.killTweensOf(nomi);
      for (const el of nomi) el.style.opacity = '';
      if (easelLayer) {
        gsap.killTweensOf(easelLayer);
        easelLayer.style.transform = '';
        easelLayer.style.filter = '';
      }
    },
  });

  // The easel goes with the hall picture during the doorway zoom (0.5-T5): the same scale about the same
  // point of the screen, brightening alike. (The picture's own zoom is runZoomTransition's, below.)
  function zoomEasel(focal) {
    if (!easelLayer || easelLayer.hidden) return;
    const frameRect = frame.getBoundingClientRect();
    const layerRect = easelLayer.getBoundingClientRect();
    const x = frameRect.left + (focal.x / 100) * frameRect.width - layerRect.left;
    const y = frameRect.top + (focal.y / 100) * frameRect.height - layerRect.top;
    easelLayer.style.transformOrigin = `${x}px ${y}px`;
    easelLayer.style.filter = 'brightness(1)';
    gsap.to(easelLayer, { scale: ZOOM_SCALE, filter: `brightness(${ZOOM_BRIGHTNESS})`, duration: TRANSITION_SECONDS, ease: 'power2.in' });
  }

  hotspots.forEach((hotspot) => {
    hotspot.addEventListener('click', (event) => entra(event, hotspot, hotspot.getAttribute('href')));
  });

  // 0.9.2-T1 (D421): a door lights up when it is pointed at, pressed or focused, and so does
  // its tile, which goes in through the same door.
  const stanze = frame.closest('.ingresso-page')?.querySelector('[data-ingresso-stanze]') ?? null;
  const luci = frame.querySelector('[data-ingresso-luci]');
  const nomi = [hotspotsLayer, stanze].filter(Boolean);
  hotspots.forEach((hotspot) => {
    const tessera = stanze?.querySelector(`[data-stanza="${hotspot.dataset.id}"]`);
    const luce = luci?.querySelector(`[data-luce="${hotspot.dataset.id}"]`);
    const accendi = (si) => {
      hotspot.classList.toggle('ingresso-hotspot--accesa', si);
      luce?.classList.toggle('luce--accesa', si);
      tessera?.classList.toggle('tessera--accesa', si);
    };
    for (const el of [hotspot, tessera]) {
      if (!el) continue;
      for (const evento of ['pointerenter', 'pointerdown', 'focus']) el.addEventListener(evento, () => accendi(true));
      for (const evento of ['pointerleave', 'pointercancel', 'blur']) el.addEventListener(evento, () => accendi(false));
    }
    tessera?.addEventListener('click', (event) => {
      if (event.metaKey || event.ctrlKey || event.shiftKey || frame.getBoundingClientRect().width === 0) return;
      entra(event, hotspot, tessera.getAttribute('href'));
    });
  });
  const scenaHall = frame.closest('[data-ingresso-scene]');
  const fermaLuce = luci && scenaHall ? passaLuce(luci, frame, scenaHall) : () => {};
  let uscendo = false;
  if (scenaHall && luci) {
    ascoltaGesto(scenaHall, {
      attivo: () => !uscendo && frame.getBoundingClientRect().width > 0,
      porte: () =>
        [...luci.querySelectorAll('[data-luce]')].map((g) => {
          const r = g.lastElementChild.getBoundingClientRect();
          return { id: g.dataset.luce, x: r.left + r.width / 2, y: r.top + r.height * 0.6 };
        }),
      entra: (event, id) => {
        const porta = [...hotspots].find((h) => h.dataset.id === id);
        if (porta) entra(event, porta, porta.getAttribute('href'));
      },
    });
  }

  /** Goes through a doorway: the turn, the zoom, or a fade with reduced motion. */
  function entra(event, hotspot, destination) {
    if (!destination) return;
    event.preventDefault();
    uscendo = true;
    fermaLuce();

    const focal = { x: Number(hotspot.dataset.focalX), y: Number(hotspot.dataset.focalY) };
    const reduced = shouldSkipTransition({ prefersReducedMotion: prefersReducedMotion() });

    // 0.3-T6: "I miei quadri" turns left into the corridor.
    const uscita = usciteConfig.find((u) => u.id === hotspot.dataset.id);
    if (!reduced && uscita?.turn && hallPage) {
      runTurn({
        prepared,
        hallPage,
        hallFrame: frame,
        doorway: uscita.frames[fit === 'portrait-cover' ? 'verticale' : 'orizzontale'],
        destination,
        navigate: defaultNavigate,
      });
      return;
    }

    // The names leave first: only the picture zooms.
    gsap.to(nomi, { opacity: 0, duration: reduced ? 0.3 : 0.2 });

    if (reduced) {
      // The turn's exit fades for scena.turn.reducedMotionFadeMs; the others as before.
      const seconds = uscita?.turn ? scena.turn.reducedMotionFadeMs / 1000 : 0.3;
      runFadeTransition({ gsap, root: frame, durationSeconds: seconds, destination, navigate: defaultNavigate });
      return;
    }

    mist.style.background = `radial-gradient(circle at ${focal.x}% ${focal.y}%, transparent 0%, #ffffff 75%)`;
    zoomEasel(focal);
    runZoomTransition({
      gsap,
      target: image,
      mist,
      focal,
      durationSeconds: TRANSITION_SECONDS,
      destination,
      navigate: defaultNavigate,
    });
  }
}
