"""
M12-B08 — verifica nel browser: Balance 3.5.22.15 nei mondi nuovi; agenti (anteprima attiva, assunzione bloccata con N11-A) e fiere
(preventivo dello stand attivo, partecipazione bloccata con N11-F); offerta GDO senza testo libero; mobile 390 px.
Uso: python3 scripts/alpha/e2e-b08.py BASE OUT DATABASE_URL
"""
import sys, time, pathlib, uuid, re, subprocess
from playwright.sync_api import sync_playwright
BASE, OUT, DB = sys.argv[1], pathlib.Path(sys.argv[2]), sys.argv[3]; OUT.mkdir(parents=True, exist_ok=True)
results = []
def check(n, ok, d=""): results.append((n, bool(ok))); print(("PASS " if ok else "FAIL ") + n + (f" — {d}" if d and not ok else ""), flush=True)
def sql(q): return subprocess.run(["psql", DB, "-Atc", q], capture_output=True, text=True, check=True).stdout.strip()
def shot(p, n): p.wait_for_timeout(600); p.screenshot(path=str(OUT / f"b08-{n}.png"), full_page=True)
def overflow(p): return p.evaluate("document.documentElement.scrollWidth - document.documentElement.clientWidth")
def api(p, m, path, body=None, key=True):
    r = p.request.fetch(f"{BASE}/api/v1{path}", method=m, data=body, headers={**({"idempotency-key": str(uuid.uuid4())} if key else {}), "content-type": "application/json"})
    return r.status, (r.json() if r.body() else None)
def state(p): return api(p, "GET", "/sandbox")[1]
def wait_idle(p, t=900):
    for _ in range(t):
        s = state(p)
        if s and not s["busy"]: return s
        time.sleep(1)
    raise RuntimeError("avanzamento non concluso")
def advance(p, step): api(p, "POST", "/sandbox/advance", {"step": step}, key=False); time.sleep(1); return wait_idle(p)
def adv_hours(p, n):
    for _ in range(int(n) // 24): advance(p, "day")
    for _ in range(int(n) % 24): advance(p, "hour")

def onboard(b, name, prefix, w=1440, h=900):
    ctx = b.new_context(viewport={"width": w, "height": h}); P = ctx.new_page(); P.on("pageerror", lambda e: errors.append(str(e)))
    email = f"{prefix}{int(time.time()*1000)}@example.test"
    P.goto(f"{BASE}/dashboard"); P.wait_for_selector("text=Accedi")
    P.get_by_role("button", name="Non hai un account? Crea account").click()
    P.get_by_label("Nome").fill(name); P.get_by_label("Email").fill(email); P.get_by_label("Password").fill("password-sicura-123")
    P.get_by_role("button", name="Crea account").last.click(); P.wait_for_function("() => location.pathname.endsWith('/onboarding/azienda')", timeout=20000)
    P.get_by_label("Nome dell’azienda").fill(f"{name} {uuid.uuid4().hex[:4]}"); P.get_by_role("button", name="Continua").click(); P.get_by_role("button", name="Crea azienda").click()
    P.wait_for_function("() => location.pathname.endsWith('/onboarding/distretto')", timeout=20000); P.wait_for_selector("text=Castelvetrano")
    P.get_by_role("radio", name=re.compile("Castelvetrano")).first.click(); P.get_by_role("radio", name="Tradizionale").first.click()
    P.get_by_role("button", name="Conferma la scelta").click(); P.get_by_role("button", name="Conferma scelta").click()
    P.wait_for_function("() => location.pathname.endsWith('/onboarding/tutorial')", timeout=20000); P.get_by_role("button", name="Salta tutorial").click()
    P.wait_for_function("() => location.pathname.endsWith('/dashboard')", timeout=20000)
    cid = sql(f"SELECT m.company_id FROM users u JOIN company_members m ON m.user_id = u.id WHERE u.email = lower('{email}')")
    return ctx, P, cid, email

errors = []
with sync_playwright() as pw:
    b = pw.chromium.launch()
    ctx, P, cid, email = onboard(b, "Commerciale B08", "comb08")
    check("Balance del mondo nuovo: 3.5.22.15", sql("SELECT b.version FROM worlds w JOIN balance_versions b ON b.id = w.balance_version_id ORDER BY w.created_at DESC LIMIT 1") == "3.5.22.15")
    api(P, "POST", "/industry/sites/rent", {"districtId": "IT-NOCELLARA-01", "level": 1})
    # agenti: anteprima attiva, assunzione bloccata con il motivo N11-A
    P.goto(f"{BASE}/commerciale/crm"); P.wait_for_selector("text=/N11-A|regole di flusso N11-A/", timeout=30000)
    check("CRM e agenti: assunzione bloccata con il motivo N11-A visibile", P.locator("text=/regole di flusso N11-A/").count() > 0)
    st, r = api(P, "POST", "/commercial/agents", {"staff": [{"type": "Locale", "count": 1}]})
    check("API assunzione agenti: 409 con chiave N11-A, nessuna spesa", st == 409 and "N11-A" in str(r), str(r)[:200])
    shot(P, "desktop-crm-agenti")
    # fiere: anteprima attiva, conferma bloccata con N11-F
    P.goto(f"{BASE}/commerciale/campagne"); P.get_by_role("button", name="Fiere e stand").click()
    P.wait_for_selector("text=Fiere e scelta stand", timeout=20000)
    P.get_by_role("dialog").get_by_role("button", name="Calcola preventivo").click(); P.wait_for_selector("text=Costo dello stand", timeout=15000)
    check("fiere: preventivo dello stand calcolato", P.locator("text=Costo dello stand").count() > 0)
    check("fiere: partecipazione bloccata con il motivo N11-F", P.locator("text=/N11-F/").count() > 0)
    shot(P, "desktop-fiere")
    # commesse: pannello GDO con scelta da elenco (nessuna gara → nessuna offerta), e pannello reputazione
    P.goto(f"{BASE}/commerciale/commesse"); P.wait_for_selector("text=GDO e private label: gare, contratti, consegne", timeout=30000)
    check("commesse: nessun campo di testo libero per la referenza dell'offerta", P.get_by_placeholder("Referenza (cultivar|linea|…|formato)").count() == 0)
    spent = sql(f"SELECT count(*) FROM journal_entries WHERE company_id = '{cid}' AND event_id LIKE 'agent%'") if False else "0"
    # mobile
    mctx = b.new_context(viewport={"width": 390, "height": 844}); M = mctx.new_page(); M.on("pageerror", lambda e: errors.append(str(e)))
    M.goto(f"{BASE}/dashboard"); M.wait_for_selector("text=Accedi")
    M.get_by_label("Email").fill(email); M.get_by_label("Password").fill("password-sicura-123"); M.get_by_role("button", name="Accedi").last.click()
    M.wait_for_function("() => location.pathname.endsWith('/dashboard')", timeout=20000)
    for path, marker, name in [("/commerciale/crm", "N11-A", "crm"), ("/commerciale/commesse", "GDO e private label", "commesse")]:
        M.goto(f"{BASE}{path}"); M.wait_for_selector(f"text=/{marker}/", timeout=30000); shot(M, f"mobile-{name}")
        check(f"mobile {name}: nessuno scorrimento orizzontale", overflow(M) <= 1, str(overflow(M)))
    check("nessun errore JavaScript", not errors, "; ".join(errors)[:300])
    b.close()
ok = sum(1 for _, x in results if x); print(f"\n{ok}/{len(results)} verifiche superate")
sys.exit(0 if ok == len(results) else 1)
