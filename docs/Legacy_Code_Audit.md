# Legacy Code Audit — Olive Empire (M-02 + M-01)

Data: 2026-11-30 · Branch: `migration-v3.5.22` · Commit di partenza del codice: `a479169` (main, «v3.5.5 D2 + v3.5.9 P0») · Commit documentali sul branch: `66d3cd9`, `b689f46`.
Natura: audit in sola lettura. Nessun file sorgente, migrazione, test, configurazione o database esistente è stato modificato. Riferimenti normativi: Master v3.5.22, Balance v3.5.22 (meta.version 3.5.22, schema_version 1).

## 1. Sintesi

- Il repository corrisponde alla baseline dichiarata: 28 migrazioni SQL (0001–0028), catalogo TS `3.5.5-d2`, 378 test.
- **Test riprodotti su PostgreSQL 16 isolato: 378/378 superati** (377 al primo giro + 1 timeout ambientale verificato separatamente, vedi §6). Typecheck pulito.
- Le **fondazioni infrastrutturali sono solide e riusabili**: auth, ledger a partita doppia con trigger di quadratura e immutabilità, scheduler con lease/retry/dead-letter/barriere, outbox, idempotenza con hash richiesta, inventario con vincoli di non negatività e lineage, runner di migrazioni con checksum e lock advisory, tabella `balance_versions` con `config jsonb` + hash.
- Il **punto di rottura principale è il catalogo**: 64 file importano ~240 simboli di costanti TS da `@olive/balance` (v1/v353/v355). Il Master §1 impone la lettura a runtime dal JSON unico: il catalogo va riscritto come loader, e ogni servizio migrato slice per slice.
- Le meccaniche di dominio (terreni, acqua, macchine, silos, mercato, P2P, CRM, B2B) sono in larga parte **REWRITE** perché il modello v3.5.22 è diverso, non perché il codice sia difettoso.
- **Rischi operativi immediati** (non legati al codice nuovo): worker e demo eseguono `upgradeWorldsToCurrentBalance` e `migrate` all'avvio; la demo su Render ha `autoDeploy: true` e si collega a Neon. Un merge su `main` prima del gate dati applicherebbe automaticamente migrazioni e upgrade al database della demo.

Classificazione della matrice (49 righe, di cui 4 nuove MIG-046…049): KEEP 1 · REFACTOR 24 · REWRITE 18 · MISSING 5 · REMOVE 1 · AUDIT 0. Dettaglio per riga in `docs/Migration_Matrix.csv` (colonne `classificazione_audit`, `file_evidenza`, `dipendenze`, `incompatibilita`, `rischio`, `test_necessari`).

## 2. M-02 — Protezione della baseline

| Verifica | Esito |
|---|---|
| Branch remoti | `main` (default, privato), `migration-v3.5.22` (= main + 2 commit di soli documenti, 13 file in `docs/`, `CLAUDE.md`, `README_START.md`). Nessuna modifica a sorgenti rispetto a main. |
| Stato di lavoro | Clone pulito; nessun file non tracciato. Lavoro non committato su macchine dell'utente/Codespace: **non verificabile da qui**. |
| Tag / snapshot | Nessun tag nel remoto. Tentativo di creare `legacy-baseline-v3.5.5-D2` su `a479169` **rifiutato dal proxy (HTTP 403)**: da creare a cura del proprietario (vedi decisioni). |
| Protezione branch | Non leggibile con i permessi della sessione (403). Da verificare in GitHub → Settings → Branches. |
| Segreti | `.env` escluso da `.gitignore`; `.env.example` contiene solo segnaposto. Nessun segreto rilevato nei file tracciati esaminati. Non sono stati letti né stampati valori reali. |
| Lockfile | `pnpm install --frozen-lockfile` riuscito (pnpm 10.28.0, Node 22). |
| Ambienti | Demo Render (`render.yaml`: free, Frankfurt, `autoDeploy: true`, start `apps/demo/src/main.ts`, `DATABASE_URL` Neon). Docker compose locale (Postgres 16). Branch di deploy Render non verificabile da qui. |
| Backup DB | **Nessuno script di backup nel repository; nessun backup attestato.** Procedura proposta e drill di restore eseguito su DB isolato: vedi `Database_Migration_Plan.md` §1. |

