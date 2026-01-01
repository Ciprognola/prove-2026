"""Scale check for "I miei quadri", "Salta a…" and the white wall (0.5.6-T4, D79).

    npm run build                       # in the tree being measured
    python scripts/corridoio-capture/scala.py --label 140 [--dist <dist>] [--out <dir>] [--shots <dir>] [--runs 3]

Developer tool, not part of the site build (same setup as the other scripts
here). Real clock, Chrome with 4x CPU throttling and the DevTools "Slow 4G"
preset (latency 562.5 ms, 180 kB/s down, 84 kB/s up), 3 runs per case, the
median reported:

6. "I miei quadri": time from navigation start to the first painting visible
   (the scene shown and its eager pictures decoded) and the bytes transferred
   before it, at 360x740 and 1280x800. Bytes are the page's own responses as
   Chrome reports them (the local server does not compress text unless --gzip is given, D200).
7. "Salta a…" with every painting as a tile: time from the click to the dialog
   painted (two frames after showModal), the thumbnails loaded by opening it
   against the tiles in view plus one screen, the last tile reached by
   keyboard and by scrolling, and the time for the grid to narrow after one
   filter chip is ticked.
8. The white wall: time to the first painting visible and the bytes before it.

With --shots: three JPEGs (at most 150 kB each) of "Salta a…" open at 360x740
and 1280x800 and of the filter section open at 360x740.
"""

import argparse
import io
import json
import statistics
import sys
import time
from pathlib import Path

from PIL import Image
from playwright.sync_api import sync_playwright

from corridor_common import serve

ROOT = Path(__file__).resolve().parents[2]
LAUNCH_ARGS = ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"]
PHONE = {"name": "360x740", "width": 360, "height": 740}
DESKTOP = {"name": "1280x800", "width": 1280, "height": 800}
SLOW_4G = {"offline": False, "latency": 562.5, "downloadThroughput": 1.6 * 1000 * 1000 / 8 * 0.9, "uploadThroughput": 750 * 1000 / 8 * 0.9}
CPU_RATE = 4

# The page records, with its own clock, when the first painting is on screen.
READY_HALLWAY = """(() => {
  const check = () => {
    const c = window.__corridoio;
    const imgs = [...document.querySelectorAll('[data-quadro] img')].filter((i) => i.loading === 'eager');
    const bg = document.querySelector('[data-corridoio-bg]');
    if (c && c.state.revealProgress === 1 && imgs.length && imgs.every((i) => i.complete && i.naturalWidth > 0) && bg && bg.complete) {
      window.__tReady = performance.now();
      return;
    }
    requestAnimationFrame(check);
  };
  requestAnimationFrame(check);
})()"""
READY_WALL = """(() => {
  const check = () => {
    const first = [...document.querySelectorAll('.muro__quadro img')].find((i) => {
      const r = i.getBoundingClientRect();
      return r.width > 0 && r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth;
    });
    if (first && first.complete && first.naturalWidth > 0) {
      window.__tReady = performance.now();
      return;
    }
    requestAnimationFrame(check);
  };
  requestAnimationFrame(check);
})()"""


def new_page(browser, vp, ready_js, throttle=True):
    ctx = browser.new_context(viewport={"width": vp["width"], "height": vp["height"]}, device_scale_factor=1)
    ctx.add_init_script(ready_js)
    page = ctx.new_page()
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)
    page.errors = errors
    if throttle:
        cdp = ctx.new_cdp_session(page)
        cdp.send("Network.enable")
        cdp.send("Network.emulateNetworkConditions", SLOW_4G)
        cdp.send("Emulation.setCPUThrottlingRate", {"rate": CPU_RATE})
    return ctx, page


def first_painting(browser, base, vp, path, ready_js):
    """Time to the first painting visible and the bytes transferred before it."""
    ctx, page = new_page(browser, vp, ready_js)
    page.goto(f"{base}{path}", wait_until="commit")
    page.wait_for_function("() => window.__tReady !== undefined", timeout=240_000, polling=100)
    data = page.evaluate(
        """() => {
          const t = window.__tReady;
          const nav = performance.getEntriesByType('navigation')[0];
          const res = performance.getEntriesByType('resource').filter((r) => r.responseEnd <= t);
          const sum = (xs) => xs.reduce((a, r) => a + (r.transferSize || r.encodedBodySize || 0), 0);
          const byType = {};
          for (const r of res) byType[r.initiatorType] = (byType[r.initiatorType] || 0) + (r.transferSize || r.encodedBodySize || 0);
          return { ms: t, bytes: sum(res) + (nav.transferSize || nav.encodedBodySize || 0), requests: res.length + 1,
                   html_bytes: nav.transferSize || nav.encodedBodySize || 0, by_type: byType };
        }"""
    )
    data["errors"] = list(page.errors)
    ctx.close()
    return data


