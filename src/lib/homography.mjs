// Maps a W×H element onto any four-point quad with a CSS matrix3d (0.3-T4):
// the paintings on the corridor wall are flat rectangles seen in
// perspective, which is exactly a projective transform of the rectangle.

/**
 * Homography from the unit square (0,0),(1,0),(1,1),(0,1) to quad
 * [p0, p1, p2, p3] (each [x, y]). Returns { a, b, c, d, e, f, g, h } with
 * x = (a·u + b·v + c) / (g·u + h·v + 1), y = (d·u + e·v + f) / (g·u + h·v + 1).
 */
export function squareToQuad([[x0, y0], [x1, y1], [x2, y2], [x3, y3]]) {
  const dx1 = x1 - x2;
  const dx2 = x3 - x2;
  const dx3 = x0 - x1 + x2 - x3;
  const dy1 = y1 - y2;
  const dy2 = y3 - y2;
  const dy3 = y0 - y1 + y2 - y3;
  let g = 0;
  let h = 0;
  if (Math.abs(dx3) > 1e-12 || Math.abs(dy3) > 1e-12) {
    const den = dx1 * dy2 - dx2 * dy1;
    g = (dx3 * dy2 - dx2 * dy3) / den;
    h = (dx1 * dy3 - dx3 * dy1) / den;
  }
  return {
    a: x1 - x0 + g * x1,
    b: x3 - x0 + h * x3,
    c: x0,
    d: y1 - y0 + g * y1,
    e: y3 - y0 + h * y3,
    f: y0,
    g,
    h,
  };
}

/** Applies a squareToQuad homography to (u, v) in the unit square. */
export function applyHomography(m, u, v) {
  const w = m.g * u + m.h * v + 1;
  return [(m.a * u + m.b * v + m.c) / w, (m.d * u + m.e * v + m.f) / w];
}

/**
 * CSS `matrix3d(...)` that maps an element of `width`×`height` px (with
 * `transform-origin: 0 0`) onto `quad` (px, same order as squareToQuad).
 */
export function quadMatrix3d(width, height, quad) {
  const m = squareToQuad(quad);
  const values = [
    m.a / width, m.d / width, 0, m.g / width,
    m.b / height, m.e / height, 0, m.h / height,
    0, 0, 1, 0,
    m.c, m.f, 0, 1,
  ];
  return `matrix3d(${values.map((v) => (Math.abs(v) < 1e-12 ? 0 : Number(v.toPrecision(10)))).join(',')})`;
}
