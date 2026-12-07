# M08-S03 — Attivazione del sistema bancario: decisioni recepite, interpretazioni e discrepanze

Data: 2026-12-07 · Branch `migration-v3.5.22` · Master e Balance 3.5.22.10 (3.5.22.9 archiviata in `docs/balance-history/`).

## 1. Approvazioni del proprietario recepite (3.5.22.10)

| Oggetto | Stato | Dove |
|---|---|---|
| P0-21 rating dinamico (RatingScore = 0,40·P + 0,35·S + 0,25·E; P ponderata per importo, ritardo `max(0, 1 − ritardo_h/24)`, scaduta non pagata 0; S dal DSCR storico 0,8→0 … 3,0→100; E patrimonio/attivo prudenziale 0→0 … 0,60→100; startup BBB 65; ±1 classe per annata; CCC per PN negativo o insolvenza grave; solo nuovi contratti) | **chiuso** | Balance `finance.rating_function_normalization` (pending rimosso), Master §13 |
| DSCR prospettico per ogni nuova richiesta (servizio esistente + nuovo contratto ≥ DSCR minimo di classe; nessun flusso ipotetico) | recepito | Master §13; `prospectiveDscr` |
| DEC-148 patrimonio prudenziale definitivo, base di rating, cap bancario e credito fornitori (P0-13) | **approvata** | Master §13 e §9; `credit.ts`, `supplier-credit.ts` |
| Garanzie limitate ai beni finanziati di proprietà | **approvata** | Master §13; `collateralCheck`, `fin_collateral` |
| DEC-149 rinnovo arboreo: finanziamento strumentale, solo terreno acquistato, garanzia il nuovo impianto | **approvata** | Balance `finance.purpose_product`, Master §13 |
| DEC-146 fiscalità | **confermata** | Master §13 |

Nessun altro coefficiente è cambiato: pesi, soglie, tassi, cap, LTV, durate, grace, intervallo e tasso del piano di rientro restano quelli della 3.5.22.9. Pending: 9.

## 2. Decisioni residue M08-S01/S02 (non approvate esplicitamente)

Restano **da approvare**: DEC-130, DEC-131 (parte «all'incasso» già superata da DEC-140), DEC-132, DEC-133, DEC-134, DEC-135 (per `grove_renewal` superata dalla 3.5.22.10), DEC-137, DEC-138, DEC-139, DEC-140, DEC-141, DEC-142, DEC-143, DEC-144, DEC-147.
Superate: DEC-136 (da DEC-146, ora confermata), DEC-145 (da DEC-161: approvazioni `test_fixture` eliminate).

## 3. Nuove decisioni M08-S03 (interpretazioni operative, da approvare)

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

## 4. Discrepanze normative aperte (nessuna operazione non normata attivata)

| ID | Oggetto | Stato |
|---|---|---|
| MIG-DISC-31 | Fido revolving: costi operativi ammessi al draw automatico, soglia di saturazione (`saturated_block_increase_annate`, `saturated_plan_annate` senza soglia di saturazione), maturazione degli interessi sull'utilizzo non definiti | Concessione e utilizzo bloccati; massimo concedibile consultabile (incluso il limite DSCR) |
| MIG-DISC-32 | Liquidazione: la soglia v3.5.21 (500.000 € per 168 h) è sostituita nella 3.5.22 dall'insolvenza grave senza procedura di liquidazione | Nessuna liquidazione; insolvenza grave = CCC e nessun nuovo credito; nessun game over |
| MIG-DISC-33 | Rientro di imposte e debiti fornitori scaduti non normato | Restano esigibili senza mora, interessi o nuove scadenze; pesano su puntualità e arretrato |
| MIG-DISC-34 | DSCR delle startup senza annate chiuse | Rifiuto motivato; procedura DEC-158 da approvare |
| MIG-DISC-35 | Vita utile in annate dei macchinari (vita in ore di lavoro) | Verifica limitata alla durata del prodotto |
| MIG-DISC-36 | Vendita contestuale all'estinzione del gravame (v3.5.21: saldo alla banca, eccedenza al venditore) non recepita nella 3.5.22 | Vendita bloccata fino all'estinzione |

Restano aperte MIG-DISC-27, 28, 29 e 30 (M07), non toccate.

## 5. Scritture contabili introdotte

- Erogazione al completamento dell'acquisto: Dr bene / Cr 1000 quota propria + Cr 2100 capitale (nessun SAL).
- Rata scaduta: Dr 5750 / Cr 2100 interessi (competenza); pagamento tardivo Dr 2100 / Cr 1000.
- Rimborso anticipato: Dr 2100 (residuo + interessi scaduti rilevati) + Dr 5750 (pro rata, interessi scaduti non rilevati, penale 0) / Cr 1000.
- Piano di rientro: nessuna scrittura.
- Riconciliazione: 2100 = capitale residuo dei finanziamenti attivi (piani di rientro inclusi) + interessi scaduti rilevati; quota propria prenotata = impegni; garanzie coerenti con finanziamenti e impegni.
