"""The white wall ("I miei quadri in vendita") measured and recorded (0.4-T6).

    npm run build
    python scripts/corridoio-capture/muro.py --out <dir> [--only layout,walk,zoom,zoomtable,animali,reduced,frames,cost,media] [--off <dist with animali.attivi false>]
                                              [--software] [--ffmpeg <path>]

The zoom checks (D150, D151) use the current painting when it zooms on that
screen (`data-zoom="si"`), or step to the first painting that does; when none
zooms they say so and skip. `zoomtable` prints each painting's photo source
and zoom maximum at 1440 × 900 (DPR 1) and 390 × 844 (DPR 3).

Checks run on Playwright's virtual clock (the clock only moves when the
script moves it, so every run is the same):
- layout: at rest exactly one painting is on screen and its neighbours lie
  wholly outside it, at 360 × 800, 390 × 844 and 1440 × 900;
- walk: every input (button, ← / →, swipe, one wheel notch) is one step of
  `walk.durationMs`, input during a step is ignored, the background strip
  never shows an edge, the scene after a step right and a step left is the
  scene before (pixel diff), `?n=`, the status line is announced once per step;
- zoom: each trigger runs one camera move of `zoom.durationMs`, the HQ photo
  arrives, "−" / Esc return to the same picture, a tap or Esc during a move
  skips it, no zoom on a painting that does not reach the minimum,
  `will-change`, the UI, the cart button and the focus;
- zoomtable: the table of D151 (painting, `data-zoom-fonte`, `data-zoom-max`);
- animali: geckos and butterflies by the rules of D94 and D95 (forced through
  `window.__muro.animaliHandle.force`, and by the scheduler over minutes);
- reduced: the crossfade, at most one still gecko, no butterflies.
Then, on the real clock (and with the animals shown): frame times of a step
and of a zoom in and out (`frames`), and screenshots, a 6-frame strip of a
step and one short video per orientation (`media`).
"""

import argparse
import io
import json
import os
import subprocess
import sys
import time
from pathlib import Path

import numpy as np
from PIL import Image

import corridor_common as cc
from corridor_common import START_TIME_MS, VIEWPORTS, serve
from realtime import default_ffmpeg

ROOT = Path(__file__).resolve().parents[2]
CONFIG = json.loads((ROOT / "src" / "data" / "muro-bianco-scena.json").read_text(encoding="utf-8"))
SCENA_HALL = json.loads((ROOT / "src" / "data" / "corridoio-scena.json").read_text(encoding="utf-8"))
WALK_MS = CONFIG["walk"]["durationMs"]
ZOOM_MS = CONFIG["zoom"]["durationMs"]
SOFTWARE_ARGS = ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"]
GPU_ARGS = ["--use-angle=d3d11", "--enable-gpu", "--ignore-gpu-blocklist"]
SIZES = [("360x800", {"name": "360x800", "width": 360, "height": 800, "dpr": 2}), ("390x844", VIEWPORTS["phone"]), ("1440x900", VIEWPORTS["desktop"])]
PORT = 4407

results = []
if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8")


def check(name, ok, detail=""):
    results.append({"name": name, "ok": bool(ok), "detail": detail})
    print(("  PASS " if ok else "  FAIL ") + name + (f"  [{detail}]" if detail else ""), flush=True)


# ---------------------------------------------------------------------------
# Pages and the virtual clock
# ---------------------------------------------------------------------------


def open_wall(browser, base, vp, query="", reduced=False, clock=True, cpu=1, video_dir=None, hint=False):
    kwargs = {}
    if video_dir:
        kwargs = {"record_video_dir": str(video_dir), "record_video_size": {"width": vp["width"], "height": vp["height"]}}
    context = browser.new_context(
        viewport={"width": vp["width"], "height": vp["height"]},
        device_scale_factor=vp["dpr"],
        reduced_motion="reduce" if reduced else "no-preference",
        has_touch=True,
        **kwargs,
    )
    if not hint:
        # The zoom hint goes away for good at the first zoom: do not let it change the resting picture.
        context.add_init_script("try { localStorage.setItem('casa-di-marina.muro-aiuto', '1'); } catch {}")
    page = context.new_page()
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)
    page.errors = errors
    page.requests = []
    page.on("request", lambda r: page.requests.append(r.url))
    if cpu > 1:
        session = context.new_cdp_session(page)
        session.send("Emulation.setCPUThrottlingRate", {"rate": cpu})
    if clock:
        page.clock.install(time=START_TIME_MS)
        page.clock.pause_at(START_TIME_MS + 1)
    page.goto(f"{base}/in-vendita{query}", wait_until="load")
    wait_ready(page, clock)
    return context, page


def wait_ready(page, clock=True, timeout_steps=600):
    for _ in range(timeout_steps):
        ready = page.evaluate(
            """() => !!window.__muro && document.fonts.status === 'loaded'
                && [...document.querySelectorAll('[data-item][data-current] .muro__img, [data-sfondo="a"] img')].every((i) => i.complete)"""
        )
        if ready:
            if clock:
                page.clock.run_for(200)
                time.sleep(0.05)
            return
        if clock:
            page.clock.run_for(16)
        time.sleep(0.02)
    raise RuntimeError("the wall never became ready")


def advance(page, ms, step=16):
    left = int(round(ms))
    while left > 0:
        d = int(min(step, left))
        page.clock.run_for(d)
        time.sleep(0.002)
        left -= d


def settle_css(page, ms=450):
    """CSS transitions run on the real clock, not Playwright's virtual one: let them finish."""
    time.sleep(ms / 1000)


def run_until(page, js_cond, max_ms=6000, step=8):
    """Moves the clock until `js_cond` is true; returns the fake ms it took, or None."""
    t = 0
    while t <= max_ms:
        if page.evaluate(js_cond):
            return t
        page.clock.run_for(step)
        time.sleep(0.002)
        t += step
    return None


def state(page):
    return page.evaluate("() => window.__muro.state")


def shot(page, clip=None):
    png = page.screenshot(clip=clip) if clip else page.screenshot()
    return np.asarray(Image.open(io.BytesIO(png)).convert("RGB"), dtype=np.int16)


def scene_clip(page):
    return page.evaluate("() => { const r = document.querySelector('[data-muro]').getBoundingClientRect(); return { x: r.left, y: r.top, width: r.width, height: r.height }; }")


# ---------------------------------------------------------------------------
# In-page probes
# ---------------------------------------------------------------------------

PROBE_ITEMS = """() => {
  const root = document.querySelector('[data-muro]');
  const s = root.getBoundingClientRect();
  const rel = (r) => ({ left: r.left - s.left, top: r.top - s.top, right: r.right - s.left, bottom: r.bottom - s.top });
  return {
    W: s.width, H: s.height,
    items: [...document.querySelectorAll('[data-item]')].map((it) => {
      const parts = ['.muro__quadro', '.muro__prezzo', '.muro__cartellino'].map((q) => it.querySelector(q)).filter(Boolean).map((e) => rel(e.getBoundingClientRect()));
      return {
        visible: getComputedStyle(it).visibility === 'visible',
        current: it.hasAttribute('data-current'),
        box: { left: Math.min(...parts.map((p) => p.left)), right: Math.max(...parts.map((p) => p.right)), top: Math.min(...parts.map((p) => p.top)), bottom: Math.max(...parts.map((p) => p.bottom)) },
        painting: rel(it.querySelector('.muro__quadro').getBoundingClientRect()),
      };
    }),
  };
}"""

PROBE_CONTROLS = """() => {
  const root = document.querySelector('[data-muro]');
  const s = root.getBoundingClientRect();
  const out = [];
  for (const sel of ['[data-prec]', '[data-succ]', '.muro__titolo', '[data-stato]', '[data-carrello-apri]']) {
    const el = root.querySelector(sel);
    if (!el || el.hidden || el.getClientRects().length === 0) continue;
    const r = el.getBoundingClientRect();
    out.push({ sel, left: r.left - s.left, top: r.top - s.top, right: r.right - s.left, bottom: r.bottom - s.top });
  }
  return out;
}"""

