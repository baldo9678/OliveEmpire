# Balance v3.5.22 — report di validazione (M00)

Generato da `pnpm m00:validate` (scripts/m00/validate-balance.ts). Non modificare a mano: rigenerare.

| Campo | Valore |
|---|---|
| File | `docs/Olive_Empire_Balance_v3.5.22.json` |
| meta.version / schema_version | 3.5.22 / 1 |
| Hash canonico (sha256, chiavi ordinate) | `ce3c0c1cf5a42e75927e32019c4fcebc326f5e7beb3fc672c4f45a7ddf53d8db` |
| sha256 del file | `6f145661763528aa23f4727c8ac67fdf69ba15f8154db3c293943c7e8ab9ed73` |
| Esito validazione schema + semantica | **valido** |
| Parametri pending (bloccanti) | 26 (23 presenti come null, 3 assenti) |
| Percorsi null non pending (non applicabili) | 90 |
| Avvertenze non bloccanti | 2 |

## Parametri pending — bloccano solo le azioni che ne dipendono

| # | Percorso | Nel JSON | Nota |
|---:|---|---|---|
| 1 | `agriculture.climate.historical_daily_data` | null | Observed/reanalysis climate not fetched; synthetic seed usable in tests only. |
| 2 | `agriculture.irrigation.installation_h` | null | Installation time not agreed. |
| 3 | `industry.pack_process_time_share` | null | Split fixed mass vs time-linked costs pending. |
| 4 | `industry.transfer_process_eur` | null | Direct bulk transfer cost pending; no CF/IM used. |
| 5 | `industry.silo.underground_preparation_eur_m2` | null | Predisposition separate cost not set. |
| 6 | `industry.wear.upgrade_wear_recovery` | null | Partial structural recovery approved; fraction not agreed. |
| 7 | `industry.wear.revision_cost` | null | Revision recovery and cost not agreed; cannot use unlimited revision. |
| 8 | `industry.wear.replacement_install_h` | null | Replacement delay unresolved; use explicit validated value before enabling. |
| 9 | `logistics.distance_matrix_km` | null | 48x48 fixed validated distance matrix absent; no invented route costs. |
| 10 | `research.center_area_m2` | null | Research center space unresolved. |
| 11 | `research.retrofit_prices` | null | Physical activation costs other than IN incremental percentages missing. |
| 12 | `market.npc_offer_seed_required` | null | Finite supply and aggregate market D0/O calibration pending. |
| 13 | `market.supplier_credit_cap` | null | Supplier ceiling formula to validate. |
| 14 | `market.supplier_minimum_by_sku` | null | Minima not yet defined. |
| 15 | `commercial.customer_size_distribution` | null | Distribution of small/medium/large demand and segment calibration pending. |
| 16 | `commercial.b2b_aggregation_min_window_h` | null | Window for aggregating sub-pallet demand pending. |
| 17 | `commercial.retail.rental_site_permission` | null | Optional retail building on rental complex not decided. |
| 18 | `packaging.tare_kg_by_format` | null | Gross load and weight validation pending. |
| 19 | `packaging.container_cleaning_eur` | null | Cleaning/return price not decided. |
| 20 | `clock.empty_return_utc_hour` | null | Thursday evening exact hour pending. |
| 21 | `finance.rating_function_normalization` | null | Exact normalized sub-score functions not approved; keep rating static in prototype until calibrated. |
| 22 | `market.contract_quote_expiry_h` | null | Quote TTL not set; backend validates current state at commit regardless. |
| 23 | `industry.wear.revision_life_recovery` | null | Recovery fraction not approved; disable structural revision until validated. |
| 24 | `consortium.contract_deadline_rules` | assente | Deadline by product/season and exceptional board succession need explicit validated rules. |
| 25 | `progression.p2p_anti_wash` | assente | Benchmark and abuse threshold need calibration. |
| 26 | `agriculture.cumulative_scheduler` | assente | Prototype scheduler must be updated for multi-product sequential passes; master is authoritative. |

