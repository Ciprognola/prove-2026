"""Butterflies over the corridor (0.3-T10, D40) and the D53 measurement.

    npm run build
    python scripts/corridoio-capture/farfalle.py --out <dir> [--baseline <dist>] [--video] [--skip-checks]

- checks.json: the layer is aria-hidden with no pointer events; the
  butterflies appear after the reveal, keep clear of the controls, the
  plaque and "Indietro" (every frame for 60 s, three screens), fade out for
  "Vedi", the "Salta a…" dialog, a long jump, "Indietro" and the turn's
  arrival and come back afterwards; a short jump keeps them; under reduced
  motion they are still; a hidden tab stops their loop.
- stills: the corridor with butterflies, and the same view with the keep-out
  rectangles, the flight areas (nearest and farthest) and 60 s of paths.
- frame times (--baseline: the 0.3-T9 build's dist/ to compare with): the
  walk, the turn and "Vedi", real clock, 4× CPU, on the machine's GPU, plus
  the page's main-thread task time over the same span (CDP Performance).
- d53.json: the hall turn's picture beyond today's Ingresso frame per screen
  (geometry from the hall page, maths in d53.mjs).
- --video: 25 fps videos, landscape and portrait, and reduced motion.

0.3-T12 (D55, D59, D61): the butterflies now take turns with the geckos and
stay through "Vedi" and "Salta a…"; animali.py measures them. This script
keeps the D53 measurement and the helpers animali.py and centro.py use
(frame times, keep-out gaps). Its 0.3-T10 behaviour checks describe the
rule D59 replaced, so they run only with --t10-checks (against a 0.3-T10 or
0.3-T11 build).
"""

import argparse
import io
import json
import subprocess
import sys
import time
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFont
from playwright.sync_api import sync_playwright

import corridor_common
from corridor_common import START_TIME_MS, VIEWPORTS, finish_css_animations, serve
from realtime import default_ffmpeg
from salta import ALL, open_page, wait_ready
import turn as turn_script

corridor_common.hide_farfalle = False

ROOT = Path(__file__).resolve().parents[2]
SCENA = json.loads((ROOT / "src" / "data" / "corridoio-scena.json").read_text(encoding="utf-8"))
F = SCENA["farfalle"]
LAUNCH_ARGS = ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"]
GPU_ARGS = ["--use-angle=d3d11", "--enable-gpu", "--ignore-gpu-blocklist"]
STEP_MS = 20
# 0.3-T12: they come in after the animals' quiet start and fly in from the
# picture's edge (the old fade timings before that).
if "fade" in F:
    SHOWN_MS = F["fade"]["appearDelayMs"] + F["fade"]["inMs"] + 200
else:
    SHOWN_MS = SCENA["animali"]["startDelayMs"] + F["enterMs"]["max"] + F["staggerMs"] * F["count"] + 500
# A seed whose first phase is butterflies (0.3-T12; see animali.py).
BUTTERFLY_SEED = 9

D53_SCREENS = [
    {"name": "16:9 1920x1080", "width": 1920, "height": 1080, "dpr": 1, "group": "landscape 16:9"},
    {"name": "16:9 1366x768", "width": 1366, "height": 768, "dpr": 1, "group": "landscape 16:9"},
    {"name": "16:9 1280x720", "width": 1280, "height": 720, "dpr": 1, "group": "landscape 16:9"},
    {"name": "16:10 1440x900", "width": 1440, "height": 900, "dpr": 1, "group": "landscape 16:10"},
    {"name": "16:10 1280x800", "width": 1280, "height": 800, "dpr": 1, "group": "landscape 16:10"},
    {"name": "16:10 1920x1200", "width": 1920, "height": 1200, "dpr": 1, "group": "landscape 16:10"},
    {"name": "9:16 360x640", "width": 360, "height": 640, "dpr": 2, "group": "portrait 9:16"},
    {"name": "9:16 412x732", "width": 412, "height": 732, "dpr": 2, "group": "portrait 9:16"},
    {"name": "9:16 1080x1920", "width": 1080, "height": 1920, "dpr": 1, "group": "portrait 9:16"},
    {"name": "9:19.5 390x844", "width": 390, "height": 844, "dpr": 2, "group": "portrait 9:19.5"},
    {"name": "9:19.5 360x780", "width": 360, "height": 780, "dpr": 2, "group": "portrait 9:19.5"},
    {"name": "9:19.5 430x932", "width": 430, "height": 932, "dpr": 2, "group": "portrait 9:19.5"},
]


