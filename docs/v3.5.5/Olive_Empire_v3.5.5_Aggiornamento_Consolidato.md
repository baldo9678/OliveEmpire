# Olive Empire — v3.5.5 | Aggiornamento consolidato per Claude

**Data:** 27 novembre 2026. **Destinatario:** Claude / agente di sviluppo. **Obiettivo:** recepire le decisioni delle ultime ore, sostituire i sistemi agricoli e industriali precedenti con categorie di investimento e linee complete, e applicare i nuovi listini. Questo è un addendum operativo, non il repository del gioco né una dichiarazione di implementazione già avvenuta.

**R** = requisito concordato con il proprietario; **B** = baseline numerica stabilita per la prossima iterazione, configurabile e da stressare; **I** = scelta implementativa proposta per colmare un dettaglio non deciso; **F** = rinviato. Gli importi sono euro di gioco, non preventivi reali. I processi agricoli/alimentari sono astrazioni di gioco, non procedure tecniche per uso reale.

## 0. Mandato e precedenza

Leggi tutto questo aggiornamento prima di modificare il codice. Prevale su ogni documento precedente per le regole riscritte. Per ciò che non viene riscritto rimangono in vigore, in ordine di precedenza, `Olive_Empire_v3.5.3_Aggiornamento_Consolidato.md`, `Olive_Empire_v3.5.2_Aggiornamento_Completo.md`, `Olive_Empire_v3.5.1_Aggiornamento_Completo.md`, il catalogo v3.0 e `Olive_Empire_Manuale_Claude_v1.2.md`. Non è necessario caricare i CSV intermedi per implementare i nuovi listini: sono riportati qui. Nessuna modifica al repository è stata eseguita da chi ha scritto il documento. Prima di migrare, ispezionare schema, seed, cataloghi, scheduler, fixture, tutorial, salvataggi e asset grafici esistenti. Aggiornare PROJECT_STATUS.md e dichiarare test effettivamente svolti.

### 0.1 Modifiche sostitutive obbligatorie

| Rimuovere/disattivare | Sostituire con |
|---|---|
| Vivaio, compravendita piantine/alberi individuali, acquisto terreno nudo e costruzione manuale nuovo uliveto | Appezzamenti preconfigurati per cultivar, tecnologia, taglia ed età; rinnovo completo dell'impianto esistente |
| Prezzo fondiario uguale all'infinito o incremento globale per ettari già posseduti | Prezzo marginale esponenziale accelerato per categoria e per azienda, contatori indipendenti |
| Incremento fisso del 10% per acquisto | Tasso marginale crescente, funzione esponenziale con esponente non lineare |
| Acquisto e assemblaggio dei singoli macchinari industriali, colli di bottiglia per componente acquistabile | 60 SKU di linee complete, capacità end-to-end, installazione e manutenzione unificate |
| Trasformazione mensa esclusivamente DO/SV | DO, SV, GR, CA, SS; nuove lavorazioni secondarie; nessuna oliva al forno |
| Produzione olearia spagnola tradizionale come modello iniziale | Picual I, Arbequina I/S, Hojiblanca da olio I; Hojiblanca e Manzanilla mensa T |
| Prezzi agricoli e olio v3.5.3, fattore prezzo mensa generico | Listini varietali calibrati su più campagne, fasce di oscillazione; prezzi mensa specifici per cultivar |
| Gestione geografia tramite raggi, celle, micro-coordinate dei terreni | 48 distretti, 4 per cultivar, registro fisico unico per distretto |
| Crescita NPC che compensa qualsiasi carenza annua o mercato legato al numero di giocatori | Mercato completo dal lancio, NPC sostituiti dai player, crescita strutturale 0,3%/annata; shock reali non compensati automaticamente |
| Un solo consorzio per azienda in assoluto | Consorzi distrettuali, massimo 20 membri, uno per cultivar, secondo consorzio con sede industriale operativa in altro distretto |
| Penalità ROE dimensionale esplicita, rivalutazione automatica delle garanzie | CAPEX marginale crescente, costi amministrativi progressivi sui ricavi esterni, C-level, valore prudenziale indipendente |
| Promozioni vivaio | Promozioni su categorie fondiarie effettivamente disponibili, senza generazione gratuita di superficie |

Non azzerare aziende, lotti, debiti o commesse già accettate. Le nuove regole si applicano ai nuovi acquisti e job; migrare i vecchi beni con regole esplicite, senza duplicare capacità/valore. Conservare il mondo permanente, la grafica mediterranea 2.5D, i controlli server-side e il principio no pay-to-win.

## 1. Principi di design e calendario (R)

- Semplificare l'esecuzione, approfondire la strategia. Il giocatore deve prendere decisioni su cultivar, età, capitale, approvvigionamento, mix produttivo, mercato, credito e brand; non assemblare macchine o comprare 1.500 piantine.
- Operazioni massive, selezione per filtri, anteprima costi/resa/qualità/ETA e conferma in 2–3 click. Obiettivo 15–30 minuti al giorno anche per una grande azienda. Base include l'esecuzione massiva, il monitoraggio, code autorizzate e produzione offline.
- Un unico mondo persistente, senza reset o cap di giocatori di design. Orizzonte di verifica 260 annate ≈ 5 anni reali, non scadenza del mondo. Annata = 168 ore reali, mese simulato = 14 ore. Calendario agricolo già definito (lun–dom), raccolta nella finestra ven–dom e conferimento sabato; tick produzione 20 min, clima 6h, spedizioni scheduler al minuto/secondo. Non comprimere nuovamente tempi già reali.
- Nessun tetto globale artificiale sul patrimonio o ROE; non penalizzare il margine di gestione di una linea sana solo perché l'azienda è grande. La dimensione costa attraverso CAPEX, gestione, domanda finita e concorrenza per risorse.

## 2. Catalogo agricolo e prezzi primari (R/B)

Dodici cultivar attive, quattro per paese, sei con vocazione mensa e sei con vocazione prevalentemente olio. Sono ammesse 18 combinazioni cultivar/tecnologia. T = tradizionale, I = intensivo, S = superintensivo (non confondere con taglia industriale S). La specializzazione spagnola intensiva/superintensiva è scelta di gioco, non affermazione che in Spagna reale non esistano uliveti tradizionali. La Hojiblanca T è mensa con scarti conformi a olio; Hojiblanca I solo olio. La Manzanilla, Cerignola, Kalamon e Chalkidiki producono olio da scarti conformi, non dedicato a priori. Leccino resta oleario nel catalogo iniziale benché nella realtà sia anche da mensa.

La tabella seguente sostituisce i prezzi freschi e le quote di compatibilità precedenti; prezzi in €/kg, Q potenziale su 100, frazione mensa media non diritto garantito di vendita. Base fresco normalizzata a partire dalle tre campagne 2024/25, 2025/26, 2026/27 fornite dal proprietario, non dalla sola rilevazione di novembre. Nessuna verifica esterna indipendente delle quotazioni. I prezzi per scarti di quattro cultivar sono stime di gioco.

| Cultivar | Paese | Sistemi | kg/ha T teorici | Resa olio massa | Mensa su T | Fresco mensa €/kg | Fresco olio €/kg | g/frutto | Q mensa | Q olio |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Nocellara | IT | T | 7000 | 16% | 80% | 1.846 | 1.170 | 8.0 | 97 | 96 |
| Cerignola | IT | T | 6000 | 12% | 85% | 2.111 | 0.320 | 11.0 | 98 | 85 |
| Coratina | IT | TI | 6500 | 22% | 0% | — | 0.795 | 4.0 | — | 98 |
| Leccino | IT | TI | 7000 | 18% | 0% | — | 0.733 | 3.0 | — | 95 |
| Picual | ES | I | 7500 | 22% | 0% | — | 0.567 | 3.5 | — | 95 |
| Arbequina | ES | IS | 6000 | 19% | 0% | — | 0.584 | 2.0 | — | 94 |
| Hojiblanca | ES | TI | 7500 | 18% | 70% | 1.262 | 0.566 | 5.0 | 94 | 94 |
| Manzanilla | ES | T | 8000 | 17% | 80% | 1.282 | 0.430 | 5.0 | 93 | 91 |
| Koroneiki | GR | TIS | 6500 | 21% | 0% | — | 0.611 | 1.5 | — | 96 |
| Tsounati | GR | T | 8000 | 22% | 0% | — | 0.762 | 3.0 | — | 95 |
| Kalamon | GR | T | 6500 | 19% | 80% | 1.850 | 0.480 | 6.0 | 96 | 88 |
| Chalkidiki | GR | T | 7500 | 16% | 85% | 1.521 | 0.400 | 9.0 | 97 | 89 |

La resa T teorica di Picual/Arbequina è solo il denominatore dei moltiplicatori, non uno SKU acquistabile. Per le olive da olio `litri = kg * estrazione_massica / 0.916`. Densità unica convenzionale 0,916 kg/L, sostituisce 0,915 nelle nuove ricette, senza riscrivere lotti storici. Prezzi base freschi riferiti alla qualità di riferimento v3.5.2 (Q85); applicare curva Q una sola volta nel motore reale. I TIR di confronto sotto sono calcolati a prezzi base e senza premi Q/DOP/BIO.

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

Raccolta: mensa manuale con giornata compressa 30 min, 90 €/operaio/giorno, produttività interpolata 180–270 kg/giorno sui nodi resa pianta 18,333/25,667/36,667/46,667/56,667 kg; applicare congestione v3.5.2. Abbacchiatori compatibili, penalità mensa −10; scuotitore 750 €/ha e 2 ha/giornata, −25 Q mensa; scavallante 850 €/ha e 6 ha/giornata, −40 Q mensa; Q olio senza malus immediato per raccolta, danni/degrado temporale separati. Acquisto mezzi propri, costi e capacità preesistenti restano, nessuna tariffa contoterzi sovrapposta. Cassette 25 kg, cassoni 240 kg. Gli impianti da olio I/S privilegiano raccolta meccanica. Non forzare la stessa tariffa per ettaro su ogni annata se cambia stato di raccolta o superficie effettivamente lavorata.

### 2.3 Curve produttive e salute (R/B)

T/I/S densità 150/400/1600 piante/ha, moltiplicatori resa adulta 1/1,45/2, piena produzione T15/I9/S5. Curve lineari tra nodi:

| Sistema | Età: frazione della resa adulta |
|---|---|
| T | 0:0, 2:0, 3:.05, 4:.15, 5:.25, 6:.35, 7:.45, 8:.55, 9:.60, 10:.67, 15:1, 80:1, 100:.95 |
| I | 0:0, 2:.10, 3:.25, 5:.65, 9:1, 10:1, 15:1, 20:1, 25:.95, 35:.85, 50:.65, 80:.30 |
| S | 0:0, 2:.20, 3:.55, 5:1, 9:1, 10:1, 15:.95, 20:.80, 25:.60 |

Nessuno stress da trapianto per acquisto di uliveto già radicato. Il rinnovo è un servizio sull'area esistente, non una compravendita di piante. I rinnovo indicativo 45 annate, S25; il giocatore può rinnovare prima o dopo compatibilmente con salute e resa, non istantaneamente. I: S oltre 25 mantenere il nodo finale finché non calibrata la coda, non inventare un reset automatico di proprietà. Età sanitaria: moltiplicatore rischio 1–5=1, 6–15=.85, 16–30=1, 31–40=1.15, 41–50=1.35, 51–60=1.6, 61–80=2, 81–100=2.5, 100+=3, condizionato al rischio effettivo, cap 1 sulla probabilità. La vecchiaia non implica perdita produttiva certa. Alternanza, clima, potatura, nutrizione, acqua e malattie rimangono sistemi attivi.

## 3. Nuovo mercato degli appezzamenti (R)

Taglie XS=10 ha, S=15 ha, M=25 ha, L=35 ha, XL=50 ha. Impianti T acquistabili con età nominale 5,10,15,20,25,30; I/S 1,3,5. 10 cultivar T ×6 età×5 taglie=300; 6 I×3×5=90; 2 S×3×5=30; totale 420 categorie. Una categoria è `LAND:{cultivar}:{tech}:{initial_age}:{size}`. `plot_id` identifica invece un appezzamento fisico unico. Il distretto non è parte del contatore prezzo, per evitare azzeramenti cambiando distretto.

Ogni offerta indica distretto, cultivar, tecnologia, età effettiva, taglia, fertilità, acqua, pendenza, stato sanitario, irrigazione e certificazioni (non garantite dal trasferimento). Valore base comprende alberi radicati, preparazione e irrigazione ordinaria già presente; nessun costo vivaio, posa o stress da trapianto aggiuntivo. S obbligatoriamente irrigato e terreno compatibile; I in questo listino con irrigazione ordinaria. Piante invecchiano normalmente. I: etichetta categoria originaria immutabile dopo emissione, età biologica reale visibile e valorizzata; mai ringiovanire piante per adattarle a una categoria. Le nuove offerte NPC devono provenire da inventario fisico con coorti e disponibilità reale; le 420 categorie sono template commerciali, non 420 disponibilità infinite per distretto. Nuovi impianti NPC si generano soltanto su riserva reale e rispettano il tempo biologico, con maturazione pianificata. Nessun acquisto terra nuda dai player nel nuovo catalogo. Mantenere riserva non ancora sviluppata NPC. Se salvataggio contiene terreno nudo, consentire completamento tramite servizio unico o vendita; non confiscare retroattivamente.

B rinnovo integrato su ettari già posseduti (età di ripartenza 1, infrastrutture esistenti preservate salvo riparazione richiesta): T 4.500 €/ha, I 6.500 €/ha, S 12.000 €/ha × fattore varietale sotto. Include rimozione piante, nuova posa e preparazione, non nuovo terreno o nuova irrigazione. Solo se compatibile con salute, slot, risorse e tecnologia; niente contatore di acquisto fondiario se superficie invariata. Nessun prezzo per singola pianta. Durata B servizio 2h per 10ha, arrotondamento per slot; uliveto indisponibile nel periodo. Non cambiare cultivar/tecnologia gratuitamente; conversione completa eventualmente successiva come scelta costosa e vincolata al distretto, non riaprire vivaio.

| Cultivar | Fattore rinnovo | T €/ha | I €/ha | S €/ha |
| --- | --- | --- | --- | --- |
| Nocellara | 1.15 | 5.175 | — | — |
| Cerignola | 1.20 | 5.400 | — | — |
| Coratina | 1.00 | 4.500 | 6.500 | — |
| Leccino | 1.00 | 4.500 | 6.500 | — |
| Picual | 1.00 | — | 6.500 | — |
| Arbequina | 0.90 | — | 5.850 | 10.800 |
| Hojiblanca | 1.00 | 4.500 | 6.500 | — |
| Manzanilla | 1.00 | 4.500 | — | — |
| Koroneiki | 1.00 | 4.500 | 6.500 | 12.000 |
| Tsounati | 1.00 | 4.500 | — | — |
| Kalamon | 1.10 | 4.950 | — | — |
| Chalkidiki | 1.10 | 4.950 | — | — |

## 4. Listino completo dei 420 appezzamenti (B)

Prezzo base in euro per l'intero lotto, impianto sano, caratteristiche normali, primo acquisto della categoria, prima di onere acquisizione 2% e premio esponenziale. Nessuno sconto volume automatico per la terra. Per generare il seed: `base_total_eur = base_eur_ha * area_ha`. Fattori per condizioni particolari applicati separatamente, una sola volta. Prezzo medio a regime del T sano intorno a 26.500–29.000 €/ha (sostituisce vecchio fisso 30k).

**Metodo di calibrazione effettivamente eseguito per questo aggiornamento:** flussi agricoli a 20 annate, prezzi freschi del §2, crescita biologica senza trapianto, costi colturali `target*(.45+.55*g)`, raccolta come nel benchmark precedente, rinnovi I/S, onere acquisto 2%, amministrazione 0,5% + 500 azienda +1.500 sede, ripartiti su 10 ha, residuo prudenziale indipendente dalla scarsità. Stima prezzo compatibile con TIR precedente per sistema `PV=NPV(TIR_target, flussi futuri)/1.02`, peso 80% PV/20% prezzo età di riferimento, arrotondamento 500 €, minimo di costo di impianto/terra per età. Il valore TIR precedente è un obiettivo di confronto, non un vincolo. Prezzi minimi T5/10/adulto 12.500/17.000/21.000; I1/3/5 12.000/15.000/18.000; S1/3/5 15.500/19.500/23.000. Ancora da verificare in motore reale qualità effettiva, fertilità, logistica, rischio, invenduto, perdita pluriennale e liquidità.

