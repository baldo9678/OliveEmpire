# M12-B04 — Ciclo commerciale, logistica e calibrazione economica avanzata

Data 2026-12-14 · branch `migration-v3.5.22` · base 0e49e49 / e9aa70a · commit `fd7a76b` · Balance 3.5.22.14 e Master **invariati** · nuova migrazione **0063** (additiva) · solo database isolato locale (PostgreSQL 16, porta 55432); nessun accesso a Neon o alla VPS.

Documenti collegati:
- `docs/M12_B04_Decisioni.md`: decisioni, formule ed esempi;
- `docs/M12_B04_Decisioni_estratto.md`: testo esatto delle decisioni di M12-B03;
- `docs/M12_B04_P0-09.md`: matrice geografica.

## 1. Sintesi

| Obiettivo | Esito |
|---|---|
| Ciclo commerciale completo (§4) | **HoReCa: campagna → prospect → cliente → ordine → riserva → aggregazione → partenza → credito → incasso**, verificato in integrazione fino all'incasso. L'acquisizione è normata e attiva ovunque. Ordini (DEC-253) e partenza nel distretto (DEC-260) sono **sperimentali, solo alpha** (`SANDBOX_B2B=true`). L'**arrivo** resta non calcolabile senza P0-09 |
| Retail | Operativo nell'alpha (M12-B03); analisi della redditività L1 al §6 |
| E-commerce | **Bloccato**: manca la regola che trasforma campagne Social/Search in ordini e la consegna al privato richiede P0-09 (§7) |
| Modelli senza terreni (§5) | Analizzati e predisposti come decisioni (DEC-256 sfuso e semilavorati, DEC-257 finiti: sconsigliata). Non implementati: introdurrebbero un'offerta NPC non approvata |
| Calibrazione P0-12 (§6) | Modello di mercato con popolazioni miste, 1…250 aziende per distretto, tre composizioni, quattro valori di λ |
| Redditività industriale (§7) | Scomposta: il 66% del margine lordo del frantoio viene dal margine incorporato nell'ancora dello sfuso, il 47% dalla qualità, il −35% dal premio d'acquisto NPC |
| Mensa (§8) | Causa strutturale: domanda del fresco dimensionata sul potenziale dei giocatori (DEC-254), non l'agronomia |
| Centro L1 (§9) | I 145.000 € sono margine commerciale a capacità piena; il problema è l'assenza di costi d'acquisizione e opex, non il 48% |
| P0-09 (§10) | Script riproducibile e procedura consegnati; **nessuna distanza calcolata** (rete esterna non disponibile) |

## 2. Classificazione delle decisioni

Tabella completa in `docs/M12_B04_Decisioni.md` §1. In sintesi:

| Classe | Cosa comprende | Cosa ho fatto |
|---|---|---|
| Regole già approvate | P0-15/16/17, crediti, P0-12 alpha, DEC-242/243/246 B/247/248/249 | Riusate, invariate |
| Correzioni di conformità al Master | Acquisizione HoReCa (Master §10), conto 5400 | Implementate ovunque |
| Correzioni di conformità da confermare | Partenza nel distretto senza tariffa per il venditore (DEC-260); ancora GDO per formato (DEC-259) | DEC-260 solo alpha; DEC-259 proposta, perché serve il formato di riferimento |
| Parametri sperimentali dell'alpha | DEC-251, DEC-253, k/f/m/λ candidati | DEC-253 aggiunto, disattivato di default; candidati non applicati |
| Nuove decisioni | DEC-244-Q, 247-NF, 248-NRV, 254, 255, 256, 257, 258, 261 | Solo proposte |

## 3. Ciclo commerciale (§4 del brief)

### 3.1 Cosa è normato e cosa no (DEC-253)

