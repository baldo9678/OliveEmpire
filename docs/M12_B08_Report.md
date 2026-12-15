# M12-B08 — Agenti e fiere, P0-09, collaudo multiplayer ed economico, audit M13

Ramo `migration-v3.5.22`, commit di codice `445818d`. Baseline c0c9b4a / c0ee639 (M12-B07-B). Balance **3.5.22.15**. Nessuna migrazione SQL nuova (resta la 0066).
Autorizzazione del proprietario del 2026-12-15. Il «prompt completo M12-B08» citato nell’autorizzazione non è arrivato in questa sessione. Ho seguito il perimetro elencato nel messaggio (punti 1–5) e la proposta B08 del report B07-B.

## 1. Deliberazioni attuate

| Punto | Attuazione | Evidenza |
|---|---|---|
| 1. CA | Nessuna modifica: il codice usa già i valori del Balance (Cerignola 3,9525 · Hojiblanca 2,783 · Manzanilla 2,8106 €/kg). L’Opzione I non è stata applicata e l’autorizzazione è revocata. Divieto di vendita del semilavorato prima della sterilizzazione invariato | `docs/M12_B07B_Cref.csv` (172/172) |
| 2. Reputazione senza qualità misurabile | Senza merce consegnata nell’annata la qualità è esclusa (indicatore `null`, `qualityExcluded`). Gli altri pesi sono rinormalizzati: 40/75, 20/75, 10/75, 5/75. La soddisfazione non sostituisce più la qualità. Senza ordini valutabili non nasce nessuna riga di reputazione | `m12-b07b-commerciale` (azienda C, solo fallimenti); pannello Commesse: «esclusa (nessuna merce consegnata)» |
| 3. Penale di recesso | Nuova chiave `commercial.gdo_withdrawal_penalty` = 0,10, Balance **3.5.22.15**; `b2b_failure_penalty` invariata. Nei mondi con snapshot precedente il recesso è bloccato con motivo; nessun ripiego su un’altra chiave | `m00-balance-version` (archivio 3.5.22.14 immutabile, differenza = una chiave); recesso al 10% in `m12-b07b-commerciale` |

Release archiviate in `docs/balance-history`: Balance 3.5.22.14 (`f7db45ab`) e Master 3.5.22.14 (`c79a241d`). Master: intestazione portata a 3.5.22.15 e una nota di revisione. Nessun’altra regola è cambiata (`docs/m12-b08/diff_master_balance.txt`).

## 2. Agenti e fiere (N11)

**Già normato e attivo:**
- anteprima dell’organico degli agenti: costo fisso, prospect, conversione attesa, capienza CRM (OE-027);
- preventivo di fiera e stand: costo, intervallo dei prospect, conversione relativa (OE-082).

**Non attivabile senza nuove regole.** Le tabelle del Balance non dicono:
- quali clienti raggiunge ogni tipo di agente;
- con che cadenza arrivano i prospect;
- come si addebita il costo fisso e a quali ordini si applica la commissione;
- durata del contratto e recesso;
- calendario e sede delle fiere;
- come lo stand si traduce in prospect;
- come si ripartiscono i prospect fra espositori.

Le ho isolate come **N11-A (A1–A7)** e **N11-F (F1–F6)** in `docs/M12_B08_Decisioni.md`, con alternative e raccomandazioni che non richiedono numeri nuovi.

Nel codice i blocchi «acquisizione non implementata» erano superati: l’acquisizione ora esiste con campagne lead e privati. Li ho sostituiti con motivi veritieri: assunzione bloccata da N11-A, partecipazione bloccata da N11-F. Nessuna spesa senza effetti.

## 3. Pacchetto geografico P0-09

Metodo già approvato (M12-B05-A, decisione 15): OSRM, minor tempo, mare equiparato ai km stradali, diagonale in prima fascia, tolleranza 10%.

