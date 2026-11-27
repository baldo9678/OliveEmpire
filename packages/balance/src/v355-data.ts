/* eslint-disable */
/**
 * GENERATO da scripts/v355/gen-catalog.py dalle tabelle di docs/v3.5.5/Olive_Empire_v3.5.5_Aggiornamento_Consolidato.md.
 * Non modificare a mano: correggere il documento o lo script e rigenerare. Valori B del proprietario, senza ricalcoli.
 */

export const cultivarTable: ReadonlyArray<{ code: string; name: string; country: string; systems: string[]; traditionalKgHa: number; oilYield: number; tableShareT: number; freshTablePerKg: number | null; freshOilPerKg: number; fruitGrams: number; qTable: number | null; qOil: number }> = [
 {
  "code": "nocellara",
  "name": "Nocellara",
  "country": "IT",
  "systems": [
   "traditional"
  ],
  "traditionalKgHa": 7000,
  "oilYield": 0.16,
  "tableShareT": 0.8,
  "freshTablePerKg": 1.846,
  "freshOilPerKg": 1.17,
  "fruitGrams": 8.0,
  "qTable": 97,
  "qOil": 96
 },
 {
  "code": "bella_cerignola",
  "name": "Cerignola",
  "country": "IT",
  "systems": [
   "traditional"
  ],
  "traditionalKgHa": 6000,
  "oilYield": 0.12,
  "tableShareT": 0.85,
  "freshTablePerKg": 2.111,
  "freshOilPerKg": 0.32,
  "fruitGrams": 11.0,
  "qTable": 98,
  "qOil": 85
 },
 {
  "code": "coratina",
  "name": "Coratina",
  "country": "IT",
  "systems": [
   "traditional",
   "intensive"
  ],
  "traditionalKgHa": 6500,
  "oilYield": 0.22,
  "tableShareT": 0.0,
  "freshTablePerKg": null,
  "freshOilPerKg": 0.795,
  "fruitGrams": 4.0,
  "qTable": null,
  "qOil": 98
 },
 {
  "code": "leccino",
  "name": "Leccino",
  "country": "IT",
  "systems": [
   "traditional",
   "intensive"
  ],
  "traditionalKgHa": 7000,
  "oilYield": 0.18,
  "tableShareT": 0.0,
  "freshTablePerKg": null,
  "freshOilPerKg": 0.733,
  "fruitGrams": 3.0,
  "qTable": null,
  "qOil": 95
 },
 {
  "code": "picual",
  "name": "Picual",
  "country": "ES",
  "systems": [
   "intensive"
  ],
  "traditionalKgHa": 7500,
  "oilYield": 0.22,
  "tableShareT": 0.0,
  "freshTablePerKg": null,
  "freshOilPerKg": 0.567,
  "fruitGrams": 3.5,
  "qTable": null,
  "qOil": 95
 },
 {
  "code": "arbequina",
  "name": "Arbequina",
  "country": "ES",
  "systems": [
   "intensive",
   "superintensive"
  ],
  "traditionalKgHa": 6000,
  "oilYield": 0.19,
  "tableShareT": 0.0,
  "freshTablePerKg": null,
  "freshOilPerKg": 0.584,
  "fruitGrams": 2.0,
  "qTable": null,
  "qOil": 94
 },
 {
  "code": "hojiblanca",
  "name": "Hojiblanca",
  "country": "ES",
  "systems": [
   "traditional",
   "intensive"
  ],
  "traditionalKgHa": 7500,
  "oilYield": 0.18,
  "tableShareT": 0.7,
  "freshTablePerKg": 1.262,
  "freshOilPerKg": 0.566,
  "fruitGrams": 5.0,
  "qTable": 94,
  "qOil": 94
 },
 {
  "code": "manzanilla",
  "name": "Manzanilla",
  "country": "ES",
  "systems": [
   "traditional"
  ],
  "traditionalKgHa": 8000,
  "oilYield": 0.17,
  "tableShareT": 0.8,
  "freshTablePerKg": 1.282,
  "freshOilPerKg": 0.43,
  "fruitGrams": 5.0,
  "qTable": 93,
  "qOil": 91
 },
 {
  "code": "koroneiki",
  "name": "Koroneiki",
  "country": "GR",
  "systems": [
   "traditional",
   "intensive",
   "superintensive"
  ],
  "traditionalKgHa": 6500,
  "oilYield": 0.21,
  "tableShareT": 0.0,
  "freshTablePerKg": null,
  "freshOilPerKg": 0.611,
  "fruitGrams": 1.5,
  "qTable": null,
  "qOil": 96
 },
 {
  "code": "tsounati",
  "name": "Tsounati",
  "country": "GR",
  "systems": [
   "traditional"
  ],
  "traditionalKgHa": 8000,
  "oilYield": 0.22,
  "tableShareT": 0.0,
  "freshTablePerKg": null,
  "freshOilPerKg": 0.762,
  "fruitGrams": 3.0,
  "qTable": null,
  "qOil": 95
 },
 {
  "code": "kalamon",
  "name": "Kalamon",
  "country": "GR",
  "systems": [
   "traditional"
  ],
  "traditionalKgHa": 6500,
  "oilYield": 0.19,
  "tableShareT": 0.8,
  "freshTablePerKg": 1.85,
  "freshOilPerKg": 0.48,
  "fruitGrams": 6.0,
  "qTable": 96,
  "qOil": 88
 },
 {
  "code": "chalkidiki",
  "name": "Chalkidiki",
  "country": "GR",
  "systems": [
   "traditional"
  ],
  "traditionalKgHa": 7500,
  "oilYield": 0.16,
  "tableShareT": 0.85,
  "freshTablePerKg": 1.521,
  "freshOilPerKg": 0.4,
  "fruitGrams": 9.0,
  "qTable": 97,
  "qOil": 89
 }
];

export const priceBands: ReadonlyArray<{ cultivar: string; use: 'table' | 'oil'; geoMean: number; low: number; high: number; sigmaLog: number; base: number }> = [
 {
  "cultivar": "nocellara",
  "use": "table",
  "geoMean": 1.896,
  "low": 1.5,
  "high": 2.3,
  "sigmaLog": 0.1299,
  "base": 1.846
 },
 {
  "cultivar": "bella_cerignola",
  "use": "table",
  "geoMean": 1.929,
  "low": 1.5,
  "high": 2.4,
  "sigmaLog": 0.1429,
  "base": 2.111
 },
 {
  "cultivar": "coratina",
  "use": "oil",
  "geoMean": 0.907,
  "low": 0.48,
  "high": 1.3,
  "sigmaLog": 0.3028,
  "base": 0.795
 },
 {
  "cultivar": "leccino",
  "use": "oil",
  "geoMean": 0.895,
  "low": 0.55,
  "high": 1.2,
  "sigmaLog": 0.2371,
  "base": 0.733
 },
 {
  "cultivar": "picual",
  "use": "oil",
  "geoMean": 0.549,
  "low": 0.4,
  "high": 0.7,
  "sigmaLog": 0.1701,
  "base": 0.567
 },
 {
  "cultivar": "arbequina",
  "use": "oil",
  "geoMean": 0.514,
  "low": 0.38,
  "high": 0.65,
  "sigmaLog": 0.1632,
  "base": 0.584
 },
 {
  "cultivar": "hojiblanca",
  "use": "table",
  "geoMean": 0.767,
  "low": 0.4,
  "high": 1.3,
  "sigmaLog": 0.3583,
  "base": 1.262
 },
 {
  "cultivar": "hojiblanca",
  "use": "oil",
  "geoMean": 0.545,
  "low": 0.4,
  "high": 0.7,
  "sigmaLog": 0.1701,
  "base": 0.566
 },
 {
  "cultivar": "manzanilla",
  "use": "table",
  "geoMean": 1.1,
  "low": 0.7,
  "high": 1.45,
  "sigmaLog": 0.2213,
  "base": 1.282
 },
 {
  "cultivar": "koroneiki",
  "use": "oil",
  "geoMean": 0.647,
  "low": 0.45,
  "high": 0.85,
  "sigmaLog": 0.1933,
  "base": 0.611
 },
 {
  "cultivar": "tsounati",
  "use": "oil",
  "geoMean": 0.647,
  "low": 0.45,
  "high": 0.85,
  "sigmaLog": 0.1933,
  "base": 0.762
 },
 {
  "cultivar": "kalamon",
  "use": "table",
  "geoMean": 1.631,
  "low": 1.4,
  "high": 1.9,
  "sigmaLog": 0.0928,
  "base": 1.85
 },
 {
  "cultivar": "chalkidiki",
  "use": "table",
  "geoMean": 1.321,
  "low": 0.9,
  "high": 1.7,
  "sigmaLog": 0.1933,
  "base": 1.521
 },
 {
  "cultivar": "nocellara",
  "use": "oil",
  "geoMean": 1.17,
  "low": 0.8,
  "high": 1.5,
  "sigmaLog": 0.1911,
  "base": 1.17
 }
];

export const careCostPerHa: Readonly<Record<string, Readonly<Record<string, number>>>> = {
 "nocellara": {
  "traditional": 2800
 },
 "bella_cerignola": {
  "traditional": 2800
 },
 "coratina": {
  "traditional": 1900,
  "intensive": 1800
 },
 "leccino": {
  "traditional": 1700,
  "intensive": 1600
 },
 "picual": {
  "intensive": 1700
 },
 "arbequina": {
  "intensive": 1700,
  "superintensive": 1530
 },
 "hojiblanca": {
  "traditional": 2200,
  "intensive": 1700
 },
 "manzanilla": {
  "traditional": 2200
 },
 "koroneiki": {
  "traditional": 1700,
  "intensive": 1600,
  "superintensive": 1530
 },
 "tsounati": {
  "traditional": 1500
 },
 "kalamon": {
  "traditional": 2500
 },
 "chalkidiki": {
  "traditional": 2500
 }
};

export const renewalFactor: Readonly<Record<string, number>> = {
 "nocellara": 1.15,
 "bella_cerignola": 1.2,
 "coratina": 1.0,
 "leccino": 1.0,
 "picual": 1.0,
 "arbequina": 0.9,
 "hojiblanca": 1.0,
 "manzanilla": 1.0,
 "koroneiki": 1.0,
 "tsounati": 1.0,
 "kalamon": 1.1,
 "chalkidiki": 1.1
};

