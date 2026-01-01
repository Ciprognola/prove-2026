"""Butterflies and the open "Salta a…" menu (0.3-T12c), measured frame by frame.

Since 0.5.6-T2 the menu is an opaque picture grid open from the first painting
(saltaA.progressiveUnlock off, D172, D173): a butterfly wholly beneath it is
hidden and fine; one partly under its edge, a jump in a butterfly's path, or a
page error is a failure. The last line says how many cases were green.

    npm run build
    python scripts/corridoio-capture/salta_farfalle.py --out <dir> [--dist <dist>] [--port 4403] [--label after] [--video]

Virtual clock (Playwright), one animation frame (16 ms) per step, the
animals' seed pinned so that butterflies are on screen. On phones (and the
desktop for comparison), every painting and two seeds: the butterflies at
rest, the menu opened for 4 s, closed, at rest again. Every frame the menu
is open, each butterfly against the menu's box: clear, at its edge (partly
under it) or wholly beneath it, and since when the menu is open. Also each
butterfly's per-frame displacement (no jumps). --video records the phone
case with a butterfly nearest the menu's edge, with frame strips.
"""

import argparse
import io
import json
import sys
import time
from pathlib import Path

import numpy as np
from PIL import Image

import corridor_common
from corridor_common import VIEWPORTS, serve
from playwright.sync_api import sync_playwright
from realtime import default_ffmpeg
from salta import ALL, open_page
from vedi_d65 import wait_butterflies
from vedi_farfalle import strip, write_video

corridor_common.hide_farfalle = False
corridor_common.hide_centro = False

LAUNCH_ARGS = ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"]
STEP = 16
SWEEP = tuple((f"{vk}-n{n}-s{seed}", VIEWPORTS[vk], seed, f"?n={n}") for vk in ("phone", "small", "desktop") for n in range(1, 7) for seed in (9, 2063))

SAMPLE_JS = """() => {
  const st = window.__corridoio.state;
  const a = st.animali;
  const s = document.querySelector('[data-corridoio-scene]').getBoundingClientRect();
  const menu = document.querySelector('[data-salta-menu]');
  const b = menu.open ? menu.getBoundingClientRect() : null;
  return {
    t: performance.now(), open: menu.open,
    menu: b && { left: b.left - s.left, top: b.top - s.top, right: b.right - s.left, bottom: b.bottom - s.top },
    butterflies: a ? a.farfalle.butterflies.map((x) => ({ x: x.x, y: x.y, r: x.r, own: x.own, dodgeMax: x.dodgeMax })) : [],
    current: a ? a.current : null,
  };
}"""


def gap(b, r):
    dx = max(r["left"] - b["x"], 0, b["x"] - r["right"])
    dy = max(r["top"] - b["y"], 0, b["y"] - r["bottom"])
    inside = dx == 0 and dy == 0
    if inside:
        # Negative: how deep inside (to the nearest side), less its radius.
        return -min(b["x"] - r["left"], r["right"] - b["x"], b["y"] - r["top"], r["bottom"] - b["y"]) - b["r"]
    return float(np.hypot(dx, dy)) - b["r"]


