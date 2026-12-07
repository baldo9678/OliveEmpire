# M07-S02 — Riproducibilità, cessione dei terreni, CRM, commesse B2B e centro vendita

Data 2026-12-02 · branch `migration-v3.5.22` · Balance/Master 3.5.22.8 (solo recepimento della procedura di subentro approvata; nessun valore cambiato, pending 13).
Legenda: **[N]** regola normativa (Master/Balance o decisione del proprietario); **[P]** proposta o interpretazione da approvare.

## 1. Riproducibilità del motore

### Cause individuate e corrette

| # | Causa | Effetto | Correzione |
|---|---|---|---|
| R1 | Scheduler: a parità di istante logico e priorità l'ordine era deciso dall'UUID casuale dell'evento (`ORDER BY execute_at, priority, id`) | Più `INVOICE_DUE` della stessa azienda allo stesso istante con liquidità insufficiente per tutti: saldato un debito diverso tra esecuzioni → acqua acquistata diversa (Nocellara, annata 4: 92 vs 1.938 m³; raccolto 8.167 vs 8.388 kg) | Migrazione 0047: sequenza monotona `seq` assegnata alla programmazione; parità risolta per ordine di programmazione. Righe esistenti numerate per `(created_at, id)`; nessun evento cambia istante o priorità |
| R2 | Analisi dell'olio: rumore (fenoli, sensoriale, salute) con chiave = UUID del lavoro di molitura | M04, Coratina: Q olio 95,38 / 95,40 / 97,15 in tre esecuzioni isolate identiche | Chiave = seed del mondo + ordinale della molitura nel mondo. Stessa distribuzione statistica; seed diversi → analisi diverse |
| R3 | Acqua e canoni: iterazione per UUID su risorse che competono per la stessa cassa (più appezzamenti o più affitti della stessa azienda) | Esito dipendente dall'UUID quando la cassa non basta | Ordine per attributi di gioco (acquisizione, distretto, cultivar, tecnica, superficie; avvio, livello, canone), UUID solo tra elementi economicamente identici |
| R4 | Orologio reale (`now()` SQL, `new Date()`) in letture | Catalogo (lotti scaduti) e anteprima di trasformazione secondaria dipendenti dall'ora reale | Istante logico del mondo passato esplicitamente |

Verificati senza problemi:
- generatori casuali (solo `seededRng`/hash con seed del mondo);
- derivazione dei seed (clima per seed e annata);
- isolamento dei database (schema ricreato per file);
- stato condiviso tra test (processi isolati);
- concorrenza: lock e chiavi invariati.

### Prove

| Simulazione | Prima | Dopo |
|---|---|---|
| M03, 5 annate × 4 starter | 3 esecuzioni isolate uguali; gruppo m03 e suite completa diversi (7 valori: acqua, costo acqua, raccolto, perdite Nocellara annata 4) | 3 isolate, gruppo m03 e suite completa identici su produzione, qualità, costi, liquidità, inventario (lotti con quantità, qualità e valore), saldi di tutti i conti, numero di scritture e movimenti di cassa |
| M04, filiera | HEAD, suite e 3 isolate tutte diverse (Coratina: Q olio, fenoli, acidità, blend) | 3 isolate, gruppo m04 e suite completa identici |

- Confronto: `docs/test-evidence/m07-s02/repro/confronto.txt`.
- Script di confronto: `scripts/m07/cmp-sim-repro.py`.
- Test automatici:
  - `tests/integration/m07-reproducibility.test.ts`: ordine per programmazione, priorità e istante prevalenti;
  - `tests/unit/m07-commercial.test.ts`: clima e rumore uguali a parità di seed, diversi tra seed e annate.

**Variabilità conservata.** Clima e rumore analitico restano casuali tra seed e tra annate; nessun coefficiente modificato.

**Differenze residue.**
- I report rigenerati cambiano rispetto ai valori committati prima della correzione: M04 Nocellara, ordine delle campagne; M04 Coratina, analisi.
- Causa: i valori precedenti erano una delle realizzazioni possibili con l'ordine casuale. I nuovi valori sono riproducibili.
- M03 resta identico ai valori isolati già committati.

**Rilievo aperto (robustezza).** Se un evento d'aggiornamento agronomico di uno slot fallisce, gli slot successivi possono essere eseguiti e l'appezzamento risulta «fuori sequenza». Osservato solo con una fixture di test incompleta (corretta). Da rendere sequenziale per mondo in una slice dedicata.

