# M08-S02 — Credito fornitori e scadenze, piano dei finanziamenti, previsione di liquidità: correzioni, proposte, decisioni

Data: 2026-12-07 · Branch `migration-v3.5.22` · Balance/Master 3.5.22.9 (nessuna nuova versione: nessuna decisione normativa nuova approvata in questa tranche) · tranche M08-S02 autorizzata dal proprietario (OE-081, OE-088, OE-089). M08-S03 e M09 non avviati.

**Fonti:**
- Master §13 (Finanza, credito, Ledger);
- Balance `finance.*` e `packaging.commission`;
- Master v3.5.21 §16 (`references/calibration/Olive_Empire_Master_v3.5.21.md`, righe 1556–1660);
- rating legacy v1 (`packages/simulation/src/finance.ts`);
- Development Roadmap M08.

## 1. Competenza delle commissioni (correzione di DEC-124)

**Problema.** In M08-S01 la commissione era rilevata all'incasso. Con fattura in un'annata e incasso nella successiva, il costo cadeva nell'annata sbagliata.

**Scritture adottate.** Usano il piano dei conti esistente: 2300 è il codice legacy «Servizi maturati da pagare», con la stessa natura (servizio maturato e non regolato).

| Momento | Dare | Avere |
|---|---|---|
| Fatturazione (partenza) | 1100 Crediti clienti — lordo | 4200 Ricavi — lordo |
| | 5000 Costo del venduto | 1220 Prodotti finiti |
| | **5450 Commissioni commerciali di canale** | **2300 Commissioni di canale da regolare** |
| Incasso alla scadenza | 1000 Liquidità — netto | 1100 Crediti clienti — lordo |
| | **2300 Commissioni da regolare** | |

L'incasso estingue il credito e l'obbligazione senza un secondo costo. L'incasso netto previsto resta lordo − commissione.

**Alternative scartate:**
- **2000 Debiti fornitori:** la commissione entrerebbe nell'esposizione del credito fornitori (P0-13), ridurrebbe il credito commerciale disponibile e sarebbe pagabile a mano. Il canale invece la trattiene.
- **Rettifica di 1100 alla fatturazione:** estinguerebbe l'obbligazione alla fattura, non all'incasso, come invece è stato chiesto.

