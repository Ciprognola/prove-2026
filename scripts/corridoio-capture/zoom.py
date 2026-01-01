"""'Vedi': the zoom into a painting, measured and recorded (0.3-T7).

    npm run build
    python scripts/corridoio-capture/zoom.py --out <dir> [--video] [--ffmpeg <path>]

Virtual clock, one 20 ms frame at a time:
- per-frame change through the zoom in and the zoom out (paintings 1, 4, 6, 7);
- the last zoom-out frame against the resting frame before "Vedi" (≤ 1/255);
- the zoomed painting's effective resolution: the chosen file's width
  against the device pixels it covers;
- checks: ♡ and cart saved and back after a reload, storage blocked, D51 on
  02/06/01, 08's metadata, skip by click and Escape, locks, focus (into the
  dialog, trapped, back on "Vedi"), aria-pressed, click outside, rotation
  while zoomed, reduced motion.
Frame times: real clock, 4× CPU. With --video: 25 fps videos (landscape and
portrait) and strips around the end of the zoom out.
"""

import argparse
import io
import json
import sys
import time
from pathlib import Path

import numpy as np
from PIL import Image

from corridor_common import VIEWPORTS, open_corridor, serve, state
from realtime import default_ffmpeg

STEP_MS = 20
LAUNCH_ARGS = ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"]
# This machine's real GPU (an integrated AMD Radeon 610M), for frame times
# closer to a device than software WebGL.
GPU_ARGS = ["--use-angle=d3d11", "--enable-gpu", "--ignore-gpu-blocklist"]


def shot(page):
    return np.asarray(Image.open(io.BytesIO(page.screenshot())).convert("RGB"), dtype=np.int16)


def zoom_state(page):
    return page.evaluate("() => window.__corridoio.state.zoom")


def run_until(page, cond, max_steps=400, step=STEP_MS, frames=None):
    for _ in range(max_steps):
        page.clock.run_for(step)
        time.sleep(0.003)
        if frames is not None:
            frames.append(shot(page))
        if cond():
            return True
    return False


def settle_panel(page):
    page.clock.run_for(400)


def zoom_cycle(page, vp):
    """Vedi → open → Chiudi → rest. Returns measurements."""
    rest_before = shot(page)
    frames_in = [rest_before]
    page.locator("[data-corridoio-vedi]").click()
    run_until(page, lambda: (zoom_state(page) or {}).get("phase") == "open", frames=frames_in)
    settle_panel(page)
    z = zoom_state(page)
    dpr = vp["dpr"]
    res = {"file_px": z["sharpFileWidth"], "device_px": round(z["sharpCssWidth"] * dpr, 1)}
    res["ratio"] = round(res["file_px"] / res["device_px"], 2) if res["device_px"] else None
    open_shot = shot(page)
    frames_out = [open_shot]
    page.locator("[data-zoom-chiudi]").click()
    run_until(page, lambda: zoom_state(page) is None, frames=frames_out)
    for _ in range(5):
        page.clock.run_for(STEP_MS)
        frames_out.append(shot(page))
    rest_after = frames_out[-1]
    last = frames_out[-6]  # the frame on which the zoom out ended
    focus_on_vedi = page.evaluate("() => document.activeElement?.hasAttribute('data-corridoio-vedi')")

    def changes(fr):
        c = [float(np.abs(fr[i + 1] - fr[i]).mean()) for i in range(len(fr) - 1)]
        return {"frames": len(c), "median": round(float(np.median(c)), 3), "p95": round(float(np.percentile(c, 95)), 3), "max": round(float(max(c)), 3)}

    d_last = np.abs(last - rest_before)
    d_after = np.abs(rest_after - rest_before)
    return {
        "zoom_in": changes(frames_in),
        "zoom_out": changes(frames_out[:-5]),
        "last_out_frame_vs_rest_before": {"mean": round(float(d_last.mean()), 4), "max": int(d_last.max())},
        "rest_after_vs_before": {"mean": round(float(d_after.mean()), 4), "max": int(d_after.max())},
        "resolution": res,
        "focus_back_on_vedi": focus_on_vedi,
        "frames": (frames_in, frames_out),
    }


