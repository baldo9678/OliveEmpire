# Classificazione dei test legacy (M01, 2026-11-30)

I 378 test legacy (44 file) sono stati eseguiti senza modifiche e restano verdi. Verificano il motore `legacy`, che continua a servire i mondi con `engine_version = 'legacy'`. **Nessuno attesta la conformità alla v3.5.22.** Nessun test è stato modificato per farlo passare; nessuno è stato rimosso.

Categorie:
- **I — Infrastruttura conservata**: verificano primitive riusate anche dal motore 3.5.22 (ledger, scheduler, idempotenza, auth/scope). Valgono come regressione per entrambi i motori.
- **M — Misto**: contengono sia invarianti generali sia regole legacy. Le parti generali sono ricoperte da test v3.5.22 dedicati; le parti normative valgono solo per i mondi legacy.
- **L — Normativo legacy**: regole v3.x superate dal Master v3.5.22. Restano finché esistono mondi legacy; la rimozione è una decisione REMOVE successiva, dopo la sostituzione del modulo.

| File | Cat. | Motivo | Copertura v3.5.22 corrispondente |
|---|---|---|---|
| tests/integration/ledger.test.ts | I | partita doppia, trigger di quadratura/immutabilità, riconciliazione | `postEntry`/`reconcile` riusati in `m01-engine-v3522` |
| tests/integration/scheduler.test.ts | I | ordine logico, lease, retry, dead-letter, barriere, recupero arretrati | `m01-engine-v3522` (annate e job), `m01a-safeguards` (isolamento) |
| tests/integration/api-company.test.ts | M | auth, cookie, scope e idempotenza HTTP (I); capitale e azienda iniziale legacy (L) | `m01a-safeguards` (idempotenza), `m01-engine-v3522` (liquidità iniziale v3.5.22) |
| tests/unit/ledger-pricing.test.ts | M | regole di registrazione (I); piano dei conti e hash del catalogo legacy (L) | `m01-engine-v3522` |
| tests/unit/clock.test.ts | M | epoch lunedì UTC, formula dell'annata, DST (I); 604.800 s e fasi legacy (L) | `m01-engine-v3522` (unit) |
| tests/integration/demo-advance.test.ts | M | requeue di eventi orfani (I); upgrade catalogo legacy e NPC (L) | `m01a-safeguards` |
| tests/integration/overdraft.test.ts | L | fido legacy (v3.5.3 §5); fido v3.5.22 in M08 | — (M08) |
| tests/integration/finance.test.ts, tests/unit/finance.test.ts | L | credito, imposte e rating legacy | — (M08) |
| tests/integration/starter-kit.test.ts | L | dotazione starter legacy (pool, magazzino) | `m01-engine-v3522` (solo liquidità; terreno bloccato DEC-012) |
| tests/integration/tutorial.test.ts | L | tutorial legacy | — (M02) |
| tests/integration/farm.test.ts, farm-equipment.test.ts, growers.test.ts, farmers-v351.test.ts | L | agricoltura e fornitori legacy | — (M03, M06) |
| tests/unit/agriculture.test.ts, dosing.test.ts | L | agronomia e dosi legacy | — (M03) |
| tests/integration/industry.test.ts, machines.test.ts, packing-lines.test.ts, table-olives-v31.test.ts | L | industria, linee S/M/L/XL, mensa legacy | — (M04) |
| tests/unit/industry.test.ts, machines.test.ts, packing-formats.test.ts, table-olives-economics.test.ts | L | idem | — (M04, M05) |
| tests/integration/commerce.test.ts, tests/unit/commerce.test.ts | L | commerciale legacy | — (M07) |
| tests/integration/catalog-v3.test.ts, breadth.test.ts | L | catalogo v3.0/v3.5.3 | — |
| tests/integration/v351-m1a.test.ts, v353-c1…c4, v353-m2, v353-m4, v355-d1, v355-d2 | L | release intermedie v3.5.1–v3.5.5 (non da implementare) | — |
| tests/unit/startup-sim.test.ts, v352-gate.test.ts, v353-acceptance.test.ts, v353-lifecycle.test.ts, v353-logistics.test.ts, v355-catalog.test.ts | L | simulazioni e gate delle release intermedie | — |

Nuovi test v3.5.22 (M00, M01-a, M01): `tests/unit/m00-balance.test.ts`, `tests/unit/m01a-guards.test.ts`, `tests/unit/m01-engine-v3522.test.ts`, `tests/integration/m00-balance-version.test.ts`, `tests/integration/m01a-safeguards.test.ts`, `tests/integration/m01-engine-v3522.test.ts`.

Nota ambientale: `demo-advance.test.ts` supera il timeout di 30 s su 2 vCPU (34–37 s) e passa con `--testTimeout=180000`; asserzioni invariate (MIG-DISC-06).
