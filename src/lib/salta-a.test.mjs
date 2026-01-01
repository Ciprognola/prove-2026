import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { createWalkController } from './corridoio-walk.mjs';
import { validateScena } from './corridoio-geometry.mjs';
import { fadeJumpOpacity, isChoosable, isUnlocked, menuEntries, planJump, saltaLabel, seenIndices, validateSaltaA } from './salta-a.mjs';
import { createPreferenze, STORAGE_KEY } from './quadri-preferenze.mjs';

const scena = JSON.parse(readFileSync(new URL('../data/corridoio-scena.json', import.meta.url), 'utf8'));
// The progressive rule of D47 and D56 (the scene config has it off since D172).
const C = { progressiveUnlock: true, unlockAfterSeen: 3, minPaintings: 3, maxWalkSteps: 2, twoStepWalkMs: 4500, fadeOutMs: 350, fadeInMs: 450, reducedMotionFadeMs: 300, appearMs: 400 };

test('the scene config has a valid saltaA block; the 2-position walk is longer than one step', () => {
  assert.deepEqual(validateSaltaA(scena.saltaA), []);
  assert.deepEqual(validateScena(scena), []);
  // D56: after the 3rd painting (D47 said the 5th).
  assert.equal(scena.saltaA.unlockAfterSeen, 3);
  assert.equal(scena.saltaA.maxWalkSteps, 2);
  const bad = structuredClone(scena);
  bad.saltaA.twoStepWalkMs = bad.orientations.orizzontale.walk.durationMs;
  assert.ok(validateScena(bad).some((e) => e.includes('twoStepWalkMs')));
  delete bad.saltaA;
  assert.ok(validateScena(bad).some((e) => e.includes('saltaA')));
  assert.ok(validateSaltaA({ ...C, maxWalkSteps: 3 }).length > 0);
  assert.ok(validateSaltaA({ ...C, unlockAfterSeen: 0 }).length > 0);
  // The flag is required and must be a boolean (D172).
  assert.deepEqual(validateSaltaA(C), []);
  assert.deepEqual(validateSaltaA({ ...C, progressiveUnlock: false }), []);
  const { progressiveUnlock, ...without } = C;
  assert.ok(validateSaltaA(without).some((e) => e.includes('progressiveUnlock')));
  assert.ok(validateSaltaA({ ...C, progressiveUnlock: 'false' }).some((e) => e.includes('progressiveUnlock')));
  // D172: the room opens "Salta a…" from the first painting.
  assert.equal(scena.saltaA.progressiveUnlock, false);
});

test('seen: by slug, unknown slugs ignored', () => {
  const slugs = ['a', 'b', 'c', 'd'];
  assert.deepEqual([...seenIndices(['c', 'gone', 'a', 'a'], slugs)].sort(), [0, 2]);
  assert.equal(seenIndices([], slugs).size, 0);
});

test('unlock: after the 3rd painting (D56); never with 2 or fewer', () => {
  assert.equal(isUnlocked(2, 8, C), false);
  assert.equal(isUnlocked(3, 8, C), true);
  assert.equal(isUnlocked(9, 100, C), true);
  assert.equal(isUnlocked(2, 4, C), false);
  assert.equal(isUnlocked(3, 4, C), true);
  assert.equal(isUnlocked(3, 3, C), true);
  assert.equal(isUnlocked(2, 3, C), false);
  assert.equal(isUnlocked(2, 2, C), false);
  assert.equal(isUnlocked(1, 1, C), false);
  // The counts come from the config; a collection smaller than the count
  // unlocks once all are seen.
  assert.equal(isUnlocked(4, 8, { ...C, unlockAfterSeen: 5 }), false);
  assert.equal(isUnlocked(5, 8, { ...C, unlockAfterSeen: 5 }), true);
  assert.equal(isUnlocked(3, 4, { ...C, unlockAfterSeen: 5 }), false);
  assert.equal(isUnlocked(4, 4, { ...C, unlockAfterSeen: 5 }), true);
  assert.equal(isUnlocked(4, 4, { ...C, minPaintings: 5 }), false);
});

