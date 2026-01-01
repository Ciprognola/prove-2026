// Butterflies crossing the white wall, in the browser (0.4-T6, D95). One
// crossing of 1–2 butterflies per "farfalle" phase of the scheduler; each flies
// straight over the screen on its own path (farfalle-passaggio.mjs) and is
// removed beyond the other edge. Its own animation loop runs only while a
// butterfly is in flight and the tab is visible. While the wall is zoomed
// they fade out in place and wait (hide), and fade back in at the same spots
// (show); they never show while zoomed. Never started under reduced motion.
import { butterflySvg } from './farfalle.mjs';
import { crossingAt, planCrossing } from './farfalle-passaggio.mjs';

/**
 * `layer`: the empty [data-farfalle] element over the scene. `config`: the
 * `passaggio` block of muro-bianco-scena.json with the hallway's `flap` and
 * `colours` added. `frame()`: { W, H, orientation }. `rects()`: the fixed
 * controls (scene px). `onGone()`: every butterfly has crossed after leave().
 * `decora(el)`: called with each new butterfly's element.
 */
export function createPassaggio(layer, { config: c, frame, rects = () => [], onGone = () => {}, decora = () => {} }) {
  /** @type {{ spec: object, wait: number, t: number, el: HTMLElement | null, wings: HTMLElement | null, offset: number }[]} */
  let flights = [];
  let leaving = false;
  let paused = false;
  let raf = 0;
  let last = 0;
  let fadeTimer = 0;
  let total = 0;

  function makeEl(spec, i) {
    const el = document.createElement('div');
    el.className = 'farfalla';
    el.innerHTML = butterflySvg(`m${total}-${i}`, spec.colours);
    el.style.transform = 'translate3d(-200px, -200px, 0)';
    decora(el);
    layer.append(el);
    return { el, wings: el.querySelector('[data-ali]') };
  }

  function loop(now) {
    raf = 0;
    const dt = last ? Math.min(100, now - last) : 0;
    last = now;
    const { W } = frame();
    for (const f of flights) {
      if (f.wait > 0) {
        f.wait -= dt;
        if (f.wait > 0) continue;
        f.t += -f.wait / 1000;
        f.wait = 0;
      } else {
        f.t += dt / 1000;
      }
      if (!f.el) Object.assign(f, makeEl(f.spec, flights.indexOf(f)));
      const p = crossingAt(f.spec, f.t, W);
      if (p.done) {
        f.el.remove();
        f.gone = true;
        continue;
      }
      const s = f.spec.size / 100;
      f.el.style.transform = `translate3d(${(p.x + f.offset - 50).toFixed(2)}px, ${(p.y - 50).toFixed(2)}px, 0) rotate(${p.rotation.toFixed(2)}deg) scale(${s.toFixed(4)})`;
      if (f.wings) f.wings.style.transform = `scaleX(${p.open.toFixed(3)})`;
    }
    flights = flights.filter((f) => !f.gone);
    if (flights.length === 0) {
      last = 0;
      if (leaving) {
        leaving = false;
        onGone();
      }
      return;
    }
    schedule();
  }

  function schedule() {
    if (raf || paused || document.hidden || flights.length === 0) return;
    raf = requestAnimationFrame(loop);
  }

  function stop() {
    cancelAnimationFrame(raf);
    raf = 0;
    last = 0;
  }

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) stop();
    else schedule();
  });

  return {
    /** A new crossing: 1–2 butterflies, the second a little after the first. */
    start(rng) {
      const f = frame();
      this.startPlan(planCrossing(c, f.orientation, { W: f.W, H: f.H }, rects(), rng));
    },
    /** A crossing planned by the caller: [{ delayMs, spec }], as planCrossing() gives it. */
    startPlan(plan) {
      leaving = false;
      for (const { delayMs, spec } of plan) {
        flights.push({ spec, wait: delayMs, t: 0, el: null, wings: null, offset: 0, gone: false });
        total += 1;
      }
      schedule();
    },
    /** The appearance's time is up: crossings in flight finish, then onGone. */
    leave() {
      if (flights.length === 0) {
        leaving = false;
        onGone();
        return;
      }
      leaving = true;
      schedule();
    },
    /** Gone at once. */
    clear() {
      stop();
      for (const f of flights) f.el?.remove();
      flights = [];
      leaving = false;
    },
    /** The wall zoomed: fade out in place, then stop the loop and the clock. */
    hide(ms) {
      clearTimeout(fadeTimer);
      layer.style.transition = `opacity ${ms}ms linear`;
      layer.style.opacity = '0';
      const halt = () => {
        paused = true;
        stop();
      };
      if (ms > 0) fadeTimer = setTimeout(halt, ms);
      else halt();
    },
    /** Back at rest: fade in at the same spots, then fly on. */
    show(ms) {
      clearTimeout(fadeTimer);
      paused = false;
      layer.style.transition = `opacity ${ms}ms linear`;
      layer.style.opacity = '';
      schedule();
    },
    /** The wall moved `dxPx` on screen in a step: the butterflies follow it a little (parallax). */
    nudge(dxPx) {
      if (paused) return;
      for (const f of flights) f.offset += c.walkFollow * dxPx;
    },
    get flying() {
      return flights.length;
    },
    get state() {
      return { flying: flights.length, leaving, paused, running: raf !== 0 };
    },
  };
}