| Elemento | Master / Balance | Stato |
|---|---|---|
| Acquisizione clienti | §10: lead per CPL e conversione, durata, capienza CRM, deduplicazione | **Implementata** (campagna `lead_b2b` HoReCa) |
| Fabbisogno residuo | P0-15: fabbisogno annuo finito, condiviso, senza riporto | Riusato (`com_customer_season`) |
| Prezzo e disponibilità | Catalogo con prezzo per SKU e canali; WTP `Pr = 1/(1 + (p/WTP)^e)` | Prezzo di catalogo; WTPmedian tramite DEC-251 × `channel_WTP` (sperimentale) |
| Formati e qualità | `allowed_channels_by_reference`, Qmin contrattuale | Verificati all'accettazione e al carico (esistente) |
| Frequenza e quantità degli ordini | **Non definite** | DEC-253 sperimentale |
| Fidelizzazione | §10: retention a scaglioni da soddisfazione | **Non implementata**: soddisfazione non calcolata (dipende dalla consegna, cioè da P0-09) |
| Tempi di pagamento | `payment_terms_sim_days` (HoReCa 30 gg simulati) | Riusati, incasso automatico |
| Costi logistici | Consegna a carico del cliente (§9) | Nessun costo per il venditore nel distretto (DEC-260) |
| Concorrenza | Bacino condiviso, nessuna duplicazione | Ogni azienda ha il proprio CRM sugli stessi clienti; il fabbisogno impegnato da una non è disponibile alle altre |
| Penalità di ritardo | `b2b_penalty`, `b2b_failure_penalty` | **Non applicate** (calcolo mostrato in vista): bloccante residuo |

### 3.2 Implementazione

- **Codice:**
  - `simulation/v3522/b2b-pipeline.ts`: piano della campagna, estrazioni, quantità, probabilità;
  - `services/v3522/b2b-pipeline.ts`: autorizzazione, finestra d'ordine, partenza nel distretto, vista;
  - rotte `POST /commercial/campaigns/leads/preview`, `POST /commercial/campaigns/leads` (idempotente, preventivo ricontrollato al commit), `GET /commercial/b2b/pipeline`;
  - evento `B2B_ORDER_WINDOW`; migrazione 0063 (`com_lead_campaigns`, `com_b2b_order_draws`, colonne CRM, conto 5400).
- **Interfaccia:** scheda «Campagna lead B2B HoReCa» nelle Campagne (OE-026); le offerte arrivano nelle Commesse (OE-028) con notifica.
- **Garanzie:**
  - lead estratti dal bacino esistente, nessun cliente creato;
  - spesa reale = lead × CPL;
  - estrazioni uniche e tracciate;
  - nessun ordine garantito;
  - fabbisogno consumato una sola volta all'accettazione;
  - offerte scadute decadono senza penalità.

### 3.3 Collaudo

| Prova | Esito |
|---|---|
| `tests/integration/m12-b04-b2b.test.ts` (2 test) | **Superato.** Campagna normata: 100 lead da 2.000 €, conversione all'8%, spesa su 5400, idempotenza, capienza, nessun cliente creato, nessuna offerta senza il flag. Ciclo sperimentale con ufficio L3 (**FIXTURE**): 575 lead, 40 clienti, 18 ordini, 354 latte → accettazione → aggregazione → **partenza** → 4200, 5000 e 1100 → **incasso automatico** alla scadenza HoReCa → 1100 a zero, riconciliazione OK |
| `scripts/alpha/e2e-b2b-b04.py` (interfaccia, `SANDBOX_B2B=true`) | **17/17.** Packaging, olive NPC, molitura, 150 latte da 5 L, catalogo HoReCa, campagna lead (50 lead, 1.000 €), 3 clienti, ordini in 4 finestre, accettazione dall'interfaccia, ordini sotto il pallet senza partenza (atteso), riconciliazione, mobile senza overflow |

**Risultato strutturale (DEC-261).** Con un ufficio L1 in affitto il canale HoReCa non raggiunge il pallet: 50 prospect producono circa 4 clienti, pari a circa 1.700 L/annata contro un pallet di latte da 800 L per finestra di 24 h. Il ciclo completo richiede una sede di proprietà con ufficio ampliato, oppure una delle opzioni di DEC-261.

## 4. Stato dei canali commerciali