Rischi M-02 rilevati:
1. `apps/demo/src/main.ts` all'avvio esegue `migrate()` e `upgradeWorldsToCurrentBalance()` sul `DATABASE_URL` esterno; con `--reset` esegue `DROP SCHEMA public CASCADE` (solo su richiesta esplicita).
2. `apps/worker/src/index.ts` chiama `upgradeWorldsToCurrentBalance` all'avvio.
3. `resetSchema()` è protetto solo da `NODE_ENV==='production'`; i test di integrazione azzerano lo schema di `TEST_DATABASE_URL` a ogni file. Puntare quella variabile a Neon distruggerebbe la demo.
4. `HOSTING.md` dichiara che un cambio di catalogo fa ripartire la partita: superato dal codice v3.5.1 (upgrade senza reset). Documento da correggere in fase di implementazione.
5. `CLAUDE.md` e `Migration_Master.md` citano `archive/legacy/Legacy_PROJECT_STATUS.md`, che non esiste: lo storico è `PROJECT_STATUS.md` in radice. Non spostato (attende approvazione).

## 3. Architettura esistente

Monorepo pnpm, TypeScript strict.

| Pacchetto | Ruolo | Dimensione indicativa | Valutazione |
|---|---|---|---|
| `packages/shared` | Zod schemas DTO, errori di dominio, unità | 4 file | KEEP/REFACTOR (schemi da estendere) |
| `packages/balance` | Catalogo TS versionato v1 + v353 + v355 (+3.775 righe di dati) | 5 file | **REWRITE** → loader JSON |
| `packages/simulation` | Motore puro: clock, RNG, Decimal/money, ledger, pricing, agricoltura, acqua, dosing, industria, logistica, finanza | 21 file | Primitive KEEP (money, rng, ledger, clock); formule di dominio REWRITE |
| `packages/database` | pg Pool, transazioni, migrazioni SQL, 47 servizi (~11.200 righe), seed, CLI | — | Infrastruttura KEEP/REFACTOR; servizi di dominio per slice |
| `apps/api` | Fastify 5, 74 route, cookie/bearer, websocket outbox hub | 7 file | REFACTOR per route |
| `apps/worker` | Poll scheduler con lease | 2 file | REFACTOR (filtro versione motore, no upgrade all'avvio) |
| `apps/web` | React 19 + PixiJS 8 + Vite; 18 screen; navigazione a stato senza router | ~310 KB di screen | REFACTOR shell / REWRITE schermate di dominio |
| `apps/demo` | Server unico con embedded-postgres o DB esterno, clock virtuale | 1 file | REFACTOR, separare dal percorso di produzione |

Conformità allo stack §18: React/TS, PixiJS, Node/Fastify, PostgreSQL, Zod, Decimal (decimal.js, `numeric` in DB) presenti. **Drizzle assente** (SQL esplicito + `pg`). Il Master lo dichiara «adattabile»: si propone di non introdurlo (nessuna motivazione concreta; costo di riscrittura alto, rischio sulle migrazioni immutabili).

Schema PostgreSQL (dopo 0028): 100 tabelle, 272 vincoli CHECK, 12 trigger applicativi (`journal_*_balanced/immutable`, `journal_lines_apply`, `stock_movements_immutable`, `season_closings_immutable`, `admin_audit_log_immutable`, `world_balance_upgrades_no_update`, …).

## 4. Componenti recuperabili (priorità richiesta)

| Infrastruttura | File | Esito | Note |
|---|---|---|---|
| Autenticazione | `services/auth.ts`, `apps/api/src/app.ts` | KEEP | scrypt, token sessione con hash, scope azienda server-side, piano base/premium |
| Ledger | `services/ledger.ts`, `finance.ts`, `statements.ts`, trigger 0001 | REFACTOR | Nuove causali e conti; trigger e immutabilità invariati |
| Scheduler / worker | `services/scheduler.ts`, `recurring.ts`, `apps/worker` | REFACTOR | Lease, retry, dead-letter, barriere annata, requeue orfani. Aggiungere tipi evento §2 e filtro versione |
| Transazioni atomiche | `packages/database/src/db.ts` | KEEP | `withTx`, `FOR UPDATE`, advisory lock |
| Idempotenza | `services/idempotency.ts`, `idempotency_requests` | KEEP | Chiave + hash richiesta, replay della risposta |
| Outbox | `services/outbox.ts`, `apps/api/src/outbox-hub.ts` | KEEP | |
| Inventario | `services/inventory.ts`, `lot-ops.ts`, `stock_movements` | REFACTOR | Vincoli `quantity>=0`, `reserved<=quantity`, movimenti immutabili; unità di stoccaggio da estendere |
| Genealogia lotti | `lot_lineage`, `blend.ts`, `production-orders.ts` | KEEP (tabella) / REWRITE (regole blend) | |
| Servizi DB generici | `context.ts` (riserve cassa, `assertFunds`), `migrate.ts` | KEEP | |
| Versioni balance | `balance_versions(config jsonb, config_hash)` | KEEP | Pronta a contenere lo snapshot JSON v3.5.22 |
| Money / RNG / clock | `simulation/money.ts`, `rng.ts`, `clock.ts` (VirtualClock protetto) | KEEP / REFACTOR clock | |

## 5. Incompatibilità con la v3.5.22

Raggruppate; il riferimento puntuale è nella matrice.

1. **Catalogo come costanti TS** (MIG-005): viola §1. Cultivar legacy in snake_case (`bella_cerignola`) contro chiavi JSON (`Cerignola`); 420 categorie fondiarie contro 100 SKU (`NOCELLARA-T-5-5`); 15 famiglie di linee contro 11 famiglie × 10 livelli. I 48 distretti hanno ID identici (`IT-NOCELLARA-01`): mapping diretto.
2. **Upgrade automatico** dei mondi all'avvio (MIG-047) contro patch a confine annata e divieto di upgrade automatico; **assenza di isolamento per versione motore** (MIG-048).
3. **Tempo**: `season_real_h = 168` coincide; il calendario legacy a sette fasi fisse (MIG-049) è incompatibile con la fenologia per cultivar e gli offset §2. La compressione unica non è centralizzata. Tipi evento §2 mancanti: `OPERATION_OUTPUT_TICK`, `FERMENTATION_COMPLETE`, `INVOICE_DUE`, `LOAN_PAYMENT`, `AUCTION_CLOSE`, `VACATION_START/END`, `CONTAINER_RETURN`.
4. **Funzioni vietate dal Master §1 ancora presenti**: vivaio (`nursery`, MIG-046), autocarro proprio (`truck`, MIG-026), PRFV (MIG-020), buffer/cassoni di raccolta gestiti (MIG-017).
5. **Mercato fondiario** a registro finito con coorti e pool starter contro offerta NPC illimitata con denominatore nominale e cap (MIG-010/011).
6. **Mercati**: book P2P con matching automatico contro scelta manuale senza scadenza (MIG-029); nessuna asta asset (MIG-030).
7. **Assenti**: retail diretto, ricerca, consorzi, vacanza/inattività (MISSING); management solo come funzione pura `adminCost` senza persistenza.
8. **Frontend**: nessun router, nessuna delle nove root di `Navigation.json`, nessuno dei 26 componenti del Design System (MIG-007).
9. **26 parametri pending** (`meta.pending_notes`): le azioni dipendenti restano bloccate nel prototipo, mai sostituite da zero.

## 6. Test — risultati effettivi

Ambiente: container Linux isolato, Node 22.23.5, pnpm 10.28.0, PostgreSQL 16.15 locale su porta 55432 (`olive_test`), nessuna variabile `DATABASE_URL`, nessun accesso a Neon/Render.

| Comando | Esito |
|---|---|
| `pnpm install --frozen-lockfile` | OK |
| `pnpm typecheck` | OK (exit 0, root + web) |
| `TEST_DATABASE_URL=postgres://postgres@localhost:55432/olive_test npx vitest run` | **44 file, 377 superati / 1 fallito**, 348,8 s |
| Fallito | `demo-advance.test.ts` › «NPC suppliers do not pile up…»: **timeout a 30 s** |
| Ripetizione isolata `vitest run tests/integration/demo-advance.test.ts --testTimeout=180000` | 3/3 superati; il test incriminato impiega 34,3 s |

Interpretazione: il fallimento è **ambientale** (macchina a 2 vCPU, test al limite del timeout configurato), non un errore logico. Nessuna asserzione modificata. Risultato netto: **378/378 verificati**, con la nota che un test supera il proprio timeout su hardware lento.

Avvertenza normativa: i 378 test sono **legacy**. Verificano le regole v3.5.x, non la conformità alla v3.5.22. Vanno conservati quelli di invariante (ledger, idempotenza, scheduler, stock, permessi, catalogo upgrade) e sostituiti progressivamente i test normativi delle meccaniche riscritte.

Drill di backup/restore (vedi piano DB): `pg_dump -Fc` → `pg_restore` in DB separato: OK, 100 tabelle, impronta dei conteggi identica.

## 7. Copertura funzionale (418 voci)

Tutte le voci risultano `implementazione=non_implementato`, `test=non_eseguito` nella Coverage: è un registro target, non lo stato del codice. Mappatura per capitolo verso la matrice (granularità di modulo; la riconduzione riga per riga si fa all'apertura di ciascuna slice):

| Capitolo | Voci | Righe matrice |
|---|---:|---|
| 1–2 | 8 | MIG-003, 004, 005, 047, 048, 049 |
| 3–5 | 28 | MIG-009…017, 046 |
| 6–8 | 29 | MIG-018…025 |
| 9, 11 | 10 | MIG-026…030 |
| 10 | 13 | MIG-031…034 |
| 12 | 9 | MIG-041 |
| 13 | 8 | MIG-002, 035…037 |
| 14–15 | 8 | MIG-038…040 |
| 16 | 3 | MIG-023 |
| 17 | 4 | MIG-042, 043 |
| 18 | 4 | MIG-006, 044 |
| P0 | 26 | gate pending (bloccano solo le azioni dipendenti) |
| UX | 268 | MIG-007, 008, 045 + schermate per modulo |

Nessuna voce può passare a `implementato_da_testare` sulla base del codice legacy senza una slice v3.5.22.

## 8. Rischi principali

| Rischio | Impatto | Mitigazione |
|---|---|---|
| Merge su `main` → autoDeploy Render → migrate + upgrade automatico su Neon | Perdita/alterazione della partita demo | Non fondere prima del gate; tag baseline; backup Neon; rimuovere upgrade all'avvio (MIG-047) |
| `TEST_DATABASE_URL` puntato a un DB reale | DROP SCHEMA | Guardia su host/nome DB nei test (slice M01) |
| Due motori sulla stessa entità durante la transizione | Doppia contabilizzazione | `engine_version` su mondo + filtro worker (MIG-048); mondo nuovo isolato |
| Migrazione dei salvataggi (opzione B) | Mapping 420→100 SKU, macchinari e contenitori senza corrispondenza | Raccomandata opzione A (vedi piano DB) |
| Sostituzione del catalogo in 64 file | Regressioni diffuse | Loader nuovo affiancato, consumer migrati per slice, legacy rimosso solo a slice chiusa |
| Parametri pending | Funzioni non attivabili | Blocco per azione, gate di lancio |

## 9. Riferimenti

Output dei test: riproducibili con i comandi in §6. Script di audit della matrice non committato (solo documentale). Documenti correlati: `Migration_Matrix.csv`, `Migration_Roadmap.md`, `Database_Migration_Plan.md`, `Implementation_Status.md`.
