"""
M08-S01 — Verifica end-to-end in browser reale (desktop 1440x900, mobile 390x844 @2x): Finanza (OE-007: liquidità contabile,
prenotata e disponibile; credito commerciale e bancario), preventivo di credito (OE-030, conferma bloccata), Bilancio
(OE-031: stato patrimoniale, conto economico, rendiconto, indicatori, storico, riconciliazione). Solo servizi reali:
onboarding, acquisto della sede, cantiere del centro vendita. Nessuna fixture contabile.
Uso: python3 scripts/m08/e2e-finance.py [BASE_URL] [OUT_DIR] [DATABASE_URL]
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
    email = f"m8f{tag[:1]}{int(time.time()*1000)}@example.test"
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
            nav_h1(page, "/finanza", "Finanza"); page.wait_for_selector("text=Liquidità disponibile")
            check(f"{tag} OE-007 liquidità contabile = disponibile, prenotata 0", page.locator("article", has_text="Liquidità prenotata").get_by_text("€ 0,00", exact=True).count() == 1 and page.locator("article", has_text="Liquidità contabile").inner_text().split("\n")[1] == page.locator("article", has_text="Liquidità disponibile").inner_text().split("\n")[1])
            check(f"{tag} OE-007 credito bancario (3.5.22.10): rating BBB dinamico di partenza, mutuo dalla conferma dell'acquisto, fido bloccato", page.get_by_text("BBB", exact=True).count() >= 1 and page.get_by_text("Mutuo immobiliare").count() == 1 and page.get_by_text(re.compile("MIG-DISC-31")).count() >= 1)
            check(f"{tag} OE-007 credito commerciale distinto", page.get_by_text("Credito commerciale (fornitori)").count() == 1)
            check(f"{tag} OE-007 scadenziario vuoto con motivo", page.get_by_text("Nessuna scadenza").count() == 1)
            shot(page, tag, "31-finanza")
            check(f"{tag} sede acquistata con il servizio reale", fixture("site", email))
            nav_h1(page, "/commerciale/retail", "Centro vendita diretta"); page.wait_for_selector("text=Apri un centro vendita")
            b0 = page.get_by_role("button", name="Avvia costruzione").first; b0.scroll_into_view_if_needed(); b0.click(); page.wait_for_selector("text=Costruzione avviata")
            nav_h1(page, "/finanza", "Finanza"); page.wait_for_selector("text=Liquidità disponibile")
            check(f"{tag} intestazione aggiornata: cassa disponibile = disponibile della Finanza", page.get_by_test_id("header-cash").inner_text().strip() == page.locator("article", has_text="Liquidità disponibile").inner_text().split("\n")[1].strip(), page.get_by_test_id("header-cash").inner_text() + " vs " + page.locator("article", has_text="Liquidità disponibile").inner_text())
            check(f"{tag} OE-007 cantiere: 15.000 € prenotati, distinti dal contabile", page.locator("article", has_text="Liquidità prenotata").get_by_text("€ 15.000,00", exact=True).count() == 1 and page.get_by_text("Cantiere centro vendita").count() == 1)
            shot(page, tag, "32-prenotata")
            rq = page.get_by_role("button", name="Simula credito"); rq.scroll_into_view_if_needed(); rq.click()
            dlg = dialog(page); dlg.get_by_text("Richiedi preventivo").first.wait_for()
            dlg.get_by_label("Prezzo dell’asset (€)").fill("200000"); dlg.get_by_label("Importo richiesto (€)").fill("150000"); dlg.get_by_label("Durata (annate)").fill("20")
            dlg.get_by_role("button", name="Richiedi preventivo").click(); dlg.get_by_text("Verifiche").first.wait_for()
            check(f"{tag} OE-030 tasso 3,5% BBB, massimo 160.000 € (LTV 80%), rata 10.554,16 €", dlg.get_by_text("3,50%").count() >= 1 and dlg.get_by_text(re.compile(r"160\.000,00")).count() >= 1 and dlg.get_by_text(re.compile(r"10\.554,16")).count() >= 1)
            check(f"{tag} OE-030 startup (3.5.22.11): procedura startup senza flussi contrattuali, garanzia da verificare sul bene", dlg.get_by_text(re.compile("flusso contrattuale")).count() >= 1 and dlg.get_by_text("Non valutabile").count() == 1)
            check(f"{tag} OE-030 simulazione: conferma dall'acquisto del bene", dlg.get_by_role("button", name="Conferma finanziamento").is_disabled())
            check(f"{tag} OE-030 fido: limite startup 50.000 €, DSCR non calcolabile", dlg.get_by_text(re.compile(r"limite startup")).count() >= 1 and dlg.get_by_text(re.compile("non concedibile")).count() == 1)
            shot(page, tag, "33-credito")
            dlg.get_by_role("button", name="Chiudi").click()
            nav_h1(page, "/finanza/bilancio", "Bilancio aziendale"); page.wait_for_selector("text=Rendiconto finanziario")
            check(f"{tag} OE-031 stato patrimoniale in quadratura", page.get_by_text("Stato patrimoniale non in quadratura").count() == 0 and page.get_by_text("Totale attivo").count() == 1)
            check(f"{tag} OE-031 cassa riconciliata, capitale e investimenti nei flussi", page.get_by_text("Cassa riconciliata").count() == 1 and page.get_by_text("Investimenti e disinvestimenti").count() == 1)
            check(f"{tag} OE-031 indicatori con definizione, n.d. senza ricavi", page.get_by_text("Margine lordo").count() >= 1 and page.get_by_text("n.d.").count() >= 1)
            page.wait_for_selector("text=Riconciliazione del ledger"); page.wait_for_selector("text=Valore dei lotti = conti di magazzino (1200–1230)")
            check(f"{tag} OE-031 riconciliazione: tutti i controlli quadrano", page.get_by_text("Non quadra", exact=True).count() == 0 and page.get_by_text("Quadra", exact=True).count() >= 10)
            shot(page, tag, "34-bilancio")
            page.get_by_label("Conto").select_option("1520"); page.wait_for_selector("text=di 1")
            mv = page.get_by_role("button", name="Apri movimento").first; mv.scroll_into_view_if_needed(); mv.click(); page.wait_for_selector("text=Righe del movimento")
            check(f"{tag} OE-031 movimento aperto: 1520 in dare", page.locator("tr", has_text="1520 Edifici").count() >= 1)
            check(f"{tag} OE-031 filtro e selezione nell’URL (ritorno preserva lo stato)", "conto=1520" in page.url and "movimento=" in page.url)
            page.go_back(); page.go_forward(); page.wait_for_selector("text=Righe del movimento")
            check(f"{tag} OE-031 senza overflow", overflow(page) <= 0, str(overflow(page)))
            shot(page, tag, "35-movimento")
            check(f"{tag} nessun errore in console", not errors, "; ".join(errors[:3]))
        except Exception as e:
            shot(page, tag, "ERRORE"); check(f"{tag} flusso completato senza eccezioni", False, str(e).splitlines()[0])
        b.close()

run("desktop", dict(viewport={"width": 1440, "height": 900}))
run("mobile", dict(viewport={"width": 390, "height": 844}, device_scale_factor=2, is_mobile=True, has_touch=True))
ok = sum(1 for _, r in results if r)
print(f"RISULTATO {ok}/{len(results)}")
sys.exit(0 if ok == len(results) else 1)
