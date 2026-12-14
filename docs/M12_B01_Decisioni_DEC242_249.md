# M12-B01 — Schede decisionali DEC-242…249

Data 2026-12-14. Documento per il progettista: nessuna funzionalità aggiunta, Master e Balance invariati, nessuna decisione approvata.
Tutti i numeri sono **calcoli aritmetici sul Balance 3.5.22.14 o letture del codice**; nessuna simulazione è stata rieseguita. Dove una cifra è una stima lo dichiaro.

Sigle dei cinque modelli: **P-O** olivicoltore puro da olio · **P-M** olivicoltore puro da mensa · **FR** frantoio che compra materia prima · **ST** stabilimento da mensa che compra materia prima · **IN** azienda integrata.

## 0. Errata a M12-B01 (da leggere prima)

1. **DEC-242 non è conforme al Master §9.** Il Master ancora il prezzo dello sfuso a `seed_bulk_Q90_eur_L` (12 valori nel Balance); io ho usato `(fresh_oil + baseline_FR) × ρ / ω`, che è 25–41% più basso. Conseguenza: con la mia formula il ricavo per kg di olive è **inferiore** a costo fresco + molitura di livello 1 per tutte e 12 le cultivar (−0,045 €/kg). Le perdite di FRA (~20.000 €/anno) e IND nella simulazione sono quindi in gran parte un artefatto della mia formula, **non** un dato di bilanciamento. La lettura «il frantoio perde per affitto e costi» di `M12_B01_Simulazione_Alpha.md` non è sostenuta.
2. **Peso medio.** Il «97% a olio per frutti sotto calibro» spiega solo la mia riproduzione non gestita (2,6 g), non la partita del proprietario (§3).
3. **DEC-245, DEC-246, DEC-247 erano mal formulate** (domanda NPC dei confezionati duplicherebbe il bacino; fattori di classe duplicherebbero i premi di qualità). Sono riformulate qui sotto.
4. **DEC-249:** lo scarto è già a valore zero, quindi non c'è alcun rischio di doppia imputazione oggi.
5. **Discrepanza interna del Master:** §9 dice che il bacino commerciale privato è «indipendente per azienda, non si sottrae pubblico agli altri giocatori»; §10 (revisione 3.5.22.9) dice «bacino unico per distretto condiviso da tutte le aziende». Presumo prevalga §10 (più recente): da confermare.

---

## 1. Schede

### DEC-242 — Prezzo base dell'olio sfuso EVO

| Campo | Contenuto |
|---|---|
| Problema | L'NPC deve comprare e vendere olio sfuso a un prezzo base per cultivar. |
| Regola presente | Master §9 «Prezzi a valle»: per lo sfuso si usano materia prima per L (resa e densità), molitura di riferimento e **ancora cultivar Q90**, poi classe e Q. `P_ref = P_seed + k_in·Δinput + k_proc·Δprocess`. Balance: `oil.profile.<c>.seed_bulk_Q90_eur_L`; `market.reference_pass_through` (k_in = k_proc = 1, baseline_FR 0,095, ρ 0,916); `oil.quality.price_nodes` (Q90 = 1,0). |
| Formula proposta (conforme al Master) | `P(c,Q) = [seed_bulk_Q90(c) + k_in·(F_now − F_base)·ρ/ω + k_proc·(FR_now − FR_base)·ρ/ω] × f_Q(Q) / f_Q(90)`, con `F` = prezzo del fresco **senza** moltiplicatore di qualità. A quotazioni di baseline: `P = seed × f_Q(Q)`. |
| Parametri | Nessun parametro nuovo: tutto dal Balance. |
| Motivazione economica | È l'ancora che il Master prescrive. Ricavo per kg di olive (Coratina) 1,251 € contro costo fresco + molitura L1 di 0,935 €: margine lordo 0,24–0,37 €/kg per tutte le cultivar, prima di affitto e costi fissi. |
| Esempio | Coratina Q90: **5,2077 €/L** (sandbox: 3,7056, −28,8%). 1.000 kg di olive → 240 L → 1.250 € (sandbox 890 €); costo 795 € di fresco + 140 € di molitura. Nocellara: 9,6138 contro 7,2421. Q92 → ×1,04. |
| Impatto sui modelli | **FR**: determinante (con la formula attuale margine negativo per tutte le cultivar). **IN**: idem per lo sfuso EVO. **P-O, P-M, ST**: nessuno. |
| Rischi | Il Balance regala al frantoio uno **spread strutturale** di 0,24–0,37 €/kg: è accettabile solo se voluto. Non è arbitraggio fra due prezzi dello stesso bene (olive ≠ olio), ma rende il frantoio sempre redditizio a prezzi di base; la scala è limitata da capacità (L1: 500 kg/ora di lavoro) e dai pool. Con ε = 0,45 il prezzo scende al floor dopo aver venduto il 30% del pool (DEC-243). |
| Differenze da Master/Balance | La mia implementazione **devia dal Master**. La correzione non richiede modifiche a Master o Balance. |
| Stato | Implementata sperimentalmente solo nella sandbox, **con formula non conforme**. Correzione non implementata. |

