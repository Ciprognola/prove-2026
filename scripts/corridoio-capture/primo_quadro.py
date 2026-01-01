"""The first painting at once (0.3-T12b, D64), measured.

    npm run build
    python scripts/corridoio-capture/primo_quadro.py --out <dir> [--dist <dist>] [--port 4401] [--label after] [--runs 3]

- first view (real clock; desktop and phone; unthrottled, and on Chrome's
  "Fast 4G" with 4× CPU in portrait, cache off): every animation frame from
  the navigation, the corridor's opacity (the view's) and the centre
  canvas's as seen (its own times the view's). Reports, from the navigation:
  the first frame the corridor is visible, the frame it is fully shown, the
  frame the centre canvas is first visible and fully shown; and whether the
  canvas ever shows before the corridor does. With the image requests: when
  the current painting's wall image and its centre image were requested and
  done, at which priority (Chrome's, from the DevTools protocol), against
  the reveal's start;
- reduced motion: the same first view;
- the turn's arrival from the hall (virtual clock, 20 ms steps, as turn.py):
  per step, the turn's crossfade and the centre canvas in the turn's copy
  (its opacity times the crossfade), then on the corridor page from its
  first live frame. Reports when the canvas is first visible and full,
  against the crossfade.
--video (virtual clock, 20 ms steps): the first view from the navigation
and the turn's arrival, as videos and frame strips.
"""

import argparse
import io
import json
import subprocess
import sys
import time
from pathlib import Path

import numpy as np
from PIL import Image
from playwright.sync_api import sync_playwright

import corridor_common
from corridor_common import START_TIME_MS, VIEWPORTS, serve
from realtime import default_ffmpeg
import turn as turn_script

corridor_common.hide_centro = False
corridor_common.hide_farfalle = True

LAUNCH_ARGS = ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"]
# Chrome DevTools' "Fast 4G" preset (9 Mbit/s down, 1.5 up, 165 ms).
FAST_4G = {"offline": False, "latency": 165, "downloadThroughput": 1_012_500, "uploadThroughput": 168_750}

# Every animation frame from the start of the document: the corridor's
# opacity and the centre canvas's as seen.
LOG_JS = """(() => {
  const log = [];
  window.__primo = log;
  const op = (el) => (el ? Number(getComputedStyle(el).opacity) : 0);
  const frame = () => {
    const view = document.querySelector('[data-corridoio-view]');
    const c = document.querySelector('[data-centro-quadro]');
    const v = view ? op(view) : 0;
    const img = c && c.querySelector('img');
    log.push({ t: performance.now(), view: v, centro: c && img ? op(c) * v : 0,
               reveal: window.__corridoio ? window.__corridoio.state.revealProgress : 0 });
    if (log.length < 4000) requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
})()"""


def first_view(browser, base, vp, throttle=False, reduced=False, query=""):
    ctx = browser.new_context(viewport={"width": vp["width"], "height": vp["height"]}, device_scale_factor=vp["dpr"],
                              reduced_motion="reduce" if reduced else "no-preference",
                              has_touch=throttle, is_mobile=throttle)
    ctx.add_init_script(LOG_JS)
    page = ctx.new_page()
    cdp = ctx.new_cdp_session(page)
    cdp.send("Network.enable")
    cdp.send("Network.setCacheDisabled", {"cacheDisabled": True})
    prio = {}
    cdp.on("Network.requestWillBeSent", lambda e: prio.setdefault(e["request"]["url"], {"initial": e["request"].get("initialPriority"), "id": e["requestId"]}))

    def changed(e):
        for v in prio.values():
            if v["id"] == e["requestId"]:
                v["changed"] = e["newPriority"]
    cdp.on("Network.resourceChangedPriority", changed)
    if throttle:
        cdp.send("Network.emulateNetworkConditions", FAST_4G)
        cdp.send("Emulation.setCPUThrottlingRate", {"rate": 4})
    page.goto(f"{base}/i-miei-quadri/{query}", wait_until="commit")
    page.wait_for_function("() => window.__corridoio && window.__corridoio.state.revealProgress === 1", timeout=60_000)
    page.wait_for_timeout(1800 if not throttle else 2500)
    log = page.evaluate("() => window.__primo")
    info = page.evaluate("""() => {
      const s = window.__corridoio.state;
      const fig = document.querySelectorAll('[data-quadro]')[s.index];
      const wall = fig.querySelector('img');
      const centro = document.querySelector('[data-centro-quadro] img');
      const res = (src) => { if (!src) return null; const e = performance.getEntriesByName(src)[0];
        return e ? { start: Math.round(e.startTime), end: Math.round(e.responseEnd), kb: Math.round(e.transferSize / 1024) } : null; };
      const bg = document.querySelector('[data-corridoio-bg]');
      return { revealedAt: s.revealedAt, wall: { src: wall.currentSrc, fetchPriority: wall.fetchPriority, ...res(wall.currentSrc) },
               centro: centro ? { src: centro.currentSrc, fetchPriority: centro.fetchPriority || null, ...res(centro.currentSrc) } : null,
               bg: { src: bg.currentSrc, ...res(bg.currentSrc) } };
    }""")
    ctx.close()
    for k in ("wall", "centro", "bg"):
        if info.get(k) and info[k].get("src") in prio:
            p = prio[info[k]["src"]]
            info[k]["chrome_priority"] = p.get("changed") or p.get("initial")
            info[k]["chrome_initial_priority"] = p.get("initial")
    seen = next((r["t"] for r in log if r["view"] > 0), None)
    full = next((r["t"] for r in log if r["view"] >= 0.999), None)
    c_seen = next((r["t"] for r in log if r["centro"] > 0), None)
    c_full = next((r["t"] for r in log if r["centro"] >= 0.999), None)
    # The canvas against the corridor, frame by frame, while the reveal fades.
    fading = [r for r in log if 0 < r["view"] < 0.999]
    together = all(abs(r["centro"] - r["view"]) < 0.002 for r in fading) if fading else None
    return {
        "nav_to_corridor_visible_ms": round(seen) if seen else None,
        "nav_to_corridor_full_ms": round(full) if full else None,
        "nav_to_centro_visible_ms": round(c_seen) if c_seen else None,
        "nav_to_centro_full_ms": round(c_full) if c_full else None,
        "corridor_visible_to_centro_full_ms": round(c_full - seen) if c_full and seen else None,
        "centro_before_corridor": bool(c_seen is not None and seen is not None and c_seen < seen),
        "centro_fades_with_corridor": together,
        "fade_frames": len(fading),
        "images": info,
    }


