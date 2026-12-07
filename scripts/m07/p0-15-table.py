"""P0-15 — tabella completa della proposta (non applicata): clienti per taglia, fabbisogni e volumi per distretto e canale.
Legge pool_per_district e client_needs dal Balance; le quote per taglia sono la PROPOSTA (non normative).
Uso: python3 scripts/m07/p0-15-table.py [BALANCE_JSON]"""
import json, sys
B = json.load(open(sys.argv[1] if len(sys.argv) > 1 else 'docs/Olive_Empire_Balance_v3.5.22.json', encoding='utf-8'))
pool = B['commercial']['pool_per_district']; needs = {n['type']: n for n in B['commercial']['client_needs']}
comm = B['packaging']['commission']
SHARES = {'Privato': (0.60, 0.30, 0.10), 'Gastronomia': (0.50, 0.35, 0.15), 'Ristorante': (0.50, 0.35, 0.15), 'Bar': (0.50, 0.35, 0.15), 'Hotel': (0.50, 0.35, 0.15),
          'Grossista': (0.40, 0.40, 0.20), 'Distributore': (0.40, 0.40, 0.20), 'GDO': (0.30, 0.50, 0.20), 'Private label': (0.30, 0.50, 0.20)}
CHANNEL = {'Privato': 'diretta / ecommerce', 'Gastronomia': 'HoReCa', 'Ristorante': 'HoReCa', 'Bar': 'HoReCa', 'Hotel': 'HoReCa',
           'Grossista': 'distributore', 'Distributore': 'distributore', 'GDO': 'GDO', 'Private label': 'private_label'}
P = lambda v: f"{v*100:.1f}%".replace('.', ',')
COMM = {'diretta / ecommerce': f"{P(comm['diretta'])} / {P(comm['ecommerce'])}", 'HoReCa': f"{P(comm['HoReCa_agent'])} (HoReCa_agent)", 'distributore': P(comm['distributore']),
        'GDO': P(comm['GDO']), 'private_label': P(comm['private_label'])}
it = lambda x: f"{x:,.0f}".replace(',', '.')
dec = lambda x: f"{x:.2f}".replace('.', ',')
dec1 = lambda x: f"{x:.1f}".replace('.', ',')
print('| Tipo | Clienti | Quote P/M/G | Clienti P/M/G | Olio L P/M/G per cliente | Olive kg P/M/G per cliente | Olio atteso L | Olive attese kg | Canale | Commissione |')
print('|---|---:|---|---|---|---|---:|---:|---|---|')
tot = {'oil': 0, 'kg': 0}; by_ch = {}
for t, n in pool.items():
    s = SHARES[t]; nd = needs[t]
    # interi con resti maggiori: la somma per tipo coincide con pool_per_district (nessun cliente in più o in meno)
    raw = [n * x for x in s]; cnt = [int(r) for r in raw]
    for k in sorted(range(3), key=lambda k: (-(raw[k] - cnt[k]), k))[: n - sum(cnt)]: cnt[k] += 1
    oil = sum(c * v for c, v in zip(cnt, nd['oil_L'])) if nd['oil_L'] else 0
    kg = sum(c * v for c, v in zip(cnt, nd['table_kg'])) if nd['table_kg'] else 0
    tot['oil'] += oil; tot['kg'] += kg; ch = CHANNEL[t]; by_ch.setdefault(ch, [0, 0, 0]); by_ch[ch][0] += n; by_ch[ch][1] += oil; by_ch[ch][2] += kg
    print(f"| {t} | {it(n)} | {'/'.join(dec(x) for x in s)} | {'/'.join(it(c) for c in cnt)} | {'/'.join(it(v) for v in nd['oil_L']) if nd['oil_L'] else '—'} | {'/'.join(it(v) for v in nd['table_kg'])} | {it(oil)} | {it(kg)} | {ch} | {COMM[ch]} |")
print(f"| **Totale per distretto** | {it(sum(pool.values()))} | | | | | **{it(tot['oil'])}** | **{it(tot['kg'])}** | | |")
print()
print('| Canale | Clienti | Olio atteso L/annata | Quota olio | Olive attese kg/annata | Quota olive |')
print('|---|---:|---:|---:|---:|---:|')
for ch, (n, oil, kg) in by_ch.items():
    print(f"| {ch} | {it(n)} | {it(oil)} | {dec1(oil/tot['oil']*100)}% | {it(kg)} | {dec1(kg/tot['kg']*100)}% |")
nd = len(B.get('districts', [])) or 48
print(); print(f"Scala: {nd} distretti × {it(tot['oil'])} L = {it(nd*tot['oil'])} L/annata di olio indirizzabile.")
