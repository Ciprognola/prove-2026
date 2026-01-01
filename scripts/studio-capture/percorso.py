"""Screenshots, geometry checks, videos, timings, network log, axe and keyboard checks of the journey (0.5-T3, T3c).

    npm run build
    python scripts/studio-capture/percorso.py                       # everything
    python scripts/studio-capture/percorso.py shots rete video      # some of it

    modes:  shots    every step on desktop (1440x900) and on 390x844 at page top
                     and scrolled to the card, plus 360x740 (Q1, Q2, Q3 with the
                     chip open, Q9); geometry checks on the phone pages; the
                     photo drop at Q2; Q4 of the phone page at 768x1024
            rete     the requests made after the photo is chosen
            tempi    4x CPU throttling: the photo to the sketch on the canvas
                     (Q2) and the four Q4 thumbnails
            video    390x844: the whole journey, scrolling up and down in Q2-Q4
            axe      axe-core on both phone sizes and desktop, chip open too
            tastiera keyboard-only run to Q3: where the focus lands at each step

    options: --dist DIR   serve this build instead of dist/ (to time an older one)
             --out DIR    write here (default docs/screenshots/0.5-T3c; misure.json too)

It serves a finished `dist/` and drives /dimmi-il-tuo-quadro with Playwright; the
"visitor's photo" is the approved A-0.1-01-esterno.png, never a personal photo.
The `/api/consegna` answers are mocked with `page.route` (the endpoint comes in
0.5-T3b); the "unavailable" state is the real one: the static server has no such
endpoint. Needs the Python packages of common.py and `npm ci` (axe-core).
"""

import base64
import json
import sys
import time
from pathlib import Path

from playwright.sync_api import sync_playwright

from common import DESKTOP, DIST, PHONE, PHONE_SMALL, PHOTO, ROOT, URL_PATH, frame_photo, open_studio, serve

args = sys.argv[1:]


def option(name, default):
    if name in args:
        i = args.index(name)
        value = args[i + 1]
        del args[i : i + 2]
        return value
    return default


DIST_DIR = Path(option("--dist", str(DIST)))
OUT = Path(option("--out", str(ROOT / "docs" / "screenshots" / "0.5-T3c")))
OUT.mkdir(parents=True, exist_ok=True)
WANT = set(args) or {"shots", "rete", "tempi", "video", "axe", "tastiera"}
results = {}

STATO = "() => document.querySelector('[data-studio]').dataset.stato"


def label(page, text):
    """A chip / card of the current question, found by its text, clicked like a visitor."""
    page.locator(".card__scelta", has_text=text).first.click()


def avanti(page):
    page.click("text=Avanti")
    page.wait_for_timeout(250)


def indietro(page):
    page.click("text=Indietro")
    page.wait_for_timeout(250)


def settle(page, extra=600):
    page.wait_for_timeout(450)
    page.wait_for_function(f"() => ({STATO[6:]}) === 'pronto'", timeout=120000)
    page.wait_for_timeout(extra)


def passo(page):
    return page.evaluate("() => document.querySelector('[data-studio]').dataset.passo")


def is_phone(config):
    return config["width"] <= 760


def to_top(page):
    page.evaluate("() => window.scrollTo(0, 0)")
    page.wait_for_timeout(200)


def to_card(page):
    """Scrolls so that the card's top is at the top of the screen (or as far as the page goes)."""
    page.evaluate("() => { const c = document.querySelector('[data-card]'); window.scrollTo(0, c.getBoundingClientRect().top + window.scrollY); }")
    page.wait_for_timeout(200)


def shot(page, config, name, positions=("top", "card")):
    """Desktop: one shot (`name-1440x900.jpg`, like 0.5-T3). Phones: page top and scrolled to the card."""
    if not is_phone(config):
        page.screenshot(path=str(OUT / f"{name}-{config['name']}.jpg"), type="jpeg", quality=82)
        return
    for position in positions:
        (to_top if position == "top" else to_card)(page)
        page.screenshot(path=str(OUT / f"{name}-{config['name']}-{'pagina' if position == 'top' else 'card'}.jpg"), type="jpeg", quality=82)
    to_top(page)


