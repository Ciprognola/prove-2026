#!/usr/bin/env python3
"""Cuts the corridor's pieces out of the approved Corridoio (0.9.3-T1, D466).

The two approved pictures are one painted view each. This straightens their
walls, floor and beams (the inverse of the camera in corridoio-geometry.mjs)
and makes three pictures that repeat without a seam:

  muro.webp       plaster, one stretch (660 cm) wide and the wall high
  pavimento.webp  tiles, one stretch long and the corridor wide
  arredi.webp     beams, planks, end wall, plant, glass, wood (the places are
                  listed in src/lib/corridoio-stanza.mjs)

The sun on wall and floor is not in them: the renderer draws it. Run it again
only when the approved pictures change, then check the numbers below by eye:

  pip install numpy scipy pillow opencv-python-headless
  python3 scripts/corridoio-pezzi/genera.py
"""
import json
from pathlib import Path

import cv2
import numpy as np
from PIL import Image
from scipy.ndimage import gaussian_filter, gaussian_filter1d

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / "src/assets/corridoio"
SCENA = json.loads((ROOT / "src/data/corridoio-scena.json").read_text())
PASSO = SCENA["stanza"]["passoCm"]
W, H = 2048, 1024  # muro and pavimento, powers of two for WebGL 1


class Frame:
    """One approved picture with wallModel()'s camera."""

    def __init__(self, name):
        o = SCENA["orientations"][name]
        self.im = cv2.imread(str(ROOT / "assets/approved" / o["image"]["file"]))
        self.h, self.w = self.im.shape[:2]
        self.A = self.w / self.h
        self.vx, self.vy = o["vanishingPoint"]
        w = o["leftWall"]

        def slope(near, far):
            x = (near[0] + far[0]) / 2
            y = near[1] + (far[1] - near[1]) * (x - near[0]) / (far[0] - near[0])
            return abs(self.vy - y) / ((self.vx - x) * self.A)

        kt, kb = slope(w["nearTop"], w["farTop"]), slope(w["nearBottom"], w["farBottom"])
        self.wall = o["wallHeightCm"]
        self.eye = self.wall * kb / (kb + kt)
        self.d = self.eye / kb
        self.f = self.A / 2 / np.tan(np.radians(o["horizontalFovDeg"]) / 2)

    def sample(self, X, Y, Z):
        u = (self.vx + self.f * X / Z / self.A) * self.w - 0.5
        v = (self.vy - self.f * Y / Z) * self.h - 0.5
        return cv2.remap(self.im, u.astype(np.float32), v.astype(np.float32), cv2.INTER_LINEAR).astype(np.float32)

    def left(self, zs, ys, side=-1):
        Z, Y = np.meshgrid(zs, ys)
        return self.sample(np.full_like(Z, side * self.d), Y, Z)

    def floor(self, zs, xs):
        Z, X = np.meshgrid(zs, xs)
        return self.sample(X, np.full_like(Z, -self.eye), Z)

    def quad(self, points, w, h):
        """The four-cornered area `points` (px) made w × h."""
        m = cv2.getPerspectiveTransform(np.float32(points), np.float32([[0, 0], [w, 0], [w, h], [0, h]]))
        return cv2.warpPerspective(self.im, m, (w, h), flags=cv2.INTER_AREA)


L, P = Frame("orizzontale"), Frame("verticale")
STEP, OVERLAP = W // 3 + 1, 150  # px: three strips, each fading into the next
PX_PER_CM = STEP * 3 / PASSO
STRIP = np.arange(STEP + OVERLAP) / PX_PER_CM


def without_light(strip, keep=0.0):
    """Takes the slow changes of light out, keeps the brush strokes."""
    low = gaussian_filter(strip, (120, 120, 0), mode="nearest")
    return strip - low * (1 - keep) - (low * keep).mean((0, 1))