### Nocellara

| Tech | Età SKU | €/ha | XS 10 ha | S 15 ha | M 25 ha | L 35 ha | XL 50 ha | TIR 10 ha, base |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| T | 5 | 14.500 | 145.000 | 217.500 | 362.500 | 507.500 | 725.000 | 19.65% |
| T | 10 | 24.000 | 240.000 | 360.000 | 600.000 | 840.000 | 1.200.000 | 20.90% |
| T | 15 | 29.000 | 290.000 | 435.000 | 725.000 | 1.015.000 | 1.450.000 | 21.28% |
| T | 20 | 29.000 | 290.000 | 435.000 | 725.000 | 1.015.000 | 1.450.000 | 21.28% |
| T | 25 | 29.000 | 290.000 | 435.000 | 725.000 | 1.015.000 | 1.450.000 | 21.28% |
| T | 30 | 29.000 | 290.000 | 435.000 | 725.000 | 1.015.000 | 1.450.000 | 21.28% |

### Cerignola

| Tech | Età SKU | €/ha | XS 10 ha | S 15 ha | M 25 ha | L 35 ha | XL 50 ha | TIR 10 ha, base |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| T | 5 | 14.500 | 145.000 | 217.500 | 362.500 | 507.500 | 725.000 | 18.08% |
| T | 10 | 24.500 | 245.000 | 367.500 | 612.500 | 857.500 | 1.225.000 | 18.53% |
| T | 15 | 29.000 | 290.000 | 435.000 | 725.000 | 1.015.000 | 1.450.000 | 19.08% |
| T | 20 | 29.000 | 290.000 | 435.000 | 725.000 | 1.015.000 | 1.450.000 | 19.08% |
| T | 25 | 29.000 | 290.000 | 435.000 | 725.000 | 1.015.000 | 1.450.000 | 19.08% |
| T | 30 | 29.000 | 290.000 | 435.000 | 725.000 | 1.015.000 | 1.450.000 | 19.08% |

### Coratina

| Tech | Età SKU | €/ha | XS 10 ha | S 15 ha | M 25 ha | L 35 ha | XL 50 ha | TIR 10 ha, base |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| T | 5 | 15.500 | 155.000 | 232.500 | 387.500 | 542.500 | 775.000 | 8.34% |
| T | 10 | 23.500 | 235.000 | 352.500 | 587.500 | 822.500 | 1.175.000 | 8.35% |
| T | 15 | 26.500 | 265.000 | 397.500 | 662.500 | 927.500 | 1.325.000 | 8.48% |
| T | 20 | 26.500 | 265.000 | 397.500 | 662.500 | 927.500 | 1.325.000 | 8.48% |
| T | 25 | 26.500 | 265.000 | 397.500 | 662.500 | 927.500 | 1.325.000 | 8.48% |
| T | 30 | 26.500 | 265.000 | 397.500 | 662.500 | 927.500 | 1.325.000 | 8.48% |
| I | 1 | 12.000 | 120.000 | 180.000 | 300.000 | 420.000 | 600.000 | 15.68% |
| I | 3 | 16.500 | 165.000 | 247.500 | 412.500 | 577.500 | 825.000 | 17.51% |
| I | 5 | 21.500 | 215.000 | 322.500 | 537.500 | 752.500 | 1.075.000 | 17.83% |

### Leccino

| Tech | Età SKU | €/ha | XS 10 ha | S 15 ha | M 25 ha | L 35 ha | XL 50 ha | TIR 10 ha, base |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| T | 5 | 15.500 | 155.000 | 232.500 | 387.500 | 542.500 | 775.000 | 8.94% |
| T | 10 | 23.000 | 230.000 | 345.000 | 575.000 | 805.000 | 1.150.000 | 9.16% |
| T | 15 | 26.500 | 265.000 | 397.500 | 662.500 | 927.500 | 1.325.000 | 9.08% |
| T | 20 | 26.500 | 265.000 | 397.500 | 662.500 | 927.500 | 1.325.000 | 9.08% |
| T | 25 | 26.500 | 265.000 | 397.500 | 662.500 | 927.500 | 1.325.000 | 9.08% |
| T | 30 | 26.500 | 265.000 | 397.500 | 662.500 | 927.500 | 1.325.000 | 9.08% |
| I | 1 | 12.000 | 120.000 | 180.000 | 300.000 | 420.000 | 600.000 | 16.24% |
| I | 3 | 16.500 | 165.000 | 247.500 | 412.500 | 577.500 | 825.000 | 18.09% |
| I | 5 | 21.500 | 215.000 | 322.500 | 537.500 | 752.500 | 1.075.000 | 18.41% |

### Picual

| Tech | Età SKU | €/ha | XS 10 ha | S 15 ha | M 25 ha | L 35 ha | XL 50 ha | TIR 10 ha, base |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| I | 1 | 12.000 | 120.000 | 180.000 | 300.000 | 420.000 | 600.000 | 12.44% |
| I | 3 | 16.500 | 165.000 | 247.500 | 412.500 | 577.500 | 825.000 | 13.48% |
| I | 5 | 21.000 | 210.000 | 315.000 | 525.000 | 735.000 | 1.050.000 | 13.62% |

### Arbequina

| Tech | Età SKU | €/ha | XS 10 ha | S 15 ha | M 25 ha | L 35 ha | XL 50 ha | TIR 10 ha, base |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| I | 1 | 12.000 | 120.000 | 180.000 | 300.000 | 420.000 | 600.000 | 9.11% |
| I | 3 | 16.500 | 165.000 | 247.500 | 412.500 | 577.500 | 825.000 | 9.57% |
| I | 5 | 20.500 | 205.000 | 307.500 | 512.500 | 717.500 | 1.025.000 | 9.59% |
| S | 1 | 19.500 | 195.000 | 292.500 | 487.500 | 682.500 | 975.000 | 13.08% |
| S | 3 | 27.000 | 270.000 | 405.000 | 675.000 | 945.000 | 1.350.000 | 12.96% |
| S | 5 | 30.500 | 305.000 | 457.500 | 762.500 | 1.067.500 | 1.525.000 | 12.52% |

### Hojiblanca

| Tech | Età SKU | €/ha | XS 10 ha | S 15 ha | M 25 ha | L 35 ha | XL 50 ha | TIR 10 ha, base |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| T | 5 | 15.000 | 150.000 | 225.000 | 375.000 | 525.000 | 750.000 | 9.85% |
| T | 10 | 23.000 | 230.000 | 345.000 | 575.000 | 805.000 | 1.150.000 | 10.05% |
| T | 15 | 27.000 | 270.000 | 405.000 | 675.000 | 945.000 | 1.350.000 | 9.99% |
| T | 20 | 27.000 | 270.000 | 405.000 | 675.000 | 945.000 | 1.350.000 | 9.99% |
| T | 25 | 27.000 | 270.000 | 405.000 | 675.000 | 945.000 | 1.350.000 | 9.99% |
| T | 30 | 27.000 | 270.000 | 405.000 | 675.000 | 945.000 | 1.350.000 | 9.99% |
| I | 1 | 12.000 | 120.000 | 180.000 | 300.000 | 420.000 | 600.000 | 12.41% |
| I | 3 | 16.500 | 165.000 | 247.500 | 412.500 | 577.500 | 825.000 | 13.45% |
| I | 5 | 21.000 | 210.000 | 315.000 | 525.000 | 735.000 | 1.050.000 | 13.58% |

### Manzanilla

| Tech | Età SKU | €/ha | XS 10 ha | S 15 ha | M 25 ha | L 35 ha | XL 50 ha | TIR 10 ha, base |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| T | 5 | 14.500 | 145.000 | 217.500 | 362.500 | 507.500 | 725.000 | 12.63% |
| T | 10 | 23.000 | 230.000 | 345.000 | 575.000 | 805.000 | 1.150.000 | 13.07% |
| T | 15 | 27.000 | 270.000 | 405.000 | 675.000 | 945.000 | 1.350.000 | 13.26% |
| T | 20 | 27.000 | 270.000 | 405.000 | 675.000 | 945.000 | 1.350.000 | 13.26% |
| T | 25 | 27.000 | 270.000 | 405.000 | 675.000 | 945.000 | 1.350.000 | 13.26% |
| T | 30 | 27.000 | 270.000 | 405.000 | 675.000 | 945.000 | 1.350.000 | 13.26% |

### Koroneiki

| Tech | Età SKU | €/ha | XS 10 ha | S 15 ha | M 25 ha | L 35 ha | XL 50 ha | TIR 10 ha, base |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| T | 5 | 17.500 | 175.000 | 262.500 | 437.500 | 612.500 | 875.000 | 4.68% |
| T | 10 | 24.500 | 245.000 | 367.500 | 612.500 | 857.500 | 1.225.000 | 4.62% |
| T | 15 | 27.000 | 270.000 | 405.000 | 675.000 | 945.000 | 1.350.000 | 4.66% |
| T | 20 | 27.000 | 270.000 | 405.000 | 675.000 | 945.000 | 1.350.000 | 4.66% |
| T | 25 | 27.000 | 270.000 | 405.000 | 675.000 | 945.000 | 1.350.000 | 4.66% |
| T | 30 | 27.000 | 270.000 | 405.000 | 675.000 | 945.000 | 1.350.000 | 4.66% |
| I | 1 | 12.000 | 120.000 | 180.000 | 300.000 | 420.000 | 600.000 | 11.62% |
| I | 3 | 17.000 | 170.000 | 255.000 | 425.000 | 595.000 | 850.000 | 12.14% |
| I | 5 | 21.000 | 210.000 | 315.000 | 525.000 | 735.000 | 1.050.000 | 12.45% |
| S | 1 | 20.000 | 200.000 | 300.000 | 500.000 | 700.000 | 1.000.000 | 15.29% |
| S | 3 | 28.000 | 280.000 | 420.000 | 700.000 | 980.000 | 1.400.000 | 15.39% |
| S | 5 | 32.000 | 320.000 | 480.000 | 800.000 | 1.120.000 | 1.600.000 | 14.95% |

### Tsounati

| Tech | Età SKU | €/ha | XS 10 ha | S 15 ha | M 25 ha | L 35 ha | XL 50 ha | TIR 10 ha, base |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| T | 5 | 14.500 | 145.000 | 217.500 | 362.500 | 507.500 | 725.000 | 13.05% |
| T | 10 | 23.000 | 230.000 | 345.000 | 575.000 | 805.000 | 1.150.000 | 13.18% |
| T | 15 | 26.500 | 265.000 | 397.500 | 662.500 | 927.500 | 1.325.000 | 13.37% |
| T | 20 | 26.500 | 265.000 | 397.500 | 662.500 | 927.500 | 1.325.000 | 13.37% |
| T | 25 | 26.500 | 265.000 | 397.500 | 662.500 | 927.500 | 1.325.000 | 13.37% |
| T | 30 | 26.500 | 265.000 | 397.500 | 662.500 | 927.500 | 1.325.000 | 13.37% |

### Kalamon

| Tech | Età SKU | €/ha | XS 10 ha | S 15 ha | M 25 ha | L 35 ha | XL 50 ha | TIR 10 ha, base |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| T | 5 | 14.500 | 145.000 | 217.500 | 362.500 | 507.500 | 725.000 | 16.57% |
| T | 10 | 24.000 | 240.000 | 360.000 | 600.000 | 840.000 | 1.200.000 | 17.03% |
| T | 15 | 28.500 | 285.000 | 427.500 | 712.500 | 997.500 | 1.425.000 | 17.36% |
| T | 20 | 28.500 | 285.000 | 427.500 | 712.500 | 997.500 | 1.425.000 | 17.36% |
| T | 25 | 28.500 | 285.000 | 427.500 | 712.500 | 997.500 | 1.425.000 | 17.36% |
| T | 30 | 28.500 | 285.000 | 427.500 | 712.500 | 997.500 | 1.425.000 | 17.36% |

### Chalkidiki

| Tech | Età SKU | €/ha | XS 10 ha | S 15 ha | M 25 ha | L 35 ha | XL 50 ha | TIR 10 ha, base |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| T | 5 | 14.500 | 145.000 | 217.500 | 362.500 | 507.500 | 725.000 | 15.46% |
| T | 10 | 23.500 | 235.000 | 352.500 | 587.500 | 822.500 | 1.175.000 | 16.17% |
| T | 15 | 28.000 | 280.000 | 420.000 | 700.000 | 980.000 | 1.400.000 | 16.40% |
| T | 20 | 28.000 | 280.000 | 420.000 | 700.000 | 980.000 | 1.400.000 | 16.40% |
| T | 25 | 28.000 | 280.000 | 420.000 | 700.000 | 980.000 | 1.400.000 | 16.40% |
| T | 30 | 28.000 | 280.000 | 420.000 | 700.000 | 980.000 | 1.400.000 | 16.40% |

### 4.1 Caratteristiche e costo effettivo (I/B)

Per uliveti diversi dallo standard: base normale = salute buona, fertilità normale, acqua adeguata, pendenza compatibile. Le componenti di produttività esistenti (.8/1/1.2/1.4 fertilità, .8/1/1.25 acqua, .8/.95/1.1 pendenza) influenzano la resa e compatibilità secondo regole preesistenti, non si applicano indiscriminatamente anche al prezzo. Proposta implementativa per prezzi: `P_phys_ha=7500*F_land+(P_base_ha-7500)*F_bio`; F_land=clamp(.70,1.50,sqrt(fertilità*acqua*pendenza_norm)), pendenza_norm normalizzata alla condizione standard di catalogo; F_bio eccellente1.08, buono1, trascurato.80, degradato.58. Evitare moltiplicare due volte gli stessi effetti su prezzo e resa. In condizioni standard fattori1. Prezzo di trasferimento player–player distinto da riferimento NPC. Nessun aumento garanzia automatica per Q potenziale o certificazioni; valore residuo fondiario prudenziale calcolato su asset fisico, non sul sovrapprezzo individuale.

### 4.2 TIR agricoli aggiornati dopo eliminazione vivaio

Miglior primo acquisto per sistema a 20 annate (10ha); a destra confronto con lotto 50ha di stessa categoria e stesso prezzo/ha. Il costo amministrativo fisso per ettaro diminuisce con dimensione; il vantaggio premium deriva da coltura, non bonus per piccola azienda. Questi sono benchmark deterministici di asset; i risultati stocastici del precedente modello, non applicabili automaticamente al nuovo catalogo, sono riportati più avanti.

| Cultivar | Tech | Età migliore | CAPEX €/ha | TIR 10ha | TIR 50ha |
| --- | --- | --- | --- | --- | --- |
| Nocellara | T | 15 | 29.000 | 21.28% | 21.82% |
| Cerignola | T | 15 | 29.000 | 19.08% | 19.62% |
| Coratina | T | 15 | 26.500 | 8.48% | 9.07% |
| Coratina | I | 5 | 21.500 | 17.83% | 18.49% |
| Leccino | T | 10 | 23.000 | 9.16% | 9.77% |
| Leccino | I | 5 | 21.500 | 18.41% | 19.07% |
| Picual | I | 5 | 21.000 | 13.62% | 14.31% |
| Arbequina | I | 5 | 20.500 | 9.59% | 10.31% |
| Arbequina | S | 1 | 19.500 | 13.08% | 13.71% |
| Hojiblanca | T | 10 | 23.000 | 10.05% | 10.66% |
| Hojiblanca | I | 5 | 21.000 | 13.58% | 14.27% |
| Manzanilla | T | 15 | 27.000 | 13.26% | 13.84% |
| Koroneiki | T | 5 | 17.500 | 4.68% | 5.33% |
| Koroneiki | I | 5 | 21.000 | 12.45% | 13.14% |
| Koroneiki | S | 3 | 28.000 | 15.39% | 15.95% |
| Tsounati | T | 15 | 26.500 | 13.37% | 13.97% |
| Kalamon | T | 15 | 28.500 | 17.36% | 17.92% |
| Chalkidiki | T | 15 | 28.000 | 16.40% | 16.96% |

## 5. Scarsità, progressione esponenziale e contabilità (R/B/I)

R: ogni acquisto della stessa categoria aumenta il prezzo marginale, con incremento percentuale a sua volta crescente. Acquisto di diversa taglia, età originaria, cultivar o tecnologia riparte dal proprio contatore. Nessun moltiplicatore generale per ettari totali. Cambio distretto e vendita del bene non azzerano il contatore aziendale. Nessuna rivalutazione automatica dei beni precedenti.

