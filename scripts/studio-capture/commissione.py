"""Checks and screenshots of the end card's send form (0.5-T4).

    npm run build
    python scripts/studio-capture/commissione.py                     # everything
    python scripts/studio-capture/commissione.py flusso rete foto    # some of it

    modes:  flusso    "Tieniti il quadro" -> form -> "Invia la richiesta" -> thanks, with
                      /api/commissione mocked; 400 (dati and foto), 429, 503 and a network
                      error each show their text and keep the form filled; screenshots on
                      1440x900 and 390x844; what the request carried (the multipart body)
            rete      every request of the page, before and after "Invia la richiesta"
            tastiera  keyboard only: open, fill, send, "Indietro"; where the focus lands
            axe       axe-core on the end card, the form (with field errors) and the thanks
            foto      the real browser re-encoding of a 4000x3000 JPEG with EXIF and GPS

            esci      (0.5-T5) the end zoom, "Esci" and a sent request saving the preview in the
                      browser, the hall with the painting on the easel (rectangular and tondo),
                      "Togli il quadro", a failing save, reduced motion, the network (no image
                      data leaves the browser), axe on the hall; screenshots in --out

    options: --dist DIR   serve this build instead of dist/
             --out DIR    write here (default docs/screenshots/0.5-T4; misure.json too)

It serves a finished `dist/` and drives /dimmi-il-tuo-quadro with Playwright; the
"visitor's photo" is the approved A-0.1-01-esterno.png (and, for `foto`, a generated
noise picture), never a person. /api/consegna and /api/commissione are mocked with
`page.route`: the static server has neither. Needs the Python packages of common.py
and `npm ci` (axe-core).
"""

import base64
import json
import sys
import tempfile
from email.parser import BytesParser
from email.policy import HTTP
from pathlib import Path

from playwright.sync_api import sync_playwright

from common import DESKTOP, DIST, PHONE, PHONE_SMALL, PHOTO, ROOT, frame_photo, open_studio, serve

args = sys.argv[1:]


def option(name, default):
    if name in args:
        i = args.index(name)
        value = args[i + 1]
        del args[i : i + 2]
        return value
    return default


DIST_DIR = Path(option("--dist", str(DIST)))
OUT = Path(option("--out", str(ROOT / "docs" / "screenshots" / "0.5-T4")))
OUT.mkdir(parents=True, exist_ok=True)
WANT = set(args) or {"flusso", "rete", "tastiera", "axe", "foto", "esci"}
results = {}

STATO = "() => document.querySelector('[data-studio]').dataset.stato"
TITOLO_FOCUS = "() => { const e = document.activeElement; return e ? { tag: e.tagName, classe: e.className, testo: (e.textContent || '').trim().slice(0, 80) } : null; }"


# --- The journey ------------------------------------------------------------------------------


def label(page, text):
    page.locator(".card__scelta", has_text=text).first.click()


def avanti(page):
    page.click("text=Avanti")
    page.wait_for_timeout(250)


def settle(page, extra=600):
    page.wait_for_timeout(450)
    page.wait_for_function(f"() => ({STATO[6:]}) === 'pronto'", timeout=120000)
    page.wait_for_timeout(extra)


def mock_consegna(page):
    """/api/consegna: 01100 is within the hand-delivery limit, as in the real data."""

    def handle(route):
        cap = json.loads(route.request.post_data or "{}").get("cap")
        if cap == "01100":
            route.fulfill(status=200, content_type="application/json", body=json.dumps({"ok": True, "comune": "Bagnaia", "entro": True}))
        else:
            route.fulfill(status=400, content_type="application/json", body=json.dumps({"ok": False, "errore": "cap"}))

    page.route("**/api/consegna", handle)


class Commissione:
    """/api/commissione as a test double: answers by `modo`, remembers what it was sent."""

    RISPOSTE = {
        "ok": (201, {"ok": True}),
        "dati": (400, {"ok": False, "errore": "dati", "campi": ["email"]}),
        "foto": (400, {"ok": False, "errore": "foto"}),
        "troppi": (429, {"ok": False, "errore": "troppi"}),
        "nondisponibile": (503, {"ok": False, "errore": "nondisponibile"}),
    }

    def __init__(self, page):
        self.modo = "ok"
        self.ricevute = []
        self.trattenute = []
        page.route("**/api/commissione", self.handle)

    def handle(self, route):
        richiesta = route.request
        self.ricevute.append({"metodo": richiesta.method, "tipo": richiesta.headers.get("content-type", ""), "corpo": richiesta.post_data_buffer})
        if self.modo == "rete":
            route.abort()
        elif self.modo == "trattieni":
            self.trattenute.append(route)
        else:
            status, body = self.RISPOSTE[self.modo]
            route.fulfill(status=status, content_type="application/json", body=json.dumps(body))

    def rilascia(self):
        for route in self.trattenute:
            route.fulfill(status=201, content_type="application/json", body=json.dumps({"ok": True}))
        self.trattenute.clear()


