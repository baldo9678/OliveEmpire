# Olive Empire — v3.5.3 | Addendum consolidato sostitutivo

**Data:** 27 novembre 2026. **Destinatario:** Claude, agente di sviluppo. **Stato:** specifica funzionale consolidata, baseline economica da validare. Sostituisce integralmente `Olive_Empire_v3.5.3_Addendum_Audit_Parte1.md`. Base per tutte le regole non modificate: `Olive_Empire_v3.5.2_Aggiornamento_Completo.md`, `Olive_Empire_Manuale_Claude_v1.2.md` e cataloghi richiamati da questi. Non applicare cumulativamente il vecchio addendum.

## 0. Mandato e precedenza

R = requisito approvato; B = parametro di bilanciamento configurabile; I = decisione implementativa proposta, da verificare; F = rinviato. Implementare per milestone e verificare il repository prima delle migrazioni. Nessun reset aziendale. Conservare design 2.5D, ricette, cataloghi macchine, tutorial e invarianti contabili non incompatibili. Le nuove regole prevalgono su ogni fonte anteriore. Le cifre agronomiche e commerciali sono parametri di gioco, non tariffe reali o disciplinari ufficiali.

Rimuovere le vecchie quote per 1.000 player, cap demografici, catalogo a otto cultivar, disponibilità NPC condivisa ordinaria, consegne fisse per tipo di fornitore, trasporto in entrata a carico del venditore, certificazioni IGP, vecchi cap bancari e ogni regola che impedisca più linee o sedi. Non alterare retroattivamente contratti e lotti storici. Il presente documento è un override completo dell'addendum, non una riscrittura del manuale tecnico di base.

## 1. Mondo permanente e architettura economica (R)

Un unico mondo permanente iniziale, senza limite di giocatori stabilito dal game design. Scalabilità tecnica mediante partizionamento e configurazione per world_id, non mediante un limite economico di 1.000 utenti. Patrimonio persistente, nessun reset, nessuna condizione di vittoria obbligatoria. Consorzi volontari, grandi aste e concorsi facoltativi. Il giocatore può crescere al proprio ritmo, anche senza consorzio. Territori ispirati alla realtà europea, superficie fisica finita ma ampia, riferimento B circa 4 milioni ha; Sicilia 177.000 ha come ordine di grandezza. Non generare milioni di record catastali: riserva territoriale e allocazione atomica degli appezzamenti. Verificare distribuzione regionale e disponibilità effettiva, aggiungere territori solo tramite configurazione. Nessun cap individuale artificiale. NPC e player condividono la stessa riserva fisica: acquisto di terreno NPC trasferisce proprietà, non crea superficie. Non imporre riserva NPC percentuale fissa. Prezzi fondiari base §8, eventuale premio scarsità da calibrare, nessuna rivalutazione automatica bancaria.

Tre livelli: rete personale persistente (fornitori, clienti, ordini ordinari), mercato secondario di lotti effettivi player/NPC, grandi gare e concorsi condivisi. Nessuna corsa per accedere ai fornitori ordinari. Reti finite, espandibili con ricerca e marketing, storico, produzione, Q, territorio e affidabilità. Startup indicativa 10–20 agricoltori e 5–10 clienti, piccola 25–50/15–30, media 60–150/40–100, grande 200–500/150–300, non cap. Conferimento sabato, convocazione e crivellatura industriale; acquisto intera categoria mensa/olio, massimo due acquirenti per categorie distinte per annata, credito commerciale preesistente. Trasporto a carico dell'acquirente (§13). Nessuna selezione opportunistica dei calibri. Offerte non accettate non prenotano indefinitamente merce.

### 1.1 Mercato strutturale e NPC (R/B)

Baseline potenziale ispirata ai dati europei aggregati: 2,25 miliardi L olio e 900.000 t olive da mensa finite per annata; riferimento produzione europea circa 2 miliardi L e 750.000 t, differenze coperte da importazioni/scorte nel modello reale. Nel gioco i calcoli di fabbisogno assumono produzione interna senza importazioni. Non sono quote ufficiali per cultivar. Il mondo economico esiste anche con zero player. Gli NPC rappresentano la quota non conquistata dai player, per cultivar, prodotto, destinazione, territorio e fase di filiera. Non far dipendere la composizione della domanda dalla scelta degli investimenti player. Non triplicare prezzi se nessun player coltiva una varietà. Non spostare domanda specifica Manzanilla verso Nocellara. Le quote iniziali sono quelle in §8. La domanda generica può usare cultivar compatibili; monovarietali e DOP non sostituibili.

I: distinguere mercato strutturale completo da quota accessibile commercialmente (reti, distribuzione, export, capacità di servizio). Aprire porzioni di mercato a domanda e offerta coerenti con quote strutturali, non in funzione automatica degli ettari piantati; nessun coefficiente rigido per numero iscritti. Quote accessibili da calibrare con dati di attività e maturità commerciale, evitando sia saturazione precoce artificiale sia vendita garantita. Il mercato non accessibile rimane coperto da NPC. La domanda globale è un budget finito; proposta B per domanda finale accessibile 75% personale, 15% condivisa ordinaria, 10% grandi gare (da verificare). Scambi intermedi non sono consumo finale.

Controller per segmento i: `NPC_target_i = max(0, fabbisogno_i - offerta_player_i - scorte_utilizzabili_i)`; riserva capacità B 15% separata dalla quantità immessa. Calcolare fabbisogno intermedio a ritroso con rese, senza contare due volte olio da scarti mensa. NPC agricoli, industriali, confezionatori, distributori e fornitori input compensano i deficit reali; adeguamento graduale su media 4 annate, rispettando età biologica, capacità industriale e contratti. Ridurre nuova capacità, raccolta commercializzata e investimenti NPC prima di distruggere asset; non cancellare fornitori personali o revocare contratti. Se player superano fabbisogno accessibile, invenduto e pressione prezzi restano possibili. Nessun acquisto NPC illimitato. Due livelli tecnici: pool macro con massa/capacità/budget, NPC personali materializzati e persistenti con allocazioni univoche; ogni vendita/riserva riduce la disponibilità unica. Non simulare ogni azienda virtuale singolarmente. Esporre osservatorio Base con prezzi, quote player/NPC, raccolti futuri, capacità, scorte e saturazione per cultivar.

B prezzo `P=P_base * M_mercato * M_Q` con `M_mercato=(D/O)^0.65` per segmento, offerta effettiva player+NPC e scorte commerciabili. Salvaguardie numeriche per zero, smoothing e clamp preesistente 0,45–2,5 da testare; non sommare vecchio moltiplicatore comune e nuovo integrale. Refresh 3h; Q fresco v3.5.2, Q olio §3. Prezzo medio di mercato non è garanzia di vendita. Le quote possono evolvere attraverso marketing (§12), non per semplice carenza di player. Prezzi storici immutabili.

## 2. Fresco, refrigerazione e frantoio

R: il deterioramento deve essere meno aggressivo; le celle consentono di molire gradualmente. Ogni lotto conserva data raccolta, cultivar, Q mensa/olio, costo e lineage. B: `Q_next = Q_prev * exp(-k * damage_mult * elapsed_real_hours)`, k ordinario **0,010/h**, cella **0,001/h**, sostituiscono 0,030 e 0,009. Moltiplicatori manuale 1, abbacchiatore 1,30, scuotitore 1,75, scavallante 2; conservare malus immediato mensa 0/10/25/40 e olio 0. Aggiornare al trasferimento tra ambienti e ai tick; niente recupero Q, niente doppia penalizzazione. Soglie idoneità preesistenti restano fino a revisione della classificazione. B: refrigerazione variabile 0,40 €/t/ora reale occupata, oltre ai fissi solo se questi non includono già il medesimo costo; evitare doppia energia e manutenzione. Capacità fisica e prenotazioni obbligatorie.

R: una linea molisce un lotto per volta; più linee possono lavorare simultaneamente. I: coda esplicita di lotti già presenti e autorizzati disponibile anche Base; priorità manuale/FEFO/qualità, nessun acquisto o batch futuro implicito. Lotto in attesa continua a deteriorarsi nel suo ambiente. Il frantoiano durante la settimana imbottiglia, sviluppa brand/clienti, acquista/vende olio sfuso NPC/player, crea blend. Non introdurre raccolti fuori stagione solo per occupare il giocatore.

## 3. Qualità industriale e blend

R: garbage in, garbage out. La Q della materia prima al momento della lavorazione è il tetto della Q ottenibile; macchine e lavorazioni possono preservare, non creare qualità. Nessun bonus Q da packaging, marketing, filtrazione o blend. S/M/L/XL differiscono per capacità e costo, non per qualità intrinseca. B: lavaggio, molitura ottimale, filtrazione, blend, imbottigliamento corretti: 0 punti persi; molitura non ottimale 1–3, stato macchina cattivo 2–5 (coordinare con §9 senza doppio malus). Q e categoria EVO/vergine/lampante distinte: mantenere conformità simulata, non dedurre categoria dal solo punteggio. La funzione chimico-organolettica dettagliata resta da calibrare; nessun lampante/vergine nel blend EVO. Non inventare soglie legali reali.

`Q_blend = sum(L_i * Q_i)/sum(L_i)`; composizione cultivar e annate ponderate per volume, costo effettivo e lineage anche per blend di blend. Nessun miglioramento oltre il migliore input. Mantenere ottimizzatore Base con requisiti minimi e stock riservato. B: prezzi di riferimento mono a Q90, valore sfuso blend = media ponderata dei prezzi base cultivar × fattore Q × fattore mercato; non applicare contemporaneamente listino generico EVO se già valorizzato per composizione. Curva Q interpolata: 50=.30;60=.45;65=.55;70=.65;75=.75;80=.85;85=.95;90=1;95=1.10;100=1.20. Per Q sotto 50 e non EVO mantenere categoria separata e calibrare prima di vendere, nessun extrapolazione arbitraria. Prezzi generici precedenti sono benchmark da riconciliare, non arbitraggio garantito. Prezzo effettivo commessa/mercato non garantito.

## 4. Rimanenze e vita commerciale

R: olio dell'annata precedente vendibile a prezzo inferiore o riutilizzabile in blend conformi; età/qualità non resettate. B: ritenzione Q per 168h: inox climatizzato .95, inox ordinario .90, fusti/IBC ordinari .85; `Q_next=Q_prev*r^(hours/168)`. Non applicare salto artificiale al cambio annata. Conservare date delle componenti e requisiti di conformità.

R: mensa prodotta per essere venduta nel ciclo annuale, niente accumulo pluriennale ordinario. Dolcificata (DO) matura 1–2 mesi, sivigliana (SV) 3–4 mesi; vendita tipica DO nei 10–12 mesi successivi, SV 8–14 mesi successivi. La precedente proposta di scorte fino a tre annate è superata. B: calendario sintetico per anzianità **dall'inizio trattamento**, adottato nell'ultima tabella discussa, da confrontare con le finestre post-maturazione: DO inizio sconto dopo mese 12, fine commerciale 18; SV dopo mese 14, fine 21. Nominali maturazione 21h e 49h. Un mese simulato = 14h. I: la baseline privilegia rotazione annuale; se si decide di usare la finestra post-maturazione come clock dello sconto, modificare esplicitamente la config, non sommare entrambi i clock. Sconto progressivo 10 punti percentuali per mese oltre soglia; a fine vita non vendibile. DO mese13 −10%,17 −50%; SV mese15 −10%,20 −60%. B: Q residua annua DO ordinario .90, climatizzato .95, freddo .97; SV .94/.97/.98. Decadimento dopo maturazione, non estendere automaticamente la scadenza con freddo.

