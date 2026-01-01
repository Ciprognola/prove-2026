""""Salta a…" and the jump rule, measured and recorded (0.3-T9, D47).

    npm run build
    python scripts/corridoio-capture/salta.py --out <dir> [--video] [--skip-checks] [--port 4399] [--ffmpeg <path>]

Virtual clock, one 20 ms frame per screenshot:
- the end frame of each jump (1, 2 and 6 positions, both ways) against a
  fresh load of the target painting (?n=m) with the same browser storage
  (≤ 1/255: mean difference ≤ 1 level);
- every frame of a long jump's fade fitted as `alpha · rest + (1 − alpha) ·
  gap`, with `rest` the resting view at k or at m (the scene's background
  colour is `gap`; controls masked out). A residual near 0 means the frame
  only fades a resting view: no wrong crop, no bare walls;
- per-frame change through the walks;
- checks: seen at rest only, the unlock after saltaA.unlockAfterSeen
  paintings (the 5th in 0.3-T9, D47; the 3rd since 0.3-T11, D56) (fade in,
  announcement once), reload, a returning visitor, unknown slugs ignored,
  storage blocked, the menu (dialog, label, entries, focus trap, Escape,
  "Chiudi", backdrop, focus back), locks, skip by click and Escape, reduced
  motion, ?n= and the plaque, the button against the other controls at
  360 px, phones and desktop.
Real clock, 4× CPU: frame times of a long jump and a 2-position walk, and
Chrome's screencast of a long jump (every painted frame fitted as above).
With --video: 25 fps videos (landscape and portrait, reduced motion) and
frame strips across the long jump's fade.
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
from PIL import Image
from playwright.sync_api import sync_playwright

from capture import write_strip
from corridor_common import START_TIME_MS, VIEWPORTS, finish_css_animations, serve, state
from realtime import default_ffmpeg

# The unlock count comes from the scene config (D47: 5; D56: 3). Since 0.5.6-T2
# (D172) `progressiveUnlock` is off: the menu is an open grid from the first
# painting, and the unlock checks only run when the flag is on again.
_SALTA_CONFIG = json.loads((Path(__file__).resolve().parents[2] / "src" / "data" / "corridoio-scena.json").read_text(encoding="utf-8"))["saltaA"]
UNLOCK = _SALTA_CONFIG["unlockAfterSeen"]
PROGRESSIVE = _SALTA_CONFIG["progressiveUnlock"]

STEP_MS = 20
LAUNCH_ARGS = ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"]
GPU_ARGS = ["--use-angle=d3d11", "--enable-gpu", "--ignore-gpu-blocklist"]
KEY = "casa-di-marina.quadri"
GAP = np.array((0xD9, 0xC3, 0xAD), dtype=np.float64)
ROOT = Path(__file__).resolve().parents[2]
# The hallway hangs the published paintings that are not for sale (D77).
SLUGS = sorted(
    d.name
    for d in (ROOT / "content" / "quadri").iterdir()
    if d.is_dir() and "in_vendita: true" not in (d / "index.md").read_text(encoding="utf-8")
)
SLUGS = [s.split("-", 1)[1] for s in SLUGS]
ALL = list(range(len(SLUGS)))


def entry(indices, extra=()):
    return json.dumps({"v": 1, "piace": [], "carrello": [], "visti": [SLUGS[i] for i in indices] + list(extra)})


# 0.3-T12: the animals draw their seed from crypto.getRandomValues (one
# Uint32); a capture can pin it so a visit's phases are known in advance.
SEED_JS = """(() => { const orig = crypto.getRandomValues.bind(crypto); let used = false;
  crypto.getRandomValues = (a) => { if (!used && a instanceof Uint32Array && a.length === 1) { used = true; a[0] = %d; return a; } return orig(a); }; })()"""


def open_page(browser, base, vp, query="", visti=None, extra=(), reduced=False, clock=True, block_storage=False, seed=None, touch=False):
    """Like corridor_common.open_corridor, with the browser storage seeded
    once (a reload keeps what the page itself saved). `seed` pins the
    animals' random seed (0.3-T12); `touch` makes it a touch phone."""
    ctx = browser.new_context(
        viewport={"width": vp["width"], "height": vp["height"]},
        device_scale_factor=vp["dpr"],
        reduced_motion="reduce" if reduced else "no-preference",
        has_touch=touch,
        is_mobile=touch,
    )
    if seed is not None:
        ctx.add_init_script(SEED_JS % seed)
    if block_storage:
        ctx.add_init_script("Object.defineProperty(window, 'localStorage', { get() { throw new Error('blocked'); } });")
    elif visti is not None:
        ctx.add_init_script(
            "try { if (!sessionStorage.getItem('seeded')) { localStorage.setItem(%s, %s); sessionStorage.setItem('seeded', '1'); } } catch (e) {}"
            % (json.dumps(KEY), json.dumps(entry(visti, extra)))
        )
    page = ctx.new_page()
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)
    page.errors = errors
    if clock:
        page.clock.install(time=START_TIME_MS)
        page.clock.pause_at(START_TIME_MS + 1)
    page.goto(f"{base}/i-miei-quadri{query}", wait_until="load")
    wait_ready(page, clock)
    return ctx, page


def wait_ready(page, clock=True):
    for _ in range(800):
        ok = page.evaluate("""() => { const c = window.__corridoio; if (!c) return false;
          const imgs = [...document.querySelectorAll('[data-quadro] img')].filter((i) => i.loading === 'eager');
          return c.state.revealProgress === 1 && imgs.every((i) => i.complete) && document.querySelector('[data-corridoio-bg]').complete; }""")
        if ok:
            finish_css_animations(page)
            if clock:
                page.clock.run_for(100)
            else:
                page.wait_for_timeout(300)
            return
        if clock:
            page.clock.run_for(16)
        time.sleep(0.02)
    raise RuntimeError("the corridor never became ready")


def shot_png(page):
    return page.screenshot()


def arr(png):
    return np.asarray(Image.open(io.BytesIO(png)).convert("RGB"), dtype=np.float64)


