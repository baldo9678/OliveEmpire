# Olive Empire — Development Roadmap v1.0

Piano proposto per Claude Code, derivato dalle fonti v3.5.22. Non è un elenco di funzionalità già implementate. Ogni modulo possiede gli OE-ID indicati; dipendenze trasversali non duplicano route o componenti.

## Metodo e prerequisiti

Prima di ogni sessione leggere CLAUDE.md e Handoff; selezionare una slice, non un intero modulo se troppo grande. Le tranche di immagini sotto sono gruppi di consultazione, non un obbligo di caricarle tutte. Aprire una o due per volta; massimo quattro per slice salvo motivo. Il codice e i test si salvano nel repository. Le dipendenze incrociate si risolvono con primitive e contratti minimi anticipati: nessun ciclo obbligatorio di completamento. Finanza/ledger, inventario, progressione, guardie e account hanno fondamenta in M01; i moduli completi seguono. Per funzionalità dipendenti non implementate usare blocco esplicito e test isolati, poi integrazione reale. Non introdurre servizi fittizi dichiarati operativi.

## Moduli e criteri di uscita

### M00 — Ricognizione repository e contratto
- Dipendenze: —.
- Master: §§ 1, 18.
- Perimetro: Inventariare codice, asset, versioni, migrazioni e test; verificare hash e schema dei registri; distinguere prototipo esistente e codice riusabile.
- Criteri di uscita: Nessuna riscrittura automatica; baseline riproducibile, conflitti documentati.
- Stato iniziale: da verificare nel repository; nessuna implementazione attestata.
- Nessun mockup dedicato obbligatorio; consultare riferimenti specifici solo per test/audit.

Filtrare Functional_Coverage.csv per capitolo e OE-ID; aggiungere le righe backend e cross-domain pertinenti. Non considerare le righe UX sufficienti a coprire tutte le regole.

### M01 — Fondazioni server, tempo, ledger, inventario e account minimo
- Dipendenze: M00.
- Master: §§ 1, 2, 13, 17, 18.
- Perimetro: Schema dati, auth/scope, balance loader versionato, UTC/tick, job/outbox, ledger, riserve, idempotenza, clock testabile, starter transazionale e guardie account di base. Preparare servizi di credito/XP come dipendenze senza inventare formule.
- Criteri di uscita: Replay tick e retry senza duplicazioni; quantità non negative; accessi tra aziende negati; snapshot e patch validati.
- Stato iniziale: da verificare nel repository; nessuna implementazione attestata.
- Nessun mockup dedicato obbligatorio; consultare riferimenti specifici solo per test/audit.

Filtrare Functional_Coverage.csv per capitolo e OE-ID; aggiungere le righe backend e cross-domain pertinenti. Non considerare le righe UX sufficienti a coprire tutte le regole.

### M02 — Design System, shell e onboarding
- Dipendenze: M01.
- Master: §§ 2, 3, 14, 17, 18.
- Perimetro: Token e 26 componenti, nove root e profilo, routing/guardie, dashboard base e notifiche, onboarding con starter unico, tutorial e shell responsive. Le sezioni non sviluppate mostrano stato esplicito, non false operazioni.
- Criteri di uscita: Route/parent/back/refresh/permessi; starter una volta; nessun bottone finto; layout responsive.
- Stato iniziale: da verificare nel repository; nessuna implementazione attestata.

Tranche di consultazione mockup (proprietà primaria):

- M02-S01: OE-001 Dashboard; OE-039 Login e registrazione; OE-040 Creazione azienda.
- M02-S02: OE-041 Scelta primo distretto e cultivar; OE-042 Tutorial interattivo; OE-043 Dashboard mobile.
- M02-S03: OE-044 Navigazione mobile.

Filtrare Functional_Coverage.csv per capitolo e OE-ID; aggiungere le righe backend e cross-domain pertinenti. Non considerare le righe UX sufficienti a coprire tutte le regole.

### M03 — Agricoltura
- Dipendenze: M01, M02.
- Master: §§ 3, 4, 5, 9, 16, 17.
- Perimetro: Distretti e catalogo, acquisto/rinnovo, biologia, clima, irrigazione, fitosanità, attrezzature e CT, passaggi sequenziali, potatura, raccolta e conferimento. Integrare materiali NPC via contratto M06; Premium e ciclo vita con M10.
- Criteri di uscita: Massa e acqua; nessun CT irriguo; pioggia non ferma lavori; passaggi distinti e lock; raccolta senza deposito fresco; clima sintetico solo test.
- Stato iniziale: da verificare nel repository; nessuna implementazione attestata.

