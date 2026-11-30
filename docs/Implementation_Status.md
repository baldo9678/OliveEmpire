# Olive Empire — Implementation Status

Baseline documentale v1.0 · motore v3.5.22. Questo registro non attesta codice già implementato o test superati. Aggiornare a ogni slice.

## Handoff (aggiornare a fine sessione)

- Modulo prossimo: in attesa di approvazione. Proposta: M01-b/M01-c (tempo e scheduler §2 sul motore 3.5.22, bootstrap di un mondo v3.5.22 su DB isolato con snapshot `balance_versions`), poi M01-d.
- Ultime slice completate: M01-a (salvaguardie ambienti, engine_version) e M00 (registro Balance v3.5.22, validatore, mapping, censimento). Nessuna regola di gioco v3.5.22 è attiva: nessun mondo `3.5.22` esiste e nessun servizio legacy legge il nuovo registro.
- Repository/branch/commit: `baldo9678/OliveEmpire`, branch `migration-v3.5.22`; codice legacy di partenza `a479169`; commit di questa sessione nel Registro sessioni.
- Comando test e risultato: `TEST_DATABASE_URL=postgres://postgres@localhost:55432/olive_test npx vitest run` → 421/422 al primo giro (unico fallito: timeout a 30 s di `demo-advance.test.ts`, ambientale, invariato dal baseline), 3/3 in ripetizione con `--testTimeout=180000` → 422/422. Dettaglio: `docs/test-evidence/2026-11-30_M01a_M00.md`.
- Mockup: non consultati (fase non UI).
- Blocchi: backup Neon e verifica del branch di deploy Render non ancora confermati dal proprietario (non considerarli eseguiti); tag `legacy-baseline-v3.5.5-D2` a cura del proprietario; 26 `meta.pending_notes` aperti; DEC-008 e DEC-009 da confermare.
- Avvertenza operativa: dopo un futuro merge su `main`, la demo Render troverà la migrazione 0029 in sospeso e si fermerà senza toccare Neon finché non si imposta `OLIVE_DB_AUTHORIZED=<nome database Neon>` (dopo il backup). Comportamento voluto (HOSTING.md).
- Report: `docs/Legacy_Code_Audit.md`, `docs/Migration_Matrix.csv`, `docs/Migration_Roadmap.md`, `docs/Database_Migration_Plan.md`, `docs/Balance_Validation_Report.md`, `docs/Balance_Legacy_Consumers.csv`.

## Stato dei moduli

| Modulo | Perimetro | OE-ID primari | Stato | Evidenze |
|---|---|---:|---|---|
| M00 | Ricognizione repository e contratto | 0 | in_corso | Slice contratto Balance completata e testata (`packages/balance/src/v3522/`, `pnpm m00:validate`, 24 test); aperti DEC-008, DEC-009 |
| M01 | Fondazioni server, tempo, ledger, inventario e account minimo | 0 | in_corso | M01-a salvaguardie completata e testata (migrazione 0029, `guards.ts`, 20 test); M01-b…d da fare |
| M02 | Design System, shell e onboarding | 7 | da_verificare | — |
| M03 | Agricoltura | 22 | da_verificare | — |
| M04 | Immobili, industria, olio e ricette | 23 | da_verificare | — |
| M05 | Magazzino, contenitori e logistica | 5 | da_verificare | — |
| M06 | Mercato NPC, P2P e aste | 9 | da_verificare | — |
| M07 | Commerciale, CRM, B2B e retail | 12 | da_verificare | — |
| M08 | Finanza, credito, fiscalità e default | 7 | da_verificare | — |
| M09 | Ricerca, management e progressione | 6 | da_verificare | — |
| M10 | Consorzi | 7 | da_verificare | — |
| M11 | Account, Premium, vacanza e inattività | 2 | da_verificare | — |
| M12 | Integrazione, responsive, audit e playtesting | 0 | da_verificare | — |

## Baseline della matrice funzionale

| Stato documentale | Voci |
|---|---:|
| backend_da_testare | 56 |
| associata_da_testare | 297 |
| da_validare | 34 |
| bloccante_da_calibrare | 26 |
| da_verificare | 5 |

Totale 418 voci; nessuna prova di implementazione ricavata da questa matrice. Usare FC-ID per aggiornare i test e criteri. Gli stati `associata_da_testare` e `backend_da_testare` indicano copertura documentale, non esecuzione.

## Registro sintetico dei 100 mockup

