# M12-B06 — Documento decisionale sintetico N1–N12

Data 2026-12-14 · Balance 3.5.22.14 · scenario sandbox `b05_v1` · baseline 53e68f5 / 57b3013 / e2e664d.
Nessuna delle proposte qui sotto è stata applicata come regola nuova. Sono state implementate solo le parti già normate (colonna «Natura»: *implementazione*).

## Quadro

| # | Tema | Natura | Approvazione normativa necessaria | Stato in M12-B06 |
|---|---|---|---|---|
| N1 | Fattori della soddisfazione | **Nuova decisione** | Sì: nomi dei 5 fattori, misura di ciascuno, scadenza di consegna | Bloccato, proposta esatta §N1 |
| N2 | Perdita dello stabilimento mensa | **Non è una decisione**: gestione inefficiente nella simulazione + difetto tecnico corretto | No (Q85 compatibile) | Diagnosi chiusa; vedi `M12_B06_Diagnosi_N2.md` |
| N3 | Accaparramento delle riserve NPC | Parte tecnica: implementazione; criterio d'assegnazione: **nuova decisione** | Sì per il nuovo criterio; no per la correzione tecnica | Correzione tecnica applicata; proposta in `M12_B06_Anti_Accaparramento.md` |
| N4 | Floor GDO sopra l'ancora | **Nuova decisione** (ancore) + possibile errore d'unità (patè) | Sì | Analisi; nessuna modifica |
| N5 | Peso sgocciolato vs netto | **Nuova decisione** (conferma) | Sì, solo conferma | Invariato |
| N6 | Qualità dello sfuso NPC | **Nuova decisione** (offerta per classi) | Sì | Analisi; prezzo e Q già noti prima dell'acquisto |
| N7 | Semilavorati NPC (DEC-256 B) | *Implementazione* di decisione approvata | No | **Implementato** |
| N8 | E-commerce | **Nuova decisione** (regola d'ordine) | Sì: frequenza, paniere, scadenze | Proposta §N8; nulla di implementabile senza regola |
| N9 | Contratti GDO e PL | **Nuova decisione** (DEC-253 b) | Sì: 7 parametri | Regole mancanti elencate §N9 |
| N10 | Penali di ritardo B2B | Regola normata (Master §10) ma **parametro mancante**: scadenza di consegna HoReCa | Sì, solo la scadenza | Bloccato |
| N11 | Agenti e fiere | Normato in parte (tabelle `commercial`), modulo assente | No per le tabelle esistenti; sì per i flussi | Fuori perimetro B06 (nessun brief) |
| N12 | Logistica locale | *Implementazione* della prima fascia approvata | No | **Implementato** (trasferimenti fra sedi, resi con viaggio) |

Non riaperte: DEC-256, DEC-260, DEC-261, P0-09 diagonale locale.

---

## N1 — Soddisfazione e retention

- **Problema.** Retention, fidelizzazione e reputazione da consegna non sono calcolabili.
- **Causa verificata.** `commercial.satisfaction_weights` = [0,30; 0,25; 0,25; 0,15; 0,05] e `commercial.rep_weights` = [0,40; 0,25; 0,20; 0,10; 0,05] sono vettori senza nomi. Il Master §10 dice solo «Retention a scaglioni da soddisfazione; reputazione da medie mobili e pesi in `commercial`». Nessuna fonte (Master, Balance `meta`, UX, archivio, storico 3.5.22.1–13) nomina i fattori. La UX OE-026 prevede un filtro «soddisfazione» senza definirla.
- **Regola vigente.** `commercial.retention` a scaglioni (0→0,10; 40→0,30; 60→0,60; 75→0,85; 90→0,95); `rep_rolling_annate` 4; `rep_initial` 50.
- **Dati disponibili nel motore.**

  | Fattore candidato | Disponibile oggi | Nota |
  |---|---|---|
  | Puntualità | **No** | Manca la scadenza di consegna dell'ordine accettato (vedi N10): `due_at` è la scadenza dell'offerta |
  | Quantità consegnata | Sì, ma sempre 100% | La partenza avviene solo a copertura integrale (Master §10) |
  | Conformità qualitativa | Sì | Q e classe verificate al carico; un lotto non conforme non parte |
  | Completezza degli ordini | Sì (consegnati / accettati) | Gli ordini annullati dopo l'accettazione non esistono ancora (nessuna penale) |
  | Prezzo rispetto alla WTP | Sì | `WTPmed` DEC-253 per cliente e referenza |
  | Affidabilità commerciale | Parziale | Annullamenti, ritardi: dipendono da N10 |

- **Formula proposta (da ratificare).** `S = Σ wᵢ·sᵢ` (0–100), con l'ordine dei pesi del registro: s₁ puntualità (100 se arrivo ≤ scadenza; −`b2b_penalty` a scaglioni), s₂ completezza (consegnato/ordinato × 100), s₃ conformità (100 se Q ≥ Qmin richiesta, poi lineare fino a 0 a −10 punti), s₄ prezzo (100 × min(1, WTPmed/prezzo)), s₅ servizio (100 − 20 per ogni reclamo; oggi costante 100). Retention per annata dal valore medio S del cliente con gli scaglioni del registro.
- **Parametri mancanti.** L'associazione peso → fattore; la scadenza di consegna (N10); la soglia di conformità qualitativa.
- **Alternativa consigliata.** Proposta sopra: usa solo pesi esistenti nell'ordine del registro, l'unico fattore senza dati (servizio) pesa 0,05.
- **Esempi** (pesi 0,30/0,25/0,25/0,15/0,05, prezzo = WTP):

  | Consegna | s₁ | s₂ | s₃ | s₄ | s₅ | S | Retention |
  |---|---:|---:|---:|---:|---:|---:|---:|
  | Puntuale, completa, conforme | 100 | 100 | 100 | 100 | 100 | 100 | 0,95 |
  | Parziale (80%) | 100 | 80 | 100 | 100 | 100 | 95 | 0,95 |
  | Tardiva oltre 24 h (−5% → s₁ 50) | 50 | 100 | 100 | 100 | 100 | 85 | 0,92 |
  | Non conforme (−5 punti Q) | 100 | 100 | 50 | 100 | 100 | 87,5 | 0,93 |

- **Effetti.** Fidelizzazione: retention 0,95 per i clienti serviti bene, sotto 0,6 per quelli serviti male; la reputazione come media mobile su 4 annate degli S.
- **Dipendenze.** N10, DEC-253.
- **Approvazione.** Necessaria (nomi e misure dei fattori: regola nuova).

## N2 — Stabilimento mensa

- **Problema.** 10 annate B05B: −11.044 €/annata.
- **Causa verificata.** La simulazione avviava la campagna a fine finestra: le olive aspettavano fino a 37,5 h in vasca con decadimento attivo (`exp(−0,01·h)`, Master §5). Q85 → Q58,4 → fattore 0,68. Riprodotto nel motore (`m12-b06.test.ts`): avvio dopo 1 h → Q84,15, venduto a 3,79 €/kg (P_ref 3,82).
- **Regola vigente.** DEC-244-Q (Q85), Master §5 decadimento del fresco, §7 conservazione `retention^(h/168)`.
- **Formula proposta.** Nessuna modifica: Q85 è compatibile (con gestione corretta il semilavorato esce a Q82–85).
- **Correzioni tecniche fatte** (già normate): la vendita NPC e il realizzo NRV ora applicano la conservazione del Master §7 (prima usavano l'istantanea); il clock della conservazione parte dal trattamento originale; il preventivo d'acquisto mostrava la perdita in percentuale anziché in punti.
- **Esempio.** Stabilimento con politica «campagna appena la vasca è piena»: +33.024 e +29.042 €/annata (annate 2 e 3), contro −15.052 e −15.362 con la politica di fine finestra.
- **Approvazione.** Non necessaria. Facoltativa: un avviso in interfaccia (già presente: «decadimento attivo fino all'avvio»).

## N3 — Riserve NPC

- **Problema.** Accaparramento del tetto condiviso.
- **Causa verificata.** Il preventivo creava la riserva e la sottraeva al tetto (fresco e sfuso); la riserva è proporzionale alla capacità installata anche inattiva; una volta creata resta per tutta l'annata.
- **Regola vigente.** P0-12 alpha: `o0 = min(k × capacità compatibile, tetto libero)`, una riserva per annata.
- **Fatto (tecnico).** Il preventivo calcola la riserva e la annulla (SAVEPOINT): nessuna sottrazione al tetto. Test: 5 preventivi ripetuti, tetto invariato; la riserva nasce al primo acquisto ed è uguale a quella mostrata.
- **Proposta.** In `M12_B06_Anti_Accaparramento.md`: limite individuale dalla capacità **attiva**, consumo atomico del tetto solo all'acquisto, nessuna riserva persistente.
- **Approvazione.** Necessaria per il nuovo criterio.

## N4 — Prezzi GDO

- **Problema.** Floor > ancora in tutte le 166 referenze calcolabili.
- **Causa verificata** (`scripts/m12/n4-gdo.ts`, `docs/m12-b06/n4_gdo_floor_ancora.csv`):
  - il floor richiede un margine sul C_ref di `commissione GDO 0,015 + target 0,08` = 9,5%;
  - le ancore storiche incorporano un margine sul C_ref di **−46%…+6%, mediana +0,2%**: sono praticamente al costo di riferimento corrente;
  - il contenuto vale l'85–88% del C_ref ed è prezzato con DEC-242 (sfuso con margine di trasformazione 25–41%): le ancore sono coerenti con un contenuto più economico di quello attuale;
  - floor/ancora: IM 1,038–1,052; ST 1,081–1,087; CF 1,095–1,617.
  - **Possibile errore d'unità nel patè** (PK09/PK10): l'ancora è inferiore al solo contenuto (−31…−46%), segno che l'ancora del patè è riferita a una massa diversa (olive in ingresso o polpa senza olio). Da verificare con la fonte delle ancore, non documentata nel repository.
  - Inflazione degli input e delta di packaging (DEC-259) spiegano solo la parte per formato; le commissioni sono applicate una volta.
- **Alternative.** (a) ancore superate: GDO = floor; (b) ricalibrare le ancore al C_ref corrente × 1/(1−0,095); (c) ridurre il target B2B per la GDO.
- **Consiglio.** (a) per olio e mensa; verifica di fonte per il patè prima di qualsiasi scelta.
- **Californiane intere (6 referenze).** Non risolvibili con regole esistenti: manca `mensa.reference_prices` per CA (nessun P_seed). Il Master vieta la vendita del CA prima della sterilizzazione, quindi non può esistere un semilavorato CA di riferimento: serve un dato nuovo (P_seed CA o regola di C_ref a costo).
- **Approvazione.** Necessaria.

## N5 — Netto e peso sgocciolato

Invariato da B05B: il registro ha un solo «netto»; usato come unità economica (sgocciolato). Serve solo la conferma.

## N6 — Qualità dello sfuso NPC

- **Causa verificata** (`scripts/m12/n6-sfuso.ts`, `n6_sfuso_qualita.csv`). Il lotto NPC è generato con maturazione ottimale, sanità 1, attesa 0: Q 96–99 per tutte le 12 cultivar (Nocellara media 98,1). Premio di qualità sul prezzo Q90: **+12,4…+18,4%**. Premio di curva (5.000 L su riserva 50.000): **+12,4%**.
- **Distinzione.** Q consegnata = Q generata; Q di riferimento = 90 (DEC-242); premio qualitativo = nodi `oil.quality.price_nodes`; premio di curva = `npcSupplyTotal`; costo reale del confezionatore = prezzo medio pagato (es. Nocellara 12,56 €/L contro 9,61 a Q90).
- **Il giocatore conosce Q e prezzo prima dell'acquisto:** sì (preventivo con analisi deterministica identica al commit, verificato in B05B e nei test).
- **Proposta.** Offerta per classi: classe «riferimento» a Q90 (fattore 1) e classe «alta qualità» alla Q generata, ciascuna con quota finita della riserva (es. 70/30).
- **Approvazione.** Necessaria (quote per classe).

## N7 — Semilavorati NPC (DEC-256 B)

Implementato senza nuove regole: fusti PK04 interi, vasca compatibile, tetto condiviso in olive equivalenti (1/seed_yield), riserva dalla capacità CF × 45 h, prezzo ≥ P_ref, Q consegnata = Q85 di riferimento (fattore 1), provenienza `npc_purchase`, divieto di rivendita senza trasformazione, trasformato rivendibile.
Parametri mancanti: nessuno. Scelte implementative da confermare: Q consegnata = Q di riferimento (evita il problema N6); vasca come collocazione (Master §7 «reverse diretto in silo»).

## N8 — E-commerce

- **Problema.** Nessuna regola che trasformi i privati acquisiti in ordini e-commerce.
- **Regola vigente.** Bacino dei privati condiviso fra diretta ed e-commerce (Master §10); DEC-258 acquisizione; `packaging.ecommerce_prep_eur_order` 2,5; `reference_basket_net` 5; commissione e-commerce 0,018; WTP e-commerce `wtp_channel_scale` 0,95; `aov_reference_eur`.
- **Formula proposta.**
  - fabbisogno residuo del privato acquisito: `R = persone × fabbisogno pro capite − consumi dell'annata` (stesso conteggio della vendita diretta: nessuna duplicazione);
  - un'occasione d'ordine per coorte ogni 24 h reali (come DEC-253), quota e-commerce della coorte `e` = da decidere;
  - paniere = `reference_basket_net` (5 L/kg) per ordine, `ordini = floor(R × e / finestre residue / 5)`;
  - accettazione `1/(1+(prezzo/WTPmed)^6)` con WTP e-commerce;
  - preparazione 2,5 €/ordine a carico del venditore; consegna al privato a carico del cliente (prima fascia);
  - scadenza: l'ordine decade se non evaso entro 2 finestre.
- **Parametri mancanti.** Quota `e` fra diretta ed e-commerce; scadenza; trasporto al privato (singolo collo: tariffa assente in P0-09).
- **Approvazione.** Necessaria.

## N9 — GDO e private label

| Regola | Disponibile | Mancante |
|---|---|---|
| Acquisizione | `lead_gdo_eur` 100, `lead_gdo_conversion` 0,02, `gdo_private_score_weights` | Misura dei 5 punteggi (prezzo, qualità, reputazione, capacità, solidità) |
| Contratto annuale | `gdo_client_tiers` (volumi, durata, reputazione minima), `private_contract_duration_annate` | Frequenza delle consegne |
| Volumi | annuo per fascia | Minimo/massimo per consegna |
| Consegne | partenza alla copertura integrale | Calendario (es. mensile) e tolleranza |
| Penali | `b2b_penalty`, `b2b_failure_penalty` | Base di calcolo (valore della consegna o del contratto) |
| Rinnovo / risoluzione | — | Regole |
| Incassi | `payment_terms_sim_days` GDO 60 | — |
| Capacità | — | Verifica della capacità produttiva alla firma |

Nessun contratto garantito introdotto.

## N10 — Penali di ritardo B2B

Normate (Master §10: scaglioni `b2b_penalty` 6 h → 2%, 24 h → 5%, fallimento 10%, non cumulabili). Mancante: la **scadenza di consegna** dell'ordine HoReCa accettato (oggi `due_at` è solo la scadenza della decisione sull'offerta). Proposta: scadenza = accettazione + 2 finestre (48 h). Approvazione necessaria solo per la scadenza.

## N11 — Agenti e fiere

Tabelle esistenti in `commercial` (agenti, fiere, stand); modulo non implementato (MIG-DISC-28). Fuori dal perimetro di B06.

## N12 — Logistica locale

Implementato (prima fascia approvata, nessuna distanza inventata):
- trasferimento di confezionati fra sedi dello stesso distretto: preventivo, posti riservati a destinazione, trasporto capitalizzato, merce in viaggio non disponibile, arrivo idempotente; fra distretti bloccato;
- reso del contenitore a rendere: viaggio con tempo della fascia, contenitore «in transito» e non utilizzabile, rientro «vuoto sporco» all'arrivo; trasporto a carico dell'acquirente (o del proprietario, se così previsto) addebitato una volta.
- Non coperto: trasferimenti di sfuso/semilavorati fra sedi (servono contenitori a rendere propri e il loro rientro: regola non definita).
