# M12-B09 — Chiusura del comparto commerciale e logistico locale

Baseline: 445818d / f0ed04d · 996 test · web 24/24 · migrazione 0066 · Balance e Master 3.5.22.15 · scenario b07_v1.
Esito: migrazione **0067** (additiva), nuovo scenario sandbox **`b09_v1`** (predefinito), Balance e Master **invariati**
(3.5.22.15). Nessun accesso a Neon, nessun deploy, nessun merge su `main`, nessun intervento sulla VPS, nessuna modifica a `main`.

## 1. Decisioni applicate (registro)

| Decisione | Applicazione | Dove |
|---|---|---|
| N11-A A1 specializzazione | Locale, Regionale e Nazionale → HoReCa e distributori; KA GDO e Direttore → GDO e PL (categoria obbligatoria); Export e International → bloccati (estero) | `simulation/v3522/agents-fairs.ts` `agentSegment` |
| A2 copertura | Solo distretti con sede attiva. Locale: il distretto di riferimento. Regionale, Nazionale, KA e Direttore: distretti con sede dello stesso paese. Il limite è mostrato in anteprima e in tabella | `coverage()` |
| A3 cadenza | Prospect i-esimo a `inizio + (i + 0,5) × 168 h / n`: uniformi, mai all'istante di fine periodo, nessuna generazione anticipata; estrazione deterministica (`leadOrder` per agente, periodo e indice) | `agentProspectAt`, evento `AGENT_PROSPECT` |
| A4 fisso | Addebitato all'inizio di ogni periodo (5400 / 1000), nessun rimborso | `startPeriod` |
| A5 commissione | Sul valore incassato dei clienti acquisiti dall'agente, durante il servizio, una sola volta (5450 / 1000, evento `receivable-agent:<id>`). Per l'HoReCa sostituisce la commissione d'agente del canale (aliquota di canale 0, nessuna doppia fee) | `receivables.ts` |
| A6 durata | Periodo annuale, rinnovo automatico con verifica di liquidità; recesso efficace a fine periodo; nessuna riassunzione dello stesso tipo e distretto durante il preavviso | `agentPeriodEnd`, `dismissAgent` |
| A7 capienza | Oltre la capienza CRM il prospect non è generato né accodato (`skipped_crm`) | `agentProspect` |
| N11-F F1 calendario | Finestre sperimentali dello scenario b09_v1 (ore dall'inizio dell'annata); edizioni nelle annate multiple della periodicità (annate numerate da 1); iscrizione e pagamento prima dell'apertura; nessuna iscrizione retroattiva | `edition()`, `fairHeld` |
| F2 fiera virtuale | Prospect dai distretti con sede attiva dell'espositore | `fairOpen` |
| F3 segmenti | Tabella del documento decisionale; Private Label con categoria; Internazionale ed Expo globale bloccate | `FAIR_SEGMENTS` |
| F4 prospect | `min + (max − min) × (fattore − 1)/6`, arrotondamento intero, entro i limiti del registro; mai oltre la capienza CRM libera all'apertura | `fairProspects`; anche `fairQuote` (OE-082) |
| F5 bacino unico | Assegnazione a turni; l'ordine di ogni turno è estratto (`uniform(seed:fiera:annata:turno:iscrizione)`), quindi non dipende dall'ordine d'iscrizione né dalla spesa; nessun duplicato nell'edizione (indice univoco) | `fairOpen` |
| F6 conversione | Base del segmento × (1 + bonus dello stand) × fattore reputazionale; estrazione unica per azienda e cliente | `fairConversion` |
| T1 variante A | IBC = 1 pallet-equivalente, 4 fusti = 1. Andata e reso del vuoto a tariffa P0-09 (solo prima fascia). Travaso a destinazione (`transfer_process_eur`). Invecchiamento durante il viaggio. Tracciabilità (`lot_lineage`). Merce disponibile solo all'arrivo. Capienza di destinazione prenotata. Nessuna cisterna esterna | `container-transfers.ts` |
| E1 | Prezzo libero, nessun minimo. Anteprima con: margine su C_ref, margine sul costo aziendale (se c'è scorta libera), costi ancora da sostenere, commissioni, margine complessivo, scenari separati. Conferma esplicita sotto il 5% e sotto lo 0% (`RISK_CONFIRMATION_REQUIRED`); rischio e conferma salvati con l'offerta | `gdo-contracts.ts` `bidRisk` |
| P0-09 soluzione B | Avvio automatico con push sul ramo `p0-09-calcolo`; avvio manuale conservato; filtro `principale` | `.github/workflows/p0-09-matrice.yml` |

**Applicazione N9 da ratificare.** La capacità di confezionamento richiesta da N9 ora sottrae le consegne per periodo dei contratti
GDO/PL attivi della stessa famiglia di linee nel distretto. Prima la gara veniva verificata isolatamente, e un'azienda poteva
aggiudicarsi contratti oltre la propria capacità complessiva (abuso richiesto dal collaudo E1). Non è un nuovo coefficiente:
estende all'insieme degli impegni un requisito già approvato.

## 2. Ambiguità isolate (nessuna regola inventata)

1. **Regioni.** Il Balance non ha regioni, quindi Regionale e Nazionale coprono gli stessi distretti con sede del paese. La nota è
   esplicita in UI e API. Serve una mappatura delle regioni o una delibera.
2. **Distributori.** Sono acquisibili da agenti Locale, Regionale e Nazionale, ma il flusso d'ordine dei distributori non è
   normato: oggi non generano ordini. È dichiarato nelle regole del pannello.
3. **A5 per GDO e PL.** Resta la commissione di canale (`packaging.commission` GDO 0,015 / PL 0,03) e si aggiunge quella
   dell'agente. Per l'HoReCa invece la commissione d'agente sostituisce `HoReCa_agent`. **Da confermare.**
4. **Fiere.** Distributori e grossisti sono esclusi: non hanno una conversione base. «GDO premium» non è definito, quindi il
   Salone EVO raggiunge solo l'HoReCa. L'iscrizione vale per la prossima edizione utile.
5. **E1, punteggio di gara.** Il prezzo pesa 0,40 × minP/prezzo. GDO_ref è anche il prezzo massimo ammesso ed equivale a un
   margine dell'8% su C_ref. Una «offerta ordinaria» (margine ≥ 5%) sta quindi fra circa 0,968 e 1 × GDO_ref.
   - Nel collaudo un concorrente al 30% di GDO_ref ha vinto con 87,5 punti contro 59,5.
   - **Incoerenza segnalata**: il punteggio premia illimitatamente il ribasso, mentre il recesso costa il 10% di un residuo già
     basso. Pesi e penali sono rimasti invariati.

## 3. Risultati di agenti e fiere (test `m12-b09`, valori dall'esecuzione finale in `docs/m12-b09/evidenze_integrazione.json`)

**Agente Locale**

- Fisso di 1.000 € addebitato all'assunzione.
- 15 prospect a metà periodo su 30; 30 prospect per periodo, nessuno all'istante di fine.
- Rinnovo automatico con secondo addebito.
- Recesso efficace a fine periodo, senza un terzo addebito.
- Il prospect ripetuto dopo un riavvio non produce nulla.
- Con un ufficio di livello minimo i prospect oltre la capienza sono registrati come `skipped_crm`.

**Rinnovo senza liquidità.** Cessazione con motivo, un solo periodo, nessun saldo negativo.

**Commissione** (agente Nazionale)

- Crediti incassati con commissione = importo × 0,02 (es. 2.697,38 → 53,95), una sola registrazione per credito.
- Aliquota di canale HoReCa 0 sugli stessi crediti.
- Gli ordini dei clienti dell'agente partono con il gruppo «pallet pronto» (regola esistente), completato da una campagna lead
  reale nello stesso distretto.

**Key Account GDO.** Fisso di 15.000 €; gara aperta da un prospect convertito (origine `agent`), nessun cliente duplicato.

**Fiere** (Regionale, tre espositori sullo stesso bacino)

- Stand 4 = 10.000 € (30 prospect), stand 1 = 750 € (10 prospect).
- Nessun prospect prima dell'apertura; tutti all'apertura.
- 70 prospect senza duplicati; origine `fair` tracciata nel CRM.
- Il secondo `FAIR_OPEN` non genera nulla.
- Dopo l'apertura la prossima edizione proposta è quella dell'annata successiva.

## 4. Trasferimenti T1

| Prova | Quantità | Pallet-eq | Andata | Reso | Travaso | Esito |
|---|---|---|---|---|---|---|
| Olio sfuso in IBC fra due sedi del distretto | 1.000 L | 1 | 15,00 € | 15,00 € | 10,00 € | Valore del lotto 3.025 → 3.065 € (costi capitalizzati); IBC sporco in sede d'origine; riconciliazione OK |
| Olive da mensa in 4 fusti fra due sedi del distretto | 600 kg | 1 | 15,00 € | 15,00 € | da registro | Silo di destinazione con TABLE_OLIVES; fusti sporchi rientrati |

**Collaudo IBC**

- In viaggio: lotto riservato, capienza prenotata, contenitore `in_transit`, secondo avvio bloccato, nulla a destinazione prima
  dell'arrivo.
- All'arrivo: lineage registrato.
- Fuori distretto: bloccato, nessuna distanza inventata.

## 5. Prove economiche delle gare (E1)

| Offerta (Nocellara PK07, C_ref 51,25 €, GDO_ref 56,63 €) | Margine su C_ref | Esito |
|---|---|---|
| A GDO_ref | 8,0% | ordinaria, nessuna conferma |
| 0,95 × GDO_ref | 3,2% | offerta speciale, conferma richiesta |
| 0,6 × C_ref | −68% | sottocosto; senza conferma 409, con conferma 201; rischio salvato con l'offerta |

**Scenari mostrati per l'offerta a GDO_ref** (alternativi, mai sommati)

| Scenario | Margine |
|---|---|
| Esecuzione perfetta | 19.397 € |
| Ritardo | 16.678 € |
| Una consegna fallita | 9.111 € |
| Risoluzione | −10.873 € |
| Recesso dopo la prima consegna | −11.460 € |

**Abusi verificati**

1. Azienda ricca che offre sottocosto: ammessa (prezzo libero), perdita certa a suo carico e contabilizzata.
2. Aggiudicazione seguita da recesso: penale del 10% del residuo, mostrata in anteprima.
3. Contratti oltre la capacità: gli impegni attivi sono sottratti (4.800 unità per periodo nel test).
4. Liquidità insufficiente: nessun blocco nuovo introdotto.
5. Manipolazione del prezzo minimo fra account concorrenti: riprodotta e segnalata (§2.5).

## 6. P0-09 — stato del workflow

| Esecuzione | Ramo | Esito |
|---|---|---|
| 49529640656 | `p0-09-calcolo` | **Fallita** al download: connessione a `download.geofabrik.de` non riuscita (curl 7) |
| 49531317678 | `p0-09-calcolo` | Avviata dopo l'aggiunta di 8 ripetizioni. **Alla chiusura della sessione è ancora in corso** al passo «Estratti Geofabrik» (oltre due ore); calcolo, validazione e artifact non ancora eseguiti |

**Nessun artifact prodotto finora. Il calcolo non è dichiarato riuscito.** Nessuna importazione della matrice e nessuna modifica
al Balance.

Comandi esatti:

```
git push origin migration-v3.5.22:p0-09-calcolo          # riavvio automatico (push sul ramo dedicato)
gh run list --repo baldo9678/OliveEmpire --branch p0-09-calcolo --limit 5
gh run view <id> --repo baldo9678/OliveEmpire --log-failed
gh run download <id> --repo baldo9678/OliveEmpire -n P0-09-matrice -D p0-09-out
gh workflow run p0-09-matrice.yml --repo baldo9678/OliveEmpire --ref p0-09-calcolo -f filtro_strade=principale   # avvio manuale
```

Verifiche nel workflow:

- copertura dei 48 distretti tramite gli estratti di Italia, Spagna, Grecia, Linguadoca-Rossiglione, PACA e Monaco, con md5 e
  sha256 annotati;
- collegamenti marittimi tramite i traghetti nel filtro `principale`;
- risorse del runner (`df -h`, `free -g` nel log).

Prodotti attesi: CSV completo 48×48, coordinate geocodificate, risposte grezze, validazione, proposta per il Balance,
fonte/data/hash.

## 7. Decisioni P1

Registro completo in `docs/M12_B09_Registro_Decisioni_P1.md`, con il testo integrale di DEC-106 e DEC-079.

| Classe | Numero |
|---|---|
| Superata | 1 |
| Già normate (verificate) | 8 |
| In parte normate | 2 |
| Da ratificare | 9 |
| Conflitto documentale | 1, più DEC-106 |
| Modifiche economiche effettive | 3, più DEC-063 |

Nessuna approvazione cumulativa.

## 8. Mockup

`docs/m12-b09/indice_mockup.csv`: 100 righe OE con schermata del registro, percorso previsto, percorso del file presente,
affidabilità e nota.

| Stato | Numero |
|---|---|
| File presenti in `references/ux_import/` | 27 |
| Associazioni certe | 18 |
| Associazioni probabili | 4 |
| Duplicati R1 (varianti da scegliere) | 5 |
| Mancanti | 76 |

Nessun file rinominato, nessuna variante R1 scelta, nessun restyling.

## 9. Interfaccia

| Schermata | Novità |
|---|---|
| OE-027 CRM | Sezione «Agenti in servizio (N11-A)»: anteprima, copertura, assunzione, recesso, prospect ed esiti, commissioni. Il piano d'organico M07 resta solo indicativo |
| OE-082 Fiere | Calendario sperimentale, preventivo dello stand con prospect F4, iscrizione e pagamento, iscrizioni e risultati |
| Fusti e IBC | Scheda T1: contenitori pieni, serbatoio o silo di destinazione, preventivo di andata, reso e travaso, avvio, elenco dei trasferimenti. Con una sola sede mostra il requisito della seconda sede |
| GDO | Blocco rischio E1 nell'anteprima e casella di conferma per offerte speciali o sottocosto |

## 10. Test

| Verifica | Esito |
|---|---|
| Suite completa | **126 file, 1011/1011** (`docs/test-evidence/m12-b09/suite.log`) |
| Integrazione `m12-b09` | 10 test |
| Unitari `m12-b09` | 5 |
| Typecheck | OK |
| Web | 24/24 |
| `m00:validate` | 3.5.22.15 OK |
| e2e-b09 (b09_v1, desktop e 390 px) | **18/18**. Senza fixture; nessuna gara aperta dal KA in questo seme, quindi l'anteprima E1 nel browser non è stata esercitata (coperta dai test d'integrazione) |
| Regressioni e2e-b08 e e2e-b07b (b07_v1) | 9/9 e 23/23 |

