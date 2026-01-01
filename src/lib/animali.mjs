// Ambient animals on the corridor (0.3-T12, D55, D59, D61): which kind shows
// when. Pure: seeded randomness and a small phase machine, no DOM. The
// browser side (animali-client.mjs) runs the butterflies and the geckos it
// asks for; every number comes from the `animali` block of
// src/data/corridoio-scena.json (ADR-010).
//
// Phases: butterflies, geckos or nothing, one kind at a time. A quiet start
// (`startDelayMs`), then a phase drawn by `weights`; each phase lasts its own
// random time within `durataMs`. When it ends the animals leave the natural
// way (the client reports when they are gone), a gap of nothing follows
// (`gapMs`) and the next phase is drawn. A kind whose `count` is 0 is never
// drawn. A scene fade starts it all again from the quiet start. hold()
// stops the clock of the phase in hand (the butterflies' lifetime while
// "Vedi" is open, D65) and release() lets it run on from where it was.

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
export const KINDS = ['farfalle', 'gechi', 'niente'];

/** A seeded generator of floats in [0, 1) (mulberry32). */
export function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
}

/** A random seed for the browser (the tests pass their own). */
export function randomSeed() {
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) return crypto.getRandomValues(new Uint32Array(1))[0];
  return Math.floor(Math.random() * 2 ** 32);
}

/** A number in [range.min, range.max]. */
export function between(range, rng) {
  return range.min + (range.max - range.min) * rng();
}

/** An index drawn by weights (all ≥ 0); -1 when every weight is 0. */
export function pickWeighted(weights, rng) {
  const total = weights.reduce((s, w) => s + Math.max(0, w), 0);
  if (total <= 0) return -1;
  let r = rng() * total;
  for (let i = 0; i < weights.length; i++) {
    r -= Math.max(0, weights[i]);
    if (r < 0) return i;
  }
  return weights.length - 1;
}

const rangeOk = (r, lo = 0) => r && isNum(r.min) && isNum(r.max) && r.min >= lo && r.min <= r.max;

/** Errors in the `animali` block of corridoio-scena.json; [] when valid. */
export function validateAnimali(c) {
  if (!c || typeof c !== 'object') return ['animali missing'];
  const errors = [];
  const e = (m) => errors.push(`animali.${m}`);
  if (typeof c.attivi !== 'boolean') e('attivi must be true or false');
  if (!isNum(c.startDelayMs) || c.startDelayMs < 0) e('startDelayMs must be ≥ 0');
  if (!rangeOk(c.gapMs)) e('gapMs needs 0 ≤ min ≤ max');
  if (!rangeOk(c.durataMs, 1) || c.durataMs.min < 1000) e('durataMs needs 1000 ≤ min ≤ max');
  for (const k of KINDS) if (!isNum(c.weights?.[k]) || c.weights[k] < 0) e(`weights.${k} must be ≥ 0`);
  const r = c.reducedMotion ?? {};
  for (const k of ['appearDelayMs', 'fadeMs']) if (!isNum(r[k]) || r[k] < 0) e(`reducedMotion.${k} must be ≥ 0`);
  return errors;
}

/**
 * The kinds that can show, given how many of each the config allows
 * (`counts`: { farfalle, gechi }, 0 = off). "niente" always can.
 */
export function phaseWeights(c, counts) {
  return KINDS.map((k) => (k === 'niente' || (counts[k] ?? 0) > 0 ? c.weights[k] : 0));
}

/** The next phase's kind, or null when nothing can show. */
export function drawKind(c, counts, rng) {
  const i = pickWeighted(phaseWeights(c, counts), rng);
  return i < 0 ? null : KINDS[i];
}

/**
 * Under reduced motion: the one still animal, drawn by the same weights
 * among the kinds that are on (never "niente"), or null.
 */
export function drawStill(c, counts, rng) {
  const w = phaseWeights(c, counts).map((v, i) => (KINDS[i] === 'niente' ? 0 : v));
  const i = pickWeighted(w, rng);
  return i < 0 ? null : KINDS[i];
}

/**
 * The phase machine. `update(now)` moves it on and returns what the client
 * must do now: [{ type: 'start', kind, lifetimeMs }] or [{ type: 'leave',
 * kind }]. `gone(now)` tells it the leaving animals are out of the picture;
 * `reset(now)` starts again from the quiet start (after a scene fade).
 * `hold(now)` stops the clock: update() does nothing until `release(now)`,
 * which moves the phase's end on by the time held. `nextAt` is when
 * update() next has something to do (Infinity while it waits for the
 * animals to leave, or is held). Times in ms; `state.log` keeps the last
 * `logSize` phases.
 */
export function createScheduler(c, { counts, rng, now = 0, logSize = 200 }) {
  let phase = 'quiet';
  let kind = null;
  let until = now + c.startDelayMs;
  let heldAt = null;
  const log = [];

  function enter(next, t, extra = {}) {
    phase = next;
    log.push({ phase: next, kind, at: t, ...extra });
    if (log.length > logSize) log.shift();
  }

  function update(t) {
    const actions = [];
    if (heldAt !== null) return actions;
    // At most a few steps per call: a long-stalled tab catches up one phase.
    for (let guard = 0; guard < 4; guard++) {
      if (t < until) break;
      if (phase === 'quiet' || phase === 'gap') {
        kind = drawKind(c, counts, rng);
        if (kind === null) {
          until = Infinity;
          enter('off', t);
          break;
        }
        const lifetimeMs = between(c.durataMs, rng);
        until = t + lifetimeMs;
        enter('show', t, { lifetimeMs });
        if (kind !== 'niente') actions.push({ type: 'start', kind, lifetimeMs });
      } else if (phase === 'show') {
        if (kind === 'niente') {
          until = t + between(c.gapMs, rng);
          enter('gap', t);
        } else {
          until = Infinity;
          enter('leaving', t);
          actions.push({ type: 'leave', kind });
        }
      } else break;
    }
    return actions;
  }

  return {
    update,
    gone(t) {
      if (phase !== 'leaving') return;
      until = t + between(c.gapMs, rng);
      enter('gap', t);
    },
    reset(t) {
      kind = null;
      heldAt = null;
      until = t + c.startDelayMs;
      enter('quiet', t);
    },
    hold(t) {
      if (heldAt === null) heldAt = t;
    },
    release(t) {
      if (heldAt === null) return;
      until += Math.max(0, t - heldAt);
      heldAt = null;
    },
    get held() {
      return heldAt !== null;
    },
    get nextAt() {
      return heldAt === null ? until : Infinity;
    },
    get state() {
      return { phase, kind, until, held: heldAt !== null, log: log.map((x) => ({ ...x })) };
    },
  };
}
