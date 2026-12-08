# Migration Roadmap — legacy v3.5.5 D2 → v3.5.22

Data: 2026-11-30 · Stato: **proposta**. Complementa `Development_Roadmap.md` (sequenza M00–M12) indicando, per ogni modulo, cosa si recupera dal codice esistente. Nessuna versione intermedia viene implementata. Righe di dettaglio: `Migration_Matrix.csv`.

## Principi
- Un modulo alla volta, per slice verticali; il codice legacy resta attivo solo per i mondi `legacy` finché la slice sostitutiva non è testata.
- Nessun doppio motore sulla stessa entità: i mondi v3.5.22 usano solo i nuovi servizi (filtro `engine_version`).
- Loader unico del Balance JSON; vietate nuove costanti economiche in TS.
- Migrazioni SQL solo additive (≥ 0029). Test di invariante legacy preservati; test normativi sostituiti con riferimento al paragrafo del Master.

## Gate G0 — approvazioni (stato al 2026-11-30)
1. Piano e classificazioni della matrice: **approvati**.
2. Strategia dati: **A approvata** (nuovo mondo isolato; nessuna conversione dei salvataggi demo).
3. Backup Neon e verifica Render: **in carico al proprietario**, non ancora confermati.
4. Tag di baseline `legacy-baseline-v3.5.5-D2` su `a479169`: **approvato**, creazione a cura del proprietario.
5. Archiviazione di `PROJECT_STATUS.md` in `archive/legacy/Legacy_PROJECT_STATUS.md`: **eseguita**.

Ordine approvato: M01-a, poi M00 — entrambe completate il 2026-11-30 (`Implementation_Status.md`).

## Sostituzione progressiva del catalogo legacy (M00)
- Due punti d'ingresso separati: `@olive/balance` (catalogo TS legacy, solo mondi `engine_version = 'legacy'`) e `@olive/balance/v3522` (registro JSON, solo mondi `3.5.22`). Nessuno dei due riesporta l'altro; nessun servizio legge entrambi per la stessa entità.
- Censimento: `docs/Balance_Legacy_Consumers.csv` (`pnpm m00:census`): 64 file di produzione (M01 11, M02 3, M03 15, M04 9, M05 3, M06 8, M07 4, M08 5, M09 1, M12 5), 20 test, 3 script.
- Regola per slice: la slice del modulo introduce servizi v3.5.22 che leggono solo `balance().param()/optional()` (o lo snapshot del mondo) e sono registrati per `engine_version = '3.5.22'`; il file legacy corrispondente resta invariato finché serve i mondi legacy. La rimozione del codice legacy è una decisione successiva (REMOVE), dopo verifica delle dipendenze.
- Vietato: copiare valori del JSON in costanti, usare `document` per aggirare i pending, sostituire null con zero, attivare un servizio v3.5.22 su un mondo legacy o viceversa.
- Pending: un'azione che dipende da un percorso in `blockers()` resta non disponibile con motivo esplicito; il lancio pubblico resta bloccato finché i 26 pending sono aperti.

## M00 — Contratto (1 sessione)
- Validatore del Balance v3.5.22: schema Zod, unità, null pending, cardinalità livelli, riferimenti SKU; hash stabile (riuso `stableStringify`).
- Tabelle di mapping documentali: cultivar legacy → chiavi JSON; famiglie linee legacy → famiglie v3.5.22 (solo per lettura/archivio in opzione A).
- Uscita: report di validazione del JSON; nessun parametro inventato; elenco consumer delle costanti legacy (64 file).

## M01 — Fondazioni (3–4 slice)
| Slice | Riuso | Nuovo | Matrice |
|---|---|---|---|
| M01-a Salvaguardie | `migrate.ts`, `resetSchema` | Rimozione upgrade automatico all'avvio; guardia `TEST_DATABASE_URL`; migrazione 0029 `engine_version`; filtro worker | MIG-006, 044, 047, 048 |
| M01-b Balance loader | `balance_versions`, `balanceConfigHash` | `@olive/balance` v3.5.22: loader JSON + accessor tipizzati + snapshot per mondo; legacy esposto come `legacy.*` | MIG-005 |
| M01-c Tempo e scheduler | `clock.ts`, `VirtualClock`, `scheduler.ts`, `recurring.ts` | Compressione unica §2, nuovi tipi evento, ordinamento `(execute_at, priority, id)`, ultimo tick parziale | MIG-003, 004 |
| M01-d Account, ledger, inventario, starter | `auth.ts`, `ledger.ts`, `inventory.ts`, `idempotency.ts`, `outbox.ts`, `context.ts` | Nuove causali (WIP, retail da riscuotere), unità di stoccaggio, inizializzazione mondo v3.5.22, starter dal registro (250.000 €, 10 ha) | MIG-001, 002, 011, 024 |
Uscita: replay tick e retry senza duplicazioni; quantità non negative; accessi tra aziende negati; snapshot validato; test legacy di invariante ancora verdi.

