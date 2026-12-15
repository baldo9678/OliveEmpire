"""
M12-B10 — percorsi browser non ancora esercitati in B09 (sandbox b10_v1). Fixture DICHIARATE, solo per prerequisiti accessibili
al giocatore ma lunghi da ottenere nel browser (scripts/m12/e2e-fixture-b10.ts): livello giocatore (più sedi), olio sfuso in
serbatoio (uscita del frantoio), confezioni PK07 (acquisto P2P o confezionamento). Nessuna fixture su reputazione, gare,
agenti, commissioni, trasferimenti o resi: questi passano dal motore e dall'interfaccia.
A. Commerciale: assunzione Locale e Key Account GDO dall'interfaccia; ordini HoReCa accettati; reputazione maturata a fine
   annata; rinnovo del Key Account (periodo 2); gara da Key Account; anteprima E1 nel browser con avviso e conferma; invio
   dell'offerta confermata se ammessa; commissioni dell'agente in tabella; recesso e cessazione dall'interfaccia;
   Direttore grandi clienti dall'interfaccia (se la liquidità lo consente).
B. Logistica T1 con seconda sede: IBC di olio e fusti di semilavorati trasferiti dall'interfaccia, travaso, reso dei vuoti.
Uso: python3 scripts/alpha/e2e-b10.py BASE OUT DATABASE_URL
"""
import sys, time, pathlib, uuid, re, subprocess, os, json
from playwright.sync_api import sync_playwright
BASE, OUT, DB = sys.argv[1], pathlib.Path(sys.argv[2]), sys.argv[3]; OUT.mkdir(parents=True, exist_ok=True)
results = []; notes = []
def check(n, ok, d=""): results.append((n, bool(ok))); print(("PASS " if ok else "FAIL ") + n + (f" — {d}" if d and not ok else ""), flush=True)
def note(t): notes.append(t); print("NOTE " + t, flush=True)
def sql(q): return subprocess.run(["psql", DB, "-Atc", q], capture_output=True, text=True, check=True).stdout.strip()
def fixture(*a):
    r = subprocess.run(["npx", "tsx", "scripts/m12/e2e-fixture-b10.ts", *[str(x) for x in a]], capture_output=True, text=True, env={**os.environ, "DATABASE_URL": DB})
    if r.returncode != 0: raise RuntimeError(r.stderr[-800:])
def shot(p, n): p.wait_for_timeout(600); p.screenshot(path=str(OUT / f"b10-{n}.png"), full_page=True)
def overflow(p): return p.evaluate("document.documentElement.scrollWidth - document.documentElement.clientWidth")
def api(p, m, path, body=None, key=True):
    r = p.request.fetch(f"{BASE}/api/v1{path}", method=m, data=body, headers={**({"idempotency-key": str(uuid.uuid4())} if key else {}), "content-type": "application/json"})
    return r.status, (r.json() if r.body() else None)
def state(p): return api(p, "GET", "/sandbox")[1]
def wait_idle(p, t=1800):
    for _ in range(t):
        s = state(p)
        if s and not s["busy"]: return s
        time.sleep(1)
    raise RuntimeError("avanzamento non concluso")
def advance(p, step): api(p, "POST", "/sandbox/advance", {"step": step}, key=False); time.sleep(1); return wait_idle(p)
def now_iso(p): return state(p)["now"]
errors = []
E1 = {"preview": False, "warn": False, "capacity": False, "locked": False, "submitted": None, "reasons": [], "seen": set(), "agentTender": False}

