# Gate economico v3.5.2 — backtest multi-impresa e multi-annata

Catalogo attivo `2.19.0`, hash catalogo+proposta `7aef16e6e6f10757`; 1000 imprese × 20 annate; 5 semi per gli scenari principali, 3 per isolamenti, stress e monocolture (681 s). Rigenerare con `pnpm sim:v352`.

Modello: `packages/simulation/src/v352gate.ts`. Il blocco **A** è il catalogo attivo; i parametri **v3.5.2** sono una proposta (`V352`) non ancora attiva nel gioco. Mondo: 1.000 imprese con la dotazione iniziale (10 ha della cultivar regionale + €250.000), sei regioni in parti uguali, mix di strategie fisso; le «sonde» sono imprese di peso nullo che coprono ogni strategia × cultivar × dimensione ai prezzi del mondo. Non è un backtest multiplayer con giocatori reali: non dichiara validato il bilanciamento (§10.4).

ROE = utile netto / patrimonio iniziale E0 (cassa + dotazione in natura ≈ €654.000 per la taglia S). Fra parentesi p10–p90.

## 0. Verifiche degli esempi della specifica

| Rif. | Voce | Specifica | Modello |
|---|---|---|---|
| T40 | 10 ha / 70 t, 10 operai: ore e costo | 14 h / €25.200 | 14 h / €25200 |
| T40 | 20 operai | 9 h / €32.400 | 9 h / €32400 |
| T41 | Abbacchiatori 2+1, ordinaria | 1.600 kg, €340 noleggio / €306 propri | 1600 kg, €340 / €306 |
| T43 | Scuotitore 10 ha | €7.500, 2,5 h | €7500, 2.5 h |
| T46 | Q 95/96 scuotitore, 6 h | mensa 70→…, olio 96 decade | mensa 51.09, olio 70.06 |
| T47 | F(65), F(92), F(75) | 0,775 / 1,07 / 0,90 | 0.775 / 1.070 / 0.900 |
| §10.4 | Olio Nocellara 1.000 kg: litri, costo, ricavo | 174,863 L / €1.530,49 / €1.836,07 | 174.863 L / €1530.49 / €1836.07 |
| §10.4 | DO 1.000 kg Nocellara mensa Q85 | costo 2.600, ricavo 3.420 | costo 2600, ricavo 3420 |
| T29/T30 | Conferimento 30 t: solo mensa / entrambe | 57.375 / 63.225 | 57375 / 63225 |
| T53 | Fido M50k I50k E250k R4=0, BBB | teorico 50k, ≤40k | 50000 / 40000 |
| T54 | 50k al 7% per 48 h | €1.000 | €1000.00 |
| T50 | Blend 40/20/40: Q, costo | Q90, €86.700 | Q90.0, €86700 |

## 1. Scenari A/B/C/D per strategia (imprese reali del mondo, taglia S, cultivar regionali)