Il dettaglio resta in UX_Registry.json. Aggiornare insieme al registro solo i campi di stato. Le varianti mobile e i dialoghi non sono pagine autonome.

| ID | Schermata | Modulo | Immagine | Audit | Implementazione | Test |
|---|---|---|---|---|---|---|
| OE-001 | Dashboard | M02 | da_verificare | non_auditata | non_attestata | non_eseguito |
| OE-002 | Uliveti | M03 | da_verificare | non_auditata | non_attestata | non_eseguito |
| OE-003 | Stabilimenti | M04 | da_verificare | non_auditata | non_attestata | non_eseguito |
| OE-004 | Magazzino | M05 | da_verificare | non_auditata | non_attestata | non_eseguito |
| OE-005 | Mercato | M06 | da_verificare | non_auditata | non_attestata | non_eseguito |
| OE-006 | Commerciale | M07 | da_verificare | non_auditata | non_attestata | non_eseguito |
| OE-007 | Finanza | M08 | da_verificare | non_auditata | non_attestata | non_eseguito |
| OE-008 | Ricerca & Sviluppo | M09 | da_verificare | non_auditata | non_attestata | non_eseguito |
| OE-009 | Consorzio | M10 | da_verificare | non_auditata | non_attestata | non_eseguito |
| OE-010 | Mappa dei distretti | M03 | da_verificare | non_auditata | non_attestata | non_eseguito |
| OE-011 | Acquisto terreni | M03 | da_verificare | non_auditata | non_attestata | non_eseguito |
| OE-012 | Cartella agronomica | M03 | da_verificare | non_auditata | non_attestata | non_eseguito |
| OE-013 | Trattamenti cumulativi | M03 | da_verificare | non_auditata | non_attestata | non_eseguito |
| OE-014 | Parco macchine agricolo | M03 | da_verificare | non_auditata | non_attestata | non_eseguito |
| OE-015 | Raccolta | M03 | da_verificare | non_auditata | non_attestata | non_eseguito |
| OE-016 | Acquisto e ampliamento stabilimenti | M04 | da_verificare | non_auditata | non_attestata | non_eseguito |
| OE-017 | Layout interno stabilimento | M04 | da_verificare | non_auditata | non_attestata | non_eseguito |
| OE-018 | Acquisto e upgrade macchinari | M04 | da_verificare | non_auditata | non_attestata | non_eseguito |
| OE-019 | Silos e maturazione | M04 | da_verificare | non_auditata | non_attestata | non_eseguito |
| OE-020 | Cisterne e conservazione | M04 | da_verificare | non_auditata | non_attestata | non_eseguito |
| OE-021 | Laboratorio blend | M04 | da_verificare | non_auditata | non_attestata | non_eseguito |
| OE-022 | Configurazione confezionamento | M04 | da_verificare | non_auditata | non_attestata | non_eseguito |
| OE-023 | Marketplace P2P | M06 | da_verificare | non_auditata | non_attestata | non_eseguito |
| OE-024 | Aste degli asset | M06 | da_verificare | non_auditata | non_attestata | non_eseguito |
| OE-025 | Catalogo commerciale | M07 | da_verificare | non_auditata | non_attestata | non_eseguito |
| OE-026 | Campagne marketing | M07 | da_verificare | non_auditata | non_attestata | non_eseguito |
| OE-027 | CRM e agenti | M07 | da_verificare | non_auditata | non_attestata | non_eseguito |
| OE-028 | Commesse B2B e priorità | M07 | da_verificare | non_auditata | non_attestata | non_eseguito |
| OE-029 | Centro vendita diretta | M07 | da_verificare | non_auditata | non_attestata | non_eseguito |
| OE-030 | Richiesta finanziamenti e fido | M08 | da_verificare | non_auditata | non_attestata | non_eseguito |
| OE-031 | Bilancio aziendale | M08 | da_verificare | non_auditata | non_attestata | non_eseguito |
| OE-032 | Management | M09 | da_verificare | non_auditata | non_attestata | non_eseguito |
| OE-033 | Albero delle tecnologie | M09 | da_verificare | non_auditata | non_attestata | non_eseguito |
| OE-034 | Aste consortili | M10 | da_verificare | non_auditata | non_attestata | non_eseguito |
| OE-035 | Conferimento commesse consortili | M10 | da_verificare | non_auditata | non_attestata | non_eseguito |
| OE-036 | Licenze e specialisti | M10 | da_verificare | non_auditata | non_attestata | non_eseguito |
| OE-037 | Progressione e achievement | M09 | da_verificare | non_auditata | non_attestata | non_eseguito |
| OE-038 | Profilo e modalità vacanza | M11 | da_verificare | non_auditata | non_attestata | non_eseguito |
| OE-039 | Login e registrazione | M02 | da_verificare | non_auditata | non_attestata | non_eseguito |
| OE-040 | Creazione azienda | M02 | da_verificare | non_auditata | non_attestata | non_eseguito |
| OE-041 | Scelta primo distretto e cultivar | M02 | da_verificare | non_auditata | non_attestata | non_eseguito |
| OE-042 | Tutorial interattivo | M02 | da_verificare | non_auditata | non_attestata | non_eseguito |
| OE-043 | Dashboard mobile | M02 | da_verificare | non_auditata | non_attestata | non_eseguito |
| OE-044 | Navigazione mobile | M02 | da_verificare | non_auditata | non_attestata | non_eseguito |
| OE-045 | Gestione operativa mobile | M03 | da_verificare | non_auditata | non_attestata | non_eseguito |
| OE-046 | Installazione impianto irriguo | M03 | da_verificare | non_auditata | non_attestata | non_eseguito |
| OE-047 | Politica irrigua e budget | M03 | da_verificare | non_auditata | non_attestata | non_eseguito |
| OE-048 | Clima e bilancio idrico distrettuale | M03 | da_verificare | non_auditata | non_attestata | non_eseguito |
| OE-049 | Configurazione potatura selettiva | M03 | da_verificare | non_auditata | non_attestata | non_eseguito |
| OE-050 | Potatura meccanica su chioma bassa | M03 | da_verificare | non_auditata | non_attestata | non_eseguito |
| OE-051 | Diagnostica fitosanitaria | M03 | da_verificare | non_auditata | non_attestata | non_eseguito |
| OE-052 | Acquisto concimi e fitofarmaci | M03 | da_verificare | non_auditata | non_attestata | non_eseguito |
| OE-053 | Preventivo mezzi propri o contoterzista | M03 | da_verificare | non_auditata | non_attestata | non_eseguito |
| OE-054 | Agenda dei passaggi agricoli | M03 | da_verificare | non_auditata | non_attestata | non_eseguito |
| OE-055 | Storico agronomico e calibri | M03 | da_verificare | non_auditata | non_attestata | non_eseguito |
| OE-056 | Rinnovo uliveto intensivo | M03 | da_verificare | non_auditata | non_attestata | non_eseguito |
| OE-057 | Conferimento raccolto proprio | M03 | da_verificare | non_auditata | non_attestata | non_eseguito |
| OE-058 | Affitto complesso industriale | M04 | da_verificare | non_auditata | non_attestata | non_eseguito |
| OE-059 | Ampliamento indipendente del magazzino | M04 | da_verificare | non_auditata | non_attestata | non_eseguito |
| OE-060 | Costruzione nuova sede e SAL | M04 | da_verificare | non_auditata | non_attestata | non_eseguito |
| OE-061 | Coda automatica olive fresche | M04 | da_verificare | non_auditata | non_attestata | non_eseguito |
| OE-062 | Esito crivellatura e smistamento | M04 | da_verificare | non_auditata | non_attestata | non_eseguito |
| OE-063 | Avvio cumulativo maturazione | M04 | da_verificare | non_auditata | non_attestata | non_eseguito |
| OE-064 | Catena trasformazioni secondarie | M04 | da_verificare | non_auditata | non_attestata | non_eseguito |
| OE-065 | Pipeline Californiana e sterilizzazione | M04 | da_verificare | non_auditata | non_attestata | non_eseguito |
| OE-066 | Analisi chimica lotto olio | M04 | da_verificare | non_auditata | non_attestata | non_eseguito |
| OE-067 | Travaso sfuso da silo o inox | M04 | da_verificare | non_auditata | non_attestata | non_eseguito |
| OE-068 | Acquisto packaging e sconti volume | M05 | da_verificare | non_auditata | non_attestata | non_eseguito |
| OE-069 | Dettaglio distinta base pallet | M04 | da_verificare | non_auditata | non_attestata | non_eseguito |
| OE-070 | Blocco produzione per spazio insufficiente | M04 | da_verificare | non_auditata | non_attestata | non_eseguito |
| OE-071 | Scadenze e declassamento lotti | M05 | da_verificare | non_auditata | non_attestata | non_eseguito |
| OE-072 | Manutenzione automatica e fine vita | M04 | da_verificare | non_auditata | non_attestata | non_eseguito |
| OE-073 | Sostituzione asset a fine vita | M04 | da_verificare | non_auditata | non_attestata | non_eseguito |
| OE-074 | Acquisto olive NPC in campagna | M06 | da_verificare | non_auditata | non_attestata | non_eseguito |
| OE-075 | Pubblica inserzione P2P | M06 | da_verificare | non_auditata | non_attestata | non_eseguito |
| OE-076 | Conferma acquisto parziale P2P | M06 | da_verificare | non_auditata | non_attestata | non_eseguito |
| OE-077 | Pubblicazione asta asset | M06 | da_verificare | non_auditata | non_attestata | non_eseguito |
| OE-078 | Rilancio asta e liquidità vincolata | M06 | da_verificare | non_auditata | non_attestata | non_eseguito |
| OE-079 | Spedizioni e merce in transito | M05 | da_verificare | non_auditata | non_attestata | non_eseguito |
| OE-080 | Reso contenitori vuoti | M05 | da_verificare | non_auditata | non_attestata | non_eseguito |
| OE-081 | Credito fornitori e scadenze | M08 | da_verificare | non_auditata | non_attestata | non_eseguito |
| OE-082 | Fiere e scelta stand | M07 | da_verificare | non_auditata | non_attestata | non_eseguito |
| OE-083 | Certificazioni BIO e DOP | M07 | da_verificare | non_auditata | non_attestata | non_eseguito |
| OE-084 | Certificazioni commerciali astratte | M07 | da_verificare | non_auditata | non_attestata | non_eseguito |
| OE-085 | Accettazione offerta B2B | M07 | da_verificare | non_auditata | non_attestata | non_eseguito |
| OE-086 | Trasferimento stock al centro vendita | M07 | da_verificare | non_auditata | non_attestata | non_eseguito |
| OE-087 | Incasso vendita diretta e stockout | M07 | da_verificare | non_auditata | non_attestata | non_eseguito |
| OE-088 | Piano ammortamento finanziamento | M08 | da_verificare | non_auditata | non_attestata | non_eseguito |
| OE-089 | Previsione liquidità e fido | M08 | da_verificare | non_auditata | non_attestata | non_eseguito |
| OE-090 | Insolvenza e piano di rientro | M08 | da_verificare | non_auditata | non_attestata | non_eseguito |
| OE-091 | Assunzione manager e convenienza | M09 | da_verificare | non_auditata | non_attestata | non_eseguito |
| OE-092 | Avvio ricerca e pagamento per annata | M09 | da_verificare | non_auditata | non_attestata | non_eseguito |
| OE-093 | Fondo consortile e donazione | M10 | da_verificare | non_auditata | non_attestata | non_eseguito |
| OE-094 | Commessa consortile fallita | M10 | da_verificare | non_auditata | non_attestata | non_eseguito |
| OE-095 | Calendario avanzato Premium | M03 | da_verificare | non_auditata | non_attestata | non_eseguito |
| OE-096 | Rientro dalla modalità vacanza | M11 | da_verificare | non_auditata | non_attestata | non_eseguito |
| OE-097 | Mobile — irrigazione e trattamenti | M03 | da_verificare | non_auditata | non_attestata | non_eseguito |
| OE-098 | Mobile — produzione e saturazione | M04 | da_verificare | non_auditata | non_attestata | non_eseguito |
| OE-099 | Mobile — acquisto marketplace | M06 | da_verificare | non_auditata | non_attestata | non_eseguito |
| OE-100 | Mobile — commessa consortile e garanzia | M10 | da_verificare | non_auditata | non_attestata | non_eseguito |

