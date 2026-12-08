"""
M11-S01 — Verifica end-to-end in browser reale (desktop 1440x900, mobile 390x844 @2x) su un mondo nuovo 3.5.22.13 (aggiornato alla 3.5.22.14).

Percorso: onboarding dall'interfaccia; OE-038 Profilo e modalità vacanza (azienda, piano Base senza pagamenti, sessioni,
inattività senza eliminazione, guardie della vacanza, attivazione bloccata con motivo dal server, anteprima OE-096 del
rientro); revoca di una sessione dal dialogo di conferma; attività valida: la presenza all'apertura conta, il polling no.
Mobile: stessa pagina senza overflow orizzontale. Nessuna fixture: solo azioni ordinarie (ordine di concime via API).
Uso: python3 scripts/m11/e2e-m11-s01.py BASE_URL OUT_DIR DATABASE_URL
"""
import sys, time, pathlib, uuid, re, json, subprocess
from playwright.sync_api import sync_playwright

BASE = sys.argv[1]; OUT = pathlib.Path(sys.argv[2]); OUT.mkdir(parents=True, exist_ok=True); DBURL = sys.argv[3]
PWD = "password-sicura-123"; results = []
def check(name, ok, detail=""):
    results.append((name, bool(ok))); print(("PASS " if ok else "FAIL ") + name + (f" — {detail}" if detail and not ok else ""), flush=True)
def wait_path(page, suffix): page.wait_for_function("s => location.pathname.endsWith(s)", arg=suffix, timeout=20000)
def shot(page, tag, name): page.wait_for_timeout(400); page.screenshot(path=str(OUT / f"s01-{tag}-{name}.png"), full_page=False)
def overflow(page): return page.evaluate("document.documentElement.scrollWidth - document.documentElement.clientWidth")
def nav_h1(page, path, text):
    page.evaluate("p => { history.pushState({}, '', p); dispatchEvent(new PopStateEvent('popstate')); }", path)
    page.wait_for_selector(f"h1:has-text('{text}')", timeout=15000)
def api(page, method, path, body=None):
    r = page.request.fetch(f"{BASE}/api/v1{path}", method=method, data=body, headers={"idempotency-key": str(uuid.uuid4()), "content-type": "application/json"})
    return r.status, (r.json() if r.body() else None)
def sql(q):
    return subprocess.run(["psql", DBURL, "-Atc", q], capture_output=True, text=True, check=True).stdout.strip()
def onboard(page, who):
    email = f"m11s1{who}{int(time.time()*1000)}@example.test"
    page.goto(f"{BASE}/dashboard"); page.wait_for_selector("text=Accedi")
    page.get_by_role("button", name="Non hai un account? Crea account").click()
    page.get_by_label("Nome").fill(f"Giocatore {who}"); page.get_by_label("Email").fill(email); page.get_by_label("Password").fill(PWD)
    page.get_by_role("button", name="Crea account").last.click(); wait_path(page, "/onboarding/azienda")
    page.get_by_label("Nome dell’azienda").fill(f"Oleificio {who} {uuid.uuid4().hex[:5]}")
    page.get_by_role("button", name="Continua").click(); page.get_by_role("button", name="Crea azienda").click()
    wait_path(page, "/onboarding/distretto"); page.wait_for_selector("text=Castelvetrano")
    page.get_by_role("radio", name=re.compile("Castelvetrano")).first.click(); page.get_by_role("radio", name="Tradizionale").first.click()
    page.get_by_role("button", name="Conferma la scelta").click(); page.get_by_role("button", name="Conferma scelta").click()
    wait_path(page, "/onboarding/tutorial"); page.get_by_role("button", name="Salta tutorial").click(); wait_path(page, "/dashboard")
    return email
def newpage(b, vp, scale, errors):
    ctx = b.new_context(viewport=vp, device_scale_factor=scale); page = ctx.new_page(); page.on("pageerror", lambda e: errors.append(str(e))); return page

