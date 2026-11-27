# Simulazione economica della prima annata — startup v3.5.1

Catalogo `2.14.0` (hash `58a31ae2f3fb57ce`), seme `v351-startup`, 1000 estrazioni Monte Carlo. Rigenerare con `pnpm sim:startup`: stesso seme e catalogo danno gli stessi file.

Modello aggregato (`packages/simulation/src/startup.ts`): prezzi, costi, rese, capacità, finestre e domanda vengono dal catalogo versionato; calibri dalla lognormale troncata del motore, fabbricati da `quoteFacility`/`requiredAreaM2`. **Non** è il backtest multiplayer del gate §10.3 (1.000 imprese × 20 annate): misura la tenuta della startup e quali coefficienti B pesano.

Scenario: starter kit 10 ha nocellara, 30 anni, tradizionale, sicilia; capitale €250.000; raccolta manual con 12 addetti; cure: 1 concimazione, 2 trattamenti, 1 trinciatura, potatura ordinaria ogni due annate (½ per annata).

## 1. Esito per strategia, annata media

### Giocatore singolo (prezzi e domanda non vincolanti)

| Strategia | Investimenti | Costi | Ricavi | Utile netto | Cassa minima | Cassa fine annata | ROI su 250k | Avvisi |
|---|---:|---:|---:|---:|---:|---:|---:|---|
| Agricoltore: vendita del fresco | € 0 | € 26.194 | € 152.714 | € 101.216 | € 223.806 | € 351.216 | 40,5% | — |
| Basi DO/SV vendute a stock | € 119.840 | € 36.745 | € 242.348 | € 160.293 | € 93.415 | € 295.690 | 64,1% | — |
| Integrato: schiacciate e denocciolate HoReCa in secchielli | € 142.940 | € 82.432 | € 329.265 | € 192.147 | € 24.628 | € 305.856 | 76,9% | — |
| Microfrantoio: olio EVO sfuso | € 102.295 | € 33.894 | € 75.891 | € 28.815 | € 113.811 | € 182.498 | 11,5% | — |
| Integrato + conferimenti NPC (mensa) | € 148.690 | € 104.239 | € 363.726 | € 202.080 | € 4875 | € 310.277 | 80,8% | — |

### Mondo simmetrico, 1.000 attivi con lo stesso starter kit e la stessa strategia

| Strategia | Investimenti | Costi | Ricavi | Utile netto | Cassa minima | Cassa fine annata | ROI su 250k | Avvisi |
|---|---:|---:|---:|---:|---:|---:|---:|---|
| Agricoltore: vendita del fresco | € 0 | € 24.854 | € 5329 | −€ 19.525 | € 225.146 | € 230.475 | −7,8% | Pool di sistema olive da mensa: venduti 1200 kg su 64962; Pool di sistema olive da olio: venduti 1800 kg su 5038 |
| Basi DO/SV vendute a stock | € 119.840 | € 36.680 | € 28.462 | −€ 2869 | € 93.480 | € 121.942 | −1,2% | Pool di sistema olive da olio: venduti 1800 kg su 5038 |
| Integrato: schiacciate e denocciolate HoReCa in secchielli | € 142.940 | € 60.938 | € 20.696 | −€ 13.807 | € 46.122 | € 66.818 | −5,5% | Pool di sistema olive da olio: venduti 1800 kg su 5038 |
| Microfrantoio: olio EVO sfuso | € 102.295 | € 33.894 | € 17.360 | −€ 15.494 | € 113.811 | € 131.171 | −6,2% | — |
| Integrato + conferimenti NPC (mensa) | € 154.335 | € 97.262 | € 20.696 | −€ 15.574 | € 13.019 | € 19.099 | −6,2% | Pool di sistema olive da olio: venduti 1800 kg su 5038 |

### Mondo simmetrico, 10 attivi (N_effective al minimo di catalogo 100)

