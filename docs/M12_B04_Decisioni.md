# M12-B04 — Decisioni normative: classificazione, formule ed esempi

Data 2026-12-14. Balance 3.5.22.14 e Master **invariati**. Nessuna decisione cumulativa approvata implicitamente.

Il testo esatto delle sei decisioni aperte di M12-B03 (DEC-244-Q, 247-NF, 248-NRV, 251, 253, 254) è in `docs/M12_B04_Decisioni_estratto.md`.

## 1. Classificazione

| Elemento | Classe | Stato in M12-B04 |
|---|---|---|
| Bacino unico per distretto (P0-15), aggregazione 24 h (P0-16), centro vendita (P0-17), crediti B2B e incassi | **Regola approvata** | Invariati, riusati |
| P0-12 alpha (k 1, f 0,10, m 1) e ritiro presso il venditore | **Regola approvata solo per l'alpha** | Invariato |
| DEC-242 (sfuso), DEC-243, DEC-246 B (λ), DEC-247 vergine, DEC-248, DEC-249 | **Approvate** (M12-B02) | Invariate |
| Campagna lead B2B → prospect → cliente (CPL, conversione, capienza CRM, durata dei lead) | **Conformità al Master §10** con parametri del registro | **Implementata in tutti i mondi** (normata) |
| Conto 5400 «Marketing e acquisizione clienti» | **Conformità** (spesa reale delle campagne, Master §10) | Implementato (migrazione 0063) |
| Partenza B2B verso clienti dello stesso distretto senza tariffa per il venditore | **Conformità da confermare (DEC-260)**: il Master §9 pone la consegna finale a carico del cliente | **Solo alpha** con `SANDBOX_B2B=true` |
| Occasioni d'ordine dei clienti acquisiti | **Nuova decisione (DEC-253)** | **Sperimentale, solo alpha** con `SANDBOX_B2B=true`; disattivata di default |
| Riferimento al consumo con il margine del blend (DEC-251) | **Parametro sperimentale dell'alpha** | Invariato (attivo, disattivabile con `SANDBOX_CREF=false`) |
| k, f, m, λ, λ_semi candidati | **Parametri sperimentali dell'alpha** | Non applicati: valori dell'alpha invariati (k 1, f 0,10, m 1, λ 1, λ_semi 1) |
| DEC-244-Q, DEC-247-NF, DEC-248-NRV, DEC-254, DEC-255…DEC-261 | **Nuove decisioni** | Proposte, non implementate |

## 2. DEC-253 — Ordini dai clienti acquisiti (sperimentale nell'alpha)

**Implementato in M12-B04 come sperimentale** (`simulation/v3522/b2b-pipeline.ts`, `services/v3522/b2b-pipeline.ts`). Si attiva solo con `params.b2b = 1` in un mondo alpha (`SANDBOX_B2B=true`).

- **Frequenza.** Un'occasione d'ordine per ogni cliente del CRM (ristoranti, bar e hotel) a ogni finestra di `b2b_aggregation_min_window_h` (24 h reali): 7 finestre per annata.
- **Quantità.**
  - `confezioni = floor((residuo annuo del cliente − richieste aperte della stessa azienda) / finestre residue / netto)`.
  - Il residuo è quello del bacino condiviso: un fabbisogno già acquistato da un'altra azienda non si riordina.
- **Referenza.** La referenza attiva in catalogo sul canale HoReCa con la probabilità d'accettazione più alta.
- **Prezzo.**
  - `Pr = 1/(1 + (prezzo/WTPmedian)^6)` (`oil.blend.wtp_probability_exponent`).
  - `WTPmedian = prezzo al consumo di riferimento (DEC-251) × commercial.channel_WTP` del tipo di cliente: ristorante 0,68, hotel 0,65, gastronomia 0,70; i bar usano il valore del ristorante, ma non hanno fabbisogno d'olio.
- **Estrazione.** Una sola per (azienda, cliente, finestra), dal seed del mondo; registrata in `com_b2b_order_draws` con esito, probabilità e numero estratto. Non si può ripetere.
- **Scadenza.** Offerta + 2 finestre (48 h); un'offerta non decisa decade senza penalità.
- **Esempio** (Nocellara, latta da 5 L):
  - riferimento al consumo 19,98 €/L → WTP mediana del ristorante 13,59 €/L, cioè 67,9 € a latta;
  - a 55 € a latta: Pr = 1/(1 + 0,81⁶) = 0,78;
  - un ristorante medio (500 L/annata) alla prima finestra richiede floor(500/7/5) = 14 latte.
- **Esito del collaudo.**
  - Integrazione (ufficio L3, FIXTURE): 40 clienti, 18 ordini e 354 latte nella prima finestra; partenza a pallet pieno, credito e incasso automatico.
  - Interfaccia (ufficio L1 reale): 3 clienti, 3 ordini in 4 finestre, sempre sotto il pallet (§9).
- **Da decidere:**
  - la regola (frequenza, quantità, accettazione, scadenza);
  - la WTP di base per l'olio monocultivar nell'HoReCa: oggi passa per DEC-251;
  - le olive da mensa, oggi senza riferimento al consumo.

