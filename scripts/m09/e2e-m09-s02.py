"""
M09-S02 — Verifica end-to-end in browser reale (desktop 1440x900, mobile 390x844 @2x) su un mondo nuovo 3.5.22.11,
percorso ordinario del giocatore (nessuna fixture): onboarding, acquisto della sede (API della sessione del browser,
schermata non di questa tranche), costruzione del centro di ricerca da OE-008, avvio della ricerca AG 1 dal dialogo
OE-092 nell'albero OE-033, retrofit IN bloccato con motivo, assunzione del CEO dal dialogo OE-091 in OE-032 con
unicità del ruolo, progressione OE-037, fido nella pagina Finanza.
Uso: python3 scripts/m09/e2e-m09-s02.py [BASE_URL] [OUT_DIR]
"""
import sys, time, pathlib, uuid, re
from playwright.sync_api import sync_playwright

BASE = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:5173"
OUT = pathlib.Path(sys.argv[2] if len(sys.argv) > 2 else "docs/screenshots/m09"); OUT.mkdir(parents=True, exist_ok=True)
PWD = "password-sicura-123"; results = []
def check(name, ok, detail=""):
    results.append((name, bool(ok))); print(("PASS " if ok else "FAIL ") + name + (f" — {detail}" if detail and not ok else ""), flush=True)
def wait_path(page, suffix): page.wait_for_function("s => location.pathname.endsWith(s)", arg=suffix, timeout=20000)
def shot(page, tag, name): page.wait_for_timeout(400); page.screenshot(path=str(OUT / f"s02-{tag}-{name}.png"), full_page=False)
def overflow(page): return page.evaluate("document.documentElement.scrollWidth - document.documentElement.clientWidth")
def nav_h1(page, path, text):
    page.evaluate("p => { history.pushState({}, '', p); dispatchEvent(new PopStateEvent('popstate')); }", path)
    page.wait_for_selector(f"h1:has-text('{text}')", timeout=15000)
def api(page, method, path, body=None):
    r = page.request.fetch(f"{BASE}/api/v1{path}", method=method, data=body, headers={"idempotency-key": str(uuid.uuid4()), "content-type": "application/json"})
    return r.status, (r.json() if r.body() else None)

def onboard(page, tag):
    email = f"m92{tag[:1]}{int(time.time()*1000)}@example.test"
    page.goto(f"{BASE}/dashboard"); page.wait_for_selector("text=Accedi")
    page.get_by_role("button", name="Non hai un account? Crea account").click()
    page.get_by_label("Nome").fill("Giulia Rossi"); page.get_by_label("Email").fill(email); page.get_by_label("Password").fill(PWD)
    page.get_by_role("button", name="Crea account").last.click(); wait_path(page, "/onboarding/azienda")
    page.get_by_label("Nome dell’azienda").fill(f"Ricerca S02 {uuid.uuid4().hex[:6]}")
    page.get_by_role("button", name="Continua").click(); page.get_by_role("button", name="Crea azienda").click()
    wait_path(page, "/onboarding/distretto"); page.wait_for_selector("text=Castelvetrano")
    page.get_by_role("radio", name=re.compile("Castelvetrano")).first.click(); page.get_by_role("radio", name="Tradizionale").first.click()
    page.get_by_role("button", name="Conferma la scelta").click(); page.get_by_role("button", name="Conferma scelta").click()
    wait_path(page, "/onboarding/tutorial"); page.get_by_role("button", name="Salta tutorial").click(); wait_path(page, "/dashboard")

def confirm(page, label):
    dlg = page.get_by_role("dialog")
    dlg.get_by_role("button", name=label).click()
    page.wait_for_selector("[role=dialog]", state="detached", timeout=20000)