### DEC-243 — Segmenti di elasticità per materie prime e sfuso

| Campo | Contenuto |
|---|---|
| Problema | `market.elasticity` ha 8 segmenti pensati per prodotti finiti. Il Master non dice quale usare per il fresco e per lo sfuso NPC. |
| Regola presente | Master §9: `D(P) = D0·(P/Pbase)^−ε`, `P* = Pbase·(D0/O)^(1/ε)`, guard `market.price_guard` [0,45; 2,5], smoothing 0,65. Nessuna mappa prodotto → segmento. |
| Formula proposta | Giocatore vende: `P(R) = Pbase·(R/D0)^(1/ε)`, non sotto 0,45·Pbase. Giocatore compra: `P(O) = Pbase·max(1,(D0/O)^(1/ε))`, non sopra 2,5·Pbase. Prezzi integrati lungo il pool (frazionare non cambia il totale). |
| Parametri | fresco da olio → `industria` (1,4); fresco da mensa → `standard_mensa` (0,8); sfuso EVO → `mono` (0,45). Nessun valore nuovo. |
| Motivazione | Più bassa l'elasticità, più sottile il mercato: la commodity industriale assorbe volumi, l'EVO differenziato satura presto. |
| Esempio | Quota di pool venduta per arrivare al floor: ε 1,4 → 67%; 0,8 → 47%; 0,45 → 30%. Prezzo dopo aver venduto il 20%: 0,85·Pbase (1,4); 0,76 (0,8); 0,61 (0,45). |
| Impatto | **P-O**: elasticità alta, tollera volumi. **P-M**: media. **FR/IN**: mercato sottile, la scala dello sfuso è frenata. **ST**: nessuno finché manca DEC-244. |
| Rischi | `mono` per olio sfuso non monocultivar sarebbe troppo severo (alternativa: `blend` 0,7 o `vergine` 0,9). ε basso protegge dalla sovraproduzione ma può impedire la scala; ε alto rende la domanda quasi illimitata. |
| Differenze | Nessun valore nuovo; la mappa è un'interpretazione. |
| Stato | Implementata sperimentalmente nella sandbox. |

### DEC-244 — Domanda NPC dei semilavorati da mensa

