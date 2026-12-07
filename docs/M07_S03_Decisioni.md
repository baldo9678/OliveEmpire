# M07-S03 — Parametri commerciali approvati (3.5.22.9), fiere e certificazioni

Data: 2026-12-07 · Branch `migration-v3.5.22` · Balance/Master 3.5.22.9 (archiviati 3.5.22.8 immutabili) · pending 13 → 10.

Fonte delle decisioni: «Approvazione parametri commerciali M07» del proprietario (2026-12-07), integrata nel perimetro M07-S03 della roadmap (OE-082 fiere, OE-083 BIO/DOP, OE-084 certificazioni commerciali). Il testo del prompt M07-S03 originale non era disponibile nella sessione: il perimetro adottato è quello della roadmap. M08 non avviato.

## 1. Decisioni del proprietario recepite (3.5.22.9)

| Codice | Decisione | Chiavi Balance | Stato |
|---|---|---|---|
| P0-15 | Tabella completa di `M07_S02_Decisioni.md` §5: bacino unico per distretto, domanda annua finita, taglie deterministiche, nessuna moltiplicazione per numero di aziende, nessun fabbisogno duplicato, nessun riporto del residuo, privati condivisi tra vendita diretta ed e-commerce | `commercial.customer_size_distribution` | approvato, implementato |
| P0-16 | Finestra di aggregazione HoReCa sotto pallet di 24 h reali, con lo scheduler esistente, nel rispetto di priorità, riserve di magazzino e scadenze | `commercial.b2b_aggregation_min_window_h` = 24 | approvato, implementato |
| P0-17 (variante A) | Centro vendita consentito su complessi in affitto: entro capacità fisica e vincoli contrattuali, ammortamento entro la durata residua, residuo a 5950 a fine locazione, nessun rimborso automatico, opex e capacità ordinari | `commercial.retail.rental_site_permission` = true | approvato, implementato |
| MIG-DISC-26 | Costruzione del centro vendita in 12 h reali, senza SAL: prenotazione integrale della liquidità all'avvio, pagamento unico al completamento, capitalizzazione e attivazione al completamento; nessuna nuova compressione temporale | `commercial.retail.build_real_h` = 12 | chiuso, implementato |
| Termini d'incasso | Diretta ed e-commerce immediati; HoReCa 30, grossisti e distributori 45, GDO e private label 60 giorni simulati, convertiti con la regola normativa del motore | `commercial.payment_terms_sim_days` | approvato, implementato |

Versionamento: Balance e Master 3.5.22.9 cumulativi; 3.5.22.8 archiviati in `docs/balance-history/` (Balance sha256 `36e76034…`, Master sha256 `65d02ac4…`) e verificati da `tests/integration/m00-balance-version.test.ts`. Nessun altro coefficiente economico modificato. Master §6: la frase «Centro vendita su complesso locato non deciso» è sostituita dalla policy approvata; §10: taglie, aggregazione, crediti verso clienti e centro vendita.

## 2. Verifica aritmetica di P0-15

I totali non sono costanti: derivano da `commercial.pool_per_district` × `commercial.customer_size_distribution` (clienti interi per resti maggiori) × `commercial.client_needs`. Sono ricalcolati in tre modi indipendenti e concordano:
- funzione pura `districtPoolTotals` (`tests/unit/m07-commercial.test.ts`);
- somma delle righe generate nel DB (`headcount × fabbisogno`, `tests/integration/m07-3529-commercial-v3522.test.ts`);
- script `scripts/m07/p0-15-table.py`, che legge il Balance.

