// Pure geometry and validation for the hall's three exits (0.2-T11).
// Kept separate from the .astro markup so the config can be unit-tested and
// so a `verticale` frame variant (0.2-T13) only needs a new key in
// src/data/ingresso-uscite.json, no code changes here.

// Every route an exit is allowed to point at. Kept in sync by hand with the
// stub pages the hall can open; the hotspot config is invalid if it names
// anything else.
export const KNOWN_ROUTES = ['/i-miei-quadri', '/in-vendita', '/dimmi-il-tuo-quadro'];

/** Validates the exits config: exactly 3 entries, unique ids, known routes,
 * a copyKey, and for every frame variant at least 3 points each inside the
 * 0-100 percent range. Returns an array of human-readable error strings;
 * empty when the config is valid. */
export function validateUscite(uscite) {
  const errors = [];

  if (!Array.isArray(uscite) || uscite.length !== 3) {
    errors.push(`expected exactly 3 exits, got ${Array.isArray(uscite) ? uscite.length : typeof uscite}`);
    return errors;
  }

  const seenIds = new Set();
  for (const uscita of uscite) {
    const label = typeof uscita?.id === 'string' ? uscita.id : '(no id)';

    if (typeof uscita?.id !== 'string' || uscita.id.length === 0) {
      errors.push('an exit is missing a string id');
    } else if (seenIds.has(uscita.id)) {
      errors.push(`duplicate exit id "${uscita.id}"`);
    } else {
      seenIds.add(uscita.id);
    }

    if (!KNOWN_ROUTES.includes(uscita?.route)) {
      errors.push(`exit "${label}" has an unknown route "${uscita?.route}"`);
    }

    if (typeof uscita?.copyKey !== 'string' || uscita.copyKey.length === 0) {
      errors.push(`exit "${label}" is missing a copyKey`);
    }

    // 0.9.2-T1: the opening that lights up, and where the name tag stands (its lower middle).
    const punto = (p) => Array.isArray(p) && p.length === 2 && p.every((n) => typeof n === 'number' && n >= 0 && n <= 100);
    for (const orientamento of ['orizzontale', 'verticale']) {
      if (uscita?.apertura) {
        const q = uscita.apertura[orientamento];
        if (!Array.isArray(q) || q.length !== 4 || !q.every(punto)) errors.push(`exit "${label}" apertura.${orientamento} needs four points inside 0-100`);
      }
    }

    if (!uscita?.frames || typeof uscita.frames !== 'object' || Array.isArray(uscita.frames)) {
      errors.push(`exit "${label}" is missing a frames map`);
      continue;
    }

    for (const [variant, points] of Object.entries(uscita.frames)) {
      if (!Array.isArray(points) || points.length < 3) {
        errors.push(`exit "${label}" variant "${variant}" needs at least 3 points`);
        continue;
      }
      for (const point of points) {
        if (!Array.isArray(point) || point.length !== 2 || point.some((n) => typeof n !== 'number')) {
          errors.push(`exit "${label}" variant "${variant}" has a malformed point`);
          continue;
        }
        const [x, y] = point;
        if (x < 0 || x > 100 || y < 0 || y > 100) {
          errors.push(`exit "${label}" variant "${variant}" has a point outside 0-100: [${x}, ${y}]`);
        }
      }
    }
  }

  return errors;
}

/** The smallest axis-aligned box (in the same percent units as the polygon)
 * that contains every point. Used to position the hotspot's bounding
 * element; the polygon shape itself is then cut from that box with
 * `toRelativeClipPoints`. */
export function polygonBoundingBox(points) {
  const xs = points.map(([x]) => x);
  const ys = points.map(([, y]) => y);
  const left = Math.min(...xs);
  const top = Math.min(...ys);
  const right = Math.max(...xs);
  const bottom = Math.max(...ys);
  return { left, top, width: right - left, height: bottom - top };
}

/** The polygon's points re-expressed as a percentage of its own bounding
 * box (0-100 on each axis), for a CSS `clip-path: polygon(...)` applied to
 * an element already positioned/sized by `polygonBoundingBox`. */
export function toRelativeClipPoints(points) {
  const { left, top, width, height } = polygonBoundingBox(points);
  return points.map(([x, y]) => [
    width === 0 ? 0 : ((x - left) / width) * 100,
    height === 0 ? 0 : ((y - top) / height) * 100,
  ]);
}

/** The vertex average, used as the zoom's focal point (transform-origin and
 * mist center) when a visitor opens that exit. Good enough for the small
 * convex quadrilaterals the doorways are traced as. */
export function polygonCentroid(points) {
  const sum = points.reduce(([ax, ay], [x, y]) => [ax + x, ay + y], [0, 0]);
  return [sum[0] / points.length, sum[1] / points.length];
}