def checks(browser, base):
    out = {}
    vp = VIEWPORTS["desktop"]

    # D51 and metadata.
    for n, expect in (("2", "carrello"), ("6", "riservato"), ("1", None), ("8", None)):
        ctx, page = open_corridor(browser, base, vp, f"?n={n}")
        page.locator("[data-corridoio-vedi]").click()
        run_until(page, lambda: (zoom_state(page) or {}).get("phase") == "open")
        info = page.evaluate("""() => {
          const d = document.querySelector('[data-quadro-zoom]');
          const vis = (s) => { const e = d.querySelector(s); return e && !e.hidden && !e.closest('[hidden]') ? e.textContent.trim() : null; };
          return { area: vis('[data-zoom-vendita]') !== null, prezzo: vis('[data-zoom-prezzo]'), carrello: vis('[data-zoom-carrello]'),
                   stato: vis('[data-zoom-stato]'), meta: vis('[data-zoom-meta]'), storia: vis('[data-zoom-storia-wrap]') !== null,
                   label: d.getAttribute('aria-label'), modal: d.matches(':modal'), contact: !!d.querySelector('a[href*="contatti"], [data-contact]') };
        }""")
        out[f"painting_{n}"] = info
        ctx.close()

    # ♡ and cart: toggled, aria-pressed, reload, reopen.
    ctx, page = open_corridor(browser, base, vp, "?n=2")
    page.locator("[data-corridoio-vedi]").click()
    run_until(page, lambda: (zoom_state(page) or {}).get("phase") == "open")
    page.locator("[data-zoom-piace]").click()
    page.locator("[data-zoom-carrello]").click()
    pressed = page.evaluate("() => [document.querySelector('[data-zoom-piace]').getAttribute('aria-pressed'), document.querySelector('[data-zoom-carrello]').getAttribute('aria-pressed'), document.querySelector('[data-zoom-carrello]').textContent.trim()]")
    stored = page.evaluate("() => localStorage.getItem('casa-di-marina.quadri')")
    page.reload(wait_until="load")
    for _ in range(300):
        page.clock.run_for(STEP_MS)
        time.sleep(0.005)
        if page.evaluate("() => window.__corridoio?.state.revealProgress === 1"):
            break
    page.locator("[data-corridoio-vedi]").click()
    run_until(page, lambda: (zoom_state(page) or {}).get("phase") == "open")
    after = page.evaluate("() => [document.querySelector('[data-zoom-piace]').getAttribute('aria-pressed'), document.querySelector('[data-zoom-carrello]').getAttribute('aria-pressed')]")
    out["like_and_cart"] = {"pressed": pressed, "stored": stored, "after_reload": after}

    # Focus: into the dialog, trapped by Tab; Escape walks out; back on Vedi.
    focus_in = page.evaluate("() => document.activeElement?.closest('[data-quadro-zoom]') !== null")
    trapped = True
    for _ in range(12):
        page.keyboard.press("Tab")
        if not page.evaluate("() => !!document.activeElement?.closest('[data-quadro-zoom]')"):
            trapped = False
    page.keyboard.press("Escape")
    run_until(page, lambda: zoom_state(page) is None)
    out["focus"] = {"into_dialog": focus_in, "trapped_over_12_tabs": trapped,
                    "back_on_vedi": page.evaluate("() => document.activeElement?.hasAttribute('data-corridoio-vedi')")}
    ctx.close()

    # Locks and skip: arrows and repeated presses ignored; a click / Escape skips.
    ctx, page = open_corridor(browser, base, vp, "?n=3")
    page.locator("[data-corridoio-vedi]").click()
    page.clock.run_for(300)
    for _ in range(3):
        page.keyboard.press("ArrowRight")
    locked = state(page)["index"] == 2 and page.evaluate("() => document.querySelector('[data-corridoio-vedi]').getAttribute('aria-disabled')") == "true"
    page.mouse.click(700, 400)  # skip
    steps = 0
    ok = run_until(page, lambda: (zoom_state(page) or {}).get("phase") == "open", max_steps=40)
    out["locks_and_click_skip"] = {"arrows_ignored_and_locked": locked, "click_skipped_to_open": ok}
    settle_panel(page)
    # Click on the wall outside the painting and panel closes.
    r = page.evaluate("() => { const r = document.querySelector('[data-zoom-panel]').getBoundingClientRect(); return [r.left, r.bottom]; }")
    page.mouse.click(r[0] + 20, min(r[1] + 40, 800))
    page.keyboard.press("Escape")  # skip the zoom out too
    ok2 = run_until(page, lambda: zoom_state(page) is None, max_steps=40)
    out["click_outside_closes_and_escape_skips"] = ok2
    out["walk_after_zoom"] = None
    page.keyboard.press("ArrowRight")
    run_until(page, lambda: not state(page)["busy"], max_steps=300)
    out["walk_after_zoom"] = state(page)["index"]
    ctx.close()

    # Storage blocked: the page still works.
    ctx = browser.new_context(viewport={"width": vp["width"], "height": vp["height"]})
    ctx.add_init_script("Object.defineProperty(window, 'localStorage', { get() { throw new Error('blocked'); } });")
    page = ctx.new_page()
    page.goto(f"{base}/i-miei-quadri/?n=2", wait_until="load")
    page.wait_for_function("() => window.__corridoio?.state.revealProgress === 1", timeout=30_000)
    page.locator("[data-corridoio-vedi]").click()
    page.wait_for_function("() => window.__corridoio.state.zoom?.phase === 'open'", timeout=30_000)
    page.locator("[data-zoom-piace]").click()
    out["storage_blocked"] = page.evaluate("() => document.querySelector('[data-zoom-piace]').getAttribute('aria-pressed')") == "true"
    ctx.close()

    # Rotation while zoomed: the stacked layout, painting inside its area.
    ctx, page = open_corridor(browser, base, vp, "?n=1")
    page.locator("[data-corridoio-vedi]").click()
    run_until(page, lambda: (zoom_state(page) or {}).get("phase") == "open")
    page.set_viewport_size({"width": 700, "height": 1100})
    page.wait_for_timeout(300)
    page.clock.run_for(200)
    geo = page.evaluate("""() => { const s = document.querySelector('[data-corridoio-scene]').getBoundingClientRect();
      const q = document.querySelector('[data-zoom-painting] .quadro').getBoundingClientRect();
      const p = document.querySelector('[data-zoom-panel]').getBoundingClientRect();
      return { scene: [s.left, s.top, s.width, s.height], painting: [q.left, q.top, q.right, q.bottom], panel: [p.left, p.top, p.right, p.bottom] }; }""")
    s = geo["scene"]
    out["rotation_while_zoomed"] = {
        "orientation": state(page)["orientation"],
        "painting_above_panel": geo["painting"][3] <= geo["panel"][1] + 1,
        "painting_inside_scene": geo["painting"][0] >= s[0] - 1 and geo["painting"][2] <= s[0] + s[2] + 1,
    }
    ctx.close()

    # Reduced motion: a crossfade, no camera move.
    ctx, page = open_corridor(browser, base, vp, "?n=1", reduced_motion=True)
    page.locator("[data-corridoio-vedi]").click()
    page.clock.run_for(100)
    mid = page.evaluate("() => !!document.querySelector('.corridoio-wall--ghost')")
    ok = run_until(page, lambda: (zoom_state(page) or {}).get("phase") == "open", max_steps=40)
    out["reduced_motion"] = {"crossfade_ghost": mid, "open_within_0_8s": ok}
    ctx.close()
    return out