Tranche di consultazione mockup (proprietà primaria):

- M03-S01: OE-002 Uliveti; OE-010 Mappa dei distretti; OE-011 Acquisto terreni.
- M03-S02: OE-012 Cartella agronomica; OE-013 Trattamenti cumulativi; OE-014 Parco macchine agricolo.
- M03-S03: OE-015 Raccolta; OE-045 Gestione operativa mobile; OE-046 Installazione impianto irriguo.
- M03-S04: OE-047 Politica irrigua e budget; OE-048 Clima e bilancio idrico distrettuale; OE-049 Configurazione potatura selettiva.
- M03-S05: OE-050 Potatura meccanica su chioma bassa; OE-051 Diagnostica fitosanitaria; OE-052 Acquisto concimi e fitofarmaci.
- M03-S06: OE-053 Preventivo mezzi propri o contoterzista; OE-054 Agenda dei passaggi agricoli; OE-055 Storico agronomico e calibri.
- M03-S07: OE-056 Rinnovo uliveto intensivo; OE-057 Conferimento raccolto proprio; OE-095 Calendario avanzato Premium.
- M03-S08: OE-097 Mobile — irrigazione e trattamenti.

Filtrare Functional_Coverage.csv per capitolo e OE-ID; aggiungere le righe backend e cross-domain pertinenti. Non considerare le righe UX sufficienti a coprire tutte le regole.

### M04 — Immobili, industria, olio e ricette
- Dipendenze: M01, M02; M03 (conferimento); primitive stock M01, integrazione M05.
- Master: §§ 6, 7, 8, 16.
- Perimetro: Tre edifici, acquisto/affitto/SAL, layout e slot, macchine e upgrade, coda fresca, silos neutri, maturazione, ricette, CA/ST, inox, chimica, blend, confezionamento, usura e sostituzione. Usare primitive stock/ledger M01, finanza finalizzata M08.
- Criteri di uscita: Capacità reale e slot; conservazione massa; CA non vendibile prima ST; blend/aging deterministici; sostituzione monouso; nessun reset arbitrario.
- Stato iniziale: da verificare nel repository; nessuna implementazione attestata.

Tranche di consultazione mockup (proprietà primaria):

- M04-S01: OE-003 Stabilimenti; OE-016 Acquisto e ampliamento stabilimenti; OE-017 Layout interno stabilimento.
- M04-S02: OE-018 Acquisto e upgrade macchinari; OE-019 Silos e maturazione; OE-020 Cisterne e conservazione.
- M04-S03: OE-021 Laboratorio blend; OE-022 Configurazione confezionamento; OE-058 Affitto complesso industriale.
- M04-S04: OE-059 Ampliamento indipendente del magazzino; OE-060 Costruzione nuova sede e SAL; OE-061 Coda automatica olive fresche.
- M04-S05: OE-062 Esito crivellatura e smistamento; OE-063 Avvio cumulativo maturazione; OE-064 Catena trasformazioni secondarie.
- M04-S06: OE-065 Pipeline Californiana e sterilizzazione; OE-066 Analisi chimica lotto olio; OE-067 Travaso sfuso da silo o inox.
- M04-S07: OE-069 Dettaglio distinta base pallet; OE-070 Blocco produzione per spazio insufficiente; OE-072 Manutenzione automatica e fine vita.
- M04-S08: OE-073 Sostituzione asset a fine vita; OE-098 Mobile — produzione e saturazione.

Filtrare Functional_Coverage.csv per capitolo e OE-ID; aggiungere le righe backend e cross-domain pertinenti. Non considerare le righe UX sufficienti a coprire tutte le regole.

### M05 — Magazzino, contenitori e logistica
- Dipendenze: M01, M02; integrazione M04.
- Master: §§ 7, 8, 9, 10.
- Perimetro: Magazzino condiviso, slot e riserve, FEFO/FIFO, packaging e pallet, sfuso e contenitori esterni, transito e resi; API inventario di base disponibili da M01 prima dell’industria. Integrare preventivi trasporto con M06.
- Criteri di uscita: Nessuna doppia disponibilità; WIP e transito non vendibili; conteggio fisico coerente; resi unici; distanza mancante blocca quote dipendenti.
- Stato iniziale: da verificare nel repository; nessuna implementazione attestata.

