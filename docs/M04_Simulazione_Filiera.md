# M04 — Simulazioni integrate agricoltura → industria (clima SINTETICO DI TEST)

Generato da `tests/integration/m04-simulation-filiera.test.ts` sul Balance 3.5.22.3. Liquidità iniziale dello starter, nessun finanziamento, nessun ricavo (vendite M06/M07), sedi in affitto. Decisioni industriali provvisorie DEC-036…DEC-045 applicate. Unica fixture: lotto Leccino di prova per il blend (seconda cultivar non disponibile senza mercato).

## Nocellara T

| Voce | Valore |
|---|---|
| cashStart | 250.000 |
| cashAfterAgriSetup | 196.989,21 |
| cashAfterIndustrySetup | 95.050,77 |
| rentEur | 10.350,75 |
| depositEur | 2587,69 |
| capexEur | 89.000 |
| cropKg | 52.752 |
| harvestedKg | 52.752 |
| lostKg | 0 |
| harvestCostEur | 36.000 |
| deliveredKg | 49.140 |
| refusedKg | {"Serve un frantoio (FR) nella sede e la politica d’ingresso olio":2872} |
| jobs | 21 |
| jobsCompleted | 21 |
| processEur | 4176,91 |
| maxWaitH | 2,822 |
| machineBusyRealH | 2,83 |
| blocked | [] |
| siloKg | 49.140 |
| siloByCalibre | {"small":761,"large":41640,"medium":6740} |
| campaigns | [{"calibre":"small","tanks":1,"kg":761,"costEur":"175.03","status":201},{"calibre":"large","tanks":14,"kg":41640,"costEur":"9577.18","status":201},{"calibre":"medium","tanks":3,"kg":6740,"costEur":"1550.09","status":201}] |
| treatedKg | 44.226 |
| campaignWasteKg | 4915 |
| avgQTreated | 42,96 |
| denocciolate | {"inKg":99,"outKg":81,"pitsKg":18,"processEur":"14.88","bookValueEur":125.8899,"costPerKg":1.548} |
| genealogyDepth | 4 |
| genealogyRoot | raccolta M03 |
| industryDepreciationEur | 2737,19 |
| industryMaintenanceEur | 1648,58 |
| rentTotalEur | 31.052,25 |
| payablesEur | 10.350,75 |
| stockBookValueEur | 51.494,09 |
| inventoryAccountEur | 51.494,09 |
| cashEnd | 7008,5 |
| cashMin | 7008,5 |
| notes | [] |

## Coratina I

| Voce | Valore |
|---|---|
| cashStart | 250.000 |
| cashAfterAgriSetup | 203.091,85 |
| cashAfterIndustrySetup | 62.153,41 |
| rentEur | 10.350,75 |
| depositEur | 2587,69 |
| capexEur | 128.000 |
| cropKg | 44.029 |
| harvestedKg | 44.029 |
| lostKg | 0 |
| harvestCostEur | 7500 |
| deliveredKg | 43.413 |
| refusedKg | {} |
| jobs | 4 |
| jobsCompleted | 4 |
| processEur | 6077,84 |
| maxWaitH | 2,258 |
| machineBusyRealH | 2,5 |
| blocked | [] |
| oilL | 10.426,7 |
| oilKg | 9550,9 |
| residueKg | 37.112 |
| massFraction | 0,22 |
| waitingH | 3,11 |
| oilBookValueEur | 13.287,69 |
| oilCostPerL | 1,274 |
| oilQ | 95,72 |
| oilClass | EVO |
| phenols | 701 |
| acidity | 0,138 |
| projection | ["0.5 annate: Q 94.9 EVO","1 annate: Q 94.1 EVO","2 annate: Q 92.5 EVO"] |
| blend | {"ok":true,"q":94.13,"cls":"EVO","outputL":6653.333333333334,"totalCostEur":"15147.15","costPerLEur":"2.2766","status":201,"errors":[]} |
| transfer | nessun olio libero o serbatoio per il travaso |
| industryDepreciationEur | 1150,43 |
| industryMaintenanceEur | 446,88 |
| rentTotalEur | 31.052,25 |
| payablesEur | 10.350,75 |
| stockBookValueEur | 22.487,69 |
| inventoryAccountEur | 22.487,69 |
| cashEnd | 3825,37 |
| cashMin | 3825,37 |
| notes | [] |
