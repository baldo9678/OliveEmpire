# M10-S02 — Scadenze, governo, donazioni, licenze e saturazione del fido: decisioni e proposte

Data: 2026-12-08 · Base: commit `36b5bfd` · Master/Balance **3.5.22.12** (3.5.22.11 archiviata) · Migrazione 0058 · Roadmap: M10-S02 (OE-036, OE-093, OE-094).

Legenda: **[N]** normativa; **[A]** approvata dal proprietario (2026-12-08); **[P]** proposta o interpretazione da approvare. Nessuna DEC precedente è considerata approvata se non indicato.

Nota di perimetro: il prompt M10-S02 citato nell'approvazione non è presente nella sessione. Ho seguito la roadmap ufficiale (OE-036, OE-093, OE-094) con i vincoli già in vigore e le decisioni del 2026-12-08.

## 1. Decisioni recepite in 3.5.22.12 [A]

| Tema | Valore | Dove |
|---|---|---|
| Scadenze P0-24 | fresco 12 h, sfuso 48 h, confezionato 72 h reali dall'aggiudicazione, nessuna compressione | `consortium.contract_deadline_rules`, Master §12 |
| Mandato dei consiglieri | indeterminato | `consortium.board_mandate` |
| Inattività del consigliere | 168 h reali | `consortium.board_inactivity_h` |
| Successione | solo votazione straordinaria entro 48 h, mai per anzianità | `consortium.succession_vote_h`; regole pending `consortium.succession_vote_rules` |
| Saturazione del fido | 80% del concesso; persistenza 2 annate (blocco aumenti) e 4 (piano) già normative | `finance.revolving_saturation_threshold`; termini del piano pending `finance.revolving_saturation_plan_terms` |

Pending: 9. Chiusi `consortium.contract_deadline_rules` e `finance.revolving_saturation_threshold`; aperti `consortium.succession_vote_rules` e `finance.revolving_saturation_plan_terms`. Nessun altro coefficiente cambiato.

## 2. Fonti normative verificate

**Votazione straordinaria**
- Master §12 dice solo «nessuna votazione ordinaria; successione straordinaria da specificare prima del pubblico».
- La v3.5.21 (calibrazione) dice «mantenere voti per decisioni straordinarie», senza alcun numero.
- Non esiste nessuna regola su elettorato, quorum, maggioranza o parità. Per questo le regole del §4 sono una **proposta** e la votazione **non è attivata**.

**Saturazione del fido** (Master §13): «Revisione annua senza azzeramento forzato; saturazione persistente blocca aumento e innesca piano secondo soglie». Le soglie temporali sono `saturated_block_increase_annate` = 2 e `saturated_plan_annate` = 4. Mancano:
- il momento della misura;
- che cosa interrompe la persistenza;
- i termini del piano (durata, tasso, conversione, effetto sugli utilizzi).

Ho adottato la lettura più vicina al testo (§5, da confermare). Non ho introdotto regole temporali nuove: si conta in revisioni annuali. I termini del piano restano pending.

## 3. Decisioni d'implementazione [P]