**B curva fondiaria adottata per il prossimo seed, dopo stress test delle alternative:**

```
category_count = count_successful_expansion_purchases(company_id, category_id)
M_land = exp(0.06 * category_count ^ 2.5)
P_npc = P_physical * M_land
fee = 0.02 * P_npc
```

Il `^` è elevamento a potenza matematico, in TS usare `pow`, non XOR. Primo acquisto: count=0, M=1. La formula precedente `exp(.025*n^1.6)` era preliminare; con accesso a tutte le categorie si è dimostrata troppo blanda nel test di crescita. La nuova curva mantiene un aumento iniziale relativamente piccolo e accelera di molto dopo ripetuti acquisti. Prezzo d'esempio: Picual intensiva M25 ha età5, 21.000 €/ha, base 525.000 €. Imposta/fee separata.

| Acquisto stessa categoria | Moltiplicatore | Incremento sul precedente | Prezzo esempio € |
| --- | --- | --- | --- |
| 1 | 1.000 | — | 525.000 |
| 2 | 1.062 | 6.2% | 557.464 |
| 3 | 1.404 | 32.2% | 737.163 |
| 4 | 2.548 | 81.5% | 1.337.698 |
| 5 | 6.821 | 167.7% | 3.581.003 |
| 6 | 28.620 | 319.6% | 15.025.443 |
| 7 | 198.522 | 593.6% | 104.223.833 |
| 8 | 2388.710 | 1103.2% | 1.254.072.881 |

Nessuna quantità massima hardcoded per categoria, ma prezzo elevato rende scelta poco conveniente. Non calcolare valori esponenziali non rappresentabili: lavorare con Decimal e log-prezzo per confronto di solvibilità; mostrare non finanziabile/non acquistabile per budget insufficiente, senza plafonare il moltiplicatore creando una nuova possibilità di snowball. Prezzo server-authoritative, preventivo con scadenza e transazione atomica su contatore e riserva, aggiornare solo a compravendita conclusa. Multibuy elabora ogni unità in sequenza sul nuovo contatore, non prezzo del primo per tutte; preventivo aggregato con prezzo marginale di ogni pezzo. Prima dotazione gratuita 10ha non incrementa contatore; rinnovo della superficie già posseduta non è un acquisto nuovo. Tutti i terreni acquisiti (anche mercato secondario) occupano riserva territoriale e cap antitrust.

**Scarsità effettiva:** inventario limitato e aste/compravendita di beni effettivi. Non aggiungere un ulteriore coefficiente globale automatico sul prezzo iniziale di tutte le aziende: il nuovo acquirente di una categoria deve accedere al prezzo base quando esiste offerta NPC al prezzo di catalogo; offerte player possono avere prezzo proprio. Questa è una risoluzione I della precedente proposta di scarsità territoriale moltiplicativa.

I mercato secondario: prezzo concordato del bene fisico `P_sale`, più premio individuale `P_ref_category*(M_land-1)` versato a NPC come costo di acquisizione non recuperabile (non ricavo del venditore); onere 2% sul totale. Il venditore riceve prezzo concordato meno eventuali oneri propri già previsti. Nessuna garanzia che il mercato accetti prezzo di vendita pari al CAPEX storico. Per offerte NPC il premio è già incluso in P_npc, non addebitarlo di nuovo. Vincolare preventivo a id categoria e snapshot offerta. Vietare transfer gratuiti fra aziende, compravendite anomale/wash trade, acquisto tramite account controllati. Prezzi base del catalogo, contatore e costo storico restano distinti.

**Contabilità**: premio di espansione come parte del costo storico dell'acquisizione, con valutazione prudenziale e impairment immediato se recuperabilità inferiore; non è costo operativo ordinario della coltivazione/trasformazione. Non conteggiare due volte in EBITDA o cash flow. Valore garanzia `min(costo storico fisico al netto premio, valore recuperabile prudente, valore catalogo fisico corrente)` al netto di usura, deterioramento e debiti; il premio non aumenta la garanzia né il plafond. Eventuale svalutazione patrimoniale contabile esplicita. Il finanziamento acquisto segue LTV prudenziale e cap aggregato, premio da liquidità propria. Rivalutazioni solo motivate da valore fisico/mercato effettivo, non dal contatore personale. Patrimonio analitico distingue costo storico, premium pagato e valore recuperabile. No arbitraggio finanziario o di rivendita. Applicare medesima regola ai nuovi asset industriali.

### 5.1 Stress test nuovo CAPEX — risultati realmente calcolati

Test rappresentativo di 260 annate, partenza 10 ha adulti +30.000 liquidità, nessun debito, reinvestimento 70% della cassa eccedente una riserva di costi annui, selezione della categoria con maggiore valore attuale/prezzo, tutte le 420 alternative accessibili, limite aggregato cultivar pari al 20% della sua superficie, costi amministrativi progressivi. Sono traiettorie separate, non una popolazione multiplayer. Per il nuovo modello i TIR marginali minimi del 6%/10% sono scelte di strategia del simulatore, non regole del gioco. Le aziende possono comprare anche asset meno convenienti. La disponibilità degli asset è ottimistica; assenza di concorrenza, vendite tutte a prezzo base, cambio distretto semplificato, nessuna saturazione commerciale, nessuna geografia effettiva. I risultati mostrano il rischio di diversificare soltanto per riaprire contatori; non sono previsioni.

| Curva | k | TIR soglia simulatore | 26 annate ha | 52 ha | 104 ha | 260 ha |
| --- | --- | --- | --- | --- | --- | --- |
| Vecchia proposta α1,6 | 0.025 | 6.00% | 540 | 19.935 | 90.620 | 90.620 |
| Vecchia proposta α1,6 | 0.025 | 10.00% | 540 | 20.865 | 53.055 | 53.055 |
| Alternativa α1,6 | 0.100 | 6.00% | 485 | 15.895 | 41.415 | 41.415 |
| Alternativa α1,6 | 0.100 | 10.00% | 490 | 17.360 | 24.675 | 24.675 |
| Alternativa α2,5 | 0.025 | 6.00% | 540 | 19.595 | 45.610 | 45.610 |
| Alternativa α2,5 | 0.025 | 10.00% | 540 | 20.690 | 29.450 | 29.450 |
| Alternativa α2,5 | 0.040 | 6.00% | 510 | 17.800 | 38.910 | 38.910 |
| Alternativa α2,5 | 0.040 | 10.00% | 540 | 19.785 | 26.175 | 26.175 |
| Seed α2,5 | 0.060 | 6.00% | 495 | 16.955 | 32.935 | 32.935 |
| Seed α2,5 | 0.060 | 10.00% | 495 | 18.475 | 21.520 | 21.520 |

Per partenza Arbequina, nuova curva (.06,2.5) e soglia6%: 210/8.305/32.935/32.935 ha a 26/52/104/260 annate; soglia10%: 220/8.430/21.520/21.520 ha. Per Nocellara: come tabella. A parità di accesso perfetto a 420 categorie, i primi acquisti da soli valgono teoricamente 84 profili età/tecnologia ×135 ha = 11.340 ha. Nessuna curva per singola categoria può, da sola, garantire che un gruppo globale non arrivi a grandi dimensioni; servono offerta reale, capacità di mercato, credito prudente e concorrenti. Non introdurre malus di margine o cap globale per correggere questo test. Il nuovo coefficiente riduce fortemente la crescita finale rispetto alla prima proposta, ma il ritmo iniziale resta rapido nello scenario ottimistico. Verificare in mondo multiagente, soprattutto strategie senza soglia TIR, prima del freeze.

## 6. Nuovo catalogo industriale: 15 famiglie ×4 taglie = 60 linee complete (R)

Ogni linea è uno SKU acquistabile autonomo (`LINE:{family}:{size}`), non una distinta base di macchine da comprare. Taglie S/M/L/XL, nessun livello sblocco. Un'unica condizione, vita utile, potenza/capacità, ingombro, costo e installazione. Una linea completa comprende ricevimento interno, macchine indispensabili, accessori, vasche di processo per il ciclo, controlli, trasporto interno e avviamento tecnico; non comprende fabbricato, terreno industriale, magazzino di prodotto finito, contenitori di vendita, input fisici o capacità di deposito refrigerata. Le linee non condividono macchine interne; condividono soltanto buffer, utilities, stoccaggio e spazio esplicitamente prenotati. Evitare costi duplicati di ogni singola macchina.

R gerarchia di capacità: le 6 trasformazioni a monte lavorano grandi volumi, le lavorazioni secondarie meno, il confezionamento ha capacità maggiore in taglia equivalente. Il confezionamento sterilizzato è più lento dell'ordinario, ma più veloce delle secondarie della stessa taglia. Confrontare unità omogenee: kg o L/ora e capacità statica/tempo ciclo, non t/ciclo direttamente contro t/h. Le nuove capacità delle cinque primarie mensa sono state aumentate rispetto alla prima proposta in chat, in modo che tutte superino la secondaria più veloce della stessa taglia.

### 6.1 Listino e parametri completi (B)

Prezzi in euro per linea installabile, prima del premio di espansione. Parametri derivati da riferimenti macchinari v3.0 e proposte OM07–OM10/CP14, poi ridimensionati per le nuove portate e per la capacità di processo inclusa. Non sommare di nuovo i macchinari del vecchio catalogo. Sono baseline ingegneristico-economiche, non prezzi verificati da preventivi o risultati di un nuovo TIR completo. Le maggiori portate rispetto al vecchio catalogo richiedono un'architettura interna dimensionata di conseguenza (non riusare i vecchi colli di bottiglia). Gli importi di installazione ordinaria sono inclusi, edificio e buffer separati. `line_id` univoco. `capacity` input nominale o statico, non output. Per IM/CF/ST capacità di riferimento a confezione da 1 L/1 kg netto; vedi conversione formato.

| SKU | Capacità nominale | Unità | Ciclo h | Prezzo base € | m² | Installazione h | Setup €/job |
| --- | --- | --- | --- | --- | --- | --- | --- |
| LINE:FR:S | 2.000 | kg/h | — | 80.000 | 55 | 2 | 5 |
| LINE:FR:M | 6.000 | kg/h | — | 185.000 | 110 | 6 | 15 |
| LINE:FR:L | 15.000 | kg/h | — | 395.000 | 220 | 12 | 40 |
| LINE:FR:XL | 40.000 | kg/h | — | 850.000 | 450 | 24 | 90 |
| LINE:DO:S | 32.000 | kg/ciclo | 21 | 50.000 | 60 | 2 | 5 |
| LINE:DO:M | 84.000 | kg/ciclo | 21 | 135.000 | 130 | 6 | 15 |
| LINE:DO:L | 210.000 | kg/ciclo | 21 | 300.000 | 320 | 12 | 40 |
| LINE:DO:XL | 525.000 | kg/ciclo | 21 | 650.000 | 750 | 24 | 90 |
| LINE:SV:S | 74.000 | kg/ciclo | 49 | 70.000 | 85 | 2 | 5 |
| LINE:SV:M | 196.000 | kg/ciclo | 49 | 170.000 | 180 | 6 | 15 |
| LINE:SV:L | 490.000 | kg/ciclo | 49 | 380.000 | 430 | 12 | 40 |
| LINE:SV:XL | 1.225.000 | kg/ciclo | 49 | 850.000 | 1050 | 24 | 90 |
| LINE:GR:S | 168.000 | kg/ciclo | 112 | 90.000 | 125 | 2 | 5 |
| LINE:GR:M | 448.000 | kg/ciclo | 112 | 225.000 | 270 | 6 | 15 |
| LINE:GR:L | 1.120.000 | kg/ciclo | 112 | 520.000 | 650 | 12 | 40 |
| LINE:GR:XL | 2.800.000 | kg/ciclo | 112 | 1.150.000 | 1500 | 24 | 90 |
| LINE:CA:S | 42.000 | kg/ciclo | 28 | 100.000 | 85 | 2 | 5 |
| LINE:CA:M | 112.000 | kg/ciclo | 28 | 240.000 | 180 | 6 | 15 |
| LINE:CA:L | 280.000 | kg/ciclo | 28 | 550.000 | 440 | 12 | 40 |
| LINE:CA:XL | 750.000 | kg/ciclo | 28 | 1.250.000 | 1050 | 24 | 90 |
| LINE:SS:S | 63.000 | kg/ciclo | 42 | 70.000 | 95 | 2 | 5 |
| LINE:SS:M | 168.000 | kg/ciclo | 42 | 160.000 | 210 | 6 | 15 |
| LINE:SS:L | 420.000 | kg/ciclo | 42 | 370.000 | 520 | 12 | 40 |
| LINE:SS:XL | 1.050.000 | kg/ciclo | 42 | 850.000 | 1250 | 24 | 90 |
| LINE:SC:S | 500 | kg/h | — | 6.000 | 10 | 2 | 5 |
| LINE:SC:M | 1.500 | kg/h | — | 15.000 | 25 | 6 | 15 |
| LINE:SC:L | 4.000 | kg/h | — | 35.000 | 55 | 12 | 40 |
| LINE:SC:XL | 10.000 | kg/h | — | 75.000 | 120 | 24 | 90 |
| LINE:DN:S | 400 | kg/h | — | 12.000 | 15 | 2 | 5 |
| LINE:DN:M | 1.200 | kg/h | — | 30.000 | 30 | 6 | 15 |
| LINE:DN:L | 3.000 | kg/h | — | 70.000 | 65 | 12 | 40 |
| LINE:DN:XL | 8.000 | kg/h | — | 145.000 | 140 | 24 | 90 |
| LINE:AF:S | 500 | kg/h | — | 9.000 | 12 | 2 | 5 |
| LINE:AF:M | 1.500 | kg/h | — | 22.000 | 25 | 6 | 15 |
| LINE:AF:L | 4.000 | kg/h | — | 50.000 | 55 | 12 | 40 |
| LINE:AF:XL | 10.000 | kg/h | — | 110.000 | 120 | 24 | 90 |
| LINE:RI:S | 200 | kg/h | — | 18.000 | 18 | 2 | 5 |
| LINE:RI:M | 600 | kg/h | — | 45.000 | 40 | 6 | 15 |
| LINE:RI:L | 1.500 | kg/h | — | 100.000 | 85 | 12 | 40 |
| LINE:RI:XL | 4.000 | kg/h | — | 220.000 | 180 | 24 | 90 |
| LINE:CO:S | 800 | kg/h | — | 8.000 | 15 | 2 | 5 |
| LINE:CO:M | 2.500 | kg/h | — | 22.000 | 35 | 6 | 15 |
| LINE:CO:L | 6.000 | kg/h | — | 50.000 | 75 | 12 | 40 |
| LINE:CO:XL | 15.000 | kg/h | — | 110.000 | 160 | 24 | 90 |
| LINE:PT:S | 400 | kg/h | — | 10.000 | 18 | 2 | 5 |
| LINE:PT:M | 1.200 | kg/h | — | 28.000 | 40 | 6 | 15 |
| LINE:PT:L | 3.000 | kg/h | — | 65.000 | 90 | 12 | 40 |
| LINE:PT:XL | 8.000 | kg/h | — | 140.000 | 190 | 24 | 90 |
| LINE:IM:S | 3.000 | L/h rif. | — | 65.000 | 55 | 2 | 5 |
| LINE:IM:M | 9.000 | L/h rif. | — | 150.000 | 110 | 6 | 15 |
| LINE:IM:L | 25.000 | L/h rif. | — | 360.000 | 240 | 12 | 40 |
| LINE:IM:XL | 60.000 | L/h rif. | — | 800.000 | 500 | 24 | 90 |
| LINE:CF:S | 3.000 | kg/h rif. | — | 70.000 | 65 | 2 | 5 |
| LINE:CF:M | 9.000 | kg/h rif. | — | 170.000 | 140 | 6 | 15 |
| LINE:CF:L | 25.000 | kg/h rif. | — | 420.000 | 300 | 12 | 40 |
| LINE:CF:XL | 60.000 | kg/h rif. | — | 900.000 | 650 | 24 | 90 |
| LINE:ST:S | 2.000 | kg/h rif. | 2 | 180.000 | 95 | 2 | 5 |
| LINE:ST:M | 6.000 | kg/h rif. | 2 | 410.000 | 200 | 6 | 15 |
| LINE:ST:L | 18.000 | kg/h rif. | 2 | 950.000 | 450 | 12 | 40 |
| LINE:ST:XL | 45.000 | kg/h rif. | 2 | 2.100.000 | 1000 | 24 | 90 |