export const landPriceTable: ReadonlyArray<{ cultivar: string; tech: string; age: number; perHa: number; totals: number[]; irr10: number }> = [
 {
  "cultivar": "nocellara",
  "tech": "traditional",
  "age": 5,
  "perHa": 14500,
  "totals": [
   145000,
   217500,
   362500,
   507500,
   725000
  ],
  "irr10": 0.1965
 },
 {
  "cultivar": "nocellara",
  "tech": "traditional",
  "age": 10,
  "perHa": 24000,
  "totals": [
   240000,
   360000,
   600000,
   840000,
   1200000
  ],
  "irr10": 0.209
 },
 {
  "cultivar": "nocellara",
  "tech": "traditional",
  "age": 15,
  "perHa": 29000,
  "totals": [
   290000,
   435000,
   725000,
   1015000,
   1450000
  ],
  "irr10": 0.2128
 },
 {
  "cultivar": "nocellara",
  "tech": "traditional",
  "age": 20,
  "perHa": 29000,
  "totals": [
   290000,
   435000,
   725000,
   1015000,
   1450000
  ],
  "irr10": 0.2128
 },
 {
  "cultivar": "nocellara",
  "tech": "traditional",
  "age": 25,
  "perHa": 29000,
  "totals": [
   290000,
   435000,
   725000,
   1015000,
   1450000
  ],
  "irr10": 0.2128
 },
 {
  "cultivar": "nocellara",
  "tech": "traditional",
  "age": 30,
  "perHa": 29000,
  "totals": [
   290000,
   435000,
   725000,
   1015000,
   1450000
  ],
  "irr10": 0.2128
 },
 {
  "cultivar": "bella_cerignola",
  "tech": "traditional",
  "age": 5,
  "perHa": 14500,
  "totals": [
   145000,
   217500,
   362500,
   507500,
   725000
  ],
  "irr10": 0.1808
 },
 {
  "cultivar": "bella_cerignola",
  "tech": "traditional",
  "age": 10,
  "perHa": 24500,
  "totals": [
   245000,
   367500,
   612500,
   857500,
   1225000
  ],
  "irr10": 0.1853
 },
 {
  "cultivar": "bella_cerignola",
  "tech": "traditional",
  "age": 15,
  "perHa": 29000,
  "totals": [
   290000,
   435000,
   725000,
   1015000,
   1450000
  ],
  "irr10": 0.1908
 },
 {
  "cultivar": "bella_cerignola",
  "tech": "traditional",
  "age": 20,
  "perHa": 29000,
  "totals": [
   290000,
   435000,
   725000,
   1015000,
   1450000
  ],
  "irr10": 0.1908
 },
 {
  "cultivar": "bella_cerignola",
  "tech": "traditional",
  "age": 25,
  "perHa": 29000,
  "totals": [
   290000,
   435000,
   725000,
   1015000,
   1450000
  ],
  "irr10": 0.1908
 },
 {
  "cultivar": "bella_cerignola",
  "tech": "traditional",
  "age": 30,
  "perHa": 29000,
  "totals": [
   290000,
   435000,
   725000,
   1015000,
   1450000
  ],
  "irr10": 0.1908
 },
 {
  "cultivar": "coratina",
  "tech": "traditional",
  "age": 5,
  "perHa": 15500,
  "totals": [
   155000,
   232500,
   387500,
   542500,
   775000
  ],
  "irr10": 0.0834
 },
 {
  "cultivar": "coratina",
  "tech": "traditional",
  "age": 10,
  "perHa": 23500,
  "totals": [
   235000,
   352500,
   587500,
   822500,
   1175000
  ],
  "irr10": 0.0835
 },
 {
  "cultivar": "coratina",
  "tech": "traditional",
  "age": 15,
  "perHa": 26500,
  "totals": [
   265000,
   397500,
   662500,
   927500,
   1325000
  ],
  "irr10": 0.0848
 },
 {
  "cultivar": "coratina",
  "tech": "traditional",
  "age": 20,
  "perHa": 26500,
  "totals": [
   265000,
   397500,
   662500,
   927500,
   1325000
  ],
  "irr10": 0.0848
 },
 {
  "cultivar": "coratina",
  "tech": "traditional",
  "age": 25,
  "perHa": 26500,
  "totals": [
   265000,
   397500,
   662500,
   927500,
   1325000
  ],
  "irr10": 0.0848
 },
 {
  "cultivar": "coratina",
  "tech": "traditional",
  "age": 30,
  "perHa": 26500,
  "totals": [
   265000,
   397500,
   662500,
   927500,
   1325000
  ],
  "irr10": 0.0848
 },
 {
  "cultivar": "coratina",
  "tech": "intensive",
  "age": 1,
  "perHa": 12000,
  "totals": [
   120000,
   180000,
   300000,
   420000,
   600000
  ],
  "irr10": 0.1568
 },
 {
  "cultivar": "coratina",
  "tech": "intensive",
  "age": 3,
  "perHa": 16500,
  "totals": [
   165000,
   247500,
   412500,
   577500,
   825000
  ],
  "irr10": 0.1751
 },
 {
  "cultivar": "coratina",
  "tech": "intensive",
  "age": 5,
  "perHa": 21500,
  "totals": [
   215000,
   322500,
   537500,
   752500,
   1075000
  ],
  "irr10": 0.1783
 },
 {
  "cultivar": "leccino",
  "tech": "traditional",
  "age": 5,
  "perHa": 15500,
  "totals": [
   155000,
   232500,
   387500,
   542500,
   775000
  ],
  "irr10": 0.0894
 },
 {
  "cultivar": "leccino",
  "tech": "traditional",
  "age": 10,
  "perHa": 23000,
  "totals": [
   230000,
   345000,
   575000,
   805000,
   1150000
  ],
  "irr10": 0.0916
 },
 {
  "cultivar": "leccino",
  "tech": "traditional",
  "age": 15,
  "perHa": 26500,
  "totals": [
   265000,
   397500,
   662500,
   927500,
   1325000
  ],
  "irr10": 0.0908
 },
 {
  "cultivar": "leccino",
  "tech": "traditional",
  "age": 20,
  "perHa": 26500,
  "totals": [
   265000,
   397500,
   662500,
   927500,
   1325000
  ],
  "irr10": 0.0908
 },
 {
  "cultivar": "leccino",
  "tech": "traditional",
  "age": 25,
  "perHa": 26500,
  "totals": [
   265000,
   397500,
   662500,
   927500,
   1325000
  ],
  "irr10": 0.0908
 },
 {
  "cultivar": "leccino",
  "tech": "traditional",
  "age": 30,
  "perHa": 26500,
  "totals": [
   265000,
   397500,
   662500,
   927500,
   1325000
  ],
  "irr10": 0.0908
 },
 {
  "cultivar": "leccino",
  "tech": "intensive",
  "age": 1,
  "perHa": 12000,
  "totals": [
   120000,
   180000,
   300000,
   420000,
   600000
  ],
  "irr10": 0.1624
 },
 {
  "cultivar": "leccino",
  "tech": "intensive",
  "age": 3,
  "perHa": 16500,
  "totals": [
   165000,
   247500,
   412500,
   577500,
   825000
  ],
  "irr10": 0.1809
 },
 {
  "cultivar": "leccino",
  "tech": "intensive",
  "age": 5,
  "perHa": 21500,
  "totals": [
   215000,
   322500,
   537500,
   752500,
   1075000
  ],
  "irr10": 0.1841
 },
 {
  "cultivar": "picual",
  "tech": "intensive",
  "age": 1,
  "perHa": 12000,
  "totals": [
   120000,
   180000,
   300000,
   420000,
   600000
  ],
  "irr10": 0.1244
 },
 {
  "cultivar": "picual",
  "tech": "intensive",
  "age": 3,
  "perHa": 16500,
  "totals": [
   165000,
   247500,
   412500,
   577500,
   825000
  ],
  "irr10": 0.1348
 },
 {
  "cultivar": "picual",
  "tech": "intensive",
  "age": 5,
  "perHa": 21000,
  "totals": [
   210000,
   315000,
   525000,
   735000,
   1050000
  ],
  "irr10": 0.1362
 },
 {
  "cultivar": "arbequina",
  "tech": "intensive",
  "age": 1,
  "perHa": 12000,
  "totals": [
   120000,
   180000,
   300000,
   420000,
   600000
  ],
  "irr10": 0.0911
 },
 {
  "cultivar": "arbequina",
  "tech": "intensive",
  "age": 3,
  "perHa": 16500,
  "totals": [
   165000,
   247500,
   412500,
   577500,
   825000
  ],
  "irr10": 0.0957
 },
 {
  "cultivar": "arbequina",
  "tech": "intensive",
  "age": 5,
  "perHa": 20500,
  "totals": [
   205000,
   307500,
   512500,
   717500,
   1025000
  ],
  "irr10": 0.0959
 },
 {
  "cultivar": "arbequina",
  "tech": "superintensive",
  "age": 1,
  "perHa": 19500,
  "totals": [
   195000,
   292500,
   487500,
   682500,
   975000
  ],
  "irr10": 0.1308
 },
 {
  "cultivar": "arbequina",
  "tech": "superintensive",
  "age": 3,
  "perHa": 27000,
  "totals": [
   270000,
   405000,
   675000,
   945000,
   1350000
  ],
  "irr10": 0.1296
 },
 {
  "cultivar": "arbequina",
  "tech": "superintensive",
  "age": 5,
  "perHa": 30500,
  "totals": [
   305000,
   457500,
   762500,
   1067500,
   1525000
  ],
  "irr10": 0.1252
 },
 {
  "cultivar": "hojiblanca",
  "tech": "traditional",
  "age": 5,
  "perHa": 15000,
  "totals": [
   150000,
   225000,
   375000,
   525000,
   750000
  ],
  "irr10": 0.0985
 },
 {
  "cultivar": "hojiblanca",
  "tech": "traditional",
  "age": 10,
  "perHa": 23000,
  "totals": [
   230000,
   345000,
   575000,
   805000,
   1150000
  ],
  "irr10": 0.1005
 },
 {
  "cultivar": "hojiblanca",
  "tech": "traditional",
  "age": 15,
  "perHa": 27000,
  "totals": [
   270000,
   405000,
   675000,
   945000,
   1350000
  ],
  "irr10": 0.0999
 },
 {
  "cultivar": "hojiblanca",
  "tech": "traditional",
  "age": 20,
  "perHa": 27000,
  "totals": [
   270000,
   405000,
   675000,
   945000,
   1350000
  ],
  "irr10": 0.0999
 },
 {
  "cultivar": "hojiblanca",
  "tech": "traditional",
  "age": 25,
  "perHa": 27000,
  "totals": [
   270000,
   405000,
   675000,
   945000,
   1350000
  ],
  "irr10": 0.0999
 },
 {
  "cultivar": "hojiblanca",
  "tech": "traditional",
  "age": 30,
  "perHa": 27000,
  "totals": [
   270000,
   405000,
   675000,
   945000,
   1350000
  ],
  "irr10": 0.0999
 },
 {
  "cultivar": "hojiblanca",
  "tech": "intensive",
  "age": 1,
  "perHa": 12000,
  "totals": [
   120000,
   180000,
   300000,
   420000,
   600000
  ],
  "irr10": 0.1241
 },
 {
  "cultivar": "hojiblanca",
  "tech": "intensive",
  "age": 3,
  "perHa": 16500,
  "totals": [
   165000,
   247500,
   412500,
   577500,
   825000
  ],
  "irr10": 0.1345
 },
 {
  "cultivar": "hojiblanca",
  "tech": "intensive",
  "age": 5,
  "perHa": 21000,
  "totals": [
   210000,
   315000,
   525000,
   735000,
   1050000
  ],
  "irr10": 0.1358
 },
 {
  "cultivar": "manzanilla",
  "tech": "traditional",
  "age": 5,
  "perHa": 14500,
  "totals": [
   145000,
   217500,
   362500,
   507500,
   725000
  ],
  "irr10": 0.1263
 },
 {
  "cultivar": "manzanilla",
  "tech": "traditional",
  "age": 10,
  "perHa": 23000,
  "totals": [
   230000,
   345000,
   575000,
   805000,
   1150000
  ],
  "irr10": 0.1307
 },
 {
  "cultivar": "manzanilla",
  "tech": "traditional",
  "age": 15,
  "perHa": 27000,
  "totals": [
   270000,
   405000,
   675000,
   945000,
   1350000
  ],
  "irr10": 0.1326
 },
 {
  "cultivar": "manzanilla",
  "tech": "traditional",
  "age": 20,
  "perHa": 27000,
  "totals": [
   270000,
   405000,
   675000,
   945000,
   1350000
  ],
  "irr10": 0.1326
 },
 {
  "cultivar": "manzanilla",
  "tech": "traditional",
  "age": 25,
  "perHa": 27000,
  "totals": [
   270000,
   405000,
   675000,
   945000,
   1350000
  ],
  "irr10": 0.1326
 },
 {
  "cultivar": "manzanilla",
  "tech": "traditional",
  "age": 30,
  "perHa": 27000,
  "totals": [
   270000,
   405000,
   675000,
   945000,
   1350000
  ],
  "irr10": 0.1326
 },
 {
  "cultivar": "koroneiki",
  "tech": "traditional",
  "age": 5,
  "perHa": 17500,
  "totals": [
   175000,
   262500,
   437500,
   612500,
   875000
  ],
  "irr10": 0.0468
 },
 {
  "cultivar": "koroneiki",
  "tech": "traditional",
  "age": 10,
  "perHa": 24500,
  "totals": [
   245000,
   367500,
   612500,
   857500,
   1225000
  ],
  "irr10": 0.0462
 },
 {
  "cultivar": "koroneiki",
  "tech": "traditional",
  "age": 15,
  "perHa": 27000,
  "totals": [
   270000,
   405000,
   675000,
   945000,
   1350000
  ],
  "irr10": 0.0466
 },
 {
  "cultivar": "koroneiki",
  "tech": "traditional",
  "age": 20,
  "perHa": 27000,
  "totals": [
   270000,
   405000,
   675000,
   945000,
   1350000
  ],
  "irr10": 0.0466
 },
 {
  "cultivar": "koroneiki",
  "tech": "traditional",
  "age": 25,
  "perHa": 27000,
  "totals": [
   270000,
   405000,
   675000,
   945000,
   1350000
  ],
  "irr10": 0.0466
 },
 {
  "cultivar": "koroneiki",
  "tech": "traditional",
  "age": 30,
  "perHa": 27000,
  "totals": [
   270000,
   405000,
   675000,
   945000,
   1350000
  ],
  "irr10": 0.0466
 },
 {
  "cultivar": "koroneiki",
  "tech": "intensive",
  "age": 1,
  "perHa": 12000,
  "totals": [
   120000,
   180000,
   300000,
   420000,
   600000
  ],
  "irr10": 0.1162
 },
 {
  "cultivar": "koroneiki",
  "tech": "intensive",
  "age": 3,
  "perHa": 17000,
  "totals": [
   170000,
   255000,
   425000,
   595000,
   850000
  ],
  "irr10": 0.1214
 },
 {
  "cultivar": "koroneiki",
  "tech": "intensive",
  "age": 5,
  "perHa": 21000,
  "totals": [
   210000,
   315000,
   525000,
   735000,
   1050000
  ],
  "irr10": 0.1245
 },
 {
  "cultivar": "koroneiki",
  "tech": "superintensive",
  "age": 1,
  "perHa": 20000,
  "totals": [
   200000,
   300000,
   500000,
   700000,
   1000000
  ],
  "irr10": 0.1529
 },
 {
  "cultivar": "koroneiki",
  "tech": "superintensive",
  "age": 3,
  "perHa": 28000,
  "totals": [
   280000,
   420000,
   700000,
   980000,
   1400000
  ],
  "irr10": 0.1539
 },
 {
  "cultivar": "koroneiki",
  "tech": "superintensive",
  "age": 5,
  "perHa": 32000,
  "totals": [
   320000,
   480000,
   800000,
   1120000,
   1600000
  ],
  "irr10": 0.1495
 },
 {
  "cultivar": "tsounati",
  "tech": "traditional",
  "age": 5,
  "perHa": 14500,
  "totals": [
   145000,
   217500,
   362500,
   507500,
   725000
  ],
  "irr10": 0.1305
 },
 {
  "cultivar": "tsounati",
  "tech": "traditional",
  "age": 10,
  "perHa": 23000,
  "totals": [
   230000,
   345000,
   575000,
   805000,
   1150000
  ],
  "irr10": 0.1318
 },
 {
  "cultivar": "tsounati",
  "tech": "traditional",
  "age": 15,
  "perHa": 26500,
  "totals": [
   265000,
   397500,
   662500,
   927500,
   1325000
  ],
  "irr10": 0.1337
 },
 {
  "cultivar": "tsounati",
  "tech": "traditional",
  "age": 20,
  "perHa": 26500,
  "totals": [
   265000,
   397500,
   662500,
   927500,
   1325000
  ],
  "irr10": 0.1337
 },
 {
  "cultivar": "tsounati",
  "tech": "traditional",
  "age": 25,
  "perHa": 26500,
  "totals": [
   265000,
   397500,
   662500,
   927500,
   1325000
  ],
  "irr10": 0.1337
 },
 {
  "cultivar": "tsounati",
  "tech": "traditional",
  "age": 30,
  "perHa": 26500,
  "totals": [
   265000,
   397500,
   662500,
   927500,
   1325000
  ],
  "irr10": 0.1337
 },
 {
  "cultivar": "kalamon",
  "tech": "traditional",
  "age": 5,
  "perHa": 14500,
  "totals": [
   145000,
   217500,
   362500,
   507500,
   725000
  ],
  "irr10": 0.1657
 },
 {
  "cultivar": "kalamon",
  "tech": "traditional",
  "age": 10,
  "perHa": 24000,
  "totals": [
   240000,
   360000,
   600000,
   840000,
   1200000
  ],
  "irr10": 0.1703
 },
 {
  "cultivar": "kalamon",
  "tech": "traditional",
  "age": 15,
  "perHa": 28500,
  "totals": [
   285000,
   427500,
   712500,
   997500,
   1425000
  ],
  "irr10": 0.1736
 },
 {
  "cultivar": "kalamon",
  "tech": "traditional",
  "age": 20,
  "perHa": 28500,
  "totals": [
   285000,
   427500,
   712500,
   997500,
   1425000
  ],
  "irr10": 0.1736
 },
 {
  "cultivar": "kalamon",
  "tech": "traditional",
  "age": 25,
  "perHa": 28500,
  "totals": [
   285000,
   427500,
   712500,
   997500,
   1425000
  ],
  "irr10": 0.1736
 },
 {
  "cultivar": "kalamon",
  "tech": "traditional",
  "age": 30,
  "perHa": 28500,
  "totals": [
   285000,
   427500,
   712500,
   997500,
   1425000
  ],
  "irr10": 0.1736
 },
 {
  "cultivar": "chalkidiki",
  "tech": "traditional",
  "age": 5,
  "perHa": 14500,
  "totals": [
   145000,
   217500,
   362500,
   507500,
   725000
  ],
  "irr10": 0.1546
 },
 {
  "cultivar": "chalkidiki",
  "tech": "traditional",
  "age": 10,
  "perHa": 23500,
  "totals": [
   235000,
   352500,
   587500,
   822500,
   1175000
  ],
  "irr10": 0.1617
 },
 {
  "cultivar": "chalkidiki",
  "tech": "traditional",
  "age": 15,
  "perHa": 28000,
  "totals": [
   280000,
   420000,
   700000,
   980000,
   1400000
  ],
  "irr10": 0.164
 },
 {
  "cultivar": "chalkidiki",
  "tech": "traditional",
  "age": 20,
  "perHa": 28000,
  "totals": [
   280000,
   420000,
   700000,
   980000,
   1400000
  ],
  "irr10": 0.164
 },
 {
  "cultivar": "chalkidiki",
  "tech": "traditional",
  "age": 25,
  "perHa": 28000,
  "totals": [
   280000,
   420000,
   700000,
   980000,
   1400000
  ],
  "irr10": 0.164
 },
 {
  "cultivar": "chalkidiki",
  "tech": "traditional",
  "age": 30,
  "perHa": 28000,
  "totals": [
   280000,
   420000,
   700000,
   980000,
   1400000
  ],
  "irr10": 0.164
 }
];

