// The turn from the hall into the corridor (0.3-T6, D39; 0.3-T8, D52), in
// the browser.
//
// Layers, in a fixed overlay over the hall page (`.ingresso-page`, which has
// the same box as the corridor page's `.corridoio-page`):
//   1. the corridor at its resting view: a live copy of /i-miei-quadri's
//      scene (fetched when the turn starts, initialised with
//      corridoio-client.mjs in embedded mode), so it is the very same picture
//      the corridor page will show. It never moves;
//   2. on top, a copy of the hall page, posed every frame by turn.mjs (a CSS
//      matrix3d): it turns towards the "I miei quadri" doorway and steps in.
//      It is opaque and covers the screen, so the corridor below is hidden
//      until the turn's last zoom-in segment; there the hall fades out over
//      it while still zooming: one crossfade, (1 − a) · hall + a · corridor (D52).
// The turn ends exactly on the corridor's resting view; the page then
// navigates and the corridor page holds that frame through a view transition
// until it shows the same picture.
import scena from '../data/corridoio-scena.json';
import { EASINGS } from './corridoio-geometry.mjs';
import { quadMatrix3d } from './homography.mjs';
import { crossfadeOpacity, projectRect, turnFrame } from './turn.mjs';

export const ARRIVAL_KEY = 'corridoio-arrivo';

const CORRIDOR_HIDDEN_CLIP = 'inset(2px)';

let running = null;

function nextFrame() {
  return new Promise((resolve) => requestAnimationFrame(() => resolve()));
}

function decodeAll(root) {
  const imgs = [...root.querySelectorAll('img')].filter((img) => img.getClientRects().length > 0);
  return Promise.all(
    imgs.map((img) => {
      const loaded = img.complete
        ? Promise.resolve()
        : new Promise((resolve) => {
            img.addEventListener('load', resolve, { once: true });
            img.addEventListener('error', resolve, { once: true });
          });
      return loaded.then(() => (img.decode ? img.decode().catch(() => {}) : undefined));
    }),
  );
}

/** A static copy of the hall page for the overlay: no ids, no animation. */
function hallCopy(hallPage, width, height) {
  const copy = hallPage.cloneNode(true);
  copy.removeAttribute('id');
  copy.querySelectorAll('[id]').forEach((el) => el.removeAttribute('id'));
  copy.querySelectorAll('.scene-arrival-brighten').forEach((el) => el.classList.remove('scene-arrival-brighten'));
  copy.classList.remove('scene-arrival-brighten');
  // Opaque everywhere: the rooms' tiles fade out, and behind it
  // the copy shows the page's own colour (never the corridor below).
  const pageColour = getComputedStyle(document.body).backgroundColor;
  Object.assign(copy.style, {
    background: pageColour,
    position: 'absolute',
    left: '0px',
    top: '0px',
    width: `${width}px`,
    height: `${height}px`,
    margin: '0',
    transformOrigin: '0 0',
    willChange: 'transform, opacity',
  });
  return copy;
}

/** Loads the corridor page's markup and styles into `host`; resolves with its root. */
async function loadCorridor(destination, host, width, height) {
  const response = await fetch(destination, { credentials: 'same-origin' });
  if (!response.ok) throw new Error(`corridor page: ${response.status}`);
  // Navigate later to the final URL: a redirect (e.g. Cloudflare's trailing
  // slash) would make the browser drop the view transition.
  host.dataset.url = response.url;
  const doc = new DOMParser().parseFromString(await response.text(), 'text/html');
  const source = doc.querySelector('[data-corridoio]');
  if (!source) throw new Error('corridor page: no scene');

  // The corridor page's own styles (scoped to its markup, so harmless here).
  const loads = [];
  for (const el of doc.head.querySelectorAll('link[rel="stylesheet"], style')) {
    if (el.tagName === 'LINK') {
      const href = el.getAttribute('href');
      if (document.head.querySelector(`link[rel="stylesheet"][href="${CSS.escape(href)}"]`)) continue;
      const link = document.createElement('link');
      link.rel = 'stylesheet';
      link.href = href;
      loads.push(new Promise((resolve) => {
        link.addEventListener('load', resolve, { once: true });
        link.addEventListener('error', resolve, { once: true });
      }));
      document.head.append(link);
    } else {
      document.head.append(document.importNode(el, true));
    }
  }
  await Promise.all(loads);

  const root = document.importNode(source, true);
  root.querySelectorAll('script').forEach((s) => s.remove());
  root.querySelectorAll('[id]').forEach((el) => el.removeAttribute('id'));
  Object.assign(root.style, {
    position: 'absolute',
    left: '0px',
    top: '0px',
    width: `${width}px`,
    height: `${height}px`,
  });
  // The corridor's CSS shows its scene only with these classes (0.3-T5);
  // the turn decides when the copy is seen, so no CSS fade.
  root.style.setProperty('--reveal-ms', '0ms');
  document.documentElement.classList.add('corridoio-js', 'corridoio-revealed');
  host.append(root);
  return root;
}