**Setup** è costo per avviamento di linea 5/15/40/90 € per S/M/L/XL, non per componente; ordinaria pulizia inclusa, non sommarla di nuovo. Installazione 2/6/12/24 ore reali; avviene solo con spazio e capitale; operativo al completamento. Fattore ingombro già incluso sopra, non riapplicare .55/1/2.1/4.2. I m² rappresentano footprint di linea incluso accesso tecnico; spazio per magazzino e circolazione generale separato. Per fabbricati mantieni listino base terreno industriale25 €/m², capannone agricolo250, magazzino ordinario300, stabilimento alimentare450, locale climatizzato650, cella refrigerata900. Area terreno >= edificio e servizi; baseline piazzale 1,5× edificio da verificare. Nessun acquisto obbligatorio di capannone per ogni linea se spazio esistente sufficiente. Le linee non aggiungono stoccaggio commerciale implicito.

### 6.2 Perimetro linee e routing

| Famiglia | Input → output e dotazione inclusa |
|---|---|
| FR | Olive conformi → olio non filtrato o filtrato; tramoggia, lavaggio/defogliazione, estrazione, separazione, filtro opzionale nella stessa linea; serbatoi di conservazione esclusi |
| DO | Fresco verde selezionato → base dolcificata; calibratura/selezione/lavaggio + contenimento di processo incluso |
| SV | Fresco verde selezionato → base sivigliana fermentata; ricezione, trattamento e silos di processo inclusi |
| GR | Fresco compatibile → base greca naturale; ricezione, salamoia e fermentazione nei silos di processo |
| CA | Fresco compatibile → base ossidata, WIP non vendibile al consumo; stabilizzazione finale obbligatoria tramite ST |
| SS | Fresco maturo → base sale secco; ricezione, contenimento/drenaggio, perdita di acqua; nessun forno |
| SC | Base matura intera → schiacciata; resa .98 |
| DN | Base matura intera → denocciolata; resa .82; nocciolo/scarto non vendibile |
| AF | Denocciolate → affettate; resa .98; se input intere occorre DN prima |
| RI | Denocciolate + ripieno → ripiene; resa1.15; DN prima se input intero |
| CO | Base matura compatibile + olio → condite/marinate; peso sgocciolato invariato; DN prima solo se ricetta lo richiede |
| PT | Denocciolate + EVO → paté; 0.96 kg polpa + 0.0916 kg olio per kg input; resa1.0516 |
| IM | Olio idoneo → bottiglia/latta/fusto/IBC; riempimento, chiusura, etichette, cartoni compatibili; una linea un formato alla volta |
| CF | Mensa matura compatibile → secchiello/fusto/vasetto ordinario, pastorizzazione solo se ricetta prevista; confezione fisica separata |
| ST | Base CA, intera/DN/AF → confezione sterilizzata; dosaggio, chiusura, trattamento termico astratto, raffreddamento/etichetta e cartoni |

Nessuna necessità di una linea DN se si comprano denocciolate già pronte. Nessun costo di denocciolatura duplicato nel paté/affettatura/riempimento. Base schiacciata/denocciolata ecc. vendibile come semilavorato dove previsto, senza confezionamento forzato se già in formato trasportabile. Confezionamento artigianale non-retail già previsto: banco 750 €, 28 €/h, secchielli5/10/15 kg 60/45/35 u/h, fusto 5/h; conservarlo come alternativa manuale o contoterzi, non nuovo macchinario modulare. Retail richiede linea propria/contoterzi; CA finale sempre ST. Blend: miscelazione in serbatoio compatibile mediante operazione esistente, nessuna nuova linea acquistabile obbligatoria. Contoterzi usa stessi vincoli, capacità e tempi, mai due addebiti di processo per servizio già completo.

### 6.3 Capacità effettiva, buffer, formati

Le cinque primarie mensa hanno capacità statica fisica totale inclusa, non «t/h». Compartimenti di processo indipendenti; è possibile avviare sublotti in vasche libere senza che maturazioni lunghe blocchino l'intero stabilimento, mantenendo un'unica interfaccia. Ogni sublotto in maturazione occupa esattamente il suo input nominale riservato fino a scarico; conservare timestamp e capacità. Ricevimento fresco nominale S/M/L/XL 2/6/15/40 t/h in FR e in ogni primaria mensa, includendo crivellatura dove richiesta; per DO/SV/GR/CA/SS l'occupazione limite prevale. Parte scartata conforme viene indirizzata a deposito olio/frantoio; non occupa vasche di trattamento. Tempo minimo di maturazione per sublotto conta da completamento caricamento trattamento; durata reale 21/49/112/28/42h. Evitare conteggiare più cicli durante raccolta se le vasche sono occupate. Per linee batch, throughput equivalente = statico/ciclo, solo benchmark, non promessa di completamento. La fase di alimentazione e scarico deve essere pianificata, senza doppio cronometro; avvio successivo solo quando compartimento effettivamente libero. Il prodotto maturo non crea spazio finché non trasferito a stoccaggio disponibile. Non contare tank interni come deposito post-trattamento.

| Primaria | S t/h eq. | M t/h eq. | L t/h eq. | XL t/h eq. |
| --- | --- | --- | --- | --- |
| FR | 2.00 | 6.00 | 15.00 | 40.00 |
| DO | 1.52 | 4.00 | 10.00 | 25.00 |
| SV | 1.51 | 4.00 | 10.00 | 25.00 |
| GR | 1.50 | 4.00 | 10.00 | 25.00 |
| CA | 1.50 | 4.00 | 10.00 | 26.79 |
| SS | 1.50 | 4.00 | 10.00 | 25.00 |

Le primarie mensa hanno tutte circa 1,5/4/10/25 t/h equivalenti; frantoio 2/6/15/40. Le secondarie non superano .8/2.5/6/15 t/h, quindi rispettiamo la gerarchia richiesta. Packaging ordinario 3/9/25/60 t/h o migliaia L/h nel formato di riferimento 1 kg/1L, sterilizzato 2/6/18/45 t/h. Per piccoli formati il numero di confezioni/ora è il vero limite. B: `capacity_net = min(rate_ref, unit_rate * nominal_net_per_unit)` con `unit_rate=rate_ref/1` per SKU piccoli; per grandi formati una branch automatica ha limite di portata `rate_ref` e handling già incluso. Esempio CF-M 9.000 u/h, vasetto .5kg → 4.500 kg/h; secchiello10 kg → fino9.000 kg/h, non90.000. ST: ciclo2h, payload retort statico 4/12/36/90t netti di riferimento, rate=payload/2 e limite packaging/formato; completamenti discreti, non continui. CA resta WIP fino al trattamento finale; nessun fusto CA non sterilizzato vendibile come alimento. Linea FR a resa22% ha output 6.000×.22/.916≈1.441 L/h per M; filtro interno dimensionato su resa massima ammissibile 25%, non vecchio filtro M da1500L/h se insufficiente. FR e secondarie un lotto per volta per linea; split esplicito su linee multiple; pipeline solo con prenotazione coerente delle risorse.

### 6.4 Costi operativi per taglia (B)

FR: costi lavaggio+molitura per kg fresco in ingresso (sostituiscono tariffa precedente .22 €/kg), filtro .06 €/L effettivamente filtrato:

| Taglia | Lavaggio/kg | Molitura/kg | Totale/kg |
|---|---:|---:|---:|
| S | .030 | .150 | .180 |
| M | .020 | .100 | .120 |
| L | .015 | .065 | .080 |
| XL | .010 | .045 | .055 |

Non applicare anche il vecchio moltiplicatore taglia a queste tariffe, già differenziate. Non sommare nuova tariffa completa alle singole fasi. Per mensa: crivellatura .05 €/kg grezzo, lavaggio/selezione .06 €/kg selezionato, DO .24, SV .32, GR .25, CA .45, SS .30 €/kg selezionato. Se acquisto già crivellato, .05 solo sul lotto realmente crivellato, non pagare doppio; conservare lineage selezione. B coefficienti processo mensa/secondarie/pack S/M/L/XL = 1.25/1/.85/.70, applicati una volta alla sola tariffa di servizio, non materia prima, ingredienti, contenitore fisico, manutenzione o CAPEX. Costi di conservazione, manutenzione e setup separati. Il premio esponenziale non influenza €/kg di lavorazione.

| Secondaria | Costo €/kg input taglia M | Resa/ingrediente |
|---|---:|---|
| SC | .10 | .98 |
| DN | .18 | .82 |
| AF | .12 | .98 su denocciolate |
| RI | .35 | 1.15 su denocciolate, +.15 kg ripieno/kg input |
| CO condite/marinate | .18 | 1 kg sgocciolato/kg input, +.02 L olio/kg |
| PT | .28 | .96 kg polpa + .10 L EVO/kg denocciolato input =1.0516 kg |

Ripieno generico acquistabile 3 €/kg, nessuna nuova filiera mandorle/peperoni ecc.; olio di ingrediente da stock effettivo e valorizzato a costo storico, no tariffa fissa che duplichi costo. Soda, sale, acqua di processo, aromi minuti e lavoro ordinario inclusi in processo; no inventario separato. Packing M: bottiglia/vasetto .12 €/unità, eventuale pastorizzazione .05, sterilizzazione CA .10 (in luogo della pastorizzazione), secchiello .60, fusto2.50, IBC8, cartone .20, pallet5 per unità logistica secondo catalogo. Queste sono tariffe di servizio; bottiglia, vasetto, tappo, etichetta, fusto, cartone e pallet fisici al loro listino vigente, non inclusi due volte. Sterilizzazione formati B2B grandi ancora da verificare; per il seed CA abilitare SKU sterilizzabili da 0.5/1 kg, estendere grandi formati solo con BOM e unità/ora definiti. Nessun processo alimentare reale simulato in dettaglio.

### 6.5 Scarsità linee e altri beni durevoli (R/B/I)

Curva industriale più graduale del terreno: `M_ind = exp(0.015 * effective_count^1.6)`. La progressione si applica al prezzo d'acquisto, non alla produttività. R famiglia e capacità equivalente, non soltanto numero di linee identiche; I `effective_count = cumulative_capacity_acquired_family / nominal_capacity_requested`, dove per famiglia batch si usa kg/ciclo (ciclo identico tra taglie); per IM L/h, CF/ST kg/h riferimento. Ciascuna famiglia ha registro indipendente. Esempio: prima FR-M al base, seconda FR-M usa count=1; se dopo due M si acquista XL, effective_count=12.000/40.000=.3. Se si comprano S dopo XL, count elevato: incoraggia scalare con taglia appropriata. Per acquisti ripetuti della stessa taglia è equivalente alla formula per contatore. Regola I conserva contatore storico anche dopo rivendita, e usa capacità nominale originaria, non quella degradata. Acquisti multi-unità aggiornano capacità a ogni unità. Non contare manutenzione, riempimenti, installazione, prodotti, packaging, concimi o altri consumabili.

I per altri beni durevoli di catalogo (agricoli, mezzi, celle, silos, edifici modulari): medesima curva industriale per SKU, oppure famiglia con capacità equivalente se taglie fisiche; prima unità al prezzo vigente, non introdurre nuovi listini per beni non cambiati. Per edifici acquistati a m², usare categoria di modulo effettivamente definita e cumulato di area; se oggi non c'è SKU modulare, lasciare il prezzo/m² preesistente fino a definizione dei moduli, senza moltiplicare ogni singolo metro. Nessun sovrapprezzo sui servizi correnti. Per serbatoi di processo già inclusi nella linea non aumentare contatore separato.

**Rinnovo a fine vita (I):** sostituzione di linea strutturalmente esaurita con capacità non superiore, rottamazione/ritiro contestuale verificato, al prezzo base fisico senza nuovo premio di espansione; non azzera il contatore storico. Se capacità aumenta, si applica premio sul delta equivalente, o il nuovo acquisto pieno con normale vendita dell'usato, non usare entrambe le alternative. Proposta I: consentire replacement solo a W>=100%, senza trasferire altrove il vecchio asset. Impedisce che mantenere un impianto esistente diventi impossibile a causa del premium puramente espansivo. Rivendita ordinaria/trasferimento a terzi non è replacement.

### 6.6 Usura e manutenzione di linea

Condizione C riparabile e vita W strutturale indipendenti. FR 4 punti annui a uso normale, costo annuo 1,5% del prezzo **base fisico**, vita8000 h equivalenti; DO/SV/GR/CA/SS/SC/DN/AF/RI/CO/PT 4 punti, 1,5%, 10.000h; IM/CF/ST 3 punti, 1%, 12.000h. Impianti agricoli 5 punti/2%/30 annate, trasporti5/2,5%/25, celle2/1%/40, serbatoi1/.5%/60. Manutenzione proporzionale ai punti mancanti, non ricambi singoli. Non usare premio d'acquisto come base manutenzione o tariffa energia. Ore equivalenti FR/secondarie/pack = quantità reale processata/capacità nominale nell'unità corretta; batch primarie W = occupazione equivalente per ciclo `kg_lavorati/kg_capacità*ciclo_h` (una volta per lotto), non maturazione vuota. ST usa throughput equivalente netto, non doppio contatore trattamento e packaging. C 95–100 capacità100% sovracosto0; 80–<95 95%/+5%; 60–<80 85%/+10%; 40–<60 70%/+20%; 20–<40 50%/+35%; <20 fermo. W <=80% cap100; 85% cap100 Q FR−1; 90 cap98/Q−2; 95 cap95/Q−4;100 cap90/Q−7;110 cap80/Q−12;120 fermo. Interpolazione; per altre linee cap strutturale ma nessun malus FR improprio. Usato W0/10/20/40/60/80/90/100/120% → .85/.80/.75/.60/.45/.25/.15/.05/.02 del prezzo base fisico × C/100 × .99^età; 120 rottame. Nessun reset W con manutenzione o passaggio proprietà. Linea occupata o riservata non rivendibile. I fermo sicuro con WIP persistente. Le curve e le capacità ridotte si applicano una sola volta, non sommare malus di ogni componente dismesso.

## 7. Metodi mensa, ricette e conservazione (R/B)

Cinque primarie mensa approvate, nessuna oliva al forno. GR è nuova base naturale, non riattivare il vecchio semilavorato universale; DO e SV rimangono indipendenti. CA (ossidazione) è distinto da nero naturale; ST obbligatorio. Sottocrivello/qualità non conforme mensa → olio solo se idoneo. Le classi calibro e i controlli d'integrità v3.5.2 restano; non applicare regole automatiche DO/SV a nuove metodologie incompatibili. B DO verde, SV verde, CA verde o invaiato, GR invaiato/nero naturale e verde dove ricetta compatibile, SS maturo. Validazione SKU lato server.

| Metodo | Durata h | Resa massa | €/kg selezionato M | Sconto età da mese | Fine vita mese | Q residua/annata ordinario/clima/freddo |
|---|---:|---:|---:|---:|---:|---|
| DO Castelvetrano |21|.90|.24|12|18|.90/.95/.97|
| SV Sivigliana |49|.85|.32|14|21|.94/.97/.98|
| GR Greco naturale |112|.90|.25|18|24|.94/.97/.98|
| CA Californiana |28|.85|.45|10|16|.91/.95/.97|
| SS Sale secco |42|.65|.30|14|21|.95/.97/.98|

Clock da inizio trattamento, sconto 10 punti percentuali per mese oltre soglia, non vendibile a fine vita. Dopo maturazione, `Q_next=Q_prev*r^(hours/168)` nel deposito. Confezionamento, trasformazioni successive, blend o trasporto non azzerano età/Q. Limite formato più breve prevale. CA finestra vale come cap del lotto; formato sterilizzato specifico da validare e non estende automaticamente vita del lotto. FEFO, alert, scadenza/smaltimento, no acquirente garantito. Valori sono parametri di gioco. Fresco `Q_next=Q_prev*exp(-k*damage*hours)` k.010 ordinario/.001 cella, damage1/1.30/1.75/2 manuale/abbacchiatore/scuotitore/scavallante; costo cella .40€/t/h. Olio ritenzione .95 inox clima/.90 ordinario/.85 fusto/IBC per168h, età effettiva e lineage. GIGO: Q out<=Q in, nessun miglioramento da marketing/pack/blend. Categoria EVO distinta da Q. Nessun vergine/lampante nel blend EVO. Curva olio Q50=.30,60=.45,65=.55,70=.65,75=.75,80=.85,85=.95,90=1,95=1.10,100=1.20. Prezzo blend media ponderata per composizione e Q, senza doppio listino o premi fittizi.

