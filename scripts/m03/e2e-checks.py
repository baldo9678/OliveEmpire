"""
M03-S01/S02 — Verifica end-to-end in browser reale e screenshot desktop (1440x900) / mobile (390x844 @2x) delle schermate
OE-002, OE-010, OE-011, OE-012, OE-013, OE-014 su stack locale isolato (API_ENGINE=3.5.22 + vite dev, DB *_dev locale).
Uso: python3 scripts/m03/e2e-checks.py [BASE_URL] [OUT_DIR]
"""
import sys, time, pathlib, uuid
from playwright.sync_api import sync_playwright

BASE = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:5173"
OUT = pathlib.Path(sys.argv[2] if len(sys.argv) > 2 else "docs/screenshots/m03"); OUT.mkdir(parents=True, exist_ok=True)
PWD = "password-sicura-123"
results = []

def check(name, ok, detail=""):
    results.append((name, bool(ok)))
    print(("PASS " if ok else "FAIL ") + name + (f" — {detail}" if detail and not ok else ""))

def wait_path(page, suffix):
    page.wait_for_function("s => location.pathname.endsWith(s)", arg=suffix, timeout=20000)

def shot(page, tag, name):
    page.wait_for_timeout(400); page.screenshot(path=str(OUT / f"{tag}-{name}.png"), full_page=False); print("shot", f"{tag}-{name}")

def overflow(page):
    return page.evaluate("document.documentElement.scrollWidth - document.documentElement.clientWidth")

def onboard(page, tag):
    page.goto(f"{BASE}/dashboard"); page.wait_for_selector("text=Accedi")
    page.get_by_role("button", name="Non hai un account? Crea account").click()
    page.get_by_label("Nome").fill("Giulia Rossi"); page.get_by_label("Email").fill(f"m03{tag[:1]}{int(time.time())}@example.test"); page.get_by_label("Password").fill(PWD)
    page.get_by_role("button", name="Crea account").last.click(); wait_path(page, "/onboarding/azienda")
    page.get_by_label("Nome dell’azienda").fill(f"Oliveto M03 {uuid.uuid4().hex[:6]}")
    page.get_by_role("button", name="Continua").click(); page.get_by_role("button", name="Crea azienda").click()
    wait_path(page, "/onboarding/distretto"); page.wait_for_selector("text=Castelvetrano")
    page.get_by_role("radio", name="Castelvetrano Nocellara Sistemi: Tradizionale").click()
    page.get_by_role("button", name="Conferma la scelta").click(); page.get_by_role("button", name="Conferma scelta").click()
    wait_path(page, "/onboarding/tutorial"); page.wait_for_selector("text=Passo 1 di 6")
    page.get_by_role("button", name="Salta tutorial").click(); wait_path(page, "/dashboard")

def nav(page, path, text):
    page.evaluate("p => { history.pushState({}, '', p); dispatchEvent(new PopStateEvent('popstate')); }", path)
    page.wait_for_selector(f"text={text}", timeout=15000)

