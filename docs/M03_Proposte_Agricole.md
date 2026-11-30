# M03 — Proposte sulle discrepanze agricole (da approvare)

> **Aggiornamento 2026-11-30 (decisioni del proprietario):** DEC-012, MIG-DISC-07 e P0-02 sono approvate e recepite nel Balance/Master 3.5.22.1; le relative sezioni qui sotto sono storiche. Restano aperte DEC-011, P0-01, P0-26 e i null DEC-009. Dotazioni: `docs/M03_Squilibri_Dotazioni.md`.

Data 2026-11-30 · Nessuna proposta è definitiva; **nessuna modifica a Master o Balance**; il codice isola ogni interpretazione. Dati calcolati con `python3 scripts/m03/proposal-data.py` dal Balance v3.5.22 (`yield_T_kg_ha × yield_factor × interpolate(age_curve, età) × ha`).

## DEC-011 — Offset fenologici
- **Evidenza.** Il Balance dichiara `units`: «h real unless work_h»; `phenology_offsets` è una coppia per cultivar (es. Arbequina [-5,-8], Coratina [4,8], Nocellara [0,0]) e le finestre `phenology.*_h` sono ore reali dentro `season_real_h = 168`. Il Master §2 dice solo che le finestre «si correggono con gli offset». Fonti citate dal Balance (`meta.source`): Master v3.5.21, `OE_asciutta/motore.py`, `agri_jobs.py`, `OE_agronomia_v3522/catalogo_mezzi_tariffe.csv`: **nessuna è presente nel repository**; i documenti storici v3.5.2/3/5 e lo script `docs/simulations/v3.5.3-consolidato/olive_v353_cultivar.py` non contengono offset né calendari.
- **Proposta (invariata, solo da confermare).** Ore reali, coppia [Δinizio, Δfine] sommata a inizio e fine di ogni fase e finestra di raccolta; finestre fitosanitarie, lavorazioni e passaggi di concimazione non traslati. Alternativa possibile se i file originali dicessero altro: giorni biologici (1 h reale ≈ 2,17 giorni) o una sola traslazione. **Serve dal proprietario** il Master v3.5.21 o `motore.py`/`agri_jobs.py` per chiudere.
- **Effetto sul codice M03:** nessuno finché non si usano le finestre (M03-S03+); resta in `applyOffset`.

## DEC-012 — Età iniziale dei terreni starter
Master §3: «appezzamento gratuito dal registro», età non specificata; `land.starter_ha = 10`. SKU compatibili (10 ha) e potenziale:

| cultivar | sistema | SKU da 10 ha | età | prezzo base €/ha | potenziale kg/anno | % potenziale a maturità |
|---|---|---|---:|---:|---:|---:|
| Cerignola | T | CERIGNOLA-T-5-10 | 5 | 14500 | 15.000 | 25% |
| Cerignola | T | CERIGNOLA-T-15-10 | 15 | 29000 | 60.000 | 100% |
| Chalkidiki | T | CHALKIDIKI-T-5-10 | 5 | 14500 | 18.750 | 25% |
| Chalkidiki | T | CHALKIDIKI-T-15-10 | 15 | 28000 | 75.000 | 100% |
| Coratina | I | CORATINA-I-3-10 | 3 | 16500 | 23.563 | 25% |
| Coratina | I | CORATINA-I-5-10 | 5 | 21500 | 61.263 | 65% |
| Coratina | T | CORATINA-T-5-10 | 5 | 15500 | 16.250 | 25% |
| Coratina | T | CORATINA-T-15-10 | 15 | 26500 | 65.000 | 100% |
| Hojiblanca | I | HOJIBLANCA-I-3-10 | 3 | 16500 | 27.188 | 25% |
| Hojiblanca | I | HOJIBLANCA-I-5-10 | 5 | 21000 | 70.688 | 65% |
| Hojiblanca | T | HOJIBLANCA-T-5-10 | 5 | 15000 | 18.750 | 25% |
| Hojiblanca | T | HOJIBLANCA-T-15-10 | 15 | 27000 | 75.000 | 100% |
| Kalamon | T | KALAMON-T-5-10 | 5 | 14500 | 16.250 | 25% |
| Kalamon | T | KALAMON-T-15-10 | 15 | 28500 | 65.000 | 100% |
| Koroneiki | I | KORONEIKI-I-3-10 | 3 | 17000 | 23.563 | 25% |
| Koroneiki | I | KORONEIKI-I-5-10 | 5 | 21000 | 61.263 | 65% |
| Leccino | I | LECCINO-I-3-10 | 3 | 16500 | 25.375 | 25% |
| Leccino | I | LECCINO-I-5-10 | 5 | 21500 | 65.975 | 65% |
| Leccino | T | LECCINO-T-5-10 | 5 | 15500 | 17.500 | 25% |
| Leccino | T | LECCINO-T-15-10 | 15 | 26500 | 70.000 | 100% |
| Manzanilla | T | MANZANILLA-T-5-10 | 5 | 14500 | 20.000 | 25% |
| Manzanilla | T | MANZANILLA-T-15-10 | 15 | 27000 | 80.000 | 100% |
| Nocellara | T | NOCELLARA-T-5-10 | 5 | 14500 | 17.500 | 25% |
| Nocellara | T | NOCELLARA-T-15-10 | 15 | 29000 | 70.000 | 100% |
| Picual | I | PICUAL-I-3-10 | 3 | 16500 | 27.188 | 25% |
| Picual | I | PICUAL-I-5-10 | 5 | 21000 | 70.688 | 65% |
| Tsounati | T | TSOUNATI-T-5-10 | 5 | 14500 | 20.000 | 25% |
| Tsounati | T | TSOUNATI-T-15-10 | 15 | 26500 | 80.000 | 100% |

