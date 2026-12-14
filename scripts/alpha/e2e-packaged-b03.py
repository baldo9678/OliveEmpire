"""
M12-B03 — Prodotti confezionati attraverso l'interfaccia sull'alpha sandbox (desktop 1440x900, mobile 390x844).
Modello: azienda integrata in olio (Nocellara, Castelvetrano) che compra olive agli NPC, molisce, imbottiglia e vende al
dettaglio nel proprio centro vendita diretta, con il riferimento al consumo SPERIMENTALE (DEC-251, solo alpha).
Installazioni della sede (affitto, FR, IM, inox) via API come investimento del giocatore; tutto il resto dall'interfaccia:
  acquisto NPC olive → molitura automatica → acquisto packaging (OE-068) → confezionamento da inox (OE-022) →
  costruzione del centro (OE-029) → trasferimento → prezzo → vendita al tick (bacino condiviso dei privati) → riscossione.
Verifiche: ricavi 4200, costo del venduto, crediti 1110 → 1000, massa dei lotti, riconciliazione, persistenza al ricarico.
Uso: python3 scripts/alpha/e2e-packaged-b03.py BASE OUT DATABASE_URL
"""
import sys, time, json, pathlib, uuid, re, subprocess
from playwright.sync_api import sync_playwright
BASE, OUT, DB = sys.argv[1], pathlib.Path(sys.argv[2]), sys.argv[3]; OUT.mkdir(parents=True, exist_ok=True)
results = []
def check(n, ok, d=""): results.append((n, bool(ok))); print(("PASS " if ok else "FAIL ") + n + (f" — {d}" if d and not ok else ""), flush=True)
def sql(q): return subprocess.run(["psql", DB, "-Atc", q], capture_output=True, text=True, check=True).stdout.strip()
def shot(p, n): p.wait_for_timeout(600); p.screenshot(path=str(OUT / f"b03-{n}.png"), full_page=True)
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
def row(p, t): return p.locator("tr", has_text=t).first
def acct(cid, code): return float(sql(f"SELECT coalesce(balance,0) FROM accounts WHERE company_id = '{cid}' AND code = '{code}'") or 0)

