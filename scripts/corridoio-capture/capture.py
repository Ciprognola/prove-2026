"""Records the corridor walk for the review page (0.3-T4): 25 fps videos and
frame strips around the start and the end of a step.

    npm run build
    python scripts/corridoio-capture/capture.py --out <dir> [--ffmpeg <path>]

Videos (virtual clock, one frame every 40 ms = 25 fps):
- desktop 1440×900: arrival, three steps forward (a press during the second
  is ignored), one back; then the last painting (opened at ?n=7, one step).
- phone 390×844 (the 9:16 frame): arrival, two steps forward, one back.
- reduced motion, desktop: one step as a crossfade.
Strips (desktop and phone, one frame every 40 ms): 400 ms around the start
of a step and 600 ms around its end.
"""

import argparse
import io
import subprocess
import sys
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont
from playwright.sync_api import sync_playwright

from corridor_common import VIEWPORTS, open_corridor, serve, set_css_animation_time, state

STEP_MS = 40
LAUNCH_ARGS = ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"]


def default_ffmpeg():
    try:
        import imageio_ffmpeg

        return imageio_ffmpeg.get_ffmpeg_exe()
    except ImportError:
        return "ffmpeg"


class Recorder:
    def __init__(self, page):
        self.page = page
        self.frames = []
        self.labels = []

    def shot(self, label=""):
        self.frames.append(self.page.screenshot())
        self.labels.append(label)

    def hold(self, ms, label=""):
        for _ in range(ms // STEP_MS):
            self.page.clock.run_for(STEP_MS)
            self.shot(label)

    def walk(self, key, label, press_again_at=None):
        self.page.keyboard.press(key)
        elapsed = 0
        while True:
            self.page.clock.run_for(STEP_MS)
            elapsed += STEP_MS
            if press_again_at is not None and elapsed == press_again_at:
                self.page.keyboard.press(key)  # ignored: the walk is locked
                label = f"{label} (tasto premuto di nuovo: ignorato)"
            self.shot(label)
            if not state(self.page)["busy"]:
                break

    def arrival(self, label="arrivo"):
        for ms in range(0, 840, STEP_MS):
            set_css_animation_time(self.page, ms)
            self.shot(label)


def open_for_video(browser, base, vp, query="", reduced=False):
    ctx, page = open_corridor(browser, base, vp, query, reduced_motion=reduced)
    set_css_animation_time(page, 0)
    return ctx, page


def write_video(frames, out_path, ffmpeg):
    tmp = out_path.parent / f"_{out_path.stem}_frames"
    tmp.mkdir(exist_ok=True)
    for i, png in enumerate(frames):
        (tmp / f"f{i:05d}.png").write_bytes(png)
    subprocess.run(
        [str(ffmpeg), "-y", "-loglevel", "error", "-framerate", "25", "-i", str(tmp / "f%05d.png"),
         "-vf", "scale=trunc(iw/2)*2:trunc(ih/2)*2", "-c:v", "libx264", "-preset", "slow", "-crf", "22",
         "-pix_fmt", "yuv420p", "-movflags", "+faststart", str(out_path)],
        check=True,
    )
    for f in tmp.iterdir():
        f.unlink()
    tmp.rmdir()


def write_strip(frames, labels, out_path, thumb_w, columns):
    first = Image.open(io.BytesIO(frames[0])).convert("RGB")
    thumb_h = round(first.height * thumb_w / first.width)
    rows = -(-len(frames) // columns)
    label_h, gap = 16, 4
    sheet = Image.new("RGB", (columns * (thumb_w + gap) + gap, rows * (thumb_h + label_h + gap) + gap), (244, 240, 237))
    draw = ImageDraw.Draw(sheet)
    try:
        font = ImageFont.truetype("arial.ttf", 11)
    except OSError:
        font = ImageFont.load_default()
    for i, png in enumerate(frames):
        image = Image.open(io.BytesIO(png)).convert("RGB").resize((thumb_w, thumb_h), Image.LANCZOS)
        x = gap + (i % columns) * (thumb_w + gap)
        y = gap + (i // columns) * (thumb_h + label_h + gap)
        sheet.paste(image, (x, y + label_h))
        draw.text((x + 2, y + 2), labels[i], fill=(82, 45, 34), font=font)
    sheet.save(out_path, optimize=True)


def strips(browser, base, vp, out, thumb_w, columns):
    ctx, page = open_corridor(browser, base, vp)
    duration = 3000
    frames, labels = [], []
    # 200 ms resting, then the first 200 ms of the step.
    for t in range(-200, 0, STEP_MS):
        page.clock.run_for(STEP_MS)
        frames.append(page.screenshot())
        labels.append(f"{t} ms (fermo)")
    page.keyboard.press("ArrowRight")
    for t in range(STEP_MS, 240, STEP_MS):
        page.clock.run_for(STEP_MS)
        frames.append(page.screenshot())
        labels.append(f"+{t} ms")
    write_strip(frames, labels, out / f"strip-start-{vp['name']}.png", thumb_w, columns)
    # Run to 400 ms before the end, then 400 ms before and 200 ms after.
    page.clock.run_for(duration - 400 - 200)
    frames, labels = [], []
    for t in range(duration - 400 + STEP_MS, duration + 240, STEP_MS):
        page.clock.run_for(STEP_MS)
        frames.append(page.screenshot())
        labels.append(f"{t} ms" + (" (fermo)" if t >= duration else ""))
    write_strip(frames, labels, out / f"strip-end-{vp['name']}.png", thumb_w, columns)
    ctx.close()


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--out", required=True)
    parser.add_argument("--ffmpeg", default=default_ffmpeg())
    args = parser.parse_args()
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)

    with serve() as base, sync_playwright() as p:
        browser = p.chromium.launch(args=LAUNCH_ARGS)

        # Desktop: arrival, 3 forward (a press during the 2nd), 1 back, last painting.
        ctx, page = open_for_video(browser, base, VIEWPORTS["desktop"])
        rec = Recorder(page)
        rec.arrival()
        rec.hold(600, "fermo")
        rec.walk("ArrowRight", "→ quadro 2")
        rec.hold(400, "fermo")
        rec.walk("ArrowRight", "→ quadro 3", press_again_at=1200)
        rec.hold(400, "fermo")
        rec.walk("ArrowRight", "→ quadro 4")
        rec.hold(400, "fermo")
        rec.walk("ArrowLeft", "← quadro 3")
        rec.hold(600, "fermo")
        ctx.close()
        ctx, page = open_for_video(browser, base, VIEWPORTS["desktop"], "?n=7")
        rec.page = page
        set_css_animation_time(page, 800)
        rec.hold(400, "?n=7")
        rec.walk("ArrowRight", "→ ultimo quadro")
        rec.hold(1000, "ultimo quadro: niente →")
        ctx.close()
        write_video(rec.frames, out / "corridoio-desktop-1440x900.mp4", args.ffmpeg)
        print(f"desktop: {len(rec.frames)} frames")

        # Phone: the 9:16 frame.
        ctx, page = open_for_video(browser, base, VIEWPORTS["phone"])
        rec = Recorder(page)
        rec.arrival()
        rec.hold(600, "fermo")
        rec.walk("ArrowRight", "→ quadro 2")
        rec.hold(400, "fermo")
        rec.walk("ArrowRight", "→ quadro 3")
        rec.hold(400, "fermo")
        rec.walk("ArrowLeft", "← quadro 2")
        rec.hold(600, "fermo")
        ctx.close()
        write_video(rec.frames, out / "corridoio-phone-390x844.mp4", args.ffmpeg)
        print(f"phone: {len(rec.frames)} frames")

        # Reduced motion.
        ctx, page = open_for_video(browser, base, VIEWPORTS["desktop"], reduced=True)
        set_css_animation_time(page, 800)
        rec = Recorder(page)
        rec.hold(600, "fermo")
        rec.walk("ArrowRight", "dissolvenza")
        rec.hold(600, "fermo")
        ctx.close()
        write_video(rec.frames, out / "corridoio-ridotto-1440x900.mp4", args.ffmpeg)
        print(f"reduced motion: {len(rec.frames)} frames")

        strips(browser, base, VIEWPORTS["desktop"], out, 300, 5)
        strips(browser, base, VIEWPORTS["phone"], out, 130, 10)
        browser.close()


if __name__ == "__main__":
    sys.exit(main())
