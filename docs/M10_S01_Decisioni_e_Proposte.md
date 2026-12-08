# M10-S01 — Consorzi: decisioni, proposte e consolidamento M09

Data: 2026-12-08 · Base: Master/Balance 3.5.22.11 (nessuna nuova versione: nessuna decisione numerica approvata in questa sessione) · Migrazione 0057 · Roadmap: `docs/Development_Roadmap.md` M10-S01 (OE-009, OE-034, OE-035).

Legenda: **[N]** regola normativa (Master §12, Balance `consortium`); **[A]** approvata dal proprietario; **[P]** proposta o interpretazione da approvare. Nessuna DEC precedente è considerata approvata se non indicato.

## 1. Consolidamento M09

### DEC-182 — livelli IN senza componente fisica [A, con precisazione]
- Approvata dal proprietario (2026-12-08): i benefici IN1–IN3 valgono senza retrofit fisico, nei limiti del Balance e **solo sui macchinari compatibili**.
- Compatibilità implementata: sono compatibili le sole famiglie di `industry.machines` (FR, CR, SC, DN, AF, RI, CO, PT, IM, CF, ST). Silos, inox, contenitori, attrezzature agricole e uffici non ricevono benefici IN (`inCompatibleFamily`, `machineEffectiveInLevel`).
- I livelli dal 4 in poi, che richiedono il retrofit, valgono solo sulla macchina aggiornata, al livello installato e non cumulato. Il comportamento era già questo; ora la compatibilità è esplicita e coperta da test.

### DEC-172 — vendita di sedi con centro di ricerca: esame della proposta [P, non attivata]
La proposta del proprietario è:
- la struttura fisica si trasferisce con l'immobile;
- nessun progetto attivo o sospeso, nessun lavoro in corso;
- le tecnologie restano all'azienda che le ha sviluppate;
- l'acquirente ottiene struttura, capacità e slot, non le tecnologie.

**Compatibilità con il Master:**
- È compatibile con §15, dove il centro è una componente dedicata di una sede di proprietà, e con §11 (cessioni degli asset).
- Le tecnologie (`rd_levels`) sono già per azienda; i benefici completati non richiedono il centro.

**Regole mancanti da approvare prima dell'attivazione:**
1. **Centro già posseduto:** se l'acquirente ha già un centro, il Master non dice se un'azienda può averne due. Proposta: vendita bloccata finché la regola non è decisa.
2. **Valore contabile:** il capex del centro non ammortizzato e il terreno aggiuntivo entrano nel valore della sede ceduta (plus o minusvalenza su 4950/5950).
3. **Gestione dell'annata di cessione:**
   - DEC-166 addebita l'annata intera a chi possiede il centro alla chiusura, senza pro rata. Va confermato.
   - In alternativa serve un pro rata, che oggi non è normato.
4. **Progetti in pausa:** l'abbandono di una ricerca non esiste (DEC-170), quindi un progetto sospeso impedirebbe per sempre la vendita. Serve una regola di abbandono o di chiusura forzata.
5. **Prezzo di partenza in asta:** stabilire se il prezzo minimo include il centro o resta libero (per la sede oggi è scelto dal venditore).
6. **Sede HQ:** le regole di cessione della sede HQ restano quelle attuali e vanno confermate anche quando la sede ha un centro.

Finché le regole non sono approvate, una sede con centro o con lavori in corso resta non cedibile all'asta.

