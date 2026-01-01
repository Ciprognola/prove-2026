// The seeded random numbers shared by the line drawings (linee.mjs, schizzo.mjs) and the
// painting engine (dipinto-tecniche.mjs): the same seed always gives the same
// picture. The brush dabs that lived here (0.2-T10) went with 0.8-T7.

// mulberry32: a small, fast, seedable PRNG (public domain).
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function random() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Lets callers pass a readable string seed (e.g. "esterno-sketch") instead of
// having to invent a numeric one.
export function hashSeed(input) {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}
