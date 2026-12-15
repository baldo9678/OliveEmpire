"""
M13-PLAYABLE — Percorsi early game A (agricoltore) e B (trasformatore) nel browser, con i nuovi pannelli P1-P3, sull'alpha sandbox m13_v1 (desktop 1440x900, mobile 390x844).
Presuppone `scripts/alpha/start.sh` attivo su un database sandbox nuovo e Vite su BASE.

Percorso (le scelte commerciali e di raccolta dall'interfaccia; ordini di materiali, sede e campagna via API come
investimenti del giocatore):
  1. onboarding Nocellara T; concimazione CO01–CO04 e irrigazione (scenario B del playtest);
  2. finestra mensa: dialogo «Raccolta» con destinazione Mensa predefinita, anteprima per calibro prevalentemente mensa,
     autorizzazione; raccolta conclusa;
  3. Mercato NPC (alpha): gruppo di lotti omogenei, quantità personalizzata, preventivo con esito per lotto, conferma,
     esito per lotto; incasso;
  4. sede con crivellatrice e silos: acquisto NPC dal dialogo con preventivo informativo (capacità, costi, liquidità);
     campagna GR; avanzamento fino alla maturazione; vendita del semilavorato dal gruppo con «Tutto il gruppo»;
  5. riconciliazione contabile; mobile senza overflow; nessun errore JavaScript.
Uso: python3 scripts/alpha/e2e-cycle-b02.py BASE OUT DATABASE_URL
"""
import sys, time, json, pathlib, uuid, re, subprocess
from playwright.sync_api import sync_playwright
BASE, OUT, DB = sys.argv[1], pathlib.Path(sys.argv[2]), sys.argv[3]; OUT.mkdir(parents=True, exist_ok=True)
results = []
def check(n, ok, d=""): results.append((n, bool(ok))); print(("PASS " if ok else "FAIL ") + n + (f" — {d}" if d and not ok else ""), flush=True)
def sql(q): return subprocess.run(["psql", DB, "-Atc", q], capture_output=True, text=True, check=True).stdout.strip()
def shot(p, n): p.wait_for_timeout(600); p.screenshot(path=str(OUT / f"m13-{n}.png"), full_page=True)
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
def dialog(p): return p.locator("[role=dialog]").last
def recon_ok(p): return [c for c in api(p, "GET", "/finance/reconciliation")[1]["checks"] if not c["ok"]]

