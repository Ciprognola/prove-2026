"""Measurements and behaviour checks for the corridor walk (0.3-T4).

    npm run build
    python scripts/corridoio-capture/measure.py [--out <dir>]

On Playwright's virtual clock (one 16 ms animation frame at a time):
- per-frame change during a step (mean absolute RGB difference between
  consecutive frames, scene only);
- the hand-off: the last frame of a step against the resting frame 1 s later
  and against a fresh load of the same painting (?n=), which must match;
- the input lock (presses during a walk are ignored, not queued), the
  controls at the first and last painting, ?n= handling, rotation, reduced
  motion.
In real time (no fake clock): frame intervals and the JavaScript cost of a
walk frame. Headless Chromium renders WebGL in software (SwiftShader), so
real-time frame times here are a pessimistic CPU-only figure, not a phone's.
Prints a summary and writes measurements.json when --out is given.
"""

import argparse
import io
import json
import sys
from pathlib import Path

import numpy as np
from PIL import Image
from playwright.sync_api import sync_playwright

from corridor_common import VIEWPORTS, open_corridor, serve, state

FRAME_MS = 16
LAUNCH_ARGS = ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"]
HIDE_CONTROLS = ".corridoio-controls { visibility: hidden !important; }"


def scene_shot(page):
    box = page.locator("[data-corridoio-scene]").bounding_box()
    png = page.screenshot(clip=box)
    return np.asarray(Image.open(io.BytesIO(png)).convert("RGB"), dtype=np.int16)


def diff(a, b):
    d = np.abs(a - b)
    return {"mean": round(float(d.mean()), 4), "max": int(d.max()), "pixels_over_8": int((d.max(axis=2) > 8).sum())}


def walk_frames(page, key="ArrowRight", max_frames=400):
    """Presses `key` and returns one scene screenshot per animation frame
    until the walk has settled (state.busy false), plus one more."""
    frames = [scene_shot(page)]
    page.keyboard.press(key)
    for _ in range(max_frames):
        page.clock.run_for(FRAME_MS)
        frames.append(scene_shot(page))
        if not state(page)["busy"]:
            break
    return frames


def per_frame_change(frames):
    values = [float(np.abs(frames[i + 1] - frames[i]).mean()) for i in range(len(frames) - 1)]
    arr = np.array(values)
    return {
        "frames": len(values),
        "mean": round(float(arr.mean()), 3),
        "median": round(float(np.median(arr)), 3),
        "p95": round(float(np.percentile(arr, 95)), 3),
        "max": round(float(arr.max()), 3),
        "max_over_median": round(float(arr.max() / max(np.median(arr), 1e-9)), 2),
        "last_step": round(values[-1], 4),
        "series": [round(v, 3) for v in values],
    }


def measure_viewport(browser, base, vp):
    result = {}
    ctx, page = open_corridor(browser, base, vp)
    page.add_style_tag(content=HIDE_CONTROLS)
    page.clock.run_for(FRAME_MS)
    frames = walk_frames(page)
    result["step_forward"] = per_frame_change(frames)
    last = frames[-1]
    page.clock.run_for(1000)
    rest = scene_shot(page)
    result["handoff_vs_rest_1s_later"] = diff(last, rest)
    back = walk_frames(page, "ArrowLeft")
    result["step_back"] = {k: v for k, v in per_frame_change(back).items() if k != "series"}
    ctx.close()

    # Fresh load of painting 2: the step's last frame must equal it.
    ctx, page = open_corridor(browser, base, vp, "?n=2")
    page.add_style_tag(content=HIDE_CONTROLS)
    page.clock.run_for(FRAME_MS)
    result["handoff_vs_fresh_load"] = diff(last, scene_shot(page))
    ctx.close()
    return result