Confezionamento, pastorizzazione, ulteriori lavorazioni e trasferimenti non cancellano anzianità o Q persa. La durata del confezionato non può oltrepassare la fine vita del lotto originario; eventuale limite formato più breve prevale. I valori formato precedenti (DO secchiello 6 mesi, vasetto pastorizzato 12; SV secchiello 12, vasetto 24; schiacciate e condite non pastorizzate 6; condite/patè pastorizzate 18; olio bottiglia 18) sono B da armonizzare con il nuovo cap, non scadenze alimentari reali. Vendita scontata, mercato secondario, lavorazione compatibile se idonea (DO schiacciate, SV denocciolate/condite, patè da prodotto idoneo) oppure smaltimento. Nessun acquirente garantito, nessuna rigenerazione di prodotto scaduto. FEFO consigliato, selezione manuale possibile, avvisi aggregati. Sconto età distinto da Q e prezzo mercato; non applicare due volte lo stesso sconto. Lo smaltimento è astratto e incluso nel costo di processo (§15).

## 5. Banca NPC e indebitamento aggregato

R: banca esclusivamente NPC; **tetto massimo 70% patrimonio netto** su mutui, leasing, circolante; il circolante scade in un'annata ed è più caro; finanziamenti strutturali pluriennali finalizzati. Sostituisce il cap 60% della v3.5.2 §6.6. I debiti commerciali ordinari non occupano direttamente il cap finanziario ma sono sottratti dal patrimonio e considerati nel cash flow e plafond fornitori. Nessun factoring in Alpha.

| Rating | Cap aggregato/E | Fondiario | Industriale | Leasing | Circolante |
|---|---:|---:|---:|---:|---:|
| AAA | 70% | 2% | 2,5% | 3,5% | 4% |
| AA | 65% | 2,5% | 3% | 4% | 5% |
| A | 60% | 3% | 3,5% | 4,5% | 6% |
| BBB | 50% | 3,5% | 4% | 5% | 7% |
| BB | 40% | 4,5% | 5% | 6% | 9% |
| B | 25% | 6% | 7% | 8% | 12% |
| CCC | 0% nuovo | — | — | — | — |

B tassi per annata reale 168h; BBB iniziale score65. Cap impegnato = capitale strutturale residuo + fido accordato intero + finanziamenti ristrutturati + erogazioni strutturali prenotate non ancora effettuate. Non sommare fido utilizzato al plafond già contato. Headroom = max(0, ratingCap*E_prudenziale - impegnato). Conservare formula specifica fido v3.5.2 `(.30*M_net+.20*I_net+.15*media_ricavi_4+.10*E_positive)*rating_factor` come ulteriore limite di prodotto, non sostituto del cap aggregato; rating_factor 1/.95/.90/.80/.60/.35/0. Usare il minore tra formula, headroom aggregato e sostenibilità prudenziale; quest'ultima da calibrare. Startup E250k BBB cap aggregato125k; fido specifico con M50k I50k ricavi0 massimo40k. Patrimonio prudenziale = liquidità + immobilizzazioni a valore prudenziale + crediti netti + scorte al minore costo/realizzo − passività; escludere brand teorico e ricavi futuri. Premi incassati sì in E, no nei ricavi operativi.

Rating B: pagamenti banca30%, fornitori20%, cash flow20%, leva15%, uso fido10%, stabilità risultati5%; score AAA>=95, AA>=85, A>=75, BBB>=60, BB>=45, B>=30, CCC sotto30. Media 4 annate, revisione annuale, una classe per annata salvo grave insolvenza. Definire funzioni normalizzate dei sottoindici con test; non penalizzare picco stagionale fisiologico.

### 5.1 Strutturali finalizzati (R/B)

Erogazione direttamente a venditore/fornitore, mai liquidità libera. Bene identificato e vincolato, finanziamento sul minore prezzo/valore prudenziale; nessun doppio vincolo o mutuo su bene già posseduto per liberare contante. Acconto da cassa propria non da fido. Ammortamento francese, rata ogni annata, tasso fisso alla stipula; interessi maturati da data erogazione, primo periodo pro rata se diverso da 168h (I: definire calendario coerente, mostrare preventivo). Nessun finanziamento di interessi con nuovo credito. Costruzioni a SAL autorizzato, riserva cap prima dell'erogazione.

| Bene | LTV max B | Durata B (annate) |
|---|---:|---:|
| Terreno/uliveto | 80% | 5–20 |
| Fabbricato | 80% | 5–15 |
| Magazzino/cella | 75% | 5–10 |
| Macchina nuova | 80% | 3–8 |
| Macchina usata | 60% | 3–4 |
| Veicolo | 75% | 3–6 |
| Nuovo tradizionale | 75% | 5–15 |
| Nuovo intensivo | 75% | 5–12 |
| Nuovo superintensivo | 70% | 5–10 |
| Recupero uliveto | 60% | 3–8 |

Nuovi impianti: B preammortamento 1–3 annate solo interessi, incluso nella durata. Finanziabilità agricola limitata a investimenti documentati, non trattamenti correnti.

| Quota durata originaria trascorsa | Mutuo 5–10 | Mutuo 11–20 | Leasing |
|---|---:|---:|---:|
| [0,20%) | 3% | 5% | 4% |
| [20,40%) | 2% | 4% | 3% |
| [40,60%) | 1% | 2,5% | 2% |
| [60,80%) | 0,5% | 1% | 1% |
| [80,100%] | 0% | 0% | 0% |

Penale su capitale anticipato, anche parziale; durata originaria non resettata da rimborso parziale. Rimborso parziale riduce rata o durata a scelta. Vendita bene vincolato: saldo e penale alla banca, eccedenza al giocatore; deficit da integrare o piano autorizzato. Annullamento acquisto: erogazione restituita a banca. Ristrutturazione autorizzata esente da penale. Non bloccare l'effetto legittimo di preservare cassa propria mediante acquisto finanziato; evitare aggiramento con fido direttamente o indirettamente destinato a capex/rate.

### 5.2 Circolante e difficoltà

R: scadenza annuale, no rinnovo automatico di capitale scaduto. B/I: durata 168h dalla stipula, preferibile rinnovo allineato al ciclo commerciale senza abbreviare un contratto già attivo; verificare che la scadenza non cada prima degli incassi normali della campagna. A scadenza capitale+interessi dovuti; nuovo fido previa valutazione e rientro, non rollover fittizio. Interesse semplice saldo×tasso×secondi/604800; niente commissione inutilizzato, penale, anatocismo. Rientro automatico da incassi disponibili, rispettando riserve contrattuali. Superamento cap per perdita: stop nuove erogazioni, nessuna accelerazione automatica dei mutui; B due annate di recupero se regolare. Fido scaduto non pagato: 24h tolleranza B, incassi e liquidazione volontaria, poi piano rateale 4–12 annate indicativamente 6%, nessuna nuova liquidità né nuovo fido ordinario. No ristrutturazione opportunistica. Ledger separato per capitale, interesse, penale, arretrato e recupero; nessun saldo cassa fittizio negativo.

## 6. Marketing, rete commerciale e brand

R: canali reali distinti, fiere principale acquisizione B2B, online e TV (soprattutto per marchi distribuiti GDO). Acquisizione clienti, soddisfazione, notorietà e distribuzione distinti. Clienti persistenti con budget/volume annuale, preferenze, territorio, ordini e storico; niente clienti duplicati da più campagne. Privati aggregati in coorti, niente microgestione. B: volumi annui per cliente piccolo/medio/grande:

| Canale | Piccolo | Medio | Grande | Pagamento R |
|---|---:|---:|---:|---|
| Ristorante olio | 150 L | 500 L | 1.500 L | Partenza |
| Hotel olio | 300 L | 1.500 L | 5.000 L | Partenza |
| Bar olive cocktail | 50 kg | 200 kg | 600 kg | Partenza |
| Gastronomia olive | 200 kg | 800 kg | 2.500 kg | Partenza |
| Gastronomia olio | 100 L | 400 L | 1.500 L | Partenza |
| Distributore mensa (es. Campania) | 10 t | 50 t | 250 t | Partenza |
| Grossista oleario | 5.000 L | 25.000 L | 150.000 L | Partenza |
| GDO olio | 20.000 L | 100.000 L | 500.000 L | +72h dalla partenza |
| GDO mensa | 10 t | 50 t | 300 t | +72h dalla partenza |
| Privato olio | 5 L | 15 L | 30 L | Immediato al banco / partenza online |

GDO/grandi catene, incluso Private Label: margini molto bassi, grandi volumi, 72h fisse. Tutti gli altri canali e secondario: partenza, escrow per player. Nessun'altra dilazione lato clienti, no factoring, no insolvenza casuale NPC. Questo NON modifica i saldi dovuti agli agricoltori. Alla partenza contabilizzare ricavo, COGS e scarico; GDO credito commerciale con incasso automatico 72h, anche oltre cambio annata. Eventi idempotenti. Esempio 185k interamente finanziati 7% per 72h = 5.550 euro; non addebitare interessi a chi usa cassa propria.

### 6.1 Fiere (B)

| Evento | Frequenza annate | Costo indicativo | Target |
|---|---:|---:|---|
| Salone regionale olio | 1 | 750–2.500 | Ristoranti, gastronomie, privati |
| Fiera nazionale HoReCa | 2 | 2.500–7.500 | Bar, hotel, ristoranti |
| Salone nazionale agroalimentare | 2 | 5.000–15.000 | Distributori, grossisti, GDO |
| Fiera internazionale food | 4 | 10.000–35.000 | Importatori |
| Salone Private Label | 3 | 7.500–25.000 | GDO |
| Salone internazionale EVO | 3 | 5.000–20.000 | Premium/export |

Prenotazione e partecipazione offline. Scelta prodotti, stand, target e personale. B modello iniziale per regionale/nazionale/internazionale: costo base 750/5.000/10.000, contatti base 20/55/90, fatturato potenziale cliente 1.800/12.000/30.000; stand S/M/L costo ×1/1,7/3 e contatti ×1/1,35/1,7; addetti 350 euro ciascuno, contatti ×(1+0,3 ln(addetti)). Conversione attesa `min(.38,.07+max(0,Q-70)*.005+brand*.001)`; compatibilità e bacino finito prevalgono. Non accreditare ricavi alla fiera: contatto→compatibile→preventivo→ordine→cliente ricorrente. Gestione automatica dei contatti, nessuna telefonata manuale obbligatoria. Non duplicare i contatti né permettere reroll.

### 6.2 Agenti, online, vendita diretta e TV (B)

| Agente (servizio annuo) | Fisso | Provvigione su vendite attribuite incassate |
|---|---:|---:|
| Locale | 1.000 | 3% |
| Regionale | 2.500 | 2,5% |
| Nazionale | 5.000 | 2% |
| Export | 7.500 | 3% |

