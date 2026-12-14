# M12-B05-B — Attuazione delle deliberazioni, logistica locale e completamento commerciale

Data 2026-12-14 · branch `migration-v3.5.22`.

| Voce | Stato |
|---|---|
| Base | fd7a76b / 8ed69df / 254c3ff |
| Commit Master §9 | `e2e664d` |
| Commit funzionale | nel Registro sessioni |
| Migrazione | **0064** (additiva) |
| Balance | 3.5.22.14 **invariato** |
| Parametri sperimentali | versionati come scenario sandbox `b05_v1` (`docs/m12-b05b/parametri_sandbox_b05_v1.json`). **Non** sono il bilanciamento definitivo multiplayer |
| Database usato | solo isolato locale (PostgreSQL 16) |
| VPS e salvataggi | nessun intervento sulla VPS, nessun salvataggio cancellato |
| Liquidazione | resta bloccata |

## 1. Sintesi

| Criterio di accettazione (browser) | Esito | Evidenza |
|---|---|---|
| 1. Agricoltore che raccoglie e vende fresco | ✔ | e2e-cycle-b02 sotto `b05_v1` 21/21 |
| 2. Frantoio che compra olive e vende sfuso | ✔ | e2e-alpha sotto `b05_v1` 21/21 |
| 3. Stabilimento mensa che vende semilavorati | ✔ | e2e-cycle-b02 sotto `b05_v1` 21/21 |
| 4. Confezionatore senza molitura che compra sfuso NPC e vende confezionati | ✔ | **e2e-b05b** 18/18: 2.000 L in IBC, 1.800 bottiglie, vendita diretta e HoReCa |
| 5. Distributore che compra confezionati P2P e li commercializza | ✔ in integrazione (m12-b05b) | **Non** collaudato nel browser: nessuno script per l'interfaccia P2P. La rivendita usa gli stessi canali del criterio 9 |
| 6. Campagna con ufficio L1 che genera ordini spedibili | ✔ | e2e-b05b: 4 campagne, 24 clienti (≤ 25), offerte accettate dall'interfaccia |
| 7. Consegna HoReCa locale con arrivo, soddisfazione e incasso | ✔ arrivo e incasso; **soddisfazione no** | e2e-b05b: consegnato dopo la partenza (prima fascia), crediti incassati, 1100 a zero. La soddisfazione non è calcolabile (decisione N1) |
| 8. Centro vendita senza clienti, nessun ricavo | ✔ | e2e-b05b (0 vendite, 4200 = 0); concorrenza con 25 centri: 0 vendite senza campagne |
| 9. Centro vendita con clienti acquisiti che consuma domanda condivisa | ✔ | e2e-b05b e m12-b05b: due aziende sullo stesso bacino, consumo ≤ fabbisogno acquisito, ogni litro consumato una sola volta |
| 10. Lotto svalutato poi venduto senza doppia perdita | ✔ in integrazione | **Non** nel browser: non esiste una schermata delle rettifiche. La svalutazione compare solo nel conto 5810 del conto economico |
| E-commerce locale | **non operativo** | Manca la regola d'ordine (N8) |
| Contratti GDO e PL | **non operativi** | Mancano frequenze, quantità e penalità (§8) |

**Test:**

| Prova | Risultato |
|---|---|
| Backend | **119 file, 970/970** (era 958) |
| Web | 24/24 |
| Typecheck | OK |
| `m00:validate` | OK |
| e2e-b05b | 18/18 |
| Regressioni sotto `b05_v1` | e2e-alpha 21/21, e2e-cycle-b02 21/21 |
| Regressioni con lo scenario `base` | e2e-packaged-b03 16/16, e2e-playtest-b01 22/22, e2e-b2b-b04 17/17 |

## 2. Registro delle decisioni applicate

### 2.1 Approvate e applicate come regole

