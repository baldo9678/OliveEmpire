"""
M09-S01 — Verifica end-to-end in browser reale (desktop 1440x900, mobile 390x844 @2x) su un mondo nuovo 3.5.22.10:
OE-008 Ricerca & Sviluppo (nessun centro; dalla 3.5.22.11 costruzione bloccata finché non c'è una sede di proprietà, catalogo del centro dal Balance, aree),
OE-033 Albero delle tecnologie (7×10 nodi, stati, dettaglio, prerequisito, preventivo con blocco motivato),
OE-032 Management (cinque ruoli, sei livelli, compatibilità HQ, assunzione bloccata M09-S02, costo amministrativo non addebitato).
Nessuna FIXTURE: percorso di produzione. Prerequisiti: database isolato migrato, mondo creato con scripts/m08/create-world.ts,
API su 4000 e Vite su 5173.
Uso: python3 scripts/m09/e2e-research-s01.py [BASE_URL] [OUT_DIR]
"""
import sys, time, pathlib, uuid, re
from playwright.sync_api import sync_playwright

BASE = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:5173"
OUT = pathlib.Path(sys.argv[2] if len(sys.argv) > 2 else "docs/screenshots/m09"); OUT.mkdir(parents=True, exist_ok=True)
PWD = "password-sicura-123"; results = []

def check(name, ok, detail=""):
    results.append((name, bool(ok))); print(("PASS " if ok else "FAIL ") + name + (f" — {detail}" if detail and not ok else ""), flush=True)
def wait_path(page, suffix): page.wait_for_function("s => location.pathname.endsWith(s)", arg=suffix, timeout=20000)
def shot(page, tag, name): page.wait_for_timeout(400); page.screenshot(path=str(OUT / f"{tag}-{name}.png"), full_page=False)
def overflow(page): return page.evaluate("document.documentElement.scrollWidth - document.documentElement.clientWidth")
def nav_h1(page, path, text):
    page.evaluate("p => { history.pushState({}, '', p); dispatchEvent(new PopStateEvent('popstate')); }", path)
    page.wait_for_selector(f"h1:has-text('{text}')", timeout=15000)

def onboard(page, tag):
    email = f"m9{tag[:1]}{int(time.time()*1000)}@example.test"
    page.goto(f"{BASE}/dashboard"); page.wait_for_selector("text=Accedi")
    page.get_by_role("button", name="Non hai un account? Crea account").click()
    page.get_by_label("Nome").fill("Giulia Rossi"); page.get_by_label("Email").fill(email); page.get_by_label("Password").fill(PWD)
    page.get_by_role("button", name="Crea account").last.click(); wait_path(page, "/onboarding/azienda")
    page.get_by_label("Nome dell’azienda").fill(f"Ricerca S01 {uuid.uuid4().hex[:6]}")
    page.get_by_role("button", name="Continua").click(); page.get_by_role("button", name="Crea azienda").click()
    wait_path(page, "/onboarding/distretto"); page.wait_for_selector("text=Castelvetrano")
    page.get_by_role("radio", name=re.compile("Castelvetrano")).first.click(); page.get_by_role("radio", name="Tradizionale").first.click()
    page.get_by_role("button", name="Conferma la scelta").click(); page.get_by_role("button", name="Conferma scelta").click()
    wait_path(page, "/onboarding/tutorial"); page.get_by_role("button", name="Salta tutorial").click(); wait_path(page, "/dashboard")

