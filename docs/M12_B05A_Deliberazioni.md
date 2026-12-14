# M12-B05-A — Documento deliberativo unico

Data 2026-12-14. Baseline funzionale `fd7a76b`, handoff `8ed69df`; backend 958/958; migrazione 0063. Master e Balance 3.5.22.14 **invariati**.

Sessione solo deliberativa: nessuna nuova implementazione, nessuna modifica al Master o al Balance, nessuna approvazione autonoma. I numeri vengono dalle evidenze B01–B04 e da calcoli diretti sulle funzioni pure già esistenti; non ho fatto nuovi stress test di simulazione completa.

**Come si delibera.** Ogni decisione chiude con una riga «**Delibera:** ☐ approvo la raccomandazione · ☐ approvo l'alternativa … · ☐ correggo: …». Basta rispondere con l'elenco delle scelte.

**Simboli usati:**

| Simbolo | Significato |
|---|---|
| Pbase | Prezzo NPC di riferimento |
| d0 | Domanda NPC iniziale dell'annata |
| o0 | Riserva d'offerta NPC iniziale per azienda |
| ε | Elasticità del segmento (`market.elasticity`) |
| Guardie | `market.price_guard` = [0,45; 2,5] |
| Potenziale NPC | f × (ettari del distretto − ettari dei giocatori) × resa T |

## 0. Quadro sintetico delle raccomandazioni

| # | Decisione | Raccomandazione | Nuovi numeri richiesti |
|---|---|---|---|
| 1 | DEC-244-Q qualità dei semilavorati | Nodi del fresco a Q85, una sola volta | nessuno |
| 2 | DEC-247-NF lampante non alimentare | Sì, con domanda finita λ_NF | λ_NF (proposto 0,02) |
| 3 | DEC-248-NRV valore recuperabile | Costo o realizzo (il minore) a fine annata, conto 5810, ripristino fino al costo | nessuno (nuovo conto) |
| 4 | DEC-251 margine al consumo | Margini del blend anche per l'olio monocultivar; mensa e patè provvisori nell'alpha | nessuno (riuso) |
| 5 | DEC-252 prep_ref B2B | Zero aggiuntivo (cartone e pallet già nel BOM) | nessuno |
| 6 | DEC-253 ordini dei clienti acquisiti | Approvare la regola sperimentale già implementata | 2 finestre di scadenza |
| 7 | DEC-254 domanda del fresco | Base = λ_fresco × potenziale NPC, con λ_fresco = λ | nessuno (riuso di λ) |
| 8 | DEC-255 prezzo NPC d'acquisto dello sfuso | **Sconto 5%** con il parametro esistente `b2b_special_margin_floor`, non 10% | nessuno |
| 9 | DEC-256 offerta NPC di sfuso e semilavorati | Sì, tetto condiviso con il fresco, prezzo ≥ Pbase | nessuno (riuso di k e f) |
| 10 | DEC-257 offerta NPC di confezionati | No | — |
| 11 | DEC-258 domanda del centro vendita | Solo privati acquisiti con campagne Social/Search | nessuno |
| 12 | DEC-259 ancora GDO per formato | Delta di BOM rispetto al formato di riferimento | dichiarare il formato di riferimento |
| 13 | DEC-260 partenza B2B nel distretto | Approvare (consegna a carico del cliente) | nessuno |
| 14 | DEC-261 capienza CRM dei lead | Alternativa (a): il lead non convertito libera la capienza | nessuno |
| 15 | P0-09 | Diagonale = fascia 1; matrice OSRM, minor tempo, mare come km equivalenti | tolleranza 10% |
| 16 | P0-12 | k 1,0 · f 0,10 · λ 0,25 · λ_semi 0,25 · m sostituito da DEC-254; valori fissi | — |
| 17 | Master §9 | Correzione testuale | — |


## 1. Decisioni puntuali

### 1.1 DEC-244-Q — Qualità dei semilavorati da mensa

