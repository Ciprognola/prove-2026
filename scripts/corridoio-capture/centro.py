"""The centre canvas (0.3-T11, D54, D57, D58) and "Salta a…" at 3 (D56).

    npm run build
    python scripts/corridoio-capture/centro.py --out <dir> [--baseline <dist>] [--video] [--skip-checks] [--skip-times]

Virtual clock, one 16 ms animation frame per step unless noted:
- fade timings against the walk clock: the fade-out's start against the
  press, the fade-in's start against fadeInAt of the walk (← / →, a 1- and a
  2-position "Salta a…" walk, reduced motion);
- "Vedi" by the button, a mouse click and a touch tap on the canvas: the
  canvas fades out before the camera moves; closing, it fades in after the
  zoom out ends; the zoom out's last frame against the resting frame before
  "Vedi" with the canvas (and its shadow) left out, and the whole frame once
  the canvas is back;
- taps ignored during a walk and during a fade (not queued); cursor;
- the first view (0.3-T12b, D64: the canvas comes in with the reveal's
  fade, never before the corridor) and the turn's arrival (in the hall's
  copy, at full opacity on arrival); a long jump and "Indietro" take it with
  the scene fade;
- accessibility: one accessible name per painting, the layer hidden, the
  Tab order (against --baseline when given);
- reduced motion: short fades, no movement;
- D56: the unlock after the 3rd painting, a returning visitor with 3 seen;
- the box at 360×640, 390×844, 768×1024, 1280×720 and 1440×900: measured
  rectangles of the canvas, "Indietro", the plaque, "Salta a…" and ← · "Vedi"
  · →, on every painting, with "Salta a…" shown and hidden; the size table;
- butterflies: every 20 ms for 60 s, their gap to each keep-out area.
Real clock, 4× CPU, the machine's GPU: frame times of a walk, "Vedi" and
rest (against --baseline, the 0.3-T10 build's dist/), and the fade timings.
--video: 25 fps videos (landscape, portrait, reduced motion) and strips.
"""

import argparse
import io
import json
import subprocess
import sys
import time
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw
from playwright.sync_api import sync_playwright

import corridor_common
from corridor_common import START_TIME_MS, VIEWPORTS, finish_css_animations, serve, state
from capture import write_strip
from realtime import default_ffmpeg
from salta import ALL, open_page, wait_ready
import farfalle as farfalle_script
import turn as turn_script

corridor_common.hide_centro = False
# Pixel comparisons need the butterflies hidden (they fly on their own clock);
# the keep-out check, the videos and the frame times show them.
corridor_common.hide_farfalle = True

ROOT = Path(__file__).resolve().parents[2]
SCENA = json.loads((ROOT / "src" / "data" / "corridoio-scena.json").read_text(encoding="utf-8"))
C = SCENA["centro"]
LAUNCH_ARGS = ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"]
GPU_ARGS = ["--use-angle=d3d11", "--enable-gpu", "--ignore-gpu-blocklist"]
FRAME = 16
SHOWN_MS = SCENA["reveal"]["fadeMs"] + C["fadeInMs"] + 300
BOX_VIEWPORTS = [
    {"name": "360x640", "width": 360, "height": 640, "dpr": 2},
    {"name": "390x844", "width": 390, "height": 844, "dpr": 2},
    {"name": "768x1024", "width": 768, "height": 1024, "dpr": 2},
    {"name": "1280x720", "width": 1280, "height": 720, "dpr": 1},
    {"name": "1440x900", "width": 1440, "height": 900, "dpr": 1},
]
SHADOW_PX = C["shadow"]["blurPx"] + C["shadow"]["offsetYPx"] + 2

RECTS_JS = """() => {
  const s = document.querySelector('[data-corridoio-scene]').getBoundingClientRect();
  const r = (el) => { if (!el || el.hidden || !el.getClientRects().length) return null;
    const b = el.getBoundingClientRect(); return { left: b.left - s.left, top: b.top - s.top, right: b.right - s.left, bottom: b.bottom - s.top }; };
  const c = window.__corridoio.state.centro;
  return {
    scene: { width: s.width, height: s.height },
    canvas: r(document.querySelector('[data-centro-quadro]')),
    box: c.box && { left: c.box.left, top: c.box.top, right: c.box.left + c.box.width, bottom: c.box.top + c.box.height },
    indietro: r(document.querySelector('[data-corridoio-indietro]')),
    salta: r(document.querySelector('[data-salta]')),
    plaque: r(document.querySelector('[data-corridoio-targhetta]')),
    buttons: r(document.querySelector('.corridoio-buttons')),
    controls: r(document.querySelector('[data-corridoio-controls]')),
  };
}"""


def cstate(page):
    return page.evaluate("() => window.__corridoio.state.centro")


def now(page):
    return page.evaluate("() => performance.now()")