| Strategia | Investimenti | Costi | Ricavi | Utile netto | Cassa minima | Cassa fine annata | ROI su 250k | Avvisi |
|---|---:|---:|---:|---:|---:|---:|---:|---|
| Agricoltore: vendita del fresco | € 0 | € 25.135 | € 47.287 | € 17.722 | € 224.865 | € 267.722 | 7,1% | Pool di sistema olive da mensa: venduti 12000 kg su 64962 |
| Basi DO/SV vendute a stock | € 119.840 | € 36.745 | € 232.453 | € 153.089 | € 93.415 | € 287.595 | 61,2% | — |
| Integrato: schiacciate e denocciolate HoReCa in secchielli | € 142.940 | € 71.450 | € 182.200 | € 96.337 | € 35.610 | € 193.726 | 38,5% | — |
| Microfrantoio: olio EVO sfuso | € 102.295 | € 33.894 | € 75.891 | € 28.815 | € 113.811 | € 182.498 | 11,5% | — |
| Integrato + conferimenti NPC (mensa) | € 153.950 | € 99.494 | € 182.200 | € 87.631 | € 7841 | € 156.848 | 35,1% | — |

Dettaglio (giocatore singolo):

- **Agricoltore: vendita del fresco**: raccolto 70.000 kg, Q mensa 97; masse harvest 70.000, tableEligible 64.962, oilCategory 5038; investimenti nessuno; capacità harvestHours 23.33, tableWindowHours 38.4, freshTablePrice 2.25, unsoldFreshTableKg 0, unsoldFreshOilKg 0.
- **Basi DO/SV vendute a stock**: raccolto 70.000 kg, Q mensa 97; masse harvest 70.000, tableEligible 64.962, oilCategory 5038, doMature 35.298, svMature 21.880; investimenti calibrator € 7350, drums € 8260, prfv_L € 16.480, facility € 87.750; capacità harvestHours 23.33, tableWindowHours 38.4, unsoldFreshOilKg 0, drums 236, prfv L, doHours 21, svHours 49, sellThroughDo 1, sellThroughSv 1, facilityM2 180.
- **Integrato: schiacciate e denocciolate HoReCa in secchielli**: raccolto 70.000 kg, Q mensa 97; masse harvest 70.000, tableEligible 64.962, oilCategory 5038, doMature 35.298, svMature 21.880, schiacciate 34.592, denocciolate 17.942; investimenti calibrator € 7350, drums € 8260, prfv_L € 16.480, crusher € 3150, pitter € 9450, bench € 750, facility € 97.500; capacità harvestHours 23.33, tableWindowHours 38.4, unsoldFreshOilKg 0, drums 236, prfv L, doHours 21, svHours 49, packingHours 116.73, crusherHours 35.3, pitterHours 43.76, sellThroughDo 1, sellThroughSv 1, facilityM2 200.
- **Microfrantoio: olio EVO sfuso**: raccolto 70.000 kg, Q mensa 97; masse harvest 70.000, tableEligible 64.962, oilCategory 5038, oilLitres 12.240; investimenti micro_mill € 44.000, oil_silo € 14.420, facility € 43.875; capacità harvestHours 23.33, tableWindowHours 38.4, oilSilosM 2, millHours 56, sellThrough 1.
- **Integrato + conferimenti NPC (mensa)**: raccolto 70.000 kg, Q mensa 97; masse harvest 70.000, tableEligible 64.962, oilCategory 5038, npcTable 6937, doMature 39.068, svMature 24.217, schiacciate 38.286, denocciolate 19.858; investimenti calibrator € 7350, drums € 9135, prfv_L € 16.480, crusher € 3150, pitter € 9450, bench € 750, facility € 102.375; capacità harvestHours 23.33, tableWindowHours 38.4, unsoldFreshOilKg 0, npcBudget 12313.95, npcFundingLimitKg 6937, drums 261, prfv L, doHours 21, svHours 49, packingHours 129.2, crusherHours 39.07, pitterHours 48.43, sellThroughDo 1, sellThroughSv 1, facilityM2 210, npcAdvancePaid 7804.13.

