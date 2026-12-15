"""
M12-B08 — classificazione delle 167 decisioni pregresse ancora aperte (registro M12-A01), SENZA approvarle.
Legge le schede `### DEC-xxx · Mxx · classe X` di docs/M12_A01_Registro_Decisioni.md e assegna una categoria operativa
secondo lo stato attuale (delibere M12-B05…B08, Balance 3.5.22.15). Scrive docs/M12_B08_Classificazione_Decisioni.csv.
Uso: python3 scripts/m12/b08-classifica-dec.py
"""
import csv, re, collections, json
txt = open("docs/M12_A01_Registro_Decisioni.md", encoding="utf-8").read()
cards = re.split(r"\n### (?=DEC-\d{3})", txt)[1:]
pending = list(json.load(open("docs/Olive_Empire_Balance_v3.5.22.json"))["meta"]["pending_notes"].keys())
G = {}
for m in re.finditer(r"\n## (G\d{2}) — ([^\n]+)", txt): G[m.start()] = (m.group(1), m.group(2))
def group_of(pos):
    k = max([p for p in G if p < pos], default=None); return G[k] if k is not None else ("", "")
P009 = {"DEC-073", "DEC-062", "DEC-078", "DEC-081", "DEC-094", "DEC-115", "DEC-194", "DEC-198"}
P012 = {"DEC-083", "DEC-195"}
N11 = {"DEC-129", "DEC-113", "DEC-103"}
LIQ = {"DEC-241", "DEC-153"}
SUP = {"DEC-040": "livello calcolato dalla progressione (M09-S02)", "DEC-105": "bacino P0-15 approvato e implementato (3.5.22.9)"}
PARZ = {"DEC-125": "C_ref disponibile (DEC-251 approvata, sandbox): la vendita al tick è attiva solo nella sandbox", "DEC-061": "credito fornitori attivo da P0-13; resta la parte dei minimi (P0-14)",
        "DEC-052": "blocco M05 sbloccato dalla 3.5.22.5: testo da aggiornare", "DEC-113": "P0-15 chiuso; resta il modello dei prospect (N11)"}
rows = []; pos = len(txt.split("\n### DEC-")[0])
for c in cards:
    head = c.split("\n", 1)[0]; m = re.match(r"(DEC-\d{3}) · (\S+) · classe (\S+)", head)
    if not m: continue
    dec, mod, cl = m.groups()
    def field(name):
        f = re.search(r"- \*\*" + name + r":\*\* ([^\n]+)", c); return f.group(1).strip() if f else ""
    desc, dep, rec = field("Descrizione"), field("Dipendenze"), field("Raccomandazione")
    g, gname = group_of(txt.find("### " + dec))
    gate = [p for p in pending if p in c]
    if dec in SUP: cat, why = "1 superata — chiusura proposta", SUP[dec]
    elif dec in LIQ: cat, why = "2 liquidazione — resta bloccata", "nessuna liquidazione senza le decisioni L-1…L-13"
    elif dec in P009: cat, why = "3 dipende da P0-09 (matrice)", "decade o si rivede con la matrice validata"
    elif dec in N11: cat, why = "4 dipende da N11 (prospect, agenti, fiere)", PARZ.get(dec, "si sblocca con il modello dei prospect")
    elif dec in P012: cat, why = "5 dipende da P0-12 multiplayer", "attiva solo la calibrazione sandbox; decade con l'offerta NPC approvata per il multiplayer"
    elif dec in PARZ: cat, why = "6 parzialmente superata — testo da aggiornare prima della ratifica", PARZ[dec]
    elif cl == "A": cat, why = "7 tecnica — ratifica singola a basso rischio", "nessun effetto di gioco"
    elif cl == "B": cat, why = "8 applicazione di regola approvata — verifica di conformità", "ratifica dopo controllo del testo normativo"
    elif cl == "C": cat, why = "9 economica — decisione o calibrazione del proprietario", "effetto su costi, ricavi o rischi"
    else: cat, why = "10 gameplay — decisione del proprietario", "effetto sulle possibilità operative"
    rows.append([dec, mod, cl, g, gname, cat, why, "sì" if gate else "", ";".join(gate), desc[:300], dep[:200], rec[:200]])
rows.sort(key=lambda r: r[0])
with open("docs/M12_B08_Classificazione_Decisioni.csv", "w", newline="", encoding="utf-8") as f:
    w = csv.writer(f); w.writerow(["dec", "modulo", "classe_A01", "gruppo", "tema", "categoria_B08", "motivo", "tocca_gate_lancio", "pending_collegati", "descrizione", "dipendenze", "raccomandazione_A01"]); w.writerows(rows)
cnt = collections.Counter(r[5] for r in rows)
print(len(rows), "decisioni"); [print(f"  {k}: {v}") for k, v in sorted(cnt.items(), key=lambda x: int(x[0].split()[0]))]
print("  con parametri pending collegati:", sum(1 for r in rows if r[7]))
