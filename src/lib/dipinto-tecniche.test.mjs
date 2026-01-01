import test from 'node:test';
import assert from 'node:assert/strict';
import {
  STAGE_COUNT,
  TECNICHE,
  TECNICHE_ID,
  blurPlane,
  buildLayers,
  composeStage,
  dabTexture,
  fromImageData,
  grade,
  greyscale,
  kuwahara,
  luminance,
  paintAll,
  paintStages,
  paperTexture,
  posterize,
  posterizeLuma,
  rankPlane,
  sobel,
  stageParams,
  strokeTexture,
  toImageData,
  tonalMask,
  workingSize,
} from './dipinto-tecniche.mjs';
import { mulberry32 } from './strokes.mjs';

// A small synthetic "photo": a sky-to-ground gradient, a red block and a blue disc.
function synthetic(width = 48, height = 36) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      let rgb = [90 + (y / height) * 100, 140 + (y / height) * 40, 220 - (y / height) * 120];
      if (x > 8 && x < 22 && y > 14 && y < 30) rgb = [200, 50, 40];
      if ((x - 36) ** 2 + (y - 12) ** 2 < 49) rgb = [30, 60, 180];
      data[i] = rgb[0];
      data[i + 1] = rgb[1];
      data[i + 2] = rgb[2];
      data[i + 3] = 255;
    }
  }
  return { width, height, data };
}

const meanAbsDiff = (a, b) => {
  let sum = 0;
  let n = 0;
  for (let i = 0; i < a.data.length; i += 4) {
    for (let c = 0; c < 3; c++) {
      sum += Math.abs(a.data[i + c] - b.data[i + c]);
      n++;
    }
  }
  return sum / n;
};

// The same with both pictures averaged over blocks first: how far apart they are in their broad colours.
function blockDiff(a, b, block = 6) {
  let sum = 0;
  let n = 0;
  for (let by = 0; by + block <= a.height; by += block) {
    for (let bx = 0; bx + block <= a.width; bx += block) {
      for (let c = 0; c < 3; c++) {
        let sa = 0;
        let sb = 0;
        for (let y = by; y < by + block; y++) {
          for (let x = bx; x < bx + block; x++) {
            sa += a.data[(y * a.width + x) * 4 + c];
            sb += b.data[(y * b.width + x) * 4 + c];
          }
        }
        sum += Math.abs(sa - sb) / (block * block);
        n++;
      }
    }
  }
  return sum / n;
}

test('presets: four techniques and "decidi" looks like acrilico', () => {
  for (const id of ['acquerello', 'tempera', 'acrilico', 'olio', 'decidi']) assert.ok(TECNICHE[id], id);
  assert.deepEqual(TECNICHE_ID, ['acquerello', 'tempera', 'acrilico', 'olio', 'decidi']);
  assert.equal(TECNICHE.decidi, TECNICHE.acrilico);
});

test('stageParams: stages 1..9, the pencil fades, the colour comes in, acquerello has no varnish', () => {
  for (const id of TECNICHE_ID) {
    let sketch = 2;
    for (let s = 1; s <= STAGE_COUNT; s++) {
      const p = stageParams(id, s);
      assert.ok(p.sketch <= sketch, `${id} ${s}: the pencil never comes back`);
      sketch = p.sketch;
    }
    assert.equal(stageParams(id, 1).base, 0);
    assert.equal(stageParams(id, 2).base, 1);
    assert.equal(stageParams(id, 9).sketch, 0);
    assert.equal(stageParams(id, 9).finish, 1);
  }
  assert.equal(stageParams('acquerello', 8).sheen, 0);
  assert.ok(stageParams('olio', 8).sheen > 0);
  assert.equal(stageParams('olio', 7).sheen, 0);
  assert.throws(() => stageParams('olio', 0), /Stage must be/);
  assert.throws(() => stageParams('olio', 10), /Stage must be/);
  assert.throws(() => stageParams('pastello', 1), /Unknown technique/);
});

