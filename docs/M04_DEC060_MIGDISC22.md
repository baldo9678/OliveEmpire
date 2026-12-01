# DEC-060 (qualità in vasca) e MIG-DISC-22 (finestre di raccolta) — analisi e proposte

Data 2026-12-01 · Balance/Master 3.5.22.4 · nessuna regola né coefficiente modificato. Le proposte richiedono l'approvazione del proprietario prima di cambiare il Master.

## 1. DEC-060 — Decadimento delle olive in vasca

### Regole originali consultate (Master §7)
- «La coda conserva proprietà, timestamp e decadimento.»
- Campagna mensa: «Dopo chiusura acquisti e coda CR esaurita, mostrare matrice vasche … stato (disponibile, riempimento, attesa, in maturazione, maturo, vuoto)»; «maturazione real_h del metodo»; «Maturo rimane fisicamente nel silo».
- Conservazione mensa: «Inizio clock shelf-life da trattamento originale, retention per modalità reale, `Q_next=Q_snapshot·retention^(elapsed/season)`».
- Nessuna fase di stabilizzazione o immersione distinta dall'avvio del trattamento è prevista: l'immersione nel mezzo (soda, salamoia, sale) coincide con l'avvio della campagna del metodo.

### Stati e decadimento applicato oggi
| Stato fisico | Dove | Regola di qualità | Verifica |
|---|---|---|---|
| Olive fresche (campo, conferimento, coda) | `field_buffer`, `intake_queue` | fresco: `Q·exp(−fresh_decay_real_h·moltiplicatore_metodo_raccolta·h)` dall'ultima istantanea | consegna e coda salvano Q e timestamp |
| Crivellate in attesa di trattamento | vasca `filling`, stato «in riempimento» o «crivellate in attesa» | stesso decadimento fresco, senza interruzione alla crivellatura | Q all'avvio = Q raccolta·exp(−k·Δt) (36 lotti, errore 1·10⁻⁶) |
| Stabilizzate / immerse nel mezzo | coincide con l'avvio della campagna | il decadimento fresco si ferma all'istante d'avvio (`qSnapshot`) | nessun decadimento fresco durante la maturazione |
| In maturazione | vasca `maturing` | nessun decadimento (durata del metodo in ore reali) | — |
| Prodotto maturo | vasca `mature`, lotto `TABLE_OLIVES` | solo `retention` del metodo dalla fine del trattamento | due decadimenti mai simultanei |

L'implementazione è quindi già conforme alla regola indicata dal proprietario: il fresco decade finché il prodotto non è effettivamente stabilizzato, cioè fino all'immersione all'avvio del trattamento. In M04 è stata solo resa esplicita l'etichetta degli stati di attesa nella matrice vasche («decadimento attivo»).

### Proposta di modifica normativa (da approvare, non applicata)
Testo proposto per Master §7 «Campagna mensa»: *«Le olive crivellate in vasca negli stati riempimento e attesa restano prodotto fresco: il decadimento `fresh_decay_real_h × moltiplicatore del metodo di raccolta` prosegue dall'ultima istantanea fino all'avvio del trattamento, che coincide con l'immersione nel mezzo di conservazione. Dall'avvio vale solo la ritenzione del metodo; i due decadimenti non si sovrappongono. Il preventivo di campagna mostra la Q attesa all'avvio.»*

