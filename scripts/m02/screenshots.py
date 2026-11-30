"""
M02 — Screenshot desktop (1440x900) e mobile (390x844) delle schermate implementate, su stack locale isolato
(API_ENGINE=3.5.22 + vite dev). Percorso riproducibile: vedi docs/test-evidence/2026-11-30_M02_shell.md.
"""
import sys, time, pathlib, uuid
from playwright.sync_api import sync_playwright

BASE = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:5173"
OUT = pathlib.Path(sys.argv[2] if len(sys.argv) > 2 else "docs/screenshots/m02")
OUT.mkdir(parents=True, exist_ok=True)
PWD = "password-sicura-123"
DESKTOP = {"width": 1440, "height": 900}
MOBILE = {"width": 390, "height": 844}

def shot(page, name):
    page.wait_for_timeout(400)
    page.screenshot(path=str(OUT / f"{name}.png"), full_page=False)
    print("shot", name)

def wait_path(page, suffix):
    page.wait_for_function("s => location.pathname.endsWith(s)", arg=suffix, timeout=20000)

def flow(ctx_kwargs, tag, with_onboarding):
    EMAIL = f"shot{tag[:1]}{int(time.time())}@example.test"
    with sync_playwright() as p:
        b = p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
        ctx = b.new_context(**ctx_kwargs)
        page = ctx.new_page()
        errors = []
        page.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.goto(f"{BASE}/dashboard")                      # non autenticato -> /login?next=
        page.wait_for_selector("text=Accedi")
        shot(page, f"{tag}-01-login")
        page.get_by_role("button", name="Non hai un account? Crea account").click()
        page.get_by_label("Nome").fill("Giulia Rossi")
        page.get_by_label("Email").fill(EMAIL)
        page.get_by_label("Password").fill(PWD)
        shot(page, f"{tag}-02-registrazione")
        page.get_by_role("button", name="Crea account").last.click()
        wait_path(page, "/onboarding/azienda")
        page.get_by_label("Nome dell’azienda").fill(f"Frantoio Aurora {uuid.uuid4().hex[:6]}")
        shot(page, f"{tag}-03-creazione-azienda")
        page.get_by_role("button", name="Continua").click()
        page.get_by_role("button", name="Crea azienda").click()
        wait_path(page, "/onboarding/distretto")
        page.wait_for_selector("text=Castelvetrano")
        page.get_by_role("radio", name="Castelvetrano Nocellara Sistemi: Tradizionale").click()
        shot(page, f"{tag}-04-scelta-distretto")
        page.get_by_role("button", name="Conferma la scelta").click()
        shot(page, f"{tag}-05-conferma-starter")
        page.get_by_role("button", name="Conferma scelta").click()
        wait_path(page, "/onboarding/tutorial")
        page.wait_for_selector("text=Passo 1 di 6")
        shot(page, f"{tag}-06-tutorial-passo1")
        page.get_by_role("button", name="Avanti").click(); page.get_by_role("button", name="Avanti").click()
        shot(page, f"{tag}-07-tutorial-navigazione")
        page.get_by_role("button", name="Avanti").click(); page.get_by_role("button", name="Avanti").click()
        shot(page, f"{tag}-08-tutorial-intervento-bloccato")
        page.get_by_role("button", name="Salta tutorial").click()
        wait_path(page, "/dashboard")
        page.wait_for_selector("text=Interventi da gestire")
        shot(page, f"{tag}-09-dashboard")
        page.get_by_role("button", name="Notifiche, 0 non lette").click()
        shot(page, f"{tag}-10-notifiche")
        page.keyboard.press("Escape")
        if tag == "mobile":
            page.get_by_role("button", name="Altro").click()
            shot(page, f"{tag}-11-menu-altro")
            page.get_by_role("dialog").get_by_role("link", name="Uliveti").click()
        else:
            page.get_by_role("link", name="Uliveti").first.click()
        wait_path(page, "/uliveti")
        shot(page, f"{tag}-12-sezione-non-implementata")
        page.goto(f"{BASE}/uliveti/terreni/abc")
        page.wait_for_selector("text=Oggetto non disponibile")
        shot(page, f"{tag}-13-oggetto-non-disponibile")
        print("console errors:", errors)
        b.close()

flow({"viewport": DESKTOP}, "desktop", True)
flow({"viewport": MOBILE, "device_scale_factor": 2, "is_mobile": True, "has_touch": True}, "mobile", True)
