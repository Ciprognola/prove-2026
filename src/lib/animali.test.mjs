import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { KINDS, between, createScheduler, drawKind, drawStill, mulberry32, phaseWeights, pickWeighted, randomSeed, validateAnimali } from './animali.mjs';
import { validateScena } from './corridoio-geometry.mjs';
import { countRange } from './gechi.mjs';

const scena = JSON.parse(readFileSync(new URL('../data/corridoio-scena.json', import.meta.url), 'utf8'));
const c = scena.animali;
const clone = (v) => JSON.parse(JSON.stringify(v));
const COUNTS = { farfalle: scena.farfalle.count, gechi: countRange(scena.gechi).max };

/**
 * Runs the scheduler for `hours` of virtual time against a stand-in for the
 * page whose animals take `exitMs` to leave once asked. Returns the actions
 * and phases with their times.
 */
function simulate(cfg, { seed = 1, hours = 2, counts = COUNTS, exitMs = [1500, 5000] } = {}) {
  const rng = mulberry32(seed);
  const exitRng = mulberry32(seed + 1000);
  const s = createScheduler(cfg, { counts, rng, now: 0, logSize: Infinity });
  const events = [];
  let showing = null;
  let goneAt = Infinity;
  const end = hours * 3600_000;
  let t = 0;
  while (t < end) {
    t = Math.min(s.nextAt, goneAt);
    if (!Number.isFinite(t)) break;
    if (t === goneAt) {
      goneAt = Infinity;
      events.push({ type: 'gone', kind: showing, at: t });
      showing = null;
      s.gone(t);
      continue;
    }
    for (const a of s.update(t)) {
      events.push({ ...a, at: t });
      if (a.type === 'start') {
        assert.equal(showing, null, `a ${a.kind} phase started while ${showing} was on screen`);
        showing = a.kind;
      } else if (a.type === 'leave') {
        assert.equal(a.kind, showing);
        goneAt = t + exitMs[0] + (exitMs[1] - exitMs[0]) * exitRng();
      }
    }
  }
  return { events, log: s.state.log };
}

test('the shipped animali block is valid, and validateScena checks it', () => {
  assert.deepEqual(validateAnimali(c), []);
  assert.deepEqual(validateScena(scena), []);
  const bad = clone(scena);
  bad.animali.gapMs = { min: 5, max: 1 };
  assert.ok(validateScena(bad).some((e) => e.startsWith('animali.gapMs')));
  const missing = clone(scena);
  delete missing.animali;
  assert.ok(validateScena(missing).includes('animali missing'));
});

test('validateAnimali reports each kind of bad value', () => {
  const cases = [
    [(a) => (a.attivi = 'yes'), 'animali.attivi'],
    [(a) => (a.startDelayMs = -1), 'animali.startDelayMs'],
    [(a) => (a.durataMs = { min: 500, max: 900 }), 'animali.durataMs'],
    [(a) => (a.durataMs = { min: 9000, max: 2000 }), 'animali.durataMs'],
    [(a) => delete a.weights.niente, 'animali.weights.niente'],
    [(a) => (a.weights.gechi = -2), 'animali.weights.gechi'],
    [(a) => (a.reducedMotion.fadeMs = -1), 'animali.reducedMotion.fadeMs'],
  ];
  for (const [mutate, prefix] of cases) {
    const a = clone(c);
    mutate(a);
    const errors = validateAnimali(a);
    assert.ok(errors.some((e) => e.startsWith(prefix)), `${prefix}: ${errors.join('; ')}`);
  }
});

test('seeded randomness: the same seed gives the same numbers, others differ; the browser draws its own', () => {
  const a = mulberry32(42);
  const b = mulberry32(42);
  const d = mulberry32(43);
  let same = 0;
  for (let i = 0; i < 1000; i++) {
    const x = a();
    assert.equal(x, b());
    assert.ok(x >= 0 && x < 1);
    if (x === d()) same++;
  }
  assert.ok(same < 3);
  const seeds = new Set(Array.from({ length: 20 }, () => randomSeed()));
  assert.ok(seeds.size > 15);
  for (const s of seeds) assert.ok(Number.isInteger(s) && s >= 0 && s < 2 ** 32);
});

