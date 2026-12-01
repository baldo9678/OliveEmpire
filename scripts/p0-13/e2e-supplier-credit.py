"""
P0-13 (Balance/Master 3.5.22.6) — Verifica end-to-end in browser reale (desktop 1440x900, mobile 390x844 @2x) del credito
fornitori: OE-081 (credito fornitori e scadenze), ripartizione anticipo/credito nel preventivo d'acquisto di concimi
(OE-052), scelta di non usare il credito, prenotazione, debito alla consegna e saldo anticipato.
Fixture di sviluppo marcata: consegna anticipata degli ordini in arrivo (il mondo di sviluppo usa l'orologio reale).
Uso: python3 scripts/p0-13/e2e-supplier-credit.py [BASE_URL] [OUT_DIR] [DATABASE_URL]
"""
import sys, time, pathlib, uuid, re, subprocess, os
from playwright.sync_api import sync_playwright

BASE = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:5173"
OUT = pathlib.Path(sys.argv[2] if len(sys.argv) > 2 else "docs/screenshots/p0-13"); OUT.mkdir(parents=True, exist_ok=True)
DB = sys.argv[3] if len(sys.argv) > 3 else "postgres://postgres@localhost:55432/olive_p013_dev"
PWD = "password-sicura-123"
results = []

def check(name, ok, detail=""):
    results.append((name, bool(ok)))
    print(("PASS " if ok else "FAIL ") + name + (f" — {detail}" if detail and not ok else ""))

def fixture(mode, email):
    r = subprocess.run(["npx", "tsx", "scripts/m04/e2e-fixture-pipeline.ts", mode, email], env={**os.environ, "DATABASE_URL": DB}, capture_output=True, text=True)
    print(r.stdout.strip()[-300:], r.stderr.strip()[-600:])
    return r.returncode == 0

def wait_path(page, suffix):
    page.wait_for_function("s => location.pathname.endsWith(s)", arg=suffix, timeout=20000)

def shot(page, tag, name):
    page.wait_for_timeout(500); page.screenshot(path=str(OUT / f"{tag}-{name}.png"), full_page=False); print("shot", f"{tag}-{name}")

def overflow(page):
    return page.evaluate("document.documentElement.scrollWidth - document.documentElement.clientWidth")

def nav_h1(page, path, text):
    page.evaluate("p => { history.pushState({}, '', p); dispatchEvent(new PopStateEvent('popstate')); }", path)
    page.wait_for_selector(f"h1:has-text('{text}')", timeout=15000)

def dialog(page):
    return page.locator("[role=dialog]").last

def onboard(page, tag):
    email = f"p013{tag[:1]}{int(time.time()*1000)}@example.test"
    page.goto(f"{BASE}/dashboard"); page.wait_for_selector("text=Accedi")
    page.get_by_role("button", name="Non hai un account? Crea account").click()
    page.get_by_label("Nome").fill("Giulia Rossi"); page.get_by_label("Email").fill(email); page.get_by_label("Password").fill(PWD)
    page.get_by_role("button", name="Crea account").last.click(); wait_path(page, "/onboarding/azienda")
    page.get_by_label("Nome dell’azienda").fill(f"Credito P0-13 {uuid.uuid4().hex[:6]}")
    page.get_by_role("button", name="Continua").click(); page.get_by_role("button", name="Crea azienda").click()
    wait_path(page, "/onboarding/distretto"); page.wait_for_selector("text=Castelvetrano")
    page.get_by_role("radio", name=re.compile("Castelvetrano")).first.click()
    page.get_by_role("radio", name="Tradizionale").first.click()
    page.get_by_role("button", name="Conferma la scelta").click(); page.get_by_role("button", name="Conferma scelta").click()
    wait_path(page, "/onboarding/tutorial"); page.get_by_role("button", name="Salta tutorial").click(); wait_path(page, "/dashboard")
    return email

def kpi(page, label):
    return page.locator(".oe-kpi", has_text=label).first.inner_text()

def quote_line(page, label):
    return dialog(page).locator("li, tr, div", has_text=label).last.inner_text()