def run(page, ms, frames=None):
    for _ in range(int(ms // STEP_MS)):
        page.clock.run_for(STEP_MS)
        time.sleep(0.002)
        if frames is not None:
            frames.append(shot_png(page))


def rects(page):
    return page.evaluate("""() => {
      const r = (s) => { const e = document.querySelector(s); if (!e || e.hidden || e.closest('[hidden]')) return null;
        const b = e.getBoundingClientRect(); if (b.width === 0 && b.height === 0) return null;
        return [b.left, b.top, b.right, b.bottom]; };
      return { scene: r('[data-corridoio-scene]'), controls: r('[data-corridoio-controls]'), indietro: r('[data-corridoio-indietro]'),
               salta: r('[data-salta]'), plaque: r('[data-corridoio-targhetta]'), prev: r('[data-corridoio-prev]'),
               vedi: r('[data-corridoio-vedi]'), next: r('[data-corridoio-next]'), header: r('header'),
               viewport: [0, 0, innerWidth, innerHeight] };
    }""")


def scene_mask(page, shape, dpr):
    """Scene pixels not covered by the controls or "Indietro" (they do not fade)."""
    rc = rects(page)
    mask = np.zeros(shape[:2], dtype=bool)
    x0, y0, x1, y1 = (int(round(v * dpr)) for v in rc["scene"])
    mask[max(0, y0):y1, max(0, x0):x1] = True
    for k in ("controls", "indietro"):
        if rc[k]:
            a, b, c, d = rc[k]
            pad = 6
            mask[max(0, int((b - pad) * dpr)):int((d + pad) * dpr), max(0, int((a - pad) * dpr)):int((c + pad) * dpr)] = False
    return mask


def fit(frame, rest, mask):
    f, r = frame[mask], rest[mask]
    den = ((r - GAP) ** 2).sum()
    alpha = float(np.clip(((f - GAP) * (r - GAP)).sum() / den, 0, 1)) if den else 1.0
    res = np.abs(f - (alpha * r + (1 - alpha) * GAP))
    return alpha, float(res.mean()), float(np.percentile(res, 99.9))


def choose(page, m):
    """Opens "Salta a…" and picks painting index m (with the mouse)."""
    page.locator("[data-salta]").click()
    page.locator("[data-salta-voce]").nth(m).locator("[data-salta-scelta]").click()


def busy(page):
    s = state(page)
    return s["busy"] or s["jump"] is not None


def jump_run(page, m, frames):
    """Runs a jump to its end; returns (frames to the end, end index)."""
    for i in range(2000):
        page.clock.run_for(STEP_MS)
        time.sleep(0.002)
        frames.append(shot_png(page))
        if not busy(page):
            return len(frames) - 1
    raise RuntimeError("jump never ended")


def resting(browser, base, vp, m, visti, reduced=False, with_mask=False):
    ctx, page = open_page(browser, base, vp, f"?n={m + 1}", visti=visti, reduced=reduced)
    png = shot_png(page)
    mask = scene_mask(page, arr(png).shape, vp["dpr"]) if with_mask else None
    ctx.close()
    return (png, mask) if with_mask else png


def measure_jump(browser, base, vp, k, m, visti=ALL, reduced=False, keep_frames=False):
    ctx, page = open_page(browser, base, vp, f"?n={k + 1}", visti=visti, reduced=reduced)
    before = shot_png(page)
    mask = scene_mask(page, arr(before).shape, vp["dpr"])
    choose(page, m)
    frames = []
    states = []
    for _ in range(2000):
        page.clock.run_for(STEP_MS)
        time.sleep(0.002)
        frames.append(shot_png(page))
        states.append(state(page)["jump"])
        if not busy(page):
            break
    end = arr(frames[-1])
    st = state(page)
    url_n = page.evaluate("() => new URL(location.href).searchParams.get('n')")
    plaque = page.evaluate("() => document.querySelector('[data-corridoio-targhetta]').textContent")
    focus = page.evaluate("() => document.activeElement?.hasAttribute('data-salta')")
    # Mouse-driven: no focus ring; blur anyway so the comparison is the picture.
    page.evaluate("() => document.activeElement?.blur()")
    run(page, 100)
    end_blurred = arr(shot_png(page))
    ctx.close()
    png_m, mask_m = resting(browser, base, vp, m, visti, reduced, with_mask=True)
    rest_m = arr(png_m)
    rest_k = arr(before)
    # The controls of both views stay out (the plaque's width changes with the title).
    mask = mask & mask_m
    d_end = np.abs(end - rest_m)
    d_end_b = np.abs(end_blurred - rest_m)
    sm = mask
    out = {
        "from": k + 1, "to": m + 1, "kind": next((s["kind"] for s in states if s), None),
        "duration_ms": len(frames) * STEP_MS,
        "end_frame_vs_rest_m": {"mean": round(float(d_end.mean()), 4), "max": int(d_end.max()),
                                 "scene_mean": round(float(d_end[sm].mean()), 4)},
        "end_blurred_vs_rest_m": {"mean": round(float(d_end_b.mean()), 4), "max": int(d_end_b.max())},
        "index": st["index"], "url_n": url_n, "plaque": plaque, "focus_back_on_salta": focus,
    }
    # Per-frame change (scene).
    seq = [rest_k] + [arr(f) for f in frames]
    ch = [float(np.abs(seq[i + 1][sm] - seq[i][sm]).mean()) for i in range(len(seq) - 1)]
    out["per_frame_change"] = {"median": round(float(np.median(ch)), 3), "p95": round(float(np.percentile(ch, 95)), 3), "max": round(float(max(ch)), 3)}
    if out["kind"] == "fade":
        # Before the camera switch a frame must be k's resting view faded
        # towards the background colour, after it m's; nothing else.
        fits = []
        for f, s in zip(seq[1:], states):
            switched = bool(s["switched"]) if s else True
            a, r, p99 = fit(f, rest_m if switched else rest_k, sm)
            fits.append({"alpha": round(a, 3), "residual": round(r, 3), "p99_9": round(p99, 2), "switched": switched})
        out["fade_frames"] = len(fits)
        out["fade_max_residual"] = max(f["residual"] for f in fits)
        out["fade_max_p99_9"] = max(f["p99_9"] for f in fits)
        out["fade_alpha"] = [f["alpha"] for f in fits]
        out["fade_switch_frame"] = next((i for i, f in enumerate(fits) if f["switched"]), None)
    elif out["kind"] == "crossfade":
        # Reduced motion: every frame a mix of the two resting views, w·m + (1 − w)·k.
        worst = 0.0
        ws = []
        for f in seq[1:]:
            d = rest_m[sm] - rest_k[sm]
            den = (d ** 2).sum()
            w = float(np.clip(((f[sm] - rest_k[sm]) * d).sum() / den, 0, 1)) if den else 1.0
            worst = max(worst, float(np.abs(f[sm] - (w * rest_m[sm] + (1 - w) * rest_k[sm])).mean()))
            ws.append(round(w, 2))
        out["crossfade_max_residual"] = round(worst, 3)
        out["crossfade_weights"] = ws
    if keep_frames:
        out["_frames"] = [before] + frames
    return out


def collisions(browser, base):
    """The button against ← · "Vedi" · →, the plaque and "Indietro", on every painting."""
    vps = [
        {"name": "phone-360x640", "width": 360, "height": 640, "dpr": 2},
        VIEWPORTS["small"],
        VIEWPORTS["phone"],
        {"name": "desktop-1280x720", "width": 1280, "height": 720, "dpr": 1},
        VIEWPORTS["desktop"],
        {"name": "desktop-1920x1080", "width": 1920, "height": 1080, "dpr": 1},
    ]
    out = {}

    def overlap(a, b, gap=0):
        return a[0] < b[2] + gap and b[0] < a[2] + gap and a[1] < b[3] + gap and b[1] < a[3] + gap

    for vp in vps:
        smallest = None
        ok = True
        ctx, page = open_page(browser, base, vp, "", visti=ALL, clock=False)
        for n in range(1, len(SLUGS) + 1):
            page.goto(f"{base}/i-miei-quadri?n={n}", wait_until="load")
            wait_ready(page, clock=False)
            rc = rects(page)
            s = rc["salta"]
            others = {k: rc[k] for k in ("plaque", "prev", "vedi", "next", "indietro", "header") if rc[k]}
            hits = [k for k, r in others.items() if overlap(s, r)]
            inside = s[0] >= 0 and s[2] <= vp["width"] and s[1] >= (rc["scene"][1]) and s[3] <= rc["scene"][3]
            gap = round(rc["plaque"][1] - s[3], 1)
            if hits or not inside:
                ok = False
            if smallest is None or gap < smallest["gap_px"]:
                smallest = {"n": n, "gap_px": gap}
            if n == 1:
                out_rects = {k: [round(v) for v in r] for k, r in rc.items() if r}
        ctx.close()
        out[vp["name"]] = {"no_overlap_and_inside_scene_on_all_paintings": ok, "smallest_gap_salta_to_plaque": smallest, "rects_n1": out_rects}
    return out


def open_grid(browser, base):
    """The menu with the progressive unlock off (D172, D173, D189, D190): an
    open grid from the first painting, no locked entry and no unlock message,
    "Sei qui" on the current one, the filter disclosure and the focus order."""
    out = {}
    vp = VIEWPORTS["small"]
    ctx, page = open_page(browser, base, vp, "?n=3", visti=[])
    out["button_visible_with_nothing_seen"] = page.evaluate("() => !document.querySelector('[data-salta]').hidden")
    out["unlock_message"] = page.evaluate("() => document.querySelector('[data-salta-annuncio]').textContent")
    page.locator("[data-salta]").click()
    run(page, 40)
    out["grid"] = page.evaluate("""() => { const d = document.querySelector('[data-salta-menu]');
      const lis = [...d.querySelectorAll('[data-salta-voce]')];
      const lab = document.getElementById(d.getAttribute('aria-labelledby'));
      return { open: d.open, modal: d.matches(':modal'), entries: lis.length,
        positions: lis.map((l) => Number(l.dataset.posizione)),
        states: [...new Set(lis.map((l) => l.dataset.state))].sort(),
        locked_icons_visible: [...d.querySelectorAll('[data-salta-chiusa]')].filter((e) => !e.hidden).length,
        disabled: lis.filter((l) => l.querySelector('[data-salta-scelta]').disabled).map((l) => Number(l.dataset.posizione)),
        qui_visible: lis.filter((l) => !l.querySelector('[data-salta-qui]').hidden).map((l) => ({ n: Number(l.dataset.posizione), text: l.querySelector('[data-salta-qui]').textContent.trim() })),
        current_label: lis.find((l) => l.dataset.state === 'current')?.querySelector('[data-salta-scelta]').getAttribute('aria-label'),
        intro: d.querySelector('.salta-menu__spiegazione').textContent.trim(),
        focus_on_title: document.activeElement === lab }; }""")
    disc = "[data-filtri-apri]"
    out["disclosure_closed"] = page.evaluate("""(sel) => { const b = document.querySelector(sel);
      return { text: b.textContent.trim(), expanded: b.getAttribute('aria-expanded'),
               section_hidden: document.querySelector('[data-filtri-sezione]').hidden,
               chevron: getComputedStyle(b, '::after').transform, chevron_aria: b.querySelector('[aria-hidden]') === null }; }""", disc)
    # Focus order: the title, then the disclosure, then the tiles; Shift+Tab from the title wraps to "Chiudi".
    names = []
    for _ in range(4):
        page.keyboard.press("Tab")
        names.append(page.evaluate("() => document.activeElement.getAttribute('aria-label') || document.activeElement.textContent.trim()"))
    out["tab_order_first_4"] = names
    page.locator("[data-salta-titolo]").focus()
    page.keyboard.press("Shift+Tab")
    out["shift_tab_from_title"] = page.evaluate("() => document.activeElement.textContent.trim()")
    # The last tile can be reached with the keyboard (scrolling the list) and is on screen.
    last = page.locator("[data-salta-voce]").last.locator("[data-salta-scelta]")
    last.focus()
    run(page, 40)
    out["last_tile_reachable"] = page.evaluate("""() => { const el = document.activeElement; const list = document.querySelector('[data-salta-lista]');
      const r = el.getBoundingClientRect(); const l = list.getBoundingClientRect();
      return { is_last: el.closest('[data-salta-voce]') === [...document.querySelectorAll('[data-salta-voce]')].pop(), inside_list: r.top >= l.top - 1 && r.bottom <= l.bottom + 1 }; }""")
    # Open the filters: the chevron turns, the grid narrows, the button names the choice.
    page.locator(disc).click()
    page.wait_for_timeout(300)
    out["disclosure_open"] = page.evaluate("""(sel) => { const b = document.querySelector(sel);
      return { expanded: b.getAttribute('aria-expanded'), section_hidden: document.querySelector('[data-filtri-sezione]').hidden,
               chevron: getComputedStyle(b, '::after').transform }; }""", disc)
    chip = page.locator("[data-filtri-id]").first
    chip.check()
    page.wait_for_timeout(200)
    out["after_one_chip"] = page.evaluate("""(sel) => { const lis = [...document.querySelectorAll('[data-salta-voce]')];
      return { tiles_shown: lis.filter((l) => !l.hidden && l.getClientRects().length > 0).length, button: document.querySelector(sel).textContent.trim() }; }""", disc)
    # Every technique ticked and applied ("Mostra"): the button names the choice, ellipsised, and the chevron stays inside it.
    for box in page.locator("[data-filtri-gruppo='tecnica']").all():
        box.check()
    page.locator("[data-filtri-mostra]").click()
    run(page, 1500)  # the page may walk to the first painting that matches
    if not page.evaluate("() => document.querySelector('[data-salta-menu]').open"):
        page.locator("[data-salta]").click()
        page.wait_for_timeout(300)
    out["applied_label"] = page.evaluate("""(sel) => { const b = document.querySelector(sel); const r = b.getBoundingClientRect();
      const p = document.querySelector('.salta-menu__panel').getBoundingClientRect();
      return { text: b.textContent.trim(), ellipsised: b.scrollWidth > b.clientWidth, inside_panel: r.left >= p.left - 1 && r.right <= p.right + 1,
               chevron_right_gap: parseFloat(getComputedStyle(b, '::after').right), chevron_width: parseFloat(getComputedStyle(b, '::after').width), button_width: r.width }; }""", disc)
    # Open and close the section once more: the chevron comes back to pointing down.
    page.locator(disc).click()
    page.wait_for_timeout(300)
    page.locator(disc).click()
    page.wait_for_timeout(300)
    out["disclosure_closed_again"] = page.evaluate("""(sel) => ({ expanded: document.querySelector(sel).getAttribute('aria-expanded'),
      chevron: getComputedStyle(document.querySelector(sel), '::after').transform })""", disc)
    # A view transition cut short by the next action under the paused virtual clock logs "Transition was skipped"; not a page error.
    out["errors"] = [e for e in page.errors if "Transition was skipped" not in e]
    ctx.close()
    return out


def checks(browser, base):
    out = {}
    vp = VIEWPORTS["desktop"]

    # Seen at rest only; the unlock after the UNLOCK-th; fade-in; announcement once.
    ctx, page = open_page(browser, base, vp, "", visti=[])
    seen = [state(page)["salta"]["visti"]]
    page.keyboard.press("ArrowRight")
    run(page, 1500)
    mid = state(page)["salta"]["visti"]
    run(page, 1600)
    seen.append(state(page)["salta"]["visti"])
    for _ in range(UNLOCK - 2):
        hidden_before = page.evaluate("() => document.querySelector('[data-salta]').hidden")
        page.keyboard.press("ArrowRight")
        run(page, 3100)
    opac = []
    for _ in range(25):
        opac.append(page.evaluate("() => getComputedStyle(document.querySelector('[data-salta]')).opacity"))
        run(page, 20)
    annuncio = page.evaluate("() => document.querySelector('[data-salta-annuncio]').textContent")
    out["unlock"] = {
        "seen_on_arrival": seen[0], "seen_mid_walk": mid, "seen_after_walk": seen[1],
        "unlock_after_seen": UNLOCK, "hidden_before_unlock": hidden_before, "after_unlock": state(page)["salta"],
        "button_opacity_first_500ms": [round(float(x), 2) for x in opac[::3]],
        "announcement": annuncio,
        "live_region": page.evaluate("() => document.querySelector('[data-salta-annuncio]').getAttribute('aria-live')"),
        "stored": json.loads(page.evaluate(f"() => localStorage.getItem('{KEY}')")),
    }
    # Hidden during a walk and during "Vedi".
    page.keyboard.press("ArrowLeft")
    run(page, 200)
    during_walk = page.evaluate("() => getComputedStyle(document.querySelector('[data-salta]')).visibility")
    run(page, 3000)
    page.locator("[data-corridoio-vedi]").click()
    run(page, 400)
    during_vedi = page.evaluate("() => getComputedStyle(document.querySelector('[data-salta]')).visibility")
    page.keyboard.press("Escape")  # skip the zoom in
    run(page, 600)
    page.keyboard.press("Escape")  # close
    run(page, 300)
    page.keyboard.press("Escape")  # skip the zoom out
    run(page, 400)
    after_vedi = page.evaluate("() => getComputedStyle(document.querySelector('[data-salta]')).visibility")
    out["hidden_during_animations"] = {"walk": during_walk, "vedi": during_vedi, "after_vedi": after_vedi}
    # Reload: the menu is there at once, no announcement.
    page.reload(wait_until="load")
    wait_ready(page)
    out["reload"] = {"unlocked": state(page)["salta"]["unlocked"],
                     "visible": page.evaluate("() => !document.querySelector('[data-salta]').hidden"),
                     "opacity": page.evaluate("() => getComputedStyle(document.querySelector('[data-salta]')).opacity"),
                     "announcement": page.evaluate("() => document.querySelector('[data-salta-annuncio]').textContent")}
    ctx.close()

    # Passing a painting in a jump does not count it as seen.
    ctx, page = open_page(browser, base, vp, "?n=6", visti=[0, 1, 2, 3])
    before = state(page)["salta"]
    choose(page, 3)
    jump_run(page, 3, [])
    out["passing_does_not_count"] = {"before": before, "after_jump_6_to_4": state(page)["salta"]["visti"]}
    ctx.close()

    # A returning visitor with UNLOCK − 1 seen, arriving on another; unknown slugs ignored.
    ctx, page = open_page(browser, base, vp, f"?n={UNLOCK}", visti=list(range(UNLOCK - 1)))
    out["returning_visitor_one_short_plus_arrival"] = {"salta": state(page)["salta"],
                                               "announcement": page.evaluate("() => document.querySelector('[data-salta-annuncio]').textContent")}
    ctx.close()
    ctx, page = open_page(browser, base, vp, "?n=1", visti=list(range(1, UNLOCK - 1)), extra=["quadro-tolto-1", "quadro-tolto-2", "quadro-tolto-3"])
    out["unknown_slugs_ignored"] = {"salta": state(page)["salta"], "visible": page.evaluate("() => !document.querySelector('[data-salta]').hidden"),
                                    "stored_kept": json.loads(page.evaluate(f"() => localStorage.getItem('{KEY}')"))["visti"]}
    ctx.close()

    # Storage blocked: seen works for the visit only.
    ctx, page = open_page(browser, base, vp, "", block_storage=True)
    for _ in range(4):
        page.keyboard.press("ArrowRight")
        run(page, 3100)
    unlocked = state(page)["salta"]["unlocked"]
    page.reload(wait_until="load")
    wait_ready(page)
    out["storage_blocked"] = {"unlocked_in_visit": unlocked, "after_reload": state(page)["salta"], "errors": page.errors}
    ctx.close()

    # The menu: dialog, label, entries, focus.
    ctx, page = open_page(browser, base, vp, "?n=4", visti=[0, 1, 2, 3, 5])
    page.locator("[data-salta]").focus()
    page.keyboard.press("Enter")
    run(page, 40)
    menu = page.evaluate("""() => { const d = document.querySelector('[data-salta-menu]');
      const lab = document.getElementById(d.getAttribute('aria-labelledby'));
      return { open: d.open, modal: d.matches(':modal'), label: lab?.textContent,
               focus: document.activeElement === lab, haspopup: document.querySelector('[data-salta]').getAttribute('aria-haspopup'),
               states: [...d.querySelectorAll('[data-salta-voce]')].map((l) => l.dataset.state),
               buttons: [...d.querySelectorAll('[data-salta-voce] button')].filter((b) => !b.hidden).map((b) => b.getAttribute('aria-label')) }; }""")
    menu["aria_snapshot"] = page.locator("[data-salta-menu]").aria_snapshot()
    trapped = True
    names = []
    for _ in range(14):
        page.keyboard.press("Tab")
        names.append(page.evaluate("() => document.activeElement.getAttribute('aria-label') || document.activeElement.textContent.trim()"))
        if not page.evaluate("() => !!document.activeElement.closest('[data-salta-menu]')"):
            trapped = False
    for _ in range(8):
        page.keyboard.press("Shift+Tab")
        if not page.evaluate("() => !!document.activeElement.closest('[data-salta-menu]')"):
            trapped = False
    menu["tab_order"] = names[:8]
    menu["focus_trapped_over_22_tabs"] = trapped
    # A click on the current entry (and, with the unlock on, a locked one) does nothing.
    if PROGRESSIVE:
        page.locator("[data-salta-voce]").nth(4).click()
    page.locator("[data-salta-voce]").nth(3).click()
    run(page, 40)
    menu["locked_and_current_not_selectable"] = page.evaluate("() => document.querySelector('[data-salta-menu]').open") and not state(page)["busy"]
    page.keyboard.press("Escape")
    run(page, 40)
    menu["escape"] = page.evaluate("() => ({ open: document.querySelector('[data-salta-menu]').open, focus_on_salta: document.activeElement.hasAttribute('data-salta') })")
    page.locator("[data-salta]").click()
    page.locator("[data-salta-chiudi]").click()
    menu["chiudi"] = page.evaluate("() => ({ open: document.querySelector('[data-salta-menu]').open, focus_on_salta: document.activeElement.hasAttribute('data-salta') })")
    page.locator("[data-salta]").click()
    page.mouse.click(30, vp["height"] - 30)
    menu["backdrop_click_closes"] = not page.evaluate("() => document.querySelector('[data-salta-menu]').open")
    # Keyboard choice: focus comes back to "Salta a…" after the jump.
    page.locator("[data-salta]").focus()
    page.keyboard.press("Enter")
    page.locator("[data-salta-voce]").nth(5).locator("button").focus()
    page.keyboard.press("Enter")
    run(page, 200)
    menu["during_jump"] = page.evaluate("() => ({ salta: getComputedStyle(document.querySelector('[data-salta]')).visibility, focus: document.activeElement.className })")
    jump_run(page, 5, [])
    run(page, 40)
    menu["after_keyboard_jump"] = page.evaluate("() => ({ focus_on_salta: document.activeElement.hasAttribute('data-salta'), n: new URL(location.href).searchParams.get('n') })")
    out["menu"] = menu
    ctx.close()

    if not PROGRESSIVE:
        out["open_grid"] = open_grid(browser, base)

    # Locks: arrows, Vedi and "Salta a…" during a jump are ignored, not queued.
    ctx, page = open_page(browser, base, vp, "?n=1", visti=ALL)
    choose(page, 6)
    run(page, 100)
    for _ in range(3):
        page.keyboard.press("ArrowRight")
        page.keyboard.press("ArrowLeft")
    s1 = state(page)
    jump_run(page, 6, [])
    run(page, 400)
    s2 = state(page)
    out["locks"] = {"during": {"index": s1["index"], "busy": s1["busy"], "jump": s1["jump"]},
                    "after": {"index": s2["index"], "busy": s2["busy"], "zoom": s2["zoom"]}}
    ctx.close()

    # Skip: a click during the long fade, Escape during the 2-position walk.
    res = {}
    for name, k, m, how, at in (("click_long_fade", 0, 6, "click", 120), ("escape_two_walk", 4, 2, "escape", 1200),
                                ("click_one_walk", 3, 4, "click", 900)):
        ctx, page = open_page(browser, base, vp, f"?n={k + 1}", visti=ALL)
        choose(page, m)
        run(page, at)
        t_skip = state(page)["jump"]
        if how == "click":
            page.mouse.click(vp["width"] // 2, vp["height"] // 2)
        else:
            page.keyboard.press("Escape")
        frames = []
        jump_run(page, m, frames)
        end = arr(frames[-1])
        idx = state(page)["index"]
        ring = page.evaluate("() => document.activeElement.matches(':focus-visible') ? document.activeElement.className : null")
        page.evaluate("() => document.activeElement?.blur()")
        run(page, 100)
        end_b = arr(shot_png(page))
        ctx.close()
        rest = arr(resting(browser, base, vp, m, ALL))
        d = np.abs(end - rest)
        db = np.abs(end_b - rest)
        res[name] = {"at_ms": at, "jump_at_skip": t_skip, "frames_to_end_after_skip": len(frames), "index": idx,
                     "end_vs_rest_m": {"mean": round(float(d.mean()), 4), "max": int(d.max())},
                     "focus_ring_on": ring,
                     "end_blurred_vs_rest_m": {"mean": round(float(db.mean()), 4), "max": int(db.max())}}
    out["skip"] = res

    # Reduced motion: every jump a short fade; the button appears at once.
    rm = {}
    for k, m in ((4, 3), (4, 2), (0, 6)):
        r = measure_jump(browser, base, vp, k, m, reduced=True)
        r.pop("fade_alpha", None)
        rm[f"{k + 1}->{m + 1}"] = r
    ctx, page = open_page(browser, base, vp, "?n=5", visti=[0, 1, 2, 3], reduced=True)
    rm["unlock_button_opacity_at_once"] = page.evaluate("() => getComputedStyle(document.querySelector('[data-salta]')).opacity")
    ctx.close()
    out["reduced_motion"] = rm
    return out


def frame_times(browser, base, vp, k, m):
    ctx, page = open_page(browser, base, vp, f"?n={k + 1}", visti=ALL, clock=False)
    cdp = ctx.new_cdp_session(page)
    cdp.send("Emulation.setCPUThrottlingRate", {"rate": 4})
    page.locator("[data-salta]").click()
    page.evaluate("""() => { window.__frames = []; let last = null;
      const tick = (t) => { if (last !== null) window.__frames.push(t - last); last = t; requestAnimationFrame(tick); };
      requestAnimationFrame(tick); }""")
    page.locator("[data-salta-voce]").nth(m).locator("[data-salta-scelta]").click()
    page.wait_for_function("() => window.__corridoio.state.jump !== null", timeout=30_000)
    page.wait_for_function("() => window.__corridoio.state.jump === null && !window.__corridoio.state.busy", timeout=60_000)
    f = np.array(page.evaluate("() => window.__frames"))
    ctx.close()
    return {"frames": int(len(f)), "p50_ms": round(float(np.median(f)), 1), "p95_ms": round(float(np.percentile(f, 95)), 1), "worst_ms": round(float(f.max()), 1)}


def screencast_fade(browser, base, vp, k, m, cpu=4):
    """Every painted frame of a long jump in real time, fitted against the two resting views."""
    ctx, page = open_page(browser, base, vp, f"?n={k + 1}", visti=ALL, clock=False)
    rest_k = arr(shot_png(page))
    mask = scene_mask(page, rest_k.shape, vp["dpr"])
    cdp = ctx.new_cdp_session(page)
    cdp.send("Emulation.setCPUThrottlingRate", {"rate": cpu})
    frames = []

    def on_frame(p):
        frames.append((p["metadata"]["timestamp"], p["data"]))
        try:
            cdp.send("Page.screencastFrameAck", {"sessionId": p["sessionId"]})
        except Exception:  # noqa: BLE001
            pass

    page.locator("[data-salta]").click()
    cdp.on("Page.screencastFrame", on_frame)
    cdp.send("Page.startScreencast", {"format": "png", "everyNthFrame": 1, "maxWidth": vp["width"] * vp["dpr"], "maxHeight": vp["height"] * vp["dpr"]})
    page.wait_for_timeout(300)
    # The jump starts with the click; earlier frames still show the menu.
    page.locator("[data-salta-voce]").nth(m).locator("[data-salta-scelta]").click()
    t_click = page.evaluate("() => Date.now() / 1000")
    page.wait_for_function("() => window.__corridoio.state.jump !== null", timeout=30_000)
    page.wait_for_function("() => window.__corridoio.state.jump === null && !window.__corridoio.state.busy", timeout=60_000)
    page.wait_for_timeout(500)
    cdp.send("Page.stopScreencast")
    ctx.close()
    png_m, mask_m = resting(browser, base, vp, m, ALL, with_mask=True)
    rest_m = arr(png_m)
    mask = mask & mask_m
    scaled = {}

    def at(shape):
        """The resting views and mask at the screencast's frame size."""
        if shape not in scaled:
            size = (shape[1], shape[0])
            sc = lambda a: np.asarray(Image.fromarray(a.astype(np.uint8)).resize(size, Image.LANCZOS), dtype=np.float64)
            mk = np.asarray(Image.fromarray(mask.astype(np.uint8) * 255).resize(size, Image.NEAREST)) > 0
            scaled[shape] = (sc(rest_k), sc(rest_m), mk) if shape != rest_k.shape else (rest_k, rest_m, mask)
        return scaled[shape]

    worst = 0.0
    worst_p = 0.0
    counted = 0
    skipped_menu = 0
    for ts, d in frames:
        img = arr(base64.b64decode(d))
        rk, rm, mk = at(img.shape)
        if ts < t_click - 0.05:
            continue
        # A frame or two may still show the menu closing; they are not the jump.
        if img[mk].mean() < rk[mk].mean() - 25:
            skipped_menu += 1
            continue
        a1, r1, p1 = fit(img, rk, mk)
        a2, r2, p2 = fit(img, rm, mk)
        counted += 1
        if min(r1, r2) > worst:
            worst = min(r1, r2)
            worst_p = p1 if r1 < r2 else p2
    size = f"{frames[0] and arr(base64.b64decode(frames[-1][1])).shape[1]} px wide" if frames else None
    return {"frames": counted, "menu_frames_left_out": skipped_menu, "frame_size": size,
            "max_residual": round(worst, 3), "p99_9_of_worst": round(worst_p, 2)}


def record_video(browser, base, vp, out, ffmpeg, reduced=False):
    frames = []

    def rec(page, ms):
        for _ in range(ms // 40):
            page.clock.run_for(40)
            time.sleep(0.002)
            frames.append(shot_png(page))

    def menu_pick(page, m, hold=600):
        page.locator("[data-salta]").click()
        rec(page, hold)
        page.locator("[data-salta-voce]").nth(m).locator("[data-salta-scelta]").click()

    if not reduced:
        # A: a first visit: the unlock (after the 3rd painting since D56), a 1- and a
        # 2-position jump, then a reload with the menu kept.
        ctx, page = open_page(browser, base, vp, "", visti=[])
        rec(page, 400)
        for _ in range(4):
            page.keyboard.press("ArrowRight")
            rec(page, 3200)
        rec(page, 1200)
        menu_pick(page, 3)              # 5 → 4: one position, walks
        rec(page, 3400)
        menu_pick(page, 1)              # 4 → 2: two positions, walks for longer
        rec(page, 4900)
        page.reload(wait_until="load")
        wait_ready(page)
        rec(page, 1200)                 # the menu is still there
        ctx.close()
        # B: a returning visitor who has seen all 8: a 6-position jump, then a skip.
        ctx, page = open_page(browser, base, vp, "?n=2", visti=ALL)
        rec(page, 600)
        menu_pick(page, 7)              # 2 → 8: fades
        rec(page, 1400)
        menu_pick(page, 1)              # 8 → 2, skipped by a click
        rec(page, 160)
        page.mouse.click(vp["width"] // 2, vp["height"] // 2)
        rec(page, 1200)
        menu_pick(page, 3)              # 2 → 4: two positions, skipped by a click
        rec(page, 1500)
        page.mouse.click(vp["width"] // 2, vp["height"] // 2)
        rec(page, 1000)
        ctx.close()
        name = f"salta-{vp['name']}"
    else:
        ctx, page = open_page(browser, base, vp, f"?n={UNLOCK}", visti=list(range(UNLOCK - 1)), reduced=True)
        rec(page, 1200)                 # the unlocking painting: the button appears at once
        menu_pick(page, 0)              # two positions back
        rec(page, 1000)
        menu_pick(page, 1)              # one forward
        rec(page, 1000)
        ctx.close()
        ctx, page = open_page(browser, base, vp, "?n=2", visti=ALL, reduced=True)
        rec(page, 400)
        menu_pick(page, 7)
        rec(page, 1200)
        ctx.close()
        name = f"salta-ridotto-{vp['name']}"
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


def fade_strip(browser, base, vp, out, k, m):
    r = measure_jump(browser, base, vp, k, m, keep_frames=True)
    frames = r.pop("_frames")
    alphas = r.get("fade_alpha", [])
    # Every second 20 ms frame (40 ms apart) from the click to 80 ms after the end.
    picks = list(range(0, len(frames), 2))[:40]
    labels = []
    for i in picks:
        a = f" α={alphas[i - 1]:.2f}" if 0 < i <= len(alphas) else ""
        labels.append(f"{i * STEP_MS} ms{a}")
    wide = vp["width"] > 800
    write_strip([frames[i] for i in picks], labels, out / f"strip-salta-fade-{vp['name']}.png", 240 if wide else 110, 6 if wide else 10)
    return r


def verdicts(results):
    """Pass/fail for what the run recorded: a list of (name, ok)."""
    v = []

    def add(name, ok):
        v.append((name, bool(ok)))

    for key, r in results.items():
        if isinstance(r, dict) and "end_frame_vs_rest_m" in r and "to" in r:
            add(f"jump {key}: ends on painting {r['to']}, same picture as a fresh load", r["index"] == r["to"] - 1 and r["end_frame_vs_rest_m"]["mean"] <= 1)
    c = results.get("checks")
    if c:
        u = c["unlock"]
        if PROGRESSIVE:
            add("unlock: button hidden before, shown after, announced", u["hidden_before_unlock"] and u["after_unlock"]["unlocked"] and u["announcement"])
        else:
            add("no unlock: button there from the start, no announcement", not u["hidden_before_unlock"] and u["after_unlock"]["unlocked"] and u["announcement"] == "")
        h = c["hidden_during_animations"]
        add("button hidden during a walk and during Vedi, back after", h["walk"] == "hidden" and h["vedi"] == "hidden" and h["after_vedi"] == "visible")
        add("reload: button visible, no announcement", c["reload"]["visible"] and c["reload"]["announcement"] == "")
        add("passing a painting in a jump does not count it as seen", c["passing_does_not_count"]["before"]["visti"] == c["passing_does_not_count"]["after_jump_6_to_4"])
        m = c["menu"]
        add("menu: modal dialog, labelled, title focused", m["open"] and m["modal"] and m["label"] == "Salta a un quadro" and m["focus"])
        add("menu: no locked entry" if not PROGRESSIVE else "menu: locked entries", ("locked" not in m["states"]) == (not PROGRESSIVE))
        add("menu: focus trapped over 22 tabs", m["focus_trapped_over_22_tabs"])
        add("menu: the current (and a locked) entry cannot be chosen", m["locked_and_current_not_selectable"])
        add("menu: Escape, Chiudi and the backdrop close it, focus back on the button",
            not m["escape"]["open"] and m["escape"]["focus_on_salta"] and not m["chiudi"]["open"] and m["chiudi"]["focus_on_salta"] and m["backdrop_click_closes"])
        add("menu: keyboard choice ends with focus on the button", m["after_keyboard_jump"]["focus_on_salta"])
        add("locks: arrows during a jump are ignored", not c["locks"]["after"]["busy"])
        add("skip: click and Escape land on the same view as a fresh load", all(r["end_vs_rest_m"]["mean"] <= 1 for r in c["skip"].values()))
        add("reduced motion: every jump a plain crossfade", all(r.get("crossfade_max_residual", 0) <= 3 for r in c["reduced_motion"].values() if isinstance(r, dict)))
        g = c.get("open_grid")
        if g:
            n = len(SLUGS)
            gr = g["grid"]
            add("open grid: button there with nothing seen, no unlock message", g["button_visible_with_nothing_seen"] and g["unlock_message"] == "")
            add("open grid: every painting is an entry, none locked", gr["entries"] == n and gr["positions"] == list(range(1, n + 1)) and gr["locked_icons_visible"] == 0 and "locked" not in gr["states"])
            add("open grid: only the current one is disabled, marked «Sei qui»", gr["disabled"] == [3] and gr["qui_visible"] == [{"n": 3, "text": "Sei qui"}] and gr["current_label"].endswith("sei qui"))
            add("open grid: modal, intro for the open grid, title focused", gr["open"] and gr["modal"] and gr["intro"] == "Scegli un quadro e ci vai subito." and gr["focus_on_title"])
            d0, d1, d2 = g["disclosure_closed"], g["disclosure_open"], g["disclosure_closed_again"]
            add("filters: «Filtra i quadri» closed by default, section hidden", d0["text"] == "Filtra i quadri" and d0["expanded"] == "false" and d0["section_hidden"])
            add("filters: D190 chevron turns with aria-expanded, decorative", d0["chevron"] != "none" and d1["chevron"] != d0["chevron"] and d2["chevron"] == d0["chevron"] and d1["expanded"] == "true" and not d1["section_hidden"])
            add("filters: first Tab reaches the disclosure; Shift+Tab from the title wraps to Chiudi", g["tab_order_first_4"][0] == "Filtra i quadri" and g["shift_tab_from_title"] == "Chiudi")
            add("open grid: the last tile is reachable by keyboard and inside the list", g["last_tile_reachable"]["is_last"] and g["last_tile_reachable"]["inside_list"])
            add("filters: one chip narrows the grid", g["after_one_chip"]["tiles_shown"] < n)
            al = g["applied_label"]
            add("filters: an applied filter names the choice, fits the panel, the chevron stays", al["text"].startswith("Filtri:") and al["inside_panel"] and al["chevron_right_gap"] > 0)
            add("open grid: no console errors", g["errors"] == [])
    for name, r in results.get("collisions", {}).items():
        add(f"button clear of the other controls at {name}", r["no_overlap_and_inside_scene_on_all_paintings"])
    return v


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--out", required=True)
    parser.add_argument("--video", action="store_true")
    parser.add_argument("--skip-checks", action="store_true")
    parser.add_argument("--only-checks", action="store_true", help="skip the frame-by-frame motion measures")
    parser.add_argument("--ffmpeg", default=default_ffmpeg())
    parser.add_argument("--port", type=int, default=4399)
    args = parser.parse_args()
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    results = {}
    with serve(port=args.port) as base, sync_playwright() as p:
        browser = p.chromium.launch(args=LAUNCH_ARGS)
        for key in ("desktop", "phone"):
            if args.only_checks:
                break
            vp = VIEWPORTS[key]
            for k, m in ((4, 3), (4, 5), (4, 2), (2, 4), (1, 7), (7, 1), (0, 6)):
                r = measure_jump(browser, base, vp, k, m)
                r.pop("fade_alpha", None)
                results[f"{vp['name']}-{k + 1}-{m + 1}"] = r
                print(vp["name"], k + 1, m + 1, json.dumps(r))
            results[f"{vp['name']}-fade-strip-2-8"] = {kk: v for kk, v in fade_strip(browser, base, vp, out, 1, 7).items() if kk != "fade_alpha"}
            results[f"{vp['name']}-screencast-2-8-cpu4"] = screencast_fade(browser, base, vp, 1, 7)
            print(vp["name"], "screencast", results[f"{vp['name']}-screencast-2-8-cpu4"])
            for label, launch in (("swiftshader", LAUNCH_ARGS), ("gpu", GPU_ARGS)):
                b = browser if label == "swiftshader" else p.chromium.launch(args=launch)
                results[f"{vp['name']}-frame-times-{label}"] = {
                    "fade_2_8": frame_times(b, base, vp, 1, 7),
                    "walk_5_3": frame_times(b, base, vp, 4, 2),
                }
                if b is not browser:
                    b.close()
                print(vp["name"], label, results[f"{vp['name']}-frame-times-{label}"])
        if not args.skip_checks:
            results["checks"] = checks(browser, base)
            print("checks", json.dumps(results["checks"], indent=1, ensure_ascii=False))
            results["collisions"] = collisions(browser, base)
            print("collisions", json.dumps({k: v["no_overlap_and_inside_scene_on_all_paintings"] for k, v in results["collisions"].items()}))
        if args.video:
            for key in ("desktop", "phone"):
                print("video", key, record_video(browser, base, VIEWPORTS[key], out, args.ffmpeg))
            print("video reduced", record_video(browser, base, VIEWPORTS["desktop"], out, args.ffmpeg, reduced=True))
        browser.close()
    (out / "salta.json").write_text(json.dumps(results, indent=1, ensure_ascii=False), encoding="utf-8")
    verdict = verdicts(results)
    for name, ok in verdict:
        print(("ok   " if ok else "FAIL ") + name)
    failed = [name for name, ok in verdict if not ok]
    print(f"salta.py: {len(verdict) - len(failed)}/{len(verdict)} checks passed ({'progressive unlock' if PROGRESSIVE else 'open grid'}, {len(SLUGS)} paintings)")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
