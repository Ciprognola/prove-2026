"""Shared helpers for the corridor capture and measurement scripts (0.3-T4).

Developer tools, not part of the site build. Same setup as
scripts/reveal-capture/ (Python 3 with `playwright` + Chromium, `numpy`,
`pillow`; `imageio-ffmpeg` for the videos). They serve a finished `dist/`
(run `npm run build` first) and drive /i-miei-quadri with Playwright's
virtual clock, so every run is deterministic: the clock only moves when the
script moves it.
"""

import importlib.util
import json
import os
import time
from pathlib import Path

from playwright.sync_api import Browser

# Reuse the static server of scripts/reveal-capture/common.py.
_spec = importlib.util.spec_from_file_location("reveal_common", Path(__file__).resolve().parents[1] / "reveal-capture" / "common.py")
_reveal = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(_reveal)
serve = _reveal.serve

START_TIME_MS = 1_800_000_000_000

# 0.3-T10: the butterflies fly on their own clock, so the frame-exact
# comparisons of the 0.3-T4…T9 scripts hide them (CSS only: their code still
# runs). Every context made after importing this module gets the style;
# CORRIDOIO_FARFALLE=show keeps them, and farfalle.py turns it off itself.
# 0.3-T12: the same switch hides the geckos on the wall (all the animals);
# animali.py turns it off itself.
# 0.3-T11: the same for the centre canvas, which fades on its own timeline
# (CORRIDOIO_CENTRO=show keeps it; centro.py turns it off itself).
HIDE_STYLE_SCRIPT = """((css) => {
  const add = () => {
    const s = document.createElement('style');
    s.textContent = css;
    (document.head || document.documentElement).appendChild(s);
  };
  // An init script can run before the document has its <html> element.
  if (document.documentElement) add();
  else new MutationObserver((_, observer) => {
    if (!document.documentElement) return;
    observer.disconnect();
    add();
  }).observe(document, { childList: true });
})(%s)"""
_new_context = Browser.new_context


def _new_context_hiding_farfalle(self, *args, **kwargs):
    context = _new_context(self, *args, **kwargs)
    hidden = [sel for sel, on in (("[data-farfalle]", hide_farfalle), (".geco", hide_farfalle), ("[data-centro]", hide_centro)) if on]
    if hidden:
        css = ", ".join(hidden) + " { visibility: hidden !important; }"
        context.add_init_script(HIDE_STYLE_SCRIPT % json.dumps(css))
    return context


hide_farfalle = os.environ.get("CORRIDOIO_FARFALLE") != "show"
hide_centro = os.environ.get("CORRIDOIO_CENTRO") != "show"
Browser.new_context = _new_context_hiding_farfalle

VIEWPORTS = {
    "desktop": {"name": "desktop-1440x900", "width": 1440, "height": 900, "dpr": 1},
    "phone": {"name": "phone-390x844", "width": 390, "height": 844, "dpr": 2},
    "small": {"name": "phone-360x800", "width": 360, "height": 800, "dpr": 2},
}


def open_corridor(browser, base_url, viewport, query="", reduced_motion=False, clock=True):
    """New context + page on /i-miei-quadri with the fake clock paused.
    Returns (context, page) once the scene is laid out and the background
    texture is uploaded."""
    context = browser.new_context(
        viewport={"width": viewport["width"], "height": viewport["height"]},
        device_scale_factor=viewport["dpr"],
        reduced_motion="reduce" if reduced_motion else "no-preference",
    )
    page = context.new_page()
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)
    page.errors = errors
    if clock:
        # Paused before the navigation: pausing later would fast-forward and
        # fire the page's timers (the reveal fallback) early.
        page.clock.install(time=START_TIME_MS)
        page.clock.pause_at(START_TIME_MS + 1)
    page.goto(f"{base_url}/i-miei-quadri{query}", wait_until="load")
    wait_ready(page, clock)
    return context, page


def wait_ready(page, clock=True, timeout_steps=600):
    for _ in range(timeout_steps):
        ready = page.evaluate(
            """() => {
              const c = window.__corridoio;
              if (!c) return false;
              const imgs = [...document.querySelectorAll('[data-quadro] img')]
                .filter((i) => i.loading === 'eager');
              // 0.3-T5: the scene is shown once the resting view is drawn.
              return c.state.revealProgress === 1 && imgs.every((i) => i.complete)
                && document.querySelector('[data-corridoio-bg]').complete;
            }"""
        )
        if ready:
            # The arrival brighten is a CSS animation, which the fake clock
            # does not drive: finish it so the resting frame is the real one.
            finish_css_animations(page)
            if clock:
                page.clock.run_for(100)
            return
        if clock:
            page.clock.run_for(16)
        time.sleep(0.02)
    raise RuntimeError("the corridor never became ready")


def finish_css_animations(page):
    page.evaluate("() => document.getAnimations().forEach((a) => a.finish())")


def set_css_animation_time(page, ms):
    """Drives CSS animations (the arrival brighten) to `ms` for captures."""
    page.evaluate("(ms) => document.getAnimations().forEach((a) => { a.pause(); a.currentTime = ms; })", ms)


def state(page):
    return page.evaluate("() => window.__corridoio.state")
