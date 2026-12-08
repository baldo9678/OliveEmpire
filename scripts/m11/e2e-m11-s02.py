"""
M11-S02 — Verifica end-to-end in browser reale (desktop 1440x900, mobile 390x844 @2x) su un mondo nuovo 3.5.22.14.

Orologio virtuale unico per API e fixture (VIRTUAL_CLOCK_OFFSET_H); l'API viene riavviata con offset crescenti e gli
eventi dovuti sono elaborati come dal worker (fixture `drain`).
Percorso:
  fase 1 — onboarding dall'interfaccia di A (vacanza), P (Premium), F1/F2 (fido); A attiva la vacanza dalla UI (ore reali
           con frazioni), comandi rifiutati dal server, rientro anticipato dalla UI, esito OE-096 e «Torna al gioco»;
           seconda vacanza di 2 h per il rientro automatico offline. P: calendario avanzato bloccato (Base), attivazione
           amministrativa di test (fixture, audit), programmazione dei trattamenti dell'annata successiva dalla UI.
  fase 2 — dopo la chiusura dell'annata 1: rientro automatico di A elaborato offline e mostrato; F1/F2 chiedono il fido
           dalla UI; quattro revisioni sature (fixture); F1 sceglie la durata (6 annate) dalla scheda del fido;
           F2 vede la scadenza delle 24 ore e il default di 12 annate.
  fase 3 — 25 ore dopo: conversione automatica di F2 in 12 annate elaborata offline e visibile nella scheda.
Mobile: stesse pagine senza overflow orizzontale.
Uso: python3 scripts/m11/e2e-m11-s02.py BASE_URL OUT_DIR DATABASE_URL(_dev) WORLD OFFSET0
"""
import sys, time, pathlib, uuid, re, json, subprocess, os, signal, urllib.request
from playwright.sync_api import sync_playwright

BASE = sys.argv[1]; OUT = pathlib.Path(sys.argv[2]); OUT.mkdir(parents=True, exist_ok=True); DB = sys.argv[3]; WORLD = sys.argv[4]; OFF0 = float(sys.argv[5])
PWD = "password-sicura-123"; results = []; api = None; off = OFF0
EPOCH = None

def check(name, ok, detail=""):
    results.append((name, bool(ok))); print(("PASS " if ok else "FAIL ") + name + (f" — {detail}" if detail and not ok else ""), flush=True)
def env(o): return {**os.environ, "ALLOW_VIRTUAL_CLOCK": "true", "VIRTUAL_CLOCK_OFFSET_H": str(o), "API_ENGINE": "3.5.22", "DEFAULT_WORLD_NAME": WORLD, "DATABASE_URL": DB}
def start_api(o):
    global api, off
    off = o
    if api: os.killpg(api.pid, signal.SIGTERM); api.wait(); time.sleep(1)
    api = subprocess.Popen(["npx", "tsx", "src/index.ts"], cwd="apps/api", env=env(o), stdout=open(f"/tmp/api-m11s02-{o}.log", "w"), stderr=subprocess.STDOUT, preexec_fn=os.setsid)
    for _ in range(90):
        try: urllib.request.urlopen("http://localhost:4000/api/v1/health", timeout=1); return
        except Exception: time.sleep(1)
    raise RuntimeError("API non avviata")
def fixture(mode, email=""):
    r = subprocess.run(["npx", "tsx", "scripts/m11/e2e-fixture-m11.ts", mode, email], env=env(off), capture_output=True, text=True)
    print("fixture", mode, r.stdout.strip()[-300:], r.stderr.strip()[-500:], flush=True); return r.returncode == 0, r.stdout
def sql(q): return subprocess.run(["psql", DB, "-Atc", q], capture_output=True, text=True, check=True).stdout.strip()
def vh():  # ore virtuali dall'epoca del mondo
    return (time.time() + off * 3600 - EPOCH) / 3600
