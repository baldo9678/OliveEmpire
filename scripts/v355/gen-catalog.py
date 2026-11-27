#!/usr/bin/env python3
"""
Genera packages/balance/src/v355-data.ts dalle tabelle del documento v3.5.5 (deterministico, nessun arrotondamento nuovo).
Uso: python3 -I scripts/v355/gen-catalog.py docs/v3.5.5/Olive_Empire_v3.5.5_Aggiornamento_Consolidato.md packages/balance/src/v355-data.ts
"""
import json, re, sys

src, out = sys.argv[1], sys.argv[2]
lines = open(src, encoding='utf-8').read().split('\n')

def num(s, thousands=False):
    """Celle numeriche. Il documento usa il punto sia come separatore delle migliaia negli importi in euro e nelle capacità
    (14.500, 1.225.000) sia come separatore decimale nei prezzi €/kg e nelle quote (1.846, 0.320): il chiamante dichiara quale."""
    s = s.strip().replace('%', '')
    if s in ('—', '-', ''): return None
    if thousands:
        assert re.fullmatch(r'\d+|\d{1,3}(\.\d{3})+', s), s
        return int(s.replace('.', ''))
    return float(s) if '.' in s else int(s)
T = lambda s: num(s, True)

def table_after(start_idx):
    """Restituisce le righe (liste di celle) della prima tabella markdown dopo start_idx."""
    i = start_idx
    while i < len(lines) and not lines[i].startswith('|'): i += 1
    rows = []
    while i < len(lines) and lines[i].startswith('|'):
        cells = [c.strip() for c in lines[i].strip().strip('|').split('|')]
        if not all(re.fullmatch(r':?-{3,}:?', c) for c in cells): rows.append(cells)
        i += 1
    return rows[0], rows[1:]

def find(prefix, after=0):
    for i in range(after, len(lines)):
        if lines[i].startswith(prefix): return i
    raise SystemExit(f'sezione non trovata: {prefix}')

slug = {'Nocellara': 'nocellara', 'Cerignola': 'bella_cerignola', 'Coratina': 'coratina', 'Leccino': 'leccino', 'Picual': 'picual', 'Arbequina': 'arbequina',
        'Hojiblanca': 'hojiblanca', 'Manzanilla': 'manzanilla', 'Koroneiki': 'koroneiki', 'Tsounati': 'tsounati', 'Kalamon': 'kalamon', 'Chalkidiki': 'chalkidiki',
        'Hojiblanca T': 'hojiblanca'}
techCode = {'T': 'traditional', 'I': 'intensive', 'S': 'superintensive'}

# §2 catalogo agricolo
h, rows = table_after(find('| Cultivar | Paese | Sistemi'))
cultivars = []
for r in rows:
    cultivars.append({'code': slug[r[0]], 'name': r[0], 'country': r[1], 'systems': [techCode[c] for c in r[2]], 'traditionalKgHa': T(r[3]),
      'oilYield': round(num(r[4]) / 100, 6), 'tableShareT': round(num(r[5]) / 100, 6), 'freshTablePerKg': num(r[6]), 'freshOilPerKg': num(r[7]), 'fruitGrams': num(r[8]),
      'qTable': num(r[9]), 'qOil': num(r[10])})

# §2.1 fasce storiche
h, rows = table_after(find('| Cultivar | Destinazione | Media geometrica'))
bands = [{'cultivar': slug[r[0]], 'use': 'table' if r[1] == 'mensa' else 'oil', 'geoMean': num(r[2]), 'low': num(r[3]), 'high': num(r[4]),
          'sigmaLog': round(num(r[5]) / 100, 6), 'base': num(r[6])} for r in rows]

# §2.2 costi colturali
h, rows = table_after(find('| Cultivar | T €/ha | I €/ha | S €/ha'))
care = {slug[r[0]]: {k: v for k, v in (('traditional', T(r[1]) if r[1] != '—' else None), ('intensive', T(r[2]) if r[2] != '—' else None), ('superintensive', T(r[3]) if r[3] != '—' else None)) if v is not None} for r in rows}

# §3 rinnovo
h, rows = table_after(find('| Cultivar | Fattore rinnovo'))
renewal = {slug[r[0]]: num(r[1]) for r in rows}

# §4 listino terreni: una tabella per cultivar
land = []
sec4 = find('## 4. Listino completo'); end4 = find('### 4.1')
i = sec4
while True:
    try: i = find('### ', i + 1)
    except SystemExit: break
    if i >= end4: break
    name = lines[i][4:].strip()
    h, rows = table_after(i)
    for r in rows:
        perHa = T(r[2])
        totals = [T(x) for x in r[3:8]]
        land.append({'cultivar': slug[name], 'tech': techCode[r[0]], 'age': num(r[1]), 'perHa': perHa, 'totals': totals, 'irr10': round(num(r[8]) / 100, 6)})

# §6.1 linee
h, rows = table_after(find('| SKU | Capacità nominale'))
lines_ = []
for r in rows:
    _, fam, size = r[0].split(':')
    lines_.append({'sku': r[0], 'family': fam, 'size': size, 'capacity': T(r[1]), 'unit': r[2], 'cycleHours': num(r[3]), 'price': T(r[4]),
                   'm2': T(r[5]), 'installHours': T(r[6]), 'setup': T(r[7])})

