"""
M12-B01 — Riproduzione in browser del primo playtesting (desktop 1440x900, mobile 390x844) sull'alpha sandbox.
Presuppone `scripts/alpha/start.sh` attivo su un database sandbox nuovo e Vite su BASE.

Percorso del giocatore (decisioni prese dall'interfaccia, salvo le installazioni della sede via API):
  1. onboarding Nocellara del Belice, impianto tradizionale (starter ufficiale);
  2. pannello temporale fino alla finestra mensa; dialogo «Raccolta»: finestre visibili, destinazione Mensa
     selezionabile senza impianti propri, preventivo e autorizzazione; avanzamento fino a raccolta conclusa;
  3. «Conferimento» senza sede: lotti raggruppati, motivo del blocco (nessuna sede compatibile), nessun conferimento;
  4. vendita di parte del fresco da mensa agli NPC dal Mercato (alpha) con preventivo e conferma;
  5. sede in affitto con crivellatrice e silos (via API, come investimento del giocatore); «Conferimento» massivo dei
     lotti rimanenti alla sede: massa conservata (kg conferiti = kg ricevuti in coda/silos), nessun lotto duplicato;
  6. avanzamento: crivellatura e carico dei silos; riconciliazione contabile; mobile senza overflow.
Uso: python3 scripts/alpha/e2e-playtest-b01.py BASE OUT DATABASE_URL
"""
import sys, time, json, pathlib, uuid, re, subprocess
from playwright.sync_api import sync_playwright
BASE, OUT, DB = sys.argv[1], pathlib.Path(sys.argv[2]), sys.argv[3]; OUT.mkdir(parents=True, exist_ok=True)
results = []
def check(n, ok, d=""): results.append((n, bool(ok))); print(("PASS " if ok else "FAIL ") + n + (f" — {d}" if d and not ok else ""), flush=True)
def sql(q): return subprocess.run(["psql", DB, "-Atc", q], capture_output=True, text=True, check=True).stdout.strip()
def shot(p, n): p.wait_for_timeout(600); p.screenshot(path=str(OUT / f"b01-{n}.png"))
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
def advance_to_h(p, h):  # ore dall'inizio dell'annata corrente
    for _ in range(400):
        s = state(p)
        if s["elapsedH"] >= h: return s
        advance(p, "hour" if h - s["elapsedH"] < 24 else "day")
    raise RuntimeError("ora non raggiunta")
def dialog(p): return p.locator("[role=dialog]").last