| Strategia | Scenario | ROE 1ª annata | ROE 1ª su cassa €250k | ROE medio 20 annate | Patrimonio 5 / 10 / 20 (mediana) | ×E0 a 20 | Cassa minima p10 | Fido picco p90 | Interessi 20 annate | Annate in default | Fresco invenduto |
|---|---|---|---|---|---|---|---|---|---|---|---|
| Agricoltore, fresco a mano o agevolata | A | 2,1% (0,2%–11,1%) | 5,6% | 1,6% | 711k / 770k / 907k | 1.4 | € 236.972 | € 0 | € 0 | 0,0% | 20,3% |
| Agricoltore, fresco a mano o agevolata | B | 0,7% (−1,3%–9,6%) | 1,9% | 0,5% | 664k / 676k / 721k | 1.1 | € 223.332 | € 0 | € 0 | 0,0% | 20,3% |
| Agricoltore, fresco a mano o agevolata | C | −0,5% (−2,9%–5,6%) | −1,2% | 0,6% | 664k / 682k / 737k | 1.1 | € 31.202 | € 0 | € 0 | 0,0% | 20,3% |
| Agricoltore, fresco a mano o agevolata | D | −1,5% (−3,8%–4,5%) | −3,9% | −0,2% | 633k / 621k / 623k | 1.0 | −€ 84.882 | € 31.583 | € 0 | 4,7% | 20,3% |
| Agricoltore meccanizzato (scuotitore/scavallante) | A | 2,7% (0,4%–5,3%) | 7,0% | 2,3% | 740k / 829k / 1021k | 1.6 | € 239.707 | € 0 | € 0 | 0,0% | 26,0% |
| Agricoltore meccanizzato (scuotitore/scavallante) | B | 1,4% (−0,9%–4,0%) | 3,8% | 1,4% | 701k / 749k / 864k | 1.3 | € 230.570 | € 0 | € 0 | 0,0% | 26,0% |
| Agricoltore meccanizzato (scuotitore/scavallante) | C | −0,6% (−3,3%–1,6%) | −1,5% | −0,3% | 641k / 624k / 617k | 0.9 | −€ 33.264 | € 29.232 | € 0 | 1,0% | 26,0% |
| Agricoltore meccanizzato (scuotitore/scavallante) | D | −1,4% (−4,2%–0,9%) | −3,8% | −1,3% | 613k / 567k / 500k | 0.8 | −€ 152.435 | € 32.394 | € 0 | 5,3% | 26,0% |
| Frantoio, olio sfuso | A | 3,4% (−0,7%–18,4%) | 8,8% | 1,6% | 733k / 767k / 887k | 1.4 | −€ 20.337 | € 20.337 | € 0 | 0,0% | 0,0% |
| Frantoio, olio sfuso | B | 1,1% (−2,9%–15,2%) | 3,0% | 0,1% | 675k / 664k / 663k | 1.0 | −€ 26.525 | € 26.301 | € 0 | 0,1% | 0,0% |
| Frantoio, olio sfuso | C | 10,2% (4,7%–18,4%) | 26,8% | 5,3% | 976k / 1223k / 1813k | 2.8 | −€ 38.256 | € 38.256 | € 0 | 0,0% | 0,0% |
| Frantoio, olio sfuso | D | 8,8% (3,5%–17,3%) | 23,0% | 4,8% | 930k / 1134k / 1633k | 2.5 | −€ 52.216 | € 52.216 | € 36 | 0,0% | 0,0% |
| Frantoio + imbottigliamento | A | 7,3% (1,2%–21,7%) | 19,2% | 4,1% | 876k / 1032k / 1446k | 2.2 | −€ 41.504 | € 41.504 | € 0 | 0,0% | 0,0% |
| Frantoio + imbottigliamento | B | 3,2% (−2,2%–15,5%) | 8,4% | 2,2% | 756k / 806k / 997k | 1.5 | −€ 36.674 | € 36.674 | € 537 | 0,1% | 0,0% |
| Frantoio + imbottigliamento | C | 18,6% (10,6%–26,1%) | 48,7% | 8,3% | 1293k / 1845k / 3182k | 4.9 | −€ 72.395 | € 72.395 | € 374 | 0,0% | 0,0% |
| Frantoio + imbottigliamento | D | 16,3% (8,6%–21,8%) | 42,7% | 7,8% | 1224k / 1705k / 2895k | 4.4 | −€ 75.995 | € 75.995 | € 976 | 0,0% | 0,0% |
| Basi DO/SV a stock | A | 33,6% (27,1%–42,1%) | 87,9% | 11,8% | 1920k / 3174k / 5793k | 8.8 | € 89.333 | € 0 | € 0 | 0,0% | 2,2% |
| Basi DO/SV a stock | B | 27,0% (21,4%–33,6%) | 70,7% | 11,3% | 1794k / 2959k / 5368k | 8.2 | € 88.297 | € 0 | € 0 | 0,0% | 2,2% |
| Basi DO/SV a stock | C | 31,5% (20,8%–37,0%) | 82,6% | 11,1% | 1772k / 2886k / 5180k | 7.9 | € 41.873 | € 0 | € 0 | 0,0% | 2,2% |
| Basi DO/SV a stock | D | 26,6% (18,0%–31,5%) | 69,8% | 10,7% | 1681k / 2713k / 4871k | 7.4 | € 39.280 | € 0 | € 0 | 0,0% | 2,2% |
| Confezionatore (compra basi a stock) | A | 13,6% (10,7%–21,3%) | 35,7% | 7,9% | 1160k / 1733k / 2945k | 4.5 | € 63.368 | € 0 | € 0 | 0,0% | 15,3% |
| Confezionatore (compra basi a stock) | B | 11,6% (8,9%–18,9%) | 30,4% | 7,2% | 1087k / 1572k / 2614k | 4.0 | € 48.318 | € 0 | € 0 | 0,0% | 15,3% |
| Confezionatore (compra basi a stock) | C | 8,6% (6,3%–14,3%) | 22,5% | 7,1% | 1052k / 1543k / 2578k | 3.9 | € 43.991 | € 0 | € 0 | 0,0% | 15,3% |
| Confezionatore (compra basi a stock) | D | 7,6% (4,9%–12,9%) | 19,9% | 6,8% | 1015k / 1460k / 2407k | 3.7 | € 10.881 | € 0 | € 0 | 0,0% | 15,3% |
| Integrato mensa Ho.Re.Ca. | A | 38,1% (34,1%–45,7%) | 99,9% | 13,8% | 2378k / 4233k / 8057k | 12.3 | € 15.082 | € 0 | € 0 | 0,0% | 2,3% |
| Integrato mensa Ho.Re.Ca. | B | 34,3% (27,7%–37,3%) | 89,9% | 13,2% | 2204k / 3842k / 7258k | 11.1 | € 3660 | € 0 | € 0 | 0,0% | 2,3% |
| Integrato mensa Ho.Re.Ca. | C | 33,0% (21,8%–41,1%) | 86,3% | 12,9% | 2140k / 3719k / 6996k | 10.7 | −€ 31.705 | € 31.705 | € 0 | 0,0% | 2,3% |
| Integrato mensa Ho.Re.Ca. | D | 29,4% (19,3%–35,5%) | 77,1% | 12,4% | 2013k / 3467k / 6484k | 9.9 | −€ 40.619 | € 40.619 | € 433 | 0,0% | 2,3% |
| Integrato mensa retail con marchio | A | 39,6% (29,6%–50,7%) | 103,7% | 16,2% | 3076k / 5943k / 11.730k | 17.9 | −€ 120.355 | € 107.121 | € 1501 | 4,3% | 2,3% |
| Integrato mensa retail con marchio | B | 32,1% (22,1%–41,4%) | 84,1% | 14,8% | 2534k / 4845k / 9511k | 14.5 | −€ 172.378 | € 128.650 | € 3789 | 4,9% | 2,3% |
| Integrato mensa retail con marchio | C | 34,0% (23,2%–46,3%) | 89,0% | 15,4% | 2811k / 5331k / 10.508k | 16.0 | −€ 134.439 | € 94.290 | € 3437 | 2,7% | 2,3% |
| Integrato mensa retail con marchio | D | 30,4% (18,7%–41,8%) | 79,6% | 14,7% | 2524k / 4806k / 9454k | 14.4 | −€ 171.652 | € 91.303 | € 4438 | 4,3% | 2,3% |

