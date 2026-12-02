# M07 — Preparazione del modulo commerciale (sintesi, non avviato)

Data 2026-12-02. Fonti:
- `docs/Development_Roadmap.md` M07;
- Master 3.5.22.6 §9–§10;
- Balance `commercial.*`;
- `references/calibration/Olive_Empire_Master_v3.5.21.md`, solo come evidenza storica.

M07 non è iniziato.

## 1. Dipendenze

| Modulo | Cosa serve a M07 | Stato |
|---|---|---|
| M01/M02 | Motore, scheduler, ledger, world snapshot | completati |
| M04 | Prodotti reali e SKU di catalogo (formati, classi, Q, metodi) | implementato; calibrazioni industriali MIG-DISC-20 aperte |
| M05 | Magazzino, pallet, FEFO/FIFO, transito, packaging | implementato; MIG-DISC-23 (salamoia, volumi, carichi) aperta |
| M06 | Riferimenti di prezzo NPC, contratti, preventivi di trasporto | P2P e aste implementati. Prezzi NPC e trasporti bloccati da P0-12 e P0-09 |
| M08 | Incassi B2B, crediti clienti (1100), penalità, rating | non iniziato: M07 registra incassi e penalità sul ledger senza credito clienti fino a M08 |
| Uffici (`property`) | Capacità B2B/prospect degli uffici locali, coordinamento HQ | livelli e uffici presenti da M04 |

## 2. Parametri P0 bloccanti

| P0 | Chiave | Funzione bloccata |
|---|---|---|
| P0-15 | `commercial.customer_size_distribution` | Taglie dei clienti per segmento: generazione dei clienti individuali del bacino |
| P0-16 | `commercial.b2b_aggregation_min_window_h` | Aggregazione HoReCa della domanda sub-pallet |
| P0-17 | `commercial.retail.rental_site_permission` | Centro vendita su complesso in affitto |
| P0-09 | `logistics.distance_matrix_km` | Spedizione B2B fuori dal distretto e consegne (Master §10: spedizione automatica a copertura integrale) |
| P0-12 | `market.npc_offer_seed_required` | Riferimenti NPC per R = prezzo/riferimento NPC nel centro vendita; domanda NPC aggregata |
| P0-21 | `finance.rating_function_normalization` | Score GDO/PL che dipendono da rating e solidità (`gdo_private_score_weights`) |
| P0-25 | `progression.p2p_anti_wash` | Esclusione da XP di vendite circolari (marginale per M07) |

Funzionalità indipendenti dai valori mancanti:
- catalogo commerciale compatibile;
- CRM deduplicato sul bacino già in `commercial.pool_per_district`;
- campagne Social/Search con CPC a saturazione (parametri presenti);
- agenti, fiere e certificazioni dalle tabelle del registro;
- trasferimento manuale al centro vendita su sede di proprietà;
- vendita passiva a tick.

## 3. Calibrazioni storiche recuperabili (v3.5.21, non normative)

| Riga | Contenuto |
|---|---|
| 867 | Tabella dei segmenti: Q minima, reputazione e brand minimi, quote di gusto, WTP retail base €/L |
| 882 | Formula di conversione: base × (0,5 + rep/100) × score × bonus CM/CMO, bonus congiunti al massimo +65% |
| 884 | Diagnostica retail: AOV a budget 65 € Social e 85 € Search, massimo 8 L per ordine nei test, confezioni intere |
| 891 | Scheda clientela Economy/Standard/Premium/Luxury: requisiti, fit, WTP, compatibilità |
| 912 | Prezzi ipotizzati per confezione completa compatibile |
| 849, 863 | Catalogo packaging e coefficienti di marginalità dalle mediane di listino |

Vanno usate solo come proposte da confrontare con `commercial.*`, mai come valori.

## 4. Schermate previste

| Tranche | Schermate |
|---|---|
| M07-S01 | OE-006 Commerciale, OE-025 Catalogo commerciale, OE-026 Campagne marketing |
| M07-S02 | OE-027 CRM e agenti, OE-028 Commesse B2B e priorità, OE-029 Centro vendita diretta |
| M07-S03 | OE-082 Fiere e stand, OE-083 Certificazioni BIO e DOP, OE-084 Certificazioni commerciali astratte |
| M07-S04 | OE-085 Accettazione offerta B2B, OE-086 Trasferimento stock al centro vendita, OE-087 Incasso vendita diretta e stockout |

Mockup PNG assenti: l'audit grafico resterà «non auditata».

## 5. Discrepanze normative da chiarire

1. **Bacino e taglie:** il Master §10 vieta di moltiplicare il bacino per cultivar, SKU, campagne o sede. Senza P0-15 non si possono generare clienti individuali persistenti: serve una fixture dichiarata o l'approvazione del parametro.
2. **Incasso del centro vendita:** «disponibile al click» (credito già guadagnato) va conciliato con il ledger: ricavo alla vendita a tick, incasso alla raccolta. Serve un conto di transito, e il piano dei conti ha 1110 «Incassi retail da riscuotere»: verificare che sia questo il conto inteso.
3. **Penalità B2B:** `b2b_penalty` (a scaglioni) e `b2b_failure_penalty` non vanno sommate per lo stesso evento. Va definito l'evento generatore e il rapporto con la cancellazione.
4. **Spedizione automatica degli ordini B2B a copertura integrale:** dipende da P0-09 per tratte diverse dal fresco locale. Rischio: ordini accettati ma non spedibili. Va deciso se bloccare l'accettazione fuori distretto.
5. **Merce impegnata per il B2B:** occupa spazio fino alla partenza, come le riserve M05. Riusare `inventory_reservations` con una nuova fonte, verificando la regola «no stock retail prelevato per B2B».
6. **Reputazione a medie mobili** (`rep_rolling_annate`): serve uno storico per annata mai rivalutato all'accesso. Definire il momento di aggiornamento, ad esempio alla chiusura dell'annata.

## 6. Decisioni economiche da approvare prima di M07

- Valori o fixture per P0-15, P0-16 e P0-17.
- Conto e momento di riconoscimento del ricavo B2B (spedizione o consegna) e retail (vendita a tick), coerenti con DEC-074 per il P2P (ricavo alla partenza).
- Trattamento della commissione di canale (`channel_commission`, Master §9) nel ledger.
- Se le penalità B2B generano debiti verso clienti o riducono il ricavo.
- Credito clienti B2B (conto 1100): attivarlo in M07 o rinviarlo a M08.
- Le proposte contabili aperte di M06: plus/minusvalenze 4950/5950 e sottoregistro dei debiti verso fornitori (`docs/M06_S02_S03_Decisioni.md`).