- **Master §9 (P0-15).** Sostituito il testo; inserita la nota di revisione (commit `e2e664d`), con l'autorizzazione esplicita del proprietario. Nessun controllo aggirato.
- **DEC-248-NRV.** A fine annata il lotto vale il minore fra valore contabile e realizzo netto.
  - Destinazioni considerate praticabili:
    - fresco proprio → bid NPC alla Q corrente;
    - fresco NPC → molitura, solo se c'è un frantoio, altrimenti 0;
    - sfuso → bid scontato;
    - lampante → acquirente non alimentare;
    - semilavorati → DEC-244-Q.
  - Il costo storico è conservato in `cost_original`; ripristino fino al costo; conto 5810.
  - Tabella `inv_nrv_adjustments` con una riga per lotto e annata.
  - COGS e scarti successivi usano il valore residuo.
  - La svalutazione precede le imposte e l'istantanea d'annata, quindi entra in bilancio, patrimonio prudenziale e rating.
  - Esclusi: lotti confezionati (nessuna destinazione NPC praticabile) e olio NPC non trasformato.
- **DEC-252.** prep_ref B2B = 0: preparazione compresa nel BOM secondario.
- **DEC-257.** Nessuna offerta NPC di confezionati; il distributore compra P2P.
- **DEC-259.**
  - Ancora per formato = ancora netta × netto + delta di BOM rispetto al formato di riferimento (olio PK06, olive PK02, patè PK09). Il delta di lavorazione è nullo per costruzione (lineare nel netto).
  - La provenienza storica delle 62 ancore **non è documentata** nel repository: ho applicato la convenzione approvata.
  - Massimo fra ancora e floor invariato.
  - Le 6 referenze senza C_ref sono le Californiane «intere» (Cerignola, Hojiblanca, Manzanilla × PK01/PK02).
- **DEC-260.** Ricavo, COGS e credito alla partenza; arrivo dopo il tempo della prima fascia (evento `B2B_ARRIVAL`); XP di consegna solo all'arrivo, mai una conferma fittizia.

### 2.2 Approvate come sperimentali, solo nella sandbox (`b05_v1`)

- **P0-12:** k 1,00 · f 0,10 · λ 0,25 · λ_semi 0,25.
- **DEC-254:** bacino unico del fresco (olio + mensa, chiave `fresh_all`) = λ × f × (ha_distretto − ha_giocatori) × resa_T; m non usato. Separazione dei bacini:

  | Bacino | Base | Unità |
  |---|---|---|
  | Fresco (olio + mensa) | potenziale NPC | kg |
  | Sfuso | potenziale NPC convertito in L | L |
  | Semilavorati | potenziale NPC | kg |
  | Lampante non alimentare | λ_NF sulla base dello sfuso | L |

  Il tetto d'**offerta** è unico in kg equivalenti per il fresco e lo sfuso NPC.
- **DEC-255:** sconto del bid dello sfuso 5% (chiave autonoma `bulkBidDiscount`), applicato dopo la curva e la guardia, una sola volta.
- **DEC-247-NF:**
  - prezzo = ancora × nodo minimo (0,30); poi curva industria con guardia 0,45, nessun secondo nodo;
  - bacino separato `lampante_nf` con λ_NF 0,02;
  - IBC interi da 1.000 L oppure lotto intero; destinazione tracciata;
  - il lampante resta escluso da blend (controllo esistente) e confezionamento (controllo esistente); nessuna offerta NPC di lampante.
- **DEC-244-Q:** P = P_ref × n(Q)/n(85) sui semilavorati; pass-through senza qualità.
- **DEC-251 (a):** margini del blend per l'olio monocultivar e, nella sandbox, anche per mensa e patè (`consumerAllFamilies`).
- **DEC-253 (a) HoReCa:** già implementata in M12-B04, ora attiva per default in `b05_v1`.
- **DEC-256 sfuso:**
  - riserva min(k × capacità IM × 45 h, tetto libero) in IBC interi;
  - tetto condiviso col fresco in kg equivalenti (densità/resa massica);
  - prezzo ≥ Pbase alla Q consegnata;
  - travaso negli inox compatibili della sede; origine `npc_purchase`;
  - nessuna rivendita all'NPC, blend compresi (nuovo controllo).
  - **Semilavorati NPC non implementati** (N7).
