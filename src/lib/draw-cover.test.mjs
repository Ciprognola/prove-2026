import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeCoverPlacement } from './draw-cover.mjs';

const FOCAL = { x: 47, y: 42 };

test('a wide image in a narrow box is cropped on the sides around the focal point', () => {
  const place = computeCoverPlacement(2000, 1000, 400, 400, 0, 50);
  assert.equal(place.height, 400);
  assert.equal(place.width, 800);
  assert.equal(place.x, 0); // focal 0%: the left edge stays visible
  assert.equal(place.y, 0);
  assert.equal(computeCoverPlacement(2000, 1000, 400, 400, 100, 50).x, -400); // right edge stays visible
  assert.equal(computeCoverPlacement(2000, 1000, 400, 400, 50, 50).x, -200); // centred
});

test('an image with the box aspect ratio is not cropped', () => {
  assert.deepEqual(computeCoverPlacement(400, 400, 200, 200), { x: 0, y: 0, width: 200, height: 200 });
});

test('the placement always covers the whole box', () => {
  for (const [iw, ih] of [[768, 429], [1440, 804], [3840, 2143], [2000, 1117]]) {
    for (const [bw, bh] of [[360, 644], [1440, 744], [3440, 1265], [768, 900]]) {
      const p = computeCoverPlacement(iw, ih, bw, bh, FOCAL.x, FOCAL.y);
      assert.ok(p.x <= 0 && p.y <= 0, `${iw}x${ih} in ${bw}x${bh}`);
      assert.ok(p.x + p.width >= bw && p.y + p.height >= bh, `${iw}x${ih} in ${bw}x${bh}: ${JSON.stringify(p)}`);
    }
  }
});

// Rectangles measured in Chromium (Playwright): the placement that reproduces
// the real <picture> pixel for pixel (mean absolute difference 0.0), in CSS px.
test('reproduces the rectangle Chrome paints for the 768 px candidate at 360 px wide and 2x', () => {
  assert.deepEqual(computeCoverPlacement(768, 429, 360, 644, FOCAL.x, FOCAL.y), { x: -373, y: 0, width: 1153, height: 644 });
});

test('reproduces the rectangle Chrome paints for the 1440 px candidate at 1440 px wide and 1x', () => {
  assert.deepEqual(computeCoverPlacement(1440, 804, 1440, 744, FOCAL.x, FOCAL.y), { x: 0, y: -25, width: 1440, height: 804 });
});

test('reproduces the rectangle Chrome paints for the 3840 px candidate at 1440 px wide and 2x', () => {
  // 2x: device pixels are twice these, i.e. (0, -50, 2880, 1608), the rectangle that matched
  assert.deepEqual(computeCoverPlacement(3840, 2143, 1440, 744, FOCAL.x, FOCAL.y), { x: 0, y: -25, width: 1440, height: 804 });
});