test('pickWeighted and between follow their weights and ranges', () => {
  const rng = mulberry32(7);
  const n = [0, 0, 0];
  for (let i = 0; i < 30000; i++) n[pickWeighted([3, 1, 0], rng)]++;
  assert.equal(n[2], 0);
  assert.ok(Math.abs(n[0] / 30000 - 0.75) < 0.015, `${n}`);
  assert.equal(pickWeighted([0, 0], rng), -1);
  for (let i = 0; i < 1000; i++) {
    const v = between({ min: 2, max: 5 }, rng);
    assert.ok(v >= 2 && v <= 5);
  }
});

test('phases: one kind at a time, a quiet start, lifetimes and gaps within the config, weights respected', () => {
  const { events, log } = simulate(c, { seed: 3, hours: 6 });
  const starts = events.filter((e) => e.type === 'start');
  // The quiet start.
  assert.equal(log[0].phase, 'show');
  assert.equal(log[0].at, c.startDelayMs);
  // Each phase's own lifetime, random within durataMs.
  const shows = log.filter((x) => x.phase === 'show');
  const lifetimes = shows.map((x) => x.lifetimeMs);
  for (const l of lifetimes) assert.ok(l >= c.durataMs.min && l <= c.durataMs.max);
  // Spread over the whole range (a uniform draw), so exits are unpredictable.
  const mean = lifetimes.reduce((a, b) => a + b, 0) / lifetimes.length;
  const sd = Math.sqrt(lifetimes.reduce((a, b) => a + (b - mean) ** 2, 0) / lifetimes.length);
  const uniform = (c.durataMs.max - c.durataMs.min) / Math.sqrt(12);
  assert.ok(Math.abs(sd / uniform - 1) < 0.15, `lifetimes spread ${sd.toFixed(0)} vs ${uniform.toFixed(0)}`);
  // A shown kind is asked to leave exactly at the end of its lifetime.
  for (const s of starts) {
    const show = shows.find((x) => x.at === s.at);
    const leave = events.find((e) => e.type === 'leave' && e.at >= s.at);
    assert.ok(Math.abs(leave.at - (show.at + show.lifetimeMs)) < 1e-6);
  }
  // A gap of nothing (gapMs) between phases: after "gone" or after a phase of nothing.
  const gaps = log.filter((x) => x.phase === 'gap');
  for (const g of gaps) {
    const next = log.find((x) => x.at > g.at && x.phase === 'show');
    if (!next) continue;
    const d = next.at - g.at;
    assert.ok(d >= c.gapMs.min - 1e-6 && d <= c.gapMs.max + 1e-6, `gap ${d}`);
  }
  // Weights: shares of the drawn phases close to weights / total.
  const total = KINDS.reduce((s, k) => s + c.weights[k], 0);
  for (const k of KINDS) {
    const share = shows.filter((x) => x.kind === k).length / shows.length;
    assert.ok(Math.abs(share - c.weights[k] / total) < 0.08, `${k}: ${share.toFixed(3)}`);
  }
  // Both kinds come and go many times; they alternate at random (not strictly).
  const kinds = starts.map((s) => s.kind);
  assert.ok(kinds.filter((k) => k === 'farfalle').length > 20 && kinds.filter((k) => k === 'gechi').length > 20);
  assert.ok(kinds.some((k, i) => i > 0 && k === kinds[i - 1]), 'repeats happen');
  assert.ok(kinds.some((k, i) => i > 0 && k !== kinds[i - 1]), 'changes happen');
});

test('the same seed gives the same visit; another seed another', () => {
  const a = simulate(c, { seed: 11, hours: 1 }).events.map((e) => `${e.type}:${e.kind}:${Math.round(e.at)}`);
  const b = simulate(c, { seed: 11, hours: 1 }).events.map((e) => `${e.type}:${e.kind}:${Math.round(e.at)}`);
  const d = simulate(c, { seed: 12, hours: 1 }).events.map((e) => `${e.type}:${e.kind}:${Math.round(e.at)}`);
  assert.deepEqual(a, b);
  assert.notDeepEqual(a, d);
});

