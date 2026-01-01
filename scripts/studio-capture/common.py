"""Shared helpers for percorso.py (0.5-T2, trimmed in 0.5-T3c).

A developer tool, not part of the site build; it is imported, not run. It
needs Python 3 with `playwright` (plus its Chromium), `numpy` and `pillow`:

    pip install playwright numpy pillow && playwright install chromium

It serves a finished `dist/` (run `npm run build` first) on a local port and
opens /dimmi-il-tuo-quadro with Playwright. The helpers that drove the
0.5-T2 test panel (choose, upload, go_to_stage, ...) went with the panel.
"""

import contextlib
import functools
import http.server
import socketserver
import threading
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
DIST = ROOT / "dist"
PHOTO = ROOT / "assets" / "approved" / "A-0.1-01-esterno.png"
PORT = 4398
URL_PATH = "/dimmi-il-tuo-quadro/"

# viewport width, height, device pixel ratio
DESKTOP = {"name": "1440x900", "width": 1440, "height": 900, "dpr": 1}
PHONE = {"name": "390x844", "width": 390, "height": 844, "dpr": 2}
PHONE_SMALL = {"name": "360x740", "width": 360, "height": 740, "dpr": 2}


class _QuietHandler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


@contextlib.contextmanager
def serve(directory=DIST, port=PORT):
    handler = functools.partial(_QuietHandler, directory=str(directory))
    socketserver.TCPServer.allow_reuse_address = True
    server = socketserver.ThreadingTCPServer(("127.0.0.1", port), handler)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        yield f"http://127.0.0.1:{port}"
    finally:
        server.shutdown()
        server.server_close()


def open_studio(browser, base, config, **context_args):
    """New context + page on the studio, script ready. Returns (context, page, errors)."""
    context = browser.new_context(
        viewport={"width": config["width"], "height": config["height"]},
        device_scale_factor=config["dpr"],
        **context_args,
    )
    page = context.new_page()
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)
    page.goto(base + URL_PATH, wait_until="load")
    page.wait_for_function("() => window.__studio !== undefined")
    return context, page, errors


def frame_photo(page, confirm=True):
    """A photo just chosen opens the framing (0.5-T3e, D144); "Va bene così" confirms it and the sketch starts."""
    page.wait_for_function("() => document.querySelector('[data-studio]').classList.contains('studio--inquadro')", timeout=30000)
    if confirm:
        page.click("text=Va bene così")