def run(page, ms, each=None, step=FRAME):
    for _ in range(max(1, round(ms / step))):
        page.clock.run_for(step)
        time.sleep(0.002)
        if each:
            each()


def shot(page):
    return np.asarray(Image.open(io.BytesIO(page.screenshot())).convert("RGB"), dtype=np.int16)


def gap(a, b):
    """Distance between two rectangles (negative when they overlap)."""
    dx = max(b["left"] - a["right"], a["left"] - b["right"])
    dy = max(b["top"] - a["bottom"], a["top"] - b["bottom"])
    return dx if dy < 0 else dy if dx < 0 else float(np.hypot(dx, dy))


def busy(page):
    s = state(page)
    return s["busy"] or s["jump"] is not None or s["zoom"] is not None


def run_until_idle(page, rows=None, limit_ms=12_000):
    t = 0
    while t < limit_ms:
        run(page, FRAME)
        t += FRAME
        if rows is not None:
            rows.append(page.evaluate("""() => { const s = window.__corridoio.state;
              return { t: performance.now(), o: s.centro.opacity, i: s.centro.index, busy: s.busy || !!s.jump,
                       view: Number(getComputedStyle(document.querySelector('[data-corridoio-view]')).opacity) }; }"""))
        if not busy(page):
            return t
    raise RuntimeError("still busy")


def fade_timing(page, act, label):
    """Runs `act` (a press), steps to the end, and relates the canvas fades to
    the press and to the walk's clock."""
    rows = []
    act()
    run_until_idle(page, rows)
    run(page, C["fadeInMs"] + 200, lambda: rows.append({"t": now(page), "o": cstate(page)["opacity"]}))
    st = state(page)
    c = st["centro"]
    w = st["walk"]
    press = st["pressAt"]
    out = {"what": label, "fade_out_start_minus_press_ms": round(c["fadeOut"]["t0"] - press, 1)}
    below = next((r["t"] for r in rows if r["o"] < 1), None)
    zero = next((r["t"] for r in rows if r["o"] == 0), None)
    out["first_frame_below_1_after_press_ms"] = round(below - press, 1) if below is not None else None
    out["opacity_0_after_press_ms"] = round(zero - press, 1) if zero is not None else None
    if w and w["t0"] >= press:
        half = w["t0"] + C["fadeInAt"] * w["durationMs"]
        out["walk_ms"] = w["durationMs"]
        out["walk_clock_start_after_press_ms"] = round(w["t0"] - press, 1)
        out["fade_in_start_minus_walk_at_fadeInAt_ms"] = round(c["fadeIn"]["t0"] - half, 1)
    else:
        out["fade_in_start_after_press_ms"] = round(c["fadeIn"]["t0"] - press, 1)
    up = [r["t"] for r in rows if r["o"] >= 1 and r["t"] > c["fadeIn"]["t0"]]
    out["fade_in_full_after_press_ms"] = round(up[0] - press, 1) if up else None
    out["index_after"] = st["index"]
    out["canvas_index_after"] = c["index"]
    out["track"] = [(round(r["t"] - press), round(r["o"], 3)) for r in rows[::3]]
    return out


def canvas_point(page):
    r = page.evaluate(RECTS_JS)["canvas"]
    s = page.evaluate("() => { const b = document.querySelector('[data-corridoio-scene]').getBoundingClientRect(); return [b.left, b.top]; }")
    return s[0] + (r["left"] + r["right"]) / 2, s[1] + (r["top"] + r["bottom"]) / 2


def masked_diff(a, b, rect, dpr, scene_xy):
    d = np.abs(a - b).max(axis=2)
    mask = np.ones(d.shape, bool)
    if rect:
        x0 = int((scene_xy[0] + rect["left"] - SHADOW_PX) * dpr)
        x1 = int((scene_xy[0] + rect["right"] + SHADOW_PX) * dpr)
        y0 = int((scene_xy[1] + rect["top"] - SHADOW_PX) * dpr)
        y1 = int((scene_xy[1] + rect["bottom"] + SHADOW_PX) * dpr)
        mask[max(0, y0):y1, max(0, x0):x1] = False
    full = np.abs(a - b)
    return {"mean": round(float(full[mask].mean()), 4), "max": int(d[mask].max()), "left_out_px": int((~mask).sum())}