| Campo | Contenuto |
|---|---|
| Problema | Lo stabilimento da mensa produce semilavorati in fusti e IBC e non ha un acquirente. |
| Regola presente | Master §9: l'NPC **vende** semilavorati maturi; prezzo `P_ref = P_seed + k_in·Δinput + k_proc·Δprocess` con `P_seed = mensa.reference_prices.seed_output_eur_kg`. Nelle sezioni lette non risulta una regola sull'**acquisto** NPC dei semilavorati dei giocatori. `market.npc_offer_seed_required` è pending (P0-12). |
| Formula proposta | Stesso prezzo del Master, qualità applicata una sola volta; stessa curva a pool e guardie del fresco. D0 non proposto numericamente (vedi DEC-246 per le opzioni). |
| Parametri | `P_seed` dal Balance; ε: `standard_mensa` 0,8 (o `premium_mensa` 0,55). Nessun numero per D0. |
| Motivazione | Senza acquirente ST non ha ricavi: chiude P0-C per il modello ST. |
| Esempio | Nocellara DO «intere sfuse»: seed 3,4639 €/kg di output, input 1,846 €/kg, resa 0,9. 10.000 kg di olive → 9.000 kg × 3,4639 = 31.175 € a Pbase, contro 18.460 € di fresco e circa 2.160 € di processo (stima: baseline DO 0,24 €/kg). Margine ≈ 10.500 € prima di costi fissi, in calo lungo il pool. |
| Impatto | **ST, IN**: sblocca la vendita dei semilavorati. Altri modelli: nessuno. |
| Rischi | Se l'NPC vende semilavorati a ≥ P_ref e li compra a ≤ P_ref, il ciclo di rivendita perde lo spread per costruzione (nessun arbitraggio). Rischio opposto: D0 troppo grande rende la domanda di fatto illimitata. |
| Differenze | È una **regola nuova** (acquisto NPC non previsto dal Master): richiede approvazione normativa, non solo un parametro. |
| Stato | Non implementata. |

### DEC-245 — Sbocchi dei prodotti confezionati (riformulata)

| Campo | Contenuto |
|---|---|
| Problema | Nessun ordine B2B viene generato dai servizi (MIG-DISC-28); la GDO richiede C_ref (MIG-DISC-27). I confezionati non si vendono. |
| Regola presente | Master §10: bacini `commercial.pool_per_district` × `client_needs` × `customer_size_distribution`, finiti per annata, senza riporto; lead B2B/HoReCa/GDO con conversione; `P_cons = C_ref/(1−margine_canale−commissione)`; B2B = −20% (`packaging.reference_b2b_discount`). |
| Formula proposta | Nessun canale NPC. Completare l'esistente: campagna → lead → prospect → ordine, con quantità limitata al fabbisogno del singolo cliente e prezzo da `P_cons`. |
| Parametri | Nessuno nuovo da inventare. Serve approvare il metodo di MIG-DISC-27/28. |
| Motivazione | È l'unica domanda già approvata ed è finita per costruzione. Una domanda NPC aggiuntiva la duplicherebbe. |
| Esempio | Ristoranti: 300 clienti, fabbisogno olio 150/500/1.500 L per taglia (50/35/15%) → 142.500 L/annata nel distretto. Privati: 210.000 L. |
| Impatto | **ST, IN, FR che imbottiglia**: sblocca la vendita finale. **P-O, P-M**: nessuno. |
| Rischi | Il bacino è piccolo rispetto alla produzione del distretto (§2.4) e condiviso: la scala per giocatore è limitata, ed è voluto. Nessuna attribuzione gratuita di clienti. |
| Differenze | Nessuna rispetto al Master. La proposta precedente («B2B NPC») è **ritirata**. |
| Stato | Non implementata. |

### DEC-246 — Dimensionamento della domanda NPC di olio (riformulata)

