"""Q4's other painting methods (0.5-T3d, D136): keyboard and touch checks, geometry, axe, screenshots.

    npm run build
    python scripts/studio-capture/stile.py [--out DIR]

It serves a finished `dist/` and drives /dimmi-il-tuo-quadro with Playwright; the
"visitor's photo" is the approved A-0.1-01-esterno.png. The `/api/consegna`
answers are mocked with `page.route` (the static server has no endpoint).
Writes the screenshots and `misure.json` (default docs/screenshots/0.5-T3d).
Exits non-zero when a check fails. Needs the Python packages of common.py and
`npm ci` (axe-core).
"""

import io
import json
import sys
from pathlib import Path

from PIL import Image
from playwright.sync_api import sync_playwright

from common import DESKTOP, DIST, PHONE, PHONE_SMALL, PHOTO, ROOT, frame_photo, open_studio, serve

sys.stdout.reconfigure(encoding="utf-8")
args = sys.argv[1:]
OUT = ROOT / "docs" / "screenshots" / "0.5-T3d"
if "--out" in args:
    OUT = Path(args[args.index("--out") + 1])
OUT.mkdir(parents=True, exist_ok=True)

STATO = "document.querySelector('[data-studio]').dataset.stato"
checks = []
axe_results = {}


def check(name, ok, detail=""):
    checks.append({"check": name, "ok": bool(ok), "detail": str(detail)})
    print(("PASS " if ok else "FAIL ") + name + (f"  [{detail}]" if detail else ""))


def is_phone(config):
    return config["width"] <= 760


def label(page, text):
    page.locator(".card__scelta", has_text=text).first.click()


def avanti(page):
    page.click("text=Avanti")
    page.wait_for_timeout(250)


def settle(page, extra=500):
    page.wait_for_timeout(400)
    page.wait_for_function(f"() => {STATO} === 'pronto'", timeout=120000)
    page.wait_for_timeout(extra)


def mock_consegna(page):
    def handle(route):
        body = json.loads(route.request.post_data or "{}")
        if body.get("cap") == "01100":
            route.fulfill(status=200, content_type="application/json", body=json.dumps({"ok": True, "comune": "Viterbo", "entro": True}))
        else:
            route.fallback()

    page.route("**/api/consegna", handle)


def to_top(page):
    page.evaluate("() => window.scrollTo(0, 0)")
    page.wait_for_timeout(200)


def to_card(page):
    page.evaluate("() => { const c = document.querySelector('[data-card]'); window.scrollTo(0, c.getBoundingClientRect().top + window.scrollY); }")
    page.wait_for_timeout(200)


def shot(page, config, name):
    """Desktop: one shot. Phones: the page top and scrolled to the card. 360 px is checked, not shot."""
    if config is PHONE_SMALL:
        return
    if not is_phone(config):
        page.screenshot(path=str(OUT / f"{name}-{config['name']}.jpg"), type="jpeg", quality=82)
        return
    to_top(page)
    page.screenshot(path=str(OUT / f"{name}-{config['name']}-pagina.jpg"), type="jpeg", quality=82)
    to_card(page)
    page.screenshot(path=str(OUT / f"{name}-{config['name']}-card.jpg"), type="jpeg", quality=82)
    to_top(page)


def to_q4(page, config):
    page.click("text=Continua il percorso")
    label(page, "Orizzontale")
    label(page, "Piccola")
    avanti(page)  # Q2
    page.set_input_files(".card__file", str(PHOTO))
    frame_photo(page)
    settle(page)
    avanti(page)  # Q3
    label(page, "Un animale")
    avanti(page)  # Q4
    page.wait_for_function("() => document.querySelector('[data-studio]').dataset.miniature === 'pronte'", timeout=120000)


def saturation(page):
    """Mean |R-G| + |G-B| of the canvas as shown (the CSS filter included), 0 for a grey picture."""
    png = page.locator("[data-dipinto]").screenshot()
    image = Image.open(io.BytesIO(png)).convert("RGB")
    pixels = image.resize((64, 64)).tobytes()
    triples = [pixels[i : i + 3] for i in range(0, len(pixels), 3)]
    return sum(abs(r - g) + abs(g - b) for r, g, b in triples) / len(triples)


def state(page):
    return page.evaluate("() => window.__studio.state()")


def risposte(page):
    return page.evaluate("() => window.__studio.getRisposte()")


def combo(page):
    return page.locator(".card__campo--combo")


