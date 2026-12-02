# M06-S02/S03 — Decisioni, verifiche e proposte (2026-12-02)

Balance/Master 3.5.22.6. Nessun parametro nuovo, nessuna modifica al piano dei conti né alle fonti normative. Restano aperti P0-09, P0-12, P0-14, P0-22 e P0-25.

## 1. Credito fornitori: decisioni del proprietario recepite

DEC-084…092 sono confermate dal proprietario il 2026-12-02. Il patrimonio prudenziale resta provvisoriamente il PN contabile: la definizione definitiva è rinviata a M08. Sono confermati:
- massimale 20%;
- anticipo minimo per fasce;
- prenotazione atomica;
- saldo del mercoledì 00:00 UTC e saldo anticipato;
- punteggio fornitore 65;
- nessuna mora nella V1;
- blocco dei nuovi utilizzi con debiti scaduti;
- separazione dal fido bancario.

### Verifica: debiti da credito commerciale e altri debiti operativi

| Origine | Registrazione | Sottoregistro | Nell'esposizione | Nel PN |
|---|---|---|---|---|
| Ordini a credito (packaging, concimi e fitofarmaci) | Avere 2000 alla consegna | `supplier_credit_commitments` (una riga per ordine, stato, scadenza, saldo) | sì | sì |
| Manutenzione di mezzi e impianti irrigui non pagata a fine annata (`chargeAgriAssetsForSeason`) | Avere 2000 | nessuno: è il saldo residuo del 2000 meno gli impegni aperti | sì (DEC-085) | sì |

La verifica è automatizzata nel test `p0-13-supplier-credit-v3522`, caso «manutenzione non pagata»:
- nessun impegno di credito commerciale;
- il debito appare come «non legato a ordini a credito» in OE-081;
- concorre all'esposizione e riduce il PN;
- il ledger resta in pareggio.

**Limite rilevato.** I debiti operativi da manutenzione non hanno una scadenza né un saldo automatico. Restano aperti finché un modulo non li regola e, nel frattempo, riducono stabilmente il credito disponibile. Questo comportamento è preesistente a M06 (M03, DEC-031) e non viene cambiato senza approvazione.

**Proposta (non applicata): sottoregistro dei debiti verso fornitori**, senza toccare il piano dei conti. Il conto 2000 resta l'unico conto di mastro; ogni euro del 2000 ha una riga nella nuova tabella `supplier_payables`:

| Campo | Contenuto |
|---|---|
| `origin` | `trade_credit` (ordine a credito), `unpaid_maintenance`, in futuro altri debiti operativi |
| `source_type`, `source_id` | ordine, cespite e annata |
| `amount_eur`, `status`, `due_at`, `settled_at` | importo, stato, scadenza, saldo |

Funzionamento proposto:
- **Riconciliazione:** a ogni scrittura sul 2000, la somma dei debiti aperti per azienda deve essere uguale al saldo del conto. Un test lo verifica.
- **Esposizione:** OE-081 e il massimale leggono il sottoregistro e distinguono le esposizioni per origine.
- **Da decidere:**
  - se i debiti operativi debbano avere una scadenza e un saldo automatico, ad esempio lo stesso giorno di saldo della fascia;
  - se debbano bloccare nuovi utilizzi quando scaduti.
  Sono decisioni economiche: rinviate al proprietario o a M08.
- **Alternativa:** sottoconti di mastro 2010 «Debiti per credito commerciale» e 2020 «Altri debiti operativi». Richiede una modifica del piano dei conti, quindi un'approvazione esplicita.

Tutte le passività, commerciali e operative, concorrono già al PN e concorreranno alla valutazione finanziaria di M08, perché il PN si calcola su tutti i conti di passività.

## 2. M06-S02 — dialoghi P2P

| Schermata | Implementazione |
|---|---|
| OE-075 Pubblica inserzione | Dialogo sui lotti vendibili reali (`GET /market/p2p/sellable-lots`): unità minima, disponibile non riservato, qualità dal lotto. Anteprima del server (valore, commissione 0% da `market.p2p_fee_goods`) e conferma unica idempotente. La riserva fisica nasce alla pubblicazione |
| OE-076 Conferma acquisto parziale | Dialogo con quantità e sede, preventivo del server (merce, trasporto, totale, residuo) e conferma con revalidazione del totale (QUOTE_EXPIRED). Chiave stabile per intento |
| OE-099 Variante mobile | Lo stesso dialogo OE-076, responsive, verificato a 390×844 senza overflow orizzontale |
| OE-074 Acquisto olive NPC in campagna | Dialogo con conferma disabilitata e motivo P0-12. Nessuna disponibilità inventata. Dopo l'approvazione userà anticipo e credito fornitori (Master §9) |
| Modifica e cancellazione | Prezzo modificabile con versione attesa; ritiro del residuo con rilascio della riserva (M06-S01, invariati) |

