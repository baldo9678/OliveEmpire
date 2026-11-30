"""M03 — dati per la proposta sulle discrepanze agricole (sola lettura del Balance). Uso: python3 scripts/m03/proposal-data.py"""
import json, collections
from decimal import Decimal, ROUND_HALF_UP
hu = lambda v: int(Decimal(repr(v)).quantize(Decimal('1'), rounding=ROUND_HALF_UP))  # half-up come il motore (Decimal), non l'arrotondamento al pari di Python
b = json.load(open('docs/Olive_Empire_Balance_v3.5.22.json'))
tech, cult, cat = b['agriculture']['tech'], b['cultivars'], b['land']['catalog']
def interp(curve, x):
    if x <= curve[0][0]: return curve[0][1]
    for (x0, y0), (x1, y1) in zip(curve, curve[1:]):
        if x <= x1: return y0 + (y1 - y0) * (x - x0) / (x1 - x0)
    return curve[-1][1]
def potential(s):
    t = tech[s['tecnologia']]
    return s['ha'] * cult[s['cultivar']]['yield_T_kg_ha'] * t['yield_factor'] * interp(t['age_curve'], s['eta_acquisto'])
print('| cultivar | sistema | SKU da 10 ha | età | prezzo base €/ha | potenziale kg/anno | % potenziale a maturità |')
print('|---|---|---|---:|---:|---:|---:|')
for s in sorted(cat, key=lambda s: (s['cultivar'], s['tecnologia'], s['eta_acquisto'])):
    if s['ha'] != b['land']['starter_ha']: continue
    full = s['ha'] * cult[s['cultivar']]['yield_T_kg_ha'] * tech[s['tecnologia']]['yield_factor']
    print(f"| {s['cultivar']} | {s['tecnologia']} | {s['sku']} | {s['eta_acquisto']} | {s['prezzo_base_eur_ha']} | {hu(potential(s)):,} | {potential(s)/full*100:.0f}% |".replace(',', '.'))
missing = []
for k in sorted({(s['cultivar'], s['tecnologia']) for s in cat}):
    if not any(s['ha'] == 10 and (s['cultivar'], s['tecnologia']) == k for s in cat): missing.append(k)
print('\nCombinazioni senza SKU da 10 ha:', missing)