Selezionare territorio/canale/prodotti, non gestire singoli dipendenti. Online: budget, pubblico, prodotto, scorte, prezzo; modello preliminare CPC `0.45*(1-awareness*.003)*(1+max(0,budget-2000)/20000)`; click=budget/CPC; conversione scenario 1–6%, ordini×carrello; margine dopo costi prodotto/packaging/spedizione/pagamento meno budget. Aggregare budget per territorio/pubblico/annata per impedire aggiramento rendimenti decrescenti spezzando campagne. Riacquisti non richiedono necessariamente nuove ads. Vendita diretta B: banco 1.500/500 ordini annui, punto vendita 10k/2.000, showroom 35k/5.000, negozio 80k/12.000; capacità, non vendite garantite.

Brand: notorietà, reputazione e distribuzione 0–100 per territorio/canale (non globale indistinto). Notorietà da pubblicità/fiere/presenza, reputazione da soddisfazione e qualità, non acquistabile. B decadimento notorietà 3–5% relativo/annata, compensabile dalle vendite. Curva incrementale saturante B per mercato di riferimento: budget 1k/5k/10k/25k/50k/100k → +3/13/24/47/71/92 punti potenziali da base zero; applicare al pubblico ancora non raggiunto, scalare per dimensione del territorio, non sommare punti a ogni campagna. TV locale 10k, regionale 30k, nazionale ridotta 100k, intensiva 300k, internazionale 1M; nessun gate di livello, ritorno limitato dalla distribuzione reale e dalla capacità di vendita. Private Label: marchio cliente, grandi volumi, poco sviluppo notorietà propria; marchio proprio richiede distribuzione e marketing.

Soddisfazione B: qualità30%, prezzo25%, puntualità25%, continuità15%, servizio5%; probabilità riordino per score 0–39/40–59/60–74/75–89/90–100 = 10/30/60/85/95%. Storico smussato, niente perdita immediata dopo un singolo problema. Clienti con ordine ricorrente possono aumentare volumi entro fabbisogno. CRM mostra potenziale, storico, ordini, soddisfazione, scadenze e condizioni di pagamento. La domanda acquisita è limitata da budget personale e macro; marketing non stampa domanda. I: implementare prima CRM/fiere/online/reputazione, poi agenti, showroom, Private Label e TV secondo roadmap reale; non bloccare il motore base in attesa di questi moduli.

## 7. Commesse e prezzi commerciali (R/B)

Ordini spot, ricorrenti e contratti di fornitura personali; gare straordinarie condivise. Frequenze e quantità B (sempre limitate al fabbisogno annuale e al prodotto/packaging):

| Cliente | Ordini/annata | Quantità per ordine indicativa | Validità offerta | Spedizione da accettazione |
|---|---|---|---|---|
| Ristorante | 2–4 | 50–500 L | 24h | 24–48h |
| Hotel | 3–6 | 100–1.000 L | 24h | 24–48h |
| Bar | 3–6 | 20–100 kg | 24h | 24–48h |
| Gastronomia | 4–8 | 50–300 kg | 24h | 24–48h |
| Distributore | 2–6 | 5–50 t | 36h | 48–96h |
| Grossista | 2–4 | 5–50 mila L | 36h | 48–96h |
| GDO | 4–12 | Contratto | 48h | Calendario |
| Privato | 1–3 | 5–15 L | Aggregato | Aggregato |
| Online | Continuativa | Carrello | Aggregato | Aggregato |
| Gare internazionali | Evento | Lotto | 72–168h | 1–3 annate |

MOQ e confezioni intere, quantità compatibili con fabbisogno effettivo; non generare ordini impossibili solo perché la tabella nominale lo permette. Ordini prima della maturazione solo con consegna compatibile. Prezzo da mercato, canale, cultivar, Q richiesta, packaging, volume, brand e anzianità; blocco prezzo alla conferma. Una sola controproposta con esito persistente (B esempio distributore: probabilità clamp .05–.99 di `.88+(soddisfazione-70)*.003-(prezzo/offerta-1)*3.2`; il cliente può ritirare o mantenere offerta). Nessun reroll. R aggiuntivo: il giocatore può ridurre il prezzo richiesto dei prodotti finiti per attrarre più offerte quando scarseggiano, entro budget e domanda residua dei clienti; nessuna duplicazione di domanda con continui cambi prezzo. Non modificare contratti già accettati. Prezzi minimi non imposti salvo non negatività e controlli anti collusione.

Contratti annuali/pluriennali: quantità minime, calendario, prezzo fisso/indicizzato/misto, sconto B 3–8% rispetto spot; volume impegnato sottratto a domanda libera. Nessuna garanzia di ricavi senza consegna conforme. Penali B sulla parte non fornita: rifiuto prima accettazione zero; annullamento3%; ritardo <=12h soddisfazione; 12–24h2%; mancata consegna5%; GDO fino10%; non sommare penalità per stesso esito. Merce non conforme rifiutata. Consegnare quantità parziali solo se previste/accettate, contabilizzare esclusivamente spedito; GDO ogni tranche +72h.

Fattibilità prima accettazione: stock libero e requisiti, blend, packaging, capacità e slot condivisi, liquidità, trasporto, deadline; possibile produzione futura senza stock completo, avviso deficit. Niente prenotazioni doppie. Pianificazione venerdì: domanda confermata/potenziale, scorte compatibili, produzione target meno scorte e conversione in fresco tramite resa reale. Non trattare previsioni come ordini.

Gare: finestra di partecipazione, hard requirements prima dello score; B pesi prezzo40, qualità25, affidabilità20, capacità10, solidità5; normalizzare e definire tie-break server prima del lancio, nessun click-first. Diverse dimensioni di lotto. Subfornitura consortile tramite normali transazioni (§17).

## 8. Terreni, vivaio e catalogo delle 12 cultivar

R: quattro cultivar per Italia, Spagna e Grecia, due a vocazione mensa e due a vocazione olio. Catalogo attivo esclusivo sotto; Chemlali, Biancolilla e Lecciana non generabili nel nuovo catalogo, preservare ID e lineage storici. Impianti intensivi e superintensivi esclusivamente olio, NPC vendono solo terreno nudo e impianti tradizionali. Nessuna riconversione istantanea. T/I/S = tradizionale/intensivo/superintensivo. Tutti i parametri delle tabelle sono B; quote e prezzi presi dai CSV effettivi allegati, non dai mockup.

| Cultivar | Paese | Impianti | kg/ha T | Resa olio % | Mensa % T | Mensa €/kg | Olio €/kg | EVO €/L Q90 | Vivaio × | Frutto g | Q mensa | Q olio |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Nocellara | IT | T | 7000 | 16.0 | 80 | 2.25 | 1.3 | 10.5 | 1.15 | 8.0 | 97 | 96 |
| Cerignola | IT | T | 6000 | 12.0 | 85 | 2.4 | 0.65 | 7.0 | 1.2 | 11.0 | 98 | 85 |
| Coratina | IT | TI | 6500 | 22.0 | 0 | — | 1.5 | 9.0 | 1.0 | 4.0 | — | 98 |
| Leccino | IT | TI | 7000 | 18.0 | 0 | — | 1.15 | 8.5 | 1.0 | 3.0 | — | 95 |
| Picual | ES | TI | 7500 | 22.0 | 0 | — | 1.15 | 7.5 | 1.0 | 3.5 | — | 95 |
| Arbequina | ES | TIS | 6000 | 19.0 | 0 | — | 0.95 | 6.8 | 0.9 | 2.0 | — | 94 |
| Hojiblanca | ES | TI | 7500 | 18.0 | 70 | 1.75 | 1.05 | 7.8 | 1.0 | 5.0 | 94 | 94 |
| Manzanilla | ES | T | 8000 | 17.0 | 80 | 1.65 | 0.9 | 7.5 | 1.0 | 5.0 | 93 | 91 |
| Koroneiki | GR | TIS | 6500 | 21.0 | 0 | — | 1.05 | 7.5 | 1.0 | 1.5 | — | 96 |
| Tsounati | GR | T | 8000 | 22.0 | 0 | — | 1.15 | 8.0 | 1.0 | 3.0 | — | 95 |
| Kalamon | GR | T | 6500 | 19.0 | 80 | 1.9 | 1.1 | 8.5 | 1.1 | 6.0 | 96 | 88 |
| Chalkidiki | GR | T | 7500 | 16.0 | 85 | 2.0 | 0.9 | 7.5 | 1.1 | 9.0 | 97 | 89 |

Costi colturali a regime (esclusa raccolta), fattore prezzo mensa e quote. Il fattore mensa si applica una sola volta rispetto alla Nocellara; fattore calibro distinto. Q potenziale non è Q effettiva. Frazione mensa è ipotesi media, non limite rigido.

| Cultivar | T €/ha | I €/ha | S €/ha | Fattore mensa | q mensa stimata % | q olio stimata % | Quota mensa % | Quota olio % |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Nocellara | 2600 | — | — | 1.0 | 3 | 0.5 | 12.26307 | 3.03312 |
| Cerignola | 2600 | — | — | 1.1 | 2 | 0.0 | 9.71825 | 0.00000 |
| Coratina | 2600 | 4600 | — | — | 0 | 3.0 | 0.00000 | 10.37030 |
| Leccino | 2200 | 3200 | — | — | 0 | 3.0 | 0.00000 | 10.37030 |
| Picual | 2200 | 3400 | — | — | 0 | 32.0 | 0.00000 | 20.11995 |
| Arbequina | 2600 | 4000 | 2800 | — | 0 | 12.0 | 0.00000 | 14.75948 |
| Hojiblanca | 2400 | 3200 | — | 0.85 | 28 | 10.0 | 22.91299 | 13.79820 |
| Manzanilla | 2600 | — | — | 0.8 | 22 | 1.0 | 21.33568 | 3.98858 |
| Koroneiki | 2300 | 3400 | 2800 | — | 0 | 9.0 | 0.00000 | 13.24976 |
| Tsounati | 1700 | — | — | — | 0 | 2.0 | 0.00000 | 6.32174 |
| Kalamon | 2600 | — | — | 0.95 | 10 | 1.0 | 16.31664 | 3.98858 |
| Chalkidiki | 2600 | — | — | 1.0 | 12 | 0.0 | 17.45337 | 0.00000 |

Quote normalizzate separatamente: `w=ln(1+q)*k`, q in punti percentuali, k=1,30 IT altrimenti 1, quota=w/sum(w). Input q sono stime di rappresentatività e non statistiche ufficiali. Somma esattamente 1 per settore usando precisione non arrotondata. Olio = contributo varietale inclusi blend, non tutte vendite monovarietali. Cerignola e Chalkidiki possono generare olio da olive conformi anche con quota dedicata zero, assorbito in blend generici finiti, senza creare domanda aggiuntiva. Non forzare ricette DO/SV incompatibili, verificare Kalamon e nuove cultivar prima del freeze. Parametri sanitari, fenologia, compatibilità per territorio e asset delle nuove varietà da definire, non ereditare identità di varietà eliminate.

