"""Measures the /home reveal (0.2-T18, 0.2-T19): line coverage, painting opacity and frame-to-frame change,
the canvas-to-Picture hand-off, and frame times under CPU throttling.

    npm run build
    python scripts/reveal-capture/measure.py [--only 360x800@2x] [--skip-perf] [--json out.json]

Coverage uses Playwright's virtual clock (one 16 ms animation frame per step)
and a fixed random sample of canvas pixels per frame, so results are exact and
repeatable. Frame times use the real clock, with 4x CPU throttling.
"""

import argparse
import io
import json
import os
import statistics
import sys
from pathlib import Path

import numpy as np
from PIL import Image
from playwright.sync_api import sync_playwright

from common import CONFIGS, DIST, FRAME_MS, open_reveal, serve, wait_for_canvas

SAMPLE_PIXELS = 120_000
MAX_FRAMES = 400

INIT_CAPTURE = """
window.__cap = null;

window.__capStart = (n) => {
  const canvas = document.querySelector('[data-reveal-canvas]');
  const W = canvas.width, H = canvas.height;
  const idx = new Uint32Array(n);
  let s = 123456789;
  for (let i = 0; i < n; i++) { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; idx[i] = (s >>> 0) % (W * H); }
  window.__cap = { canvas, W, H, idx, n, frames: [], ctx: canvas.getContext('2d', { willReadFrequently: true }) };
  return { W, H };
};
window.__capSample = () => {
  const c = window.__cap;
  const d = c.ctx.getImageData(0, 0, c.W, c.H).data;
  const out = new Uint8Array(c.n * 3);
  for (let i = 0; i < c.n; i++) { const p = c.idx[i] * 4; out[i*3] = d[p]; out[i*3+1] = d[p+1]; out[i*3+2] = d[p+2]; }
  c.frames.push(out);
  const skip = document.querySelector('[data-reveal-skip]');
  return { done: skip.hidden, opacity: getComputedStyle(c.canvas).opacity, now: performance.now() };
};
window.__capFetch = () => {
  // frames as one base64 string per frame would be slow; hand over in chunks
  const c = window.__cap;
  return c.frames.length;
};
window.__capChunk = (from, to) => {
  const c = window.__cap;
  const parts = [];
  for (let f = from; f < to; f++) {
    let bin = '';
    const a = c.frames[f];
    for (let i = 0; i < a.length; i += 0x8000) bin += String.fromCharCode.apply(null, a.subarray(i, i + 0x8000));
    parts.push(btoa(bin));
  }
  return parts;
};
"""


def decode_frames(page, count):
    import base64

    frames = []
    step = 8
    for start in range(0, count, step):
        for chunk in page.evaluate("([a, b]) => window.__capChunk(a, b)", [start, min(count, start + step)]):
            frames.append(np.frombuffer(base64.b64decode(chunk), dtype=np.uint8).reshape(-1, 3).astype(np.int16))
    return frames


def lum(a):
    return a.sum(axis=1) / 3.0


def analyse(frames):
    """frames: list of (n, 3) int16 arrays, one per animation frame."""
    n = frames[0].shape[0]
    # The sketch is greyscale; the painting is coloured. Stage 2 starts at the
    # first frame with any colour, so the frame before it is the finished drawing.
    chroma = [float((f.max(axis=1) - f.min(axis=1)).mean()) for f in frames]
    first_painted = next((k for k, c in enumerate(chroma) if c > 0.05), None)
    if first_painted is None or first_painted == 0:
        first_painted = min(len(frames) - 2, round(1800 / FRAME_MS))
    # The painting is already at about 1.5 % opacity when the colour passes the
    # threshold (a few frames into the sine ease), so step back to a frame with
    # none: the finished line drawing.
    sketch_index = first_painted - 6
    sketch = frames[sketch_index]
    painting = frames[-1]

    # stage 1: share of the final line ink on screen
    ink_sketch = (255.0 - lum(sketch)).sum()
    lines = [float((255.0 - lum(f)).sum() / ink_sketch) if k <= sketch_index else 1.0 for k, f in enumerate(frames)]

    # stage 2: painting opacity, read off pixels where the drawing is blank paper:
    # frame = white * (1 - a) + painting * a
    blank = (sketch.min(axis=1) >= 250) & (painting.max(axis=1) < 200)
    alpha = []
    for k, f in enumerate(frames):
        if k < sketch_index:
            alpha.append(0.0)
            continue
        a_pix = (255.0 - f[blank].mean(axis=1)) / (255.0 - painting[blank].mean(axis=1))
        alpha.append(float(np.clip(a_pix.mean(), 0, 1)))

    # frame-to-frame mean absolute change (0-255) over the sampled pixels
    change = [float(np.abs(frames[k] - frames[k - 1]).mean()) for k in range(1, len(frames))]
    stage2_change = change[sketch_index:]
    boundary_change = float(np.abs(frames[sketch_index + 1] - frames[sketch_index]).mean())

    def worst_step(series, lo, hi):
        steps = [series[k] - series[k - 1] for k in range(max(1, lo), hi)]
        return (max(steps), min(steps)) if steps else (0.0, 0.0)

    l_up, l_down = worst_step(lines, 1, sketch_index + 1)
    _, a_down = worst_step(alpha, sketch_index + 1, len(alpha))
    return {
        "frames": len(frames),
        "sketch_frame": sketch_index,
        "sketch_frame_ms": sketch_index * FRAME_MS,
        "line_1pct_at_ms": next(k for k, v in enumerate(lines) if v >= 0.01) * FRAME_MS,
        "line_99pct_at_ms": next(k for k, v in enumerate(lines) if v >= 0.99) * FRAME_MS,
        "line_max_step_pct": round(100 * l_up, 3),
        "line_monotonic": bool(l_down >= -1e-6),
        "painting_opacity_monotonic": bool(a_down >= -0.005),
        "painting_opacity_min_step": round(a_down, 5),
        "painting_opacity_at_end": round(alpha[-1], 4),
        "stage2_max_frame_change": round(max(stage2_change), 3),
        "stage2_mean_frame_change": round(float(np.mean(stage2_change)), 3),
        "boundary_frame_change": round(boundary_change, 3),
        "max_frame_change_all": round(max(change), 3),
        "series": {"lines": [round(v, 5) for v in lines], "alpha": [round(v, 5) for v in alpha], "change": [round(v, 3) for v in change]},
    }