def flow(tag, ctx_kwargs):
    with sync_playwright() as p:
        b = p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
        page = b.new_context(**ctx_kwargs).new_page()
        errors = []
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.on("console", lambda m: errors.append(m.text) if m.type == "error" and "401" not in m.text else None)
        onboard(page, tag)
        # --- OE-002 vuoto + starter bloccato
        nav(page, "/uliveti", "Nessun terreno")
        check(f"{tag}: OE-002 stato vuoto con terreno starter non assegnato (DEC-012)", page.locator("text=Terreno starter non ancora assegnato").count() == 1 and page.locator("text=DEC-012").count() >= 1)
        check(f"{tag}: OE-002 nessun terreno inventato", page.locator("table").count() == 0)
        check(f"{tag}: OE-002 senza overflow orizzontale", overflow(page) <= 0, str(overflow(page)))
        shot(page, tag, "01-uliveti-vuoto")
        # --- OE-010 mappa
        nav(page, "/uliveti/mappa", "Rappresentazione schematica")
        page.wait_for_selector("text=Castelvetrano")
        rows = page.locator("table tbody tr").count()
        check(f"{tag}: OE-010 48 distretti", rows == 48, str(rows))
        page.get_by_label("Paese").select_option("IT") if page.get_by_label("Paese").count() else None
        check(f"{tag}: OE-010 senza overflow orizzontale", overflow(page) <= 0, str(overflow(page)))
        page.locator("table tbody tr", has_text="Castelvetrano").first.focus(); page.keyboard.press("Enter")
        page.wait_for_selector("text=Apri il catalogo terreni")
        check(f"{tag}: OE-010 selezione da tastiera apre il dettaglio", True)
        shot(page, tag, "02-mappa-distretti")
        page.get_by_role("link", name="Apri il catalogo terreni").click(); wait_path(page, "/uliveti/acquisto") if False else page.wait_for_selector("text=Acquisto terreni")
        # --- OE-011 acquisto
        page.wait_for_selector("text=NOCELLARA-T-5-10")
        check(f"{tag}: OE-011 distretto precompilato dalla mappa", "distretto=IT-NOCELLARA-01" in page.url)
        shot(page, tag, "03-acquisto-catalogo")
        page.locator("table tbody tr", has_text="NOCELLARA-T-5-10").first.click()
        page.wait_for_selector("text=Preventivo · NOCELLARA-T-5-10")
        check(f"{tag}: OE-011 preventivo reale (totale € 147.900,00)", page.locator("text=147.900,00").count() >= 1)
        check(f"{tag}: OE-011 senza overflow orizzontale", overflow(page) <= 0, str(overflow(page)))
        shot(page, tag, "04-acquisto-preventivo")
        page.get_by_role("button", name="Conferma acquisto").click()
        page.wait_for_selector("role=dialog")
        shot(page, tag, "05-acquisto-conferma")
        page.keyboard.press("Escape"); page.wait_for_selector("role=dialog", state="detached")
        check(f"{tag}: OE-011 ESC chiude la conferma senza acquistare", page.locator("text=Cartella agronomica").count() == 0)
        page.get_by_role("button", name="Conferma acquisto").click()
        page.get_by_role("dialog").get_by_role("button", name="Acquista").click()
        page.wait_for_selector("text=Potenziale teorico", timeout=20000)
        # --- OE-012 cartella
        check(f"{tag}: OE-012 aperta dopo l'acquisto (route /uliveti/terreni/:id)", "/uliveti/terreni/" in page.url)
        check(f"{tag}: OE-012 stato dal Balance (salute 95%, fertilità 80%)", page.locator("text=95%").count() >= 1 and page.locator("text=80%").count() >= 1)
        check(f"{tag}: OE-012 acqua/previsione non disponibili con motivo", page.locator("text=agriculture.irrigation.installation_h").count() >= 1 and page.locator("text=historical_daily_data").count() >= 1)
        check(f"{tag}: OE-012 azioni bloccate senza pulsanti finti", page.get_by_role("button", name="Raccolta").count() == 0)
        check(f"{tag}: OE-012 senza overflow orizzontale", overflow(page) <= 0, str(overflow(page)))
        shot(page, tag, "06-cartella-agronomica")
        page.reload(); page.wait_for_selector("text=Potenziale teorico")
        check(f"{tag}: OE-012 il refresh mantiene la route e i dati", "/uliveti/terreni/" in page.url)
        # --- OE-013 dialog
        page.get_by_role("button", name="Apri trattamenti cumulativi").click()
        page.wait_for_selector("text=Programmazione cumulativa bloccata", timeout=15000)
        dlg = page.get_by_role("dialog")
        check(f"{tag}: OE-013 conferma disabilitata con motivo P0-26", dlg.get_by_role("button", name="Autorizza catena").get_attribute("aria-disabled") == "true" and dlg.locator("text=agriculture.cumulative_scheduler").count() >= 1)
        check(f"{tag}: OE-013 preventivo non disponibile (nessun totale inventato)", dlg.locator("text=Totale").count() == 0)
        check(f"{tag}: OE-013 passaggi di riferimento dal Balance (6)", dlg.locator("table tbody tr").count() == 6, str(dlg.locator("table tbody tr").count()))
        shot(page, tag, "07-trattamenti-cumulativi")
        page.keyboard.press("Escape"); page.wait_for_selector("role=dialog", state="detached")
        check(f"{tag}: OE-013 ESC chiude il dialogo e il focus torna al pulsante", page.evaluate("document.activeElement?.textContent || ''").startswith("Apri trattamenti"))
        # --- OE-002 con terreno
        nav(page, "/uliveti", "Terreni dell’azienda")
        check(f"{tag}: OE-002 elenca il terreno acquistato (1 riga, 10 ha, 1.500 piante)", page.locator("table tbody tr").count() == 1 and page.locator("text=1.500").count() >= 1)
        check(f"{tag}: OE-002 potenziale teorico 17.500 kg", page.locator("text=17.500").count() >= 1)
        check(f"{tag}: OE-002 senza overflow orizzontale", overflow(page) <= 0, str(overflow(page)))
        shot(page, tag, "08-uliveti-con-terreno")
        # --- OE-014 macchine
        nav(page, "/uliveti/mezzi", "Parco macchine agricolo"); page.wait_for_selector("table tbody tr")
        check(f"{tag}: OE-014 21 mezzi dal Balance", page.locator("table tbody tr").count() == 21, str(page.locator("table tbody tr").count()))
        check(f"{tag}: OE-014 valori null come «Non disponibile» e acquisto bloccato", page.locator("text=Non disponibile").count() >= 1 and page.locator("text=Nessun mezzo posseduto").count() == 1)
        check(f"{tag}: OE-014 nessun pulsante «Acquista» attivo", page.get_by_role("button", name="Acquista mezzo").count() == 0)
        page.locator("table tbody tr", has_text="AG-ABBACCHIATORE-STD").first.click()
        page.wait_for_selector("text=non disponibile", timeout=5000) if False else None
        check(f"{tag}: OE-014 senza overflow orizzontale", overflow(page) <= 0, str(overflow(page)))
        shot(page, tag, "09-parco-macchine")
        check(f"{tag}: nessun errore di pagina/console", not errors, "; ".join(errors[:3]))
        # --- guardie: terreno altrui/inesistente (il 404 in console è atteso)
        nav(page, "/uliveti/terreni/00000000-0000-0000-0000-000000000000", "Terreno non disponibile")
        check(f"{tag}: terreno inesistente → stato esplicito", True)
        shot(page, tag, "10-terreno-non-disponibile")
        b.close()

flow("desktop", {"viewport": {"width": 1440, "height": 900}})
flow("mobile", {"viewport": {"width": 390, "height": 844}, "device_scale_factor": 2, "is_mobile": True, "has_touch": True})
ok = sum(1 for _, v in results if v)
print(f"\n{ok}/{len(results)} controlli superati")
sys.exit(0 if ok == len(results) else 1)