/**
 * Builds the turn's overlay for the hall as it is laid out now: the hall
 * copy, decoded and painted while invisible, so a later turn starts at once.
 * Cheap to keep: the copy shares the hall's decoded images.
 */
export function prepareTurn({ hallPage, hallFrame, doorway }) {
  const page = hallPage.getBoundingClientRect();
  const W = page.width;
  const H = page.height;
  const imageLayer = hallFrame.querySelector('[data-ingresso-hotspots]');
  if (!imageLayer || W === 0 || H === 0) return null;
  const imageRect = imageLayer.getBoundingClientRect();
  const portrait = matchMedia('(orientation: portrait)').matches;
  const sceneGeometry = {
    viewport: { left: 0, top: 0, width: W, height: H },
    hallImage: { left: imageRect.left - page.left, top: imageRect.top - page.top, width: imageRect.width, height: imageRect.height },
    doorway,
  };

  const overlay = document.createElement('div');
  overlay.className = 'turn-overlay';
  overlay.setAttribute('aria-hidden', 'true');
  overlay.inert = true;
  Object.assign(overlay.style, {
    position: 'fixed',
    left: `${page.left}px`,
    top: `${page.top}px`,
    width: `${W}px`,
    height: `${H}px`,
    overflow: 'hidden',
    zIndex: '50',
    contain: 'strict',
    pointerEvents: 'none',
    // Rendered but not shown, so the copy's images get decoded and painted.
    opacity: '0.001',
  });
  const hall = hallCopy(hallPage, W, H);
  // The corridor goes under the hall. It is drawn as soon as it is ready (its
  // WebGL canvas composited then, not at the crossfade's first frame, which
  // would stall), but clipped clear of the screen's edges, where the hall's
  // anti-aliased edge could otherwise let a pixel of it through.
  const corridorHost = document.createElement('div');
  Object.assign(corridorHost.style, {
    position: 'absolute',
    left: '0px',
    top: '0px',
    width: `${W}px`,
    height: `${H}px`,
    clipPath: CORRIDOR_HIDDEN_CLIP,
  });
  overlay.append(corridorHost, hall);
  document.body.append(overlay);
  const painted = decodeAll(hall).then(nextFrame).then(nextFrame);
  return { overlay, corridorHost, hall, sceneGeometry, W, H, painted, key: `${W}x${H}x${portrait}` };
}

/** Removes a prepared overlay that was never used (e.g. after a resize). */
export function discardTurn(prepared) {
  if (prepared && prepared !== running?.prepared) prepared.overlay.remove();
}

/**
 * Plays the turn and navigates to `destination`. `prepared` comes from
 * prepareTurn() (built now if missing or stale). `hallPage`: the hall's
 * `.ingresso-page`; `hallFrame`: the visible `.ingresso-frame`; `doorway`:
 * the doorway polygon (percent of the hall image) for that frame.
 */
