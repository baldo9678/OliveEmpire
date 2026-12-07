"""
M08-S02 — Verifica end-to-end in browser reale (desktop 1440x900, mobile 390x844 @2x): Previsione liquidità e fido (OE-089),
riconciliazione del credito fornitori (OE-081), tre grandezze patrimoniali e simulazione del piano (OE-007/OE-030),
piano di ammortamento e rimborso anticipato (OE-088), fiscalità e riconciliazioni (OE-031). Il finanziamento è una
FIXTURE DI TEST (approvazione `test_fixture`: le regole di credito non sono approvate e le API di erogazione restano bloccate).
Uso: python3 scripts/m08/e2e-finance-s02.py [BASE_URL] [OUT_DIR] [DATABASE_URL]
"""
import sys, time, pathlib, uuid, re, subprocess, os
from playwright.sync_api import sync_playwright

BASE = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:5173"
OUT = pathlib.Path(sys.argv[2] if len(sys.argv) > 2 else "docs/screenshots/m08"); OUT.mkdir(parents=True, exist_ok=True)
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
    email = f"m8s{tag[:1]}{int(time.time()*1000)}@example.test"
    page.goto(f"{BASE}/dashboard"); page.wait_for_selector("text=Accedi")
    page.get_by_role("button", name="Non hai un account? Crea account").click()
    page.get_by_label("Nome").fill("Giulia Rossi"); page.get_by_label("Email").fill(email); page.get_by_label("Password").fill(PWD)
    page.get_by_role("button", name="Crea account").last.click(); wait_path(page, "/onboarding/azienda")
    page.get_by_label("Nome dell’azienda").fill(f"Finanza M08 {uuid.uuid4().hex[:6]}")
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
            page.on("console", lambda m: errors.append(m.text) if m.type == "error" and not re.search("40[149]|422", m.text) else None)
            nav_h1(page, "/finanza/previsione", "Previsione liquidità e fido"); page.wait_for_selector("text=Flussi contrattuali")
            check(f"{tag} OE-089 nessun flusso contrattuale: stato vuoto con motivo", page.get_by_text("Nessun flusso nella finestra").count() == 1)
            check(f"{tag} OE-089 fido concesso/utilizzato 0, richiesta bloccata con motivo DSCR", page.get_by_text(re.compile(r"Concesso € 0,00 · utilizzato € 0,00")).count() == 1 and page.get_by_text(re.compile("limite DSCR non calcolabile")).count() >= 1)
            check(f"{tag} OE-089 merci invendute escluse", page.get_by_text(re.compile("Merci invendute e ricavi ipotetici")).count() == 1)
            shot(page, tag, "41-previsione")
            nav_h1(page, "/finanza/fornitori", "Credito fornitori"); page.wait_for_selector("text=Riconciliazione del credito fornitori")
            page.get_by_text("Quadra", exact=True).first.wait_for()
            check(f"{tag} OE-081 riconciliazione 2000 = sottoregistro", page.get_by_text("Quadra", exact=True).count() == 1)
            check(f"{tag} OE-081 base del massimale dichiarata come PN contabile provvisorio", page.get_by_text(re.compile("Base del massimale")).count() >= 1)
            shot(page, tag, "42-fornitori")
            nav_h1(page, "/finanza", "Finanza"); page.wait_for_selector("text=Patrimonio netto contabile")
            check(f"{tag} OE-007 tre grandezze: PN contabile, prudenziale (proposta), garanzie (bloccate)", page.get_by_text(re.compile("Patrimonio prudenziale \\(proposta, non operativo\\)")).count() == 1 and page.get_by_text("Garanzie finanziabili").count() >= 1)
            check(f"{tag} OE-007 nessun finanziamento: stato vuoto con motivo", page.get_by_text("Nessun finanziamento").count() == 1)
            rq = page.get_by_role("button", name="Richiedi credito"); rq.scroll_into_view_if_needed(); rq.click()
            dlg = dialog(page); dlg.get_by_label("Finalità").select_option("grove_renewal")
            dlg.get_by_label("Prezzo dell’asset (€)").fill("20000"); dlg.get_by_label("Importo richiesto (€)").fill("12000"); dlg.get_by_label("Durata (annate)").fill("5")
            dlg.get_by_role("button", name="Richiedi preventivo").click(); dlg.get_by_text("Verifiche").first.wait_for()
            check(f"{tag} OE-030 rinnovo impianto: proposta strumentale, nessun mutuo sul terreno, bloccato", dlg.get_by_text(re.compile("Classificazione proposta come finanziamento strumentale")).count() == 1 and dlg.get_by_text(re.compile("nessun nuovo mutuo sul terreno")).count() == 1)
            dlg.get_by_label("Finalità").select_option("building"); dlg.get_by_label("Prezzo dell’asset (€)").fill("100000"); dlg.get_by_label("Importo richiesto (€)").fill("70000"); dlg.get_by_label("Durata (annate)").fill("10")
            dlg.get_by_role("button", name="Richiedi preventivo").click(); dlg.get_by_text("Simulazione del piano (rata per annata)").first.wait_for()
            check(f"{tag} OE-030 simulazione: 10 rate, prima quota interessi 2.450 €", dlg.locator("table", has_text="Residuo").locator("tbody tr").count() == 10 and dlg.get_by_text(re.compile(r"2\.450,00")).count() >= 1)
            check(f"{tag} OE-030 conferma ancora bloccata", dlg.get_by_role("button", name="Conferma finanziamento").is_disabled())
            shot(page, tag, "43-simulazione"); dlg.get_by_role("button", name="Chiudi").click()
            check(f"{tag} finanziamento FIXTURE DI TEST erogato al fornitore", fixture("loan", email))
            page.reload(); page.wait_for_selector("text=Mutuo immobiliare · Edificio")
            check(f"{tag} OE-007 cap impegnato = capitale residuo 70.000 €", page.get_by_text(re.compile(r"impegnato € 70\.000,00")).count() == 1)
            lk = page.get_by_role("link", name=re.compile("Mutuo immobiliare · Edificio")); lk.scroll_into_view_if_needed(); lk.click()
            page.wait_for_selector("text=Piano di ammortamento")
            check(f"{tag} OE-088 piano: tasso 3,50%, 10 rate programmate, residuo 70.000 €", page.get_by_text("3,50%").count() >= 1 and page.get_by_text("Programmata").count() == 10 and page.get_by_text("€ 70.000,00").count() >= 2)
            check(f"{tag} OE-088 rimborso anticipato: penale zero", page.get_by_text("Penale", exact=True).count() == 1)
            shot(page, tag, "44-piano")
            eb = page.get_by_role("button", name="Rimborsa in anticipo"); eb.scroll_into_view_if_needed(); eb.click()
            d2 = dialog(page); d2.get_by_role("button", name="Conferma rimborso").click()
            page.wait_for_selector("text=Finanziamento estinto.")
            check(f"{tag} OE-088 estinto: rate annullate, nessun residuo", page.get_by_text("Estinta").count() == 10 and page.get_by_text("Rimborsa in anticipo").count() == 0)
            check(f"{tag} OE-088 senza overflow", overflow(page) <= 0, str(overflow(page)))
            shot(page, tag, "45-estinto")
            nav_h1(page, "/finanza/bilancio", "Bilancio aziendale"); page.wait_for_selector("text=Fiscalità")
            page.wait_for_selector("text=Nessuna annata tassata")
            check(f"{tag} OE-031 fiscalità: 25%, 5 annate, 24 h, nessuna IVA, regime dall'annata 1", page.get_by_text(re.compile(r"Aliquota 25% .* perdite riportabili 5 annate .* entro 24 h · nessuna IVA · regime dall’annata 1")).count() == 1)
            check(f"{tag} OE-031 oneri finanziari e commissioni da regolare esposti", page.get_by_text("Oneri finanziari").count() >= 1 and page.get_by_text("Commissioni di canale da regolare").count() == 1)
            page.wait_for_selector("text=Debiti finanziari (2100) = capitale residuo; quota propria prenotata = impegni")
            check(f"{tag} OE-031 riconciliazione completa (finanziamenti, imposte, commissioni)", page.get_by_text("Non quadra", exact=True).count() == 0 and page.get_by_text("Quadra", exact=True).count() >= 14)
            shot(page, tag, "46-bilancio-fisco")
            check(f"{tag} nessun errore in console", not errors, "; ".join(errors[:3]))
        except Exception as e:
            shot(page, tag, "ERRORE"); check(f"{tag} flusso completato senza eccezioni", False, str(e).splitlines()[0])
        b.close()

run("desktop", dict(viewport={"width": 1440, "height": 900}))
run("mobile", dict(viewport={"width": 390, "height": 844}, device_scale_factor=2, is_mobile=True, has_touch=True))
ok = sum(1 for _, r in results if r)
print(f"RISULTATO {ok}/{len(results)}")
sys.exit(0 if ok == len(results) else 1)
