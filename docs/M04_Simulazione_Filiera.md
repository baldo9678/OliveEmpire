# M04 — Simulazioni integrate agricoltura → industria (clima SINTETICO DI TEST)

Generato da `tests/integration/m04-simulation-filiera.test.ts` sul Balance 3.5.22.17. Liquidità iniziale dello starter, nessun finanziamento, nessun ricavo (vendite M06/M07), sedi in affitto. Decisioni industriali provvisorie DEC-036…DEC-045 applicate. Unica fixture: lotto Leccino di prova per il blend (seconda cultivar non disponibile senza mercato).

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
| deliveredKg | 49.141 |
| refusedKg | {"Serve un frantoio (FR) nella sede e la politica d’ingresso olio":2872} |
| jobs | 21 |
| jobsCompleted | 21 |
| processEur | 4177 |
| maxWaitH | 2,777 |
| machineBusyRealH | 2,83 |
| blocked | [] |
| qualityStages | {"harvest":{"q":96.25,"avgH":111.33},"delivery":{"q":88.25,"avgH":120},"afterSorting":{"q":86.88,"avgH":121.58},"waitingInSiloH":70.44,"campaignStart":{"q":42.95,"avgH":192},"decayPerH":0.01,"singleApplication":{"lotsChecked":36,"maxRelativeError":7.54e-7}} |
| siloKg | 49.141 |
| siloByCalibre | {"large":41643,"small":760,"medium":6738} |
| campaigns | [{"calibre":"large","tanks":14,"kg":41643,"costEur":"9577.89","status":201},{"calibre":"small","tanks":1,"kg":760,"costEur":"174.80","status":201},{"calibre":"medium","tanks":3,"kg":6738,"costEur":"1549.74","status":201}] |
| treatedKg | 44.227 |
| campaignWasteKg | 4914 |
| avgQTreated | 42,96 |
| denocciolate | {"inKg":99,"outKg":81,"pitsKg":18,"processEur":"14.85","bookValueEur":125.6342,"costPerKg":1.548} |
| genealogyDepth | 5 |
| genealogyRoot | raccolta M03 |
| riconciliazione | {"costiAgricoli":{"lavorazioni":11800.16,"materiali":10360.79,"acqua":19698.85,"manutenzioneMezziAnnata1":350,"totale":42209.8},"costiRaccoltaCapitalizzati":35999.84,"costiIndustrialiCapitalizzati":{"crivellaturaOMolitura":4191.85,"campagneMaturazione":11302.43,"servizioBlend":0},"materialiPackaging":0,"conservazione":0,"ammortamentiAnnata1":{"agricoli":2333.33,"industriali":1386.86},"manutenzioneIndustrialeAnnata1":838.35,"canoneAnnata1":10350.75,"unitaProdotte":44226.9,"costoStoricoAllaProduzione":{"valore":49491.47,"€/kg":1.119},"costoEconomicoPienoAnnata1":{"totale":108613.21,"€/kg":2.456},"costoStoricoInMagazzinoFine":{"FRESH_OLIVES":{"valore":1987.8,"quantita":2872},"TABLE_OLIVES":{"valore":49506.32,"quantita":44209.08}},"fixtureEscluse":0,"sostenibilita":{"cassaIniziale":250000,"cassaMinima":2996.53,"cassaFinale":2996.53,"debitiFornitori":10350.75,"depositoRecuperabile":2587.69,"costiFissiDiCassaPerAnnataSenzaProduzione":11539.1,"annateCoperteDallaCassaFinale":0.26,"capexImmobilizzato":124000},"perNaturaOrizzonte":{"agricoli":22160.95,"irrigazione":19698.85,"raccolta":35999.84,"lavorazioneIndustriale":15494.28,"canoni":31052.25,"manutenzione":2348.58,"ammortamenti":7403.85,"altriCosti":4011.78},"capexOpexScorteCassa":{"capex":{"immobilizzazioniLorde":124000,"fondoAmmortamento":7403.85},"opex":{"costiDiPeriodoTotali":86676.26,"diCuiAmmortamentiNonMonetari":7403.85},"scorte":{"costoStoricoFine":51494.12},"cassaPerControparte":{"nota":"positivo = uscita di cassa, negativo = entrata","canoni":20701.5,"capex":124000,"capitale":-250000,"debiti":0,"deposito":2587.69,"opex":37859.37,"scorte":61854.91}}} |
| industryDepreciationEur | 2737,19 |
| industryMaintenanceEur | 1648,58 |
| rentTotalEur | 31.052,25 |
| payablesEur | 10.350,75 |
| stockBookValueEur | 51.494,12 |
| inventoryAccountEur | 51.494,12 |
| cashEnd | 2996,53 |
| cashMin | 2996,53 |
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
| deliveredKg | 43.412 |
| refusedKg | {} |
| jobs | 4 |
| jobsCompleted | 4 |
| processEur | 6077,68 |
| maxWaitH | 2,258 |
| machineBusyRealH | 2,5 |
| blocked | [] |
| oilL | 8862,5 |
| oilKg | 8118 |
| residueKg | 35.294 |
| massFraction | 0,187 |
| waitingH | 3,11 |
| oilBookValueEur | 13.287,45 |
| oilCostPerL | 1,499 |
| oilQ | 96,44 |
| oilClass | EVO |
| phenols | 674 |
| acidity | 0,132 |
| projection | ["0.5 annate: Q 95.6 EVO","1 annate: Q 94.7 EVO","2 annate: Q 92.9 EVO"] |
| blend | {"ok":true,"q":95.34,"cls":"EVO","outputL":6653.333333333334,"totalCostEur":"16196.69","costPerLEur":"2.4344","status":201,"errors":[]} |
| transfer | {"created":true,"jobId":"1ae4512b-57e6-4806-b5a8-6a34d5c420ba","costEur":"4.03","lotId":"5774e727-717e-4166-a593-6339b8a16f5b"} |
| riconciliazione | {"costiAgricoli":{"lavorazioni":7325.97,"materiali":7943.86,"acqua":20981.12,"manutenzioneMezziAnnata1":350,"totale":36600.95},"costiRaccoltaCapitalizzati":7209.77,"costiIndustrialiCapitalizzati":{"crivellaturaOMolitura":6077.68,"campagneMaturazione":0,"servizioBlend":200},"materialiPackaging":0,"conservazione":0,"ammortamentiAnnata1":{"agricoli":2333.33,"industriali":683.74},"manutenzioneIndustrialeAnnata1":306.88,"canoneAnnata1":10350.75,"unitaProdotte":8862.493,"costoStoricoAllaProduzione":{"valore":13287.45,"€/L":1.499},"costoEconomicoPienoAnnata1":{"totale":63563.1,"€/L":7.172},"costoStoricoInMagazzinoFine":{"OIL":{"valore":22491.48,"quantita":10849.16}},"fixtureEscluse":9000,"riconciliazioneCostoOlio":{"oliveConsumate":7209.77,"molitura":6077.68,"totale":13287.45,"litri":8862.493,"perLitro":1.499,"quotaRaccoltaPerLitro":0.814,"quotaMolituraPerLitro":0.686,"raccoltaNonConferitaRestaInMagazzino":0},"sostenibilita":{"cassaIniziale":250000,"cassaMinima":1805.24,"cassaFinale":1805.24,"debitiFornitori":12350.75,"depositoRecuperabile":2587.69,"costiFissiDiCassaPerAnnataSenzaProduzione":11007.63,"annateCoperteDallaCassaFinale":0.16,"capexImmobilizzato":163000},"perNaturaOrizzonte":{"agricoli":15269.83,"irrigazione":20981.12,"raccolta":7209.77,"lavorazioneIndustriale":6277.68,"canoni":31052.25,"manutenzione":1146.88,"ammortamenti":5817.08,"altriCosti":4016.26},"capexOpexScorteCassa":{"capex":{"immobilizzazioniLorde":163000,"fondoAmmortamento":5817.08},"opex":{"costiDiPeriodoTotali":78283.42,"diCuiAmmortamentiNonMonetari":5817.08},"scorte":{"costoStoricoFine":22491.48},"cassaPerControparte":{"nota":"positivo = uscita di cassa, negativo = entrata","canoni":20701.5,"capex":163000,"capitale":-250000,"debiti":0,"deposito":2587.69,"opex":31470.23,"scorte":30435.34}}} |
| industryDepreciationEur | 1150,42 |
| industryMaintenanceEur | 446,88 |
| rentTotalEur | 31.052,25 |
| payablesEur | 12.350,75 |
| stockBookValueEur | 22.491,48 |
| inventoryAccountEur | 22.491,48 |
| cashEnd | 1805,24 |
| cashMin | 1805,24 |
| notes | [] |