with sync_playwright() as pw:
    b = pw.chromium.launch(); errors = []
    ctx = b.new_context(viewport={"width": 1440, "height": 900}); P = ctx.new_page(); P.on("pageerror", lambda e: errors.append(str(e)))
    email = f"cyclem13{int(time.time()*1000)}@example.test"
    P.goto(f"{BASE}/dashboard"); P.wait_for_selector("text=Accedi")
    P.get_by_role("button", name="Non hai un account? Crea account").click()
    P.get_by_label("Nome").fill("Giocatore Ciclo"); P.get_by_label("Email").fill(email); P.get_by_label("Password").fill("password-sicura-123")
    P.get_by_role("button", name="Crea account").last.click(); P.wait_for_function("() => location.pathname.endsWith('/onboarding/azienda')", timeout=20000)
    P.get_by_label("Nome dell’azienda").fill(f"Tenuta Ciclo {uuid.uuid4().hex[:4]}"); P.get_by_role("button", name="Continua").click(); P.get_by_role("button", name="Crea azienda").click()
    P.wait_for_function("() => location.pathname.endsWith('/onboarding/distretto')", timeout=20000); P.wait_for_selector("text=Castelvetrano")
    P.get_by_role("radio", name=re.compile("Castelvetrano")).first.click(); P.get_by_role("radio", name="Tradizionale").first.click()
    P.get_by_role("button", name="Conferma la scelta").click(); P.get_by_role("button", name="Conferma scelta").click()
    P.wait_for_function("() => location.pathname.endsWith('/onboarding/tutorial')", timeout=20000); P.get_by_role("button", name="Salta tutorial").click()
    P.wait_for_function("() => location.pathname.endsWith('/dashboard')", timeout=20000)
    cid = sql(f"SELECT m.company_id FROM users u JOIN company_members m ON m.user_id = u.id WHERE u.email = lower('{email}')")
    plot = sql(f"SELECT id FROM agri_plots WHERE company_id = '{cid}'")
    P.goto(f"{BASE}/uliveti"); P.wait_for_selector("[data-testid=agro-assistant]", timeout=60000)
    P.wait_for_timeout(2500); at = P.locator("[data-testid=agro-assistant]").inner_text()
    check("A. assistente agronomico: terreno, stagione, acqua, raccolto, finestra di raccolta", all(x in at for x in ["Terreno", "Stagione", "Acqua", "Finestra di raccolta", "Suggerisce soltanto"]), at[:300])
    check("A. assistente agronomico: dati non determinabili dichiarati, mai inventati", ("Non determinabile" in at) or ("Acqua nel suolo" in at), at[:300]); shot(P, "desktop-assistente-agronomico-1")
    # 1. programma colturale (scenario B)
    for sku, kg in [("CO01", 4000), ("CO02", 4000), ("CO03", 1500), ("CO04", 4000)]:
        st, r = api(P, "POST", "/agronomy/materials/orders", {"districtId": "IT-NOCELLARA-01", "sku": sku, "qtyKg": kg, "supplierTier": "locale"}); check(f"ordine {sku}", st == 201, str(r)[:150])
    advance(P, "hour")
    st, r = api(P, "POST", "/agronomy/operations", {"kind": "treatment", "request": {"districtId": "IT-NOCELLARA-01", "plotIds": [plot], "mode": "ct", "ctTier": "M", "passes": [{"passId": x} for x in ["CO01", "CO02_A", "CO02_B", "CO03", "CO04_A", "CO04_B"]]}, "acceptPartial": True})
    check("trattamenti autorizzati", st == 201, str(r)[:200])
    st, r = api(P, "POST", f"/agronomy/plots/{plot}/irrigation", {}); check("irrigazione installata", st in (200, 201), str(r)[:150])
    api(P, "PUT", f"/agronomy/plots/{plot}/irrigation/policy", {"policy": "quality", "budgetEurSeason": "20000"}, key=False)
    # 2. raccolta da mensa dall'interfaccia
    advance_to_h(P, 100)
    P.goto(f"{BASE}/uliveti/terreni/{plot}"); P.wait_for_selector("text=Raccolta", timeout=20000)
    P.get_by_role("button", name="Raccolta", exact=True).click(); d = dialog(P); d.wait_for()
    check("destinazione Mensa predefinita nella finestra", d.get_by_label("Destinazione").input_value() == "table")
    d.get_by_label("Operai").fill("40"); d.get_by_role("button", name="Calcola preventivo").click(); P.wait_for_timeout(1500)
    txt = d.inner_text(); m = re.search(r"calibro grande ([\d.]+) kg · medio ([\d.]+) kg · piccolo ([\d.]+) kg .*?olio ([\d.]+) kg", txt.replace("\n", " "))
    big = m and sum(int(x.replace(".", "")) for x in m.groups()[:3]) > int(m.group(4).replace(".", ""))
    check("anteprima: prevalenza dei calibri da mensa (frutti concimati e irrigati)", bool(big), txt[:300]); shot(P, "desktop-raccolta-anteprima")
    d.get_by_role("button", name=re.compile("^Autorizza")).first.click(); P.wait_for_timeout(1500)
    for _ in range(40):
        if sql(f"SELECT count(*) FROM agri_passes WHERE company_id = '{cid}' AND pass_id = 'HARVEST_TABLE' AND status IN ('authorized','running')") == "0": break
        advance(P, "hour")
    w = float(sql(f"SELECT coalesce(sum(weight_g*kg)/nullif(sum(kg),0),0) FROM agri_harvest_tranches WHERE plot_id = '{plot}'"))
    tab = float(sql(f"SELECT coalesce(sum(table_large+table_medium+table_small)/nullif(sum(kg),0),0) FROM agri_harvest_tranches WHERE plot_id = '{plot}'"))
    check("raccolta conclusa: peso medio ≥ 6 g, quota mensa > 70%", w >= 6 and tab > 0.7, f"{w:.2f} g, {tab:.3f}")
    P.goto(f"{BASE}/magazzino"); P.wait_for_selector("[data-testid=central-stock]", timeout=60000); P.wait_for_timeout(1500)
    ct = P.locator("[data-testid=central-stock]").inner_text()
    check("A. magazzino centralizzato: concimi e fitofarmaci con nome, disponibile e impegnato", "Concime organico CO01" in ct and "Disponibile · impegnato" in ct, ct[:300])
    shot(P, "desktop-magazzino-centralizzato")
    # 3. vendita per gruppo dal Mercato
    P.goto(f"{BASE}/mercato"); P.wait_for_selector("text=Mercato NPC sperimentale", timeout=20000)
    row = P.locator("tr").filter(has_text="calibro grande").first
    row.wait_for(timeout=20000)  # M12-B03: la tabella dei gruppi arriva dopo l'intestazione
    check("gruppo di lotti omogenei con numero di lotti", row.count() >= 1 and row.locator("details").count() >= 1)
    row.get_by_role("button", name="Vendi").click(); d = dialog(P); d.wait_for()
    d.get_by_label("Quantità (kg)").fill("1500"); d.get_by_role("button", name="Calcola preventivo").click(); P.wait_for_timeout(1500)
    check("preventivo con esito per lotto", d.locator("li").filter(has_text="Q ").count() >= 1 and d.locator("text=Incasso").count() >= 1, d.inner_text()[:300])
    shot(P, "desktop-vendita-gruppo-preventivo")
    d.get_by_role("button", name="Conferma").click(); P.wait_for_selector("text=Vendita registrata", timeout=30000); shot(P, "desktop-vendita-gruppo-esito")
    sold = float(sql(f"SELECT coalesce(sum(quantity),0) FROM alpha_npc_trades WHERE company_id = '{cid}' AND side = 'sell'"))
    check("vendita registrata per la quantità scelta, ripartita sui lotti", abs(sold - 1500) < 0.01, str(sold))
    P.goto(f"{BASE}/uliveti"); P.wait_for_selector("[data-testid=agro-assistant]", timeout=60000); P.wait_for_timeout(2500)
    at2 = P.locator("[data-testid=agro-assistant]").inner_text()
    check("A. assistente agronomico dopo la raccolta: finestra di raccolta chiusa o stato coerente", "Finestra di raccolta" in at2 and ("chiusa" in at2 or "APERTA" in at2 or "non ancora" in at2), at2[:300]); shot(P, "desktop-assistente-agronomico-2")
    # 4. sede CR + silos, acquisto dal dialogo con preventivo informativo
    st, r = api(P, "POST", "/industry/sites/rent", {"districtId": "IT-NOCELLARA-01", "level": 1}); site = r["siteId"]
    for path, body in [("machines", {"family": "CR", "level": 1}), ("tanks", {"kind": "silo_block", "level": 1})]:
        st2, r2 = api(P, "POST", f"/industry/sites/{site}/{path}", body); check(f"sede: {path}", st2 == 201, str(r2)[:150])
    P.goto(f"{BASE}/mercato"); P.wait_for_selector("text=Mercato NPC sperimentale", timeout=20000)
    P.locator("tr").filter(has_text="Olive da mensa").filter(has=P.get_by_role("button", name="Compra")).first.get_by_role("button", name="Compra").click(); d = dialog(P); d.wait_for()
    d.get_by_label("Quantità (kg)").fill("3000"); d.get_by_role("button", name="Calcola preventivo").click(); P.wait_for_timeout(1500)
    check("preventivo d'acquisto informativo (capacità, costo di lavorazione, liquidità)", d.locator("text=Lavorazione (CR)").count() == 1 and d.locator("text=liquidità necessaria").count() == 1, d.inner_text()[:400])
    shot(P, "desktop-acquisto-preventivo")
    d.get_by_role("button", name="Conferma").click(); P.wait_for_selector("text=Acquisto registrato", timeout=30000)
    P.goto(f"{BASE}/stabilimenti"); P.wait_for_selector("[data-testid=industrial-assistant]", timeout=60000); P.wait_for_timeout(2000)
    ia = P.locator("[data-testid=industrial-assistant]").inner_text()
    check("B. assistente industriale: lotti in coda, capacità, vasche, cause dei blocchi, spazio", all(x in ia for x in ["Lotti in attesa di lavorazione", "Capacità produttiva", "Vasche e maturazioni", "Cause dei blocchi"]) or "Nessun blocco attivo" in ia, ia[:300]); shot(P, "desktop-assistente-industriale-1")
    advance_to_h(P, 135)
    st, pv = api(P, "POST", f"/industry/sites/{site}/campaigns/preview", {"method": "GR", "cultivar": "Nocellara", "calibre": "large", "tankCount": 6}, key=False)
    st, r = api(P, "POST", f"/industry/sites/{site}/campaigns", {"method": "GR", "cultivar": "Nocellara", "calibre": "large", "tankCount": pv["availableTanks"]})
    check("campagna GR avviata", st == 201, str(r)[:200])
    for _ in range(8):  # GR: 70 h reali (oltre la fine dell'annata)
        if float(sql(f"SELECT coalesce(sum(quantity),0) FROM inventory_lots WHERE company_id = '{cid}' AND product_code = 'TABLE_OLIVES' AND status = 'available'")) > 0: break
        advance(P, "day")
    semi = float(sql(f"SELECT coalesce(sum(quantity),0) FROM inventory_lots WHERE company_id = '{cid}' AND product_code = 'TABLE_OLIVES' AND status = 'available'"))
    check("semilavorato maturo in vasca", semi > 0, str(semi))
    P.goto(f"{BASE}/stabilimenti"); P.wait_for_selector("[data-testid=industrial-assistant]", timeout=60000); P.wait_for_timeout(2000); ia2 = P.locator("[data-testid=industrial-assistant]").inner_text()
    check("B. assistente industriale: vasca matura con destinazioni compatibili", "Maturo" in ia2 or "maturo" in ia2 or "Vasche mature" in ia2, ia2[:400]); shot(P, "desktop-assistente-industriale-2")
    P.goto(f"{BASE}/magazzino"); P.wait_for_selector("[data-testid=central-stock]", timeout=60000); P.wait_for_timeout(1500)
    check("B. magazzino centralizzato: semilavorato con vasca e azioni", "Semilavorati" in P.locator("[data-testid=central-stock]").inner_text(), P.locator("[data-testid=central-stock]").inner_text()[:300])
    P.goto(f"{BASE}/mercato"); P.wait_for_selector("text=Mercato NPC sperimentale", timeout=20000)
    P.locator("tr").filter(has_text="Semilavorato da mensa").first.get_by_role("button", name="Vendi").click(); d = dialog(P); d.wait_for()
    d.get_by_role("button", name="Tutto il gruppo").click(); d.get_by_role("button", name="Calcola preventivo").click(); P.wait_for_timeout(1500)
    shot(P, "desktop-vendita-semilavorato")
    d.get_by_role("button", name="Conferma").click(); P.wait_for_selector("text=Vendita registrata", timeout=30000)
    left = float(sql(f"SELECT coalesce(sum(quantity),0) FROM inventory_lots WHERE company_id = '{cid}' AND product_code = 'TABLE_OLIVES' AND status = 'available'"))
    rev = float(sql(f"SELECT coalesce(sum(goods_eur),0) FROM alpha_npc_trades WHERE company_id = '{cid}' AND product = 'table_semi'"))
    check("semilavorato venduto per intero (nessun residuo), incasso registrato", left == 0 and rev > 0, f"residuo {left}, incasso {rev}")
    bad = recon_ok(P); check("riconciliazione contabile", bad == [], str(bad))
    M = b.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2, storage_state=ctx.storage_state()).new_page(); M.on("pageerror", lambda e: errors.append(str(e)))
    M.goto(f"{BASE}/mercato"); M.wait_for_selector("text=Mercato NPC sperimentale", timeout=20000); M.wait_for_timeout(1500)
    shot(M, "mobile-mercato"); check("mobile: mercato senza overflow", overflow(M) <= 0, str(overflow(M)))
    check("nessun errore JavaScript", not errors, "; ".join(errors[:3]))
    b.close()
ok = sum(1 for _, x in results if x); print(f"\n{ok}/{len(results)} verifiche superate")
(OUT / "m13-results.json").write_text(json.dumps([{"check": n, "ok": x} for n, x in results], ensure_ascii=False, indent=1))
sys.exit(0 if ok == len(results) else 1)