### DEC-177 — XP B2B alla consegna confermata [A, corretta]
- Correzione implementata secondo la decisione approvata (Master §14, «XP a consegna confermata»).
- **Alla partenza:** si rilevano ricavo, credito, commissione e costo del venduto. Si fissano anche ricavo netto e costo esterno della merce partita (`com_b2b_orders.xp_revenue_net_eur`, `xp_ext_cost_eur`).
- **Alla consegna confermata** (`confirmB2BDelivery`, punto di registrazione dell'arrivo): XP aziendale sul VA, idempotente per ordine (`b2b-delivery:<id>`).
- Nessun XP sugli ordini non partiti. Genealogia del valore aggiunto invariata. Nessun XP dal P2P (P0-25 sospeso).
- Le consegne B2B partono solo con P0-09 risolto; oggi il percorso è verificato al punto di registrazione.

### Fido: acqua ed energia [A, nei limiti]
- **Acqua:** agganciata. Il budget d'irrigazione autorizzato considera anche il fido disponibile (`revolvingDrawable`), e ogni addebito di acqua e funzionamento usa il fido per la sola parte scoperta (`coverWithRevolving`, uso `water_energy`).
- **Energia:** nel motore non esiste oggi un costo d'energia distinto. Le lavorazioni industriali hanno un costo di processo composito, capitalizzato nei lotti. Agganciarlo al fido allargherebbe la categoria ammessa, quindi non è agganciato (MIG-DISC-40).
- Saturazione del fido: resta pending, nessuna soglia approvata.

### Management: basi di costo mancanti [P, censimento]

| Ruolo | Base del Master §15 | Dove sta oggi nel ledger | Misurabile? |
|---|---|---|---|
| COO | Lavorazioni, manutenzione, energia (escluso il lavoro separato) | Manutenzione industriale e agricola su 5100; processi industriali capitalizzati in 1200 e poi 5000; energia non distinta | Parziale: manutenzione sì (per origine), processi solo dai registri dei job, energia no |
| CMO | Marketing, agenti, CRM | Nessun costo: campagne, agenti e fiere sono bloccati (MIG-DISC-27/28) | No (base nulla, oggi nessun beneficio applicabile) |
| CHRO | Lavoro | Nessun costo del lavoro separato: il lavoro è incluso nelle tariffe agricole e nei costi di processo | No |
| CEO (sinergia) | Limitata al massimo recuperabile | Dipende dalle basi degli altri ruoli | No, finché le basi non sono misurate |

**Proposta di classificazione** (nessun nuovo coefficiente):
- sottoconti per origine sotto 5100, usando i codici d'origine già esistenti: `5110` manutenzione industriale, `5120` manutenzione agricola, `5130` acqua e funzionamento, `5140` trasporti, `5150` gestione retail;
- il costo di processo industriale si misura dai job, senza riclassificare il magazzino;
- base COO = `5110 + 5120 + processi dei job`;
- CMO e CHRO restano a base nulla finché non esistono costi distinti;
- l'energia diventa misurabile solo con un parametro di quota energetica approvato.

Nessun beneficio senza base misurabile: lo stato attuale (DEC-176) resta.

## 2. Preparazione M10: le otto decisioni (testo integrale da `docs/M10_Preparazione.md` §5)

1. **Scadenze delle commesse** (P0-24): tempo di consegna per tipo di prodotto (fresco, sfuso, confezionato) e stagione, coerente con deperibilità e produzione.
2. **Successione straordinaria** del consiglio (uscita, inattività o vacanza di un consigliere) e mandati per le decisioni straordinarie.
3. **Valore base senza offerta NPC calibrata** (P0-12): rinviare la generazione delle commesse o approvare un riferimento di prezzo.
4. **Logistica della consegna integrale** fra siti di soci in distretti diversi, senza matrice delle distanze: limitare al distretto del consorzio o approvare la matrice.
5. **Criterio di fattibilità** della generazione: quali scorte e capacità contano, come si escludono gli obblighi già presi, se la fattibilità è per consorzio o globale.
6. **Ripartizione del ricavo** fra soci quando il valore conferito differisce dal valore base (qualità superiore, arrotondamenti delle unità logistiche).
7. **Licenze e specialisti:**
   - componente eleggibile per ciascun bonus;
   - interazione con i benefici R&D e manageriali per evitare doppi conteggi (DEC-175/176 lasciano non classificate le basi COO/CMO/CHRO);
   - perimetro di sito e cultivar.
8. **XP consortile e XP aziendale:** conferma che la consegna consortile genera XP aziendale sul solo VA effettivo, con la stessa definizione di DEC-177.

Stato in M10-S01:
- **1, 2, 3, 5:** bloccanti, non implementate. La generazione delle commesse è bloccata con motivo.
- **4:** interpretazione prudente DEC-190, cioè solo siti nel distretto del consorzio. La partenza resta bloccata da P0-09.
- **6:** proposta DEC-191.
- **7:** M10-S02.
- **8:** implementata come proposta. L'XP aziendale va sul VA della quota del socio alla consegna confermata, con la definizione di DEC-177.

## 3. Calibrazioni consortili storiche (evidenza, non normative)
Fonte: `references/calibration/Olive_Empire_Master_v3.5.21.md` §11.
- Commesse pubbliche globali accessibili solo ai consorzi; GDO e private label restano canali privati; aderire è facoltativo.
- Contributi volontari dopo la vittoria, in unità di carico complete per referenza; manifestazioni d'interesse non vincolanti prima della gara.
- Stati del conferimento: dichiarato, riservato, in viaggio, accettato, pagato.
- Esempio: 200 pallet Nocellara 500 g = 96.000 kg. Lo storico prevedeva la liquidazione per contributo accettato, **superata** dalla regola 3.5.22 del tutto o niente.
- «Conservare consorzi distrettuali, max 20 membri, regole cultivar/sedi, costi, specialisti, fondatore + CDA + forum della v3.5.5 salvo nuova approvazione». La 3.5.22 fissa i membri per livello [5…12] e il consiglio a 3.
- «Semplificare governance ordinaria mediante mandati autorizzati, mantenere voti per decisioni straordinarie». La 3.5.22 vieta le votazioni ordinarie e rinvia la successione straordinaria.
- La v3.5.5 non è nel repository; il codice legacy non ha servizi consortili (`Legacy_PROJECT_STATUS.md`: consorzi fuori perimetro).
- Nessuna regola storica numerica su durate delle commesse, mandati o successione: P0-24 resta senza calibrazione storica.

## 4. M10-S01: decisioni d'implementazione [P]

| ID | Decisione | Motivo |
|---|---|---|
| DEC-183 | B2B: ricavo alla partenza, XP alla consegna confermata (`confirmB2BDelivery`), idempotente | Correzione DEC-177 richiesta |
| DEC-184 | Membro operativo compatibile: azienda non NPC, operativa, con almeno un appezzamento o una sede industriale attiva nel distretto. Membri economici reali: gli stessi criteri verificati al momento; chi perde la presenza non conta | §12 «membri operativi compatibili», «minimo membri economici reali» |
| DEC-185 | Costituzione: `creation_eur` su 5850 a carico del fondatore, non conferita al fondo; il fondatore non paga la quota d'ingresso | Nessun trasferimento implicito al fondo |
| DEC-186 | Consiglio: fondatore e primi ammessi per ordine fino a `board_size`. Completato il consiglio, i seggi vacanti restano vacanti finché P0-24 non approva la successione. Un consigliere ammette o respinge da solo (mandato ordinario, nessuna votazione) | §12 nessuna votazione ordinaria; successione da specificare |
| DEC-187 | `change_cooldown_h`: uscita ammessa dopo 168 h dall'ammissione; nuova adesione o costituzione dopo 168 h dall'uscita. Una richiesta pendente conta come adesione | §12 uscita dopo cooldown; niente ingressi e uscite istantanei |
| DEC-188 | Anti-snipe: un'offerta negli ultimi `anti_snipe_min` minuti porta la chiusura a offerta + `anti_snipe_min`; proroga cumulata ≤ `anti_snipe_max_min` | Solo valori del registro |
| DEC-189 | Quote d'ingresso e annuali scelte dal fondatore entro i massimi e immutabili. Quota d'ingresso prenotata alla richiesta (solo liquidità propria, mai il fido) e versata nel fondo all'ammissione. Quota annuale intera alla chiusura d'annata per ogni membro attivo; se la liquidità propria non basta resta arretrata, senza debito contabile, blocca l'uscita ed è saldabile | Il fondo conta solo il denaro effettivo; nessun debito del fondo |
| DEC-190 | Conferimenti solo da siti nel distretto del consorzio. Unità logistiche: pallet interi del formato (confezionato) o un contenitore pieno della capacità richiesta (sfuso). Il fresco non è conferibile (unità non definita) | Decisione 4 pending; P0-09 |
| DEC-191 | Riparto: ricavo netto al centesimo per difetto, quota fondo al centesimo per difetto, resto ai soci per unità conferite (stesso valore contrattuale per unità), centesimi residui per resto più grande | Decisione 6 pending |
| DEC-192 | Contabilità della commessa. Partenza: consumo delle riserve (5000/1200), ricavo 4200 con credito 1100 per la quota del socio. Consegna confermata: incasso (1000/1100), quota fondo, garanzia liberata, XP consortili sul ricavo netto e XP aziendali sul VA. Nessun rientro del fido dagli incassi consortili (non sono tra gli incassi approvati). Garanzia persa: esce dal fondo verso l'acquirente NPC, nessuna scrittura aziendale | Termini di pagamento dell'acquirente pubblico non normati (MIG-DISC-39) |
| DEC-193 | Asta: sconto fino a 4 decimali; prima offerta ≥ passo minimo; rilancio ≥ migliore + passo; nessun rilancio sulla propria offerta in testa. Riserva NPC segreta: aggiudicazione solo se lo sconto vincente la raggiunge, altrimenti nessuna aggiudicazione e garanzia liberata. Riserva mai esposta | §12 riserva segreta, pareggi alla prima offerta |
| DEC-194 | Commessa coperta: partenza bloccata da P0-09; alla scadenza senza partenza la commessa fallisce come prevede il Master (nessuna partenza parziale) | §12 tutto o niente; P0-09 |
| DEC-195 | Commesse `test_fixture` solo per test e prove isolate: nessuna rotta API, contrassegno «Commessa di prova» nell'interfaccia | Generazione bloccata |
| DEC-196 | Conto 5850 «Quote e contributi consortili»: costo operativo (conto economico) e uscita operativa (rendiconto); escluso dalla metrica CFO esistente | Classificazione contabile |

## 5. P0-24 — proposta numerica completa [P]

Conversioni (Balance `clock`): 1 annata = 168 h reali = 365 giorni simulati, quindi 1 giorno simulato = 0,46 h reali (27,6 min) e 1 mese simulato = 14 h reali. Ogni durata è espressa in **ore reali**, con l'equivalente simulato fra parentesi; la conversione avviene una sola volta, nello scheduler.

| Elemento | Proposta | Equivalente | Note |
|---|---|---|---|
| Pubblicazione | ogni `publication_cadence_h` = 12 h (registro) | 26 giorni sim | invariato |
| Asta | `order_auction_h` = 12 h + anti-snipe ≤ 20 min (registro) | — | invariato |
| Finestra d'adesione | nessuna finestra separata: si conferisce dall'aggiudicazione alla scadenza di conferimento | — | storico: niente impegni prima della vittoria |
| Scadenza di consegna, fresco | 12 h dall'aggiudicazione, solo se cade dentro la finestra di raccolta | 26 giorni sim | perdita di Q del fresco 0,01/h reale |
| Scadenza di consegna, sfuso (fusti, IBC) | 48 h | 3,4 mesi sim | tempo per molitura o travaso |
| Scadenza di consegna, confezionato | 72 h | 5,1 mesi sim | tempo per confezionamento e pallet |
| Vincolo di conservazione | scadenza ≤ vita residua minima dei lotti compatibili (olio confezionato 18 mesi = 252 h; mensa 16–24 mesi) | — | nessun impegno non verificabile |
| Termine di conferimento | scadenza − tempo di trasporto della tratta (P0-09) − 1 h | — | senza P0-09 coincide con la scadenza |
| Obblighi oltre la chiusura d'annata | ammessi: riserve e garanzie persistono (già implementato) | — | §17: vacanza vietata con obblighi vincolanti |
| Mandato del consiglio | senza scadenza: il seggio dura finché il consigliere è membro attivo e non inattivo | — | nessuna votazione ordinaria |
| Successione (uscita, inattività, vacanza) | **A (consigliata):** il seggio vacante va al membro attivo non consigliere ammesso da più tempo, 24 h dopo la vacanza (evento offline). **B:** voto straordinario dei membri entro 48 h, a maggioranza semplice; in mancanza, regola A | 52 / 104 giorni sim | A è deterministica e non manipolabile con voti |
| Inattività del consigliere | perde il seggio dopo 72 h senza accesso valido (0,43 annate) | 157 giorni sim | molto sotto `account.inactive_days` (90 giorni): serve solo alle aste |
| Vacanza di un consigliere | l'attivazione libera il seggio (successione A o B); la vacanza resta vietata con conferimenti vincolanti | — | §17 |
| Votazioni | solo la successione B, se scelta; nessun'altra votazione | — | §12 |
| Consorzio inattivo | sotto il minimo dei membri reali: nessuna offerta; le commesse già aggiudicate proseguono fino a scadenza | — | già implementato |
| Elaborazione offline | eventi dello scheduler idempotenti: chiusura d'asta, scadenza, successione (nuovo `CONS_BOARD_SUCCESSION`), quote alla chiusura d'annata | — | già implementati tranne la successione |

Nessun evento dipendente da queste scadenze è attivo: la generazione resta bloccata e la successione non è implementata.

## 6. Economia consortile: verifica

| Tema | Regola applicata | Fonte |
|---|---|---|
| Proprietà delle merci conferite | Restano del socio, riservate nel suo sito fino alla partenza; nessun deposito consortile | [N] §12 |
| Trasferimento del rischio | Fino alla partenza rischio del socio (deperimento e Q del lotto); alla partenza la merce esce dal magazzino del socio | [P] DEC-192 |
| Prezzo della commessa | `Vbase` dal prezzo corrente NPC: **non determinabile** (P0-12), nessun prezzo inventato | [N] + P0-12 |
| Ripartizione delle quantità | Volontaria, in unità intere, mai oltre il fabbisogno (blocco in concorrenza) | [N] + DEC-190 |
| Ripartizione dei ricavi | `Vbase × (1 − sconto)`, `treasury_share` al fondo, resto pro rata | [N] + DEC-191 |
| Commissioni e costi consortili | Costituzione e quote (5850); nessuna commissione sul ricavo oltre `treasury_share` | [N] + DEC-185/189 |
| Trasporti | Partenza bloccata da P0-09; nessuna tratta inventata | P0-09 |
| Inadempimenti | Fallimento: riserve liberate, garanzia persa, zero ricavi e XP, nessuna penale individuale, storico di affidabilità | [N] |
| Crediti verso clienti | Quota del socio a credito 1100 dalla partenza all'incasso alla consegna confermata | [P] DEC-192, MIG-DISC-39 |
| Valore aggiunto e progressione | XP consortili sul ricavo netto effettivo; XP aziendale solo sul VA della quota del socio, una volta | [N] + DEC-177 |

**Nessuna duplicazione:**
- **Merce:** la massa che esce è esattamente quella conferita (test).
- **Ricavi:** quote dei soci + quota fondo = ricavo netto, al centesimo (test).
- **Liquidità:** il fondo è separato dal ledger aziendale ed è la somma dei suoi movimenti (test).
- **Patrimonio:** le quote sono costi del socio e il fondo non entra nel PN aziendale.
- **XP:** un evento per socio e commessa, nessun XP alla partenza né al fallimento (test).
- Niente commesse infinite né vendite garantite: le commesse nascono solo dalla generazione, oggi bloccata, e la riserva segreta può rifiutare l'aggiudicazione.

## 7. Integrità multiplayer

| Rischio | Presidio attuale | Lacuna |
|---|---|---|
| Manipolazione delle commesse | Commesse solo dal server (nessuna rotta di creazione), riserva segreta, offerte irrevocabili, anti-snipe con tetto | Generazione bloccata: fattibilità (decisione 5) da definire |
| Trasferimenti artificiali di ricchezza | Fondo senza prelievi né distribuzioni; quote del ricavo solo per merce realmente conferita e partita; quote e costituzione sono costi | Collusione fra consorzi sullo sconto: nessuna regola nel Master (nessun limite aggiunto) |
| Doppia contabilizzazione del VA | XP aziendale sul VA della sola quota del socio; XP consortile separato e non aziendale | — |
| Duplicazione delle merci | Riserve con vincoli DB (riservato ≤ giacenza), una riserva per conferimento, consumo idempotente | — |
| Conflitti di interesse | Il consigliere che ammette non può ammettere sé stesso (la richiesta è di un'altra azienda); log trasparente | Nessuna regola su consiglieri e concorrenti (Master silente) |
| Appropriazione delle risorse comuni | Il fondo vincola solo garanzie; nessun acquisto collettivo né prelievo | — |
| Manipolazione delle votazioni | Nessuna votazione | Da rivedere se P0-24 sceglie la successione B |
| Aggiramento dei limiti aziendali | Una sola adesione (indice unico), cooldown, membri reali verificati al momento; fido non usabile per quote | Multi-account: solo i presidi generali (§17 storico), nessun limite nuovo |

P0-25 resta sospeso: nessun XP dal P2P; i conferimenti consortili non sono P2P.

## 8. Nuove discrepanze
- **MIG-DISC-37:** le viste condivise di Navigation (`consortium.soci`, `consortium.fondo`, `consortium.commesse`) hanno un percorso, ma l'adapter instrada solo le schermate OE. Sono presentate come sezioni di OE-009 e le tab restano bloccate con motivo.
- **MIG-DISC-38:** unità logistica del fresco per le commesse consortili non definita (fresco non conferibile).
- **MIG-DISC-39:** termini di pagamento dell'acquirente pubblico delle commesse non definiti (proposta DEC-192: incasso alla consegna confermata).
- **MIG-DISC-40:** nessun costo d'energia distinto nel motore: il fido «acqua ed energia» copre solo acqua e funzionamento dell'irrigazione.
- **MIG-DISC-41:** basi di costo COO, CMO e CHRO non misurabili con il ledger attuale (censimento al §1).
