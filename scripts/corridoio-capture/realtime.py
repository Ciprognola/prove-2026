"""Every painted frame of the corridor's load, in real time (0.3-T5).

    npm run build
    python scripts/corridoio-capture/realtime.py --out <dir> [--only <name>] [--cpu 4]

Uses Chrome's screencast (CDP `Page.startScreencast`), which delivers each
frame the compositor paints, with its timestamp, from before the navigation
until the resting view. Real network, real timers, real CSS animations; the
cold scenario adds DevTools' "Slow 4G" and a disabled cache, and --cpu slows
the CPU like DevTools' throttling (default 4×, a mid-range phone).

Scenarios per orientation: cold load on Slow 4G, warm load, ?n=4, arriving
from the hall through the "I miei quadri" doorway. For each it writes:
- a 25 fps video from the click / navigation start to 1.5 s after the reveal;
- a strip of the first second after navigation, 40 ms apart;
- realtime.json: per frame, its time and its difference from the final
  resting frame (scene only), fitted as alpha · rest + (1 − alpha) · gap
  (residual near 0 = only fading the resting view in).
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
from PIL import Image, ImageDraw, ImageFont
from playwright.sync_api import sync_playwright

from corridor_common import VIEWPORTS, serve

LAUNCH_ARGS = ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"]
SLOW_4G = {"offline": False, "latency": 562.5, "downloadThroughput": 180_000, "uploadThroughput": 84_375}
GAP = (0xD9, 0xC3, 0xAD)
SCENARIOS = [
    {"name": "cold-slow4g", "cold": True},
    {"name": "warm", "warm": True},
    {"name": "n4", "query": "?n=4"},
    {"name": "from-hall", "hall": True},
]


def default_ffmpeg():
    try:
        import imageio_ffmpeg

        return imageio_ffmpeg.get_ffmpeg_exe()
    except ImportError:
        return "ffmpeg"


def record(browser, base, vp, sc, cpu, delay_js_ms=0):
    context = browser.new_context(viewport={"width": vp["width"], "height": vp["height"]}, device_scale_factor=vp["dpr"])
    page = context.new_page()
    if delay_js_ms:
        # A script that arrives late (slow phone, slow network for the JS
        # only): reproduces a first paint before the scene script runs.
        def slow(route):
            time.sleep(delay_js_ms / 1000)
            route.continue_()

        page.route("**/_astro/*.js", slow)
    cdp = context.new_cdp_session(page)
    cdp.send("Network.enable")
    if sc.get("warm"):
        page.goto(f"{base}/i-miei-quadri", wait_until="load")
        page.wait_for_timeout(2500)
    if sc.get("hall"):
        page.goto(f"{base}/ingresso/", wait_until="load")
        page.wait_for_timeout(1500)
    else:
        page.goto("about:blank")
    if sc.get("cold"):
        cdp.send("Network.setCacheDisabled", {"cacheDisabled": True})
        cdp.send("Network.emulateNetworkConditions", SLOW_4G)
    if cpu > 1:
        cdp.send("Emulation.setCPUThrottlingRate", {"rate": cpu})

    frames = []

    def on_frame(params):
        frames.append((params["metadata"]["timestamp"], params["data"]))
        try:
            cdp.send("Page.screencastFrameAck", {"sessionId": params["sessionId"]})
        except Exception:  # noqa: BLE001
            pass

    cdp.on("Page.screencastFrame", on_frame)
    cdp.send("Page.startScreencast", {"format": "png", "everyNthFrame": 1,
                                      "maxWidth": vp["width"] * vp["dpr"], "maxHeight": vp["height"] * vp["dpr"]})
    time.sleep(0.3)
    t0 = time.time()
    if sc.get("hall"):
        page.locator('main [data-ingresso-frame]:visible [data-ingresso-hotspot][data-id="quadri"]').click()
        page.wait_for_url("**/i-miei-quadri**", timeout=60_000)
    else:
        page.goto(f"{base}/i-miei-quadri{sc.get('query', '')}", wait_until="commit", timeout=120_000)
    nav_wall = time.time()
    revealed_at = None
    deadline = time.time() + 90
    while time.time() < deadline:
        try:
            st = page.evaluate("() => window.__corridoio?.state ?? null")
        except Exception:  # noqa: BLE001
            st = None
        if st and revealed_at is None and st.get("revealed", True) and st.get("revealProgress", 1) >= 1:
            revealed_at = time.time()
        if revealed_at and time.time() - revealed_at > 1.5:
            break
        page.wait_for_timeout(50)
    cdp.send("Page.stopScreencast")
    box = page.evaluate("() => { const r = document.querySelector('[data-corridoio-scene]').getBoundingClientRect(); return {x: r.x, y: r.y, width: r.width, height: r.height}; }")
    context.close()
    return {"frames": frames, "t0": t0, "nav": nav_wall, "revealed": revealed_at, "box": box}


def analyse(rec, vp):
    box = rec["box"]
    imgs = [np.asarray(Image.open(io.BytesIO(base64.b64decode(d))).convert("RGB"), dtype=np.float64) for _, d in rec["frames"]]
    final = imgs[-1]
    s = final.shape[1] / vp["width"]
    x0, y0 = int(round(box["x"] * s)), int(round(box["y"] * s))
    x1, y1 = int(round((box["x"] + box["width"]) * s)), int(round((box["y"] + box["height"]) * s))
    rest = final[y0:y1, x0:x1]
    gap = np.array(GAP, dtype=np.float64)
    t_first = rec["frames"][0][0]
    out = []
    for (ts, _), img in zip(rec["frames"], imgs):
        crop = img[y0:y1, x0:x1]
        if crop.shape != rest.shape:
            out.append({"t_ms": round((ts - t_first) * 1000), "diff": None})
            continue
        den = ((rest - gap) ** 2).sum()
        alpha = float(np.clip(((crop - gap) * (rest - gap)).sum() / den, 0, 1)) if den else 1.0
        out.append({
            "t_ms": round((ts - t_first) * 1000),
            "diff": round(float(np.abs(crop - rest).mean()), 3),
            "alpha": round(alpha, 3),
            "residual": round(float(np.abs(crop - (alpha * rest + (1 - alpha) * gap)).mean()), 3),
        })
    return out


def resample(rec, fps=25):
    """Constant-rate frames from the screencast's change-driven ones."""
    frames = rec["frames"]
    start, end = frames[0][0], frames[-1][0]
    out, j = [], 0
    t = start
    while t <= end + 1e-9:
        while j + 1 < len(frames) and frames[j + 1][0] <= t:
            j += 1
        out.append((t - start, frames[j][1]))
        t += 1 / fps
    return out


