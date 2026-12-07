# P0-13 — Credito fornitori (approvato, Balance/Master 3.5.22.6)

Data 2026-12-02. Approvazione del proprietario:

`credito_disponibile = max(0, 0.20 × max(patrimonio_prudenziale, 0) − esposizione_aperta)`

Recepita in `docs/Olive_Empire_Balance_v3.5.22.json` 3.5.22.6:
- chiave `market.supplier_credit_cap = {prudential_equity_fraction: 0.2}`;
- nota rimossa da `meta.pending_notes`: pending scende da 14 a 13;
- release notes aggiornate.

Il Master riporta la nota di revisione e il testo in §9. Gli snapshot 3.5.22.5 sono archiviati in `docs/balance-history/`:
- Balance: sha256 `d7da0bd3…`;
- Master: sha256 `155ae495…`.

Nessun altro valore è cambiato. Anticipi e giorni di saldo per punteggio (`market.supplier_credit`) e fido bancario (§13) sono invariati.

## Implementazione

| Parte | Dove |
|---|---|
| Funzioni pure (massimale, disponibile, ripartizione, fascia, scadenza) | `packages/simulation/src/v3522/supplier-credit.ts` |
| Impegni di credito (prenotato → debito → saldato) | migrazione `0043_v3522_supplier_credit.sql`, `packages/database/src/services/v3522/supplier-credit.ts` |
| Ordini a credito | packaging (`warehouse.ts`, OE-068) e concimi/fitofarmaci (`agri-assets.ts`, OE-052) |
| Saldo automatico | evento `INVOICE_DUE` (scheduler persistente, idempotente) |
| API | `GET /api/v1/finance/supplier-credit`, `POST /api/v1/finance/supplier-credit/:id/pay`; preventivi con `payment` |
| UI | OE-081 `/finanza/fornitori`; ripartizione nei preventivi OE-068 e OE-052 con link a OE-081 |

**Ciclo di un ordine a credito**
1. **Ordine:** sotto il lock della cassa dell'azienda si ricalcolano patrimonio ed esposizione, poi si prenota il credito (`reserved`). La parte in liquidità è prenotata come cassa. Se il credito è cambiato rispetto al preventivo, l'ordine viene rifiutato con QUOTE_EXPIRED.
2. **Consegna:** il costo pieno va a magazzino (1200). L'avere si divide tra cassa (1000) per l'anticipo e debiti verso fornitori (2000) per il credito. L'impegno passa a `payable` con la scadenza.
3. **Saldo:** alla scadenza (`due`) o in anticipo (`early`), con dare 2000 e avere 1000. Lo stato diventa `settled` e la disponibilità si ripristina.

## Requisiti → verifica

| Requisito | Verifica |
|---|---|
| Massimale condiviso tra i fornitori | Due ordini da fornitori diversi (regionale, locale) consumano lo stesso massimale: il secondo ottiene solo il residuo |
| Aggiornamento al variare del patrimonio | Perdita di prova da 250.000 a 50.000 → massimale 10.000; apporto di capitale → ricalcolo immediato |
| Riduzione all'impegno, ripristino al pagamento | Disponibile 50.000 − credito prenotato; dopo il saldo, alla scadenza o anticipato, torna a 50.000 |
| Prenotazione atomica | 4 ordini concorrenti da circa 20.000 € di credito ciascuno: credito concesso in totale esattamente 50.000, almeno uno a zero |
| Patrimonio nullo o negativo | Stato `blocked`, nuovi ordini solo in liquidità |
| Patrimonio sotto l'esposizione | Nuovi utilizzi bloccati; impegni esistenti invariati; nessun evento di rimborso programmato |
| Separato dal fido M08 | Nessun movimento sui debiti finanziari (2100); il fido resta «Non disponibile» nell'header |
| Passività verso fornitori | Conto 2000 alla consegna, saldato a 0 dopo il pagamento; ledger in pareggio |
| Idempotenza | Stessa chiave d'ordine → stesso ordine e un solo impegno; pagamento anticipato ripetuto → una sola scrittura; scadenza dopo un saldo anticipato → nessun secondo pagamento |