**Esempio verificato** (test `m08-s02`, «Competenza delle commissioni a cavallo d'annata»): ordine GDO da 650,00 €, fatturato a h160 dell'annata 1 e incassato nell'annata 2.

| | Annata 1 | Annata 2 |
|---|---:|---:|
| 4200 Ricavi | 650,00 | — |
| 5450 Commissioni | 9,75 | 0 (nessun secondo costo) |
| 2300 alla chiusura | 9,75 aperte | 0 dopo l'incasso |
| Cassa incassata | — | 640,25 |

**Crediti emessi prima della competenza (regime S01).** La commissione è registrata all'incasso su 5450 con l'aliquota dello snapshot. Il caso è verificato: 1.000 € al distributore, commissione 20,00 €, netto 980,00 €.

**Patrimonio prudenziale.** La commissione è già nel PN contabile tramite 2300, quindi la proposta non la deduce una seconda volta. La deduzione proposta in M08-S01 §4.2 è superata.

**Riconciliazione.** Nuovo controllo: 2300 = commissioni maturate sui crediti aperti.

## 2. Tre grandezze patrimoniali

**Definizione storica** (Master v3.5.21 §16): «Patrimonio prudenziale = liquidità + immobilizzazioni a valore prudenziale + crediti netti + scorte al minore costo/realizzo − passività; escludere brand teorico e ricavi futuri». Altri punti v3.5.21: headroom = max(0, ratingCap × E_prudenziale − impegnato); finanziamento «sul minore prezzo/valore prudenziale»; «nessun doppio vincolo o mutuo su bene già posseduto per liberare contante».

| Grandezza | Definizione | Stato |
|---|---|---|
| **Patrimonio netto contabile** | Attivo − tutte le passività, valori di libro (Master §13) | Operativo: base provvisoria del credito fornitori e del cap. Invariato |
| **Patrimonio prudenziale** | Proposta: vedi sotto | Calcolato ed esposto in OE-007 come «proposta, non operativo» |
| **Garanzie finanziabili** | Proposta: vedi §2.2 | Non operative: bloccate con motivo in OE-007 |

### 2.1 Patrimonio prudenziale (proposta conforme alla tua traccia e alla v3.5.21)

- **Liquidità:** valore nominale (1000). Le prenotazioni non sono passività, quindi non si deducono.
- **Crediti:** valore contabile netto (1100, 1110). Le commissioni sono già passività su 2300.
- **Scorte:** minore tra costo e valore netto di realizzo, *quando determinabile*. Il realizzo è determinabile solo per lotti impegnati su un contratto accettato: prezzo contrattuale × (1 − aliquota di canale). Altrimenti si usa il costo. Mai prezzi di vendita ipotetici o di mercato.
- **Immobilizzazioni:** valore contabile netto, senza rivalutazioni. Terreni al costo storico, senza valore da scarsità artificiale.
- **Concessione starter:** zero (già a zero nel ledger, non cedibile).
- **Passività:** dedotte integralmente (2000, 2100, 2200, 2300).
- **Haircut:** nessuno.

In formula: **PP = PN contabile − Σ max(0, costo dei lotti impegnati − realizzo contrattuale netto)**. Implementata in `prudentialEquityProposal`. Esempio: un lotto da 1.000 € impegnato a 900 € lordi verso la GDO ha realizzo 900 × 0,985 = 886,50 € e genera una svalutazione di 113,50 €.

### 2.2 Garanzie finanziabili (proposta)

Una garanzia è il **solo bene identificato oggetto dell'acquisto finanziato**, di proprietà dell'azienda, al minore tra prezzo e valore netto contabile × `finance.ltv` approvato. Non sono garanzie:
- scorte e crediti (Master: nessun credito su invenduto);
- concessione starter;
- migliorie su sedi in affitto (perse a fine locazione);
- beni già vincolati;
- beni già posseduti, se lo scopo è liberare contante (v3.5.21).

La vendita di un bene vincolato estingue il gravame (Master §13).

### 2.3 Rinnovo degli impianti arborei (proposta)

**Classificazione.** Finanziamento strumentale (`finance.ltv.grove_renewal` 0,60; `finance.duration_annate.grove_renewal` 3–8). Tasso del prodotto strumentale: BBB 4%.

**Garanzie effettivamente disponibili:**

| Caso | Bene vincolabile | Esempio (rinnovo da 20.000 €) |
|---|---|---|
| Uliveto su **terreno acquistato** | Solo il nuovo impianto (1510) al costo × 60%. Nessun nuovo mutuo sul terreno: il terreno non entra nella garanzia del rinnovo | Massimo 12.000 €; 5 annate al 4% → rata 2.695,53 € per annata; quota propria 8.000 € dalla liquidità propria |
| Uliveto su **concessione starter** | Nessuno: concessione non cedibile e impianto non separabile dal terreno concesso | Garanzia 0 € → non finanziabile; rinnovo a carico della liquidità propria |

**Stato.** L'erogazione resta bloccata: classificazione e garanzie attendono approvazione. Il preventivo OE-030 mostra la proposta; il servizio risponde `PRODUCT_UNDEFINED`.

## 3. P0-21 — Normalizzazione del rating: proposta numerica completa (NON ATTIVA)

**Già approvati (Balance):**
- pesi `finance.rating_weights` = [0,40 puntualità; 0,35 capacità di servizio; 0,25 patrimonio];
- soglie `finance.rating_scores` = AAA 95, AA 85, A 75, BBB 60, BB 45, B 30, CCC 0;
- partenza BBB, punteggio 65;
- `finance.rolling_annate` 4; `finance.grace_h` 24;
- `finance.severe_overdue_equity_fraction` 0,1; `finance.severe_duration_h` 168.

**Punteggio e classe:**
- Punteggio = 0,40·P + 0,35·S + 0,25·E, arrotondato al centesimo.
- La classe è la prima la cui soglia è ≤ punteggio.
- La variazione ordinaria è di al massimo una classe per annata rispetto alla precedente.
- Eccezioni → CCC: insolvenza grave oppure PN negativo.

**Codice.** Implementazione non attiva in `packages/simulation/src/v3522/finance.ts` (`punctualityScore`, `serviceCapacityScore`, `equityScore`, `proposedRating`, `RATING_PROPOSAL`). Nessuna chiamata dal gioco.

### 3.1 Puntualità (P)

- **Formula.** P = 100 × Σᵢ aᵢ·sᵢ / Σᵢ aᵢ, ponderata per importo.
  - aᵢ = importo dell'obbligazione i (rata, imposta, debito verso fornitore con scadenza).
  - Ritardo hᵢ = ore tra la scadenza e il pagamento, oppure fino alla valutazione se non pagata.
  - sᵢ = 1 se hᵢ ≤ 0; sᵢ = 1 − hᵢ/`grace_h` se 0 < hᵢ < `grace_h`; sᵢ = 0 se hᵢ ≥ `grace_h`.
- **Soglie e interpolazione.** Rampa lineare entro la grace; nessun altro coefficiente. In particolare **nessuna penalità fissa di 25 punti** per ritardo.
- **Limiti.** Minimo 0, massimo 100.
- **Denominatore nullo** (nessuna obbligazione scaduta nel periodo): P = 100, base «none».
- **Periodo di osservazione.** Obbligazioni scadute nelle ultime `rolling_annate` (4) annate chiuse più l'annata in corso.
- **Proporzionalità.** Il peso è l'importo: molti piccoli pagamenti in ritardo pesano poco. Esempio (profilo 4): 190 pagamenti da 100 € in tempo, 10 da 100 € in ritardo di 12 h, 5 da 10.000 € in tempo. P = 100 × (70.000 − 10 × 100 × 0,5) / 70.000 = **99,29**. Una penalità fissa di 25 per ritardo darebbe **0**.
- **Debiti scaduti e insolvenza.** Un'obbligazione oltre la grace e non pagata vale sᵢ = 0. Insolvenza grave = arretrato > 10% del PN positivo per 168 h (`severe_*`): classe CCC indipendentemente dal punteggio.
- **Esempi:**
  - una rata da 1.000 € non pagata, valutata 10 h dopo la scadenza: P = 58,33;
  - la stessa, pagata 30 h dopo la scadenza: P = 0.

### 3.2 Capacità di servizio del debito (S)

- **Formula.** DSCR = CFO / DS.
  - CFO = media del flusso di cassa operativo (rendiconto a metodo diretto, istantanee di chiusura) delle ultime annate chiuse, al massimo 4.
  - DS = servizio del debito dell'annata successiva: rate francesi (capitale + interessi) più interessi del fido sull'utilizzato.
- **Interpolazione.** Lineare sui punti del rating legacy v1, recuperati senza modifiche: (0,8; 0), (1,0; 25), (1,3; 60), (2,0; 85), (3,0; 100).
- **Limiti.** DSCR ≤ 0,8 → 0; ≥ 3 → 100.
- **Denominatore nullo** (DS = 0, nessun debito): S = 100, come nel legacy v1.
- **CFO nullo o negativo con debito:** S = 0.
- **Startup senza annate chiuse:** S non valutato; vale il punteggio di partenza.
- **Esempi:**
  - DSCR 1,3 → 60;
  - 2,67 → 95,0;
  - 1,2 → 48,33;
  - 0,7 → 0.

### 3.3 Patrimonio (E)

- **Formula.** r = patrimonio prudenziale / attivo. Fino all'approvazione del patrimonio prudenziale si usa il PN contabile.
- **Interpolazione.** Lineare sui punti (0; 0), (0,10; 25), (0,25; 50), (0,40; 75), (0,60; 100). Sono le bande del legacy v1 con il solo punto (0; 0) aggiunto: senza di esso un r di 0,01 varrebbe 25.
- **Limiti.** PN ≤ 0 → 0; r ≥ 0,6 → 100.
- **Denominatore nullo** (attivo ≤ 0): E = 0.
- **Periodo.** Istantanea di chiusura dell'annata.
- **Perdite.** Riducono il PN e quindi E, e il CFO e quindi S. Nessuna penalità separata.
- **Esempi:**
  - r 0,05 → 12,5;
  - 0,20 → 41,67;
  - 0,45 → 81,25;
  - 0,75 → 100.

### 3.4 Startup, frequenza, effetti, recupero

- **Startup.** Senza annate chiuse: punteggio 65 e classe BBB (Balance).
- **Frequenza.** Ricalcolo alla chiusura d'annata, sull'istantanea `fin_season_closings`.
- **Effetti.** La classe determina `rating_cap`, `rates` e `dscr` solo per i nuovi contratti; il tasso dei contratti esistenti resta fisso. CCC → nessun nuovo credito.
- **Recupero.** Al massimo una classe verso l'alto per annata. In ristrutturazione nessun nuovo credito.

### 3.5 Simulazione di sei profili

Generata da `npx tsx scripts/m08/rating-profiles.ts` e verificata in `tests/unit/m08-s02-finance.test.ts`.

| Profilo | Puntualità | DSCR | Capacità | PN/attivo | Patrimonio | Punteggio | Classe grezza | Classe assegnata | Motivo |
|---|---:|---:|---:|---:|---:|---:|---|---|---|
| 1. Startup senza debiti, nessuna annata chiusa | 100,00 | n.d. | 100,00 | 1,00 | 100,00 | 65,00 | BBB | BBB | startup |
| 2. Agricola sana con mutuo | 100,00 | 2,67 | 95,00 | 0,75 | 100,00 | 98,25 | AAA | A | limite di una classe (da BBB) |
| 3. Industriale a leva elevata | 100,00 | 1,20 | 48,33 | 0,20 | 41,67 | 67,33 | BBB | BBB | calcolata |
| 4. Commerciale: 200 piccoli pagamenti (10 in ritardo di 12 h) e 5 grandi in tempo | 99,29 | n.d. | 100,00 | 0,45 | 81,25 | 95,03 | AAA | A | limite di una classe (da BBB) |
| 5. Azienda in perdita, pagamenti regolari | 100,00 | −0,50 | 0,00 | 0,15 | 33,33 | 48,33 | BB | BB | calcolata |
| 6. Azienda insolvente (rata oltre la grace, PN negativo) | 20,00 | 0,10 | 0,00 | −0,05 | 0,00 | 8,00 | CCC | CCC | insolvenza grave |

## 4. M08-S02 implementata

| Funzionalità | Implementazione |
|---|---|
| Piano francese, tasso fisso | `amortizationPlan`: rata per annata dall'erogazione, ultima quota capitale che chiude il residuo. Esempio 70.000 € al 3,5% per 10 annate: rata 8.416,90 € (ultima 8.416,86 €), interessi della prima 2.450,00 € |
| Simulazione finanziamenti | Piano nel preventivo OE-030 |
| Quota propria da liquidità, pagamento al fornitore | Approvazione → impegno (`fin_loan_commitments`) e prenotazione della quota propria sulla sola liquidità propria. Al completamento: asset in dare, 1000 quota propria e 2100 capitale in avere. Nessuna liquidità libera, nessun SAL |
| Impegni bancari nel cap | Cap impegnato = capitale residuo + fido concesso + impegni approvati non erogati + ristrutturazioni. Il fido utilizzato non si somma di nuovo |
| Verifiche | LTV, durata ammessa ed entro la vita utile dell'asset, cap complessivo, quota propria. DSCR e collateral solo da approvazione |
| Scadenziario rate | Evento `LOAN_PAYMENT` a ogni scadenza (recupero offline). Senza liquidità: rata scaduta, un tentativo a fine grace, poi scaduta per M08-S03. Pagamento su richiesta. Nessuna mora |
| Rimborso anticipato | Residuo + rate scadute + interessi maturati pro rata (v3.5.21 §16.5) + penale `early_repayment_fee` (0); rate future annullate; idempotente |
| Previsione liquidità (OE-089) | Cassa disponibile + flussi contrattuali con data certa (crediti netti, debiti a scadenza, rate, imposte, canone o deposito all'apertura d'annata). Saldo progressivo, minimo, prima scopertura. Esclusi: merci invendute, incassi retail su richiesta, uscite già prenotate, costi d'annata non contrattuali |
| Fido disponibile | Concesso, utilizzato, disponibile e saturazione distinti (oggi 0: non concedibile) |
| Riconciliazione credito fornitori (OE-081) | 2000 = sottoregistro; credito impegnato non fatturato; debiti aperti e scaduti |
| Fiscalità | Vedi §5 |
| Riconciliazione ledger | 14 controlli: in più 2300 commissioni, 2100 finanziamenti e quota propria, 2200 imposte |

**Erogazione bloccata.** `creditRulesApproval()` non rilascia approvazioni e `POST /finance/loans` e `/finance/revolving` rispondono `ACTION_BLOCKED`. Nei test e nella prova browser i finanziamenti nascono da un'approvazione `test_fixture` dichiarata, non raggiungibile dalle API. Nessun acquisto reale del gioco è ancora collegato all'erogazione: lo sarà quando le regole saranno approvate.

## 5. Fiscalità

**Parametri normativi già vigenti:** 25%; perdite riportabili per 5 annate; pagamento entro 24 h reali; nessuna IVA.

**Implementazione:**
- **Imponibile.** Alla chiusura d'annata, prima dell'istantanea: imponibile = risultato ante imposte dell'annata (variazione dei conti economici escluso 5900 rispetto all'istantanea precedente) − perdite riportabili, FIFO, delle 5 annate precedenti.
- **Registrazione.** Imposta 25% su 5900 / 2200; evento `TAX_PAYMENT` a chiusura + 24 h, cioè nella nuova annata. Senza liquidità il debito resta scaduto (insolvenza in M08-S03).
- **Non retroattività.** Regime per mondo (`fin_tax_regime`): i mondi esistenti sono tassati dalla prima annata non chiusa, i nuovi dall'annata 1. Nessuna annata chiusa viene rivalutata o riscritta.
- **Base mancante.** Movimenti anteriori all'annata e nessuna istantanea precedente: stato `baseline_missing`, nessuna imposta inventata.
- **Esempio verificato** (test): perdita di 30.000 € nell'annata 4, poi utile di 100.000 € nell'annata 7. Imponibile 70.000 €, imposta 17.500 € nell'annata 7, pagata dopo 24 h. Spostando il regime in avanti nessuna annata viene valutata.

