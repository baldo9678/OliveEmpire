"""
M12-B09 — verifica nel browser (sandbox b09_v1), solo percorsi accessibili al giocatore, nessuna fixture:
1. CRM: sezione «Agenti in servizio (N11-A)», anteprima con copertura esplicita, assunzione Locale dall'interfaccia, fisso addebitato.
2. Fiere: calendario sperimentale nel dialogo, preventivo e iscrizione con pagamento dello stand; prospect all'apertura (avanzamento reale).
3. Key Account GDO assunto dall'interfaccia; se un prospect convertito apre una gara, anteprima dell'offerta con il blocco rischio E1
   (sottocosto: avviso e casella di conferma). L'invio resta soggetto ai requisiti di gara (reputazione minima), non aggirati.
4. Fusti e IBC: scheda di trasferimento T1 visibile; con una sola sede mostra il requisito della seconda sede (nessuna fixture).
5. Mobile 390 px: CRM e dialogo fiere senza scorrimento orizzontale.
Uso: python3 scripts/alpha/e2e-b09.py BASE OUT DATABASE_URL
"""
import sys, time, pathlib, uuid, re, subprocess
from playwright.sync_api import sync_playwright
BASE, OUT, DB = sys.argv[1], pathlib.Path(sys.argv[2]), sys.argv[3]; OUT.mkdir(parents=True, exist_ok=True)
results = []
def check(n, ok, d=""): results.append((n, bool(ok))); print(("PASS " if ok else "FAIL ") + n + (f" — {d}" if d and not ok else ""), flush=True)
def note(t): print("NOTE " + t, flush=True)
def sql(q): return subprocess.run(["psql", DB, "-Atc", q], capture_output=True, text=True, check=True).stdout.strip()
def shot(p, n): p.wait_for_timeout(600); p.screenshot(path=str(OUT / f"b09-{n}.png"), full_page=True)
def overflow(p): return p.evaluate("document.documentElement.scrollWidth - document.documentElement.clientWidth")
def api(p, m, path, body=None, key=True):
    r = p.request.fetch(f"{BASE}/api/v1{path}", method=m, data=body, headers={**({"idempotency-key": str(uuid.uuid4())} if key else {}), "content-type": "application/json"})
    return r.status, (r.json() if r.body() else None)
def state(p): return api(p, "GET", "/sandbox")[1]
def wait_idle(p, t=1200):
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

def relogin(P, email):
    # dopo un avanzamento lungo la sessione può scadere (tempo di gioco): nuovo accesso dall'interfaccia, come farebbe il giocatore
    P.goto(f"{BASE}/dashboard"); P.wait_for_timeout(1500)
    if P.locator("text=Accedi").count():
        P.get_by_label("Email").fill(email); P.get_by_label("Password").fill("password-sicura-123")
        P.get_by_role("button", name="Accedi").last.click(); P.wait_for_function("() => location.pathname.endsWith('/dashboard')", timeout=20000)

