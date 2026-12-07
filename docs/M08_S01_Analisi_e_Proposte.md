# M08-S01 — Finanza aziendale: analisi normativa, primitive legacy, proposte (patrimonio prudenziale, rating P0-21)

Data: 2026-12-07 · Branch `migration-v3.5.22` · Balance/Master 3.5.22.9 · prima tranche M08 autorizzata dal proprietario (OE-007, OE-030, OE-031). M09 non avviato.

**Fonti consultate (solo le sezioni pertinenti):**
- Master §13 (Finanza, credito e contabilità; Ledger) e §10 (commissioni);
- Balance `finance.*`, `packaging.commission`, `land.starter_cash`;
- `docs/Development_Roadmap.md` (M08);
- `docs/Migration_Roadmap.md`;
- UX Master (Finanza);
- UX Registry e Navigation per OE-007, OE-030, OE-031, OE-081, OE-088, OE-089, `finance.prestiti` e `finance.fisco`.

Calibrazioni storiche: nel repository ci sono solo i registri legacy v1 e v3.5.3 (`packages/balance/src/v1.ts`, `v353.ts`). Non esistono serie storiche finanziarie calibrate.

## 1. Consolidamento commerciale (DEC-124 risolta)

| Voce | Registrazione | Momento |
|---|---|---|
| Ricavo lordo | 4200 (avere) al valore dell'ordine | partenza (fatturazione) |
| Costo del venduto | 5000 / 1220 | partenza |
| Credito verso cliente | 1100 (dare) al lordo | partenza |
| Commissione di canale | 5450 «Commissioni commerciali di canale» (dare) | incasso (Master §10: «sul valore incassato») |
| Incasso netto | 1000 (dare) = lordo − commissione; 1100 chiuso al lordo | scadenza |

- **Aliquote.** `packaging.commission` invariate: GDO 1,5%, distributore 2%, private label 3%, HoReCa 2,5% (chiave `HoReCa_agent`, stessa corrispondenza del catalogo), e-commerce 1,8%, diretta 0.
- **Fissazione.** La commissione è fissata alla fatturazione e salvata nel credito (`commission_rate`, `commission_eur`). Così l'incasso netto previsto è stabile e visibile nello scadenziario.
- **Crediti emessi prima di DEC-124.** Aliquota letta dallo snapshot Balance all'incasso e persistita, mai zero.
- **Piano dei conti.** Il codice 5450 viene dal piano legacy («Commissioni di mercato», migrazione 0005), con lo stesso significato. Il legacy contabilizzava già cassa netta + commissione a costo + ricavo lordo (`secondary.ts`), quindi nessun conto nuovo inventato. Migrazione 0051.
- **Vendite di mercato M06.** Anche l'eventuale commissione del venditore passa da 5100 a 5450. L'aliquota P2P approvata è 0%, quindi l'effetto è nullo.
- **Prove.** Il test `m07-3529` (crediti a 30, 45 e 60 giorni) verifica:
  - commissioni 16,25 + 13,00 + 9,75 = 39,00 € su 5450;
  - cassa incassata 1.911,00 €;
  - ricavo invariato a 1.950,00 €;
  - credito anteriore a DEC-124 incassato con l'aliquota dello snapshot.

  Il test M08 verifica il netto atteso nello scadenziario (640,25 € su 650,00 €).
- **Discrepanze aperte.** MIG-DISC-27, 28, 29 e 30 restano aperte.

## 2. Eliminazione residua del SAL

- **Master §13.** «pagamento diretto al fornitore e SAL dove applicabile» sostituito da: «pagamento diretto al fornitore in unica soluzione al completamento, senza SAL né erogazioni o pagamenti intermedi legati all'avanzamento (prenotazione della liquidità e pagamento al completamento, 3.5.22.4)». Revisione testuale autorizzata, nessun parametro modificato.
- **Codice M08.** Nessun riferimento al SAL. Il messaggio di blocco dei finanziamenti finalizzati in `industry.ts` non cita più «SAL finanziati».
- **Riferimenti residui fuori dal perimetro richiesto, non modificati.**
  - UX Master, riga di OE-060, e Development Roadmap, riga M04: testo storico del cantiere M04, già segnato «superato» nel registro UX.
  - `payment_scheme = 'sal_legacy'` in `industry-pipeline.ts`: serve solo a completare cantieri avviati prima della 3.5.22.4. Nessun nuovo cantiere può usarlo.

