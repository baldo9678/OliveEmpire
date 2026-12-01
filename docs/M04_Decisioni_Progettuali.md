# M04-S01/S02/S03 — Decisioni progettuali residue e fonti di calibrazione

Data 2026-12-01 · Balance/Master 3.5.22.3 · branch `migration-v3.5.22`. Le voci DEC-036…DEC-045 sono **proposte da approvare**: le ho applicate nel codice solo dove non esiste un'altra lettura delle fonti, e restano isolate e reversibili. Nessun coefficiente nuovo è stato aggiunto al Balance, tranne la chiave `industry.wear.revision_max_per_asset` = 1, che codifica la regola approvata «massimo una revisione strutturale per asset» (P0-07/P0-23). Se preferisci tenerla fuori dal Balance, va spostata nel Master.

## Materiali di calibrazione storica (`references/calibration/`)
| Materiale richiesto | Presente | Uso |
|---|---|---|
| `Olive_Empire_Master_v3.5.21.md` | sì | consultate le sezioni §6 (riga 580), §7, §8 (righe 775–941) come confronto; formule del 3.5.22 normative |
| `Olive_Empire_v3.5.19_Motore_Blend.zip` | **no** | parità numerica del blend col simulatore originale **non verificabile**; verificate le formule del Master §8 con casi calcolati a mano (`tests/unit/m04-industry.test.ts`) |
| `Olive_Empire_v3.5.18_Diagnostica.zip` | **no** | non consultato |
| `Olive_Empire_v3.5.19_Laboratorio_Blend.md` | **no** | non consultato |
| `Olive_Empire_v3.5.20_Immobili_Layout.md` | **no** | non consultato |
| `Olive_Empire_v3.5.21_Riorganizzazione_Industriale.md` | **no** | non consultato |

Cercati in tutto il filesystem della sessione e negli upload: assenti (MIG-DISC-20).

## Formule implementate (fonte)
- **Edifici (Master §6):** produzione `A·450 + A·(1+yard[L])·25`; magazzino `A·350 + A·(1+1)·25 + fitout[L]`; ufficio `A·(900 + 1,5·25 + 200)`. Complesso L1 = 172.512,50 €. Il prompt UX di OE-016 indica 170.012,50 € come esempio: la differenza di 2.500 € è il terreno extra del magazzino (`warehouse_extra_land_ratio` = 1). Ho seguito il Master (MIG-DISC-19).
- **Affitto:** canone = 6% del valore completo; deposito = 25% del canone; minimo 4 annate, preavviso 1.
- **Ampliamento:** `1,2·Δ(costruzione+terreno) + Δallestimento`, durata dal registro.
- **Macchine:** costo fisico `entry·Σ(1+1,35)^i`; upgrade `entry·(1+1,35)^(L−1)`; premio storico `exp(0,025·count^1,6)`; ingombri tabellati (FR/CR) o interpolati linearmente tra gli anchor; capacità per ora reale = nominale × compressione × turno/24 × condizione × struttura.
- **Usura (3.5.22.3):**
  - upgrade: usura strutturale × 0,80;
  - revisione: 30% del costo tecnico, recupero del 25% della vita consumata, una sola volta;
  - fine vita: capacità 0.
- **Silos e inox:** blocco di 6 vasche neutre; interrato con CAPEX × 1,5, ingombro sotterraneo e quota d'accesso del 20%; predisposizione 200 €/m²; upgrade a differenza e solo a serbatoio vuoto.
- **Confezionamento:** `c_per_net = c_level·(0,6 + 0,4/speed)`; materiali al prezzo base senza sconti presunti. Travaso: 0,01 €/kg e 0,01 €/L.
- **Olio (Master §8):** generazione deterministica del lotto, Q come somma pesata con tetto di classe, classi EVO/vergine/lampante, conservazione per segmento.
- **Blend:** media di massa; media di potenza su fruttato, amaro e piccante (1,15 / 1,35 / 1,35); difetti massimi; fattore 0,99 su fenoli, fruttato e ritenzioni; PV +0,15 e ossidazione +0,005; Q ricalcolata; un input vergine limita la classe; perdita 0,2%; servizio 0,03 €/L; durata max(20, L/1000·5) minuti.