def ring(strips, cut):
    """Joins the strips in a ring. `cut`: along the line where they differ least (tiles), else a fade (plaster)."""
    h = strips[0].shape[0]
    out = np.zeros((h, STEP * len(strips), 3), np.float32)
    for i, strip in enumerate(strips):
        before, now = strips[i - 1][:, STEP:], strip[:, :OVERLAP]
        if cut:
            diff = ((gaussian_filter(before, (2, 2, 0)) - gaussian_filter(now, (2, 2, 0))) ** 2).sum(2)
            cost = diff.copy()
            for y in range(1, h):
                p = np.pad(cost[y - 1], 3, constant_values=1e12)
                cost[y] += np.min([p[k : k + OVERLAP] for k in range(7)], 0)
            mask = np.zeros((h, OVERLAP), np.float32)
            x = int(np.argmin(cost[-1]))
            for y in range(h - 1, -1, -1):
                mask[y, x:] = 1
                if y:
                    a = max(0, x - 3)
                    x = a + int(np.argmin(cost[y - 1, a : x + 4]))
            mask = gaussian_filter(mask, 1.2)
        else:
            t = np.linspace(0, 1, OVERLAP)
            mask = np.broadcast_to(t * t * (3 - 2 * t), (h, OVERLAP))
        out[:, i * STEP : (i + 1) * STEP] = strip[:, :STEP]
        out[:, i * STEP : i * STEP + OVERLAP] = before * (1 - mask[..., None]) + now * mask[..., None]
    return out


def muro():
    # Clear of the beams above and the skirting below; near the visitor, where it is painted finest.
    ys = np.linspace(P.wall * 0.905 - P.eye, P.wall * 0.028 - P.eye, H)
    left, right = P.left(256 + STRIP, ys), P.left(352 + STRIP, ys, side=1)
    strokes = ring([without_light(s) for s in (left, right[:, ::-1], left[::-1, ::-1])], cut=False)
    by_height = gaussian_filter1d(P.left(np.linspace(256, 330, 200), ys).mean(1), 40, axis=0)
    blots = gaussian_filter(np.random.default_rng(7).normal(size=(H, STEP * 3, 1)), (150, 120, 0), mode="wrap")
    wall = by_height[:, None] + strokes * 1.05 + blots / blots.std() * np.array([3.5, 4, 4.5])
    height = np.linspace(1, 0, H)[:, None, None]
    return wall * (1 - 0.17 * np.clip((height - 0.86) / 0.14, 0, 1) ** 1.5)


def pavimento():
    def strip(frame, z, left, right):
        return frame.floor(z + STRIP, np.linspace(-frame.d + left, frame.d - right, H))

    wide, tall = strip(L, 365, 26, 16), strip(P, 256, 12, 12)
    mean = np.array([72, 104, 176], np.float32)
    floor = ring([without_light(s, 0.12) + mean for s in (wide, tall[::-1], wide[::-1])], cut=True)
    edge = np.minimum(np.linspace(0, 1, H), np.linspace(1, 0, H))[:, None, None]
    return floor * (1 - 0.28 * np.exp(-edge / 0.045))


def plant():
    """The plant's mask in a crop of the landscape picture, and the crop's corner."""
    x0, y0 = 2800, 1500
    crop = L.im[y0:1830, x0:3060].copy()
    yy, xx = np.mgrid[: crop.shape[0], : crop.shape[1]]
    b, g, r = (crop[..., i].astype(int) for i in range(3))
    leaves = (g >= r - 6) & (g - b > 8) & (yy < 225) & (yy > 30)
    leaves |= (crop.max(2) < 120) & (yy > 60) & (yy < 225) & (xx > 50) & (xx < 205)
    pot = np.zeros(crop.shape[:2], np.uint8)
    cv2.fillPoly(pot, [np.int32([(79, 214), (177, 214), (176, 228), (170, 233), (163, 292), (92, 292), (85, 233), (80, 228)])], 1)
    cv2.ellipse(pot, (128, 214), (49, 6), 0, 0, 360, 1, -1)
    cv2.ellipse(pot, (127, 291), (43, 10), 0, 0, 360, 1, -1)
    mask = cv2.morphologyEx(leaves.astype(np.uint8) | pot, cv2.MORPH_CLOSE, np.ones((3, 3), np.uint8))
    count, label, stats, _ = cv2.connectedComponentsWithStats(mask)
    keep = [i for i in range(1, count) if stats[i, 4] > 120]
    return crop, np.isin(label, keep).astype(np.uint8), x0, y0


