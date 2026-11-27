# v3.5.3 consolidato — stato di implementazione (27/11/2026)

Specifica prevalente: `Olive_Empire_v3.5.3_Aggiornamento_Consolidato.md` (copia in questa cartella), che sostituisce l'Addendum Audit Parte 1.
Base per le regole non modificate: v3.5.2 e manuale v1.2. Catalogo `2.21.0`, configurazione `3.5.3-c3`, migrazione `0025`, nessun reset.
Audit del repository, conflitti e roadmap C1–C8: `AUDIT_CONSOLIDATO.md`.

## Regole e parametri

- **R**: vincoli nel motore e nei servizi.
- **B**: centralizzati in `packages/balance/src/v353.ts` e nel catalogo `v1.ts`, versionati, nell'hash del catalogo. Ritararli non richiede codice.
- **I**: scelte implementative dichiarate nei commenti del codice e qui sotto.

## C1 — catalogo a 12 cultivar (completata)

| § | Contenuto | Test |
|---|---|---|
| 8 R | 12 cultivar attive (Nocellara, Bella di Cerignola, Coratina, Leccino; Picual, Arbequina, Hojiblanca, Manzanilla; Koroneiki, Tsounati, Kalamon, Chalkidiki), 20 combinazioni. Chemlali, Biancolilla e Lecciana legacy: nessun impianto, vivaio, agricoltore NPC, dotazione o commessa nuovi, nessun relabel. Mensa solo tradizionale, I/S solo olio | A24, A27 (motore e DB) |
| 8 B | Rese, resa olio, prezzi fresco ed EVO Q90, vivaio ×, frazione e fattore mensa, costi colturali per cultivar e impianto, Q potenziali: dalla fixture CSV | A37 |
| 8 B | Quote di domanda w = ln(1+q)·k (Italia × 1,30), normalizzate per settore, somma 1 | A37 (confronto con il CSV a 12 decimali) |
| 8 B | Curve d'età lineari tra i nodi (tradizionale fino al 95% a 100 anni), uguali per tutte le cultivar | A26 |
| 8.2 | TIR/VAN/payback/capitale circolante: porting del modello Python con input dalla configurazione; 1.782 righe identiche alla fixture | A34 |
| 11 | Nuove regioni Italia centrale, Catalogna, Creta, Macedonia greca (aperte anche nei mondi esistenti all'aggiornamento); Tunisia solo legacy | A69 |
| Titolare | Il giocatore sceglie la cultivar; la sede va in una regione dove è predominante (Arbequina: Catalogna o Alentejo; Koroneiki: Peloponneso o Creta). Ogni regione ha un hub; distanza di gioco deterministica fra hub (ortodromica × 1,25) | test di partenza (motore e DB) |
| 14.2 | Zone DOP di gioco per cultivar e prodotti ammessi (solo configurazione; regole DOP in C6) | — |
| 20 | Migrazione: lotti storici con ID, valore, Q, attributi e cultivar invariati; nuove cultivar con nuovi ID; ledger riconciliato | A69 (DB) |

Interfacce: onboarding per cultivar raggruppate per paese, con la regione di sede; tutorial A01 con il catalogo cultivar × impianti dal catalogo versionato.
Asset: nessuna immagine rigenerata; 6 cultivar nuove × 4 fasce d'età da produrre (UL09–UL14), dettaglio in `docs/assets/ASSET_CULTIVAR_v353.md`.

### Scelte implementative C1 (I)

- Il «frutto g» del catalogo è trattato come peso medio e convertito nella mediana della lognormale usata dal motore (mediana = media / e^(σ²/2)).
- Sensibilità ai patogeni e tolleranza alla siccità delle sei nuove cultivar: valori neutri (1,00 e 0,15) finché non vengono parametrizzati, senza ereditare quelli di varietà eliminate.
- Il benchmark TIR include l'irrigazione (3.500 €/ha) in ogni nuovo impianto, come il modello Python allegato; è configurabile (`tirModel.irrigationInCapex`).

## C2 — mondo permanente (completata)

| § | Contenuto | Test |
|---|---|---|
| 1 R | Superficie fisica finita per regione (B ≈ 3,9 mln ha; Sicilia 177.000): NPC e giocatori condividono la stessa riserva; acquisto di terreno e uliveto = trasferimento dalla riserva NPC con allocazione atomica; nessuna superficie creata, nessun cap individuale | A39 (DB, acquisti concorrenti) |
| 1 R | Nessun limite di giocatori: nessun blocco oltre 1.000 aziende, nessuna generazione automatica di ettari | A40 (DB, 1.002 aziende) |
| 1 R | Reti personali esclusive e persistenti: 12 agricoltori iniziali propri nella regione della sede (B 10–20), dalla superficie della regione; nessuno vede o convoca agricoltori di altri; nessun limite al numero; ricerca fornitori a pagamento (B € 1.000 per 4 nominativi) nelle regioni della sede o degli stabilimenti; lasciare un agricoltore lo fa uscire dalla rete (non passa ad altri) | A01 (motore e DB) |
| 1 R | Migrazione senza reset: un agricoltore nella rosa di più aziende va alla prima che l'ha inserito; le convocazioni già fatte restano valide; chi lo perde riceve agricoltori propri | A01 migrazione (DB) |
| 1.1 R/B | Mercato strutturale indipendente dai giocatori: 2,25 mld L e 900.000 t finite ripartite per cultivar; fabbisogno fresco a ritroso con le rese, scarti mensa usati una sola volta (identico alla fixture CSV) | A38 |
| 1.1 I | Controller NPC per segmento: target = fabbisogno − offerta player (media 4 annate) − scorte; correzione massima 25% del fabbisogno per annata; mai sotto zero; capacità +15% separata; stato salvato all'apertura d'annata (`market_segments`, idempotente) | A02, A35, A36 (motore e DB) |
| 1.1 B | Fattore di mercato (D/O)^0,65 con clamp 0,45–2,5 e salvaguardie per zero; **dietro feature flag** (`structuralMarket.enabled = false`) | A35, A36 |
| 1.1 | Osservatorio Base (Mercato → Osservatorio): fabbisogno, giocatori ora e prossima annata, NPC, capacità, saturazione, fattore di mercato per cultivar; superficie per regione | DB |

Interfacce: schermata Osservatorio; Agricoltori con la rete esclusiva e «Cerca agricoltori»; tutorial e guida con il nuovo testo.

### Ancora attivo e da sostituire quando si accende il flag

Il mercato agricolo, le commesse NPC e i budget di domanda restano quelli del catalogo v3.0 scalati per giocatori attivi
(`N_effective`, `MARKET_SCALE`, riferimenti per 1.000 attivi). Il consolidato chiede di rimuoverli; lo farò accendendo i prezzi
per segmento, dopo la taratura, perché cambiano i ricavi di tutte le aziende. Nel controller le scorte utilizzabili valgono 0
finché le scorte commerciabili non sono tracciate per cultivar. I target di gioco (per 1.000 player) dell'addendum Parte 1 sono
stati eliminati.

## C3 — logistica e trasporti (completata)

| § | Contenuto | Test |
|---|---|---|
| 13 R | Tipo di spedizione deciso dal server, mai dal giocatore: `internal_local` (merce propria nella zona dello stabilimento: gratuita, 1 minuto), `farm_direct` (olive fresche entro 200 km: €/kg e minuti della tabella agricola), `commercial` (tutto il resto e il fresco oltre 200 km: pallet interi × €/pallet, tempo della fascia) | A41 (motore e DB) |
| 13 R | Trasferimento delle olive dai cassoni allo stabilimento: costo e tempo reali (arrivo al minuto, nessun arrotondamento ai tick da 20 minuti); lo spazio di destinazione è riservato dalla partenza; la qualità continua a calare in viaggio senza malus aggiuntivi | A41 |
| 13 R | Mercato secondario: trasporto a carico di chi compra, pallet × prezzo alla distanza di gioco fra le zone; la merce passa subito al compratore con stato «in viaggio» (non si vende né si lavora, occupa il silos o il magazzino), arriva con un evento al minuto e si unisce al lotto del silos | A42, A45 (commerce + C3) |
| 13 B | Prezzo per pallet interpolato ai nodi (15 € fino a 50 km … 150 € a 2.500 km, 200 € oltre), minuti per fascia, capacità per formato (IBC 1.000 l, bottiglie 600 l, latte 800 l, vasetti 480/600 kg, secchielli 500/600 kg, fusti rossi 600 kg, cassoni 480 kg, packaging vuoto 1.200 pezzi, cartoni 500), pallet intero minimo B2B, refrigerato +30% (solo motore) | A43 |
| 13 R | Portale fornitori del packaging: locale +15%, regionale listino, nazionale −5%, produttore −10%, internazionale −15%; sconto volume una sola volta; per ogni fornitore merce, sconto, pallet, trasporto, consegnato, unitario, ETA, ordinati per costo consegnato; costo storico = merce + trasporto (nessun doppio addebito in COGS); merce in viaggio fino all'ETA | A44 |
| 13 R | Commesse NPC: il venditore non paga più il trasporto (a carico del cliente); la stima mostra il trasporto del cliente come informazione | commerce |
| 13 R | Conferimenti degli agricoltori: il trasporto `farm_direct` è a carico dell'acquirente industriale (non del coltivatore), pagato alla partenza e capitalizzato nel lotto, separato da prezzo e credito delle olive; arrivo dopo i minuti della fascia | farmers-v351 T29 |
| 13 R/B | Autocarro proprio (farm equipment `truck`, € 65.000, 24 pallet): 50% della tariffa conto terzi sui pallet trasportati; occupato per andata e ritorno; se manca, è occupato o non basta, il conto terzi solo con autorizzazione esplicita (`allowOverflow`); nessuna capacità duplicata | A46 (motore e DB) |
| 13 I | Arrivo idempotente (`shipments`, evento `SHIPMENT_ARRIVAL` con chiave unica): riavvio o doppia consegna dell'evento non duplicano la merce | A45 |

Interfacce: Industria → acquisto packaging con scelta del fornitore e riepilogo (merce, sconto, pallet, trasporto, consegnato, ETA);
dialogo di avvio con il preventivo di trasporto e la scelta del vettore (autocarro proprio, conto terzi per l'eccedenza); Magazzino → «In viaggio».
Tutorial D01 aggiornato (tempi di consegna dai parametri). API: `GET /suppliers/packaging/quotes`, `GET /shipments`, `inTransit` nell'inventario.

### Scelte implementative C3 (I) e limiti

- La distanza di gioco è fra gli hub regionali: due punti della stessa regione distano 0 km. Per un agricoltore esterno nella stessa
  zona si applica la prima fascia agricola (fino a 10 km, € 0,005/kg, 2 minuti), non la gratuità del terreno proprio.
- I trasferimenti interni restano a peso (kg): il trasferimento di confezionati fra stabilimenti propri non è ancora esposto.
- Concimi e fitofarmaci non hanno scorte (si addebitano nella lavorazione): il portale fornitori vale per ora per il packaging.
- Il costo dell'autocarro proprio è il 50% del conto terzi; la manutenzione §9 si applica come agli altri mezzi agricoli. Il payback
  dell'autocarro non è ancora simulato (A70).
- Refrigerato +30% disponibile nel motore, non ancora selezionabile (servono le celle frigo, C4).
- Export extra-continentale non abilitato (nessun preventivo separato).

## C4 — blend, ciclo di vita delle macchine e usato (parziale, chiusa per la v3.5.5)

La v3.5.5 §6.6 conferma con gli stessi valori la condizione C, la vita W e l'usato: il lavoro è stato chiuso qui e verrà riusato
sulle linee `LINE:*` della v3.5.5. Catalogo `2.22.0`, configurazione `3.5.3-c4`, migrazione `0026`.

| Punto | Regola | Test |
|---|---|---|
| 3 R | Blend di oli sfusi dei propri silos dello stesso stabilimento e della stessa classe: Q e composizione per cultivar/annata ponderate per volume, costo = somma dei valori, nessun bonus né perdita, lineage, origine più bassa; anteprima senza effetti | A08, A09 (`v353-c4`) |
| 9 R/B | Usura per ora di lavoro = punti per annata della categoria ÷ 60 h; W in tonnellate lavorate (frantoio), ore (altre linee) o annate (contenitori, mezzi); effetti C × W su capacità, sovracosto, fermo sotto 20% C o oltre 120% W, malus Q strutturale solo sull'estrazione | A28, A29 (`v353-lifecycle`, `machines`, `farm-equipment`) |
| 9 R | Un solo intervento: ripristino a C 100 in 2 h, costo proporzionale ai punti mancanti, W invariato; i codici v2.1 (leggera…rigenerazione) sono accettati e mappati sul ripristino; niente guasti casuali | A30 |
| 9 R/B | Vendita: ritiro NPC all'80% del valore d'usato (curva W × C × 0,99^età), plus/minusvalenza sul valore contabile (conti 4950/5950); l'offerta conserva seriale, C, W, ore e data d'origine; il rivenditore rivende al valore pieno (vendi-ricompra costa sempre) | A31 (`v353-c4`) |
| 4 B | Ritenzione dell'olio: silos ordinario 0,90/168 h, climatizzato 0,95, fusti/IBC 0,85 | commerce |
| 5 R | Linee in parallelo con macchina condivisa: la capacità usata da altre lavorazioni si sottrae (A30 parallelismo) | industry |

Limiti dichiarati: nessuna interfaccia ancora per blend, vendita e usato (solo API: `POST /api/v1/blends[/preview]`,
`GET/POST /api/v1/machines/:id/sale-quote|sell`, `GET /api/v1/used-machines`, `POST /api/v1/used-machines/:id/buy`); vita commerciale delle
olive da mensa e celle frigo (A10, A11) e più sedi (A55) non fatti: passano alla v3.5.5 (D3–D4). 350 test verdi.

## Già verificati e confermati dal consolidato

A05, A06 (fresco), A07, A33 (coda di molitura), A12, A13, A17, A18 (banca), A19, A20 (incassi), A25 (mercato terreni), A32 (traguardi).

## Motore puro pronto, integrazione da fare

Vita commerciale e ritenzione (A10, A11), mutui finalizzati (A14–A16), fiere, controproposte,
domanda residua, fattibilità, gare (A03, A04, A21–A23): funzioni in `packages/simulation/src/v353.ts`,
testate, non ancora collegate a database e interfaccia (milestone C4–C5).

## Da fare (roadmap C4–C8)

BIO/DOP e scarti
(A47–A53), operazioni massive e più sedi (A54, A55), eventi e marketing varietale (A56, A57), consorzi (A58–A65), Premium (A66–A68),
simulazione integrata (A70).

## Punti per il titolare

1. **Uliveti legacy già posseduti** (Chemlali, Biancolilla, Lecciana): restano produttivi e liquidabili; la transizione è da concordare (§20).
2. **Tunisia**: non si apre più ai nuovi giocatori e ai nuovi mondi; chi vi ha già asset li conserva.
3. **Vivaio contro adulto**: a 20 annate la Nocellara adulta (30,1%) supera il miglior vivaio (29,4%), e così Cerignola e Chalkidiki adulte di
   pochi decimi. Il consolidato lo ammette («non necessariamente ogni età ha TIR superiore ad adulto»), ma la verifica con rischio sanitario e
   costi effettivi resta da fare prima del freeze.
4. **Arbequina e Koroneiki in tradizionale** hanno TIR bassi (8,5% e 13,6%, VAN negativo): coerente col modello, rendono solo in
   superintensivo.
