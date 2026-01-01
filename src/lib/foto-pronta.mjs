// A picture ready to be drawn by WebGL or on a canvas (0.9.6-T3, J1). Both read an <img> anew the first time they
// draw it, on the page's own thread, also after `img.decode()`: on a phone that held the walk still for a third of a
// second. A bitmap made from the file is read on another thread and drawn as it is.

/** Resolves with an ImageBitmap, or with the decoded <img> where the browser can't make one. `velata`: it has see-through parts, wanted premultiplied. */
export async function fotoPronta(src, { velata = false } = {}) {
  if (typeof createImageBitmap === 'function') {
    try {
      const r = await fetch(src);
      if (r.ok) return await createImageBitmap(await r.blob(), { premultiplyAlpha: velata ? 'premultiply' : 'none' });
    } catch {
      // The plain way below.
    }
  }
  const img = new Image();
  img.src = src;
  await img.decode();
  return img;
}

/** Lets the page draw a frame between one picture and the next: handing them all to the graphics card at once shows. */
export const respiro = () => new Promise((r) => setTimeout(r, 16));
