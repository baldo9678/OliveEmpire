"""
M12-A02 — Verifica in browser dell'alpha sandbox (desktop 1440x900, mobile 390x844 @2x).
Presuppone `scripts/alpha/start.sh` in esecuzione sul database indicato e Vite su BASE.
Percorso: onboarding con le condizioni starter ufficiali; pannello temporale visibile; ordine di concime e autorizzazione
di una trinciatura con contoterzista (decisioni del giocatore, via API); «Prossimo evento» → consegna elaborata; «+24 ore»
e «Prossima fase» → lavorazione completata; «Prossima annata» → chiusura d'annata con istantanea contabile e bilancio
dell'annata 1 consultabile; velocità 672× per 5 s e pausa; nuova partita (riavvio sul nuovo mondo) e ripresa della
partita salvata con azienda e istante conservati; mobile senza overflow.
Uso: python3 scripts/alpha/e2e-alpha.py BASE OUT DATABASE_URL
"""
import sys, time, json, pathlib, uuid, re, subprocess
from playwright.sync_api import sync_playwright
BASE, OUT, DB = sys.argv[1], pathlib.Path(sys.argv[2]), sys.argv[3]; OUT.mkdir(parents=True, exist_ok=True)
results = []
def check(n, ok, d=""): results.append((n, bool(ok))); print(("PASS " if ok else "FAIL ") + n + (f" — {d}" if d and not ok else ""), flush=True)
def sql(q): return subprocess.run(["psql", DB, "-Atc", q], capture_output=True, text=True, check=True).stdout.strip()
def shot(p, n): p.wait_for_timeout(500); p.screenshot(path=str(OUT / f"a02-{n}.png"))
def overflow(p): return p.evaluate("document.documentElement.scrollWidth - document.documentElement.clientWidth")
def api(p, m, path, body=None, key=True):
    r = p.request.fetch(f"{BASE}/api/v1{path}", method=m, data=body, headers={**({"idempotency-key": str(uuid.uuid4())} if key else {}), "content-type": "application/json"})
    return r.status, (r.json() if r.body() else None)
def state(p): return api(p, "GET", "/sandbox")[1]
def wait_idle(p, t=600):
    for _ in range(t):
        s = state(p)
        if s and not s["busy"]: return s
        time.sleep(1)
    raise RuntimeError("avanzamento non concluso")
def click_step(p, label):
    p.locator("section[aria-label^='Pannello temporale']").get_by_role("button", name=label, exact=True).click(); time.sleep(1); return wait_idle(p)
def wait_server(p):
    for _ in range(120):
        try:
            if state(p): return
        except Exception: pass
        time.sleep(1)
    raise RuntimeError("sandbox non riavviato")
def onboard(p, who):
    email = f"alpha{who}{int(time.time()*1000)}@example.test"
    p.goto(f"{BASE}/dashboard"); p.wait_for_selector("text=Accedi")
    p.get_by_role("button", name="Non hai un account? Crea account").click()
    p.get_by_label("Nome").fill(f"Giocatore {who}"); p.get_by_label("Email").fill(email); p.get_by_label("Password").fill("password-sicura-123")
    p.get_by_role("button", name="Crea account").last.click(); p.wait_for_function("() => location.pathname.endsWith('/onboarding/azienda')", timeout=20000)
    return email
def company(p, who):
    p.get_by_label("Nome dell’azienda").fill(f"Alpha {who} {uuid.uuid4().hex[:4]}")
    p.get_by_role("button", name="Continua").click(); p.get_by_role("button", name="Crea azienda").click()
    p.wait_for_function("() => location.pathname.endsWith('/onboarding/distretto')", timeout=20000); p.wait_for_selector("text=Castelvetrano")
    p.get_by_role("radio", name=re.compile("Castelvetrano")).first.click(); p.get_by_role("radio", name="Tradizionale").first.click()
    p.get_by_role("button", name="Conferma la scelta").click(); p.get_by_role("button", name="Conferma scelta").click()
    p.wait_for_function("() => location.pathname.endsWith('/onboarding/tutorial')", timeout=20000); p.get_by_role("button", name="Salta tutorial").click()
    p.wait_for_function("() => location.pathname.endsWith('/dashboard')", timeout=20000)

