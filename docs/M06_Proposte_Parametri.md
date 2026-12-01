# M06 — Proposte per i parametri P0 del mercato (da approvare, NON applicate)

Data 2026-12-01 · Balance/Master 3.5.22.5. Nessuna di queste proposte è stata scritta nel Master o nel Balance né usata dal codice: le chiavi restano `null` in `meta.pending_notes` e le funzioni dipendenti restano bloccate con `PARAMETER_PENDING`. Ogni proposta parte, dove esiste, dalla calibrazione storica (`references/calibration/Olive_Empire_Master_v3.5.21.md`, evidenza storica, non normativa).

| P0 | Chiave | Stato in M06-S01 | Effetto del blocco |
|---|---|---|---|
| P0-09 | `logistics.distance_matrix_km` | pending | Eseguibile solo il fresco nello stesso distretto (`market.local_fresh_eur_kg` 0,005 €/kg, 5 min). Sfuso, confezionato, packaging, fresco tra distretti e resi verso aziende: preventivo rifiutato |
| P0-12 | `market.npc_offer_seed_required` | pending | Nessuna offerta NPC di merce; formula di equilibrio implementata ma non collegata |
| P0-13 | `market.supplier_credit_cap` | **approvato, 3.5.22.6** | Credito fornitori operativo (vedi `docs/P0-13_Credito_Fornitori.md`) |
| P0-14 | `market.supplier_minimum_by_sku` | pending | Nessun minimo applicato, segnalato nel preventivo (DEC-061) |
| P0-22 | `market.contract_quote_expiry_h` | pending | Nessuna scadenza del preventivo; revalidazione del totale al commit (QUOTE_EXPIRED) |
| P0-25 | `progression.p2p_anti_wash` | pending | Bloccati solo auto-scambio e aziende con membri in comune; nessuna soglia statistica |

## P0-09 — Matrice delle distanze 48×48 (solo metodo, nessun numero)

Riferimento storico (riga 1328): matrice fissa, deterministica e visibile tra distretti, calcolata una sola volta. Non va sostituita da un raggio o da coordinate delle singole proprietà. Le tariffe per pallet della v3.5.3 sono già nel registro.

Proposta di metodo:
1. Un punto di riferimento per distretto (capoluogo o centro produttivo dichiarato), elencato con la fonte in un file versionato.
2. Distanza stradale più breve da un servizio di routing dichiarato (fonte, data, profilo mezzo pesante), con le tratte marittime incluse dove necessarie. Calcolo offline, una volta.
3. Validazioni automatiche: simmetria (o asimmetria motivata), diagonale definita, disuguaglianza triangolare entro una tolleranza da approvare, nessuna cella nulla, confronto a campione con distanze ufficiali.
4. Diagonale (tratta interna al distretto per merci diverse dal fresco locale): decisione del proprietario. Opzioni: (a) prima fascia tariffaria (≤ 50 km); (b) distanza media interna calcolata con lo stesso servizio.
5. Pubblicazione come chiave del Balance con hash e versione; nessuna distanza calcolata a runtime.

Il codice è pronto: `palletFreight` interpola le fasce prendendo la distanza come input, e `freightQuote` passerà dalla matrice appena la chiave avrà un valore.

## P0-12 — Seed dell'offerta NPC finita

Riferimenti storici (righe 1145 e 1181):
- `P*/Pbase = (D0/O)^(1/ε)`, smoothing 65/35, aggiornamento ogni 3 h, guardia 0,45–2,5×;
- pool individuali finiti e persistenti;
- il macro (2,089 mld L di olio, 1,029 Mt di olive da mensa) è solo uno scenario, non un cap per azienda, e non va moltiplicato per gli utenti.

Proposta:
- **Pool individuale per azienda, categoria e cultivar, per annata.** Si genera all'apertura dell'annata, non si rigenera al refresh, si consuma con gli acquisti e non torna disponibile se non con la nuova annata.
- **Dimensione iniziale `O0`** = capacità di trasformazione delle linee attive dell'azienda per la campagna × `k`. Valore da testare `k = 1,0`; varianti di sensibilità 0,5 e 1,5. Minimo pari al fabbisogno di un ciclo della linea più piccola, così che una linea appena acquistata non resti senza offerta.
- **`D0 = O0` all'apertura**, quindi `P* = Pbase` (prezzo di riferimento del registro, `reference_pass_through.baseline_cultivar`). Con gli acquisti `O` scende e il prezzo sale secondo l'elasticità del segmento, entro la guardia.
- **Senza linee attive il pool è vuoto.** Nessuna disponibilità fittizia per chi non può trasformare.