| Campo | Contenuto |
|---|---|
| Problema | Ho dimensionato D0 sui terreni dei giocatori: un industriale senza produzione ha un mercato dello sfuso minuscolo. |
| Regola presente | Master §9: D0 e O aggregati «da calibrare», nessuna disponibilità infinita (`npc_offer_seed_required` pending, P0-12). Il Balance non dà nessun D0. |
| Formule (tre opzioni) | **A (attuale, solo alpha):** `D0 = m·Σ potenziale dei giocatori nel distretto·ω/ρ`. **B:** `D0 = λ·Q_NPC`, con `Q_NPC = f·(ha_totali − ha giocatori)·yield_T·ω/ρ`, la stessa quantità che già limita l'offerta NPC. **C:** `D0 = θ·C_d`, quota del fabbisogno distrettuale. |
| Parametri | A: m = 1,0 (approvato solo alpha). B: f = 0,10 (alpha) e λ (nuovo, neutro = 1). C: θ nuovo, non proposto. |
| Motivazione | A l'ho scelta perché è l'unica grandezza senza nuovi parametri; è un guscio provvisorio, non un'ipotesi economica. B rende la domanda indipendente dal numero di giocatori. C la lega ai consumatori. |
| Esempio (IT-CORATINA-04, 74.900 ha) | A: D0 sfuso = **14.714 L** (dalla simulazione, calcolato sul solo starter di IND). B: ≈ 25.200 t di olive-equivalenti × 0,2402 L/kg ≈ **6,06 milioni di L** (stima, resa 3,37 t/ha), 412 volte A. C: C_d = 7,20 M L; con θ = 10% → 0,72 M L. |
| Impatto | **FR, IN**: A li limita al potenziale del proprio starter; B/C li rendono praticamente non vincolati. **P-O, P-M**: la domanda del fresco ha lo stesso schema. |
| Rischi | A: domanda dipendente dal numero di giocatori e dal possesso di terreni (un industriale ha comunque 10 ha di starter). B: non vincolante per un singolo giocatore, scarsità solo a livello aggregato; richiede calibrare D0/O (P0-12). C: dipende da θ e rischia di sovrapporsi al bacino (§2.4). |
| Differenze | Nessuna sul Balance; tutte e tre introducono almeno un parametro nuovo. |
| Stato | A implementata sperimentalmente; B e C non implementate. |

### DEC-247 — Classi diverse da EVO (riformulata)

| Campo | Contenuto |
|---|---|
| Problema | L'olio vergine e lampante non si può vendere all'NPC (`OIL_CLASS_NOT_PRICED`). |
| Regola presente | Master §9: «poi classe e Q». Balance `oil.classes`: EVO q_cap 100, vergine 79, lampante 49. `oil.quality.price_nodes`: Q50 → 0,30 … Q90 → 1,0 … Q100 → 1,2. |
| Formula proposta | **Nessun fattore di classe separato.** `P = anchor × f_Q(Q)/f_Q(90)` per ogni classe: la classe agisce già tramite il tetto di Q. Da decidere: prezzo sotto Q50 (clamp a 0,30 oppure estrapolazione). |
| Parametri | Nessuno nuovo. Da decidere: ammissione di vergine e lampante all'NPC e loro segmento (`vergine` 0,9; lampante: `industria` 1,4 o altro). |
| Motivazione | Un fattore di classe in più conterebbe due volte lo stesso premio. I nodi sono continui (Q79 → 0,83, Q80 → 0,85): nessun salto alla soglia EVO. |
| Esempio | Coratina vergine Q75: 5,2077 × 0,75 = **3,906 €/L**. Con un fattore di classe aggiuntivo 0,85 sarebbe 3,320 (−15%, duplicazione). Lampante Q45 con clamp: 1,562 €/L. |
| Impatto | **FR, IN** (spesso producono vergine con olive di media qualità). Altri: nessuno. |
| Rischi | Duplicazione se si aggiungono fattori; discontinuità sotto Q50. |
| Differenze | La mia proposta precedente («valori da approvare») è **ritirata**. |
| Stato | Non implementata (la sandbox blocca le classi non EVO). |

### DEC-248 — Deterioramento del fresco e valutazione