def parse_multipart(tipo, corpo):
    messaggio = BytesParser(policy=HTTP).parsebytes(b"Content-Type: " + tipo.encode() + b"\r\n\r\n" + corpo)
    parti = {}
    for parte in messaggio.iter_parts():
        parti[parte.get_param("name", header="content-disposition")] = parte
    return parti


def jpeg_segments(buf):
    """[(marker, start, length)] up to the start of the scan."""
    assert buf[:2] == b"\xff\xd8", "not a JPEG"
    out = []
    i = 2
    while i < len(buf):
        assert buf[i] == 0xFF
        marker = buf[i + 1]
        if marker == 0xDA:
            break
        length = int.from_bytes(buf[i + 2 : i + 4], "big")
        out.append((marker, i + 4, length))
        i += 2 + length
    return out


def jpeg_info(buf):
    segments = jpeg_segments(buf)
    sof = next(s for s in segments if s[0] in (0xC0, 0xC1, 0xC2))
    start = sof[1]
    return {
        "bytes": len(buf),
        "height": int.from_bytes(buf[start + 1 : start + 3], "big"),
        "width": int.from_bytes(buf[start + 3 : start + 5], "big"),
        "exif": any(m == 0xE1 and buf[s : s + 4] == b"Exif" for m, s, _ in segments),
        "xmp": any(m == 0xE1 and buf[s : s + 28].startswith(b"http://ns.adobe.com/xap/1.0/") for m, s, _ in segments),
        "markers": sorted({f"FF{m:02X}" for m, _, _ in segments}),
    }


def run_to_end(page, forma="Orizzontale", misura="Piccola"):
    """Q1 -> the end card, as a visitor, with the approved test picture."""
    page.click("text=Continua il percorso")
    label(page, forma)
    label(page, misura)
    avanti(page)  # Q2
    page.set_input_files(".card__file", str(PHOTO))
    frame_photo(page)
    settle(page)
    avanti(page)  # Q3
    label(page, "Un animale")
    avanti(page)  # Q4
    page.wait_for_function("() => document.querySelector('[data-studio]').dataset.miniature === 'pronte'", timeout=120000)
    label(page, "Olio")
    settle(page)
    avanti(page)  # Q5
    label(page, "È un regalo")
    page.fill(".card__campo", "Compleanno")
    avanti(page)  # Q6
    label(page, "Soggiorno")
    avanti(page)  # Q7
    label(page, "Una data precisa")
    page.fill("input[type=date]", "2030-03-01")
    avanti(page)  # Q8
    page.type(".card__campo--cap", "01100")
    page.wait_for_timeout(900)
    label(page, "Spedizione in Italia")
    avanti(page)  # Q9
    avanti(page)  # Q10
    page.fill("textarea", "Il mio gatto si chiama Briciola.")
    avanti(page)  # fine
    page.wait_for_timeout(1200)


def is_phone(config):
    return config["width"] <= 760


def to_card(page):
    page.evaluate("() => { const c = document.querySelector('[data-card]'); window.scrollTo(0, c.getBoundingClientRect().top + window.scrollY); }")
    page.wait_for_timeout(200)


def to_top(page):
    page.evaluate("() => window.scrollTo(0, 0)")
    page.wait_for_timeout(200)


def shot(page, config, name):
    """Desktop: one shot. Phones: the page top and scrolled to the card."""
    if not is_phone(config):
        page.screenshot(path=str(OUT / f"{name}-{config['name']}.jpg"), type="jpeg", quality=82)
        return
    for position, move in (("pagina", to_top), ("card", to_card)):
        move(page)
        page.screenshot(path=str(OUT / f"{name}-{config['name']}-{position}.jpg"), type="jpeg", quality=82)
    to_top(page)


def shot_sala(page, config, name):
    """The hall is one screen on every device (no card to scroll to)."""
    page.screenshot(path=str(OUT / f"{name}-{config['name']}.jpg"), type="jpeg", quality=82)


