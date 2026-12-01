# M04-S01…S08 — Decisioni progettuali residue e fonti di calibrazione

Data 2026-12-01 · Balance/Master 3.5.22.3 · branch `migration-v3.5.22`. Aggiornamento M04-S04/S06 (2026-12-01): le scelte che il proprietario ha proposto come **provvisorie** sono marcate «provvisoria (proprietario)»; restano fuori dal Balance (costanti `PROVISIONAL` in `packages/simulation/src/v3522/pipeline.ts` o regole nel codice) e non sono definitive. Le voci DEC-036…DEC-045 erano **proposte da approvare**: le ho applicate nel codice solo dove non esiste un'altra lettura delle fonti, e restano isolate e reversibili. Nessun coefficiente nuovo è stato aggiunto al Balance, tranne la chiave `industry.wear.revision_max_per_asset` = 1, che codifica la regola approvata «massimo una revisione strutturale per asset» (P0-07/P0-23). Se preferisci tenerla fuori dal Balance, va spostata nel Master.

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
| DEC-036 | Ammortamento e manutenzione dei cespiti industriali | **Provvisoria (proprietario):** macchine ammortizzate per ore operative effettive `capex·work_h/life_work_h`; edifici quota costante su 30 annate + manutenzione 1%; silos e inox quota costante sulla vita in annate (40/60). Da M04-S04 la manutenzione delle macchine a chiusura d'annata = `maintenance_fraction` × costo tecnico × punti di condizione persi / punti di uso normale, con condizione riportata a 100 | Quota costante anche per le macchine |
| DEC-037 | Perdita di condizione delle macchine | **Provvisoria (proprietario), applicata da M04-S04:** uso normale = 50% delle ore operative teoriche dell'annata (FR/CR: `industrial_campaign_h` × compressione × turno di campagna/24; altre famiglie: `season_real_h` × compressione × turno ordinario/24); perdita = `condition_loss_normal` × ore lavorate / ore di uso normale. Costante `PROVISIONAL.normalUseFraction` = 0,5, fuori dal Balance | Riferimento ore/annata per famiglia definito nel Balance |
| DEC-038 | Installazione di silos e inox | **Provvisoria (proprietario):** attivi all'acquisto | Applicare `npc_install_h` anche ai serbatoi |
| DEC-039 | Revisione strutturale | **Provvisoria (proprietario):** solo al livello 10 (`industry.level_count`), costo capitalizzato, una sola volta (`revision_max_per_asset`); terza colonna dei nodi non usata | Livello massimo consentito dall'edificio |
| DEC-040 | Livello giocatore | **Provvisoria (proprietario):** fisso a 1 finché la progressione (M09) non esiste; con il livello 1 restano bloccati ampliamenti oltre L1, costruzioni oltre L1 e macchine oltre L1 | — |
| DEC-041 | Ampliamenti | Un livello per volta; cassa prenotata all'avvio e pagata al completamento; **magazzino attivato in M04-S04 (OE-059)**, indipendente dalla produzione; predisposizione interrata solo con l'ampliamento della produzione. Ancora da approvare | Pagamento anticipato all'avvio |
| DEC-042 | Blend | **Provvisoria (proprietario):** destinazione vuota obbligatoria; conservazione «inox ordinaria»; servizio capitalizzato; perdita sull'output | Destinazione parzialmente piena con lotti compatibili |
| DEC-043 | Affitto | **Provvisoria (proprietario):** canone anticipato a ogni apertura d'annata; se manca la cassa → debito verso fornitori (inadempienza e default in M08); disdetta solo con produzione vuota; deposito restituito alla fine | Penali e risoluzione (non definite) |
| DEC-044 | Piano dei conti | **Provvisoria (proprietario):** conti 1300 «Depositi cauzionali versati» e 5200 «Canoni di locazione» | — |
| DEC-045 | Confezionamento | Preventivo completo (BOM, processo, capacità, durata) ma autorizzazione definitiva bloccata: posti pallet, riserva di spazio, acquisto del packaging (M05) e tara dei formati (pending) mancanti | — |

