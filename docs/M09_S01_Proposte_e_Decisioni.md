# M09-S01 — Proposte, decisioni e verifiche (ricerca, management, finanza)

Data: 2026-12-07 · Branch `migration-v3.5.22` · Master e Balance **3.5.22.10 invariati** (nessuna nuova approvazione: nessun versionamento).
Documento di proposta: nulla di quanto segue nelle sezioni 3, 5, 6, 7 e 8 è normativo né attivo nel codice, salvo dove indicato «implementato».

## 1. Consolidamento M08

### 1.1 DEC-150…162 (testo integrale, `docs/M08_S03_Decisioni_e_Discrepanze.md` §3)

Nessuna è considerata approvata per il solo fatto di essere implementata. DEC-153 è stata **rivista** in M09-S01 (vedi 1.3).

| ID | Decisione | Motivo |
|---|---|---|
| DEC-150 | «Servizio del debito dell'annata» = rate (capitale + interessi) dei contratti in essere con scadenza nell'annata successiva al momento della valutazione. Stessa definizione per S (alla chiusura) e per il DSCR prospettico (servizio esistente). | Il Master non precisa l'annata; la finestra successiva cattura i contratti appena erogati (la prima rata cade un'annata dopo). |
| DEC-151 | Obbligazioni della puntualità: rate bancarie, imposte, debiti verso fornitori a scadenza (credito commerciale); data di pagamento di un debito fornitore = ultimo pagamento a saldo. Finestra: dall'inizio dell'annata (corrente − `finance.rolling_annate`). | Applicazione della formula approvata alle obbligazioni con scadenza esistenti. |
| DEC-152 | Stati: tensione = arretrati tutti entro la grace; insolvente = almeno un arretrato oltre la grace; ristrutturazione = piano attivo senza arretrati oltre la grace fuori dal piano. Arretrato = rate, imposte e debiti fornitori scaduti. Nuovo credito bloccato in insolvenza, ristrutturazione e insolvenza grave. | Master §13 elenca gli stati senza le soglie di passaggio; le soglie usate sono solo grace e piano, già normativi. |
| DEC-153 | Insolvenza grave: arretrato > `severe_overdue_equity_fraction` × PN contabile positivo (rivista in M09-S01 per aderenza letterale al Master §13: «frazione PN positivo», «PN negativo è condizione distinta»; anche la condizione CCC per patrimonio negativo usa il PN contabile) ininterrottamente per `severe_duration_h`; timer persistito, ricontrollato a ogni evento d'obbligazione e ogni ora reale (granularità tecnica); effetto: rating CCC straordinario immediato (riga `extraordinary`), cap nullo; recupero solo alle chiusure, una classe per annata. | Il patrimonio prudenziale è base di rating (sotto-punteggio E), cap e credito fornitori; la soglia d'insolvenza grave resta sul PN del Master. |
| DEC-154 | Piano di rientro su richiesta dopo la grace: comprende le sole rate bancarie scadute oltre la grace (capitale + interessi), durata scelta nell'intervallo `finance.restructure_annate`, tasso `finance.restructure_rate`, ammortamento francese; nessuna nuova liquidità e nessuna scrittura (il debito resta su 2100); la garanzia del finanziamento d'origine passa al piano se l'origine si chiude. | «Grace reale, poi piano rateale entro intervallo e tasso configurato» (Master §13). |
| DEC-155 | Interessi di una rata scaduta rilevati per competenza alla scadenza (5750 / 2100); al pagamento tardivo solo 2100 / 1000. | Senza rilevazione il PN e il patrimonio prudenziale degli insolventi risultavano sovrastimati. |
| DEC-156 | Richiesta del finanziamento integrata nella conferma di sette acquisti: terreno, complesso pronto, ampliamento, macchina industriale, blocco silos, upgrade, rinnovo dell'impianto. Garanzia = componente acquistata. Non integrati: serbatoio inox (nessuna finalità nel registro), macchine agricole, usato all'asta, costruzione di una nuova sede (pagamenti di terreno e costruzione separati). | Garanzia solo sul bene acquistato: il finanziamento nasce dall'acquisto concreto. |
| DEC-157 | Cessione di un bene gravato (asta di terreno o sede) bloccata finché il finanziamento non è estinto (rimborso anticipato). | Master §13: estinzione del gravame alla vendita; la contestualità vendita‑estinzione non è normata (MIG-DISC-36). |
| DEC-158 | Startup senza annate chiuse: DSCR non dimostrabile → richiesta respinta con motivo. Procedura proposta (non attiva), da approvare: flussi contrattuali certi dell'annata successiva (crediti netti verso clienti con scadenza, ordini B2B accettati al netto di commissioni, meno debiti a scadenza) come numeratore, con lo stesso DSCR minimo di classe e senza coefficienti nuovi. | Richiesta del proprietario: nessun coefficiente inventato, nessun aggiramento. |
| DEC-159 | Vita utile residua: edifici `property.life_building_annate`; silos e inox vita in annate − età; macchine industriali vita in ore di lavoro → nessun limite in annate determinabile (vale la sola durata del prodotto); terreni e rinnovi non ammortizzati. | MIG-DISC-35. |
| DEC-160 | `buySite`: blocco della liquidità prima del controllo d'idempotenza (due richieste concorrenti con la stessa chiave: una sola sede, la seconda risponde 200). | Robustezza (concorrenza). |
| DEC-161 | Approvazioni `test_fixture` eliminate: `approveFinancedPurchase`, `disburseToSupplier`, `creditRulesApproval` rimossi; un solo percorso (regole approvate); la conferma generica `/finance/loans` rinvia all'acquisto. | Richiesta: nessuna approvazione di prova in produzione. |
| DEC-162 | Mondi registrati su snapshot anteriori alla 3.5.22.10: rating statico, credito non attivabile, credito fornitori sul PN contabile. | Snapshot immutabili. |