T/I/S densità 150/400/1600, moltiplicatori resa 1/1,45/2, preparazione 2.000/3.500/6.000 €/ha, irrigazione 3.500 separata, obbligatoria S e terreno piano compatibile. Età vivaio T/I 1–10, S 1–3. Prima produzione T3, I/S2; piena T15/I9/S5. Curve lineari tra nodi: T età 0,2,3,4,5,6,7,8,9,10,15,80,100 → 0,0,5,15,25,35,45,55,60,67,100,100,95%; I età 0,2,3,5,9,10,15,20,25,35,50,80 → 0,10,25,65,100,100,100,100,95,85,65,30%; S età 0,2,3,5,9,10,15,20,25 → 0,20,55,100,100,100,95,80,60%. Rinnovo S25/I45 annate nei benchmark, conservare terreno e irrigazione, nessun nuovo costo fondiario. Stress trapianto prima annata `1-.025*(age-1)`, seconda metà perdita, terza1. Alternanza e salute nel motore reale.

### 8.1 Prezzi (R/B)

R terreno nudo base 7.500, tradizionale adulto sano **30.000 €/ha complessivi**. B listino vivaio età1–10: **3,5,8,12,17,23,30,38,47,58 €/pianta** × cultivar. Piante acquistate da vivaio più economiche di equivalenti radicate; nuovo impianto non rivendibile immediatamente alla piena valutazione del consolidato. Costi di preparazione, piante e irrigazione separati solo nuovo impianto. Valore uliveto esistente include alberi e infrastrutture ordinarie, non aggiungere di nuovo tali componenti. Oneri acquisizione2% su immobile, non su piante/posa.

| Età impianto tradizionale esistente | Prezzo base complessivo €/ha B |
|---|---:|
| Nudo | 7.500 |
| 1 | 14.000 |
| 3 | 17.000 |
| 5 | 20.000 |
| 7 | 23.000 |
| 10 | 27.000 |
| 15–40 | 30.000 |
| 50 | 28.500 |
| 60 | 27.000 |
| 80 | 24.000 |
| 100+ | 21.000 |

Interpolazione. Fertilità .8/1/1.2/1.4, acqua .8/1/1.25, pendenza .8/.95/1.1 dal master; I: definire condizioni standard cui corrisponde esattamente il base30k (non aggiungere un fattore piano non dichiarato nei benchmark). Stato biologico eccellente 105–110%, buono100, trascurato75–85, degradato50–65 sulla sola componente biologica, non sul terreno. Valorizzazione bancaria prudenziale, no rivalutazione immediata da vivaio. Recupero tramite interventi effettivi.

### 8.2 Salute, costi e verifica finanziaria

R vecchiaia aumenta predisposizione a malattie, non perdita produttiva certa. B moltiplicatori rischio per età1–5=1;6–15=.85;16–30=1;31–40=1.15;41–50=1.35;51–60=1.60;61–80=2;81–100=2.5;>100=3. Applicare a rischio condizionato clima/cultivar/prevenzione, cap 1, niente doppio danno. Costi colturali sopra sono target da ottenere con interventi veri. Raccolta v3.5.2, manuale per mensa, scuotitore 750 €/ha e scavallante 850 €/ha ove compatibili.

Benchmark riproducibili: `olive_v353_cultivar.py`, `Olive_Empire_12cultivar_catalogo.csv`, `Olive_Empire_12cultivar_TIR.csv`. 1.782 righe, 20 combinazioni, tutte età e adulti T, orizzonti 10/20/30; scenari prezzo .85/1/1.15, raccolto .8/1/1.1, costo1.1/1/1. VAN15%. Il codice usa costi colturali ×(.45+.55*f crescita), stress, raccolta manuale interpolata oppure tariffa meccanica, valore residuo prudenziale. Non include malattie per età, logistica, invenduto, finanziamenti, certificazioni, qualità effettiva o alternanza; non costituisce test integrato. Nessuna garanzia di redditività. Migliori impianti vivaio selezionati a 20 annate nello scenario base, stesso impianto ed età in tutti gli scenari:

| Cultivar | Impianto | Età | Capex € | TIR 10/20/30 base % | TIR 20 stress / ottimista % | VAN20 € | Payback |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Arbequina | S | 3 | 28670.00 | 20.56 / 22.06 / 22.02 | 9.78 / 30.19 | 13333 | 5 |
| Cerignola | T | 9 | 21610.00 | 23.78 / 25.27 / 25.39 | 12.10 / 34.20 | 17452 | 5 |
| Chalkidiki | T | 9 | 20905.00 | 26.15 / 27.53 / 27.64 | 13.42 / 37.29 | 20978 | 5 |
| Coratina | I | 5 | 21450.00 | 29.42 / 30.63 / 30.69 | 13.23 / 42.29 | 25406 | 4 |
| Hojiblanca | I | 5 | 21450.00 | 25.49 / 26.85 / 26.94 | 12.43 / 36.59 | 18697 | 5 |
| Kalamon | T | 9 | 20905.00 | 19.36 / 21.07 / 21.27 | 8.35 / 29.38 | 9795 | 6 |
| Koroneiki | S | 3 | 29950.00 | 25.81 / 27.08 / 27.07 | 14.03 / 36.01 | 24506 | 4 |
| Leccino | I | 5 | 21450.00 | 26.37 / 27.69 / 27.77 | 13.09 / 37.60 | 20092 | 5 |
| Manzanilla | T | 9 | 20200.00 | 20.96 / 22.61 / 22.78 | 9.09 / 31.60 | 12053 | 6 |
| Nocellara | T | 9 | 21257.50 | 28.10 / 29.38 / 29.47 | 15.10 / 39.34 | 24615 | 5 |
| Picual | I | 5 | 21450.00 | 28.46 / 29.69 / 29.75 | 14.34 / 40.17 | 23500 | 4 |
| Tsounati | T | 9 | 20200.00 | 22.17 / 23.68 / 23.82 | 12.94 / 31.06 | 13538 | 5 |

Vivaio deve risultare conveniente nel lungo periodo considerando VAN/capitale e rischio, non necessariamente ogni età ha TIR superiore ad adulto. Adulti danno ricavi immediati. Verificare nuovamente tutti gli impianti con rischio sanitario e costi effettivi prima del freeze. Margine industriale diretto teorico su 1t: `L=1000*estrazione/.915`, `costo_L=(1000*prezzo_olive+220)/L+.06`, `margine=(prezzo_EVO-costo_L)/prezzo_EVO`. DO e SV: costi .35/.43 €/kg fresco, rese .90/.85, prezzi 3.80/3.60 × fattore cultivar. Nessun margine garantito a Q inferiore a90; Cerignola, Kalamon e Chalkidiki hanno Q potenziale olio inferiore. Verificare ricette e categorie commerciali prima di abilitare.

| Cultivar | Mensa potenziale t | Olio potenziale mln L | ha equivalenti | Costo olio €/L | Margine olio % | DO % | SV % |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Nocellara | 110367.6 | 68.245 | 75264.0 | 8.753 | 16.64 | 23.98 | 12.42 |
| Cerignola | 87464.3 | 0.000 | 21437.3 | 6.694 | 4.37 | 26.90 | 15.92 |
| Coratina | 0.0 | 233.332 | 148717.1 | 7.214 | 19.85 | — | — |
| Leccino | 0.0 | 233.332 | 168782.2 | 7.024 | 17.36 | — | — |
| Picual | 0.0 | 452.699 | 250062.6 | 5.758 | 23.23 | — | — |
| Arbequina | 0.0 | 332.088 | 265504.7 | 5.694 | 16.26 | — | — |
| Hojiblanca | 206216.9 | 310.460 | 244028.6 | 6.516 | 16.46 | 27.76 | 16.19 |
| Manzanilla | 192021.1 | 89.743 | 90175.5 | 6.088 | 18.82 | 26.90 | 15.03 |
| Koroneiki | 0.0 | 298.120 | 199058.8 | 5.594 | 25.42 | — | — |
| Tsounati | 0.0 | 142.239 | 73659.7 | 5.758 | 28.03 | — | — |
| Kalamon | 146849.7 | 89.743 | 94498.2 | 6.417 | 24.51 | 30.75 | 19.85 |
| Chalkidiki | 157080.3 | 0.000 | 30800.1 | 6.465 | 13.80 | 31.29 | 20.59 |

Fabbisogno a mercato completo: 1,4298 mln t raccolto mensa, 1,125 mln t selezionate, 0,3048 mln t scarti conformi alla molitura, 10,1223 mln t olive olio dedicate; totale 11,5521 mln t fresche, molitura 10,4271 mln t, 1,661989 mln ha tradizionali equivalenti, circa 1,9113 mln con riserva 15%. Capacità mensa selezione 1,644 mln t e trattamento 1,294 mln t con riserva; molitura 11,991 mln t, olio confezionabile 2,5875 mld L e mensa 1,035 mln t (massimi teorici se tutto confezionato, non obbligo). Il codice ripartisce olio da scarti oltre quota specifica su domanda generica compatibile, ipotesi da validare con ordini reali; non duplicare consumo. Resa mensa aggregata .80 distinta da DO/SV specifiche. Esempio 100 player ×10 ha Nocellara → 7.000 t fresche ×.8×.8 = 4.480 t finite, circa 4,06% del potenziale Nocellara, restante NPC obiettivo 105.888 t circa. Le quote accessibili possono essere inferiori. Non scambiare questo scenario statico per una simulazione del motore.

## 9. Manutenzione, usato e linee multiple

R: semplicità, usura riparabile annua e vita strutturale irreversibile, deterioramento qualitativo frantoio solo oltre soglia di olive lavorate; evitare sostituzioni ogni mese reale. Possibilità di vendere impianto per finanziare crescita e possedere più linee simultanee. Nessun microgestione ricambi o guasti casuali frequenti.

| Categoria | Usura riparabile annua B a uso normale | Costo ripristino usura annua / prezzo nuovo | Vita strutturale B |
|---|---:|---:|---|
| Agricoli | 5 punti | 2% | 30 annate equivalenti |
| Frantoio | 4 | 1,5% | 8.000 ore equivalenti |
| Mensa | 4 | 1,5% | 10.000 ore equivalenti |
| Confezionamento | 3 | 1% | 12.000 ore equivalenti |
| Trasporti | 5 | 2,5% | 25 annate equivalenti |
| Celle | 2 | 1% | 40 annate |
| Silos/serbatoi | 1 | 0,5% | 60 annate |

I: distinguere condizione C 0–100 e contatore W di quantità cumulata; costo ripristino proporzionale ai punti mancanti/aliquota annua, non reset gratuito; manutenzione ripristina C100, non W. Autorizzazione massiva, esecuzione solo su macchine non in uso o slot prenotato. Calibrare curva utilizzo normale vs intensivo, non introdurre doppio costo per usura già inclusa nelle tariffe di processo; contabilizzare separatamente usura economica/ammortamento non cash e manutenzione effettiva cash.

| C | Capacità relativa | Sovracosto lavorazione |
|---|---:|---:|
| 95–100 | 100% | 0 |
| 80–<95 | 95% | 5% |
| 60–<80 | 85% | 10% |
| 40–<60 | 70% | 20% |
| 20–<40 | 50% | 35% |
| <20 | 0 | fermo |

Vita produttiva = capacità nominale oraria in unità coerente × ore equivalenti. Frantoio decanter S/M/L/XL 1500/5000/15000/40000 kg/h → 12.000/40.000/120.000/320.000 t nominali. Ore in stessa base temporale delle capacità del catalogo, niente doppia compressione. Ogni macchina conta quantità realmente processata una volta; non contare inattività. Su linea mista applicare contatori singole macchine (olio e olive hanno unità diverse), non assegnare ad ogni macchina indistintamente tutte le tonnellate dell'impianto. Un frantoio M a 60h equivalenti/annata dura 133 annate nominali, soglia Q circa107; calibrare rispetto al reale utilizzo dei player. La sostituzione per crescita può precedere largamente fine vita.

