# M04 — Simulazioni integrate agricoltura → industria (clima SINTETICO DI TEST)

Generato da `tests/integration/m04-simulation-filiera.test.ts` sul Balance 3.5.22.14. Liquidità iniziale dello starter, nessun finanziamento, nessun ricavo (vendite M06/M07), sedi in affitto. Decisioni industriali provvisorie DEC-036…DEC-045 applicate. Unica fixture: lotto Leccino di prova per il blend (seconda cultivar non disponibile senza mercato).

## Nocellara T

| Voce | Valore |
|---|---|
| cashStart | 250.000 |
| cashAfterAgriSetup | 202.169,6 |
| cashAfterIndustrySetup | 100.231,16 |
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
| qualityStages | {"harvest":{"q":96.25,"avgH":111.33},"delivery":{"q":88.25,"avgH":120},"afterSorting":{"q":86.88,"avgH":121.57},"waitingInSiloH":70.44,"campaignStart":{"q":42.95,"avgH":192},"decayPerH":0.01,"singleApplication":{"lotsChecked":36,"maxRelativeError":0.00000103}} |
| siloKg | 49.140 |
| siloByCalibre | {"large":41640,"medium":6740,"small":761} |
| campaigns | [{"calibre":"large","tanks":14,"kg":41640,"costEur":"9577.18","status":201},{"calibre":"medium","tanks":3,"kg":6740,"costEur":"1550.09","status":201},{"calibre":"small","tanks":1,"kg":761,"costEur":"175.03","status":201}] |
| treatedKg | 44.226 |
| campaignWasteKg | 4915 |
| avgQTreated | 42,96 |
| denocciolate | {"inKg":99,"outKg":81,"pitsKg":18,"processEur":"14.88","bookValueEur":125.8899,"costPerKg":1.548} |
| genealogyDepth | 4 |
| genealogyRoot | raccolta M03 |
| riconciliazione | {"costiAgricoli":{"lavorazioni":11800,"materiali":10360.79,"acqua":19698.85,"manutenzioneMezziAnnata1":350,"totale":42209.64},"costiRaccoltaCapitalizzati":36000,"costiIndustrialiCapitalizzati":{"crivellaturaOMolitura":4191.79,"campagneMaturazione":11302.3,"servizioBlend":0},"materialiPackaging":0,"conservazione":0,"ammortamentiAnnata1":{"agricoli":2333.33,"industriali":1386.86},"manutenzioneIndustrialeAnnata1":838.35,"canoneAnnata1":10350.75,"unitaProdotte":44226.407,"costoStoricoAllaProduzione":{"valore":49490.55,"€/kg":1.119},"costoEconomicoPienoAnnata1":{"totale":108613.02,"€/kg":2.456},"costoStoricoInMagazzinoFine":{"FRESH_OLIVES":{"valore":1988.66,"quantita":2873.271},"TABLE_OLIVES":{"valore":49505.43,"quantita":44208.55}},"fixtureEscluse":0,"sostenibilita":{"cassaIniziale":250000,"cassaMinima":2996.72,"cassaFinale":2996.72,"debitiFornitori":10350.75,"depositoRecuperabile":2587.69,"costiFissiDiCassaPerAnnataSenzaProduzione":11539.1,"annateCoperteDallaCassaFinale":0.26,"capexImmobilizzato":124000},"perNaturaOrizzonte":{"agricoli":22160.79,"irrigazione":19698.85,"raccolta":36000,"lavorazioneIndustriale":15494.09,"canoni":31052.25,"manutenzione":2348.58,"ammortamenti":7403.85,"altriCosti":4011.78},"capexOpexScorteCassa":{"capex":{"immobilizzazioniLorde":124000,"fondoAmmortamento":7403.85},"opex":{"costiDiPeriodoTotali":86676.1,"diCuiAmmortamentiNonMonetari":7403.85},"scorte":{"costoStoricoFine":51494.09},"cassaPerControparte":{"nota":"positivo = uscita di cassa, negativo = entrata","canoni":20701.5,"capex":124000,"capitale":-250000,"debiti":0,"deposito":2587.69,"opex":37859.21,"scorte":61854.88}}} |
| industryDepreciationEur | 2737,19 |
| industryMaintenanceEur | 1648,58 |
| rentTotalEur | 31.052,25 |
| payablesEur | 10.350,75 |
| stockBookValueEur | 51.494,09 |
| inventoryAccountEur | 51.494,09 |
| cashEnd | 2996,72 |
| cashMin | 2996,72 |
| notes | [] |