with sync_playwright() as pw:
    b = pw.chromium.launch(); errors = []
    ctx = b.new_context(viewport={"width": 1440, "height": 900}); P = ctx.new_page(); P.on("pageerror", lambda e: errors.append(str(e)))
    email = f"packb03{int(time.time()*1000)}@example.test"
    P.goto(f"{BASE}/dashboard"); P.wait_for_selector("text=Accedi")
    P.get_by_role("button", name="Non hai un account? Crea account").click()
    P.get_by_label("Nome").fill("Integrata Confezionati"); P.get_by_label("Email").fill(email); P.get_by_label("Password").fill("password-sicura-123")
    P.get_by_role("button", name="Crea account").last.click(); P.wait_for_function("() => location.pathname.endsWith('/onboarding/azienda')", timeout=20000)
    P.get_by_label("Nome dell’azienda").fill(f"Oleificio Belice {uuid.uuid4().hex[:4]}"); P.get_by_role("button", name="Continua").click(); P.get_by_role("button", name="Crea azienda").click()
    P.wait_for_function("() => location.pathname.endsWith('/onboarding/distretto')", timeout=20000); P.wait_for_selector("text=Castelvetrano")
    P.get_by_role("radio", name=re.compile("Castelvetrano")).first.click(); P.get_by_role("radio", name="Tradizionale").first.click()
    P.get_by_role("button", name="Conferma la scelta").click(); P.get_by_role("button", name="Conferma scelta").click()
    P.wait_for_function("() => location.pathname.endsWith('/onboarding/tutorial')", timeout=20000); P.get_by_role("button", name="Salta tutorial").click()
    P.wait_for_function("() => location.pathname.endsWith('/dashboard')", timeout=20000)
    cid = sql(f"SELECT m.company_id FROM users u JOIN company_members m ON m.user_id = u.id WHERE u.email = lower('{email}')")
    st, r = api(P, "POST", "/industry/sites/rent", {"districtId": "IT-NOCELLARA-01", "level": 1}); site = r["siteId"]
    for path, body in [("machines", {"family": "FR", "level": 1}), ("machines", {"family": "IM", "level": 1}), ("tanks", {"kind": "inox", "level": 1}), ("tanks", {"kind": "inox", "level": 1})]:
        st2, r2 = api(P, "POST", f"/industry/sites/{site}/{path}", body); check(f"sede: {path} {body.get('family', body.get('kind'))}", st2 == 201, str(r2)[:150])
    # 1. centro vendita (12 h) e packaging ordinati subito dall'interfaccia
    P.goto(f"{BASE}/commerciale/retail"); P.wait_for_selector("text=Apri un centro vendita", timeout=20000)
    row(P, "IT-NOCELLARA-01").get_by_role("button", name=re.compile("^Avvia")).click(); P.wait_for_selector("text=Costruzione avviata", timeout=20000)
    check("centro vendita in costruzione (liquidità prenotata)", sql(f"SELECT status FROM com_retail_centers WHERE company_id = '{cid}'") == "building")
    P.goto(f"{BASE}/magazzino"); P.wait_for_selector("text=Acquista packaging", timeout=20000)
    for sku, n in (("PK06", "600"), ("carton", "100"), ("pallet", "1")):
        P.get_by_role("button", name="Acquista packaging").click(); P.wait_for_selector("text=Acquisto packaging")
        dialog(P).get_by_label("Materiale").select_option(sku); dialog(P).get_by_label("Unità").fill(n)
        dialog(P).get_by_role("button", name="Calcola preventivo").click(); P.wait_for_selector("text=/Sconto quantità/")
        dialog(P).get_by_role("button", name="Acquista").click(); P.wait_for_selector("text=Ordine registrato", timeout=15000); dialog(P).get_by_role("button", name="Chiudi").click(); P.wait_for_timeout(300)
    # 2. olive agli NPC nella finestra da olio, molitura automatica
    advance_to_h(P, 121)
    P.goto(f"{BASE}/mercato"); P.wait_for_selector("text=Mercato NPC sperimentale", timeout=20000)
    P.locator("tr").filter(has_text="Olive da olio").filter(has=P.get_by_role("button", name="Compra")).first.get_by_role("button", name="Compra").click(); d = dialog(P); d.wait_for()
    d.get_by_label("Quantità (kg)").fill("5000"); d.get_by_role("button", name="Calcola preventivo").click(); P.wait_for_timeout(1500)
    d.get_by_role("button", name="Conferma").click(); P.wait_for_selector("text=Acquisto registrato", timeout=30000)
    for _ in range(12):
        if float(sql(f"SELECT coalesce(sum(l.quantity),0) FROM inventory_lots l JOIN storage_locations s ON s.id = l.location_id WHERE l.company_id = '{cid}' AND l.product_code = 'OIL' AND s.type = 'inox_tank' AND l.status = 'available'")) > 0: break
        advance(P, "hour")
    oil_l = float(sql(f"SELECT coalesce(sum(quantity),0) FROM inventory_lots l JOIN storage_locations s ON s.id = l.location_id WHERE l.company_id = '{cid}' AND l.product_code = 'OIL' AND s.type = 'inox_tank' AND l.status = 'available'"))
    check("olio prodotto in inox dalla molitura automatica", oil_l > 500, str(oil_l))
    # 3. confezionamento dall'inox (OE-022)
    P.goto(f"{BASE}/magazzino"); P.wait_for_selector("text=Lotti (ordine FIFO)", timeout=20000)
    check("packaging consegnato in magazzino", P.get_by_text("Packaging · PK06").count() >= 1)
    P.locator("tr", has_text="Olio · ").filter(has=P.get_by_role("button", name="Confeziona")).first.get_by_role("button", name="Confeziona").click(); P.wait_for_selector("text=Lotto, formato e distinta reale")
    dialog(P).get_by_label("Formato").select_option("PK06"); dialog(P).get_by_label("Confezioni").fill("500")
    dialog(P).get_by_role("button", name="Calcola preventivo").click(); P.wait_for_selector("text=/Peso( convenzionale)?: contenuto/", timeout=15000)
    shot(P, "desktop-confezionamento")
    dialog(P).get_by_role("button", name="Autorizza produzione").click(); P.wait_for_selector("text=Confezionamento avviato", timeout=15000); dialog(P).get_by_role("button", name="Chiudi").click()
    for _ in range(12):
        if sql(f"SELECT count(*) FROM inventory_lots WHERE company_id = '{cid}' AND attributes->>'reference' = 'Nocellara|IM|olio GDO|IM|PK06' AND status = 'available'") != "0": break
        advance(P, "hour")
    units = int(float(sql(f"SELECT coalesce(sum(quantity),0) FROM inventory_lots WHERE company_id = '{cid}' AND attributes->>'reference' = 'Nocellara|IM|olio GDO|IM|PK06' AND status = 'available'")))
    check("500 bottiglie da 1 L in magazzino", units == 500, str(units))
    # 4. centro attivo: trasferimento, riferimento sperimentale e prezzo
    advance_to_h(P, state(P)["elapsedH"] + 1)
    P.goto(f"{BASE}/commerciale/retail"); P.wait_for_selector("text=Trasferisci al centro", timeout=30000)
    P.get_by_label("Confezioni da trasferire").fill("500"); P.get_by_role("button", name="Trasferisci al centro").click(); P.wait_for_selector("text=Merce trasferita al centro", timeout=15000)
    P.wait_for_selector("text=Riferimento al consumo", timeout=15000)
    check("riferimento al consumo sperimentale mostrato con scomposizione di C_ref", P.get_by_text("Vendita al tick attiva (riferimento sperimentale)").count() == 1 and P.get_by_text(re.compile(r"= \d+,\d\d €")).count() >= 1)
    shot(P, "desktop-centro-riferimento")
    P.locator('input[aria-label^="Prezzo "]').first.fill("19,50"); P.locator('tr').filter(has=P.locator('input[aria-label^="Prezzo "]')).first.get_by_role("button", name="Salva").click(); P.wait_for_selector("text=Prezzo salvato", timeout=15000)
    # 5. vendita al tick (bacino dei privati), riscossione
    rev0 = acct(cid, "4200")
    for _ in range(6): advance(P, "hour")
    sold = int(float(sql(f"SELECT coalesce(sum(s.units),0) FROM com_retail_sales s JOIN com_retail_centers c ON c.id = s.center_id WHERE c.company_id = '{cid}'")))
    check("vendite al tick registrate (ricavo 4200 e costo del venduto)", sold > 0 and abs(acct(cid, "4200") - rev0) > 0 and abs(acct(cid, "5000")) > 0, f"pz {sold}")
    P.goto(f"{BASE}/commerciale/retail"); P.wait_for_selector("text=Riscuoti incassi", timeout=20000)
    unc = acct(cid, "1110"); cash0 = acct(cid, "1000")
    P.get_by_role("button", name="Riscuoti incassi").click(); P.wait_for_selector("text=Incassi riscossi", timeout=15000)
    check("riscossione 1110 → 1000 senza secondo ricavo", abs(acct(cid, "1110")) < 0.005 and abs(acct(cid, "1000") - cash0 - unc) < 0.01, f"1110 {unc}")
    shot(P, "desktop-centro-vendite")
    left = int(float(sql(f"SELECT coalesce(sum(l.quantity),0) FROM inventory_lots l JOIN com_retail_centers c ON c.location_id = l.location_id WHERE c.company_id = '{cid}' AND l.status = 'available'")))
    check("massa: confezioni vendute + rimaste nel centro = trasferite", sold + left == 500, f"{sold} + {left}")
    P.reload(); P.wait_for_selector("text=Venduto", timeout=20000)
    check("persistenza al ricarico (venduto mostrato)", P.get_by_text(re.compile(rf"{sold} pz|{sold:,} pz".replace(",", "."))).count() >= 1)
    bad = [c for c in api(P, "GET", "/finance/reconciliation")[1]["checks"] if not c["ok"]]; check("riconciliazione contabile", bad == [], str(bad))
    M = b.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2, storage_state=ctx.storage_state()).new_page(); M.on("pageerror", lambda e: errors.append(str(e)))
    M.goto(f"{BASE}/commerciale/retail"); M.wait_for_selector("text=Riscuoti incassi", timeout=20000); M.wait_for_timeout(1000)
    shot(M, "mobile-centro"); check("mobile: centro vendita senza overflow", overflow(M) <= 0, str(overflow(M)))
    check("nessun errore JavaScript", not errors, "; ".join(errors[:3]))
    b.close()
ok = sum(1 for _, x in results if x); print(f"\n{ok}/{len(results)} verifiche superate")
(OUT / "b03-results.json").write_text(json.dumps([{"check": n, "ok": x} for n, x in results], ensure_ascii=False, indent=1))
sys.exit(0 if ok == len(results) else 1)