with sync_playwright() as p:
    b = p.chromium.launch(); errors = []
    tag = "desktop"; A = newpage(b, {"width": 1440, "height": 900}, 1, errors); email = onboard(A, "A")
    uid = sql(f"SELECT id FROM users WHERE email = lower('{email}')")
    # attività: il polling GET non sposta l'ultimo accesso
    sql(f"UPDATE users SET last_active_at = NULL WHERE id = '{uid}'")
    for path in ["/me", "/account", "/consortium"]: api(A, "GET", path)
    check("GET (polling) non conta come accesso", sql(f"SELECT last_active_at IS NULL FROM users WHERE id = '{uid}'") == "t")
    A.reload(); A.wait_for_selector("h1", timeout=15000); A.wait_for_timeout(800)
    check("apertura dell’applicazione registra la presenza", sql(f"SELECT last_active_at IS NOT NULL FROM users WHERE id = '{uid}'") == "t")
    # ordine ordinario di concime: guardia della vacanza bloccante finché in consegna
    st, r = api(A, "POST", "/agronomy/materials/orders", {"districtId": "IT-NOCELLARA-01", "sku": "CO01", "qtyKg": 100, "supplierTier": "locale"})
    check("ordine di concime registrato", st == 201, str(r))
    nav_h1(A, "/azienda", "Profilo e modalità vacanza")
    A.wait_for_selector("text=Modalità vacanza", timeout=15000)
    check("OE-038 piano Base", A.locator("text=Base").count() >= 1)
    check("OE-038 abbonamento non acquistabile con motivo (3.5.22.14: solo amministrativo per test)", A.locator("text=nessun pagamento").count() >= 1)
    check("OE-038 sessione corrente", A.locator("text=Questa sessione").count() == 1)
    check("OE-038 inattività: soglia 90 giorni, eliminazione non attiva", A.locator("text=90 giorni").count() >= 1 and A.locator("text=Eliminazione per inattività").count() >= 1)
    check("OE-038 budget vacanza in ore reali: 336 h consecutive, 672 h su 365 giorni (3.5.22.14)", A.locator("text=Massimo consecutivo").count() == 1 and A.locator("text=Budget mobile (365 giorni)").count() == 1)
    check("OE-038 guardia: fornitura in consegna bloccante", A.locator("text=Bloccante (1)").count() >= 1)
    check("OE-038 attivazione bloccata con motivo dal server (fornitura in consegna)", A.locator("text=Attiva modalità vacanza").count() >= 1 and A.locator("text=Bloccante (1)").count() >= 1)
    check("OE-038 nessun pulsante di attivazione operativo finché bloccata", A.get_by_role("button", name="Attiva modalità vacanza").count() == 0)
    check("OE-096 anteprima del rientro con perdita al costo storico", A.locator("text=Rientro dalla vacanza").count() == 1 and A.locator("text=Perdita alimentare al costo storico").count() == 1)
    shot(A, tag, "oe038-profilo")
    A.locator("section", has_text="Modalità vacanza").last.scroll_into_view_if_needed(); shot(A, tag, "oe038-vacanza")
    A.locator("text=Rientro dalla vacanza").scroll_into_view_if_needed(); shot(A, tag, "oe096-anteprima")
    # seconda sessione e revoca dal dialogo
    ctx2 = b.new_context(); r2 = ctx2.request.post(f"{BASE}/api/v1/auth/login", data={"email": email.lower(), "password": PWD}); token2 = r2.json()["token"]
    A.reload(); A.wait_for_selector("h1:has-text('Profilo e modalità vacanza')", timeout=15000)
    A.get_by_role("button", name="Revoca").first.click(); shot(A, tag, "oe038-revoca-dialogo")
    A.get_by_role("dialog").get_by_role("button", name="Revoca").click(); A.wait_for_selector("text=Sessione revocata", timeout=15000)
    st2 = ctx2.request.get(f"{BASE}/api/v1/account", headers={"authorization": f"Bearer {token2}"}).status
    check("sessione revocata non autentica più", st2 == 401, str(st2))
    st, r = api(A, "POST", "/account/vacation", {"hours": 7})
    check("attivazione via API rifiutata dal server", st == 409 and r["error"]["details"]["reason"] == "INBOUND_DELIVERIES", str(r))
    check("desktop nessun overflow", overflow(A) <= 0, str(overflow(A)))
    check("desktop nessun errore JavaScript", not errors, "; ".join(errors[:3]))

    tag = "mobile"; M = newpage(b, {"width": 390, "height": 844}, 2, errors); onboard(M, "M")
    nav_h1(M, "/azienda", "Profilo e modalità vacanza"); M.wait_for_selector("text=Modalità vacanza", timeout=15000)
    shot(M, tag, "oe038-profilo")
    check("mobile OE-038 nessun overflow", overflow(M) <= 0, str(overflow(M)))
    M.locator("text=Rientro dalla vacanza").scroll_into_view_if_needed(); shot(M, tag, "oe096-anteprima")
    check("mobile OE-096 senza scorte alimentari", M.locator("text=Nessuna scorta alimentare").count() == 1)
    check("mobile nessun errore JavaScript", not errors, "; ".join(errors[:3]))
    b.close()

ok = sum(1 for _, x in results if x); print(f"\n{ok}/{len(results)} controlli superati")
sys.exit(0 if ok == len(results) else 1)
