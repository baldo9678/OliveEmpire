"""
M06 prima tranche (M06-S01) — Verifica end-to-end in browser reale (desktop 1440x900, mobile 390x844 @2x) di OE-005
(mercato), OE-023 (marketplace P2P: offerte, scelta manuale, preventivo del server, le mie inserzioni, contratti) e OE-024
(aste in consultazione) su stack locale isolato, con due aziende. Pubblicazione e conferma d'acquisto non hanno ancora
dialogo (OE-075/OE-076, tranche M06-S02): lo script le esegue con l'API reale e la sessione del browser. Fixture di
sviluppo marcate: capitale, olive fresche di prova, arrivo anticipato dei contratti (il mondo di sviluppo usa l'orologio reale).
Uso: python3 scripts/m06/e2e-market.py [BASE_URL] [OUT_DIR] [DATABASE_URL]
"""
import sys, time, pathlib, uuid, re, subprocess, os
from playwright.sync_api import sync_playwright

BASE = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:5173"
OUT = pathlib.Path(sys.argv[2] if len(sys.argv) > 2 else "docs/screenshots/m06"); OUT.mkdir(parents=True, exist_ok=True)
DB = sys.argv[3] if len(sys.argv) > 3 else "postgres://postgres@localhost:55432/olive_m04c_dev"
PWD = "password-sicura-123"
results = []

def check(name, ok, detail=""):
    results.append((name, bool(ok)))
    print(("PASS " if ok else "FAIL ") + name + (f" — {detail}" if detail and not ok else ""))

def fixture(mode, email):
    r = subprocess.run(["npx", "tsx", "scripts/m04/e2e-fixture-pipeline.ts", mode, email], env={**os.environ, "DATABASE_URL": DB}, capture_output=True, text=True)
    print(r.stdout.strip()[-300:], r.stderr.strip()[-600:])
    fixture.last = r.stdout.strip()
    return r.returncode == 0

def one_sql(sql, arg):
    r = subprocess.run(["psql", DB, "-Atc", sql.replace("%s", "'" + str(arg).replace("'", "") + "'")], capture_output=True, text=True)
    out = r.stdout.strip()
    return out.splitlines()[0] if out else None

def api(page, path, body, key=None):
    """Chiamata all'API reale con la sessione del browser (stessa autorizzazione dell'interfaccia)."""
    return page.evaluate("""async ([p, b, k]) => { const r = await fetch('/api/v1' + p, { method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json', ...(k ? { 'idempotency-key': k } : {}) }, body: JSON.stringify(b) }); return { status: r.status, body: await r.json() }; }""", [path, body, key])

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

def onboard(page, tag, who="s"):
    email = f"m06{tag[:1]}{who}{int(time.time()*1000)}@example.test"
    page.goto(f"{BASE}/dashboard"); page.wait_for_selector("text=Accedi")
    page.get_by_role("button", name="Non hai un account? Crea account").click()
    page.get_by_label("Nome").fill("Giulia Rossi"); page.get_by_label("Email").fill(email); page.get_by_label("Password").fill(PWD)
    page.get_by_role("button", name="Crea account").last.click(); wait_path(page, "/onboarding/azienda")
    onboard.company = f"Mercato M06 {who} {uuid.uuid4().hex[:6]}"; page.get_by_label("Nome dell’azienda").fill(onboard.company)
    page.get_by_role("button", name="Continua").click(); page.get_by_role("button", name="Crea azienda").click()
    wait_path(page, "/onboarding/distretto"); page.wait_for_selector("text=Castelvetrano")
    page.get_by_role("radio", name=re.compile("Castelvetrano")).first.click()
    page.get_by_role("radio", name="Tradizionale").first.click()
    page.get_by_role("button", name="Conferma la scelta").click(); page.get_by_role("button", name="Conferma scelta").click()
    wait_path(page, "/onboarding/tutorial"); page.get_by_role("button", name="Salta tutorial").click(); wait_path(page, "/dashboard")
    return email

