# M09 — Preparazione (Ricerca, management e progressione)

Documento preparatorio redatto alla chiusura di M08-S03 (2026-12-07). **M09 non è avviato**: serve l'autorizzazione del proprietario. Fonti: Master 3.5.22.10 §§14–15 (e §13 per l'interazione con il credito), Balance 3.5.22.10 sezioni `research`, `management`, `progression`, `property.hq_sites`, `Development_Roadmap.md` (M09), `Migration_Matrix.csv` (MIG-038…040).

## 1. Perimetro e schermate previste

| Tranche | OE-ID | Schermata | Contratto essenziale |
|---|---|---|---|
| M09-S01 | OE-008 | Ricerca & Sviluppo | Sette aree (AG, BI, IN, PR, LG, CM, EN), livello corrente, ricerca in corso, pagamento per annata, pausa |
| M09-S01 | OE-032 | Management | HQ, cinque ruoli (CEO, CFO, COO, CMO, CHRO), un manager per ruolo, amministrazione di base e marginale |
| M09-S01 | OE-033 | Albero delle tecnologie | `research.cost_eur`, `duration_annate`, `benefits`, `center_max_level`; benefici del livello corrente, non cumulati |
| M09-S02 | OE-037 | Progressione e achievement | 50 livelli, XP da VA realizzato, cinque rami × quattro achievement × tre stelle, premi unici |
| M09-S02 | OE-091 | Assunzione manager e convenienza | Stipendio, bonus d'assunzione, durata, preavviso, uscita anticipata; convenienza = risparmio sull'extra-costo, non sul costo intero |
| M09-S02 | OE-092 | Avvio ricerca e pagamento per annata | Rate per annata, slot del centro, retrofit fisico dove pertinente |

Mockup `references/ux/OE-*.png` assenti dal repository: audit visivo `non_auditata`.

## 2. Parametri bloccanti (pending nel Balance 3.5.22.10)

| Pending | Effetto su M09 | Comportamento previsto senza approvazione |
|---|---|---|
| P0-10 `research.center_area_m2` | Il centro di ricerca proprio non può occupare area in sede | Costruzione/ampliamento del centro bloccati con motivo; ricerca senza centro consentita se il Master lo ammette |
| P0-11 `research.retrofit_prices` | Costi di attivazione fisica diversi dalle percentuali IN | Retrofit bloccato dove richiesto; nessun retrofit gratuito implicito; benefici che richiedono retrofit non applicati |
| `progression.p2p_anti_wash` | Benchmark e soglia anti-wash P2P | Vendite P2P sospette non generano XP né premi finché verificate (Master §14); senza soglia: XP P2P sospeso o assegnato solo a controparti NPC (da decidere) |

Nessun valore sostitutivo: le funzioni dipendenti restano bloccate con il motivo del registro.

## 3. Calibrazioni storiche e dati da verificare

- **XP da VA realizzato** (§14): serve `external_material_cost` separato dal COGS per lotto e propagato lungo resa, perdite, blend e trasformazione (M03–M07). Verificare nei lotti esistenti: le olive proprie hanno costo esterno nullo per l'XP ma costo agronomico reale in contabilità. Migrazione dei lotti storici: VA non ricostruibile per le annate chiuse → nessun XP retroattivo (proposta).
- **Curva dei livelli**: `xp_level_coefficient*(L−1)^xp_level_exponent` con VA tipici delle simulazioni M03/M04/M07 (oggi tutte le annate in perdita: VA realizzato basso). Calibrare la velocità di progressione su almeno tre profili (agricolo, industriale, commerciale) prima di attivare i premi di livello in denaro.
- **Achievement**: superficie produttiva effettiva, quantità da evento unico, clienti distinti e fedeli dal CRM (M07). Verificare che i contatori storici richiesti esistano già (ettari posseduti, kg raccolti/lavorati/maturati, clienti fedeli); dove mancano, conteggio dall'attivazione senza retroattività.
- **Amministrazione e inefficienza** (§15): base eleggibile esclusiva (amministrazione, finanza non da interessi contrattuali, lavorazioni/manutenzione/energia, marketing/agenti/CRM, lavoro). Classificare i conti del piano 3.5.22 nelle cinque basi; la funzione pura legacy `simulation/v355.ts` (MIG-040) è il punto di partenza.
- **Ricerca**: costo rateizzato per annata, pausa senza pagamento, nessun beneficio prima del completamento; la ricerca **non si finanzia direttamente con il credito** (Master §15): nessuna finalità di credito da aggiungere.

## 4. Interazioni con M08 da rispettare

- CFO: `management.cfo_rate_discount_pp` e `cfo_rate_floor` riducono il tasso dei **nuovi** contratti; i finanziamenti a tasso fisso già sottoscritti restano invariati (P0-21). Lo sconto va applicato nel preventivo `loanQuote` dopo il tasso di classe, con il pavimento, senza doppio sconto.
- CFO capitale circolante (`cfo_working_capital`): definire su quale grandezza agisce (fido non attivabile: MIG-DISC-31).
- Spese di ricerca su 5700 (R&D nel piano 3.5.22); interessi su 5750 (DEC-141). Le spese di ricerca sono flussi operativi: riducono il DSCR storico.
- Livelli giocatore: oggi i gate di livello (ampliamenti, macchine) usano `playerLevel`; l'XP di M09 deve aggiornarlo senza retrocessioni (§14).

## 5. Decisioni da approvare prima dell'avvio

1. XP: solo VA realizzato da consegne confermate a partire dall'attivazione di M09 (nessun XP retroattivo sulle annate chiuse).
2. P2P senza soglia anti-wash: nessun XP dalle vendite P2P finché `progression.p2p_anti_wash` non è approvato.
3. Centro di ricerca: senza P0-10, ricerca avviabile solo senza centro proprio (se ammessa) oppure bloccata del tutto.
4. Retrofit: senza P0-11, benefici IN che richiedono retrofit fisico non applicati.
5. Manager: tabella `management.*` applicata con un manager per ruolo nella sola HQ; uffici locali senza C-level.
6. CFO e credito: sconto sul tasso solo per i nuovi contratti, con pavimento `cfo_rate_floor`.
7. Ordine delle tranche: S01 (OE-008, OE-032, OE-033) e S02 (OE-037, OE-091, OE-092) come da roadmap.

## 6. Prerequisiti tecnici

- Mondi nuovi su snapshot 3.5.22.10 (o successivo approvato); i mondi su snapshot anteriori mantengono le regole del proprio snapshot.
- Nessuna tabella ricerca/manager nel repository (MIG-039 MISSING, MIG-040 REFACTOR); `company_achievements` legacy da riscrivere (MIG-038).
- Test da predisporre: nessun beneficio prima del completamento, premi unici, XP una sola volta, storni senza retrocessione, concorrenza e idempotenza su assunzioni e avvii di ricerca, recupero offline delle rate di ricerca.