## 2. Per cultivar — scenario C, sonde taglia S

| Strategia | Nocellara del Belice | Bella di Cerignola | Manzanilla | Kalamon | Biancolilla | Coratina | Arbequina | Chemlali |
|---|---|---|---|---|---|---|---|---|
| Agricoltore, fresco a mano o agevolata | 5,8% / 4,2% | 7,7% / 4,5% | 2,1% / 2,2% | 5,6% / 3,0% | −1,5% / −1,0% | 0,2% / 0,7% | −2,2% / −2,3% | −2,7% / −3,2% |
| Agricoltore meccanizzato (scuotitore/scavallante) | −0,1% / 0,9% | −3,4% / −4,5% | −1,5% / −0,9% | −1,1% / −1,1% | −1,1% / −0,6% | 0,5% / 0,8% | 0,4% / 0,4% | −2,7% / −4,5% |
| Frantoio, olio sfuso | 14,1% / 6,7% | 1,3% / 0,9% | 10,2% / 5,4% | 13,0% / 6,2% | 10,7% / 5,1% | 16,8% / 7,2% | 8,3% / 4,1% | 5,8% / 3,5% |
| Frantoio + imbottigliamento | 22,0% / 9,1% | 5,7% / 2,8% | 14,0% / 7,5% | 20,4% / 8,5% | 18,1% / 7,5% | 27,0% / 9,6% | 12,7% / 6,3% | 10,6% / 5,4% |
| Basi DO/SV a stock | 35,2% / 12,0% | 44,7% / 13,6% | 22,3% / 9,5% | 31,5% / 11,1% | n.a. | n.a. | n.a. | n.a. |
| Confezionatore (compra basi a stock) | 15,2% / 8,5% | 19,1% / 9,7% | 7,7% / 4,7% | 12,7% / 7,5% | 8,7% / 6,9% | 11,1% / 7,3% | 7,8% / 6,7% | 7,5% / 6,6% |
| Integrato mensa Ho.Re.Ca. | 39,2% / 13,7% | 48,6% / 14,8% | 23,0% / 11,0% | 35,4% / 12,9% | n.a. | n.a. | n.a. | n.a. |
| Integrato mensa retail con marchio | 44,5% / 16,3% | 48,1% / 17,2% | 29,1% / 13,4% | 36,5% / 15,4% | n.a. | n.a. | n.a. | n.a. |

Celle: ROE prima annata / ROE medio 20 annate (mediana sui semi). «n.a.»: la cultivar non ha mercato mensa.

Stesso quadro con il catalogo attivo (A):

| Strategia | Nocellara del Belice | Bella di Cerignola | Manzanilla | Kalamon | Biancolilla | Coratina | Arbequina | Chemlali |
|---|---|---|---|---|---|---|---|---|
| Agricoltore, fresco a mano o agevolata | 9,8% / 5,6% | 8,8% / 5,0% | 9,2% / 5,7% | 11,0% / 5,3% | 1,0% / 1,2% | 1,3% / 1,6% | 1,5% / 1,5% | 0,7% / 0,8% |
| Agricoltore meccanizzato (scuotitore/scavallante) | 2,3% / 2,4% | 1,6% / 1,8% | 2,7% / 2,8% | 2,0% / 2,0% | 1,5% / 1,6% | 2,0% / 2,0% | 5,6% / 3,9% | 1,5% / 0,9% |
| Frantoio, olio sfuso | 14,0% / 6,8% | 2,4% / 1,8% | 1,6% / 1,5% | 4,6% / 2,4% | 10,7% / 5,3% | 17,3% / 7,5% | 2,7% / 1,4% | −0,6% / −0,6% |
| Frantoio + imbottigliamento | 20,2% / 8,8% | 7,3% / 3,9% | 4,5% / 2,4% | 7,3% / 4,2% | 16,8% / 7,3% | 20,4% / 9,3% | 4,0% / 2,3% | 1,1% / 0,6% |
| Basi DO/SV a stock | 40,1% / 12,7% | 46,1% / 13,9% | 27,8% / 11,0% | 35,1% / 11,8% | n.a. | n.a. | n.a. | n.a. |
| Confezionatore (compra basi a stock) | 19,0% / 9,4% | 18,0% / 9,1% | 21,4% / 9,4% | 19,2% / 9,3% | 11,4% / 7,6% | 12,6% / 7,8% | 11,2% / 7,8% | 10,5% / 7,5% |
| Integrato mensa Ho.Re.Ca. | 44,7% / 14,3% | 48,1% / 14,7% | 36,1% / 13,4% | 39,4% / 13,8% | n.a. | n.a. | n.a. | n.a. |
| Integrato mensa retail con marchio | 45,7% / 16,8% | 42,5% / 16,7% | 45,0% / 15,9% | 40,8% / 16,2% | n.a. | n.a. | n.a. | n.a. |

