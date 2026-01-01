// The centre canvas in the browser (0.3-T11, D54, D57, D58): the current
// painting alone, front-on, in the middle of the corridor, with no frame and
// no canvas sides. One element in the scene's view (so a long-jump fade and
// "Indietro" take it with the scene) holding one <img> from the build's web
// sizes. The corridor says when it fades out and in; the sizes and timings
// come from centro.mjs and the `centro` block of corridoio-scena.json.
//
// It carries no accessible name (the painting on the wall has it, 0.3-T7):
// the layer is aria-hidden and the image's alt is empty. A tap or click on it
// is a pointer shortcut to "Vedi" (D57), taken only while it is fully shown.
import { centreBox, fadeAt, paintingRect } from './centro.mjs';

/**
 * `layer`: the empty [data-centro] element over the wall. `scene`: the
 * element whose box is the scene px origin. `figures`: the wall's
 * [data-quadro] elements (data-zoom-src/-srcset, data-aspect, data-forma,
 * data-centro-share). `clear`: { indietro, controls, salta }, which the box
 * keeps clear of. `onTap`: "Vedi". `onPlaced`: after the canvas moved or
 * changed size.
 */
export function createCentro(layer, { config, scene, figures, orientation, clear, onTap, onPlaced = () => {} }) {
  const c = config;
  if (!layer || !c) return null;
  const reducedQuery = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : null;
  const el = document.createElement('div');
  el.className = 'centro-quadro';
  el.dataset.centroQuadro = '';
  el.style.boxShadow = `0 ${c.shadow.offsetYPx}px ${c.shadow.blurPx}px rgba(40, 22, 10, ${c.shadow.opacity})`;
  layer.append(el);

  const images = new Map();
  let box = null;
  let shown = -1;
  let opacity = 0;
  let visible = false;
  let fade = null;
  let raf = 0;
  let token = 0;
  let waiting = null; // a fade-in waiting for the fade-out to end
  // For the capture scripts: when the last fades started (animation-frame ms).
  const log = { out: null, in: null };

  const ms = (key) => (reducedQuery?.matches ? c.reducedMotionFadeMs : c[key]);

  /** The centre box and each obstacle, measured now, in scene px. */
  function measure() {
    const s = scene.getBoundingClientRect();
    if (s.width === 0 || s.height === 0) return null;
    const indietro = clear.indietro?.getClientRects().length ? clear.indietro.getBoundingClientRect() : null;
    const controls = clear.controls?.getClientRects().length ? clear.controls.getBoundingClientRect() : null;
    // "Salta a…" grows the controls upwards when it unlocks: its place is
    // kept free from the start, so the canvas never changes size then.
    const saltaShown = clear.salta && !clear.salta.hidden;
    return centreBox(
      { width: s.width, height: s.height },
      c.box[orientation()],
      {
        top: indietro ? indietro.bottom - s.top : 0,
        bottom: controls ? controls.top - s.top - (saltaShown ? 0 : c.saltaReservePx) : s.height,
      },
      c.clearancePx,
    );
  }

  function rectFor(index) {
    const fig = figures[index];
    const share = Number(fig.dataset.centroShare) || c.scala.maxShare;
    return paintingRect(box ?? measure() ?? { left: 0, top: 0, width: 0, height: 0 }, Number(fig.dataset.aspect) || 1, fig.dataset.forma, share);
  }

  function place() {
    if (shown < 0) return;
    const r = rectFor(shown);
    Object.assign(el.style, { left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px` });
    const img = images.get(shown)?.img;
    if (img) img.sizes = `${Math.max(1, r.width)}px`;
    onPlaced();
  }

  /**
   * Starts loading painting `index`'s image (once); `ready` resolves when
   * decoded. `high`: fetched ahead of the rest (the first view's, D64).
   */
  function load(index, high = false) {
    let entry = images.get(index);
    if (entry) return entry;
    const fig = figures[index];
    const img = new Image();
    img.decoding = 'async';
    img.alt = '';
    img.draggable = false;
    img.className = 'centro-quadro__img';
    if (high) img.fetchPriority = 'high';
    img.sizes = `${Math.max(1, rectFor(index).width)}px`;
    img.srcset = fig.dataset.zoomSrcset ?? '';
    img.src = fig.dataset.zoomSrc ?? '';
    entry = { img, done: false, failed: false };
    entry.ready = (img.decode ? img.decode() : Promise.resolve()).then(
      () => {
        entry.done = true;
      },
      () => {
        entry.done = true;
        entry.failed = true;
      },
    );
    images.set(index, entry);
    return entry;
  }

  function apply() {
    el.style.opacity = opacity > 0 ? String(opacity) : '';
    // A tap opens "Vedi" only while the canvas is fully shown and still.
    el.style.pointerEvents = visible && opacity >= 1 && !fade ? 'auto' : '';
  }

  function frame(now) {
    raf = 0;
    if (!fade) return;
    opacity = fadeAt(fade, now);
    const end = fade.skip?.() || now - fade.t0 >= fade.ms;
    if (end) {
      opacity = fade.to;
      const { onDone } = fade;
      fade = null;
      apply();
      onDone?.();
      if (!fade && opacity === 0 && waiting) {
        const next = waiting;
        waiting = null;
        next(now);
      }
    } else apply();
    if (fade && !raf) raf = requestAnimationFrame(frame);
  }

  function startFade(to, duration, t0, extra = {}) {
    fade = { from: opacity, to, t0, ms: duration, ...extra };
    if (!raf) raf = requestAnimationFrame(frame);
  }

  function swap(index) {
    const entry = images.get(index);
    shown = index;
    el.classList.toggle('centro-quadro--tondo', figures[index].dataset.forma === 'tondo');
    el.replaceChildren(entry.img);
    place();
  }

  /** Fades in painting `index` from `t0` (once its image is decoded). */
  function begin(index, t0) {
    const entry = images.get(index);
    if (!entry || entry.failed) return;
    if (shown !== index && opacity > 0) {
      // The previous painting fades out first; the next one follows it.
      if (!fade || fade.to !== 0) startFade(0, ms('fadeOutMs'), performance.now());
      waiting = (now) => begin(index, now);
      return;
    }
    if (shown !== index) swap(index);
    log.in = { index, t0 };
    startFade(1, ms('fadeInMs'), t0, {
      onDone: () => {
        // The neighbours next, for the next walk.
        for (const i of [index - 1, index + 1]) if (i >= 0 && i < figures.length) load(i);
      },
    });
  }

  /**
   * Shows painting `index`. `at`: the animation-frame time the fade-in
   * starts (e.g. the walk frame at fadeInAt). `delayMs`: it starts this much
   * later (the first view, D66), unless something else happens first.
   */
  function show(index, { at = null, delayMs = 0 } = {}) {
    const mine = ++token;
    waiting = null;
    visible = true;
    const entry = load(index);
    if (delayMs > 0) {
      const due = new Promise((resolve) => setTimeout(resolve, delayMs));
      Promise.all([entry.ready, due]).then(() => {
        if (mine === token) begin(index, performance.now());
      });
      return;
    }
    if (entry.done) {
      begin(index, at ?? performance.now());
      return;
    }
    entry.ready.then(() => {
      if (mine === token) begin(index, performance.now());
    });
  }

  /** Fades out from now; `skip()` true ends it at once; `onDone` after. */
  function hide({ onDone, skip } = {}) {
    token++;
    waiting = null;
    visible = false;
    const t0 = performance.now();
    log.out = { index: shown, t0 };
    if (opacity === 0 && !fade) {
      apply();
      onDone?.();
      return;
    }
    startFade(0, ms('fadeOutMs'), t0, { onDone, skip });
  }

  /**
   * At full opacity on painting `index` at once, under a scene fade.
   */
  function setNow(index) {
    token++;
    waiting = null;
    fade = null;
    const entry = load(index);
    if (entry.failed || !entry.done) {
      opacity = 0;
      visible = false;
      apply();
      if (!entry.failed) show(index);
      return;
    }
    swap(index);
    visible = true;
    opacity = 1;
    apply();
  }

  el.addEventListener('click', () => {
    if (visible && opacity >= 1 && !fade) onTap();
  });

  return {
    el,
    show,
    hide,
    setNow,
    /** Loads painting `index` (`high`: ahead of the rest); resolves when it can be shown. */
    prepare: (index, { high = false } = {}) => load(index, high).ready,
    /** Where painting `index` would show (scene px), e.g. after a walk. */
    rectAt(index) {
      const r = rectFor(index);
      return { left: r.left, top: r.top, right: r.left + r.width, bottom: r.top + r.height };
    },
    /** After a resize, a rotation, or the controls changing. */
    layout() {
      box = measure();
      place();
    },
    /** Read by the capture scripts. */
    get state() {
      return {
        index: shown,
        opacity,
        visible,
        fading: fade ? (fade.to > fade.from ? 'in' : 'out') : null,
        box: box ? { ...box } : null,
        rect: shown >= 0 ? rectFor(shown) : null,
        fadeOut: log.out ? { ...log.out } : null,
        fadeIn: log.in ? { ...log.in } : null,
        file: images.get(shown)?.img.currentSrc ?? null,
      };
    },
  };
}