| Tipo | Clienti | P/M/G | Olio L | Olive kg |
|---|---:|---|---:|---:|
| Privato | 20.000 | 12.000/6.000/2.000 | 210.000 | 146.000 |
| Gastronomia | 150 | 75/53/22 | 61.700 | 112.400 |
| Ristorante | 300 | 150/105/45 | 142.500 | 111.000 |
| Bar | 200 | 100/70/30 | 0 | 37.000 |
| Hotel | 75 | 38/26/11 | 105.400 | 61.400 |
| Grossista | 30 | 12/12/6 | 1.260.000 | 960.000 |
| Distributore | 15 | 6/6/3 | 2.160.000 | 1.110.000 |
| GDO | 10 | 3/5/2 | 1.560.000 | 880.000 |
| Private label | 5 | 2/2/1 | 1.600.000 | 1.100.000 |
| **Totale per distretto** | **20.785** | | **7.099.600** | **4.517.800** |

Esempio di controllo (Privato, olio): 12.000×5 + 6.000×15 + 2.000×30 = 210.000 L. Gastronomia: 75×100 + 53×400 + 22×1.500 = 61.700 L. I numeri di clienti P/M/G sommano al bacino del tipo in ogni riga (resti maggiori, es. Gastronomia 52,5 → 53 e 22,5 → 22).

## 3. Decisioni d'implementazione (da approvare)

- **DEC-119 — Rappresentazione del bacino.**
  - Privati in tre righe di coorte (piccolo/medio/grande) con `headcount`.
  - Clienti B2B e HoReCa individuali, con ordinale.
  - Fabbisogno di coorte = fabbisogno unitario × headcount.
  - Generazione per distretto al primo uso (`ensureDistrictPool`), deterministica e idempotente: indice unico seminato; taglie assegnate per permutazione `uniform(seed:distretto:tipo:ordinale)`.
- **DEC-120 — Domanda per annata.**
  - Riga `com_customer_season` piena a ogni annata, senza riporto.
  - Consumo registrato per fonte in `com_demand_consumptions` (unica per fonte, cliente e prodotto), quindi idempotente.
  - Annata di consumo = annata dell'istante dell'evento.
- **DEC-121 — Impegno del fabbisogno all'accettazione B2B.**
  - L'accettazione di un'offerta consuma per intero (`exact`) il fabbisogno annuo del cliente; se non basta → `ACTION_BLOCKED CUSTOMER_NEED_EXHAUSTED`.
  - Due aziende concorrenti non possono impegnare lo stesso fabbisogno: lock (`FOR UPDATE`) sulla riga annuale del cliente.
  - Il canale dell'offerta deve essere ammesso dalla referenza.
- **DEC-122 — Aggregazione (P0-16).**
  - Gruppo = referenza#canale#distretto#Qmin#contratto.
  - Finestra di 24 h reali dal primo ordine, evento `B2B_AGGREGATION_CLOSE`.
  - Alla chiusura, `pallet_ready` o `below_pallet`: nessun arrotondamento, nessuna partenza forzata.
  - La partenza resta bloccata da P0-09.
- **DEC-123 — Conversione dei termini.** Ore reali = giorni simulati × `clock.season_real_h` / `clock.biological_days`, applicata una sola volta; scadenza = istante di fatturazione + termine. Evento `RECEIVABLE_DUE` → incasso 1000/1100, idempotente, anche oltre la chiusura dell'annata e in recupero offline.
- **DEC-124 — Fatturazione B2B alla partenza.** *Risolta il 2026-12-07 (M08-S01): commissioni separate su 5450 all'incasso, vedi `docs/M08_S01_Analisi_e_Proposte.md` §1.*
  - `invoiceB2BOrder` registra ricavo 4200/1100 al valore dell'ordine, COGS 5000/1200 e un credito in `com_receivables`.
  - Le commissioni di canale non sono contabilizzate: la loro registrazione non è stata approvata. Proposta: rettifica del ricavo alla fatturazione.
  - Il gancio è pronto ma non raggiungibile in produzione finché P0-09 blocca la spedizione.