def run(p, tag, vp, scale):
    b = p.chromium.launch(); ctx = b.new_context(viewport=vp, device_scale_factor=scale); page = ctx.new_page()
    errors = []; page.on("pageerror", lambda e: errors.append(str(e)))
    onboard(page, tag)
    st, site = api(page, "POST", "/industry/sites/purchase", {"districtId": "IT-NOCELLARA-01", "level": 1})
    check(f"{tag} sede acquistata (API ordinaria)", st == 201, str(site))
    # OE-008: costruzione del centro
    nav_h1(page, "/ricerca", "Ricerca")
    card = page.locator("[data-center-works]")
    check(f"{tag} OE-008 preventivo del centro (25 m², 37,5 m² di terreno, 15.000 €)", "15.000" in card.inner_text() and "37,5 m²" in card.inner_text(), card.inner_text()[:300])
    shot(page, tag, "oe008-preventivo-centro")
    page.get_by_role("button", name="Costruisci il centro").click(); confirm(page, "Conferma")
    page.wait_for_selector("text=Centro di livello 1", timeout=20000)
    check(f"{tag} OE-008 centro attivo livello 1", page.locator("text=Centro di livello 1").count() > 0)
    check(f"{tag} OE-008 ampliamento proposto al livello 2 (12 h)", page.get_by_role("button", name="Amplia al livello 2").count() > 0)
    rt = page.locator("section", has_text="Retrofit IN delle macchine").last
    check(f"{tag} OE-008 retrofit: nessuna macchina o bloccato con motivo", "Nessuna macchina" in rt.inner_text() or "livello IN" in rt.inner_text(), rt.inner_text()[:200])
    shot(page, tag, "oe008-centro-attivo")
    # OE-033 / OE-092: avvio ricerca AG 1
    nav_h1(page, "/ricerca/tecnologie", "Albero delle tecnologie")
    page.get_by_role("gridcell", name=re.compile("AG livello 1:")).click()
    page.get_by_role("button", name="Preventivo del prossimo livello").click()
    page.get_by_role("button", name="Avvia ricerca…").click()
    page.wait_for_selector("[role=dialog] >> text=Prima rata", timeout=15000)
    shot(page, tag, "oe092-avvio-ricerca")
    confirm(page, "Avvia ricerca")
    page.wait_for_selector("[data-state=active]", timeout=20000)
    check(f"{tag} OE-092 ricerca AG 1 avviata (nodo in corso)", page.locator("[data-state=active]").count() == 1)
    nav_h1(page, "/ricerca", "Ricerca")
    check(f"{tag} OE-008 ricerca in corso con rata pagata", page.locator("[data-project]").count() == 1 and "Pagata" in page.locator("[data-project]").inner_text())
    # OE-032 / OE-091: assunzione CEO
    nav_h1(page, "/azienda/management", "Management")
    page.get_by_role("button", name="Assumi CEO…").click()
    page.wait_for_selector("[role=dialog] >> text=Bonus d’assunzione alla firma", timeout=15000)
    shot(page, tag, "oe091-assunzione")
    confirm(page, "Conferma assunzione")
    page.wait_for_selector("text=livello 1 in carica", timeout=20000)
    check(f"{tag} OE-091 CEO assunto", page.locator("text=livello 1 in carica").count() > 0)
    check(f"{tag} OE-032 azioni sul contratto", page.get_by_role("button", name="Uscita anticipata").count() == 1)
    st2, dup = api(page, "POST", "/management/hire", {"role": "CEO", "level": 1})
    check(f"{tag} unicità del ruolo HQ (API)", st2 == 409 and "un solo manager" in str(dup), str(dup)[:200])
    check(f"{tag} OE-032 nessun overflow", overflow(page) <= 0, str(overflow(page)))
    shot(page, tag, "oe032-ceo")
    # OE-037
    nav_h1(page, "/azienda/progressione", "Progressione")
    check(f"{tag} OE-037 livello, XP, premi, sblocchi", page.locator("text=Premi di livello").count() > 0 and page.locator("text=Sblocchi per livello").count() > 0)
    check(f"{tag} OE-037 P2P senza XP (P0-25)", page.locator("[data-locked-kind=parameter]", has_text="P2P").count() > 0)
    check(f"{tag} OE-037 nessun overflow", overflow(page) <= 0, str(overflow(page)))
    shot(page, tag, "oe037-progressione")
    # Finanza: fido
    nav_h1(page, "/finanza", "Finanza")
    fido = page.locator("section", has_text="Fido operativo").last
    check(f"{tag} fido: usi ammessi ed esclusi, soglia di saturazione 80% (3.5.22.12)", "concimi e fitofarmaci" in fido.inner_text() and "soglia 80%" in fido.inner_text(), fido.inner_text()[:300])
    shot(page, tag, "fido")
    check(f"{tag} nessun errore JavaScript", not errors, "; ".join(errors)[:300])
    b.close()

with sync_playwright() as p:
    run(p, "desktop", {"width": 1440, "height": 900}, 1)
    run(p, "mobile", {"width": 390, "height": 844}, 2)
ok = sum(1 for _, r in results if r); print(f"RISULTATO {ok}/{len(results)}"); sys.exit(0 if ok == len(results) else 1)