**Novità:**
- `.github/workflows/p0-09-matrice.yml`: calcolo su un runner GitHub, **fuori dalla VPS di gioco e senza installare nulla sul tuo PC**. Si avvia da Actions → «P0-09 matrice distanze» → Run workflow.
  - Scarica estratti Geofabrik datati, non l’intera Europa: Italia, Spagna, Grecia, Languedoc-Roussillon, PACA, Monaco. Ne annota data e SHA-256.
  - Filtra la rete (strade fino alla terziaria e traghetti) per restare nella memoria del runner. L’opzione `completo` richiede un runner più grande.
  - Esegue OSRM v5.27.1, geocodifica le 48 località con Nominatim e calcola le 2.304 righe.
  - Valida con tolleranza 10% e produce la proposta per il Balance come artefatto scaricabile.
- `scripts/m12/p0-09-to-balance.py`: dal CSV validato alla proposta di valore per `logistics.distance_matrix_km`. Rifiuta file incompleti e non scrive nel Balance.
- **Prova di prontezza** (`m12-b06`): con un preventivo di trasporto disponibile (stub dichiarato, solo test) il trasferimento fra sedi di distretti diversi passa dalla stessa via, con tempo e costo del preventivo. Non ci sono blocchi codificati da rimuovere dopo l’approvazione della matrice.
- Da questo ambiente Nominatim e OSRM restano irraggiungibili (proxy). **Nessuna distanza calcolata né inventata.**

**Da fare da parte tua:**
1. Avviare il workflow.
2. Validare le 48 coordinate prodotte.
3. Approvare la proposta. Seguirà una release 3.5.22.16 del Balance.

## 4. Trasferimenti e contenitori

- **Confezionati fra sedi:** stesso distretto attivo; fra distretti pronti con la matrice (§3).
- **Reso dei contenitori con trasporto a carico del proprietario:** usa già il preventivo di trasporto, quindi si sblocca con la matrice.
- **Sfuso e semilavorati fra sedi proprie:** manca una regola sui contenitori propri e sul loro rientro. Decisione **T1** (raccomandata: contenitori a rendere propri, nessun parametro nuovo).

## 5. Collaudo multiplayer

`tests/integration/m12-b08-multiplayer.test.ts` (4 test, sandbox `b07_v1`), evidenze in `docs/m12-b08/evidenze_multiplayer.json`.

| Scenario | Esito |
|---|---|
| Tre aziende, stesso bacino HoReCa, campagne e accettazioni simultanee | 25, 33 e 28 offerte; 8 clienti serviti da più aziende; **conservazione della domanda** (consumato + residuo = fabbisogno) su 147 righe cliente×annata; nessun residuo negativo |
| Gara GDO con due aziende ammissibili e offerte concorrenti | Offerta ripetuta = sostituzione, non duplicato; punteggi ricalcolati dai componenti; vince B (92,24 contro 91,50: prezzo più alto ma reputazione 80 contro 70); un solo contratto; una sola gara aperta per cliente (vincolo unico) |
| Due centri vendita con e-commerce sullo stesso bacino privati | Quote 70/30 rispettate per azienda; persone acquisite mai oltre la popolazione; conservazione per cliente |
| Tetti NPC e lotti | Nessun tetto superato; nessuna quantità o riserva negativa |

Correzione emersa: il componente prezzo del punteggio poteva valere 100,00000000000001 per arrotondamento. Ora è limitato a 100, e lo stesso vale per la qualità.

## 6. Collaudo economico GDO e private label

`scripts/m12/b08-economia-gdo.ts` → `docs/m12-b08/economia_gdo_pl.csv`:
- 912 contratti, cioè referenza × taglia del cliente: 396 GDO e 516 PL;
- 3 prezzi: GDO_ref, 0,95 e 0,90;
- 5 scenari: esecuzione perfetta, ritardo, un fallimento, risoluzione, recesso.