def mean_abs_diff(a_png, b_png, region):
    a = np.asarray(Image.open(io.BytesIO(a_png)).convert("RGB"), dtype=np.int16)
    b = np.asarray(Image.open(io.BytesIO(b_png)).convert("RGB"), dtype=np.int16)
    # only the part of the page the canvas covers
    left, top, width, height = region
    a = a[top:top + height, left:left + width]
    b = b[top:top + height, left:left + width]
    diff = np.abs(a - b)
    per_pixel = diff.mean(axis=2)
    return {
        "size": f"{a.shape[1]}x{a.shape[0]}",
        "mean_abs_diff": round(float(diff.mean()), 4),
        "p99_abs_diff": round(float(np.percentile(per_pixel, 99)), 3),
        "max_abs_diff": int(diff.max()),
        "pixels_over_16_pct": round(float((per_pixel > 16).mean() * 100), 4),
    }


def run_coverage(browser, base_url, config):
    context, page = open_reveal(browser, base_url, config, init_script=INIT_CAPTURE)
    wait_for_canvas(page)
    size = page.evaluate("n => window.__capStart(n)", SAMPLE_PIXELS)
    info = page.evaluate(
        """() => { const i = document.querySelector('[data-reveal-final]');
                   return { currentSrc: i.currentSrc.split('/').pop(), naturalWidth: i.naturalWidth, naturalHeight: i.naturalHeight }; }"""
    )
    # Frame 0 is the untouched canvas, then one sample after each animation frame.
    first = page.evaluate("() => window.__capSample()")
    handoff = None
    clock_steps = []
    last_now = first["now"]
    for _ in range(MAX_FRAMES):
        page.clock.run_for(FRAME_MS)
        state = page.evaluate("() => window.__capSample()")
        clock_steps.append(round(state["now"] - last_now))
        last_now = state["now"]
        if state["done"]:
            # finish() just ran: the canvas still shows the last frame at full
            # opacity. Compare it with the real <picture> underneath.
            # the buttons fade on their own CSS clock; they are not part of the comparison
            page.add_style_tag(
                content="[data-reveal-skip],[data-entra-link]{visibility:hidden !important} *{transition:none !important}"
            )
            region = page.evaluate(
                """() => { const r = document.querySelector('[data-reveal-canvas]').getBoundingClientRect(), d = devicePixelRatio;
                           return [Math.round(r.left * d), Math.round(r.top * d), Math.round(r.width * d), Math.round(r.height * d)]; }"""
            )
            with_canvas = page.screenshot()
            page.evaluate("() => { document.querySelector('[data-reveal-canvas]').style.visibility = 'hidden'; }")
            without_canvas = page.screenshot()
            handoff = mean_abs_diff(with_canvas, without_canvas, region)
            if os.environ.get("REVEAL_HANDOFF_DIR"):
                out = Path(os.environ["REVEAL_HANDOFF_DIR"])
                out.mkdir(parents=True, exist_ok=True)
                (out / f"{config['name']}-canvas.png").write_bytes(with_canvas)
                (out / f"{config['name']}-picture.png").write_bytes(without_canvas)
            break
    else:
        raise RuntimeError("the reveal never finished")
    count = page.evaluate("() => window.__capFetch()")
    frames = decode_frames(page, count)
    context.close()
    result = analyse(frames)
    result["canvas"] = f"{size['W']}x{size['H']}"
    result["clock_step_ms"] = sorted(set(clock_steps))
    result["image"] = info
    result["handoff"] = handoff
    return result


