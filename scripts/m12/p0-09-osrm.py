"""
P0-09 — Calcolo riproducibile della matrice delle distanze stradali fra i 48 distretti (M12-B04).

NON contiene distanze: le calcola da OpenStreetMap con un server OSRM indicato dall'utente e scrive il file nel formato
di `docs/m12/P0-09_matrice_template.csv`, poi va validato con `scripts/m12/validate-distance-matrix.py`.
Nessun valore va nel Balance senza approvazione del proprietario (procedura in docs/M12_B04_P0-09.md).

Passi:
  1. geocodifica: coordinate della località rappresentativa di ogni distretto (`docs/m12/P0-09_distretti.csv`),
     da Nominatim (OSM) oppure da un file di coordinate già validate (--coords, colonne district_id,lat,lon,osm_id);
  2. percorso stradale per ogni coppia non ordinata (1.128 fuori diagonale) con `/route/v1/driving/...?steps=true`:
     km totali, km su segmenti `mode == "ferry"` (km marittimi), durata, nodi OSM; due varianti per le coppie con
     alternativa terrestre: traghetti ammessi e `exclude=ferry` (richiede il profilo car con classi escludibili);
  3. regola di scelta (da approvare, --regola): `tempo` = variante più veloce (consigliata), `terra` = senza traghetti
     quando esiste un percorso;
  4. scrittura (entrambe le direzioni, asimmetrie > 5% annotate): from_district,to_district,km,modalita,km_marittimi,fonte,data_verifica,verificato_da,note — la
     diagonale resta vuota (decisione del proprietario) salvo --diagonale-fascia1, che la marca come «fascia 1»
     senza un numero di km inventato;
  5. tracciabilità: risposte JSON grezze salvate in --raw (una per coppia) con hash SHA-256 nel campo note.

Uso:
  python3 scripts/m12/p0-09-osrm.py --osrm http://localhost:5000 --out docs/m12/P0-09_matrice_osrm.csv \
     --raw docs/m12/osrm-raw --verificato-da "Nome" [--coords coordinate.csv] [--regola tempo] [--nominatim URL]
"""
import argparse, csv, datetime, hashlib, json, pathlib, sys, time, urllib.parse, urllib.request, urllib.error

ap = argparse.ArgumentParser()
ap.add_argument("--osrm", required=True, help="URL di un server OSRM (versione e estratto OSM da annotare in --fonte)")
ap.add_argument("--out", required=True)
ap.add_argument("--raw", required=True, help="cartella delle risposte grezze")
ap.add_argument("--verificato-da", required=True)
ap.add_argument("--coords", help="CSV district_id,lat,lon,osm_id già validato (evita Nominatim)")
ap.add_argument("--nominatim", default="https://nominatim.openstreetmap.org", help="rispettare la policy d'uso (1 richiesta/s, User-Agent)")
ap.add_argument("--regola", choices=["tempo", "terra"], default="tempo")
ap.add_argument("--fonte", default="OpenStreetMap (ODbL) + OSRM")
ap.add_argument("--diagonale-fascia1", action="store_true")
a = ap.parse_args()

UA = {"User-Agent": "OliveEmpire-P0-09/1.0 (calcolo una tantum della matrice dei distretti)"}
def get(url):
    with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=120) as r:
        return r.read()

districts = list(csv.DictReader(open("docs/m12/P0-09_distretti.csv", newline="", encoding="utf-8")))
coords = {}
if a.coords:
    for r in csv.DictReader(open(a.coords, newline="", encoding="utf-8")):
        coords[r["district_id"]] = (float(r["lat"]), float(r["lon"]), r.get("osm_id", ""))
else:
    # M12-B09: ricerca strutturata per paese (codice ISO) e, per le località «Area (Comune)», sul comune tra parentesi;
    # il nome trovato è registrato per la validazione umana. Nessuna coordinata ripiegata o stimata: se manca, il calcolo si ferma.
    CC = {"Italia": "it", "Spagna": "es", "Grecia": "gr"}
    # M12-B10: il geocoder aveva scelto un omonimo (Polygyros in Epiro invece che in Calcidica). Ora: query «comune, provincia»
    # dalla classificazione amministrativa del Balance 3.5.22.16, poi il solo comune; un risultato è accettato solo se dista
    # al più 60 km dal punto del distretto nel Balance (seme climatico), altrimenti si passa al successivo; nessuna stima.
    import math
    bal = {x["district_id"]: x for x in json.load(open("docs/Olive_Empire_Balance_v3.5.22.json", encoding="utf-8"))["land"]["districts"]}
    def km(la1, lo1, la2, lo2):
        r = math.pi / 180; x = math.sin((la2 - la1) * r / 2) ** 2 + math.cos(la1 * r) * math.cos(la2 * r) * math.sin((lo2 - lo1) * r / 2) ** 2
        return 12742 * math.asin(math.sqrt(x))
    names = {}; dist0 = {}
    for d in districts:
        loc = d["localita_rappresentativa"]
        town = loc[loc.index("(") + 1:loc.rindex(")")].strip() if "(" in loc and ")" in loc else loc
        b = bal.get(d["district_id"], {}); com = (b.get("comune") or town).split(" (")[0]; prov = (b.get("provincia") or "").split(" (")[0]
        queries = [x for x in [f"{com}, {prov}" if prov else None, com, town, loc] if x]
        seen = set(); best = None
        for qtxt in queries:
            if qtxt in seen: continue
            seen.add(qtxt)
            q = urllib.parse.urlencode({"q": qtxt, "countrycodes": CC[d["paese"]], "format": "json", "limit": 5, "accept-language": "it"})
            res = json.loads(get(f"{a.nominatim}/search?{q}")); time.sleep(1.1)
            for r0 in res:
                dd = km(float(d["lat_balance"]), float(d["lon_balance"]), float(r0["lat"]), float(r0["lon"]))
                if dd <= 60: best = (r0, dd, qtxt); break
            if best: break
        if not best: sys.exit(f"Località non trovata entro 60 km dal punto del Balance: {d['district_id']} {loc} (query {queries})")
        r0, dd, qtxt = best
        coords[d["district_id"]] = (float(r0["lat"]), float(r0["lon"]), f'{r0.get("osm_type", "")}/{r0.get("osm_id", "")}')
        names[d["district_id"]] = (f"{loc} [query: {qtxt}]", r0.get("display_name", "")); dist0[d["district_id"]] = round(dd, 1)
    with open(pathlib.Path(a.out).with_suffix(".coordinate.csv"), "w", newline="", encoding="utf-8") as f:
        w = csv.writer(f); w.writerow(["district_id", "lat", "lon", "osm_id", "localita_richiesta", "nome_trovato", "km_dal_punto_balance"])
        for k, (la, lo, oid) in coords.items(): w.writerow([k, la, lo, oid, names[k][0], names[k][1], dist0[k]])
    print("Coordinate salvate: validarle (località, centro abitato) prima di usare la matrice")