test('greyscale, luminance and the frame round trip', () => {
  const src = synthetic(8, 6);
  const frame = fromImageData(src);
  const back = toImageData(frame);
  assert.deepEqual(Array.from(back.data), Array.from(src.data));
  const grey = greyscale(frame);
  assert.deepEqual(Array.from(grey.r), Array.from(luminance(frame)));
  assert.deepEqual(Array.from(grey.g), Array.from(grey.b));
});

test('blur keeps the mean and flattens a spike; sigma 0 is a copy', () => {
  const w = 16;
  const h = 16;
  const plane = new Float32Array(w * h);
  plane[8 * w + 8] = 1;
  const blurred = blurPlane(plane, w, h, 2);
  const sum = blurred.reduce((a, b) => a + b, 0);
  assert.ok(Math.abs(sum - 1) < 1e-4);
  assert.ok(blurred[8 * w + 8] < 0.2 && blurred[8 * w + 8] > blurred[8 * w + 12]);
  assert.deepEqual(Array.from(blurPlane(plane, w, h, 0)), Array.from(plane));
});

test('sobel finds a vertical edge and nothing in a flat area', () => {
  const w = 10;
  const h = 6;
  const plane = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 5; x < w; x++) plane[y * w + x] = 1;
  const edges = sobel(plane, w, h);
  assert.ok(edges[3 * w + 5] > 3);
  assert.equal(edges[3 * w + 1], 0);
  assert.equal(edges[3 * w + 8], 0);
});

test('posterize quantises to the given levels', () => {
  const frame = fromImageData(synthetic(12, 8));
  const out = posterize(frame, 4);
  for (const plane of [out.r, out.g, out.b]) for (const v of plane) assert.ok([0, 1 / 3, 2 / 3, 1].some((q) => Math.abs(v - q) < 1e-6), String(v));
  const lum = luminance(posterizeLuma(frame, 3));
  for (const v of lum) assert.ok([0, 0.5, 1].some((q) => Math.abs(v - q) < 0.02), String(v));
});

test('posterizeLuma with soft steps keeps a gradient smooth and lands on the levels', () => {
  const w = 256;
  const frame = { width: w, height: 1, r: new Float32Array(w), g: new Float32Array(w), b: new Float32Array(w) };
  for (let x = 0; x < w; x++) frame.r[x] = frame.g[x] = frame.b[x] = x / (w - 1);
  const slope = 1 / (w - 1);
  const hard = luminance(posterizeLuma(frame, 4));
  const soft = luminance(posterizeLuma(frame, 4, 0.4));
  const steepest = (plane) => plane.reduce((m, v, i) => (i ? Math.max(m, Math.abs(v - plane[i - 1])) : m), 0);
  assert.ok(steepest(hard) > 0.3, 'a hard step jumps a third of the range');
  // 0.75 / soft times the input's slope, give or take the rounding.
  assert.ok(steepest(soft) < slope * (0.75 / 0.4) * 1.1, `soft steepest ${steepest(soft)}`);
  assert.ok(soft[0] < 0.01 && soft.at(-1) > 0.99, 'the ends sit on their levels');
});

test('rankPlane: ranks are spread evenly whatever the values; a flat plane is neutral', () => {
  const random = mulberry32(11);
  const dark = Float32Array.from({ length: 4000 }, () => 0.02 + 0.2 * random() ** 3);
  const rank = rankPlane(dark);
  for (const q of [0.25, 1 / 3, 0.5, 2 / 3, 0.9]) {
    const share = rank.reduce((n, v) => n + (v <= q ? 1 : 0), 0) / rank.length;
    assert.ok(Math.abs(share - q) < 0.02, `${q}: ${share}`);
  }
  // Order is kept.
  const order = Array.from(dark.keys()).sort((a, b) => dark[a] - dark[b]);
  for (let i = 1; i < order.length; i++) assert.ok(rank[order[i]] >= rank[order[i - 1]] - 1e-6);
  assert.ok(rankPlane(new Float32Array(10).fill(0.4)).every((v) => v === 0.5));
});