PERF_INIT = """
(() => {
  const proto = CanvasRenderingContext2D.prototype;
  let acc = 0;
  for (const name of ['drawImage', 'fillRect', 'fill', 'clearRect', 'getImageData', 'createRadialGradient']) {
    const original = proto[name];
    proto[name] = function (...args) {
      const t = performance.now();
      const r = original.apply(this, args);
      acc += performance.now() - t;
      return r;
    };
  }
  window.__perf = { t: [], work: [] };
  let started = false;
  function tick(now) {
    window.__perf.t.push(now);
    window.__perf.work.push(acc);
    acc = 0;
    requestAnimationFrame(tick);
  }
  requestAnimationFrame(tick);
})();
"""


def percentile(values, q):
    values = sorted(values)
    return values[min(len(values) - 1, int(round(q * (len(values) - 1))))]


def run_perf(browser, base_url, config, throttle):
    context, page = open_reveal(browser, base_url, config, install_clock=False, init_script=PERF_INIT)
    cdp = context.new_cdp_session(page)
    cdp.send("Emulation.setCPUThrottlingRate", {"rate": throttle})
    page.wait_for_function(
        "() => { const s = document.querySelector('[data-reveal-skip]'); return s && s.hidden; }",
        timeout=60_000,
        polling=50,
    )
    perf = page.evaluate("() => window.__perf")
    context.close()
    # Only the frames while the reveal plays: from the first frame that touched
    # the canvas to the last one (frames in between that changed nothing count).
    t = perf["t"]
    work = perf["work"]
    busy = [i for i, w in enumerate(work) if w > 0 and i > 0]
    first, last = busy[0], busy[-1]
    intervals = [t[i] - t[i - 1] for i in range(first, last + 1)]
    calls = work[first:last + 1]
    return {
        "throttle": throttle,
        "frames": len(intervals),
        "interval_ms": {
            "p50": round(percentile(intervals, 0.5), 2),
            "p95": round(percentile(intervals, 0.95), 2),
            "p99": round(percentile(intervals, 0.99), 2),
            "max": round(max(intervals), 2),
            "over_20ms": sum(1 for v in intervals if v > 20),
            "slow_frames_at_ms": [round(sum(intervals[:i])) for i, v in enumerate(intervals) if v > 20],
        },
        "canvas_call_ms": {
            "p50": round(percentile(calls, 0.5), 2),
            "p95": round(percentile(calls, 0.95), 2),
            "p99": round(percentile(calls, 0.99), 2),
            "max": round(max(calls), 2),
        },
    }


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--only", help="run a single config, e.g. 360x800@2x")
    parser.add_argument("--skip-perf", action="store_true")
    parser.add_argument("--json", help="write full results (with per-frame series) here")
    parser.add_argument("--dist", help="serve this build instead of ./dist (e.g. a baseline worktree)")
    args = parser.parse_args()

    results = {}
    with serve(Path(args.dist) if args.dist else DIST) as base_url, sync_playwright() as p:
        browser = p.chromium.launch()
        for config in CONFIGS:
            if args.only and config["name"] != args.only:
                continue
            print(f"== {config['name']}", flush=True)
            result = run_coverage(browser, base_url, config)
            results[config["name"]] = result
            brief = {k: v for k, v in result.items() if k != "series"}
            print(json.dumps(brief, indent=2), flush=True)
        if not args.skip_perf:
            phone = CONFIGS[0]
            results["perf"] = {}
            for throttle in (4, 1):
                perf = run_perf(browser, base_url, phone, throttle)
                results["perf"][f"{phone['name']} x{throttle} cpu"] = perf
                print(f"== perf {phone['name']} CPU x{throttle}\n{json.dumps(perf, indent=2)}", flush=True)
        browser.close()

    if args.json:
        with open(args.json, "w", encoding="utf-8") as fh:
            json.dump(results, fh)

    failures = []
    for name, r in results.items():
        if name == "perf":
            continue
        if not r["line_monotonic"] or r["line_max_step_pct"] > 4:
            failures.append(f"{name}: line step {r['line_max_step_pct']}% / monotonic={r['line_monotonic']}")
        if not r["painting_opacity_monotonic"] or r["painting_opacity_at_end"] < 0.995:
            failures.append(f"{name}: painting opacity not monotonic or ends at {r['painting_opacity_at_end']}")
        if r["max_frame_change_all"] > 3:
            failures.append(f"{name}: a frame changes by {r['max_frame_change_all']} grey levels")
        if r["handoff"]["mean_abs_diff"] > 0.01:
            failures.append(f"{name}: hand-off difference {r['handoff']['mean_abs_diff']}")
    if failures:
        print("\nFAILED:\n  " + "\n  ".join(failures))
        sys.exit(1)
    print("\nAll coverage checks passed.")


if __name__ == "__main__":
    main()