export const lineTable: ReadonlyArray<{ sku: string; family: string; size: string; capacity: number; unit: string; cycleHours: number | null; price: number; m2: number; installHours: number; setup: number }> = [
 {
  "sku": "LINE:FR:S",
  "family": "FR",
  "size": "S",
  "capacity": 2000,
  "unit": "kg/h",
  "cycleHours": null,
  "price": 80000,
  "m2": 55,
  "installHours": 2,
  "setup": 5
 },
 {
  "sku": "LINE:FR:M",
  "family": "FR",
  "size": "M",
  "capacity": 6000,
  "unit": "kg/h",
  "cycleHours": null,
  "price": 185000,
  "m2": 110,
  "installHours": 6,
  "setup": 15
 },
 {
  "sku": "LINE:FR:L",
  "family": "FR",
  "size": "L",
  "capacity": 15000,
  "unit": "kg/h",
  "cycleHours": null,
  "price": 395000,
  "m2": 220,
  "installHours": 12,
  "setup": 40
 },
 {
  "sku": "LINE:FR:XL",
  "family": "FR",
  "size": "XL",
  "capacity": 40000,
  "unit": "kg/h",
  "cycleHours": null,
  "price": 850000,
  "m2": 450,
  "installHours": 24,
  "setup": 90
 },
 {
  "sku": "LINE:DO:S",
  "family": "DO",
  "size": "S",
  "capacity": 32000,
  "unit": "kg/ciclo",
  "cycleHours": 21,
  "price": 50000,
  "m2": 60,
  "installHours": 2,
  "setup": 5
 },
 {
  "sku": "LINE:DO:M",
  "family": "DO",
  "size": "M",
  "capacity": 84000,
  "unit": "kg/ciclo",
  "cycleHours": 21,
  "price": 135000,
  "m2": 130,
  "installHours": 6,
  "setup": 15
 },
 {
  "sku": "LINE:DO:L",
  "family": "DO",
  "size": "L",
  "capacity": 210000,
  "unit": "kg/ciclo",
  "cycleHours": 21,
  "price": 300000,
  "m2": 320,
  "installHours": 12,
  "setup": 40
 },
 {
  "sku": "LINE:DO:XL",
  "family": "DO",
  "size": "XL",
  "capacity": 525000,
  "unit": "kg/ciclo",
  "cycleHours": 21,
  "price": 650000,
  "m2": 750,
  "installHours": 24,
  "setup": 90
 },
 {
  "sku": "LINE:SV:S",
  "family": "SV",
  "size": "S",
  "capacity": 74000,
  "unit": "kg/ciclo",
  "cycleHours": 49,
  "price": 70000,
  "m2": 85,
  "installHours": 2,
  "setup": 5
 },
 {
  "sku": "LINE:SV:M",
  "family": "SV",
  "size": "M",
  "capacity": 196000,
  "unit": "kg/ciclo",
  "cycleHours": 49,
  "price": 170000,
  "m2": 180,
  "installHours": 6,
  "setup": 15
 },
 {
  "sku": "LINE:SV:L",
  "family": "SV",
  "size": "L",
  "capacity": 490000,
  "unit": "kg/ciclo",
  "cycleHours": 49,
  "price": 380000,
  "m2": 430,
  "installHours": 12,
  "setup": 40
 },
 {
  "sku": "LINE:SV:XL",
  "family": "SV",
  "size": "XL",
  "capacity": 1225000,
  "unit": "kg/ciclo",
  "cycleHours": 49,
  "price": 850000,
  "m2": 1050,
  "installHours": 24,
  "setup": 90
 },
 {
  "sku": "LINE:GR:S",
  "family": "GR",
  "size": "S",
  "capacity": 168000,
  "unit": "kg/ciclo",
  "cycleHours": 112,
  "price": 90000,
  "m2": 125,
  "installHours": 2,
  "setup": 5
 },
 {
  "sku": "LINE:GR:M",
  "family": "GR",
  "size": "M",
  "capacity": 448000,
  "unit": "kg/ciclo",
  "cycleHours": 112,
  "price": 225000,
  "m2": 270,
  "installHours": 6,
  "setup": 15
 },
 {
  "sku": "LINE:GR:L",
  "family": "GR",
  "size": "L",
  "capacity": 1120000,
  "unit": "kg/ciclo",
  "cycleHours": 112,
  "price": 520000,
  "m2": 650,
  "installHours": 12,
  "setup": 40
 },
 {
  "sku": "LINE:GR:XL",
  "family": "GR",
  "size": "XL",
  "capacity": 2800000,
  "unit": "kg/ciclo",
  "cycleHours": 112,
  "price": 1150000,
  "m2": 1500,
  "installHours": 24,
  "setup": 90
 },
 {
  "sku": "LINE:CA:S",
  "family": "CA",
  "size": "S",
  "capacity": 42000,
  "unit": "kg/ciclo",
  "cycleHours": 28,
  "price": 100000,
  "m2": 85,
  "installHours": 2,
  "setup": 5
 },
 {
  "sku": "LINE:CA:M",
  "family": "CA",
  "size": "M",
  "capacity": 112000,
  "unit": "kg/ciclo",
  "cycleHours": 28,
  "price": 240000,
  "m2": 180,
  "installHours": 6,
  "setup": 15
 },
 {
  "sku": "LINE:CA:L",
  "family": "CA",
  "size": "L",
  "capacity": 280000,
  "unit": "kg/ciclo",
  "cycleHours": 28,
  "price": 550000,
  "m2": 440,
  "installHours": 12,
  "setup": 40
 },
 {
  "sku": "LINE:CA:XL",
  "family": "CA",
  "size": "XL",
  "capacity": 750000,
  "unit": "kg/ciclo",
  "cycleHours": 28,
  "price": 1250000,
  "m2": 1050,
  "installHours": 24,
  "setup": 90
 },
 {
  "sku": "LINE:SS:S",
  "family": "SS",
  "size": "S",
  "capacity": 63000,
  "unit": "kg/ciclo",
  "cycleHours": 42,
  "price": 70000,
  "m2": 95,
  "installHours": 2,
  "setup": 5
 },
 {
  "sku": "LINE:SS:M",
  "family": "SS",
  "size": "M",
  "capacity": 168000,
  "unit": "kg/ciclo",
  "cycleHours": 42,
  "price": 160000,
  "m2": 210,
  "installHours": 6,
  "setup": 15
 },
 {
  "sku": "LINE:SS:L",
  "family": "SS",
  "size": "L",
  "capacity": 420000,
  "unit": "kg/ciclo",
  "cycleHours": 42,
  "price": 370000,
  "m2": 520,
  "installHours": 12,
  "setup": 40
 },
 {
  "sku": "LINE:SS:XL",
  "family": "SS",
  "size": "XL",
  "capacity": 1050000,
  "unit": "kg/ciclo",
  "cycleHours": 42,
  "price": 850000,
  "m2": 1250,
  "installHours": 24,
  "setup": 90
 },
 {
  "sku": "LINE:SC:S",
  "family": "SC",
  "size": "S",
  "capacity": 500,
  "unit": "kg/h",
  "cycleHours": null,
  "price": 6000,
  "m2": 10,
  "installHours": 2,
  "setup": 5
 },
 {
  "sku": "LINE:SC:M",
  "family": "SC",
  "size": "M",
  "capacity": 1500,
  "unit": "kg/h",
  "cycleHours": null,
  "price": 15000,
  "m2": 25,
  "installHours": 6,
  "setup": 15
 },
 {
  "sku": "LINE:SC:L",
  "family": "SC",
  "size": "L",
  "capacity": 4000,
  "unit": "kg/h",
  "cycleHours": null,
  "price": 35000,
  "m2": 55,
  "installHours": 12,
  "setup": 40
 },
 {
  "sku": "LINE:SC:XL",
  "family": "SC",
  "size": "XL",
  "capacity": 10000,
  "unit": "kg/h",
  "cycleHours": null,
  "price": 75000,
  "m2": 120,
  "installHours": 24,
  "setup": 90
 },
 {
  "sku": "LINE:DN:S",
  "family": "DN",
  "size": "S",
  "capacity": 400,
  "unit": "kg/h",
  "cycleHours": null,
  "price": 12000,
  "m2": 15,
  "installHours": 2,
  "setup": 5
 },
 {
  "sku": "LINE:DN:M",
  "family": "DN",
  "size": "M",
  "capacity": 1200,
  "unit": "kg/h",
  "cycleHours": null,
  "price": 30000,
  "m2": 30,
  "installHours": 6,
  "setup": 15
 },
 {
  "sku": "LINE:DN:L",
  "family": "DN",
  "size": "L",
  "capacity": 3000,
  "unit": "kg/h",
  "cycleHours": null,
  "price": 70000,
  "m2": 65,
  "installHours": 12,
  "setup": 40
 },
 {
  "sku": "LINE:DN:XL",
  "family": "DN",
  "size": "XL",
  "capacity": 8000,
  "unit": "kg/h",
  "cycleHours": null,
  "price": 145000,
  "m2": 140,
  "installHours": 24,
  "setup": 90
 },
 {
  "sku": "LINE:AF:S",
  "family": "AF",
  "size": "S",
  "capacity": 500,
  "unit": "kg/h",
  "cycleHours": null,
  "price": 9000,
  "m2": 12,
  "installHours": 2,
  "setup": 5
 },
 {
  "sku": "LINE:AF:M",
  "family": "AF",
  "size": "M",
  "capacity": 1500,
  "unit": "kg/h",
  "cycleHours": null,
  "price": 22000,
  "m2": 25,
  "installHours": 6,
  "setup": 15
 },
 {
  "sku": "LINE:AF:L",
  "family": "AF",
  "size": "L",
  "capacity": 4000,
  "unit": "kg/h",
  "cycleHours": null,
  "price": 50000,
  "m2": 55,
  "installHours": 12,
  "setup": 40
 },
 {
  "sku": "LINE:AF:XL",
  "family": "AF",
  "size": "XL",
  "capacity": 10000,
  "unit": "kg/h",
  "cycleHours": null,
  "price": 110000,
  "m2": 120,
  "installHours": 24,
  "setup": 90
 },
 {
  "sku": "LINE:RI:S",
  "family": "RI",
  "size": "S",
  "capacity": 200,
  "unit": "kg/h",
  "cycleHours": null,
  "price": 18000,
  "m2": 18,
  "installHours": 2,
  "setup": 5
 },
 {
  "sku": "LINE:RI:M",
  "family": "RI",
  "size": "M",
  "capacity": 600,
  "unit": "kg/h",
  "cycleHours": null,
  "price": 45000,
  "m2": 40,
  "installHours": 6,
  "setup": 15
 },
 {
  "sku": "LINE:RI:L",
  "family": "RI",
  "size": "L",
  "capacity": 1500,
  "unit": "kg/h",
  "cycleHours": null,
  "price": 100000,
  "m2": 85,
  "installHours": 12,
  "setup": 40
 },
 {
  "sku": "LINE:RI:XL",
  "family": "RI",
  "size": "XL",
  "capacity": 4000,
  "unit": "kg/h",
  "cycleHours": null,
  "price": 220000,
  "m2": 180,
  "installHours": 24,
  "setup": 90
 },
 {
  "sku": "LINE:CO:S",
  "family": "CO",
  "size": "S",
  "capacity": 800,
  "unit": "kg/h",
  "cycleHours": null,
  "price": 8000,
  "m2": 15,
  "installHours": 2,
  "setup": 5
 },
 {
  "sku": "LINE:CO:M",
  "family": "CO",
  "size": "M",
  "capacity": 2500,
  "unit": "kg/h",
  "cycleHours": null,
  "price": 22000,
  "m2": 35,
  "installHours": 6,
  "setup": 15
 },
 {
  "sku": "LINE:CO:L",
  "family": "CO",
  "size": "L",
  "capacity": 6000,
  "unit": "kg/h",
  "cycleHours": null,
  "price": 50000,
  "m2": 75,
  "installHours": 12,
  "setup": 40
 },
 {
  "sku": "LINE:CO:XL",
  "family": "CO",
  "size": "XL",
  "capacity": 15000,
  "unit": "kg/h",
  "cycleHours": null,
  "price": 110000,
  "m2": 160,
  "installHours": 24,
  "setup": 90
 },
 {
  "sku": "LINE:PT:S",
  "family": "PT",
  "size": "S",
  "capacity": 400,
  "unit": "kg/h",
  "cycleHours": null,
  "price": 10000,
  "m2": 18,
  "installHours": 2,
  "setup": 5
 },
 {
  "sku": "LINE:PT:M",
  "family": "PT",
  "size": "M",
  "capacity": 1200,
  "unit": "kg/h",
  "cycleHours": null,
  "price": 28000,
  "m2": 40,
  "installHours": 6,
  "setup": 15
 },
 {
  "sku": "LINE:PT:L",
  "family": "PT",
  "size": "L",
  "capacity": 3000,
  "unit": "kg/h",
  "cycleHours": null,
  "price": 65000,
  "m2": 90,
  "installHours": 12,
  "setup": 40
 },
 {
  "sku": "LINE:PT:XL",
  "family": "PT",
  "size": "XL",
  "capacity": 8000,
  "unit": "kg/h",
  "cycleHours": null,
  "price": 140000,
  "m2": 190,
  "installHours": 24,
  "setup": 90
 },
 {
  "sku": "LINE:IM:S",
  "family": "IM",
  "size": "S",
  "capacity": 3000,
  "unit": "L/h rif.",
  "cycleHours": null,
  "price": 65000,
  "m2": 55,
  "installHours": 2,
  "setup": 5
 },
 {
  "sku": "LINE:IM:M",
  "family": "IM",
  "size": "M",
  "capacity": 9000,
  "unit": "L/h rif.",
  "cycleHours": null,
  "price": 150000,
  "m2": 110,
  "installHours": 6,
  "setup": 15
 },
 {
  "sku": "LINE:IM:L",
  "family": "IM",
  "size": "L",
  "capacity": 25000,
  "unit": "L/h rif.",
  "cycleHours": null,
  "price": 360000,
  "m2": 240,
  "installHours": 12,
  "setup": 40
 },
 {
  "sku": "LINE:IM:XL",
  "family": "IM",
  "size": "XL",
  "capacity": 60000,
  "unit": "L/h rif.",
  "cycleHours": null,
  "price": 800000,
  "m2": 500,
  "installHours": 24,
  "setup": 90
 },
 {
  "sku": "LINE:CF:S",
  "family": "CF",
  "size": "S",
  "capacity": 3000,
  "unit": "kg/h rif.",
  "cycleHours": null,
  "price": 70000,
  "m2": 65,
  "installHours": 2,
  "setup": 5
 },
 {
  "sku": "LINE:CF:M",
  "family": "CF",
  "size": "M",
  "capacity": 9000,
  "unit": "kg/h rif.",
  "cycleHours": null,
  "price": 170000,
  "m2": 140,
  "installHours": 6,
  "setup": 15
 },
 {
  "sku": "LINE:CF:L",
  "family": "CF",
  "size": "L",
  "capacity": 25000,
  "unit": "kg/h rif.",
  "cycleHours": null,
  "price": 420000,
  "m2": 300,
  "installHours": 12,
  "setup": 40
 },
 {
  "sku": "LINE:CF:XL",
  "family": "CF",
  "size": "XL",
  "capacity": 60000,
  "unit": "kg/h rif.",
  "cycleHours": null,
  "price": 900000,
  "m2": 650,
  "installHours": 24,
  "setup": 90
 },
 {
  "sku": "LINE:ST:S",
  "family": "ST",
  "size": "S",
  "capacity": 2000,
  "unit": "kg/h rif.",
  "cycleHours": 2,
  "price": 180000,
  "m2": 95,
  "installHours": 2,
  "setup": 5
 },
 {
  "sku": "LINE:ST:M",
  "family": "ST",
  "size": "M",
  "capacity": 6000,
  "unit": "kg/h rif.",
  "cycleHours": 2,
  "price": 410000,
  "m2": 200,
  "installHours": 6,
  "setup": 15
 },
 {
  "sku": "LINE:ST:L",
  "family": "ST",
  "size": "L",
  "capacity": 18000,
  "unit": "kg/h rif.",
  "cycleHours": 2,
  "price": 950000,
  "m2": 450,
  "installHours": 12,
  "setup": 40
 },
 {
  "sku": "LINE:ST:XL",
  "family": "ST",
  "size": "XL",
  "capacity": 45000,
  "unit": "kg/h rif.",
  "cycleHours": 2,
  "price": 2100000,
  "m2": 1000,
  "installHours": 24,
  "setup": 90
 }
];

