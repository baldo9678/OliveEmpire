# v3.5.3 consolidato — stato di implementazione (27/11/2026)

Specifica prevalente: `Olive_Empire_v3.5.3_Aggiornamento_Consolidato.md` (copia in questa cartella), che sostituisce l'Addendum Audit Parte 1.
Base per le regole non modificate: v3.5.2 e manuale v1.2. Catalogo `2.21.0`, configurazione `3.5.3-c2`, migrazione `0024`, nessun reset.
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

## Già verificati e confermati dal consolidato

A05, A06 (fresco), A07, A33 (coda di molitura), A12, A13, A17, A18 (banca), A19, A20 (incassi), A25 (mercato terreni), A32 (traguardi).

## Motore puro pronto, integrazione da fare

Blend e prezzo per composizione (A08, A09), vita commerciale e ritenzione (A10, A11), mutui finalizzati (A14–A16), fiere, controproposte,
domanda residua, fattibilità, gare (A03, A04, A21–A23), manutenzione C/W e usato (A28–A31): funzioni in `packages/simulation/src/v353.ts`,
testate, non ancora collegate a database e interfaccia (milestone C4–C5).

## Da fare (roadmap C2–C8)

Logistica §13 (A41–A46), BIO/DOP e scarti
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