1. **Problema.** Il semilavorato venduto all'NPC è pagato al prezzo di riferimento qualunque sia la sua qualità Q: un lotto a Q95 e uno a Q70 valgono uguale.
2. **Regola vigente.** DEC-244 (approvata in M12-B02, sperimentale nell'alpha): `P_ref = P_seed + coeff_input × Δinput`, nessun correttivo di qualità. Master §9: «qualità una sola volta».
3. **Alternative:**
   - (a) nodi di qualità del fresco da mensa già nel registro, normalizzati a Q85;
   - (b) nodi dedicati ai semilavorati (nuovo parametro);
   - (c) nessuna qualità (vigente).
4. **Formula (a).** `P = P_ref × n(Q)/n(85)`, con n = `market.fresh_quality_nodes` interpolati. Il pass-through Δinput usa la quotazione del fresco **senza** moltiplicatore di qualità.
5. **Parametri.** Nodi esistenti: [40; 0,35] [50; 0,5] [60; 0,7] [70; 0,85] [80; 0,95] [85; 1] [90; 1,05] [95; 1,1] [100; 1,1]. Nessun numero nuovo.
6. **Esempio.** Nocellara GR intere, P_ref 3,8239 €/kg:

   | Q | Fattore | Prezzo €/kg |
   |---|---:|---:|
   | 95 | 1,10 | 4,206 |
   | 85 | 1,00 | 3,824 |
   | 70 | 0,85 | 3,250 |

7. **Raccomandazione: (a).** Usa solo parametri esistenti e premia la qualità prodotta senza duplicarla: il fresco non viene rivenduto.
8. **Effetti.**
   - Lo stabilimento con olive di qualità guadagna fino al +10%; quello che lavora olive degradate perde fino al −15% (Q70).
   - Incentiva la catena del freddo e i tempi corti fra raccolta e lavorazione.
9. **Arbitraggio.** Nessuno: la Q del semilavorato deriva dal lotto d'origine e dalla ritenzione del metodo, e non può essere alzata dal giocatore.
10. **Dipendenze.** DEC-244 (approvata); pass-through della quotazione corrente.
11. **Modifiche normative.** Master §9 «Prezzi a valle»: una frase sulla qualità del semilavorato. Balance: nessuna.

**Delibera:** ☐ (a) · ☐ (b) · ☐ (c) · ☐ correggo: …

### 1.2 DEC-247-NF — Lampante a operatori industriali non alimentari

1. **Problema.** Il lampante (Q < 50) non ha sbocchi: si può solo scartare (DEC-248).
2. **Regola vigente.** DEC-247 approvata: vergine sì, lampante no all'NPC alimentare. Classe solo tramite il tetto di Q (`oil.classes.*.q_cap`, lampante 49).
3. **Alternative:**
   - (a) acquirente NPC non alimentare con domanda finita;
   - (b) solo scarto (vigente);
   - (c) vendita P2P fra giocatori (richiede P0-09 fuori distretto).
4. **Formula (a):**
   - prezzo = ancora dello sfuso della cultivar × nodo minimo di `oil.quality.price_nodes` (0,30), senza fattore di classe;
   - domanda d0_NF = λ_NF × d0 dello sfuso del distretto, con curva `npcDemandTotal`, segmento `industria` (ε 1,4) e guardia 0,45.
5. **Parametri.** λ_NF **nuovo**, proposto 0,02. Unità minima: fusto o IBC intero.
6. **Esempio.**
   - Coratina: 5,2077 × 0,30 = **1,562 €/L**; Nocellara 2,884 €/L.
   - Con λ 0,25 (d0 dello sfuso ≈ 2,92 milioni di L in CORATINA-04): d0_NF ≈ 58.000 L/annata.
7. **Raccomandazione: (a) con λ_NF 0,02.** Recupera valore senza renderlo conveniente: 30% del prezzo contro 100–120% dell'EVO.
8. **Effetti.** Riduce la perdita su un lotto rovinato da circa 100% a circa 70%. Nessun cambiamento nelle strategie normali.
9. **Arbitraggio.** Produrre lampante di proposito non conviene (−70% di valore). Il lampante NPC non è acquistabile, quindi non esiste un giro NPC→NPC. Il lampante non può entrare in blend, EVO o canali alimentari (vincolo da scrivere).
10. **Dipendenze.** Ritiro presso il venditore (già approvato); analisi di laboratorio del lotto (esistente).
11. **Modifiche normative.** Master §9: una frase sull'acquirente non alimentare. Balance: `market.lampante_non_food_lambda`.

**Delibera:** ☐ (a) con λ_NF = 0,02 · ☐ (a) con λ_NF = … · ☐ (b) · ☐ correggo: …

### 1.3 DEC-248-NRV — Svalutazione al valore recuperabile

1. **Problema.** Le scorte restano al costo storico anche quando valgono molto meno, ad esempio le olive NPC che non si possono rivendere fresche.
2. **Regola vigente.** DEC-248 approvata: lo scarto definitivo va a perdita su 5800 al costo residuo; il decadimento di qualità non ha scrittura contabile.
3. **Alternative:**
   - (a) costo o valore netto di realizzo, il minore, a fine annata;
   - (b) svalutazione a ogni tick di qualità;
   - (c) nessuna (vigente).
4. **Formula (a):**
   - `NRV = prezzo di riferimento corrente alla Q attuale × quantità − costi per completare − costi di vendita`;
   - se NRV < valore contabile: Dr 5810 «Svalutazione scorte» / Cr 1200 per la differenza;
   - ripristino consentito fino al costo originario;
   - il COGS successivo usa il valore svalutato; lo scarto di un lotto già svalutato registra solo il residuo.
5. **Parametri.** Nessuno nuovo. Nuovo conto 5810.
6. **Esempio.**
   - 90 t di olive NPC pagate 0,98 €/kg: valore 88.200 €.
   - NRV come olio: 21.618 L × 5,2077 × 0,55 (Q65) − molitura 12.600 € = 49.317 €.
   - Svalutazione 38.883 €. Un fresco proprio a Q56 iscritto a 6.518 €, con NRV 25.817 €, non si svaluta.
7. **Raccomandazione: (a)** a fine annata, conto 5810, con ripristino.
8. **Effetti.**
   - Il bilancio mostra le perdite reali prima della vendita.
   - Il rating e il patrimonio prudenziale (§13) diventano più severi per chi accumula scorte degradate.
   - Nessun effetto sui flussi di cassa.
9. **Arbitraggio.** Il ripristino è limitato al costo: nessun utile da svalutazioni e riprese. Nessuna doppia perdita.
10. **Dipendenze.** Prezzi di riferimento DEC-242, DEC-244 e DEC-244-Q; chiusura d'annata.
11. **Modifiche normative.** Master §13 Ledger: principio di valutazione. Piano dei conti: 5810.

**Delibera:** ☐ (a) · ☐ (a) senza ripristino · ☐ (b) · ☐ (c) · ☐ correggo: …

### 1.4 DEC-251 — Margine di riferimento al consumo

1. **Problema.** Il Master definisce `P_cons = C_ref/(1 − reference_margin − commissione)`, ma `reference_margin` esiste solo per il blend (`oil.blend.reference_margin`). Senza, la vendita diretta, la WTP HoReCa e i bar sono bloccati per l'olio monocultivar e per le olive.
2. **Regola vigente.** Nell'alpha (M12-B03, sperimentale) l'olio monocultivar usa i margini del blend; mensa e patè sono bloccati.
3. **Alternative:**
   - (a) margini del blend per tutto l'olio e, provvisoriamente nell'alpha, anche per mensa e patè;
   - (b) margini del blend solo per l'olio, mensa e patè bloccati (vigente);
   - (c) nuova tabella di margini per famiglia (numeri nuovi);
   - (d) prezzo al consumo = prezzo GDO × coefficiente (nuovo).
4. **Formula.** `P_cons(canale) = C_ref(canale)/(1 − m_canale − commissione_canale)`.
5. **Parametri esistenti** (`oil.blend.reference_margin`): diretta 0,4832; e-commerce 0,3911; HoReCa 0,2107; GDO 0,08; distributore 0,0663.
6. **Esempio.**

   | Referenza | C_ref | Prezzo al consumo diretto | Rapporto |
   |---|---:|---:|---:|
   | Coratina 1 L | 5,92 € | 11,45 € | ×1,93 |
   | Nocellara 1 L | 10,33 € | 19,98 € | ×1,93 |
   | Olive Nocellara GR 1 kg (con (a)) | 4,97 € | 9,61 € | ×1,93 |

7. **Raccomandazione: (a)**, perché il margine del 48% è realistico per la vendita diretta: il vero squilibrio del centro vendita è l'accesso gratuito alla domanda (DEC-258). Valori da ricontrollare dopo DEC-258.
8. **Effetti.** Sblocca la vendita diretta delle olive, gli ordini HoReCa delle olive (bar compresi) e la WTP HoReCa.
9. **Arbitraggio.** Nessuno: è un riferimento di domanda, non un prezzo garantito. Le vendite consumano il bacino condiviso.
10. **Dipendenze.** DEC-258 (accesso alla domanda), DEC-253 (WTP HoReCa).
11. **Modifiche normative.** Master §9: estendere «HoReCa, retail e blend usano curve WTP» con il margine di riferimento per famiglia. Balance: chiave `commercial.reference_margin` oppure richiamo di quella del blend.

**Delibera:** ☐ (a) · ☐ (b) · ☐ (c) con valori … · ☐ (d) · ☐ correggo: …

### 1.5 DEC-252 — prep_ref B2B (preparazione dell'ordine nel C_ref)

1. **Problema.** C_ref per GDO, HoReCa, distributore e private label non ha la componente di preparazione: il floor GDO è calcolato senza.
2. **Regola vigente.** Master §9: preparazione dell'ordine a carico del venditore. Balance: solo `ecommerce_prep_eur_order` 2,5 su un paniere di 5 unità nette.
3. **Alternative:**
   - (a) zero aggiuntivo, perché cartone e pallet sono già nel BOM;
   - (b) € per pallet (nuovo);
   - (c) preparazione e-commerce scalata (2,5 €/ordine da 5 unità → 0,5 €/unità: sproporzionata per i pallet).
4. **Formula (a).** `C_ref_B2B = contenuto + BOM (imballo + cartone/unità + pallet/unità) + lavorazione`.
5. **Parametri.** Nessuno.
6. **Esempio.** Coratina 1 L: C_ref B2B 5,919 €; floor GDO 6,541 € (invariato).
7. **Raccomandazione: (a)** finché non si vuole modellare il lavoro di magazzino.
8. **Effetti.** Nessun cambiamento dei prezzi già calcolati.
9. **Arbitraggio.** Nessuno.
10. **Dipendenze.** Nessuna.
11. **Modifiche normative.** Master §9: «per i canali B2B la preparazione è compresa nel BOM secondario».

**Delibera:** ☐ (a) · ☐ (b) con … €/pallet · ☐ correggo: …

### 1.6 DEC-253 — Ordini dai clienti acquisiti

1. **Problema.** Il Master §10 definisce bacini, clienti, aggregazione, priorità, penalità e incassi, ma non *quando* e *quanto* ordina un cliente acquisito. Senza questa regola il B2B non genera ordini.
2. **Regola vigente.** Nessuna nel Master. Implementata in M12-B04 come **sperimentale** (solo alpha con `SANDBOX_B2B=true`).
3. **Alternative:**
   - (a) un'occasione d'ordine per cliente a ogni finestra di aggregazione (implementata);
   - (b) contratto annuo con consegne periodiche (`private_contract_duration_annate`, `gdo_client_tiers`): più adatto a GDO e PL;
   - (c) ordine solo su proposta del giocatore, accettata con la WTP.
4. **Formula (a):**
   - **Occasioni:** una ogni 24 h reali (`b2b_aggregation_min_window_h`), cioè 7 per annata.
   - **Quantità:** `confezioni = floor((residuo annuo del cliente − richieste aperte della stessa azienda) / finestre residue / netto)`.
   - **Accettazione:** `Pr = 1/(1 + (prezzo/WTPmed)^6)` con `WTPmed = P_cons diretta × channel_WTP` (ristorante 0,68, hotel 0,65, gastronomia 0,70).
   - **Estrazione** unica per (azienda, cliente, finestra), dal seed del mondo.
   - **Scadenza:** offerta + 2 finestre; senza decisione decade senza penalità.
5. **Parametri.** Esistenti; **nuovo** solo «2 finestre di scadenza».
6. **Esempio.** Nocellara latta 5 L a 55 €: WTPmed 67,9 € → Pr 0,78. Un ristorante medio (500 L/annata) richiede 14 latte alla prima finestra.
7. **Raccomandazione: (a) per HoReCa**, già collaudata (integrazione fino all'incasso; e2e 17/17); **(b) per GDO e private label** in M12-B05-B; (c) no, perché permetterebbe di ripetere le proposte finché l'estrazione non è favorevole.
8. **Effetti.** Il B2B diventa un canale reale con domanda finita, concorrenza sul fabbisogno e incasso differito (30 giorni simulati HoReCa).
9. **Arbitraggio.** Estrazione non ripetibile; fabbisogno consumato una volta all'accettazione; nessun ordine senza catalogo e stock reali.
10. **Dipendenze.** DEC-251 (WTP), DEC-261 (numero di clienti), DEC-260 e P0-09 (partenza e arrivo).
11. **Modifiche normative.** Master §10 «B2B e priorità»: paragrafo sulla generazione degli ordini. Balance: `commercial.b2b_offer_due_windows = 2`.

**Delibera:** ☐ (a) HoReCa + (b) GDO/PL · ☐ solo (a) · ☐ correggo frequenza/quantità/scadenza: …

### 1.7 DEC-254 — Base della domanda NPC del fresco (agricoltore)

1. **Problema.** La domanda NPC del fresco è `m × potenziale dei giocatori del distretto`. Un agricoltore solo vende circa il 90% della «propria» domanda e incassa 0,68–0,76 del prezzo seed. È una penalizzazione artificiale dovuta al numero ridotto di giocatori: il frantoio vende invece sfuso a una domanda basata sul potenziale NPC (DEC-246 B).
2. **Regola vigente.** P0-12 alpha: d0_fresco = m × potenziale dei giocatori (m = 1; candidato 1,2).
3. **Alternative:**
   - (a) `d0_fresco = λ_fresco × potenziale NPC`, con λ_fresco = λ (simmetria con lo sfuso);
   - (b) m più alto (oltre 1,2);
   - (c) `d0 = max(m × potenziale dei giocatori; λ_fresco × potenziale NPC)`;
   - (d) prezzo minimo garantito: **escluso dal brief**.
4. **Formula (a).** `d0_fresco = λ × f × (ha_distretto − ha_giocatori) × resa_T`; prezzo con `npcDemandTotal` (ε 1,4 per il fresco da olio, 0,8 per la mensa).
5. **Parametri.** Nessuno nuovo.
6. **Esempio** (λ 0,25):
   - NOCELLARA-02: d0 = 0,25 × 0,10 × 46.900 × 7.000 ≈ 8,2 milioni di kg. Un agricoltore da 55 t usa lo 0,7% e incassa ≈ 0,99 del seed: utile di PM da circa −1.200 a circa +29.000 €/annata.
   - CORATINA-04 (12,2 milioni di kg): 300 agricoltori da 60 t superano d0, quindi il prezzo scende alla guardia 0,45 e la domanda finisce. La saturazione resta, ma solo quando i giocatori sono davvero molti.
7. **Raccomandazione: (a).** Elimina la penalizzazione da pochi giocatori senza prezzi minimi. (b) resta legato al numero di agricoltori e non risolve il caso del giocatore singolo.
8. **Effetti.** Agricoltore praticabile (tabella §3), meno redditizio dell'industriale per capitale impiegato.
9. **Arbitraggio.** NPC→NPC impossibile: l'agricoltore vende al bid ≤ Pbase, il frantoio compra all'ask ≥ Pbase su riserve separate. L'integrata non guadagna vendendo le proprie olive e ricomprandone di NPC.
10. **Dipendenze.** P0-12 (λ).
11. **Modifiche normative.** Regola alpha di P0-12 (base della domanda del fresco). Balance: nessun numero nuovo.

**Delibera:** ☐ (a) · ☐ (b) con m = … · ☐ (c) · ☐ correggo: …

### 1.8 DEC-255 — Prezzo NPC d'acquisto dello sfuso (bid)

1. **Problema.** L'NPC compra lo sfuso a Pbase pieno (ancora Q90 × qualità). L'ancora incorpora già un margine di trasformazione del 25–41% (tabella §2.1), quindi «compro olive NPC → molisco → vendo NPC» rende senza alcun rischio commerciale e domina finché i frantoi per distretto sono pochi.
2. **Regola vigente.** DEC-242 approvato: prezzo pagato dall'NPC = Pbase × (residuo/d0)^(1/ε), mai sopra Pbase.
3. **Alternative:**
   - (a) bid = Pbase × (1 − `packaging.b2b_special_margin_floor`) = **0,95** (parametro esistente: margine minimo dell'intermediario);
   - (b) bid = Pbase × (1 − b2b_target_margin − commissione distributore) = 0,90 (proposta di M12-B04);
   - (c) nessuno sconto, solo λ;
   - (d) riserva d'offerta indipendente dal livello d'impianto.
4. **Formula (a).** `incasso = 0,95 × npcDemandTotal(Pbase, d0, residuo, q)`.
5. **Parametri.** Esistenti.
6. **Esempio** (tabella §2.1): Coratina Q95, EBIT annuo dopo costi variabili, fissi e ammortamento:

   | Sconto | EBIT |
   |---|---:|
   | 0% | 56.200 € |
   | 5% | 36.000 € |
   | 10% | 15.800 € |

   A Q90 il 10% porta in perdita 10 cultivar su 12.
7. **Raccomandazione: (a) 5%, insieme a (c) λ 0,25.** Il 10% rende il frantoio di riferimento a Q90 non praticabile per quasi tutte le cultivar: correggo la mia proposta di M12-B04.
8. **Effetti.** Margine NPC ridotto di circa 20.000 €/annata per frantoio L1; il P2P con gli agricoltori diventa relativamente più conveniente (§2.4).
9. **Arbitraggio.** Lo spread bid/ask si allarga (ask ≥ Pbase, bid ≤ 0,95 Pbase): nessun giro NPC→NPC, nemmeno con DEC-256.
10. **Dipendenze.** DEC-256, P0-12.
11. **Modifiche normative.** Regola alpha di P0-12 (bid NPC dello sfuso); Master §9 alla prossima revisione.

**Delibera:** ☐ (a) 5% · ☐ (b) 10% · ☐ (c) · ☐ (d) · ☐ correggo: …

### 1.9 DEC-256 — Offerta NPC di sfuso e semilavorati (modelli senza terreni)

1. **Problema.** Il confezionatore e il trasformatore senza terreni non hanno materia prima: l'NPC offre solo olive fresche e il P2P fuori distretto richiede P0-09.
2. **Regola vigente.** Master §9: «Prodotti maturi in fusto/IBC acquistabili anche fuori campagna»; seed d'offerta pending (`market.npc_offer_seed_required`); P0-12 alpha approvato solo per il fresco.
3. **Alternative:**
   - (a) offerta NPC con riserva per azienda e tetto condiviso col fresco;
   - (b) solo P2P (attendere P0-09);
   - (c) offerta senza tetto condiviso: **da escludere** (doppio uso della stessa produzione).
4. **Formula (a):**
   - **Riserva:** `o0 = min(k × capacità compatibile (confezionamento o CF) × 45 h, tetto libero)`;
   - **Tetto unico** in kg di olive equivalenti, condiviso col fresco: `f × ha_NPC × resa_T`; lo sfuso consuma `L × 0,916/resa_massica` kg, il semilavorato `kg/resa` (0,9);
   - **Prezzo:** `npcSupplyTotal(Pbase)` ≥ Pbase, con Pbase da DEC-242 (sfuso Q90 EVO) o DEC-244 (semilavorato);
   - **Vincoli:** fusti e IBC interi con reso; ritiro nel distretto; origine `npc_purchase`; divieto di rivendita all'NPC senza trasformazione (vale anche per i lotti NPC dentro un blend venduto all'NPC).
5. **Parametri.** k e f esistenti; nessuna ancora nuova.
6. **Esempio.**

   | Prodotto (riserva 50.000) | Acquisto | Prezzo medio |
   |---|---:|---:|
   | Sfuso Coratina | 5.000 L | 5,86 €/L |
   | Sfuso Coratina | 10.000 L | 6,68 €/L |
   | Sfuso Coratina | 20.000 L | 9,00 €/L |
   | Semilavorato Nocellara GR | 5.000 kg | 4,08 €/kg (P_ref 3,82) |

   Il confezionatore Coratina 1 L ha un costo reale di 5,86 + 0,59 + 0,12 = 6,57 €, contro un floor GDO di 6,54 €: **in pareggio sulla GDO**. Guadagna invece sui canali a WTP più alta: HoReCa (WTPmed 7,79 €) e vendita diretta.
7. **Raccomandazione: (a).** Rende operativo il confezionatore indipendente con margini solo commerciali, mai tramite l'NPC.
8. **Effetti.** Nuovi modelli (confezionatore e trasformatore) praticabili ma dipendenti dalla capacità commerciale. Lo sfuso NPC sottrae tetto al fresco: più confezionatori, meno olive per i frantoi.
9. **Arbitraggio.** ask ≥ Pbase > bid (0,95): nessun giro; nessuna rivendita senza trasformazione; nessun blend di lotti NPC rivenduto all'NPC. Oggi un blend senza cultivar non ha Pbase (`alpha-npc.ts`, riga 224), quindi non è vendibile all'NPC: la regola va resa esplicita.
10. **Dipendenze.** DEC-255, P0-12, regole dei contenitori.
11. **Modifiche normative.** Estensione di P0-12 alpha; Master §9 alla prossima revisione.

**Delibera:** ☐ (a) · ☐ (a) solo sfuso · ☐ (b) · ☐ correggo: …

### 1.10 DEC-257 — Offerta NPC di prodotti confezionati (distributore)

1. **Problema.** Il distributore senza produzione non ha merce da acquistare.
2. **Regola vigente.** Il Master non prevede un fornitore NPC di finiti; la rivendita senza trasformazione non deve generare margine dall'NPC.
3. **Alternative:**
   - (a) nessuna offerta NPC; il distributore compra P2P (P0-09);
   - (b) offerta NPC al prezzo GDO di riferimento con riserva finita.
4. **Formula (b).** `ask ≥ GDO_rif(C_ref)`, riserva finita; rivendita solo sui canali commerciali.
5. **Parametri (b).** Una nuova riserva per i finiti.
6. **Esempio (b).** Coratina 1 L comprato a ≥ 6,54 € e rivenduto in HoReCa a ≤ 7,79 € (WTPmed) o in vendita diretta a ≤ 11,45 €.
7. **Raccomandazione: (a).** (b) introduce una strategia senza produzione che preleva margine dai canali a WTP alta; meglio un mercato P2P fra confezionatori e distributori.
8. **Effetti.** Il distributore resta bloccato fino a P0-09 (anche solo diagonale, per lo stesso distretto).
9. **Arbitraggio (b).** Compravendita senza trasformazione; rischio di concorrenza sleale verso i produttori.
10. **Dipendenze.** P0-09.
11. **Modifiche normative.** Nessuna per (a).

**Delibera:** ☐ (a) · ☐ (b) · ☐ correggo: …

### 1.11 DEC-258 — Domanda del centro vendita diretta

1. **Problema.** Ogni centro attinge gratis all'intero bacino dei privati del distretto: 210.000 L/annata contro i 15.000 di un L1. Con 15.000 € di capex, a capacità piena, rende circa 145.000 € di margine commerciale e circa 105.000 € di utile netto.
2. **Regola vigente.** Master §10: vendita passiva al tick «fino a disponibilità stock, domanda e quota temporale capacità»; bacino dei privati condiviso fra vendita diretta ed e-commerce. Il motore oggi interpreta «domanda» come intero residuo del distretto.
3. **Alternative:**
   - (a) **la domanda del centro è quella dei privati acquisiti** dall'azienda con campagne Social e Search (CPC, conversione, saturazione esistenti), consumata dal bacino condiviso;
   - (b) quota di passaggio senza campagne (nuovo parametro);
   - (c) opex proporzionale al volume (nuovo parametro);
   - (d) (a) più (c).
4. **Formula (a):**
   - privati acquisiti = conversioni della campagna (clic × conversione × (0,5 + rep/100)), come coorti della taglia del bacino;
   - domanda per tick del centro = fabbisogno residuo dei *propri* privati / tick residui;
   - nell'annata successiva restano clienti secondo `commercial.retention` (soddisfazione).
5. **Parametri.** Esistenti: CPC social 0,35, search 0,65, conversione 2,5% e 5%, saturazione 2 ed esponente 1,5, retention a scaglioni.
6. **Esempio** (bacino di 20.000 privati, rep 50):

   | Campagna | Spesa | Clienti acquisiti |
   |---|---:|---:|
   | Social 1.000 € | 1.000 € | 69 |
   | Social 5.000 € | 5.000 € | 271 |
   | Social 10.000 € | 10.000 € | 434 |
   | Social saturata | 12.600 € | 500 |
   | Search saturata | 5.850 € | 250 |

   - Il massimo raggiungibile è circa 750 privati × 10,5 L ≈ **7.900 L/annata** (53% della capacità L1), con circa 18.500 € di campagne.
   - Margine Nocellara: 7.900 × 9,65 ≈ 76.000 € − 18.500 − opex e ammortamento circa 6.000 → **circa 52.000 €/annata**, nel primo anno con una sola azienda nel distretto. Con più centri il bacino si divide.
   - Senza campagne: **0**.
7. **Raccomandazione: (a)**, tutta dentro regole già normate. Rinviare (c) a dopo una misura in alpha.
8. **Effetti.**
   - Il centro richiede marketing (spesa reale) e cresce con la fidelizzazione: il ritorno passa da ×7 a circa ×3,5 il primo anno, poi migliora con la retention.
   - Sblocca anche l'e-commerce: stesso bacino, stesse conversioni, `aov_reference_eur`.
9. **Arbitraggio.** Nessun accesso gratuito; nessuna doppia domanda fra diretta ed e-commerce (bacino unico); campagne con costo marginale crescente.
10. **Dipendenze.** DEC-251. Non dipende dalla capienza del CRM: i privati sono coorti del bacino, non schede del CRM.
11. **Modifiche normative.** Master §10 «Centro vendita»: «domanda = fabbisogno residuo dei privati acquisiti dall'azienda».

**Come evitare che il centro da 15.000 € domini:**
1. domanda solo dai privati acquisiti, con costo marginale crescente (a);
2. bacino condiviso: più centri nello stesso distretto se lo dividono;
3. merce reale: l'olio confezionato costa almeno C_ref (prodotto proprio o sfuso NPC all'ask ≥ Pbase);
4. throughput in pallet equivalenti verificato per formato (§4.3).

**Delibera:** ☐ (a) · ☐ (b) · ☐ (c) · ☐ (d) · ☐ correggo: …

### 1.12 DEC-259 — Ancora GDO per formato

Analisi completa al §4.

1. **Problema.** In 126 referenze su 166 il floor di margine supera l'ancora storica GDO.
2. **Regola vigente.** Master §9: «GDO di riferimento da ancora storica adeguata alle variazioni input/processo e floor di margine `C_ref/(1 − commissione − target)`. Formati diversi ricalcolano il delta BOM e lavorazione».
3. **Alternative:**
   - (a) delta di BOM e lavorazione rispetto al formato di riferimento delle ancore;
   - (b) lasciare il massimo fra ancora e floor (vigente);
   - (c) ricalibrare le ancore: **escluso**.
4. **Formula (a).** `ancora_f = A_netta × netto_f + (BOM_f − BOM_rif × netto_f/netto_rif) + (lav_f − lav_rif × netto_f/netto_rif)`.
5. **Parametri.** Va dichiarato il formato di riferimento delle 62 ancore: è un'informazione, non un valore. Probabile 1 L per l'olio e 1 kg per le olive.
6. **Esempi.** Al §4.
7. **Raccomandazione: (a)**, dopo la dichiarazione del formato di riferimento.
8. **Effetti.** Spiega gran parte della discordanza (BOM per unità netta dei piccoli formati). Restano floor > ancora del 2–4% per l'olio, coerenti col Master.
9. **Arbitraggio.** Nessuno: sono prezzi consigliati, non garantiti.
10. **Dipendenze.** DEC-252.
11. **Modifiche normative.** Balance: `packaging.gdo_legacy_anchor_reference_format`.

**Delibera:** ☐ (a) con formato di riferimento … · ☐ (b) · ☐ correggo: …

### 1.13 DEC-260 — Partenza B2B nello stesso distretto

1. **Problema.** Senza P0-09 nessun ordine B2B parte, anche se il cliente è nello stesso distretto della merce.
2. **Regola vigente.** Master §9: logistica esternalizzata, paga il compratore; «consegna finale a carico cliente, preparazione ordine a carico venditore»; «Ricavo e costo del venduto alla partenza».
3. **Alternative:**
   - (a) partenza consentita verso clienti dello stesso distretto senza tariffa per il venditore; arrivo in attesa del tempo di transito (P0-09 diagonale);
   - (b) partenza bloccata fino a P0-09 (vigente in produzione).
4. **Formula (a).** Alla copertura integrale (o a «pallet pronto» per l'HoReCa sotto pallet): ricavo 4200, COGS 5000, credito 1100 con scadenza dalla partenza; arrivo = partenza + tempo di fascia 1 quando approvato.
5. **Parametri.** Nessuno.
6. **Esempio.** Collaudo M12-B04: 354 latte partite, 33.032 € di credito, incassati automaticamente alla scadenza HoReCa.
7. **Raccomandazione: (a)**, diretta conseguenza del Master §9.
8. **Effetti.** Il B2B locale arriva all'incasso. Fuori distretto resta bloccato.
9. **Arbitraggio.** Nessuno: il prezzo è quello concordato, il trasporto è del cliente.
10. **Dipendenze.** P0-09 diagonale (solo per l'arrivo, l'XP di consegna e la soddisfazione).
11. **Modifiche normative.** Nessuna nel Master (interpretazione conforme); da registrare come decisione.

**Delibera:** ☐ (a) · ☐ (b) · ☐ correggo: …

### 1.14 DEC-261 — Capienza CRM e avvio commerciale con ufficio L1

1. **Problema.** I lead non convertiti occupano la capienza prospect per 2 annate. Un ufficio L1 (50 prospect, 25 clienti; in affitto non ampliabile) ottiene circa 4 clienti, pari a circa 1.700 L/annata, mentre un pallet HoReCa di latte da 5 L contiene 800 L. Collaudo e2e: 3 clienti, ordini sempre sotto pallet, nessuna partenza.
2. **Regola vigente.** Master §10: «Agenti e campagne non superano capacità CRM»; lead per CPL e conversione, durata `lead_duration_annate` = 2; aggregazione 24 h; «pallet misti solo compatibili».

**Le quattro alternative a confronto**

| | (a) Lead non convertito libera la capienza | (b) Aggregazione su più finestre | (c) Pallet misto HoReCa | (d) Ampliamento ufficio in affitto |
|---|---|---|---|---|
| **Regola** | Dopo l'estrazione unica il lead non convertito passa a «perso» e libera il posto (resta nel CRM per la deduplica) | Ordini sotto pallet si cumulano oltre le 24 h fino al pallet o alla scadenza | Referenze diverse dello stesso cliente o territorio sullo stesso pallet equivalente | Livelli d'ufficio superiori anche in affitto |
| **Formula** | prospect occupati = lead attivi non ancora estratti (cioè 0 dopo la campagna) | finestra = min(scadenza dell'ordine, pallet pieno) | pallet equivalenti = Σ unità_i/unità_pallet_i ≥ 1 | canone L2 dal registro |
| **Clienti con L1 (50 prospect a 20 €)** | 4 per campagna da 1.000 €, ripetibile: con 5 campagne circa 20 clienti, circa 8.600 L/annata | invariati (4) | invariati (4) | 20 con L2 (250 prospect) |
| **Costo per il giocatore** | 1.000 € a campagna (spesa reale) | 0 | 0 | canone L2 |
| **Scalabilità** | Lineare nella spesa, limitata da 25 clienti (capienza clienti L1) e dal bacino | Bassa: 4 clienti fanno circa 250 L a finestra, il pallet non si riempie nemmeno in 7 finestre | Media: aiuta chi ha più referenze | Alta, ma è un investimento |
| **Coerenza** | Alta: deduplica e capienza restano; «durata dei lead» vale per i convertibili, cioè per chi ha l'estrazione | Contrasta con la finestra di 24 h approvata (P0-16) | Coerente: il Master già ammette pallet misti compatibili, va solo definita la compatibilità | Contrasta con la regola sugli affitti (solo complessi completi, niente ampliamenti) |

3. **Raccomandazione: (a) + (c).** (a) rende praticabile l'avvio con un L1 senza garantire clienti: ogni cliente costa circa 250 € di lead e la capienza clienti (25) resta il tetto. (c) permette di raggiungere il pallet con un assortimento. Con (a), 25 clienti HoReCa fanno circa 10.700 L/annata, cioè circa 1.500 L per finestra: quasi 2 pallet di latte. Il canale diventa praticabile ma piccolo.
4. **Parametri.** Nessuno nuovo per (a). Per (c) la regola di compatibilità: stesso cliente o stessa finestra e territorio, qualsiasi referenza HoReCa.
5. **Arbitraggio.** Nessuno: i clienti restano un bacino finito e condiviso; il costo per lead è reale.
6. **Dipendenze.** DEC-253; P0-16 (finestra).
7. **Modifiche normative.** Master §10: «il lead non convertito esce dalla capienza prospect dopo l'estrazione»; definizione di pallet misto HoReCa.

**Delibera:** ☐ (a) + (c) · ☐ solo (a) · ☐ (b) · ☐ (d) · ☐ correggo: …

## 2. Mercato NPC

**Principio proposto.** Gli NPC danno liquidità e sbocchi limitati e non devono essere sistematicamente più convenienti del P2P. Tre strumenti: ask ≥ Pbase, bid ≤ 0,95 Pbase (DEC-255), pool finiti per distretto.

### 2.1 Sconto sullo sfuso per le 12 cultivar e margini industriali

**Ipotesi del calcolo:**
- frantoio L1 con le misure della simulazione completa: 293,5 t di olive NPC per annata con premio medio d'acquisto ×1,179 sul seed (misurato su Coratina);
- molitura L1 0,14 €/kg; kg di olive per litro = 0,916 / resa massica;
- costi fissi 31.400 €/annata: affitto 20.700, amministrazione 6.255, costi diretti 2.531, ammortamento 1.934;
- EBIT prima delle imposte.

**Struttura dell'ancora (Q90):**

| Cultivar | Olive seed €/kg | kg/L | Ancora sfuso €/L | Olive al seed €/L | Molitura rif. €/L | **Margine incorporato** €/L (% dell'ancora) |
|---|---:|---:|---:|---:|---:|---:|
| Nocellara | 1,170 | 5,73 | 9,61 | 6,70 | 0,54 | 2,37 (24,7%) |
| Cerignola | 0,320 | 7,63 | 5,34 | 2,44 | 0,73 | 2,17 (40,6%) |
| Coratina | 0,795 | 4,16 | 5,21 | 3,31 | 0,40 | 1,50 (28,8%) |
| Leccino | 0,733 | 5,09 | 5,99 | 3,73 | 0,48 | 1,78 (29,7%) |
| Picual | 0,567 | 4,16 | 4,12 | 2,36 | 0,40 | 1,36 (33,0%) |
| Arbequina | 0,584 | 4,82 | 4,85 | 2,82 | 0,46 | 1,58 (32,5%) |
| Hojiblanca | 0,566 | 5,09 | 5,01 | 2,88 | 0,48 | 1,65 (32,9%) |
| Manzanilla | 0,430 | 5,39 | 4,46 | 2,32 | 0,51 | 1,63 (36,6%) |
| Koroneiki | 0,611 | 4,36 | 4,53 | 2,67 | 0,41 | 1,45 (32,0%) |
| Tsounati | 0,762 | 4,16 | 5,05 | 3,17 | 0,40 | 1,48 (29,3%) |
| Kalamon | 0,480 | 4,82 | 4,28 | 2,31 | 0,46 | 1,50 (35,2%) |
| Chalkidiki | 0,400 | 5,73 | 4,54 | 2,29 | 0,54 | 1,71 (37,6%) |

**EBIT annuo del frantoio L1 per sconto del bid:**

| Cultivar | Bid −10% €/L | Costo variabile €/L | EBIT Q90 0% | Q90 −5% | Q90 −10% | EBIT Q95 0% | Q95 −5% | Q95 −10% |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| Nocellara | 8,65 | 8,70 | 15.490 | −9.153 | −33.796 | 64.777 | 37.669 | 10.562 |
| Cerignola | 4,80 | 3,95 | 21.948 | 11.688 | 1.429 | 42.467 | 31.181 | 19.896 |
| Coratina | 4,69 | 4,49 | 19.487 | 1.132 | −17.223 | 56.196 | 36.006 | 15.816 |
| Leccino | 5,39 | 5,11 | 19.407 | 2.129 | −15.149 | 53.963 | 34.957 | 15.951 |
| Picual | 3,70 | 3,37 | 21.378 | 6.874 | −7.631 | 50.388 | 34.433 | 18.477 |
| Arbequina | 4,37 | 3,99 | 20.793 | 6.024 | −8.746 | 50.332 | 34.086 | 17.839 |
| Hojiblanca | 4,51 | 4,11 | 20.795 | 6.337 | −8.121 | 49.712 | 33.808 | 17.904 |
| Manzanilla | 4,02 | 3,49 | 21.773 | 9.619 | −2.535 | 46.081 | 32.711 | 19.342 |
| Koroneiki | 4,08 | 3,75 | 20.864 | 5.624 | −9.616 | 51.344 | 34.580 | 17.816 |
| Tsounati | 4,54 | 4,32 | 19.761 | 1.964 | −15.834 | 55.356 | 35.779 | 16.202 |
| Kalamon | 3,85 | 3,40 | 21.654 | 8.641 | −4.372 | 47.680 | 33.366 | 19.051 |
| Chalkidiki | 4,09 | 3,50 | 21.874 | 10.234 | −1.406 | 45.154 | 32.350 | 19.546 |

**Letture:**
- A Q90 lo sconto del 10% porta in perdita 10 cultivar su 12 (Nocellara −34.000 €); al 5% restano tutte non negative tranne la Nocellara (−9.000 €, per le olive care).
- Con olio di qualità (Q95) il margine resta ampio anche col 10%: la redditività premia la qualità, non solo il volume.
- Il calcolo è a volume costante. Con lo sconto l'acquirente razionale compra meno, con un premio medio d'acquisto più basso, quindi le perdite sono sovrastimate.
- **Raccomandazione: 5%** (DEC-255 a).

### 2.2 Doppi premi di qualità

| Punto | Esito |
|---|---|
| Fresco venduto (nodi del fresco) e olio venduto (nodi dell'olio) | Transazioni distinte, nessun doppio premio sulla stessa merce |
| Olive NPC acquistate a Q85 (riferimento del fresco) e pagate senza moltiplicatore | Corretto |
| **Ancora per cultivar a Q90 e Q tipica della cultivar** | **Rischio da deliberare.** Con olive NPC a Q85 la Coratina produce olio a circa Q97: ×1,14–1,17 sistematico sull'ancora. Il premio della cultivar è sia nel livello dell'ancora sia nella Q tipica alta. Alternative: (i) accettarlo, perché la qualità del profilo è un tratto voluto della cultivar; (ii) normalizzare i nodi alla Q tipica della cultivar (nuovo dato per cultivar). Consiglio (i), da rivedere dopo il collaudo multiplayer |
| Pass-through dello sfuso | Usa la quotazione del fresco senza qualità: nessun doppio premio |
| Semilavorato (DEC-244-Q) | Una sola volta sul semilavorato |
| C_ref | Contenuto a Q90; nessuna qualità nel prezzo al consumo |

### 2.3 Spread NPC bid/ask

| Merce | Ask NPC (giocatore compra) | Pbase | Bid NPC (giocatore vende) | Spread |
|---|---:|---:|---:|---:|
| Olive da olio Coratina, vigente | 0,9375 €/kg (media su 293,5 t) | 0,795 | 0,60 (agricoltore solo, m 1,2) | 0,34 €/kg (43% del seed) |
| Olive da olio Coratina, con DEC-254 | 0,9375 | 0,795 | ≈ 0,79 (0,7% della domanda) | 0,15 €/kg |
| Sfuso Coratina Q90, con DEC-255 e DEC-256 | 5,86 €/L (5.000 L) | 5,21 | ≤ 4,95 | ≥ 0,91 €/L |
| Semilavorato Nocellara GR, con DEC-256 | 4,08 €/kg (5.000 kg) | 3,82 | ≤ 3,82 (DEC-244 vigente) | ≥ 0,26 €/kg |

Ask ≥ Pbase ≥ bid sempre (guardie 0,45–2,5): **nessun arbitraggio NPC→NPC senza trasformazione**.

### 2.4 Convenienza relativa del P2P

Nel modello di popolazione (M12-B04) lo spread fra ciò che il frantoio paga all'NPC e ciò che l'agricoltore incassa dall'NPC è di 0,20–0,40 €/kg, contro un trasporto locale del fresco di 0,005 €/kg. Qualunque prezzo P2P dentro lo spread conviene a entrambi.
- Con DEC-254 lo spread si riduce a circa 0,15 €/kg: il P2P resta conveniente, ma l'agricoltore non dipende più da esso per sopravvivere.
- Con DEC-255 il frantoio ha un motivo in più per vendere sfuso P2P o con canali commerciali.
- Il P2P del fresco nello stesso distretto è già possibile (trasporto locale approvato); lo sfuso e i confezionati P2P richiedono P0-09 (anche solo la diagonale per lo stesso distretto).

### 2.5 Arbitraggio con blend o riclassificazione

| Percorso | Esito |
|---|---|
| Riclassificazione | La classe deriva solo dal tetto di Q (DEC-247): nessun fattore di classe, impossibile alzare il prezzo cambiando classe |
| Blend di lotti NPC venduto all'NPC | Oggi impossibile di fatto: il blend non ha cultivar, quindi nessun Pbase (`alpha-npc.ts`, riga 224). **Da scrivere come regola**: «i lotti d'origine NPC non trasformati, anche miscelati, non sono rivendibili all'NPC» |
| Blend con lampante | Escluso dal vincolo di DEC-247-NF |
| Blend venduto sui canali commerciali | Ammesso: margine solo commerciale (WTP del blend), domanda finita |

### 2.6 Apertura dell'offerta NPC di sfuso e semilavorati (DEC-256)

**Effetti:**
- il confezionatore indipendente diventa praticabile, in pareggio sulla GDO e con margine sui canali a WTP alta;
- il tetto condiviso fa sì che ogni litro di sfuso NPC tolga 4,2 kg di olive (Coratina) all'offerta per i frantoi: nessuna produzione usata due volte.

**Condizioni per l'operatività del confezionatore:**
- DEC-256 approvata;
- almeno un canale di vendita fra centro vendita con DEC-258, HoReCa con DEC-253 e DEC-261, GDO e PL con DEC-253 (b);
- packaging (già acquistabile).

### 2.7 Crescita progressiva da 100 a 10.000 aziende (P0-12)

**Distribuzione non uniforme nei 48 distretti** (ettari da 14.900 a 182.000; mediana 78.900). Aziende attive per distretto:

| Aziende totali | Proporzionale agli ettari: max | mediana | min | Concentrata (Zipf): max | mediana | min |
|---:|---:|---:|---:|---:|---:|---:|
| 100 | 5 | 2 | 0 | 22 | 1 | 0 |
| 1.000 | 49 | 21 | 4 | 224 | 9 | 5 |
| 2.500 | 123 | 53 | 10 | 561 | 23 | 12 |
| 10.000 | 493 | 214 | 40 | 2.243 | 93 | 47 |

**Esito per distretto**, con il modello di popolazione di M12-B04 (composizione equilibrata, solo controparti NPC, λ = λ_semi):

| Aziende nel distretto | λ 0,25: €/L sfuso · margine FR · FR in perdita | λ 0,5 | λ 1 |
|---:|---|---|---|
| 1–10 | 5,9–5,5 · +46.000…+95.000 · 0 | 6,0–5,7 · +75.000…+105.000 · 0 | 6,1–5,9 · +94.000…+111.000 · 0 |
| 25 | 5,17 · +31.000 · 2/5 | 5,43 · +56.000 · 0/5 | 5,70 · +80.000 · 0/5 |
| 50 | 5,04 · −10.000 · 8/10 | 5,17 · +7.500 · 6/10 | 5,42 · +37.000 · 0/10 |
| 100 | 4,76 · −10.000 · 16/20 | 5,01 · +3.000 · 13/20 | 5,16 · +23.000 · 9/20 |
| 250 | 4,19 · −25.000 · 47/50 | 4,70 · −21.000 · 46/50 | 4,96 · −13.000 · 42/50 |
| 500 | 3,65 · −27.000 · 97/100 | 4,17 · −25.000 · 97/100 | 4,67 · −21.000 · 91/100 |
| 1.000 | 3,24 · tetto esaurito, 83% senza riserva | 3,61 · 83% senza riserva | 4,12 · 83% senza riserva |
| 2.500 | 3,22 (guardia) · 94% senza riserva | 3,22 · 94% | 3,42 · 94% |

**Lettura.**
- Nelle fasi iniziali (100–1.000 aziende) quasi tutti i distretti hanno meno di 25 aziende: l'NPC è molto redditizio per i primi industriali qualunque sia λ. È il periodo della strategia dominante, da attenuare con DEC-255 (5%).
- Oltre 50–100 aziende per distretto l'NPC smette di sostenere l'industria da solo: il P2P deve diventare il mercato principale, coerentemente col principio.
- Nei distretti molto affollati (Zipf, 10.000 aziende) il tetto si esaurisce e i nuovi entranti non hanno riserva NPC: incentivo naturale a spostarsi in altri distretti.

**Fisso o dinamico?**
- **Valori fissi** per parametro, con la dinamica che già esiste: il potenziale NPC si riduce man mano che i giocatori acquistano ettari (ha_distretto − ha_giocatori) e i pool sono finiti per distretto.
- **Dinamico** (λ che cresce con le aziende attive):
  - rischio di aziende fittizie create per gonfiare la domanda;
  - prezzi poco prevedibili per il giocatore;
  - domanda NPC che cresce col numero di giocatori, contraria al principio «sbocco limitato».

  Sconsigliato.
- Unico meccanismo dinamico accettabile: revisione **amministrativa** dei parametri a fine annata, con versione del Balance, se il collaudo multiplayer mostra squilibri.

## 3. Redditività agricola per ettaro (DEC-254)

**Ipotesi:**
- resa T del registro;
- costi agricoli misurati nelle simulazioni: mensa 2.420 €/ha più raccolta manuale misurata 0,672 €/kg (con congestione e supporto); olio 2.634 €/ha più scuotitore 750 €/ha;
- 94% del raccolto idoneo alla mensa;
- ricavo al prezzo seed × fattore di realizzo. **Nessun prezzo minimo:** il realizzo dipende dalla domanda.

Fattori di realizzo:
- 0,75 = vigente (agricoltore solo, m 1–1,2, misurato);
- 0,90 = DEC-254 con un distretto mediamente popolato;
- 1,00 ≈ DEC-254 con un agricoltore solo.

| Cultivar | Uso | Resa kg/ha | Seed €/kg | Raccolta €/ha | Margine €/ha a 1,00 | a 0,90 | a 0,75 |
|---|---|---:|---:|---:|---:|---:|---:|
| Nocellara | mensa | 7.000 | 1,846 | 4.704 | 5.514 | 4.250 | 2.354 |
| Nocellara | olio | 7.000 | 1,170 | 750 | 4.805 | 3.986 | 2.757 |
| Cerignola | mensa | 6.000 | 2,111 | 4.032 | 5.569 | 4.367 | 2.563 |
| Cerignola | olio | 6.000 | 0,320 | 750 | −1.464 | −1.656 | −1.944 |
| Kalamon | mensa | 6.500 | 1,850 | 4.368 | 4.702 | 3.553 | 1.830 |
| Kalamon | olio | 6.500 | 0,480 | 750 | −264 | −576 | −1.044 |
| Chalkidiki | mensa | 7.500 | 1,521 | 5.040 | 3.443 | 2.352 | 717 |
| Chalkidiki | olio | 7.500 | 0,400 | 750 | −384 | −684 | −1.134 |
| Manzanilla | mensa | 8.000 | 1,282 | 5.376 | 2.051 | 1.066 | −410 |
| Manzanilla | olio | 8.000 | 0,430 | 750 | 55 | −288 | −804 |
| Hojiblanca | mensa | 7.500 | 1,262 | 5.040 | 1.691 | 776 | −596 |
| Hojiblanca | olio | 7.500 | 0,566 | 750 | 860 | 435 | −201 |
| Tsounati | olio | 8.000 | 0,762 | 750 | 2.711 | 2.101 | 1.187 |
| Coratina | olio | 6.500 | 0,795 | 750 | 1.782 | 1.265 | 490 |
| Leccino | olio | 7.000 | 0,733 | 750 | 1.746 | 1.232 | 463 |
| Picual | olio | 7.500 | 0,567 | 750 | 867 | 442 | −195 |
| Koroneiki | olio | 6.500 | 0,611 | 750 | 586 | 189 | −406 |
| Arbequina | olio | 6.000 | 0,584 | 750 | 119 | −231 | −756 |

**Letture:**
- **Strategia inefficiente o Balance?**
  - La perdita di PM nelle simulazioni (−1.226 €/annata su 10 annate) deriva per circa due terzi dal realizzo 0,68–0,75 (struttura del mercato, DEC-254) e per un terzo dalla resa raccolta inferiore alla T (5,9 contro 7,0 t/ha, strategia e annate).
  - Al realizzo 0,90 tutte le cultivar da mensa sono positive.
- **Tratto del Balance da confermare.** Le cultivar a frutto piccolo (Manzanilla, Hojiblanca, 5 g) restano marginali perché la raccolta manuale costa per kg come le altre, mentre il prezzo seed è più basso. Le cultivar a doppia attitudine da olio poco pagate (Cerignola, Kalamon, Chalkidiki) non hanno alternativa olearia.
- **Scenari riprodotti** (M12-B03, Nocellara T, 10 ha):

  | Scenario | Risultato |
  |---|---|
  | Prudente, senza irrigazione, m 1,2 | −3.034 €/annata |
  | Ottimizzato, programma completo, m 1,2 | −1.226 €/annata su 10 annate |
  | Con DEC-254 (stima analitica) | circa +29.000 €/annata |

- **Confronto con l'industria.** 10 ha di Nocellara mensa con DEC-254 rendono circa 40.000–55.000 €/annata prima delle imposte su circa 22.000 € di capitale investito. Il frantoio L1 rende circa 32.000–38.000 € di EBIT su circa 117.000 € di capitale (Q95, sconto 5%). Praticabile, ma meno scalabile: l'ettaro non si moltiplica come la capacità d'impianto.

## 4. C_ref e packaging (DEC-259)

### 4.1 Sei esempi

Componenti in € per confezione:
- il «netto» del registro (`packaging.formats.netto`) è l'unica unità netta: per le olive il registro **non distingue peso netto e sgocciolato**, quindi il contenuto è calcolato sul netto (da deliberare: il netto delle olive è sgocciolato?);
- primario = prezzo dell'imballo del formato; secondario = cartone/unità + pallet/unità;
- commissione GDO 1,5%, target 8%.

| Referenza | Netto | Contenuto | Primario | Secondario | Lavorazione | C_ref | Ancora GDO (netta × netto) | Floor GDO | GDO usato | Floor/ancora |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| Coratina olio 500 ml (PK05) | 0,5 L | 2,604 | 0,350 | 0,021 | 0,060 | 3,035 | 3,130 | 3,353 | floor | **+7,1%** |
| Coratina olio 750 ml | — | — | — | — | — | — | — | — | — | **formato assente dal registro** (`packaging.formats` ha solo 500 ml, 1 L, 5 L, 1.000 L) |
| Coratina olio 1 L (PK06) | 1 L | 5,208 | 0,550 | 0,042 | 0,120 | 5,919 | 6,260 | 6,541 | floor | +4,5% |
| Coratina olio latta 5 L (PK07) | 5 L | 26,039 | 2,500 | 0,081 | 0,600 | 29,220 | 31,301 | 32,287 | floor | +3,2% |
| Nocellara GR intere 500 g (PK01) | 0,5 kg | 1,912 | 0,700 | 0,022 | 0,075 | 2,709 | 2,477 | 2,993 | floor | **+20,9%** |
| Nocellara GR intere 1 kg (PK02) | 1 kg | 3,824 | 0,950 | 0,042 | 0,150 | 4,966 | 4,953 | 5,487 | floor | +10,8% |
| Nocellara GR intere secchiello 10 kg (PK03, B2B) | 10 kg | 38,239 | 3,200 | 0,083 | 1,500 | 43,022 | 49,530 | 47,539 | **ancora** | −4,0% |

Il margine è implicito nel prezzo GDO: (GDO − C_ref − commissione) / GDO; al floor vale 8% per costruzione.

### 4.2 Origine della discordanza delle 126 referenze

1. **Imballo per unità netta decrescente col formato.**
   - Olio: 0,70 €/L (500 ml) → 0,55 (1 L) → 0,50 (5 L).
   - Olive: 1,40 €/kg (500 g) → 0,95 (1 kg) → 0,32 (10 kg).
   - Patè 180 g: 2,78 €/kg.

   L'ancora per unità netta è unica per referenza e quindi sottostima i piccoli formati e sovrastima i grandi (il secchiello da 10 kg è l'unico caso con ancora > floor). Il Master chiede proprio il ricalcolo del delta BOM per formato: è un'**incompatibilità di formato** dell'implementazione B03, non un errore delle ancore.
2. **Margine storico delle ancore inferiore al target.** Anche al formato di riferimento (1 L o 1 kg) il floor supera l'ancora del 2–11%. È coerente col Master: vale il massimo dei due.
3. **Nessuna duplicazione dei costi**: contenuto una volta, commissione solo nel prezzo del canale, preparazione B2B nulla (DEC-252). **Nessun errore dimensionale**: €/unità netta × netto = €/confezione, verificato.

**Distribuzione:**

| Linea | Floor > ancora | Mediana |
|---|---:|---:|
| Olio | 24/24 | +4% |
| Olive CF (esclusi patè) | 80/120 | +10–11% |
| Patè | 10/10 | +37% |
| ST | 12/12 | +15% |

**Raccomandazione.** Nessuna correzione delle ancore. Applicare DEC-259 (a) quando dichiari il formato di riferimento delle ancore.

## 5. P0-09 — Logistica

1. **Problema.** Senza distanze non partono spedizioni fra distretti, trasferimenti, P2P di sfuso e confezionati, consegne e commesse consortili.
2. **Regola vigente.**
   - Master §9: «Distanza da `logistics.distance_matrix_km` validata, tariffa e tempo per fascia; sconto per pallet; nessuna tariffa geografica inventata».
   - Balance: fasce, tariffe, tempi e sconti approvati; matrice pending («48x48 fixed validated distance matrix absent; no invented route costs»).
3. **Alternative.** Per punto, nella tabella sotto.
4. **Formula di trasporto** (esistente):
   - `fascia = prima soglia ≥ km`;
   - `costo = eur_per_pallet[fascia] × pallet_eq × (1 − sconto(pallet_eq))`;
   - `tempo = real_minutes[fascia]`;
   - pallet equivalenti: fusti 4 per pallet, IBC 1, fresco 480 kg.
5. **Parametri del registro:**

   | Fascia (km) | ≤ 50 | ≤ 150 | ≤ 300 | ≤ 600 | ≤ 1.000 | ≤ 1.500 | ≤ 2.500 | oltre |
   |---|---:|---:|---:|---:|---:|---:|---:|---:|
   | € per pallet | 15 | 25 | 40 | 60 | 85 | 110 | 150 | 200 |
   | Minuti reali | 2 | 5 | 10 | 30 | 60 | 120 | 240 | 360 |

   Sconto per pallet della stessa spedizione: 1 → 0%, 5 → 10%, 10 → 20%, 20 → 30%, 33 → 40%, 66 → 45%, 100 → 50%.
6. **Esempio** (solo meccanica, nessuna distanza): 10 pallet in fascia ≤ 150 km = 10 × 25 × (1 − 0,20) = **200 €**, 5 minuti reali.

**Decisioni logistiche**

| Voce | Alternative | Raccomandazione |
|---|---|---|
| **Distanza interna al distretto (diagonale)** | (a) fascia 1 esistente: 15 €/pallet e 2 min, senza km; (b) distanza media interna da più punti OSRM per distretto | **(a)**: nessun numero nuovo |
| **Distanze stradali** | (a) OSRM in locale su estratto OSM datato; (b) openrouteservice | **(a)**: riproducibile, licenza ODbL |
| **Tempi di percorrenza** | (a) dalla fascia (`real_minutes`, approvati); (b) dalla durata OSRM | **(a)**: la durata OSRM resta come controllo |
| **Tratte marittime** | (a) km marittimi equiparati ai km stradali per la fascia; (b) fascia sui km stradali più tariffa marittima per pallet (nuova) | **(a)** per l'alpha (nessun numero nuovo), rivedibile; interessa 336 coppie con Sicilia o Creta |
| **Collegamenti internazionali** | (a) minor tempo, traghetti ammessi; (b) solo terra se esiste | **(a)**: per Italia–Grecia sceglie di norma i traghetti adriatici |
| **Tariffe** | Fasce e sconti approvati | Invariate |
| **Tolleranze** | Disuguaglianza triangolare: (a) 10%; (b) 5% | **(a) 10%**: i traghetti creano deviazioni legittime |
| **Fonti geografiche** | OSM via Geofabrik (data e SHA-256 dell'estratto), OSRM v5.27.1 profilo `car.lua`, Nominatim per la geocodifica | Come proposto |
| **Validazione** | `scripts/m12/validate-distance-matrix.py`: copertura 1.176 coppie, valori, tracciabilità, tratte insulari, triangolo | Più la tua conferma delle 48 località |

7. **Raccomandazione.** Approvare **subito** la diagonale (a) e il metodo; calcolare la matrice su una macchina con rete; pubblicarla solo dopo la validazione.
8. **Effetti.**

   | Sblocco | Con la sola diagonale | Con la matrice completa |
   |---|---|---|
   | Arrivo e conferma delle consegne B2B nel distretto (XP, soddisfazione → fidelizzazione) | ✔ | ✔ |
   | P2P di sfuso e confezionati fra aziende dello stesso distretto | ✔ | ✔ |
   | Trasferimenti fra sedi nello stesso distretto | ✔ | ✔ |
   | E-commerce verso i privati del distretto (con DEC-258) | ✔ | ✔ |
   | Distributore (DEC-257 a) nel distretto | ✔ | ✔ |
   | Spedizioni B2B e P2P fra distretti, conferimento fuori distretto | — | ✔ |
   | Trasferimenti fra sedi di distretti diversi, resi di contenitori a carico del proprietario | — | ✔ |
   | Aste di impianti con trasporto, commesse consortili | — | ✔ (più fattibilità P0-12) |

9. **Arbitraggio.** Nessuno: il costo è sempre a carico del compratore e calcolato dalla fascia; senza matrice niente stime.
10. **Dipendenze.** Nessuna per la diagonale; rete esterna per la matrice.
11. **Modifiche normative.** Balance: `logistics.distance_matrix_km` (con hash), `logistics.intra_district_band = 1`; Master §9: tratte marittime e regola internazionale.

**Script:**
- **Percorso:** `scripts/m12/p0-09-osrm.py`.
- **Dipendenze:** solo Python 3 standard; un server OSRM raggiungibile (Docker `ghcr.io/project-osrm/osrm-backend:v5.27.1` con estratto Geofabrik processato da `osrm-extract -p /opt/car.lua`, `osrm-partition`, `osrm-customize`, `osrm-routed --algorithm mld`); accesso a Nominatim, oppure `--coords` con coordinate già validate.
- **Comando:**
  ```
  python3 scripts/m12/p0-09-osrm.py --osrm http://localhost:5000 \
    --out docs/m12/P0-09_matrice_osrm.csv --raw docs/m12/osrm-raw \
    --verificato-da "<nome>" --regola tempo [--diagonale-fascia1] \
    --fonte "OSM Geofabrik europe <data> sha256 <hash>; OSRM v5.27.1 car.lua"
  python3 scripts/m12/validate-distance-matrix.py docs/m12/P0-09_matrice_osrm.csv --tolleranza 0.10
  ```
- **Output:**
  - CSV con colonne `from_district, to_district, km, modalita, km_marittimi, fonte, data_verifica, verificato_da, note` (1.176 righe: 48 diagonali e 1.128 coppie; note con variante, durata OSRM, SHA-256 della risposta, regola);
  - `*.coordinate.csv` (district_id, lat, lon, osm_id) da validare;
  - cartella delle risposte JSON grezze.
- **Distanze calcolate: nessuna.** Da questo ambiente OSM e OSRM non sono raggiungibili.

**Le 48 località rappresentative** (`docs/m12/P0-09_distretti.csv`; coordinate del Balance = solo punto climatico, **non** logistico):

| Distretto | Paese | Località | Ettari | Coordinate del Balance (non logistiche) | Isola |
|---|---|---|---:|---|---|
| IT-NOCELLARA-01 | Italia | Castelvetrano | 117150 | 37.68, 12.79 | Sicilia |
| IT-NOCELLARA-02 | Italia | Palermo | 46900 | 38.12, 13.36 | Sicilia |
| IT-NOCELLARA-03 | Italia | Agrigento | 46900 | 37.31, 13.58 | Sicilia |
| IT-NOCELLARA-04 | Italia | Catania | 23450 | 37.5, 15.09 | Sicilia |
| IT-CERIGNOLA-01 | Italia | Cerignola | 28900 | 41.27, 15.9 | — |
| IT-CERIGNOLA-02 | Italia | Stornara | 20650 | 41.29, 15.77 | — |
| IT-CERIGNOLA-03 | Italia | Orta Nova | 18200 | 41.33, 15.71 | — |
| IT-CERIGNOLA-04 | Italia | Trinitapoli | 14900 | 41.36, 16.09 | — |
| IT-CORATINA-01 | Italia | Corato | 145600 | 41.15, 16.41 | — |
| IT-CORATINA-02 | Italia | Andria | 104050 | 41.23, 16.3 | — |
| IT-CORATINA-03 | Italia | Canosa di Puglia | 91550 | 41.22, 16.06 | — |
| IT-CORATINA-04 | Italia | Ruvo di Puglia | 74900 | 41.12, 16.49 | — |
| IT-LECCINO-01 | Italia | Greve in Chianti | 160750 | 43.58, 11.31 | — |
| IT-LECCINO-02 | Italia | Spoleto | 114850 | 42.74, 12.74 | — |
| IT-LECCINO-03 | Italia | Loreto Aprutino | 101050 | 42.43, 13.99 | — |
| IT-LECCINO-04 | Italia | Jesi | 82700 | 43.52, 13.24 | — |
| ES-PICUAL-01 | Spagna | Martos | 180250 | 37.72, -3.97 | — |
| ES-PICUAL-02 | Spagna | Baeza | 128750 | 37.99, -3.47 | — |
| ES-PICUAL-03 | Spagna | Úbeda | 113300 | 38.01, -3.37 | — |
| ES-PICUAL-04 | Spagna | Villacarrillo | 92700 | 38.12, -3.08 | — |
| ES-ARBEQUINA-01 | Spagna | Les Garrigues (Arbeca) | 148400 | 41.54, 0.92 | — |
| ES-ARBEQUINA-02 | Spagna | Siurana (Riudoms) | 106050 | 41.14, 1.05 | — |
| ES-ARBEQUINA-03 | Spagna | Bajo Aragón (Alcañiz) | 93300 | 41.05, -0.13 | — |
| ES-ARBEQUINA-04 | Spagna | Campo de Níjar (Níjar) | 76350 | 36.97, -2.21 | — |
| ES-HOJIBLANCA-01 | Spagna | Lucena | 182000 | 37.41, -4.49 | — |
| ES-HOJIBLANCA-02 | Spagna | Antequera | 130000 | 37.02, -4.56 | — |
| ES-HOJIBLANCA-03 | Spagna | Estepa | 114400 | 37.29, -4.88 | — |
| ES-HOJIBLANCA-04 | Spagna | Loja | 93600 | 37.17, -4.15 | — |
| ES-MANZANILLA-01 | Spagna | Utrera | 43350 | 37.18, -5.78 | — |
| ES-MANZANILLA-02 | Spagna | Arahal | 31000 | 37.26, -5.55 | — |
| ES-MANZANILLA-03 | Spagna | Mairena del Alcor | 27250 | 37.37, -5.75 | — |
| ES-MANZANILLA-04 | Spagna | Morón de la Frontera | 22300 | 37.12, -5.45 | — |
| GR-KORONEIKI-01 | Grecia | Koroni | 161250 | 36.8, 21.96 | — |
| GR-KORONEIKI-02 | Grecia | Sitia | 115200 | 35.21, 26.1 | Creta |
| GR-KORONEIKI-03 | Grecia | Kissamos | 101350 | 35.49, 23.65 | Creta |
| GR-KORONEIKI-04 | Grecia | Pyrgos | 82950 | 37.67, 21.44 | — |
| GR-TSOUNATI-01 | Grecia | Kandanos | 78900 | 35.33, 23.74 | Creta |
| GR-TSOUNATI-02 | Grecia | Anogeia | 56400 | 35.29, 24.88 | Creta |
| GR-TSOUNATI-03 | Grecia | Sparta | 49600 | 37.07, 22.43 | — |
| GR-TSOUNATI-04 | Grecia | Tripoli | 40600 | 37.51, 22.37 | — |
| GR-KALAMON-01 | Grecia | Kalamata | 41750 | 37.04, 22.11 | — |
| GR-KALAMON-02 | Grecia | Gytheio | 29800 | 36.76, 22.56 | — |
| GR-KALAMON-03 | Grecia | Agrinio | 26250 | 38.62, 21.41 | — |
| GR-KALAMON-04 | Grecia | Stylida | 21500 | 38.92, 22.61 | — |
| GR-CHALKIDIKI-01 | Grecia | Polygyros | 38800 | 40.38, 23.44 | — |
| GR-CHALKIDIKI-02 | Grecia | Ormylia | 27700 | 40.29, 23.54 | — |
| GR-CHALKIDIKI-03 | Grecia | Olynthos | 24400 | 40.29, 23.34 | — |
| GR-CHALKIDIKI-04 | Grecia | Nea Moudania | 20000 | 40.24, 23.28 | — |

**Delibera:**
- diagonale ☐ (a) · ☐ (b);
- mare ☐ (a) · ☐ (b) con tariffa …;
- internazionali ☐ (a) · ☐ (b);
- tolleranza ☐ 10% · ☐ …;
- località ☐ approvate · ☐ correggo: ….

## 6. P0-12 — Parametri del mercato NPC

1. **Problema.** Il seed d'offerta e la domanda NPC (`market.npc_offer_seed_required`) non sono calibrati per il multiplayer.
2. **Regola vigente (alpha, approvata):**
   - offerta: o0 = min(k × capacità compatibile × 45 h, tetto libero) con tetto = f × ha_NPC × resa_T, al primo arrivo;
   - domanda: fresco m × potenziale dei giocatori; sfuso λ × potenziale NPC (DEC-246 B); semilavorati λ_semi × potenziale NPC;
   - valori alpha: k 1, f 0,10, m 1, λ 1, λ_semi 1.
3. **Alternative.** Valori fissi (raccomandati) o dinamici (§2.7).
4. **Formule.** Quelle del punto 2; con DEC-254 la domanda del fresco diventa λ × potenziale NPC; con DEC-255 il bid dello sfuso è × 0,95; con DEC-256 l'offerta di sfuso e semilavorati usa lo stesso tetto.
5. **Raccomandazione:**

   | Parametro | Valore | Motivo |
   |---|---:|---|
   | k | 1,0 | Con 0,5 il frantoio compra in fondo alla curva (utile −62%); con 1,5 cresce lo spread senza vincoli |
   | f | 0,10 | Quasi ininfluente fino a 250 aziende per distretto; si satura solo nei distretti molto affollati |
   | m | **sostituito** da DEC-254 (λ_fresco = λ); se DEC-254 respinta, 1,2 | Elimina la penalizzazione da pochi giocatori |
   | λ | 0,25 | Domanda finita che morde fra 25 e 50 aziende per distretto; con λ 0,5 l'NPC resta redditizio fino a circa 100 e ritarda il passaggio al P2P |
   | λ_semi | 0,25 | Uguale a λ per coerenza (poco influente) |

   Valori **fissi**, nessun meccanismo dinamico.
6. **Esempio.** CORATINA-04, λ 0,25: d0 dello sfuso 2,92 milioni di L/annata; con 25 aziende attive (5 frantoi e 4 integrate) si usa il 14,8%, prezzo medio 5,17 €/L (Pbase al Q tipico 6,12).
7. **Effetti.** §2.7: fase iniziale molto redditizia per i primi industriali (attenuata da DEC-255), poi passaggio al P2P.
8. **Arbitraggio.** Nessuno (§2.3, §2.5).
9. **Dipendenze.** DEC-254, DEC-255, DEC-256.
10. **Modifiche normative.** Balance: chiavi `market.npc_alpha.*` con versione; Master §9: riferimento al seed calibrato.

**Delibera:**
- ☐ k 1,0 · f 0,10 · λ 0,25 · λ_semi 0,25 · m sostituito da DEC-254;
- ☐ λ 0,5;
- ☐ correggo: ….

## 7. Correzione del Master §9

**Testo attuale esatto** (§9, primo capoverso, seconda frase):

> Il bacino commerciale privato è persistente e indipendente per azienda, non si sottrae pubblico agli altri giocatori.

**Testo sostitutivo proposto:**

> Il bacino commerciale è unico per distretto e condiviso da tutte le aziende (§10, P0-15): clienti persistenti con fabbisogno annuo finito, nessuna duplicazione del pubblico fra aziende o canali.

**Nota di revisione** (da inserire dopo la Revisione 3.5.22.14):

> **Revisione documentale (data di approvazione, conflitto §9–§10).** Corregge in §9 la frase sul bacino commerciale privato, in contrasto con §10 e con l'approvazione P0-15 recepita nella Revisione 3.5.22.9 («bacino unico finito e condiviso, nessun riporto»). Testo precedente: «Il bacino commerciale privato è persistente e indipendente per azienda, non si sottrae pubblico agli altri giocatori.» Nessun coefficiente cambiato, Balance invariato (3.5.22.14); nessun'altra decisione cumulativa approvata.

**Riferimenti a P0-15:**
- Revisione 3.5.22.9 (riga 23 del Master: «distribuzione delle taglie dei clienti per tipo… bacino unico finito e condiviso, nessun riporto»);
- §10, primo capoverso («Bacino unico per distretto condiviso da tutte le aziende… nessuna duplicazione del fabbisogno… Il bacino dei privati è condiviso tra vendita diretta ed e-commerce»).

**Altre sezioni da allineare** (solo se approvate le relative decisioni):
1. §9, stessa frase: «Il seed di offerta aggregata è da calibrare (`market.npc_offer_seed_required`)» → richiamo ai parametri P0-12 approvati (§6), alla domanda del fresco (DEC-254), al bid dello sfuso (DEC-255) e all'offerta di sfuso e semilavorati (DEC-256).
2. §9 «Prezzi a valle»: qualità dei semilavorati (DEC-244-Q); prep_ref B2B (DEC-252); ancora GDO per formato (DEC-259); margine al consumo (DEC-251).
3. §9 «Fornitori e trasporti»: diagonale, mare e internazionali (P0-09); partenza nel distretto (DEC-260).
4. §10 «Centro vendita»: domanda dei privati acquisiti (DEC-258).
5. §10 «B2B e priorità»: generazione degli ordini (DEC-253), capienza dei lead e pallet misto (DEC-261).
6. §13 Ledger: valore recuperabile (DEC-248-NRV).

La modifica fisica del Master avverrà solo dopo la tua autorizzazione esplicita. In questa sessione non l'ho toccato.

**Delibera:** ☐ autorizzo la sostituzione del testo §9 e la nota di revisione · ☐ correggo il testo: …

## 8. Fonti

M12_B03_Decisioni.md, M12_B04_Decisioni.md, M12_B04_Decisioni_estratto.md, M12_B04_P0-09.md, M12_B04_Report.md; dati in `docs/m12-b03/final10/`, `docs/m12-b04/popolazioni_*`, `docs/m12-b04/mensa_cultivar.md`, `docs/M12_B03_Cref.csv`; funzioni pure `simulation/v3522/{alpha-npc,cref,commercial,b2b-pipeline}.ts`; Master v3.5.22 (§9, §10, Revisione 3.5.22.9); Balance 3.5.22.14. Calcoli aggiuntivi di questa sessione (sconto per cultivar, crescita 100–10.000, ettari per cultivar, esempi C_ref) eseguiti con le stesse funzioni, senza modifiche al codice.
