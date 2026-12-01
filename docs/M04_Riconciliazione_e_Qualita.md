# M04 — Riconciliazione economica e qualità delle olive (simulazioni integrate)

Data 2026-12-01 · Balance 3.5.22.3 · clima **sintetico di test** (seed `filiera`), 250.000 € iniziali, sedi in affitto L1, nessun ricavo e nessun finanziamento. Fonte: `tests/integration/m04-simulation-filiera.test.ts` → `docs/M04_Simulazione_Filiera.json` (campi `riconciliazione`, `qualityStages`, `ledgerGroups`). Nessun prezzo o coefficiente modificato.

## 1. Costi per natura (annata 1)
| Voce | Nocellara T | Coratina I | Trattamento contabile |
|---|---:|---:|---|
| Lavorazioni agricole | 11.800,00 | 7.325,89 | costo diretto 5100 (DEC-034) |
| Materiali agricoli consumati | 10.360,79 | 7.943,86 | 1200 → 5100 al consumo |
| Acqua d'irrigazione | 19.698,85 | 20.981,12 | 5100 (politica «qualità», tetto 60.000 €; MIG-DISC-17 aperta) |
| Manutenzione mezzi agricoli | 350,00 | 350,00 | 5100 |
| **Totale agricolo a costo** | **42.209,64** | **36.600,87** | |
| Raccolta | 36.000,00 | 7.209,85 | capitalizzata nei lotti freschi (1200) |
| Crivellatura / molitura | 4.191,79 | 6.077,84 | capitalizzata (1200) |
| Campagne di maturazione | 11.302,30 | — | capitalizzata (1200) |
| Servizio blend | — | 200,00 | capitalizzato |
| Materiali di packaging | 0 | 0 | acquisto con M05 |
| Conservazione | 0 | 0 | nessun costo definito per inox ordinario e vasche |
| Ammortamenti agricoli | 2.333,33 | 2.333,33 | 5600 |
| Ammortamenti industriali | 1.386,86 | 683,75 | 5600 (macchine per ore effettive, serbatoi in annate) |
| Manutenzione industriale | 838,35 | 306,88 | 5100 a chiusura d'annata |
| Canone immobiliare (1 annata) | 10.350,75 | 10.350,75 | 5200 |

## 2. Costo storico e costo pieno
| | Nocellara T (olive trattate GR) | Coratina I (olio) |
|---|---:|---:|
| Quantità prodotta | 44.226 kg | 10.426,7 L |
| Costo storico alla produzione | 49.490,55 € → **1,119 €/kg** | 13.287,69 € → **1,274 €/L** |
| Costo economico pieno annata 1 | 108.613,02 € → **2,456 €/kg** | 63.563,27 € → **6,096 €/L** |

**Riconciliazione di 1,274 €/L (Coratina).** Il lotto d'olio capitalizza solo i costi che il Master assegna alla merce: olive consumate al costo storico 7.209,85 € (= l'intera raccolta CT, tutta conferita) + molitura FR1 6.077,84 € = 13.287,69 € su 10.426,7 L, cioè 0,691 €/L di raccolta e 0,583 €/L di molitura. Il test verifica che valore prodotto = olive consumate + molitura al centesimo. Restano fuori dal costo del lotto, e spiegano la distanza da 6,096 €/L: costi agricoli a costo diretto (36.600,87 €, di cui acqua 20.981,12 €), canone 10.350,75 €, ammortamenti 3.017,08 € e manutenzioni 656,88 €. L'olio fixture Leccino (9.000 €) del blend è escluso.

## 3. Sostenibilità della dotazione di 250.000 €
| | Nocellara T | Coratina I |
|---|---:|---:|
| Cassa minima osservata | 7.008,50 | 3.825,37 |
| Cassa a fine simulazione (annata 3 aperta) | 7.008,50 | 3.825,37 |
| Debito verso fornitori (canone annata 3 non pagato) | 10.350,75 | 10.350,75 |
| Deposito cauzionale recuperabile | 2.587,69 | 2.587,69 |
| CAPEX immobilizzato (industria + irrigazione) | 124.000 | 163.000 |
| Costi fissi di cassa per annata senza produzione | 11.539,10 | 11.007,63 |
| Annate coperte dalla cassa finale | 0,61 | 0,35 |

La dotazione basta a impiantare una filiera minima e a lavorare la prima annata, ma senza ricavi (M06/M07) la terza annata parte con un canone già a debito. Non è una dotazione sostenibile senza vendite entro la seconda annata. Nessun ricavo o finanziamento è stato simulato.

