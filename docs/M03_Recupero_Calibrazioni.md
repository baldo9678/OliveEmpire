# M03 — Recupero delle calibrazioni originali (sola lettura)

Data 2026-11-30 · Fonti consultate: `references/calibration/Olive_Empire_Master_v3.5.21.md` (§2, §4, §5) e `references/calibration/OE_agronomia_v3522/` (`README.md`, `agri_jobs.py`, `motore.py`, `importa_clima.py`, CSV di input). Lo ZIP `Olive_Empire_v3522_Motore_Agronomico.zip` indicato nella richiesta non è nel repository: i suoi file risultano già estratti nella cartella `OE_agronomia_v3522/`. Gerarchia: Master e Balance 3.5.22.1 restano normativi; le fonti storiche servono solo a chiarire semantiche non scritte. Nessun Master o Balance modificato. **Aggiornamento M03-S03/S05:** le regole recuperate sono implementate nel motore (DEC-028…035) e verificate con test di parità contro le funzioni Python originali (`tests/unit/m03-agri-parity.test.ts`); le discrepanze sono registrate come MIG-DISC-13…16.

**Premessa sulle fonti.** Il README del prototipo dichiara che è «un benchmark riproducibile, non il motore server definitivo»: i coefficienti agronomici e operativi aggiunti sono «proposte di gameplay» e il clima è sintetico. Il Balance 3.5.22 ha già recepito gran parte di quei parametri (catalogo mezzi, tariffe CT, finestre dei concimi, raccolta, potatura), in alcuni casi ricalibrati: per esempio `agriculture.biology` include `drought_tolerance`, che `motore.py` non ha. Quando le due fonti divergono prevale il Balance; il prototipo resta una fonte di semantica e algoritmi.

Verifica eseguita: `python3 agri_jobs.py` (copia in cartella temporanea) → «District, compatibility, schedule, grouped dose tests PASS». `motore.py` non rieseguito (riscrive i CSV e simula 18.432 scenari × 260 annate).

## 1. DEC-011 — Semantica degli offset di fioritura e raccolta — **recuperata, diverge dall'implementazione attuale**

Fonte: `agri_jobs.py` (`OFFSETS`, `shift_window`, `harvest_window`, `make_tasks`), confermata riga per riga da `calendario_lavorazioni.csv` per tutte le 12 cultivar.

- La coppia `phenology_offsets[cultivar]` è **(offset fioritura, offset raccolta)**, in **ore reali** sulla scala dell'annata di 168 h. Non è [Δinizio, Δfine].
- `shift_window(start, end, δ) = (max(0, start+δ), min(168, end+δ))`: entrambi gli estremi traslano dello stesso δ e la finestra viene **troncata** ai limiti dell'annata (non riportata all'annata successiva).
- Finestre di raccolta mensa e olio: traslate dell'offset **raccolta**. Esempio Coratina (4, 8): olio 120–168 → 128–168, mensa 96–134 → 104–142.

**Implementazione attuale** (`packages/simulation/src/v3522/phenology.ts`, `applyOffset`): somma il primo valore all'inizio e il secondo alla fine di tutte le fasi e delle finestre di raccolta, senza troncamento. Per Coratina oggi la raccolta olio risulta 124–176 e supera l'annata (MIG-DISC-10).

Conseguenze per i registri:
- DEC-011 si può chiudere con la semantica della fonte.
- MIG-DISC-10 (finestre oltre fine annata) è risolta dalla fonte: si tronca a 168 h.
- **Non definito dalla fonte:** la traslazione delle sei fasi biologiche (`rest`, `vegetative`, `flower`, `set`, `growth`, `mature`). Il prototipo non le usa. Da decidere: lasciarle non traslate oppure traslare fioritura/allegagione con l'offset fioritura e accrescimento/maturazione con l'offset raccolta. Non adotto nessuna delle due senza approvazione.

## 2. Traslazione delle finestre operative — **recuperata**

Da `make_tasks` (verificata sul CSV; `f` = offset fioritura, `r` = offset raccolta):

| Finestra | Base (h) | Traslazione |
|---|---|---|
| CO01 | 0–24 | nessuna |
| CO02_A | 18–42 | 0,5·f |
| CO02_B | 56–68 | f |
| CO03 | 30–36 | f |
| CO04_A / CO04_B | 62–82 / 84–96 | 0,7·f + 0,3·r |
| FT_1 | 22–34 | 0,5·f |
| FT_2 / FT_3 | 80–92 / 100–112 | 0,5·r |
| Trinciatura TR_1 / TR_2 | 6–36 / 56–80 | nessuna |
| Raccolta mensa / olio | 96–134 / 120–168 | r |