def arrival(browser, base, vp):
    ctx, page = turn_script.open_hall(browser, base, vp)
    rows = []
    page.locator(turn_script.DOORWAY).click()
    t = 0
    on_corridor = None
    for step in range(700):
        page.clock.run_for(turn_script.STEP_MS)
        t += turn_script.STEP_MS
        time.sleep(0.005)
        try:
            r = page.evaluate("""() => {
              const tr = window.__turn;
              if (tr && !location.pathname.includes('i-miei-quadri')) {
                const c = document.querySelector('.turn-overlay [data-centro-quadro]');
                const own = c && c.querySelector('img') ? Number(getComputedStyle(c).opacity) : 0;
                return { where: 'hall', crossfade: tr.crossfade || 0, final: !!tr.final, centro: own * (tr.crossfade || 0), copyCentro: own };
              }
              const s = window.__corridoio && window.__corridoio.state;
              if (!s) return { where: 'loading' };
              const view = Number(getComputedStyle(document.querySelector('[data-corridoio-view]')).opacity);
              return { where: 'corridor', live: s.revealProgress === 1, view, centro: s.centro ? s.centro.opacity * view : 0 };
            }""")
        except Exception:  # noqa: BLE001 — mid-navigation
            continue
        r["t"] = t
        rows.append(r)
        if r["where"] == "corridor" and r.get("live"):
            if on_corridor is None:
                on_corridor = len(rows) - 1
            if len(rows) - on_corridor > 90:
                break
    ctx.close()
    hall = [r for r in rows if r["where"] == "hall"]
    cf = [r for r in hall if r["crossfade"] > 0]
    corr = [r for r in rows if r["where"] == "corridor" and r.get("live")]
    full = next((r["t"] for r in hall + corr if r["centro"] >= 0.999), None)
    seen_hall = next((r["t"] for r in hall if r["centro"] > 0), None)
    seen_corr = next((r["t"] for r in corr if r["centro"] > 0), None)
    return {
        "crossfade_start_ms": cf[0]["t"] if cf else None,
        "crossfade_end_ms": next((r["t"] for r in cf if r["crossfade"] >= 0.999), None),
        "copy_has_centro": any(r["copyCentro"] > 0 for r in hall),
        "centro_with_crossfade": all(abs(r["centro"] - r["crossfade"]) < 0.002 for r in cf) if cf else None,
        "centro_first_visible_ms": seen_hall if seen_hall is not None else seen_corr,
        "corridor_page_live_ms": corr[0]["t"] if corr else None,
        "centro_on_first_live_frame": round(corr[0]["centro"], 3) if corr else None,
        "centro_full_ms": full,
        "crossfade_end_to_centro_full_ms": (full - next((r["t"] for r in cf if r["crossfade"] >= 0.999), full)) if full and cf else None,
    }


