# M12-A01 — Piano di simulazione economica e stress test

Data 2026-12-08. Piano di test: **nessuna simulazione eseguita in questa tranche, nessuna modifica al bilanciamento**. Obiettivo: misurare il modello, non imporre redditività. Le simulazioni girano su database isolati con orologio virtuale e motore reale (servizi `v3522`, scheduler `drainDue`), come le simulazioni M03 (5 annate) e M04 (filiera) già presenti.

## 1. Vincoli e prerequisiti

| Prerequisito | Stato | Effetto sul piano |
|---|---|---|
| P0-01 clima | Pending | Solo clima **sintetico di test** (seme del Balance), dichiarato nei risultati; nessuna conclusione sui mondi reali |
| P0-12 offerta e domanda NPC | Pending | Senza vendite e acquisti NPC le strategie agricola e industriale non hanno sbocco: fase 1 bloccata finché la proposta non è approvata |
| P0-09 matrice | Pending | Nessuna spedizione: B2B, e-commerce e commesse non partono; solo fresco locale e retail |
| MIG-DISC-27 `C_ref` | Aperta | Vendita al tick del centro bloccata |
| Fixture | Ammesse solo nei test, marcate | Nessuna fixture di ricavo nelle misure economiche: una fixture di ricavo falserebbe le metriche |

Per questo il piano ha due fasi:
- **Fase 0 (eseguibile subito):** costi, investimenti, capacità, tempi, liquidità, credito, vincoli fisici e prestazioni con le sole funzioni attive. Misura il «costo di stare in gioco» e i colli di bottiglia, senza ricavi NPC.
- **Fase 1 (dopo P0-09 e P0-12 approvati):** economia completa per strategia.

## 2. Strategie (agenti deterministici)

Ogni strategia è un agente con regole fisse, seed fisso e decisioni registrate; nessuna strategia «ottimizzata» per vincere.

| Strategia | Avvio | Regole principali | Sbocchi |
|---|---|---|---|
| S1 Esclusivamente agricola | Starter + acquisti di terreni entro il cap | Trattamenti cumulativi standard, irrigazione autorizzata, raccolta alla maturazione ottimale | Vendita del fresco (locale, poi NPC in fase 1) |
| S2 Agricola e frantoio | S1 + sede con frantoio | Molitura del proprio raccolto, olio sfuso | Sfuso a NPC/P2P, B2B dopo P0-09 |
| S3 Specializzata in olive da mensa | Starter in cultivar da mensa (es. Nocellara, Cerignola, Manzanilla) + linee mensa | Raccolta per mensa, metodi DO/GR/SV/SS/CA, confezionamento | B2B, retail (dopo `C_ref`) |
| S4 Esclusivamente industriale | Sede e linee senza terreni oltre lo starter non coltivato | Acquisto di olive dagli NPC (fase 1), trasformazione, confezionamento | B2B, GDO |
| S5 Verticalmente integrata | Terreni, frantoio, mensa, confezionamento, retail, credito | Tutte le leve, R&D e management | Tutti i canali |

Varianti di sensibilità per ciascuna: con e senza credito bancario; con e senza consorzio; cultivar di tre paesi.

## 3. Orizzonti

- **10 annate** (1.680 h reali) e **20 annate** (3.360 h reali) per strategia e variante, almeno 3 seed per combinazione.
- Elaborazione offline continua (drain) e a blocchi con riavvii (recupero offline) per verificare l'equivalenza.

## 4. Stress test multiplayer

| Aziende | Composizione | Durata | Scopo |
|---:|---|---|---|
| 10 | 2 per strategia | 10 annate | Interazioni di base: aste, consorzi, P2P |
| 50 | 10 per strategia | 10 annate | Saturazione dei bacini di distretto, concorrenza sui terreni |
| 100 | 20 per strategia, distribuite su tutti i distretti | 5 annate | Prestazioni del worker, barriere d'annata |
| 250 | 50 per strategia | 3 annate | Concorrenza dei comandi, lock, idempotenza |
| 500 | 100 per strategia, comandi concorrenti | 2 annate | Limiti: latenza dei comandi, durata delle chiusure d'annata, crescita delle tabelle |

In tutte: vacanze e inattività in quota (es. il 10% delle aziende con vacanza, il 5% inattive oltre la soglia degli avvisi), comandi concorrenti con chiavi d'idempotenza ripetute, riavvii del worker durante le chiusure.

## 5. Metriche (osservate, senza soglie di redditività)

**Per azienda e annata**
- Ricavi per canale, costo del venduto, margine di contribuzione, EBITDA, utile; flusso di cassa operativo; liquidità minima dell'annata.
- Investimenti, ammortamenti, valore contabile; debito, DSCR, rating, stato del credito, uso e saturazione del fido.
- Volumi: ettari, kg raccolti per cultivar, litri e kg trasformati, rese, qualità media, perdite (scarti, scadenze, perdita alimentare in vacanza).
- Capacità: utilizzo delle linee, code, tempi di attesa, spazio di magazzino.
- XP, livello, tempo per sbloccare i livelli.

**Per mondo**
- Prezzi medi e dispersione per categoria e cultivar rispetto a Pbase; tempo d'esaurimento dei pool; quota del bacino clienti servita.
- Distribuzione della ricchezza (patrimonio netto per strategia, indice di concentrazione); ingressi e uscite dal mercato.
- Conservazione: somma delle liquidità dei giocatori più flussi verso e da NPC = 0 a ogni annata; massa conservata per lotti.

**Tecniche**
- Durata delle chiusure d'annata, eventi per secondo del worker, latenza dei comandi al 95° percentile, crescita delle tabelle, deadlock e retry.

**Invarianti (devono valere sempre; un fallimento è un difetto, non un dato di bilanciamento)**
- Ledger in pareggio; nessuna quantità o riserva negativa; nessun doppione su riesecuzione; nessuna liquidità creata fuori dai flussi NPC registrati; nessun beneficio in vacanza; avvisi inviati una sola volta.

## 6. Lettura dei risultati

- Nessun obiettivo di redditività: si confrontano strategie e varianti, si segnalano **anomalie** (strategia sempre in perdita a parità di gestione, strategia senza rischio, prezzi alla guardia per molte annate, pool mai consumati o esauriti in poche ore, accumulo indefinito di liquidità).
- Ogni anomalia diventa una **proposta** con il coefficiente coinvolto e le alternative; nessun coefficiente cambia senza approvazione e nuova versione del Balance.

## 7. Infrastruttura da predisporre (M12-C)

- Agenti di strategia in `scripts/m12/sim/` sui servizi reali, con seed e log delle decisioni.
- Esecuzione su database isolati `olive_sim_*_dev`; esportazione CSV/JSON per annata e per azienda.
- Report riproducibile (`docs/m12/sim/…`) con versione del Balance, hash e seed.
- Test di carico con comandi API concorrenti (stesso orologio virtuale per API e fixture).

## 8. Criteri di completamento

- Fase 0: tutte le strategie a 10 annate e lo stress fino a 100 aziende con invarianti verdi.
- Fase 1: tutte le combinazioni del §3 e del §4 dopo l'approvazione di P0-09 e P0-12; rapporto di anomalie e proposte al proprietario.
