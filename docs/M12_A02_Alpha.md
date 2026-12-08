# M12-A02 — Preparazione dell'alpha privata giocabile

Data 2026-12-08. Base: commit cc2dea9, Master/Balance 3.5.22.14 (invariati). Analisi già documentate non ripetute: rimandi a `docs/M12_A01_*.md`.

## 1. Avvio e gioco in locale

**Requisiti:** Node 22 e pnpm (come per lo sviluppo), PostgreSQL locale, Chromium o un browser moderno. Nessun accesso a Neon, nessun deploy.

```bash
pnpm install
# terminale 1 — server sandbox (database locale olive_alpha_sandbox, creato e migrato se manca)
ALPHA_DB_URL=postgres://postgres@localhost:5432/olive_alpha_sandbox pnpm alpha
# terminale 2 — interfaccia
cd apps/web && npx vite --port 5173 --host 127.0.0.1
# browser: http://127.0.0.1:5173
```

- Il server rifiuta database non locali o con nome diverso da `*_sandbox` / `*_dev`, `NODE_ENV=production`, e l'assenza di `ALLOW_VIRTUAL_CLOCK=true` + `SANDBOX_TIME_CONTROL=true` (impostati dallo script). Ascolta solo su 127.0.0.1.
- Non avviare il worker (`apps/worker`) sullo stesso database: nel sandbox gli eventi li elabora il pannello.
- **Partita:** registrazione, creazione dell'azienda, scelta dello starter ufficiale (credito e 10 ha gratuiti dal Balance), tutorial facoltativo; poi le normali schermate.
- **Pannello temporale** (in cima a ogni schermata): Pausa · Prossimo evento · +1 ora · +24 ore · Prossima fase (confine fenologico di `agriculture.phenology`) · Prossima annata · velocità 24×, 168×, 672× (secondi di gioco per secondo reale). Ogni avanzamento elabora gli eventi intermedi a passi di 6 ore con lo stesso scheduler del worker; i comandi di gioco sono rifiutati mentre il mondo avanza. Dopo ogni comando riuscito si elaborano subito gli eventi già dovuti, senza avanzare il tempo. L'annata resta di 168 ore reali.
- **Bilanci:** Finanza → Bilancio aziendale; dopo «Prossima annata» l'annata chiusa ha l'istantanea immutabile (`/finanza/bilancio?annata=1`).
- **Salvataggio e ripresa:** automatici (database e istante di gioco per mondo in `sandbox_meta`). Chiudere e riaprire lo script riprende dallo stesso istante.
- **Nuova partita / altra strategia:** «Nuova partita» con nome e conferma scritta `NUOVA PARTITA`: si crea un mondo nuovo e il server riparte su di esso (le partite precedenti restano salvate). «Riprendi partita» con conferma `RIPRENDI` torna a un mondo salvato. Nessuna cancellazione: per azzerare tutto, eliminare il database sandbox.
- **Clima:** P0-01 è sospeso; il sandbox usa per default il seme climatico **sintetico di test** (ammesso dal vincolo del database solo con orologio virtuale, provenienza dichiarata nella schermata Clima). `SANDBOX_CLIMATE=none` lo disattiva (niente raccolto).
- Nessun automatismo decide al posto del giocatore: il pannello sposta solo il tempo.

## 2. Funzionalità giocabili

| Area | Giocabile |
|---|---|
| Account | Registrazione, sessioni, profilo, vacanza reale, Premium solo amministrativo (script di test) |
| Terreni | Starter, acquisto da catalogo con prezzo marginale e saturazione, mappa schematica, cessione all'asta (giocatori) |
| Agronomia | Trattamenti e potature (propri o contoterzisti), concimi, irrigazione autorizzata, raccolta, clima sintetico, storico, calendario |
| Industria | Sedi (acquisto e affitto), frantoio, linee mensa, silos e inox, campagne, blend, confezionamento, usura, revisione, sostituzione, fine vita |
| Magazzino | Spazio, scadenze, contenitori, pulizia, resi nello stesso distretto |
| Fornitori | Ordini di materiali e packaging con credito fornitori |
| Finanza | Bilancio e prospetti d'annata, rating, mutui e finanziamenti strumentali sugli acquisti integrati, fido con saturazione e piano, imposte, previsione |
| Ricerca e management | Centro di ricerca, ricerca, retrofit IN, manager, XP e livelli |
| Consorzi | Costituzione, adesione, consiglio, votazione, donazioni, licenze in consultazione |
| P2P | Fresco nello stesso distretto fra giocatori; aste di asset |

## 3. Funzionalità ancora bloccate

