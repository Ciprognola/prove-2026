"""Butterflies during "Vedi" (0.3-T12b, D63), measured frame by frame.

    npm run build
    python scripts/corridoio-capture/vedi_farfalle.py --out <dir> [--dist <dist>] [--port 4399] [--video]

Virtual clock (Playwright), one animation frame (16 ms) per step, the
animals' seed pinned so that butterflies are on screen. For landscape and
portrait: the butterflies at rest (their own flight), then "Vedi" opened
(zoom in, open) and closed (zoom out), then at rest again. For every
butterfly and every frame, its screen displacement; the bound is the
fastest frame of its own flight at rest, enter and leave included (the
flight's own speed, see BOUND), and every frame of "Vedi" is held to it.
Also the keep-out from the open panel and the zoomed painting, frame by
frame, and the largest change between two frames of a butterfly's
keep-out push (a jump). --video writes the recordings and frame strips.
--sweep runs every painting, both orientations and the small phone, two
seeds. --times (real clock, 4x CPU, the machine's GPU; against --baseline):
frame times and main-thread work at rest, in a walk and in "Vedi" with
butterflies, and "Vedi" with geckos, desktop and a touch phone.
"""

import argparse
import io
import json
import sys
import time
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw

import corridor_common
from corridor_common import VIEWPORTS, serve
from playwright.sync_api import sync_playwright
from realtime import default_ffmpeg
from salta import ALL, open_page

corridor_common.hide_farfalle = False
corridor_common.hide_centro = False

ROOT = Path(__file__).resolve().parents[2]
SCENA = json.loads((ROOT / "src" / "data" / "corridoio-scena.json").read_text(encoding="utf-8"))
F = SCENA["farfalle"]
LAUNCH_ARGS = ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"]
STEP = 16
# Butterflies first (animali.py SEEDS); the query keeps them clear of the
# centre canvas as in 0.3-T12's dialog checks.
CASES = (
    ("landscape", VIEWPORTS["desktop"], 9, "?n=3"),
    ("portrait", VIEWPORTS["phone"], 9, "?n=5"),
)
# --sweep: every painting, both orientations and the small phone, other seeds.
SWEEP = tuple((f"{vk}-n{n}-s{seed}", VIEWPORTS[vk], seed, f"?n={n}") for vk in ("desktop", "phone", "small") for n in range(1, 7) for seed in (9, 2063))

SAMPLE_JS = """() => {
  const st = window.__corridoio.state;
  const s = document.querySelector('[data-corridoio-scene]').getBoundingClientRect();
  const r = (el) => { if (!el || !el.getClientRects().length) return null;
    if (getComputedStyle(el).visibility === 'hidden') return null;
    const b = el.getBoundingClientRect(); if (b.width === 0 && b.height === 0) return null;
    return { left: b.left - s.left, top: b.top - s.top, right: b.right - s.left, bottom: b.bottom - s.top }; };
  const dlg = document.querySelector('[data-quadro-zoom]');
  const panel = dlg.querySelector('[data-zoom-panel]');
  const a = st.animali;
  return {
    t: performance.now(), zoom: st.zoom && st.zoom.phase, busy: st.busy,
    open: dlg.open, panelOpacity: Number(getComputedStyle(panel).opacity),
    panel: dlg.open ? r(panel) : null,
    painting: dlg.open ? r(dlg.querySelector('[data-zoom-painting] .quadro')) : null,
    controls: r(document.querySelector('[data-corridoio-controls]')),
    butterflies: a ? a.farfalle.butterflies : [],
    spots: a ? a.farfalle.spots : [],
    keepOut: a ? a.farfalle.keepOut : [],
  };
}"""


def gap(b, r):
    dx = max(r["left"] - b["x"], 0, b["x"] - r["right"])
    dy = max(r["top"] - b["y"], 0, b["y"] - r["bottom"])
    return float(np.hypot(dx, dy)) - b["r"]