def run(tag, viewport, mobile=False):
    with sync_playwright() as p:
        b = p.chromium.launch()
        ctx = b.new_context(viewport=viewport, device_scale_factor=2 if mobile else 1, is_mobile=mobile, has_touch=mobile)
        page = ctx.new_page(); errors = []
        email = onboard(page, tag)  # il 401 della verifica di sessione prima dell'accesso è atteso: errori raccolti dopo l'accesso
        page.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)

        nav_h1(page, "/finanza/fornitori", "Credito fornitori e scadenze")
        page.wait_for_selector("text=Credito disponibile")
        check(f"{tag} OE-081 massimale 20% del patrimonio prudenziale (250.000 €)", "50.000,00" in kpi(page, "Massimale"), kpi(page, "Massimale"))
        check(f"{tag} OE-081 credito disponibile iniziale", "50.000,00" in kpi(page, "Credito disponibile"), kpi(page, "Credito disponibile"))
        check(f"{tag} OE-081 separato dal fido bancario", page.locator("text=Separato dal fido bancario").count() > 0)
        check(f"{tag} OE-081 condizioni dal punteggio", page.locator("text=anticipo minimo 50%").count() > 0 and page.locator("text=saldo il mercoledì").count() > 0)
        check(f"{tag} OE-081 nessun impegno", page.locator("text=Nessun impegno aperto").count() > 0)
        check(f"{tag} OE-081 nessun overflow orizzontale", overflow(page) <= 0, str(overflow(page)))
        shot(page, tag, "01-credito-iniziale")

        nav_h1(page, "/uliveti/mezzi", "Parco macchine agricolo")
        page.get_by_role("button", name="Acquista concimi e fitofarmaci").click(); page.wait_for_selector("text=Acquisto concimi e fitofarmaci")
        d = dialog(page)
        d.get_by_label("Quantità").fill("20000")
        d.get_by_role("button", name="Calcola preventivo").click(); d.locator("text=A credito fornitori").wait_for(timeout=15000)
        cb = d.get_by_label("Usa il credito fornitori")
        check(f"{tag} preventivo: credito fornitori proposto per default", cb.is_checked())
        txt = d.inner_text()
        check(f"{tag} preventivo: ripartizione liquidità e credito", "In liquidità (prenotata ora, pagata alla consegna)" in txt and "A credito fornitori" in txt)
        check(f"{tag} preventivo: anticipo minimo e giorno di saldo", "Anticipo minimo 50%" in txt and "mercoledì" in txt)
        check(f"{tag} preventivo: link a OE-081", d.get_by_role("link", name="Credito fornitori e scadenze").count() == 1)
        shot(page, tag, "02-preventivo-credito")
        cb.uncheck(); page.wait_for_timeout(800)
        txt2 = dialog(page).inner_text()
        credit_zero = re.search(r"A credito fornitori\s*(€\s*)?0,00", txt2) is not None
        check(f"{tag} preventivo: senza credito tutto in liquidità", credit_zero, txt2[-400:])
        cb.check(); page.wait_for_timeout(800)
        dialog(page).get_by_role("button", name="Acquista").click(); page.wait_for_selector("text=Ordine registrato", timeout=15000)
        check(f"{tag} ordine registrato con credito", True)
        dialog(page).get_by_role("button", name="Chiudi").click(); page.wait_for_timeout(300)

        nav_h1(page, "/finanza/fornitori", "Credito fornitori e scadenze")
        page.wait_for_selector("text=Prenotato (ordine in arrivo)", timeout=15000)
        avail = kpi(page, "Credito disponibile")
        check(f"{tag} OE-081 disponibilità ridotta all'impegno", "50.000,00" not in avail, avail)
        check(f"{tag} OE-081 il debito nasce alla consegna", page.locator("text=Il debito nasce alla consegna").count() > 0)
        shot(page, tag, "03-impegno-prenotato")

        check(f"{tag} fixture consegna anticipata", fixture("supplier", email))
        page.reload(); page.wait_for_selector("h1:has-text('Credito fornitori e scadenze')")
        page.wait_for_selector("text=Debito aperto", timeout=15000)
        check(f"{tag} OE-081 debito aperto con scadenza al mercoledì UTC", page.locator("td", has_text="UTC").count() > 0)
        shot(page, tag, "04-debito-aperto")
        page.get_by_role("button", name="Salda ora").first.click(); page.wait_for_selector("text=Debito saldato", timeout=15000)
        page.wait_for_selector("text=Saldato (anticipato)", timeout=15000)
        check(f"{tag} saldo anticipato: disponibilità ripristinata", "50.000,00" in kpi(page, "Credito disponibile"), kpi(page, "Credito disponibile"))
        check(f"{tag} OE-081 nessun overflow orizzontale dopo il saldo", overflow(page) <= 0, str(overflow(page)))
        shot(page, tag, "05-saldato")
        check(f"{tag} nessun errore in console", not errors, "; ".join(errors[:3]))
        b.close()

run("desktop", {"width": 1440, "height": 900})
run("mobile", {"width": 390, "height": 844}, mobile=True)
ok = sum(1 for _, r in results if r)
print(f"RISULTATO {ok}/{len(results)}")
sys.exit(0 if ok == len(results) else 1)
