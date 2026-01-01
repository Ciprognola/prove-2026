"""No butterflies in the "Vedi" view (0.3-T12c, D65), measured frame by frame.

    npm run build
    python scripts/corridoio-capture/vedi_d65.py --out <dir> [--dist <dist>] [--port 4401] [--video] [--label after]
    python scripts/corridoio-capture/vedi_d65.py --out <dir> --times --baseline <dist of the build before>

Virtual clock (Playwright), one animation frame (16 ms) per step, the
animals' seed pinned so that butterflies are on screen. For landscape and
portrait, opened by the "Vedi" button and by a tap on the centre canvas:
- zoom in: when the fade starts and ends against the press and the zoom's
  end; each butterfly's per-frame displacement during the fade against the
  fastest frame of its own flight at rest (BOUND);
- open: the butterfly layer's opacity and visibility in every frame, its
  loop (running, clock) and the appearance's lifetime (the scheduler held,
  its end unchanged), plus a pixel proof on a few frames (the screenshot
  with and without the layer);
- zoom out: where they come back (against where they faded out), how long
  the fade in takes, and the lifetime's end moved on by the time held.
--lifetime: "Vedi" opened ~1.5 s before the appearance would end, kept open
past it: no leave while open, the leave after closing. --reduced: the one
still butterfly under reduced motion. --times (real clock, 4x CPU, the
machine's GPU; against --baseline): main-thread work and frame times with
"Vedi" open, desktop and a touch phone.
"""

import argparse
import io
import json
import sys
import time
from pathlib import Path

import numpy as np
from PIL import Image, ImageChops

import corridor_common
from corridor_common import VIEWPORTS, serve
from playwright.sync_api import sync_playwright
from realtime import default_ffmpeg
from salta import ALL, open_page
from vedi_farfalle import strip, write_video

corridor_common.hide_farfalle = False
corridor_common.hide_centro = False

ROOT = Path(__file__).resolve().parents[2]
SCENA = json.loads((ROOT / "src" / "data" / "corridoio-scena.json").read_text(encoding="utf-8"))
F = SCENA["farfalle"]
A = SCENA["animali"]
LAUNCH_ARGS = ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"]
STEP = 16
OPENERS = {"button": "[data-corridoio-vedi]", "canvas": ".centro-quadro"}
CASES = (
    ("landscape", VIEWPORTS["desktop"], 9, "?n=3"),
    ("portrait", VIEWPORTS["phone"], 9, "?n=5"),
)

SAMPLE_JS = """() => {
  const st = window.__corridoio.state;
  const a = st.animali;
  const layer = document.querySelector('[data-farfalle]');
  const cs = getComputedStyle(layer);
  const dlg = document.querySelector('[data-quadro-zoom]');
  const f = a ? a.farfalle : null;
  return {
    t: performance.now(), zoom: st.zoom && st.zoom.phase, open: dlg.open, zoomLog: st.zoomLog,
    layerOpacity: Number(cs.opacity), layerVisible: cs.visibility !== 'hidden',
    els: document.querySelectorAll('.farfalla').length,
    running: f ? f.running : null, clock: f ? f.clock : null, hidden: f ? f.hidden : null, veil: f ? f.veil : null,
    butterflies: f ? f.butterflies.map((b) => ({ x: b.x, y: b.y, r: b.r })) : [],
    current: a ? a.current : null, sched: a ? { phase: a.scheduler.phase, held: a.scheduler.held, until: a.scheduler.until } : null,
    log: a ? a.log.length : 0,
  };
}"""


