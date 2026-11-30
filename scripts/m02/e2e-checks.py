"""
M02 — Verifiche end-to-end su stack locale isolato (API_ENGINE=3.5.22 + vite): guardie, routing/refresh/back,
overflow responsive su 7 larghezze + zoom 200%, navigazione desktop/mobile, landmark e tastiera.
Uscita: una riga PASS/FAIL per controllo; codice di uscita != 0 se almeno un FAIL.
"""
import sys, time, uuid, json
from playwright.sync_api import sync_playwright

BASE = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:5173"
results = []
def check(name, ok, detail=""):
    results.append((name, bool(ok)))
    print(("PASS" if ok else "FAIL"), name, detail)

def api(ctx, method, path, body=None):
    r = ctx.request.fetch(f"{BASE}/api/v1{path}", method=method, data=json.dumps(body) if body is not None else None,
                          headers={"content-type": "application/json"} if body is not None else None)
    return r.status, (r.json() if r.body() else None)

def path(page): return page.evaluate("location.pathname + location.search")

with sync_playwright() as p:
    b = p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
    ctx = b.new_context(viewport={"width": 1440, "height": 900})
    page = ctx.new_page()

    # --- non autenticato: tutte le route private reindirizzano al login con ripristino
    page.goto(f"{BASE}/finanza"); page.wait_for_selector("text=Accedi")
    check("non autenticato -> /login?next=/finanza", path(page) == "/login?next=%2Ffinanza", path(page))
    st, _ = api(ctx, "GET", "/dashboard"); check("API dashboard senza sessione = 401", st == 401, st)

    # --- registrazione via API (stessa sessione del browser), poi guardie di onboarding
    email = f"e2e{uuid.uuid4().hex[:8]}@example.test"
    st, _ = api(ctx, "POST", "/auth/register", {"email": email, "password": "password-sicura-123", "displayName": "E2E Test", "timezone": "Europe/Rome"})
    check("registrazione", st == 201, st)
    page.goto(f"{BASE}/dashboard"); page.wait_for_function("location.pathname.endsWith('/onboarding/azienda')")
    check("senza azienda: /dashboard -> /onboarding/azienda", True)
    page.goto(f"{BASE}/onboarding/distretto"); page.wait_for_function("location.pathname.endsWith('/onboarding/azienda')")
    check("senza azienda: /onboarding/distretto -> /onboarding/azienda", True)
    st, c = api(ctx, "POST", "/companies", {"name": f"E2E Azienda {uuid.uuid4().hex[:5]}"}); check("azienda creata", st == 201, st)
    page.goto(f"{BASE}/dashboard"); page.wait_for_function("location.pathname.endsWith('/onboarding/distretto')")
    check("starter non scelto: /dashboard -> /onboarding/distretto", True)
    st, _ = api(ctx, "POST", "/onboarding/starter", {"districtId": "IT-NOCELLARA-01", "cultivar": "Nocellara", "tech": "T"}); check("starter scelto", st == 201, st)
    page.goto(f"{BASE}/dashboard"); page.wait_for_function("location.pathname.endsWith('/onboarding/tutorial')")
    check("tutorial pendente: /dashboard -> /onboarding/tutorial", True)
    page.wait_for_selector("text=Passo 1 di 6")
    page.get_by_role("button", name="Salta tutorial").click(); page.wait_for_function("location.pathname.endsWith('/dashboard')")
    check("salta tutorial -> /dashboard", True)
    page.goto(f"{BASE}/onboarding/azienda"); page.wait_for_function("location.pathname.endsWith('/dashboard')")
    check("onboarding concluso: /onboarding/azienda -> /dashboard", True)
    page.goto(f"{BASE}/login"); page.wait_for_function("location.pathname.endsWith('/dashboard')")
    check("autenticato: /login -> /dashboard", True)

    # --- landmark, skip link, tastiera
    page.goto(f"{BASE}/dashboard"); page.wait_for_selector("text=Interventi da gestire")
    check("un solo <main>", page.locator("main").count() == 1)
    check("un solo <header> banner e navigazioni nominate", page.locator("header[role=banner]").count() == 1 and page.get_by_role("navigation", name="Sezioni").count() >= 1)
    page.keyboard.press("Tab"); first = page.evaluate("document.activeElement.textContent")
    check("primo Tab = skip link", "contenuto principale" in (first or ""), first)
    page.keyboard.press("Enter"); check("skip link porta al main", page.evaluate("document.activeElement.id") == "oe-main")

    # --- nove sezioni + profilo, refresh e back
    labels = ["Dashboard","Uliveti","Stabilimenti","Magazzino","Mercato","Commerciale","Finanza","Ricerca & Sviluppo","Consorzio","Profilo aziendale"]
    nav = page.locator("aside nav a")
    check("sidebar: 9 sezioni + profilo", [t.strip() for t in nav.all_inner_texts()] == labels, [t.strip() for t in nav.all_inner_texts()])
    page.get_by_role("link", name="Uliveti").first.click(); page.wait_for_function("location.pathname === '/uliveti'")
    page.get_by_role("link", name="Mappa e acquisto terreni").click(); page.wait_for_function("location.pathname === '/uliveti/mappa'")
    check("breadcrumb descrittivo", "Uliveti" in page.locator("nav[aria-label=Percorso]").inner_text())
    page.reload(); page.wait_for_selector("h1"); check("refresh preserva /uliveti/mappa", path(page) == "/uliveti/mappa" and "Mappa" in page.inner_text("h1"))
    page.go_back(); page.wait_for_function("location.pathname === '/uliveti'"); check("back -> /uliveti", True)
    check("aria-current sulla sezione attiva", page.locator("aside a[aria-current=page]").inner_text().strip() == "Uliveti")
    page.goto(f"{BASE}/non-esiste"); page.wait_for_selector("text=Pagina non trovata"); check("route sconosciuta = Pagina non trovata (nessun redirect arbitrario)", path(page) == "/non-esiste")
    page.goto(f"{BASE}/uliveti/terreni/xyz"); page.wait_for_selector("text=Oggetto non disponibile")
    check("route con parametro: contesto mancante -> stato esplicito, nessun oggetto scelto a caso", True)
    check("nessun pulsante finto: pagine segnaposto senza <button> operativi nel main", page.locator("main button").count() == 0, page.locator("main button").count())

    # --- responsive: overflow orizzontale su 7 larghezze e zoom 200%
    for w in (360, 390, 768, 1024, 1280, 1536, 1920):
        page.set_viewport_size({"width": w, "height": 900})
        for route in ("/dashboard", "/uliveti", "/finanza/bilancio"):
            page.goto(f"{BASE}{route}"); page.wait_for_selector("h1")
            ov = page.evaluate("document.documentElement.scrollWidth - window.innerWidth")
            check(f"nessun overflow orizzontale {route} @ {w}px", ov <= 0, ov)
    for w in (640, 720):  # 1280/1440 px a zoom 200% => viewport CSS 640/720
        page.set_viewport_size({"width": w, "height": 450}); page.goto(f"{BASE}/dashboard"); page.wait_for_selector("h1")
        check(f"zoom 200% (viewport {w}px) senza overflow", page.evaluate("document.documentElement.scrollWidth - window.innerWidth") <= 0)

    # --- mobile: navigazione inferiore, menu Altro, stesse destinazioni, focus ritorna al trigger
    page.set_viewport_size({"width": 390, "height": 844}); page.goto(f"{BASE}/dashboard"); page.wait_for_selector("h1")
    check("mobile: sidebar nascosta, nav inferiore visibile", not page.locator("aside").is_visible() and page.locator(".oe-bottomnav").is_visible())
    page.get_by_role("button", name="Altro").click()
    dlg = page.get_by_role("dialog", name="Menu")
    mobile_labels = [t.strip() for t in dlg.locator("nav a").all_inner_texts()]
    check("mobile: stesse destinazioni del desktop", mobile_labels == labels, mobile_labels)
    page.keyboard.press("Escape"); page.wait_for_timeout(200)
    check("mobile: ESC chiude il menu e il focus torna a «Altro»", page.get_by_role("dialog").count() == 0 and "Altro" in (page.evaluate("document.activeElement.textContent") or ""))
    page.get_by_role("button", name="Altro").click(); page.get_by_role("dialog").get_by_role("link", name="Finanza").click()
    page.wait_for_function("location.pathname === '/finanza'"); check("mobile: voce di menu naviga e chiude il drawer", page.get_by_role("dialog").count() == 0)
    # target touch >= 44 px
    small = page.evaluate("""[...document.querySelectorAll('.oe-bottomnav__item, .oe-header__btn')].filter(e => e.offsetParent).map(e => e.getBoundingClientRect()).filter(r => r.height < 44 || r.width < 44).length""")
    check("mobile: target touch >= 44x44", small == 0, small)

    # --- sessione scaduta: logout -> login, nessun comando automatico
    page.set_viewport_size({"width": 1440, "height": 900}); page.goto(f"{BASE}/dashboard"); page.wait_for_selector("h1")
    api(ctx, "POST", "/auth/logout"); page.goto(f"{BASE}/mercato"); page.wait_for_selector("text=Accedi")
    check("sessione assente: /mercato -> login con next", path(page) == "/login?next=%2Fmercato", path(page))
    b.close()

fails = [n for n, ok in results if not ok]
print(f"\n{len(results) - len(fails)}/{len(results)} controlli superati")
sys.exit(1 if fails else 0)
