// The painting engine's Web Worker (0.5-T2, D115): a module worker, started
// by dipinto-client.mjs as
//   new Worker(new URL('./dipinto-worker.mjs', import.meta.url), { type: 'module' }).
//
// It receives { id, bitmap, tecnica, seed, lato }: an ImageBitmap already cropped to
// the part of the canvas the photo covers and no larger than 1024 px on its long
// side; `lato` (optional) is the short side of the whole canvas, when the part is
// smaller than it (0.5.5-T2, D162). It posts
// back { id, type: 'stage', index, bitmap } for each of the nine stages as it
// is made (transferred, nothing copied) and { id, type: 'done' } at the end,
// or { id, type: 'error', message }. The photo stays in this browser: a
// worker can only answer the page that started it.
import { paintStages } from './dipinto-tecniche.mjs';

self.onmessage = async (event) => {
  const { id, bitmap, tecnica, seed, lato } = event.data;
  try {
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(bitmap, 0, 0);
    const src = ctx.getImageData(0, 0, bitmap.width, bitmap.height);
    bitmap.close();

    const pending = [];
    const run = paintStages(
      src,
      tecnica,
      seed,
      (index, picture) => {
        const image = new ImageData(picture.data, picture.width, picture.height);
        pending.push(createImageBitmap(image).then((out) => ({ index, out })));
      },
      { lato },
    );
    while (!run.next().done);
    for (const made of pending) {
      const { index, out } = await made;
      self.postMessage({ id, type: 'stage', index, bitmap: out }, [out]);
    }
    self.postMessage({ id, type: 'done' });
  } catch (error) {
    self.postMessage({ id, type: 'error', message: String(error?.message ?? error) });
  }
};