| Vita nominale consumata | Malus Q strutturale frantoio | Capacità strutturale |
|---|---:|---:|
| 0–80% | 0 | 100% |
| 85% | 1 punto | 100% |
| 90% | 2 | 98% |
| 95% | 4 | 95% |
| 100% | 7 | 90% |
| 110% | 12 | 80% |
| 120% | non lavorabile | 0 |

Interpolazione fino al fermo, non sommare tutti i malus strutturali lungo la linea: massimo delle macchine di estrazione rilevanti. I: malus manutenzione e processo da definire separatamente senza duplicare la medesima perdita; Q output <= Q input. Il lotto non può oltrepassare soglia fermo senza pausa e WIP tracciato. Avvisi prima80%, UI vita residua max(0,100-W%), mostra extra vita separata. Per altri impianti applicare cap strutturale e fine vita, non inventare malus Q olio su imbottigliatrice; calibrare.

Usato B: valore nuovo corrente × curva W × C/100 × .99^età_annate. Nodi W0/10/20/40/60/80/90/100/120% → .85/.80/.75/.60/.45/.25/.15/.05/.02; interpolazione. 120% solo rottamazione. Ritiro NPC prudenziale o mercato secondario, niente acquisto/rivendita istantanea in profitto, prezzi finiti e vincolo bancario §5.1. Trasferire storico di usura, seriale, età, condizione; non azzerare con cambio proprietario. Valore contabile distinto da offerta NPC.

Linee multiple: nessun cap artificiale; spazio fisico, capitale, infrastrutture, buffer, magazzino e logistica. Una linea molisce un lotto per volta; più linee indipendenti in parallelo. Macchine condivise prenotate su slot reali, collo di bottiglia per stadio e unità: 2 linee 5t/h + lavatrice condivisa 7,5t/h ≤7,5t/h (potenzialmente meno per altri stadi). Non sommare targa di macchine in serie; capacità di filtrazione/separazione convertita con resa effettiva. Un ordine può usare più linee solo con split esplicito, sublotti e lineage. Conservare orchestratore DAG v3.5.2, tick20min, prenotazioni atomiche, offline, stop/ripresa senza duplicazione. Installazione/rimozione e rivendita vietata mentre una risorsa è riservata/occupata salvo cancellazione sicura. Dimensioni S/M/L/XL restano catalogo preesistente; capacità sopra riferita al decanter, non promessa di throughput end-to-end. Dashboard macchine C/W/ETA/costo e bottleneck.

## 10. Traguardi e regole generali Base/Premium

R: premi monetari a più soglie per risultati economici, produttivi e qualitativi, una tantum. B:

| Metrica | Soglie | Premi euro corrispondenti |
|---|---|---|
| Fatturato cumulato | 100k/500k/1M/5M/10M/50M/100M | 2.500/7.500/15.000/40.000/75.000/200.000/350.000 |
| Raccolta propria | 10/100/1000 t | 1.500/5.000/20.000 |
| Olio prodotto | 10k/100k/1M L | 2.500/10.000/50.000 |
| Confezioni vendute | 100k/1M | 15.000/60.000 |
| Primo EVO Q90/Q95 | lotto significativo | 2.500/5.000 |
| Prima produzione BIO/DOP | conforme | 5.000/7.500 |
| 10 lotti consecutivi Q90 | significativi | 15.000 |
| Primo premio/prima vittoria internazionale | evento effettivo | 20.000/50.000 |
| Clienti effettivi attivi | 10/50/100 | 2.500/10.000/20.000 |
| Prima esportazione/prima GDO | consegna completata | 5.000/20.000 |
| Annate consecutive in utile | 10 | 25.000 |
| Annate senza insolvenza | 20 | 50.000 |

Premi separati da ricavi operativi, una tantum per azienda e traguardo con ledger idempotente. Definire quantità minima lotti significativi e impedire split artificiale, scambi circolari, wash trading, reset account opportunistico. Non contare blending/repack come nuova molitura. Premi BIO/DOP e concorsi solo quando moduli disponibili. Baseline da testare per effetto monetario e capitale iniziale.

Base: coda lotti esistenti autorizzati, sottofasi automatiche, offline, fattibilità, blend, squadre, gare, contratti, aggregazione ordini, traguardi. Premium: programmazione futura14 giorni e piani/report avanzati, non vantaggio prezzi/Q/capacità/conversione. Perimetro definitivo funzionale §18.


## 11. Espansione aziendale e UX di gruppo (R)

Nessun livello massimo, nessuna soglia patrimoniale per sbloccare macchine o export. Una sola azienda può possedere più sedi in più territori e paesi, un ledger consolidato e magazzini fisici per sede; nessuna burocrazia societaria, bilanci fiscali nazionali o valuta separata. Il giocatore deve poter crescere per anni. Disponibilità finita dei terreni, capitale circolante, domanda, capacità, logistica e scorte sono i vincoli naturali. Nessuna penalità artificiale legata alla dimensione. Sedi nuove in regioni configurate; includere Italia centrale, Creta e Macedonia greca per le nuove cultivar, senza inventare una distribuzione catastale definitiva. Export anche in territori non produttivi; apertura commerciale via clienti, fiere, agenti, reputazione e consorzi entro budget di domanda. Trasferimenti interni tra sedi senza ricavo fittizio, costo logistico e stock in transito tracciati.

Operazioni massive Base e Premium: selezione multipla, filtri per paese, sede, cultivar, salute, età, certificazione, intervento necessario; anteprima quantità/costo/risorse/compatibilità, conferma unica, esecuzione per elementi idonei con risultato dettagliato. Non far partire interventi incompatibili o non coperti da liquidità. Obiettivo 2–3 click per operazione tipica, non promessa rigida; 15–30 minuti al giorno anche per grandi aziende. Dashboard consolidata per eccezioni: trattamenti, scorte basse, commesse, incassi, manutenzione, scadenze. Drill-down facoltativo. Orchestratore assegna lotti già disponibili e autorizzati alle linee compatibili, rispetta priorità e colli di bottiglia. Nessun teletrasporto tra sedi o doppia prenotazione. Gestione manuale sempre possibile. Il Base può autorizzare adesso una catena di operazioni su risorse esistenti, il Premium pianificare operazioni future entro 14 giorni (§18).

Classifiche facoltative: patrimonio, ricavi/utile ultime4 annate, ROE medio pluriennale, volumi agricoli/olio/mensa, qualità ponderata, export, notorietà, crescita organica. Soglie minime rappresentative per indicatori relativi, coorti per anzianità aziendale, anti wash-trading. Gare e concorsi non obbligatori, nessun reset del patrimonio. Concorsi indicativamente ogni4 annate: EVO monovarietale, blend, BIO, DOP, mensa; riconoscimento internazionale ogni8 annate. Premiare qualità e conformità reale, non patrimonio o abbonamento. Trofei permanenti, premi monetari configurabili una tantum, valorizzazione del lotto premiato non bonus permanente Q. Evitare duplicazione con traguardi §10.

## 12. Marketing varietale ed eventi del mondo (R/B)

Notorietà brand aziendale, reputazione produttiva aziendale e preferenza globale per cultivar sono tre variabili distinte. Pubblicità del marchio agisce soprattutto su brand, campagne monovarietali/fiere/concorsi anche sulla preferenza, campagne territoriali consortili e TV dedicate hanno maggiore effetto varietale. I contatti commerciali generati appartengono alla rete del finanziatore o ai membri autorizzati; l'effetto sulle preferenze è un'esternalità a beneficio del mercato. Non aumentare automaticamente Q o reputazione produttiva pagando pubblicità.

B aggiornamento quote ogni4 annate, max 0,5 punti percentuali per cultivar per revisione, rendimenti decrescenti su spesa aggregata (non per campagna), vendite effettive e soddisfazione pesano; persistenza pluriennale e graduale ritorno verso quote iniziali. I: proporre delta normalizzati con somma zero per settore, proiettarli simultaneamente su simplex con vincolo ±.005 rispetto alla quota precedente; non rinormalizzare a posteriori violando il cap. Quote dedicate zero per cultivar non compatibili restano zero. Calibrare coefficienti e ritorno al baseline con test; non cambiare composizione solo perché cresce produzione. Domanda totale invariata per redistribuzione; gli NPC ricalcolano target gradualmente. No spesa circolare, vendite fittizie o acquisti ripetuti per amplificare segnale. La notorietà globale non è un prezzo garantito.

Eventi stagionali configurabili dall'amministratore, accessibili a tutti. Promozioni vivaio ogni4–8 annate, durata indicativa 7 giorni reali, sconto 20–30%; eventi industriali ogni8, fiere speciali ogni4–8, concorsi ogni4, anniversario annuale reale. Rotazione sulle 12 cultivar, ad es. Coratina −25%, Nocellara −20%, Kalamon −30%, Manzanilla −25%, Arbequina −20%, Cerignola −20%; nuove cultivar attivabili con configurazione. Possibili promo macchinari e ritiro usato, commesse dedicate, fiere tematiche, nuovi territori. Non alterare produttività/Q, non incentivare automaticamente sovrapproduzione; scegliere cultivar guardando domanda residua e capacità futura, non solo ettari attuali. Commesse evento sottratte a budget finale, no nuova domanda duplicata. Sconti non cumulati indiscriminatamente e niente rivendita immediata profittevole; costo storico effettivo, quantità promozionali finite, vincoli anti arbitraggio. Nessun obbligo di login quotidiano.

Admin event: ID, nome, inizio/fine UTC, stato draft/scheduled/active/closed, cultivar/regioni/prodotti, percentuale e quantità sconto, regole cumulabilità, gare/fiere collegate, premi, banner, audit log. Job idempotenti inizio/fine; contratti conclusi mantengono prezzo, niente retroattività. Non richiedere deploy codice per nuova campagna. Eventi non esclusivi Premium.

## 13. Logistica e trasporti (R/B)

R costo sempre a carico di chi compra nelle transazioni commerciali, distanza incide sul prezzo consegnato e sui tempi. Organizzazione automatica, niente autisti, carburante, traghetti, pedaggi, percorsi, carico manuale o incidenti. Consegna offline. Movimentazione propria locale quasi invisibile: **1 minuto reale, gratuita**, nessun mezzo obbligatorio. Eccezione distinta per terreni lontani e conferimenti agricoli locali, non usare tempi del pallet commerciale per il normale flusso di raccolta. Acquisti di olive da altri player e forniture esterne commerciali usano tariffa pallet; conferimenti diretti agricoli locali concordati usano tabella agricola. I: distinguere `shipment_type=internal_local|farm_direct|commercial` e mostrare preventivo, non permettere classificazione artificiosa per evitare costi. Per agricoltore player/industriale in conferimento diretto locale applicare farm_direct; scambio da mercato secondario commerciale applica commercial. Oltre200km usare preventivo commerciale, salvaguardare qualità.