def arredi():
    atlas = np.zeros((1024, 1024, 4), np.uint8)

    def put(img, x, y, alpha=255):
        h, w = img.shape[:2]
        atlas[y : y + h, x : x + w, :3] = img
        atlas[y : y + h, x : x + w, 3] = alpha

    # Three beams of the tall picture: front, then underside. Points measured on it at 1116 px wide.
    k = P.w / 1116
    px = lambda *points: [(x * k, y * k) for x, y in points]
    y = 0
    for l, r, t, b, l2, r2, t2, b2 in [
        (75, 1047, 231, 289, 92, 1028, 295, 317),
        (163, 955, 379, 432, 176, 942, 437, 448),
        (224, 892, 488, 531, 238, 878, 535, 544),
    ]:
        put(P.quad(px((l, t), (r, t), (r, b), (l, b)), 1024, 96), 0, y)
        put(P.quad(px((l2 - 8, t2), (r2 + 8, t2), (r2, b2), (l2, b2)), 1024, 64), 0, y + 96)
        y += 160
    planks = P.quad(px((14, 118), (1104, 118), (1050, 222), (72, 222)), 1024, 160)
    put(planks, 0, y)

    crop, mask, cx, cy = plant()
    full = np.zeros(L.im.shape[:2], np.uint8)
    full[cy : cy + crop.shape[0], cx : cx + crop.shape[1]] = mask
    # The end wall without the plant: its clean left side, mirrored.
    x0, x1, y0, y1 = (round(v) for v in (0.452 * L.w, 0.548 * L.w, 0.409 * L.h, 0.5735 * L.h))
    end = cv2.inpaint(L.im[y0:y1, x0:x1], cv2.dilate(full[y0:y1, x0:x1], np.ones((7, 7))), 5, cv2.INPAINT_TELEA)
    n = 144
    t = np.clip((np.arange(n) - 2) / 18, 0, 1)[None, :, None]
    end[:, -n:] = end[:, -n:] * (1 - t) + end[:, :n][:, ::-1] * t
    end = cv2.resize(end, (448, 384), interpolation=cv2.INTER_AREA)
    end[276:, -222:] = end[276:, :222][:, ::-1]
    put(end, 0, 640)

    ys, xs = np.where(mask)
    area = np.s_[ys.min() - 3 : ys.max() + 2, xs.min() - 3 : xs.max() + 4]
    colour = cv2.inpaint(crop[area], 1 - cv2.erode(mask[area], np.ones((3, 3))), 5, cv2.INPAINT_TELEA)
    alpha = cv2.GaussianBlur(mask[area].astype(np.float32), (0, 0), 0.9)
    size = (220, 340)
    put(cv2.resize(colour, size, interpolation=cv2.INTER_CUBIC), 452, 660, (np.clip(cv2.resize(alpha, size), 0, 1) * 255).astype(np.uint8))

    # The end wall's window, seen straight on, is the glass of the side windows.
    u0, u1, v0, v1 = 0.4845 * L.w, 0.5165 * L.w, 0.4435 * L.h, 0.5195 * L.h
    put(L.quad([(u0, v0), (u1, v0), (u1, v1), (u0, v1)], 300, 384), 676, 640)

    # Lighter brown wood for sills and skirting: the planks' grain in the painted skirting's colour.
    grain = np.rot90(planks)[:384, 40:88].astype(np.float32).mean(2)
    grain = np.clip(grain / gaussian_filter(grain, 30), 0.8, 1.2)[..., None]
    put(np.clip(grain * np.array([54, 72, 124]), 0, 255).astype(np.uint8), 976, 640)
    return atlas


def save(name, img):
    if img.shape[2] == 3:
        img = cv2.resize(np.clip(img, 0, 255).astype(np.uint8), (W, H), interpolation=cv2.INTER_AREA)
        out = Image.fromarray(img[..., ::-1])
    else:
        out = Image.fromarray(img[..., [2, 1, 0, 3]])
    out.save(OUT / f"{name}.webp", quality=95, method=6)
    print(name, out.size, (OUT / f"{name}.webp").stat().st_size)


if __name__ == "__main__":
    OUT.mkdir(parents=True, exist_ok=True)
    save("muro", muro())
    save("pavimento", pavimento())
    save("arredi", arredi())
