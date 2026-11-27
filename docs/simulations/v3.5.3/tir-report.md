# TIR per combinazione cultivar × impianto (v3.5.3 §8.2, A34)

Configurazione `3.5.3-b1`. Rigenerare con `pnpm tsx scripts/sim/v353-tir.ts`. Flussi per ettaro.

Benchmark della chat da ricostruire (non certificazione): Nocellara T 28,5%, Cerignola T 22,9%, Manzanilla T 21,3%, Kalamon T 20,1%, Biancolilla I 20,2%, Coratina I 29,1%, Arbequina S 20,3%, Lecciana S 26,7%.

## Età di vivaio migliore, 20 annate

| Cultivar | Impianto | Età migliore | TIR pess. / base / ott. | VAN 15% base | Payback | Capitale minimo | TIR 10 / 30 annate (base) |
|---|---|---|---|---|---|---|---|
| nocellara | traditional | 8 | 17,9% / 34,4% / 46,4% | € 27.342 | 4 | € 16.205 | 34,8% / 34,3% |
| bella_cerignola | traditional | 8 | 13,7% / 28,1% / 38,4% | € 18.465 | 5 | € 16.490 | 28,6% / 28,0% |
| manzanilla | traditional | 9 | 10,6% / 25,2% / 35,8% | € 13.900 | 5 | € 16.700 | 26,1% / 25,1% |
| kalamon | traditional | 8 | 10,8% / 24,4% / 34,2% | € 12.783 | 5 | € 15.920 | 25,2% / 24,3% |
| biancolilla | traditional | 9 | 6,0% / 15,7% / 22,5% | € 873 | 8 | € 16.348 | 17,1% / 15,4% |
| biancolilla | intensive | 4 | 8,8% / 25,1% / 35,8% | € 12.121 | 5 | € 15.710 | 23,8% / 25,2% |
| coratina | traditional | 9 | 12,2% / 25,5% / 35,0% | € 14.702 | 5 | € 16.700 | 26,3% / 25,5% |
| coratina | intensive | 5 | 14,0% / 35,4% / 50,2% | € 27.647 | 4 | € 17.950 | 34,7% / 35,5% |
| arbequina | traditional | 9 | 1,7% / 10,3% / 16,3% | € -6175 | 11 | € 16.451 | 12,1% / 9,9% |
| arbequina | intensive | 4 | -3,2% / 13,9% / 23,7% | € -1309 | 8 | € 15.512 | 12,3% / 14,1% |
| arbequina | superintensive | 2 | 8,7% / 23,1% / 32,3% | € 13.127 | 5 | € 24.350 | 21,7% / 23,1% |
| lecciana | traditional | 8 | 4,9% / 14,6% / 21,4% | € -508 | 8 | € 16.490 | 15,7% / 14,4% |
| lecciana | intensive | 4 | 4,5% / 21,7% / 32,5% | € 8696 | 6 | € 16.910 | 20,2% / 21,8% |
| lecciana | superintensive | 2 | 16,5% / 32,0% / 43,0% | € 31.247 | 4 | € 26.750 | 30,9% / 32,1% |

## Adulto tradizionale (30 anni), 20 annate, base

| Cultivar | TIR | VAN 15% | Payback | Capitale minimo |
|---|---|---|---|---|
| nocellara | 28,3% | € 25.410 | 4 | € 30.600 |
| bella_cerignola | 22,8% | € 14.957 | 5 | € 30.600 |
| manzanilla | 18,9% | € 7445 | 6 | € 30.600 |
| kalamon | 18,9% | € 7352 | 6 | € 30.600 |
| biancolilla | 10,9% | € -7796 | 10 | € 30.600 |
| coratina | 19,8% | € 9167 | 6 | € 30.600 |
| arbequina | 6,5% | € -16.027 | 15 | € 30.600 |
| lecciana | 11,3% | € -7107 | 9 | € 30.600 |

## Tutte le età di vivaio, 20 annate, base

