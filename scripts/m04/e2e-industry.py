"""
Aggiornato in M04-S04/S06: i controlli su costruzione (OE-060) e maturazione (OE-063), prima rinviati, verificano ora le funzioni attive.
M04-S01/S02/S03 — Verifica end-to-end in browser reale (desktop 1440x900, mobile 390x844 @2x) di OE-003, OE-016,
OE-058 (affitto bloccato dal limite sedi), OE-017, OE-018, OE-019, OE-020, OE-021 (stato vuoto: nessun olio senza
molitura) e OE-022 (preventivo bloccato senza linea IM / primitive M05) su stack locale isolato (DB *_dev locale).
Uso: python3 scripts/m04/e2e-industry.py [BASE_URL] [OUT_DIR]
"""
import sys, time, pathlib, uuid, re
from playwright.sync_api import sync_playwright

BASE = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:5173"
OUT = pathlib.Path(sys.argv[2] if len(sys.argv) > 2 else "docs/screenshots/m04-s03"); OUT.mkdir(parents=True, exist_ok=True)
PWD = "password-sicura-123"
results = []

def check(name, ok, detail=""):
    results.append((name, bool(ok)))
    print(("PASS " if ok else "FAIL ") + name + (f" — {detail}" if detail and not ok else ""))

def wait_path(page, suffix):
    page.wait_for_function("s => location.pathname.endsWith(s)", arg=suffix, timeout=20000)

def shot(page, tag, name):
    page.wait_for_timeout(500); page.screenshot(path=str(OUT / f"{tag}-{name}.png"), full_page=False); print("shot", f"{tag}-{name}")

def overflow(page):
    return page.evaluate("document.documentElement.scrollWidth - document.documentElement.clientWidth")

def nav(page, path, text):
    page.evaluate("p => { history.pushState({}, '', p); dispatchEvent(new PopStateEvent('popstate')); }", path)
    page.wait_for_selector(f"text={text}", timeout=15000)

def dialog(page):
    return page.locator("[role=dialog]").last

def close_dialog(page):
    dialog(page).get_by_role("button", name="Chiudi").click(); page.wait_for_timeout(300)

def onboard(page, tag):
    page.goto(f"{BASE}/dashboard"); page.wait_for_selector("text=Accedi")
    page.get_by_role("button", name="Non hai un account? Crea account").click()
    page.get_by_label("Nome").fill("Giulia Rossi"); page.get_by_label("Email").fill(f"m04{tag[:1]}{int(time.time()*1000)}@example.test"); page.get_by_label("Password").fill(PWD)
    page.get_by_role("button", name="Crea account").last.click(); wait_path(page, "/onboarding/azienda")
    page.get_by_label("Nome dell’azienda").fill(f"Industria M04 {uuid.uuid4().hex[:6]}")
    page.get_by_role("button", name="Continua").click(); page.get_by_role("button", name="Crea azienda").click()
    wait_path(page, "/onboarding/distretto"); page.wait_for_selector("text=Castelvetrano")
    shot(page, tag, "01-starter-scelta")
    page.get_by_role("radio", name=re.compile("Castelvetrano")).first.click()
    page.get_by_role("radio", name="Tradizionale").first.click()
    check(f"{tag}: OE-041 età iniziale T 15 anni mostrata", page.locator("text=/15 anni/").count() >= 1)
    page.get_by_role("button", name="Conferma la scelta").click()
    shot(page, tag, "02-starter-conferma")
    page.get_by_role("button", name="Conferma scelta").click()
    wait_path(page, "/onboarding/tutorial"); page.get_by_role("button", name="Salta tutorial").click(); wait_path(page, "/dashboard")

def nav_h1(page, path, text):
    page.evaluate("p => { history.pushState({}, '', p); dispatchEvent(new PopStateEvent('popstate')); }", path)
    page.wait_for_selector(f"h1:has-text('{text}')", timeout=15000)

def row(page, text):
    return page.locator("tr", has_text=text).first

def confirm(page, label, done):
    dialog(page).get_by_role("button", name=label).click(); page.wait_for_selector(f"text={done}", timeout=15000)