### 1.2 Rinnovo arboreo: ammissibilità ed escutibilità della garanzia (verificato, rafforzato)

Il finanziamento del rinnovo (DEC-149 approvata: strumentale, solo terreno acquistato, garanzia il nuovo impianto) è concesso solo se la garanzia è concretamente ammissibile ed escutibile. Controlli lato server, al preventivo **e** di nuovo all'erogazione:

| Controllo | Esito se fallisce | Dove |
|---|---|---|
| Terreno di proprietà dell'azienda | `COLLATERAL_NOT_OWNED` | `collateralCheck` |
| Terreno non di concessione starter (`agri_plots.origin = 'starter_grant'`: valore prudenziale zero, non escutibile) | rifiuto motivato | `financing-targets.ts`, `agri-planning.ts` (rilevazione corretta in M09-S01: prima usava un criterio indiretto) |
| Terreno non già gravato | `COLLATERAL_ENCUMBERED` | `fin_collateral` |
| **Nuovo (M09-S01):** terreno non in asta attiva | `COLLATERAL_ON_SALE` «Bene in vendita all'asta: garanzia non escutibile» | `collateralCheck`, `loans.quoteFor`, ricontrollo in `settlePurchase` |
| Vendita del terreno gravato | bloccata fino all'estinzione (DEC-157) | aste |

Limite residuo da segnalare: l'impianto arboreo è inseparabile dal terreno; l'escussione è possibile solo sul terreno con l'impianto. Il valore di garanzia resta il costo del rinnovo × LTV `grove_renewal` 0,6 (Balance), senza rivalutazioni; se il proprietario volesse un valore di garanzia congiunto terreno+impianto servirebbe una decisione (non proposta).

### 1.3 Tensione → insolvenza → insolvenza grave (verificato rispetto a Master §13 e Balance)

Master §13: «Stati regolare/tensione/insolvente/ristrutturazione. Grace reale, poi piano rateale entro intervallo e tasso configurato, niente nuovo credito. Insolvenza grave quando arretrato supera frazione PN positivo per durata indicata; PN negativo è condizione distinta. Nessun game over automatico per una singola rata.»

| Transizione | Implementazione | Parametro Balance | Esito |
|---|---|---|---|
| regolare → tensione | arretrato presente, tutto entro la grace | `finance.grace_h` 24 | conforme |
| tensione → insolvente | almeno un arretrato oltre la grace; nuovo credito bloccato | `finance.grace_h` | conforme |
| insolvente → ristrutturazione | piano su richiesta, durata nell'intervallo, tasso configurato, nessuna nuova liquidità | `restructure_annate` [4, 12], `restructure_rate` 0,06 | conforme nei valori; **da decidere** se il piano debba partire automaticamente (DEC-154 lo rende su richiesta) |
| → insolvenza grave | arretrato > 10% del **PN contabile positivo** ininterrottamente per 168 h; rating CCC straordinario, cap nullo | `severe_overdue_equity_fraction` 0,1, `severe_duration_h` 168 | **corretto in M09-S01**: prima usava il patrimonio prudenziale; ora PN contabile come da testo letterale |
| PN negativo | condizione distinta: CCC per patrimonio netto negativo (PN contabile, corretto in M09-S01) | P0-21 | conforme |
| game over | nessuno | — | conforme |