def try_e1(P, cid, email):
    """Per ogni gara aperta nel distretto (vista una sola volta): anteprima E1 nel browser, conferma, invio se ammessa."""
    for tid in [x for x in sql("SELECT id FROM com_gdo_tenders WHERE status = 'open' AND district_id = 'IT-NOCELLARA-01' AND category = 'oil' ORDER BY opens_at").split("\n") if x]:
        if tid in E1["seen"] or E1["submitted"]: continue
        E1["seen"].add(tid)
        origin = sql(f"SELECT origin FROM com_gdo_tenders WHERE id = '{tid}'"); E1["agentTender"] |= origin == "agent"
        relogin(P, email)
        P.goto(f"{BASE}/commerciale/commesse"); P.wait_for_selector("text=GDO e private label: gare, contratti, consegne", timeout=120000)
        n = P.get_by_label("Prezzo offerta").count()
        if n == 0: E1["reasons"].append(f"{origin}: gara non mostrata"); continue
        ref = P.get_by_label("Referenza offerta")
        if ref.count() == 0: E1["reasons"].append(f"{origin}: nessuna referenza in magazzino ammessa al canale"); continue
        ref.first.select_option(index=1)
        P.get_by_label("Prezzo offerta").first.fill("30"); P.get_by_role("button", name="Verifica ammissibilità").first.click()
        try: P.wait_for_selector("[data-testid=bid-risk]", timeout=30000)
        except Exception: E1["reasons"].append(f"{origin}: anteprima non mostrata"); continue
        E1["preview"] = True
        E1["warn"] |= P.locator("text=/Offerta sottocosto/").count() > 0 and P.locator("text=Scenario: una consegna fallita").count() > 0
        E1["capacity"] |= P.locator("[data-testid=bid-capacity]").count() > 0
        box = P.get_by_label(re.compile("Confermo l’offerta sottocosto"))
        # senza conferma: o il motivo «Conferma esplicita richiesta…» (offerta ammessa) o nessun invio possibile; la casella c'è sempre
        E1["locked"] |= box.count() > 0 and (P.locator("text=/Conferma esplicita richiesta per offerta speciale o sottocosto/").count() > 0 or P.get_by_role("button", name="Presenta offerta").count() == 0)
        if box.count(): box.first.check(); P.wait_for_timeout(500)
        shot(P, f"desktop-e1-{origin}")
        if P.get_by_role("button", name="Presenta offerta").count():
            P.get_by_role("button", name="Presenta offerta").first.click()
            try: P.wait_for_selector("text=/Offerta presentata/", timeout=20000)
            except Exception: pass
            rc = sql(f"SELECT risk_confirmed::text || '|' || (risk->>'flag') FROM com_gdo_bids WHERE company_id = '{cid}' ORDER BY at DESC LIMIT 1")
            E1["submitted"] = rc; shot(P, "desktop-e1-inviata")
        else:
            st_, pv_ = api(P, "POST", f"/commercial/gdo/tenders/{tid}/bids/preview", {"referenceKey": "Nocellara|IM|olio GDO|IM|PK07", "unitPriceEur": 30})
            E1["reasons"].append(f"{origin}: " + "; ".join((pv_ or {}).get("preview", {}).get("reasons", []))[:200])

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
    P.goto(f"{BASE}/dashboard"); P.wait_for_timeout(1500)
    if P.locator("text=Accedi").count():
        P.get_by_label("Email").fill(email); P.get_by_label("Password").fill("password-sicura-123")
        P.get_by_role("button", name="Accedi").last.click(); P.wait_for_function("() => location.pathname.endsWith('/dashboard')", timeout=20000)

def hire_ui(P, typ, category=None):
    P.goto(f"{BASE}/commerciale/crm"); P.wait_for_selector("text=Agenti in servizio (N11-A)", timeout=60000)
    P.get_by_label("Tipo di agente").select_option(typ)
    if category: P.get_by_label("Categoria delle gare").select_option(category)
    P.get_by_role("button", name="Anteprima incarico").click(); P.wait_for_selector("text=Fisso addebitato ora", timeout=20000)
    if P.get_by_role("button", name="Assumi agente").count():
        P.get_by_role("button", name="Assumi agente").click(); P.wait_for_selector("text=/Agente in servizio: fisso addebitato|insufficiente/", timeout=20000)

def accept_all(P, cid):
    n = 0
    for oid in [x for x in sql(f"SELECT id FROM com_b2b_orders WHERE company_id = '{cid}' AND status = 'offered'").split("\n") if x]:
        st, _ = api(P, "POST", f"/commercial/b2b/offers/{oid}/accept", {})
        n += st == 201
    return n