Il testo chiarisce la regola esistente senza cambiare valori. Una vera stabilizzazione anticipata (immersione in salamoia prima della campagna, per fermare il decadimento durante l'attesa) richiederebbe nuovi parametri di costo, durata e compatibilità, oggi assenti: resta fuori finché il proprietario non la definisce.

## 2. MIG-DISC-22 — Finestre di raccolta e classi di maturazione

Generato da `npx tsx scripts/m04/maturity-windows.ts` (sola lettura del Balance 3.5.22.4). Regola attuale DEC-046: classe dalla soglia `mature_h` [108, 144] **non traslata**; prima di 108 h verde/precoce, dentro invaiata/ottimale, dopo 144 h nera/tardiva. La «Variante A» trasla le soglie con l'offset di raccolta della cultivar.

| Cultivar | Finestra mensa (h) | Classi mensa | Finestra olio (h) | Classi olio | Metodi compatibili | Impossibili oggi | Variante A: mensa / olio |
|---|---|---|---|---|---|---|---|
| Nocellara | 96–134 | verde, invaiata | 120–168 | ottimale, tardiva | DO, SV, GR, SS | GR su nere; **SS**; olio precoce | invariato |
| Cerignola | 92–130 | verde, invaiata | 116–164 | ottimale, tardiva | SV, GR, CA | GR su nere; olio precoce | invariato |
| Coratina | — | — | 128–168 | ottimale, tardiva | solo olio (mono) | olio precoce | invariato |
| Leccino | — | — | 114–162 | ottimale, tardiva | solo olio (mono) | olio precoce | invariato |
| Picual | — | — | 124–168 | ottimale, tardiva | solo olio (mono) | olio precoce | invariato |
| Arbequina | — | — | 112–160 | ottimale, tardiva | solo olio (mono) | olio precoce | invariato |
| Hojiblanca | 102–140 | verde, invaiata | 126–168 | ottimale, tardiva | SV, GR, CA | GR su nere; olio precoce | invariato |
| Manzanilla | 90–128 | verde, invaiata | 114–162 | ottimale, tardiva | SV, GR, CA | GR su nere; olio precoce | invariato |
| Koroneiki | — | — | 125–168 | ottimale, tardiva | solo olio (mono) | olio precoce | invariato |
| Tsounati | — | — | 128–168 | ottimale, tardiva | solo olio (mono) | olio precoce | invariato |
| Kalamon | 102–140 | verde, invaiata | 126–168 | ottimale, tardiva | GR, SS | GR su nere; **SS** | invariato |
| Chalkidiki | 91–129 | verde, invaiata | 115–163 | ottimale, tardiva | SV, GR, SS | GR su nere; **SS** | invariato |

Prodotti oggi impossibili: sale secco (SS) per Nocellara, Kalamon e Chalkidiki; Greca su olive nere per tutte le cultivar da mensa; olio precoce per tutte le cultivar. La causa è strutturale: le finestre del Balance (mensa entro 140 h, olio da 112 h) e la soglia fissa `mature_h` non si sovrappongono agli estremi. La traslazione delle soglie (variante A) non risolve, perché l'offset sposta insieme finestra e soglie.

### Correzione proposta (nessun coefficiente produttivo modificato)
**Raccomandata — B. Classe dalla posizione nella finestra della cultivar.** La maturazione si determina dal momento della raccolta *dentro la finestra della cultivar*, non da una soglia assoluta:
- per la mensa: inizio finestra verde, centro invaiata, coda nera, ma solo per cultivar che hanno un metodo compatibile con il nero (SS o GR);
- per l'olio: inizio finestra precoce, centro ottimale, coda tardiva.

Il giocatore ottiene ogni filiera prevista dal Master scegliendo quando raccogliere. Servono le frazioni di finestra che delimitano le classi: sono un nuovo parametro normativo (es. `agriculture.phenology.maturity_window_split`) che **il proprietario deve definire**. Non è stato introdotto alcun valore.

**Alternativa C — Olive nere da mensa nella coda della finestra olio.** Permettere la classificazione in calibri da mensa anche oltre `harvest_table_h`, nella parte tardiva della finestra olio, solo per cultivar con metodo SS/GR. Richiede una regola su `q_table` dopo la finestra mensa (oggi non definita) e lascia aperto l'olio precoce.

**Alternativa D — Allargare le finestre di raccolta.** Cambierebbe coefficienti fenologici calibrati (DEC-028): sconsigliata senza nuova calibrazione.

Fino alla decisione DEC-046 resta in vigore e la discrepanza MIG-DISC-22 resta aperta.