def med(values):
    return round(statistics.median(values), 1)


def summarise(runs):
    return {
        "ms": med([r["ms"] for r in runs]),
        "bytes": int(statistics.median([r["bytes"] for r in runs])),
        "requests": int(statistics.median([r["requests"] for r in runs])),
        "html_bytes": int(statistics.median([r["html_bytes"] for r in runs])),
        "ms_runs": [round(r["ms"]) for r in runs],
        "errors": sorted({e for r in runs for e in r["errors"]}),
    }


TILE_STATS_JS = """() => {
  const list = document.querySelector('[data-salta-lista]');
  const l = list.getBoundingClientRect();
  const tiles = [...document.querySelectorAll('[data-salta-voce]')].filter((li) => !li.hidden && li.getClientRects().length > 0);
  const inView = tiles.filter((li) => { const r = li.getBoundingClientRect(); return r.bottom > l.top && r.top < l.bottom; });
  const withinOneScreen = tiles.filter((li) => { const r = li.getBoundingClientRect(); return r.bottom > l.top - l.height && r.top < l.bottom + l.height; });
  const names = (xs) => xs.map((li) => li.querySelector('img'));
  return { tiles: tiles.length, in_view: inView.length, within_one_screen: withinOneScreen.length,
           loaded: names(tiles).filter((i) => i && i.complete && i.naturalWidth > 0).length,
           list_height: l.height, scroll_height: list.scrollHeight };
}"""


def salta(browser, base, vp):
    """"Salta a…" with every tile: open time, thumbnails loaded, reachability, one chip."""
    ctx, page = new_page(browser, vp, READY_HALLWAY)
    page.goto(f"{base}/i-miei-quadri", wait_until="commit")
    page.wait_for_function("() => window.__tReady !== undefined", timeout=240_000, polling=100)
    page.wait_for_timeout(1500)
    before = page.evaluate("() => performance.getEntriesByType('resource').length")
    open_ms = page.evaluate(
        """async () => {
          const t0 = performance.now();
          document.querySelector('[data-salta]').click();
          await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
          return performance.now() - t0;
        }"""
    )
    # Let the thumbnails the open dialog asked for arrive (Slow 4G: a while).
    page.wait_for_timeout(15_000)
    stats = page.evaluate(TILE_STATS_JS)
    thumbs = page.evaluate(
        """(from) => performance.getEntriesByType('resource').slice(from).filter((r) => r.initiatorType === 'img' || r.initiatorType === 'css' || /\\.(avif|webp|jpe?g|png)(\\?|$)/.test(r.name)).length""",
        before,
    )
    # The last tile: by keyboard, then by scrolling.
    keyboard = page.evaluate(
        """() => { const last = [...document.querySelectorAll('[data-salta-voce]')].pop().querySelector('[data-salta-scelta]');
          last.focus(); const r = last.getBoundingClientRect(); const l = document.querySelector('[data-salta-lista]').getBoundingClientRect();
          return document.activeElement === last && r.bottom <= l.bottom + 1 && r.top >= l.top - 1; }"""
    )
    page.evaluate("() => { document.querySelector('[data-salta-lista]').scrollTop = 0; }")
    scrolled = page.evaluate(
        """() => { const list = document.querySelector('[data-salta-lista]'); list.scrollTop = list.scrollHeight;
          const last = [...document.querySelectorAll('[data-salta-voce]')].pop(); const r = last.getBoundingClientRect(); const l = list.getBoundingClientRect();
          return r.bottom <= l.bottom + 1 && r.top >= l.top - 1; }"""
    )
    # One chip ticked: the time until the grid has narrowed and a frame is painted.
    page.evaluate("() => document.querySelector('[data-filtri-apri]').click()")
    page.wait_for_timeout(500)
    chip_ms = page.evaluate(
        """async () => {
          const box = document.querySelector('[data-filtri-id]');
          const before = [...document.querySelectorAll('[data-salta-voce]')].filter((li) => !li.hidden).length;
          const t0 = performance.now();
          box.click();
          await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
          const ms = performance.now() - t0;
          const after = [...document.querySelectorAll('[data-salta-voce]')].filter((li) => !li.hidden).length;
          return { ms, before, after };
        }"""
    )
    errors = list(page.errors)
    ctx.close()
    return {"open_ms": open_ms, "thumbnails_loaded_on_open": thumbs, **stats, "last_tile_by_keyboard": keyboard, "last_tile_by_scroll": scrolled, "chip": chip_ms, "errors": errors}