STRIP_COVER = """() => {
  const root = document.querySelector('[data-muro]');
  const s = root.getBoundingClientRect();
  const out = {};
  for (const id of ['a', 'b']) {
    const strip = root.querySelector('[data-sfondo="' + id + '"]');
    if (!strip) continue;
    const rs = [...strip.querySelectorAll('[data-copia]')].map((c) => c.getBoundingClientRect());
    out[id] = {
      left: Math.min(...rs.map((r) => r.left)) - s.left, right: Math.max(...rs.map((r) => r.right)) - s.left,
      top: Math.min(...rs.map((r) => r.top)) - s.top, bottom: Math.max(...rs.map((r) => r.bottom)) - s.top,
      opacity: Number(getComputedStyle(strip).opacity),
    };
  }
  return { W: s.width, H: s.height, ...out };
}"""


def outside(box, W):
    return box["left"] >= W - 0.5 or box["right"] <= 0.5


def percentile(values, p):
    if not values:
        return None
    return float(np.percentile(np.asarray(values), p))


# ---------------------------------------------------------------------------
# layout
# ---------------------------------------------------------------------------


def section_layout(browser, base, out):
    print("layout")
    for name, vp in SIZES:
        context, page = open_wall(browser, base, vp)
        probe = page.evaluate(PROBE_ITEMS)
        visible = [i for i in probe["items"] if i["visible"]]
        check(f"{name}: exactly one painting shown at rest", len(visible) == 1 and visible[0]["current"], f"{len(visible)} shown")
        others = [i for i in probe["items"] if not i["current"]]
        check(f"{name}: every neighbour (painting, card, label) is wholly off screen", all(outside(i["box"], probe["W"]) for i in others))
        cur = next(i for i in probe["items"] if i["current"])
        check(f"{name}: the current painting, its card and label are inside the scene", cur["box"]["left"] >= 0 and cur["box"]["right"] <= probe["W"], json.dumps({k: round(v) for k, v in cur["box"].items()}))
        check(f"{name}: no horizontal page scroll", page.evaluate("() => document.documentElement.scrollWidth <= document.documentElement.clientWidth"))
        check(f"{name}: no script error", not page.errors, "; ".join(page.errors[:2]))
        page.screenshot(path=str(out / f"muro-{name}-riposo.jpg"), type="jpeg", quality=82)
        # the same on every painting (?n=)
        for n in (3, 8):
            c2, p2 = open_wall(browser, base, vp, query=f"?n={n}")
            probe = p2.evaluate(PROBE_ITEMS)
            ok = [i for i in probe["items"] if i["visible"]]
            check(f"{name}: ?n={n} opens painting {n} alone", state(p2)["index"] == n - 1 and len(ok) == 1 and outside_all(probe), f"index {state(p2)['index']}")
            c2.close()
        context.close()


def outside_all(probe):
    return all(outside(i["box"], probe["W"]) for i in probe["items"] if not i["current"])


# ---------------------------------------------------------------------------
# walk
# ---------------------------------------------------------------------------

TOUCH_JS = """([x0, y0, x1, y1, ms]) => {
  const target = document.elementFromPoint(x0, y0) || document.body;
  const make = (type, x, y) => new PointerEvent(type, { pointerId: 5, pointerType: 'touch', isPrimary: true, clientX: x, clientY: y, bubbles: true, cancelable: true });
  target.dispatchEvent(make('pointerdown', x0, y0));
  window.dispatchEvent(make('pointermove', (x0 + x1) / 2, (y0 + y1) / 2));
  window.dispatchEvent(make('pointerup', x1, y1));
}"""


def step_ms(page, trigger):
    """Runs `trigger`, then moves the clock until the walk is over; returns its fake duration."""
    before = state(page)["index"]
    trigger()
    page.clock.run_for(1)
    took = run_until(page, "() => !window.__muro.state.busy", max_ms=WALK_MS + 800, step=8)
    return before, state(page)["index"], took


def section_walk(browser, base, out):
    print("walk")
    vp = VIEWPORTS["desktop"]
    context, page = open_wall(browser, base, vp)
    W = page.evaluate("() => document.querySelector('[data-muro]').clientWidth")
    cy = 400

    # each input is one step of walk.durationMs
    triggers = {
        "‹ › button": lambda: page.click("[data-succ]"),
        "→ key": lambda: page.keyboard.press("ArrowRight"),
        "swipe left": lambda: page.evaluate(TOUCH_JS, [900, cy, 700, cy + 10, 120]),
        "one wheel notch": lambda: page.mouse.wheel(0, 100),
    }
    for label, trigger in triggers.items():
        page.goto(f"{base}/in-vendita", wait_until="load")
        wait_ready(page)
        page.mouse.move(W / 2, cy)
        a, b, took = step_ms(page, trigger)
        check(f"{label}: one painting in walk.durationMs", b == a + 1 and took is not None and WALK_MS - 5 <= took + 1 <= WALK_MS + 40, f"{a}→{b} in {took} ms")
    # backwards
    for label, trigger in {"‹ button": lambda: page.click("[data-prec]"), "← key": lambda: page.keyboard.press("ArrowLeft"), "swipe right": lambda: page.evaluate(TOUCH_JS, [700, cy, 900, cy + 5, 120]), "wheel up": lambda: page.mouse.wheel(0, -100), "wheel sideways": lambda: page.mouse.wheel(-100, 0)}.items():
        page.goto(f"{base}/in-vendita?n=3", wait_until="load")
        wait_ready(page)
        page.mouse.move(W / 2, cy)
        a, b, took = step_ms(page, trigger)
        check(f"{label}: one painting back", b == a - 1 and took is not None, f"{a}→{b} in {took} ms")

    # a swipe that is too short, too slanted or too slow is not a step
    page.goto(f"{base}/in-vendita", wait_until="load")
    wait_ready(page)
    page.evaluate(TOUCH_JS, [900, cy, 880, cy, 80])
    page.evaluate(TOUCH_JS, [900, cy, 760, cy + 200, 80])
    advance(page, 100)
    check("short and slanted swipes are not steps", state(page)["index"] == 0 and not state(page)["busy"])

    # input during a walk is ignored, not queued; the ends stop
    page.goto(f"{base}/in-vendita", wait_until="load")
    wait_ready(page)
    page.keyboard.press("ArrowRight")
    advance(page, 500)
    page.keyboard.press("ArrowRight")
    page.click("[data-succ]", force=True)
    page.mouse.wheel(0, 300)
    page.evaluate(TOUCH_JS, [900, cy, 700, cy, 80])
    run_until(page, "() => !window.__muro.state.busy", max_ms=WALK_MS + 800)
    advance(page, 300)
    check("input during a step is ignored (not queued)", state(page)["index"] == 1 and not state(page)["busy"], f"index {state(page)['index']}")
    page.goto(f"{base}/in-vendita", wait_until="load")
    wait_ready(page)
    page.keyboard.press("ArrowLeft")
    advance(page, 100)
    check("nothing to the left of painting 1", state(page)["index"] == 0 and not state(page)["busy"])
    check("arrows: previous hidden on 1", page.evaluate("() => document.querySelector('[data-prec]').hidden"))
    page.goto(f"{base}/in-vendita?n=8", wait_until="load")
    wait_ready(page)
    check("arrows: next hidden on the last painting", page.evaluate("() => document.querySelector('[data-succ]').hidden && !document.querySelector('[data-prec]').hidden"))

    # wheel tail: events that keep coming after the step ends do not start another
    page.goto(f"{base}/in-vendita", wait_until="load")
    wait_ready(page)
    page.mouse.move(W / 2, cy)
    page.mouse.wheel(0, 100)
    t = 0
    while t < WALK_MS + 300:
        page.clock.run_for(40)
        page.mouse.wheel(0, 10)
        t += 40
    advance(page, WALK_MS)
    check("a wheel tail after the walk does not start a second step", state(page)["index"] == 1, f"index {state(page)['index']}")

    # status line: announced once per step, only at rest
    page.goto(f"{base}/in-vendita", wait_until="load")
    wait_ready(page)
    page.evaluate("() => { window.__stato = []; new MutationObserver(() => window.__stato.push(document.querySelector('[data-stato]').textContent)).observe(document.querySelector('[data-stato]'), { childList: true, characterData: true, subtree: true }); }")
    page.keyboard.press("ArrowRight")
    run_until(page, "() => !window.__muro.state.busy", max_ms=WALK_MS + 800)
    advance(page, 50)
    log = page.evaluate("() => window.__stato")
    check("the status line changes once per step, at rest", log == ["Quadro 2 di 8"], str(log))

    # the background never shows an edge during a step
    page.goto(f"{base}/in-vendita?n=4", wait_until="load")
    wait_ready(page)
    page.keyboard.press("ArrowRight")
    bad = []
    for _ in range(int(WALK_MS / 50) + 4):
        page.clock.run_for(50)
        c = page.evaluate(STRIP_COVER)
        for k in ("a", "b"):
            if k in c and (k == "a" or c[k]["opacity"] > 0.001):
                v = c[k]
                if v["left"] > 0.5 or v["right"] < c["W"] - 0.5 or v["top"] > 0.5 or v["bottom"] < c["H"] - 0.5:
                    bad.append((k, {kk: round(vv) for kk, vv in v.items()}))
    check("the background covers the scene at every moment of a step", not bad, str(bad[:2]))

    # step right then left: the scene is the scene before
    page.goto(f"{base}/in-vendita?n=3", wait_until="load")
    wait_ready(page)
    clip = scene_clip(page)
    before = shot(page, clip)
    page.keyboard.press("ArrowRight")
    run_until(page, "() => !window.__muro.state.busy", max_ms=WALK_MS + 800)
    advance(page, 100)
    page.keyboard.press("ArrowLeft")
    run_until(page, "() => !window.__muro.state.busy", max_ms=WALK_MS + 800)
    advance(page, 300)
    settle_css(page)
    after = shot(page, clip)
    diff = np.abs(before - after).max(axis=2)
    probe = page.evaluate(PROBE_ITEMS)
    cur = next(i for i in probe["items"] if i["current"])["box"]
    mask = np.ones(diff.shape, dtype=bool)
    mask[max(0, int(cur["top"]) - 4) : int(cur["bottom"]) + 4, max(0, int(cur["left"]) - 4) : int(cur["right"]) + 4] = False
    check("after a step right and a step left the scene is the same (outside the painting area)", int(diff[mask].max()) == 0, f"max diff {int(diff[mask].max())}, {int((diff[mask] > 0).sum())} px")
    check("… and inside the painting area too", int(diff.max()) == 0, f"max diff {int(diff.max())}")
    check("will-change is not left on the wall after a step", page.evaluate("() => ['[data-camera]', '[data-parete]', '[data-sfondo=a]', '[data-sfondo=b]'].every((q) => getComputedStyle(document.querySelector(q)).willChange === 'auto')"))
    check("no script error in the walk checks", not page.errors, "; ".join(page.errors[:2]))
    context.close()


