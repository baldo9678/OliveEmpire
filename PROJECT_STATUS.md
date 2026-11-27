# Olive Empire — PROJECT_STATUS

Ultimo aggiornamento: 28/11/2026. Specifica: **v3.5.5 aggiornamento consolidato (prevalente sulle regole riscritte)** > v3.5.3 aggiornamento consolidato > v3.5.2 > v3.5.1 > aggiornamento v3.1 (olive da mensa) > catalogo prezzi v3.0 > aggiornamento v2.9 > aggiornamento v2.1 > manuale v1.2. Catalogo di bilanciamento: `2.24.0` (configurazioni v3.5.3 `3.5.3-c4`, v3.5.5 `3.5.5-d2`)

## Milestone

| # | Milestone (§24) | Stato |
|---|---|---|
| 1 | Fondamenta: repo, Docker, migrazioni, seed, auth, azienda, ledger, clock, worker, shell UI | **Completata** (vedi limiti) |
| 2 | Vertical slice agricola | **Completata** (vedi limiti) |
| 3 | Vertical slice industriale | **Completata** (vedi limiti) |
| 4 | Commerciale (mercati, NPC, commesse, premium 14 giorni) | **Completata** (vedi limiti) |
| 5 | Finanza e ampiezza | **Finanza completata**; ampiezza: **parte 1 completata** (regioni, cultivar, famiglie, BIO e DOP, formati al dettaglio); **parte 2 in corso**: dosi variabili, installazione/manutenzione/guasti e ottimizzazione NPC, formati industriali, vaschette e cartoni, mezzi agricoli propri fatti; da fare filtrazione e pallet, commesse multi-prodotto, acquisizioni NPC, liquidazione, contoterzi |
| — | Integrazione v2.1 / v2.9 / catalogo v3.0 nelle milestone 2–5 | **Completata** (catalogo 2.0.0, migrazione `0008`); vedi sotto |
| — | Demo a turni locale (`pnpm demo`) | **Disponibile** (26/11/2026); vedi sotto |
| — | Aggiornamento v3.1: produzione artigianale e industriale delle olive da mensa | **Completato** (catalogo 2.9.0, migrazione `0014`); vedi sotto |
| — | v3.5.1 M1c: agricoltori NPC, conferimenti, credito commerciale | **Completata** (27/11/2026, catalogo 2.15.0, migrazione `0019`); vedi sotto |
| — | v3.5.1 M21a: motore del tutorial isolato, definizioni, avanzamento, guida, enciclopedia | **Completata** (27/11/2026, migrazione `0020`) |
| — | v3.5.1 M21b/M21c: percorsi completi, evidenziazione, «Mostra calcolo», guida contestuale | **Completata** (27/11/2026); restano le lezioni che dipendono da funzioni non ancora nel gioco (blend B07, fornitori con consegna D01 → M16) |
| — | v3.5.2 M0: audit, matrice vecchio→nuovo, gate economico §10.4 (1.000 imprese × 20 annate) | **Completata** (27/11/2026); listini v3.5.2 **non attivi** fino alle decisioni in `docs/simulations/v3.5.2/CONCLUSIONI.md` |
| — | v3.5.3 M1–M4: configurazione e motore (A01–A34), fresco/cultivar/impianti/terreni/pagamenti, banca NPC, coda di molitura e traguardi | **Completate** (27/11/2026, catalogo 2.20.0, migrazioni `0022`–`0023`); staging in `docs/v3.5.3/STATO.md` |
| — | v3.5.3 consolidato C1: catalogo 12 cultivar e 20 combinazioni, legacy Chemlali/Biancolilla/Lecciana, quote logaritmiche, nuove regioni con hub e distanze, partenza per cultivar, TIR riproducibile (A24, A26, A27, A34, A37, A69) | **Completata** (27/11/2026, catalogo 2.21.0); roadmap C2–C8 in `docs/v3.5.3/AUDIT_CONSOLIDATO.md` |
| — | v3.5.3 consolidato C2: mondo permanente — superficie finita per regione, nessun limite di giocatori, reti personali esclusive con ricerca fornitori, mercato strutturale e controller NPC per cultivar (prezzi dietro flag), osservatorio (A01, A02, A35, A36, A38, A39, A40) | **Completata** (27/11/2026, migrazione `0024`) |
| — | v3.5.3 consolidato C3: logistica §13 — spedizioni internal_local/farm_direct/commercial, tariffe agricole €/kg e a pallet per distanza, merce in viaggio con arrivo al minuto idempotente, portale fornitori del packaging, trasporto a carico di chi compra (secondario, commesse NPC, conferimenti), autocarro proprio con overflow autorizzato (A41–A46) | **Completata** (27/11/2026, migrazione `0025`) |
| — | v3.5.3 consolidato C4 (parziale): blend dei silos, condizione C e vita W per ora/tonnellata, ripristino unico, vendita con ritiro NPC e usato con seriale, ritenzione dell'olio, capacità condivisa delle linee (A08, A09, A28–A31) | **Chiusa per la v3.5.5** (27/11/2026, catalogo 2.22.0, migrazione `0026`); UI e mensa/celle passano alla v3.5.5 |
| — | v3.5.5 D1: audit e roadmap D1–D6, cataloghi versionati generati dal documento (420 categorie fondiarie, 60 linee, 48 distretti, metodi, listini, curve), motore puro dei prezzi marginali, del rinnovo e dell'amministrazione, terra nuda ritirata (A01; A02–A04, A08, I01, I05, I06, I13, E02, E07 sul motore) | **Completata** (27/11/2026, catalogo 2.23.0, migrazione `0027`); dettaglio in `docs/v3.5.5/STATO.md` |
| — | v3.5.5 D2 + v3.5.9 P0: mercato degli appezzamenti per categoria e distretto (registro fisico, coorti NPC, contatori, preventivo con scadenza, tetto 20%), rinnovo come servizio, premio d'espansione svalutato e fuori dalle garanzie, pool starter protetto, capacità annua unica delle linee, paté riconciliato (A02–A06, A08, A09, E08 parziale) | **Completata** (28/11/2026, catalogo 2.24.0, migrazione `0028`); A07 e A10 passano a D4 |
| — | v3.5.2 M22a/M22b/M22c (raccolta a giornate, listini cultivar/qualità, costi industriali, blend, fido rotativo) | Da fare dopo le decisioni |
| 6 | Rifinitura UI | — |
| 7 | QA e rilascio | — |

## Milestone 1 — funzionalità implementate

**Database (migrazione `0001_foundation.sql`)**
- Cataloghi versionati: `balance_versions` (hash SHA-256 del catalogo), regioni (6, Alpha: Sicilia e Andalusia abilitate), cultivar (8, Alpha: Nocellara, Coratina, Arbequina), sistemi d'impianto con curva età, vivaio (170 varianti cultivar×sistema×età), catalogo terreni vuoti (216 template = 6 regioni × 4 fertilità × 3 acqua × 3 pendenza), costi lavorazioni, categorie mercato ufficiale olive.
- Mondi con vincolo DB: epoch lunedì 00:00 UTC, `season_seconds = 604800`, capitale iniziale = 250.000.
- Annate e stati macro per annata.
- Utenti, credenziali (scrypt), sessioni (token hashato SHA-256), abbonamenti server-authoritative (nessuna riga = base).
- Aziende con indice univoco parziale: **una sola azienda iniziale per utente per mondo** (impedisce il doppio capitale anche con chiavi di idempotenza diverse).
- Contabilità in partita doppia:
  - piano dei conti §17 creato per ogni azienda;
  - `journal_entries` univoche su `(company_id, event_id, posting_key)`;
  - righe con un solo lato positivo (CHECK);
  - **trigger deferred** che al commit rifiuta registrazioni non bilanciate o con meno di due righe, anche scritte direttamente in SQL;
  - FK composite: una riga non può usare un conto di un'altra azienda;
  - **ledger immutabile** (UPDATE/DELETE vietati da trigger: solo storno);
  - saldi proiettati aggiornati nella stessa transazione e riconciliabili;
  - prenotazioni di cassa (`available = ledger − reservations`).
- Scheduler: `scheduled_events` con ordine `(execute_at, priority, id)`, chiave di idempotenza per mondo, lease, tentativi, backoff su `available_at` (mai su `execute_at`), stato `dead` (dead-letter), `scheduler_failures` per ogni tentativo fallito.
- Outbox persistente, notifiche, `idempotency_requests`, audit amministrativo immutabile.

**Motore puro (`packages/simulation`)**
- Clock: annata, tempo trascorso, giorno server, fase, giorno biologico; nessuna dipendenza da ora legale; `VirtualClock` utilizzabile solo con permesso esplicito.
- Denaro con Decimal.js (precisione 40, arrotondamento half-up al centesimo).
- Validazione delle scritture in partita doppia.
- Preventivi: terreno vuoto (§5) e vivaio (§6).

**Worker**
- Claim con `FOR UPDATE SKIP LOCKED`, lease, recupero dei lease scaduti, retry, dead-letter.
- Handler e completamento nella **stessa transazione**: un crash dopo il commit non duplica effetti; un worker che ha perso il lease non può completare.
- **Barriere per mondo**: gli eventi globali (chiusura/apertura annata, macro, prezzi) non scavalcano né vengono scavalcati.
- Arretrati elaborati in ordine cronologico con clock logico dell'evento.
- Ciclo annate: `SEASON_CLOSE` (priorità 200) → `SEASON_OPEN` (300) nello stesso istante; stato macro per annata.

**API (`/api/v1`)**
- `POST auth/register`, `auth/login`, `auth/logout`, `GET me` (cookie httpOnly o Bearer; verifica server-side a ogni richiesta).
- `GET world/state`: orologio server, annata, fase, macro, regioni, capitale iniziale, aliquota.
- `POST companies` con `Idempotency-Key` obbligatoria; replay restituisce lo stesso risultato, stessa chiave con payload diverso → 409.
- `GET companies/:id`, `…/accounts`, `…/journal`, `…/reconciliation`, `…/notifications`, accessibili solo ai membri (403 altrimenti).
- `GET catalog/land?regionCode&hectares`: preventivi standard identici per tutti.
- `GET health`: database + statistiche dello scheduler.
- WebSocket `GET ws`: eventi già committati dall'outbox, `seq` monotono, `resume` dal backlog dopo una riconnessione.
- Errori strutturati con codici del §19 (`INSUFFICIENT_FUNDS`, `IDEMPOTENCY_KEY_REUSED`, ecc.).

**Web**
- Accesso e registrazione; onboarding (ragione sociale, regione Alpha con dati reali, capitale letto dal server).
- Shell: barra superiore con banda delle 7 fasi dell'annata e conto alla rovescia sull'ora server; cassa disponibile/impegnata; piano; notifiche.
- **Azienda**: mappa isometrica PixiJS (pan, zoom, centratura, luce per fase) che disegna solo appezzamenti reali (in M1 nessuno, con stato vuoto esplicito); pannelli liquidità, regione, macro.
- **Finanza**: saldi per gruppo, bilancio di verifica, stato di riconciliazione, libro giornale.
- **Terreni**: preventivatore del catalogo (regione, 1–30 ha, 36 combinazioni, cassa residua calcolata in centesimi interi). Nessun pulsante di acquisto finché l'acquisto non è implementato.
- Live: WebSocket con riconnessione e risincronizzazione dello snapshot.
- Responsive fino a 390 px, focus visibile, `prefers-reduced-motion`, formati italiani.


## Decisioni del proprietario applicate (25/11/2026, catalogo 1.2.0, migrazione `0003`)

**Uliveto comprato a stagione avanzata.** Fruttifica nell'annata come tutti gli altri e paga le lavorazioni già eseguite.
- Il sistema gestisce gli uliveti di catalogo con lavorazioni standard: concimazione lunedì 12:00, trinciatura martedì 00:00, trattamento rameico martedì 14:24, antimosca giovedì 14:24.
- Chi compra paga quelle con data già passata, a tariffa contoterzi della regione (manodopera × indice regionale). Esempio: in Sicilia dal venerdì costano €520/ha.
- L'importo va in colture in corso (D 1240) e passa al raccolto come le altre lavorazioni. Gli oneri del 2% restano calcolati solo su terreno e piante.
- L'uliveto arriva nello stato colturale prodotto da quelle lavorazioni (nutrizione, equilibrio, protezioni ancora attive) e con la pioggia già caduta nell'annata.
- La messa a dimora da vivaio non segue questa regola: vedi le decisioni del 25/11/2026 (catalogo 1.3.0).

**Acqua.**
- Fabbisogno stagionale per la resa massima (B): tradizionale 5.500 m³/ha, intensivo 6.500, superintensivo 7.500.
- Pioggia e irrigazione si sommano 1:1 (1 mm = 10 m³/ha) se cadono entro sabato 12:00 UTC, fine della formazione della resa. La pioggia dopo quell'ora non conta.
- La pioggia caduta riduce l'irrigazione necessaria. In un'annata normale la Sicilia fornisce 360 mm su 550: mancano 1.900 m³/ha a un uliveto tradizionale. Nelle annate siccitose la pioggia cala e serve più irrigazione.
- Il termine acqua di F_management è la copertura del fabbisogno (massimo 100%), attenuata dalla tolleranza alla siccità della cultivar. Oltre il fabbisogno l'acqua non aumenta la resa: il preventivo lo segnala e l'acqua resta pagata.
- La previsione usa pioggia caduta + attesa + irrigazione già fatta, quindi un'irrigazione si vede subito nel raccolto atteso. Il carico di frutti si congela a fine finestra o dal primo kg raccolto.
- Il giocatore sceglie il volume (50–3.000 m³/ha per intervento, più interventi ammessi). L'interfaccia propone quanto manca e mostra pioggia caduta, irrigazione, pioggia attesa e fabbisogno.
- Ho eliminato il vecchio modello a serbatoio di umidità del suolo.

## Decisioni del proprietario applicate (25/11/2026, catalogo 1.3.0)

- **Vivaio**: le piante messe a dimora durante l'annata non fruttificano in quell'annata e non pagano lavorazioni già eseguite. Fruttificano solo gli uliveti esistenti acquistati sul mercato.
- **Crivellatura**: la raccolta per mensa produce un unico lotto di olive non calibrate. La crivellatura (calibratrice propria o contoterzista) lo divide in un lotto per calibro, a massa costante. Per ogni calibro il giocatore sceglie: vendere, molire (anche più calibri insieme nello stesso silos) o trasformare in olive da mensa. La produzione mondiale per categoria resta contata alla raccolta.

## Milestone 3 — vertical slice industriale (catalogo 1.3.0, migrazione `0004`)

**Fabbricati (§9)**
- Capannone agricolo €250/m² (24 h), magazzino ordinario €300/m² (24 h), stabilimento alimentare €450/m² (48 h). Minimo 50 m², passi da 10.
- Terreno industriale = 1,5 × area coperta a €25/m².
- Potenza inclusa 0,5 kW/m² (B). Magazzino dedicato 300 kg/m² (B).
- Cantiere con evento persistente `FACILITY_READY`. Registrazioni: D1520 fabbricato, D1500 terreno, C1000 cassa.
- Spazio richiesto = ⌈Σ ingombri × 1,35 + 20 m² tecnici + magazzino⌉. Le macchine si installano anche durante il cantiere, se c'è spazio e potenza (`NO_CAPACITY` altrimenti).
- Le macchine a contatto con alimenti entrano solo nello stabilimento alimentare.

**Macchine (§9)**: microfrantoio 250 kg/h, silos inox 5.000 l, calibratrice 2.000 kg/h, vasca trattamento 2 t (ciclo 4 h), vasca fermentazione 5 t (ciclo 48 h), imbottigliatrice 500 unità/h, tappatrice/etichettatrice 600 unità/h. Prezzi e ingombri dal manuale, potenza in kW proposta da me (B). Registrate a D1530.

**Processi** (tick di 20 minuti, costi maturati per tick, prenotazione di cassa e di input):
- **Crivellatura**: con la calibratrice dello stabilimento (€0,025/kg) o dal contoterzista in loco (3.000 kg/h, €0,04/kg, 30 min di preparazione).
- **Trasporto**: contoterzista 4.000 kg/h. Regionale €0,02/kg con 30 min di preparazione, interregionale €0,08/kg con 6 h. Il costo si capitalizza sul lotto.
- **Molitura**: più lotti insieme nell'ordine scelto, verso un silos vuoto (un silos, un lotto).
  - Olio = kg × resa del lotto ÷ 0,915 in litri. Sansa 55% smaltita a €0,005/kg. Acque di vegetazione = resto del bilancio di massa.
  - Classe dell'olio dalla qualità e da un'acidità simulata: extravergine se qualità ≥ 75 e acidità ≤ 0,8%; vergine se qualità ≥ 55; altrimenti lampante.
- **Deamarizzazione** (resa 0,95) e **fermentazione** (resa 0,8947 → 85% complessivo = sivigliana): cicli in vasca.
  - Un solo calibro per vasca. L'input entra in WIP (1210) all'avvio; l'output esce solo a fine ciclo, con controllo di conformità (qualità ≥ 60). Un ciclo avviato non si interrompe.
  - Il calibro resta tracciato sul prodotto finito.
- **Imbottigliamento**: imbottigliatrice + tappatrice, 500 bottiglie/h da 0,5 l, bottiglia completa a €0,85 acquistata a magazzino (D1230). Il residuo d'olio resta nel silos. L'olio lampante non si imbottiglia.
- Blocchi reali: spazio esaurito (`NO_CAPACITY`), input o packaging esauriti (`NO_STOCK`), senza consumo né capacità accumulata.

**Lotti**: genealogia (`lot_lineage`) da olive a olio a bottiglie, movimenti immutabili, occupazione degli spazi in kg/litri/unità, valore contabile = conti di magazzino 1200/1210/1220/1230.

**Interfaccia**
- Nuova sezione **Industria**:
  - progetto del fabbricato con preventivo dal server;
  - schede degli stabilimenti con conto alla rovescia del cantiere, pianta in m² (un segmento per macchina, area tecnica, magazzino e spazio libero) e kW impegnati;
  - stato delle macchine, silos con livello, classe e acidità dell'olio, occupazione del magazzino;
  - installazione macchine con verifica di spazio, acquisto bottiglie.
- Finestra **Avvia lavorazione**:
  - scelta di processo, macchina o contoterzista, lotti (anche multipli per molitura e trasporto), silos o destinazione e quantità;
  - preventivo del server (quantità massima, durata, costo, avvisi) prima della conferma.
- **Magazzino**: nome prodotto, unità (kg, litri, pezzi), ubicazione (cassoni, magazzino, silos), quantità in lavorazione e un'azione per lotto (crivella, trasporta, moli, fermenta, imbottiglia). La vendita al mercato ufficiale resta per le olive fresche; le olive non crivellate si vendono solo da olio.
- **Centro operativo**: lavorazioni industriali con unità corrette; i cicli in vasca non mostrano "Interrompi".
- **Mappa**: fabbricato isometrico (cantiere con struttura, poi muri e tetto in coppi) e silos sul piazzale.

## Integrazione degli aggiornamenti v2.1, v2.9 e del catalogo prezzi v3.0 (26/11/2026, catalogo 2.0.0, migrazione `0008`)

Precedenza applicata: catalogo v3.0 per prezzi, capacità e domanda; v2.9 per le meccaniche; poi v2.1; poi manuale v1.2. L'imposta resta al **20%** (decisione del proprietario), anche se v2.1 e v3.0 riportano «25% proposta».

**Agricoltura (M2)**
- Undici classi di calibro nominali (frutti/kg) da Super Mammouth (≤ 100) a Small (> 320), più la destinazione molitura. Prezzo base per classe e fattore trasformato del v2.9.
- Peso del frutto per cultivar come mediana (Nocellara 6,0 g, Bella di Cerignola 8,5, Manzanilla 4,5, Kalamon 5,5, Biancolilla 2,8, Coratina 3,5, Arbequina 1,8, Chemlali 1,5) con σ per cultivar. Distribuzione lognormale pesata per massa, troncata ai limiti biologici (mediana × 0,45–1,80) e rinormalizzata: classi contigue, quote che sommano 1, massa conservata.
- Qualità alla raccolta per cultivar, separata per mensa e per olio: potenziale della cultivar − penalità (nutrizione, acqua, salute, tempismo, equilibrio vegetativo) + delta del metodo (manuale 0, agevolata −2, meccanica −5, scavallante −4), fra 1 e 100. Il lotto registra entrambe; il passaggio a «da olio» usa lo scarto oleogenico fissato alla raccolta.
- Capacità di raccolta del v3.0: manuale 300, agevolata 1.050, meccanica 7.500, scavallante 24.000 kg/h.
- Mercato ufficiale: prezzo = quotazione del calibro × fattore della classe di qualità (40–49 ×0,60; 50–64 ×0,80; 65–75 ×1,00; 76–85 ×1,05; 86–92 ×1,20; 93+ ×1,35; sotto 40 non vendibile). La vendita restituisce quotazione, fattore e prezzo applicato.
- Crivellatura contoterzi 10.000 kg/h a €0,08/kg.

