"""Geckos and alternating animals (0.3-T12, D55, D59, D61), measured and recorded.

    npm run build
    python scripts/corridoio-capture/animali.py --out <dir> [--only checks,proof,video,strips,d61,times,off]
        [--baseline <dist of the 0.3-T11 build>] [--off <dist built with animali.attivi false>]

Virtual clock (Playwright), with the animals' seed pinned (salta.SEED_JS), so
every visit is known in advance (the phases come from animali.mjs; seeds
chosen with a simulation of the scheduler, see SEEDS):
- checks.json: phases and alternation over a long visit; each appearance's
  natural exit (butterflies end beyond the picture's edge, geckos out of the
  picture, no fade: the layer's and every gecko's opacity stay at 1); two
  geckos at once; geckos on the wall during a walk (their wall position
  fixed while they stream past) and butterflies drifting (outwards forward,
  inwards back); a gecko placed further along the wall met by walking; on
  the phone the butterflies never nearer than the D61 limit; "Vedi" and
  "Salta a…" open with animals present (they stay and keep moving, out of
  the panel and the dialog); a long jump and "Indietro" (the scene takes
  them; a fresh phase after the quiet start); the centre canvas's fades
  change nothing; reduced motion (one still animal, still across a walk);
  a hidden tab stops their loops.
- proof.json: over the whole long recordings, frame by frame (every 40 ms),
  each gecko against every painting (wall cm, exact), the controls, plaque,
  "Salta a…" and "Indietro" (scene px), the centre canvas (cut by its edge,
  or wholly behind it, while it is shown) and the open panel or dialog; each
  butterfly against its keep-outs.
- --video: the long recordings (landscape, portrait), the walk that meets a
  gecko further along the wall, and reduced motion; frame strips.
- d61.png: the portrait frame with the plant, the windows counted from it,
  and the stretch of corridor the butterflies keep to on phones.
- times.json (real clock, 4× CPU, GPU): rest with butterflies, rest with
  geckos, a walk and "Vedi" with geckos, against the 0.3-T11 build
  (--baseline) and a build with the animals off (--off), desktop and a
  phone profile (portrait, touch); Chrome's main-thread task time.
- off.json (--off): a switched-off build loads none of the animals' code.
"""

import argparse
import io
import json
import subprocess
import sys
import time
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFont
from playwright.sync_api import sync_playwright

import corridor_common
from corridor_common import VIEWPORTS, serve
from realtime import default_ffmpeg
from salta import ALL, open_page

corridor_common.hide_farfalle = False
corridor_common.hide_centro = False

ROOT = Path(__file__).resolve().parents[2]
SCENA = json.loads((ROOT / "src" / "data" / "corridoio-scena.json").read_text(encoding="utf-8"))
A = SCENA["animali"]
F = SCENA["farfalle"]
G = SCENA["gechi"]
LAUNCH_ARGS = ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"]
GPU_ARGS = ["--use-angle=d3d11", "--enable-gpu", "--ignore-gpu-blocklist"]
FRAME = 40  # ms per recorded frame (25 fps)
PHONE_TOUCH = {"name": "phone-touch-390x844", "width": 390, "height": 844, "dpr": 2}

# Seeds, from the scheduler's simulation (the first phases of each visit;
# f = butterflies, g = geckos with their count and N = the first walks in,
# H = placed out of view; n = a phase of nothing; seconds):
SEEDS = {
    "butterflies": 9,     # f46 g42x1N f41 f48
    "geckos2": 34,        # g46x2N f44 f33 f28
    "long_landscape": 2063,  # f49 g44x2N f43 g38x1N
    "long_portrait": 2183,   # g48x2N f49 g43x1N g40x1H
    "hidden": 21,         # g36x1H …: placed 9.6 m along (desktop: met after one walk)
    "hidden_phone": 98,   # g25x1H …: placed 6.7 m along (phone: met after three walks)
}

SAMPLE_JS = """() => {
  const c = window.__corridoio;
  const st = c.state;
  const s = document.querySelector('[data-corridoio-scene]').getBoundingClientRect();
  const r = (el) => { if (!el || el.hidden || !el.getClientRects().length) return null;
    const cs = getComputedStyle(el); if (cs.visibility === 'hidden') return null;
    const b = el.getBoundingClientRect(); if (b.width === 0 && b.height === 0) return null;
    return { left: b.left - s.left, top: b.top - s.top, right: b.right - s.left, bottom: b.bottom - s.top }; };
  const a = st.animali;
  const zoomPanel = document.querySelector('[data-quadro-zoom]').open ? r(document.querySelector('[data-zoom-panel]')) : null;
  const menu = document.querySelector('[data-salta-menu]').open ? r(document.querySelector('[data-salta-menu]')) : null;
  const view = document.querySelector('[data-corridoio-view]');
  return {
    t: performance.now(),
    index: st.index, busy: st.busy, cameraZ: st.cameraZ, zoom: st.zoom && st.zoom.phase, jump: st.jump,
    viewOpacity: view.style.opacity === '' ? Number(getComputedStyle(view).opacity) : Number(view.style.opacity),
    centro: { opacity: st.centro.opacity, visible: st.centro.visible, rect: r(document.querySelector('[data-centro-quadro]')) },
    rects: { controls: r(document.querySelector('[data-corridoio-controls]')), plaque: r(document.querySelector('[data-corridoio-targhetta]')),
             salta: r(document.querySelector('[data-salta]')), indietro: r(document.querySelector('[data-corridoio-indietro]')), panel: zoomPanel, menu },
    scene: { width: s.width, height: s.height },
    box: st.box,
    animali: a ? { current: a.current, still: a.still, phase: a.scheduler.phase, kind: a.scheduler.kind,
      geckos: a.gechi.geckos, gview: a.gechi.view, butterflies: a.farfalle.butterflies, fkeep: a.farfalle.keepOut,
      layerOpacity: getComputedStyle(document.querySelector('[data-farfalle]')).opacity,
      geckoOpacity: [...document.querySelectorAll('.geco')].map((e) => getComputedStyle(e).opacity),
      geckoEls: document.querySelectorAll('.geco').length, butterflyEls: document.querySelectorAll('.farfalla').length,
      fRunning: a.farfalle.running, gRunning: a.gechi.running, log: a.log.length } : null,
  };
}"""


def sample(page):
    return page.evaluate(SAMPLE_JS)


def astate(page):
    return page.evaluate("() => window.__corridoio.state.animali")