def open_end(browser, base, config):
    context, page, errors = open_studio(browser, base, config)
    mock_consegna(page)
    double = Commissione(page)
    log = []
    page.on("request", lambda r: log.append(f"{r.method} {r.url.replace(base, '')}") if "/_astro/" not in r.url and not r.url.endswith((".webp", ".avif", ".png", ".jpg", ".woff2", ".svg", ".ico")) else None)
    run_to_end(page, *(("Verticale", "Grande") if is_phone(config) else ("Orizzontale", "Piccola")))
    return context, page, errors, double, log


def fill_form(page, name="Test PM", email="test.pm@example.com"):
    page.fill("input[name=name]", name)
    page.fill("input[name=email]", email)


def form_state(page):
    return page.evaluate(
        """() => ({
          nome: document.querySelector('input[name=name]')?.value ?? null,
          email: document.querySelector('input[name=email]')?.value ?? null,
          esito: (() => { const e = document.querySelector('.card__esito-invio'); return e && !e.hidden ? e.textContent.trim() : null; })(),
          bottone: (() => { const b = document.querySelector('[data-card] button[type=submit]'); return b ? { testo: b.textContent.trim(), disabilitato: b.disabled } : null; })(),
          titolo: document.querySelector('.card__titolo')?.textContent.trim() ?? null,
        })"""
    )


COPY = {
    "ok": "Grazie! Ho ricevuto la tua richiesta: ti risponderò via email.",
    "errore": "Non sono riuscita a ricevere la richiesta. Riprova tra poco.",
    "troppi": "Hai già mandato qualche richiesta: riprova tra qualche minuto.",
    "foto": "Non riesco a preparare la tua foto. Torna alla domanda 2 e prova con un'altra.",
}