## Coratina I

| Voce | Valore |
|---|---|
| cashStart | 250.000 |
| cashAfterAgriSetup | 207.063,77 |
| cashAfterIndustrySetup | 66.125,33 |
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
| oilQ | 96,06 |
| oilClass | EVO |
| phenols | 557 |
| acidity | 0,133 |
| projection | ["0.5 annate: Q 95.0 EVO","1 annate: Q 93.9 EVO","2 annate: Q 91.8 EVO"] |
| blend | {"ok":true,"q":94.89,"cls":"EVO","outputL":6653.333333333334,"totalCostEur":"15147.15","costPerLEur":"2.2766","status":201,"errors":[]} |
| transfer | nessun olio libero o serbatoio per il travaso |
| riconciliazione | {"costiAgricoli":{"lavorazioni":7325.89,"materiali":7943.86,"acqua":20981.12,"manutenzioneMezziAnnata1":350,"totale":36600.87},"costiRaccoltaCapitalizzati":7209.85,"costiIndustrialiCapitalizzati":{"crivellaturaOMolitura":6077.84,"campagneMaturazione":0,"servizioBlend":200},"materialiPackaging":0,"conservazione":0,"ammortamentiAnnata1":{"agricoli":2333.33,"industriali":683.75},"manutenzioneIndustrialeAnnata1":306.88,"canoneAnnata1":10350.75,"unitaProdotte":10426.717,"costoStoricoAllaProduzione":{"valore":13287.69,"€/L":1.274},"costoEconomicoPienoAnnata1":{"totale":63563.27,"€/L":6.096},"costoStoricoInMagazzinoFine":{"OIL":{"valore":22487.69,"quantita":12413.384}},"fixtureEscluse":9000,"riconciliazioneCostoOlio":{"oliveConsumate":7209.85,"molitura":6077.84,"totale":13287.69,"litri":10426.717,"perLitro":1.274,"quotaRaccoltaPerLitro":0.691,"quotaMolituraPerLitro":0.583,"raccoltaNonConferitaRestaInMagazzino":0},"sostenibilita":{"cassaIniziale":250000,"cassaMinima":1809.11,"cassaFinale":1809.11,"debitiFornitori":12350.75,"depositoRecuperabile":2587.69,"costiFissiDiCassaPerAnnataSenzaProduzione":11007.63,"annateCoperteDallaCassaFinale":0.16,"capexImmobilizzato":163000},"perNaturaOrizzonte":{"agricoli":15269.75,"irrigazione":20981.12,"raccolta":7209.85,"lavorazioneIndustriale":6277.84,"canoni":31052.25,"manutenzione":1146.88,"ammortamenti":5817.09,"altriCosti":4016.26},"capexOpexScorteCassa":{"capex":{"immobilizzazioniLorde":163000,"fondoAmmortamento":5817.09},"opex":{"costiDiPeriodoTotali":78283.35,"diCuiAmmortamentiNonMonetari":5817.09},"scorte":{"costoStoricoFine":22487.69},"cassaPerControparte":{"nota":"positivo = uscita di cassa, negativo = entrata","canoni":20701.5,"capex":163000,"capitale":-250000,"debiti":0,"deposito":2587.69,"opex":31470.15,"scorte":30431.55}}} |
| industryDepreciationEur | 1150,43 |
| industryMaintenanceEur | 446,88 |
| rentTotalEur | 31.052,25 |
| payablesEur | 12.350,75 |
| stockBookValueEur | 22.487,69 |
| inventoryAccountEur | 22.487,69 |
| cashEnd | 1809,11 |
| cashMin | 1809,11 |
| notes | [] |