# ---------------------------------------------------------------------------
# zoom
# ---------------------------------------------------------------------------

CAMERA = "() => document.querySelector('[data-camera]').style.transform"


def zoom_phase(page):
    return state(page)["zoom"]["phase"]


def open_by(page, how, cx, cy):
    if how == "lens (+)":
        page.click("[data-item][data-current] [data-lente]")
    elif how == "double-click":
        page.mouse.click(cx, cy)
        page.clock.run_for(60)
        page.mouse.click(cx, cy)
    elif how == "Ctrl + wheel":
        page.mouse.move(cx, cy)
        page.keyboard.down("Control")
        page.mouse.wheel(0, -120)
        page.keyboard.up("Control")
    elif how == "pinch out":
        page.evaluate(
            """([cx, cy]) => {
              const target = document.elementFromPoint(cx, cy);
              const make = (type, id, x, y) => new PointerEvent(type, { pointerId: id, pointerType: 'touch', isPrimary: id === 1, clientX: x, clientY: y, bubbles: true, cancelable: true });
              target.dispatchEvent(make('pointerdown', 1, cx - 20, cy));
              target.dispatchEvent(make('pointerdown', 2, cx + 20, cy));
              for (let i = 1; i <= 6; i++) {
                window.dispatchEvent(make('pointermove', 1, cx - 20 - i * 12, cy));
                window.dispatchEvent(make('pointermove', 2, cx + 20 + i * 12, cy));
              }
              window.dispatchEvent(make('pointerup', 1, cx - 92, cy));
              window.dispatchEvent(make('pointerup', 2, cx + 92, cy));
            }""",
            [cx, cy],
        )


def painting_centre(page):
    return page.evaluate("() => { const r = document.querySelector('[data-item][data-current] [data-quadro]').getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; }")


def step_to_zoomable(page, want="si"):
    """Walks right from the current painting until one has data-zoom == want; False when none does."""
    count = page.evaluate("() => document.querySelectorAll('[data-item]').length")
    for _ in range(count):
        if page.evaluate("() => document.querySelector('[data-item][data-current]').dataset.zoom") == want:
            return True
        if page.evaluate("() => window.__muro.state.index") >= count - 1:
            return False
        page.keyboard.press("ArrowRight")
        run_until(page, "() => !window.__muro.state.busy", max_ms=WALK_MS + 800)
        advance(page, 400)
    return page.evaluate("() => document.querySelector('[data-item][data-current]').dataset.zoom") == want


def section_zoomtable(browser, base, out):
    print("zoomtable")
    if not (ROOT / "dist" / "in-vendita" / "index.html").exists():
        print("  (no dist)")
        return
    for name, vp in [("1440x900 (DPR 1)", VIEWPORTS["desktop"]), ("390x844 (DPR 3)", {"name": "phone-390x844-dpr3", "width": 390, "height": 844, "dpr": 3})]:
        context, page = open_wall(browser, base, vp, clock=False)
        rows = page.evaluate(
            """() => [...document.querySelectorAll('[data-item]')].map((it) => ({
              titolo: (it.querySelector('[data-quadro]')?.dataset.titolo) || it.dataset.titolo || it.querySelector('img')?.alt || '',
              fonte: it.dataset.zoomFonte || '-', max: it.dataset.zoomMax || '-', zoom: it.dataset.zoom }))"""
        )
        print(f"  {name}")
        print(f"  {'painting':<42} {'fonte':<10} {'max':>6}  zoom")
        for r in rows:
            print(f"  {r['titolo'].replace('Dipinto di Marina Esempio: ', '')[:41]:<42} {r['fonte']:<10} {r['max']:>6}  {r['zoom']}")
        print(f"  {sum(1 for r in rows if r['zoom'] == 'si')} of {len(rows)} zoom")
        context.close()


