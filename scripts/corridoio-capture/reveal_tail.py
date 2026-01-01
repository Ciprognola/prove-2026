"""The corridor's reveal tail (0.3-T12c): does its last moment restart?

    npm run build
    python scripts/corridoio-capture/reveal_tail.py --out <dir> [--dist <dist>] [--label after] [--loads 20]

Real clock (the reveal's CSS transition runs on the document timeline,
which the virtual clock does not drive). For each orientation, `--loads`
fresh loads of /i-miei-quadri; in every animation frame from the first
script to 2.5 s after the load, the view's and the controls' computed
opacity, the CSS opacity transitions running on them, and the client's
revealProgress. A restart: after the client's own fade has finished
(revealProgress 1), a frame whose computed opacity is below 1, or a CSS
opacity transition running on the view or the controls. Writes the counts
and one opacity trace per load (reveal-tail-<label>.json), and a chart of
the traces (reveal-tail-<label>.png).
"""

import argparse
import json
import sys
from pathlib import Path

from PIL import Image, ImageDraw

from corridor_common import VIEWPORTS, serve
from playwright.sync_api import sync_playwright

LAUNCH_ARGS = ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"]

RECORDER = """(() => {
  window.__tail = [];
  const t0 = performance.now();
  const tick = () => {
    const view = document.querySelector('[data-corridoio-view]');
    const controls = document.querySelector('[data-corridoio-controls]');
    if (view && controls) {
      const tr = (el) => el.getAnimations().filter((a) => a.transitionProperty === 'opacity' && a.playState === 'running').length;
      const c = window.__corridoio;
      window.__tail.push({ t: performance.now() - t0, view: Number(getComputedStyle(view).opacity), controls: Number(getComputedStyle(controls).opacity),
        tv: tr(view), tc: tr(controls), rp: c ? c.state.revealProgress : null });
    }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
})()"""


def one(browser, base, vp):
    ctx = browser.new_context(viewport={"width": vp["width"], "height": vp["height"]}, device_scale_factor=vp["dpr"])
    ctx.add_init_script(RECORDER)
    page = ctx.new_page()
    page.goto(f"{base}/i-miei-quadri", wait_until="load")
    page.wait_for_function("() => window.__corridoio && window.__corridoio.state.revealProgress === 1", timeout=20_000)
    page.wait_for_timeout(2500)
    trace = page.evaluate("() => window.__tail")
    ctx.close()
    done = next((k for k, x in enumerate(trace) if x["rp"] == 1), None)
    after = trace[done:] if done is not None else []
    low = [x for x in after if x["view"] < 1 or x["controls"] < 1]
    trans = [x for x in after if x["tv"] or x["tc"]]
    restart = bool(low or trans)
    last_low = max((x["t"] for x in low), default=None)
    return {
        "restart": restart,
        "frames_below_1_after_fade": len(low),
        "frames_with_css_transition_after_fade": len(trans),
        "tail_ms": round(last_low - trace[done]["t"]) if restart and last_low is not None else 0,
        "fade_done_ms": round(trace[done]["t"]) if done is not None else None,
        "trace": [(round(x["t"]), round(x["view"], 4)) for x in trace],
    }


def chart(results, path):
    """The tail of every load, aligned on the end of the client's fade (0 ms),
    view opacity 0.9-1 against -300...+700 ms; red: a load whose opacity
    falls below 1 again after its fade (a restart)."""
    w, h, pad, left = 900, 240, 34, 44
    t0, t1, v0 = -300, 700, 0.9
    rows = list(results.items())
    img = Image.new("RGB", (w, (h + pad) * len(rows) + 10), "white")
    d = ImageDraw.Draw(img)
    for i, (name, loads) in enumerate(rows):
        y0 = i * (h + pad) + pad
        n = sum(r["restart"] for r in loads)
        d.text((left, y0 - 22), f"{name}: view opacity around the end of the reveal fade, {len(loads)} loads ({n} restarted)", fill="black")
        X = lambda t: left + (w - left - 10) * (t - t0) / (t1 - t0)  # noqa: E731
        Y = lambda v: y0 + (h - 10) * (1 - (v - v0) / (1 - v0))  # noqa: E731
        d.rectangle((left, y0, w - 10, y0 + h - 10), outline=(160, 160, 160))
        for v in (0.9, 0.95, 1.0):
            d.text((4, Y(v) - 6), f"{v:.2f}", fill=(90, 90, 90))
        for t in (0, 450):
            d.line([(X(t), y0), (X(t), y0 + h - 10)], fill=(200, 200, 200))
            d.text((X(t) + 3, y0 + h - 24), f"{t} ms", fill=(90, 90, 90))
        for r in loads:
            if r["fade_done_ms"] is None:
                continue
            pts = [(X(t - r["fade_done_ms"]), Y(max(v0, v))) for t, v in r["trace"] if t0 <= t - r["fade_done_ms"] <= t1]
            if len(pts) > 1:
                d.line(pts, fill=(200, 40, 40) if r["restart"] else (40, 90, 200), width=2 if r["restart"] else 1)
    img.save(path)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--out", required=True)
    parser.add_argument("--dist", default=str(Path(__file__).resolve().parents[2] / "dist"))
    parser.add_argument("--port", type=int, default=4407)
    parser.add_argument("--label", default="after")
    parser.add_argument("--loads", type=int, default=20)
    parser.add_argument("--replot", action="store_true", help="only redraw the chart from reveal-tail-<label>.json")
    args = parser.parse_args()
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    if args.replot:
        chart(json.loads((out / f"reveal-tail-{args.label}.json").read_text(encoding="utf-8"))["loads"], out / f"reveal-tail-{args.label}.png")
        return
    results = {}
    with serve(Path(args.dist), port=args.port) as base, sync_playwright() as p:
        browser = p.chromium.launch(args=LAUNCH_ARGS)
        for name, vp in (("landscape", VIEWPORTS["desktop"]), ("portrait", VIEWPORTS["phone"])):
            results[name] = [one(browser, base, vp) for _ in range(args.loads)]
            rs = results[name]
            print(name, "restarts", sum(r["restart"] for r in rs), "of", len(rs), "tails ms", [r["tail_ms"] for r in rs if r["restart"]], flush=True)
        browser.close()
    summary = {k: {"loads": len(v), "restarts": sum(r["restart"] for r in v), "max_tail_ms": max(r["tail_ms"] for r in v),
                   "frames_below_1_after_fade": sum(r["frames_below_1_after_fade"] for r in v),
                   "frames_with_css_transition_after_fade": sum(r["frames_with_css_transition_after_fade"] for r in v)} for k, v in results.items()}
    print(json.dumps(summary))
    (out / f"reveal-tail-{args.label}.json").write_text(json.dumps({"summary": summary, "loads": results}), encoding="utf-8")
    chart(results, out / f"reveal-tail-{args.label}.png")


if __name__ == "__main__":
    sys.exit(main())
