"""
Aggiornato con la 3.5.22.4: il preventivo di costruzione non ha più tranche SAL.
M04-S04/S05/S06 — Verifica end-to-end in browser reale (desktop 1440x900, mobile 390x844 @2x) di OE-059 (ampliamento
magazzino), OE-060 (preventivo costruzione; senza SAL dalla 3.5.22.4), OE-061 (coda automatica), OE-062 (esito), OE-019/OE-063 (matrice
vasche e avvio cumulativo), OE-064 (secondarie), OE-066 (analisi olio) e OE-067 (travaso) su stack locale isolato.
Le olive arrivano da `scripts/m04/e2e-fixture-pipeline.ts` (FIXTURE di sviluppo marcata, retrodatata entro l'annata).
Uso: python3 scripts/m04/e2e-pipeline.py [BASE_URL] [OUT_DIR] [DATABASE_URL]
"""
import sys, time, pathlib, uuid, re, subprocess, os
from playwright.sync_api import sync_playwright

BASE = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:5173"
OUT = pathlib.Path(sys.argv[2] if len(sys.argv) > 2 else "docs/screenshots/m04-s06"); OUT.mkdir(parents=True, exist_ok=True)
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
    email = f"m04p{tag[:1]}{int(time.time()*1000)}@example.test"
    page.goto(f"{BASE}/dashboard"); page.wait_for_selector("text=Accedi")
    page.get_by_role("button", name="Non hai un account? Crea account").click()
    page.get_by_label("Nome").fill("Giulia Rossi"); page.get_by_label("Email").fill(email); page.get_by_label("Password").fill(PWD)
    page.get_by_role("button", name="Crea account").last.click(); wait_path(page, "/onboarding/azienda")
    page.get_by_label("Nome dell’azienda").fill(f"Filiera M04 {uuid.uuid4().hex[:6]}")
    page.get_by_role("button", name="Continua").click(); page.get_by_role("button", name="Crea azienda").click()
    wait_path(page, "/onboarding/distretto"); page.wait_for_selector("text=Castelvetrano")
    page.get_by_role("radio", name=re.compile("Castelvetrano")).first.click()
    page.get_by_role("radio", name="Tradizionale").first.click()
    page.get_by_role("button", name="Conferma la scelta").click(); page.get_by_role("button", name="Conferma scelta").click()
    wait_path(page, "/onboarding/tutorial"); page.get_by_role("button", name="Salta tutorial").click(); wait_path(page, "/dashboard")
    return email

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