def mock_consegna(page):
    """/api/consegna as 0.5-T3b will answer; 99999 is unknown; 00000 is not mocked → whatever the server says."""

    def handle(route):
        body = json.loads(route.request.post_data or "{}")
        cap = body.get("cap")
        if cap == "06100":
            route.fulfill(status=200, content_type="application/json", body=json.dumps({"ok": True, "comune": "Perugia", "entro": True}))
        elif cap == "20100":
            route.fulfill(status=200, content_type="application/json", body=json.dumps({"ok": True, "comune": "Milano", "entro": False}))
        elif cap == "99999":
            route.fulfill(status=400, content_type="application/json", body=json.dumps({"ok": False, "errore": "cap"}))
        else:
            route.fallback()

    page.route("**/api/consegna", handle)


def choices(config):
    """Desktop repeats 0.5-T3's choices (to compare with its shots); phones take the largest canvas."""
    return ("Verticale", "Grande") if is_phone(config) else ("Orizzontale", "Piccola")


def to_q2(page, forma="Orizzontale", misura="Piccola"):
    page.click("text=Continua il percorso")
    label(page, forma)
    label(page, misura)
    avanti(page)


def upload_photo(page):
    page.set_input_files(".card__file", str(PHOTO))
    frame_photo(page)
    settle(page)


def run_to_q8(page, forma="Orizzontale", misura="Piccola", before_each=None):
    """Q1 → Q8 as a visitor; `before_each(name)` runs on arriving at each step."""
    note = before_each or (lambda name: None)
    page.click("text=Continua il percorso")
    note("q1")
    label(page, forma)
    label(page, misura)
    avanti(page)
    note("q2")
    upload_photo(page)
    avanti(page)  # Q3
    note("q3")
    label(page, "Un animale")
    avanti(page)  # Q4
    page.wait_for_function("() => document.querySelector('[data-studio]').dataset.miniature === 'pronte'", timeout=120000)
    note("q4")
    label(page, "Olio")
    settle(page)
    avanti(page)  # Q5
    note("q5")
    label(page, "È un regalo")
    page.fill(".card__campo", "Compleanno")
    avanti(page)  # Q6
    note("q6")
    label(page, "Soggiorno")
    avanti(page)  # Q7
    note("q7")
    label(page, "Una data precisa")
    page.fill("input[type=date]", "2027-03-01")
    avanti(page)  # Q8
    note("q8")


def type_cap(page, cap):
    page.fill(".card__campo--cap", "")
    page.type(".card__campo--cap", cap)
    page.wait_for_timeout(900)


def finish(page, before_each=None):
    """From Q8 with a delivery chosen to the end card."""
    note = before_each or (lambda name: None)
    avanti(page)  # Q9
    note("q9")
    avanti(page)  # Q10
    page.fill("textarea", "Il mio gatto si chiama Briciola.")
    note("q10")
    avanti(page)  # fine
    page.wait_for_timeout(1500)
    note("fine")


def overlap(a, b):
    return not (a["x"] + a["width"] <= b["x"] or b["x"] + b["width"] <= a["x"] or a["y"] + a["height"] <= b["y"] or b["y"] + b["height"] <= a["y"])


