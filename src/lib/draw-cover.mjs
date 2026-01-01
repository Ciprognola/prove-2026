// Mirrors CSS `object-fit: cover` + `object-position` so what is drawn on a
// canvas lines up with the `<img>` it sits on top of (0.2-T10, 0.2-T18).

/** Where `object-fit: cover` + `object-position` paint an image of
 * imageWidth x imageHeight inside a boxWidth x boxHeight box, in CSS pixels
 * relative to the box. The image is scaled to cover the box and shifted so the
 * focal point (percentages, like `object-position`) stays visible.
 *
 * Chrome rounds the image's position and size to whole CSS pixels before it
 * paints (measured against the real `<picture>` at 360 px wide and 2x, 1440 px
 * wide at 1x and 2x: the rectangles below reproduce its pixels exactly), so
 * this does the same; an unrounded rectangle would sit up to a pixel off and
 * show as a faint halo on every edge when the canvas hands over to the image. */
export function computeCoverPlacement(imageWidth, imageHeight, boxWidth, boxHeight, focalXPercent = 50, focalYPercent = 50) {
  const scale = Math.max(boxWidth / imageWidth, boxHeight / imageHeight);
  const width = imageWidth * scale;
  const height = imageHeight * scale;
  const snap = (value) => Math.round(value) || 0; // `|| 0` turns -0 into 0
  return {
    x: snap((boxWidth - width) * (focalXPercent / 100)),
    y: snap((boxHeight - height) * (focalYPercent / 100)),
    width: snap(width),
    height: snap(height),
  };
}
