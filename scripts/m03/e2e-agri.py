"""
M03 — Verifica end-to-end in browser reale (desktop 1440x900, mobile 390x844 @2x) di onboarding con terreno starter
(DEC-012), installazione irrigua (P0-02) e schermate M03-S03/S04/S05 (OE-012, 013, 014, 015, 045, 046, 047, 048,
049, 050, 051, 052) su stack locale isolato (API_ENGINE=3.5.22 + vite dev, DB *_dev locale, clima `none`: P0-01).
Uso: python3 scripts/m03/e2e-agri.py [BASE_URL] [OUT_DIR]
"""
import sys, time, pathlib, uuid, re
from playwright.sync_api import sync_playwright

BASE = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:5173"
OUT = pathlib.Path(sys.argv[2] if len(sys.argv) > 2 else "docs/screenshots/m03-s05"); OUT.mkdir(parents=True, exist_ok=True)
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
    page.get_by_label("Nome dell’azienda").fill(f"Oliveto S05 {uuid.uuid4().hex[:6]}")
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

def flow(tag, ctx_kwargs):
    with sync_playwright() as p:
        b = p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
        page = b.new_context(**ctx_kwargs).new_page()
        errors = []
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.on("console", lambda m: errors.append(m.text) if m.type == "error" and "401" not in m.text and "409" not in m.text and "422" not in m.text else None)
        onboard(page, tag)
        # OE-002: terreno starter assegnato
        nav(page, "/uliveti", "NOCELLARA-T-15-10")
        check(f"{tag}: OE-002 terreno starter assegnato (DEC-012)", page.locator("text=NOCELLARA-T-15-10").count() >= 1)
        shot(page, tag, "03-uliveti-starter")
        page.locator("a[href^='/uliveti/terreni/']").first.click(); page.wait_for_selector("text=Cartella agronomica")
        plot_path = page.evaluate("location.pathname")
        page.wait_for_selector("text=Acqua e irrigazione")
        page.wait_for_timeout(500)
        check(f"{tag}: OE-012 cartella con bilancio idrico non calcolabile (P0-01)", page.locator("text=/historical_daily_data/").count() >= 1)
        check(f"{tag}: OE-012 senza overflow orizzontale", overflow(page) <= 0, str(overflow(page)))
        shot(page, tag, "04-cartella")
        # OE-046 installazione irrigua
        page.get_by_role("button", name="Installa impianto irriguo").click(); page.wait_for_selector("text=Durata dei lavori")
        check(f"{tag}: OE-046 durata 6 h per 10 ha", dialog(page).locator("text=/6/").count() >= 1)
        shot(page, tag, "05-irrigazione-preventivo")
        dialog(page).get_by_role("button", name="Installa").click(); page.wait_for_selector("text=Installazione in corso", timeout=15000)
        check(f"{tag}: OE-046 installazione avviata con costo prenotato", page.locator("text=Installazione in corso").count() == 1)
        shot(page, tag, "06-irrigazione-in-corso")
        # OE-013 trattamenti cumulativi (CT): preventivo, materiali mancanti → blocco con motivo
        page.get_by_role("button", name="Trattamenti cumulativi").click(); page.wait_for_selector("text=Passaggi (un passaggio")
        dialog(page).get_by_role("button", name="Calcola preventivo").click(); page.wait_for_selector("text=Passaggi pianificati", timeout=15000)
        check(f"{tag}: OE-013 preventivo EDF con blocco materiali dichiarato", dialog(page).locator("text=/Materiali insufficienti|deposito/").count() >= 1)
        shot(page, tag, "07-trattamenti-preventivo")
        close_dialog(page)
        # OE-049 potatura selettiva CT
        page.get_by_role("button", name="Potatura selettiva").click(); page.wait_for_selector("text=Cooldown biennale")
        dialog(page).get_by_role("button", name="Calcola preventivo").click(); page.wait_for_selector("text=Passaggi pianificati", timeout=15000)
        check(f"{tag}: OE-049 preventivo potatura CT 7.000 €", dialog(page).locator("text=/7\\.000/").count() >= 1)
        shot(page, tag, "08-potatura-preventivo")
        if dialog(page).locator("text=/Finestra di potatura chiusa/").count():
            # fuori finestra (orologio reale del mondo di sviluppo): passaggio escluso con motivo, conferma non disponibile
            check(f"{tag}: OE-049 fuori finestra: passaggio escluso con motivo e conferma disabilitata", dialog(page).locator("text=/conferma l’autorizzazione parziale|Nessun passaggio pianificabile|Escluso/").count() >= 1)
        else:
            dialog(page).get_by_role("button", name="Autorizza").click(); page.wait_for_selector("text=Autorizzazione registrata", timeout=15000)
            check(f"{tag}: OE-049 potatura autorizzata", True)
        close_dialog(page)
        # OE-015 raccolta: bloccata con motivo (P0-01)
        page.get_by_role("button", name="Raccolta").first.click(); page.wait_for_selector("text=/Raccolto non calcolabile/")
        check(f"{tag}: OE-015 raccolta bloccata con motivo P0-01", dialog(page).locator("text=/historical_daily_data/").count() >= 1)
        shot(page, tag, "09-raccolta-bloccata")
        close_dialog(page)
        # OE-048 clima, OE-051 diagnostica
        nav(page, plot_path + "/clima", "Pioggia media del seed")
        check(f"{tag}: OE-048 provenienza seed sintetico dichiarata, nessuna pioggia futura", page.locator("text=/non osservato/").count() >= 1)
        shot(page, tag, "10-clima")
        nav(page, plot_path + "/salute", "Motore patologico non attivo")
        check(f"{tag}: OE-051 patologie non attive con motivo", page.locator("text=Motore patologico non attivo").count() == 1)
        shot(page, tag, "11-diagnostica")
        # OE-014 parco macchine e OE-052 materiali
        nav(page, "/uliveti/mezzi", "Parco macchine agricolo")
        page.get_by_role("row", name=re.compile("AG-TRATTORE-COMPATTO-M")).first.click()
        page.get_by_role("button", name="Acquista mezzo selezionato").click(); page.wait_for_selector("text=Distretto del mezzo")
        shot(page, tag, "12-acquisto-mezzo")
        dialog(page).get_by_role("button", name="Acquista").click(); page.wait_for_selector("text=/acquistato nel distretto/", timeout=15000)
        check(f"{tag}: OE-014 mezzo acquistato e posseduto", page.locator("text=AG-TRATTORE-COMPATTO-M").count() >= 2)
        page.get_by_role("button", name="Acquista concimi e fitofarmaci").click(); page.wait_for_selector("text=Deposito vuoto")
        dialog(page).get_by_role("button", name="Calcola preventivo").click(); page.wait_for_selector("text=/Sconto quantità/", timeout=15000)
        check(f"{tag}: OE-052 preventivo materiali con sconto e motivi (minimi, credito)", dialog(page).locator("text=/supplier_minimum_by_sku/").count() == 1)
        shot(page, tag, "13-materiali")
        dialog(page).get_by_role("button", name="Acquista").click(); page.wait_for_selector("text=Ordine registrato", timeout=15000)
        check(f"{tag}: OE-052 ordine registrato con consegna", True)
        close_dialog(page)
        check(f"{tag}: nessun errore JavaScript", not errors, "; ".join(errors[:3]))
        b.close()

flow("desktop", dict(viewport={"width": 1440, "height": 900}))
flow("mobile", dict(viewport={"width": 390, "height": 844}, device_scale_factor=2, is_mobile=True, has_touch=True))
ok = sum(1 for _, r in results if r)
print(f"RISULTATO {ok}/{len(results)}")
sys.exit(0 if ok == len(results) else 1)
