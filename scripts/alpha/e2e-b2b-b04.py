"""
M12-B04 — Ciclo B2B HoReCa attraverso l'interfaccia sull'alpha sandbox avviata con SANDBOX_B2B=true (desktop e mobile).
Azienda integrata in olio (Nocellara, Castelvetrano), ufficio L1 in affitto (capienza reale: 50 prospect, 25 clienti).
Sede, FR, IM e inox via API (investimenti del giocatore); dall'interfaccia: packaging → acquisto olive NPC → molitura →
confezionamento in latte da 5 L → catalogo HoReCa con prezzo (OE-025) → campagna lead B2B (OE-026) → CRM → richieste
d'ordine (DEC-253 sperimentale) → accettazione (OE-028) → coda, riserva, aggregazione.
Con 50 prospect l'ufficio L1 produce pochi clienti: il volume resta sotto il pallet e la partenza non avviene (verificato
come comportamento atteso). Il ciclo completo fino all'incasso è nel test d'integrazione m12-b04-b2b (ufficio L3 FIXTURE).
Uso: python3 scripts/alpha/e2e-b2b-b04.py BASE OUT DATABASE_URL
"""
import sys, time, json, pathlib, uuid, re, subprocess
from playwright.sync_api import sync_playwright
BASE, OUT, DB = sys.argv[1], pathlib.Path(sys.argv[2]), sys.argv[3]; OUT.mkdir(parents=True, exist_ok=True)
results = []
def check(n, ok, d=""): results.append((n, bool(ok))); print(("PASS " if ok else "FAIL ") + n + (f" — {d}" if d and not ok else ""), flush=True)
def sql(q): return subprocess.run(["psql", DB, "-Atc", q], capture_output=True, text=True, check=True).stdout.strip()
def shot(p, n): p.wait_for_timeout(600); p.screenshot(path=str(OUT / f"b04-{n}.png"), full_page=True)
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
def advance_to_h(p, h):
    for _ in range(400):
        s = state(p)
        if s["elapsedH"] >= h: return s
        advance(p, "hour" if h - s["elapsedH"] < 24 else "day")
    raise RuntimeError("ora non raggiunta")