export const tableMethods: ReadonlyArray<{ code: string; name: string; hours: number; yield: number; costPerKgM: number; discountFromMonth: number; endMonth: number; retention168h: { ordinary: number; climate: number; cold: number } }> = [
 {
  "code": "DO",
  "name": "Castelvetrano",
  "hours": 21,
  "yield": 0.9,
  "costPerKgM": 0.24,
  "discountFromMonth": 12,
  "endMonth": 18,
  "retention168h": {
   "ordinary": 0.9,
   "climate": 0.95,
   "cold": 0.97
  }
 },
 {
  "code": "SV",
  "name": "Sivigliana",
  "hours": 49,
  "yield": 0.85,
  "costPerKgM": 0.32,
  "discountFromMonth": 14,
  "endMonth": 21,
  "retention168h": {
   "ordinary": 0.94,
   "climate": 0.97,
   "cold": 0.98
  }
 },
 {
  "code": "GR",
  "name": "Greco naturale",
  "hours": 112,
  "yield": 0.9,
  "costPerKgM": 0.25,
  "discountFromMonth": 18,
  "endMonth": 24,
  "retention168h": {
   "ordinary": 0.94,
   "climate": 0.97,
   "cold": 0.98
  }
 },
 {
  "code": "CA",
  "name": "Californiana",
  "hours": 28,
  "yield": 0.85,
  "costPerKgM": 0.45,
  "discountFromMonth": 10,
  "endMonth": 16,
  "retention168h": {
   "ordinary": 0.91,
   "climate": 0.95,
   "cold": 0.97
  }
 },
 {
  "code": "SS",
  "name": "Sale secco",
  "hours": 42,
  "yield": 0.65,
  "costPerKgM": 0.3,
  "discountFromMonth": 14,
  "endMonth": 21,
  "retention168h": {
   "ordinary": 0.95,
   "climate": 0.97,
   "cold": 0.98
  }
 }
];