### 5.1 Simulazioni economiche ante e post imposte

Rigenerate con lo stesso seed (`tests/integration/m03-simulation-5-annate.test.ts`, `m04-simulation-filiera.test.ts`).

| Simulazione | Annate | Risultato ante imposte (somma aziende) | Imposte | Perdite fiscali riportate | Variazione dei documenti |
|---|---|---|---:|---|---|
| M03 — 5 annate, 4 aziende agricole | 1 / 2 / 3 / 4 / 5 | −118.270,04 / −110.365,41 / −126.552,89 / −82.077,90 / −91.172,63 € | 0 | 528.438,87 € | nessuna (documenti identici) |
| M04 — filiera, 4 aziende | 1–4 | −136.229,91 € complessivi | 0 | 136.229,91 € | nessuna (documenti identici) |

**Lettura.** Nelle simulazioni esistenti nessuna azienda chiude un'annata in utile, quindi l'attivazione fiscale non cambia cassa né PN. Le perdite restano riportabili per 5 annate e ridurranno le imposte future. L'effetto del 25% compare solo con annate in utile, come nell'esempio verificato del §5.

## 6. Nuove decisioni (da approvare)

- **DEC-140.** Commissioni per competenza: 5450 / 2300 alla fatturazione; incasso 1000 + 2300 / 1100. Crediti anteriori in regime S01. 2300 è il codice legacy «Servizi maturati da pagare».
- **DEC-141.** Nuovo conto 5750 «Oneri finanziari»: il codice legacy 5700 è R&D nel piano 3.5.22. Il pagamento degli interessi è classificato nei flussi di finanziamento.
- **DEC-142.** Modello del finanziamento:
  - l'impegno approvato occupa il cap;
  - la quota propria è prenotata sulla liquidità propria;
  - l'erogazione è diretta al fornitore al completamento;
  - le rate scadono a ogni annata reale dall'erogazione;
  - l'ultima rata chiude l'arrotondamento.
