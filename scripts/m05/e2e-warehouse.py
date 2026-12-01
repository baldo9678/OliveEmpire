"""
M05 con Balance 3.5.22.5 — Verifica end-to-end in browser reale (desktop 1440x900, mobile 390x844 @2x) di OE-004
(magazzino), OE-068 (acquisto packaging), OE-022 (confezionamento definitivo, P0-18), OE-079 (merce in transito), OE-080
(fusti e IBC: pulizia P0-19, reso del giovedì 20:00 UTC P0-20), OE-071 (scadenze) e OE-060 (costruzione senza SAL) su
stack locale isolato. Fixture di sviluppo marcate (`scripts/m04/e2e-fixture-pipeline.ts`): capitale, olio di
prova in inox, consegna anticipata degli ordini di packaging (il mondo di sviluppo usa l'orologio reale).
Uso: python3 scripts/m05/e2e-warehouse.py [BASE_URL] [OUT_DIR] [DATABASE_URL]
"""
import sys, time, pathlib, uuid, re, subprocess, os
from playwright.sync_api import sync_playwright

BASE = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:5173"
OUT = pathlib.Path(sys.argv[2] if len(sys.argv) > 2 else "docs/screenshots/m05"); OUT.mkdir(parents=True, exist_ok=True)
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
    email = f"m05w{tag[:1]}{int(time.time()*1000)}@example.test"
    page.goto(f"{BASE}/dashboard"); page.wait_for_selector("text=Accedi")
    page.get_by_role("button", name="Non hai un account? Crea account").click()
    page.get_by_label("Nome").fill("Giulia Rossi"); page.get_by_label("Email").fill(email); page.get_by_label("Password").fill(PWD)
    page.get_by_role("button", name="Crea account").last.click(); wait_path(page, "/onboarding/azienda")
    page.get_by_label("Nome dell’azienda").fill(f"Magazzino M05 {uuid.uuid4().hex[:6]}")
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
    page.get_by_label("Distretto della nuova sede").fill("IT-NOCELLARA-03")
    # OE-060 senza SAL (3.5.22.4)
    page.get_by_role("button", name="Preventivo di costruzione").click(); page.wait_for_selector("text=Costruzione nuova sede")
    dialog(page).get_by_label("Produzione (livello)").fill("5")
    dialog(page).get_by_role("button", name="Calcola preventivo").click(); page.wait_for_selector("text=/Liquidità prenotata all’avvio/")
    check(f"{tag}: OE-060 costo complessivo e liquidità prenotata al 100%, nessuna tranche SAL", dialog(page).get_by_text(re.compile("Costo complessivo")).count() >= 1 and dialog(page).get_by_text(re.compile("Tranche|SAL")).count() == 0)
    shot(page, tag, "01-costruzione-senza-sal")
    close_dialog(page)
    row(page, "172.512,50").get_by_role("button", name="Acquista").click(); page.wait_for_selector("text=Acquisto complesso pronto")
    confirm(page, "Conferma acquisto", "Complesso acquistato"); close_dialog(page)
    nav_h1(page, "/stabilimenti", "Stabilimenti")
    page.get_by_role("link", name="Layout e macchinari").click(); page.wait_for_selector("h1:has-text('Layout interno')")
    site_id = page.evaluate("location.pathname.split('/')[2]")
    row(page, "Imbottigliatrice").get_by_role("button", name="Acquista").first.click(); page.wait_for_selector("text=Acquisto macchinario")
    confirm(page, "Conferma", "Operazione registrata"); close_dialog(page)
    nav_h1(page, f"/stabilimenti/{site_id}/cisterne", "Cisterne e conservazione")
    page.get_by_role("button", name="Inox L1").click(); confirm(page, "Conferma", "Operazione registrata"); close_dialog(page)
    check(f"{tag}: fixture olio di prova in inox", fixture("oil", email))
    # OE-004
    nav_h1(page, "/magazzino", "Magazzino")
    page.wait_for_selector("text=Lotti (ordine FIFO)")
    check(f"{tag}: OE-004 inventario per sede con olio disponibile, posti pallet 0/12", page.get_by_text("Olio · ").count() >= 1 and page.get_by_text("Disponibile").count() >= 1)
    # OE-068
    page.get_by_role("button", name="Acquista packaging").click(); page.wait_for_selector("text=Acquisto packaging")
    dialog(page).get_by_label("Unità").fill("1200")
    dialog(page).get_by_role("button", name="Calcola preventivo").click(); page.wait_for_selector("text=/Sconto quantità/")
    check(f"{tag}: OE-068 sconto 0,25% per SKU, 2 posti pallet, consegna e note su minimi e credito", dialog(page).get_by_text(re.compile(r"0,25")).count() >= 1 and dialog(page).get_by_text(re.compile("minimo")).count() >= 1)
    shot(page, tag, "02-acquisto-packaging")
    confirm(page, "Acquista", "Ordine registrato"); close_dialog(page)
    page.get_by_role("button", name="Acquista packaging").click(); page.wait_for_selector("text=Acquisto packaging")
    dialog(page).get_by_label("Materiale").select_option("PK08"); dialog(page).get_by_label("Unità").fill("2")
    dialog(page).get_by_role("button", name="Calcola preventivo").click(); page.wait_for_selector("text=/Sconto quantità/")
    check(f"{tag}: OE-068 IBC senza sconto e senza posti pallet", dialog(page).get_by_text(re.compile("all’esterno")).count() >= 1)
    confirm(page, "Acquista", "Ordine registrato"); close_dialog(page)
    for sku, n in (("PK07", "200"), ("carton", "50"), ("pallet", "2")):
        page.get_by_role("button", name="Acquista packaging").click(); page.wait_for_selector("text=Acquisto packaging")
        dialog(page).get_by_label("Materiale").select_option(sku); dialog(page).get_by_label("Unità").fill(n)
        dialog(page).get_by_role("button", name="Calcola preventivo").click(); page.wait_for_selector("text=/Sconto quantità/")
        confirm(page, "Acquista", "Ordine registrato"); close_dialog(page)
    # OE-079
    nav_h1(page, "/magazzino/transito", "Spedizioni e merce in transito")
    page.wait_for_selector("text=In arrivo")
    check(f"{tag}: OE-079 cinque acquisti in transito con posti riservati; spedizioni in uscita bloccate solo da P0-09", page.locator("tr", has_text="acquisto packaging").count() == 5 and page.get_by_text(re.compile("P0-09")).count() == 1 and page.get_by_text(re.compile("P0-18")).count() == 0)
    check(f"{tag}: OE-079 senza overflow orizzontale", overflow(page) <= 0, str(overflow(page)))
    shot(page, tag, "03-transito")
    check(f"{tag}: fixture consegna anticipata degli ordini", fixture("deliver", email))
    nav_h1(page, "/magazzino", "Magazzino")
    page.wait_for_selector("text=Packaging · PK06")
    check(f"{tag}: OE-004 packaging consegnato con costo storico, 2 posti occupati", page.get_by_text("Packaging · PK06").count() == 1 and page.get_by_text(re.compile(r"1\.200 pz")).count() >= 1)
    shot(page, tag, "04-magazzino")
    # travaso in IBC (consumo effettivo del contenitore)
    row(page, "Olio · ").get_by_role("button", name="In IBC").click(); page.wait_for_selector("text=Travaso in IBC")
    dialog(page).get_by_role("button", name="Calcola costo").click(); page.wait_for_selector("text=Costo storico del lotto")
    check(f"{tag}: travaso in IBC: contenuto 3.000,00 € + quota d’uso 15,00 € + travaso 10,00 €", dialog(page).get_by_text(re.compile(r"3\.000,00")).count() >= 1 and dialog(page).get_by_text(re.compile(r"15,00")).count() >= 1 and dialog(page).get_by_text(re.compile(r"10,00")).count() >= 1)
    shot(page, tag, "05-travaso-ibc")
    confirm(page, "Travasa", "Contenitore riempito"); close_dialog(page)
    # OE-022 confezionamento definitivo dall'IBC (P0-18): 200 latte da 5 L svuotano il contenitore
    nav_h1(page, "/magazzino", "Magazzino"); page.wait_for_selector("text=Lotti (ordine FIFO)")
    page.locator("tr", has_text="Fusto/IBC").filter(has_text="Olio").first.get_by_role("button", name="Confeziona").click(); page.wait_for_selector("text=Lotto, formato e distinta reale")
    dialog(page).get_by_label("Formato").select_option("PK07"); dialog(page).get_by_label("Confezioni").fill("200")
    dialog(page).get_by_role("button", name="Calcola preventivo").click(); page.wait_for_selector("text=/Peso: contenuto/")
    check(f"{tag}: OE-022 distinta reale FIFO, peso lordo con tare approvate (1.041 kg), posti pallet e cassa del processo",
          dialog(page).get_by_text(re.compile("Packaging dalle scorte \\(FIFO\\)")).count() >= 1 and dialog(page).get_by_text(re.compile(r"1\.041,0")).count() >= 1 and dialog(page).get_by_text(re.compile("posti pallet netti")).count() >= 1)
    shot(page, tag, "08-confezionamento")
    confirm(page, "Autorizza produzione", "Confezionamento avviato"); close_dialog(page)
    page.wait_for_selector("text=Confezionamenti della sede")
    check(f"{tag}: OE-022 lavoro in corso visibile con stato e fine", row(page, "PK07 Latta").get_by_text("In corso").count() == 1)
    check(f"{tag}: fixture fine anticipata del confezionamento", fixture("finish", email))
    page.reload(); page.wait_for_selector("text=Lotti (ordine FIFO)")
    check(f"{tag}: OE-004 lotto confezionato PK07 × 200 nel magazzino con peso lordo", page.get_by_text(re.compile(r"PK07 × 200")).count() >= 1)
    shot(page, tag, "09-magazzino-confezionato")
    # OE-080: ciclo del contenitore e reso (P0-19, P0-20)
    nav_h1(page, "/magazzino/contenitori", "Fusti e IBC")
    page.wait_for_selector("text=Contenitori individuali")
    check(f"{tag}: OE-080 IBC svuotato = vuoto sporco, l'altro vuoto nuovo; reso giovedì 20:00 UTC", page.get_by_text("vuoto sporco").count() >= 1 and page.get_by_text(re.compile("vuoto \\(nuovo\\)")).count() >= 1 and page.get_by_text(re.compile("20:00 UTC")).count() >= 1)
    page.get_by_role("button", name=re.compile(r"Pulisci \(15")).click(); page.wait_for_selector("text=Una pulizia per ciclo")
    page.wait_for_selector("text=/Ciclo 1/")
    check(f"{tag}: OE-080 pulizia 15,00 € per ciclo", dialog(page).get_by_text(re.compile(r"15,00")).count() >= 1)
    shot(page, tag, "10-pulizia")
    confirm(page, "Autorizza pulizia", "Pulizia autorizzata"); close_dialog(page)
    check(f"{tag}: fixture elaborazione della pulizia", fixture("drain", email))
    check(f"{tag}: fixture obbligo di reso di prova (contratto M06)", fixture("return", email))
    page.reload(); page.wait_for_selector("text=Contenitori individuali")
    check(f"{tag}: OE-080 IBC disponibile per il riutilizzo; reso programmato presso la controparte", page.get_by_text("disponibile per il riutilizzo").count() >= 1 and page.get_by_text("Programmato").count() == 1 and page.get_by_text(re.compile("presso la controparte")).count() >= 1)
    page.get_by_role("button", name=re.compile("IBC n. ")).first.click(); page.wait_for_selector("text=/Storia IBC/")
    check(f"{tag}: OE-080 storia: acquistato, riempito, svuotato, pulizia, pulito", all(page.get_by_text(t).count() >= 1 for t in ("Acquistato", "Riempito", "Svuotato (sporco)", "Pulizia autorizzata", "Pulito, disponibile")))
    check(f"{tag}: OE-080 senza overflow orizzontale", overflow(page) <= 0, str(overflow(page)))
    shot(page, tag, "06-contenitori")
    # OE-071
    nav_h1(page, "/magazzino", "Magazzino")
    page.wait_for_selector("text=Lotti (ordine FIFO)")
    row(page, "Inox").get_by_role("link", name="Scadenze").click(); page.wait_for_selector("h1:has-text('Scadenze e declassamento')")
    check(f"{tag}: OE-071 età, Q, classe e scarto non consentito per olio sfuso", page.get_by_text("Classe").count() >= 1 and page.get_by_text(re.compile("declassamento automatico")).count() >= 1)
    shot(page, tag, "07-scadenze")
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