def vedi_cycle(page, vp, how):
    """Opens "Vedi" (button, click or tap on the canvas), then closes it."""
    scene_xy = page.evaluate("() => { const b = document.querySelector('[data-corridoio-scene]').getBoundingClientRect(); return [b.left, b.top]; }")
    rest = shot(page)
    rect = page.evaluate(RECTS_JS)["canvas"]
    t_click = now(page)
    if how == "button":
        page.locator("[data-corridoio-vedi]").click()
    elif how == "click":
        page.mouse.click(*canvas_point(page))
    else:
        page.touchscreen.tap(*canvas_point(page))
    for _ in range(600):
        run(page, FRAME)
        z = state(page)["zoom"]
        if z and z["phase"] == "open":
            break
        time.sleep(0.01)
    st = state(page)
    opened = bool(st["zoom"] and st["zoom"]["phase"] == "open")
    zin = st["zoomLog"]["in"]
    fo = st["centro"]["fadeOut"]
    run(page, 400)
    page.locator("[data-zoom-chiudi]").click()
    for _ in range(600):
        run(page, FRAME)
        if state(page)["zoom"] is None:
            break
    last_out = shot(page)
    st2 = state(page)
    zout = st2["zoomLog"]["out"]
    o_at_end = st2["centro"]["opacity"]
    run(page, C["fadeInMs"] + 300)
    st3 = state(page)
    after = shot(page)
    return {
        "how": how,
        "opened": opened,
        "fade_out_start_minus_click_ms": round(fo["t0"] - t_click, 1),
        "zoom_move_start_minus_fade_out_start_ms": round(zin["t0"] - fo["t0"], 1) if zin and zin["t0"] else None,
        "fadeOutMs": C["fadeOutMs"],
        "canvas_opacity_at_zoom_out_end": o_at_end,
        "fade_in_start_minus_zoom_out_end_ms": round(st3["centro"]["fadeIn"]["t0"] - zout["end"], 1),
        "zoom_out_end_vs_rest_canvas_left_out": masked_diff(last_out, rest, rect, vp["dpr"], scene_xy),
        "after_fade_in_vs_rest_whole_frame": masked_diff(after, rest, None, vp["dpr"], scene_xy),
        "canvas_opacity_after": st3["centro"]["opacity"],
    }


def first_view(browser, base, vp, query=""):
    """From the navigation: the canvas comes in with the reveal (D64), never before it."""
    ctx = browser.new_context(viewport={"width": vp["width"], "height": vp["height"]}, device_scale_factor=vp["dpr"])
    page = ctx.new_page()
    page.clock.install(time=START_TIME_MS)
    page.clock.pause_at(START_TIME_MS + 1)
    page.goto(f"{base}/i-miei-quadri{query}", wait_until="commit")
    rows = []
    for _ in range(900):
        page.clock.run_for(FRAME)
        time.sleep(0.01)
        try:
            r = page.evaluate("""() => { const c = window.__corridoio; if (!c) return null; const s = c.state;
              return { t: performance.now(), reveal: s.revealProgress, o: s.centro ? s.centro.opacity : 0 }; }""")
        except Exception:  # noqa: BLE001
            r = None
        if r:
            rows.append(r)
            if r["o"] * r["reveal"] >= 1:
                break
    ctx.close()
    revealed = next((r["t"] for r in rows if r["reveal"] >= 1), None)
    started = next((r["t"] for r in rows if r["reveal"] > 0), None)
    full = next((r["t"] for r in rows if r["o"] * r["reveal"] >= 1), None)
    fading = [r for r in rows if 0 < r["reveal"] < 1]
    return {"frames": len(rows), "canvas_seen_before_corridor": any(r["o"] > 0 and r["reveal"] == 0 and r["t"] >= (started or 0) for r in rows if started),
            "canvas_full_through_reveal": all(r["o"] >= 1 for r in fading) if fading else None,
            "reveal_end_after_script_ms": round(revealed - rows[0]["t"]) if revealed else None,
            "canvas_full_after_reveal_start_ms": round(full - started, 1) if full and started else None}


def tab_order(browser, base, vp, presses=10):
    ctx, page = open_page(browser, base, vp, "?n=2", visti=ALL)
    run(page, SHOWN_MS)
    seq = []
    for _ in range(presses):
        page.keyboard.press("Tab")
        seq.append(page.evaluate("""() => { const a = document.activeElement; if (!a || a === document.body) return 'body';
          return a.tagName.toLowerCase() + (a.dataset && Object.keys(a.dataset).length ? '[' + Object.keys(a.dataset)[0] + ']' : '') + ':' + (a.getAttribute('aria-label') || a.textContent.trim()).slice(0, 30); }"""))
    ctx.close()
    return seq


def accessibility(browser, base, vp):
    out = {}
    ctx, page = open_page(browser, base, vp, "?n=4", visti=ALL)
    run(page, SHOWN_MS)
    out["layer"] = page.evaluate("""() => { const l = document.querySelector('[data-centro]'); const img = l.querySelector('img');
      return { ariaHidden: l.getAttribute('aria-hidden'), imgAlt: img && img.getAttribute('alt'), focusable: l.querySelectorAll('[tabindex], a, button, input').length,
               cursor: getComputedStyle(l.querySelector('[data-centro-quadro]')).cursor, pointerEvents: getComputedStyle(l.querySelector('[data-centro-quadro]')).pointerEvents }; }""")
    names = []
    for n in range(1, 9):
        page.goto(f"{base}/i-miei-quadri?n={n}", wait_until="load")
        wait_ready(page)
        run(page, SHOWN_MS)
        alt = page.evaluate(f"() => document.querySelectorAll('[data-quadro] img')[{n - 1}].alt")
        named = page.evaluate("""(alt) => [...document.querySelectorAll('img')].filter((i) => i.alt === alt && !i.closest('[aria-hidden="true"]')).length""", alt)
        snap = page.locator("[data-corridoio-scene]").aria_snapshot()
        names.append({"n": n, "named_images": named, "in_aria_snapshot": snap.count(alt[:40]), "canvas_index": cstate(page)["index"] + 1})
    out["names_per_painting"] = names
    ctx.close()
    return out