### 7.1 Whitelist metodi e prodotti commerciali

| Cultivar | DO | SV | GR | CA | SS |
|---|---|---|---|---|---|
| Nocellara | sì | sì | sì | — | sì |
| Cerignola | — | sì | sì | sì | — |
| Hojiblanca T | — | sì | sì | sì | — |
| Manzanilla | — | sì | sì | sì | — |
| Kalamon | — | — | sì | — | sì |
| Chalkidiki | — | sì | sì | — | sì |

Whitelist iniziale prodotti DO intere/schiacciate; SV intere/DN/condite/paté e ripiene su Manzanilla/Chalkidiki; GR intere/DN/marinate; CA intere/DN/AF e poi ST; SS intere. Estensione ad altre ricette compatibili senza alterare domanda totale, da approvare; non forzare tutte le combinazioni su tutte le cultivar. Per condite SV è richiesta DN a monte; GR marinate intere. Ripieno e affettatura non creano prodotto se manca DN. Sale secco ha perdita massica elevata, deve avere premio per kg da verificare. Tutti i rendimenti relativi su input effettivo; scarto nocciolo/disidratazione/smaltimento distinto, ingredienti aggiunti contabilizzati. Non introdurre sansa/nocciolino/acque di scarico come filiera economica: smaltimento astratto già nei costi, eventuale economia circolare futura.

### 7.2 Domanda mensa e bilancio di massa iniziali

La domanda totale è 900.000 t di prodotto finito netto/sgocciolato, non 900.000 t per metodo. Quote metodo DO10%, SV50%, GR15%, CA22%, SS3%. Matrice di allocazione per cultivar compatibile, dalla simulazione ricette effettiva (tonnellate, arrotondate per sola visualizzazione); la somma esatta è 900.000. Quote varietali basate su `ln(1+q)` con k IT1,30; i dati q sono stime rappresentative, non quote ufficiali. Il listino v3.5.5 mantiene quantità della precedente simulazione come seed.

| Cultivar | DO t | SV t | GR t | CA t | SS t | Totale t |
| --- | --- | --- | --- | --- | --- | --- |
| Cerignola | 0.000 | 57964.290 | 1500.000 | 28000.000 | 0.000 | 87464.290 |
| Chalkidiki | 0.000 | 149930.057 | 3000.000 | 0.000 | 4150.259 | 157080.316 |
| Hojiblanca | 0.000 | 104716.896 | 1500.000 | 100000.000 | 0.000 | 206216.896 |
| Kalamon | 0.000 | 0.000 | 125000.000 | 0.000 | 21849.741 | 146849.741 |
| Manzanilla | 0.000 | 121021.110 | 1000.000 | 70000.000 | 0.000 | 192021.110 |
| Nocellara | 90000.000 | 16367.646 | 3000.000 | 0.000 | 1000.000 | 110367.646 |
| TOTALE | 90000.000 | 450000.000 | 135000.000 | 198000.000 | 27000.000 | 900000.000 |

Mix prodotti finiti (t): si tratta di quote della medesima domanda, non di nuova domanda di semilavorati. Seed per famiglia ricetta riportato qui con dettaglio cultivar e metodo; la matrice è sufficiente per ricreare la distribuzione, usare valori decimali e riconciliare l'ultima riga per famiglia con il totale esatto.

| Cultivar | Metodo | Prodotto | Domanda finale t | kg fresco selezionato/kg finale | L olio/kg finale | kg ripieno/kg finale |
| --- | --- | --- | --- | --- | --- | --- |
| Nocellara | DO | intere | 63000.000000 | 1.11111111 | 0.00000000 | 0.00000000 |
| Nocellara | DO | schiacciate | 27000.000000 | 1.13378685 | 0.00000000 | 0.00000000 |
| Nocellara | GR | intere | 1950.000000 | 1.11111111 | 0.00000000 | 0.00000000 |
| Nocellara | GR | marinate | 750.000000 | 1.11111111 | 0.02000000 | 0.00000000 |
| Nocellara | GR | denocciolate | 300.000000 | 1.35501355 | 0.00000000 | 0.00000000 |
| Nocellara | SS | intere | 1000.000000 | 1.53846154 | 0.00000000 | 0.00000000 |
| Nocellara | SV | intere | 6547.058582 | 1.17647059 | 0.00000000 | 0.00000000 |
| Nocellara | SV | denocciolate | 7365.440905 | 1.43472023 | 0.00000000 | 0.00000000 |
| Nocellara | SV | condite | 1636.764646 | 1.43472023 | 0.02000000 | 0.00000000 |
| Nocellara | SV | pate | 818.382323 | 1.36432125 | 0.09509319 | 0.00000000 |
| Cerignola | CA | intere | 7000.000000 | 1.17647059 | 0.00000000 | 0.00000000 |
| Cerignola | CA | denocciolate | 8400.000000 | 1.43472023 | 0.00000000 | 0.00000000 |
| Cerignola | CA | affettate | 12600.000000 | 1.46400023 | 0.00000000 | 0.00000000 |
| Cerignola | GR | intere | 975.000000 | 1.11111111 | 0.00000000 | 0.00000000 |
| Cerignola | GR | marinate | 375.000000 | 1.11111111 | 0.02000000 | 0.00000000 |
| Cerignola | GR | denocciolate | 150.000000 | 1.35501355 | 0.00000000 | 0.00000000 |
| Cerignola | SV | intere | 23185.716185 | 1.17647059 | 0.00000000 | 0.00000000 |
| Cerignola | SV | denocciolate | 26083.930708 | 1.43472023 | 0.00000000 | 0.00000000 |
| Cerignola | SV | condite | 5796.429046 | 1.43472023 | 0.02000000 | 0.00000000 |
| Cerignola | SV | pate | 2898.214523 | 1.36432125 | 0.09509319 | 0.00000000 |
| Hojiblanca | CA | intere | 25000.000000 | 1.17647059 | 0.00000000 | 0.00000000 |
| Hojiblanca | CA | denocciolate | 30000.000000 | 1.43472023 | 0.00000000 | 0.00000000 |
| Hojiblanca | CA | affettate | 45000.000000 | 1.46400023 | 0.00000000 | 0.00000000 |
| Hojiblanca | GR | intere | 975.000000 | 1.11111111 | 0.00000000 | 0.00000000 |
| Hojiblanca | GR | marinate | 375.000000 | 1.11111111 | 0.02000000 | 0.00000000 |
| Hojiblanca | GR | denocciolate | 150.000000 | 1.35501355 | 0.00000000 | 0.00000000 |
| Hojiblanca | SV | intere | 41886.758301 | 1.17647059 | 0.00000000 | 0.00000000 |
| Hojiblanca | SV | denocciolate | 47122.603089 | 1.43472023 | 0.00000000 | 0.00000000 |
| Hojiblanca | SV | condite | 10471.689575 | 1.43472023 | 0.02000000 | 0.00000000 |
| Hojiblanca | SV | pate | 5235.844788 | 1.36432125 | 0.09509319 | 0.00000000 |
| Manzanilla | CA | intere | 17500.000000 | 1.17647059 | 0.00000000 | 0.00000000 |
| Manzanilla | CA | denocciolate | 21000.000000 | 1.43472023 | 0.00000000 | 0.00000000 |
| Manzanilla | CA | affettate | 31500.000000 | 1.46400023 | 0.00000000 | 0.00000000 |
| Manzanilla | GR | intere | 650.000000 | 1.11111111 | 0.00000000 | 0.00000000 |
| Manzanilla | GR | marinate | 250.000000 | 1.11111111 | 0.02000000 | 0.00000000 |
| Manzanilla | GR | denocciolate | 100.000000 | 1.35501355 | 0.00000000 | 0.00000000 |
| Manzanilla | SV | intere | 48408.444106 | 1.17647059 | 0.00000000 | 0.00000000 |
| Manzanilla | SV | denocciolate | 36306.333079 | 1.43472023 | 0.00000000 | 0.00000000 |
| Manzanilla | SV | condite | 12102.111026 | 1.43472023 | 0.02000000 | 0.00000000 |
| Manzanilla | SV | pate | 6051.055513 | 1.36432125 | 0.09509319 | 0.00000000 |
| Manzanilla | SV | ripiene | 18153.166540 | 1.24758281 | 0.00000000 | 0.13043478 |
| Kalamon | GR | intere | 81250.000000 | 1.11111111 | 0.00000000 | 0.00000000 |
| Kalamon | GR | marinate | 31250.000000 | 1.11111111 | 0.02000000 | 0.00000000 |
| Kalamon | GR | denocciolate | 12500.000000 | 1.35501355 | 0.00000000 | 0.00000000 |
| Kalamon | SS | intere | 21849.740701 | 1.53846154 | 0.00000000 | 0.00000000 |
| Chalkidiki | GR | intere | 1950.000000 | 1.11111111 | 0.00000000 | 0.00000000 |
| Chalkidiki | GR | marinate | 750.000000 | 1.11111111 | 0.02000000 | 0.00000000 |
| Chalkidiki | GR | denocciolate | 300.000000 | 1.35501355 | 0.00000000 | 0.00000000 |
| Chalkidiki | SS | intere | 4150.259299 | 1.53846154 | 0.00000000 | 0.00000000 |
| Chalkidiki | SV | intere | 59972.022826 | 1.17647059 | 0.00000000 | 0.00000000 |
| Chalkidiki | SV | denocciolate | 44979.017119 | 1.43472023 | 0.00000000 | 0.00000000 |
| Chalkidiki | SV | condite | 14993.005706 | 1.43472023 | 0.02000000 | 0.00000000 |
| Chalkidiki | SV | pate | 7496.502853 | 1.36432125 | 0.09509319 | 0.00000000 |
| Chalkidiki | SV | ripiene | 22489.508560 | 1.24758281 | 0.00000000 | 0.13043478 |

Bilancio a ritroso aggiornato per densità 0,916, paté 1,0516 (la differenza rispetto a 1,0515 del vecchio script è minima ma intenzionale). Quantità kg/L precise sul server; arrotondamenti visivi non alterano il bilancio. Olio impiegato come ingrediente sottratto dai 2,25 mld L totali, non aggiunto alla domanda finale. `selected = final / (primary_yield * secondary_net_factor)`, `gross = selected / table_fraction`, `cull = gross-selected`. La resa del condimento è peso sgocciolato, olio usato resta distinto nella massa lorda/BOM. Per CA contare output finale dopo stabilizzazione, non semilavorato come vendita aggiuntiva.

| Metodo | Finale t | Selezionato t | Raccolto lordo t | Scarti t | Olio ingrediente L |
| --- | --- | --- | --- | --- | --- |
| DO | 90000.000 | 100612.245 | 125765.306 | 25153.061 | 0.000 |
| SV | 450000.000 | 589949.425 | 742278.492 | 152329.067 | 3039596.805 |
| GR | 135000.000 | 153292.683 | 191544.288 | 38251.606 | 675000.000 |
| CA | 198000.000 | 273900.097 | 364229.470 | 90329.374 | 0.000 |
| SS | 27000.000 | 41538.462 | 51453.591 | 9915.129 | 0.000 |
| TOTALE | 900000.000 | 1159292.911 | 1475271.148 | 315978.236 | 3714596.805 |

## 8. Listino olio e prodotti da mensa (B)

Le quotazioni olio fornite dal proprietario sono un'istantanea novembre 2026 in €/kg all'ingrosso e €/L retail; non assumerle come verità permanente. Conversione €/L = €/kg×.916. Il riferimento gioco Q90 conserva la calibrazione precedente; le colonne equilibrio TIR sono diagnostiche del vecchio modello a 1.000t, **non** tariffe automatiche per il nuovo motore. In questa versione si mantengono prezzi operativi di mercato precedenti per isolare l'effetto del CAPEX e della semplificazione, come deciso prima di rifare il test industriale. Il nuovo CAPEX delle 60 linee è fissato al §6. Dopo test nuovo, ricalibrare lo sfuso/segmenti senza garantire TIR o distruggere il vantaggio agricolo. I valori per alcune cultivar superano la fascia di novembre, intenzionalmente a fini di bilanciamento.

| Cultivar | Nov26 low €/L | Nov26 high €/L | Nov26 mid €/L | Base sfuso Q90 €/L | Retail €/L | Vecchio equilibrio TIR10% |
| --- | --- | --- | --- | --- | --- | --- |
| Nocellara | 7.79 | 9.16 | 8.47 | 8.66 | 16.50 | 9.44 |
| Coratina | 3.48 | 4.49 | 3.98 | 4.00 | 13.50 | 5.16 |
| Leccino | 4.12 | 5.50 | 4.81 | 4.81 | 14.50 | 5.93 |
| Picual | 2.84 | 2.93 | 2.89 | 2.94 | 8.00 | 4.11 |
| Arbequina | 2.89 | 3.02 | 2.95 | 3.49 | 8.75 | 4.83 |
| Hojiblanca | 2.84 | 2.98 | 2.91 | 3.58 | 8.00 | 4.99 |
| Koroneiki | 2.75 | 3.39 | 3.07 | 3.29 | 10.75 | 4.51 |
| Tsounati | 2.93 | 3.39 | 3.16 | 3.85 | 11.25 | 5.01 |

Quattro cultivar mensa con olio marginale: mantenere riferimenti separati Q90 per blend come stima B basata su costo sottocrivello e resa, non inventare mercato monovarietale autonomo. Seed proposto Cerignola 3,35 €/L; Manzanilla 3,10; Kalamon 3,25; Chalkidiki 3,00; Q effettiva e categoria riducono il prezzo (Cerignola/Kalamon/Chalkidiki potenziale Q85/88/89). Questi valori sono nuovi parametri di gioco da stressare; assorbimento in domanda blend generico già esistente, non ulteriore domanda.

Coefficiente incasso produttore su riferimento retail: diretta1.00, e-commerce .95, gastronomia .70, HoReCa .65, GDO .55, distributore .50, private label .40–.45. B: prezzi retail osservati non necessariamente netti IVA reale; Olive Empire usa euro di gioco senza aggiungere/sottrarre IVA reale non modellata. Costi canale, marketing, commissioni e packaging separati, non attribuire tutto il retail al produttore che vende alla GDO. Necessaria quota commerciale reale; GDO non conveniente per alcune cultivar Premium. Il precedente test ha mostrato Nocellara GDO negativa, quindi posizionarla su canali premium, non imporre coefficiente canale unico definitivo per tutti.

### 8.1 Mensa specifica per cultivar, sostituisce fattore varietale generico

Prezzo di riferimento per kg sgocciolato di base intera trasformata, dati medi della tabella del proprietario. Il prezzo differisce per metodo/calibro e canale; non moltiplicare di nuovo il vecchio fattore varietale. Moltiplicatori secondari B da applicare **una volta** alla ricetta finale (non in catena): intere1, schiacciate1.15, DN1.35, AF1.40, condite/marinate1.50, ripiene1.75, paté2.00. Proposta I iniziale metodo DO1/SV1/GR1/CA1/SS1.20; il premio SS è da verificare e compensa in parte la resa .65. Coefficiente CA su prodotto finale sterilizzato, non sul WIP. B HoReCa usa riferimento ingrosso per fusti/secchi e, se confezione HoReCa diversa, maggiorazione costo packaging/servizio separata nel preventivo, senza confondere prezzo finale con somma automatica dei costi. Retail = vendita diretta di riferimento; per altri canali coefficienti come sopra, non garantiti. Q, calibro, BIO/DOP, anzianità, domanda e sconti volume applicati una sola volta. I prezzi sono baseline, non margini assicurati. Prezzo stock è semilavorato/commerciale idoneo in formato sfuso, non vendita WIP CA.

| Cultivar | Intere ingrosso €/kg | Intere retail €/kg |
| --- | --- | --- |
| Cerignola | 5.50 | 15.00 |
| Nocellara | 5.00 | 13.75 |
| Kalamon | 4.65 | 13.00 |
| Chalkidiki | 3.85 | 10.75 |
| Manzanilla | 2.95 | 7.75 |
| Hojiblanca | 2.70 | 7.00 |

Listino derivato per tutte le ricette effettivamente attive. I prezzi sotto sono riferimenti base a Q/calibro standard, prima di modificatori; CA ingrosso indica confezionato sterilizzato B2B, **non** olive ossidate non stabilizzate. Visualizzazione a centesimi, arrotondamento monetario solo al preventivo. Il server può derivare le stesse cifre dai moltiplicatori configurati.

