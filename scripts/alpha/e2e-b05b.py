"""
M12-B05-B — Criteri di accettazione 4, 6, 7, 8, 9 attraverso l'interfaccia (sandbox b05_v1, desktop e mobile).
Confezionatore SENZA molitura: sede con IM e due inox (investimenti via API). Dall'interfaccia: acquisto NPC di sfuso in
IBC (DEC-256) → packaging → confezionamento → centro vendita senza clienti (nessuna vendita, DEC-258) → campagna privati
→ vendite ai propri clienti → catalogo HoReCa → campagne lead con ufficio L1 (DEC-261 a) → offerte (DEC-253) →
accettazione → pallet misto/aggregazione → partenza e arrivo in prima fascia (P0-09) → incasso.
Centro vendita, trasferimento e prezzo via API (decisioni del giocatore già collaudate dall'interfaccia in M12-B03).
Uso: python3 scripts/alpha/e2e-b05b.py BASE OUT DATABASE_URL
"""
import sys, time, json, pathlib, uuid, re, subprocess
from playwright.sync_api import sync_playwright
BASE, OUT, DB = sys.argv[1], pathlib.Path(sys.argv[2]), sys.argv[3]; OUT.mkdir(parents=True, exist_ok=True)
results = []
def check(n, ok, d=""): results.append((n, bool(ok))); print(("PASS " if ok else "FAIL ") + n + (f" — {d}" if d and not ok else ""), flush=True)
def sql(q): return subprocess.run(["psql", DB, "-Atc", q], capture_output=True, text=True, check=True).stdout.strip()
def shot(p, n): p.wait_for_timeout(600); p.screenshot(path=str(OUT / f"b05b-{n}.png"), full_page=True)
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
    email = f"packb05b{int(time.time()*1000)}@example.test"
    P.goto(f"{BASE}/dashboard"); P.wait_for_selector("text=Accedi")
    P.get_by_role("button", name="Non hai un account? Crea account").click()
    P.get_by_label("Nome").fill("Confezionatore B05B"); P.get_by_label("Email").fill(email); P.get_by_label("Password").fill("password-sicura-123")
    P.get_by_role("button", name="Crea account").last.click(); P.wait_for_function("() => location.pathname.endsWith('/onboarding/azienda')", timeout=20000)
    P.get_by_label("Nome dell’azienda").fill(f"Confezioni Belice {uuid.uuid4().hex[:4]}"); P.get_by_role("button", name="Continua").click(); P.get_by_role("button", name="Crea azienda").click()
    P.wait_for_function("() => location.pathname.endsWith('/onboarding/distretto')", timeout=20000); P.wait_for_selector("text=Castelvetrano")
    P.get_by_role("radio", name=re.compile("Castelvetrano")).first.click(); P.get_by_role("radio", name="Tradizionale").first.click()
    P.get_by_role("button", name="Conferma la scelta").click(); P.get_by_role("button", name="Conferma scelta").click()
    P.wait_for_function("() => location.pathname.endsWith('/onboarding/tutorial')", timeout=20000); P.get_by_role("button", name="Salta tutorial").click()
    P.wait_for_function("() => location.pathname.endsWith('/dashboard')", timeout=20000)
    cid = sql(f"SELECT m.company_id FROM users u JOIN company_members m ON m.user_id = u.id WHERE u.email = lower('{email}')")
    st, r = api(P, "POST", "/industry/sites/rent", {"districtId": "IT-NOCELLARA-01", "level": 1}); site = r["siteId"]
    for path, body in [("machines", {"family": "IM", "level": 1}), ("tanks", {"kind": "inox", "level": 1}), ("tanks", {"kind": "inox", "level": 1})]:
        st2, r2 = api(P, "POST", f"/industry/sites/{site}/{path}", body); check(f"sede: {path} {body.get('family', body.get('kind'))}", st2 == 201, str(r2)[:150])
    check("nessun frantoio in sede (confezionatore puro)", sql(f"SELECT count(*) FROM ind_assets WHERE site_id = '{site}' AND family = 'FR'") == "0")
    # 4. sfuso NPC dall'interfaccia
    P.goto(f"{BASE}/mercato"); P.wait_for_selector("text=Olio sfuso dagli NPC", timeout=20000)
    P.get_by_label("Litri sfuso").fill("2000"); P.get_by_role("button", name="Calcola preventivo sfuso").click(); P.wait_for_selector("text=/Riserva/", timeout=15000)
    shot(P, "desktop-sfuso-preventivo")
    P.get_by_role("button", name="Acquista sfuso").click(); P.wait_for_selector("text=Acquisto registrato", timeout=20000)
    oil = float(sql(f"SELECT coalesce(sum(quantity),0) FROM inventory_lots WHERE company_id = '{cid}' AND product_code = 'OIL' AND attributes->>'origin' = 'npc_purchase'"))
    check("2.000 L di sfuso NPC in inox, origine tracciata", abs(oil - 2000) < 1e-6, str(oil))
    P.goto(f"{BASE}/magazzino"); P.wait_for_selector("text=Acquista packaging", timeout=20000)
    for sku, n in (("PK06", "1800"), ("carton", "300"), ("pallet", "3")):
        P.get_by_role("button", name="Acquista packaging").click(); P.wait_for_selector("text=Acquisto packaging")
        dialog(P).get_by_label("Materiale").select_option(sku); dialog(P).get_by_label("Unità").fill(n)
        dialog(P).get_by_role("button", name="Calcola preventivo").click(); P.wait_for_selector("text=/Sconto quantità/")
        dialog(P).get_by_role("button", name="Acquista").click(); P.wait_for_selector("text=Ordine registrato", timeout=15000); dialog(P).get_by_role("button", name="Chiudi").click(); P.wait_for_timeout(300)
    adv_hours(P, 2)
    P.goto(f"{BASE}/magazzino"); P.wait_for_selector("text=Lotti (ordine FIFO)", timeout=20000)
    P.locator("tr", has_text="Olio · ").filter(has=P.get_by_role("button", name="Confeziona")).first.get_by_role("button", name="Confeziona").click(); P.wait_for_selector("text=Lotto, formato e distinta reale")
    dialog(P).get_by_label("Formato").select_option("PK06"); dialog(P).get_by_label("Confezioni").fill("1800")
    dialog(P).get_by_role("button", name="Calcola preventivo").click(); P.wait_for_selector("text=/Peso( convenzionale)?: contenuto/", timeout=15000)
    dialog(P).get_by_role("button", name="Autorizza produzione").click(); P.wait_for_selector("text=Confezionamento avviato", timeout=15000); dialog(P).get_by_role("button", name="Chiudi").click()
    REF = "Nocellara|IM|olio GDO|IM|PK06"
    qbot = f"SELECT coalesce(sum(quantity - reserved_quantity),0) FROM inventory_lots WHERE company_id = '{cid}' AND attributes->>'reference' = '{REF}' AND status = 'available'"
    for _ in range(30):
        if float(sql(qbot)) >= 1800 - 1e-6: break
        advance(P, "hour")
    check("criterio 4: 1.800 bottiglie confezionate da sfuso NPC", float(sql(qbot)) >= 1800 - 1e-6, sql(qbot))
    # 8. centro vendita senza clienti
    st, c = api(P, "POST", "/commercial/retail/centers", {"siteId": site, "level": 1, "expectedCapexEur": "15000.00"}); center = c.get("centerId")
    check("centro vendita costruito", st == 201, str(c)[:150])
    adv_hours(P, 13)
    lot = sql(f"SELECT id FROM inventory_lots WHERE company_id = '{cid}' AND attributes->>'reference' = '{REF}' AND status = 'available' ORDER BY quantity DESC LIMIT 1")
    st, t = api(P, "POST", f"/commercial/retail/centers/{center}/transfer", {"lotId": lot, "units": 600}); check("600 bottiglie trasferite al centro", st == 201, str(t)[:150])
    st, _ = api(P, "PUT", f"/commercial/retail/centers/{center}/prices", {"referenceKey": REF, "unitPriceEur": "19.00", "active": True}, key=False)
    adv_hours(P, 4)
    sold0 = int(sql(f"SELECT coalesce(sum(units),0) FROM com_retail_sales WHERE center_id = '{center}'"))
    check("criterio 8: centro senza clienti acquisiti, nessun ricavo", sold0 == 0 and acct(cid, "4200") == 0, str(sold0))
    # 9. campagna privati dall'interfaccia
    P.goto(f"{BASE}/commerciale/campagne"); P.wait_for_selector("text=Campagna clienti privati", timeout=20000)
    P.get_by_label("Budget privati").fill("1500"); P.get_by_role("button", name="Calcola preventivo privati").click(); P.wait_for_selector("text=Clienti privati attesi", timeout=15000)
    shot(P, "desktop-campagna-privati")
    P.get_by_role("button", name="Autorizza campagna privati").click(); P.wait_for_selector("text=/clienti privati acquisiti/", timeout=15000)
    adv_hours(P, 8)
    sold1 = int(sql(f"SELECT coalesce(sum(units),0) FROM com_retail_sales WHERE center_id = '{center}'"))
    own = float(sql(f"SELECT coalesce(sum(pc.persons * c.oil_l_annata),0) FROM com_private_customers pc JOIN com_customers c ON c.id = pc.customer_id WHERE pc.company_id = '{cid}'"))
    used = float(sql(f"SELECT coalesce(sum(quantity),0) FROM com_demand_consumptions WHERE company_id = '{cid}' AND source_type = 'retail_sale'"))
    check("criterio 9: vendite ai clienti acquisiti, consumo del bacino condiviso entro il loro fabbisogno", sold1 > 0 and 0 < used <= own + 1e-6, f"venduto {sold1}, consumo {used}, fabbisogno acquisito {own}")
    # 6-7. HoReCa con ufficio L1
    P.goto(f"{BASE}/commerciale/catalogo"); P.wait_for_selector("text=Olio 1 L", timeout=20000)
    row(P, "Olio 1 L").get_by_role("button", name="Attiva").click(); dg = dialog(P); dg.wait_for()
    dg.get_by_label("Prezzo per confezione (€)").fill("10.80")
    for lab in ("GDO", "Vendita diretta", "Distributore", "E-commerce", "Private label"):
        cb = dg.get_by_role("checkbox", name=re.compile(lab))
        if cb.count() and cb.first.is_checked(): cb.first.uncheck()
    dg.get_by_role("button", name="Salva").click(); P.wait_for_selector("text=Referenza attiva nel catalogo", timeout=15000)
    P.goto(f"{BASE}/commerciale/campagne"); P.wait_for_selector("text=Campagna lead B2B HoReCa", timeout=20000)
    for i in range(4):
        P.get_by_label("Budget lead").fill("1000"); P.get_by_role("button", name="Calcola preventivo lead").click(); P.wait_for_selector("text=Lead generati", timeout=15000)
        btn = P.get_by_role("button", name="Autorizza campagna lead")
        if btn.is_disabled(): break
        btn.click(); P.wait_for_selector("text=Campagna autorizzata", timeout=15000); P.wait_for_timeout(500)
    stages = sql(f"SELECT string_agg(stage || '=' || n, ',') FROM (SELECT stage, count(*) n FROM com_crm_entries WHERE company_id = '{cid}' GROUP BY 1 ORDER BY 1) x")
    clients = int(sql(f"SELECT count(*) FROM com_crm_entries WHERE company_id = '{cid}' AND stage = 'client'"))
    check("criterio 6: ufficio L1, campagne ripetibili (lead non convertiti liberano capienza), clienti ≤ 25", clients > 4 and clients <= 25 and "lost=" in stages, stages)
    accepted = 0
    for _ in range(4):
        adv_hours(P, 24.5)
        if int(sql(f"SELECT count(*) FROM com_b2b_orders WHERE company_id = '{cid}' AND status = 'offered'")): break
    P.goto(f"{BASE}/commerciale/commesse"); P.wait_for_selector("text=Offerte ricevute", timeout=20000)
    P.get_by_role("button", name="Offerte ricevute").first.click(); P.wait_for_timeout(800); shot(P, "desktop-offerte")
    for _ in range(40):
        b2 = P.get_by_role("button", name=re.compile("^Accetta"))
        if b2.count() == 0: break
        b2.first.click(); P.wait_for_selector("text=Offerta accettata", timeout=15000); accepted += 1; P.wait_for_timeout(400)
    check("offerte accettate dall'interfaccia", accepted > 0, str(accepted))
    adv_hours(P, 24.2)
    st = sql(f"SELECT string_agg(status || ':' || n, ',') FROM (SELECT status, count(*) n FROM com_b2b_orders WHERE company_id = '{cid}' AND status <> 'cancelled' GROUP BY 1) x")
    delivered = int(sql(f"SELECT count(*) FROM com_b2b_orders WHERE company_id = '{cid}' AND status = 'delivered' AND delivered_at > dispatched_at"))
    check("criterio 7: partenza e arrivo in prima fascia (consegnato dopo la partenza)", delivered > 0, st)
    P.goto(f"{BASE}/commerciale/commesse"); P.wait_for_timeout(1500); shot(P, "desktop-commesse-consegnate")
    due = sql(f"SELECT max(due_at) FROM com_receivables WHERE company_id = '{cid}'")
    for _ in range(40):
        if int(sql(f"SELECT count(*) FROM com_receivables WHERE company_id = '{cid}' AND status <> 'collected'")) == 0: break
        adv_hours(P, 24)
    check("criterio 7: incasso automatico, crediti a zero", int(sql(f"SELECT count(*) FROM com_receivables WHERE company_id = '{cid}' AND status = 'collected'")) > 0 and abs(acct(cid, "1100")) < 0.01, f"scadenza {due}")
    bad = [c for c in api(P, "GET", "/finance/reconciliation")[1]["checks"] if not c["ok"]]; check("riconciliazione contabile e fisica", bad == [], str(bad))
    M = b.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2, storage_state=ctx.storage_state()).new_page(); M.on("pageerror", lambda e: errors.append(str(e)))
    for path, txt, n in (("/mercato", "Olio sfuso dagli NPC", "mobile-mercato"), ("/commerciale/campagne", "Campagna clienti privati", "mobile-campagne")):
        M.goto(f"{BASE}{path}"); M.wait_for_selector(f"text={txt}", timeout=20000); M.wait_for_timeout(800); shot(M, n); check(f"mobile: {path} senza overflow", overflow(M) <= 0, str(overflow(M)))
    check("nessun errore JavaScript", not errors, "; ".join(errors[:3]))
    b.close()
ok = sum(1 for _, x in results if x); print(f"\n{ok}/{len(results)} verifiche superate")
