// The gallery corridor on /i-miei-quadri (0.3-T4). Glues the scene config
// (src/data/corridoio-scena.json), the geometry (corridoio-geometry.mjs), the
// walk controller (corridoio-walk.mjs) and the WebGL background
// (corridoio-renderer.mjs) to the page. Every number about the background
// comes from the config (D45, ADR-010).
//
// Paintings are DOM elements laid onto the left wall with a CSS matrix3d per
// frame; the background is a WebGL canvas drawn in the same animation frame,
// so wall, windows, beams, floor and paintings move together. Without WebGL the plain
// <img> stays visible and only the paintings walk.
import scena from '../data/corridoio-scena.json';
import {
  EASINGS,
  LATI,
  aheadOpacity,
  canvasSides,
  cameraZFor,
  layoutPaintings,
  lerpPose,
  paintingQuad,
  restPose,
  viewBox,
  wallModel,
  zoomLayout,
  zoomPose,
} from './corridoio-geometry.mjs';
import { EVENTO_PREFERENZE, browserStorage, createPreferenze } from './quadri-preferenze.mjs';
import { riempiPannello } from './quadro-pannello-client.mjs';
import { guardaQuadro } from './visite-client.mjs';
import { createWalkController } from './corridoio-walk.mjs';
import { quadMatrix3d } from './homography.mjs';
import { createCorridoioRenderer } from './corridoio-renderer.mjs';
import { PEZZI, luceQuadro } from './corridoio-stanza.mjs';
import { fadeJumpOpacity, isChoosable, isUnlocked, menuEntries, planJump, seenIndices } from './salta-a.mjs';
import { createSaltaMenu } from './salta-a-client.mjs';
import { applicaFiltro, createFiltri } from './filtri-quadri-client.mjs';
import { svela } from './arrivo.mjs';
import { createCentro } from './centro-client.mjs';
import { pennelloInVista, postoPennello } from './pennello.mjs';
import { ascoltaSwipe, paginaIngrandita } from './swipe.mjs';
import { quadroDaIndirizzo } from './link-quadro.mjs';

/** CSS px per cm of painting, before perspective (matches the page's image `sizes`). */
export const PX_PER_CM = 4;
const MAX_DPR = 2;

function prefersReducedMotion() {
  return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function isPortrait() {
  return typeof matchMedia === 'function' && matchMedia('(orientation: portrait)').matches;
}

/**
 * 0.5.6-T4b (D193): a wall painting outside the starting window is built with
 * its addresses held in `data-*`. This hands them back, once; calling it again
 * does nothing.
 */
function hydrate(figure) {
  for (const el of figure.querySelectorAll('picture source, picture img')) {
    for (const attr of ['srcset', 'src']) {
      const held = el.getAttribute(`data-${attr}`);
      if (held === null) continue;
      el.setAttribute(attr, held);
      el.removeAttribute(`data-${attr}`);
    }
  }
}

/** The paintings fetched around the camera at `index`: one behind, those in view ahead, and two more. */
function nearCamera(i, index, o) {
  return i >= index - 1 && i <= index + o.hang.visibleAhead + 3;
}

function decode(img) {
  if (img.complete && img.naturalWidth > 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    img.addEventListener('load', () => resolve(), { once: true });
    img.addEventListener('error', () => reject(new Error('background failed to load')), { once: true });
  });
}

/** The decoded pictures of the corridor's pieces, from the addresses on the canvas. */
async function loadPezzi(canvas) {
  const images = await Promise.all(
    PEZZI.map(async (nome) => {
      const img = new Image();
      img.fetchPriority = 'high';
      img.src = canvas.dataset[`${nome}Src`] ?? '';
      await img.decode();
      return img;
    }),
  );
  return Object.fromEntries(PEZZI.map((nome, i) => [nome, images[i]]));
}

/**
 * The edge of a painting on a stretched canvas (D60, D69), drawn on the wall
 * behind its front: the sides the camera sees, or for a tondo thin discs one
 * behind the other, and the shadow where the canvas meets the wall.
 */
function createBordo(figure, { forma, profondita }) {
  const { colore, luce } = scena.tela;
  const tondo = forma === 'tondo';
  const tone = (k) => `color-mix(in srgb, ${colore} ${Math.round(Math.min(1, k) * 100)}%, #3a2a1e)`;
  const make = (background) => {
    const el = document.createElement('div');
    el.className = `quadro-bordo${tondo ? ' quadro-bordo--tondo' : ''}`;
    el.setAttribute('aria-hidden', 'true');
    el.style.background = background;
    figure.before(el);
    return el;
  };
  // From the wall outwards; the painting's own front is the last.
  const count = tondo ? Math.min(12, Math.max(3, Math.ceil(profondita * 3))) : 1;
  const discs = Array.from({ length: count }, (_, i) => ({ el: make(tone(luce.vicino)), outCm: (profondita * i) / count }));
  const lati = tondo ? {} : Object.fromEntries(LATI.map((lato) => [lato, make(tone(luce[lato]))]));
  const all = [...discs.map((d) => d.el), ...Object.values(lati)];
  const toBox = (quad, box) => quad.map(([x, y]) => [x * box.width, y * box.height]);
  const size = (el, w, h) => {
    el.style.width = `${w * PX_PER_CM}px`;
    el.style.height = `${h * PX_PER_CM}px`;
  };
  return {
    layout(it, ombra) {
      for (const { el } of discs) size(el, it.widthCm, it.heightCm);
      discs[0].el.style.boxShadow = ombra;
      for (const [lato, el] of Object.entries(lati)) {
        if (lato === 'vicino' || lato === 'lontano') size(el, it.depthCm, it.heightCm);
        else size(el, it.widthCm, it.depthCm);
      }
    },
    hide() {
      for (const el of all) el.style.visibility = 'hidden';
    },
    draw({ model, item, camera, cameraZ, o, box, opacity, filter }) {
      const place = (el, w, h, quad) => {
        el.style.visibility = quad ? 'visible' : 'hidden';
        if (!quad) return;
        el.style.transform = quadMatrix3d(w * PX_PER_CM, h * PX_PER_CM, toBox(quad, box));
        el.style.opacity = opacity;
        el.style.filter = filter;
      };
      for (const { el, outCm } of discs) place(el, item.widthCm, item.heightCm, paintingQuad(model, item, cameraZ, o, camera, outCm));
      const seen = new Map(canvasSides(model, item, camera).map(({ lato, quad }) => [lato, quad]));
      for (const [lato, el] of Object.entries(lati)) {
        const end = lato === 'vicino' || lato === 'lontano';
        place(el, end ? item.depthCm : item.widthCm, end ? item.heightCm : item.depthCm, seen.get(lato));
      }
    },
  };
}

/**
 * `embedded`: the corridor shown inside the hall's turn (0.3-T6), a copy of
 * this page's markup: painting 1, no keyboard, no URL, no own fallback, shown
 * at once when ready (`ready` resolves). Otherwise this is the page itself;
 * after the turn (`window.__corridoioArrivo`, set by the page's head script)
 * it reveals at once and ends the view transition that holds the turn's
 * last frame.
 */
