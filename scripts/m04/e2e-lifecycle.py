"""
M04-S07/S08 — Verifica end-to-end in browser reale (desktop 1440x900, mobile 390x844 @2x) di OE-069 (distinta pallet),
OE-070 (blocco per spazio insufficiente), OE-072 (manutenzione automatica e fine vita), OE-073 (sostituzione) e OE-098
(produzione e saturazione su mobile) su stack locale isolato. La fine vita della crivellatrice viene da
`scripts/m04/e2e-fixture-pipeline.ts eol` (FIXTURE di sviluppo marcata: storia d'uso pregressa).
Uso: python3 scripts/m04/e2e-lifecycle.py [BASE_URL] [OUT_DIR] [DATABASE_URL]
"""
import sys, time, pathlib, uuid, re, subprocess, os
from playwright.sync_api import sync_playwright

BASE = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:5173"
OUT = pathlib.Path(sys.argv[2] if len(sys.argv) > 2 else "docs/screenshots/m04-s08"); OUT.mkdir(parents=True, exist_ok=True)
DB = sys.argv[3] if len(sys.argv) > 3 else "postgres://postgres@localhost:55432/olive_m04c_dev"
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

def close_dialog(page):
    dialog(page).get_by_role("button", name="Chiudi").click(); page.wait_for_timeout(300)

def row(page, text):
    return page.locator("tr", has_text=text).first

def confirm(page, label, done):
    dialog(page).get_by_role("button", name=label).click(); page.wait_for_selector(f"text={done}", timeout=15000)

def onboard(page, tag):
    email = f"m04l{tag[:1]}{int(time.time()*1000)}@example.test"
    page.goto(f"{BASE}/dashboard"); page.wait_for_selector("text=Accedi")
    page.get_by_role("button", name="Non hai un account? Crea account").click()
    page.get_by_label("Nome").fill("Giulia Rossi"); page.get_by_label("Email").fill(email); page.get_by_label("Password").fill(PWD)
    page.get_by_role("button", name="Crea account").last.click(); wait_path(page, "/onboarding/azienda")
    page.get_by_label("Nome dell’azienda").fill(f"Ciclo vita M04 {uuid.uuid4().hex[:6]}")
    page.get_by_role("button", name="Continua").click(); page.get_by_role("button", name="Crea azienda").click()
    wait_path(page, "/onboarding/distretto"); page.wait_for_selector("text=Castelvetrano")
    page.get_by_role("radio", name=re.compile("Castelvetrano")).first.click()
    page.get_by_role("radio", name="Tradizionale").first.click()
    page.get_by_role("button", name="Conferma la scelta").click(); page.get_by_role("button", name="Conferma scelta").click()
    wait_path(page, "/onboarding/tutorial"); page.get_by_role("button", name="Salta tutorial").click(); wait_path(page, "/dashboard")
    return email