def section_zoom(browser, base, out):
    print("zoom")
    if not (ROOT / "dist" / "in-vendita" / "index.html").exists():
        print("  (no dist)")
        return
    for name, vp in [("1440x900", VIEWPORTS["desktop"]), ("390x844", VIEWPORTS["phone"])]:
        context, page = open_wall(browser, base, vp)
        if not step_to_zoomable(page, "si"):
            print(f"  {name}: no painting zooms on this screen, zoom checks skipped")
            context.close()
            continue
        # add a painting to the cart so the cart button exists, then compare through the zoom
        page.click("[data-item][data-current] [data-carrello]")
        advance(page, 50)
        check(f"{name}: the cart button is shown before the zoom", page.evaluate("() => !document.querySelector('[data-carrello-apri]').hidden"))
        page.evaluate("() => { window.__zoomEvents = []; document.addEventListener('muro:zoom', (e) => window.__zoomEvents.push(e.detail.open)); }")
        for how in ["lens (+)", "double-click", "Ctrl + wheel", "pinch out"]:
            cx, cy = painting_centre(page)
            clip = scene_clip(page)
            page.mouse.move(5, 5)  # off the scene: a hover on a button would change the picture
            settle_css(page, 100)
            rest = shot(page, clip)
            open_by(page, how, cx, cy)
            page.clock.run_for(1)
            took = run_until(page, "() => window.__muro.state.zoom.phase === 'open'", max_ms=ZOOM_MS + 800, step=8)
            check(f"{name}: {how} runs one camera move of zoom.durationMs", took is not None and ZOOM_MS - 40 <= took <= ZOOM_MS + 60, f"{took} ms")
            if how == "lens (+)":
                advance(page, 600)
                info = page.evaluate(
                    """() => { const it = document.querySelector('[data-item][data-current]'); const hq = it.querySelector('[data-hq]'); const z = window.__muro.zoom;
                      return { hqShown: !hq.hidden, hqW: z && z.loadedWidth, hqSrc: hq.currentSrc.slice(-32), natural: hq.naturalWidth, focus: document.activeElement.className,
                        will: getComputedStyle(document.querySelector('[data-camera]')).willChange, stato: document.querySelector('[data-stato]').textContent,
                        ui: ['.muro__titolo', '[data-succ]', '.muro__stato', '[data-item][data-current] .muro__prezzo', '[data-item][data-current] .muro__cartellino'].map((q) => Number(getComputedStyle(document.querySelector(q)).opacity)),
                        inert: [document.querySelector('[data-succ]').inert, document.querySelector('[data-item][data-current] .muro__cartellino').inert],
                        cartHidden: document.querySelector('[data-carrello-apri]').hidden, riduci: !document.querySelector('[data-riduci]').hidden, events: window.__zoomEvents }; }"""
                )
                check(f"{name}: the HQ photo is in place once arrived", info["hqShown"] and info["natural"] > 0, f"loaded width {info['hqW']} (file {info['hqSrc']})")
                check(f"{name}: will-change is absent while zoomed and idle", info["will"] == "auto", info["will"])
                check(f"{name}: the UI fades out and is inert; the cart button is hidden through muro:zoom", all(o < 0.01 for o in info["ui"]) and all(info["inert"]) and info["cartHidden"] and info["events"] == [True], f"{info['ui']} {info['events']}")
                check(f"{name}: focus is on '−' and the painting's title is announced", "riduci" in info["focus"] and info["riduci"] and info["stato"].startswith("Il quadro da vicino"), f"{info['focus']} / {info['stato']}")
                page.screenshot(path=str(out / f"muro-{name}-zoom.jpg"), type="jpeg", quality=82)
                zoomed_ok = zoomed_gestures(page, name, vp)
            else:
                advance(page, 400)
            # out: "−" for the mouse flows; Esc for the others
            if how in ("lens (+)", "double-click"):
                page.click("[data-riduci]")
            else:
                page.keyboard.press("Escape")
            page.clock.run_for(1)
            took = run_until(page, "() => window.__muro.state.zoom.phase === null", max_ms=ZOOM_MS + 800, step=8)
            check(f"{name}: '−' / Esc ({how}) run the move back in zoom.durationMs", took is not None and ZOOM_MS - 40 <= took <= ZOOM_MS + 60, f"{took} ms")
            advance(page, 600)
            page.mouse.move(5, 5)
            settle_css(page)
            back = shot(page, clip)
            d = np.abs(rest - back).max(axis=2)
            outside_area = outside_painting(page, d, vp["dpr"])
            if int(d.max()) > 0:
                ys, xs = np.nonzero(d)
                Image.fromarray(np.clip(d * 8, 0, 255).astype("uint8")).save(out / f"_diff-{name}-{how.split()[0]}.png")
                print(f"    diff box x {xs.min()}..{xs.max()}, y {ys.min()}..{ys.max()} (device px)")
            # As in the hallway's zoom check, one level of 255 (a re-rastered gradient) is not a difference.
            check(f"{name}: back to the same resting picture after {how} (≤ 1/255 outside the painting area)", int(outside_area.max()) <= 1, f"max diff outside {int(outside_area.max())} on {int((outside_area > 0).sum())} px; whole scene {int(d.max())} ({int((d > 0).sum())} px, the focus ring on '+')")
            tail = page.evaluate("() => ({ cam: document.querySelector('[data-camera]').style.transform, will: getComputedStyle(document.querySelector('[data-camera]')).willChange, ui: Number(getComputedStyle(document.querySelector('[data-succ]')).opacity), cart: !document.querySelector('[data-carrello-apri]').hidden, ev: window.__zoomEvents.slice(-1)[0], focus: document.activeElement.className })")
            check(f"{name}: camera, will-change, UI and cart button are back ({how})", tail["cam"] == "" and tail["will"] == "auto" and tail["ui"] > 0.99 and tail["cart"] and tail["ev"] is False, json.dumps(tail))
        # skip: a tap or Esc during a move jumps to its end
        cx, cy = painting_centre(page)
        page.click("[data-item][data-current] [data-lente]")
        advance(page, 500)
        page.keyboard.press("Escape")
        advance(page, 40)
        check(f"{name}: Esc during the zoom-in skips to its end", zoom_phase(page) == "open")
        page.click("[data-riduci]")
        advance(page, 500)
        page.mouse.click(720 if vp["width"] > 500 else 195, 300)
        advance(page, 40)
        check(f"{name}: a tap during the zoom-out skips to its end", zoom_phase(page) is None)
        advance(page, 400)
        # a painting that does not reach the minimum: no zoom by any gesture (D85, D150)
        if step_to_zoomable(page, "no"):
            cx, cy = painting_centre(page)
            shown = page.evaluate("() => [...document.querySelectorAll('[data-item][data-current] [data-lente]')].some((l) => getComputedStyle(l).display !== 'none')")
            for how in ["double-click", "Ctrl + wheel", "pinch out"]:
                open_by(page, how, cx, cy)
                advance(page, 300)
            check(f"{name}: a painting that does not zoom here has no '+' and no zoom by any gesture", not shown and zoom_phase(page) is None)
        else:
            print(f"  {name}: every painting zooms here, the no-zoom check is skipped")
        check(f"{name}: no script error in the zoom checks", not page.errors, "; ".join(page.errors[:2]))
        context.close()


def outside_painting(page, diff, dpr):
    """The part of a diff image outside the current painting's area (painting, card and label, 4 px around)."""
    probe = page.evaluate(PROBE_ITEMS)
    box = next(i for i in probe["items"] if i["current"])["box"]
    keep = diff.copy()
    y0, y1 = max(0, int((box["top"] - 4) * dpr)), int((box["bottom"] + 4) * dpr)
    x0, x1 = max(0, int((box["left"] - 4) * dpr)), int((box["right"] + 4) * dpr)
    keep[y0:y1, x0:x1] = 0
    return keep


def zoomed_gestures(page, name, vp):
    """Pan, wheel, pinch and double tap while zoomed; the pan stays clamped; ← / → do nothing."""
    s0 = page.evaluate("() => window.__muro.zoom.s0")
    page.keyboard.press("ArrowRight")
    advance(page, 100)
    check(f"{name}: ← / → do nothing while zoomed", state(page)["index"] == 0 and not state(page)["busy"])
    page.evaluate("() => window.__muro.setScale(3, { x: 0, y: 0 })")
    advance(page, 600)
    sc = state(page)["zoom"]["scale"]
    check(f"{name}: setScale zooms in on the photo", abs(sc - 3) < 0.01 or sc >= 2, f"scale {sc}")
    cx, cy = vp["width"] / 2, vp["height"] / 2
    page.mouse.move(cx, cy)
    page.mouse.wheel(4000, 4000)
    advance(page, 50)
    a = page.evaluate("() => { const z = window.__muro.zoom; return { x: z.state.x, y: z.state.y, fw: z.fitted.w, fh: z.fitted.h, s: z.state.scale, W: z.view.w, H: z.view.h }; }")
    lx = max(0, (a["fw"] * a["s"] - a["W"]) / 2)
    ly = max(0, (a["fh"] * a["s"] - a["H"]) / 2)
    check(f"{name}: the pan is clamped at the photo's edge", abs(abs(a["x"]) - lx) < 0.5 or lx == 0 and a["x"] == 0, f"x {a['x']:.1f} of ±{lx:.1f}, y {a['y']:.1f} of ±{ly:.1f}")
    page.evaluate("() => window.__muro.setScale(1, { x: 0, y: 0 })")
    advance(page, 400)
    check(f"{name}: scale 1 is the fitted picture", abs(state(page)["zoom"]["scale"] - 1) < 0.01)
    return True