| Canale | Catalogo | Campagna / acquisizione | Cliente | Ordine | Preparazione | Spedizione | Consegna | Incasso | Stato |
|---|---|---|---|---|---|---|---|---|---|
| Vendita diretta (centro) | sì | non richiesta (bacino privati) | sì | tick | n.a. | n.a. | n.a. | 1110 → 1000 | **operativa nell'alpha** (DEC-251) |
| HoReCa (ristoranti, hotel) | sì | **lead B2B: sì** | **sì** | DEC-253 alpha | prep_ref B2B mancante (DEC-252) | **nel distretto: alpha** | **P0-09** | **sì, automatico** | **completo fino all'incasso nell'alpha**, tranne l'arrivo |
| Bar | sì | lead B2B | sì | solo olive: nessun riferimento al consumo (DEC-251) | — | — | — | — | bloccato |
| E-commerce | sì | Social/Search: solo preventivo | — | **manca la regola** | prep 2,5 €/ordine definita | P0-09 | P0-09 | immediato | bloccato |
| Grossisti, distributori, GDO, PL | sì, prezzi consigliati C_ref | `lead_gdo_*` e agenti nel registro, non attivati | — | DEC-253 da estendere | DEC-252 | P0-09 se fuori distretto | P0-09 | termini definiti | bloccato |
| Fiere, BIO/DOP | — | MIG-DISC-28/29/30 | — | — | — | — | — | — | bloccato |
| P2P (sfuso, confezionati) | — | — | — | marketplace | — | P0-09 | P0-09 | — | bloccato |

## 5. Modelli senza terreni (§5 del brief)

| Modello | Vincoli normativi verificati | Esito |
|---|---|---|
| A. Confezionatore che compra sfuso NPC | Master §9: maturi in fusto/IBC acquistabili fuori campagna; qualità e classe dal lotto (Q90 EVO di riferimento); provenienza `npc_purchase`; unità intere e contenitori con reso; tetto distrettuale da non usare due volte con il fresco; nessuna rivendita senza trasformazione; nessuna ancora nuova (DEC-242) | Predisposto come **DEC-256**, non implementato: il seed d'offerta è pending |
| B. Trasformatore che compra semilavorati NPC | Come A, con prezzo DEC-244 e tetto in kg equivalenti | DEC-256, non implementato |
| C. Distributore che compra confezionati NPC | Il Master non prevede un fornitore NPC di finiti; rivendita senza trasformazione | **DEC-257 sconsigliata**; il distributore resta un modello P2P (P0-09) |

Esempi numerici in `M12_B04_Decisioni.md` §5. Il confezionatore pagherebbe lo sfuso sopra Pbase (5,86–9,00 €/L per 5.000–20.000 L da una riserva di 50.000 L): guadagna solo sopra C_ref sui canali commerciali, senza arbitraggio NPC.

## 6. Calibrazione NPC per popolazioni distrettuali (P0-12)

- **Metodo.** `scripts/m12/b04-population.ts` è un modello di **una annata** con le stesse funzioni pure del motore alpha: riserve dal tetto condiviso al primo arrivo, domanda unica per distretto e prodotto, prezzi integrali con guardie ed elasticità del registro, acquirente razionale (si ferma a 0,9 × valore marginale).
- **Ipotesi.** Le grandezze agronomiche e d'impianto per azienda sono **misurate** nella simulazione completa (M12-B03, scenario A, annata 3) e dichiarate nel file.
- **Composizioni:**

  | Composizione | Agricoltori olio | Agricoltori mensa | FR | ST | Integrate | Confezionatori | Distributori |
  |---|---:|---:|---:|---:|---:|---:|---:|
  | equilibrata | 30% | 10% | 20% | 10% | 15% | 10% | 5% |
  | industriale | 15% | 5% | 35% | 15% | 20% | 5% | 5% |
  | agricola | 50% | 20% | 10% | 5% | 10% | 3% | 2% |

- **Output:** `docs/m12-b04/popolazioni_*.json` e `.md` (λ 0,1 / 0,25 / 0,5 / 1).

**Candidati (k 1, f 0,10, m 1,2, λ 0,25), composizione equilibrata:**