## 2. Cessione dei terreni (procedura approvata, 3.5.22.8)

**[N] Regole recepite** (Master §11):
- cessione solo fuori stagione o a raccolto definitivamente chiuso;
- trasferimento integrale di età biologica, stato agronomico, salute, fertilità, riserve, storico e impianti irrigui;
- nessuna rigenerazione;
- un solo raccolto per appezzamento e annata;
- registri aggiornati atomicamente;
- limite antitrust dell'acquirente;
- nessun incremento dei contatori NPC;
- starter non cedibile.

| ID | Interpretazione operativa [P] | Motivo |
|---|---|---|
| DEC-108 | «Fuori stagione» = annata dell'appezzamento non avviata: nessun passaggio autorizzato o eseguito e nulla raccolto (l'irrigazione automatica già consumata resta costo del venditore). «Raccolto chiuso» = passaggio di raccolta completato nell'annata; alla cessione l'annata è marcata `harvest_closed` e la raccolta è bloccata anche per l'acquirente | Nel motore l'annata è continua (168 h) e la finestra olio arriva a fine annata: senza questa definizione nessun momento sarebbe «fuori stagione» |
| DEC-109 | Verifiche alla pubblicazione e alla chiusura; durante l'asta il terreno non riceve lavorazioni, rinnovi o impianti | Nessuna attività che cambi lo stato tra offerta e trasferimento |
| DEC-110 | Contabilità: il venditore storna terreno (1500), impianto irriguo (1510 e fondo) e rinnovi capitalizzati (1510) e registra la differenza su 4950/5950. L'acquirente ripartisce prezzo + commissione `market.p2p_fee_land` sui valori di libro del venditore; base nulla → tutto al terreno e segnalazione | Coerente con la ripartizione immobili approvata in 3.5.22.7 |
| DEC-111 | Impianto irriguo: il costo fisico d'installazione resta immutabile e resta la base della manutenzione; l'ammortamento dell'acquirente usa il proprio costo sulla vita residua | La manutenzione dipende dall'impianto, non dal prezzo pagato |

**Età e identità.** Età d'acquisto e annata originali restano sull'appezzamento, e il trigger d'immutabilità del database lo impone. Il proprietario e la data di subentro sono nuovi campi. Storico in `agri_plot_transfers`.

**Correzione collegata.** Vita residua dei mezzi dopo un'asta: prima si contavano anche le annate del venditore, già sottratte (doppio conteggio). Ora si conta solo dall'annata di acquisizione del proprietario.

**Rilievo aperto.** Per i mezzi ceduti all'asta (M06) il costo dell'acquirente sostituisce il costo d'acquisto: la manutenzione segue il prezzo pagato. Da decidere se allinearla al costo fisico come per l'impianto irriguo.

**Test.** `tests/integration/m07-land-transfer-v3522.test.ts`, 3 test:
- starter non cedibile;
- terreno in asta non lavorabile;
- rilanci concorrenti;
- chiusura concorrente idempotente;
- stato ed età invariati;
- contatori NPC e superficie del distretto invariati;
- contabilità e quadratura;
- annata avviata bloccata;
- raccolto chiuso con irrigazione;
- nessun secondo raccolto;
- massa raccolta + perdite = resa;
- limite antitrust;
- ammortamento all'acquirente.

## 3. M07-S02 implementato

