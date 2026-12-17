# M03 — Simulazione integrata di 5 annate (clima sintetico di test)

Generato da `tests/integration/m03-simulation-5-annate.test.ts` sul Balance 3.5.22.17, mondo con orologio virtuale e clima **SINTETICO DI TEST** (seed `sim5`): non è una climatologia osservata (P0-01 aperto). Nessun ricavo: vendita, trasformazione e conferimento arrivano con M04/M06/M09; il raccolto resta in campo e la sua qualità decade.

Programma identico per tutti: contoterzista ordinario (M) per CO01–CO04 a dose raccomandata e FT01 al primo passaggio, potatura CT ordinaria biennale, impianto irriguo nell’annata 1 con politica «quality» e budget 60.000 €/annata; raccolta Nocellara manuale (40 operai, mensa), Coratina scuotitore CT, Arbequina e Koroneiki scavallante CT (olio). Patologie non attive (MIG-DISC-14).

## Dati per annata

| starter | season | cropKg | potentialKg | harvestedKg | lostKg | tableKg | oilKg | rejectKg | workEur | materialsEur | harvestEur | waterEur | waterM3 | depreciationEur | maintenanceEur | health | fertility | reserves | summerCoverage | note | cashEur | freshStockKg | freshStockEur | materialsStockEur |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| Nocellara T | 1 | 52752 | 70000 | 52752 | 0 | 49141 | 2872 | 739 | 11800 | 10361 | 36000 | 11103 | 39654 | 2333 | 350 | 0.998 | 0.844 | 62.7 | 1 | — | 144886 | 52013 | 36000 | 0 |
| Coratina I | 1 | 47878 | 61263 | 47878 | 0 | 0 | 47208 | 670 | 7036 | 7944 | 7500 | 10696 | 38201 | 2333 | 350 | 0.998 | 0.844 | 62 | 1 | — | 180974 | 47208 | 7500 | 0 |
| Arbequina S | 1 | 68045 | 120000 | 68045 | 0 | 0 | 67092 | 953 | 5830 | 10060 | 8500 | 8858 | 31637 | 2333 | 350 | 0.953 | 0.844 | 58.2 | 0.466 | — | 180901 | 67092 | 8174 | 0 |
| Koroneiki S | 1 | 101520 | 130000 | 101520 | 0 | 0 | 100099 | 1421 | 5830 | 9345 | 8500 | 8348 | 29813 | 2333 | 350 | 0.998 | 0.844 | 62 | 1 | — | 182128 | 100099 | 8500 | 0 |
| Nocellara T | 2 | 71581 | 70000 | 71581 | 0 | 67248 | 3604 | 729 | 4800 | 10361 | 43200 | 11871 | 42396 | 2333 | 350 | 1 | 0.873 | 49.9 | 1 | — | 73804 | 122865 | 79200 | 0 |
| Coratina I | 2 | 73481 | 69509 | 73480 | 1 | 0 | 72734 | 746 | 3536 | 7944 | 7500 | 10266 | 36665 | 2333 | 350 | 1 | 0.873 | 48.7 | 1 | — | 150878 | 119942 | 15000 | 0 |
| Arbequina S | 2 | 119961 | 120000 | 119961 | 0 | 0 | 118310 | 1651 | 3030 | 10060 | 8500 | 14764 | 52728 | 2333 | 350 | 1 | 0.873 | 48.2 | 1 | — | 143697 | 185402 | 16674 | 0 |
| Koroneiki S | 2 | 137334 | 130000 | 137333 | 1 | 0 | 135941 | 1392 | 3030 | 9345 | 8500 | 10626 | 37948 | 2333 | 350 | 1 | 0.873 | 48.7 | 1 | — | 149777 | 236040 | 17000 | 0 |
| Nocellara T | 3 | 48770 | 70000 | 48770 | 0 | 45857 | 2423 | 490 | 11800 | 10361 | 36000 | 11761 | 42003 | 2333 | 350 | 1 | 0.892 | 51.6 | 1 | — | 3033 | 171145 | 115199 | 0 |
| Coratina I | 3 | 55797 | 77756 | 55796 | 1 | 0 | 55237 | 559 | 7036 | 7944 | 7500 | 9954 | 35551 | 2333 | 350 | 1 | 0.892 | 50.5 | 1 | — | 117594 | 175179 | 22500 | 0 |
| Arbequina S | 3 | 85807 | 120000 | 85807 | 0 | 0 | 84949 | 858 | 5830 | 10060 | 8500 | 13786 | 49237 | 2333 | 350 | 1 | 0.892 | 50.3 | 1 | — | 104670 | 270351 | 25174 | 0 |
| Koroneiki S | 3 | 93222 | 130000 | 93221 | 1 | 0 | 92289 | 932 | 5830 | 9345 | 8500 | 12112 | 43258 | 2333 | 350 | 1 | 0.892 | 50.5 | 1 | — | 113140 | 328329 | 25500 | 0 |
| Nocellara T | 4 | 8219 | 70000 | 0 | 8219 | 0 | 0 | 0 | 0 | 0 | 0 | 148 | 529 | 2333 | 350 | 0.987 | 0.72 | 46.1 | 0.099 | ordine CO04 rifiutato: liquidità insufficiente; ordine FT01 rifiutato: liquidità insufficiente; trattamenti rifiutata: materiali insufficienti; raccolta rifiutata: liquidità insufficiente | 0 | 171145 | 115199 | 5769 |
| Coratina I | 4 | 79892 | 86003 | 79892 | 0 | 0 | 79093 | 799 | 3536 | 7944 | 7500 | 9398 | 33565 | 2333 | 350 | 1 | 0.904 | 44.2 | 0.889 | — | 88366 | 254272 | 29732 | 0 |
| Arbequina S | 4 | 120300 | 120000 | 120299 | 1 | 0 | 119096 | 1203 | 3030 | 10060 | 8500 | 12596 | 44986 | 2333 | 350 | 1 | 0.904 | 44.1 | 1 | — | 69633 | 389447 | 33674 | 0 |
| Koroneiki S | 4 | 130458 | 130000 | 130457 | 1 | 0 | 129152 | 1305 | 3030 | 9345 | 8500 | 12112 | 43258 | 2333 | 350 | 1 | 0.904 | 44.2 | 1 | — | 79303 | 457481 | 34000 | 0 |
| Nocellara T | 5 | 6342 | 70000 | 0 | 6342 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 2333 | 350 | 0.977 | 0.608 | 44.6 | 0.139 | ordine CO01 rifiutato: liquidità insufficiente; ordine CO02 rifiutato: liquidità insufficiente; ordine CO03 rifiutato: liquidità insufficiente; ordine CO04 rifiutato: liquidità insufficiente; ordine FT01 rifiutato: liquidità insufficiente; trattamenti rifiutata: materiali insufficienti; potatura rifiutata: liquidità insufficiente; raccolta rifiutata: liquidità insufficiente | 0 | 171145 | 115199 | 5769 |
| Coratina I | 5 | 66091 | 94250 | 66090 | 1 | 0 | 65430 | 660 | 7036 | 7944 | 7500 | 11102 | 39651 | 2333 | 350 | 1 | 0.912 | 48.7 | 1 | — | 53934 | 319702 | 37232 | 0 |
| Arbequina S | 5 | 84037 | 120000 | 84036 | 1 | 0 | 83196 | 840 | 5830 | 10060 | 8500 | 11409 | 40746 | 2333 | 350 | 1 | 0.912 | 48.6 | 1 | — | 32984 | 472643 | 42174 | 0 |
| Koroneiki S | 5 | 91080 | 130000 | 91079 | 1 | 0 | 90168 | 911 | 5830 | 9345 | 8500 | 11883 | 42440 | 2333 | 350 | 1 | 0.912 | 48.7 | 1 | — | 42895 | 547649 | 42500 | 0 |

## Totali sulle 5 annate

| Starter | Raccolto kg | Perso kg | Mensa kg | Lavorazioni € | Materiali € | Raccolta € | Acqua € | Ammortamenti € | Manutenzione € | Costo €/kg raccolto | Liquidità finale € |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| Nocellara T | 173103 | 14561 | 162246 | 28400 | 31083 | 115200 | 34883 | 11665 | 1750 | 1.288 | 0 |
| Coratina I | 323136 | 3 | 0 | 28180 | 39720 | 37500 | 51416 | 11665 | 1750 | 0.527 | 53934 |
| Arbequina S | 478148 | 2 | 0 | 23550 | 50300 | 42500 | 61413 | 11665 | 1750 | 0.400 | 32984 |
| Koroneiki S | 553610 | 4 | 0 | 23550 | 46725 | 42500 | 55081 | 11665 | 1750 | 0.327 | 42895 |
