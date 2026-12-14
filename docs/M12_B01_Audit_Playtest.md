# M12-B01 — Audit funzionale, analisi del playtesting e sblocco del ciclo produttivo

Data 2026-12-14 · branch `migration-v3.5.22` · base VPS 573a978 (M12-A02) · Balance 3.5.22.14 invariato · Master invariato.
Comprende il lavoro recuperato del brief M12-B01 v1 (2026-12-08, interrotto): mercato NPC sperimentale P0-12 per la sola alpha.

> **Errata 2026-12-14.** Vedi `docs/M12_B01_Decisioni_DEC242_249.md` §0: (1) il Pbase dello sfuso (DEC-242) non è conforme al Master §9 (ancora `seed_bulk_Q90_eur_L`); (2) il «97% a olio» vale solo per la riproduzione non gestita a 2,6 g, non per la partita del proprietario (6,86 g); (3) DEC-245, 246 e 247 sono riformulate. Le conclusioni su FRA e IND sono da rileggere alla luce di (1).

## 1. Sintesi

- **P0-A (raccolta da mensa): nessun bug nel backend.** Nocellara ha la finestra mensa alle ore **96–134** dell'annata e quella da olio alle **120–168** (`agriculture.phenology`, nessuno sfasamento per Nocellara). La raccolta da mensa non dipende dagli impianti propri. Il dialogo però non mostrava né le finestre né la classificazione attesa. Si sono sommate due cause:
  1. fuori finestra il preventivo diceva solo «Finestra di raccolta chiusa»;
  2. dentro la finestra, senza nutrizione in accrescimento (CO04) e con stress idrico, il peso medio dei frutti scende a circa 2,6 g. Il calibro minimo da mensa (260 olive/kg) corrisponde a circa 3,85 g, quindi **circa il 97% del raccolto è classificato come olive da olio** anche scegliendo «Mensa».

  I circa 446 kg di differenza tra raccolto (31.796 kg) e olive da olio (31.350 kg) sono lo **scarto di cernita** (≈1,4%, `reject_base`/`reject_health`). Corretto lato UX: finestre visibili con il loro stato, destinazione predefinita, anteprima della classificazione e avviso quando meno della metà raggiunge i calibri. Soglie e finestre invariate.
- **P0-B (conferimento): il backend esisteva già, il frontend era un segnaposto M03.** `DeliveryDialog` (OE-057) mostrava ogni destinazione come «non implementata» e il pulsante si limitava a chiudere il dialogo. Ora il conferimento interno a una sede propria è attivo:
  - lotti raggruppati, selezione massiva;
  - invio lotto per lotto, partendo dalla qualità più bassa;
  - esito per lotto;
  - motivo esplicito quando manca una sede compatibile.

  La destinazione «compratore» resta bloccata (M06/M09, P0-09).
- **P0-C (filiere).** Nel backend entrambe le filiere sono continue fino al prodotto finito: le coprono i test esistenti m04 e m05 e i test nuovi. **La vendita dei confezionati e dei semilavorati da mensa non ha sbocco**: non esiste una generazione di ordini B2B e la GDO richiede C_ref (MIG-DISC-27/28). Serve una decisione normativa (§8).
- **P0-D (mercato NPC).** È stato recuperato il P0-12 sperimentale approvato il 2026-12-08: k = 1,0, f = 0,10, m = 1,0, attivo solo nella sandbox alpha, migrazione 0061. Copre:
  - l'acquisto di olive da olio e da mensa dai frantoi e dagli stabilimenti;
  - la vendita di olive fresche e di olio sfuso EVO;
  - riserve e domanda finite per annata, prezzi integrati lungo la riserva con guardie 0,45–2,5 × Pbase, nessuna rivendita di merce NPC non trasformata.

  Dei cinque modelli d'impresa ne sono **giocabili tre**: olivicoltore da olio, olivicoltore da mensa e frantoio sul solo sfuso. Lo stabilimento da mensa e l'azienda integrata si fermano alla vendita del prodotto trasformato (§7).
