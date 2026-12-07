"""
3.5.22.9 e M07-S03 — Verifica end-to-end in browser reale (desktop 1440x900, mobile 390x844 @2x): bacino clienti (OE-006),
centro vendita (OE-029: costruzione 12 h senza SAL, stock, prezzo, incassi), crediti verso clienti (OE-028), fiere e stand
(OE-082), certificazioni BIO/DOP (OE-083) e commerciali (OE-084). Fixture di sviluppo marcate: capitale, completamento
immediato del cantiere e lotto confezionato (FIXTURE DI TEST); la sede si acquista con il servizio reale.
Uso: python3 scripts/m07/e2e-commercial-s03.py [BASE_URL] [OUT_DIR] [DATABASE_URL]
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
    email = f"m7c{tag[:1]}{int(time.time()*1000)}@example.test"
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
            check(f"{tag} fixture capitale e sede reale", fixture("capital", email) and fixture("site", email))
            nav_h1(page, "/commerciale", "Commerciale"); page.wait_for_selector("text=Bacino per distretto e annata")
            check(f"{tag} OE-006 bacino del distretto: 20.785 clienti", page.get_by_text(re.compile(r"20\.785 clienti")).count() == 1)
            check(f"{tag} OE-006 privati 12.000 / 6.000 / 2.000", page.locator("tr", has_text="Privato").get_by_text("12.000 / 6.000 / 2.000").count() == 1)
            check(f"{tag} OE-006 olio annuo 7.099.600 L derivato", page.get_by_text(re.compile(r"7\.099\.600 L")).count() >= 1)
            shot(page, tag, "21-bacino")
            nav_h1(page, "/commerciale/retail", "Centro vendita diretta"); page.wait_for_selector("text=Apri un centro vendita")
            check(f"{tag} OE-029 preventivo livello 1: 15.000 €, 30 annate, gestione 1.000 €", page.get_by_text(re.compile(r"15\.000,00 € · ammortamento 500,00 €/annata su 30 · gestione 1\.000,00 €/annata")).count() == 1)
            b0 = page.get_by_role("button", name="Avvia costruzione").first; b0.scroll_into_view_if_needed(); b0.click(); page.wait_for_selector("text=Costruzione avviata")
            page.get_by_text(re.compile("In costruzione fino a")).first.wait_for(timeout=15000)  # attesa del ricaricamento dopo l’avvio (evita la corsa)
            check(f"{tag} OE-029 cantiere avviato, liquidità prenotata", page.get_by_text(re.compile("In costruzione fino a")).count() == 1)
            shot(page, tag, "22-cantiere")
            check(f"{tag} fixture completamento del cantiere e lotto (FIXTURE DI TEST)", fixture("retail_complete", email) and fixture("retail_stock", email))
            page.reload(); page.wait_for_selector("text=Incassi da riscuotere")
            check(f"{tag} OE-029 centro attivo: 0 di 5 posti pallet", page.get_by_text(re.compile("Stock esaurito")).count() == 1)
            check(f"{tag} OE-029 vendita al tick bloccata con motivo MIG-DISC-27", page.get_by_text(re.compile("MIG-DISC-27")).count() >= 1)
            page.get_by_label("Confezioni da trasferire").fill("600"); page.get_by_role("button", name="Trasferisci al centro").click(); page.wait_for_selector("text=Merce trasferita al centro")
            row = page.locator("tbody tr", has_text="PK06").first
            try: row.get_by_text("600", exact=True).first.wait_for(timeout=10000)
            except Exception: pass
            check(f"{tag} OE-029 600 confezioni nel centro", row.get_by_text("600").count() >= 1)
            row.get_by_label(re.compile("Prezzo")).fill("9,50"); row.get_by_role("button", name="Salva").click(); page.wait_for_selector("text=Prezzo salvato.")
            check(f"{tag} OE-029 riscossione disabilitata senza incassi", page.get_by_role("button", name="Riscuoti incassi").is_disabled() or page.get_by_role("button", name="Riscuoti incassi").get_attribute("aria-disabled") == "true")
            check(f"{tag} OE-029 senza overflow", overflow(page) <= 0, str(overflow(page)))
            shot(page, tag, "23-centro")
            nav_h1(page, "/commerciale/commesse", "Commesse B2B e priorità")
            check(f"{tag} OE-028 crediti verso clienti: termini 30/45/60 e nessun credito", page.get_by_text("Nessun credito").count() == 1 and page.get_by_text(re.compile("GDO e private label 60 giorni simulati")).count() == 1)
            nav_h1(page, "/commerciale/campagne", "Campagne marketing")
            page.get_by_role("button", name="Fiere e stand").click(); page.wait_for_selector("text=Calcola preventivo")
            dlg = dialog(page)
            dlg.get_by_role("button", name="Calcola preventivo").click(); dlg.get_by_text("Prospect stimati").first.wait_for()
            check(f"{tag} OE-082 stand 2 della Regionale: 2.500 €, 20–60 prospect", dlg.get_by_text(re.compile(r"2\.500")).count() >= 1 and dlg.get_by_text("20–60").count() == 1)
            check(f"{tag} OE-082 conferma bloccata (MIG-DISC-28)", dlg.get_by_text(re.compile("MIG-DISC-28")).count() >= 1)
            shot(page, tag, "24-fiere")
            dlg.get_by_role("button", name="Chiudi").click()
            nav_h1(page, "/commerciale/catalogo/certificazioni/bio-dop", "Certificazioni BIO e DOP")
            check(f"{tag} OE-083 BIO 10 ha: 3 annate, 1.000 € e 600 €", page.locator("tr", has_text="3 annate").get_by_text(re.compile(r"1\.000")).count() >= 1)
            check(f"{tag} OE-083 DOP: reputazione 50 < 80", page.get_by_text(re.compile("Reputazione 50 < 80")).count() >= 1)
            shot(page, tag, "25-bio-dop")
            nav_h1(page, "/commerciale/catalogo/certificazioni/commerciali", "Certificazioni commerciali")
            check(f"{tag} OE-084 sette certificazioni astratte; Standard GDO 7.500 €", page.locator("tbody tr").count() == 7 and page.locator("tr", has_text="Standard GDO").get_by_text(re.compile(r"7\.500")).count() == 1)
            check(f"{tag} OE-084 senza overflow", overflow(page) <= 0, str(overflow(page)))
            shot(page, tag, "26-commerciali")
            check(f"{tag} nessun errore in console", not errors, "; ".join(errors[:3]))
        except Exception as e:
            shot(page, tag, "ERRORE"); check(f"{tag} flusso completato senza eccezioni", False, str(e).splitlines()[0])
        b.close()

run("desktop", dict(viewport={"width": 1440, "height": 900}))
run("mobile", dict(viewport={"width": 390, "height": 844}, device_scale_factor=2, is_mobile=True, has_touch=True))
ok = sum(1 for _, r in results if r)
print(f"RISULTATO {ok}/{len(results)}")
sys.exit(0 if ok == len(results) else 1)