test('unlock with progressiveUnlock off (D172): from the first painting, whatever was seen', () => {
  const open = { ...C, progressiveUnlock: false };
  assert.equal(isUnlocked(0, 8, open), true);
  assert.equal(isUnlocked(0, 3, open), true);
  assert.equal(isUnlocked(1, 100, open), true);
  // Still never in a room smaller than minPaintings (a filter can leave one or two).
  assert.equal(isUnlocked(0, 2, open), false);
  assert.equal(isUnlocked(2, 2, open), false);
  assert.equal(isUnlocked(0, 1, open), false);
  assert.equal(isUnlocked(0, 4, { ...open, minPaintings: 5 }), false);
  // With the flag on nothing changes.
  assert.equal(isUnlocked(0, 8, C), false);
  assert.equal(isUnlocked(3, 8, C), true);
  // The scene config as shipped.
  assert.equal(isUnlocked(0, 12, scena.saltaA), true);
});

test('unlock counts the minimum on the room, not on the hanging set (D189)', () => {
  const open = { ...C, progressiveUnlock: false };
  // One painting hangs after a filter, the room has 12: "Salta a…" stays, so the filters stay reachable.
  assert.equal(isUnlocked(0, 1, open, 12), true);
  assert.equal(isUnlocked(0, 4, open, 12), true);
  // A room under the minimum has none, whatever hangs.
  assert.equal(isUnlocked(0, 2, open, 2), false);
  assert.equal(isUnlocked(0, 1, open, 2), false);
  // Without the room's count it is the hanging count, as before.
  assert.equal(isUnlocked(0, 1, open), false);
  // progressiveUnlock on: the old rule, on the hanging set, unchanged.
  const progressive = { ...C, progressiveUnlock: true };
  assert.equal(isUnlocked(3, 8, progressive, 8), true);
  assert.equal(isUnlocked(2, 8, progressive, 8), false);
  assert.equal(isUnlocked(1, 1, progressive, 12), true);
  assert.equal(isUnlocked(0, 1, progressive, 12), false);
});

test('the pill reads "Salta a…" plain, or with the count when a filter is on (D189)', () => {
  const template = 'Salta a… ({n} di {totale})';
  assert.equal(saltaLabel('Salta a…', template, { attiva: false, appesi: 12, totale: 12 }), 'Salta a…');
  assert.equal(saltaLabel('Salta a…', template, { attiva: true, appesi: 4, totale: 12 }), 'Salta a… (4 di 12)');
  assert.equal(saltaLabel('Salta a…', template, { attiva: true, appesi: 1, totale: 12 }), 'Salta a… (1 di 12)');
  // No template (hall copy without the string): the plain label.
  assert.equal(saltaLabel('Salta a…', undefined, { attiva: true, appesi: 4, totale: 12 }), 'Salta a…');
});

test('a returning visitor with 3 or more seen has "Salta a…" at once (seeded storage, D56)', () => {
  const slugs = ['uno', 'due', 'tre', 'quattro', 'cinque', 'sei', 'sette', 'otto'];
  const seeded = (visti) => {
    const data = { [STORAGE_KEY]: JSON.stringify({ v: 1, piace: [], carrello: [], visti }) };
    return { getItem: (k) => data[k] ?? null, setItem: (k, v) => { data[k] = String(v); } };
  };
  const unlockedOnArrival = (visti) => {
    const prefs = createPreferenze(seeded(visti));
    return isUnlocked(seenIndices(prefs.state.visti, slugs).size, slugs.length, { ...scena.saltaA, progressiveUnlock: true });
  };
  assert.equal(unlockedOnArrival(['uno', 'due', 'tre']), true);
  assert.equal(unlockedOnArrival(['otto', 'sei', 'due', 'quattro']), true);
  assert.equal(unlockedOnArrival(['uno', 'due']), false);
  // Removed paintings do not count.
  assert.equal(unlockedOnArrival(['uno', 'due', 'tolto']), false);
});

test('menu: 1 → N, current marked, seen selectable, the rest locked', () => {
  const paintings = [1, 2, 3, 4, 5, 6].map((n) => ({ posizione: n, titolo: `T${n}` }));
  const e = menuEntries(paintings, new Set([0, 1, 3, 4]), 3);
  assert.deepEqual(e.map((x) => x.posizione), [1, 2, 3, 4, 5, 6]);
  assert.deepEqual(e.map((x) => x.state), ['seen', 'seen', 'locked', 'current', 'seen', 'locked']);
  assert.equal(e[2].titolo, 'T3'); // the page shows no title for a locked entry
});