/** A CSS `clip-path: polygon(...)` value from relative clip points. */
export function clipPathFromPoints(relativePoints) {
  return `polygon(${relativePoints.map(([x, y]) => `${x}% ${y}%`).join(', ')})`;
}

/** The horizontal extent (in percent) that every doorway in `uscite` needs
 * to stay visible for the given frame variant: the leftmost and rightmost
 * x across all three polygons. Used to size the safe crop margin for the
 * portrait "cover" fit (0.2-T13) — cropping must never eat into this
 * range. */
export function usciteExtentX(uscite, variant) {
  let minX = 100;
  let maxX = 0;
  for (const uscita of uscite) {
    const points = uscita.frames[variant];
    if (!points) continue;
    for (const [x] of points) {
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
    }
  }
  return { minX, maxX };
}

/** The topmost y (in percent) across every doorway in `uscite` for the
 * given frame variant — the point the portrait fit must never crop above,
 * with `labelMarginPercent` to spare for the always-visible label that
 * sits on the wall above it (D34). Mirrors `usciteExtentX`. */
export function usciteExtentY(uscite, variant) {
  let minY = 100;
  for (const uscita of uscite) {
    const points = uscita.frames[variant];
    if (!points) continue;
    for (const [, y] of points) {
      if (y < minY) minY = y;
    }
  }
  return { minY };
}

/** How the portrait Ingresso frame fits into the viewport (0.2-T13, D33):
 * a cover-like fit, scaled no further than needed to fully fill the frame,
 * but capped so horizontal cropping never eats into `minX`/`maxX` (the
 * doorways' safe range, from `usciteExtentX`). The fit is bottom-anchored
 * — crop from the top, never the bottom — except that the crop itself is
 * also capped so it never reaches above `minY` (from `usciteExtentY`) minus
 * `labelMarginPercent`, the doorways' own safe range plus headroom for the
 * label that sits above them; on short, wide viewports (portrait tablets)
 * that second cap can leave extra image below the frame's bottom edge,
 * which simply gets clipped there instead — harmless, since nothing
 * important sits that low in the frame. On narrow, tall viewports (phones)
 * neither cap is reached by a plain bottom anchor, so a solid-colour gap is
 * left at the top instead, capped at `maxGapFraction` of the viewport
 * height for the sizes this is tuned for. Returns pixel geometry for the
 * frame's own box (frameWidth x frameHeight). */
export function computePortraitFrame({
  frameWidth,
  frameHeight,
  naturalWidth,
  naturalHeight,
  minX,
  maxX,
  minY,
  labelMarginPercent = 8,
  maxGapFraction = 0.12,
}) {
  const coverScale = Math.max(frameWidth / naturalWidth, frameHeight / naturalHeight);
  const safeMarginX = Math.max(0, Math.min(minX, 100 - maxX) / 100);
  const safeScaleX = safeMarginX > 0 ? frameWidth / ((1 - 2 * safeMarginX) * naturalWidth) : coverScale;
  const scale = Math.min(coverScale, safeScaleX);

  const width = naturalWidth * scale;
  const height = naturalHeight * scale;
  const left = (frameWidth - width) / 2;

  const bottomAnchorTop = frameHeight - height; // crop-from-top amount, negated
  const safeTopPercent = typeof minY === 'number' ? Math.max(0, minY - labelMarginPercent) : 0;
  const minTop = -((safeTopPercent / 100) * height); // never crop past this point
  const top = Math.max(bottomAnchorTop, minTop);
  const gapTop = Math.max(0, top);

  return {
    scale,
    width,
    height,
    left,
    top,
    gapTop,
    gapTopFraction: frameHeight > 0 ? gapTop / frameHeight : 0,
    gapExceedsMax: frameHeight > 0 ? gapTop / frameHeight > maxGapFraction : false,
  };
}

/**
 * The door a finger moved towards (0.9.2-T6, D454), or null. The movement must be long enough and
 * point, from where it started, at a door more or less; the best aimed one wins.
 * @param {{ x: number, y: number }} da @param {{ x: number, y: number }} a
 * @param {{ id: string, x: number, y: number }[]} porte the middle of each opening, in the same px
 */
export function portaDelGesto(da, a, porte, { minPx = 48, gradi = 38 } = {}) {
  const dx = a.x - da.x;
  const dy = a.y - da.y;
  if (Math.hypot(dx, dy) < minPx) return null;
  const verso = Math.atan2(dy, dx);
  let migliore = null;
  for (const p of porte) {
    let scarto = Math.abs(Math.atan2(p.y - da.y, p.x - da.x) - verso);
    if (scarto > Math.PI) scarto = 2 * Math.PI - scarto;
    if (scarto <= (gradi * Math.PI) / 180 && (!migliore || scarto < migliore.scarto)) migliore = { id: p.id, scarto };
  }
  return migliore?.id ?? null;
}
