"""
M07-S02 — Verifica end-to-end in browser reale (desktop 1440x900, mobile 390x844 @2x): CRM e agenti (OE-027), Commesse
B2B e priorità (OE-028: accettazione, rifiuto, copertura con output reale, riordino), Centro vendita diretta (OE-029),
asta dei terreni (OE-077: starter non cedibile). Fixture di sviluppo marcate: lotto confezionato e offerte B2B (FIXTURE DI TEST).
Uso: python3 scripts/m07/e2e-commercial-s02.py [BASE_URL] [OUT_DIR] [DATABASE_URL]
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
    email = f"m7b{tag[:1]}{int(time.time()*1000)}@example.test"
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
            nav_h1(page, "/commerciale", "Commerciale"); page.wait_for_selector("text=Aree commerciali")
            check(f"{tag} OE-006 CRM, commesse e vendita diretta raggiungibili", page.locator("tr", has_text="CRM e agenti").get_by_role("link").count() == 1)
            nav_h1(page, "/commerciale/crm", "CRM e agenti"); page.wait_for_selector("text=Capienza degli uffici")
            check(f"{tag} OE-027 nessuna sede: capienza nulla e motivo", page.get_by_text("Nessuna sede attiva").count() == 1)
            check(f"{tag} OE-027 CRM vuoto con motivo (acquisizione non implementata)", page.get_by_text("CRM vuoto").count() == 1 and page.get_by_text(re.compile("acquisizione dei prospect")).count() >= 1)
            page.get_by_label("Numero di agenti Locale").fill("2"); page.get_by_role("button", name="Verifica organico").click(); page.wait_for_selector("text=Costo fisso per annata")
            check(f"{tag} OE-027 organico: costo 2.000 €, 60 prospect, oltre capienza", page.get_by_text(re.compile(r"2\.000,00")).count() >= 1 and page.get_by_text(re.compile("oltre la capienza")).count() == 1)
            check(f"{tag} OE-027 assunzione bloccata (N11-A, M12-B08)", page.get_by_text(re.compile("Assunzione degli agenti non attivabile")).count() >= 1)
            check(f"{tag} OE-027 senza overflow", overflow(page) <= 0, str(overflow(page)))
            shot(page, tag, "11-crm")
            nav_h1(page, "/commerciale/commesse", "Commesse B2B e priorità")
            check(f"{tag} OE-028 coda vuota e partenza bloccata da P0-09", page.get_by_text("Coda vuota").count() == 1 and page.get_by_text(re.compile("P0-09")).count() >= 1)
            check(f"{tag} fixture lotto confezionato e offerte (FIXTURE DI TEST)", fixture("packaged", email) and fixture("b2b", email))
            page.reload(); page.wait_for_selector("h1:has-text('Commesse B2B e priorità')")
            page.get_by_role("button", name="Offerte ricevute").click(); page.wait_for_selector("text=GDO · IT-NOCELLARA-01")
            n_acc = page.get_by_role("button", name="Accetta", exact=True).count(); n16 = page.get_by_text(re.compile("Acquisizione di prospect e clienti")).count()
            check(f"{tag} OE-028 due offerte ricevute con nuove offerte bloccate (acquisizione non implementata)", n_acc == 2 and n16 >= 1, f"accetta={n_acc} acquisizione={n16}")
            shot(page, tag, "12-offerte")
            page.locator("tr", has_text="Grossista").get_by_role("button", name="Rifiuta").click(); page.wait_for_selector("text=Offerta rifiutata, senza penalità.")
            page.locator("tr", has_text="GDO · IT-NOCELLARA-01").get_by_role("button", name="Accetta").click(); page.wait_for_selector("text=Offerta accettata")
            page.get_by_role("button", name="Ordini accettati").click(); page.wait_for_selector("text=Coperto, partenza bloccata")
            row = page.locator("tr", has_text="GDO · IT-NOCELLARA-01").first
            check(f"{tag} OE-028 ordine coperto con output reale: 400 · 400 pz", row.get_by_text(re.compile(r"400 · 400 pz")).count() == 1)
            check(f"{tag} OE-028 rifiuto senza ordine in coda", page.locator("tr", has_text="Grossista").count() == 0)
            check(f"{tag} OE-028 senza overflow", overflow(page) <= 0, str(overflow(page)))
            shot(page, tag, "13-coda")
            nav_h1(page, "/commerciale/retail", "Centro vendita diretta"); page.wait_for_selector("text=Livelli del centro")
            check(f"{tag} OE-029 sei livelli dal registro (livello 2: 60 m², 15 pallet)", page.locator("tr", has_text="60 m²").get_by_text("15 pallet").count() == 1)
            check(f"{tag} OE-029 senza sede: costruzione non disponibile con motivo", page.get_by_text("Nessuna sede attiva").count() == 1)
            check(f"{tag} OE-029 senza overflow", overflow(page) <= 0, str(overflow(page)))
            shot(page, tag, "14-retail")
            nav_h1(page, "/mercato/aste", "Aste")
            page.wait_for_selector("text=terreno", timeout=15000)
            check(f"{tag} OE-024 terreno starter non cedibile con motivo", page.get_by_text(re.compile("Concessione starter gratuita")).count() >= 1)
            shot(page, tag, "15-aste-terreni")
            check(f"{tag} nessun errore in console", not errors, "; ".join(errors[:3]))
        except Exception as e:
            shot(page, tag, "ERRORE"); check(f"{tag} flusso completato senza eccezioni", False, str(e).splitlines()[0])
        b.close()

run("desktop", dict(viewport={"width": 1440, "height": 900}))
run("mobile", dict(viewport={"width": 390, "height": 844}, device_scale_factor=2, is_mobile=True, has_touch=True))
ok = sum(1 for _, r in results if r)
print(f"RISULTATO {ok}/{len(results)}")
sys.exit(0 if ok == len(results) else 1)
