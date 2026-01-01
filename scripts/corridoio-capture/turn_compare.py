"""The 0.3-T8 turn against the 0.3-T6 turn, frame by frame (D52).

    python scripts/corridoio-capture/turn.py --frames --skip-checks --dist <0.3-T6 build> --out <dir>/t6
    python scripts/corridoio-capture/turn.py --frames --skip-checks --out <dir>/t8
    python scripts/corridoio-capture/turn_compare.py <dir>/t6 <dir>/t8 [--out <dir>]

Both runs use the same virtual clock, but the turn may start an animation
frame or two later in one of them, so frames are paired by the turn's
progress p (the hall's pose depends on p alone): every 0.3-T8 frame before
its crossfade starts is paired with the 0.3-T6 frame of exactly the same p,
when there is one. The two are compared outside the doorway (the
doorway polygon as each build drew it, grown by 2 CSS px for anti-aliasing),
where the hall must be identical; inside it, 0.3-T6 showed the corridor and
0.3-T8 shows the hall's own doorway. Differences outside the doorway are
then located: inside the hint bar's box (0.3-T6 also let the corridor
through the hint bar as it faded) or elsewhere (a real change).
Writes compare.json and, with --out, a strip of sample frames side by side
with the doorway mask.
"""

import argparse
import json
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw


def load(d, i):
    return np.asarray(Image.open(d / f"f{i:04d}.png").convert("RGB"), dtype=np.int16)


def mask_for(shape, scale, doors, hints, grow_css=2):
    """Boolean mask (True = excluded): the doorways, grown; the hint boxes separately."""
    h, w = shape[:2]
    door = Image.new("L", (w, h), 0)
    draw = ImageDraw.Draw(door)
    g = grow_css * scale
    for poly in doors:
        if poly:
            pts = [(x * scale, y * scale) for x, y in poly]
            draw.polygon(pts, fill=255)
            draw.line(pts + [pts[0]], fill=255, width=int(2 * g + 1))
    hint = Image.new("L", (w, h), 0)
    hd = ImageDraw.Draw(hint)
    for b in hints:
        if b:
            hd.rectangle([b[0] * scale - g, b[1] * scale - g, b[2] * scale + g, b[3] * scale + g], fill=255)
    return np.asarray(door) > 0, np.asarray(hint) > 0


def compare(t6, t8, name, out=None):
    d6, d8 = t6 / f"turn-{name}", t8 / f"turn-{name}"
    m6 = json.loads((d6 / "meta.json").read_text(encoding="utf-8"))
    m8 = json.loads((d8 / "meta.json").read_text(encoding="utf-8"))
    scale = 2 if "phone" in name else 1
    rows = []
    samples = []
    by_p = {}
    for j, a in enumerate(m6):
        if a and not a["final"]:
            by_p.setdefault(round(a["p"], 9), j)
    unpaired = 0
    for i, b in enumerate(m8):
        if not b or b["crossfade"] is None or b["crossfade"] > 0 or b["final"]:
            continue
        j = by_p.get(round(b["p"], 9))
        if j is None:
            unpaired += 1
            continue
        a = m6[j]
        f6, f8 = load(d6, j), load(d8, i)
        door, hint = mask_for(f8.shape, scale, [a["door"], b["door"]], [a.get("hint"), b.get("hint")])
        d = np.abs(f6 - f8).max(axis=2)
        outside = ~door
        elsewhere = outside & ~hint
        rows.append({
            "frame": i,
            "t6_frame": j,
            "p": round(b["p"], 5),
            "elapsed_ms": b["elapsed"],
            "outside_doorway_max": int(d[outside].max()) if outside.any() else 0,
            "outside_doorway_mean": round(float(d[outside].mean()), 4) if outside.any() else 0.0,
            "outside_doorway_and_hint_max": int(d[elsewhere].max()) if elsewhere.any() else 0,
            "outside_doorway_and_hint_mean": round(float(d[elsewhere].mean()), 4) if elsewhere.any() else 0.0,
            "outside_doorway_and_hint_p999": float(np.percentile(d[elsewhere], 99.9)) if elsewhere.any() else 0.0,
            "inside_doorway_mean": round(float(d[door].mean()), 2) if door.any() else 0.0,
        })
        if out is not None and len(rows) % 12 == 1:
            samples.append((i, f6, f8, door | hint))
    result = {
        "frames_compared": len(rows),
        "frames_without_a_t6_frame_at_the_same_p": unpaired,
        "outside_doorway_max": max(r["outside_doorway_max"] for r in rows),
        "outside_doorway_and_hint_max": max(r["outside_doorway_and_hint_max"] for r in rows),
        "outside_doorway_and_hint_mean_max": max(r["outside_doorway_and_hint_mean"] for r in rows),
        "outside_doorway_and_hint_p999_max": max(r["outside_doorway_and_hint_p999"] for r in rows),
        "inside_doorway_mean_max": max(r["inside_doorway_mean"] for r in rows),
        "frames_with_any_difference_outside_doorway": [r["frame"] for r in rows if r["outside_doorway_max"] > 0],
        "frames_with_difference_outside_doorway_and_hint": [r["frame"] for r in rows if r["outside_doorway_and_hint_max"] > 0],
        "rows": rows,
    }
    if out is not None and samples:
        thumb_w = 240 if scale == 1 else 150
        tiles = []
        for i, f6, f8, door in samples:
            def thumb(img):
                im = Image.fromarray(img.astype(np.uint8))
                return im.resize((thumb_w, round(im.height * thumb_w / im.width)), Image.LANCZOS)
            dm = np.where(door[..., None], np.array([200, 60, 60], dtype=np.int16), (f8 * 0.5).astype(np.int16))
            tiles.append((i, thumb(f6), thumb(f8), thumb(dm)))
        th = tiles[0][1].height
        sheet = Image.new("RGB", (3 * (thumb_w + 4) + 4, len(tiles) * (th + 20) + 4), (244, 240, 237))
        draw = ImageDraw.Draw(sheet)
        for r, (i, a, b, c) in enumerate(tiles):
            y = 4 + r * (th + 20)
            draw.text((6, y + 2), f"0.3-T8 frame {i}: 0.3-T6 | 0.3-T8 | excluded (doorway, hint bar)", fill=(82, 45, 34))
            for k, im in enumerate((a, b, c)):
                sheet.paste(im, (4 + k * (thumb_w + 4), y + 16))
        sheet.save(out / f"compare-{name}.png", optimize=True)
    return result


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("t6")
    parser.add_argument("t8")
    parser.add_argument("--out")
    args = parser.parse_args()
    t6, t8 = Path(args.t6), Path(args.t8)
    out = Path(args.out) if args.out else t8
    out.mkdir(parents=True, exist_ok=True)
    report = {}
    for name in ("desktop-1440x900", "phone-390x844"):
        r = compare(t6, t8, name, out)
        report[name] = r
        print(name, json.dumps({k: v for k, v in r.items() if k != "rows"}))
    (out / "compare.json").write_text(json.dumps(report, indent=1), encoding="utf-8")


if __name__ == "__main__":
    sys.exit(main())
