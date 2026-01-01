// The turn from the hall into the corridor (0.3-T6, D39; 0.3-T8, D52): pure
// camera geometry, no DOM. The hall's flat frame is treated as an image plane
// standing at the focal distance f in front of its camera; a camera pose (yaw
// plus a move along a direction) maps every point of the plane to the screen.
// For a pure yaw this is exactly the image a rotating camera would see (a
// rotation homography), so the turn needs no extra pixels; the move adds the
// step forward. The hall layer's four corners go to a CSS matrix3d
// (homography.mjs), so the browser draws exactly this projection. The
// corridor never moves: in the turn's last zoom-in segment its resting view
// crossfades in over the hall (D52).
//
// Screen coordinates are CSS px, x right, y down. Camera space: x right,
// y down, z forward. A positive yaw turns the camera to the left.

import { EASINGS } from './corridoio-geometry.mjs';

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

/** Errors in the `turn` block of corridoio-scena.json; [] when valid. */
export function validateTurn(turn) {
  const errors = [];
  if (!turn || typeof turn !== 'object') return ['turn missing'];
  const e = (m) => errors.push(`turn.${m}`);
  if (!isNum(turn.durationMs) || turn.durationMs <= 0) e('durationMs must be positive');
  if (!EASINGS[turn.easing]) e(`easing must be one of ${Object.keys(EASINGS).join(', ')}`);
  if (!isNum(turn.reducedMotionFadeMs) || turn.reducedMotionFadeMs < 0) e('reducedMotionFadeMs must be ≥ 0');
  const x = turn.crossfade ?? {};
  if (!isNum(x.startMs) || x.startMs < 0) e('crossfade.startMs must be ≥ 0');
  if (!isNum(x.durationMs) || x.durationMs <= 0) e('crossfade.durationMs must be positive');
  if (isNum(x.startMs) && isNum(x.durationMs) && isNum(turn.durationMs) && x.startMs + x.durationMs > turn.durationMs) {
    e('crossfade must end by durationMs');
  }
  const h = turn.hall ?? {};
  if (!isNum(h.fovDeg) || h.fovDeg <= 10 || h.fovDeg >= 150) e('hall.fovDeg out of range');
  for (const k of ['towardDoorway', 'dolly']) if (!isNum(h[k]) || h[k] < 0) e(`hall.${k} must be ≥ 0`);
  if (isNum(h.dolly) && h.dolly >= 1) e('hall.dolly must be < 1 (the doorway plane)');
  for (const k of ['yaw', 'move', 'labels']) {
    if (!Array.isArray(h[k]) || h[k].length !== 2 || !h[k].every(isNum) || !(h[k][0] >= 0 && h[k][0] < h[k][1] && h[k][1] <= 1)) {
      e(`hall.${k} must be [start, end] with 0 ≤ start < end ≤ 1`);
    }
  }
  return errors;
}

/** 0 before `range[0]`, 1 after `range[1]`, eased in between. */
export function phase(p, range, ease = EASINGS.easeInOutSine) {
  const [a, b] = range;
  if (p <= a) return 0;
  if (p >= b) return 1;
  return ease((p - a) / (b - a));
}

/**
 * Projects a point of a flat frame (screen px at the resting pose) for a
 * camera with intrinsics {cx, cy, f} turned by `yaw` (radians, + = left),
 * then magnified by `zoom` about `centre` (screen px). The turn is a pure
 * rotation, so the result is exactly what a turning camera sees; the zoom is
 * the step forward (a dolly straight at a flat frame is a magnification).
 * Returns screen [x, y], or null when the point is behind the camera.
 */
export function projectPoint({ cx, cy, f }, [x, y], { yaw = 0, zoom = 1, centre = [cx, cy] } = {}) {
  const vx = x - cx;
  const vz = f;
  const X = vx * Math.cos(yaw) + vz * Math.sin(yaw);
  const Z = -vx * Math.sin(yaw) + vz * Math.cos(yaw);
  if (Z <= f * 1e-3) return null;
  const sx = cx + (f * X) / Z;
  const sy = cy + (f * (y - cy)) / Z;
  return [centre[0] + (sx - centre[0]) * zoom, centre[1] + (sy - centre[1]) * zoom];
}

/** Projects a rectangle's four corners (tl, tr, br, bl); null if any fails. */
export function projectRect(intrinsics, { left, top, width, height }, pose) {
  const corners = [
    [left, top],
    [left + width, top],
    [left + width, top + height],
    [left, top + height],
  ].map((p) => projectPoint(intrinsics, p, pose));
  return corners.some((c) => c === null) ? null : corners;
}