| Campo | Contenuto |
|---|---|
| Problema | Il fresco non molito resta a costo storico pieno: in simulazione 90.000 kg a 88.195 € per due annate. |
| Regola presente | Balance `agriculture.harvest.fresh_decay_real_h` = 0,01 punti di Q per ora reale per lotto. Il decadimento abbassa Q e pesa quando il lotto viene lavorato (`industry-pipeline.ts`); massa e valore contabile non cambiano. Il Master non ha una regola di svalutazione del fresco in attesa, e parla di PN «senza rivalutazione automatica». |
| Formula proposta | (1) Nessuna svalutazione continua: l'effetto è già nella qualità del prodotto. (2) A chiusura d'annata, solo per i lotti non più lavorabili, test costo/valore netto di realizzo: `NRV = Pbase_fresco × m_Q(Q attuale) × kg`. Se NRV < valore contabile → movimento `revalue` per la differenza. (3) Il lotto svalutato porta il costo ridotto nei prodotti successivi. |
| Parametri | Nessuno nuovo (Pbase e `fresh_quality_nodes`). |
| Motivazione | Una perdita rilevata una sola volta: ricavo ridotto per qualità e costo ridotto per svalutazione descrivono due grandezze diverse, non la stessa perdita. |
| Esempio | 90.000 kg Coratina, valore 88.195 €; dopo 336 h il decadimento è 3,36 punti. Ipotizzando Q iniziale 90 → Q 86,6 → m_Q 1,016 → NRV ≈ 90.000 × 0,795 × 1,016 = 72.700 € → svalutazione ≈ 15.500 €. **La Q iniziale è un'ipotesi**: non ho il dato dal motore. |
| Impatto | **FR, IN** con acquisti NPC; **ST** per il fresco in coda. **P-O, P-M**: nessuno (vendono nella finestra). |
| Rischi | Doppia imputazione se la svalutazione non riducesse la base di costo del prodotto successivo. Abuso: lasciar deteriorare per realizzare perdite; ma la perdita è reale perché l'NPC vende a ≥ Pbase. |
| Differenze | Introduce una regola contabile assente dal Master (costo o NRV, il minore). |
| Stato | Non implementata. |

### DEC-249 — Scarto di cernita nel registro di magazzino

| Campo | Contenuto |
|---|---|
| Problema | Lo scarto compare solo in `agri_harvest_tranches.reject`, non nel registro di magazzino. |
| Regola presente | Balance `reject_base` 0,01, `reject_health` 0,08, `reject_cap` 0,15. Codice (`agri-ops.ts`): valore di lotto = costo tranche × kg / kg conformi, cioè il costo di raccolta è **già interamente allocato ai kg conformi**. |
| Formula proposta | Movimento `scrap` con quantità = scarto e **valore 0**, solo tracciabilità. |
| Parametri | Nessuno. |
| Motivazione | Chiude `raccolto = lotti + scarto` anche nel registro. |
| Esempio | Tranche da 1.800 kg con scarto 1,4% (25 kg) e costo 600 €: 1.775 kg conformi a 0,338 €/kg. Se si valorizzasse lo scarto si avrebbe 0,333 €/kg e una perdita di 8 € contata due volte. |
| Impatto | Tutti i modelli agricoli: nessun effetto economico. |
| Rischi | Qualunque perdita iscritta sullo scarto sarebbe una doppia imputazione. |
| Differenze | Nessuna. `scrap` esiste fra i tipi di movimento; da verificare se serve `lot_id` nullo (eventuale migrazione). |
| Stato | Non implementata. |

---

## 2. Approfondimenti

### 2.1 Perché la domanda di olio dipende dai terreni dei giocatori
È un guscio che ho scelto per l'alpha: il Balance non dà alcun D0 e inventare un numero era vietato, quindi ho usato l'unica quantità già presente nel gioco, il potenziale dei terreni dei giocatori, con m = 1,0. Il Master però ammette aziende industriali e la scelta le penalizza: IND ha ottenuto un D0 sfuso di 14.714 L, calcolato sul suo solo starter, e ne ha venduti 9.600 (65%). Il D0 usa inoltre il **potenziale** (6,1 t/ha) e non la resa (3,4 t/ha): 61.263 kg contro 33.700 raccolti. Le alternative sono le opzioni B e C di DEC-246.

### 2.2 Uso di `seed_bulk_Q90_eur_L`
Oggi nel codice appare solo come ancora informativa (`marketOverview`, OE-005) e nel `C_ref` del blend. L'NPC sandbox non lo usa: è l'errore del §0.1. Uso corretto: DEC-242.

### 2.3 Premi di qualità senza duplicazione
La qualità entra in tre punti diversi, ciascuno una volta sola:
- fresco: `market.fresh_quality_nodes`, normalizzato a Q85;
- olio sfuso: `oil.quality.price_nodes`, normalizzato a Q90;
- classe: solo tramite il tetto di Q (nessun fattore a parte).