| N | FR/IN/PO | Tetto allocato | Domanda sfuso usata | €/L sfuso (Pbase 6,12) | HHI sfuso | FR senza riserva | Margine FR | Margine IN | FR in perdita | Spread P2P €/kg | Margine ST |
|---:|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 1 | 1/0/0 | 1,6% | 2,7% | 5,93 | 1,00 | 0% | 94.907 | — | 0/1 | — | — |
| 10 | 2/2/3 | 6,4% | 9,6% | 5,49 | 0,26 | 0% | 46.265 | 92.707 | 0/2 | 0,27 | 37.349 |
| 25 | 5/4/8 | 14,5% | 14,8% | 5,17 | 0,13 | 0% | 31.388 | 25.558 | 2/5 | 0,27 | 36.661 |
| 50 | 10/8/15 | 29,0% | 17,0% | 5,04 | 0,11 | 0% | −9.862 | 23.380 | 8/10 | 0,26 | 34.602 |
| 100 | 20/15/30 | 56,6% | 21,9% | 4,76 | 0,07 | 0% | −9.763 | −8.155 | 16/20 | 0,26 | 31.178 |
| 250 | 50/38/75 | 100% | 32,9% | 4,19 | 0,04 | 30% | −24.963 | −12.925 | 47/50 | 0,26 | 20.970 |

**Letture:**
- **Nessun esaurimento infinito né duplicazione.** Il tetto si satura solo con 250 aziende (30–55% dei frantoi senza riserva, primo arrivato). La domanda NPC dello sfuso non si esaurisce mai (≤ 40%): il prezzo cala prima. È uno sbocco possibile, non un profitto garantito.
- **Stabilità dei prezzi.** Il prezzo dello sfuso scende in modo regolare con N (6,12 → 4,19 €/L a λ 0,25). Con λ 1 resta sopra 4,96 anche a 250 aziende.
- **Strategia dominante.** Con pochi industriali per distretto (≤ 10) il primo frantoio guadagna 50–100 mila €/annata a qualunque λ ≥ 0,25: è il rischio dominante (§7). A λ 0,25 la redditività si annulla fra 25 e 50 aziende attive (5–10 frantoi). A λ 0,1 già fra 10 e 25.
- **Concentrazione.** HHI dello sfuso ≈ 1/numero di industriali: nessuna concentrazione anomala. Il vantaggio va a chi arriva prima, sulla riserva e sul prezzo della domanda.
- **P2P conveniente.** Fra agricoltore (realizza 0,6–0,7 €/kg dall'NPC) e frantoio (paga 0,9–1,1 €/kg all'NPC) c'è uno spread di 0,20–0,40 €/kg, mentre il trasporto locale del fresco costa 0,005 €/kg: in un mercato popolato lo scambio diretto conviene a entrambi e l'NPC diventa il fallback.
- **Mensa.** Lo stabilimento resta redditizio (+21–37 mila €) con λ_semi 0,25 fino a 250 aziende. L'agricoltore da mensa perde in ogni composizione (−6.199 €): conferma di DEC-254.
- **Finiti.** Il bacino dei privati (210.000 L) si satura con 14 centri L1 per distretto.
- **Confezionatori e distributori.** Restano inattivi senza DEC-256 (nessuna offerta NPC di sfuso o finiti).

**Raccomandazione aggiornata** (non applicata): k 1,0 · f 0,10 · m 1,2 · **λ 0,25** per una densità attesa di 25–50 aziende attive per distretto, oppure **λ 0,5** se se ne attendono 50–100. λ_semi uguale a λ. Insieme a **DEC-255 (a)** se si vuole ridurre il vantaggio del primo frantoio senza toccare i prezzi seed.

## 7. Redditività industriale

Frantoio indipendente Coratina, scenario A, annata 3 (misure della simulazione completa): 293,5 t di olive NPC a 0,9375 €/kg, 72.970 L di sfuso venduti a 5,996 €/L, resa 0,2486 L/kg (4,02 kg/L).