test('menu with progressiveUnlock off: every entry but the current one is selectable, nothing locked', () => {
  const paintings = [1, 2, 3, 4, 5, 6].map((n) => ({ posizione: n, titolo: `T${n}` }));
  const e = menuEntries(paintings, new Set(), 3, { progressive: false });
  assert.deepEqual(e.map((x) => x.state), ['seen', 'seen', 'seen', 'current', 'seen', 'seen']);
  assert.deepEqual(e.map((x) => isChoosable(x.state)), [true, true, true, false, true, true]);
  // The same call with the flag on is today's menu.
  assert.deepEqual(menuEntries(paintings, new Set([0]), 3, { progressive: true }).map((x) => x.state), ['seen', 'locked', 'locked', 'current', 'locked', 'locked']);
  assert.equal(isChoosable('locked'), false);
});

test('menu keeps the room numbers of a filtered hallway (D174)', () => {
  // Only paintings 3, 6, 7 and 9 of the room hang: the entries are 3, 6, 7, 9, not 1 to 4.
  const hanging = [3, 6, 7, 9].map((n) => ({ posizione: n, titolo: `T${n}` }));
  assert.deepEqual(menuEntries(hanging, new Set(), 1, { progressive: false }).map((x) => [x.index, x.posizione, x.state]), [
    [0, 3, 'seen'],
    [1, 6, 'current'],
    [2, 7, 'seen'],
    [3, 9, 'seen'],
  ]);
});

test('menu shows the position in the room, not the stored numero (D99)', () => {
  // Stored numbers with gaps (some paintings are on the white wall): the page assigns i + 1.
  const stored = [1, 2, 5, 9].map((numero, i) => ({ numero, posizione: i + 1, titolo: `T${numero}` }));
  assert.deepEqual(menuEntries(stored, new Set(), 0).map((x) => x.posizione), [1, 2, 3, 4]);
});

test('jump rule (D47): up to 2 walk, further fades, reduced motion always a short fade', () => {
  assert.equal(planJump(3, 3, C), null);
  assert.deepEqual(planJump(3, 4, C, { stepMs: 3000 }), { kind: 'walk', steps: 1, durationMs: 3000 });
  assert.deepEqual(planJump(3, 1, C, { stepMs: 3000 }), { kind: 'walk', steps: 2, durationMs: 4500 });
  assert.deepEqual(planJump(0, 3, C, { stepMs: 3000 }), { kind: 'fade', steps: 3, outMs: 350, inMs: 450 });
  assert.deepEqual(planJump(7, 1, C, { stepMs: 3000 }), { kind: 'fade', steps: 6, outMs: 350, inMs: 450 });
  for (const to of [1, 2, 7]) assert.equal(planJump(0, to, C, { reducedMotion: true }).kind, 'crossfade');
  assert.equal(planJump(0, 2, { ...C, maxWalkSteps: 1 }, { stepMs: 3000 }).kind, 'fade');
});

test('fade jump opacity: out, held at 0, in', () => {
  assert.equal(fadeJumpOpacity('out', 0), 1);
  assert.equal(fadeJumpOpacity('out', 1), 0);
  assert.equal(fadeJumpOpacity('wait', 0.5), 0);
  assert.equal(fadeJumpOpacity('in', 0), 0);
  assert.equal(fadeJumpOpacity('in', 2), 1);
});

test('controller: a jump uses the same lock; presses during it are ignored, not queued', () => {
  const pending = [];
  const c = createWalkController({ count: 8, index: 1, run: (from, to, done, kind) => pending.push({ from, to, done, kind }) });
  assert.equal(c.jump(1), false);
  assert.equal(c.jump(8), false);
  assert.equal(c.jump(-1), false);
  assert.equal(c.jump(1.5), false);
  assert.equal(c.jump(7), true);
  assert.equal(c.busy, true);
  assert.equal(c.jump(3), false);
  assert.equal(c.go(1), false);
  assert.equal(pending.length, 1);
  assert.deepEqual([pending[0].from, pending[0].to, pending[0].kind], [1, 7, 'jump']);
  pending[0].done();
  pending[0].done(); // a second call is harmless
  assert.equal(c.index, 7);
  assert.equal(c.busy, false);
  assert.equal(c.go(-1), true);
  assert.equal(pending[1].kind, 'step');
});