## 2. Monte Carlo

Annata: produzione × lognormale (σ 0.15) con evento avverso p 0.15 (perdita 0.1–0.4); peso del frutto × 0.9–1.1; Q mensa −0–8 punti; mercato trasformati × 0.85–1.15; venduto entro l'annata 0.7–1 (B).

### Giocatore singolo (prezzi e domanda non vincolanti)

| Strategia | Utile P10 | P50 | P90 | Prob. perdita | Cassa minima P10 | Peggiore | Prob. cassa < 0 |
|---|---:|---:|---:|---:|---:|---:|---:|
| Agricoltore: vendita del fresco | € 74.108 | € 96.561 | € 121.906 | 0% | € 220.218 | € 217.191 | 0% |
| Basi DO/SV vendute a stock | € 89.447 | € 126.196 | € 172.048 | 0% | € 74.584 | € 44.021 | 0% |
| Integrato: schiacciate e denocciolate HoReCa in secchielli | € 106.737 | € 150.331 | € 204.860 | 0% | € 847 | −€ 41.219 | 9,2% |
| Microfrantoio: olio EVO sfuso | € 9926 | € 19.228 | € 30.589 | 0% | € 108.761 | € 104.501 | 0% |
| Integrato + conferimenti NPC (mensa) | € 123.612 | € 163.805 | € 211.081 | 0% | −€ 986 | −€ 41.219 | 13% |

### Mondo simmetrico, 1.000 attivi con lo stesso starter kit e la stessa strategia

| Strategia | Utile P10 | P50 | P90 | Prob. perdita | Cassa minima P10 | Peggiore | Prob. cassa < 0 |
|---|---:|---:|---:|---:|---:|---:|---:|
| Agricoltore: vendita del fresco | −€ 23.446 | −€ 18.500 | −€ 14.154 | 100% | € 221.824 | € 219.021 | 0% |
| Basi DO/SV vendute a stock | −€ 7800 | −€ 1841 | € 3429 | 65,4% | € 74.612 | € 44.063 | 0% |
| Integrato: schiacciate e denocciolate HoReCa in secchielli | −€ 18.257 | −€ 12.760 | −€ 7217 | 100% | € 22.667 | −€ 12.765 | 1,6% |
| Microfrantoio: olio EVO sfuso | −€ 19.119 | −€ 14.808 | −€ 9805 | 100% | € 108.761 | € 104.501 | 0% |
| Integrato + conferimenti NPC (mensa) | −€ 19.399 | −€ 14.822 | −€ 10.457 | 100% | € 4621 | −€ 30.395 | 4,2% |

## 3. Stress (giocatore singolo)

| Scenario | Agricoltore | Basi DO/SV vendute a stock | Integrato | Microfrantoio | Integrato + conferimenti NPC (mensa) |
|---|---:|---:|---:|---:|---:|
| Base (annata media) | € 101.216 | € 160.293 | € 192.147 | € 28.815 | € 202.080 |
| Raccolto scarso −40% | € 58.395 | € 93.029 | € 111.689 | € 13.546 | € 144.827 |
| Raccolto abbondante +30% | € 133.331 | € 210.832 | € 252.581 | € 40.645 | € 252.581 |
| Prezzi trasformati −30% | € 101.216 | € 103.701 | € 120.116 | € 10.601 | € 122.889 |
| Prezzi trasformati +30% | € 101.216 | € 216.884 | € 264.177 | € 47.029 | € 276.918 |
| Invenduto 30% | € 101.216 | € 106.545 | € 128.504 | € 12.785 | € 137.212 |
| Frutti piccoli (peso −10%) | € 98.631 | € 143.751 | € 176.273 | € 28.815 | € 192.493 |
| Raccolta con abbacchiatore | € 85.998 | € 119.130 | € 137.000 | € 34.530 | € 170.605 |
| Olio EVO a 7,80 €/L (v3.5.1 §10.2) | € 101.216 | € 160.293 | € 192.147 | € 44.483 | € 202.080 |