def rect(page, selector):
    return page.evaluate(
        "(s) => { const r = document.querySelector(s).getBoundingClientRect(); return { x: r.x + scrollX, y: r.y + scrollY, width: r.width, height: r.height }; }",
        selector,
    )


def overlap(a, b):
    return not (a["x"] + a["width"] <= b["x"] or b["x"] + b["width"] <= a["x"] or a["y"] + a["height"] <= b["y"] or b["y"] + b["height"] <= a["y"])


axe_source = (ROOT / "node_modules" / "axe-core" / "axe.min.js").read_text(encoding="utf-8")


def axe(page, name, config):
    page.evaluate(axe_source)
    found = page.evaluate(
        "async () => (await axe.run(document, { resultTypes: ['violations'] })).violations.map((v) => ({ id: v.id, impact: v.impact, nodes: v.nodes.map((n) => n.target.join(' ')).slice(0, 3) }))"
    )
    axe_results.setdefault(config["name"], {})[name] = found
    check(f"axe {config['name']} {name}: no violations", not found, found)


with serve(DIST) as base, sync_playwright() as p:
    browser = p.chromium.launch()

    for config in (DESKTOP, PHONE, PHONE_SMALL):
        tag = config["name"]
        touch = {"has_touch": True} if is_phone(config) else {}
        context, page, errors = open_studio(browser, base, config, **touch)
        mock_consegna(page)
        to_q4(page, config)

        # --- The cards: four, three thumbnails, no Tempera -----------------------------
        cards = page.locator(".card__scelte--carte .card__scelta")
        check(f"{tag} Q4 shows four cards", cards.count() == 4, cards.all_inner_texts())
        check(f"{tag} no Tempera card", not any("Tempera" in t for t in cards.all_inner_texts()))
        check(f"{tag} three thumbnails", page.locator(".card__campione").count() == 3)

        # --- Combobox semantics --------------------------------------------------------
        box = combo(page)
        check(f"{tag} combobox attributes", all(box.get_attribute(a) is not None for a in ("role", "aria-autocomplete", "aria-expanded", "aria-controls")) and box.get_attribute("role") == "combobox" and box.get_attribute("aria-autocomplete") == "list", box.get_attribute("aria-controls"))
        check(f"{tag} the label and the hint are there", "stile preciso" in page.locator(".card__altra label").inner_text() and "Il soggetto resta la tua foto" in page.locator(".card__aiuto").inner_text())
        axe(page, "q4-lista-chiusa", config)

        # --- Keyboard only: Olio, type carb, Down, Enter --------------------------------
        label(page, "Olio")
        settle(page)
        colore_olio = saturation(page)
        box.focus()
        page.keyboard.type("carb")
        page.wait_for_timeout(150)
        check(f"{tag} list open after typing", box.get_attribute("aria-expanded") == "true" and page.locator("#" + box.get_attribute("aria-controls")).is_visible())
        check(f"{tag} one suggestion: Carboncino", page.locator('.card__suggerimenti [role="option"]').all_inner_texts() == ["Carboncino"])
        check(f"{tag} nothing is active before an arrow key", box.get_attribute("aria-activedescendant") is None)
        page.keyboard.press("ArrowDown")
        active = box.get_attribute("aria-activedescendant")
        check(f"{tag} Down activates the first option", active is not None and page.locator("#" + active).inner_text() == "Carboncino")
        page.keyboard.press("Enter")
        settle(page)
        r = risposte(page)
        check(f"{tag} chip: Stile: Carboncino", page.locator(".card__chip-testo").inner_text() == "Stile: Carboncino", page.locator(".card__chip-testo").inner_text())
        check(f"{tag} Olio is deselected", not page.locator(".card__scelta input:checked").count())
        check(f"{tag} answers: tecnica altra + tecnicaAltra", r["tecnica"] == "altra" and r["tecnicaAltra"] == "carboncino", (r["tecnica"], r["tecnicaAltra"]))
        check(f"{tag} the list is closed and the field emptied", box.get_attribute("aria-expanded") == "false" and box.input_value() == "")
        s = state(page)
        check(f"{tag} the easel is told: grigio", s["tono"] == "grigio" and s["tecnica"] == "altra", s)
        check(f"{tag} canvas filter is grayscale(1)", page.evaluate("() => document.querySelector('[data-dipinto]').style.filter") == "grayscale(1)")
        grigio = saturation(page)
        check(f"{tag} the canvas shown is grey (colour spread under 5, against {colore_olio:.0f} for Olio)", grigio < 5 and grigio < colore_olio / 10, f"olio {colore_olio:.1f} → carboncino {grigio:.1f}")
        if not is_phone(config):
            visibile = page.evaluate(
                "() => { const c = document.querySelector('[data-corpo]').getBoundingClientRect(); const n = document.querySelector('.card__nota--altra').getBoundingClientRect(); return n.top >= c.top - 1 && n.bottom <= c.bottom + 1; }"
            )
            check(f"{tag} the note under the chip is in view", visibile)
        check(f"{tag} the note reads 100 €", "aggiunge 100 € al prezzo indicativo" in page.locator(".card__nota--altra").inner_text(), page.locator(".card__nota--altra").inner_text())
        check(f"{tag} the easel price: 150 + 100", "250 €" in page.locator("[data-prezzo]").inner_text(), page.locator("[data-prezzo]").inner_text())
        check(f"{tag} Avanti is on", page.locator(".card__bottone--primario").is_enabled())
        axe(page, "q4-scelto", config)
        shot(page, config, "q4-carboncino")

        # --- A card removes the chip ----------------------------------------------------
        label(page, "Acrilico")
        settle(page)
        r = risposte(page)
        check(f"{tag} choosing Acrilico removes the chip", page.locator(".card__chip").count() == 0 and r["tecnica"] == "acrilico" and r["tecnicaAltra"] is None, r["tecnica"])
        check(f"{tag} and the grey filter", page.evaluate("() => document.querySelector('[data-dipinto]').style.filter") == "")

        # --- Escape closes ---------------------------------------------------------------
        box.focus()
        page.keyboard.type("a")
        page.wait_for_timeout(150)
        n = page.locator('.card__suggerimenti [role="option"]').count()
        check(f"{tag} up to 8 suggestions", 1 <= n <= 8, n)
        if not is_phone(config):
            dentro = page.evaluate(
                "() => { const c = document.querySelector('[data-corpo]').getBoundingClientRect(); const i = document.querySelector('.card__campo--combo').getBoundingClientRect(); const o = document.querySelector('.card__suggerimento').getBoundingClientRect(); return i.top >= c.top - 1 && o.bottom <= c.bottom + 1; }"
            )
            check(f"{tag} the field and the first suggestion are in view inside the card", dentro)
        shot(page, config, "q4-lista-aperta")
        # the open list never covers the canvas
        lista = rect(page, ".card__suggerimenti")
        tela = rect(page, "[data-tela]")
        check(f"{tag} the open list does not cover the canvas", not overlap(lista, tela), {"lista": lista, "tela": tela})
        foto = rect(page, "[data-foto]")
        check(f"{tag} nor the pegged photo", not overlap(lista, foto))
        check(f"{tag} suggestions are at least 44 px tall", min(page.evaluate("() => [...document.querySelectorAll('.card__suggerimento')].map((o) => o.getBoundingClientRect().height)")) >= 44)
        axe(page, "q4-lista-aperta", config)
        page.keyboard.press("ArrowDown")
        page.keyboard.press("ArrowUp")
        page.keyboard.press("Escape")
        check(f"{tag} Escape closes the list", box.get_attribute("aria-expanded") == "false" and not page.locator(".card__suggerimenti").is_visible())
        check(f"{tag} and the studio stays where it is", page.evaluate("() => document.querySelector('[data-studio]').dataset.passo") == "q4")

        # --- No match, blur discard ------------------------------------------------------
        box.fill("")
        box.focus()
        page.keyboard.type("picasso")
        page.wait_for_timeout(150)
        texts = page.locator('.card__suggerimenti [role="option"]').all_inner_texts()
        check(f"{tag} no match: one line, not selectable", len(texts) == 1 and texts[0].startswith("Non lo trovo") and page.locator('.card__suggerimenti [aria-disabled="true"]').count() == 1, texts)
        page.locator(".card__suggerimento--nessuno").click(force=True)
        check(f"{tag} clicking that line chooses nothing", risposte(page)["tecnicaAltra"] is None)
        page.keyboard.press("ArrowDown")
        check(f"{tag} Down on it activates nothing", box.get_attribute("aria-activedescendant") is None)
        page.locator("h2.card__titolo").click()
        page.wait_for_timeout(200)
        check(f"{tag} unmatched text is discarded on blur", box.input_value() == "" and box.get_attribute("aria-expanded") == "false")

        # --- Avanti off with no card and no method ----------------------------------------
        box.focus()
        page.keyboard.type("seppia")
        page.keyboard.press("ArrowDown")
        page.keyboard.press("Enter")
        settle(page)
        check(f"{tag} Seppia: sepia filter", page.evaluate("() => document.querySelector('[data-dipinto]').style.filter") == "sepia(1)")
        page.get_by_role("button", name="Togli lo stile").click()
        page.wait_for_timeout(300)
        r = risposte(page)
        check(f"{tag} Togli lo stile: nothing chosen, Avanti off", r["tecnica"] is None and r["tecnicaAltra"] is None and page.locator(".card__bottone--primario").is_disabled())
        check(f"{tag} and the focus is back in the field", page.evaluate("() => document.activeElement.className.includes('card__campo--combo')"))

        # --- Choosing by pointer (a tap on the phone) -------------------------------------
        box.focus()
        page.keyboard.type("temp")
        option = page.locator('.card__suggerimenti [role="option"]').first
        check(f"{tag} Tempera is the first suggestion", option.inner_text() == "Tempera")
        if is_phone(config):
            option.tap()
        else:
            option.click()
        page.wait_for_timeout(300)
        r = risposte(page)
        check(f"{tag} a {'tap' if is_phone(config) else 'click'} selects", r["tecnica"] == "altra" and r["tecnicaAltra"] == "tempera", r["tecnicaAltra"])
        settle(page)
        check(f"{tag} Tempera paints in the engine's tempera mode, no tone", state(page)["tono"] is None and page.evaluate("() => document.querySelector('[data-dipinto]').style.filter") == "")
        check(f"{tag} the easel price: 150 + 100 for Tempera too", "250 €" in page.locator("[data-prezzo]").inner_text())

        # --- Carboncino again, then the rest of the journey ---------------------------------
        box.focus()
        page.keyboard.type("carboncino")
        page.keyboard.press("ArrowDown")
        page.keyboard.press("Enter")
        settle(page)
        avanti(page)  # Q5
        r = risposte(page)
        check(f"{tag} later stages keep the tone", state(page)["tono"] == "grigio" and page.evaluate("() => document.querySelector('[data-dipinto]').style.filter") == "grayscale(1)")
        page.click("text=Indietro")
        page.wait_for_timeout(400)
        check(f"{tag} Indietro restores the chip", page.locator(".card__chip-testo").inner_text() == "Stile: Carboncino" and page.locator(".card__scelta input:checked").count() == 0)
        check(f"{tag} and the easel's look", state(page)["tono"] == "grigio")
        r = risposte(page)
        check(f"{tag} getRisposte holds both keys", r["tecnica"] == "altra" and r["tecnicaAltra"] == "carboncino")
        avanti(page)  # Q5
        label(page, "Per me")
        avanti(page)
        label(page, "Soggiorno")
        avanti(page)
        label(page, "Non ho fretta")
        avanti(page)  # Q8
        page.fill(".card__campo--cap", "")
        page.type(".card__campo--cap", "01100")
        page.wait_for_timeout(900)
        text_q8 = page.locator(".card__opzioni").inner_text()
        check(f"{tag} Q8 reads 30 km", "30 km" in text_q8, text_q8[:160])
        check(f"{tag} Q8 credits Istat", "Confini comunali: Istat (CC BY 4.0)" in page.locator(".card__crediti").inner_text(), page.locator(".card__crediti").inner_text())
        label(page, "Consegna a mano")
        avanti(page)  # Q9
        page.wait_for_timeout(600)
        prezzi = page.locator(".card__prezzi").first.inner_text()
        check(f"{tag} Q9: Tecnica · Carboncino + 100 €", "Tecnica · Carboncino" in prezzi and "+ 100 €" in prezzi, prezzi)
        check(f"{tag} Q9: total 250 €", "250 €" in page.locator(".card__prezzi--totale").inner_text())
        shot(page, config, "q9-carboncino")

        check(f"{tag} no page errors", not errors, errors)
        context.close()

    browser.close()

(OUT / "misure.json").write_text(json.dumps({"checks": checks, "axe": axe_results}, indent=2, ensure_ascii=False), encoding="utf-8")
failed = [c for c in checks if not c["ok"]]
print(f"\n{len(checks) - len(failed)} passed, {len(failed)} failed")
sys.exit(1 if failed else 0)
