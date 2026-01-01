// The painting engine in the browser (0.5-T2, D115): reads the visitor's
// photo, hands it to the Web Worker (or, where workers or OffscreenCanvas are
// missing, paints on the main thread in chunks), and shows the stages on the
// canvas line by line (linee.mjs, D224). Nothing here sends the
// photo anywhere: no fetch, beacon or form; it lives in this page until it is
// closed (storing it for "Esci" is 0.5-T5, sending it with the request 0.5-T4).
import { creaDisegno } from './linee.mjs';
import { hashSeed } from './strokes.mjs';
import { paintStages } from './dipinto-tecniche.mjs';
import { COLORE_TELA, misureDipinto, predefinita } from './inquadratura.mjs';
import { FotoError } from './commissione-foto.mjs';

export { FotoError };
export const MAX_SIDE = 1024;
const THUMB_SIDE = 480;

/**
 * Decodes the photo the visitor chose, which is already the prepared JPEG of `apriFoto` (commissione-foto.mjs):
 * the upright picture, no orientation left to apply. Throws FotoError('illeggibile').
 * @param {Blob} file
 */
export async function leggiFoto(file) {
  try {
    return await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    throw new FotoError('illeggibile');
  }
}

/** A seed that stays the same for the same photo file, whatever technique it is painted in. */
export function seedDellaFoto(file) {
  return hashSeed(`${file.name}|${file.size}|${file.lastModified}`);
}

/**
 * The part of the photo the visitor framed (D144; the centre crop by default) that lies on the canvas
 * (D162), at the pixel size it has on a canvas of at most `maxSide` px (MAX_SIDE by default) on its long
 * side, and no more than the photo itself has. When the whole photo is smaller than the canvas this is the
 * photo alone, without the bare canvas around it: `componiSuTela` puts it back on the canvas.
 * @param {{ cx: number, cy: number, scala: number }} [inquadratura] see inquadratura.mjs
 * @returns {Promise<ImageBitmap>}
 */
export async function ritagliaPerTela(bitmap, aspect, maxSide = MAX_SIDE, inquadratura = predefinita()) {
  const { parteW, parteH, parte } = misureDipinto(bitmap.width, bitmap.height, aspect, inquadratura, maxSide);
  const canvas = document.createElement('canvas');
  canvas.width = parteW;
  canvas.height = parteH;
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  // The source rectangle is always inside the photo (a rectangle beyond it draws nothing in Safari).
  ctx.drawImage(bitmap, parte.src.x, parte.src.y, parte.src.w, parte.src.h, 0, 0, parteW, parteH);
  return createImageBitmap(canvas);
}

/**
 * Puts a painted part back on the whole canvas, which is bare ground around it (D162). A part that covers
 * the canvas is returned as it is. Otherwise the result is a canvas (a drawable like a bitmap, with nothing to close).
 * @param {CanvasImageSource & { width: number }} immagine what the painter made of the part
 * @param {ReturnType<typeof misureDipinto>} misure
 */
export function componiSuTela(immagine, misure, ground = COLORE_TELA) {
  if (misure.parte.copre) return immagine;
  const canvas = document.createElement('canvas');
  canvas.width = misure.telaW;
  canvas.height = misure.telaH;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = ground;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  const { dest } = misure.parte;
  ctx.drawImage(immagine, Math.round(dest.x * canvas.width), Math.round(dest.y * canvas.height), misure.parteW, misure.parteH);
  return canvas;
}

/** A small print of the photo (an object URL, local to this page) for the pegged picture. */
export async function miniaturaFoto(bitmap) {
  const k = Math.min(1, THUMB_SIDE / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(bitmap.width * k));
  canvas.height = Math.max(1, Math.round(bitmap.height * k));
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.88));
  if (!blob) throw new FotoError('illeggibile');
  return { url: URL.createObjectURL(blob), width: canvas.width, height: canvas.height };
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