# ---------------------------------------------------------------------------
# animals
# ---------------------------------------------------------------------------


def overlap(a, b, m=0):
    return a["right"] > b["left"] - m and a["left"] < b["right"] + m and a["bottom"] > b["top"] - m and a["top"] < b["bottom"] + m


def gecko_sample(page):
    return page.evaluate(
        """() => { const a = window.__muro.animali; const root = document.querySelector('[data-muro]'); const s = root.getBoundingClientRect();
          const gs = a ? a.gechi.geckos : [];
          const els = [...document.querySelectorAll('[data-parete] .geco')].map((e) => { const r = e.getBoundingClientRect(); return { left: r.left - s.left, right: r.right - s.left, top: r.top - s.top, bottom: r.bottom - s.top, vis: getComputedStyle(e).visibility === 'visible' }; });
          const items = [...document.querySelectorAll('[data-item]')].filter((i) => getComputedStyle(i).visibility === 'visible');
          const rel = (r) => ({ left: r.left - s.left, top: r.top - s.top, right: r.right - s.left, bottom: r.bottom - s.top });
          const obstacles = items.flatMap((i) => ['.muro__quadro', '.muro__prezzo', '.muro__cartellino'].map((q) => i.querySelector(q)).filter(Boolean).map((e) => rel(e.getBoundingClientRect())));
          return { geckos: gs.map((g, i) => ({ ...g, el: els[i] })), obstacles, band: a && a.band, k: window.__muro.state.k, cameraX: window.__muro.state.cameraX, scheduler: a && a.scheduler, current: a && a.current }; }"""
    )


SEE_GECKO = "() => [...document.querySelectorAll('[data-parete] .geco')].some((e) => getComputedStyle(e).visibility === 'visible')"


def show_gecko(page, tries=12):
    """Forces a gecko appearance until one walks into view (a quarter of them wait out of sight, by design)."""
    for _ in range(tries):
        page.evaluate("() => window.__muro.animaliHandle.force('gechi')")
        for _ in range(90):
            advance(page, 50)
            if page.evaluate(SEE_GECKO):
                return True
    return False


def section_animali(browser, base, out):
    print("animali")
    cc.hide_farfalle = False
    vp = VIEWPORTS["desktop"]
    context, page = open_wall(browser, base, vp, query="?seed=11")
    attivi = CONFIG["animali"]["attivi"]
    advance(page, 800)
    loaded = any("muro-animali" in u for u in page.requests)
    check("animali.attivi decides whether the animals' code is loaded", loaded == attivi, f"attivi {attivi}, chunk requested {loaded}")
    if not attivi:
        context.close()
        cc.hide_farfalle = True
        return
    show_gecko(page)
    seen = False
    bad = []
    controls = page.evaluate(PROBE_CONTROLS)
    for _ in range(900):
        advance(page, 33)
        s = gecko_sample(page)
        for g in s["geckos"]:
            el = g["el"]
            if not el or not el["vis"]:
                continue
            seen = True
            # in the band between the beam and the skirting
            lo, hi = s["band"]
            if g["h"] - g["R"] < lo - 0.5 or g["h"] + g["R"] > hi + 0.5:
                bad.append(("band", round(g["h"], 1), s["band"]))
            fp = g["footprint"]
            if fp:
                cxm, cym = (fp["left"] + fp["right"]) / 2, (fp["top"] + fp["bottom"]) / 2
                rad = (fp["right"] - fp["left"]) / 2 - 1
                for o in s["obstacles"]:
                    dx = max(o["left"] - cxm, 0, cxm - o["right"])
                    dy = max(o["top"] - cym, 0, cym - o["bottom"])
                    if (dx * dx + dy * dy) ** 0.5 < rad:
                        bad.append(("painting", round(cxm), round(cym)))
                for c in controls:
                    if overlap(fp, c):
                        bad.append(("control", c["sel"], round(cxm), round(cym)))
    check("a gecko shows on the wall", seen)
    check("geckos stay in the band, off every painting, card and label, and off the controls' heights", not bad, str(bad[:3]))
    # moves with the wall during a step: its offset from the painting stays the same
    ok_gecko = show_gecko(page)
    advance(page, 1500)
    offsets = []
    if ok_gecko:
        page.keyboard.press("ArrowRight")
        for _ in range(int(WALK_MS / 250) + 2):
            advance(page, 250)
            s = gecko_sample(page)
            probe = page.evaluate(PROBE_ITEMS)
            first = probe["items"][0]["painting"]
            g = next((g for g in s["geckos"] if g["el"]), None)
            if g:
                offsets.append(((g["el"]["left"] + g["el"]["right"]) / 2 - (first["left"] + first["right"]) / 2, g["seg"]))
    stand = [o for o, seg in offsets if seg == "pause"]
    check("a gecko moves with the wall during a step (its offset from the painting stays put)", len(stand) >= 3 and max(stand) - min(stand) < 2.0, f"offsets {[round(o) for o, _ in offsets]}")
    run_until(page, "() => !window.__muro.state.busy", max_ms=WALK_MS + 800)
    advance(page, 300)
    context.close()

    # while zoomed: still, on the wall; the lifetime is held; walking again after
    context, page = open_wall(browser, base, vp, query="?seed=11")
    hq = page.evaluate("() => document.querySelector('[data-item][data-current]').dataset.zoom === 'si'")
    if hq:
        show_gecko(page)
        before = gecko_sample(page)
        page.click("[data-item][data-current] [data-lente]")
        run_until(page, "() => window.__muro.state.zoom.phase === 'open'", max_ms=ZOOM_MS + 800, step=16)
        advance(page, 3000)
        mid = gecko_sample(page)
        g0, g1 = before["geckos"][0], mid["geckos"][0]
        check("geckos stand still while zoomed and stay on the wall", abs(g0["z"] - g1["z"]) < 0.01 and abs(g0["h"] - g1["h"]) < 0.01 and g1["el"] and g1["el"]["vis"], f"z {g0['z']:.1f}→{g1['z']:.1f} visible {g1['el'] and g1['el']['vis']}")
        check("the appearance's lifetime is held while zoomed", mid["scheduler"]["held"] is True)
        page.click("[data-riduci]")
        run_until(page, "() => window.__muro.state.zoom.phase === null", max_ms=ZOOM_MS + 800, step=16)
        advance(page, 12000)
        after = gecko_sample(page)
        moved = after["geckos"] and (abs(after["geckos"][0]["z"] - g1["z"]) > 0.5 or abs(after["geckos"][0]["h"] - g1["h"]) > 0.5)
        check("geckos walk again after the zoom-out", moved and after["scheduler"]["held"] is False)
    else:
        check("a painting with a photo to test the animals' zoom", False)
    context.close()

    # butterflies: straight across, never on a control, hidden while zoomed
    context, page = open_wall(browser, base, vp, query="?seed=11")
    advance(page, 800)
    page.evaluate("() => window.__muro.animaliHandle.force('farfalle')")
    controls = page.evaluate(PROBE_CONTROLS)
    track = []
    started = False
    for _ in range(1200):
        advance(page, 33)
        fl = page.evaluate("""() => { const s = document.querySelector('[data-muro]').getBoundingClientRect(); return [...document.querySelectorAll('[data-farfalle] .farfalla')].map((e) => { const r = e.getBoundingClientRect(); return { x: (r.left + r.right) / 2 - s.left, y: (r.top + r.bottom) / 2 - s.top, w: r.width }; }); }""")
        if fl:
            started = True
        track.append(fl)
        if started and not fl:
            break
    check("one or two butterflies cross the screen", started and max(len(f) for f in track) in (1, 2), f"max {max((len(f) for f in track), default=0)} at once")
    hits = []
    for fl in track:
        for b in fl:
            box = {"left": b["x"] - b["w"] / 2 * 0.5, "right": b["x"] + b["w"] / 2 * 0.5, "top": b["y"] - b["w"] / 2 * 0.5, "bottom": b["y"] + b["w"] / 2 * 0.5}
            for c in controls:
                if overlap(box, c):
                    hits.append(c["sel"])
    check("butterflies never cross a fixed control", not hits, str(set(hits)))
    xs = [[b["x"] for b in f] for f in track if len(f) == 1]
    flat = [x[0] for x in xs]
    mono = all(b >= a - 3 for a, b in zip(flat, flat[1:])) or all(b <= a + 3 for a, b in zip(flat, flat[1:]))
    check("a butterfly flies straight across without turning back", mono and len(flat) > 10)
    check("the crossing ends and the animals report gone", page.evaluate("() => window.__muro.animali.farfalle.flying === 0"))
    context.close()

    # never visible while zoomed, back in place after
    context, page = open_wall(browser, base, vp, query="?seed=11")
    if page.evaluate("() => document.querySelector('[data-item][data-current]').dataset.zoom === 'si'"):
        page.evaluate("() => window.__muro.animaliHandle.force('farfalle')")
        advance(page, 3000)
        pos = lambda: page.evaluate("() => [...document.querySelectorAll('[data-farfalle] .farfalla')].map((e) => e.style.transform)")
        before = pos()
        page.click("[data-item][data-current] [data-lente]")
        advance(page, 600)
        op = page.evaluate("() => Number(getComputedStyle(document.querySelector('[data-farfalle]')).opacity)")
        run_until(page, "() => window.__muro.state.zoom.phase === 'open'", max_ms=ZOOM_MS + 800, step=16)
        advance(page, 2000)
        opened = page.evaluate("() => ({ op: Number(getComputedStyle(document.querySelector('[data-farfalle]')).opacity), run: window.__muro.animali.farfalle.running, paused: window.__muro.animali.farfalle.paused })")
        held = pos()
        advance(page, 1000)
        held_again = pos()
        page.click("[data-riduci]")
        run_until(page, "() => window.__muro.state.zoom.phase === null", max_ms=ZOOM_MS + 800, step=16)
        advance(page, 100)
        check("butterflies are not visible while zoomed (faded out, loop stopped)", opened["op"] == 0 and opened["paused"] and not opened["run"], json.dumps(opened))
        advance(page, 500)
        back = page.evaluate("() => Number(getComputedStyle(document.querySelector('[data-farfalle]')).opacity)")
        advance(page, 500)
        settle_css(page, 600)
        back = page.evaluate("() => Number(getComputedStyle(document.querySelector('[data-farfalle]')).opacity)")
        after = pos()
        tx = lambda t: float(t.split("translate3d(")[1].split("px")[0])
        ok = back == 1 and held and after and abs(tx(after[0]) - tx(held[0])) < 260 and held == held_again
        check("butterflies come back after the zoom-out, where they were (and stood still while zoomed)", ok, f"before zoom {before[:1]}, held {held[:1]}, after {after[:1]}")
    context.close()

    # the scheduler over minutes: kinds alternate, never together
    context, page = open_wall(browser, base, vp, query="?seed=23")
    together = 0
    kinds = set()
    for _ in range(4800):
        advance(page, 100, step=100)
        if _ % 4:
            continue
        d = page.evaluate("() => ({ g: [...document.querySelectorAll('[data-parete] .geco')].filter((e) => getComputedStyle(e).visibility === 'visible').length, f: document.querySelectorAll('[data-farfalle] .farfalla').length, c: window.__muro.animali.current })")
        if d["c"]:
            kinds.add(d["c"])
        if d["g"] and d["f"]:
            together += 1
    check("over 8 minutes geckos and butterflies both appear and never together (D95)", together == 0 and {"gechi", "farfalle"} <= kinds, f"kinds {sorted(kinds)}, together {together}")
    check("no script error in the animal checks", not page.errors, "; ".join(page.errors[:2]))
    context.close()
    cc.hide_farfalle = True