## Decisioni interpretative (da confermare)

| ID | Tema | Scelta applicata | Alternativa |
|---|---|---|---|
| DEC-084 | Patrimonio prudenziale | Il Master 3.5.22 non lo definisce come voce a sé. Si usa il PN contabile di §13: attività − fondi ammortamento − passività dal ledger, a valori di libro (costo storico, nessuna rivalutazione automatica). I criteri storici v3.5.21 non sono applicati perché non normativi: valore prudenziale delle immobilizzazioni, scorte al minore tra costo e realizzo, esclusione del brand | Definire criteri prudenziali aggiuntivi nel Master |
| DEC-085 | Esposizione aperta | Credito prenotato non fatturato più l'intero saldo del conto 2000. Include quindi anche debiti verso fornitori nati fuori dagli ordini a credito, come le manutenzioni non pagate per liquidità insufficiente (M03). OE-081 li mostra separatamente | Contare solo gli impegni di credito |
| DEC-086 | Uso del credito | Per default si paga l'anticipo minimo della fascia e il resto a credito fino al disponibile; oltre, in liquidità. Il giocatore può scegliere tutto in liquidità | Credito solo su richiesta esplicita |
| DEC-087 | Momento dell'anticipo | Come DEC-061: la liquidità dell'anticipo è prenotata all'ordine e pagata alla consegna; il credito diventa debito alla consegna | Anticipo pagato all'ordine |
| DEC-088 | Scadenza del saldo | Inizio del primo giorno di saldo della fascia strettamente successivo alla consegna, sul calendario del mondo (epoch lunedì 00:00 UTC). Nessuna ora introdotta: il Balance non definisce un'ora di saldo fornitori | Ora di saldo da approvare |
| DEC-089 | Punteggio fornitore | Fisso al valore iniziale `market.supplier_score_initial` (65 → anticipo 50%, saldo mercoledì): il Master non dà parametri per la sua evoluzione | Dinamica del punteggio da approvare |
| DEC-090 | Liquidità insufficiente alla scadenza | Il debito resta aperto e scaduto; si riprova al giorno di saldo successivo. Nessun interesse né penale. Nuovi utilizzi bloccati finché esistono debiti scaduti. Pagamento solo integrale, con la liquidità libera (non quella già prenotata) | Saldo parziale; integrazione con grace e piano rateale M08 |
| DEC-091 | Pagamento anticipato | Ammesso su richiesta (OE-081), idempotente, con liquidità libera sufficiente | — |
| DEC-092 | Mondi su snapshot 3.5.22.5 | Il massimale resta pending: pagamento solo in liquidità, stato «non presente nello snapshot del mondo» | Aggiornamento del mondo alla 3.5.22.6 su autorizzazione |

## Evidenze

Vedi `docs/test-evidence/2026-12-02_P0-13.md`.

## Aggiornamento 3.5.22.10 (M08-S03, 2026-12-07)

Definizione operativa approvata: `credito_fornitori_disponibile = max(0, 0,20 × max(patrimonio_prudenziale, 0) − esposizione_commerciale_aperta)`.
Il patrimonio prudenziale definitivo (DEC-148 approvata: liquidità nominale, crediti netti, scorte al minore tra costo e realizzo da contratti accettati, immobilizzazioni nette, concessione starter a zero, passività integralmente dedotte, nessun haircut; svalutazione prudenziale senza scritture) sostituisce il PN contabile come base. Con una diminuzione patrimoniale si bloccano i nuovi utilizzi oltre il massimale, senza rimborso anticipato automatico dei debiti esistenti. I mondi su snapshot anteriori alla 3.5.22.10 restano sul PN contabile. Prove: integr. m08-s03 (base del massimale = patrimonio prudenziale), p0-13-supplier-credit-v3522.
