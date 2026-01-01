"""Records the /home reveal for the review page (0.2-T18): a 25 fps video and
a frame strip (one frame every 100 ms) per viewport.

    npm run build
    python scripts/reveal-capture/capture.py --out <dir> [--ffmpeg <path to ffmpeg>]

The page runs on Playwright's virtual clock, advanced 20 ms at a time with a
screenshot after each step, so the video shows the real GSAP timeline at its
exact timing (not wall-clock guesses). Needs the Chromium that Playwright
installs, and a full ffmpeg (`pip install imageio-ffmpeg` ships one; Playwright's
own ffmpeg build only reads its recorded videos, not image sequences).
"""

import argparse
import io
import subprocess
import sys
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont
from playwright.sync_api import sync_playwright

from common import open_reveal, serve, wait_for_canvas

STEP_MS = 20  # capture step; 40 ms (every 2nd) is the 25 fps video, 100 ms (every 5th) the strip
TAIL_MS = 600  # keep recording after the reveal ends: fade out, "Entra" appears
MAX_STEPS = 400

VIEWPORTS = [
    {"name": "desktop-1440x900", "width": 1440, "height": 900, "dpr": 1, "thumb": 360, "columns": 6},
    {"name": "phone-360x800", "width": 360, "height": 800, "dpr": 2, "thumb": 150, "columns": 11},
]

def default_ffmpeg():
    try:
        import imageio_ffmpeg

        return imageio_ffmpeg.get_ffmpeg_exe()
    except ImportError:
        return "ffmpeg"


def record(browser, base_url, viewport):
    config = {k: viewport[k] for k in ("width", "height", "dpr")}
    context, page = open_reveal(browser, base_url, config)
    wait_for_canvas(page)
    frames = [page.screenshot()]
    done_at = None
    for step in range(1, MAX_STEPS):
        page.clock.run_for(STEP_MS)
        frames.append(page.screenshot())
        if done_at is None and page.evaluate("() => document.querySelector('[data-reveal-skip]').hidden"):
            done_at = step
        if done_at is not None and (step - done_at) * STEP_MS >= TAIL_MS:
            break
    context.close()
    return frames


def write_video(frames, out_path, ffmpeg, scale_height=None):
    video_frames = frames[:: 40 // STEP_MS]
    tmp = out_path.parent / f"_{out_path.stem}_frames"
    tmp.mkdir(exist_ok=True)
    for i, png in enumerate(video_frames):
        (tmp / f"f{i:04d}.png").write_bytes(png)
    scale = ["-vf", f"scale=-2:{scale_height}"] if scale_height else []
    subprocess.run(
        [str(ffmpeg), "-y", "-loglevel", "error", "-framerate", "25", "-i", str(tmp / "f%04d.png"),
         *scale, "-c:v", "libx264", "-preset", "slow", "-crf", "20", "-pix_fmt", "yuv420p",
         "-movflags", "+faststart", str(out_path)],
        check=True,
    )
    for f in tmp.iterdir():
        f.unlink()
    tmp.rmdir()
    return len(video_frames)


def write_strip(frames, out_path, viewport):
    picks = frames[:: 100 // STEP_MS]
    thumb_w = viewport["thumb"]
    first = Image.open(io.BytesIO(picks[0])).convert("RGB")
    thumb_h = round(first.height * thumb_w / first.width)
    columns = viewport["columns"]
    rows = -(-len(picks) // columns)
    label_h = 16
    gap = 4
    sheet = Image.new("RGB", (columns * (thumb_w + gap) + gap, rows * (thumb_h + label_h + gap) + gap), (244, 240, 237))
    draw = ImageDraw.Draw(sheet)
    try:
        font = ImageFont.truetype("arial.ttf", 11)
    except OSError:
        font = ImageFont.load_default()
    for i, png in enumerate(picks):
        image = Image.open(io.BytesIO(png)).convert("RGB").resize((thumb_w, thumb_h), Image.LANCZOS)
        x = gap + (i % columns) * (thumb_w + gap)
        y = gap + (i // columns) * (thumb_h + label_h + gap)
        sheet.paste(image, (x, y + label_h))
        draw.text((x + 2, y + 2), f"{i * 100} ms", fill=(82, 45, 34), font=font)
    sheet.save(out_path, optimize=True)
    return len(picks)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--out", required=True)
    parser.add_argument("--ffmpeg", default=default_ffmpeg())
    args = parser.parse_args()
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)

    with serve() as base_url, sync_playwright() as p:
        browser = p.chromium.launch()
        for viewport in VIEWPORTS:
            frames = record(browser, base_url, viewport)
            video = out / f"reveal-{viewport['name']}.mp4"
            n_video = write_video(frames, video, args.ffmpeg)
            strip = out / f"strip-{viewport['name']}.png"
            n_strip = write_strip(frames, strip, viewport)
            print(f"{viewport['name']}: {len(frames)} captures, video {n_video} frames @25 fps "
                  f"({video.stat().st_size / 1024:.0f} KB), strip {n_strip} frames ({strip.stat().st_size / 1024:.0f} KB)")
        browser.close()


if __name__ == "__main__":
    sys.exit(main())