export const methodWhitelist: Readonly<Record<string, string[]>> = {
 "nocellara": [
  "DO",
  "SV",
  "GR",
  "SS"
 ],
 "bella_cerignola": [
  "SV",
  "GR",
  "CA"
 ],
 "hojiblanca": [
  "SV",
  "GR",
  "CA"
 ],
 "manzanilla": [
  "SV",
  "GR",
  "CA"
 ],
 "kalamon": [
  "GR",
  "SS"
 ],
 "chalkidiki": [
  "SV",
  "GR",
  "SS"
 ]
};

export const tableDemand: ReadonlyArray<{ cultivar: string; method: string; product: string; tons: number; selectedPerFinal: number; oilLPerKg: number; fillingPerKg: number }> = [
 {
  "cultivar": "nocellara",
  "method": "DO",
  "product": "intere",
  "tons": 63000.0,
  "selectedPerFinal": 1.11111111,
  "oilLPerKg": 0.0,
  "fillingPerKg": 0.0
 },
 {
  "cultivar": "nocellara",
  "method": "DO",
  "product": "schiacciate",
  "tons": 27000.0,
  "selectedPerFinal": 1.13378685,
  "oilLPerKg": 0.0,
  "fillingPerKg": 0.0
 },
 {
  "cultivar": "nocellara",
  "method": "GR",
  "product": "intere",
  "tons": 1950.0,
  "selectedPerFinal": 1.11111111,
  "oilLPerKg": 0.0,
  "fillingPerKg": 0.0
 },
 {
  "cultivar": "nocellara",
  "method": "GR",
  "product": "marinate",
  "tons": 750.0,
  "selectedPerFinal": 1.11111111,
  "oilLPerKg": 0.02,
  "fillingPerKg": 0.0
 },
 {
  "cultivar": "nocellara",
  "method": "GR",
  "product": "denocciolate",
  "tons": 300.0,
  "selectedPerFinal": 1.35501355,
  "oilLPerKg": 0.0,
  "fillingPerKg": 0.0
 },
 {
  "cultivar": "nocellara",
  "method": "SS",
  "product": "intere",
  "tons": 1000.0,
  "selectedPerFinal": 1.53846154,
  "oilLPerKg": 0.0,
  "fillingPerKg": 0.0
 },
 {
  "cultivar": "nocellara",
  "method": "SV",
  "product": "intere",
  "tons": 6547.058582,
  "selectedPerFinal": 1.17647059,
  "oilLPerKg": 0.0,
  "fillingPerKg": 0.0
 },
 {
  "cultivar": "nocellara",
  "method": "SV",
  "product": "denocciolate",
  "tons": 7365.440905,
  "selectedPerFinal": 1.43472023,
  "oilLPerKg": 0.0,
  "fillingPerKg": 0.0
 },
 {
  "cultivar": "nocellara",
  "method": "SV",
  "product": "condite",
  "tons": 1636.764646,
  "selectedPerFinal": 1.43472023,
  "oilLPerKg": 0.02,
  "fillingPerKg": 0.0
 },
 {
  "cultivar": "nocellara",
  "method": "SV",
  "product": "pate",
  "tons": 818.382323,
  "selectedPerFinal": 1.36432125,
  "oilLPerKg": 0.09509319,
  "fillingPerKg": 0.0
 },
 {
  "cultivar": "bella_cerignola",
  "method": "CA",
  "product": "intere",
  "tons": 7000.0,
  "selectedPerFinal": 1.17647059,
  "oilLPerKg": 0.0,
  "fillingPerKg": 0.0
 },
 {
  "cultivar": "bella_cerignola",
  "method": "CA",
  "product": "denocciolate",
  "tons": 8400.0,
  "selectedPerFinal": 1.43472023,
  "oilLPerKg": 0.0,
  "fillingPerKg": 0.0
 },
 {
  "cultivar": "bella_cerignola",
  "method": "CA",
  "product": "affettate",
  "tons": 12600.0,
  "selectedPerFinal": 1.46400023,
  "oilLPerKg": 0.0,
  "fillingPerKg": 0.0
 },
 {
  "cultivar": "bella_cerignola",
  "method": "GR",
  "product": "intere",
  "tons": 975.0,
  "selectedPerFinal": 1.11111111,
  "oilLPerKg": 0.0,
  "fillingPerKg": 0.0
 },
 {
  "cultivar": "bella_cerignola",
  "method": "GR",
  "product": "marinate",
  "tons": 375.0,
  "selectedPerFinal": 1.11111111,
  "oilLPerKg": 0.02,
  "fillingPerKg": 0.0
 },
 {
  "cultivar": "bella_cerignola",
  "method": "GR",
  "product": "denocciolate",
  "tons": 150.0,
  "selectedPerFinal": 1.35501355,
  "oilLPerKg": 0.0,
  "fillingPerKg": 0.0
 },
 {
  "cultivar": "bella_cerignola",
  "method": "SV",
  "product": "intere",
  "tons": 23185.716185,
  "selectedPerFinal": 1.17647059,
  "oilLPerKg": 0.0,
  "fillingPerKg": 0.0
 },
 {
  "cultivar": "bella_cerignola",
  "method": "SV",
  "product": "denocciolate",
  "tons": 26083.930708,
  "selectedPerFinal": 1.43472023,
  "oilLPerKg": 0.0,
  "fillingPerKg": 0.0
 },
 {
  "cultivar": "bella_cerignola",
  "method": "SV",
  "product": "condite",
  "tons": 5796.429046,
  "selectedPerFinal": 1.43472023,
  "oilLPerKg": 0.02,
  "fillingPerKg": 0.0
 },
 {
  "cultivar": "bella_cerignola",
  "method": "SV",
  "product": "pate",
  "tons": 2898.214523,
  "selectedPerFinal": 1.36432125,
  "oilLPerKg": 0.09509319,
  "fillingPerKg": 0.0
 },
 {
  "cultivar": "hojiblanca",
  "method": "CA",
  "product": "intere",
  "tons": 25000.0,
  "selectedPerFinal": 1.17647059,
  "oilLPerKg": 0.0,
  "fillingPerKg": 0.0
 },
 {
  "cultivar": "hojiblanca",
  "method": "CA",
  "product": "denocciolate",
  "tons": 30000.0,
  "selectedPerFinal": 1.43472023,
  "oilLPerKg": 0.0,
  "fillingPerKg": 0.0
 },
 {
  "cultivar": "hojiblanca",
  "method": "CA",
  "product": "affettate",
  "tons": 45000.0,
  "selectedPerFinal": 1.46400023,
  "oilLPerKg": 0.0,
  "fillingPerKg": 0.0
 },
 {
  "cultivar": "hojiblanca",
  "method": "GR",
  "product": "intere",
  "tons": 975.0,
  "selectedPerFinal": 1.11111111,
  "oilLPerKg": 0.0,
  "fillingPerKg": 0.0
 },
 {
  "cultivar": "hojiblanca",
  "method": "GR",
  "product": "marinate",
  "tons": 375.0,
  "selectedPerFinal": 1.11111111,
  "oilLPerKg": 0.02,
  "fillingPerKg": 0.0
 },
 {
  "cultivar": "hojiblanca",
  "method": "GR",
  "product": "denocciolate",
  "tons": 150.0,
  "selectedPerFinal": 1.35501355,
  "oilLPerKg": 0.0,
  "fillingPerKg": 0.0
 },
 {
  "cultivar": "hojiblanca",
  "method": "SV",
  "product": "intere",
  "tons": 41886.758301,
  "selectedPerFinal": 1.17647059,
  "oilLPerKg": 0.0,
  "fillingPerKg": 0.0
 },
 {
  "cultivar": "hojiblanca",
  "method": "SV",
  "product": "denocciolate",
  "tons": 47122.603089,
  "selectedPerFinal": 1.43472023,
  "oilLPerKg": 0.0,
  "fillingPerKg": 0.0
 },
 {
  "cultivar": "hojiblanca",
  "method": "SV",
  "product": "condite",
  "tons": 10471.689575,
  "selectedPerFinal": 1.43472023,
  "oilLPerKg": 0.02,
  "fillingPerKg": 0.0
 },
 {
  "cultivar": "hojiblanca",
  "method": "SV",
  "product": "pate",
  "tons": 5235.844788,
  "selectedPerFinal": 1.36432125,
  "oilLPerKg": 0.09509319,
  "fillingPerKg": 0.0
 },
 {
  "cultivar": "manzanilla",
  "method": "CA",
  "product": "intere",
  "tons": 17500.0,
  "selectedPerFinal": 1.17647059,
  "oilLPerKg": 0.0,
  "fillingPerKg": 0.0
 },
 {
  "cultivar": "manzanilla",
  "method": "CA",
  "product": "denocciolate",
  "tons": 21000.0,
  "selectedPerFinal": 1.43472023,
  "oilLPerKg": 0.0,
  "fillingPerKg": 0.0
 },
 {
  "cultivar": "manzanilla",
  "method": "CA",
  "product": "affettate",
  "tons": 31500.0,
  "selectedPerFinal": 1.46400023,
  "oilLPerKg": 0.0,
  "fillingPerKg": 0.0
 },
 {
  "cultivar": "manzanilla",
  "method": "GR",
  "product": "intere",
  "tons": 650.0,
  "selectedPerFinal": 1.11111111,
  "oilLPerKg": 0.0,
  "fillingPerKg": 0.0
 },
 {
  "cultivar": "manzanilla",
  "method": "GR",
  "product": "marinate",
  "tons": 250.0,
  "selectedPerFinal": 1.11111111,
  "oilLPerKg": 0.02,
  "fillingPerKg": 0.0
 },
 {
  "cultivar": "manzanilla",
  "method": "GR",
  "product": "denocciolate",
  "tons": 100.0,
  "selectedPerFinal": 1.35501355,
  "oilLPerKg": 0.0,
  "fillingPerKg": 0.0
 },
 {
  "cultivar": "manzanilla",
  "method": "SV",
  "product": "intere",
  "tons": 48408.444106,
  "selectedPerFinal": 1.17647059,
  "oilLPerKg": 0.0,
  "fillingPerKg": 0.0
 },
 {
  "cultivar": "manzanilla",
  "method": "SV",
  "product": "denocciolate",
  "tons": 36306.333079,
  "selectedPerFinal": 1.43472023,
  "oilLPerKg": 0.0,
  "fillingPerKg": 0.0
 },
 {
  "cultivar": "manzanilla",
  "method": "SV",
  "product": "condite",
  "tons": 12102.111026,
  "selectedPerFinal": 1.43472023,
  "oilLPerKg": 0.02,
  "fillingPerKg": 0.0
 },
 {
  "cultivar": "manzanilla",
  "method": "SV",
  "product": "pate",
  "tons": 6051.055513,
  "selectedPerFinal": 1.36432125,
  "oilLPerKg": 0.09509319,
  "fillingPerKg": 0.0
 },
 {
  "cultivar": "manzanilla",
  "method": "SV",
  "product": "ripiene",
  "tons": 18153.16654,
  "selectedPerFinal": 1.24758281,
  "oilLPerKg": 0.0,
  "fillingPerKg": 0.13043478
 },
 {
  "cultivar": "kalamon",
  "method": "GR",
  "product": "intere",
  "tons": 81250.0,
  "selectedPerFinal": 1.11111111,
  "oilLPerKg": 0.0,
  "fillingPerKg": 0.0
 },
 {
  "cultivar": "kalamon",
  "method": "GR",
  "product": "marinate",
  "tons": 31250.0,
  "selectedPerFinal": 1.11111111,
  "oilLPerKg": 0.02,
  "fillingPerKg": 0.0
 },
 {
  "cultivar": "kalamon",
  "method": "GR",
  "product": "denocciolate",
  "tons": 12500.0,
  "selectedPerFinal": 1.35501355,
  "oilLPerKg": 0.0,
  "fillingPerKg": 0.0
 },
 {
  "cultivar": "kalamon",
  "method": "SS",
  "product": "intere",
  "tons": 21849.740701,
  "selectedPerFinal": 1.53846154,
  "oilLPerKg": 0.0,
  "fillingPerKg": 0.0
 },
 {
  "cultivar": "chalkidiki",
  "method": "GR",
  "product": "intere",
  "tons": 1950.0,
  "selectedPerFinal": 1.11111111,
  "oilLPerKg": 0.0,
  "fillingPerKg": 0.0
 },
 {
  "cultivar": "chalkidiki",
  "method": "GR",
  "product": "marinate",
  "tons": 750.0,
  "selectedPerFinal": 1.11111111,
  "oilLPerKg": 0.02,
  "fillingPerKg": 0.0
 },
 {
  "cultivar": "chalkidiki",
  "method": "GR",
  "product": "denocciolate",
  "tons": 300.0,
  "selectedPerFinal": 1.35501355,
  "oilLPerKg": 0.0,
  "fillingPerKg": 0.0
 },
 {
  "cultivar": "chalkidiki",
  "method": "SS",
  "product": "intere",
  "tons": 4150.259299,
  "selectedPerFinal": 1.53846154,
  "oilLPerKg": 0.0,
  "fillingPerKg": 0.0
 },
 {
  "cultivar": "chalkidiki",
  "method": "SV",
  "product": "intere",
  "tons": 59972.022826,
  "selectedPerFinal": 1.17647059,
  "oilLPerKg": 0.0,
  "fillingPerKg": 0.0
 },
 {
  "cultivar": "chalkidiki",
  "method": "SV",
  "product": "denocciolate",
  "tons": 44979.017119,
  "selectedPerFinal": 1.43472023,
  "oilLPerKg": 0.0,
  "fillingPerKg": 0.0
 },
 {
  "cultivar": "chalkidiki",
  "method": "SV",
  "product": "condite",
  "tons": 14993.005706,
  "selectedPerFinal": 1.43472023,
  "oilLPerKg": 0.02,
  "fillingPerKg": 0.0
 },
 {
  "cultivar": "chalkidiki",
  "method": "SV",
  "product": "pate",
  "tons": 7496.502853,
  "selectedPerFinal": 1.36432125,
  "oilLPerKg": 0.09509319,
  "fillingPerKg": 0.0
 },
 {
  "cultivar": "chalkidiki",
  "method": "SV",
  "product": "ripiene",
  "tons": 22489.50856,
  "selectedPerFinal": 1.24758281,
  "oilLPerKg": 0.0,
  "fillingPerKg": 0.13043478
 }
];