Stato al 2026-11-30: M01-a completata; fondamenta 3.5.22 implementate e testate (`packages/simulation/src/v3522`, `packages/database/src/services/v3522`, migrazione 0030). Aperti: DEC-011 (offset), DEC-012 (età starter), MIG-DISC-07 (starter Arbequina), pending P0-20/P0-26. Riuso: scheduler, ledger (`postEntry`, `reconcile`, trigger), outbox, idempotenza, prenotazioni di cassa, tabelle lotti/movimenti/lineage, auth.

## M02 — Shell e Design System
Riuso: `IsoMap.tsx` (PixiJS), `lib/api.ts`, `lib/live.ts`, `format.ts`, sprite esistenti. Nuovo: router con nove root da `Navigation.json`, 26 componenti, token centralizzati, tutorial riallineato (MIG-007, 008, 045).

## M03 — Agricoltura
Riuso parziale: `orchards`, `crop_states`, `land_plots`, `farm-equipment.ts`, struttura `operations.ts`. Riscrittura: mercato fondiario a SKU (MIG-010), clima/acqua (MIG-013, bloccato da P0-01 per la parte storica), nutrizione (MIG-014), raccolta/potatura (MIG-017), calendario fenologico (MIG-049). Rimozione vivaio (MIG-046).

## M04 — Immobili, industria, olio
Riscrittura prevalente: edifici a livelli (MIG-018), famiglie macchine (MIG-019), silos (MIG-020), blend (MIG-022). Riuso: `production-orders.ts`, `milling-queue.ts`, `lot_lineage`, `lifecycle.ts` (MIG-021, 023).

**Stato 2026-12-01 — M04-S01/S02/S03 implementate** (Balance 3.5.22.3, migrazione 0036): edifici, affitto, layout, macchine, silos, inox, usura, blend e preventivo di confezionamento riscritti in `simulation/v3522/{industry,oil}.ts` e `database/services/v3522/{industry,industry-oil}.ts`. Riusati: `lot_lineage`, `stock_movements`, `inventory_lots`/`storage_locations` (nuovi tipi `inox_tank` e `mensa_silo`), primitive M01 (`reserveLot`, `consumeReservedLot`, `reserveCashV3522`, `scheduleEvent`, `postEntry`), `interpolate` e RNG deterministico legacy. Non riusati, perché incompatibili con il 3.5.22: `production-orders.ts`, `milling-queue.ts` (coda e pipeline, M04-S04+), `lifecycle.ts` legacy (curve di usura diverse). Restano S04–S08.

**Stato 2026-12-01 — M04-S04/S05/S06 implementate** (migrazione 0037): ampliamento del magazzino, costruzione con SAL, coda automatica delle olive fresche dal conferimento M03 (stabilimento proprio), crivellatura e riempimento delle vasche, campagne cumulative, secondarie, Californiana WIP, molitura con generazione del lotto olio, analisi e travaso in `simulation/v3522/pipeline.ts` e `database/services/v3522/industry-pipeline.ts`. `production-orders.ts` e `milling-queue.ts` legacy non riusati (coda e prenotazione di capienza incompatibili). Restano S07–S08 (pallet, sostituzione) e le parti dipendenti da M05 (CF→ST, IM, fusti e IBC).

**Stato 2026-12-01 — M04-S07/S08 implementate** (migrazione 0038): distinta pallet, posti pallet e prenotazione del magazzino unico, fine vita, dismissione e sostituzione con diritto monouso, saturazione della sede (`simulation/v3522/lifecycle.ts`, `database/services/v3522/industry-lifecycle.ts`). M04 completato a livello implementativo; restano dipendenti da M05 confezionamento definitivo, CF→ST, fusti e IBC, occupazione reale del magazzino.

