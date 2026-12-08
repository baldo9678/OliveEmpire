"""
M10-S02 — Verifica end-to-end in browser reale (desktop 1440x900, mobile 390x844 @2x) su un mondo nuovo 3.5.22.12.

Percorso ordinario: tre aziende dall'interfaccia, consorzio costituito e soci ammessi; donazione dal dialogo OE-093
(fondo, XP, livello); governo del consiglio (mandato, decadenza a 168 h, consiglieri con data di decadenza, nessun
seggio vacante); OE-036 con slot, basi e moltiplicatori e aste bloccate con motivo; offerta del consiglio.
FIXTURE DI PROVA dichiarate (scripts/m10/fixture.ts): commessa `test_fixture`, chiusura dell'asta all'istante previsto,
lotto confezionato nella sede di B, scadenza invocata all'istante di scadenza → OE-094 (garanzia persa, riserve liberate).
Mobile: socio ammesso, OE-009 governo e donazione, OE-036, OE-094.
Uso: python3 scripts/m10/e2e-m10-s02.py BASE_URL OUT_DIR WORLD_NAME DATABASE_URL VIRTUAL_CLOCK_OFFSET_H
"""
import sys, time, pathlib, uuid, re, json, subprocess, os
from playwright.sync_api import sync_playwright

BASE = sys.argv[1]; OUT = pathlib.Path(sys.argv[2]); OUT.mkdir(parents=True, exist_ok=True)
WORLD = sys.argv[3]; DBURL = sys.argv[4]; OFFSET = sys.argv[5]
PWD = "password-sicura-123"; results = []
def check(name, ok, detail=""):
    results.append((name, bool(ok))); print(("PASS " if ok else "FAIL ") + name + (f" — {detail}" if detail and not ok else ""), flush=True)
def wait_path(page, suffix): page.wait_for_function("s => location.pathname.endsWith(s)", arg=suffix, timeout=20000)
def shot(page, tag, name): page.wait_for_timeout(400); page.screenshot(path=str(OUT / f"s02-{tag}-{name}.png"), full_page=False)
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
def onboard(page, who):
    email = f"m10s2{who}{int(time.time()*1000)}@example.test"
    page.goto(f"{BASE}/dashboard"); page.wait_for_selector("text=Accedi")
    page.get_by_role("button", name="Non hai un account? Crea account").click()
    page.get_by_label("Nome").fill(f"Socio {who}"); page.get_by_label("Email").fill(email); page.get_by_label("Password").fill(PWD)
    page.get_by_role("button", name="Crea account").last.click(); wait_path(page, "/onboarding/azienda")
    page.get_by_label("Nome dell’azienda").fill(f"Frantoio {who} {uuid.uuid4().hex[:5]}")
    page.get_by_role("button", name="Continua").click(); page.get_by_role("button", name="Crea azienda").click()
    wait_path(page, "/onboarding/distretto"); page.wait_for_selector("text=Castelvetrano")
    page.get_by_role("radio", name=re.compile("Castelvetrano")).first.click(); page.get_by_role("radio", name="Tradizionale").first.click()
    page.get_by_role("button", name="Conferma la scelta").click(); page.get_by_role("button", name="Conferma scelta").click()
    wait_path(page, "/onboarding/tutorial"); page.get_by_role("button", name="Salta tutorial").click(); wait_path(page, "/dashboard")
def confirm(page, label):
    btn = page.get_by_role("dialog").get_by_role("button", name=label)
    page.wait_for_function("b => !b.getAttribute('aria-disabled')", arg=btn.element_handle(), timeout=20000)
    btn.click(); page.wait_for_selector("[role=dialog]", state="detached", timeout=20000)
def newpage(b, vp, scale, errors):
    ctx = b.new_context(viewport=vp, device_scale_factor=scale); page = ctx.new_page(); page.on("pageerror", lambda e: errors.append(str(e))); return page