## 3. Per dimensione aziendale — scenario C (S = 10 ha e €250k; M ×4; L ×15)

### Nocellara del Belice

| Strategia | S: ROE 1ª / medio | M: ROE 1ª / medio | L: ROE 1ª / medio | Utile/ha mediano S / M / L | Cassa minima p10 S / M / L | Default S / M / L |
|---|---|---|---|---|---|---|
| Agricoltore, fresco a mano o agevolata | 5,8% / 4,2% | 6,5% / 4,1% | 6,1% / 3,9% | € 3949 / € 3869 / € 3528 | 230k / 906k / 3438k | 0,0% / 0,0% / 0,0% |
| Agricoltore meccanizzato (scuotitore/scavallante) | −0,1% / 0,9% | −0,1% / 0,7% | 0,9% / 0,8% | € 544 / € 484 / € 476 | 228k / 886k / 3386k | 0,0% / 0,0% / 0,0% |
| Frantoio, olio sfuso | 14,1% / 6,7% | 12,1% / 6,2% | 11,5% / 5,9% | € 8959 / € 7311 / € 6927 | −51k / 287k / 1932k | 0,0% / 0,0% / 0,0% |
| Frantoio + imbottigliamento | 22,0% / 9,1% | 20,1% / 8,2% | 18,7% / 7,7% | € 15.250 / € 11.950 / € 10.743 | −58k / 48k / 1140k | 0,0% / 0,0% / 0,0% |
| Basi DO/SV a stock | 35,2% / 12,0% | 31,7% / 10,1% | 25,9% / 9,1% | € 26.382 / € 17.564 / € 14.460 | 40k / 263k / 1682k | 0,0% / 0,0% / 0,0% |
| Confezionatore (compra basi a stock) | 15,2% / 8,5% | 17,5% / 7,9% | 11,8% / 6,7% | € 14.225 / € 11.436 / € 8577 | 50k / −378k / −1329k | 0,0% / 5,0% / 5,0% |
| Integrato mensa Ho.Re.Ca. | 39,2% / 13,7% | 37,0% / 11,1% | 28,2% / 9,5% | € 36.430 / € 21.899 / € 15.803 | −33k / −132k / 311k | 0,0% / 0,0% / 0,0% |
| Integrato mensa retail con marchio | 44,5% / 16,3% | 37,3% / 13,3% | 33,3% / 11,3% | € 57.622 / € 32.462 / € 22.983 | −171k / −464k / −1548k | 3,8% / 2,0% / 1,5% |

### Coratina

| Strategia | S: ROE 1ª / medio | M: ROE 1ª / medio | L: ROE 1ª / medio | Utile/ha mediano S / M / L | Cassa minima p10 S / M / L | Default S / M / L |
|---|---|---|---|---|---|---|
| Agricoltore, fresco a mano o agevolata | 0,2% / 0,7% | 0,5% / 0,7% | 0,4% / 0,6% | € 391 / € 448 / € 383 | 226k / 906k / 3399k | 0,0% / 0,0% / 0,0% |
| Agricoltore meccanizzato (scuotitore/scavallante) | 0,5% / 0,8% | 0,2% / 1,0% | 0,8% / 0,8% | € 515 / € 605 / € 520 | 228k / 913k / 3425k | 0,0% / 0,0% / 0,0% |
| Frantoio, olio sfuso | 16,8% / 7,2% | 15,5% / 6,7% | 12,2% / 6,4% | € 10.639 / € 8501 / € 7661 | −35k / 254k / 1825k | 0,0% / 0,0% / 0,0% |
| Frantoio + imbottigliamento | 27,0% / 9,6% | 22,7% / 8,6% | 16,3% / 7,9% | € 17.223 / € 13.230 / € 11.126 | −45k / −133k / 945k | 0,0% / 0,0% / 0,0% |
| Confezionatore (compra basi a stock) | 11,1% / 7,3% | 12,3% / 6,5% | 7,8% / 5,1% | € 11.476 / € 8297 / € 5425 | 47k / −384k / −1334k | 0,0% / 5,0% / 5,0% |

## 4. Isolamento degli effetti (sonde S, ROE prima annata mediano; differenza rispetto ad A)

Le colonne `A+…` sono confrontate con A, le colonne `C-…` con C.

