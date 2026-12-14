# M12-B07-B — Completamento del comparto commerciale e correzioni multiplayer

Ramo `migration-v3.5.22`, commit di codice `c0c9b4a`. Baseline 1197de0 / fb72f91 / 4ed2a35 (977/977, web 24/24, migrazione 0065, scenario `b05_v1`).
Tutto il nuovo comportamento è **sperimentale e confinato alla sandbox** (scenario `b07_v1`, default della sandbox; `SANDBOX_NPC_SCENARIO=b05_v1` per tornare indietro). Nessun parametro sperimentale è presentato come regola multiplayer definitiva.

## 1. Registro delle deliberazioni implementate

| N | Decisione | Implementazione | Evidenza |
|---|---|---|---|
| N1 | A: soddisfazione 0,30 puntualità / 0,25 conformità / 0,25 completezza / 0,15 prezzo / 0,05 affidabilità; retention a scaglioni | `services/v3522/satisfaction.ts` (`evaluateOrder`, `seasonCommercialClose`); scaglioni **discreti** (Master «a scaglioni»: nessuna interpolazione); estrazione sha256 deterministica per azienda/cliente/annata; nessuna valutazione senza ordini; esiti distinti `delivered` / `cancelled_no_fault` / `failed_seller` | m12-b07b-commerciale (puntuale, fallito, chiusura d’annata, idempotenza) |
| N1-bis | Reputazione 0,40 / 0,25 / 0,20 / 0,10 / 0,05 (sperimentale) | `com_reputation_seasons`, `companyReputation` = media ultime 4 annate, altrimenti 50; esclusi ordini `test_fixture` e clienti non del mondo; dettaglio indicatori nel pannello | idem; e2e-b07b |
| N2 | Chiusa, nessuna modifica | UX-B07-01 resta in backlog | — |
| N3 | B con capacità attiva | `alpha-npc-supply.ts`: `L_i = k × portate compatibili attive × 45 h`, `q ≤ min(L_i − P_i, C_d − U_d)`; curva su L_i e acquisti cumulati; preventivo senza effetti; tetto consumato al solo acquisto; pagamento + tetto + contatore + lotto in una transazione; `QUOTE_CHANGED` con nuovo preventivo; migrazione dei consumi precedenti (`consumption_basis`) senza duplicare né cancellare | m12-b07b-npc 4/4; e2e-b07b |
| N4 | A: `GDO_ref = max(ancora adeguata, floor)` con Δcontenuto; PK06/PK02/PK10; CA da seed | patè → PK10 (corretto PK09); Δcontenuto applicato; CA: vedi §3 | 172/172 calcolabili |
| N5 | A: netto = sgocciolato, peso lordo convenzionale | Etichette «Peso convenzionale … liquido di governo escluso» in confezionamento e ciclo di vita; nessun effetto su quantità, domanda, capacità, tariffe | web typecheck; e2e-b05b aggiornato all’etichetta |
| N6 | A sperimentale: Standard 40% / Selezione 45% / Premium 15% | Fasce sul tetto unico, limite e curva unici; qualità del lotto nota prima (motore esistente, chimica EVO verificata, nessuna riclassificazione); estrazione legata all’ordinale degli acquisti (niente rigenerazione con preventivi ripetuti); fascia esaurita = nessuna quantità extra; divieti di rivendita invariati | m12-b07b-npc; e2e-b07b |
| N8 | A, e = 0,30 | `ecommerce.ts`: 70/30 fisso del fabbisogno annuo acquisito (non ricalcolato sul residuo), bacino unico; paniere = max(1, round(AOV/prezzo)); preparazione 2,5 €/ordine, commissione 1,8%, WTP 0,95; ricavo, COGS e incasso alla partenza; arrivo con evento; nessun duplicato per tick, riavvio o campagne ripetute; fuori distretto non attivo | m12-b07b-commerciale (e-commerce); e2e-b07b |
| N9 | A | `gdo-contracts.ts`: campagna lead GDO/PL, gara 48 h, ammissibilità completa anche con unico offerente, punteggio con i pesi esistenti, volume in pallet completi prima dell’aggiudicazione (mai per eccesso), 4 consegne/annata a 42 h, prezzo fisso, 2 fallimenti → risoluzione, recesso 10% del residuo, rinnovo con retention, incasso 60 giorni simulati | m12-b07b-commerciale (gara multipla, gara deserta, contratto, recesso) |
| N10 | Approvata | HoReCa: partenza entro 72 h dall’accettazione; > 6 h 2%, > 24 h 5% (non cumulati, sul credito); fallimento 48 h dopo: 10% e annullamento, riserve liberate e domanda restituita al bacino; GDO/PL con le scadenze del contratto; nessun ordine geograficamente non eseguibile (clienti HoReCa solo nei distretti con sede) | m12-b07b-commerciale |
| N11 | Rinviata a M12-B08 | — | — |