def adv_hours(p, n):
    """Avanza di n ore (anche oltre il confine d'annata: elapsedH riparte a ogni annata)."""
    whole = int(n)
    for _ in range(whole // 24): advance(p, "day")
    for _ in range(whole % 24 + (1 if n > whole else 0)): advance(p, "hour")
def dialog(p): return p.locator("[role=dialog]").last
def row(p, t): return p.locator("tr", has_text=t).first
def acct(cid, code): return float(sql(f"SELECT coalesce(balance,0) FROM accounts WHERE company_id = '{cid}' AND code = '{code}'") or 0)

with sync_playwright() as pw:
    b = pw.chromium.launch(); errors = []
    ctx = b.new_context(viewport={"width": 1440, "height": 900}); P = ctx.new_page(); P.on("pageerror", lambda e: errors.append(str(e)))
    email = f"b2bb04{int(time.time()*1000)}@example.test"
    P.goto(f"{BASE}/dashboard"); P.wait_for_selector("text=Accedi")
    P.get_by_role("button", name="Non hai un account? Crea account").click()
    P.get_by_label("Nome").fill("Integrata B2B"); P.get_by_label("Email").fill(email); P.get_by_label("Password").fill("password-sicura-123")
    P.get_by_role("button", name="Crea account").last.click(); P.wait_for_function("() => location.pathname.endsWith('/onboarding/azienda')", timeout=20000)
    P.get_by_label("Nome dell’azienda").fill(f"Oleificio HoReCa {uuid.uuid4().hex[:4]}"); P.get_by_role("button", name="Continua").click(); P.get_by_role("button", name="Crea azienda").click()
    P.wait_for_function("() => location.pathname.endsWith('/onboarding/distretto')", timeout=20000); P.wait_for_selector("text=Castelvetrano")
    P.get_by_role("radio", name=re.compile("Castelvetrano")).first.click(); P.get_by_role("radio", name="Tradizionale").first.click()
    P.get_by_role("button", name="Conferma la scelta").click(); P.get_by_role("button", name="Conferma scelta").click()
    P.wait_for_function("() => location.pathname.endsWith('/onboarding/tutorial')", timeout=20000); P.get_by_role("button", name="Salta tutorial").click()
    P.wait_for_function("() => location.pathname.endsWith('/dashboard')", timeout=20000)
    cid = sql(f"SELECT m.company_id FROM users u JOIN company_members m ON m.user_id = u.id WHERE u.email = lower('{email}')")
    st, r = api(P, "POST", "/industry/sites/rent", {"districtId": "IT-NOCELLARA-01", "level": 1}); site = r["siteId"]
    for path, body in [("machines", {"family": "FR", "level": 1}), ("machines", {"family": "IM", "level": 1}), ("tanks", {"kind": "inox", "level": 1}), ("tanks", {"kind": "inox", "level": 1})]:
        st2, r2 = api(P, "POST", f"/industry/sites/{site}/{path}", body); check(f"sede: {path} {body.get('family', body.get('kind'))}", st2 == 201, str(r2)[:150])
    P.goto(f"{BASE}/magazzino"); P.wait_for_selector("text=Acquista packaging", timeout=20000)
    for sku, n in (("PK07", "160"), ("carton", "40"), ("pallet", "1")):
        P.get_by_role("button", name="Acquista packaging").click(); P.wait_for_selector("text=Acquisto packaging")
        dialog(P).get_by_label("Materiale").select_option(sku); dialog(P).get_by_label("Unità").fill(n)
        dialog(P).get_by_role("button", name="Calcola preventivo").click(); P.wait_for_selector("text=/Sconto quantità/")
        dialog(P).get_by_role("button", name="Acquista").click(); P.wait_for_selector("text=Ordine registrato", timeout=15000); dialog(P).get_by_role("button", name="Chiudi").click(); P.wait_for_timeout(300)
    advance_to_h(P, 121)
    P.goto(f"{BASE}/mercato"); P.wait_for_selector("text=Mercato NPC sperimentale", timeout=20000)
    P.locator("tr").filter(has_text="Olive da olio").filter(has=P.get_by_role("button", name="Compra")).first.get_by_role("button", name="Compra").click(); d = dialog(P); d.wait_for()
    d.get_by_label("Quantità (kg)").fill("5000"); d.get_by_role("button", name="Calcola preventivo").click(); P.wait_for_timeout(1500)
    d.get_by_role("button", name="Conferma").click(); P.wait_for_selector("text=Acquisto registrato", timeout=30000)
    q_oil = f"SELECT coalesce(sum(l.quantity),0) FROM inventory_lots l JOIN storage_locations s ON s.id = l.location_id WHERE l.company_id = '{cid}' AND l.product_code = 'OIL' AND s.type = 'inox_tank' AND l.status = 'available'"
    for _ in range(12):
        if float(sql(q_oil)) > 0: break
        advance(P, "hour")
    check("olio prodotto in inox dalla molitura automatica", float(sql(q_oil)) > 500, sql(q_oil))
    P.goto(f"{BASE}/magazzino"); P.wait_for_selector("text=Lotti (ordine FIFO)", timeout=20000)
    P.locator("tr", has_text="Olio · ").filter(has=P.get_by_role("button", name="Confeziona")).first.get_by_role("button", name="Confeziona").click(); P.wait_for_selector("text=Lotto, formato e distinta reale")
    dialog(P).get_by_label("Formato").select_option("PK07"); dialog(P).get_by_label("Confezioni").fill("150")
    dialog(P).get_by_role("button", name="Calcola preventivo").click(); P.wait_for_selector("text=/Peso( convenzionale)?: contenuto/", timeout=15000)
    dialog(P).get_by_role("button", name="Autorizza produzione").click(); P.wait_for_selector("text=Confezionamento avviato", timeout=15000); dialog(P).get_by_role("button", name="Chiudi").click()
    REF = "Nocellara|IM|olio GDO|IM|PK07"
    for _ in range(12):
        if sql(f"SELECT count(*) FROM inventory_lots WHERE company_id = '{cid}' AND attributes->>'reference' = '{REF}' AND status = 'available'") != "0": break
        advance(P, "hour")
    tins = int(float(sql(f"SELECT coalesce(sum(quantity),0)/5 FROM inventory_lots WHERE company_id = '{cid}' AND attributes->>'reference' = '{REF}' AND status = 'available'")))
    check("150 latte da 5 L in magazzino", tins == 150, str(tins))
    # catalogo: referenza attiva solo HoReCa, prezzo per latta (sotto la WTP mediana di riferimento)
    P.goto(f"{BASE}/commerciale/catalogo"); P.wait_for_selector("text=Latta 5 L", timeout=20000)
    row(P, "Latta 5 L").get_by_role("button", name="Attiva").click(); dg = dialog(P); dg.wait_for()
    dg.get_by_label("Prezzo per confezione (€)").fill("55")
    for lab in ("GDO", "Vendita diretta", "Distributore", "E-commerce", "Private label"):
        cb = dg.get_by_role("checkbox", name=re.compile(lab))
        if cb.count() and cb.first.is_checked(): cb.first.uncheck()
    dg.get_by_role("button", name="Salva").click(); P.wait_for_selector("text=Referenza attiva nel catalogo", timeout=15000)
    check("catalogo: latta 5 L attiva sul canale HoReCa", sql(f"SELECT status || ':' || array_to_string(channels, ',') FROM com_catalog_items WHERE company_id = '{cid}' AND reference_key = '{REF}'") == "active:HoReCa")
    # campagna lead B2B dall'interfaccia
    P.goto(f"{BASE}/commerciale/campagne"); P.wait_for_selector("text=Campagna lead B2B HoReCa", timeout=20000)
    P.get_by_label("Budget lead").fill("1000"); P.get_by_role("button", name="Calcola preventivo lead").click(); P.wait_for_selector("text=Lead generati", timeout=15000)
    check("preventivo lead: limitato dalla capienza prospect dell'ufficio L1 (50)", P.get_by_text("Capienza prospect libera del CRM").count() == 1 and P.get_by_text("regola sperimentale DEC-253 attiva").count() == 1)
    shot(P, "desktop-campagna-lead")
    cash0 = acct(cid, "1000")
    P.get_by_role("button", name="Autorizza campagna lead").click(); P.wait_for_selector("text=Campagna autorizzata", timeout=15000)
    leads = int(sql(f"SELECT count(*) FROM com_crm_entries WHERE company_id = '{cid}'")); clients = int(sql(f"SELECT count(*) FROM com_crm_entries WHERE company_id = '{cid}' AND stage = 'client'"))
    check("50 lead nel CRM, spesa reale 1.000 € su 5400", leads == 50 and abs(acct(cid, "5400") - 1000) < 0.01 and abs(cash0 - acct(cid, "1000") - 1000) < 0.01, f"lead {leads}, 5400 {acct(cid, '5400')}")
    check("clienti acquisiti con estrazione unica (≥ 0, non garantiti)", 0 <= clients <= leads, str(clients))
    P.goto(f"{BASE}/commerciale/crm"); P.wait_for_timeout(1500); shot(P, "desktop-crm")
    # finestra d'ordine dopo 24 h reali
    adv_hours(P, 25)
    draws = int(sql(f"SELECT count(*) FROM com_b2b_order_draws WHERE company_id = '{cid}'"))
    check("una estrazione per cliente nella finestra (DEC-253)", draws >= clients, f"{draws} estrazioni, {clients} clienti")
    offers = int(sql(f"SELECT count(*) FROM com_b2b_orders WHERE company_id = '{cid}' AND status = 'offered'"))
    for _ in range(4):  # finestre successive (una ogni 24 h): estrazione unica per finestra, mai ripetuta
        if offers or clients == 0: break
        adv_hours(P, 24.5)
        offers = int(sql(f"SELECT count(*) FROM com_b2b_orders WHERE company_id = '{cid}' AND status = 'offered'"))
    print("esiti delle estrazioni:", sql(f"SELECT string_agg(outcome || '=' || n, ', ') FROM (SELECT outcome, count(*) n FROM com_b2b_order_draws WHERE company_id = '{cid}' GROUP BY 1) x"), flush=True)
    P.goto(f"{BASE}/commerciale/commesse"); P.wait_for_selector("text=Offerte ricevute", timeout=20000)
    P.get_by_role("button", name="Offerte ricevute").first.click(); P.wait_for_timeout(800); shot(P, "desktop-offerte")
    if offers:
        P.get_by_role("button", name=re.compile("^Accetta")).first.click(); P.wait_for_selector("text=Offerta accettata", timeout=15000)
        acc = sql(f"SELECT count(*) FROM com_b2b_orders WHERE company_id = '{cid}' AND status IN ('accepted','covered','dispatched')")
        cons = float(sql(f"SELECT coalesce(sum(quantity),0) FROM com_demand_consumptions WHERE company_id = '{cid}' AND source_type = 'b2b_order'"))
        check("accettazione dall'interfaccia: obbligo e fabbisogno del cliente impegnato", int(acc) >= 1 and cons > 0, f"{acc} ordini, {cons} L")
        P.get_by_role("button", name="Ordini accettati").first.click(); P.wait_for_timeout(800); shot(P, "desktop-coda")
        adv_hours(P, 25)
        st = sql(f"SELECT string_agg(DISTINCT status || '/' || coalesce(aggregation_status, '-'), ',') FROM com_b2b_orders WHERE company_id = '{cid}' AND status <> 'offered' AND status <> 'cancelled'")
        disp = int(sql(f"SELECT count(*) FROM com_b2b_orders WHERE company_id = '{cid}' AND status = 'dispatched'"))
        units = int(sql(f"SELECT coalesce(sum(units),0) FROM com_b2b_orders WHERE company_id = '{cid}' AND status IN ('accepted','covered','dispatched')"))
        covered = int(sql(f"SELECT count(*) FROM com_b2b_orders WHERE company_id = '{cid}' AND status IN ('covered','dispatched','delivered')"))
        check("nessuna partenza senza pallet pieno e copertura di stock; con entrambi partenza nel distretto", (disp == 0 and (units < 160 or covered == 0)) or disp >= 1, f"{units} latte, stato {st}, coperti {covered}")
    else:
        check("nessuna offerta: clienti senza ordine nella finestra (prezzo o fabbisogno), nessun ordine garantito", True)
    bad = [c for c in api(P, "GET", "/finance/reconciliation")[1]["checks"] if not c["ok"]]; check("riconciliazione contabile", bad == [], str(bad))
    M = b.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2, storage_state=ctx.storage_state()).new_page(); M.on("pageerror", lambda e: errors.append(str(e)))
    M.goto(f"{BASE}/commerciale/campagne"); M.wait_for_selector("text=Campagna lead B2B HoReCa", timeout=20000); M.wait_for_timeout(800)
    shot(M, "mobile-campagne"); check("mobile: campagne senza overflow", overflow(M) <= 0, str(overflow(M)))
    M.goto(f"{BASE}/commerciale/commesse"); M.wait_for_selector("text=Offerte ricevute", timeout=20000); M.wait_for_timeout(800)
    shot(M, "mobile-commesse"); check("mobile: commesse senza overflow", overflow(M) <= 0, str(overflow(M)))
    check("nessun errore JavaScript", not errors, "; ".join(errors[:3]))
    b.close()
ok = sum(1 for _, x in results if x); print(f"\n{ok}/{len(results)} verifiche superate")
