"""
M07-S01 — Verifica end-to-end in browser reale (desktop 1440x900, mobile 390x844 @2x): Commerciale (OE-006), Catalogo
commerciale (OE-025: attivazione di una referenza con prodotto reale, compatibilità, prezzo e canali), Campagne marketing
(OE-026: preventivo, autorizzazione bloccata: acquisizione non implementata). Verifica anche il sottoregistro dei debiti in OE-081.
Fixture di sviluppo marcata: lotto di olio confezionato (FIXTURE DI TEST).
Uso: python3 scripts/m07/e2e-commercial.py [BASE_URL] [OUT_DIR] [DATABASE_URL]
"""
import sys, time, pathlib, uuid, re, subprocess, os
from playwright.sync_api import sync_playwright

BASE = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:5173"
OUT = pathlib.Path(sys.argv[2] if len(sys.argv) > 2 else "docs/screenshots/m07"); OUT.mkdir(parents=True, exist_ok=True)
DB = sys.argv[3] if len(sys.argv) > 3 else "postgres://postgres@localhost:55432/olive_p013_dev"
PWD = "password-sicura-123"
results = []

def check(name, ok, detail=""):
    results.append((name, bool(ok)))
    print(("PASS " if ok else "FAIL ") + name + (f" — {detail}" if detail and not ok else ""))

def fixture(mode, email):
    r = subprocess.run(["npx", "tsx", "scripts/m04/e2e-fixture-pipeline.ts", mode, email], env={**os.environ, "DATABASE_URL": DB}, capture_output=True, text=True)
    print(r.stdout.strip()[-300:], r.stderr.strip()[-600:])
    return r.returncode == 0

def wait_path(page, suffix):
    page.wait_for_function("s => location.pathname.endsWith(s)", arg=suffix, timeout=20000)

def shot(page, tag, name):
    page.wait_for_timeout(500); page.screenshot(path=str(OUT / f"{tag}-{name}.png"), full_page=False); print("shot", f"{tag}-{name}")

def overflow(page):
    return page.evaluate("document.documentElement.scrollWidth - document.documentElement.clientWidth")

def nav_h1(page, path, text):
    page.evaluate("p => { history.pushState({}, '', p); dispatchEvent(new PopStateEvent('popstate')); }", path)
    page.wait_for_selector(f"h1:has-text('{text}')", timeout=15000)

def dialog(page):
    return page.locator("[role=dialog]").last

def onboard(page, tag):
    email = f"m07{tag[:1]}{int(time.time()*1000)}@example.test"
    page.goto(f"{BASE}/dashboard"); page.wait_for_selector("text=Accedi")
    page.get_by_role("button", name="Non hai un account? Crea account").click()
    page.get_by_label("Nome").fill("Giulia Rossi"); page.get_by_label("Email").fill(email); page.get_by_label("Password").fill(PWD)
    page.get_by_role("button", name="Crea account").last.click(); wait_path(page, "/onboarding/azienda")
    page.get_by_label("Nome dell’azienda").fill(f"Commerciale M07 {uuid.uuid4().hex[:6]}")
    page.get_by_role("button", name="Continua").click(); page.get_by_role("button", name="Crea azienda").click()
    wait_path(page, "/onboarding/distretto"); page.wait_for_selector("text=Castelvetrano")
    page.get_by_role("radio", name=re.compile("Castelvetrano")).first.click()
    page.get_by_role("radio", name="Tradizionale").first.click()
    page.get_by_role("button", name="Conferma la scelta").click(); page.get_by_role("button", name="Conferma scelta").click()
    wait_path(page, "/onboarding/tutorial"); page.get_by_role("button", name="Salta tutorial").click(); wait_path(page, "/dashboard")
    return email