test('dabTexture is seeded, zero-mean, unit-spread and smooth', () => {
  for (const kind of ['paper', 'strokes']) {
    const a = dabTexture(120, 90, mulberry32(4), kind, 12);
    assert.deepEqual(Array.from(a), Array.from(dabTexture(120, 90, mulberry32(4), kind, 12)));
    assert.notDeepEqual(Array.from(a), Array.from(dabTexture(120, 90, mulberry32(5), kind, 12)));
    const mean = a.reduce((sum, v) => sum + v, 0) / a.length;
    const spread = Math.sqrt(a.reduce((sum, v) => sum + (v - mean) ** 2, 0) / a.length);
    assert.ok(Math.abs(mean) < 1e-3 && Math.abs(spread - 1) < 1e-3, `${kind}: ${mean}, ${spread}`);
    // Blobs, not pixel noise: neighbours differ by a fraction of the spread.
    let diff = 0;
    for (let i = 1; i < a.length; i++) diff += Math.abs(a[i] - a[i - 1]);
    assert.ok(diff / a.length < 0.5, `${kind} neighbour step ${diff / a.length}`);
  }
});

test('grade: saturation 0 is grey, warmth moves red up and blue down, lift brightens', () => {
  const frame = fromImageData(synthetic(8, 8));
  const grey = grade(frame, { saturation: 0 });
  for (let i = 0; i < grey.r.length; i++) assert.ok(Math.abs(grey.r[i] - grey.b[i]) < 1e-6);
  const warm = grade(frame, { warmth: 0.1 });
  assert.ok(warm.r[0] > frame.r[0] && warm.b[0] < frame.b[0]);
  const lifted = grade(frame, { lift: 0.5 });
  assert.ok(lifted.g[0] > frame.g[0]);
});

test('kuwahara flattens noise inside an area and keeps its edge', () => {
  const w = 24;
  const h = 12;
  const random = mulberry32(5);
  const frame = { width: w, height: h, r: new Float32Array(w * h), g: new Float32Array(w * h), b: new Float32Array(w * h) };
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const v = (x < 12 ? 0.2 : 0.8) + (random() - 0.5) * 0.1;
      frame.r[y * w + x] = frame.g[y * w + x] = frame.b[y * w + x] = v;
    }
  }
  const out = kuwahara(frame, 3);
  const spread = (plane, x0, x1) => {
    const values = [];
    for (let y = 3; y < h - 3; y++) for (let x = x0; x < x1; x++) values.push(plane[y * w + x]);
    return Math.max(...values) - Math.min(...values);
  };
  assert.ok(spread(out.r, 2, 9) < spread(frame.r, 2, 9));
  assert.ok(out.r[6 * w + 9] < 0.4 && out.r[6 * w + 14] > 0.6, 'the edge stays where it was');
});

test('textures are seeded, zero-mean and unit-spread', () => {
  const a = paperTexture(40, 30, mulberry32(1));
  const b = paperTexture(40, 30, mulberry32(1));
  const c = paperTexture(40, 30, mulberry32(2));
  assert.deepEqual(Array.from(a), Array.from(b));
  assert.notDeepEqual(Array.from(a), Array.from(c));
  const mean = a.reduce((s, v) => s + v, 0) / a.length;
  assert.ok(Math.abs(mean) < 1e-4);
  const s = strokeTexture(60, 40, mulberry32(3), 10);
  assert.deepEqual(Array.from(s), Array.from(strokeTexture(60, 40, mulberry32(3), 10)));
});

