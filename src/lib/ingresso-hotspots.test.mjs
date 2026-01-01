import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  portaDelGesto,
  validateUscite,
  polygonBoundingBox,
  toRelativeClipPoints,
  polygonCentroid,
  clipPathFromPoints,
  usciteExtentX,
  usciteExtentY,
  computePortraitFrame,
} from './ingresso-hotspots.mjs';

const usciteData = JSON.parse(
  fs.readFileSync(path.join(import.meta.dirname, '..', 'data', 'ingresso-uscite.json'), 'utf-8'),
);

test('the real hall config is valid', () => {
  assert.deepEqual(validateUscite(usciteData), []);
});

test('the real hall config keeps left, end-of-hall, right as the tab order', () => {
  assert.deepEqual(
    usciteData.map((u) => u.route),
    ['/i-miei-quadri', '/dimmi-il-tuo-quadro', '/in-vendita'],
  );
});

test('rejects anything other than exactly 3 exits', () => {
  const errors = validateUscite([usciteData[0], usciteData[1]]);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /exactly 3 exits/);
});

test('rejects a route outside the known set', () => {
  const broken = [usciteData[0], usciteData[1], { ...usciteData[2], route: '/non-esiste' }];
  const errors = validateUscite(broken);
  assert.ok(errors.some((e) => e.includes('unknown route')));
});

test('rejects a duplicate id', () => {
  const broken = [usciteData[0], usciteData[1], { ...usciteData[2], id: usciteData[0].id }];
  const errors = validateUscite(broken);
  assert.ok(errors.some((e) => e.includes('duplicate exit id')));
});

test('rejects a point outside the 0-100 range', () => {
  const broken = [
    usciteData[0],
    usciteData[1],
    { ...usciteData[2], frames: { orizzontale: [[8, 17], [20, 17], [23, 101]] } },
  ];
  const errors = validateUscite(broken);
  assert.ok(errors.some((e) => e.includes('outside 0-100')));
});

test('rejects fewer than 3 points in a frame variant', () => {
  const broken = [usciteData[0], usciteData[1], { ...usciteData[2], frames: { orizzontale: [[8, 17], [20, 17]] } }];
  const errors = validateUscite(broken);
  assert.ok(errors.some((e) => e.includes('needs at least 3 points')));
});

test('rejects a missing copyKey', () => {
  const broken = [usciteData[0], usciteData[1], { ...usciteData[2], copyKey: undefined }];
  const errors = validateUscite(broken);
  assert.ok(errors.some((e) => e.includes('missing a copyKey')));
});

test('polygonBoundingBox wraps a simple rectangle', () => {
  assert.deepEqual(polygonBoundingBox([[10, 20], [30, 20], [30, 50], [10, 50]]), {
    left: 10,
    top: 20,
    width: 20,
    height: 30,
  });
});

test('toRelativeClipPoints maps the box corners to 0/100', () => {
  const relative = toRelativeClipPoints([[10, 20], [30, 20], [30, 50], [10, 50]]);
  assert.deepEqual(relative, [[0, 0], [100, 0], [100, 100], [0, 100]]);
});

test('polygonCentroid averages the vertices', () => {
  const [cx, cy] = polygonCentroid([[0, 0], [10, 0], [10, 10], [0, 10]]);
  assert.equal(cx, 5);
  assert.equal(cy, 5);
});

test('clipPathFromPoints renders a CSS polygon() value', () => {
  assert.equal(clipPathFromPoints([[0, 0], [100, 0], [100, 100]]), 'polygon(0% 0%, 100% 0%, 100% 100%)');
});

test('every exit in the real config has an orizzontale frame with at least 3 points', () => {
  for (const uscita of usciteData) {
    assert.ok(Array.isArray(uscita.frames.orizzontale));
    assert.ok(uscita.frames.orizzontale.length >= 3);
  }
});

test('every exit in the real config has a verticale frame with at least 3 points', () => {
  for (const uscita of usciteData) {
    assert.ok(Array.isArray(uscita.frames.verticale), `${uscita.id} is missing a verticale frame`);
    assert.ok(uscita.frames.verticale.length >= 3);
  }
});

test('usciteExtentX finds the leftmost and rightmost x across all exits for a variant', () => {
  const sample = [
    { frames: { v: [[10, 0], [20, 0]] } },
    { frames: { v: [[45, 0], [55, 0]] } },
    { frames: { v: [[80, 0], [93, 0]] } },
  ];
  assert.deepEqual(usciteExtentX(sample, 'v'), { minX: 10, maxX: 93 });
});

test('usciteExtentX matches the real portrait config (locks the safe-crop margins)', () => {
  const { minX, maxX } = usciteExtentX(usciteData, 'verticale');
  assert.equal(minX, 8);
  assert.equal(maxX, 93);
});

test('usciteExtentY finds the topmost y across all exits for a variant', () => {
  const sample = [
    { frames: { v: [[0, 38], [0, 66]] } },
    { frames: { v: [[0, 41], [0, 61]] } },
    { frames: { v: [[0, 36], [0, 66]] } },
  ];
  assert.deepEqual(usciteExtentY(sample, 'v'), { minY: 36 });
});

test('usciteExtentY matches the real portrait config', () => {
  assert.equal(usciteExtentY(usciteData, 'verticale').minY, 36);
});