## 2. Discrepanze finanziarie MIG-DISC-31…36: proposte (nessuna attivata)

### 2.1 MIG-DISC-31 — Fido operativo

**Regole storiche recuperate (v3.5.21 §16, `references/calibration/Olive_Empire_Master_v3.5.21.md` righe 1570 e 1602):** formula di prodotto v3.5.2 `(0,30·M_net + 0,20·I_net + 0,15·media_ricavi_4 + 0,10·E_positivo)·rating_factor` (rating_factor 1/0,95/0,90/0,80/0,60/0,35/0) come limite ulteriore, mai sostitutivo del cap aggregato; fido accordato contato **intero** nel cap impegnato; scadenza annuale (168 h), nessun rinnovo automatico del capitale scaduto, nuovo fido solo previa valutazione e rientro (niente rollover fittizio); interesse semplice `saldo × tasso × secondi / 604800`, nessuna commissione sull'inutilizzato, nessuna penale, nessun anatocismo; rientro automatico dagli incassi disponibili rispettando le riserve; superamento del cap per perdite: stop a nuovi utilizzi, nessuna accelerazione dei mutui, recupero in due annate se regolare; fido scaduto non pagato: 24 h di tolleranza, poi piano rateale 4–12 annate al 6% circa; acconto dei finanziamenti mai dal fido; il fido non deve finanziare direttamente o indirettamente capex o rate.
Parametri 3.5.22.10 già presenti: `revolving_equity_cap` 0,5, `revolving_revenue_cap` 0,5, `revolving_startup_revenue_limit_eur` 50.000, `saturated_block_increase_annate` 2, `saturated_plan_annate` 4; grace 24 h e piano 4–12 annate al 6% coincidono con lo storico.

**Valutazione della lista proposta dal proprietario.** Coerente con lo storico («non finanziare capex o rate»). Mappatura sui conti 3.5.22:

| Proposta | Esito | Precisazione necessaria |
|---|---|---|
| Ammesse: materie prime; concimi e fitofarmaci; packaging; acqua ed energia; manutenzione ordinaria; trasporto | condivisibile | il fido paga **solo pagamenti a fornitori esterni** di queste categorie al momento dell'addebito (non ricostituisce liquidità libera) |
| Escluse: investimenti in immobilizzazioni; quota propria dei finanziamenti; rate bancarie; imposte; aste | condivisibile | aggiungere esplicitamente: interessi e piani di rientro, rimborsi anticipati, ricerca (Master §15 «non finanziare direttamente con credito»), costruzioni e retrofit, depositi cauzionali |
| Non coperte dalla lista | **da decidere** | lavoro (squadre, salari, manager), affitti delle sedi, servizi agricoli di terzi, commissioni di mercato e marketing |

**Rimborso automatico dagli incassi (proposta):** a ogni incasso registrato su 1000, rientro = min(utilizzato, incasso, liquidità disponibile al netto delle prenotazioni attive) nella stessa transazione dell'incasso; idempotente per evento d'incasso; interessi maturati pagati prima del capitale. Effetto da segnalare: il rientro integrale può lasciare senza liquidità per rate imminenti; alternativa (richiede una soglia nuova, quindi approvazione): rientro solo dell'eccedenza sopra le uscite contrattuali delle successive N ore.
**Saturazione (proposta, nessun coefficiente nuovo):** «saturo» = utilizzato ≥ accordato o cap aggregato superato per perdite → blocco di aumenti per `saturated_block_increase_annate` (2) e, se a scadenza non rientrato, piano di `saturated_plan_annate` (4) annate al `restructure_rate`. Manca la soglia di saturazione intermedia (es. utilizzo medio > x% per y ore): non proposta, resta discrepanza.
**Stato:** non attivato (`POST /finance/revolving` respinge con MIG-DISC-31).

### 2.2 MIG-DISC-34 — Startup

**DEC-158 (testo integrale):**

| ID | Decisione | Motivo |
|---|---|---|
| DEC-158 | Startup senza annate chiuse: DSCR non dimostrabile → richiesta respinta con motivo. Procedura proposta (non attiva), da approvare: flussi contrattuali certi dell'annata successiva (crediti netti verso clienti con scadenza, ordini B2B accettati al netto di commissioni, meno debiti a scadenza) come numeratore, con lo stesso DSCR minimo di classe e senza coefficienti nuovi. | Richiesta del proprietario: nessun coefficiente inventato, nessun aggiramento. |