## 2. Diff Master / Balance

- **Master**: una sola correzione autorizzata (conflitto §9–§10 pagamento GDO). §9 ora: «GDO e private label pagano a 60 giorni simulati dalla partenza (`commercial.payment_terms_sim_days`…)»; nota di revisione datata. Diff: `docs/m12-b07b/master_diff.txt`. Il codice già usava i 60 giorni simulati (misurati 27,6 h reali nel test). La chiave `market.gdo_payment_real_h` resta nel Balance senza uso. Termine PL verificato separatamente: 60 giorni simulati da §10, nessun nuovo termine.
- **Balance**: **nessuna modifica** (resta 3.5.22.14, `m00:validate` OK). L’autorizzazione circoscritta di N4 **non è stata usata**: vedi §3.

## 3. C_ref e copertura delle 172 referenze

- 172/172 calcolabili, floor definito su 172, 0 bloccate (`docs/M12_B07B_Cref.csv`, `docs/m12-b07b/n4_gdo_floor_ancora.csv`). Floor/ancora: min 1,038, mediana 1,102, max 1,118.
- Le 6 referenze di ancoraggio (PK06 1 L, PK02 1 kg sgocciolato, PK10 1 kg patè per olio/mensa/patè) sono complete; nessun’altra ancora ricalibrata.
- **CA (da confermare)**: in fase di implementazione ho trovato nel registro le righe `mensa.reference_prices` CA «WIP ossidato» già esistenti e già usate dalla filiera CA denocciolate come `seed_input`. In B07-A avevo dichiarato il prezzo CA assente: era un errore mio. Ho usato i valori del registro **senza toccare il Balance**:

  | Cultivar | Registro (usato) | Opzione I approvata | Differenza |
  |---|---|---|---|
  | Cerignola | 3,9525 | 4,05 (4,0462 non arrotondato) | −2,3% |
  | Hojiblanca | 2,783 | 2,84 (2,8356) | −1,9% |
  | Manzanilla | 2,8106 | 2,86 (2,8642) | −1,9% |

  Se preferisci i valori dell’Opzione I, serve una release 3.5.22.15 del Balance (patch circoscritta già autorizzata); la differenza resta sotto il 2,5%. Il seme non autorizza la vendita del semilavorato prima della sterilizzazione (invariato).

## 4. Concorrenza (integrazione, DB isolato)

- Preventivi concorrenti: tetto del distretto a 0 e nessuna riga di pool; qualità del preventivo stabile fra ripetizioni.
- Acquisti simultanei con tetto insufficiente: esattamente uno riesce, il perdente non paga e non lascia residui (anche con quota di fascia).
- Cambio di fascia senza azzeramento della curva; prezzo/disponibilità cambiati → `QUOTE_CHANGED` con nuovo preventivo.
- Macchina a fine vita → `NO_PACKAGING_LINE`, acquisti cumulati conservati.
- B01 aggiornato: concorrenza ora sul residuo del tetto del distretto (fixture dichiarata), non sulla vecchia riserva.

## 5. Test (distinti per livello)

| Livello | Risultato |
|---|---|
| Backend integrazione + unit (suite completa) | **123 file, 990/990** (`docs/test-evidence/m12-b07b/suite.log`); `m00:validate` OK |
| Unit | 435/435 |
| API (via `app.inject` nei test di integrazione) | rotte satisfaction, e-commerce, GDO, fasce dello sfuso coperte da m12-b07b-commerciale |
| Web (vitest) | 24/24; typecheck web e backend OK |
| Browser | e2e-b07b **23/23** (b07_v1, desktop e mobile 390 px); regressioni sotto `b05_v1`: e2e-b06 17/17, e2e-b05b 18/18, e2e-cycle-b02 21/21 |

Test esistenti modificati (semantica N3/N5 approvata, nessuna aspettativa allentata altrove): `m12-b01-alpha-npc` (concorrenza sul tetto del distretto), `m12-b05b` (consumo = litri acquistati; filtro degli ordini da pallet intero, prima fragile all’estrazione casuale), `m12-b06` (nessuna riserva al commit; consumo = kg acquistati), e2e-b06/e2e-b05b/e2e-b2b-b04/e2e-packaged-b03 (testi «limite individuale residuo», «Peso convenzionale», selettore Q85 univoco).

