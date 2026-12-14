"""
M12-B07-B — verifica nel browser delle deliberazioni N3/N6 (sfuso NPC a fasce), N1/N10 (soddisfazione, scadenze e penali),
N8 (e-commerce del centro) e N9 (gare GDO/PL), sandbox b07_v1, desktop e mobile.
Prerequisiti di gioco via API reali (sede, macchine, vasche, imballi, centro vendita, campagne): nessun lotto inserito a mano.
1. Mercato: preventivo sfuso per fascia dall'interfaccia, limite individuale e residuo del distretto visibili; acquisto confermato.
2. Commesse: pannello soddisfazione/reputazione e pannello GDO raggiungibili; anteprima campagna lead GDO dall'interfaccia.
3. Centro vendita: scheda e-commerce, attivazione e prezzo online dall'interfaccia; ordini online dopo la campagna privati.
4. Mobile 390 px: nessuno scorrimento orizzontale sulle tre pagine.
Uso: python3 scripts/alpha/e2e-b07b.py BASE OUT DATABASE_URL
"""
import sys, time, pathlib, uuid, re, subprocess
from playwright.sync_api import sync_playwright
BASE, OUT, DB = sys.argv[1], pathlib.Path(sys.argv[2]), sys.argv[3]; OUT.mkdir(parents=True, exist_ok=True)
results = []
def check(n, ok, d=""): results.append((n, bool(ok))); print(("PASS " if ok else "FAIL ") + n + (f" — {d}" if d and not ok else ""), flush=True)
def sql(q): return subprocess.run(["psql", DB, "-Atc", q], capture_output=True, text=True, check=True).stdout.strip()
def shot(p, n): p.wait_for_timeout(600); p.screenshot(path=str(OUT / f"b07b-{n}.png"), full_page=True)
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
    return ctx, P, cid, email