class Rec:
    def __init__(self, page, shots):
        self.page = page
        self.shots = shots
        self.samples = []
        self.frames = []
        self.marks = []

    def run(self, ms, phase):
        for _ in range(int(ms // STEP)):
            self.page.clock.run_for(STEP)
            time.sleep(0.001)
            s = self.page.evaluate(SAMPLE_JS)
            s["phase"] = phase
            self.samples.append(s)
            if self.shots and len(self.samples) % 3 == 0:
                self.frames.append(Image.open(io.BytesIO(self.page.screenshot(type="jpeg", quality=70))).convert("RGB"))

    def mark(self, label):
        self.marks.append({"label": label, "sample": len(self.samples), "frame": len(self.frames)})


def record(browser, base, vp, seed, query, shots):
    ctx, page = open_page(browser, base, vp, query, visti=ALL, seed=seed)
    # Until the appearance's butterflies are in and their entries are over.
    for _ in range(400):
        st = page.evaluate("() => window.__corridoio.state.animali")
        shown = [e["shown"] for e in (st or {}).get("log", []) if e["type"] == "start" and e["kind"] == "farfalle"]
        if st and st["current"] == "farfalle" and shown and len(st["farfalle"]["butterflies"]) == shown[-1]:
            break
        page.clock.run_for(200)
        time.sleep(0.001)
    page.clock.run_for(F["enterMs"]["max"] + 2 * F["staggerMs"] + 500)
    r = Rec(page, shots)
    r.mark("rest")
    r.run(5000, "rest")
    r.mark('"Vedi"')
    page.locator("[data-corridoio-vedi]").click()
    r.run(4500, "in")
    r.mark('"Vedi" open')
    r.run(2000, "open")
    r.mark("close")
    page.locator("[data-zoom-chiudi]").click()
    r.run(3500, "out")
    r.mark("rest again")
    r.run(3000, "after")
    errors = list(page.errors)
    ctx.close()
    return r, errors


def analyse(r):
    s = [x for x in r.samples if x["butterflies"]]
    n = min(len(x["butterflies"]) for x in s) if s else 0
    rest = [x for x in s if x["phase"] == "rest"]
    vedi = [x for x in s if x["phase"] in ("in", "open", "out")]
    per = []
    for i in range(n):
        def steps(xs):
            out = []
            for a, b in zip(xs, xs[1:]):
                out.append(float(np.hypot(b["butterflies"][i]["x"] - a["butterflies"][i]["x"], b["butterflies"][i]["y"] - a["butterflies"][i]["y"])))
            return out
        rs = steps(rest)
        # "Vedi" frames, with the frame before the press.
        k = s.index(vedi[0])
        vs = steps(s[k - 1:k + len(vedi)])
        worst = int(np.argmax(vs)) if vs else 0
        # Exact, frame by frame: its own path's step, plus at most its dodge
        # speed for that frame's time (the 0.3-T12b client exposes `own`).
        b0 = s[0]["butterflies"][i]
        over = 0
        own_steps = []
        if "own" in b0:
            frames = s[k - 1:k + len(vedi)]
            for a, b in zip(frames, frames[1:]):
                p, q = a["butterflies"][i], b["butterflies"][i]
                own = float(np.hypot(q["own"][0] - p["own"][0], q["own"][1] - p["own"][1]))
                own_steps.append(own)
                shown = float(np.hypot(q["x"] - p["x"], q["y"] - p["y"]))
                if shown > own + b0["dodgeMax"] * (b["t"] - a["t"]) / 1000 + 0.01:
                    over += 1
        # The same as one number: its fastest own frame at rest plus one frame of dodge.
        bound = max(rs) + b0["dodgeMax"] * STEP / 1000 if "dodgeMax" in b0 else None
        per.append({
            "bound_px_per_frame": round(bound, 2) if bound else None,
            "frames_over_exact_bound": over if "own" in b0 else None,
            "own_max_px_per_frame_during_vedi": round(max(own_steps), 2) if own_steps else None,
            "dodge_max_px": round(max(x["butterflies"][i].get("dodge", 0) for x in s), 0),
            "depthCm": round(s[0]["butterflies"][i]["depthCm"], 0),
            "sizePx": round(2 * s[0]["butterflies"][i]["r"], 1),
            "rest_max_px_per_frame": round(max(rs), 2),
            "rest_p95": round(float(np.percentile(rs, 95)), 2),
            "vedi_max_px_per_frame": round(max(vs), 2),
            "vedi_max_at": s[k - 1 + worst]["phase"],
            "vedi_p95": round(float(np.percentile(vs, 95)), 2),
            "vedi_path_px": round(sum(vs), 0),
            "vedi_net_px": round(float(np.hypot(s[k + len(vedi) - 1]["butterflies"][i]["x"] - s[k - 1]["butterflies"][i]["x"], s[k + len(vedi) - 1]["butterflies"][i]["y"] - s[k - 1]["butterflies"][i]["y"])), 0),
        })
    # Keep-out from the panel and the zoomed painting while they show.
    overlaps = 0
    min_gap = {"panel": 1e9, "painting": 1e9}
    shown = 0
    for x in s:
        if not x["open"] or x["panelOpacity"] <= 0:
            continue
        shown += 1
        for b in x["butterflies"]:
            for name in ("panel", "painting"):
                if x[name]:
                    g = gap(b, x[name])
                    min_gap[name] = min(min_gap[name], round(g, 1))
                    if g < 0:
                        overlaps += 1
    beneath = sum(1 for x in s if x["open"] and x["panelOpacity"] > 0 for b in x["butterflies"] if b.get("beneath"))
    spot_moves = 0
    for a, b in zip(s, s[1:]):
        if a["spots"] != b["spots"]:
            spot_moves += 1
    return {"butterflies": per, "dialog_frames": shown, "butterfly_frames_on_panel_or_painting": overlaps,
            "min_gap_px": {k: (v if v < 1e9 else None) for k, v in min_gap.items()}, "frames_with_flight_area_moving": spot_moves,
            "butterfly_frames_beneath_dialog_no_room": beneath,
            "frames": len(s)}


def strip(rec, start, end, path, count=8, width=360):
    frames = rec.frames[start:end]
    if not frames:
        return False
    pick = [frames[int(i * (len(frames) - 1) / max(1, count - 1))] for i in range(count)]
    w = width
    h = int(pick[0].height * w / pick[0].width)
    out = Image.new("RGB", (w * 4, h * ((count + 3) // 4)), "white")
    for i, f in enumerate(pick):
        out.paste(f.resize((w, h)), ((i % 4) * w, (i // 4) * h))
    ImageDraw.Draw(out)
    out.save(path, quality=82)
    return True


def write_video(frames, path, ffmpeg):
    import subprocess

    if not frames or not ffmpeg:
        return
    w, h = frames[0].size
    proc = subprocess.Popen([ffmpeg, "-y", "-loglevel", "error", "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{w}x{h}", "-r", "20.8333",
                             "-i", "-", "-vf", "scale=trunc(iw/2)*2:trunc(ih/2)*2", "-pix_fmt", "yuv420p", "-c:v", "libx264", "-crf", "26", str(path)], stdin=subprocess.PIPE)
    for f in frames:
        proc.stdin.write(f.tobytes())
    proc.stdin.close()
    proc.wait()


def times(p, builds, runs=3):
    import animali as A

    gpu = p.chromium.launch(args=A.GPU_ARGS)
    out = {}
    for label, base in builds.items():
        for vkey, vp, touch, q in (("desktop", VIEWPORTS["desktop"], False, "?n=3"), ("phone", A.PHONE_TOUCH, True, "?n=5")):
            r = {}
            for action, kind, seed in (("rest", "farfalle", 9), ("walk", "farfalle", 9), ("vedi", "farfalle", 9), ("vedi", "gechi", A.SEEDS["geckos2"])):
                r[f"{action}-{kind}"] = [A.frame_times(gpu, base, vp, action, seed, touch=touch, query=q if kind == "farfalle" else "?n=2") for _ in range(runs)]
            out[f"{label}-{vkey}"] = r
            print(label, vkey, json.dumps({a: [(x["p95_ms"], x["worst_ms"], x["task_ms_per_s"], x["animals"]) for x in v] for a, v in r.items()}))
    gpu.close()
    return out


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--out", required=True)
    parser.add_argument("--dist", default=str(ROOT / "dist"))
    parser.add_argument("--port", type=int, default=4399)
    parser.add_argument("--label", default="after")
    parser.add_argument("--video", action="store_true")
    parser.add_argument("--sweep", action="store_true")
    parser.add_argument("--times", action="store_true")
    parser.add_argument("--baseline", help="dist/ of the build before, for --times")
    parser.add_argument("--cases", help="only these sweep cases (comma-separated), samples kept")
    parser.add_argument("--ffmpeg", default=default_ffmpeg())
    args = parser.parse_args()
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    results = {}
    if args.times:
        with serve(Path(args.dist), port=args.port) as base, sync_playwright() as p:
            builds = {args.label: base}
            if args.baseline:
                with serve(Path(args.baseline), port=args.port + 1) as before:
                    builds["before"] = before
                    res = times(p, builds)
            else:
                res = times(p, builds)
        (out / f"times-{args.label}.json").write_text(json.dumps(res, indent=1), encoding="utf-8")
        return
    with serve(Path(args.dist), port=args.port) as base, sync_playwright() as p:
        browser = p.chromium.launch(args=LAUNCH_ARGS)
        chosen = SWEEP if args.sweep else CASES
        if args.cases:
            chosen = [x for x in SWEEP + CASES if x[0] in args.cases.split(",")]
        for name, vp, seed, query in chosen:
            rec, errors = record(browser, base, vp, seed, query, args.video)
            results[name] = {**analyse(rec), "errors": errors}
            print(name, json.dumps(results[name])[:1600])
            if args.video:
                write_video(rec.frames, out / f"vedi-{args.label}-{name}.mp4", args.ffmpeg)
                m = {x["label"]: x["frame"] for x in rec.marks}
                strip(rec, m['"Vedi"'], m['"Vedi" open'], out / f"strip-vedi-{args.label}-{name}-in.jpg")
                strip(rec, m["close"], m["rest again"], out / f"strip-vedi-{args.label}-{name}-out.jpg")
            if not args.sweep or args.cases:
                (out / f"vedi-{args.label}-{name}-samples.json").write_text(json.dumps(rec.samples), encoding="utf-8")
        browser.close()
    (out / f"vedi-{args.label}{'-sweep' if args.sweep else ''}.json").write_text(json.dumps(results, indent=1), encoding="utf-8")


if __name__ == "__main__":
    sys.exit(main())
