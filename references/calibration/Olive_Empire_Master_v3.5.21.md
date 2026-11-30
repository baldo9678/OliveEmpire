# OLIVE EMPIRE — Master Design Document v3.5.21
**Specifica consolidata per Claude · 28 novembre 2026 · consolidamento progettuale e audit economico statico**

Questo documento sostituisce gli addendum come specifica di lavoro; i residui riferimenti ai numeri di versione sono provenienza storica, non dipendenze operative. Le note di audit prevalgono su coefficienti B incompatibili, non su regole R. R = regola approvata; B = baseline numerica da validare; I = contratto implementativo; P = proposta UX; A = raccomandazione dell’audit corrente, non decisione storica. Una B non è una misura reale; una A può essere usata nel seed sperimentale, non nel live senza gate. In caso di conflitto una R recente prevale su una B precedente. Le diagnostiche non sono regole. Le tabelle qui incluse sono seed, non garanzie di prezzo, rendimento o vendita. Non implementare automaticamente contenuti dichiarati futuri o non calibrati. Nessun repository è stato fornito: questo documento non attesta che le regole siano già implementate.

**Per Claude:** implementare per moduli, migrare senza distruzione di valore, mantenere ledger e versionamento configurazioni. Non aggiungere micro-meccaniche per colmare dati mancanti. I gate P0 finali bloccano il lancio pubblico, non il prototipo. Le formule economiche da eseguire sono quelle esplicite; ove un dato è mancante restituire un errore configurazione, non inventarlo. Le fonti storiche sono riportate nell’audit, non necessarie per interpretare le regole consolidate qui presenti.

## 1. Visione e perimetro

- Semplificare l'esecuzione, approfondire la strategia. Il giocatore deve prendere decisioni su cultivar, età, capitale, approvvigionamento, mix produttivo, mercato, credito e brand; non assemblare macchine o comprare 1.500 piantine.
- Operazioni massive, selezione per filtri, anteprima costi/resa/qualità/ETA e conferma in 2–3 click. Obiettivo 15–30 minuti al giorno anche per una grande azienda. Base include l'esecuzione massiva, il monitoraggio, code autorizzate e produzione offline.
- Un unico mondo persistente, senza reset o cap di giocatori di design. Orizzonte di verifica 260 annate ≈ 5 anni reali, non scadenza del mondo. Annata = 168 ore reali, mese simulato = 14 ore. Calendario agricolo già definito (lun–dom), raccolta nella finestra ven–dom e conferimento sabato; tick produzione 20 min, clima 6h, spedizioni scheduler al minuto/secondo. Non comprimere nuovamente tempi già reali.
- Nessun tetto globale artificiale sul patrimonio o ROE; non penalizzare il margine di gestione di una linea sana solo perché l'azienda è grande. La dimensione costa attraverso CAPEX, gestione, domanda finita e concorrenza per risorse.

Tre branche autonome e combinabili: coltivazione, trasformazione e commercio. Nessun vivaio, acquisto singolo albero, assemblaggio macchina, piazzale gestito, cassone, deposito fresco/frigo o PRFV. Gli asset agricoli risiedono sul terreno, quelli industriali nello stabilimento; le strutture commerciali sono separate. Orizzonte 260 annate, 15–30 minuti quotidiani come target UX da misurare, non come limite di utilizzo. Nessun pay-to-win. Mercato persistente, economia reale di gioco, decisioni su capacità, qualità, investimenti, prezzo, clienti e rischio. Le simulazioni macro storiche non costituiscono cap della domanda individuale.

## 2. Calendario e scheduler

Tempo autorevole UTC del server. `season_seconds = 604800`; `season = floor((now - epoch)/604800)+1`; `season_elapsed = (now-epoch) mod 604800`. Epoch allineata a lunedì UTC (I); mostrare orario locale utente con fuso esplicito e calendario server per evitare problemi ora legale. In un anno reale trascorrono circa 52 annate. Un'ora reale equivale a 365/168 ≈ 2,17 giorni biologici. I processi operativi seguono durate proprie in tempo reale, non necessariamente la scala biologica.

| Giorno server | Fase | Attività |
|---|---|---|
| Lun | Riposo vegetativo | Potatura se eleggibile, manutenzione, concimazione fondo |
| Mar | Ripresa vegetativa | Concimazione, terreno |
| Mer | Fioritura/allegagione | Monitoraggio e trattamenti compatibili |
| Gio | Crescita | Irrigazione, nutrizione, rischio parassiti |
| Ven | Maturazione | Valutazione calibri, raccolta mensa |
| Sab | Raccolta principale | Mensa e olio, trasformazione |
| Dom | Fine annata | Ultime raccolte, consuntivo |

Finestre B in giorni dall'inizio (0 = lunedì): potatura [0,1); concimazione [0,2); fioritura [1,5;3,1); irrigazione [1;5,5); trattamenti [1;5,7); maturazione [3,6;6); raccolta mensa [4;5,6); raccolta olio [5;7). Offset regione/cultivar configurabile. Consentire interventi fuori finestra solo quando agronomicamente previsti dalla regola, con effetti ridotti; raccolta su frutti assenti impossibile. Evitare impossibilità per nuovi iscritti: possono acquistare materia prima anche a metà stagione.

| Evento | Frequenza |
|---|---|
| AGRICULTURE_UPDATE | 1 h |
| WEATHER_UPDATE | 6 h |
| OPERATION_OUTPUT_TICK | 20 min dall'avvio della fase |
| OPERATION_COMPLETE | alla fine, incluso ultimo intervallo parziale |
| FERMENTATION_COMPLETE | fine ciclo per vasca/lotto |
| MARKET_PRICE_UPDATE | 3 h |
| SECONDARY_MATCH | su ordine e periodicamente |
| NPC_DECISION | 3 h |
| NPC_DEMAND_UPDATE | 1 h |
| CONTRACT_DELIVERY / INVOICE_DUE / LOAN_PAYMENT | alla scadenza |
| MACRO_UPDATE / SEASON_CLOSE | 168 h |
| SCHEDULED_START | data e ora selezionata da premium |

Scheduler persistente a eventi discreti, non loop per ogni albero al secondo. Ordinamento `(execute_at, priority, id)`; alla stessa data completare output e pagamenti in scadenza, poi chiusura annata, poi apertura nuova annata e nuove partenze (I). Elaborare arretrati in ordine cronologico con clock logico dell'evento, non wall clock corrente. Lock, lease/retry, idempotenza, dead-letter e monitoraggio. Modalità test con clock virtuale e accelerazione 10x/100x/1000x solo in ambiente isolato; mai nei mondi pubblici.

Durate industriali e immobiliari specifiche nei capitoli successivi. Resi vuoti giovedì sera, orario UTC configurabile e visibile; non dedurre un orario esatto non definito. Il confine annata non interrompe la maturazione. ID campagna = raccolta di origine, non annata corrente al termine del job.

## 3. Mondo, distretti e mercato fondiario

- T: età 5/15, taglie 5/10/25; anche 50 per Nocellara, Cerignola, Kalamon, Chalkidiki. I: età 3/5, taglie 10/25/50. S: età 3/5, taglie 25/50.
- Rimuovere dai nuovi acquisti NPC Arbequina I e Koroneiki T. Conservare asset esistenti, storico e produzione NPC; nessuna conversione biologica automatica. Il mix NPC va ricalibrato separatamente se si decide di dismettere tali tecnologie.
- Conservare starter 10 ha gratuito, disponibilità NPC illimitata, nessuna riserva starter, limiti antitrust esistenti. Contatore personale storico per cultivar, tecnologia, età originaria e superficie, non distretto. Prezzo standard = prezzo base lotto × exp(0.06 × count^2.5) × exp(8 × max(0,S-0.5)^2); fee 2% sul prezzo finale. S è saturazione distretto secondo v3.5.11. Nessuna rivalutazione automatica delle garanzie.
- Migrazione proposta: conservare tutti gli ID storici; mantenere i contatori delle categorie sopravvissute; per categorie rimosse della stessa cultivar/tecnologia aggregare i contatori alla categoria conservata più vicina per età e superficie (in caso di parità scegliere quella inferiore), senza duplicare eventi. Per tecnologie ritirate conservare contatori storici separati e vietare nuovi acquisti NPC. Non azzerare contatori per vendita o rinnovo. Verificare migrazione su salvataggi prima del rilascio.
- Taglia 5 ha: nuova voce commerciale, non richiede nuova meccanica produttiva. Identificare taglie per ettari, non vecchie etichette XS/XL.



R: 48 distretti, quattro per cultivar. Cap aziendale 20% della superficie nominale distrettuale e 30% della disponibilità agricola locale diretta (includere raccolta propria e acquisti diretti NPC, non acquisti P2P indipendenti). I nuovi lotti NPC sono illimitati come offerte di catalogo, non come superficie controllabile o raccolto duplicabile. S = ettari complessivamente controllati dai player / ettari nominali del distretto (può superare 1; distinto dal cap del singolo player); B: calcolare sullo stato post-acquisto. Conservare storico globale acquisti per categoria, lock contestuale alla quotazione, no reset al cambio distretto. Starter gratuito 10 ha produttivi, scelta tra categorie compatibili; nessuna riserva speciale. Liquidità iniziale 250.000 € come baseline storica, da verificare nello stress test; 50k usati in alcune diagnostiche non sostituiscono il seed. Non attribuire raccolti pendenti due volte. Il prezzo marginale non è valore prudenziale bancario. Fee 2% una volta.

### Catalogo fondiario integrale (100 SKU)

| sku | cultivar | tecnologia | eta_acquisto | ha | prezzo_base_eur_ha | prezzo_base_eur_lotto |
| --- | --- | --- | --- | --- | --- | --- |
| NOCELLARA-T-5-5 | Nocellara | T | 5 | 5 | 14500 | 72500 |
| NOCELLARA-T-5-10 | Nocellara | T | 5 | 10 | 14500 | 145000 |
| NOCELLARA-T-5-25 | Nocellara | T | 5 | 25 | 14500 | 362500 |
| NOCELLARA-T-5-50 | Nocellara | T | 5 | 50 | 14500 | 725000 |
| NOCELLARA-T-15-5 | Nocellara | T | 15 | 5 | 29000 | 145000 |
| NOCELLARA-T-15-10 | Nocellara | T | 15 | 10 | 29000 | 290000 |
| NOCELLARA-T-15-25 | Nocellara | T | 15 | 25 | 29000 | 725000 |
| NOCELLARA-T-15-50 | Nocellara | T | 15 | 50 | 29000 | 1450000 |
| CERIGNOLA-T-5-5 | Cerignola | T | 5 | 5 | 14500 | 72500 |
| CERIGNOLA-T-5-10 | Cerignola | T | 5 | 10 | 14500 | 145000 |
| CERIGNOLA-T-5-25 | Cerignola | T | 5 | 25 | 14500 | 362500 |
| CERIGNOLA-T-5-50 | Cerignola | T | 5 | 50 | 14500 | 725000 |
| CERIGNOLA-T-15-5 | Cerignola | T | 15 | 5 | 29000 | 145000 |
| CERIGNOLA-T-15-10 | Cerignola | T | 15 | 10 | 29000 | 290000 |
| CERIGNOLA-T-15-25 | Cerignola | T | 15 | 25 | 29000 | 725000 |
| CERIGNOLA-T-15-50 | Cerignola | T | 15 | 50 | 29000 | 1450000 |
| CORATINA-T-5-5 | Coratina | T | 5 | 5 | 15500 | 77500 |
| CORATINA-T-5-10 | Coratina | T | 5 | 10 | 15500 | 155000 |
| CORATINA-T-5-25 | Coratina | T | 5 | 25 | 15500 | 387500 |
| CORATINA-T-15-5 | Coratina | T | 15 | 5 | 26500 | 132500 |
| CORATINA-T-15-10 | Coratina | T | 15 | 10 | 26500 | 265000 |
| CORATINA-T-15-25 | Coratina | T | 15 | 25 | 26500 | 662500 |
| CORATINA-I-3-10 | Coratina | I | 3 | 10 | 16500 | 165000 |
| CORATINA-I-3-25 | Coratina | I | 3 | 25 | 16500 | 412500 |
| CORATINA-I-3-50 | Coratina | I | 3 | 50 | 16500 | 825000 |
| CORATINA-I-5-10 | Coratina | I | 5 | 10 | 21500 | 215000 |
| CORATINA-I-5-25 | Coratina | I | 5 | 25 | 21500 | 537500 |
| CORATINA-I-5-50 | Coratina | I | 5 | 50 | 21500 | 1075000 |
| LECCINO-T-5-5 | Leccino | T | 5 | 5 | 15500 | 77500 |
| LECCINO-T-5-10 | Leccino | T | 5 | 10 | 15500 | 155000 |
| LECCINO-T-5-25 | Leccino | T | 5 | 25 | 15500 | 387500 |
| LECCINO-T-15-5 | Leccino | T | 15 | 5 | 26500 | 132500 |
| LECCINO-T-15-10 | Leccino | T | 15 | 10 | 26500 | 265000 |
| LECCINO-T-15-25 | Leccino | T | 15 | 25 | 26500 | 662500 |
| LECCINO-I-3-10 | Leccino | I | 3 | 10 | 16500 | 165000 |
| LECCINO-I-3-25 | Leccino | I | 3 | 25 | 16500 | 412500 |
| LECCINO-I-3-50 | Leccino | I | 3 | 50 | 16500 | 825000 |
| LECCINO-I-5-10 | Leccino | I | 5 | 10 | 21500 | 215000 |
| LECCINO-I-5-25 | Leccino | I | 5 | 25 | 21500 | 537500 |
| LECCINO-I-5-50 | Leccino | I | 5 | 50 | 21500 | 1075000 |
| PICUAL-I-3-10 | Picual | I | 3 | 10 | 16500 | 165000 |
| PICUAL-I-3-25 | Picual | I | 3 | 25 | 16500 | 412500 |
| PICUAL-I-3-50 | Picual | I | 3 | 50 | 16500 | 825000 |
| PICUAL-I-5-10 | Picual | I | 5 | 10 | 21000 | 210000 |
| PICUAL-I-5-25 | Picual | I | 5 | 25 | 21000 | 525000 |
| PICUAL-I-5-50 | Picual | I | 5 | 50 | 21000 | 1050000 |
| ARBEQUINA-S-3-25 | Arbequina | S | 3 | 25 | 27000 | 675000 |
| ARBEQUINA-S-3-50 | Arbequina | S | 3 | 50 | 27000 | 1350000 |
| ARBEQUINA-S-5-25 | Arbequina | S | 5 | 25 | 30500 | 762500 |
| ARBEQUINA-S-5-50 | Arbequina | S | 5 | 50 | 30500 | 1525000 |
| HOJIBLANCA-T-5-5 | Hojiblanca | T | 5 | 5 | 15000 | 75000 |
| HOJIBLANCA-T-5-10 | Hojiblanca | T | 5 | 10 | 15000 | 150000 |
| HOJIBLANCA-T-5-25 | Hojiblanca | T | 5 | 25 | 15000 | 375000 |
| HOJIBLANCA-T-15-5 | Hojiblanca | T | 15 | 5 | 27000 | 135000 |
| HOJIBLANCA-T-15-10 | Hojiblanca | T | 15 | 10 | 27000 | 270000 |
| HOJIBLANCA-T-15-25 | Hojiblanca | T | 15 | 25 | 27000 | 675000 |
| HOJIBLANCA-I-3-10 | Hojiblanca | I | 3 | 10 | 16500 | 165000 |
| HOJIBLANCA-I-3-25 | Hojiblanca | I | 3 | 25 | 16500 | 412500 |
| HOJIBLANCA-I-3-50 | Hojiblanca | I | 3 | 50 | 16500 | 825000 |
| HOJIBLANCA-I-5-10 | Hojiblanca | I | 5 | 10 | 21000 | 210000 |
| HOJIBLANCA-I-5-25 | Hojiblanca | I | 5 | 25 | 21000 | 525000 |
| HOJIBLANCA-I-5-50 | Hojiblanca | I | 5 | 50 | 21000 | 1050000 |
| MANZANILLA-T-5-5 | Manzanilla | T | 5 | 5 | 14500 | 72500 |
| MANZANILLA-T-5-10 | Manzanilla | T | 5 | 10 | 14500 | 145000 |
| MANZANILLA-T-5-25 | Manzanilla | T | 5 | 25 | 14500 | 362500 |
| MANZANILLA-T-15-5 | Manzanilla | T | 15 | 5 | 27000 | 135000 |
| MANZANILLA-T-15-10 | Manzanilla | T | 15 | 10 | 27000 | 270000 |
| MANZANILLA-T-15-25 | Manzanilla | T | 15 | 25 | 27000 | 675000 |
| KORONEIKI-I-3-10 | Koroneiki | I | 3 | 10 | 17000 | 170000 |
| KORONEIKI-I-3-25 | Koroneiki | I | 3 | 25 | 17000 | 425000 |
| KORONEIKI-I-3-50 | Koroneiki | I | 3 | 50 | 17000 | 850000 |
| KORONEIKI-I-5-10 | Koroneiki | I | 5 | 10 | 21000 | 210000 |
| KORONEIKI-I-5-25 | Koroneiki | I | 5 | 25 | 21000 | 525000 |
| KORONEIKI-I-5-50 | Koroneiki | I | 5 | 50 | 21000 | 1050000 |
| KORONEIKI-S-3-25 | Koroneiki | S | 3 | 25 | 28000 | 700000 |
| KORONEIKI-S-3-50 | Koroneiki | S | 3 | 50 | 28000 | 1400000 |
| KORONEIKI-S-5-25 | Koroneiki | S | 5 | 25 | 32000 | 800000 |
| KORONEIKI-S-5-50 | Koroneiki | S | 5 | 50 | 32000 | 1600000 |
| TSOUNATI-T-5-5 | Tsounati | T | 5 | 5 | 14500 | 72500 |
| TSOUNATI-T-5-10 | Tsounati | T | 5 | 10 | 14500 | 145000 |
| TSOUNATI-T-5-25 | Tsounati | T | 5 | 25 | 14500 | 362500 |
| TSOUNATI-T-15-5 | Tsounati | T | 15 | 5 | 26500 | 132500 |
| TSOUNATI-T-15-10 | Tsounati | T | 15 | 10 | 26500 | 265000 |
| TSOUNATI-T-15-25 | Tsounati | T | 15 | 25 | 26500 | 662500 |
| KALAMON-T-5-5 | Kalamon | T | 5 | 5 | 14500 | 72500 |
| KALAMON-T-5-10 | Kalamon | T | 5 | 10 | 14500 | 145000 |
| KALAMON-T-5-25 | Kalamon | T | 5 | 25 | 14500 | 362500 |
| KALAMON-T-5-50 | Kalamon | T | 5 | 50 | 14500 | 725000 |
| KALAMON-T-15-5 | Kalamon | T | 15 | 5 | 28500 | 142500 |
| KALAMON-T-15-10 | Kalamon | T | 15 | 10 | 28500 | 285000 |
| KALAMON-T-15-25 | Kalamon | T | 15 | 25 | 28500 | 712500 |
| KALAMON-T-15-50 | Kalamon | T | 15 | 50 | 28500 | 1425000 |
| CHALKIDIKI-T-5-5 | Chalkidiki | T | 5 | 5 | 14500 | 72500 |
| CHALKIDIKI-T-5-10 | Chalkidiki | T | 5 | 10 | 14500 | 145000 |
| CHALKIDIKI-T-5-25 | Chalkidiki | T | 5 | 25 | 14500 | 362500 |
| CHALKIDIKI-T-5-50 | Chalkidiki | T | 5 | 50 | 14500 | 725000 |
| CHALKIDIKI-T-15-5 | Chalkidiki | T | 15 | 5 | 28000 | 140000 |
| CHALKIDIKI-T-15-10 | Chalkidiki | T | 15 | 10 | 28000 | 280000 |
| CHALKIDIKI-T-15-25 | Chalkidiki | T | 15 | 25 | 28000 | 700000 |
| CHALKIDIKI-T-15-50 | Chalkidiki | T | 15 | 50 | 28000 | 1400000 |

### Registro distretti e cap

| district_id | localita | cultivar | ha_totali | cap_azienda_ha |
| --- | --- | --- | --- | --- |
| IT-NOCELLARA-01 | Castelvetrano | Nocellara | 117150 | 23430 |
| IT-NOCELLARA-02 | Palermo | Nocellara | 46900 | 9380 |
| IT-NOCELLARA-03 | Agrigento | Nocellara | 46900 | 9380 |
| IT-NOCELLARA-04 | Catania | Nocellara | 23450 | 4690 |
| IT-CERIGNOLA-01 | Cerignola | Cerignola | 28900 | 5780 |
| IT-CERIGNOLA-02 | Stornara | Cerignola | 20650 | 4130 |
| IT-CERIGNOLA-03 | Orta Nova | Cerignola | 18200 | 3640 |
| IT-CERIGNOLA-04 | Trinitapoli | Cerignola | 14900 | 2980 |
| IT-CORATINA-01 | Corato | Coratina | 145600 | 29120 |
| IT-CORATINA-02 | Andria | Coratina | 104050 | 20810 |
| IT-CORATINA-03 | Canosa di Puglia | Coratina | 91550 | 18310 |
| IT-CORATINA-04 | Ruvo di Puglia | Coratina | 74900 | 14980 |
| IT-LECCINO-01 | Greve in Chianti | Leccino | 160750 | 32150 |
| IT-LECCINO-02 | Spoleto | Leccino | 114850 | 22970 |
| IT-LECCINO-03 | Loreto Aprutino | Leccino | 101050 | 20210 |
| IT-LECCINO-04 | Jesi | Leccino | 82700 | 16540 |
| ES-PICUAL-01 | Martos | Picual | 180250 | 36050 |
| ES-PICUAL-02 | Baeza | Picual | 128750 | 25750 |
| ES-PICUAL-03 | Úbeda | Picual | 113300 | 22660 |
| ES-PICUAL-04 | Villacarrillo | Picual | 92700 | 18540 |
| ES-ARBEQUINA-01 | Les Garrigues (Arbeca) | Arbequina | 148400 | 29680 |
| ES-ARBEQUINA-02 | Siurana (Riudoms) | Arbequina | 106050 | 21210 |
| ES-ARBEQUINA-03 | Bajo Aragón (Alcañiz) | Arbequina | 93300 | 18660 |
| ES-ARBEQUINA-04 | Campo de Níjar (Níjar) | Arbequina | 76350 | 15270 |
| ES-HOJIBLANCA-01 | Lucena | Hojiblanca | 182000 | 36400 |
| ES-HOJIBLANCA-02 | Antequera | Hojiblanca | 130000 | 26000 |
| ES-HOJIBLANCA-03 | Estepa | Hojiblanca | 114400 | 22880 |
| ES-HOJIBLANCA-04 | Loja | Hojiblanca | 93600 | 18720 |
| ES-MANZANILLA-01 | Utrera | Manzanilla | 43350 | 8670 |
| ES-MANZANILLA-02 | Arahal | Manzanilla | 31000 | 6200 |
| ES-MANZANILLA-03 | Mairena del Alcor | Manzanilla | 27250 | 5450 |
| ES-MANZANILLA-04 | Morón de la Frontera | Manzanilla | 22300 | 4460 |
| GR-KORONEIKI-01 | Koroni | Koroneiki | 161250 | 32250 |
| GR-KORONEIKI-02 | Sitia | Koroneiki | 115200 | 23040 |
| GR-KORONEIKI-03 | Kissamos | Koroneiki | 101350 | 20270 |
| GR-KORONEIKI-04 | Pyrgos | Koroneiki | 82950 | 16590 |
| GR-TSOUNATI-01 | Kandanos | Tsounati | 78900 | 15780 |
| GR-TSOUNATI-02 | Anogeia | Tsounati | 56400 | 11280 |
| GR-TSOUNATI-03 | Sparta | Tsounati | 49600 | 9920 |
| GR-TSOUNATI-04 | Tripoli | Tsounati | 40600 | 8120 |
| GR-KALAMON-01 | Kalamata | Kalamon | 41750 | 8350 |
| GR-KALAMON-02 | Gytheio | Kalamon | 29800 | 5960 |
| GR-KALAMON-03 | Agrinio | Kalamon | 26250 | 5250 |
| GR-KALAMON-04 | Stylida | Kalamon | 21500 | 4300 |
| GR-CHALKIDIKI-01 | Polygyros | Chalkidiki | 38800 | 7760 |
| GR-CHALKIDIKI-02 | Ormylia | Chalkidiki | 27700 | 5540 |
| GR-CHALKIDIKI-03 | Olynthos | Chalkidiki | 24400 | 4880 |
| GR-CHALKIDIKI-04 | Nea Moudania | Chalkidiki | 20000 | 4000 |

Superfici nominali per denominatori; colonne riserva/capacità NPC dei vecchi scenari non sono disponibilità live. Il vecchio mix storico resta solo per calibrazione, non generare terreno da riserve starter.

## 4. Cultivar e tecnologie

Dodici cultivar attive, quattro per paese, sei con vocazione mensa e sei con vocazione prevalentemente olio. Sono ammesse 16 combinazioni per nuovi acquisti; Arbequina I e Koroneiki T solo legacy. T = tradizionale, I = intensivo, S = superintensivo (non confondere con taglia industriale S). La specializzazione spagnola intensiva/superintensiva è scelta di gioco, non affermazione che in Spagna reale non esistano uliveti tradizionali. La Hojiblanca T è mensa con scarti conformi a olio; Hojiblanca I solo olio. La Manzanilla, Cerignola, Kalamon e Chalkidiki producono olio da scarti conformi, non dedicato a priori. Leccino resta oleario nel catalogo iniziale benché nella realtà sia anche da mensa.

La tabella seguente sostituisce i prezzi freschi e le quote di compatibilità precedenti; prezzi in €/kg, Q potenziale su 100, frazione mensa media non diritto garantito di vendita. Base fresco normalizzata a partire dalle tre campagne 2024/25, 2025/26, 2026/27 fornite dal proprietario, non dalla sola rilevazione di novembre. Nessuna verifica esterna indipendente delle quotazioni. I prezzi per scarti di quattro cultivar sono stime di gioco.

| Cultivar | Paese | Sistemi | kg/ha T teorici | Resa olio massa | Mensa su T | Fresco mensa €/kg | Fresco olio €/kg | g/frutto | Q mensa | Q olio |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Nocellara | IT | T | 7000 | 16% | 80% | 1.846 | 1.170 | 8.0 | 97 | 96 |
| Cerignola | IT | T | 6000 | 12% | 85% | 2.111 | 0.320 | 11.0 | 98 | 85 |
| Coratina | IT | TI | 6500 | 22% | 0% | — | 0.795 | 4.0 | — | 98 |
| Leccino | IT | TI | 7000 | 18% | 0% | — | 0.733 | 3.0 | — | 95 |
| Picual | ES | I | 7500 | 22% | 0% | — | 0.567 | 3.5 | — | 95 |
| Arbequina | ES | S (I legacy) | 6000 | 19% | 0% | — | 0.584 | 2.0 | — | 94 |
| Hojiblanca | ES | TI | 7500 | 18% | 70% | 1.262 | 0.566 | 5.0 | 94 | 94 |
| Manzanilla | ES | T | 8000 | 17% | 80% | 1.282 | 0.430 | 5.0 | 93 | 91 |
| Koroneiki | GR | IS (T legacy) | 6500 | 21% | 0% | — | 0.611 | 1.5 | — | 96 |
| Tsounati | GR | T | 8000 | 22% | 0% | — | 0.762 | 3.0 | — | 95 |
| Kalamon | GR | T | 6500 | 19% | 80% | 1.850 | 0.480 | 6.0 | 96 | 88 |
| Chalkidiki | GR | T | 7500 | 16% | 85% | 1.521 | 0.400 | 9.0 | 97 | 89 |

La resa T teorica di Picual/Arbequina è solo il denominatore dei moltiplicatori, non uno SKU acquistabile. Per le olive da olio `litri = kg * estrazione_massica / 0.916`. Densità unica convenzionale 0,916 kg/L, sostituisce 0,915 nelle nuove ricette, senza riscrivere lotti storici. Prezzi base freschi riferiti alla qualità di riferimento v3.5.2 (Q85); applicare curva Q una sola volta nel motore reale. I TIR storici sono calcolati a prezzi base e senza premi Q/DOP/BIO.

### 2.1 Storico, fasce e normalizzazione

Fascia = minimo/massimo delle tre campagne fornite; media geometrica dei tre punti medi; `sigma_log = ln(high/low)/(2*1.645)`. È un parametro di calibrazione da intervalli, non una volatilità statistica misurata. Normalizzazione precedente del rendimento lordo: `target = exp(.25*ln(1+TIR_storico)+.75*ln(1+TIR_categoria))-1`, ricerca prezzo entro fascia, mantenendo differenze premium/industriale. La calibrazione originaria usava ancora il vivaio, pertanto i TIR di quel modello sono soltanto storico; i nuovi prezzi fondiari sono ricalcolati al §4. Non trasformare il TIR in una ricompensa garantita.

| Cultivar | Destinazione | Media geometrica | Min storico | Max storico | Sigma log | Base nuovo |
| --- | --- | --- | --- | --- | --- | --- |
| Nocellara | mensa | 1.896 | 1.500 | 2.300 | 12.99% | 1.846 |
| Cerignola | mensa | 1.929 | 1.500 | 2.400 | 14.29% | 2.111 |
| Coratina | olio | 0.907 | 0.480 | 1.300 | 30.28% | 0.795 |
| Leccino | olio | 0.895 | 0.550 | 1.200 | 23.71% | 0.733 |
| Picual | olio | 0.549 | 0.400 | 0.700 | 17.01% | 0.567 |
| Arbequina | olio | 0.514 | 0.380 | 0.650 | 16.32% | 0.584 |
| Hojiblanca | mensa | 0.767 | 0.400 | 1.300 | 35.83% | 1.262 |
| Hojiblanca | olio | 0.545 | 0.400 | 0.700 | 17.01% | 0.566 |
| Manzanilla | mensa | 1.100 | 0.700 | 1.450 | 22.13% | 1.282 |
| Koroneiki | olio | 0.647 | 0.450 | 0.850 | 19.33% | 0.611 |
| Tsounati | olio | 0.647 | 0.450 | 0.850 | 19.33% | 0.762 |
| Kalamon | mensa | 1.631 | 1.400 | 1.900 | 9.28% | 1.850 |
| Chalkidiki | mensa | 1.321 | 0.900 | 1.700 | 19.33% | 1.521 |
| Nocellara | olio | 1.170 | 0.800 | 1.500 | 19.11% | 1.170 |

Scarti conformi a olio (B, non osservati): Cerignola 0,320; Manzanilla 0,430; Kalamon 0,480; Chalkidiki 0,400 €/kg. Non accreditare automaticamente ricavi: vendere il lotto, o trasformarlo, se idoneo. In caso di resa selezione differente, conservare massa reale. Costi di raccolta e selezione sono attribuiti a ciascuna categoria senza duplicazione.

### 2.2 Costi colturali a regime

Costi target per ettaro/annata esclusa raccolta, non addebiti fissi automatici. L'obiettivo è ottenere questi costi tramite operazioni, fabbisogni, intensità di meccanizzazione e rischio effettivi. Una sola contabilizzazione di lavoro, consumi, energia e manutenzione. Ridurre costi degli impianti oleari efficienti rispetto alla Nocellara da mensa, senza sottrarre all'irrigazione il suo reale fabbisogno nel gioco.

| Cultivar | T €/ha | I €/ha | S €/ha |
| --- | --- | --- | --- |
| Nocellara | 2.800 | — | — |
| Cerignola | 2.800 | — | — |
| Coratina | 1.900 | 1.800 | — |
| Leccino | 1.700 | 1.600 | — |
| Picual | — | 1.700 | — |
| Arbequina | — | 1.700 | 1.530 |
| Hojiblanca | 2.200 | 1.700 | — |
| Manzanilla | 2.200 | — | — |
| Koroneiki | 1.700 | 1.600 | 1.530 |
| Tsounati | 1.500 | — | — |
| Kalamon | 2.500 | — | — |
| Chalkidiki | 2.500 | — | — |

Budget di riferimento per tecnologia (B), da scalarizzare sul costo target varietale. Non sommare questi importi a tariffe reali di applicazione: sono composizione indicativa del budget, inclusi input.

| Operazione €/ha | T mensa | T olio | I olio | S olio |
|---|---:|---:|---:|---:|
| Potatura | 900 | 500 | 350 | 280 |
| Concimazione | 600 | 350 | 400 | 350 |
| Fitosanità | 450 | 250 | 250 | 200 |
| Gestione suolo | 300 | 250 | 200 | 150 |
| Irrigazione | 350 | 300 | 400 | 450 |
| Altri interventi | 200 | 150 | 100 | 100 |
| Totale | 2800 | 1800 | 1700 | 1530 |

I: realizzare potatura automatizzabile e fertirrigazione I/S, senza un nuovo minigioco. Per il seed operativo, le tariffe standard di applicazione v3.5.2 per concimazione (manuale/proprio/contoterzi 150/65/120 €/ha), fitosanitari (130/70/110), trinciatura 160 e acqua .25 €/m³ restano riferimenti T. Proposta B di moltiplicatori I/S per lavoro potatura .50/.40, applicazione fertilizzante .70/.60, fitosanità .85/.75, gestione suolo .75/.60; non applicarli al costo fisico dei prodotti o dell'acqua. Potatura tradizionale 350/700/1100/1800 per intensità, biennale; costo target è una media, non prezzo fisso di potatura. Fertilizzanti 0,70/1,20/1,80/2,10 €/kg e fitosanitari 22/28/35 €/kg invariati, dosi e frequenza dipendenti da gioco/clima. Validare che i programmi di cura generino i budget sopra, prima di bloccare la configurazione.

Raccolta: mensa manuale con giornata compressa 30 min, 90 €/operaio/giorno, produttività interpolata 180–270 kg/giorno sui nodi resa pianta 18,333/25,667/36,667/46,667/56,667 kg; applicare congestione del capitolo 5. Abbacchiatori compatibili, penalità mensa −10; scuotitore 750 €/ha e 2 ha/giornata, −25 Q mensa; scavallante 850 €/ha e 6 ha/giornata, −40 Q mensa; Q olio senza malus immediato per raccolta, danni/degrado temporale separati. Acquisto mezzi propri, costi e capacità preesistenti restano, nessuna tariffa contoterzi sovrapposta. Nessun inventario cassette/cassoni; movimentazione astratta. Gli impianti da olio I/S privilegiano raccolta meccanica. Non forzare la stessa tariffa per ettaro su ogni annata se cambia stato di raccolta o superficie effettivamente lavorata.

### 2.3 Curve produttive e salute (R/B)

T/I/S densità 150/400/1600 piante/ha, moltiplicatori resa adulta 1/1,45/2, piena produzione T15/I9/S5. Curve lineari tra nodi:

| Sistema | Età: frazione della resa adulta |
|---|---|
| T | 0:0, 2:0, 3:.05, 4:.15, 5:.25, 6:.35, 7:.45, 8:.55, 9:.60, 10:.67, 15:1, 80:1, 100:.95 |
| I | 0:0, 2:.10, 3:.25, 5:.65, 9:1, 10:1, 15:1, 20:1, 25:.95, 35:.85, 50:.65, 80:.30 |
| S | 0:0, 2:.20, 3:.55, 5:1, 9:1, 10:1, 15:.95, 20:.80, 25:.60 |