**Regola storica recuperata del 50%:** legacy v1 `packages/balance/src/v1.ts:1750 startupHaircut: '0.5'`, usata in `packages/database/src/services/finance.ts:359` («Startup: garanzie con haircut conservativo al posto del DSCR»): limite = garanzia × LTV × 0,5 − debito esistente. In v3.5.21 (§16 riga 1570) l'esempio «Startup E250k BBB cap aggregato 125k» corrisponde a metà del patrimonio iniziale.

**Metodologia proposta (da approvare; nessun ricavo ipotetico):** una startup (nessuna annata chiusa) può ottenere un finanziamento solo se valgono **tutte**:
1. *Garanzia*: bene acquistato, di proprietà, escutibile, capitale ≤ prezzo × LTV del Balance (regola già approvata).
2. *Capitale proprio*: la quota non finanziata (≥ 1 − LTV) pagata con liquidità propria, mai con il fido (storico).
3. *Capacità ridotta del 50%*: debito bancario complessivo della startup ≤ 50% del patrimonio prudenziale (storico v1/v3.5.21). Introduce il coefficiente 0,5 nel Balance (es. `finance.startup_capacity_fraction`): richiede approvazione esplicita.
4. *DSCR prospettico* (DEC-158): numeratore = soli flussi contrattuali certi dell'annata successiva (crediti verso clienti con scadenza, ordini B2B accettati al netto delle commissioni, meno debiti a scadenza), ≥ DSCR minimo di classe BBB 1,35. Se i flussi certi sono nulli la richiesta resta respinta: nessuna eccezione.
Effetto atteso: la startup tipica (250.000 € di capitale, nessun contratto) resta senza credito finché non chiude un'annata o non acquisisce contratti certi; la clausola 3 limita l'esposizione quando i contratti esistono.

### 2.3 MIG-DISC-35 — Vita utile dei macchinari (ore) e durata del finanziamento

Dati: vita in ore di lavoro per famiglia (`industry.machines.*.life_work_h`, es. FR 40.000); ore consumate per asset (`used_h`); upgrade: usura × (1 − 0,2) (P0-06); revisione una tantum −25% (P0-23).
**Metodologia proposta (nessun monte ore fisso):**
- ore residue R = `life_work_h − used_h` al preventivo;
- utilizzo misurato U = massimo delle ore lavorate **dall'azienda** per annata chiusa sulla stessa famiglia di macchine (in linea, per asset; media delle macchine della famiglia) nelle ultime `finance.rolling_annate` annate; scelta del massimo per prudenza;
- durata massima finanziabile = min(durata di prodotto, ⌊R / U⌋) annate; se U non è misurabile (nessuna storia della famiglia) vale la sola durata di prodotto e il preventivo lo dichiara (comportamento attuale DEC-159);
- upgrade e revisioni successive non allungano contratti esistenti; il calcolo usa `used_h` al momento della richiesta.
Da approvare: la scelta del massimo (alternativa: media) e il trattamento delle macchine nuove senza storia.

### 2.4 MIG-DISC-36 — Cessione di un bene gravato con estinzione contestuale (progetto, non implementato)

Una sola transazione al regolamento dell'asta, con lock in ordine fisso (finanziamento → bene → liquidità venditore → liquidità acquirente):
1. *Importo di estinzione* E = capitale residuo + rate scadute (capitale e interessi già rilevati) + interessi maturati pro rata alla data + penale di rimborso anticipato (`early_repayment_fee`, oggi 0).
2. *Copertura*: prezzo netto N = prezzo d'aggiudicazione − commissioni d'asta. Se N ≥ E nessuna integrazione.
3. *Integrazione*: se N < E, la differenza è prelevata dalla liquidità disponibile del venditore; per evitare un'asta non regolabile la differenza al prezzo minimo è **prenotata alla messa in asta** e ricalcolata al regolamento; se non basta, aggiudicazione annullata con rilascio dell'offerta (nessun piano automatico: lo storico «piano autorizzato» richiede decisione).
4. *Rimborso*: Dr 2100 (capitale e interessi rilevati) + Dr 5750 (interessi maturati non ancora rilevati) / Cr 1000 del venditore; finanziamento `repaid`.
5. *Liberazione della garanzia*: `fin_collateral` rilasciata nella stessa transazione.
6. *Trasferimento della proprietà* all'acquirente, incasso Dr 1000 / Cr conto del bene al valore netto contabile (con storno del fondo) e
7. *plus/minusvalenza*: differenza tra N e valore netto contabile su 4950 (plusvalenze) / 5950 (minusvalenze).
Idempotenza sull'evento di regolamento; ricontrollo di arretrati e stato del credito; nessuna esecuzione parziale. Stato: vendita bloccata fino all'estinzione (DEC-157).