| Cultivar | Impianto | età 1 | età 2 | età 3 | età 4 | età 5 | età 6 | età 7 | età 8 | età 9 | età 10 |
|---|---|---|---|---|---|---|---|---|---|---|---|
| nocellara | traditional | 17,7% | 20,8% | 24,4% | 27,8% | 30,7% | 32,9% | 34,1% | 34,4% | 34,3% | 33,4% |
| bella_cerignola | traditional | 15,1% | 17,7% | 20,5% | 23,2% | 25,5% | 27,1% | 28,0% | 28,1% | 27,9% | 27,1% |
| manzanilla | traditional | 13,2% | 15,4% | 17,9% | 20,2% | 22,3% | 23,9% | 24,8% | 25,2% | 25,2% | 24,7% |
| kalamon | traditional | 13,1% | 15,3% | 17,8% | 20,0% | 22,0% | 23,4% | 24,2% | 24,4% | 24,3% | 23,7% |
| biancolilla | traditional | 8,2% | 9,4% | 11,0% | 12,5% | 13,7% | 14,7% | 15,4% | 15,6% | 15,7% | 15,3% |
| biancolilla | intensive | 16,8% | 20,4% | 23,5% | 25,1% | 24,7% | 23,5% | 21,7% | 19,3% | 16,7% | 14,3% |
| coratina | traditional | 12,4% | 14,4% | 17,0% | 19,5% | 21,8% | 23,6% | 24,8% | 25,3% | 25,5% | 25,2% |
| coratina | intensive | 21,4% | 26,9% | 32,2% | 35,4% | 35,4% | 34,2% | 31,8% | 28,6% | 24,9% | 21,5% |
| arbequina | traditional | 4,7% | 5,6% | 6,8% | 7,9% | 8,8% | 9,5% | 10,0% | 10,3% | 10,3% | 10,1% |
| arbequina | intensive | 8,2% | 10,6% | 12,7% | 13,9% | 13,8% | 13,2% | 12,0% | 10,5% | 8,8% | 7,2% |
| arbequina | superintensive | 20,8% | 23,1% | 22,1% | — | — | — | — | — | — | — |
| lecciana | traditional | 7,7% | 8,9% | 10,5% | 11,9% | 13,1% | 14,0% | 14,5% | 14,6% | 14,6% | 14,1% |
| lecciana | intensive | 14,3% | 17,6% | 20,4% | 21,7% | 21,2% | 19,9% | 18,0% | 15,7% | 13,3% | 11,1% |
| lecciana | superintensive | 28,7% | 32,0% | 30,0% | — | — | — | — | — | — | — |

## Ipotesi

- Ricavi: resa potenziale per età × prezzo del fresco del listino v3.5.3; cultivar da mensa in tradizionale 80% mensa e 20% olio, le altre tutto olio.
- Costi colturali medi €/ha da §8.2 dal primo anno; raccolta: mensa a mano 0,40 €/kg (90 €/giornata ÷ 225 kg), olio tradizionale/intensivo scuotitore 750 €/ha, superintensivo scavallante 850 €/ha; trasporto 0,05 €/kg.
- Investimento: terreno nudo 7.500 €/ha + preparazione (2.000/3.500/6.000) + piante del vivaio × moltiplicatore cultivar; irrigazione 3.500 €/ha solo dove obbligatoria (superintensivo). Adulto tradizionale: prezzo complessivo per età + oneri 2% sull'immobile.
- Stress da trapianto (master): prima annata 1 − 0,025 × (età − 1), seconda metà della perdita, poi nessuno.
- Valore residuo: tradizionale al listino dell'età raggiunta; intensivo/superintensivo terreno + (preparazione + piante) × vita residua (vita 42 e 22 annate).
- Scenari: pessimista prezzo ×0,85 raccolto ×0,8 costi ×1,1; base 1/1/1; ottimista prezzo ×1,15 raccolto ×1,1 costi ×1. Nessun seme stocastico in questa versione (alternanza e malattie non incluse).
