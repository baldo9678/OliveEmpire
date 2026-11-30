# Database Migration Plan — Olive Empire v3.5.22

Data: 2026-11-30 · Stato: **proposta, in attesa di approvazione**. Nessuna operazione è stata eseguita sui database esistenti (Neon/Render). Nessun DROP, reset o upgrade.

## 1. Strategia di backup (M-02)

### 1.1 Inventario
| Database | Uso | Versione | Accesso dalla sessione |
|---|---|---|---|
| Neon `oliveempire` (Frankfurt) | Demo ospitata su Render | PostgreSQL 17 (da HOSTING.md) | Nessuno (credenziali non disponibili, per scelta) |
| Docker `olive_dev` | Sviluppo locale | 16 | — |
| `.demo/pg` embedded | Demo locale | 17 (embedded-postgres 17.12) | — |
| `TEST_DATABASE_URL` | Test, **azzerato a ogni file** | qualsiasi | Solo DB isolati |

### 1.2 Procedura proposta (a cura del proprietario, prima di qualsiasi merge o deploy)
1. **Snapshot Neon**: creare un branch Neon `backup-pre-v3522-2026-11-30` dal branch principale (copy-on-write istantaneo, ripristinabile). È il backup primario.
2. **Dump logico** (secondo backup, fuori da Neon): con client **pg_dump 17** (un pg_dump 16 rifiuta un server 17), stringa di connessione **diretta** (no pooling):
   `pg_dump --format=custom --no-owner --file=olive_neon_2026-11-30.dump "$NEON_DIRECT_URL"`
   Conservare il file fuori dal repository (mai committare dump).
3. **Verifica del restore** in un database isolato (Neon branch dedicato o Postgres locale 17):
   `createdb olive_restore_check && pg_restore --no-owner --exit-on-error -d olive_restore_check olive_neon_2026-11-30.dump`
4. **Riconciliazione** sul DB ripristinato: numero tabelle; `SELECT name, checksum FROM schema_migrations` (28 righe, checksum identici); somma dare = somma avere per `journal_lines`; cassa per azienda; conteggio `inventory_lots` e somma `quantity` per unità.
5. Registrare data, dimensione, hash sha256 del dump ed esito in `Implementation_Status.md`.

### 1.3 Drill eseguito in questa sessione
Su PostgreSQL 16 isolato, dopo l'intera suite (schema 0028 popolato dai test): `pg_dump -Fc` (2,4 MB) → `pg_restore --exit-on-error` in `olive_restore`: **OK**, 100 tabelle, impronta md5 dei conteggi per tabella identica sorgente/ripristino, `schema_migrations` = 28. Il drill valida la procedura sullo schema, **non** sostituisce il backup di Neon.

### 1.4 Salvaguardie da introdurre prima della prima migrazione nuova (slice M01)
- Rimuovere `upgradeWorldsToCurrentBalance` dall'avvio di worker e demo (MIG-047); l'upgrade diventa comando amministrativo esplicito.
- Guardia nei test: rifiutare `TEST_DATABASE_URL` con host diverso da localhost/127.0.0.1 o nome DB senza suffisso `_test`.
- Verificare/impostare su Render il branch di deploy = `main` e lasciare `migration-v3.5.22` non collegato.

## 2. Due strategie a confronto (gate dati)

### Opzione A — Nuovo mondo v3.5.22 su database isolato (raccomandata)
- Nuovo database (es. Neon branch/progetto `oliveempire-v3522-dev`, o Postgres locale). Il DB demo esistente resta intatto e leggibile.
- Il codice legacy resta nel repository (tag + storia git); le 28 migrazioni restano immutabili e vengono applicate anche al nuovo DB, seguite da migrazioni additive ≥ 0029.
- Nuovo mondo inizializzato con `balance_versions` = snapshot del JSON v3.5.22 (config jsonb + sha256), `worlds.engine_version = '3.5.22'`.
- Vantaggi: nessun mapping lossy; nessun rischio sui salvataggi; test di accettazione su dati puliti; allineato a «Migration_Master: A consigliato se solo demo».
- Costi: la partita demo esistente non prosegue nel nuovo motore (resta consultabile sul vecchio deploy finché lo si mantiene).
- Esito atteso: è l'unica opzione realistica a breve, perché la base attuale è una demo a turni con clock virtuale, non un mondo pubblico con utenti.

