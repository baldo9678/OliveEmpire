"""
M03-S06/S07/S08 — Verifica end-to-end in browser reale (desktop 1440x900, mobile 390x844 @2x) delle schermate
OE-053 (confronto proprio/CT), OE-054/OE-097 (agenda e operatività rapida), OE-055 (storico e calibri), OE-056 (rinnovo:
non applicabile al terreno starter T), OE-057 (conferimento con destinazioni M04/M06/M09 non attive), OE-095 (calendario
Premium) e avviso FT senza effetto produttivo, su stack locale isolato (DB *_dev locale, clima `none`: P0-01).
Uso: python3 scripts/m03/e2e-agri-s08.py [BASE_URL] [OUT_DIR]
"""
import sys, time, pathlib, uuid, re
from playwright.sync_api import sync_playwright

BASE = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:5173"
OUT = pathlib.Path(sys.argv[2] if len(sys.argv) > 2 else "docs/screenshots/m03-s08"); OUT.mkdir(parents=True, exist_ok=True)
PWD = "password-sicura-123"
results = []

def check(name, ok, detail=""):
    results.append((name, bool(ok)))
    print(("PASS " if ok else "FAIL ") + name + (f" — {detail}" if detail and not ok else ""))

def wait_path(page, suffix):
    page.wait_for_function("s => location.pathname.endsWith(s)", arg=suffix, timeout=20000)

def shot(page, tag, name):
    page.wait_for_timeout(500); page.screenshot(path=str(OUT / f"{tag}-{name}.png"), full_page=False); print("shot", f"{tag}-{name}")

def overflow(page):
    return page.evaluate("document.documentElement.scrollWidth - document.documentElement.clientWidth")

def nav(page, path, text):
    page.evaluate("p => { history.pushState({}, '', p); dispatchEvent(new PopStateEvent('popstate')); }", path)
    page.wait_for_selector(f"text={text}", timeout=15000)

def dialog(page):
    return page.locator("[role=dialog]").last

def close_dialog(page):
    dialog(page).get_by_role("button", name="Chiudi").click(); page.wait_for_timeout(300)

def onboard(page, tag):
    page.goto(f"{BASE}/dashboard"); page.wait_for_selector("text=Accedi")
    page.get_by_role("button", name="Non hai un account? Crea account").click()
    page.get_by_label("Nome").fill("Giulia Rossi"); page.get_by_label("Email").fill(f"m03s{tag[:1]}{int(time.time()*1000)}@example.test"); page.get_by_label("Password").fill(PWD)
    page.get_by_role("button", name="Crea account").last.click(); wait_path(page, "/onboarding/azienda")
    page.get_by_label("Nome dell’azienda").fill(f"Oliveto S08 {uuid.uuid4().hex[:6]}")
    page.get_by_role("button", name="Continua").click(); page.get_by_role("button", name="Crea azienda").click()
    wait_path(page, "/onboarding/distretto"); page.wait_for_selector("text=Castelvetrano")
    shot(page, tag, "01-starter-scelta")
    page.get_by_role("radio", name=re.compile("Castelvetrano")).first.click()
    page.get_by_role("radio", name="Tradizionale").first.click()
    check(f"{tag}: OE-041 età iniziale T 15 anni mostrata", page.locator("text=/15 anni/").count() >= 1)
    page.get_by_role("button", name="Conferma la scelta").click()
    shot(page, tag, "02-starter-conferma")
    page.get_by_role("button", name="Conferma scelta").click()
    wait_path(page, "/onboarding/tutorial"); page.get_by_role("button", name="Salta tutorial").click(); wait_path(page, "/dashboard")

def nav_h1(page, path, text):
    page.evaluate("p => { history.pushState({}, '', p); dispatchEvent(new PopStateEvent('popstate')); }", path)
    page.wait_for_selector(f"h1:has-text('{text}')", timeout=15000)