| Distanza agricola | €/kg conto terzi | Tempo reale |
|---|---:|---:|
| Terreno proprio nella zona stabilimento | 0 | 1 min |
| Fino10 km | .005 | 2 min |
| 11–30 km | .010 | 5 min |
| 31–60 km | .020 | 10 min |
| 61–100 km | .030 | 15 min |
| 101–200 km | .045 | 20 min |

R raccolta genera lotti progressivi, trasferiti automaticamente verso sede scelta, deterioramento continua durante viaggio, nessun malus extra. Terreno proprio fuori zona segue distanza e costo. Acquirente industriale paga conferimenti esterni, non coltivatore. Conservare prezzo olive separato dalla logistica e condizioni credito commerciale; costo trasporto pagato alla prenotazione/partenza secondo preventivo, non dilazionato automaticamente come merce.

| Distanza commerciale | €/pallet B | Tempo reale B |
|---|---:|---:|
| fino50 km | 15 | 2 min |
| 51–150 | 25 | 5 min |
| 151–300 | 40 | 10 min |
| 301–600 | 60 | 30 min |
| 601–1000 | 85 | 1 h |
| 1001–1500 | 110 | 2 h |
| 1501–2500 | 150 | 4 h |
| oltre2500 continentali | 200 | 6 h |

B interpolare prezzo ai nodi distanza (15 fino50, poi25 a150,40 a300,60 a600,85 a1000,110 a1500,150 a2500,200 a3500; oltre cap tariffa continentale da calibrare); tempi per fascia come tabella, non arrotondare ai tick20min. Scheduler eventi con timestamp al minuto/secondo per consegne 1–10min. Nessuna sospensione weekend. Per rotte extra continentali definire preventivi separati prima di abilitare export. Distanza effettiva di gioco tra origini/destinazioni, deterministica e visibile; non fissare tempi per nazionalità del venditore.

| Formato | Quantità equivalente/pallet B |
|---|---:|
| Fusti rossi 4×150 kg netti | 600 kg |
| Secchielli 5 kg | 500 kg |
| Secchielli 10/15 kg | 600 kg |
| Vasetti 500g | 480 kg netti |
| Vasetti 1kg | 600 kg netti |
| Bottiglie 500/750/1000 ml piene | 600 L |
| Latte5 L | 800 L |
| IBC sfuso | 1000 L |
| Cassoni olive fresche 2×240kg | 480 kg |
| Bottiglie vuote esempio | 1200 unità |

Definire capacità specifica SKU per concimi, fitofarmaci, tappi, etichette, bottiglie, vasetti, cartoni e tutti i packaging dal catalogo, peso lordo e ingombro; 1200 bottiglie vuote è esempio non universale. `pallets=ceil(qty/cap)` per formato o consolidamento fisicamente compatibile; piccoli ordini e pacchi privati B da calibrare (non imporre pallet intero a singola bottiglia e-commerce senza verifica). Per ora pallet intero minimo per B2B. Trasporto refrigerato opzionale +30% B e k freddo §2 quando disponibile. Non resettare Q in viaggio. Autocisterne e sfuso equivalenti pallet secondo capacità, niente doppia fatturazione contenitori.

Portale fornitori: locale +15%, regionale base, nazionale −5%, produttore diretto −10%, internazionale −15% rispetto listino, sconti volume preesistenti (packaging 1k0%,5k5%,10k10%,25k15%,50k20%,100k25%,250k30%,500k35%). Tempi dipendono dalla distanza, locale tipico2min e regionale5–10min, non tempi precedenti fissi. Mostrare prezzo merce, sconto, pallet, trasporto, costo totale consegnato, costo unitario, ETA, disponibilità e qualità; ordinamento per costo consegnato/ETA. Esempio 10.000 L IBC: 10 pallet; vicino50km a8,50€/L costo85150, lontano2500km a8,40€/L costo85500. I costi esatti valgono anche per approvvigionamenti concimi/packaging. Costo storico scorte = acquisto + trasporto; non addebitare due volte in COGS. Per trasferimenti interni capitalizzare o contabilizzare costo secondo ledger coerente, nessuna vendita fittizia.

Mezzi propri facoltativi: costo operativo B 50% equivalente conto terzi + manutenzione §9; capacità e viaggi auto, nessun autista manuale. Risparmio solo su costi che l'azienda avrebbe sostenuto. Capacità non duplicabile, considerare ritorno mezzo e disponibilità; overflow a NPC se autorizzato. Testare payback e non garantire arbitraggio.

Ordine: riserva stock, fondi e spazio destinazione; partenza trasferisce proprietà/stock in transit e contabilizza ricavi/COGS, incasso immediato per cliente ordinario, GDO e grandi catene +72h reali dalla partenza. Arrivo idempotente rende merce utilizzabile, nessuna rivendita/lavorazione prima. Spese di trasporto a carico acquirente anche su vendite NPC. Se destinazione non ha spazio, non perdere merce: riserva preventiva, gestione eccezione WIP/transito. Scheduler indipendente dai tick produttivi. Prezzo e ETA confermati persistono; gestione insolvenze secondo §5 e §7.

## 14. Certificazioni BIO e DOP (R/B)

Solo BIO e DOP nel nuovo catalogo, nessuna IGP. Le regole DOP sono semplificazioni di game design e non equivalgono a disciplinari legali reali. Certificazioni non acquistabili con denaro reale, non aumentano Q. Una sede può lavorare lotti certificati e convenzionali con separazione, pulizia e tracciabilità automatica, nessuna linea dedicata obbligatoria. Certificazione sul lotto, abilitazione sul soggetto/sede; niente contaminazione di lotti residui quando parte di un lotto è usata in blend. Premi potenziali solo domanda interessata, non prezzo minimo garantito.

### 14.1 BIO

Conversione per appezzamento 3 annate complete (21 giorni reali), primo raccolto dopo completamento; durante conversione vendere convenzionale. Accessibile fin dall'inizio. Acquisto terreno già certificato/conversione preserva storico verificato, nuovo proprietario deve aderire e rispettare requisiti. B adesione agricola 500+50€/ha, rinnovo 300+30€/ha per annata. Definire anche tariffa industriale BIO esplicita prima del freeze (non concordata). Concimi e fitofarmaci solo autorizzati BIO nel catalogo; non significa assenza assoluta di prodotti fitosanitari. Vietare trattamenti convenzionali non autorizzati e concimi minerali incompatibili. Effetto da motore agronomico, nessun malus fisso resa. B efficacia mosca 90% convenzionale vs60% BIO; fungicida85% vs65%; protezione24h vs16h; prezzo prodotto mosca28 vs35, fungicida22 vs30 (unità da catalogo, non €/ha impliciti). Sono coefficienti simulati, non indicazioni agronomiche reali. Più interventi possono aumentare costi; eventi sanitari condizionati da clima e prevenzione. Scenario grave infestazione: perdite convenzionale10–20%, BIO25–40% illustrative, non sommare malus forfettari alla simulazione. UI mostra stima rischio e scelta: preservare BIO con trattamenti idonei oppure usare convenzionale con avviso esplicito, perdita stato dell'appezzamento e conversione ricomincia. Non togliere certificazioni di altri appezzamenti/lotti storici conformi. Evitare perdita retroattiva non motivata; lotto contaminato perde status. Blend BIO solo se tutti componenti e fasi conformi. In assenza clienti BIO vendibile convenzionale senza premio.

### 14.2 DOP come traguardo reputazionale

R non disponibile da subito. B azienda reputazione produttiva≥80/100, almeno5 annate produttive completate, Q media della cultivar nelle ultime3≥90, attività rappresentativa, territorio e tracciabilità conformi. Nessun requisito di ricchezza, ettari o fatturato; non conseguibile con sola pubblicità. Applicare separatamente ad agricoltore e industriale secondo ruolo; materie prime da filiera abilitata. Q lotto≥90 e 100% cultivar prevista, origine e trasformazione/confezionamento nella zona ammessa (per regola gioco). Nessuna DOP per blend di cultivar diverse. Unione lotti stessa cultivar e stessa DOP consentita se tutti conformi. Utilizzare parte lotto DOP in blend declassa solo output, non residuo né abilitazione stabilimento. Esempio 10kL Nocellara DOP Q96 +8kL Biancolilla storica Q94: prelievo4k+6k → blend10k Q94,8 convenzionale, residuo Nocellara6k DOP; nel catalogo attivo usare analogo esempio con Leccino Q94. Non etichettare blend BIO+DOP se multi cultivar; BIO resta se tutti componenti BIO.

B adesione agricola750, rinnovo300+25€/ha; adesione stabilimento1500, rinnovo750 per annata. No conversione pluriennale aggiuntiva oltre requisiti reputazionali. Reputazione iniziale50, qualità40%, continuità25%, soddisfazione20%, puntualità10%, tracciabilità5%, finestra ultime4 annate e smoothing da calibrare. Non aumentare per età passiva. Sotto70 per2 annate consecutive sospensione nuovi lotti; sotto60 sospensione immediata proposta; 60–69 osservazione,70–79 attiva,≥80 attiva. Riattivazione reputazione≥80 e annata conforme. Lotti già certificati conservano status se restano conformi e Q≥90. Verificare regole di mantenimento senza retroattività. Rinnovi automatici solo autorizzati e con fondi; niente documenti/ispezioni manuali casuali.

| Cultivar | Zona DOP di gioco | Prodotto |
|---|---|---|
| Nocellara | Sicilia | mensa e olio |
| Cerignola | Puglia | mensa |
| Coratina | Puglia | olio |
| Leccino | Italia centrale | olio |
| Picual | Andalusia | olio |
| Arbequina | Catalogna | olio |
| Hojiblanca | Andalusia | mensa e olio |
| Manzanilla | Andalusia | mensa |
| Koroneiki | Peloponneso | olio |
| Tsounati | Creta | olio |
| Kalamon | Peloponneso | mensa |
| Chalkidiki | Macedonia greca | mensa |

| Prodotto | BIO premio B | DOP premio B | BIO+DOP premio B |
|---|---:|---:|---:|
| Olive fresche | 25% | 10% | 30% |
| Olio sfuso | 25% | 20% | 35% |
| Mensa trasformata | 30% | 25% | 45% |
| Olio confezionato | 35% | 30% | 50% |

Premi combinati non additivi. Clienti specializzati (gastronomie, hotel, ristoranti alto livello, export, GDO BIO, e-commerce, vendita diretta) hanno requisiti e disponibilità a pagare propri; grossisti ordinari meno interessati. Generare commesse certificate entro domanda esistente, non crearne una aggiuntiva per ogni bollino. Fiere BIO/territoriali, filtro fornitori certificati e avvisi conformità. B terreno adulto convenzionale30k, BIO già convertito33k, in conversione31k, BIO in zona DOP34,5k come esempi prudenziali, non DOP automaticamente ereditata. Da calibrare con TIR e rischio; nessuna rivalutazione garantita.

## 15. Scarti e smaltimento (R/F)

Escludere dalla versione attuale sottoprodotti commerciali, sansa, nocciolino, acque reflue/vegetazione, depurazione, magazzini scarti e micromanagement. Rese di trasformazione restano; massa non recuperabile esce dal ciclo con evento contabile/massa astratto, nessun ricavo aggiuntivo e nessun costo separato: incorporato nelle tariffe di processo. Olive non da mensa ma idonee alla molitura NON sono scarto da eliminare, mantengono lineage e destinazione. Prodotto non idoneo/scaduto rimosso tramite operazione astratta, con svalutazione inventario una sola volta. Nessuna rigenerazione. Non introdurre nuovi sistemi fino a indicazione successiva.

