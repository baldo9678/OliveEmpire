# M07-S01 — Decisioni, proposte e riconciliazione commerciale (2026-12-02)

Balance/Master 3.5.22.7, che recepisce solo le decisioni autorizzate su aste e debiti; nessun valore del registro è cambiato. P0-09, P0-12, P0-14, P0-15, P0-16, P0-17, P0-21, P0-22 e P0-25 restano aperti.

## 1. Decisioni M06 recepite

| Decisione del proprietario | Attuazione |
|---|---|
| Commissione d'asta a carico dell'acquirente, capitalizzata | Già attiva (DEC-096); ora nel Master §11 |
| Conti 4950 Plusvalenze e 5950 Minusvalenze; 5600 solo ammortamenti | Piano dei conti aggiornato; migrazione 0045 aggiunge i conti alle aziende 3.5.22 esistenti; il trasferimento d'asta registra la differenza su 4950 o 5950. Test: 5600 = 0 dopo la vendita |
| Ammortamento dei mezzi acquistati in asta sulla vita residua | Già attivo (DEC-098) |
| Immobili ripartiti tra terreno e fabbricato sui valori contabili, basi nulle segnalate | Con base nulla: costo al fabbricato, avviso nell'esito d'asta ed evento `AUCTION_ZERO_BASIS` all'acquirente |
| Concessione starter non cedibile | OE-024 mostra «non cedibile, vendibile o messa all'asta»; nessun percorso di cessione |
| Terreni acquistati cedibili dopo regole di subentro | Ancora bloccati; procedura proposta nella sezione 2 |

## 2. Procedura per la cessione dei terreni (approvata il 2026-12-02, applicata in M07-S02 e 3.5.22.8: vedi `docs/M07_S02_Decisioni.md` §2)

Obiettivo: nessuna duplicazione del raccolto, nessuna rigenerazione delle riserve biologiche, nessun azzeramento di età o stato agronomico.

1. **Momento.** La cessione si chiude solo a stagione agronomica chiusa per l'appezzamento. Annata `closed` (`agri_plot_seasons.closed`): nessun passaggio autorizzato o in corso, nessuna tranche di raccolta aperta, nessun lotto fresco in campo.
   - Alternativa: cessione a stagione aperta con il raccolto pendente che resta al venditore fino alla chiusura (più complessa, sconsigliata).
2. **Stato agronomico trasferito, non ricreato.** Lo stato fisico dell'appezzamento passa invariato, senza reinizializzazioni: età (età d'acquisto e data originale), salute, acqua nel suolo, riserve biologiche, carico, impianto irriguo. Le righe di stagione già chiuse restano al venditore come storico.
3. **Raccolto.** La quantità già raccolta nell'annata resta al venditore. L'acquirente non può raccogliere nella stessa annata, perché `harvested_kg` e il calendario di raccolta sono legati all'annata e all'appezzamento, non all'azienda.
4. **Contatori territoriali.** Non si cancellano. Il contatore storico degli acquisti NPC resta invariato; la superficie controllata passa all'acquirente, sotto il suo limite aziendale e la saturazione del distretto, verificati all'offerta e alla chiusura come per gli immobili.
5. **Irrigazione.** Passa con l'appezzamento a valore netto contabile; il prezzo si ripartisce tra terreno (1500) e impianto (1510) sui valori contabili del venditore, come per gli immobili, segnalando le basi nulle.
6. **Contabilità.** Il venditore storna 1500, 1510 e il fondo; la differenza va su 4950 o 5950. L'acquirente iscrive il costo con la commissione terreni (`market.p2p_fee_land`, 2%) a suo carico.
7. **Test di accettazione.**
   - Somma dei kg raccolti nell'annata (venditore + acquirente) ≤ produzione dell'appezzamento.
   - Età e riserve uguali prima e dopo.
   - Nessuna nuova annata aperta dal trasferimento.

## 3. Sottoregistro dei debiti verso fornitori (approvato, implementato)

- **Struttura.** Tabella `v3522_supplier_payables` (migrazione 0045; il nome `supplier_payables` è già usato dal motore legacy). Per ogni obbligazione registra origine, importo iniziale e residuo, apertura, scadenza (solo credito commerciale), stato ed eventuale scaduto. I pagamenti sono in `v3522_supplier_payable_payments`.
- **Origini:**
  - `trade_credit` (credito commerciale, con scadenza);
  - `agri_maintenance`, `industry_maintenance`, `lease_rent` (debiti operativi, senza scadenza);
  - `backfill_unclassified` (saldi preesistenti recuperati dalla migrazione).
- **Riconciliazione.** Somma dei residui aperti = saldo del conto 2000, verificata nei test (`reconcilePayables`) e mostrata in OE-081.
- **Saldo.** Qualsiasi obbligazione si salda su richiesta (`POST /finance/supplier-payables/:id/pay`, idempotente), con liquidità libera sufficiente. Il canone pagato riduce anche `ind_leases.unpaid_eur`.
- **Esposizione e PN.** Esposizione = credito prenotato + credito commerciale utilizzato + debiti operativi. Il PN si calcola su tutte le passività. Nessuna nuova scadenza, interesse o penalità.