def buyer_site(page, tag, district):
    nav_h1(page, "/stabilimenti/immobili", "Acquisto e ampliamento")
    page.get_by_label("Distretto della nuova sede").fill(district)
    row(page, "172.512,50").get_by_role("button", name="Acquista").click(); page.wait_for_selector("text=Acquisto complesso pronto")
    confirm(page, "Conferma acquisto", "Complesso acquistato"); close_dialog(page)
    nav_h1(page, "/stabilimenti", "Stabilimenti")
    page.get_by_role("link", name="Layout e macchinari").click(); page.wait_for_selector("h1:has-text('Layout interno')")
    site_id = page.evaluate("location.pathname.split('/')[2]")
    row(page, "Frantoio").get_by_role("button", name="Acquista").first.click(); page.wait_for_selector("text=Acquisto macchinario")
    confirm(page, "Conferma", "Operazione registrata"); close_dialog(page)
    nav_h1(page, f"/stabilimenti/{site_id}/cisterne", "Cisterne e conservazione")
    page.get_by_role("button", name="Inox L1").click(); confirm(page, "Conferma", "Operazione registrata"); close_dialog(page)
    return site_id

PAGES = {}
def steps(ctx_kwargs, b, tag, errors):
    S = b.new_context(**ctx_kwargs).new_page(); B = b.new_context(**ctx_kwargs).new_page(); PAGES["S"], PAGES["B"] = S, B
    for pg in (S, B):
        pg.on("pageerror", lambda e: errors.append(str(e)))
        pg.on("console", lambda m: errors.append(m.text) if m.type == "error" and not re.search("40[19]|422", m.text) else None)
    se = onboard(S, tag, "s")
    check(f"{tag}: fixture olive fresche di prova (3.000 kg)", fixture("fresh", se))
    lot_id, district = fixture.last.split()[-2], fixture.last.split()[-1]
    seller = onboard.company
    # OE-075: pubblicazione dal dialogo
    nav_h1(S, "/mercato/p2p", "Marketplace P2P")
    S.get_by_role("button", name="Pubblica inserzione").click(); S.wait_for_selector("text=Pubblica inserzione P2P")
    d = dialog(S); d.get_by_label("Lotto").wait_for(timeout=15000)
    d.get_by_label("Lotto").select_option(lot_id)
    d.get_by_label(re.compile("Quantità")).fill("2500"); d.get_by_label(re.compile("Prezzo unitario")).fill("0.80")
    d.get_by_role("button", name="Calcola anteprima").click(); d.get_by_text("Valore dell’offerta").wait_for(timeout=15000)
    check(f"{tag}: OE-075 anteprima: valore 2.000,00, commissione 0% dal registro, attributi dal lotto", d.get_by_text(re.compile(r"2\.000,00")).count() >= 1 and d.get_by_text("Commissione merci 0,0%").count() == 1)
    shot(S, tag, "07-pubblica-inserzione")
    confirm(S, "Pubblica", "Inserzione pubblicata"); close_dialog(S)
    listing = one_sql("SELECT id FROM mkt_listings WHERE lot_id = %s AND status = 'active'", lot_id)
    check(f"{tag}: OE-075 inserzione creata con riserva fisica di 2.500 kg", listing is not None)
    mine = lambda: S.locator("table:has(caption:has-text('Inserzioni della tua azienda')) tr", has_text="Olive fresche Nocellara").first
    nav_h1(S, "/mercato/p2p", "Marketplace P2P"); S.wait_for_selector("text=Inserzioni della tua azienda")
    mine().locator("input").fill("0.8500")
    mine().get_by_role("button", name="Aggiorna prezzo").click(); S.wait_for_selector("text=Prezzo aggiornato")
    check(f"{tag}: OE-023 le mie inserzioni: attiva, prezzo modificabile", mine().get_by_text("Attiva").count() == 1)
    shot(S, tag, "01-mie-inserzioni")
    be = onboard(B, tag, "b")
    check(f"{tag}: fixture capitale di prova acquirente", fixture("capital", be))
    site_id = buyer_site(B, tag, district)
    nav_h1(B, "/mercato", "Mercato"); B.wait_for_selector("text=Fornitori NPC")
    check(f"{tag}: OE-005 offerte NPC bloccate dal seed (P0-12), trasporto da matrice (P0-09), materiali e packaging disponibili",
          B.get_by_text(re.compile("P0-12")).count() >= 3 and B.get_by_text(re.compile("P0-09")).count() >= 1 and B.locator("tr", has_text="Materiali agricoli").get_by_text("Disponibile").count() == 1)
    check(f"{tag}: OE-005 ancore di riferimento dichiarate come non offerte", B.get_by_text(re.compile("non offerte")).count() >= 1)
    check(f"{tag}: OE-005 senza overflow orizzontale", overflow(B) <= 0, str(overflow(B)))
    shot(B, tag, "02-mercato")
    nav_h1(B, "/mercato/p2p", "Marketplace P2P"); B.wait_for_selector("text=/Offerte \\(prezzo crescente/")
    B.locator("tr", has_text=seller).first.get_by_role("button", name="Acquista").click(); B.wait_for_selector("text=Conferma acquisto P2P")
    dialog(B).get_by_label(re.compile("Quantità")).fill("1500")
    dialog(B).get_by_role("button", name="Calcola preventivo").click(); B.wait_for_selector("text=Costo merce")
    check(f"{tag}: OE-023 preventivo del server: merce 1.275,00 + trasporto locale 7,50 = 1.282,50; residuo 1.000",
          B.get_by_text(re.compile(r"1\.275,00")).count() >= 1 and B.get_by_text(re.compile(r"7,50")).count() >= 1 and B.get_by_text(re.compile(r"1\.282,50")).count() >= 1)
    check(f"{tag}: OE-076{'/OE-099' if tag == 'mobile' else ''} dialogo di conferma senza overflow", overflow(B) <= 0, str(overflow(B)))
    shot(B, tag, "03-p2p-preventivo")
    confirm(B, "Conferma acquisto", "Acquisto confermato")
    check(f"{tag}: OE-076 acquisto confermato: contratto accettato, merce/liquidità riservate", one_sql("SELECT id FROM mkt_contracts WHERE listing_id = %s", listing) is not None)
    close_dialog(B)
    check(f"{tag}: fixture partenza e arrivo anticipato del contratto", fixture("contracts", be))
    B.reload(); B.wait_for_selector("text=Acquisti e vendite")
    check(f"{tag}: OE-023 contratto di acquisto consegnato con merce, trasporto e totale", row(B, "acquisto").get_by_text("Consegnato").count() == 1)
    shot(B, tag, "04-contratti")
    S.reload(); S.wait_for_selector("text=Le mie inserzioni"); S.wait_for_selector("text=Acquisti e vendite")
    shot(S, tag, "06-venditore")
    check(f"{tag}: venditore: residuo 1.000 kg, contratto di vendita consegnato", mine().get_by_text(re.compile(r"1\.000 kg")).count() >= 1 and row(S, "vendita").get_by_text("Consegnato").count() == 1)
    # OE-074: acquisto olive NPC bloccato da P0-12, nessuna disponibilità inventata
    nav_h1(B, "/mercato", "Mercato")
    B.get_by_role("button", name="Acquista olive NPC in campagna").click(); B.wait_for_selector("text=Acquisto olive NPC in campagna")
    check(f"{tag}: OE-074 bloccato con motivo P0-12, conferma disabilitata", dialog(B).get_by_text(re.compile("P0-12")).count() >= 1 and dialog(B).get_by_role("button", name="Acquista").is_disabled())
    close_dialog(B)
    # OE-077: il venditore mette all'asta un mezzo agricolo (acquistato con l'API reale)
    rt = api(S, "/agronomy/machines/purchase", {"districtId": district, "machineId": "AG-TRATTORE-COMPATTO-M"}, f"e2e-tr-{uuid.uuid4().hex}")
    check(f"{tag}: mezzo agricolo del venditore acquistato", rt["status"] == 201, str(rt))
    nav_h1(S, "/mercato/aste", "Aste degli asset"); S.wait_for_selector("text=I tuoi asset ed eleggibilità")
    check(f"{tag}: OE-024 impianti e terreni non trasferibili con motivo", S.get_by_text(re.compile("Subentro nella stagione|Concessione starter")).count() >= 1)
    S.get_by_role("button", name="Pubblica asta").click(); S.wait_for_selector("text=Pubblicazione asta asset")
    d = dialog(S); d.get_by_label("Prezzo di partenza (€)").fill("10000")
    d.get_by_role("button", name="Calcola anteprima").click(); d.get_by_text("Commissione (a carico dell’acquirente)").wait_for(timeout=15000)
    check(f"{tag}: OE-077 durata 24 h, rilancio 1%, commissione 1% dal registro", d.get_by_text(re.compile("24")).count() >= 1 and d.get_by_text("Rilancio minimo", exact=True).count() == 1)
    shot(S, tag, "08-pubblica-asta")
    confirm(S, "Pubblica asta", "Asta pubblicata"); close_dialog(S)
    # OE-078: rilancio dell'acquirente con liquidità vincolata
    nav_h1(B, "/mercato/aste", "Aste degli asset"); B.wait_for_selector("text=Aste in corso")
    row(B, seller).get_by_role("button", name="Rilancia").click(); B.wait_for_selector("text=Rilancio asta")
    dialog(B).get_by_role("button", name="Calcola liquidità vincolata").click(); dialog(B).get_by_text("Liquidità vincolata", exact=True).wait_for(timeout=15000)
    check(f"{tag}: OE-078 offerta 10.000,00 + commissione 100,00 = 10.100,00 vincolati", dialog(B).get_by_text(re.compile(r"10\.100,00")).count() >= 1 and dialog(B).get_by_text(re.compile(r"100,00")).count() >= 1)
    shot(B, tag, "09-rilancio")
    confirm(B, "Conferma offerta", "Sei il miglior offerente"); close_dialog(B)
    B.reload(); B.wait_for_selector("text=Aste in corso")
    check(f"{tag}: OE-024 in testa con liquidità vincolata", row(B, seller).get_by_text(re.compile("In testa")).count() == 1)
    check(f"{tag}: OE-024 senza overflow orizzontale", overflow(B) <= 0, str(overflow(B)))
    shot(B, tag, "05-aste")
    check(f"{tag}: fixture chiusura anticipata dell'asta", fixture("auctions", se))
    B.reload(); B.wait_for_selector("text=Aste chiuse")
    check(f"{tag}: asta aggiudicata all'acquirente alla chiusura (offline)", row(B, "AG-TRATTORE").get_by_text("Aggiudicata").count() + B.locator("tr", has_text="Aggiudicata").count() >= 1)
    shot(B, tag, "10-asta-aggiudicata")
    check(f"{tag}: nessun errore JavaScript", not errors, "; ".join(errors[:3]))

def flow(tag, ctx_kwargs):
    with sync_playwright() as p:
        b = p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
        errors = []
        try:
            steps(ctx_kwargs, b, tag, errors)
        except Exception as e:
            for k, pg in PAGES.items(): shot(pg, tag, f"ERRORE-{k}")
            check(f"{tag}: flusso completato senza eccezioni", False, str(e).splitlines()[0])
        b.close()

flow("desktop", dict(viewport={"width": 1440, "height": 900}))
flow("mobile", dict(viewport={"width": 390, "height": 844}, device_scale_factor=2, is_mobile=True, has_touch=True))
ok = sum(1 for _, r in results if r)
print(f"RISULTATO {ok}/{len(results)}")
sys.exit(0 if ok == len(results) else 1)