## Decisioni M04-S04/S05/S06 (interpretazioni, da approvare)
| ID | Tema | Scelta applicata | Alternativa |
|---|---|---|---|
| DEC-046 | Maturazione alla raccolta | Dalla finestra `agriculture.phenology.mature_h` [108, 144]: prima di 108 h → verde (mensa) / precoce (olio); dentro → invaiata / ottimale; dopo 144 h → nera / tardiva. Registrata nel lotto con salute e tecnologia | Soglie intermedie dedicate nel Balance |
| DEC-047 | Costruzione con SAL (OE-060) | Tranche [0,3; 0,4; 0,3] dovute a 0%, 30% e 70% dei lavori; terreno nella prima; durata = massimo dei `*_new_h` dei tre edifici; se la cassa manca alla scadenza il cantiere si sospende (riprende pagando); la sede in cantiere conta nel limite delle sedi | Tranche a fine fase; durata come somma |
| DEC-048 | Coda automatica (OE-061) | Al conferimento la capienza d'uscita (kg di vasca o L di inox) è prenotata; senza capienza il conferimento è rifiutato in modo atomico (nessun deposito fresco implicito). Un lavoro in corso per famiglia e sede, capacità combinata delle macchine attive; cassa del processo prenotata all'avvio; lavoro fermo con motivo se mancano macchina o cassa | Buffer fresco con decadimento in attesa |
| DEC-049 | Assegnazione delle vasche | Per cultivar, calibro e maturazione: prima vasche compatibili parzialmente piene, poi vuote; una campagna per vasca per annata (flag `campaign_season`) | Vasche dedicate per calibro |
| DEC-050 | Crivellatura | Costo CR del livello sul kg crivellato + `mensa.wash_selection_eur_kg` (lavaggio/selezione) | Lavaggio addebitato alla campagna |
| DEC-051 | Secondarie (OE-064) | Uscita nella stessa vasca, categoria `metodo:prodotto`; percorsi solo da `mensa.recipe_paths`; olio di CO/PT prelevato dagli inox della sede al costo storico (nessun olio gratuito); un solo passaggio per lotto (niente catene ripetute) | Uscita in contenitori M05 |
| DEC-052 | Californiana (OE-065) | Campagna CA → prodotto WIP non commerciabile; CF→ST preventivabile in batch del nominale ST, autorizzazione bloccata fino a M05 (formati e contenitori) | — |
| DEC-053 | Molitura e lotto olio (OE-066) | Resa `oil_mass_fraction` × estrazione per maturazione, limitata a [0,08; 0,28]; litri = kg/0,916; costo FR del livello + filtro integrato facoltativo 0,04 €/L; generazione con salute, attesa (avvio − raccolta) e condizione media del frantoio | — |
| DEC-054 | Travaso (OE-067) | Solo inox → inox o vasca → vasca dello stesso tipo, destinazione compatibile; 0,01 €/kg o €/L capitalizzato; l'istantanea di qualità e la scadenza non si rinnovano. Fusti/IBC e tra sedi con M05 | — |

## Risultati delle simulazioni integrate (clima sintetico di test, seed `filiera`)
Dettaglio in `docs/M04_Simulazione_Filiera.md`. Due evidenze da valutare prima di calibrare:
- **Accessibilità con 250.000 €:** entrambe le filiere chiudono la terza annata con 3.800–7.000 € di cassa e un canone non pagato (10.350,75 € a debito verso fornitori). Funzionano, ma senza margine; nessun ricavo esiste prima di M06.
- **Qualità mensa:** le olive fresche decadono fra raccolta e avvio della campagna (Q media trattata 42,96 nella simulazione Nocellara). Va deciso se il decadimento fresco debba fermarsi all'ingresso in vasca.
- **Frazione da olio della Nocellara:** senza frantoio o compratore (M06) 2.872 kg sono stati rifiutati; serve FR o mercato.
- **Blend:** richiede una seconda cultivar non disponibile senza mercato (M06); verificato con un lotto fixture di Leccino.

## Conferme del proprietario (M04-S07/S08, 2026-12-01)
Confermati i parametri già nel Balance 3.5.22.3: P0-03, P0-04, P0-05, P0-06, P0-07, P0-23, P0-08 e la chiave `industry.wear.revision_max_per_asset` = 1. Nessuna nuova versione del Balance. Le altre decisioni restano provvisorie o da approvare; l'uso normale al 50% (DEC-037) resta **provvisorio**.

