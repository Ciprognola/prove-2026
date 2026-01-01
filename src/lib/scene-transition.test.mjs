import { test } from 'node:test';
import assert from 'node:assert/strict';

// runZoomTransition wires an Escape-key and click-during-transition
// shortcut straight to the real `window`/`document`, which this plain
// node:test run has neither of — stand in with no-op listener registries so
// the module under test can be exercised without pulling in a DOM library.
if (typeof globalThis.window === 'undefined') {
  globalThis.window = { addEventListener() {}, removeEventListener() {} };
}
if (typeof globalThis.document === 'undefined') {
  globalThis.document = { addEventListener() {}, removeEventListener() {} };
}

import {
  runFadeTransition,
  runZoomTransition,
  resetTransitionVisuals,
  watchBackNavigation,
} from './scene-transition.mjs';

function makeElement() {
  return { style: {} };
}

function applyVars(target, vars) {
  if ('opacity' in vars) target.style.opacity = String(vars.opacity);
  if ('scale' in vars) target.style.transform = `scale(${vars.scale})`;
  if ('filter' in vars) target.style.filter = vars.filter;
}

/** A GSAP stand-in whose `.to()`/`.timeline().to()` apply their end values
 * synchronously but never fire `onComplete` on their own — standing in for
 * a transition caught mid-flight: exactly the state a back/forward-cache
 * snapshot freezes when the browser tab is closed or backgrounded before
 * the real animation finishes. Tests that need the transition to finish
 * call `vars.onComplete()` themselves (see the fade transition tests). */
function fakeGsap() {
  const killed = [];
  let timelineCalls = 0;
  return {
    killed,
    get timelineCalls() {
      return timelineCalls;
    },
    to(target, vars) {
      applyVars(target, vars);
      return { kill() {} };
    },
    timeline() {
      timelineCalls += 1;
      const tl = {
        to(target, vars) {
          applyVars(target, vars);
          return tl;
        },
        kill() {},
      };
      return tl;
    },
    killTweensOf(el) {
      killed.push(el);
    },
  };
}

test('runZoomTransition scales, brightens the target and shows the mist', () => {
  const gsap = fakeGsap();
  const target = makeElement();
  const mist = makeElement();
  runZoomTransition({
    gsap,
    target,
    mist,
    focal: { x: 50, y: 50 },
    durationSeconds: 0.8,
    destination: '/ingresso',
    navigate: () => {},
  });

  assert.equal(target.style.filter, 'brightness(2.6)');
  assert.equal(target.style.transform, 'scale(1.5)');
  assert.equal(mist.style.display, 'block');
});

test('a second tap while the zoom is still running on the same target is ignored', () => {
  const gsap = fakeGsap();
  const target = makeElement();
  const mist = makeElement();
  const destinations = [];
  const navigate = (d) => destinations.push(d);

  runZoomTransition({ gsap, target, mist, focal: { x: 50, y: 50 }, durationSeconds: 0.8, destination: '/a', navigate });
  runZoomTransition({ gsap, target, mist, focal: { x: 50, y: 50 }, durationSeconds: 0.8, destination: '/b', navigate });

  // the fake gsap never calls onComplete, so the first transition is still
  // "running" — the second call must not have started a competing timeline
  assert.equal(gsap.timelineCalls, 1);
});

test('a second tap while the fade is still running on the same root is ignored', () => {
  const gsap = fakeGsap();
  const root = makeElement();
  let calls = 0;
  const navigate = () => calls++;

  runFadeTransition({ gsap, root, durationSeconds: 0.3, destination: '/a', navigate });
  runFadeTransition({ gsap, root, durationSeconds: 0.3, destination: '/b', navigate });

  assert.equal(root.style.opacity, '0');
  assert.equal(calls, 0);
});

test('a fade transition can run again on the same root once it has completed', () => {
  const gsap = fakeGsap();
  const root = makeElement();
  const destinations = [];
  const navigate = (d) => destinations.push(d);

  gsap.to = function (target, vars) {
    applyVars(target, vars);
    if (typeof vars.onComplete === 'function') vars.onComplete();
    return { kill() {} };
  };

  runFadeTransition({ gsap, root, durationSeconds: 0.3, destination: '/a', navigate });
  runFadeTransition({ gsap, root, durationSeconds: 0.3, destination: '/b', navigate });

  assert.deepEqual(destinations, ['/a', '/b']);
});

test('resetTransitionVisuals clears a frozen zoom transition back to idle', () => {
  const gsap = fakeGsap();
  const target = makeElement();
  const mist = makeElement();
  runZoomTransition({
    gsap,
    target,
    mist,
    focal: { x: 50, y: 50 },
    durationSeconds: 0.8,
    destination: '/x',
    navigate: () => {},
  });

  resetTransitionVisuals({ gsap, target, mist });

  assert.equal(target.style.transform, '');
  assert.equal(target.style.filter, '');
  assert.equal(mist.style.opacity, '');
  assert.equal(mist.style.display, 'none');
  assert.ok(gsap.killed.includes(target));
  assert.ok(gsap.killed.includes(mist));
});

test('resetTransitionVisuals clears a frozen fade transition back to idle', () => {
  const gsap = fakeGsap();
  const root = makeElement();
  runFadeTransition({ gsap, root, durationSeconds: 0.3, destination: '/x', navigate: () => {} });

  resetTransitionVisuals({ gsap, root });

  assert.equal(root.style.opacity, '');
  assert.ok(gsap.killed.includes(root));
});

test('resetTransitionVisuals lets a new zoom transition start on the same target', () => {
  const gsap = fakeGsap();
  const target = makeElement();
  const mist = makeElement();
  const destinations = [];
  const navigate = (d) => destinations.push(d);

  runZoomTransition({ gsap, target, mist, focal: { x: 50, y: 50 }, durationSeconds: 0.8, destination: '/first', navigate });
  resetTransitionVisuals({ gsap, target, mist });
  runZoomTransition({ gsap, target, mist, focal: { x: 50, y: 50 }, durationSeconds: 0.8, destination: '/second', navigate });

  assert.equal(gsap.timelineCalls, 2);
  assert.equal(target.style.transform, 'scale(1.5)');
});

test('watchBackNavigation resets visuals only when the pageshow event came from the cache', () => {
  const gsap = fakeGsap();
  const target = makeElement();
  const mist = makeElement();
  runZoomTransition({
    gsap,
    target,
    mist,
    focal: { x: 50, y: 50 },
    durationSeconds: 0.8,
    destination: '/x',
    navigate: () => {},
  });

  let resets = 0;
  const handlePageShow = watchBackNavigation({ gsap, target, mist, onReset: () => resets++, eventTarget: null });

  handlePageShow({ persisted: false });
  assert.equal(target.style.filter, 'brightness(2.6)');
  assert.equal(resets, 0);

  handlePageShow({ persisted: true });
  assert.equal(target.style.filter, '');
  assert.equal(mist.style.display, 'none');
  assert.equal(resets, 1);
});

test('watchBackNavigation registers itself on the given event target', () => {
  const gsap = fakeGsap();
  const target = makeElement();
  const mist = makeElement();
  const listeners = {};
  const fakeWindow = {
    addEventListener(type, handler) {
      listeners[type] = handler;
    },
  };

  watchBackNavigation({ gsap, target, mist, eventTarget: fakeWindow });

  assert.equal(typeof listeners.pageshow, 'function');
});