- **P0-E (integrità).** Massa, tracciabilità, idempotenza e riconciliazione sono verificate sui nuovi percorsi, compresa la correzione degli arrotondamenti al centesimo nelle vendite parziali agli NPC. Sono emerse due criticità P1 nuove:
  - le olive fresche deteriorate restano a valore storico pieno, senza svalutazione;
  - lo scarto di cernita compare solo in `agri_harvest_tranches`, non nel registro di magazzino.
- **Prove.**
  - Suite completa: 109 file, 933/933 (baseline 917).
  - Test di integrazione nuovi: 10/10 (`m12-b01-playtest` 4, `m12-b01-alpha-npc` 5, `m12-b01-sim-alpha` 1).
  - Test unitari `m12-b01`: verde.
  - E2E in browser sulla sandbox (riproduzione del playtesting): **22/22**.
  - E2E alpha M12-A02: 21/21.

## 2. Diagnosi delle cause tecniche

| Problema | Causa | Evidenza |
|---|---|---|
| Mensa «non selezionabile» | La finestra mensa [96,134] h non era mostrata nel dialogo; il rifiuto arrivava solo dal preventivo. Il playtester ha raccolto dopo la finestra, oppure dentro la finestra con frutti sotto calibro. | Diagnosi via API a h100/110/125: pianificata; da h135: «Finestra di raccolta chiusa»; prima di h96: «Stato colturale non ancora calcolabile» |
| Tutto il raccolto finisce a olio | `cropModel`: peso = 8 g × (0,45 + 0,55·n₃) × (0,65 + 0,35·ws) × … Senza CO04 e con stress idrico il peso è circa 2,6 g, sotto il calibro minimo di 3,85 g (`calibre_upper_olives_kg[8]` = 260) | Sandbox: 6.864 kg raccolti → 147 kg mensa, 6.620 kg olio, 96 kg scarto (peso medio 2,57 g) |
| 31.796 kg raccolti contro 31.350 kg da olio | Scarto di cernita `reject_base` + `reject_health·(1−h)` | `agri_harvest_tranches.reject`; vale l'uguaglianza raccolto = lotti + scarto |
| Tranche da circa 1.800 kg | Una tranche per ogni `AGRI_HARVEST_TICK`, con `clock.production_tick_min` = 20 min. La quota è proporzionale alla durata, quindi capacità della squadra × 20 min (`agri-ops.ts`, intorno alla riga 425). Ogni tranche genera fino a quattro lotti (tre calibri e olio) | Comportamento previsto; il problema è nella UX (§4) |
| Conferimento «non implementato» | `DeliveryDialog` era rimasto il segnaposto M03 anche dopo che M04 aveva registrato `own_facility` (`industry-pipeline.ts` riga 314) | `POST /agronomy/harvest/deliveries` funzionante nei test m04 |
| Nessun ricavo | Senza P0-12 non esisteva alcun acquirente: la destinazione `buyer` è bloccata e non ci sono ordini B2B | Mercato NPC alpha recuperato |
| Residuo raccoglibile dopo una raccolta completa | La resa è dinamica (il peso cambia nel tempo): `harvestable = yield(t) − harvested` può restare intorno al 7% dentro la finestra | Test `m12-b01-playtest` (P2, comunicazione) |

## 3. Modifiche effettuate

1. **Finestre di raccolta (P0-A).**
   - `AgronomyFolder.harvestWindows` contiene la finestra mensa e quella da olio, con ore, istanti UTC e stato (`not_yet` / `open` / `closed`).
   - `HarvestDialog` mostra entrambe le finestre e imposta come predefinita la destinazione la cui finestra è aperta.
   - Compare un avviso se si sceglie una destinazione fuori finestra; l'opzione mensa è nascosta per le cultivar senza uso mensa; una nota chiarisce che la raccolta da mensa non richiede impianti.
