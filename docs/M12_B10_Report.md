# M12-B10 — Consolidamento commerciale, geografia e preparazione della seconda demo

**Baseline:** c3e963e · 1011 test · web 24/24 · browser B09 18/18 · migrazione 0067 · Master e Balance 3.5.22.15 · scenario b09_v1.

**Esito**

- Balance e Master passano a **3.5.22.16**. È stata aggiunta solo la classificazione amministrativa dei distretti, già approvata.
- Il nuovo scenario sandbox **`b10_v1`** (predefinito) attiva le regole sperimentali approvate.
- Nessuna migrazione nuova (resta la 0067).
- Nessun accesso a Neon, nessun deploy, nessun intervento sulla VPS, `main` intatto.
- Liquidazione bloccata. Nessun avvio di M13, nessuno stress test di 260 annate.

## 1. Decisioni applicate (registro)

| Deliberazione | Applicazione | Dove | Ambito |
|---|---|---|---|
| Capacità commerciale GDO/PL (ratificata) | Capacità per consegna = scorta libera della referenza nel distretto + confezionabile nel periodo (linee × 42 h, limitate dallo **sfuso compatibile libero**) − impegni. Gli impegni sono le consegne contrattuali programmate senza ordine aperto e la quota non riservata degli ordini accettati. Ogni risorsa è contata una sola volta: la merce già riservata esce dalla scorta e non è sottratta di nuovo. Gli impegni della stessa referenza consumano prima la scorta. I macchinari senza sfuso non contano. Nessun credito per forniture future: chi non ha linee partecipa con la sola scorta, anche acquistata via P2P | `gdo-contracts.ts` `commercialCapacity` | b10_v1 |
| Punteggio delle gare (sperimentale) | `S_prezzo = 40 × min(1, riferimento_canale / prezzo)`: GDO_ref per la GDO, prezzo PL del registro (= tetto 0,99 × GDO_ref) per la private label. Pesi 40/25/20/10/5 invariati; spareggio e penali invariati; avvisi E1 e conferma esplicita invariati | `closeTender`, `channelReference` | b10_v1 |
| Commissioni | Totale = max(commissione di canale, commissione dell'agente). Il canale resta rilevato per competenza alla fatturazione (come prima). All'incasso l'agente riceve solo l'eccedenza `max(0, agente − canale)`, una sola volta (evento `receivable-agent:<id>`) | `receivables.ts` | b10_v1 |
| Gerarchia geografica | Locale e Key Account GDO = distretto; Regionale = regione amministrativa; Nazionale e Direttore grandi clienti = paese; Export manager = altri paesi disponibili; International Key Account = più paesi. Sempre entro i distretti con sede attiva. Export e International restano **non assumibili**: il segmento clienti esteri non è normato, quindi nessun mercato estero sbloccato | `agents-fairs.ts` `coverage` | b10_v1 |
| Regioni amministrative | `land.districts[].comune/provincia/regione` per i 48 distretti, con fonti in `meta.region_sources` (ISTAT, INE, legge 3852/2010). Nessun distretto, terreno o bacino nuovo | Balance e Master 3.5.22.16 | tutti i mondi nuovi |
| Distributori (componenti normate) | Esposti bacino, taglie, fabbisogni annui, commissione, incasso e prezzo di riferimento, con le lacune dichiarate. **Nessun ordine generato** | `distributors.ts`, pagina Commesse | tutti |

**Compatibilità verificata prima dell'applicazione**

- **Commissioni:** il Master §10 dice «commissioni sul valore incassato, non duplicare con fee agente». La regola del massimo è compatibile. Oggi non esistono incassi parziali (un credito si incassa intero a scadenza), quindi non serve ripartire la commissione.
- **Gare:** la formula precedente era `100 × prezzo_minimo / prezzo`, il miglior ribasso fra le offerte ammesse. Lo spareggio è il primo nell'ordine «istante di registrazione, poi id».

**Mondi esistenti.** I mondi b07_v1 e b09_v1 mantengono le regole precedenti: le regole sperimentali sono legate allo scenario. Lo snapshot del Balance resta quello di creazione del mondo.

## 2. Risultati delle gare (test `m12-b10`, integrazione)

| Prova | Esito |
|---|---|
| Offerte al 30%, 90% e 100% di GDO_ref | Tutte ammesse con componente prezzo 100 (40 punti) e punteggio 87,5 |
| Offerta al 110% | 409: oltre il limite contrattuale (prezzo ≤ GDO_ref) |
| Parità di punteggio | Vince la prima offerta nell'ordine istante → id (spareggio invariato) |
| Due concorrenti con qualità diversa | Vince la qualità più alta (87,5), non il ribasso al 30% (81,5) |
| Offerente unico su gara PL | Riferimento PL 56,06 €, componente prezzo 100, aggiudicazione |

**Conseguenza da valutare.** Con il tetto contrattuale (prezzo ≤ riferimento) la componente prezzo vale sempre 40 per ogni offerta ammessa: il prezzo non incide più sull'aggiudicazione. Decidono qualità, reputazione, capacità e solidità, e in caso di parità vince l'offerta registrata per prima (o, a parità di istante, quella con l'id minore). Il ribasso resta possibile ma non dà vantaggi (UX-B10-05).

## 3. Risultati delle commissioni

Canale HoReCa 2,5% (`HoReCa_agent`):

| Agente | Commissione agente | Incasso all'agente | Totale |
|---|---|---|---|
| Locale | 3% | 0,5% | 3% |
| Nazionale | 2% | 0 | 2,5% |

- **Riavvio:** ripetere l'incasso non produce nuove scritture.
- **GDO e PL:** le aliquote degli agenti abilitati (Key Account 1,5%, Direttore 1%) non superano quelle di canale (GDO 1,5%, PL 3%), quindi l'eccedenza è nulla.
- **Nel browser:** commissioni positive in tre esecuzioni su quattro, a seconda di quanti ordini HoReCa partono (§8).

## 4. Capacità commerciale (integrazione)

| Caso | Scorta libera (L) | Confezionabile (L) | Impegni (L) | Disponibile (L) | Esito |
|---|---|---|---|---|---|
| Confezionatore senza linee, senza scorta | 0 | 0 | 0 | 0 | non ammesso |
| Confezionatore senza linee, scorta P2P | 4.850 | 0 | 0 | 4.850 | ammesso |
| Linee IM senza sfuso | 5 | 0 (capacità linee 584.000) | 0 | 5 | non ammesso |
| Linee IM con 9.000 L di sfuso | 5 | 9.000 | 0 | 9.005 | ammesso |
| Dopo l'aggiudicazione | 4.850 | 0 | 4.800 | 50 | seconda gara non ammessa |

Nell'ultimo caso la stessa merce non è contata due volte.

## 5. Regioni e distributori

**Regioni.** I 48 distretti sono classificati in `docs/m12-b10_regioni.csv` (comune amministrativo, provincia o unità regionale, regione, fonte).

| Regione | Distretti |
|---|---|
| Sicilia | 4 |
| Puglia | 8 |
| Toscana, Umbria, Abruzzo, Marche | 1 ciascuna |
| Andalucía | 13 |
| Cataluña | 2 |
| Aragón | 1 |
| Peloponneso | 5 |
| Creta | 4 |
| Grecia Occidentale | 2 |
| Grecia Centrale | 1 |
| Macedonia Centrale | 4 |

**Controllo incrociato con le geocodifiche OSM di P0-09:** 47 località su 48 concordano con la regione.
- La discordanza è **GR-CHALKIDIKI-01**: il geocoder aveva scelto Polygyros in Epiro, un omonimo, invece di Polygyros in Calcidica. L'errore era nella matrice, non nella classificazione.
- Corretto: la query ora usa comune e provincia e accetta un risultato solo entro 60 km dal punto del distretto nel Balance.

**Copertura verificata.** Con sedi in Sicilia, in Puglia e in Andalucía:

| Agente | Copertura |
|---|---|
| Regionale | solo Sicilia |
| Nazionale e Direttore | Sicilia + Puglia |
| Key Account | il distretto |
| Export | Andalucía, ma bloccato |
| International | tutte e tre, ma bloccato |

**Distributori e grossisti: ricognizione**

| Parametro | Distributore | Grossista | Fonte |
|---|---|---|---|
| Clienti per distretto | 15 | 30 | `commercial.pool_per_district` |
| Taglie P/M/G | 40/40/20% | 40/40/20% | `customer_size_distribution` |
| Fabbisogno olio L/annata | 10.000 / 100.000 / 500.000 | 5.000 / 25.000 / 150.000 | `client_needs` |
| Fabbisogno mensa kg/annata | 10.000 / 50.000 / 250.000 | 5.000 / 25.000 / 100.000 | `client_needs` |
| Incasso | 45 giorni simulati | 45 giorni simulati | `payment_terms_sim_days` |
| Commissione | 2% | — | `packaging.commission.distributore` |
| Prezzo di riferimento | C_ref / (1 − commissione − margine obiettivo), con tetto relativo alla GDO | **assente** | Master §10, `cref` |
| Penali | B2B generali (ritardo a scaglioni, fallimento 10%) | idem | `b2b_penalty` |
| Frequenza, quantità per ordine, minimo, WTP del canale | **assenti** | **assenti** | — |

**Proposta sintetica (da approvare, non applicata).**

1. Ordini in **pallet completi** della referenza, con finestre per annata pari a 4 per la taglia P, 6 per la M e 8 per la G. La quantità per finestra è il fabbisogno annuo diviso per le finestre, arrotondato **per difetto** al pallet; le frazioni restano nel fabbisogno, che è finito e condiviso fra i fornitori.
2. Accettazione con la stessa curva prezzo/WTP della GDO, usando `channel_WTP.distributore` da definire; in alternativa, il prezzo di riferimento del distributore come massimo.
3. Grossista: prezzo di riferimento con margine obiettivo da fissare, oppure canale riservato allo sfuso.
4. Acquisizione solo tramite agenti e fiere (già attiva) e campagne lead dedicate, da normare.

## 6. Matrice geografica P0-09 — stato effettivo

| Esecuzione | Esito | Causa e correzione |
|---|---|---|
| 49529640656 | Fallita | Connessione a Geofabrik rifiutata (curl 7) → ripetizioni |
| 49531317678 | Annullata dopo la diagnosi | Banda limitata per connessione: italy-latest (2,26 GB) scaricato in 56 minuti, file in sequenza → estratti datati riprendibili, download in parallelo, interruzione sotto 20 kB/s con ripresa, cache settimanale, mirror openstreetmap.fr di riserva |
| 49547112881 | Completata, dati incompleti | Con l'Italia in 5 sottoregioni la Sicilia risultava isolata. Gli artifact non sono scaricabili da questo ambiente (blob Azure non consentito) → estratto nazionale, `osmium check-refs`, codici d'errore OSRM, riepilogo per coppie di paesi, pubblicazione dei risultati sul ramo dedicato `p0-09-calcolo` |
| 49556602369 | Completata, dati incompleti | **0 nodi mancanti** (rete integra). Rotte complete per IT↔IT 132, ES↔ES 240, IT↔ES 384 (via Francia), GR↔GR 132. **1.344 NoRoute** verso e da Sicilia, Creta e Grecia continentale↔IT/ES: i traghetti c'erano, ma gli approdi si collegano con strade di servizio escluse dal filtro «principale». Inoltre GR-CHALKIDIKI-01 era geocodificato su un omonimo → strade carrabili entro circa 5 km da ogni approdo e geocodifica con controllo di distanza |
| 49583792234 | Annullata prima del calcolo | Ripartenza con la correzione della geocodifica |
| 49584155993 | Fallita al filtro | Esaurimento della memoria: 200 estratti per passata, una bitmap per estratto → un solo poligono portuale per paese |
| 49599592750 | **Completata, matrice completa** | Pubblicazione rifiutata (risposte grezze 162 MB oltre il limite di 100 MB) → archivio diviso in parti da 90 MB |
| 49617699693 | **Completata e pubblicata** | vedi §6.1 |

**Verifiche richieste**

- URL: estratti datati `…-AAMMGG.osm.pbf` con md5.
- Timeout: `--speed-limit 20000 --speed-time 300`, 10 ripetizioni.
- Dimensioni: Italia 2,26 GB, Spagna 1,51 GB, Grecia 0,34 GB, più tre file regionali o di Stato.
- Risorse del runner: 4 core, 15 GB di RAM, 76 GB di disco libero; picco OSRM 7,2 GB.
- Download riprendibili: `-C -` sui file datati.
- Cache: `actions/cache`, chiave per settimana ISO.
- Fonti alternative: openstreetmap.fr, solo come riserva, con md5 obbligatorio.
- Collegamenti marittimi: `route=ferry` con approdi collegati.

Nessuna distanza è stata stimata o inventata, nulla è stato importato nel Balance. I risultati parziali delle esecuzioni sono in `docs/m12-b10/p0-09/`.

### 6.1 Esito: matrice calcolata, da validare (esecuzione 49617699693)

I risultati sono pubblicati sul ramo `p0-09-calcolo` (`risultati/run-49617699693/`) e copiati in `docs/m12-b10/p0-09/run-49617699693/`. Le risposte grezze OSRM sono in due parti: per ricomporle, `cat osrm-raw.tgz.part-* > osrm-raw.tgz`.

**Contenuto**

| Voce | Valore |
|---|---|
| Coppie orientate | 2.256 su 2.256, nessuna mancante; 48 diagonali lasciate alla decisione del proprietario |
| Modalità | 912 solo strada, 1.344 strada + traghetto |
| Distanze | da 4,1 a 3.480,8 km |
| Validazione (tolleranza 10%) | 0 errori, 80 violazioni triangolari diagnostiche, 94 asimmetrie oltre il 5% (strade a senso unico e traghetti) |
| Proposta per il Balance | `P0-09_proposta_balance.json`, CSV sha256 `73ff8bf0e73c37bc…` |
| Fonti | estratti Geofabrik datati 14-12-2026 con byte e SHA-256 (`estratti.txt`); OSRM v5.27.1 `car.lua`; filtro principale + strade carrabili negli approdi |
| Rete | `check-refs`: 0 nodi mancanti |

**Esempi**

| Tratta | Distanza | Di cui in traghetto |
|---|---|---|
| Castelvetrano → Corato | 811,9 km | 6,5 km (Stretto) |
| Palermo → Sitia | 1.227,5 km | 592,2 km |
| Martos → Corato | 2.577,1 km | solo strada, via Francia |
| Corato → Kalamata | 672,7 km | 257,5 km |

**Da validare prima di qualsiasi importazione.** La matrice è nella proposta, non nel Balance.

1. Coordinate: tutte entro 60 km dal punto del Balance.
   - **GR-TSOUNATI-02 (Anogeia, Rethymno)** è finito su «Vasilika Anogeia» (comune di Gortyna, Heraklion), a 32 km: è un omonimo da correggere prima dell'approvazione.
   - GR-CHALKIDIKI-01 ora è Polygyros in Calcidica: corretto.
2. Asimmetrie e violazioni triangolari: liste in `validazione.txt`.
3. Diagonali (stesso distretto): decisione del proprietario (fascia 1 se approvata).
4. Il filtro «principale» è stato esteso alle strade carrabili entro circa 5 km dagli approdi. È una deviazione dal filtro inizialmente indicato, necessaria perché i traghetti si colleghino alla rete: da confermare.

## 7. Decisioni P1 da ratificare

Testo integrale e priorità in `docs/M12_B10_Decisioni_P1_da_ratificare.md`: DEC-106, 111, 067, 063, il conflitto documentale DEC-075, poi 104, 121, 126, 064, 072, 076, 077, 099, 100 e la regola provvisoria di DEC-079.

**DEC-106 in sintesi**

- I coefficienti 0,6 / 0,8 / 1 / 1,5 / 2 oggi non hanno significato: il giocatore sceglie liberamente l'indice.
- Formula: `CPC = cpc0 × geo_factor × (1 + saturation × x^exponent) / (1 + awareness × A)`, integrata sulla quota di bacino raggiunta.
- Effetto: scegliere 0,6 riduce del 40% il costo di ogni contatto senza contropartita.
- Proposta, non applicata: livello legato al perimetro della campagna, con la stessa gerarchia degli agenti.

Nessun coefficiente è stato modificato.

## 8. Collaudo B09 completato: evidenze

Sono distinti i test d'integrazione (API e motore, `tests/integration/m12-b10.test.ts`, `m12-b09.test.ts`) e i test browser (`scripts/alpha/e2e-b10.py`, sandbox b10_v1).

| Percorso | Integrazione | Browser |
|---|---|---|
| Gara GDO generata da Key Account | ✔ (B09) | ✔ in 4 esecuzioni su 6 (ultima ✔): dipende dalle estrazioni per coppia azienda–cliente |
| Anteprima E1 nel browser | ✔ | ✔ su una gara reale (avviso sottocosto, scenari, capacità) |
| Conferma effettiva di offerta speciale o sottocosto | ✔ (409 senza conferma, 201 con conferma, rischio registrato) | **✖ non raggiunta**: la casella c'è e senza conferma non si invia; l'offerta però non era ammessa (reputazione 8 o 50 < 60; per due gare del Key Account anche capacità: 24.960 confezioni richieste contro 3.935). Nessuna fixture sulla reputazione |
| Assunzione del Direttore grandi clienti | ✔ (fisso 50.000 €) | ✔ |
| T1 con seconda sede (IBC di olio) | ✔ (B09) | ✔ dall'interfaccia, con arrivo, travaso e reso |
| Trasferimento di semilavorati (fusti) | ✔ | ✔ |
| Reso dei contenitori | ✔ | ✔ («vuoti rientrati», vuoti sporchi alla sede d'origine) |
| Commissioni degli agenti | ✔ (max) | ✔ in 3 esecuzioni su 4; **✖ nell'ultima**: nessun ordine partito (§8, sotto pallet) |
| Rinnovo annuale e cessazione | ✔ | ✔ (Key Account al periodo 2, Locale «concluso» dopo il recesso) |
| Mobile 390 px (commesse, CRM, contenitori) | — | ✔ |

**Fixture dichiarate (`scripts/m12/e2e-fixture-b10.ts`).** Riguardano solo prerequisiti accessibili ma lunghi:

- livello giocatore 20, che serve per la seconda sede;
- olio sfuso in serbatoio, equivalente all'uscita del frantoio;
- confezioni PK07, equivalenti a un acquisto P2P.

Nessuna fixture su reputazione, gare, agenti, commissioni o trasferimenti.

**Difetti trovati e corretti**

1. **La pagina Commesse B2B andava in errore** (pagina bianca, «n.toFixed is not a function») appena compariva una gara GDO o PL: `min_reputation` arrivava come stringa numerica. Corretto sia nell'API sia nell'interfaccia. Il difetto c'era da M12-B07-B ed era la causa dei caricamenti «lenti» osservati in B09.
2. Etichette accessibili nei selettori di T1 e degli agenti.

**Problema di gioco trovato (decisione da prendere).** Gli ordini HoReCa sotto pallet partono solo se il gruppo del distretto raggiunge un pallet nella finestra; altrimenti falliscono, con penale e soddisfazione bassa. Il risultato varia molto fra esecuzioni identiche:

| Esecuzione | Ordini falliti | Reputazione |
|---|---|---|
| Peggiore | 185 su 226 (`failed_seller`, gruppo `below_pallet`) | 8 |
| Ultima | 88 su 88 accettati (nessuna consegna) | 8 |
| Altre | — | 92,9 · 89,7 · 54,4 |

Il Master non dice cosa accade a un gruppo sotto pallet a fine finestra. Proposte, da scegliere:

- (a) partenza del gruppo incompleto con un costo logistico per pallet parziale;
- (b) rifiuto dell'offerta prima dell'accettazione se il gruppo non è raggiungibile;
- (c) finestra più lunga.

Per la seconda demo è il problema più visibile: un giocatore diligente può vedere crollare la reputazione senza colpa.

## 9. Matrice funzionale e checklist

**Matrice funzionale:** `docs/M12_B10_Matrice_Funzionale.csv` (generata da `scripts/m12/functional-matrix.py`).
- Aggiornate FC-0054, 0068, 0070, 0071 e 0077.
- E2E: 323 sì, 6 parziali, 89 no.

**Checklist della seconda demo:** `docs/M12_B10_Checklist_Seconda_Demo.md`, con 8 strategie (prerequisiti, operazioni, blocchi) e il backlog UX della prima demo, di B08 e di B10. Nessun restyling.

## 10. Test

| Verifica | Esito |
|---|---|
| Suite completa | **127 file, 1018/1018** (`docs/test-evidence/m12-b10/suite.log`). Un'esecuzione intermedia (`suite-run1.log`) aveva 2 errori in `m12-b07b`: la fixture sceglieva un cliente con una gara già aperta, perché le estrazioni dipendono dall'id dell'azienda. Fixture resa robusta, file 9/9 |
| Integrazione `m12-b10` | 7 test |
| `m00` | 3.5.22.16, archivio 3.5.22.15 immutabile |
| Web | 24/24 |
| Typecheck | OK |
| e2e-b10 | **25/27** nell'ultima esecuzione (`docs/test-evidence/m12-b10/e2e-b10.log`). I due ✖ (conferma E1 inviata, commissioni nel browser) derivano entrambi dal fallimento degli ordini sotto pallet |

## 11. Istruzioni per l'aggiornamento della VPS (da eseguire dal proprietario)

1. Backup del database della sandbox.
2. `git fetch && git checkout migration-v3.5.22 && git pull`.
3. Nessuna migrazione nuova: resta la 0067.
4. Il Balance 3.5.22.16 vale solo per i mondi nuovi; i mondi esistenti conservano il loro snapshot.
5. Riavvio della sandbox: lo scenario predefinito diventa `b10_v1` per i mondi nuovi. Per mantenere le regole B09: `SANDBOX_NPC_SCENARIO=b09_v1`.
6. Nessun calcolo P0-09 sulla VPS.
7. Nessuna cancellazione di salvataggi.
