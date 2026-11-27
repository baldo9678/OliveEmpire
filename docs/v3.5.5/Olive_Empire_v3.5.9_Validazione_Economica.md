# Olive Empire v3.5.9 — Diagnostica economica e stress test

**Stato:** rapporto di validazione parziale della baseline v3.5.8, non una sostituzione automatica del listino. Nessun prezzo, CAPEX, coefficiente, vincolo territoriale o regola di credito del repository è stato modificato. I test sottostanti sono realmente eseguiti con gli script allegati. Le proposte tecniche richiedono approvazione e implementazione nel motore. Non dichiarare pronto al lancio il multiplayer completo: gli stress test agricoli e industriali sono separati, a granularità annuale.

## 1. Fonti e riproducibilità

Input locali: v3.5.5 consolidato, v3.5.6 industria e relativo codice di calibrazione, v3.5.7 rinnovi, v3.5.8 mercato, OE_v355_sim260/scenari.csv e allocazioni.csv (portafogli agricoli a composizione fissa), OE_v356_linee/prezzi/tir.csv, OE_v358_distretti/domanda_ricette/carichi_industriali.csv, Olive_Empire_12cultivar_catalogo.csv (rese fisiche). Prezzi freschi e costi colturali letti direttamente dalle tabelle v3.5.5. Densità .916. Nessuna quotazione reale esterna utilizzata. Script Python, numpy, pandas, scipy. Eseguire dalla cartella estratta mantenendo i percorsi relativi:

```sh
python OE_v359_stress.py
python OE_v359_terra_multiplayer.py
python OE_v359_riserva_test.py
python OE_v359_industria_multiplayer.py
python OE_v359_filiera_completa.py
```

## 2. Incongruenza capacità annuale (priorità P0)

Nel seed v3.5.8 la capacità batch è stata calcolata come `capacita_kg_ciclo * 168/ciclo_h * .65`; il modello economico v3.5.6 limita anche il ricevimento durante la raccolta: `min(kg_ciclo * floor(168/ciclo_h), ricezione_kg_h_taglia * 45) * .65`, ricezione S/M/L/XL = 2/6/15/40 t/h. Per ST il catalogo esprime già kg/h equivalente, mentre il modello macro l'ha trattato come kg/ciclo. Questo è un errore di unità. Provvisoriamente usare il benchmark economico, non pretendere che sia la reale capacità oraria del motore. Il motore definitivo deve calcolare disponibilità con calendario, occupazione vasche, finestre di raccolta, trasferimenti WIP e degrado della materia prima; nessuna duplicazione del coefficiente di utilizzo.

| Linea XL | Capacità kg/annata usata v356 | Precedente v358 | Equivalenti XL iniziali corretti | Equivalenti alla 260ª |
|---|---:|---:|---:|---:|
| DO | 1.170.000 | 2.730.000 | 108 | 235 |
| SV | 1.170.000 | 2.730.000 | 573 | 1.247 |
| GR | 1.170.000 | 2.730.000 | 162 | 351 |
| CA | 1.170.000 | 2.925.000 | 246 | 536 |
| SS | 1.170.000 | 2.730.000 | 44 | 95 |
| ST | 3.510.000 | 2.457.000 | 60 | 129 |

Le altre famiglie restano invarianti nel confronto. Tabella completa `OE_v359_capacita.csv`, calcolata a flussi v358 invariati. Sono equivalenti, non quantità di stabilimenti NPC da creare automaticamente. La capacità al 65% incorpora già margine di inattività; se si vuole riserva aggiuntiva del 15% occorre distinguere capacità fisica da disponibilità operativa. Riconciliare inoltre il paté: resa unica 1.0516 (0.96 + 0.0916), differenza rispetto alle ricette storiche circa 3.638 kg totali di selezionato fresco su cinque ricette, non correzione di domanda finale. `OE_v359_riconciliazione_ricette.csv`.

## 3. Competizione agricola (6 mondi × 260 annate)

