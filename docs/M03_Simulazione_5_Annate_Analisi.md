# M03 — Lettura della simulazione di 5 annate (clima sintetico di test)

Dati in `docs/M03_Simulazione_5_Annate.md` e `.json`, rigenerabili con `tests/integration/m03-simulation-5-annate.test.ts`. Tutto dipende dal clima SINTETICO DI TEST e da un programma colturale fisso: sono **indicazioni di stabilità e di squilibrio, non calibrazioni**. Nessun ricavo è modellato (M04/M06/M09).

## Stabilità del motore
- **Esecuzione:** 5 annate × 4 aziende senza eventi in errore definitivo.
- **Contabilità e inventario:** ledger in quadratura e invarianti di inventario rispettate per ogni azienda.
- **Massa:** mensa + olio + scarto = raccolto, in ogni annata; raccolto + perso = produzione d'annata.
- **Variabili di stato:** salute tra la soglia e 1, fertilità in crescita moderata (0,84 → 0,91) con dose piena, riserve che oscillano intorno al centro (44–63, alternanza).
- **Correzione emersa dalla simulazione:** Arbequina S, annata 1, finiva con una produzione inferiore al già raccolto. Lo stress estivo maturato dopo la raccolta riduceva retroattivamente i frutti già prelevati. Ora la produzione d'annata non scende mai sotto la massa raccolta, e lo stress successivo colpisce solo i frutti rimasti.
- **Liquidità esaurita:** quando manca la liquidità, il motore rifiuta ordini e autorizzazioni con motivo e senza effetti. Nocellara T, annate 4–5: niente concimi né irrigazione, la copertura estiva scende a 0,10–0,14, la fertilità a 0,61 e il raccolto rimasto si perde. Il comportamento è coerente, nessun saldo negativo.

## Squilibri tra gli starter (da valutare sulla redditività quando esisteranno i ricavi)
| | Nocellara T | Coratina I | Arbequina S | Koroneiki S |
|---|---:|---:|---:|---:|
| Raccolto 5 annate (kg) | 173.103 | 323.139 | 478.150 | 553.614 |
| Costo agricolo €/kg raccolto | 1,29 | 0,53 | 0,40 | 0,33 |
| Liquidità finale (€) | 0 | 56.434 | 35.484 | 45.395 |

1. **Produttività S:** Koroneiki S e Arbequina S producono 1,5–3× Coratina I e Nocellara T. È coerente con l'analisi delle dotazioni (`docs/M03_Squilibri_Dotazioni.md`) e va giudicato insieme ai prezzi: Nocellara mensa vale 1,846 €/kg, olio S 0,58–0,61 €/kg.
2. **Raccolta manuale T:** 40 operai costano 36–43 k€ per annata su 10 ha (0,68 €/kg), contro 7,5–8,5 k€ per le raccolte meccaniche CT. Senza ricavi è la causa principale dell'esaurimento della cassa di Nocellara entro l'annata 3. Con abbacchiatori il costo sarebbe minore (non simulato).
3. **Acqua:** con la politica «quality» la spesa idrica è di 8–15 k€ per annata su 10 ha (circa 830–1.480 €/ha, 3.000–5.300 m³/ha). Il budget di riferimento del Master v3.5.21 §2.2 per l'irrigazione è 300–450 €/ha. È lo scostamento più netto e richiede una verifica su quota, politica o prezzo dell'acqua, possibile solo con clima reale (P0-01).
4. **Ammortamento dell'impianto irriguo:** 2.333 €/annata su 10 ha, lo stesso per tutti; la manutenzione è 350 €/annata.
5. **Patologie non attive:** il beneficio del trattamento FT01 è nullo. Il programma lo paga senza effetto, e la simulazione lo include solo per verificare i costi.