Nessuno stress da trapianto per acquisto di uliveto già radicato. Il rinnovo è un servizio sull'area esistente, non una compravendita di piante. I rinnovo indicativo 45 annate, S25; il giocatore può rinnovare prima o dopo compatibilmente con salute e resa, non istantaneamente. I: S oltre 25 mantenere il nodo finale finché non calibrata la coda, non inventare un reset automatico di proprietà. Età sanitaria: moltiplicatore rischio 1–5=1, 6–15=.85, 16–30=1, 31–40=1.15, 41–50=1.35, 51–60=1.6, 61–80=2, 81–100=2.5, 100+=3, condizionato al rischio effettivo, cap 1 sulla probabilità. La vecchiaia non implica perdita produttiva certa. Alternanza, clima, potatura, nutrizione, acqua e malattie rimangono sistemi attivi.

### Rinnovo uliveti


Addendum a v3.5.5 §3 e v3.5.6. Sostituisce esclusivamente il listino e le regole operative del rinnovo agricolo. Nessuna modifica ai prezzi di acquisto, alle curve biologiche o al catalogo industriale. I prezzi seguenti sono parametri di bilanciamento proposti, non risultati di una nuova simulazione.

### Listino

Base €/ha: T 4.000; I 8.000; S 16.000. Sostituisce i precedenti 4.500/6.500/12.000. Comprende espianto, preparazione, piante, posa e ripristino ordinario delle infrastrutture esistenti. Non comprende nuova superficie o nuova irrigazione. Nessuno sconto volume, premio di scarsità o onere di acquisto fondiario. Conservare i fattori cultivar già presenti in v3.5.5.

| Cultivar | Fattore | T €/ha | I €/ha | S €/ha |
|---|---:|---:|---:|---:|
| Nocellara | 1,15 | 4600 | — | — |
| Cerignola | 1,20 | 4800 | — | — |
| Coratina | 1 | 4000 | 8000 | — |
| Leccino | 1 | 4000 | 8000 | — |
| Picual | 1 | — | 8000 | — |
| Arbequina | 0,90 | — | 7200 | 14400 |
| Hojiblanca | 1 | 4000 | 8000 | — |
| Manzanilla | 1 | 4000 | — | — |
| Koroneiki | 1 | 4000 | 8000 | 16000 |
| Tsounati | 1 | 4000 | — | — |
| Kalamon | 1,10 | 4400 | — | — |
| Chalkidiki | 1,10 | 4400 | — | — |

### Flusso operativo

- Età di riferimento I45, S25; T nessun rinnovo periodico obbligatorio. Come nella v3.5.5, rinnovo anticipato o posticipato a scelta del giocatore; non automatico. Conservare curva I e nodo finale S oltre 25 in attesa di calibrazione. Avviso cinque annate prima e al raggiungimento della soglia.
- Rinnovo dell'intero lotto, stessa cultivar e tecnologia. Più lotti selezionabili in un'unica azione, con preventivo individuale. Nessuna riapertura del vivaio.
- Prezzo = ettari × base tecnologia × fattore cultivar. Durata = 2 ore reali × ceil(ettari/10), come proposta v3.5.5. Avvio dopo raccolta, blocco delle operazioni agricole durante il servizio; addebito e prenotazione atomici, nessuna duplicazione del job. In vacanza il servizio si sospende coerentemente con il freeze agricolo.
- Al completamento: età biologica 1, mantenere plot_id, categoria di acquisto originale, superficie, distretto, proprietà e contatori storici. Ripristinare piante, non alterare fertilità del suolo, debiti o certificazioni automaticamente. Nessun nuovo terreno. Nessun reset della scarsità.
- Resa secondo curva biologica già definita: I età 1=5%, 2=10%, 3=25%, 5=65%, 9=100%; S età 1=10%, 2=20%, 3=55%, 5=100%; T età 1–2=0%. Interpolazione lineare. Non attribuire raccolti maturi immediatamente. Costi colturali secondo regole esistenti.
- Contabilizzare rinnovo come CAPEX biologico al pagamento, non OPEX né acquisto di terreno. Nessuna duplicazione del valore delle piante rimosse; valore prudenziale sulla nuova età e non sul premio di scarsità. Finanziamento eventuale secondo regole di credito esistenti, senza nuovo mutuo sul terreno già vincolato.

### Verifiche e simulazione successiva

I valori v3.5.5/v3.5.6 dei TIR agricoli non sono aggiornati a questo listino. Ricalcolare 260 annate con i nuovi costi per cultivar, acquisti e rinnovi separati, calo della produzione post rinnovo, cassa, VAN e TIR; confronto con costo precedente. Nel benchmark deterministico utilizzare rinnovo a I45/S25, mentre nel gioco rimane una scelta. Per impianto a età 1 e raccolta annuale per 260 annate, 5 rinnovi I e 10 S (a inizio annata dopo raggiungimento soglia, secondo convenzione esplicita del simulatore). Mostrare anche strategia scaglionata per lotti.

Test: Picual I25ha = 200.000 euro; Arbequina S25ha = 360.000 euro; Koroneiki S50ha = 800.000 euro. Lotto 25ha durata 6h. A completamento contatore invariato, età 1, resa I5% o S10% della resa adulta in condizioni base. Rinnovo rifiutato senza fondi o durante lavorazione agricola incompatibile. Nessuna doppia contabilizzazione o nuovo terreno.

## 5. Motore agricolo e operazioni

Unità minima = appezzamento omogeneo per cultivar, età, densità. Non simulare singoli ulivi. Stati: `soil_fertility`, `soil_moisture_mm`, `nutrition`, `tree_health`, `vegetative_balance`, `flowering_success`, `fruit_set`, `fruit_growth`, `maturity`, `energy_reserves`, `pest_pressure`, `crop_load_kg`, `harvested_kg`, `last_pruning_season`, `pruning_type`, `renewal_season`. Indicatori 0–100 salvo unità esplicite. Il giocatore non modifica gli indicatori direttamente: paga e avvia lavorazioni.

### Formule di resa

`Qpot = hectares * cultivar_yield_kg_ha * density_yield_multiplier * age_factor`.
`F_management = .35*irrigation + .25*nutrition + .20*vegetative_balance + .20*soil_fertility` (input normalizzati 0–1).
`F_alt = .65 + .006*energy_reserves` (0,65–1,25).
`Qeff = Qpot * F_management * F_alt * F_health * F_climate * F_pruning`.

`F_health = health/100`; `F_climate` incorpora fioritura e calamità non già attribuite a irrigazione o salute; limite B 0–1,10. `F_pruning` è il modificatore diretto biennale; evitare di duplicare il medesimo effetto nel vegetative_balance. I: limitare Qeff a 1,5 Qpot e a zero se piante assenti; calibrare distribuzione, non sommare danni duplicati. Potenziale aggiornato ogni ora, raccolto effettivo fissato per la porzione raccolta; ogni tick riduce la biomassa disponibile, mai rigenerarla nella stessa annata. I: prevedere forecast con intervallo di incertezza; a fine finestra il non raccolto perde valore e viene azzerato come scarto biologico. Acquisto uliveto durante annata trasferisce uno stato colturale coerente (I: prezzare eventuale raccolto pendente o renderlo non disponibile fino alla prossima stagione; scegliere e testare per evitare acquisti/rivendite ripetute a scopo di raccolto gratuito).

### Acqua e nutrizione

`W_next = clamp(W + rainfall_mm + irrigation_mm - evapotranspiration_mm - drainage_mm,0,Wmax)`; 1 mm/ha = 10 m³; costo B €0,25/m³ di acqua più manodopera/mezzo effettivo. Il fabbisogno varia con fase, densità, clima, cultivar; eccesso non aumenta resa indefinitamente. I: iniziare con capacità suolo 100 mm, ET e pioggia per fase da seed regionale, coefficienti configurabili; usare frazione di tempo reale rapportata alla fase biologica. Nutrizione decade con crescita; concimazione aumenta disponibilità fino a soglia, eccesso non premia. Potatura, trattamenti, trinciatura e raccolta hanno vincoli stagionali. Monitoraggio agronomico rende disponibili diagnosi e stime migliori, non previene da solo le malattie.

### Alternanza

`reserves_next = clamp(50 + .5*(reserves-50) + recovery - stress,0,100)`. I: `recovery = 20*mean(water,nutrition,health)`; `stress = 25*min(1.5,harvest/Qpot) + 10*(1-water)`; fattori normalizzati. Con Qpot=0 usare carico zero. Parametri da backtest; mantenere memoria interannuale, non sorteggiare indipendentemente carica/scarica. Annate buone e cattive anche correlate regionalmente.

### Potatura biennale

| Tipo | Costo €/ha B | F anno attuale | F anno successivo |
|---|---:|---:|---:|
| Leggera | 350 | 0,95 | 1,08 |
| Ordinaria | 700 | 0,85 | 1,25 |
| Intensa | 1100 | 0,65 | 1,40 |
| Riforma | 1800 | 0,35 | 1,45 |

Regola R: una potatura ogni due annate per appezzamento. I: consentire nuova operazione se `current_season-last_pruning_season >= 2`; la potatura parziale si applica a una sotto-superficie identificata, non consente doppio effetto. Nessun obbligo di potare; se salta, progressivo peggioramento: senza potatura per anni 1–6 fattori indicativi 1,00 / 1,00 / 0,92 / 0,85 / 0,75 / 0,65; poi floor B 0,50. Modello più fine mediante stato vegetativo. Lo storico previene exploit al passaggio di proprietà. Riforma opzionale per vecchi impianti; non eseguibile fuori cooldown salvo evento speciale futuro.

### Calibro, qualità e maturazione

Calibro = numero frutti/kg = `1000 / fruit_weight_g`. La distribuzione dei kg per classe non è fissa. I: simulare distribuzione lognormale del peso con media cultivar modificata da acqua, nutrizione, carico, maturazione; coefficiente di variazione B 0,20; integrare le classi pesandole per massa, non semplicemente per numero di frutti. Usare campionamento deterministico per appezzamento/annata o CDF, mantenere massa totale. Esempio modificatore peso I `clamp(1 + .25*(water-.75)+.15*(nutrition-.75)-.20*(load_ratio-.75)+.10*(maturity-.75),.65,1.25)`. Il motore determina idoneità mensa indipendente dal calibro; olive piccole o esteticamente difettose ma idonee possono essere destinate ad olio o patè. Non utilizzare prodotto non conforme. I: al momento della raccolta classificare ogni kg una sola volta nella categoria mensa/calibro o olio; calibro >260 è destinato a olio se sanitario conforme. Eventuali cambi di destinazione non devono duplicare la produzione aggregata.

Maturazione influenza resa olio e caratteristiche sensoriali; raccolta precoce può favorire mensa e qualità olio riducendo quantità estraibile. Attributi lotto: cultivar, calibro, maturazione, integrità, salute, resa olio attesa, qualità, certificazione, origine, raccolta. Resa estraibile base cultivar modificata da maturazione, salute e tecnologia; B: clamp 0,08–0,28 per olive idonee, senza superare olio contenuto. Non confondere percentuale kg/kg con litri/kg.

### Clima e malattie

| Evento | P base annata B | Perdita potenziale B |
|---|---:|---:|
| Mosca olivo | 35% | 5–30% |
| Occhio di pavone | 20% | 3–15% |
| Lebbra | 12% | 5–25% |
| Rogna | 10% | 2–10% |
| Siccità significativa | 25% | 10–40% |
| Grandine | 5% | 10–60% |
| Gelata | 4% | 5–40% |
| Calore in fioritura | 15% | 10–35% |
| Xylella (zone abilitate) | 0,1% | grave pluriennale |

`lambda=-ln(1-P_base)`; `P_interval=1-exp(-lambda*region_risk*susceptibility*(1-prevention)*delta_fraction)` dove delta_fraction è frazione dell'anno o della finestra di rischio normalizzata. Non applicare la probabilità annua ogni ora. Eventi regionali condivisi più eventi locali, RNG deterministico con seed mondo/annata/regione/appezzamento/tipo; salvare risultato per replay. Malattie: incubazione, rilevata, progressione, contenuta. Trattamenti specifici, costi, efficacia e durata; nessun trattamento universale. Siccità attraverso bilancio acqua, grandine attraverso danno fisico, evitare doppio conteggio. Xylella: evento severo raro, vincoli di movimentazione e abbattimento simulato dove richiesto, nessuna cura magica. Assicurazione agricola F o semplice premio/franchigia B; non genera profitto sistematico.

### Mezzi e lavoro

La manodopera è acquistata come servizio per operazione, non come costo fisso annuale. Non implementare gli stipendi annuali e il budget di 40 ore della bozza precedente. Il modello può mostrare numero di addetti e competenza assegnati al lavoro, ma il costo del lavoro è già incluso nel prezzo della lavorazione. Un'azienda senza attività non paga operai inattivi. Disponibilità e capacità della squadra possono essere vincolate da risorse prenotate, senza reintrodurre salari fissi. Specialisti (agronomo, frantoiano, tecnologo, manutentore, magazziniere, autista, commerciale, marketing, direttori) sono servizi a prestazione, quando necessari. Costi di marketing, mantenimento asset, interessi, ammortamenti, magazzini rimangono separati.

| Mezzo | Prezzo B | Capacità operativa reale B | Vita utile annate |
|---|---:|---|---:|
| Trattore usato | 15000 | 1 attrezzatura | 8 residue |
| Trattore compatto | 35000 | 1 attrezzatura | 20 |
| Trattore professionale | 75000 | 1 attrezzatura | 20 |
| Attrezzatura potatura | 2500 | 0,5 ha/h | 8 |
| Trincia | 5000 | 2 ha/h | 10 |
| Atomizzatore | 9000 | 3 ha/h | 12 |
| Spandiconcime | 4000 | 4 ha/h | 12 |
| Abbacchiatore | 1500 | 350 kg/h | 6 |
| Scuotitore | 28000 | 2500 kg/h | 12 |
| Raccoglitrice scavallante | 230000 | 8000 kg/h | 15 |
| Rimorchio | 7000 | capacità configurabile | 12 (I) |
| Irrigazione | 3500/ha | m³/h configurabile | 15 (I) |

Compatibilità: trattore richiesto per accessori trainati, pendenza e densità limitano mezzi, scavallante solo impianti adatti. Contoterzismo NPC disponibile da subito con tariffa, capacità e data di disponibilità. Possibilità di offrire lavorazioni conto terzi tramite commesse di servizio (F: servizio P2P non ancora calibrato). Leasing bancario ammesso per attrezzature, non affitto terreni.



Usare tariffe e budget del capitolo 4, non le vecchie tabelle generiche. Durata = quantità/(capacità × operatore × condizione)+setup; operatore .75+.005×skill (1–100); machine factor .6+.4×condizione/100 sopra 20, sotto 20 blocco. Manutenzione agricola indicativa 3% base quando effettuata, non doppia. Compatibilità trattore e attrezzo obbligatoria. Servizi NPC con prezzo e disponibilità. Nessun salario fisso operai oltre ai costi per operazione; manager e strutture commerciali separati.

### Cartella agronomica

### 3.1 Panoramica uliveto

Mostrare cultivar, età, numero di alberi, ettari, densità, stato sanitario, produzione prevista con intervallo, qualità mensa e olearia previste, quote sopra 85/100 separate, fase fenologica, ultima potatura, riserve, problemi principali e azioni disponibili. Click su indicatore apre dettaglio; non creare nuovi interventi obbligatori. Tutte le metriche devono essere calcolate o esplicitamente indicate come non disponibili: vietati numeri decorativi casuali.

### 3.2 Sottoindici e unità

| Area | Metriche da esporre |
|---|---|
| Suolo | fertilità, sostanza organica e pH se effettivamente modellati, capacità idrica, pendenza |
| Acqua | umidità/riserva del terreno, disponibilità idrica 0–100, pioggia mm, irrigazione m³, ET e drenaggio, stress cumulato |
| Nutrizione | indice generale e sottoindici N/P/K/B/Mg/Ca (0–100, simulati), storico concimi e dosi |
| Vegetazione | vigore, chioma, equilibrio vegetativo, crescita germogli, riserve energetiche, età e potatura |
| Fitosanità | rischio ambientale, infestazione osservata, danno accumulato, protezione residua, eventi |
| Riproduzione | fioritura, allegagione, carico, accrescimento, maturazione, resa olearia, quantità/qualità previste |

R: i sottoindici nutrizionali confluiscono nel fattore nutrizione esistente; non moltiplicare nuovamente la resa per ogni indicatore. Nessun obbligo di comprare sei fertilizzanti. I concimi esistenti hanno profili diversi. Se mancano dati, definire e validare il modello prima di esporli, distinguendo stime e misure simulate. Non usare unità o soglie come istruzioni agronomiche reali.

### 3.3 Fitosanità, fenologia e previsione

- Per malattie/parassiti esistenti distinguere pressione (rischio), quota colpita (danno in corso), perdita già subita e perdita prevista. Non sottrarre due volte la stessa perdita. Storico eventi e interventi, costo, efficacia residua stimata. Un evento può colpire parte dell'appezzamento.
- Timeline di 168h: riposo, germogliazione, fioritura/allegagione, accrescimento, maturazione, raccolta, recupero. Adattare le fasi esistenti per regione/cultivar; BBCH come riferimento illustrativo, non nuovo calendario rigido.
- Forecast prodotto con intervalli coerenti e aggiornamento alle variazioni dello stato. Incertezza generalmente maggiore all'inizio; non rivelare futuri eventi RNG. Raccolto effettivo sostituisce stima solo per quantità realmente raccolta. Storico delle previsioni, timestamp, motivi delle revisioni. Scostamenti attribuiti con metodo coerente che riconcilia esattamente il totale (evitare somma indipendente di fattori moltiplicativi).
- Distribuzione per calibro (massa e conteggio distinti) e qualità: riutilizzare lognormale troncata e modello lognormale del capitolo 5. Potenziale Nocellara ben gestita: obiettivi distinti mensa e olio, da applicare prima degli effetti di raccolta; cultivar, gestione, malattie e grandine influenzano la previsione; qualità mensa non genera alcun segmento commerciale Premium; per olio valgono le regole di segmento. Valore indicativo a prezzi correnti, non ricavo garantito. Stimare capacità necessaria di cassoni, fusti e silos, rispettando capacità effettiva per fase.
- Alternanza: storico riserve e raccolti; indice B `mean(abs(Y_t-Y_(t-1))/(Y_t+Y_(t-1)))` su coppie valide, escludere denominatori zero e indicare campione. Preferire resa/ha su superficie comparabile per evitare distorsioni da espansione. Nessun nuovo malus da indice descrittivo.

### 3.4 Analisi economica interventi e mappe

Simulatore preventivo di concimazione/irrigazione/potatura/fitofarmaci: mostra costo, effetto incrementale stimato rispetto al non intervento, intervallo di resa e qualità, valore atteso ai prezzi correnti. Usare lo stesso motore autorevole, senza cambiare stato, senza anticipare RNG futuro, senza garantire ritorno. Tenere conto della saturazione cumulativa, risposta inferiore in annata di scarica e potatura biennale esistenti. Distinguere costo storico del materiale, uscita di cassa e costo di applicazione.

Mappa a livelli salute/acqua/nutrizione/resa soltanto se esistono gruppi omogenei realmente simulati. Se il modello è aggregato, mostrare mappa per appezzamento senza inventare settori. Non obbligare trattamenti per singolo settore. Storico pluriennale per lotto: produzione/ha e pianta, qualità, calibri, resa olio, acqua, interventi, malattie, potatura, alternanza, costi, ricavi, margine e redditività. Aggregare con denominatori dichiarati, separare costi attribuiti e costi condivisi.

### Fornitori e inventario agricolo

Tre categorie NPC: concimi, fitofarmaci e packaging/contenitori. Nessuna nuova specializzazione di giocatore. Ordini per SKU e quantità, confronto preventivi, disponibilità, consegna, spazio e liquidità; storico prezzi, scorte disponibili/riservate/in transito e autonomia. Acquisto anticipato anche per annate future, senza automatismi obbligatori.

### 4.1 Materiali fisici vs costo di processo

Fisici: concimi e fitofarmaci convenzionali/BIO nel magazzino agricolo; packaging attivo PK01–PK10, cartoni e pallet nel magazzino industriale, eccetto fusti/IBC in area esterna. Tappi ed etichette inclusi nel packaging primario. Olio usato nelle ricette resta materia prima fisica della filiera.

**Non creare SKU o stock separati per soda, sale, salamoia, aromi, spezie, acqua, energia, detergenti, lubrificanti o carburante.** Incorporare nei costi di trattamento/lavorazione/manutenzione/trasporto pertinenti; possono variare con macroeconomia. Manodopera per attività, non stipendi fissi. Questa regola prevale su ogni precedente proposta di magazzino dei materiali industriali. Nessun doppio addebito: costo ricetta aggregato non si somma alla sua scomposizione.

### 4.2 Offerte fornitori (B)

| Fornitore | Fattore prezzo | Consegna reale | Minimo |
|---|---:|---|---|
| Locale | 1,15 | 20 min | basso |
| Regionale | 1,00 | 1 h | medio |
| Nazionale | 0,95 | 4 h | medio-alto |
| Diretto | 0,90 | 12 h | alto |
| Internazionale | 0,85 | 24 h | molto alto |

Minimi numerici da calibrare per SKU; non usare un minimo universale per bottiglie, fusti e kg di fitofarmaco. Sconto quantità packaging già previsto: 1k 0%, 5k 5%, 10k 10%, 25k 15%, 50k 20%, 100k 25%, 250k 30%, 500k 35%. Concimi B: 100kg 0%, 500 3%, 1k 5%, 5k 10%, 10k 15%, 25k 20%, 50k 25%. Fitofarmaci B: cap 20%, soglie da calibrare per consumo. Interpolazione lineare fra soglie, tetto massimo, sconto per SKU/ordine consolidato; non moltiplicare sconti equivalenti. Per fusti/IBC non applicare lo sconto packaging; eventuali sconti dedicati non calibrati. Prezzo indicativo = base × indice macro/materiale × fattore fornitore × (1−sconto). Trasporto separato solo se non incluso. Preventivo con scadenza, prezzo congelato all'accettazione. Verificare che cumulo sconti e margini non destabilizzi GDO o Premium; nessun acquisto a prezzi negativi, nessuna rivendita NPC garantita a prezzo pieno.

### 4.3 Scorte e contabilità

Prezzi dinamici collegati a macroeconomia e domanda stagionale con limiti configurabili; non usare il futuro percorso prezzi come informazione certa. Stock pagato alla conferma o secondo regola contrattuale, in transito fino a consegna, riserva spazio e quantità. Contabilizzare costo storico comprensivo di costi accessori appropriati; consumo al costo storico (media ponderata coerente con ledger esistente, FEFO per lotti deperibili). Mostrare valore di rimpiazzo separato, non rivalutare automaticamente patrimonio o creare utili. I consumi di packaging/concimi/fitofarmaci sostituiscono la componente corrispondente precedentemente addebitata in automatico. Trattamento con scorte già pagate addebita in cassa solo applicazione e altri costi non anticipati. Lavorazioni prenotano materiale e consumano secondo avanzamento; nessuna duplicazione dopo riavvio.

Durate B in annate di gioco: vetro/contenitori/cartoni conservati idoneamente senza scadenza artificiale; concimi minerali 10, organici 5, fitofarmaci 3–5. Non sono indicazioni reali di conservazione. Spazio fisico e capitale circolante devono limitare scorte eccessive. Niente nuova categoria sale/soda/aromi nemmeno nel sistema scadenze.

UX: nel configuratore mostrare fabbisogno, scorte libere, costo storico e carenze. Acquisto della quantità mancante con conferma esplicita, quotazione e consegna; non avviare il lotto con merce non ricevuta. Previsione autonoma per prossima annata basata sul piano e sui consumi storici; non acquistare automaticamente. Fusti/IBC cedibili solo con vendita esplicita, altrimenti rientrano secondo il calendario resi.

### 4.4 Catalogo agricolo revisionato (R separazione; B tariffe)

Tariffe di sola applicazione/manodopera, prodotti fisici a parte; per conto terzi mezzo/operatore inclusi, per mezzo proprio energia/usura separati solo se non inclusi. Acqua per m³, non SKU industriale. Nessun doppio costo a consumo.

| Operazione | €/ha salvo indicazione |
|---|---:|
| Potatura leggera / ordinaria / intensa / riforma | 350 / 700 / 1100 / 1800 |
| Concimazione manuale / propria / contoterzi | 150 / 65 / 120 |
| Fitosanità manuale / propria / contoterzi | 130 / 70 / 110 |
| Trinciatura contoterzi | 160 |
| Acqua agricola €/m³ | 0,25 |

| SKU | €/kg B |
|---|---:|
| CO01 organico | 0,70 |
| CO02 minerale | 1,20 |
| CO03 fioritura | 1,80 |
| CO04 accrescimento | 2,10 |
| FT01 fungicida | 22 |
| FT02 mosca | 28 |
| FT03 BIO | 35 |

Potatura biennale e effetti esistenti invariati. Dosi e frequenze restano parametri astratti da calibrare, non prescrizioni reali. Esempio contabile 10 ha: potatura 7000, 4 concimazioni (servizio 4800, materiali 6825), 4 trattamenti (servizio 4400, materiali 2000), 2 trinciature 3200, acqua 1250: totale 29475, esclusi eventuali costi irrigui accessori; senza potatura 22475. Questo è uno stress budget illustrativo, non programma obbligatorio. Obiettivo iniziale coltivazione circa 2000 €/ha medio, da verificare su frequenze, dosi e alternanza, non tariffa forfettaria. Raccolta a parte §5.2. Acquisto scorte e consumo al costo storico, separare cassa dal costo economico.

### Raccolta e qualità

### 5.1 Unica materia prima fisica (R)

`FRESH_OLIVES` con cultivar, provenienza, annata, maturazione, integrità, sanità, `qTable`, `qOil`, resa massica attesa, data/ora raccolta, metodo, certificazioni, classe di destinazione e quantità. Il fresco non crivellato ha distribuzione latente deterministica e stima, non un calibro esatto inventato. Il lotto crivellato ha calibro effettivo e lineage. Il prezzo primario dipende da cultivar, categoria mensa/olio, mercato e qualità pertinente, mai dal singolo calibro. La categoria non è un duplicato fisico dello stock. Rifiuto sanitario assoluto prevale su ogni punteggio. Il prodotto già trattato non torna fresco da molitura.

Separare qualità potenziale prima della raccolta, qualità effettiva dopo la raccolta, qualità attuale dopo stoccaggio e qualità del prodotto trasformato. Non sovrascrivere l'originale. I potenziali delle 12 cultivar e le rese sono nel capitolo 4; non usare un secondo catalogo.

Usare distribuzioni correlate e la lognormale del capitolo 5, con due esiti correlati per condizioni comuni (sanità, acqua, maturazione) e danno estetico specifico. Calibro è correlato alla gestione ma non è una misura di qualità olearia. Conservare distribuzione per massa e numero, senza campionamento indipendente che perda massa. Obiettivi percentuali sopra 85 precedenti devono essere riferiti al rispettivo asse, non a un segmento commerciale mensa.

### 5.2 Raccolta — squadre, calendario e qualità (R modello; B parametri)

Cassette agricole da 25 kg come riferimento operativo del lavoro, senza inventario gestionale; nessun cassone industriale. Nessun costo fisso €/kg. Retribuzione per giornata-operaio, 8 ore lavorative astratte = 30 minuti reali (compressione dedicata, non applicare anche il fattore biologico). Operai stagionali, nessuno stipendio fisso. Una raccolta di 45–90 giornate agricole equivale a 22,5–45 ore di gioco; finestra effettiva per cultivar/maturazione, tipicamente venerdì–domenica, configurabile. Non richiedere rinnovi manuali ogni turno. NPC conservano conferimenti del sabato: programmare raccolta coerente con consegna concordata, eventuali eccezioni/ritardi tracciati; non anticipare frutti non raccolti.

| Carico di riferimento (tradizionale 150 piante/ha) | kg/ha | kg/albero | Manuale kg/op./giornata | Abbacchiatore kg/op./giornata |
|---|---:|---:|---:|---:|
| Forte scarica | 2750 | 18,333 | 180 | 640 |
| Scarica | 3850 | 25,667 | 200 | 710 |
| Ordinaria | 5500 | 36,667 | 225 | 800 |
| Carica | 7000 | 46,667 | 250 | 890 |
| Eccezionale | 8500 | 56,667 | 270 | 960 |

I: interpolazione lineare sul carico iniziale effettivo per albero della porzione da raccogliere, non sul nome dell'annata. Fuori intervallo usare estremi provvisori per carico positivo; a zero nessun lavoro. Correggere accessibilità/chioma/pendenza e densità solo con fattori configurati e testati; non duplicare effetto alternanza. Non ridurre artificialmente il carico medio a ogni tick perché gli alberi già raccolti non sono più nella porzione residua. Il costo in scarica è moderato; scarsità aggregata può sostenere i prezzi, non bonus individuale.

| Risorsa | €/giornata B |
|---|---:|
| Operaio manuale | 90 (fascia 80–100) |
| Operatore abbacchiatore | 100 |
| Supporto reti/cassette | 90 |
| Noleggio abbacchiatore | 25 |
| Abbacchiatore proprio, energia/usura | 8 |

Manuale: `E=1/(1+0.22*max(0,N/H-1))`; `kg_day=N*p_manual*E`. Abbacchiatori: `N=operators+helpers`; `E=1/(1+0.30*max(0,N/H-1))`; `active=min(operators,2*helpers,available_tools)`; `kg_day=active*p_electric*E`. `H` è superficie realmente assegnata e accessibile, non totale proprietà. Operai pagati anche se sottoutilizzati; 2 operatori + 1 supporto + 2 attrezzi: 1600 kg/giornata ordinaria, €340 noleggio o €306 propri, prima di congestione. Attrezzi propri €1500 da catalogo; break-even semplice 89 giornate a risparmio €17/giorno, senza ammortamento/valore residuo. Noleggio e costo proprio alternativi. Reti ordinarie incluse. Vietato usare stesso operaio/attrezzo in ordini concorrenti. Vincoli regionali di disponibilità e spazio, senza simulare singole persone. Eventuale rincaro stagionale 110–120 €/giorno è F, non attivo senza validazione.