## M05 — Magazzino e logistica
Riuso: `inventory.ts`, `shipments.ts` (arrivo idempotente). Riscrittura packaging (MIG-025) e contenitori (MIG-027). Rimozione autocarro proprio (MIG-026). Bloccati: P0-09, P0-18, P0-19, P0-20.

**Stato 2026-12-01 — M05-S01/S02 implementate nelle parti indipendenti dai quattro P0** (migrazione 0040, `simulation/v3522/warehouse.ts`, `database/services/v3522/warehouse.ts`): inventario fisico per sede, acquisto e stock del packaging con posti pallet effettivi e costo storico FIFO, fusti e IBC individuali con riempimento diretto e storia, scadenze e scarto mensa, transito in ingresso. Bloccati: spedizioni e trasferimenti (P0-09), confezionamento definitivo e peso lordo (P0-18), riuso dei contenitori (P0-19), reso automatico (P0-20). `inventory.ts`/`shipments.ts`/`containers.ts` legacy non riusati (motore v3.5.22 con ubicazioni di sede).

**Stato 2026-12-01 — P0-18, P0-19, P0-20 approvati e recepiti (Balance/Master 3.5.22.5, migrazione 0041)**: confezionamento definitivo IM/CF e Californiana CF→ST (`database/services/v3522/packaging.ts`) con distinta reale FIFO, peso lordo dalle tare approvate (verifica `docs/M05_Verifica_Tare.md`), posti pallet netti, coda per linea e completamento offline idempotente; ciclo dei contenitori pieno → vuoto sporco → in pulizia → disponibile con pulizia una volta per ciclo e quota d'uso; reso automatico ogni giovedì alle 20:00 UTC (CONTAINER_RETURN). Bloccato solo ciò che richiede la matrice delle distanze (P0-09). M06 non avviato.

## M06 — Mercato NPC, P2P, aste
Riscrittura: NPC/fornitori (MIG-028), P2P manuale (MIG-029), aste asset (MIG-030). Riuso: riserve di cassa e stock, idempotenza.

**Stato 2026-12-01 — M06-S01 implementata** (migrazione 0042, `database/services/v3522/{market,freight}.ts`, `simulation/v3522/market.ts`, rotte `/market/*`, OE-005/OE-023/OE-024): P2P a offerte individuali scelte manualmente, senza scadenza, con riserva di merce, cassa e posti, partenza e consegna come eventi persistenti, ricavo alla partenza, contenitori ceduti o a rendere con obbligo di reso. Eseguibile solo il fresco nello stesso distretto (P0-09); nessuna offerta NPC (P0-12); dialoghi OE-075/076 in S02, aste in S03. Decisioni `docs/M06_Decisioni_Progettuali.md`, proposte P0 `docs/M06_Proposte_Parametri.md` (non applicate).

**Stato 2026-12-02 — M06 completato (S02/S03)**: dialoghi OE-075/076/099, OE-074 bloccato da P0-12, aste degli asset (migrazione 0044, `auctions.ts`, AUCTION_CLOSE) per mezzi agricoli e immobili; impianti industriali e terreni bloccati con motivo. Decisioni `docs/M06_S02_S03_Decisioni.md`; preparazione M07 `docs/M07_Preparazione.md`.

**Stato 2026-12-02 — M07-S01 implementata** (Balance/Master 3.5.22.7, migrazioni 0045/0046): Commerciale OE-006, Catalogo OE-025, Campagne OE-026 (preventivo); sottoregistro dei debiti verso fornitori; conti 4950/5950. Decisioni e proposte `docs/M07_S01_Decisioni.md`.

**Stato 2026-12-02 — M07-S02 implementata** (Balance/Master 3.5.22.8, migrazioni 0047–0049): CRM e agenti OE-027, Commesse B2B OE-028, Centro vendita OE-029 (consultabile, costruzione e vendite bloccate); cessione all'asta dei terreni acquistati; riproducibilità del motore (scheduler, rumore dell'olio). Decisioni e proposte `docs/M07_S02_Decisioni.md`.

