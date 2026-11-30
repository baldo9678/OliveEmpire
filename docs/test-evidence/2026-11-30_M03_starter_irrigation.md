# Evidenza test — recepimento DEC-012 / MIG-DISC-07 / P0-02 (Balance 3.5.22.1)

Data 2026-11-30 · branch `migration-v3.5.22` · PostgreSQL locale isolato `olive_test` (nessun accesso a Neon/Render).

## Comandi eseguiti
- `TEST_DATABASE_URL=postgres://postgres@localhost:55432/olive_test npx vitest run --testTimeout=180000` → **58 file, 553/553** (output: `2026-11-30_M03_starter_irrigation_vitest-output.txt`).
- `pnpm typecheck` → OK (backend e web).
- `pnpm m00:validate` → Balance 3.5.22.1 valido, pending 25 (P0-02 risolto), report rigenerato.
- `npx tsx scripts/m03/starter-imbalance.ts` → `docs/M03_Squilibri_Dotazioni.md`.

## Copertura nuova (`tests/integration/m03-starter-irrigation-v3522.test.ts`, 25 test)
- 16 combinazioni cultivar/tecnologia (9 T, 5 I, 2 S; Arbequina I e Koroneiki T escluse; catalogo a 100 SKU): per ciascuna 10 ha, età per tecnologia, SKU/tipo, stato iniziale dal Balance, +10 ha nel registro distrettuale, nessun contatore NPC, nessun acquisto, cassa 250.000,00 invariata, nessuna riga di ledger, conto 1500 a 0, valore contabile 0, replay idempotente, primo acquisto successivo con `countBefore = 0`.
- Idempotenza e concorrenza (6 chiamate parallele → un terreno), scelta diversa dopo l'assegnazione rifiutata, combinazioni legacy rifiutate senza effetti, vincoli DB (secondo starter, append-only, niente cancellazione).
- Irrigazione: formula 5/10/25/50 ha → 3/6/15/30 h senza compressione; flusso completo (preventivo, QUOTE_EXPIRED, prenotazione, evento a +6 h esatte, nessun completamento un secondo prima, 1510/1000 bilanciato, prenotazione consumata, replay, doppia installazione rifiutata, scope 404, fondi insufficienti).
- Adeguati (motivo: il terreno starter ora esiste; intento invariato) i test m00/m01/m02/m03 che assumevano starter assente, versione 3.5.22, 26 pending.

## Limiti
- Test browser/e2e e screenshot di StarterPage e del dialogo irriguo non rieseguiti in questa tranche.
- Ammortamento e manutenzione irrigui non implementati; irrigazione operativa bloccata da P0-01.
- Squilibrio tra dotazioni (S ≈ 1,5–2,2× T): segnalato in `docs/M03_Squilibri_Dotazioni.md`, nessun parametro modificato.
- Mockup `references/ux/OE-*.png` assenti: audit visivo non eseguibile.