| Cella | A | C | A+harvest | A+agro | A+quality | A+cultivar | A+industry | A+fido | C-fido | C-scale1 | C-npcRepo |
|---|---|---|---|---|---|---|---|---|---|---|---|
| Agricoltore, fresco a mano o agevolata — Nocellara del Belice | 10,5% | 5,9% | 10,1% (−0,4) | 9,7% (−0,8) | 8,1% (−2,4) | 10,2% (−0,3) | 10,5% (+0,0) | 10,5% (+0,0) | 5,9% (+0,0) | −7,2% (−13,1) | 7,0% (+1,1) |
| Agricoltore, fresco a mano o agevolata — Coratina | 1,7% | 0,5% | 1,3% (−0,3) | 0,8% (−0,8) | 1,5% (−0,2) | 2,2% (+0,5) | 1,7% (+0,0) | 1,7% (+0,0) | 0,5% (+0,0) | −5,9% (−6,4) | 0,8% (+0,3) |
| Agricoltore meccanizzato (scuotitore/scavallante) — Coratina | 2,1% | 0,5% | 1,8% (−0,4) | 1,3% (−0,8) | 1,8% (−0,3) | 2,8% (+0,6) | 2,1% (+0,0) | 2,1% (+0,0) | 0,5% (+0,0) | −5,3% (−5,7) | 0,7% (+0,2) |
| Frantoio, olio sfuso — Nocellara del Belice | 14,6% | 14,8% | 14,4% (−0,2) | 13,8% (−0,8) | 14,4% (−0,3) | 17,5% (+2,9) | 13,3% (−1,4) | 14,6% (+0,0) | 14,1% (−0,7) | 5,8% (−9,0) | 11,2% (−3,6) |
| Frantoio, olio sfuso — Coratina | 18,7% | 18,4% | 18,5% (−0,3) | 17,9% (−0,8) | 18,4% (−0,4) | 21,9% (+3,2) | 16,4% (−2,3) | 18,7% (+0,0) | 17,5% (−0,9) | 10,9% (−7,5) | 13,3% (−5,1) |
| Frantoio, olio sfuso — Arbequina | 1,8% | 7,2% | 1,4% (−0,4) | 1,0% (−0,8) | 1,7% (−0,2) | 10,3% (+8,5) | 0,5% (−1,3) | 1,8% (+0,0) | 7,2% (+0,0) | 2,5% (−4,8) | 3,5% (−3,8) |
| Frantoio + imbottigliamento — Coratina | 22,3% | 27,0% | 22,0% (−0,3) | 21,5% (−0,8) | 22,1% (−0,2) | 27,3% (+5,1) | 20,9% (−1,4) | 24,8% (+2,5) | 21,6% (−5,4) | 28,4% (+1,5) | 20,4% (−6,5) |
| Basi DO/SV a stock — Nocellara del Belice | 40,7% | 35,9% | 38,3% (−2,3) | 39,8% (−0,9) | 39,8% (−0,8) | 41,1% (+0,4) | 33,9% (−6,8) | 46,2% (+5,5) | 30,3% (−5,6) | 13,5% (−22,3) | 25,0% (−10,8) |
| Confezionatore (compra basi a stock) — Nocellara del Belice | 20,0% | 16,2% | 19,5% (−0,4) | 19,2% (−0,8) | 18,5% (−1,4) | 19,6% (−0,3) | 19,7% (−0,3) | 20,0% (+0,0) | 16,2% (+0,0) | −6,1% (−22,3) | 17,4% (+1,2) |
| Integrato mensa Ho.Re.Ca. — Nocellara del Belice | 45,3% | 40,1% | 42,3% (−2,9) | 43,5% (−1,8) | 44,4% (−0,8) | 45,4% (+0,1) | 37,5% (−7,8) | 47,9% (+2,7) | 37,6% (−2,6) | 10,4% (−29,8) | 35,5% (−4,6) |
| Integrato mensa Ho.Re.Ca. — Manzanilla | 37,1% | 22,9% | 36,6% (−0,4) | 34,3% (−2,7) | 39,8% (+2,8) | 24,8% (−12,3) | 22,1% (−15,0) | 41,8% (+4,8) | 21,3% (−1,7) | 3,3% (−19,6) | 19,9% (−3,1) |
| Integrato mensa retail con marchio — Nocellara del Belice | 43,9% | 42,7% | 43,5% (−0,4) | 43,1% (−0,8) | 46,2% (+2,3) | 43,9% (−0,0) | 42,4% (−1,5) | 43,6% (−0,3) | 43,0% (+0,3) | 9,0% (−33,7) | 42,7% (+0,0) |

- `A+harvest`: A + sola raccolta v3.5.2 (giornate, squadre, €/ha)
- `A+agro`: A + soli costi colturali v3.5.2
- `A+quality`: A + sola curva qualità sul fresco
- `A+cultivar`: A + soli prezzi per cultivar (fresco e olio)
- `A+industry`: A + soli costi industriali v3.5.2
- `A+fido`: A + solo fido v3.5.2
- `C-fido`: C senza fido
- `C-scale1`: C con riferimenti e domanda letterali della specifica (MARKET_SCALE 1)
- `C-npcRepo`: C con la rete NPC del catalogo (24 agricoltori per regione e per mondo)

Base delle differenze: A e C sugli stessi semi degli isolamenti.

## 5. Stress sullo scenario C (imprese reali, ROE prima annata / medio / annate in default)