## 3. Primitive finanziarie legacy censite

| Primitiva | File | Esito |
|---|---|---|
| Riconciliazione (righe bilanciate, saldi proiettati vs movimenti, bilancio di verifica, equazione patrimoniale) | `services/ledger.ts` `reconcile` | **Riusata** in `financeReconciliation` |
| Cassa contabile, prenotata e disponibile | `services/ledger.ts` `cashPosition` | Semantica ripresa; il fido legacy non è riusato |
| Proiezione dei saldi (trigger `apply_journal_line`) e immutabilità del ledger | migrazione 0001 | Riusata così com'è |
| Invarianti d'inventario | `v3522/reservations.ts` | Riusata nella riconciliazione |
| Stato patrimoniale e conto economico legacy | `services/statements.ts` | Non riusato: piano dei conti e tempo legacy. Struttura ripresa (gruppi, risultato nel PN) |
| Rating v1 (5 componenti, bande lineari) | `simulation/src/finance.ts` `creditRating`, `band` | Riferimento per la proposta P0-21 (§5) |
| Pesi e soglie v3.5.3 | `balance/src/v353.ts` | Soglie identiche a `finance.rating_scores`; pesi a 6 componenti superati dai 3 approvati |
| Collateral v1 (LTV per gruppi di conti, haircut startup 0,5) | `balance/src/v1.ts` | Solo riferimento storico; **non proposto** (coefficienti non approvati) |
| Patrimonio prudenziale v3.5.3 | `services/credit.ts` | Coincide con il PN contabile approvato; fondo ripartito per costo storico |
| Fido v3.5.3 | `simulation/src/v353.ts` `fidoProductLimit` | Superato dalla formula del Master §13 (`finance.revolving_*`) |
| Interesse semplice sul solo utilizzato | `v353.ts` `simpleInterest` | Recuperabile per il fido (tranche successiva) |
| Rata annua costante | `services/finance.ts` `annuity` | Ripresa in `frenchInstallment` (rata per annata) |
| Stati di crisi, rate mancate, imposte legacy | `services/finance.ts` | Recuperabili per M08-S02/S03 (insolvenza, fiscalità) |
| Ritiro NPC dell'usato all'80% | `used-machines.ts` | Non proposto per la valorizzazione (coefficiente di mercato, non prudenziale) |

## 4. Patrimonio prudenziale

### 4.1 Regole storiche recuperate

| Voce | Regola storica | Stato vigente |
|---|---|---|
| Liquidità | v1: inclusa; plafond fornitori v1 su «cassa disponibile» | Contabile = 1000; prenotata ≠ passività (Master §17) |
| Crediti commerciali | v1: collateral del circolante con LTV 0,5 | 1100 al lordo; commissione fissata alla fatturazione (DEC-124) |
| Scorte | v1: collateral del circolante (0,5); plafond fornitori v1 su «scorte» | Master §13: «non finanziare ricavi ipotetici da stock invenduto»; valore al costo, nessuna rivalutazione |
| Terreni acquistati | v1: collateral del mutuo fondiario (LTV 0,70) | Costo storico, non ammortizzati; `finance.ltv.land` 0,8 |
| Concessione starter | Nessuna regola storica di valore | Valore contabile 0, valore di riferimento in memoria, non cedibile |
| Immobili | v1: collateral industriale (0,80); v3.5.3: netti per quota di fondo | Costo − fondo (1520/1590); su complesso locato fino alla fine della locazione, residuo a 5950 |
| Macchinari | come immobili | Costo − fondo (1530/1590); usura e revisioni in M04 |
| Ammortamenti | v3.5.3: fondo ripartito per costo storico | 5600/1590 a ogni chiusura |
| Valore residuo | Curva dell'usato e ritiro NPC 80% (legacy) | Fine vita: valore contabile 0; cessione: plus/minus su 4950/5950 |
| Debiti bancari | Capitale residuo + impegni (v3.5.3) | Master §13: capitale residuo, fido intero concesso, impegni non erogati, ristrutturazioni |
| Debiti commerciali | v3.5.3: entrano nel patrimonio, non nel tetto | 2000, sottoregistro riconciliato; riducono il PN, non sono credito bancario |
| Altre passività | Imposte e interessi maturati (legacy) | 2200 (imposte non ancora attive) |