Tranche di consultazione mockup (proprietà primaria):

- M05-S01: OE-004 Magazzino; OE-068 Acquisto packaging e sconti volume; OE-071 Scadenze e declassamento lotti.
- M05-S02: OE-079 Spedizioni e merce in transito; OE-080 Reso contenitori vuoti.

Filtrare Functional_Coverage.csv per capitolo e OE-ID; aggiungere le righe backend e cross-domain pertinenti. Non considerare le righe UX sufficienti a coprire tutte le regole.

### M06 — Mercato NPC, P2P e aste
- Dipendenze: M01, M02, M05; integrazione M03/M04.
- Master: §§ 9, 11, 13.
- Perimetro: Offerta NPC e prezzi, fornitori, acquisizione materiali e fresco locale, P2P con scelta manuale e acquisti parziali, aste asset e riserve denaro, spedizione e fee; integrazione credito fornitori M08.
- Criteri di uscita: No matching automatico; race su acquisti/rilanci; rilascio vincoli; snapshot prezzo, quantità e freight; seed mancanti non inventati.
- Stato iniziale: da verificare nel repository; nessuna implementazione attestata.

Tranche di consultazione mockup (proprietà primaria):

- M06-S01: OE-005 Mercato; OE-023 Marketplace P2P; OE-024 Aste degli asset.
- M06-S02: OE-074 Acquisto olive NPC in campagna; OE-075 Pubblica inserzione P2P; OE-076 Conferma acquisto parziale P2P.
- M06-S03: OE-077 Pubblicazione asta asset; OE-078 Rilancio asta e liquidità vincolata; OE-099 Mobile — acquisto marketplace.

Filtrare Functional_Coverage.csv per capitolo e OE-ID; aggiungere le righe backend e cross-domain pertinenti. Non considerare le righe UX sufficienti a coprire tutte le regole.

### M07 — Commerciale, CRM, B2B e retail
- Dipendenze: M01, M02, M04, M05, M06.
- Master: §§ 9, 10.
- Perimetro: Catalogo compatibile, CRM deduplicato, pool, campagne, agenti, fiere, certificazioni, offerte B2B, priorità/reallocation e auto dispatch; centro vendita diretto con trasferimento manuale e incasso una volta.
- Criteri di uscita: Nessuna produzione forzata; ordini compatibili e integralmente coperti; no stock retail prelevato per B2B; stockout non riordina automaticamente.
- Stato iniziale: da verificare nel repository; nessuna implementazione attestata.

Tranche di consultazione mockup (proprietà primaria):

- M07-S01: OE-006 Commerciale; OE-025 Catalogo commerciale; OE-026 Campagne marketing.
- M07-S02: OE-027 CRM e agenti; OE-028 Commesse B2B e priorità; OE-029 Centro vendita diretta.
- M07-S03: OE-082 Fiere e scelta stand; OE-083 Certificazioni BIO e DOP; OE-084 Certificazioni commerciali astratte.
- M07-S04: OE-085 Accettazione offerta B2B; OE-086 Trasferimento stock al centro vendita; OE-087 Incasso vendita diretta e stockout.

Filtrare Functional_Coverage.csv per capitolo e OE-ID; aggiungere le righe backend e cross-domain pertinenti. Non considerare le righe UX sufficienti a coprire tutte le regole.

### M08 — Finanza, credito, fiscalità e default
- Dipendenze: M01; integrazione M03–M07.
- Master: §§ 13.
- Perimetro: PN, collateral, rating statico prototipo se normalizzazione assente, mutui/strumentale, fido, rate, crediti fornitori, forecast, imposte e ristrutturazione. Servizi necessari agli acquisti vanno realizzati prima delle slice dipendenti.
- Criteri di uscita: Ledger riconciliato; cap include fido concesso; rate annuali e scadenze server; no leasing/factoring; nessuna anticipazione su invenduto.
- Stato iniziale: da verificare nel repository; nessuna implementazione attestata.

Tranche di consultazione mockup (proprietà primaria):

- M08-S01: OE-007 Finanza; OE-030 Richiesta finanziamenti e fido; OE-031 Bilancio aziendale.
- M08-S02: OE-081 Credito fornitori e scadenze; OE-088 Piano ammortamento finanziamento; OE-089 Previsione liquidità e fido.
- M08-S03: OE-090 Insolvenza e piano di rientro.