| Strategia | C | S-crop-40 | S-crop+30 | S-price-30 | S-price+30 | S-demand-30 | S-oil12 | S-oil25 | S-disease | S-congestion | S-slow | S-fast | S-delay | S-access1 | S-access4 | S-premium |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| Agricoltore, fresco a mano o agevolata | 0,2% / 0,6% | 0,6% / 1,4% | −1,1% / −1,0% / d 3,1% | −1,7% / −1,5% / d 5,5% | 1,7% / 1,9% | 0,2% / 0,6% | 0,2% / 0,6% | 0,2% / 0,6% | −0,1% / 0,6% | 0,0% / 0,5% | 0,2% / 0,6% | 0,2% / 0,6% | 0,2% / 0,6% | −1,9% / −1,2% / d 4,2% | 0,7% / 1,1% | 1,1% / 1,4% |
| Agricoltore meccanizzato (scuotitore/scavallante) | −0,4% / −0,2% | 0,3% / 0,4% / d 0,0% | −1,4% / −1,4% / d 3,3% | −2,0% / −2,3% / d 4,3% | 1,0% / 1,0% / d 0,0% | −0,4% / −0,2% / d 0,9% | −0,4% / −0,2% / d 0,9% | −0,4% / −0,2% / d 0,9% | −0,3% / −0,4% / d 1,0% | −0,4% / −0,2% / d 0,9% | −0,4% / −0,2% / d 0,9% | −0,4% / −0,2% / d 0,9% | −0,4% / −0,2% / d 0,9% | −2,6% / −3,6% / d 6,6% | 0,4% / 0,5% / d 0,1% | 0,9% / 1,0% |
| Frantoio, olio sfuso | 9,5% / 5,2% | 2,3% / 1,6% | 14,5% / 7,2% | 4,0% / 2,2% | 15,1% / 7,1% | 9,5% / 5,2% | 0,5% / 0,3% | 16,6% / 8,0% | 9,2% / 5,0% | 9,4% / 5,3% | 9,5% / 5,2% | 9,5% / 5,2% | 9,5% / 5,1% | 8,8% / 4,6% | 9,6% / 5,3% | 9,6% / 5,3% |
| Frantoio + imbottigliamento | 18,0% / 8,3% | 8,6% / 5,2% | 21,9% / 10,0% / d 0,0% | 9,0% / 5,5% | 27,2% / 10,4% | 18,0% / 8,3% | 7,2% / 4,5% | 27,0% / 10,5% | 18,0% / 8,1% | 18,0% / 8,3% | 18,0% / 8,3% | 18,0% / 8,3% | 18,0% / 8,2% | 14,5% / 8,0% | 18,0% / 8,4% | 19,0% / 8,4% |
| Basi DO/SV a stock | 31,5% / 11,1% | 18,3% / 8,0% | 36,1% / 11,5% | 19,8% / 8,4% | 42,2% / 13,0% | 30,4% / 10,3% | 31,5% / 11,1% | 31,5% / 11,1% | 31,2% / 11,1% | 29,4% / 10,9% | 31,5% / 11,1% | 31,5% / 11,1% | 31,5% / 11,3% | 29,6% / 11,0% | 32,1% / 11,2% | 38,1% / 12,2% |
| Confezionatore (compra basi a stock) | 8,6% / 6,8% | 8,9% / 6,7% | 7,8% / 6,4% | −0,7% / 0,4% / d 44,2% | 17,6% / 10,1% | 8,5% / 6,6% | 8,6% / 6,8% | 8,6% / 6,8% | 8,7% / 6,8% | 8,6% / 6,8% | 8,6% / 6,8% | 8,6% / 6,8% | 8,6% / 6,7% | 7,6% / 6,5% | 9,1% / 6,9% | 9,8% / 7,0% |
| Integrato mensa Ho.Re.Ca. | 33,7% / 12,9% | 26,3% / 10,1% | 38,9% / 14,2% | 20,6% / 9,9% | 46,2% / 15,0% | 33,6% / 12,7% | 33,7% / 12,9% | 33,7% / 12,9% | 32,8% / 12,8% | 31,5% / 12,8% | 33,6% / 12,9% | 34,1% / 12,9% | 33,7% / 13,0% | 31,2% / 12,8% | 40,2% / 13,0% | 40,5% / 14,1% |
| Integrato mensa retail con marchio | 34,0% / 15,4% | 25,7% / 12,5% | 43,9% / 16,7% / d 4,6% | 19,1% / 11,8% / d 1,9% | 50,2% / 17,9% / d 4,0% | 34,0% / 15,2% / d 2,7% | 34,0% / 15,4% / d 2,8% | 34,0% / 15,4% / d 2,8% | 33,9% / 15,3% / d 2,6% | 32,6% / 15,3% / d 3,3% | 33,9% / 15,4% / d 2,8% | 34,0% / 15,4% / d 2,7% | 34,0% / 15,1% / d 2,8% | 32,1% / 15,3% / d 2,3% | 41,7% / 15,6% / d 2,8% | 49,4% / 16,8% / d 3,8% |

- `S-crop-40`: C, raccolto −40% (scarica generalizzata)
- `S-crop+30`: C, raccolto +30%
- `S-price-30`: C, tutti i prezzi di vendita e del fresco −30%
- `S-price+30`: C, tutti i prezzi +30%
- `S-demand-30`: C, domanda finale −30%
- `S-oil12`: C, resa olio 12%
- `S-oil25`: C, resa olio 25%
- `S-disease`: C, pressione malattie ×2
- `S-congestion`: C, squadre manuali a 3 addetti/ha (congestione)
- `S-slow`: C, maturazioni lunghe DO 28 h / SV 56 h
- `S-fast`: C, maturazioni brevi DO 14 h / SV 42 h
- `S-delay`: C, incassi tutti all'annata successiva (ritardi)
- `S-access1`: C, 1 accesso al giorno (attesa 12 h)
- `S-access4`: C, 4 accessi al giorno (attesa 3 h)
- `S-premium`: C, programmazione Premium (attesa 1 h)

## 5bis. Calibrazione della domanda finale (scenario C, solo la domanda di mensa trasformata e olio ×k; riferimenti del fresco ×10)