Regola: nel calcolo `Δinput` dello sfuso si usa il prezzo del fresco **senza** moltiplicatore di qualità. Esempio: Coratina fresca Q95 a 0,795 × 1,10 = 0,8745 €/kg; se `Δinput` usasse questo prezzo, l'ancora salirebbe di (0,8745 − 0,795) × 4,164 kg/L = **+0,33 €/L** e l'olio incasserebbe il premio del fresco più quello dell'olio. Il Master impone la stessa cosa: «qualità una sola volta», «effetti premium/certificazione non duplicati».

### 2.4 Bacini distrettuali senza duplicare NPC e B2B
Dal Balance, per distretto e per annata: fabbisogno di olio ≈ **7,20 M L**, di olive da mensa ≈ **4,58 M kg**. Un distretto di Coratina da 74.900 ha produce circa 60 M L: il bacino commerciale è circa il 12% della produzione, quindi **non è** il mercato dell'olio sfuso industriale. Regola proposta:
- il bacino serve solo i canali dei giocatori (campagne, lead, ordini) e si consuma con gli ordini reali;
- la domanda NPC di materie prime e semilavorati **non attinge** al bacino: ha un D0 proprio (DEC-246 B);
- niente canale NPC per i confezionati (DEC-245).

Così un litro non è contato due volte. Se invece si scegliesse l'opzione C, bisognerebbe partizionare il bacino (θ all'NPC, 1−θ ai giocatori), con una modifica al Master §10.

### 2.5 Sbocchi per semilavorati e confezionati senza domanda infinita
- **Confezionati:** ordini dal bacino finito, solo via campagne approvate (DEC-245). Niente clienti gratuiti.
- **Semilavorati:** acquisto NPC a `P_ref` con D0 finito (DEC-244). La quantità è limitata due volte: dal pool e dal floor 0,45·Pbase (a quel prezzo la quantità richiesta è `D0·0,45^−ε`, finita).
- **Mai** domanda senza tetto: ogni vendita riduce il residuo e il prezzo.

### 2.6 Perché IND ha comprato 90 t di olive senza molirle
- **Fatto (script di simulazione):** `industrialBuys` compra lotti da 5.000 kg finché l'acquisto fallisce, senza guardare la capacità del frantoio. Il motore non fa il controllo: nel preventivo non compare il confronto fra quantità e capacità di molitura.
- **Fatto (dati):** 135 t comprate (17,3% del pool offerto di 782 t). Un FR di livello 1 lavora 500 kg/ora; in una campagna di 45 ore sono circa 22,5 t. Ne sono state lavorate circa 40 t (9.600 L di olio).
- **Ipotesi probabile, non verificata:** le 90 t restano in coda perché la lavorazione richiede liquidità. Il job si blocca con «Liquidità insufficiente per il costo di processo» (`industry-pipeline.ts`, riga 215). A 0,14 €/kg, 90 t costano 12.600 € contro 6.012 € di cassa a fine annata 1. Il `blocked_reason` del job non è stato registrato nella simulazione.
- **Verifica proposta (M12-B02):** rieseguire il caso leggendo `ind_jobs.blocked_reason`.
- **Esito di progetto:** è principalmente un comportamento del giocatore simulato, non un errore del motore. Il preventivo di acquisto dovrebbe però mostrare capacità residua nella finestra e liquidità necessaria alla molitura (modifica UX, non normativa).

