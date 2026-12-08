# M12-A01 — Parametri sospesi del Balance 3.5.22.14

Data 2026-12-08. Fonte: `meta.pending_notes` del Balance corrente (8 voci, hash c280913b…). Nessun valore è stato aggiunto o modificato. Priorità assoluta: **P0-09** e **P0-12**.

## 1. Quadro

| Priorità | Chiave | P0 | Valore mancante | Funzionalità bloccate |
|---:|---|---|---|---|
| 1 | `logistics.distance_matrix_km` | P0-09 | Matrice fissa 48×48 validata | Spedizioni B2B ed e-commerce, trasferimenti tra sedi, tratte P2P diverse dal fresco locale, resi verso aziende, partenza e consegna delle commesse consortili, aste di impianti (DEC-094), costo di tratta del packaging (DEC-062) |
| 1 | `market.npc_offer_seed_required` | P0-12 | Offerta NPC finita e calibrazione D0/O | Acquisti NPC di olive, olio e mensa; vendita agli NPC; prezzo corrente per commesse e licenze; generazione delle commesse consortili; vendita al tick (con MIG-DISC-27) |
| 2 | `agriculture.climate.historical_daily_data` | P0-01 | Serie climatica osservata o di rianalisi validata | Bilancio idrico, irrigazione automatica, previsione, raccolto e storico nei mondi reali |
| 2 | `account.inactive_liquidation_rules` | — | Regole di liquidazione | Eliminazione delle aziende inattive (`docs/M12_A01_Liquidazione.md`) |
| 3 | `market.supplier_minimum_by_sku` | P0-14 | Minimi d'ordine per SKU | Minimi fornitori (oggi nessun minimo, DEC-061) |
| 3 | `market.contract_quote_expiry_h` | P0-22 | Validità del preventivo | Scadenza del preventivo (oggi revalidazione al commit, DEC-080) |
| 3 | `progression.p2p_anti_wash` | P0-25 | Soglie e benchmark anti-abuso | XP sugli scambi P2P; controlli statistici oltre i blocchi minimi (DEC-079) |
| 3 | `research.retrofit_prices.other_areas` | P0-11 | Prezzi di attivazione fisica AG, BI, PR, LG, CM, EN | Retrofit di sei aree di ricerca (IN approvato) |

## 2. Schede

### 2.1 P0-09 — `logistics.distance_matrix_km` (priorità 1)

- **Valore mancante:** distanza in km per ciascuna delle 1.176 coppie non ordinate dei 48 distretti, diagonale inclusa, fissa e versionata (Master §9: «Distanza da `logistics.distance_matrix_km` validata … Nessuna tariffa geografica inventata se matrice non presente»).
- **Dati già disponibili nel Balance:** fasce `logistics.distance_bands_km` [50, 150, 300, 600, 1000, 1500, 2500, oltre]; tariffe `eur_per_pallet` [15 … 200]; tempi `real_minutes` [2 … 360]; sconti `discount_nodes`; equivalenze fusti (4) e IBC (1) per pallet; `fresh_interdistrict_kg_equiv` 480; elenco dei 48 distretti con località (`land.districts`); coordinate lat/lon per distretto **solo** come punto del seme climatico sintetico (`agriculture.climate_seed`, `source: SYNTHETIC_GAME_SEED`), non validate come punto logistico. Il codice (`palletFreight`, `freightQuote`) interpola già le fasce dalla distanza.
- **Registro dei distretti:** `docs/m12/P0-09_distretti.csv` (codice, paese, cultivar, località rappresentativa del Balance, superficie, coordinate del seme climatico con il loro stato, necessità di trasporto marittimo, informazioni mancanti). Insulari: Sicilia (IT-NOCELLARA-01…04) e Creta (GR-KORONEIKI-02 Sitia, GR-KORONEIKI-03 Kissamos, GR-TSOUNATI-01 Kandanos, GR-TSOUNATI-02 Anogeia): attraversamento marittimo necessario verso ogni distretto fuori dall'isola. Tratte internazionali IT↔ES, IT↔GR, ES↔GR: modalità (terra o mare) da decidere.
- **Struttura d'importazione:** `docs/m12/P0-09_matrice_template.csv` (1.176 righe vuote: `from_district, to_district, km, modalita, km_marittimi, fonte, data_verifica, verificato_da, note`) e validatore `scripts/m12/validate-distance-matrix.py` (copertura, valori, tracciabilità, tratte insulari, disuguaglianza triangolare con tolleranza da approvare). Nessuna distanza, coordinata o tempo inserito.
- **Metodo:** (1) approvare un punto logistico per distretto (la località del Balance o il centro produttivo dichiarato, con coordinate verificate); (2) calcolare una volta, offline, la distanza stradale per mezzo pesante con un servizio di routing dichiarato (fonte e data), includendo i traghetti dove necessari; (3) validare; (4) pubblicare come chiave del Balance con hash in una nuova versione.
- **Fonte esterna:** sì (servizio di routing o cartografia ufficiale; orari dei traghetti per le isole). Non disponibile da questo ambiente (rete limitata ai registri dei pacchetti).
- **Decisioni del proprietario:** punto di riferimento per distretto; diagonale (prima fascia ≤ 50 km o distanza interna media); trattamento delle tratte marittime (distanza equivalente o fascia propria; le fasce attuali non distinguono il mare); modalità delle tratte internazionali; tolleranza della disuguaglianza triangolare.
- **Test di accettazione:** validatore senza errori; `m00:validate` con la nuova chiave; preventivo di trasporto riproducibile e identico per ogni coppia (unit su `freightQuote`); e2e: spedizione B2B, trasferimento tra sedi e reso verso azienda; regressione completa.

