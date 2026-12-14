"""
M12-B03 — Indicatori economici per scenario di sensibilità P0-12 (da docs/m12-b03/sens/*.json, generati da
tests/integration/m12-b02-sim-5-modelli.test.ts con SIM_PARAMS/SIM_SEASONS/SIM_OUT).
Definizioni (per azienda, sull'orizzonte simulato):
- starter: 250.000 € di liquidità iniziale gratuita (patrimonio iniziale), separata dal capitale investito;
- capitale investito (IC) medio = immobilizzazioni nette + scorte + crediti − debiti commerciali (fine annata, media);
- ROIC = risultato netto cumulato / annate / IC medio (nessun debito finanziario negli scenari: risultato netto ≈ NOPAT);
- ROE = risultato netto cumulato / annate / patrimonio medio;
- OCF = flusso di cassa operativo; payback = prima annata in cui OCF cumulato ≥ investimenti cumulati (−flussi d'investimento);
- liquidità minima = minimo della cassa osservato a ogni passo di 6 h; rischio di insolvenza: alto se < 0, medio se < 15.000 € (riserva);
- prezzo medio / seed: vendite NPC (€/unità) rispetto all'ancora del Balance (fresco 0,795 Coratina / 1,846 Nocellara mensa, sfuso 5,2077, semilavorato GR 3,8239);
- crescita sostenibile = ROE × (1 − distribuzione) con distribuzione nulla (nessun dividendo nel gioco) → ROE.
Uso: python3 scripts/m12/sens-analysis.py [dir] [out_prefix]
"""
import json, sys, pathlib, csv
D = pathlib.Path(sys.argv[1] if len(sys.argv) > 1 else 'docs/m12-b03/sens'); OUT = sys.argv[2] if len(sys.argv) > 2 else 'docs/M12_B03_Sensibilita'
SEED = {('PO', 'fresh_oil'): 0.795, ('PM', 'fresh_table'): 1.846, ('PM', 'fresh_oil'): 1.17, ('FR', 'bulk_oil'): 5.2077, ('IN', 'bulk_oil'): 5.2077, ('ST', 'table_semi'): 3.8239, ('IN', 'fresh_oil'): 0.795}
rows = []
for f in sorted(D.glob('*.json')):
    d = json.load(open(f)); scen = f.stem
    for m, v in d['report'].items():
        S = v['seasons']; n = len(S)
        net = [float(s['income']['netResult']) for s in S]
        ic = [s['fixedNetEur'] + s['inventoryBookEur'] + s['receivablesEur'] - s['tradePayablesEur'] for s in S]
        eq = [s['equityEur'] for s in S]
        ocf = [s['operatingCashFlowEur'] for s in S]; inv = [-s['investingCashFlowEur'] for s in S]
        cum, pay = 0, None
        for i in range(n):
            cum += ocf[i] - inv[i]
            if pay is None and cum >= 0 and sum(inv[:i + 1]) > 0: pay = i + 1
        cmin = min(s['cashMinEur'] for s in S)
        sold = {}; bought = {}
        for s in S:
            for t in s['npcTrades']:
                tgt = sold if t['side'] == 'sell' else bought
                q, e = tgt.get(t['product'], (0, 0)); tgt[t['product']] = (q + t['qty'], e + t['eur'])
        prices = {p: round(e / q / SEED[(m, p)], 3) for p, (q, e) in sold.items() if q > 0 and (m, p) in SEED}
        dem = {}
        for s in S:
            for x in s['npcDemand']:
                a = dem.get(x['product'], [0, 0]); a[0] += x['consumed']; a[1] += x['d0']; dem[x['product']] = a
        util = [s['capacity']['utilization'] for s in S if s['capacity']]
        rows.append({'scenario': scen, 'modello': m, 'annate': n, 'patrimonio_finale': round(eq[-1]), 'patrimonio_generato': round(eq[-1] - 250000),
            'capitale_investito_medio': round(sum(ic) / n), 'investimenti': round(sum(s['investmentsEur'] for s in S)),
            'utile_netto_medio': round(sum(net) / n), 'margine_operativo_medio': round(sum(float(s['income']['ebitda']) for s in S) / n),
            'ROIC': round(sum(net) / n / (sum(ic) / n), 3) if sum(ic) > 0 else None, 'ROE': round(sum(net) / n / (sum(eq) / n), 3),
            'OCF_medio': round(sum(ocf) / n), 'liquidita_minima': round(cmin), 'capitale_circolante_finale': round(S[-1]['workingCapitalEur']),
            'payback_annate': pay, 'utilizzo_impianti': round(sum(util) / len(util), 3) if util else None,
            'acquistato': round(sum(q for q, _ in bought.values())), 'venduto': {p: round(q) for p, (q, _) in sold.items()},
            'prezzo_su_seed': prices, 'domanda_npc_consumata': {p: f"{round(100 * a[0] / a[1], 2)}%" for p, a in dem.items() if a[1] > 0},
            'scarti_kg': sum(s['rejectKg'] for s in S), 'perdite_scorte_eur': round(sum(s['stockLosses'] for s in S)),
            'rischio_insolvenza': 'alto' if cmin < 0 else 'medio' if cmin < 15000 else 'basso', 'crescita_sostenibile': round(sum(net) / n / (sum(eq) / n), 3)})
with open(f'{OUT}.csv', 'w', newline='', encoding='utf-8') as fh:
    w = csv.DictWriter(fh, fieldnames=list(rows[0].keys())); w.writeheader()
    for r in rows: w.writerow({k: (json.dumps(v, ensure_ascii=False) if isinstance(v, dict) else v) for k, v in r.items()})
print(f'{len(rows)} righe → {OUT}.csv')
by = {}
for r in rows: by.setdefault(r['scenario'], {})[r['modello']] = r
models = ['PO', 'PM', 'FR', 'ST', 'IN']
print('| scenario | ' + ' | '.join(f'{m} utile/annata · ROE' for m in models) + ' |')
for s, x in by.items():
    print(f'| {s} | ' + ' | '.join(f"{x[m]['utile_netto_medio']:,} · {x[m]['ROE']:.1%}".replace(',', '.') if m in x else '—' for m in models) + ' |')