Utile netto dopo imposte (20%). Avvisi negli scenari: 
- Raccolto abbondante +30%: integrated_horeca: Cassa negativa prima degli incassi: -14.989 €; integrated_npc: Cassa negativa prima degli incassi: -14.989 €
- Raccolta con abbacchiatore: fresh: Raccolta: 66.7 h contro 38.4 h di finestra mensa; solo 58% raccoglibile da mensa; bases_stock: Raccolta: 66.7 h contro 38.4 h di finestra mensa; solo 58% raccoglibile da mensa; integrated_horeca: Raccolta: 66.7 h contro 38.4 h di finestra mensa; solo 58% raccoglibile da mensa; mill: Raccolta: 66.7 h contro 38.4 h di finestra mensa; solo 58% raccoglibile da mensa; integrated_npc: Raccolta: 66.7 h contro 38.4 h di finestra mensa; solo 58% raccoglibile da mensa

## 4. Verifica degli esempi della specifica

| Rif. | Voce | Specifica | Modello | Esito |
|---|---|---:|---:|---|
| §6.4 | Agricoltore 1 ha, 7 t, 80/20: fattura | 14.420 | 14.420 | coincide |
| §6.4 | Limite con €50k, anticipo 100% | 17,24 | 17,24 | coincide |
| §6.4 | Limite con €50k, anticipo 50% | 28,17 | 28,17 | coincide |
| §6.4 | Limite con €50k, anticipo 30% | 37,74 | 37,74 | coincide |
| §6.4 | Limite con €50k, anticipo 20% | 45,45 | 45,45 | coincide |
| §10.3 | Olio da 1.000 kg, resa 19%: litri | 207,65 | 207,65 | coincide |
| §10.3 | Olio da 1.000 kg: costo con filtro 0,04 €/L | 1438,31 | 1438,31 | coincide |
| §10.3 | Conferimento 30 t entrambe: fattura | 63.225 | 63.225 | coincide |
| §10.3 | Crivellatura 30 t a 0,025 €/kg (taglia M) | 750 | 750 | coincide |

## 5. Ipotesi fuori catalogo (B/I)

- B piano colturale per annata: 1 concimazione, 2 trattamenti, 1 trinciatura, potatura ordinaria biennale (½ del costo); tariffe contoterzi di catalogo.
- I stabilimento alimentare nuovo, dimensionato con `requiredAreaM2` sulle macchine e su un magazzino per i fusti pieni (300 kg/m² di catalogo); il magazzino dello starter kit non è alimentare e non viene usato.
- I ammortamenti: macchine sulla vita di catalogo, fabbricato 30 annate, fusti 10 annate; installazione in % di catalogo inclusa negli investimenti.
- I calibratrice, schiacciatrice, denocciolatrice in taglia S; DO tutta a schiacciate e SV tutta a denocciolate; secchielli da 10 kg Standard su un banco manuale.
- I prezzi HoReCa = listino × classe (SV 75% medie / 25% piccole) × qualità minima della commessa (76 → 1,05) × 0,85 sconto volume; costi commerciali 7% dei ricavi.
- I basi a stock: listino stock × coefficiente medio di calibro (§9.2) pesato sui calibri raccomandati; nessun costo di vendita.
- I silos PRFV: la taglia singola più piccola che contiene la massa fresca SV; fusti = massa DO matura / 150 kg utili.
- I NPC: stessa distribuzione dei calibri dello starter kit; 50% della cassa minima residua, anticipo 50%, costo successivo 0,65 €/kg (esempio §6.4).
- I mondo simmetrico: tutti gli attivi con lo stesso starter kit e la stessa strategia; la domanda finale per 1.000 attivi è divisa fra gli attivi, senza produzione NPC concorrente (ipotesi favorevole al giocatore).
- Fuori modello: cassoni da 240 kg (non ancora a catalogo), usura e guasti, interessi, deterioramento del fresco invenduto (vale zero), tempi di trasporto e incasso (incassi entro l'annata).
