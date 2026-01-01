// Walk controller for the corridor (0.3-T4). Holds the current painting and
// the input lock: while a walk (or its reduced-motion crossfade) runs, every
// request is refused, not queued. The animation itself is injected
// (`run(from, to, done, kind)`, kind 'step' or 'jump'), so the lock logic is testable without a browser.

export function createWalkController({ count, index = 0, run, onChange = () => {} }) {
  if (!Number.isInteger(count) || count < 1) throw new Error('count must be ≥ 1');
  let current = Math.min(Math.max(0, index), count - 1);
  let busy = false;

  function canGo(direction) {
    const target = current + direction;
    return !busy && target >= 0 && target < count;
  }

  function start(to, kind) {
    const from = current;
    busy = true;
    onChange({ index: current, busy });
    let finished = false;
    run(
      from,
      to,
      () => {
        if (finished) return;
        finished = true;
        current = to;
        busy = false;
        onChange({ index: current, busy });
      },
      kind,
    );
    return true;
  }

  /** Starts a walk by `direction` (−1 or +1). Returns false when refused. */
  function go(direction) {
    if (direction !== -1 && direction !== 1) return false;
    if (!canGo(direction)) return false;
    return start(current + direction, 'step');
  }

  /** "Salta a…" (0.3-T9): moves to painting `to`, same lock. False when refused. */
  function jump(to) {
    if (busy || !Number.isInteger(to) || to < 0 || to >= count || to === current) return false;
    return start(to, 'jump');
  }

  return {
    go,
    jump,
    canGo,
    get index() {
      return current;
    },
    get busy() {
      return busy;
    },
    get hasPrevious() {
      return current > 0;
    },
    get hasNext() {
      return current < count - 1;
    },
  };
}

/** Mix weight of the incoming background layer at eased progress p. */
export function crossfadeWeight(p, start, end) {
  if (p <= start) return 0;
  if (p >= end) return 1;
  const x = (p - start) / (end - start);
  return x * x * (3 - 2 * x);
}

/**
 * Background and camera state at eased progress p of a walk from camera
 * position `fromZ` to `toZ` (cm). Layer A starts at the old resting view and
 * moves with the camera; layer B ends at the new resting view (the same flat
 * frame), so at p = 1 the picture is exactly the resting picture. Only the white
 * wall still walks this way: the corridor is solid since 0.9.3-T1.
 */
export function walkState(p, fromZ, toZ, crossfadeStart, crossfadeEnd) {
  const delta = toZ - fromZ;
  return {
    cameraZ: fromZ + p * delta,
    camA: p * delta,
    camB: (p - 1) * delta,
    mix: crossfadeWeight(p, crossfadeStart, crossfadeEnd),
  };
}

/**
 * A walk over `steps` positions ("Salta a…", 0.3-T9): the camera moves in
 * one continuous ease from `fromZ` to `toZ`, while the background repeats
 * the one-position walk once per position. Each repeat ends on the
 * untouched frame, which is where the next one starts, so the background
 * never moves further than in a single step. One step is walkState() itself.
 */
export function stepsWalkState(p, fromZ, toZ, steps, crossfadeStart, crossfadeEnd) {
  if (!(steps > 1)) return walkState(p, fromZ, toZ, crossfadeStart, crossfadeEnd);
  const u = Math.min(steps, Math.max(0, p * steps));
  const seg = Math.min(steps - 1, Math.floor(u));
  const stepZ = (toZ - fromZ) / steps;
  return walkState(u - seg, fromZ + seg * stepZ, fromZ + (seg + 1) * stepZ, crossfadeStart, crossfadeEnd);
}