### Opzione B — Migrazione dei salvataggi esistenti
Richiede, oltre al backup:
| Oggetto | Mapping | Difficoltà |
|---|---|---|
| Distretti | ID identici (48) | bassa |
| Terreni e contatori | 420 categorie → 100 SKU, categoria conservata più vicina per età/superficie, parità verso l'inferiore (§3); tecnologie ritirate con storico separato | media |
| Cultivar | `bella_cerignola` → `Cerignola` ecc.; Chemlali/Biancolilla/Lecciana legacy senza equivalente | media |
| Macchinari e linee | 15 famiglie legacy → 11 famiglie × 10 livelli; DO/SV/GR/CA/SS senza corrispondenza diretta | **alta, richiede mapping approvato** |
| Contenitori (fusti DO, PRFV), cassoni, autocarri, vivaio | Vietati in v3.5.22: entità legacy in sola lettura o write-off contabilizzato | alta |
| Ledger, debiti, crediti, costo e lineage lotti | Conservati invariati (storico immutabile) | bassa, ma riconciliazione obbligatoria |
| Job, aste, ordini P2P, prenotazioni conferimento | Destino da definire caso per caso (completare, annullare con storno, congelare) | alta |
Procedura: dry run su copia, riconciliazione cassa / attivo-passivo / stock per unità / riserve / obbligazioni, test di restore e cutover, nessun upgrade globale prima dei test. Stima: almeno un modulo di lavoro dedicato e molte decisioni di design non coperte dal Master.

### Raccomandazione
Opzione **A**. Rivalutare B solo se emergono utenti reali con partite da preservare. Decisione riservata al proprietario.

## 3. Piano tecnico per l'opzione A

1. **0029_engine_version** (additiva): `worlds.engine_version text NOT NULL DEFAULT 'legacy'`; indice su `scheduled_events(world_id)` già presente da verificare. Il worker v3.5.22 elabora solo mondi `3.5.22`; il worker legacy (se ancora in esecuzione) solo `legacy`.
2. **Snapshot del balance**: inserimento in `balance_versions` del JSON v3.5.22 integrale + hash; le funzioni leggono dallo snapshot del mondo, non da costanti.
3. **Nuove tabelle per slice** (additive, mai modifiche a 0001–0028): edifici a livelli, famiglie macchine, silos a blocchi, clienti/CRM, aste, ricerca, manager, consorzi, vacanza. Le tabelle legacy incompatibili restano, non usate dai mondi v3.5.22; rimozione (DROP) solo in una release futura approvata, dopo verifica delle dipendenze.
4. **Seed**: nuovo comando di inizializzazione mondo v3.5.22 separato da `db:seed` legacy; dati sintetici marcati.
5. **Nessun reset** del DB esistente; il nuovo DB riceve migrate completo 0001→0029+.

## 4. Test necessari
- Checksum migrazioni 0001–0028 invariati (il runner fallisce se modificati).
- Migrate completo su DB vuoto + su copia ripristinata del backup.
- Isolamento: un mondo `legacy` e uno `3.5.22` nello stesso DB, due worker → nessun job incrociato.
- Ledger: quadratura a chiusura annata nel nuovo mondo.
- Restore drill ripetuto prima di ogni cutover.

## 5. Rollback
Opzione A: il DB legacy non è toccato; rollback = continuare a usare il deploy legacy. Nuovo DB: ricreabile. Opzione B: ripristino dal branch Neon/dump; nessun rollback parziale.