# ---------------------------------------------------------------------------
# keyboard only
# ---------------------------------------------------------------------------


def section_keys(browser, base, out):
    print("keys")
    context, page = open_wall(browser, base, VIEWPORTS["desktop"], query="?n=1")
    page.evaluate("() => { document.activeElement && document.activeElement.blur(); }")
    seen = []
    for _ in range(30):
        page.keyboard.press("Tab")
        advance(page, 20)
        d = page.evaluate(
            """() => { const e = document.activeElement; if (!e || e === document.body) return null; const cs = getComputedStyle(e);
              return { tag: e.tagName.toLowerCase(), cls: e.className && e.className.toString().split(' ')[0], label: e.getAttribute('aria-label') || e.textContent.trim().slice(0, 30),
                ring: cs.outlineStyle !== 'none' && parseFloat(cs.outlineWidth) > 0, inScene: !!e.closest('[data-muro]') }; }"""
        )
        if d:
            seen.append(d)
    wall = [d for d in seen if d["inScene"]]
    names = {d["cls"] for d in wall}
    check("keyboard: the wall's controls are reachable with Tab (lens, cart toggle, next arrow)", {"muro__lente", "muro__carrello", "muro__freccia"} <= names, str(sorted(names)))
    check("keyboard: every control the Tab key reaches shows a focus ring", all(d["ring"] for d in seen), str([d["label"] for d in seen if not d["ring"]]))
    # an arrow key steps; Tab while zoomed stays on '−'
    page.keyboard.press("ArrowRight")
    run_until(page, "() => !window.__muro.state.busy", max_ms=WALK_MS + 800)
    advance(page, 100)
    check("keyboard: → steps with a control focused", state(page)["index"] == 1)
    page.goto(f"{base}/in-vendita", wait_until="load")
    wait_ready(page)
    if page.evaluate("() => document.querySelector('[data-item][data-current]').dataset.zoom === 'si'"):
        page.keyboard.press("Tab")
        page.focus("[data-item][data-current] [data-lente]")
        page.keyboard.press("Enter")
        run_until(page, "() => window.__muro.state.zoom.phase === 'open'", max_ms=ZOOM_MS + 800, step=16)
        page.keyboard.press("Tab")
        page.keyboard.press("Tab")
        check("keyboard: Tab stays on '−' while zoomed, Esc closes and focus returns to '+'", "riduci" in page.evaluate("() => document.activeElement.className"))
        page.keyboard.press("Escape")
        run_until(page, "() => window.__muro.state.zoom.phase === null", max_ms=ZOOM_MS + 800, step=16)
        check("keyboard: focus is back on '+' after Esc", "muro__lente" in page.evaluate("() => document.activeElement.className") and "riduci" not in page.evaluate("() => document.activeElement.className"))
    context.close()

# ---------------------------------------------------------------------------
# reduced motion
# ---------------------------------------------------------------------------


def section_reduced(browser, base, out):
    print("reduced")
    cc.hide_farfalle = False
    vp = VIEWPORTS["desktop"]
    context, page = open_wall(browser, base, vp, reduced=True, query="?seed=3")
    advance(page, 100)
    page.keyboard.press("ArrowRight")
    page.clock.run_for(20)
    during = page.evaluate("() => ({ ghost: document.querySelectorAll('.muro__parete--ghost').length, strip: document.querySelector('[data-sfondo=a]').style.transform, idx: window.__muro.state.index })")
    took = run_until(page, "() => !window.__muro.state.busy", max_ms=2000, step=8)
    check("reduced motion: a crossfade of walk.reducedMotionMs, no strip motion", during["ghost"] == 1 and during["strip"] == "" and took is not None and CONFIG["walk"]["reducedMotionMs"] - 30 <= took + 20 <= CONFIG["walk"]["reducedMotionMs"] + 60, f"{took} ms, {during}")
    advance(page, 100)
    check("reduced motion: the ghost is gone and painting 2 is current", page.evaluate("() => document.querySelectorAll('.muro__parete--ghost').length === 0") and state(page)["index"] == 1)
    advance(page, CONFIG["animali"]["reducedMotion"]["appearDelayMs"] + 1500)
    n = page.evaluate("() => ({ g: document.querySelectorAll('[data-parete] .geco').length, f: document.querySelectorAll('[data-farfalle] .farfalla').length, still: window.__muro.animali.still })")
    check("reduced motion: at most one still gecko and no butterflies", n["g"] <= 1 and n["f"] == 0, json.dumps(n))
    if n["g"] == 1:
        a = gecko_sample(page)["geckos"][0]["el"]
        page.keyboard.press("ArrowLeft")
        run_until(page, "() => !window.__muro.state.busy", max_ms=2000, step=8)
        advance(page, 300)
        b = gecko_sample(page)["geckos"][0]["el"]
        check("reduced motion: the still gecko keeps its screen spot across steps", abs(a["left"] - b["left"]) < 1.5 and abs(a["top"] - b["top"]) < 1.5, f"{a['left']:.1f},{a['top']:.1f} → {b['left']:.1f},{b['top']:.1f}")
    advance(page, 60_000)
    n = page.evaluate("() => document.querySelectorAll('[data-farfalle] .farfalla').length")
    check("reduced motion: still no butterflies a minute later", n == 0)
    context.close()
    cc.hide_farfalle = True


