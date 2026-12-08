"""
M10-S01 — Verifica end-to-end in browser reale (desktop 1440x900, mobile 390x844 @2x) su un mondo nuovo 3.5.22.11.

Percorso ordinario del giocatore, senza fixture: tre aziende si registrano dall'interfaccia; A costituisce il
consorzio dal dialogo di OE-009, B e C chiedono l'adesione dall'elenco, A le ammette; consorzio attivo, consiglio 3/3,
fondo dalle quote d'ingresso; OE-034 senza commesse (generazione bloccata con motivo).
Poi, con FIXTURE DI PROVA dichiarate (scripts/m10/fixture.ts: una commessa `test_fixture`, la chiusura dell'asta
all'istante previsto, un lotto confezionato nel magazzino della sede di B): offerta del consiglio dal dialogo di
OE-034, conferimento vincolante di B dal dialogo di OE-035, copertura integrale con partenza bloccata da P0-09, uscita
bloccata dagli obblighi. Mobile: un quarto giocatore chiede l'adesione, A lo ammette, viste OE-009/034/035 su mobile.
Uso: python3 scripts/m10/e2e-m10-s01.py BASE_URL OUT_DIR WORLD_NAME DATABASE_URL VIRTUAL_CLOCK_OFFSET_H
"""
import sys, time, pathlib, uuid, re, json, subprocess, os
from playwright.sync_api import sync_playwright

BASE = sys.argv[1]; OUT = pathlib.Path(sys.argv[2]); OUT.mkdir(parents=True, exist_ok=True)
WORLD = sys.argv[3]; DBURL = sys.argv[4]; OFFSET = sys.argv[5]
PWD = "password-sicura-123"; results = []
def check(name, ok, detail=""):
    results.append((name, bool(ok))); print(("PASS " if ok else "FAIL ") + name + (f" — {detail}" if detail and not ok else ""), flush=True)
def wait_path(page, suffix): page.wait_for_function("s => location.pathname.endsWith(s)", arg=suffix, timeout=20000)
def shot(page, tag, name): page.wait_for_timeout(400); page.screenshot(path=str(OUT / f"s01-{tag}-{name}.png"), full_page=False)
def overflow(page): return page.evaluate("document.documentElement.scrollWidth - document.documentElement.clientWidth")
def nav_h1(page, path, text):
    page.evaluate("p => { history.pushState({}, '', p); dispatchEvent(new PopStateEvent('popstate')); }", path)
    page.wait_for_selector(f"h1:has-text('{text}')", timeout=15000)
def api(page, method, path, body=None):
    r = page.request.fetch(f"{BASE}/api/v1{path}", method=method, data=body, headers={"idempotency-key": str(uuid.uuid4()), "content-type": "application/json"})
    return r.status, (r.json() if r.body() else None)
def fixture(*args):
    env = dict(os.environ, DATABASE_URL=DBURL, VIRTUAL_CLOCK_OFFSET_H=OFFSET)
    out = subprocess.run(["npx", "tsx", "scripts/m10/fixture.ts", *args], env=env, capture_output=True, text=True, check=True).stdout.strip().splitlines()[-1]
    return json.loads(out)
def onboard(page, tag, who):
    email = f"m10{tag[:1]}{who}{int(time.time()*1000)}@example.test"
    page.goto(f"{BASE}/dashboard"); page.wait_for_selector("text=Accedi")
    page.get_by_role("button", name="Non hai un account? Crea account").click()
    page.get_by_label("Nome").fill(f"Socio {who}"); page.get_by_label("Email").fill(email); page.get_by_label("Password").fill(PWD)
    page.get_by_role("button", name="Crea account").last.click(); wait_path(page, "/onboarding/azienda")
    page.get_by_label("Nome dell’azienda").fill(f"Oleificio {who} {uuid.uuid4().hex[:5]}")
    page.get_by_role("button", name="Continua").click(); page.get_by_role("button", name="Crea azienda").click()
    wait_path(page, "/onboarding/distretto"); page.wait_for_selector("text=Castelvetrano")
    page.get_by_role("radio", name=re.compile("Castelvetrano")).first.click(); page.get_by_role("radio", name="Tradizionale").first.click()
    page.get_by_role("button", name="Conferma la scelta").click(); page.get_by_role("button", name="Conferma scelta").click()
    wait_path(page, "/onboarding/tutorial"); page.get_by_role("button", name="Salta tutorial").click(); wait_path(page, "/dashboard")