- **Proposta A (consigliata):** età minima del catalogo per cultivar/sistema (T = 5, I = 3), cioè lo SKU da 10 ha più giovane. Pro: nessuna scorciatoia produttiva, coerente con «non rigenerare valore»; Contro: T parte al 25 % del potenziale.
- **B:** età di maturità (T = 15, I = 5): starter molto più ricco (fino a 4× in T), alza il valore del patrimonio iniziale.
- **C:** SKU più economico del catalogo (coincide con A).
- Per Nocellara T esistono due SKU da 10 ha (5 e 15 anni): A sceglie 5. **Fino ad approvazione l'assegnazione resta bloccata** (`choice_recorded_land_blocked`).

## MIG-DISC-07 — Starter da 10 ha per tutte le cultivar
- Il catalogo ha 100 SKU e 16 combinazioni cultivar/sistema; **mancano SKU da 10 ha solo per Arbequina S e Koroneiki S** (solo 25 e 50 ha, età 3 e 5). Arbequina I e Koroneiki T sono legacy (nessun SKU, nessun nuovo acquisto NPC).
- **Proposta:** concedere lo starter come **concessione dal registro non commerciale** (non crea SKU nel catalogo, non entra nel prezzo/`count` NPC, non conta come acquisto NPC) con superficie `starter_ha`, età definita da DEC-012 e sistema S per quelle due cultivar. In alternativa: escludere Arbequina e Koroneiki dalla scelta starter (già oggi OE-041 le mostra non selezionabili per Arbequina). Serve l'approvazione del proprietario perché il Master non ne parla.

## P0-01 — Serie climatiche storiche
`agriculture.climate.historical_daily_data` è null/pending: nessun dato osservato/rianalisi; esiste solo `climate_seed` sintetico «utilizzabile solo nei test». **Proposta:** M03-S01/S02 non usano il clima; clima reale e bilancio idrico (OE-048, M03-S04) restano **bloccati** con guardia esplicita; il generatore sintetico solo in test e con etichetta. Per sbloccare: fornire il dataset (fonte, stazioni, periodo, licenza) o approvare un generatore dichiarato provvisorio.

## P0-26 — Scheduler dei trattamenti cumulativi
Nota Balance: «Prototype scheduler must be updated for multi-product sequential passes; master is authoritative». Il Master §5 (passaggi distinti, lock, sequenziali) è l'autorità, ma l'algoritmo cumulativo non è parametrizzato. **Proposta:** in M03-S02 implementare la **base** (modello dei passaggi `fertilizer_passes` e fitosanitari come job separati con lock sul lotto, stato per passaggio, storico) e mantenere **bloccata la programmazione cumulativa multi-prodotto** (OE-013 mostra il blocco con motivo). Da approvare: regole di concatenamento (ordine, tempi intermedi, fallimento di un passo).

## DEC-009 — Valori null pertinenti all'agricoltura
Dal Balance: null non pending in `agriculture/land/cultivars` (conteggi): `machines[].tank` 15 e `refill_hours` 15 (mezzi senza serbatoio), `machines[].capacity_per_work_h` 4, `machines[].unit` 3, `machines[].hourly_eur` 1, `speed_factor.mechanical_pruning[]` 1, `disease_events[].loss_range` 1, `cultivars.<C>.fresh_table_eur_kg` e `q_table` per le 6 cultivar solo olio (Coratina, Leccino, Picual, Arbequina, Koroneiki, Tsounati). **Proposta:** «non applicabile» per `capacity_per_work_h`/`unit` dei 3 trattori (trazione, nessuna capacità propria), per `tank`/`refill_hours` dei mezzi non irroratori e per i prezzi/qualità mensa delle cultivar solo olio (coerente con Master §3). **Bloccanti** (da chiarire): `AG-ABBACCHIATORE-STD` con `capacity_per_work_h` e `hourly_eur` null (raccolta, M03-S03), `speed_factor.mechanical_pruning` (potatura, M03-S05) e `disease_events.loss_range` (fitosanitario, M03-S05): la funzione dipendente è bloccata, nessun valore di ripiego. In M03-S02 il parco macchine mostra i mezzi con i campi null come «Non disponibile».