## Decisioni da approvare
| ID | Tema | Scelta applicata | Alternativa |
|---|---|---|---|
| DEC-036 | Ammortamento e manutenzione dei cespiti industriali | Edifici: quota costante su 30 annate del valore costruzione + allestimento + predisposizione; manutenzione 1% annuo. Silos e inox: quota costante sulla vita in annate (40/60); manutenzione automatica `maintenance_fraction` × costo tecnico per il punto di condizione perso ogni annata. Macchine: vita in ore di lavoro, quindi **ammortamento per uso** `capex·work_h/life_work_h`, nessuna quota senza lavoro | Quota costante anche per le macchine: serve una vita contabile in annate, che il Balance non definisce |
| DEC-037 | Perdita di condizione delle macchine | Non applicata: `condition_loss_normal` è in punti per annata d'uso normale, ma il Balance non definisce le ore di riferimento di un'annata normale. Senza pipeline produttive (S04+) le macchine non lavorano | Serve un riferimento ore/annata per famiglia prima di M04-S04 |
| DEC-038 | Installazione di silos e inox | Attivi all'acquisto: il Balance definisce le ore di installazione solo per le macchine NPC (`npc_install_h`) | Applicare `npc_install_h` anche ai serbatoi |
| DEC-039 | Revisione strutturale | Ammessa solo al livello `industry.level_count` (10), quando l'upgrade non è più possibile («al massimo livello», Master §16); costo capitalizzato; nessuna durata (non definita); terza colonna dei nodi di usura non usata (significato non documentato) | Livello massimo consentito dall'edificio |
| DEC-040 | Livello giocatore | Colonna `companies.player_level` = 1 finché la progressione (M09) non esiste; nessun meccanismo la incrementa. Con il livello 1 sono acquistabili solo complessi L1 e macchine L1 | — |
| DEC-041 | Ampliamenti | Un livello per volta; cassa prenotata all'avvio e pagata al completamento; ampliamento del magazzino rinviato alla sua schermata (OE-059, M04-S04); predisposizione interrata solo insieme all'ampliamento della produzione | Pagamento anticipato all'avvio |
| DEC-042 | Blend | Destinazione obbligatoriamente vuota (nessuna miscelazione automatica con altri lotti); conservazione «inox ordinaria» (nessuna dotazione climatica acquistabile definita); servizio capitalizzato nel lotto; perdita allocata all'output | Destinazione parzialmente piena con lotti compatibili |
| DEC-043 | Affitto | Canone anticipato a ogni apertura d'annata; se manca la cassa → debito verso fornitori (inadempienza e default in M08); disdetta solo con produzione vuota; deposito restituito alla fine | Penali e risoluzione (non definite) |
| DEC-044 | Piano dei conti | Aggiunti 1300 «Depositi cauzionali versati» e 5200 «Canoni di locazione» (struttura contabile, non parametri di gioco) | — |
| DEC-045 | Confezionamento | Preventivo completo (BOM, processo, capacità, durata) ma autorizzazione definitiva bloccata: posti pallet, riserva di spazio, acquisto del packaging (M05) e tara dei formati (pending) mancanti | — |

## Discrepanze nuove
- **MIG-DISC-19:** esempio del prompt UX OE-016 (170.012,50 €) diverso dalla formula del Master (172.512,50 €).
- **MIG-DISC-20:** cinque materiali di calibrazione industriale assenti; parità del blend col simulatore originale non verificata.
- **MIG-DISC-21:** terza colonna di `industry.wear.condition_nodes` / `structural_nodes` senza significato documentato; non usata.