export const oilPrices: ReadonlyArray<{ cultivar: string; novLow: number; novHigh: number; novMid: number; bulkQ90: number; retail: number }> = [
 {
  "cultivar": "nocellara",
  "novLow": 7.79,
  "novHigh": 9.16,
  "novMid": 8.47,
  "bulkQ90": 8.66,
  "retail": 16.5
 },
 {
  "cultivar": "coratina",
  "novLow": 3.48,
  "novHigh": 4.49,
  "novMid": 3.98,
  "bulkQ90": 4.0,
  "retail": 13.5
 },
 {
  "cultivar": "leccino",
  "novLow": 4.12,
  "novHigh": 5.5,
  "novMid": 4.81,
  "bulkQ90": 4.81,
  "retail": 14.5
 },
 {
  "cultivar": "picual",
  "novLow": 2.84,
  "novHigh": 2.93,
  "novMid": 2.89,
  "bulkQ90": 2.94,
  "retail": 8.0
 },
 {
  "cultivar": "arbequina",
  "novLow": 2.89,
  "novHigh": 3.02,
  "novMid": 2.95,
  "bulkQ90": 3.49,
  "retail": 8.75
 },
 {
  "cultivar": "hojiblanca",
  "novLow": 2.84,
  "novHigh": 2.98,
  "novMid": 2.91,
  "bulkQ90": 3.58,
  "retail": 8.0
 },
 {
  "cultivar": "koroneiki",
  "novLow": 2.75,
  "novHigh": 3.39,
  "novMid": 3.07,
  "bulkQ90": 3.29,
  "retail": 10.75
 },
 {
  "cultivar": "tsounati",
  "novLow": 2.93,
  "novHigh": 3.39,
  "novMid": 3.16,
  "bulkQ90": 3.85,
  "retail": 11.25
 }
];

