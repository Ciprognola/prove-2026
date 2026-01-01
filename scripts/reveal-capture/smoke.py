"""Smoke test of the /home reveal behaviours that must not change (0.2-T18):
Salta, tap-to-skip, returning visitors, prefers-reduced-motion, the Entra zoom
and the back-navigation reset (0.2-T14).

    npm run build
    python scripts/reveal-capture/smoke.py
"""

import re
import sys

from playwright.sync_api import sync_playwright

from common import serve

ENTRA_ACTIVE = "() => { const a = document.querySelector('[data-entra-link]'); return a.classList.contains('is-active') && !a.hasAttribute('aria-disabled'); }"
CANVAS_GONE = "() => getComputedStyle(document.querySelector('[data-reveal-canvas]')).display === 'none' || getComputedStyle(document.querySelector('[data-reveal-canvas]')).opacity === '0'"
SEEN = "() => localStorage.getItem('casa-marina:home-reveal-seen')"

results = []


def check(name, ok, detail=""):
    results.append((name, ok))
    print(("PASS " if ok else "FAIL ") + name + (f"  [{detail}]" if detail else ""))


def fresh_page(browser, base, **context_args):
    context = browser.new_context(viewport={"width": 1440, "height": 900}, **context_args)
    page = context.new_page()
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    return context, page, errors


def wait_canvas_playing(page):
    page.wait_for_function(
        "() => { const c = document.querySelector('[data-reveal-canvas]'); return c.width !== 300 && c.style.opacity === '1'; }",
        timeout=15000,
    )


with serve() as base, sync_playwright() as p:
    browser = p.chromium.launch()

    # Salta mid-reveal
    context, page, errors = fresh_page(browser, base)
    page.goto(f"{base}/home/")
    wait_canvas_playing(page)
    check("Entra is disabled while the reveal plays", not page.evaluate(ENTRA_ACTIVE))
    page.wait_for_timeout(600)
    page.click("[data-reveal-skip]")
    page.wait_for_timeout(500)
    check("Salta ends the reveal: canvas gone, Entra active, remembered", page.evaluate(CANVAS_GONE) and page.evaluate(ENTRA_ACTIVE) and page.evaluate(SEEN) == "1")
    check("no script errors (Salta)", not errors, "; ".join(errors))
    context.close()

    # tap on the scene
    context, page, errors = fresh_page(browser, base)
    page.goto(f"{base}/home/")
    wait_canvas_playing(page)
    page.wait_for_timeout(500)
    page.mouse.click(700, 450)
    page.wait_for_timeout(500)
    check("tapping the scene ends the reveal", page.evaluate(CANVAS_GONE) and page.evaluate(ENTRA_ACTIVE))
    # returning visitor in the same browser context
    page.goto(f"{base}/home/")
    page.wait_for_timeout(500)
    sized = page.evaluate("() => document.querySelector('[data-reveal-canvas]').width !== 300")
    check("returning visitor: no reveal, Entra active at once", (not sized) and page.evaluate(ENTRA_ACTIVE))
    # Entra zoom, then back (T14)
    page.click("[data-entra-link]")
    page.wait_for_url(re.compile(r"/ingresso/?$"), timeout=10000)
    check("Entra zoom navigates to /ingresso", page.url.rstrip("/").endswith("/ingresso"))
    page.go_back()
    page.wait_for_url(re.compile(r"/home/?$"), timeout=10000)
    page.wait_for_timeout(800)
    reset = page.evaluate(
        """() => { const i = document.querySelector('[data-reveal-final]'); const m = document.querySelector('[data-entra-mist]');
                   return { filter: getComputedStyle(i).filter, transform: getComputedStyle(i).transform, mist: getComputedStyle(m).opacity }; }"""
    )
    check("back navigation: picture reset (no filter, no transform, no mist)", reset["filter"] in ("none", "") and reset["transform"] in ("none", "matrix(1, 0, 0, 1, 0, 0)") and reset["mist"] in ("0", ""), str(reset))
    check("no script errors (tap, return, Entra, back)", not errors, "; ".join(errors))
    context.close()

    # reduced motion
    context, page, errors = fresh_page(browser, base, reduced_motion="reduce")
    page.goto(f"{base}/home/")
    page.wait_for_timeout(500)
    sized = page.evaluate("() => document.querySelector('[data-reveal-canvas]').width !== 300")
    check("prefers-reduced-motion: no reveal, Entra active at once", (not sized) and page.evaluate(ENTRA_ACTIVE))
    check("no script errors (reduced motion)", not errors, "; ".join(errors))
    context.close()

    # full natural run ends by itself
    context, page, errors = fresh_page(browser, base)
    page.goto(f"{base}/home/")
    wait_canvas_playing(page)
    page.wait_for_function(ENTRA_ACTIVE, timeout=10000)
    page.wait_for_timeout(500)
    check("a full run ends by itself: canvas gone, Entra active, remembered", page.evaluate(CANVAS_GONE) and page.evaluate(SEEN) == "1")
    check("no script errors (full run)", not errors, "; ".join(errors))
    context.close()
    # "Entra" must never look active before the reveal ends (0.2-T19): sample it on
    # every animation frame from the first one.
    SAMPLER = """
      window.__entra = [];
      (function sample() {
        const a = document.querySelector('[data-entra-link]');
        if (a) window.__entra.push(parseFloat(getComputedStyle(a).opacity));
        if (window.__entra.length < 60) requestAnimationFrame(sample);
      })();
      document.addEventListener('readystatechange', () => {
        const a = document.querySelector('[data-entra-link]');
        if (a) window.__entra.push(parseFloat(getComputedStyle(a).opacity));
      });
    """
    context, page, errors = fresh_page(browser, base)
    page.add_init_script(SAMPLER)
    page.goto(f"{base}/home/")
    page.wait_for_timeout(700)
    samples = page.evaluate("() => window.__entra")
    check("Entra stays invisible from the first frame while the reveal plays", len(samples) > 5 and max(samples) == 0, f"{len(samples)} samples, max opacity {max(samples) if samples else None}")
    context.close()

    # without JavaScript Entra is shown active and is a plain link
    context = browser.new_context(viewport={"width": 1440, "height": 900}, java_script_enabled=False)
    page = context.new_page()
    page.goto(f"{base}/home/")
    visible = page.is_visible("[data-entra-link]")
    check("no JavaScript: Entra is visible and links to /ingresso", visible and page.get_attribute("[data-entra-link]", "href") == "/ingresso")
    context.close()
    browser.close()

failed = [name for name, ok in results if not ok]
print(f"\n{len(results) - len(failed)}/{len(results)} checks passed")
sys.exit(1 if failed else 0)