def check_taps(browser, base, vp):
    out = {}
    # During a walk: a click on the canvas's place does nothing, then or later.
    ctx, page = open_page(browser, base, vp, "?n=2", visti=ALL)
    run(page, SHOWN_MS)
    x, y = canvas_point(page)
    page.keyboard.press("ArrowRight")
    run(page, 200)
    page.mouse.click(x, y)
    run(page, 1500)
    page.mouse.click(x, y)
    run_until_idle(page)
    run(page, 50)
    out["during_walk"] = {"zoom_after_walk": state(page)["zoom"], "index": state(page)["index"]}
    # During the canvas's own fade in (after the walk): ignored, not queued.
    page.keyboard.press("ArrowRight")
    for _ in range(400):
        run(page, FRAME)
        c = cstate(page)
        if c["fading"] == "in" and 0.2 < c["opacity"] < 0.8:
            break
    x, y = canvas_point(page)
    hit = page.evaluate("([x, y]) => { const e = document.elementFromPoint(x, y); return e ? e.className || e.tagName : null; }", [x, y])
    page.mouse.click(x, y)
    run_until_idle(page)
    run(page, C["fadeInMs"] + 100)
    out["during_fade_in"] = {"element_under_pointer": hit, "zoom_after": state(page)["zoom"]}
    # At rest: the pointer hits the canvas.
    out["at_rest_element_under_pointer"] = page.evaluate("([x, y]) => { const e = document.elementFromPoint(x, y); return e ? e.className : null; }", list(canvas_point(page)))
    ctx.close()
    return out


def check_long_jump_and_indietro(browser, base, vp):
    ctx, page = open_page(browser, base, vp, "?n=2", visti=ALL)
    run(page, SHOWN_MS)
    page.locator("[data-salta]").click()
    page.locator("[data-salta-voce]").nth(7).locator("[data-salta-scelta]").click()
    rows = []
    switch = None
    for _ in range(400):
        run(page, FRAME)
        r = page.evaluate("""() => { const s = window.__corridoio.state; const img = document.querySelector('[data-centro-quadro] img');
          return { o: s.centro.opacity, i: s.centro.index, view: Number(getComputedStyle(document.querySelector('[data-corridoio-view]')).opacity),
                   switched: !!(s.jump && s.jump.switched), decoded: !!(img && img.complete && img.naturalWidth > 0), busy: s.busy || !!s.jump }; }""")
        rows.append(r)
        if r["switched"] and switch is None:
            switch = len(rows) - 1
        if not r["busy"]:
            break
    seen_at_view = [r for r in rows if r["view"] > 0.02]
    out = {"canvas_own_opacity_min": min(r["o"] for r in rows),
           "canvas_index_before_switch": sorted({r["i"] for r in rows[:switch]}) if switch else None,
           "canvas_index_after_switch": sorted({r["i"] for r in rows[switch:] if r["view"] > 0}) if switch else None,
           "decoded_whenever_view_visible": all(r["decoded"] for r in seen_at_view),
           "effective_opacity_min": round(min(r["o"] * r["view"] for r in rows), 3),
           "index_after": state(page)["index"]}
    page.locator("[data-corridoio-indietro]").click()
    eff = []
    for _ in range(30):
        run(page, FRAME)
        try:
            # The inline opacity the fade sets (the view keeps the reveal's CSS
            # transition, which runs on the real clock, not the virtual one).
            eff.append(page.evaluate("() => [window.__corridoio.state.centro.opacity, Number(document.querySelector('[data-corridoio-view]').style.opacity || 1)]"))
        except Exception:  # noqa: BLE001 — navigated to the hall
            break
    ctx.close()
    out["indietro"] = {"canvas_own_opacity": sorted({round(a, 3) for a, _ in eff}), "view_opacity": [round(v, 2) for _, v in eff[::4]],
                       "effective_last": round(eff[-1][0] * eff[-1][1], 3) if eff else None}
    return out


