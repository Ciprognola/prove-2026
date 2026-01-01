"""Real-time recordings of the turn and of "Indietro" (0.3-T6, 0.3-T8).

    npm run build
    python scripts/corridoio-capture/turn_video.py --out <dir> [--cpu 4] [--only <name>] [--dist <dir>]
    python scripts/corridoio-capture/turn_video.py --side-by-side <0.3-T6 dir> <0.3-T8 dir> --out <dir>

--dist records another build (e.g. 0.3-T6's, for the side-by-side videos).

Chrome's screencast (every painted frame, real network and timers, view
transition included), CPU slowed like a mid-range phone. Per orientation:
- turn-warm: hall → turn → corridor, everything already cached;
- turn-slow4g: the same with DevTools' "Slow 4G" and the cache disabled
  from the click on (the corridor loads during the turn);
- turn-skip: a click 0.6 s into the turn skips to the end;
- indietro: the corridor's "Indietro" back to the hall.
Writes a 25 fps video and a strip around the hand-off (40 ms apart) for
each, a strip across the crossfade (0.3-T8 builds), and turn_video.json:
hold time, frames that are mostly the corridor's background colour (a
flash), and every frame after the turn's last frame against the final
resting frame. --side-by-side puts two such recordings next to each other.
"""

import argparse
import base64
import io
import json
import subprocess
import sys
import time
from pathlib import Path

import numpy as np
from PIL import Image

from corridor_common import VIEWPORTS, serve
from realtime import SLOW_4G, default_ffmpeg, resample, write_strip, write_video

from playwright.sync_api import sync_playwright

LAUNCH_ARGS = ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"]
DOORWAY = 'main [data-ingresso-frame]:visible [data-ingresso-hotspot][data-id="quadri"]'
GAP = np.array([0xD9, 0xC3, 0xAD], dtype=np.float64)
_scena = json.loads((Path(__file__).resolve().parents[2] / "src" / "data" / "corridoio-scena.json").read_text(encoding="utf-8"))
CROSSFADE_START_MS = _scena["turn"].get("crossfade", {}).get("startMs", 0)