## 16. Grandi commesse e concorsi nel mondo permanente

Gare facoltative per player individuali e consorzi; finestra e requisiti pubblici, no click-first. B ordini alberghieri10–50k L, GDO regionale50–150k L, nazionale200–500k L, importatori500k–2M L, grandi gruppi2–10M L, distributori mensa500–5000t; frequenze da settimanale a ogni2–8 annate secondo segmento. Dimensionare alla domanda accessibile e capacità effettiva; non generare volumi enormi in server iniziale solo per raggiungere tabelle. Suddividere in lotti (es.2M L in20×100k), anche lotti minori; candidati possono offrire su più lotti entro riserve. Requisiti hard Q, categoria, cultivar, BIO/DOP, packaging, tempi e solvibilità. Per aste individuali conservare §7 (prezzo40/qualità25/affidabilità20/capacità10/solidità5). Per aste consortili §17. Incassi GDO/grandi catene72h; altri alla partenza. Solo consegne effettive conteggiate a fatturato e classifica. Concorsi qualitativi e traguardi §10/11, no bonus permanenti a Q. Nessuna condizione di vittoria del mondo.

## 17. Consorzi (R/B)

R collaborazione facoltativa nel mondo permanente. Aziende indipendenti, patrimonio e reti personali propri; consorzio consente acquisti collettivi, specialisti, agenti, marketing territoriale, subforniture e grandi commesse all'asta. Non serve consorzio per giocare o avere azienda redditizia. B fondazione25k euro gioco, minimo3 membri, max20, un consorzio per azienda, presidente1 e max2 vice. Ruoli, inviti/accettazione, chat, bacheca, mercato interno, tesoreria separata, classifica consorzi per commesse effettive e qualità. Nessun aumento cap membri a pagamento. I: permessi granulari, log audit, transazioni atomiche, successione presidente e uscita/inattività da definire; non confiscare patrimonio di aziende inattive. Possibilità di uscita senza perdere asset personali, impegni già sottoscritti restano fino a regolamento. Non implementare automaticamente archiviazione distruttiva dopo 90 giorni; non esiste più cap demografico di game design.

Tesoreria: quota ingresso0–10k, annua0–5k, commissione commesse0–5%, contributi volontari con conferma esplicita. Fondi solo per servizi autorizzati, gare e marketing collettivo; no prelievi arbitrari presidente, no trasferimenti gratuiti per aggirare mercato/credito. Ledger separato, visibilità a membri, budget, autorizzazioni e regole di rimborso esplicite prima dell'adesione. Non considerare tesoreria comune come patrimonio individuale o garanzia bancaria multipla. B niente prestito consortile in prima implementazione (non concordato).

| Specialista | Costo €/annata B | Beneficio massimo indicativo B |
|---|---:|---|
| Agronomo | 12.000 | -10% sprechi materiali agricoli; esempio capacità250ha |
| Fitopatologo | 15.000 | maggiore efficacia preventiva, coefficiente da calibrare |
| Tecnologo alimentare | 18.000 | riduce perdite evitabili, mai Q superiore input o resa oltre limite |
| Resp. manutenzione | 12.000 | -15% costo manutenzione |
| Resp. logistica | 15.000 | -10% tariffa negoziabile |
| Buyer | 18.000 | acquisti collettivi |
| Agente commerciale | 15.000 | contatti commerciali finiti |
| Export manager | 30.000 | opportunità estere aggiuntive entro mercato |
| Resp. marketing | 25.000 | maggiore efficienza campagne comuni |

Capacità di servizio per specialista e allocazione ai membri; es. 1000ha richiedono4 agronomi per copertura piena, non bonus illimitato. Altri cap e coefficienti da calibrare prima di attivare. Beneficio solo sui costi pertinenti e non duplicato da più specialisti sul medesimo volume; nessun bonus diretto a Q, credito, crescita o certificazione. Assunzione e rinnovo con fondi tesoreria, nessuna gestione turni. Se fondi insufficienti, avviso e sospensione futura, nessun saldo negativo non autorizzato. Servizi acquistati solo con valuta gioco, stessi per Base/Premium.

Acquisti collettivi: membri autorizzano SKU, quantità, prezzo consegnato massimo e budget; buyer aggrega quantità per stesso fornitore/ordine e applica scaglione volume preesistente, ripartisce sconto e costo merce pro rata, spedisce direttamente a destinazioni reali con tariffa relativa. Nessun magazzino consorzio obbligatorio. Esempio 100k bottiglie ×.40 ×.75=30k prima trasporto; confronto individuale ricalcolare usando scaglioni reali, non hardcodare risparmio. Se totale non raggiunto, conferma nuova condizioni o annulla; no riserva doppia. Niente ordini automatici non autorizzati.

Aste consortili: offerta sigillata al ribasso, chiusura 24–72h, prezzo massimo committente, hard requirements prima dello score. Membri autorizzano quantità, qualità minima, prezzo netto minimo, sede/tempi e risorse; consorzio aggrega impegni verificabili prima di concorrere. Nessuna promessa duplicata su altre gare. B score prezzo50%, Q20%, reputazione consorzio20%, puntualità10%; definire funzioni normalizzate pubbliche, tie-break deterministico non legato all'ultimo click, es. prezzo score 100*min prezzo valido/prezzo offerto, qualità e reputazione 0–100, puntualità storico 0–100 (I); solo offerte conformi. Riserve fondi/stock/capacità decadono per sconfitti, impegni vincitori diventano contratti. Offerta modificabile prima chiusura solo con riserve aggiornate e autorizzazioni valide; non mostrare offerte concorrenti prima della chiusura. Tutti i prezzi e costi mostrati; asta non equivale a pagamento anticipato. Subfornitura agricoltori/frantoi a confezionatori mediante normali transazioni interne, non duplicare consumo finale, prezzi anti collusione. Non imporre integrazione verticale a tutti i membri.

Esempio commessa500k L a11,20 → 5,6M ricavi, commissione2%=112k, 5,488M ai fornitori del prodotto finale; membro50k L riceve548.800 prima dei propri costi. Distribuire soltanto ricavi incassati per tranche secondo accordi, alla partenza o +72h per GDO/grandi catene. Ledger consortile incasso e distribuzione idempotenti, distinguere commissione da fatturato aziende; nessuna doppia contabilizzazione nel totale finale. Membro inadempiente sostiene principalmente propria penalità contrattuale, consorzio subisce reputazione e eventuale quota responsabilità preautorizzata. Non addebitare indiscriminatamente altri membri; consentire sostituzione fornitura con loro consenso e capacità disponibile. Reputazione consortile B: commesse conformi40%, qualità25%, puntualità20%, affidabilità finanziaria15%, storico smussato, accesso progressivo alle grandi gare in base a risultati/capacità, soglie da calibrare. Classifiche facoltative, riconoscimenti senza azzeramento aziende.

## 18. Base/Premium e monetizzazione (R/B)

R no pay-to-win diretto: medesimi prezzi, Q, rese, capitale, capacità, credito, certificazioni, aste e bonus consortili. Base include aziende e sedi senza cap artificiale, mass operations, dashboard consolidata, osservatorio, dati contabili essenziali, blend ottimizzato, code esistenti autorizzate e produzione offline, tutte le gare, eventi, promo, consorzi, acquisti collettivi e specialisti. Pianificazione/prenotazione necessaria per commesse consortili già accettate disponibile a tutti; niente obbligo di abbonamento per gestire grandi aziende. Premium pianificazione futura max14 giorni reali (2 annate), calendario agricolo/industriale, approvvigionamenti programmati, report avanzati, storico analitico, TIR/VAN/payback, forecast liquidità, esportazione CSV/Excel, personalizzazioni estetiche. Operazioni future sottoposte agli stessi requisiti e costi al momento dell'esecuzione, no risorse virtuali. Riordino condizionale solo piano esplicito di durata max14 giorni con SKU, fornitore, soglia scorta, quantità, prezzo consegnato max e budget totale; nessun trading autonomo illimitato. Avvisi scorte e informazioni necessarie per decisioni disponibili Base. Scadenza abbonamento: operazioni già avviate e contratti confermati continuano, nuove operazioni future non avviate sospese, piani conservati consultabili/riattivabili; nessuna perdita asset, coda Base o consegne. Testare parità a parità azioni e vantaggio indiretto organizzativo in simulazione.

B prezzo Premium 4,99€/mese o39,99€/anno (circa33% sconto), prova7 giorni una tantum attivabile a scelta. Non congelare prezzi commerciali reali senza verifica di IVA, commissioni, infrastruttura e conversione. Estetica futura1,99–9,99€ senza effetto economico, Q, NPC, brand o reputazione. No valuta gioco acquistabile, accelerazioni crescita/processi, sconti esclusivi macchine, cap credito extra, certificazioni, accesso anticipato gare, bonus reputazione, loot box. Nessuna differenza nel funzionamento dei consorzi in base alla quota abbonati.

## 19. Simulazioni, limiti e gate economici

Artefatti precedenti `olive_v353_macro.py`, `Olive_Empire_v353_macro_aziende.csv.gz`, `Olive_Empire_v353_macro_mercato.csv`: 32 mondi da1000 aziende, scenari base, 10ha iniziali, stress, prudente, fino260 annate. Modello aggregato antecedente alla nuova architettura: NON importare vecchi cap/quote. Benchmark storico dopo260 annate base patrimonio mediano6,37M, insolvenze8,91%; scenario prudente10M e0%, 10ha iniziali7,22M/27,44%, stress5,40M/19,91%. Sono esiti di ipotesi semplificate, non risultati del nuovo motore né giustificazione per cap agli investimenti. Evidenziavano squilibri agricoli/industriali; la nuova copertura NPC per cultivar e filiera va testata ex novo. Startup capitale e terreni non congelati: confrontare seed v3.5.2, 5ha e10ha e startup industriali senza terra; evitare dotazioni che distruggono capitale circolante.

Nuova suite: popolazioni variabili (100,1000,10000 o più e crescita/uscita), 20/52/104/260 annate, più seed, tutte cultivar/impianti, scenari concentrati su una sola cultivar o fase, clima/alternanza/malattia, mercati accessibili, ordini e clienti personali, stock per lotto e scadenza, filiera e trasporto per SKU, credito e incassi72h, DOP/BIO, manutenzione, usato e linee multiple, consorzi e aste, marketing e variazione quote, eventi, ingresso/uscita e Base/Premium 1/2/4 login. Misurare patrimonio, ROE, ROIC, TIR, VAN, default/ristrutturazione, margini per segmento, invenduto e sprechi, concentrazione terra e consorzi, prezzo rispetto base, quota NPC, soddisfazione, numero click e tempo di gestione. Verificare conservazione massa, denaro e superficie in ogni evento; NPC non stampano domanda, non cancellano lotti né generano merce gratuita. Target ROE già indicativi (non cap): normale15–25%, efficiente30–40%, eccezionale40–55%, cattiva gestione può perdere. Non dichiarare superata suite prima dell'esecuzione effettiva. Confrontare strategie con e senza consorzio e verificare che entrambe siano economicamente praticabili. Monitorare vantaggio organizzativo Premium e potere di mercato dei consorzi. Modificare coefficienti con configurazione versionata e rollout prudente, non riscrivere storici.