GEOMETRY = """() => {
  const box = (s) => { const e = document.querySelector(s); if (!e || e.hidden || e.offsetParent === null) return null; const b = e.getBoundingClientRect(); return { x: b.x, y: b.y + scrollY, width: b.width, height: b.height }; };
  const piano = document.querySelector('[data-piano]').getBoundingClientRect();
  return {
    vh: innerHeight,
    scrollY: Math.round(scrollY),
    header: Math.round(document.querySelector('.site-header').getBoundingClientRect().bottom + scrollY),
    scena: box('[data-scena]'), tela: box('[data-tela]'), foto: box('[data-foto]'), titolo: box('.studio__titolo'),
    card: box('[data-card]'), testa: box('.card__testa'), piede: box('.card__piede'), prezzo: box('[data-prezzo]'), chip: box('[data-avviso-chip]'),
    nota: box('[data-nota]'), testoAvviso: box('[data-avviso-testo]'),
    easelBottom: Math.round(piano.top + piano.height * 0.9233 + scrollY),
    docHeight: document.documentElement.scrollHeight,
  };
}"""


def geometry(page):
    return page.evaluate(GEOMETRY)


def phone_checks(page, config, name):
    """What D131 asks of a phone page at one step: at the page top the whole easel and the photo are in the
    scene and on the screen, the card's top row peeks above the sticky bar, and at every scroll position
    nothing of the card (or its bar) covers the canvas or the photo."""
    to_top(page)
    top = geometry(page)
    vh = top["vh"]
    scena = top["scena"]
    checks = {}
    # At the page top.
    checks["scena_in_the_first_screen"] = scena["y"] + scena["height"] <= vh
    checks["whole_easel_on_screen"] = top["easelBottom"] <= min(vh, scena["y"] + scena["height"]) + 1 and top["tela"]["y"] >= scena["y"] - 1
    foto = top["foto"]
    if foto:
        checks["photo_in_the_scene"] = foto["y"] >= scena["y"] - 1 and foto["y"] + foto["height"] <= scena["y"] + scena["height"] + 1 and foto["x"] >= -1 and foto["x"] + foto["width"] <= config["width"] + 1
    titolo = top["titolo"]
    checks["page_title_in_the_scene"] = bool(titolo) and titolo["y"] >= scena["y"] and titolo["y"] + titolo["height"] <= scena["y"] + 60
    testa = top["testa"]
    piede = top["piede"]
    if testa and top["card"]:
        # At the choice box there is no top row: the card's own top shows.
        checks["peek_row_above_the_bar"] = testa["y"] + testa["height"] <= vh - (piede["height"] if piede else 0) + 1 or name == "scelta"
        checks["peek_row_on_screen"] = testa["y"] < vh or name == "scelta"
    # At several scroll positions, in the page's document coordinates.
    covered = []
    for y in (0, 150, 300, 600, 10000):
        page.evaluate(f"() => window.scrollTo(0, {y})")
        page.wait_for_timeout(120)
        g = geometry(page)
        for part in ("card", "piede", "nota"):
            if not g[part]:
                continue
            for covered_thing in ("tela", "foto"):
                if g[covered_thing] and overlap(g[part], g[covered_thing]):
                    covered.append(f"{part} over {covered_thing} at scrollY {g['scrollY']}")
        if g["piede"]:
            # The bar stays on the screen while any of the card is on it.
            card = g["card"]
            card_on_screen = card["y"] < g["scrollY"] + g["vh"] and card["y"] + card["height"] > g["scrollY"]
            bar_on_screen = g["piede"]["y"] < g["scrollY"] + g["vh"] and g["piede"]["y"] + g["piede"]["height"] > g["scrollY"] + 1
            if card_on_screen and not bar_on_screen:
                covered.append(f"bar off screen at scrollY {g['scrollY']}")
    checks["nothing_covers_canvas_or_photo_or_bar_stays"] = covered or True
    to_top(page)
    checks["page_height"] = top["docHeight"]
    return checks


def run_checks_at_steps(page, config, store, name):
    if is_phone(config):
        store[name] = phone_checks(page, config, name)