Filtrare Functional_Coverage.csv per capitolo e OE-ID; aggiungere le righe backend e cross-domain pertinenti. Non considerare le righe UX sufficienti a coprire tutte le regole.

### M09 — Ricerca, management e progressione
- Dipendenze: M01, M02, M03–M08.
- Master: §§ 14, 15.
- Perimetro: Ricerca e livelli, pagamento per annata, attivazione/retrofit, manager e mitigazioni, HQ, XP da VA realizzato, premi e achievement. Integrare guardie livelli fin dall’avvio dei domini dipendenti.
- Criteri di uscita: Nessun beneficio prematuro; bonus nei soli bucket ammessi; premi unici; XP una volta; gate coerenti.
- Stato iniziale: da verificare nel repository; nessuna implementazione attestata.

Tranche di consultazione mockup (proprietà primaria):

- M09-S01: OE-008 Ricerca & Sviluppo; OE-032 Management; OE-033 Albero delle tecnologie. — implementata 2026-12-07 (vedi `Implementation_Status.md`).
- M09-S02: OE-037 Progressione e achievement; OE-091 Assunzione manager e convenienza; OE-092 Avvio ricerca e pagamento per annata. — implementata 2026-12-08 (3.5.22.11; achievement non attivi).

Filtrare Functional_Coverage.csv per capitolo e OE-ID; aggiungere le righe backend e cross-domain pertinenti. Non considerare le righe UX sufficienti a coprire tutte le regole.

### M10 — Consorzi
- Dipendenze: M01, M05–M09.
- Master: §§ 12.
- Perimetro: Adesione e board, fondo e donazioni, aste di commesse, garanzia, contributi e consegna integrale, fallimento e rilascio stock, specialisti/licenze con slot e durata.
- Criteri di uscita: Un solo consorzio; garanzia piena; no consegna parziale; fallimento senza doppio addebito; slot e scadenze corretti.
- Stato iniziale: da verificare nel repository; nessuna implementazione attestata.

Tranche di consultazione mockup (proprietà primaria):

