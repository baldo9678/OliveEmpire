# Olive Empire

Simulatore imprenditoriale multiplayer persistente della filiera olivicola mediterranea.
Specifica autorevole: `Olive_Empire_Manuale_Claude_v1.2.md` (progetto "olive empire").
Migrazione in corso alla v3.5.22: fonti normative `docs/Olive_Empire_Master_v3.5.22.md` e `docs/Olive_Empire_Balance_v3.5.22.json`; stato persistente in [`docs/Implementation_Status.md`](docs/Implementation_Status.md).
Storico dello sviluppo legacy (fino a v3.5.5 D2, non normativo): [`archive/legacy/Legacy_PROJECT_STATUS.md`](archive/legacy/Legacy_PROJECT_STATUS.md).

## Architettura (manuale §19)

Monolite modulare in TypeScript, monorepo pnpm.

| Cartella | Contenuto |
|---|---|
| `apps/api` | Fastify: auth, comandi idempotenti, query, WebSocket (outbox) |
| `apps/worker` | Scheduler persistente a eventi discreti (annate, poi tick, NPC, mercati) |
| `apps/web` | React + PixiJS (mappa isometrica), Vite |
| `apps/demo` | Demo a turni locale: PostgreSQL incorporato, tempo che avanza a comando |
| `packages/simulation` | Motore di dominio puro: clock, denaro (Decimal.js), regole contabili, preventivi |
| `packages/balance` | Catalogo di bilanciamento versionato (valori B/I del manuale) |
| `packages/database` | Migrazioni SQL, seed deterministico, servizi transazionali |
| `packages/shared` | Schemi Zod, DTO, codici errore, unità |
| `tests/` | Unit e integrazione su PostgreSQL reale |
| `infrastructure/` | Dockerfile, Nginx |

## Demo a turni (per provare il gioco)

Richiede solo Node ≥ 22 e pnpm (`corepack enable`): il database è incluso.

```bash
pnpm install
pnpm demo          # http://localhost:4000 — il tempo avanza con la barra in alto
pnpm demo:reset    # ricomincia da zero
```

Istruzioni complete: [`DEMO.md`](DEMO.md).

## Avvio rapido con Docker

```bash
docker compose up --build
# frontend su http://localhost:8080
```

## Avvio in sviluppo (senza Docker)

Richiede Node ≥ 22, pnpm 10, PostgreSQL 16.

```bash
cp .env.example .env              # adattare DATABASE_URL e SESSION_SECRET
pnpm install
pnpm db:migrate                   # applica packages/database/migrations/*.sql
pnpm db:seed                      # catalogo corrente (2.0.0) + mondo "Mediterraneo I" (idempotente)
pnpm dev:api                      # http://localhost:4000
pnpm dev:worker                   # scheduler
pnpm dev:web                      # http://localhost:5173 (proxy /api → 4000)
```

`pnpm db:reset` ricrea lo schema (solo sviluppo, vietato in produzione). Quando cambia la versione del catalogo (oggi 2.0.0) l'API rifiuta di avviarsi su un mondo creato con il catalogo precedente: in sviluppo eseguire `pnpm db:reset && pnpm db:seed`.

## QA visiva (ambiente isolato)

```bash
createdb olive_qa   # database dedicato, viene azzerato
ALLOW_VIRTUAL_CLOCK=true npx tsx tests/qa/visual-server.mts   # API su :4000 con scenario in raccolta
pnpm dev:web   # login: qa@example.test (agricoltura, base) o frantoio@example.test (stabilimento, commerciale, premium) o conserviera@example.test (linea mensa completa e BIO, Puglia), password-sicura-123
```

Il clock virtuale è consentito solo qui e nei test; API e worker reali usano sempre l'ora di sistema.

## Test

```bash
# Il database indicato da TEST_DATABASE_URL viene AZZERATO a ogni file di test.
pnpm test               # unit + integrazione
pnpm test:unit
pnpm test:integration
pnpm typecheck
```

## Regole operative

- Tempo autorevole UTC del server; un'annata = 168 h reali dall'epoch del mondo (lunedì 00:00 UTC).
- Importi sempre stringhe decimali / `NUMERIC`, mai float.
- Ogni comando mutante richiede l'header `Idempotency-Key`.
- Ogni modifica ai parametri di `packages/balance` richiede una nuova `BALANCE_VERSION`: il seed rifiuta un catalogo modificato con la stessa versione.
- Il clock virtuale accelerato esiste solo nei test e nella QA isolata (`ALLOW_VIRTUAL_CLOCK` è vietato in produzione).
- API e worker non partono se un mondo attivo usa una versione di bilanciamento diversa da quella del codice: in sviluppo `pnpm db:reset && pnpm db:seed`.


Per pubblicare la demo su un sito con indirizzo fisso (Render + Neon, gratuiti) vedi `HOSTING.md`.