**Stato 2026-12-07 — M07-S03 implementata** (Balance/Master 3.5.22.9, migrazione 0050): parametri commerciali approvati (P0-15 bacino, P0-16 aggregazione 24 h, P0-17 variante A, MIG-DISC-26 costruzione 12 h, termini d'incasso 0/30/45/60), crediti verso clienti, centro vendita operativo (vendita al tick bloccata da MIG-DISC-27), fiere OE-082 e certificazioni OE-083/084 consultabili con conferme bloccate (MIG-DISC-28…30). Decisioni `docs/M07_S03_Decisioni.md`. S04 e M08 non avviati.

## M07 — Commerciale
Riscrittura CRM/campagne/B2B (MIG-031, 032); retail nuovo (MIG-033); certificazioni adeguate (MIG-034).

## M08 — Finanza
Riuso forte di `finance.ts`, `credit.ts`, `overdraft.ts`, tabelle prestiti e imposte (MIG-035…037). Bloccato in parte da P0-21 (normalizzazione rating).

**Stato 2026-12-07 — M08-S01 implementata** (migrazioni 0051–0052): commissioni di canale separate su 5450 (DEC-124), OE-007 Finanza (liquidità contabile/prenotata/disponibile, credito commerciale e bancario, scadenziario), OE-031 Bilancio (stato patrimoniale, conto economico, rendiconto, indicatori, storico, riconciliazione), istantanee di chiusura d'annata, OE-030 preventivo con conferma bloccata. Riusati: `reconcile` legacy, invarianti d'inventario; censiti rating v1/v3.5.3 e collateral v1 come riferimento. Rating dinamico, patrimonio prudenziale definitivo e DSCR in proposta (`docs/M08_S01_Analisi_e_Proposte.md`). Imposte, previsione OE-089, piano OE-088 e insolvenza OE-090 nelle tranche successive. M09 non avviato.

**Stato 2026-12-07 — M08-S02 implementata** (migrazione 0053): commissioni per competenza (5450/2300), finanziamenti con erogazione al fornitore e piano francese (erogazione reale bloccata), OE-088 piano e rimborso anticipato, OE-089 previsione e fido, riconciliazione del credito fornitori OE-081, imposte d'annata non retroattive, proposte su patrimonio prudenziale, garanzie, rinnovo impianti e normalizzazione del rating (`docs/M08_S02_Proposte.md`). M08-S03 (OE-090) e M09 non avviati.

**Stato 2026-12-07 — M08-S03 implementata** (Balance/Master 3.5.22.10, migrazione 0054): P0-21 chiuso, patrimonio prudenziale operativo (rating, cap, credito fornitori), DSCR prospettico, garanzie sui beni finanziati, finanziamento richiesto nella conferma degli acquisti con erogazione al completamento, stati di crisi e piano di rientro (OE-090), approvazioni `test_fixture` eliminate. Fido, liquidazione e rientro di imposte/fornitori bloccati con discrepanza (MIG-DISC-31…36, `docs/M08_S03_Decisioni_e_Discrepanze.md`). M09 non avviato (`docs/M09_Preparazione.md`).

## M09 — Ricerca, management, progressione
Nuovi: ricerca (MIG-039), persistenza manager/HQ (MIG-040, riuso di `adminCost`), XP su VA (MIG-038).

**Stato 2026-12-07 — M09-S01 implementata** (migrazione 0055, Balance/Master 3.5.22.10 invariati): dominio ricerca (livelli per area, progetti, rate per annata su 5700, pausa e ripresa, completamento una volta, opex del centro alla chiusura, eventi `RD_STEP`/`RD_COMPLETE`), albero delle tecnologie con prerequisiti, consultazione del management (ruoli, livelli, contratti, compatibilità HQ, costo amministrativo indicativo non addebitato); OE-008, OE-033, OE-032. Bloccati con motivo: costruzione del centro (P0-10, quindi nessun avvio di ricerca in produzione), retrofit e benefici operativi (P0-11, classificazione dei costi), assunzioni (M09-S02), XP (decisioni 1–2). Proposte in `docs/M09_S01_Proposte_e_Decisioni.md`. M09-S02 non avviata (al 2026-12-07).

**Stato 2026-12-08 — M09-S02 implementata** (Master/Balance 3.5.22.11, migrazione 0056): centro costruibile (P0-10 chiuso), OE-092, retrofit IN, OE-091 e addebiti di management, XP da VA e premi (OE-037), procedura startup, vita finanziabile a ore, fido nei limiti approvati, vendita dei beni gravati con estinzione contestuale. Sospesi: achievement, retrofit di altre aree, saturazione del fido, basi COO/CMO/CHRO, XP P2P. M10 preparato in `docs/M10_Preparazione.md`, non avviato.

## M10 — Consorzi
Nuovo integrale (MIG-041). Bloccato in parte da P0-24.

**Stato 2026-12-08 — M10-S01 implementata** (migrazione 0057, Master/Balance 3.5.22.11 invariati): costituzione, adesione unica, consiglio, fondo e quote, uscita; aste a sconto con garanzia, conferimenti vincolanti, consegna tutto o niente e fallimento. Generazione delle commesse bloccata (P0-12, P0-24, P0-09), partenza bloccata (P0-09), successione straordinaria pending (P0-24). Consolidamento M09: DEC-182 approvata, XP B2B alla consegna confermata, fido su acqua. Decisioni: `docs/M10_S01_Decisioni_e_Proposte.md`.

**Stato 2026-12-08 — M10-S02 implementata** (Master/Balance 3.5.22.12, migrazione 0058): P0-24 approvato (scadenze, mandato, decadenza a 168 h, votazione straordinaria entro 48 h con regole di voto pending), saturazione del fido all'80% (termini del piano pending), rientro dagli incassi consortili, donazioni OE-093, esito OE-094, OE-036 in consultazione. Decisioni: `docs/M10_S02_Decisioni_e_Proposte.md`. M10-S03 e M11 non avviati (`docs/M11_Preparazione.md`).

**Stato 2026-12-08 — M11-S01 implementata parzialmente** (Master/Balance 3.5.22.13, 3.5.22.12 archiviata, migrazione 0059): DEC-203 approvata e votazione straordinaria attiva con voto segreto anche nel database; attività valida = accesso effettivo autenticato (mai polling o automatismi); piano di rientro da saturazione del fido (conversione atomica, durata 4–12 a scelta dell'azienda pending); fattibilità delle commesse in sola lettura (P0-12 e P0-09 restano); OE-038 profilo, sessioni, piano Base, inattività e vacanza in lettura con guardie; OE-096 in anteprima; attivazione della vacanza, avvisi ed eliminazione per inattività bloccati in attesa delle decisioni M11. Mockup OE-001…OE-100 assenti dal repository (manifest `docs/UX_Mockup_Manifest.md`). Decisioni: `docs/M11_S01_Decisioni_e_Proposte.md`.

**Stato 2026-12-08 — M11-S02 completata** (Master/Balance 3.5.22.14, 3.5.22.13 archiviata, migrazione 0060): vacanza attiva (eventi interni sospesi e riprogrammati, obblighi e incassi verso terzi alle scadenze originali, budget 336/672 h, rientro anticipato e automatico, perdita alimentare), consiglieri senza deroghe, avvisi d'inattività 30/60/83, Premium amministrativo di test, piano da saturazione con conversione automatica in 12 annate dopo 24 h. Eliminazione per inattività non attiva (`account.inactive_liquidation_rules` pending). Decisioni: `docs/M11_S02_Decisioni_e_Proposte.md`; preparazione M12: `docs/M12_Preparazione.md`.

**Stato 2026-12-08 — M12-A01 completata** (sola analisi, Master/Balance 3.5.22.14 invariati): registro classificato delle 167 decisioni aperte, liquidazione L-1…L-13, parametri sospesi con registro dei distretti e struttura della matrice P0-09, proposta P0-12, piano di bilanciamento. Nessuna implementazione.

## M11 — Account, Premium, vacanza
Riuso `subscriptions`, calendario premium (MIG-042); nuovo vacanza/inattività (MIG-043).

## M12 — Integrazione
Demo separata dal percorso di produzione, smoke, simulazioni 260 annate, audit mockup (MIG-044, 045). Correzione `HOSTING.md`.

## Rischi trasversali
- Volume di riscrittura del catalogo (64 file) → loader affiancato e migrazione per consumer.
- Parametri pending → azione bloccata, mai zero.
- Test lenti su hardware ridotto (un test integrazione a 34 s contro timeout 30 s) → valutare timeout per-file nella slice M01-a senza alterare asserzioni.
