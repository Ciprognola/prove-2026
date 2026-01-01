"""Shared helpers for the home-reveal measurement and capture scripts (0.2-T18).

These are developer tools, not part of the site build. They need Python 3 with
`playwright` (plus its Chromium) and `numpy` + `pillow`:

    pip install playwright numpy pillow && playwright install chromium

They serve a finished `dist/` (run `npm run build` first) on a local port and
drive /home with Playwright's virtual clock, so every run is deterministic:
the clock only moves when the script moves it, one fake-timer animation frame
(16 ms) at a time.
"""

import contextlib
import functools
import gzip
import http.server
import io
import os
import socketserver
import threading
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
DIST = ROOT / "dist"
FRAME_MS = 16  # one animation frame of Playwright's fake clock
PORT = 4399
START_TIME_MS = 1_800_000_000_000

# viewport width, height, device pixel ratio
CONFIGS = [
    {"name": "360x800@2x", "width": 360, "height": 800, "dpr": 2},
    {"name": "1440x900@1x", "width": 1440, "height": 900, "dpr": 1},
    {"name": "1440x900@2x", "width": 1440, "height": 900, "dpr": 2},
]


class _QuietHandler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


_GZIP_TYPES = ("text/html", "text/css", "text/javascript", "application/javascript", "application/json", "image/svg+xml")


class _GzipHandler(_QuietHandler):
    """Gzips text responses for a client that accepts gzip, as Cloudflare does
    (0.5.6-T6, D200). Only used when serve(gzip=True); everything else behaves
    as _QuietHandler."""

    def send_head(self):
        path = self.translate_path(self.path)
        if os.path.isdir(path):
            if not self.path.split("?")[0].endswith("/"):
                return super().send_head()  # the redirect to the slash form
            for index in ("index.html", "index.htm"):
                if os.path.isfile(os.path.join(path, index)):
                    path = os.path.join(path, index)
                    break
        ctype = self.guess_type(path).split(";")[0]
        accepts = "gzip" in (self.headers.get("Accept-Encoding") or "")
        if not (accepts and os.path.isfile(path) and ctype in _GZIP_TYPES):
            return super().send_head()
        with open(path, "rb") as f:
            body = gzip.compress(f.read(), compresslevel=6)
        self.send_response(200)
        self.send_header("Content-Type", self.guess_type(path))
        self.send_header("Content-Encoding", "gzip")
        self.send_header("Vary", "Accept-Encoding")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        return io.BytesIO(body)


@contextlib.contextmanager
def serve(directory=DIST, port=PORT, gzip=False):
    """Serve `directory`. With gzip=True text responses are gzipped (D200)."""
    handler = functools.partial(_GzipHandler if gzip else _QuietHandler, directory=str(directory))
    socketserver.TCPServer.allow_reuse_address = True
    server = socketserver.ThreadingTCPServer(("127.0.0.1", port), handler)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        yield f"http://127.0.0.1:{port}"
    finally:
        server.shutdown()
        server.server_close()


def open_reveal(browser, base_url, config, install_clock=True, init_script=None):
    """New context + page on /home/ with the fake clock installed and the
    reveal canvas sized (timeline created, nothing drawn yet). Returns
    (context, page)."""
    context = browser.new_context(
        viewport={"width": config["width"], "height": config["height"]},
        device_scale_factor=config["dpr"],
    )
    page = context.new_page()
    if init_script:
        page.add_init_script(init_script)
    if install_clock:
        # After install() the fake clock still follows real time; pause it so it
        # only moves when the script says so (16 ms per animation frame).
        page.clock.install(time=START_TIME_MS)
    page.goto(f"{base_url}/home/", wait_until="load")
    if install_clock:
        page.clock.pause_at(START_TIME_MS + 600_000)
    return context, page


def wait_for_canvas(page, step_ms=FRAME_MS, timeout_steps=4000, real_wait_ms=5):
    """Steps the fake clock until playReveal() has sized the canvas."""
    for _ in range(timeout_steps):
        ready = page.evaluate(
            """() => {
              const c = document.querySelector('[data-reveal-canvas]');
              return !!c && (c.width !== 300 || c.height !== 150) && c.style.opacity === '1';
            }"""
        )
        if ready:
            return
        page.clock.run_for(step_ms)
        time.sleep(real_wait_ms / 1000)
    raise RuntimeError("the reveal canvas was never sized")