2. **Anteprima della classificazione (P0-A).**
   - `harvestQuote` aggiunge `detail.expectedSplit` (calcolato con `classifyHarvest` sullo stato colturale attuale) e `minTableWeightG`.
   - Il dialogo mostra i chilogrammi stimati per calibro, olio e scarto, con le rispettive qualità e il peso medio.
   - Se la quota da mensa è sotto il 50% compare un avviso con le leve agronomiche del modello. È solo una lettura: nessuna regola cambiata.
3. **Conferimento (P0-B).** `DeliveryDialog` riscritto:
   - gruppi per categoria, cultivar, annata e distretto, con caselle per gruppo e per lotto;
   - selezionabili solo i distretti con sede compatibile;
   - invio sequenziale, uno per lotto, partendo dalla qualità attuale più bassa;
   - esito per lotto e motivo di blocco.
4. **Mercato NPC alpha (P0-D, recuperato da v1).**
   - Pura: `packages/simulation/src/v3522/alpha-npc.ts`.
   - Servizio: `packages/database/src/services/v3522/alpha-npc.ts`.
   - Migrazione `0061_alpha_npc_market.sql`.
   - Rotte `apps/api/src/routes-alpha-npc.ts`, registrate solo da `sandbox.ts`.
   - Scheda `AlphaNpcMarket` nel Mercato: le vendite sono ordinate per quantità, con calibro e quantità piccole a due decimali.
   - Il pannello sandbox dichiara il clima sintetico e il mercato sperimentale.
   - Il gate richiede tutte e tre le condizioni: riga `alpha_market_worlds`, `clock_mode = 'virtual'` e `NODE_ENV ≠ production`.
5. **Integrità (P0-E).** Vendita parziale agli NPC: il valore contabile del lotto si riduce del costo del venduto arrotondato al centesimo; il residuo va in un movimento `revalue`, perché `stock_movements` è immutabile. La riconciliazione resta esatta.
6. **Nuovo test di regressione del playtesting** e **nuova e2e in browser** `scripts/alpha/e2e-playtest-b01.py`.
7. **Matrice funzionale a 10 stati**, generata da `scripts/m12/functional-matrix.py`.

## 4. File modificati

| File | Natura |
|---|---|
| `packages/database/src/services/v3522/agronomy.ts` | finestre nella cartella |
| `packages/database/src/services/v3522/agri-ops.ts` | anteprima della classificazione nel preventivo |
| `packages/database/src/services/v3522/industry-pipeline.ts` | `siteFamilyRatePerRealH` (capacità per il mercato NPC) |
| `packages/database/src/services/v3522/alpha-npc.ts` (nuovo), `index.ts` | mercato NPC alpha |
| `packages/simulation/src/v3522/alpha-npc.ts` (nuovo), `index.ts` | formule pure P0-12 |
| `packages/database/migrations/0061_alpha_npc_market.sql` (nuovo) | 5 tabelle alpha, additive |
| `apps/api/src/routes-alpha-npc.ts` (nuovo), `apps/api/src/sandbox.ts` | rotte solo sandbox |
| `apps/web/src/features/land-api.ts`, `pages/land/PlotFolderPage.tsx`, `pages/land/AgriOps.tsx`, `pages/land/AgriPlanning.tsx` | P0-A, P0-B |
| `apps/web/src/features/pages/market/AlphaNpcMarket.tsx` (nuovo), `MarketPages.tsx`, `pages/SandboxBar.tsx` | mercato alpha |
| `tests/unit/m12-b01.test.ts`, `tests/integration/m12-b01-{playtest,alpha-npc,sim-alpha}.test.ts` | test |
| `scripts/alpha/e2e-playtest-b01.py`, `scripts/m12/functional-matrix.py` | e2e e matrice |
| `docs/M12_B01_*`, `docs/Implementation_Status.md`, `docs/Development_Roadmap.md`, `docs/screenshots/m12/b01-*`, `docs/test-evidence/m12-b01/*` | documentazione e prove |