# §7 metodi
h, rows = table_after(find('| Metodo | Durata h | Resa massa'))
methods = []
for r in rows:
    code = r[0].split()[0]
    ret = [float(x) for x in r[6].split('/')]
    methods.append({'code': code, 'name': ' '.join(r[0].split()[1:]), 'hours': num(r[1]), 'yield': num(r[2]), 'costPerKgM': num(r[3]),
                    'discountFromMonth': num(r[4]), 'endMonth': num(r[5]), 'retention168h': {'ordinary': ret[0], 'climate': ret[1], 'cold': ret[2]}})

# §7.1 whitelist
h, rows = table_after(find('| Cultivar | DO | SV | GR | CA | SS |'))
whitelist = {slug[r[0]]: [m for m, v in zip(['DO', 'SV', 'GR', 'CA', 'SS'], r[1:]) if v == 'sì'] for r in rows}

# §7.2 domanda per prodotto
h, rows = table_after(find('| Cultivar | Metodo | Prodotto | Domanda finale t'))
demand = [{'cultivar': slug[r[0]], 'method': r[1], 'product': r[2], 'tons': float(r[3]), 'selectedPerFinal': float(r[4]), 'oilLPerKg': float(r[5]), 'fillingPerKg': float(r[6])} for r in rows]

# §8 olio
h, rows = table_after(find('| Cultivar | Nov26 low'))
oil = [{'cultivar': slug[r[0]], 'novLow': num(r[1]), 'novHigh': num(r[2]), 'novMid': num(r[3]), 'bulkQ90': num(r[4]), 'retail': num(r[5])} for r in rows]

# §8.1 mensa
h, rows = table_after(find('| Cultivar | Metodo | Prodotto | Ingrosso base'))
tablePrices = [{'cultivar': slug[r[0]], 'method': r[1], 'product': r[2], 'wholesale': num(r[3]), 'retail': num(r[4])} for r in rows]

# §9.1 distretti
h, rows = table_after(find('| ID | Località | Cultivar | Peso'))
districts = [{'id': r[0], 'name': r[1], 'cultivar': slug[r[2]], 'weight': num(r[3]), 'totalHa': float(r[4]), 'productiveHa': float(r[5]), 'reserveHa': float(r[6])} for r in rows]

def ts(name, value, typ):
    return f'export const {name}: {typ} = {json.dumps(value, ensure_ascii=False, indent=1)};\n'

body = ['/* eslint-disable */\n/**\n * GENERATO da scripts/v355/gen-catalog.py dalle tabelle di docs/v3.5.5/Olive_Empire_v3.5.5_Aggiornamento_Consolidato.md.\n'
        ' * Non modificare a mano: correggere il documento o lo script e rigenerare. Valori B del proprietario, senza ricalcoli.\n */\n']
body.append(ts('cultivarTable', cultivars, 'ReadonlyArray<{ code: string; name: string; country: string; systems: string[]; traditionalKgHa: number; oilYield: number; tableShareT: number; freshTablePerKg: number | null; freshOilPerKg: number; fruitGrams: number; qTable: number | null; qOil: number }>'))
body.append(ts('priceBands', bands, "ReadonlyArray<{ cultivar: string; use: 'table' | 'oil'; geoMean: number; low: number; high: number; sigmaLog: number; base: number }>"))
body.append(ts('careCostPerHa', care, 'Readonly<Record<string, Readonly<Record<string, number>>>>'))
body.append(ts('renewalFactor', renewal, 'Readonly<Record<string, number>>'))
body.append(ts('landPriceTable', land, 'ReadonlyArray<{ cultivar: string; tech: string; age: number; perHa: number; totals: number[]; irr10: number }>'))
body.append(ts('lineTable', lines_, 'ReadonlyArray<{ sku: string; family: string; size: string; capacity: number; unit: string; cycleHours: number | null; price: number; m2: number; installHours: number; setup: number }>'))
body.append(ts('tableMethods', methods, 'ReadonlyArray<{ code: string; name: string; hours: number; yield: number; costPerKgM: number; discountFromMonth: number; endMonth: number; retention168h: { ordinary: number; climate: number; cold: number } }>'))
body.append(ts('methodWhitelist', whitelist, 'Readonly<Record<string, string[]>>'))
body.append(ts('tableDemand', demand, 'ReadonlyArray<{ cultivar: string; method: string; product: string; tons: number; selectedPerFinal: number; oilLPerKg: number; fillingPerKg: number }>'))
body.append(ts('oilPrices', oil, 'ReadonlyArray<{ cultivar: string; novLow: number; novHigh: number; novMid: number; bulkQ90: number; retail: number }>'))
body.append(ts('tablePrices', tablePrices, 'ReadonlyArray<{ cultivar: string; method: string; product: string; wholesale: number; retail: number }>'))
body.append(ts('districtTable', districts, 'ReadonlyArray<{ id: string; name: string; cultivar: string; weight: number; totalHa: number; productiveHa: number; reserveHa: number }>'))
open(out, 'w', encoding='utf-8').write('\n'.join(body))
print(f'cultivar {len(cultivars)}, fasce {len(bands)}, terreni {len(land)} profili, linee {len(lines_)}, metodi {len(methods)}, domanda {len(demand)}, mensa {len(tablePrices)}, distretti {len(districts)}')