def record(browser, base, vp, seed, query, shots, entering=False):
    ctx, page = open_page(browser, base, vp, query, visti=ALL, seed=seed)
    if entering:
        # The menu opens while the appearance's butterflies fly in from beyond the edge.
        for _ in range(600):
            st = page.evaluate("() => window.__corridoio.state.animali")
            if st and st["current"] == "farfalle":
                break
            page.clock.run_for(100)
            time.sleep(0.001)
    else:
        wait_butterflies(page)
    samples, frames, marks = [], [], {}

    def run(ms, phase):
        for _ in range(int(ms // STEP)):
            page.clock.run_for(STEP)
            time.sleep(0.001)
            s = page.evaluate(SAMPLE_JS)
            s["phase"] = phase
            samples.append(s)
            if shots and len(samples) % 3 == 0:
                frames.append(Image.open(io.BytesIO(page.screenshot(type="jpeg", quality=70))).convert("RGB"))

    marks["rest"] = len(frames)
    run(1000 if entering else 1500, "rest")
    marks["open"] = len(frames)
    page.locator("[data-salta]").click()
    run(7000 if entering else 4000, "open")
    marks["close"] = len(frames)
    page.keyboard.press("Escape")
    run(2500, "after")
    marks["end"] = len(frames)
    errors = list(page.errors)
    ctx.close()
    return samples, frames, marks, errors


def analyse(samples):
    opened = [s for s in samples if s["open"] and s["menu"]]
    if not opened:
        return {"error": "menu never open"}
    t0 = opened[0]["t"]
    edge, beneath, edge_late = 0, 0, 0
    min_gap = 1e9
    first_edge_ms = None
    last_edge_ms = None
    for s in opened:
        for b in s["butterflies"]:
            g = gap(b, s["menu"])
            min_gap = min(min_gap, g)
            # Touching its edge (held there, 0 px) is not under it.
            if g < -0.01:
                if g <= -2 * b["r"]:
                    beneath += 1
                else:
                    edge += 1
                    ms = s["t"] - t0
                    first_edge_ms = ms if first_edge_ms is None else first_edge_ms
                    last_edge_ms = ms
    # Per-frame displacement (no jumps): against its own path's step plus its dodge speed.
    over, worst = 0, 0.0
    for a, b in zip(samples, samples[1:]):
        if len(a["butterflies"]) != len(b["butterflies"]):
            continue
        for p, q in zip(a["butterflies"], b["butterflies"]):
            shown = float(np.hypot(q["x"] - p["x"], q["y"] - p["y"]))
            own = float(np.hypot(q["own"][0] - p["own"][0], q["own"][1] - p["own"][1])) if p.get("own") and q.get("own") else shown
            worst = max(worst, shown)
            if shown > own + (q.get("dodgeMax") or 0) * STEP / 1000 + 0.01:
                over += 1
    at_open = opened[0]
    return {
        "open_frames": len(opened),
        "butterflies": len(at_open["butterflies"]),
        "under_menu_at_opening": sum(1 for b in at_open["butterflies"] if gap(b, at_open["menu"]) < 0),
        # The butterfly nearest the menu's edge as it opens (px from its edge, < 0 partly under it).
        "nearest_edge_gap_at_opening": round(min((abs(gap(b, at_open["menu"]) + b["r"]) - b["r"] for b in at_open["butterflies"]), default=1e9), 1),
        "butterfly_frames_at_menu_edge": edge,
        "first_edge_frame_ms_after_open": round(first_edge_ms) if first_edge_ms is not None else None,
        "last_edge_frame_ms_after_open": round(last_edge_ms) if last_edge_ms is not None else None,
        "butterfly_frames_wholly_beneath": beneath,
        "min_gap_px": round(min_gap, 1),
        "max_px_per_frame": round(worst, 2),
        "frames_over_own_step_plus_dodge": over,
    }


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--out", required=True)
    parser.add_argument("--dist", default=str(Path(__file__).resolve().parents[2] / "dist"))
    parser.add_argument("--port", type=int, default=4403)
    parser.add_argument("--label", default="after")
    parser.add_argument("--video", help="the sweep case to record (e.g. phone-n5-s9)")
    parser.add_argument("--cases", help="only these sweep cases (comma-separated)")
    parser.add_argument("--seeds", help="phone sweep over these seeds instead (e.g. 1-24), paintings 4-6")
    parser.add_argument("--entering", action="store_true", help="open the menu 1 s into an appearance (butterflies flying in)")
    parser.add_argument("--ffmpeg", default=default_ffmpeg())
    args = parser.parse_args()
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    results = {}
    chosen = [c for c in SWEEP if not args.cases or c[0] in args.cases.split(",")]
    if args.seeds:
        a, b = (int(x) for x in args.seeds.split("-"))
        chosen = [(f"{vk}-n{n}-s{seed}", VIEWPORTS[vk], seed, f"?n={n}") for vk in ("phone", "small") for n in (4, 5, 6) for seed in range(a, b + 1)]
    with serve(Path(args.dist), port=args.port) as base, sync_playwright() as p:
        browser = p.chromium.launch(args=LAUNCH_ARGS)
        for name, vp, seed, query in chosen:
            shots = args.video == name
            samples, frames, marks, errors = record(browser, base, vp, seed, query, shots, entering=args.entering)
            results[name] = {**analyse(samples), "errors": errors}
            print(name, json.dumps(results[name]), flush=True)
            if shots:
                write_video(frames, out / f"salta-{args.label}-{name}.mp4", args.ffmpeg)

                class R:
                    pass

                r = R()
                r.frames = frames
                strip(r, marks["open"], marks["close"], out / f"strip-salta-{args.label}-{name}.jpg")
        browser.close()
    total = {k: sum(v.get(k, 0) or 0 for v in results.values()) for k in ("open_frames", "butterfly_frames_at_menu_edge", "butterfly_frames_wholly_beneath", "frames_over_own_step_plus_dodge", "under_menu_at_opening")}
    results["_total"] = total
    print("total", json.dumps(total))
    (out / f"salta-farfalle-{args.label}.json").write_text(json.dumps(results, indent=1), encoding="utf-8")
    cases = {k: v for k, v in results.items() if not k.startswith("_")}
    green = [
        k for k, v in cases.items()
        if "error" not in v and not v["errors"] and v["butterfly_frames_at_menu_edge"] == 0 and v["frames_over_own_step_plus_dodge"] == 0
    ]
    print(f"salta_farfalle.py: {len(green)}/{len(cases)} cases green (no butterfly partly under the menu's edge, no jumps, no page errors)")
    return 0 if len(green) == len(cases) else 1


if __name__ == "__main__":
    sys.exit(main())