errors = []
with sync_playwright() as pw:
    b = pw.chromium.launch()
    ctx, P, cid, email = onboard(b, "Commerciale B09", "comb09")
    sc = sql(f"SELECT coalesce(a.params->>'agents','') || '|' || coalesce(a.params->>'fairs','') FROM alpha_market_worlds a JOIN companies c ON c.world_id = a.world_id WHERE c.id = '{cid}'")
    check("scenario del mondo b09_v1: agenti e fiere attivi", sc == "1|1", sc)
    st, r = api(P, "POST", "/industry/sites/rent", {"districtId": "IT-NOCELLARA-01", "level": 1})
    check("sede in affitto (API reale)", st == 201, str(r)[:200])
    cash0 = float(sql(f"SELECT balance FROM accounts WHERE company_id = '{cid}' AND code = '1000'"))
    # ---------------------------------------------------------------- 1. agenti
    P.goto(f"{BASE}/commerciale/crm"); P.wait_for_selector("text=Agenti in servizio (N11-A)", timeout=30000)
    check("CRM: sezione agenti N11-A presente, piano d’organico solo indicativo", P.locator("text=/Piano d’organico indicativo/").count() > 0)
    card = P.locator("section, div").filter(has_text="Agenti in servizio (N11-A)").last
    P.get_by_label("Tipo").select_option("Locale"); P.get_by_role("button", name="Anteprima incarico").click()
    P.wait_for_selector("text=Fisso addebitato ora", timeout=15000)
    check("anteprima: copertura geografica esplicita (nessuna copertura inesistente)", P.locator("text=/Distretto di riferimento con sede attiva|IT-NOCELLARA-01/").count() > 0)
    check("tipi esteri non selezionabili", P.locator("option:disabled", has_text="Export manager").count() == 1)
    P.get_by_role("button", name="Assumi agente").click(); P.wait_for_selector("text=/Agente in servizio: fisso addebitato/", timeout=20000)
    n_ag = sql(f"SELECT count(*) FROM com_agents WHERE company_id = '{cid}' AND agent_type = 'Locale' AND status = 'active'")
    check("agente Locale in servizio (DB)", n_ag == "1", n_ag)
    shot(P, "desktop-crm-agente")
    # ---------------------------------------------------------------- 2. fiere
    P.goto(f"{BASE}/commerciale/campagne"); P.get_by_role("button", name="Fiere e stand").click()
    P.wait_for_selector("text=Calendario delle fiere (sperimentale F1)", timeout=20000)
    dlg = P.get_by_role("dialog")
    check("fiere estere bloccate nel calendario", dlg.locator("text=/mercato estero/").count() >= 2)
    dlg.get_by_label("Fiera").first.select_option("Regionale"); dlg.get_by_label("Stand").first.select_option("1")
    dlg.get_by_role("button", name="Preventivo iscrizione").click(); dlg.locator("text=Stand 1 (pagato ora)").wait_for(timeout=15000)
    shot(P, "desktop-fiera-preventivo")
    dlg.get_by_role("button", name="Iscriviti e paga lo stand").click(); dlg.locator("text=/Iscrizione confermata/").wait_for(timeout=20000)
    reg = sql(f"SELECT status || '|' || extract(epoch from opens_at)::bigint FROM com_fair_registrations WHERE company_id = '{cid}'")
    check("iscrizione registrata e stand pagato", reg.startswith("registered|"), reg)
    P.keyboard.press("Escape")
    # ---------------------------------------------------------------- 3. Key Account GDO
    api(P, "POST", "/commercial/catalog/items", {"referenceKey": "Nocellara|IM|olio GDO|IM|PK07", "status": "active", "unitPriceEur": "60.0000", "channels": ["GDO"]})
    P.goto(f"{BASE}/commerciale/crm"); P.wait_for_selector("text=Agenti in servizio (N11-A)", timeout=30000)
    P.get_by_label("Tipo").select_option("Key Account GDO"); P.get_by_label("Categoria").select_option("oil")
    P.get_by_role("button", name="Anteprima incarico").click(); P.wait_for_selector("text=Fisso addebitato ora", timeout=15000)
    if P.get_by_role("button", name="Assumi agente").count():
        P.get_by_role("button", name="Assumi agente").click(); P.wait_for_selector("text=/Agente in servizio: fisso addebitato/", timeout=20000)
    ka = sql(f"SELECT count(*) FROM com_agents WHERE company_id = '{cid}' AND agent_type = 'Key Account GDO'")
    check("Key Account GDO assunto dall’interfaccia", ka == "1", ka)
    spent = cash0 - float(sql(f"SELECT balance FROM accounts WHERE company_id = '{cid}' AND code = '1000'"))
    check("addebiti: fissi agenti 1.000 + 15.000 e stand 750 (più eventuali costi di gestione)", spent >= 16750 - 0.01, f"{spent:.2f}")
    # avanzamento reale fino a dopo l'apertura della fiera e a un periodo di KA
    adv_hours(P, 170)
    fr = sql(f"SELECT status || '|' || prospects_given || '|' || prospects_planned FROM com_fair_registrations WHERE company_id = '{cid}'")
    check("fiera svolta all’apertura: prospect entro il pianificato", fr.startswith("held|") and int(fr.split("|")[1]) <= int(fr.split("|")[2]), fr)
    pr = sql(f"SELECT count(*) FROM com_agent_prospects p JOIN com_agents a ON a.id = p.agent_id WHERE a.company_id = '{cid}'")
    check("prospect degli agenti distribuiti nel periodo (nessuna generazione immediata)", int(pr) > 0, pr)
    dup = sql("SELECT count(*) FROM (SELECT company_id, customer_id FROM com_crm_entries GROUP BY 1,2 HAVING count(*) > 1) x")
    check("nessun cliente duplicato nel CRM", dup == "0", dup)
    tid = sql(f"SELECT id FROM com_gdo_tenders WHERE origin = 'agent' AND status = 'open' AND opened_by = '{cid}' LIMIT 1")
    relogin(P, email)
    P.goto(f"{BASE}/commerciale/commesse")
    try: P.wait_for_selector("text=GDO e private label: gare, contratti, consegne", timeout=120000)
    except Exception: shot(P, "debug-commesse"); print("PAGE", P.url, errors); raise
    if tid:
        P.get_by_label("Prezzo offerta").first.fill("20")
        P.get_by_role("button", name="Verifica ammissibilità").first.click()
        P.wait_for_selector("[data-testid=bid-risk]", timeout=20000)
        check("E1: blocco rischio con avviso sottocosto", P.locator("text=/Offerta sottocosto/").count() > 0)
        check("E1: casella di conferma esplicita", P.get_by_label(re.compile("Confermo l’offerta sottocosto")).count() > 0)
        shot(P, "desktop-gdo-rischio")
    else:
        note("nessuna gara aperta dai prospect del Key Account in questo seme: l'anteprima del rischio E1 è verificata nei test d'integrazione (m12-b09)")
        shot(P, "desktop-gdo-senza-gare")
    # ---------------------------------------------------------------- 4. trasferimenti T1
    P.goto(f"{BASE}/magazzino/contenitori"); P.wait_for_selector("text=/Trasferimento di sfuso e semilavorati/", timeout=30000)
    check("T1: scheda presente; con una sola sede il requisito è esplicito", P.locator("text=Serve una seconda sede").count() > 0)
    shot(P, "desktop-contenitori-t1")
    # ---------------------------------------------------------------- 5. mobile
    m = b.new_context(viewport={"width": 390, "height": 844}, storage_state=ctx.storage_state()); M = m.new_page()
    M.goto(f"{BASE}/commerciale/crm"); M.wait_for_selector("text=Agenti in servizio (N11-A)", timeout=30000)
    check("mobile 390: CRM e agenti senza scorrimento orizzontale", overflow(M) <= 1, str(overflow(M))); shot(M, "mobile-crm")
    M.goto(f"{BASE}/commerciale/campagne"); M.get_by_role("button", name="Fiere e stand").click(); M.wait_for_selector("text=Calendario delle fiere (sperimentale F1)", timeout=20000)
    check("mobile 390: dialogo fiere senza scorrimento orizzontale", overflow(M) <= 1, str(overflow(M))); shot(M, "mobile-fiere")
    M.goto(f"{BASE}/magazzino/contenitori"); M.wait_for_selector("text=/Trasferimento di sfuso/", timeout=30000)
    check("mobile 390: contenitori senza scorrimento orizzontale", overflow(M) <= 1, str(overflow(M))); shot(M, "mobile-contenitori")
    check("nessun errore JavaScript nelle pagine", not errors, "; ".join(errors)[:300])
    b.close()
ok = sum(1 for _, x in results if x); print(f"\nRISULTATO {ok}/{len(results)}")
sys.exit(0 if ok == len(results) else 1)