## 3-bis. Scomposizione per natura e separazione CAPEX / OPEX / scorte / cassa (intero orizzonte simulato, tre annate aperte)
Aggiornamento del 2026-12-01 con Balance 3.5.22.4. Nessun parametro, prezzo o dotazione modificati. Il confronto definitivo della sostenibilità si farà dopo l'implementazione delle vendite.

| Natura (€) | Nocellara T | Coratina I |
|---|---:|---:|
| Costi agricoli (lavorazioni e materiali consumati) | 22.160,79 | 15.269,75 |
| Irrigazione (acqua) | 19.698,85 | 20.981,12 |
| Raccolta (capitalizzata nelle scorte) | 36.000,00 | 7.209,85 |
| Lavorazione industriale (capitalizzata: CR/FR, campagne, blend) | 15.494,09 | 6.277,84 |
| Canoni (3 annate) | 31.052,25 | 31.052,25 |
| Manutenzione (agricola e industriale) | 2.348,58 | 1.146,88 |
| Ammortamenti | 7.403,85 | 5.817,09 |
| Altri costi | 0,00 | 0,00 |

| Aggregato (€) | Nocellara T | Coratina I |
|---|---:|---:|
| CAPEX lordo immobilizzato (irrigazione e industria) | 124.000,00 | 163.000,00 |
| Fondo ammortamento | 7.403,85 | 5.817,09 |
| OPEX di periodo (conti 5xxx) | 82.664,32 | 74.267,09 |
| di cui ammortamenti non monetari | 7.403,85 | 5.817,09 |
| Costo storico delle scorte a fine orizzonte | 51.494,09 | 22.487,69 (incluso olio Leccino fixture 9.000) |

| Flussi di cassa per controparte (uscite +, entrate −) | Nocellara T | Coratina I |
|---|---:|---:|
| Capitale iniziale | −250.000,00 | −250.000,00 |
| CAPEX | 124.000,00 | 163.000,00 |
| Acquisti e costi capitalizzati nelle scorte | 61.854,88 | 30.431,55 |
| OPEX pagati | 33.847,43 | 29.453,89 |
| Canoni pagati (il terzo è a debito) | 20.701,50 | 20.701,50 |
| Deposito cauzionale (recuperabile) | 2.587,69 | 2.587,69 |
| **Cassa finale** | **7.008,50** | **3.825,37** |

**Eliminazione del SAL e costo delle costruzioni.** Le simulazioni usano sedi in affitto, quindi la decisione non le modifica. Il test d'integrazione di OE-060 (3.5.22.4) verifica che una costruzione L5/L5/L5 iscriva a terreno ed edifici esattamente il totale del preventivo, con un'unica scrittura al completamento e la stessa uscita di cassa complessiva del vecchio SAL. Cambia solo il momento: 100% prenotato all'avvio, nessuna uscita intermedia, pagamento alla fine.

## 4. Qualità delle olive Nocellara (Q media 42,96)
| Fase | Q media pesata | Ora media (h dall'epoca) |
|---|---:|---:|
| Raccolta | 96,25 | 111,3 |
| Consegna allo stabilimento | 88,25 | 120,0 |
| Dopo la crivellatura (in vasca) | 86,88 | 121,6 |
| Attesa in vasca prima della campagna | — | 70,4 h medie |
| Avvio della maturazione | **42,95** | 192,0 |

- Decadimento applicato: `Q·exp(−k·h)` con k = `fresh_decay_real_h` 0,01 × moltiplicatore del metodo manuale 1 = 0,01/h, dal timestamp dell'ultima istantanea; ogni passaggio (consegna, crivellatura, campagna) salva Q e il nuovo timestamp.
- **Nessuna doppia penalizzazione.** Su 36 lotti trattati la Q all'avvio della campagna coincide con `Q_raccolta·exp(−k·(avvio − raccolta))` con errore relativo massimo 1,0·10⁻⁶ (arrotondamento a 4 decimali a ogni passaggio). La maturazione GR non applica decadimento fresco; dopo il trattamento vale solo la `retention` del metodo.
- **Causa del 42,96:** 70 h medie di attesa in vasca. Le olive raccolte presto aspettano che la coda CR si esaurisca e che l'ultima raccolta arrivi (la simulazione ha avviato le campagne a 192 h). Con avvio subito dopo la crivellatura la Q sarebbe ≈ 86,9; con avvio appena esaurita la coda (~170 h) ≈ 53.
- **DEC-060 (2026-12-01):** il proprietario ha stabilito che il fresco decade finché il prodotto non è stabilizzato. L'implementazione è conforme: il decadimento si ferma all'immersione all'avvio del trattamento. Analisi e proposta di testo per il Master in `docs/M04_DEC060_MIGDISC22.md`.