| Cultivar | Metodo | Prodotto | Ingrosso base €/kg | Retail base €/kg |
| --- | --- | --- | --- | --- |
| Nocellara | DO | intere | 5.00 | 13.75 |
| Nocellara | DO | schiacciate | 5.75 | 15.81 |
| Nocellara | GR | intere | 5.00 | 13.75 |
| Nocellara | GR | marinate | 7.50 | 20.62 |
| Nocellara | GR | denocciolate | 6.75 | 18.56 |
| Nocellara | SS | intere | 6.00 | 16.50 |
| Nocellara | SV | intere | 5.00 | 13.75 |
| Nocellara | SV | denocciolate | 6.75 | 18.56 |
| Nocellara | SV | condite | 7.50 | 20.62 |
| Nocellara | SV | pate | 10.00 | 27.50 |
| Cerignola | CA | intere | 5.50 | 15.00 |
| Cerignola | CA | denocciolate | 7.43 | 20.25 |
| Cerignola | CA | affettate | 7.70 | 21.00 |
| Cerignola | GR | intere | 5.50 | 15.00 |
| Cerignola | GR | marinate | 8.25 | 22.50 |
| Cerignola | GR | denocciolate | 7.43 | 20.25 |
| Cerignola | SV | intere | 5.50 | 15.00 |
| Cerignola | SV | denocciolate | 7.43 | 20.25 |
| Cerignola | SV | condite | 8.25 | 22.50 |
| Cerignola | SV | pate | 11.00 | 30.00 |
| Hojiblanca | CA | intere | 2.70 | 7.00 |
| Hojiblanca | CA | denocciolate | 3.65 | 9.45 |
| Hojiblanca | CA | affettate | 3.78 | 9.80 |
| Hojiblanca | GR | intere | 2.70 | 7.00 |
| Hojiblanca | GR | marinate | 4.05 | 10.50 |
| Hojiblanca | GR | denocciolate | 3.65 | 9.45 |
| Hojiblanca | SV | intere | 2.70 | 7.00 |
| Hojiblanca | SV | denocciolate | 3.65 | 9.45 |
| Hojiblanca | SV | condite | 4.05 | 10.50 |
| Hojiblanca | SV | pate | 5.40 | 14.00 |
| Manzanilla | CA | intere | 2.95 | 7.75 |
| Manzanilla | CA | denocciolate | 3.98 | 10.46 |
| Manzanilla | CA | affettate | 4.13 | 10.85 |
| Manzanilla | GR | intere | 2.95 | 7.75 |
| Manzanilla | GR | marinate | 4.43 | 11.62 |
| Manzanilla | GR | denocciolate | 3.98 | 10.46 |
| Manzanilla | SV | intere | 2.95 | 7.75 |
| Manzanilla | SV | denocciolate | 3.98 | 10.46 |
| Manzanilla | SV | condite | 4.43 | 11.62 |
| Manzanilla | SV | pate | 5.90 | 15.50 |
| Manzanilla | SV | ripiene | 5.16 | 13.56 |
| Kalamon | GR | intere | 4.65 | 13.00 |
| Kalamon | GR | marinate | 6.98 | 19.50 |
| Kalamon | GR | denocciolate | 6.28 | 17.55 |
| Kalamon | SS | intere | 5.58 | 15.60 |
| Chalkidiki | GR | intere | 3.85 | 10.75 |
| Chalkidiki | GR | marinate | 5.78 | 16.12 |
| Chalkidiki | GR | denocciolate | 5.20 | 14.51 |
| Chalkidiki | SS | intere | 4.62 | 12.90 |
| Chalkidiki | SV | intere | 3.85 | 10.75 |
| Chalkidiki | SV | denocciolate | 5.20 | 14.51 |
| Chalkidiki | SV | condite | 5.78 | 16.12 |
| Chalkidiki | SV | pate | 7.70 | 21.50 |
| Chalkidiki | SV | ripiene | 6.74 | 18.81 |

## 9. Mondo, NPC, distretti, crescita e antitrust (R/B)

Mondo iniziale pienamente funzionante anche con zero player. Domanda strutturale 2,25 miliardi L olio (incluso uso ingredienti) e 900.000 t mensa finita; crescita organica entrambi0,3%/annata, `D0(t)=D0(0)*1.003^t`. A 260 annate fattore2,179, circa4,90 mld L e1,96 mln t; nessun reset. NPC occupano parte non conquistata dai player, non fanno guerra prezzi per conservare quota, non generano domanda addizionale quando entrano nuovi utenti. Copertura NPC strutturale calcolata per cultivar, territorio e fase, su capacità effettiva e volumi, con adeguamento graduale su media4 annate. NPC **non** compensano scarica, siccità, gelo o altre perdite temporanee: shock correlati geografici e biologici si applicano a NPC e player. Riserva industriale NPC15% B capacità, non output fittizio. Modello macro a ledger unico, NPC personali persistenti con allocazioni univoche, reti limitate per fornitura/domanda. Niente quota per 1.000 giocatori. Quote domanda accessibile B personale75%, mercato condiviso15%, gare10%, partizione non additiva della stessa domanda finale. I: sostituzione NPC deve tener conto di capacità occupata, scorte e tempi biologici, non distruggere fornitori o contratti esistenti.

48 distretti real-inspired, 4 per cultivar; 4 milioni ha coltivabili fisici. Il distretto è l'unica unità geografica agricola, non griglia/celle/raggio. Nocellara: Castelvetrano, Palermo, Agrigento, Catania. I totali qui derivano da `OE_integrale_distretti.csv` e dalla simulazione v3.5.4 effettivamente disponibile, con produttivo iniziale circa1.369.628 ha e riserva2.630.372. Le stime sono di design. La simulazione iniziale attribuisce I a Picual/Hojiblanca dedicate olio, S ad Arbequina dedicate, T alle altre colture; mix reale NPC I/S e altre compatibilità possono evolvere, senza creare terreno. Il passaggio di densità modifica ettari richiesti a parità di volume, non domanda. Piccola differenza di bilancio paté al §7 deve essere riconciliata nel seed definitivo. Non usare due registri in parallelo.

La tabella in appendice è per valori non arrotondati di gioco (qui precisione 0.001ha). I: poiché il nuovo inventario usa lotti multipli di5ha, allocare lotti fisici entro superficie esatta; residuo <5ha resta riserva non acquistabile, non arrotondare tutti i distretti verso l'alto. Non convertire tutta la superficie in appezzamenti già in vendita. Stato `npc_reserve`, `npc_planted`, `listed`, `player_owned` mutuamente esclusivo per titolarità (listed è flag sopra la titolarità), somma superfici sempre pari al totale. Acquisto trasferisce, non crea. Vendita NPC di uliveti I/S già radicati ora ammessa; abrogato divieto v3.5.3. Impianti industriali NPC non acquistabili come fabbriche già esistenti, costruire stabilimento e comprare linee; usato di singoli asset/linee secondo mercato. Mezzi/asset NPC acquistabili normalmente.

**Antitrust fondiario R:** massimo20% del totale coltivabile fisico di ciascun distretto controllabile da un'unica azienda, non 20% degli annunci, delle terre già produttive o del mondo. Sommare tutte sedi/controllate/appezzamenti; se in futuro locazioni ammesse, contare controllo operativo una sola volta (locazione non è una nuova feature approvata in questo aggiornamento). Nessun cap globale. Verifica acquisto atomica sul ledger distretto. Non ridurre automaticamente il patrimonio se cap cambia per configurazione: bloccare ulteriori acquisti fino a conformità.

**Antitrust approvvigionamento diretto R:** per azienda e distretto massimo30% del raccolto locale, includendo proprie olive e acquisti da NPC di quel distretto; non per singolo frantoio, non solo player. Acquisti da player indipendenti effettivi non soggetti al limite 30%, locali o altri distretti, ma limitati dalla disponibilità vera, dal trasporto e dalle condizioni di mercato. Niente intermediario NPC o account controllato per eludere limite. Una sede industriale attrae direttamente NPC del solo distretto di sede; per proprie olive distanti e acquisti da player ammessi, costo e tempi logistici normali. Origine del raccolto immutabile: contare proprie olive una volta nel distretto d'origine per il plafond, indipendentemente da destinazione. I: limite definito su forecast annata aggiornato, quantità prenotate e consegnate; bloccare nuovi impegni quando il raccolto effettivo riduce quota, gestire contratti preesistenti senza cancellazione retroattiva o duplicazione; nessun cap artificiale al throughput reale raggiunto comprando da produttori indipendenti. Per gruppi con più stabilimenti mostrare plafond consolidato per distretto.

### 9.1 Distretti iniziali

| ID | Località | Cultivar | Peso | Superficie totale ha | Produttivo iniziale ha | Riserva ha |
| --- | --- | --- | --- | --- | --- | --- |
| IT-NOCELLARA-01 | Castelvetrano | Nocellara | 0.500 | 90571.063 | 38874.875 | 51696.188 |
| IT-NOCELLARA-02 | Palermo | Nocellara | 0.200 | 36228.425 | 15549.950 | 20678.475 |
| IT-NOCELLARA-03 | Agrigento | Nocellara | 0.200 | 36228.425 | 15549.950 | 20678.475 |
| IT-NOCELLARA-04 | Catania | Nocellara | 0.100 | 18114.213 | 7774.975 | 10339.238 |
| IT-CERIGNOLA-01 | Cerignola | Cerignola | 0.350 | 18058.037 | 8057.397 | 10000.640 |
| IT-CERIGNOLA-02 | Stornara | Cerignola | 0.250 | 12898.598 | 5755.283 | 7143.314 |
| IT-CERIGNOLA-03 | Orta Nova | Cerignola | 0.220 | 11350.766 | 5064.649 | 6286.117 |
| IT-CERIGNOLA-04 | Trinitapoli | Cerignola | 0.180 | 9286.990 | 4143.804 | 5143.186 |
| IT-CORATINA-01 | Corato | Coratina | 0.350 | 125274.005 | 56144.161 | 69129.845 |
| IT-CORATINA-02 | Andria | Coratina | 0.250 | 89481.432 | 40102.972 | 49378.461 |
| IT-CORATINA-03 | Canosa di Puglia | Coratina | 0.220 | 78743.661 | 35290.615 | 43453.045 |
| IT-CORATINA-04 | Ruvo di Puglia | Coratina | 0.180 | 64426.631 | 28874.140 | 35552.492 |
| IT-LECCINO-01 | Greve in Chianti | Leccino | 0.350 | 142176.054 | 63719.167 | 78456.887 |
| IT-LECCINO-02 | Spoleto | Leccino | 0.250 | 101554.324 | 45513.690 | 56040.634 |
| IT-LECCINO-03 | Loreto Aprutino | Leccino | 0.220 | 89367.805 | 40052.048 | 49315.758 |
| IT-LECCINO-04 | Jesi | Leccino | 0.180 | 73119.113 | 32769.857 | 40349.256 |
| ES-PICUAL-01 | Martos | Picual | 0.350 | 210643.819 | 65106.500 | 145537.319 |
| ES-PICUAL-02 | Baeza | Picual | 0.250 | 150459.871 | 46504.643 | 103955.228 |
| ES-PICUAL-03 | Úbeda | Picual | 0.220 | 132404.686 | 40924.086 | 91480.601 |
| ES-PICUAL-04 | Villacarrillo | Picual | 0.180 | 108331.107 | 33483.343 | 74847.764 |
| ES-ARBEQUINA-01 | Les Garrigues (Arbeca) | Arbequina | 0.350 | 223651.665 | 50117.081 | 173534.584 |
| ES-ARBEQUINA-02 | Siurana (Riudoms) | Arbequina | 0.250 | 159751.189 | 35797.915 | 123953.274 |
| ES-ARBEQUINA-03 | Bajo Aragón (Alcañiz) | Arbequina | 0.220 | 140581.047 | 31502.165 | 109078.881 |
| ES-ARBEQUINA-04 | Campo de Níjar (Níjar) | Arbequina | 0.180 | 115020.856 | 25774.499 | 89246.357 |
| ES-HOJIBLANCA-01 | Lucena | Hojiblanca | 0.350 | 205560.973 | 69042.064 | 136518.910 |
| ES-HOJIBLANCA-02 | Antequera | Hojiblanca | 0.250 | 146829.267 | 49315.760 | 97513.507 |
| ES-HOJIBLANCA-03 | Estepa | Hojiblanca | 0.220 | 129209.755 | 43397.869 | 85811.886 |
| ES-HOJIBLANCA-04 | Loja | Hojiblanca | 0.180 | 105717.072 | 35507.347 | 70209.725 |
| ES-MANZANILLA-01 | Utrera | Manzanilla | 0.350 | 75960.639 | 13960.434 | 62000.205 |
| ES-MANZANILLA-02 | Arahal | Manzanilla | 0.250 | 54257.599 | 9971.738 | 44285.861 |
| ES-MANZANILLA-03 | Mairena del Alcor | Manzanilla | 0.220 | 47746.687 | 8775.130 | 38971.557 |
| ES-MANZANILLA-04 | Morón de la Frontera | Manzanilla | 0.180 | 39065.471 | 7179.652 | 31885.820 |
| GR-KORONEIKI-01 | Koroni | Koroneiki | 0.350 | 167679.986 | 75149.286 | 92530.700 |
| GR-KORONEIKI-02 | Sitia | Koroneiki | 0.250 | 119771.419 | 53678.062 | 66093.357 |
| GR-KORONEIKI-03 | Kissamos | Koroneiki | 0.220 | 105398.848 | 47236.694 | 58162.154 |
| GR-KORONEIKI-04 | Pyrgos | Koroneiki | 0.180 | 86235.421 | 38648.204 | 47587.217 |
| GR-TSOUNATI-01 | Kandanos | Tsounati | 0.350 | 62048.313 | 27808.247 | 34240.066 |
| GR-TSOUNATI-02 | Anogeia | Tsounati | 0.250 | 44320.223 | 19863.033 | 24457.190 |
| GR-TSOUNATI-03 | Sparta | Tsounati | 0.220 | 39001.797 | 17479.469 | 21522.327 |
| GR-TSOUNATI-04 | Tripoli | Tsounati | 0.180 | 31910.561 | 14301.384 | 17609.177 |
| GR-KALAMON-01 | Kalamata | Kalamon | 0.350 | 79601.894 | 11816.044 | 67785.850 |
| GR-KALAMON-02 | Gytheio | Kalamon | 0.250 | 56858.496 | 8440.031 | 48418.464 |
| GR-KALAMON-03 | Agrinio | Kalamon | 0.220 | 50035.476 | 7427.228 | 42608.248 |
| GR-KALAMON-04 | Stylida | Kalamon | 0.180 | 40938.117 | 6076.823 | 34861.294 |
| GR-CHALKIDIKI-01 | Polygyros | Chalkidiki | 0.350 | 25944.871 | 11237.116 | 14707.754 |
| GR-CHALKIDIKI-02 | Ormylia | Chalkidiki | 0.250 | 18532.051 | 8026.512 | 10505.539 |
| GR-CHALKIDIKI-03 | Olynthos | Chalkidiki | 0.220 | 16308.205 | 7063.330 | 9244.874 |
| GR-CHALKIDIKI-04 | Nea Moudania | Chalkidiki | 0.180 | 13343.076 | 5779.088 | 7563.988 |

### 9.2 Domanda, prezzo e clima

Prezzi non garantiti; con domanda elastica `D(P)=D0*(P/Pbase)^(-epsilon)`, equilibrio teorico `P*/Pbase=(D0/O_disponibile)^(1/epsilon)` per segmento. Proposta B elasticità DOP .35, mono .45, premium mensa .55, blend .70, standard mensa .80, vergine .90, economy GDO1.20, industria alimentare1.40. Smoothing logaritmico 65% nuovo/35% precedente come prototipo, update3h, salvaguardia numerica .45–2.5× da testare (non confondere clamp tecnico con prezzo garantito). Non applicare in parallelo il vecchio `(D/O)^.65` come ulteriore fattore mercato. Volatilità log storica §2 serve calibrazione degli shock/prezzo, non rumore indipendente sommato allo stesso shock di offerta. Differenziare fresco locale, sfuso per cultivar/Q e mercato globale, prodotti finali per canale/brand. B quote olio finale blend generico55%, blend premium20%, mono20%, DOP5%, BIO trasversale non additivo; quote da verificare. Acquisti intermedi sottratti ai lotti fisici, non consumo finale.