### 2.2 P0-12 — `market.npc_offer_seed_required` (priorità 1)

Vedi §3 per le regole complete e la proposta.

- **Valore mancante:** dimensione dell'offerta NPC finita (O) e della domanda di riferimento (D0) per categoria e cultivar, con il loro ciclo di vita.
- **Dati disponibili:** formula `D(P)=D0·(P/Pbase)^(−ε)`, equilibrio `P*=Pbase·(D0/O)^(1/ε)`, smoothing 0,65, guardia [0,45; 2,5], elasticità per segmento, nodi di qualità del fresco, prezzi base per cultivar (`market.reference_pass_through.baseline_cultivar`, valore provvisorio), ancore GDO, bacino clienti finito (P0-15).
- **Metodo:** proposta al §3.5; calibrazione con le simulazioni del piano `docs/M12_A01_Piano_Bilanciamento.md`.
- **Fonte esterna:** non necessaria per la struttura; facoltativa per la calibrazione dei volumi (statistiche produttive per cultivar). Lo scenario macro storico (2,089 mld L di olio; 1,029 Mt di mensa) è un riferimento, non un cap.
- **Test di accettazione:** nessuna disponibilità infinita (pool esauribile, mai rigenerato nell'annata); nessun ciclo d'arbitraggio NPC→NPC con guadagno; prezzi entro la guardia; ledger in pareggio; simulazioni di 10 e 20 annate senza deriva dei prezzi.

### 2.3 P0-01 — `agriculture.climate.historical_daily_data`

- **Valore mancante:** serie giornaliera osservata o di rianalisi per i 48 distretti.
- **Dati disponibili:** seme climatico sintetico per distretto (lat/lon, media e deviazione delle piogge, ripartizione mensile) usato solo nei test; importatore `scripts/m03/import-climate.ts` con le regole del modello originale.
- **Metodo:** scaricare ERA5-Land (o equivalente approvato, MIG-DISC-16) per i punti approvati, importare, validare (coerenza mensile, valori mancanti, soglie di caldo), pubblicare con hash.
- **Fonte esterna:** sì (Copernicus/open-meteo o equivalente); rete non disponibile da qui.
- **Test:** `m03-climate-import` sul dataset definitivo; simulazione di 5 annate su clima reale; raccolto nei mondi reali.

### 2.4 `account.inactive_liquidation_rules`

- **Valore mancante:** regole L-1…L-13.
- **Dati disponibili:** soglia 90 giorni, avvisi 30/60/83, inventario d'impatto in sola lettura.
- **Metodo:** decisione del proprietario (`docs/M12_A01_Liquidazione.md`), poi versione del Balance.
- **Fonte esterna:** politica privacy per la conservazione (L-13).
- **Test:** quelli elencati nel documento di liquidazione.

### 2.5 P0-14 — `market.supplier_minimum_by_sku`

- **Valore mancante:** minimo d'ordine per SKU o gruppo.
- **Dati disponibili:** SKU e prezzi dei materiali e del packaging, fasce fornitore, nodi di sconto; proposta per gruppo SKU in `docs/M06_Proposte_Parametri.md`.
- **Metodo:** minimo per gruppo pari all'unità logistica naturale (sacco, confezione, pallet) già definita dal registro dove esiste; decisione del proprietario dove non esiste.
- **Fonte esterna:** facoltativa (cataloghi commerciali).
- **Test:** ordine sotto il minimo rifiutato con motivo; sconto non cumulato.

### 2.6 P0-22 — `market.contract_quote_expiry_h`

- **Valore mancante:** durata di validità dei preventivi.
- **Dati disponibili:** revalidazione al commit già attiva (QUOTE_EXPIRED); proposta 1 h per NPC e trasporto, nessun TTL per il P2P.
- **Metodo:** decisione del proprietario; il valore non incide sull'economia perché il prezzo è sempre ricontrollato al commit.
- **Fonte esterna:** no.
- **Test:** preventivo scaduto rifiutato; preventivo valido con prezzo cambiato rifiutato al commit.

### 2.7 P0-25 — `progression.p2p_anti_wash`

- **Valore mancante:** benchmark e soglie di abuso per gli scambi P2P.
- **Dati disponibili:** blocchi minimi (auto-scambio, membri comuni); proposta di controlli in `docs/M09_S01_Proposte_e_Decisioni.md`.
- **Metodo:** calibrare le soglie con lo stress test multiplayer (piano di bilanciamento §4) su scambi circolari, riacquisti e prezzi anomali.
- **Fonte esterna:** no.
- **Test:** scenari di wash trading simulati segnalati; scambi ordinari non segnalati.

### 2.8 P0-11 — `research.retrofit_prices.other_areas`

- **Valore mancante:** prezzi di attivazione fisica per AG, BI, PR, LG, CM, EN.
- **Dati disponibili:** regola IN approvata (20% cumulato sul costo tecnico della macchina); benefici per livello in `research.benefits`.
- **Metodo:** stesso schema di IN applicato all'asset fisico pertinente di ciascuna area (da individuare con il proprietario), oppure conferma che alcune aree non richiedono retrofit.
- **Fonte esterna:** no.
- **Test:** retrofit per area con capitalizzazione e benefici solo dopo il completamento.

## 3. P0-12 — Mercato NPC: regole, valori e proposta

### 3.1 Regole normative recuperate

- **Master §9:** mercato NPC sempre accessibile per le categorie ammesse, disponibilità e domanda **finite**; seed aggregato da calibrare; «non simulare disponibilità infinita a prezzo garantito»; mercato fondiario separato. Prezzo per categoria/cultivar con la curva di domanda e l'equilibrio, guardia, smoothing, moltiplicatore di qualità; offerta nulla gestita con la guardia superiore e nessuna transazione inesistente; shock non applicati due volte. Olive fresche solo in campagna, un acquirente per categoria per lotto agricolo e annata; prodotti maturi in fusto/IBC acquistabili anche fuori campagna; preventivo verificato al commit. Prezzi a valle: semilavorati con il pass-through, olio sfuso dalla materia prima per litro e ancora cultivar Q90, confezionato da `C_ref` con margine minimo; costi storici del giocatore non modificano il prezzo NPC; ancora immutabile salvo ricalibrazione.
- **Master §10:** bacino clienti per distretto finito, fabbisogno annuo, nessuna duplicazione né riporto; bacino dei privati condiviso fra vendita diretta ed e-commerce.
- **Master §12:** generazione delle commesse dal valore obiettivo e dal **prezzo corrente NPC**; licenze che aumentano il prezzo NPC dei prodotti compatibili senza creare domanda.

**Discrepanza rilevata (proposta MIG-DISC-47):** il Master §9 dice «Il bacino commerciale privato è persistente e indipendente per azienda, non si sottrae pubblico agli altri giocatori»; il §10 (3.5.22.9, P0-15 approvato) dice «Bacino unico per distretto condiviso da tutte le aziende». Il codice segue il §10. Da sanare nel testo del Master.

### 3.2 Valori per categoria

| Categoria | Già approvato (Balance) | Mancante |
|---|---|---|
| Olive fresche (olio e mensa) | Prezzi base per cultivar `fresh_oil_eur_kg`, `fresh_table_eur_kg` (in `baseline_cultivar`, chiave in `meta.provisional_values`); `market.fresh_reference_Q` 85; `fresh_quality_nodes`; elasticità per segmento; guardia; smoothing; trasporto locale `local_fresh_eur_kg` e tempi | Offerta O e domanda D0 NPC per cultivar e annata; prezzo di vendita del giocatore agli NPC (lato domanda) |
| Olio sfuso | Densità 0,916; quota olio per cultivar; costi di molitura di riferimento (`baseline_FR_eur_kg`); qualità di riferimento Q90; classi | O e D0; ancora di prezzo per litro per cultivar e classe calcolata dalla formula (struttura presente, valori derivabili ma non pubblicati) |
| Olive da mensa (semilavorati) | `mensa.reference_prices` (seed input, resa, output per cultivar e metodo); coefficienti di pass-through; costi di metodo e ingredienti di riferimento | O e D0 per prodotto |
| Prodotti confezionati | Ancore GDO `packaging.gdo_legacy_anchor_eur_net`; margini `b2b_target_margin`, `b2b_special_margin_floor`, `b2b_price_cap_gdo`; commissioni; WTP per canale | `C_ref` (MIG-DISC-27: fattore prezzo-qualità, `BOMref`, `process_ref`, `prep_ref`); nessun acquisto NPC diretto: la domanda è il bacino clienti |
| Fornitori (materiali, packaging) | Fasce prezzo/tempo, credito (P0-13), sconti, tare, pulizia | Minimi (P0-14), validità preventivo (P0-22) |
| Clienti | Bacino per distretto, fabbisogni per tipo e taglia, distribuzione delle taglie (P0-15), finestra di aggregazione (P0-16), WTP, termini di pagamento | Modello di acquisizione dei prospect (MIG-DISC-28), reputazione per azienda (DEC-102) |
| Licenze | Base netta per prodotto, intervalli di prezzo di partenza per lega, coefficiente d'offerta, durate | Prezzo NPC corrente su cui applicare il bonus (P0-12) |
| Commesse consortili | Fasce di valore (provvisorie), coefficiente d'offerta, mix per lega, cadenza 12 h, scadenze (P0-24), fattibilità (3.5.22.13), sconti e penali | Prezzo corrente NPC per il valore base (P0-12); trasporto (P0-09); unità logistica del fresco (MIG-DISC-38) |

### 3.3 Rischi da evitare

1. **Domanda infinita:** un acquirente NPC che compra qualunque quantità al prezzo di riferimento trasformerebbe ogni capacità produttiva in ricavo garantito.
2. **Arbitraggio sistematico:** acquistare dagli NPC e rivendere agli NPC (stessa merce o merce appena lavorata con margine garantito), oppure sfruttare la differenza fra pool di aziende diverse.
3. **Ricavi artificiali:** pool generati per azienda che crescono con il numero di account, o rigenerati durante l'annata.

### 3.4 Requisiti della soluzione

- Pool esauribili per annata, mai rigenerati nell'annata, nessun riporto.
- Prezzo che si muove con il consumo del pool (curva di domanda e guardia già approvate).
- Lato offerta e lato domanda separati: lo stesso bene non può essere comprato e rivenduto agli NPC nello stesso istante con guadagno.
- Dimensionamento che non cresce con il numero di account creati per sfruttarlo.

### 3.5 Proposta (da approvare, nessuna implementazione)

1. **Offerta NPC (giocatore compra)** — pool individuale per azienda, categoria e cultivar, per annata, come proposto in M06: si genera all'apertura dell'annata, si consuma con gli acquisti, non si rigenera. Dimensione O0 = capacità di trasformazione delle linee attive dell'azienda per la campagna × k (k da calibrare: 0,5 / 1,0 / 1,5 nelle simulazioni). Senza linee attive il pool è vuoto. D0 = O0 all'apertura, quindi P* = Pbase; il prezzo sale con il consumo secondo l'elasticità del segmento, entro la guardia 2,5. Il dimensionamento sulla capacità installata impedisce che account vuoti generino offerta.
2. **Domanda NPC (giocatore vende sfuso e fresco)** — pool di domanda per distretto, categoria e cultivar, **condiviso** fra le aziende come il bacino clienti (P0-15), finito per annata e senza riporto; prezzo dalla stessa curva con D0 del pool e O = quantità già vendute. Dimensione D0 da calibrare sulla produzione potenziale dei terreni del distretto (ettari del registro × resa di riferimento × quota olio), così che il mercato assorba la produzione attesa e non oltre.
3. **Anti-arbitraggio strutturale** (nessun numero nuovo): (a) il prezzo d'acquisto NPC (giocatore vende) di un bene non supera mai il prezzo di vendita NPC (giocatore compra) dello stesso bene nello stesso istante; (b) la merce acquistata dagli NPC e non trasformata non è rivendibile agli NPC (tracciata dall'origine del lotto); (c) le licenze aumentano solo il prezzo di vendita del giocatore entro il pool, senza aumentare D0.
4. **Prodotti confezionati** — nessun acquirente NPC diretto: si vendono solo ai clienti del bacino (B2B, retail, e-commerce), già finiti. Sblocco del retail dopo `C_ref` (MIG-DISC-27).
5. **Commesse consortili e licenze** — valore base = Pbase del registro finché il prezzo corrente non è stabilizzato (decisione M10 n. 3), poi P* del pool di domanda del distretto del consorzio.
6. **Shock globali** — applicati una volta al Pbase di tutti i pool della categoria, mai ai volumi.

**Parametri da approvare in una nuova versione del Balance:** struttura dei pool (chiave `market.npc_offer_seed_required` come oggetto), k dell'offerta, regola di dimensionamento di D0 per distretto, regola anti-arbitraggio, riferimento per le commesse. Le sole quantità nuove sono k e il fattore di D0: si propone di sceglierle con le simulazioni del piano di bilanciamento, non a priori.
