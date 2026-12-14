"""
M12-B06 — Chiusura delle verifiche nel browser incomplete di M12-B05-B (sandbox b05_v1, desktop e mobile).
1. Distributore: acquisto P2P di confezionati dall'interfaccia (stesso distretto, prima fascia) e rivendita ai propri privati.
   Il venditore produce davvero le bottiglie (sfuso NPC, packaging, confezionamento: API, nessun lotto inserito a mano).
2. Trasformatore: acquisto NPC di semilavorati dall'interfaccia (DEC-256 B), qualità e prezzo noti prima, causa di blocco
   visibile, divieto di rivendita del non trasformato visibile nel mercato.
3. Svalutazioni a fine annata visibili nel bilancio (DEC-248-NRV) sul semilavorato NPC rimasto in vasca.
4. Trasferimento fra sedi: con una sola sede la scheda mostra la causa di blocco (seconda sede = livello giocatore 10).
Investimenti, centro vendita, trasferimento al centro e prezzo via API (già collaudati dall'interfaccia in M12-B03/B05-B).
Uso: python3 scripts/alpha/e2e-b06.py BASE OUT DATABASE_URL
"""
import sys, time, pathlib, uuid, re, subprocess
from playwright.sync_api import sync_playwright
BASE, OUT, DB = sys.argv[1], pathlib.Path(sys.argv[2]), sys.argv[3]; OUT.mkdir(parents=True, exist_ok=True)
results = []
def check(n, ok, d=""): results.append((n, bool(ok))); print(("PASS " if ok else "FAIL ") + n + (f" — {d}" if d and not ok else ""), flush=True)
def sql(q): return subprocess.run(["psql", DB, "-Atc", q], capture_output=True, text=True, check=True).stdout.strip()
def shot(p, n): p.wait_for_timeout(600); p.screenshot(path=str(OUT / f"b06-{n}.png"), full_page=True)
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
    whole = int(n)
    for _ in range(whole // 24): advance(p, "day")
    for _ in range(whole % 24 + (1 if n > whole else 0)): advance(p, "hour")
def dialog(p): return p.locator("[role=dialog]").last
def acct(cid, code): return float(sql(f"SELECT coalesce(balance,0) FROM accounts WHERE company_id = '{cid}' AND code = '{code}'") or 0)
REF = "Nocellara|IM|olio GDO|IM|PK06"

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
    return ctx, P, cid

errors = []
with sync_playwright() as pw:
    b = pw.chromium.launch()
    # ---------------------------------------------------------------- venditore: produzione reale delle bottiglie (API)
    sctx, S, scid = onboard(b, "Venditore B06", "sellb06")
    st, r = api(S, "POST", "/industry/sites/rent", {"districtId": "IT-NOCELLARA-01", "level": 1}); ssite = r["siteId"]
    for path, body in [("machines", {"family": "IM", "level": 1}), ("tanks", {"kind": "inox", "level": 1})]: api(S, "POST", f"/industry/sites/{ssite}/{path}", body)
    st, q = api(S, "POST", "/alpha/npc-market/buy-bulk/quote", {"siteId": ssite, "liters": 1000}, key=False)
    st, r = api(S, "POST", "/alpha/npc-market/buy-bulk", {"siteId": ssite, "liters": 1000, "expectedTotalEur": q["quote"]["goodsEur"]}); check("venditore: sfuso NPC acquistato", st == 201, str(r)[:150])
    for sku, n in (("PK06", 600), ("carton", 100), ("pallet", 1)): api(S, "POST", f"/warehouse/sites/{ssite}/packaging", {"sku": sku, "units": n, "supplierTier": "regionale", "useSupplierCredit": False})
    adv_hours(S, 2)
    oil = sql(f"SELECT id FROM inventory_lots WHERE company_id = '{scid}' AND product_code = 'OIL' AND status = 'available' ORDER BY quantity DESC LIMIT 1")
    st, r = api(S, "POST", f"/industry/sites/{ssite}/packaging", {"formatId": "PK06", "units": 600, "lotId": oil}); check("venditore: confezionamento avviato", st == 201, str(r)[:150])
    qbot = f"SELECT coalesce(sum(quantity - reserved_quantity),0) FROM inventory_lots WHERE company_id = '{scid}' AND attributes->>'reference' = '{REF}' AND status = 'available'"
    for _ in range(20):
        if float(sql(qbot)) >= 600 - 1e-6: break
        advance(S, "hour")
    blot = sql(f"SELECT id FROM inventory_lots WHERE company_id = '{scid}' AND attributes->>'reference' = '{REF}' AND status = 'available' ORDER BY quantity DESC LIMIT 1")
    st, r = api(S, "POST", "/market/p2p/listings", {"lotId": blot, "quantity": 600, "unitPriceEur": "11.41"}); check("venditore: 600 bottiglie in vendita P2P", st == 201, str(r)[:150])
    # ---------------------------------------------------------------- 1. distributore: acquisto P2P dall'interfaccia
    dctx, D, dcid = onboard(b, "Distributore B06", "distb06")
    st, r = api(D, "POST", "/industry/sites/rent", {"districtId": "IT-NOCELLARA-01", "level": 1}); dsite = r["siteId"]
    D.goto(f"{BASE}/mercato/p2p"); D.wait_for_selector("text=/Venditore B06/", timeout=20000)
    D.locator("tr", has_text="Venditore B06").first.get_by_role("button", name="Acquista").click(); dg = dialog(D); dg.wait_for()
    dg.get_by_label(re.compile("Quantità")).fill("600"); dg.get_by_role("button", name="Calcola preventivo").click(); D.wait_for_selector("text=/Diagonale intradistrettuale/", timeout=15000)
    shot(D, "desktop-p2p-preventivo")
    dg.get_by_role("button", name="Conferma acquisto").click(); D.wait_for_selector("text=Acquisto confermato", timeout=15000)
    adv_hours(D, 1)
    got = float(sql(f"SELECT coalesce(sum(l.quantity),0) FROM inventory_lots l JOIN storage_locations s ON s.id = l.location_id WHERE l.company_id = '{dcid}' AND s.type = 'site_warehouse' AND l.attributes->>'reference' = '{REF}' AND l.status = 'available'"))
    check("criterio 5: distributore riceve 600 bottiglie nel magazzino dopo il viaggio", abs(got - 600) < 1e-6, str(got))
    st, c = api(D, "POST", "/commercial/retail/centers", {"siteId": dsite, "level": 1, "expectedCapexEur": "15000.00"}); center = c.get("centerId")
    adv_hours(D, 13)
    dlot = sql(f"SELECT id FROM inventory_lots WHERE company_id = '{dcid}' AND attributes->>'reference' = '{REF}' AND status = 'available' ORDER BY quantity DESC LIMIT 1")
    api(D, "POST", f"/commercial/retail/centers/{center}/transfer", {"lotId": dlot, "units": 600})
    api(D, "PUT", f"/commercial/retail/centers/{center}/prices", {"referenceKey": REF, "unitPriceEur": "19.98", "active": True}, key=False)
    D.goto(f"{BASE}/commerciale/campagne"); D.wait_for_selector("text=Campagna clienti privati", timeout=20000)
    D.get_by_label("Budget privati").fill("1200"); D.get_by_role("button", name="Calcola preventivo privati").click(); D.wait_for_selector("text=Clienti privati attesi", timeout=15000)
    D.get_by_role("button", name="Autorizza campagna privati").click(); D.wait_for_selector("text=/clienti privati acquisiti/", timeout=15000)
    adv_hours(D, 8)
    sold = int(sql(f"SELECT coalesce(sum(units),0) FROM com_retail_sales WHERE center_id = '{center}'"))
    check("criterio 5: il distributore rivende ai propri privati acquisiti", sold > 0 and acct(dcid, "4200") > 0, str(sold))
    D.goto(f"{BASE}/magazzino"); D.wait_for_selector("text=Trasferimento fra sedi", timeout=20000)
    check("trasferimento fra sedi: causa di blocco visibile con una sola sede", D.get_by_text("Serve una seconda sede dell’azienda").count() > 0)
    shot(D, "desktop-magazzino-trasferimento")
    # ---------------------------------------------------------------- 2. trasformatore: semilavorati NPC dall'interfaccia
    tctx, T, tcid = onboard(b, "Trasformatore B06", "trb06")
    st, r = api(T, "POST", "/industry/sites/rent", {"districtId": "IT-NOCELLARA-02", "level": 1}); tsite = r["siteId"]
    for path, body in [("machines", {"family": "CF", "level": 1}), ("machines", {"family": "DN", "level": 1}), ("tanks", {"kind": "silo_block", "level": 1})]: api(T, "POST", f"/industry/sites/{tsite}/{path}", body)
    adv_hours(T, 2)
    T.goto(f"{BASE}/mercato"); T.wait_for_selector("text=Semilavorati da mensa dagli NPC", timeout=20000)
    T.get_by_label("Sede semilavorati").select_option(tsite); T.get_by_label("Metodo semilavorati").select_option("GR")
    T.get_by_label("Fusti semilavorati").fill("5000"); T.get_by_role("button", name="Calcola preventivo semilavorati").click(); T.wait_for_timeout(1500)
    blocked_txt = T.locator(".oe-banner, [role=alert], [role=status]").all_inner_texts()
    check("causa di blocco visibile (limite individuale N3, riserva o capienza vasche)", any(("residua" in x) or ("residuo" in x) or ("Capienza" in x) for x in blocked_txt), " | ".join(blocked_txt)[:200])
    T.get_by_label("Fusti semilavorati").fill("10"); T.get_by_role("button", name="Calcola preventivo semilavorati").click(); T.wait_for_selector("text=/Q85.*fattore/", timeout=15000)
    shot(T, "desktop-semilavorati-preventivo")
    check("qualità e prezzo noti prima dell’acquisto", T.get_by_text(re.compile("P_ref")).count() > 0)
    T.get_by_role("button", name="Acquista semilavorati").click(); T.wait_for_selector("text=Acquisto registrato", timeout=20000)
    semi = float(sql(f"SELECT coalesce(sum(l.quantity),0) FROM inventory_lots l JOIN storage_locations s ON s.id = l.location_id WHERE l.company_id = '{tcid}' AND s.type = 'mensa_silo' AND l.attributes->>'origin' = 'npc_purchase'"))
    check("1.500 kg di semilavorato NPC in vasca, provenienza tracciata", abs(semi - 1500) < 1e-6, str(semi))
    T.goto(f"{BASE}/mercato"); T.wait_for_selector("text=Semilavorati da mensa dagli NPC", timeout=20000); T.wait_for_timeout(1200)
    check("rivendita all’NPC del non trasformato bloccata e motivata", T.get_by_text("Merce NPC non trasformata").count() > 0)
    shot(T, "desktop-mercato-bloccato")
    # ---------------------------------------------------------------- 3. svalutazione a fine annata nel bilancio
    s0 = state(T)["season"]
    for _ in range(12):
        if state(T)["season"] > s0: break
        advance(T, "day")
    adv_hours(T, 1)
    n = int(sql(f"SELECT count(*) FROM inv_nrv_adjustments WHERE company_id = '{tcid}' AND kind = 'writedown'"))
    T.goto(f"{BASE}/finanza/bilancio?annata={s0}"); T.wait_for_selector("text=Svalutazioni delle scorte", timeout=20000); T.wait_for_timeout(800)
    check("criterio 10: svalutazione registrata e visibile nel bilancio con base di realizzo", n > 0 and T.get_by_text("vendita NPC del semilavorato").count() > 0, str(n))
    shot(T, "desktop-bilancio-svalutazioni")
    bad = [c for c in api(T, "GET", "/finance/reconciliation")[1]["checks"] if not c["ok"]]; check("riconciliazione del trasformatore", bad == [], str(bad))
    bad = [c for c in api(D, "GET", "/finance/reconciliation")[1]["checks"] if not c["ok"]]; check("riconciliazione del distributore", bad == [], str(bad))
    # ---------------------------------------------------------------- mobile
    M = b.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2, storage_state=tctx.storage_state()).new_page(); M.on("pageerror", lambda e: errors.append(str(e)))
    for path, txt, nm in (("/mercato", "Semilavorati da mensa dagli NPC", "mobile-mercato"), (f"/finanza/bilancio?annata={s0}", "Svalutazioni delle scorte", "mobile-bilancio"), ("/magazzino", "Trasferimento fra sedi", "mobile-magazzino")):
        M.goto(f"{BASE}{path}"); M.wait_for_selector(f"text={txt}", timeout=20000); M.wait_for_timeout(800); shot(M, nm); check(f"mobile: {path} senza overflow", overflow(M) <= 0, str(overflow(M)))
    check("nessun errore JavaScript", not errors, "; ".join(errors[:3]))
    b.close()
ok = sum(1 for _, x in results if x); print(f"\n{ok}/{len(results)} verifiche superate")