- **DEC-258:**
  - campagne Social e Search verso i privati: CPC, saturazione e conversione normati;
  - la quota raggiunta non si azzera (`com_private_reach`);
  - privati acquisiti come coorti del bacino (`com_private_customers`, mai oltre la coorte);
  - domanda del centro = min(residuo della coorte, fabbisogno acquisito − già venduto).
  - **Retention non attiva** (N1).
- **DEC-261:**
  - (a) il lead perso libera la capienza prospect e resta nel CRM per la deduplica; capienza clienti invariata;
  - (c) pallet misto HoReCa per famiglia di formato (olio con olio, mensa con mensa, patè con patè), pronto a ≥ 1 pallet equivalente; tracciabilità per ordine invariata.
- **P0-09, diagonale:**
  - prima fascia: 15 €/pallet, 2 minuti, sconti approvati, nessun km;
  - usata da P2P (fresco, sfuso in contenitori, confezionati) e da partenza e arrivo B2B.

## 3. Logistica P0-09

| Ambito | Stato |
|---|---|
| Diagonale intradistrettuale | **Attiva nella sandbox.** Effetti: P2P nel distretto (test del distributore: 600 bottiglie arrivate, contabilità riconciliata); partenza e arrivo B2B (e2e-b05b) |
| Trasferimenti fra sedi locali e resi di contenitori | **Non collegati.** Il blocco non è P0-09 ma il modulo trasferimenti del magazzino («shipping»), che non usa il preventivo di trasporto (N12) |
| E-commerce | Bloccato da N8 |
| Matrice interdistrettuale | **Non calcolata**: Nominatim, Geofabrik e OSRM non sono raggiungibili da questo ambiente (proxy) |

Il pacchetto riproducibile per la matrice interdistrettuale è aggiornato:
- `scripts/m12/p0-09-osrm.py`:
  - calcola **entrambe le direzioni** (2.256 coppie ordinate più 48 diagonali);
  - segnala nelle note le asimmetrie oltre il 5%;
  - non assume simmetria;
  - i traghetti si riconoscono dai passaggi OSRM con `mode == "ferry"`; i km marittimi sono separati e sommati ai km stradali per la fascia;
  - sceglie la variante a minor tempo, con `exclude=ferry` come alternativa.
- `scripts/m12/validate-distance-matrix.py`:
  - controllo direzionale su 2.304 righe;
  - diagonale senza km;
  - triangolo al 10% e asimmetrie come **indicatori diagnostici**, non esclusioni.
- Procedura, comandi Docker per OSRM v5.27.1 ed elenco delle 48 località: `docs/M12_B04_P0-09.md` e `docs/M12_B05A_Deliberazioni.md` §5.
- Da non eseguire sulla VPS di gioco.

## 4. Collaudo economico

Simulazione completa (stesso seed climatico sintetico, acquirente razionale), scenario `b05_v1`. File: `docs/m12-b05b/sim_b05_3.json`, `docs/m12-b05b/final10/b05_v1_10.json`; indicatori in `docs/m12-b05b/indicatori_{3,10}.csv`.

| Modello | 3 annate: utile/annata · ROE | 10 annate: utile/annata | ROIC (capitale investito) | Payback | Prezzo/seed | Insolvenza |
|---|---:|---:|---:|---:|---:|---|
| Agricoltore olio (PO) | 12.160 · 4,4% | 8.676 | 0,39 (senza terra) | 3 | fresco 1,05 | basso |
| Agricoltore mensa (PM) | 30.965 · 9,9% | 16.355 | 0,74 (senza terra) | 1 | fresco 1,05 | basso |
| Frantoio (FR) | 59.210 · 16,1% | 59.619 | 0,51 | 2 | sfuso 1,09 | basso |
| Stabilimento mensa (ST) | −11.742 · −5,2% | −11.044 | −0,07 | — | **semi 0,68** | **medio** |
| Integrata (IN) | 78.247 · 19,2% | 78.764 | 0,53 | 2 | sfuso 1,07 | basso |

Confronto con M12-B03, 10 annate a scenario base:

