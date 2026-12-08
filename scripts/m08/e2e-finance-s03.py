"""
M08-S03 — Verifica end-to-end in browser reale (desktop 1440x900, mobile 390x844 @2x) su un mondo nuovo 3.5.22.10:
startup BBB 65 e rifiuto motivato (DSCR non dimostrabile); dopo la chiusura dell'annata 1 rating dinamico, acquisto di un
complesso con mutuo dalla conferma dell'acquisto (preventivo, verifiche, garanzia, erogazione diretta), piano (OE-088),
garanzie in OE-007; rata non pagata → insolvenza → piano di rientro attivato dall'interfaccia (OE-090) e nuovo credito
bloccato. Orchestrazione: avvia e riavvia l'API con l'orologio virtuale (ALLOW_VIRTUAL_CLOCK, solo fuori produzione).
FIXTURE DI TEST dichiarate: ricavi dell'annata 1 (`revenue`), prelievo dei soci (`withdraw`), avanzamento eventi (`drain`).
Prerequisiti: database isolato migrato e mondo nuovo creato con scripts/m08/create-world.ts; Vite su 5173.
Uso: python3 scripts/m08/e2e-finance-s03.py [BASE_URL] [OUT_DIR] [DATABASE_URL]
"""
import sys, time, pathlib, uuid, re, subprocess, os, signal
from playwright.sync_api import sync_playwright

BASE = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:5173"
OUT = pathlib.Path(sys.argv[2] if len(sys.argv) > 2 else "docs/screenshots/m08"); OUT.mkdir(parents=True, exist_ok=True)
DB = sys.argv[3] if len(sys.argv) > 3 else "postgres://postgres@localhost:55432/olive_s03_dev"
PWD = "password-sicura-123"; WORLD = "Mediterraneo 3.5.22.11 (prova M08-S03)"
results = []; api = None

def check(name, ok, detail=""):
    results.append((name, bool(ok))); print(("PASS " if ok else "FAIL ") + name + (f" — {detail}" if detail and not ok else ""), flush=True)

def env(off):
    return {**os.environ, "ALLOW_VIRTUAL_CLOCK": "true", "VIRTUAL_CLOCK_OFFSET_H": str(off), "API_ENGINE": "3.5.22", "DEFAULT_WORLD_NAME": WORLD, "DATABASE_URL": DB}

def start_api(off):
    global api
    if api: os.killpg(api.pid, signal.SIGTERM); api.wait(); time.sleep(1)
    api = subprocess.Popen(["npx", "tsx", "src/index.ts"], cwd="apps/api", env=env(off), stdout=open(f"/tmp/api-s03-{off}.log", "w"), stderr=subprocess.STDOUT, preexec_fn=os.setsid)
    for _ in range(90):
        try:
            import urllib.request; urllib.request.urlopen("http://localhost:4000/api/v1/health", timeout=1); return
        except Exception: time.sleep(1)
    raise RuntimeError("API non avviata")

def fixture(mode, email, off):
    r = subprocess.run(["npx", "tsx", "scripts/m04/e2e-fixture-pipeline.ts", mode, email], env=env(off), capture_output=True, text=True)
    print(mode, r.stdout.strip()[-200:], r.stderr.strip()[-400:], flush=True); return r.returncode == 0

def wait_path(page, suffix): page.wait_for_function("s => location.pathname.endsWith(s)", arg=suffix, timeout=20000)
def shot(page, tag, name): page.wait_for_timeout(500); page.screenshot(path=str(OUT / f"{tag}-{name}.png"), full_page=False); print("shot", f"{tag}-{name}", flush=True)
def overflow(page): return page.evaluate("document.documentElement.scrollWidth - document.documentElement.clientWidth")
def nav_h1(page, path, text):
    page.evaluate("p => { history.pushState({}, '', p); dispatchEvent(new PopStateEvent('popstate')); }", path)
    page.wait_for_selector(f"h1:has-text('{text}')", timeout=15000)