def frame_times(browser, base, vp):
    ctx, page = open_corridor(browser, base, vp, "?n=1", clock=False)
    cdp = ctx.new_cdp_session(page)
    cdp.send("Emulation.setCPUThrottlingRate", {"rate": 4})
    page.evaluate("""() => { window.__frames = []; let last = null;
      const tick = (t) => { if (last !== null) window.__frames.push(t - last); last = t; requestAnimationFrame(tick); };
      requestAnimationFrame(tick); }""")
    page.locator("[data-corridoio-vedi]").click()
    page.wait_for_function("() => window.__corridoio.state.zoom?.phase === 'open'", timeout=30_000)
    page.wait_for_timeout(500)
    page.locator("[data-zoom-chiudi]").click()
    page.wait_for_function("() => window.__corridoio.state.zoom === null", timeout=30_000)
    f = np.array(page.evaluate("() => window.__frames"))
    ctx.close()
    return {"frames": int(len(f)), "p50_ms": round(float(np.median(f)), 1), "p95_ms": round(float(np.percentile(f, 95)), 1), "worst_ms": round(float(f.max()), 1)}


def record_video(browser, base, vp, out, ffmpeg, reduced=False):
    """Paintings 1, 4, 6, 7 in and out; ♡ and cart, reload, reopen; a skip."""
    import subprocess
    from capture import write_strip  # noqa: F401  (strip helper from the T4 capture)
    frames = []
    labels = []

    def rec(page, ms, label):
        for _ in range(ms // 40):
            page.clock.run_for(40)
            time.sleep(0.003)
            frames.append(page.screenshot())
            labels.append(label)

    def cycle(page, label, actions=None):
        page.locator("[data-corridoio-vedi]").click()
        rec(page, 2600, f"{label}: Vedi")
        if actions:
            actions(page)
        page.locator("[data-zoom-chiudi]").click()
        rec(page, 2400, f"{label}: Chiudi")

    strips = {}
    for n in ([1] if reduced else [1, 4, 6, 7]):
        ctx, page = open_corridor(browser, base, vp, f"?n={n}", reduced_motion=reduced)
        rec(page, 400, f"quadro {n}")
        if n == 1 and not reduced:
            # Zoom out: keep the frames around its end for the strip.
            page.locator("[data-corridoio-vedi]").click()
            rec(page, 2600, "quadro 1: Vedi")
            page.locator("[data-zoom-chiudi]").click()
            start = len(frames)
            rec(page, 2400, "quadro 1: Chiudi")
            strips["end"] = (frames[start + 35:start + 60], labels[start + 35:start + 60])
        else:
            cycle(page, f"quadro {n}")
        ctx.close()
    if not reduced:
        # ♡ and cart on 02, reload, reopen; then a skip.
        ctx, page = open_corridor(browser, base, vp, "?n=2")
        page.locator("[data-corridoio-vedi]").click()
        rec(page, 2600, "quadro 2: Vedi")
        page.locator("[data-zoom-piace]").click()
        rec(page, 400, "♡")
        page.locator("[data-zoom-carrello]").click()
        rec(page, 600, "Aggiungi al carrello")
        page.reload(wait_until="load")
        for _ in range(200):
            page.clock.run_for(20)
            time.sleep(0.005)
            if page.evaluate("() => window.__corridoio?.state.revealProgress === 1"):
                break
        rec(page, 400, "ricaricata")
        page.locator("[data-corridoio-vedi]").click()
        rec(page, 400, "skip")
        page.mouse.click(vp["width"] // 2, vp["height"] // 2)
        rec(page, 1200, "skip: subito aperto, ♡ e carrello ricordati")
        page.locator("[data-zoom-chiudi]").click()
        rec(page, 2400, "Chiudi")
        ctx.close()
    name = f"zoom-{'ridotto-' if reduced else ''}{vp['name']}"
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
    if "end" in strips:
        from capture import write_strip as ws
        fr, lb = strips["end"]
        ws(fr, [f"{l} +{(i + 35) * 40} ms" for i, l in enumerate(lb)], out / f"strip-zoomout-{vp['name']}.png",
           300 if vp["width"] > 800 else 120, 5 if vp["width"] > 800 else 9)
    return len(frames)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--out", required=True)
    parser.add_argument("--video", action="store_true")
    parser.add_argument("--ffmpeg", default=default_ffmpeg())
    args = parser.parse_args()
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    results = {}
    with serve() as base, sync_playwright() as p:
        browser = p.chromium.launch(args=LAUNCH_ARGS)
        for key in ("desktop", "phone"):
            vp = VIEWPORTS[key]
            for n in (1, 4, 6, 7):
                ctx, page = open_corridor(browser, base, vp, f"?n={n}")
                r = zoom_cycle(page, vp)
                ctx.close()
                r.pop("frames")
                results[f"{vp['name']}-quadro-{n}"] = r
                print(vp["name"], n, json.dumps(r))
            results[f"{vp['name']}-frame-times-swiftshader"] = frame_times(browser, base, vp)
            gpu = p.chromium.launch(args=GPU_ARGS)
            results[f"{vp['name']}-frame-times-gpu"] = frame_times(gpu, base, vp)
            gpu.close()
            print(vp["name"], "frame times", results[f"{vp['name']}-frame-times-swiftshader"], results[f"{vp['name']}-frame-times-gpu"])
        results["checks"] = checks(browser, base)
        print("checks", json.dumps(results["checks"], indent=1, ensure_ascii=False))
        if args.video:
            for key in ("desktop", "phone"):
                print("video", key, record_video(browser, base, VIEWPORTS[key], out, args.ffmpeg))
            print("video reduced", record_video(browser, base, VIEWPORTS["desktop"], out, args.ffmpeg, reduced=True))
        browser.close()
    (out / "zoom.json").write_text(json.dumps(results, indent=1, ensure_ascii=False), encoding="utf-8")


from playwright.sync_api import sync_playwright  # noqa: E402

if __name__ == "__main__":
    sys.exit(main())