| Prezzo | Perfetta | Ritardo > 24 h | 1 fallita | Risoluzione | Recesso |
|---|---|---|---|---|---|
| GDO_ref | utile | utile | utile | perdita (tutti) | perdita (tutti) |
| 0,95 × | utile | GDO utile, PL perdita | perdita (tutti) | perdita | perdita |
| 0,90 × | **perdita (tutti)** | perdita | perdita | perdita | perdita |

**Lettura.** GDO_ref coincide quasi sempre con il floor, cioè C_ref più commissione e margine obiettivo. Il punteggio di gara premia il prezzo più basso (peso 0,40), quindi la concorrenza spinge le offerte sotto il costo.

Decisione **E1** in `docs/M12_B08_Decisioni.md` (raccomandata: prezzo minimo ammissibile = floor). Non ho modificato nulla.

Economia per canale B07-B confermata (`docs/m12-b07b/economia_canali.csv`): nessuna referenza in perdita unitaria a prezzo di riferimento.

## 7. Audit verso la M13

Documento: `docs/M12_B08_Audit_M13.md`.
- **Gate di lancio:** la lista dei 26 punti della roadmap è ferma alla 3.5.22; ne restano aperti 7. Il Balance ha 8 parametri sospesi in tutto: clima reale, distanze, prezzi di retrofit diversi da IN, offerta NPC multiplayer, minimi per SKU, validità dei preventivi, antiabuso P2P, liquidazione.
- **Test obbligatori §18:** mancano il **test integrato su 260 annate** con le strategie del Master e i test di carico multiplayer.
- **Proposta M13:**
  1. simulazione su 260 annate fuori dalla VPS;
  2. chiusura dei parametri sospesi nell’ordine P0-09 → P0-12 → P0-01;
  3. delibere N11, T1, E1;
  4. audit visivo per gruppi;
  5. procedure di lancio.

## 8. Schermate grafiche e asset

- In `references/ux_import` ci sono **27 file senza codice OE**. Li ho mappati per titolo in `docs/m12-b08/mockup_mappatura.csv`: 24 schermate coperte, **76 mancanti** (`mockup_mancanti.txt`). Le mappature dubbie sono segnate «probabile».
- Varianti duplicate: OE-058 (2 file) e OE-024 (3 file); una delle tre porta nel nome un marchio reale. Scelte tue (R1). Nessun file rinominato.
- Audit visivo di OE-029 (centro vendita) contro la schermata implementata: i contenuti coincidono. Differenze: posizione della scheda dei canali, illustrazioni, precisione dei prezzi. Le altre restano `non_auditata`. Ho aperto 2 immagini, nel limite del CLAUDE.md.

**Backlog UX consolidato** (`docs/M12_B08_Backlog_UX.md`): 12 voci.

Fatte in questa milestone:
- UX-B08-03: offerta di gara con scelta della referenza da un elenco filtrato per canale e categoria, al posto del testo libero;
- UX-B08-04: banner DEC-251 non più «da approvare»;
- UX-B08-05: qualità esclusa visibile;
- UX-B08-06: motivi N11.

Aperte: 8, tra cui UX-B07-01 (assistente industriale). Nessun restyling generalizzato.

## 9. Decisioni pregresse

`docs/M12_B08_Classificazione_Decisioni.csv` (script `scripts/m12/b08-classifica-dec.py`): 167 decisioni aperte. **Nessuna è stata approvata.**

| Categoria | N. |
|---|---:|
| Superata, chiusura proposta (DEC-040, DEC-105) | 2 |
| Liquidazione, resta bloccata (DEC-241, DEC-153) | 2 |
| Dipende da P0-09 | 8 |
| Dipende da N11 | 3 |
| Dipende da P0-12 multiplayer | 2 |
| Parzialmente superata, testo da aggiornare (DEC-052, DEC-061, DEC-125) | 3 |
| Tecnica, ratifica singola a basso rischio | 32 |
| Applicazione di regola approvata, verifica di conformità | 31 |
| Economica, decisione del proprietario | 44 |
| Gameplay, decisione del proprietario | 40 |

## 10. Test (distinti per livello)