Alta disponibilità → prezzo minore e possibile invenduto; scarsità → prezzo più alto, domanda soppressa o sostituzione verso SKU compatibili economici e oli di semi esterni (non nuova filiera giocabile). Non spostare ordini già accettati o mono/DOP verso cultivar incompatibile. Per domanda soppressa trasferire solo frazione definita (B25% nei test aggregati) a sostituti, conservazione domanda e budget; non stampare nuova domanda. Scorte olio invecchiate vendibili/riusabili conformi, mensa deperibile con regole §7; nessun acquisto NPC illimitato. Aumento prezzo non produce raccolto istantaneo. Clima correlato per paese/distretti, carica/scarica con feedback negativo tra annate; B fasce severe55–70%, ordinarie75–90%, normali90–110%, carica110–125%, eccezionali125–140% della resa, non sommare fasce come shock indipendenti a modello già esistente. Ricalibrare eventi e probabilità con simulazione, no epidemia arbitraria non dichiarata. Osservatorio Base dati reali di gioco, domanda, prezzo, stock, resa prevista, accessibilità fornitori, quota NPC/player.

## 10. Logistica distrettuale, contratti e attività commerciale

R: tutti i conferimenti locali entro distretto arrivano ≤5 minuti reali dopo generazione lotto; movimentazione locale propria 1min gratuita. Proposta B conferimento esterno fresco locale 0,005 €/kg, 5min, costo a carico acquirente; sostituisce tabella agricola a raggi chilometrici. Per fresco tra distretti e altre merci usare matrice distanze fissa, deterministica e visibile tra distretti, non coordinate singole proprietà. Tariffe commerciali per pallet v3.5.3 mantenute: fino50km15€/2min;51–150 25€/5min;151–300 40€/10min;301–600 60€/30min;601–1000 85€/1h;1001–1500 110€/2h;1501–2500 150€/4h;oltre2500 200€/6h. Interpolazione prezzo come precedente configurazione ai nodi, tempi per fascia. Distanza intracountry e crosscountry calcolata una sola volta dalla matrice; nessuna distanza inventata a runtime. I generare/validare matrice 48×48 per collegamenti realistici, non disponibile nel vecchio CSV; non sostituire con raggio. Non applicare un secondo trasporto per stessa tratta. Mezzi propri opzionali costo50% tariffa esterna + manutenzione, capacità/ritorno effettivi, overflow NPC se autorizzato.

Pallet: fusti4×150kg=600kg, secchielli5kg500kg,10/15kg600kg, vasetto500g480kg/1kg600kg, bottiglie .5/.75/1L600L, latta5L800L, IBC1000L, fresco cassoni2×240=480kg. `ceil(qty/cap)` o consolidamento fisico reale; costi e ETA visibili. Refrigerato +30% B, k fresco adeguato se disponibile. Costo consegnato a carico compratore, merce non utilizzabile prima di arrivo. Riserva stock, spazio, fondi, capacità; spedizione e arrivo idempotenti. All'arrivo stock fisico e lineage; partenza ricavi/COGS, incasso immediato per tutti tranne GDO e grandi catene +72h reali dalla partenza. Pagamento logistico a prenotazione/partenza, non dilazione automatica della merce. Conservare credito commerciale fornitori (affidabilità e anticipo 100/70/50/30/20% secondo livelli), saldo nei tempi originali, niente doppia contabilizzazione. Prezzo e deadline congelati quando accettato. Contratti player–player multiannata reali, prezzo fisso/indicizzato/misto, quantità cultivar/Q/formato e tranche, B durate 1/3/5/10, penali parte non consegnata 3% annullamento, 2% ritardo12–24h,5% mancata, GDO fino10%; non cumulative per stesso inadempimento, non conformità rifiutata. Nessun mercato che acquista illimitatamente a prezzo fisso. Conservare commesse personali, CRM, soddisfazione, marketing e fiere del precedente consolidato; cap per fabbisogno cliente/anno e budget macro, offerte e ordini non duplicati. Controproposta persistente senza reroll, prezzi liberamente riducibili nei prodotti finiti per attrarre domanda residua. Fresh prezzo di mercato/categoria/Q, non selezione opportunistica calibri NPC. Marketing per ampliare rete/geografie, non stampare domanda. B prezzi fornitore locale+15%, regionale base, nazionale−5%, diretto−10%, intl−15% e sconti volume fisici precedenti; nuovi premi durevoli separati.

## 11. Costi amministrativi progressivi e C-Level (R/B)

R overhead sul fatturato consolidato esterno, non penalità diretta ROE o margine per grandezza. Ricavi infragruppo/trasferimenti interni esclusi. Aliquote marginali progressive: 0–1M .5%, 1–5M 1%, 5–20M 2%, 20–100M 3%, oltre100M 4%. Fisso B 500€/annata +1500/sede operativa +15.000/paese ulteriore oltre home. Sede = unità operativa reale in distretto, non singolo lotto o singola linea; sedi aggiuntive effettive possono aumentare fissi. Calcolo variabile sul fatturato esterno di annata, con stima rolling4 per cash forecast, conguaglio a chiusura; non moltiplicare la somma di 4 anni per aliquote annuali. A100M costo variabile 2.745.000; a50M 1.245.000 (2,49%); a1mld 38.745.000 (3,8745%). Base costi fissi e variabile contabilizzati una volta. Contatori CAPEX e admin separati.

| Dirigente | Peso del costo amministrativo variabile |
|---|---:|
| CEO |30%|
| CFO |20%|
| COO |25%|
| CMO |15%|
| CHRO |10%|

| Livello | Stipendio €/annata | Riduzione della propria area |
|---|---:|---:|
| Junior |15.000|10%|
| Professional |40.000|20%|
| Senior |100.000|30%|
| Executive |250.000|40%|

Riduzione sulla sola quota variabile assegnata al ruolo, non sul totale e non cumulativa su stessa area. Costo netto = fisso+somma bucket residui+stipendi. Esempio CFO Senior su ricavi100M: bucket549.000, risparmio164.700, stipendio100k, beneficio netto64.700. Stipendi non sottratti due volte, assunzione facoltativa; Base e Premium stessi dirigenti. I esperienza/training/ritiro da definire, non bloccare il primo rilascio. Specialisti consortili restano distinti. Non applicare malus di resa/Q o produzione per dimensione. Il CAPEX esponenziale mantiene costi di produzione per unità indipendenti dal prezzo marginale degli asset.

## 12. Credito, vacanze, inattività, insolvenza e integrità del mondo

Conservare banca esclusivamente NPC, tetto aggregato max70% E prudenziale con rating AAA70/AA65/A60/BBB50/BB40/B25/CCC0. Tassi annuali per rating e finalizzazione v3.5.3, BBB iniziale score65, fondiario3.5%, industriale4%, leasing5%, circolante7%; fido intero accordato conta nel cap, no doppio conteggio utilizzo, headroom prudenziale. Mutuo fondiario5–20 annate LTV max80%, industriale fabbricato5–15/80%, linee nuove3–8/80%, usate3–4/60%, cella/magazzino5–10/75%, veicoli3–6/75%, finalizzati a venditore. LTV sul minore prezzo fisico/valore prudenziale, non premium esponenziale. Circolante annuale più caro, solo fabbisogno operativo, non capex/rate; penali rimborso, ristrutturazione e vincoli v3.5.3. Nessun acquisto di terreno nudo/impianto vivaio, quindi vecchi prestiti per impianto nuovo sostituiti da mutuo uliveto radicato e servizio rinnovo ammissibile (I documentato e vincolato). Ammortamento francese, rate e interessi effettivi; mostrare preventivo, DSCR/cash flow. Fido e debito commerciale distinti. Nessuna rivalutazione prestito per premium pagato.

**Fallimento R:** se debiti scaduti complessivi >500.000 € continuativamente per 168h reali, liquidazione e possibilità di ripartenza con10ha. Non solo debito totale o picco intragiornaliero. Timer server azzerato se scaduto rientra sotto o uguale alla soglia; blocchi finanziari e reputazione per altri insoluti già vigenti, possibilità di ristrutturare prima della soglia. Liquidazione tracciata, immobili restituiti al pool NPC e linee ritirate/liquidate senza creare stock; regolare beni vincolati, creditori e contratti con ledger atomico. Non consentire trasferimenti opportunistici prima del fallimento. Contatori scarsità da definire nel reset: I conservare identità/antiabuso, nuova impresa con contatori azzerati solo dopo liquidazione effettiva e perdita dell'intero patrimonio, non come strategia di arbitraggio. Non affermare che zero default del vecchio test annuale verifica questa regola oraria.

**Vacanza R:** diritto 14 giorni reali al mese, congelare crescita biologica, deterioramento industriale, deterioramento scorte e costi/tasse durante pausa; niente attività economiche/produzione nuova durante congelamento. I non cumulabile, frazionabile, nessun recupero automatico raccolti saltati, nessun costo abbonamento di gioco per la pausa, non resettare anzianità o debiti preesistenti. Prima di attivare, mostrare lavori/contratti/scadenze incompatibili e risolvere come previsto; non cancellare diritti terzi. **Punto da validare**: sospensione scadenze debiti/contratti durante vacanza o esclusione delle obbligazioni già maturate dal freeze, per rispettare il diritto di pausa senza consentire evasione di obblighi. Non addebitare tasse o nuovi costi operativi nella pausa, né far maturare interessi nuovi se in conflitto con congelamento costi; congelamento solo conti e asset dell'azienda, non mondo o controparti. Nessun abuso attiva/disattiva per saltare soltanto costi e catturare ricavi; testare calendario server. 

**Inattività R:** dopo un mese reale di inattività completa, perdita account/azienda. I 30 giorni consecutivi senza accesso, al netto dei giorni di vacanza autorizzati; avvisi a15/25/29 giorni, login reale con attività verificata reset timer. Revoca e liquidazione beni/relazioni/commesse, terra restituita al pool NPC, industriali rimossi o ritirati tracciando valore, scorte liquidate conformemente, nessuna cassa residua al reset. I conservazione del solo record tecnico di audit/identità per sicurezza e obblighi, senza ripristino patrimonio; nuova partenza10ha se consentita. Decisione precisa su cancellazione credenziali vs azienda da confermare, non cancellare dati obbligatori senza policy privacy. Nessun ripristino arbitrario o restituzione ricavi NPC duplicata.

**Multiaccount R:** individuazione tramite IP, I usare IP come segnale, non prova esclusiva (famiglie/NAT/VPN), audit trasferimenti anomali e legami, revisione manuale e ricorso, limitare conservazione dati; niente ban automatico su solo IP. Contatori e antitrust aziendali non eludibili con aziende controllate. Protezione da wash trades, creazione account per comprare a prezzo base e passare beni, prezzi anomali e trasferimenti senza corrispettivo.

**Terreni incolti B:** vecchia proposta fiscale 0 prime2 annate, 150€/ha annate3–5,300 annate6–10,600 annate11–20,900 oltre20. Con abolizione terreno nudo per nuovi player, applicabile solo a legacy, impianti abbandonati o suolo effettivamente non coltivato, non giovani impianti produttivi in crescita o rinnovo regolare. Annate di incolto persistono al trasferimento, listing vendita non esenzione, vacanza congela il timer. Proposta non definitivamente approvata nelle chat: non estendere arbitrariamente a uliveti sani a bassa resa.

## 13. Consorzi distrettuali e collaborazione

R: associazioni territoriali, più consorzi possibili per distretto, max20 membri, un consorzio per cultivar per azienda. Il player home può aderire senza stabilimento; secondo consorzio ammesso se dispone di sede industriale operativa in altro distretto e cultivar diversa; ogni ulteriore adesione segue stessa regola, massimo teorico12. Benefici confinati al distretto/cultivar, non stacking. Fondatore + CDA + forum interno, ruoli e permessi; non singolo presidente universale con controllo assoluto. I: fondatore propone/nomina CDA, CDA delibera ammissioni, spese, commesse, espulsioni; regole di quorum, successione per inattività e uscita da definire e auditare; nessun prelievo privato di tesoreria. B fondazione25k, minimo3, entrata0–10k, quota annua0–5k, commissione0–5% su commesse, parametri volontari votati. Forum sezioni decisioni, gare, acquisti, scambio offerta e discussione. Aziende restano economicamente indipendenti, nessun trasferimento gratuito di stock/denaro.

Conservare specialisti v3.5.3 (agronomo12k/250ha, fitopatologo15k, tecnologo18k, manutenzione12k, logistica15k, buyer18k, agente15k, export30k, marketing25k), effetti su sprechi/costi/efficacia non bonus Q magico e con capacità effettiva. Acquisti collettivi a sconto volume, pagamento e consegna individuali; nessun magazzino condiviso implicito. Gare reverse con finestra, score B prezzo50 Q20 reputazione20 affidabilità10, singole prezzo40 Q25 rep20 capacità10 solidità5; priorità hard requirements. Pledge dei membri vincolato a stock/capacità reali, sostituzioni autorizzate, incassi a tranche effettive con commissione non duplicata. Reputazione consorzio commesse40 Q25 puntualità20 solidità15. Le grandi commesse consumano budget domanda globale. Consorzio non obbligatorio; nessun vantaggio a pagamento sull'adesione.

## 14. Regole mantenute: qualità, certificazioni, UI, eventi e monetizzazione

Conservare BIO e DOP, no IGP. BIO conversione3 annate, trattamenti autorizzati, nessun minerale convenzionale; violazione reset appezzamento e non distruzione retroattiva stock conforme. BIO costi agricoli iniziale500+50/ha, annuo300+30/ha; certificazione industriale da calibrare. DOP mono100% cultivar e territorio trasformazione, Q90, reputazione>=80, 5 annate produttive, Q ponderata ultime3>=90 e tracciabilità completa, niente DOP sul blend; altri prodotti stessa azienda possono non essere DOP. DOP costi agricoli750 iniziale e300+25/ha annui, industriale1500+750 annui. Reputazione Q40/consistenza25/soddisfazione20/puntualità10/trace5; maintenance e sospensioni secondo v3.5.3. Premi potenziali fresco BIO25/DOP10/combinato30%, sfuso25/20/35, mensa30/25/45, confezionato35/30/50, non cumulativi oltre tabella, non garantiti. Linee condivisibili con segregazione/lotto e pulizia autorizzata, no necessità duplicazione asset. Mantieni tracciabilità cultivar, annata, lotto, metodo, Q, certificazione, quantità, date, costo storico e stato di conformità.

UI: catalogo fondiario filtrabile per distretto, cultivar, tecnologia, età/taglia, prezzo base e marginale, contatore, produzione corrente/a regime, costo/ha, TIR indicativo (analitico avanzato Premium, dati essenziali Base), compatibilità. Mostrare chiaramente che cambio categoria cambia contatore, non il distretto. Catalogo linee mostra SKU, prezzo base/attuale, capacità e unità, durata ciclo, footprint, installazione, W/C, resa/costo per lavorazione, stock e formati. Preventivo di job: quantità input, compatibilità, costi, ingredienti, output atteso, buffer/packaging, ETA, risorse riservate. Un avvio logico e backend DAG; Base può concatenare operazioni autorizzate per lotti già presenti, nessun acquisto autonomo. Primo tutorial seleziona appezzamento preconfigurato, attiva linea completa o contoterzi, segue raccolta → prodotto → commessa → incasso → bilancio. Eliminare esercizi vivaio e assemblaggio macchine. Dashboard di eccezioni: slot, sovraccarichi, stock e scadenze, credito, ordini, malattia, manutenzione. Grafica preesistente riutilizzabile come dettagli/illustrazioni di linea; 60 nuove card/asset, non generare tutte le 420 varianti terreno grafiche (composizione per cultivar/tech/età/taglia). IDs nuovi non sovrascrivono vecchi grafici.

Eventi: sostituire promozioni vivaio con promozioni su lotti fondiari disponibili, B sconto20–30% su base fisica, non sul premio esponenziale; quota finita, niente reset contatore/rivendita garantita, acquisto registrato normalmente. Industria eventi ogni8 annate, fiere4–8, concorsi facoltativi4; promozioni non alterano Q/resa. Traguardi una tantum e gare come v3.5.3; premi non operativi, niente duplicazione da account/reset. Nessuna modalità di reset periodico da introdurre in questo aggiornamento.