100, 1.000, 10.000 aspiranti aziende; 70% ingressi iniziali, 10% alle annate interne 52/104/200. Indici CSV di ingresso zero-based, annata report one-based. Ogni agente riceve 10ha adulti esistenti dal pool NPC se disponibili e 30.000 euro (ipotesi benchmark v355), rimane nella cultivar/tecnologia/distretto assegnati secondo pesi ha NPC; non può diversificare. Lotti 10/15/25/35/50, età T5/10/15/20/25/30 I/S1/3/5, prezzo da scenario v355 base già con fee2%, maggiorazione .06*(n-1)^2.5 in exp, contatore individuale, starter escluso. Acquisto solo da stock NPC per età; max un lotto per annata, VAN marginale stimato a prezzi base positivo al 10%, investimento fino al 70% della cassa dopo riserva operativa. Cap distretto 20% invariato, trasferimento fisico non crea terra. Rinnovi I45/S25 pagati secondo listino v357 se fondi disponibili, altrimenti rinviati. NPC rinnovano alle scadenze. Coorti NPC analitiche frazionarie per età; acquisti reali in multipli 5ha; non è il registro di singoli plot_id. Crescita nuova area programmata ex ante .3%/annata sul seed, non in risposta agli shock; usa la riserva fisica e nuova età 1. Mercato fresco aggregato per distretto, coefficiente prezzo elastico .55/.8, clamp .45–2.5 e smoothing .65/.35, mix mensa/olio proxy basato sul seed, vendita pro-rata. Costi agricoli target v355, raccolta proxy e admin marginale; nessun C-Level, leva, contratti, mercato secondario, spostamento distretto, CRM, certificazioni o pagamento in ritardo. In crisi due blocchi da tre annate con resa circa .65 più shock locali modesti; stesso shock NPC/player. Costi raccolta stimati su resa teorica, non ridotti dallo shock: scelta prudente. Prezzi endogeni, non un secondo shock lognormale indipendente. Una traiettoria per combinazione popolazione/scenario, non stima probabilistica.

| Popolazione richiesta | Attivi finali | Ha player | Quota superficie produttiva | Mediana ha | P95 ha | Max ha | Coda |
|---:|---:|---:|---:|---:|---:|---:|---:|
| 100 | 100 | 128565 | 4.354% | 1225 | 2440 | 2440 | 0 |
| 1000 | 1000 | 1058580 | 35.852% | 1225 | 1510.25 | 2440 | 0 |
| 10000 | 8502 | 2265200 | 76.717% | 280 | 545 | 780 | 1498 |

Conservazione ettari (NPC+player) verificata a ogni annata: errore assoluto massimo inferiore a 1e-8 ha da aritmetica floating point; cap territoriale non violato. Offerta durante crisi scende fino a circa 64–65% della domanda base; prezzo ponderato raggiunge circa 1.73–1.75 volte base nei blocchi di crisi. Deficit di cassa osservati 0 nei mondi centrali, 1 cumulativo nel mondo crisi da 10.000; non è una validazione del fallimento orario. Il prezzo sale durante scarica, favorendo chi riesce a raccogliere. Gli NPC non compensano l'annata cattiva creando raccolto.

La mediana di cassa alla 260ª annata per i 700 incumbents entrati a t0 del mondo da 1.000 è circa 682 mln EUR: indicazione di accumulo di utili quando le alternative di investimento sono limitate dalla specializzazione del test. Non implica che la ricchezza sia controllata dalla scarsità fondiaria. La libera diversificazione nelle 420 categorie e il passaggio a industria devono ancora essere testati congiuntamente; evitare imposte o malus arbitrari per correggere un limite del benchmark.

## 4. Nuovi giocatori (P0 accesso)

Mondo 10.000 senza riserva: 1.498 in coda finale. I nuovi entranti ammessi a t52/t104/t200 hanno mediana 10 ha dopo 20 annate dall'ingresso; incumbents t0 mediana 55 ha dopo 20 annate. Mediana condizionale ai soli entranti ammessi esattamente all'annata indicata; chi entra in ritardo escluso da quel confronto. Riserva sperimentale: per ogni mercato distretto/tecnologia proteggere almeno 10 ha maturi per ogni futura richiesta non ammessa e 20 ha totali NPC per richiesta, mantenendo proprietà e produzione NPC fino all'ingresso; previsioni future note al simulatore (non utilizzabili come certezza nel live). Risultato: attivi 9.660, coda 340, mediana 230 ha, max 805, quota superficie 76.74%. Coda ridotta del 77.3%, non eliminata; disponibilità reale per età e tecnologia ancora vincolante. Il confronto non aggiunge ettari né domanda.

**Proposta implementativa:** introdurre pool starter riservato fisicamente e non vendibile alle aziende in espansione; dimensionarlo con previsione rolling delle registrazioni, distretto/tech/età e coda. Mantenere produzione NPC sul pool; garantire opzioni alternative di distretto/cultivar senza costringere cambio non desiderato. Prenotazione e trasferimento atomici, nessun terreno creato istantaneamente. Proteggere anche una quota di lotti acquistabili giovani/adulti per aziende recenti se si conferma blocco di crescita; tale regola è da approvare, non un limite globale al numero di giocatori. Testare domanda di ingresso concentrata su Nocellara e Picual, non soltanto distribuzione proporzionale agli ettari.

## 5. Sensibilità industriale e credito (6.336 configurazioni)