with serve(DIST_DIR) as base, sync_playwright() as p:
    browser = p.chromium.launch()

    if "shots" in WANT:
        results["shots"] = {}
        for config in (DESKTOP, PHONE):
            context, page, errors = open_studio(browser, base, config)
            mock_consegna(page)
            forma, misura = choices(config)
            page.evaluate("async () => { await Promise.all([...document.querySelectorAll('.studio__fondo img')].map((i) => i.decode().catch(() => {}))); }")
            page.wait_for_timeout(1500)
            run = {}
            geo = {}
            run["geometria"] = geo
            shot(page, config, "scelta")
            run_checks_at_steps(page, config, geo, "scelta")
            page.click("text=Continua il percorso")
            page.wait_for_timeout(300)
            shot(page, config, "q1-vuoto")
            label(page, forma)
            label(page, misura)
            page.wait_for_timeout(700)
            shot(page, config, "q1")
            run_checks_at_steps(page, config, geo, "q1")
            avanti(page)
            run["q2_avanti_senza_foto_disabilitato"] = page.locator("text=Avanti").is_disabled()
            # The photo is chosen like a visitor: from the file input.
            upload_photo(page)
            shot(page, config, "q2")
            run_checks_at_steps(page, config, geo, "q2")
            if is_phone(config):
                to_top(page)
                run["q2_avviso_nella_card"] = {
                    "testo_visibile": page.locator("[data-avviso-testo]").is_visible(),
                    "testo_dentro_card_nota": page.evaluate("() => Boolean(document.querySelector('[data-nota] [data-avviso-testo]'))"),
                    "chip_visibile": page.locator("[data-avviso-chip]").is_visible(),
                }
            avanti(page)  # Q3
            label(page, "Un animale")
            page.wait_for_timeout(600)
            shot(page, config, "q3")
            run_checks_at_steps(page, config, geo, "q3")
            # The chip must not cover the (Piccola) canvas, and its text opens and closes.
            chip = page.locator("[data-avviso-chip]")
            run["chip_aria_expanded_chiuso"] = chip.get_attribute("aria-expanded")
            tela = page.locator("[data-tela]").bounding_box()
            run["chip_non_copre_la_tela"] = not overlap(chip.bounding_box(), tela)
            chip.click()
            page.wait_for_timeout(200)
            run["chip_aria_expanded_aperto"] = chip.get_attribute("aria-expanded")
            run["avviso_aperto_visibile"] = page.locator("[data-avviso-testo]").is_visible()
            if is_phone(config):
                run["avviso_aperto_dentro_la_card"] = page.evaluate("() => Boolean(document.querySelector('[data-card] [data-avviso-testo]'))")
                t = page.locator("[data-avviso-testo]").bounding_box()
                run["avviso_aperto_non_copre_la_tela"] = not overlap(t, page.locator("[data-tela]").bounding_box()) and not overlap(t, page.locator("[data-foto]").bounding_box())
            shot(page, config, "q3-avviso-aperto")
            # A second tap closes it; so does Avanti / Indietro; Enter and Space work on the chip.
            chip.click()
            run["avviso_richiuso_da_un_secondo_tocco"] = not page.locator("[data-avviso-testo]").is_visible()
            chip.focus()
            page.keyboard.press("Enter")
            run["avviso_aperto_con_enter"] = page.locator("[data-avviso-testo]").is_visible()
            page.keyboard.press("Space")
            run["avviso_chiuso_con_spazio"] = not page.locator("[data-avviso-testo]").is_visible()
            chip.click()
            avanti(page)  # Q4 closes the open text
            run["avviso_chiuso_da_avanti"] = not page.locator("[data-avviso-testo]").is_visible()
            page.wait_for_function("() => document.querySelector('[data-studio]').dataset.miniature === 'pronte'", timeout=120000)
            run["q4_miniature"] = page.locator(".card__campione canvas").count()
            shot(page, config, "q4")
            run_checks_at_steps(page, config, geo, "q4")
            label(page, "Olio")
            settle(page)
            shot(page, config, "q4-olio")
            chip = page.locator("[data-avviso-chip]")
            chip.click()
            indietro(page)  # Q3: closes it
            run["avviso_chiuso_da_indietro"] = not page.locator("[data-avviso-testo]").is_visible()
            avanti(page)  # Q4
            page.wait_for_function("() => document.querySelector('[data-studio]').dataset.miniature === 'pronte'", timeout=120000)
            avanti(page)  # Q5
            run_checks_at_steps(page, config, geo, "q5")
            shot(page, config, "q5")
            label(page, "È un regalo")
            page.fill(".card__campo", "Compleanno")
            avanti(page)  # Q6
            run_checks_at_steps(page, config, geo, "q6")
            shot(page, config, "q6")
            label(page, "Soggiorno")
            avanti(page)  # Q7
            run_checks_at_steps(page, config, geo, "q7")
            shot(page, config, "q7")
            label(page, "Una data precisa")
            run["q7_avanti_senza_data_disabilitato"] = page.locator("text=Avanti").is_disabled()
            run["q7_data_min"] = page.get_attribute("input[type=date]", "min")
            page.fill("input[type=date]", "2027-03-01")
            avanti(page)  # Q8
            page.wait_for_timeout(200)
            run_checks_at_steps(page, config, geo, "q8")
            shot(page, config, "q8-inizio")
            type_cap(page, "06100")
            shot(page, config, "q8-entro")
            run["q8_entro_comune"] = page.locator(".card__comune").inner_text()
            type_cap(page, "")
            type_cap(page, "20100")
            shot(page, config, "q8-oltre")
            type_cap(page, "")
            type_cap(page, "99999")
            shot(page, config, "q8-cap-sconosciuto")
            type_cap(page, "")
            type_cap(page, "00100")  # not mocked: the static server has no endpoint
            shot(page, config, "q8-nondisponibile")
            run["q8_nondisponibile_opzioni"] = page.locator(".card__scelta").all_inner_texts()
            label(page, "Chiedi la consegna a mano")
            run["q8_avanti_dopo_scelta"] = not page.locator("text=Avanti").is_disabled()
            page.click("text=Vivo fuori dall'Italia")
            shot(page, config, "q8-estero")
            run["q8_estero_opzioni"] = page.locator(".card__scelta").count()
            run["q8_estero_avanti"] = not page.locator("text=Avanti").is_disabled()
            page.click("text=Vivo fuori dall'Italia")  # back to Italy
            type_cap(page, "")
            type_cap(page, "06100")
            label(page, "Consegna a mano")

            def at_step(name):
                run_checks_at_steps(page, config, geo, name)
                if name in ("q9", "q10", "fine"):
                    shot(page, config, name)

            finish(page, before_each=at_step)
            run["risposte"] = page.evaluate("() => window.__studio.getRisposte()")
            # Indietro restores the answer and the stage.
            indietro(page)
            indietro(page)
            page.wait_for_timeout(300)
            run["indietro_a_q9"] = passo(page)
            run["indietro_fase"] = page.evaluate("() => document.querySelector('[data-studio]').dataset.fase")
            run["errori_console"] = errors
            results["shots"][config["name"]] = run
            context.close()

        # The small phone: Q1 at the page top, Q2, Q3 with the chip open, Q9 (and the checks at every step).
        config = PHONE_SMALL
        context, page, errors = open_studio(browser, base, config)
        mock_consegna(page)
        page.wait_for_timeout(1500)
        geo = {}
        run = {"geometria": geo}
        run_checks_at_steps(page, config, geo, "scelta")
        page.click("text=Continua il percorso")
        label(page, "Verticale")
        label(page, "Grande")
        page.wait_for_timeout(700)
        run_checks_at_steps(page, config, geo, "q1")
        shot(page, config, "q1", positions=("top",))
        avanti(page)
        upload_photo(page)
        run_checks_at_steps(page, config, geo, "q2")
        shot(page, config, "q2")
        avanti(page)  # Q3
        label(page, "Un animale")
        page.wait_for_timeout(600)
        run_checks_at_steps(page, config, geo, "q3")
        shot(page, config, "q3", positions=("top",))
        page.locator("[data-avviso-chip]").click()
        page.wait_for_timeout(200)
        shot(page, config, "q3-avviso-aperto")
        page.locator("[data-avviso-chip]").click()
        avanti(page)  # Q4
        page.wait_for_function("() => document.querySelector('[data-studio]').dataset.miniature === 'pronte'", timeout=120000)
        run_checks_at_steps(page, config, geo, "q4")
        label(page, "Olio")
        settle(page)
        avanti(page)  # Q5
        run_checks_at_steps(page, config, geo, "q5")
        label(page, "È un regalo")
        page.fill(".card__campo", "Compleanno")
        avanti(page)  # Q6
        run_checks_at_steps(page, config, geo, "q6")
        label(page, "Soggiorno")
        avanti(page)  # Q7
        run_checks_at_steps(page, config, geo, "q7")
        label(page, "Una data precisa")
        page.fill("input[type=date]", "2027-03-01")
        avanti(page)  # Q8
        run_checks_at_steps(page, config, geo, "q8")
        type_cap(page, "06100")
        label(page, "Consegna a mano")

        def small(name):
            run_checks_at_steps(page, config, geo, name)
            if name == "q9":
                shot(page, config, "q9")

        finish(page, before_each=small)
        run["errori_console"] = errors
        results["shots"][config["name"]] = run
        context.close()

        # The photo drop at Q2 (the scene takes a file dropped on it), on a phone page and on the desktop.
        results["drop"] = {}
        data = base64.b64encode(PHOTO.read_bytes()).decode()
        for config in (PHONE, DESKTOP):
            context, page, errors = open_studio(browser, base, config)
            to_q2(page)
            page.evaluate(
                """async (b64) => {
                  const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
                  const dt = new DataTransfer();
                  dt.items.add(new File([bytes], 'foto.png', { type: 'image/png' }));
                  const root = document.querySelector('[data-studio]');
                  root.dispatchEvent(new DragEvent('dragover', { dataTransfer: dt, bubbles: true, cancelable: true }));
                  root.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
                }""",
                data,
            )
            frame_photo(page)
            settle(page)
            results["drop"][config["name"]] = {
                "stato": page.evaluate(STATO),
                "foto_appesa": page.locator("[data-foto]").is_visible(),
                "avanti_abilitato": not page.locator("text=Avanti").is_disabled(),
                "errori_console": errors,
            }
            context.close()

        # A portrait tablet takes the phone page too (the same media query); a look that nothing breaks.
        context, page, errors = open_studio(browser, base, {"name": "768x1024", "width": 768, "height": 1024, "dpr": 1})
        to_q2(page, "Verticale", "Grande")
        upload_photo(page)
        to_top(page)
        page.screenshot(path=str(OUT / "q2-768x1024-pagina.jpg"), type="jpeg", quality=82)
        results["tablet_768x1024"] = {"geometria_q2": geometry(page), "errori_console": errors}
        context.close()

    if "rete" in WANT:
        results["rete"] = {}
        for config in (DESKTOP, PHONE):
            context, page, errors = open_studio(browser, base, config)
            mock_consegna(page)
            page.click("text=Continua il percorso")
            label(page, "Verticale")
            label(page, "Media")
            avanti(page)
            page.set_input_files(".card__file", str(PHOTO))
            frame_photo(page)
            settle(page, 300)
            log = []
            page.on("request", lambda r: log.append(f"{r.method} {r.url.replace(base, '')} ({r.resource_type})"))
            avanti(page)
            label(page, "Una persona")
            avanti(page)
            label(page, "Acrilico")
            settle(page, 300)
            avanti(page)
            label(page, "Per me")
            avanti(page)
            label(page, "Camera da letto")
            avanti(page)
            label(page, "Non ho fretta")
            avanti(page)
            type_cap(page, "06100")
            label(page, "Spedizione in Italia")
            finish(page)
            results["rete"][config["name"]] = {"richieste_dopo_il_caricamento_della_foto": log}
            context.close()

    if "tempi" in WANT:
        results["tempi"] = {}
        for config in (DESKTOP, PHONE):
            runs = []
            for _ in range(3):
                context, page, errors = open_studio(browser, base, config)
                cdp = context.new_cdp_session(page)
                cdp.send("Emulation.setCPUThrottlingRate", {"rate": 4})
                page.click("text=Continua il percorso")
                label(page, "Orizzontale")
                label(page, "Media")
                avanti(page)
                # The photo to the sketch on the canvas: the studio is "pronto" once the nine stages are in
                # (the worker hands them over together), and stage 1 is the first of them.
                t0 = time.time()
                page.set_input_files(".card__file", str(PHOTO))
                frame_photo(page)
                page.wait_for_timeout(100)
                page.wait_for_function(f"() => ({STATO[6:]}) === 'pronto'", timeout=120000)
                foto_a_schizzo_ms = round((time.time() - t0) * 1000)
                page.wait_for_timeout(300)
                avanti(page)
                label(page, "Un luogo")
                t0 = time.time()
                avanti(page)
                page.wait_for_function("() => document.querySelector('[data-studio]').dataset.miniature === 'pronte'", timeout=120000)
                ms = round((time.time() - t0) * 1000)
                per_measure = page.evaluate("() => performance.getEntriesByName('dimmi-q4-miniature').map((e) => Math.round(e.duration))")
                runs.append({"foto_a_stadio_1_ms": foto_a_schizzo_ms, "q4_quattro_miniature_ms": ms, "performance_measure_ms": per_measure})
                context.close()
            results["tempi"][config["name"]] = {"cpu_throttling": 4, "prove": runs}

    if "axe" in WANT:
        axe = (ROOT / "node_modules" / "axe-core" / "axe.min.js").read_text(encoding="utf-8")
        results["axe"] = {}
        for config in (DESKTOP, PHONE, PHONE_SMALL):
            context, page, errors = open_studio(browser, base, config)
            mock_consegna(page)
            violations = {}

            def scan(name):
                page.evaluate(axe)
                found = page.evaluate("async () => (await axe.run(document, { resultTypes: ['violations'] })).violations.map((v) => ({ id: v.id, impact: v.impact, nodes: v.nodes.map((n) => n.target.join(' ')).slice(0, 3) }))")
                violations[name] = found

            scan("scelta")
            page.click("text=Continua il percorso")
            scan("q1")
            label(page, "Tondo")
            label(page, "Grande")
            avanti(page)
            scan("q2-senza-foto")
            upload_photo(page)
            scan("q2")
            avanti(page)
            scan("q3")
            page.click("[data-avviso-chip]")
            scan("q3-chip-aperto")
            page.click("[data-avviso-chip]")
            label(page, "Altro")
            avanti(page)
            page.wait_for_function("() => document.querySelector('[data-studio]').dataset.miniature === 'pronte'", timeout=120000)
            scan("q4")
            label(page, "Decidi tu")
            avanti(page)
            scan("q5")
            label(page, "È un regalo")
            scan("q5-regalo")
            avanti(page)
            label(page, "Non lo so ancora")
            avanti(page)
            label(page, "Una data precisa")
            scan("q7-data")
            page.fill("input[type=date]", "2027-03-01")
            avanti(page)
            type_cap(page, "20100")
            scan("q8-oltre")
            label(page, "Chiedi comunque la consegna a mano")
            finish(page)
            scan("fine")
            results["axe"][config["name"]] = violations
            context.close()

    if "tastiera" in WANT:
        results["tastiera"] = {}
        for config in (DESKTOP, PHONE):
            context, page, errors = open_studio(browser, base, config)
            active = "() => ({ tag: document.activeElement.tagName, cls: document.activeElement.className, text: document.activeElement.textContent.slice(0, 40) })"
            run = {}
            page.locator("text=Continua il percorso").focus()
            page.keyboard.press("Enter")
            page.wait_for_timeout(300)
            run["q1_dopo_continua"] = page.evaluate(active)
            page.keyboard.press("Tab")  # first shape (radio)
            page.keyboard.press("Space")
            page.keyboard.press("Tab")  # first size
            page.keyboard.press("Space")
            page.keyboard.press("Tab")  # Indietro
            page.keyboard.press("Tab")  # Avanti
            page.keyboard.press("Enter")
            page.wait_for_timeout(300)
            run["q2_dopo_avanti"] = page.evaluate(active)
            # A file dialog cannot be driven from the keyboard: the photo is set on the focused input.
            page.set_input_files(".card__file", str(PHOTO))
            frame_photo(page)
            settle(page, 300)
            page.locator("text=Avanti").focus()
            page.keyboard.press("Enter")
            page.wait_for_timeout(300)
            run["q3_dopo_avanti"] = page.evaluate(active)
            # The chip by keyboard: Tab to it from the top, Enter opens, Escape closes.
            page.locator("[data-avviso-chip]").focus()
            page.keyboard.press("Enter")
            run["chip_aperto_con_enter"] = page.locator("[data-avviso-testo]").is_visible()
            page.keyboard.press("Escape")
            run["chip_chiuso_con_escape"] = not page.locator("[data-avviso-testo]").is_visible()
            run["passo"] = passo(page)
            results["tastiera"][config["name"]] = run
            context.close()

    if "video" in WANT:
        config = PHONE
        vdir = OUT / "_video"
        context = browser.new_context(
            viewport={"width": config["width"], "height": config["height"]},
            device_scale_factor=1,
            record_video_dir=str(vdir),
            record_video_size={"width": config["width"], "height": config["height"]},
        )
        page = context.new_page()
        page.goto(base + URL_PATH, wait_until="load")
        page.wait_for_function("() => window.__studio !== undefined")
        mock_consegna(page)
        page.wait_for_timeout(800)

        def scroll_to(y, ms=700):
            page.evaluate(f"() => window.scrollTo({{ top: {y}, behavior: 'smooth' }})")
            page.wait_for_timeout(ms)

        def sweep():
            """Down to the card and up to the canvas again."""
            scroll_to(10000, 900)
            scroll_to(0, 900)

        page.click("text=Continua il percorso")
        sweep()
        label(page, "Verticale")
        label(page, "Grande")
        to_top(page)
        page.wait_for_timeout(500)
        avanti(page)  # Q2
        sweep()
        upload_photo(page)
        to_top(page)
        page.wait_for_timeout(600)
        sweep()
        avanti(page)  # Q3
        label(page, "Un animale")
        to_top(page)
        page.wait_for_timeout(500)
        sweep()
        avanti(page)  # Q4
        page.wait_for_function("() => document.querySelector('[data-studio]').dataset.miniature === 'pronte'", timeout=120000)
        label(page, "Olio")
        settle(page, 200)
        to_top(page)
        page.wait_for_timeout(500)
        sweep()
        page.wait_for_timeout(600)
        context.close()
        latest = max(vdir.glob("*.webm"), key=lambda f: f.stat().st_mtime)
        target = OUT / f"video-{config['name']}.webm"
        target.unlink(missing_ok=True)
        latest.rename(target)
        for f in vdir.glob("*.webm"):
            f.unlink()
        vdir.rmdir()

    browser.close()

# A partial run (e.g. only "shots") keeps what the other parts measured before.
misure = OUT / "misure.json"
merged = json.loads(misure.read_text(encoding="utf-8")) if misure.exists() else {}
merged.update(results)
misure.write_text(json.dumps(merged, indent=2, ensure_ascii=False), encoding="utf-8")
print(json.dumps(results, indent=2, ensure_ascii=False)[:8000])
