# Olive Empire v3.5.22 — prototipo agronomico e stress test

## Stato
Questo pacchetto implementa un benchmark riproducibile, non il motore server definitivo. Il Master v3.5.21 resta invariato. Prezzi base, cultivar, densità, potenziali produttivi, peso varietale, qualità e registro distretti provengono dal Master. I coefficienti agronomici e i costi operativi aggiunti sono proposte di gameplay. I prodotti CO/FT sono astratti: le quantità non sono indicazioni per la coltivazione reale.

**Clima storico non acquisito:** l'accesso diretto all'API ha restituito un errore DNS; anche il tentativo tramite ricerca web/download non ha restituito dati. `clima_48_seed.csv` contiene 48 seed sintetici, coordinate centrali approssimate e un profilo mensile comune, non dati osservati. Non usare come climatologia definitiva. I percentili del seed sono teorici lognormali, non percentili empirici. La correlazione provvisoria è nazionale più locale; non è una stima delle correlazioni spaziali reali. L'importatore `importa_clima.py` è predisposto, ma non validato end-to-end con dati ricevuti.

## Esecuzione
Python 3.10+; dipendenze `numpy`, `pandas`, `scipy`, `requests`.

```
python -m pip install numpy pandas scipy requests
python agri_jobs.py
python motore.py --years 260 --seed 3522
```
Se il Master v3.5.21 è nella cartella padre, vengono riletti i dati varietali originali; altrimenti si usano i CSV inclusi. L'esecuzione riscrive i CSV di output. Conservare una copia dei risultati prima di una nuova esecuzione.

Per sostituire i seed con dati storici, in un ambiente con connessione e dopo verifica delle coordinate e dei termini d'uso del servizio:

```
python importa_clima.py
python motore.py --years 260 --seed 3522 --historical
```
L'importatore usa la rianalisi ERA5 via Open-Meteo (precipitazioni, massime/minime, ET0, 1991–2020). Cache per distretto; controlli su completezza, unità, duplicati e valori non validi. Pubblica il file complessivo soltanto quando tutti i distretti sono acquisiti. Crea inoltre climatologia annuale e mensile e metadati con coordinate richieste e restituite. Il percorso storico ricampiona congiuntamente la stessa annata per tutti i distretti, per preservare la co-movimentazione; usa i dati ET0 storici normalizzati al fabbisogno varietale di gioco. Le serie giornaliere sono aggregate in quattro sottoperiodi mensili, non simulazioni meteorologiche esatte al tick.

Riferimenti tecnici: https://open-meteo.com/en/docs/historical-weather-api ; https://iobc-wprs.org/ip-tools/general-and-crop-specific-ip-guidelines/olives/ ; https://www.fao.org/4/i2800e/i2800e.pdf . Nessun coefficiente numerico specifico del gameplay è presentato come ricavato da tali fonti.

## Regole consolidate dall'utente
- Mezzi propri o CT, niente modalità manuale separata. Il lavoro selettivo su chiome tradizionali rimane lavoro fisico manuale della squadra. Il trattore sposta residui con rimorchio, non pota. La potatrice è solo per chioma bassa compatibile.
- Attrezzature e trattori vincolati al distretto; selezione cumulativa di appezzamenti locali; dose per pianta, non tariffa o quantità fissa per ettaro. Nessun trasferimento ordinario fra distretti.
- Un'annata 168 ore reali, 365 giorni simulati. 52.142857 ore simulate/ora reale. Turno medio trattamenti 8 ore/giorno, raccolta 16; 17.380952 e 34.761905 ore operative per ora reale. Niente secondo moltiplicatore di tempo.
- Pioggia non ferma i lavori. Favorisce riserva e assorbimento dei concimi al suolo, senza crescita illimitata. Siccità limita acqua disponibile e causa stress termico residuo. In estate il deficit riduce crescita/ritenzione e salute, con memoria interannuale.
- Calibro dinamico per numero frutti/kg. Nessuna quota mensa garantita. Conservazione massa; sanitario non vendibile. Il prezzo fresco base non è differenziato per calibro: vale categoria mensa/olio, come nel Master, con eventuali premi Q da integrare separatamente.

