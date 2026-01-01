"""The corridor's first frames, from navigation to the resting view (0.3-T5).

    npm run build
    python scripts/corridoio-capture/load.py --out <dir> [--frames]

For each scenario (landscape and portrait: cold load on a throttled network,
warm load, ?n=4, arriving from the hall through the "I miei quadri" doorway)
the page runs on Playwright's virtual clock, one 20 ms step at a time with a
screenshot after each, from the moment the navigation commits until 1.5 s
after the scene is revealed. Network and decoding run in real time, the
page's own timers and animation frames on the virtual clock.

Each frame of the scene area is compared with the final resting frame:
- `diff`: mean absolute difference (0–255);
- `alpha` / `residual`: the frame fitted as `alpha · rest + (1 − alpha) · gap`
  (the scene's empty background colour). A frame that only fades the resting
  view in has a residual near 0; a frame showing a different crop, paintings
  elsewhere or a different brightness does not.
Writes load.json, and with --frames a PNG per frame for strips and videos.
"""

import argparse
import io
import json
import sys
import time
from pathlib import Path

import numpy as np
from PIL import Image
from playwright.sync_api import sync_playwright

from corridor_common import START_TIME_MS, VIEWPORTS, serve

STEP_MS = 20
LAUNCH_ARGS = ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"]
# Chrome DevTools' "Slow 4G" preset.
SLOW_4G = {"offline": False, "latency": 562.5, "downloadThroughput": 180_000, "uploadThroughput": 84_375}

SCENARIOS = [
    {"name": "cold-throttled", "cold": True, "throttle": True},
    {"name": "warm", "warm": True},
    {"name": "n4", "query": "?n=4"},
    {"name": "from-hall", "hall": True},
]


def hide_controls_css():
    return ".corridoio-controls { visibility: hidden !important; }"


def scene_box(page):
    return page.evaluate(
        """() => { const r = document.querySelector('[data-corridoio-scene]')?.getBoundingClientRect();
                   return r ? { x: r.x, y: r.y, width: r.width, height: r.height } : null; }"""
    )


def revealed(page):
    return page.evaluate(
        "() => { const c = window.__corridoio; return !!(c && c.state && c.state.revealed !== false && (c.state.revealed === true || c.state.revealed === undefined)); }"
    )


def run_scenario(browser, base, vp, sc, save_frames_to=None):
    context = browser.new_context(
        viewport={"width": vp["width"], "height": vp["height"]},
        device_scale_factor=vp["dpr"],
    )
    page = context.new_page()
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    cdp = context.new_cdp_session(page)
    cdp.send("Network.enable")
    if sc.get("cold"):
        cdp.send("Network.setCacheDisabled", {"cacheDisabled": True})
    page.clock.install(time=START_TIME_MS)
    # Paused from the start: pausing later fast-forwards and fires timers.
    page.clock.pause_at(START_TIME_MS + 1)

    if sc.get("warm"):
        # Prime the cache with a first visit, then measure the second.
        page.goto(f"{base}/i-miei-quadri", wait_until="load")
        for _ in range(100):
            page.clock.run_for(100)
            time.sleep(0.02)
        page.goto(f"{base}/contatti/", wait_until="load")
    if sc.get("hall"):
        page.goto(f"{base}/ingresso/", wait_until="load")
        page.clock.run_for(2000)
        page.evaluate("() => document.getAnimations().forEach((a) => a.finish())")
        page.clock.run_for(500)
    if sc.get("throttle"):
        cdp.send("Network.emulateNetworkConditions", SLOW_4G)

    frames = []
    times = []
    t_virtual = 0
    if sc.get("hall"):
        page.locator('main [data-ingresso-frame]:visible [data-ingresso-hotspot][data-id="quadri"]').click()
        # Play the hall's zoom on the virtual clock until the page changes.
        for _ in range(200):
            page.clock.run_for(STEP_MS)
            t_virtual += STEP_MS
            if "/i-miei-quadri" in page.url:
                break
            try:
                frames.append(page.screenshot())
                times.append(t_virtual)
            except Exception:  # noqa: BLE001 — the navigation started
                break
        page.wait_for_load_state("commit")
    else:
        page.goto(f"{base}/i-miei-quadri{sc.get('query', '')}", wait_until="commit")

    nav_index = len(frames)
    reveal_at = None
    deadline = time.time() + 90
    while time.time() < deadline:
        page.clock.run_for(STEP_MS)
        t_virtual += STEP_MS
        time.sleep(0.01)
        try:
            frames.append(page.screenshot())
        except Exception:  # noqa: BLE001 — mid-navigation
            continue
        times.append(t_virtual)
        state = page.evaluate("() => window.__corridoio?.state ?? null")
        if reveal_at is None and state and state.get("revealed", True) and state.get("revealProgress", 1) >= 1:
            reveal_at = len(frames) - 1
        if reveal_at is not None and (len(frames) - 1 - reveal_at) * STEP_MS >= 1500:
            break

    box = scene_box(page)
    context.close()
    return {"frames": frames, "times": times, "nav_index": nav_index, "reveal_at": reveal_at, "box": box, "errors": errors}