export const tablePrices: ReadonlyArray<{ cultivar: string; method: string; product: string; wholesale: number; retail: number }> = [
 {
  "cultivar": "nocellara",
  "method": "DO",
  "product": "intere",
  "wholesale": 5.0,
  "retail": 13.75
 },
 {
  "cultivar": "nocellara",
  "method": "DO",
  "product": "schiacciate",
  "wholesale": 5.75,
  "retail": 15.81
 },
 {
  "cultivar": "nocellara",
  "method": "GR",
  "product": "intere",
  "wholesale": 5.0,
  "retail": 13.75
 },
 {
  "cultivar": "nocellara",
  "method": "GR",
  "product": "marinate",
  "wholesale": 7.5,
  "retail": 20.62
 },
 {
  "cultivar": "nocellara",
  "method": "GR",
  "product": "denocciolate",
  "wholesale": 6.75,
  "retail": 18.56
 },
 {
  "cultivar": "nocellara",
  "method": "SS",
  "product": "intere",
  "wholesale": 6.0,
  "retail": 16.5
 },
 {
  "cultivar": "nocellara",
  "method": "SV",
  "product": "intere",
  "wholesale": 5.0,
  "retail": 13.75
 },
 {
  "cultivar": "nocellara",
  "method": "SV",
  "product": "denocciolate",
  "wholesale": 6.75,
  "retail": 18.56
 },
 {
  "cultivar": "nocellara",
  "method": "SV",
  "product": "condite",
  "wholesale": 7.5,
  "retail": 20.62
 },
 {
  "cultivar": "nocellara",
  "method": "SV",
  "product": "pate",
  "wholesale": 10.0,
  "retail": 27.5
 },
 {
  "cultivar": "bella_cerignola",
  "method": "CA",
  "product": "intere",
  "wholesale": 5.5,
  "retail": 15.0
 },
 {
  "cultivar": "bella_cerignola",
  "method": "CA",
  "product": "denocciolate",
  "wholesale": 7.43,
  "retail": 20.25
 },
 {
  "cultivar": "bella_cerignola",
  "method": "CA",
  "product": "affettate",
  "wholesale": 7.7,
  "retail": 21.0
 },
 {
  "cultivar": "bella_cerignola",
  "method": "GR",
  "product": "intere",
  "wholesale": 5.5,
  "retail": 15.0
 },
 {
  "cultivar": "bella_cerignola",
  "method": "GR",
  "product": "marinate",
  "wholesale": 8.25,
  "retail": 22.5
 },
 {
  "cultivar": "bella_cerignola",
  "method": "GR",
  "product": "denocciolate",
  "wholesale": 7.43,
  "retail": 20.25
 },
 {
  "cultivar": "bella_cerignola",
  "method": "SV",
  "product": "intere",
  "wholesale": 5.5,
  "retail": 15.0
 },
 {
  "cultivar": "bella_cerignola",
  "method": "SV",
  "product": "denocciolate",
  "wholesale": 7.43,
  "retail": 20.25
 },
 {
  "cultivar": "bella_cerignola",
  "method": "SV",
  "product": "condite",
  "wholesale": 8.25,
  "retail": 22.5
 },
 {
  "cultivar": "bella_cerignola",
  "method": "SV",
  "product": "pate",
  "wholesale": 11.0,
  "retail": 30.0
 },
 {
  "cultivar": "hojiblanca",
  "method": "CA",
  "product": "intere",
  "wholesale": 2.7,
  "retail": 7.0
 },
 {
  "cultivar": "hojiblanca",
  "method": "CA",
  "product": "denocciolate",
  "wholesale": 3.65,
  "retail": 9.45
 },
 {
  "cultivar": "hojiblanca",
  "method": "CA",
  "product": "affettate",
  "wholesale": 3.78,
  "retail": 9.8
 },
 {
  "cultivar": "hojiblanca",
  "method": "GR",
  "product": "intere",
  "wholesale": 2.7,
  "retail": 7.0
 },
 {
  "cultivar": "hojiblanca",
  "method": "GR",
  "product": "marinate",
  "wholesale": 4.05,
  "retail": 10.5
 },
 {
  "cultivar": "hojiblanca",
  "method": "GR",
  "product": "denocciolate",
  "wholesale": 3.65,
  "retail": 9.45
 },
 {
  "cultivar": "hojiblanca",
  "method": "SV",
  "product": "intere",
  "wholesale": 2.7,
  "retail": 7.0
 },
 {
  "cultivar": "hojiblanca",
  "method": "SV",
  "product": "denocciolate",
  "wholesale": 3.65,
  "retail": 9.45
 },
 {
  "cultivar": "hojiblanca",
  "method": "SV",
  "product": "condite",
  "wholesale": 4.05,
  "retail": 10.5
 },
 {
  "cultivar": "hojiblanca",
  "method": "SV",
  "product": "pate",
  "wholesale": 5.4,
  "retail": 14.0
 },
 {
  "cultivar": "manzanilla",
  "method": "CA",
  "product": "intere",
  "wholesale": 2.95,
  "retail": 7.75
 },
 {
  "cultivar": "manzanilla",
  "method": "CA",
  "product": "denocciolate",
  "wholesale": 3.98,
  "retail": 10.46
 },
 {
  "cultivar": "manzanilla",
  "method": "CA",
  "product": "affettate",
  "wholesale": 4.13,
  "retail": 10.85
 },
 {
  "cultivar": "manzanilla",
  "method": "GR",
  "product": "intere",
  "wholesale": 2.95,
  "retail": 7.75
 },
 {
  "cultivar": "manzanilla",
  "method": "GR",
  "product": "marinate",
  "wholesale": 4.43,
  "retail": 11.62
 },
 {
  "cultivar": "manzanilla",
  "method": "GR",
  "product": "denocciolate",
  "wholesale": 3.98,
  "retail": 10.46
 },
 {
  "cultivar": "manzanilla",
  "method": "SV",
  "product": "intere",
  "wholesale": 2.95,
  "retail": 7.75
 },
 {
  "cultivar": "manzanilla",
  "method": "SV",
  "product": "denocciolate",
  "wholesale": 3.98,
  "retail": 10.46
 },
 {
  "cultivar": "manzanilla",
  "method": "SV",
  "product": "condite",
  "wholesale": 4.43,
  "retail": 11.62
 },
 {
  "cultivar": "manzanilla",
  "method": "SV",
  "product": "pate",
  "wholesale": 5.9,
  "retail": 15.5
 },
 {
  "cultivar": "manzanilla",
  "method": "SV",
  "product": "ripiene",
  "wholesale": 5.16,
  "retail": 13.56
 },
 {
  "cultivar": "kalamon",
  "method": "GR",
  "product": "intere",
  "wholesale": 4.65,
  "retail": 13.0
 },
 {
  "cultivar": "kalamon",
  "method": "GR",
  "product": "marinate",
  "wholesale": 6.98,
  "retail": 19.5
 },
 {
  "cultivar": "kalamon",
  "method": "GR",
  "product": "denocciolate",
  "wholesale": 6.28,
  "retail": 17.55
 },
 {
  "cultivar": "kalamon",
  "method": "SS",
  "product": "intere",
  "wholesale": 5.58,
  "retail": 15.6
 },
 {
  "cultivar": "chalkidiki",
  "method": "GR",
  "product": "intere",
  "wholesale": 3.85,
  "retail": 10.75
 },
 {
  "cultivar": "chalkidiki",
  "method": "GR",
  "product": "marinate",
  "wholesale": 5.78,
  "retail": 16.12
 },
 {
  "cultivar": "chalkidiki",
  "method": "GR",
  "product": "denocciolate",
  "wholesale": 5.2,
  "retail": 14.51
 },
 {
  "cultivar": "chalkidiki",
  "method": "SS",
  "product": "intere",
  "wholesale": 4.62,
  "retail": 12.9
 },
 {
  "cultivar": "chalkidiki",
  "method": "SV",
  "product": "intere",
  "wholesale": 3.85,
  "retail": 10.75
 },
 {
  "cultivar": "chalkidiki",
  "method": "SV",
  "product": "denocciolate",
  "wholesale": 5.2,
  "retail": 14.51
 },
 {
  "cultivar": "chalkidiki",
  "method": "SV",
  "product": "condite",
  "wholesale": 5.78,
  "retail": 16.12
 },
 {
  "cultivar": "chalkidiki",
  "method": "SV",
  "product": "pate",
  "wholesale": 7.7,
  "retail": 21.5
 },
 {
  "cultivar": "chalkidiki",
  "method": "SV",
  "product": "ripiene",
  "wholesale": 6.74,
  "retail": 18.81
 }
];