def flow(tag, ctx_kwargs):
    with sync_playwright() as p:
        b = p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
        page = b.new_context(**ctx_kwargs).new_page()
        errors = []
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.on("console", lambda m: errors.append(m.text) if m.type == "error" and not re.search("40[19]|422", m.text) else None)
        onboard(page, tag)
        nav_h1(page, "/stabilimenti", "Stabilimenti")
        check(f"{tag}: OE-003 stato vuoto motivato", page.locator("text=Nessuno stabilimento").count() >= 1)
        shot(page, tag, "03-stabilimenti-vuoto")
        nav_h1(page, "/stabilimenti/immobili", "Acquisto e ampliamento")
        check(f"{tag}: OE-016 complesso L1 al prezzo del registro (172.512,50)", page.get_by_text(re.compile(r"172\.512,50")).count() >= 1)
        check(f"{tag}: OE-016 livelli superiori bloccati con motivo", page.get_by_text(re.compile("Bloccato")).count() >= 3)
        check(f"{tag}: OE-058 affitto con canone 10.350,75 e deposito", page.get_by_text(re.compile(r"10\.350,75")).count() >= 1)
        check(f"{tag}: OE-016 nuova costruzione con SAL disponibile (attivata in M04-S04), finanziamento bloccato (M08)", page.get_by_role("button", name="Preventivo di costruzione").count() == 1 and page.get_by_text(re.compile("M08")).count() >= 1)
        shot(page, tag, "04-immobili")
        page.get_by_label("Distretto della nuova sede").fill("IT-NOCELLARA-01")
        row(page, "172.512,50").get_by_role("button", name="Acquista").click(); page.wait_for_selector("text=Acquisto complesso pronto")
        shot(page, tag, "05-acquisto-dialogo")
        confirm(page, "Conferma acquisto", "Complesso acquistato"); close_dialog(page)
        check(f"{tag}: OE-058 dopo l'acquisto l'affitto è bloccato dal limite sedi", page.get_by_text(re.compile("Limite sedi")).count() >= 1 or page.locator("[title*='Limite sedi'], [aria-label*='Limite sedi']").count() >= 1)
        check(f"{tag}: OE-016 senza overflow orizzontale", overflow(page) <= 0, str(overflow(page)))
        nav_h1(page, "/stabilimenti", "Stabilimenti")
        check(f"{tag}: OE-003 sede principale con tre edifici", page.get_by_text(re.compile("Sede principale")).count() == 1 and page.get_by_text(re.compile("12 posti pallet")).count() == 1)
        check(f"{tag}: intestazione aggiornata dopo l'acquisto (cassa 77.487,50)", page.get_by_text(re.compile(r"77\.487,50")).count() >= 1)
        shot(page, tag, "06-stabilimenti")
        page.get_by_role("link", name="Layout e macchinari").click(); page.wait_for_selector("h1:has-text('Layout interno')")
        row(page, "Crivellatrice").get_by_role("button", name="Acquista").first.click(); page.wait_for_selector("text=Acquisto macchinario")
        shot(page, tag, "07-acquisto-macchina")
        confirm(page, "Conferma", "Operazione registrata"); close_dialog(page)
        page.wait_for_selector("text=Cespiti installati")
        check(f"{tag}: OE-017 CR1 installata con area e capacità reali", row(page, "CR1").count() == 1 and page.get_by_text(re.compile("1/1 slot")).count() >= 1)
        check(f"{tag}: OE-018 FR non acquistabile oltre la liquidità o livello bloccato con motivo", page.get_by_text(re.compile("Bloccato")).count() >= 1)
        check(f"{tag}: OE-017 senza overflow orizzontale", overflow(page) <= 0, str(overflow(page)))
        shot(page, tag, "08-layout")
        page.get_by_role("link", name="Silos e maturazione").first.click(); page.wait_for_selector("h1:has-text('Silos e maturazione')")
        page.get_by_role("button", name="Blocco L1").click(); confirm(page, "Conferma", "Operazione registrata"); close_dialog(page)
        page.wait_for_selector("text=Blocchi silos")
        check(f"{tag}: OE-019 blocco di 6 vasche neutre con matrice vasche (maturazione attivata in M04-S05); interrati bloccati", page.get_by_text(re.compile(r"6 × 3\.000 kg")).count() >= 1 and page.get_by_text(re.compile(r"Vasche \(annata")).count() >= 1 and page.get_by_text(re.compile("livello giocatore 30")).count() >= 1)
        shot(page, tag, "09-silos")
        page.get_by_role("link", name="Cisterne inox").first.click(); page.wait_for_selector("h1:has-text('Cisterne e conservazione')")
        page.get_by_role("button", name="Inox L1").click(); confirm(page, "Conferma", "Operazione registrata"); close_dialog(page)
        page.wait_for_selector("text=Serbatoio vuoto.")
        check(f"{tag}: OE-020 serbatoio inox 10.000 L vuoto, travaso rinviato (OE-067)", page.get_by_text(re.compile(r"10\.000 L")).count() >= 1 and page.get_by_text(re.compile("OE-067")).count() >= 1)
        shot(page, tag, "10-cisterne")
        page.get_by_role("button", name="Laboratorio blend").click(); page.wait_for_selector("text=Ingredienti insufficienti")
        check(f"{tag}: OE-021 blend: ingredienti insufficienti senza olio, conferma disabilitata", dialog(page).get_by_role("button", name="Avvia blend").is_disabled())
        shot(page, tag, "11-blend")
        close_dialog(page)
        nav_h1(page, "/stabilimenti", "Stabilimenti")
        page.get_by_role("button", name="Configura confezionamento").click(); page.wait_for_selector("text=Configurazione confezionamento")
        dialog(page).get_by_role("button", name="Calcola preventivo").click(); page.wait_for_selector("text=/Nessuna linea IM/")
        check(f"{tag}: OE-022 senza linea IM: autorizzazione bloccata con motivo (e M05)", dialog(page).get_by_text(re.compile("M05")).count() >= 1 and dialog(page).get_by_role("button", name="Autorizza produzione").is_disabled())
        shot(page, tag, "12-confezionamento")
        close_dialog(page)
        check(f"{tag}: nessun errore JavaScript", not errors, "; ".join(errors[:3]))
        b.close()

flow("desktop", dict(viewport={"width": 1440, "height": 900}))
flow("mobile", dict(viewport={"width": 390, "height": 844}, device_scale_factor=2, is_mobile=True, has_touch=True))
ok = sum(1 for _, r in results if r)
print(f"RISULTATO {ok}/{len(results)}")
sys.exit(0 if ok == len(results) else 1)