Il Balance ha le finestre base (`fertilizer_passes`, `phenology.fito_h`, `till_h`) ma non i pesi 0,5 / 1 / 0,7+0,3 / 0,5. Sono costanti strutturali del prototipo, non parametri di bilanciamento: andrebbero riportate nel Balance (es. `agriculture.offset_weights`) con approvazione, invece di scriverle nel codice. La finestra della potatura (`pruning.window_h` 0–18) non è traslata nella fonte.

## 3. Abbacchiatore — **null intenzionale, parametri presenti altrove**

`machines[AG-ABBACCHIATORE-STD]` ha `capacity_per_work_h` e `hourly_eur` null **per costruzione**: la fonte (catalogo mezzi del prototipo; Master v3.5.21 §5.2) lo modella come attrezzo di squadra la cui produttività dipende dal carico per albero e non come macchina oraria. I parametri sono già nel Balance:
- produttività: `harvest.electric_kg_operator_day` 640/710/800/890/960 sui nodi `load_kg_tree`;
- costi: operatore 100 €/giorno, supporto 90 €/giorno, noleggio 25 €/giorno, attrezzo proprio 8 €/giorno; capex 1.500 €, vita 6 annate;
- formula di congestione: 0,30, con 2 operatori per supporto.

La riga «350 kg/h» della tabella mezzi del Master v3.5.21 §5 è superata dallo stesso v3.5.21 §5.2 e non va usata. Il blocco DEC-009 sull'abbacchiatore va riclassificato da «parametro mancante» a «non applicabile».

## 4. Squadre manuali — **presenti nel Balance**

- Raccolta: `harvest.manual_kg_worker_day` 180–270 su `load_kg_tree`, 90 €/giorno, congestione 0,22, formula `E=1/(1+0,22·max(0,N/H−1))` (Master v3.5.21 §5.2 = Master 3.5.22 §5).
- Potatura T: squadra di 4 operai, 0,10 ha per ora-squadra, 50 €/h lavoro + 2 €/h strumenti (`pruning.team_*`).

La fonte v3.5.21 aggiunge regole già riprese dal Master 3.5.22:
- `days = ceil(kg/kg_day)`;
- ultima giornata pagata interamente;
- operai pagati anche se sottoutilizzati;
- stesso operaio o attrezzo mai in ordini concorrenti.

Nessun coefficiente mancante.

## 5. Potatura meccanica e null intenzionali — **confermati**

- `speed_factor.mechanical_pruning = [null, 1.4, 1.8]`: il null su T è intenzionale. La potatrice lavora solo su chioma bassa I/S (`agri_jobs.py`: `1.4 if I else 1.8`; catalogo: «only I/S low canopy»).
- Potatrice L: 1,2 ha/h, 12 €/h incrementali, capex 18.000 €, vita 10 annate (nel Balance).
- Nella fonte una tier inferiore a L comporta l'acquisto del servizio CT per quel job (I 350, S 280 €/ha, già in `pruning.ct_low_canopy_ordinary_eur_ha`).
- Gli altri null del catalogo sono «non applicabili», non mancanti: capacità e serbatoio dei trattori; serbatoio e ricarica di trinciatrici, rimorchi, potatrice, scuotitori, scavallante e kit; `loss_range` di Xylella, che è un danno pluriennale e non una perdita annua.

## 6. Fitopatie — **solo in parte definite; i coefficienti specifici mancano anche nelle fonti**

Definito (Master v3.5.21 §5 = Master 3.5.22 §4):
- probabilità annue e perdite per evento;
- `lambda=-ln(1-P)` e `P_interval=1-exp(-lambda·region_risk·susceptibility·(1-prevention)·delta_fraction)`;
- RNG deterministico per mondo/annata/regione/appezzamento/tipo;
- stati di incubazione, rilevata, progressione e contenuta;
- FT01/02/03 con prezzo, dose, ore di protezione ed efficacia.

Il v3.5.22 toglie dagli eventi siccità e calore in fioritura (25% e 15% nel v3.5.21) perché sono già nel bilancio idrico e nello stress termico.

**Non definiti in nessuna fonte:**
- `region_risk` per distretto;
- `susceptibility` per cultivar;
- durate di incubazione e progressione;
- associazione evento → FT efficace (i nomi suggeriscono FT01 fungicida per occhio di pavone, lebbra e rogna e FT02 per la mosca, ma non è scritto);
- zone abilitate per Xylella.