| Componente | €/L | €/annata | Quota del margine lordo |
|---|---:|---:|---:|
| Margine incorporato nell'ancora (5,21 − olive al seed 3,31 − molitura di riferimento 0,40 €/L) | +1,502 | +109.600 | 90% |
| Resa effettiva migliore del riferimento (4,02 contro 4,16 kg/L) | +0,112 | +8.200 | 7% |
| Molitura L1 0,14 €/kg contro il riferimento 0,095 | −0,167 | −12.200 | −10% |
| Qualità del lotto (Q ≈ 97: ×1,17) e curva di domanda (×0,98) | +0,789 | +57.600 | 47% |
| Premio d'acquisto NPC (0,9375 contro seed 0,795 €/kg) | −0,573 | −41.800 | −34% |
| **Margine lordo** | **1,662** | **121.300** | 100% |
| Affitto, amministrazione, costi diretti, ammortamento | | −31.800 | |
| Logistica (ritiro presso il venditore in acquisto e vendita) | 0 | 0 | |

**Letture:**
- **Utilizzo degli impianti al 10%.** Gli acquisti si fermano dove il prezzo marginale della riserva NPC supera il valore dell'olio, non dove finisce la capacità. Ma la riserva è `k × capacità`: un impianto più grande ottiene una riserva più grande e il rendimento scala col capex.
- **Capitale circolante.** Acquisto e vendita nella stessa annata, incasso immediato: rotazione del capitale investito di circa 3,7 volte, con un ROIC di 0,65.
- **Concorrenza assente.** Con un frantoio per distretto la domanda NPC usata è del 2,5% (λ 0,25); con 10 frantoi il margine si dimezza (§6).
- **Strategia ripetitiva senza rischio commerciale: sì.** «Compro NPC → molisco → vendo NPC» rende il margine incorporato nell'ancora più la qualità, senza campagne, clienti, crediti né logistica. Le correzioni proposte, **senza toccare i prezzi seed**, sono in DEC-255:
  - (a) l'NPC compra lo sfuso al prezzo di realizzo all'ingrosso, Pbase × 0,90;
  - (b) λ fra 0,25 e 0,5;
  - (c) riserva indipendente dal livello d'impianto.

Stabilimento mensa (stesso scenario): 54 t a 1,935 €/kg, resa 0,9, semilavorati a 3,81 €/kg.
- Margine lordo: 63.700 €; utile 36.400 €.
- Utilizzo del 2%, limitato dallo **spazio dei silos** (18 t per calibro), non dall'impianto né dal mercato.
- ROIC 0,18: redditività moderata, coerente con il Master §1.

## 8. Agricoltura da mensa (DEC-254)

Tabella per cultivar in `docs/m12-b04/mensa_cultivar.md`:
- costi agricoli per ettaro misurati: 2.420 €/ha;
- raccolta manuale misurata: 0,672 €/kg (nominale 0,40 senza congestione e supporto);
- resa T del registro; 94% del raccolto idoneo alla mensa.

| Cultivar | Resa T kg/ha | Peso g | Fresco mensa €/kg | Margine €/ha al seed | Margine al 0,75 del seed (realizzo misurato) | Margine se destinata a olio |
|---|---:|---:|---:|---:|---:|---:|
| Nocellara | 7.000 | 8 | 1,846 | 5.515 | 2.479 | 3.055 |
| Cerignola | 6.000 | 11 | 2,111 | 5.570 | 2.594 | −1.710 |
| Kalamon | 6.500 | 6 | 1,850 | 4.704 | 1.878 | −798 |
| Chalkidiki | 7.500 | 9 | 1,521 | 3.444 | 764 | −890 |
| Manzanilla | 8.000 | 5 | 1,282 | 2.052 | −358 | −555 |
| Hojiblanca | 7.500 | 5 | 1,262 | 1.693 | −531 | 57 |