def flow(tag, ctx_kwargs):
    with sync_playwright() as p:
        b = p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
        page = b.new_context(**ctx_kwargs).new_page()
        errors = []
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.on("console", lambda m: errors.append(m.text) if m.type == "error" and "401" not in m.text and "409" not in m.text and "422" not in m.text else None)
        onboard(page, tag)
        nav(page, "/uliveti", "NOCELLARA-T-15-10")
        page.locator("a[href^='/uliveti/terreni/']").first.click(); page.wait_for_selector("text=Cartella agronomica")
        plot_path = page.evaluate("location.pathname")
        # OE-056: rinnovo solo I/S → assente per il terreno starter tradizionale
        check(f"{tag}: OE-056 rinnovo non offerto a impianto tradizionale", page.get_by_role("button", name="Rinnovo impianto").count() == 0)
        # OE-013/OE-053: avviso FT e confronto
        page.get_by_role("button", name="Trattamenti cumulativi").click(); page.wait_for_selector("text=Passaggi (un passaggio")
        dialog(page).get_by_label("Fitosanitario 1", exact=False).first.check() if dialog(page).get_by_label("Fitosanitario 1", exact=False).count() else dialog(page).locator("label:has-text('FT')").first.locator("input").check()
        page.wait_for_selector("text=/NON hanno effetti sulla produzione/")
        check(f"{tag}: OE-013 avviso trattamenti FT senza effetto produttivo", dialog(page).locator("text=/NON hanno effetti sulla produzione/").count() == 1)
        dialog(page).get_by_role("button", name="Confronta mezzi propri e contoterzista").click(); page.wait_for_selector("text=/Contoterzista economico/", timeout=15000)
        check(f"{tag}: OE-053 confronto con tre servizi CT", dialog(page).locator("text=/Contoterzista (economico|ordinario|rapido)/").count() >= 3)
        dialog(page).locator("text=/Contoterzista economico/").first.scroll_into_view_if_needed()
        shot(page, tag, "01-confronto-ct")
        close_dialog(page)
        # OE-057 conferimento
        page.get_by_role("button", name="Conferimento").click(); page.wait_for_selector("text=Conferimento del raccolto")
        page.wait_for_selector("text=/Nessun raccolto in attesa/", timeout=15000)
        check(f"{tag}: OE-057 destinazioni non attive con motivo (M04/M06)", dialog(page).locator("text=/M04/").count() >= 1 and dialog(page).locator("text=/M06/").count() >= 1)
        check(f"{tag}: OE-057 conferma disabilitata senza destinazioni", dialog(page).get_by_role("button", name="Autorizza conferimento").is_disabled())
        shot(page, tag, "02-conferimento")
        close_dialog(page)
        # OE-055 storico
        page.get_by_role("link", name="Storico e calibri").click(); page.wait_for_selector("h1:has-text('Storico agronomico e calibri')")
        check(f"{tag}: OE-055 storico con gruppi di calibro e stato vuoto motivato (P0-01)", page.get_by_text(re.compile("olive/kg")).count() >= 1 and page.locator("text=Nessuna annata registrata").count() == 1)
        check(f"{tag}: OE-055 senza overflow orizzontale", overflow(page) <= 0, str(overflow(page)))
        shot(page, tag, "03-storico")
        # OE-054 agenda
        nav_h1(page, "/uliveti/calendario", "Agenda dei passaggi agricoli")
        check(f"{tag}: OE-054 agenda: annata e stato vuoto passaggi", page.get_by_text(re.compile(r"Annata \d+ ·")).count() >= 1 and page.locator("text=Nessun passaggio autorizzato").count() == 1)
        shot(page, tag, "04-agenda-passaggi")
        page.get_by_label("Vista").select_option("windows"); page.wait_for_selector("text=Finestre dell’annata")
        check(f"{tag}: OE-054 finestre dell'annata (CO, FT, TR, potatura, raccolta)", page.locator("text=Potatura").count() >= 1 and page.locator("text=Raccolta olio").count() >= 1)
        check(f"{tag}: OE-054 senza overflow orizzontale", overflow(page) <= 0, str(overflow(page)))
        shot(page, tag, "05-agenda-finestre")
        # OE-097 operatività rapida
        page.get_by_role("button", name="Irrigazione").first.click(); page.wait_for_timeout(800)
        check(f"{tag}: OE-097 politica irrigua dall'agenda", dialog(page).count() >= 1)
        shot(page, tag, "06-agenda-irrigazione")
        dialog(page).get_by_role("button", name=re.compile("Chiudi|Annulla")).first.click(); page.wait_for_timeout(300)
        page.get_by_role("button", name="Trattamento").first.click(); page.wait_for_selector("text=Passaggi (un passaggio")
        check(f"{tag}: OE-097 trattamenti dall'agenda (stesso componente)", dialog(page).locator("text=Trattamenti cumulativi").count() >= 1)
        shot(page, tag, "07-agenda-trattamento")
        close_dialog(page)
        # OE-095 Premium
        nav_h1(page, "/uliveti/calendario/premium", "Calendario avanzato")
        check(f"{tag}: OE-095 Premium non attivo con motivo M10, orizzonte 14 giorni", page.get_by_text(re.compile("M10")).count() >= 1 and page.get_by_text(re.compile("14 giorni")).count() >= 1)
        check(f"{tag}: OE-095 senza overflow orizzontale", overflow(page) <= 0, str(overflow(page)))
        shot(page, tag, "08-premium")
        check(f"{tag}: nessun errore JavaScript", not errors, "; ".join(errors[:3]))
        b.close()

flow("desktop", dict(viewport={"width": 1440, "height": 900}))
flow("mobile", dict(viewport={"width": 390, "height": 844}, device_scale_factor=2, is_mobile=True, has_touch=True))
ok = sum(1 for _, r in results if r)
print(f"RISULTATO {ok}/{len(results)}")
sys.exit(0 if ok == len(results) else 1)