Il prototipo usa un rischio composito unico: 35% per distretto e annata, perdita `0,15·(1−0,65·min(1, n_fito/3))`. Il Master 3.5.22 lo dichiara «diagnostico, non va sommato a patologie vere». Le fitopatie restano bloccate da parametri mancanti (P0 nuovo o DEC-009 esteso), senza coefficienti inventati.

## 7. Scheduler cumulativo EDF (P0-26) — **algoritmo recuperato; serve un adeguamento al Master**

Fonte: `agri_jobs.schedule`, `task_hours`, `quote_grouped_fertilizer`.

**Conversione del tempo:**
- `CLOCK = 365·24/168 = 52,142857` ore simulate per ora reale;
- trattamenti: `WORK = CLOCK·8/24 = 17,380952` ore operative per ora reale;
- raccolta: `HARVEST = CLOCK·16/24 = 34,761905` ore operative per ora reale.

Coincide con `clock.agri_work_h_day` 8 e `harvest_work_h_day` 16 del Balance.

**Ore per job** (pass per prodotto):
- `field = ha/(capacità·speed_factor[tech])`;
- `refill = flotta·max(0, ceil(materiale/flotta/serbatoio)−1)·refill_h`;
- `+ flotta·setup` (0,5 h);
- durata reale = ore / (flotta·WORK).

**Algoritmo EDF:**
- ordina i task attivi per (fine finestra, inizio finestra, indice);
- un task è attivo solo se la sua finestra è aperta;
- preemption solo tra porzioni lavorate: lavora fino al primo tra completamento, apertura di un'altra finestra o fine finestra;
- se un task attivo raggiunge la fine della sua finestra non completato, il piano è infattibile;
- se non c'è nulla di attivo salta all'apertura successiva, quindi l'attesa non occupa il trattore;
- verificato: nessuna sovrapposizione nel log, fine sempre entro la finestra.

**Preventivo raggruppato:**
- stesso distretto obbligatorio (`DISTRICT_MISMATCH`);
- piani e risorse non duplicati (`DUPLICATE_PLOT`, `DUPLICATE_RESOURCE`);
- risorsa occupata rifiutata (`RESOURCE_BUSY`);
- tier del trattore ≥ tier dell'attrezzo (`INCOMPATIBLE_TRACTOR`);
- dose per pianta per appezzamento;
- `duration_real_h = ore_totali/(n·WORK)`;
- costo = ore × (costo orario trattore + incremento attrezzo).

**Differenze con il Master 3.5.22 §5** (che prevale, come dice la pending note di P0-26):
1. Il prototipo raggruppa l'intera superficie in un solo task per passaggio. Il Master vuole un passaggio per prodotto **e per appezzamento**, con lock: un appezzamento non riceve due lavorazioni contemporanee e prodotti diversi non vanno mai insieme sulla stessa porzione.
2. Il prototipo cerca la flotta minima fattibile aumentandola. Nel gioco la flotta è quella posseduta o assegnata, e il preventivo deve dire «infattibile» con il motivo (o proporre CT), non comprare mezzi.
3. L'efficacia per ritardo (`timing_nodes`) va applicata alla tranche realmente lavorata. Il prototipo assume efficacia temporale 100% per i programmi non tardivi.
4. Lo stato nel prototipo non persiste. Il server deve prenotare materiali e budget al commit e riprendere il job in modo idempotente offline.

Questi punti si possono implementare con le primitive M01 (job, prenotazioni, eventi), ma alcune scelte restano senza regola nelle fonti. È la parte del messaggio interrotta («In caso di fall…»): attendo il testo completo prima di implementare.

## 8. Formule agronomiche calibrate — **il Balance prevale; il prototipo è una versione precedente**

`motore.py` ha la stessa struttura del Master 3.5.22 §4:
- 48 sottointervalli per annata (4 per mese);
- bilancio idrico per intervallo;
- coperture d'acqua per fioritura e per l'estate;
- numero e peso dei frutti separati;
- lognormale del peso con CDF per i calibri;
- riserve per l'alternanza.

Alcuni coefficienti differiscono dal Balance:

| Coefficiente | `motore.py` | Balance |
|---|---|---|
| Salute | +0,09·(0,5+0,5·n1) −0,18·(1−ws)^1,5 −0,07·caldo | `health_recovery` 0,12, `organic_health` 0,045, `drought_health` 0,12 con tolleranza, `heat_health` 0,14 |
| Acqua in fioritura | 0,5 + 0,5·wf | 0,45 + 0,35·t |
| Cascola | 0,30 | 0,40 − 0,25·t |