| Strategia | ×1 | ×2 | ×3 | ×4 | ×6 | ×10 |
|---|---|---|---|---|---|---|
| Agricoltore, fresco a mano o agevolata | 0,2% / 0,6% | 0,2% / 0,6% | 0,2% / 0,6% | 0,2% / 0,6% | 0,2% / 0,6% | 0,2% / 0,6% |
| Agricoltore meccanizzato (scuotitore/scavallante) | −0,4% / −0,2% | −0,4% / −0,2% | −0,4% / −0,2% | −0,4% / −0,2% | −0,4% / −0,2% | −0,4% / −0,2% |
| Frantoio, olio sfuso | 1,0% / −2,1% | 9,5% / 5,2% | 9,5% / 5,2% | 9,5% / 5,2% | 9,5% / 5,2% | 9,5% / 5,2% |
| Frantoio + imbottigliamento | 18,0% / 9,6% | 18,0% / 8,3% | 18,0% / 8,3% | 18,0% / 8,3% | 18,0% / 8,3% | 18,0% / 8,3% |
| Basi DO/SV a stock | 10,6% / 1,6% | 15,0% / 2,3% | 22,7% / 5,3% | 26,0% / 7,2% | 28,8% / 9,9% | 31,5% / 11,1% |
| Confezionatore (compra basi a stock) | 0,8% / 7,4% | 5,5% / −2,1% | 7,9% / −0,1% | 8,2% / 4,5% | 8,4% / 6,4% | 8,6% / 6,8% |
| Integrato mensa Ho.Re.Ca. | 7,4% / −3,7% | 25,4% / 0,7% | 31,5% / 7,4% | 32,6% / 11,1% | 33,4% / 12,6% | 33,7% / 12,9% |
| Integrato mensa retail con marchio | 7,0% / −5,3% | 26,4% / 1,7% | 33,4% / 9,6% | 34,1% / 13,5% | 33,9% / 15,1% | 34,0% / 15,4% |

| Domanda ×k | Quota venduta minima mensa a1 / a10 | Fattore mercato mensa a1 / a10 | Quota venduta olio sfuso a1 / a10 |
|---|---|---|---|
| ×1 | 17,4% / 11,3% | 0.85 / 0.85 | 78,1% / 73,7% |
| ×2 | 34,8% / 16,8% | 0.85 / 0.85 | 100,0% / 100,0% |
| ×3 | 52,2% / 24,8% | 0.85 / 0.85 | 100,0% / 100,0% |
| ×4 | 69,6% / 34,0% | 0.85 / 0.85 | 100,0% / 100,0% |
| ×6 | 100,0% / 56,0% | 1.03 / 0.85 | 100,0% / 100,0% |
| ×10 | 100,0% / 100,0% | 1.15 / 1.15 | 100,0% / 100,0% |

## 6. Monocolture — tutte le 1.000 imprese con la stessa strategia (scenario C)

| Strategia (tutti) | Nocellara: ROE 1ª / medio | Coratina: ROE 1ª / medio | Prezzo mensa Nocellara a1 | Quota venduta mensa/olio (a1) | Fattore mercato olio sfuso a1 |
|---|---|---|---|---|---|
| Agricoltore, fresco a mano o agevolata | −2,1% / −2,2% | −0,5% / −0,6% | €1.60 | — / 100,0% | 1.00 |
| Agricoltore meccanizzato (scuotitore/scavallante) | −3,6% / −5,6% | −3,2% / −5,2% | €1.98 | — / 100,0% | 1.00 |
| Frantoio, olio sfuso | 11,1% / 5,6% | 12,4% / 6,1% | €1.98 | — / 100,0% | 1.15 |
| Frantoio + imbottigliamento | 18,0% / 7,7% | 19,6% / 8,0% | €1.98 | — / 100,0% | 1.15 |
| Basi DO/SV a stock | 17,1% / 3,8% | −1,2% / −1,8% | €1.60 | 94,3% / 100,0% | 1.00 |
| Confezionatore (compra basi a stock) | −2,1% / −2,7% | −0,5% / −1,2% | €1.60 | 100,0% / 100,0% | 1.00 |
| Integrato mensa Ho.Re.Ca. | 40,3% / 11,9% | −1,2% / −1,8% | €1.60 | 100,0% / 100,0% | 1.00 |
| Integrato mensa retail con marchio | 42,6% / 14,2% | −1,2% / −1,8% | €1.60 | 100,0% / 100,0% | 1.00 |

## 7. Mercato del mondo (seme 1)

### Scenario A

| Annata | Mensa Noc €/kg | Olio Noc €/kg | Olio Coratina €/kg | Pool fresco venduto mensa / olio | NPC assegnati mensa / olio | Quote vendute (min famiglie mensa) | Fattore mercato mensa / olio sfuso |
|---|---|---|---|---|---|---|---|
| 1 | 1.74 | 1.00 | 1.00 | 100,0% / 64,1% | 100,0% / 93,6% | 100,0% | 1.15 / 1.15 |
| 2 | 1.74 | 1.01 | 1.01 | 100,0% / 69,2% | 100,0% / 93,6% | 100,0% | 1.15 / 1.15 |
| 5 | 1.74 | 1.00 | 1.00 | 100,0% / 62,1% | 76,4% / 53,5% | 100,0% | 1.10 / 1.15 |
| 10 | 1.73 | 1.01 | 1.01 | 100,0% / 66,6% | 41,1% / 32,4% | 100,0% | 1.15 / 1.15 |
| 20 | 1.75 | 1.03 | 1.03 | 100,0% / 78,9% | 33,4% / 25,7% | 100,0% | 1.08 / 1.15 |

### Scenario C