def run(p, tag, vp, scale):
    b = p.chromium.launch(); ctx = b.new_context(viewport=vp, device_scale_factor=scale); page = ctx.new_page()
    errors = []; page.on("pageerror", lambda e: errors.append(str(e)))
    onboard(page, tag)
    # OE-008
    nav_h1(page, "/ricerca", "Ricerca")
    check(f"{tag} OE-008 nessun centro", page.locator("text=Nessun centro di ricerca").count() > 0)
    check(f"{tag} OE-008 costruzione bloccata senza sede di proprietà (3.5.22.11)", page.locator("[data-locked-kind=resource]", has_text="sede di proprietà").count() > 0)
    cat = page.locator("table", has=page.locator("caption", has_text="Livelli del centro"))
    check(f"{tag} OE-008 catalogo centro dal Balance", cat.locator("tbody tr").count() == 5 and "75.000" in cat.inner_text() and "25 m²" in cat.inner_text() and "750 m²" in cat.inner_text(), cat.inner_text()[:200])
    areas = page.locator("table", has=page.locator("caption", has_text="prossimo livello per area"))
    check(f"{tag} OE-008 sette aree, livello 0, blocco motivato", areas.locator("tbody tr").count() == 7 and "centro di ricerca" in areas.inner_text().lower(), areas.inner_text()[:200])
    check(f"{tag} OE-008 nessuna ricerca in corso", page.locator("text=Nessuna ricerca in corso").count() > 0)
    check(f"{tag} OE-008 nessun overflow orizzontale", overflow(page) <= 0, str(overflow(page)))
    shot(page, tag, "oe008-ricerca")
    # OE-033
    nav_h1(page, "/ricerca/tecnologie", "Albero delle tecnologie")
    nodes = page.locator("[role=gridcell]")
    check(f"{tag} OE-033 7×10 nodi", nodes.count() == 70, str(nodes.count()))
    check(f"{tag} OE-033 L1 bloccati, L2+ richiedono il precedente", page.locator("[data-state=blocked]").count() == 7 and page.locator("[data-state=locked]").count() == 63)
    page.get_by_role("gridcell", name="AG livello 1: Bloccato").click()
    page.wait_for_selector("text=AG · Agronomia — livello 1")
    det = page.locator("section", has_text="AG · Agronomia — livello 1").last
    check(f"{tag} OE-033 dettaglio costo e rata", "5.000" in det.inner_text() and "per annata" in det.inner_text(), det.inner_text()[:200])
    check(f"{tag} OE-033 benefici solo al completamento", "Benefici solo al completamento" in det.inner_text())
    page.get_by_role("button", name="Preventivo del prossimo livello").click()
    page.wait_for_selector("text=Calendario delle rate (preventivo)")
    det = page.locator("section", has_text="AG · Agronomia — livello 1").last
    check(f"{tag} OE-033 preventivo con blocco motivato", det.locator("[data-locked-kind=parameter]").count() > 0)
    shot(page, tag, "oe033-albero-preventivo")
    page.get_by_role("gridcell", name=re.compile("BI livello 3")).click()
    page.wait_for_selector("text=BI · Biologia — livello 3")
    check(f"{tag} OE-033 prerequisito livello 2", page.locator("text=Richiede il livello 2 completato").count() > 0)
    check(f"{tag} OE-033 nessun overflow della pagina", overflow(page) <= 0, str(overflow(page)))
    # OE-032
    nav_h1(page, "/azienda/management", "Management")
    check(f"{tag} OE-032 cinque ruoli", page.get_by_role("tab").count() == 5)
    page.get_by_role("tab", name="COO").click()
    t = page.locator("table", has=page.locator("caption", has_text="Livelli COO"))
    txt = t.inner_text()
    check(f"{tag} OE-032 COO livello 2: 15.000 €, bonus 3.750 €, 6 annate", "15.000" in txt and "3.750" in txt and "6 / 1 annate" in txt, txt[:300])
    check(f"{tag} OE-032 sei livelli", t.locator("tbody tr").count() == 6)
    check(f"{tag} OE-032 assunzione bloccata senza HQ", page.locator("[data-locked-kind=resource]", has_text="HQ").count() > 0)
    check(f"{tag} OE-032 costo amministrativo addebitato alla chiusura", page.locator("text=Addebitato alla chiusura (5300)").count() > 0)
    check(f"{tag} OE-032 nessun overflow orizzontale", overflow(page) <= 0, str(overflow(page)))
    shot(page, tag, "oe032-management")
    check(f"{tag} nessun errore JavaScript", not errors, "; ".join(errors)[:300])
    b.close()

with sync_playwright() as p:
    run(p, "desktop", {"width": 1440, "height": 900}, 1)
    run(p, "mobile", {"width": 390, "height": 844}, 2)
ok = sum(1 for _, r in results if r); print(f"RISULTATO {ok}/{len(results)}"); sys.exit(0 if ok == len(results) else 1)