Test aggiornati:

- `m07-commercial` e `m07-s03`: formula F4;
- `m12-b07b` e `m12-b08`: conferma esplicita delle offerte sotto il 5%;
- `m12-b01`: lista degli scenari.

**Limiti dichiarati**

- Trasferimento T1 nel browser: richiede una seconda sede (livello giocatore), quindi è verificato solo il requisito visibile.
- Assunzione di Direttore grandi clienti: non collaudata.
- Concorrenza fra agenti di aziende diverse sullo stesso cliente: coperta dall'unicità per azienda del CRM, non da un test
  dedicato.

## 11. Istruzioni VPS (da eseguire dal proprietario)

1. `git fetch && git checkout migration-v3.5.22 && git pull`.
2. Backup del DB della sandbox.
3. Applicare la migrazione **0067** (additiva) con la procedura abituale.
4. Riavviare la sandbox. Lo scenario predefinito è `b09_v1`; i mondi esistenti mantengono il proprio scenario e la propria
   istantanea del Balance.
5. Per tornare al comportamento precedente: `SANDBOX_NPC_SCENARIO=b07_v1` e riavvio. Le tabelle 0067 restano inutilizzate.
6. Non eseguire il calcolo P0-09 sulla VPS: gira su GitHub Actions.

Nessun salvataggio cancellato, nessun database di produzione.