### 4.2 Confronto e proposta motivata (da approvare)

**Proposta A, raccomandata.** Nessun coefficiente nuovo.
- **Patrimonio prudenziale** = PN contabile − commissioni già fissate sui crediti aperti. Le commissioni sono un costo certo e già determinato, non ancora registrato: dedurle evita di contare due volte il valore del credito.
- **Nessuna rivalutazione.**
- **Concessione starter** sempre a 0 (non cedibile). È già a 0 nel ledger.
- **Collateral dei finanziamenti:** solo l'asset finanziato e di proprietà, al valore netto contabile × `finance.ltv` approvato.
- **Esclusi dal collateral:**
  - scorte e crediti (Master: nessun credito su stock invenduto);
  - migliorie su complessi locati (asset non di proprietà, a perdita alla fine della locazione);
  - concessione starter.

Proposta B (solo riferimento): haircut per classe di attivo come in v1 (circolante 0,5, startup 0,5). Sono coefficienti non approvati, quindi **non proposti**.

Base provvisoria del credito fornitori: resta il PN contabile, come da istruzione. Nessuna modifica.

### 4.3 Esempi numerici (proposta A)

| Voce (€) | Agricola | Industriale | Commerciale |
|---|---:|---:|---:|
| Liquidità (1000) | 120.000 | 60.000 | 40.000 |
| Crediti clienti (1100) | — | 20.000 GDO | 10.000 HoReCa + 15.000 distributore |
| Incassi retail (1110) | — | — | 2.000 |
| Scorte al costo | 5.000 olive | 45.000 olio | 25.000 confezionato |
| Terreni acquistati (1500) | 80.000 | — | — |
| Impianti arborei netti (1510 − fondo) | 34.000 (40.000 − 6.000) | — | — |
| Edifici netti | — | 135.000 (150.000 − 15.000) | 26.250 centro su sede locata (35.000 − 8.750) |
| Macchinari netti | 21.000 (30.000 − 9.000) | 160.000 (200.000 − 40.000) | — |
| Concessione starter | 0 (riferimento 60.000, non cedibile) | 0 | 0 |
| Debiti fornitori (2000) | −4.000 | −30.000 | −12.000 |
| Debiti bancari (2100) | 0 | 0 | 0 |
| **PN contabile** | **256.000** | **390.000** | **106.250** |
| Commissioni fissate sui crediti aperti | 0 | −300 (1,5%) | −550 (250 + 300) |
| **Patrimonio prudenziale (A)** | **256.000** | **389.700** | **105.700** |
| Collateral ammissibile × LTV | terreno 80.000 × 0,8 = 64.000 | edificio 135.000 × 0,8 = 108.000; macchinari 160.000 × 0,8 = 128.000 | nessuno (centro su sede locata) |
| Cap complessivo BBB = max(0, PN) × 1,0 | 256.000 | 389.700 | 105.700 |

## 5. P0-21 — Rating dinamico: proposta completa (da approvare, non attivo)