## 3. M06-S03 — aste degli asset (Master §11)

**Funzionamento**
- **Pubblicazione:** prezzo di partenza del venditore; durata 24 h e rilancio minimo 1% fissati all'apertura da `market.auction_*`; commissione per tipo da `market.p2p_fee_*`.
- **Ritiro:** ammesso solo prima della prima offerta.
- **Offerte:**
  - la prima parte dal prezzo di partenza, le successive superano la migliore di almeno l'1%, arrotondate per eccesso al centesimo;
  - la migliore offerta vincola offerta più commissione;
  - quando viene superata, la liquidità è rilasciata nella stessa transazione;
  - i rilanci concorrenti sono serializzati sul lock dell'asta.
- **Chiusura (AUCTION_CLOSE):**
  - scheduler persistente, elaborata offline;
  - il miglior offerente acquisisce automaticamente;
  - senza offerte, esito «senza offerte»;
  - gravami non risolti alla chiusura (lavori, riserve, merci, vincoli dell'acquirente): asta nulla, liquidità rilasciata, asset al venditore.
- **Asset in asta:** un mezzo agricolo in asta non è utilizzabile in nuovi passaggi agricoli.
- **Antiabuso:** nessuna offerta sulla propria asta né tra aziende con membri in comune. Nessuna penalizzazione automatica per operazioni semplicemente anomale.

| ID | Tema | Scelta applicata | Alternativa |
|---|---|---|---|
| DEC-093 | Tipi trasferibili | Mezzi agricoli (restano nel loro distretto, nessun trasporto) e immobili di proprietà, non sede principale, senza impianti installati né merce, lavori, ordini o contenitori | — |
| DEC-094 | Impianti industriali (macchine, silos, inox) | Non vendibili all'asta: il trasferimento richiede trasporto e reinstallazione presso l'acquirente, senza matrice delle distanze (P0-09) né costi di installazione per asset usati. Motivo mostrato in OE-024 | Vendita dell'immobile con gli impianti in blocco |
| DEC-095 | Terreni | Non vendibili all'asta in questa tranche. Restano da decidere: subentro nella stagione agronomica aperta (raccolto pendente, passaggi, contatori di stagione), trasferimento dell'impianto irriguo, contatore territoriale storico. Concessione starter non cedibile fino a decisione | Cessione solo a stagione chiusa |
| DEC-096 | Commissione | A carico dell'acquirente (Master §11 la elenca tra i fondi da verificare lato acquirente), vincolata con l'offerta e capitalizzata nel costo dell'asset. Esce dal sistema: nessun incasso per il venditore | A carico del venditore, come le merci (DEC-075) |
| DEC-097 | Contabilità del venditore | Incasso dell'offerta; storno di costo e fondo ammortamento dell'asset. La differenza va nel conto 5600 come rettifica di valore, perché il piano dei conti non ha plus/minusvalenze | Conti dedicati: vedi la proposta sotto |
| DEC-098 | Base dell'acquirente | Mezzo agricolo: costo = offerta + commissione, ammortizzato sulla vita residua (vita − annate già caricate); data d'origine e numero di passaggi conservati. Immobile: costo ripartito tra terreno (1500) e fabbricato (1520) in proporzione ai valori netti di libro del venditore; il fabbricato riparte con fondo zero | Rivalutazione con perizia |
| DEC-099 | Vincoli dell'acquirente | Limite di sedi e livelli sbloccati verificati al rilancio e di nuovo alla chiusura. Una sede acquisita diventa sede principale se l'acquirente non ne ha una | — |
| DEC-100 | Rilancio sulla propria offerta | Il miglior offerente non può rilanciare su sé stesso | Sostituzione dell'offerta |
| DEC-101 | Anti-snipe | Nessun prolungamento: il Master lo prevede solo per le aste di commesse dei consorzi (§12) | — |

**Proposta contabile (non applicata).** Aggiungere al piano dei conti:
- 4950 «Plusvalenze da cessione di cespiti» (ricavo);
- 5950 «Minusvalenze da cessione di cespiti» (costo).

Con questi conti il 5600 resterebbe solo ammortamento e le cessioni non altererebbero i KPI di ammortamento né i ricavi operativi. Serve un'approvazione esplicita, perché modifica il piano dei conti. Il PN è identico in entrambe le soluzioni.

## 4. Integrazione con il credito fornitori

Il Master (§9) prevede il credito commerciale solo verso i fornitori NPC. Gli acquisti P2P e le aste restano pagati in liquidità e non usano il credito fornitori. L'unico acquisto M06 da fornitore NPC, le olive in campagna (OE-074), resta bloccato da P0-12. Quando sarà approvato userà la stessa prenotazione atomica di packaging e concimi.