| Annata | Mensa Noc €/kg | Olio Noc €/kg | Olio Coratina €/kg | Pool fresco venduto mensa / olio | NPC assegnati mensa / olio | Quote vendute (min famiglie mensa) | Fattore mercato mensa / olio sfuso |
|---|---|---|---|---|---|---|---|
| 1 | 1.69 | 1.01 | 1.09 | 100,0% / 64,1% | 100,0% / 93,6% | 100,0% | 1.15 / 1.15 |
| 2 | 1.69 | 1.02 | 1.12 | 100,0% / 69,2% | 100,0% / 93,6% | 100,0% | 1.15 / 1.15 |
| 5 | 1.71 | 1.02 | 1.11 | 100,0% / 62,1% | 76,4% / 53,6% | 100,0% | 1.10 / 1.15 |
| 10 | 1.66 | 1.00 | 1.10 | 100,0% / 66,6% | 41,1% / 28,8% | 100,0% | 1.15 / 1.15 |
| 20 | 1.72 | 1.04 | 1.14 | 100,0% / 78,9% | 33,4% / 23,4% | 100,0% | 1.08 / 1.15 |

## 8. Concentrazione del patrimonio a 20 annate

| Scenario | Quota del 10% più ricco | Gini |
|---|---|---|
| A | 36,4% | 0,51 |
| B | 36,0% | 0,53 |
| C | 36,4% | 0,52 |
| D | 36,9% | 0,54 |

## 9. Ipotesi del modello

- **B** — Piano colturale ordinario per annata: potatura ordinaria ogni due annate, 3 concimazioni (142 kg/ha di minerale), 3 trattamenti, 2 trinciature, 500 m³/ha di acqua. v3.5.2 ≈ €2.150/ha, v3.5.1 ≈ €1.480/ha. Cura scarsa = 50% del piano (resa ×0,85, −8 punti di qualità, rischio malattia 30%); intensa = 140% (resa ×1,06, rischio 8%); ordinaria rischio 15%.
- **B** — Annata: fattore meteo regionale lognormale σ 0,15; alternanza aziendale ±15% con probabilità di inversione 0,7; malattia: perdita 10–40% della resa e 5–20 punti su entrambi gli assi.
- **B** — Attesa media fra raccolta (o consegna) e lavorazione/vendita: 6 h con 2 accessi al giorno (3 h con 4, 12 h con 1, 1 h con programmazione Premium). Decadimento §5.2 su entrambi gli assi con il moltiplicatore del metodo.
- **B** — Agricoltori NPC: superficie media dalle fasce §6.2 (≈5,2 ha), resa 7 t/ha × (0,7–1,1), raccolta manuale fino a 3 ha, scuotitore oltre; trasporto alla consegna 2 h. Numero per 1.000 attivi variabile (catalogo: 24 per regione e per mondo).
- **I** — Il pianificatore convoca categorie intere nei limiti di rosa (4 + 3 per livello di rete), capacità e cassa prevista: punto minimo ≥ −80% del fido + 5% dei costi. Gli shock dell'annata (prezzi, invenduto) possono poi portare a saldi scaduti.
- **B** — Incassi entro l'annata: fresco 100%, olio sfuso 60%, confezionato 50%, mensa trasformata 30% (il resto all'annata successiva). Saldo NPC all'annata successiva (mercoledì/giovedì §6.3). Interessi sul fido: punto minimo × tasso × 0,5 annata.
- **B** — Fattore di mercato su olio e mensa trasformata: (domanda/offerta)^0,65 limitato a 0,85–1,15 (catalogo, marketFactorRange).
- **B** — Invenduto: resta a magazzino al costo e torna sul mercato l'annata dopo; dopo due annate è svalutato a zero.
- **I** — Mix di prodotto dei trasformatori proporzionale alla domanda §9.4; si prezza la fascia qualità del proprio lotto (limite superiore: le commesse pagano la qualità minima richiesta).
- **I** — Fusto rosso: 150 kg di fresco per ciclo; rotazioni per annata DO 1,5 (21 h), SV 1 (49 h). Fabbricato alimentare ammortizzato in 30 annate, fusti in 10.
- **B** — Olio confezionato v3.5.2: 15 €/L × EVO mono cultivar / 9,00. Bottiglia 750 ml Standard €1,00. Quote della domanda olio: confezionato 40%, sfuso 60%.
- **I** — Brand: vasetti 500 g al dettaglio con confezionamento contoterzi, marketing aggiuntivo 8% dei ricavi più €20.000 per annata.
- **I** — Crescita: +1 livello di rete ogni 3 annate se la cassa supera tre volte il costo del livello; macchine e contenitori aggiunti quando la capacità non basta. Nessun acquisto di terreni.
- **I** — Patrimonio iniziale E0 = €250.000 + dotazione in natura (terreno €8.250/ha, 150 piante/ha a €175, magazzino 200 m² a €300) ≈ €654.000 per la taglia S. Le taglie M e L moltiplicano ettari, capitale, dotazione e rosa (×4 e ×15).
- **I** — Nessun mercato del fresco crivellato fra giocatori (§13 vieta il fresco sul secondario): il «crivellatore» puro non è una strategia autonoma simulabile, solo un servizio contoterzi.

Non misurati: tempo e azioni del giocatore per giorno (servono dati d'uso reali), shock macro di tasso, ristrutturazioni (il modello conta i saldi scaduti ma non simula il piano di rientro).