132 righe diagnostiche del listino ×4 taglie ×4 utilizzi (35/50/65/80%) ×3 condizioni. Tra queste 4 IM relative alle cultivar solo marginali sono diagnostiche e non SKU live; per statistiche commerciali aggregate usare le 128 righe restanti. Ipotesi economiche e prezzi v356; capitale circolante, building, buffer, setup, rinnovi, valore finale secondo codice v356. TIR unlevered su 260 annate; radici positive, NaN se non trovata; VAN10 sempre riportato. TIR con flussi non convenzionali può non essere univoco. Stress iniziale 3 anni: raccolti scarsi = volumi -25%, prezzo input +25%, output +10%; recessione = volumi -25%, output -10%, input invariato. Dopo i 3 anni ritorno al regime base. Costi variabili scalano con volume, costi fissi e rinnovi del benchmark invariati. Shock a ogni singolo prodotto, non equilibrio congiunto della filiera. Debito diagnostico iniziale min(80% investimento fisico-proxy, un terzo investimento+WC), 4% 8 annate, cioè D/E non superiore a 50% su capitale iniziale prima di rettifiche prudenziali; non sostituisce rating, LTV, fidi e garanzie reali. DSCR = margine operativo/rata, prima di rinnovi straordinari. Fabbisogno cassa tre anni = 3 × max(0,rata-margine stress); non è default osservato.

| Scenario M 65%, 128 prodotti | TIR mediano | VAN10 negativo | DSCR <1 | Margine operativo negativo |
|---|---:|---:|---:|---:|
| Base | 15.00% | 0/128 | 0/128 | 0/128 |
| Raccolti scarsi | 8.12% | 87/128 | 98/128 | 98/128 |
| Recessione | 8.55% | 91/128 | 98/128 | 98/128 |

M 35% base: TIR mediano 11.35%, VAN10 negativo per 13/128. Non dichiarare tutti gli investimenti convenienti a basso utilizzo. Il buffer aggiuntivo stress+rata nei tre anni è mediano 74.06% del capitale iniziale nel raccolto scarso e 70.51% nella recessione, su tutte le 128 righe, molto severo. Non imporre questi valori come obbligo al giocatore: rappresentano un benchmark con shock sfavorevole uniforme per tre annate, non una riserva universale. Proposta: simulare contratti indicizzati, fabbisogno stagionale, tempi incasso GDO 72h, scorte e credito fornitore; mostrare DSCR base/stress e alert per cassa. Nessun aumento automatico dei finanziamenti; usare rating, cap, LTV e garanzie approvati. Testare fallimento con scheduler continuo: scaduto >500k per 168h, non usare DSCR<1 come default. Valutare prezzo indicizzato e limiti di procurement prima di alzare margini di tutti gli SKU.

## 6. Competizione industriale condizionale (6 mondi × 260 annate)

128 mercati attivi, ricostruiti a monte dalla domanda finale per ricetta e rese v356. FR include raccolta dedicata e scarti una sola volta, IM include solo olio dedicato meno ingredienti, esclude olio da scarti da allocare a blend e quattro IM tecnici non commerciali. Vedi `OE_v359_mercati_industriali.csv`. Per la domanda mensa, 54 ricette; denocciolatura prima di affettatura/riempimento/condite/paté, sterilizzazione CA. Non sommare stage turnover come fatturato finale. Ripartizione aziende per numero di linee M equivalenti di mercato. Ogni entrante industriale **già finanziato esogenamente** con una linea M e cassa iniziale per WC/fissi: non rappresenta il giocatore starter da 10 ha. Azienda resta nel proprio SKU e taglia, senza leva. Fino a un acquisto/anno, espansione se ritorno annuo incrementale stimato >10% e budget dopo WC; .025*n^1.6, rinnovi fisici da ore equivalenti aggregate, nessun nuovo premio. Prezzi fissi base eccetto stress, crescita domanda .3%, NPC residuo dopo ordini player, concorrenza pro-rata dentro SKU, vendite al massimo domanda input. Nessuna garanzia di accesso geografico/CRM; NPC presumibilmente capaci di coprire lo stadio residuo. Crisi due blocchi tre anni (volume -25%, input +25%, output +10%). Quota riportata ponderata per valore degli output dei singoli stadi (include intermedio), non quota di consumo finale e non somma kg e litri.

| Aziende industriali | Linee M finali | Mediana linee | Max linee | Quota valore stadi | SKU saturi finali |
|---:|---:|---:|---:|---:|---:|
|100|962|9|13|0.51%|0|
|1000|9588|9|14|6.04%|0|
|10000|96629|9|13|62.47%|6|

Nel mondo industriale 10.000, scenario base massimo 35 mercati saturi, scenario crisi massimo 64. Nella crisi fino all'8.3% delle aziende opera sotto il 35% di utilizzo; nessun deficit contabilizzato nel benchmark debt-free con cassa accumulata. La capacità finanziaria di aziende mature non dimostra sostenibilità del nuovo entrante a debito. Ingressi industriali late non sfavoriti in questo proxy (mediana 6 linee dopo 20 anni), perché ricevono capitale esogeno e accesso globale. La vera transizione da agricoltura a industria, i fornitori effettivi e i limiti 30% distretto non sono accoppiati al modello: non dichiarare l'intero multiplayer validato.

