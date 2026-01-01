"""Quick look: resting screenshots + state per viewport (0.3-T4)."""
import argparse
from pathlib import Path

from playwright.sync_api import sync_playwright

from corridor_common import VIEWPORTS, open_corridor, serve, state

parser = argparse.ArgumentParser()
parser.add_argument("--out", required=True)
parser.add_argument("--query", default="")
args = parser.parse_args()
out = Path(args.out)
out.mkdir(parents=True, exist_ok=True)
with serve() as base, sync_playwright() as p:
    browser = p.chromium.launch(args=["--use-angle=swiftshader", "--enable-unsafe-swiftshader"])
    for key, vp in VIEWPORTS.items():
        ctx, page = open_corridor(browser, base, vp, args.query)
        page.screenshot(path=str(out / f"rest-{vp['name']}.png"))
        print(vp["name"], state(page), page.errors[:3])
        ctx.close()
    browser.close()