**Cause, separate:**
1. **Errore strutturale del modello di mercato (principale).** La domanda NPC del fresco è m × potenziale dei giocatori: un agricoltore solo realizza 0,68–0,75 del seed. Al seed tutte le cultivar da mensa sono redditizie (+1,7…+5,6 mila €/ha).
2. **Costo di raccolta.** La raccolta manuale misurata (0,67 €/kg) è il 36% del prezzo seed della Nocellara e il 53% di quello della Manzanilla. Le cultivar a frutto piccolo (5 g) restano marginali anche con un buon realizzo: è un tratto del Balance (prezzo seed basso e resa per giornata indipendente dal peso del frutto), da confermare come voluto.
3. **Strategia agronomica.** Nella simulazione la resa raccolta è stata di 5,9 t/ha contro 7,0 della resa T. Senza irrigazione la mensa perde di più (−3.034 €/annata con m 1,2), con il programma completo ottimizzato meno (−1.226 su 10 annate).

**Scenari riprodotti nella simulazione completa (M12-B03):**

| Scenario | Configurazione | Risultato |
|---|---|---|
| Prudente | Nocellara T senza irrigazione, m 1,2 | −3.034 €/annata |
| Ottimizzato | Programma completo (concimi + irrigazione), m 1,2 | −1.226 €/annata su 10 annate (+4.177 nelle prime 3) |
| Con DEC-254 (stima analitica, non simulata) | | circa +29.000 €/annata |

**Modifica proposta: DEC-254**, non applicata.

## 9. Centro vendita L1 (DEC-251, DEC-258)

Nocellara olio 1 L, riferimento al consumo sperimentale 19,98 €, C_ref 10,33 €.

| Voce | Valore per annata | Nota |
|---|---:|---|
| Capacità teorica | 25 pallet = 15.000 confezioni | Throughput del livello, indipendente dal formato |
| Domanda effettivamente accessibile | 210.000 L (intero bacino dei privati del distretto) | **Nessuna acquisizione richiesta**; L1 ne usa il 7% |
| Fatturato a capacità piena | 299.700 € | |
| Costo del prodotto (al C_ref) | 154.900 € | Contenuto 9,61 + BOM 0,59 + processo 0,12 |
| **Margine commerciale** | **144.800 € (48,3%)** | La stima del 145.000 di M12-B03 |
| Opex del centro | 1.000 € | `commercial.retail.opex_annate[0]` |
| Personale | 0 € | Non previsto dal registro |
| Costi immobiliari | ammortamento 15.000 € sulla vita (proprietà) o sulla durata della locazione | Circa 1.500–5.000 € |
| Marketing | 0 € | Non richiesto |
| Invenduto | 0 al prezzo di riferimento | L'invenduto invecchia; ritorno manuale |
| Margine operativo | circa 138.800–142.300 € | |
| Utile netto (imposte 25%) | circa 104.000–107.000 € | Su 15.000 € di capex |

**Letture:**
- **Capacità e domanda sono diverse, ma qui coincidono per costruzione.** La domanda di ogni centro è l'intero residuo del bacino diviso per i tick e per le referenze: un solo centro non incontra mai un vincolo di domanda. Nell'e2e di M12-B03 ha venduto 500 bottiglie in 6 ore.
- **Il 48% del blend.** È un margine commerciale plausibile per la vendita diretta. Lo squilibrio viene da:
  1. costi d'acquisizione e opex quasi nulli rispetto a un fatturato di 300.000 €;
  2. accesso gratuito a tutto il bacino.

  Proposte in DEC-258: domanda limitata ai privati acquisiti con campagne, oppure opex legato al volume. Il margine del 48% va comunque confermato per l'olio monocultivar (DEC-251).
- **Le 126 referenze con floor GDO sopra l'ancora:**
  - **incompatibilità di formato:** le ancore sono per unità netta e non ricalcolano il BOM del formato (patè 180 g +37%, olive 500 g +10%) → correzione di conformità DEC-259;
  - **ancore non aggiornate:** margine storico del 2–4% sotto il target 8% + commissione per l'olio. Coerente con il Master (vale il massimo).
  - **Nessuna duplicazione di costi** trovata: il contenuto entra una sola volta, la commissione solo nel prezzo del canale. Nessun errore dimensionale (€/unità netta contro €/confezione verificati).