def fstate(page):
    return page.evaluate("() => { const s = window.__corridoio.state; return s.animali ? s.animali.farfalle : s.farfalle; }")


def run(page, ms, each=None):
    for _ in range(int(ms // STEP_MS)):
        page.clock.run_for(STEP_MS)
        time.sleep(0.002)
        if each:
            each()


def opacity_track(page, ms):
    track = []
    run(page, ms, lambda: track.append(round(fstate(page)["opacity"], 3)))
    return track


def circle_rect_gap(b, r):
    dx = max(r["left"] - b["x"], 0, b["x"] - r["right"])
    dy = max(r["top"] - b["y"], 0, b["y"] - r["bottom"])
    return float(np.hypot(dx, dy)) - b["r"]


def keep_out_check(browser, base, vp, seconds=60):
    """Every 20 ms for `seconds`: the smallest gap between a butterfly's
    circle and the controls (plaque included) or "Indietro", measured in the
    page. With "Salta a…" shown, the controls are at their tallest."""
    ctx, page = open_page(browser, base, vp, "?n=3", visti=ALL)
    run(page, SHOWN_MS)
    gaps = []
    on_screen = 0
    frames = 0

    def each():
        nonlocal on_screen, frames
        s = fstate(page)
        frames += 1
        for b in s["butterflies"]:
            for r in s["keepOut"]:
                gaps.append(circle_rect_gap(b, r))
        on_screen += sum(1 for b in s["butterflies"] if -b["r"] < b["x"] < vp["width"] + b["r"])

    run(page, seconds * 1000, each)
    s = fstate(page)
    ctx.close()
    return {"frames": frames, "rects": len(s["keepOut"]), "min_gap_px": round(min(gaps), 1), "margin_px": s["marginPx"],
            "share_on_screen": round(on_screen / (frames * F["count"]), 3)}


def checks(browser, base):
    out = {}
    vp = VIEWPORTS["desktop"]

    # The layer: hidden from assistive tech, never in the way of a click.
    ctx, page = open_page(browser, base, vp, "", visti=[])
    s0 = fstate(page)
    run(page, SHOWN_MS)
    s1 = fstate(page)
    layer = page.evaluate("""() => { const l = document.querySelector('[data-farfalle]');
      const b = window.__corridoio.state.farfalle.butterflies[0];
      const scene = document.querySelector('[data-corridoio-scene]').getBoundingClientRect();
      const hit = document.elementFromPoint(scene.left + b.x, scene.top + b.y);
      return { ariaHidden: l.getAttribute('aria-hidden'), pointerEvents: getComputedStyle(l).pointerEvents,
               butterflyPointerEvents: getComputedStyle(l.querySelector('.farfalla')).pointerEvents,
               count: l.querySelectorAll('.farfalla').length, hitInsideLayer: !!(hit && l.contains(hit)),
               focusable: l.querySelectorAll('[tabindex], a, button, input').length }; }""")
    out["layer"] = layer
    out["appear"] = {"opacity_at_reveal": s0["opacity"], "hidden_at_reveal": s0["hidden"], "opacity_after_ms": SHOWN_MS, "opacity_after": s1["opacity"]}
    # A click where a butterfly flies reaches the scene, not the butterfly; → still walks.
    page.keyboard.press("ArrowRight")
    track = opacity_track(page, 3200)
    out["walk_keeps_them"] = {"min_opacity": min(track), "index_after": page.evaluate("() => window.__corridoio.state.index")}
    ctx.close()

    # "Vedi": out while it opens, back after it closes.
    ctx, page = open_page(browser, base, vp, "?n=2", visti=ALL)
    run(page, SHOWN_MS)
    page.locator("[data-corridoio-vedi]").click()
    t_in = opacity_track(page, 2400)
    open_state = page.evaluate("() => window.__corridoio.state.zoom?.phase")
    page.locator("[data-zoom-chiudi]").click()
    t_out = opacity_track(page, 4000)
    out["vedi"] = {"opacity_when_open": t_in[-1], "phase": open_state, "zero_after_ms": STEP_MS * next((i for i, v in enumerate(t_in) if v == 0), -1),
                   "back_to_1_after_close_ms": STEP_MS * next((i for i, v in enumerate(t_out) if v == 1), -1),
                   "min_after_close": min(t_out)}

    # The "Salta a…" dialog.
    page.locator("[data-salta]").click()
    t_d = opacity_track(page, 800)
    page.keyboard.press("Escape")
    t_c = opacity_track(page, 2000)
    out["salta_dialog"] = {"opacity_while_open": t_d[-1], "back_after_close": t_c[-1], "back_to_1_ms": STEP_MS * next((i for i, v in enumerate(t_c) if v == 1), -1)}

    # A short jump walks: they stay. A long jump fades: they go and come back.
    page.locator("[data-salta]").click()
    run(page, 300)
    page.locator("[data-salta-voce]").nth(2).locator("[data-salta-scelta]").click()  # 2 → 3
    t_short = opacity_track(page, 3600)
    page.locator("[data-salta]").click()
    run(page, 300)
    t_open = fstate(page)["opacity"]
    page.locator("[data-salta-voce]").nth(7).locator("[data-salta-scelta]").click()  # 3 → 8
    switched_opacity = None
    track = []
    for _ in range(int(5000 // STEP_MS)):
        page.clock.run_for(STEP_MS)
        time.sleep(0.002)
        st = page.evaluate("() => ({ j: window.__corridoio.state.jump, o: window.__corridoio.state.farfalle.opacity })")
        track.append(round(st["o"], 3))
        if st["j"] and st["j"]["switched"] and switched_opacity is None:
            switched_opacity = st["o"]
    out["jumps"] = {"short_walk_min_opacity_after_dialog": min(t_short[25:]), "opacity_with_menu_open": t_open,
                    "long_opacity_at_camera_switch": switched_opacity, "long_back_after": track[-1],
                    "index_after": page.evaluate("() => window.__corridoio.state.index")}

    # "Indietro".
    page.locator("[data-corridoio-indietro]").click()
    run(page, 200)
    out["indietro"] = {"hidden": "indietro" in fstate(page)["hidden"]}
    ctx.close()

    # Reduced motion: still.
    for key in ("desktop", "phone"):
        ctx, page = open_page(browser, base, VIEWPORTS[key], "", visti=[], reduced=True)
        run(page, SHOWN_MS)
        a = page.evaluate("() => [...document.querySelectorAll('.farfalla')].map((e) => [e.style.transform, e.querySelector('[data-ali]').style.transform])")
        st = fstate(page)
        run(page, 5000)
        b = page.evaluate("() => [...document.querySelectorAll('.farfalla')].map((e) => [e.style.transform, e.querySelector('[data-ali]').style.transform])")
        st2 = fstate(page)
        out[f"reduced_{key}"] = {"opacity": st["opacity"], "identical_after_5s": a == b, "loop_running": st2["running"], "clock": st2["clock"],
                                 "wings": a[0][1], "on_screen": all(0 < x["x"] < VIEWPORTS[key]["width"] for x in st2["butterflies"])}
        ctx.close()

    # A hidden tab stops the loop; back, it resumes where it was.
    ctx, page = open_page(browser, base, vp, "", visti=[])
    run(page, SHOWN_MS)
    page.evaluate("""() => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
      document.dispatchEvent(new Event('visibilitychange')); }""")
    run(page, 200)
    c1 = fstate(page)
    run(page, 3000)
    c2 = fstate(page)
    page.evaluate("""() => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => false });
      document.dispatchEvent(new Event('visibilitychange')); }""")
    run(page, 200)
    c3 = fstate(page)
    out["hidden_tab"] = {"running_while_hidden": c2["running"], "clock_advanced_while_hidden_s": round(c2["clock"] - c1["clock"], 3),
                         "running_after": c3["running"], "clock_step_on_return_s": round(c3["clock"] - c2["clock"], 3)}
    ctx.close()

    # The turn's arrival: none in the hall's copy; none in the turn's last
    # frame; they come in after the arrival delay.
    for key in ("desktop", "phone"):
        ctx, page = turn_script.open_hall(browser, base, VIEWPORTS[key])
        copy_children = []

        def during(pg, step):
            if step == 60:
                try:
                    copy_children.append(pg.evaluate("() => { const l = document.querySelector('.turn-overlay [data-farfalle]'); return l ? l.childElementCount : -1; }"))
                except Exception:  # noqa: BLE001
                    pass

        turn_script.run_turn(page, during=during)
        s_arr = fstate(page)
        t_arr = opacity_track(page, F["fade"]["arrivalDelayMs"] + F["fade"]["inMs"] + 400)
        out[f"turn_arrival_{key}"] = {"copy_layer_children": copy_children, "opacity_on_arrival": s_arr["opacity"], "hidden_on_arrival": s_arr["hidden"],
                                      "first_visible_ms": STEP_MS * next((i for i, v in enumerate(t_arr) if v > 0), -1), "final": t_arr[-1]}
        ctx.close()

    for key in ("desktop", "phone", "small"):
        out[f"keep_out_{VIEWPORTS[key]['name']}"] = keep_out_check(browser, base, VIEWPORTS[key])
    return out


def font(size):
    for name in ("arial.ttf", "DejaVuSans.ttf"):
        try:
            return ImageFont.truetype(name, size)
        except OSError:
            continue
    return ImageFont.load_default()


def stills(browser, base, out):
    """The corridor with butterflies; then the same frame with the keep-out
    rectangles (red), the flight areas (blue: nearest, green: farthest) and
    60 s of every butterfly's path."""
    result = {}
    for key in ("desktop", "phone"):
        vp = VIEWPORTS[key]
        ctx, page = open_page(browser, base, vp, "?n=3", visti=ALL)
        run(page, SHOWN_MS + 3000)
        png = page.screenshot()
        (out / f"farfalle-{vp['name']}.png").write_bytes(png)
        scene = page.evaluate("() => { const r = document.querySelector('[data-corridoio-scene]').getBoundingClientRect(); return [r.left, r.top, r.width, r.height]; }")
        st = page.evaluate("() => window.__corridoio.state")
        paths = [[] for _ in range(F["count"])]

        def each():
            for i, b in enumerate(fstate(page)["butterflies"]):
                paths[i].append((b["x"], b["y"], b["r"]))

        run(page, 60_000, each)
        ctx.close()
        orient = st["orientation"]
        img = Image.open(io.BytesIO(png)).convert("RGBA")
        k = vp["dpr"]
        ov = Image.new("RGBA", img.size, (0, 0, 0, 0))
        d = ImageDraw.Draw(ov)
        sx, sy = scene[0], scene[1]
        P = lambda x, y: ((sx + x) * k, (sy + y) * k)  # noqa: E731
        box = st["box"]
        o = SCENA["orientations"][orient]
        vpx = (box["left"] + o["vanishingPoint"][0] * box["width"], box["top"] + o["vanishingPoint"][1] * box["height"])
        a = F["orientations"][orient]["area"]
        for depth, colour in ((F["depth"][0], (40, 90, 220, 255)), (F["depth"][1], (30, 150, 60, 255))):
            pull = 1 + (F["orientations"][orient]["farAreaScale"] - 1) * depth
            x0 = vpx[0] + (box["left"] + a[0] * box["width"] - vpx[0]) * pull
            x1 = vpx[0] + (box["left"] + a[2] * box["width"] - vpx[0]) * pull
            y0 = vpx[1] + (box["top"] + a[1] * box["height"] - vpx[1]) * pull
            y1 = vpx[1] + (box["top"] + a[3] * box["height"] - vpx[1]) * pull
            d.rectangle([P(x0, y0), P(x1, y1)], outline=colour, width=3 * k)
        for r in st["farfalle"]["keepOut"]:
            d.rectangle([P(r["left"], r["top"]), P(r["right"], r["bottom"])], fill=(220, 40, 40, 70), outline=(200, 30, 30, 255), width=2 * k)
            m = F["keepOut"]["marginPx"]
            d.rectangle([P(r["left"] - m, r["top"] - m), P(r["right"] + m, r["bottom"] + m)], outline=(200, 30, 30, 160), width=1 * k)
        colours = [(150, 70, 20, 255), (170, 40, 90, 255), (40, 60, 160, 255)]
        for i, path in enumerate(paths):
            pts = [P(x, y) for x, y, _ in path[::3]]
            d.line(pts, fill=colours[i % 3], width=max(1, k))
        d.ellipse([P(vpx[0] - 4, vpx[1] - 4), P(vpx[0] + 4, vpx[1] + 4)], fill=(0, 0, 0, 200))
        f = font(13 * k)
        legend = ["red: keep-out (controls + plaque, \"Indietro\"), thin: + margin",
                  "blue: flight area, nearest", "green: flight area, farthest", "lines: 60 s of flight, one per butterfly"]
        x0, y0 = 8 * k, (scene[1] + scene[3] * 0.55) * k
        d.rectangle([x0 - 4 * k, y0 - 4 * k, x0 + 330 * k, y0 + (len(legend) * 17 + 4) * k], fill=(255, 255, 255, 215))
        for j, line in enumerate(legend):
            d.text((x0, y0 + j * 17 * k), line, fill=(20, 20, 20, 255), font=f)
        Image.alpha_composite(img, ov).convert("RGB").save(out / f"farfalle-zone-{vp['name']}.png")
        gaps = [circle_rect_gap({"x": x, "y": y, "r": r}, rr) for path in paths for x, y, r in path for rr in st["farfalle"]["keepOut"]]
        result[vp["name"]] = {"min_gap_px": round(min(gaps), 1)}
    return result


def frame_times(browser, base, vp, action):
    """rAF intervals and main-thread task time during `action`, real clock,
    4× CPU, butterflies on screen (the baseline waits as long)."""
    ctx, page = open_page(browser, base, vp, "?n=2", visti=ALL, clock=False, seed=BUTTERFLY_SEED)
    cdp = ctx.new_cdp_session(page)
    cdp.send("Performance.enable")
    cdp.send("Emulation.setCPUThrottlingRate", {"rate": 4})
    page.wait_for_timeout(SHOWN_MS + 500)
    page.evaluate("""() => { window.__frames = []; let last = null;
      const tick = (t) => { if (last !== null) window.__frames.push(t - last); last = t; requestAnimationFrame(tick); };
      requestAnimationFrame(tick); }""")
    page.wait_for_timeout(200)
    m0 = {m["name"]: m["value"] for m in cdp.send("Performance.getMetrics")["metrics"]}
    page.evaluate("() => { window.__frames.length = 0; }")
    if action == "walk":
        page.keyboard.press("ArrowRight")
        page.wait_for_function("() => window.__corridoio.state.busy", timeout=10_000)
        page.wait_for_function("() => !window.__corridoio.state.busy", timeout=30_000)
    elif action == "vedi":
        page.locator("[data-corridoio-vedi]").click()
        page.wait_for_function("() => window.__corridoio.state.zoom?.phase === 'open'", timeout=30_000)
        page.wait_for_timeout(500)
        page.locator("[data-zoom-chiudi]").click()
        page.wait_for_function("() => window.__corridoio.state.zoom === null", timeout=30_000)
    elif action == "rest":
        page.wait_for_timeout(3000)
    m1 = {m["name"]: m["value"] for m in cdp.send("Performance.getMetrics")["metrics"]}
    f = np.array(page.evaluate("() => window.__frames"))
    ctx.close()
    span = sum(f)
    return {"frames": int(len(f)), "p50_ms": round(float(np.median(f)), 1), "p95_ms": round(float(np.percentile(f, 95)), 1),
            "worst_ms": round(float(f.max()), 1),
            "task_ms_per_s": round(1000 * (m1["TaskDuration"] - m0["TaskDuration"]) / (span / 1000), 1) if span else None,
            "script_ms_per_s": round(1000 * (m1["ScriptDuration"] - m0["ScriptDuration"]) / (span / 1000), 1) if span else None}


def compare(p, builds, runs=3):
    """Per build, per screen: walk, "Vedi", rest and the turn, `runs` times each."""
    out = {}
    gpu = p.chromium.launch(args=GPU_ARGS)
    for label, base in builds.items():
        for key in ("desktop", "phone"):
            vp = VIEWPORTS[key]
            r = {a: [frame_times(gpu, base, vp, a) for _ in range(runs)] for a in ("walk", "vedi", "rest")}
            r["turn"] = [{k: v for k, v in turn_script.frame_times(gpu, base, vp).items() if k != "long_frames"} for _ in range(runs)]
            out[f"{label}-{vp['name']}"] = r
            print(label, vp["name"], json.dumps({a: [(x["p95_ms"], x["worst_ms"]) for x in v] for a, v in r.items()}))
    gpu.close()
    return out


def d53(p, base, out):
    browser = p.chromium.launch(args=LAUNCH_ARGS)
    cases = []
    for sc in D53_SCREENS:
        ctx, page = turn_script.open_hall(browser, base, sc)
        page.locator(turn_script.DOORWAY).click()
        geo = page.evaluate("() => window.__turn.prepared.sceneGeometry")
        cases.append({"name": sc["name"], "group": sc["group"], "sceneGeometry": geo})
        ctx.close()
    browser.close()
    (out / "d53-geometry.json").write_text(json.dumps(cases, indent=1), encoding="utf-8")
    res = subprocess.run(["node", str(Path(__file__).with_name("d53.mjs")), str(out / "d53-geometry.json")], check=True, capture_output=True, text=True)
    results = json.loads(res.stdout)
    for c, r in zip(cases, results):
        r["group"] = c["group"]
    return results


def record_video(browser, base, vp, out, ffmpeg, reduced=False):
    frames = []

    def rec(page, ms):
        for _ in range(ms // 40):
            page.clock.run_for(40)
            time.sleep(0.002)
            frames.append(page.screenshot())

    ctx, page = open_page(browser, base, vp, "?n=2", visti=ALL, reduced=reduced)
    rec(page, 12_000 if not reduced else 4000)       # at rest: they appear, then fly (≈ 10 s)
    page.keyboard.press("ArrowRight")                 # a walk
    rec(page, 4000)
    page.locator("[data-corridoio-vedi]").click()     # "Vedi"
    rec(page, 3000)
    page.locator("[data-zoom-chiudi]").click()
    rec(page, 4500)
    page.locator("[data-salta]").click()              # the "Salta a…" dialog
    rec(page, 1600)
    page.keyboard.press("Escape")
    rec(page, 2400)
    page.locator("[data-salta]").click()              # a long jump
    rec(page, 600)
    page.locator("[data-salta-voce]").nth(7).locator("[data-salta-scelta]").click()
    rec(page, 5000)
    ctx.close()
    name = f"farfalle-{'ridotto-' if reduced else ''}{vp['name']}"
    tmp = out / f"_{name}"
    tmp.mkdir(exist_ok=True)
    for i, png in enumerate(frames):
        (tmp / f"f{i:05d}.png").write_bytes(png)
    subprocess.run([str(ffmpeg), "-y", "-loglevel", "error", "-framerate", "25", "-i", str(tmp / "f%05d.png"),
                    "-vf", "scale=trunc(iw/2)*2:trunc(ih/2)*2", "-c:v", "libx264", "-preset", "slow", "-crf", "22",
                    "-pix_fmt", "yuv420p", "-movflags", "+faststart", str(out / f"{name}.mp4")], check=True)
    for f in tmp.iterdir():
        f.unlink()
    tmp.rmdir()
    return len(frames)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--out", required=True)
    parser.add_argument("--baseline", help="dist/ of the 0.3-T9 build, for the frame-time comparison")
    parser.add_argument("--video", action="store_true")
    parser.add_argument("--skip-checks", action="store_true")
    parser.add_argument("--skip-times", action="store_true")
    parser.add_argument("--t10-checks", action="store_true", help="the 0.3-T10 behaviour checks (a 0.3-T10/T11 build)")
    parser.add_argument("--ffmpeg", default=default_ffmpeg())
    args = parser.parse_args()
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    results = {}
    with serve() as base, sync_playwright() as p:
        browser = p.chromium.launch(args=LAUNCH_ARGS)
        if not args.skip_checks:
            if args.t10_checks:
                results["checks"] = checks(browser, base)
                print("checks", json.dumps(results["checks"], indent=1))
                results["stills"] = stills(browser, base, out)
                print("stills", results["stills"])
            results["d53"] = d53(p, base, out)
            print("d53", json.dumps(results["d53"], indent=1))
        if args.video:
            for key in ("desktop", "phone"):
                print("video", key, record_video(browser, base, VIEWPORTS[key], out, args.ffmpeg))
            print("video reduced", record_video(browser, base, VIEWPORTS["desktop"], out, args.ffmpeg, reduced=True))
        browser.close()
        if not args.skip_times:
            builds = {"0.3-T10": base}
            if args.baseline:
                with serve(Path(args.baseline), port=4398) as old:
                    builds = {"0.3-T9": old, "0.3-T10": base}
                    results["frame_times"] = compare(p, builds)
            else:
                results["frame_times"] = compare(p, builds)
    (out / "farfalle.json").write_text(json.dumps(results, indent=1, ensure_ascii=False), encoding="utf-8")


if __name__ == "__main__":
    sys.exit(main())