export function runTurn({ hallPage, hallFrame, doorway, destination, navigate, prepared: given }) {
  if (running) return;
  const turn = scena.turn;
  const portrait = matchMedia('(orientation: portrait)').matches;
  const rect = hallPage.getBoundingClientRect();
  const fresh = given && given.key === `${rect.width}x${rect.height}x${portrait}` && given.overlay.isConnected;
  if (given && !fresh) given.overlay.remove();
  const prepared = fresh ? given : prepareTurn({ hallPage, hallFrame, doorway });
  if (!prepared) {
    navigate(destination);
    return;
  }
  const { overlay, corridorHost, hall, sceneGeometry, W, H } = prepared;
  overlay.style.pointerEvents = 'auto';

  const state = {
    prepared,
    overlay,
    t0: null,
    held: 0,
    holdStart: null,
    skip: false,
    corridorReady: false,
    corridor: null,
    failed: false,
    done: false,
  };
  running = state;
  // Read by the capture scripts (scripts/corridoio-capture/turn.py).
  window.__turn = state;
  const startedAt = performance.now();

  function cleanupListeners() {
    window.removeEventListener('keydown', onKeydown, true);
    document.removeEventListener('click', onClick, true);
  }
  function onKeydown(event) {
    if (event.key === 'Escape') {
      event.preventDefault();
      state.skip = true;
    }
  }
  function onClick(event) {
    event.preventDefault();
    event.stopPropagation();
    state.skip = true;
  }
  window.addEventListener('keydown', onKeydown, true);
  document.addEventListener('click', onClick, true);

  // Start loading the corridor right away, while the turn starts.
  loadCorridor(destination, corridorHost, W, H)
    .then(async (root) => {
      const { initCorridoio } = await import('./corridoio-client.mjs');
      const corridor = initCorridoio(root, { embedded: true });
      if (!corridor) throw new Error('corridor did not start');
      state.corridor = { root, api: corridor };
      await corridor.ready;
      state.corridorReady = true;
    })
    .catch(() => {
      state.failed = true;
    });

  function apply(elapsed) {
    const p = EASINGS[turn.easing](Math.min(1, elapsed / turn.durationMs));
    const fr = turnFrame(p, turn, sceneGeometry);
    const hallQuad = projectRect(fr.hall.intrinsics, sceneGeometry.viewport, fr.hall.pose);
    if (hallQuad) hall.style.transform = quadMatrix3d(W, H, hallQuad);
    hall.querySelectorAll('[data-ingresso-hotspots], .ingresso-stanze, .ingresso-frecce').forEach((el) => {
      el.style.opacity = String(fr.hall.labels);
    });
    // The hall fades out over the corridor at rest: the crossfade.
    const crossfade = state.corridorReady ? crossfadeOpacity(elapsed, turn) : 0;
    hall.style.opacity = String(1 - crossfade);
    corridorHost.style.clipPath = crossfade > 0 ? '' : CORRIDOR_HIDDEN_CLIP;
    state.p = p;
    state.crossfade = crossfade;
  }

  async function finish(arrived) {
    if (state.done) return;
    state.done = true;
    cleanupListeners();
    if (arrived) {
      // The last frame is exactly the corridor's resting view: drop the hall
      // copy, let it paint, then hand over.
      hall.remove();
      // The view transition's snapshot of this page does not always include a
      // WebGL canvas: swap it for a still image of its own last frame (the
      // same pixels) so the snapshot holds the full resting view.
      const canvas = state.corridor?.root.querySelector('[data-corridoio-canvas]');
      if (canvas) {
        try {
          const blob = await new Promise((resolve) => canvas.toBlob(resolve));
          if (blob) {
            const still = new Image();
            still.src = URL.createObjectURL(blob);
            await still.decode();
            still.className = canvas.className;
            still.setAttribute('aria-hidden', 'true');
            still.alt = '';
            // On its own layer, as the canvas was, so the text over it keeps
            // the same anti-aliasing.
            Object.assign(still.style, { position: 'absolute', inset: '0', width: '100%', height: '100%', display: 'block', willChange: 'transform' });
            canvas.replaceWith(still);
          }
        } catch {
          // Keep the canvas: at worst the snapshot misses it, as before.
        }
      }
      await nextFrame();
      await nextFrame();
      state.final = true;
      await nextFrame();
      try {
        sessionStorage.setItem(ARRIVAL_KEY, String(Date.now()));
      } catch {
        // No storage: the corridor page simply opens as on a direct visit.
      }
    }
    window.__turnNavigating = arrived;
    navigate(arrived && corridorHost.dataset.url ? corridorHost.dataset.url : destination);
  }

  const { startMs } = turn.crossfade;

  function loop(now) {
    if (state.done) return;
    if (state.t0 === null) state.t0 = now;
    let elapsed = now - state.t0 - state.held;
    const blocked = !state.corridorReady && !state.failed;
    if (state.skip) {
      // Skip to the corridor at rest; if it is not ready yet, to the
      // crossfade's start, where the turn waits for it.
      elapsed = blocked ? Math.max(elapsed, startMs) : turn.durationMs;
    }
    if (blocked && elapsed >= startMs) {
      // Hold the hall still at the crossfade's start until the corridor is
      // ready (the reveal fallback is the limit). The hold counts from the
      // moment the turn reached that pose, so it resumes exactly there.
      if (state.holdStart === null) state.holdStart = now - (elapsed - startMs);
      elapsed = startMs;
      if (now - startedAt > scena.reveal.fallbackMs) {
        state.failed = true;
      }
    } else if (state.holdStart !== null) {
      state.held += now - state.holdStart;
      state.holdStart = null;
      if (!state.skip) elapsed = now - state.t0 - state.held;
    }
    if (state.failed && !state.corridorReady) {
      finish(false);
      return;
    }
    apply(elapsed);
    state.elapsed = elapsed;
    state.holding = state.holdStart !== null;
    if (elapsed >= turn.durationMs) {
      finish(true);
      return;
    }
    requestAnimationFrame(loop);
  }

  // Start from a frame identical to the hall: the copy already painted
  // (prepareTurn), then shown.
  apply(0);
  prepared.painted.then(() => {
    overlay.style.opacity = '';
    requestAnimationFrame(loop);
  });
  return state;
}

/** Back/forward cache: the hall comes back exactly as the turn left it. */
export function resetTurn() {
  if (!running) return;
  running.overlay.remove();
  document.documentElement.classList.remove('corridoio-js', 'corridoio-revealed');
  window.__turnNavigating = false;
  running = null;
}