raw = pathlib.Path(a.raw); raw.mkdir(parents=True, exist_ok=True)
def route(p, q, exclude_ferry):
    (la1, lo1, _), (la2, lo2, _) = coords[p], coords[q]
    url = f"{a.osrm}/route/v1/driving/{lo1},{la1};{lo2},{la2}?overview=false&steps=true" + ("&exclude=ferry" if exclude_ferry else "")
    try: body = get(url)
    except urllib.error.HTTPError as e:  # M12-B10: OSRM risponde 400 con un codice (NoRoute, NoSegment...): lo si registra
        b = e.read()
        try: code = json.loads(b).get("code"); msg = json.loads(b).get("message", "")
        except Exception: code, msg = None, ""
        (raw / f"{p}__{q}{'__noferry' if exclude_ferry else ''}.error.json").write_bytes(b or b"{}")
        return None, None, f"{code or e.code}: {msg}"[:160]
    except Exception as e: return None, None, str(e)
    js = json.loads(body)
    if js.get("code") != "Ok" or not js.get("routes"): return None, body, js.get("code")
    r = js["routes"][0]
    ferry = sum(s["distance"] for leg in r["legs"] for s in leg["steps"] if s.get("mode") == "ferry")
    return {"km": r["distance"] / 1000, "km_mare": ferry / 1000, "ore": r["duration"] / 3600}, body, None

ids = [d["district_id"] for d in districts]
today = datetime.date.today().isoformat()
rows = []
# M12-B05-B: entrambe le direzioni (2.256 coppie ordinate + 48 diagonali); nessuna simmetria assunta
for i, p in enumerate(ids):
    for q in ids:
        if p == q:
            rows.append([p, q, "", "", "", "", "", "", "diagonale: fascia 1 (≤ 50 km) se approvata" if a.diagonale_fascia1 else "diagonale: decisione del proprietario"]); continue
        best, body, err = route(p, q, False)
        if best is None: rows.append([p, q, "", "", "", a.fonte, "", "", f"errore OSRM: {err}"]); continue
        h = hashlib.sha256(body).hexdigest()[:16]; (raw / f"{p}__{q}.json").write_bytes(body)
        variant = "traghetti ammessi"
        if best["km_mare"] > 0:
            land, b2, e2 = route(p, q, True)
            if land is not None:
                (raw / f"{p}__{q}__terra.json").write_bytes(b2)
                if a.regola == "terra" or land["ore"] < best["ore"]: best, variant, h = land, "solo terra", hashlib.sha256(b2).hexdigest()[:16]
        mod = "strada+traghetto" if best["km_mare"] > 0 else "strada"
        rows.append([p, q, f'{best["km"] - best["km_mare"]:.1f}', mod, f'{best["km_mare"]:.1f}', a.fonte, today, a.verificato_da,
                     f'{variant}; durata OSRM {best["ore"]:.2f} h; sha256 {h}; regola {a.regola}'])
# asimmetrie: |km(p→q) − km(q→p)| / min > 5% segnalate nelle note (diagnostica, nessuna correzione automatica)
km = {(r[0], r[1]): float(r[2]) + float(r[4] or 0) for r in rows if r[2] not in ("", None)}
for r in rows:
    k1, k2 = (r[0], r[1]), (r[1], r[0])
    if k1 in km and k2 in km and min(km[k1], km[k2]) > 0:
        d = abs(km[k1] - km[k2]) / min(km[k1], km[k2])
        if d > 0.05: r[8] = f"{r[8]}; ASIMMETRIA {d*100:.1f}% rispetto alla direzione inversa"
with open(a.out, "w", newline="", encoding="utf-8") as f:
    w = csv.writer(f); w.writerow(["from_district", "to_district", "km", "modalita", "km_marittimi", "fonte", "data_verifica", "verificato_da", "note"]); w.writerows(rows)
print(f"{len(rows)} righe in {a.out}. Validare con: python3 scripts/m12/validate-distance-matrix.py {a.out} --tolleranza <valore approvato>")