def analyse(run, gap_rgb):
    box = run["box"]
    imgs = [np.asarray(Image.open(io.BytesIO(f)).convert("RGB"), dtype=np.float64) for f in run["frames"]]
    dpr = imgs[-1].shape[1] / (box["x"] * 0 + imgs[-1].shape[1] / 1)  # screenshots are CSS px × dpr
    final = imgs[-1]
    scale = final.shape[1] / run["viewport_width"]
    x0, y0 = int(round(box["x"] * scale)), int(round(box["y"] * scale))
    x1, y1 = int(round((box["x"] + box["width"]) * scale)), int(round((box["y"] + box["height"]) * scale))
    rest = final[y0:y1, x0:x1]
    gap = np.array(gap_rgb, dtype=np.float64)
    out = []
    for i, img in enumerate(imgs):
        crop = img[y0:y1, x0:x1]
        if crop.shape != rest.shape:
            out.append(None)
            continue
        d = float(np.abs(crop - rest).mean())
        dmax = int(np.abs(crop - rest).max())
        # No corridor at all: an empty page or the scene's plain background.
        empty = bool(crop.reshape(-1, 3).std(axis=0).max() < 2)
        a_num = ((crop - gap) * (rest - gap)).sum()
        a_den = ((rest - gap) ** 2).sum()
        alpha = float(np.clip(a_num / a_den, 0, 1)) if a_den > 0 else 1.0
        model = alpha * rest + (1 - alpha) * gap
        residual = float(np.abs(crop - model).mean())
        out.append({"t": run["times"][i], "diff": round(d, 3), "max": dmax, "alpha": round(alpha, 3),
                    "residual": round(residual, 3), "empty": empty})
    del dpr
    return out


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--out", required=True)
    parser.add_argument("--frames", action="store_true")
    parser.add_argument("--only")
    args = parser.parse_args()
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    gap = (0xD9, 0xC3, 0xAD)
    report_path = out / "load.json"
    report = json.loads(report_path.read_text(encoding="utf-8")) if report_path.exists() else {}
    with serve() as base, sync_playwright() as p:
        browser = p.chromium.launch(args=LAUNCH_ARGS)
        for key in ("desktop", "phone"):
            vp = VIEWPORTS[key]
            for sc in SCENARIOS:
                name = f"{sc['name']}-{vp['name']}"
                if args.only and args.only not in name:
                    continue
                run = run_scenario(browser, base, vp, sc)
                run["viewport_width"] = vp["width"]
                frames = analyse(run, gap)
                corridor = [i for i in range(run["nav_index"], len(frames)) if frames[i]]
                # Fully revealed: the first frame of the corridor page at full opacity.
                full = next((i for i in corridor if frames[i]["alpha"] >= 0.999 and not frames[i]["empty"]), None)
                # After the reveal: from the frame after the last fade frame.
                after = [frames[i] for i in corridor if full is not None and i > full]
                before = [frames[i] for i in corridor if full is None or i < full]
                shown = [f for f in before if not f["empty"]]
                summary = {
                    "frames": len(frames),
                    "navigation_frame": run["nav_index"],
                    "first_full_frame": full,
                    "first_full_ms": frames[full]["t"] - (run["times"][run["nav_index"]] if run["nav_index"] < len(run["times"]) else 0) if full is not None else None,
                    "after_reveal_max_mean_diff": max((f["diff"] for f in after), default=None),
                    "after_reveal_max_pixel_diff": max((f["max"] for f in after), default=None),
                    "last_fade_frame": {k: frames[full][k] for k in ("diff", "max", "alpha")} if full is not None else None,
                    "before_reveal_empty_frames": sum(1 for f in before if f["empty"]),
                    "before_reveal_fading_frames": len(shown),
                    "before_reveal_max_residual": max((f["residual"] for f in shown), default=None),
                    "errors": run["errors"][:3],
                }
                report[name] = {"summary": summary, "frames": frames}
                print(name, json.dumps(summary))
                if args.frames:
                    d = out / name
                    d.mkdir(exist_ok=True)
                    for i, png in enumerate(run["frames"]):
                        (d / f"f{i:04d}.png").write_bytes(png)
        browser.close()
    report_path.write_text(json.dumps(report, indent=1), encoding="utf-8")


if __name__ == "__main__":
    sys.exit(main())