Base gratuito: tutte le azioni produttive, risorse, mercato, dashboard, manutenzione, code autorizzate, operazioni massive, linee/appezzamenti, consorzi, certificazioni, gare e traguardi, stessi prezzi e risultati. Premium 4,99€/mese o39,99€/anno, prova7 giorni una tantum; pianificazione futura max14 giorni reali (2 annate), report analitici, forecast e export, riordino condizionale autorizzato con fornitore, soglia, tetto prezzo e budget; no acquisti automatici arbitrari, no sconto/capex/Q/credito premium, operazioni già avviate continuano dopo scadenza, future non avviate sospese. Vacanza disponibile a tutti, distinta da abbonamento. Cosmetica eventuale non economica. 

## 15. Audit delle simulazioni precedenti e nuovi gate economici

I CSV della simulazione v3.5.4 sono stati ispezionati e costituiscono riferimento storico, **non** risultati della nuova architettura. 100 mondi aggregati, 260 annate, 1.800 TIR stocastici, scenari industriali a diverse capacità, quote NPC esogene e crescita aziendale separata. Il codice non simula ogni contratto/lotto e non verifica antitrust 30% endogeno, insolvenze orarie, competizione contemporanea o vantaggio Premium. La tabella stocastica seguente è del modello prima dell'abolizione del vivaio e delle linee modulari, non del nuovo listino:

| Cultivar | Tech | TIR P5 | TIR mediano | TIR P95 |
| --- | --- | --- | --- | --- |
| Nocellara | T | 19.95% | 20.88% | 21.68% |
| Cerignola | T | 18.05% | 18.75% | 19.49% |
| Coratina | T | 7.60% | 8.24% | 8.85% |
| Coratina | I | 16.40% | 17.55% | 18.56% |
| Leccino | T | 8.47% | 9.01% | 9.64% |
| Leccino | I | 17.33% | 18.33% | 19.22% |
| Picual | I | 12.49% | 13.09% | 13.76% |
| Arbequina | I | 8.68% | 9.20% | 9.59% |
| Arbequina | S | 11.91% | 12.51% | 12.96% |
| Hojiblanca | T | 9.31% | 9.84% | 10.26% |
| Hojiblanca | I | 12.50% | 13.09% | 13.61% |
| Manzanilla | T | 12.44% | 13.03% | 13.61% |
| Koroneiki | T | 3.81% | 4.41% | 4.94% |
| Koroneiki | I | 11.31% | 12.12% | 12.85% |
| Koroneiki | S | 13.95% | 14.87% | 15.73% |
| Tsounati | T | 12.51% | 13.34% | 14.06% |
| Kalamon | T | 16.60% | 17.26% | 17.82% |
| Chalkidiki | T | 15.45% | 16.07% | 16.61% |

Evidenze precedenti: frantoi puro sfuso a 1.000t TIR circa1–9%, DO e GR fino ~40% su grandi scale, CA/SS meno convenienti, confezionamento GDO molto diverso per cultivar. Non congelare questi TIR come output del nuovo modello. Target indicativi, non regole del gioco: agricoltura Premium16–22%, industriale12–16%; frantoio10–15%, mensa15–25%, confezionamento12–20%, integrata18–28%. Rendimenti possibili negativi. I precedenti 100 mondi avevano circa2,98M ha produttivi richiesti a 260 annate (a mix costante), riserva totale4M; aggiornare con nuove coorti e CAPEX, verificare offerta effettiva. La simulazione appena eseguita per v3.5.5 ha soltanto ricalcolato il prezzo/TIR di 84 profili età/cultivar/tech, estesi a 420 SKU, e stressato crescita 260 annate con più curve e strategie. Non è stato eseguito un nuovo test industriale integrato dei 60 SKU, né simulazione multiplayer vera. I prezzi industriali restano baseline esplicita implementabile, non bilanciamento finale validato.

Nuova suite richiesta a Claude dopo implementazione: 100/1.000/10.000 agenti, popolazione variabile e inattività/vacanza, 26/52/104/260 annate, almeno più seed. Agricoltura per 10/50/100/500/1.000/10.000 ha (con cap per distretto); industrie 25/100/500/1.000/5.000/10.000 t e capacità effettiva per ciclo/raccolta; aziende verticali, contoterzi, acquisti e vendita player–player, GDO72h, credito, insoluti, mantenimento, replacement, quota NPC endogena, stock/qualità/scadenze, marketing, saturazione, shock correlati e epidemie persistenti. Ripetere confronto prezzi prime/retail con nuove linee e costi di circolante. Misurare TIR/VAN/ROIC/ROE, patrimonio e cassa, distribuzioni e fallimenti, crescita, capex premium e recuperabilità, quote NPC e vendite reali, concentrazione, invenduto, inflazione monetaria, massa, superficie e denaro conservati, numero operazioni/click, vantaggio indiretto Premium. Non correggere artificialmente rendimenti con bonus/penalità in base alla dimensione; modificare parametri in cataloghi versionati. Stressare anche acquisti senza soglia TIR e diversificazione fra tutte le categorie, perché il prezzo per categoria non limita globalmente il capitale.

## 16. Implementazione, migrazioni e test obbligatori

Stack preesistente React/TS/PixiJS, Fastify/PostgreSQL/Drizzle, Supabase auth, WebSocket, scheduler server, Decimal.js, Vitest/Playwright/Docker. Non riscrivere stack senza necessità. Schema concettuale (I, adattare allo schema reale):

```ts
// tipi indicativi, non codice pronto da incollare senza ispezione
LandCategory { id, cultivarId, technology, initialAge, sizeCode, areaHa, basePricePerHa, version }
LandPlot { id, categoryIdAtIssue, districtId, actualAge, areaHa, ownerId, health, water, fertility, slope, status, certifications }
CompanyAssetCounter { companyId, categoryOrFamilyId, completedExpansionCount, cumulativeCapacity, updatedAt, version }
LineSKU { id, family, size, capacity, capacityUnit, cycleHours, intakeRate, priceBase, footprintM2, installHours, setupCost, processCost, maintenanceRate, lifeHours, version }
LineAsset { id, skuId, siteId, companyId, condition, wearEquivalentHours, installedAt, historicalCost, physicalValue, expansionPremium, status }
ProcessCompartment { id, lineAssetId, capacityKg, reservedKg, activeLotId, availableAt }
Lot { id, parentIds, ownerId, siteId, originDistrictId, cultivarComposition, method, product, quantity, unit, Qm, Qo, harvestedAt, treatedAt, costBasis, certifications, expiryAt, status }
PurchaseQuote { id, skuOrCategory, assetId, counterSnapshot, physicalPrice, premium, fee, total, expiresAt, catalogVersion }
DistrictLedger { districtId, totalHa, npcReserveHa, npcOwnedHa, playerOwnedHa, cropForecastKg, directAllocatedKgByCompany }
```

Usare numeri Decimal per prezzi e quantità; transazioni DB, `SELECT FOR UPDATE` o equivalente per contatori e riserva. Counter non modificabile dal client. Idempotency key su quote/acquisto/job/consegna/incasso/liquidazione. Asset storico immutabile per categoria/versione; prezzi live in catalogo versionato. Nessun duplicato di ID grafici. Legacy FR01–FR08, OM01–OM10, CP01–CP14 non più vendibili come componenti industriali nuovi, ma asset grafici riutilizzabili e macchinari storici persistenti fino a migrazione. Non disattivare serbatoi, silos di deposito, celle, mezzi, input, contenitori, immobili o accessori agricoli non sostituiti. Le vasche di processo incluse in linea non vanno conteggiate anche come stoccaggio. Legacy: raggruppare solo catene complete realmente presenti; calcolare portata legacy effettiva, valore storico, usura e WIP. Mai trasformare un solo decanter in una linea completa gratuita. Offrire conversione assistita con differenza di CAPEX prudenziale, mantenere eventuale linea legacy funzionante durante transizione, non cancellare job. Per lotti non standard esistenti preservare proprietà e superficie; classificare categoria legacy unica senza duplicare contatori e applicare nuova regola ai nuovi acquisti. Seed nuovi e tutorial aggiornati. Non aggiungere 420×48 lotti gratuiti. Generare grafiche linee nuove con nomenclatura LINE-FR-S.png ecc., usare fallback esistente fino ad asset disponibile, non rinumerare registro precedente 269/289 immagini; le 20 immagini nuovi componenti possono diventare dettagli grafici, non 20 SKU ulteriori.

### 16.1 Test di accettazione minimi (da eseguire, non dichiarati già passati)

| ID | Scenario | Esito atteso |
|---|---|---|
| A01 | Seed nuove categorie | 420 SKU unici, 18 compatibilità, 84 profili età; no Picual T/Arbequina T, no vivaio/nudo acquistabile |
| A02 | Prima Picual I età5 M | Base525k, fee10.5k, counter0→1 |
| A03 | Secondo M medesima categoria | Prezzo525k×exp(.06), fee2%; aumento del terzo maggiore in % del secondo |
| A04 | Picual I5 L o Picual I3 M | Primo base della categoria indipendente |
| A05 | Cambio distretto, vendita e riacquisto | Stesso contatore, nessun reset; età naturale non cambia category id |
| A06 | Acquisto multi-lotto/concorrente | Prezzi sequenziali, riserva e fondi atomici; fallito non incrementa |
| A07 | Acquisto NPC e player usato | Premio una volta; venditore non incassa sovrapprezzo individuale; garanzia esclude premio |
| A08 | Rinnovo S25 anni | Nessun nuovo terreno/contatore, età biologica1, costo rinnovo e irrigazione non duplicata |
| A09 | Lotto di 10ha su distretto quasi saturo | Blocco se supera cap20% o stock fisico, niente creazione superficie |
| A10 | Due impianti aziendali nello stesso distretto | Plafond30% cumulato su proprie+NPC, player indipendenti fuori cap ma non fuori stock |
| I01 | Catalogo linee | 60 SKU, 15 famiglie, quattro taglie, prezzi, capacità, footprint, vita e setup definiti |
| I02 | FR-M, resa22%, 6t/h | ~1441 L/h, nessun componente da comprare, filtro dimensionato, 1 lotto per linea |
| I03 | DO-M, 84t/ciclo | Non superare cap; sublotto maturo dopo21h da trattamento, non svuotare se deposito pieno |
| I04 | GR-M, 448t/112h | Capacità statica non t/h; nessun throughput fittizio da maturazione |
| I05 | SC-M vs DO-M vs CF-M | 1.5t/h vs4t/h eq vs9t/h formato1kg, seconda più bassa |
| I06 | CF-M vasetto .5kg | Max4.5t/h, 9.000 u/h, packaging fisico consumato una volta |
| I07 | CA→AF→ST | DN obbligatoria se intera; WIP non vendibile prima ST; capacità/tempo/lotto corretti |
| I08 | 1000kg base matura DN→RI | 820kg denocciolate+123kg ripieno=943kg, nessuna massa gratuita |
| I09 | 1000kg denocciolate PT | 960kg polpa +91.6kg olio=1051.6kg prodotto, consumo100L EVO |
| I10 | Condite/marinate | Peso netto olive invariato, olio20L/t sottratto inventario e tracciato |
| I11 | Due linee simultanee | Risorse e stock non duplicati, buffer reali, split lineage |
| I12 | Riparazione e replacement | C ripristinata, W non azzerata salvo sostituzione fisica; premio non nel costo manutenzione |
| I13 | Acquisto FR dopo taglie diverse | Effective count famiglia corretto, no bypass tramite taglia |
| E01 | TIR agricolo | Confrontare nuova tabella vs motore, motivare differenze Q/clima/costi effettivi |
| E02 | Bilancio domanda | 900kt mensa, 2.25mldL olio incluso ingredienti, scarti recuperati una volta |
| E03 | NPC/player | Trasferimento quote e terra conserva quantità, shock clima non compensato magicamente |
| E04 | Prezzi elastici | Sovrapproduzione riduce prezzo, invenduto possibile, domanda non duplicata da sostituzione |
| E05 | Logistica locale | Proprio1min gratis, esterno max5min, stesso stock non disponibile prima arrivo |
| E06 | GDO / ordinario | Incassi rispettivamente +72h / partenza, ledger cassa/crediti corretto |
| E07 | Admin100M | Variabile2.745M, CFO Senior riduce solo bucket20%, stipendio aggiunto |
| E08 | Garanzie e credito | Premio espansione non aumenta E prudenziale, LTV/fido/cap aggregato corretti |
| E09 | Scaduto500k+ per168h | Timer continuo, liquidazione una volta, ripartenza10ha, reset se rientra |
| E10 | Vacanza | 14 giorni/mese, congelamento costi/biologia/usura, nessun nuovo job, obblighi terzi testati |
| E11 | Inattività | Avvisi, 30g esclusi giorni vacanza, liquidazione auditata, nessuna duplicazione |
| E12 | Consorzio | Max20, uno/cultivar, secondo con sede operativa fuori home, no stacking |
| E13 | Base vs Premium | Stessa azione stesso costo/risultato, nessuna tariffa asset premium |
| E14 | Promozione lotto | Sconto solo base fisica, contatore incrementato, stock finito |
| E15 | Carico e concorrenza | 1k/10k utenti, quote, scheduler e contatori atomici, nessuna doppia vendita |

### 16.2 Ordine consegna a Claude

1. Audit repository e migrazioni additive, cataloghi nuovi con seed deterministici, test A01–A09. Disabilitare vivaio e componenti industriali nuovi nella UI.
2. Mercato fondiario con quote, contatori e prezzo esponenziale; acquisto, rinnovo, crescita e raccolta, valore prudenziale e credito.
3. Catalogo 60 linee, installazione, scheduler e capacità reali, manutenzione, routing e nuovi metodi mensa/packaging. Test I01–I13. Adeguare tutorial.
4. Migrazione distretti, NPC, logistica, quote/antitrust, contratti, mercato elastico e amministrazione/C-level. Conservazione massa/denaro/terra, test E01–E09.
5. Vacanze/inattività, consorzi, antiabuso, eventi, Base/Premium, test integrati. Verificare UX e performance.
6. Rieseguire simulazione economica multiagente completa 260 annate, pubblicare risultati riproducibili, correggere industriale e calibratura dei canali prima del freeze. Non presentare una demo client-side come gioco server-side o un test aggregato come partita multiplayer.

## 17. Provenienza, decisioni numeriche e limiti

Fonti locali effettivamente consultate: master v1.2; aggiornamenti v3.5.1, v3.5.2, v3.5.3 consolidato; catalogo prezzi v3.0; registro asset originale; `Olive_Empire_12cultivar_catalogo.csv`, `Olive_Empire_prezzi_agricoli_v354.csv`, `Olive_Empire_prezzi_olio_v354_proposta.csv`, `Olive_Empire_TIR_agricoli_v354.csv`, `Olive_Empire_mensa_ricette_domanda.csv`, `Olive_Empire_mensa_bilancio_massa.csv`, `Olive_Empire_mensa_nuovi_macchinari.csv`, `OE_integrale_distretti.csv`, `OE_integrale_TIR_stocastici.csv`, `OE_integrale_molitura_equilibrio.csv`, `OE_integrale_industria.csv` e script precedenti `olive_tir_v354.py`, `olive_mensa_v354.py`, `olive_integrale_v354.py`. Dati di prezzo reali forniti in chat dal proprietario, non verificati presso borse merci. Nuovo calcolo eseguito per prezzi terreni e stress progressione; listino 60 linee progettato dai riferimenti fisici e capacità aggiornate, non ricalibrato attraverso TIR industriali completi. Nessun repository esaminato o modificato, nessun test backend dichiarato superato. I risultati precedenti non vanno riciclati come esiti del nuovo modello.

Decisioni B/I prese per dare a Claude un seed completo, da rendere configurabili: prezzo fondiario per categoria e minimi di impianto, nuova curva fondiaria .06/2.5 (in luogo della proposta .025/1.6), industriale .015/1.6 a capacità equivalente, prezzi e ingombri delle 60 linee, durata installazione e setup, progressione per altri beni durevoli, prezzo rinnovo, gestione replacement, formato di riferimento 1kg/1L, fattori terreno, costi di servizio I/S, premio SS e prezzi scarti olio marginali, tariffa locale fresco .005€/kg, dettagli del freeze/contratti, contatori dopo liquidazione, precisione dei distretti. Tali dettagli non sono decisioni espressamente approvate singolarmente dal proprietario, non occultarli. **I dati sufficienti per implementare il nuovo catalogo sono tutti qui; il gate di validazione economica industriale e multiplayer rimane aperto.**

Fine aggiornamento. Conservare tutto ciò che non è esplicitamente incompatibile con questa specifica e non introdurre nuove meccaniche superflue.