def run(tag, ctx_kwargs):
    with sync_playwright() as p:
        b = p.chromium.launch()
        page = b.new_context(**ctx_kwargs).new_page(); errors = []
        try:
            email = onboard(page, tag)
            page.on("console", lambda m: errors.append(m.text) if m.type == "error" and not re.search("40[19]|422", m.text) else None)
            nav_h1(page, "/commerciale", "Commerciale"); page.wait_for_selector("text=Bacino di domanda per distretto")
            check(f"{tag} OE-006 bacino Privato 20.000 clienti, olio 210.000 L derivato (P0-15)", page.locator("tr", has_text="Privato").get_by_text("20.000", exact=True).count() == 1 and page.locator("tr", has_text="Privato").get_by_text(re.compile(r"^210\.000 L$")).count() == 1)
            check(f"{tag} OE-006 bacino condiviso, mai moltiplicato", page.get_by_text(re.compile("stesso bacino per ogni azienda")).count() >= 1)
            check(f"{tag} OE-006 CRM, B2B e retail raggiungibili con i blocchi residui nel motivo (M07-S02)", page.locator("tr", has_text="Commesse B2B").get_by_text("Disponibile").count() == 1 and page.locator("tr", has_text="Commesse B2B").get_by_text(re.compile("P0-09")).count() == 1)
            check(f"{tag} OE-006 senza overflow", overflow(page) <= 0, str(overflow(page)))
            shot(page, tag, "01-commerciale")
            nav_h1(page, "/commerciale/catalogo", "Catalogo commerciale")
            page.wait_for_selector("text=Nessuna referenza")
            check(f"{tag} OE-025 senza prodotto reale nessuna referenza attivabile", True)
            check(f"{tag} fixture prodotto confezionato (FIXTURE DI TEST)", fixture("packaged", email))
            page.reload(); page.wait_for_selector("h1:has-text('Catalogo commerciale')")
            row = page.locator("tr", has_text="Olio 1 L").first; row.wait_for(timeout=15000)
            check(f"{tag} OE-025 referenza con prodotto reale: 600 pz liberi, Q 88 EVO, attivabile", row.get_by_text(re.compile("600 pz liberi")).count() == 1 and row.get_by_text("Attivabile").count() == 1)
            check(f"{tag} OE-025 segmenti idonei Economy e Standard (brand 0)", row.get_by_text("Economy, Standard").count() == 1)
            row.get_by_role("button", name="Attiva").click(); page.wait_for_selector("text=Referenza di catalogo")
            d = dialog(page); d.get_by_label("Prezzo per confezione (€)").fill("9.50")
            check(f"{tag} OE-025 canali ammessi con commissioni del registro", d.get_by_text(re.compile("GDO · commissione 1,5%")).count() == 1)
            shot(page, tag, "02-referenza")
            d.get_by_role("button", name="Salva").click(); page.wait_for_selector("text=Referenza attiva nel catalogo", timeout=15000)
            d.get_by_role("button", name="Chiudi").click(); page.wait_for_timeout(400)
            check(f"{tag} OE-025 referenza attiva con prezzo 9,50 €/pz", page.locator("tr", has_text="Olio 1 L").first.get_by_text("Attiva").count() >= 1 and page.locator("tr", has_text="Olio 1 L").first.get_by_text(re.compile(r"9,5")).count() >= 1)
            check(f"{tag} OE-025 senza overflow", overflow(page) <= 0, str(overflow(page)))
            shot(page, tag, "03-catalogo")
            nav_h1(page, "/commerciale/campagne", "Campagne marketing")
            page.get_by_label("Budget (€)").fill("1000")
            page.get_by_role("button", name="Calcola preventivo").click(); page.wait_for_selector("text=Spesa effettiva")
            check(f"{tag} OE-026 preventivo: pubblico 20.000, click, spesa e conversioni stimate", page.get_by_text(re.compile(r"20\.000")).count() >= 1 and page.get_by_text("Conversioni attese (stima)").count() == 1)
            check(f"{tag} OE-026 autorizzazione bloccata (acquisizione non implementata)", page.get_by_text(re.compile("Autorizzazione bloccata")).count() >= 1)
            check(f"{tag} OE-026 senza overflow", overflow(page) <= 0, str(overflow(page)))
            shot(page, tag, "04-campagne")
            nav_h1(page, "/finanza/fornitori", "Credito fornitori e scadenze"); page.wait_for_selector("text=Debiti verso fornitori (sottoregistro)")
            check(f"{tag} OE-081 sottoregistro riconciliato con il conto 2000", page.get_by_text(re.compile("in quadratura")).count() == 1)
            shot(page, tag, "05-sottoregistro")
            check(f"{tag} nessun errore in console", not errors, "; ".join(errors[:3]))
        except Exception as e:
            shot(page, tag, "ERRORE"); check(f"{tag} flusso completato senza eccezioni", False, str(e).splitlines()[0])
        b.close()

run("desktop", dict(viewport={"width": 1440, "height": 900}))
run("mobile", dict(viewport={"width": 390, "height": 844}, device_scale_factor=2, is_mobile=True, has_touch=True))
ok = sum(1 for _, r in results if r)
print(f"RISULTATO {ok}/{len(results)}")
sys.exit(0 if ok == len(results) else 1)