with sync_playwright() as pw:
    b = pw.chromium.launch()
    # ============================================================ B. logistica T1 (prima: percorso breve)
    ctxB, B, cidB, emailB = onboard(b, "Logistica B10", "logb10")
    fixture("level", emailB, 20)
    s1 = api(B, "POST", "/industry/sites/rent", {"districtId": "IT-NOCELLARA-01", "level": 2}); s2 = api(B, "POST", "/industry/sites/rent", {"districtId": "IT-NOCELLARA-01", "level": 1})
    check("due sedi proprie nel distretto (sede HQ di livello 2 in affitto, livello giocatore da fixture dichiarata)", s1[0] == 201 and s2[0] == 201, f"{s1} {s2}")
    S1, S2 = s1[1]["siteId"], s2[1]["siteId"]
    for s in (S1, S2):
        for k, body in (("tanks", {"kind": "inox", "level": 1}), ("tanks", {"kind": "silo_block", "level": 1}), ("machines", {"family": "CF", "level": 1})):
            st, r = api(B, "POST", f"/industry/sites/{s}/{k}", body); assert st == 201, (k, st, r)
    for sku, n in (("PK08", 1), ("PK04", 4)):
        st, r = api(B, "POST", f"/warehouse/sites/{S1}/packaging", {"sku": sku, "units": n, "supplierTier": "regionale", "useSupplierCredit": False}); assert st == 201, (sku, st, r)
    for _ in range(3): advance(B, "hour")
    fixture("oil", emailB, S1, 1000, now_iso(B))
    st, semi = api(B, "POST", "/alpha/npc-market/buy-semi", {"siteId": S1, "method": "GR", "drums": 4})
    check("semilavorati acquistati dagli NPC (servizio reale, 4 fusti)", st in (200, 201), str(semi)[:200])
    oil_lot = sql(f"SELECT l.id FROM inventory_lots l JOIN storage_locations st ON st.id = l.location_id JOIN ind_assets a ON a.id = st.asset_ref WHERE a.site_id = '{S1}' AND st.type = 'inox_tank' AND l.status = 'available' AND l.product_code = 'OIL' LIMIT 1")
    st, f1 = api(B, "POST", f"/warehouse/sites/{S1}/fill", {"sourceLotId": oil_lot, "formatId": "PK08"}); check("IBC riempito (travaso reale)", st == 201, str(f1)[:200])
    semi_lot = (semi or {}).get("lotId") or sql(f"SELECT l.id FROM inventory_lots l JOIN storage_locations st ON st.id = l.location_id JOIN ind_assets a ON a.id = st.asset_ref WHERE a.site_id = '{S1}' AND st.type = 'mensa_silo' AND l.status = 'available' AND l.quantity > 0 LIMIT 1")
    drums = 0
    for _ in range(4):
        st, f = api(B, "POST", f"/warehouse/sites/{S1}/fill", {"sourceLotId": semi_lot, "formatId": "PK04"})
        if st != 201: note(f"riempimento fusto bloccato: {str(f)[:160]}"); break
        drums += 1
    check("fusti riempiti con semilavorato (almeno uno)", drums > 0, str(drums))
    # trasferimento IBC dall'interfaccia
    B.goto(f"{BASE}/magazzino/contenitori"); B.wait_for_selector("text=/Trasferimento di sfuso e semilavorati/", timeout=60000)
    def t1(kind_label, fmt_word, tank_word):
        B.goto(f"{BASE}/magazzino/contenitori"); B.wait_for_selector("text=/Trasferimento di sfuso e semilavorati/", timeout=60000)
        B.get_by_label("Sede di origine").select_option(S1); B.get_by_label("Sede di destinazione").select_option(S2)
        sel = B.get_by_label("Serbatoio o silo di destinazione")
        opts = sel.locator("option").all_inner_texts(); idx = next((i for i, o in enumerate(opts) if o.startswith(tank_word)), None)
        if idx is None: return False, f"nessun {tank_word} a destinazione: {opts}"
        sel.select_option(index=idx)
        boxes = B.locator("fieldset label", has_text=fmt_word)
        for i in range(boxes.count()): boxes.nth(i).locator("input").check()
        B.get_by_role("button", name="Preventivo trasferimento").click(); B.wait_for_timeout(1500)
        if not B.get_by_role("button", name="Avvia trasferimento").count(): return False, B.locator("text=/Avvia trasferimento/").first.inner_text()[:300] if B.locator("text=/Avvia trasferimento/").count() else "nessun preventivo"
        shot(B, f"desktop-t1-preventivo-{kind_label}")
        B.get_by_role("button", name="Avvia trasferimento").click(); B.wait_for_selector("text=/Partito: merce non disponibile fino all’arrivo/", timeout=20000)
        return True, ""
    ok, why = t1("ibc", "IBC", "Serbatoio inox"); check("T1 nel browser: IBC di olio avviato verso la seconda sede", ok, why)
    ok2, why2 = t1("fusti", "Fusto", "Silo mensa") if drums else (False, "nessun fusto pieno"); check("T1 nel browser: fusti di semilavorato avviati verso la seconda sede", ok2, why2)
    tr = sql(f"SELECT count(*) FROM ind_container_transfers WHERE company_id = '{cidB}' AND status = 'in_transit'")
    check("trasferimenti in viaggio (merce non disponibile fino all’arrivo)", int(tr or 0) == (int(ok) + int(ok2)), tr)
    for _ in range(3): advance(B, "hour")
    arrived = sql(f"SELECT string_agg(status, ',' ORDER BY status) FROM ind_container_transfers WHERE company_id = '{cidB}'")
    tgt = sql(f"SELECT coalesce(sum(l.quantity),0) FROM inventory_lots l JOIN storage_locations st ON st.id = l.location_id JOIN ind_assets a ON a.id = st.asset_ref WHERE a.site_id = '{S2}' AND l.status = 'available' AND l.product_code IN ('OIL','TABLE_OLIVES')")
    check("arrivo e travaso nella seconda sede", arrived and "in_transit" not in arrived and float(tgt or 0) > 0, f"{arrived} {tgt}")
    st_c = sql(f"SELECT string_agg(DISTINCT status, ',') FROM pkg_containers WHERE company_id = '{cidB}' AND site_id = '{S1}'")
    check("reso dei contenitori: vuoti sporchi rientrati alla sede d’origine", arrived and set(arrived.split(",")) <= {"returned"} and "dirty" in (st_c or ""), f"{arrived} / {st_c}")
    B.goto(f"{BASE}/magazzino/contenitori"); B.wait_for_selector("text=/vuoti rientrati/", timeout=60000)
    check("tabella dei trasferimenti: «vuoti rientrati» visibile", B.locator("text=vuoti rientrati").count() >= 1); shot(B, "desktop-t1-rientrati")
    # B assume anch'esso un Key Account GDO (più estrazioni reali nel distretto: ogni coppia azienda–cliente ha una sola estrazione)
    hire_ui(B, "Key Account GDO", "oil")
    # ============================================================ A. commerciale, agenti, E1
    ctx, P, cid, email = onboard(b, "Commerciale B10", "comb10")
    st, r = api(P, "POST", "/industry/sites/rent", {"districtId": "IT-NOCELLARA-01", "level": 1}); site = r["siteId"]
    fixture("packaged", email, site, 4000, now_iso(P))
    api(P, "POST", "/commercial/catalog/items", {"referenceKey": "Nocellara|IM|olio GDO|IM|PK07", "status": "active", "unitPriceEur": "60.0000", "channels": ["HoReCa", "GDO", "private_label"]})
    cash0 = float(sql(f"SELECT balance FROM accounts WHERE company_id = '{cid}' AND code = '1000'"))
    note(f"liquidità iniziale dell’azienda commerciale: {cash0:.2f} €")
    hire_ui(P, "Locale"); hire_ui(P, "Key Account GDO", "oil")
    ag = sql(f"SELECT string_agg(agent_type, ',' ORDER BY agent_type) FROM com_agents WHERE company_id = '{cid}'")
    check("Locale e Key Account GDO assunti dall’interfaccia", ag == "Key Account GDO,Locale", ag)
    shot(P, "desktop-crm-agenti")
    lp = api(P, "POST", "/commercial/campaigns/leads/preview", {"district": "IT-NOCELLARA-01", "budgetEur": 20000})[1]
    api(P, "POST", "/commercial/campaigns/leads", {"district": "IT-NOCELLARA-01", "budgetEur": 20000, "expectedSpendEur": f"{lp['plan']['spendEur']:.2f}"})
    s0 = state(P)["season"]; accepted = 0
    for _ in range(14):  # fino alla fine dell'annata: ordini HoReCa accettati dal giocatore, consegne reali
        advance(P, "day"); accepted += accept_all(P, cid); try_e1(P, cid, email)
        if state(P)["season"] > s0: break
    for _ in range(2): advance(P, "day"); accepted += accept_all(P, cid); try_e1(P, cid, email)
    rep = sql(f"SELECT coalesce(string_agg(season_no || ':' || round(reputation,1), ' ' ORDER BY season_no), '') FROM com_reputation_seasons WHERE company_id = '{cid}'")
    note(f"ordini HoReCa accettati: {accepted}; reputazione per annata: {rep or 'nessuna'}")
    relogin(P, email)
    per = sql(f"SELECT period_no FROM com_agents WHERE company_id = '{cid}' AND agent_type = 'Key Account GDO'")
    check("rinnovo annuale automatico del Key Account (periodo 2, secondo fisso)", per == "2" and sql(f"SELECT count(*) FROM com_agent_periods p JOIN com_agents a ON a.id = p.agent_id WHERE a.company_id = '{cid}' AND a.agent_type = 'Key Account GDO'") == "2", per)
    # gara generata dal Key Account; per l'anteprima E1 serve una gara aperta nel distretto (di qualsiasi origine reale):
    # se nel periodo non ce n'è, campagna lead GDO reale dall'API (stesso servizio del pannello Campagne)
    tid = ""
    for k in range(10):
        tid = sql(f"SELECT t.id FROM com_gdo_tenders t WHERE t.status = 'open' AND t.district_id = 'IT-NOCELLARA-01' AND t.category = 'oil' AND t.origin IN ('agent','campaign') ORDER BY t.opens_at DESC LIMIT 1")
        if tid: break
        if k == 2:
            for who, pg in (("A", P), ("B", B)):
                for ct in ("GDO", "Private label"):
                    g = api(pg, "POST", "/commercial/gdo/leads", {"district": "IT-NOCELLARA-01", "customerType": ct, "category": "oil", "budgetEur": 2000})
                    note(f"campagna lead {ct} reale ({who}): {g[0]} gare aperte {len((g[1] or {}).get('tenders', []) or [])}")
        advance(P, "day"); accept_all(P, cid); try_e1(P, cid, email)
    note(f"gara aperta per l’anteprima: {tid or 'nessuna'} (origine {sql(f"SELECT origin FROM com_gdo_tenders WHERE id = '{tid}'") if tid else '—'})")
    all_t = sql(f"SELECT count(*) FROM com_gdo_tenders WHERE origin = 'agent' AND opened_by IN ('{cid}', '{cidB}')")
    check("gara GDO generata da un prospect del Key Account (origine agent)", int(all_t or 0) > 0, all_t)
    try_e1(P, cid, email)
    note(f"gare viste per E1: {len(E1['seen'])}; motivi di non invio: {E1['reasons']}")
    check("E1 nel browser: anteprima con blocco rischio su una gara reale", E1["preview"], "nessuna gara aperta osservata")
    check("E1 nel browser: avviso «Offerta sottocosto» e scenari", E1["warn"])
    check("capacità commerciale nell’anteprima (M12-B10)", E1["capacity"])
    check("E1: casella di conferma esplicita presente e nessun invio senza conferma", E1["locked"])
    check("E1: offerta sottocosto confermata e registrata con il rischio", E1["submitted"] == "true|sottocosto", f"{E1['submitted']} — {E1['reasons'][-1:] }")
    # commissioni dell'agente in tabella
    for _ in range(4): advance(P, "day"); accept_all(P, cid); try_e1(P, cid, email)
    relogin(P, email)
    com = sql(f"SELECT coalesce(sum(r.agent_commission_eur),0) || '|' || count(*) FILTER (WHERE r.status = 'collected') FROM com_receivables r WHERE r.company_id = '{cid}' AND r.agent_id IS NOT NULL")
    P.goto(f"{BASE}/commerciale/crm"); P.wait_for_selector("text=Agenti in servizio (N11-A)", timeout=60000)
    note(f"crediti incassati dei clienti degli agenti e commissioni (eccedenza sul canale): {com}")
    check("commissioni degli agenti: crediti incassati dei clienti acquisiti dagli agenti", int(com.split("|")[1]) > 0, com)
    shot(P, "desktop-crm-commissioni")
    # recesso e cessazione dall'interfaccia (Locale)
    row = P.locator("tr", has=P.locator("text=/^Locale · IT-NOCELLARA-01/"))
    row.get_by_role("button", name="Recedi").click(); P.wait_for_selector("text=/Recesso registrato/", timeout=20000)
    check("recesso dall’interfaccia: stato «in recesso (fine periodo)»", sql(f"SELECT status FROM com_agents WHERE company_id = '{cid}' AND agent_type = 'Locale'") == "notice")
    ends = sql(f"SELECT extract(epoch from period_ends_at - '{now_iso(P)}'::timestamptz)/3600 FROM com_agents WHERE company_id = '{cid}' AND agent_type = 'Locale'")
    for _ in range(int(float(ends or 168) // 24) + 2): advance(P, "day"); try_e1(P, cid, email)
    check("cessazione a fine periodo, senza nuovo fisso", sql(f"SELECT status FROM com_agents WHERE company_id = '{cid}' AND agent_type = 'Locale'") == "ended")
    relogin(P, email)
    P.goto(f"{BASE}/commerciale/crm"); P.wait_for_selector("text=Agenti in servizio (N11-A)", timeout=60000)
    try: P.wait_for_selector("text=/concluso · Recesso/", timeout=60000); vis = True
    except Exception: vis = False
    check("tabella agenti: «concluso» visibile", vis); shot(P, "desktop-crm-cessazione")
    # Direttore grandi clienti
    hire_ui(P, "Direttore grandi clienti", "oil")
    d = sql(f"SELECT count(*) FROM com_agents WHERE company_id = '{cid}' AND agent_type = 'Direttore grandi clienti'")
    if d == "1": check("Direttore grandi clienti assunto dall’interfaccia (fisso 50.000 €)", True)
    else:
        cash = float(sql(f"SELECT balance FROM accounts WHERE company_id = '{cid}' AND code = '1000'"))
        check("Direttore grandi clienti assunto dall’interfaccia (fisso 50.000 €)", False, f"liquidità {cash:.2f} € < 50.000 €: blocco reale")
    # mobile
    m = b.new_context(viewport={"width": 390, "height": 844}, storage_state=ctx.storage_state()); M = m.new_page()
    for path, marker, n in (("/commerciale/commesse", "Distributori e grossisti", "commesse"), ("/commerciale/crm", "Agenti in servizio (N11-A)", "crm")):
        M.goto(f"{BASE}{path}"); M.wait_for_selector(f"text={marker}", timeout=240000)
        check(f"mobile 390: {n} senza scorrimento orizzontale", overflow(M) <= 1, str(overflow(M))); shot(M, f"mobile-{n}")
    mb = b.new_context(viewport={"width": 390, "height": 844}, storage_state=ctxB.storage_state()); MB = mb.new_page()
    MB.goto(f"{BASE}/magazzino/contenitori"); MB.wait_for_selector("text=/Trasferimento di sfuso/", timeout=60000)
    check("mobile 390: contenitori con due sedi senza scorrimento orizzontale", overflow(MB) <= 1, str(overflow(MB))); shot(MB, "mobile-contenitori")
    check("nessun errore JavaScript nelle pagine", not errors, "; ".join(errors)[:300])
    b.close()
ok = sum(1 for _, x in results if x); print(f"\nRISULTATO {ok}/{len(results)}")
(OUT / "e2e-b10-note.json").write_text(json.dumps({"notes": notes, "results": results}, ensure_ascii=False, indent=1))
sys.exit(0 if ok == len(results) else 1)