- **DEC-125 — Vendita al tick del centro.**
  - Ogni `clock.market_update_h` consuma la domanda delle coorti dei privati del distretto, condivisa con l'e-commerce.
  - Ricavo e COGS al tick, con incasso su 1110.
  - La riscossione con il clic sposta 1110 → 1000 senza secondo ricavo.
  - Prezzo ed elasticità dal registro; riferimento NPC bloccato (MIG-DISC-27).
- **DEC-126 — Capacità.**
  - Un centro per sede (indice unico su centri in costruzione o attivi).
  - Stock del centro in una ubicazione `retail_center`, con capienza `stock_pallet` del livello convertita in posti (`finishedPlaces`).
  - Trasferimento dal magazzino della sede solo di lotti confezionati reali.
- **DEC-127 — Costi del centro.**
  - Ammortamento lineare 5600/1590 a ogni chiusura d'annata.
  - Vita: in proprietà `property.life_building_annate` (30); in affitto, annate dalla attivazione alla fine contrattuale incluse.
  - Gestione 5100 su cassa, oppure debito di origine `retail_opex` se la cassa non basta.
  - Addebito per annata idempotente (`com_retail_season_charges`).
- **DEC-128 — Fine locazione.**
  - Centro attivo: residuo 1520 → 5950, chiusura, stock riportato al magazzino della sede, nessun rimborso.
  - Centro in costruzione: prenotazione liberata, nessuna capitalizzazione.
- **DEC-129 — Perimetro S03.** Fiere, BIO/DOP e certificazioni astratte sono consultabili con preventivi dal registro. Le conferme sono bloccate con motivo; nessuna spesa senza effetti.

## 4. Discrepanze registrate

- **MIG-DISC-27** — Riferimento NPC del prezzo al consumo (`C_ref`) non calcolabile.
  - Mancano dal registro `quality_price_factor`, `BOMref`, `process_ref` e `prep_ref`.
  - Effetto: la vendita al tick non vende (motivo in UI).
  - Il dominio è testato con un risolutore di test iniettato.
- **MIG-DISC-28** — Fiere (OE-082).
  - Non definiti: calendario nell'annata, territorio e tipi di cliente raggiunti, estrazione dei prospect.
  - Preventivo consultabile, partecipazione bloccata.
- **MIG-DISC-29** — BIO (OE-083): non definiti gli input e i processi ammessi per la conformità. Durata e costi di conversione visibili, richiesta bloccata.
- **MIG-DISC-30** — DOP (OE-083).
  - Non definiti: specifica ammissibile cultivar/territorio, storico Q dell'olio per origine.
  - Requisiti di reputazione mostrati, richiesta bloccata.
- **Acquisizione** (`commercial.acquisition`): la pipeline campagne/agenti/fiere → prospect → clienti del CRM non è implementata. Campagne, assunzione di agenti, fiere e certificazioni astratte sono bloccate con motivo; nessuna offerta nuova è inventata.
- **E-commerce**: spedizione al cliente non implementata (dipende dalla logistica, P0-09).

## 5. Prove

- Integrazione:
  - `tests/integration/m07-3529-commercial-v3522.test.ts` (7);
  - `tests/integration/m07-s03-v3522.test.ts` (2);
  - unit `tests/unit/m07-commercial.test.ts` (S03 e 3.5.22.9).
- Copertura dei test obbligatori:
  - domanda condivisa e concorrenza;
  - esaurimento del fabbisogno;
  - riproducibilità della distribuzione;
  - aggregazione B2B con chiusura offline;
  - costruzione su sede di proprietà e in affitto;
  - ammortamento e cessazione, anche anticipata;
  - crediti a 30/45/60 giorni simulati, con scadenza oltre l'annata;
  - recupero offline (`drainDue`);
  - pareggio contabile e invarianti d'inventario;
  - idempotenza e concorrenza su costruzione, riscossione e fatturazione.
- Browser: `scripts/m07/e2e-commercial-s03.py` 40/40 su `olive_3529_dev` (desktop e mobile). Evidenze in `docs/test-evidence/2026-12-07_M07_S03.md`.