| Modello | M12-B03 (base) | M12-B05-B (`b05_v1`) |
|---|---:|---:|
| PO | 556 | 8.676 |
| PM | −3.895 | 16.355 |
| FR | 82.953 | 59.619 |
| ST | 31.885 | −11.044 |
| IN | 103.539 | 78.764 |

**Letture:**
- **Starter gratuito.**
  - Composizione: 250.000 € di cassa (`land.starter_cash`) più 10 ha a 14.500–15.500 €/ha (prezzo base del catalogo T), cioè circa 145.000–155.000 € di terreno.
  - Includendo il terreno, il ROIC agricolo scende a circa **5% (olio)** e **circa 10% (mensa)**, contro 0,51 del frantoio: il confronto è ora omogeneo.
  - DEC-254 rende l'agricoltura praticabile **senza** renderla più redditizia dell'industria. È comunque meno scalabile: l'ettaro non si moltiplica come la capacità.
- **DEC-255 e λ 0,25.** Il vantaggio del frantoio si riduce di circa il 28%, ma il frantoio resta il modello più redditizio per capitale. L'utilizzo degli impianti resta al 10–12%.
- **Stabilimento mensa in perdita: nuovo squilibrio isolato (N2).** La qualità del semilavorato esce intorno a Q61 da olive NPC Q85 (ritenzione del metodo), quindi con DEC-244-Q normalizzato a Q85 il prezzo scende al 68% del riferimento. Ho rispettato la formula approvata e non ho ritoccato i parametri.
- **Confezionatore indipendente** (e2e-b05b, misure reali):

  | Voce | Valore |
  |---|---:|
  | Sfuso NPC Nocellara consegnato a Q98,5 | 11,58 €/L, 23.158 € per 2.000 L |
  | Vendite di 1.790 confezioni (vendita diretta 19 €, HoReCa 10,80 €) | 24.252 € |
  | COGS | 21.990 € |
  | Campagne | 5.500 € |

  - Nella prima annata **non è redditizio** con i prezzi scelti nel test.
  - La vendita diretta copre lo sfuso ad alta qualità; l'HoReCa a 10,80 € è sotto il costo pieno.
  - Diventa praticabile solo con un assortimento orientato alla vendita diretta. Il prezzo dello sfuso alla Q consegnata (N6) pesa molto.
- **Distributore:** funziona tecnicamente; la redditività dipende dal prezzo P2P e dalle campagne. Non ho fatto una simulazione economica dedicata.
- **Vendita diretta** (e2e-b05b): una campagna Social da 1.500 € porta 3.999 clic e 100 privati, cioè circa 1.050 L di fabbisogno annuo; il centro ha venduto 600 bottiglie (tutto lo stock) a 19 €.
- **Indicatori di canale (CAC, LTV):**

  | Canale | CAC | LTV |
  |---|---|---|
  | Vendita diretta | 15 € per privato (1.500/100) | 1 annata × 10,5 L × margine circa 9 €/L ≈ 95 €, senza retention (N1) |
  | HoReCa | 1.000 €/campagna da 50 lead → circa 6 clienti → circa 167 €/cliente | circa 430 L/annata × margine sul prezzo di catalogo |