/** The painter: runs the engine for a cropped bitmap, in the worker or, failing that, in chunks on this thread. */
export function createPittore() {
  let worker = null;
  let workerBroken = false;
  let nextId = 1;
  const waiting = new Map();

  function startWorker() {
    if (worker || workerBroken) return worker;
    if (typeof Worker === 'undefined' || typeof OffscreenCanvas === 'undefined') {
      workerBroken = true;
      return null;
    }
    try {
      // The literal `new Worker(new URL(...))` form is what the bundler recognises.
      worker = new Worker(new URL('./dipinto-worker.mjs', import.meta.url), { type: 'module' });
    } catch {
      workerBroken = true;
      return null;
    }
    worker.onmessage = (event) => {
      const job = waiting.get(event.data.id);
      if (!job) {
        event.data.bitmap?.close();
        return;
      }
      if (event.data.type === 'stage') {
        job.stages[event.data.index] = event.data.bitmap;
        job.onStage?.(event.data.index, event.data.bitmap);
      }
      else if (event.data.type === 'done') {
        waiting.delete(event.data.id);
        job.resolve(job.stages);
      } else if (event.data.type === 'error') {
        waiting.delete(event.data.id);
        job.reject(new Error(event.data.message));
      }
    };
    worker.onerror = () => {
      // A worker that cannot start (a blocked module worker): paint here from now on.
      workerBroken = true;
      worker = null;
      for (const job of waiting.values()) job.reject(new Error('worker'));
      waiting.clear();
    };
    return worker;
  }

  async function onMainThread(bitmap, tecnica, seed, onStage, lato) {
    const canvas = document.createElement('canvas');
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(bitmap, 0, 0);
    const src = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const pictures = [];
    const run = paintStages(src, tecnica, seed, (index, picture) => pictures.push([index, picture]), { lato });
    // One filter at a time, the page free to breathe between them.
    for (;;) {
      await tick();
      if (run.next().done) break;
    }
    const stages = [];
    for (const [index, picture] of pictures) {
      const out = document.createElement('canvas');
      out.width = picture.width;
      out.height = picture.height;
      out.getContext('2d').putImageData(new ImageData(picture.data, picture.width, picture.height), 0, 0);
      stages[index] = await createImageBitmap(out);
      onStage?.(index, stages[index]);
      await tick();
    }
    return stages;
  }

  return {
    /**
     * Paints the photo in `tecnica`. `crop` makes the bitmap, already cropped
     * to the canvas's shape (it is consumed, so it is asked for again if the
     * worker turns out not to start). Resolves to the nine stage bitmaps.
     * `onStage(index, bitmap)` is called as each stage is ready (the bitmaps
     * are the ones the result holds: whoever closes them closes them once).
     * `lato`: the short side of the whole canvas when the bitmap is only the part of it the photo
     * covers (D162), so the brushes are as big as on the whole canvas.
     * @param {() => Promise<ImageBitmap>} crop
     * @param {(index: number, bitmap: ImageBitmap) => void} [onStage]
     * @param {number} [lato]
     * @returns {Promise<ImageBitmap[]>}
     */
    async dipingi(crop, tecnica, seed, onStage, lato) {
      const w = startWorker();
      if (w) {
        const id = nextId++;
        const bitmap = await crop();
        try {
          return await new Promise((resolve, reject) => {
            waiting.set(id, { stages: [], resolve, reject, onStage });
            w.postMessage({ id, bitmap, tecnica, seed, lato }, [bitmap]);
          });
        } catch (error) {
          if (!workerBroken) throw error;
          // The worker never started (a blocked module worker): paint here.
        }
      }
      return onMainThread(await crop(), tecnica, seed, onStage, lato);
    },
    get inWorker() {
      return Boolean(worker);
    },
  };
}

const ease = (t) => 0.5 - Math.cos(Math.PI * t) / 2;

/**
 * The picture on the canvas: shows a stage at once, or brings it in over the
 * current one line by line (`mode: 'tratto'` for a drawing, `'pittura'` for a
 * painting), or as a crossfade (`'dissolvenza'`). A new change finishes the one running.
 * @param {HTMLCanvasElement} canvas
 * @param {{ ground: string }} options `ground`: the CSS colour of the primed canvas
 */
export function createLavagna(canvas, { ground = COLORE_TELA } = {}) {
  const ctx = canvas.getContext('2d');
  let filled = false; // a picture (not the bare ground) is on the canvas at rest
  let running = null; // { finish() }

  function paintBase(image) {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = ground;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    if (image) ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
  }

  function fit(image) {
    if (image && (canvas.width !== image.width || canvas.height !== image.height)) {
      canvas.width = image.width;
      canvas.height = image.height;
    }
  }

  // What is on the canvas now, as a picture of its own: the stage bitmaps behind
  // it can be closed without the canvas needing them again.
  function snapshot() {
    if (!filled) return null;
    const copy = document.createElement('canvas');
    copy.width = canvas.width;
    copy.height = canvas.height;
    copy.getContext('2d').drawImage(canvas, 0, 0);
    return copy;
  }

  function settle() {
    if (running) running.finish();
  }

  return {
    /** Whether a stage is on the canvas (rather than the bare ground). */
    get filled() {
      return filled;
    },
    /** Ends a reveal at once, with the new picture whole. Call it before closing the bitmaps a reveal draws. */
    settle,
    /** Shows `image` (or the bare ground for null) at once. */
    show(image) {
      settle();
      fit(image);
      paintBase(image);
      filled = Boolean(image);
    },
    /**
     * Brings `image` in over what is there.
     * @param {ImageBitmap} image
     * @param {{ mode: 'tratto' | 'pittura' | 'dissolvenza', ms: number, seed?: number }} options
     * @returns {Promise<void>} resolves when the new picture is whole
     */
    reveal(image, { mode, ms, seed = 1 }) {
      settle();
      const before = snapshot();
      fit(image);
      filled = true;
      if (ms <= 0) {
        paintBase(image);
        return Promise.resolve();
      }
      const { width, height } = canvas;
      paintBase(before);
      const disegna = mode === 'dissolvenza' ? null : creaDisegno(ctx, image, { modo: mode, seme: seed });
      return new Promise((resolve) => {
        const start = performance.now();
        let frame = 0;
        const done = () => {
          cancelAnimationFrame(frame);
          running = null;
          paintBase(image);
          resolve();
        };
        running = { finish: done };
        const step = (now) => {
          const p = Math.min(1, (now - start) / ms);
          if (disegna) disegna(ease(p));
          else {
            paintBase(before);
            ctx.globalAlpha = ease(p);
            ctx.drawImage(image, 0, 0, width, height);
            ctx.globalAlpha = 1;
          }
          if (p >= 1) done();
          else frame = requestAnimationFrame(step);
        };
        frame = requestAnimationFrame(step);
      });
    },
    ground,
  };
}