## 4. M07-S01 implementato

| Schermata | Funzione |
|---|---|
| OE-006 Commerciale | Bacino per distretto e tipo di cliente (`pool_per_district`) con fabbisogno annuo come intervallo tutti piccoli–tutti grandi (`client_needs`); canali e commissioni (`packaging.commission`); aree CRM, B2B e retail bloccate con motivo |
| OE-025 Catalogo commerciale | Referenze del registro (`packaging.allowed_channels_by_reference`, 172). Attivabili solo con prodotto reale libero in magazzino (lotti con `reference`). Prezzo per confezione libero e positivo; canali tra quelli ammessi; versione ottimistica contro modifiche concorrenti. Compatibilità per segmento Economy/Standard/Premium/Luxury (Q, reputazione, brand, EVO), con WTP mediano e probabilità d'acquisto (`oil.blend`). Per le olive: riferimento sfuso `mensa.reference_prices` |
| OE-026 Campagne marketing | Preventivo Social/Search: spesa = integrale del CPC marginale con saturazione; Search = 25% del Social; conversione × (floor + rep/100); bacino mai superato. Autorizzazione bloccata da P0-15 e dal CRM (S02): nessuna spesa senza effetti |

| ID | Tema | Scelta | Alternativa |
|---|---|---|---|
| DEC-102 | Reputazione | Non ancora tracciata per azienda: si usa `commercial.rep_initial` (50) fino al CRM | — |
| DEC-103 | Brand e awareness | 0 per tutti: nessun investimento possibile in S01. Premium (brand 30) e Luxury (65) non idonei | — |
| DEC-104 | Prodotto reale | Referenza attivabile solo con lotti confezionati liberi con quella referenza. La disattivazione è sempre ammessa. Il catalogo non riserva merce né registra vendite | Attivazione anche con sola capacità produttiva |
| DEC-105 | Domanda | Solo intervalli per tipo di cliente finché P0-15 è pendente; un solo bacino per distretto, condiviso e non moltiplicato | — |
| DEC-106 | Fattore geografico | `commercial.geo_factor` ha 5 valori senza denominazione: il giocatore sceglie il valore e il valore 1 è il riferimento iniziale. Livelli geografici da nominare (MIG-DISC-24) | — |
| DEC-107 | Commissione di canale | `channel_commission` del Master §9 = `packaging.commission` del Balance (stessa grandezza, nome diverso; HoReCa = `HoReCa_agent`). Da confermare (MIG-DISC-25) | — |

## 5. Proposte quantitative sui parametri sospesi (non applicate)

### P0-15 — Distribuzione delle taglie dei clienti

Calibrazione storica: la v3.5.21 (§12, riga 1187) ha solo i fabbisogni piccolo/medio/grande, identici a `client_needs`. Nessuna distribuzione storica.

Proposta: quota di clienti piccolo/medio/grande per tipo, con forma «molti piccoli, pochi grandi» tipica dei mercati B2B e una coda più spessa per GDO e private label.

| Tipo | Prospect per distretto | Quote piccolo/medio/grande | Olio atteso (L/annata) | Olive attese (kg/annata) |
|---|---:|---|---:|---:|
| Privato | 20.000 | 0,60/0,30/0,10 | 210.000 | 146.000 |
| Gastronomia | 150 | 0,50/0,35/0,15 | 62.250 | 113.250 |
| Ristorante | 300 | 0,50/0,35/0,15 | 142.500 | 111.000 |
| Bar | 200 | 0,50/0,35/0,15 | — | 37.000 |
| Hotel | 75 | 0,50/0,35/0,15 | 106.875 | 62.250 |
| Grossista | 30 | 0,40/0,40/0,20 | 1.260.000 | 960.000 |
| Distributore | 15 | 0,40/0,40/0,20 | 2.160.000 | 1.110.000 |
| GDO | 10 | 0,30/0,50/0,20 | 1.560.000 | 880.000 |
| Private label | 5 | 0,30/0,50/0,20 | 1.700.000 | 1.162.500 |
| **Totale per distretto** | | | **≈ 7,20 M L** | **≈ 4,58 M kg** |

**Verifica di scala.** 48 distretti × 7,2 M L ≈ 346 M L, cioè circa il 17% dello scenario macro storico (2,089 mld L). Una quota indirizzabile dai giocatori plausibile, non l'intero mercato.

**Assegnazione:** taglia estratta una volta per cliente con seed deterministico del mondo, persistente; nessuna riestrazione all'accesso. Varianti di sensibilità: Privato 0,70/0,25/0,05 e GDO 0,40/0,40/0,20.

### P0-16 — Finestra di aggregazione HoReCa sotto-pallet