def confirm(page, label):
    dlg = page.get_by_role("dialog")
    btn = dlg.get_by_role("button", name=label)
    page.wait_for_function("b => !b.getAttribute('aria-disabled')", arg=btn.element_handle(), timeout=20000)
    btn.click(); page.wait_for_selector("[role=dialog]", state="detached", timeout=20000)
def newpage(b, vp, scale, errors):
    ctx = b.new_context(viewport=vp, device_scale_factor=scale); page = ctx.new_page(); page.on("pageerror", lambda e: errors.append(str(e))); return page

CONS = f"Consorzio Belice {uuid.uuid4().hex[:4]}"
with sync_playwright() as p:
    b = p.chromium.launch(); errors = []
    D = {"width": 1440, "height": 900}; tag = "desktop"
    A = newpage(b, D, 1, errors); onboard(A, tag, "A")
    nav_h1(A, "/consorzio", "Consorzio")
    check("desktop OE-009 senza adesione: requisiti e costituzione disponibile", A.locator("text=Nessuna adesione").count() == 1 and A.get_by_role("button", name="Costituisci un consorzio").count() == 1)
    shot(A, tag, "oe009-senza-adesione")
    A.get_by_role("button", name="Costituisci un consorzio").click()
    A.get_by_label("Nome del consorzio").fill(CONS); A.get_by_label("Quota d’ingresso").fill("2000"); A.get_by_label("Quota annuale").fill("500")
    A.wait_for_selector("[role=dialog] >> text=Costituzione (costo del fondatore", timeout=15000)
    check("desktop OE-009 preventivo di costituzione 25.000 € non conferiti al fondo", "25.000" in A.get_by_role("dialog").inner_text(), A.get_by_role("dialog").inner_text()[:300])
    shot(A, tag, "oe009-dialogo-costituzione")
    confirm(A, "Costituisci")
    A.wait_for_selector("text=Consorzio costituito", timeout=15000)
    check("desktop OE-009 consorzio in costituzione, fondatore e consigliere", A.locator("text=In costituzione").count() > 0 and A.locator("text=Fondatore").count() > 0)
    st, me = api(A, "GET", "/consortium")
    check("desktop API: fondo 0 dopo la costituzione (costo non conferito)", st == 200 and me["consortium"]["fund"]["cashEur"] == "0.00", str(me)[:200])
    joiners = {}
    for who in ["B", "C"]:
        P = newpage(b, D, 1, errors); onboard(P, tag, who)
        nav_h1(P, "/consorzio", "Consorzio")
        row = P.locator("tr", has_text=CONS)
        row.get_by_role("button", name="Chiedi adesione").click()
        P.wait_for_selector("[role=dialog] >> text=Quota d’ingresso (prenotata ora)", timeout=15000)
        if who == "B": shot(P, tag, "oe009-dialogo-adesione")
        confirm(P, "Invia la richiesta")
        P.wait_for_selector("text=Richiesta in attesa di un consigliere", timeout=15000)
        check(f"desktop OE-009 {who}: richiesta inviata e quota prenotata", P.locator("text=Richiesta in attesa di un consigliere").count() == 1)
        joiners[who] = P
    A.reload(); A.wait_for_selector("h1:has-text('Consorzio')")
    for who in ["B", "C"]:
        A.get_by_role("button", name="Ammetti").first.click(); confirm(A, "Conferma"); A.wait_for_selector("text=Membro ammesso", timeout=15000)
    A.reload(); A.wait_for_selector("h1:has-text('Consorzio')")
    txt = A.locator("main").inner_text()
    check("desktop OE-009 consorzio attivo con 3 membri reali", "Attivo" in txt and "3/5" in txt, txt[:400])
    check("desktop OE-009 consiglio 3/3 senza votazioni", "Consiglio 3/3" in txt)
    check("desktop OE-009 fondo 4.000 € dalle quote d’ingresso", "4.000" in A.locator("section", has_text="Fondo cassa").inner_text())
    check("desktop OE-009 commesse bloccate con motivo (P0-12, P0-09; fattibilità approvata 3.5.22.13)", "P0-12" in txt and "P0-09" in txt and "decisione M10 n. 5" not in txt)
    check("desktop OE-009 registro trasparente (ammissioni)", A.locator("text=Ammissione").count() >= 2)
    shot(A, tag, "oe009-consorzio-attivo")
    check("desktop OE-009 nessun overflow orizzontale", overflow(A) <= 0)
    # OE-034 in produzione: nessuna commessa
    nav_h1(A, "/consorzio/aste", "Aste consortili")
    check("desktop OE-034 nessuna asta (generazione bloccata con motivo)", A.locator("text=Nessuna asta aperta").count() == 1 and A.locator("text=Nessuna nuova commessa in produzione").count() == 1)
    shot(A, tag, "oe034-nessuna-commessa")
    # FIXTURE DI PROVA: commessa test_fixture
    k = fixture("contract", WORLD)["contractId"]
    A.reload(); A.wait_for_selector("text=Commessa di prova", timeout=15000)
    A.get_by_role("button", name="Presenta offerta").click()
    A.wait_for_selector("[role=dialog] >> text=Garanzia vincolata nel fondo", timeout=15000)
    A.get_by_label("Sconto offerto").fill("5")
    A.wait_for_selector("[role=dialog] >> text=4.000", timeout=15000)
    check("desktop OE-034 garanzia 4.000 € (20.000 × (5% + 15%)) dal fondo libero", "4.000" in A.get_by_role("dialog").inner_text())
    shot(A, tag, "oe034-dialogo-offerta")
    confirm(A, "Presenta offerta irrevocabile")
    A.wait_for_selector("text=Offerta registrata", timeout=15000)
    check("desktop OE-034 offerta in testa", A.locator("text=In testa").count() == 1)
    shot(A, tag, "oe034-offerta-in-testa")
    st, v = api(A, "GET", "/consortium")
    check("desktop API: garanzia vincolata, fondo libero 0", v["consortium"]["fund"]["lockedEur"] == "4000.00" and v["consortium"]["fund"]["freeEur"] == "0.00", str(v["consortium"]["fund"]))
    Bp = joiners["B"]
    nav_h1(Bp, "/consorzio/aste", "Aste consortili")
    check("desktop OE-034 B (consigliere) vede l’offerta del proprio consorzio in testa", Bp.locator("text=In testa").count() == 1)
    award = fixture("award", k)["result"]
    check("desktop FIXTURE chiusura dell’asta: aggiudicata", award == "awarded", str(award))
    st, site = api(Bp, "POST", "/industry/sites/purchase", {"districtId": "IT-NOCELLARA-01", "level": 1})
    check("desktop B: sede acquistata (API ordinaria)", st == 201, str(site))
    st, meB = api(Bp, "GET", "/me")
    lot = fixture("lot", meB["company"]["id"], site["siteId"], "1200")["lotId"]
    nav_h1(Bp, f"/consorzio/commesse/{k}", "Conferimento commessa consortile")
    check("desktop OE-035 copertura 0/2 e lotto compatibile", "0/2 pallet" in Bp.locator("main").inner_text() and Bp.get_by_role("button", name="Conferisci").count() == 1)
    shot(Bp, tag, "oe035-prima-del-conferimento")
    Bp.get_by_role("button", name="Conferisci").click()
    Bp.get_by_label("Unità da conferire").fill("2")
    confirm(Bp, "Autorizza conferimento vincolante")
    Bp.wait_for_selector("text=Conferite 2 unità", timeout=15000)
    Bp.wait_for_selector("text=2/2 pallet", timeout=15000)
    t = Bp.locator("main").inner_text()
    check("desktop OE-035 copertura integrale 2/2, riserva vincolante", "2/2 pallet" in t and "Riservato (vincolante)" in t, t[:400])
    check("desktop OE-035 partenza bloccata con motivo (P0-09)", "P0-09" in t)
    shot(Bp, tag, "oe035-coperta")
    st, lots = api(Bp, "GET", f"/consortium/contracts/{k}")
    nav_h1(Bp, "/consorzio", "Consorzio")
    check("desktop OE-009 B: uscita bloccata da obblighi e attesa", "Uscita non disponibile" in Bp.locator("main").inner_text() and "conferimenti vincolanti" in Bp.locator("main").inner_text())
    st, r = api(Bp, "POST", "/consortium/leave", {})
    check("desktop API: uscita respinta dal server (409)", st == 409, str(r))
    check("desktop nessun errore JavaScript", not errors, "; ".join(errors[:3]))

    # ---------------------------------------------------------------- mobile
    tag = "mobile"; M = newpage(b, {"width": 390, "height": 844}, 2, errors); onboard(M, tag, "M")
    nav_h1(M, "/consorzio", "Consorzio")
    check("mobile OE-009 elenco dei consorzi", M.locator("text=" + CONS).count() >= 1)
    shot(M, tag, "oe009-elenco")
    M.locator("tr", has_text=CONS).get_by_role("button", name="Chiedi adesione").click()
    M.wait_for_selector("[role=dialog] >> text=Quota d’ingresso (prenotata ora)", timeout=15000)
    shot(M, tag, "oe009-dialogo-adesione")
    confirm(M, "Invia la richiesta"); M.wait_for_selector("text=Richiesta in attesa di un consigliere", timeout=15000)
    check("mobile OE-009 richiesta inviata", True)
    A.reload(); A.wait_for_selector("h1:has-text('Consorzio')") if A.url.endswith("/consorzio") else nav_h1(A, "/consorzio", "Consorzio")
    A.get_by_role("button", name="Ammetti").first.click(); confirm(A, "Conferma"); A.wait_for_selector("text=Membro ammesso", timeout=15000)
    M.reload(); M.wait_for_selector("h1:has-text('Consorzio')")
    tm = M.locator("main").inner_text()
    check("mobile OE-009 socio ammesso (4/5), senza seggio di consiglio", "4/5" in tm and "Consigliere" not in M.locator("main .oe-row").first.inner_text(), tm[:300])
    shot(M, tag, "oe009-socio")
    check("mobile OE-009 nessun overflow orizzontale", overflow(M) <= 0, str(overflow(M)))
    nav_h1(M, "/consorzio/aste", "Aste consortili")
    check("mobile OE-034 commessa del consorzio coperta; offerte riservate ai consiglieri", "Coperta" in M.locator("main").inner_text())
    shot(M, tag, "oe034")
    check("mobile OE-034 nessun overflow orizzontale", overflow(M) <= 0, str(overflow(M)))
    nav_h1(M, f"/consorzio/commesse/{k}", "Conferimento commessa consortile")
    check("mobile OE-035 conferimenti chiusi con motivo (commessa coperta)", "interamente coperta" in M.locator("main").inner_text())
    shot(M, tag, "oe035")
    check("mobile OE-035 nessun overflow orizzontale", overflow(M) <= 0, str(overflow(M)))
    check("mobile nessun errore JavaScript", not errors, "; ".join(errors[:3]))
    b.close()

ok = sum(1 for _, x in results if x); print(f"\n{ok}/{len(results)} controlli superati")
sys.exit(0 if ok == len(results) else 1)
