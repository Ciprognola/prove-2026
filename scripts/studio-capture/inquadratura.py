"""Checks and screenshots of framing the photo on the canvas in Q2 (0.5-T3e, D144).

    npm run build
    python scripts/studio-capture/inquadratura.py                       # everything
    python scripts/studio-capture/inquadratura.py flusso axe            # some of it

    modes:  scatti    framing open on a rectangular canvas and on a tondo, and the sketch after
                      "Va bene così", on 1440x900 and 390x844
            flusso    the framing opens after the upload and the sketch waits; drag, emulated
                      two-finger pinch, wheel, slider and keyboard each change it; "Rimetti al
                      centro"; "Va bene così" paints and stage 1 differs from the centre crop;
                      the Q4 thumbnails use the framed crop; Q1 back and forth keeps the framing,
                      clamped; "Cambia foto" resets it; "Cambia inquadratura" reopens it; the
                      answers hold it and a mocked send carries it
            telefono  390x844 with touch: a swipe that starts on the canvas moves the photo and
                      leaves the page where it is, one that starts in the card scrolls the page;
                      touch-action only while framing
            tastiera  keyboard only: reach the canvas with Tab, frame it, reach the slider and
                      the buttons, confirm; where the focus lands, and its outline
            axe       axe-core with framing open (rectangle and tondo) and closed
            ridotto   prefers-reduced-motion: reduce

    options: --dist DIR   serve this build instead of dist/
             --out DIR    write here (default docs/screenshots/0.5-T3e; misure.json too)

It serves a finished `dist/` and drives /dimmi-il-tuo-quadro with Playwright; the
"visitor's photo" is the approved A-0.1-01-esterno.png, never a person. /api/consegna and
/api/commissione are mocked with `page.route`. Needs the Python packages of common.py
and `npm ci` (axe-core).
"""

import base64
import json
import sys
from pathlib import Path

from PIL import Image
from playwright.sync_api import sync_playwright

from common import DESKTOP, DIST, PHONE, PHOTO, ROOT, frame_photo, open_studio, serve

sys.stdout.reconfigure(encoding="utf-8")
args = sys.argv[1:]


def option(name, default):
    if name in args:
        i = args.index(name)
        value = args[i + 1]
        del args[i : i + 2]
        return value
    return default


DIST_DIR = Path(option("--dist", str(DIST)))
OUT = Path(option("--out", str(ROOT / "docs" / "screenshots" / "0.5-T3e")))
OUT.mkdir(parents=True, exist_ok=True)
WANT = set(args) or {"scatti", "flusso", "telefono", "tastiera", "axe", "ridotto"}
results = {}

STATO = "() => document.querySelector('[data-studio]').dataset.stato"
FOTO_W, FOTO_H = Image.open(PHOTO).size
ASPETTI = {("Orizzontale", "Piccola"): 40 / 30, ("Orizzontale", "Media"): 70 / 50, ("Verticale", "Piccola"): 30 / 40, ("Verticale", "Media"): 50 / 70, ("Tondo", "Media"): 1.0}


# --- Helpers ---------------------------------------------------------------------------------


def label(page, text):
    page.locator(".card__scelta", has_text=text).first.click()


def avanti(page):
    page.click("text=Avanti")
    page.wait_for_timeout(250)


def indietro(page):
    page.click("text=Indietro")
    page.wait_for_timeout(250)


def settle(page, extra=700):
    page.wait_for_timeout(450)
    page.wait_for_function(f"() => ({STATO[6:]}) === 'pronto'", timeout=120000)
    page.wait_for_timeout(extra)


def to_q2(page, forma="Orizzontale", misura="Piccola"):
    page.click("text=Continua il percorso")
    label(page, forma)
    label(page, misura)
    avanti(page)


def upload(page):
    """Chooses the photo; the framing opens. Does not confirm."""
    page.set_input_files(".card__file", str(PHOTO))
    frame_photo(page, confirm=False)
    page.wait_for_timeout(150)