export function initCorridoio(root, { embedded = false } = {}) {
  const arrival = !embedded && Boolean(window.__corridoioArrivo);
  // 0.5.6-T2 (D174): the filter in the address takes the paintings that don't
  // match off the wall (and out of "Salta a…") before anything reads them, so
  // everything index-based works on the hanging set. The hall's copy never filters.
  const filtro = embedded ? null : applicaFiltro(root);
  const scene = root.querySelector('[data-corridoio-scene]');
  const bg = root.querySelector('[data-corridoio-bg]');
  const canvas = root.querySelector('[data-corridoio-canvas]');
  const wall = root.querySelector('[data-corridoio-wall]');
  const figures = [...root.querySelectorAll('[data-quadro]')];
  const prev = root.querySelector('[data-corridoio-prev]');
  const next = root.querySelector('[data-corridoio-next]');
  const plaque = root.querySelector('[data-corridoio-targhetta]');
  const view = root.querySelector('[data-corridoio-view]');
  const controls = root.querySelector('[data-corridoio-controls]');
  const indietro = root.querySelector('[data-corridoio-indietro]');
  const frecce = root.querySelector('[data-corridoio-frecce]');
  const vedi = root.querySelector('[data-corridoio-vedi]');
  const dialog = root.querySelector('[data-quadro-zoom]');
  const salta = root.querySelector('[data-salta]');
  const saltaDialog = root.querySelector('[data-salta-menu]');
  const saltaAnnuncio = root.querySelector('[data-salta-annuncio]');
  const farfalleLayer = root.querySelector('[data-farfalle]');
  const centroLayer = root.querySelector('[data-centro]');
  if (!scene || !bg || !canvas || !wall || !prev || !next || !plaque || !view || !controls || figures.length === 0) return null;
  // The page's CSS places the frame on the view box (0.3-T5); only browsers
  // without container query units need the script to do it.
  const cssPlacesBackground = typeof CSS !== 'undefined' && CSS.supports('width: 1cqw');

  const paintings = figures.map((el) => ({
    posizione: Number(el.dataset.posizione),
    titolo: el.dataset.titolo ?? '',
    larghezza: Number(el.dataset.larghezza) || 0,
    altezza: Number(el.dataset.altezza) || 0,
    aspect: Number(el.dataset.aspect) || 1,
    forma: el.dataset.forma,
    profondita: Number(el.dataset.profondita) || 0,
  }));
  // D60: the edge of each painting on a stretched canvas, on the wall behind its front.
  const bordi = figures.map((el, i) => (paintings[i].profondita > 0 ? createBordo(el, paintings[i]) : null));
  const posizioni = paintings.map((p) => p.posizione);
  // 0.9-T2 (D242): Marina's brush on the floor, one of the ways into her diary.
  const pennello = root.querySelector('[data-pennello]');
  const dopoPennello = postoPennello(paintings.length, scena.pennello);
  const slugs = figures.map((el) => el.dataset.slug ?? '');
  const plaqueTemplate = plaque.dataset.template ?? '{numero} · {titolo}';

  let orientation = isPortrait() ? 'verticale' : 'orizzontale';
  let o = scena.orientations[orientation];
  let model = wallModel(o);
  let items = layoutPaintings(paintings, o);
  let box = { left: 0, top: 0, width: 1, height: 1 };
  let size = { width: 1, height: 1 };
  let renderer = createCorridoioRenderer(canvas, scena.stanza);
  let ghost = null; // what a reduced-motion crossfade fades out: { remove(), fade(opacity) }

  const startIndex = quadroDaIndirizzo(embedded ? '' : location.search, { posizioni, slugs });
  // The turn's copy is laid out once, before its transforms: under a CSS
  // transform getBoundingClientRect() would measure the transformed box.
  let frozenSize = null;
  let resolveReady;
  const ready = new Promise((resolve) => {
    resolveReady = resolve;
  });
  let cameraZ = cameraZFor(startIndex, o);
  let walking = null; // { from, to, t0, done }
  // 0.3-T7: the camera away from the resting view ("Vedi"), or null at rest.
  let pose = null;
  // How far into the zoom (0 at rest, 1 zoomed): beyond the frame's letterbox
  // the wall is drawn in this much; the paintings' layer is unclipped meanwhile.
  let zoomAmount = 0;
  let zoom = null; // { index, phase: 'in' | 'open' | 'out', ... }
  let revealed = false;
  let revealProgress = 0;
  let revealedAt = null;
  // 0.3-T9: a "Salta a…" jump in progress: { to, plan, skip, switched }.
  let jump = null;
  // 0.3-T11: the centre canvas (D54, D57, D58). A tap on it is "Vedi".
  // D66: on the first view it starts coming in a little after the corridor, so
  // the turn's copy never shows it and hands over the same frame.
  const centro = createCentro(centroLayer, {
    config: scena.centro,
    scene,
    figures,
    orientation: () => orientation,
    clear: { indietro, controlsTop },
    onTap: () => openZoom(),
    onPlaced: () => {
      posaFrecce();
      posaControlli();
      animali?.layout();
    },
  });
  let controlliSu = 0; // px
  // For the capture scripts: the last press and the last walk's clock.
  let pressAt = null;
  let lastWalk = null;
  // …and when the last "Vedi" camera moves ran (animation-frame ms).
  const zoomLog = { in: null, out: null };
  // 0.3-T10, 0.3-T12: the animals (D40, D55, D59, D61), loaded after the
  // first view and only when `animali.attivi`; not in the turn's copy.
  let animali = null;
  let plaqueContext = null;

  /**
   * The controls' widest box (scene px): the plaque at its longest title.
   * The geckos keep their heights off its line along the wall, whichever painting is shown.
   */
  function controlsEnvelope() {
    const s = scene.getBoundingClientRect();
    const r = controls.getBoundingClientRect();
    let w = r.width;
    try {
      plaqueContext ??= document.createElement('canvas').getContext('2d');
      const cs = getComputedStyle(plaque);
      plaqueContext.font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
      const pad = parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight) + parseFloat(cs.borderLeftWidth) + parseFloat(cs.borderRightWidth);
      for (const p of paintings) {
        const text = plaqueTemplate.replace('{numero}', String(p.posizione)).replace('{titolo}', p.titolo);
        w = Math.max(w, Math.ceil(plaqueContext.measureText(text).width + pad) + 2);
      }
    } catch {
      // No canvas text metrics: the measured box only.
    }
    w = Math.min(w, s.width);
    const cx = (r.left + r.right) / 2 - s.left;
    return { left: cx - w / 2, top: r.top - s.top, right: cx + w / 2, bottom: r.bottom - s.top };
  }

  /** The arrows (0.9.2-T1, D423): just outside the edges of the painting in the centre. */
  function posaFrecce() {
    if (!frecce || !centro) return;
    const { index } = centro.state;
    const r = centro.rectAt(index >= 0 ? index : controller.index);
    const lato = prev.offsetWidth || next.offsetWidth;
    if (!lato || r.right <= r.left) return;
    const spazio = size.width < 600 ? 4 : 12;
    frecce.style.setProperty('--freccia-y', `${(r.top + r.bottom) / 2}px`);
    frecce.style.setProperty('--freccia-sinistra', `${Math.max(lato + 2, r.left - spazio)}px`);
    frecce.style.setProperty('--freccia-destra', `${Math.min(size.width - lato - 2, r.right + spazio)}px`);
  }

  /** The controls' top at their lowest (scene px), without the way up to the painting, moving or not. */
  function controlsTop() {
    const base = controls.offsetParent;
    if (!base) return null;
    return base.getBoundingClientRect().top + base.clientTop + controls.offsetTop - scene.getBoundingClientRect().top;
  }

  /** The name and "Vedi" (0.9.2-T8, D463): right under the painting in the centre, not at the screen's edge. */
  function posaControlli() {
    if (!centro) return;
    const { index } = centro.state;
    const r = centro.rectAt(index >= 0 ? index : controller.index);
    const basso = controlsTop();
    if (basso === null) return;
    const su = r.bottom > r.top ? Math.max(0, Math.round(basso - r.bottom - scena.centro.clearancePx)) : 0;
    if (su === controlliSu) return;
    controlliSu = su;
    controls.style.setProperty('--controlli-su', `${su}px`);
  }

  /** What the animals read of the corridor. */
  function animaliApi() {
    return {
      scene,
      wall,
      farfalleLayer,
      farfalleSotto: root.querySelector('[data-farfalle-sotto]'),
      frame: () => ({
        orientation,
        o,
        model,
        box,
        size,
        cameraZ,
        items,
        pose: pose ?? restPose(cameraZ),
        vanishingPoint: o.vanishingPoint,
        moving: controller.busy || Boolean(zoom && zoom.phase !== 'open') || Boolean(ghost),
        // "Vedi" open or opening: the corridor's controls are hidden.
        zoomOpen: Boolean(zoom),
        // The wall is drawn beyond the frame's letterbox meanwhile.
        unclipped: zoomAmount > 0,
      }),
      els: {
        controlli: controls,
        indietro,
        centro: centro?.el ?? null,
        pannello: dialog?.querySelector('[data-zoom-panel]') ?? null,
        menu: saltaDialog,
      },
      centro: centro
        ? {
            rectAt: (i) => centro.rectAt(i),
            count: figures.length,
            get state() {
              return centro.state;
            },
          }
        : null,
      controlsEnvelope,
    };
  }

  /** Loads the animals' code once the corridor is shown (none when they are off). */
  function loadAnimali() {
    if (embedded || animali || !scena.animali?.attivi) return;
    // When the page is idle, so the first view (and the turn's arrival)
    // never waits for it; the animals' own quiet start follows.
    const idle = window.requestIdleCallback ?? ((cb) => setTimeout(cb, 300));
    idle(() => importAnimali(), { timeout: 1000 });
  }

  function importAnimali() {
    if (animali) return;
    import('./animali-client.mjs').then(
      ({ createAnimali }) => {
        animali = createAnimali(scena, animaliApi(), { reducedMotion: prefersReducedMotion() });
        animali.revealed();
      },
      () => {},
    );
  }

  const controller = createWalkController({
    count: paintings.length,
    index: startIndex,
    run: (from, to, done, kind) => {
      pressAt = performance.now();
      if (kind === 'jump') {
        runJump(from, to, done);
        return;
      }
      // The centre canvas fades out on the press (D54), and the plaque with it (D96).
      centro?.hide();
      hidePlaque();
      const reduced = prefersReducedMotion();
      animali?.walk(to, reduced ? o.walk.reducedMotionMs : o.walk.durationMs);
      if (reduced) crossfade(from, to, done);
      else walking = { from, to, t0: null, done };
      requestAnimationFrame(tick);
    },
    onChange: ({ index, busy }) => {
      updateControls(index, busy);
      // At rest on a painting after a walk or a jump: it counts as seen.
      if (!busy) {
        restedOn(index);
        animali?.rest();
      }
    },
  });

  function setOrientation() {
    orientation = isPortrait() ? 'verticale' : 'orizzontale';
    o = scena.orientations[orientation];
    model = wallModel(o);
    items = layoutPaintings(paintings, o);
    if (!walking) cameraZ = cameraZFor(jump?.switched ? jump.to : controller.index, o);
  }

  /** The view of someone coming in from the hall (guarda()), or null. */
  let entrata = null;

  function layout() {
    // Rotation is caught here too, not only by the media query's change
    // event: whichever arrives first re-lays the scene out.
    if ((isPortrait() ? 'verticale' : 'orizzontale') !== orientation) setOrientation();
    const rect = frozenSize ?? scene.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return;
    if (embedded) frozenSize = { width: rect.width, height: rect.height };
    size = { width: rect.width, height: rect.height };
    box = viewBox(o, rect.width, rect.height);
    for (const el of cssPlacesBackground ? [wall] : [bg, wall]) {
      el.style.left = `${box.left}px`;
      el.style.top = `${box.top}px`;
      el.style.width = `${box.width}px`;
      el.style.height = `${box.height}px`;
    }
    scene.style.background = o.gapColor;
    if (renderer) renderer.resize(rect.width, rect.height, Math.min(MAX_DPR, window.devicePixelRatio || 1));
    for (const [i, el] of figures.entries()) {
      const it = items[i];
      const fr = it.frameCm * PX_PER_CM;
      el.style.width = `${(it.widthCm + 2 * it.frameCm) * PX_PER_CM}px`;
      el.style.height = `${(it.heightCm + 2 * it.frameCm) * PX_PER_CM}px`;
      el.style.padding = `${fr}px`;
      const s = o.hang.shadow;
      const ombra = `${-s.towardViewerCm * PX_PER_CM}px ${s.downCm * PX_PER_CM}px ${s.blurCm * PX_PER_CM}px rgba(40, 22, 10, ${s.opacity})`;
      // A canvas throws its shadow from the wall, not from its front.
      el.style.boxShadow = bordi[i] ? 'none' : ombra;
      bordi[i]?.layout(it, ombra);
    }
    if (zoom?.phase === 'open') {
      pose = zoomTarget(zoom.index).pose;
      placeZoomed();
    }
    draw();
    centro?.layout();
    posaFrecce();
    posaControlli();
    animali?.layout();
  }

  function draw() {
    const camera = pose ?? restPose(cameraZ);
    const fuori = entrata ? entrata.fuori : zoomAmount;
    if (renderer?.ready) {
      renderer.render({
        box,
        cssWidth: size.width,
        cssHeight: size.height,
        model,
        o,
        camera,
        cameraZ,
        gapColor: o.gapColor,
        outside: fuori,
        // Coming in from the hall, the wall with its door is the hall's until one is through it.
        senzaDestra: Boolean(entrata) && camera.x > model.d - 1,
      });
    }
    // Unclipped while away from the resting view (set once, not per frame).
    const unclipped = fuori > 0;
    if (unclipped !== wall.classList.contains('corridoio-wall--open')) wall.classList.toggle('corridoio-wall--open', unclipped);
    for (const [i, el] of figures.entries()) {
      const it = items[i];
      const quad = paintingQuad(model, it, cameraZ, o, camera);
      const opacity = quad ? aheadOpacity(it, cameraZ, o) : 0;
      if (!quad || opacity <= 0) {
        el.style.visibility = 'hidden';
        bordi[i]?.hide();
        continue;
      }
      const w = (it.widthCm + 2 * it.frameCm) * PX_PER_CM;
      const h = (it.heightCm + 2 * it.frameCm) * PX_PER_CM;
      const px = quad.map(([x, y]) => [x * box.width, y * box.height]);
      el.style.visibility = 'visible';
      el.style.transform = quadMatrix3d(w, h, px);
      el.style.opacity = opacity >= 1 ? '' : String(opacity);
      // The light of the wall where it hangs: the windows stay put, so it does too.
      el.style.filter = `brightness(${luceQuadro(it.z, scena.stanza, o.hang.lighting).toFixed(3)})`;
      bordi[i]?.draw({ model, item: it, camera, cameraZ, o, box, opacity: el.style.opacity, filter: el.style.filter });
    }
    drawPennello(camera);
    // The geckos are on the same wall, seen through the same camera.
    animali?.draw();
  }

  /** The brush always faces the visitor: it is round, and too thin to need the floor's perspective. */
  function drawPennello(camera) {
    if (!pennello) return;
    const { dalMuroCm, lunghezzaCm, giraDeg } = scena.pennello.orientations[orientation];
    const p = pennelloInVista({ dopo: dopoPennello, model, o, cameraZ, pose: camera, dalMuroCm });
    // Up close to a painting it is out of the way.
    const opacity = p ? p.opacita * (1 - zoomAmount) : 0;
    pennello.style.visibility = opacity > 0 ? 'visible' : 'hidden';
    if (opacity <= 0) return;
    pennello.style.opacity = opacity >= 1 ? '' : String(opacity);
    pennello.style.left = `${p.x * box.width}px`;
    pennello.style.top = `${p.y * box.height}px`;
    pennello.style.setProperty('--lungo', `${(lunghezzaCm * p.scala * box.height).toFixed(2)}px`);
    pennello.style.setProperty('--gira', `${giraDeg}deg`);
  }

  function tick(now) {
    if (!walking) return;
    if (walking.t0 === null) {
      walking.t0 = now;
      lastWalk = { from: walking.from, to: walking.to, t0: now, durationMs: walking.durationMs ?? o.walk.durationMs };
    }
    const w = o.walk;
    // A jump of two positions walks for longer (saltaA.twoStepWalkMs) and can be skipped.
    const t = jump?.skip ? 1 : Math.min(1, (now - walking.t0) / (walking.durationMs ?? w.durationMs));
    // The next painting fades in at fadeInAt of the whole move (D54).
    if (!walking.centro && t >= scena.centro.fadeInAt) {
      walking.centro = true;
      centro?.show(walking.to, { at: now });
      showPlaque(walking.to);
    }
    const p = EASINGS[w.easing](t);
    const fromZ = cameraZFor(walking.from, o);
    cameraZ = fromZ + p * (cameraZFor(walking.to, o) - fromZ);
    draw();
    if (t < 1) {
      requestAnimationFrame(tick);
      return;
    }
    const { done } = walking;
    walking = null;
    done();
  }

  /** A still copy of the corridor and its paintings as they are now, over the live ones. */
  function createGhost() {
    const copy = wall.cloneNode(true);
    copy.removeAttribute('data-corridoio-wall');
    copy.setAttribute('aria-hidden', 'true');
    copy.inert = true;
    copy.classList.add('corridoio-wall--ghost');
    wall.after(copy);
    const layers = [copy];
    if (renderer?.ready) {
      const still = document.createElement('canvas');
      still.width = canvas.width;
      still.height = canvas.height;
      still.className = canvas.className;
      still.setAttribute('aria-hidden', 'true');
      still.getContext('2d')?.drawImage(canvas, 0, 0);
      // Over the live paintings too, under its own.
      wall.after(still);
      layers.push(still);
    }
    return {
      fade(opacity) {
        for (const el of layers) el.style.opacity = String(opacity);
      },
      remove() {
        for (const el of layers) el.remove();
      },
    };
  }

  /** Reduced motion: a short crossfade between the two positions, still locked. */
  function crossfade(from, to, done, duration = o.walk.reducedMotionMs) {
    ghost?.remove();
    ghost = createGhost();
    cameraZ = cameraZFor(to, o);
    draw();
    let t0 = null;
    let centroShown = false;
    const step = (now) => {
      if (t0 === null) t0 = now;
      const t = jump?.skip || duration <= 0 ? 1 : Math.min(1, (now - t0) / duration);
      ghost.fade(1 - t);
      if (!centroShown && t >= scena.centro.fadeInAt) {
        centroShown = true;
        centro?.show(to, { at: now });
        showPlaque(to);
      }
      if (t < 1) {
        requestAnimationFrame(step);
        return;
      }
      ghost.remove();
      ghost = null;
      done();
    };
    requestAnimationFrame(step);
  }

  // D96: the plaque leaves with the centre canvas and returns with the next
  // one, on the same fade times; its box stays, so the controls never move.
  let plaqueOn = true;
  let plaqueAnim = null;
  function plaqueFade(on) {
    const ms = prefersReducedMotion() ? scena.centro.reducedMotionFadeMs : on ? scena.centro.fadeInMs : scena.centro.fadeOutMs;
    // Web Animations, not a CSS transition: the site's reduced-motion rule
    // shortens every transition to 0.01 ms, and the plaque must fade like the
    // centre canvas does. The end state is also set inline.
    const from = Number.parseFloat(getComputedStyle(plaque).opacity) || 0;
    plaqueAnim?.cancel();
    plaqueAnim = null;
    plaque.style.opacity = on ? '1' : '0';
    // Never `visibility: visible`: inside the hidden controls of "Vedi" an explicit
    // `visible` would show the plaque. Shown = no inline value (it inherits).
    if (on) plaque.style.removeProperty('visibility');
    plaqueOn = on;
    const hideNow = () => {
      if (!plaqueOn) plaque.style.visibility = 'hidden';
    };
    fadeArrows(on, ms);
    if (ms > 0 && typeof plaque.animate === 'function') {
      const anim = plaque.animate([{ opacity: from }, { opacity: on ? 1 : 0 }], { duration: ms, easing: 'linear' });
      plaqueAnim = anim;
      anim.addEventListener('finish', hideNow);
    } else {
      hideNow();
    }
  }
  // The arrows belong to the painting too (0.9.2-T9, D464): they leave with it and come back beside
  // the next one. Only their opacity: a focused arrow keeps the focus.
  let arrowAnims = [];
  function fadeArrows(on, ms) {
    const from = arrowAnims.length > 0 || prev.style.opacity ? Number.parseFloat(getComputedStyle(prev.hidden ? next : prev).opacity) || 0 : 1;
    for (const anim of arrowAnims) anim.cancel();
    arrowAnims = [];
    for (const button of [prev, next]) {
      button.style.opacity = on ? '' : '0';
      if (ms > 0 && typeof button.animate === 'function') arrowAnims.push(button.animate([{ opacity: from }, { opacity: on ? 1 : 0 }], { duration: ms, easing: 'linear' }));
    }
  }
  /** No arrow where the paintings end. */
  function setArrows(index) {
    const hadFocus = document.activeElement;
    prev.hidden = index === 0;
    next.hidden = index === paintings.length - 1;
    if (hadFocus === next && next.hidden) prev.focus();
    if (hadFocus === prev && prev.hidden) next.focus();
  }

  function setPlaqueText(index) {
    const p = paintings[index];
    const text = plaqueTemplate.replace('{numero}', String(p.posizione)).replace('{titolo}', p.titolo);
    if (plaque.textContent !== text) plaque.textContent = text;
  }
  function hidePlaque() {
    if (plaqueOn) plaqueFade(false);
  }
  function showPlaque(index) {
    setPlaqueText(index);
    setArrows(index);
    plaqueFade(true);
  }

  function updateControls(index, busy) {
    for (const button of [prev, next, vedi]) {
      button?.setAttribute('aria-disabled', busy || zoom ? 'true' : 'false');
    }
    updateSalta(busy);
    // The brush opens the diary only at rest, in front of the painting it lies after.
    if (pennello) pennello.inert = embedded || busy || Boolean(zoom) || index !== dopoPennello;
    if (busy) return;
    setArrows(index);
    const p = paintings[index];
    // The text changes only while the plaque is invisible (D96); this is the
    // safety net for a move that ended without showing it.
    if (plaqueOn) setPlaqueText(index);
    else showPlaque(index);
    figures.forEach((el, i) => {
      if (i === index) el.removeAttribute('aria-hidden');
      else el.setAttribute('aria-hidden', 'true');
      const img = el.querySelector('img');
      if (!img || !nearCamera(i, index, o)) return;
      hydrate(el);
      img.loading = 'eager';
    });
    if (embedded) return;
    const url = new URL(location.href);
    // From a painting's lasting link (0.9.5-T2): from here on the address follows the walk.
    const daPagina = url.searchParams.has('quadro');
    url.searchParams.delete('quadro');
    if (daPagina || (url.searchParams.get('n') !== String(p.posizione) && (url.searchParams.has('n') || index !== 0))) {
      url.searchParams.set('n', String(p.posizione));
      history.replaceState(history.state, '', url);
    }
  }

  function step(direction) {
    if (revealProgress < 1 || zoom) return;
    controller.go(direction);
  }

  prev.addEventListener('click', () => step(-1));
  next.addEventListener('click', () => step(1));

  // ---------------------------------------------------------------------
  // "Vedi" (0.3-T7, D46, D51): the camera steps up to the painting and turns
  // to face it; the details open in a modal dialog beside it. Same camera for
  // the background (WebGL) and the paintings (matrix3d), as in the walk.
  // ---------------------------------------------------------------------
  // The turn's copy only reads it (for "Salta a…"); it never writes.
  const prefs = createPreferenze(browserStorage());
  /** Redraws the open "Vedi" panel's ♡ and cart (0.6-T6). */
  let risincronizzaZoom = () => {};
  window.addEventListener(EVENTO_PREFERENZE, (event) => {
    if (event.detail?.origine === 'account') risincronizzaZoom();
  });

  /** Where the camera ends for painting `index`, for the current layout. */
  function zoomTarget(index) {
    const lay = zoomLayout(o, size.width, size.height);
    return { lay, ...zoomPose(model, items[index], o, box, lay.painting) };
  }

  /** Starts loading a sharp image of painting `index` for its zoomed size. */
  function loadSharp(index, target) {
    const el = figures[index];
    const img = new Image();
    const fr = items[index].frameCm * target.pxPerCm;
    const cssWidth = Math.max(1, target.rect.width - 2 * fr);
    img.decoding = 'async';
    img.sizes = `${Math.ceil(cssWidth)}px`;
    img.srcset = el.dataset.zoomSrcset ?? '';
    img.src = el.dataset.zoomSrc ?? el.querySelector('img')?.currentSrc ?? '';
    img.alt = el.querySelector('img')?.alt ?? '';
    img.className = 'quadro__img';
    const ready = (img.decode ? img.decode() : Promise.resolve()).catch(() => {});
    return { img, ready, cssWidth };
  }

  /** The flat, sharp copy of the painting in the dialog, at the zoomed place. */
  function placeZoomed() {
    if (!zoom || !dialog) return;
    const target = zoomTarget(zoom.index);
    const sceneRect = scene.getBoundingClientRect();
    Object.assign(dialog.style, {
      left: `${sceneRect.left}px`,
      top: `${sceneRect.top}px`,
      width: `${sceneRect.width}px`,
      height: `${sceneRect.height}px`,
    });
    const panel = dialog.querySelector('[data-zoom-panel]');
    const r = target.lay.panel;
    Object.assign(panel.style, { left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, maxHeight: `${r.height}px` });
    const copy = zoom.copy;
    if (!copy) return;
    const k = target.pxPerCm;
    const sh = o.hang.shadow;
    Object.assign(copy.style, {
      left: `${target.rect.left}px`,
      top: `${target.rect.top}px`,
      width: `${target.rect.width}px`,
      height: `${target.rect.height}px`,
      padding: `${items[zoom.index].frameCm * k}px`,
      boxShadow: bordi[zoom.index] ? 'none' : `${-sh.towardViewerCm * k}px ${sh.downCm * k}px ${sh.blurCm * k}px rgba(40, 22, 10, ${sh.opacity})`,
    });
  }

  function fillPanel(index) {
    const { slug, titolo = '' } = figures[index].dataset;
    // 0.6-T6: the account sync may rewrite ♡ and the cart while "Vedi" is open.
    risincronizzaZoom = riempiPannello({ root, dialog, slug, titolo, prefs });
  }

  /** The corridor's own controls come back with a fade once "Vedi" has closed. */
  function fadeControlsIn() {
    const duration = prefersReducedMotion() ? o.zoom.reducedMotionMs : o.zoom.controlsFadeMs;
    // Web Animations, not a CSS transition: see plaqueFade().
    for (const el of [controls, frecce, indietro, salta]) el?.animate?.([{ opacity: 0 }, { opacity: 1 }], { duration, easing: 'linear' });
  }

  function zoomUi(on) {
    root.classList.toggle('corridoio-page--zoom', on);
    if (!on) fadeControlsIn();
    updateControls(controller.index, controller.busy);
  }

  /** Skip during a zoom: a click/tap anywhere or Escape jumps to its end. */
  function onSkipKey(event) {
    if (event.key === 'Escape' && zoom && zoom.phase !== 'open') {
      event.preventDefault();
      event.stopPropagation();
      zoom.skip = true;
    }
  }
  /**
   * "Vedi" is a modal dialog, so a click on the header, which stays in full view, lands on the dialog:
   * the link under the pointer is followed all the same (0.9.2-T9, D465).
   */
  function followHeader(event) {
    const link = [...document.querySelectorAll('.site-header a')].find((a) => {
      const r = a.getBoundingClientRect();
      return r.width > 0 && event.clientX >= r.left && event.clientX <= r.right && event.clientY >= r.top && event.clientY <= r.bottom;
    });
    if (!link) return false;
    event.preventDefault();
    event.stopPropagation();
    // The history entry of "Vedi" goes with it: "back" returns to the painting.
    if (zoom?.entry) location.replace(link.href);
    else location.assign(link.href);
    return true;
  }

  function onSkipClick(event) {
    if (followHeader(event)) return;
    if (!zoom || zoom.phase === 'open') return;
    if (zoom.phase === 'out' && dialog.open && event.target !== dialog && dialog.contains(event.target)) return;
    event.preventDefault();
    event.stopPropagation();
    zoom.skip = true;
  }

  /** Animates the camera between the resting view and the zoomed pose. */
  function animateZoom(direction, done) {
    const z = o.zoom;
    const entry = { t0: null, end: null };
    zoomLog[direction > 0 ? 'in' : 'out'] = entry;
    const finished = done;
    done = () => {
      entry.end = performance.now();
      finished();
    };
    if (prefersReducedMotion()) {
      // No camera move: a short crossfade between the two views.
      const toTarget = direction > 0 ? zoomTarget(zoom.index).pose : restPose(cameraZ);
      ghost?.remove();
      ghost = createGhost();
      pose = direction > 0 ? toTarget : null;
      let t0 = null;
      const fade = (now) => {
        if (t0 === null) t0 = entry.t0 = now;
        const t = z.reducedMotionMs > 0 ? Math.min(1, (now - t0) / z.reducedMotionMs) : 1;
        zoomAmount = direction > 0 ? t : 1 - t;
        ghost.fade(1 - t);
        draw();
        if (t < 1) {
          requestAnimationFrame(fade);
          return;
        }
        ghost.remove();
        ghost = null;
        draw();
        done();
      };
      requestAnimationFrame(fade);
      return;
    }
    let t0 = null;
    const frame = (now) => {
      if (t0 === null) t0 = entry.t0 = now;
      let t = Math.min(1, (now - t0) / z.durationMs);
      if (zoom.skip) t = 1;
      const e = EASINGS[z.easing](t);
      const p = direction > 0 ? e : 1 - e;
      // Recomputed every frame, so a resize or rotation mid-zoom stays right.
      pose = lerpPose(restPose(cameraZ), zoomTarget(zoom.index).pose, p);
      zoomAmount = p;
      draw();
      if (t < 1) {
        requestAnimationFrame(frame);
        return;
      }
      if (direction < 0) {
        pose = null;
        zoomAmount = 0;
      }
      draw();
      done();
    };
    requestAnimationFrame(frame);
  }

  function fadePanel(to, done) {
    const panel = dialog.querySelector('[data-zoom-panel]');
    const ms = o.zoom.panelFadeMs;
    let t0 = null;
    const from = to > 0 ? 0 : 1;
    const step = (now) => {
      if (t0 === null) t0 = now;
      const t = ms > 0 && !zoom?.skip ? Math.min(1, (now - t0) / ms) : 1;
      panel.style.opacity = String(from + (to - from) * t);
      if (t < 1) requestAnimationFrame(step);
      else done?.();
    };
    requestAnimationFrame(step);
  }

  function openZoom() {
    if (embedded || !dialog || zoom || controller.busy || revealProgress < 1) return;
    const index = controller.index;
    const target = zoomTarget(index);
    zoom = { index, phase: 'in', skip: false, sharp: loadSharp(index, target), copy: null, entry: true, back: false };
    // The phone's back button closes "Vedi" instead of leaving the room.
    history.pushState({ ...history.state, vedi: true }, '');
    zoomUi(true);
    fillPanel(index);
    document.addEventListener('keydown', onSkipKey, true);
    document.addEventListener('click', onSkipClick, true);
    animali?.zoom('in', { durationMs: (centro ? scena.centro.fadeOutMs : 0) + o.zoom.durationMs });
    const zoomIn = () =>
      animateZoom(1, () => {
        // Never end on a soft picture: wait for the sharp image if needed.
        zoom.sharp.ready.then(showZoomed);
      });
    // D54: the centre canvas fades out first, then the zoom (a skip ends both).
    if (centro) centro.hide({ skip: () => Boolean(zoom?.skip), onDone: zoomIn });
    else zoomIn();
  }

  function showZoomed() {
    if (!zoom || zoom.phase !== 'in') return;
    document.removeEventListener('keydown', onSkipKey, true);
    document.removeEventListener('click', onSkipClick, true);
    const src = figures[zoom.index];
    const copy = src.cloneNode(false);
    copy.removeAttribute('data-quadro');
    copy.removeAttribute('aria-hidden');
    copy.style.transform = 'none';
    copy.style.visibility = 'visible';
    copy.style.opacity = '';
    copy.append(zoom.sharp.img);
    zoom.copy = copy;
    dialog.querySelector('[data-zoom-painting]').replaceChildren(copy);
    zoom.phase = 'open';
    const panel = dialog.querySelector('[data-zoom-panel]');
    panel.style.opacity = '0';
    placeZoomed();
    dialog.showModal();
    // The sharp copy now covers the painting on the wall exactly.
    src.style.visibility = 'hidden';
    dialog.querySelector('[data-zoom-titolo]').focus();
    fadePanel(1);
    // The geckos stay; the butterflies are hidden in the corridor (D59, D65).
    animali?.zoom('open');
    if (zoom.back) closeZoom();
  }

  function closeZoom() {
    if (!zoom) return;
    if (zoom.phase === 'out') {
      // Escape again while walking back out: skip to the end.
      zoom.skip = true;
      return;
    }
    if (zoom.phase !== 'open') return;
    zoom.phase = 'out';
    zoom.skip = false;
    // Closed on the page: its history entry goes too.
    if (zoom.entry) {
      zoom.entry = false;
      history.back();
    }
    animali?.zoom('out', { durationMs: o.zoom.panelFadeMs + o.zoom.durationMs, index: zoom.index });
    document.addEventListener('keydown', onSkipKey, true);
    document.addEventListener('click', onSkipClick, true);
    fadePanel(0, () => {
      figures[zoom.index].style.visibility = 'visible';
      draw();
      dialog.close();
      zoom.copy?.remove();
      // D65: the butterflies come back as the camera moves out.
      animali?.zoom('back', { durationMs: prefersReducedMotion() ? o.zoom.reducedMotionMs : o.zoom.durationMs });
      animateZoom(-1, () => {
        document.removeEventListener('keydown', onSkipKey, true);
        document.removeEventListener('click', onSkipClick, true);
        zoom = null;
        zoomUi(false);
        animali?.zoom(null);
        vedi?.focus();
        restedOn(controller.index);
        // Then the centre canvas fades back in (D54).
        centro?.show(controller.index);
      });
    });
  }

  if (!embedded && dialog && vedi) {
    window.addEventListener('popstate', () => {
      if (!zoom?.entry) return;
      zoom.entry = false;
      if (zoom.phase === 'open') {
        closeZoom();
        return;
      }
      // Still walking up to the painting: straight there, and back out.
      zoom.skip = true;
      zoom.back = true;
    });
    vedi.addEventListener('click', openZoom);
    dialog.addEventListener('cancel', (event) => {
      // Escape: walk back out instead of closing at once.
      event.preventDefault();
      closeZoom();
    });
    dialog.querySelector('[data-zoom-chiudi]').addEventListener('click', closeZoom);
    dialog.addEventListener('click', (event) => {
      // A click on the wall around (the dialog itself, not its content).
      if (event.target === dialog && !followHeader(event)) closeZoom();
    });
    // Keep Tab inside the dialog (a modal dialog alone lets it reach the
    // browser's own controls).
    dialog.addEventListener('keydown', (event) => {
      if (event.key !== 'Tab') return;
      const focusable = [...dialog.querySelectorAll('button, [href], [tabindex]:not([tabindex="-1"])')].filter(
        (el) => !el.hidden && !el.closest('[hidden]') && el.getClientRects().length > 0,
      );
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const active = document.activeElement;
      if (event.shiftKey && (active === first || !dialog.contains(active) || active === dialog.querySelector('[data-zoom-titolo]'))) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && active === last) {
        event.preventDefault();
        first.focus();
      }
    });
  }

  // ---------------------------------------------------------------------
  // "Salta a…" (0.3-T9, D47). A painting counts as seen when the corridor
  // comes to rest on it (arrival, end of a walk or a jump, end of a "Vedi"
  // zoom-out), saved by slug with ♡ and the cart. Since 0.5.6-T2 (D172) the
  // menu is open from the first painting (saltaA.progressiveUnlock off); with
  // the flag on it unlocks after saltaA.unlockAfterSeen paintings, and the
  // paintings seen are recorded either way (the 0.8 painting-10 reward).
  // Jumps of up to saltaA.maxWalkSteps positions walk; longer ones fade out,
  // set the camera, fade back in. The filters (D174, D189) are a section of
  // its dialog, so the pill shows whenever the room has enough paintings,
  // however many hang.
  // ---------------------------------------------------------------------
  let saltaUnlocked = false;
  // Focus parked on "Vedi" while "Salta a…" is hidden by a jump.
  let saltaFocusParked = false;
  const progressive = scena.saltaA.progressiveUnlock;

  function seenSet() {
    return seenIndices(prefs.state.visti, slugs);
  }

  /** Shows "Salta a…" once the rule is met; `duringVisit`: fade in and announce. */
  function checkUnlock(duringVisit) {
    if (!salta || saltaUnlocked) return;
    // The minimum counts on the room, not on what hangs (D189).
    if (!isUnlocked(seenSet().size, paintings.length, scena.saltaA, filtro ? filtro.tutti.length : paintings.length)) return;
    saltaUnlocked = true;
    salta.hidden = false;
    updateSalta(controller.busy);
    if (!duringVisit) return;
    const ms = prefersReducedMotion() ? 0 : scena.saltaA.appearMs;
    if (ms > 0) {
      let t0 = null;
      const fade = (now) => {
        if (t0 === null) t0 = now;
        const t = Math.min(1, (now - t0) / ms);
        salta.style.opacity = t >= 1 ? '' : String(t);
        if (t < 1) requestAnimationFrame(fade);
      };
      salta.style.opacity = '0';
      requestAnimationFrame(fade);
    }
    // Once per visit, through the plaque's area.
    if (saltaAnnuncio) saltaAnnuncio.textContent = saltaAnnuncio.dataset.testo ?? '';
  }

  function restedOn(index) {
    if (embedded) return;
    prefs.segnaVisto(slugs[index]);
    guardaQuadro(slugs[index]);
    checkUnlock(true);
  }

  /** "Salta a…" is hidden while "Vedi" is open and waits during any animation. */
  function updateSalta(busy) {
    if (!salta || !saltaUnlocked) return;
    const wait = busy || Boolean(zoom);
    if (wait && document.activeElement === salta) {
      vedi?.focus();
      saltaFocusParked = true;
    }
    salta.classList.toggle('corridoio-salta--attesa', wait);
    salta.setAttribute('aria-disabled', wait ? 'true' : 'false');
    if (!wait && saltaFocusParked) {
      saltaFocusParked = false;
      if (document.activeElement === vedi) salta.focus();
    }
  }

  // 0.5.6-T2b (D189): the filters are a section of the "Salta a…" dialog. Not
  // in the hall's copy, which neither filters nor opens the dialog.
  const filtri =
    !embedded && salta && saltaDialog && filtro && saltaDialog.querySelector('[data-filtri-sezione]')
      ? createFiltri({
          state: filtro,
          button: salta,
          dialog: saltaDialog,
          getPosizione: () => paintings[controller.index].posizione,
          announce: saltaAnnuncio,
        })
      : null;
  const menuOptions = { progressive };
  const saltaMenu =
    !embedded && salta && saltaDialog
      ? createSaltaMenu({
          dialog: saltaDialog,
          button: salta,
          progressive,
          getEntries: () => menuEntries(paintings, seenSet(), controller.index, menuOptions),
          onOpen: () => filtri?.prepara(),
          onChoose: (posizione) => {
            // Boxes ticked and not applied: the choice applies them and opens the room on that painting.
            if (filtri?.cambiata()) {
              filtri.scegli(posizione);
              return;
            }
            const index = paintings.findIndex((p) => p.posizione === posizione);
            const entry = menuEntries(paintings, seenSet(), controller.index, menuOptions)[index];
            if (entry && isChoosable(entry.state)) controller.jump(index);
          },
        })
      : null;
  salta?.addEventListener('click', () => {
    if (!saltaMenu || !saltaUnlocked || controller.busy || zoom || revealProgress < 1) return;
    saltaMenu.open();
    // The animals stay; they keep out of the dialog (D59).
    animali?.dialog();
  });
  saltaDialog?.addEventListener('close', () => animali?.dialog());

  /** Loads the paintings visible at painting `index`; resolves when decoded, the reveal fallback as the limit. */
  function preload(index) {
    figures.forEach((el, i) => {
      const img = el.querySelector('img');
      if (!img || !nearCamera(i, index, o)) return;
      hydrate(el);
      img.loading = 'eager';
    });
    const ready = paintingsReady(cameraZFor(index, o));
    return Promise.race([ready, new Promise((resolve) => setTimeout(resolve, scena.reveal.fallbackMs))]);
  }

  /** Skip during a jump: a click/tap anywhere or Escape jumps to its end. */
  function onJumpSkipKey(event) {
    if (event.key !== 'Escape' || !jump) return;
    event.preventDefault();
    event.stopPropagation();
    jump.skip = true;
  }
  function onJumpSkipClick(event) {
    if (!jump) return;
    event.preventDefault();
    event.stopPropagation();
    jump.skip = true;
  }

  function runJump(from, to, done) {
    const plan = planJump(from, to, scena.saltaA, { reducedMotion: prefersReducedMotion(), stepMs: o.walk.durationMs });
    jump = { to, plan, skip: false, switched: false };
    // D54: a walk (or its reduced-motion crossfade) fades the centre canvas
    // out on the choice and the target's in at fadeInAt of the whole move; a
    // long jump's fade takes it with the scene, so it waits for its image too.
    let ready = preload(to);
    if (plan.kind === 'fade' && centro) {
      const limit = new Promise((resolve) => setTimeout(resolve, scena.reveal.fallbackMs));
      ready = Promise.all([ready, Promise.race([centro.prepare(to), limit])]);
    } else centro?.hide();
    hidePlaque();
    document.addEventListener('keydown', onJumpSkipKey, true);
    document.addEventListener('click', onJumpSkipClick, true);
    // A walk carries the animals along; a long jump's fade takes them with
    // the scene (fadeJump), and a fresh phase follows (D59).
    if (plan.kind !== 'fade') animali?.walk(to, plan.durationMs);
    const finish = () => {
      document.removeEventListener('keydown', onJumpSkipKey, true);
      document.removeEventListener('click', onJumpSkipClick, true);
      jump = null;
      done();
    };
    if (plan.kind === 'walk') {
      // The same walk as ← / →, over more of the wall.
      walking = { from, to, t0: null, done: finish, durationMs: plan.durationMs };
      requestAnimationFrame(tick);
    } else if (plan.kind === 'crossfade') {
      // Reduced motion: the target's paintings first, then a short crossfade.
      ready.then(() => {
        jump.switched = true;
        crossfade(from, to, finish, plan.durationMs);
      });
    } else {
      fadeJump(to, ready, plan, finish);
    }
  }

  /**
   * A long jump: the scene fades out to its background colour, the camera is
   * set at the target's resting view, and once its paintings are decoded and
   * that view has been presented the scene fades back in.
   */
  function fadeJump(to, ready, plan, finish) {
    let t0 = null;
    let t1 = null;
    // The revealed view has a CSS opacity transition (the reveal's); the
    // fade sets every frame itself.
    view.style.transition = 'none';
    const fadeIn = (now) => {
      if (t1 === null) t1 = now;
      const t = jump.skip ? 1 : Math.min(1, (now - t1) / plan.inMs);
      view.style.opacity = t >= 1 ? '' : String(fadeJumpOpacity('in', t));
      if (t < 1) {
        requestAnimationFrame(fadeIn);
        return;
      }
      // Given back once the full opacity has been applied, so nothing transitions.
      requestAnimationFrame(() => {
        view.style.transition = '';
      });
      animali?.sceneIn();
      finish();
    };
    const fadeOut = (now) => {
      if (t0 === null) t0 = now;
      const t = jump.skip ? 1 : Math.min(1, (now - t0) / plan.outMs);
      view.style.opacity = String(fadeJumpOpacity('out', t));
      if (t < 1) {
        requestAnimationFrame(fadeOut);
        return;
      }
      jump.switched = true;
      // Out of sight with the scene: the animals went with it.
      animali?.sceneOut();
      cameraZ = cameraZFor(to, o);
      draw();
      ready.then(() => {
        centro?.setNow(to);
        showPlaque(to);
        draw();
        requestAnimationFrame(() => {
          draw();
          requestAnimationFrame(fadeIn);
        });
      });
    };
    requestAnimationFrame(fadeOut);
  }

  /** "Indietro" (0.3-T6): fades the corridor out, then the hall. */
  let leaving = false;
  indietro?.addEventListener('click', () => {
    if (embedded || leaving) return;
    leaving = true;
    // The animals fade out with the corridor; no new phase starts.
    animali?.sceneOut({ keep: true });
    const fading = [view, controls, frecce, indietro, salta].filter(Boolean);
    const duration = scena.indietro.fadeMs;
    let t0 = null;
    const fade = (now) => {
      if (t0 === null) t0 = now;
      const t = duration > 0 ? Math.min(1, (now - t0) / duration) : 1;
      for (const el of fading) el.style.opacity = String(1 - t);
      if (t < 1) requestAnimationFrame(fade);
      else location.assign(indietro.dataset.href ?? '/ingresso');
    };
    requestAnimationFrame(fade);
  });
  // Back from the hall through the back/forward cache: show the corridor again.
  window.addEventListener('pageshow', (event) => {
    if (!event.persisted || !leaving) return;
    leaving = false;
    for (const el of [view, controls, frecce, indietro, salta]) if (el) el.style.opacity = '';
    animali?.sceneIn();
  });

  if (!embedded) window.addEventListener('keydown', (event) => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const target = event.target;
    if (target instanceof HTMLElement && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))) return;
    if (document.querySelector('dialog[open]') || zoom) return;
    event.preventDefault();
    step(event.key === 'ArrowLeft' ? -1 : 1);
  });

  // 0.8-T12: on a touch screen a swipe is one step, like the arrows.
  if (!embedded) {
    ascoltaSwipe(root, { vai: step, attivo: () => !zoom && !leaving });
    // While the page is zoomed one finger moves around it, sideways too.
    window.visualViewport?.addEventListener('resize', () => root.classList.toggle('corridoio-page--ingrandita', paginaIngrandita()));
  }

  /**
   * 0.3-T5: fades the corridor in once the resting view is drawn (or when the
   * fallback timer fires), so no wrong or half-built view is ever shown.
   */
  function reveal() {
    if (revealed) return;
    revealed = true;
    clearTimeout(fallbackTimer);
    layout();
    const html = document.documentElement;
    // After the turn the page is still under the turn's last frame: show it
    // at once, then end the view transition that holds that frame.
    const duration = arrival || embedded ? 0 : prefersReducedMotion() ? scena.reveal.reducedMotionFadeMs : scena.reveal.fadeMs;
    const finish = () => {
      revealProgress = 1;
      revealedAt = performance.now();
      // 0.3-T12c: the fade has set the opacity itself; the revealed class's
      // CSS transition must not redo its last step (0.96 → 1 over fadeMs).
      // Given back once the full opacity has been applied.
      for (const el of [view, controls, ...(frecce ? [frecce] : [])]) el.style.transition = 'none';
      requestAnimationFrame(() => {
        for (const el of [view, controls, ...(frecce ? [frecce] : [])]) el.style.transition = '';
      });
      view.style.opacity = '';
      controls.style.opacity = '';
      if (frecce) frecce.style.opacity = '';
      if (!embedded) html.classList.add('corridoio-revealed');
      resolveReady();
      // D66: the corridor first, then its painting in the middle.
      if (!embedded) centro?.show(controller.index, { delayMs: arrival ? 0 : scena.centro.firstDelayMs });
      // The animals' code loads now, after the first view, and only when
      // they are on; their first phase follows the quiet start (the turn's
      // last frame has none).
      loadAnimali();
      // Arrival (painting 1 or the ?n= painting) counts as seen.
      restedOn(controller.index);
      if (arrival) {
        window.__corridoioShown = true;
        // Draw the resting view in two rendered frames under the held
        // transition (the canvas must be presented), then let it go.
        requestAnimationFrame(() => {
          draw();
          requestAnimationFrame(() => {
            draw();
            const vt = window.__corridoioVT;
            vt?.skipTransition();
            // And once more when the transition is really gone.
            (vt?.finished ?? Promise.resolve()).finally(() =>
              requestAnimationFrame(() => {
                draw();
                svela();
              }),
            );
          });
        });
      }
    };
    if (duration <= 0) {
      // Instant: no CSS opacity transition either (the revealed class would
      // otherwise fade the scene in over --reveal-ms).
      root.style.setProperty('--reveal-ms', '0ms');
      finish();
      return;
    }
    let t0 = null;
    const fade = (now) => {
      if (t0 === null) t0 = now;
      revealProgress = Math.min(1, (now - t0) / duration);
      view.style.opacity = String(revealProgress);
      controls.style.opacity = String(revealProgress);
      if (frecce) frecce.style.opacity = String(revealProgress);
      if (revealProgress < 1) requestAnimationFrame(fade);
      else finish();
    };
    // The first fade frame comes after the resting view has been presented.
    requestAnimationFrame(() => requestAnimationFrame(fade));
  }

  /** Images of the paintings visible in the resting view at `z`, decoded. */
  function paintingsReady(z = cameraZ) {
    const waits = figures.map((el, i) => {
      const quad = paintingQuad(model, items[i], z, o);
      if (!quad || aheadOpacity(items[i], z, o) <= 0) return null;
      const img = el.querySelector('img');
      if (!img) return null;
      hydrate(el);
      img.loading = 'eager';
      if (img.complete && img.naturalWidth > 0) return img.decode?.().catch(() => {}) ?? null;
      return new Promise((resolve) => {
        img.addEventListener('load', resolve, { once: true });
        img.addEventListener('error', resolve, { once: true });
      }).then(() => img.decode?.().catch(() => {}));
    });
    return Promise.all(waits);
  }

  canvas.addEventListener('webglcontextlost', (event) => {
    event.preventDefault();
    renderer = null;
    scene.classList.remove('corridoio-scene--gl');
    draw();
  });

  // The safety net: reveal whatever is there if something never loads. The
  // page's inline timer did the same before this script ran; this one takes over.
  if (!embedded) clearTimeout(window.__corridoioFallback);
  const fallbackTimer = embedded ? undefined : setTimeout(reveal, scena.reveal.fallbackMs);

  // The solid corridor from its pieces; without WebGL, or if a piece doesn't
  // arrive, the painted frame. A background that fails to load never counts
  // as ready: the fallback timer reveals the scene instead of paintings on an
  // empty wall.
  const paintedFrame = () => decode(bg).then(() => bg.decode?.().catch(() => {}));
  const backgroundReady = (
    renderer
      ? loadPezzi(canvas)
          .then((images) => {
            renderer.setImages(images);
            scene.classList.add('corridoio-scene--gl');
          })
          .catch(() => {
            renderer = null;
            scene.classList.remove('corridoio-scene--gl');
            return paintedFrame();
          })
      : paintedFrame()
  ).then(() => layout());

  if (!embedded) {
    const portraitQuery = matchMedia('(orientation: portrait)');
    portraitQuery.addEventListener('change', () => {
      setOrientation();
      // The other orientation shows a different number of paintings ahead.
      figures.forEach((el, i) => {
        if (nearCamera(i, controller.index, o)) hydrate(el);
      });
      layout();
    });
    new ResizeObserver(() => layout()).observe(scene);
    // The plaque's text and "Salta a…" change the controls' height.
    new ResizeObserver(() => {
      centro?.layout();
      posaFrecce();
      posaControlli();
    }).observe(controls);
    window.addEventListener('resize', () => layout());
    // The animals keep off the controls where they have come to rest.
    controls.addEventListener('transitionend', (event) => {
      if (event.target === controls && event.propertyName === 'transform') animali?.layout();
    });
  }

  // With the progressive unlock off (D172) "Salta a…" is there from the start;
  // on, a returning visitor who meets the rule gets it straight away. The
  // turn's copy too, so the hand-off from the hall shows the same controls.
  checkUnlock(false);
  updateControls(controller.index, false);
  layout();
  scene.classList.add('corridoio-scene--ready');
  // D64: the current painting first, so the corridor never shows without it
  // (the fallback timer is the limit).
  const firstImg = figures[startIndex].querySelector('img');
  if (firstImg) {
    hydrate(figures[startIndex]);
    firstImg.loading = 'eager';
    firstImg.fetchPriority = 'high';
  }
  if (!embedded) centro?.prepare(startIndex);
  Promise.all([backgroundReady, paintingsReady()]).then(
    () => {
      draw();
      reveal();
    },
    () => layout(),
  );

  return {
    controller,
    ready,
    /**
     * Embedded only (ADR-024): the corridor as someone sees it who comes in from the hall. `camera`: a pose in the
     * corridor's coordinates; `box`: where its frame would be on screen (CSS px); `fuori`: 1, the corridor goes on
     * past its frame, 0, as at rest. null: at rest again.
     */
    guarda(vista) {
      entrata = vista;
      pose = vista?.camera ?? null;
      if (!vista) {
        layout();
        return;
      }
      box = vista.box;
      for (const k of ['left', 'top', 'width', 'height']) wall.style[k] = `${box[k]}px`;
      draw();
    },
    get rest() {
      return { box: viewBox(o, size.width, size.height), cameraZ, model };
    },
    /** The scene's view box and geometry, for the turn (CSS px of the scene). */
    get view() {
      return { box: { ...box }, size: { ...size }, orientation, vanishingPoint: o.vanishingPoint, fovDeg: o.horizontalFovDeg };
    },
    get state() {
      return {
        index: controller.index,
        busy: controller.busy,
        cameraZ,
        orientation,
        gl: Boolean(renderer?.ready),
        revealed,
        revealProgress,
        revealedAt,
        jump: jump ? { to: jump.to, kind: jump.plan.kind, switched: jump.switched } : null,
        salta: salta ? { unlocked: saltaUnlocked, visti: [...seenSet()].sort((a, b) => a - b) } : null,
        filtri: filtro ? { attivi: filtro.attiva, scelta: filtro.scelta, appesi: filtro.appesi, totale: filtro.tutti.length } : null,
        animali: animali?.state ?? null,
        centro: centro?.state ?? null,
        pressAt,
        walk: lastWalk ? { ...lastWalk } : null,
        zoomLog: { in: zoomLog.in && { ...zoomLog.in }, out: zoomLog.out && { ...zoomLog.out } },
        box: { ...box },
        zoom: zoom
          ? {
              index: zoom.index,
              phase: zoom.phase,
              // The chosen file's real width (naturalWidth is density-corrected for srcset).
              sharpFileWidth: Number((zoom.sharp.img.srcset.split(',').map((c) => c.trim().split(/\s+/)).find(([u]) => zoom.sharp.img.currentSrc.endsWith(u)) ?? [])[1]?.replace('w', '')) || 0,
              sharpCssWidth: zoom.sharp.cssWidth,
            }
          : null,
      };
    },
  };
}