def check_turn(browser, base, key):
    vp = VIEWPORTS[key]
    ctx, page = turn_script.open_hall(browser, base, vp)
    copy = []

    def during(pg, step):
        if step in (20, 60, 100):
            try:
                copy.append(pg.evaluate("""() => { const l = document.querySelector('.turn-overlay [data-centro]');
                  return l ? { children: l.childElementCount, opacity: l.firstElementChild ? getComputedStyle(l.firstElementChild).opacity : null } : null; }"""))
            except Exception:  # noqa: BLE001
                pass

    turn_script.run_turn(page, during=during)
    st = state(page)
    first = None
    for _ in range(int((C["fadeInMs"] + 400) / FRAME)):
        run(page, FRAME)
        if first is None and cstate(page)["opacity"] > 0:
            first = now(page)
    fin = state(page)
    ctx.close()
    # D64: in the hall's copy (it comes in with the crossfade) and at full
    # opacity as soon as the corridor page is live; no fade of its own.
    return {"hall_copy_layer": copy, "opacity_when_corridor_page_live": st["centro"]["opacity"],
            "own_fade_in_on_arrival": fin["centro"]["fadeIn"], "first_visible_frame_after_reveal_ms": round(first - fin["revealedAt"], 1) if first else None,
            "final_opacity": fin["centro"]["opacity"]}


def check_unlock(browser, base, vp):
    out = {}
    ctx, page = open_page(browser, base, vp, "", visti=[])
    hidden = [page.evaluate("() => document.querySelector('[data-salta]').hidden")]
    for _ in range(2):
        page.keyboard.press("ArrowRight")
        run_until_idle(page)
        run(page, 50)
        hidden.append(page.evaluate("() => document.querySelector('[data-salta]').hidden"))
    out["first_visit_hidden_after_1_2_3_seen"] = hidden
    ctx.close()
    for label, query, visti in (("returning_3_seen_on_1", "?n=1", [0, 1, 2]), ("returning_2_seen_arriving_on_3rd", "?n=5", [0, 1]),
                                ("returning_2_seen_on_seen", "?n=1", [0, 1])):
        ctx, page = open_page(browser, base, vp, query, visti=visti)
        out[label] = {"visible_at_once": page.evaluate("() => !document.querySelector('[data-salta]').hidden"),
                      "opacity": page.evaluate("() => getComputedStyle(document.querySelector('[data-salta]')).opacity"),
                      "salta": state(page)["salta"]}
        ctx.close()
    return out


def check_reduced(browser, base, vp):
    ctx, page = open_page(browser, base, vp, "?n=2", visti=ALL, reduced=True)
    run(page, SHOWN_MS)
    r0 = cstate(page)["rect"]
    t = fade_timing(page, lambda: page.keyboard.press("ArrowRight"), "reduced → (crossfade)")
    t["reducedMotionFadeMs"] = C["reducedMotionFadeMs"]
    t["walk_reducedMotionMs"] = SCENA["orientations"]["orizzontale"]["walk"]["reducedMotionMs"]
    # No movement: one rectangle per painting while it shows, no transform.
    rects = {}
    page.keyboard.press("ArrowLeft")
    for _ in range(60):
        run(page, FRAME)
        c = cstate(page)
        if c["opacity"] > 0:
            rects.setdefault(c["index"], set()).add(json.dumps(page.evaluate(RECTS_JS)["canvas"]))
    transform = page.evaluate("() => getComputedStyle(document.querySelector('[data-centro-quadro]')).transform")
    ctx.close()
    return {"walk": t, "rectangles_per_painting_while_shown": {k + 1: len(v) for k, v in rects.items()}, "transform": transform, "rect_before": r0}


def checks(browser, base, baseline):
    out = {}
    vp = VIEWPORTS["desktop"]
    for key in ("desktop", "phone"):
        v = VIEWPORTS[key]
        ctx, page = open_page(browser, base, v, "?n=2", visti=ALL)
        run(page, SHOWN_MS)
        res = [fade_timing(page, lambda: page.keyboard.press("ArrowRight"), "walk →"),
               fade_timing(page, lambda: page.keyboard.press("ArrowLeft"), "walk ←")]
        page.locator("[data-salta]").click()
        page.locator("[data-salta-voce]").nth(3).locator("[data-salta-scelta]").click()
        res.append(fade_timing(page, lambda: None, "Salta a… 2 → 4 (two positions)"))
        page.locator("[data-salta]").click()
        page.locator("[data-salta-voce]").nth(4).locator("[data-salta-scelta]").click()
        res.append(fade_timing(page, lambda: None, "Salta a… 4 → 5 (one position)"))
        out[f"fades_{v['name']}"] = res
        ctx.close()
    for key in ("desktop", "phone"):
        v = VIEWPORTS[key]
        cycles = []
        for how in ("button", "click", "tap"):
            if how == "tap":
                c2 = browser.new_context(viewport={"width": v["width"], "height": v["height"]}, device_scale_factor=v["dpr"], has_touch=True)
                page = c2.new_page()
                page.clock.install(time=START_TIME_MS)
                page.clock.pause_at(START_TIME_MS + 1)
                page.goto(f"{base}/i-miei-quadri?n=3", wait_until="load")
                corridor_common.wait_ready(page)
                ctx = c2
            else:
                ctx, page = open_page(browser, base, v, "?n=3", visti=ALL)
            run(page, SHOWN_MS)
            cycles.append(vedi_cycle(page, v, how))
            ctx.close()
        out[f"vedi_{v['name']}"] = cycles
    out["taps"] = check_taps(browser, base, vp)
    out["first_view"] = {k: first_view(browser, base, VIEWPORTS[k]) for k in ("desktop", "phone")}
    out["turn_arrival"] = {k: check_turn(browser, base, k) for k in ("desktop", "phone")}
    out["long_jump_and_indietro"] = check_long_jump_and_indietro(browser, base, vp)
    out["accessibility"] = accessibility(browser, base, vp)
    out["tab_order"] = tab_order(browser, base, vp)
    if baseline:
        out["tab_order_baseline"] = tab_order(browser, baseline, vp)
        out["tab_order_unchanged"] = out["tab_order"] == out["tab_order_baseline"]
    out["reduced"] = check_reduced(browser, base, vp)
    out["unlock_d56"] = check_unlock(browser, base, vp)
    return out