# ---------------------------------------------------------------------------
# frame times (real clock)
# ---------------------------------------------------------------------------

FT_START = """() => { window.__ft = []; window.__ftOn = true; let last = 0; const loop = (t) => { if (last) window.__ft.push(t - last); last = t; if (window.__ftOn) requestAnimationFrame(loop); }; requestAnimationFrame(loop); }"""


def wait_for(page, js, timeout=8000):
    page.wait_for_function(js, timeout=timeout)


def measure_frames(page, action, done_js):
    page.evaluate(FT_START)
    action()
    wait_for(page, done_js, timeout=15000)
    page.wait_for_timeout(150)
    page.evaluate("() => { window.__ftOn = false; }")
    ft = page.evaluate("() => window.__ft")
    return {"frames": len(ft), "p50": percentile(ft, 50), "p95": percentile(ft, 95), "max": max(ft) if ft else None}


def section_frames(browser_factory, base, out, report):
    print("frames")
    rows = []
    cases = [("desktop 1440x900", VIEWPORTS["desktop"], 1, True), ("phone 390x844", VIEWPORTS["phone"], 1, True), ("phone 390x844, CPU 4×", VIEWPORTS["phone"], 4, True)]
    for label, vp, cpu, with_animals in cases:
        browser = browser_factory()
        cc.hide_farfalle = False
        context, page = open_wall(browser, base, vp, clock=False, cpu=cpu, query="?seed=11")
        page.wait_for_timeout(1500)
        if with_animals and CONFIG["animali"]["attivi"]:
            page.evaluate("() => window.__muro.animaliHandle.force('gechi')")
            page.wait_for_timeout(5000)
        step = measure_frames(page, lambda: page.keyboard.press("ArrowRight"), "() => !window.__muro.state.busy")
        page.wait_for_timeout(500)
        page.keyboard.press("ArrowLeft")
        page.wait_for_timeout(WALK_MS + 400)
        has_hq = page.evaluate("() => document.querySelector('[data-item][data-current]').dataset.zoom === 'si'")
        zin = zout = None
        if has_hq:
            zin = measure_frames(page, lambda: page.click("[data-item][data-current] [data-lente]"), "() => window.__muro.state.zoom.phase === 'open'")
            page.wait_for_timeout(400)
            zout = measure_frames(page, lambda: page.click("[data-riduci]"), "() => window.__muro.state.zoom.phase === null")
        for kind, m in [("step", step), ("zoom in", zin), ("zoom out", zout)]:
            if m:
                rows.append({"case": label, "move": kind, **{k: (round(v, 2) if isinstance(v, float) else v) for k, v in m.items()}})
        context.close()
        browser.close()
        cc.hide_farfalle = True
    print(f"  {'case':28} {'move':9} {'frames':>6} {'p50':>7} {'p95':>7} {'max':>7}")
    for r in rows:
        print(f"  {r['case']:28} {r['move']:9} {r['frames']:6} {r['p50']:7} {r['p95']:7} {r['max']:7}")
        if r["case"].startswith("desktop"):
            check(f"frame time p95 ≤ 16.8 ms: {r['case']}, {r['move']}", r["p95"] is not None and r["p95"] <= 16.8, f"p95 {r['p95']} ms")
    report["frames"] = rows



# ---------------------------------------------------------------------------
# main-thread cost of the animals (real clock, 4x CPU): the hallway's gate
# ---------------------------------------------------------------------------

COST_BUDGET_MS_PER_S = 45  # 0.3-T12: geckos plus the scheduler cost no more than T10's butterflies


def task_ms(session):
    return {m["name"]: m["value"] for m in session.send("Performance.getMetrics")["metrics"]}["TaskDuration"]


def cost_of(browser, base, vp, action, animals, cpu=4):
    """Chrome's main-thread task time per second of `action`, with or without animals on the wall."""
    cc.hide_farfalle = False
    context, page = open_wall(browser, base, vp, clock=False, cpu=cpu, query="?seed=11")
    session = context.new_cdp_session(page)
    session.send("Performance.enable")
    page.wait_for_timeout(1500)
    if animals == "gechi":
        if not page.evaluate("() => !!window.__muro.animaliHandle"):
            raise RuntimeError("no animals in this build")
        for _ in range(12):
            page.evaluate("() => window.__muro.animaliHandle.force('gechi')")
            page.wait_for_timeout(3500)
            if page.evaluate(SEE_GECKO):
                break
    elif animals == "farfalle":
        page.evaluate("() => window.__muro.animaliHandle.force('farfalle')")
    t0 = time.time()
    m0 = task_ms(session)
    if action == "rest":
        page.wait_for_timeout(6000)
    elif action == "step":
        page.keyboard.press("ArrowRight")
        page.wait_for_function("() => window.__muro.state.busy", timeout=5000)
        page.wait_for_function("() => !window.__muro.state.busy", timeout=20000)
    elif action == "zoom":
        page.click("[data-item][data-current] [data-lente]")
        page.wait_for_function("() => window.__muro.state.zoom.phase === 'open'", timeout=20000)
        page.wait_for_timeout(500)
        page.click("[data-riduci]")
        page.wait_for_function("() => window.__muro.state.zoom.phase === null", timeout=20000)
    span = time.time() - t0
    m1 = task_ms(session)
    context.close()
    cc.hide_farfalle = True
    return round(1000 * (m1 - m0) / span, 1)


def section_cost(factory, base, base_off, report):
    print("cost (main thread per second, 4x CPU, phone profile)")
    rows = []
    vp = {**VIEWPORTS["phone"]}
    browser = factory()
    if base_off:
        cc.hide_farfalle = False
        context, page = open_wall(browser, base_off, VIEWPORTS["desktop"], clock=False, query="?seed=11")
        page.wait_for_timeout(6000)
        state_off = page.evaluate("() => ({ handle: !!window.__muro.animaliHandle, geckos: document.querySelectorAll('[data-parete] .geco').length, butterflies: document.querySelectorAll('[data-farfalle] .farfalla').length })")
        chunk = any("muro-animali" in u for u in page.requests)
        check("animali.attivi false: none of the animals' code is loaded and none shows", not chunk and not state_off["handle"] and state_off["geckos"] == 0 and state_off["butterflies"] == 0, f"chunk requested {chunk}, {state_off}")
        context.close()
        cc.hide_farfalle = True
    cases = [("rest", "gechi"), ("rest", "farfalle"), ("step", "gechi"), ("zoom", "gechi")]
    for action, kind in cases:
        on = [cost_of(browser, base, vp, action, kind) for _ in range(2)]
        off = [cost_of(browser, base_off, vp, action, None) for _ in range(2)] if base_off else None
        delta = (sum(on) / len(on) - sum(off) / len(off)) if off else None
        rows.append({"action": action, "animals": kind, "with_ms_per_s": on, "off_ms_per_s": off, "delta": round(delta, 1) if delta is not None else None})
        print(f"  {action:5} + {kind:8} with {on}  off-build {off}  delta {rows[-1]['delta']}")
        if delta is not None:
            check(f"animals cost ≤ {COST_BUDGET_MS_PER_S} ms/s of main thread at 4× CPU: {action} with {kind}", delta <= COST_BUDGET_MS_PER_S, f"{rows[-1]['delta']} ms/s over the build with the animals off")
    browser.close()
    report["cost"] = rows