def open_q2(browser, base, config, forma="Orizzontale", misura="Piccola", **ctx):
    context, page, errors = open_studio(browser, base, config, **ctx)
    page.route("**/api/consegna", lambda route: route.fulfill(status=200, content_type="application/json", body=json.dumps({"ok": True, "comune": "Bagnaia", "entro": True})))
    to_q2(page, forma, misura)
    return context, page, errors


def inq(page):
    return page.evaluate("() => window.__studio.inquadratura()")


def box(page):
    return page.locator("[data-inquadra]").bounding_box()


def centre(page):
    b = box(page)
    return b["x"] + b["width"] / 2, b["y"] + b["height"] / 2


def drag(page, dx, dy):
    x, y = centre(page)
    page.mouse.move(x, y)
    page.mouse.down()
    page.mouse.move(x + dx, y + dy, steps=8)
    page.mouse.up()
    page.wait_for_timeout(80)


def pinch(page, spread):
    """Two touch pointers move apart by `spread` px each, on the canvas (emulated: synthetic pointer events)."""
    page.evaluate(
        """(spread) => {
          const c = document.querySelector('[data-inquadra]');
          const r = c.getBoundingClientRect();
          const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
          const ev = (type, id, x, y) => c.dispatchEvent(new PointerEvent(type, { pointerId: id, pointerType: 'touch', isPrimary: id === 1, clientX: x, clientY: y, button: 0, bubbles: true, cancelable: true }));
          ev('pointerdown', 1, cx - 40, cy);
          ev('pointerdown', 2, cx + 40, cy);
          for (let i = 1; i <= 10; i++) {
            ev('pointermove', 1, cx - 40 - (spread * i) / 10, cy);
            ev('pointermove', 2, cx + 40 + (spread * i) / 10, cy);
          }
          ev('pointerup', 1, cx - 40 - spread, cy);
          ev('pointerup', 2, cx + 40 + spread, cy);
        }""",
        spread,
    )
    page.wait_for_timeout(80)


def pixels(page, selector):
    """A data URL of a canvas, for comparing two pictures."""
    return page.evaluate("(sel) => document.querySelector(sel)?.toDataURL() ?? null", selector)


def inside(page_inq, aspect):
    """Whether the window of a framing lies inside the photo (so no empty canvas shows)."""
    w = min(FOTO_W, FOTO_H * aspect) / page_inq["scala"]
    h = w / aspect
    x = page_inq["cx"] * FOTO_W - w / 2
    y = page_inq["cy"] * FOTO_H - h / 2
    eps = 0.002 * max(FOTO_W, FOTO_H)  # four decimals of rounding
    return x >= -eps and y >= -eps and x + w <= FOTO_W + eps and y + h <= FOTO_H + eps


def pagina_ok(errors):
    return not errors


def shot(page, config, name, positions=("top",)):
    for position in positions:
        if position == "top":
            page.evaluate("() => window.scrollTo(0, 0)")
        else:
            page.evaluate("() => { const c = document.querySelector('[data-card]'); window.scrollTo(0, c.getBoundingClientRect().top + window.scrollY); }")
        page.wait_for_timeout(250)
        suffix = "" if position == "top" else f"-{position}"
        page.screenshot(path=str(OUT / f"{name}-{config['name']}{suffix}.jpg"), type="jpeg", quality=82)
    page.evaluate("() => window.scrollTo(0, 0)")


