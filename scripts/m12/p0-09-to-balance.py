"""
P0-09 — dalla matrice validata (CSV di `p0-09-osrm.py`) alla PROPOSTA di valore per `logistics.distance_matrix_km`.
Non modifica il Balance: scrive un JSON da sottoporre al proprietario. Regole approvate (M12-B05-A, decisione 15):
km per la fascia = km stradali + km marittimi; diagonale esclusa (prima fascia senza km); direzioni conservate (nessuna
simmetria imposta). Rifiuta file incompleti: nessun valore sostituito o stimato.
Uso: python3 scripts/m12/p0-09-to-balance.py MATRICE.csv --out PROPOSTA.json
"""
import csv, hashlib, json, sys, pathlib
args = sys.argv[1:]
out = None
if "--out" in args: k = args.index("--out"); out = args[k + 1]; del args[k:k + 2]
src = pathlib.Path(args[0]); raw = src.read_bytes()
ids = [r["district_id"] for r in csv.DictReader(open("docs/m12/P0-09_distretti.csv", encoding="utf-8"))]
m, errors = {}, []
for r in csv.DictReader(open(src, encoding="utf-8")):
    p, q = r["from_district"], r["to_district"]
    if p == q: continue
    if r["km"] in ("", None): errors.append(f"{p}→{q}: km assenti ({r['note']})"); continue
    m.setdefault(p, {})[q] = round(float(r["km"]) + float(r["km_marittimi"] or 0), 1)
for p in ids:
    for q in ids:
        if p != q and q not in m.get(p, {}): errors.append(f"{p}→{q}: coppia mancante")
if errors:
    print(f"PROPOSTA NON GENERATA: {len(errors)} coppie senza valore"); [print(" ", e) for e in errors[:20]]; sys.exit(1)
doc = {"key": "logistics.distance_matrix_km", "unit": "km (strada + mare equiparato)", "source_csv_sha256": hashlib.sha256(raw).hexdigest(),
       "pairs": sum(len(v) for v in m.values()), "diagonal": "prima fascia (intraDistrictBand), nessun km", "value": m}
text = json.dumps(doc, ensure_ascii=False, indent=1)
if out: pathlib.Path(out).write_text(text, encoding="utf-8")
print(f"Proposta: {doc['pairs']} coppie orientate, sha256 del CSV {doc['source_csv_sha256'][:16]}… — da approvare prima di una nuova versione del Balance")