def boxes(browser, base, out_dir):
    """The box and the canvas at five sizes, every painting, "Salta a…" shown and not."""
    table = {}
    sizes = {}
    for vp in BOX_VIEWPORTS:
        rows = []
        for n in range(1, 9):
            per = {}
            for shown in (True, False):
                ctx, page = open_page(browser, base, vp, f"?n={n}", visti=ALL if shown else [])
                run(page, SHOWN_MS)
                r = page.evaluate(RECTS_JS)
                st = state(page)
                fig = page.evaluate(f"() => {{ const f = document.querySelectorAll('[data-quadro]')[{n - 1}]; return {{ formato: f.dataset.formato, share: Number(f.dataset.centroShare) }}; }}")
                if shown and n in (1, 6):
                    png = page.screenshot()
                    overlay(png, r, vp, page, out_dir / f"centro-box-{vp['name']}-n{n}.png")
                ctx.close()
                obstacles = {k: r[k] for k in ("indietro", "salta", "plaque", "buttons") if r[k]}
                gaps = {k: round(gap(r["canvas"], v), 1) for k, v in obstacles.items()}
                inside = r["canvas"]["left"] >= 0 and r["canvas"]["top"] >= 0 and r["canvas"]["right"] <= r["scene"]["width"] and r["canvas"]["bottom"] <= r["scene"]["height"]
                per["shown" if shown else "hidden"] = {"canvas": {k: round(v, 1) for k, v in r["canvas"].items()}, "box": {k: round(v, 1) for k, v in r["box"].items()},
                                                        "gaps": gaps, "inside_scene": inside, "salta_rect": r["salta"], "scene": r["scene"],
                                                        "formato": fig["formato"], "share": fig["share"], "opacity": st["centro"]["opacity"]}
            rows.append({"n": n, **per, "same_box_with_and_without_salta": per["shown"]["box"] == per["hidden"]["box"]})
        table[vp["name"]] = rows
        sizes[vp["name"]] = [{"n": r["n"], "formato": r["shown"]["formato"], "share": r["shown"]["share"],
                              "w": round(r["shown"]["canvas"]["right"] - r["shown"]["canvas"]["left"]),
                              "h": round(r["shown"]["canvas"]["bottom"] - r["shown"]["canvas"]["top"])} for r in rows]
        mins = {k: min(row["shown"]["gaps"].get(k, 1e9) for row in rows) for k in ("indietro", "salta", "plaque", "buttons")}
        print(vp["name"], "min gaps", mins, "same box", all(r["same_box_with_and_without_salta"] for r in rows))
    return table, sizes


def overlay(png, r, vp, page, path):
    img = Image.open(io.BytesIO(png)).convert("RGBA")
    k = vp["dpr"]
    sx, sy = page.evaluate("() => { const b = document.querySelector('[data-corridoio-scene]').getBoundingClientRect(); return [b.left, b.top]; }")
    ov = Image.new("RGBA", img.size, (0, 0, 0, 0))
    d = ImageDraw.Draw(ov)
    R = lambda q: [(sx + q["left"]) * k, (sy + q["top"]) * k, (sx + q["right"]) * k, (sy + q["bottom"]) * k]  # noqa: E731
    d.rectangle(R(r["box"]), outline=(40, 90, 220, 255), width=2 * k)
    d.rectangle(R(r["canvas"]), outline=(30, 150, 60, 255), width=3 * k)
    for key in ("indietro", "salta", "plaque", "buttons"):
        if r[key]:
            d.rectangle(R(r[key]), fill=(220, 40, 40, 60), outline=(200, 30, 30, 255), width=2 * k)
    Image.alpha_composite(img, ov).convert("RGB").save(path)