export const districtTable: ReadonlyArray<{ id: string; name: string; cultivar: string; weight: number; totalHa: number; productiveHa: number; reserveHa: number }> = [
 {
  "id": "IT-NOCELLARA-01",
  "name": "Castelvetrano",
  "cultivar": "nocellara",
  "weight": 0.5,
  "totalHa": 90571.063,
  "productiveHa": 38874.875,
  "reserveHa": 51696.188
 },
 {
  "id": "IT-NOCELLARA-02",
  "name": "Palermo",
  "cultivar": "nocellara",
  "weight": 0.2,
  "totalHa": 36228.425,
  "productiveHa": 15549.95,
  "reserveHa": 20678.475
 },
 {
  "id": "IT-NOCELLARA-03",
  "name": "Agrigento",
  "cultivar": "nocellara",
  "weight": 0.2,
  "totalHa": 36228.425,
  "productiveHa": 15549.95,
  "reserveHa": 20678.475
 },
 {
  "id": "IT-NOCELLARA-04",
  "name": "Catania",
  "cultivar": "nocellara",
  "weight": 0.1,
  "totalHa": 18114.213,
  "productiveHa": 7774.975,
  "reserveHa": 10339.238
 },
 {
  "id": "IT-CERIGNOLA-01",
  "name": "Cerignola",
  "cultivar": "bella_cerignola",
  "weight": 0.35,
  "totalHa": 18058.037,
  "productiveHa": 8057.397,
  "reserveHa": 10000.64
 },
 {
  "id": "IT-CERIGNOLA-02",
  "name": "Stornara",
  "cultivar": "bella_cerignola",
  "weight": 0.25,
  "totalHa": 12898.598,
  "productiveHa": 5755.283,
  "reserveHa": 7143.314
 },
 {
  "id": "IT-CERIGNOLA-03",
  "name": "Orta Nova",
  "cultivar": "bella_cerignola",
  "weight": 0.22,
  "totalHa": 11350.766,
  "productiveHa": 5064.649,
  "reserveHa": 6286.117
 },
 {
  "id": "IT-CERIGNOLA-04",
  "name": "Trinitapoli",
  "cultivar": "bella_cerignola",
  "weight": 0.18,
  "totalHa": 9286.99,
  "productiveHa": 4143.804,
  "reserveHa": 5143.186
 },
 {
  "id": "IT-CORATINA-01",
  "name": "Corato",
  "cultivar": "coratina",
  "weight": 0.35,
  "totalHa": 125274.005,
  "productiveHa": 56144.161,
  "reserveHa": 69129.845
 },
 {
  "id": "IT-CORATINA-02",
  "name": "Andria",
  "cultivar": "coratina",
  "weight": 0.25,
  "totalHa": 89481.432,
  "productiveHa": 40102.972,
  "reserveHa": 49378.461
 },
 {
  "id": "IT-CORATINA-03",
  "name": "Canosa di Puglia",
  "cultivar": "coratina",
  "weight": 0.22,
  "totalHa": 78743.661,
  "productiveHa": 35290.615,
  "reserveHa": 43453.045
 },
 {
  "id": "IT-CORATINA-04",
  "name": "Ruvo di Puglia",
  "cultivar": "coratina",
  "weight": 0.18,
  "totalHa": 64426.631,
  "productiveHa": 28874.14,
  "reserveHa": 35552.492
 },
 {
  "id": "IT-LECCINO-01",
  "name": "Greve in Chianti",
  "cultivar": "leccino",
  "weight": 0.35,
  "totalHa": 142176.054,
  "productiveHa": 63719.167,
  "reserveHa": 78456.887
 },
 {
  "id": "IT-LECCINO-02",
  "name": "Spoleto",
  "cultivar": "leccino",
  "weight": 0.25,
  "totalHa": 101554.324,
  "productiveHa": 45513.69,
  "reserveHa": 56040.634
 },
 {
  "id": "IT-LECCINO-03",
  "name": "Loreto Aprutino",
  "cultivar": "leccino",
  "weight": 0.22,
  "totalHa": 89367.805,
  "productiveHa": 40052.048,
  "reserveHa": 49315.758
 },
 {
  "id": "IT-LECCINO-04",
  "name": "Jesi",
  "cultivar": "leccino",
  "weight": 0.18,
  "totalHa": 73119.113,
  "productiveHa": 32769.857,
  "reserveHa": 40349.256
 },
 {
  "id": "ES-PICUAL-01",
  "name": "Martos",
  "cultivar": "picual",
  "weight": 0.35,
  "totalHa": 210643.819,
  "productiveHa": 65106.5,
  "reserveHa": 145537.319
 },
 {
  "id": "ES-PICUAL-02",
  "name": "Baeza",
  "cultivar": "picual",
  "weight": 0.25,
  "totalHa": 150459.871,
  "productiveHa": 46504.643,
  "reserveHa": 103955.228
 },
 {
  "id": "ES-PICUAL-03",
  "name": "Úbeda",
  "cultivar": "picual",
  "weight": 0.22,
  "totalHa": 132404.686,
  "productiveHa": 40924.086,
  "reserveHa": 91480.601
 },
 {
  "id": "ES-PICUAL-04",
  "name": "Villacarrillo",
  "cultivar": "picual",
  "weight": 0.18,
  "totalHa": 108331.107,
  "productiveHa": 33483.343,
  "reserveHa": 74847.764
 },
 {
  "id": "ES-ARBEQUINA-01",
  "name": "Les Garrigues (Arbeca)",
  "cultivar": "arbequina",
  "weight": 0.35,
  "totalHa": 223651.665,
  "productiveHa": 50117.081,
  "reserveHa": 173534.584
 },
 {
  "id": "ES-ARBEQUINA-02",
  "name": "Siurana (Riudoms)",
  "cultivar": "arbequina",
  "weight": 0.25,
  "totalHa": 159751.189,
  "productiveHa": 35797.915,
  "reserveHa": 123953.274
 },
 {
  "id": "ES-ARBEQUINA-03",
  "name": "Bajo Aragón (Alcañiz)",
  "cultivar": "arbequina",
  "weight": 0.22,
  "totalHa": 140581.047,
  "productiveHa": 31502.165,
  "reserveHa": 109078.881
 },
 {
  "id": "ES-ARBEQUINA-04",
  "name": "Campo de Níjar (Níjar)",
  "cultivar": "arbequina",
  "weight": 0.18,
  "totalHa": 115020.856,
  "productiveHa": 25774.499,
  "reserveHa": 89246.357
 },
 {
  "id": "ES-HOJIBLANCA-01",
  "name": "Lucena",
  "cultivar": "hojiblanca",
  "weight": 0.35,
  "totalHa": 205560.973,
  "productiveHa": 69042.064,
  "reserveHa": 136518.91
 },
 {
  "id": "ES-HOJIBLANCA-02",
  "name": "Antequera",
  "cultivar": "hojiblanca",
  "weight": 0.25,
  "totalHa": 146829.267,
  "productiveHa": 49315.76,
  "reserveHa": 97513.507
 },
 {
  "id": "ES-HOJIBLANCA-03",
  "name": "Estepa",
  "cultivar": "hojiblanca",
  "weight": 0.22,
  "totalHa": 129209.755,
  "productiveHa": 43397.869,
  "reserveHa": 85811.886
 },
 {
  "id": "ES-HOJIBLANCA-04",
  "name": "Loja",
  "cultivar": "hojiblanca",
  "weight": 0.18,
  "totalHa": 105717.072,
  "productiveHa": 35507.347,
  "reserveHa": 70209.725
 },
 {
  "id": "ES-MANZANILLA-01",
  "name": "Utrera",
  "cultivar": "manzanilla",
  "weight": 0.35,
  "totalHa": 75960.639,
  "productiveHa": 13960.434,
  "reserveHa": 62000.205
 },
 {
  "id": "ES-MANZANILLA-02",
  "name": "Arahal",
  "cultivar": "manzanilla",
  "weight": 0.25,
  "totalHa": 54257.599,
  "productiveHa": 9971.738,
  "reserveHa": 44285.861
 },
 {
  "id": "ES-MANZANILLA-03",
  "name": "Mairena del Alcor",
  "cultivar": "manzanilla",
  "weight": 0.22,
  "totalHa": 47746.687,
  "productiveHa": 8775.13,
  "reserveHa": 38971.557
 },
 {
  "id": "ES-MANZANILLA-04",
  "name": "Morón de la Frontera",
  "cultivar": "manzanilla",
  "weight": 0.18,
  "totalHa": 39065.471,
  "productiveHa": 7179.652,
  "reserveHa": 31885.82
 },
 {
  "id": "GR-KORONEIKI-01",
  "name": "Koroni",
  "cultivar": "koroneiki",
  "weight": 0.35,
  "totalHa": 167679.986,
  "productiveHa": 75149.286,
  "reserveHa": 92530.7
 },
 {
  "id": "GR-KORONEIKI-02",
  "name": "Sitia",
  "cultivar": "koroneiki",
  "weight": 0.25,
  "totalHa": 119771.419,
  "productiveHa": 53678.062,
  "reserveHa": 66093.357
 },
 {
  "id": "GR-KORONEIKI-03",
  "name": "Kissamos",
  "cultivar": "koroneiki",
  "weight": 0.22,
  "totalHa": 105398.848,
  "productiveHa": 47236.694,
  "reserveHa": 58162.154
 },
 {
  "id": "GR-KORONEIKI-04",
  "name": "Pyrgos",
  "cultivar": "koroneiki",
  "weight": 0.18,
  "totalHa": 86235.421,
  "productiveHa": 38648.204,
  "reserveHa": 47587.217
 },
 {
  "id": "GR-TSOUNATI-01",
  "name": "Kandanos",
  "cultivar": "tsounati",
  "weight": 0.35,
  "totalHa": 62048.313,
  "productiveHa": 27808.247,
  "reserveHa": 34240.066
 },
 {
  "id": "GR-TSOUNATI-02",
  "name": "Anogeia",
  "cultivar": "tsounati",
  "weight": 0.25,
  "totalHa": 44320.223,
  "productiveHa": 19863.033,
  "reserveHa": 24457.19
 },
 {
  "id": "GR-TSOUNATI-03",
  "name": "Sparta",
  "cultivar": "tsounati",
  "weight": 0.22,
  "totalHa": 39001.797,
  "productiveHa": 17479.469,
  "reserveHa": 21522.327
 },
 {
  "id": "GR-TSOUNATI-04",
  "name": "Tripoli",
  "cultivar": "tsounati",
  "weight": 0.18,
  "totalHa": 31910.561,
  "productiveHa": 14301.384,
  "reserveHa": 17609.177
 },
 {
  "id": "GR-KALAMON-01",
  "name": "Kalamata",
  "cultivar": "kalamon",
  "weight": 0.35,
  "totalHa": 79601.894,
  "productiveHa": 11816.044,
  "reserveHa": 67785.85
 },
 {
  "id": "GR-KALAMON-02",
  "name": "Gytheio",
  "cultivar": "kalamon",
  "weight": 0.25,
  "totalHa": 56858.496,
  "productiveHa": 8440.031,
  "reserveHa": 48418.464
 },
 {
  "id": "GR-KALAMON-03",
  "name": "Agrinio",
  "cultivar": "kalamon",
  "weight": 0.22,
  "totalHa": 50035.476,
  "productiveHa": 7427.228,
  "reserveHa": 42608.248
 },
 {
  "id": "GR-KALAMON-04",
  "name": "Stylida",
  "cultivar": "kalamon",
  "weight": 0.18,
  "totalHa": 40938.117,
  "productiveHa": 6076.823,
  "reserveHa": 34861.294
 },
 {
  "id": "GR-CHALKIDIKI-01",
  "name": "Polygyros",
  "cultivar": "chalkidiki",
  "weight": 0.35,
  "totalHa": 25944.871,
  "productiveHa": 11237.116,
  "reserveHa": 14707.754
 },
 {
  "id": "GR-CHALKIDIKI-02",
  "name": "Ormylia",
  "cultivar": "chalkidiki",
  "weight": 0.25,
  "totalHa": 18532.051,
  "productiveHa": 8026.512,
  "reserveHa": 10505.539
 },
 {
  "id": "GR-CHALKIDIKI-03",
  "name": "Olynthos",
  "cultivar": "chalkidiki",
  "weight": 0.22,
  "totalHa": 16308.205,
  "productiveHa": 7063.33,
  "reserveHa": 9244.874
 },
 {
  "id": "GR-CHALKIDIKI-04",
  "name": "Nea Moudania",
  "cultivar": "chalkidiki",
  "weight": 0.18,
  "totalHa": 13343.076,
  "productiveHa": 5779.088,
  "reserveHa": 7563.988
 }
];