Evidenze numeriche (`docs/m12-b07b/evidenze_commerciale.json`):
- HoReCa puntuale: 23 ordini, 658 confezioni, soddisfazione 100, penale 0.
- HoReCa fallito: 24 ordini, penali 10% = 3.544,43 € su 5460; consumi di domanda restituiti, nessuna riserva attiva.
- HoReCa in ritardo 7 h: 23 ordini al 2%, 600,91 € dedotti dal credito.
- Reputazione: B 97,5 (annata 1), C 9,75 (annata 2, solo fallimenti); 70 eventi di retention, 49 mantenuti.
- GDO: offerta 960 latte/consegna (6 pallet), GDO_ref 56,63 €; concorrente con reputazione 50 < 60 escluso; gara con unico offerente non ammissibile → deserta, nessun contratto; due consegne fallite (5.164,67 € ciascuna) → risoluzione, consegna 4 annullata; recesso: 4 consegne, residuo 195.713,66 €, penale 19.571,37 €.
- E-commerce (40 h): 28 ordini, 112 bottiglie, AOV 65 €, uso e-commerce 112 L ≤ 30% di 1.049,7 L; fisico 248 L ≤ 70%; nessun ordine per l’azienda senza e-commerce.

## 6. Economia dei modelli commerciali

`scripts/m12/b07b-economia.ts` → `docs/m12-b07b/economia_canali.csv`: margine unitario per canale ai prezzi di riferimento su 172 referenze. **Nessuna referenza in perdita unitaria** su GDO, PL, e-commerce (AOV 65/85) o diretta.
Esempio Nocellara PK06: C_ref 10,33 €; margini GDO 0,91, PL 0,63, e-commerce 6,14, diretta 9,65 €/bottiglia.
Modello «centro L1 + una campagna social da 1.500 €» (≈ 1.050 L/annata acquisiti): diretta 735 L ≈ 7.090 €, e-commerce 315 L ≈ 1.930 € di margine lordo, contro gestione 1.000 €/annata, ammortamento 15.000 €/vita utile e campagna 1.500 €. Senza e-commerce il 30% del fabbisogno resta non servito (scelta N8 di quota fissa).
Rischio economico vero: **GDO/PL** hanno margine unitario sottile (≈ 6–9% di C_ref) e penali del 10% sul valore della consegna; due fallimenti cancellano il margine di molte consegne. È coerente con N9/N10, ma va osservato in playtest.

## 7. Matrice delle 418 funzioni

`docs/M12_B07B_Matrice_Funzionale.csv` (B06 conservata). Variazioni: FC-0070, 0071, 0074, 0076, 0080, 0081. Conteggi: backend sì 308 / parziale 51 / no 59; frontend sì 269; accessibile in gioco sì 223 / parziale 119; e2e sì 322; non implementate 60.

## 8. Blocchi residui

1. CA: valori del registro vs Opzione I (§3) — serve la tua scelta.
2. Vendite fuori distretto (HoReCa, GDO, e-commerce): bloccate da P0-09 (matrice delle distanze).
3. Agenti, fiere (N11): rinviati a M12-B08.
4. Qualità media venduta nella reputazione: con soli ordini falliti non c’è merce venduta; si usa la soddisfazione come indicatore di qualità (caso visto per C). Da confermare o normare.
5. Recesso GDO: la percentuale usa `commercial.b2b_failure_penalty` (0,10), pari al 10% deliberato; nessuna chiave dedicata.
6. Liquidazione delle aziende inattive: ancora bloccata. 151 decisioni pregresse: nessuna approvazione cumulativa.

## 9. Procedura VPS (a cura del proprietario; nessun mio intervento diretto)

1. Backup del database della sandbox (`pg_dump`). Nessuna cancellazione di salvataggi.
2. `git fetch && git checkout migration-v3.5.22 && git pull`.
3. `pnpm install --frozen-lockfile`.
4. `pnpm db:migrate`: applica **0066**, solo aggiunte e compatibile con PostgreSQL 16 (colonne su ordini B2B, centri, prezzi e vendite; tabelle retention, reputazione, ordini e-commerce, gare/offerte/contratti/consegne GDO; conto 5460 per le aziende esistenti). Ricalcola i consumi dei tetti NPC dagli acquisti effettivi: nessuna disponibilità duplicata, nessun consumo cancellato.
5. `pnpm --filter @olive/web build` e riavvio del servizio della sandbox.
6. Lo scenario predefinito diventa `b07_v1`. `SANDBOX_NPC_SCENARIO=b05_v1` ripristina il precedente.
7. Effetti visibili: selettore «Fascia» e limite individuale nello sfuso NPC (Mercato); pannelli «Soddisfazione, scadenze e reputazione» e «GDO e private label» in Commesse; scheda «E-commerce» nel Centro vendita; etichette di peso convenzionale nel confezionamento.

Nessun accesso a Neon, nessun deploy Render, nessun merge su main.

## 10. Proposta M12-B08

1. N11: agenti commerciali e fiere (conversione, costo fisso/commissione, capienza CRM).
2. Matrice geografica (P0-09) per sbloccare vendite e consegne fuori distretto.
3. Decisione CA (§3) ed eventuale Balance 3.5.22.15.
4. Playtest economico GDO/PL con più aziende per calibrare penali e punteggio.
5. Indicatore di qualità della reputazione con sole consegne fallite (§8.4).