Master, Balance, `Navigation.json`, `UX_Registry.json` e `Functional_Coverage.csv` sono invariati.

## 5. Test

| Prova | Esito | Evidenza |
|---|---|---|
| Suite completa (baseline 917 + nuovi) | **109 file, 933/933** | `docs/test-evidence/m12-b01/full-suite.log` |
| Typecheck radice e web; test web | verde; 24/24 | `docs/test-evidence/m12-b01/web.log` |
| `m00:validate` | Balance 3.5.22.14 valido, hash c280913b…, pending 8 | — |
| Integrazione M12-B01 | 10/10 | file di test |
| E2E playtesting in browser (desktop 1440 e mobile 390) | 22/22 | `docs/test-evidence/m12-b01/e2e-playtest.log`, `docs/screenshots/m12/b01-*.png` |
| E2E alpha M12-A02 (regressione del pannello) | 21/21 | `docs/test-evidence/m12-b01/e2e-alpha.log` |

Percorso della e2e del playtesting:
1. onboarding Nocellara T;
2. finestra mensa aperta, destinazione Mensa predefinita, anteprima per calibro, raccolta autorizzata senza impianti;
3. massa: raccolto = lotti + scarto;
4. conferimento senza sede: bloccato con motivo;
5. vendita NPC di olive da mensa;
6. sede in affitto con CR + 3 silos, poi conferimento massivo (massa conservata, nessun lotto duplicato);
7. olive nei silos dopo l'avanzamento;
8. riconciliazione contabile, nessun overflow su mobile, nessun errore JavaScript.

## 6. Matrice funzionale (418 funzioni, 10 stati)

`docs/M12_B01_Matrice_Funzionale.csv`. Gli stati sono derivati meccanicamente dal registro (`implementazione`, `test`, `gate_balance`, `note`) e dal censimento dei segnaposto. Le 8 righe toccate da M12-B01 sono sostituite con evidenza verificata. **Non è una verifica riga per riga.** In particolare la colonna e2e riflette ciò che il registro dichiara.

| Stato | sì | parziale | no | n.a. |
|---|---|---|---|---|
| 1 normativa | 417 | 1 | 0 | — |
| 2 backend | 296 | 55 | 67 | — |
| 3 API | 294 | 55 | 64 | 5 |
| 4 frontend | 249 | 30 | 53 | 86 |
| 5 accessibile in gioco | 216 | 114 | 67 | 21 |
| 6 test unitari/integrazione | 365 | — | 53 | — |
| 7 e2e (dichiarati) | 313 | — | 105 | — |
| 8 bloccata da decisione | 47 | — | 371 | — |
| 9 bloccata da dipendenza tecnica | 31 | — | 387 | — |
| 10 non implementata | 67 | — | 351 | — |

**Censimento dei segnaposto nel frontend** (`LockedAction kind="not_implemented"`, 12 occorrenze in 11 file; nel sorgente non ci sono TODO o FIXME):

| Posizione | Azione | Causa del blocco |
|---|---|---|
| TutorialPage:52 | passi del tutorial | moduli successivi |
| IndustryPipeline:213 | pipeline CF→ST | modulo |
| IndustryPipeline:259 | fusti e IBC | parametri contenitori |
| IndustryLifecycle:35 | distinta pallet | parametri |
| IndustryPages:136 | linee | blocco parametro/modulo |
| IndustryPages:316 | conservazione climatizzata, fusti | — |
| IndustryPages:349 | aggiungi al catalogo | — |
| ResearchS02:193 | achievement per ramo | — |
| CommercialS03Pages:101 | attiva certificazione | — |
| AccountPage:87 | gestisci abbonamento | — |
| ConsortiumPages:149 | votazione straordinaria (se regole inattive) | — |
| ConsortiumPages:377 | aste di licenze e specialisti | — |