with serve(DIST_DIR) as base, sync_playwright() as p:
    browser = p.chromium.launch()

    if "flusso" in WANT:
        results["flusso"] = {}
        for config in (DESKTOP, PHONE, PHONE_SMALL):
            nome = config["name"]
            run = {}
            context, page, errors, double, log = open_end(browser, base, config)
            principale = config in (DESKTOP, PHONE)
            if principale:
                shot(page, config, "fine")
            run["fine_bottoni"] = page.evaluate("() => [...document.querySelectorAll('[data-piede] button')].map((b) => b.textContent.trim())")
            page.click("text=Tieniti il quadro")
            page.wait_for_timeout(250)
            run["form_focus"] = page.evaluate(TITOLO_FOCUS)
            run["form_titolo"] = page.locator(".card__titolo").inner_text()
            run["form_privacy"] = page.locator(".card__modulo .card__nota").inner_text()
            run["form_campi_visibili"] = page.evaluate("() => [...document.querySelectorAll('.card__modulo input')].filter((i) => i.offsetParent !== null && i.getBoundingClientRect().width > 2).map((i) => i.name)")
            run["rete_prima_dell_invio"] = list(log)
            if principale:
                fill_form(page)
                shot(page, config, "form")

            # Indietro goes back to the end card, and the form comes back empty.
            page.click("text=Indietro")
            page.wait_for_timeout(200)
            run["indietro_torna_alla_fine"] = page.locator(".card__titolo").inner_text()
            page.click("text=Tieniti il quadro")
            page.wait_for_timeout(200)

            # Field errors, nothing sent.
            fill_form(page, name="", email="non-un-indirizzo")
            page.click("text=Invia la richiesta")
            page.wait_for_timeout(200)
            run["errori_di_campo"] = page.evaluate("() => [...document.querySelectorAll('.card__riga-campo .card__errore')].filter((e) => !e.hidden).map((e) => e.textContent.trim())")
            run["errori_di_campo_inviate"] = len(double.ricevute)
            page.fill("input[name=name]", "Test PM")
            page.click("text=Invia la richiesta")
            page.wait_for_timeout(200)
            run["errore_email_solo"] = page.evaluate("() => [...document.querySelectorAll('.card__riga-campo .card__errore')].filter((e) => !e.hidden).map((e) => e.textContent.trim())")
            run["errore_email_focus"] = page.evaluate("() => document.activeElement?.name ?? null")

            # Each failure keeps the form and shows its text.
            fill_form(page)
            run["fallimenti"] = {}
            for modo, atteso, tag in (("dati", COPY["errore"], "400-dati"), ("foto", COPY["foto"], "400-foto"), ("troppi", COPY["troppi"], "429"), ("nondisponibile", COPY["errore"], "503"), ("rete", COPY["errore"], "rete")):
                double.modo = modo
                page.click("text=Invia la richiesta")
                page.wait_for_function("() => { const e = document.querySelector('.card__esito-invio'); return e && !e.hidden; }", timeout=30000)
                stato = form_state(page)
                run["fallimenti"][tag] = {"testo_ok": stato["esito"] == atteso, "testo": stato["esito"], "form_tenuto": stato["nome"] == "Test PM" and stato["email"] == "test.pm@example.com", "bottone": stato["bottone"]}
                if principale and tag == "429":
                    shot(page, config, "errore")
            run["richieste_dopo_i_fallimenti"] = len(double.ricevute) - run["errori_di_campo_inviate"]

            # Sending: the request is held, so the button's state can be seen.
            double.modo = "trattieni"
            double.ricevute.clear()
            page.click("text=Invia la richiesta")
            page.wait_for_function("() => document.querySelector('[data-card] button[type=submit]')?.disabled === true", timeout=30000)
            page.wait_for_function("() => true")
            while not double.trattenute:
                page.wait_for_timeout(100)
            run["invio_in_corso"] = form_state(page)["bottone"]
            run["invio_aria_busy"] = page.get_attribute(".card__modulo", "aria-busy")
            if principale:
                shot(page, config, "invio")
            double.rilascia()
            page.wait_for_function("() => document.querySelector('.card__modulo') === null", timeout=30000)
            page.wait_for_timeout(250)
            run["ok_titolo"] = page.locator(".card__titolo").inner_text()
            run["ok_testo_ok"] = run["ok_titolo"] == COPY["ok"]
            run["ok_focus"] = page.evaluate(TITOLO_FOCUS)
            if principale:
                shot(page, config, "ok")

            # What the request carried.
            richiesta = double.ricevute[0]
            parti = parse_multipart(richiesta["tipo"], richiesta["corpo"])
            dati = json.loads(parti["dati"].get_content() if hasattr(parti["dati"], "get_content") else parti["dati"].get_payload(decode=True))
            foto = parti["foto"].get_payload(decode=True)
            run["richiesta"] = {
                "metodo": richiesta["metodo"],
                "tipo": richiesta["tipo"].split(";")[0],
                "chiavi_dati": sorted(dati),
                "name": dati["name"],
                "email": dati["email"],
                "website": dati["website"],
                "started_at_ok": isinstance(dati["started_at"], int),
                "risposte": {k: dati["risposte"][k] for k in ("forma", "misura", "tecnica", "perChi", "occasione", "dove", "quando", "data", "cap", "consegna", "estero", "altro")},
                "foto": jpeg_info(foto),
                "foto_mime": parti["foto"].get_content_type(),
            }
            run["errori_della_pagina"] = errors
            results["flusso"][nome] = run
            context.close()

    if "rete" in WANT:
        results["rete"] = {}
        for config in (DESKTOP, PHONE):
            context, page, errors, double, log = open_end(browser, base, config)
            prima = list(log)
            page.click("text=Tieniti il quadro")
            fill_form(page)
            dopo_form = list(log)
            page.click("text=Invia la richiesta")
            page.wait_for_function("() => document.querySelector('.card__modulo') === null", timeout=30000)
            results["rete"][config["name"]] = {"prima_di_Tieniti": prima, "con_il_form_aperto_e_compilato": dopo_form, "dopo_l_invio": list(log)[len(dopo_form) :]}
            context.close()

    if "tastiera" in WANT:
        results["tastiera"] = {}
        for config in (DESKTOP, PHONE):
            run = {}
            context, page, errors, double, log = open_end(browser, base, config)
            run["fine_focus"] = page.evaluate(TITOLO_FOCUS)
            # Title -> Indietro -> Tieniti il quadro -> Enter
            page.keyboard.press("Tab")
            run["tab1"] = page.evaluate(TITOLO_FOCUS)
            page.keyboard.press("Tab")
            run["tab2"] = page.evaluate(TITOLO_FOCUS)
            page.keyboard.press("Enter")
            page.wait_for_timeout(250)
            run["dopo_enter_focus"] = page.evaluate(TITOLO_FOCUS)
            page.keyboard.press("Tab")
            run["campo1"] = page.evaluate("() => document.activeElement?.name ?? null")
            page.keyboard.type("Test PM")
            page.keyboard.press("Tab")
            run["campo2"] = page.evaluate("() => document.activeElement?.name ?? null")
            page.keyboard.type("test.pm@example.com")
            page.keyboard.press("Tab")
            run["dopo_email_tab"] = page.evaluate(TITOLO_FOCUS)  # the honeypot is skipped: Indietro
            page.keyboard.press("Tab")
            run["poi_tab"] = page.evaluate(TITOLO_FOCUS)  # Invia la richiesta
            page.keyboard.press("Enter")
            page.wait_for_function("() => document.querySelector('.card__modulo') === null", timeout=30000)
            page.wait_for_timeout(250)
            run["dopo_invio_focus"] = page.evaluate(TITOLO_FOCUS)
            run["invio_con_tastiera_richieste"] = len(double.ricevute)
            context.close()

            # Indietro by keyboard, and Enter in the email field sends.
            context, page, errors, double, log = open_end(browser, base, config)
            page.keyboard.press("Tab")
            page.keyboard.press("Tab")
            page.keyboard.press("Enter")
            page.wait_for_timeout(200)
            page.keyboard.press("Tab")
            page.keyboard.press("Tab")
            page.keyboard.press("Tab")
            run["indietro_raggiunto"] = page.evaluate(TITOLO_FOCUS)
            page.keyboard.press("Enter")
            page.wait_for_timeout(200)
            run["indietro_dopo_enter_focus"] = page.evaluate(TITOLO_FOCUS)
            page.keyboard.press("Tab")
            page.keyboard.press("Tab")
            page.keyboard.press("Enter")
            page.wait_for_timeout(200)
            page.keyboard.press("Tab")
            page.keyboard.type("Test PM")
            page.keyboard.press("Tab")
            page.keyboard.type("test.pm@example.com")
            page.keyboard.press("Enter")  # implicit submission from the email field
            page.wait_for_function("() => document.querySelector('.card__modulo') === null", timeout=30000)
            run["enter_nel_campo_invia"] = len(double.ricevute) == 1
            results["tastiera"][config["name"]] = run
            context.close()

    if "axe" in WANT:
        axe = (ROOT / "node_modules" / "axe-core" / "axe.min.js").read_text(encoding="utf-8")
        results["axe"] = {}
        for config in (DESKTOP, PHONE, PHONE_SMALL):
            context, page, errors, double, log = open_end(browser, base, config)
            violazioni = {}

            def scan(name):
                page.evaluate(axe)
                violazioni[name] = page.evaluate("async () => (await axe.run(document, { resultTypes: ['violations'] })).violations.map((v) => ({ id: v.id, impact: v.impact, nodes: v.nodes.map((n) => n.target.join(' ')).slice(0, 3) }))")

            scan("fine")
            page.click("text=Tieniti il quadro")
            page.wait_for_timeout(250)
            scan("form")
            page.click("text=Invia la richiesta")
            page.wait_for_timeout(250)
            scan("form-con-errori")
            fill_form(page)
            double.modo = "troppi"
            page.click("text=Invia la richiesta")
            page.wait_for_function("() => { const e = document.querySelector('.card__esito-invio'); return e && !e.hidden; }", timeout=30000)
            scan("form-errore-invio")
            double.modo = "ok"
            page.click("text=Invia la richiesta")
            page.wait_for_function("() => document.querySelector('.card__modulo') === null", timeout=30000)
            page.wait_for_timeout(250)
            scan("inviato")
            results["axe"][config["name"]] = violazioni
            context.close()

    if "foto" in WANT:
        from PIL import Image
        import numpy as np

        sorgente = Path(tempfile.mkdtemp(prefix="foto-prova-")) / "rumore-4000x3000.jpg"
        rumore = np.random.default_rng(7).integers(0, 256, (3000, 4000, 3), dtype=np.uint8)
        exif = Image.Exif()
        exif[0x010E] = "Casa di Maria, via Roma 1"  # ImageDescription
        exif[0x0112] = 6  # Orientation: the picture is shown rotated by 90 degrees
        gps = exif.get_ifd(0x8825)
        gps[1] = "N"
        gps[2] = (42.0, 25.0, 0.0)
        gps[3] = "E"
        gps[4] = (12.0, 6.0, 0.0)
        Image.fromarray(rumore).save(sorgente, "JPEG", quality=92, exif=exif)
        originale = sorgente.read_bytes()
        info_in = jpeg_info(originale)

        context, page, errors = open_studio(browser, base, DESKTOP)
        sorgente_modulo = (ROOT / "src" / "lib" / "commissione-foto.mjs").read_text(encoding="utf-8")
        resultato = page.evaluate(
            """async ([src, b64]) => {
              const url = URL.createObjectURL(new Blob([src], { type: 'text/javascript' }));
              const m = await import(url);
              const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
              const t0 = performance.now();
              const r = await m.preparaFoto(new File([bytes], 'x.jpg', { type: 'image/jpeg' }));
              const ms = Math.round(performance.now() - t0);
              const out = new Uint8Array(await r.blob.arrayBuffer());
              let s = '';
              for (let i = 0; i < out.length; i += 0x8000) s += String.fromCharCode(...out.subarray(i, i + 0x8000));
              return { b64: btoa(s), larghezza: r.larghezza, altezza: r.altezza, qualita: r.qualita, ms };
            }""",
            [sorgente_modulo, base64.b64encode(originale).decode()],
        )
        uscita = base64.b64decode(resultato["b64"])
        info_out = jpeg_info(uscita)
        results["foto"] = {
            "originale": info_in,
            "uscita": info_out,
            "qualita_usata": resultato["qualita"],
            "ms": resultato["ms"],
            "ok": info_out["bytes"] <= 2_621_440 and max(info_out["width"], info_out["height"]) <= 3000 and not info_out["exif"] and not info_out["xmp"] and info_in["exif"],
            "ruotata_dall_orientamento": info_out["height"] > info_out["width"],
        }
        (sorgente.parent / "uscita.jpg").write_bytes(uscita)  # kept out of the repo: noise is a heavy picture
        context.close()


    if "esci" in WANT:
        axe = (ROOT / "node_modules" / "axe-core" / "axe.min.js").read_text(encoding="utf-8")
        LEGGI_DB = """() => new Promise((resolve) => {
          const r = indexedDB.open('casa-di-marina', 1);
          r.onerror = () => resolve(null);
          r.onupgradeneeded = () => r.result.createObjectStore('quadro');
          r.onsuccess = () => {
            const g = r.result.transaction('quadro').objectStore('quadro').get('ultimo');
            g.onsuccess = async () => {
              const v = g.result;
              if (!v) return resolve(null);
              const bmp = await createImageBitmap(v.immagine);
              resolve({ chiavi: Object.keys(v).sort(), tipo: v.immagine.type, byte: v.immagine.size, larghezza: bmp.width, altezza: bmp.height, forma: v.forma, larghezzaCm: v.larghezzaCm, altezzaCm: v.altezzaCm, salvatoIl: v.salvatoIl });
            };
            g.onerror = () => resolve(null);
          };
        })"""
        ZOOM = """() => {
          const piano = document.querySelector('[data-piano]');
          const tela = document.querySelector('[data-tela]').getBoundingClientRect();
          const scena = document.querySelector('[data-scena]').getBoundingClientRect();
          const card = document.querySelector('[data-card]').getBoundingClientRect();
          const cs = getComputedStyle(piano);
          return {
            zk: piano.style.getPropertyValue('--zk'), transizione: cs.transitionDuration,
            tela: { x: tela.x, y: tela.y, w: tela.width, h: tela.height },
            scena: { x: scena.x, y: scena.y, w: scena.width, h: scena.height },
            card: { x: card.x, y: card.y, w: card.width, h: card.height },
            tela_dentro_la_scena: tela.left >= scena.left - 1 && tela.right <= scena.right + 1 && tela.top >= scena.top - 1 && tela.bottom <= scena.bottom + 1,
            tela_coperta_dalla_card: !(tela.right <= card.left || tela.left >= card.right || tela.bottom <= card.top || tela.top >= card.bottom),
            quota_della_scena: Math.max(tela.width / scena.width, tela.height / scena.height),
          };
        }"""
        HALL = """() => {
          const frame = [...document.querySelectorAll('[data-ingresso-frame]')].find((f) => f.getBoundingClientRect().width > 0);
          const layer = frame.querySelector('[data-cavalletto]');
          const r = (el) => { const b = el.getBoundingClientRect(); return { l: b.left, t: b.top, r: b.right, b: b.bottom }; };
          const sprite = frame.querySelector('.ingresso-cavalletto__sprite');
          const quadro = frame.querySelector('.ingresso-cavalletto__quadro');
          const uscite = [...frame.querySelectorAll('[data-ingresso-hotspot]')].map((a) => ({ id: a.dataset.id, ...r(a) }));
          const togli = frame.querySelector('[data-cavalletto-togli]');
          return {
            layer_nascosto: layer.hidden,
            opacita: getComputedStyle(layer).opacity,
            sprite: sprite ? { ...r(sprite), src: sprite.currentSrc.split('/').pop() } : null,
            quadro: quadro ? { ...r(quadro), tondo: quadro.classList.contains('ingresso-cavalletto__quadro--tondo'), raggio: getComputedStyle(quadro).borderRadius } : null,
            figura_aria: frame.querySelector('.ingresso-cavalletto__figura')?.getAttribute('aria-label') ?? null,
            ordine_tab: [...frame.querySelectorAll('a[href], button')].map((e) => e.dataset.id || e.textContent.trim()),
            togli: togli ? { w: togli.getBoundingClientRect().width, h: togli.getBoundingClientRect().height, t: togli.getBoundingClientRect().top, sprite_bottom: sprite ? sprite.getBoundingClientRect().bottom : null } : null,
            uscite,
          };
        }"""
        AXE_VIOLAZIONI = "async () => (await axe.run(document, { resultTypes: ['violations'] })).violations.map((v) => ({ id: v.id, impact: v.impact, nodes: v.nodes.map((n) => n.target.join(' ')).slice(0, 3) }))"

        def segui(page):
            """Every request the page makes, with whether it carries a body."""
            log = []
            page.on("request", lambda r: log.append({"metodo": r.method, "url": r.url.replace(base, ""), "corpo_byte": len(r.post_data_buffer or b""), "tipo": r.headers.get("content-type", "")}))
            return log

        def con_corpo(log):
            return [v for v in log if v["metodo"] != "GET" or v["corpo_byte"] > 0 or v["url"].startswith(("blob:", "data:"))]

        def alla_sala(page):
            page.wait_for_url("**/ingresso/**", timeout=30000)
            page.wait_for_load_state("load")
            try:
                page.wait_for_function("() => document.querySelector('.ingresso-cavalletto--visibile') !== null", timeout=15000)
            except Exception:
                print("no easel on the hall:", run.get("anteprima_finale"), page.url, page.evaluate(LEGGI_DB), page.evaluate("() => [...document.querySelectorAll('[data-cavalletto]')].map((l) => [l.hidden, l.className, l.children.length])"))
                raise
            page.wait_for_timeout(700)

        results["esci"] = {}
        for config in (DESKTOP, PHONE):
            nome = config["name"]
            run = {}
            context, page, errors, double, log = open_end(browser, base, config)
            rete = segui(page)
            run["zoom"] = page.evaluate(ZOOM)
            shot(page, config, "fine-zoom")
            run["bottoni_fine"] = page.evaluate("() => [...document.querySelectorAll('[data-piede] button')].map((b) => b.textContent.trim())")
            run["nota_fine"] = page.evaluate("() => document.querySelector('.card__nota--fine')?.textContent.trim() ?? null")
            # Indietro zooms back out; Avanti zooms in again.
            page.click("text=Indietro")
            page.wait_for_timeout(1100)
            run["zoom_dopo_indietro"] = page.evaluate("() => document.querySelector('[data-piano]').style.getPropertyValue('--zk')")
            page.click("text=Avanti")
            page.wait_for_timeout(1100)
            run["zoom_di_nuovo"] = page.evaluate("() => document.querySelector('[data-piano]').style.getPropertyValue('--zk')")
            run["db_prima_di_esci"] = page.evaluate(LEGGI_DB)
            run["anteprima_finale"] = page.evaluate("async () => { try { const a = await window.__studio.anteprimaFinale(); return a && { tipo: a.immagine.type, byte: a.immagine.size, forma: a.forma }; } catch (e) { return { errore: String(e) }; } }")
            page.click("text=Esci")
            alla_sala(page)
            run["db_dopo_esci"] = page.evaluate(LEGGI_DB)
            run["rete_con_corpo_dopo_esci"] = con_corpo(rete)
            run["sala"] = page.evaluate(HALL)
            if config is DESKTOP:
                # The turn-left copy of the hall holds the easel.
                page.wait_for_timeout(900)
                run["copia_del_giro_ha_il_cavalletto"] = page.evaluate("() => !!document.querySelector('.turn-overlay .ingresso-cavalletto__figura')")
            shot_sala(page, config, "sala-quadro")
            page.evaluate(axe)
            run["axe_sala"] = page.evaluate(AXE_VIOLAZIONI)
            # Tab order from the top of the page, then "Togli il quadro".
            page.evaluate("() => document.activeElement?.blur()")
            ordine = []
            for _ in range(6):
                page.keyboard.press("Tab")
                ordine.append(page.evaluate("() => { const e = document.activeElement; return e ? (e.dataset.id || e.textContent.trim().slice(0, 30)) : null; }"))
            run["tab_dalla_cima"] = ordine
            page.click("[data-cavalletto-togli]:visible")
            page.wait_for_timeout(700)
            run["dopo_togli"] = {
                "db": page.evaluate(LEGGI_DB),
                "fuoco": page.evaluate("() => { const e = document.activeElement; return e ? { id: e.dataset.id ?? null, href: e.getAttribute('href') } : null; }"),
                "layer_vuoti": page.evaluate("() => [...document.querySelectorAll('[data-cavalletto]')].every((l) => l.hidden && l.children.length === 0)"),
            }
            shot_sala(page, config, "sala-dopo-togli")
            context.close()

            # The 201 route: leaving without "Esci" still finds the painting; "Esci" is under the thanks.
            context, page, errors, double, log = open_end(browser, base, config)
            rete = segui(page)
            page.click("text=Tieniti il quadro")
            fill_form(page)
            page.click("text=Invia la richiesta")
            page.wait_for_function("() => document.querySelector('.card__modulo') === null", timeout=30000)
            page.wait_for_timeout(500)
            run["inviato_pulsanti"] = page.evaluate("() => [...document.querySelectorAll('[data-piede] button')].map((b) => b.textContent.trim())")
            run["inviato_db_senza_esci"] = page.evaluate(LEGGI_DB)
            run["inviato_zoom"] = page.evaluate("() => document.querySelector('[data-piano]').style.getPropertyValue('--zk')")
            shot(page, config, "inviato-esci")
            prima = len(rete)
            page.click("text=Esci")
            alla_sala(page)
            run["rete_con_corpo_dopo_esci_inviato"] = con_corpo(rete[prima:])
            run["sala_dopo_invio_ha_il_quadro"] = page.evaluate(HALL)["quadro"] is not None
            run["errori_della_pagina"] = errors
            context.close()

            if config is DESKTOP:
                # A tondo.
                context, page, errors = open_studio(browser, base, config)
                mock_consegna(page)
                Commissione(page)
                run_to_end(page, "Tondo", "Media")
                page.click("text=Esci")
                alla_sala(page)
                run["sala_tondo"] = page.evaluate(HALL)
                run["db_tondo"] = page.evaluate(LEGGI_DB)
                shot_sala(page, config, "sala-tondo")
                # The doorway zoom takes the easel with the picture.
                page.click("[data-ingresso-hotspot][data-id=vendita]")
                page.wait_for_timeout(450)
                run["zoom_porta_cavalletto"] = page.evaluate("() => { const l = [...document.querySelectorAll('[data-cavalletto]')].find((x) => x.getBoundingClientRect().width > 0); return { transform: getComputedStyle(l).transform, filtro: getComputedStyle(l).filter }; }")
                context.close()

                # A failing save still leads to the hall, which shows nothing new; reduced motion zooms at once.
                context, page, errors = open_studio(browser, base, config, reduced_motion="reduce")
                page.add_init_script("indexedDB.open = () => { throw new Error('SecurityError'); };")
                mock_consegna(page)
                Commissione(page)
                run_to_end(page)
                run["ridotto_zoom"] = page.evaluate(ZOOM)
                page.click("text=Esci")
                page.wait_for_url("**/ingresso/**", timeout=30000)
                page.wait_for_load_state("load")
                page.wait_for_timeout(900)
                run["salvataggio_fallito_sala"] = page.evaluate("() => ({ url: location.pathname, cavalletti_visibili: document.querySelectorAll('.ingresso-cavalletto--visibile').length })")
                context.close()

                # Without a saved painting the hall is as it was: the easel is not even requested.
                context = browser.new_context(viewport={"width": 1440, "height": 900})
                page = context.new_page()
                visti = []
                page.on("request", lambda r: visti.append(r.url.replace(base, "")))
                page.goto(base + "/ingresso/", wait_until="load")
                page.wait_for_timeout(1500)
                run["sala_vuota"] = {"richieste_cavalletto": [u for u in visti if "cavalletto" in u], "layer_visibili": page.evaluate("() => document.querySelectorAll('.ingresso-cavalletto--visibile').length"), "layer_con_figli": page.evaluate("() => [...document.querySelectorAll('[data-cavalletto]')].filter((l) => l.children.length).length")}
                context.close()
            results["esci"][nome] = run

    browser.close()

# The modes that did not run keep their last result in misure.json.
misure = OUT / "misure.json"
anteriori = json.loads(misure.read_text(encoding="utf-8")) if misure.exists() else {}
anteriori.update(results)
misure.write_text(json.dumps(anteriori, indent=2, ensure_ascii=False), encoding="utf-8")
print(json.dumps(results, indent=2, ensure_ascii=False))
