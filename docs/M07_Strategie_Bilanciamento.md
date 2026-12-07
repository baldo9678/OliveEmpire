# Basi per il confronto delle cinque strategie aziendali (M07, preparazione)

Data 2026-12-02. Nessun valore modificato per ottenere redditività:
- capitale iniziale 250.000 € (`land.starter_cash`), starter e registro 3.5.22.7 invariati;
- nessun intervento su prezzi, coefficienti produttivi o costi.

Il confronto sarà eseguibile quando i canali di vendita (M07-S02/S04) e i parametri sospesi lo consentiranno. Questo documento fissa metodo, metriche e condizioni.

## Strategie

| # | Strategia | Attività | Canali di uscita | Dipendenze aperte |
|---|---|---|---|---|
| 1 | Produttore agricolo | Starter e terreni acquistati, raccolta | Olive fresche P2P nel distretto (attivo); conferimento ad altri; olive NPC (P0-12) | P0-12 per la domanda NPC; P0-09 fuori distretto |
| 2 | Industriale | Sede, frantoio/linee, acquisto olive | Sfuso P2P (fusti e IBC); conto terzi | P0-09 (sfuso fuori distretto), P0-12 (olive NPC in ingresso) |
| 3 | Grossista B2B | Confezionato da propria produzione o P2P | Commesse B2B (M07-S02/S04) | P0-09 (consegne), P0-15, P0-16, P0-21 (GDO/private label) |
| 4 | Retail | Confezionato, centro vendita | Vendita diretta ed e-commerce (M07-S02/S04) | P0-15 (clienti), P0-17 se in affitto; nessun trasporto se il centro è nella stessa sede |
| 5 | Integrata | Terreni, trasformazione, confezionamento, commerciale | Tutti | Somma delle precedenti |

## Metodo

- **Mondo e calendario.** Mondo isolato per strategia, stesso seed e clima sintetico di test (P0-01 aperto), stesso distretto (IT-NOCELLARA-01), orizzonte 5 annate come la simulazione M03 (`docs/M03_Simulazione_5_Annate.*`).
- **Decisioni.** Script deterministico per strategia, solo con le azioni disponibili e le loro API reali. Nessuna fixture economica: niente capitale aggiunto, niente merce o domanda fittizie. I blocchi incontrati (P0, capacità, liquidità) vanno riportati come esito, non aggirati.
- **KPI per annata** (`scripts/m07/strategy-kpi.ts`, sola lettura sul ledger):
  - liquidità e PN contabile, con variazione rispetto ai 250.000 €;
  - risultato = ricavi (4000, 4100, 4200, 4900, 4950) − costi (5000, 5100, 5200, 5450, 5600, 5700, 5750, 5800, 5900, 5950) (M08-S02: commissioni per competenza, oneri finanziari, imposte);
  - ROE sul capitale iniziale;
  - indebitamento: fornitori per credito commerciale e debiti operativi, finanziari, tributari;
  - in seguito: margine di contribuzione per canale, CAC e ROAS break-even delle campagne (Master §10), rotazione delle scorte, saturazione delle linee.
- **Criteri di lettura** (dal Master v3.5.21 §1 e §20, non normativi):
  - nessun tetto artificiale;
  - la dimensione costa attraverso capex, gestione e domanda finita;
  - non presumere che tutto il prodotto sia venduto: l'invenduto resta a scorta al costo e decade;
  - i ricavi virtuali non contano.

## Domande per la calibrazione successiva

1. Con domanda finita (P0-15) e prezzi del registro, quale strategia recupera il capitale prima, e con quale rischio di liquidità (scarto tra acquisti a credito e incassi B2B)?
2. L'integrazione verticale produce un vantaggio solo dai margini lungo la filiera, o da effetti non voluti (doppi conteggi, costi non caricati)?
3. Retail: il vincolo di throughput e stock del centro (`commercial.retail`) limita più della domanda?
4. B2B: quanti clienti HoReCa piccoli restano non servibili a pallet (v3.5.21 §20.8a) con la finestra P0-16?

Le risposte orienteranno le proposte di bilanciamento al proprietario; nessun parametro sarà cambiato senza approvazione.