## 10. Matrice geografica P0-09

Vedi `docs/M12_B04_P0-09.md`:
- specifica completa;
- 48 località (`docs/m12/P0-09_distretti.csv`);
- script `scripts/m12/p0-09-osrm.py` (Nominatim + OSRM, traghetti separati, varianti, hash delle risposte);
- validatore esistente;
- comandi Docker per OSRM v5.27.1;
- decisioni residue: località, regola internazionale, tariffa del mare, diagonale, tolleranza.

**Nessuna distanza calcolata**: Nominatim, Geofabrik e OSRM non sono raggiungibili da questo ambiente (proxy 403). Nessun valore stimato.

## 11. Migliorie funzionali (§11 del brief)

- Notifica «nuove richieste d'ordine HoReCa» a ogni finestra con offerte.
- Esito di ogni estrazione tracciato, consultabile in `GET /commercial/b2b/pipeline`.
- Preventivo della campagna ricontrollato al commit (`QUOTE_EXPIRED` se cambia).
- Partenza automatica agganciata all'output del confezionamento, all'accettazione e alla chiusura dell'aggregazione.
- Notifiche di blocco e risolvibilità dei lavori (M12-B03) invariate: nessun riavvio automatico.

## 12. Collaudo degli otto percorsi

| Percorso | Funziona (evidenza) | Bloccato |
|---|---|---|
| 1. Agricoltore da olio | Coltivazione → raccolta → vendita NPC del fresco → incasso (sim 10 annate; e2e-playtest-b01) | P2P del fresco ad altri giocatori: P2P locale presente, nessuna prova e2e in B04 |
| 2. Agricoltore da mensa | Raccolta per calibri → vendita del fresco per gruppo (e2e-cycle-b02) | Redditività negativa (DEC-254) |
| 3. Frantoio indipendente | Acquisto NPC → molitura → vendita sfuso NPC → incasso (sim, e2e-alpha) | Vendita P2P dello sfuso (P0-09) |
| 4. Stabilimento mensa | Acquisto NPC → campagna GR → semilavorati → vendita NPC (sim; e2e-cycle-b02) | Confezionati da mensa al consumo (DEC-251) |
| 5. Confezionatore | Confezionamento da lotti propri (e2e-packaged-b03, e2e-b2b-b04) | **Acquisto di sfuso senza terreni né molitura** (DEC-256; P2P con P0-09) |
| 6. Distributore | — | **Interamente bloccato**: niente offerta NPC di finiti (DEC-257), P2P con P0-09 |
| 7. Integrata olio | Olive → olio → latte e bottiglie → **retail con incasso** (e2e-packaged-b03) e **HoReCa fino all'incasso** (m12-b04-b2b; e2e-b2b-b04 fino all'accettazione) | Arrivo della consegna (P0-09); e-commerce |
| 8. Integrata mensa | Raccolta mensa → semilavorati propri → vendita NPC (e2e-cycle-b02) | Confezionati da mensa al dettaglio e HoReCa (DEC-251), arrivo (P0-09) |

Nessun percorso è dichiarato «giocabilità completa»: il percorso 7 arriva all'incasso nell'alpha con le due regole sperimentali, ma senza l'arrivo della merce.

## 13. Test e regressioni

`docs/test-evidence/m12-b04/`:

| Verifica | Risultato |
|---|---|
| Suite completa `TEST_DATABASE_URL=… npx vitest run --testTimeout=1800000` | **117 file, 958/958** (`full-suite.log`; era 956) |
| Nuovi test d'integrazione | m12-b04-b2b, 2 test |
| Typecheck root e web | OK (`typecheck.log`) |
| Test web | 24/24 (`web.log`) |
| `m00:validate` | Balance 3.5.22.14 valido (`m00-validate.log`) |
| e2e-b2b-b04 (`SANDBOX_B2B=true`) | **17/17**; screenshot `docs/screenshots/m12/b04-*` |
| Regressioni (sandbox nuove) | e2e-packaged-b03 16/16 · e2e-cycle-b02 21/21 · e2e-playtest-b01 22/22 · e2e-alpha 21/21 |