## 3. DEC-254 — Base della domanda del fresco (agricoltura da mensa)

- **Causa strutturale, misurata.** La domanda NPC del fresco è `m × potenziale dei giocatori del distretto`, mentre quella dello sfuso è `λ × potenziale NPC` (DEC-246 B).
  - Un agricoltore solo vende circa l'84–94% della «propria» domanda: il prezzo scende lungo la curva fino a 0,68–0,75 del seed (Nocellara: 1,256 €/kg contro 1,846).
  - Il frantoio vende invece in un mercato largo il 2–3% del suo prodotto. È un'**asimmetria del modello di mercato**, non un'inefficienza agronomica.
- **Proposta (da approvare):** domanda del fresco = `λ_fresco × potenziale NPC del distretto`, con lo stesso tetto f già usato per l'offerta, e `λ_fresco = λ`.
  - Esempio NOCELLARA-02 con λ 0,25: d0 = 0,25 × 0,10 × 46.900 ha × 7.000 kg/ha ≈ 8,2 milioni di kg.
  - Un agricoltore da 55 t realizza circa il seed (0,99): l'utile di PM passa da circa −1.200 a circa +29.000 €/annata.
- **Alternativa** senza nuove formule: m più alto (oltre 1,2). Va approvata come valore e resta legata al numero di agricoltori.
- **Analisi per cultivar:** report §5.

## 4. DEC-255 — Prezzo d'acquisto NPC dello sfuso (redditività industriale)

- **Fatto.** Il prezzo pagato dall'NPC a chi vende sfuso parte da Pbase = ancora Q90 × qualità. L'ancora `seed_bulk_Q90_eur_L` incorpora un margine di trasformazione di **1,50 €/L** (Coratina: 5,21 contro 3,31 di olive al seed + 0,40 di molitura di riferimento), pari al 29% dell'ancora.
- **Conseguenza.** Il ciclo «compro olive NPC → molisco → vendo sfuso NPC» rende circa 1,66 €/L senza rischio commerciale, con incasso immediato (report §4).
- **Proposte** (nessun prezzo seed modificato):
  - **(a) consigliata:** l'NPC compra lo sfuso al prezzo di realizzo all'ingrosso `Pbase × (1 − b2b_target_margin − commission.distributore)` = Pbase × 0,90, con parametri esistenti.
    - Esempio Coratina Q97: da 6,00 a 5,40 €/L; il margine lordo del frantoio passa da 1,66 a circa 1,06 €/L.
    - Il canale NPC resta uno sbocco possibile, ma i canali commerciali diventano relativamente più convenienti.
  - **(b)** λ ≤ 0,25 (§5 del report), che limita il mercato senza toccare il prezzo unitario.
  - **(c)** Riserva d'offerta indipendente dal livello d'impianto (oggi k × capacità: scala con il capex).

## 5. DEC-256 — Offerta NPC di sfuso e semilavorati (confezionatore e trasformatore senza terreni)

- **Normativa.** Il Master §9 ammette l'acquisto di «prodotti maturi in fusto/IBC anche fuori campagna»; il seed d'offerta è pending (`market.npc_offer_seed_required`). L'estensione di P0-12 a questi prodotti va approvata.
- **Proposta.**
  - **Riserva.** `o0 = min(k × capacità di confezionamento compatibile × 45 h, tetto libero)`.
  - **Tetto condiviso con il fresco** (stessa produzione NPC, mai usata due volte): `tetto_kg_equivalenti = f × (ettari NPC) × resa T`. Lo sfuso consuma `L × densità / resa massica` kg equivalenti, il semilavorato `kg / resa`.
  - **Prezzo:** Pbase = DEC-242 (sfuso, Q90, classe EVO) o DEC-244 (semilavorato); curva d'offerta `npcSupplyTotal` (≥ Pbase); nessuna ancora nuova.
  - **Vincoli:**
    - unità intere (fusto, IBC);
    - contenitori dell'NPC con obbligo di reso (regole contenitori esistenti);
    - ritiro nel distretto;
    - lotto con origine `npc_purchase`;
    - **divieto di rivendita all'NPC senza trasformazione** (regola già in vigore per i lotti d'origine NPC);
    - nessun accesso al blend con lotti NPC finché non approvato.
- **Esempi (Coratina):**

  | Acquisto da una riserva di 50.000 L | Prezzo medio |
  |---|---:|
  | 5.000 L | 5,86 €/L |
  | 10.000 L | 6,68 €/L |
  | 20.000 L | 9,00 €/L |

  Semilavorato Nocellara GR intere: 5.000 kg costano 4,08 €/kg (P_ref 3,82).
- **Effetto.** Il confezionatore paga lo sfuso più del Pbase e guadagna solo con canali commerciali al di sopra di C_ref: nessun arbitraggio NPC→NPC.

## 6. DEC-257 — Offerta NPC di prodotti confezionati (distributore): sconsigliata