def butterflies(browser, base):
    """Every 20 ms for 60 s: each butterfly's gap to each keep-out area."""
    corridor_common.hide_farfalle = False
    res = {}
    for key in ("desktop", "phone", "small"):
        vp = VIEWPORTS[key]
        # 0.3-T12: butterflies come in phases; this seed starts with them, at
        # a painting whose canvas leaves them room on a phone too.
        ctx, page = open_page(browser, base, vp, "?n=5", visti=ALL, seed=farfalle_script.BUTTERFLY_SEED)
        run(page, farfalle_script.SHOWN_MS, step=20)
        gaps = {}

        def each():
            s = state(page)
            fs = s["animali"]["farfalle"] if s.get("animali") else s["farfalle"]
            canvas = page.evaluate(RECTS_JS)["canvas"]
            for b in fs["butterflies"]:
                for r in fs["keepOut"]:
                    area = r["area"]
                    rr = canvas if area == "centro" else r
                    gaps.setdefault(area, []).append(farfalle_script.circle_rect_gap(b, rr))

        run(page, 60_000, each, step=20)
        ctx.close()
        res[vp["name"]] = {a: round(min(v), 1) for a, v in gaps.items()}
        res[vp["name"]]["marginPx"] = SCENA["farfalle"]["keepOut"]["marginPx"]
    corridor_common.hide_farfalle = True
    return res


def real_clock_fades(browser, base, vp, runs=3):
    """Fade timings on the real clock, 4× CPU."""
    corridor_common.hide_farfalle = False
    out = []
    for _ in range(runs):
        ctx, page = open_page(browser, base, vp, "?n=2", visti=ALL, clock=False)
        cdp = ctx.new_cdp_session(page)
        cdp.send("Emulation.setCPUThrottlingRate", {"rate": 4})
        page.wait_for_timeout(SHOWN_MS + 500)
        page.keyboard.press("ArrowRight")
        page.wait_for_function("() => !window.__corridoio.state.busy", timeout=20_000)
        page.wait_for_timeout(C["fadeInMs"] + 200)
        st = state(page)
        w = st["walk"]
        out.append({"fade_out_minus_press": round(st["centro"]["fadeOut"]["t0"] - st["pressAt"], 1),
                    "walk_start_after_press": round(w["t0"] - st["pressAt"], 1),
                    "fade_in_minus_half": round(st["centro"]["fadeIn"]["t0"] - (w["t0"] + C["fadeInAt"] * w["durationMs"]), 1)})
        ctx.close()
    corridor_common.hide_farfalle = True
    return out


def compare_times(p, builds, runs=3):
    corridor_common.hide_farfalle = False
    gpu = p.chromium.launch(args=GPU_ARGS)
    out = {}
    for label, base in builds.items():
        for key in ("desktop", "phone"):
            vp = VIEWPORTS[key]
            r = {a: [farfalle_script.frame_times(gpu, base, vp, a) for _ in range(runs)] for a in ("walk", "vedi", "rest")}
            out[f"{label}-{vp['name']}"] = r
            print(label, vp["name"], json.dumps({a: [(x["p95_ms"], x["worst_ms"], x["task_ms_per_s"]) for x in v] for a, v in r.items()}))
        if label.endswith("T11"):
            out[f"real_clock_fades-{label}"] = {k: real_clock_fades(gpu, base, VIEWPORTS[k]) for k in ("desktop", "phone")}
            print("real clock fades", out[f"real_clock_fades-{label}"])
    gpu.close()
    corridor_common.hide_farfalle = True
    return out