## Parametri proposti (benchmark)
- `catalogo_mezzi_tariffe.csv`: compatibilità minima S/M/L, prezzo, portata, ore di utilizzo, costi e vita utile. S/M/L corrispondono a usato/compatto/professionale. Una macchina e un attrezzo per job, lock da implementare nel server. Setup 0.5 ore operative per mezzo assegnato al job. Refill 0.15h spandiconcime, 0.20h atomizzatore. Field rate senza refill; portata moltiplicata per tecnologia. I contenitori concimi e volume vettore sono parametri astratti, non nuovi inventari. Nessuna maggiorazione CT sovrapposta ai mezzi propri.
- CT economico/ordinario/rapido: S/M/L; tariffe concimazione 55/65/80, fito 75/90/110, trincia 70/85/105 EUR/ha T, scalate per tecnologia. Benchmark usa CT ordinario con disponibilità sufficiente e senza attesa NPC; gli altri servizi sono quotabili, non testati come politiche separate.
- Potatura selettiva ordinaria: squadra 4, 0.10 ha/team-h, EUR50/h lavoro e EUR2/h strumenti. Rimorchio 3/6/12t, 1.5h/corsa, carico 0.25h/ha, residui 1.5t/ha. CT T 700 EUR/ha. Intensità leggera/intensa/riforma mantengono prezzi e modificatori Master; benchmark usa solo ordinaria biennale. I/S servizio 350/280 EUR/ha, o potatrice L 51 EUR/h e 1.2 ha/h prima del coefficiente tecnologico. I costi di movimentazione sono intra-distretto, non una flotta merci.
- Raccolta mensa: stesso metodo agevolato per confrontare CT e proprietà (2 operatori + 1 supporto, 2 abbacchiatori, EUR340/306 per 8 ore); tecnica selettiva manuale acquistabile come servizio CT, ma non simulata nel benchmark. Metodo e qualità indipendenti dalla proprietà. Raccolta olio: scuotitore CT 750 EUR/ha, scavallante CT 850; proprio scuotitore M 70 EUR/h a 0.25 ha/h, L 100 EUR/h a 0.50 ha/h; scavallante 160 EUR/h a 0.75 ha/h. I costi delle squadre sono continui nel benchmark; arrotondamenti delle giornate, disponibilità e congestione del Master da integrare nel server.
- Acqua EUR0.25/m3 + servizio CT 0.15 o applicazione propria 0.03; irrigazione propria CAPEX 3500/ha, 15 annate, manutenzione 1%/annata. Portata 5 mm/giorno simulato per entrambe, efficienza 90%. Capacità suolo 100 mm, infiltrazione 85%, overflow perso. Quota ordinaria deriva dal bilancio stagionale medio +10% buffer, min80mm, max85% fabbisogno. Cap moltiplicato per 1 / .8 / .6 / .35 nelle classi normale / secca / siccità / estrema; soglie di precipitazione annua rispetto alla media .8/.65/.45. Stress diretto 0/.05/.12/.25. Nel benchmark regime determinato dal seed annuale: nel gioco il giocatore riceve la disponibilità irrigua, NON la pioggia futura esatta. La quota effettiva deve essere legata alle disponibilità regionali, non un diritto di compensare tutta la pioggia mancante. In historical mode è ancora un proxy, non un modello idrologico osservato.
- Salute persistente, alternanza da formula del Master, potatura biennale ordinaria, due assi Q. Prevenzione sanitaria semplificata a rischio composito per distretto. Effetto termico e siccità non duplicati con il vecchio F_management. Il numero di frutti, il peso e la classificazione sono separati; cap 1.5 potenziale tramite count. Il modello applica una maggiore sensibilità al calibro nelle cultivar mensa rispetto a quelle oleare, non una tolleranza alla siccità specifica per tutte le varietà.
- Curve dose e timing, dosi kg/pianta adulte, calendario cultivar nei CSV e codice. I sei interventi potenziali sono CO01, CO02 70/30, CO03, CO04 40/60. Programma di ritardo applica fattori espliciti all'efficacia, non un ritardo produttivo fisicamente simulato. Il planner EDF prova finestre spostate per cultivar e risorse non simultanee per concimi/fito/trincia; potatura e raccolta dimensionate separatamente, possibile conflitto residuo con rimorchio da risolvere nel motore server. Il benchmark assume i programmi non tardivi effettuati con efficacia temporale 100%. Il prezzo dei materiali include sconti CO esistenti, ipotizzando un acquisto per SKU/anno; trasporto e dinamica prezzi non inclusi.