- M10-S01: OE-009 Consorzio; OE-034 Aste consortili; OE-035 Conferimento commesse consortili. — implementata 2026-12-08 (generazione delle commesse bloccata da P0-12/P0-24/P0-09; vedi `Implementation_Status.md`).
- M10-S02: OE-036 Licenze e specialisti; OE-093 Fondo consortile e donazione; OE-094 Commessa consortile fallita. — implementata 2026-12-08 (3.5.22.12; OE-036 in consultazione, aste bloccate dalla decisione M10 n. 7; votazione straordinaria non attivabile fino all'approvazione delle regole di voto).
- M10-S03: OE-100 Mobile — commessa consortile e garanzia.

Filtrare Functional_Coverage.csv per capitolo e OE-ID; aggiungere le righe backend e cross-domain pertinenti. Non considerare le righe UX sufficienti a coprire tutte le regole.

### M11 — Account, Premium, vacanza e inattività
- Dipendenze: M01–M10.
- Master: §§ 17.
- Perimetro: Profilo, abbonamento, pianificazione avanzata con integrazione OE-095, guardie vacanza, congelamento per azienda, rientro e writeoff alimentari, eliminazione inattivi rispettando controparti.
- Criteri di uscita: Congelamento completo e isolamento; rientro senza duplicazioni; non alterare diritti terzi; no P2W.
- Stato iniziale: da verificare nel repository; nessuna implementazione attestata.

Tranche di consultazione mockup (proprietà primaria):

- M11-S01: OE-038 Profilo e modalità vacanza; OE-096 Rientro dalla modalità vacanza. — implementata parzialmente 2026-12-08 (3.5.22.13): profilo, sessioni, piano Base, inattività senza avvisi né eliminazione, vacanza in lettura con guardie e anteprima del rientro; attivazione e rientro bloccati finché il congelamento per azienda non è approvato. Nella stessa sessione: votazione straordinaria attiva, piano da saturazione del fido, fattibilità delle commesse.
- M11-S02: completamento dell'account — implementata 2026-12-08 (3.5.22.14, migrazione 0060): vacanza reale con sospensione dei soli eventi interni e terzi alle scadenze originali, budget in ore reali, rientro anticipato e automatico con esito OE-096, avvisi d'inattività, Premium amministrativo di test con programmazione delle annate successive (OE-095), conversione automatica del piano da saturazione dopo 24 h. Eliminazione per inattività non attiva (liquidazione pending, proposta in `docs/M11_S02_Decisioni_e_Proposte.md` §5). M12 preparato in `docs/M12_Preparazione.md`, non avviato.

Filtrare Functional_Coverage.csv per capitolo e OE-ID; aggiungere le righe backend e cross-domain pertinenti. Non considerare le righe UX sufficienti a coprire tutte le regole.

### M12 — Integrazione, responsive, audit e playtesting
- Dipendenze: M00–M11.
- Master: §§ 18.
- Perimetro: Audit di tutti gli OE-ID a gruppi, percorsi e copertura inversa FC, e2e desktop/mobile, test multiplayer, simulazione 260 annate e strategie del Master; misure economiche senza imporre pari redditività. Completare gate P0 prima del pubblico.
- Criteri di uscita: Evidenze riproducibili, nessuna lacuna critica, parametri approvati, nessun test dichiarato senza esecuzione.
- Stato iniziale: da verificare nel repository; nessuna implementazione attestata.
- Nessun mockup dedicato obbligatorio; consultare riferimenti specifici solo per test/audit.
- M12-A01: consolidamento normativo — completata 2026-12-08 (sola analisi): `docs/M12_A01_Registro_Decisioni.md`, `docs/M12_A01_Parametri_Pending.md`, `docs/M12_A01_Liquidazione.md`, `docs/M12_A01_Piano_Bilanciamento.md`.
- M12-A02: alpha sandbox locale con pannello temporale — completata 2026-12-08 (`pnpm alpha`, `docs/M12_A02_Alpha.md`); ciclo di vendita ancora bloccato da P0-12, canale dei confezionati e P0-09.
- M12-B01: audit funzionale, playtesting e sblocco del ciclo produttivo — completata 2026-12-14 (`docs/M12_B01_Audit_Playtest.md`): raccolta mensa con finestre e anteprima per calibro, conferimento interno, mercato NPC P0-12 solo alpha; sbocchi dei trasformati da mensa e dei confezionati in attesa delle decisioni DEC-244…249.
- M12-B02: correzione del mercato NPC, sbocchi industriali e collaudo economico — completata 2026-12-14 (`docs/M12_B02_Report.md`).
- M12-B03: calibrazione P0-12, commercializzazione dei prodotti finiti e collaudo economico — completata 2026-12-14 (`docs/M12_B03_Report.md`); decisioni aperte in `docs/M12_B03_Decisioni.md`.
- M12-B04: ciclo commerciale, logistica e calibrazione economica avanzata — completata 2026-12-14 (`docs/M12_B04_Report.md`).
- M12-B05-A: documento deliberativo — completata 2026-12-14 (`docs/M12_B05A_Deliberazioni.md`).
- M12-B05-B: attuazione delle deliberazioni approvate — completata 2026-12-14 (`docs/M12_B05B_Report.md`).
- M12-B06: chiusura delle lacune commerciali, industriali e logistiche — completata 2026-12-14 (`docs/M12_B06_Report.md`).
- M12-B07: A deliberazione (completata, 4ed2a35); B attuazione N1, N1-bis, N3, N4, N5, N6, N8, N9, N10 in sandbox `b07_v1` (completata, `docs/M12_B07B_Report.md`).
- M12-B08: completata 2026-12-15 (`docs/M12_B08_Report.md`): CA confermata, reputazione senza qualità, recesso 3.5.22.15, N11 isolato in decisioni, pacchetto P0-09 su GitHub Actions, collaudo multiplayer ed economico, audit M13, mockup, classificazione decisioni.
- M12-B09: completata 2026-12-15 (`docs/M12_B09_Report.md`): agenti N11-A, fiere N11-F, trasferimenti T1, rischio E1; P0-09 su ramo `p0-09-calcolo` (artifact non ancora prodotti); registro P1 e indice mockup.
- M12-B10: completata 2026-12-15 (`docs/M12_B10_Report.md`): gare, capacità commerciale, commissioni, regioni amministrative (3.5.22.16), distributori (ricognizione), P0-09 corretto, collaudo browser dei percorsi B09, checklist della seconda demo.
- M13 (proposta): `docs/M12_B08_Audit_M13.md` §5.
- M12-B06 (proposta): decisioni N1–N12, soddisfazione/retention, penalità, e-commerce, contratti GDO/PL, matrice P0-09 interdistrettuale, collaudo multiplayer.
- M12-B03 (proposta): calibrazione P0-12 dello squilibrio, C_ref e acquisizione M07 per i confezionati, decisioni aperte.

Filtrare Functional_Coverage.csv per capitolo e OE-ID; aggiungere le righe backend e cross-domain pertinenti. Non considerare le righe UX sufficienti a coprire tutte le regole.

## Gate di lancio pubblico

I seguenti 26 punti sono riportati da `Balance.meta.pending_notes`. Non sostituire i valori mancanti con valori inventati. Gli elementi possono includere politiche o implementazioni da completare, non soltanto campi null. Il prototipo resta possibile con azioni dipendenti bloccate. Ogni risoluzione richiede approvazione, versione del Balance se pertinente e test.

- `agriculture.climate.historical_daily_data` — Observed/reanalysis climate not fetched; synthetic seed usable in tests only.
- `agriculture.irrigation.installation_h` — Installation time not agreed.
- `industry.pack_process_time_share` — Split fixed mass vs time-linked costs pending.
- `industry.transfer_process_eur` — Direct bulk transfer cost pending; no CF/IM used.
- `industry.silo.underground_preparation_eur_m2` — Predisposition separate cost not set.
- `industry.wear.upgrade_wear_recovery` — Partial structural recovery approved; fraction not agreed.
- `industry.wear.revision_cost` — Revision recovery and cost not agreed; cannot use unlimited revision.
- `industry.wear.replacement_install_h` — Replacement delay unresolved; use explicit validated value before enabling.
- `logistics.distance_matrix_km` — 48x48 fixed validated distance matrix absent; no invented route costs.
- `research.center_area_m2` — Research center space unresolved.
- `research.retrofit_prices` — Physical activation costs other than IN incremental percentages missing.
- `market.npc_offer_seed_required` — Finite supply and aggregate market D0/O calibration pending.
- `market.supplier_credit_cap` — Supplier ceiling formula to validate.
- `market.supplier_minimum_by_sku` — Minima not yet defined.
- `commercial.customer_size_distribution` — Distribution of small/medium/large demand and segment calibration pending.
- `commercial.b2b_aggregation_min_window_h` — Window for aggregating sub-pallet demand pending.
- `commercial.retail.rental_site_permission` — Optional retail building on rental complex not decided.
- `packaging.tare_kg_by_format` — Gross load and weight validation pending.
- `packaging.container_cleaning_eur` — Cleaning/return price not decided.
- `clock.empty_return_utc_hour` — Thursday evening exact hour pending.
- `finance.rating_function_normalization` — Exact normalized sub-score functions not approved; keep rating static in prototype until calibrated.
- `market.contract_quote_expiry_h` — Quote TTL not set; backend validates current state at commit regardless.
- `industry.wear.revision_life_recovery` — Recovery fraction not approved; disable structural revision until validated.
- `consortium.contract_deadline_rules` — Deadline by product/season and exceptional board succession need explicit validated rules.
- `progression.p2p_anti_wash` — Benchmark and abuse threshold need calibration.
- `agriculture.cumulative_scheduler` — Prototype scheduler must be updated for multi-product sequential passes; master is authoritative.

## Test e rilascio

Per ogni slice: test unitari sulle formule, test transazionali (retry, concorrenza, riserve, autorizzazioni), integrazione API, UI/route e responsive ove pertinente. Conservare comandi ed esiti. Prima del pubblico: suite Master §18, validazione schema e migrazioni, stress integrato 260 annate, strategie agricoltura mensa/olio, frantoio, salato, confezionatore, distribuzione, integrata olio/mensa con politiche prudente/equilibrata/aggressiva/stressata; misurare VA/capitale circolante, rotazione, effort, redditività marginale e saturazione. Test multiplayer su consorzi, prezzi globali, nuovi ingressi in server maturo. Validazione dei dati climatici e logistici reali; seed sintetici non equivalgono a validazione empirica. Audit dei 100 mockup e asset per codice. Nessun lancio pubblico con P0 aperti.

## Prompt per riprendere una sessione

> Leggi CLAUDE.md e la sezione Handoff in docs/Implementation_Status.md. Individua la prima slice non completata con dipendenze disponibili in docs/Development_Roadmap.md. Consulta solo fonti, righe e mockup pertinenti. Verifica prima il repository esistente, implementa la slice, esegui i test e aggiorna lo stato con evidenze e prossima azione. Non cambiare regole o parametri senza approvazione.
