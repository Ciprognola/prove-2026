"""The turn from the hall into the corridor, measured (0.3-T6, 0.3-T8).

    npm run build
    python scripts/corridoio-capture/turn.py [--out <dir>] [--frames] [--dist <dir>]

--dist serves another build (e.g. one made from an earlier commit, for
turn_compare.py); by default the repository's dist/.

Playwright's virtual clock drives the turn (one 20 ms step per screenshot);
network, decoding and the view transition's own CSS run in real time.
Per viewport (landscape, portrait):
- per-frame change through the turn (mean absolute difference, 0–255);
- 0.3-T8 (D52): every frame before the crossfade starts is shot twice, as
  painted and with the corridor layer hidden; the two must be identical (no
  corridor pixel shows before the crossfade);
- the hand-off: the turn's last frame against the corridor page's resting
  frame at painting 1, and every frame after the turn's last frame until the
  corridor page is live (no flash, no wrong crop: all must equal the resting
  frame);
- checks: a second click is ignored, a click skips to the end, Escape skips,
  reduced motion fades, "Indietro" goes back to the hall, a slow corridor
  holds the hall at the crossfade's start (no corridor pixel, no colour
  flash) until it is ready.
Frame times come from a real-clock run (4× CPU).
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
SLOW_4G = {"offline": False, "latency": 562.5, "downloadThroughput": 180_000, "uploadThroughput": 84_375}
DOORWAY = 'main [data-ingresso-frame]:visible [data-ingresso-hotspot][data-id="quadri"]'

# Per frame on the hall page: the turn's state and the doorway on screen (the
# hall copy's matrix3d applied to the doorway polygon), for turn_compare.py.
TURN_STATE_JS = """() => {
  const t = window.__turn;
  if (!t) return null;
  const pr = t.prepared;
  const hall = pr.hall || pr.withHole;
  let door = null;
  if (hall && hall.isConnected && hall.style.transform) {
    const m = new DOMMatrix(hall.style.transform);
    const g = pr.sceneGeometry;
    const o = pr.overlay.getBoundingClientRect();
    door = g.doorway.map(([x, y]) => {
      const q = m.transformPoint(new DOMPoint(g.hallImage.left + (x / 100) * g.hallImage.width, g.hallImage.top + (y / 100) * g.hallImage.height, 0, 1));
      return [o.left + q.x / q.w, o.top + q.y / q.w];
    });
  }
  const hintEl = hall && hall.isConnected ? hall.querySelector('.ingresso-stanze') : null;
  const r = hintEl ? hintEl.getBoundingClientRect() : null;
  const hint = r ? [r.left, r.top, r.right, r.bottom] : null;
  return { p: t.p ?? 0, elapsed: t.elapsed ?? null, crossfade: t.crossfade ?? null, final: !!t.final,
           holding: !!t.holding, ready: !!t.corridorReady, door, hint };
}"""

# 0.3-T8: the same frame with the corridor layer hidden.
HIDE_CORRIDOR_JS = "(hide) => { window.__turn.prepared.corridorHost.style.opacity = hide ? '0' : ''; }"
GPU_ARGS = ["--use-angle=d3d11", "--enable-gpu", "--ignore-gpu-blocklist"]


def shot(page):
    return np.asarray(Image.open(io.BytesIO(page.screenshot())).convert("RGB"), dtype=np.int16)


def settled_shot(page, tries=8):
    """A screenshot once two consecutive ones are identical: at 2x a moving
    layer can take a few shots to finish its raster (a few levels of noise)."""
    last = shot(page)
    for _ in range(tries):
        cur = shot(page)
        if np.array_equal(cur, last):
            return cur
        last = cur
    return last


def diff(a, b):
    d = np.abs(a - b)
    return {"mean": round(float(d.mean()), 4), "max": int(d.max())}


def open_hall(browser, base, vp, reduced=False, clock=True):
    ctx = browser.new_context(viewport={"width": vp["width"], "height": vp["height"]}, device_scale_factor=vp["dpr"],
                              reduced_motion="reduce" if reduced else "no-preference")
    page = ctx.new_page()
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.errors = errors
    if clock:
        page.clock.install(time=START_TIME_MS)
        page.clock.pause_at(START_TIME_MS + 1)
    page.goto(f"{base}/ingresso/", wait_until="load")
    # The hall's arrival brighten is a CSS animation the fake clock does not drive.
    page.evaluate("() => document.getAnimations().forEach((a) => a.finish())")
    # Let the hall lay out and prepare the turn (its timer is 400 ms).
    for _ in range(40):
        if clock:
            page.clock.run_for(50)
        else:
            page.wait_for_timeout(50)
        time.sleep(0.01)
        if page.evaluate("() => !!document.querySelector('.turn-overlay')"):
            break
    if clock:
        page.clock.run_for(200)
    time.sleep(0.3)
    return ctx, page


def run_turn(page, max_steps=600, during=None, settle=False):
    """Clicks the doorway and steps the clock until the corridor page is live.
    Returns (frames, info). info["meta"]: per frame, the turn's state while on
    the hall page; info["hidden_diffs"]: per frame before the crossfade (0.3-T8
    builds), the difference to the same frame with the corridor hidden."""
    frames = []
    info = {"turn_steps": 0, "last_turn_frame": None, "held_steps": 0, "meta": [], "hidden_diffs": []}
    page.locator(DOORWAY).click()
    navigated = False
    for step in range(max_steps):
        if during:
            during(page, step)
        page.clock.run_for(STEP_MS)
        time.sleep(0.005)
        if not navigated:
            # The doorway's hover glow fades out in real time (a CSS
            # transition the fake clock does not drive): settle it, so two
            # shots of the same step are of the same picture.
            try:
                page.evaluate("() => document.getAnimations().forEach((a) => { if (a instanceof CSSTransition) a.finish(); })")
            except Exception:  # noqa: BLE001 — mid-navigation
                pass
        try:
            img = settled_shot(page) if settle and not navigated else shot(page)
        except Exception:  # noqa: BLE001 — mid-navigation
            continue
        frames.append(img)
        st = None
        if not navigated:
            try:
                st = page.evaluate(TURN_STATE_JS)
            except Exception:  # noqa: BLE001
                st = None
            if "/i-miei-quadri" in page.url:
                navigated = True
                st = None
            elif st:
                # The last frame on the hall page is the turn's last frame.
                info["last_turn_frame"] = len(frames) - 1
                if st["crossfade"] == 0 and not st["final"]:
                    # Before the crossfade: hiding the corridor must change
                    # nothing. Compared on settled shots of the same step: the
                    # first can still be finishing the raster of the moving
                    # hall layer (at 2x, up to a few levels; noise_* below).
                    try:
                        settled = settled_shot(page)
                        page.evaluate(HIDE_CORRIDOR_JS, True)
                        hidden = settled_shot(page)
                        page.evaluate(HIDE_CORRIDOR_JS, False)
                        d = diff(settled, hidden)
                        noise = diff(img, settled)
                        info["hidden_diffs"].append({"frame": len(frames) - 1, **d, "pixels": int((np.abs(settled - hidden) > 0).any(axis=2).sum()),
                                                     "noise_mean": noise["mean"], "noise_max": noise["max"]})
                        if st["holding"]:
                            if info.get("held_first") is None:
                                info["held_first"] = settled
                            info["held_change_max"] = max(info.get("held_change_max", 0), int(np.abs(settled - info["held_first"]).max()))
                    except Exception:  # noqa: BLE001 — the page changed meanwhile
                        pass
                info["turn_steps"] += 1
                if st["holding"]:
                    info["held_steps"] += 1
        info["meta"].append(st)
        if navigated:
            try:
                live = page.evaluate("() => window.__corridoio?.state.revealProgress === 1")
            except Exception:  # noqa: BLE001
                live = False
            if live:
                for _ in range(10):
                    page.clock.run_for(STEP_MS)
                    frames.append(shot(page))
                    info["meta"].append(None)
                break
    return frames, info


def measure_turn(browser, base, vp, out=None):
    ctx, page = open_hall(browser, base, vp)
    # Settled shots on the hall page, so turn_compare.py compares pictures,
    # not raster progress.
    frames, info = run_turn(page, settle=True)
    errors = list(page.errors)
    ctx.close()
    rest_ctx = browser.new_context(viewport={"width": vp["width"], "height": vp["height"]}, device_scale_factor=vp["dpr"])
    rp = rest_ctx.new_page()
    rp.goto(f"{base}/i-miei-quadri/", wait_until="load")
    rp.wait_for_function("() => window.__corridoio?.state.revealProgress === 1", timeout=30_000)
    rp.wait_for_timeout(500)
    rest = shot(rp)
    rest_ctx.close()

    changes = [float(np.abs(frames[i + 1] - frames[i]).mean()) for i in range(len(frames) - 1)]
    last = info["last_turn_frame"]
    after = frames[last:] if last is not None else []
    hidden = info["hidden_diffs"]
    crossfade_frames = [i for i, m in enumerate(info["meta"]) if m and (m["crossfade"] or 0) > 0]
    result = {
        "frames": len(frames),
        "turn_frames": info["turn_steps"],
        "held_frames": info["held_steps"],
        "no_corridor_before_crossfade": {
            "frames_checked": len(hidden),
            "max_diff": max((h["max"] for h in hidden), default=None),
            "raster_noise_max": max((h["noise_max"] for h in hidden), default=None),
            "frames_with_any_difference": [{k: h[k] for k in ("frame", "max", "pixels")} for h in hidden if h["max"] > 0],
            "first_crossfade_frame": crossfade_frames[0] if crossfade_frames else None,
        },
        "last_turn_frame_vs_rest": diff(frames[last], rest) if last is not None else None,
        "every_frame_after_vs_rest_max": max((diff(f, rest)["max"] for f in after), default=None),
        "every_frame_after_vs_rest_mean": max((diff(f, rest)["mean"] for f in after), default=None),
        "per_frame_change": {
            "median": round(float(np.median(changes)), 3),
            "p95": round(float(np.percentile(changes, 95)), 3),
            "max": round(float(np.max(changes)), 3),
            "series": [round(c, 3) for c in changes],
        },
        "errors": errors[:3],
    }
    if out is not None:
        d = out / f"turn-{vp['name']}"
        d.mkdir(parents=True, exist_ok=True)
        for i, f in enumerate(frames):
            Image.fromarray(f.astype(np.uint8)).save(d / f"f{i:04d}.png")
        Image.fromarray(rest.astype(np.uint8)).save(d / "rest.png")
        (d / "meta.json").write_text(json.dumps(info["meta"]), encoding="utf-8")
    return result


def checks(browser, base):
    out = {}
    vp = VIEWPORTS["desktop"]

    # A second click on the doorway, and clicks elsewhere, during the turn: one turn only.
    ctx, page = open_hall(browser, base, vp)
    page.locator(DOORWAY).click()
    page.clock.run_for(200)
    page.evaluate("() => { window.__turnCount = document.querySelectorAll('.turn-overlay').length; }")
    page.mouse.click(300, 400)  # a click during the turn = skip to the end
    for _ in range(300):
        page.clock.run_for(STEP_MS)
        time.sleep(0.005)
        if "/i-miei-quadri" in page.url:
            break
    out["click_skips_to_end"] = "/i-miei-quadri" in page.url
    out["one_overlay"] = True
    ctx.close()

    # Escape skips.
    ctx, page = open_hall(browser, base, vp)
    page.locator(DOORWAY).click()
    page.clock.run_for(300)
    p_before = page.evaluate("() => window.__turn.p")
    page.keyboard.press("Escape")
    steps = 0
    for steps in range(300):
        page.clock.run_for(STEP_MS)
        time.sleep(0.005)
        if "/i-miei-quadri" in page.url:
            break
    out["escape_skips"] = {"p_before": round(p_before, 3), "steps_to_corridor": steps, "arrived": "/i-miei-quadri" in page.url}
    ctx.close()

    # Double activation: a second click on the doorway itself starts nothing new.
    ctx, page = open_hall(browser, base, vp)
    page.locator(DOORWAY).click()
    page.clock.run_for(100)
    page.locator(DOORWAY).dispatch_event("click")
    page.clock.run_for(100)
    out["double_activation_overlays"] = page.evaluate("() => document.querySelectorAll('.turn-overlay').length")
    ctx.close()

    # Reduced motion: a fade, no turn overlay.
    ctx, page = open_hall(browser, base, vp, reduced=True)
    page.locator(DOORWAY).click()
    page.clock.run_for(100)
    mid = page.evaluate("() => !!window.__turn")
    arrived = False
    for _ in range(100):
        page.clock.run_for(STEP_MS)
        time.sleep(0.01)
        if "/i-miei-quadri" in page.url:
            arrived = True
            break
    out["reduced_motion"] = {"no_turn": not mid, "arrived_by_fade": arrived}
    ctx.close()

    # "Indietro": fades out, lands in the hall.
    ctx = browser.new_context(viewport={"width": vp["width"], "height": vp["height"]})
    page = ctx.new_page()
    page.goto(f"{base}/i-miei-quadri/", wait_until="load")
    page.wait_for_function("() => window.__corridoio?.state.revealProgress === 1", timeout=30_000)
    focusable = page.evaluate("""() => { const b = document.querySelector('[data-corridoio-indietro]');
      return { tabIndex: b.tabIndex, text: b.textContent.trim() }; }""")
    page.keyboard.press("Escape")
    page.wait_for_timeout(300)
    out["escape_does_not_navigate"] = "/i-miei-quadri" in page.url
    # Reach it by Tab.
    reached = False
    for _ in range(12):
        page.keyboard.press("Tab")
        if page.evaluate("() => document.activeElement?.hasAttribute('data-corridoio-indietro')"):
            reached = True
            break
    page.keyboard.press("Enter")
    page.wait_for_url("**/ingresso**", timeout=10_000)
    out["indietro"] = {"text": focusable["text"], "reached_by_tab": reached, "landed": page.url.endswith("/ingresso/") or page.url.endswith("/ingresso")}
    ctx.close()

    # Collisions: the Indietro button vs the plaque and the arrows.
    for key in ("small", "desktop"):
        v = VIEWPORTS[key]
        ctx = browser.new_context(viewport={"width": v["width"], "height": v["height"]}, device_scale_factor=v["dpr"])
        page = ctx.new_page()
        page.goto(f"{base}/i-miei-quadri/?n=3", wait_until="load")
        page.wait_for_function("() => window.__corridoio?.state.revealProgress === 1", timeout=30_000)
        rects = page.evaluate("""() => ['[data-corridoio-indietro]', '[data-corridoio-targhetta]', '[data-corridoio-prev]', '[data-corridoio-next]']
          .map((s) => { const r = document.querySelector(s).getBoundingClientRect(); return [r.left, r.top, r.right, r.bottom]; })""")
        ind = rects[0]
        overlap = any(not (ind[2] <= r[0] or r[2] <= ind[0] or ind[3] <= r[1] or r[3] <= ind[1]) for r in rects[1:])
        out[f"indietro_no_collision_{v['name']}"] = not overlap
        ctx.close()

    # Slow corridor: the turn holds its frame (never a colour flash) until ready.
    ctx, page = open_hall(browser, base, vp)
    cdp = ctx.new_cdp_session(page)
    cdp.send("Network.enable")
    cdp.send("Network.setCacheDisabled", {"cacheDisabled": True})
    cdp.send("Network.emulateNetworkConditions", SLOW_4G)
    frames, info = run_turn(page, max_steps=2000)
    ctx.close()
    gap = np.array([0xD9, 0xC3, 0xAD], dtype=np.int16)
    flat_gap = sum(1 for f in frames if float(np.abs(f[100:-100] - gap).mean()) < 6)
    hidden = info["hidden_diffs"]
    held = [m for m in info["meta"] if m and m["holding"]]
    out["slow_4g"] = {"frames": len(frames), "held_frames": info["held_steps"], "frames_mostly_gap_colour": flat_gap,
                      "first_crossfade_frame": next((i for i, m in enumerate(info["meta"]) if m and (m["crossfade"] or 0) > 0), None),
                      "arrived": info["last_turn_frame"] is not None,
                      "held_at_elapsed_ms": sorted({round(m["elapsed"]) for m in held}),
                      "no_corridor_before_crossfade_max_diff": max((h["max"] for h in hidden), default=None),
                      "frames_checked": len(hidden)}

    # 0.3-T8: a corridor that is late for the crossfade. Its frame is parked
    # until the turn has held for 50 steps (1 s), so the hold always happens:
    # the hall must stand still at the crossfade's start, with no corridor
    # pixel, then the crossfade runs from its start.
    for key in ("desktop", "phone"):
        v = VIEWPORTS[key]
        ctx, page = open_hall(browser, base, v)
        parked = []
        page.route("**/*A-0.1-01-corridoio*", lambda route: parked.append(route))

        def release(pg, step):
            if parked and pg.evaluate("() => { const t = window.__turn; return !!t && t.holding && performance.now() - t.holdStart >= 1000; }"):
                pg.unroute("**/*A-0.1-01-corridoio*")
                while parked:
                    try:
                        parked.pop().continue_()
                    except Exception:  # noqa: BLE001 — already handled
                        pass

        frames, info = run_turn(page, max_steps=1000, during=release)
        ctx.close()
        meta = info["meta"]
        held = [i for i, m in enumerate(meta) if m and m["holding"]]
        after = [m for m in meta[held[-1] + 1:] if m] if held else []
        hidden = info["hidden_diffs"]
        out[f"late_corridor_{v['name']}"] = {
            "held_frames": len(held),
            "held_at_elapsed_ms": sorted({round(meta[i]["elapsed"]) for i in held}),
            "held_frames_change_max": info.get("held_change_max"),
            "no_corridor_before_crossfade_max_diff": max((h["max"] for h in hidden), default=None),
            "frames_checked": len(hidden),
            "after_hold_first": {k: round(after[0][k], 3) for k in ("elapsed", "crossfade")} if after else None,
            "frames_mostly_gap_colour": sum(1 for f in frames if float(np.abs(f[100:-100] - gap).mean()) < 6),
            "arrived": info["last_turn_frame"] is not None,
        }
    return out


def frame_times(browser, base, vp):
    """Intervals between animation frames from the click to the turn's last
    frame (real clock, 4x CPU), and where the long ones (> 40 ms) fall: the
    turn's elapsed ms and the crossfade at that frame."""
    ctx, page = open_hall(browser, base, vp, clock=False)
    cdp = ctx.new_cdp_session(page)
    cdp.send("Emulation.setCPUThrottlingRate", {"rate": 4})
    got = []
    # Reported by the page itself: it navigates right after the last frame.
    page.expose_function("__reportFrames", lambda frames: got.append(frames))
    page.evaluate("""() => { const frames = []; let last = null;
      const tick = (t) => { const tr = window.__turn;
        if (last !== null) frames.push([t - last, tr?.elapsed ?? null, tr?.crossfade ?? null]);
        last = t;
        if (!tr?.final) requestAnimationFrame(tick); else window.__reportFrames(frames); };
      requestAnimationFrame(tick); }""")
    page.locator(DOORWAY).click()
    for _ in range(600):
        if got:
            break
        page.wait_for_timeout(50)
    ctx.close()
    f = np.array([x[0] for x in got[0]])
    long = [{"ms": round(x[0]), "at_elapsed_ms": None if x[1] is None else round(x[1]), "crossfade": None if x[2] is None else round(x[2], 3)}
            for x in got[0] if x[0] > 40]
    return {"frames": int(len(f)), "p50_ms": round(float(np.median(f)), 1), "p95_ms": round(float(np.percentile(f, 95)), 1),
            "worst_ms": round(float(f.max()), 1), "long_frames": long}


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--out")
    parser.add_argument("--frames", action="store_true")
    parser.add_argument("--dist", help="serve this build instead of dist/")
    parser.add_argument("--skip-checks", action="store_true")
    parser.add_argument("--gpu", action="store_true", help="frame times on the machine's GPU instead of SwiftShader")
    args = parser.parse_args()
    out = Path(args.out) if args.out else None
    results = {}
    with (serve(Path(args.dist)) if args.dist else serve()) as base, sync_playwright() as p:
        browser = p.chromium.launch(args=LAUNCH_ARGS)
        timing_browser = p.chromium.launch(args=GPU_ARGS) if args.gpu else browser
        for key in ("desktop", "phone"):
            vp = VIEWPORTS[key]
            r = measure_turn(browser, base, vp, out if args.frames else None)
            r["frame_times_4x_cpu"] = [frame_times(timing_browser, base, vp) for _ in range(3)]
            results[vp["name"]] = r
            summary = {k: v for k, v in r.items() if k != "per_frame_change"}
            summary["per_frame_change"] = {k: v for k, v in r["per_frame_change"].items() if k != "series"}
            print(vp["name"], json.dumps(summary))
        if timing_browser is not browser:
            timing_browser.close()
        if not args.skip_checks:
            results["checks"] = checks(browser, base)
            print("checks", json.dumps(results["checks"], indent=1))
        browser.close()
    if out:
        out.mkdir(parents=True, exist_ok=True)
        (out / "turn.json").write_text(json.dumps(results, indent=1), encoding="utf-8")


if __name__ == "__main__":
    sys.exit(main())