### 2.7 Deterioramento e scarti senza doppie imputazioni
- **Scarto:** già a valore zero, il costo sta nei kg conformi (DEC-249). Registrarlo a magazzino senza valore.
- **Deterioramento:** oggi pesa solo via qualità al momento della lavorazione (ricavo). Una svalutazione contabile è corretta solo per ciò che non verrà più lavorato (NRV a chiusura d'annata) e deve ridurre la base di costo (DEC-248).
- **Regola:** una grandezza contabile per evento. Perdita di qualità → ricavo. Perdita di valore recuperabile → svalutazione. Massa non conforme → quantità, a valore zero. Mai due voci sullo stesso kg per lo stesso evento.

---

## 3. Peso medio: 6,86 g contro 2,6 g

- **Cosa so.** Nel repository, nel brief e nei log non c'è alcun valore di 6,86 g: il brief riporta 31.796 kg raccolti, 31.350 kg a olio, Q95. Il 2,6 g (2,57) viene dalla mia riproduzione con lo starter T senza programma colturale (nessun CO04, siccità sintetica).
- **Il modello ammette entrambi.** `peso = 8 g × (0,45 + 0,55·n₃) × (0,65 + 0,35·ws) × (0,9 + 0,1·f) × carico`, con minimo 1,79 g e massimo 8,8 g. 6,86 g (86% del riferimento) richiede buona nutrizione CO04 e acqua; 2,6 g richiede nutrizione e acqua vicino ai minimi.
- **Conseguenza sulla diagnosi.** Con 6,86 g, una raccolta da mensa in finestra darebbe circa **85–95% di mensa** (68% grande, 23% medio, 4% piccolo con eligibilità 0,95; calcolo sulla lognormale con cv 0,2). Il 97% a olio del mio report vale solo per la riproduzione non gestita.
- **Quindi nella partita del proprietario i 31.350 kg a olio non dipendono dal calibro.** Restano due cause: (a) la raccolta è stata eseguita con destinazione olio, perché la mensa non era selezionabile o era fuori finestra [96, 134] h; (b) `qTable < table_min_q` (50), che richiede forte stress idrico e sanitario, poco plausibile con Q olio 95. Le correzioni consegnate (finestre visibili, destinazione predefinita) restano valide; l'anteprima per calibro resta utile.
- **Possibile equivoco da escludere:** il mio report cita **6.864 kg** raccolti nella riproduzione; la somiglianza con 6,86 è casuale o è una lettura con altra unità. È un'ipotesi.
- **Come chiudere il punto senza toccare la VPS** (sola lettura, da far eseguire):

```sql
SELECT at, kg, table_large, table_medium, table_small, oil, reject, weight_g, q_table, q_oil
FROM agri_harvest_tranches ORDER BY at;
SELECT pass_id, status, reason, created_at FROM agri_passes WHERE pass_id LIKE 'HARVEST%' ORDER BY created_at;
```
  La seconda dice quale passaggio è stato eseguito; la prima il peso reale e il rapporto fra calibri e olio.

---

## 4. Decisioni richieste (ordine suggerito)

| # | Decisione | Opzioni | Mia indicazione |
|---|---|---|---|
| 1 | DEC-242 | confermare la formula conforme al Master (ancora seed) / altro | Confermare: è la regola già scritta |
| 2 | DEC-246 | A attuale / B quota NPC / C quota del bacino | B, con λ = 1 e calibrazione D0/O in P0-12 |
| 3 | DEC-243 | mappa attuale / `blend`·`vergine` per lo sfuso | Valutare dopo 2 |
| 4 | DEC-244 | NPC acquirente dei semilavorati (regola nuova) / solo contratti B2B dal bacino | Dipende da 2 |
| 5 | DEC-245 | approvare il metodo di MIG-DISC-27/28 | Sì, senza canale NPC |
| 6 | DEC-247 | nessun fattore di classe; prezzo sotto Q50; ammissione di non EVO | Sì |
| 7 | DEC-248 | svalutazione a NRV a fine annata | Sì, ma dopo 1 |
| 8 | DEC-249 | scarto a valore zero | Sì |
| 9 | Master §9/§10 | bacino «indipendente» o «condiviso» | Condiviso (§10) |

## 5. Limiti di questo documento
- Cifre derivate da Balance e codice; nessuna rieseguita sul motore.
- La stima B di DEC-246 usa la resa 3,37 t/ha osservata in simulazione e `ha_totali` del Balance.
- L'esempio DEC-248 assume una Q iniziale di 90.
- Il 6,86 g non è verificabile da qui; serve la query del §3.
- Il motore e i test non sono stati modificati in questo passaggio.
