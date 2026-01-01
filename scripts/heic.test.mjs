import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import sharp from 'sharp';
import { decodeHeic } from './heic.mjs';

// Fixtures: 320 x 240 images made for this repository (no third-party picture,
// no licence attached) with pillow-heif 1.8.1: red, green, blue and yellow
// quarters, HEVC, quality 40. `4-colori-ruotata.heic` is the same file with an
// `irot` box (90 degrees anti-clockwise) added by hand, the way an iPhone stores
// a portrait photo.
const fixture = (name) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url));

/** Colour of the pixel at (x, y) of a raw RGBA picture. */
const at = ({ data, raw }, x, y) => Array.from(data.subarray((y * raw.width + x) * 4, (y * raw.width + x) * 4 + 3));

function near(actual, expected, label) {
  for (let i = 0; i < 3; i += 1) assert.ok(Math.abs(actual[i] - expected[i]) < 20, `${label}: ${actual} is not near ${expected}`);
}

const RED = [220, 30, 30];
const GREEN = [30, 200, 30];
const BLUE = [30, 30, 220];
const YELLOW = [230, 220, 30];

test('decodeHeic returns raw RGBA of the picture', async () => {
  const image = await decodeHeic(fixture('4-colori.heic'));
  assert.deepEqual(image.raw, { width: 320, height: 240, channels: 4 });
  assert.equal(image.data.length, 320 * 240 * 4);
  near(at(image, 5, 5), RED, 'top left');
  near(at(image, 315, 5), GREEN, 'top right');
  near(at(image, 5, 235), BLUE, 'bottom left');
  near(at(image, 315, 235), YELLOW, 'bottom right');
});

test('decodeHeic applies the rotation stored in the file', async () => {
  const image = await decodeHeic(fixture('4-colori-ruotata.heic'));
  assert.deepEqual(image.raw, { width: 240, height: 320, channels: 4 });
  near(at(image, 5, 5), GREEN, 'top left');
  near(at(image, 235, 5), YELLOW, 'top right');
  near(at(image, 5, 315), RED, 'bottom left');
  near(at(image, 235, 315), BLUE, 'bottom right');
});

test('the decoded picture goes into sharp, and no metadata survives', async () => {
  const { data, raw } = await decodeHeic(fixture('4-colori-ruotata.heic'));
  const jpg = await sharp(data, { raw }).jpeg({ quality: 92 }).toBuffer();
  const meta = await sharp(jpg).metadata();
  assert.equal(meta.format, 'jpeg');
  assert.deepEqual([meta.width, meta.height], [240, 320]);
  assert.equal(meta.exif, undefined);
  assert.equal(meta.icc, undefined);
});

test('decodeHeic rejects a corrupt or empty file', async () => {
  const good = fixture('4-colori.heic');
  await assert.rejects(decodeHeic(good.subarray(0, 60)));
  await assert.rejects(decodeHeic(Buffer.from('questo non è un file HEIC')));
  await assert.rejects(decodeHeic(Buffer.alloc(0)));
});