`param()` e `optional()` sollevano `PendingParameterError` su questi percorsi e su ogni sezione che li contiene; nessun fallback numerico.

## Null non pending per sezione

Trattati come «non applicabile alla variante» (Master §1). `param()` li rifiuta, `optional()` restituisce null. Da confermare in ciascuna slice: un null che risultasse invece un dato mancante va aggiunto a `meta.pending_notes` con una nuova versione del Balance (decisione del proprietario).

| Sezione | Percorsi |
|---|---:|
| agriculture | 40 |
| commercial | 4 |
| cultivars | 12 |
| finance | 4 |
| industry | 22 |
| logistics | 1 |
| market | 6 |
| research | 1 |

Elenco completo:

`cultivars.Coratina.fresh_table_eur_kg`, `cultivars.Coratina.q_table`, `cultivars.Leccino.fresh_table_eur_kg`, `cultivars.Leccino.q_table`, `cultivars.Picual.fresh_table_eur_kg`, `cultivars.Picual.q_table`, `cultivars.Arbequina.fresh_table_eur_kg`, `cultivars.Arbequina.q_table`, `cultivars.Koroneiki.fresh_table_eur_kg`, `cultivars.Koroneiki.q_table`, `cultivars.Tsounati.fresh_table_eur_kg`, `cultivars.Tsounati.q_table`, `agriculture.machines[0].capacity_per_work_h`, `agriculture.machines[0].unit`, `agriculture.machines[0].tank`, `agriculture.machines[0].refill_hours`, `agriculture.machines[1].capacity_per_work_h`, `agriculture.machines[1].unit`, `agriculture.machines[1].tank`, `agriculture.machines[1].refill_hours`, `agriculture.machines[2].capacity_per_work_h`, `agriculture.machines[2].unit`, `agriculture.machines[2].tank`, `agriculture.machines[2].refill_hours`, `agriculture.machines[9].tank`, `agriculture.machines[9].refill_hours`, `agriculture.machines[10].tank`, `agriculture.machines[10].refill_hours`, `agriculture.machines[11].tank`, `agriculture.machines[11].refill_hours`, `agriculture.machines[12].tank`, `agriculture.machines[12].refill_hours`, `agriculture.machines[13].tank`, `agriculture.machines[13].refill_hours`, `agriculture.machines[14].tank`, `agriculture.machines[14].refill_hours`, `agriculture.machines[15].tank`, `agriculture.machines[15].refill_hours`, `agriculture.machines[16].tank`, `agriculture.machines[16].refill_hours`, `agriculture.machines[17].tank`, `agriculture.machines[17].refill_hours`, `agriculture.machines[18].tank`, `agriculture.machines[18].refill_hours`, `agriculture.machines[19].tank`, `agriculture.machines[19].refill_hours`, `agriculture.machines[20].capacity_per_work_h`, `agriculture.machines[20].hourly_eur`, `agriculture.machines[20].tank`, `agriculture.machines[20].refill_hours`, `agriculture.speed_factor.mechanical_pruning[0]`, `agriculture.disease_events[6].loss_range`, `industry.machines.FR.area_anchors`, `industry.machines.FR.reference_process_eur`, `industry.machines.CR.area_anchors`, `industry.machines.CR.reference_process_eur`, `industry.machines.SC.area_m2`, `industry.machines.SC.process_eur_per_input`, `industry.machines.DN.area_m2`, `industry.machines.DN.process_eur_per_input`, `industry.machines.AF.area_m2`, `industry.machines.AF.process_eur_per_input`, `industry.machines.RI.area_m2`, `industry.machines.RI.process_eur_per_input`, `industry.machines.CO.area_m2`, `industry.machines.CO.process_eur_per_input`, `industry.machines.PT.area_m2`, `industry.machines.PT.process_eur_per_input`, `industry.machines.IM.area_m2`, `industry.machines.IM.process_eur_per_input`, `industry.machines.CF.area_m2`, `industry.machines.CF.process_eur_per_input`, `industry.machines.ST.area_m2`, `industry.machines.ST.process_eur_per_input`, `market.reference_pass_through.baseline_cultivar.Coratina.fresh_table_eur_kg`, `market.reference_pass_through.baseline_cultivar.Leccino.fresh_table_eur_kg`, `market.reference_pass_through.baseline_cultivar.Picual.fresh_table_eur_kg`, `market.reference_pass_through.baseline_cultivar.Arbequina.fresh_table_eur_kg`, `market.reference_pass_through.baseline_cultivar.Koroneiki.fresh_table_eur_kg`, `market.reference_pass_through.baseline_cultivar.Tsounati.fresh_table_eur_kg`, `commercial.client_needs[3].oil_L`, `commercial.campaign_types.influencer.cost_per_contact`, `commercial.campaign_types.influencer.conversion`, `commercial.fairs[6].prospect_range`, `logistics.distance_bands_km[7]`, `research.benefits.PR[0].Sblocco`, `finance.dscr.CCC`, `finance.rates.realestate.CCC`, `finance.rates.equipment.CCC`, `finance.rates.revolving.CCC`