## Verifica di coerenza normativa (richiesta M04-S08)
| ID | Fonte | Esito | Osservazione |
|---|---|---|---|
| DEC-046 | Balance `agriculture.phenology` (`mature_h` [108,144], `harvest_table_h` [96,134], `harvest_oil_h` [120,168]); Master §7 «maturazione» nel lotto | **Coerente con le chiavi, ma con un limite** | Con le finestre di raccolta del Balance (anche traslate per cultivar: mensa al più fino a 140 h per Hojiblanca e Kalamon, olio dal minimo 112 h per Arbequina) la mensa non può mai essere «nera» (> 144 h) e l'olio mai «precoce» (< 108 h), per nessuna cultivar; la soglia `mature_h` non è traslata dall'offset di raccolta della cultivar. Conseguenza: SS (solo nere) e GR su nere non sono raggiungibili con la raccolta propria. Serve una decisione: soglie di maturazione dedicate o accettare il limite |
| DEC-047 | Master §6 («SAL quote configurate, terreno prima tranche, sospensione se non pagato»); Balance `property.construction_SAL` [0,3; 0,4; 0,3], `*_new_h` | **Coerente** nelle quote, nel terreno e nella sospensione; interpretati i momenti di scadenza (0/30/70%) e la durata (massimo dei tre edifici) | `*_new_h` vale 0 per i livelli 1–4: una costruzione a quei livelli dura 0 h e paga le tre tranche insieme. Il Master riserva la costruzione ai livelli oltre l'acquisto pronto: il caso è marginale ma va confermato |
| DEC-051 | Master §7 («Maturo rimane fisicamente nel silo finché venduto o trasformato»; «riserva input/packaging/output spazio»; «Nessuna creazione gratuita di olio»; «Una conferma per catena»); Balance `mensa.recipe_paths`, `mensa.secondary` | **Coerente** | L'uscita nella stessa vasca è una scelta finché il confezionamento (M05) non dà un'altra destinazione; con M05 l'output andrà riservato anche in packaging e posti pallet |
| DEC-053 | Master §8 («`h=clamp(health·exp(−fresh_decay·damage·waiting_h)·(floor+(1−floor)·mill_condition))`», filtro integrato a costo per L); Balance `oil.maturity`, `agriculture.biology.oil_extraction_bounds`, `oil.density_kg_L`, `industry.filter_eur_L` | **Coerente** | Tutti i valori vengono dal Balance; interpretato che la «resa massica» del lotto sia quella della cultivar × estrazione per maturazione (nessuna variabilità latente per lotto finché il Master non la parametrizza) |

## Decisioni aperte riportate integralmente
- **DEC-041 — Ampliamenti.** Un livello per volta; cassa prenotata all'avvio e pagata al completamento; magazzino attivato in M04-S04 (OE-059), indipendente dalla produzione; predisposizione interrata solo con l'ampliamento della produzione. *Alternativa:* pagamento anticipato all'avvio. *Stato:* da approvare.
- **DEC-045 — Confezionamento.** Preventivo completo (BOM, processo, capacità, durata) ma autorizzazione definitiva bloccata: posti pallet, riserva di spazio, acquisto del packaging (M05) e tara dei formati (pending) mancanti. Da M04-S07 la verifica dei posti pallet (OE-070) e la distinta (OE-069) sono attive; restano bloccanti acquisto del packaging (M05) e tara (P0-18). *Stato:* da approvare.

