# TIR per combinazione cultivar × impianto (v3.5.3 consolidato §8.2, A34)

Configurazione `3.5.3-c1`. Rigenerare con `pnpm tsx scripts/sim/v353-tir.ts`. Flussi per ettaro, 1782 righe (tutte le età, adulti, 10/20/30 annate, tre scenari).
Il test A34 verifica che ogni riga coincida con la fixture `Olive_Empire_12cultivar_TIR.csv` del modello Python.

## Miglior età di vivaio a 20 annate (scenario base), stesso impianto ed età in tutti gli scenari

| Cultivar | Impianto | Età | Capex | TIR 10 / 20 / 30 base | TIR 20 pess. / ott. | VAN 20 | Payback | TIR adulto 20 |
|---|---|---|---|---|---|---|---|---|
| Nocellara del Belice | traditional | 9 | € 21.258 | 28,1% / 29,4% / 29,5% | 15,1% / 39,3% | € 24.615 | 5 | 30,1% |
| Bella di Cerignola | traditional | 9 | € 21.610 | 23,8% / 25,3% / 25,4% | 12,1% / 34,2% | € 17.452 | 5 | 25,7% |
| Coratina | traditional | 9 | € 20.200 | 20,5% / 22,1% / 22,3% | 10,4% / 30,0% | € 11.208 | 6 | 20,8% |
| Coratina | intensive | 5 | € 21.450 | 29,4% / 30,6% / 30,7% | 13,2% / 42,3% | € 25.406 | 4 | 20,8% |
| Leccino | traditional | 9 | € 20.200 | 16,3% / 18,1% / 18,4% | 7,8% / 24,9% | € 4782 | 7 | 16,5% |
| Leccino | intensive | 5 | € 21.450 | 26,4% / 27,7% / 27,8% | 13,1% / 37,6% | € 20.092 | 5 | 16,5% |
| Picual | traditional | 9 | € 20.200 | 18,3% / 20,0% / 20,2% | 9,3% / 27,1% | € 7730 | 6 | 18,4% |
| Picual | intensive | 5 | € 21.450 | 28,5% / 29,7% / 29,8% | 14,3% / 40,2% | € 23.500 | 4 | 18,4% |
| Arbequina | traditional | 9 | € 19.495 | 6,4% / 8,5% / 9,1% | -1,0% / 14,2% | € -8880 | 12 | 7,2% |
| Arbequina | intensive | 5 | € 20.770 | 11,0% / 13,1% / 13,4% | -0,7% / 21,2% | € -2702 | 8 | 7,2% |
| Arbequina | superintensive | 3 | € 28.670 | 20,6% / 22,1% / 22,0% | 9,8% / 30,2% | € 13.333 | 5 | 7,2% |
| Hojiblanca | traditional | 9 | € 20.200 | 20,7% / 22,3% / 22,5% | 9,3% / 31,1% | € 11.453 | 6 | 21,0% |
| Hojiblanca | intensive | 5 | € 21.450 | 25,5% / 26,8% / 26,9% | 12,4% / 36,6% | € 18.697 | 5 | 21,0% |
| Manzanilla | traditional | 9 | € 20.200 | 21,0% / 22,6% / 22,8% | 9,1% / 31,6% | € 12.053 | 6 | 21,5% |
| Koroneiki | traditional | 9 | € 20.200 | 11,6% / 13,6% / 14,0% | 3,9% / 19,7% | € -2069 | 8 | 12,0% |
| Koroneiki | intensive | 5 | € 21.450 | 19,3% / 21,0% / 21,1% | 7,4% / 29,7% | € 9145 | 6 | 12,0% |
| Koroneiki | superintensive | 3 | € 29.950 | 25,8% / 27,1% / 27,1% | 14,0% / 36,0% | € 24.506 | 4 | 12,0% |
| Tsounati | traditional | 9 | € 20.200 | 22,2% / 23,7% / 23,8% | 12,9% / 31,1% | € 13.538 | 5 | 22,0% |
| Kalamon | traditional | 9 | € 20.905 | 19,4% / 21,1% / 21,3% | 8,3% / 29,4% | € 9795 | 6 | 20,4% |
| Chalkidiki | traditional | 9 | € 20.905 | 26,1% / 27,5% / 27,6% | 13,4% / 37,3% | € 20.978 | 5 | 27,6% |

## Ipotesi

- Investimento vivaio: terreno nudo 7.500 €/ha + oneri 2% + irrigazione 3.500 + preparazione (2.000/3.500/6.000) + piante × prezzo vivaio per età × moltiplicatore cultivar. Adulto tradizionale 30 anni: 30.000 €/ha + 2%.
- Ricavi: resa × moltiplicatore impianto (1/1,45/2) × curva età × stress da trapianto (prima annata 1 − 0,025 × (età − 1), seconda metà) × prezzo del fresco; mensa solo nel tradizionale con la frazione mensa media della cultivar.
- Costi: costo colturale della cultivar × (0,45 + 0,55 × fattore età); raccolta mensa manuale a giornate (kg/albero → kg/giornata, 90 €), olio scuotitore 750 €/ha, superintensivo scavallante 850 €/ha.
- Rinnovo intensivo a 45 anni e superintensivo a 25: preparazione + piante di 1 anno + 1.000 €/ha, senza ricomprare terreno né irrigazione.
- Valore residuo prudenziale all'ultima annata: (7.500 + min(22.500, investito − terreno) × 0,85/0,65/0,5 × fattore età) × 0,9.
- Scenari: pessimista prezzo ×0,85 raccolto ×0,8 costi ×1,1; base 1/1/1; ottimista prezzo ×1,15 raccolto ×1,1 costi ×1. VAN al 15%.
- Esclusi (come nel benchmark): malattie per età, logistica, invenduto, finanziamenti, certificazioni, Q effettiva, alternanza. Non è una simulazione integrata del motore.