def run(page, ms, each=None, step=FRAME):
    for _ in range(int(ms // step)):
        page.clock.run_for(step)
        time.sleep(0.001)
        if each:
            each()


def run_until(page, cond, limit_ms=120_000, step=200, each=None):
    """Runs the clock until cond(sample) holds; returns the sample (or None)."""
    waited = 0
    while waited < limit_ms:
        s = sample(page)
        if cond(s):
            return s
        page.clock.run_for(step)
        waited += step
        time.sleep(0.001)
        if each:
            each(s)
    return None


def visible_geckos(s):
    return [g for g in (s["animali"] or {}).get("geckos", []) if g["visible"]]


def box_overlap(a, b):
    if not a or not b:
        return False
    return a["right"] > b["left"] and a["left"] < b["right"] and a["bottom"] > b["top"] and a["top"] < b["bottom"]


def inside(a, b):
    return a["left"] >= b["left"] and a["right"] <= b["right"] and a["top"] >= b["top"] and a["bottom"] <= b["bottom"]


def circle_rect_gap(b, r):
    dx = max(r["left"] - b["x"], 0, b["x"] - r["right"])
    dy = max(r["top"] - b["y"], 0, b["y"] - r["bottom"])
    return float(np.hypot(dx, dy)) - b["r"]


def vp_px(s):
    o = SCENA["orientations"]["verticale" if s["scene"]["height"] > s["scene"]["width"] else "orizzontale"]
    b = s["box"]
    return (b["left"] + o["vanishingPoint"][0] * b["width"], b["top"] + o["vanishingPoint"][1] * b["height"])


# ---------------------------------------------------------------------------
# The keep-out proof, frame by frame
# ---------------------------------------------------------------------------

def proof_frame(s, acc):
    """Adds one frame's overlaps to `acc` (see proof.json)."""
    a = s["animali"]
    if not a:
        return
    acc["frames"] += 1
    moving = s["busy"] or (s["zoom"] not in (None, "open"))
    when = "moving" if moving else ("dialog" if (s["rects"]["panel"] or s["rects"]["menu"]) else "rest")
    margin = G["wallMarginCm"]
    obstacles = (a["gview"] or {}).get("obstacles") or []
    for g in a["geckos"]:
        if not g["visible"] or not g["footprint"]:
            continue
        acc["gecko_frames"] += 1
        f = g["footprint"]
        # Paintings: on the wall itself, exact (the obstacles less their margin).
        for o in obstacles:
            r = {"z0": o["z0"] + margin, "z1": o["z1"] - margin, "h0": o["h0"] + margin, "h1": o["h1"] - margin}
            dz = max(r["z0"] - g["z"], 0, g["z"] - r["z1"])
            dh = max(r["h0"] - g["h"], 0, g["h"] - r["h1"])
            if np.hypot(dz, dh) < g["R"] - 1e-6:
                acc["gecko_on_painting"] += 1
        # The controls, the plaque, "Salta a…" and "Indietro", whenever shown.
        for name in ("controls", "plaque", "salta", "indietro"):
            if box_overlap(f, s["rects"][name]):
                acc["gecko_on_control"][when] += 1
                acc["examples"].append({"what": f"gecko on {name}", "t": s["t"], "when": when, "footprint": f})
        # The centre canvas while it shows.
        c = s["centro"]
        if c["rect"] and c["opacity"] > 0 and box_overlap(f, c["rect"]):
            kind = "behind" if inside(f, c["rect"]) else "edge"
            acc["gecko_centro"][when][kind] += 1
            if kind == "edge" and when != "moving":
                acc["examples"].append({"what": "gecko cut by the centre canvas", "t": s["t"], "when": when, "footprint": f, "canvas": c["rect"], "opacity": c["opacity"]})
        for name in ("panel", "menu"):
            if box_overlap(f, s["rects"][name]):
                acc["gecko_under_dialog"][name] += 1
    for b in a["butterflies"]:
        # 0.3-T12c (D65): with "Vedi" open the butterfly layer is hidden.
        if float(a["layerOpacity"]) <= 0:
            acc["butterfly_frames_hidden"] = acc.get("butterfly_frames_hidden", 0) + 1
            continue
        acc["butterfly_frames"] += 1
        # Touching an open modal dialog: it is drawn over the whole scene, so the
        # butterfly is beneath it (wholly or at its edge); counted apart.
        dlg = s["rects"]["menu"] or s["rects"]["panel"]
        if dlg and circle_rect_gap(b, dlg) < 0:
            acc["butterfly_beneath_dialog"] += 1
            # 0.3-T12c: partly under its edge (cut), or wholly beneath (hidden).
            whole = dlg["left"] + b["r"] <= b["x"] <= dlg["right"] - b["r"] and dlg["top"] + b["r"] <= b["y"] <= dlg["bottom"] - b["r"]
            k = "butterfly_wholly_beneath_dialog" if whole else "butterfly_at_dialog_edge"
            acc[k] = acc.get(k, 0) + 1
            continue
        keep = [("centro", s["centro"]["rect"] if s["centro"]["opacity"] > 0 else None), ("controls", s["rects"]["controls"]), ("indietro", s["rects"]["indietro"]),
                ("panel", s["rects"]["panel"]), ("menu", s["rects"]["menu"])]
        for name, r in keep:
            if not r:
                continue
            gap = circle_rect_gap(b, r)
            acc["butterfly_min_gap"][name] = min(acc["butterfly_min_gap"].get(name, 1e9), round(gap, 1))
            if gap < 0:
                acc["butterfly_overlap"][when] += 1
                acc["examples"].append({"what": f"butterfly on {name}", "t": s["t"], "when": when, "gap": round(gap, 1), "busy": s["busy"], "zoom": s["zoom"], "centro_opacity": s["centro"]["opacity"]})


def new_proof():
    return {"frames": 0, "gecko_frames": 0, "butterfly_frames": 0, "gecko_on_painting": 0,
            "gecko_on_control": {"rest": 0, "dialog": 0, "moving": 0},
            "gecko_centro": {w: {"edge": 0, "behind": 0} for w in ("rest", "dialog", "moving")},
            "gecko_under_dialog": {"panel": 0, "menu": 0}, "butterfly_beneath_dialog": 0, "butterfly_overlap": {"rest": 0, "dialog": 0, "moving": 0},
            "butterfly_min_gap": {}, "examples": []}


# ---------------------------------------------------------------------------
# Behaviour checks
# ---------------------------------------------------------------------------

def check_alternation(browser, base, vp, seed, minutes=4):
    """A long visit at rest: the phases, each exit, no fades."""
    ctx, page = open_page(browser, base, vp, "?n=3", visti=ALL, seed=seed)
    frames = []
    track = {"layer_opacity": set(), "gecko_opacity": set(), "max_geckos": 0, "max_butterflies": 0}
    leaving = {}

    def each():
        s = sample(page)
        a = s["animali"]
        if not a:
            return
        track["layer_opacity"].add(a["layerOpacity"])
        track["gecko_opacity"].update(a["geckoOpacity"])
        track["max_geckos"] = max(track["max_geckos"], len(visible_geckos(s)))
        track["max_butterflies"] = max(track["max_butterflies"], len(a["butterflies"]))
        if a["phase"] == "leaving":
            leaving.setdefault(a["kind"], []).append(s)
        frames.append({"t": s["t"], "phase": a["phase"], "kind": a["kind"], "g": len(a["geckos"]), "f": len(a["butterflies"])})

    run(page, minutes * 60_000, each, step=100)
    st = astate(page)
    ctx.close()
    log = st["scheduler"]["log"]
    events = st["log"]
    shows = [x for x in log if x["phase"] == "show"]
    # Each exit: the last positions before they were gone.
    exits = []
    for e in [x for x in events if x["type"] == "gone"]:
        exits.append({"kind": e["kind"], "at": round(e["at"])})
    last_leaving = {}
    for kind, ss in leaving.items():
        last = ss[-1]
        if kind == "farfalle":
            last_leaving[kind] = [{"x": round(b["x"]), "y": round(b["y"]), "out": b["x"] < -b["r"] or b["x"] > last["scene"]["width"] + b["r"] or b["y"] < -b["r"] or b["y"] > last["scene"]["height"] + b["r"]} for b in last["animali"]["butterflies"]]
        else:
            last_leaving[kind] = [{"cls": g["cls"], "visible": g["visible"]} for g in last["animali"]["geckos"]]
    return {
        "seed": seed, "viewport": vp["name"],
        "phases": [{"kind": x["kind"], "at_s": round(x["at"] / 1000, 1), "lifetime_s": round(x["lifetimeMs"] / 1000, 1)} for x in shows],
        "events": [{k: (round(v) if isinstance(v, float) else v) for k, v in e.items()} for e in events],
        "layer_opacity_values": sorted(track["layer_opacity"]), "gecko_opacity_values": sorted(track["gecko_opacity"]),
        "max_geckos_seen_together": track["max_geckos"], "max_butterflies": track["max_butterflies"],
        "last_frame_while_leaving": last_leaving,
        "one_kind_at_a_time": all(not (f["g"] and f["f"]) for f in frames),
    }


def check_walks(browser, base, vp):
    out = {}
    # Geckos: on the wall during a walk; they stream past.
    ctx, page = open_page(browser, base, vp, "?n=3", visti=ALL, seed=SEEDS["geckos2"])
    s = run_until(page, lambda s: len(visible_geckos(s)) == 2 and all(g["mode"] == "wander" for g in s["animali"]["geckos"]), 40_000)
    out["two_geckos_in_view"] = bool(s)
    rec = []
    for key, n in (("ArrowRight", 2), ("ArrowLeft", 2)):
        for _ in range(n):
            before = sample(page)
            page.keyboard.press(key)
            track = []
            run(page, SCENA["orientations"]["orizzontale"]["walk"]["durationMs"] + 400, lambda: track.append(sample(page)), step=FRAME)
            zs = [[round(g["z"], 2) for g in t["animali"]["geckos"]] for t in track if t["busy"]]
            xs = [[g["footprint"]["left"] if g["footprint"] else None for g in t["animali"]["geckos"]] for t in track if t["busy"]]
            rec.append({"key": key, "geckos_before": len(before["animali"]["geckos"]),
                        "wall_z_constant_during_walk": all(z == zs[0] for z in zs) if zs else None,
                        "screen_moved_px": round(max(abs((xs[-1][i] or 0) - (xs[0][i] or 0)) for i in range(len(xs[0]))) if xs and xs[0] else 0, 1),
                        "geckos_after": len(track[-1]["animali"]["geckos"]), "visible_after": len(visible_geckos(track[-1]))})
    out["gecko_walks"] = rec
    ctx.close()
    # Butterflies drift: outwards from the vanishing point going forward, inwards back.
    portrait = vp["height"] > vp["width"]
    ctx, page = open_page(browser, base, vp, PHONE_N if portrait else "?n=3", visti=ALL, seed=SEEDS["butterflies"])
    run_until(page, lambda s: s["animali"] and s["animali"]["butterflies"] and all(0 < b["x"] < s["scene"]["width"] for b in s["animali"]["butterflies"]), 30_000)
    run(page, 6000)
    drift = []
    for key in (("ArrowLeft", "ArrowRight") if portrait else ("ArrowRight", "ArrowLeft")):
        page.keyboard.press(key)
        track = []
        run(page, 3400, lambda: track.append(sample(page)), step=FRAME)
        ks = [b["drift"] for t in track for b in t["animali"]["butterflies"]]
        drift.append({"key": key, "butterflies": len(track[-1]["animali"]["butterflies"]),
                      "max_drift": round(max(ks), 3) if ks else None, "min_drift": round(min(ks), 3) if ks else None})
        run(page, 3000)
    out["butterfly_drift"] = drift
    ctx.close()
    return out


def check_meet(browser, base, vp, seed, steps=4):
    """A gecko placed further along the wall, met by walking to it."""
    ctx, page = open_page(browser, base, vp, "?n=1", visti=ALL, seed=seed)
    s = run_until(page, lambda s: s["animali"] and s["animali"]["geckos"], 20_000)
    g0 = s["animali"]["geckos"][0] if s else None
    seen = []
    for i in range(steps):
        page.keyboard.press("ArrowRight")
        run(page, 3600)
        s = sample(page)
        seen.append({"index": s["index"], "visible": len(visible_geckos(s)), "z": [round(g["z"]) for g in s["animali"]["geckos"]], "cls": [g["cls"] for g in s["animali"]["geckos"]]})
        if any(g["cls"] == "clear" for g in s["animali"]["geckos"]):
            break
    back = []
    for _ in range(2):
        page.keyboard.press("ArrowLeft")
        run(page, 3600)
        s = sample(page)
        back.append({"index": s["index"], "visible": len(visible_geckos(s)), "cls": [g["cls"] for g in s["animali"]["geckos"]]})
    ctx.close()
    return {"seed": seed, "placed": g0 and {"z": round(g0["z"]), "h": round(g0["h"]), "cls": g0["cls"], "mode": g0["mode"]}, "forward": seen, "back": back}


# On a phone the far stretch (D61) is beside the centre canvas only for the
# narrower formats (paintings 2, 4, 5 and 6 of the placeholders).
PHONE_N = "?n=5"


def check_phone_limit(browser, base, vp):
    ctx, page = open_page(browser, base, vp, PHONE_N, visti=ALL, seed=SEEDS["butterflies"])
    depths = []
    xs = []

    def each():
        s = sample(page)
        for b in (s["animali"] or {}).get("butterflies", []):
            depths.append(b["depthCm"])
            xs.append(b["x"])

    run(page, 12_000, each)
    for key in ("ArrowRight", "ArrowLeft", "ArrowLeft", "ArrowRight"):
        page.keyboard.press(key)
        run(page, 5000, each)
    run(page, 20_000, each)
    s = sample(page)
    ctx.close()
    return {"near_limit_cm": F["orientations"]["verticale"]["depthCm"][0], "far_limit_cm": F["orientations"]["verticale"]["depthCm"][1],
            "samples": len(depths), "min_depth_cm": round(min(depths), 1) if depths else None, "max_depth_cm": round(max(depths), 1) if depths else None,
            "x_range_px": [round(min(xs)), round(max(xs))] if xs else None, "shown": len(s["animali"]["butterflies"])}


def check_dialogs(browser, base, vp, seed, kind):
    """ "Vedi" and "Salta a…" open with animals present: they stay and keep moving. """
    portrait = vp["height"] > vp["width"]
    ctx, page = open_page(browser, base, vp, PHONE_N if portrait and kind == "farfalle" else "?n=3", visti=ALL, seed=seed)
    want = (lambda s: len(visible_geckos(s)) >= 1 and all(g["mode"] == "wander" for g in s["animali"]["geckos"])) if kind == "gechi" else \
        (lambda s: s["animali"] and len(s["animali"]["butterflies"]) == F["count"])
    run_until(page, want, 40_000)
    run(page, 4000)
    out = {"kind": kind}
    for name, opener, closer in (("vedi", "[data-corridoio-vedi]", "[data-zoom-chiudi]"), ("salta", "[data-salta]", "[data-salta-chiudi]")):
        before = sample(page)
        page.locator(opener).click()
        track = []
        run(page, 6000, lambda: track.append(sample(page)))
        opened = [t for t in track if (t["rects"]["panel"] or t["rects"]["menu"])]
        page.locator(closer).click()
        run(page, 5000, lambda: track.append(sample(page)))
        a0 = before["animali"]
        counts = [len(t["animali"]["geckos"]) + len(t["animali"]["butterflies"]) for t in track]
        moved = 0
        if opened and len(opened) > 10:
            p = opened[-10]["animali"]
            q = opened[-1]["animali"]
            if kind == "gechi" and p["geckos"] and q["geckos"]:
                moved = max(abs(p["geckos"][i]["z"] - q["geckos"][i]["z"]) + abs(p["geckos"][i]["h"] - q["geckos"][i]["h"]) for i in range(min(len(p["geckos"]), len(q["geckos"]))))
            if kind == "farfalle" and p["butterflies"] and q["butterflies"]:
                moved = max(abs(p["butterflies"][i]["x"] - q["butterflies"][i]["x"]) + abs(p["butterflies"][i]["y"] - q["butterflies"][i]["y"]) for i in range(min(len(p["butterflies"]), len(q["butterflies"]))))
        gaps = []
        for t in opened:
            r = t["rects"]["panel"] or t["rects"]["menu"]
            for b in t["animali"]["butterflies"]:
                gaps.append(circle_rect_gap(b, r))
        under = sum(1 for t in opened for g in t["animali"]["geckos"] if g["visible"] and box_overlap(g["footprint"], t["rects"]["panel"] or t["rects"]["menu"]))
        out[name] = {"animals_before": len(a0["geckos"]) + len(a0["butterflies"]), "min_count_while_open": min(counts) if counts else None,
                     "open_frames": len(opened), "still_moving_while_open": round(moved, 2),
                     "butterfly_gap_to_dialog_px": round(min(gaps), 1) if gaps else None,
                     "butterfly_gap_after_1_5s": round(min(gaps[len(gaps) // 3:]), 1) if gaps else None,
                     "gecko_frames_under_dialog": under,
                     "scheduler_events_while_open": sum(1 for e in astate(page)["log"] if before["t"] <= e["at"] <= track[-1]["t"] and e["type"] in ("reset", "sceneOut"))}
        run(page, 1500)
    ctx.close()
    return out


def check_scene_fades(browser, base, vp):
    ctx, page = open_page(browser, base, vp, "?n=2", visti=ALL, seed=SEEDS["butterflies"])
    run_until(page, lambda s: s["animali"] and len(s["animali"]["butterflies"]) == F["count"], 30_000)
    run(page, 3000)
    page.locator("[data-salta]").click()
    run(page, 300)
    page.locator("[data-salta-voce]").nth(7).locator("[data-salta-scelta]").click()
    track = []
    run(page, 12_000, lambda: track.append(sample(page)), step=100)
    sw = next((t for t in track if t["jump"] and t["jump"]["switched"]), None)
    log = astate(page)["log"]
    starts_after = [e for e in log if e["type"] == "start" and sw and e["at"] > sw["t"]]
    fade_in_end = next((t["t"] for t in track if sw and t["t"] > sw["t"] and not t["jump"]), None)
    out = {"long_jump": {
        "animals_at_switch": sw and (len(sw["animali"]["butterflies"]) + len(sw["animali"]["geckos"])),
        "view_opacity_at_switch": sw and sw["viewOpacity"],
        "events": [e["type"] for e in log if sw and e["at"] >= sw["t"] - 1000],
        "next_start_after_fade_in_ms": round(starts_after[0]["at"] - fade_in_end) if starts_after and fade_in_end else None,
        "quiet_start_ms": A["startDelayMs"]}}
    # "Indietro": the animals fade out with the corridor, nothing is cleared first.
    run_until(page, lambda s: s["animali"] and (s["animali"]["butterflies"] or visible_geckos(s)), 60_000)
    run(page, 4000)
    before = sample(page)
    page.locator("[data-corridoio-indietro]").click()
    mid = None
    for _ in range(5):
        page.clock.run_for(40)
        time.sleep(0.002)
    try:
        mid = sample(page)
    except Exception:  # noqa: BLE001
        mid = None
    out["indietro"] = {"animals_before": len(before["animali"]["butterflies"]) + len(before["animali"]["geckos"]),
                       "animals_200ms_in": mid and (len(mid["animali"]["butterflies"]) + len(mid["animali"]["geckos"])),
                       "view_opacity_200ms_in": mid and round(mid["viewOpacity"], 3), "paused": mid and mid["animali"]["phase"]}
    ctx.close()
    # The centre canvas's own fades (a walk, "Vedi") never reset the animals.
    ctx, page = open_page(browser, base, vp, "?n=2", visti=ALL, seed=SEEDS["geckos2"])
    run_until(page, lambda s: len(visible_geckos(s)) >= 1, 40_000)
    n0 = len(astate(page)["log"])
    page.keyboard.press("ArrowRight")
    run(page, 4000)
    page.locator("[data-corridoio-vedi]").click()
    run(page, 4000)
    page.locator("[data-zoom-chiudi]").click()
    run(page, 4000)
    log = astate(page)["log"][n0:]
    out["centro_fades"] = {"events": [e["type"] for e in log], "geckos_now": len(astate(page)["gechi"]["geckos"])}
    ctx.close()
    return out


def check_reduced(browser, base, vp, seeds=(1, 2, 3, 7, 8, 9)):
    out = []
    for seed in seeds:
        ctx, page = open_page(browser, base, vp, "?n=3", visti=ALL, seed=seed, reduced=True)
        run(page, A["reducedMotion"]["appearDelayMs"] + A["reducedMotion"]["fadeMs"] + 400)
        tf = lambda: page.evaluate("() => [...document.querySelectorAll('.farfalla, .geco, .geco [data-p], .geco [data-corpo]')].map((e) => e.style.transform)")  # noqa: E731
        s1 = sample(page)
        a1 = tf()
        run(page, 60_000, step=500)
        a2 = tf()
        s2 = sample(page)
        # A walk under reduced motion (a crossfade): the still animal stays put on screen.
        page.keyboard.press("ArrowRight")
        run(page, 1500)
        s3 = sample(page)
        st = astate(page)
        fp = lambda s: [g["footprint"] for g in s["animali"]["geckos"]] + [[round(b["x"], 1), round(b["y"], 1)] for b in s["animali"]["butterflies"]]  # noqa: E731
        keep = []
        for b in s3["animali"]["butterflies"]:
            for r in (s3["centro"]["rect"], s3["rects"]["controls"], s3["rects"]["indietro"]):
                if r:
                    keep.append(circle_rect_gap(b, r))
        for g in s3["animali"]["geckos"]:
            for r in (s3["centro"]["rect"], s3["rects"]["controls"], s3["rects"]["indietro"]):
                if r and box_overlap(g["footprint"], r):
                    keep.append(-1)
        out.append({"seed": seed, "still": st["still"], "count": len(s1["animali"]["geckos"]) + len(s1["animali"]["butterflies"]),
                    "identical_after_60s": a1 == a2, "same_place_after_walk": fp(s1) == fp(s3), "index_after_walk": s3["index"],
                    "events": [e["type"] for e in st["log"]], "loops_running": [s2["animali"]["fRunning"], s2["animali"]["gRunning"]],
                    "min_gap_px": round(min(keep), 1) if keep else None})
        ctx.close()
    return out


def check_hidden_tab(browser, base, vp):
    out = {}
    for kind, seed in (("farfalle", SEEDS["butterflies"]), ("gechi", SEEDS["geckos2"])):
        ctx, page = open_page(browser, base, vp, "?n=3", visti=ALL, seed=seed)
        run_until(page, lambda s: s["animali"] and (len(s["animali"]["butterflies"]) == F["count"] if kind == "farfalle" else len(visible_geckos(s)) >= 1), 40_000)
        run(page, 1000)
        page.evaluate("""() => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
          document.dispatchEvent(new Event('visibilitychange')); }""")
        run(page, 3000)
        s = sample(page)
        out[kind] = {"farfalle_loop": s["animali"]["fRunning"], "gechi_loop": s["animali"]["gRunning"]}
        ctx.close()
    return out


def checks(browser, base, which=None):
    out = {}
    d = VIEWPORTS["desktop"]
    p = VIEWPORTS["phone"]
    want = lambda name: which is None or name in which  # noqa: E731
    if want("alternation"):
        out["alternation_desktop"] = check_alternation(browser, base, d, SEEDS["long_landscape"], minutes=4)
        out["alternation_phone"] = check_alternation(browser, base, p, SEEDS["long_portrait"], minutes=3)
        print("alternation", json.dumps(out["alternation_desktop"])[:600], json.dumps(out["alternation_phone"])[:600], flush=True)
    if want("walks"):
        out["walks_desktop"] = check_walks(browser, base, d)
        out["walks_phone"] = check_walks(browser, base, p)
        print("walks", json.dumps(out["walks_desktop"]), json.dumps(out["walks_phone"]), flush=True)
    if want("meet"):
        out["meet_desktop"] = check_meet(browser, base, d, SEEDS["hidden"])
        out["meet_phone"] = check_meet(browser, base, p, SEEDS["hidden_phone"])
        print("meet", json.dumps(out["meet_desktop"]), json.dumps(out["meet_phone"]), flush=True)
    if want("phone_limit"):
        out["phone_limit"] = {k: check_phone_limit(browser, base, VIEWPORTS[k]) for k in ("phone", "small")}
        print("phone limit", json.dumps(out["phone_limit"]), flush=True)
    if want("dialogs"):
        for key in ("desktop", "phone"):
            out[f"dialogs_geckos_{key}"] = check_dialogs(browser, base, VIEWPORTS[key], SEEDS["geckos2"], "gechi")
            out[f"dialogs_butterflies_{key}"] = check_dialogs(browser, base, VIEWPORTS[key], SEEDS["butterflies"], "farfalle")
            print("dialogs", key, json.dumps(out[f"dialogs_geckos_{key}"]), json.dumps(out[f"dialogs_butterflies_{key}"]), flush=True)
    if want("scene_fades"):
        out["scene_fades_desktop"] = check_scene_fades(browser, base, d)
        out["scene_fades_phone"] = check_scene_fades(browser, base, p)
        print("scene fades", json.dumps(out["scene_fades_desktop"]), json.dumps(out["scene_fades_phone"]), flush=True)
    if want("reduced"):
        out["reduced_desktop"] = check_reduced(browser, base, d)
        out["reduced_phone"] = check_reduced(browser, base, p)
        print("reduced", json.dumps(out["reduced_desktop"]), json.dumps(out["reduced_phone"]), flush=True)
    if want("hidden_tab"):
        out["hidden_tab"] = check_hidden_tab(browser, base, d)
        print("hidden tab", json.dumps(out["hidden_tab"]), flush=True)
    if not want("a11y"):
        return out
    # The layers: hidden from assistive tech, never in the way.
    ctx, page = open_page(browser, base, d, "?n=3", visti=ALL, seed=SEEDS["geckos2"])
    run_until(page, lambda s: len(visible_geckos(s)) >= 1, 40_000)
    out["a11y"] = page.evaluate("""() => { const g = [...document.querySelectorAll('.geco')];
      return { geckos: g.length, ariaHidden: g.every((e) => e.getAttribute('aria-hidden') === 'true'),
               pointerEvents: [...new Set(g.map((e) => getComputedStyle(e).pointerEvents))],
               focusable: document.querySelectorAll('.geco [tabindex], .geco a, .geco button, .farfalla [tabindex]').length }; }""")
    ctx.close()
    return out


# ---------------------------------------------------------------------------
# Long recordings (and the proof over them)
# ---------------------------------------------------------------------------

class Recorder:
    def __init__(self, page, shots=True):
        self.page = page
        self.frames = []
        self.samples = []
        self.shots = shots
        self.marks = []

    def rec(self, ms):
        for _ in range(int(ms // FRAME)):
            self.page.clock.run_for(FRAME)
            time.sleep(0.001)
            try:
                s = sample(self.page)
            except Exception:  # noqa: BLE001 (navigation)
                return
            self.samples.append(s)
            if self.shots:
                self.frames.append(self.page.screenshot())

    def until(self, cond, limit_ms=90_000):
        waited = 0
        while waited < limit_ms:
            if self.samples and cond(self.samples[-1]):
                return True
            self.rec(FRAME * 5)
            waited += FRAME * 5
        return False

    def mark(self, label):
        self.marks.append({"frame": len(self.frames), "label": label, "t_s": round(len(self.samples) * FRAME / 1000, 1)})


def long_recording(browser, base, vp, seed, shots=True, reduced=False):
    """The scripted visit for the review page (see the marks). On a phone it
    starts at painting 5, whose canvas leaves the butterflies room (D61)."""
    portrait = vp["height"] > vp["width"]
    ctx, page = open_page(browser, base, vp, PHONE_N if portrait else "?n=2", visti=ALL, seed=seed, reduced=reduced)
    r = Recorder(page, shots)
    walk_ms = SCENA["orientations"]["orizzontale"]["walk"]["durationMs"] + 600
    if reduced:
        r.mark("reduced motion: one still animal")
        r.rec(6000)
        for key in ("ArrowRight", "ArrowLeft"):
            r.mark(f"walk {key}")
            page.keyboard.press(key)
            r.rec(2500)
        r.mark("Vedi")
        page.locator("[data-corridoio-vedi]").click()
        r.rec(2000)
        page.locator("[data-zoom-chiudi]").click()
        r.rec(2500)
        ctx.close()
        return r
    first = None
    r.mark("quiet start")
    r.until(lambda s: s["animali"] and s["animali"]["kind"] in ("farfalle", "gechi") and s["animali"]["phase"] == "show", 20_000)
    first = r.samples[-1]["animali"]["kind"]
    r.mark(f"{first} come in")
    r.rec(9000)
    r.mark("walk forward")
    page.keyboard.press("ArrowRight")
    r.rec(walk_ms)
    r.rec(2000)
    r.mark("walk back")
    page.keyboard.press("ArrowLeft")
    r.rec(walk_ms)
    r.rec(1500)
    r.mark('"Vedi" open')
    page.locator("[data-corridoio-vedi]").click()
    r.rec(5000)
    page.locator("[data-zoom-chiudi]").click()
    r.rec(4500)
    r.mark('"Salta a…" open')
    page.locator("[data-salta]").click()
    r.rec(3000)
    page.keyboard.press("Escape")
    r.rec(1500)
    r.mark(f"{first} leave on their own")
    r.until(lambda s: s["animali"]["phase"] == "gap", 60_000)
    r.rec(1000)
    r.mark("gap of nothing, then the next phase")
    r.until(lambda s: s["animali"]["phase"] == "show" and (s["animali"]["butterflies"] or visible_geckos(s)), 60_000)
    second = r.samples[-1]["animali"]["kind"]
    r.mark(f"{second} come in")
    r.rec(8000)
    r.mark("walk forward")
    page.keyboard.press("ArrowRight")
    r.rec(walk_ms)
    r.rec(1500)
    r.mark("walk back")
    page.keyboard.press("ArrowLeft")
    r.rec(walk_ms)
    r.rec(1500)
    r.mark('"Vedi" open')
    page.locator("[data-corridoio-vedi]").click()
    r.rec(5000)
    page.locator("[data-zoom-chiudi]").click()
    r.rec(4500)
    r.mark('"Salta a…" open')
    page.locator("[data-salta]").click()
    r.rec(3000)
    page.keyboard.press("Escape")
    r.rec(1500)
    r.mark(f"{second} leave on their own")
    r.until(lambda s: s["animali"]["phase"] == "gap", 60_000)
    r.rec(1000)
    r.until(lambda s: s["animali"]["phase"] == "show" and (s["animali"]["butterflies"] or visible_geckos(s)), 60_000)
    third = r.samples[-1]["animali"]["kind"]
    r.mark(f"{third} come in")
    r.rec(8000)
    r.mark("long jump (the scene fade takes them)")
    page.locator("[data-salta]").click()
    r.rec(400)
    page.locator("[data-salta-voce]").nth(7).locator("[data-salta-scelta]").click()
    r.rec(2500)
    r.mark("quiet start, a fresh draw")
    r.until(lambda s: s["animali"]["phase"] == "show" and (s["animali"]["butterflies"] or visible_geckos(s)), 30_000)
    r.rec(8000)
    r.mark('"Indietro"')
    page.locator("[data-corridoio-indietro]").click()
    r.rec(1200)
    ctx.close()
    return r


def meet_recording(browser, base, vp, seed, shots=True):
    ctx, page = open_page(browser, base, vp, "?n=1", visti=ALL, seed=seed)
    r = Recorder(page, shots)
    r.mark("a gecko is placed further along the wall")
    r.until(lambda s: s["animali"] and s["animali"]["geckos"], 20_000)
    r.rec(2000)
    for i in range(4):
        r.mark("walk forward")
        page.keyboard.press("ArrowRight")
        r.rec(3600)
        r.rec(2500)
        if any(g["cls"] == "clear" for g in r.samples[-1]["animali"]["geckos"]):
            r.mark("met")
            r.rec(5000)
            break
    for _ in range(2):
        r.mark("walk back")
        page.keyboard.press("ArrowLeft")
        r.rec(3600)
        r.rec(1500)
    ctx.close()
    return r


def write_video(frames, path, ffmpeg):
    tmp = path.with_suffix("")
    tmp = tmp.parent / f"_{tmp.name}"
    tmp.mkdir(exist_ok=True)
    for i, png in enumerate(frames):
        (tmp / f"f{i:05d}.png").write_bytes(png)
    subprocess.run([str(ffmpeg), "-y", "-loglevel", "error", "-framerate", "25", "-i", str(tmp / "f%05d.png"),
                    "-vf", "scale=trunc(iw/2)*2:trunc(ih/2)*2", "-c:v", "libx264", "-preset", "slow", "-crf", "24",
                    "-pix_fmt", "yuv420p", "-movflags", "+faststart", str(path)], check=True)
    for f in tmp.iterdir():
        f.unlink()
    tmp.rmdir()


def strip(frames, m, path, count=8, every=6, width=360):
    """`count` frames from mark `m`, `every` frames apart."""
    if not frames or m["frame"] >= len(frames):
        return False
    imgs = [Image.open(io.BytesIO(frames[min(len(frames) - 1, m["frame"] + i * every)])).convert("RGB") for i in range(count)]
    k = width / imgs[0].width
    th = [im.resize((width, round(im.height * k))) for im in imgs]
    cols = 4
    rows = (len(th) + cols - 1) // cols
    sheet = Image.new("RGB", (cols * width + (cols - 1) * 6, rows * th[0].height + (rows - 1) * 6), (255, 255, 255))
    for i, im in enumerate(th):
        sheet.paste(im, ((i % cols) * (width + 6), (i // cols) * (th[0].height + 6)))
    sheet.save(path, quality=85)
    return True


# ---------------------------------------------------------------------------
# D61: the landmarks on the portrait frame
# ---------------------------------------------------------------------------

def d61_image(out):
    """The portrait frame with the plant, the windows counted from it, and
    the corridor's cross-section at the butterflies' nearest and farthest
    depths (the right wall's distance read from the far wall's right edge)."""
    o = SCENA["orientations"]["verticale"]
    res = subprocess.run(["node", "--input-type=module", "-e", """
      import { readFileSync } from 'node:fs';
      import { wallModel } from './src/lib/corridoio-geometry.mjs';
      const s = JSON.parse(readFileSync('src/data/corridoio-scena.json', 'utf8'));
      console.log(JSON.stringify(wallModel(s.orientations.verticale)));
    """], cwd=ROOT, check=True, capture_output=True, text=True)
    m = json.loads(res.stdout)
    img = Image.open(ROOT / "assets" / "approved" / o["image"]["file"]).convert("RGB")
    W, H = img.size
    k = 1100 / H
    img = img.resize((round(W * k), 1100))
    w, h = img.size
    d = ImageDraw.Draw(img, "RGBA")
    # The far wall's right edge (measured on the frame) gives the right wall's distance.
    far_right_u = 0.5553
    dR = (far_right_u - m["vx"]) * m["A"] * m["zFar"] / m["f"]

    def P(u, v):
        return (u * w, v * h)

    def section(z):
        u0 = m["vx"] - m["f"] * m["d"] / z / m["A"]
        u1 = m["vx"] + m["f"] * dR / z / m["A"]
        v0 = m["vy"] - m["f"] * m["ceiling"] / z
        v1 = m["vy"] + m["f"] * m["eye"] / z
        return u0, v0, u1, v1

    near, far = F["orientations"]["verticale"]["depthCm"]
    for z, col, name in ((near, (40, 90, 220, 255), f"nearest {near / 100:.1f} m"), (far, (30, 150, 60, 255), f"farthest {far / 100:.1f} m")):
        u0, v0, u1, v1 = section(z)
        d.rectangle([P(u0, v0), P(u1, v1)], outline=col, width=3)
    # The flight areas (nearest, farthest).
    a = F["orientations"]["verticale"]["area"]
    for z, col in ((near, (40, 90, 220, 90)), (far, (30, 150, 60, 90))):
        pull = near / z
        q = [m["vx"] + (a[0] - m["vx"]) * pull, m["vy"] + (a[1] - m["vy"]) * pull, m["vx"] + (a[2] - m["vx"]) * pull, m["vy"] + (a[3] - m["vy"]) * pull]
        d.rectangle([P(q[0], q[1]), P(q[2], q[3])], fill=col)
    # Landmarks: the plant and the windows on the right wall, counted from it.
    plant = (0.520, 0.500, 0.556, 0.533)
    # Measured on the full-size frame (u, v of each window's opening).
    windows = [(0.5717, 0.458, 0.578, 0.497), (0.6008, 0.436, 0.612, 0.496), (0.657, 0.388, 0.683, 0.493)]
    d.rectangle([P(plant[0], plant[1]), P(plant[2], plant[3])], outline=(200, 30, 30, 255), width=2)
    try:
        font = ImageFont.truetype("arial.ttf", 15)
    except OSError:
        font = ImageFont.load_default()
    d.text(P(plant[0] - 0.005, plant[3] + 0.003), "pianta", fill=(200, 30, 30, 255), font=font)
    for i, (u0, v0, u1, v1) in enumerate(windows):
        col = (200, 30, 30, 255) if i == 1 else (120, 60, 60, 255)
        d.rectangle([P(u0, v0), P(u1, v1)], outline=col, width=3 if i == 1 else 1)
        d.text(P(u1 + 0.004, v0 - 0.015), str(i + 1), fill=col, font=font)
    legend = ["red box: the plant; 1, 2, 3: the windows counted from it (2 = the limit)",
              f"blue: the corridor at the nearest depth ({near / 100:.1f} m, through window 2)",
              f"green: at the farthest ({far / 100:.1f} m, the plant)",
              "filled: the butterflies' flight area at those depths"]
    y = h - 18 * len(legend) - 12
    d.rectangle([6, y - 6, w - 6, h - 6], fill=(255, 255, 255, 225))
    for i, line in enumerate(legend):
        d.text((12, y + i * 18), line, fill=(20, 20, 20, 255), font=font)
    img.save(out / "d61.png")
    # A close-up of the far end.
    crop = img.crop((round(0.38 * w), round(0.36 * h), round(0.74 * w), round(0.58 * h))).resize((round(0.36 * w * 2.5), round(0.22 * h * 2.5)))
    crop.save(out / "d61-zoom.png")
    return {"right_wall_cm": round(dR, 1), "near_cm": near, "far_cm": far, "window2_depth_cm": round(m["f"] * dR / ((windows[1][0] + windows[1][2]) / 2 - m["vx"]) / m["A"]),
            "plant_depth_cm": round(m["zFar"] - 40)}


# ---------------------------------------------------------------------------
# Frame times and main-thread work (real clock, 4× CPU, GPU)
# ---------------------------------------------------------------------------

def frame_times(browser, base, vp, action, seed, touch=False, settle_ms=12_000, query="?n=2"):
    ctx, page = open_page(browser, base, vp, query, visti=ALL, clock=False, seed=seed, touch=touch)
    cdp = ctx.new_cdp_session(page)
    cdp.send("Performance.enable")
    cdp.send("Emulation.setCPUThrottlingRate", {"rate": 4})
    page.wait_for_timeout(settle_ms)
    st = page.evaluate("() => { const a = window.__corridoio.state.animali; return a ? { kind: a.current, f: a.farfalle.butterflies.length, g: a.gechi.geckos.filter((g) => g.visible).length } : null; }")
    page.evaluate("""() => { window.__frames = []; let last = null;
      const tick = (t) => { if (last !== null) window.__frames.push(t - last); last = t; requestAnimationFrame(tick); };
      requestAnimationFrame(tick); }""")
    page.wait_for_timeout(200)
    m0 = {m["name"]: m["value"] for m in cdp.send("Performance.getMetrics")["metrics"]}
    page.evaluate("() => { window.__frames.length = 0; }")
    if action == "walk":
        if touch:
            page.locator("[data-corridoio-next]").tap()
        else:
            page.keyboard.press("ArrowRight")
        page.wait_for_function("() => window.__corridoio.state.busy", timeout=10_000)
        page.wait_for_function("() => !window.__corridoio.state.busy", timeout=30_000)
    elif action == "vedi":
        (page.locator("[data-corridoio-vedi]").tap if touch else page.locator("[data-corridoio-vedi]").click)()
        page.wait_for_function("() => window.__corridoio.state.zoom?.phase === 'open'", timeout=30_000)
        page.wait_for_timeout(500)
        (page.locator("[data-zoom-chiudi]").tap if touch else page.locator("[data-zoom-chiudi]").click)()
        page.wait_for_function("() => window.__corridoio.state.zoom === null", timeout=30_000)
    elif action == "rest":
        page.wait_for_timeout(5000)
    m1 = {m["name"]: m["value"] for m in cdp.send("Performance.getMetrics")["metrics"]}
    f = np.array(page.evaluate("() => window.__frames"))
    ctx.close()
    span = float(f.sum())
    return {"animals": st, "frames": int(len(f)), "p50_ms": round(float(np.median(f)), 1), "p95_ms": round(float(np.percentile(f, 95)), 1),
            "worst_ms": round(float(f.max()), 1),
            "task_ms_per_s": round(1000 * (m1["TaskDuration"] - m0["TaskDuration"]) / (span / 1000), 1) if span else None,
            "script_ms_per_s": round(1000 * (m1["ScriptDuration"] - m0["ScriptDuration"]) / (span / 1000), 1) if span else None}


def times(p, builds, runs=3):
    out = {}
    gpu = p.chromium.launch(args=GPU_ARGS)
    cases = [("rest", "farfalle", SEEDS["butterflies"]), ("rest", "gechi", SEEDS["geckos2"]), ("walk", "gechi", SEEDS["geckos2"]),
             ("vedi", "gechi", SEEDS["geckos2"]), ("walk", "farfalle", SEEDS["butterflies"])]
    for label, base in builds.items():
        for vkey, vp, touch in (("desktop", VIEWPORTS["desktop"], False), ("phone", PHONE_TOUCH, True)):
            r = {}
            for action, kind, seed in cases:
                if label != "0.3-T12" and kind == "gechi" and action == "rest":
                    continue
                key = f"{action}-{kind}" if label == "0.3-T12" else action
                if key in r:
                    continue
                # On a phone the butterflies need a narrower canvas (D61): painting 5.
                q = PHONE_N if (touch and kind == "farfalle" and label == "0.3-T12") else "?n=2"
                r[key] = [frame_times(gpu, base, vp, action, seed, touch=touch, query=q) for _ in range(runs)]
            out[f"{label}-{vkey}"] = r
            print(label, vkey, json.dumps({a: [(x["p95_ms"], x["worst_ms"], x["task_ms_per_s"], x["animals"]) for x in v] for a, v in r.items()}))
    gpu.close()
    return out


def check_off(p, base_off):
    """A build with animali.attivi false loads none of the animals' code."""
    browser = p.chromium.launch(args=LAUNCH_ARGS)
    out = {}
    for key in ("desktop", "phone"):
        ctx, page = open_page(browser, base_off, VIEWPORTS[key], "?n=2", visti=ALL, seed=SEEDS["butterflies"], clock=False)
        reqs = []
        page.on("request", lambda r: reqs.append(r.url))
        page.wait_for_timeout(15_000)
        out[key] = {"animali_state": page.evaluate("() => window.__corridoio.state.animali"),
                    "geckos": page.evaluate("() => document.querySelectorAll('.geco').length"),
                    "butterflies": page.evaluate("() => document.querySelectorAll('.farfalla').length"),
                    "animal_chunk_requested": any("animali-client" in u for u in reqs),
                    "scripts_loaded": sorted({u.rsplit('/', 1)[-1] for u in page.evaluate("() => performance.getEntriesByType('resource').map((e) => e.name)") if u.endswith('.js')})}
        ctx.close()
    browser.close()
    return out


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--out", required=True)
    parser.add_argument("--only", default="checks,proof,video,strips,d61,times,off")
    parser.add_argument("--baseline", help="dist/ of the 0.3-T11 build")
    parser.add_argument("--off", help="dist/ of a build with animali.attivi false")
    parser.add_argument("--runs", type=int, default=3)
    parser.add_argument("--checks", help="only these checks (comma-separated names, see checks())")
    parser.add_argument("--ffmpeg", default=default_ffmpeg())
    args = parser.parse_args()
    only = set(args.only.split(","))
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    results = {}
    if "d61" in only:
        results["d61"] = d61_image(out)
        print("d61", results["d61"])
    with serve() as base, sync_playwright() as p:
        browser = p.chromium.launch(args=LAUNCH_ARGS)
        if "checks" in only:
            which = set(args.checks.split(",")) if args.checks else None
            results["checks"] = checks(browser, base, which)
            name = "checks.json" if which is None else f"checks-{'-'.join(sorted(which))}.json"
            (out / name).write_text(json.dumps(results["checks"], indent=1, ensure_ascii=False), encoding="utf-8")
        if {"proof", "video", "strips"} & only:
            shots = bool({"video", "strips"} & only)
            proof = {}
            recs = {}
            for name, vp, seed in (("landscape", VIEWPORTS["desktop"], SEEDS["long_landscape"]), ("portrait", VIEWPORTS["phone"], SEEDS["long_portrait"])):
                r = long_recording(browser, base, vp, seed, shots=shots)
                recs[name] = r
                acc = new_proof()
                for s in r.samples:
                    proof_frame(s, acc)
                acc["examples"] = acc["examples"][:12]
                proof[name] = {"seconds": round(len(r.samples) * FRAME / 1000, 1), "marks": r.marks, **acc}
                print("proof", name, json.dumps({k: v for k, v in proof[name].items() if k != "marks"})[:1500])
            for name, vp, seed in (("meet-landscape", VIEWPORTS["desktop"], SEEDS["hidden"]), ("meet-portrait", VIEWPORTS["phone"], SEEDS["hidden_phone"])):
                r = meet_recording(browser, base, vp, seed, shots=shots)
                recs[name] = r
                acc = new_proof()
                for s in r.samples:
                    proof_frame(s, acc)
                acc["examples"] = acc["examples"][:12]
                proof[name] = {"seconds": round(len(r.samples) * FRAME / 1000, 1), "marks": r.marks, **acc}
                print("proof", name, json.dumps({k: v for k, v in proof[name].items() if k != "marks"})[:800])
            if "video" in only:
                r = long_recording(browser, base, VIEWPORTS["desktop"], SEEDS["butterflies"], shots=True, reduced=True)
                recs["reduced-landscape"] = r
                r2 = long_recording(browser, base, VIEWPORTS["phone"], SEEDS["geckos2"], shots=True, reduced=True)
                recs["reduced-portrait"] = r2
                for name, rr in recs.items():
                    write_video(rr.frames, out / f"animali-{name}.mp4", args.ffmpeg)
                    print("video", name, len(rr.frames))
            if "strips" in only:
                made = []
                for name, rr in recs.items():
                    for m in rr.marks:
                        safe = "".join(ch if ch.isalnum() else "-" for ch in m["label"]).strip("-").lower()
                        path = out / f"strip-{name}-{m['frame']:05d}-{safe}.jpg"
                        if strip(rr.frames, m, path):
                            made.append(path.name)
                results["strips"] = made
            (out / "proof.json").write_text(json.dumps(proof, indent=1, ensure_ascii=False), encoding="utf-8")
            results["proof"] = proof
        browser.close()
        if "times" in only:
            builds = {"0.3-T12": base}
            stack = []
            if args.baseline:
                stack.append(("0.3-T11", Path(args.baseline), 4398))
            if args.off:
                stack.append(("off", Path(args.off), 4397))
            servers = [serve(d, port=port) for _, d, port in stack]
            bases = [s.__enter__() for s in servers]
            try:
                for (label, _, _), b in zip(stack, bases):
                    builds[label] = b
                results["times"] = times(p, builds, runs=args.runs)
            finally:
                for s in servers:
                    s.__exit__(None, None, None)
            (out / "times.json").write_text(json.dumps(results["times"], indent=1), encoding="utf-8")
        if "off" in only and args.off:
            with serve(Path(args.off), port=4396) as b:
                results["off"] = check_off(p, b)
            (out / "off.json").write_text(json.dumps(results["off"], indent=1), encoding="utf-8")
            print("off", json.dumps(results["off"]))
    (out / "animali.json").write_text(json.dumps({k: v for k, v in results.items() if k not in ("proof",)}, indent=1, ensure_ascii=False), encoding="utf-8")


if __name__ == "__main__":
    sys.exit(main())