def record_video(browser, base, vp, out, ffmpeg, reduced=False):
    corridor_common.hide_farfalle = False
    frames = []

    def rec(page, ms):
        for _ in range(ms // 40):
            page.clock.run_for(40)
            time.sleep(0.003)
            frames.append(page.screenshot())

    ctx = browser.new_context(viewport={"width": vp["width"], "height": vp["height"]}, device_scale_factor=vp["dpr"], has_touch=True,
                              reduced_motion="reduce" if reduced else "no-preference")
    ctx.add_init_script("try { if (!sessionStorage.getItem('seeded')) { localStorage.setItem('casa-di-marina.quadri', %s); sessionStorage.setItem('seeded', '1'); } } catch (e) {}"
                        % json.dumps(json.dumps({"v": 1, "piace": [], "carrello": [], "visti": page_slugs()})))
    page = ctx.new_page()
    page.clock.install(time=START_TIME_MS)
    page.clock.pause_at(START_TIME_MS + 1)
    page.goto(f"{base}/i-miei-quadri?n=2", wait_until="load")
    corridor_common.wait_ready(page)
    rec(page, 2400)                                   # the first view: the canvas fades in
    page.keyboard.press("ArrowRight")                 # → 2 → 3
    rec(page, 3800)
    page.keyboard.press("ArrowLeft")                  # ← 3 → 2
    rec(page, 3800)
    page.locator("[data-corridoio-vedi]").click()     # "Vedi" by the button
    rec(page, 3200)
    page.locator("[data-zoom-chiudi]").click()
    rec(page, 3400)
    page.touchscreen.tap(*canvas_point(page))         # "Vedi" by a tap on the canvas
    rec(page, 3200)
    page.locator("[data-zoom-chiudi]").click()
    rec(page, 3400)
    page.locator("[data-salta]").click()              # two positions: 2 → 4
    rec(page, 500)
    page.locator("[data-salta-voce]").nth(3).locator("[data-salta-scelta]").click()
    rec(page, 5400)
    page.locator("[data-salta]").click()              # a long jump: 4 → 8
    rec(page, 500)
    page.locator("[data-salta-voce]").nth(7).locator("[data-salta-scelta]").click()
    rec(page, 2400)
    ctx.close()
    corridor_common.hide_farfalle = True
    name = f"centro-{'ridotto-' if reduced else ''}{vp['name']}"
    tmp = out / f"_{name}"
    tmp.mkdir(exist_ok=True)
    for i, png in enumerate(frames):
        (tmp / f"f{i:05d}.png").write_bytes(png)
    subprocess.run([str(ffmpeg), "-y", "-loglevel", "error", "-framerate", "25", "-i", str(tmp / "f%05d.png"),
                    "-vf", "scale=trunc(iw/2)*2:trunc(ih/2)*2", "-c:v", "libx264", "-preset", "slow", "-crf", "22",
                    "-pix_fmt", "yuv420p", "-movflags", "+faststart", str(out / f"{name}.mp4")], check=True)
    for f in tmp.iterdir():
        f.unlink()
    tmp.rmdir()
    return len(frames)


def page_slugs():
    import salta
    return salta.SLUGS


def strips(browser, base, vp, out):
    """A walk (press → fade out, 50 % → fade in) and "Vedi" (fade out, then the zoom)."""
    ctx, page = open_page(browser, base, vp, "?n=2", visti=ALL)
    run(page, SHOWN_MS)
    frames, labels = [], []
    t0 = now(page)
    page.keyboard.press("ArrowRight")
    for _ in range(26):
        run(page, 80, step=16)
        st = state(page)
        frames.append(page.screenshot())
        labels.append(f"{round(now(page) - t0)} ms · α {st['centro']['opacity']:.2f}")
    run_until_idle(page)
    write_strip(frames, labels, out / f"centro-strip-walk-{vp['name']}.png", 220 if vp["width"] > 800 else 110, 7 if vp["width"] > 800 else 9)
    run(page, 800)
    frames, labels = [], []
    t0 = now(page)
    page.locator("[data-corridoio-vedi]").click()
    for _ in range(14):
        run(page, 40, step=20)
        st = state(page)
        frames.append(page.screenshot())
        labels.append(f"{round(now(page) - t0)} ms · α {st['centro']['opacity']:.2f}")
    write_strip(frames, labels, out / f"centro-strip-vedi-{vp['name']}.png", 220 if vp["width"] > 800 else 110, 7)
    ctx.close()


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--out", required=True)
    parser.add_argument("--baseline", help="dist/ of the 0.3-T10 build (frame times, Tab order)")
    parser.add_argument("--video", action="store_true")
    parser.add_argument("--skip-checks", action="store_true")
    parser.add_argument("--skip-boxes", action="store_true")
    parser.add_argument("--skip-times", action="store_true")
    parser.add_argument("--ffmpeg", default=default_ffmpeg())
    args = parser.parse_args()
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    path = out / "centro.json"
    results = json.loads(path.read_text(encoding="utf-8")) if path.exists() else {}
    with serve() as base, sync_playwright() as p:
        old_ctx = serve(Path(args.baseline), port=4398) if args.baseline else None
        old = old_ctx.__enter__() if old_ctx else None
        browser = p.chromium.launch(args=LAUNCH_ARGS)
        if not args.skip_checks:
            results["checks"] = checks(browser, base, old)
            print("checks", json.dumps(results["checks"], indent=1)[:6000])
            results["butterflies"] = butterflies(browser, base)
            print("butterflies", results["butterflies"])
        if not args.skip_boxes:
            results["boxes"], results["sizes"] = boxes(browser, base, out)
            print("sizes", json.dumps(results["sizes"]))
        if args.video:
            for key in ("desktop", "phone"):
                print("video", key, record_video(browser, base, VIEWPORTS[key], out, args.ffmpeg))
                strips(browser, base, VIEWPORTS[key], out)
            print("video reduced", record_video(browser, base, VIEWPORTS["desktop"], out, args.ffmpeg, reduced=True))
        browser.close()
        if not args.skip_times:
            builds = {"0.3-T10": old, "0.3-T11": base} if old else {"0.3-T11": base}
            results["frame_times"] = compare_times(p, builds)
        if old_ctx:
            old_ctx.__exit__(None, None, None)
    path.write_text(json.dumps(results, indent=1, ensure_ascii=False), encoding="utf-8")


if __name__ == "__main__":
    sys.exit(main())