- **Scarti e deterioramento:** nessuno nelle simulazioni (vendite entro l'annata). Svalutazioni NRV: nessuna nelle simulazioni dei modelli. La svalutazione è verificata nel test dedicato.

## 5. Collaudo multiplayer

**Concorrenza** (`docs/m12-b05b/concorrenza_b05.json`): 1, 5, 10 e 25 aziende per tipo nello stesso distretto, `b05_v1`.

| N | Tetto allocato | Prezzo medio sfuso €/L (Pbase Q90 5,21) | Bacino fresco unico usato | Semilavorati €/kg (P_ref 3,82) | Centri senza campagne |
|---:|---:|---:|---:|---:|---|
| 1 | 1,6% | 5,75 | 11.199 kg su 12,17 milioni | 2,60 | 0 vendite |
| 5 | 8,0% | 5,53 | 56.000 kg | 2,58 | 0 vendite |
| 10 | 16,1% | 5,28 | 112.000 kg | 2,57 | 0 vendite |
| 25 | 40,4% | 4,56 | 280.000 kg | 2,52 | 0 vendite |

**Verifiche:**

| Aspetto | Esito |
|---|---|
| Duplicazione del pubblico | Nessuna: il consumo del bacino dei privati coincide con le unità vendute da due aziende concorrenti (m12-b05b) |
| Fabbisogno residuo | Atomico all'accettazione B2B (`consumeDemand` esatto): un fabbisogno già acquistato non si riordina |
| Tetto NPC | Condiviso fra fresco e sfuso NPC, in kg equivalenti |
| Primi entranti | Riserva al primo uso; con 25 frantoi resta il 60% del tetto. Nel modello di popolazione (M12-B05-A) il tetto si esaurisce oltre 1.000 aziende in un distretto |
| Riserve accaparrate ma non usate | **Problema confermato (N3)**: la riserva si crea anche al solo preventivo ed è proporzionale alla capacità installata, anche se inattiva. Documentato, non corretto: nessuna regola di riallocazione introdotta |
| P2P | Confezionati nel distretto in prima fascia: funzionante |
| Arbitraggio | Nessuno: ask ≥ Pbase ≥ bid × 0,95; merce NPC e blend non rivendibili; lampante solo non alimentare |
| Massa, tracciabilità, contabilità | Riconciliazione fisica e contabile OK in tutti i test e gli e2e; lotti NPC tracciati per origine; COGS al centesimo |
| Concorrenza fra centri vendita | Bacino unico: ogni azienda vende solo ai propri acquisiti; la saturazione è per azienda, quindi due aziende possono acquisire le stesse coorti senza duplicare il fabbisogno |
| E-commerce contro vendita diretta | Non verificabile: e-commerce non operativo (N8) |

## 6. Stato delle funzionalità e dell'interfaccia

| Funzione | Backend | Interfaccia |
|---|---|---|
| Sfuso NPC (DEC-256) | ✔ | ✔ scheda in Mercato |
| Campagne privati (DEC-258) | ✔ | ✔ scheda in Campagne |
| Lead B2B con lead persi e pallet misto | ✔ | ✔ |
| Arrivo B2B | ✔ | stato «delivered» nelle Commesse |
| NRV | ✔ | **solo conto 5810** nel conto economico: nessuna schermata delle rettifiche |
| Lampante non alimentare | ✔ | ✔ dalla vendita NPC per gruppo, con regola IBC interi |
| Qualità dei semilavorati | ✔ | dettaglio del preventivo |
| Ancora GDO per formato | ✔ | tabella del centro vendita e CSV |

Matrice delle 418 funzioni: `docs/M12_B05B_Matrice_Funzionale.csv`.

| Voce | Valore |
|---|---:|
| backend sì | 306 |
| frontend sì | 262 |
| accessibili in gioco: sì / parziale | 221 / 118 |
| e2e sì | 322 |
| bloccate da decisione | 54 |
| non implementate | 60 |

## 7. Decisioni nuove emerse (isolate, non applicate)

| # | Problema | Proposta |
|---|---|---|
| N1 | `commercial.satisfaction_weights` ha 5 pesi senza fattori nominati: soddisfazione, retention e reputazione da consegna non calcolabili | Definire i cinque fattori, ad esempio puntualità, completezza, qualità, prezzo rispetto alla WTP, servizio |
| N2 | DEC-244-Q normalizzato a Q85, ma la Q tipica del semilavorato è circa 61: lo stabilimento perde 11.000 €/annata | Normalizzare alla Q d'uscita di riferimento del metodo (Q85 in ingresso × ritenzione), senza nuovi numeri |
| N3 | Riserve accaparrabili: anche il preventivo crea la riserva, proporzionale alla capacità installata anche se inattiva | Creare la riserva solo al primo acquisto confermato; rilasciare la parte inutilizzata a metà annata |
| N4 | Con DEC-259 il floor supera l'ancora in tutte le 166 referenze (al formato di riferimento +2…11%): la GDO è sempre al floor | Decidere se le ancore storiche sono superate |
| N5 | Il registro ha un solo «netto»: l'ho usato come peso sgocciolato (unità economica); il peso fisico logistico resta quello delle tare P0-18 | Confermare, o aggiungere il peso netto complessivo per formato |
| N6 | Lo sfuso NPC è consegnato alla Q generata della cultivar (Nocellara Q98,5 → ×1,18 sul Pbase) | Valutare l'offerta alla Q di riferimento (Q90) |
| N7 | Semilavorati NPC (parte B di DEC-256) non implementati | Collocazione in vasche o fusti e regole di contenitore |
| N8 | E-commerce senza regola d'ordine | Ripartire fra vendita diretta ed e-commerce i privati acquisiti, ordini da `aov_reference_eur`, preparazione 2,5 €/ordine, consegna in prima fascia |
| N9 | Contratti GDO e PL: mancano frequenze, quantità, penalità e scadenze delle consegne | §8 |
| N10 | Penalità di ritardo B2B non applicate | Applicarle alla partenza oltre la scadenza (`b2b_penalty`) |
| N11 | Agenti e fiere non implementati | MIG-DISC-28 |
| N12 | I trasferimenti fra sedi locali e i resi dei contenitori non usano la diagonale | Collegare il modulo trasferimenti al preventivo di trasporto |

## 8. Contratti GDO e PL: regole disponibili e mancanti

| Disponibile nel registro | Mancante per implementare l'alternativa B |
|---|---|
| `lead_gdo_eur` 50, `lead_gdo_conversion` 0,03 | frequenza delle consegne (es. mensile, per finestra) |
| `gdo_client_tiers` (volumi annui per fascia di cliente) | quota del volume annuo per consegna |
| prezzo GDO di riferimento C_ref, tetto 0,99 GDO, margine speciale | regola di rinnovo e di recesso |
| `payment_terms_sim_days` GDO, `b2b_penalty`, `b2b_failure_penalty` | penalità per mancata consegna nei contratti (base di calcolo) |
| `private_contract_duration_annate` [1, 3, 5, 10] | requisiti di qualità minima e di formato per fascia |

Non ho implementato nulla oltre le regole già definite.

## 9. Istruzioni di aggiornamento della VPS

Da eseguire tu.

1. Backup del database e di `.env`: `pg_dump -Fc "$DATABASE_URL" > olive_$(date +%F).dump`.
2. `git fetch && git checkout migration-v3.5.22 && git pull --ff-only`.
3. `pnpm install --frozen-lockfile`.
4. `pnpm -s db:migrate`: applica la **0064**, additiva.
   - vincoli dei bacini alpha estesi;
   - colonna `cost_original`;
   - tabella delle rettifiche NRV e conto 5810;
   - tabelle delle campagne e dei privati acquisiti.
   I salvataggi esistenti restano validi.
5. `pnpm -s --filter @olive/web build` e riavvio del servizio.
6. **Scenario della sandbox.**
   - Il default diventa `b05_v1`. Per la sandbox esistente lo scenario viene **riscritto all'avvio** (`enableAlphaMarket` aggiorna i parametri).
   - I pool d'annata già creati restano quelli dell'annata in corso; i nuovi parametri valgono dai pool successivi.
   - Il centro vendita smette di vendere finché non si fanno campagne privati.
   - Per tornare allo scenario precedente: `SANDBOX_NPC_SCENARIO=base`.
7. **Verifica:** il log d'avvio riporta «λ=0.25 … bid sfuso −5% base fresco npc offerta sfuso sì diagonale prima fascia privati acquisiti sì (b05_v1)»; in Mercato compare «Olio sfuso dagli NPC», in Campagne «Campagna clienti privati».

## 10. Milestone successiva proposta (M12-B06)

Dopo le tue decisioni su N1–N12:
1. soddisfazione e retention (N1), penalità (N10) e e-commerce (N8): completano il ciclo commerciale privato e B2B;
2. correzione DEC-244-Q (N2) e anti-accaparramento delle riserve (N3);
3. contratti GDO e PL;
4. matrice interdistrettuale P0-09 calcolata fuori dalla VPS e validata;
5. collaudo multiplayer con giocatori reali in 2–3 distretti, prima della calibrazione definitiva dei parametri.