## Avvertenze

- provisional_values "progression.phase_VA_allocation" descrive una regola provvisoria senza percorso numerico nel registro
- provisional_values "account.counterparty_guard" descrive una regola provvisoria senza percorso numerico nel registro

## Mapping legacy → v3.5.22 (solo identificativi; strategia dati A: nessuna conversione dei salvataggi)

### Cultivar

| Legacy | v3.5.22 |
|---|---|
| nocellara | Nocellara |
| bella_cerignola | Cerignola |
| coratina | Coratina |
| leccino | Leccino |
| picual | Picual |
| arbequina | Arbequina |
| hojiblanca | Hojiblanca |
| manzanilla | Manzanilla |
| koroneiki | Koroneiki |
| tsounati | Tsounati |
| kalamon | Kalamon |
| chalkidiki | Chalkidiki |
| biancolilla | — (solo legacy) |
| lecciana | — (solo legacy) |
| chemlali | — (solo legacy) |

### Famiglie di macchine

| Legacy | v3.5.22 | Livello | Nota |
|---|---|---|---|
| FR | FR | richiede_mapping_approvato | Frantoio |
| DO | — | richiede_mapping_approvato | Metodo mensa: in v3.5.22 è un metodo dei silos di maturazione (Master §6–7), non una famiglia di macchine |
| SV | — | richiede_mapping_approvato | Metodo mensa: in v3.5.22 è un metodo dei silos di maturazione (Master §6–7), non una famiglia di macchine |
| GR | — | richiede_mapping_approvato | Metodo mensa: in v3.5.22 è un metodo dei silos di maturazione (Master §6–7), non una famiglia di macchine |
| CA | — | richiede_mapping_approvato | Metodo mensa: in v3.5.22 è un metodo dei silos di maturazione (Master §6–7), non una famiglia di macchine |
| SS | — | richiede_mapping_approvato | Metodo mensa: in v3.5.22 è un metodo dei silos di maturazione (Master §6–7), non una famiglia di macchine |
| SC | SC | richiede_mapping_approvato | Schiacciatura |
| DN | DN | richiede_mapping_approvato | Denocciolatura |
| AF | AF | richiede_mapping_approvato | Affettatura |
| RI | RI | richiede_mapping_approvato | Riempimento |
| CO | CO | richiede_mapping_approvato | Condimento |
| PT | PT | richiede_mapping_approvato | Paté |
| IM | IM | richiede_mapping_approvato | Imbottigliamento olio |
| CF | CF | richiede_mapping_approvato | Confezionamento mensa |
| ST | ST | richiede_mapping_approvato | Sterilizzazione |
| — | CR | — | Nuova famiglia v3.5.22 senza origine legacy |