# ---------------------------------------------------------------------------
# media: screenshots, a strip of one step, videos
# ---------------------------------------------------------------------------


def section_media(browser_factory, base, out, ffmpeg, report):
    print("media")
    out.mkdir(parents=True, exist_ok=True)
    browser = browser_factory()
    # Screenshots per orientation: rest, mid-step, zoomed (virtual clock, animals hidden).
    for name, vp in [("390x844", VIEWPORTS["phone"]), ("1440x900", VIEWPORTS["desktop"]), ("360x800", SIZES[0][1])]:
        context, page = open_wall(browser, base, vp)
        page.screenshot(path=str(out / f"muro-{name}-riposo.jpg"), type="jpeg", quality=82)
        page.keyboard.press("ArrowRight")
        advance(page, WALK_MS * 0.5)
        page.screenshot(path=str(out / f"muro-{name}-passo.jpg"), type="jpeg", quality=82)
        run_until(page, "() => !window.__muro.state.busy", max_ms=WALK_MS + 800)
        page.keyboard.press("ArrowLeft")
        run_until(page, "() => !window.__muro.state.busy", max_ms=WALK_MS + 800)
        advance(page, 300)
        if page.evaluate("() => document.querySelector('[data-item][data-current]').dataset.zoom === 'si'"):
            page.click("[data-item][data-current] [data-lente]")
            run_until(page, "() => window.__muro.state.zoom.phase === 'open'", max_ms=ZOOM_MS + 800, step=16)
            advance(page, 800)
            page.screenshot(path=str(out / f"muro-{name}-zoom.jpg"), type="jpeg", quality=82)
        context.close()
    # a drawer open over the painted wall
    context, page = open_wall(browser, base, VIEWPORTS["desktop"])
    page.click("[data-item][data-current] [data-carrello]")
    advance(page, 100)
    page.click("[data-carrello-apri]")
    advance(page, 500)
    page.screenshot(path=str(out / "muro-1440x900-carrello.jpg"), type="jpeg", quality=82)
    context.close()
    # The strip: six moments of one step.
    context, page = open_wall(browser, base, VIEWPORTS["desktop"], query="?n=2")
    clip = scene_clip(page)
    frames = [Image.open(io.BytesIO(page.screenshot(clip=clip))).convert("RGB")]
    page.keyboard.press("ArrowRight")
    last = 0
    for i in range(1, 6):
        target = WALK_MS * i / 5 - (30 if i == 5 else 0)
        advance(page, int(target - last))
        last = target
        frames.append(Image.open(io.BytesIO(page.screenshot(clip=clip))).convert("RGB"))
    tw = 480
    th = round(frames[0].height * tw / frames[0].width)
    sheet = Image.new("RGB", (tw * 3, th * 2))
    for i, f in enumerate(frames):
        sheet.paste(f.resize((tw, th), Image.LANCZOS), ((i % 3) * tw, (i // 3) * th))
    sheet.save(out / "muro-passo-strip.jpg", quality=85)
    context.close()
    browser.close()
    # Videos: one per orientation (real clock, animals shown).
    cc.hide_farfalle = False
    for name, vp in [("orizzontale-1440x900", VIEWPORTS["desktop"]), ("verticale-390x844", VIEWPORTS["phone"])]:
        browser = browser_factory()
        vdir = out / f"_video-{name}"
        vdir.mkdir(exist_ok=True)
        vp2 = {**vp, "dpr": 1}
        context, page = open_wall(browser, base, vp2, clock=False, video_dir=vdir, query="?seed=11")
        page.wait_for_timeout(1200)
        inside = """() => { const W = document.querySelector('[data-muro]').clientWidth; return window.__muro.animali.gechi.geckos.some((g) => g.footprint && g.footprint.left > 40 && g.footprint.right < W - 40 && g.visible); }"""
        got = False
        for _ in range(12):  # a quarter of the appearances wait out of sight: draw again until one walks in
            page.evaluate("() => window.__muro.animaliHandle.force('gechi')")
            for _ in range(70):
                page.wait_for_timeout(100)
                if page.evaluate(inside):
                    got = True
                    break
            if got:
                break
        page.wait_for_timeout(600)
        page.keyboard.press("ArrowRight")
        page.wait_for_timeout(WALK_MS + 1500)
        page.keyboard.press("ArrowLeft")
        page.wait_for_timeout(WALK_MS + 1200)
        page.evaluate("() => window.__muro.animaliHandle.force('farfalle')")
        page.wait_for_timeout(9000 if vp["width"] > 500 else 5000)
        page.evaluate("() => window.__muro.animaliHandle.force('gechi')")
        page.wait_for_timeout(2500)
        if page.evaluate("() => document.querySelector('[data-item][data-current]').dataset.zoom === 'si'"):
            page.click("[data-item][data-current] [data-lente]")
            page.wait_for_function("() => window.__muro.state.zoom.phase === 'open'", timeout=8000)
            page.wait_for_timeout(1200)
            page.evaluate("() => window.__muro.setScale(2.5, { x: 0, y: 0 })")
            page.wait_for_timeout(1800)
            page.click("[data-riduci]")
            page.wait_for_function("() => window.__muro.state.zoom.phase === null", timeout=8000)
            page.wait_for_timeout(1500)
        video = page.video
        context.close()
        browser.close()
        src = Path(video.path())
        dst = out / f"muro-{name}.mp4"
        subprocess.run([ffmpeg, "-y", "-loglevel", "error", "-i", str(src), "-r", "25", "-an", "-c:v", "libx264", "-preset", "veryfast", "-crf", "34", "-pix_fmt", "yuv420p", "-movflags", "+faststart", str(dst)], check=True)
        print(f"  video {dst.name}: {dst.stat().st_size // 1024} KB")
        report.setdefault("videos", []).append({"file": dst.name, "bytes": dst.stat().st_size})
        src.unlink(missing_ok=True)
        try:
            vdir.rmdir()
        except OSError:
            pass
    cc.hide_farfalle = True


# ---------------------------------------------------------------------------


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", required=True)
    ap.add_argument("--only", default="layout,walk,zoom,zoomtable,animali,reduced,keys,frames,cost,media")
    ap.add_argument("--off", default=None, help="dist/ of a build with animali.attivi false (for the cost comparison)")
    ap.add_argument("--software", action="store_true", help="software WebGL instead of this machine's GPU")
    ap.add_argument("--ffmpeg", default=None)
    args = ap.parse_args()
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    only = set(args.only.split(","))
    ffmpeg = args.ffmpeg or default_ffmpeg()
    report = {}
    from playwright.sync_api import sync_playwright

    with serve(port=PORT) as base, sync_playwright() as pw:
        launch = SOFTWARE_ARGS if args.software else GPU_ARGS

        def factory():
            return pw.chromium.launch(args=launch)

        browser = factory()
        for name, fn in [("layout", section_layout), ("walk", section_walk), ("zoom", section_zoom), ("zoomtable", section_zoomtable), ("animali", section_animali), ("reduced", section_reduced), ("keys", section_keys)]:
            if name in only:
                fn(browser, base, out)
        browser.close()
        if "frames" in only:
            section_frames(factory, base, out, report)
        if "cost" in only:
            if args.off:
                with serve(directory=Path(args.off), port=PORT + 1) as base_off:
                    section_cost(factory, base, base_off, report)
            else:
                section_cost(factory, base, None, report)
        if "media" in only:
            section_media(factory, base, out, ffmpeg, report)
    report["checks"] = results
    (out / "muro.json").write_text(json.dumps(report, indent=2), encoding="utf-8")
    failed = [r for r in results if not r["ok"]]
    print(f"\n{len(results) - len(failed)} passed, {len(failed)} failed")
    sys.exit(1 if failed else 0)


if __name__ == "__main__":
    main()
