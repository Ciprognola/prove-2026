"""Measures the easel's geometry in the studio frames (0.5-T2, A-0.5-01).

A developer tool, not part of the build. Needs Python 3 with numpy and pillow:

    python scripts/studio-capture/measure.py

Reads assets/approved/A-0.5-01-studio.png and A-0.5-01-studio-verticale.png and
prints, per orientation, the values that go into src/data/studio-scena.json
(all as fractions of the image, 0-1): where the beams end, the mast's x, the
ledge's top face and front lip, the T-crossbar, the mast top and the feet.
The wall and the wood differ in lightness (wall >= ~150, wood <= ~130), which
is all the detection below relies on.
"""

import json
from pathlib import Path

import numpy as np
from PIL import Image

Image.MAX_IMAGE_PIXELS = None
ROOT = Path(__file__).resolve().parents[2]
FILES = {
    "orizzontale": "A-0.5-01-studio.png",
    "verticale": "A-0.5-01-studio-verticale.png",
}
WOOD_MAX = 135  # lightness below which a pixel on the easel is wood
WALL_MIN = 150  # lightness above which a pixel is plaster


def runs(mask):
    """[(start, end)] of the True runs of a 1-D mask (end exclusive)."""
    padded = np.concatenate([[False], mask, [False]])
    edges = np.flatnonzero(padded[1:] != padded[:-1])
    return list(zip(edges[::2], edges[1::2]))


def measure(path):
    rgb = np.asarray(Image.open(path).convert("RGB")).astype(np.float32)
    height, width, _ = rgb.shape
    lum = rgb.mean(axis=2)

    # Beam bottom: the wall starts where, down the centre columns, the dark
    # beam ends. Searched in the top 30 % of the frame.
    centre = lum[: int(0.30 * height), int(0.30 * width) : int(0.36 * width)].mean(axis=1)
    beam_bottom = next(y for y in range(int(0.04 * height), len(centre)) if centre[y] > WALL_MIN) / height

    # Mast: the wood run containing the image's centre at y = 0.22 (above the
    # T-crossbar, between its top and the crossbar).
    row = lum[int(0.23 * height), :]
    mast = next((a, b) for a, b in runs(row < WOOD_MAX) if a < width / 2 < b)
    mast_x = (mast[0] + mast[1]) / 2 / width

    # T-crossbar: rows on which the wood run at the centre is much wider than the mast.
    mast_w = mast[1] - mast[0]
    t_rows = []
    for y in range(int(0.15 * height), int(0.40 * height)):
        run = next(((a, b) for a, b in runs(lum[y, :] < WOOD_MAX) if a < width / 2 < b), None)
        if run and run[1] - run[0] > 2.2 * mast_w:
            t_rows.append(y)
    cross = (min(t_rows) / height, max(t_rows) / height) if t_rows else None

    # Mast top: the first row with wood at the centre.
    col = lum[:, int(mast_x * width)]
    mast_top = next(y for y in range(int(beam_bottom * height) + 5, len(col)) if col[y] < WOOD_MAX) / height

    # Ledge: from y = 0.54, the first row on which a wood run is wider than the
    # canvas-less gap beside the mast (> 0.1 of the width on landscape, 0.3 on portrait).
    min_w = (0.10 if width > height else 0.30) * width
    ledge_rows = []
    for y in range(int(0.54 * height), int(0.66 * height)):
        run = next(((a, b) for a, b in runs(lum[y, :] < WOOD_MAX) if a < width / 2 < b), None)
        if run and run[1] - run[0] > min_w:
            ledge_rows.append((y, run))
    ledge_top = ledge_rows[0][0] / height
    ledge_bottom = ledge_rows[-1][0] / height
    left = np.median([r[0] for _, r in ledge_rows]) / width
    right = np.median([r[1] for _, r in ledge_rows]) / width

    # The ledge's top face is the lighter band at its head, the groove below
    # is darker: the band ends where the lightness drops by a third.
    band = lum[ledge_rows[0][0] : ledge_rows[-1][0], int((left + 0.02) * width) : int((right - 0.02) * width)].mean(axis=1)
    top_face_end = ledge_rows[0][0] + next(i for i in range(2, len(band)) if band[i] < band[:3].mean() * 0.62)

    # Feet: the lowest row on which the left leg is still a wood run as wide as
    # a leg (the floor's shadow under the foot is a much wider dark run).
    leg_w = (0.012 if width > height else 0.035) * width
    feet = None
    for y in range(int(0.80 * height), int(0.97 * height)):
        window = lum[y, int((left - 0.08) * width) : int((left + 0.04) * width)]
        if any(0.5 * leg_w < b - a < 2.2 * leg_w for a, b in runs(window < 105)):
            feet = y
    feet = (feet or int(0.921 * height)) / height

    return {
        "mastX": round(float(mast_x), 4),
        "beamBottom": round(float(beam_bottom), 4),
        "mastTop": round(float(mast_top), 4),
        "feet": round(float(feet), 4),
        "tCrossbar": None if cross is None else [round(cross[0], 4), round(cross[1], 4)],
        "ledge": {"top": round(ledge_top, 4), "left": round(float(left), 4), "right": round(float(right), 4), "bottom": round(ledge_bottom, 4)},
        "ledgeTopFaceEnd": round(top_face_end / height, 4),
        "size": [width, height],
    }


if __name__ == "__main__":
    out = {name: measure(ROOT / "assets" / "approved" / file) for name, file in FILES.items()}
    print(json.dumps(out, indent=2))
