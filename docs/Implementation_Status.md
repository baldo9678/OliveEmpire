# Olive Empire — Implementation Status

Baseline documentale v1.0 · motore v3.5.22. Questo registro non attesta codice già implementato o test superati. Aggiornare a ogni slice.

## Handoff (aggiornare a fine sessione)

- Modulo prossimo: **M06 NON avviato** (richiede autorizzazione esplicita). M05 implementato con Balance/Master **3.5.22.5** (P0-18, P0-19, P0-20 approvati e recepiti): confezionamento definitivo, pulizia e riuso dei contenitori, reso automatico del giovedì 20:00 UTC; resta bloccato solo ciò che dipende da P0-09 (spedizioni, trasferimenti tra sedi, resi con trasporto a nostro carico). Prima di M06: approvazione di DEC-061…DEC-064, DEC-066…DEC-072 (M05), MIG-DISC-23, proposta B di MIG-DISC-22, testo DEC-060, parametro P0-09.
- Ultima slice completata: M05 P0-18/19/20 (Balance/Master 3.5.22.5, migrazione 0041, `database/services/v3522/packaging.ts`, ciclo e resi in `warehouse.ts`, `simulation/v3522/warehouse.ts` peso lordo/verifica/quota d'uso/slot, `apps/web/src/features/pages/warehouse/PackagingJob.tsx`, OE-080 con pulizia e resi). Precedenti: consolidamento M04 + M05-S01/S02 (`abc9f63`), M04-S07/S08 (`7b29186`), M04-S04/S06 (`0558b77`), M04-S01/S03 (`88a6964`).
- Stato di attivazione: con `API_ENGINE=3.5.22` l'API serve solo le rotte 3.5.22 (`/me`, `/world/state`, `/companies`, `/catalog/starter`, `/onboarding/*`, `/shell`, `/dashboard`, `/notifications`); il web sceglie shell nuova o legacy da `/api/v1/health` → `engine`. La scelta starter è registrata (definitiva, trigger DB) e **assegna nella stessa transazione il terreno gratuito** da 10 ha (età per tecnologia dal Balance 3.5.22.1); lo stato legacy `choice_recorded_land_blocked` si completa ripetendo la stessa scelta. Fido, ricavi, utile, XP: «Non disponibile» (M06–M09), mai zero.
- Repository/branch/commit: `baldo9678/OliveEmpire`, branch `migration-v3.5.22`; commit nel Registro sessioni.
- Comando test e risultato: `TEST_DATABASE_URL=postgres://postgres@localhost:55432/olive_test npx vitest run --testTimeout=1800000` → **73 file, 688/688** (`docs/test-evidence/2026-12-01_M05_P0.md`, log in `docs/test-evidence/m05-p0/`); `pnpm typecheck` OK; web 24/24; `pnpm m00:validate` OK (3.5.22.5, pending 14); e2e su `olive_m05b_dev` (desktop e mobile): `scripts/m05/e2e-warehouse.py` 48/48, `scripts/m04/e2e-industry.py` 36/36, `e2e-pipeline.py` 38/38, `e2e-lifecycle.py` 28/28.
- Screenshot: `docs/screenshots/m05/` (10 desktop + 10 mobile, incluso confezionamento, confezionato in magazzino, pulizia e resi), `docs/screenshots/m04-s08/`, `docs/screenshots/m04-s06/`, `docs/screenshots/m04-s03/`, `docs/screenshots/m03-s08/`, `docs/screenshots/m03-s05/`, `docs/screenshots/m03/`, `docs/screenshots/m02/`.
- Mockup: non consultati; `references/ux/OE-*.png` assenti dal repository, audit visivo resta `non_auditata`.
- Asset mancanti (segnaposto sostituibili espliciti): logo di marca approvato (testo + icona foglia), fotografia panoramica del login, banner fotografico della dashboard.
- Parametri che bloccano funzioni M03: P0-01 (senza serie climatica validata: bilancio idrico, irrigazione automatica, previsione, raccolta e storico non calcolabili nei mondi reali; clima sintetico solo nei test con orologio virtuale). Fitopatie non attive (DEC-035, limitazione temporanea): i trattamenti FT non hanno effetto produttivo, dichiarato in UI. Capacità CT provvisoria (un'unità per azienda, distretto e tipo). Conferimento: nessuna destinazione attiva fino a M04 (stabilimento) e M06/M09 (compratori); nessun ricavo. Premium in sola consultazione (M10/M11). Rinnovo: ammortamento non applicato (vita utile non definita). Nessun fallback numerico.
- Blocchi aperti: DEC-034 (provvisoria, revisione in M08), DEC-013, DEC-036…DEC-040, DEC-042…DEC-044 (provvisorie del proprietario), DEC-046, DEC-048…DEC-050, DEC-052, DEC-054, DEC-056…DEC-058, DEC-060 (proposta), DEC-061…DEC-064, DEC-066…DEC-072 (da approvare), MIG-DISC-13, 14, 16, 17, 18, 19, 20, 21, 22, 23; 14 parametri pending. Fixture di sviluppo e2e: `scripts/m04/e2e-fixture-pipeline.ts` (solo DB locali `*_dev`, marcata: capitale, olive, storia d'uso, olio, consegna anticipata, fine anticipata del confezionamento, elaborazione eventi dovuti, obbligo di reso di prova).
- Neon: nessun accesso; backup indipendente e tag `legacy-baseline-v3.5.5-D2` restano a cura del proprietario.
- Avvertenza operativa: dopo un futuro merge su `main`, la demo Render troverà le migrazioni 0029–0031 in sospeso e si fermerà senza toccare Neon finché non si imposta `OLIVE_DB_AUTHORIZED` (dopo backup).

## Stato dei moduli

| Modulo | Perimetro | OE-ID primari | Stato | Evidenze |
|---|---|---:|---|---|
| M00 | Ricognizione repository e contratto | 0 | in_corso | Slice contratto Balance completata e testata (`packages/balance/src/v3522/`, `pnpm m00:validate`, 24 test); aperti DEC-008, DEC-009 |
| M01 | Fondazioni server, tempo, ledger, inventario e account minimo | 0 | implementato_da_testare | M01-a e fondamenta 3.5.22 implementate e testate (migrazioni 0029–0030, `simulation/src/v3522`, `database/src/services/v3522`, 60 test nuovi); non `verified` per DEC-011, DEC-012, MIG-DISC-07 e pending P0-20/P0-26 |
| M02 | Design System, shell e onboarding | 7 | implementato_da_testare | S01–S03 implementate: migrazione 0031, `routes-v3522.ts`, `shell.ts`, `apps/web/src/{ui,routes,features}`; 489/489 vitest, e2e 53/53, 25 screenshot; vedi `docs/test-evidence/2026-11-30_M02_shell.md`. Non `verified`: fedeltà ai mockup non verificabile (PNG assenti), DEC-011/012, MIG-DISC-07 aperti |
| M03 | Agricoltura | 22 | implementato_da_testare | S01–S08 implementate: migrazioni 0032–0035, `simulation/v3522/{land,agri-ops,agri-bio}.ts`, `database/services/v3522/{land,agronomy,irrigation,agri-assets,agri-ops,agri-season,agri-planning}.ts`, `apps/web/src/features/pages/land/`; suite completa, simulazione 5 annate, e2e S08 32/32 + regressione S05 32/32, 20 screenshot; `docs/test-evidence/2026-11-30_M03_S08.md`. Non `verified`: P0-01 aperto (clima: mondi reali senza raccolto), fitopatie non attive, capacità CT provvisoria, conferimento senza destinazioni (M04/M06/M09), Premium (M10/M11), costo acqua fuori budget (MIG-DISC-17), fedeltà ai mockup non verificabile, DEC-032 da confermare |
| M04 | Immobili, industria, olio e ricette | 23 | implementato_approvato | S01–S08 implementate e approvate dal proprietario il 2026-12-01 (validazione economica e grafica aperte; SAL eliminato con la 3.5.22.4, migrazione 0039; migrazioni 0036–0039, `industry.ts`, `oil.ts`, `pipeline.ts`, `lifecycle.ts`, `industry-oil.ts`, `industry-pipeline.ts`, `industry-lifecycle.ts`, rotte industriali, `IndustryPages.tsx`, `IndustryPipeline.tsx`, `IndustryLifecycle.tsx`); unit m04-industry 20 + m04-pipeline 9 + m04-lifecycle 10, integrazione m04-industry-v3522 13 + m04-s04-s06-v3522 8 + m04-s07-s08-v3522 5 + m04-simulation-filiera 5, e2e 36/36 + 38/38 + 28/28; `docs/test-evidence/2026-12-01_M04_S08.md`. Non `verified`: dipendenze M05 (packaging, confezionamento definitivo, CF→ST, fusti/IBC, occupazione del magazzino), livello giocatore fisso a 1 (M09), DEC-036…060 provvisorie o da approvare, parità con simulatori originali non verificabile (archivi assenti), grafica non auditata |
| M05 | Magazzino, contenitori e logistica | 5 | implementato_da_testare | S01/S02 + P0-18/19/20 (Balance 3.5.22.5, migrazioni 0040–0041, `warehouse.ts`, `packaging.ts`, rotte `/warehouse/*` e `/industry/sites/:id/packaging*`, `WarehousePages.tsx`, `PackagingJob.tsx`); unit m05-warehouse 13, integr. m05-warehouse-v3522 4 e m05-packaging-v3522 4, e2e 48/48; `docs/test-evidence/2026-12-01_M05_P0.md`. Bloccati da P0-09: spedizioni, trasferimenti tra sedi, resi con trasporto a nostro carico; credito e minimi fornitore pending (DEC-061); cessione dei contenitori con la vendita in M06 |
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
| OE-001 | Dashboard | M02 | assente_nel_repo | non_auditata | implementata_da_verificare | parziale_eseguito |
| OE-002 | Uliveti | M03 | assente_nel_repo | non_auditata | implementata_da_verificare | parziale_eseguito |
| OE-003 | Stabilimenti | M04 | implementato_da_testare | non_auditata | non_attestata | eseguito: e2e-industry (desktop e mobile) + integr. m04-industry-v3522 |
| OE-004 | Magazzino | M05 | implementato_da_testare | non_auditata | non_attestata | eseguito: e2e-warehouse (desktop e mobile) + integr. m05-warehouse-v3522 |
| OE-005 | Mercato | M06 | da_verificare | non_auditata | non_attestata | non_eseguito |
| OE-006 | Commerciale | M07 | da_verificare | non_auditata | non_attestata | non_eseguito |
| OE-007 | Finanza | M08 | da_verificare | non_auditata | non_attestata | non_eseguito |
| OE-008 | Ricerca & Sviluppo | M09 | da_verificare | non_auditata | non_attestata | non_eseguito |
| OE-009 | Consorzio | M10 | da_verificare | non_auditata | non_attestata | non_eseguito |
| OE-010 | Mappa dei distretti | M03 | assente_nel_repo | non_auditata | implementata_da_verificare | parziale_eseguito |
| OE-011 | Acquisto terreni | M03 | assente_nel_repo | non_auditata | implementata_da_verificare | parziale_eseguito |
| OE-012 | Cartella agronomica | M03 | assente_nel_repo | non_auditata | implementata_da_verificare | eseguito_e2e_S05 |
| OE-013 | Trattamenti cumulativi | M03 | assente_nel_repo | non_auditata | implementata_da_verificare | eseguito_e2e_S05 |
| OE-014 | Parco macchine agricolo | M03 | assente_nel_repo | non_auditata | implementata_da_verificare | eseguito_e2e_S05 |
| OE-015 | Raccolta | M03 | assente_nel_repo | non_auditata | implementata_da_verificare | eseguito_e2e_S05 |
| OE-016 | Acquisto e ampliamento stabilimenti | M04 | implementato_da_testare_con_blocchi | non_auditata | non_attestata | eseguito: e2e-industry (desktop e mobile) + integr. m04-industry-v3522 |
| OE-017 | Layout interno stabilimento | M04 | implementato_da_testare | non_auditata | non_attestata | eseguito: e2e-industry (desktop e mobile) + integr. m04-industry-v3522 |
| OE-018 | Acquisto e upgrade macchinari | M04 | implementato_da_testare | non_auditata | non_attestata | eseguito: e2e-industry (desktop e mobile) + integr. m04-industry-v3522 |
| OE-019 | Silos e maturazione | M04 | implementato_da_testare_con_blocchi | non_auditata | non_attestata | eseguito: e2e-industry (desktop e mobile) + integr. m04-industry-v3522 |
| OE-020 | Cisterne e conservazione | M04 | implementato_da_testare_con_blocchi | non_auditata | non_attestata | eseguito: e2e-industry (desktop e mobile) + integr. m04-industry-v3522 |
| OE-021 | Laboratorio blend | M04 | implementato_da_testare_con_blocchi | non_auditata | non_attestata | eseguito: e2e-industry (desktop e mobile) + integr. m04-industry-v3522 (blend con lotti fixture) |
| OE-022 | Configurazione confezionamento | M05 | implementato_da_testare | non_auditata | non_attestata | eseguito: e2e-warehouse e e2e-industry/lifecycle (desktop e mobile) + integr. m05-packaging-v3522, m04-s04-s06 (CA CF→ST) |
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
| OE-039 | Login e registrazione | M02 | assente_nel_repo | non_auditata | implementata_da_verificare | parziale_eseguito |
| OE-040 | Creazione azienda | M02 | assente_nel_repo | non_auditata | implementata_da_verificare | parziale_eseguito |
| OE-041 | Scelta primo distretto e cultivar | M02 | assente_nel_repo | non_auditata | implementata_da_verificare | parziale_eseguito |
| OE-042 | Tutorial interattivo | M02 | assente_nel_repo | non_auditata | implementata_da_verificare | parziale_eseguito |
| OE-043 | Dashboard mobile | M02 | assente_nel_repo | non_auditata | implementata_da_verificare | parziale_eseguito |
| OE-044 | Navigazione mobile | M02 | assente_nel_repo | non_auditata | implementata_da_verificare | parziale_eseguito |
| OE-045 | Gestione operativa mobile | M03 | assente_nel_repo | non_auditata | implementata_da_verificare | eseguito_e2e_S05 |
| OE-046 | Installazione impianto irriguo | M03 | assente_nel_repo | non_auditata | implementata_da_verificare | eseguito_e2e_S05 |
| OE-047 | Politica irrigua e budget | M03 | assente_nel_repo | non_auditata | implementata_da_verificare | eseguito_e2e_S05 |
| OE-048 | Clima e bilancio idrico distrettuale | M03 | assente_nel_repo | non_auditata | implementata_da_verificare | eseguito_e2e_S05 |
| OE-049 | Configurazione potatura selettiva | M03 | assente_nel_repo | non_auditata | implementata_da_verificare | eseguito_e2e_S05 |
| OE-050 | Potatura meccanica su chioma bassa | M03 | assente_nel_repo | non_auditata | implementata_da_verificare | eseguito_e2e_S05 |
| OE-051 | Diagnostica fitosanitaria | M03 | assente_nel_repo | non_auditata | implementata_da_verificare | eseguito_e2e_S05 |
| OE-052 | Acquisto concimi e fitofarmaci | M03 | assente_nel_repo | non_auditata | implementata_da_verificare | eseguito_e2e_S05 |
| OE-053 | Preventivo mezzi propri o contoterzista | M03 | implementato_da_testare | non_auditata | non_attestata | eseguito: e2e-agri-s08 (desktop e mobile) + integr. m03-s06-s08 |
| OE-054 | Agenda dei passaggi agricoli | M03 | implementato_da_testare | non_auditata | non_attestata | eseguito: e2e-agri-s08 (desktop e mobile) + integr. m03-s06-s08 |
| OE-055 | Storico agronomico e calibri | M03 | implementato_da_testare | non_auditata | non_attestata | eseguito: e2e-agri-s08 (desktop e mobile) + integr. m03-s06-s08 |
| OE-056 | Rinnovo uliveto intensivo | M03 | implementato_da_testare | non_auditata | non_attestata | eseguito: e2e-agri-s08 (desktop e mobile) + integr. m03-s06-s08 — UI non esercitata in e2e (starter T) |
| OE-057 | Conferimento raccolto proprio | M03 | implementato_da_testare_con_blocchi | non_auditata | non_attestata | eseguito: e2e-agri-s08 (desktop e mobile) + integr. m03-s06-s08 |
| OE-058 | Affitto complesso industriale | M04 | implementato_da_testare | non_auditata | non_attestata | eseguito: e2e-industry (desktop e mobile) + integr. m04-industry-v3522 |
| OE-059 | Ampliamento indipendente del magazzino | M04 | implementato_da_testare | non_auditata | non_attestata | eseguito: e2e-pipeline (desktop e mobile) + integr. m04-s04-s06-v3522 |
| OE-060 | Costruzione nuova sede | M04 | implementato_da_testare | non_auditata | non_attestata | eseguito 3.5.22.4: integr. m04-s04-s06-v3522 (senza SAL) + e2e-pipeline/e2e-warehouse |
| OE-061 | Coda automatica olive fresche | M04 | implementato_da_testare | non_auditata | non_attestata | eseguito: e2e-pipeline (desktop e mobile) + integr. m04-s04-s06-v3522 |
| OE-062 | Esito crivellatura e smistamento | M04 | implementato_da_testare | non_auditata | non_attestata | eseguito: e2e-pipeline (desktop e mobile) + integr. m04-s04-s06-v3522 |
| OE-063 | Avvio cumulativo maturazione | M04 | implementato_da_testare | non_auditata | non_attestata | eseguito: e2e-pipeline (desktop e mobile) + integr. m04-s04-s06-v3522 |
| OE-064 | Catena trasformazioni secondarie | M04 | implementato_da_testare | non_auditata | non_attestata | eseguito: e2e-pipeline (desktop e mobile) + integr. m04-s04-s06-v3522 |
| OE-065 | Pipeline Californiana e sterilizzazione | M04 | parziale_implementato | non_auditata | non_attestata | eseguito: integr. m04-s04-s06-v3522 (CA WIP, CF→ST preventivabile, autorizzazione bloccata M05); dialogo nella matrice vasche |
| OE-066 | Analisi chimica lotto olio | M04 | implementato_da_testare | non_auditata | non_attestata | eseguito: e2e-pipeline (desktop e mobile) + integr. m04-s04-s06-v3522 |
| OE-067 | Travaso sfuso da silo o inox | M04 | implementato_da_testare | non_auditata | non_attestata | eseguito: e2e-pipeline (desktop e mobile) + integr. m04-s04-s06-v3522 |
| OE-068 | Acquisto packaging e sconti volume | M05 | implementato_da_testare | non_auditata | non_attestata | eseguito: e2e-warehouse (desktop e mobile) + integr. m05-warehouse-v3522 |
| OE-069 | Dettaglio distinta base pallet | M04 | implementato_da_testare | non_auditata | non_attestata | eseguito: e2e-lifecycle (desktop e mobile) + integr. m04-s07-s08-v3522 |
| OE-070 | Blocco produzione per spazio insufficiente | M04 | implementato_da_testare | non_auditata | non_attestata | eseguito: e2e-lifecycle (desktop e mobile) + integr. m04-s07-s08-v3522 |
| OE-071 | Scadenze e declassamento lotti | M05 | implementato_da_testare | non_auditata | non_attestata | eseguito: e2e-warehouse (desktop e mobile) + integr. m05-warehouse-v3522 |
| OE-072 | Manutenzione automatica e fine vita | M04 | implementato_da_testare | non_auditata | non_attestata | eseguito: e2e-lifecycle (desktop e mobile) + integr. m04-s07-s08-v3522 |
| OE-073 | Sostituzione asset a fine vita | M04 | implementato_da_testare | non_auditata | non_attestata | eseguito: e2e-lifecycle (desktop e mobile) + integr. m04-s07-s08-v3522 |
| OE-074 | Acquisto olive NPC in campagna | M06 | da_verificare | non_auditata | non_attestata | non_eseguito |
| OE-075 | Pubblica inserzione P2P | M06 | da_verificare | non_auditata | non_attestata | non_eseguito |
| OE-076 | Conferma acquisto parziale P2P | M06 | da_verificare | non_auditata | non_attestata | non_eseguito |
| OE-077 | Pubblicazione asta asset | M06 | da_verificare | non_auditata | non_attestata | non_eseguito |
| OE-078 | Rilancio asta e liquidità vincolata | M06 | da_verificare | non_auditata | non_attestata | non_eseguito |
| OE-079 | Spedizioni e merce in transito | M05 | parziale_implementato | non_auditata | non_attestata | eseguito: e2e-warehouse (transito in ingresso); spedizioni in uscita bloccate da P0-09 |
| OE-080 | Reso contenitori vuoti | M05 | implementato_da_testare | non_auditata | non_attestata | eseguito: e2e-warehouse (ciclo pieno → sporco → pulizia → disponibile, reso programmato) + integr. m05-packaging-v3522 (reso giovedì 20:00 UTC offline e idempotente); resi a nostro carico bloccati da P0-09 |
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
| OE-095 | Calendario avanzato Premium | M03 | implementato_da_testare_con_blocchi | non_auditata | non_attestata | eseguito: e2e-agri-s08 (desktop e mobile) + integr. m03-s06-s08 |
| OE-096 | Rientro dalla modalità vacanza | M11 | da_verificare | non_auditata | non_attestata | non_eseguito |
| OE-097 | Mobile — irrigazione e trattamenti | M03 | implementato_da_testare | non_auditata | non_attestata | eseguito: e2e-agri-s08 (desktop e mobile) |
| OE-098 | Mobile — produzione e saturazione | M04 | implementato_da_testare | non_auditata | non_attestata | eseguito: e2e-lifecycle (desktop e mobile) + integr. m04-s07-s08-v3522 |
| OE-099 | Mobile — acquisto marketplace | M06 | da_verificare | non_auditata | non_attestata | non_eseguito |
| OE-100 | Mobile — commessa consortile e garanzia | M10 | da_verificare | non_auditata | non_attestata | non_eseguito |

## Gate e discrepanze

| ID | Fonte | Stato | Risoluzione / prova |
|---|---|---|---|
| P0-01 | `agriculture.climate.historical_daily_data` | aperto | Importazione e validazione predisposte (`scripts/m03/import-climate.ts`, regole di importa_clima.py; test m03-climate-import). Dataset definitivo assente; rete verso open-meteo non disponibile da questo ambiente |
| P0-02 | `agriculture.irrigation.installation_h` | risolto | Approvato dal proprietario 2026-11-30: 0,6 h reali per ha (`agriculture.irrigation.installation_real_h_per_ha`), nessuna ulteriore compressione; Balance 3.5.22.1; test m03-starter-irrigation |
| P0-03 | `industry.pack_process_time_share` | chiuso (Balance 3.5.22.3) | Approvato dal proprietario 2026-11-30: 0,4 (quota tempo; massa 0,6); nota pending rimossa |
| P0-04 | `industry.transfer_process_eur` | chiuso (Balance 3.5.22.3) | Approvato dal proprietario 2026-11-30: olive 0,01 €/kg, olio 0,01 €/L; nota pending rimossa |
| P0-05 | `industry.silo.underground_preparation_eur_m2` | chiuso (Balance 3.5.22.3) | Approvato dal proprietario 2026-11-30: 200 €/m²; nota pending rimossa |
| P0-06 | `industry.wear.upgrade_wear_recovery` | chiuso (Balance 3.5.22.3) | Approvato dal proprietario 2026-11-30: 0,2 moltiplicativo (usura × 0,80); nota pending rimossa |
| P0-07 | `industry.wear.revision_cost` | chiuso (Balance 3.5.22.3) | Approvato dal proprietario 2026-11-30: 0,3 del costo tecnico a nuovo; massimo 1 revisione (`revision_max_per_asset`); nota pending rimossa |
| P0-08 | `industry.wear.replacement_install_h` | chiuso (Balance 3.5.22.3) | Approvato dal proprietario 2026-11-30: 24 ore reali (implementazione sostituzione in M04-S08); nota pending rimossa |
| P0-09 | `logistics.distance_matrix_km` | aperto | — |
| P0-10 | `research.center_area_m2` | aperto | — |
| P0-11 | `research.retrofit_prices` | aperto | — |
| P0-12 | `market.npc_offer_seed_required` | aperto | — |
| P0-13 | `market.supplier_credit_cap` | aperto | — |
| P0-14 | `market.supplier_minimum_by_sku` | aperto | — |
| P0-15 | `commercial.customer_size_distribution` | aperto | — |
| P0-16 | `commercial.b2b_aggregation_min_window_h` | aperto | — |
| P0-17 | `commercial.retail.rental_site_permission` | aperto | — |
| P0-18 | `packaging.tare_kg_by_format` | chiuso (Balance 3.5.22.5) | Approvato dal proprietario 2026-12-01: tare definitive in kg (PK01 0,25 · PK02 0,40 · PK03 0,50 · PK04 8,00 · PK05 0,35 · PK06 0,50 · PK07 0,30 · PK08 60,00 · PK09 0,15 · PK10 0,40 · cartone 0,30 · pallet 25,00); verifica `docs/M05_Verifica_Tare.md` 33/33 |
| P0-19 | `packaging.container_cleaning_eur` | chiuso (Balance 3.5.22.5) | Approvato dal proprietario 2026-12-01: PK04 5 €, PK08 15 € per ciclo effettivo di pulizia, una volta per ciclo |
| P0-20 | `clock.empty_return_utc_hour` | chiuso (Balance 3.5.22.5) | Approvato dal proprietario 2026-12-01: 20 (giovedì 20:00 UTC fisso, senza ora legale) |
| P0-21 | `finance.rating_function_normalization` | aperto | — |
| P0-22 | `market.contract_quote_expiry_h` | aperto | — |
| P0-23 | `industry.wear.revision_life_recovery` | chiuso (Balance 3.5.22.3) | Approvato dal proprietario 2026-11-30: 0,25 della vita consumata; nota pending rimossa |
| P0-24 | `consortium.contract_deadline_rules` | aperto | — |
| P0-25 | `progression.p2p_anti_wash` | aperto | — |
| P0-26 | `agriculture.cumulative_scheduler` | chiuso (Balance 3.5.22.2) | Autorizzato dal proprietario: descrittore `agriculture.cumulative_scheduler` e pesi `agriculture.phenology_offset_weights` nel Balance 3.5.22.2, nota pending rimossa (pending 25 → 24); dipendenze per causa (DEC-029) e prenotazioni cumulative verificate (m03-s06-s08-v3522: causa appezzamento e causa materiale); 3.5.22.1 archiviato in `docs/balance-history/` |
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
| MIG-DISC-07 | Balance v3.5.22, starter | risolto | Approvato 2026-11-30: concessione gratuita di 10 ha (età 5) per Arbequina S e Koroneiki S, dal registro (`land.starter_registry_grants`), senza SKU, senza incremento del contatore NPC, una sola volta. Origine: Nessuno SKU da `land.starter_ha` (10 ha) per Arbequina (solo S 25/50 ha): i 4 distretti ES-ARBEQUINA-01…04 non offrono starter. Possibile scelta voluta o lacuna del catalogo: decisione del proprietario |
| MIG-DISC-08 | Master §2 / Balance offset | risolto con proposta | Semantica recuperata da agri_jobs.py: (offset fioritura, offset raccolta) in ore reali, traslazione intera e troncamento (DEC-028, da confermare) |
| MIG-DISC-11 | Asset / UX | aperto | Mancano logo approvato, foto login, banner dashboard e i PNG `references/ux/OE-*.png`: segnaposto espliciti, audit visivo non eseguibile |
| MIG-DISC-12 | Master §2 / Balance offset | risolto | La semantica non era nei documenti v3.5.2/3/5 ma nel simulatore v3.5.22 (references/calibration): vedi DEC-028 |
| MIG-DISC-09 | Master §3 / UX OE-041 | risolto | Approvato 2026-11-30 (DEC-012): età iniziale T 15, I 5, S 5 anni; assegnazione attiva. Origine: Età iniziale del terreno starter non definita («età iniziale non specificata»): creazione dell'appezzamento starter bloccata (DEC-012) |
| MIG-DISC-10 | Finestre oltre fine annata | risolto con proposta | Troncamento a [0, season_real_h] come shift_window del simulatore originale (DEC-028) |
| MIG-DISC-13 | Master §5 / Balance | aperto | Capacità e attesa dei contoterzisti per distretto non parametrizzate: un'unità CT equivalente al mezzo di riferimento per azienda, distretto e tipo (prenotata nel tempo), non mezzi NPC infiniti condivisi. Da calibrare. Proposta numerica in `docs/M03_Contoterzisti_Proposta.md` (pool per distretto: 2 unità per livello/tipo trattamenti e potatura, 1 scuotitore + 1 scavallatrice CT, squadre manuali illimitate); regola provvisoria invariata finché non approvata |
| MIG-DISC-14 | Master §4 / fonti storiche | aperto | Fitopatie: `region_risk`, `susceptibility`, durate di incubazione/progressione, associazione evento → FT e zone Xylella assenti anche in v3.5.21 e nel prototipo; patologie non attive (perdita 0 dichiarata), FT registrano protezione senza effetto sulla resa. Tabella dei parametri mancanti per patologia con candidati storici (packages/balance/src/v1.ts) in `docs/M03_Fitopatie_Parametri.md`; DEC-035 approvata come limitazione temporanea; avviso «nessun effetto sulla produzione» in UI |
| MIG-DISC-15 | Prototipo vs Balance | registrato | motore.py usa coefficienti biologici precedenti (salute +0,09…, fioritura 0,5+0,5·wf, cascola 0,30) senza `drought_tolerance`: prevale il Balance; parità attesa solo sulle parti identiche (finestre, ore, EDF, costi, quota irrigua) |
| MIG-DISC-16 | Balance clima | aperto | Fonte storica: Balance «ERA5-Land or equivalent», importatore originale `models=era5`; mesi del caldo critico (32 °C aprile–maggio, 35 °C giugno–settembre) non scritti nel Balance e diversi da `phase_months` (giugno in fioritura). Schema del dataset e compatibilità ERA5-Land (Open-Meteo `models=era5_land`, ET0 derivata) in `docs/M03_Clima_Schema_Dataset.md`; serve una richiesta di prova prima del download |
| MIG-DISC-17 | Master v3.5.21 (budget acqua) / Balance acqua | aperto | Simulazione 5 annate (clima sintetico): costo irriguo 830–1.480 €/ha/annata contro il budget indicativo 300–450 €/ha; nessun parametro modificato. Da verificare con il dataset climatico reale (P0-01) prima di ricalibrare (`docs/M03_Simulazione_5_Annate_Analisi.md`) |
| MIG-DISC-18 | Master §3, §16 / Balance | aperto | Rinnovo capitalizzato nel conto impianti (1510) ma vita utile del rinnovo non definita: nessun ammortamento applicato (gate), nessun valore inventato |
| MIG-DISC-19 | Prompt UX OE-016 / Master §6 | aperto | Esempio del prompt (170.012,50 €) diverso dalla formula del Master (172.512,50 €: +2.500 € di terreno extra del magazzino). Seguito il Master |
| MIG-DISC-20 | references/calibration | aperto | Assenti 5 materiali di calibrazione industriale e, per M04-S04/S06, gli archivi di blend e packaging (Motore_Blend.zip, Diagnostica.zip, Laboratorio_Blend.md, Immobili_Layout.md, Riorganizzazione_Industriale.md): parità del blend col simulatore originale non verificata |
| MIG-DISC-21 | Balance `industry.wear` | aperto | Terza colonna di `condition_nodes`/`structural_nodes` senza significato documentato; non usata |
| MIG-DISC-22 | Balance `agriculture.phenology` | aperto | Finestre di raccolta (anche traslate per cultivar) mai oltre 144 h per la mensa e mai prima di 108 h per l'olio: maturazione «nera»/«precoce» irraggiungibile con DEC-046; SS non ottenibile dalla raccolta propria |
| MIG-DISC-23 | Balance `packaging` / `logistics` | aperto | Liquido di governo, volumi dei formati olive/patè e del fusto, limiti di carico per pallet o mezzo non definiti: peso lordo su netto sgocciolato + tare, nessun limite applicato (`docs/M05_Verifica_Tare.md`) |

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
| 2026-11-30 | M01 fondamenta motore 3.5.22 | MIG-001…004, 011, 024, 049; FC-0001, FC-0003…0006 | migrazione 0030, `packages/simulation/src/v3522/`, `packages/database/src/services/v3522/`, estensione `scheduleEvent`, worker `WORKER_ENGINE`; 2 file di test; vedi commit di sessione | typecheck OK; vitest 461/462 + ripetizione 3/3 → 462/462 | DEC-011…015; MIG-DISC-07…10 | M02 (su autorizzazione) |
| 2026-11-30 | M02 Design System, shell e onboarding | OE-001, 039–044; FC-0003, 0009, 0118, 0226–0233 | migrazione 0031, `apps/api/src/routes-v3522.ts`, `database/src/services/v3522/shell.ts`, `apps/web/src/{ui,routes,features}`, `scripts/m02/`, 3 file test web + `m02-shell-v3522.test.ts`; vedi commit di sessione | typecheck OK; vitest 489/489; e2e 53/53; 25 screenshot | DEC-016…018; asset mancanti; mockup assenti | M03 (su autorizzazione) |
| 2026-11-30 | M03-S01/S02 Agricoltura, prima tranche | OE-002, 010–014; FC-0008, 0010–0012, 0016, 0020–0022, 0026, 0028, 0122–0124, 0150–0163, 0354–0356, 0389 | migrazione 0032, `simulation/v3522/land.ts`, `database/services/v3522/{land,agronomy}.ts`, `routes-v3522.ts`, `apps/web/src/features/pages/land/`, `scripts/m03/`, `docs/M03_Proposte_Agricole.md`, 3 file test; vedi commit di sessione | typecheck OK; vitest 527/527; e2e 58/58; 20 screenshot | DEC-019…023; P0-01/02/26 e null DEC-009 bloccanti; proposte da approvare | S03 (su autorizzazione) |
| 2026-11-30 | Recepimento DEC-012 / MIG-DISC-07 / P0-02 (M02 onboarding + M03 irrigazione) | OE-012, 041; FC-0008, 0009, 0230, 0389 | Balance e Master 3.5.22.1 (+ `docs/balance-history/`), migrazione 0033, `simulation/v3522/land.ts`, `database/services/v3522/{land,irrigation,agronomy,company}.ts`, `routes-v3522.ts`, web StarterPage/Uliveti/PlotFolder, `tests/integration/m03-starter-irrigation-v3522.test.ts`, `scripts/m03/starter-imbalance.ts`; vedi commit di sessione | typecheck OK; vitest 553/553; `m00:validate` OK; e2e browser non rieseguiti | DEC-024…027; DEC-012, MIG-DISC-07/09, P0-02 risolti | M03-S03 (su autorizzazione) |
| 2026-11-30 | M03-S03/S04/S05 | OE-013, 014, 015, 045–052; FC-0389 e righe agricole | migrazione 0034, `simulation/v3522/{agri-ops,agri-bio}.ts`, `database/services/v3522/{agri-assets,agri-ops,agri-season}.ts`, rotte, `apps/web/src/features/pages/land/AgriOps.tsx`, script `scripts/m03/{parity-reference.py,import-climate.ts,e2e-agri.py}`, `docs/M03_Recupero_Calibrazioni.md`; vedi commit di sessione | typecheck OK; vitest 585/585; parità 19/19; e2e 32/32; 26 screenshot | DEC-024…027 approvate; DEC-028…035 e MIG-DISC-13…16 registrate; P0-26 implementato | M03-S06 (su autorizzazione) |
| 2026-11-30 | M03-S06/S07/S08 | OE-053, 054, 055, 056, 057, 095, 097; FC-0007, 0014, 0027, 0030, 0034, 0047, 0116, 0252–0260, 0346, 0347, 0350 | Balance/Master 3.5.22.2, migrazione 0035, `agri-planning.ts`, `AgriPlanning.tsx`, simulazione 5 annate, proposte CT/fitopatie/clima; commit `60d95be`, `797093e` + chiusura | vitest completo (vedi evidenza), typecheck OK, m00:validate OK, e2e S08 32/32, regressione S05 32/32 | DEC-028…031, 033, 035 approvate; DEC-034 provvisoria; DEC-032 in attesa; P0-26 chiuso; MIG-DISC-17/18 nuove | Fermo a fine M03; M04 solo su autorizzazione |
| 2026-12-01 | M04-S01/S02/S03 | OE-003, 016, 017, 018, 019, 020, 021, 022, 058 | Balance/Master 3.5.22.3, migrazione 0036, `industry.ts`, `oil.ts`, `industry-oil.ts`, `routes-industry-v3522.ts`, `IndustryPages.tsx` | vitest 627/627, typecheck OK, m00:validate OK, e2e 36/36, regressione M03 32/32 | P0-03…08 e P0-23 chiusi; DEC-036…045 proposte; MIG-DISC-19/20/21 | Fermo a fine M04-S03; S04 solo su autorizzazione |
| 2026-12-01 | M04-S04/S05/S06 | OE-059…067; FC-0023, 0039, 0040, 0043, 0047–0052, 0054, 0059–0061, 0263–0284, 0391 | migrazione 0037, `pipeline.ts`, `industry-pipeline.ts`, rotte, `IndustryPipeline.tsx`, `scripts/m04/{e2e-pipeline.py,e2e-fixture-pipeline.ts}`, simulazione filiera | vitest 649/649, typecheck OK, web 24/24, m00:validate OK, e2e 38/38, regressioni 36/36 e 32/32 | DEC-036…044 provvisorie del proprietario; DEC-046…054 da approvare; archivi blend/packaging assenti (MIG-DISC-20) | M04-S07 su autorizzazione |
| 2026-12-01 | M04-S07/S08 | OE-069, 070, 072, 073, 098; FC-0053, 0055, 0057, 0110–0112, 0288–0297, 0351, 0362, 0393–0395 | migrazione 0038, `lifecycle.ts`, `industry-lifecycle.ts`, rotte, `IndustryLifecycle.tsx`, `scripts/m04/e2e-lifecycle.py`, riconciliazione e qualità, `docs/M05_Preparazione.md` | vitest 70 file 664/664, typecheck OK, web 24/24, m00:validate OK, e2e 28/28, regressioni 38/38, 36/36, 32/32 | Parametri P0-03…08/P0-23 confermati senza nuova versione; DEC-055…060 da approvare; MIG-DISC-22 | M05 su autorizzazione |
| 2026-12-01 | Consolidamento M04 + M05-S01/S02 | OE-060, OE-004, 068, 071, 079, 080; FC-0039, 0054–0058, 0061, 0067, 0068, 0128–0130, 0285–0287, 0291–0293, 0310–0312, 0361, 0366 | Balance/Master 3.5.22.4 (SAL eliminato), migrazioni 0039–0040, `warehouse.ts`, rotte `/warehouse/*`, `WarehousePages.tsx`, `scripts/m05/e2e-warehouse.py`, `docs/M04_DEC060_MIGDISC22.md`, riconciliazione estesa | Suite completa 72 file / 676 test superati; typecheck ok; m00:validate 3.5.22.4 ok; e2e-warehouse 32/32, e2e-pipeline 38/38 (`docs/test-evidence/2026-12-01_M05.md`) | DEC-041/045/055 approvate, DEC-047 superata, DEC-059 sostituita; DEC-061…068 da approvare | M06 su autorizzazione |
| 2026-12-01 | M05 P0-18/19/20 | OE-022, OE-004, OE-069, OE-080, OE-079; FC vedi evidenze | Balance/Master 3.5.22.5, migrazione 0041, `packaging.ts`, ciclo/resi in `warehouse.ts`, `PackagingJob.tsx`, `scripts/m05/verify-tares.ts`, `docs/M05_Verifica_Tare.md` | Suite completa 73 file / 688 test superati; typecheck ok; m00:validate 3.5.22.5 ok; e2e 48/48, 36/36, 38/38, 28/28 (`docs/test-evidence/2026-12-01_M05_P0.md`) | P0-18, P0-19, P0-20 approvati e chiusi; DEC-065 superata da DEC-071; DEC-069…072 e MIG-DISC-23 da approvare | M06 su autorizzazione |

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
| DEC-011 | 2026-11-30 | (superata da DEC-028) Offset come [Δinizio, Δfine] | Master §2 | Sostituita | Semantica recuperata dalla fonte originale |
| DEC-012 | 2026-11-30 | Terreno starter gratuito: 10 ha, età iniziale T 15 / I 5 / S 5 anni, liquidità 250.000 € invariata; SKU esistenti compatibili (concessione dal registro per Arbequina S e Koroneiki S, MIG-DISC-07) | Master §3, UX OE-041; approvazione del proprietario | Approvata e implementata | Balance 3.5.22.1; migrazione 0033; test m03-starter-irrigation |
| DEC-013 | 2026-11-30 | Ranghi di priorità degli eventi v3.5.22 (output < completamenti < pagamenti < aggiornamenti < chiusura < apertura < vacanza < partenze); barriere solo chiusura/apertura annata | Master §2 | Scelta implementativa, da confermare | `EVENT_ORDER_V3522`; vacanza collocata dopo l'apertura (non specificato) |
| DEC-014 | 2026-11-30 | Prenotazioni di cassa v3.5.22 solo su liquidità propria: il fido legacy non è usato, quello v3.5.22 arriva con M08 | Master §13; regola «nessun fallback legacy» | Applicata | Nessun credito disponibile nel motore 3.5.22 fino a M08 |
| DEC-015 | 2026-11-30 | Aziende 3.5.22 senza regione legacy (`headquarters_region_id` nullable, obbligatoria per mondi legacy via trigger); sedi su distretti in M04 | Migrazione 0030 | Applicata | Vincolo legacy invariato per i mondi legacy |
| DEC-016 | 2026-11-30 | Con `API_ENGINE=3.5.22` si registrano solo le rotte 3.5.22; il web decide shell/legacy da `health.engine` | Migration_Master; MIG-048 | Scelta implementativa, da confermare | Nessun mescolamento legacy/3.5.22 |
| DEC-017 | 2026-11-30 | Lo starter è registrato una sola volta (trigger DB) ma il terreno non è assegnato: `starter_land_status = choice_recorded_land_blocked` | Master §3; DEC-012; richiesta M02 | Applicata (blocco richiesto dal proprietario) | Sblocco in M03 dopo approvazione età iniziale/Arbequina |
| DEC-018 | 2026-11-30 | Dashboard/shell leggibili appena scelto lo starter (il tutorial gira sulla dashboard reale); mutazioni di dominio restano bloccate | UX OE-042 | Scelta implementativa, da confermare | `requireOnboarded` = azienda + starter |
| DEC-019 | 2026-11-30 | Conteggio storico del prezzo marginale = acquisti personali storici dello SKU prima dell'acquisto corrente | Master §3 (formulazione da confermare) | Da confermare | `land_sku_counters` monotono; nessun azzeramento |
| DEC-020 | 2026-11-30 | Saturazione S = ettari controllati dopo l'acquisto / area nominale del distretto (può superare 1); cap aziendale `land.company_area_cap`; `direct_crop_cap` «non valutabile» finché non esiste il raccolto | Master §3; Balance `land` | Da confermare | Ordine lock: azienda → registro distretto → contatore SKU |
| DEC-021 | 2026-11-30 | Commissione fondiaria capitalizzata nel conto 1500 insieme al terreno | Master §3 | Da confermare | Una sola volta, nello stesso commit dell'acquisto |
| DEC-022 | 2026-11-30 | Età biologica derivata (età d'acquisto + stagioni trascorse); `age_health_risk` letto come [età_da, moltiplicatore]; stato agronomico persistito senza riscritture | Balance `agriculture.biology` | Da confermare | Nessun valore numerico nel codice |
| DEC-023 | 2026-11-30 | Mappa distretti schematica (il Balance non ha coordinate); IsoMap legacy non riusata | Balance; UX OE-010 | Da confermare | Nessuna coordinata inventata |
| DEC-024 | 2026-11-30 | Valorizzazione patrimoniale della concessione starter: costo storico nullo, nessuna scrittura di ledger (conto 1500 a 0); valore di riferimento (ha × prezzo base SKU) solo informativo e assente per Arbequina S/Koroneiki S | Master §3 (concessione gratuita); regola «ledger a partita coerente» | Approvata 2026-11-30 | Alternativa: capitalizzare a valore di riferimento con contropartita di apporto (richiede decisione e un valore per le S) |
| DEC-025 | 2026-11-30 | Installazione irrigua: costo (ha × `capex_eur_ha`) prenotato sulla liquidità propria all'avvio e addebitato al completamento (1510 / 1000); un impianto per terreno; nessuna compressione della durata | Master §4; P0-02 | Approvata 2026-11-30 | Ammortamento e manutenzione non implementati (nessun parametro inventato) |
| DEC-026 | 2026-11-30 | Rilascio normativo come `meta.version` 3.5.22.1 (stesso percorso file); 3.5.22 archiviato in `docs/balance-history/` e resta leggibile in sola lettura per i mondi già registrati (nessuna opzione starter, installazione irrigua non disponibile); lo snapshot 3.5.22 non è mai sovrascritto | Regola di immutabilità M00 | Approvata 2026-11-30 | Mondi su 3.5.22 passano alla nuova versione solo con migrazione esplicita |
| DEC-027 | 2026-11-30 | L'assegnazione starter avviene nella stessa transazione di `recordStarterChoice` (unicità per azienda: PK + indice parziale); lo stato legacy `choice_recorded_land_blocked` si completa ripetendo la stessa scelta | DEC-017 | Approvata 2026-11-30 | Nessuna duplicazione possibile (test concorrenti e vincoli DB) |
| DEC-028 | 2026-11-30 | Offset: (fioritura, raccolta) in ore reali; raccolta traslata dell'offset raccolta e troncata a [0,168]; finestre operative con i pesi del simulatore (CO02_A 0,5f; CO02_B/CO03 f; CO04 0,7f+0,3r; FT_1 0,5f; FT_2/3 0,5r; CO01 e trinciature fisse), costanti in `RECOVERED_OFFSET_WEIGHTS`; sei fasi biologiche non traslate | agri_jobs.py, calendario_lavorazioni.csv | Approvata dal proprietario 2026-11-30; recepita nel Balance 3.5.22.2 (fasi biologiche non traslate: verificato, nessuna fonte le trasla) | Proposta: riportare i pesi nel Balance (3.5.22.2) |
| DEC-029 | 2026-11-30 | Fallimento di un passaggio: bloccati solo i successivi sullo stesso appezzamento e prodotto (dose annua ripartita); indipendenti proseguono; riserve, lock e quota di cassa rilasciati | Richiesta del proprietario (P0-26) | Approvata 2026-11-30 ed estesa per causa (dose; appezzamento: tutti i successivi sul lotto; materiale: passaggi con riserve sugli stessi lotti non più attive); verificata in m03-s06-s08-v3522 | `failPass`/`passDependents` |
| DEC-030 | 2026-11-30 | Fattore di potatura: d=0 corrente, d=1 successivo, d≥2 `missed_year_factors[d−2]` poi floor; senza storia si conta dall'acquisizione + 2 | Master §4 | Approvata 2026-11-30: alternanza biennale conforme alla fonte (0,85/1,25); il conteggio degli anni mancati resta interpretazione documentata | Riproduce l'alternanza biennale del prototipo |
| DEC-031 | 2026-11-30 | Ammortamento a quote costanti capex/vita per annata chiusa dall'annata di acquisto/installazione; manutenzione per annata (`maintenance_asset_fraction` mezzi, `irrigation.maintenance_fraction` impianti) con liquidità o debito fornitori 2000 | Master §5, §16 | Approvata 2026-11-30 | Valore contabile separato dal costo storico |
| DEC-032 | 2026-11-30 | Potatura CT: durata di una squadra equivalente (T) o della potatrice di riferimento (I/S); I/S solo intensità ordinaria (unica parametrizzata) | Master §5 | Approvata 2026-11-30 a condizione che formule, coefficienti e compressione siano conformi alle calibrazioni originali (verifica sui file originali non ancora rieseguita) | Nessuna tariffa CT I/S per altre intensità |
| DEC-033 | 2026-11-30 | Raccolta: giornate di squadra intere (ultima pagata), durata sul turno raccolta (16 h); costo capitalizzato nei lotti FRESH_OLIVES per tranche, residuo autorizzato a costo; raccolto in campo «in attesa di conferimento» (S07/M04), qualità decrescente; CT meccanico con portate 0,25/0,75 ha/h (v3.5.21 §5.2: 2 e 6 ha per giornata) | Master §2, §5 | Approvata 2026-11-30 | Nessun deposito fresco; massa conservata |
| DEC-034 | 2026-11-30 | Costi di lavorazione, materiali consumati (costo storico) e acqua a costo diretto 5100; nessuna capitalizzazione nelle colture in corso (1240) | Master §16 | Approvata provvisoriamente 2026-11-30; revisione in M08 | Evita doppi conteggi |
| DEC-035 | 2026-11-30 | Clima: modalità del mondo `none`/`synthetic_test` (solo orologio virtuale, vincolo DB)/`historical` (dataset validato, stesso anno per tutti i distretti); patologie non attive (perdita 0 dichiarata) | Master §4; P0-01 | Approvata 2026-11-30; patologie disattivate come limitazione temporanea (MIG-DISC-14) | I dati sintetici non sono mai presentati come osservati |
| DEC-036 | 2026-12-01 | Ammortamento: edifici 30 annate, serbatoi vita in annate, macchine per uso (capex·work_h/life_work_h); manutenzione automatica serbatoi | `docs/M04_Decisioni_Progettuali.md` | Provvisoria (proprietario) 2026-12-01 | Reversibile, isolata nel codice M04 |
| DEC-037 | 2026-12-01 | Perdita di condizione proporzionale alle ore lavorate rispetto all'uso normale (50% delle ore operative teoriche); manutenzione a chiusura d'annata | `docs/M04_Decisioni_Progettuali.md` | Provvisoria (proprietario) 2026-12-01: uso normale 50% delle ore teoriche, applicata da M04-S04 | Reversibile, isolata nel codice M04 |
| DEC-038 | 2026-12-01 | Silos e inox attivi all'acquisto (nessuna durata d'installazione nel registro) | `docs/M04_Decisioni_Progettuali.md` | Provvisoria (proprietario) 2026-12-01 | Reversibile, isolata nel codice M04 |
| DEC-039 | 2026-12-01 | Revisione solo al livello 10, costo capitalizzato, senza durata | `docs/M04_Decisioni_Progettuali.md` | Provvisoria (proprietario) 2026-12-01 | Reversibile, isolata nel codice M04 |
| DEC-040 | 2026-12-01 | `companies.player_level` = 1 fino a M09 | `docs/M04_Decisioni_Progettuali.md` | Provvisoria (proprietario) 2026-12-01 | Reversibile, isolata nel codice M04 |
| DEC-041 | 2026-12-01 | Ampliamento un livello per volta, cassa prenotata e pagata al completamento; magazzino attivo in OE-059 (M04-S04); predisposizione interrata con l'ampliamento della produzione | `docs/M04_Decisioni_Progettuali.md` | Approvata dal proprietario 2026-12-01 | Reversibile, isolata nel codice M04 |
| DEC-042 | 2026-12-01 | Blend in serbatoio vuoto; conservazione inox ordinaria; servizio capitalizzato | `docs/M04_Decisioni_Progettuali.md` | Provvisoria (proprietario) 2026-12-01 | Reversibile, isolata nel codice M04 |
| DEC-043 | 2026-12-01 | Affitto: canone anticipato a ogni annata, debito fornitori se manca cassa, disdetta a produzione vuota, deposito restituito | `docs/M04_Decisioni_Progettuali.md` | Provvisoria (proprietario) 2026-12-01 | Reversibile, isolata nel codice M04 |
| DEC-044 | 2026-12-01 | Conti 1300 depositi cauzionali e 5200 canoni | `docs/M04_Decisioni_Progettuali.md` | Provvisoria (proprietario) 2026-12-01 | Reversibile, isolata nel codice M04 |
| DEC-045 | 2026-12-01 | Confezionamento: preventivo completo, autorizzazione bloccata da M05 e tara pending | `docs/M04_Decisioni_Progettuali.md` | Approvata dal proprietario 2026-12-01 (blocco fino a scorte packaging e tare) | Reversibile, isolata nel codice M04 |
| DEC-046 | 2026-12-01 | Maturazione alla raccolta dalla finestra `mature_h` [108,144]: verde/precoce, invaiata/ottimale, nera/tardiva | `docs/M04_Decisioni_Progettuali.md` | Interpretazione, da approvare | Reversibile, isolata nel codice M04 |
| DEC-047 | 2026-12-01 | Costruzione: tranche SAL a 0/30/70% dei lavori, terreno nella prima, durata = max `*_new_h`, sospensione per cassa insufficiente | `docs/M04_Decisioni_Progettuali.md` | Superata 2026-12-01: SAL eliminato (Balance/Master 3.5.22.4) | Reversibile, isolata nel codice M04 |
| DEC-048 | 2026-12-01 | Coda: capienza d'uscita prenotata al conferimento, rifiuto atomico senza capienza; un lavoro per famiglia e sede | `docs/M04_Decisioni_Progettuali.md` | Interpretazione, da approvare | Reversibile, isolata nel codice M04 |
| DEC-049 | 2026-12-01 | Vasche assegnate per cultivar, calibro e maturazione (prima parziali compatibili); una campagna per vasca per annata | `docs/M04_Decisioni_Progettuali.md` | Interpretazione, da approvare | Reversibile, isolata nel codice M04 |
| DEC-050 | 2026-12-01 | Crivellatura: costo CR + lavaggio/selezione `mensa.wash_selection_eur_kg` | `docs/M04_Decisioni_Progettuali.md` | Interpretazione, da approvare | Reversibile, isolata nel codice M04 |
| DEC-051 | 2026-12-01 | Secondarie: uscita nella stessa vasca, percorsi da `recipe_paths`, olio dagli inox al costo storico | `docs/M04_Decisioni_Progettuali.md` | Interpretazione, da approvare | Reversibile, isolata nel codice M04 |
| DEC-052 | 2026-12-01 | Californiana: WIP non commerciabile; CF→ST preventivabile, autorizzazione bloccata fino a M05 | `docs/M04_Decisioni_Progettuali.md` | Interpretazione, da approvare | Reversibile, isolata nel codice M04 |
| DEC-053 | 2026-12-01 | Molitura: resa per maturazione limitata a [0,08; 0,28], 0,916 kg/L, filtro 0,04 €/L facoltativo, lotto con salute, attesa e condizione frantoio | `docs/M04_Decisioni_Progettuali.md` | Interpretazione, da approvare | Reversibile, isolata nel codice M04 |
| DEC-054 | 2026-12-01 | Travaso solo tra serbatoi dello stesso tipo, 0,01 €/kg o €/L capitalizzato, istantanea di qualità invariata; fusti/IBC con M05 | `docs/M04_Decisioni_Progettuali.md` | Interpretazione, da approvare | Reversibile, isolata nel codice M04 |
| DEC-055 | 2026-12-01 | Lavoro oltre la vita residua: esclusione delle macchine che non concludono, altrimenti divisione del lavoro (sicurezza del WIP) | `docs/M04_Decisioni_Progettuali.md` | Approvata dal proprietario 2026-12-01 (nessuna perdita di massa, costi, output) | Reversibile, isolata nel codice M04 |
| DEC-056 | 2026-12-01 | Fine vita: ore strutturali limitate alla vita (macchine), età in annate inclusa quella d'acquisto (serbatoi); asset in sede senza produrre | `docs/M04_Decisioni_Progettuali.md` | Interpretazione, da approvare | Reversibile, isolata nel codice M04 |
| DEC-057 | 2026-12-01 | Dismissione solo a fine vita, serbatoi vuoti, residuo a costo una volta, rottamazione 0 | `docs/M04_Decisioni_Progettuali.md` | Interpretazione, da approvare | Reversibile, isolata nel codice M04 |
| DEC-058 | 2026-12-01 | Sostituzione: prezzo tecnico al livello senza premio, contatore storico invariato, 24 h reali, diritto monouso | `docs/M04_Decisioni_Progettuali.md` | Interpretazione, da approvare | Reversibile, isolata nel codice M04 |
| DEC-059 | 2026-12-01 | Magazzino prima di M05: posti pallet dal Balance, occupazione 0 dichiarata, prenotazioni atomiche per sede | `docs/M04_Decisioni_Progettuali.md` | Sostituita 2026-12-01 dall'inventario fisico effettivo (M05) | Reversibile, isolata nel codice M04 |
| DEC-060 | 2026-12-01 | Decadimento fresco prosegue in vasca fino all'avvio della campagna (causa della Q 42,96) | `docs/M04_Decisioni_Progettuali.md` | Analizzata: implementazione conforme alla regola del proprietario; testo per il Master proposto | Reversibile, isolata nel codice M04 |
| DEC-061 | 2026-12-01 | Credito e minimi fornitore pending: liquidità propria prenotata all'ordine, pagamento alla consegna, nessun minimo | `docs/M05_Decisioni_Progettuali.md` | Interpretazione, da approvare | Reversibile, isolata nel codice M05 |
| DEC-062 | 2026-12-01 | Packaging: prezzo base × fascia fornitore come costo a destino; nessun costo di tratta senza matrice | `docs/M05_Decisioni_Progettuali.md` | Interpretazione, da approvare | Reversibile, isolata nel codice M05 |
| DEC-063 | 2026-12-01 | Sconto packaging per SKU sull'ordine (nodi del registro), mai cumulato; nessuno sconto per fusti e IBC | `docs/M05_Decisioni_Progettuali.md` | Interpretazione, da approvare | Reversibile, isolata nel codice M05 |
| DEC-064 | 2026-12-01 | Posti pallet per SKU (ceil), prenotazione del solo aumento all'ordine, occupazione alla consegna; fusti e IBC fuori dal magazzino | `docs/M05_Decisioni_Progettuali.md` | Interpretazione, da approvare | Reversibile, isolata nel codice M05 |
| DEC-065 | 2026-12-01 | Fusti e IBC individuali: riempimento diretto, contenitore intero, FIFO, costo intero nel lotto; riuso P0-19, reso P0-20 | `docs/M05_Decisioni_Progettuali.md` | Superata 2026-12-01 per il costo del contenitore da DEC-071 (riuso con P0-19) | Reversibile, isolata nel codice M05 |
| DEC-066 | 2026-12-01 | Stati merci: disponibile, riservato, in lavorazione, in transito (ordini non ancora lotti) | `docs/M05_Decisioni_Progettuali.md` | Interpretazione, da approvare | Reversibile, isolata nel codice M05 |
| DEC-067 | 2026-12-01 | Scadenze mensa: sconto per mese iniziato oltre soglia, scadenza blocca l'uso, scarto contabile manuale una volta | `docs/M05_Decisioni_Progettuali.md` | Interpretazione, da approvare | Reversibile, isolata nel codice M05 |
| DEC-068 | 2026-12-01 | Distinta IM/CF con costo storico FIFO dalle scorte reali; autorizzazione ancora bloccata da P0-18 | `docs/M05_Decisioni_Progettuali.md` | Interpretazione, da approvare; autorizzazione sbloccata dalla 3.5.22.5 (P0-18) | Reversibile, isolata nel codice M05 |
| DEC-069 | 2026-12-01 | Reso automatico: obblighi dal contratto M06, proprietà invariata, slot giovedì 20:00 UTC, trasporto a nostro carico bloccato da P0-09 | `docs/M05_Decisioni_Progettuali.md` | Interpretazione, da approvare | Reversibile, isolata nel codice M05 |
| DEC-070 | 2026-12-01 | Olio confezionato: dark_bottle/tin/drum_ibc; mensa: chiavi di format_expiry_month per formato e referenza, limite più breve | `docs/M05_Decisioni_Progettuali.md` | Interpretazione, da approvare | Reversibile, isolata nel codice M05 |
| DEC-071 | 2026-12-01 | Contenitore riutilizzabile: quota d'uso = acquisto / 10 usi di riferimento + pulizia del ciclo, residuo al contenitore | `docs/M05_Decisioni_Progettuali.md` | Interpretazione, da approvare | Reversibile, isolata nel codice M05 |
| DEC-072 | 2026-12-01 | Confezionamento: una linea per famiglia con coda, confezioni intere, posti netti per lotto, contenitore svuotato = sporco | `docs/M05_Decisioni_Progettuali.md` | Interpretazione, da approvare | Reversibile, isolata nel codice M05 |