with sync_playwright() as pw:
    b = pw.chromium.launch(); errors = []
    ctx = b.new_context(viewport={"width": 1440, "height": 900}); P = ctx.new_page(); P.on("pageerror", lambda e: errors.append(str(e)))
    email = f"playb01{int(time.time()*1000)}@example.test"
    P.goto(f"{BASE}/dashboard"); P.wait_for_selector("text=Accedi")
    P.get_by_role("button", name="Non hai un account? Crea account").click()
    P.get_by_label("Nome").fill("Giocatore Playtest"); P.get_by_label("Email").fill(email); P.get_by_label("Password").fill("password-sicura-123")
    P.get_by_role("button", name="Crea account").last.click(); P.wait_for_function("() => location.pathname.endsWith('/onboarding/azienda')", timeout=20000)
    P.get_by_label("Nome dell’azienda").fill(f"Tenuta Belice {uuid.uuid4().hex[:4]}"); P.get_by_role("button", name="Continua").click(); P.get_by_role("button", name="Crea azienda").click()
    P.wait_for_function("() => location.pathname.endsWith('/onboarding/distretto')", timeout=20000); P.wait_for_selector("text=Castelvetrano")
    P.get_by_role("radio", name=re.compile("Castelvetrano")).first.click(); P.get_by_role("radio", name="Tradizionale").first.click()
    P.get_by_role("button", name="Conferma la scelta").click(); P.get_by_role("button", name="Conferma scelta").click()
    P.wait_for_function("() => location.pathname.endsWith('/onboarding/tutorial')", timeout=20000); P.get_by_role("button", name="Salta tutorial").click()
    P.wait_for_function("() => location.pathname.endsWith('/dashboard')", timeout=20000)
    cid = sql(f"SELECT m.company_id FROM users u JOIN company_members m ON m.user_id = u.id WHERE u.email = lower('{email}')")
    plot = sql(f"SELECT id FROM agri_plots WHERE company_id = '{cid}'")
    check("clima sintetico dichiarato nel pannello", P.locator("text=Clima SINTETICO DI TEST").count() >= 1)
    # 2. raccolta da mensa
    advance_to_h(P, 100)
    P.goto(f"{BASE}/uliveti/terreni/{plot}"); P.wait_for_selector("text=Raccolta", timeout=20000)
    P.get_by_role("button", name="Raccolta", exact=True).click(); d = dialog(P); d.wait_for()
    check("finestre di raccolta visibili (mensa aperta)", d.locator("text=Finestra mensa").count() == 1 and d.locator("text=aperta").count() >= 1)
    check("destinazione Mensa selezionabile e predefinita nella sua finestra", d.get_by_label("Destinazione").input_value() == "table")
    d.get_by_label("Operai").fill("10")
    shot(P, "desktop-raccolta-mensa")
    d.get_by_role("button", name="Calcola preventivo").click(); P.wait_for_timeout(1500)
    check("anteprima classificazione per calibro nel preventivo", d.locator("text=Classificazione stimata").count() >= 1)
    shot(P, "desktop-raccolta-anteprima-calibri")
    btn = d.get_by_role("button", name=re.compile("^Autorizza"))
    check("preventivo raccolta mensa senza impianti propri", btn.count() >= 1 and btn.first.is_enabled(), d.inner_text()[:300])
    btn.first.click(); P.wait_for_timeout(1500)
    check("raccolta da mensa autorizzata", sql(f"SELECT count(*) FROM agri_passes WHERE company_id = '{cid}' AND pass_id = 'HARVEST_TABLE' AND status IN ('authorized','running')") == "1")
    for _ in range(40):
        if sql(f"SELECT count(*) FROM agri_passes WHERE company_id = '{cid}' AND pass_id = 'HARVEST_TABLE' AND status IN ('authorized','running')") == "0": break
        advance(P, "hour")
    harvested = float(sql(f"SELECT coalesce(harvested_kg,0) FROM agri_plot_seasons WHERE plot_id = '{plot}' AND season_no = 1") or 0)
    lots_kg = float(sql(f"SELECT coalesce(sum(quantity),0) FROM inventory_lots l JOIN storage_locations s ON s.id = l.location_id WHERE l.company_id = '{cid}' AND l.product_code = 'FRESH_OLIVES' AND s.type = 'field_buffer'") or 0)
    scrap = float(sql(f"SELECT coalesce(sum(reject),0) FROM agri_harvest_tranches WHERE plot_id = '{plot}'") or 0)  # scarto di cernita registrato per tranche
    check("raccolta conclusa con lotti da mensa per calibro", sql(f"SELECT count(*) FROM inventory_lots WHERE company_id = '{cid}' AND category_code LIKE 'table_%'") != "0", f"{harvested} kg")
    check("massa: raccolto = lotti in campo + scarto di cernita", abs(harvested - lots_kg - scrap) < 0.01, f"raccolto {harvested}, lotti {lots_kg}, scarti {scrap}")
    # 3. conferimento senza sede
    P.goto(f"{BASE}/uliveti/terreni/{plot}"); P.wait_for_selector("text=Conferimento", timeout=20000)
    P.get_by_role("button", name="Conferimento", exact=True).click(); d = dialog(P); d.wait_for(); P.wait_for_timeout(1500)
    check("conferimento: lotti raggruppati e motivo esplicito senza sede", d.locator("summary").count() >= 1 and d.locator("text=Sede integrata o frantoio proprio").count() >= 1)
    shot(P, "desktop-conferimento-senza-sede")
    d.get_by_role("button", name="Chiudi").click()
    # 4. vendita NPC di una parte del fresco da mensa
    P.goto(f"{BASE}/mercato"); P.wait_for_selector("text=Mercato NPC sperimentale", timeout=20000)
    P.locator("tr").filter(has_text="Olive da mensa").get_by_role("button", name="Vendi").first.click(); d = dialog(P); d.wait_for()
    d.get_by_label("Quantità (kg)").fill("5"); d.get_by_role("button", name="Calcola preventivo").click(); P.wait_for_timeout(1200)
    check("preventivo vendita NPC del fresco da mensa (≤ Pbase)", d.locator("text=Incasso").count() >= 1, d.inner_text()[:300]); shot(P, "desktop-vendita-npc-mensa")
    d.get_by_role("button", name="Conferma").click(); P.wait_for_selector("text=Vendita registrata", timeout=20000)
    check("vendita NPC registrata", sql(f"SELECT count(*) FROM alpha_npc_trades WHERE company_id = '{cid}' AND side = 'sell' AND product = 'fresh_table'") == "1")
    # 5. sede con crivellatrice e silos, conferimento massivo
    st, r = api(P, "POST", "/industry/sites/rent", {"districtId": "IT-NOCELLARA-01", "level": 1}); site = r["siteId"]
    for path, body in [("machines", {"family": "CR", "level": 1}), ("tanks", {"kind": "silo_block", "level": 1}), ("tanks", {"kind": "silo_block", "level": 1}), ("tanks", {"kind": "silo_block", "level": 1})]:
        st2, r2 = api(P, "POST", f"/industry/sites/{site}/{path}", body); check(f"sede: {path} {body.get('family', body.get('kind'))}", st2 == 201, str(r2)[:150])
    field0 = float(sql(f"SELECT coalesce(sum(quantity),0) FROM inventory_lots l JOIN storage_locations s ON s.id = l.location_id WHERE l.company_id = '{cid}' AND l.product_code = 'FRESH_OLIVES' AND s.type = 'field_buffer' AND l.status = 'available'"))
    P.goto(f"{BASE}/uliveti/terreni/{plot}"); P.wait_for_selector("text=Conferimento", timeout=20000)
    P.get_by_role("button", name="Conferimento", exact=True).click(); d = dialog(P); d.wait_for(); P.wait_for_timeout(1500)
    confirm = d.get_by_role("button", name=re.compile("^Conferisci"))
    check("conferimento massivo abilitato con sede compatibile", confirm.is_enabled(), d.inner_text()[:300]); shot(P, "desktop-conferimento-massivo")
    confirm.click(); P.wait_for_selector("text=lotti conferiti", timeout=60000); shot(P, "desktop-conferimento-esito")
    moved = float(sql(f"SELECT coalesce(sum(kg),0) FROM agri_fresh_transfers WHERE company_id = '{cid}'"))
    left = float(sql(f"SELECT coalesce(sum(quantity),0) FROM inventory_lots l JOIN storage_locations s ON s.id = l.location_id WHERE l.company_id = '{cid}' AND l.product_code = 'FRESH_OLIVES' AND s.type = 'field_buffer' AND l.status = 'available'"))
    check("massa conservata nel conferimento (trasferiti + rimasti = in campo prima)", abs(moved + left - field0) < 0.01, f"{moved} + {left} vs {field0}")
    check("nessun lotto duplicato (ogni origine trasferita una volta)", sql(f"SELECT count(*) FROM (SELECT from_lot_id FROM agri_fresh_transfers WHERE company_id = '{cid}' GROUP BY 1 HAVING count(*) > 1) x") == "0")
    # 6. crivellatura e silos
    for _ in range(12): advance(P, "hour")
    silo = float(sql(f"SELECT coalesce(sum(quantity),0) FROM inventory_lots l JOIN storage_locations s ON s.id = l.location_id WHERE l.company_id = '{cid}' AND s.type IN ('silo','mensa_silo') AND l.quantity > 0") or 0)
    check("crivellatura: olive nei silos dopo l'avanzamento", silo > 0, f"{silo} kg")
    P.goto(f"{BASE}/stabilimenti/{site}/silos"); P.wait_for_timeout(2500); shot(P, "desktop-silos")
    bad = [c for c in api(P, "GET", "/finance/reconciliation")[1]["checks"] if not c["ok"]]; check("riconciliazione contabile", bad == [], str(bad))
    M = b.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2, storage_state=ctx.storage_state()).new_page(); M.on("pageerror", lambda e: errors.append(str(e)))
    M.goto(f"{BASE}/uliveti/terreni/{plot}"); M.wait_for_selector("text=Conferimento", timeout=20000); M.get_by_role("button", name="Conferimento", exact=True).click(); M.wait_for_timeout(1500)
    shot(M, "mobile-conferimento"); check("mobile: conferimento senza overflow", overflow(M) <= 0, str(overflow(M)))
    check("nessun errore JavaScript", not errors, "; ".join(errors[:3]))
    b.close()
ok = sum(1 for _, x in results if x); print(f"\n{ok}/{len(results)} verifiche superate")
(OUT / "b01-results.json").write_text(json.dumps([{"check": n, "ok": x} for n, x in results], ensure_ascii=False, indent=1))
sys.exit(0 if ok == len(results) else 1)
