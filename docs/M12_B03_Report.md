# M12-B03 — Calibrazione P0-12, commercializzazione dei prodotti finiti, collaudo economico

Data 2026-12-14 · branch `migration-v3.5.22` · commit `0e49e49` · Balance 3.5.22.14 **invariato** · Master **invariato** · nessuna migrazione nuova (ultima 0062) · solo database isolato locale (PostgreSQL 16, porta 55432); nessun accesso a Neon o alla VPS.

I parametri sperimentali si passano per scenario (`enableAlphaMarket(..., override)`, `SANDBOX_NPC_PARAMS`). Nessun valore di k, f, m, λ o λ_semi è stato reso definitivo. Le decisioni aperte sono in `docs/M12_B03_Decisioni.md`.

## 1. Sintesi

| Obiettivo | Esito |
|---|---|
| A. Calibrare il mercato NPC | Matrice one-at-a-time (15 scenari), 5 combinazioni mirate, 3 varianti agricole, 3 finalisti su 10 annate, test di concorrenza con 1/5/10/25 aziende. Raccomandazione nel §4 (non applicata) |
| B. C_ref e funzioni commerciali definite | Formule C_ref implementate (`simulation/v3522/cref.ts`): 166 referenze su 172 calcolabili. Prezzo GDO, distributore e private label calcolati. Prezzo al consumo solo per l'olio, con interpretazione sperimentale DEC-251 (alpha) |
| C. Vendita effettiva dei confezionati | **Operativa nell'alpha** tramite il centro vendita al dettaglio: e2e dall'interfaccia 16/16, ledger e bacino condiviso verificati. Nel registro ufficiale resta bloccata (DEC-251) |
| D. Sostenibilità dei modelli | Frantoio, stabilimento e integrata sostenibili in tutti gli scenari. Olio da agricoltore marginale ma positivo con m = 1,2. **Mensa da agricoltore negativo in 10 annate** in tutti gli scenari (§3) |
| E. Dipendenze che bloccano il ciclo | Acquisizione dei clienti B2B ed e-commerce non implementata e regola degli ordini non definita (DEC-253). Partenza, consegna e P2P bloccati da P0-09. Offerta NPC di sfuso e semilavorati assente (blocca il confezionatore puro) |

## 2. Matrice di sensibilità P0-12

- **Dati:** `docs/M12_B03_Sensibilita.csv` (one-at-a-time) e `docs/M12_B03_Combinazioni.csv`; JSON in `docs/m12-b03/{sens,combo,farm,final10}/`.
- **Metodo:** 3 annate per scenario, stesso seed climatico, compratore razionale (si ferma quando il prezzo marginale supera 0,9 × il valore atteso).
- **Prima esecuzione scartata:** comprava fino all'esaurimento della riserva, rendendo k = 0,5 artificialmente rovinoso.

Utile netto medio per annata in €. I valori non riportati sono uguali alla base.

| Scenario | PO olio | PM mensa | FR frantoio | ST stabilimento | IN integrata |
|---|---:|---:|---:|---:|---:|
| base (k1 f0,1 m1 λ1 λs1) | 705 | 1.614 | 83.082 | 21.026 | 98.961 |
| k 0,50 | | | 31.237 | 18.491 | 63.718 |
| k 1,50 | | | 113.049 | 21.809 | 116.077 |
| f 0,05 | | | 80.8k | | |
| f 0,20 | | | 84.2k | | |
| m 0,80 | −3.805 | −1.483 | | | |
| m 1,20 | 2.387 | 4.177 | | | |
| λ 0,05 | | | 41.4k | | 57.9k |
| λ 0,10 | | | 62.0k | | 81.5k |
| λ 0,25 | | | 76.3k | | 92.1k |
| λ 0,50 | | | 80.8k | | 96.7k |
| λ_semi 0,05…0,50 | | | | 19,4k…20,9k | |