def screenshots(browser, base, out):
    """Three JPEGs of at most 150 kB: the grid at 360x740 and 1280x800, the filters open at 360x740."""
    out.mkdir(parents=True, exist_ok=True)
    cases = [("salta-360x740.jpg", PHONE, False), ("salta-1280x800.jpg", DESKTOP, False), ("salta-filtri-360x740.jpg", PHONE, True)]
    for name, vp, filters in cases:
        ctx, page = new_page(browser, vp, READY_HALLWAY, throttle=False)
        page.goto(f"{base}/i-miei-quadri", wait_until="load")
        page.wait_for_function("() => window.__tReady !== undefined", timeout=60_000, polling=100)
        page.wait_for_timeout(500)
        page.locator("[data-salta]").click()
        page.wait_for_timeout(2500)
        if filters:
            page.locator("[data-filtri-apri]").click()
            page.wait_for_timeout(500)
        png = page.screenshot()
        ctx.close()
        image = Image.open(io.BytesIO(png)).convert("RGB")
        for quality in (80, 70, 60, 50, 40):
            buf = io.BytesIO()
            image.save(buf, "JPEG", quality=quality, optimize=True)
            if buf.tell() <= 150 * 1024:
                break
        (out / name).write_bytes(buf.getvalue())
        print(f"{name}: {buf.tell() / 1024:.0f} kB (quality {quality})", flush=True)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--label", required=True, help="e.g. 20 or 140")
    parser.add_argument("--dist", default=str(ROOT / "dist"))
    parser.add_argument("--out", default=".")
    parser.add_argument("--shots", help="directory for the three screenshots")
    parser.add_argument("--runs", type=int, default=3)
    parser.add_argument("--port", type=int, default=4421)
    parser.add_argument("--gzip", action="store_true", help="serve text gzipped, as Cloudflare does (D200)")
    parser.add_argument("--skip-salta", action="store_true")
    parser.add_argument("--only-salta", action="store_true", help="measure only 'Salta a…' (after a fix)")
    args = parser.parse_args()
    results = {}
    with serve(Path(args.dist), port=args.port, gzip=args.gzip) as base, sync_playwright() as p:
        browser = p.chromium.launch(args=LAUNCH_ARGS)
        for vp in (PHONE, DESKTOP):
            for key, path, ready in (("hallway", "/i-miei-quadri", READY_HALLWAY), ("wall", "/in-vendita", READY_WALL)):
                if args.only_salta:
                    break
                runs = [first_painting(browser, base, vp, path, ready) for _ in range(args.runs)]
                results[f"{key}-{vp['name']}"] = summarise(runs)
                print(f"{args.label} {key} {vp['name']}", json.dumps(results[f"{key}-{vp['name']}"]), flush=True)
            if not args.skip_salta:
                runs = [salta(browser, base, vp) for _ in range(max(1, args.runs - 1))]
                best = {
                    "open_ms": med([r["open_ms"] for r in runs]),
                    "open_ms_runs": [round(r["open_ms"]) for r in runs],
                    "chip_ms": med([r["chip"]["ms"] for r in runs]),
                    "chip_ms_runs": [round(r["chip"]["ms"], 1) for r in runs],
                    "chip_tiles": [runs[0]["chip"]["before"], runs[0]["chip"]["after"]],
                    **{k: runs[0][k] for k in ("thumbnails_loaded_on_open", "tiles", "in_view", "within_one_screen", "loaded", "last_tile_by_keyboard", "last_tile_by_scroll")},
                    "errors": sorted({e for r in runs for e in r["errors"]}),
                }
                results[f"salta-{vp['name']}"] = best
                print(f"{args.label} salta {vp['name']}", json.dumps(best), flush=True)
        if args.shots:
            screenshots(browser, base, Path(args.shots))
        browser.close()
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    (out / f"scala-{args.label}.json").write_text(json.dumps(results, indent=1), encoding="utf-8")


if __name__ == "__main__":
    sys.exit(main())
