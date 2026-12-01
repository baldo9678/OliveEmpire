# M06-S01 — Decisioni progettuali (interpretazioni, da approvare)

Data 2026-12-01 · Balance/Master 3.5.22.5. Nessun parametro introdotto. Le scelte sono isolate nel codice M06 (`packages/database/src/services/v3522/{market,freight}.ts`, migrazione 0042) e sono reversibili.

## Fasi separate del contratto P2P

1. **Creazione dell'offerta.** `createListing` riserva il lotto con la fonte `p2p_listing`. Prezzo libero, nessuna scadenza.
2. **Accettazione.** `acceptListing` esegue, con lock e idempotenza:
   - revalida il totale atteso;
   - trasferisce la riserva dall'offerta al contratto;
   - riserva la cassa del compratore e i posti di magazzino di destinazione;
   - congela lo snapshot del contratto.
3. **Esecuzione della vendita.** Evento MKT_CONTRACT_DEPART (priorità 138):
   - venditore: COGS e ricavo;
   - compratore: addebito della merce e del trasporto;
   - il lotto passa nell'ubicazione di transito.
4. **Trasporto.** Il lotto resta in transito per i minuti della tratta: non è utilizzabile né vendibile.
5. **Consegna.** Evento CONTRACT_DELIVERY (140): il lotto entra nella sede del compratore e la riserva dei posti diventa occupazione. Il fresco va nella coda di ricevimento dello stabilimento.
6. **Regolamento contabile.** Il pagamento è immediato alla partenza e nessun ricavo è riconosciuto prima di quel momento. La fee merce è 0 (`market.p2p_fee_goods`).
7. **Reso del contenitore.** L'obbligo nasce alla consegna, diventa attivo quando il contenitore viene svuotato e si esegue allo slot del giovedì alle 20:00 UTC (CONTAINER_RETURN).

## Decisioni

| ID | Tema | Scelta applicata | Alternativa |
|---|---|---|---|
| DEC-073 | Tratte eseguibili | Senza la matrice P0-09 è quotabile ed eseguibile solo il fresco nello stesso distretto (`market.local_fresh_eur_kg`, `local_fresh_delivery_min`). Ogni altra merce o tratta restituisce `PARAMETER_PENDING`. Nessuna distanza stimata | — |
| DEC-074 | Riconoscimento del ricavo | Ricavo e COGS alla partenza, incasso immediato (storico v3.5.21: «partenza ricavi/COGS, incasso immediato»). Conti 4000/4100/4200 per famiglia di merce; COGS 5000/1200 al valore contabile, residuo del contenitore ceduto incluso | Ricavo alla consegna |
| DEC-075 | Costi a carico | La fee merce, se mai diversa da 0, è a carico del venditore. Il trasporto è a carico del compratore e viene capitalizzato nel valore del lotto ricevuto | — |
| DEC-076 | Granularità dell'offerta | Un lotto per offerta e una sola offerta attiva per lotto. Unità minima di vendita: kg per il fresco, fusto o IBC intero per lo sfuso, pallet intero per il confezionato, unità per il packaging. Acquisto parziale per multipli dell'unità | Offerte multi-lotto |
| DEC-077 | Contenitori nella vendita | **Ceduto:** proprietà e valore residuo passano al compratore. **A rendere:** la proprietà resta al venditore, il contenitore è in custodia presso il compratore (`at_counterparty`) e l'obbligo nasce alla consegna in stato `awaiting_empty`. La sede d'origine è memorizzata in `home_location_id` | — |
| DEC-078 | Reso dei contenitori a rendere | Allo svuotamento l'obbligo passa a `scheduled` al primo giovedì 20:00 UTC successivo. Il trasporto di rientro è a carico del compratore tramite preventivo di tratta. Senza preventivo (P0-09) l'obbligo diventa `blocked`: niente trasporto gratuito né aggiramento | Reso a carico del proprietario |
| DEC-079 | Anti-wash in attesa di P0-25 | Bloccati l'auto-scambio e gli scambi tra aziende con un membro in comune. Nessuna soglia statistica inventata | Soglie della proposta P0-25 |
| DEC-080 | Validità del preventivo in attesa di P0-22 | Nessuna scadenza. Al commit il server ricalcola il totale e, se differisce da quello atteso, rifiuta con QUOTE_EXPIRED (vale anche per la modifica di prezzo con `expectedVersion`) | TTL della proposta P0-22 |
| DEC-081 | Perimetro UI di M06-S01 | OE-005, OE-023 e OE-024 in sola consultazione o con azioni dirette (preventivo, modifica prezzo, ritiro). Pubblicazione (OE-075) e conferma d'acquisto (OE-076) sono dialoghi di M06-S02: in UI sono azioni bloccate dichiarate, con API già operative e testate. Aste: sola eleggibilità (M06-S03) | — |
| DEC-082 | Trasporto nei test | `setFreightStubForTests` è attivo solo con `VITEST` e serve a esercitare contenitori e resi tra distretti nei test di integrazione. In produzione è inerte | — |
| DEC-083 | Mercato NPC | Nessuna offerta NPC finché P0-12 è pending. `npcEquilibriumPrice` (guardia, smoothing geometrico, offerta nulla → guardia superiore) è testato ma non collegato | — |

## Verifiche sulle decisioni M05 richieste

- **DEC-069 — integrata.** Gli obblighi di reso nascono dal contratto M06 con contenitore a rendere (DEC-077/078); test `m06-market-v3522` con stub di trasporto.
- **DEC-070 — verificata.**
  - Il limite del formato decorre dall'inizio del trattamento, non dal confezionamento.
  - Vale il limite più breve tra metodo e formato.
  - Il confezionamento non rinnova la scadenza e non la azzera.
  - Nuovo blocco FORMAT_EXPIRY se il formato scelto renderebbe il confezionato già scaduto all'uscita (`packaging.ts`). Test `m06-market` (unit).
- **DEC-071 — approvata e verificata.** Con 12 riempimenti di un contenitore da 150 €, la quota d'uso cumulata è 150 € e non supera mai il costo d'acquisto. La pulizia è addebitata solo quando eseguita, una volta per ciclo: pulizie addebitate = pulizie pagate (test `m06-market`, unit). La cessione con la merce trasferisce il residuo (DEC-077).
- **DEC-072 — testo integrale** (`docs/M05_Decisioni_Progettuali.md`): «Lavoro di confezionamento | Una linea per famiglia (la migliore attiva, IM o CF; CA: CF→ST in parallelo per tranche); coda persistente per linea; confezioni intere (il netto consumato è unità × netto, nessuna confezione parziale); distinta dal formato; posti pallet netti = finiti per lotto − posti liberati dal packaging consumato; fonte da inox, vasca matura o contenitore proprio della stessa sede; un contenitore svuotato diventa «vuoto sporco» | Alternativa: Linee multiple in parallelo».
- **MIG-DISC-23 — resta aperta.** M06 non introduce coefficienti per salamoia, capacità volumetriche o limiti di carico.