**Letture:**
- Gli agricoltori dipendono solo da m.
- Frantoio e integrata dipendono da k (quanto sfruttano la curva d'offerta) e da λ (quanta domanda di sfuso).
- f è quasi ininfluente perché il tetto distrettuale non vincola.
- λ_semi è ininfluente: lo stabilimento L1 lavora poche decine di tonnellate.

**Combinazioni** (utile per annata):

| Combinazione | FR | IN | PO / PM |
|---|---:|---:|---:|
| C1 k1 m1,2 λ0,1 | 62,0k | 81,5k | 2,4k / 4,2k |
| C2 k0,5 m1,2 λ0,25 | 29,7k | 60,9k | |
| C3 k1 m1,2 λ0,05 | 41,4k | 57,9k | |
| C4 k0,5 m1,2 λ0,1 | 26,7k | 56,9k | |
| C5 k1,5 m1 λ0,1 | 80,9k | 92,0k | |

**Varianti agricole** (`docs/M12_B03_Agricoltori.csv`):

| Variante | PO | PM |
|---|---:|---:|
| senza irrigazione, m 1 | +900 | −4.182 |
| senza irrigazione, m 1,2 | +1.490 | −3.034 |
| senza programma colturale, m 1 | −557 | −1.257 |

**Concorrenza** (`tests/integration/m12-b03-concorrenza.test.ts`, `docs/m12-b03/concorrenza_*.json`):

| Merce | Risultato |
|---|---|
| Materia prima (offerta NPC) | Tetto CORATINA-04 = 48,6 milioni di kg; riserva per frantoio = 782.143 kg; con 25 frantoi allocati 19,55 milioni di kg (40%). **I 782 t sono una riserva aziendale ritagliata dal tetto distrettuale condiviso** (first-come), non un pool duplicato; l'allocato resta sempre ≤ tetto. Sono acquistabili solo in parte: il compratore razionale si ferma molto prima (prezzo crescente) |
| Materia prima (domanda) | Scala con il numero di agricoltori (m × potenziale dei giocatori), quindi prezzo costante con N |
| Sfuso, λ = 1 | 25 frantoi vendono 600.000 L (5% di d0 = 11,7 milioni di L); prezzo da 6,09 a 5,74 €/L: la domanda non vincola |
| Sfuso, λ = 0,1 | Prezzo medio 5,97 / 5,43 / 4,82 / 3,65 €/L con 1 / 5 / 10 / 25 frantoi. Vincola da circa 10 frantoi; con 25 si va in perdita |
| Semilavorati, λ_semi = 0,1 | 25 stabilimenti: 3,53 €/kg contro un seed di 3,82 |
| Finiti (bacino dei privati) | 25 centri × 600 bottiglie = 15.000 L su un bacino di 210.000 L/annata nel distretto; consumo dal bacino unico (`com_demand_consumptions`), senza duplicazioni |

## 3. Confronto economico e patrimoniale dei modelli

- **Dati:** `docs/M12_B03_Finalisti_10_annate.csv` (10 annate) e i JSON in `docs/m12-b03/final10/`.
- **Starter gratuito:** escluso dal capitale investito. Il capitale investito è la media degli investimenti netti del giocatore.

| Scenario 10 annate | Modello | Patrimonio generato € | Capitale investito medio € | Utile/annata € | ROIC | ROE | OCF/annata € | Liquidità minima € | Payback | Utilizzo impianti | Prezzo/seed |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| A (m1,2 λ0,25 λs0,25) | PO | 19.790 | 22.167 | 1.979 | 0,089 | 0,007 | 4.312 | 187.204 | 6 | — | 0,83 |
| | PM | −12.262 | 22.167 | −1.226 | −0,055 | −0,005 | 1.107 | 178.962 | — | — | mensa 0,75 |
| | FR | 761.087 | 117.362 | 76.109 | 0,648 | 0,114 | 81.712 | 19.814 | 2 | 10% | sfuso 1,15 |
| | ST | 315.379 | 170.434 | 31.538 | 0,185 | 0,078 | 24.258 | 33.364 | 6 | 2% | semi 1,00 |
| | IN | 960.746 | 150.242 | 96.075 | 0,639 | 0,123 | 104.170 | 16.558 | 2 | 12% | sfuso 1,13 |
| B (m1,2 λ0,1 λs0,1) | FR | 624.471 | 117.362 | 62.447 | 0,532 | 0,106 | 67.600 | 19.060 | 2 | 10% | 1,10 |
| | ST | 308.453 | 170.434 | 30.845 | 0,181 | 0,077 | 23.540 | 33.364 | 6 | 2% | 0,99 |
| | IN | 823.446 | 150.134 | 82.345 | 0,548 | 0,116 | 89.958 | 16.454 | 2 | 12% | 1,08 |
| base10 (m1 λ1) | PO | 5.560 | 22.167 | 556 | 0,025 | 0,002 | 2.889 | 186.681 | — | — | 0,79 |
| | PM | −38.947 | 22.167 | −3.895 | −0,176 | −0,016 | −1.561 | 170.429 | — | — | 0,71 |
| | FR | 829.531 | 117.362 | 82.953 | 0,707 | 0,118 | 88.786 | 26.549 | 2 | 10% | 1,17 |
| | ST | 318.846 | 170.434 | 31.885 | 0,187 | 0,079 | 24.618 | 33.364 | 6 | 2% | 1,00 |
| | IN | 1.035.392 | 150.244 | 103.539 | 0,689 | 0,126 | 111.880 | 16.611 | 2 | 12% | 1,15 |

Nel CSV ci sono anche margine operativo, capitale circolante, quantità comprate e vendute, domanda NPC consumata, scarti, perdite di scorte e crescita sostenibile. In nessuno scenario c'è rischio di insolvenza.

**Lettura rispetto al Master §1:**
- La gerarchia è rispettata: integrata > frantoio > stabilimento > agricoltore.
- **ROIC di frantoio e integrata (0,55–0,70) molto alto con payback di 2 annate**, a fronte di un **utilizzo degli impianti del 10–12%**. Lo stabilimento lavora al 2% della capacità.
- In pratica la redditività deriva dallo spread NPC sulle quantità che il compratore razionale riesce ad assorbire, non dalla saturazione degli impianti. Indica che il prezzo d'acquisto NPC (k) e la domanda (λ) contano più della capacità installata. Va considerato quando si calibra la crescita (il livello L2 conviene solo se la domanda la assorbe).
- L'agricoltore da olio è sostenibile ma molto marginale. L'agricoltore da mensa perde in tutti gli scenari per il costo della raccolta manuale (DEC-254, §9 del documento decisioni).

**Scenari comuni a più modelli** (§9 del brief):

| Modello | Esito |
|---|---|
| Confezionatore che compra sfuso | **Bloccato.** L'NPC non offre sfuso (P0-12 approvato solo per le olive fresche) e il P2P di sfuso richiede trasporto (P0-09). Decisione in §9 del documento decisioni |
| Distributore commerciale | **Bloccato.** Non c'è offerta NPC di finiti, P2P bloccato da P0-09 e acquisizione B2B non implementata |
| Integrata che vende confezionati | **Operativa nell'alpha** (§7): confezionamento, trasferimento al centro, prezzo, vendita al tick, riscossione |

## 4. Raccomandazione motivata dei parametri NPC (non applicata)

**k 1,00 · f 0,10 · m 1,20 · λ 0,25 · λ_semi 0,25.**

- **k:** si riconferma 1,00.
- **f:** si riconferma 0,10.
- **m 1,20:** l'agricoltore da olio diventa sostenibile senza rendere il fresco più conveniente della trasformazione.
- **λ 0,25:** è il valore più basso che lascia ai frantoi L1 margine positivo fino a circa 25 per distretto. Con λ 0,1 il mercato si satura già con 10 frantoi.
- **λ_semi:** si allinea a λ per coerenza, dato che è ininfluente.
- **Decisione mancante:** la densità attesa di aziende per distretto. λ va scelto su quella.
- **L'agricoltore da mensa non si recupera con questi parametri:** serve DEC-254 oppure una revisione dei costi della raccolta da mensa.

Motivazioni complete ed esempi in `docs/M12_B03_Decisioni.md` §1.

## 5. C_ref: formule attese e implementate

- **Codice:** `packages/simulation/src/v3522/cref.ts`.
- **Tabella completa:** `docs/M12_B03_Cref.csv` (172 referenze), generata con `npx tsx scripts/m12/cref-table.ts`.

| Elemento (Master §8–§9) | Formula attesa | Implementata | Stato |
|---|---|---|---|
| Contenuto olio | prezzo corrente dello sfuso Q90 della cultivar (seed + pass-through) × L | `bulkOilPrice` (DEC-242) × netto | sì |
| Contenuto mensa/patè | P_ref del semilavorato × kg sgocciolato | `tableSemiPrice` × netto | sì, tranne le Californiane «intere» (6 referenze senza P_ref) |
| Ancore Q90, quote del blend, perdite | ancore del registro; blend con quote e perdite di processo | blend: quote e perdite di `oil.blend` | sì, olio monocultivar e blend |
| BOM imballo | prezzo del formato + cartone/unità + pallet/unità | `packaging.formats`, `carton_eur` 0,20, `pallet_eur` 5 | sì |
| Lavorazione | `reference_process_eur` per macchina × netto | IM 0,12, CF 0,15, ST 0,24 | sì |
| Preparazione | diretta 0; e-commerce 2,5 €/ordine su un paniere di 5 netti; B2B prep_ref | diretta ed e-commerce sì | **prep_ref B2B mancante** (MIG-DISC-27 residuo) |
| Commissioni | per canale, una sola volta | GDO 0,015; distributore 0,02; PL 0,03; e-commerce 0,018 | sì |
| Prezzo GDO consigliato | max(ancora × netto, base/(1 − com − 0,08)) | sì | **il floor supera l'ancora in 126 referenze su 166** |
| Distributore / private label | min(base/(1 − com − target), 0,99 × GDO); speciale se margine < 0,05 | sì, con flag | sì |
| Prezzo al consumo | C_ref/(1 − reference_margin − com) | solo olio, con il margine del blend (DEC-251, alpha) | mensa/patè bloccati |
| Curve WTP retail, HoReCa, blend | Pr(WTP ≥ prezzo) per segmento | retail: rapporto R = prezzo/riferimento al tick (già M07) | HoReCa: dipende dagli ordini B2B (DEC-253) |
| Premio di qualità | una sola volta, nel contenuto | il contenuto usa Q90; quality_price_factor solo blend | qualità sui semilavorati: DEC-244-Q |

**Grandezze distinte:**
- **costo storico:** valore dei lotti a magazzino (COGS FIFO con `inventoryOutflowCents`);
- **costo di riferimento** C_ref;
- **prezzo consigliato:** GDO, distributore, private label, consumo;
- **prezzo libero** del giocatore (centro vendita, offerte).

Nessuno dei prezzi garantisce un acquirente o un margine. Nessuna doppia imputazione: il contenuto include la qualità una sola volta, la commissione entra solo nel prezzo del canale, la preparazione solo dove definita.

**Esempi:**

| Referenza | C_ref | GDO | Distributore | Consumo |
|---|---:|---:|---:|---:|
| Coratina PK06 | 5,92 | 6,54 (floor > ancora 6,26) | 6,48 | 11,45 |
| Nocellara PK06 | 10,33 | — | — | 19,98 |

## 6. Stato dei canali commerciali

Le fasi sono: acquisizione → ordine → prenotazione merce → conformità → preparazione → spedizione → consegna → incasso.

| Canale | Acquisizione | Ordine | Prenotazione | Conformità | Preparazione | Spedizione/consegna | Incasso | Stato |
|---|---|---|---|---|---|---|---|---|
| Vendita diretta (centro) | bacino dei privati condiviso | tick di mercato | stock del centro | sì | n.a. | n.a. (in negozio) | 1110 → riscossione | **operativo, solo alpha e solo olio** |
| E-commerce | campagne M07 (CPC/CPL) | **non definito** (DEC-253) | — | — | prep e-commerce definita | **P0-09** | — | bloccato |
| HoReCa (ristoranti, bar, hotel) | campagne e agenti M07 | **DEC-253** | aggregazione esistente | sì | prep_ref B2B mancante | **P0-09** | regole esistenti | bloccato |
| Grossisti, distributori | M07 B2B | **DEC-253** | sì | sì | prep_ref B2B | **P0-09** | sì | bloccato |
| GDO, private label | M07 B2B, prezzo consigliato C_ref | **DEC-253** | sì | sì | prep_ref B2B | **P0-09** | sì | bloccato |
| Social, Search, CRM, Awareness | campagne M07 implementate | generano lead | — | — | — | — | — | i lead non diventano ordini (DEC-253) |
| Fiere | MIG-DISC-28 | — | — | — | — | — | — | aperto |
| Fidelizzazione | M07 (ritenzione clienti) | — | — | — | — | — | — | dipende dagli ordini |
| BIO/DOP | MIG-DISC-29/30 | — | — | — | — | — | — | aperto |

- **Priorità del brief:** il **percorso retail** (vendita diretta) è completo nell'alpha. Il **percorso B2B** si ferma alla generazione dell'ordine (DEC-253) e poi alla partenza (P0-09). Ho preparato la proposta DEC-253 ma non l'ho implementata, perché i parametri di quando e quanto ordina un cliente non sono nel Master §10.
- **Pool:** bacino unico per distretto (20.000 privati, 150 gastronomie, 300 ristoranti, 200 bar, 75 hotel, 30 grossisti, 15 distributori, 10 GDO, 5 PL), mai moltiplicato. Nessun acquirente NPC alternativo per i confezionati.
- **P0-09:** non ho inventato distanze, tempi o tariffe. Restano attivi solo il fresco nello stesso distretto e il ritiro presso il venditore.

## 7. Test E2E dei prodotti confezionati

`scripts/alpha/e2e-packaged-b03.py` → **16/16** (`docs/test-evidence/m12-b03/e2e-packaged.log`; screenshot `docs/screenshots/m12/b03-*`):
- percorso: sede con IM e confezionamento → bottiglie Nocellara 1 L → centro vendita costruito dall'interfaccia → trasferimento → riferimento sperimentale visibile → prezzo 19,50 € → vendita al tick: **500 bottiglie, ricavo 9.750 €**;
- incasso: 1110 → 1000 alla riscossione, senza secondo ricavo;
- controlli: stock del centro decrementato, ledger riconciliato al centesimo, bacino dei privati consumato, persistenza dopo il ricaricamento, mobile senza overflow.

**Integrazione** `tests/integration/m12-b03-commerciale.test.ts` (2 test):
- vendita al riferimento sperimentale; la referenza mensa bloccata non ferma l'olio;
- notifiche di blocco e di sblocco dei lavori; riavvio solo manuale.

**Correzione trovata dal collaudo:** con il COGS calcolato riga per riga la riconciliazione al dettaglio derivava di 1 centesimo. Ora usa `inventoryOutflowCents`, come le vendite NPC.

## 8. Migliorie UX dal playtest (§8 del brief)

| Richiesta | Stato |
|---|---|
| Anteprima del costo d'acquisto, capacità residua, contenitori, cassa necessaria | già in M12-B02 (preventivo informativo, vasche dei silos); confermato in e2e-cycle-b02 |
| Motivo di blocco per lavoro | già presente; ora con **notifica al blocco** (`IND_JOB_BLOCKED`) |
| Notifica quando il blocco diventa risolvibile | **nuovo:** evento `IND_QUEUE_RECHECK` dopo `market_update_h`; notifica `IND_JOB_RESOLVABLE` una sola volta quando la cassa copre il costo; nessun riavvio automatico |
| Riavvio di un lavoro sospeso | manuale, già esistente; verificato |
| Quantità disponibili/prenotate/vendute/lavorate, operazioni massive, tracciabilità, conservazione della massa | M12-B02 (vendita per gruppo, ripartizione per lotto); nuova tabella del riferimento per confezione nel centro |

Nessun refactoring grafico.

## 9. Decisioni normative ancora necessarie

Le proposte complete sono in `docs/M12_B03_Decisioni.md`. **Nessuna è stata applicata:**

1. Parametri P0-12 definitivi (k, f, m, λ, λ_semi) e densità attesa per distretto.
2. **DEC-244-Q:** qualità dei semilavorati con i nodi esistenti del fresco.
3. **DEC-247-NF:** lampante a raffinerie non alimentari a 0,30 × ancora, con domanda finita λ_NF = 0,02.
4. **DEC-248-NRV:** minore fra costo e valore netto di realizzo a fine annata, conto 5810, ripristino fino al costo.
5. **DEC-251:** margine di riferimento al consumo per l'olio monocultivar e per mensa/patè. Oggi il retail L1 rende circa 145.000 € lordi/annata.
6. **MIG-DISC-27 residuo:** prep_ref B2B e P_ref delle Californiane «intere».
7. **DEC-253:** regola degli ordini dei clienti acquisiti e WTP HoReCa per l'olio monocultivar.
8. **DEC-254:** base della domanda del fresco (agricoltore da mensa).
9. Offerta NPC di sfuso e semilavorati, che abilita il confezionatore puro.
10. **P0-09:** matrice delle distanze.
11. **Master §9:** testo di correzione e nota di revisione pronti (documento decisioni §10). Serve la tua **autorizzazione esplicita** per scrivere nel file: la modifica precedente era stata bloccata da un controllo di sicurezza e non l'ho riprovata.

## 10. Matrice delle 418 funzionalità

- **File:** `docs/M12_B03_Matrice_Funzionale.csv`, generato con `python3 scripts/m12/functional-matrix.py`.
- **Aggiornate con evidenza reale:** FC-0074, FC-0076, FC-0203…0206, FC-0327, FC-0328 (centro vendita, prezzo, trasferimenti, riscossione), FC-0269 e FC-0118 (blocchi e notifiche).
- **Totali:**

| Voce | Valore |
|---|---:|
| backend sì | 305 |
| frontend sì | 258 |
| accessibile in gioco: sì / parziale | 223 / 114 |
| test e2e sì | 320 |
| bloccate da decisione | 49 |
| bloccate da dipendenza tecnica | 31 |
| non implementate | 61 |

## 11. Test automatici e regressioni

`docs/test-evidence/m12-b03/`:

| Verifica | Risultato |
|---|---|
| Suite completa `TEST_DATABASE_URL=… npx vitest run --testTimeout=1800000` | **116 file, 956/956** (`full-suite.log`; era 948 in M12-B02) |
| Nuovi test | unit m12-b03 5; integrazione m12-b03-commerciale 2, m12-b03-concorrenza 1 |
| Typecheck root e web | OK (`typecheck.log`) |
| Test web | 24/24 (`web.log`) |
| `m00:validate` | Balance 3.5.22.14 valido (`m00-validate.log`) |
| e2e-packaged-b03 | 16/16 |
| e2e-alpha | 21/21 |
| e2e-playtest-b01 | 22/22 |
| e2e-cycle-b02 | 21/21 |

**Nota su e2e-cycle-b02:** al primo passaggio un controllo falliva perché leggeva la tabella prima del rendering (`e2e-cycle-b02-run1.log`). Lo screenshot mostrava il gruppo presente. Ho aggiunto un'attesa esplicita allo script; poi 21/21.

**Nota sulla simulazione:** la simulazione a 5 modelli (`m12-b02-sim-5-modelli`) e il test di concorrenza ora scrivono di default in una cartella temporanea. I documenti B02 e B03 si rigenerano solo con `SIM_OUT`/`CONC_OUT` espliciti, così la suite non riscrive l'evidenza archiviata.

**Riproduzione degli scenari:**

```
SIM_PARAMS='{"m":1.2,"lambda":0.25,"lambdaSemi":0.25}' SIM_SEASONS=10 SIM_OUT=docs/m12-b03/final10/A.json \
  TEST_DATABASE_URL=… npx vitest run tests/integration/m12-b02-sim-5-modelli.test.ts --testTimeout=1800000
python3 scripts/m12/sens-analysis.py docs/m12-b03/final10 docs/M12_B03_Finalisti_10_annate
CONC_N=1,5,10,25 SIM_PARAMS='{"lambda":0.1}' CONC_OUT=… npx vitest run tests/integration/m12-b03-concorrenza.test.ts
```

## 12. Istruzioni di aggiornamento della VPS

Da eseguire tu, non le ho eseguite.

1. Backup del database della sandbox, ad esempio `pg_dump -Fc "$DATABASE_URL" > olive_$(date +%F).dump`, e copia di `.env`.
2. `git fetch && git checkout migration-v3.5.22 && git pull --ff-only`.
3. `pnpm install --frozen-lockfile`.
4. `pnpm -s db:migrate`: nessuna migrazione nuova (resta 0062), comando idempotente.
5. `pnpm -s --filter @olive/web build`.
6. Riavvio del servizio API/sandbox come configurato, ad esempio `systemctl restart olive-sandbox`.
7. Facoltativo:
   - `SANDBOX_NPC_PARAMS='{"m":1.2,"lambda":0.25,"lambdaSemi":0.25}'` per provare i parametri raccomandati;
   - `SANDBOX_CREF=false` per disattivare la vendita al dettaglio con il riferimento sperimentale DEC-251.
   Il log di avvio stampa i valori attivi.
8. Verifica:
   - il log mostra «mercato NPC sperimentale: k=… λ=…»;
   - nel Commerciale → Centro vendita compare la tabella «Prezzo di riferimento per confezione».

I salvataggi esistenti non vengono toccati. Il nuovo tipo di evento `IND_QUEUE_RECHECK` è solo codice e non richiede migrazioni. **Non serve nessun reset.**

## 13. Proposta della milestone successiva (M12-B04)

Dopo le tue decisioni del §9:
1. applicare in alpha i parametri P0-12 scelti e DEC-251/254;
2. implementare DEC-253 (ordini B2B ed e-commerce dai clienti acquisiti, fino alla prenotazione e alla conformità);
3. DEC-248-NRV e DEC-247-NF se approvate;
4. offerta NPC di sfuso e semilavorati (confezionatore);
5. con la matrice P0-09 (anche parziale, per un solo distretto) sbloccare spedizione, consegna e incasso B2B, completando il ciclo commerciale;
6. collaudo a 10 annate con densità realistiche (10–25 aziende per distretto) e playtest umano.

In parallelo, se autorizzata: correzione del Master §9.