## Gate e discrepanze

| ID | Fonte | Stato | Risoluzione / prova |
|---|---|---|---|
| P0-01 | `agriculture.climate.historical_daily_data` | aperto | — |
| P0-02 | `agriculture.irrigation.installation_h` | aperto | — |
| P0-03 | `industry.pack_process_time_share` | aperto | — |
| P0-04 | `industry.transfer_process_eur` | aperto | — |
| P0-05 | `industry.silo.underground_preparation_eur_m2` | aperto | — |
| P0-06 | `industry.wear.upgrade_wear_recovery` | aperto | — |
| P0-07 | `industry.wear.revision_cost` | aperto | — |
| P0-08 | `industry.wear.replacement_install_h` | aperto | — |
| P0-09 | `logistics.distance_matrix_km` | aperto | — |
| P0-10 | `research.center_area_m2` | aperto | — |
| P0-11 | `research.retrofit_prices` | aperto | — |
| P0-12 | `market.npc_offer_seed_required` | aperto | — |
| P0-13 | `market.supplier_credit_cap` | aperto | — |
| P0-14 | `market.supplier_minimum_by_sku` | aperto | — |
| P0-15 | `commercial.customer_size_distribution` | aperto | — |
| P0-16 | `commercial.b2b_aggregation_min_window_h` | aperto | — |
| P0-17 | `commercial.retail.rental_site_permission` | aperto | — |
| P0-18 | `packaging.tare_kg_by_format` | aperto | — |
| P0-19 | `packaging.container_cleaning_eur` | aperto | — |
| P0-20 | `clock.empty_return_utc_hour` | aperto | — |
| P0-21 | `finance.rating_function_normalization` | aperto | — |
| P0-22 | `market.contract_quote_expiry_h` | aperto | — |
| P0-23 | `industry.wear.revision_life_recovery` | aperto | — |
| P0-24 | `consortium.contract_deadline_rules` | aperto | — |
| P0-25 | `progression.p2p_anti_wash` | aperto | — |
| P0-26 | `agriculture.cumulative_scheduler` | aperto | — |
| FC-0414 | Relocation asset tra sedi | da_verificare | — |
| FC-0415 | Successione eccezionale consiglio | da_verificare | — |
| FC-0416 | Orario server e locale con fuso | da_verificare | — |
| FC-0417 | Dettaglio rating e normalizzazione | da_verificare | — |
| FC-0418 | Audit immagini definitive | da_verificare | — |
| MIG-GATE-01 | Migration_Master, gate dati | risolto 2026-11-30 | Strategia A approvata dal proprietario (DEC-002) |
| MIG-GATE-02 | M-02 backup | aperto (in carico al proprietario) | Backup Neon e verifica Render da confermare; drill locale su schema 0028 riuscito |
| MIG-GATE-03 | M-02 snapshot codice | aperto (in carico al proprietario) | Tag `legacy-baseline-v3.5.5-D2` su `a479169` da creare via GitHub (approvato, DEC-006) |
| MIG-DISC-01 | CLAUDE.md / Migration_Master | risolto 2026-11-30 | `PROJECT_STATUS.md` spostato senza modifiche in `archive/legacy/Legacy_PROJECT_STATUS.md` (sha256 identico); README aggiornato |
| MIG-DISC-02 | apps/api, apps/worker, apps/demo | risolto 2026-11-30 | Upgrade dei mondi solo esplicito (`db:upgrade-worlds`, `--upgrade-worlds`); migrazioni su DB remoto solo con `OLIVE_DB_AUTHORIZED` (M01-a). Anche l'API eseguiva l'upgrade all'avvio: rimosso |
| MIG-DISC-03 | HOSTING.md | risolto 2026-11-30 | Testo corretto; aggiunta la salvaguardia OLIVE_DB_AUTHORIZED |
| MIG-DISC-04 | Balance v3.5.22, null non pending | aperto | 90 percorsi null non elencati in `pending_notes` trattati come «non applicabili» (es. `agriculture.machines[20].hourly_eur`, `commercial.client_needs[…]`): conferma per slice (DEC-009). Elenco in `Balance_Validation_Report.md` |
| MIG-DISC-05 | Balance v3.5.22, provisional_values | aperto | `progression.phase_VA_allocation`, `account.counterparty_guard` descrivono regole senza percorso numerico: avvertenze non bloccanti |
| MIG-DISC-06 | Test legacy | aperto | `demo-advance.test.ts` supera il timeout di 30 s su 2 vCPU (34–37 s); asserzioni invariate, nessuna modifica fatta |