## 7. Integrazione verticale (120 configurazioni)

Portafogli agricoli v355 a 25/100/500/1000 ha, 18 cultivar/tech, 30 combinazioni compatibili di primaria + pack per dimensione. Mantenere composizione lotti e CAPEX v355; aggiornare rinnovi v357, età e raccolti durante tutte le 260 annate; per T mensa trasformare quota mensa e vendere separatamente scarti idonei a olio. Per ogni stadio scegliere taglia S/M/L/XL e numero intero omogeneo massimizzando VAN10 per la stessa quantità annuale, capacità di picco al massimo 80%. Non acquistare altro input per saturare linee: si testa azienda che usa soltanto raccolto proprio. Prezzi di trasferimento identici ai prezzi di listino fra stadi, costi fisici invariati; comparare somma dei flussi degli specialisti con flusso consolidato senza ricavi interni, admin su solo fatturato esterno, stesso numero sedi, nessun risparmio logistico o commerciale aggiuntivo. WC prudenziale, rinnovi per ore aggregate e biologici, terminale semplice; tutto venduto al prezzo base, senza mercato condiviso. CAPEX di investimento iniziale e rinnovi contabilizzati una volta. 30 ulteriori confronti solo primaria M+pack M `OE_v359_integrazione.csv` sono diagnostici per sovradimensionamento, non confronto finale di filiera completa.

| Dimensione | Agricola sola, TIR mediano | Filiera proprietari separati | Filiera gruppo integrato | VAN10 negativo integrato |
|---:|---:|---:|---:|---:|
|25 ha|13.69%|11.07%|11.23%|9/30|
|100 ha|13.95%|13.54%|13.70%|1/30|
|500 ha|13.67%|14.89%|15.19%|1/30|
|1000 ha|13.11%|15.11%|15.50%|1/30|

TIR integrato superiore al solo agricolo in 69/120 casi; vantaggio mediano integrato vs somma investimenti separati +0.205 punti percentuali; min/max integrato 7.07/20.15%. Ciò conferma che il dimensionamento minimo e la capacità del pack rendono non automaticamente dominante la filiera completa, soprattutto con poca materia prima. Il risultato non include logistica, rischio fornitori, premio qualità, marketing e canali retail, secondarie complete o nuovo sourcing; nessun rendimento garantito.

## 8. Decisione e backlog prima del lancio

**Mantenere baseline prezzi e CAPEX per ora.** Implementazione economica può proseguire con strumenti di telemetria; non congelare come finale il bilanciamento finché non sono risolti i P0.

1. P0 funzione capacità unica per preventivi/TIR/NPC/scheduler, unità ST corrette, coerenza batch/receiving e durata; riconciliare paté; test di massa e calendario reale.
2. P0 disponibilità starter protetta, crescita accessibile ai late entrant; simulare la distribuzione delle preferenze e lotti esatti, alternative e attesa senza creazione terra. Nessun cap globale utenti.
3. P0 simulatore end-to-end con agricoltura e industria nello stesso mondo, 420 categorie accessibili, transizione finanziata da 10ha, ledger unico fisico, NPC intermedio residuale e accesso ordini effettivo, cap NPC 30% distretto, acquisti da altri player e trasporti; conservazione prodotti, domanda non duplicata, WIP e scadenze. Usare strategie agricole/industriali/verticali e non soltanto VAN10 razionale. Misurare concentrazione di patrimonio, liquidità, quote per distretto/stadio, distribuzioni TIR/ROIC e marginali, entranti, tempi e prezzi.
4. P0 credito orario: 168h continuo e scaduto >500k, GDO72h, fidi, rating e garanzie prudenziali, rinnovi, pagamenti, contratti. Eseguire stress su almeno tre anni di shock e strategie a debito; nessun reset del contatore opportunistico. Non confondere gap di cassa/DSCR con default.
5. P1 più seed aleatori per ogni popolazione e shock (attualmente una traiettoria per coppia scenario/popolazione), differenziare prezzi per grado/canale, aggiornare elasticità e volatilità senza doppio shock, testare C-Level, consorzi, marketing, scorte, sostituzione e qualità. Nessuna nuova domanda automatica all'ingresso. Aumentare potenza di telemetria, non introdurre ulteriori meccaniche prima dei test.

**Verdetto:** miglioramento verificabile rispetto ai test isolati, soprattutto specializzazione e progressione del capitale; non certificazione del bilanciamento globale. Modifiche raccomandate: capacità unica, starter protetto, diagnostica credito e mercato; nessuna modifica automatica dei prezzi. Gli script sono prototipi diagnostici annuali e non il codice backend del gioco.
