# Migration Roadmap — legacy v3.5.5 D2 → v3.5.22

Data: 2026-11-30 · Stato: **proposta**. Complementa `Development_Roadmap.md` (sequenza M00–M12) indicando, per ogni modulo, cosa si recupera dal codice esistente. Nessuna versione intermedia viene implementata. Righe di dettaglio: `Migration_Matrix.csv`.

## Principi
- Un modulo alla volta, per slice verticali; il codice legacy resta attivo solo per i mondi `legacy` finché la slice sostitutiva non è testata.
- Nessun doppio motore sulla stessa entità: i mondi v3.5.22 usano solo i nuovi servizi (filtro `engine_version`).
- Loader unico del Balance JSON; vietate nuove costanti economiche in TS.
- Migrazioni SQL solo additive (≥ 0029). Test di invariante legacy preservati; test normativi sostituiti con riferimento al paragrafo del Master.

## Gate G0 — approvazioni (bloccante)
1. Piano e classificazioni della matrice.
2. Strategia dati: A (nuovo mondo isolato, raccomandata) o B.
3. Backup Neon eseguito e restore verificato (procedura in `Database_Migration_Plan.md` §1.2).
4. Tag di baseline sul commit `a479169` e verifica del branch di deploy Render.
5. Spostamento di `PROJECT_STATUS.md` in `archive/legacy/Legacy_PROJECT_STATUS.md` (riferimento citato da CLAUDE.md, oggi inesistente).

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

## M02 — Shell e Design System
Riuso: `IsoMap.tsx` (PixiJS), `lib/api.ts`, `lib/live.ts`, `format.ts`, sprite esistenti. Nuovo: router con nove root da `Navigation.json`, 26 componenti, token centralizzati, tutorial riallineato (MIG-007, 008, 045).

## M03 — Agricoltura
Riuso parziale: `orchards`, `crop_states`, `land_plots`, `farm-equipment.ts`, struttura `operations.ts`. Riscrittura: mercato fondiario a SKU (MIG-010), clima/acqua (MIG-013, bloccato da P0-01 per la parte storica), nutrizione (MIG-014), raccolta/potatura (MIG-017), calendario fenologico (MIG-049). Rimozione vivaio (MIG-046).

## M04 — Immobili, industria, olio
Riscrittura prevalente: edifici a livelli (MIG-018), famiglie macchine (MIG-019), silos (MIG-020), blend (MIG-022). Riuso: `production-orders.ts`, `milling-queue.ts`, `lot_lineage`, `lifecycle.ts` (MIG-021, 023).

## M05 — Magazzino e logistica
Riuso: `inventory.ts`, `shipments.ts` (arrivo idempotente). Riscrittura packaging (MIG-025) e contenitori (MIG-027). Rimozione autocarro proprio (MIG-026). Bloccati: P0-09, P0-18, P0-19, P0-20.

## M06 — Mercato NPC, P2P, aste
Riscrittura: NPC/fornitori (MIG-028), P2P manuale (MIG-029), aste asset (MIG-030). Riuso: riserve di cassa e stock, idempotenza.

## M07 — Commerciale
Riscrittura CRM/campagne/B2B (MIG-031, 032); retail nuovo (MIG-033); certificazioni adeguate (MIG-034).

## M08 — Finanza
Riuso forte di `finance.ts`, `credit.ts`, `overdraft.ts`, tabelle prestiti e imposte (MIG-035…037). Bloccato in parte da P0-21 (normalizzazione rating).

## M09 — Ricerca, management, progressione
Nuovi: ricerca (MIG-039), persistenza manager/HQ (MIG-040, riuso di `adminCost`), XP su VA (MIG-038).

## M10 — Consorzi
Nuovo integrale (MIG-041). Bloccato in parte da P0-24.

## M11 — Account, Premium, vacanza
Riuso `subscriptions`, calendario premium (MIG-042); nuovo vacanza/inattività (MIG-043).

## M12 — Integrazione
Demo separata dal percorso di produzione, smoke, simulazioni 260 annate, audit mockup (MIG-044, 045). Correzione `HOSTING.md`.

## Rischi trasversali
- Volume di riscrittura del catalogo (64 file) → loader affiancato e migrazione per consumer.
- Parametri pending → azione bloccata, mai zero.
- Test lenti su hardware ridotto (un test integrazione a 34 s contro timeout 30 s) → valutare timeout per-file nella slice M01-a senza alterare asserzioni.