| Schermata | Funzione | Bloccato da |
|---|---|---|
| OE-027 CRM e agenti | CRM unico aziendale deduplicato (un cliente una volta per azienda). Capienza dagli uffici delle sedi attive (`property.office_*_capacity`). Agenti dal registro: costo, commissione sull'incassato, prospect, conversione attesa e verifica dell'organico contro la capienza | Clienti e prospect: P0-15. Assunzione bloccata (P0-15), per non avere costi fissi senza effetti |
| OE-028 Commesse B2B | Accettazione (obbligo) e rifiuto senza penale, idempotenti e concorrenti. Coda riordinabile con versione. Riserva dell'output reale all'ordine compatibile di priorità più alta: stessa referenza, qualità ≥ Qmin, nessuna scadenza prima della consegna, confezioni intere, esclusi i lotti del centro vendita. Riallocazione deterministica a ogni accettazione, riordino e nuovo output confezionato (anche offline, dentro l'evento di produzione). Penalità a scaglioni mostrate | Nuove offerte: P0-15 (clienti) e P0-16 (aggregazione). Partenza: P0-09 (anche nel distretto) |
| OE-029 Centro vendita | Livelli dal registro (area, investimento, stock, throughput, gestione), elasticità; funzioni pure di domanda (R) e ripartizione del tick con riporto senza arretrato | Costruzione: durata assente dal registro (MIG-DISC-26). Vendite: P0-15. Sedi in affitto: P0-17 |

| ID | Scelta [P] | Alternativa |
|---|---|---|
| DEC-112 | Capienza CRM = somma degli uffici di tutte le sedi attive (HQ inclusa) | Solo HQ |
| DEC-113 | Assunzione agenti bloccata finché P0-15 è sospeso | Assunzione con costo e nessun prospect |
| DEC-114 | Riallocazione completa delle riserve degli ordini non spediti a ogni evento. Ordine dei lotti: scadenza, produzione, creazione (FEFO/FIFO). Copertura parziale riservata; partenza solo a copertura integrale | Riserva solo incrementale senza riallocazione |
| DEC-115 | Penalità di ritardo calcolate e mostrate, non registrate automaticamente in S02: nessuna spedizione possibile (P0-09) e nessuna offerta reale. Registrazione con OE-085 (S04) | Applicazione automatica alla scadenza |
| DEC-116 | Costruzione del centro vendita bloccata: nessuna durata nel registro (nessuna costruzione istantanea, nessuna durata inventata) | Costruzione istantanea |
| DEC-117 | Clienti e offerte B2B nascono vuoti; righe `origin = 'test_fixture'` solo nei test e nelle fixture di sviluppo dichiarate | — |

**Calibrazioni storiche recuperate.**
- v3.5.21 §12: fabbisogni piccolo/medio/grande identici a `client_needs`, senza distribuzione delle taglie.
- v3.5.21 §20.8a: aggregazione HoReCa.

Nessuna calibrazione storica per agenti, centro vendita o tempi di costruzione retail.

**Rischio residuo.** Un'accettazione concorrente al completamento di un confezionamento può produrre un deadlock tra il lock della coda e i lock dei lotti. PostgreSQL lo rileva: una transazione è annullata, lo scheduler la ripete e l'API restituisce errore senza effetti parziali.

## 4. Decisioni M07-S01 da approvare (integrali)

| ID | Tema | Scelta [P] | Alternativa |
|---|---|---|---|
| DEC-102 | Reputazione | Non ancora tracciata per azienda: si usa `commercial.rep_initial` (50) fino al CRM | — |
| DEC-103 | Brand e awareness | 0 per tutti: nessun investimento possibile in S01. Premium (brand 30) e Luxury (65) non idonei | — |
| DEC-104 | Prodotto reale | Referenza attivabile solo con lotti confezionati liberi con quella referenza. La disattivazione è sempre ammessa. Il catalogo non riserva merce né registra vendite | Attivazione anche con sola capacità produttiva |
| DEC-105 | Domanda | Solo intervalli per tipo di cliente finché P0-15 è pendente; un solo bacino per distretto, condiviso e non moltiplicato | — |
| DEC-106 | Fattore geografico | `commercial.geo_factor` ha 5 valori senza denominazione: il giocatore sceglie il valore, il valore 1 è il riferimento iniziale. Livelli da nominare (MIG-DISC-24) | — |
| DEC-107 | Commissione di canale | `channel_commission` del Master §9 = `packaging.commission` del Balance (stessa grandezza, nome diverso; HoReCa = `HoReCa_agent`). Da confermare (MIG-DISC-25) | — |

| Discrepanza | Fonti | Stato | Descrizione |
|---|---|---|---|
| MIG-DISC-24 | Balance `commercial.geo_factor` / Master §10 | aperto | Cinque valori del fattore geografico senza denominazione dei livelli (locale, regionale, nazionale…): scelta del valore lasciata al giocatore (DEC-106) |
| MIG-DISC-25 | Master §9 `channel_commission` / Balance `packaging.commission` | aperto | Nome diverso per la commissione di canale; HoReCa = `HoReCa_agent`. Usata come la stessa grandezza (DEC-107) |
| MIG-DISC-26 | Master §10 / Balance `commercial.retail` | aperto (nuovo) | Durata di costruzione del centro vendita assente; costruzione bloccata (DEC-116) |

## 5. P0-15 — tabella completa proposta [P, sospesa]

**[N] Dal registro.**
- Clienti per distretto: `commercial.pool_per_district`.
- Fabbisogni per cliente e taglia: `commercial.client_needs`.
- Commissioni: `packaging.commission`.

**[P] Proposta.**
- Quote per taglia.
- Assegnazione di taglia una volta per cliente con seed del mondo, persistente.
- Corrispondenza tra tipo di cliente e canale.

**Unità temporale e significato economico.** I fabbisogni sono per **annata** (168 h reali, `clock.season_real_h`):
- **olio**: litri;
- **olive da mensa**: kg.

Ogni cliente individuale ha un fabbisogno annuo finito, che può coprire con qualsiasi fornitore. Il bacino del distretto:
- è unico e condiviso da tutte le aziende;
- non si moltiplica con il numero di giocatori;
- non si rigenera all'accesso.

Gli acquisti di un cliente presso un'azienda riducono quanto resta per le altre nella stessa annata. È un **massimale di domanda**, non una vendita garantita:
- la conversione dipende da prezzo, qualità, reputazione, CRM e canale;
- la quota non acquistata è persa a fine annata;
- non esiste arretrato.

Clienti interi per taglia con metodo dei resti maggiori: la somma per tipo coincide con `pool_per_district`.

| Tipo | Clienti | Quote P/M/G | Clienti P/M/G | Olio L P/M/G per cliente | Olive kg P/M/G per cliente | Olio atteso L | Olive attese kg | Canale | Commissione |
|---|---:|---|---|---|---|---:|---:|---|---|
| Privato | 20.000 | 0,60/0,30/0,10 | 12.000/6.000/2.000 | 5/15/30 | 3/10/25 | 210.000 | 146.000 | diretta / ecommerce | 0,0% / 1,8% |
| Gastronomia | 150 | 0,50/0,35/0,15 | 75/53/22 | 100/400/1.500 | 200/800/2.500 | 61.700 | 112.400 | HoReCa | 2,5% (HoReCa_agent) |
| Ristorante | 300 | 0,50/0,35/0,15 | 150/105/45 | 150/500/1.500 | 100/400/1.200 | 142.500 | 111.000 | HoReCa | 2,5% (HoReCa_agent) |
| Bar | 200 | 0,50/0,35/0,15 | 100/70/30 | — | 50/200/600 | 0 | 37.000 | HoReCa | 2,5% (HoReCa_agent) |
| Hotel | 75 | 0,50/0,35/0,15 | 38/26/11 | 300/1.500/5.000 | 200/800/3.000 | 105.400 | 61.400 | HoReCa | 2,5% (HoReCa_agent) |
| Grossista | 30 | 0,40/0,40/0,20 | 12/12/6 | 5.000/25.000/150.000 | 5.000/25.000/100.000 | 1.260.000 | 960.000 | distributore | 2,0% |
| Distributore | 15 | 0,40/0,40/0,20 | 6/6/3 | 10.000/100.000/500.000 | 10.000/50.000/250.000 | 2.160.000 | 1.110.000 | distributore | 2,0% |
| GDO | 10 | 0,30/0,50/0,20 | 3/5/2 | 20.000/100.000/500.000 | 10.000/50.000/300.000 | 1.560.000 | 880.000 | GDO | 1,5% |
| Private label | 5 | 0,30/0,50/0,20 | 2/2/1 | 50.000/250.000/1.000.000 | 25.000/150.000/750.000 | 1.600.000 | 1.100.000 | private_label | 3,0% |
| **Totale per distretto** | 20.785 | | | | | **7.099.600** | **4.517.800** | | |

**Distribuzione tra canali [P]** (corrispondenza tipo → canale, per distretto e annata):

| Canale | Clienti | Olio atteso L/annata | Quota olio | Olive attese kg/annata | Quota olive |
|---|---:|---:|---:|---:|---:|
| diretta / ecommerce | 20.000 | 210.000 | 3,0% | 146.000 | 3,2% |
| HoReCa | 725 | 309.600 | 4,4% | 321.800 | 7,1% |
| distributore (grossisti e distributori) | 45 | 3.420.000 | 48,2% | 2.070.000 | 45,8% |
| GDO | 10 | 1.560.000 | 22,0% | 880.000 | 19,5% |
| private_label | 5 | 1.600.000 | 22,5% | 1.100.000 | 24,3% |

**Note sui canali.**
- I privati sono un unico bacino servito sia dal centro vendita (diretta) sia dall'e-commerce: nessuna ripartizione fissa tra i due, perché competono per gli stessi clienti.
- Il registro non ha un canale «grossista»: i grossisti usano la commissione `distributore`.

**Scala.**
- 48 distretti × 7.099.600 L ≈ 341 M L/annata di olio indirizzabile, circa il 16% dello scenario macro storico (2,089 mld L).
- In S01 la stessa proposta valeva ≈ 7,20 M L e ≈ 4,58 M kg perché usava clienti frazionari (valore atteso). Con clienti interi le quote non cambiano.

**Varianti di sensibilità:** Privato 0,70/0,25/0,05; GDO 0,40/0,40/0,20.

Generazione riproducibile: `python3 scripts/m07/p0-15-table.py`.

## 6. P0-16 e P0-17 [P, in attesa di approvazione]

**P0-16 — finestra di aggregazione HoReCa sotto-pallet: proposta 24 h reali.**
- È allineata allo scaglione di penalità dopo 24 h e alla durata d'asta, e vale circa 1/7 di annata.
- Si aggregano solo ordini compatibili: SKU, canale, territorio, qualità, contratto.
- A fine finestra un pallet pieno parte; il residuo resta in attesa o scade senza penalità di rifiuto.
- Varianti: 12 h o 48 h.

**P0-17 — centro vendita su complesso in affitto.**
- **Variante A (consigliata): consentito.**
  - Investimento del centro iscritto tra i fabbricati e ammortizzato entro la durata residua dell'affitto.
  - Alla disdetta il valore residuo è svalutato (5950), senza rimborso.
  - Opex e capacità da `commercial.retail`, come per le sedi di proprietà.
- **Variante B: vietato fino alle regole di locazione di M08.** Il retail è possibile solo su immobili di proprietà.

**P0-09.** Blocco mantenuto: nessun ritiro diretto del cliente, nessuna consegna B2B di confezionato.

## 7. Riconciliazione commerciale (§7 di `docs/M07_S01_Decisioni.md`, integrale)

| Tema | Già stabilito dal Master [N] | Decisione necessaria [P] |
|---|---|---|
| Incasso del centro vendita | Vendita passiva a tick anche offline; «incasso disponibile al click sul centro (credito già guadagnato, nessun secondo ricavo/XP)» (§10) | Ricavo e COGS a ogni tick di vendita, con avere 4200 e dare 1110 «Incassi retail da riscuotere». Il click trasferisce 1110 → 1000 senza nuovo ricavo. Nessuna scadenza del credito retail |
| Ricavo B2B | «Spedizione automatica quando ordine integralmente coperto»; conformità verificata al carico (§10) | Ricavo e COGS alla partenza, come il P2P (DEC-074), con fattura al cliente (1100 Crediti clienti) |
| Ricavo retail | Vendita a tick con prezzo per SKU | Al tick, come sopra; nessun ricavo per lo stock trasferito al centro |
| Commissioni di canale | `P_cons` include la commissione di canale; `packaging.commission` per canale | Commissione registrata alla partenza come costo diretto (5100) e sottratta dall'incasso netto; diretta 0% |
| Penalità | `b2b_penalty` a scaglioni (2% dopo 6 h, 5% dopo 24 h), `b2b_failure_penalty`; non sommare scaglioni per lo stesso evento (§10) | Penalità come riduzione del ricavo dell'ordine, sullo scaglione massimo raggiunto. Il fallimento sostituisce gli scaglioni e non si somma. Generata solo dal ritardo rispetto alla scadenza contrattuale; nessuna penalità per il rifiuto in accettazione |
| B2B fuori distretto | Logistica esternalizzata, distanza dalla matrice validata (§9) | Bloccate fino a P0-09 (decisione 2026-12-02: nessun ritiro diretto temporaneo) |
| Crediti verso clienti e tempi di incasso | Non definiti nel Master 3.5.22; il rating B storico pesa i «pagamenti» | Proposta: incasso a scadenza per tipo di cliente (HoReCa 30 giorni simulati, GDO e private label 60, grossisti e distributori 45) espressa in ore reali, oppure incasso immediato fino a M08. Nuovi parametri: da approvare, non introdotti |