def record_first_view(browser, base, vp, ms=2200):
    """Virtual clock from the navigation, a screenshot every 20 ms."""
    ctx = browser.new_context(viewport={"width": vp["width"], "height": vp["height"]}, device_scale_factor=1)
    page = ctx.new_page()
    page.clock.install(time=START_TIME_MS)
    page.clock.pause_at(START_TIME_MS + 1)
    page.goto(f"{base}/i-miei-quadri/", wait_until="commit")
    frames = []
    for _ in range(ms // 20):
        page.clock.run_for(20)
        time.sleep(0.02)
        try:
            frames.append(np.asarray(Image.open(io.BytesIO(page.screenshot(type="jpeg", quality=80))).convert("RGB")))
        except Exception:  # noqa: BLE001 — mid-navigation
            pass
    ctx.close()
    return frames


def record_arrival(browser, base, vp):
    ctx, page = turn_script.open_hall(browser, base, {**vp, "dpr": 1})
    frames, _ = turn_script.run_turn(page)
    for _ in range(60):
        page.clock.run_for(20)
        time.sleep(0.005)
        frames.append(turn_script.shot(page))
    ctx.close()
    return [f.astype(np.uint8) for f in frames]


def write_video(frames, path, ffmpeg):
    if not frames or not ffmpeg:
        return
    h, w = frames[0].shape[:2]
    proc = subprocess.Popen([ffmpeg, "-y", "-loglevel", "error", "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{w}x{h}", "-r", "50", "-i", "-",
                             "-vf", "scale=trunc(iw/2)*2:trunc(ih/2)*2", "-pix_fmt", "yuv420p", "-c:v", "libx264", "-crf", "26", str(path)], stdin=subprocess.PIPE)
    for f in frames:
        proc.stdin.write(np.ascontiguousarray(f[:h, :w, :3]).tobytes())
    proc.stdin.close()
    proc.wait()


def write_strip(frames, picks, path, width=320):
    ims = [Image.fromarray(frames[i]) for i in picks if i < len(frames)]
    if not ims:
        return
    h = int(ims[0].height * width / ims[0].width)
    out = Image.new("RGB", (width * 4, h * ((len(ims) + 3) // 4)), "white")
    for i, im in enumerate(ims):
        out.paste(im.resize((width, h)), ((i % 4) * width, (i // 4) * h))
    out.save(path, quality=82)


def videos(browser, base, out, label, ffmpeg):
    for name, vp in (("landscape", VIEWPORTS["desktop"]), ("portrait", VIEWPORTS["phone"])):
        f = record_first_view(browser, base, vp)
        write_video(f, out / f"primo-{label}-first-{name}.mp4", ffmpeg)
        # Every 120 ms over the first 1.9 s.
        write_strip(f, list(range(0, 96, 6))[:16], out / f"strip-primo-{label}-first-{name}.jpg")
        a = record_arrival(browser, base, vp)
        write_video(a, out / f"primo-{label}-arrival-{name}.mp4", ffmpeg)
        # From the crossfade's start (1.7 s), every 100 ms, to 1.5 s after the turn.
        start = 1700 // turn_script.STEP_MS
        write_strip(a, list(range(start, len(a), 5))[:16], out / f"strip-primo-{label}-arrival-{name}.jpg")
        print("video", label, name, len(f), len(a))


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--out", required=True)
    parser.add_argument("--dist", default=str(Path(__file__).resolve().parents[2] / "dist"))
    parser.add_argument("--port", type=int, default=4401)
    parser.add_argument("--label", default="after")
    parser.add_argument("--runs", type=int, default=3)
    parser.add_argument("--video", action="store_true")
    parser.add_argument("--ffmpeg", default=default_ffmpeg())
    args = parser.parse_args()
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    res = {}
    if args.video:
        with serve(Path(args.dist), port=args.port) as base, sync_playwright() as p:
            browser = p.chromium.launch(args=LAUNCH_ARGS)
            videos(browser, base, out, args.label, args.ffmpeg)
            browser.close()
        return
    with serve(Path(args.dist), port=args.port) as base, sync_playwright() as p:
        browser = p.chromium.launch(args=LAUNCH_ARGS)
        for name, vp, kw in (("desktop", VIEWPORTS["desktop"], {}), ("phone", VIEWPORTS["phone"], {}),
                             ("phone-fast4g-4xcpu", VIEWPORTS["phone"], {"throttle": True}),
                             ("desktop-reduced", VIEWPORTS["desktop"], {"reduced": True}), ("phone-n4", VIEWPORTS["phone"], {"query": "?n=4"})):
            runs = [first_view(browser, base, vp, **kw) for _ in range(args.runs)]
            keys = [k for k in runs[0] if k.endswith("_ms")]
            res[f"first-{name}"] = {"median": {k: (float(np.median([r[k] for r in runs if r[k] is not None])) if any(r[k] is not None for r in runs) else None) for k in keys},
                                    "runs": runs}
            print(name, json.dumps(res[f"first-{name}"]["median"]), runs[0]["centro_before_corridor"], runs[0]["centro_fades_with_corridor"])
        browser.close()
        browser = p.chromium.launch(args=LAUNCH_ARGS)
        for name, vp in (("desktop", VIEWPORTS["desktop"]), ("phone", VIEWPORTS["phone"])):
            res[f"arrival-{name}"] = arrival(browser, base, vp)
            print("arrival", name, json.dumps(res[f"arrival-{name}"]))
        browser.close()
    (out / f"primo-{args.label}.json").write_text(json.dumps(res, indent=1), encoding="utf-8")


if __name__ == "__main__":
    sys.exit(main())