| ID | Decisione | Motivo |
|---|---|---|
| DEC-197 | La scadenza decorre dall'istante di chiusura dell'asta (aggiudicazione), anche se l'evento è elaborato in ritardo. Alla pubblicazione si fissa una scadenza provvisoria, ricalcolata all'aggiudicazione | P0-24 «dall'aggiudicazione»; offline deterministico |
| DEC-198 | Conferimento ammesso solo se alla scadenza il lotto non è scaduto e ha Q ≥ minimo. Il tempo di trasporto si aggiungerà con P0-09 (oggi la partenza è bloccata). Il fresco resta non conferibile (unità logistica, MIG-DISC-38); la finestra di raccolta delle commesse di fresco vale alla generazione, oggi bloccata | P0-24, Master §12 «nessun impegno non verificabile» |
| DEC-199 | Attività del consigliere = richiesta API autenticata di un utente dell'azienda, registrata al più ogni 5 minuti sull'orologio del server. Base della decadenza = la più recente fra ultimo accesso e inizio del seggio | «Inattività da ultimo accesso valido» (§17) |
| DEC-200 | Decadenza con evento offline per seggio, ripianificato sull'ultima attività. Uscita o decadenza a consiglio completo = seggio vacante. Durante la costituzione le ammissioni completano il consiglio iniziale (DEC-186), che non è successione | Nessuna successione per anzianità |
| DEC-201 | Il seggio vacante resta vacante, con motivo, finché le regole di voto non sono approvate. Dopo un esito senza eletto, una nuova votazione si apre su richiesta di un membro attivo | Votazione non attivabile senza regole |
| DEC-202 | Un cambio di consiglio non tocca offerte, garanzie, commesse o conferimenti: sono del consorzio e dei soci | Istruzione del proprietario |
| DEC-204 | Donazione dalla sola liquidità propria libera (mai fido né somme prenotate), su 5850 con causale «donation». XP consortili `xp_per_donation_eur` senza tetto; livello mai in discesa; nessun XP aziendale né prelievo | Master §12–§13 |
| DEC-205 | Saturazione misurata a ogni revisione annuale del fido sul concesso in vigore nell'annata (prima dell'adeguamento della revisione). È satura se utilizzato / concesso ≥ 0,80 (l'80% esatto è saturo). Persistenza = revisioni sature consecutive; una revisione sotto soglia la azzera | §13 «revisione annua», «persistente» |
| DEC-206 | A 2 revisioni consecutive: aumenti del concesso bloccati (gli utilizzi restano). A 4: «piano richiesto» registrato e mostrato, ma nessun piano creato e nessun altro effetto finché i termini non sono approvati | Non trasformare la soglia in blocco immediato; termini pending |
| DEC-207 | Variazioni del concesso: un aumento ammesso cambia la base della misura successiva. Una riduzione del cap alla revisione si applica dopo la misura, senza rimborso anticipato. Con insolvenza o piano attivo gli utilizzi sono già bloccati, il conteggio prosegue e non si crea un secondo piano | §13 |
| DEC-208 | Rientro automatico anche dagli incassi consortili alla consegna confermata: minore fra utilizzato, quota incassata e liquidità libera, senza toccare le somme prenotate | §13 «ogni incasso»; istruzione del proprietario |
| DEC-209 | OE-036 di sola consultazione (slot, basi, moltiplicatori, durate, prezzi di partenza); aste non attive. OE-094 incorporata nella pagina della commessa (OE-035) | Decisione M10 n. 7 non approvata; P0-12 |
| DEC-210 | Con P0-24 chiuso, la generazione delle commesse resta bloccata da P0-12, dal criterio di fattibilità (decisione M10 n. 5) e da P0-09 | Nessuna generazione non verificabile |

## 4. Proposta di regole per la votazione straordinaria (DEC-203) — da approvare prima dell'attivazione

| Regola | Proposta (opzione A) | Alternative |
|---|---|---|
| Elettorato attivo | Aziende membri attivi all'apertura e ancora attive al momento del voto, un voto per azienda | Solo membri con almeno un'annata di anzianità |
| Candidature | Autocandidatura dei membri attivi non consiglieri presenti nell'elettorato, nelle prime 24 h | Candidatura d'ufficio di tutti i non consiglieri |
| Unicità e segretezza | Un voto per elettore e votazione, non modificabile; il log registra il voto ma non il candidato | Voto palese nel log |
| Fasi | Candidature 0–24 h, voto 24–48 h, chiusura offline a 48 h | Voto aperto per tutte le 48 h |
| Quorum | Votanti ≥ 50% dell'elettorato, arrotondato per eccesso | 1/3 dell'elettorato |
| Maggioranza | Relativa | Assoluta dei votanti, con ballottaggio di 24 h |
| Parità | Candidatura più antica | Ballottaggio di 24 h fra i primi; sorteggio deterministico con il seed del mondo |
| Nessun candidato o quorum mancato | Seggio vacante; nuova votazione su richiesta di un membro | Riapertura automatica, una sola volta |
| Decorrenza | Mandato dalla chiusura; controllo d'inattività da quell'istante | — |
| Seggi vacanti contemporanei | Una votazione per seggio; chi è eletto in una votazione, alla chiusura delle altre (in ordine di chiusura) non è più candidabile | Votazione unica a più seggi |
| Elaborazione offline | Evento di chiusura idempotente | — |

L'implementazione è completa e testata con queste regole passate esplicitamente come fixture di test (`requestElection(..., rulesOverride)`). In produzione apertura, candidature e voto restano non attivabili finché `consortium.succession_vote_rules` è pending.

## 5. Saturazione del fido: risposte ai punti di verifica

| Punto | Fonte | Applicato |
|---|---|---|
| Misura della persistenza | Master §13 «revisione annua» | Revisioni annuali consecutive (DEC-205) |
| Decorrenza | Non normata | Dalla prima revisione satura |
| Utilizzo sotto l'80% | Non normato («persistente») | Persistenza azzerata alla revisione successiva sotto soglia; blocco aumenti tolto |
| Variazioni del concesso | Non normate | DEC-207 |
| Riduzione del cap bancario | §13 «senza rimborso anticipato» | Misura prima dell'adeguamento; poi adeguamento invariato |
| Insolvenza e piani attivi | §13 «niente nuovo credito» | Utilizzi già bloccati; conteggio prosegue; nessun secondo piano |
| Termini del piano | **Mancanti** | Pending `finance.revolving_saturation_plan_terms` |

## 6. Stato delle decisioni precedenti
- **M09:** DEC-163…171 e DEC-172…181 restano da approvare. DEC-182 è approvata. DEC-177 è corretta, con il testo aggiornato da approvare.
- **M10-S01:** DEC-183…196 da approvare.
- **Decisioni M10 (preparazione):**
  - 1 (scadenze) e 2 (successione) approvate in parte: le regole di voto mancano;
  - 3, 4, 5, 6, 7 e 8 aperte.

## 7. Nuove discrepanze
- **MIG-DISC-42:** le commesse di fresco valgono «solo nella finestra di raccolta», ma la finestra varia per appezzamento e fenologia; serve una definizione per la generazione, oggi bloccata.
- **MIG-DISC-43:** termini del piano di rientro da saturazione del fido mancanti; resta pending.