| Funzionalità | Blocco |
|---|---|
| **Vendere la produzione agli NPC** (fresco, sfuso, mensa) e comprare olive dagli NPC | P0-12 |
| **Ordini B2B** (nessun cliente genera ordini: manca l'acquisizione dei prospect) | MIG-DISC-28, DEC-113 |
| **Vendita al tick del centro vendita** | MIG-DISC-27 (`C_ref`) |
| Spedizioni B2B ed e-commerce, trasferimenti tra sedi, resi verso aziende, tratte P2P interdistrettuali | P0-09 |
| Generazione e partenza delle commesse consortili, fresco consortile | P0-12, P0-09, MIG-DISC-38/42 |
| Fiere, BIO/DOP, agenti | MIG-DISC-28/29/30 |
| Fitopatie (trattamenti FT senza effetto produttivo) | DEC-035, MIG-DISC-14 |
| Retrofit AG/BI/PR/LG/CM/EN | P0-11 |
| Minimi fornitore, TTL dei preventivi, XP P2P | P0-14, P0-22, P0-25 |
| Finanziamento del rinnovo e di inox, macchine agricole, usato, nuova sede | DEC-135, DEC-156 |
| Eliminazione delle aziende inattive | `account.inactive_liquidation_rules` (resta bloccata) |
| Clima reale | P0-01 |

**Conseguenza per l'alpha:** il ciclo di produzione e i costi sono giocabili per intero, ma **non esiste ancora alcuno sbocco di vendita per un giocatore singolo**. L'alpha attuale misura investimenti, costi, capacità, credito, chiusure d'annata e bilanci; i ricavi arrivano solo dopo le decisioni del §7.

## 4. Verifica normativa delle dodici proposte (nessuna approvazione registrata)

| Proposta | Regola vincolante già in vigore | Esito | Contraddizioni / note |
|---|---|---|---|
| DEC-019 prezzo marginale per SKU | Master §3: `count` personale «per cultivar, tecnologia, età originaria e superficie, indipendente dal distretto» | **Conforme** | Lo SKU del catalogo codifica esattamente quei quattro attributi (es. `NOCELLARA-T-5-5`) ed è indipendente dal distretto; contatore senza reset come richiesto |
| DEC-102 reputazione dinamica | Master §10: reputazione da medie mobili e pesi in `commercial`; Balance `rep_initial` 50, `rep_rolling_annate` 4, `rep_weights` (5 pesi), `satisfaction_weights` (5 pesi) | **Conforme, coefficienti presenti** | I pesi non hanno nomi delle componenti nel Balance: serve associare ciascun peso a una misura (puntualità, qualità, completezza…) — decisione, non un coefficiente. Senza vendite (B2B bloccato) la reputazione non cambierebbe comunque |
| DEC-106 nomi dei livelli geografici | Balance `commercial.geo_factor` [0,6; 0,8; 1; 1,5; 2] senza nomi (MIG-DISC-24) | **Ammissibile** come sola denominazione | Nessun vincolo normativo; i nomi non cambiano i valori. Proposta: locale, regionale, nazionale, europeo, internazionale (da approvare) |
| DEC-135 finanziamento del rinnovo | Balance già approvato: `finance.ltv.grove_renewal` 0,6, `duration_annate.grove_renewal` [3, 8], `purpose_product.grove_renewal` = strumentale; Master §13: solo il bene acquistato, test di durata utile | **Contraddizione**: il blocco di DEC-135 («nessun prodotto») contrasta con `purpose_product` del Balance | Il vero ostacolo è la vita utile del rinnovo non definita (MIG-DISC-18), necessaria al test di durata utile e all'ammortamento. Sblocco = decidere MIG-DISC-18, poi applicare le condizioni già approvate |
| DEC-156 estensione dei finanziamenti | Master §13 (3.5.22.10): garanzia solo sul bene acquistato, valore = min(prezzo, valore contabile) × LTV, test di durata utile; Balance: LTV e durate per `new_machine`, `used_machine` (0,6, 3–6 annate), `silo`, `building`, `warehouse`, `office` | **Conforme** se subordinata a garanzia e vita utile | Macchine agricole, usato all'asta e nuova sede hanno già finalità nel Balance; **inox** non ha finalità propria (decidere se rientra in `silo` o `new_machine`) |
| DEC-169 costo amministrativo | Master §15: «Admin di base da costi fissi e marginali per fascia»; Balance `management.admin_*` (fisso, per sede, per paese, soglie, aliquote, pesi, annate mobili) | **Conforme e già prevista** | Oggi solo mostrata: addebitarla è conforme senza nuovi coefficienti. Evitare la doppia imputazione con l'inefficienza del CEO e con gli stipendi (il Master vieta di duplicare sconti amministrativi) |
| DEC-170 abbandono senza recupero | Master §15: costo rateizzato per annata, pausa senza pagamento, nessun beneficio prima del completamento | **Compatibile** (il Master non lo vieta) | Nessuna contraddizione: rate pagate non recuperate, rate future annullate, nessun beneficio parziale |
| DEC-227 stipendi e affitti in vacanza | Master §17 (3.5.22.14) approvato: terzi alle scadenze originali; testo precedente: «salari, affitti» congelati | **Affitti conformi; stipendi da approvare** | Resta la discrepanza già segnalata in A01: la frase del §17 riallineata in M11-S02 senza approvazione su queste due voci. La proposta del proprietario, se approvata, la sana |
| DEC-229 contatore separato dell'età | Master §17: «età preservata»; §3: identità immutabile | **Conforme** (già implementato) | — |
| DEC-234 comandi finanziari in vacanza | Master §17: non alterare diritti di terzi; rientro sempre consentito | **Conforme** | Coerente con il piano da saturazione (24 h). Non implementato in questa tranche: richiede l'approvazione |
| DEC-239 perimetro Premium | Master §17 | **Conforme** | — |
| MIG-DISC-47 bacino unico condiviso | P0-15 approvato (3.5.22.9), Master §10 | **Conforme a P0-15**; contraddice la frase residua del §9 | Serve la correzione testuale del §9 (modifica del Master da approvare; non eseguita) |

## 5. P0-12 — Proposta quantitativa (solo sandbox sperimentale, dopo approvazione)

Modello come in `docs/M12_A01_Parametri_Pending.md` §3.5, con i principi richiesti. Valori **non** inseriti nel Balance né nel codice: file di proposta `docs/m12/P0-12_proposta_sandbox.json`.

| Grandezza | Regola | Valore iniziale proposto | Varianti di prova | Motivazione |
|---|---|---|---|---|
| Offerta per azienda O0 (olive per olio e mensa, sfuso in fusto/IBC) | k × capacità di campagna delle linee attive compatibili (ritmo per ora reale × `industrial_campaign_h`) | k = 1,0 | 0,5 · 1,5 | Basta a saturare la propria capacità a P = Pbase; account senza linee → offerta 0 |
| Offerta minima | Un ciclo della linea più piccola | 1 ciclo | — | Una linea appena acquistata non resta senza materia prima |
| Limite di distretto all'offerta | Σ O0 delle aziende del distretto ≤ f × produzione potenziale NPC del distretto (ettari del registro non controllati dai giocatori × resa T di riferimento della cultivar) | f = 0,10 | 0,05 · 0,20 | Con pochi giocatori il limite non morde; con molti impedisce offerta superiore a una quota plausibile del raccolto locale |
| Domanda NPC condivisa (fresco, sfuso, mensa) | Pool per distretto, categoria e cultivar: m × produzione potenziale dei terreni controllati dai giocatori nel distretto | m = 1,0 | 0,8 · 1,2 | Il mercato assorbe in media la produzione attesa dei giocatori, non oltre |
| Prezzo di vendita NPC (giocatore compra) | P* = Pbase·(D0/O)^(1/ε), D0 = O0 all'apertura, guardia [0,45; 2,5] | — (già nel Balance) | — | Prezzo crescente con il consumo |
| Prezzo d'acquisto NPC (giocatore vende) | Pbase × (residuo/D0)^(1/ε), mai sopra Pbase, mai sotto 0,45 × Pbase; pool esaurito → nessun acquisto | — (nessun numero nuovo) | — | Il prezzo d'acquisto non supera mai quello di vendita (≤ Pbase ≤ P*): nessun arbitraggio |
| Luogo di consegna delle vendite agli NPC | Ritiro presso il sito del venditore (logistica a carico del compratore, Master §9) | — | — | Nessuna dipendenza da P0-09 |
| Provenienza | Origine del lotto (`npc_purchase`, propria, P2P) persistita; i lotti d'origine NPC non trasformati non sono rivendibili agli NPC | — | — | Tracciabilità e divieto di rivendita |
| Rigenerazione | Solo all'apertura dell'annata, nessun riporto | — | — | Nessuna riserva infinita |
| Confezionati | Nessun acquirente NPC: solo canali commerciali | — | — | Già normato |

Nuovi coefficienti in tutto: **k, f, m**. Da validare con le simulazioni (fase 1 del piano A01) prima di renderli definitivi.

## 6. P0-09 — Metodo di completamento

**Metodo raccomandato (gratuito, riproducibile, verificabile):** OpenStreetMap + OSRM.

1. **Località rappresentative:** quelle di `land.districts` (48, in `docs/m12/P0-09_distretti.csv`). Geocodifica una tantum con Nominatim (OSM): coordinate e identificativo OSM del luogo salvati nel registro; il proprietario valida le 48 righe.
2. **Distanze stradali:** OSRM (backend open source) in locale via Docker, versione fissata, estratto Geofabrik datato delle nazioni attraversate (Spagna, Francia, Italia, Slovenia, Croazia, Bosnia, Montenegro, Albania, Grecia o l'estratto Europa). Profilo per mezzi su strada; una richiesta di percorso per ciascuna delle 1.128 coppie fuori diagonale, risposte JSON salvate con hash. Costo: nessuna licenza (dati ODbL con attribuzione), qualche ora di calcolo.
3. **Tratte marittime separate:** OSRM marca i passaggi `mode = ferry` (OSM `route=ferry`): la loro lunghezza va in `km_marittimi`, il resto in `km` stradali. Sicilia e Creta hanno sempre una tratta marittima verso l'esterno.
4. **Percorsi internazionali praticabili:** due calcoli per coppia internazionale — solo strada (traghetti esclusi dove esiste un'alternativa terrestre) e con traghetti consentiti; si sceglie la regola approvata dal proprietario (consigliata: minor tempo di percorrenza, che per Italia–Grecia seleziona di norma i traghetti adriatici).
5. **Validazione e pubblicazione:** `scripts/m12/validate-distance-matrix.py` (copertura, simmetria, tracciabilità, tratte insulari, disuguaglianza triangolare con tolleranza approvata), poi chiave del Balance con hash in una nuova versione.

Alternativa più rapida e meno riproducibile: servizio di matrice ospitato (openrouteservice, chiave gratuita, profilo mezzi pesanti), conservando le risposte. Da questo ambiente la rete esterna non è disponibile: il calcolo va fatto dal proprietario o su una macchina con accesso, con lo script che fornirò alla tranche successiva.

**Distanza intradistrettuale (diagonale):** proposta — **prima fascia tariffaria esistente (≤ 50 km: 15 € per pallet, 2 minuti reali)**, senza un numero di km nuovo; motivazione: i distretti sono aree comunali o intercomunali e la fascia minima è già nel registro. Il fresco locale continua a seguire `market.local_fresh_*`. Alternativa: distanza media interna calcolata con lo stesso servizio (richiede punti multipli per distretto, oggi non definiti). Trattamento del mare: fascia per i km stradali più una tariffa marittima da decidere, oppure km marittimi equivalenti — decisione del proprietario.

## 7. Decisioni strettamente indispensabili per il ciclo economico completo

In ordine di sblocco:

1. **P0-12** — approvare il modello del §5 e i valori sperimentali k, f, m (solo sandbox). Sblocca vendite e acquisti NPC di fresco, sfuso e mensa con ritiro presso il venditore: ciclo completo per le strategie agricola, agricola + frantoio e industriale.
2. **Canale per i confezionati** — almeno uno fra: (a) `C_ref` (MIG-DISC-27: fattore prezzo-qualità, `BOMref`, `process_ref`, `prep_ref`) per la vendita al centro vendita, senza trasporti; (b) acquisizione dei prospect B2B (MIG-DISC-28, campagne e agenti) con la reputazione DEC-102. Senza, mensa e confezionato non hanno sbocco.
3. **P0-09** — punti rappresentativi, regola delle tratte internazionali, trattamento del mare, diagonale. Sblocca spedizioni B2B ed e-commerce e consegne fra distretti (necessario per la strategia integrata e per il B2B dopo il punto 2).
4. **Clima** — approvare esplicitamente l'uso del seme sintetico nell'alpha privata (oggi ammesso solo «nei test»); P0-01 resta necessario per i mondi multiplayer.

Non indispensabili per l'alpha (possono restare bloccate): consorzi completi, fiere, BIO/DOP, retrofit, liquidazione, finanziamenti estesi.

## 8. Grafica

Ricontrollati tutti i rami remoti: **0 schermate `OE-*.png` e 0 asset in `public/assets/`** caricati. Manifest e piano d'integrazione non predisposti perché i file non sono disponibili; il manifest si rigenera con `python3 scripts/m11/ux-manifest.py` appena caricati (mockup in `references/ux/`, asset runtime in `public/assets/`, separati).

## 9. Verifiche eseguite

Vedi `docs/test-evidence/2026-12-08_M12_A02.md`.