def behaviour_checks(browser, base):
    checks = {}
    vp = VIEWPORTS["desktop"]
    ctx, page = open_corridor(browser, base, vp)
    btn = lambda sel: page.evaluate(  # noqa: E731
        f"() => {{ const b = document.querySelector('{sel}'); return {{ hidden: b.hidden, disabled: b.getAttribute('aria-disabled') }}; }}"
    )
    checks["first_painting_prev_hidden"] = btn("[data-corridoio-prev]")["hidden"]
    checks["first_painting_next_visible"] = not btn("[data-corridoio-next]")["hidden"]

    page.keyboard.press("ArrowRight")
    page.clock.run_for(800)
    during = state(page)
    checks["locked_during_walk"] = during["busy"] and btn("[data-corridoio-next]")["disabled"] == "true"
    for _ in range(5):
        page.keyboard.press("ArrowRight")
        page.keyboard.press("ArrowLeft")
        page.locator("[data-corridoio-next]").click(force=True)
        page.clock.run_for(100)
    page.clock.run_for(4000)
    after = state(page)
    page.clock.run_for(4000)
    later = state(page)
    checks["presses_during_walk_ignored"] = after["index"] == 1 and not after["busy"] and later["index"] == 1
    checks["url_after_step"] = page.evaluate("() => location.search")
    checks["plaque_after_step"] = page.locator("[data-corridoio-targhetta]").inner_text()

    # Rotation keeps the current painting.
    page.set_viewport_size({"width": 900, "height": 1400})
    page.wait_for_timeout(300)  # resize events come with real rendering steps
    page.clock.run_for(200)
    rotated = state(page)
    checks["rotation_keeps_painting"] = rotated["orientation"] == "verticale" and rotated["index"] == 1
    page.set_viewport_size({"width": 1440, "height": 900})
    page.wait_for_timeout(300)
    page.clock.run_for(200)
    back = state(page)
    checks["rotation_back_keeps_painting"] = back["orientation"] == "orizzontale" and back["index"] == 1
    ctx.close()

    ctx, page = open_corridor(browser, base, vp, "?n=8")
    checks["last_painting_next_hidden"] = page.evaluate("() => document.querySelector('[data-corridoio-next]').hidden")
    checks["last_painting_prev_visible"] = not page.evaluate("() => document.querySelector('[data-corridoio-prev]').hidden")
    checks["query_n8_index"] = state(page)["index"]
    ctx.close()

    for bad in ["abc", "99", "0", "-2"]:
        ctx, page = open_corridor(browser, base, vp, f"?n={bad}")
        checks[f"query_n={bad}"] = {"index": state(page)["index"], "url": page.evaluate("() => location.search")}
        ctx.close()

    ctx, page = open_corridor(browser, base, vp, reduced_motion=True)
    page.keyboard.press("ArrowRight")
    page.clock.run_for(200)
    mid = state(page)
    page.clock.run_for(400)
    end = state(page)
    checks["reduced_motion"] = {
        "locked_mid_fade": mid["busy"],
        "background_static": mid["cameraZ"] == state(page)["cameraZ"],
        "done_by_600ms": not end["busy"] and end["index"] == 1,
    }
    ctx.close()
    return checks


def frame_times(browser, base, vp):
    """Real-time walk: rAF intervals and the cost of each walk frame."""
    ctx, page = open_corridor(browser, base, vp, clock=False)
    page.evaluate(
        """() => {
          window.__frames = [];
          const raf = window.requestAnimationFrame.bind(window);
          let last = null;
          const loop = (t) => { if (last !== null) window.__frames.push(t - last); last = t; raf(loop); };
          raf(loop);
          window.__cost = [];
          const orig = window.requestAnimationFrame;
          window.requestAnimationFrame = (cb) => orig((t) => { const s = performance.now(); cb(t); window.__cost.push(performance.now() - s); });
        }"""
    )
    page.wait_for_timeout(300)
    page.evaluate("() => { window.__frames.length = 0; window.__cost.length = 0; }")
    page.keyboard.press("ArrowRight")
    page.wait_for_timeout(3300)
    data = page.evaluate("() => ({ frames: window.__frames.slice(), cost: window.__cost.slice() })")
    ctx.close()
    f = np.array(data["frames"])
    c = np.array([x for x in data["cost"] if x > 0])
    return {
        "frames": int(len(f)),
        "interval_ms_median": round(float(np.median(f)), 2),
        "interval_ms_p95": round(float(np.percentile(f, 95)), 2),
        "interval_ms_max": round(float(f.max()), 2),
        "js_cost_ms_median": round(float(np.median(c)), 3) if len(c) else None,
        "js_cost_ms_p95": round(float(np.percentile(c, 95)), 3) if len(c) else None,
    }