A questi si aggiungono:
- la destinazione «compratore» in AgriPlanning:252;
- `PlaceholderPage` per le rotte senza schermata dedicata (solo l'onboarding OE-039…042, gestito altrove).

`AgriPlanning` non ha più segnaposti per il conferimento interno.

**Problemi UX del playtesting (§4 del brief), classificati senza redesign:**

| ID | Problema | Classe | Stato |
|---|---|---|---|
| UX-01 | Finestre di raccolta invisibili | P0 | risolto |
| UX-02 | Esito per calibro ignoto prima dell'autorizzazione | P0 | risolto (anteprima e avviso) |
| UX-03 | Conferimento come segnaposto | P0 | risolto |
| UX-04 | Frammentazione in molti lotti (tranche da 20 min × 4 classi): circa 12 tranche e fino a 48 lotti per raccolta | P1 | piano qui sotto |
| UX-05 | Vendita NPC lotto per lotto, con residui sotto 1 kg | P1 | ordinamento e calibro introdotti; vendita massiva da fare |
| UX-06 | Scarto di cernita non spiegato nel riepilogo raccolto | P2 | aperto |
| UX-07 | Residuo raccoglibile dopo una raccolta «completata» | P2 | aperto |

**Piano proposto, non implementato:**
1. raggruppamento logico dei lotti di raccolta per (passaggio, categoria) mantenendo i lotti fisici per la tracciabilità;
2. vendita massiva per gruppo con quantità personalizzata;
3. allocazione automatica FEFO, che consuma prima la qualità più bassa e prossima al deterioramento;
4. vista di tracciabilità lotto → tranche → passaggio → appezzamento;
5. scarto e residuo spiegati nel riepilogo della raccolta.

## 7. Blocchi residui

**P0**
- **P0-12 multiplayer.** Il mercato NPC è approvato solo per l'alpha. La produzione multiplayer resta senza acquirenti: occorre la decisione normativa definitiva.
- **Sbocco dei trasformati da mensa e dei confezionati.** Lo stabilimento da mensa e l'azienda integrata non possono vendere il proprio output (nessun ordine B2B generato: MIG-DISC-28; GDO bloccata da C_ref: MIG-DISC-27).
- **Classi d'olio diverse da EVO** (`OIL_CLASS_NOT_PRICED`). Un frantoio che produce vergine non può vendere: servono i fattori di classe.

**P1**
- **Domanda d'olio per le strategie industriali.** La domanda NPC è m × potenziale dei terreni dei giocatori: un'industria senza terreni ha domanda d'olio quasi nulla. Nella simulazione l'industria ha immobilizzato 95 t di fresco e si è trovata senza liquidità.
- **Svalutazione del fresco deteriorato.** La qualità decade ma la massa e il valore restano pieni: nella simulazione 90 t di olive restano a valore pieno per due annate.
- **Scarto di cernita fuori dal registro di magazzino.** È tracciato in `agri_harvest_tranches`, ma senza un movimento di scarto.
- **P0-09 distanze.** Senza `logistics.distance_matrix_km` il conferimento fuori distretto e la consegna verso i compratori restano bloccati.
- **UX-04 e UX-05.**

**P2**
- UX-06 e UX-07;
- 27 mockup non catalogati in `references/ux_import/` (nessun OE-ID);
- segnaposti del censimento non legati al ciclo produttivo.

## 8. Decisioni normative richieste

| ID | Decisione | Proposta motivata (non implementata dove indicato) |
|---|---|---|
| DEC-242 | Pbase dell'olio sfuso EVO nell'alpha | (fresh_oil + baseline_FR_eur_kg) × densità / resa in olio. **Implementata solo nella sandbox** come interpretazione: confermare o correggere |
| DEC-243 | Segmenti di elasticità | fresco da olio → industria; fresco da mensa → standard_mensa; sfuso → mono. **Implementata solo nella sandbox** |
| DEC-244 | Domanda NPC dei semilavorati da mensa | Pbase = `mensa.reference_prices.seed_output_eur_kg` in pass-through, stessa curva e guardie. In attesa |
| DEC-245 | Domanda NPC dei confezionati (olio e mensa) | Canale temporaneo «B2B NPC» con domanda finita per distretto, in attesa di MIG-DISC-27/28. In attesa |
| DEC-246 | Dimensionamento della domanda d'olio | m applicato a (terreni dei giocatori + capacità FR installata × campagna), così che un frantoio puro abbia mercato. In attesa |
| DEC-247 | Fattori di classe per vergine e lampante | Valori da approvare: nessun valore inventato |
| DEC-248 | Svalutazione del fresco deteriorato | Valore contabile × Q(t)/Q₀ con movimento `revalue` al tick di qualità, oppure in chiusura d'annata. In attesa |
| DEC-249 | Scarto di cernita a magazzino | Movimento `scrap` a valore zero per tracciabilità, senza effetti economici. In attesa |
| MIG-DISC-27 | C_ref per la GDO | Già aperto |
| MIG-DISC-28 | Acquisizione dei prospect B2B | Già aperto |
| P0-09 | Distanze | Matrice OSM + OSRM, metodo in `docs/M12_A02_Alpha.md` |
| P0-12 | Mercato NPC multiplayer | Estendere o meno i parametri alpha; scenari alternativi già configurabili (`SANDBOX_NPC_SCENARIO`) |

Le 151 decisioni cumulative non sono state approvate. La liquidazione delle aziende inattive resta bloccata.

## 9. Commit

Commit **`6a9cfd8`** sul branch `migration-v3.5.22` (base 573a978), pushato su origin.

## 10. Aggiornamento della VPS senza perdita dei salvataggi

Da eseguire sulla VPS, non è stato fatto in questa sessione.

1. Backup: `pg_dump -Fc -d <db_alpha> -f ~/backup/olive_$(date +%F_%H%M).dump`.
2. `cd <repo> && git fetch && git checkout migration-v3.5.22 && git pull --ff-only`.
3. `pnpm install --frozen-lockfile`.
4. `pnpm db:migrate`: applica solo la **0061** (cinque tabelle `alpha_*` nuove, additive, nessuna modifica ai dati esistenti; `sandbox_meta` resta invariata).
5. `pnpm --filter @olive/web build` e pubblicazione della `dist` nella cartella servita da Nginx.
6. `sudo systemctl restart <servizio-backend>`; verificare con `journalctl -u <servizio-backend> -n 50`. Deve comparire la riga `[sandbox] mercato NPC sperimentale: k=1 f=0.1 m=1 (base)`.
7. Il mercato si abilita da solo per il mondo sandbox attivo; si disattiva con `SANDBOX_NPC_MARKET=false`. Lo scenario si sceglie con `SANDBOX_NPC_SCENARIO` (`base`, `offerta_bassa`, `offerta_alta`, `domanda_bassa`, `domanda_alta`).
8. Smoke test: Mercato → scheda «Mercato NPC sperimentale (solo alpha)»; cartella di un appezzamento → «Raccolta» con le finestre visibili.

Rollback: ripristino del dump e `git checkout 573a978`. La 0061 si annulla eliminando le tabelle `alpha_*`, che non hanno dipendenze esterne.

## 11. Prossima milestone proposta: M12-B02

1. Decisioni del proprietario sulle voci DEC-244…249, sugli sbocchi dei trasformati e sulla domanda d'olio.
2. Dopo l'approvazione: sbocchi NPC per semilavorati da mensa e confezionati, svalutazione del fresco, scarto a magazzino.
3. UX-04 e UX-05: raggruppamento, vendita massiva, allocazione FEFO, tracciabilità.
4. Nuovo playtesting di tre annate su VPS con i cinque modelli d'impresa, poi la simulazione delle 500 aziende (finora non eseguita, come da vincolo).