## Stati e regole di aggiornamento

- `da_verificare`: inventario iniziale, nessuna attestazione. `in_corso`: lavoro iniziato. `bloccato`: causa esplicita. `implementato_da_testare`: codice presente, prove mancanti. `verified`: criteri applicabili verificati e prove registrate. `non_applicabile`: motivare e citare fonte. Non confondere stato della UX con stato del backend.
- Non segnare un modulo verificato se ha slice o controlli obbligatori ancora aperti. `verified` richiede comando, esito, riferimento al codice e test. Se un test non è eseguito, scriverlo. I test falliti non vanno cancellati.
- Aggiornare per slice le righe corrispondenti del CSV e gli stati del Registry; non alterare criteri e regole. Handoff è il riepilogo corrente, non sostituisce le evidenze.

## Registro sessioni (append-only)

| Data UTC | Modulo/slice | OE-ID / FC-ID | File/commit | Comandi ed esiti | Gate/decisioni | Prossimo passo |
|---|---|---|---|---|---|---|
| — | Baseline documentale | — | — | Nessun test software eseguito | Nessuna modifica alle meccaniche | M00 |
| 2026-11-30 | M-02 + M-01 audit | MIG-001…049 | 5 report in `docs/`; codice `a479169` invariato | typecheck OK; vitest 378/378 legacy (1 timeout ambientale ripetuto con esito positivo); restore drill pg_dump/pg_restore OK | Nessuna modifica a codice, DB, meccaniche; attesa approvazione G0 | M00 + M01-a |
| 2026-11-30 | M01-a salvaguardie + M00 Balance | MIG-005, 006, 044, 047, 048; FC-0001 (parziale) | `guards.ts`, migrazione 0029, scheduler/worker/API/demo, `packages/balance/src/v3522/`, `balance-v3522.ts`, script `m00:*`, 4 file di test; vedi commit di sessione | typecheck OK; vitest 421/422 + ripetizione 3/3 → 422/422; migrazione progressiva su DB 0028 popolato con ledger e stock invariati; demo avviata | DEC-002…007 approvate o applicate; DEC-008, DEC-009 da confermare | Approvazione prossima slice M01 |