Il Balance contiene la calibrazione successiva (con `drought_tolerance`) ed è quello da usare. Sono invece già allineati:
- fertilità (memoria 0,65, base 0,4);
- alternanza (0,65 + 0,006·R);
- soglie di allegagione CO03 0,55 / CO02 0,75;
- curve dose e timing;
- quota irrigua ordinaria (trigger 70, target 85, buffer 1,1, minimo 80 mm, cap 85%);
- mesi irrigui marzo–ottobre.

Dettagli strutturali della fonte non scritti nel Balance, da conservare in fase di implementazione:
- fasi idriche: fioritura aprile–giugno, estate luglio–settembre (coincide con `phase_months`); l'acqua "iniziale" per l'assorbimento CO01/CO02 è sommata gennaio–aprile;
- i giorni di caldo critico usano 32 °C in aprile–maggio e 35 °C in giugno–settembre. Il Balance ha le soglie ma non i mesi: giugno è conteggiato a 35 °C pur essendo nella fase di fioritura (incoerenza minore da decidere).

## 9. Motore climatico e importazione dei dati storici (P0-01) — **procedura recuperata, dati assenti**

`importa_clima.py`:
- **Fonte:** Open-Meteo Historical API, `models=era5`, 1991-01-01…2020-12-31, giornaliero.
- **Variabili:** `precipitation_sum`, `temperature_2m_max/min`, `et0_fao_evapotranspiration`.
- **Validazioni:** date complete e uniche, valori finiti, nessun valore negativo, tmax ≥ tmin, unità in mm.
- **Robustezza:** cache per distretto con metadati (URL, coordinate richieste e restituite dalla griglia, quota); 3 tentativi.
- **Pubblicazione:** il file complessivo esce soltanto quando tutti i 48 distretti sono validi.
- **Output:** climatologia annuale (media, deviazione, p05/p95 empirici, ET0) e mensile.

Uso storico in `motore.py`:
- ricampiona lo **stesso anno storico per tutti i distretti**;
- aggrega in 48 sottointervalli;
- normalizza la forma dell'ET0 al fabbisogno varietale;
- conta i giorni di caldo con stress `min(0,12, giorni/180·0,25)`, che coincide con `historic_heat_*` del Balance.

Limiti e discrepanze da registrare:
- le coordinate dei 48 distretti nel prototipo sono «approssimate» e vanno verificate;
- il Balance indica come fonte «ERA5-Land or equivalent» mentre lo script usa `era5`: vanno allineati con una decisione;
- il seed sintetico, per il README stesso, penalizza troppo l'asciutta: il 94,5% degli scenari non irrigui ha margine medio negativo;
- da questo ambiente la rete verso open-meteo.com non è raggiungibile (allowlist), quindi l'importazione va eseguita altrove o i file vanno allegati.

P0-01 resta aperto finché i dati non sono importati e validati.

## Sintesi per i registri (proposta, non ancora applicata)

| Voce | Esito del recupero | Azione proposta |
|---|---|---|
| DEC-011 | Semantica recuperata (f, r in ore reali, troncamento) | Correggere `applyOffset`/`cultivarCalendar` e chiudere DEC-011 dopo la tua conferma; decidere sulle 6 fasi biologiche |
| MIG-DISC-10 | Troncamento a [0,168] | Risolta con DEC-011 |
| Finestre operative | Pesi 0,5 / 1 / 0,7+0,3 / 0,5 recuperati | Aggiungerli al Balance (nuova chiave, rilascio 3.5.22.2) previa approvazione |
| DEC-009 abbacchiatore | Null intenzionale | Riclassificare «non applicabile» |
| DEC-009 potatura meccanica T | Null intenzionale | Riclassificare «non applicabile» |
| Squadre manuali | Complete nel Balance | Nessuna |
| Fitopatie | `region_risk`, `susceptibility`, incubazione e mappatura FT mancanti anche nelle fonti | Restano bloccate; serve una decisione con valori |
| P0-26 | Algoritmo EDF recuperato, adeguamento al Master necessario | Implementazione su primitive M01, in attesa del resto del messaggio |
| Formule biologiche | Il Balance prevale | Nessuna; mesi del caldo critico da chiarire |
| P0-01 | Procedura completa, dati assenti; ERA5 vs ERA5-Land | Importazione fuori da questo ambiente; decisione sulla fonte |
