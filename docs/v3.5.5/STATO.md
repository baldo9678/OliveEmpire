# v3.5.5 — stato di implementazione (27/11/2026)

Audit e roadmap D1–D6: `docs/v3.5.5/AUDIT.md`. Configurazione `packages/balance/src/v355.ts` (`3.5.5-d1`), tabelle generate
`packages/balance/src/v355-data.ts`, motore puro `packages/simulation/src/v355.ts`. Catalogo di bilanciamento `2.24.0`, migrazioni `0027`–`0028`. Validazione economica v3.5.9 in `Olive_Empire_v3.5.9_Validazione_Economica.md`.

## D1 — audit, cataloghi, ritiro della terra nuda (completata)

| § | Regola | Stato | Test eseguiti |
|---|---|---|---|
| 2, 2.1, 2.2, 3 | 12 cultivar, 18 combinazioni, fasce storiche, costi colturali, fattori di rinnovo | Catalogo versionato | `v355-catalog` |
| 2.3 | Curve T/I/S, densità, piena produzione, rischio per età | Catalogo + motore (`yieldFraction`) | `v355-catalog` |
| 3–4 | 420 categorie `LAND:*` con €/ha e totali per taglia | Catalogo, seme in `land_categories` | A01 (`v355-catalog`, `v355-d1`) |
| 5 | `M = exp(0,06·n^2,5)`, onere 2%, multi-acquisto sequenziale, nessun plafond (Decimal) | Motore puro; tabella `company_asset_counters` vuota | A02, A03, A04 sul motore |
| 3 | Rinnovo €/ha × fattore, 2 h / 10 ha, età 1, nessun contatore | Motore puro | A08 (costo) sul motore |
| 6.1, 6.3, 6.5 | 60 linee, gerarchia di capacità, packaging per formato, premio a capacità equivalente | Catalogo, seme in `line_skus`, motore | I01, I05, I06, I13 sul motore |
| 7, 7.1, 7.2, 8, 8.1 | Metodi, whitelist, domanda 900 kt, listini olio e mensa | Catalogo (prezzi operativi invariati fino a D4, §8) | E02 (seme) |
| 9.1 | 48 distretti | Catalogo, seme in `districts` | `v355-catalog`, `v355-d1` |
| 11 | Amministrazione progressiva e C-level | Motore puro | E07 |
| 0.1 | Terra nuda non acquistabile (API 410 `RULE_RETIRED`, scheda rimossa); terreno nudo legacy completabile; vivaio solo come completamento legacy | Attivo | `v355-d1` |

Suite completa: 366 test verdi (43 file), typecheck e build web verdi; demo avviata su un database esistente: mondo aggiornato
dal catalogo 2.21.0 al 2.23.0 senza reset.

## v3.5.9 — P0 implementati (prezzi e CAPEX invariati, come chiede il §8 della v3.5.9)

| § | Regola | Test |
|---|---|---|
| 2 P0 | Capacità annua unica `lineAnnualCapacity`: batch = min(kg/ciclo × cicli interi, ricevimento t/h × 45 h), continue e confezionamento (ST in kg/h equivalenti) = kg/h × 120 h; utilizzo 65% una sola volta, separato dalla capacità fisica. XL primarie mensa 1.170.000 kg, ST XL 3.510.000 kg come la tabella v3.5.9 | `v355-catalog` |
| 2 P0 | Paté a resa unica 1,0516 (0,96 + 0,0916); ogni riga della domanda mensa ricostruita a ritroso dalle rese delle linee | `v355-catalog` |
| 4 P0 | Pool starter protetto per distretto: ettari maturi della tecnologia della dotazione riservati ai futuri ingressi (max fra 20 ingressi e la media mobile × peso × 4 annate, 10 ha ciascuno), restano NPC e producono; la dotazione li consuma, l'apertura d'annata li ricostituisce; l'espansione non può scendere sotto | `v355-d2` |

Non fatti e dichiarati: il simulatore end-to-end (P0-3) e il credito orario (P0-4) arrivano con D4–D6. `continuousHours = 120` è ricavato dalla riga ST della v3.5.9 (manca il codice v3.5.6 per verificarlo).

## D2 — mercato degli appezzamenti per categoria (completata)

| § | Regola | Test |
|---|---|---|
| 9 | Registro fisico per distretto (48, nelle regioni abilitate del mondo): riserva non piantata + coorti NPC per età e tecnologia + ettari dei giocatori = totale; quote di tecnologia iniziali I configurabili; crescita NPC 0,3%/annata a età 1 sulla riserva, rinnovo NPC oltre l'età massima, all'apertura d'annata | `v355-d2` (registro conservato) |
| 3–5 | Catalogo filtrabile con disponibilità reale per distretto, prezzo base e marginale, contatore; preventivo con scadenza 15 minuti e contatore fotografato; conferma atomica (contatore e distretto bloccati, disponibilità, tetto 20%, cassa); multi-acquisto in sequenza | A02, A03, A04, A05, A06, A09 |
| 5 | Premio a 1515, svalutato subito (5960/1595, fuori dall'EBITDA); onere 2% ripartito; fuori da garanzia fondiaria e patrimonio prudenziale | A03 + E08 |
| 3 | Rinnovo come servizio: €/ha × fattore, età 1, stessa cultivar e tecnologia, 2 h ogni 10 ha con uliveto non lavorabile, piante vecchie stornate al netto dell'ammortamento, nessun terreno né contatore, irrigazione conservata; completamento dei terreni nudi legacy con una delle 18 combinazioni | A08 |
| 0.1 | Ritirati listino storico degli uliveti, vivaio e relativi preventivi (410); Picual e Arbequina non più tradizionali nel catalogo; superintensivo fermo al 60% oltre 25 anni | `v353-m2`, `v355-d2`, `v355-catalog` |

Dotazione iniziale: 10 ha maturi dal pool del distretto della cultivar (Picual e Arbequina intensivo 5 anni, le altre tradizionale 30 anni), conferiti al prezzo fisico della categoria XS; senza distretti abilitati per la cultivar resta la dotazione storica. Interfaccia: nuova schermata Terreni per categoria e distretto, rinnovo e completamento nella cartella dell'uliveto.

### Non ancora attivo (dichiarato)

- Usato fondiario fra giocatori con premio individuale all'NPC (A07) e plafond del 30% sull'approvvigionamento (A10): D4 con i contratti e i distretti come geografia.
- Il registro dei distretti convive con la superficie per regione del C2 (`region_land`), che resta il limite delle compere legacy: si unificano in D4.
- Linee acquistabili, ritiro dei componenti singoli, nuovi metodi mensa: D3.
- Distretti come geografia del gioco, antitrust, prezzi v3.5.5 operativi, amministrazione contabilizzata: D4.