## Risultati inclusi
- `test_report.csv`: 18.432 combinazioni, 260 annate ciascuna, 4.792.320 combinazioni-annata. 16 cultivar×tecnologia, 4 distretti per combinazione, 9 programmi, 4 dotazioni, 4 superfici, 2 sistemi irrigui. Stesso clima per distretto e annata per confronti appaiati. 4.863 scenari hanno margine medio negativo, in gran parte quelli trascurati o senza irrigazione. Solo 10 su 2.048 con programma completo. Non sono probabilità di fallimento.
- `stress_agronomico.csv`: una riga di statistiche aggregate per combinazione (non milioni di righe annuali).
- `riepilogo_cultivar.csv`: media dei quattro distretti, 50ha, mezzi M e irrigazione CT.
- `nocellara_serie.csv`: traiettorie annuali Castelvetrano, 50ha, mezzi M, irrigazione CT (o nessun prelievo nel programma senza irrigazione).
- `clima_48_seed.csv`, `profili_cultivar.csv`, `programmi.csv`, `catalogo_mezzi_tariffe.csv`, `calendario_lavorazioni.csv`: input e parametri.
- `agri_jobs.py`: test distretti, compatibilità, preventivo multiplo con kg/pianta e assenza di sovrapposizioni nel planner; `motore.py`: assert conservazione acqua e massa, limite irrigazione e intervallo suolo.

## Limiti da risolvere prima del Master definitivo
1. Climatologia ERA5 non scaricata. Verificare coordinate/dati, calibrare stagionalità, eventi di siccità/termici e limiti irrigui. Il seed comune tende a penalizzare eccessivamente l'olivicoltura non irrigua: 94.5% scenari senza irrigazione ha margine medio negativo. Non adottarlo come regola generale senza differenziare resistenza varietale e profondità utile del terreno.
2. Benchmark di impianti adulti a regime: non invecchia gli alberi per 260 anni e non simula rinnovi I/S, mortalità, CAPEX fondiario, debito, management, R&D, consorzi o qualità chimica dell'olio. I valori sono margini operativi su ricavi potenziali a prezzi base Q85, non utili netti, ROI fondiario o fatturato garantito. Domanda, deperimento post raccolta, trasporto e vendite effettive non sono modellati.
3. Modello agronomico semplificato: 48 intervalli/annata, fitopatie composite, fattori fenologici astratti, dose adulta, nessuna chimica reale. Finestre di lavoro per cultivar sì; i coefficienti biologici del benchmark sono aggregati e non integrano il timestamp di ciascuna sotto-superficie. Mantenere curve biologiche per età del Master e calibrare dose/età prima del server. I test annuali non provano il comportamento offline/tick/idempotenza del gioco.
4. Fabbisogni irrigui, costo del servizio e risposta del calibro devono essere validati con clima storico e comparazione dei costi colturali: ad esempio Nocellara completa arriva a circa EUR2.982/ha esclusa raccolta (OPEX), Picual più cara del vecchio target. Questi sono risultati diagnostici, non nuove tariffe definitive imposte.