**Già approvato** (Master §13, Balance):
- tre indicatori, puntualità, capacità di servizio e patrimonio, con pesi `finance.rating_weights` [0,40; 0,35; 0,25];
- soglie `finance.rating_scores`: AAA 95, AA 85, A 75, BBB 60, BB 45, B 30, CCC 0. Coincidono con le soglie v3.5.3;
- partenza BBB, punteggio 65;
- aggiornamento ordinario al massimo di una classe per annata;
- effetti per classe su `rating_cap`, `rates` e `dscr`;
- il CFO agisce solo sui nuovi contratti; tasso fisso per contratto.

**Manca** `finance.rating_function_normalization`. Proposta (ogni coefficiente è nuovo e va approvato):

| Sotto-punteggio (0–100) | Definizione proposta | Normalizzazione proposta |
|---|---|---|
| Puntualità (peso 0,40) | Su obbligazioni scadute nelle ultime `finance.rolling_annate` (4): rate, debiti verso fornitori a scadenza, imposte | 100 × quota pagata entro la scadenza; −25 per ogni obbligazione oltre `finance.grace_h`; 0 con insolvenza grave in corso; minimo 0. La penalità di 25 è ripresa dal rating legacy v1 (`history`) |
| Capacità di servizio (peso 0,35) | DSCR = flusso operativo documentato (rendiconto, metodo diretto, ultime annate chiuse) / servizio del debito annuo (rate francesi + interessi del fido sull'utilizzato) | Nessun debito → 100 (legacy v1). Altrimenti interpolazione lineare sui punti (DSCR, punteggio): (1,00; 0), (1,20; 30), (1,35; 60), (1,50; 75), (2,00; 90), (3,00; 100). Punti ancorati ai minimi `finance.dscr` (1,2 AAA … 1,75 B) e alle soglie di classe |
| Patrimonio (peso 0,25) | PN prudenziale / attivo | PN ≤ 0 → 0. Interpolazione sui punti (0; 0), (0,10; 25), (0,25; 50), (0,40; 75), (0,60; 100): bande del rating legacy v1 (`equityRatio`) |

**Gestione dei casi:**
- **Frequenza.** Ricalcolo alla chiusura d'annata, sull'istantanea `fin_season_closings`. Variazione massima di una classe per annata, salvo PN negativo o insolvenza grave (Master: condizioni distinte), che portano a CCC.
- **Aziende appena avviate.** Punteggio di partenza 65 (BBB) fino alla prima annata chiusa completa. Prima del rating dinamico la capacità di servizio non è valutabile: senza debito vale 100, con debito si usa la proiezione delle rate. Nessun tetto di startup inventato.
- **Perdite.** Entrano tramite il patrimonio (PN/attivo) e il DSCR (flusso operativo). Nessuna penalità separata.
- **Ritardi nei pagamenti.** Puntualità, come sopra. Nessun interesse di mora o penalità: non approvati.
- **Effetti su fido e finanziamenti.**
  - Classe → `rating_cap`, `rates` e `dscr` solo per i nuovi contratti.
  - Fido: revisione annua senza azzeramento forzato; con saturazione persistente valgono `finance.saturated_*`.
  - CCC → nessun nuovo credito (rate CCC nulle nel registro).
- **Recupero.** Al massimo una classe per annata verso l'alto, dopo un'annata chiusa con puntualità piena. In ristrutturazione nessun nuovo credito (Master §13).

Il rating resta statico (BBB 65) in tutta l'interfaccia, con motivo P0-21.

## 6. Prima tranche M08 implementata

| Funzionalità | Implementazione |
|---|---|
| Situazione patrimoniale | `balanceSheet`: attivo corrente e immobilizzato netto, passività per natura, PN con risultato cumulato; quadratura esposta |
| Conto economico | `incomeStatement`: ricavi, COGS, margine lordo, costi operativi con commissioni, EBITDA, ammortamenti, plus/minus, EBIT, imposte, risultato |
| Tesoreria | Liquidità contabile, prenotata (per origine) e disponibile (OE-007) |
| Rendiconto finanziario | Metodo diretto per categoria di contropartita; cassa iniziale + flussi = cassa finale |
| Scadenziario | Crediti verso clienti (netto e lordo) e debiti verso fornitori (con o senza scadenza); totali nella finestra `finance.forecast_h` (168 h) |
| Storico contabile | Movimenti filtrabili per periodo, conto e testo, paginati; dettaglio del movimento; filtri e selezione nell'URL |
| Indicatori | Economici e finanziari con definizione; n.d. con motivo; nessuna soglia |
| Riconciliazione | 11 controlli: partita doppia, proiezioni, bilancio di verifica, equazione patrimoniale, cassa e flussi, 1100, 1110, 2000, prenotazioni, valore dei lotti, invarianti d'inventario |
| Chiusura e apertura d'annata | Istantanea immutabile per azienda alla chiusura (migrazione 0052), con quadrature registrate; apertura = chiusura per costruzione; prospetti d'annata come differenze; recupero offline; concorrenza tra worker |
| Credito commerciale e bancario | Distinti in OE-007; credito bancario: debito 2100, rating statico, cap complessivo, prodotti bloccati |
| OE-030 | Preventivo con tasso, LTV, durata, rata francese, interessi, quota propria e cap; verifiche DSCR e collateral «non valutabili»; conferme `POST /finance/loans` e `/finance/revolving` bloccate (`CREDIT_RULES_PENDING`); termini del fido (startup o media, quota PN, cap) |

**Fuori tranche, motivato:**
- imposte d'annata: tab Fiscalità `finance.fisco`, Master §13 Ledger, con parametri approvati;
- previsione completa OE-089;
- piano di ammortamento OE-088;
- insolvenza OE-090.

## 7. Robustezza

- **Aggiornamenti agronomici falliti.** Rilievo M07-S02, chiuso. `assertAgronomyComplete` blocca preventivo e tick di raccolta e la chiusura agricola d'annata se uno slot già dovuto è in dead-letter o in ripetizione dopo un errore. La chiusura è una barriera: il mondo resta fermo invece di proseguire con dati incompleti. Il solo ritardo del worker non blocca.
- **Riproducibilità M07-S02.** Ordine dello scheduler e seed invariati. Test `m07-reproducibility` nella suite.
- **Regressioni su un mondo nuovo.** `VIRTUAL_CLOCK_OFFSET_H` (solo con `ALLOW_VIRTUAL_CLOCK=true`, vietato in produzione) sposta in avanti l'orologio dell'API di prova e della fixture. Le date di prova restano successive alla creazione del mondo. Le regressioni M04 (filiera, ciclo di vita) passano sul mondo nuovo 3.5.22.9.

## 8. Decisioni d'implementazione (da approvare)

- **DEC-130.** Commissione HoReCa con l'aliquota `HoReCa_agent`, come nel catalogo.
- **DEC-131.** Commissione registrata all'incasso su 5450, codice legacy. Anche la commissione del venditore M06 passa su 5450.
- **DEC-132.** Chiusura d'annata senza scritture di chiusura: istantanee immutabili di saldi e flussi cumulati.
  - 3100 resta a 0; il risultato cumulato è esposto nel PN.
  - Prospetti d'annata = differenze tra istantanee.
  - Annate chiuse prima di M08: prospetti cumulati dall'avvio, dichiarati come tali.
- **DEC-133.** Rendiconto a metodo diretto: priorità investimento > finanziamento > imposte > vendite > acquisti e costi > altro. Ogni registrazione è attribuita a una sola categoria.
- **DEC-134.** Indicatori con definizioni contabili standard, senza soglie.
- **DEC-135.** Finalità → prodotto: terreno, edificio, magazzino e uffici → mutuo; macchinari, silo, migliorie e usato → strumentale. `grove_renewal` senza prodotto: bloccato.
- **DEC-136.** Imposte rinviate alla tranche Fiscalità.
- **DEC-137.** Completezza agronomica: dead-letter o ripetizione bloccano; il ritardo del worker no.
- **DEC-138.** Orologio con offset per le prove locali.
- **DEC-139.** Riallineamento dell'intestazione dopo le azioni del centro vendita: correzione di un difetto M07.