## 14. Matrice delle 418 funzionalità

- **File:** `docs/M12_B04_Matrice_Funzionale.csv`.
- **Aggiornate:** FC-0070, 0071, 0077, 0078, 0080, 0196, 0200.
- **Totali:**

| Voce | Valore |
|---|---:|
| backend sì | 308 |
| frontend sì | 262 |
| accessibile in gioco: sì / parziale | 223 / 115 |
| test e2e sì | 322 |
| bloccate da decisione | 53 |
| bloccate da dipendenza tecnica | 32 |
| non implementate | 60 |

## 15. Procedura di aggiornamento della VPS

Da eseguire tu.

1. Backup del database e di `.env`: `pg_dump -Fc "$DATABASE_URL" > olive_$(date +%F).dump`.
2. `git fetch && git checkout migration-v3.5.22 && git pull --ff-only`.
3. `pnpm install --frozen-lockfile`.
4. `pnpm -s db:migrate`: applica la **0063**, additiva. Aggiunge il conto 5400 alle aziende esistenti, le tabelle delle campagne e delle estrazioni e tre colonne nullable nel CRM. Nessun dato esistente modificato.
5. `pnpm -s --filter @olive/web build`, poi riavvio del servizio.
6. Facoltativi:
   - `SANDBOX_B2B=true` per attivare nell'alpha gli ordini sperimentali DEC-253 e la partenza nel distretto (di default disattivati);
   - `SANDBOX_NPC_PARAMS` per provare i parametri candidati;
   - `SANDBOX_CREF=false` per disattivare DEC-251.
7. Verifica: il log d'avvio riporta «ordini B2B DEC-253 e partenza nel distretto attivi/disattivati»; in Commerciale → Campagne compare «Campagna lead B2B HoReCa».

Nessun reset, nessun salvataggio cancellato.

## 16. Blocchi residui

1. **P0-09:** diagonale (sblocca l'arrivo B2B nel distretto, il P2P locale e i trasferimenti) e matrice completa.
2. **DEC-253:** regola degli ordini (frequenza, quantità, accettazione, scadenza), WTP HoReCa per l'olio monocultivar, estensione a grossisti, GDO e PL.
3. **DEC-251:** margine al consumo per l'olio monocultivar e per mensa/patè (blocca bar, mensa al dettaglio e HoReCa delle olive).
4. **DEC-252:** prep_ref B2B.
5. **DEC-254:** base della domanda del fresco (agricoltura da mensa).
6. **DEC-255:** prezzo d'acquisto NPC dello sfuso (vantaggio del primo frantoio).
7. **DEC-256 / 257:** offerta NPC di sfuso e semilavorati (confezionatore); distributore.
8. **DEC-258:** acquisizione e opex del centro vendita; **DEC-259:** formato di riferimento delle ancore GDO.
9. **DEC-260:** conferma della partenza nel distretto senza tariffa; **DEC-261:** capienza CRM dei lead.
10. **Non implementati:** penalità di ritardo B2B; soddisfazione e fidelizzazione (dipendono dalla consegna); campagne Social/Search ed e-commerce; agenti; fiere (MIG-DISC-28); BIO/DOP (MIG-DISC-29/30).
11. **Aperti da prima:** DEC-244-Q, DEC-247-NF, DEC-248-NRV; parametri P0-12 definitivi; correzione del Master §9, che richiede la tua autorizzazione esplicita.

## 17. Milestone successiva proposta (M12-B05)

Dopo le tue decisioni su P0-09 (anche solo la diagonale), DEC-253, DEC-254, DEC-255 e DEC-261:
1. applicare in alpha le scelte;
2. arrivo e conferma della consegna con penalità di ritardo e soddisfazione → fidelizzazione;
3. estendere gli ordini a grossisti e GDO (`lead_gdo_*`, agenti) e all'e-commerce;
4. offerta NPC di sfuso (DEC-256) per il confezionatore;
5. collaudo multiplayer con una popolazione mista reale (10–50 aziende in un distretto) e playtest umano.