def wait_path(page, suffix): page.wait_for_function("s => location.pathname.endsWith(s)", arg=suffix, timeout=20000)
def shot(page, tag, name): page.wait_for_timeout(500); page.screenshot(path=str(OUT / f"s02-{tag}-{name}.png"), full_page=False); print("shot", f"s02-{tag}-{name}", flush=True)
def overflow(page): return page.evaluate("document.documentElement.scrollWidth - document.documentElement.clientWidth")
def nav_h1(page, path, text):
    page.evaluate("p => { history.pushState({}, '', p); dispatchEvent(new PopStateEvent('popstate')); }", path)
    page.wait_for_selector(f"h1:has-text('{text}')", timeout=20000)
def api_call(page, method, path, body=None):
    r = page.request.fetch(f"{BASE}/api/v1{path}", method=method, data=body, headers={"idempotency-key": str(uuid.uuid4()), "content-type": "application/json"})
    return r.status, (r.json() if r.body() else None)
def dialog(page): return page.locator("[role=dialog]").last
def onboard(page, who):
    email = f"m11s2{who.lower()}{int(time.time()*1000)}@example.test"
    page.goto(f"{BASE}/dashboard"); page.wait_for_selector("text=Accedi")
    page.get_by_role("button", name="Non hai un account? Crea account").click()
    page.get_by_label("Nome").fill(f"Giocatore {who}"); page.get_by_label("Email").fill(email); page.get_by_label("Password").fill(PWD)
    page.get_by_role("button", name="Crea account").last.click(); wait_path(page, "/onboarding/azienda")
    page.get_by_label("Nome dell’azienda").fill(f"Oleificio {who} {uuid.uuid4().hex[:5]}")
    page.get_by_role("button", name="Continua").click(); page.get_by_role("button", name="Crea azienda").click()
    wait_path(page, "/onboarding/distretto"); page.wait_for_selector("text=Castelvetrano")
    page.get_by_role("radio", name=re.compile("Castelvetrano")).first.click(); page.get_by_role("radio", name="Tradizionale").first.click()
    page.get_by_role("button", name="Conferma la scelta").click(); page.get_by_role("button", name="Conferma scelta").click()
    wait_path(page, "/onboarding/tutorial"); page.get_by_role("button", name="Salta tutorial").click(); wait_path(page, "/dashboard")
    return email
def newpage(b, vp, scale, errors):
    ctx = b.new_context(viewport=vp, device_scale_factor=scale); page = ctx.new_page(); page.on("pageerror", lambda e: errors.append(str(e))); return page
def reopen(page, path, h1):
    page.goto(f"{BASE}{path}"); page.wait_for_selector(f"h1:has-text('{h1}')", timeout=30000)
def activate_vacation(page, hours):
    reopen(page, "/azienda", "Profilo e modalità vacanza"); page.wait_for_selector("text=Modalità vacanza", timeout=15000)
    page.get_by_label("Durata richiesta (ore reali)").fill(hours)
    page.get_by_role("button", name="Attiva modalità vacanza").click()
    dialog(page).get_by_role("button", name="Attiva").click()
    page.wait_for_selector("text=Azienda in vacanza", timeout=20000)