**Industria (M3, M5 ampiezza)**
- Macchine in taglie S / M / L / XL (v2.9): capacità e prezzo per taglia dal catalogo; costo ×1,25 / 1 / 0,85 / 0,70; ingombro ×0,55 / 1 / 2,1 / 4,2; costo di avvio €5 / 15 / 40 / 90 per lavorazione e per macchina della linea. Microfrantoio solo M (1.250 kg/h, €40.000). Linea frantoio modulare: lavatrice, frangitore, gramola, decanter, separatore. Silos da 2.000 a 200.000 l.
- Segmenti di lavorazione (economy, standard, premium, luxury): costo, capacità, qualità minima in ingresso e perdita di qualità in uscita. Il Luxury esiste solo per EVO in bottiglie da 250/500/750 ml.
- Ricette del v3.0: lavaggio alla prima lavorazione delle olive fresche (€0,015 manodopera + €0,015); molitura €0,052 + €0,078/kg, **nessun sottoprodotto** (sansa e acque sono perdita di resa); deamarizzazione 2 h (resa 0,95); fermentazione 24 h (resa 0,8947) o 12 h per le schiacciate (0,9263, così 1.000 kg fresche → 880 kg); denocciolatura **solo da sivigliana** (0,82); patè con olio EVO come ingrediente (0,1 l/kg, resa olive 0,96 + massa dell'olio); olive **condite** (miscelatore, 0,02 l di EVO per kg); pastorizzazione €0,025 a vasetto.
- Classe dell'olio: EVO da qualità 65, vergine da 50, altrimenti lampante. Grado sul mercato: EVO, EVO premium (≥ 86), EVO eccezionale (≥ 93).
- Formati generati dal catalogo: olio 250/500/750 ml, 1 l, lattina 5 l; olive in vasetto 300 g, 500 g, 1 kg (sivigliana, schiacciate, denocciolate, condite); patè 100/180/300 g. Packaging per fascia (economy, standard, premium, luxury; design 20/45/75/95, sviluppo €300/1.000/3.500/10.000) ai prezzi del v3.0 §3, con sconto per quantità ordinata.
- Lavorazione per quantità esatta, percentuale o tutto il disponibile all'avvio.
- Logistica a tariffa (locale, regionale, nazionale, europea, mediterranea): fisso per spedizione + €/kg lordo, peso lordo per formato.

**Commerciale (M4)**
- Prezzo NPC = listino del segmento (€/l, €/kg sgocciolato o netto) × qualità minima richiesta × certificazione × calibro × mercato (0,85–1,15) × (1 − sconto volume × fattore segmento). Sfusi: riferimenti Ho.Re.Ca. per olive e patè, industriali per l'olio. Prezzo fissato alla generazione, senza arrotondamenti intermedi.
- Sconti volume interpolati sulla quantità totale del contratto (0% a 100, 40% oltre 200.000), × 1 / 0,85 / 0,60 / 0,35 per segmento.
- Domanda per 1.000 giocatori attivi × N_effective ÷ 1.000, per famiglia e segmento, ripartita sulle regioni abilitate. Commesse in kg o litri di contenuto, sfuse o nei formati al dettaglio. Requisiti dei segmenti: qualità, design del packaging, **reputazione commerciale** (affidabilità della rete) 0 / 15 / 50 / 80.
- BIO e DOP trasversali ai segmenti (quote 8% e 5%); BIO +20%, DOP +15%, entrambe +30% una sola volta.
- Alla consegna: trasporto a tariffa, **costi commerciali del segmento** in % del ricavo (marketing e distribuzione: 1+2%, 3+4%, 3+4%, 15+10%).
- Penale alla scadenza a scaglioni sul valore mancante: 5% con almeno il 95% consegnato, 10% dall'80%, 15% dal 50%, 20% sotto.
- Mercato secondario: specifiche per grado dell'olio, calibro, formato, con suffissi `_bio` / `_dop`. Prezzo fondamentale dai riferimenti industriali (EVO sfuso €6,20, vergine €4,80, EVO premium €7,44, eccezionale €8,37) e dal listino Standard per i confezionati.

**Certificazioni (M5)**
- BIO: appezzamento €1.500 + €80/ha, mantenimento €500 + €25/ha, conversione 3 annate; stabilimento €2.500, mantenimento €900, 1 annata.
- **DOP** (nuova): solo appezzamenti con una cultivar del disciplinare simulato della regione (Sicilia: Nocellara, Biancolilla; Puglia: Coratina, Bella di Cerignola; Andalusia: Manzanilla, Arbequina; Alentejo: Arbequina; Peloponneso: Kalamon; Tunisia: Chemlali). €1.800, mantenimento €600, 1 annata. Il raccolto è DOP se l'appezzamento è certificato e la cultivar raccolta è nel disciplinare; i lotti restano DOP solo se trasformati nella regione d'origine. BIO e DOP sono indipendenti sullo stesso appezzamento.

**Finanza (M5)**
- **Amministrazione progressiva** (v3.0 §6): A(R) a scaglioni marginali sul fatturato esterno dell'annata (0% fino a 100.000 … 10% oltre 50 milioni). A ogni vendita riconosciuta (mercato ufficiale, commesse, secondario) si contabilizza A(R nuovo) − A(R precedente) a D5150 / A2300; contatore azzerato a ogni annata, storico conservato. Esempi verificati: €1 milione → €21.500; €5 milioni → €206.500.
- **Costi strutturali** alla chiusura d'annata (D5550): terreni €25/ha, fabbricati 0,5% del valore a nuovo, €200 di connessione elettrica + €150 di controlli per stabilimento. Alla chiusura i servizi maturati (2300) si pagano con la cassa disponibile; l'eventuale residuo resta a debito.
- Nuovi conti: 5150 Costi amministrativi, 5550 Costi strutturali.

**Interfaccia**
- Industria: taglia della macchina con capacità, prezzo, ingombro, potenza e costo di avvio; pianta in m² per taglia. Dialogo di avvio con segmento di lavorazione, formato, olio come ingrediente (patè, condite), condimento.
- Commesse: sconto volume, reputazione richiesta, BIO/DOP, scaglioni della penale dal server, stima di trasporto, costi commerciali e margine.
- Certificazioni: colonne BIO e DOP per appezzamento e stabilimento, cultivar fuori disciplinare segnalata.
- Finanza: fatturato dell'annata, costi amministrativi maturati e aliquota marginale; conti 5150 e 5550 nei rendiconti.
- Etichette dei calibri e dei formati generate dal catalogo.

**Proposte B/I mie (da confermare)**
- Troncatura della distribuzione del peso a mediana × 0,45–1,80.
- Penalità di qualità alla raccolta (nutrizione 15, acqua 15, salute 45, tempismo 15, equilibrio 10) e soglie (mensa 50, olio 40).
- Costo di produzione NPC all'85% del riferimento; qualità NPC per grado (EVO 80, premium 89, eccezionale 95, vergine 58).
- Quote BIO 8% e DOP 5% della domanda.
- Reputazione = affidabilità commerciale della rete.
- Condite: olio come peso lordo nel prodotto sgocciolato; pastorizzazione €0,025 a vasetto.
- Regolazione dei servizi maturati alla chiusura con la cassa disponibile.

## v3.5.5 — aggiornamento consolidato (27/11/2026, catalogo 2.23.0)

Semplifica il modello d'investimento: appezzamenti preconfigurati per categoria al posto di vivaio e terra nuda, 60 linee complete al posto dei macchinari singoli, prezzo marginale esponenziale per categoria/famiglia, 48 distretti. Audit e roadmap in `docs/v3.5.5/AUDIT.md`, stato in `docs/v3.5.5/STATO.md`.
- **D1** (migrazione `0027`): tabelle del documento lette da `scripts/v355/gen-catalog.py` in `packages/balance/src/v355-data.ts`, configurazione `v355.ts` (namespace `v355`), seme per versione di bilanciamento in `land_categories`, `line_skus`, `districts`; contatori `company_asset_counters` e `orchards.land_category_id` (NULL = legacy) vuoti; motore puro `packages/simulation/src/v355.ts` (prezzo marginale fondiario e industriale, multi-acquisto sequenziale, rinnovo, curve di resa, amministrazione progressiva e C-level). `POST /api/v1/land/purchase` risponde 410 `RULE_RETIRED`, scheda «Terreno vuoto» rimossa, tutorial aggiornato; il terreno nudo già posseduto si completa ancora. Componenti industriali singoli ancora acquistabili fino a D3 (unico modo di trasformare). Prezzi operativi invariati fino a D4 (§8). 366 test verdi.
- **D2** (migrazione `0028`, catalogo 2.24.0) e **v3.5.9 P0**: registro `world_district_land` + `npc_land_cohorts` (riserva + coorti + giocatori = totale), `land_quotes` con scadenza, `land_plots.district_id`; servizi `land-market.ts` (catalogo, preventivo, conferma atomica, rinnovo, dotazione dal pool starter, crescita e rinnovo NPC all'apertura d'annata); API `GET /land/market`, `POST /land/quotes`, `POST /land/quotes/:id/accept`, `POST /plots/:id/renewal[/preview]`; ritirati listino storico, vivaio e preventivi relativi (410); conti 1515/1595/5960 (premio svalutato subito, fuori da EBITDA e garanzie); risultato corrente del bilancio corretto per le partite non operative; capacità annua unica e riconciliazione delle ricette; Picual e Arbequina non più tradizionali; superintensivo fermo al 60% oltre 25 anni. Interfaccia Terreni per categoria e rinnovo nella cartella. v3.5.6–v3.5.8 non ricevuti: valori v3.5.5. 378 test verdi.

## v3.5.3 — aggiornamento consolidato (27/11/2026, catalogo 2.21.0)

Sostituisce l'addendum parte 1. Audit, conflitti e roadmap C1–C8 in `docs/v3.5.3/AUDIT_CONSOLIDATO.md`; stato in `docs/v3.5.3/STATO.md`.
- **C1** catalogo di 12 cultivar (4 per IT/ES/GR) e 20 combinazioni dalla fixture CSV; Chemlali, Biancolilla e Lecciana legacy senza relabel; quote di domanda logaritmiche; curve d'età del consolidato; regioni Italia centrale, Catalogna, Creta, Macedonia greca (aperte anche nei mondi esistenti), Tunisia legacy; partenza per cultivar nella regione dove è predominante, con hub e distanza di gioco; zone DOP di gioco; TIR riproducibile identico al modello Python (1.782 righe); onboarding e tutorial A01; registro asset con UL09–UL14 da produrre. 327 test verdi.
- **C2** (migrazione `0024`) superficie fisica finita per regione con allocazione atomica (`region_land`); reti personali esclusive (12 agricoltori iniziali, ricerca fornitori, nessun limite), migrazione delle rose condivise senza reset; mercato strutturale per cultivar e controller NPC salvato all'apertura d'annata (`market_segments`), prezzi per segmento dietro feature flag; osservatorio Base. Il mercato v3.0 per giocatori attivi resta attivo finché il flag è spento. 334 test verdi.
- **C3** (migrazione `0025`) logistica §13: tabella `shipments` e stato lotto `in_transit` (spazio riservato, nessun uso prima dell'arrivo), evento `SHIPMENT_ARRIVAL` al minuto e idempotente; trasferimenti con tipo di spedizione deciso dal server (locale gratuito 1 minuto, agricolo €/kg entro 200 km, commerciale a pallet); mercato secondario a pallet a carico del compratore con arrivo programmato; portale fornitori (5 fornitori, sconto volume una volta, costo storico merce + trasporto); commesse NPC senza trasporto per il venditore; conferimenti con trasporto agricolo a carico dell'acquirente; autocarro proprio (50%, 24 pallet, andata e ritorno) con conto terzi solo se autorizzato. Le vecchie classi tariffarie v3.0 non sono più usate. 343 test verdi.
- **C4** (migrazione `0026`, parziale) blend di oli dei propri silos (Q e composizione ponderate, costo = somma, lineage, stessa classe); usura per ora di lavoro (punti annui della categoria ÷ 60 h) e vita W in tonnellate/ore/annate; ripristino unico a C 100 con costo proporzionale, niente guasti casuali; vendita con ritiro NPC all'80% e plus/minusvalenze (4950/5950), offerte d'usato che conservano seriale, C, W e storico; ritenzione dell'olio 0,90/0,95/0,85 per 168 h. Solo API, senza interfaccia: la v3.5.5 sostituisce le macchine con le linee e riusa queste regole (§6.6). 350 test verdi.

## v3.5.3 — addendum audit parte 1 (27/11/2026, catalogo 2.20.0, migrazioni `0022`–`0023`) — superato dal consolidato per le parti incompatibili

Dettaglio completo, staging e punti aperti in `docs/v3.5.3/STATO.md`.
- **M1** configurazione versionata `packages/balance/src/v353.ts` (B configurabili, R come vincoli) e motore puro `packages/simulation/src/v353.ts`; test di accettazione A01–A34 sul motore (`tests/unit/v353-acceptance.test.ts`); report TIR delle 14 combinazioni (`docs/simulations/v3.5.3/tir-report.md`).
- **M2** fresco k 0,010/0,001 × metodo con fotografia dei lotti esistenti; Lecciana al posto della Chemlali (legacy); compatibilità impianti (mensa solo tradizionale, I/S solo olio); mercato solo tradizionale; vivaio e uliveti a listino v3.5.3; incassi alla partenza, GDO +72 h. Tutorial A09 e interfacce aggiornati.
- **M3** banca NPC: tetto aggregato per rating, fido accordato alla revisione annuale (formula × rating, entro il tetto), tassi per rating, interessi semplici a debito, nessun rinnovo di un fido in uso, rate ed estinzioni con sola cassa propria.
- **M4** coda di molitura per tutti con avvio automatico offline; traguardi una tantum (conto 4900, fuori dai ricavi operativi).
- Test: 323 verdi (35 file), compresi `v353-m2`, `v353-m4`, `overdraft` riscritto. Prova API sulla demo con PostgreSQL esterno: dotazione Lecciana in Tunisia, catalogo con 8 cultivar attive, fido € 60.092 su patrimonio € 631.150 (BBB). Verifica nel browser non eseguita.

## v3.5.2 — audit e gate economico (27/11/2026, catalogo invariato 2.19.0)

- La v3.5.2 sostituisce la v3.5.1. Matrice vecchio→nuovo in `docs/v3.5.2/MATRICE_GAP.md`: già conformi naturale/Premium mensa eliminati, doppia qualità, basi DO/SV, listini e classi mensa, conferimenti e credito commerciale, tutorial isolato; da fare prezzi per cultivar e curva qualità, raccolta a giornate, costi colturali e industriali v3.5.2, cassetta 25 kg, blend con ottimizzatore, fido rotativo con rating, fornitori, cartella agronomica avanzata.
- Tre regole della specifica contraddicono decisioni del 27/11 (prezzo degli oli esteri, abbacchiatore 1.050 kg/h, fido al 30% del fatturato) e una non è compatibile con lo starter kit (riferimenti e domanda ×1): nessuna è stata cambiata.
- Gate §10.4: `packages/simulation/src/v352gate.ts`, `pnpm sim:v352` → `docs/simulations/v3.5.2/{config.json,results.json,report.md,CONCLUSIONI.md}`; opzioni per l'agricoltore in `farmer-options.md`. Scenari A (catalogo attivo), B (+50% costi), C (v3.5.2), D (C +20%), isolamenti per blocco, 15 stress, calibrazione della domanda, monocolture, sonde per strategia × cultivar × dimensione.
- Esiti principali (C, ROE prima annata su E0): mensa trasformata 31–34% (Bella fino a 49%), frantoio+imbottigliamento 19%, frantoio 10%, agricoltore ~0% (20% del fresco invenduto). Domanda ×10 mai satura, ×1 rovinosa. La programmazione Premium vale fino a +15 punti tramite il decadimento. Il fido v3.5.2 copre la prima annata di frantoio e integrato. La rete NPC del catalogo è troppo piccola per 1.000 attivi. Otto decisioni aperte in `CONCLUSIONI.md` §5.
- Test: `tests/unit/v352-gate.test.ts` (esempi T40, T41, T43, T47, T50, T53, T54, §10.4 e riproducibilità).

## v3.5.1 — audit del repository e piano (26/11/2026)

**Stato reale**: milestone 1–4 e finanza completate; ampiezza parte 2 parziale; v3.1 (contenitori, banco manuale) completata. Nessun lavoro presente su v3.2–v3.5 prima di questa sessione.

| Area v3.5.1 | Codice prima di questa sessione | Esito |
|---|---|---|
| §1/§12 nessun reset | la demo azzerava la partita a ogni cambio di catalogo; API e worker rifiutavano mondi di versioni precedenti | **corretto** (M0, sotto) |
| §5 doppia qualità | `tableQuality`/`oilQuality` negli attributi alla raccolta, ma metodo di raccolta applicato a entrambe | M1a |
| §5.2 penalità raccolta | −2/−5/−4 su entrambe le qualità | M1a: −10/−25/−40 sola mensa |
| §6.5 mercato fresco | 11 calibri + olio, prezzo × fattore qualità | M1a: due categorie, mensa €2,25 / olio €1,30 |
| §7 crivellatura in stabilimento, sottocrivello a olio | crivellatura anche fuori stabilimento; Superior/Small restano calibri mensa | M1a |
| naturale acqua e sale | assente nel codice | nulla da rimuovere |
| §8 DO in fusti rossi / SV in silos PRFV, tre avvii | v3.1: un solo trattamento (deamarizzazione + maturazione) in qualunque contenitore | M1b |
| §8.4 ordine commerciale integrato (DAG) | un avvio per macchina | M1b (da fare) |
| §9 segmenti mensa, listino, commesse per classe | segmenti Economy…Luxury anche per olive e patè; commesse per calibro | M1b (da fare) |
| §6 agricoltori NPC, conferimento del sabato, credito commerciale | conferimento dai produttori della zona senza credito, per calibro | M1c (da fare) |
| §11 tutorial isolato | assente | M21 (da fare) |

## Decisioni del proprietario sulla Fase 4 (27/11/2026, catalogo 2.17.0–2.19.0, migrazione `0021`)

- **1B — mercato ritarato sullo starter kit**: `MARKET_SCALE = 10` (B) su riferimenti del fresco (80.000 t mensa, 120.000 t olio per 1.000 attivi), domanda finale delle commesse (olio, mensa, patè) e acquisti dei grossisti NPC; offerta dei fornitori NPC invariata. Il gioco resta veloce con 10 ha a testa.
- **2 — rendimenti**: il 40% per annata da singolo resta (riferimento Sim Companies 6–7% composto al giorno).
- **3 — fido** (2.17.0): la cassa può scendere sotto zero fino al 30% del fatturato più alto fra l'ultima annata chiusa e quella in corso (B); interessi dell'8% per annata solo sullo scoperto, maturati ogni ora (D5700 / A1000), idempotenti. Le spese controllano cassa + fido residuo; i saldi automatici agli agricoltori usano il fido prima di scadere. Fido residuo nella barra in alto, linea del limite nella previsione di cassa, avvisi e guida distinguono «coperto dal fido» e «oltre il fido».
- **4 — olio per cultivar** (2.18.0): riferimento EVO sfuso per origine (B): Nocellara 9,50 €/L, altre italiane 8,00, greche 5,30, spagnole/portoghesi 4,70, tunisine 3,80 (rapporti di mercato IT/GR 1,5, IT/ES 1,7, IT/TN 2,1). Solo la Nocellara sale ai gradi premium (+3%) ed eccezionale (+5%); miscele = origine più bassa. L'origine è nella specifica del mercato secondario (`oil_bulk:evo@nocellara`), i silos non mescolano origini, gli NPC trattano l'olio della propria regione, le commesse d'olio chiedono un'origine (Premium e Luxury solo Nocellara; una Nocellara soddisfa una commessa di olio italiano) con prezzo proporzionale; i listini confezionati sono riferiti all'olio italiano.
- **5 — squadre di abbacchiatori** (2.17.0): N abbacchiatori × 1.050 kg/h, € 45 fissi per abbacchiatore del contoterzista (B), al massimo 2 per ettaro; l'anteprima della raccolta da mensa dice quanti kg e che quota restano fuori dalla finestra.
- **Simulazione rifatta** (`docs/simulations/startup-v3.5.1/`): a 1.000 attivi tutte le strategie in utile (fresco ~7%, basi DO/SV ~61%, integrato ~38%, microfrantoio ~24%), probabilità di perdita 0%. Punti aperti in `CONCLUSIONI.md`: fido nella prima annata (zero prima delle prime vendite), mondi piccoli (minimo N_effective 100 → rendimenti molto alti con pochi attivi), costi dei trattamenti DO/SV.
- Test: `overdraft.test.ts`, squadre nel test dei mezzi propri, origini dell'olio (unitari e integrazione), simulazione ricalibrata. 275 test verdi.

## M21b/M21c — percorsi del tutorial e guida contestuale (27/11/2026)

- **«Mostra dove»**: ogni lezione porta alla sua schermata ed evidenzia il controllo (contorno oro pulsante, disattivato con «riduci movimento»); la barra del tutorial si compatta per lasciarlo visibile. Ancore: `data-tutorial` sulle schede delle lavorazioni in campagna e sull'acquisto del packaging, altrimenti le sezioni etichettate (preventivo dei terreni, filiera dello stabilimento, ordini di produzione, convocazione, previsione di cassa, rendiconti, calendario, commesse). Se il controllo non c'è ancora, resta la spiegazione testuale.
- **«Mostra calcolo»**: esercizi dei §11.3–11.6 ricalcolati dal catalogo in uso, con voce, valore e formula: A04 (300 kg di concime, € 240 di costo storico, € 35 di nuova uscita di cassa), A09 (2.400 kg per metodo, Q mensa 95 → 85/70/55), B04 (207,65 L, € 6,89/L senza filtrazione), C02 (fattura «entrambe» € 5.058, «solo mensa» € 4.590, crivellatura € 60, 57,6 min), C04/C05 (756 kg DO, 1.020 kg SV), C06/C07 (510,204 kg di base, € 20,41, banco 1,11 h € 22,22, secchielli € 160), D07 (anticipo € 3.000, debito € 7.000, +5 giorni).
- **Nuove verifiche con esito reale**: C08 (commessa accettata), D01 (acquisto di packaging). B07 (blend) resta testuale finché il blend non esiste; D01 userà i fornitori con consegna quando arriverà M16.
- **Guida contestuale nel mondo pubblico** (`GET /guide`, pannello «Da guardare adesso» nella Dashboard): saldi agli agricoltori scaduti o entro 24 ore, deficit di cassa previsto, olive fresche in attesa (perdono qualità), basi mature nei contenitori, commesse da completare entro 12 ore, raccolta aperta, riposo vegetativo senza potatura, rosa da rinnovare, invito al tutorial. Solo suggerimenti con il link alla schermata: nessuna azione parte da sola. Nel tutorial la guida legge lo stato del sandbox.
- **Sessioni scadute**: il worker le chiude ogni minuto (mondo chiuso, eventi in attesa annullati); i dati restano per audit.
- Test `tutorial.test.ts` estesi (calcoli uguali ai valori del documento, D01 con acquisto reale, guida pubblica e nel sandbox, chiusura delle sessioni scadute): 272 test verdi. Verifica nel browser senza errori JavaScript: guida in Dashboard, calcolo C02, evidenziazione della filiera.

## M21a — tutorial nel motore reale, in un mondo isolato (27/11/2026, migrazione `0020`)

- **Isolamento (§11.1, I)**: ogni sessione crea un mondo proprio (`worlds.kind = 'tutorial'`, proprietario il giocatore, sola Sicilia) con l'azienda didattica e la dotazione reale (10 ha + magazzino). Il clock virtuale è salvato nella sessione e avanza solo dal tutorial: «+1 h», «+6 h», «Avanza al prossimo evento» (fine lavorazione, consegna, saldo, contenitore) e «Fase successiva», a passi di 6 ore con lo scheduler reale (`drainDue` con `worldId`). Il worker pubblico e la demo escludono i mondi tutorial; il recupero dei lease è limitato al mondo indicato (un clock virtuale avanti non tocca mai i lease pubblici).
- **Stesso motore, stesse schermate**: l'header `x-olive-scope: tutorial` fa rispondere tutte le rotte con mondo e istante del sandbox (scope per richiesta con `AsyncLocalStorage`); le rotte non hanno codice parallelo. Nel sandbox non si crea una seconda azienda; il live WebSocket resta del mondo pubblico.
- **Percorsi e fixture**: A Coltivazione (lunedì 00:20), B Frantoio, C Olive da mensa, D trasversale (venerdì 12:00). B/C/D hanno uno «Stabilimento didattico» alimentare da 200 m² costruito con i servizi reali e reso operativo all'istante (solo nel sandbox): B microfrantoio M + silos inox S; C/D calibratrice S + silo PRFV S + 8 fusti rossi; rosa con i 4 agricoltori più piccoli della zona.
- **Definizioni versionate** (`tutorial-1.0.0+<catalogo>`): 36 lezioni (A01–A11, B01–B09, C01–C09, D01–D07) con obiettivo, schermata, quattro blocchi («A cosa serve», «Come si fa», «Quanto dura», «Risultato e costo»). I numeri sono segnaposto riempiti dal catalogo in esecuzione (capacità, preparazioni, cicli DO/SV, rese, prezzi del fresco, condizioni del credito). Lezioni di lettura: «Avanti»; lezioni con esito: completate solo dal server quando l'esito c'è nel sandbox (lavorazione conclusa, consegna, ordine completato, vendita, saldo pagato, chiusura d'annata). Eventi idempotenti (`tutorial_events`), avanzamento per versione (`tutorial_progress`), nessuna ricompensa economica. B07 (blend) è dichiarata testuale: il blend non esiste ancora nel gioco.
- **Sessioni**: una attiva per giocatore, 14 giorni reali; «Nuovo sandbox» = replay da zero con l'avanzamento conservato; «Ripeti da capo» azzera l'avanzamento del solo percorso; «Torna al mondo pubblico» in qualunque momento. La modalità sopravvive al refresh (sessionStorage).
- **Enciclopedia (§11.7)**: `GET /encyclopedia?q=` con schede generate dal catalogo (processi industriali, lavorazioni in campagna, concetti: sottocrivello, doppia qualità, credito commerciale), ricerca per nome e sinonimi, `recipeVersion` = catalogo. Pulsante «?» nella barra.
- **Interfaccia**: pulsante Tutorial nella barra (anche dall'onboarding, prima di costituire l'azienda), schermata dei percorsi con avanzamento, barra del tutorial con lezione corrente, «Prova nel tutorial» (porta alla schermata), «Avanti», «Salta», navigazione fra le lezioni; barra delle aree compattata sotto i 1560 px.
- Test `tutorial.test.ts` (T22–T25, T37, percorso B, enciclopedia): mondo pubblico identico prima e dopo (registrazioni, eventi, prezzi, lotti, aziende, agricoltori), worker pubblico che non elabora eventi del tutorial anche quando sono «scaduti», nessun doppio avanzamento, testi uguali al preventivo del motore, replay, credito fino al saldo automatico nel sandbox con riconciliazione. Verifica nel browser (Chrome headless 1440×1000, demo con PostgreSQL esterno): schermata dei percorsi, lezione A01 sulla schermata Terreni, percorso C con preventivo e previsione di cassa, enciclopedia; nessun errore JavaScript.
- Completato in M21b/M21c (vedi sopra). Resta: eliminazione fisica dei dati dei mondi tutorial chiusi (oggi chiusi e senza eventi, ma conservati).

## M1c — chiusura (27/11/2026, catalogo 2.15.0, migrazione `0019`)

- **Rosa personale (§6.2, B)**: 4 nominativi locali iniziali, scelti in modo deterministico e non esclusivi, +3 per ogni livello della rete commerciale oltre il primo; aggiungi/togli dalla schermata Agricoltori. **Rinnovo annuo esplicito**: senza rinnovo per l'annata l'agricoltore non si convoca (nessun obbligo automatico). Le aziende esistenti ricevono la rosa iniziale alla prima apertura, compresi gli agricoltori già convocati.
- **Classificazione (decisione del proprietario, 27/11/2026, catalogo 2.16.0)**: gratuita per l'agricoltore; ogni acquirente paga solo quella di ciò che compra. Chi compra solo la mensa non paga il sottocrivello (crivella poi i calibri idonei come lavorazione propria); chi compra l'olio paga alla consegna la classificazione del sottocrivello; chi compra entrambe paga tutta la massa; la parte che resta all'agricoltore non la paga nessuno. Tariffa della calibratrice propria installata (manodopera × indice salari + altri costi) o del contoterzista (€ 0,08/kg), capitalizzata nel lotto (D1200), pagata in cassa o, se manca, a servizi maturati (2300). T30 con calibratrice propria: 4.500 × 0,025 alla consegna + 25.500 × 0,025 in crivellatura = € 750.
- **Preventivo e previsione di cassa (T36)**: `POST /farmers/quote` (stesso calcolo della conferma) per più agricoltori insieme: kg, fattura, anticipo, classificazione, saldo, cassa dopo l'anticipo, plafond; **blocchi** inderogabili (cassa per anticipi, plafond, spazio) e **avvisi** (deficit prospettico senza incassi, deficit anche con gli incassi attesi, meno del 10% di cassa dopo gli anticipi). `GET /cash/forecast`: cassa disponibile fino al sabato successivo con saldi, convocazioni non consegnate, rate dei prestiti e incassi delle fatture emesse (non garantiti). Grafico a gradini e tabella nella schermata Agricoltori.
- **Conferimento per calibro ritirato**: `POST /growers/deliveries` → `RULE_RETIRED` (410), offerta chiusa con motivo; i lotti legacy in conferimento si crivellano (pagati per calibro) o si restituiscono da un pannello che compare solo se ce ne sono.
- Test: `farmers-v351` esteso (rosa, rinnovo, crescita con la rete, classificazione una sola volta, T30, solo olio da raccolto misto, T36), `growers` riscritto come legacy (le consegne di prova usano la funzione interna). 270 test verdi.
- **Confermate dal proprietario (27/11/2026)**: dimensione della rosa (4 + 3 per livello), soglia del 10% di cassa residua per l'avviso, orizzonte della previsione (sabato successivo, massimo 21 giorni), classificazione alla consegna senza tempo macchina.

## Fase 4 — simulazione economica della prima annata (27/11/2026, catalogo 2.14.0)

- Modello `packages/simulation/src/startup.ts`: starter kit (10 ha Nocellara, 30 anni) + €250.000, cinque strategie (fresco, basi DO/SV a stock, integrato HoReCa, microfrantoio, integrato + conferimenti NPC). Prezzi, costi, rese, capacità, finestre e domanda dal catalogo; calibri e fabbricati dalle funzioni del motore; ipotesi fuori catalogo dichiarate (B/I).
- `pnpm sim:startup` scrive `docs/simulations/startup-v3.5.1/{config.json,results.json,report.md}`: stesso seme e catalogo, stessi file (verificato con md5). Monte Carlo da 1.000 estrazioni, stress del §10.3, tre mercati: giocatore singolo, mondo simmetrico con 1.000 e con 10 attivi.
- Test `tests/unit/startup-sim.test.ts`: esempi §6.4/§10.3 ricalcolati al centesimo, riproducibilità, conservazione della massa, pool di sistema, finestra di raccolta.
- Esiti principali (dettaglio in `CONCLUSIONI.md`):
  - giocatore singolo: tutte in utile, integrato ~€192k, fresco ~€101k senza investimenti;
  - **mondo simmetrico a 1.000 attivi: tutte in perdita**, perché lo starter kit dà 70 t per attivo contro 8 t di riferimento del fresco mensa e 6,1 t di domanda finale mensa;
  - la cassa dell'integrato va sotto zero nel 9% delle annate;
  - l'olio a 6,20 €/L di catalogo (contro 7,80 del §10.2) rende marginale il microfrantoio;
  - con l'abbacchiatore solo il 58% del raccolto rientra nella finestra mensa.
- **Decisioni per il proprietario**: ritaratura di riferimenti e domanda oppure dello starter kit; prezzo dell'olio sfuso; avviso di deficit prospettico prima dei trattamenti (T36). Non è il gate §10.3 (1.000 imprese × 20 annate): resta da fare dopo queste decisioni.

## M9 — sprite del registro asset nelle scene (27/11/2026, manifest grafico 1.0.0)

- Registro del proprietario versionato in `docs/assets/Olive_Empire_Registro_Asset.csv` (269 codici). Manifest `apps/web/src/art/assets.ts` (`ASSET_MANIFEST_VERSION 1.0.0`): ogni sprite è legato a un codice del registro; gli sprite sono solo grafica (nessuna capacità, nessun nuovo oggetto acquistabile).
- Tavole 26/11 22:46 scontornate con `scripts/assets/process-sprites.py` → `apps/web/public/sprites/*.webp` (1,4 MB): ED06-S/M/L/XL (edificio), ST03 (fusto rosso 220 L chiuso), VS06 (cassone 240 kg pieno), UL00-B e UL00-D (ulivo generico), LN01/LN02 (viste d'insieme delle linee, **fuori registro**, marcate `registry: false`).
- Piazzale: edificio come sprite per taglia grafica (in costruzione: desaturato + ponteggi); fusti pieni/in lavorazione e cassoni pieni come sprite, parziali/vuoti/da pulire restano procedurali; silos spostati sul piazzale; legenda con stato reale delle macchine (totale, in lavoro, guaste).
- Ulivi: sprite B (5–10 anni) e C/D (15+ anni, scalato con l'età), tinta gialla col calo di salute; fascia A (1–3 anni) resta procedurale.
- Scheda stabilimento: vista d'insieme della linea olio/mensa mostrata **solo** se lo stabilimento ha macchine di quella linea, con didascalia delle macchine reali.
- Mancano (fallback procedurale o ED06 come variante): ED01–ED10 diversi da ED06, ulivi per cultivar UL01–UL08, VS01–VS05, macchine singole FR/OM/CF. Lo sprite degli ulivi mostra frutti anche fuori stagione: da sostituire con varianti con/senza frutti.

## M0 — aggiornamento del catalogo senza reset (26/11/2026, migrazione `0015`)

- `upgradeWorldsToCurrentBalance`: all'avvio di API, worker e demo ogni mondo su una versione di catalogo precedente passa alla versione del codice in una transazione. I riferimenti ai cataloghi versionati (regioni, cultivar, sistemi d'impianto, vivaio, terreni, categorie, tariffe) vengono riportati alle righe equivalenti per chiave naturale; le voci senza equivalente restano sulla riga storica. Cassa, ledger, scorte, contenitori e lavorazioni non cambiano. Registro immutabile `world_balance_upgrades`; operazione idempotente.
- La demo (locale e ospitata) non azzera più la partita al cambio di catalogo: si riparte da zero solo con `--reset` esplicito.
- Test: mondo su catalogo «0.0.0-legacy» aggiornato, nessun riferimento rimasto alla versione vecchia, cassa e massa invariate, riconciliazione ok, seconda esecuzione senza effetti, mondo che continua a girare.

## M1c — agricoltori NPC, conferimento del sabato e credito commerciale (26/11/2026, catalogo 2.14.0, migrazione `0018`)

- **Rete di agricoltori (§6.2, I/B)**: 24 agricoltori persistenti per regione abilitata (superfici 0,5–80 ha secondo la distribuzione §6.2, cultivar della regione, metodo di raccolta per superficie). Produzione dell'annata generata una sola volta e salvata (`farmer_seasons`): kg da resa di catalogo × 0,70–1,10, Q mensa e Q olio con la penalità del metodo solo sulla mensa, 80% conferito come mensa per le cultivar idonee, distribuzione dei calibri dal peso del frutto. Nessuna rigenerazione per refresh o acquirente.
- **Convocazione (§6.1)**: categorie intere mensa, olio o entrambe (mai calibri o frazioni, T31); vincolo univoco (agricoltore, annata, categoria) → un acquirente per categoria, massimo due distinti; «entrambe» atomica (T02). Prezzo congelato alla convocazione dalle quotazioni ufficiali; spazio di magazzino verificato prima, compresi gli arrivi già convocati; annullamento tracciato prima della consegna.
- **Consegna del sabato** (08:00, o subito se convocato dopo, entro sabato) in stabilimento, senza trasporto: mensa = lotto da crivellare con i soli calibri idonei al prezzo mensa; olio = olio + sottocrivello al prezzo olio; il sottocrivello non convocato resta all'agricoltore (T29: 25,5 t × 2,25 = € 57.375, 4,5 t olio × 1,30 = € 5.850; entrambe € 63.225, T30).
- **Credito (§6.3, B)**: affidabilità commerciale iniziale 65 (colonna `companies.commercial_reliability`); anticipo per fascia (≥90 20%, ≥75 30%, ≥60 50%, ≥40 70%, sotto 100%) o pagamento immediato; saldo mercoledì (+4 giorni) con anticipo ≥ 50%, altrimenti giovedì (+5). Registrazioni: D1200 fattura / A1000 anticipo / A2000 debito; saldo D2000 / A1000, nessun nuovo costo o ricavo (T32). Saldo automatico ogni ora anche offline, una sola volta (T33); scaduto persistente, −10 di affidabilità una sola volta, ritentato ogni ora, estinto senza duplicazioni al ritorno della cassa (T34); +2 per saldo puntuale. Plafond (prototipo B): 50% di (cassa disponibile + scorte − debiti aperti), contando anche l'esposizione delle convocazioni non ancora fatturate; oltre il plafond la convocazione a credito è rifiutata (T35).
- API: `GET /farmers`, `POST /farmers/:id/bookings`, `POST /conferments/:id/cancel`, `GET /conferments`, `POST /payables/:id/pay`. Interfaccia «Agricoltori» (area Stabilimento): elenco con superficie, cultivar, metodo, Q mensa/olio, kg stimati per categoria e disponibilità; selettore non convocare / mensa / olio / entrambe; riepilogo con fattura stimata, anticipo e saldo; scadenzario con convocazioni, saldi e «Paga ora».
- Test `farmers-v351.test.ts` (T02, T29–T35); 256 test verdi; mondo demo 2.13.0 → 2.14.0 senza reset; verifica nel browser senza errori.
- Completato il 27/11/2026: vedi «M1c — chiusura».

## M1b.3 — ordine commerciale di produzione, confezionamento facoltativo (26/11/2026, migrazione `0017`)

- **Un solo avvio dalla base matura (§8.3–8.4)**: `production_orders` con le sottofasi tecniche; ricette DO intere / DO schiacciate / SV intere / SV denocciolate / SV denocciolate condite / patè SV. Il server avvia ogni fase come operazione ordinaria (stessi costi, capacità, tick, contabilità e scheduler) sull'**output effettivo** della fase precedente, alla fine della fase precedente. Nessuna nuova maturazione, nessun autorepeat; le fasi tecniche non sono ordini Premium.
- **Confezionamento facoltativo** (decisione del proprietario): integrato nell'ordine oppure no; senza, il prodotto resta sfuso e si confeziona poi con un ordine autonomo (T11). Le intere senza confezionamento non generano un ordine (sono già vendibili sfuse).
- **T09**: 100 secchielli da 15 kg di DO schiacciate → base calcolata a ritroso 1.530,613 kg (resa 0,98), schiacciatura e confezionamento a mano concatenati, 100 unità, la base non usata resta in magazzino.
- **Pausa e ripresa**: se una fase non può partire (macchina mancante o guasta, cassa, packaging) l'ordine va in pausa con il motivo e notifica; «Riprendi» riparte dall'output già prodotto. Un savepoint impedisce che un avvio fallito annulli il tick che ha prodotto l'output. Interrompere una fase mette in pausa l'ordine.
- Macchine scelte per fase o, in mancanza, la migliore pronta dello stabilimento; errore esplicito se manca la macchina.
- API: `POST /production-orders/quote` (preventivo reale della prima fase e rese delle successive), `POST /production-orders`, `GET /production-orders`, `POST /production-orders/:id/resume`. Interfaccia: pannello «Ordini di produzione» in Stabilimento con fasi e stato, dialogo con base, prodotto, kg, confezionamento facoltativo (formato, linea/banco/contoterzi, numero di confezioni).
- Limiti: fasi sequenziali (nessuna sovrapposizione in pipeline); il preventivo delle fasi successive è una stima dalle rese (costo definitivo all'avvio della fase); un ordine per una sola base alla volta.
- Test: T09 e T11 nel file v3.1/v3.5.1; 251 test verdi; verifica nel browser del dialogo senza errori JavaScript; mondo demo 2.12.0 → 2.13.0 senza reset.



## Decisione del proprietario (26/11/2026, catalogo 2.13.0): calibri consigliati, non obbligatori

- I calibri per dolcificata e sivigliana sono una **raccomandazione** per la resa migliore, non un vincolo: si può fare la dolcificata con calibri più piccoli e la sivigliana con calibri più grandi. Fuori raccomandazione la resa del trattamento è ridotta: × 0,94 (proposta B da confermare) → DO 0,846, SV 0,799. Il preventivo avvisa e indica la resa; il calibro d'origine resta tracciato.
- Restano obbligatori il contenitore del metodo (DO fusti rossi, SV silos PRFV) e le lavorazioni finali per base (schiacciatura DO, denocciolatura SV). Superior e Small restano olive da olio (§7, T05).
- Commesse: la distribuzione per classe resta quella del documento (DO → Grandi; SV → Medie/Piccole); una dolcificata da calibri medi si vende a stock, sul secondario o in commesse della sua classe se presenti. Da decidere se dare domanda DO anche alle classi Medie/Piccole.

## M1b.2 — commerciale della mensa senza segmenti, listini e classi (26/11/2026, catalogo 2.12.0)

- **Listino §9.1 (B)** in `tableCommerce`: stock / Ho.Re.Ca. / retail per kg sgocciolato — DO intere 3,80/5,00/8,50; DO schiacciate 4,30/5,80/10,00; SV intere 3,60/4,80/8,00; SV denocciolate 5,20/6,50/12,00; SV condite 6,20/7,80/14,00; patè 8,50/11,00/19,00. Riferimenti del secondario (stock e Ho.Re.Ca.) riallineati; i confezionati al dettaglio usano il retail × riferimento di calibro dello stock.
- **Prezzo commessa (§9.2–9.3)**: base del canale (retail per le confezioni al dettaglio; Ho.Re.Ca. per sfuso e ristorazione; stock per grossisti, importatori e formati industriali) × **una sola** classe (Grandi 1,25, Medie 1,00, Piccole 0,80, patè 1) × **un solo** fattore qualità continuo (50–64 0,80; 65–75 1; 76–85 1,05; 86–92 1,20; 93+ 1,35; sotto 50 inidoneo) × certificazione × mercato × (1 − sconto volume × 0,85).
- **Commesse per classe (T13–T15)**: righe con classe aggregata e tutti i calibri della classe (più lotti per ordine, qualità minima verificata su ogni lotto come prima); DO solo Grandi, SV Medie 75% / Piccole 25%, patè senza classe; Superior/Small mai. Nessun requisito di design o reputazione per la mensa; qualità minima quotata estratta (I: 50/65/76/86/93 con pesi 15/35/30/15/5).
- **Domanda §9.4 (B)**: 1.900 + 1.200 + 500 + 1.600 + 600 + 300 = 6.100 t per 1.000 attivi, nessun segmento (la chiave interna «standard» è solo il contenitore del budget). Le commesse già pubblicate restano alle condizioni originali.
- **Lavorazioni (T17)**: per olive trattate e patè nessun segmento di lavorazione (nessun malus di capacità o sovrapprezzo, nessuna perdita di qualità di segmento); il packaging usa la fascia unica ex Standard. Le fasce dell'olio restano.
- Interfaccia commesse: la riga mostra «Classe Grandi/Medie/Piccole» o «Senza calibro» al posto del segmento.
- Test: commerce unit riscritti (classi ammesse, prezzo 5,00 × 1,25 × 1,20 = 7,50, fattori qualità, Superior escluso). 248 test verdi. Mondo demo 2.11.0 → 2.12.0 senza reset, nuove commesse per classe verificate.
- Ancora legacy: i formati di packaging delle olive mantengono i codici per fascia (Economy/Premium acquistabili) per non invalidare scorte e referenze esistenti; da restringere alla fascia unica con migrazione delle referenze.

## M1b.1 — basi DO/SV in un solo avvio, contenitore obbligatorio e whitelist dei calibri (26/11/2026, catalogo 2.11.0, migrazione `0016`)

- **Due basi alternative (§8.1–8.2, B)**: `treatment_do` dolcificata nei fusti rossi da 220 L (150 kg utili, €35), 21 h, resa 0,90, €0,070/kg; `treatment_sv` sivigliana nei silos in vetroresina, 49 h, resa 0,85, €0,115/kg. Un solo avvio dal carico alla base matura; tariffe comprensive di soda, sale, acqua, aromi e lavoro (nessuno stock separato; la ripartizione mostra solo quantità equivalenti). Fattore operativo del contenitore sulla sola quota lavoro/energia. Nessun segmento mensa sulla base: la qualità resta quella in ingresso. Durata DO provvisoria segnalata nel preventivo.
- **Contenitore obbligatorio (T07)**: DO solo fusti rossi 220 L, SV solo silos PRFV; rifiuto esplicito altrimenti. **Calibri (§7)**: consigliati DO Super Mammouth…Giants, SV Extra Jumbo…Large (vedi decisione del proprietario: non obbligatori). Il contenitore resta occupato fino al prelievo; nessuna uscita prima della fine (verificato a metà ciclo).
- **Lavorazioni finali (§8.2)**: schiacciatura solo della dolcificata (0,98, €0,040); denocciolatura con selezione inclusa solo della sivigliana (0,82, €0,080); condite e patè solo dalle denocciolate SV. Nuovo prodotto e famiglia `olive_dolcificata` (formati, secondario, riferimenti stock €3,80 / Ho.Re.Ca. €5,00, domanda provvisoria 1.900 t/1.000 attivi fino ai listini per classe).
- **Legacy**: la deamarizzazione separata non si avvia più; i contenitori già deamarizzati possono completare la maturazione storica; i prodotti esistenti restano leggibili e vendibili. Mondo demo aggiornato 2.10.0 → 2.11.0 senza reset (8.940 riferimenti).
- Interfaccia: ricettario DO/SV, azione «Avvia dolcificata/sivigliana» secondo il contenitore, barra della filiera e calendario allineati.
- Test v3.1 riscritti sulla nuova catena (silo M SV 10 t → 8.500 kg a €1.150; fusti rossi DO → schiacciatura; SV → denocciolatura 697 kg; riuso e vendita del fusto rosso; programmazione Premium; due worker a fine ciclo). 247 test verdi.
- **Restano in M1b**: ordine commerciale integrato (DAG di sottofasi con confezionamento integrato o successivo, T09–T11, T19–T20); rimozione dei segmenti mensa, listini §9.1, classi Grandi/Medie/Piccole, commesse per classe (T13–T17).

## UX v3.5.1 — design system e prime schermate (26/11/2026, M9 anticipata + M10 parziale)

Su richiesta del proprietario («prediligi la UX, usa come spunto le immagini»), M1b passa dopo questa tranche. Riferimenti: tavole del progetto (cartella uliveto, stabilimento isometrico, frantoio, edifici S/M/L/XL, piazzale, contenitori, packaging). Nessun numero copiato dalle tavole: tutto viene dal server.
- **Design system (§2.1)**: token della palette B (verde profondo, ulivo, foglia argentata, pietra, terracotta, oro, rosso, acciaio, antracite), Cinzel per marchio e titoli, Inter per testo e numeri, pannelli con ombra leggera.
- **Navigazione (§2.4)**: topbar con le aree Dashboard, Uliveti, Stabilimento, Magazzino, Mercato, Finanze, chip annata/giorno/ora server e cassa; menu laterale con le schermate dell'area, l'elenco contestuale (es. appezzamenti) e la banda dell'annata. «Fornitori» non compare finché non esiste (M16). Responsive: aree in riga scorrevole sotto i 860 px.
- **Dashboard**: indicatori di liquidità, uliveti (ha, piante, raccolto atteso), operazioni in corso/bloccate, scorte; mappa con ulivi a chioma argentata.
- **Cartella uliveti (§3.1, §5.3)**: intestazione con dati dell'impianto e cassoni (in unità da 240 kg), KPI (salute, produzione prevista con intervallo o potenziale prima della fioritura, qualità mensa/olio con raccolta manuale e quota idonea, riserve), indicatori principali, fattori della resa, previsione pezzature per massa (mensa / sottocrivello), dettaglio del raccolto (peso mediano, kg per pianta e per ettaro, resa in olio, valore indicativo come mensa e come olio ai prezzi correnti), doppia qualità per metodo di raccolta con soglie, avvisi solo da dati reali (acqua, nutrizione, malattie, cassoni, potatura, protezioni), ulivo 2.5D procedurale per età (stadi 1–3, 5–10, 15–40, 80+) e salute, lavorazioni.
- **Backend**: `harvestOutlook` è l'unica funzione per l'esito della raccolta, usata sia dal tick di raccolta sia dalla cartella (nessun calcolo parallelo); il DTO degli appezzamenti espone `state.outlook`.
- **Stabilimento (§2.2)**: scena isometrica SVG per stabilimento con edificio a taglia grafica dai m² (S/M/L/XL, solo grafica), interno visibile, tetto in coppi o lamiera, fotovoltaico decorativo sugli alimentari, macchine con stato (in lavoro, guaste), silos in vetroresina e inox con livello reale, fusti rossi su pallet per stato (pieni, in lavorazione, vuoti, da pulire) e cassoni da 240 kg dalle olive fresche in magazzino; oltre soglia la legenda dà il conteggio esatto. Barra della filiera (mensa e olio) con lavorazioni in corso e scorte per fase, clic per avviare dal dialogo unico.
- Limiti: scene in SVG procedurale, non sprite PixiJS da asset dedicati (servono asset isolati, §2.3); frantoio come linea di macchine non ancora disegnato nella scena; nessun mockup statico.
- Test: 247 verdi, verifica nel browser (Chrome headless 1440×1000) di Dashboard, Uliveti e Stabilimento senza errori JavaScript.

## M1a — doppia qualità, raccolta, mercato del fresco a due categorie, crivellatura (26/11/2026, catalogo 2.10.0)

Aggiornamento dei mondi esistenti senza reset (M0): la demo locale è passata da 2.9.0 a 2.10.0 con 2.379 riferimenti rimappati, cassa, scorte e lavorazioni invariate; avanzamento di un'annata completa verificato.
- **Raccolta (§5.2, B)**: `harvestMethods` con `tableQualityDelta` / `oilQualityDelta`: manuale 0/0, abbacchiatore −10/0, scuotitore −25/0, scavallante −40/0. Q mensa 95 → 70 con lo scuotitore, Q olio 96 invariata. Soglie: mensa ≥ 50, olio ≥ 40 (I, invariate).
- **Mercato del fresco (§6.5, B)**: `freshMarket` con due sole categorie, mensa €2,25 (8.000 t/1.000 attivi) e olio €1,30 (12.000 t/1.000 attivi); nessun moltiplicatore di calibro o di qualità (rimosso `freshFactor`). Produzione mondiale contata per categoria a partire dalle righe per calibro esistenti (calibri fino a Large → mensa; Superior, Small, olio → olio). Pool di domanda/stock creati in modo idempotente anche a metà annata dopo l'aggiornamento. Al cambio di listino il primo prezzo non viene smussato dal vecchio.
- Vendita «mensa» di un lotto non crivellato: il compratore classifica, la quota idonea è pagata al prezzo mensa, il sottocrivello al prezzo olio corrente (due righe di scambio). Superior/Small e lotti da olio solo «olio». L'idoneità olio usa la qualità olearia del lotto (`oilQualityOf`), anche in frantoio.
- Acquisto «mensa» dal sistema: lotto non crivellato con distribuzione latente deterministica dei calibri (`freshMarket.systemLot`, I), stessa regola di prezzo. Conferimento dai produttori (transitorio fino a M1c): stock della categoria mensa, calibri idonei a prezzo mensa, Superior/Small a prezzo olio, nessun fattore qualità.
- **Crivellatura (§7)**: i calibri idonei (Super Mammouth…Large) restano lotti per calibro; Superior e Small confluiscono in un unico lotto fresco da olio (`undersize`, qualità olearia conservata, lineage), molibile o vendibile all'olio. Le lavorazioni da mensa accettano solo calibri idonei, anche per i lotti legacy Superior/Small. La crivellatura propria richiede il lotto nello stabilimento; quella contoterzi resta un servizio industriale esplicito.
- API `/market/official/prices` espone le regole di idoneità dal catalogo; magazzino e mercato mostrano due categorie e la ripartizione mensa/olio.
- Test: `v351-m1a.test.ts` (T01, T03, T04, T05, T06 + vendita mista e riconciliazione); riallineati `farm`, `growers`, `industry` (raccolta per mensa con abbacchiatore), unit di qualità ed economia v3.1 (prezzo del fresco mensa unico). 247 test verdi (vendita del test M2 robusta alla qualità da mensa vicina alla soglia con lo scuotitore).
- Provvisori da confermare: coefficienti di penalità, distribuzione latente dello stock di sistema, prezzi/riferimenti delle due categorie.

**Prossima milestone: M1b** (dopo la tranche UX) (DO in fusti rossi / SV in silos PRFV, whitelist dei calibri, ordine commerciale integrato, rimozione dei segmenti mensa, listini e commesse per classe).

## Aggiornamento v3.1: produzione artigianale e industriale delle olive da mensa (26/11/2026, catalogo 2.9.0, migrazione `0014`)

Precedenza: v3.1 prevale su v2.9 e sul catalogo v3.0 dove incompatibili; filiera olearia, prezzi commerciali e motore finanziario invariati. **Salvataggi non conservati** (decisione del proprietario): nessuna conversione delle vecchie vasche; la demo riparte da zero al cambio di catalogo. Il test 9 «migrazione su salvataggio preesistente» non si applica per questa scelta; il resto del test 9 è coperto.

**Contenitori multifunzione (§2)**
- `fiberglass_tank` (TABLE_OLIVE_FIBERGLASS_TANK) S/M/L/XL: 2 / 10 / 40 / 100 t utili, €1.500 / 5.000 / 16.000 / 35.000, ingombro M 8 m², installazione 3% (classe silos e vasche). Sostituisce vasche di trattamento e fermentazione (eliminate dal catalogo). Diventa un contenitore a installazione finita.
- **Fusti alimentari riutilizzabili** 50–250 kg nominali, €12 / 19 / 26 / 32 / 38, utile 70% (35–175 kg). Si comprano in quantità (`POST /facilities/:id/drums`); ogni fusto è un contenitore fisico con ubicazione propria dentro il magazzino, di cui occupa lo spazio (tara + olive + liquido). Valore a 1230 una sola volta; il riuso non costa nulla.
- Ogni contenitore registra tipo, taglia, capacità utile, volume lordo, tara, liquido, fattore operativo, stato e lavoro in corso (`container_instances`, `container_jobs`). Fattori sulla sola quota lavoro/energia: silos 1,10 / 1,00 / 0,85 / 0,70, fusti 1,30.
- Stati: `EMPTY_CLEAN → RAW_STORED → DEBITTERING → DEBITTERED → CURING → CURED_STORED → EMPTY_DIRTY → CLEANING → EMPTY_CLEAN`. Un contenitore, un lotto: nessuna miscelazione e nessun secondo lotto nella capacità impegnata. Il prelievo parziale riduce la massa e lascia il contenitore occupato; svuotato (da qualunque percorso: lavorazione, vendita) torna sporco tramite trigger nello stesso commit.
- **Fusto ceduto con la merce**: se una vendita (mercato ufficiale, secondario, commessa) svuota un fusto di lavorazione, il fusto esce dallo stock e il suo valore va al costo del venduto (5000 ↔ 1230). I silos non si cedono mai.
- I fusti di vendita (formati «fusto … kg») si riempiono con fusti riutilizzabili puliti della stessa taglia, non con imballaggi a perdere: il valore del fusto passa alla confezione.

**Nuova sequenza (§3)**
- Crivellatura → **carico** (lavaggio e selezione €0,030/kg una sola volta + movimentazione manuale 600 kg/h per operatore × €20/h × indice salari × fattore del contenitore) → **deamarizzazione** 2 h (resa 95%) → **salamoia e maturazione** 24 h (resa 17/19 → 85%) nello stesso contenitore → conservazione fino al prelievo. Le fresche in attesa continuano a deteriorarsi.
- Costi di fase sul budget aggregato riferito ai kg di olive fresche iniziali (attributo `freshPerKg` sul lotto): deamarizzazione €55/t (60% consumabili: soda equivalente 80%, acqua 20%; 40% lavoro ed energia), maturazione €60/t (65% consumabili: sale 70%, acqua 30%; 35% lavoro ed energia). Lavoro 75% / energia 25% della quota non consumabili. Fattore del contenitore solo su lavoro ed energia, indice salari solo sul lavoro. Quantità equivalenti mostrate nel preventivo (kg di soda, m³ d'acqua, kg di sale, kWh, ore di lavoro attivo). Nessun avviamento delle vecchie vasche, nessuna BOM sommata al budget. Su silo M a indice 100: 1.000 kg → €25 + 30 + 55 + 60 = **€170/t**.
- **Schiacciatura** (€0,040/kg, resa 98% → 833 kg) e **denocciolatura** (€0,060/kg, selezione ottica facoltativa €0,020/kg, resa 82% → 697 kg) solo su olive intere già trattate e maturate, prelevate dai contenitori o dal magazzino. Rifiutate su fresche e su deamarizzate. Eliminati il prodotto «deamarizzate schiacciate da maturare» e la seconda maturazione di 12 h. Condite e patè invariati.
- Pulizia: fusto 0,1 h, 0,05 l di detergente, 0,02 m³ d'acqua; silo S/M/L/XL 0,5/1/2/4 h, 1/2/5/10 l, 0,5/1,5/5/12 m³ (B). Costo a 5500.

**Lavoro manuale e retail (§4–§5)**
- `manual_bulk_station` (banco manuale): €750, 6 m², 12 annate, installazione inclusa; un operatore per banco. Secchielli 5/10/15 kg: 60/45/35 all'ora; fusti 50–250 kg: 12/8/6/5/4 all'ora. Costo = ore × €20 × indice salari, un solo addebito, packaging a parte; nessun avviamento e nessun fattore di segmento. Esempio verificato: 20 secchielli da 15 kg = 34,29 min, €11,43 + €64 di packaging.
- Retail solo industriale: il backend rifiuta vasetti e vaschette a mano. **RETAIL_TRAY_SEALER** S/M/L/XL €8.000 / 22.000 / 55.000 / 120.000, 500 / 2.000 / 6.000 / 15.000 vaschette/h, 6 / 12 / 25 / 50 m², nessuna tappatrice vasetti. Vaschette 150/250/500 g (packaging €0,25–1,05), €0,09/unità; contoterzismo €0,20/unità escluso packaging. Le vaschette competono per la stessa domanda della famiglia.
- Confezionamento industriale di secchielli e fusti invariato (€0,35 e €1,50).

**Motore, API e interfaccia**
- Nuovi processi `table_load`, `debittering`, `fermentation`, `container_cleaning` (questi tre lavorano i contenitori scelti: `containerIds`), parametri `operators`, `mode` (`manual` / `machine` / `contractor`), `opticalSelection`. Il preventivo restituisce `details` con la scomposizione del costo. Il calendario premium programma anche le fasi in contenitore.
- Industria: nello stabilimento la tabella «Fusti e silos per olive da mensa» con batterie di silos e gruppi omogenei di fusti (stato, contenuto, cultivar, calibro, qualità, liquido, timer) e azioni contestuali (Carica, Deamarizza, Salamoia e maturazione, Pulisci, Preleva); acquisto dei fusti. Dialogo di avvio con stabilimento e gruppo di contenitori, operatori, banco manuale o macchina, contoterzista per le vaschette, selezione ottica, dettaglio dei costi. Schema dell'impianto con silo in vetroresina e linea artigianale (banco) distinta dalla linea industriale. Ricettario riscritto con la nuova sequenza.
- Magazzino: i lotti nei contenitori compaiono con il nome del fusto o del silo.

**Proposte mie (B/I) da validare**: tariffa e portate manuali (dal documento, B); liquido di processo 0,40 l/kg e volume lordo dei silos = utile ÷ 0,70; ripartizione interna dei consumabili (soda 80%, sale 70%) e lavoro/energia 75/25; costi e tempi di pulizia; un ciclo per contenitore al giorno nella simulazione economica; contoterzista vaschette 3.000/h con 1 h di preparazione; kW della termosigillatrice; nessun costo di preparazione alla spedizione per il fusto venduto intero (TBD).

## Correzione: avanzamento della demo bloccato (26/11/2026, segnalazione del proprietario)

- **Evento orfano dopo un riavvio**: se Render riavvia o sospende la demo durante un avanzamento, un evento restava «in esecuzione» con il lease a un istante di gioco futuro. Le barriere (prezzi ogni 3 ore, chiusura e apertura dell'annata) aspettavano quell'evento e il mondo sembrava fermo. All'avvio la demo rimette in coda gli eventi orfani (`requeueOrphanedEvents`); nessun effetto duplicato, perché handler e completamento stanno nella stessa transazione.
- **Rallentamento di annata in annata**: lo stock invenduto dei fornitori NPC si accumulava e veniva ripubblicato lotto per lotto ogni 3 ore (NPC_DECISION da ~220 ms a 785 ms dopo 8 annate; un giorno di gioco da 2,5 a 7 s in locale, molto di più su Neon). Ora all'apertura dell'annata l'invenduto delle annate precedenti esce al costo (neutro sul risultato, nessuna imposta, nessuna moneta creata): l'offerta resta il programma dell'annata, come da §16. Dopo 11 annate un giorno di gioco torna a ~2,5–3 s.
- **Connessioni remote**: pool con keep-alive TCP, timeout di connessione, `statement_timeout` e `query_timeout` nella demo; i client con la connessione persa vengono distrutti invece di tornare nel pool. Una connessione caduta diventa un errore leggibile, non un'attesa infinita.
- **Ciclo di eventi**: oltre 25.000 eventi in un passo di 6 ore la demo si ferma con un messaggio che indica i tipi di evento, invece di girare all'infinito.
- Nota: dopo `pnpm build:web` la demo va riavviata (i file statici sono indicizzati all'avvio).

## Demo a turni (26/11/2026, migrazione `0009`)

- `pnpm demo` avvia in locale un mondo «Demo Mediterraneo» con lo stesso codice del gioco. L'unico requisito è Node 22 con pnpm: PostgreSQL 17 è incorporato (`embedded-postgres`) e i dati restano in `.demo/`.
- Il tempo di gioco è fermo. Una barra in testa all'area di lavoro lo fa avanzare di +20 min, +1 ora, +6 ore, fino alla fase successiva o alla nuova annata.
- Il server elabora gli eventi dovuti a passi di 6 ore (`drainDue`), nello stesso ordine del worker reale. L'istante di gioco è salvato: al riavvio si riprende da lì.
- Solo nella demo:
  - attivazione del premium dall'interfaccia (calendario);
  - nessuna diffusione WebSocket: dopo ogni avanzamento l'interfaccia ricarica lo stato;
  - commit asincrono del database.
- Il clock virtuale resta vietato in produzione.
- All'avvio un database rimasto acceso da una chiusura brusca viene fermato. Guida per il proprietario in `DEMO.md`.
- Ottimizzazione emersa dalla demo: il ritiro di un ordine del secondario annulla il suo evento di scadenza (nuovo stato `cancelled` degli eventi programmati). Gli eventi elaborati in un'annata sono scesi da circa 7.000 a meno di 500. Un giorno di gioco richiedeva circa 5 s; con il catalogo 2.1.0 circa 3,2 s (vedi ottimizzazione NPC).
- Correzione: senza referenza, il confezionamento usa la fascia di packaging del segmento se è in magazzino, altrimenti la fascia disponibile più vicina. Prima poteva fermarsi con «Nessuna quantità lavorabile» quando l'olio scendeva in Economy.
- **Demo ospitata** (26/11/2026, scelta del proprietario: Render + Neon): con `DATABASE_URL` la demo usa un PostgreSQL esterno invece di quello incorporato e ascolta su `PORT` da tutte le interfacce. L'istante di gioco e la versione del catalogo sono salvati nel database (`demo_meta`), quindi sopravvivono ai riavvii di un disco non persistente; a catalogo cambiato lo schema viene azzerato. `render.yaml` (blueprint, piano gratuito, Francoforte) e la guida `HOSTING.md`. Verificata in locale contro un PostgreSQL esterno (avvio, avanzamento, ripresa dell'istante dopo il riavvio, azzeramento a catalogo cambiato); non ancora provata su Render.
- Controllo della porta prima di toccare i dati e comando `pnpm demo:stop` per chiudere una demo già accesa.
- Avanzamento in background (26/11/2026, segnalazione del proprietario «si è buggato l'avanzamento turno»). La richiesta torna subito (202). L'interfaccia segue l'avanzamento ogni secondo, con percentuale ed eventi elaborati, e alla fine ricarica il mondo. L'istante di gioco si salva a ogni passo di 6 ore. Mentre il mondo avanza, i comandi che lo modificano rispondono «attendi» (409). Una simulazione lunga su database remoto (Render + Neon) non viene più interrotta dai timeout del browser o del proxy, e il pulsante non resta bloccato su «simulazione già in corso». Dopo aver ricaricato la pagina, la barra torna a seguire la simulazione in corso.
- Verificata con un'annata completa via API (acquisto, potatura, raccolta, chiusura e apertura dell'annata 2) e nel browser.

## Schema animato dell'impianto (26/11/2026, richiesta del proprietario)

- In ogni stabilimento l'elenco delle macchine è sostituito da uno **schema dell'impianto** (SVG, `apps/web/src/components/PlantView.tsx`): magazzino di ricevimento a sinistra con il livello di riempimento e le macchine installate lungo la **linea olio** (lavatrice, frangitore, gramola, decanter, separatore, microfrantoio, silos, imbottigliatrice, tappatrice) e la **linea mensa** (calibratrice, schiacciatrice, vasche, denocciolatrice, trituratore, miscelatore, dosatrice, tappatrice vasetti, pastorizzatore).
- Ogni macchina ha un disegno proprio che **si anima quando lavora** (ingranaggi e rulli che girano, vagli che vibrano, bottiglie sul nastro, bolle nelle vasche, calore nel pastorizzatore); nelle condotte il prodotto scorre fra le macchine della stessa lavorazione, dal frantoio al silos e dal silos all'imbottigliatrice.
- Su ogni stazione: barra di avanzamento della lavorazione (quantità lavorata per le continue, tempo del ciclo per le vasche), percentuale, barretta dello stato d'usura, contorno tratteggiato in installazione o manutenzione, rosso se guasta o bloccata. I silos mostrano il livello e il colore della classe dell'olio.
- Clic (o Invio) su una macchina: dettaglio con stato, usura e capacità, lavorazione in corso con kg lavorati e fine prevista, contenuto del silos, e le azioni «Avvia …» e «Manutenzione».
- Le macchine di linea (per esempio la tappatrice dell'imbottigliatrice) risultano occupate dalla lavorazione che le usa. Animazioni disattivate con «riduci movimento» del sistema.

## Decisioni del proprietario applicate (26/11/2026): ricettario e conferimento dai produttori della zona

**Ricettario** in testa alla sezione Industria (pieghevole): per ogni lavorazione cosa entra, con quali macchine (anche le linee alternative e il contoterzista), cosa esce, rese, tempi di ciclo, qualità minima, olio come ingrediente e costo per kg o unità dal catalogo. I numeri vengono dal server, quindi seguono ogni modifica del catalogo.

**Conferimento dai produttori della zona** (nuovi endpoint `GET growers/offer`, `POST growers/deliveries`, `POST growers/deliveries/:id/return`)
- Chi trasforma senza campi propri può farsi portare dai contadini olive da mensa **non calibrate** nel magazzino del proprio stabilimento, durante la raccolta da mensa (giorni 4–5,6). Le crivella con la propria calibratrice (o con il contoterzista) e le **paga al produttore calibro per calibro** man mano che la crivellatura le separa. Così ottiene tutte le pezzature e la calibratrice ha un ruolo anche per chi non è integrato verticalmente.
- Le olive vengono dallo stesso stock dei produttori NPC del mercato ufficiale (nessuna offerta in più): la miscela dei calibri segue lo stock residuo di ciascun calibro, che si riduce con il conferimento.
- Prezzo per calibro fissato alla consegna = quotazione ufficiale × fattore della classe di qualità delle olive conferite (qualità 85 → × 1,05). Nessun costo di trasporto: le portano i produttori.
- Alla consegna non si paga nulla, ma la cassa è impegnata per l'importo stimato. A ogni tick di crivellatura i kg di ogni calibro sono pagati (D1200 / A1000) e il valore entra nel lotto di quel calibro; finita la crivellatura la prenotazione si chiude.
- Le olive in conferimento non sono ancora del giocatore: non si vendono, non si moliscono, non si scartano. Si possono solo crivellare oppure **restituire** al produttore senza pagare nulla.
- Interfaccia: pannello «Olive dai produttori della zona» in Industria con quote e prezzi per calibro, quantità, stabilimento, spesa stimata e lotti in conferimento con «Crivella» e «Restituisci»; il Magazzino li indica come «in conferimento».
- Proposte mie da confermare: finestra uguale alla raccolta da mensa, qualità 85 dei conferimenti, stock condiviso con il mercato ufficiale, nessun trasporto a carico, olive restituite non tornate nello stock dei produttori.

## Milestone 5 — ampiezza, parte 2: mezzi agricoli propri (26/11/2026, catalogo 2.8.0, migrazione `0013`)

**Mezzi disponibili** (catalogo v3.0 «Farm Asset», prezzi B):

| Mezzo | Prezzo | Capacità | Vita | Serve per | Trattore |
|---|---:|---:|---:|---|---|
| Trattore usato | €15.000 | — | 8 | traina gli attrezzi; arriva al 75% di stato | — |
| Trattore compatto | €35.000 | — | 20 | traina gli attrezzi | — |
| Trattore professionale | €75.000 | — | 20 | traina gli attrezzi | — |
| Attrezzatura potatura | €2.500 | 0,5 ha/h | 8 | potatura | sì |
| Trincia | €5.000 | 2 ha/h | 10 | trinciatura | sì |
| Atomizzatore | €9.000 | 3 ha/h | 12 | trattamenti | sì |
| Spandiconcime | €4.000 | 4 ha/h | 12 | concimazione | sì |
| Abbacchiatore | €1.500 | 1.050 kg/h | 6 | raccolta agevolata | no |
| Scuotitore | €28.000 | 7.500 kg/h | 12 | raccolta meccanica | sì |
| Raccoglitrice scavallante | €230.000 | 24.000 kg/h | 15 | raccolta superintensivo | no (semovente) |

**Regole** (decisioni del proprietario del 26/11/2026 applicate)
- Si comprano scegliendo una regione di ricovero, sono pronti subito e **si usano su tutti gli uliveti dell'azienda**, in qualsiasi regione.
- Sono cespiti a 1530: si ammortizzano sulla vita del catalogo e fanno da garanzia per il finanziamento industriale.
- **Uso**:
  - nel preventivo «Esegue: contoterzista / mezzi propri» per potatura, trinciatura e raccolta agevolata o meccanica;
  - modalità «mezzi propri» per concimazione e trattamenti.
  - Il server sceglie l'attrezzo libero con lo stato migliore e, per gli attrezzi trainati, il trattore libero con lo stato migliore. Un trattore traina un attrezzo alla volta.
  - L'attrezzatura di potatura richiede il trattore (confermato).
  - Se manca qualcosa il preventivo spiega cosa serve.
- **Costo con mezzi propri**: manodopera × indice salari + materiali + **solo il carburante**. Al posto della quota mezzi del contoterzista si paga il gasolio a €1,10/l (v2.1 §5) per i litri/ora del mezzo che lavora (il trattore, o l'attrezzo se è semovente), maggiorato del 10–20% se il mezzo è usurato. Usura, manutenzione e ammortamento restano a parte.
  - Concimazione e trattamenti: manodopera €35 e €25 per ettaro (manuale §8) × indice salari, più carburante.
  - Esempio: trinciatura con trattore compatto, 7 l/h × €1,10 ÷ 2 ha/h = €3,85/ha invece di €50/ha di mezzi.
- Il trattore usato arriva al 75% di stato (confermato).
- La capacità è quella dell'attrezzo, ridotta dallo stato come per le macchine.
- **Usura, manutenzione e guasti** come le macchine degli stabilimenti:
  - usura di 0,25 punti per ora di lavoro, su attrezzo e trattore;
  - stesse fasce di rischio di guasto;
  - un guasto ferma la lavorazione, che riprende da sola a riparazione finita;
  - sotto il 20% il mezzo è fermo;
  - stesse manutenzioni a pagamento (percentuale del prezzo).
- **Interfaccia**:
  - in Agricoltura il pannello «Mezzi agricoli propri» mostra il parco con ricovero, capacità effettiva, stato, ore di lavoro, operazione in corso e manutenzione, e permette l'acquisto con i consumi di gasolio;
  - nel lancio delle lavorazioni c'è la scelta «Esegue».
- Non ancora presenti: rimorchio (trasporto con mezzi propri), vendita dei mezzi, leasing.
- Proposta mia da confermare: consumi orari (trattore usato 9 l/h, compatto 7, professionale 11, abbacchiatore 1, scavallante 25).

## Decisioni del proprietario applicate (26/11/2026, catalogo 2.7.0): cartoni, schiacciatura, interfaccia delle lavorazioni

- **Cartoni S / M / L** da 16 / 32 / 48 pezzi a €0,35 / €0,50 / €0,60:
  - sostituiscono i cartoni da 6/12 bottiglie e 12/24 vasetti del catalogo 2.6.0;
  - si usano solo per i prodotti al dettaglio fino a 1 kg o 1 l (bottiglie, vasetti, vaschette); lattina da 5 l, secchielli, fusti e IBC ne restano fuori;
  - la taglia si sceglie all'avvio, altrimenti si usa la prima disponibile in magazzino (M, poi L, poi S).
  - Pesi dei cartoni vuoti (0,25 / 0,40 / 0,55 kg): proposta mia.
- **Packaging**: bottiglie, vasetti, secchielli, fusti, taniche e IBC usano il listino del catalogo v3.0 §3 (uguale al v2.1). Le vaschette, assenti dal listino, restano alla proposta coerente del 2.6.0, circa metà del vasetto dello stesso peso.
- **Schiacciatura**:
  - la schiacciatrice lavora solo olive già deamarizzate; la deamarizzazione è il primo passo di ogni prodotto da mensa;
  - catena delle schiacciate: fresche calibrate → deamarizzazione (95%) → schiacciatura (massa invariata) → maturazione 12 h → 880 kg ogni 1.000 kg di fresche (resa complessiva invariata);
  - eliminato il prodotto «olive schiacciate fresche»; il lavaggio delle fresche si paga alla deamarizzazione.
- **Interfaccia**:
  - Agricoltura: l'elenco mischiava anche le lavorazioni industriali (errore). Ora contiene solo le sette lavorazioni in campagna, come schede con icona, il valore attuale del parametro che cambiano (nutrizione, salute, equilibrio, acqua, olive da raccogliere, stato della potatura) e una frase sull'effetto.
  - Centro operativo: lavorazioni divise in «In campagna» e «In azienda», con icona; nelle concluse c'è la colonna «Dove».
  - Ricettario: una scheda per ogni prodotto finito (olio, sivigliana, schiacciate, denocciolate, condite, patè) con il punto di partenza, i passaggi numerati, le macchine necessarie, la resa complessiva e le confezioni possibili con le loro macchine.
  - Dialogo di avvio: scelta del cartone S/M/L con prezzo e scorta in magazzino.

## Richiesta del proprietario applicata (26/11/2026, catalogo 2.6.0): confezionamento e imballaggio

**Macchine nuove**
- Dal catalogo v2.9 §2.3, prezzi e portate per taglia S / M / L / XL; ingombri dal catalogo v3.0:
  - riempitrice secchielli (kg/h) con chiuditrice secchielli (unità/h);
  - riempitrice fusti olive (kg/h);
  - riempitrice fusti e taniche olio (l/h);
  - riempitrice IBC (l/h);
  - incartonatrice (cartoni/h).
- **Termosigillatrice per vaschette**: non c'è nei documenti. Portate (1.250 / 4.000 / 12.500 / 30.000 vaschette/h), prezzi (€8.000 / 20.000 / 55.000 / 120.000), ingombro (12 m²) e kW sono proposte mie.
- Vita utile «TBD» nel catalogo: messa a 12 annate. Anche i kW sono proposte mie.
- La portata della linea si converte in confezioni/h:
  - kg/h o l/h ÷ contenuto della confezione;
  - cartoni/h × confezioni per cartone;
  - poi il minimo fra le macchine della linea.

**Formati nuovi** (codici storici di bottiglie, lattina e vasetti invariati)

| Formato | Prodotto | Packaging | Lavorazione | Costo operativo (v2.9 §1.8) |
|---|---|---|---|---|
| Vaschette 300 e 500 g | olive trattate | €0,18/0,28/0,45 e €0,22/0,34/0,55 (proposta mia) | termosigillatrice | €0,07 come bottiglie e vasetti |
| Secchielli 5 / 10 / 15 kg sgocciolati | olive trattate | Economy e Standard del v2.1 §3 | riempitrice + chiuditrice | €0,35 |
| Fusti 50–250 kg nominali | olive trattate | v2.1 §3 | riempitrice fusti olive | €1,50 |
| Taniche 10 / 25 l | olio | €3,50 / €6 | riempitrice fusti e taniche | €0,35 (proposta mia) |
| Fusti 50 / 100 / 200 l | olio | €18 / 30 / 45 | riempitrice fusti e taniche | €1,50 |
| IBC 1.000 l | olio | €180 | riempitrice IBC | €5 |

- Nei fusti di olive lo sgocciolato è il 70% del peso nominale (ipotesi del v2.9, configurabile): un fusto da 200 kg contiene 140 kg sgocciolati e pesa 211 kg lordi.
- **Cartoni** (v2.1 §3), obbligatori per bottiglie, vasetti e vaschette:
  - 12 bottiglie da 250/500 ml (€1,00);
  - 6 bottiglie da 750 ml e 1 l (€0,65);
  - 24 vasetti o vaschette fino a 300 g (€1,10);
  - 12 da 500 g e 1 kg (€0,70).
- Un cartone si apre alla prima confezione che ci entra e il suo valore passa nel lotto finito. L'abbinamento formato-cartone è una proposta mia.
- **Incartonamento**:
  - con l'incartonatrice costa €0,12 a cartone (v2.9 §1.8);
  - senza, si incartona a mano: 60 cartoni/h e €0,35 di manodopera a cartone × indice salari (proposta mia), così i piccoli non sono bloccati.

**Commerciale**
- I formati hanno una classe: dettaglio, ristorazione (secchielli, taniche) o industria (fusti, IBC).
- Canali e formati ammessi nelle commesse confezionate:
  - negozio, gourmet e GDO: solo dettaglio;
  - Ho.Re.Ca.: dettaglio e ristorazione;
  - grossisti: ristorazione e industria (ora anche confezionato);
  - importatori: tutte le classi.
- Secchielli, fusti e IBC solo nei segmenti Economy e Standard. Se il canale non ha un formato adatto alla famiglia, la commessa diventa di sfuso.
- Prezzo dei formati di ristorazione e industria:
  - riferimento sfuso Ho.Re.Ca. per secchielli e taniche;
  - riferimento industriale per fusti e IBC, e per l'olio;
  - non il listino al dettaglio.
- **Interfaccia**:
  - nuova riga «Confezionamento e imballaggio» nello schema dell'impianto, con i disegni animati delle nuove macchine;
  - ricettario e dialogo di avvio con le nuove lavorazioni, i formati e i cartoni;
  - acquisto di cartoni e contenitori quando c'è la linea che li usa.
- Test riallineati per l'incartonamento a mano: bottiglie e vasetti costano qualche centesimo in più (cartone e manodopera). La commessa premium di prova passa da €6,00 a €6,50 a bottiglia, altrimenti il margine stimato andava sotto zero.
- Proposte mie da confermare:
  - termosigillatrice e prezzi delle vaschette;
  - incartonamento a mano (60 cartoni/h, €0,35);
  - abbinamento formato-cartone;
  - costo delle taniche;
  - pesi dei contenitori vuoti;
  - canali per classe di formato;
  - prezzo da riferimento sfuso;
  - pallet e palletizzazione (€3, film €2,50) non ancora modellati.

## Decisione del proprietario applicata (26/11/2026, catalogo 2.5.0, migrazione `0012`): dotazione iniziale

- Ogni nuova azienda nasce con **€ 250.000 in cassa più una dotazione**: 10 ha di uliveto tradizionale di 30 anni (terreno medio, acqua media, pianura), con la cultivar tipica della regione, e un **magazzino di stoccaggio** da 200 m² coperti già operativo.
- Cultivar per regione: Sicilia Nocellara, Puglia Coratina, Andalusia Manzanilla, Alentejo Arbequina, Peloponneso Kalamon, Tunisia Chemlali.
- L'uliveto è in produzione dall'annata in corso, con le lavorazioni standard di stagione già eseguite, come gli uliveti di catalogo.
- Il magazzino ha 180 m² di area di stoccaggio, cioè 54.000 kg. Gli altri 20 m² sono l'area tecnica obbligatoria; per questo non può essere 200 m².
- **Contabilità**: la dotazione è acquistata ai prezzi di catalogo e coperta da un conferimento in natura di pari importo (D attività / A 3000 Capitale). La cassa resta 250.000; il capitale sociale cresce del valore della dotazione.
  - Sicilia: circa € 459.600 di dotazione (uliveto ~392.000, magazzino 67.500).
  - Puglia: circa € 419.400.
- Il flag `worlds.starter_kit` (default attivo) consente mondi senza dotazione; i test storici lo disattivano.
- Le aziende già esistenti non ricevono la dotazione retroattivamente.
- Proposte mie da confermare: età 30 anni, sesto tradizionale, terreno medio, dimensione del magazzino, contabilizzazione come capitale in natura.

## Decisioni del proprietario applicate (26/11/2026, catalogo 2.3.0): raccolta manuale a squadra variabile

- Nella raccolta manuale il giocatore sceglie quanti addetti impiegare (versione 2.2.0 sostituita lo stesso giorno su indicazione del proprietario).
- **Resa reale e compressione del tempo**: un addetto raccoglie 25 kg/h reali. Un giorno di gioco simula circa un mese e mezzo, cioè ~30 giornate lavorative da 8 h = 240 ore di lavoro in 24 ore di gioco: ogni ora di gioco vale 10 ore di lavoro. Capacità = addetti × 250 kg/h di gioco (squadra standard di 12 = 3.000 kg/h).
- **Costo**: manodopera €0,22/kg invariata (× indice regionale dei salari) più €12 di costi amministrativi per addetto assunto (contratto, assicurazione, buste paga), ripartiti sui kg autorizzati. Ogni addetto in più costa poco: su 10 t, 30 addetti invece di 12 aggiungono €216.
- Da 1 addetto fino a 15 per ettaro, al massimo 150. Esempio: 7 ha di Nocellara (fino a ~49 t) con 20 addetti raccolgono 5.000 kg/h, circa 10 ore di gioco.
- **Cassoni a bordo campo a 2.000 kg/ha** (decisione del proprietario, catalogo 2.4.0; prima 1.500): restano il limite con le squadre grandi e vanno svuotati (vendita o trasporto) durante la raccolta. Vale per gli appezzamenti acquistati da ora; quelli già esistenti mantengono la capacità con cui sono nati.
- Interfaccia: cursore della squadra con kg/h, manodopera per kg e costi amministrativi; durata e preventivo aggiornati subito.
- Proposte mie (I/B) da confermare: 10 ore di lavoro per ora di gioco, €12 per addetto, 15 addetti per ettaro, tetto di 150. Agevolata e meccanica restano a capacità fissa.

## Milestone 5 — ampiezza, parte 2: primo blocco (26/11/2026, catalogo 2.1.0, migrazioni `0010`–`0011`)

**Concimi e fitofarmaci a dose variabile (v3.0 §7, curve v2.1 §7)**
- Il giocatore sceglie prodotto, **dose per pianta** e **modalità di somministrazione**. Costo = piante × dose × prezzo + ettari × tariffa della modalità.
- Concimi (B prezzi, I curve):

  | Concime | €/kg | Nutrizione max | k | Finestra (giorni) | BIO |
  |---|---:|---:|---:|---|---|
  | Organico | 0,45 | 40 | 0,7 | 0–2 | sì, + riserve dell'annata dopo |
  | Minerale | 0,80 | 60 | 0,95 | 0–3 | no |
  | Fioritura | 1,20 | 35 | 1,2 | 1–3,1 | no |
  | Accrescimento | 1,40 | 70 | 1,0 | 2–5 | no |

- Risposta a saturazione sull'**esposizione cumulata dell'annata**: G(E) = max × (1 − e^(−k·E)). Ogni intervento aggiunge G(E dopo) − G(E prima), quindi frazionare non dà vantaggi. Fuori dalla finestra del prodotto l'effetto è al 50%.
- La dose si confronta in **kg per pianta equivalente tradizionale** (dose × piante/ha ÷ 150): un superintensivo usa dosi per pianta più basse e il costo per ettaro alla dose di riferimento non cambia col sesto.
- **Eccesso** (v2.1): oltre 3 kg/pianta equivalenti nell'annata la resa si moltiplica per max(0,5; 1 − 0,025 × eccedenza²). Limite di sicurezza: 6 kg per intervento.
- La nutrizione entra in F_management, quindi lo stesso concime rende più kg in un'annata di carica (F_alt): nessun fattore d'alternanza duplicato.
- Fitofarmaci: prezzo per unità simulata e dose di riferimento per pianta tradizionale (rameico €22 × 0,012; contro mosca €18 × 0,022; fungicida sistemico €15 × 0,031). Alla dose di riferimento il costo dei materiali coincide con le vecchie tariffe. Efficacia = 0,90 × (1 − e^(−k·dose/riferimento)), tarata perché alla dose di riferimento valga l'efficacia di catalogo. Oltre 1,5 volte il riferimento il raccolto perde 6 punti di qualità per ogni dose di riferimento in più (residui); oltre 2,5 volte la dose è rifiutata.
- Modalità (B, €/ha con lavoro e mezzi): concimazione manuale 90 (1 ha/h), contoterzi 70 (4 ha/h); trattamenti manuale 75 (1 ha/h), contoterzi 65 (3 ha/h). «Mezzi propri» (35 e 40 €/ha) è in catalogo ma disattivata finché non si possono comprare spandiconcime e atomizzatore.
- BIO: minerale, fioritura e accrescimento revocano la certificazione dell'appezzamento come il fungicida sistemico; organico e rameico no.
- Uliveti di catalogo: lavorazione standard = minerale 1,5 kg/pianta equivalente a contoterzi (€250/ha come prima). Il rameico standard costa ora €104,60/ha (prima €80) per la tariffa contoterzi del catalogo; le tariffe sono nazionali e non seguono più l'indice regionale dei salari.
- Preventivo: quantità totale di prodotto, costo del prodotto e della somministrazione, nutrizione attuale e punti attesi, fattore di eccesso, protezione attesa, penalità per residui.

**Macchine: installazione, usura, manutenzione, guasti (catalogo v3.0 §5, manuale v1.2 §8)**
- **Installazione** (B): semplice 5% in 1–3 h, complessa 8% in 3–8 h, linea integrata (microfrantoio) 10% in 6–24 h, silos e vasche 3% in 1–4 h. La taglia sceglie il punto dell'intervallo (S minimo, XL massimo). Il costo si capitalizza con la macchina (1530) e si ammortizza con lei. Fino alla fine dell'installazione la macchina non lavora e il silos non esiste come ubicazione.
- **Usura** (I): 0,25 punti di stato per ora di lavoro effettivo (vasche 0,05). Capacità = nominale × (0,6 + 0,4 × stato/100), fissata all'avvio della lavorazione. Sotto 60 il preventivo avvisa; 40–59 consumi +10%, 20–39 +20%; sotto 20 la macchina è ferma.
- **Manutenzione** (B, % del valore a nuovo): leggera 1% (+10 punti, 1 h), ordinaria 3% (+30, 3 h), straordinaria 8% (+60, 8 h), rigenerazione 20% (fino al limite, 24 h). Pagata subito (D5500 / A1000), macchina ferma per le ore dell'intervento. Il **limite strutturale** scende con l'età: max(60, 100 − 2,5 × annate), perché la manutenzione non azzera l'età.
- **Guasti** (B costi e fermi, I probabilità): rischio per ora di lavoro 0,05% sopra 80 di stato, 0,3% fra 60 e 79, 1% fra 40 e 59, 3% fra 20 e 39; +5% per annata d'età. Gravità più alta nelle fasce basse. Minore 0,5–2% del valore e 20–60 min; moderato 2–5% e 1–3 h; grave 5–15% e 3–8 h; critico 15–30% e 8–24 h; perdita di stato 2/5/10/20 punti. RNG persistente per tick e macchina: un retry non crea un secondo guasto.
- Il guasto ferma la lavorazione (`MACHINE_BREAKDOWN`); la riparazione matura come servizio da pagare a fine annata (D5500 / A2300) e la lavorazione **riprende da sola** a riparazione finita, se le altre macchine della linea sono disponibili. Tutte le macchine della linea (per esempio imbottigliatrice e tappatrice) si usurano; le vasche a ciclo avviato non si guastano.
- Nuovo evento `MACHINE_AVAILABLE` (priorità 95, prima dei tick allo stesso istante) e storico `machine_events` (installazioni, manutenzioni, guasti).
- Interfaccia Industria: stato percentuale, «in installazione / in manutenzione / guasta» con l'ora in cui torna pronta, costo e ore d'installazione prima dell'acquisto, manutenzione con costo, ore e stato risultante. Le macchine ferme non sono selezionabili nel dialogo di avvio.

**Ottimizzazione NPC**
- A ogni finestra gli NPC **aggiornano in place** i propri ordini (prezzo, quantità, scadenza, nuova priorità temporale e riabbinamento) invece di ritirarli e ripubblicarli; l'evento di scadenza viene spostato, non ricreato. Letture raggruppate per riferimenti, book, programmi e acquisti dell'annata; nessuna scrittura dei budget di domanda nelle ore senza nuove commesse.
- Demo: un giorno di gioco passa da circa 5 s a circa 3,2 s (NPC_DECISION da ~500 a ~220 ms).
- La demo riconosce un catalogo cambiato dopo un aggiornamento del codice e riparte da zero con un avviso, invece di fermarsi.

## Milestone 5 — ampiezza, parte 1 (catalogo 1.6.0, migrazione `0007`)

**Perimetro Beta (§2)**
- Sei regioni e otto cultivar aperte. Il catalogo indica per ogni voce la fase in cui entra (`phase`); il seed abilita quelle della fase corrente (`GAME_PHASE = 'beta'`).
- Il superintensivo resta della sola Arbequina (unica cultivar del catalogo che lo ammette).
- I volumi NPC e i budget delle commesse erano tarati su 2 regioni: ora si ripartiscono sulle regioni abilitate (quota 2/6). I totali del mondo per N_effective restano quelli tarati: nessuna offerta o domanda aggiuntiva. Ogni regione ha il suo fornitore e il suo grossista NPC (12 aziende NPC).
- Un mondo può essere creato su un sottoinsieme di regioni (`regionCodes`): serve ai test storici sul perimetro Alpha e a un'eventuale apertura graduale.

**Famiglie schiacciate, denocciolate, patè (§2, §10)**
- Macchine dal manuale (prezzo, capacità, ingombro; kW proposti da me):
  - schiacciatrice €8.000, 600 kg/h;
  - denocciolatrice €25.000, 400 kg/h;
  - trituratore €12.000, 300 kg/h, con miscelatore €9.000, 500 kg/h;
  - dosatrice vasetti €18.000, 800 unità/h, con tappatrice vasetti €12.000, 1.000 unità/h;
  - pastorizzatore €35.000, 600 unità/h, richiesto per il patè.
- Processi, costi e rese del §10:
  - **schiacciatura** (€0,040/kg) a massa costante, poi **vasca di trattamento** → schiacciate all'88% delle fresche (trattamento, conservazione e condimento astratti nella vasca);
  - **denocciolatura** (€0,060/kg) di olive trattate intere (deamarizzate o sivigliana) → 82%, noccioli registrati come sottoprodotto senza valore;
  - **patè** (€0,120/kg, triturazione + miscelazione) delle denocciolate → base patè al 96%;
  - **invasettamento** (€0,070/unità): sivigliana, schiacciate e denocciolate in vasetti da 300 g sgocciolati, patè in vasetti da 180 g netti.
- Catena del manuale verificata: 1.000 kg → 850 sivigliana → 697 denocciolate → 669,12 base patè.
- Vasetti dal fornitore NPC: standard €0,45 (design 45), premium €0,95 (design 75). Il liquido di governo è incluso nel vasetto «completo».
- Le referenze (SKU) hanno famiglia e formato: un vasetto da 300 g si lega a sivigliana, schiacciate o denocciolate; una referenza da bottiglia non si usa sulla linea vasetti.
- Mercato secondario: schiacciate, denocciolate, base patè e i quattro vasetti, con prezzo fondamentale da costi e rese (esempi calibro 121–160: schiacciate €1,89/kg, denocciolate €2,50/kg, base patè €2,74/kg; vasetti: sivigliana €1,19, schiacciate €1,16, denocciolate €1,35, patè 180 g €1,09).
- NPC: il fornitore vende anche schiacciate, denocciolate, vasetti di denocciolate e di patè; il grossista li compra.
- Commesse: sei nuovi prodotti con budget nei rapporti del §15 (intere 2,5 : schiacciate 0,9 : denocciolate 1,5 : patè 0,35). Canali per prodotto (negozio, gourmet e GDO per i vasetti; Ho.Re.Ca. e grossisti per lo sfuso).

**Certificazione BIO (§14)** — costi, durate, segmenti e moltiplicatori di questa sezione superati dal catalogo 2.0.0 (vedi sopra)
- Domanda con audit pagato subito (conto 5350 «Certificazioni e audit»), conversione, mantenimento a ogni apertura d'annata:
  - appezzamento: €300 + €40/ha, conversione 2 annate, mantenimento €150 + €20/ha;
  - stabilimento alimentare: €1.500, conversione 1 annata, mantenimento €500.
- Senza cassa per il mantenimento la certificazione decade. Si può rinunciare.
- L'antifungino sistemico revoca la certificazione dell'appezzamento (il preventivo del trattamento lo avvisa).
- **Separazione**: il raccolto è BIO solo da appezzamento certificato. Ogni trasformazione resta BIO solo se tutti gli input sono BIO e lo stabilimento è certificato; un input convenzionale rende il lotto convenzionale.
- Sul secondario i lotti BIO hanno una specifica propria (`_bio`), con prezzo fondamentale +20%.
- Segmento BIO delle commesse (quota 5% del §15, qualità ≥ 75, design ≥ 45): accetta solo lotti BIO. Moltiplicatore 1,50 dal rapporto degli esempi del manuale (BIO €10,50 / premium €9,80 × 1,40).

**Interfaccia**
- Nuova sezione **Certificazioni**: stato BIO di appezzamenti e stabilimenti, preventivo, rinuncia, storico.
- Industria: nuove lavorazioni nel dialogo di avvio, acquisto dei vasetti quando c'è la linea, referenza filtrata per prodotto.
- Marketing: referenza con prodotto e formato. Commesse: requisito «certificato BIO». Mercato secondario: specifiche BIO.

## Decisione del proprietario applicata (26/11/2026, catalogo 1.5.0)

- **Imposta al 20% dell'utile imponibile** (sostituisce il 25% B del §1 e §17). Uniforme in tutto il mondo, riporto delle perdite per 5 annate, pagamento entro 24 h dall'apertura dell'annata successiva.

## Milestone 5 — finanza (catalogo 1.5.0, migrazione `0006`)

**Chiusura contabile d'annata (§17)**, eseguita alla chiusura dell'annata per ogni azienda (NPC compresi), idempotente:
- **Ammortamenti** lineari per cespite (D5600 / A1590), mai oltre il costo:
  - fabbricati 30 annate;
  - macchine secondo la vita del catalogo (12–15);
  - impianti irrigui 15;
  - uliveti sulla vita economica residua (rinnovo a 80 / 45 / 22 anni per tradizionale / intensivo / superintensivo, meno l'età all'acquisto, minimo 5).
  - I terreni non si ammortizzano.
- **Imposta**: 20% del risultato ante imposte positivo, dopo aver usato in ordine FIFO le perdite non scadute. D5800 / A2200; si paga in automatico entro 24 h dall'apertura successiva. Se manca cassa si paga quanto possibile, l'azienda entra in difficoltà e si ritenta ogni 24 h.
- **Perdite** registrate per 5 annate.
- **Chiusura dei conti economici** a utili portati a nuovo (3100).
- **Rendiconto d'annata immutabile**: ricavi, EBITDA, ammortamenti, ante imposte, perdite usate, imponibile, aliquota, imposta, utile netto.
- Le scritture di chiusura hanno la data dell'ultimo istante dell'annata: i rendiconti dell'annata nuova partono puliti; quelli «dall'avvio» restano cumulati.

**Macro dinamica (§16)**: a ogni apertura d'annata il nuovo stato macro segue la regola di Taylor semplificata (smussamento 0,7, ±1 punto per annata, tasso fra 0,5% e 12%), con gap e inflazione persistenti e shock deterministici dal seme del mondo. Sostituisce la copia dello stato precedente.

**Credito (§17)**
- Rating 0–100 su soglie versionate: debito/EBITDA 25%, DSCR 25%, patrimonio/attivo 20%, liquidità 15%, storico pagamenti 15%. Classi AAA ≥ 90 … CCC.
- EBITDA = media delle ultime 4 annate chiuse.
- Un'azienda giovane senza margini positivi ha un rating provvisorio, al massimo BBB: senza DSCR, ma con le garanzie dimezzate. Un indicatore che non esiste non diventa un punteggio infinito.
- Prodotti:
  - mutuo fondiario (20 annate, 70% di terreni e uliveti, tasso fisso);
  - finanziamento industriale (10 annate, 80% di fabbricati e macchine, tasso variabile);
  - credito circolante (1 annata, 50% di crediti e rimanenze, tasso variabile).
- Tasso = base dell'annata + spread del rating.
- Richiesta bloccata con CCC, patrimonio non positivo, importo oltre le garanzie, DSCR prospettico sotto 1,3, azienda in crisi.
- Rata alla francese per annata (ogni 7 giorni dall'erogazione), interessi sul residuo al tasso dell'annata in corso per il variabile. Pagamento automatico (D2100 + D5700 / A1000). Estinzione anticipata.

**Crisi (§17)**
- Operativa → **in osservazione** se la cassa non copre rate e imposte della prossima annata → **in difficoltà** con rate o imposte scadute.
- In difficoltà:
  - credito ordinario bloccato;
  - nessuna vendita sul secondario sotto l'80% del riferimento (anti-svuotamento);
  - si può chiedere la **ristrutturazione**: rate sospese per un'annata, durata allungata di due, nessun debito cancellato.
- Si torna operativi quando non restano arretrati.

**Interfaccia**: in Finanza, nuova sezione «Credito, imposte e chiusure»:
- stato dell'azienda con le conseguenze e il pulsante di ristrutturazione;
- rating con le componenti;
- tasso base, inflazione e aliquota;
- simulatore del prestito (tasso, rata, interessi, DSCR, motivi di blocco);
- prestiti con prossima rata ed estinzione;
- storico delle chiusure d'annata, perdite riportabili e imposte da pagare.

## Milestone 4 — commerciale (catalogo 1.4.0, migrazione `0005`)

**Mercato secondario (§13)**
- Solo semilavorati e prodotti finiti conformi: olio sfuso EVO e vergine (litri), olive deamarizzate e alla sivigliana per calibro (kg), olio in bottiglia 500 ml EVO e vergine (pezzi). Olive fresche, olio lampante e lotti non conformi sono rifiutati.
- Ordini di vendita (prenotano la merce del lotto) e di acquisto (prenotano la cassa: prezzo limite + 0,5% + trasporto più caro). Prezzo libero e positivo.
- Priorità prezzo-tempo; esecuzione al prezzo dell'ordine già in book; esecuzioni parziali; scambi con sé stessi esclusi; lock consultivo per mondo e specifica, quindi niente vendite doppie.
- Commissione 0,5% per parte (conto 5450). Il trasporto (regionale €0,02/kg, interregionale €0,08/kg) è a carico del compratore e si capitalizza nel suo lotto.
- La merce arriva nell'ubicazione scelta dal compratore: silos per l'olio sfuso (vuoto o con olio della stessa classe, che si somma al lotto presente), magazzino dello stabilimento per il resto.
- Scadenza (1–168 h) con evento persistente; annullamento con rilascio immediato di merce e cassa.

**NPC (§16)**
- Per ogni regione Alpha: un oleificio fornitore e un grossista, con capitale, conti e magazzino propri.
- Il fornitore produce all'apertura dell'annata uno stock finito, pagato al costo; lo offre a riferimento +4%, un quarto del programma per finestra di 3 ore.
- Il grossista compra entro un budget finito a riferimento −6% e rivende a clienti esterni al perimetro.
- Volumi scalati su N_effective.
- Prezzo di riferimento ogni 3 ore con la formula del §13, ancorato al prezzo fondamentale e mosso solo dagli ordini dei giocatori (±8% per aggiornamento).
- Prezzo fondamentale derivato dal catalogo: olive al prezzo base, rese e costi del §10, ricarico 1,15. Risultato: EVO €5,85/l, vergine €4,68/l, bottiglia EVO €3,98, sivigliana 121–160 €1,98/kg.

**Marketing e rete (§14)**
- Marchi unici nel mondo. Referenze (SKU) di olio 500 ml con packaging per fascia: PET €0,45 (design 20), vetro standard €0,85 (45), premium €1,50 (75), luxury €3,20 (95). Lo sviluppo grafico è una tantum, a marketing.
- L'imbottigliamento può usare una referenza: bottiglie con marchio, fascia e design tracciati sul lotto.
- Campagne con budget minimo e massimo per tipo. Notorietà A' = A + (100 − A)(1 − e^(−B/K)), con K secondo il livello di rete; a fine annata cala del 5%.
- Rete commerciale: livello 1 per tutti; i livelli 2–5 costano €10.000 / 35.000 / 85.000 / 180.000, si pagano subito e si attivano dopo 24 / 48 / 72 / 96 h.
- Affidabilità commerciale: media mobile degli esiti delle commesse.

**Commesse NPC (§15)**
- Budget di domanda per annata, regione e prodotto (bottiglie, olio sfuso, sivigliana), scalati su N_effective. Ogni ora si pubblicano commesse in proporzione al tempo trascorso; quelle non accettate scadono e restituiscono il budget.
- Ogni commessa ha segmento (economico, standard, premium, luxury), canale (negozio, Ho.Re.Ca., gourmet, grossista, GDO, importatore) con i tempi di pagamento del manuale, livello minimo di rete, quantità nell'intervallo del livello e prezzo fisso. Prezzo = fondamentale × segmento × canale × indice di domanda, ±3%.
- Requisiti verificati per lotto: classe dell'olio o calibri, qualità minima, design del packaging, notorietà del marchio.
- Accettazione atomica (una sola azienda vince); livello di rete e area geografica controllati dal server. La rete locale serve le regioni dove l'azienda è presente, quella europea anche le altre.
- Consegne parziali. Ricavo e credito (D1100) solo sul consegnato; trasporto al cliente a carico del venditore (5400); fattura con incasso automatico alla scadenza (`INVOICE_DUE`), subito per il negozio.
- Alla data di consegna, penale del 10% sul valore non consegnato (5900; a debito se manca cassa) e stato «scaduta con penale».

**Calendario premium (§4)**
- Programmazione di lavorazioni agricole e fasi industriali a data e ora entro 14 giorni. Il controllo premium è lato server (`PREMIUM_REQUIRED`).
- Per le fasi industriali si può indicare «quello che c'è in questa ubicazione» con un tetto di quantità.
- Anteprima di costo e avvisi di conflitto sulla stessa risorsa.
- All'ora stabilita l'avvio rivaluta tutto: se fallisce è `blocked`, senza costi, con notifica e senza nuovi tentativi; se il premium è scaduto è `suspended`.

**Rendiconti (§17)**: conto economico dell'annata e cumulato (ricavi, costo del venduto, margine lordo, costi operativi, EBITDA, ammortamenti, oneri, imposte, risultato), stato patrimoniale con verifica di quadratura, flussi di cassa per area, crediti in scadenza.

**Interfaccia**
- Nuove sezioni:
  - **Mercato secondario**: prodotti con riferimento NPC, book a due lati con profondità, pannello di acquisto con anteprima di costo, i miei ordini e gli scambi;
  - **Commesse**: opportunità con requisiti, stock idoneo e margine stimato, blocchi spiegati, accettazione con penale in chiaro, contratti con consegne e incassi;
  - **Marketing e rete**: scala dei livelli, marchi, referenze, campagne con stima della notorietà;
  - **Calendario**: operazioni in corso e avvii programmati; modulo di programmazione per il premium.
- **Finanza**: rendiconti in testa.
- **Industria**: packaging per fascia e scelta della referenza all'imbottigliamento.
- **Magazzino**: «Vendi sul secondario» per i lotti negoziabili.

## Milestone 2 — vertical slice agricola

**Catalogo di bilanciamento 1.1.0** (`packages/balance/src/v1.ts`, changelog in `BALANCE_CHANGELOG`): clima per regione e fase, rischi climatici e malattie (§7), suscettibilità per cultivar, trattamenti specifici, lavorazioni contoterzi con capacità, finestre e costi (§8), metodi di raccolta, buffer di campo, deterioramento (§11), parametri del mercato ufficiale (§12), età degli uliveti radicati. API e worker rifiutano di partire se un mondo attivo usa una versione diversa da quella del codice.

**Database (migrazione `0002_agriculture.sql`)**: `land_plots`, `orchards` (un impianto attivo per appezzamento), `orchard_pruning_history`, `crop_states` per annata, `season_regional_climate`, `crop_events` (con `rng_key` univoca per replay), `operations` e `production_ticks` (unique operazione+intervallo), `storage_locations`, `inventory_lots` (CHECK quantità ≥ 0, prenotato ≤ quantità), `lot_lineage`, `stock_movements` (immutabili), `crop_cost_pools`, `global_crop_production` (unique evento+categoria: ogni kg conta una volta), `season_activity`, `official_olive_prices`, `official_market_pools`, `official_market_trades`.

**Acquisti dal catalogo (R §5, §6)**
- Terreno vuoto 1–30 ha: prezzo identico per tutti; oneri del 2% capitalizzati sul terreno (D 1500 / A 1000).
- Uliveto radicato (10, 15, 20, 30, 40, 60, 80 anni): terreno + valore piante, con oneri ripartiti in proporzione (D 1500 + D 1510 / A 1000). Le piante non vengono acquistate due volte.
- Vivaio, età 1–10: solo su un appezzamento proprio e vuoto. Numero piante = ha × densità; costo d'impianto separato (D 1510). Superintensivo solo per Arbequina.
- Impianto irriguo a €3.500/ha, vietato senza risorsa idrica (vincolo anche nel database).
- Ogni appezzamento riceve dei cassoni a bordo campo con capacità finita.
- Fondi insufficienti → `INSUFFICIENT_FUNDS` e nessun addebito. Le spese concorrenti sono serializzate sul conto Liquidità.

**Motore agricolo (§7)**
- `AGRICULTURE_UPDATE` ogni ora per mondo. Ogni uliveto avanza da `last_update_at` all'istante logico dell'evento, senza loop per albero. Calcola:
  - pioggia cumulata nella finestra di formazione (siccità regionale applicata alla pioggia), sostituisce il serbatoio di umidità (vedi decisioni del proprietario);
  - decadimento di nutrizione ed equilibrio vegetativo;
  - medie pesate nel tempo durante la formazione della resa;
  - maturazione;
  - malattie con probabilità per intervallo scalata sulla finestra di rischio (mai la probabilità annua ogni ora), suscettibilità per cultivar, prevenzione da trattamenti, incubazione → sintomi → progressione;
  - Qpot, Qeff con tutti i fattori, limite di 1,5 × Qpot.
- Da sabato 12:00 UTC (fine formazione) o dal primo kg raccolto il carico di frutti è congelato: può solo diminuire (grandine, malattie), mai rigenerarsi.
- `WEATHER_UPDATE` ogni 6 ore: grandine, gelata e calore in fioritura sono eventi regionali condivisi da tutti gli uliveti della regione.
- Clima dell'annata per regione (fattore di fioritura, siccità) con RNG deterministico e risultato salvato.
- Chiusura annata (agganciata a `SEASON_CLOSE`):
  - il non raccolto diventa scarto biologico;
  - i costi colturali non trasferiti al raccolto vanno in perdita (D 5900 / A 1240);
  - le riserve si aggiornano con la formula dell'alternanza;
  - viene creato lo stato colturale dell'annata successiva;
  - gli alberi invecchiano.
- Acquisto a stagione avanzata: vedi decisioni del proprietario (fruttifica e paga le lavorazioni standard già eseguite).

**Operazioni con output progressivo (§4, §8)**
- Lavorazioni:
  - potatura, con 4 tipi e cooldown biennale R;
  - concimazione;
  - trattamento, con prodotto specifico;
  - trinciatura;
  - irrigazione, a m³/ha;
  - sopralluogo;
  - raccolta, manuale, agevolata o meccanica (scuotitore o scavallante, con vincoli di impianto e pendenza), per mensa o per olio.
- Preventivo dal server: manodopera × indice regionale, materiali, mezzi; durata = quantità/capacità + setup; finestra stagionale; motivo bloccante con codice errore (`INVALID_SEASON`, `PRUNING_COOLDOWN`, `NO_STOCK`, `RESOURCE_BUSY`…).
- Avvio manuale (account base): la cassa viene prenotata per il preventivo. Tick ogni 20 minuti dall'avvio, con un ultimo tick parziale esattamente alla fine. Nessuna fase successiva parte da sola.
- A ogni tick: lavorabile = min(autorizzato, capacità × tempo effettivo, frutti disponibili, spazio nei cassoni). Il costo è calcolato al centesimo sul cumulato e la prenotazione si consuma di conseguenza.
- Costi colturali capitalizzati in 1240. Alla raccolta passano al lotto la quota di raccolta più la quota proporzionale dei costi colturali (D 1200).
- Raccolta:
  - classificazione per calibro una sola volta per kg, con distribuzione lognormale pesata per massa (la massa si conserva);
  - idoneità alla mensa = cultivar idonea + finestra mensa + salute e qualità sopra soglia; altrimenti olive da olio;
  - qualità del lotto da salute e integrità del metodo;
  - lotto per (operazione, categoria) con qualità ponderata per massa.
- Cassoni pieni → operazione `blocked`, nessun consumo e nessuna capacità accumulata. Ripresa manuale: la numerazione dei tick continua, così non ci sono collisioni con i tick già registrati.
- Arresto manuale: output e costi maturati restano, il resto della prenotazione viene rilasciato.

**Inventario (§11)**: qualità Q0·exp(−k·h), calcolata al momento della lettura e salvata a ogni movimento; movimenti immutabili; scarto (D 5900 / A 1200).

**Mercato ufficiale (§12)**
- `MARKET_PRICE_UPDATE` ogni 3 ore. Una quotazione per categoria, uguale per tutto il server, versionata:
  - Qnorm = Q_server × 1000 / N_effective;
  - P = Pbase × clamp((Qref/Qnorm)^0,65; 0,45; 2,50);
  - smussamento ±8% per aggiornamento.
- Q_server = produttori NPC aggregati, scalati su N_effective con fattore di annata, + raccolto umano effettivo + raccolto umano residuo previsto. A inizio annata il prezzo non schizza al tetto.
- N_effective = max(100, media mobile su 4 annate delle aziende umane con almeno un appezzamento).
- Vendita contro `quoteId`: una quotazione superata → `QUOTE_EXPIRED` (409) con il nuovo prezzo. Idoneità per categoria e qualità. Pool di assorbimento finito.
- La vendita aggiorna in un'unica transazione lotto, ricavi (4000), costo del venduto (5000), costo di conferimento esplicito (5400) e pool.
- Acquisto dal sistema: stock finito, disponibile dall'apertura della raccolta, consegnato nei cassoni di un proprio appezzamento.

**API (`/api/v1`)**: `catalog/farm`, `catalog/orchards`, `catalog/nursery`, `land/purchase`, `orchards/purchase`, `orchards/plant`, `plots/:id/irrigation`, `plots`, `farm/tasks/quote`, `farm/tasks`, `operations`, `operations/:id/stop`, `operations/:id/resume`, `inventory`, `inventory/:id/scrap`, `market/official/prices`, `market/official/trades`. Ogni comando mutante richiede `Idempotency-Key`.

**Web**
- **Terreni**: terreno vuoto e uliveto radicato, preventivi e acquisto con conferma.
- **Agricoltura**: schede appezzamento con previsione e intervallo di incertezza (±30%, ±10% con sopralluogo recente), indicatori, fattori della resa, malattie rilevate, protezioni attive, vivaio, impianto irriguo, avvio lavorazioni con preventivo dal server.
- **Centro operativo**: avanzamento, costi maturati, prossimo tick, output dell'ultimo tick, interrompi/riprendi.
- **Magazzino**: lotti con qualità che decade in tempo reale, vendita al mercato ufficiale, scarto.
- **Mercato agricolo**: quotazioni, produzione ogni 1.000 giocatori, capacità residua, acquisto.
- **Mappa isometrica**: appezzamenti reali, alberi proporzionati a densità ed età, frutti colorati secondo la maturazione, impianto irriguo, terreno lavorato.
- Barra operativa collegata a operazioni e magazzino reali.

**QA visiva**: dalla M5 c'è un terzo account (`conserviera@example.test`) in Puglia, con linea mensa completa, stabilimento in conversione BIO, sivigliana comprata dal fornitore NPC in denocciolatura e vasetti in magazzino. `tests/qa/visual-server.mts` crea un database dedicato (`olive_qa`) e porta uno scenario reale alla raccolta con il clock virtuale. Dalla M3 c'è un secondo account (`frantoio@example.test`) con stabilimento operativo, crivellatura, trasporto, molitura in corso e una vasca in deamarizzazione. Dalla M4 lo stesso account è premium e ha un marchio con referenza premium, olio comprato dal fornitore NPC, bottiglie con marchio, una campagna e un avvio programmato. Richiede `ALLOW_VIRTUAL_CLOCK=true` e rifiuta `NODE_ENV=production`.

## Test eseguiti (26/11/2026, PostgreSQL 16 locale, Node 22)

`pnpm test` → **26 file, 238 test, 238 superati** (catalogo 2.9.0). `pnpm typecheck` e typecheck del web → 0 errori.

Aggiornamento v3.1 (`table-olives-v31.test.ts`, `table-olives-economics.test.ts`, `demo-advance.test.ts`), test di accettazione del §9:
1. senza confezionatrici un produttore prepara fusti (5/h, €12 per 3 fusti) e secchielli sul banco; vasetti e vaschette a mano rifiutati (422);
2. silo M da 10 t: carico, deamarizzazione (€550) e maturazione (€600) nello stesso silo → 8.500 kg; il silo resta occupato, un secondo carico è rifiutato (409);
3. nessuna seconda crivellatura né secondo lavaggio; consumabili €330 e €390 dentro il budget, non in aggiunta; lavoro attivo 8,25 h equivalenti;
4. 1.000 kg → 850 → schiacciate 833 kg (silo S) e denocciolate 697 kg (8 fusti da 200 kg, 140 kg ciascuno); schiacciatura e denocciolatura rifiutate su fresche e deamarizzate;
5. fusti puliti e riusati senza nuovi acquisti; un fusto venduto intero sul secondario esce come contenitore (€32 da 1230 a 5000); il fusto prelevato in parte resta occupato;
6. 20 secchielli da 15 kg: 34,29 min, €11,43 una sola volta, packaging €64 a parte; maturazione passiva senza 24 h di operatore;
7. vaschette con termosigillatrice retail (nessuna tappatrice vasetti) o contoterzista €0,20; formati 150/250/500 g nella stessa domanda della famiglia;
8. base: nessuna fase parte da sola, programmazione rifiutata (403); premium: deamarizzazione programmata con costo e durata identici; un acquisto successivo resta in magazzino;
9. due worker sullo stesso istante di fine ciclo → un solo lotto e nessun tick doppio; saturazione dei contenitori; silo in manutenzione non caricabile; riconciliazione di tutte le aziende, nessuna giacenza negativa, stati dei contenitori coerenti, zero eventi in dead-letter;
10. modello di costo su 20 annate con 10 artigiani manuali (5 t), un trasformatore industriale (400 t) e un integratore (200 t) su domanda condivisa (600 t): investimento iniziale €942 contro €37.160 e €44.440; costo di trasformazione €0,327/kg contro €0,249 e €0,262; il manuale costa meno a 5 t, l'industriale meno a 400 t. Nessun bilanciamento dichiarato: con il prezzo fondamentale della sivigliana i margini risultano molto ampi, da verificare con la simulazione economica completa.

Regressioni della demo: evento orfano che blocca le barriere e requeue; scorte dei fornitori NPC stabili su tre annate.

**Verifica nel browser (2.9.0)** (Chrome headless, 1440×1000, demo ospitata in locale con PostgreSQL esterno): tabella dei fusti e silos con stati e timer, dialogo di deamarizzazione dei fusti con soda, acqua, lavoro ed energia, carico con operatori, banco manuale per 20 secchielli (€11,43), ricettario, schema dell'impianto con linea artigianale. Nessun errore JavaScript. Demo guidata per 11 annate senza blocchi.

Catalogo 2.1.0, nuovi controlli:
- **unitari** (`dosing.test.ts`, `machines.test.ts`): saturazione della risposta; frazionare non conviene; fuori finestra metà effetto; fattore di eccesso 1 / 0,9 / 0,6 / 0,5; più kg in carica che in scarica; costo indipendente dal sesto alla dose equivalente; organico + riserve con tetto; solo organico ammesso BIO; efficacia di catalogo alla dose di riferimento e tetto 0,90; residui; costo dei materiali uguale alle vecchie tariffe; installazione per classe e taglia; machine_factor; rischio crescente con usura ed età; limite strutturale; guasti deterministici nei range del catalogo (frequenza ≈ 3% per ora a stato 30);
- **integrazione**: concimazione con preventivo = prodotto + tariffa, modalità «mezzi propri» e dose oltre il limite rifiutate, esposizione salvata, BIO revocato dal minerale, fattore di eccesso; trattamento al doppio della dose con efficacia della curva e 3 punti di residui; calibratrice M €20.000 + €1.000 d'installazione in 1 h 40′, ferma fino ad allora; manutenzione ordinaria €600 (+30) con fermo di 3 h; guasto con riparazione a 2300, registrato una sola volta, ripresa automatica della lavorazione; sotto il 20% ferma; ordini NPC aggiornati in place con stessi id, un solo evento di scadenza e prenotazioni invariate. Test storici riallineati: lavorazioni standard del giovedì €441,10; installazioni nella filiera e nel patè; ammortamento del frantoio €3.666,67 e garanzie €71.200 con l'installazione capitalizzata.

**Verifica nel browser (2.1.0)** (Chrome headless, 1440×1000, demo): modulo di concimazione con concime, dose consigliata, limite e modalità; Industria con calibratrice «in installazione» e ora di disponibilità. Nessun errore JavaScript.

Catalogo 2.0.0: tutti i test storici sono stati riallineati ai nuovi codici, capacità e prezzi (le tabelle sotto riportano i valori originali delle milestone). Nuovi controlli:
- **unitari**: calibri contigui, quote = 1, massa conservata; qualità per cultivar; prezzo fondamentale EVO €6,20, bottiglia 500 ml €5,50, BIO+DOP +30% una volta; Luxury solo olio in 250/500/750 ml con qualità 93; sconto volume interpolato e con tetto; prezzo Standard con fattore qualità 0,90; scaglioni della penale; amministrazione continua alle soglie (€1 milione → €21.500, €5 milioni → €206.500);
- **integrazione** (`catalog-v3.test.ts` e test riallineati): raccolta meccanica 625 kg al primo tick; vendita ufficiale = quotazione × fattore qualità; crivellatura €360 per 4.500 kg; trasporto locale €25 + €0,025/kg; molitura senza sottoprodotti; deamarizzazione 2 h + fermentazione 24 h → 85% sivigliana; schiacciate 950 → 880 kg con fermentazione da 12 h; denocciolatura rifiutata sulle deamarizzate; patè rifiutato senza olio e con olio = 525,75 kg; costi di avvio linea nei preventivi; costi commerciali Premium a 5300; penale 15% con il 50% consegnato; amministrazione maturata a 2300 e pagata alla chiusura; costi strutturali €25/ha una volta; DOP solo per cultivar del disciplinare, attiva all'annata successiva, indipendente dal BIO.

**Verifica manuale nel browser (catalogo 2.0.0)** (Chrome headless, 1440×1000, server QA): Industria con macchine e taglie, selettore della taglia con avviso di spazio insufficiente; dialogo di invasettamento con segmento e referenza; Commesse con prezzi del listino per segmento, reputazione e BIO; Certificazioni con colonne BIO e DOP; Finanza. Nessun errore JavaScript; unici errori di console: i 401 attesi prima del login.

Storico (catalogo 1.6.0): 14 file, 166 test superati. I test storici girano su un mondo con le due regioni Alpha; i test dell'ampiezza su tutte e sei.

| Area | Test | Esito |
|---|---|---|
| Clock (7) | epoch lunedì; formula annata/tempo trascorso; confine esatto 168 h; ~52 annate/anno; 1 h ≈ 2,17 giorni biologici; ora legale ininfluente; clock virtuale con permesso | ✅ |
| Ledger puro e preventivi (10) | scritture bilanciate/sbilanciate/sotto-centesimo; terreno 5 ha alta/elevata/piano = €61.875 (+ €1.237,50 oneri); prezzo identico per giocatori diversi; limiti 1–30 ha; vivaio Nocellara età 3 = 750 piante, €18.975 + €10.000; età fuori 1–10 rifiutata; superintensivo solo Arbequina; hash del catalogo deterministico | ✅ |
| Ledger su DB (8) | capitale iniziale; rifiuto di registrazioni sbilanciate o vuote scritte direttamente in SQL; immutabilità; FK cross-azienda; replay idempotente e rifiuto replay divergente; prenotazioni di cassa; **esempio obbligatorio §17** (margine €19.000, stock €7.000, cassa netta −€28.000 prima e +€12.000 dopo l'incasso, riconciliazione ok) | ✅ |
| API (10) | registrazione/login/logout, token falso, fuso non valido; **azienda creata una sola volta** (replay, chiave diversa → 409, chiave riusata → 409, 6 richieste concorrenti → 1 successo); nessun asset iniziale; regione non Alpha; nome duplicato; header idempotenza; **utente B non legge dati di A** (5 endpoint → 403); stato mondo dal server; catalogo identico per due utenti; outbox consegnata una sola volta | ✅ |
| Scheduler (8) | arretrato di 3 settimane rielaborato in ordine con istanti logici esatti; nessun evento futuro; **crash del worker** con lease scaduto ripreso da un altro worker e "zombie" bloccato; retry → dead-letter con `execute_at` invariato; barriera di fine annata con priorità corrette; **due worker concorrenti** senza duplicati; riavvio del processo worker; epoch non-lunedì rifiutata dal DB | ✅ |

| Motore agricolo puro (29) | curva età con punti vivaio ed estensione oltre 80 anni; Qpot per ettaro e non per albero; fattori e limite 1,5×; memoria dell'alternanza; bilancio idrico; maturazione; potatura (attuale/successiva, decadimento, floor 0,50, quota parziale); cooldown; trapianto; calibri (massa = 1, spostamento con il peso); erf; **deterioramento 24 h: 48,68 ordinario e 80,57 refrigerato**; **somma delle probabilità per intervallo = P_base**; RNG deterministico; **esempio §4: 666,667 kg alle 18:20, 4.000 kg alle 20:00, frantoio limitato dalle olive disponibili**; ultimo intervallo parziale; buffer pieno; **prezzo §12: €2,67 e €1,08**, tetto senza divisione per zero, smussamento, N_effective; uliveti radicati (interpolazione, valore per ettaro nel superintensivo, età e sistemi rifiutati) | ✅ |
| Acqua e acquisti a stagione avanzata (7 unitari + 3 integrazione, 25/11/2026) | fabbisogno per sistema; pioggia integrata per fase solo nella finestra; con siccità serve più irrigazione; irrigazione fino al 100% ed eccesso senza effetto; tolleranza alla siccità; lavorazioni standard per giorno e costo regionale (€250 Sicilia, €246,50 Andalusia per la concimazione); **acquisto il giovedì: paga €410,50 di lavorazioni, 1240 = 410,50, pioggia già contata, uliveto concimato**; **irrigazione del mancante: copertura 100%, fattore acqua 1, raccolto atteso in aumento, preventivo = acqua + manodopera, avviso sull'eccesso**; **uliveto del giovedì raccoglibile il sabato** | ✅ |
| Vertical slice su DB e API (19) | stesso template e stesso prezzo per due giocatori; vivaio (750 piante, €18.975 + €10.000), età e sistema rifiutati, appezzamento altrui, reimpianto vietato; impianto irriguo senza acqua rifiutato; uliveto radicato con valore piante senza doppio conteggio; **fondi insufficienti senza addebito**; **potatura: tick ogni 20 min, costo addebitato una sola volta, prenotazione rilasciata, cooldown**; finestre stagionali; nessun raccolto dopo la fioritura; previsione reale e quotazioni identiche per tutti; **raccolta: output disponibile al primo tick (208,333 kg), classificato e contato una volta**; **retry dello stesso tick senza duplicati**; **cassoni pieni → blocco senza consumo né capacità accumulata**; vendita ufficiale (lordo, conferimento, costo del venduto, cassa), categoria sbagliata rifiutata, **quotazione scaduta → 409**; ripresa; deterioramento → solo olio; acquisto dal sistema; arresto con rilascio della cassa; **chiusura annata** (perdita, write-off, riserve, età, cooldown annata 2 sì / annata 3 no); **invarianti finali**: riconciliazione ok per ogni azienda, nessuna giacenza negativa, massa lotti = movimenti, raccolto = produzione mondiale, zero eventi in dead-letter | ✅ |

| Industria pura (unitari) | esempio §9: 110 m², €151.125; 1.000 kg → 196,721 l → 393 bottiglie + 0,221 l; 850 kg di sivigliana da 1.000 kg; classi dell'olio | ✅ |
| Crivellatura su DB (farm) | raccolta per mensa → un lotto non calibrato; crivellatura del contoterzista di 4.500 kg (preventivo €180,00) → lotti per calibro a massa costante; vendita per calibro solo dopo la crivellatura | ✅ |
| Filiera industriale su DB e API (8, 26/11/2026) | preventivo fabbricato (180 m² + 30 di magazzino: €87.750, 90 kW, 9.000 kg); cantiere di 48 h; **macchine fino a 175 m², la calibratrice porterebbe a 195 m² → `NO_CAPACITY`**; macchina alimentare rifiutata nel capannone; packaging rifiutato durante il cantiere; **raccolta per mensa → crivellatura → trasporto allo stabilimento a massa costante (€0,02/kg)**; **molitura dei due calibri più piccoli insieme: litri = kg × resa ÷ 0,915, olive = olio + sansa + acque, 1210 = valore del lotto, genealogia**; frantoio occupato → `RESOURCE_BUSY`; **calibro più grande: deamarizzazione 4 h senza output prima della fine, non interrompibile, resa 0,95, poi fermentazione 48 h → 85% sivigliana con calibro tracciato**; **imbottigliamento: bottiglie = min(olio ÷ 0,5; packaging), residuo nel silos, 1220 = valore**; invarianti: riconciliazione, nessuna giacenza o prenotazione negativa, lotti = conti di magazzino, zero dead-letter | ✅ |

| Commerciale puro (7 unitari) | prezzi fondamentali dal catalogo (EVO €5,85, vergine €4,68, bottiglia €3,98, sivigliana €1,98); riferimento ±8% per aggiornamento e limitato con un lato del book vuoto; commissione 0,5%; notorietà con rendimenti decrescenti; affidabilità; commesse deterministiche nei limiti di livello e budget; olive fresche, lampante e non conformi non negoziabili | ✅ |
| Commerciale su DB e API (16, 26/11/2026) | NPC per regione con bilancio e stock finito (3.000 l EVO); offerte e richieste NPC per finestra; **acquisto dal fornitore NPC al prezzo dell'offerta in book, nel silos, commissione e trasporto capitalizzati, prenotazione chiusa**; olive fresche rifiutate, prezzo zero rifiutato (422); **fra giocatori: prezzo libero, esecuzione parziale 150 di 200, trasporto interregionale, nessuno scambio con sé stessi, annullamento che libera il residuo**; **due acquisti concorrenti sulla stessa offerta: 40 di 40, nessuna vendita doppia**, rabbocco nello stesso silos; scadenza programmata con rilascio della cassa; marchio unico, referenza premium (sviluppo €3.500 a marketing), **bottiglie con marchio e design 75**; campagna secondo la formula; commesse orarie entro il budget e idempotenti; **accettazione atomica (201/409)**, rete nazionale e area geografica rifiutate; **consegna del 50%: ricavo €600 solo sul consegnato, credito, costo del venduto, trasporto; lotto non conforme rifiutato; incasso a 24 h una volta sola con notifica; penale €60 alla scadenza**; rete regionale attiva dopo 24 h, affidabilità scesa; **calendario: base → 403, oltre 14 giorni → 422, avvio puntuale, secondo avvio bloccato senza addebito, terzo sospeso a premium scaduto**; conto economico = ledger, stato patrimoniale in quadratura, riconciliazione di tutte le aziende (NPC comprese), nessuna giacenza negativa, quantità scambiate = movimenti | ✅ |

| Finanza pura (4 unitari) | rata alla francese (€100.000, 5%, 10 annate = €12.950,46; tasso zero = L/n; ultima rata chiude il residuo); **imposta 20% dopo le perdite FIFO** (€10.000 con perdite 3.000 + 4.000 → €600); Taylor su 100 annate entro ±1 punto, 0,5–12%, inflazione limitata, deterministica; rating startup provvisorio BBB, solido AAA/AA, insolvente CCC | ✅ |
| Finanza su DB e API (9, 26/11/2026) | **chiusura annata 1: ammortamenti €1.500 (fabbricato) + €3.333,33 (frantoio), imposta = 20% dell'ante imposte, debito tributario, conti economici a zero e utile in 3100**; perdita di €8.000 riportata fino all'annata 6; rendiconto immutabile; conto economico cumulato visibile e stato patrimoniale in quadratura dopo la chiusura; **imposta pagata in automatico entro 24 h**; **annata 2: perdita usata (€5.000), imposta zero, residuo €3.000**; macro con regola di Taylor a ogni annata entro ±1 punto; **prestito: tasso = base + spread, limite 80% delle garanzie, oltre il limite rifiutato; rata dopo un'annata con interessi al tasso variabile**; **rata non pagata → difficoltà, credito bloccato, ristrutturazione (rate sospese, +2 annate, debito invariato), poi pagamento e ritorno operativo**; riconciliazione di tutte le aziende, zero eventi in dead-letter | ✅ |

| Ampiezza pura (4 unitari, catalogo 1.6.0) | rese della catena del manuale (850 / 697 / 669,12; schiacciate 880 kg da 1.000); prezzi fondamentali di schiacciate, denocciolate e vasetti da costi e rese, premio BIO +20%; specifiche BIO, patè e vasetti per calibro; commesse di patè senza specifiche di classe o calibro, BIO solo nel segmento BIO, entro il budget | ✅ |
| Ampiezza su DB e API (12, 26/11/2026) | **6 regioni, 8 cultivar, superintensivo solo Arbequina; 12 NPC; volumi e budget ripartiti sulle regioni**; stabilimento con tutta la linea mensa; **schiacciatura a massa costante (preventivo €38,75 con indice salari Puglia), vasca → 880 kg di schiacciate**; olive da olio rifiutate; **denocciolatura 820 kg + 180 kg di noccioli; base patè 480 kg; capacità 300 kg/h**; **vasetti di patè rifiutati senza pastorizzatore, poi 1.000 vasetti limitati dal packaging, valore = base + vasetti + €0,068/unità**; **referenza da bottiglia rifiutata sulla linea vasetti, famiglia sbagliata rifiutata, vasetti premium con marchio e design 75**; vasetti sul secondario con la loro specifica; **BIO: audit €1.500 a 5350, conversione, nessun lotto BIO durante la conversione; all'annata 2 certificato con mantenimento €500; input BIO → lotto BIO, input misti → convenzionale; commessa BIO conta solo stock BIO; appezzamento revocato dall'antifungino sistemico, non dal rame**; riconciliazione di tutte le aziende e nessuna giacenza negativa | ✅ |

**Verifica manuale nel browser (M5 ampiezza)** (Chrome headless, 1440×1000, account `conserviera@example.test`): Industria con le otto macchine della linea mensa e la denocciolatura in corso, acquisto vasetti; dialogo d'invasettamento con referenza filtrata; Certificazioni con stabilimento in conversione; Marketing con referenza «Denocciolate in vasetto 300 g»; Commesse con vasetti di denocciolate e patè. Nessun errore JavaScript; unici errori di console: i 401 attesi prima del login.

**Verifica manuale nel browser (M5)**: Finanza con stato «Operativa», rating BBB provvisorio con componenti (debito/EBITDA e DSCR N/D), tasso base 3% e aliquota 20%, simulatore (finanziamento industriale €20.000 in 5 annate: 5,80% variabile, rata €4.722,12), prestito in corso con prossima rata, flussi di finanziamento €270.000 (capitale + prestito). Nessun errore JavaScript.

**Verifica manuale nel browser (M4)** (Chrome headless, 1440×1000, server QA, account premium): mercato secondario (riferimenti NPC, book a due lati, anteprima di acquisto), commesse (opportunità con stock idoneo e margine), marketing (rete, marchio con notorietà 18,1, referenza premium), calendario (operazione in corso e avvio programmato), finanza (conto economico, stato patrimoniale che quadra, flussi), magazzino (bottiglie con marchio, packaging premium). Nessun errore JavaScript; unici errori di console: i 401 attesi prima del login.

**Verifica manuale nel browser (M3)** (Chrome headless, 1440×1000, server QA): azienda (mappa con uliveto, fabbricato e silos) → Industria (pianta 175/180 m², 25,8/90 kW, vasca in deamarizzazione, silos 1 con olio extravergine, magazzino 846 kg, 400 bottiglie) → Magazzino (lotti per calibro, olio in litri, bottiglie in pezzi, azioni per lotto) → Centro operativo → finestra di imbottigliamento con preventivo del server. Nessun errore JavaScript; unici errori di console: i 401 attesi prima del login.

**Verifica manuale nel browser (M2)**: server QA isolato portato a venerdì con raccolta in corso; percorso login → azienda (mappa con due appezzamenti e alberi) → agricoltura → centro operativo → magazzino → vendita di un lotto dal browser → mercato → terreni (uliveti radicati) → finanza "Contabilità riconciliata". Nessun errore JavaScript.

**Verifica manuale nel browser (M1)** (Chrome headless, 1440×900 e 390×844): registrazione → onboarding → azienda (mappa) → finanza ("Contabilità riconciliata") → catalogo terreni. Nessun errore JavaScript; unici errori di console: i 401 attesi di `/me` prima del login.

**Non verificato**: `docker compose up` (in questo ambiente non c'è un demone Docker). Dockerfile e compose sono scritti ma mai eseguiti.

## Decisioni tecniche (I)

1. **SQL nativo + `pg` invece di Drizzle ORM**. Migrazioni `.sql` riproducibili con checksum e lock advisory; servizi con query tipizzate a mano. Motivo: vincoli DB (trigger deferred, FK composite, indici parziali) espressi direttamente e verificabili. Drizzle può essere aggiunto in futuro per le query, senza toccare lo schema.
2. **Auth "local" (email + password scrypt, sessioni opache hashate)** come provider verificato server-side, valido anche in produzione con cookie `Secure`. Supabase Auth resta un provider alternativo da aggiungere: `users.auth_subject` è già predisposto.
3. Codice TypeScript eseguito con `tsx` anche nei container (nessuna build server separata). Da valutare la compilazione per la produzione.
4. Il servizio applicativo transazionale vive in `packages/database/src/services`; il dominio puro resta in `packages/simulation`.
5. Ordine degli eventi alla stessa `execute_at`: output 100 < scadenze 130–150 < chiusura annata 200 < macro 250 < apertura 300 < avvii programmati 400.
6. Il piano dei conti include `1240 Colture in corso` (I §17).
7. Il numero di piante del vivaio è arrotondato per difetto a intero.
8. La creazione di un'azienda richiede una regione abilitata nel mondo (`world_regions.enabled`); nell'Alpha solo Sicilia e Andalusia, dalla Beta (catalogo 1.6.0) tutte e sei. La colonna `alpha_enabled` del catalogo ora significa «abilitata nella fase corrente».
9. Fan-out dell'outbox con finestra di rilettura di 500 `seq`, per non perdere eventi di transazioni committate fuori ordine.

10. (M2) Gli oneri di acquisizione sono capitalizzati nel costo del terreno o delle piante.
11. (M2) Il buffer di campo vale 2.000 kg/ha (decisione del proprietario, 2.4.0; prima 1.500 B): cassoni a bordo campo in attesa dei magazzini della M3.
12. (M2) I produttori NPC sono, per ora, una produzione aggregata per categoria scalata su N_effective con fattore di annata: alimentano prezzo e stock del sistema. Le aziende NPC con bilanci propri arrivano con la M4.
13. (M2) Il pool del sistema per annata vale il 15% del riferimento scalato in acquisto e il 5% in vendita (B). Pagamento immediato, conferimento €0,02/kg (B).
14. (M2) Gli uliveti di catalogo sono consegnati in stato ordinario (fattore potatura 1,00, potabili subito); il vivaio ugualmente.
15. (M2) È ammessa una sola operazione attiva per uliveto (risorsa prenotata).
16. (M2) La potatura parziale applica l'effetto alla quota lavorata; il cooldown vale per l'intero uliveto.
17. (M2) Il trattamento contiene i focolai in corso solo se copre tutta la superficie; altrimenti dà una prevenzione proporzionale.
18. (M2) La fine annata non interrompe le raccolte: al tick successivo non ci sono più frutti e l'operazione si chiude da sola.
19. (M2) Clima e meteo sono simulati solo nelle regioni abilitate del mondo (Alpha: Sicilia e Andalusia).
20. (1.2.0) Le lavorazioni standard pagate all'acquisto sono registrate sull'uliveto (`care_cost`, `care_ops`) per tracciabilità del prezzo.
21. (1.2.0) L'irrigazione conta in mm medi sull'intera superficie dell'uliveto: irrigare metà superficie con 400 m³/ha vale 200 m³/ha sull'uliveto.

## Punti da sottoporre al proprietario

1. **Test §23 "terreno neutro €37.500"**: nessuna combinazione del catalogo ha moltiplicatore complessivo 1. Le pendenze ammesse sono 0,80 / 0,95 / 1,10, quindi media fertilità + acqua media + pianeggiante = €41.250. Il test è stato verificato usando il prezzo base (5 × €7.500). Decidere se aggiungere una pendenza "neutra" o correggere il testo del test.
2. Comportamento alla scadenza del premium (§4, indicato come "I da confermare"): applicata la proposta del manuale. Le operazioni già avviate continuano; gli avvii programmati non ancora partiti diventano «sospesi»; nuove programmazioni vietate. Da confermare.
3. ~~Clima e peso dell'irrigazione~~ e 4. ~~Raccolto pendente~~: decisi dal proprietario il 25/11/2026 (vedi sopra). Restano da confermare i numeri che ho proposto per applicarli:
   - fabbisogno 5.500 / 6.500 / 7.500 m³/ha;
   - piogge per fase delle regioni;
   - calendario e prezzo delle lavorazioni standard di catalogo.
5. (M2) **Suscettibilità per cultivar, efficacia dei trattamenti, capacità delle squadre contoterzi, soglie di qualità (mensa ≥ 60, olio ≥ 20), costo del sopralluogo (€25/ha)**: valori B proposti da me, non presenti nel manuale.
6. (M2) **Domanda e stock del mercato ufficiale**: il manuale chiede quantità finite senza indicarle. Ho proposto 15% e 5% del riferimento; con N_effective = 100 il sistema assorbe, per esempio, 180 t di olive da olio per annata.
7. **Peso dell'acqua nella resa.** La formula del manuale dà all'acqua il 35% di F_management. Un uliveto tradizionale non irrigato in Sicilia, in annata normale, copre il 65% del fabbisogno: rispetto a uno irrigato perde circa 0,11 di F_management (su un massimo di 1), cioè circa il 15% di resa a parità di altri fattori, e fa frutti più piccoli, quindi calibri meno pagati. In annata siccitosa perde di più. Se vuoi che l'irrigazione conti di più bisogna cambiare il peso del manuale: serve la tua autorizzazione.
8. ~~Messa a dimora da vivaio a stagione avanzata~~: decisa dal proprietario (il vivaio piantato nell'annata non fruttifica).
9. (M3) **Valori B proposti da me per l'industria**:
   - potenza delle macchine in kW e potenza inclusa nel fabbricato (0,5 kW/m²);
   - 300 kg/m² di magazzino;
   - costi di manodopera ed energia per kg o bottiglia di ogni processo;
   - calibratrice contoterzi (3.000 kg/h, €0,04/kg) e trasporto (4.000 kg/h, €0,02/€0,08 per kg);
   - prezzo della bottiglia completa (€0,85);
   - acidità simulata e soglie di classe (EVO ≥ 75 di qualità con acidità ≤ 0,8%, vergine ≥ 55);
   - soglia di conformità dei cicli in vasca (qualità ≥ 60).
10. (M3) **Durata della fermentazione**: il manuale indica 24–72 h; ho fissato 48 h per ciclo. Rendere la durata una scelta del giocatore (con effetti sulla qualità) è un cambio di regola: serve la tua decisione.
11. (M4) **Valori B e I proposti da me per il commerciale**:
   - ricarico 1,15 sul costo per il prezzo fondamentale e vergine all'80% dell'EVO;
   - volumi degli NPC (per regione a N_effective 100: fornitore 3.000 l EVO, 2.000 l vergine, 3.500 kg di sivigliana; grossista 4.000 l EVO, 3.000 l vergine, 4.500 kg di sivigliana, 3.000 kg di deamarizzate, 3.000 bottiglie), ricarico del fornitore +4%, sconto del grossista −6%;
   - budget delle commesse per regione (6.000 bottiglie, 5.000 l di olio sfuso, 5.000 kg di sivigliana), moltiplicatori di segmento (0,92 / 1,05 / 1,40 / 2,00) e di canale, requisiti di qualità, design e notorietà dei segmenti, probabilità dei livelli di rete, finestre di accettazione 4–12 h e consegna 24–48 h;
   - accesso geografico: rete locale nelle regioni di presenza, europea anche nelle altre.

   Con questi numeri una commessa premium paga una bottiglia EVO fra €4,75 e €6,30 circa (secondo canale e oscillazione), sotto i €9,80 dell'esempio del manuale. *Superato dal catalogo 2.0.0 (listino v3.0).*
12. (M4) **Modello logit delle quote (§15)** non ancora usato: le commesse si generano dai budget senza ripartire la domanda fra marchi concorrenti. Il segmento BIO ora c'è (1.6.0).
13. (M5) **Valori B e I proposti da me per l'ampiezza**:
   - quota regionale 2/6 di volumi NPC e budget (totali del mondo invariati rispetto all'Alpha);
   - budget delle nuove commesse per regione tarata: 4.000 vasetti di sivigliana, 1.000 kg di schiacciate sfuse + 4.100 vasetti, 1.500 kg di denocciolate sfuse + 7.400 vasetti, 4.800 vasetti di patè;
   - formati: un solo formato per famiglia (vasetti 300 g per le olive, 180 g per il patè), design e costo di sviluppo dei vasetti come le fasce omonime delle bottiglie;
   - noccioli senza valore né costo di smaltimento; pastorizzazione senza costo aggiuntivo oltre al confezionamento;
   - BIO: costi dell'audit e del mantenimento, conversione di 2 annate per i terreni e 1 per gli stabilimenti (il manuale dà 1–4), premio +20% sul fondamentale, moltiplicatore 1,50 del segmento, solo l'antifungino sistemico vietato.

   Con questi numeri le commesse dei vasetti pagano poco rispetto agli esempi del manuale (es. denocciolate 300 g in GDO €1,65, schiacciate 300 g €2,65): con il ricarico 1,15 sul costo un vasetto di denocciolate vale €1,35 di fondamentale. *Superato dal catalogo 2.0.0 (listino v3.0).*

14. (2.0.0) **Imposta**: v2.1 e v3.0 riportano «imposta utili 25% proposta»; resta il 20% deciso da te. Confermi?
15. (2.0.0) **Nocellara mediana 6 g**: con la lognormale pesata per massa e σ della cultivar la distribuzione non coincide con quella illustrativa dei documenti (senza troncatura il Super Mammouth arrivava al 21% della massa). Con la troncatura ai limiti biologici è circa il 6%. Serve decidere se correggere mediana, σ o la tabella illustrativa.
16. (2.0.0) **Fattore qualità sulle commesse**: il v3.0 lo applica alla qualità minima richiesta («i requisiti minimi prevalgono»). Il minimo Standard (65) cade nella fascia 60–69, quindi ogni commessa Standard paga il 90% del listino; Economy (50) l'80%. Se il listino deve essere il prezzo pieno del segmento, la fascia va ancorata al minimo del segmento.
17. (2.0.0) **Capitale iniziale e prezzi degli impianti**: con €250.000 un frantoio da 180 m² con macchine M lascia circa €32.000 di cassa; la linea mensa completa con patè supera il capitale. Da valutare insieme al credito d'avvio.
18. (2.0.0) **Domanda NPC**: con N_effective 100 e due regioni nascono circa 300 commesse al giorno. È nei numeri del v3.0, ma va verificata in una simulazione economica (v2.1 §12.6).

19. (2.1.0) **Dosi variabili, valori I/B proposti da me**: curve dei concimi (massimi 40/60/35/70, k), finestre per prodotto, metà effetto fuori finestra, soglia d'eccesso 3 kg e coefficiente 0,025, organico +2 riserve per kg (tetto 6), dosi di riferimento dei fitofarmaci, efficacia massima 0,90, residui da 1,5 volte e limite 2,5 volte la dose. Il v3.0 dà prezzi e principio, non le curve.
20. (2.1.0) **Usura e guasti, valori I proposti da me**: 0,25 punti per ora, rischi per fascia (0,05% … 3% per ora), +5% per annata, mix delle gravità, perdita di stato per guasto, limite strutturale −2,5 punti per annata (minimo 60), ore delle manutenzioni (1/3/8/24). Classi d'installazione: ho messo frantoio = linea integrata; decanter, separatore, gramola, pastorizzatore, imbottigliatrice e dosatrice = complesse; il resto semplici.
21. (2.1.0) **Tariffe nazionali delle lavorazioni**: concimazione e trattamenti seguono ora le tariffe €/ha del catalogo v3.0 senza l'indice regionale dei salari. Se vuoi differenze regionali le applico alla sola parte di lavoro.

## Limiti noti

- (2.9.0) Le schiacciate e le denocciolate escono nel magazzino (sfuse): non ancora in un contenitore di destinazione scelto dal giocatore.
- (2.9.0) Soluzioni ibride (riempimento a macchina e chiusura a mano) non previste, come da MVP del v3.1.
- (2.9.0) Le fasi in contenitore non vanno mai in pausa (il prodotto resta nel contenitore); lo stato PAUSED esiste solo nello schema.

- (M5) **Salamoia e ingredienti diversi dall'olio** non sono scorte separate: il liquido di governo è incluso nel vasetto completo. L'olio EVO di patè e condite invece è un ingrediente reale (2.0.0).
- (2.0.0) IGP e certificazioni industriali non presenti (BIO e DOP sì).
- (2.0.0) **Commesse multi-prodotto** con bonus assortimento: non ancora implementate.
- (2.6.0) Formati industriali e cartoni presenti; mancano filtrazione, analisi di laboratorio, pallet e confezionamento conto terzi.
- (2.1.0) La capacità ridotta dall'usura è fissata all'avvio della lavorazione: l'usura durante la lavorazione cambia stato e rischio, non la durata già stimata.
- (2.1.0) Le macchine non si possono ancora vendere o sostituire; un guasto critico non distrugge la macchina.
- (2.1.0) Prestazioni: un giorno di gioco costa circa 3,2 s nella demo (NPC_DECISION ~220 ms × 8, NPC_DEMAND_UPDATE ~50 ms × 24). Accettabile; il passo successivo sarebbe calcolare le commesse orarie in blocco.
- (M5) **Liquidazione**: lo stato esiste ma la vendita degli asset al sistema e la ripartenza controllata non sono ancora implementate. Anche l'anticipo fatture e il leasing mancano.
- (M5) Ammortamento degli uliveti sul valore di piante e impianto, senza la quota degli oneri d'acquisto; l'irrigazione si ammortizza al costo standard di catalogo.
- (M5) Negli arretrati ristrutturati gli interessi della rata saltata non si capitalizzano.
- (M5) L'inflazione aggiorna gli indici macro ma non ancora i costi del catalogo (manodopera, energia).
- **Squadre contoterzi a capacità illimitata** a livello regionale (una per uliveto). Capacità e date di disponibilità dei contoterzisti NPC non sono ancora modellate.
- (2.8.0) Mezzi agricoli propri presenti; dal C3 (v3.5.3) l'autocarro proprio trasporta a pallet (50% del conto terzi, 24 pallet per viaggio).
- (M4) ~~Nessuna spedizione con tempi di viaggio sul secondario~~: dal C3 (v3.5.3) la merce viaggia con tempi reali per distanza e arriva con un evento al minuto.
- (M4) Le olive deamarizzate si scambiano sul secondario ma non hanno commesse finali: sono un semilavorato B2B (si denocciolano o si fermentano).
- (M4) Il grossista NPC rivende a clienti esterni al prezzo di riferimento: è una sorgente di moneta dichiarata (§18), da bilanciare con i dati reali.
- (M4) Non c'è ancora un fornitore di abbonamenti: il premium si attiva inserendo una riga in `subscriptions` (lo fa lo scenario di QA).
- (M3) **Molitura conto terzi e trasferimento dell'olio fra silos** non disponibili: per molire serve un frantoio proprio. Il trasporto muove solo prodotti a peso (kg).
- (M3) Manca la vendita delle macchine e dei fabbricati (rivendita al sistema a valore residuo, da definire).
- (M3) Mentre il frantoio riempie un silos, si può già imbottigliare l'olio presente: le due operazioni lavorano sullo stesso lotto con valori coerenti.
- **Estirpazione e reimpianto** non ancora disponibili (l'appezzamento piantato resta tale).
- **Trasporto** verso il mercato ufficiale istantaneo, con costo esplicito. Fra ubicazioni aziendali il trasporto ha tempi e costi reali (M3).
- **Lotti di olive da mensa a qualità mista**: la qualità del lotto di un'operazione è la media pesata per massa dei tick, con decadimento applicato prima di ogni unione.
- Healthcheck Docker e backup non ancora testati; `docker compose` mai eseguito in questo ambiente.

## Prossimi passi

Ordine proposto (v3.5.1 §13): decisioni sui punti aperti della Fase 4 (fido iniziale, mondi piccoli), poi gate §10.3; M16–M20 fornitori e scorte fisiche (concimi, fitofarmaci, packaging con consegne e prezzi dinamici); decisioni del proprietario sulla Fase 4 (ritaratura di domanda/starter kit, prezzo dell'olio sfuso) e poi il gate §10.3 (1.000 imprese × 20 annate); M2 configuratori e notifiche; M10–M15 cartella uliveto avanzata.

0. Validare i valori B/TBD del v3.1 (tariffa e portate manuali, banco, fattori dei contenitori, capienze dei fusti, consumabili, resa delle schiacciate, vaschette) e decidere il costo di preparazione alla spedizione dei fusti venduti interi.

1. **Milestone 5 — ampiezza, parte 2 (resto)**: filtrazione e pallet; commesse multi-prodotto con bonus assortimento B = min(0,20; 0,03(F−1) + 0,01(C−1) + 0,005(R−1)); acquisizioni di aziende NPC; liquidazione con vendita degli asset al sistema; lavorazione conto terzi opzionale.
2. Simulazione economica su 10 annate per le sei strategie (v2.1 §12.6) per tarare domanda, capitale e prezzi.
3. Commesse multi-prodotto con bonus assortimento (spedizioni con tempi di viaggio e deterioramento in transito: fatte nel C3 v3.5.3).
4. Milestone 6 (rifinitura UI) e 7 (QA e rilascio).

## Funzionalità F (fase futura, non implementate)

Consorzi, cooperative, contratti pluriennali complessi, acquisizioni NPC avanzate, regioni oltre le sei, layout industriale dettagliato, concorsi, usato di sistema, assicurazione avanzata, FX, servizi conto terzi tra giocatori.