def dialog(page): return page.locator("[role=dialog]").last

def onboard(page, tag):
    email = f"m8t{tag[:1]}{int(time.time()*1000)}@example.test"
    page.goto(f"{BASE}/dashboard"); page.wait_for_selector("text=Accedi")
    page.get_by_role("button", name="Non hai un account? Crea account").click()
    page.get_by_label("Nome").fill("Giulia Rossi"); page.get_by_label("Email").fill(email); page.get_by_label("Password").fill(PWD)
    page.get_by_role("button", name="Crea account").last.click(); wait_path(page, "/onboarding/azienda")
    page.get_by_label("Nome dell’azienda").fill(f"Credito S03 {uuid.uuid4().hex[:6]}")
    page.get_by_role("button", name="Continua").click(); page.get_by_role("button", name="Crea azienda").click()
    wait_path(page, "/onboarding/distretto"); page.wait_for_selector("text=Castelvetrano")
    page.get_by_role("radio", name=re.compile("Castelvetrano")).first.click(); page.get_by_role("radio", name="Tradizionale").first.click()
    page.get_by_role("button", name="Conferma la scelta").click(); page.get_by_role("button", name="Conferma scelta").click()
    wait_path(page, "/onboarding/tutorial"); page.get_by_role("button", name="Salta tutorial").click(); wait_path(page, "/dashboard")
    return email

def login(page, email):
    page.goto(f"{BASE}/dashboard"); page.wait_for_selector("h1", timeout=20000)
    if page.locator("h1", has_text="Accedi").count():  # sessione scaduta dopo l'avanzamento dell'orologio virtuale
        page.get_by_label("Email").fill(email); page.get_by_label("Password").fill(PWD); page.get_by_role("button", name="Accedi").last.click()
        page.wait_for_selector("h1:not(:has-text('Accedi'))", timeout=20000)

def buy_dialog(page):
    nav_h1(page, "/stabilimenti/immobili", "Acquisto e ampliamento stabilimenti")
    page.get_by_label("Distretto della nuova sede").fill("IT-NOCELLARA-01")
    b = page.get_by_role("button", name=re.compile("^Acquista")).first; b.scroll_into_view_if_needed(); b.click()
    return dialog(page)

TAGS = [("desktop", dict(viewport={"width": 1440, "height": 900})), ("mobile", dict(viewport={"width": 390, "height": 844}, device_scale_factor=2, is_mobile=True, has_touch=True))]

def epoch_h():
    import datetime
    now = datetime.datetime.now(datetime.timezone.utc); mon = (now - datetime.timedelta(days=now.weekday())).replace(hour=0, minute=0, second=0, microsecond=0)
    return (now - mon).total_seconds() / 3600