def t5_checks(browser, base):
    """0.3-T5: the first view. CSS frame box vs viewBox(), with and without
    JavaScript; the <img> → WebGL hand-over; reduced motion; the fallback;
    frame times from navigation to the resting view."""
    out = {}
    box_js = """() => {
      const s = document.querySelector('[data-corridoio-scene]').getBoundingClientRect();
      const i = document.querySelector('[data-corridoio-bg]').getBoundingClientRect();
      return { img: { left: i.left - s.left, top: i.top - s.top, width: i.width, height: i.height },
               scene: { width: s.width, height: s.height } };
    }"""
    for key in ("desktop", "phone", "small"):
        vp = VIEWPORTS[key]
        # With JavaScript: the CSS-placed <img> against the script's view box.
        ctx, page = open_corridor(browser, base, vp)
        r = page.evaluate(box_js)
        st = state(page)
        out[f"css_vs_script_box_{vp['name']}"] = round(max(abs(r["img"][k] - st["box"][k]) for k in ("left", "top", "width", "height")), 4)
        # Hand-over: the same resting view drawn by the <img> and by WebGL.
        page.add_style_tag(content=HIDE_CONTROLS)
        page.clock.run_for(FRAME_MS)
        gl = scene_shot(page)
        page.evaluate("() => document.querySelector('[data-corridoio-scene]').classList.remove('corridoio-scene--gl')")
        page.clock.run_for(FRAME_MS)
        img = scene_shot(page)
        out[f"img_vs_webgl_{vp['name']}"] = diff(gl, img)
        ctx.close()
        # Without JavaScript: the corridor shows at once, at the resting crop.
        ctx = browser.new_context(viewport={"width": vp["width"], "height": vp["height"]}, device_scale_factor=vp["dpr"], java_script_enabled=False)
        page = ctx.new_page()
        page.goto(f"{base}/i-miei-quadri", wait_until="load")
        page.wait_for_timeout(300)
        r2 = page.evaluate(box_js)
        out[f"no_js_box_{vp['name']}"] = {k: round(v, 3) for k, v in r2["img"].items()}
        out[f"no_js_same_crop_as_js_{vp['name']}"] = max(abs(r2["img"][k] - r["img"][k]) for k in ("left", "top", "width", "height")) < 0.02
        out[f"no_js_view_visible_{vp['name']}"] = page.evaluate("() => getComputedStyle(document.querySelector('[data-corridoio-view]')).opacity") == "1"
        ctx.close()

    vp = VIEWPORTS["desktop"]
    # Reduced motion: instant reveal (reducedMotionFadeMs 0), no zoom.
    ctx, page = open_corridor(browser, base, vp, reduced_motion=True)
    out["reduced_motion_revealed"] = state(page)["revealProgress"] == 1
    ctx.close()

    # Fallback: the background never arrives — the scene still appears.
    ctx = browser.new_context(viewport={"width": vp["width"], "height": vp["height"]})
    page = ctx.new_page()
    page.route("**/_astro/A-0.1-01-corridoio*", lambda route: None)  # never answered
    page.clock.install(time=1_800_000_000_000)
    page.clock.pause_at(1_800_000_000_000 + 1)
    page.goto(f"{base}/i-miei-quadri", wait_until="domcontentloaded")
    page.clock.run_for(3000)
    before = page.evaluate("() => window.__corridoio?.state.revealed")
    page.clock.run_for(5500)
    for _ in range(40):
        page.clock.run_for(16)
    after = page.evaluate("() => window.__corridoio?.state")
    out["fallback"] = {"hidden_at_3s": before is False, "revealed_after_fallback": bool(after and after["revealProgress"] == 1)}
    ctx.close()

    # Frame times from navigation to 1 s after the reveal, real clock, 4× CPU.
    for key in ("desktop", "phone"):
        vp = VIEWPORTS[key]
        ctx = browser.new_context(viewport={"width": vp["width"], "height": vp["height"]}, device_scale_factor=vp["dpr"])
        page = ctx.new_page()
        page.add_init_script("""(() => {
          window.__frames = []; let last = null;
          const tick = (t) => { if (last !== null) window.__frames.push(t - last); last = t; requestAnimationFrame(tick); };
          requestAnimationFrame(tick);
        })()""")
        cdp = ctx.new_cdp_session(page)
        cdp.send("Emulation.setCPUThrottlingRate", {"rate": 4})
        page.goto(f"{base}/i-miei-quadri", wait_until="load")
        page.wait_for_function("() => window.__corridoio?.state.revealProgress === 1", timeout=30_000)
        page.wait_for_timeout(1000)
        f = np.array(page.evaluate("() => window.__frames"))
        out[f"load_frame_times_{vp['name']}"] = {
            "frames": int(len(f)),
            "p50_ms": round(float(np.median(f)), 1),
            "p95_ms": round(float(np.percentile(f, 95)), 1),
            "worst_ms": round(float(f.max()), 1),
        }
        ctx.close()
    return out


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--out")
    parser.add_argument("--t5-only", action="store_true")
    args = parser.parse_args()
    results = {}
    with serve() as base, sync_playwright() as p:
        browser = p.chromium.launch(args=LAUNCH_ARGS)
        for key in () if args.t5_only else ("desktop", "phone"):
            vp = VIEWPORTS[key]
            results[vp["name"]] = measure_viewport(browser, base, vp)
            results[vp["name"]]["realtime"] = frame_times(browser, base, vp)
        results["checks"] = {} if args.t5_only else behaviour_checks(browser, base)
        results["t5"] = t5_checks(browser, base)
        browser.close()
        # Without WebGL: the plain <img> stays, revealed at the resting crop.
        browser = p.chromium.launch(args=["--disable-3d-apis", "--disable-webgl"])
        ctx, page = open_corridor(browser, base, VIEWPORTS["desktop"])
        st = state(page)
        r = page.evaluate("""() => {
          const s = document.querySelector('[data-corridoio-scene]').getBoundingClientRect();
          const i = document.querySelector('[data-corridoio-bg]').getBoundingClientRect();
          return { left: i.left - s.left, top: i.top - s.top, width: i.width, height: i.height,
                   imgOpacity: getComputedStyle(document.querySelector('[data-corridoio-bg]')).opacity };
        }""")
        results["t5"]["no_webgl"] = {
            "gl": st["gl"],
            "revealed": st["revealProgress"] == 1,
            "img_visible": r["imgOpacity"] == "1",
            "img_on_view_box": max(abs(r[k] - st["box"][k]) for k in ("left", "top", "width", "height")) < 0.02,
        }
        if args.out:
            page.screenshot(path=str(Path(args.out) / "no-webgl-desktop.png"))
        ctx.close()
        browser.close()

    for name, r in results.items():
        if name in ("checks", "t5"):
            continue
        s = r["step_forward"]
        print(f"{name}: step {s['frames']} frames, per-frame change mean {s['mean']} median {s['median']} "
              f"p95 {s['p95']} max {s['max']} (max/median {s['max_over_median']}), last step {s['last_step']}")
        print(f"  hand-off vs rest 1 s later: {r['handoff_vs_rest_1s_later']}")
        print(f"  hand-off vs fresh ?n=2 load: {r['handoff_vs_fresh_load']}")
        print(f"  real time: {r['realtime']}")
    print("checks:", json.dumps(results["checks"], ensure_ascii=False, indent=1))
    print("t5:", json.dumps(results["t5"], ensure_ascii=False, indent=1))
    if args.out:
        out = Path(args.out)
        out.mkdir(parents=True, exist_ok=True)
        (out / "measurements.json").write_text(json.dumps(results, indent=1, ensure_ascii=False), encoding="utf-8")


if __name__ == "__main__":
    sys.exit(main())