## Decisioni M04-S07/S08 (interpretazioni, da approvare)
| ID | Tema | Scelta applicata | Alternativa |
|---|---|---|---|
| DEC-055 | Lavoro oltre la vita residua (Master §16 «impedire avvio … o gestire sicurezza WIP senza duplicazioni») | Si escludono le macchine che non concluderebbero; se nessuna può concludere, il lavoro CR/FR è **diviso**: la macchina con più capacità residua lavora la parte che finisce entro la propria vita, il resto torna in coda come nuovo lavoro con quote proporzionali di riserva del lotto e delle capienze. Sotto 1 kg di capacità residua la macchina va a fine vita. Le secondarie si bloccano con motivo | Blocco del lavoro intero (la macchina non raggiungerebbe mai la fine vita) |
| DEC-056 | Fine vita | Macchine: ore strutturali limitate a `life_work_h`, stato `end_of_life` al raggiungimento. Silos e inox: alla chiusura dell'annata in cui l'età (annata d'acquisto inclusa) raggiunge `life_annate`. L'asset resta in sede (area, slot, stock) senza produrre; nasce il diritto di sostituzione | Età esclusa l'annata d'acquisto |
| DEC-057 | Dismissione | Solo a fine vita; serbatoi vuoti e senza prenotazioni (travaso sicuro prima); valore residuo a costo (5600/1590) una sola volta; rottamazione `scrap_fraction` = 0 | Svalutazione progressiva |
| DEC-058 | Sostituzione | Prezzo = costo tecnico cumulativo al livello (macchine) o CAPEX del serbatoio al livello con fattore interrato se presente; nessun premio storico, `capacity_counted` 0 (nessun incremento del contatore), nuova vita e condizione 100, installazione 24 h reali; diritto monouso per asset; il vecchio va dismesso nella stessa transazione | — |
| DEC-059 | Magazzino prima di M05 | Posti pallet dal Balance; occupazione 0 dichiarata (non esistono ancora packaging o finiti pallettizzati); prenotazioni atomiche per sede con lock (`reserveWarehousePlaces`); il preventivo di confezionamento mostra il deficit (OE-070) | Bloccare la sezione fino a M05 |
| DEC-060 | Decadimento delle olive fresche in vasca | Prosegue con la stessa costante fino all'avvio della campagna (nessun doppio conteggio, verificato); è la causa principale della Q 42,96 nella simulazione | Fermare il decadimento all'ingresso in vasca (da approvare: cambierebbe la regola) |

## Decisioni del proprietario del 2026-12-01 (consolidamento M04)
| ID | Esito | Applicazione |
|---|---|---|
| DEC-041 | **Approvata** | Ampliamenti un livello per volta, cassa prenotata all'avvio e pagata al completamento (già implementato) |
| DEC-045 | **Approvata** | Confezionamento definitivo bloccato finché mancano scorte di packaging e tare: da M05 le scorte esistono; resta il blocco della tara (P0-18) |
| DEC-047 | **Superata** | Eliminazione definitiva del SAL (Balance/Master **3.5.22.4**): 100% della liquidità prenotato all'avvio, nessun pagamento intermedio, pagamento integrale con iscrizione dell'immobilizzazione e attivazione al completamento; durata zero nella stessa transazione. Cantieri SAL preesistenti nei DB di sviluppo/test marcati `sal_legacy` (migrazione 0039): tranche già pagate conservate, saldo prenotato e pagato al completamento |
| DEC-051, DEC-053 | Mantenute conformi al Master | Nessuna modifica |
| DEC-055 | **Approvata** con condizione (nessuna perdita di massa, costi o output già prodotti) | Verificato: la divisione ripartisce riserve del lotto e capienze in quote; massa in vasca + in coda = input (test integrazione) |
| DEC-056/057/058 | Applicare rigorosamente Master §16 | Nessuna cancellazione silenziosa (serbatoi da svuotare prima della dismissione); rottamazione = `industry.wear.scrap_fraction` 0 del Balance (valore **provvisorio** del Balance, non inventato: «zero salvage proposed»); sostituzione equivalente senza premio storico |
| DEC-059 | **Sostituita** | Occupazione del magazzino dall'inventario fisico effettivo (M05): packaging per SKU e finiti pallettizzati |
| P0-08 | Fonte verificata | `industry.wear.replacement_install_h` = 24 è valore normativo della release 3.5.22.3 («owner approvals … P0-08»), non elencato in `meta.provisional_values`: risolto, non provvisorio |
| DEC-060 | Analisi e proposta | `docs/M04_DEC060_MIGDISC22.md`: implementazione già conforme (decadimento fino all'immersione all'avvio del trattamento, nessuna sovrapposizione); proposto testo chiarificatore del Master, non applicato |
| MIG-DISC-22 | Analisi e proposta | `docs/M04_DEC060_MIGDISC22.md` e `scripts/m04/maturity-windows.ts`: SS e GR su nere impossibili, olio precoce impossibile per tutte le cultivar; proposta B (classe dalla posizione nella finestra della cultivar) da approvare, nessun coefficiente modificato |

## Discrepanze nuove
- **MIG-DISC-19:** esempio del prompt UX OE-016 (170.012,50 €) diverso dalla formula del Master (172.512,50 €).
- **MIG-DISC-20:** cinque materiali di calibrazione industriale assenti; parità del blend col simulatore originale non verificata. In M04-S04/S06 mancano anche gli archivi di blend e packaging indicati in `references/calibration/`: parità non verificata.
- **MIG-DISC-22:** finestre di raccolta del Balance incompatibili con le maturazioni «nera» (mensa) e «precoce» (olio) secondo DEC-046: SS non raggiungibile con raccolta propria.
- **MIG-DISC-21:** terza colonna di `industry.wear.condition_nodes` / `structural_nodes` senza significato documentato; non usata.