errors = []
with sync_playwright() as pw:
    b = pw.chromium.launch()
    ctx, P, cid, email = onboard(b, "Confezionatore B07", "packb07")
    scen = sql("SELECT params->>'bulkBands' FROM alpha_market_worlds LIMIT 1"); check("sandbox con scenario b07_v1 (fasce attive)", scen == "1", scen)
    st, r = api(P, "POST", "/industry/sites/rent", {"districtId": "IT-NOCELLARA-01", "level": 1}); site = r["siteId"]
    for path, body in [("machines", {"family": "IM", "level": 1}), ("tanks", {"kind": "inox", "level": 1}), ("tanks", {"kind": "inox", "level": 1})]:
        st, r = api(P, "POST", f"/industry/sites/{site}/{path}", body); check(f"investimento {path}", st == 201, str(r)[:150])
    # ---------------------------------------------------------------- 1. sfuso a fasce dall'interfaccia
    P.goto(f"{BASE}/mercato"); P.wait_for_selector("text=Olio sfuso dagli NPC", timeout=20000)
    P.get_by_label("Sede sfuso").select_option(site)
    P.get_by_label("Fascia sfuso").select_option("selezione"); P.get_by_label("Litri sfuso").fill("1000")
    P.get_by_role("button", name="Calcola preventivo sfuso").click()
    P.wait_for_selector("text=/Limite individuale residuo/", timeout=20000)
    txt = P.locator("text=/Fascia selezione/").first.inner_text()
    qm = re.search(r"Q(\d+(?:,\d+)?)", txt); q = float(qm.group(1).replace(",", ".")) if qm else -1
    check("preventivo fascia Selezione: qualità del lotto nota prima, nella fascia 85–94", 85 <= q <= 94.999, txt[:200])
    check("limite individuale e residuo del distretto visibili", P.locator("text=/residuo del distretto/").count() > 0)
    caps0 = sql("SELECT coalesce(sum(allocated_kg),0) FROM alpha_npc_district_caps")
    check("il preventivo non consuma il tetto del distretto", float(caps0 or 0) == 0, caps0)
    shot(P, "desktop-sfuso-fascia")
    P.get_by_role("button", name="Acquista sfuso").click(); P.wait_for_selector("text=/Acquisto registrato/", timeout=30000)
    caps1 = float(sql("SELECT coalesce(sum(allocated_kg),0) FROM alpha_npc_district_caps") or 0)
    band = sql(f"SELECT detail->>'band' FROM alpha_npc_trades WHERE company_id = '{cid}' ORDER BY created_at DESC LIMIT 1")
    check("acquisto: tetto consumato solo ora, fascia registrata", caps1 > 0 and band == "selezione", f"{caps1} {band}")
    # premium: se non disponibile, causa visibile e nessuna quantità extra
    P.get_by_label("Fascia sfuso").select_option("premium"); P.get_by_role("button", name="Calcola preventivo sfuso").click(); P.wait_for_timeout(2500)
    vis = P.locator("text=/Fascia premium|fascia premium|non disponibile|Disponibile/").count() > 0
    check("fascia Premium: preventivo o causa di blocco visibile", vis)
    shot(P, "desktop-sfuso-premium")
    # ---------------------------------------------------------------- 2. commesse: soddisfazione e GDO
    P.goto(f"{BASE}/commerciale/commesse"); P.wait_for_selector("text=Soddisfazione, scadenze e reputazione", timeout=20000)
    check("pannello soddisfazione: reputazione iniziale 50 visibile", P.locator("text=/iniziale \\(nessuna annata valutata\\)/").count() > 0)
    P.wait_for_selector("text=GDO e private label: gare, contratti, consegne", timeout=20000)
    P.get_by_label("Budget lead GDO").fill("300"); P.get_by_role("button", name="Anteprima").click()
    P.wait_for_selector("text=/contatti su/", timeout=15000)
    check("anteprima campagna lead GDO: contatti e spesa (100 €/contatto)", P.locator("text=/3 contatti su/").count() > 0)
    shot(P, "desktop-commesse-gdo")
    P.get_by_role("button", name="Avvia campagna").click(); P.wait_for_selector("text=/Campagna registrata/", timeout=15000)
    sp = float(sql(f"SELECT coalesce(sum(spend_eur),0) FROM com_gdo_lead_campaigns WHERE company_id = '{cid}'") or 0)
    check("campagna GDO registrata con spesa reale", abs(sp - 300) < 0.01, str(sp))
    # ---------------------------------------------------------------- 3. e-commerce dal centro vendita
    st, r = api(P, "GET", "/commercial/retail")
    lvl = [x for x in r["sites"] if x["siteId"] == site][0]["build"][0]
    st, r = api(P, "POST", "/commercial/retail/centers", {"siteId": site, "level": 1, "expectedCapexEur": lvl["capexEur"]}); check("centro vendita avviato", st == 201, str(r)[:150])
    center = r["centerId"]
    for sku, n in (("PK06", 600), ("carton", 100), ("pallet", 1)): api(P, "POST", f"/warehouse/sites/{site}/packaging", {"sku": sku, "units": n, "supplierTier": "regionale", "useSupplierCredit": False})
    adv_hours(P, 14)
    oil = sql(f"SELECT id FROM inventory_lots WHERE company_id = '{cid}' AND product_code = 'OIL' AND status = 'available' ORDER BY quantity DESC LIMIT 1")
    st, r = api(P, "POST", f"/industry/sites/{site}/packaging", {"formatId": "PK06", "units": 600, "lotId": oil}); check("confezionamento avviato", st == 201, str(r)[:150])
    qbot = f"SELECT coalesce(sum(quantity - reserved_quantity),0) FROM inventory_lots WHERE company_id = '{cid}' AND attributes->>'reference' = '{REF}' AND status = 'available'"
    for _ in range(24):
        if float(sql(qbot) or 0) >= 599: break
        advance(P, "hour")
    blot = sql(f"SELECT id FROM inventory_lots WHERE company_id = '{cid}' AND attributes->>'reference' = '{REF}' AND status = 'available' ORDER BY quantity DESC LIMIT 1")
    st, r = api(P, "POST", f"/commercial/retail/centers/{center}/transfer", {"lotId": blot, "units": 600}); check("bottiglie trasferite al centro", st == 201, str(r)[:150])
    P.goto(f"{BASE}/commerciale/retail"); P.wait_for_selector("text=/E-commerce \\(canale del centro/", timeout=30000)
    P.get_by_role("button", name="Attiva e-commerce").click(); P.wait_for_selector("text=/E-commerce attivato/", timeout=15000)
    ref_txt = P.locator("tr", has_text="PK06").filter(has=P.get_by_label(re.compile("Prezzo online"))).first.inner_text()
    m = re.search(r"(\d+,\d+)\s*€", ref_txt); refv = float(m.group(1).replace(",", ".")) if m else 15.0
    P.get_by_label(re.compile("Prezzo online")).first.fill(f"{refv * 0.9:.2f}".replace(".", ","))
    P.locator("tr", has_text="PK06").filter(has=P.get_by_label(re.compile("Prezzo online"))).first.get_by_role("button", name="Salva").click()
    P.wait_for_selector("text=/Prezzo online salvato/", timeout=15000)
    en = sql(f"SELECT ecommerce_enabled FROM com_retail_centers WHERE id = '{center}'"); pr = sql(f"SELECT ecom_active FROM com_retail_prices WHERE center_id = '{center}'")
    check("e-commerce attivato e prezzo online salvato dall'interfaccia", en == "t" and pr == "t", f"{en} {pr}")
    st, pv = api(P, "POST", "/commercial/campaigns/private/preview", {"district": "IT-NOCELLARA-01", "kind": "social", "budgetEur": 1500})
    st, r = api(P, "POST", "/commercial/campaigns/private", {"district": "IT-NOCELLARA-01", "kind": "social", "budgetEur": 1500, "expectedSpendEur": f"{pv['preview']['spendEur']:.2f}"}); check("campagna privati", st == 201, str(r)[:150])
    adv_hours(P, 24)
    n = int(sql(f"SELECT count(*) FROM com_ecom_orders WHERE company_id = '{cid}'") or 0)
    check("ordini online generati sul bacino dei privati acquisiti", n > 0, str(n))
    P.reload(); P.wait_for_selector("text=Ordini online recenti", timeout=20000)
    check("ordini online visibili nella scheda", P.locator("text=/in consegna|consegnato/").count() > 0)
    shot(P, "desktop-ecommerce")
    # ---------------------------------------------------------------- 4. mobile
    mctx = b.new_context(viewport={"width": 390, "height": 844}); M = mctx.new_page(); M.on("pageerror", lambda e: errors.append(str(e)))
    M.goto(f"{BASE}/dashboard"); M.wait_for_selector("text=Accedi")
    M.get_by_label("Email").fill(email); M.get_by_label("Password").fill("password-sicura-123"); M.get_by_role("button", name="Accedi").last.click()
    M.wait_for_function("() => location.pathname.endsWith('/dashboard')", timeout=20000)
    for path, marker, name in [("/mercato", "Olio sfuso dagli NPC", "mercato"), ("/commerciale/commesse", "GDO e private label", "commesse"), ("/commerciale/retail", "E-commerce", "retail")]:
        M.goto(f"{BASE}{path}"); M.wait_for_selector(f"text=/{marker}/", timeout=30000); shot(M, f"mobile-{name}")
        check(f"mobile {name}: nessuno scorrimento orizzontale della pagina", overflow(M) <= 1, str(overflow(M)))
    check("nessun errore JavaScript nelle pagine", not errors, "; ".join(errors)[:300])
    b.close()
ok = sum(1 for _, x in results if x); print(f"\n{ok}/{len(results)} verifiche superate")
sys.exit(0 if ok == len(results) else 1)