def record(browser, base, vp, kind, cpu):
    ctx = browser.new_context(viewport={"width": vp["width"], "height": vp["height"]}, device_scale_factor=vp["dpr"])
    page = ctx.new_page()
    cdp = ctx.new_cdp_session(page)
    cdp.send("Network.enable")
    frames = []

    def on_frame(params):
        frames.append((params["metadata"]["timestamp"], params["data"]))
        try:
            cdp.send("Page.screencastFrameAck", {"sessionId": params["sessionId"]})
        except Exception:  # noqa: BLE001
            pass

    cdp.on("Page.screencastFrame", on_frame)
    # Screencast first, so the hall's own arrival has played before the click.
    cdp.send("Page.startScreencast", {"format": "png", "everyNthFrame": 1})
    start_url = f"{base}/i-miei-quadri/" if kind == "indietro" else f"{base}/ingresso/"
    page.goto(start_url, wait_until="load")
    if kind == "indietro":
        page.wait_for_function("() => window.__corridoio?.state.revealProgress === 1", timeout=30_000)
    page.wait_for_timeout(2500)
    if cpu > 1:
        cdp.send("Emulation.setCPUThrottlingRate", {"rate": cpu})
    if kind == "turn-slow4g":
        cdp.send("Network.setCacheDisabled", {"cacheDisabled": True})
        cdp.send("Network.emulateNetworkConditions", SLOW_4G)
    action_wall = time.time()
    hold = {"max_held_ms": 0}
    nav_wall = None
    xfade_wall = None
    if kind == "indietro":
        page.locator("[data-corridoio-indietro]").click()
        page.wait_for_url("**/ingresso**", timeout=30_000)
        nav_wall = time.time()
        page.wait_for_timeout(2000)
    else:
        page.locator(DOORWAY).click()
        if kind == "turn-skip":
            page.wait_for_timeout(600)
            page.mouse.click(vp["width"] // 2, vp["height"] // 2)
        deadline = time.time() + 60
        while time.time() < deadline and "/i-miei-quadri" not in page.url:
            try:
                held, xfade = page.evaluate("() => { const t = window.__turn; if (!t) return [0, 0]; return [t.held + (t.holdStart !== null ? performance.now() - t.holdStart : 0), t.crossfade ?? 0]; }")
                hold["max_held_ms"] = max(hold["max_held_ms"], round(held))
                if xfade > 0 and xfade_wall is None:
                    xfade_wall = time.time()
            except Exception:  # noqa: BLE001
                break
            page.wait_for_timeout(20)
        nav_wall = time.time()
        page.wait_for_function("() => window.__corridoio?.state.revealProgress === 1", timeout=60_000)
        page.wait_for_timeout(1500)
    cdp.send("Page.stopScreencast")
    ctx.close()
    return {"frames": frames, "action_wall": action_wall, "nav_wall": nav_wall, "xfade_wall": xfade_wall, "hold": hold}


def analyse(rec, vp):
    """Every painted frame from the click: frames that are mostly the
    background colour or white (a flash), and every frame from the navigation
    on against the final resting frame (the hand-off must not change it)."""
    frames = rec["frames"]
    imgs = [np.asarray(Image.open(io.BytesIO(base64.b64decode(d))).convert("RGB"), dtype=np.float64) for _, d in frames]
    final = imgs[-1]
    h = final.shape[0]
    band = slice(int(h * 0.3), int(h * 0.6))  # the scene, away from header, footer and controls
    after_click = [(ts, im) for (ts, _), im in zip(frames, imgs) if ts >= rec["action_wall"] + 0.3]
    flash = [round(ts - rec["action_wall"], 2) for ts, im in after_click
             if float(np.abs(im[band] - GAP).mean()) < 8 or float(im[band].mean()) > 235]
    after_nav = [im for (ts, _), im in zip(frames, imgs) if rec["nav_wall"] is not None and ts >= rec["nav_wall"] - 0.05]
    return {
        "screencast_frames": len(imgs),
        "flash_frames": flash,
        "after_navigation_vs_final_max_mean_diff": round(max((float(np.abs(im - final).mean()) for im in after_nav), default=0.0), 3),
    }


def side_by_side(left, right, out, ffmpeg):
    """Each video found in both dirs, left | right, starting together (both
    start 0.5 s before the click); the shorter one holds its last frame."""
    for a in sorted(left.glob("turn-*.mp4")):
        b = right / a.name
        if not b.exists():
            continue
        subprocess.run([str(ffmpeg), "-y", "-loglevel", "error", "-i", str(a), "-i", str(b), "-filter_complex",
                        "[0:v]tpad=stop_mode=clone:stop_duration=3[l];[1:v]tpad=stop_mode=clone:stop_duration=3[r];"
                        "[l][r]hstack=inputs=2,trim=duration=6,scale=trunc(iw/4)*2:trunc(ih/4)*2[v]",
                        "-map", "[v]", "-c:v", "libx264", "-preset", "slow", "-crf", "23", "-pix_fmt", "yuv420p",
                        "-movflags", "+faststart", str(out / f"side-{a.name}")], check=True)
        print("side-by-side", a.name)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--out", required=True)
    parser.add_argument("--cpu", type=float, default=4)
    parser.add_argument("--only")
    parser.add_argument("--ffmpeg", default=default_ffmpeg())
    parser.add_argument("--dist", help="record this build instead of dist/")
    parser.add_argument("--side-by-side", nargs=2, metavar=("LEFT", "RIGHT"), help="two output dirs of this script")
    args = parser.parse_args()
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    if args.side_by_side:
        side_by_side(Path(args.side_by_side[0]), Path(args.side_by_side[1]), out, args.ffmpeg)
        return
    report_path = out / "turn_video.json"
    report = json.loads(report_path.read_text(encoding="utf-8")) if report_path.exists() else {}
    with (serve(Path(args.dist)) if args.dist else serve()) as base, sync_playwright() as p:
        browser = p.chromium.launch(args=LAUNCH_ARGS)
        for key in ("desktop", "phone"):
            vp = VIEWPORTS[key]
            for kind in ("turn-warm", "turn-slow4g", "turn-skip", "indietro"):
                name = f"{kind}-{vp['name']}"
                if args.only and args.only not in name:
                    continue
                rec = record(browser, base, vp, kind, args.cpu)
                summary = analyse(rec, vp)
                summary["held_ms"] = rec["hold"]["max_held_ms"]
                t_first = rec["frames"][0][0]
                # Trim to 0.5 s before the click.
                samples = [(t, d) for t, d in resample(rec) if t >= max(0.0, rec["action_wall"] - t_first - 0.5)]
                t0 = samples[0][0]
                samples = [(t - t0, d) for t, d in samples]
                write_video(samples, out / f"{name}.mp4", args.ffmpeg)
                nav = rec["nav_wall"] - rec["action_wall"] + 0.5
                write_strip(samples, out / f"strip-{name}.png", max(0.0, nav - 0.5), 300 if key == "desktop" else 120, 5 if key == "desktop" else 9)
                if rec["xfade_wall"] is not None and kind != "turn-skip":
                    # 0.3-T8: across the crossfade and the hand-off, 80 ms apart,
                    # from 0.3 s before its configured start (plus any hold; the
                    # turn starts on the click). Polling the page for it lags.
                    xf = (CROSSFADE_START_MS + rec["hold"]["max_held_ms"]) / 1000 + 0.5 - 0.3
                    write_strip(samples, out / f"strip-crossfade-{name}.png", max(0.0, xf), 300 if key == "desktop" else 120,
                                5 if key == "desktop" else 9, span_s=2.0, every=2)
                    summary["crossfade_seen_at_s"] = round(rec["xfade_wall"] - rec["action_wall"], 2)
                summary["video_seconds"] = round(samples[-1][0], 2)
                report[name] = summary
                print(name, json.dumps(summary))
        browser.close()
    report_path.write_text(json.dumps(report, indent=1), encoding="utf-8")


if __name__ == "__main__":
    sys.exit(main())