- **DEC-143.** Rata non pagabile: scaduta, un solo tentativo automatico a fine `grace_h`, poi scaduta per M08-S03; pagamento su richiesta; nessuna mora, penalità o nuova scadenza.
- **DEC-144.** Rimborso anticipato = residuo + rate scadute + interessi maturati pro rata dall'ultima scadenza (v3.5.21 §16.5) + penale da parametro (0); rate future annullate.
- **DEC-145.** L'approvazione del credito richiede un oggetto di approvazione. Le regole reali non ne rilasciano (API bloccate). Le approvazioni `test_fixture` sono confinate a test e fixture e2e dichiarate.
- **DEC-146.** Imposte alla chiusura prima dell'istantanea:
  - riporto delle perdite FIFO su 5 annate;
  - pagamento a +24 h;
  - debito scaduto se manca liquidità;
  - regime per mondo dalla prima annata non chiusa;
  - stato `baseline_missing`.
- **DEC-147.** Composizione della previsione OE-089, come nel §4: incassi retail esposti a parte, uscite prenotate già dedotte, canone e deposito all'apertura d'annata inclusi.
- **DEC-148.** Patrimonio prudenziale proposto (v3.5.21) calcolato ed esposto come non operativo; realizzo solo da contratti accettati. Nella pagina fornitori la base del massimale è indicata come «PN contabile, base provvisoria».
- **DEC-149.** Rinnovo dell'impianto arboreo proposto come strumentale, con garanzia il solo nuovo impianto su terreno acquistato; su concessione starter garanzia nulla. Erogazione bloccata.