- **Vincoli.** Il Master non prevede un fornitore NPC di finiti; la rivendita senza trasformazione non deve generare margine dall'NPC.
- **Unica forma compatibile.**
  - Prezzo d'acquisto ≥ prezzo GDO di riferimento (C_ref con floor), con riserva finita.
  - Rivendita solo sui canali commerciali, consumando il bacino condiviso: il margine verrebbe solo dalla differenza fra WTP dei canali e prezzo GDO.
  - Rischio di strategia senza produzione, ma sempre limitata dal bacino.
- **Raccomandazione:** non introdurla prima di DEC-253; il distributore resta un modello P2P (compra da altri giocatori), che richiede P0-09.

## 7. DEC-258 — Centro vendita L1: costi e acquisizione (DEC-251 collegato)

- **Fatto** (report §6). Il margine al consumo del 48% è un margine commerciale realistico; lo squilibrio nasce da:
  1. opex di 1.000 €/annata per 15.000 confezioni;
  2. **nessun costo d'acquisizione**: ogni centro attinge all'intero bacino dei privati del distretto senza campagne;
  3. throughput in pallet indipendente dal formato.
- **Proposte:**
  - **(a)** domanda del centro limitata ai privati acquisiti (campagne Social/Search: CPC, conversione, `aov_reference_eur`), con il bacino condiviso fra vendita diretta ed e-commerce come prevede il Master;
  - **(b)** in alternativa, quota di passaggio senza campagne pari a `commercial.awareness` iniziale (parametro nuovo);
  - **(c)** opex proporzionale al volume (personale): parametro nuovo.

  Nessuna modifica senza approvazione; DEC-251 resta da decidere (margine per l'olio monocultivar, mensa e patè).

## 8. DEC-259 — Ancora GDO per formato (conformità)

- **Fatto.** Le 62 ancore `gdo_legacy_anchor_eur_net` sono **per unità netta**; il Master chiede di ricalcolare il delta di BOM e lavorazione per formato. Nei formati piccoli il BOM per unità netta è molto più alto: patè 180 g 2,78 €/kg di imballo, contro 0,95 per il vasetto da 1 kg.
- **Effetto.** Il floor supera l'ancora in 126 referenze su 166:

  | Linea | Floor / ancora (mediana) |
  |---|---:|
  | Olio | +4% |
  | Olive CF | +10% |
  | Patè | +37% |
  | ST | +15% |

- **Correzione proposta:** `ancora_formato = ancora_netta × netto + (BOM_formato − BOM_formato_di_riferimento × netto/netto_rif) + Δlavorazione`. Serve **il formato di riferimento delle ancore** (non è nel registro; probabilmente 1 L e 1 kg): un'informazione, non un valore nuovo.
- **Residuo.** Anche al formato di riferimento il floor supera l'ancora del 2–4% per l'olio: l'ancora storica ha un margine inferiore al target di 8% + 1,5%. Coerente con il Master: vale il massimo dei due. Non è un errore.

## 9. DEC-260 — Partenza B2B nel distretto (conformità da confermare)

- **Lettura proposta.** Il Master §9 pone la consegna finale a carico del cliente e la preparazione a carico del venditore. Per un cliente dello stesso distretto della merce, il venditore non ha costi di trasporto: ricavo, costo del venduto e credito si registrano alla partenza; l'incasso segue i termini del canale dalla partenza.
- **Manca solo il tempo d'arrivo** (diagonale di P0-09), quindi la consegna non è confermata e l'XP di consegna non matura.
- **Implementazione.** Solo alpha con `SANDBOX_B2B=true`. In produzione la partenza resta bloccata.

## 10. DEC-261 — Capienza CRM e lead non convertiti

- **Fatto.** I lead non convertiti occupano la capienza prospect per `lead_duration_annate` (2 annate). Un ufficio L1 in affitto (50 prospect, non ampliabile) produce in media 50 × 8% = 4 clienti in due annate. Con il fabbisogno HoReCa medio (circa 430 L/cliente all'anno) un pallet di latte da 5 L (800 L) non si riempie mai in 24 h.
- **Conseguenza.** Il canale HoReCa è irraggiungibile per chi ha solo sedi in affitto di livello 1.
- **Opzioni:**
  - (a) i lead non convertiti escono dalla capienza dopo l'estrazione unica;
  - (b) aggregazione multi-finestra per i clienti sotto pallet;
  - (c) pallet misto HoReCa (Master §10: «pallet misti solo compatibili»): definire la compatibilità;
  - (d) ampliamento dell'ufficio anche in affitto.

## 11. Decisioni aperte invariate

| Decisione | Contenuto |
|---|---|
| DEC-244-Q | Qualità dei semilavorati con i nodi del fresco |
| DEC-247-NF | Lampante a operatori non alimentari |
| DEC-248-NRV | Valore recuperabile |
| DEC-251 | Margine di riferimento al consumo |
| DEC-252 | prep_ref B2B |
| P0-09 | Distanze (`docs/M12_B04_P0-09.md`) |
| Master §9 | Correzione testuale pronta; serve la tua **autorizzazione esplicita** e non ho aggirato il controllo che l'aveva bloccata |