const REAL_PORTRAIT = { naturalWidth: 3072, naturalHeight: 5504, minX: 8, maxX: 93, minY: 36 };

test('computePortraitFrame: a short/wide frame (tablet) uses plain cover when there is enough headroom', () => {
  const result = computePortraitFrame({ frameWidth: 768, frameHeight: 1024, ...REAL_PORTRAIT });
  const coverScale = Math.max(768 / 3072, 1024 / 5504);
  assert.ok(Math.abs(result.scale - coverScale) < 1e-9);
  assert.equal(result.gapTop, 0);
  assert.equal(result.left, (768 - result.width) / 2);
});

test('computePortraitFrame: a shorter tablet-like frame clamps the crop instead of eating into the doorways', () => {
  // Regression: at the BaseLayout's actual available height (header + hint
  // + footer taken out of a 1024px viewport, ~829px here), a plain
  // bottom-anchored cover crop reached past the topmost doorway's own edge
  // (y=36%) — found visually, the left doorway's top corner and its label
  // were clipped off by the frame's overflow:hidden.
  const frameWidth = 768;
  const frameHeight = 829.39;
  const result = computePortraitFrame({ frameWidth, frameHeight, ...REAL_PORTRAIT });
  // The crop must stop at minY - labelMarginPercent (36 - 8 = 28%) of the
  // scaled image, never past it.
  const visibleTopPercent = (-result.top / result.height) * 100;
  assert.ok(visibleTopPercent <= 28 + 1e-6, `cropped to ${visibleTopPercent}%, past the 28% safe line`);
  // Width still fully covers the frame (no horizontal gap).
  assert.ok(result.width >= frameWidth - 1e-6);
  // The image is allowed to run past the frame's bottom edge instead
  // (clipped there, harmless) rather than crop the doorways.
  assert.ok(result.top + result.height > frameHeight);
});

test('computePortraitFrame: a narrow/tall phone caps the horizontal crop and leaves a bottom-anchored gap', () => {
  const result = computePortraitFrame({ frameWidth: 360, frameHeight: 800, ...REAL_PORTRAIT });
  // Width must still fully cover the frame (no horizontal gap)...
  assert.ok(result.width >= 360 - 1e-6);
  // ...while cropping no more than the 7% safe margin per side.
  const cropFraction = (result.width - 360) / result.width / 2;
  assert.ok(cropFraction <= 0.07 + 1e-6, `cropped ${cropFraction} per side, more than the 7% margin`);
  // Shorter than the frame: a gap exists and stays under the 12% cap.
  assert.ok(result.gapTop > 0);
  assert.ok(result.gapTopFraction < 0.12, `gap is ${result.gapTopFraction}, over the 12% cap`);
  assert.equal(result.top, result.gapTop);
});

test('computePortraitFrame keeps the required phone sizes under the 12% gap cap', () => {
  for (const [frameWidth, frameHeight] of [[360, 800], [390, 844], [412, 915]]) {
    const result = computePortraitFrame({ frameWidth, frameHeight, ...REAL_PORTRAIT });
    assert.ok(!result.gapExceedsMax, `${frameWidth}x${frameHeight} exceeded the gap cap`);
  }
});

test('computePortraitFrame: with ample height (no crop or gap needed), it is bottom-anchored exactly', () => {
  const result = computePortraitFrame({ frameWidth: 360, frameHeight: 800, ...REAL_PORTRAIT });
  assert.ok(Math.abs(result.top + result.height - 800) < 1e-9);
});

// 0.9.2-T1 (D421): what lights up.
test('each opening overlaps its link', () => {
  for (const u of usciteData) {
    for (const o of ['orizzontale', 'verticale']) {
      const link = polygonBoundingBox(u.frames[o]);
      const luce = polygonBoundingBox(u.apertura[o]);
      assert.ok(luce.left < link.left + link.width && luce.left + luce.width > link.left, `${u.id} ${o}`);
    }
  }
});

test('validateUscite refuses a broken opening', () => {
  const rotta = structuredClone(usciteData);
  rotta[0].apertura.verticale.pop();
  rotta[1].apertura.orizzontale[0] = [50, 120];
  assert.equal(validateUscite(rotta).length, 2);
});

// 0.9.2-T6 (D454): a finger moving towards a door.
test('portaDelGesto finds the door a swipe points at', () => {
  const porte = [{ id: 'quadri', x: 50, y: 380 }, { id: 'dimmi', x: 195, y: 350 }, { id: 'vendita', x: 340, y: 380 }];
  const su = (x0, y0, x1, y1) => portaDelGesto({ x: x0, y: y0 }, { x: x1, y: y1 }, porte);
  assert.equal(su(195, 600, 195, 500), 'dimmi');
  assert.equal(su(70, 620, 66, 540), 'quadri'); // up from its own tile
  assert.equal(su(320, 620, 324, 540), 'vendita');
  assert.equal(su(195, 560, 120, 510), 'quadri'); // sideways and up from the middle of the floor
  assert.equal(su(195, 560, 270, 510), 'vendita');
  assert.equal(su(195, 500, 195, 600), null); // down: the page's own gesture
  assert.equal(su(195, 600, 195, 570), null); // too short
});
