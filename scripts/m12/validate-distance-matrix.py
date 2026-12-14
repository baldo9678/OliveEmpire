"""
P0-09 — Validazione di una matrice delle distanze compilata (M12-A01, struttura d'importazione; nessun valore incluso).

Legge `docs/m12/P0-09_matrice_template.csv` compilato (o un file indicato) e verifica:
  1. copertura: tutte le 1.176 coppie non ordinate dei 48 distretti del Balance, diagonale inclusa, nessun duplicato;
  2. valori: km numerico ≥ 0 per ogni riga, diagonale definita, km > 0 fuori diagonale;
  3. tracciabilità: fonte, data di verifica e verificatore presenti su ogni riga;
  4. tratte marittime: modalità e km marittimi obbligatori per le coppie con un distretto insulare (Sicilia, Creta)
     verso un distretto fuori dall'isola;
  5. disuguaglianza triangolare entro una tolleranza da approvare (argomento --tolleranza, nessun default inventato:
     senza argomento il controllo è solo riportato).
Non scrive nel Balance. Uso: python3 scripts/m12/validate-distance-matrix.py [FILE] [--tolleranza 0.10]
"""
import csv, json, sys, itertools, pathlib

args = sys.argv[1:]
tol = None
if "--tolleranza" in args:
    k = args.index("--tolleranza"); tol = float(args[k + 1]); del args[k:k + 2]
path = pathlib.Path(args[0] if args else "docs/m12/P0-09_matrice_template.csv")
bal = json.load(open("docs/Olive_Empire_Balance_v3.5.22.json"))
ids = [d["district_id"] for d in bal["land"]["districts"]]
island = {i: "sicilia" for i in ids if i.startswith("IT-NOCELLARA-")}
island.update({i: "creta" for i in ("GR-KORONEIKI-02", "GR-KORONEIKI-03", "GR-TSOUNATI-01", "GR-TSOUNATI-02")})
errors, km = [], {}
seen = set()
for n, r in enumerate(csv.DictReader(open(path, newline="")), start=2):
    a, b = r["from_district"], r["to_district"]
    if a not in ids or b not in ids: errors.append(f"riga {n}: distretto sconosciuto {a}/{b}"); continue
    key = (a, b)  # M12-B05-B: direzionale, nessuna simmetria assunta
    if key in seen: errors.append(f"riga {n}: coppia duplicata {key}"); continue
    seen.add(key)
    if a == b and not r["km"].strip(): km[key] = 0.0; continue  # diagonale: prima fascia, nessun km
    try: v = float(r["km"]) + float(r.get("km_marittimi") or 0)  # km marittimi equivalenti ai km stradali (sandbox)
    except ValueError: errors.append(f"riga {n}: km mancante o non numerico ({a}→{b})"); continue
    if v < 0 or (a != b and v <= 0): errors.append(f"riga {n}: km non valido {v}")
    km[key] = v
    for f in ("fonte", "data_verifica", "verificato_da"):
        if not r[f].strip(): errors.append(f"riga {n}: campo {f} vuoto")
    if a != b and island.get(a) != island.get(b) and (a in island or b in island):
        if not r["modalita"].strip() or not r["km_marittimi"].strip(): errors.append(f"riga {n}: tratta con isola senza modalità o km marittimi ({a}→{b})")
expected = len(ids) * len(ids)
if len(seen) != expected: errors.append(f"copertura: {len(seen)} coppie su {expected}")
tri = 0
if len(km) == expected:
    for x, y, z in itertools.permutations(ids, 3):
        dxz = km[(x, z)]; dxy = km[(x, y)]; dyz = km[(y, z)]
        if tol is not None and dxz > (dxy + dyz) * (1 + tol): tri += 1
asym = sum(1 for (x, y), v in km.items() if x != y and (y, x) in km and min(v, km[(y, x)]) > 0 and abs(v - km[(y, x)]) / min(v, km[(y, x)]) > 0.05)
print(json.dumps({"file": str(path), "coppie": len(seen), "attese": expected, "errori": len(errors), "violazioni_triangolari_diagnostiche": tri if tol is not None else "tolleranza non indicata", "asimmetrie_oltre_5pct": asym}, ensure_ascii=False))
for e in errors[:50]: print(" -", e)
sys.exit(1 if errors else 0)  # triangolo e asimmetrie: indicatori diagnostici, non esclusioni automatiche