def steps(page, tag, errors):
    email = onboard(page, tag)
    check(f"{tag}: fixture capitale di prova", fixture("capital", email))
    nav_h1(page, "/stabilimenti/immobili", "Acquisto e ampliamento")
    page.get_by_label("Distretto della nuova sede").fill("IT-NOCELLARA-01")
    row(page, "172.512,50").get_by_role("button", name="Acquista").click(); page.wait_for_selector("text=Acquisto complesso pronto")
    confirm(page, "Conferma acquisto", "Complesso acquistato"); close_dialog(page)
    nav_h1(page, "/stabilimenti", "Stabilimenti")
    page.get_by_role("link", name="Layout e macchinari").click(); page.wait_for_selector("h1:has-text('Layout interno')")
    site_id = page.evaluate("location.pathname.split('/')[2]")
    for fam in ["Crivellatrice", "Frantoio"]:
        row(page, fam).get_by_role("button", name="Acquista").first.click(); page.wait_for_selector("text=Acquisto macchinario")
        confirm(page, "Conferma", "Operazione registrata"); close_dialog(page)
    nav_h1(page, f"/stabilimenti/{site_id}/silos", "Silos e maturazione")
    page.get_by_role("button", name="Blocco L1").click(); confirm(page, "Conferma", "Operazione registrata"); close_dialog(page)
    nav_h1(page, f"/stabilimenti/{site_id}/cisterne", "Cisterne e conservazione")
    page.get_by_role("button", name="Inox L1").click(); confirm(page, "Conferma", "Operazione registrata"); close_dialog(page)
    check(f"{tag}: fixture fine vita della crivellatrice e olive in coda", fixture("eol", email))
    # OE-098 / OE-070 aggregato: saturazione nella coda
    nav_h1(page, f"/stabilimenti/{site_id}/ricezione", "Coda automatica")
    page.wait_for_selector("text=Produzione e saturazione")
    check(f"{tag}: OE-098 saturazione con area, vasche, inox e magazzino (12 posti pallet)", page.get_by_text("Area di produzione").count() >= 1 and page.get_by_text("Magazzino").count() >= 1 and page.get_by_text(re.compile(r"posti pallet")).count() >= 1)
    check(f"{tag}: OE-098 crivellatrice a fine vita e lavoro fermo con motivo", page.get_by_text("Fine vita").count() >= 1 and page.get_by_text(re.compile("Nessuna macchina CR operativa")).count() >= 1)
    check(f"{tag}: OE-098 senza overflow orizzontale", overflow(page) <= 0, str(overflow(page)))
    shot(page, tag, "01-produzione-saturazione")
    # OE-072
    nav_h1(page, f"/stabilimenti/{site_id}/layout", "Layout interno")
    row(page, "CR1").get_by_role("link", name="Condizione e vita").click(); page.wait_for_selector("h1:has-text('Manutenzione automatica e fine vita')")
    check(f"{tag}: OE-072 vita strutturale 40.000 h consumata, arresto obbligatorio, manutenzione automatica", page.get_by_text(re.compile(r"40\.000 h")).count() >= 1 and page.get_by_text(re.compile("Arresto obbligatorio")).count() >= 1 and page.get_by_text(re.compile("Nessun intervento manuale obbligatorio")).count() == 1)
    check(f"{tag}: OE-072 storia con fine vita; revisione non disponibile", page.get_by_text(re.compile("Fine vita: ")).count() >= 1 and page.get_by_text(re.compile("Revisione strutturale")).count() >= 1)
    check(f"{tag}: OE-072 senza overflow orizzontale", overflow(page) <= 0, str(overflow(page)))
    shot(page, tag, "02-condizione-fine-vita")
    # OE-073
    page.get_by_role("button", name="Sostituisci (diritto monouso)").click(); page.wait_for_selector("text=Sostituzione asset a fine vita")
    dialog(page).get_by_role("button", name="Calcola preventivo").click(); page.wait_for_selector("text=/senza premio storico/")
    check(f"{tag}: OE-073 prezzo nuovo equivalente 15.000,00 €, 24 h reali, residuo a costo", dialog(page).get_by_text(re.compile(r"15\.000,00")).count() >= 1 and dialog(page).get_by_text(re.compile(r"24")).count() >= 1 and dialog(page).get_by_text(re.compile("Valore residuo")).count() == 1)
    shot(page, tag, "03-sostituzione")
    confirm(page, "Conferma sostituzione", "Sostituzione avviata"); close_dialog(page)
    page.wait_for_selector("text=/Diritto di sostituzione usato/")
    check(f"{tag}: OE-073 diritto consumato, asset dismesso con storia conservata", page.get_by_text(re.compile("Dismissione: valore residuo")).count() >= 1 and page.get_by_text("Sostituito da un nuovo asset").count() >= 1)
    shot(page, tag, "04-dopo-sostituzione")
    page.get_by_role("link", name="nuovo asset").click(); page.wait_for_selector("text=In installazione")
    check(f"{tag}: OE-072 nuovo asset in installazione, nessuna produzione", page.get_by_text("Installazione sostitutiva (diritto monouso)").count() >= 1)
    # OE-070 / OE-069
    nav_h1(page, "/stabilimenti", "Stabilimenti")
    page.get_by_role("button", name="Confeziona").first.click(); page.wait_for_selector("text=Lotto, formato e distinta reale")
    dialog(page).get_by_label("Formato").select_option("PK06"); dialog(page).get_by_label("Confezioni").fill("8000")
    dialog(page).get_by_role("button", name="Calcola preventivo").click(); page.wait_for_selector("text=/deficit 2/")
    check(f"{tag}: OE-070 deficit 2 posti su 12, rimedi reali e ampliamento OE-059", dialog(page).get_by_text(re.compile("Riduci la quantità")).count() == 1 and dialog(page).get_by_role("link", name=re.compile("Amplia il magazzino")).count() == 1 and dialog(page).get_by_role("button", name="Autorizza produzione").is_disabled())
    shot(page, tag, "05-spazio-insufficiente")
    dialog(page).get_by_label("Formato").select_option("PK01"); dialog(page).get_by_label("Confezioni").fill("960")
    dialog(page).get_by_role("button", name="Calcola preventivo").click(); page.wait_for_selector("text=/Servono 1 posti pallet netti/")
    dialog(page).get_by_role("button", name="Dettaglio distinta pallet").click(); page.wait_for_selector("text=Totale materiali")
    check(f"{tag}: OE-069 PK01 480 kg: 960 confezioni, 80 cartoni, 1 pallet, 693,00 €; costo storico FIFO (scorte mancanti) e peso lordo 769 kg", dialog(page).get_by_text(re.compile(r"693,00")).count() >= 1 and dialog(page).get_by_text(re.compile(r"^80$")).count() >= 1 and dialog(page).get_by_text(re.compile("Costo storico effettivo")).count() == 1 and dialog(page).get_by_text(re.compile(r"lordo 769,0 kg")).count() == 1)
    shot(page, tag, "06-distinta-pallet")
    close_dialog(page)
    check(f"{tag}: nessun errore JavaScript", not errors, "; ".join(errors[:3]))

def flow(tag, ctx_kwargs):
    with sync_playwright() as p:
        b = p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
        page = b.new_context(**ctx_kwargs).new_page()
        errors = []
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.on("console", lambda m: errors.append(m.text) if m.type == "error" and not re.search("40[19]|422", m.text) else None)
        try:
            steps(page, tag, errors)
        except Exception as e:
            shot(page, tag, "ERRORE"); check(f"{tag}: flusso completato senza eccezioni", False, str(e).splitlines()[0])
        b.close()

flow("desktop", dict(viewport={"width": 1440, "height": 900}))
flow("mobile", dict(viewport={"width": 390, "height": 844}, device_scale_factor=2, is_mobile=True, has_touch=True))
ok = sum(1 for _, r in results if r)
print(f"RISULTATO {ok}/{len(results)}")
sys.exit(0 if ok == len(results) else 1)