CONS = f"Consorzio Selinunte {uuid.uuid4().hex[:4]}"
with sync_playwright() as p:
    b = p.chromium.launch(); errors = []
    D = {"width": 1440, "height": 900}; tag = "desktop"
    A = newpage(b, D, 1, errors); onboard(A, "A")
    st, r = api(A, "POST", "/consortium", {"name": CONS, "districtId": "IT-NOCELLARA-01", "entryFeeEur": "2000.00", "annualFeeEur": "0"})
    check("desktop costituzione (API ordinaria)", st == 201, str(r))
    P = {}
    for who in ["B", "C"]:
        q = newpage(b, D, 1, errors); onboard(q, who)
        nav_h1(q, "/consorzio", "Consorzio")
        q.locator("tr", has_text=CONS).get_by_role("button", name="Chiedi adesione").click(); confirm(q, "Invia la richiesta")
        q.wait_for_selector("text=Richiesta in attesa di un consigliere", timeout=15000); P[who] = q
    nav_h1(A, "/consorzio", "Consorzio")
    for _ in range(2):
        A.get_by_role("button", name="Ammetti").first.click(); confirm(A, "Conferma"); A.wait_for_selector("text=Membro ammesso", timeout=15000)
    A.reload(); A.wait_for_selector("h1:has-text('Consorzio')")
    g = A.locator("section", has_text="Governo del consiglio").inner_text()
    check("desktop OE-009 governo: mandato indeterminato, decadenza 168 h, votazione straordinaria 48 h", "Durata indeterminata" in g and "168" in g and "48" in g, g[:300])
    check("desktop OE-009 tre consiglieri con data di decadenza", A.locator("section", has_text="Governo del consiglio").locator("tbody tr").count() == 3)
    shot(A, tag, "oe009-governo")
    # OE-093 donazione
    A.get_by_role("button", name="Dona al fondo").click()
    A.get_by_label("Importo della donazione").fill("10000")
    A.wait_for_selector("[role=dialog] >> text=XP consortili +100", timeout=15000)
    dt = A.get_by_role("dialog").inner_text()
    check("desktop OE-093 anteprima: fondo dopo 14.000, +100 XP, irreversibile", "14.000" in dt and "+100" in dt and "irreversibile" in dt.lower(), dt[:400])
    shot(A, tag, "oe093-donazione")
    confirm(A, "Dona (irreversibile)")
    A.wait_for_selector("text=Donazione di € 10.000,00 registrata", timeout=15000)
    st, v = api(A, "GET", "/consortium")
    check("desktop API: fondo 14.000 e XP 100", v["consortium"]["fund"]["cashEur"] == "14000.00" and float(v["consortium"]["xp"]) == 100.0, str(v["consortium"]["fund"]) + v["consortium"]["xp"])
    check("desktop OE-009 movimento «Donazione» nel fondo", A.locator("section", has_text="Fondo cassa").locator("text=Donazione").count() >= 1)
    # OE-036
    nav_h1(A, "/consorzio/licenze-specialisti", "Licenze e specialisti")
    t36 = A.locator("main").inner_text()
    check("desktop OE-036 slot 0/1 e moltiplicatore ×1 dal registro", "0/1" in t36 and "×1" in t36, t36[:300])
    check("desktop OE-036 aste bloccate con motivo (decisione 7, P0-12)", "decisione M10 n. 7" in t36 and "P0-12" in t36)
    shot(A, tag, "oe036")
    check("desktop OE-036 nessun overflow", overflow(A) <= 0)
    # Commessa di prova → fallita (OE-094)
    k = fixture("contract", WORLD)["contractId"]
    nav_h1(A, "/consorzio/aste", "Aste consortili"); A.wait_for_selector("text=Commessa di prova", timeout=15000)
    A.get_by_role("button", name="Presenta offerta").click(); A.get_by_label("Sconto offerto").fill("5")
    A.wait_for_selector("[role=dialog] >> text=4.000", timeout=15000); confirm(A, "Presenta offerta irrevocabile")
    A.wait_for_selector("text=Offerta registrata", timeout=15000)
    check("desktop FIXTURE aggiudicazione", fixture("award", k)["result"] == "awarded")
    Bp = P["B"]
    st, site = api(Bp, "POST", "/industry/sites/purchase", {"districtId": "IT-NOCELLARA-01", "level": 1})
    st, meB = api(Bp, "GET", "/me")
    fixture("lot", meB["company"]["id"], site["siteId"], "600")
    nav_h1(Bp, f"/consorzio/commesse/{k}", "Conferimento commessa consortile")
    td = Bp.locator("main").inner_text()
    st, det = api(Bp, "GET", f"/consortium/contracts/{k}")
    import datetime
    dl = datetime.datetime.fromisoformat(det["contract"]["deadlineAt"].replace("Z", "+00:00")); ends = datetime.datetime.fromisoformat(det["contract"]["auctionEndsAt"].replace("Z", "+00:00"))
    check("desktop OE-035 scadenza confezionato = chiusura asta + 72 h", (dl - ends).total_seconds() == 72 * 3600, f"{dl} {ends}")
    Bp.get_by_role("button", name="Conferisci").click(); Bp.get_by_label("Unità da conferire").fill("1"); confirm(Bp, "Autorizza conferimento vincolante")
    Bp.wait_for_selector("text=Conferite 1 unità", timeout=15000)
    check("desktop FIXTURE scadenza: commessa fallita", fixture("fail", k)["result"] == "failed")
    Bp.reload(); Bp.wait_for_selector("text=Commessa consortile fallita", timeout=15000)
    t94 = Bp.locator("main").inner_text()
    check("desktop OE-094 garanzia persa 4.000 = sconto 1.000 + penale 3.000", "4.000" in t94 and "1.000" in t94 and "3.000" in t94, t94[:500])
    check("desktop OE-094 copertura insufficiente, ricavo 0, riserve liberate", "mancavano 1 pallet" in t94 and "Riserve liberate" in t94)
    check("desktop OE-094 cronologia della commessa", "Commessa fallita" in t94 and "Conferimento" in t94)
    shot(Bp, tag, "oe094-fallita")
    st, v = api(A, "GET", "/consortium")
    check("desktop API: fondo 14.000 − 4.000 = 10.000, nulla vincolato", v["consortium"]["fund"]["cashEur"] == "10000.00" and v["consortium"]["fund"]["lockedEur"] == "0.00", str(v["consortium"]["fund"]))
    check("desktop nessun errore JavaScript", not errors, "; ".join(errors[:3]))

    tag = "mobile"; M = newpage(b, {"width": 390, "height": 844}, 2, errors); onboard(M, "M")
    nav_h1(M, "/consorzio", "Consorzio")
    M.locator("tr", has_text=CONS).get_by_role("button", name="Chiedi adesione").click(); confirm(M, "Invia la richiesta")
    M.wait_for_selector("text=Richiesta in attesa di un consigliere", timeout=15000)
    nav_h1(A, "/consorzio", "Consorzio"); A.get_by_role("button", name="Ammetti").first.click(); confirm(A, "Conferma"); A.wait_for_selector("text=Membro ammesso", timeout=15000)
    M.reload(); M.wait_for_selector("text=Governo del consiglio", timeout=15000)
    check("mobile OE-009 governo del consiglio visibile", M.locator("text=Durata indeterminata").count() >= 1)
    shot(M, tag, "oe009-governo")
    check("mobile OE-009 nessun overflow", overflow(M) <= 0, str(overflow(M)))
    M.get_by_role("button", name="Dona al fondo").click(); M.get_by_label("Importo della donazione").fill("500")
    M.wait_for_selector("[role=dialog] >> text=XP consortili +5", timeout=15000)
    shot(M, tag, "oe093-donazione"); confirm(M, "Dona (irreversibile)")
    M.wait_for_selector("text=registrata nel fondo", timeout=15000)
    check("mobile OE-093 donazione registrata", True)
    nav_h1(M, "/consorzio/licenze-specialisti", "Licenze e specialisti"); shot(M, tag, "oe036")
    check("mobile OE-036 nessun overflow", overflow(M) <= 0, str(overflow(M)))
    nav_h1(M, f"/consorzio/commesse/{k}", "Conferimento commessa consortile"); M.wait_for_selector("text=Commessa consortile fallita", timeout=15000); shot(M, tag, "oe094")
    check("mobile OE-094 nessun overflow", overflow(M) <= 0, str(overflow(M)))
    check("mobile nessun errore JavaScript", not errors, "; ".join(errors[:3]))
    b.close()

ok = sum(1 for _, x in results if x); print(f"\n{ok}/{len(results)} controlli superati")
sys.exit(0 if ok == len(results) else 1)