test('nine stages, the same input and seed give the same output', () => {
  const src = synthetic();
  for (const id of TECNICHE_ID) {
    const a = paintAll(src, id, 'foto-1');
    const b = paintAll(src, id, 'foto-1');
    assert.equal(a.length, 9);
    for (let s = 0; s < 9; s++) {
      assert.equal(a[s].width, src.width);
      assert.equal(a[s].height, src.height);
      assert.ok(a[s].data instanceof Uint8ClampedArray);
      assert.ok(a[s].data.every((v, i) => (i % 4 === 3 ? v === 255 : true)), 'opaque');
      assert.deepEqual(Array.from(a[s].data), Array.from(b[s].data), `${id} stage ${s + 1}`);
    }
  }
  const x = paintAll(src, 'olio', 'foto-1')[8];
  const y = paintAll(src, 'olio', 'foto-2')[8];
  assert.notDeepEqual(Array.from(x.data), Array.from(y.data), 'another seed, another texture');
});

test('the generator yields at step boundaries and returns the stages', () => {
  const run = paintStages(synthetic(16, 12), 'tempera', 7);
  const steps = [];
  let r = run.next();
  while (!r.done) {
    steps.push(r.value);
    r = run.next();
  }
  assert.ok(steps.length >= 14, steps.join(','));
  assert.equal(steps.at(-1), 'stage-9');
  assert.equal(r.value.length, 9);
});

test('each stage is closer to the photo than the one before; the last is still a painting', () => {
  const src = synthetic(60, 45);
  for (const id of ['acquerello', 'tempera', 'acrilico', 'olio']) {
    const stages = paintAll(src, id, 'foto');
    // The photo in the technique's own colours (acquerello lifts it, acrilico saturates it).
    const reference = toImageData(grade(fromImageData(src), TECNICHE[id].grade));
    // The broad colours: from the second stage on, every stage is nearer than the one before, give or take the varnish and the finish (about a grey level). Since 0.5-T3c the soft base is already near the photo, so the first brush stage may sit a little farther from it (1.5, was 1.2).
    let before = Infinity;
    for (let s = 1; s < 9; s++) {
      const d = blockDiff(stages[s], reference);
      assert.ok(d <= before + 1.5, `${id}: stage ${s + 1} (${d.toFixed(1)}) not farther than stage ${s} (${before.toFixed(1)})`);
      before = d;
    }
    assert.ok(blockDiff(stages[1], reference) < blockDiff(stages[0], reference), `${id}: the colours are nearer than the pencil`);
    // Not the photo: the finished preview keeps its own look.
    const last = meanAbsDiff(stages[8], src);
    assert.ok(last > 4, `${id}: stage 9 is clearly a painting (${last.toFixed(1)})`);
    assert.ok(meanAbsDiff(stages[0], src) > last, `${id}: the sketch is the farthest`);
  }
});

test('the four techniques look different from each other', () => {
  const src = synthetic(60, 45);
  const finals = Object.fromEntries(['acquerello', 'tempera', 'acrilico', 'olio'].map((id) => [id, paintAll(src, id, 'foto')[8]]));
  const ids = Object.keys(finals);
  for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) assert.ok(meanAbsDiff(finals[ids[i]], finals[ids[j]]) > 3, `${ids[i]} vs ${ids[j]}`);
  // Acquerello is the lightest, high key.
  const lum = (img) => luminance(fromImageData(img)).reduce((s, v) => s + v, 0) / (img.width * img.height);
  assert.ok(lum(finals.acquerello) > lum(finals.olio));
});

test('workingSize: at most maxSide on the long side, shape kept', () => {
  assert.deepEqual(workingSize(4000, 3000), { width: 1024, height: 768 });
  assert.deepEqual(workingSize(3000, 4000), { width: 768, height: 1024 });
  assert.deepEqual(workingSize(500, 400), { width: 500, height: 400 });
  assert.deepEqual(workingSize(2000, 2000, 512), { width: 512, height: 512 });
});

// --- 0.5-T3c (D125): smooth stages 2-4 --------------------------------------

const allLayers = (src, id, options) => {
  const run = buildLayers(fromImageData(src), id, 'rampa', options);
  for (;;) {
    const step = run.next();
    if (step.done) return step.value;
  }
};