Validazione: simulazione di 5 annate con la filiera M04 (`m04-simulation-filiera`), verificando il prezzo medio pagato rispetto a `Pbase` e il margine di molitura.

## P0-13 — Plafond del credito fornitore

**Approvato il 2026-12-02 e recepito nella 3.5.22.6** (`docs/P0-13_Credito_Fornitori.md`). Il testo seguente resta come storia della proposta.

Riferimenti storici:
- riga 1137: plafond aggregato basato su patrimonio, liquidità, storico, reputazione e debiti aperti; «per prototipo testare cap su patrimonio netto positivo … niente credito illimitato»; include l'esposizione non ancora fatturata;
- riga 1570: E di avvio 250k, cap aggregato bancario 125k (50 %).

Proposta: `cap = 0,20 × max(0, patrimonio prudenziale) − esposizione aperta verso fornitori (consegnata non saldata + ordinata non fatturata)`, mai negativo.
- All'avvio vale 50.000 €.
- Le fasce di anticipo per punteggio (`market.supplier_credit`) restano invariate e si applicano dentro il cap.
- Motivazione: il credito commerciale deve restare inferiore al cap bancario (50 %), per non aprire una seconda leva equivalente al fido.
- Varianti di sensibilità: 0,10 e 0,30.

## P0-14 — Minimi d'ordine per SKU

Riferimento storico (riga 488): minimi per SKU, nessun minimo universale; primi nodi di sconto: packaging 1.000 pz, concimi 100 kg.

Proposta (il primo nodo di sconto come soglia naturale):

| Gruppo | Minimo proposto |
|---|---|
| Vetro, PET e latte (PK01–PK03, PK05–PK07, PK09, PK10) | 1.000 pz, primo nodo `packaging.discount_nodes` |
| Fusti PK04 e IBC PK08 | 1 unità (contenitori individuali, senza sconto) |
| Concimi | 100 kg |
| Fitofarmaci | 1 kg o 1 L, confezione unitaria |
| Olive fresche NPC (dopo P0-12) | 100 kg, coerente con l'unità di conferimento |

Da verificare con la simulazione: che il minimo del packaging non blocchi il primo confezionamento di una starter.

## P0-22 — Validità del preventivo

Stato attuale: nessuna scadenza; il server revalida il totale al commit e rifiuta con QUOTE_EXPIRED se è cambiato. Il riferimento storico (riga 488) prevede un preventivo con scadenza e il prezzo congelato all'accettazione.

Proposta:

| Tipo di preventivo | Validità |
|---|---|
| NPC | 1 h reale, e comunque non oltre il prossimo aggiornamento di prezzo (cadenza storica 3 h) |
| Trasporto | Stessa regola del preventivo NPC |
| P2P | Nessuna scadenza. Resta la revalidazione al commit: il prezzo lo decide il venditore e il Master esclude scadenze per le offerte individuali |

Il prezzo resta congelato nel contratto dall'accettazione.

## P0-25 — Anti-wash P2P

Riferimenti storici (righe 1181, 1674, 1701): escludere auto-scambio e wash trade; l'IP è un segnale, non una prova; niente ban automatico; revisione manuale; nessun premio o XP da scambi circolari.

Proposta:
- **Già applicato (blocco):** stessa azienda e aziende con un membro in comune.
- **Segnalazione, non blocco:**
  - prezzo fuori dalla fascia 0,45–2,5× il riferimento corrente della categoria (la stessa guardia del prezzo NPC);
  - lotto (o un suo discendente) che torna all'azienda d'origine entro 7 giorni reali;
  - una sola controparte oltre il 50 % del volume P2P dell'azienda nell'annata, con almeno 3 contratti.
- **Effetto della segnalazione:**
  - il contratto è escluso da XP, traguardi e statistiche di benchmark;
  - entra nella coda di revisione manuale;
  - nessun annullamento automatico.

## Nota sulla commissione P2P

Lo storico (riga 1181) cita una commissione dello 0,5 % come variante B. Il registro 3.5.22 fissa `market.p2p_fee_goods = 0` e il codice applica 0 (pagata dal venditore). Nessuna modifica proposta. La discrepanza è registrata solo per tracciabilità.
