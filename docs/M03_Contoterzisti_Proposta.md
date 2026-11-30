# M03 — Proposta di capacità dei contoterzisti (provvisoria, da approvare)

Generato con `npx tsx scripts/m03/ct-capacity.ts` sul Balance 3.5.22.2 (sola lettura). Nessun valore è stato aggiunto al Balance.

## Regola provvisoria attuale (MIG-DISC-13)
Un'unità contoterzista **per azienda, distretto e tipo** (concime, fito, trincia, potatura, scuotitore, scavallante), con la portata del mezzo di riferimento della fascia (economico S, ordinario M, rapido L; Master §5 «stesse portate»), prenotata nel tempo come i mezzi propri. È identificata nel codice come `ct:<distretto>:<tipo>:<fascia>` ed è separata dalle regole definitive: nessuna scarsità tra giocatori diversi.

## Confronto numerico (programma colturale completo: CO01–CO04 in 6 passaggi, FT_1, TR_1, TR_2; dosi raccomandate)
Colonne: ore reali del programma per **una** unità; occupazione della finestra più critica (ore del passaggio / durata della finestra); costo CT per annata; costo operativo con mezzi propri (ore × costo orario trattore + attrezzo); capex della flotta propria (trattore + spandiconcime + atomizzatore + trincia della stessa fascia); costo fisso annuo proprio (ammortamento + manutenzione 3%); ettari di pareggio (costo fisso / risparmio per ettaro).

| Tecnologia | ha | Fascia | Ore reali | Finestra critica | CT €/annata | Proprio operativo € | Capex proprio € | Fisso annuo € | Pareggio ha |
|---|---:|---|---:|---:|---:|---:|---:|---:|---:|
| T | 10 | S | 6.74 | 10% | 5.450 | 3.067 | 24.000 | 3.387 | 14 |
| T | 10 | M | 3.07 | 4% | 6.500 | 1.726 | 53.000 | 4.923 | 10 |
| T | 10 | L | 1.92 | 3% | 8.000 | 1.537 | 119.000 | 11.187 | 17 |
| T | 50 | S | 32.81 | 49% | 27.250 | 14.934 | 24.000 | 3.387 | 14 |
| T | 50 | M | 14.49 | 20% | 32.500 | 8.137 | 53.000 | 4.923 | 10 |
| T | 50 | L | 8.70 | 13% | 40.000 | 6.968 | 119.000 | 11.187 | 17 |
| T | 250 | S | 163.21 | 246% | 136.250 | 74.285 | 24.000 | 3.387 | 14 |
| T | 250 | M | 71.57 | 98% | 162.500 | 40.207 | 53.000 | 4.923 | 10 |
| T | 250 | L | 42.61 | 61% | 200.000 | 34.134 | 119.000 | 11.187 | 17 |
| I | 10 | S | 5.10 | 7% | 4.059 | 2.324 | 24.000 | 3.387 | 20 |
| I | 10 | M | 2.37 | 3% | 4.843 | 1.335 | 53.000 | 4.923 | 14 |
| I | 10 | L | 1.51 | 2% | 5.961 | 1.209 | 119.000 | 11.187 | 24 |
| I | 50 | S | 24.59 | 35% | 20.295 | 11.213 | 24.000 | 3.387 | 19 |
| I | 50 | M | 10.94 | 16% | 24.217 | 6.154 | 53.000 | 4.923 | 14 |
| I | 50 | L | 6.57 | 9% | 29.803 | 5.268 | 119.000 | 11.187 | 23 |
| I | 250 | S | 122.11 | 175% | 101.477 | 55.694 | 24.000 | 3.387 | 18 |
| I | 250 | M | 53.79 | 78% | 121.085 | 30.272 | 53.000 | 4.923 | 14 |
| I | 250 | L | 31.93 | 44% | 149.016 | 25.626 | 119.000 | 11.187 | 23 |
| S | 10 | S | 4.38 | 6% | 3.431 | 1.994 | 24.000 | 3.387 | 24 |
| S | 10 | M | 2.04 | 3% | 4.093 | 1.145 | 53.000 | 4.923 | 17 |
| S | 10 | L | 1.30 | 2% | 5.036 | 1.043 | 119.000 | 11.187 | 28 |
| S | 50 | S | 20.97 | 31% | 17.153 | 9.551 | 24.000 | 3.387 | 22 |
| S | 50 | M | 9.33 | 14% | 20.464 | 5.245 | 53.000 | 4.923 | 16 |
| S | 50 | L | 5.60 | 8% | 25.182 | 4.490 | 119.000 | 11.187 | 27 |
| S | 250 | S | 104.00 | 151% | 85.764 | 47.375 | 24.000 | 3.387 | 22 |
| S | 250 | M | 45.74 | 68% | 102.320 | 25.714 | 53.000 | 4.923 | 16 |
| S | 250 | L | 27.09 | 38% | 125.910 | 21.714 | 119.000 | 11.187 | 27 |

Raccolta meccanica CT (portate di riferimento v3.5.21 §5.2 = Balance): scuotitore 0,25 ha/h operativa = **8,69 ha per ora reale**, cioè circa 417 ha in una finestra olio di 48 h; scavallante 0,75 ha/h = **26,07 ha per ora reale**, circa 1.250 ha per finestra.

## Lettura
- **Mezzi propri vs CT:** il pareggio è tra 10 e 28 ha. Per lo starter da 10 ha la flotta media (M) pareggia appena: l'incentivo all'acquisto c'è dalla seconda proprietà in poi, non è eccessivo.
- **Colli di bottiglia dei trattamenti:** con una sola unità CT la finestra critica si satura solo oltre ~150–250 ha nella fascia economica (T 250 ha S: 246%, quindi infattibile). Fino a 50 ha nessuna fascia supera il 50%.
- **Raccolta:** una sola unità meccanica CT copre centinaia di ettari per finestra. Per gli starter la raccolta non è un collo di bottiglia; lo diventa solo con aziende molto grandi o con più giocatori sulla stessa unità, cosa che la regola provvisoria non prevede.
- **Limite della regola provvisoria:** la capacità è per azienda, quindi non c'è scarsità condivisa nel distretto. Con molti giocatori il CT resta illimitato in aggregato, contrario al Master («non dare mezzi NPC infiniti»).

## Proposta numerica da approvare
1. **Trattamenti e potatura:** pool di distretto di `ct_units_per_district[tipo][fascia]` unità condivise tra le aziende, in coda per prenotazione. Proposta iniziale: **2 unità per fascia e tipo**, cioè circa il doppio della capacità che serve a un'azienda da 250 ha nella fascia rapida (61% di finestra critica) per distretto.
2. **Raccolta meccanica:** **1 scuotitore e 1 scavallante CT per distretto** (417 e 1.250 ha per finestra), con attesa visibile.
3. **Squadre di raccolta manuali e con abbacchiatori:** nessun limite proposto, perché il Master le tratta come manodopera a giornata con congestione per ettaro, non come mezzi.
4. **Fino all'approvazione:** resta la regola provvisoria. I valori proposti non entrano nel Balance.