// A smooth diagonal ramp of grey, 0.15 at one corner to 0.85 at the other.
function rampPhoto(width, height) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const v = Math.round(255 * (0.15 + 0.7 * (x / (width - 1) + y / (height - 1)) / 2));
      const i = (y * width + x) * 4;
      data[i] = data[i + 1] = data[i + 2] = v;
      data[i + 3] = 255;
    }
  }
  return { width, height, data };
}

// The largest luminance difference between two neighbouring pixels.
function steepestStep(frame) {
  const lum = luminance(frame);
  const { width: w, height: h } = frame;
  let max = 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (x + 1 < w) max = Math.max(max, Math.abs(lum[y * w + x + 1] - lum[y * w + x]));
      if (y + 1 < h) max = Math.max(max, Math.abs(lum[(y + 1) * w + x] - lum[y * w + x]));
    }
  }
  return max;
}

// Why 0.035: the ramp itself steps 0.002 a pixel (0.7 over 672 px of diagonal).
// The T3 engine's stage 2 had 0.025 (acquerello) to 0.066 (tempera): its
// posterized, 2 px-blurred base is a hard contour of that height. The smooth
// passes stay under 0.027 even where the dabs of the tonal mask lie over the
// widest gap between the base and the brushwork (acquerello's washed-out base).
// The grain is switched off (`grain: 0`: texture, impasto, outline, bleed) and
// the pencil ink zeroed: they are made of pixel-sized steps by design.
export const RAMP_STEP_MAX = 0.035;

export function rampSteps(engine) {
  const src = rampPhoto(384, 288);
  const worst = {};
  for (const id of ['acquerello', 'tempera', 'acrilico', 'olio']) {
    const run = engine.buildLayers(engine.fromImageData(src), id, 'rampa', { grain: 0 });
    let layers;
    for (;;) {
      const step = run.next();
      if (step.done) {
        layers = step.value;
        break;
      }
    }
    layers.ink.fill(0);
    for (const stage of [2, 3, 4]) worst[`${id} ${stage}`] = steepestStep(engine.composeStage(layers, id, stage));
  }
  return worst;
}

test('a smooth ramp stays smooth through stages 2-4 in every technique', () => {
  const worst = rampSteps({ buildLayers, composeStage, fromImageData });
  for (const [key, step] of Object.entries(worst)) assert.ok(step < RAMP_STEP_MAX, `${key}: neighbouring pixels differ by ${step.toFixed(4)}, over ${RAMP_STEP_MAX}`);
});

// A photo of the given brightness: soft blobs and some grain, deterministic.
function blobsPhoto(width, height, low, high, seed) {
  const random = mulberry32(seed);
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const t = 0.5 + 0.3 * Math.sin(x / 9) * Math.cos(y / 7) + 0.25 * (x / width) + 0.1 * (random() - 0.5);
      const v = Math.round(255 * (low + (high - low) * Math.min(1, Math.max(0, t))));
      const i = (y * width + x) * 4;
      data[i] = v;
      data[i + 1] = Math.round(v * 0.9);
      data[i + 2] = Math.round(v * 0.8);
      data[i + 3] = 255;
    }
  }
  return { width, height, data };
}

test('the painted share follows the stage on a bright and on a dark photo: a third, two thirds, all', () => {
  const photos = { chiara: blobsPhoto(96, 72, 0.6, 0.98, 21), scura: blobsPhoto(96, 72, 0.02, 0.3, 22) };
  for (const [name, src] of Object.entries(photos)) {
    for (const id of ['acquerello', 'tempera', 'acrilico', 'olio']) {
      const layers = allLayers(src, id);
      for (const [stage, share] of [[3, 1 / 3], [4, 2 / 3], [5, 1]]) {
        const mask = tonalMask(layers.rank, layers.dab, stageParams(id, stage).tonal);
        const painted = mask.reduce((n, v) => n + (v >= 0.5 ? 1 : 0), 0) / mask.length;
        assert.ok(Math.abs(painted - share) <= 0.08, `${name} ${id} stage ${stage}: painted ${painted.toFixed(3)}, want ${share.toFixed(3)} ± 0.08`);
      }
    }
  }
});