### Categorie fondiarie (420 legacy → 100 SKU v3.5.22)

Taglie legacy (ha): XS=10, S=15, M=25, L=35, XL=50. Regola §3: categoria conservata più vicina per età, poi superficie; parità verso il valore inferiore (ordine età→superficie da confermare, DEC-008).

| Esito | Categorie |
|---|---:|
| mapped | 375 |
| tecnologia_ritirata | 45 |
| SKU v3.5.22 raggiunti | 82 |

Categorie non convertibili: `LAND:arbequina:I:1:XS` → tecnologia_ritirata; `LAND:arbequina:I:1:S` → tecnologia_ritirata; `LAND:arbequina:I:1:M` → tecnologia_ritirata; `LAND:arbequina:I:1:L` → tecnologia_ritirata; `LAND:arbequina:I:1:XL` → tecnologia_ritirata; `LAND:arbequina:I:3:XS` → tecnologia_ritirata; `LAND:arbequina:I:3:S` → tecnologia_ritirata; `LAND:arbequina:I:3:M` → tecnologia_ritirata; `LAND:arbequina:I:3:L` → tecnologia_ritirata; `LAND:arbequina:I:3:XL` → tecnologia_ritirata; `LAND:arbequina:I:5:XS` → tecnologia_ritirata; `LAND:arbequina:I:5:S` → tecnologia_ritirata; `LAND:arbequina:I:5:M` → tecnologia_ritirata; `LAND:arbequina:I:5:L` → tecnologia_ritirata; `LAND:arbequina:I:5:XL` → tecnologia_ritirata; `LAND:koroneiki:T:5:XS` → tecnologia_ritirata; `LAND:koroneiki:T:5:S` → tecnologia_ritirata; `LAND:koroneiki:T:5:M` → tecnologia_ritirata; `LAND:koroneiki:T:5:L` → tecnologia_ritirata; `LAND:koroneiki:T:5:XL` → tecnologia_ritirata; `LAND:koroneiki:T:10:XS` → tecnologia_ritirata; `LAND:koroneiki:T:10:S` → tecnologia_ritirata; `LAND:koroneiki:T:10:M` → tecnologia_ritirata; `LAND:koroneiki:T:10:L` → tecnologia_ritirata; `LAND:koroneiki:T:10:XL` → tecnologia_ritirata; `LAND:koroneiki:T:15:XS` → tecnologia_ritirata; `LAND:koroneiki:T:15:S` → tecnologia_ritirata; `LAND:koroneiki:T:15:M` → tecnologia_ritirata; `LAND:koroneiki:T:15:L` → tecnologia_ritirata; `LAND:koroneiki:T:15:XL` → tecnologia_ritirata; `LAND:koroneiki:T:20:XS` → tecnologia_ritirata; `LAND:koroneiki:T:20:S` → tecnologia_ritirata; `LAND:koroneiki:T:20:M` → tecnologia_ritirata; `LAND:koroneiki:T:20:L` → tecnologia_ritirata; `LAND:koroneiki:T:20:XL` → tecnologia_ritirata; `LAND:koroneiki:T:25:XS` → tecnologia_ritirata; `LAND:koroneiki:T:25:S` → tecnologia_ritirata; `LAND:koroneiki:T:25:M` → tecnologia_ritirata; `LAND:koroneiki:T:25:L` → tecnologia_ritirata; `LAND:koroneiki:T:25:XL` → tecnologia_ritirata; `LAND:koroneiki:T:30:XS` → tecnologia_ritirata; `LAND:koroneiki:T:30:S` → tecnologia_ritirata; `LAND:koroneiki:T:30:M` → tecnologia_ritirata; `LAND:koroneiki:T:30:L` → tecnologia_ritirata; `LAND:koroneiki:T:30:XL` → tecnologia_ritirata.