### 2.5 MIG-DISC-32, 33 (invariate)

MIG-DISC-32 (liquidazione storica sostituita dall'insolvenza grave) e MIG-DISC-33 (rientro di imposte e debiti fornitori scaduti) restano aperte senza proposte nuove; MIG-DISC-27…30 non toccate.

## 3. Preparazione M09

### 3.1 Le sette decisioni (testo integrale, `docs/M09_Preparazione.md` §5)

1. XP: solo VA realizzato da consegne confermate a partire dall'attivazione di M09 (nessun XP retroattivo sulle annate chiuse).
2. P2P senza soglia anti-wash: nessun XP dalle vendite P2P finché `progression.p2p_anti_wash` non è approvato.
3. Centro di ricerca: senza P0-10, ricerca avviabile solo senza centro proprio (se ammessa) oppure bloccata del tutto.
4. Retrofit: senza P0-11, benefici IN che richiedono retrofit fisico non applicati.
5. Manager: tabella `management.*` applicata con un manager per ruolo nella sola HQ; uffici locali senza C-level.
6. CFO e credito: sconto sul tasso solo per i nuovi contratti, con pavimento `cfo_rate_floor`.
7. Ordine delle tranche: S01 (OE-008, OE-032, OE-033) e S02 (OE-037, OE-091, OE-092) come da roadmap.

Nessuna è approvata. M09-S01 implementa solo ciò che non dipende da esse (3.3).

### 3.2 Classificazione

| Classe | Contenuto |
|---|---|
| Regole normative (Master §15, Balance 3.5.22.10) | 7 aree × 10 livelli sequenziali; costo e durata per livello (`research.cost_eur`, `duration_annate`); costo rateizzato per annata; pausa senza pagamento; nessun beneficio prima del completamento; benefici del livello corrente (non sommati); ricerca non finanziabile con credito; centro con capex/opex/livello massimo/slot; CEO riduce la durata con snapshot all'avvio (tetto `rd_duration_reduction_cap`); un manager per ruolo nella HQ; tabelle `management.*` (stipendi, bonus, contratti, preavvisi, uscita anticipata, inefficienze, mitigazioni, costo amministrativo a fasce marginali, pesi) |
| Calibrazioni storiche recuperabili (v3.5.21) | pagamento all'inizio di ogni step; ultima tranche riconcilia i centesimi; un progetto per area e parallelismo secondo gli slot; la ricerca resta all'azienda se il centro è disattivato; upgrade del centro a differenza di capex; abbandono senza rimborso (solo «I»); spesa deducibile nell'annata di pagamento; centri e retrofit ammortizzabili; retrofit per linea sul capex fisico base, cumulato L10 = 20%, livelli saltati pagati al salto, usura ridotta sull'incremento; HQ «Ufficio aziendale … Campus globale» con C-level massimo per livello |
| Nuovi parametri necessari | P0-10 `research.center_area_m2` (e durata di costruzione del centro); P0-11 `research.retrofit_prices` (attivazioni fisiche AG/BI/PR/LG/CM/EN, durata del retrofit); P0-25 `progression.p2p_anti_wash`; classificazione dei conti nelle cinque basi d'inefficienza (CFO/COO/CMO/CHRO); metrica di «sede operativa» per il costo amministrativo |
| Discrepanze | ricerca senza centro (Master «centro opzionale» vs slot solo dal centro nello storico e nel mockup); applicazione dei benefici ai motori operativi (basi di costo non classificate); addebito del costo amministrativo senza manager; `cfo_working_capital` su fido non attivo |
| Funzionalità indipendenti (implementate in S01) | dominio e motore della ricerca, albero, prerequisiti, preventivo, rate, pausa/ripresa, completamento, scheduler, contabilità 5700, opex del centro alla chiusura; consultazione del management (ruoli, livelli, contratti, compatibilità HQ, costo amministrativo indicativo, inefficienza del CEO); OE-008, OE-033, OE-032 |

### 3.3 Nuove decisioni operative M09-S01 (da approvare)

| ID | Decisione | Motivo |
|---|---|---|
| DEC-163 | Avvio di una ricerca solo con un centro proprio attivo (slot e livello massimo dal centro). Senza P0-10 nessun centro è costruibile, quindi l'avvio è bloccato con motivo in produzione. | Storico v3.5.21 «progressi paralleli secondo slot centro» e mockup; il Master non ammette esplicitamente la ricerca senza centro (decisione 3). |
| DEC-164 | Rata pagata all'inizio di ogni annata di ricerca dalla liquidità disponibile (contabile − prenotazioni attive); nessuna prenotazione delle rate future. Rata non pagabile alla scadenza → pausa (avanzamento conservato, completamento sospeso). Ripresa solo su richiesta, con pagamento della rata e slittamento di tutte le scadenze residue della durata della pausa. | Master «pausa senza pagamento»; v3.5.21 «pagamento a inizio step». |
| DEC-165 | Rata = costo/annate arrotondata al centesimo per difetto; l'ultima riconcilia. | v3.5.21. |
| DEC-166 | Opex del centro attivo addebitato alla chiusura di ogni annata (5700), annata intera senza pro rata. | Balance `center_opex` per annata; pro rata non normato. |
| DEC-167 | Ricerca e opex del centro su 5700 (costo d'esercizio, flussi operativi): riducono risultato, PN, DSCR storico e rating; mai capitalizzati, mai garanzia, nessuna finalità di credito. | Master §15; P0-21. |
| DEC-168 | Livello massimo dei manager = livello dell'ufficio della sede HQ (≤ 6); senza HQ nessun manager. | Master §15 «un solo manager per ruolo nella sede HQ»; storico HQ/C-level. |
| DEC-169 | Costo amministrativo di base calcolato (fisso + sedi attive + paesi oltre il primo da prefisso del distretto + fasce marginali sul fatturato medio 4xxx delle ultime `admin_rolling_annate` annate chiuse) e mostrato come preventivo, **non addebitato**. Inefficienza del CEO sulle sedi attive; altri ruoli non calcolati. | Basi idonee e «sede operativa» non definite. |
| DEC-170 | Abbandono di una ricerca non implementato. | Solo «I» nello storico. |
| DEC-171 | Garanzia in asta attiva non ammissibile (preventivo ed erogazione). | Escutibilità (1.2). |

## 4. Implementazione M09-S01 (riassunto)

Migrazione 0055 (`rd_centers`, `rd_levels`, `rd_projects`, `rd_project_steps`); funzioni pure `simulation/v3522/research.ts`; servizio `database/services/v3522/research.ts`; eventi `RD_STEP` 170 e `RD_COMPLETE` 171; addebito opex nella chiusura d'annata; API `/api/v1/research`, `/research/tree`, `/research/projects/preview`, `/research/projects`, `/research/projects/:id/resume`, `/management`; pagine OE-008, OE-033, OE-032. Nessun beneficio applicato ai motori (dipende da classificazione dei costi e P0-11); nessuna assunzione (S02); nessun avvio dall'interfaccia (dialogo OE-092 in S02).

## 5. P0-10 — Centro di ricerca: superficie proposta

Storico recuperato (v3.5.21 §14, identico al Balance 3.5.22.10): Laboratorio aziendale 15.000 € / 3.000 € per annata / livello massimo 2 / 1 slot; Laboratorio professionale 75.000 / 15.000 / 4 / 2; Centro ricerca 500.000 / 60.000 / 6 / 3; Centro avanzato 3.000.000 / 250.000 / 8 / 5; Polo internazionale 15.000.000 / 1.000.000 / 10 / 7; upgrade a differenza di capex. **Nessuna superficie** in nessuna fonte storica.

| Livello | Capex | A: costo edile ufficio 1.100 €/m² (900 costruzione + 200 allestimento) | B: scala degli uffici (`property.office_area_m2` L1–L5) | C: costo edile produzione 450 €/m² |
|---:|---:|---:|---:|---:|
| 1 | 15.000 | 14 m² | **25 m²** (600 €/m²) | 33 m² |
| 2 | 75.000 | 68 m² | **60 m²** (1.250 €/m²) | 167 m² |
| 3 | 500.000 | 455 m² | **150 m²** (3.333 €/m²) | 1.111 m² |
| 4 | 3.000.000 | 2.727 m² | **350 m²** (8.571 €/m²) | 6.667 m² |
| 5 | 15.000.000 | 13.636 m² | **750 m²** (20.000 €/m²) | 33.333 m² |

**Proposta: B** (25/60/150/350/750 m²). Motivo: il capex di un centro è dominato da strumentazione e non da edilizia (gli €/m² impliciti crescono con il livello, come atteso per laboratori); A e C assumono che il capex sia tutto edilizia e producono superfici sproporzionate (fino a 3,3 ha). B riusa una scala già normativa, senza coefficienti nuovi.
**Compatibilità con il layout:** il layout 3.5.22 ha tre componenti (produzione, magazzino, uffici), ciascuna con propria area e terreno (`yard_to_cover`, `warehouse_extra_land_ratio`, `office_land_to_cover`); le macchine occupano l'area utile di produzione. Proposta: il centro è una **quarta componente** della sede (non sottrae area utile alle macchine né posti pallet), terreno `area × office_land_to_cover × land_eur_m2` come gli uffici, capex del Balance comprensivo dell'edificio (nessun costo edile aggiuntivo), un centro attivo per azienda in una sede propria (non in affitto). Manca anche la **durata di costruzione/upgrade del centro**: opzione: riusare `property.office_new_h` [0, 0, 0, 0, 120] e `office_expand_h` [0, 12, 24, 48, 72] dei livelli 1–5, da approvare. Costruzione non attivata.

## 6. P0-11 — Retrofit (proposta)

Regola storica (v3.5.21 §14): retrofit per linea sul capex fisico base senza scarsità; percentuale incrementale IN per livello (L1–L3 0%, L4 1%, L5 1,5%, L6 2%, L7 2,5%, L8 3%, L9 4%, L10 6%; cumulato L10 = 20%); livelli saltati pagati al salto; nuove linee con tecnologia installata pagano il cumulato; beneficio solo del livello installato; usura ridotta sull'**incremento** (non azzeramento). Prezzi delle attivazioni fisiche AG/BI/PR/LG/CM/EN: assenti in tutte le fonti («nessun costo inventato»).

Tabella completa (11 famiglie × livelli macchina 1/4/7/10 × passi IN e salto 0→10, 352 righe): `docs/m09/P0-11_retrofit_proposta.csv`, generata da `scripts/m09/p0-11-retrofit-table.ts` dal Balance. Estratto:

| Asset | Liv. macchina | Ricerca da → a | Costo d'acquisto (tecnico) | Retrofit % | Retrofit proposto | Durata proposta | Effetto tecnologico | Capacità | Consumi/costi diretti | Vita utile |
|---|---:|---|---:|---:|---:|---:|---|---:|---:|---|
| FR | 1 | 3 → 4 | 100.000,00 | 1% | 1.000,00 | 0 h | Manutenzione predittiva | +3% | −5% | ore consumate invariate; usura futura −5% |
| FR | 1 | 9 → 10 | 100.000,00 | 6% | 6.000,00 | 0 h | Fabbrica autonoma | +15% | −20% | invariata; usura futura −25% |
| FR | 1 | 0 → 10 | 100.000,00 | 20% | 20.000,00 | 0 h | Fabbrica autonoma | +15% | −20% | invariata |
| FR | 10 | 0 → 10 | 5.459.015,96 | 20% | 1.091.803,19 | 72 h | Fabbrica autonoma | +15% | −20% | invariata |
| CR | 1 | 0 → 10 | 15.000,00 | 20% | 3.000,00 | 0 h | Fabbrica autonoma | +15% | −20% | invariata |
| CR | 10 | 0 → 10 | 818.852,39 | 20% | 163.770,48 | 72 h | Fabbrica autonoma | +15% | −20% | invariata |
| SC | 10 | 0 → 10 | 409.426,20 | 20% | 81.885,24 | 72 h | Fabbrica autonoma | +15% | −20% | invariata |
| ST | 10 | 0 → 10 | 1.364.753,99 | 20% | 272.950,80 | 72 h | Fabbrica autonoma | +15% | −20% | invariata |

Note: «costo d'acquisto» = costo tecnico del Balance `entry·Σ(1+g)^i` (capex fisico base senza scarsità né premio storico). Effetti = riga del **livello corrente** (non sommata), applicati solo dopo retrofit. **Durata**: nessuna fonte; proposta = `industry.upgrade_duration_real_h` del livello della macchina (linea ferma durante il retrofit), da approvare. **Vita utile — verifica**: il retrofit non modifica `used_h` né `life_work_h`; «Riduz. usura» riduce solo l'incremento futuro; nessuna rigenerazione gratuita. L'unico recupero di vita resta l'upgrade a pagamento (P0-06, −20% dell'usura) e la revisione una tantum (P0-23, 30% del costo tecnico, −25%). Retrofit = capex ammortizzabile della linea (storico), **non** garanzia autonoma né base di rivalutazione.

## 7. P0-25 — Integrità competitiva (proposta, nessuna penalità)

Principio: la libertà commerciale resta piena (prezzi, controparti, frequenza); i controlli agiscono solo sui **premi di progressione** (XP, premi di livello, achievement, sblocchi) e sulle **metriche che alimentano credito e rating**, sospendendone il conteggio finché verificati (Master §14: «P2P sospetto non genera ricompense finché verificato»). Nessuna sanzione, nessun blocco dell'operazione, nessun giudizio automatico di frode.
Blocchi già normativi mantenuti: niente XP su movimenti interni; XP solo su VA realizzato a consegna confermata; premi una sola volta; nessun XP dal premio monetario; storni senza retrocessione; vendita P2P con fee 0%.

| Schema | Segnale (rilevazione) | Effetto proposto | Parametro da approvare |
|---|---|---|---|
| Scambi circolari | catena A→B(→C)→A dello stesso lotto o di lotti derivati entro una finestra | VA della catena escluso da XP/achievement fino a verifica | finestra (h), profondità della catena |
| Riacquisto ripetuto | stesso asset o lotto riacquistato dal venditore originario | nessun XP né premio sul secondo passaggio; asset: nessun reset di età/usura (già vero) | finestra |
| Prezzi anomali | scostamento dal benchmark di mercato del SKU/qualità oltre soglia | segnalazione; VA calcolato al benchmark, non al prezzo dichiarato | `p2p_anti_wash` benchmark e soglia (P0-25) |
| Trasferimenti artificiali di ricchezza | flussi netti ripetuti a prezzi anomali tra le stesse controparti | segnalazione per revisione; nessun effetto automatico sui saldi | soglia cumulata per coppia |
| Manipolazione dell'XP | VA sospetto (righe precedenti), consegne a sé stessi tramite terzi | XP sospeso (non annullato) fino a verifica | — |
| Manipolazione del rating | ricavi P2P sospetti che gonfiano flussi operativi/DSCR o puntualità | flussi sospetti esclusi dal DSCR storico e prospettico finché verificati | — (decisione) |
| Manipolazione degli sblocchi | livello raggiunto con XP sospeso | sblocchi calcolati sul solo XP verificato | — |

Senza parametri approvati nulla è attivato; in M09-S01 nessun XP è assegnato.

## 8. Integrazione finanziaria

| Voce | Classificazione | Liquidità | PN | Rating / credito |
|---|---|---|---|---|
| Rata di ricerca | costo d'esercizio 5700 (deducibile nell'annata di pagamento) | uscita all'inizio di ogni annata di ricerca, solo da liquidità disponibile (non prenotata) | riduce | riduce il flusso operativo e quindi S (DSCR storico); nessuna finalità di credito: non finanziabile |
| Opex del centro | 5700 alla chiusura | uscita alla chiusura | riduce | come sopra |
| Capex del centro (non attivo) | immobilizzazione ammortizzabile (storico) | — | neutro all'acquisto | garanzia: non prevista (nessuna finalità) |
| Retrofit (non attivo) | capex della linea, ammortizzabile | — | neutro | nessuna rivalutazione; non è garanzia autonoma |
| Livelli di ricerca raggiunti | nessuna iscrizione (know-how non capitalizzato) | — | nessun effetto | nessun effetto su patrimonio prudenziale, cap o LTV |

Aggiramenti esclusi: la ricerca non passa dal credito (nessuna finalità, test); i livelli non entrano nell'attivo; il retrofit non rigenera la vita né rivaluta l'asset; nessuna SAL. Verificato: 5700 è classificato `op_purchases` nei flussi e `operatingCosts` nel DSCR (`simulation/v3522/finance.ts`).

## 9. DEC finanziarie ancora aperte

DEC-130…149 non approvate esplicitamente restano come in `docs/M08_S03_Decisioni_e_Discrepanze.md` §2; DEC-150…162 (sopra, DEC-153 rivista); DEC-163…171 (nuove). Discrepanze aperte: MIG-DISC-27…36.