try:
    start_api(OFF0)
    EPOCH = int(sql(f"SELECT extract(epoch FROM epoch_at)::bigint FROM worlds WHERE name = '{WORLD}'"))
    with sync_playwright() as p:
        b = p.chromium.launch(); errors = []
        A = newpage(b, {"width": 1440, "height": 900}, 1, errors); ea = onboard(A, "A")
        P = newpage(b, {"width": 1440, "height": 900}, 1, errors); ep = onboard(P, "P")
        F1 = newpage(b, {"width": 1440, "height": 900}, 1, errors); ef1 = onboard(F1, "F1")
        F2 = newpage(b, {"width": 1440, "height": 900}, 1, errors); ef2 = onboard(F2, "F2")
        for e in (ef1, ef2): fixture("capital", e); fixture("revenue", e)
        fixture("capital", ep)
        cid = {e: sql(f"SELECT m.company_id FROM users u JOIN company_members m ON m.user_id = u.id WHERE u.email = lower('{e}')") for e in (ea, ep, ef1, ef2)}
        print("ore virtuali", round(vh(), 2), flush=True)

        # ---------------- A: vacanza reale, rientro anticipato
        activate_vacation(A, "1,5")
        check("vacanza attivata dalla UI (frazione di ora)", sql(f"SELECT requested_h FROM acct_vacations WHERE company_id = '{cid[ea]}' AND status = 'active'") in ("1.5000", "1.500000", "1.50", "1.5"),
              sql(f"SELECT requested_h FROM acct_vacations WHERE company_id = '{cid[ea]}'"))
        check("banner: attività interne sospese, rientro automatico", A.locator("text=rientro automatico il").count() >= 1)
        shot(A, "desktop", "oe038-vacanza-attiva")
        st, r = api_call(A, "POST", "/agronomy/materials/orders", {"districtId": "IT-NOCELLARA-01", "sku": "CO01", "qtyKg": 10, "supplierTier": "locale"})
        check("comandi di gioco rifiutati dal server in vacanza", st == 409 and r["error"]["details"]["reason"] == "VACATION_ACTIVE", str(r))
        check("letture ammesse in vacanza", api_call(A, "GET", "/land/plots")[0] == 200)
        A.get_by_role("button", name="Rientra adesso").click(); dialog(A).get_by_role("button", name="Rientra").click()
        A.wait_for_selector("text=Rientro dalla vacanza: esito", timeout=20000)
        check("OE-096 esito reale: rientro anticipato", A.locator("text=rientro anticipato").count() >= 1)
        shot(A, "desktop", "oe096-esito-anticipato")
        A.get_by_role("button", name="Torna al gioco").click(); A.wait_for_selector("text=Esito già visionato", timeout=15000)
        check("«Torna al gioco» registra la presa visione", sql(f"SELECT count(*) FROM acct_vacations WHERE company_id = '{cid[ea]}' AND acknowledged_at IS NOT NULL") == "1")
        used, real = map(float, sql(f"SELECT used_h, extract(epoch FROM ended_at - started_at)/3600 FROM acct_vacations WHERE company_id = '{cid[ea]}'").split("|"))
        check("ore effettive scalate senza arrotondamento a giornate", 0 < used < 1.5 and abs(used - real) < 1e-4, f"{used} vs {real}")
        activate_vacation(A, "2")
        check("seconda vacanza di 2 h attiva", sql(f"SELECT count(*) FROM acct_vacations WHERE company_id = '{cid[ea]}' AND status = 'active'") == "1")

        # ---------------- P: Premium amministrativo di test
        reopen(P, "/uliveti/calendario/premium", "Calendario avanzato")
        check("Base: programmazione futura bloccata con motivo", P.locator("text=Piano Base").count() >= 1 and P.get_by_role("button", name="Programma trattamenti").count() == 0)
        for path in ["/account/subscription", "/account/premium", "/admin/premium"]:
            st, _ = api_call(P, "POST", path, {"plan": "premium"}); check(f"nessuna attivazione via API {path}", st == 404, str(st))
        ok, _ = fixture("premium", ep); check("attivazione amministrativa di test (audit)", ok and sql(f"SELECT count(*) FROM admin_audit_log WHERE action = 'premium_activate_test'") == "1")
        reopen(P, "/uliveti/calendario/premium", "Calendario avanzato")
        P.wait_for_selector("text=Programma le annate successive", timeout=15000)
        check("Premium attivo nel calendario", P.locator("text=Premium attivo").count() >= 1)
        plot_sel = P.get_by_label("Appezzamento"); plot_sel.select_option(index=1)
        season = P.get_by_label("Annata").input_value()
        P.get_by_role("button", name="Programma trattamenti").click()
        dlg = dialog(P); dlg.wait_for(timeout=10000)
        check("dialogo dell’annata successiva (Premium)", dlg.locator(f"text=annata {season} (Premium)").count() >= 1, season)
        dlg.get_by_label("CO01 organico").uncheck(); dlg.get_by_label("Trinciatura 1").check()
        dlg.get_by_role("button", name="Calcola preventivo").click(); P.wait_for_timeout(1500)
        shot(P, "desktop", "premium-preventivo")
        dlg.get_by_role("button", name="Autorizza").click()
        P.wait_for_selector("text=Autorizzazione registrata", timeout=20000)
        check("trattamento dell’annata successiva autorizzato", sql(f"SELECT count(*) FROM agri_passes WHERE company_id = '{cid[ep]}' AND season_no = {season} AND status = 'authorized'") == "1")
        dlg.get_by_role("button", name="Chiudi").click()
        shot(P, "desktop", "premium-calendario")
        check("piano Premium visibile solo per P", api_call(A, "GET", "/account")[1]["plan"]["current"] == "base" and api_call(P, "GET", "/account")[1]["plan"]["current"] == "premium")

        # ---------------- fase 2: dopo la chiusura dell'annata 1
        target = 168 + 2.5; start_api(round(off + (target - vh()), 2)); fixture("drain")
        print("ore virtuali", round(vh(), 2), flush=True)
        check("chiusura dell’annata 1 elaborata", sql(f"SELECT count(*) FROM scheduled_events e JOIN worlds w ON w.id = e.world_id WHERE w.name = '{WORLD}' AND e.type = 'SEASON_CLOSE' AND e.status = 'completed'") >= "1")
        v = json.loads(sql(f"SELECT json_build_object('s', status, 'k', end_kind)::text FROM acct_vacations WHERE company_id = '{cid[ea]}' ORDER BY started_at DESC LIMIT 1"))
        check("rientro automatico elaborato offline", v == {"s": "ended", "k": "auto"}, str(v))
        reopen(A, "/azienda", "Profilo e modalità vacanza"); A.wait_for_selector("text=Rientro dalla vacanza: esito", timeout=15000)
        check("OE-096 esito del rientro automatico", A.locator("text=rientro automatico").count() >= 1)
        shot(A, "desktop", "oe096-esito-automatico")
        for page, e in ((F1, ef1), (F2, ef2)):
            reopen(page, "/finanza", "Finanza"); page.wait_for_selector("text=Fido operativo", timeout=15000)
            page.get_by_label("Importo concesso (€)").fill("10000")
            page.get_by_role("button", name="Richiedi il fido").click(); dialog(page).get_by_role("button", name="Conferma").click()
            page.wait_for_selector("text=Concesso", timeout=20000)
            ok, out = fixture("saturate", e); check(f"fixture: quattro revisioni sature ({e[:8]})", ok and "true" in out, out)
            reopen(page, "/finanza", "Finanza"); page.wait_for_selector("text=Piano di rientro innescato", timeout=20000)
            page.wait_for_selector("text=Scegli entro il", timeout=15000)
            check("scheda del fido: scadenza delle 24 ore e default 12 annate", page.locator("p", has_text="Scegli entro il").filter(has_text="automaticamente in 12 annate").count() == 1)
        F2.locator("text=Piano di rientro innescato").scroll_into_view_if_needed(); shot(F2, "desktop", "fido-scadenza-24h")
        dl = sql(f"SELECT extract(epoch FROM saturation_plan_deadline_at - now())/3600 FROM fin_revolving WHERE company_id = '{cid[ef2]}'")
        # F1 sceglie la durata dalla UI
        F1.get_by_label(re.compile("Durata del piano")).fill("6"); F1.wait_for_timeout(1200)
        F1.locator("text=Piano di rientro innescato").scroll_into_view_if_needed(); shot(F1, "desktop", "fido-scelta-durata")
        F1.get_by_role("button", name="Converti in piano di rientro").click(); dialog(F1).get_by_role("button", name="Converti").click()
        F1.wait_for_selector("text=Conversione nel piano di rientro", timeout=20000); F1.wait_for_timeout(1000)
        check("F1: piano in 6 annate scelto dalla UI", sql(f"SELECT annate FROM fin_loans WHERE company_id = '{cid[ef1]}' AND product = 'restructuring'") == "6")
        reopen(F1, "/finanza", "Finanza"); F1.wait_for_selector("text=Fido operativo", timeout=15000)
        check("F1: scheda mostra il piano in corso, nessuna nuova scelta", F1.locator("text=Piano di rientro da saturazione in corso").count() >= 1 and F1.get_by_role("button", name="Converti in piano di rientro").count() == 0)

        # ---------------- fase 3: 24 ore dopo, conversione automatica di F2
        start_api(round(off + 25, 2)); fixture("drain")
        loan = sql(f"SELECT annate || '|' || principal_eur || '|' || purpose FROM fin_loans WHERE company_id = '{cid[ef2]}' AND product = 'restructuring'")
        check("F2: conversione automatica in 12 annate sull’utilizzato", loan.startswith("12|9000.00|") and "auto:" in loan, loan)
        check("F2: un solo piano (nessuna duplicazione)", sql(f"SELECT count(*) FROM fin_loans WHERE company_id = '{cid[ef2]}' AND product = 'restructuring'") == "1")
        reopen(F2, "/finanza", "Finanza"); F2.wait_for_selector("text=Fido operativo", timeout=15000)
        check("F2: scheda del fido con piano in corso e conversione nei movimenti", F2.locator("text=Piano di rientro da saturazione in corso").count() >= 1 and F2.locator("text=Conversione nel piano di rientro").count() >= 1)
        F2.locator("text=Movimenti del fido").scroll_into_view_if_needed(); shot(F2, "desktop", "fido-conversione-automatica")
        st, r = api_call(F2, "POST", "/finance/revolving/plan", {"annate": 6})
        check("F2: scelta dopo la conversione rifiutata", st == 409, str(r))
        for e in (ea, ep, ef1, ef2):
            pg = {ea: A, ep: P, ef1: F1, ef2: F2}[e]
            bad = [c for c in api_call(pg, "GET", "/finance/reconciliation")[1]["checks"] if not c["ok"]]
            check(f"riconciliazione contabile ({e[:8]})", bad == [], str(bad))
        for pg in (A, P, F1, F2): check("desktop nessun overflow", overflow(pg) <= 0, str(overflow(pg)))

        # ---------------- mobile
        M = newpage(b, {"width": 390, "height": 844}, 2, errors)
        r = M.request.post(f"{BASE}/api/v1/auth/login", data={"email": ef2.lower(), "password": PWD}); check("mobile: accesso", r.status == 200, str(r.status))
        for path, h1, name in [("/azienda", "Profilo e modalità vacanza", "oe038"), ("/finanza", "Finanza", "fido"), ("/uliveti/calendario/premium", "Calendario avanzato", "premium")]:
            try:
                reopen(M, path, h1); check(f"mobile {name} senza overflow", overflow(M) <= 0, str(overflow(M))); shot(M, "mobile", name)
            except Exception as ex: check(f"mobile {name}", False, str(ex)[:200])
        check("nessun errore JavaScript", not errors, "; ".join(errors[:3]))
        b.close()
finally:
    if api: os.killpg(api.pid, signal.SIGTERM)
    n_ok = sum(1 for _, ok in results if ok); print(f"\n{n_ok}/{len(results)} verifiche superate", flush=True)
    (OUT / "s02-results.json").write_text(json.dumps([{"check": n, "ok": ok} for n, ok in results], ensure_ascii=False, indent=1))
    sys.exit(0 if results and n_ok == len(results) else 1)