def write_video(samples, path, ffmpeg):
    tmp = path.parent / f"_{path.stem}"
    tmp.mkdir(exist_ok=True)
    for i, (_, data) in enumerate(samples):
        (tmp / f"f{i:05d}.png").write_bytes(base64.b64decode(data))
    subprocess.run([str(ffmpeg), "-y", "-loglevel", "error", "-framerate", "25", "-i", str(tmp / "f%05d.png"),
                    "-vf", "scale=trunc(iw/2)*2:trunc(ih/2)*2", "-c:v", "libx264", "-preset", "slow", "-crf", "22",
                    "-pix_fmt", "yuv420p", "-movflags", "+faststart", str(path)], check=True)
    for f in tmp.iterdir():
        f.unlink()
    tmp.rmdir()


def write_strip(samples, path, start_s, thumb_w, columns, span_s=1.0, every=1):
    """Up to 25 frames from start_s over span_s, every `every`-th sample (40 ms at 25 fps)."""
    picks = [(t, d) for t, d in samples if start_s - 1e-6 <= t < start_s + span_s][::every][:25]
    first = Image.open(io.BytesIO(base64.b64decode(picks[0][1])))
    thumb_h = round(first.height * thumb_w / first.width)
    rows = -(-len(picks) // columns)
    sheet = Image.new("RGB", (columns * (thumb_w + 4) + 4, rows * (thumb_h + 20) + 4), (244, 240, 237))
    draw = ImageDraw.Draw(sheet)
    try:
        font = ImageFont.truetype("arial.ttf", 11)
    except OSError:
        font = ImageFont.load_default()
    for i, (t, d) in enumerate(picks):
        im = Image.open(io.BytesIO(base64.b64decode(d))).convert("RGB").resize((thumb_w, thumb_h), Image.LANCZOS)
        x = 4 + (i % columns) * (thumb_w + 4)
        y = 4 + (i // columns) * (thumb_h + 20)
        sheet.paste(im, (x, y + 16))
        draw.text((x + 2, y + 2), f"{round((t - start_s) * 1000)} ms", fill=(82, 45, 34), font=font)
    sheet.save(path, optimize=True)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--out", required=True)
    parser.add_argument("--only")
    parser.add_argument("--cpu", type=float, default=4)
    parser.add_argument("--ffmpeg", default=default_ffmpeg())
    parser.add_argument("--no-media", action="store_true")
    parser.add_argument("--delay-js", type=int, default=0, help="delay every /_astro/*.js response (ms)")
    args = parser.parse_args()
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    report_path = out / "realtime.json"
    report = json.loads(report_path.read_text(encoding="utf-8")) if report_path.exists() else {}
    with serve() as base, sync_playwright() as p:
        browser = p.chromium.launch(args=LAUNCH_ARGS)
        for key in ("desktop", "phone"):
            vp = VIEWPORTS[key]
            for sc in SCENARIOS:
                name = f"{sc['name']}-{vp['name']}" + (f"-js{args.delay_js}" if args.delay_js else "")
                if args.only and args.only not in name:
                    continue
                rec = record(browser, base, vp, sc, args.cpu, args.delay_js)
                frames = analyse(rec, vp)
                nav_ms = round((rec["nav"] - rec["frames"][0][0]) * 1000) if rec["frames"] else None
                visible = [f for f in frames if f["diff"] is not None and f["alpha"] > 0.02]
                summary = {
                    "screencast_frames": len(frames),
                    "first_visible_corridor_frame": visible[0] if visible else None,
                    "max_residual_of_visible_frames": max((f["residual"] for f in visible), default=None),
                    "final_frames_diff_max": max((f["diff"] for f in frames[-5:] if f["diff"] is not None), default=None),
                }
                report[name] = {"summary": summary, "frames": frames}
                print(name, json.dumps(summary))
                if not args.no_media:
                    samples = resample(rec)
                    write_video(samples, out / f"load-{name}.mp4", args.ffmpeg)
                    # Strip: the first second after the navigation starts.
                    # From the navigation start; from the hall, from the arrival.
                    nav_s = max(0.0, rec["nav"] - rec["t0"]) if sc.get("hall") else 0.0
                    write_strip(samples, out / f"strip-load-{name}.png", min(nav_s, samples[-1][0]),
                                300 if key == "desktop" else 120, 5 if key == "desktop" else 9)
                    # And one second around the reveal (200 ms before the first corridor frame).
                    first = summary["first_visible_corridor_frame"]
                    if first:
                        t_first = rec["frames"][0][0] + first["t_ms"] / 1000
                        start = max(0.0, t_first - rec["frames"][0][0] - 0.2)
                        write_strip(samples, out / f"strip-reveal-{name}.png", start,
                                    300 if key == "desktop" else 120, 5 if key == "desktop" else 9)
        browser.close()
    report_path.write_text(json.dumps(report, indent=1), encoding="utf-8")


if __name__ == "__main__":
    sys.exit(main())