def steps(page, tag, errors):
        email = onboard(page, tag)
        check(f"{tag}: fixture capitale di prova", fixture("capital", email))
        nav_h1(page, "/stabilimenti/immobili", "Acquisto e ampliamento")
        page.get_by_label("Distretto della nuova sede").fill("IT-NOCELLARA-01")
        # OE-060
        page.get_by_role("button", name="Preventivo di costruzione").click(); page.wait_for_selector("text=Costruzione nuova sede")
        dialog(page).get_by_role("button", name="Calcola preventivo").click(); page.wait_for_selector("text=/Liquidità prenotata all’avvio/")
        check(f"{tag}: OE-060 preventivo: costo complessivo, terreno, liquidità prenotata al 100% (3.5.22.4, niente SAL), finanziamento M08", dialog(page).get_by_text(re.compile("Costo complessivo")).count() >= 1 and dialog(page).get_by_text(re.compile("terreno")).count() >= 1 and dialog(page).get_by_text(re.compile("M08")).count() >= 1 and dialog(page).get_by_text(re.compile("Tranche")).count() == 0)
        shot(page, tag, "01-costruzione-sal")
        dialog(page).get_by_label("Produzione (livello)").fill("5"); dialog(page).get_by_role("button", name="Calcola preventivo").click(); page.wait_for_selector("text=/non sbloccato al livello giocatore 1/")
        check(f"{tag}: OE-060 produzione L5 bloccata al livello giocatore 1 (conferma disabilitata)", dialog(page).get_by_role("button", name="Avvia cantiere").is_disabled())
        close_dialog(page)
        row(page, "172.512,50").get_by_role("button", name="Acquista").click(); page.wait_for_selector("text=Acquisto complesso pronto")
        confirm(page, "Conferma acquisto", "Complesso acquistato"); close_dialog(page)
        page.wait_for_selector("text=Ampliamenti delle sedi")
        mag = row(page, "Magazzino · IT")
        check(f"{tag}: OE-059 ampliamento magazzino L1 → L2 a 29.800,00 € in 12 h, indipendente (bloccato solo dal livello giocatore 1)", mag.count() == 1 and mag.get_by_text(re.compile(r"29\.800,00")).count() == 1 and mag.get_by_text(re.compile("12 h reali")).count() == 1)
        shot(page, tag, "02-ampliamenti")
        nav_h1(page, "/stabilimenti", "Stabilimenti")
        page.get_by_role("link", name="Layout e macchinari").click(); page.wait_for_selector("h1:has-text('Layout interno')")
        site_id = page.evaluate("location.pathname.split('/')[2]")
        for fam in ["Crivellatrice", "Frantoio"]:
            row(page, fam).get_by_role("button", name="Acquista").first.click(); page.wait_for_selector("text=Acquisto macchinario")
            confirm(page, "Conferma", "Operazione registrata"); close_dialog(page)
        nav_h1(page, f"/stabilimenti/{site_id}/silos", "Silos e maturazione")
        page.get_by_role("button", name="Blocco L1").click(); confirm(page, "Conferma", "Operazione registrata"); close_dialog(page)
        nav_h1(page, f"/stabilimenti/{site_id}/cisterne", "Cisterne e conservazione")
        for _ in range(2):
            page.get_by_role("button", name="Inox L1").click(); confirm(page, "Conferma", "Operazione registrata"); close_dialog(page)
        check(f"{tag}: fixture olive fresche in coda e campagna DO retrodatate", fixture("olives", email))
        # OE-061 / OE-062
        nav_h1(page, f"/stabilimenti/{site_id}/ricezione", "Coda automatica")
        page.wait_for_selector("text=Lavori")
        check(f"{tag}: OE-061 crivellatura e molitura con capacità e tre lavori completati", page.get_by_text(re.compile("kg/h reale")).count() >= 2 and page.locator("tr", has_text="Completato").count() == 3)
        check(f"{tag}: OE-061 politica d'ingresso e filtro selezionabili", page.get_by_role("button", name="Solo mensa").count() == 1 and page.get_by_role("button", name="Attiva filtro integrato").count() == 1)
        check(f"{tag}: OE-061 senza overflow orizzontale", overflow(page) <= 0, str(overflow(page)))
        shot(page, tag, "03-coda")
        row(page, "mensa medie").get_by_role("link", name="Esito").click(); page.wait_for_selector("h1:has-text('Esito crivellatura')")
        check(f"{tag}: OE-062 esito 2.000 kg nelle vasche con costo e genealogia", page.get_by_text(re.compile(r"2\.000")).count() >= 1 and page.get_by_text(re.compile("Lotti prodotti")).count() == 1)
        shot(page, tag, "04-esito-crivellatura")
        # OE-019 / OE-063 / OE-064
        nav_h1(page, f"/stabilimenti/{site_id}/silos", "Silos e maturazione")
        page.wait_for_selector("text=/Vasche \\(annata/")
        check(f"{tag}: OE-019 matrice vasche: grandi DO mature, medie in attesa", page.get_by_text(re.compile("Dolcificazione intere")).count() >= 1 and page.get_by_role("button", name=re.compile("Nocellara · medio")).count() == 1)
        shot(page, tag, "05-matrice-vasche")
        page.get_by_role("button", name=re.compile("Nocellara · medio")).click(); page.wait_for_selector("text=Avvio cumulativo della maturazione >> nth=-1")
        dialog(page).get_by_label("Metodo").select_option("GR")
        dialog(page).get_by_role("button", name="Calcola anteprima").click(); page.wait_for_selector("text=Costo del trattamento")
        check(f"{tag}: OE-063 anteprima GR con resa, scarto, costo, durata 70 h", dialog(page).get_by_text(re.compile("Scarto")).count() == 1 and dialog(page).get_by_text(re.compile("70")).count() >= 1)
        shot(page, tag, "06-campagna-anteprima")
        confirm(page, "Autorizza campagna", "Campagna avviata"); close_dialog(page)
        page.wait_for_selector("text=in maturazione")
        check(f"{tag}: OE-063 vasca media in maturazione dopo la conferma", page.get_by_text("in maturazione").count() >= 1)
        row(page, "Dolcificazione · intere").get_by_role("button", name="Trasforma").click(); page.wait_for_selector("text=Trasformazione secondaria")
        check(f"{tag}: OE-064 per DO solo i percorsi del registro (schiacciate SC)", dialog(page).locator("option").count() == 1 and dialog(page).get_by_text(re.compile("schiacciate")).count() >= 1)
        dialog(page).get_by_role("button", name="Calcola anteprima").click(); page.wait_for_selector("text=/SC: /")
        check(f"{tag}: OE-064 catena SC con resa e costo prima della conferma; senza macchina SC la conferma è bloccata", dialog(page).get_by_text(re.compile("Manca la macchina SC")).count() >= 1 and dialog(page).get_by_role("button", name="Autorizza catena").is_disabled())
        shot(page, tag, "07-secondaria")
        close_dialog(page)
        # OE-020 / OE-066 / OE-067
        nav_h1(page, f"/stabilimenti/{site_id}/cisterne", "Cisterne e conservazione")
        page.get_by_role("link", name="Analisi").first.click(); page.wait_for_selector("h1:has-text('Analisi chimica')")
        check(f"{tag}: OE-066 analisi con classe, fenoli, evoluzione e generazione dal frantoio", page.get_by_text(re.compile("Fenoli")).count() >= 1 and page.get_by_text(re.compile("Evoluzione prevista")).count() == 1 and page.get_by_text(re.compile("condizione frantoio")).count() == 1)
        check(f"{tag}: OE-066 senza overflow orizzontale", overflow(page) <= 0, str(overflow(page)))
        shot(page, tag, "08-analisi-olio")
        page.get_by_role("link", name="Torna alle cisterne").click(); page.wait_for_selector("h1:has-text('Cisterne e conservazione')")
        page.get_by_role("button", name="Travasa").first.click(); page.wait_for_selector("text=Travaso sfuso")
        dialog(page).get_by_label("Quantità").fill("100")
        dialog(page).get_by_role("button", name="Calcola costo").click(); page.wait_for_selector("text=Costo di processo")
        check(f"{tag}: OE-067 costo 1,00 € per 100 L; fusti/IBC bloccati M05", dialog(page).get_by_text(re.compile(r"1,00")).count() >= 1 and dialog(page).get_by_text(re.compile("M05")).count() >= 1)
        shot(page, tag, "09-travaso")
        confirm(page, "Travasa", "Travaso eseguito"); close_dialog(page)
        page.wait_for_timeout(800)
        check(f"{tag}: OE-067 dopo il travaso due serbatoi con olio", page.locator("text=Serbatoio vuoto.").count() == 0)
        shot(page, tag, "10-cisterne-dopo-travaso")
        check(f"{tag}: nessun errore JavaScript", not errors, "; ".join(errors[:3]))

flow("desktop", dict(viewport={"width": 1440, "height": 900}))
flow("mobile", dict(viewport={"width": 390, "height": 844}, device_scale_factor=2, is_mobile=True, has_touch=True))
ok = sum(1 for _, r in results if r)
print(f"RISULTATO {ok}/{len(results)}")
sys.exit(0 if ok == len(results) else 1)