test('count 0 turns a kind off; the other still alternates with nothing', () => {
  for (const off of ['farfalle', 'gechi']) {
    const counts = { ...COUNTS, [off]: 0 };
    const { events, log } = simulate(c, { seed: 5, hours: 3, counts });
    assert.equal(events.filter((e) => e.type === 'start' && e.kind === off).length, 0);
    const on = off === 'farfalle' ? 'gechi' : 'farfalle';
    assert.ok(events.filter((e) => e.type === 'start' && e.kind === on).length > 30);
    assert.ok(log.some((x) => x.phase === 'show' && x.kind === 'niente'));
    assert.deepEqual(phaseWeights(c, counts)[KINDS.indexOf(off)], 0);
  }
  // Both off: nothing ever starts.
  const none = simulate(c, { seed: 5, hours: 1, counts: { farfalle: 0, gechi: 0 } });
  assert.equal(none.events.filter((e) => e.type === 'start').length, 0);
  // And with "niente" weighted 0 as well, the machine stops.
  const silent = { ...clone(c), weights: { farfalle: 1, gechi: 1, niente: 0 } };
  assert.equal(drawKind(silent, { farfalle: 0, gechi: 0 }, mulberry32(1)), null);
  const s = createScheduler(silent, { counts: { farfalle: 0, gechi: 0 }, rng: mulberry32(1), now: 0 });
  assert.deepEqual(s.update(c.startDelayMs), []);
  assert.equal(s.state.phase, 'off');
  assert.equal(s.nextAt, Infinity);
});

test('reset (a scene fade): nothing until the quiet start, then a fresh draw', () => {
  const rng = mulberry32(9);
  const s = createScheduler(c, { counts: COUNTS, rng, now: 0 });
  s.update(c.startDelayMs);
  s.reset(100_000);
  assert.equal(s.state.phase, 'quiet');
  assert.deepEqual(s.update(100_000 + c.startDelayMs - 1), []);
  const after = s.update(100_000 + c.startDelayMs);
  assert.equal(s.state.phase, 'show');
  assert.ok(after.length <= 1);
  // gone() outside a leaving phase does nothing.
  const before = s.state.until;
  s.gone(100_000 + c.startDelayMs + 10);
  assert.equal(s.state.until, before);
});

test('hold ("Vedi" open, D65): the phase in hand waits, and runs on after release by the time held', () => {
  const rng = mulberry32(9);
  const s = createScheduler(c, { counts: COUNTS, rng, now: 0 });
  s.update(c.startDelayMs);
  assert.equal(s.state.phase, 'show');
  const end = s.state.until;
  const lifetime = end - c.startDelayMs;
  // Held a little before its end, for longer than what was left.
  const at = end - 1000;
  s.hold(at);
  s.hold(at + 50);
  assert.ok(s.held);
  assert.equal(s.nextAt, Infinity);
  assert.deepEqual(s.update(end + 20_000), []);
  assert.equal(s.state.phase, 'show');
  s.release(at + 30_000);
  assert.ok(!s.held);
  // The 1 s that was left is still left.
  assert.equal(s.nextAt, end + 30_000);
  assert.deepEqual(s.update(end + 30_000 - 1), []);
  const out = s.update(end + 30_000);
  assert.equal(s.state.phase, out.length ? 'leaving' : 'gap');
  assert.ok(lifetime >= c.durataMs.min);
  // release() without hold() does nothing; reset() lets go of a hold.
  const u = s.state.until;
  s.release(end + 90_000);
  assert.equal(s.state.until, u);
  s.hold(end + 100_000);
  s.reset(end + 100_000);
  assert.ok(!s.held);
  assert.equal(s.nextAt, end + 100_000 + c.startDelayMs);
});

test('reduced motion: one still animal, drawn by the weights among the kinds that are on, never "niente"', () => {
  const rng = mulberry32(21);
  const n = { farfalle: 0, gechi: 0 };
  for (let i = 0; i < 6000; i++) n[drawStill(c, COUNTS, rng)]++;
  const share = n.farfalle / 6000;
  const want = c.weights.farfalle / (c.weights.farfalle + c.weights.gechi);
  assert.ok(Math.abs(share - want) < 0.03, `${share}`);
  assert.equal(drawStill(c, { ...COUNTS, gechi: 0 }, rng), 'farfalle');
  assert.equal(drawStill(c, { ...COUNTS, farfalle: 0 }, rng), 'gechi');
  assert.equal(drawStill(c, { farfalle: 0, gechi: 0 }, rng), null);
});