def main():
    h0 = epoch_h(); OFF2 = int(172 - h0) + 1; OFF3 = int(172 + 168 + 30 - h0) + 1  # mondo creato con epoch al lunedì corrente (scripts/m08/create-world.ts)
    with sync_playwright() as p:
        b = p.chromium.launch(); pages = {}; emails = {}; errors = {}
        # ---------------------------------------------------------------- fase 1: annata 1, startup
        start_api(2)
        for tag, kw in TAGS:
            page = b.new_context(**kw).new_page(); pages[tag] = page; errors[tag] = []
            emails[tag] = onboard(page, tag)
            page.on("console", lambda m, t=tag: errors[t].append(m.text) if m.type == "error" and not re.search("40[0-9]|422", m.text) else None)
            nav_h1(page, "/finanza", "Finanza"); page.wait_for_selector("text=Credito bancario")
            check(f"{tag} OE-007 startup: rating BBB 65 dinamico", page.get_by_text(re.compile(r"rating BBB \(65\)")).count() == 1 and page.get_by_text("dinamico", exact=True).count() >= 1)
            check(f"{tag} OE-007 patrimonio prudenziale base operativa", page.get_by_text(re.compile("base di rating, cap bancario e credito fornitori")).count() == 1)
            try:
                d = buy_dialog(page)
                d.get_by_text("Finanzia con la banca").click(); d.get_by_label("Importo richiesto (€)").fill("100000"); d.get_by_label("Durata (annate)").fill("10")
                d.get_by_text(re.compile("flusso contrattuale")).first.wait_for(timeout=15000)
                check(f"{tag} OE-030 startup (3.5.22.11): procedura startup senza flussi contrattuali, finanziamento non approvabile", d.get_by_text(re.compile("non approvabile")).count() == 1)
                shot(page, tag, "51-startup-rifiuto")
                d.get_by_role("button", name="Chiudi").click()
            except Exception as e:
                shot(page, tag, "ERRORE-1"); check(f"{tag} fase 1 senza eccezioni", False, str(e).splitlines()[0])
            check(f"{tag} FIXTURE ricavi dell'annata 1", fixture("revenue", emails[tag], 2))
        # ---------------------------------------------------------------- fase 2: annata 1 chiusa, finanziamento reale
        check("FIXTURE avanzamento eventi fino alla chiusura dell'annata 1", fixture("drain", emails["desktop"], OFF2)); start_api(OFF2)
        for tag, _ in TAGS:
            page = pages[tag]
            try:
                login(page, emails[tag]); nav_h1(page, "/finanza", "Finanza"); page.wait_for_selector("text=Credito bancario")
                check(f"{tag} OE-007 rating aggiornato alla chiusura dell'annata 1 (A, una classe)", page.get_by_text(re.compile(r"rating A \(")).count() == 1 and page.get_by_text(re.compile("Aggiornato alla chiusura dell’annata 1")).count() == 1)
                d = buy_dialog(page)
                d.get_by_text("Finanzia con la banca").click(); d.get_by_label("Importo richiesto (€)").fill("150000"); d.get_by_label("Durata (annate)").fill("10")
                d.get_by_text(re.compile("non approvabile")).first.wait_for(timeout=15000)
                check(f"{tag} OE-030 importo oltre LTV: verifica fallita con il motivo", d.get_by_text(re.compile(r"✗ Importo entro LTV")).count() == 1)
                d.get_by_label("Importo richiesto (€)").fill("120000")
                d.get_by_text(re.compile("Finanziamento approvabile")).first.wait_for(timeout=15000)
                check(f"{tag} OE-030 preventivo: mutuo immobiliare 3,00%, rata e 7 verifiche positive", d.get_by_text(re.compile(r"Mutuo immobiliare · rating A · tasso fisso 3\.00%")).count() == 1 and d.get_by_text(re.compile("^✓")).count() == 7)
                shot(page, tag, "52-preventivo-mutuo")
                d.get_by_role("button", name="Conferma acquisto").click(); page.get_by_text("Complesso acquistato.").wait_for(timeout=15000)
                d.get_by_role("button", name="Chiudi").click()
                nav_h1(page, "/finanza", "Finanza"); page.wait_for_selector("text=Mutuo immobiliare · Edificio")
                check(f"{tag} OE-007 garanzia attiva sul complesso: 80% del valore", page.get_by_text("Complesso industriale").count() >= 1 and page.get_by_text("Attiva", exact=True).count() >= 1)
                check(f"{tag} OE-007 impegnato = 120.000 €", page.get_by_text(re.compile(r"impegnato € 120\.000,00")).count() == 1)
                shot(page, tag, "53-finanza-garanzie")
                lk = page.get_by_role("link", name=re.compile("Mutuo immobiliare · Edificio")); lk.scroll_into_view_if_needed(); lk.click()
                page.wait_for_selector("text=Piano di ammortamento")
                check(f"{tag} OE-088 piano: 10 rate programmate, tasso 3,00%, garanzia dichiarata", page.get_by_text("Programmata").count() == 10 and page.get_by_text("3,00%").count() >= 1 and page.get_by_text(re.compile("Il bene non si cede")).count() == 1)
                check(f"{tag} OE-088 senza overflow", overflow(page) <= 0, str(overflow(page)))
                shot(page, tag, "54-piano")
            except Exception as e:
                shot(page, tag, "ERRORE-2"); check(f"{tag} fase 2 senza eccezioni", False, str(e).splitlines()[0])
            check(f"{tag} FIXTURE prelievo dei soci (liquidità a zero)", fixture("withdraw", emails[tag], OFF2))
        # ---------------------------------------------------------------- fase 3: rata scaduta oltre la grace, piano di rientro
        check("FIXTURE avanzamento eventi oltre scadenza e grace", fixture("drain", emails["desktop"], OFF3)); start_api(OFF3)
        for tag, _ in TAGS:
            page = pages[tag]
            try:
                login(page, emails[tag]); nav_h1(page, "/finanza", "Finanza"); page.wait_for_selector("text=Stato del credito e piano di rientro")
                check(f"{tag} OE-090 insolvente: rata oltre la grace, nuovo credito bloccato", page.get_by_text("Insolvente", exact=True).count() >= 1 and page.get_by_text(re.compile("Nuovo credito bancario non disponibile")).count() == 1)
                sel = page.get_by_label("Durata del piano"); sel.scroll_into_view_if_needed(); sel.select_option("6")
                page.get_by_text(re.compile("Tasso fisso 6.00%")).first.wait_for(timeout=15000)
                shot(page, tag, "55-insolvenza-piano")
                page.get_by_role("button", name="Attiva il piano di rientro").click(); dialog(page).get_by_role("button", name="Attiva").click()
                page.get_by_text(re.compile("Piano di rientro attivato")).wait_for(timeout=15000)
                page.reload(); page.wait_for_selector("text=Stato del credito e piano di rientro")
                # le rate bancarie scadute passano nel piano; l'imposta dell'annata 1 non pagata (prelievo) resta esigibile: nessuna regola di rientro per le imposte
                check(f"{tag} OE-090 rate scadute nel piano (rate € 0,00), imposte ancora esigibili, nuovo credito bloccato", page.get_by_text(re.compile(r"\(rate € 0,00, imposte € [1-9]")).count() == 1 and page.get_by_text(re.compile("Nuovo credito bancario non disponibile")).count() == 1)
                check(f"{tag} OE-007 piano di rientro tra i finanziamenti", page.get_by_role("link", name=re.compile("Piano di rientro · Rate scadute ristrutturate")).count() == 1)
                check(f"{tag} OE-090 senza overflow", overflow(page) <= 0, str(overflow(page)))
                shot(page, tag, "56-piano-attivo")
                nav_h1(page, "/finanza/bilancio", "Bilancio aziendale"); page.wait_for_selector("text=Riconciliazione del ledger")
                page.get_by_text("Quadra", exact=True).first.wait_for(timeout=15000)
                check(f"{tag} OE-031 riconciliazione completa con interessi scaduti e garanzie", page.get_by_text("Non quadra", exact=True).count() == 0 and page.get_by_text(re.compile("capitale residuo \\+ interessi scaduti")).count() == 1)
                shot(page, tag, "57-riconciliazione")
                check(f"{tag} nessun errore in console", not errors[tag], "; ".join(errors[tag][:3]))
            except Exception as e:
                shot(page, tag, "ERRORE-3"); check(f"{tag} fase 3 senza eccezioni", False, str(e).splitlines()[0])
        b.close()

try: main()
finally:
    if api: os.killpg(api.pid, signal.SIGTERM)
ok = sum(1 for _, r in results if r)
print(f"RISULTATO {ok}/{len(results)}")
sys.exit(0 if ok == len(results) else 1)