with serve(DIST_DIR) as base, sync_playwright() as p:
    browser = p.chromium.launch()

    if "scatti" in WANT:
        results["scatti"] = {}
        for config in (DESKTOP, PHONE):
            nome = config["name"]
            phone = config["width"] <= 760
            positions = ("top", "card") if phone else ("top",)
            run = {}
            # A rectangular canvas: the photo moved and enlarged a little.
            context, page, errors = open_q2(browser, base, config, "Orizzontale", "Media")
            upload(page)
            drag(page, -80, 20)
            page.evaluate("() => window.__studio.impostaScala(1.6)")
            page.wait_for_timeout(200)
            shot(page, config, "inquadratura-rettangolo", positions)
            run["rettangolo"] = inq(page)
            page.click("text=Va bene così")
            settle(page, 1200)
            shot(page, config, "schizzo-dopo-conferma", positions)
            run["errori_console_rettangolo"] = errors
            context.close()
            # A tondo.
            context, page, errors = open_q2(browser, base, config, "Tondo", "Media")
            upload(page)
            drag(page, 60, -10)
            page.evaluate("() => window.__studio.impostaScala(1.4)")
            page.wait_for_timeout(200)
            shot(page, config, "inquadratura-tondo", positions)
            run["tondo"] = inq(page)
            run["errori_console_tondo"] = errors
            context.close()
            results["scatti"][nome] = run

    if "flusso" in WANT:
        r = results["flusso"] = {}
        config = DESKTOP
        context, page, errors = open_q2(browser, base, config, "Orizzontale", "Piccola")

        # Opens after the upload; the sketch waits.
        upload(page)
        page.wait_for_timeout(800)
        r["apre_dopo_il_caricamento"] = page.evaluate("() => ({ classe: document.querySelector('[data-studio]').classList.contains('studio--inquadro'), visibile: !document.querySelector('[data-inquadra]').hidden, stato: document.querySelector('[data-studio]').dataset.stato, cursore: getComputedStyle(document.querySelector('[data-inquadra]')).cursor, touchAction: getComputedStyle(document.querySelector('[data-inquadra]')).touchAction })")
        r["parte_predefinita"] = inq(page)
        r["avanti_abilitato_durante"] = not page.locator("text=Avanti").is_disabled()
        r["controlli"] = page.evaluate("() => [...document.querySelectorAll('[data-corpo] .card__inquadra button, [data-corpo] .card__inquadra label, [data-corpo] .card__inquadra p')].map((e) => e.textContent.trim())")
        r["fuoco_sul_canvas"] = page.evaluate("() => document.activeElement?.hasAttribute('data-inquadra')")

        # Each input changes it.
        prima = inq(page)
        drag(page, -100, 30)
        dopo_drag = inq(page)
        r["trascinamento"] = {"prima": prima, "dopo": dopo_drag, "cambia": dopo_drag != prima, "verso_destra_sposta_la_finestra_a_sinistra": dopo_drag["cx"] > prima["cx"]}
        x, y = centre(page)
        page.mouse.move(x, y)
        page.mouse.wheel(0, -400)
        page.wait_for_timeout(100)
        dopo_rotella = inq(page)
        r["rotella"] = {"dopo": dopo_rotella, "cambia": dopo_rotella["scala"] > dopo_drag["scala"]}
        pinch(page, 60)
        dopo_pinch = inq(page)
        r["pinch_emulato"] = {"dopo": dopo_pinch, "cambia": dopo_pinch["scala"] > dopo_rotella["scala"]}
        page.fill("input[type=range]", "2.5")
        page.wait_for_timeout(80)
        r["cursore"] = {"dopo": inq(page), "scala_2_5": abs(inq(page)["scala"] - 2.5) < 0.01}
        page.locator("[data-inquadra]").focus()
        page.keyboard.press("ArrowRight")
        dopo_freccia = inq(page)
        page.keyboard.press("Shift+ArrowRight")
        dopo_shift = inq(page)
        page.keyboard.press("+")
        dopo_piu = inq(page)
        page.keyboard.press("-")
        dopo_meno = inq(page)
        r["tastiera"] = {"freccia_sposta": dopo_freccia["cx"] > r["cursore"]["dopo"]["cx"], "shift_sposta_di_piu": (dopo_shift["cx"] - dopo_freccia["cx"]) > (dopo_freccia["cx"] - r["cursore"]["dopo"]["cx"]), "piu_ingrandisce": dopo_piu["scala"] > dopo_shift["scala"], "meno_riduce": dopo_meno["scala"] < dopo_piu["scala"]}
        r["cursore_segue_la_tastiera"] = abs(float(page.input_value("input[type=range]")) - dopo_meno["scala"]) < 0.02
        page.keyboard.press("0")
        r["zero_rimette_al_centro"] = inq(page) == {"cx": 0.5, "cy": 0.5, "scala": 1}
        drag(page, -150, 0)
        page.click("text=Rimetti al centro")
        r["pulsante_rimetti_al_centro"] = inq(page) == {"cx": 0.5, "cy": 0.5, "scala": 1}

        # The centre crop, painted: the reference for "stage 1 differs".
        page.click("text=Va bene così")
        settle(page)
        centro = pixels(page, "[data-dipinto]")
        r["dopo_conferma"] = {"stato": page.evaluate(STATO), "canvas_nascosto": page.evaluate("() => document.querySelector('[data-inquadra]').hidden"), "pulsante_cambia": page.locator("text=Cambia inquadratura").is_visible()}

        # A framed photo: stage 1 differs, and so do the Q4 thumbnails.
        page.click("text=Cambia inquadratura")
        page.wait_for_timeout(150)
        r["riapre_con_cambia_inquadratura"] = page.evaluate("() => window.__studio.state().inquadro")
        drag(page, -160, 40)
        page.evaluate("() => window.__studio.impostaScala(1.8)")
        framed = inq(page)
        page.click("text=Va bene così")
        settle(page)
        r["schizzo_inquadrato_diverso"] = pixels(page, "[data-dipinto]") != centro
        r["risposte_hanno_inquadratura"] = page.evaluate("() => window.__studio.getRisposte().inquadratura")
        r["risposte_arrotondate_4_decimali"] = all(round(v, 4) == v for v in r["risposte_hanno_inquadratura"].values())
        r["risposte_uguali_al_framing"] = all(abs(r["risposte_hanno_inquadratura"][k] - framed[k]) < 0.0001 for k in framed)

        # Q4 thumbnails: from the centre crop and from the framed one.
        avanti(page)  # Q3
        label(page, "Un animale")
        avanti(page)  # Q4
        page.wait_for_function("() => document.querySelector('[data-studio]').dataset.miniature === 'pronte'", timeout=120000)
        page.wait_for_timeout(300)
        miniature_inquadrate = page.evaluate("() => [...document.querySelectorAll('.card__campione canvas')].map((c) => c.toDataURL())")
        r["miniature_q4"] = {"quante": len(miniature_inquadrate)}

        # Back to Q1 with another shape, then forward: kept and clamped.
        indietro(page)  # Q3
        indietro(page)  # Q2
        r["cambia_inquadratura_ricompare_a_una_visita_successiva"] = page.locator("text=Cambia inquadratura").is_visible()
        indietro(page)  # Q1
        label(page, "Verticale")
        label(page, "Media")
        avanti(page)  # Q2
        verticale = inq(page)
        r["forma_cambiata"] = {"prima": framed, "dopo": verticale, "scala_tenuta": abs(verticale["scala"] - framed["scala"]) < 0.0001, "finestra_dentro_la_foto": inside(verticale, ASPETTI[("Verticale", "Media")])}
        settle(page, 300)
        indietro(page)
        label(page, "Tondo")
        label(page, "Media")
        avanti(page)
        tondo = inq(page)
        r["forma_tondo"] = {"dopo": tondo, "finestra_dentro_la_foto": inside(tondo, 1.0)}
        settle(page, 300)
        # A framing at the photo's edge on a narrow window is moved in when the window gets wider.
        indietro(page)
        label(page, "Verticale")
        label(page, "Media")
        avanti(page)
        page.click("text=Cambia inquadratura")
        page.evaluate("() => window.__studio.impostaScala(1)")
        drag(page, 4000, 0)  # the photo to the right as far as it goes: the window at the photo's left edge
        bordo = inq(page)
        page.click("text=Va bene così")
        settle(page, 300)
        indietro(page)
        label(page, "Orizzontale")
        label(page, "Media")
        avanti(page)
        largo = inq(page)
        r["bordo_e_poi_finestra_piu_larga"] = {"prima": bordo, "dopo": largo, "spostata_dentro": largo["cx"] > bordo["cx"], "scala_tenuta": largo["scala"] == bordo["scala"], "finestra_dentro_la_foto": inside(largo, ASPETTI[("Orizzontale", "Media")])}
        settle(page, 300)
        # The Q4 thumbnails follow the new shape's crop (a different picture from before).
        avanti(page)
        label(page, "Un animale")
        avanti(page)
        page.wait_for_function("() => document.querySelector('[data-studio]').dataset.miniature === 'pronte'", timeout=120000)
        page.wait_for_timeout(300)
        r["miniature_q4"]["cambiano_con_la_forma"] = page.evaluate("() => [...document.querySelectorAll('.card__campione canvas')].map((c) => c.toDataURL())") != miniature_inquadrate
        indietro(page)
        indietro(page)  # Q2

        # "Cambia foto" resets the framing and reopens it.
        page.set_input_files(".card__file", str(PHOTO))
        frame_photo(page, confirm=False)
        r["cambia_foto"] = {"inquadratura": inq(page), "reimposta": inq(page) == {"cx": 0.5, "cy": 0.5, "scala": 1}, "apre": page.evaluate("() => window.__studio.state().inquadro")}

        # Avanti while framing confirms and moves on.
        drag(page, -90, 0)
        avanti(page)
        page.wait_for_function(f"() => ({STATO[6:]}) === 'pronto'", timeout=120000)
        r["avanti_conferma"] = {"passo": page.evaluate("() => window.__studio.passo()"), "canvas_nascosto": page.evaluate("() => document.querySelector('[data-inquadra]').hidden")}
        r["errori_console"] = errors
        context.close()

        # The same framing in a Q4 thumbnail: a second visitor, centre crop versus framed.
        context, page, errors = open_q2(browser, base, config, "Orizzontale", "Piccola")
        upload(page)
        page.click("text=Va bene così")
        settle(page, 300)
        avanti(page)
        label(page, "Un animale")
        avanti(page)
        page.wait_for_function("() => document.querySelector('[data-studio]').dataset.miniature === 'pronte'", timeout=120000)
        page.wait_for_timeout(300)
        miniature_centro = page.evaluate("() => [...document.querySelectorAll('.card__campione canvas')].map((c) => c.toDataURL())")
        context.close()
        context, page, errors = open_q2(browser, base, config, "Orizzontale", "Piccola")
        upload(page)
        drag(page, -160, 40)
        page.evaluate("() => window.__studio.impostaScala(1.8)")
        page.click("text=Va bene così")
        settle(page, 300)
        avanti(page)
        label(page, "Un animale")
        avanti(page)
        page.wait_for_function("() => document.querySelector('[data-studio]').dataset.miniature === 'pronte'", timeout=120000)
        page.wait_for_timeout(300)
        miniature_inq = page.evaluate("() => [...document.querySelectorAll('.card__campione canvas')].map((c) => c.toDataURL())")
        r["miniature_q4"]["inquadrate_diverse_dal_centro"] = len(miniature_inq) > 0 and all(a != b for a, b in zip(miniature_inq, miniature_centro))

        # The whole journey to the end: a mocked send carries the framing.
        label(page, "Olio")
        settle(page, 300)
        avanti(page)  # Q5
        label(page, "È un regalo")
        page.fill(".card__campo", "Compleanno")
        avanti(page)
        label(page, "Soggiorno")
        avanti(page)
        label(page, "Una data precisa")
        page.fill("input[type=date]", "2030-03-01")
        avanti(page)
        page.type(".card__campo--cap", "01100")
        page.wait_for_timeout(900)
        label(page, "Spedizione in Italia")
        avanti(page)
        avanti(page)
        avanti(page)
        page.wait_for_timeout(800)
        sent = {}
        page.route("**/api/commissione", lambda route: (sent.setdefault("corpo", route.request.post_data_buffer), route.fulfill(status=201, content_type="application/json", body='{"ok":true}')))
        page.click("text=Tieniti il quadro")
        page.fill("input[name=name]", "Test PM")
        page.fill("input[name=email]", "test.pm@example.com")
        page.click("text=Invia la richiesta")
        page.wait_for_function("() => document.querySelector('.card__modulo') === null", timeout=60000)
        corpo = sent.get("corpo", b"")
        dati = None
        marker = b'name="dati"'
        if marker in corpo:
            testo = corpo.split(marker, 1)[1]
            inizio = testo.index(b"{")
            fine = testo.index(b"\r\n--", inizio)
            dati = json.loads(testo[inizio:fine].decode("utf-8"))
        r["invio_simulato"] = {"inquadratura_inviata": dati["risposte"]["inquadratura"] if dati else None, "uguale_a_getRisposte": bool(dati) and dati["risposte"]["inquadratura"] == page.evaluate("() => window.__studio.getRisposte().inquadratura"), "foto_intera_allegata": b'name="foto"' in corpo}
        r["errori_console_giro_completo"] = errors
        context.close()

    if "telefono" in WANT:
        results["telefono"] = {}
        context, page, errors = open_q2(browser, base, PHONE, "Orizzontale", "Grande", has_touch=True, is_mobile=True)
        r = results["telefono"]
        r["canvas_prima_della_foto"] = page.evaluate("() => getComputedStyle(document.querySelector('[data-inquadra]')).display")
        upload(page)
        page.evaluate("() => window.scrollTo(0, 0)")
        cdp = context.new_cdp_session(page)

        def swipe(x, y, dx, dy, steps=14):
            """A one-finger swipe through the browser's own input pipeline (touch events, then scrolling if the page may)."""
            cdp.send("Input.dispatchTouchEvent", {"type": "touchStart", "touchPoints": [{"x": x, "y": y}]})
            for i in range(1, steps + 1):
                cdp.send("Input.dispatchTouchEvent", {"type": "touchMove", "touchPoints": [{"x": x + dx * i / steps, "y": y + dy * i / steps}]})
                page.wait_for_timeout(16)
            cdp.send("Input.dispatchTouchEvent", {"type": "touchEnd", "touchPoints": []})
            page.wait_for_timeout(500)

        b = box(page)
        r["canvas_box"] = b
        antes = page.evaluate("() => scrollY")
        inq_prima = inq(page)
        # Mostly vertical, so a page that could scroll would: it starts on the canvas.
        swipe(b["x"] + b["width"] * 0.7, b["y"] + b["height"] * 0.8, -40, -60)
        r["swipe_sul_canvas"] = {"scrollY_prima": antes, "scrollY_dopo": page.evaluate("() => scrollY"), "pagina_ferma": page.evaluate("() => scrollY") == antes, "foto_mossa": inq(page) != inq_prima, "prima": inq_prima, "dopo": inq(page)}
        card_top = page.locator("[data-card]").bounding_box()["y"] - page.evaluate("() => scrollY")
        antes = page.evaluate("() => scrollY")
        swipe(195, min(card_top + 40, 780), 0, -250)  # starts in the card's top row, below the scene
        r["swipe_nella_card"] = {"scrollY_prima": antes, "scrollY_dopo": page.evaluate("() => scrollY"), "pagina_scorre": page.evaluate("() => scrollY") > antes}
        page.evaluate("() => window.scrollTo(0, 0)")
        page.click("text=Va bene così")
        page.wait_for_timeout(200)
        r["dopo_conferma"] = {"canvas": page.evaluate("() => getComputedStyle(document.querySelector('[data-inquadra]')).display"), "touch_action_nel_resto": page.evaluate("() => getComputedStyle(document.querySelector('[data-scena]')).touchAction")}
        r["errori_console"] = errors
        context.close()

    if "tastiera" in WANT:
        results["tastiera"] = {}
        r = results["tastiera"]
        context, page, errors = open_q2(browser, base, DESKTOP, "Orizzontale", "Piccola")
        # Chosen by the keyboard (a file dialog cannot be driven): the photo goes in, and the canvas takes the focus.
        upload(page)
        info = "() => { const e = document.activeElement; return { tag: e.tagName, area: e.getAttribute('aria-label'), focusVisible: e.matches(':focus-visible'), outline: getComputedStyle(e).outlineStyle + ' ' + getComputedStyle(e).outlineWidth }; }"
        r["dopo_il_caricamento"] = page.evaluate(info)
        # Reached with Tab from the page's top, too.
        page.evaluate("() => { document.activeElement.blur(); window.scrollTo(0, 0); }")
        passi = 0
        for passi in range(1, 60):
            page.keyboard.press("Tab")
            if page.evaluate("() => document.activeElement?.hasAttribute('data-inquadra')"):
                break
        r["tab_fino_al_canvas"] = {"passi": passi, **page.evaluate(info)}
        for tasto in ("ArrowRight", "ArrowRight", "ArrowDown", "+", "+"):
            page.keyboard.press(tasto)
        r["dopo_i_tasti"] = inq(page)
        sequenza = []
        for _ in range(8):
            page.keyboard.press("Tab")
            sequenza.append(page.evaluate("() => { const e = document.activeElement; return (e.type || e.tagName) + ':' + (e.textContent || e.getAttribute('aria-label') || '').trim().slice(0, 40); }"))
            if "Va bene così" in sequenza[-1]:
                break
        r["tab_dopo_il_canvas"] = sequenza
        page.keyboard.press("Enter")
        page.wait_for_timeout(300)
        r["dopo_enter_su_va_bene_cosi"] = {"stato_framing": page.evaluate("() => window.__studio.state().inquadro"), "fuoco": page.evaluate("() => document.activeElement.textContent.trim()")}
        page.keyboard.press("Enter")  # "Cambia inquadratura" again
        page.wait_for_timeout(300)
        r["riapre_con_enter"] = {"stato_framing": page.evaluate("() => window.__studio.state().inquadro"), "fuoco_sul_canvas": page.evaluate("() => document.activeElement.hasAttribute('data-inquadra')")}
        r["errori_console"] = errors
        context.close()

    if "axe" in WANT:
        axe = (ROOT / "node_modules" / "axe-core" / "axe.min.js").read_text(encoding="utf-8")
        results["axe"] = {}
        for config in (DESKTOP, PHONE):
            violazioni = {}
            for nome, forma, aperta in (("aperta-rettangolo", "Orizzontale", True), ("aperta-tondo", "Tondo", True), ("chiusa", "Orizzontale", False)):
                context, page, errors = open_q2(browser, base, config, forma, "Media")
                upload(page)
                if not aperta:
                    page.click("text=Va bene così")
                    settle(page, 300)
                page.evaluate(axe)
                violazioni[nome] = page.evaluate("async () => (await axe.run(document, { resultTypes: ['violations'] })).violations.map((v) => ({ id: v.id, impact: v.impact, nodes: v.nodes.map((n) => n.target.join(' ')).slice(0, 3) }))")
                context.close()
            results["axe"][config["name"]] = violazioni

    if "ridotto" in WANT:
        r = results["ridotto"] = {}
        context, page, errors = open_q2(browser, base, DESKTOP, "Orizzontale", "Piccola", reduced_motion="reduce")
        upload(page)
        r["transizione_del_canvas"] = page.evaluate("() => getComputedStyle(document.querySelector('[data-inquadra]')).transitionDuration")
        antes = inq(page)
        drag(page, -100, 0)
        r["trascinamento_funziona"] = inq(page) != antes
        page.click("text=Va bene così")
        settle(page, 300)
        r["sketch_pronto"] = page.evaluate(STATO)
        r["errori_console"] = errors
        context.close()

    browser.close()

(OUT / "misure.json").write_text(json.dumps(results, indent=2, ensure_ascii=False), encoding="utf-8")
print(json.dumps(results, indent=2, ensure_ascii=False))