Calibrazione storica (v3.5.21 §20.8a): anche aggregando olio e mensa, un cliente piccolo resta sotto i 480 kg di un pallet (gastronomia 291,6 kg, ristorante 237,4 kg, bar 50 kg, hotel 474,8 kg); il pallet misto non basta e non si gonfia la domanda.

Proposta: **24 h reali**. Allineata al passo di penalità `b2b_penalty` (dopo 24 h) e alla durata d'asta. Pari a circa 1/7 di annata (`season_real_h` 168). Durante la finestra si aggregano solo ordini compatibili (SKU, canale, territorio, qualità, contratto); a fine finestra:
- un pallet pieno parte;
- il residuo sotto pallet resta in attesa o scade senza penalità di rifiuto.

Varianti: 12 h (più ordini scaduti) o 48 h (meno scadenze, ritardi maggiori). Da validare con la simulazione M07-S02.

### P0-17 — Centro vendita su complesso in affitto

Calibrazione storica: nessuna; il Master v3.5.21 tratta l'affitto solo come complesso «stesso livello» senza combinazioni.

**Proposta A (consigliata):** consentito.
- Capex del centro iscritto tra i fabbricati e ammortizzato entro la durata residua dell'affitto.
- Alla disdetta il valore residuo è svalutato (5950), senza rimborso.
- Opex e capacità da `commercial.retail` come per le sedi di proprietà.

**Proposta B:** vietato fino alle regole di locazione di M08. Il retail è possibile solo su immobili di proprietà.

## 6. Dipendenze verificate

| P0 | Effetto su M07 |
|---|---|
| P0-09 (distanze) | **Tutte** le consegne B2B di confezionato sono bloccate, anche nello stesso distretto: il registro ha una tariffa locale solo per il fresco (`market.local_fresh_eur_kg`). Il centro vendita nella stessa sede non richiede trasporto (trasferimento interno). Decisione necessaria: consentire il ritiro dal magazzino a cura del cliente B2B nello stesso distretto, oppure attendere P0-09. **Decisione 2026-12-02: blocco mantenuto, nessun ritiro diretto temporaneo** |
| P0-12 (seed NPC) | Non blocca il catalogo né il retail. `R = prezzo/riferimento NPC` si può calcolare con `P_cons = C_ref/(1 − reference_margin − commissione)` senza l'offerta NPC. Blocca solo gli acquisti di olive NPC |
| P0-21 (rating) | Blocca lo score GDO e private label (`gdo_private_score_weights`, che include solidità e rating): contratti GDO e private label in S02/S04. HoReCa, grossisti e retail non dipendono dal rating |

## 7. Riconciliazione commerciale (proposta)

| Tema | Già stabilito dal Master | Decisione necessaria (proposta) |
|---|---|---|
| Incasso del centro vendita | Vendita passiva a tick anche offline; «incasso disponibile al click sul centro (credito già guadagnato, nessun secondo ricavo/XP)» (§10) | Ricavo e COGS a ogni tick di vendita, con avere 4200 e dare 1110 «Incassi retail da riscuotere». Il click trasferisce 1110 → 1000 senza nuovo ricavo. Nessuna scadenza del credito retail |
| Ricavo B2B | «Spedizione automatica quando ordine integralmente coperto»; conformità verificata al carico (§10) | Ricavo e COGS alla partenza, come il P2P (DEC-074), con fattura al cliente (1100 Crediti clienti) |
| Ricavo retail | Vendita a tick con prezzo per SKU | Al tick, come sopra; nessun ricavo per lo stock trasferito al centro |
| Commissioni di canale | `P_cons` include la commissione di canale; `packaging.commission` per canale | Commissione registrata alla partenza come costo diretto (5100) e sottratta dall'incasso netto; diretta 0% |
| Penalità | `b2b_penalty` a scaglioni (2% dopo 6 h, 5% dopo 24 h), `b2b_failure_penalty`; non sommare scaglioni per lo stesso evento (§10) | Penalità come riduzione del ricavo dell'ordine, sullo scaglione massimo raggiunto. Il fallimento sostituisce gli scaglioni e non si somma. Generata solo dal ritardo rispetto alla scadenza contrattuale; nessuna penalità per il rifiuto in accettazione |
| B2B fuori distretto | Logistica esternalizzata, distanza dalla matrice validata (§9) | Bloccate fino a P0-09; nel distretto: vedi sezione 6 (ritiro o attesa) |
| Crediti verso clienti e tempi di incasso | Non definiti nel Master 3.5.22; il rating B storico pesa i «pagamenti» | Proposta: incasso a scadenza per tipo di cliente (HoReCa 30 giorni simulati, GDO e private label 60, grossisti e distributori 45) espressa in ore reali, oppure incasso immediato fino a M08. Nuovi parametri: da approvare, non introdotti |

## 8. Basi per il confronto delle cinque strategie

Documento: `docs/M07_Strategie_Bilanciamento.md`. Script KPI: `scripts/m07/strategy-kpi.ts`.