## 20. Migrazione e test obbligatori incrementali

Prima del coding verificare schema e seed effettivi; mappare ID, regole, API e schermate. Migrare versioni catalogo, contratti e job senza riscrivere prezzi storici o Q passata; nuovi coefficienti solo dal timestamp di attivazione, snapshot qualità prima del cambio. Chemlali, Biancolilla e Lecciana legacy leggibili e liquidabili secondo regole versionate, nessun nuovo impianto o nuova commessa dedicata; non trasformare cultivar automaticamente. Strategia di transizione degli uliveti legacy da concordare se esistono salvataggi pubblici. Non revocare unilateralmente contratti NPC/finanziamenti già conclusi. Config centralizzata e versionata. Aggiornare test vecchi: T35 personale (non rivalità tra aziende); T46 k=.010/.001; T53 cap aggregato70% e formula prodotto; T58 niente anticipo fatture in Alpha; T27 budget finale non duplicato. Mantenerne gli invarianti contabili. Nuovi test:

| ID | Scenario | Atteso |
|---|---|---|
| A01 | Due player stessi tipi di agricoltore/cliente | Reti personali non bloccate a vicenda; nessuna massa duplicata |
| A02 | Popolazione 1000→10000 | Nessun cap; mercato strutturale invariato, quote accessibili e capacità NPC adeguate senza duplicazione |
| A03 | Campagna/fiere ripetute | Contatti e domanda residua deduplicati, saturazione |
| A04 | Gara internazionale | Finestre e score persistenti, no click-first |
| A05 | Q96 manuale 24h ordinario/freddo | 75,52 / 93,72 circa |
| A06 | Lotto passa in cella dopo 6h | Decadimento segmentato; niente recupero |
| A07 | Due linee, tre lotti | Due simultanei, terzo in coda, stock unico |
| A08 | Blend 40% Q96 +60% Q80 | Q86,4, nessun bonus, prezzo da composizione/Q |
| A09 | Blend annate diverse | Lineage e data componenti preservati |
| A10 | DO mese13, SV mese15 | Sconto10%, senza reset al confezionamento |
| A11 | DO mese18, SV mese21 | Non vendibile nella baseline B |
| A12 | BBB E250k mutuo120k | Headroom aggregato5k, non 125k aggiuntivi |
| A13 | Fido accordato50k, utilizzato10k | 50k impegnati, interessi solo10k |
| A14 | Mutuo per terreno | Accredito venditore, nessuna cassa libera |
| A15 | Vendita asset180k debito120k penale5% | Netto54k prima altri costi |
| A16 | Rimborso parziale e nuovo tentativo | Penale solo capitale anticipato, durata origine invariata |
| A17 | E cala, debito >70% | Stop nuovo credito, mutui restano a scadenza |
| A18 | Fido scaduto, restart | Un solo evento, nessun rinnovo/interest on interest |
| A19 | GDO partenza venerdì | Incasso lunedì +72h anche offline; credito non duplicato |
| A20 | Cliente normale spedizione | Incasso immediato, nessun credito dilazionato |
| A21 | Riduzione prezzo prodotto finito | Aumenta probabilità entro domanda finita; no duplicate |
| A22 | Controproposta ripetuta/reload | Esito persistente, massimo una |
| A23 | Ordini oltre capacità | Warning e riserve, non doppia disponibilità |
| A24 | Nocellara I o S, Koroneiki S | Prime rifiutate, ultima ammessa solo olio |
| A25 | Catalogo terreno | Adulto T standard30k, nessun I/S acquistabile |
| A26 | Vivaio Koroneiki S anno5 | Piena resa potenziale13t/ha, non garantita |
| A27 | Chemlali/Biancolilla/Lecciana legacy | Nessuna nuova generazione, niente relabel |
| A28 | M frantoio 32k t / 40k t | 80% /100%, malus0 /7 |
| A29 | Manutenzione macchina W95% | C ripristinata, W e malus strutturale invariati |
| A30 | Due linee M + lavatrice7,5t/h | Throughput <=7,5t/h, senza double booking |
| A31 | Usato trasferito | Serial/C/W/età persistenti, no profitto circolare |
| A32 | Premio raggiunto e job ripetuto | Un solo pagamento, no fatturato operativo |
| A33 | Base offline coda autorizzata | Parte senza login aggiuntivo, niente nuovi ordini impliciti |
| A34 | TIR 20 combinazioni | Report riproducibile con flussi e assunzioni, non valori hardcoded |

| A35 | Tutti i player coltivano Nocellara | NPC coprono altre cultivar e filiere; niente trasferimento domanda specifica o impennata prezzo per assenza player |
| A36 | Player superano domanda accessibile specifica | NPC riducono offerta con gradualità; invenduto e variazione prezzi possibili |
| A37 | Quote logaritmiche CSV | Somma1 per settore, moltiplicatore IT1,30; dodici cultivar, venti combinazioni |
| A38 | Raccolto mensa con olive da olio | Massa e domanda finale non duplicate, scarti conformi utilizzati una volta |
| A39 | Terreno NPC acquistato | Superficie globale invariata, proprietà aggiornata atomicamente |
| A40 | Crescita oltre1000 utenti | Nessun blocco di game design, nessuna generazione automatica di ettari |
| A41 | Trasferimento uliveto proprio locale | Arrivo a +1 minuto, costo0, Q coerente, offline |
| A42 | Acquisto locale/regionale | ETA2/5/10min secondo distanza, indipendente tick20min |
| A43 | 10kL IBC, 50/2500km | 10 pallet, trasporto150/1500, costo storico corretto |
| A44 | Concimi/packaging da fornitore distante | Prezzo consegnato e ETA visibili, sconto volume applicato una sola volta |
| A45 | Merce in transito e restart | Nessun consumo anticipato o doppio arrivo, riserva spazio |
| A46 | Mezzo proprio non disponibile | Overflow solo autorizzato; no capacità duplicata |
| A47 | BIO tre annate e trattamento incompatibile | Nessun BIO prima completamento; avviso e reset conversione solo appezzamento interessato |
| A48 | Blend BIO e convenzionale | Output non BIO, lotti residui invariati |
| A49 | DOP reputazione79 o quattro annate | Richiesta negata; pubblicità non aggira requisito |
| A50 | DOP monovarietale Q90 e filiera conforme | Certificabile solo con abilitazioni e territorio validi |
| A51 | Blend multi cultivar usa parte lotto DOP | Output non DOP; residuo e abilitazione conservati |
| A52 | DOP reputazione sotto soglia e recupero | Sospensione nuovi lotti e riattivazione secondo regola; no revoca retroattiva arbitraria |
| A53 | Scarto industriale non recuperabile | Nessun SKU sottoprodotto o ricavo, massa tracciata e costo non duplicato |
| A54 | Selezione massiva 100 appezzamenti | Unica anteprima/conferma; rispetto BIO, fondi, risorse e risultati dettagliati |
| A55 | Due sedi in paesi differenti | Stock fisico distinto, bilancio consolidato, trasferimento senza ricavo |
| A56 | Evento promo inizio/fine e restart | Sconto e quantità idempotenti, no arbitraggio o Q extra |
| A57 | Marketing varietale revisione | Quote sommano1, delta per cultivar <=.005, domanda totale invariata |
| A58 | Fondazione consorzio e adesione | Ruoli e cap membri, ledger separato, nessun prelievo arbitrario |
| A59 | Agronomo 250ha su gruppo1000ha | Copertura limitata, niente bonus illimitato o stacking |
| A60 | Acquisto collettivo100k bottiglie | Sconto25%, 30k merce a base.40, trasporto per destinazione, autorizzazioni |
| A61 | Offerta consortile sigillata | Requisiti hard, score verificabile, riserve uniche, no click-first |
| A62 | Gara persa e restart | Riserve liberate una volta, niente pagamento |
| A63 | 500kL a11,20, commissione2% | 5,6M incasso,112k tesoreria,5,488M membri; niente doppio fatturato |
| A64 | Membro non consegna | Penalità propria e reputazione consorzio, nessuna confisca arbitraria |
| A65 | Uscita consorzio con impegno aperto | Patrimonio individuale intatto, obblighi confermati persistono |
| A66 | Base vs Premium azioni identiche | Stesso risultato economico e Q, accesso pari a consorzi/aste |
| A67 | Scadenza Premium | Operazioni in corso e contratti continuano, nuove programmate sospese |
| A68 | Riordino condizionale | Limite prezzo, budget, 14 giorni, niente duplicazione dopo restart |
| A69 | Migrazione catalogo e lotti storici | ID, prezzo, Q e composizione conservati; nuove cultivar con nuovi ID |
| A70 | Simulazione integrata e regressioni | Output riproducibili, invarianti massa/denaro/superficie, nessun risultato inventato |

## 21. Roadmap di implementazione e consegna

1. Audit repository e differenze rispetto a v3.5.2 e addendum precedente, config versionata, migrazioni additive, catalogo 12 cultivar, mapping asset e fixture; nessuna rigenerazione immagini già valide. Aggiornare seed, UI, tutorial e riferimenti a cultivar eliminate. Non sovrascrivere ID storici.
2. Mondo permanente, pool macro per cultivar/fase, reti personali e osservatorio; controller NPC e prezzi dietro feature flag finché calibrati. Verificare disponibilità dei terreni e scambi intermedi. Integrare logistica indipendente dai tick.
3. Fresco, coda, qualità, rimanenze e blend; manutenzione/usato, linee multiple, compatibilità sedi; verificare ledger e processi offline.
4. Credito, incassi, CRM e commesse, marketing, reputazione, traguardi, BIO/DOP. Validare ricette, costi e certificazioni nei tutorial.
5. Operazioni massive, dashboard consolidata, export, eventi configurabili. Consorzi, tesoreria, specialisti, acquisti e aste con test di permessi e riserve; rollout separato se non pronti.
6. Premium e scadenza, nessun vincolo a funzioni Base essenziali. Simulazioni integrate e carico backend. Alpha giocabile del mondo permanente, correzioni bilanciamento e Beta progressiva. Non dichiarare repository modificato o test superati senza evidenza.

Questioni da risolvere prima del freeze: classificazione olearia chimico-organolettica, fenologia/resistenze e ricette nuove cultivar, capacità pallet per tutti SKU e pacchi privati, trasporti extra continentali, costo industriale BIO, controller NPC/quote accessibili e smoothing, formula rating e maturità fido rispetto raccolta, coefficienti marketing, specialisti e governance consortile, capienza tecnica reale, seed iniziale e parità economica Base/Premium. Scarti esplicitamente fuori scope. Le regole non incompatibili dei documenti precedenti restano valide.

**Istruzione per Claude:** sostituisci l'addendum Parte 1 con questo file. Leggi la v3.5.2 per le regole non modificate e usa CSV/Python delle 12 cultivar come fixture e benchmark, non come simulazione integrata già superata. Implementa R, rendi B configurabili, valida I e non anticipare F. Prima di ogni milestone elenca conflitti con il codice e migrazioni; dopo ogni milestone riporta test realmente eseguiti, risultati, blocchi e demo verificabile. Mantieni salvataggi e compatibilità storica. Non aggiungere meccaniche non richieste.