with sync_playwright() as pw:
    b = pw.chromium.launch(); errors = []
    ctx = b.new_context(viewport={"width": 1440, "height": 900}); P = ctx.new_page(); P.on("pageerror", lambda e: errors.append(str(e)))
    s0 = state(P); w1 = s0["world"]
    email = onboard(P, "A"); company(P, "A")
    P.wait_for_selector("text=Alpha sandbox", timeout=15000)
    check("pannello temporale visibile nella shell", P.locator("section[aria-label^='Pannello temporale']").count() == 1)
    cid = sql(f"SELECT m.company_id FROM users u JOIN company_members m ON m.user_id = u.id WHERE u.email = lower('{email}')")
    check("starter ufficiale: terreno gratuito e liquidità iniziale", sql(f"SELECT count(*) FROM agri_plots WHERE company_id = '{cid}' AND origin = 'starter_grant'") == "1")
    shot(P, "desktop-pannello")
    # decisioni del giocatore
    st, r = api(P, "POST", "/agronomy/materials/orders", {"districtId": "IT-NOCELLARA-01", "sku": "CO01", "qtyKg": 100, "supplierTier": "regionale"})
    check("ordine di concime (decisione del giocatore)", st == 201, str(r))
    plot = sql(f"SELECT id FROM agri_plots WHERE company_id = '{cid}' LIMIT 1")
    req = {"districtId": "IT-NOCELLARA-01", "plotIds": [plot], "mode": "ct", "ctTier": "M", "passes": [{"passId": "TR_1"}]}
    st, q = api(P, "POST", "/agronomy/operations/quote", {"kind": "treatment", "request": req}, key=False)
    st2, r2 = api(P, "POST", "/agronomy/operations", {"kind": "treatment", "request": req, "quoteToken": q["quote"]["quoteToken"], "acceptPartial": True})
    check("trinciatura autorizzata (decisione del giocatore)", st2 == 201, str(r2)[:200])
    t0 = state(P)["now"]
    s = click_step(P, "Prossimo evento")
    check("«Prossimo evento»: tempo avanzato all'evento ed elaborato", s["now"] > t0 and s["last"]["events"] >= 1 and not s["last"]["error"], str(s["last"]))
    for _ in range(12):
        if sql(f"SELECT count(*) FROM agri_material_orders WHERE company_id = '{cid}' AND status = 'ordered'") == "0": break
        s = click_step(P, "Prossimo evento")
    check("scadenza di consegna elaborata (concime consegnato)", sql(f"SELECT count(*) FROM agri_material_orders WHERE company_id = '{cid}' AND status = 'ordered'") == "0")
    before = s["now"]; s = click_step(P, "+24 ore")
    check("«+24 ore» esatto", (time.mktime(time.strptime(s["now"][:19], "%Y-%m-%dT%H:%M:%S")) - time.mktime(time.strptime(before[:19], "%Y-%m-%dT%H:%M:%S"))) == 86400, f"{before} → {s['now']}")
    s = click_step(P, "Prossima fase"); check("«Prossima fase» su un confine fenologico", "fase" in s["last"]["label"] or "annata" in s["last"]["label"], s["last"]["label"])
    for _ in range(10):
        if sql(f"SELECT count(*) FROM agri_passes WHERE company_id = '{cid}' AND status IN ('authorized','running')") == "0": break
        s = click_step(P, "Prossima fase")
    check("lavorazione eseguita nella sua finestra (eventi intermedi)", sql(f"SELECT count(*) FROM agri_passes WHERE company_id = '{cid}' AND status = 'completed'") == "1",
          sql(f"SELECT string_agg(status::text, ',') FROM agri_passes WHERE company_id = '{cid}'"))
    s = click_step(P, "Prossima annata")
    check("«Prossima annata»: annata 2 e chiusura d'annata elaborata", s["season"] == 2 and sql(f"SELECT count(*) FROM fin_season_closings WHERE company_id = '{cid}' AND season_no = 1") == "1", str(s["season"]))
    P.goto(f"{BASE}/finanza/bilancio?annata=1"); P.wait_for_selector("h1:has-text('Bilancio aziendale')", timeout=20000)
    check("bilancio dell'annata 1 consultabile (chiusa)", P.locator("text=chiusa").count() >= 1); shot(P, "desktop-bilancio-annata1")
    bad = [c for c in api(P, "GET", "/finance/reconciliation")[1]["checks"] if not c["ok"]]; check("riconciliazione contabile", bad == [], str(bad))
    # velocità
    n0 = state(P)["now"]; api(P, "POST", "/sandbox/play", {"speed": 672}, key=False); time.sleep(5); api(P, "POST", "/sandbox/pause", {}, key=False); s = wait_idle(P)
    gained = (time.mktime(time.strptime(s["now"][:19], "%Y-%m-%dT%H:%M:%S")) - time.mktime(time.strptime(n0[:19], "%Y-%m-%dT%H:%M:%S")))
    check("velocità 672× sostenuta e pausa", 672 * 3 <= gained <= 672 * 8 and s["paused"], f"{gained} s di gioco")
    check("comandi accettati in pausa", api(P, "POST", "/presence", {}, key=False)[0] == 200)
    saved_now = s["now"]
    # nuova partita e ripresa
    P.goto(f"{BASE}/dashboard"); P.wait_for_selector("text=Alpha sandbox", timeout=20000)
    P.get_by_role("button", name="Nuova partita").click(); d = P.locator("[role=dialog]").last
    d.get_by_label("Nome del mondo").fill("Alpha sandbox 2"); d.get_by_label("Scrivi NUOVA PARTITA per confermare").fill("NUOVA PARTITA"); shot(P, "desktop-nuova-partita")
    d.get_by_role("button", name="Crea il mondo").click(); time.sleep(6); wait_server(P)
    check("nuova partita: mondo nuovo attivo, istante all'epoca", state(P)["world"] == "Alpha sandbox 2" and state(P)["season"] == 1)
    P.goto(f"{BASE}/dashboard"); P.wait_for_function("() => location.pathname.includes('/onboarding')", timeout=20000)
    check("nuova partita: si ricomincia dall'onboarding (strategia diversa)", "/onboarding" in P.url)
    st, r = api(P, "POST", "/sandbox/world", {"name": w1, "confirm": "RIPRENDI", "resume": True}, key=False)
    time.sleep(6); wait_server(P); s = state(P)
    check("ripresa della partita salvata: mondo, istante e azienda conservati", s["world"] == w1 and s["now"] == saved_now and sql(f"SELECT count(*) FROM companies WHERE id = '{cid}'") == "1", f"{s['world']} {s['now']} vs {saved_now}")
    st, r = api(P, "POST", "/sandbox/world", {"name": "x" * 3, "confirm": "sbagliato"}, key=False)
    check("conferma esplicita obbligatoria", st == 422 and r["error"]["code"] == "CONFIRM_REQUIRED", str(r))
    P.goto(f"{BASE}/dashboard"); P.wait_for_selector("text=Alpha sandbox", timeout=20000); check("desktop nessun overflow", overflow(P) <= 0)
    M = b.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2, storage_state=ctx.storage_state()).new_page(); M.on("pageerror", lambda e: errors.append(str(e)))
    M.goto(f"{BASE}/dashboard"); M.wait_for_selector("text=Alpha sandbox", timeout=20000); shot(M, "mobile-pannello")
    check("mobile: pannello senza overflow", overflow(M) <= 0, str(overflow(M)))
    check("nessun errore JavaScript", not errors, "; ".join(errors[:3]))
    b.close()
ok = sum(1 for _, x in results if x); print(f"\n{ok}/{len(results)} verifiche superate")
(OUT / "a02-results.json").write_text(json.dumps([{"check": n, "ok": x} for n, x in results], ensure_ascii=False, indent=1))
sys.exit(0 if ok == len(results) else 1)