class Rec:
    def __init__(self, page, shots, finish_css=False):
        self.page = page
        self.shots = shots
        # Under reduced motion the site's 0.01 ms transitions (tokens.css)
        # end within a frame in a browser; the paused clock never ends them.
        self.finish_css = finish_css
        self.samples = []
        self.frames = []
        self.marks = []
        self.pixels = []

    def run(self, ms, phase, pixel_every=0):
        for i in range(int(ms // STEP)):
            self.page.clock.run_for(STEP)
            time.sleep(0.001)
            if self.finish_css:
                self.page.evaluate("() => document.getAnimations().forEach((a) => a.finish())")
            s = self.page.evaluate(SAMPLE_JS)
            s["phase"] = phase
            self.samples.append(s)
            if self.shots and len(self.samples) % 3 == 0:
                self.frames.append(Image.open(io.BytesIO(self.page.screenshot(type="jpeg", quality=70))).convert("RGB"))
            if pixel_every and i % pixel_every == 0:
                self.pixels.append(pixel_proof(self.page))

    def until(self, cond, phase, limit_ms=10_000):
        waited = 0
        while waited < limit_ms:
            self.run(STEP, phase)
            waited += STEP
            if cond(self.samples[-1]):
                return True
        return False

    def mark(self, label):
        self.marks.append({"label": label, "sample": len(self.samples), "frame": len(self.frames)})


def pixel_proof(page):
    """The largest pixel difference between the page and the page without the butterfly layer."""
    shot = lambda: Image.open(io.BytesIO(page.screenshot(type="png"))).convert("RGB")  # noqa: E731
    a = shot()
    page.evaluate("() => { document.querySelector('[data-farfalle]').style.display = 'none'; }")
    b = shot()
    page.evaluate("() => { document.querySelector('[data-farfalle]').style.display = ''; }")
    d = np.asarray(ImageChops.difference(a, b)).max()
    return int(d)


def settle(page, ms):
    """Runs the clock in frames, giving the page real time between (the animals' code loads meanwhile)."""
    for _ in range(int(ms // 40)):
        page.clock.run_for(40)
        time.sleep(0.002)


def wait_butterflies(page):
    """Until the appearance's butterflies are in and their entries are over."""
    for _ in range(400):
        st = page.evaluate("() => window.__corridoio.state.animali")
        shown = [e["shown"] for e in (st or {}).get("log", []) if e["type"] == "start" and e["kind"] == "farfalle"]
        if st and st["current"] == "farfalle" and shown and len(st["farfalle"]["butterflies"]) == shown[-1]:
            break
        page.clock.run_for(200)
        time.sleep(0.001)
    page.clock.run_for(F["enterMs"]["max"] + 2 * F["staggerMs"] + 500)


def record(browser, base, vp, seed, query, opener, shots, reduced=False):
    ctx, page = open_page(browser, base, vp, query, visti=ALL, seed=seed, reduced=reduced)
    if reduced:
        settle(page, A["reducedMotion"]["appearDelayMs"] + A["reducedMotion"]["fadeMs"] + 600)
    else:
        wait_butterflies(page)
    r = Rec(page, shots, finish_css=reduced)
    r.mark("rest")
    r.run(3000, "rest")
    r.mark('"Vedi"')
    page.locator(OPENERS[opener]).click()
    r.until(lambda s: s["zoom"] == "open", "in")
    r.mark('"Vedi" open')
    r.run(2400, "open", pixel_every=40)
    r.mark("close")
    page.locator("[data-zoom-chiudi]").click()
    r.until(lambda s: s["zoom"] is None, "out")
    r.mark("closed")
    r.run(2500, "after")
    r.mark("end")
    errors = list(page.errors)
    ctx.close()
    return r, errors


def steps(xs, i):
    return [float(np.hypot(b["butterflies"][i]["x"] - a["butterflies"][i]["x"], b["butterflies"][i]["y"] - a["butterflies"][i]["y"])) for a, b in zip(xs, xs[1:])]


def analyse(r):
    s = r.samples
    m = {x["label"]: x["sample"] for x in r.marks}
    rest = s[m["rest"]:m['"Vedi"']]
    press = m['"Vedi"']
    n = min(len(x["butterflies"]) for x in rest) if rest else 0
    zin = next((x["zoomLog"]["in"] for x in reversed(s) if x["zoomLog"] and x["zoomLog"]["in"] and x["zoomLog"]["in"]["end"]), None)
    t_press = s[press]["t"] - STEP  # the click lands before this frame
    fade_from = next((k for k in range(press, len(s)) if s[k]["layerOpacity"] < 1), None)
    gone = next((k for k in range(press, len(s)) if s[k]["layerOpacity"] <= 0 or not s[k]["layerVisible"]), None)
    open_at = m['"Vedi" open']
    close = m["close"]
    # The camera starts back (D65: they come back with it) at the first visible frame after closing.
    back = next((k for k in range(close, len(s)) if s[k]["layerVisible"] and s[k]["layerOpacity"] > 0), None)
    full = next((k for k in range(back or close, len(s)) if s[k]["layerOpacity"] >= 1), None) if back else None
    per = []
    for i in range(n):
        rs = steps(rest, i)
        bound = max(rs) if rs else None
        fade = s[press - 1:(gone or press) + 1]
        fs = steps(fade, i) if len([x for x in fade if len(x["butterflies"]) > i]) == len(fade) else []
        last = s[gone - 1]["butterflies"][i] if gone and len(s[gone - 1]["butterflies"]) > i else None
        first = s[back]["butterflies"][i] if back and len(s[back]["butterflies"]) > i else None
        per.append({
            "bound_px_per_frame": round(bound, 2) if bound else None,
            "fade_max_px_per_frame": round(max(fs), 2) if fs else None,
            "fade_frames_over_bound": sum(1 for v in fs if bound is not None and v > bound + 0.01),
            "fade_net_px": round(float(np.hypot(fade[-1]["butterflies"][i]["x"] - fade[0]["butterflies"][i]["x"], fade[-1]["butterflies"][i]["y"] - fade[0]["butterflies"][i]["y"])), 1) if fs else None,
            "back_vs_gone_px": round(float(np.hypot(first["x"] - last["x"], first["y"] - last["y"])), 2) if first and last else None,
        })
    opened = s[gone:back] if gone and back else []
    in_dialog = [x for x in s[open_at:close]]
    clocks = {round(x["clock"], 6) for x in opened if x["clock"] is not None}
    held = [x["sched"]["held"] for x in opened if x["sched"]]
    untils = {x["sched"]["until"] for x in opened if x["sched"]}
    before = s[press - 1]["sched"]
    after = s[-1]["sched"]
    t_end_in = zin["end"] if zin else None
    return {
        "butterflies": per,
        "fade_starts_ms_after_press": round(s[fade_from]["t"] - t_press) if fade_from is not None else None,
        "all_at_0_ms_after_press": round(s[gone]["t"] - t_press) if gone else None,
        "zoom_in_ends_ms_after_press": round(t_end_in - t_press) if t_end_in else None,
        "zero_before_zoom_end_ms": round(t_end_in - s[gone]["t"]) if gone and t_end_in else None,
        "hidden_frames": len(opened),
        "frames_with_butterfly_layer_shown_while_open": sum(1 for x in in_dialog if x["layerVisible"] and x["layerOpacity"] > 0 and x["els"] > 0),
        "dialog_frames": len(in_dialog),
        "loop_running_frames_while_hidden": sum(1 for x in opened if x["running"]),
        "distinct_clock_values_while_hidden": len(clocks),
        "scheduler_held_all_hidden_frames": bool(held) and all(held),
        "lifetime_end_values_while_hidden": len(untils),
        "lifetime_end_moved_on_ms": round(after["until"] - before["until"]) if before and after and after["until"] < 1e15 and before["until"] < 1e15 else None,
        "hidden_for_ms": round(s[back]["t"] - s[gone]["t"]) if back and gone else None,
        "back_ms_after_close_click": round(s[back]["t"] - (s[close]["t"] - STEP)) if back else None,
        "fade_in_ms": round(s[full]["t"] - s[back]["t"] + STEP) if full and back else None,
        "zoom_out_ends_ms_after_close_click": round(s[m["closed"]]["t"] - (s[close]["t"] - STEP)),
        "pixel_proof_max_diff_while_open": max(r.pixels) if r.pixels else None,
        "pixel_proof_frames": len(r.pixels),
        "butterflies_after": len(s[-1]["butterflies"]),
    }


def lifetime_case(browser, base, vp, seed, query):
    """"Vedi" opened ~1.5 s before the appearance would end; open for 6 s."""
    ctx, page = open_page(browser, base, vp, query, visti=ALL, seed=seed)
    wait_butterflies(page)
    left = page.evaluate("() => { const a = window.__corridoio.state.animali; return a.scheduler.until - performance.now(); }")
    page.clock.run_for(max(0, int(left - 1500)))
    s0 = page.evaluate(SAMPLE_JS)
    remaining = s0["sched"]["until"] - s0["t"]
    page.locator(OPENERS["button"]).click()
    page.clock.run_for(6000)
    mid = page.evaluate("() => window.__corridoio.state.animali")
    page.locator("[data-zoom-chiudi]").click()
    t_close = page.evaluate("() => performance.now()")
    closed_at = None
    for _ in range(1000):
        page.clock.run_for(STEP)
        st = page.evaluate("() => window.__corridoio.state")
        if st["zoom"] is None:
            closed_at = page.evaluate("() => performance.now()")
            break
    page.clock.run_for(8000)
    a = page.evaluate("() => window.__corridoio.state.animali")
    leaves = [e for e in a["log"] if e["type"] == "leave" and e["at"] >= s0["t"]]
    out = {
        "remaining_at_press_ms": round(remaining),
        "phase_after_6s_open": mid["scheduler"]["phase"],
        "butterflies_after_6s_open": len(mid["farfalle"]["butterflies"]),
        "leave_events_while_open": sum(1 for e in leaves if e["at"] < t_close),
        "leave_ms_after_closed": round(leaves[0]["at"] - closed_at) if leaves and closed_at else None,
        "errors": list(page.errors),
    }
    ctx.close()
    return out


def reduced_case(browser, base, vp, query, seeds=range(1, 40)):
    """The one still butterfly (a seed whose still kind is butterflies)."""
    for seed in seeds:
        ctx, page = open_page(browser, base, vp, query, visti=ALL, seed=seed, reduced=True)
        settle(page, A["reducedMotion"]["appearDelayMs"] + A["reducedMotion"]["fadeMs"] + 600)
        still = page.evaluate("() => window.__corridoio.state.animali && window.__corridoio.state.animali.still")
        ctx.close()
        if still == "farfalle":
            r, errors = record(browser, base, vp, seed, query, "button", False, reduced=True)
            s = r.samples
            m = {x["label"]: x["sample"] for x in r.marks}
            press = m['"Vedi"']
            gone = next((k for k in range(press, len(s)) if s[k]["layerOpacity"] <= 0 or not s[k]["layerVisible"]), None)
            back = next((k for k in range(m["close"], len(s)) if s[k]["layerVisible"] and s[k]["layerOpacity"] > 0), None)
            full = next((k for k in range(back or 0, len(s)) if s[k]["layerOpacity"] >= 1), None) if back else None
            opened = s[m['"Vedi" open']:m["close"]]
            pos = lambda k: s[k]["butterflies"][0] if s[k]["butterflies"] else None  # noqa: E731
            return {
                "seed": seed,
                "fade_out_ms": round(s[gone]["t"] - (s[press]["t"] - STEP)) if gone else None,
                "frames_shown_while_open": sum(1 for x in opened if x["layerVisible"] and x["layerOpacity"] > 0),
                "dialog_frames": len(opened),
                "pixel_proof_max_diff_while_open": max(r.pixels) if r.pixels else None,
                "fade_in_ms": round(s[full]["t"] - s[back]["t"] + STEP) if full and back else None,
                "same_place": bool(pos(press - 1) and pos(-1) and abs(pos(press - 1)["x"] - pos(-1)["x"]) < 0.01 and abs(pos(press - 1)["y"] - pos(-1)["y"]) < 0.01),
                "shown_at_end": s[-1]["layerOpacity"] >= 1 and s[-1]["layerVisible"],
                "errors": errors,
            }
    return {"error": "no seed with a still butterfly"}


def open_cost(browser, base, vp, seed, query, touch=False, runs=3):
    """Real clock, 4x CPU: main-thread work and frame times for 4 s with "Vedi" open."""
    import animali as AN

    out = []
    for _ in range(runs):
        ctx, page = open_page(browser, base, vp, query, visti=ALL, clock=False, seed=seed, touch=touch)
        cdp = ctx.new_cdp_session(page)
        cdp.send("Performance.enable")
        cdp.send("Emulation.setCPUThrottlingRate", {"rate": 4})
        page.wait_for_function("() => { const a = window.__corridoio.state.animali; return a && a.current === 'farfalle' && a.farfalle.butterflies.length > 0; }", timeout=60_000)
        page.wait_for_timeout(5000)
        (page.locator("[data-corridoio-vedi]").tap if touch else page.locator("[data-corridoio-vedi]").click)()
        page.wait_for_function("() => window.__corridoio.state.zoom?.phase === 'open'", timeout=30_000)
        page.wait_for_timeout(1000)
        page.evaluate("""() => { window.__frames = []; let last = null;
          const tick = (t) => { if (last !== null) window.__frames.push(t - last); last = t; requestAnimationFrame(tick); };
          requestAnimationFrame(tick); }""")
        page.wait_for_timeout(200)
        m0 = {m["name"]: m["value"] for m in cdp.send("Performance.getMetrics")["metrics"]}
        page.evaluate("() => { window.__frames.length = 0; }")
        page.wait_for_timeout(4000)
        m1 = {m["name"]: m["value"] for m in cdp.send("Performance.getMetrics")["metrics"]}
        f = np.array(page.evaluate("() => window.__frames"))
        st = page.evaluate("() => { const f = window.__corridoio.state.animali.farfalle; return { n: f.butterflies.length, running: f.running }; }")
        ctx.close()
        span = float(f.sum()) / 1000
        out.append({"butterflies": st["n"], "loop_running": st["running"], "p95_ms": round(float(np.percentile(f, 95)), 1),
                    "task_ms_per_s": round(1000 * (m1["TaskDuration"] - m0["TaskDuration"]) / span, 1),
                    "script_ms_per_s": round(1000 * (m1["ScriptDuration"] - m0["ScriptDuration"]) / span, 2)})
    return out


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--out", required=True)
    parser.add_argument("--dist", default=str(ROOT / "dist"))
    parser.add_argument("--port", type=int, default=4401)
    parser.add_argument("--label", default="after")
    parser.add_argument("--video", action="store_true")
    parser.add_argument("--only", default="vedi,lifetime,reduced")
    parser.add_argument("--times", action="store_true")
    parser.add_argument("--baseline", help="dist/ of the build before, for --times")
    parser.add_argument("--ffmpeg", default=default_ffmpeg())
    args = parser.parse_args()
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    results = {}
    only = args.only.split(",")
    with sync_playwright() as p:
        if args.times:
            import animali as AN

            gpu = p.chromium.launch(args=AN.GPU_ARGS)
            builds = {args.label: args.dist}
            if args.baseline:
                builds["before"] = args.baseline
            for k, (label, dist) in enumerate(builds.items()):
                with serve(Path(dist), port=args.port + k) as base:
                    for vkey, vp, touch, q in (("desktop", VIEWPORTS["desktop"], False, "?n=3"), ("phone", AN.PHONE_TOUCH, True, "?n=5")):
                        results[f"{label}-{vkey}"] = open_cost(gpu, base, vp, 9, q, touch=touch)
                        print(label, vkey, json.dumps(results[f"{label}-{vkey}"]), flush=True)
            gpu.close()
            (out / f"vedi-d65-times-{args.label}.json").write_text(json.dumps(results, indent=1), encoding="utf-8")
            return
        with serve(Path(args.dist), port=args.port) as base:
            browser = p.chromium.launch(args=LAUNCH_ARGS)
            if "vedi" in only:
                for name, vp, seed, query in CASES:
                    for opener in OPENERS:
                        shots = args.video and opener == "button"
                        rec, errors = record(browser, base, vp, seed, query, opener, shots)
                        key = f"{name}-{opener}"
                        results[key] = {**analyse(rec), "errors": errors}
                        print(key, json.dumps(results[key]), flush=True)
                        if shots:
                            write_video(rec.frames, out / f"vedi-d65-{args.label}-{name}.mp4", args.ffmpeg)
                            mk = {x["label"]: x["frame"] for x in rec.marks}
                            strip(rec, mk['"Vedi"'], mk['"Vedi" open'], out / f"strip-vedi-d65-{args.label}-{name}-in.jpg")
                            strip(rec, mk["close"], mk["end"], out / f"strip-vedi-d65-{args.label}-{name}-out.jpg")
            if "lifetime" in only:
                for name, vp, seed, query in CASES:
                    results[f"lifetime-{name}"] = lifetime_case(browser, base, vp, seed, query)
                    print(f"lifetime-{name}", json.dumps(results[f"lifetime-{name}"]), flush=True)
            if "reduced" in only:
                for name, vp, _seed, query in CASES:
                    results[f"reduced-{name}"] = reduced_case(browser, base, vp, query)
                    print(f"reduced-{name}", json.dumps(results[f"reduced-{name}"]), flush=True)
            browser.close()
    (out / f"vedi-d65-{args.label}.json").write_text(json.dumps(results, indent=1), encoding="utf-8")


if __name__ == "__main__":
    sys.exit(main())