`days=ceil(kg_target/kg_day)`; `duration_real_h=days*0.5`; `cost=days*daily_team_cost`. Ultima giornata interamente pagata; eventuale squadra finale ridotta solo se autorizzata esplicitamente nel piano. La produttività aggiuntiva oltre 1 addetto/ha è decrescente: assumere di più accelera ma aumenta il costo unitario. Esempio 10 ha, 70t, 250kg/op./giorno, €90/op.: 5 operai 28h/€25200; 10 operai 14h/€25200; 20 operai 9h/€32400; 40 operai 6h/€43200; 100 operai 4,5h/€81000 (quest'ultimo solo matematico, soggetto a disponibilità). Non imporre costo/kg target del 25%: riferimento empirico per calibrare, non tassa proporzionale al prezzo.

| Macchina | Servizio €/ha B | ha/giornata agricola B | Acquisto catalogo |
|---|---:|---:|---:|
| Scuotitore | 750 | 2 | €28000 |
| Scavallante | 850 | 6 | €230000 |

R: servizio a macchina per superficie, non €/kg; comprende operatore e supporto. Nessuna congestione della manodopera applicata alla macchina; capacità per superficie/corsie, compatibilità, disponibilità e trasferimenti. `cost=ha_worked*tariff`; `days=ceil(ha/(machines*ha_day))` se superfici effettivamente parallelizzabili; 30 min/giornata. Scuotitore tradizionale/intensivo compatibile; scavallante solo superintensivo compatibile. Macchina propria: operatori, energia/usura/manutenzione effettivi e ammortamento separato, non aggiungere tariffa servizio; coefficienti propri ancora da definire, non inventare valore definitivo. Non addebitare carburante come SKU fisico.

| Metodo | Penalità Q mensa (punti) | Penalità Q olio immediata | Moltiplicatore decadimento fresco |
|---|---:|---:|---:|
| Manuale | 0 | 0 | 1 |
| Abbacchiatore | -10 | 0 | 1,30 |
| Scuotitore | -25 | 0 | 1,75 |
| Scavallante | -40 | 0 | 2 |

Penalità mensa una sola volta alla raccolta; clamp 0–100. `Q(t)=Q_at_previous_event*exp(-k_location*damage_multiplier*elapsed_real_h)` su entrambi gli assi, k fresco ordinario .010/h, refrigerato .001/h solo in trasporto effettivamente refrigerato (B). Per l’olio questo decadimento è incorporato in h chimico del capitolo 8: non applicarlo di nuovo a Q finale. Danno meccanico registrato nell'integrità; il moltiplicatore è la sua rappresentazione nel decadimento, non applicare un secondo fattore di danno equivalente. Ogni tranche ha timestamp proprio, non quello di fine raccolta; cambio ubicazione integra intervallo precedente una sola volta. Dopo trasformazione usare coefficienti del prodotto, non del fresco. Qualità olio iniziale non penalizzata direttamente; classificazione EVO separata. Idoneità mensa Q>=50 e calibro/integrità/conformità; olio Q>=40 e conformità. Sotto soglia mensa può passare a olio se idoneo. Nessuna percentuale fissa di declassamento per metodo, né perdita di massa automatica. Testare capacità di lavorazione e deterioramento, soprattutto con output rapido delle macchine.

UX: unico configuratore per appezzamenti e squadra; manuale, economica (min costo entro scadenza), rapida, qualitativa (massimo valore atteso mensa, non garanzia); confrontare disponibilità, kg/giornata, costo, €/kg risultante, ETA, valore atteso, rischio maturazione e stoccaggio, throughput industriale e fabbisogno cassa. Tutti Base/Premium; Premium solo programmazione futura. Addebito giornaliero all'inizio di ciascuna giornata autorizzata (B); se cassa/fido ammissibile insufficienti, sospendere prima della successiva. Output progressivo ogni 20 min reali e ultimo intervallo parziale: non arrotondare giornate a tick e non rilasciare biomassa futura. Prenotare spazio e risorse; persistenza offline e idempotenza per giorno/tick. Nessun nuovo ordine automatico oltre piano autorizzato.

### 5.3 Forecast e UX agricola

Mostrare due distribuzioni qualitative, quota stimata idonea mensa, quota olio, distribuzione calibro, resa olio, valore atteso per destinazione, costi e durata per metodo. Il giocatore sceglie raccolta manuale, agevolata o meccanizzata, quantità e destinazione, nei limiti fisici. Mostrare rischio di perdita di idoneità mensa, ETA a frantoio e decadimento. Nessun dato futuro certo; nessun reroll con refresh. Storia di interventi e risultati per asse qualitativo. Valori mancanti indicati esplicitamente. Il modello non introduce un nuovo moltiplicatore di resa per ogni indicatore grafico.

## 6. Immobili e progressione industriale

A = superficie coperta; taglie 1000/2000/3000/5000/10000/25000/50000/100000 m². Piazzale 2A, complesso 3A. Base capannone 450A + piazzale 25×2A = 500A euro. Sostituisce 487,5A. Interno 25% servizi, 75% industriale; piazzale non dimensionabile operativamente. Prezzi base rispettivamente 0,5/1/1,5/2,5/5/12,5/25/50 milioni. Affitto 6% per annata, solo sotto 5000; da 5000 nuova offerta NPC solo costruzione. Conservare condizioni contrattuali, SAL, tempi, finanziamento e manutenzione specificati nel presente capitolo, con nuova base. Non ammortizzare piazzale.

Prezzo NPC/costruzione = 500A × [1+0,05×max(0,n−3)], n progressivo aziendale storico (acquisto/costruzione, inclusi acquisti P2P). Primi 3 base, quarto +5%, decimo +35%, ventesimo +85%. Vendita non azzera; ampliamento e macchine non incrementano; affitto non incrementa contatore storico. P2P prezzo libero. Canone = 0,06×500A×[1+0,05×max(0,k−3)], k numero siti contemporaneamente occupati inclusi proprietà e nuovo affitto; I: definire momento ricalcolo (proposta rinnovo, non retroattivo). Nessun tetto numerico o moltiplicatore territoriale. Lock atomico contatore, preventivo e commit; no doppio incremento SAL. B: trattamento ampliamenti e ripartizione maggiorazione tra cespiti da validare.

Contratti: anticipo canone per annata, cauzione 25% canone, durata minima4, preavviso1, rinnovo salvo disdetta, recesso max1 canone o residuo minore. Locatore manutenzione strutturale, conduttore dotazioni. Nessun riscatto. Propria manutenzione 1% costo base edificio, ammortamento30 annate, terreno/piazzale non ammortizzato. Costruzioni 5/10/25/50/100 mila m² in 7/14/21/28/42 giorni reali; SAL30/40/30, terreno prima tranche, sospensione se insoluto, operativo dopo consegna; max80% prestito nei limiti banca, diretto SAL. Trasferimento linee 2% CAPEX base+trasporto, tempi installazione. Espansione solo proprietà, nuovo lotto se necessario. A: ripartire maggiorazione NPC proporzionalmente 90% edificio/10% piazzale nel costo storico, ma mantenere garanzia prudenziale base; canone maggiorato solo alla stipula/rinnovo. No maggiorazione retroattiva. Il precedente costo 487,5 non è attivo.

### Filiera e layout

Raccolta propria e acquisti annuali → coda crivellatura automatica → smistamento per cultivar e calibro → silos → chiusura approvvigionamento e coda esaurita → scelta trattamento per singolo silo → maturazione → prelievo semilavorato → eventuale lavorazione secondaria → confezionamento → spedizione. Un solo ciclo di maturazione per campagna di 168h; non moltiplicare capacità fisica per 168/durata. La produzione propria entra automaticamente. Più crivellatrici lavorano in parallelo; niente conferme per carico. Acquisti integrativi durante l'annata in fusti di semilavorato, senza nuova maturazione. Vendita semilavorato in fusti consentita. Produzione finale su ordine o per stock, con una sola autorizzazione per catena.

Calibro piccolo: Extra Large 201–230 e Large 231–260 olive/kg; medio: Extra Jumbo 161–180 e Jumbo 181–200; grande: Super Mammouth ≤100, Mammouth 101–110, Super Colossal 111–120, Colossal 121–140, Giants 141–160. Conservare distribuzione agricola originaria; aggregare industrialmente. Fuori calibro idoneo a olio, scarto sanitario non vendibile. B: aggregazione anche nelle referenze commerciali, migrazione da verificare.

| Taglia | Crivellatrice t/h | m² | CAPEX € | Silo singolo t nette input | Blocco 3 t | m² blocco | CAPEX blocco € |
|---|---:|---:|---:|---:|---:|---:|---:|
| S | 2 | 25 | 15000 | 5 | 15 | 30 | 18000 |
| M | 6 | 50 | 35000 | 15 | 45 | 55 | 42000 |
| L | 15 | 100 | 80000 | 35 | 105 | 95 | 84000 |
| XL | 40 | 220 | 180000 | 75 | 225 | 160 | 150000 |

R: acquisto silos esclusivamente in blocchi di tre, uno piccolo, uno medio, uno grande; ciascuno indipendente per trattamento, anche uguale agli altri. Nessuna riassegnazione calibro. Capacità minima 5 e massima 75 t per silo. B: taglie intermedie, prezzi, footprint e portate sopra; separazione per cultivar e lotto compatibile; consentire carico parziale a fine approvvigionamento. Capacità netta olive, salamoia già considerata. B: manutenzione 1,5%, ammortamento 20 annate da validare. Non riutilizzare vecchie capacità/costi fissi delle linee primarie come se fossero invariati.

R: interramento solo previsto nella progettazione di stabilimento personalizzato costruito dal giocatore. B: +50% CAPEX, footprint interno 20% dello standard, superficie sotterranea limitata (proposta: massimo superficie coperta, verificare accessi e compatibilità). Nessun bonus qualità/velocità. Nessuna variante interrata come SKU autonomo necessario.

| Codice | Metodo | Ore |
|---|---|---:|
| DO | Dolcificazione | 21 |
| CA | Californiana | 28 |
| SS | Sale secco | 42 |
| SV | Sivigliana | 49 |
| GR | Greca | 70 |

GR ridotta da 112h a 70h (baseline accolta nella discussione). Tempi determinano disponibilità, non throughput annuale. Conservare rese, compatibilità, costi variabili esistenti finché non ribilanciati; CA non commercializzabile/consumabile come prodotto pronto prima di ST. Non introdurre nuovi inventari sale/soda/acqua/energia. Stato silo: disponibile, riempimento, attesa trattamento, maturazione, semilavorato disponibile; flag campagna impedisce secondo ciclo anche dopo svuotamento. Residuo precedente occupa capacità reale, trasferibile in fusti; niente cancellazione stock.

Solo FR: acquisto esclusivamente olive da olio, anche offerte esterne, nessuna crivellatura; molitura automatica immediata fino a esaurimento coda. Solo mensa: acquisto olive da mensa, crivellatura automatica. Integrato: solo mensa oppure entrambe; B: anche solo olio. Olive direttamente destinate a molitura saltano crivellatura. Solo confezionatore: semilavorati in fusti/IBC. Politica acquisti non cambia automaticamente destinazione raccolta propria. Gestire scarti idonei a olio senza perdita di massa: se manca FR, destinazione commerciale da definire prima implementazione definitiva. Non attribuire al compratore merce non acquistata.

FR → inox → blend opzionale del capitolo 8 → IM (500ml, 1L, latta 5L) oppure IBC 1000L → spedizione. Conservare FR completo e capacità esistenti. Qualità e decadimento continuano durante attesa e conservazione. Eliminare scelta manuale cassoni e deposito fresco/frigo; coda non azzera tempo di attesa. B: limite acquisti automatico basato su capacità residua e finestra raccolta; coefficiente da validare. Conservare timestamp, proprietà e tracciabilità; bloccare nuovi acquisti incompatibili con capacità prevista, gestire overflow senza perdita o stock negativo.

Eliminare cassoni 240kg, fresco, refrigerato, PRFV e dimensionamento piazzale. Fusti 220L/150kg netti (€35) e IBC 1000L (€150), pieni e vuoti, acquistati o propri, stanno all'esterno senza limite spaziale gestito. Rientro vuoti automatico giovedì sera secondo calendario esistente; mantenere proprietà, disponibilità e costi, nessuna duplicazione. Conservazione qualitativa invariata. Finiti esclusivamente merce confezionata pallettizzata pronta alla spedizione; residui confezionati occupano posto reale, non costituiscono pallet commerciale completo. Packaging esclusivamente materiali industriali (esclusi fusti/IBC esterni); materiali agricoli, trattori, attrezzi, concimi e fitofarmaci nel magazzino del terreno, non nello stabilimento.

| Deposito | S cap/€/m² | M | L | XL |
|---|---|---|---|---|
| Inox L | 2000/3000/5 | 10000/7000/10 | 50000/25000/24 | 200000/80000/65 |
| Finiti pallet | 25/10000/25 | 100/35000/80 | 400/110000/320 | 1500/320000/1200 |
| Packaging pallet eq. | 15/6000/10 | 50/18000/30 | 200/55000/110 | 750/160000/400 |

Packaging e regole commerciali del capitolo 9. Nessun doppio conteggio contenitori o pallet. Catalogo: FR 4, crivellatrici 4, blocchi silos 4, SC/DN/AF/RI/CO/PT 24, IM/CF/ST 12 = 48 configurazioni industriali; 12 depositi = 60 totali (prima 84). Footprint linee superstiti nella tabella seguente. Non cambiare SKU agricoli.

### Catalogo macchine superstiti — 40 SKU

| linea | taglia | capacita | unita | ciclo_h | capex_base | processo_eur_input | manutenzione_pct | m2 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| FR | S | 2000.0 | kg/h | 0.0 | 65000 | 0.14 | 1.5 | 150 |
| FR | M | 6000.0 | kg/h | 0.0 | 150000 | 0.095 | 1.5 | 300 |
| FR | L | 15000.0 | kg/h | 0.0 | 320000 | 0.07 | 1.5 | 500 |
| FR | XL | 40000.0 | kg/h | 0.0 | 720000 | 0.05 | 1.5 | 1200 |
| SC | S | 500.0 | kg/h | 0.0 | 8000 | 0.108 | 1.5 | 10 |
| SC | M | 1500.0 | kg/h | 0.0 | 20000 | 0.09 | 1.5 | 25 |
| SC | L | 4000.0 | kg/h | 0.0 | 48000 | 0.081 | 1.5 | 55 |
| SC | XL | 10000.0 | kg/h | 0.0 | 105000 | 0.072 | 1.5 | 120 |
| DN | S | 400.0 | kg/h | 0.0 | 10000 | 0.18 | 1.5 | 15 |
| DN | M | 1200.0 | kg/h | 0.0 | 25000 | 0.15 | 1.5 | 30 |
| DN | L | 3000.0 | kg/h | 0.0 | 60000 | 0.135 | 1.5 | 65 |
| DN | XL | 8000.0 | kg/h | 0.0 | 130000 | 0.12 | 1.5 | 140 |
| AF | S | 500.0 | kg/h | 0.0 | 8000 | 0.12 | 1.5 | 12 |
| AF | M | 1500.0 | kg/h | 0.0 | 20000 | 0.1 | 1.5 | 25 |
| AF | L | 4000.0 | kg/h | 0.0 | 48000 | 0.09 | 1.5 | 55 |
| AF | XL | 10000.0 | kg/h | 0.0 | 105000 | 0.08 | 1.5 | 120 |
| RI | S | 200.0 | kg/h | 0.0 | 22000 | 0.36 | 1.5 | 18 |
| RI | M | 600.0 | kg/h | 0.0 | 55000 | 0.3 | 1.5 | 40 |
| RI | L | 1500.0 | kg/h | 0.0 | 125000 | 0.27 | 1.5 | 85 |
| RI | XL | 4000.0 | kg/h | 0.0 | 280000 | 0.24 | 1.5 | 180 |
| CO | S | 800.0 | kg/h | 0.0 | 16000 | 0.192 | 1.5 | 15 |
| CO | M | 2500.0 | kg/h | 0.0 | 40000 | 0.16 | 1.5 | 35 |
| CO | L | 6000.0 | kg/h | 0.0 | 95000 | 0.144 | 1.5 | 75 |
| CO | XL | 15000.0 | kg/h | 0.0 | 215000 | 0.128 | 1.5 | 160 |
| PT | S | 400.0 | kg/h | 0.0 | 20000 | 0.276 | 1.5 | 18 |
| PT | M | 1200.0 | kg/h | 0.0 | 50000 | 0.23 | 1.5 | 40 |
| PT | L | 3000.0 | kg/h | 0.0 | 115000 | 0.207 | 1.5 | 90 |
| PT | XL | 8000.0 | kg/h | 0.0 | 260000 | 0.184 | 1.5 | 190 |
| IM | S | 3000.0 | L/h | 0.0 | 100000 | 0.144 | 1.0 | 55 |
| IM | M | 9000.0 | L/h | 0.0 | 240000 | 0.12 | 1.0 | 110 |
| IM | L | 25000.0 | L/h | 0.0 | 580000 | 0.108 | 1.0 | 240 |
| IM | XL | 60000.0 | L/h | 0.0 | 1300000 | 0.096 | 1.0 | 500 |
| CF | S | 3000.0 | kg/h | 0.0 | 110000 | 0.18 | 1.0 | 65 |
| CF | M | 9000.0 | kg/h | 0.0 | 260000 | 0.15 | 1.0 | 120 |
| CF | L | 25000.0 | kg/h | 0.0 | 630000 | 0.135 | 1.0 | 300 |
| CF | XL | 60000.0 | kg/h | 0.0 | 1450000 | 0.12 | 1.0 | 650 |
| ST | S | 2000.0 | kg/h | 2.0 | 145000 | 0.288 | 1.0 | 95 |
| ST | M | 6000.0 | kg/h | 2.0 | 340000 | 0.24 | 1.0 | 180 |
| ST | L | 18000.0 | kg/h | 2.0 | 800000 | 0.216 | 1.0 | 450 |
| ST | XL | 45000.0 | kg/h | 2.0 | 1800000 | 0.192 | 1.0 | 1000 |

Portata FR kg/h input, IM L/h riferimento, CF kg/h riferimento, ST capacità equivalente con ciclo discreto2h: non dividere di nuovo per due. Benchmark FR45h per raccolta, secondarie/pack120h per annata, 65% solo scenario; capacità effettiva da prenotazioni e tempo reale. Prezzo macchine NPC: base × exp(.025×effective_count^1.6), effective_count = capacità storica stessa famiglia/capacità richiesta; vendita non azzera, rinnovo documentato a base per usura, niente rivalutazione garanzie. A: calibrare il contatore per famiglia prima del live, in particolare blocchi silo e downsizing; non applicare questa formula agli immobili. Vita utile e installazione storiche per superstiti, se non disponibili nel seed bloccare acquisto/configurazione, non inventare potenze.

### Installazione, usura, manutenzione e usato


Condizione C riparabile e vita W strutturale indipendenti. FR 4 punti annui a uso normale, costo annuo 1,5% del prezzo **base fisico**, vita8000 h equivalenti; SC/DN/AF/RI/CO/PT 4 punti, 1,5%, 10.000h; IM/CF/ST 3 punti, 1%, 12.000h. Impianti agricoli 5 punti/2%/30 annate, trasporti5/2,5%/25, serbatoi1/.5%/60. Manutenzione proporzionale ai punti mancanti, non ricambi singoli. Non usare premio d'acquisto come base manutenzione o tariffa energia. Ore equivalenti FR/secondarie/pack = quantità reale processata/capacità nominale nell'unità corretta; Nuovi silos: B vita 20 annate e manutenzione 1,5% per anno da validare, usura per ciclo annuale senza riattivare vecchie linee primarie. CR: parametri strutturali da validare. ST usa throughput equivalente netto, non doppio contatore trattamento e packaging. C 95–100 capacità100% sovracosto0; 80–<95 95%/+5%; 60–<80 85%/+10%; 40–<60 70%/+20%; 20–<40 50%/+35%; <20 fermo. W <=80% cap100; 85% cap100 indice condizione FR−1; 90 cap98/indice−2; 95 cap95/indice−4;100 cap90/indice−7;110 cap80/indice−12;120 fermo. Interpolazione; per altre linee cap strutturale ma nessun malus FR improprio. Usato W0/10/20/40/60/80/90/100/120% → .85/.80/.75/.60/.45/.25/.15/.05/.02 del prezzo base fisico × C/100 × .99^età; 120 rottame. Nessun reset W con manutenzione o passaggio proprietà. Linea occupata o riservata non rivendibile. I fermo sicuro con WIP persistente. Le curve e le capacità ridotte si applicano una sola volta, non sommare malus di ogni componente dismesso.



Per olio, eventuali malus FR strutturali alimentano la condizione effettiva usata in h; non sottrarre punti alla Q chimica dopo il calcolo. Setup S/M/L/XL 5/15/40/90 € per avviamento logico, installazione 2/6/12/24h, inclusa nel prezzo ordinario; nessun setup per tranche. Nuovi CR e blocchi silo: applicabilità tariffe/tempi da validare. Costi manutenzione su base fisica, non sul premio. B altri durevoli agricoli, trasporti e depositi: curva per SKU/famiglia come proposta storica da calibrare; non applicarla a consumabili o immobili.


## 7. Mensa — ricette e conservazione

| Metodo | Durata h | Resa | Costo M €/kg selezionato | Sconto da mese | Scadenza mese | Retention ordinario/clima/freddo |
|---|---:|---:|---:|---:|---:|---|
|DO|21|.90|.24|12|18|.90/.95/.97|
|SV|49|.85|.30|14|21|.94/.97/.98|
|GR|70|.90|.23|18|24|.94/.97/.98|
|CA|28|.85|.34|10|16|.91/.95/.97|
|SS|42|.65|.27|14|21|.95/.97/.98|

B costi variabili aggiornati alla calibrazione industriale; A mantenere un costo unico trattamento per kg effettivo, non dipendente dalla taglia silo finché non calibrato. Crivellatura .05 €/kg effettivamente crivellato, lavaggio/selezione .06 €/kg selezionato: B precedente; non applicare a semilavorato acquistato o a olive da olio dirette. Preventivo include entrambi una volta, non sommare servizio primario vecchio. Distingui costo storico da costo opportunità. Trattamento scelto dopo approvvigionamento, no bonus velocità biologica.

Secondarie: SC schiacciatura resa .98; DN denocciolatura .82; AF affettatura .98 dopo DN; RI ripieno 1.15 (+.15 kg ingrediente a 3€/kg per kg denocciolato); CO condite/marinate peso sgocciolato 1, .02L olio/kg; PT .96 kg polpa + .10L olio (densità .916) =1.0516 kg per kg denocciolato. ST obbligatorio per CA, nessun CA semilavorato vendibile prima di ST. Niente olive al forno. DO verde, SV verde, CA verde/invaiato, GR invaiato/nero naturale e verde compatibile, SS maturo. Rese relative a input effettivo, scarti e ingredienti separati. No ricavo da scarto sanitario. Nessuna filiera sansa.

| Cultivar | DO | SV | GR | CA | SS |
|---|---|---|---|---|---|
| Nocellara | sì | sì | sì | — | sì |
| Cerignola | — | sì | sì | sì | — |
| Hojiblanca T | — | sì | sì | sì | — |
| Manzanilla | — | sì | sì | sì | — |
| Kalamon | — | — | sì | — | sì |
| Chalkidiki | — | sì | sì | — | sì |

Whitelist iniziale prodotti DO intere/schiacciate; SV intere/DN/condite/paté e ripiene su Manzanilla/Chalkidiki; GR intere/DN/marinate; CA intere/DN/AF e poi ST; SS intere. Estensione ad altre ricette compatibili senza alterare domanda totale, da approvare; non forzare tutte le combinazioni su tutte le cultivar. Per condite SV è richiesta DN a monte; GR marinate intere. Ripieno e affettatura non creano prodotto se manca DN. Sale secco ha perdita massica elevata, deve avere premio per kg da verificare. Tutti i rendimenti relativi su input effettivo; scarto nocciolo/disidratazione/smaltimento distinto, ingredienti aggiunti contabilizzati. Non introdurre sansa/nocciolino/acque di scarico come filiera economica: smaltimento astratto già nei costi, eventuale economia circolare futura.

Conservazione: clock da inizio trattamento, sconto 10 punti percentuali per mese oltre soglia, scadenza blocca vendita e uso; Q dopo maturazione = Qprev×r^(ore/168). Limite più breve tra metodo e formato. Niente reset per confezionamento o trasferimento. Modalità clima/freddo solo se dotazione effettivamente supportata; non riattivare deposito fresco o PRFV. FEFO, alert, costo di smaltimento astratto. B cap formato storico: DO secchio6/vasetto12 mesi, SV secchio12/vasetto24, schiacciate/condite non pastorizzate6, condite/paté pastorizzati18; richiede validazione compatibilità. Olio confezionato18 mesi baseline storica, prevale blocco classe/qualità. 12 mesi biologici=168h.

### Valori semilavorato e trasformazioni secondarie (benchmark €/kg)

Prezzo output come riferimento di mercato/trasferimento, non costo storico né garanzia di vendita. CA WIP è solo valorizzazione interna, non offerta commerciale; gli input secondari sono riferimenti, non costi aggiuntivi al prezzo del lotto già acquistato.

| Cultivar | Metodo | Prodotto | Linea | Input €/kg | Resa | Output €/kg |
|---|---|---|---|---:|---:|---:|
| Nocellara | DO | intere sfuse | DO | 1.8460 | 0.900000 | 3.4639 |
| Nocellara | GR | intere sfuse | GR | 1.8460 | 0.900000 | 3.8239 |
| Nocellara | SS | intere sfuse | SS | 1.8460 | 0.650000 | 4.7631 |
| Nocellara | SV | intere sfuse | SV | 1.8460 | 0.850000 | 3.7902 |
| Cerignola | CA | WIP ossidato | CA | 2.1110 | 0.850000 | 3.9525 |
| Cerignola | GR | intere sfuse | GR | 2.1110 | 0.900000 | 4.1804 |
| Cerignola | SV | intere sfuse | SV | 2.1110 | 0.850000 | 4.1646 |
| Hojiblanca | CA | WIP ossidato | CA | 1.2620 | 0.850000 | 2.7830 |
| Hojiblanca | GR | intere sfuse | GR | 1.2620 | 0.900000 | 3.0380 |
| Hojiblanca | SV | intere sfuse | SV | 1.2620 | 0.850000 | 2.9650 |
| Manzanilla | CA | WIP ossidato | CA | 1.2820 | 0.850000 | 2.8106 |
| Manzanilla | GR | intere sfuse | GR | 1.2820 | 0.900000 | 3.0649 |
| Manzanilla | SV | intere sfuse | SV | 1.2820 | 0.850000 | 2.9932 |
| Kalamon | GR | intere sfuse | GR | 1.8500 | 0.900000 | 3.8292 |
| Kalamon | SS | intere sfuse | SS | 1.8500 | 0.650000 | 4.7705 |
| Chalkidiki | GR | intere sfuse | GR | 1.5210 | 0.900000 | 3.3865 |
| Chalkidiki | SS | intere sfuse | SS | 1.5210 | 0.650000 | 4.1677 |
| Chalkidiki | SV | intere sfuse | SV | 1.5210 | 0.850000 | 3.3309 |
| Nocellara | DO | schiacciate | SC | 3.4639 | 0.980000 | 3.8050 |
| Nocellara | GR | marinate | CO | 3.8239 | 1.000000 | 4.2613 |
| Nocellara | GR | denocciolate | DN | 3.8239 | 0.820000 | 5.1246 |
| Nocellara | SV | denocciolate | DN | 3.7902 | 0.820000 | 5.0822 |
| Nocellara | SV | condite | CO | 5.0822 | 1.000000 | 5.5604 |
| Nocellara | SV | pate | PT | 5.0822 | 1.051600 | 5.7827 |
| Cerignola | CA | denocciolate | DN | 3.9525 | 0.820000 | 5.2862 |
| Cerignola | CA | affettate | AF | 5.2862 | 0.980000 | 5.7292 |
| Cerignola | GR | marinate | CO | 4.1804 | 1.000000 | 4.6288 |
| Cerignola | GR | denocciolate | DN | 4.1804 | 0.820000 | 5.5727 |
| Cerignola | SV | denocciolate | DN | 4.1646 | 0.820000 | 5.5528 |
| Cerignola | SV | condite | CO | 5.5528 | 1.000000 | 6.0478 |
| Cerignola | SV | pate | PT | 5.5528 | 1.051600 | 6.2446 |
| Hojiblanca | CA | denocciolate | DN | 2.7830 | 0.820000 | 3.8163 |
| Hojiblanca | CA | affettate | AF | 3.8163 | 0.980000 | 4.1856 |
| Hojiblanca | GR | marinate | CO | 3.0380 | 1.000000 | 3.4513 |
| Hojiblanca | GR | denocciolate | DN | 3.0380 | 0.820000 | 4.1368 |
| Hojiblanca | SV | denocciolate | DN | 2.9650 | 0.820000 | 4.0450 |
| Hojiblanca | SV | condite | CO | 4.0450 | 1.000000 | 4.4892 |
| Hojiblanca | SV | pate | PT | 4.0450 | 1.051600 | 4.7647 |
| Manzanilla | CA | denocciolate | DN | 2.8106 | 0.820000 | 3.8510 |
| Manzanilla | CA | affettate | AF | 3.8510 | 0.980000 | 4.2221 |
| Manzanilla | GR | marinate | CO | 3.0649 | 1.000000 | 3.4791 |
| Manzanilla | GR | denocciolate | DN | 3.0649 | 0.820000 | 4.1706 |
| Manzanilla | SV | denocciolate | DN | 2.9932 | 0.820000 | 4.0805 |
| Manzanilla | SV | condite | CO | 4.0805 | 1.000000 | 4.5258 |
| Manzanilla | SV | pate | PT | 4.0805 | 1.051600 | 4.7995 |
| Manzanilla | SV | ripiene | RI | 4.0805 | 1.150000 | 4.6501 |
| Kalamon | GR | marinate | CO | 3.8292 | 1.000000 | 4.2668 |
| Kalamon | GR | denocciolate | DN | 3.8292 | 0.820000 | 5.1312 |
| Chalkidiki | GR | marinate | CO | 3.3865 | 1.000000 | 3.8105 |
| Chalkidiki | GR | denocciolate | DN | 3.3865 | 0.820000 | 4.5748 |
| Chalkidiki | SV | denocciolate | DN | 3.3309 | 0.820000 | 4.5049 |
| Chalkidiki | SV | condite | CO | 4.5049 | 1.000000 | 4.9632 |
| Chalkidiki | SV | pate | PT | 4.5049 | 1.051600 | 5.2161 |
| Chalkidiki | SV | ripiene | RI | 4.5049 | 1.150000 | 5.0310 |


## 8. Olio, qualità, conservazione e blend

### Profilo cultivar

Seed nominali del gioco per condizioni ottimali; non cap biologici. Polifenoli mg/kg; acidi grassi in percentuale della composizione totale, con frazione altri acidi grassi a completamento. F/A/P = fruttato, amaro, piccante (0–10, scala interna non panel normativo).

| Cultivar | Fenoli | Oleico | Linoleico | Palmitico | F | A | P | Sfuso Q90 €/L |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| Nocellara |450|74.5|8.5|13|7.5|4.5|5.5|9.6138|
| Coratina |675|79.5|6.5|11|7.5|8.5|9|5.2077|
| Leccino |250|74.5|9.5|13|5.5|2.5|3|5.9916|
| Cerignola |200|70|13|14|4.5|2|2.5|5.3366|
| Picual |525|79.5|5.5|12|7|7.5|7.5|4.1153|
| Arbequina |225|66.5|14.5|15|5.5|2|2.5|4.8521|
| Hojiblanca |350|73.5|11|12|6.5|4.5|6|5.0137|
| Manzanilla |300|71|12.5|14|6|3.5|4.5|4.4626|
| Koroneiki |525|79|6.5|12|8|7|8|4.5299|
| Tsounati |375|75|9.5|12|7|4.5|5.5|5.0496|
| Kalamon |300|73.5|11|13|5.5|3.5|4|4.2751|
| Chalkidiki |300|71.5|12.5|13|5.5|3|4|4.5410|

Cerignola, Manzanilla, Kalamon e Chalkidiki restano oli marginali solo per blend: nessun nuovo mercato monovarietale autonomo. La qualità chimica non viene però abbassata artificialmente solo per la destinazione prevalente a mensa. Nocellara aromatica/pregiata; Coratina fenolica/intensa; Leccino delicato; Picual strutturato; Arbequina morbida; Hojiblanca intermedia; Koroneiki intensa/aromatica; Tsounati complementare. Non attribuire bonus Q, origine o prezzo fisso per il nome della cultivar.

### Analisi lotto

Persistenza per lotto: id, cultivar, origine, annata, lineage, volume, densità, costo storico €/L, certificazioni, classe, scadenza, stato sicurezza/autenticità, contenitore, timestamp snapshot, analisi. Schema del vettore di riferimento Python: `[P, oleico, linoleico, palmitico, F, A, piccante, acidità, PV, K232, K270, deltaK, difetti, ritenzioneFenoli, ritenzioneAroma, armonia, ossidazioneCumulativa]`. Altri acidi grassi = residuo. PV in meq O2/kg; acidità in percento; indici e ritenzioni adimensionali. Non accettare valori forniti dal client come analisi autoritative.

`generazione_lotto.py` fornisce la prima mappatura al motore esistente. Normalizzare salute agronomica e condizione effettiva frantoio in [0,1]; salute incorpora le condizioni dell'annata senza bonus doppi. `h = clamp(salute * exp(-k*damage*ore_attesa) * (.8+.2*condizione_frantoio),0,1)`. k=.010 ambiente/.001 refrigerato e danno 1/1.3/1.75/2 manuale/abbacchiatore/scuotitore/scavallante riprendono v3.5.5; riusare i dati effettivi dello scheduler, non applicare una seconda perdita diretta di Q all'olio. L'h dei test è controllato direttamente, non derivato dal motore agricolo completo.

Per stato nominale z=clamp(h+rumore normale(0,.045),0,1): fenoli = potenziale*(.45+.55z); F=nominale*(.55+.45z); amaro/piccante=nominale*(.65+.35z); acidità=.12+1.25(1-z)^2; PV=3+24(1-z)^2; K232=1.45+1.8(1-z)^2; K270=.09+.25(1-z)^2; ΔK=.003+.015(1-z)^2; difetti=max(0,6(.58-z)); ritenzione fenolica=.45+.55z; ritenzione aroma=.55+.45z; armonia=.65+.35z; ossidazione=1-z. Random deterministico per ID immutabile lotto: nessun reroll di qualità dopo refresh, acquisto, trasferimento o analisi. Variabilità aggiuntiva proposta nel generatore: potenziale fenolico lognormale sigma .12 clamp .75–1.25; acidi grassi con composizione Dirichlet (4 frazioni, concentrazione 1200, somma 100%); attributi sensoriali rumore relativo 4% clamp .9–1.1. La diagnostica principale varia h e usa i profili nominali; il generatore aggiuntivo ha 360 test di composizione, non è ancora simulazione agricola integrata.

Maturazione: tre opzioni con fattori (estrazione, fenoli, F, amaro, piccante): anticipata (.85,1.20,1.15,1.20,1.15); ottimale (1,1,1,1,1); tardiva (1.08,.75,.85,.80,.85). Proposta di gameplay, da collegare solo alle finestre di raccolta consentite. Non aumentare la resa oltre la massa di olio fisicamente estraibile; applicare fattore una volta e registrare la resa effettiva. Nessun bonus Q automatico per raccolta anticipata. Pesi e coefficienti vanno in seed versionato, non hardcoded nella UI.

### Classe merceologica e qualità

Classificazione semplificata ispirata all'Allegato I Reg. delegato UE 2022/2104: EVO acidità≤.80%, PV≤20, K232≤2.50, K270≤.22, ΔK≤.01, difetti=0, fruttato>0; vergine acidità≤2, PV≤20, K232≤2.60, K270≤.25, ΔK≤.01, difetti≤3.5, fruttato>0. Altrimenti lampante nel modello semplificato. Sicurezza e autenticità false => bloccato, non meramente lampante. Non spacciarlo per certificazione alimentare reale: l'UE prevede ulteriori analisi e panel test; aggiungere controlli di conformità al motore esistente ove previsti. No vendita alimentare lampante; regole tecniche di smaltimento/raffinazione già autorizzate restano separate.

Punteggi interpolati linearmente tra nodi, estremi clamp:
- Acidità x=(.10,.20,.30,.40,.60,.80,1.20,2.00), S=(100,98,94,88,75,60,40,20).
- PV x=(3,5,8,10,15,20,25,35), S=(100,98,94,88,70,50,25,0).
- UV = min(S232,S270,100*(1-ossidazione)); K232 x=(1.4,1.8,2.2,2.5,3.3), S=(100,95,80,60,0); K270 x=(.09,.13,.18,.22,.35), S=(100,95,80,60,0).
- Fenoli = 70*ritenzione + 30*min(1,P/600). Il primo termine premia integrità rispetto al potenziale; il secondo riconosce moderatamente il contenuto assoluto.
- Acidi grassi = 85+15*min(1,(oleico/linoleico)/12). Non premiare eccessivamente una sola cultivar; modello interno, non indicatore salutistico.
- Freschezza=100*ritenzioneAroma; armonia=100*armonia; difetti=max(0,100-25*difetti).
- Q=.15*acidità+.10*PV+.15*UV+.10*fenoli+.10*acidiGrassi+.15*freschezza+.15*armonia+.10*assenzaDifetti. Clamp categoria: EVO max100, vergine max79, lampante max49. Q separata da intensità gustativa e compatibilità commerciale. Brand, marketing, C-Level, R&D non aggiungono Q direttamente. Conservare precisione interna; arrotondare soltanto in UI.

Curva prezzo Q già vigente, interpolazione: 50→.30,60→.45,65→.55,70→.65,75→.75,80→.85,85→.95,90→1,95→1.10,100→1.20. Per Q<50 il prototipo estende linearmente fino a 0 ma la categoria lampante non è vendibile al consumo; non creare nuovi listini lampante da questa estensione. Non applicare due volte il premio Q (input già Q-adjusted vs prezzo finale). Classe e Q non sostituiscono scadenza o sicurezza.

### Conservazione

Indice stabilità interno = clamp(.55*P/400+.45*(oleico/linoleico)/8,.6,1.6). Per intervallo t in annate (168h ciascuna), dt=t/indiceStabilità calcolato sullo snapshot di ingresso. Ritenzioni per modalità:

| Modalità | Ritenzione fenoli rP | Ritenzione aroma rF | incremento K270 per dt | moltiplicatore s |
|---|---:|---:|---:|---:|
| Inox climatizzato | .94 | .96 | .008 | .50 |
| Inox ordinario | .88 | .92 | .016 | 1 |
| Fusti/IBC idonei | .80 | .85 | .025 | 1.60 |
| Bottiglia scura sigillata | .90 | .92 | .012 | .80 |
| Latta sigillata | .92 | .94 | .010 | .70 |

P e ritenzione fenoli *= rP^dt; F e ritenzione aroma *= rF^dt; amaro e piccante *= rP^(.5dt); acidità += .015*s*dt; ΔK += .0005*s*dt; K232 += .08*s*dt; K270 += incremento*dt; PV += 1.2*s*dt (proxy monotono semplificato, non cinetica reale dei perossidi); ossidazione = min(1,ossidazione+.035*s*dt); difetti=max(difetti,4*max(0,ossidazione-.55)). Acidi grassi percentuali invariati nel proxy di conservazione. Q ricalcolata. Non sommare vecchio decadimento Q .95/.90/.85.

IMPORTANTE: calcolo deterministico rispetto allo snapshot di ingresso e al tempo totale trascorso, non iterare ogni visualizzazione con dt intero né aggiornare l'indice ogni tick senza un integratore coerente. Persistenza segmenti di conservazione; al cambio effettivo di modalità, materializzare stato attuale e aprire nuovo segmento. Conservare lineage, data raccolta e scadenza; mai resettare il deterioramento o la vita utile cambiando contenitore o ricetta. R&D riduce perdite realmente evitabili entro i cap esistenti, applicare una volta al tasso di degrado, non aggiungere punti Q o modificare la classe artificialmente. Validare separatamente shelf-life e condizioni estreme: queste curve sono gameplay, non previsioni reali di sicurezza alimentare.

### Blend proprietario

2 o 3 cultivar distinte, percentuali intere positive con somma 100; step UX 1%. La ricetta è versionata e appartiene alla società; nessun blend ricorsivo come ingrediente per aggirare il limite. Eventuali più lotti della stessa cultivar si aggregano per massa se conformi, preservando tutti i lineage, la classe minima e la scadenza più vicina; la preview Python usa un lotto per cultivar. Escludere scaduti, lampante, bloccati, input non di proprietà/disponibili. Se almeno un input è vergine, il blend non può essere EVO nel gioco; verificare anche la classe risultante. Difetti blend = max dei difetti degli input (scelta conservativa antielusione, non legge sensoriale).

Ponderare concentrazioni chimiche per massa. Con w_i frazioni massiche, volume_share_i=(w_i/densità_i)/sum(w_j/densità_j). Default densità .916kg/L. PV, K232/K270/ΔK, acidità, composizione, ritenzioni e armonia: media ponderata per massa (approssimazione). Sensori F/amaro/piccante: media di potenza `(sum(w_i*S_i^p))^(1/p)` rispettivamente p=1.15/1.35/1.50. Coefficienti empirici di gameplay, non regressione sperimentale validata. F e fenoli e relative ritenzioni ×.99; PV +.15; ossidazione +.005 (cap1). Nessuna aggiunta gratuita di fenoli, nessuna cancellazione difetti, nessuna media dei Q. Q ricalcolata. Il costo è media ponderata per volume dei costi storici effettivi + servizio. Perdita volume .2% (0.998 resa), costo .03€/L ingresso, proposta durata 5 minuti per 1000 L (min 1 minuto; scheduler da calibrare), serbatoio compatibile disponibile. Usare stessi vincoli fisici, FIFO/FEFO e prenotazione atomica. Quantità massima netta = .998*min(freeLitri_i / volume_share_i). Se un ingrediente non basta, preventivo mostra deficit; nessuna creazione di olio NPC o sostituzione automatica non autorizzata. Preview gratuita; conferma produce una sola volta, addebita servizio una sola volta, consumo e output riconciliati. Scadenza nuova non oltre la più vicina degli input. DOP esclusa per i blend (regola gioco); BIO solo con input/lineage tutti conformi alle regole vigenti, nessun bonus automatico.

Persistenza `BlendRecipe` (companyId, recipeId, version, name, cultivar shares, declarations, target profile), `BlendBatch` (input lot ids, volumes/masses, analysis, yield, historical cost, expiration, job id), `CatalogItem` (recipe version, package id, channel, price, min Q/class, active, continuity spec). Nome modificabile senza azzerare storico; variazioni di composizione versionate, continuità del gusto e qualità controllata per lotto. Nessun nuovo cliente o domanda per il solo salvataggio della ricetta. Vietare consorzio lato API, gare pubbliche, bacheca, conferimento, cataloghi condivisi e ordini consortili, anche se il blend ha Q100; mono standard rimane ammissibile secondo gara.

### Prezzo e clientela

Catalogo packaging già listino packaging del capitolo 9: PK05 500ml, PK06 1L, PK07 5L, PK08 IBC 1000L B2B privato. Nessun nuovo formato. Confezioni e BOM fisici, sconti volume effettivi e cartoni/pallet come catalogo. M IM .12€/L /min(1,nettoConfezione) per benchmark. IBC contenitore ceduto .15€/L, senza cartone/pallet, no sconto automatico, no imbottigliamento; servizio riempimento/riuso secondo regole fisiche esistenti. La preview usa costo lordo IBC ceduto, non modello cauzionale. Retail benchmark usa quota prudenziale di materiali logistici per L, ma contabilizzare colli reali non pallet inesistenti. Trasporto compratore come baseline; se venditore paga, sottrarre costo effettivo. Commissioni solo se maturate, non sommare più commissioni sullo stesso evento. Preparazione e-commerce Basic: .50€/L come proxy 2.50€/ordine su 5L, costo effettivo ordine nel motore.

Prezzo riferimento: `Cref=((sum(volume_share*P90_cultivar)*M_Q(Qblend))+.03)/.998+BOMref+processo+prep`; `Pcons=Cref/(1-mref-commissione)`. Costo effettivo analogo ma con costo storico ingredienti e imballaggio acquistato effettivo. Non usare il costo storico per aumentare Pcons. P90 sono i seed v3.5.6, non prezzi di vendita garantiti; al live usare riferimento di mercato normalizzato a Q90, non prezzo già moltiplicato per Q. Margine=prezzo*(1-commissione)-costo_effettivo; margine percentuale sul ricavo. Prezzo libero, conferma quote, prezzo accettato congelato. Prezzo di pareggio = costo_effettivo/(1-commissione). Se non esiste segmento con margine positivo atteso, indicare prodotto non competitivo, nessun minimo di vendita NPC.

Benchmark uniformi per confronto diagnostico (non ricalibrare i mono con queste formule nel seed):

| Canale | scala WTP | commissione | margine riferimento | prep €/L |
|---|---:|---:|---:|---:|
| Diretta |1|0|.4832|0|
| E-commerce |.95|.018|.3911|.5|
| HoReCa |.65|.025|.2107|0|
| GDO privata |.55|.015|.08|0|
| Distribuzione privata |.5445|.02|.0663|0|

I coefficienti marginalità riprendono le mediane listino packaging del capitolo 9; i listini mono precedenti restano. Non moltiplicare nuovamente Pcons per scala WTP (scala solo capacità di spesa). IBC privato non è retail; compatibilità B2B in base al canale effettivo. Private label proprietario non attivato nel prototipo: trattare eventuale contratto privato di ricetta come decisione separata, non consentire commesse consortili.

Profili sensoriali target (F,A,P): delicato (5.5,2,2.5), equilibrato (6.5,4.5,5), intenso (7.5,7.5,8). Fit per profilo = exp(-.08*media dei quadrati delle tre distanze). Fit per segmento = media ponderata sulle preferenze. Non usare fit per modificare Q, non ripetere lo stesso fattore nel volume e nella probabilità di ordine.

| Segmento | Q min | rep min | brand min | quote gusti D/E/I | WTP retail base €/L |
|---|---:|---:|---:|---|---:|
| Economy |60|40|0|.60/.35/.05|8|
| Standard |70|50|0|.40/.45/.15|11|
| Premium |85|65|30|.25/.45/.30|15|
| Luxury |95|85|65|.20/.40/.40|21|

Premium/Luxury richiedono anche EVO. Quote pubblico diagnostico individuale Economy35%, Standard40%, Premium20%, Luxury5%, non pool aggiuntivi per SKU. Questi sono nuovi valori sintetici, non stime di mercato reali. `WTPmedian = WTPbase * scalaCanale * (.8+.002*brand+.002*rep) * clamp(.85+.003*(Q-75),.7,1.15)`. `Pr(WTP>=price)=1/(1+(price/WTPmedian)^6)`. Score = idoneità * fit * probabilità WTP. Nessuna seconda curva prezzo legacy applicata nello stesso evento blend. WTP mediana: 50% di accettazione condizionale al prezzo prima del fit, non garanzia d'ordine. Fascia 75%–25% disponibilità: mediana×[3^(-1/6),3^(1/6)] (solo distribuzione ipotetica). Il brand e la reputazione influenzano disponibilità a pagare; rep entra inoltre nella fiducia di conversione già prevista, non aggiungere ulteriori premi arbitrari.

Preview: proporre Pcons e, per ogni segmento idoneo, simulare prezzo alternativo su griglia 70–130% del Pcons con passo 5% massimizzando margine atteso per prospect (fit × WTP × margine unitario × paniere acquistabile). Mostrare break-even, range WTP, margine al prezzo scelto e avviso se sopra WTP o negativo. Segmento più compatibile = max score al prezzo scelto, non fascia più costosa automaticamente. Segnalare segmento con margine atteso positivo separatamente. La griglia è strumento di previsione, non limite sui prezzi del player. Non moltiplicare la domanda quando il giocatore crea più ricette; confronto one-of-many nello stesso bacino, scelta del cliente tra referenze attive compatibili. Il miglior blend può superare il migliore mono: non introdurre bonus o penalità fittizi per uguagliarli; vincoli di input, costo, prezzo, domanda, scorte e capacità determinano il vantaggio.

### Marketing individuale

Social .35€/click e 2.5% conversione base, Search .65€/click e 5% (v3.5.12), Search sottinsieme deterministico 25% del pubblico Social (v3.5.14), nessun termine concorrenza degli altri player. Pool diagnostico 100k prospect totali aziendali, Premium 20k e Search Premium 5k. In live pool persistente per azienda, segmento/geografia con deduplica fra canali e referenze; non creare nuovi prospect da una nuova ricetta. Non imporre dimensioni di pool diagnostiche come tetto universale in assenza di calibrazione delle infrastrutture. CPC marginale `cpc0*(1+2*x^1.5)/(1+.004*A)` con x=frazione audience raggiunta; includere geoFactor e riduzione traffico R&D ove applicabili una sola volta secondo v3.5.12. Costo cumulativo integrato per audience N: `N*cpc0/(1+.004*A)*(x+.8*x^2.5)`. Sottrarre costo già maturato se campagna continua, non resettare saturazione per SKU. Spesa non supera budget; audience unica residua, residuo non speso rilasciato. No conversioni senza catalogo attivo, no ricavi senza consegna; non rimborsare traffico già acquistato solo perché stock insufficiente.

Conversione = base*(.5+rep/100)*score*(1+bonusCM)*(1+bonusCMO), bonus congiunti max+65% relativo e probabilità clamp [0,1]; score comprende qualità/eligibilità, gusto e prezzo, non riapplicarli. Campagne di categoria/catalogo scelgono fra referenze attive eleggibili (un NPC, un primo acquisto, ID attribuzione unico), non creare un ordine per ogni blend promosso. Rete commerciale indipendente dagli altri player. Prodotti esauriti possono generare ordini solo secondo scadenze/capacità e politica v3.5.17; nessuna conversione pagante o ricavo fino a soddisfacimento. Acquisizione idempotente, stock riservato in transazione; evitare duplicazione Social/Search o job ripetuti. `crm_reference.py` prova in memoria su acquisti retail; non è il CRM di produzione. Persistenza reale e rinnovi/riattivazione sono integrazione backend richiesta. Retention basata su soddisfazione esistente, non su prezzo o fit applicati più volte. Clienti persistenti ordinano solo prodotti attivi. LTV contributivo su coorti, incassi reali, costo di marketing attribuito una volta.

Diagnostica retail: AOV budget cap 65€ Social, 85€ Search; max 8L per ordine in test; confezioni intere 1L, stock primo ordine 10k L, un ordine/annata per cliente, retention .85, attualizzazione 15%, 5 annate, stock futuro assunto disponibile, niente costi fissi o imposte. Questi AOV e volumi non diventano ordini garantiti. `campagne_pool.csv` è l'output autorevole per questa verifica (il precedente `campagne.csv` è confronto esplorativo su pool non segmentato). CAC=spesa/nuovi clienti con primo ordine evaso, ROAS=ricavi/spesa, VAN=PV margini incrementali−spesa. In live utilizzare righe ordini, budget e fulfillment reali, non AOV inventato come ricavo. Lead B2B: base €20 e 8% conversione, due annate; non usare retail CPA per grandi commesse. HoReCa test 500 lead potenziali e 1 pallet/cliente; GDO privata 200 lead e 20 pallet/cliente (12k L), compatibili con fabbisogno professionale ipotizzato. Nuova calibrazione proposta GDO privata: CPL100€/prospect specializzato e conversione base2%, prerequisiti Key Account/certificazioni/capacità; non erogare contratti automaticamente dalle campagne. Verificare ciclo negoziazione e pipeline effettivi, non applicare per gare pubbliche o per tutti i B2B. `campagne_b2b.csv` confronta base/legacy/calibrata, volumi ipotetici, ordini attesi (non clienti frazionari in produzione). Per HoReCa misto delegare al validatore pallet esistente: 480 kg netti per pallet e occupazione≤1; per gli altri B2B omogenei per referenza, multipli completi; IBC unità autonome. Non gonfiare consumi cliente per soddisfare minimo, nessun arrotondamento verso l'alto del fabbisogno.

### UX laboratorio

Singola schermata: titolo ricetta, selettore 2/3 oli dal magazzino, dropdown lotti/cultivar distinti con costo e disponibilità, percentuali positive intere (ultimo valore residuo), composizione grafica. Non consentire 4° ingrediente o input blend. Modifica percentuali ricalcola live senza consumo stock. Nel pannello inferiore integrato e sempre visibile durante scroll:
1. Scheda tecnica: Q, classe, acidità, PV, polifenoli, oleico/linoleico/palmitico/altri, K232/K270/ΔK e difetti espandibili, stabilità e scadenza; grafico F/A/P e profilo delicato/equilibrato/intenso, senza confondere gusto e qualità.
2. Scheda economica: costo materia prima effettivo, mix/perdite, confezione, lavorazione, preparazione/trasporto ove applicabili; costo netto €/L, prezzo riferimento, prezzo scelto, break-even, margine €/L e %, costo per confezione/pallet. Separare costo contabile e valore opportunità quando necessario, non sommarli.
3. Scheda clientela: Economy/Standard/Premium/Luxury, requisiti soddisfatti/mancanti, fit, range WTP, compatibilità, previsione contributiva, canale suggerito; brand/reputazione letti dal backend (nessuno slider per modificarli nel gioco). Dati illustrativi della demo precedente non sono valori autoritativi. Budget campagne e stime nel flusso commerciale successivo.
4. Quantità producibile, deficit per lotto, serbatoio e tempo; bottone Salva ricetta (gratuito), Produci (preventivo + autorizzazione + prenotazione atomica), Aggiungi al catalogo (referenza/qualità minima/formati/prezzo/canale). Ricetta salvabile anche senza stock sufficiente; nessuna produzione o vendita automatica. Se gli input sono non conformi, mostra errore e blocca produzione, non nascondere la ragione.

Fasi e UI non richiedono laboratorio fisico acquistabile, minigiochi, nuovo personale o analisi manuale obbligatoria. Il lotto riceve analisi automaticamente a produzione/conservazione. I dettagli sono drill-down; una sola conferma per processo autorizzato. Offrire stessa scheda per oli mono, senza selettore ricetta. Utilizzare asset packaging esistenti; etichetta personalizzata è attributo grafico, non SKU fisico nuovo.

FR acquisto solo olio senza crivellatura. Filtro integrato opzionale B .04€/L (benchmark di calibrazione), non sommare altra tariffa filtro. Olio mono consentito: Nocellara, Coratina, Leccino, Picual, Arbequina, Hojiblanca, Koroneiki, Tsounati; le altre quattro solo in blend conforme. Q agricola è potenziale, Q finale calcolata dalla chimica, non si applica doppio decadimento. Nessun deposito fresco refrigerato; k freddo solo tratta refrigerata effettiva. Nessun aumento fittizio di Q per brand o operazione; blend può avere Q ricalcolata diversa dalla media, non eludere classe peggiore.

## 9. Packaging, listini e preventivo

| Alias | Formato | Netto | Prezzo unitario | Unità/pallet | Cartoni/pallet |
|---|---|---:|---:|---:|---:|
|PK01|Olive 500g|.5kg|.70|960|80|
|PK02|Olive 1kg|1kg|.95|600|100|
|PK03|Secchiello|10kg|3.20|60|0|
|PK04|Fusto|150kg|35|autonomo|0|
|PK05|Olio 500ml|.5L|.35|1200|100|
|PK06|Olio 1L|1L|.55|600|100|
|PK07|Latta|5L|2.50|160|40|
|PK08|IBC|1000L|150|autonomo|0|
|PK09|Patè|.18kg|.50|2880|240|
|PK10|Patè|1kg|.95|600|100|
Prezzi ipotizzati per confezione completa compatibile (chiusura ed etichetta ordinaria incluse; verificare registry/BOM prima di produrre il seed). Cartone .20 e pallet 5 per unità acquistata, una sola volta. Per full pallet, BOM = prezzo confezione × (1−sconto)/netto + (cartoni×.20+5)/netto_pallet. Per retail/colli usare effettive confezioni e colli; il benchmark conserva quota cartone/pallet per prudenza, non contabilizzare pallet inesistenti. Sconti volume 1k/5k/10k/25k/50k/100k/250k/500k = 0/5/10/15/20/25/30/35%, interpolazione già prevista; per SKU e ordine di acquisto effettivo, non numero di confezioni vendute; nessuno sconto automatico. Fattori fornitore e trasporto approvvigionamento effettivi, non inclusi nel benchmark; non applicare curva packaging consumabile ai fusti/IBC prima di calibrazione. `packaging.csv` colonne sconto contenitori solo aritmetica teorica, non regola di acquisto.

Usare costi per quantità di v356 (M IM .12/L, CF .15/kg, ST .24/kg); non sommare vecchie tariffe di servizio v355. Per simulazione prudenziale, costo processo = costo M / min(1,netto_confezione); capacità = capacità nominale × min(1,netto_confezione). È una proposta che assume costo interamente proporzionale al tempo, non una misura industriale; in seguito separare costi a tempo e costi a quantità se necessari. ST 2h a ciclo, payload e tempi discreti rispettati, solo PK01/PK02. Taglie S/L/XL usano costi e portate propri, senza riapplicare fattori già inclusi. No doppia pastorizzazione/sterilizzazione. Ingredienti e perdite precedenti incorporati nel prezzo di trasferimento semilavorato; contabilità effettiva usa costo storico, preventivo marginale usa anche costo opportunità, non contabilizzare entrambi.

Benchmark M, qualità di riferimento, sconto confezioni 20% per B2B (50.000 unità acquistate per SKU), zero per retail. Trasporto cliente a carico compratore come baseline v355; se venditore paga sottrarre tariffa effettiva, non proxy. Commissione GDO 1.5%, distributore 2%, PL 3%, HoReCa 2.5% solo se agente impiegato (benchmark); e-commerce 1.8% più 2.50 €/ordine Basic su paniere illustrativo 5 kg/L netti (= .50 €/kg o L in modello a singola referenza), spedizione separata. Diretta zero commissione nel benchmark; costi fissi punto vendita, campagne, gestione e resi non inclusi. Costi commerciali proxy v356 e v3514 rimossi, non sommati.

C = input + processo + BOM + preparazione se applicabile. Margine contributivo = P×(1−commissione)−C; margine % su ricavi. Base GDO 1kg/1L = max(arrotonda_cent_up(vecchio GDO), arrotonda_cent_up(C_ref/(1−.015−.08))). Per altro formato GDO equivalente = ceil_cent(max(base+(processo+BOM−processo_ref−BOM_ref)/(1−.015),C/(1−.015−.08))). Per PK03 equivalente esclusivamente tecnico di confronto; non attivare GDO 10kg. Prezzo distributore/PL = min(ceil_cent(C/(1−p−.08)),floor_cent(.99×GDO_equiv)); se margine <5% quotazione speciale non standard, proposta prezzo minimo economico ceil_cent(C/(1−p−.05)). Prezzi liberi, mai garantiti o rigenerati a ogni costo. HoReCa benchmark conservativo coeff .65/.55 (hotel), gastronomia/ristorante .70/.55 e .68/.55 restano opzioni di calibrazione; diretta 1/.55, ecommerce .95/.55. Questi sono coefficienti iniziali, non domanda osservata. No GDO per PK03; PK03 solo professionale nella proposta, non vincolo fisico assoluto; se futuro ordine pickup/ecommerce PK03 autorizzato, prezzo da calibrare. Tutte le altre compatibilità preesistenti restano. Commesse pubbliche solo consorzio; niente gare individuali. Prezzi consortili da offerta effettiva, commissioni consortili e costo conferimento nel preventivo, nessuna duplicazione provvigioni; contributi dopo aggiudicazione; niente listino che garantisce vittoria.

Fusto/IBC ordinabili interi, no misto HoReCa, nessuna geometria pallet. Costo contenitore ceduto imputato una volta; riuso di proprietà con costo per utilizzo stimato (esempio 10 usi, non durata garantita), contabilizzazione effettiva secondo ownership e costo storico, deposito rimborsabile non ricavo, trasporto di ritorno/igienizzazione secondo contratto. `contenitori.csv` mostra prezzo teorico a margine 5/8%, commissione 2%, senza logistica; non sostituisce prezzo sfuso esistente. Per trasporto fusti 4 per equivalente pallet, IBC 1, con tariffa arrotondata a unità logistica (proposta mantiene vecchio riferimento v355); capacità peso lordo e volumetria da validare. Nessuna tariffa implicita un pallet per singolo fusto.

Europallet 120×80 cm, standard convenzionali del gioco. Densità olio 0,916 kg/L. Fusti e IBC esclusi dal calcolo strati; latta 5L resta palletizzata come tabella approvata. Non confondere tanica tecnica con latta commerciale. Fusti/IBC unità autonome per ordini; riconciliare vecchia regola fusti 4/pallet con tariffa trasporto e capacità veicoli prima del live (non imporre automaticamente prezzo di un pallet per fusto).

| Formato | Unità/cartone | Cartoni/strato | Strati | Cartoni/pallet |
|---|---:|---:|---:|---:|
| Olive 500g | 12 | 10 | 8 | 80 |
| Olive 1kg | 6 | 10 | 10 | 100 |
| Secchiello 10kg | — | 12 secchielli | 5 | — |
| Olio 500ml | 12 | 20 | 5 | 100 |
| Olio 1L | 6 | 20 | 5 | 100 |
| Latta 5L | 4 | 10 | 4 | 40 |
| Patè 180g | 12 | 20 | 12 | 240 |
| Patè 1kg | 6 | 10 | 10 | 100 |

Netti olio: 549,6 kg per pallet bottiglie, 732,8 kg latta. I: peso lordo = netto + tara imballi/cartoni/pallet; definire tare e portate prima della verifica fisica. Strati sono convenzioni, non validazione geometrica reale. Cartoni accessori imputati automaticamente 0,20€/cartone (da riconciliare col listino), pallet 5€ se acquistato; evitare doppia imputazione di servizi industriali, componenti inclusi, logistica e contenitori riutilizzati. Fusti/IBC riutilizzabili quando contratto/ownership lo consentono; trasferimento o restituzione espliciti. Conservare distanze e tariffe v3.5.5 per pallet, calcolare spedizione e capacità reali, nessuna microgestione.

Retail artigianale, ritiro aziendale, punto vendita, e-commerce: singole confezioni e colli; disponibili anche a grandi aziende. HoReCa (gastronomie, ristoranti, bar, hotel): pallet misti o omogenei. Grossisti, distributori, GDO, private label, commesse consortili: pallet completi OMOGENEI per singola referenza (non basta sommare quantità di prodotti diversi); fusti/IBC interi come eccezioni autonome. Il generatore ordini professionali usa numero intero di unità logistiche a monte; non arrotondare dopo aver creato domanda arbitraria. Più referenze in un ordine industriale consentite, ciascuna con multiplo valido. Per sfuso e materie prime preservare regole tecniche di trasporto esistenti, non applicare obbligo di confezione retail.
HoReCa misto (B/I): peso minimo netto 480 kg PER PALLET; occupazione = somma(confezioni_i / capacità_pallet_i) <=1 per pallet. Peso netto olio convertito in kg, peso lordo compatibile con mezzo; compatibilità conservazione e scorte. Escludere fusti/IBC dal misto. Esempio: 12+10+8 secchielli 10kg, 30 latte 5L, 60 vasetti patè 1kg =497,4kg, occupazione .7875. Per N pallet verificare ciascuna composizione, non solo media. Generazione automatica del paniere e allocazione, nessun editor geometrico obbligatorio. Un pallet da 479kg non valido, un pallet da 480kg con occupazione >1 non valido. Non aumentare consumi NPC per raggiungere minimo; accumulare fabbisogno solo entro budget, conservabilità e capacità cliente; ridurre frequenza o lasciare cliente non eleggibile al canale professionale. Quantità per cliente v3.5.12 da ricalibrare, non imporre i range ipotetici della chat.
Scorte: sfuso, confezionato, riservato, in transito; disponibilità B2B = floor(confezioni libere / capacità pallet) derivata, non seconda giacenza. Residui retail o completamento futuro. Prenotazione atomica; niente quantità negative. Un solo catalogo logistico condiviso fra produzione, ordini, magazzino, trasporto e consorzi. Numeri interi di unità e Decimal per pesi/importi. Incassi GDO/grandi catene 72h reali dalla partenza, resto regole contrattuali esistenti.

### Listino integrale di riferimento (€/kg o €/L, non €/confezione)

| cultivar | metodo | prodotto | linea | formato | GDO | HoReCa | diretta | distributore | ecommerce | private_label |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Arbequina | IM | olio GDO | IM | PK05 | 6.3 | 7.45 | 11.46 | 6.23 | 10.89 | 6.23 |
| Arbequina | IM | olio GDO | IM | PK06 | 6.03 | 7.13 | 10.97 | 5.96 | 10.42 | 5.96 |
| Arbequina | IM | olio GDO | IM | PK07 | 5.97 | 7.06 | 10.86 | 5.91 | 10.32 | 5.91 |
| Cerignola | CA | affettate GDO | ST | PK01 | 8.15 | 9.64 | 14.82 | 8.06 | 14.08 | 8.06 |
| Cerignola | CA | affettate GDO | ST | PK02 | 7.49 | 8.86 | 13.62 | 7.41 | 12.94 | 7.41 |
| Cerignola | CA | denocciolate GDO | ST | PK01 | 7.66 | 9.06 | 13.93 | 7.58 | 13.24 | 7.58 |
| Cerignola | CA | denocciolate GDO | ST | PK02 | 7.0 | 8.28 | 12.73 | 6.93 | 12.1 | 6.93 |
| Cerignola | CA | intere GDO | ST | PK01 | 6.19 | 7.32 | 11.26 | 6.12 | 10.7 | 6.12 |
| Cerignola | CA | intere GDO | ST | PK02 | 5.52 | 6.53 | 10.04 | 5.46 | 9.54 | 5.46 |
| Cerignola | GR | denocciolate GDO | CF | PK01 | 7.78 | 9.2 | 14.15 | 7.7 | 13.44 | 7.7 |
| Cerignola | GR | denocciolate GDO | CF | PK02 | 7.21 | 8.53 | 13.11 | 7.13 | 12.46 | 7.13 |
| Cerignola | GR | denocciolate GDO | CF | PK03 | — | 7.89 | — | 6.6 | — | 6.6 |
| Cerignola | GR | intere GDO | CF | PK01 | 6.24 | 7.38 | 11.35 | 6.17 | 10.78 | 6.17 |
| Cerignola | GR | intere GDO | CF | PK02 | 5.68 | 6.72 | 10.33 | 5.62 | 9.82 | 5.62 |
| Cerignola | GR | intere GDO | CF | PK03 | — | 6.08 | — | 5.08 | — | 5.08 |
| Cerignola | GR | marinate GDO | CF | PK01 | 6.74 | 7.97 | 12.26 | 6.67 | 11.65 | 6.67 |
| Cerignola | GR | marinate GDO | CF | PK02 | 6.17 | 7.3 | 11.22 | 6.1 | 10.66 | 6.1 |
| Cerignola | GR | marinate GDO | CF | PK03 | — | 6.66 | — | 5.57 | — | 5.57 |
| Cerignola | SV | condite GDO | CF | PK01 | 8.31 | 9.83 | 15.11 | 8.22 | 14.36 | 8.22 |
| Cerignola | SV | condite GDO | CF | PK02 | 7.74 | 9.15 | 14.08 | 7.66 | 13.37 | 7.66 |
| Cerignola | SV | condite GDO | CF | PK03 | — | 8.51 | — | 7.12 | — | 7.12 |
| Cerignola | SV | denocciolate GDO | CF | PK01 | 7.76 | 9.18 | 14.11 | 7.68 | 13.41 | 7.68 |
| Cerignola | SV | denocciolate GDO | CF | PK02 | 7.19 | 8.5 | 13.08 | 7.11 | 12.42 | 7.11 |
| Cerignola | SV | denocciolate GDO | CF | PK03 | — | 7.86 | — | 6.58 | — | 6.58 |
| Cerignola | SV | intere GDO | CF | PK01 | 6.22 | 7.36 | 11.31 | 6.15 | 10.75 | 6.15 |
| Cerignola | SV | intere GDO | CF | PK02 | 5.66 | 6.69 | 10.3 | 5.6 | 9.78 | 5.6 |
| Cerignola | SV | intere GDO | CF | PK03 | — | 6.06 | — | 5.06 | — | 5.06 |
| Cerignola | SV | pate GDO | CF | PK09 | 10.39 | 12.28 | 18.9 | 10.28 | 17.95 | 10.28 |
| Cerignola | SV | pate GDO | CF | PK10 | 7.96 | 9.41 | 14.48 | 7.88 | 13.75 | 7.88 |
| Chalkidiki | GR | denocciolate GDO | CF | PK01 | 6.68 | 7.9 | 12.15 | 6.61 | 11.54 | 6.61 |
| Chalkidiki | GR | denocciolate GDO | CF | PK02 | 6.11 | 7.23 | 11.11 | 6.04 | 10.56 | 6.04 |
| Chalkidiki | GR | denocciolate GDO | CF | PK03 | — | 6.59 | — | 5.51 | — | 5.51 |
| Chalkidiki | GR | intere GDO | CF | PK01 | 5.36 | 6.34 | 9.75 | 5.3 | 9.26 | 5.3 |
| Chalkidiki | GR | intere GDO | CF | PK02 | 4.8 | 5.68 | 8.73 | 4.75 | 8.3 | 4.75 |
| Chalkidiki | GR | intere GDO | CF | PK03 | — | 5.04 | — | 4.21 | — | 4.21 |
| Chalkidiki | GR | marinate GDO | CF | PK01 | 5.83 | 6.89 | 10.6 | 5.77 | 10.07 | 5.77 |
| Chalkidiki | GR | marinate GDO | CF | PK02 | 5.27 | 6.23 | 9.59 | 5.21 | 9.11 | 5.21 |
| Chalkidiki | GR | marinate GDO | CF | PK03 | — | 5.59 | — | 4.68 | — | 4.68 |
| Chalkidiki | SS | intere GDO | CF | PK01 | 6.23 | 7.37 | 11.33 | 6.16 | 10.77 | 6.16 |
| Chalkidiki | SS | intere GDO | CF | PK02 | 5.66 | 6.69 | 10.3 | 5.6 | 9.78 | 5.6 |
| Chalkidiki | SS | intere GDO | CF | PK03 | — | 6.06 | — | 5.06 | — | 5.06 |
| Chalkidiki | SV | condite GDO | CF | PK01 | 7.11 | 8.41 | 12.93 | 7.03 | 12.29 | 7.03 |
| Chalkidiki | SV | condite GDO | CF | PK02 | 6.54 | 7.73 | 11.9 | 6.47 | 11.3 | 6.47 |
| Chalkidiki | SV | condite GDO | CF | PK03 | — | 7.1 | — | 5.94 | — | 5.94 |
| Chalkidiki | SV | denocciolate GDO | CF | PK01 | 6.6 | 7.8 | 12.0 | 6.53 | 11.4 | 6.53 |
| Chalkidiki | SV | denocciolate GDO | CF | PK02 | 6.03 | 7.13 | 10.97 | 5.96 | 10.42 | 5.96 |
| Chalkidiki | SV | denocciolate GDO | CF | PK03 | — | 6.49 | — | 5.43 | — | 5.43 |
| Chalkidiki | SV | intere GDO | CF | PK01 | 5.3 | 6.27 | 9.64 | 5.24 | 9.16 | 5.24 |
| Chalkidiki | SV | intere GDO | CF | PK02 | 4.74 | 5.61 | 8.62 | 4.69 | 8.19 | 4.69 |
| Chalkidiki | SV | intere GDO | CF | PK03 | — | 4.97 | — | 4.15 | — | 4.15 |
| Chalkidiki | SV | pate GDO | CF | PK09 | 9.26 | 10.95 | 16.84 | 9.16 | 16.0 | 9.16 |
| Chalkidiki | SV | pate GDO | CF | PK10 | 6.82 | 8.06 | 12.4 | 6.75 | 11.78 | 6.75 |
| Chalkidiki | SV | ripiene GDO | CF | PK01 | 7.18 | 8.49 | 13.06 | 7.1 | 12.41 | 7.1 |
| Chalkidiki | SV | ripiene GDO | CF | PK02 | 6.62 | 7.83 | 12.04 | 6.55 | 11.44 | 6.55 |
| Chalkidiki | SV | ripiene GDO | CF | PK03 | — | 7.19 | — | 6.01 | — | 6.01 |
| Coratina | IM | olio GDO | IM | PK05 | 6.69 | 7.91 | 12.17 | 6.62 | 11.56 | 6.62 |
| Coratina | IM | olio GDO | IM | PK06 | 6.42 | 7.59 | 11.68 | 6.35 | 11.09 | 6.35 |
| Coratina | IM | olio GDO | IM | PK07 | 6.36 | 7.52 | 11.57 | 6.29 | 10.99 | 6.29 |
| Hojiblanca | CA | affettate GDO | ST | PK01 | 6.45 | 7.63 | 11.73 | 6.38 | 11.15 | 6.38 |
| Hojiblanca | CA | affettate GDO | ST | PK02 | 5.78 | 6.84 | 10.51 | 5.72 | 9.99 | 5.72 |
| Hojiblanca | CA | denocciolate GDO | ST | PK01 | 6.04 | 7.14 | 10.99 | 5.97 | 10.44 | 5.97 |
| Hojiblanca | CA | denocciolate GDO | ST | PK02 | 5.37 | 6.35 | 9.77 | 5.31 | 9.28 | 5.31 |
| Hojiblanca | CA | intere GDO | ST | PK01 | 4.9 | 5.8 | 8.91 | 4.85 | 8.47 | 4.85 |
| Hojiblanca | CA | intere GDO | ST | PK02 | 4.23 | 5.0 | 7.7 | 4.18 | 7.31 | 4.18 |
| Hojiblanca | GR | denocciolate GDO | CF | PK01 | 6.19 | 7.32 | 11.26 | 6.12 | 10.7 | 6.12 |
| Hojiblanca | GR | denocciolate GDO | CF | PK02 | 5.63 | 6.66 | 10.24 | 5.57 | 9.73 | 5.57 |
| Hojiblanca | GR | denocciolate GDO | CF | PK03 | — | 6.02 | — | 5.03 | — | 5.03 |
| Hojiblanca | GR | intere GDO | CF | PK01 | 4.98 | 5.89 | 9.06 | 4.93 | 8.61 | 4.93 |
| Hojiblanca | GR | intere GDO | CF | PK02 | 4.41 | 5.22 | 8.02 | 4.36 | 7.62 | 4.36 |
| Hojiblanca | GR | intere GDO | CF | PK03 | — | 4.58 | — | 3.83 | — | 3.83 |
| Hojiblanca | GR | marinate GDO | CF | PK01 | 5.44 | 6.43 | 9.9 | 5.38 | 9.4 | 5.38 |
| Hojiblanca | GR | marinate GDO | CF | PK02 | 4.87 | 5.76 | 8.86 | 4.82 | 8.42 | 4.82 |
| Hojiblanca | GR | marinate GDO | CF | PK03 | — | 5.12 | — | 4.28 | — | 4.28 |
| Hojiblanca | IM | olio GDO | IM | PK05 | 6.48 | 7.66 | 11.79 | 6.41 | 11.2 | 6.41 |
| Hojiblanca | IM | olio GDO | IM | PK06 | 6.21 | 7.34 | 11.3 | 6.14 | 10.73 | 6.14 |
| Hojiblanca | IM | olio GDO | IM | PK07 | 6.15 | 7.27 | 11.19 | 6.08 | 10.63 | 6.08 |
| Hojiblanca | SV | condite GDO | CF | PK01 | 6.58 | 7.78 | 11.97 | 6.51 | 11.37 | 6.51 |
| Hojiblanca | SV | condite GDO | CF | PK02 | 6.02 | 7.12 | 10.95 | 5.95 | 10.4 | 5.95 |
| Hojiblanca | SV | condite GDO | CF | PK03 | — | 6.48 | — | 5.42 | — | 5.42 |
| Hojiblanca | SV | denocciolate GDO | CF | PK01 | 6.09 | 7.2 | 11.08 | 6.02 | 10.52 | 6.02 |
| Hojiblanca | SV | denocciolate GDO | CF | PK02 | 5.53 | 6.54 | 10.06 | 5.47 | 9.56 | 5.47 |
| Hojiblanca | SV | denocciolate GDO | CF | PK03 | — | 5.9 | — | 4.94 | — | 4.94 |
| Hojiblanca | SV | intere GDO | CF | PK01 | 4.9 | 5.8 | 8.91 | 4.85 | 8.47 | 4.85 |
| Hojiblanca | SV | intere GDO | CF | PK02 | 4.33 | 5.12 | 7.88 | 4.28 | 7.48 | 4.28 |
| Hojiblanca | SV | intere GDO | CF | PK03 | — | 4.48 | — | 3.75 | — | 3.75 |
| Hojiblanca | SV | pate GDO | CF | PK09 | 8.76 | 10.36 | 15.93 | 8.67 | 15.14 | 8.67 |
| Hojiblanca | SV | pate GDO | CF | PK10 | 6.32 | 7.47 | 11.5 | 6.25 | 10.92 | 6.25 |
| Kalamon | GR | denocciolate GDO | CF | PK01 | 7.29 | 8.62 | 13.26 | 7.21 | 12.6 | 7.21 |
| Kalamon | GR | denocciolate GDO | CF | PK02 | 6.73 | 7.96 | 12.24 | 6.66 | 11.63 | 6.66 |
| Kalamon | GR | denocciolate GDO | CF | PK03 | — | 7.32 | — | 6.12 | — | 6.12 |
| Kalamon | GR | intere GDO | CF | PK01 | 5.85 | 6.92 | 10.64 | 5.79 | 10.11 | 5.79 |
| Kalamon | GR | intere GDO | CF | PK02 | 5.29 | 6.26 | 9.62 | 5.23 | 9.14 | 5.23 |
| Kalamon | GR | intere GDO | CF | PK03 | — | 5.62 | — | 4.7 | — | 4.7 |
| Kalamon | GR | marinate GDO | CF | PK01 | 6.34 | 7.5 | 11.53 | 6.27 | 10.96 | 6.27 |
| Kalamon | GR | marinate GDO | CF | PK02 | 5.77 | 6.82 | 10.5 | 5.71 | 9.97 | 5.71 |
| Kalamon | GR | marinate GDO | CF | PK03 | — | 6.19 | — | 5.17 | — | 5.17 |
| Kalamon | SS | intere GDO | CF | PK01 | 6.89 | 8.15 | 12.53 | 6.82 | 11.91 | 6.82 |
| Kalamon | SS | intere GDO | CF | PK02 | 6.33 | 7.49 | 11.51 | 6.26 | 10.94 | 6.26 |
| Kalamon | SS | intere GDO | CF | PK03 | — | 6.85 | — | 5.73 | — | 5.73 |
| Koroneiki | IM | olio GDO | IM | PK05 | 5.94 | 7.02 | 10.8 | 5.88 | 10.26 | 5.88 |
| Koroneiki | IM | olio GDO | IM | PK06 | 5.68 | 6.72 | 10.33 | 5.62 | 9.82 | 5.62 |
| Koroneiki | IM | olio GDO | IM | PK07 | 5.62 | 6.65 | 10.22 | 5.56 | 9.71 | 5.56 |
| Leccino | IM | olio GDO | IM | PK05 | 7.56 | 8.94 | 13.75 | 7.48 | 13.06 | 7.48 |
| Leccino | IM | olio GDO | IM | PK06 | 7.29 | 8.62 | 13.26 | 7.21 | 12.6 | 7.21 |
| Leccino | IM | olio GDO | IM | PK07 | 7.23 | 8.55 | 13.15 | 7.15 | 12.49 | 7.15 |
| Manzanilla | CA | affettate GDO | ST | PK01 | 6.49 | 7.67 | 11.8 | 6.42 | 11.21 | 6.42 |
| Manzanilla | CA | affettate GDO | ST | PK02 | 5.82 | 6.88 | 10.59 | 5.76 | 10.06 | 5.76 |
| Manzanilla | CA | denocciolate GDO | ST | PK01 | 6.08 | 7.19 | 11.06 | 6.01 | 10.51 | 6.01 |
| Manzanilla | CA | denocciolate GDO | ST | PK02 | 5.41 | 6.4 | 9.84 | 5.35 | 9.35 | 5.35 |
| Manzanilla | CA | intere GDO | ST | PK01 | 4.93 | 5.83 | 8.97 | 4.88 | 8.52 | 4.88 |
| Manzanilla | CA | intere GDO | ST | PK02 | 4.26 | 5.04 | 7.75 | 4.21 | 7.36 | 4.21 |
| Manzanilla | GR | denocciolate GDO | CF | PK01 | 6.23 | 7.37 | 11.33 | 6.16 | 10.77 | 6.16 |
| Manzanilla | GR | denocciolate GDO | CF | PK02 | 5.66 | 6.69 | 10.3 | 5.6 | 9.78 | 5.6 |
| Manzanilla | GR | denocciolate GDO | CF | PK03 | — | 6.06 | — | 5.06 | — | 5.06 |
| Manzanilla | GR | intere GDO | CF | PK01 | 5.01 | 5.93 | 9.11 | 4.95 | 8.66 | 4.95 |
| Manzanilla | GR | intere GDO | CF | PK02 | 4.44 | 5.25 | 8.08 | 4.39 | 7.67 | 4.39 |
| Manzanilla | GR | intere GDO | CF | PK03 | — | 4.61 | — | 3.86 | — | 3.86 |
| Manzanilla | GR | marinate GDO | CF | PK01 | 5.47 | 6.47 | 9.95 | 5.41 | 9.45 | 5.41 |
| Manzanilla | GR | marinate GDO | CF | PK02 | 4.9 | 5.8 | 8.91 | 4.85 | 8.47 | 4.85 |
| Manzanilla | GR | marinate GDO | CF | PK03 | — | 5.16 | — | 4.31 | — | 4.31 |
| Manzanilla | SV | condite GDO | CF | PK01 | 6.62 | 7.83 | 12.04 | 6.55 | 11.44 | 6.55 |
| Manzanilla | SV | condite GDO | CF | PK02 | 6.06 | 7.17 | 11.02 | 5.99 | 10.47 | 5.99 |
| Manzanilla | SV | condite GDO | CF | PK03 | — | 6.53 | — | 5.46 | — | 5.46 |
| Manzanilla | SV | denocciolate GDO | CF | PK01 | 6.13 | 7.25 | 11.15 | 6.06 | 10.59 | 6.06 |
| Manzanilla | SV | denocciolate GDO | CF | PK02 | 5.57 | 6.59 | 10.13 | 5.51 | 9.63 | 5.51 |
| Manzanilla | SV | denocciolate GDO | CF | PK03 | — | 5.95 | — | 4.97 | — | 4.97 |
| Manzanilla | SV | intere GDO | CF | PK01 | 4.93 | 5.83 | 8.97 | 4.88 | 8.52 | 4.88 |
| Manzanilla | SV | intere GDO | CF | PK02 | 4.36 | 5.16 | 7.93 | 4.31 | 7.54 | 4.31 |
| Manzanilla | SV | intere GDO | CF | PK03 | — | 4.52 | — | 3.78 | — | 3.78 |
| Manzanilla | SV | pate GDO | CF | PK09 | 8.8 | 10.4 | 16.0 | 8.71 | 15.2 | 8.71 |
| Manzanilla | SV | pate GDO | CF | PK10 | 6.36 | 7.52 | 11.57 | 6.29 | 10.99 | 6.29 |
| Manzanilla | SV | ripiene GDO | CF | PK01 | 6.76 | 7.99 | 12.3 | 6.69 | 11.68 | 6.69 |
| Manzanilla | SV | ripiene GDO | CF | PK02 | 6.19 | 7.32 | 11.26 | 6.12 | 10.7 | 6.12 |
| Manzanilla | SV | ripiene GDO | CF | PK03 | — | 6.68 | — | 5.59 | — | 5.59 |
| Nocellara | DO | intere GDO | CF | PK01 | 5.45 | 6.45 | 9.91 | 5.39 | 9.42 | 5.39 |
| Nocellara | DO | intere GDO | CF | PK02 | 4.88 | 5.77 | 8.88 | 4.83 | 8.43 | 4.83 |
| Nocellara | DO | intere GDO | CF | PK03 | — | 5.13 | — | 4.29 | — | 4.29 |
| Nocellara | DO | schiacciate GDO | CF | PK01 | 5.83 | 6.89 | 10.6 | 5.77 | 10.07 | 5.77 |
| Nocellara | DO | schiacciate GDO | CF | PK02 | 5.26 | 6.22 | 9.57 | 5.2 | 9.09 | 5.2 |
| Nocellara | DO | schiacciate GDO | CF | PK03 | — | 5.58 | — | 4.67 | — | 4.67 |
| Nocellara | GR | denocciolate GDO | CF | PK01 | 7.28 | 8.61 | 13.24 | 7.2 | 12.58 | 7.2 |
| Nocellara | GR | denocciolate GDO | CF | PK02 | 6.72 | 7.95 | 12.22 | 6.65 | 11.61 | 6.65 |
| Nocellara | GR | denocciolate GDO | CF | PK03 | — | 7.31 | — | 6.11 | — | 6.11 |
| Nocellara | GR | intere GDO | CF | PK01 | 5.85 | 6.92 | 10.64 | 5.79 | 10.11 | 5.79 |
| Nocellara | GR | intere GDO | CF | PK02 | 5.28 | 6.24 | 9.6 | 5.22 | 9.12 | 5.22 |
| Nocellara | GR | intere GDO | CF | PK03 | — | 5.61 | — | 4.69 | — | 4.69 |
| Nocellara | GR | marinate GDO | CF | PK01 | 6.33 | 7.49 | 11.51 | 6.26 | 10.94 | 6.26 |
| Nocellara | GR | marinate GDO | CF | PK02 | 5.77 | 6.82 | 10.5 | 5.71 | 9.97 | 5.71 |
| Nocellara | GR | marinate GDO | CF | PK03 | — | 6.19 | — | 5.17 | — | 5.17 |
| Nocellara | IM | olio GDO | IM | PK05 | 11.56 | 13.67 | 21.02 | 11.44 | 19.97 | 11.44 |
| Nocellara | IM | olio GDO | IM | PK06 | 11.29 | 13.35 | 20.53 | 11.17 | 19.51 | 11.17 |
| Nocellara | IM | olio GDO | IM | PK07 | 11.23 | 13.28 | 20.42 | 11.11 | 19.4 | 11.11 |
| Nocellara | SS | intere GDO | CF | PK01 | 6.89 | 8.15 | 12.53 | 6.82 | 11.91 | 6.82 |
| Nocellara | SS | intere GDO | CF | PK02 | 6.32 | 7.47 | 11.5 | 6.25 | 10.92 | 6.25 |
| Nocellara | SS | intere GDO | CF | PK03 | — | 6.84 | — | 5.72 | — | 5.72 |
| Nocellara | SV | condite GDO | CF | PK01 | 7.77 | 9.19 | 14.13 | 7.69 | 13.43 | 7.69 |
| Nocellara | SV | condite GDO | CF | PK02 | 7.2 | 8.51 | 13.1 | 7.12 | 12.44 | 7.12 |
| Nocellara | SV | condite GDO | CF | PK03 | — | 7.88 | — | 6.59 | — | 6.59 |
| Nocellara | SV | denocciolate GDO | CF | PK01 | 7.24 | 8.56 | 13.17 | 7.16 | 12.51 | 7.16 |
| Nocellara | SV | denocciolate GDO | CF | PK02 | 6.67 | 7.89 | 12.13 | 6.6 | 11.53 | 6.6 |
| Nocellara | SV | denocciolate GDO | CF | PK03 | — | 7.25 | — | 6.06 | — | 6.06 |
| Nocellara | SV | intere GDO | CF | PK01 | 5.81 | 6.87 | 10.57 | 5.75 | 10.04 | 5.75 |
| Nocellara | SV | intere GDO | CF | PK02 | 5.24 | 6.2 | 9.53 | 5.18 | 9.06 | 5.18 |
| Nocellara | SV | intere GDO | CF | PK03 | — | 5.56 | — | 4.65 | — | 4.65 |
| Nocellara | SV | pate GDO | CF | PK09 | 9.88 | 11.68 | 17.97 | 9.78 | 17.07 | 9.78 |
| Nocellara | SV | pate GDO | CF | PK10 | 7.45 | 8.81 | 13.55 | 7.37 | 12.87 | 7.37 |
| Picual | IM | olio GDO | IM | PK05 | 5.48 | 6.48 | 9.97 | 5.42 | 9.47 | 5.42 |
| Picual | IM | olio GDO | IM | PK06 | 5.22 | 6.17 | 9.5 | 5.16 | 9.02 | 5.16 |
| Picual | IM | olio GDO | IM | PK07 | 5.16 | 6.1 | 9.39 | 5.1 | 8.92 | 5.1 |
| Tsounati | IM | olio GDO | IM | PK05 | 6.51 | 7.7 | 11.84 | 6.44 | 11.25 | 6.44 |
| Tsounati | IM | olio GDO | IM | PK06 | 6.25 | 7.39 | 11.37 | 6.18 | 10.8 | 6.18 |
| Tsounati | IM | olio GDO | IM | PK07 | 6.19 | 7.32 | 11.26 | 6.12 | 10.7 | 6.12 |

Prezzi benchmark, non automatici. Per ottenere prezzo unitario moltiplicare per netto formato. Righe prive di canale non autorizzano vendita standard in quel canale. I costi storici dei semilavorati non sono il prezzo sfuso. Vedi audit per ribilanciamento preventivo a sconto reale.

## 10. Approvvigionamento agricolo, credito e inventario

La politica di acquisto è quella del capitolo 6: solo categorie compatibili con impianti, coda automatica e nessuna conferma per carico.

- Eliminare acquisto all’albero, diritti su biomassa futura, acquisto per calibro e ritiro presso azienda agricola. Il giocatore convoca dalla propria rosa di agricoltori, sceglie **mensa, olio oppure entrambe**, non singoli calibri e non frazioni arbitrarie della categoria.
- Gli agricoltori raccolgono e consegnano in stabilimento il sabato. Conferimento locale esterno .005 €/kg, 5min, costo a carico compratore; raccolta propria locale gratuita 1min. Non sommare altre tariffe per la medesima tratta. La crivellatura avviene sempre in azienda industriale, mai presso l’agricoltore. Le olive esclusivamente da olio non richiedono crivellatura; quelle miste da classificare sì.
- Un agricoltore può avere al massimo un acquirente per categoria per annata, quindi massimo due distinti acquirenti; se uno compra entrambe, è l’unico. Il compratore di mensa acquista tutti i calibri idonei, non il sottocrivello al prezzo mensa. Il sottocrivello e i frutti sani non idonei mensa confluiscono nella categoria olio. Se non acquistati, rimangono del fornitore e possono essere conferiti a un secondo acquirente. Un compratore può destinare alla molitura anche la categoria mensa pagata come tale, senza riclassificare retroattivamente il prezzo.
- Quotazione base per cultivar/destinazione congelata alla conferma; fattura finale per kg accettato e qualità rilevata alla classificazione secondo curva fresco qui sotto. Nessun moltiplicatore di calibro fresco. Scarti non conformi non acquistabili. Preventivo con intervalli, riserva massimale prudenziale inclusi possibili premi; variazione oltre massimale richiede soluzione esplicita, non selezione arbitraria dei kg.
- Il giocatore paga un anticipo il sabato e salda mercoledì o giovedì successivi, eventualmente paga subito. Pagamenti automatici anche offline. Il credito non è riservato al Premium.

| Condizione | Anticipo | Saldo |
|---|---:|---|
| Immediata | 100% | sabato |
| Ordinaria | 50% | mercoledì |
| Estesa | 30% | giovedì |
| Consolidata | 20% | giovedì |

Proposta: affidabilità commerciale distinta da rating bancario e brand, iniziale 65/100. Fasce 0–39: anticipo minimo 100%; 40–59: 70%; 60–74: 50%; 75–89: 30%; 90–100: 20%. Il singolo NPC può chiedere condizioni più prudenti; 70% con saldo mercoledì è baseline da testare. Nessun interesse ordinario. Plafond credito aggregato basato su patrimonio, liquidità, storico volumi, reputazione e debiti aperti; coefficienti non definitivi. Per prototipo testare cap su patrimonio netto positivo e capacità di incasso prudenziale, esplicitare parametri in catalogo, niente credito illimitato. Riservare anche esposizione delle convocazioni non ancora fatturate. Saldi automatici con timestamp UTC derivato dall’epoch del mondo: sabato di consegna → mercoledì +4 giorni o giovedì +5 giorni (annata successiva nel ciclo settimanale); orario configurabile, non ricavato da timezone browser. Anticipo al completamento accettazione sabato, eventuale ritardo di classificazione non anticipa trasferimento proprietà e non cancella scadenza; gestire eccezione esplicita. Idempotenza per consegna/fattura/rata. Nessun doppio pagamento al riavvio.

Ledger: fattura 100.000, anticipo 30.000: Dare magazzino 100.000, Avere cassa 30.000, Avere debiti commerciali 70.000. Saldo: Dare debiti 70.000, Avere cassa 70.000. Nessun nuovo costo o ricavo al saldo. Costo storico per categoria e costi di crivellatura attribuiti una sola volta; costo del venduto al realizzo. Stock e commesse non incassate non equivalgono a cassa. Debiti non pagati diventano scaduti, mantengono residuo, riducono affidabilità una sola volta per evento, sospendono nuove dilazioni e possono interrompere relazione; pagamento successivo estingue residuo senza duplicazione. Nessun game over automatico; usare finanza/ristrutturazione esistente. Scadenzario, esposizione, plafond residuo, cash forecast fino a prossimo sabato; alert prima delle scadenze. Incassi eventuali non garantiti.

Politica automatica di acquisto: categorie coerenti con impianti, autorizzazione cumulativa, niente conferme per carico. Proprietà della frazione non acquistata resta al fornitore; per frutti propri fuori calibro, vendere a un compratore effettivo o lavorare FR proprio/contoterzi autorizzato; altrimenti attesa con deterioramento e scadenza. Nessun acquisto garantito. Conferimento locale proprio 1min gratuito, NPC .005€/kg 5min. Massima quantità acquistabile è min tra fondi/credito, capacità per singolo calibro e cultivar, coda entro tempo qualità e disponibilità reale. A: mostrare forecast e mantenere riserva fisica per raccolta propria; non obbligare saturazione nominale. Anticipo non misura solvibilità: coprire saldi prima di autorizzare lotti a credito; incassi non contrattualizzati esclusi. Rientro vuoti automatico giovedì sera, in transito indisponibili, ownership immutabile salvo vendita esplicita, deposito non ricavo. ID singolo evento restituzione. Nessun inventario fusti duplicato dal pallet. Saldi e scadenze server UTC.

### Prezzi fresco e valorizzazione qualità

B: `D(P)=D0*(P/Pbase)^(-epsilon)`, prezzo teorico `P*/Pbase=(D0/O_disponibile)^(1/epsilon)`; smoothing log 65% nuovo/35% precedente, update3h, guardia tecnica .45–2.5× da testare. Elasticità per segmenti storici DOP .35, mono .45, premium mensa .55, blend .70, standard mensa .80, vergine .90, economy GDO1.20, industria alimentare1.40. Non aggiungere vecchi fattori `(D/O)^.65` né shock duplicati. D0 e O devono provenire da pool/stock coerenti con il mercato effettivo (P0), non dal vecchio cap per 1000 player; prezzi congelati a contratto. Nessun prezzo garantito. Prezzo fresco ufficiale per categoria/cultivar/timestamp e qualità, non calibro; prezzi P2P negoziati separati.

`P_final=P_market_locked*F_quality(Q_destination)`; riferimento Q85. Interpolazione lineare esatta ai nodi seguenti (non fasce a gradino):

| Q | F_quality |
|---:|---:|
| 40 | 0,35 |
| 50 | 0,50 |
| 60 | 0,70 |
| 70 | 0,85 |
| 80 | 0,95 |
| 85 | 1,00 |
| 90 | 1,05 |
| 95 | 1,10 |
| 100 | 1,10 |

Q mensa <50 non idonea; Q olio <40 non idonea; non conformità sanitaria sempre esclusa. Usare Q mensa per mensa, Q olio per olio; non media tra assi. Fatturare per sottolotto idoneo, Decimal, non usare media che nasconda non conformità. Applicare una sola volta al fresco; non al prodotto trasformato.


## 11. Mercato, NPC e consorzi

- Ogni azienda ha il proprio bacino NPC finito, persistente, indipendente dagli altri player. Clienti, budget, domanda, reputazione, awareness, campagne, soddisfazione e retention sono aziendali. Nessun furto di clienti o saturazione causata dai concorrenti. Nessun CAC basato sulla quota degli altri giocatori.
- Il mercato globale delle offerte/commesse competitive resta condiviso e finito. Tutte le commesse pubbliche globali sono accessibili esclusivamente ai consorzi, anche per multinazionali. Non confondere GDO/private label privati NPC con gare pubbliche: il canale commerciale non determina da solo l'accesso alla gara. Le offerte globali non pubbliche e gli scambi P2P già previsti rimangono secondo regole esistenti; non trasformarli in aste pubbliche senza approvazione.
- Il membro mantiene la sua attività privata; aderire è facoltativo, non necessario per sviluppare l'azienda. Gli indipendenti possono usare agenti, marketing, e-commerce, vendite B2B e fiere.
- Ledger unico per cliente all'interno dell'azienda; export è geografia, non duplicazione della domanda; niente doppio conteggio distributore/consumatore. CRM e capacità commerciale non dipendono dalla proprietà di impianti. Acquisto merce da altri fornitori consentito con effettiva disponibilità e pagamento.
- Le quantità macro v3.5.8 e la partizione 75/15/10 non possono più fungere da unico tetto per tutte le vendite NPC. Mantenerle come riferimenti diagnostici storici fino a nuova calibrazione: separare domanda privata per azienda, offerte globali, forniture intermedie e produzione fisica. Non moltiplicare automaticamente la domanda globale per numero player né usare domanda privata per ridurre scorte NPC altrui. Definire nuovi budget e flussi di offerta prima della validazione multiplayer. Nessun acquisto garantito o creazione di stock senza contropartita.

R: gara riservata al consorzio; aggiudicazione prima della ripartizione effettiva dei contributi. Membri contribuiscono volontariamente dopo la vittoria, in unità di carico complete per referenza. La community vede l'obiettivo comune, avanzamento, disponibilità mancanti, scadenze e comunicazioni. Nessun premio XP o bonus produttivo artificiale.
I: prima della gara verificare requisiti, capacità realistica e disponibilità aggregata non già impegnata. Eventuali manifestazioni di interesse non equivalgono a conferimenti obbligatori; non richiedere allocazione individuale definitiva prima della vittoria. Gestire esposizioni di offerte simultanee e rischio di mancato completamento con limiti di capacità aggregata e controlli server. Dopo la vittoria: finestra conferimenti, prenotazione atomica del residuo e dello stock, verifica Q/certificazioni/formato, spedizione e accettazione, liquidazione per contributo effettivamente accettato secondo condizioni contrattuali. Nessun doppio conferimento o doppia vendita. Stato separato: dichiarato, riservato, in viaggio, accettato, pagato. Progress bar principale su accettato; mostrare separatamente prenotato. Se insufficiente alla scadenza, applicare condizioni/penali contrattuali, mai generare merce; ripartizione responsabilità e pagamenti parziali da definire prima del live.
Esempio: 200 pallet Nocellara 500g = 96.000 kg; 165 accettati = 79.200 kg, residuo 35 = 16.800 kg. Compenso = quantità accettata × prezzo pattuito meno commissione consortile una sola volta; logistica e penali secondo contratto. Nessun trasferimento gratuito di denaro o tecnologia.
Conservare consorzi distrettuali, max20 membri, regole cultivar/sedi, costi, specialisti, fondatore+CDA+forum della v3.5.5 salvo nuova approvazione. P: semplificare governance ordinaria mediante mandati autorizzati, mantenere voti per decisioni straordinarie; acquisti collettivi, servizi, promozione, commesse come quattro funzioni principali. Non modificare quorum o limiti unilateralmente.

Il giocatore definisce le referenze attive PRIMA della campagna. Può produrle o acquistarle. Una referenza identifica cultivar o blend, metodo, lavorazione, formato, certificazione, qualità minima, prezzo, canali ammessi, stato attivo. Un unico configuratore, niente schede duplicate per variante o asset grafico per combinazione. Distinguere referenza da lotto fisico (Q effettiva, origine, scadenza, quantità).
Campagna di catalogo, categoria o prodotto (I): selezione di referenze compatibili attive, segmento, geografia, budget e durata; acquisizione clienti NPC interessati al catalogo promosso. Il cliente persistente genera ordini ricorrenti esclusivamente su referenze attive compatibili con le sue esigenze. Nessuna richiesta casuale di prodotti estranei al catalogo. Non confondere lead con cliente convertito o ordine con ricavo. Valore acquisizione misurato su coorti, CAC, ROAS effettivo, LTV, retention e margine. Conservare CPC, curva awareness, saturazione personale e Search 25% v3.5.14; eliminare ogni componente concorrenza diretta degli altri player dal CPC privato, ricalibrare il termine se necessario senza inventare nuovo coefficiente. Email/retargeting solo audience eleggibile.
I: prodotto attivo ma esaurito può generare domanda con scadenza compatibile e rischio di mancata evasione; offrire sospensione nuovi ordini/promozione, non cancellare impegni già accettati. Non autorizzare automaticamente acquisti o produzione fuori budget. Se rimosso dal catalogo, niente nuovi ordini; contratti esistenti conservati. Una modifica non deve resettare clienti, retention o storico. Forecast commerciale informa fabbisogno produttivo, non garantisce ricavi.

Mercato secondario P2P: offerte per quantità e qualità, ordine prezzo/tempo, riserva atomica stock/fondi, consegna reale, prezzo libero salvo conferimento NPC ufficiale; escludere auto-trade e wash trade. Fee 0,5% B dove prevista; non applicare doppia fee fondiaria. Nuove ricette non moltiplicano pubblico o budget. Antitrust terreno e acquisti diretti resta. Nessuna disponibilità infinita di merce NPC. Macro storico 2,089 mld L olio, 1,029 mln t mensa, 3,692 mln ha nominali, crescita .3%/annata: solo riferimento scenario, non cap commerciale per azienda, non moltiplicare per utenti. Pool individuale finite persistente; parametri dimensionamento e offerta aggregata P0 non ancora definitivi. Consorzio max20 soci, distretto e cultivar di riferimento. Primo consorzio nel distretto home senza stabilimento; ulteriori con sede industriale operativa in altro distretto e cultivar diversa, max teorico12. Fondatore e CDA, forum decisioni/gare/acquisti/scambio/discussione; B costituzione25k, min3 membri, entrata0–10k, quota annua0–5k, commissione0–5% su conferimenti accettati, votata. Quorum/successione/uscita da definire, tesoreria non prelevabile privatamente. Specialisti storici B: agronomo12k/250ha, fitopatologo15k, tecnologo18k, manutenzione12k, logistica15k, buyer18k, agente15k, export30k, marketing25k per annata; effetti e capacità da calibrare, nessun bonus automatico, acquisti collettivi con pagamento/consegna individuali; gare pubbliche globali solo consorzio; offerte non pubbliche e P2P esistenti. No bonus artificiale e no obbligo di conferire dopo vittoria; penali e pagamenti parziali da decidere prima live.

## 12. Commerciale, brand e CRM

Cliente persistente con ID, paese/mercato, canale, domanda per SKU/segmento, budget annuo, preferenze, storico, soddisfazione, fornitori, quota già impegnata. Un cliente può avere più fornitori, somma allocazioni <= fabbisogno. Non duplicare privato tra online/fisico, distributore a monte e consumatore a valle. Export è geografia, non domanda ulteriore. Mercati individuali a domanda elastica finita, pubblicità sposta quota; ricette nuove sostituiscono quota disponibile. A livello di motore gli ordini e i contratti riservano budget/stock/capacità atomicamente. Conservare domanda per cultivar, qualità e ricetta; no acquirente garantito.

| Cliente | Olio piccolo/medio/grande L/annata | Mensa piccolo/medio/grande kg/annata |
|---|---:|---:|
| Privato | 5/15/30 | 3/10/25 |
| Gastronomia | 100/400/1500 | 200/800/2500 |
| Ristorante | 150/500/1500 | 100/400/1200 |
| Bar | — | 50/200/600 |
| Hotel | 300/1500/5000 | 200/800/3000 |
| Grossista | 5000/25000/150000 | 5000/25000/100000 |
| Distributore | 10000/100000/500000 | 10000/50000/250000 |
| GDO | 20000/100000/500000 | 10000/50000/300000 |
| Private label | 50000/250000/1000000 | 25000/150000/750000 |

Incasso indicativo produttore/retail: diretta 1, ecommerce .95, gastronomia .70, ristorante .68, hotel .65, GDO .55; distributore e PL da listino formato-specifico. Non applicare di nuovo a prezzi v356: se riferimento GDO, eventuale derivazione iniziale Pcanale = PGDO × coeff_canale/.55 (I), soggetta verifica cultivar e domanda. Non includere IVA reale. Prezzo liberamente impostabile nei limiti domanda; margini misurati dopo COGS, imballo, logistica e commissioni.

| Struttura commerciale | CAPEX € | OPEX/annata € | Clienti B2B gestibili | Prospect/annata |
|---|---:|---:|---:|---:|
| Ufficio | 5000 | 1500 | 25 | 50 |
| Agenzia | 25000 | 6000 | 100 | 250 |
| Direzione regionale | 100000 | 25000 | 500 | 1000 |
| Direzione nazionale | 500000 | 100000 | 2500 | 5000 |
| Direzione internazionale | 2500000 | 400000 | 10000 | 20000 |
| Network | 10000000 | 1500000 | 50000 | 100000 |
| Hub globale | 40000000 | 5000000 | 250000 | 500000 |

OPEX include personale base struttura, non agenti/CMO/ads/fiere. Capacità limita nuove acquisizioni, non cancella clienti. Più strutture possibili; non duplicare capacità in upgrade (I: pagare differenza CAPEX base per upgrade singola struttura, nessun rimborso automatico downgrade). Non duplicare costo amministrativo già contabilizzato: distinguere personale operativo commerciale dall'overhead corporate.

### Campagne e acquisizione

| Campagna | Budget minimo € | Annate | Costo unitario base | Conversione base | AOV € |
|---|---:|---:|---|---:|---:|
| Social | 250 | 1 | .35/click | 2,5% | 65 |
| Search | 500 | 1 | .65/click | 5% | 85 |
| Retargeting | 200 | 1 | .25/click | 7% | 90 |
| Email | 100 | 1 | .04/contatto | 4% | 70 |
| Influencer | 1000 | 2 | da calibrare | da calibrare | — |
| Lead B2B | 750 | 2 | 20/lead | 8% | variabile |
| Brand awareness | 1000 | 4 | da calibrare | — | — |
| Sponsorizzazioni | 5000 | 4 | da calibrare | — | — |
| TV | 100000 | 4 | da calibrare | — | — |
| Internazionale | 500000 | 8 | da calibrare | — | — |
| Globale | 5000000 | 12 | da calibrare | — | — |

Selezione prodotto, geografia, canale, pubblico, budget; preventivo con range, non garanzia. Campagne in parallelo ma stesso ledger di contatti. Budget finito prenotato; costo solo per traffico effettivo, resto rilasciato (I). Email e retargeting solo audience eleggibile, no generazione nuovi prospect dal nulla. Per awareness/TV/influencer non inventare CPC/conversioni non definiti: calibrare prima abilitazione live.

CPC Social/Search: usare funzione marginale individuale e integrazione del capitolo 8, senza C cross-player. Search sottoinsieme 25% Social, stessa audience. Geo factor .6/.8/1/1.5/2, Rtraffic da CM solo una volta se abilitato. Campagne non calibrate restano disabilitate; conversioni e cap dal motore individuale. Traffico <= audience unica eleggibile; ordini <= domanda residua e stock/capacità, prezzo e budget cliente. L'AOV è riferimento preventivo, ricavi reali da righe ordine, non denaro creato a ogni conversione. Budget grande non garantisce scaling lineare. Attribution ID unico per cliente/ordine, no ricavi attribuiti due volte; ROAS effettivo ricavi incrementali attribuiti/spesa, ROAS break-even=1/margine contribuzione, CAC=spesa/nuovi clienti effettivi, retention, LTV contributivo scontato e VAN = PV margini incrementali - costi acquisizione/struttura. Email/retargeting misurare incrementalità e non solo ricavi lordi. Esempio: ROAS 3, CM10 traffico -.20 e conversione +.30, CMO World Class +.25 => 6,09375 teorico, non garantito e prima dei costi. Non scontare ulteriormente CAC.

### Brand e reputazione

Awareness per brand e mercato geografico, 0–100; non è reputazione. Curva cumulativa indicativa nazionale: punti 10/20/30/40/50/60/70/80/90/100 corrispondono a 5k/20k/75k/250k/750k/2M/5M/15M/40M/100M € di investimento efficace. Non acquistare direttamente punti; I: usare interpolazione curva costo marginale, campagne convertono spesa efficace in incremento, vendite/passaparola verificati contribuiscono senza doppio conteggio, saturazione del proprio pubblico riduce efficacia. Decadimento 2% relativo/annata se assenza attività; A=90 perde 1,8 punti. Notorietà non trasferita integralmente tra paesi. Identità visiva 1–5k, design packaging 2–10k, rebranding 5–30k; nessun bonus automatico di Q/prezzo. Campagna awareness regionale 2,5–15k, nazionale 15–100k, internazionale 100–500k (range orientativi, non sostituiscono minimi per tipo campagna).

| Posizionamento olio | Q minima | Reputazione minima |
|---|---:|---:|
| Economy | 60 | 40 |
| Standard | 70 | 50 |
| Premium | 85 | 65 |
| Luxury | 95 | 85 |

Soglie brand aggiuntive per blend nel capitolo 8; non ignorarle. Questi sono segmenti commerciali, non classificazione chimica EVO/vergine/lampante. Conservare conformità chimica e vincoli blend; non riclassificare prodotto non conforme con reputazione. Mensa: cultivar/metodo/calibro/Q/certificazioni. Reputazione parte 50, rolling4, pesi Q40/consistenza25/soddisfazione20/puntualità10/tracciabilità5. Soddisfazione cliente Q30/prezzo25/puntualità25/continuità15/servizio5; riacquisto 0–39:10%, 40–59:30%, 60–74:60%, 75–89:85%, 90–100:95%. R&D riduce churn relativo (non aggiunge punti); cap probabilità 100%. Clienti persi tornano nel pool secondo domanda effettiva. Non assegnare reputazione a pagamento.

### Ecommerce e retail

| Digitale | CAPEX € | OPEX/annata € | Ordini/annata | Preparazione €/ordine |
|---|---:|---:|---:|---:|
| Basic | 1500 | 300 | 500 | 2,50 |
| Professional | 7500 | 1200 | 3000 | 2,00 |
| Advanced | 30000 | 4000 | 20000 | 1,50 |
| Enterprise | 120000 | 15000 | 100000 | .90 |
| Marketplace proprietario | 750000 | 80000 | 500000 | .80 |
| Piattaforma internazionale | 4000000 | 350000 | 2000000 | .65 |

Commissione 1,8% sul transato; spedizione separata a carico cliente o venditore. Ordini nuovi e ripetuti consumano la stessa capacità. Marketplace proprietario non abilita automaticamente attività piattaforma per terzi (I: solo vendita propria finché non definita commissione marketplace). Upgrade a differenza CAPEX base proposto. 

| Fisico | CAPEX € | OPEX/annata € | Ordini/annata |
|---|---:|---:|---:|
| Banco | 1500 | 500 | 500 |
| Punto vendita | 10000 | 3500 | 2000 |
| Showroom | 35000 | 12000 | 5000 |
| Negozio monomarca | 80000 | 30000 | 12000 |
| Flagship | 350000 | 100000 | 35000 |

Rete negozi per geografia, domanda condivisa con e-commerce. Nessuna vendita automatica a piena capacità.

### Agenti e fiere

| Agente | Fisso €/annata | Provvigione su incassato | Prospect/annata | Conversione base |
|---|---:|---:|---:|---:|
| Locale | 1000 | 3% | 30 | 15% |
| Regionale | 2500 | 2,5% | 80 | 12% |
| Nazionale | 5000 | 2% | 200 | 10% |
| Export manager | 7500 | 3% | 350 | 8% |
| Key Account GDO | 15000 | 1,5% | 40 | 5% |
| Direttore grandi clienti | 50000 | 1% | 100 | 7% |
| International Key Account | 120000 | 1% | 200 | 8% |

Assunzioni massive 5/10/25/50. Prospect e clienti deduplicati, capacità agente e struttura entrambe vincolanti; una sola commissione attribuita a vendita. CRM: contatto→qualificato→preventivo→trattativa→contratto→evasione→riacquisto; pipeline persistente, niente reroll.

| Fiera | Periodicità annate | Prospect base indicativi | Basic € | Professional € | Premium € | Executive € |
|---|---:|---|---:|---:|---:|---:|
| Regionale | 1 | 10–30 | 750 | 2500 | 5000 | 10000 |
| HoReCa | 2 | 30–80 | 2500 | 7500 | 15000 | 30000 |
| Agroalimentare nazionale | 2 | 60–150 | 5000 | 15000 | 35000 | 75000 |
| Salone EVO | 3 | 40–120 | 5000 | 20000 | 50000 | 100000 |
| Private Label | 3 | 15–50 | 7500 | 25000 | 60000 | 150000 |
| Internazionale | 4 | 100–250 | 10000 | 35000 | 100000 | 250000 |
| Expo globale | 4 (I) | da calibrare | 50000 | 150000 | 500000 | 1500000 |

Stand Basic/Professional/Premium/Executive moltiplicatore prospect 1/2/4/7 e conversione relativa +0/5/10/15%. Range precedente interpretato come base potenziale (I; verificare non sovrastimare stand). Nessun contatto garantito; numero limitato a pool e capacità commerciale. Selezione prodotti, mercati, agenti; contatti nel CRM. Misurare CAC, pipeline, margine, VAN pluriennale. Esempio 15k fiera, 150 contatti, 90 qualificati, 36 preventivi, 18 trattative, 9 clienti, fatturato 180k è solo scenario illustrativo.

### GDO privato

| Cliente | Olio L/annata | Mensa t/annata | Durata annate | Rep minima |
|---|---:|---:|---|---:|
| Locale | 20000 | 10 | 1 | 60 |
| Regionale | 100000 | 50 | 1–3 | 70 |
| Nazionale | 500000 | 300 | 2–5 | 80 |
| Internazionale | 3000000 | 1500 | 3–7 | 85 |
| Globale | 15000000 | 7500 | 5–10 | 90 |
| Centrale acquisti | 50000000 | 25000 | 5–15 | 92 |

Quantità indicative fabbisogno cliente, non garantite per contratto singolo. Suddivisione in lotti, anche consorzi. Requisiti: disponibilità, continuità, Standard GDO, Standard export, tracciabilità e solidità, storico affidabilità (progressivi). Score individuale prezzo40/Q25/rep20/capacità10/solidità5; consorzio prezzo50/Q20/rep20/affidabilità10. Hard requirements prima score. Riservare capacità libera, stock/contratti fornitori reali, non nominale; acquisto da terzi consentito. Le gare pubbliche sono esclusivamente consortili; la tabella riguarda contratti privati e lotti, non gare individuali. Conservare penali e pagamenti 72h da partenza; contratti fissi/indicizzati/misti. Verificare solvibilità con DSCR, capitale circolante e tre annate stress. Private label usa domanda separata come partizione, non volume aggiuntivo.

### Certificazioni

BIO/DOP: mantenere regole v355 (BIO conversione3 annate, trattamenti autorizzati; DOP mono territorio/cultivar, Q90, reputazione >=80, 5 annate produttive, Q ultime3>=90, tracciabilità completa; no IGP). Costi BIO agricola 500+50/ha iniziale, 300+30/ha annuo; DOP agricola 750 e 300+25/ha, industriale 1500 e750. Premi potenziali fresco BIO25/DOP10/combinato30%; sfuso25/20/35%; trasformato30/25/45%; confezionato35/30/50%. Non cumulare premi e non applicare a clienti non interessati. Conservare sospensioni e lineage.

| Certificazione astratta di gioco | Attivazione € | Mantenimento €/annata | Accesso |
|---|---:|---:|---|
| Sicurezza alimentare | 3500 | 1500 | Professionali strutturati |
| Standard GDO | 7500 | 3000 | GDO nazionale |
| Standard export | 15000 | 5000 | Gare internazionali |
| Tracciabilità avanzata | 40000 | 12000 | Gare alta affidabilità |
| Sostenibilità certificata | 75000 | 20000 | Domanda sostenibile |
| Supply chain globale | 250000 | 75000 | Grandi distributori |
| Eccellenza agroalimentare | 1000000 | 250000 | Segmenti esclusivi |

Non equivalenti a certificazioni reali. Nessun sovrapprezzo automatico. I: verificare requisiti oggettivi, non solo pagamento; definire audit/prerequisiti e sospensioni prima live; non imporre certificati non documentati a contratti già attivi.

Nessuna nuova semplificazione delle certificazioni approvata; prerequisiti oggettivi, non acquisto diretto di Q. BIO/DOP lineage. Blend non DOP; BIO solo tutti input conformi. Territorio DOP del catalogo, verifica prima abilitazione.

## 13. Logistica

R: tutti i conferimenti locali entro distretto arrivano ≤5 minuti reali dopo generazione lotto; movimentazione locale propria 1min gratuita. Proposta B conferimento esterno fresco locale 0,005 €/kg, 5min, costo a carico acquirente; sostituisce tabella agricola a raggi chilometrici. Per fresco tra distretti e altre merci usare matrice distanze fissa, deterministica e visibile tra distretti, non coordinate singole proprietà. Tariffe commerciali per pallet v3.5.3 mantenute: fino50km15€/2min;51–150 25€/5min;151–300 40€/10min;301–600 60€/30min;601–1000 85€/1h;1001–1500 110€/2h;1501–2500 150€/4h;oltre2500 200€/6h. Interpolazione prezzo come precedente configurazione ai nodi, tempi per fascia. Distanza intracountry e crosscountry calcolata una sola volta dalla matrice; nessuna distanza inventata a runtime. I generare/validare matrice 48×48 per collegamenti realistici, non disponibile nel vecchio CSV; non sostituire con raggio. Non applicare un secondo trasporto per stessa tratta. Mezzi propri opzionali costo50% tariffa esterna + manutenzione, capacità/ritorno effettivi, overflow NPC se autorizzato.

Pallet e cartoni secondo capitolo 9; fusti4 per equivalente, IBC1, nessun pallet fisico consumato dai contenitori. A: fresco sfuso 480kg equivalente per preventivo interdistrettuale, da validare, nessun cassone. `ceil(qty/cap)` o consolidamento fisico reale; costi e ETA visibili. Refrigerato +30% B, k fresco adeguato se disponibile. Costo consegnato a carico compratore, merce non utilizzabile prima di arrivo. Riserva stock, spazio, fondi, capacità; spedizione e arrivo idempotenti. All'arrivo stock fisico e lineage; partenza ricavi/COGS, incasso immediato per tutti tranne GDO e grandi catene +72h reali dalla partenza. Pagamento logistico a prenotazione/partenza, non dilazione automatica della merce. Conservare credito commerciale fornitori (affidabilità e anticipo 100/70/50/30/20% secondo livelli), saldo nei tempi originali, niente doppia contabilizzazione. Prezzo e deadline congelati quando accettato. Contratti player–player multiannata reali, prezzo fisso/indicizzato/misto, quantità cultivar/Q/formato e tranche, B durate 1/3/5/10, penali parte non consegnata 3% annullamento, 2% ritardo12–24h,5% mancata, GDO fino10%; non cumulative per stesso inadempimento, non conformità rifiutata. Nessun mercato che acquista illimitatamente a prezzo fisso. Conservare commesse personali, CRM, soddisfazione, marketing e fiere del precedente consolidato; cap per fabbisogno cliente/anno e budget individuale, offerte e ordini non duplicati. Controproposta persistente senza reroll, prezzi liberamente riducibili nei prodotti finiti per attrarre domanda residua. Fresh prezzo di mercato/categoria/Q, non selezione opportunistica calibri NPC. Marketing per ampliare rete/geografie, non stampare domanda. B prezzi fornitore locale+15%, regionale base, nazionale−5%, diretto−10%, intl−15% e sconti volume fisici precedenti; nuovi premi durevoli separati.

| Veicolo | CAPEX € | Portata | Vita annate |
|---|---:|---|---:|
|Furgone|25000|1200 kg|10|
|Furgone frigo|38000|1000 kg|10|
|Autocarro leggero|55000|5000 kg|12|
|Autocarro pesante|85000|12000 kg|15|
|Articolato|130000|24000 kg|15|
|Articolato frigo|165000|22000 kg|15|
|Cisterna|150000|25000 L|15|

Proprio 50% tariffa esterna + manutenzione 2,5% base annua; non sommare tariffa km precedente. Verificare peso lordo e compatibilità carico. Matrice 48×48 da produrre e testare, assente dai dati disponibili. Fusti/IBC non misti nel pallet HoReCa.

## 14. Ricerca e sviluppo

Sette aree AG/BI/IN/PR/LG/CM/EN, 10 livelli sequenziali per area; progressi paralleli tra aree secondo slot centro, un progetto per area. Costo e durata comuni, benefici cumulativi per livello (non sommare righe). Nessun fallimento casuale, nessun bonus prima completamento; nessun pay-to-win, nessuna scadenza/rivendita, garanzia bancaria zero, niente finanziamento bancario diretto. Ricerca resta aziendale anche se centro disattivato; tecnologie fisiche richiedono attivazione. I: step annuali, pagamento a inizio step, pausa se insoluto, no duplicazione; nessun beneficio prima di tutti step, tempo e retrofit; costo deducibile nell'annata di pagamento, nessun rimborso.

| Livello | Ricerca € | Durata annate | Cumulato € |
|---:|---:|---:|---:|
|1|5000|1|5000|
|2|20000|2|25000|
|3|75000|3|100000|
|4|250000|4|350000|
|5|750000|6|1100000|
|6|2000000|7|3100000|
|7|5000000|8|8100000|
|8|12000000|8|20100000|
|9|30000000|10|50100000|
|10|75000000|12|125100000|

Totale per area 125,1M e 61 annate =427 giorni; tutte 875,7M esclusi centro/attivazioni. Ultimi livelli volutamente estremamente costosi. Non devono essere tutti convenienti per ogni azienda.

| Centro | CAPEX € | OPEX/annata € | Livello max | Slot |
|---|---:|---:|---:|---:|
| Laboratorio aziendale |15000|3000|2|1|
| Laboratorio professionale |75000|15000|4|2|
| Centro ricerca |500000|60000|6|3|
| Centro avanzato |3000000|250000|8|5|
| Polo internazionale |15000000|1000000|10|7|

Upgrade a differenza CAPEX. Benefici seguenti in percentuali cumulative; colonne riduzione sono magnitudini positive da sottrarre, aumenti espliciti.

### AG — Agronomia
| L | Tecnologia | Riduz. costi controllabili | +capacità raccolta |
|---:|---|---:|---:|
|1|Analisi digitale suolo|1|0|
|2|Concimazione precisione|2|0|
|3|Monitoraggio satellitare|3,5|2|
|4|Pianificazione intelligente|5|4|
|5|Sensori IoT|6,5|6|
|6|Precisione avanzata|8|8|
|7|Meccanizzazione intelligente|9,5|11|
|8|Robotica agricola|11|14|
|9|Flotte autonome|13|17|
|10|Ecosistema autonomo|15|20|

Capacità raccolta non aumenta frutti sugli alberi; riduce tempo e perdite evitabili.

### BI — Biotecnologie
| L | Tecnologia | Riduz. perdite patologie | Riduz. danni clima |
|---:|---|---:|---:|
|1|Diagnostica fitosanitaria|2|0|
|2|Monitoraggio biologico|4|0|
|3|Modelli previsionali|6|1|
|4|Microbiologia suolo|9|2|
|5|Biostimolanti avanzati|12|3|
|6|Difesa biologica integrata|15|5|
|7|Selezione clonale|18|7|
|8|Portinnesti resistenti|22|10|
|9|Biotecnologie molecolari|26|12|
|10|Genomica avanzata|30|15|

Applicare alle perdite, non resa totale. Genetica solo nuovi impianti/reimpianti, no retroattività; compatibilità BIO/DOP obbligatoria. I: distinguere quota bonus genetica da quota gestionale prima live, non applicare intero livello genetico a lotti non aggiornati.

### IN — Industria
| L | Tecnologia | Riduz. costi diretti | +capacità | Riduz. usura | Retrofit incrementale % CAPEX base |
|---:|---|---:|---:|---:|---:|
|1|Monitoraggio processi|1|0|0|0|
|2|Controllo digitale|2|1|1|0|
|3|Sensori industriali|3,5|2|2|0|
|4|Manutenzione predittiva|5|3|5|1|
|5|Automazione|7|5|7|1,5|
|6|Visione artificiale|9|7|10|2|
|7|Ottimizzazione IA|11|9|13|2,5|
|8|Robotica industriale|13|11|17|3|
|9|Digital twin|16|13|21|4|
|10|Fabbrica autonoma|20|15|25|6|

Retrofit per linea, su CAPEX fisico base senza scarsità, cumulato L10=20%. Pagare livelli mancanti per salto, nuove linee con tech installata pagano cumulato; no nuova ricerca. Beneficio solo livello installato, no modifica durata chimica/biologica; capacità batch aumenta solo entro fisica attivata e verifica buffer. Usura ridotta su incremento usura, non azzeramento. 

### PR — Prodotto
| L | Tecnologia | +conservazione | Riduz. perdite qualitative | Sblocco |
|---:|---|---:|---:|---|
|1|Analisi organolettica|0|2|—|
|2|Controllo qualità avanzato|1|4|Degustazione|
|3|Packaging protettivo|3|6|Regalo Premium|
|4|Controllo ossidazione|5|9|Selezioni monovarietali|
|5|Fermentazione controllata|8|12|Ricette gourmet|
|6|Atmosfera protetta|11|15|HoReCa personalizzato|
|7|Materiali intelligenti|14|18|Limited Edition|
|8|Packaging attivo|17|22|Packaging intelligente tracciabile|
|9|Biotecnologie alimentari|21|26|Elevata conservabilità|
|10|Conservazione avanzata|25|30|Collezioni esclusive|

Nessuna nuova linea per ricetta se compatibile; SKU/ingredienti/costo packaging/domanda dedicati da calibrare prima attivazione. No recupero Q persa o proroga lotti scaduti. I: applicare solo a lotti prodotti/conservati con tech effettivamente attiva; rispettare limiti sicurezza alimentare del gioco.

### LG — Logistica
| L | Tecnologia | Riduz. trasporto | Riduz. deterioramento logistico |
|---:|---|---:|---:|
|1|Pianificazione itinerari|1|0|
|2|Tracciamento digitale|2|2|
|3|Ottimizzazione carichi|3,5|4|
|4|WMS|5|6|
|5|Previsione domanda|7|9|
|6|Automazione magazzini|9|12|
|7|Supply chain integrata|11|15|
|8|Logistica predittiva|14|18|
|9|Distribuzione autonoma|17|22|
|10|Rete intelligente globale|20|25|

Non alterare tempi geografici di trasporto; sconto solo costo effettivamente sostenuto.

### CM — Commerciale
| L | Tecnologia | Riduz. costo traffico | +conversione relativa | Riduz. churn relativo |
|---:|---|---:|---:|---:|
|1|CRM digitale|1|0|1|
|2|Segmentazione clienti|2|2|2|
|3|Marketing automation|3,5|4|4|
|4|Business intelligence|5|6|6|
|5|Analisi comportamentale|7|9|9|
|6|Personalizzazione|9|12|12|
|7|Pricing predittivo|11|15|15|
|8|Marketing IA|14|19|20|
|9|Customer intelligence globale|17|24|25|
|10|Ecosistema autonomo|20|30|30|

Riduzione costo traffico prima conversione, NON ulteriore sconto CAC. Retention finale = 1-(1-retention_base)*(1-riduz_churn), esempio .60 con CM10 => .72, non .90. Nessun cliente generato oltre domanda.

### EN — Energia e sostenibilità
| L | Tecnologia | Riduz. costo energia | Riduz. consumi acqua |
|---:|---|---:|---:|
|1|Audit energetico|2|1|
|2|Monitoraggio consumi|4|2|
|3|Irrigazione intelligente|6|5|
|4|Recupero energetico|9|7|
|5|Rinnovabili|12|10|
|6|Gestione energetica avanzata|15|13|
|7|Recupero idrico industriale|19|17|
|8|Microgrid|23|21|
|9|Accumulo avanzato|27|25|
|10|Autosufficienza avanzata|30|30|

Solo componenti energia/acqua, non intero OPEX. Asset attivazione fisica per tecnologie infrastrutturali: prezzi ancora da calibrare; non applicare bonus gratuito in produzione live. Anche AG/BI/PR/LG richiedono attivazioni fisiche dove necessario: definire listino, nessun costo inventato. Valutare VAN marginale per livelli 7–10, con costi centro, retrofit, ritardo e rischio. Esempio IN10 costa75M, risparmio marginale 4% di base industriale; per 15% rendimento semplice occorrono 281,25M di costi eleggibili annui, esclusi altri vantaggi. Fatturati indicativi L1..10 = .1/.25/.75/2.5/10/30/75/200/500/1500 M €, non gating.

Conservare 70 tecnologie, 7×10, benefici e costi v3.5.12. Durate ribilanciate v3.5.14: 1/2/3/4/6/7/8/8/10/12 annate, totale 61 per percorso, costi 5k/20k/75k/250k/750k/2m/5m/12m/30m/75m. Ogni step paga costo totale / numero step, ultima tranche riconcilia centesimi. Nessuna anticipazione che acceleri il tempo. CEO riduce durata non costo, calendario snapshot all'avvio come proposta precedente. Nessun beneficio incrementale finché TUTTI gli step non risultano pagati e tempo di ricerca completato; retrofit se necessario prima dell'effetto operativo. Livello precedente resta attivo. Sospensione per cassa insufficiente, avanzamento conservato; abbandono senza rimborso (I). Nessuna finanza bancaria diretta della ricerca né denaro reale per accelerare.
R: spesa per step pagato integralmente deducibile nell'annata del pagamento, anche se progetto incompleto. Nessuna deduzione su tranche future, nessuna seconda deduzione al completamento, nessun rimborso automatico su perdita. Aliquota uniforme 25% e no IVA V1 dal manuale (baseline), riporto perdite secondo regole fiscali vigenti, non introdurre credito fiscale nuovo. Centri R&D e retrofit fisici ammortizzabili secondo catalogo contabile, nessuna rivalutazione know-how/collaterale. Esempio utile ante R&D 20m, step 6,25m: imponibile 13,75m, imposta 3,4375m, risparmio 1,5625m. P: autorizzazione iniziale calendario tranche con budget e stop cassa; distinguere da pianificazione Premium, non vendere semplicità essenziale. Costi di attivazione fisica ancora da definire, preferire servizio retrofit per asset senza catalogo componenti.

Bonus IN capacità non aumenta volume fisico dei silos o numero cicli: solo portate macchine eleggibili. CFO/CEO non riducono capitale dovuto o costo totale R&D; CEO riduce durata, calendario step da calcolare senza saltare pagamenti.

## 15. Management e amministrazione

Cinque ruoli (CEO, CFO, COO, CMO, CHRO), sei livelli; una posizione per ruolo a livello gruppo (I). Riduzioni applicate soltanto alla quota amministrativa variabile del ruolo; costi fissi e stipendi esclusi. Aliquote marginali su fatturato esterno consolidato: 0–1M .5%, 1–5M 1%, 5–20M 2%, 20–100M 3%, oltre100M 4%. Nuova decisione discussa: base media rolling4; sostituisce conguaglio sul solo fatturato corrente v355. I: usare ultime quattro annate disponibili, includere corrente alla chiusura; preventivo su rolling4 precedente, nessun doppio addebito. Fisso 500 +1500/sede operativa +15000/paese ulteriore; non contare singola linea/lotto come sede. Eliminare ricavi infragruppo. Quote CEO30%, CFO20%, COO25%, CMO15%, CHRO10%. Esempi costo variabile 1M=5k, 5M=45k, 10M=145k, 50M=1.245M, 100M=2.745M, 500M=18.745M, 1md=38.745M, 5md=198.745M.

| Livello | Stipendio €/annata | Sconto bucket | Bonus assunzione € | Contratto annate | Preavviso annate |
|---|---:|---:|---:|---:|---:|
| Junior |15000|10%|2500|4|1|
| Professional |40000|20%|10000|6|1|
| Senior |100000|30%|25000|8|2|
| Executive |250000|40%|75000|10|2|
| Elite |1000000|50%|300000|15|3|
| World Class |4000000|60%|1500000|20|4|

Cinque World Class: 20M/annata, 7,5M assunzione. Indennità uscita anticipata min(25% salari residui, 2 stipendi annui); non duplicare con preavviso: I distinguere uscita ordinaria a scadenza vs anticipata, pagare salario durante preavviso effettivamente lavorato, calcolare residuo dopo preavviso. NPC manager con ruolo, livello, specializzazione, salario, contratto. Nessun bonus durante vacanza se attività congelata; politica contratti vacanza da riconciliare con specifica precedente, non cancellare passività automaticamente.

In tutte le tabelle ordine Junior/Professional/Senior/Executive/Elite/World Class; valori percentuali relativi salvo tassi CFO in punti percentuali. Sconto amministrativo proprio segue §11.

| Livello | CEO: +efficienza altri C-Level (solo bucket) | CEO: riduz. durata R&D | CFO: sconto tasso nuovi debiti (pp) | CFO: riduz. circolante ottimizzabile |
|---|---:|---:|---:|---:|
| Junior |1%|0%|.05|1%|
| Professional |2%|2%|.10|2%|
| Senior |3%|4%|.20|3%|
| Executive |5%|6%|.35|5%|
| Elite |8%|8%|.50|8%|
| World Class |10%|10%|.75|12%|

CEO non genera vendite/produzione. Sconto bucket altri = sconto livello × (1+sinergia CEO), cap 66%; proprio CEO non riceve sinergia. R&D durata in ore = annate×168×(1-scontoCEO), I: fissare bonus all'avvio, no stacking con cambio manager/restart. CFO tasso minimo proposto 1,5%, non aumentare tasso già inferiore (I: max sconto applicabile senza alzare tasso base); solo nuove erogazioni, nessuna modifica contratti esistenti, rating/limiti/garanzie invariati. Circolante: riduce scorte superflue e inefficienze, non saldo crediti, giorni GDO o quantità fisiche richieste. Non attribuire liquidità fittizia: verificare riduzione effettiva stock impegnato.

| Livello | COO: riduz. costi controllabili | COO: riduz. inattività evitabile | CMO: +conversione | CMO: +efficacia awareness | CMO: +efficacia fiere/agenti | CHRO: riduz. costo lavoro | CHRO: riduz. inefficienze |
|---|---:|---:|---:|---:|---:|---:|---:|
| Junior |.5%|1%|3%|2%|2%|1%|1%|
| Professional |1%|2%|6%|4%|4%|2%|2%|
| Senior |2%|4%|10%|7%|7%|3%|4%|
| Executive |3%|6%|15%|10%|10%|4%|6%|
| Elite |4%|8%|20%|15%|15%|6%|8%|
| World Class |5%|10%|25%|20%|20%|8%|12%|

COO agisce su tempi morti realmente evitabili, non su fermentazione, maturazione, crescita o capacità nominale; CHRO riduce ore improduttive non salario individuale, non stipendi C-Level. Non contare due volte ore evitate come sconto costo e capacità gratuita. CMO bonus relativo non punti percentuali. Efficacia awareness sulla spesa efficace, fiere/agenti su conversione o qualificazione da specificare, una sola volta per evento (I). Nessun bonus che aggira domanda/capacità.

| Ruolo | Specializzazioni |
|---|---|
| CEO | Espansione internazionale / Ristrutturazione / Innovazione |
| CFO | Finanziamenti / Tesoreria / Controllo gestione |
| COO | Agricoltura / Industria / Logistica |
| CMO | E-commerce / GDO e B2B / Brand ed export |
| CHRO | Produzione agricola / Produzione industriale / Corporate |

Specializzazione +10% relativo sul bonus pertinente, non su tutti; rispettare tetti. I: associare a un solo effetto coerente, non inventare bonus per specializzazioni senza metrica (es. ristrutturazione); definire mapping prima live. Salari tabellari baseline, eventuale variabilità candidati da calibrare.

| Livello | Sede | CAPEX € | OPEX/annata € | Livello C-Level max |
|---:|---|---:|---:|---|
|1|Ufficio aziendale|5000|500|Junior|
|2|Sede amministrativa|50000|3000|Professional|
|3|Centro direzionale|250000|15000|Senior|
|4|HQ nazionale|2000000|100000|Executive|
|5|HQ internazionale|15000000|750000|Elite|
|6|Campus globale|75000000|3000000|World Class|

Upgrade a differenza CAPEX base, sede non dà bonus Q/rep. I: una HQ principale per gruppo, verificare asset prima assunzione, niente duplicazione uffici/overhead; migrare manager preesistenti senza cancellarli, predisporre transizione e audit. HQ non sostituisce struttura commerciale o centro R&D.

Costo admin lordo A; risparmio per ruolo A×peso×sconto effettivo. Costo netto A - somma risparmi + stipendi + fissi + costi HQ, fee assunzione al momento del contratto. Benchmark senza bonus operativi: fatturato di pareggio si ottiene invertendo scaglioni su A=stipendio/(peso×sconto), non richiede fatturato minimo hard. Per upgrade confrontare delta risparmi, delta margine operativo, delta salari, fee, CAPEX HQ e durata contrattuale. Non utilizzare ricavi lordi incrementali come profitto. R&D: VAN su risparmi/margini realmente incrementali dopo ritardo, costi centro, retrofit, capacità vendibile, fiscalità gioco se prevista; nessuna capitalizzazione utile a collateral. Dashboard mostra TIR/VAN, payback, ROIC, rischio, capacità inutilizzata; ROI cumulativo non TIR. Per investimenti con più cambi di segno usare VAN e segnalare eventuali TIR multipli/non definiti.

Esempio investimento massimo: R&D875,7M + polo15M + HQ75M + hub40M + ecommerce4M + awareness multimercato ipotetica260M + fee C-Level7,5M = **1.277,2M** (correzione aritmetica rispetto al precedente arrotondamento). Costi ricorrenti minimi 29,35M/annata se tutti attivi (20M salari+1M polo+3M HQ+5M hub+.35M ecommerce), esclusi mantenimento brand, agenti, retrofit, agricoltura, fabbriche e circolante. Non requisito endgame. R&D durata totale per area 61 annate; percorsi paralleli secondo slot. Investimenti commerciali desiderati prevalenti a maturità, non percentuali obbligatorie.

Suddividere costi diretti per energia, acqua, manodopera, manutenzione, materiali e altri costi; esclusi materie prime acquistate, salari manager, oneri finanziari e costi non eleggibili. Prima definire componenti che riconciliano esattamente il costo base v356 e agricolo (quote ancora da calibrare); non inventare risparmi sul totale e sulla componente contemporaneamente. Ogni riduzione su stessa base si combina come `1 - product(1-r_i)`; cap 35% per componente (R&D+management+consorzi). Esempio IN20% e COO5% => 24%, costo10M→7,6M. Capacità nominale industriale +15% massimo da IN; COO recupera solo inattività reale, non aumenta nominale. Conversione CM+CMO+specializzazione cap +65% relativo (CM10×World Class=1.625 prima specializzazione), clamp probabilità. Perdite qualitative complessive riduzione max40%, nessun aumento fittizio di Q, blend ricalcolato dal motore chimico; conservazione max+25% PR, no resuscitare scaduti. CEO durata R&D max-10%. Riduzione costi amministrativi propria area max66% con sinergia, separata da cap35% costi operativi. Nessuna sovrapposizione di beneficio tra specialisti consorzio, manager e ricerca senza registry di componenti. Certificazioni non generano domanda o Q. Niente bonus economici da abbonamento.

## 16. Finanza e fiscalità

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
| Recupero uliveto | 60% | 3–8 |

Rinnovo uliveti: finanziabilità solo se esplicitamente autorizzata, non ripristinare vivaio. Finanziabilità agricola limitata a investimenti documentati, non trattamenti correnti.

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

### Partita doppia e cost accounting

Fonte autorevole = ledger immutabile. Saldo proiettato aggiornato nella stessa transazione, riconciliabile. Azienda iniziale: Dare liquidità 250000 / Avere capitale 250000. Costi operativi direttamente attribuiti a fase e lotto, incluso lavoro. Le spese direttamente imputabili alla produzione confluiscono in WIP/rimanenze fino alla vendita; marketing e costi di periodo vanno a conto economico. Costi agricoli durante crescita capitalizzati come coltura in corso secondo policy di gioco (I), trasferiti al raccolto, perdite di coltura spesate; non riconoscere ricavo ipotetico di olive proprie. Ammortamento lineare asset non fondiari. Per analisi gestionale usare prezzi di trasferimento/costo opportunità delle olive ufficiale, non gonfiare ricavi consolidati. Mostrare costo contabile e costo opportunità separati. Non considerare olive proprie gratis.

| Codice | Conto |
|---|---|
| 1000 | Liquidità |
| 1100 | Crediti clienti |
| 1200 | Materie prime |
| 1210 | WIP/semilavorati |
| 1220 | Prodotti finiti |
| 1230 | Packaging |
| 1240 | Colture in corso (I) |
| 1500 | Terreni |
| 1510 | Uliveti/impianti |
| 1520 | Fabbricati |
| 1530 | Macchinari |
| 1590 | Fondi ammortamento |
| 2000 | Debiti fornitori |
| 2100 | Debiti finanziari |
| 2200 | Debiti tributari |
| 2300 | Servizi maturati da pagare |
| 3000 | Capitale sociale |
| 3100 | Utili portati a nuovo |
| 4000/4100/4200/4300 | Ricavi agricoli/industriali/finiti/servizi |
| 5000 | Costo del venduto |
| 5100 | Lavoro non capitalizzato |
| 5200 | Energia non capitalizzata |
| 5300 | Marketing |
| 5400 | Logistica non capitalizzata |
| 5500 | Manutenzione |
| 5600 | Ammortamenti |
| 5700 | Oneri finanziari |
| 5800 | Imposte |
| 5900 | Svalutazioni/scarti/penali (I, sottoconti) |

| Evento | Dare | Avere |
|---|---|---|
| Acquisto terreno | Terreni | Liquidità |
| Acquisto olive a credito | Materie prime | Debiti fornitori |
| Consumo input | WIP | Materie prime |
| Lavoro/energia di produzione | WIP | Liquidità/debito |
| Output fase | Semilavorati/prodotti finiti | WIP |
| Consumo packaging | WIP | Packaging |
| Vendita partenzata | Crediti o liquidità | Ricavi |
| Scarico lotto | Costo del venduto | Rimanenze |
| Incasso | Liquidità | Crediti |
| Finanziamento | Liquidità | Debiti finanziari |
| Rata | Debito capitale + interessi | Liquidità |
| Ammortamento | Costo ammortamento | Fondo ammortamento |
| Scarto | Svalutazioni | Inventario |

Ogni entry somma Dare=Avere; account stessa azienda, mondo coerente. Un evento può generare più registrazioni, usare unique `(company_id,event_id,posting_key)` non solo event_id se occorrono più entry. Nessuna modifica retroattiva: storno e nuova registrazione tracciati. Moneta DECIMAL, mai float JS; contabilità al centesimo, valori lotti con precisione maggiore, residui arrotondamento riconciliati. Non spendere cash già riservato; `available_cash=ledger_cash-reservations`. Credito autorizzato esplicito, non liquidità negativa arbitraria.

Esempio acquisto olive €20k, trasformazione €3k, packaging €5k → costo stock €28k. Vendita 75% per €40k → COGS €21k, margine lordo €19k, stock residuo €7k, cassa netta +€12k dopo incasso; prima dell'incasso -€28k. Questo è test obbligatorio. Esempio SKU denocciolate: costi unitari olive .42, ingredienti .06, lavoro/lavorazione .15, energia .04, vasetto+tappo .38, etichetta .07, cartone .04, logistica .09 = €1,25; vendita €1,65 → contribuzione €0,40 (24,24%). Non usare questi costi aggregati se già calcolati dal dettaglio delle fasi.

Report: conto economico, stato patrimoniale, cash flow, crediti/debiti per scadenza, rimanenze per fase, EBITDA/EBIT/utile, margini SKU/divisione, ROIC (NOPAT/capitale operativo medio), ROE, ROA, DSCR, PFN/EBITDA, break-even, rotazione stock, cash conversion cycle, free cash flow. Rapporti non definiti con denominatori zero/negativi mostrano N/D; distinguere consuntivo e proiezione. Stato patrimoniale sempre attivo = passivo + patrimonio. Chiusura annata idempotente, registrazioni imposte, chiusura ricavi/costi a patrimonio, report storici immutabili.

Fiscalità B: 25% utile imponibile positivo, riporto perdite 5 annate, ammortamenti lineari, niente IVA nella V1; pagamento entro prime 24 h annata successiva. Uniforme in tutte le regioni, modello fittizio. I: nessuna restituzione fiscale automatica su perdite; deduzione perdite secondo FIFO e scadenza. Non tassare ricavi o cash anziché utile.



Imposte 25% su imponibile positivo, perdite fiscali riportabili 5 annate FIFO; no IVA V1; R&D deducibile a pagamento, non capitalizzata per credito. Inadempienza grave: debito scaduto >500k continuativamente168h, azzera timer quando <=500k; processi di ristrutturazione/liquidazione controllati, non saldo negativo fittizio. Ricavi/COGS alla partenza, GDO credito 72h, saldo cliente chiude credito; depositi cauzionali passività/crediti, non ricavi. Vendite interne gruppo eliminate da ricavi consolidati. Costi agricoli/industriali a costo storico una volta sola; preventivo economico può mostrare opportunità separata.

## 17. Integrità mondo, premium e progressione

**Vacanza R:** diritto 14 giorni reali al mese, congelare crescita biologica, deterioramento industriale, deterioramento scorte e costi/tasse durante pausa; niente attività economiche/produzione nuova durante congelamento. I non cumulabile, frazionabile, nessun recupero automatico raccolti saltati, nessun costo abbonamento di gioco per la pausa, non resettare anzianità o debiti preesistenti. Prima di attivare, mostrare lavori/contratti/scadenze incompatibili e risolvere come previsto; non cancellare diritti terzi. **Punto da validare**: sospensione scadenze debiti/contratti durante vacanza o esclusione delle obbligazioni già maturate dal freeze, per rispettare il diritto di pausa senza consentire evasione di obblighi. Non addebitare tasse o nuovi costi operativi nella pausa, né far maturare interessi nuovi se in conflitto con congelamento costi; congelamento solo conti e asset dell'azienda, non mondo o controparti. Nessun abuso attiva/disattiva per saltare soltanto costi e catturare ricavi; testare calendario server. 

**Inattività R:** dopo un mese reale di inattività completa, perdita account/azienda. I 30 giorni consecutivi senza accesso, al netto dei giorni di vacanza autorizzati; avvisi a15/25/29 giorni, login reale con attività verificata reset timer. Revoca e liquidazione beni/relazioni/commesse, terra restituita al pool NPC, industriali rimossi o ritirati tracciando valore, scorte liquidate conformemente, nessuna cassa residua al reset. I conservazione del solo record tecnico di audit/identità per sicurezza e obblighi, senza ripristino patrimonio; nuova partenza10ha se consentita. Decisione precisa su cancellazione credenziali vs azienda da confermare, non cancellare dati obbligatori senza policy privacy. Nessun ripristino arbitrario o restituzione ricavi NPC duplicata.

**Multiaccount R:** individuazione tramite IP, I usare IP come segnale, non prova esclusiva (famiglie/NAT/VPN), audit trasferimenti anomali e legami, revisione manuale e ricorso, limitare conservazione dati; niente ban automatico su solo IP. Contatori e antitrust aziendali non eludibili con aziende controllate. Protezione da wash trades, creazione account per comprare a prezzo base e passare beni, prezzi anomali e trasferimenti senza corrispettivo.

**Terreni incolti B:** vecchia proposta fiscale 0 prime2 annate, 150€/ha annate3–5,300 annate6–10,600 annate11–20,900 oltre20. Con abolizione terreno nudo per nuovi player, applicabile solo a legacy, impianti abbandonati o suolo effettivamente non coltivato, non giovani impianti produttivi in crescita o rinnovo regolare. Annate di incolto persistono al trasferimento, listing vendita non esenzione, vacanza congela il timer. Proposta non definitivamente approvata nelle chat: non estendere arbitrariamente a uliveti sani a bassa resa.

### Base/Premium

Base tutte le azioni, gestione massiva, concatenazione autorizzata, prezzi, risorse, mercato, consorzi, certificazioni, traguardi. Premium 4,99€/mese o39,99€/anno, prova7 giorni una tantum, report analitici, forecast avanzati, export, pianificazione futura max14 giorni reali, riordino condizionale autorizzato con tetto budget/prezzo; nessun bonus economico diretto. Operazioni avviate continuano dopo scadenza, future non avviate sospese. Vacanza per tutti. Cosmetica eventuale non economica. Audit vantaggio indiretto Premium e fattibilità Base.

### Traguardi e gruppo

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

Nessun livello massimo, nessuna soglia patrimoniale per sbloccare macchine o export. Una sola azienda può possedere più sedi in più territori e paesi, un ledger consolidato e magazzini fisici per sede; nessuna burocrazia societaria, bilanci fiscali nazionali o valuta separata. Il giocatore deve poter crescere per anni. Offerta fondiaria NPC illimitata con antitrust e costo progressivo, capitale circolante, domanda, capacità, logistica e scorte sono i vincoli naturali. Nessuna penalità artificiale legata alla dimensione. Sedi nuove in regioni configurate; includere Italia centrale, Creta e Macedonia greca per le nuove cultivar, senza inventare una distribuzione catastale definitiva. Export anche in territori non produttivi; apertura commerciale via clienti, fiere, agenti, reputazione e consorzi entro budget di domanda. Trasferimenti interni tra sedi senza ricavo fittizio, costo logistico e stock in transito tracciati.

Operazioni massive Base e Premium: selezione multipla, filtri per paese, sede, cultivar, salute, età, certificazione, intervento necessario; anteprima quantità/costo/risorse/compatibilità, conferma unica, esecuzione per elementi idonei con risultato dettagliato. Non far partire interventi incompatibili o non coperti da liquidità. Obiettivo 2–3 click per operazione tipica, non promessa rigida; 15–30 minuti al giorno anche per grandi aziende. Dashboard consolidata per eccezioni: trattamenti, scorte basse, commesse, incassi, manutenzione, scadenze. Drill-down facoltativo. Orchestratore assegna lotti già disponibili e autorizzati alle linee compatibili, rispetta priorità e colli di bottiglia. Nessun teletrasporto tra sedi o doppia prenotazione. Gestione manuale sempre possibile. Il Base può autorizzare adesso una catena di operazioni su risorse esistenti, il Premium pianificare operazioni future entro 14 giorni (§18).

Classifiche facoltative: patrimonio, ricavi/utile ultime4 annate, ROE medio pluriennale, volumi agricoli/olio/mensa, qualità ponderata, export, notorietà, crescita organica. Soglie minime rappresentative per indicatori relativi, coorti per anzianità aziendale, anti wash-trading. Gare e concorsi non obbligatori, nessun reset del patrimonio. Concorsi indicativamente ogni4 annate: EVO monovarietale, blend, BIO, DOP, mensa; riconoscimento internazionale ogni8 annate. Premiare qualità e conformità reale, non patrimonio o abbonamento. Trofei permanenti, premi monetari configurabili una tantum, valorizzazione del lotto premiato non bonus permanente Q. Evitare duplicazione con traguardi §10.

## 18. UX/UI e onboarding

- La profondità deve essere nelle decisioni economiche e produttive, non nel numero di click. Evitare micromeccaniche che non cambiano la strategia.
- Informazioni su tre livelli: panoramica immediata, gestione operativa, analisi avanzata facoltativa. Tutti disponibili anche agli utenti Base.
- Un unico configuratore per ciascun ordine commerciale di produzione; il backend gestisce la sequenza tecnica. Non automatizzare decisioni imprenditoriali, acquisti o nuovi ordini senza autorizzazione.
- Selezioni multiple, filtri persistenti per sessione, anteprima di costi/tempi/resa, stato delle risorse e motivazione dei blocchi. Interfaccia accessibile anche senza rendering isometrico.
- Nessun reset dei progressi; migrazioni additive, transazionali, ripetibili; conservare versioni storiche delle ricette e dei costi.

### 2.1 Direzione visiva approvata

Stile isometrico 2.5D realistico, non cartoon. Riferimento: simulatore industriale mediterraneo con acciaio inox, silos di maturazione, fusti e IBC, cemento, pietra calcarea, ulivi argentati, terracotta e luce naturale. Evitare contorni spessi, proporzioni giocattolo, icone schematiche come unica rappresentazione dello stabilimento, eccessi di pergamena o decorazione. I macchinari devono avere forme industriali riconoscibili e dimensioni relative coerenti.

Palette proposta B: verde profondo #263B2C, ulivo #778C59, foglia argentata #B9C1A8, pietra #F4EFE4, terracotta #B77953, oro #C5A361, rosso #AB3933, acciaio #87969A, antracite #232A26. Cinzel per logo/titoli istituzionali, Inter per testo operativo e numeri. Contrasto adeguato, stati leggibili anche senza colore, icone coerenti, layout responsive. Usare componenti React riutilizzabili, token CSS e PixiJS per scene; nessun testo o dato dinamico incorporato nello sfondo.

### 2.2 Asset modulari

- Una proiezione ortografica isometrica comune (baseline B: assi a ±30°), orientamento, scala per metro, direzione delle ombre e ancoraggio a terra coerenti. Sprite PNG/WebP con alpha, ombre separate se necessario, bounding box, footprint, pivot e metadati di variante. Non ritagliare alla cieca le tavole con testi o soggetti sovrapposti: produrre asset isolati puliti, verificare bordi e proporzioni.
- Edifici nelle otto superfici attive, dotazioni S/M/L/XL: capannoni, frantoi, depositi e magazzini secondo superfici e capacità realmente acquistate. Le taglie grafiche non impongono nuovi livelli, capacità, personale o prezzi. Pareti anteriori/tetto occultabili per vedere l'interno; moduli aggiunti solo se posseduti/installati.
- Frantoio: tramoggia, lavaggio, frangitore, gramolatrici parallele, decanter, separatore, filtro, silos inox, confezionamento separato. Connessioni solo tra nodi realmente compatibili, non una catena fittizia di tutte le macchine possedute. Portata equivalente e collo di bottiglia effettivi.
- Olive da mensa: crivellatrici autonome, moduli di tre silos per calibro, trattamento indipendente, linee secondarie e confezionamento. Rami alternativi per prodotto e formato, non tutte le macchine in serie.
- Piazzale: rappresentazione illustrativa di fusti e IBC pieni/vuoti e mezzi; nessuna gestione spaziale, no duplicazione inventario.
- Ulivi: stadi 1–3, 5–10, 15–40, 80+ anni (interpolare/scalare le età intermedie); densità tradizionale/intensiva/superintensiva, chioma potata, salute e fase fenologica. Sprite isolato senza basamento decorativo fisso per disporlo nei campi. Variazioni deterministiche per evitare ripetitività, nessuna simulazione individuale obbligatoria di milioni di alberi.
- Packaging: dieci formati attivi, asset separati vuoto/pieno e brand in UI. Nessun formato extra da mockup.
- Concimi e fitofarmaci: immagini distinte per SKU effettivi; sacchi e taniche illustrativi, unità di gioco conformi al catalogo, nessun dosaggio reale implicito.
- Mezzi: trattori e attrezzature agricole, abbacchiatore, scuotitore, raccoglitrice scavallante, rimorchio, furgoni, camion e cisterna, carrelli elevatori e transpallet. Le tavole sono una guida; non introdurre veicoli o funzioni fuori catalogo senza approvazione.

### 2.3 Schermate e riferimenti grafici

I PNG generati nella sessione possono essere caricati in Claude insieme al presente documento; i nomi seguenti sono quelli degli asset di riferimento, non percorsi già presenti nel repository.

| Schermata/asset | File di riferimento |
|---|---|
| Frantoio realistico | `a_highly_detailed_isometric_3d_rendered_industrial.png` |
| Impianto olive da mensa realistico | `a_detailed_isometric_3d_game_style_interface_view.png` |
| Analisi salute uliveto | `a_detailed_realistic_game_ui_dashboard_scene_a.png` |
| Edifici modulari | `a_detailed_isometric_infographic_style_game_asset.png` |
| Piazzale | `piazzale_del_frantoio_olive_empire.png` |
| Fusti (asset storico, cassoni non attivi) | `asset_modulari_per_l_impero_delle_olive.png` |
| Blend | `a_detailed_ui_screenshot_of_an_oil_blend_olive.png` |
| Secchielli | `presentazione_olive_empire_secchielli_mediterrane.png` |
| Bottiglie e vaschette | `presentazione_packaging_oliva_empire_mediterranea.png` |
| Concimi e fitofarmaci | `catalogo_olive_empire_fertilizzanti_e_fitosanitar.png` |
| Mezzi | `a_clean_high_detail_isometric_3d_rendering_on_a_l.png`, `a_clean_high_detail_isometric_3d_like_illustratio.png` |

Le tavole possono contenere incongruenze (capacità, timer, cultivar, livelli, personale, prezzi, etichette, proporzioni). Non copiarle nel motore. Realizzare UI vera, non screenshot cliccabile. Nessun nuovo sistema R&S, turni fissi, livelli o missioni introdotto solo perché presente in un'immagine. Alcune immagini, incluso il modello ulivo, non sono ancora sprite isolati pronti per il gioco: serve lavorazione/generazione asset dedicata.

### 2.4 Layout applicativo

Navigazione coerente: dashboard, uliveti, stabilimento, magazzino, fornitori, mercato/commesse, finanza. Topbar con liquidità, annata/fase e notifiche. Scene 2.5D con zoom/pan, selezione di asset e pannello contestuale. Tabelle per lavorazioni multiple, capacità e scadenze. Una vista elenco sempre disponibile. Grafica e dati sono separati: scene ricostruite da snapshot server e aggiornamenti, mai da timer client autorevoli.

Separare Terreni, Stabilimenti e Commerciale. Stabilimento: header con superficie, stato campagna, capacità e alert; vista mappa/elenco proporzionale agli ingombri, pannello destro per dettaglio; piazzale solo riepilogo fusti/IBC e prossimo rientro, nessuna griglia gestibile. Acquisti: politica coerente con dotazioni, capacità residua e coda aggregata. Campagna mensa: matrice moduli × piccoli/medi/grandi, quantità e cultivar, selezione trattamento singolo/multiplo, unico avvio. Olio: coda molitura, inox, qualità, blend. Produzione finale: seleziona referenza/ordine, verifica semilavorato, resa, packaging, posti pallet, tempi e costo; conferma unica. Mercato immobili: prezzo base, progressivo, canone, configuratore e superficie minima. Riutilizzare stile avorio/verde, raster asset, SVG/CSS solo funzionale; mobile elenco equivalente. Nessun drag/drop obbligatorio. UX da discutere, non approvata in dettaglio.

P: dashboard con azioni urgenti e opportunità, separate da KPI; menu Terreni, Stabilimenti, Commerciale, Mercato, Logistica, R&D, Management, Finanza, Consorzio. Navigazione mobile equivalente. Mostrare colli di bottiglia, non obbligare click sui singoli macchinari. Catalogo grafico riusa asset per famiglia/taglia, non generare 100 immagini lotto. Unità chiare e dati effettivi. Eliminare schermate cassoni, piazzale dimensionato, PRFV, vivaio e avvii multipli. Tutorial sandbox con clock indipendente, nessun trasferimento ricavi/stock; percorsi coltivazione, olio, mensa, trasversale. Coltivazione: scelta lotto, cartella, interventi, raccolta, conferimento, bilancio; olio: approvvigionamento, FR, inox, qualità, blend, packaging, vendita; mensa: acquisti, crivellatura auto, gruppi, selezione silo, maturazione, ricetta/pack, spedizione, reso. Trasversale: credito, mercati, R&D, management, consorzio, premium. Enciclopedia contestuale. Nessuna lezione obbligatoria su micro-meccaniche rimosse. UX definitiva da progettare; test giocatori reali 15–30min/giorno, non dichiarare target già raggiunto.

## 19. Architettura, contratti e migrazione

Proposta I: monolite modulare full-stack, React + TypeScript frontend, PixiJS per mappa isometrica, Node.js + Fastify API, PostgreSQL, Drizzle ORM + SQL nativo, Zod validazione, Decimal.js per calcoli, Supabase Auth o autenticazione equivalente verificata server-side, WebSocket per eventi live, scheduler PostgreSQL, Redis/BullMQ soltanto se necessario, Vitest, Playwright, Docker Compose, Nginx reverse proxy, VPS Linux. Evitare microservizi prematuri. Configurazioni e librerie effettivamente compatibili da verificare in fase di implementazione. Se servizi esterni non configurati, fornire auth di sviluppo isolata, mai bypass in produzione. Nessun segreto nei client.

```text
olive-empire/
  apps/web/              dashboard, agriculture, industry, inventory,
                         market, marketing, finance, calendar, isometric-map
  apps/api/              auth, commands, queries, websocket
  apps/worker/           scheduler, NPC, tick, macro, close
  packages/simulation/   clock, agriculture, industry, inventory, market,
                         npc, macroeconomics, finance, contracts
  packages/database/     schema, migrations, seeds, repositories
  packages/balance/      versioned catalogs, parameters, fixtures
  packages/shared/       DTOs, schemas, units, events, errors
  packages/ui/           reusable components, design tokens
  assets/                buildings, trees, machinery, packaging, vehicles
  tests/                 unit, integration, e2e, balance
  infrastructure/        Docker, nginx, backup, healthchecks
  README.md
  PROJECT_STATUS.md
  .env.example
```

Motore di dominio puro dove possibile, separato da UI e DB; passare clock e RNG come dipendenze. Comandi server-side validano auth, azienda, mondo, risorse, permessi premium. Query read-model non autorizza modifiche. Le UI leggono dati reali e inviano intenti, non valori finali di resa o saldo. API errori strutturati (`INSUFFICIENT_FUNDS`, `NO_STOCK`, `NO_CAPACITY`, `INVALID_SEASON`, `PRUNING_COOLDOWN`, `PREMIUM_REQUIRED`, `QUOTE_EXPIRED`, `RESOURCE_BUSY`, `CONTRACT_INELIGIBLE`). Tutti i comandi mutanti supportano idempotency key e concorrenza. Retry sicuro. Eventi WebSocket dopo commit, outbox persistente, sequence/revision per riconnessione; client ricarica snapshot se mancano eventi.

Scheduler server autorevole, tick 20min esistente; code automatiche, riserva tranche effettive, input/output atomici, nessun doppio consumo, WIP bloccato se destinazione indisponibile. Area libera = .75A − footprint installato/in installazione/riservato; eliminare outdoorFree e controlli cassoni. Verificare spazio per calibro, cultivar e singolo silo, non solo totale. Avvio campagna dopo chiusura acquisti e coda esaurita; una conferma cumulativa con scelta per silo e azione applica a compatibili. Prelievo progressivo, FEFO/FIFO, qualità e costi storici preservati. Migrazione legacy: non cancellare asset, stock, lavori o valore; congelare nuovi acquisti SKU ritirati, completare WIP e proporre conversione/compensazione da approvare; preservare contratti immobiliari e contatori storici verificabili. Nessun reset gratuito. Non inventare potenze o dati mancanti.

Schema logico: world, season, company, company_role, district, land_category, plot, agronomic_state, asset, acquisition_counter, site, lease, construction_SAL, silo_block, silo (calibre, cultivar, campaign_id), tank, lot (origin, mass, quality_snapshot, owner, expiry, cost), inventory_slot, packaging_stock, reusable_container, container_return, job, job_tranche, reservation, market_offer, customer, individual_pool, catalog_reference, CRM_event, order, contract, consortium, tender, contribution, shipment, invoice, ledger_entry, bank_facility, research_project, research_step, manager_contract, subscription, vacation, scheduled_command. IDs immutabili, quantità in decimali, denaro centesimi, UTC. Evitare tabelle separate per SKU o evento casuale. Ogni comando idempotency key e autorizzazione, lock su proprietà/stock/fondi/capacity; transazione unica per movimento e ledger; outbox per notifica. API preventivo non muta stato; conferma versionata con scadenza e controllo stale. Backend restituisce conflitto specifico (capacità, qualità, saldo, scadenza, incompatibilità, duplicato). Scheduler recupera arretrati cronologicamente. Migrazione dry-run, snapshot/rollback, mapping contatori non distruttivo, vecchi lavori completati, nuovi acquisti SKU ritirati vietati; nessuna conversione asset o valore senza approvazione. Test conservazione quantità, denaro, ownership, capacità, tempo. P0 prima di live: invarianti, replay, concorrenti, rollback, qualità/scadenza, credito, reso, contratti, mass balance, audit seed. Roadmap: nucleo tempo/ledger → terreno → industria e stock → mercato/CRM → logistica/credito → R&D/management → consorzi → UX/tutorial → stress e lancio. Nessuna dichiarazione implementazione senza test repository.

## 20. Audit finale — risultati e ribilanciamento

### 20.1 Esito e perimetro

**GO per prototipo e progettazione UX; NO-GO per dichiarare il gioco bilanciato o lanciare il mondo persistente.** Il consolidamento riduce il numero di decisioni obbligatorie e la complessità delle scorte, ma non dimostra l'equilibrio economico. Sono stati eseguiti nuovi calcoli statici sulle 912 righe del listino, analisi del vincolo dei calibri, test di capitale circolante e scenari di capacità/costo. Non sono simulazioni del server né un backtest con giocatori. Gli script storici sono fonti diagnostiche, non un motore integrato della nuova versione. I valori di scenario non diventano prezzi garantiti.

### 20.2 Semplificazione strutturale e rischio overfitting

| Indicatore | Prima | Attuale | Impatto |
|---|---:|---:|---|
|Categorie terreni|420|100|−76,2%|
|Dotazioni industriali e depositi|84|60|−28,6%|
|Formati packaging fisici|catalogo esteso|10|distinzione ricetta/formato/brand|
|Gruppi calibro operativi|9|3|−66,7%; conservare dati biologici|
|Cicli mensa|ripetibili|1 per campagna|decisione strategica annuale|
|Gestione cassoni, fresco, PRFV, piazzale|presente|rimossa|niente movimentazione manuale|

Non confondere 912 combinazioni di listino con 912 oggetti o decisioni del giocatore. Catalogo generato da schema, filtri e regole, non 912 schermate. R&D 70 livelli, 30 profili ruolo/livello, 9 clienti, 11 campagne e certificazioni possono ancora sovraccaricare: progressive disclosure per ramo, ricerca solo quando giustificata, niente accesso obbligatorio ai sistemi avanzati. Non tagliare varietà economica utile solo per ridurre il numero di righe. Target test UX: 15–30min/giorno, mediane e p90 di tempo e click per campagna/ordine, errori, abbandono, backlog, numero di visite necessarie. Misurare 3 archetipi e integrato, Base e Premium, su 4 annate. Nessun dato osservato disponibile. Priorità: dashboard eccezioni, una conferma per acquisti, una per trattamento cumulativo, una per ordine produzione e spedizione; non introdurre ulteriori controlli per singoli carichi.

### 20.3 Stress prezzi — ricalcolo effettuato

Conteggi di righe con contributo negativo, utilizzando C e commissione del seed, senza costi fissi. Shock combinato nuovo; zero sconto = incremento della sola componente confezione, non cartone/pallet. Prezzi congelati. I risultati isolati verificano il benchmark storico e non incorporano ancora il nuovo costo dei silos/immobili.

| Shock | GDO | HoReCa | diretta | distributore | ecommerce | private_label |
| --- | --- | --- | --- | --- | --- | --- |
| Base | 0 | 0 | 0 | 0 | 0 | 0 |
| Prezzo −5% | 0 | 0 | 0 | 0 | 0 | 0 |
| Prezzo −10% | 132 | 0 | 0 | 172 | 0 | 172 |
| Input +10% | 7 | 0 | 0 | 148 | 0 | 170 |
| Input +25% | 132 | 0 | 0 | 172 | 0 | 172 |
| Zero sconto | 0 | 0 | 0 | 0 | 0 | 9 |
| Combinato −5% prezzo/+10% input/zero sconto | 132 | 0 | 0 | 172 | 0 | 172 |

Margine mediano base (%): GDO 8.08%, HoReCa 21.07%, diretta 48.32%, distributore 6.63%, ecommerce 39.11%, private_label 5.63%.

### 20.4 Ribilanciamento operativo eseguito: preventivo a costo effettivo

Il problema è soprattutto la fragilità B2B e l'uso del 20% sconto prima di aver acquistato 50.000 confezioni per SKU. Non alzare indiscriminatamente il listino (distruggerebbe domanda). A: mantenere prezzi di mercato di riferimento e calcolare *prima* dell'accettazione costo effettivo, margine e prezzo economico di controproposta. Classificazione standard B2B se margine >=5%, speciale sotto soglia, evidenziare perdita e necessità di conferma; non trasformare in floor del mercato o garanzia di accettazione. A: preventivo nuovo a zero sconto per startup, sostituire con sconto realmente ottenuto; P5=ceil_cent(Ceff/(1−commissione−.05)), P8 analogo con .08. Contratti indicizzati solo se concordati. Questa modifica riguarda preventivo/eligibilità, non sovrascrive i prezzi accettati. Ricalcolo effettuato sulle righe del seed:

| Canale | Righe | Sotto 5% senza sconto | Negative | Incremento mediano necessario a 5% | Oltre 99% GDO equiv (a 5%) |
| --- | --- | --- | --- | --- | --- |
| GDO | 132 | 90 | 0 | 0.61% | — |
| distributore | 172 | 122 | 0 | 1.83% | 122 |
| private_label | 172 | 132 | 9 | 2.97% | 132 |

Il prospetto sottostante è il listino di controproposta minimo economico A in scenario zero sconto, applicabile solo a nuovi preventivi B2B. Le altre quotazioni restano libere. `P5` non è un prezzo garantito dal NPC. Per evitare duplicazione del listino riportiamo solo righe dove il prezzo base è sotto soglia, con nuovo valore minimo; tutte le altre mantengono prezzo base come preventivo standard.

| cultivar | metodo | prodotto | formato | canale | prezzo | p5 |
| --- | --- | --- | --- | --- | --- | --- |
| Nocellara | IM | olio GDO | PK05 | private_label | 11.44 | 11.52 |
| Nocellara | IM | olio GDO | PK06 | private_label | 11.17 | 11.23 |
| Nocellara | IM | olio GDO | PK07 | private_label | 11.11 | 11.15 |
| Coratina | IM | olio GDO | PK05 | distributore | 6.62 | 6.66 |
| Coratina | IM | olio GDO | PK05 | private_label | 6.62 | 6.73 |
| Coratina | IM | olio GDO | PK06 | distributore | 6.35 | 6.37 |
| Coratina | IM | olio GDO | PK06 | private_label | 6.35 | 6.44 |
| Coratina | IM | olio GDO | PK07 | private_label | 6.29 | 6.36 |
| Leccino | IM | olio GDO | PK05 | distributore | 7.48 | 7.5 |
| Leccino | IM | olio GDO | PK05 | private_label | 7.48 | 7.58 |
| Leccino | IM | olio GDO | PK06 | private_label | 7.21 | 7.29 |
| Leccino | IM | olio GDO | PK07 | private_label | 7.15 | 7.21 |
| Picual | IM | olio GDO | PK05 | distributore | 5.42 | 5.49 |
| Picual | IM | olio GDO | PK05 | private_label | 5.42 | 5.55 |
| Picual | IM | olio GDO | PK06 | distributore | 5.16 | 5.2 |
| Picual | IM | olio GDO | PK06 | private_label | 5.16 | 5.25 |
| Picual | IM | olio GDO | PK07 | distributore | 5.1 | 5.11 |
| Picual | IM | olio GDO | PK07 | private_label | 5.1 | 5.17 |
| Arbequina | IM | olio GDO | PK05 | distributore | 6.23 | 6.28 |
| Arbequina | IM | olio GDO | PK05 | private_label | 6.23 | 6.35 |
| Arbequina | IM | olio GDO | PK06 | distributore | 5.96 | 5.99 |
| Arbequina | IM | olio GDO | PK06 | private_label | 5.96 | 6.05 |
| Arbequina | IM | olio GDO | PK07 | private_label | 5.91 | 5.97 |
| Hojiblanca | IM | olio GDO | PK05 | distributore | 6.41 | 6.45 |
| Hojiblanca | IM | olio GDO | PK05 | private_label | 6.41 | 6.52 |
| Hojiblanca | IM | olio GDO | PK06 | distributore | 6.14 | 6.16 |
| Hojiblanca | IM | olio GDO | PK06 | private_label | 6.14 | 6.23 |
| Hojiblanca | IM | olio GDO | PK07 | private_label | 6.08 | 6.15 |
| Koroneiki | IM | olio GDO | PK05 | distributore | 5.88 | 5.93 |
| Koroneiki | IM | olio GDO | PK05 | private_label | 5.88 | 6.0 |
| Koroneiki | IM | olio GDO | PK06 | distributore | 5.62 | 5.64 |
| Koroneiki | IM | olio GDO | PK06 | private_label | 5.62 | 5.7 |
| Koroneiki | IM | olio GDO | PK07 | private_label | 5.56 | 5.62 |
| Tsounati | IM | olio GDO | PK05 | distributore | 6.44 | 6.49 |
| Tsounati | IM | olio GDO | PK05 | private_label | 6.44 | 6.56 |
| Tsounati | IM | olio GDO | PK06 | distributore | 6.18 | 6.2 |
| Tsounati | IM | olio GDO | PK06 | private_label | 6.18 | 6.27 |
| Tsounati | IM | olio GDO | PK07 | private_label | 6.12 | 6.19 |
| Nocellara | DO | intere GDO | PK01 | GDO | 5.45 | 5.57 |
| Nocellara | DO | intere GDO | PK01 | distributore | 5.39 | 5.6 |
| Nocellara | DO | intere GDO | PK01 | private_label | 5.39 | 5.67 |
| Nocellara | DO | intere GDO | PK02 | GDO | 4.88 | 4.93 |
| Nocellara | DO | intere GDO | PK02 | distributore | 4.83 | 4.96 |
| Nocellara | DO | intere GDO | PK02 | private_label | 4.83 | 5.01 |
| Nocellara | DO | schiacciate GDO | PK01 | GDO | 5.83 | 5.94 |
| Nocellara | DO | schiacciate GDO | PK01 | distributore | 5.77 | 5.97 |
| Nocellara | DO | schiacciate GDO | PK01 | private_label | 5.77 | 6.04 |
| Nocellara | DO | schiacciate GDO | PK02 | GDO | 5.26 | 5.3 |
| Nocellara | DO | schiacciate GDO | PK02 | distributore | 5.2 | 5.32 |
| Nocellara | DO | schiacciate GDO | PK02 | private_label | 5.2 | 5.38 |
| Nocellara | GR | intere GDO | PK01 | GDO | 5.85 | 5.96 |
| Nocellara | GR | intere GDO | PK01 | distributore | 5.79 | 5.99 |
| Nocellara | GR | intere GDO | PK01 | private_label | 5.79 | 6.06 |
| Nocellara | GR | intere GDO | PK02 | GDO | 5.28 | 5.32 |
| Nocellara | GR | intere GDO | PK02 | distributore | 5.22 | 5.34 |
| Nocellara | GR | intere GDO | PK02 | private_label | 5.22 | 5.4 |
| Nocellara | GR | marinate GDO | PK01 | GDO | 6.33 | 6.43 |
| Nocellara | GR | marinate GDO | PK01 | distributore | 6.26 | 6.46 |
| Nocellara | GR | marinate GDO | PK01 | private_label | 6.26 | 6.53 |
| Nocellara | GR | marinate GDO | PK02 | GDO | 5.77 | 5.78 |
| Nocellara | GR | marinate GDO | PK02 | distributore | 5.71 | 5.81 |
| Nocellara | GR | marinate GDO | PK02 | private_label | 5.71 | 5.88 |
| Nocellara | GR | denocciolate GDO | PK01 | GDO | 7.28 | 7.35 |
| Nocellara | GR | denocciolate GDO | PK01 | distributore | 7.2 | 7.39 |
| Nocellara | GR | denocciolate GDO | PK01 | private_label | 7.2 | 7.47 |
| Nocellara | GR | denocciolate GDO | PK02 | distributore | 6.65 | 6.74 |
| Nocellara | GR | denocciolate GDO | PK02 | private_label | 6.65 | 6.82 |
| Nocellara | SS | intere GDO | PK01 | GDO | 6.89 | 6.96 |
| Nocellara | SS | intere GDO | PK01 | distributore | 6.82 | 7.0 |
| Nocellara | SS | intere GDO | PK01 | private_label | 6.82 | 7.08 |
| Nocellara | SS | intere GDO | PK02 | distributore | 6.25 | 6.35 |
| Nocellara | SS | intere GDO | PK02 | private_label | 6.25 | 6.42 |
| Nocellara | SV | intere GDO | PK01 | GDO | 5.81 | 5.92 |
| Nocellara | SV | intere GDO | PK01 | distributore | 5.75 | 5.96 |
| Nocellara | SV | intere GDO | PK01 | private_label | 5.75 | 6.02 |
| Nocellara | SV | intere GDO | PK02 | GDO | 5.24 | 5.28 |
| Nocellara | SV | intere GDO | PK02 | distributore | 5.18 | 5.31 |
| Nocellara | SV | intere GDO | PK02 | private_label | 5.18 | 5.37 |
| Nocellara | SV | denocciolate GDO | PK01 | GDO | 7.24 | 7.31 |
| Nocellara | SV | denocciolate GDO | PK01 | distributore | 7.16 | 7.34 |
| Nocellara | SV | denocciolate GDO | PK01 | private_label | 7.16 | 7.42 |
| Nocellara | SV | denocciolate GDO | PK02 | distributore | 6.6 | 6.7 |
| Nocellara | SV | denocciolate GDO | PK02 | private_label | 6.6 | 6.77 |
| Nocellara | SV | condite GDO | PK01 | GDO | 7.77 | 7.82 |
| Nocellara | SV | condite GDO | PK01 | distributore | 7.69 | 7.86 |
| Nocellara | SV | condite GDO | PK01 | private_label | 7.69 | 7.94 |
| Nocellara | SV | condite GDO | PK02 | distributore | 7.12 | 7.21 |
| Nocellara | SV | condite GDO | PK02 | private_label | 7.12 | 7.29 |
| Nocellara | SV | pate GDO | PK09 | GDO | 9.88 | 10.16 |
| Nocellara | SV | pate GDO | PK09 | distributore | 9.78 | 10.22 |
| Nocellara | SV | pate GDO | PK09 | private_label | 9.78 | 10.33 |
| Nocellara | SV | pate GDO | PK10 | distributore | 7.37 | 7.45 |
| Nocellara | SV | pate GDO | PK10 | private_label | 7.37 | 7.53 |
| Cerignola | CA | intere GDO | PK01 | GDO | 6.19 | 6.29 |
| Cerignola | CA | intere GDO | PK01 | distributore | 6.12 | 6.32 |
| Cerignola | CA | intere GDO | PK01 | private_label | 6.12 | 6.39 |
| Cerignola | CA | intere GDO | PK02 | GDO | 5.52 | 5.55 |
| Cerignola | CA | intere GDO | PK02 | distributore | 5.46 | 5.58 |
| Cerignola | CA | intere GDO | PK02 | private_label | 5.46 | 5.64 |
| Cerignola | CA | denocciolate GDO | PK01 | GDO | 7.66 | 7.72 |
| Cerignola | CA | denocciolate GDO | PK01 | distributore | 7.58 | 7.76 |
| Cerignola | CA | denocciolate GDO | PK01 | private_label | 7.58 | 7.84 |
| Cerignola | CA | denocciolate GDO | PK02 | distributore | 6.93 | 7.01 |
| Cerignola | CA | denocciolate GDO | PK02 | private_label | 6.93 | 7.09 |
| Cerignola | CA | affettate GDO | PK01 | GDO | 8.15 | 8.19 |
| Cerignola | CA | affettate GDO | PK01 | distributore | 8.06 | 8.23 |
| Cerignola | CA | affettate GDO | PK01 | private_label | 8.06 | 8.32 |
| Cerignola | CA | affettate GDO | PK02 | distributore | 7.41 | 7.49 |
| Cerignola | CA | affettate GDO | PK02 | private_label | 7.41 | 7.57 |
| Cerignola | GR | intere GDO | PK01 | GDO | 6.24 | 6.34 |
| Cerignola | GR | intere GDO | PK01 | distributore | 6.17 | 6.38 |
| Cerignola | GR | intere GDO | PK01 | private_label | 6.17 | 6.44 |
| Cerignola | GR | intere GDO | PK02 | GDO | 5.68 | 5.7 |
| Cerignola | GR | intere GDO | PK02 | distributore | 5.62 | 5.73 |
| Cerignola | GR | intere GDO | PK02 | private_label | 5.62 | 5.79 |
| Cerignola | GR | marinate GDO | PK01 | GDO | 6.74 | 6.82 |
| Cerignola | GR | marinate GDO | PK01 | distributore | 6.67 | 6.86 |
| Cerignola | GR | marinate GDO | PK01 | private_label | 6.67 | 6.93 |
| Cerignola | GR | marinate GDO | PK02 | GDO | 6.17 | 6.18 |
| Cerignola | GR | marinate GDO | PK02 | distributore | 6.1 | 6.21 |
| Cerignola | GR | marinate GDO | PK02 | private_label | 6.1 | 6.28 |
| Cerignola | GR | denocciolate GDO | PK01 | GDO | 7.78 | 7.83 |
| Cerignola | GR | denocciolate GDO | PK01 | distributore | 7.7 | 7.87 |
| Cerignola | GR | denocciolate GDO | PK01 | private_label | 7.7 | 7.96 |
| Cerignola | GR | denocciolate GDO | PK02 | distributore | 7.13 | 7.22 |
| Cerignola | GR | denocciolate GDO | PK02 | private_label | 7.13 | 7.3 |
| Cerignola | SV | intere GDO | PK01 | GDO | 6.22 | 6.32 |
| Cerignola | SV | intere GDO | PK01 | distributore | 6.15 | 6.36 |
| Cerignola | SV | intere GDO | PK01 | private_label | 6.15 | 6.43 |
| Cerignola | SV | intere GDO | PK02 | GDO | 5.66 | 5.68 |
| Cerignola | SV | intere GDO | PK02 | distributore | 5.6 | 5.71 |
| Cerignola | SV | intere GDO | PK02 | private_label | 5.6 | 5.77 |
| Cerignola | SV | denocciolate GDO | PK01 | GDO | 7.76 | 7.81 |
| Cerignola | SV | denocciolate GDO | PK01 | distributore | 7.68 | 7.85 |
| Cerignola | SV | denocciolate GDO | PK01 | private_label | 7.68 | 7.94 |
| Cerignola | SV | denocciolate GDO | PK02 | distributore | 7.11 | 7.2 |
| Cerignola | SV | denocciolate GDO | PK02 | private_label | 7.11 | 7.28 |
| Cerignola | SV | condite GDO | PK01 | GDO | 8.31 | 8.34 |
| Cerignola | SV | condite GDO | PK01 | distributore | 8.22 | 8.38 |
| Cerignola | SV | condite GDO | PK01 | private_label | 8.22 | 8.47 |
| Cerignola | SV | condite GDO | PK02 | distributore | 7.66 | 7.74 |
| Cerignola | SV | condite GDO | PK02 | private_label | 7.66 | 7.82 |
| Cerignola | SV | pate GDO | PK09 | GDO | 10.39 | 10.66 |
| Cerignola | SV | pate GDO | PK09 | distributore | 10.28 | 10.71 |
| Cerignola | SV | pate GDO | PK09 | private_label | 10.28 | 10.83 |
| Cerignola | SV | pate GDO | PK10 | distributore | 7.88 | 7.95 |
| Cerignola | SV | pate GDO | PK10 | private_label | 7.88 | 8.03 |
| Hojiblanca | CA | intere GDO | PK01 | GDO | 4.9 | 5.04 |
| Hojiblanca | CA | intere GDO | PK01 | distributore | 4.85 | 5.07 |
| Hojiblanca | CA | intere GDO | PK01 | private_label | 4.85 | 5.12 |
| Hojiblanca | CA | intere GDO | PK02 | GDO | 4.23 | 4.3 |
| Hojiblanca | CA | intere GDO | PK02 | distributore | 4.18 | 4.32 |
| Hojiblanca | CA | intere GDO | PK02 | private_label | 4.18 | 4.37 |
| Hojiblanca | CA | denocciolate GDO | PK01 | GDO | 6.04 | 6.14 |
| Hojiblanca | CA | denocciolate GDO | PK01 | distributore | 5.97 | 6.18 |
| Hojiblanca | CA | denocciolate GDO | PK01 | private_label | 5.97 | 6.24 |
| Hojiblanca | CA | denocciolate GDO | PK02 | GDO | 5.37 | 5.4 |
| Hojiblanca | CA | denocciolate GDO | PK02 | distributore | 5.31 | 5.43 |
| Hojiblanca | CA | denocciolate GDO | PK02 | private_label | 5.31 | 5.49 |
| Hojiblanca | CA | affettate GDO | PK01 | GDO | 6.45 | 6.54 |
| Hojiblanca | CA | affettate GDO | PK01 | distributore | 6.38 | 6.57 |
| Hojiblanca | CA | affettate GDO | PK01 | private_label | 6.38 | 6.65 |
| Hojiblanca | CA | affettate GDO | PK02 | GDO | 5.78 | 5.8 |
| Hojiblanca | CA | affettate GDO | PK02 | distributore | 5.72 | 5.83 |
| Hojiblanca | CA | affettate GDO | PK02 | private_label | 5.72 | 5.89 |
| Hojiblanca | GR | intere GDO | PK01 | GDO | 4.98 | 5.12 |
| Hojiblanca | GR | intere GDO | PK01 | distributore | 4.93 | 5.15 |
| Hojiblanca | GR | intere GDO | PK01 | private_label | 4.93 | 5.2 |
| Hojiblanca | GR | intere GDO | PK02 | GDO | 4.41 | 4.48 |
| Hojiblanca | GR | intere GDO | PK02 | distributore | 4.36 | 4.5 |
| Hojiblanca | GR | intere GDO | PK02 | private_label | 4.36 | 4.55 |
| Hojiblanca | GR | marinate GDO | PK01 | GDO | 5.44 | 5.56 |
| Hojiblanca | GR | marinate GDO | PK01 | distributore | 5.38 | 5.59 |
| Hojiblanca | GR | marinate GDO | PK01 | private_label | 5.38 | 5.65 |
| Hojiblanca | GR | marinate GDO | PK02 | GDO | 4.87 | 4.92 |
| Hojiblanca | GR | marinate GDO | PK02 | distributore | 4.82 | 4.94 |
| Hojiblanca | GR | marinate GDO | PK02 | private_label | 4.82 | 5.0 |
| Hojiblanca | GR | denocciolate GDO | PK01 | GDO | 6.19 | 6.29 |
| Hojiblanca | GR | denocciolate GDO | PK01 | distributore | 6.12 | 6.33 |
| Hojiblanca | GR | denocciolate GDO | PK01 | private_label | 6.12 | 6.4 |
| Hojiblanca | GR | denocciolate GDO | PK02 | GDO | 5.63 | 5.65 |
| Hojiblanca | GR | denocciolate GDO | PK02 | distributore | 5.57 | 5.68 |
| Hojiblanca | GR | denocciolate GDO | PK02 | private_label | 5.57 | 5.74 |
| Hojiblanca | SV | intere GDO | PK01 | GDO | 4.9 | 5.04 |
| Hojiblanca | SV | intere GDO | PK01 | distributore | 4.85 | 5.07 |
| Hojiblanca | SV | intere GDO | PK01 | private_label | 4.85 | 5.12 |
| Hojiblanca | SV | intere GDO | PK02 | GDO | 4.33 | 4.4 |
| Hojiblanca | SV | intere GDO | PK02 | distributore | 4.28 | 4.42 |
| Hojiblanca | SV | intere GDO | PK02 | private_label | 4.28 | 4.47 |
| Hojiblanca | SV | denocciolate GDO | PK01 | GDO | 6.09 | 6.2 |
| Hojiblanca | SV | denocciolate GDO | PK01 | distributore | 6.02 | 6.23 |
| Hojiblanca | SV | denocciolate GDO | PK01 | private_label | 6.02 | 6.3 |
| Hojiblanca | SV | denocciolate GDO | PK02 | GDO | 5.53 | 5.55 |
| Hojiblanca | SV | denocciolate GDO | PK02 | distributore | 5.47 | 5.58 |
| Hojiblanca | SV | denocciolate GDO | PK02 | private_label | 5.47 | 5.64 |
| Hojiblanca | SV | condite GDO | PK01 | GDO | 6.58 | 6.67 |
| Hojiblanca | SV | condite GDO | PK01 | distributore | 6.51 | 6.71 |
| Hojiblanca | SV | condite GDO | PK01 | private_label | 6.51 | 6.78 |
| Hojiblanca | SV | condite GDO | PK02 | GDO | 6.02 | 6.03 |
| Hojiblanca | SV | condite GDO | PK02 | distributore | 5.95 | 6.06 |
| Hojiblanca | SV | condite GDO | PK02 | private_label | 5.95 | 6.13 |
| Hojiblanca | SV | pate GDO | PK09 | GDO | 8.76 | 9.07 |
| Hojiblanca | SV | pate GDO | PK09 | distributore | 8.67 | 9.12 |
| Hojiblanca | SV | pate GDO | PK09 | private_label | 8.67 | 9.22 |
| Hojiblanca | SV | pate GDO | PK10 | distributore | 6.25 | 6.36 |
| Hojiblanca | SV | pate GDO | PK10 | private_label | 6.25 | 6.42 |
| Manzanilla | CA | intere GDO | PK01 | GDO | 4.93 | 5.07 |
| Manzanilla | CA | intere GDO | PK01 | distributore | 4.88 | 5.1 |
| Manzanilla | CA | intere GDO | PK01 | private_label | 4.88 | 5.15 |
| Manzanilla | CA | intere GDO | PK02 | GDO | 4.26 | 4.33 |
| Manzanilla | CA | intere GDO | PK02 | distributore | 4.21 | 4.35 |
| Manzanilla | CA | intere GDO | PK02 | private_label | 4.21 | 4.4 |
| Manzanilla | CA | denocciolate GDO | PK01 | GDO | 6.08 | 6.18 |
| Manzanilla | CA | denocciolate GDO | PK01 | distributore | 6.01 | 6.21 |
| Manzanilla | CA | denocciolate GDO | PK01 | private_label | 6.01 | 6.28 |
| Manzanilla | CA | denocciolate GDO | PK02 | GDO | 5.41 | 5.44 |
| Manzanilla | CA | denocciolate GDO | PK02 | distributore | 5.35 | 5.47 |
| Manzanilla | CA | denocciolate GDO | PK02 | private_label | 5.35 | 5.53 |
| Manzanilla | CA | affettate GDO | PK01 | GDO | 6.49 | 6.58 |
| Manzanilla | CA | affettate GDO | PK01 | distributore | 6.42 | 6.61 |
| Manzanilla | CA | affettate GDO | PK01 | private_label | 6.42 | 6.69 |
| Manzanilla | CA | affettate GDO | PK02 | GDO | 5.82 | 5.84 |
| Manzanilla | CA | affettate GDO | PK02 | distributore | 5.76 | 5.87 |
| Manzanilla | CA | affettate GDO | PK02 | private_label | 5.76 | 5.93 |
| Manzanilla | GR | intere GDO | PK01 | GDO | 5.01 | 5.15 |
| Manzanilla | GR | intere GDO | PK01 | distributore | 4.95 | 5.18 |
| Manzanilla | GR | intere GDO | PK01 | private_label | 4.95 | 5.23 |
| Manzanilla | GR | intere GDO | PK02 | GDO | 4.44 | 4.5 |
| Manzanilla | GR | intere GDO | PK02 | distributore | 4.39 | 4.53 |
| Manzanilla | GR | intere GDO | PK02 | private_label | 4.39 | 4.58 |
| Manzanilla | GR | marinate GDO | PK01 | GDO | 5.47 | 5.59 |
| Manzanilla | GR | marinate GDO | PK01 | distributore | 5.41 | 5.62 |
| Manzanilla | GR | marinate GDO | PK01 | private_label | 5.41 | 5.68 |
| Manzanilla | GR | marinate GDO | PK02 | GDO | 4.9 | 4.95 |
| Manzanilla | GR | marinate GDO | PK02 | distributore | 4.85 | 4.97 |
| Manzanilla | GR | marinate GDO | PK02 | private_label | 4.85 | 5.03 |
| Manzanilla | GR | denocciolate GDO | PK01 | GDO | 6.23 | 6.33 |
| Manzanilla | GR | denocciolate GDO | PK01 | distributore | 6.16 | 6.36 |
| Manzanilla | GR | denocciolate GDO | PK01 | private_label | 6.16 | 6.43 |
| Manzanilla | GR | denocciolate GDO | PK02 | GDO | 5.66 | 5.69 |
| Manzanilla | GR | denocciolate GDO | PK02 | distributore | 5.6 | 5.72 |
| Manzanilla | GR | denocciolate GDO | PK02 | private_label | 5.6 | 5.78 |
| Manzanilla | SV | intere GDO | PK01 | GDO | 4.93 | 5.07 |
| Manzanilla | SV | intere GDO | PK01 | distributore | 4.88 | 5.1 |
| Manzanilla | SV | intere GDO | PK01 | private_label | 4.88 | 5.15 |
| Manzanilla | SV | intere GDO | PK02 | GDO | 4.36 | 4.43 |
| Manzanilla | SV | intere GDO | PK02 | distributore | 4.31 | 4.45 |
| Manzanilla | SV | intere GDO | PK02 | private_label | 4.31 | 4.5 |
| Manzanilla | SV | denocciolate GDO | PK01 | GDO | 6.13 | 6.23 |
| Manzanilla | SV | denocciolate GDO | PK01 | distributore | 6.06 | 6.27 |
| Manzanilla | SV | denocciolate GDO | PK01 | private_label | 6.06 | 6.34 |
| Manzanilla | SV | denocciolate GDO | PK02 | GDO | 5.57 | 5.59 |
| Manzanilla | SV | denocciolate GDO | PK02 | distributore | 5.51 | 5.62 |
| Manzanilla | SV | denocciolate GDO | PK02 | private_label | 5.51 | 5.68 |
| Manzanilla | SV | condite GDO | PK01 | GDO | 6.62 | 6.71 |
| Manzanilla | SV | condite GDO | PK01 | distributore | 6.55 | 6.75 |
| Manzanilla | SV | condite GDO | PK01 | private_label | 6.55 | 6.82 |
| Manzanilla | SV | condite GDO | PK02 | GDO | 6.06 | 6.07 |
| Manzanilla | SV | condite GDO | PK02 | distributore | 5.99 | 6.1 |
| Manzanilla | SV | condite GDO | PK02 | private_label | 5.99 | 6.17 |
| Manzanilla | SV | pate GDO | PK09 | GDO | 8.8 | 9.11 |
| Manzanilla | SV | pate GDO | PK09 | distributore | 8.71 | 9.16 |
| Manzanilla | SV | pate GDO | PK09 | private_label | 8.71 | 9.26 |
| Manzanilla | SV | pate GDO | PK10 | distributore | 6.29 | 6.39 |
| Manzanilla | SV | pate GDO | PK10 | private_label | 6.29 | 6.46 |
| Manzanilla | SV | ripiene GDO | PK01 | GDO | 6.76 | 6.84 |
| Manzanilla | SV | ripiene GDO | PK01 | distributore | 6.69 | 6.88 |
| Manzanilla | SV | ripiene GDO | PK01 | private_label | 6.69 | 6.95 |
| Manzanilla | SV | ripiene GDO | PK02 | GDO | 6.19 | 6.2 |
| Manzanilla | SV | ripiene GDO | PK02 | distributore | 6.12 | 6.23 |
| Manzanilla | SV | ripiene GDO | PK02 | private_label | 6.12 | 6.3 |
| Kalamon | GR | intere GDO | PK01 | GDO | 5.85 | 5.97 |
| Kalamon | GR | intere GDO | PK01 | distributore | 5.79 | 6.0 |
| Kalamon | GR | intere GDO | PK01 | private_label | 5.79 | 6.06 |
| Kalamon | GR | intere GDO | PK02 | GDO | 5.29 | 5.32 |
| Kalamon | GR | intere GDO | PK02 | distributore | 5.23 | 5.35 |
| Kalamon | GR | intere GDO | PK02 | private_label | 5.23 | 5.41 |
| Kalamon | GR | marinate GDO | PK01 | GDO | 6.34 | 6.43 |
| Kalamon | GR | marinate GDO | PK01 | distributore | 6.27 | 6.47 |
| Kalamon | GR | marinate GDO | PK01 | private_label | 6.27 | 6.54 |
| Kalamon | GR | marinate GDO | PK02 | GDO | 5.77 | 5.79 |
| Kalamon | GR | marinate GDO | PK02 | distributore | 5.71 | 5.82 |
| Kalamon | GR | marinate GDO | PK02 | private_label | 5.71 | 5.88 |
| Kalamon | GR | denocciolate GDO | PK01 | GDO | 7.29 | 7.36 |
| Kalamon | GR | denocciolate GDO | PK01 | distributore | 7.21 | 7.4 |
| Kalamon | GR | denocciolate GDO | PK01 | private_label | 7.21 | 7.48 |
| Kalamon | GR | denocciolate GDO | PK02 | distributore | 6.66 | 6.75 |
| Kalamon | GR | denocciolate GDO | PK02 | private_label | 6.66 | 6.82 |
| Kalamon | SS | intere GDO | PK01 | GDO | 6.89 | 6.97 |
| Kalamon | SS | intere GDO | PK01 | distributore | 6.82 | 7.01 |
| Kalamon | SS | intere GDO | PK01 | private_label | 6.82 | 7.09 |
| Kalamon | SS | intere GDO | PK02 | distributore | 6.26 | 6.36 |
| Kalamon | SS | intere GDO | PK02 | private_label | 6.26 | 6.43 |
| Chalkidiki | GR | intere GDO | PK01 | GDO | 5.36 | 5.49 |
| Chalkidiki | GR | intere GDO | PK01 | distributore | 5.3 | 5.52 |
| Chalkidiki | GR | intere GDO | PK01 | private_label | 5.3 | 5.58 |
| Chalkidiki | GR | intere GDO | PK02 | GDO | 4.8 | 4.85 |
| Chalkidiki | GR | intere GDO | PK02 | distributore | 4.75 | 4.87 |
| Chalkidiki | GR | intere GDO | PK02 | private_label | 4.75 | 4.93 |
| Chalkidiki | GR | marinate GDO | PK01 | GDO | 5.83 | 5.95 |
| Chalkidiki | GR | marinate GDO | PK01 | distributore | 5.77 | 5.98 |
| Chalkidiki | GR | marinate GDO | PK01 | private_label | 5.77 | 6.04 |
| Chalkidiki | GR | marinate GDO | PK02 | GDO | 5.27 | 5.3 |
| Chalkidiki | GR | marinate GDO | PK02 | distributore | 5.21 | 5.33 |
| Chalkidiki | GR | marinate GDO | PK02 | private_label | 5.21 | 5.39 |
| Chalkidiki | GR | denocciolate GDO | PK01 | GDO | 6.68 | 6.76 |
| Chalkidiki | GR | denocciolate GDO | PK01 | distributore | 6.61 | 6.8 |
| Chalkidiki | GR | denocciolate GDO | PK01 | private_label | 6.61 | 6.87 |
| Chalkidiki | GR | denocciolate GDO | PK02 | GDO | 6.11 | 6.12 |
| Chalkidiki | GR | denocciolate GDO | PK02 | distributore | 6.04 | 6.15 |
| Chalkidiki | GR | denocciolate GDO | PK02 | private_label | 6.04 | 6.22 |
| Chalkidiki | SS | intere GDO | PK01 | GDO | 6.23 | 6.33 |
| Chalkidiki | SS | intere GDO | PK01 | distributore | 6.16 | 6.36 |
| Chalkidiki | SS | intere GDO | PK01 | private_label | 6.16 | 6.43 |
| Chalkidiki | SS | intere GDO | PK02 | GDO | 5.66 | 5.68 |
| Chalkidiki | SS | intere GDO | PK02 | distributore | 5.6 | 5.71 |
| Chalkidiki | SS | intere GDO | PK02 | private_label | 5.6 | 5.78 |
| Chalkidiki | SV | intere GDO | PK01 | GDO | 5.3 | 5.43 |
| Chalkidiki | SV | intere GDO | PK01 | distributore | 5.24 | 5.46 |
| Chalkidiki | SV | intere GDO | PK01 | private_label | 5.24 | 5.52 |
| Chalkidiki | SV | intere GDO | PK02 | GDO | 4.74 | 4.79 |
| Chalkidiki | SV | intere GDO | PK02 | distributore | 4.69 | 4.81 |
| Chalkidiki | SV | intere GDO | PK02 | private_label | 4.69 | 4.87 |
| Chalkidiki | SV | denocciolate GDO | PK01 | GDO | 6.6 | 6.69 |
| Chalkidiki | SV | denocciolate GDO | PK01 | distributore | 6.53 | 6.72 |
| Chalkidiki | SV | denocciolate GDO | PK01 | private_label | 6.53 | 6.8 |
| Chalkidiki | SV | denocciolate GDO | PK02 | GDO | 6.03 | 6.04 |
| Chalkidiki | SV | denocciolate GDO | PK02 | distributore | 5.96 | 6.08 |
| Chalkidiki | SV | denocciolate GDO | PK02 | private_label | 5.96 | 6.14 |
| Chalkidiki | SV | condite GDO | PK01 | GDO | 7.11 | 7.18 |
| Chalkidiki | SV | condite GDO | PK01 | distributore | 7.03 | 7.22 |
| Chalkidiki | SV | condite GDO | PK01 | private_label | 7.03 | 7.3 |
| Chalkidiki | SV | condite GDO | PK02 | distributore | 6.47 | 6.57 |
| Chalkidiki | SV | condite GDO | PK02 | private_label | 6.47 | 6.64 |
| Chalkidiki | SV | pate GDO | PK09 | GDO | 9.26 | 9.56 |
| Chalkidiki | SV | pate GDO | PK09 | distributore | 9.16 | 9.61 |
| Chalkidiki | SV | pate GDO | PK09 | private_label | 9.16 | 9.71 |
| Chalkidiki | SV | pate GDO | PK10 | distributore | 6.75 | 6.84 |
| Chalkidiki | SV | pate GDO | PK10 | private_label | 6.75 | 6.92 |
| Chalkidiki | SV | ripiene GDO | PK01 | GDO | 7.18 | 7.25 |
| Chalkidiki | SV | ripiene GDO | PK01 | distributore | 7.1 | 7.29 |
| Chalkidiki | SV | ripiene GDO | PK01 | private_label | 7.1 | 7.37 |
| Chalkidiki | SV | ripiene GDO | PK02 | distributore | 6.55 | 6.64 |
| Chalkidiki | SV | ripiene GDO | PK02 | private_label | 6.55 | 6.71 |

### 20.5 Nuovo collo di bottiglia: calibri e campagna annuale

Calcolo CDF lognormale pesata per massa (CV .20, medie cultivar del seed, nessun altro modificatore, condizionato ai frutti nel calibro mensa). Per tre silos uguali capacità c, frazioni f_i, input massimo = min(c/f_i), utilizzo su 3c = 1/(3 max f_i). È uno scenario monovarietale, non previsione dei calibri reali; idoneità sanitaria indipendente. Non equivale alla quota mensa agronomica del catalogo.

| Cultivar | Piccolo % | Medio % | Grande % | Utilizzo max % | Input max blocco XL t |
| --- | --- | --- | --- | --- | --- |
| Nocellara | 0.7 | 8.3 | 91.1 | 36.6 | 82.3 |
| Cerignola | 0.0 | 0.2 | 99.8 | 33.4 | 75.1 |
| Hojiblanca | 41.5 | 42.0 | 16.5 | 79.4 | 178.6 |
| Manzanilla | 41.5 | 42.0 | 16.5 | 79.4 | 178.6 |
| Kalamon | 14.6 | 39.2 | 46.2 | 72.2 | 162.4 |
| Chalkidiki | 0.1 | 2.5 | 97.4 | 34.2 | 77.0 |

Conclusione: il silo grande può saturarsi mentre gli altri sono vuoti. Non cambiare la regola dei blocchi da tre approvata. Correzione A: capacità vendibile e forecast acquisti da vincolo per calibro/cultivar, non da somma nominale; consentire carico parziale e stop automatico quando il collo di bottiglia è raggiunto. Acquisti multi-cultivar solo con silos compatibili distinti. Non obbligare a comprare altri moduli per riempire tutti i silos e non perdere olive proprie. Conservare canale alternativo reale (olio, vendita fresca, contoterzi autorizzato). Valutare mix di cultivar e taglie, non aggiungere calibro flessibile senza consenso. Residuo precedente occupa capacità. R&D e COO non moltiplicano volume/ciclo. Questo è il principale rischio economico nuovo.

### 20.6 Capitale circolante e qualità fresca

Scenario consegna sabato t=0, chiusura approvvigionamento domenica t=24h, stesso orario; nessun ritardo confezionamento/spedizione (ottimistico). Mercoledì t=96, giovedì t=120. CA richiede inoltre ST, quindi riga è limite inferiore.

| Metodo | Pronto ore da sabato | Incasso GDO minimo ore | Dopo saldo mercoledì 96h | Dopo saldo giovedì 120h |
| --- | --- | --- | --- | --- |
| DO | 45 | 117 | sì | no |
| CA | 52 | 124 | sì | sì |
| SS | 66 | 138 | sì | sì |
| SV | 73 | 145 | sì | sì |
| GR | 94 | 166 | sì | sì |

Il credito commerciale non finanzia automaticamente il ciclo fino a GDO. A: preventivo mostra anticipo, costo residuo, saldo, earliest cash-in e gap cumulativo; non considerare ordini non accettati come incassi. Non modificare la scadenza del giovedì o durata biologica per risolvere la finanza. Fido e riserva cassa reali; niente acquisti automatici oltre fondi. Test coda FIFO: 90t su CR-S o FR-S =45h; ultima tranche attende circa45h se consegna simultanea. h fisico con salute e macchina perfette, k=.010, manuale: exp(−.45)=.638; scavallante damage2: exp(−.90)=.407. Con portata M6t/h, 15h, .861/.741. La coda non deve essere stock infinito gratis. A: stima ETA ultima tranche e qualità per consegna; accettare per tranche reali, priorità FEFO quando compatibile; warn prima di scendere sotto Qmin; stop per impossibilità fisica, non imporre qualità garantita. Nessun nuovo magazzino.

### 20.7 Accessibilità industriale e prezzi strutturali

Scenario FR-S affitto 1000 m², Picual a .567€/kg, resa massica22%, Q90 prezzo sfuso 4.1153 €/L, 45h disponibili, capex FR65k+inox L25k, filtro .04/L, manutenzione FR1.5%, canone30k/annata. Tutto venduto, trasporto/commissioni/imposte/overhead/deposito/manutenzione inox esclusi: limite superiore, non business plan. Costo capitale illustrativo 15% su20 annate, non tasso obbligatorio. Cauzione 7.5k una tantum. Non confondere cash flow e costo opportunità.

| Utilizzo | Litri | Ricavi € | Contributo € | Dopo canone e manut. € | Dopo costo capitale € | Prezzo pareggio economico €/L |
| --- | --- | --- | --- | --- | --- | --- |
| 35% | 7566 | 31134 | 8561 | -22414 | -36792 | 8.98 |
| 65% | 14050 | 57821 | 15899 | -15076 | -29454 | 6.21 |
| 90% | 19454 | 80060 | 22014 | -8961 | -23339 | 5.31 |
| 100% | 21616 | 88955 | 24461 | -6514 | -20893 | 5.08 |

Una FR piccola che occupa solo una frazione di 750m² soffre il canone minimo. Non aumentare indiscriminatamente il prezzo Picual né abbassare l'affitto approvato. A: per startup agricoltura/conto terzi e semilavorato acquistato o impianto condiviso con più linee (solo proprie attività autorizzate), selezionare investimento dal break-even e dalla domanda realmente ottenibile. Non creare fabbrica gratuita o bonus. Se playtest dimostra nessuna via d'ingresso, revisione esplicita del minimo immobiliare o servizio industriale contoterzi NPC con tariffa/capacità calibrate; oggi il contoterzismo industriale non ha un seed completo, quindi non prometterlo come soluzione già funzionante. Rischio da testare prima di live. Layout integrato 1000m² FR-S150+CR-M50+2 blocchi M110+IM-M110+CF-M120+2 inox L48+pack M30+finiti M80=698m², 52 liberi. Capacità mensa nominale90t, non 90t garantite; olio100kL. FR-L su45h 675t; resa Picual22%→162.118L, >100.000L inox, occorre spedire o confezionare in parallelo e rispettare output tranche. Non simulare linee indipendenti da buffer.

### 20.8 Progressione e rischio di arbitraggio

| Acquisto n | Immobile fattore | Terreno stessa categoria fattore (count=n−1, S<=.5) |
| --- | --- | --- |
| 1 | 1.0 | 1.0 |
| 2 | 1.0 | 1.062 |
| 3 | 1.0 | 1.404 |
| 4 | 1.05 | 2.548 |
| 5 | 1.1 | 6.821 |
| 10 | 1.35 | 2147897.469 |
| 20 | 1.85 | 1.01e+41 |
| 30 | 2.35 | 1.03e+118 |

Immobili curva moderata e senza doppio premio territoriale. Terreni curva molto forte stessa categoria, ma 100 categorie consentono diversificazione; non imporre un limite artificiale globale. Verificare crescita da capitale reinvestito e concentrazione, non presumere che curva per categoria basti. Linee: un FR-XL40t/h seguito da FR-S2t/h produce effective_count20, moltiplicatore exp(.025×20^1.6) = 20.43×. Per blocco XL→S, count15, fattore 6.71×. A: testare alternativa a denominatore fisso taglia M per famiglia (stesso premio relativo per qualsiasi taglia al medesimo storico, evita penalizzare acquisto piccolo dopo grande); nessun cambiamento definitivo senza stress. Non scontare rinnovo come espansione. P2P contatore storico incrementa, prezzo libero, prevenzione multiaccount. Il premio immobiliare non crea nuova garanzia bancaria. Beni e liquidità non generati alla vendita fittizia.

### 20.8a Coerenza tra domanda HoReCa e pallet minimi

Con budget annuo del cliente piccolo dal capitolo 12, anche un ordine aggregato annuale olio+mensa (massa olio ×.916) è inferiore a 480kg: gastronomia 291,6kg; ristorante 237,4kg; bar 50kg; hotel 474,8kg. Il pallet misto non risolve il vincolo. Questi clienti, se non hanno altra domanda compatibile, non possono essere trasformati in ordini standard HoReCa con il minimo attuale; non gonfiare il loro fabbisogno. A: forecast di eleggibilità prima delle campagne e alternative solo attraverso canali effettivamente abilitati (es. vendita diretta/ritiro se consentito). Prima del live decidere se mantenere HoReCa pallet intero escludendo clienti piccoli o consentire un canale colli con costo logistico e MOQ calibrati. Non introdurre automaticamente tale nuova regola.

### 20.9 Interazioni e gate P0/P1

| Interazione | Stato | Azione |
|---|---|---|
|Raccolta → calibro → silos → trattamento|coerente strutturalmente, rischio alto|forecast per singolo silo, proprietà residui, test saturazione|
|Raccolta → FR → inox → blend|coerente, buffer critico|tranche, cap, deterioramento, test classe peggiore|
|Semilavorato → pack → magazzino → vendita|coerente condizionata|BOM effettiva, CA/ST, slot reali e ordini|
|Resi giovedì → fusti/IBC|coerente|ledger ownership, prenotazione, retry, timestamp server|
|Acquisto → credito → GDO|gap temporale accertato|cash forecast e stress incasso ritardato|
|Marketing → CRM → domanda → stock|regola coerente, scala ignota|calibrare pool e supply, conversione, niente ricavi virtuali|
|Consorzi → gare → contributi|pagamenti e penali incompleti|P0 regole parziali, riserve, mancata consegna|
|R&D/manager → costi/capacità|cap definiti, basi costo mancanti|P0 componenti eleggibili, no bonus su silo/fermentazione|
|Immobili → finanza → progressione|moderata, entry cost elevato|stress startup, SAL e contatori|
|Vacanza → debiti e contratti|conflitto non risolto|P0 regole terzi e obbligazioni, no exploit|
|Logistica → trasporto|matrice mancante|P0 seed 48×48, simmetria e tratte|
|Migrazione asset|rischio alto|P0 mapping, snapshot, nessuna distruzione o duplicazione|

Diagnostiche precedenti: audit integrato 100/1.000/10.000 agenti e 260 annate usava pool condivisi e vecchie linee; non certifica il nuovo sistema. Simulazioni chimiche precedenti: h .98/.8/.6/.4 → Q mediana 97/91.3/80/70.3, EVO100/100/28.9/0%; con costi congelati margini GDO negativi 0/91.9/100/100%. È un alert sull'effetto qualità, non risultato del motore nuovo. R&D costi complessivi875.7M, durata61 annate per area, non prerequisito endgame: VAN dipende dalla scala effettiva, non garantire convenienza. I bonus devono operare sulle sole componenti riconciliate, non sul costo intero e sui sotto-costi insieme.

P0 simulazione integrata richiesta al repository: clock virtuale, 100/1k/10k aziende, orizzonte 26/52/104/260 annate, >=3 seed; archetipi agricolo, FR, mensa, confezionatore, verticale, consorzio; attivi/inattivi/vacanza, shock qualità, prezzi, vendite, tassi, credito, clima, competizione P2P, supply reale, pool individuali senza duplicati. Misurare VAN/TIR/ROIC/ROE, liquidità, default, concentrazione, asset inutilizzati, distribuzioni non medie soltanto, stock scaduto, inflazione monetaria netta e fonte/sink, CAC e margine, tempo UX. Non usare dati storici a pool condiviso come prova. Invarianti zero errori: massa (includere acqua/ingredienti/scarto), euro (partita doppia e flussi esterni), proprietà, stock non negativo, doppia vendita, area, campagna, capacità cliente, idempotenza, zero ricavi a conversione lead. Gate P1 calibratura curve prezzi e TIR, capex/ingombri CR/silo/interramento, usura, dinamiche provider, costi e durata reso, UX e bilanciamento premium. Non ottimizzare per un singolo seed o giocatore perfetto; holdout seed e stress con strategie non ottimali.

**Decisione di bilanciamento:** mantenere le regole approvate. Nel seed sperimentale applicare la classificazione preventivi con costi effettivi e tabella zero-sconto, forecast per calibro e gap di cassa, non prezzi garantiti. Non ridurre arbitrariamente CAPEX, affitto, materie prime, durata o R&D in assenza di prova di domanda/costi integrati. Un gioco con strategie rischiose e investimenti non convenienti non è per definizione sbilanciato; deve però esistere una via di ingresso praticabile per ogni ramo pubblicizzato. Questa non è ancora dimostrata per la piccola industria pura. La semplificazione è sufficiente per passare alla UX e al prototipo, non sufficiente per certificare assenza di overfitting o equilibrio di lungo periodo.

### 20.10 Provenienza e limiti del consolidamento

Archivio sorgente: 82 file, 72 contenuti distinti per SHA-256, 10 duplicati identici. Distribuzione: {'.md': 40, '.csv': 31, '.py': 3, '.zip': 7, '.pdf': 1}. PDF estraneo al progetto escluso. Archivi diagnostici verificati come ZIP, non equivalenti a codice produzione. Consolidamento selettivo dei requisiti e cataloghi attivi: non trascrizione integrale di ogni bozza; i parametri storici non risolti o non identificati con certezza restano gate. Tabelle prezzi, terreni e linee calcolate/trascritte dai CSV indicati; le diagnostiche vecchie non sono state rieseguite integralmente. Verifiche nuove eseguite tramite Python su dataset locali. Nessun test utenti, repository o multiplayer. Nessuna modifica alle fonti originali.

| Archivio diagnostico | File interni | Integrità ZIP |
| --- | --- | --- |
| Olive_Empire_v3.5.13_Diagnostica.zip | 9 | True |
| Olive_Empire_v3.5.10_Correzioni.zip | 8 | True |
| Olive_Empire_v3.5.19_Motore_Blend.zip | 26 | True |
| Olive_Empire_v3.5.18_Diagnostica.zip | 10 | True |
| Olive_Empire_v3.5.14_Diagnostica.zip | 8 | True |
| Olive_Empire_v3.5.15_Audit_Integrato.zip | 16 | True |
| Olive_Empire_v3.5.9_Stress_Test.zip | 32 | True |

Mappa di provenienza: manuale v1.2 (tempo, architettura, agronomia, finanza); v3.5.2 (UX, agronomia, fornitori, raccolta, credito); v3.5.3 (banca, integrità, traguardi, gruppo); v3.5.5–.6 (cultivar, costi, ricette, logistica); v3.5.7 (rinnovo); v3.5.8–.11 (distretti, capacità, fondiario); v3.5.12–.14 (commerciale, R&D, management); .13/.15 diagnostica; .16 catalogo100; .17 pool, consorzi, packaging e fiscalità; .18 prezzi e BOM; .19 chimica/CRM; .20 layout; .21 nuova industria, depositi e immobili. CSV attivi: OE_v3516_catalogo_100, OE_v358_distretti (solo denominatori), OE_v3510_linee_capacita (solo superstiti), listino_formati_canali, packaging. I file precedenti non sono input runtime necessari.

Fine specifica. Prima del live completare i gate espliciti, mantenendo un solo master e una configurazione seed versionata.