## Registro decisioni

| ID | Data | Proposta o problema | Fonte | Approvazione | Effetto / versione |
|---|---|---|---|---|---|
| DEC-001 | — | Ordine modulare e tranche di consultazione proposti | Development_Roadmap | Da confermare in fase di implementazione | Nessun cambio motore |
| DEC-002 | 2026-11-30 | Strategia dati A (nuovo mondo v3.5.22 su DB isolato) invece di B | Migration_Master gate dati; Database_Migration_Plan §2 | Approvata dal proprietario 2026-11-30 | Nessun DROP sul DB legacy; nessuna conversione dei salvataggi demo |
| DEC-003 | 2026-11-30 | Mantenere SQL esplicito + pg, non introdurre Drizzle | Master §18 «adattabile»; Legacy_Code_Audit §3 | Approvata 2026-11-30 | Nessun cambio di stack |
| DEC-004 | 2026-11-30 | Isolamento per versione motore (`worlds.engine_version`, filtro worker) | Migration_Master; MIG-048 | Approvata e applicata 2026-11-30 | Migrazione 0029; versione immutabile per trigger |
| DEC-005 | 2026-11-30 | Rimuovere upgrade automatico dei mondi all'avvio di API, worker e demo | CLAUDE.md; MIG-047 | Approvata e applicata 2026-11-30 | Upgrade solo con `pnpm db:upgrade-worlds` o `--upgrade-worlds` |
| DEC-006 | 2026-11-30 | Tag `legacy-baseline-v3.5.5-D2` su `a479169`; archiviazione di `PROJECT_STATUS.md` | M-02 | Approvata; tag a cura del proprietario; archiviazione eseguita | Nessuna modifica al contenuto storico |
| DEC-007 | 2026-11-30 | Autorizzazione esplicita per DB remoti: `OLIVE_DB_AUTHORIZED=<nome db>` (migrate, seed, upgrade), più `OLIVE_DB_RESET_AUTHORIZED` per il reset; test solo su DB locale `*_test` | Richiesta M01-a | Scelta implementativa, da confermare | Host locali: localhost, 127.0.0.1, ::1, db, + `OLIVE_LOCAL_DB_HOSTS` |
| DEC-008 | 2026-11-30 | Mapping categorie fondiarie §3: confronto prima per età poi per superficie, parità verso l'inferiore | Master §3 (ordine non specificato) | Da confermare | Usato solo per lettura storica / eventuale opzione B |
| DEC-009 | 2026-11-30 | I 90 null non elencati in `pending_notes` sono «non applicabili» (`optional()` → null, `param()` → errore) | Master §1 | Da confermare per slice | Un dato mancante va aggiunto ai pending con una nuova versione del Balance |
| DEC-010 | 2026-11-30 | `packages/simulation/q.ts` (script di debug non referenziato) candidato REMOVE | Censimento M00 | Da approvare | Nessuna cancellazione eseguita |