/** Focal length (px) of a frame shown `imageWidth` px wide with a horizontal field of view. */
export function focalPx(imageWidth, fovDeg) {
  return imageWidth / 2 / Math.tan((fovDeg * Math.PI) / 360);
}

/**
 * The hall camera at eased progress `p` (0–1): it turns towards the doorway,
 * then steps into it. Returns its intrinsics, its pose and the hotspot
 * labels' opacity.
 *
 * `scene`: { viewport: the overlay {left: 0, top: 0, width, height},
 * hallImage: {left, top, width, height}, doorway: [[x%, y%]…] }, all in the
 * turn overlay's CSS px.
 */
export function turnFrame(p, turn, scene) {
  const h = turn.hall;
  const img = scene.hallImage;
  const hallIntrinsics = { cx: img.left + img.width / 2, cy: img.top + img.height / 2, f: focalPx(img.width, h.fovDeg) };
  const door = scene.doorway.map(([x, y]) => [img.left + (x / 100) * img.width, img.top + (y / 100) * img.height]);
  const centroid = door.reduce((a, q) => [a[0] + q[0] / door.length, a[1] + q[1] / door.length], [0, 0]);
  // Turn towards the doorway's centre…
  const doorYaw = Math.atan2(-(centroid[0] - hallIntrinsics.cx), hallIntrinsics.f) * h.towardDoorway;
  const yaw = doorYaw * phase(p, h.yaw);
  // …and step into it: magnify about where the doorway's centre is now. The
  // turn alone would uncover the screen beyond the frame's edge, so the zoom
  // is never less than what keeps the screen covered by the hall.
  const centre = projectPoint(hallIntrinsics, centroid, { yaw });
  // The hall layer is the whole hall page (hint bar and letterbox included),
  // which fills the overlay: that is what must keep covering the screen.
  const turned = projectRect(hallIntrinsics, scene.viewport, { yaw });
  const cover = turned ? coverZoom(turned, centre, scene.viewport) : 1;
  const hallPose = { yaw, zoom: Math.max(1 / (1 - h.dolly * phase(p, h.move)), cover), centre };

  return {
    hall: {
      intrinsics: hallIntrinsics,
      pose: hallPose,
      labels: 1 - phase(p, h.labels, EASINGS.linear),
    },
  };
}

/**
 * How far the crossfade into the corridor is `elapsedMs` into the turn
 * (D52): 0 until `crossfade.startMs`, then linear to 1 over
 * `crossfade.durationMs`. With the opaque hall at opacity 1 − a over the
 * corridor at rest, the screen is (1 − a) · hall + a · corridor, with nothing
 * behind showing through.
 */
export function crossfadeOpacity(elapsedMs, turn) {
  const { startMs, durationMs } = turn.crossfade;
  return Math.min(1, Math.max(0, (elapsedMs - startMs) / durationMs));
}

/**
 * The smallest magnification about `centre` that makes convex `quad` cover
 * `rect` ({left, top, width, height}); 1 when it already does.
 */
export function coverZoom(quad, centre, { left, top, width, height }) {
  let zoom = 1;
  const corners = [
    [left, top],
    [left + width, top],
    [left + width, top + height],
    [left, top + height],
  ];
  for (const v of corners) {
    const d = [v[0] - centre[0], v[1] - centre[1]];
    const len = Math.hypot(d[0], d[1]);
    if (len < 1e-9) continue;
    // Distance from the centre to the quad's edge along the ray towards v.
    let reach = Infinity;
    for (let i = 0; i < quad.length; i++) {
      const a = quad[i];
      const b = quad[(i + 1) % quad.length];
      const e = [b[0] - a[0], b[1] - a[1]];
      const den = d[0] * e[1] - d[1] * e[0];
      if (Math.abs(den) < 1e-12) continue;
      const w = [a[0] - centre[0], a[1] - centre[1]];
      const t = (w[0] * e[1] - w[1] * e[0]) / den; // along the ray (units of d)
      const u = (w[0] * d[1] - w[1] * d[0]) / den; // along the edge
      if (t > 0 && u >= -1e-9 && u <= 1 + 1e-9) reach = Math.min(reach, t);
    }
    if (reach < 1) zoom = Math.max(zoom, 1 / reach);
  }
  return zoom;
}

/** True when point q is inside convex quad (screen coords, either winding). */
export function insideConvex(quad, [x, y]) {
  let sign = 0;
  for (let i = 0; i < quad.length; i++) {
    const [ax, ay] = quad[i];
    const [bx, by] = quad[(i + 1) % quad.length];
    const cross = (bx - ax) * (y - ay) - (by - ay) * (x - ax);
    if (Math.abs(cross) < 1e-9) continue;
    const s = Math.sign(cross);
    if (sign === 0) sign = s;
    else if (s !== sign) return false;
  }
  return true;
}