| Livello | Risultato |
|---|---|
| Backend integrazione + unit, suite completa | **124 file, 996/996** (`docs/test-evidence/m12-b08/suite.log`) |
| Unit | 435/435 |
| Web (vitest) | 24/24; typecheck backend e web OK; `m00:validate` 3.5.22.15 OK |
| Nuovi test d’integrazione | `m12-b08-multiplayer` 4/4; prontezza P0-09 in `m12-b06`; reputazione senza qualità in `m12-b07b-commerciale`; archivio 3.5.22.14 in `m00-balance-version` |
| Browser | `e2e-b08` **9/9** (Balance 3.5.22.15, agenti N11-A, fiere N11-F, offerta GDO da elenco, mobile); `e2e-b07b` 23/23 (`b07_v1`); regressioni `b05_v1`: e2e-b06 17/17, e2e-b05b 18/18 |
| e2e-commercial-s02 (M07) | Le 10 verifiche OE-027 passano, compresa quella aggiornata al motivo N11-A. Le verifiche successive falliscono alla fixture `scripts/m04/e2e-fixture-pipeline.ts`, che non è compatibile con il database della sandbox: problema preesistente, non legato a B08 |

**Test resi più robusti.** `m12-b05b` falliva a intermittenza, perché le commesse estratte dipendono dall’id casuale dell’azienda: un gruppo «pallet pronto» può restare in attesa se la scorta non copre tutte le commesse. Ora il test accetta l’attesa ma richiede almeno una consegna e nessuna partenza senza arrivo. Il primo giro della suite completa è conservato in `docs/test-evidence/m12-b08/suite-1-b05b-intermittente.log` (995/996).

## 11. Matrice delle 418 funzioni

`docs/M12_B08_Matrice_Funzionale.csv`; la versione B07-B è conservata. Righe aggiornate: FC-0072, FC-0199, FC-0372, FC-0396.

| Stato | Conteggio |
|---|---|
| Backend sì | 308 |
| Frontend sì | 272 |
| Bloccate da decisione | 60 |
| Non implementate | 57 |

## 12. Commit e aggiornamento della VPS

Commit: vedi `Implementation_Status.md`.

**Procedura** (a cura del proprietario; nessun intervento mio sulla VPS):
1. Backup del database della sandbox (`pg_dump`). Nessuna cancellazione di salvataggi.
2. `git fetch && git checkout migration-v3.5.22 && git pull`.
3. `pnpm install --frozen-lockfile`.
4. `pnpm db:migrate`: **nessuna migrazione nuova** in B08. Se non l’hai ancora fatto, applica la 0066 di B07-B.
5. `pnpm --filter @olive/web build` e riavvio del servizio della sandbox.

**Effetti:**
- I mondi esistenti restano sul proprio snapshot (3.5.22.14). Lì il **recesso GDO/PL è bloccato**, perché la chiave nuova non c’è: nessun ripiego.
- I mondi creati dopo l’aggiornamento usano la 3.5.22.15.
- Se ti serve il recesso nel mondo sandbox attuale, crea una nuova partita dal pannello della sandbox («Nuova partita»). Non serve cancellare quella esistente.

**P0-09:**
- Il workflow non tocca la VPS. Si avvia dalla scheda Actions del repository su GitHub.
- Se il push del file `.github/workflows/p0-09-matrice.yml` viene rifiutato per i permessi sui workflow, il file è anche in `docs/m12-b08/p0-09-matrice.yml`: si copia in `.github/workflows/` dall’interfaccia web di GitHub.

## 13. Decisioni residue (riepilogo)

Dettaglio in `docs/M12_B08_Decisioni.md`:
- **N11-A** agenti, A1–A7;
- **N11-F** fiere, F1–F6;
- **T1** trasferimenti di sfuso;
- **E1** prezzo minimo nelle gare;
- **R1** varianti dei mockup;
- P0-09: avvio del workflow, validazione delle località, approvazione della matrice.
