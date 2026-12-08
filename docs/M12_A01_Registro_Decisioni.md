# M12-A01 — Registro delle decisioni aperte

Data 2026-12-08. Base: commit 357889c, Master/Balance 3.5.22.14. Analisi delle **167 decisioni DEC aperte** elencate in `docs/M12_Preparazione.md` (fonte: `docs/Implementation_Status.md`, registro decisioni) con le fonti di dettaglio `docs/M0x_*Decisioni*.md`. Nessuna decisione è considerata approvata perché implementata o coperta da test: la colonna «Comportamento attuale» descrive il codice, non un'approvazione. Nessuna modifica a Master, Balance o coefficienti.

Classi: **A** scelta tecnica e implementativa; **B** applicazione diretta di una regola normativa già approvata; **C** decisione economica (costi, ricavi, rischi, patrimonio, bilanciamento); **D** decisione di gameplay (possibilità operative). **S** = superata o obsoleta: si propone la chiusura.

## 1. Sintesi

| Classe | Numero |
|---|---:|
| A — tecnica/implementativa | 34 |
| B — applicazione diretta di regola approvata | 35 |
| C — economica | 50 |
| D — gameplay | 46 |
| Superata/obsoleta (proposta di chiusura) | 2 |
| Totale | 167 |

## 2. Gruppi per l'approvazione cumulativa

Per ogni gruppo: le decisioni proposte per l'approvazione in blocco e quelle da trattare singolarmente (scelta del proprietario, rinvio o verifica di conformità).

| Gruppo | Tema | Decisioni | Approvazione cumulativa proposta | Da trattare singolarmente | Chiusura proposta (superate) |
|---|---|---:|---|---|---|
| G01 | Infrastruttura, sicurezza, ambienti e fixture | 16 | DEC-001, DEC-007, DEC-009, DEC-010, DEC-013, DEC-016, DEC-018, DEC-082, DEC-117, DEC-160, DEC-161, DEC-162, DEC-195, DEC-212, DEC-225, DEC-238 | — | — |
| G02 | Contabilità: piano dei conti e prospetti | 13 | DEC-044, DEC-131, DEC-132, DEC-133, DEC-134, DEC-140, DEC-141, DEC-147, DEC-155, DEC-165, DEC-167, DEC-191, DEC-196 | — | — |
| G03 | Terreni, biologia e cessione dei terreni | 11 | DEC-008, DEC-020, DEC-021, DEC-022, DEC-023, DEC-046, DEC-108, DEC-109, DEC-110, DEC-111 | DEC-019 | — |
| G04 | Ammortamenti, vite utili e fine vita | 10 | DEC-036, DEC-038, DEC-039, DEC-056, DEC-057, DEC-058, DEC-127, DEC-159, DEC-172, DEC-180 | — | — |
| G05 | Industria e trasformazione | 9 | DEC-042, DEC-048, DEC-049, DEC-050, DEC-051, DEC-052, DEC-053, DEC-054, DEC-072 | — | — |
| G06 | Affitti | 2 | DEC-043, DEC-128 | — | — |
| G07 | Magazzino, packaging e fornitori | 8 | DEC-061, DEC-062, DEC-063, DEC-064, DEC-066, DEC-067, DEC-068, DEC-070 | — | — |
| G08 | Mercato P2P e aste di asset | 14 | DEC-073, DEC-074, DEC-075, DEC-076, DEC-077, DEC-078, DEC-079, DEC-080, DEC-081, DEC-083, DEC-094, DEC-099, DEC-100, DEC-101 | — | — |
| G09 | Commerciale, clienti e retail | 18 | DEC-103, DEC-104, DEC-107, DEC-112, DEC-113, DEC-114, DEC-115, DEC-119, DEC-120, DEC-121, DEC-122, DEC-125, DEC-126, DEC-129, DEC-130 | DEC-102, DEC-106 | DEC-105 |
| G10 | Credito bancario e finanziamenti | 15 | DEC-142, DEC-143, DEC-144, DEC-150, DEC-151, DEC-152, DEC-153, DEC-154, DEC-157, DEC-158, DEC-171, DEC-179, DEC-181 | DEC-135, DEC-156 | — |
| G11 | Fido revolving | 5 | DEC-178, DEC-205, DEC-207, DEC-208, DEC-240 | — | — |
| G12 | Ricerca, management e progressione | 12 | DEC-163, DEC-164, DEC-166, DEC-168, DEC-173, DEC-174, DEC-175, DEC-176, DEC-177 | DEC-169, DEC-170 | DEC-040 |
| G13 | Consorzi | 18 | DEC-183, DEC-184, DEC-185, DEC-187, DEC-188, DEC-189, DEC-190, DEC-192, DEC-193, DEC-194, DEC-197, DEC-198, DEC-200, DEC-202, DEC-204, DEC-209, DEC-213, DEC-219 | — | — |
| G14 | Accesso effettivo e inattività | 2 | DEC-214, DEC-237 | — | — |
| G15 | Vacanza | 12 | DEC-221, DEC-226, DEC-228, DEC-229, DEC-230, DEC-231, DEC-232, DEC-233, DEC-235, DEC-236 | DEC-227, DEC-234 | — |
| G16 | Premium | 1 | — | DEC-239 | — |
| G17 | Liquidazione delle aziende inattive | 1 | — | DEC-241 | — |


## 3. Decisioni M11 (DEC-226…DEC-241), riportate integralmente

Testo da `docs/M11_S02_Decisioni_e_Proposte.md` §3 (invariato):

| ID | Decisione | Stato |
|---|---|---|
| DEC-226 | Classificazione del §2: elenco esplicito degli eventi sospendibili (`eventSpec().suspendable`), tutto il resto prosegue. Un evento interno creato durante la vacanza nasce sospeso | [P] |
| DEC-227 | Stipendi dei manager (contratti) e affitti sono obblighi verso terzi: proseguono | [P] |
| DEC-228 | Guardie aggiuntive all'attivazione: passaggi agricoli in esecuzione e lavorazioni industriali in coda o in corso (non sospendibili a metà senza alterare la fisica del lavoro); restano le guardie DEC-221 | [P] |
| DEC-229 | Età congelata: `agri_plot_state.paused_annate` +1 a ogni chiusura d'annata attraversata in vacanza; età biologica e potatura iniziale si leggono al netto; `last_pruning_season` e `renewed_season_no` slittano; vita dei serbatoi (`ind_assets.acquired_season_no`) slitta di un'annata | [P] (Master §17 «età preservata») |
| DEC-230 | Chiusura d'annata in vacanza: nessuna chiusura biologica degli appezzamenti; nessun ammortamento, manutenzione, costo retail o R&D; proseguono quote, imposte, stipendi, affitti, rating, revisione del fido e chiusura contabile | [P] |
| DEC-231 | Passaggi autorizzati prima della vacanza: slittati della durata effettiva (dal più tardo); se la fine slittata supera la finestra il passaggio fallisce con motivo «Finestra biologica…», prenotazioni e riserve rilasciate, materiali conservati | [P] |
| DEC-232 | Riallineamento: `slot_done` portato all'ultimo slot trascorso senza bilancio idrico né crescita per gli slot saltati | [P] |
| DEC-233 | Perdita alimentare al rientro: lotti `FRESH_OLIVES`, `OIL`, `TABLE_OLIVES` disponibili (fresco, silos, inox/IBC, confezionati, retail) al costo storico, Dr 5800 / Cr 1200, movimento `scrap`, contenitori svuotati una sola volta; packaging, concimi, fitofarmaci e contenitori vuoti conservati | [N] Master §17 / [P] conti |
| DEC-234 | In vacanza ogni comando di gioco è rifiutato (409 `VACATION_ACTIVE`); ammessi letture, presenza, rientro, presa visione, sessioni e logout | [P] |
| DEC-235 | Budget: vincolo più stretto della finestra mobile = quella che termina alla fine della nuova vacanza (ore godute in [fine − 365 g, ora) + richieste ≤ 672); ore registrate con 4 decimali (0,36 s); «attivabile adesso» al minuto | [P] |
| DEC-236 | Rientro anticipato immediato; rientro automatico con l'evento `VACATION_END` elaborato anche offline; entrambi idempotenti; esito persistito (OE-096) e presa visione con «Torna al gioco» | [P] |
| DEC-237 | Avvisi d'inattività: catena di eventi `ACCOUNT_INACTIVITY_CHECK` per periodo; notifica in app; unicità (utente, inizio periodo, giorno); un accesso effettivo annulla il controllo pendente e apre un nuovo periodo; solo mondi 3.5.22 | [P] |
| DEC-238 | Premium amministrativo: solo servizio/script (`adminSetPremium`, attore con prefisso `admin:`, motivo obbligatorio, `admin_audit_log`, `provider_ref = admin_test`, nessun importo); nessuna rotta API; revoca non retroattiva e rifiutata se non successiva all'inizio di validità | [P] |
| DEC-239 | Funzione Premium attivata: programmazione di trattamenti e potature delle annate successive entro `clock.premium_schedule_days`, con stesso preventivo, conferma, riserve e costi; oltre l'orizzonte `BEYOND_HORIZON`; senza diritto `PREMIUM_REQUIRED`; quanto autorizzato resta valido dopo la revoca. Raccolte, irrigazione e lavori industriali futuri non inclusi | [P] |
| DEC-240 | Fido: scadenza = revisione d'innesco + 24 h (`FIN_SATURATION_PLAN_DEADLINE`); dopo la scadenza la scelta è rifiutata (`CHOICE_EXPIRED`); conversione automatica idempotente (chiave `auto:<fido>`); se l'utilizzato è zero il piano decade senza conversione; ordine dei lock cassa → fido per evitare stalli con i rimborsi | [P] |
| DEC-241 | Proposta di liquidazione delle aziende inattive (§5) | [P] da esaminare |

### 3.1 Verifica di conformità al Master (§17 e capitoli collegati)

| DEC | Testo normativo pertinente | Esito | Rilievo |
|---|---|---|---|
| DEC-227 stipendi e affitti continuano | §17 (3.5.22.14): «obblighi e incassi verso terzi mantengono le scadenze originali … (quote consortili, finanziamenti, imposte, fornitori, clienti)»; prima della 3.5.22.14 il «congelamento aziendale completo» elencava «salari, affitti» tra le voci congelate | **Parzialmente conforme** | Affitti: il locatore è un NPC terzo e il canone è un'obbligazione commerciale → coerente con la regola approvata. Stipendi dei manager: il Master non li classifica; il testo precedente li congelava. **Discrepanza da sanare:** nella M11-S02 ho riallineato la frase del §17 eliminando «salari, affitti» dall'elenco congelato senza un'approvazione esplicita su queste due voci. Va approvata o corretta |
| DEC-229 età congelata | §17: «Asset, salute, età e fertilità preservati»; «nessuna crescita … per attività non svolte»; Master §3 identità del terreno immutabile | **Conforme** | Il contatore `paused_annate` congela l'età senza toccare l'identità; la vita dei serbatoi slitta come l'usura sospesa |
| DEC-234 comandi rifiutati | §17: vacanza con sospensione degli eventi interni; «non alterare diritti terzi»; rientro anticipato sempre consentito | **Conforme ma più restrittiva del Master** | Il Master non vieta i comandi. Il blocco totale impedisce anche azioni che non alterano i terzi (rimborso volontario, pagamento anticipato di un fornitore, scelta della durata del piano da saturazione). Rischio concreto: se il piano da saturazione si innesca durante la vacanza, la finestra di 24 h scade senza che il giocatore possa scegliere (conversione automatica in 12 annate), a meno che rientri. Alternativa: ammettere i soli comandi finanziari che riducono debiti o rispondono a scadenze verso terzi |
| DEC-239 perimetro Premium | §17: «Premium: pianificazione avanzata su orizzonte configurato, strumenti di analisi/preview, non bonus …»; «I job avanzati rispettano disponibilità, conflitti, liquidità e finestre» | **Conforme, perimetro ridotto** | Nessun vantaggio economico (stessi preventivi e costi, verificato). Il Master non limita la pianificazione a trattamenti e potature: irrigazione autorizzata e ordini di materiali sono candidati naturali; le raccolte dipendono dalle finestre e da P0-01 |

### 3.2 Raccomandazioni M11

- DEC-226, 228, 229, 230, 231, 232, 233, 235, 236, 237, 238, 240: approvazione cumulativa (attuazioni della regola approvata nella 3.5.22.14).
- DEC-227: approvare per gli affitti; per gli stipendi dei manager **decisione del proprietario** (opzione 1: continuano, la vacanza ha un costo fisso; opzione 2: sospesi come attività interna). Raccomandazione: opzione 1, perché i manager sono contratti con durata e uscita da `management` e una vacanza a costo zero renderebbe conveniente «parcheggiare» l'azienda; la scelta va comunque registrata nel Master.
- DEC-234: raccomando di ammettere in vacanza i comandi finanziari che non creano attività interne (rimborso anticipato, pagamento di fornitori, scelta della durata del piano da saturazione, pagamento degli interessi). Nessuna modifica eseguita.
- DEC-239: approvare il perimetro attuale; estensione all'irrigazione e agli ordini di materiali in M12-B, se approvata.
- DEC-241: vedi `docs/M12_A01_Liquidazione.md`. **Eliminazione non attivata.**


## 4. Sovrapposizioni con parametri e discrepanze

Decisioni che coincidono con un parametro P0 o una MIG-DISC: si chiudono insieme alla voce collegata, senza decisione separata.

| DEC | Voce collegata | Esito alla chiusura della voce |
|---|---|---|
| DEC-073, DEC-062, DEC-078, DEC-081, DEC-094, DEC-115, DEC-194, DEC-198 | P0-09 | Decadono o si rivedono con la matrice |
| DEC-083, DEC-195 | P0-12 | Decadono con l'offerta NPC approvata |
| DEC-061 (parte minimi) | P0-14 | Decade |
| DEC-080 | P0-22 | Decade |
| DEC-079 | P0-25 | Resta come presidio minimo |
| DEC-106 | MIG-DISC-24 | Una sola decisione |
| DEC-107, DEC-130 | MIG-DISC-25 | Una sola decisione |
| DEC-125 | MIG-DISC-27 | La vendita al tick resta bloccata finché manca `C_ref` |
| DEC-129, DEC-113, DEC-103 | MIG-DISC-28/29/30 | Si sbloccano con il modello dei prospect |
| DEC-176 | MIG-DISC-41 | Basi COO/CMO/CHRO |
| DEC-154 | MIG-DISC-33 | Estensione a imposte e fornitori |
| DEC-153 | MIG-DISC-32 | Liquidazione per insolvenza grave |
| DEC-241 | MIG-DISC-45, `account.inactive_liquidation_rules` | Una sola decisione (L-1…L-13) |

Superate o obsolete, da chiudere: **DEC-040** (livello calcolato dalla progressione M09-S02) e **DEC-105** (bacino P0-15 approvato e implementato). Testi da aggiornare prima dell'approvazione perché contengono riferimenti superati: DEC-052 (blocco M05 sbloccato dalla 3.5.22.5), DEC-061 (credito fornitori attivo da P0-13), DEC-113 (P0-15 chiuso), DEC-178 («saturazione inattiva»), DEC-192 (rientro del fido rivisto da DEC-208).

## 5. Schede per decisione (per gruppo)

## G01 — Infrastruttura, sicurezza, ambienti e fixture

Scelte tecniche senza effetto sul gioco: proteggono il DB legacy, separano i motori, limitano le fixture ai test, garantiscono idempotenza e segretezza.

Classi nel gruppo: A 14, B 1, D 1.

### DEC-001 · M00–M01 · classe A

- **Descrizione:** Ordine modulare e tranche di consultazione proposti (registrata il —; fonte di dettaglio Development_Roadmap; stato nel registro: Da confermare in fase di implementazione; effetto: Nessun cambio motore).
- **Fonte normativa:** CLAUDE.md; Development_Roadmap.
- **Comportamento attuale:** Sequenza M00–M12 seguita; M12 avviato con la tranche A01.
- **Alternativa:** Riordinare i moduli residui (es. M10-S03 prima di M12-B).
- **Impatto economico:** nessuno. **Impatto sul gameplay:** nessuno.
- **Dipendenze:** —.
- **Raccomandazione:** Approvare: la sequenza è stata seguita fino a M11 senza conflitti.

### DEC-007 · M00–M01 · classe A

- **Descrizione:** Autorizzazione esplicita per DB remoti: `OLIVE_DB_AUTHORIZED=<nome db>` (migrate, seed, upgrade), più `OLIVE_DB_RESET_AUTHORIZED` per il reset; test solo su DB locale `*_test` (registrata il 2026-11-30; fonte di dettaglio Richiesta M01-a; stato nel registro: Scelta implementativa, da confermare; effetto: Host locali: localhost, 127.0.0.1, ::1, db, + `OLIVE_LOCAL_DB_HOSTS`).
- **Fonte normativa:** CLAUDE.md (vietato reset/upgrade DB esistente).
- **Comportamento attuale:** Migrate, seed e upgrade rifiutati su host non locali senza `OLIVE_DB_AUTHORIZED`; reset con autorizzazione separata; test solo su `*_test`.
- **Alternativa:** Nessuna (allentare il vincolo è contrario a CLAUDE.md).
- **Impatto economico:** nessuno. **Impatto sul gameplay:** nessuno.
- **Dipendenze:** Neon/Render (gestione del proprietario).
- **Raccomandazione:** Approvare: tutela del DB legacy richiesta dalle istruzioni permanenti.

### DEC-009 · M00–M01 · classe A

- **Descrizione:** I 90 null non elencati in `pending_notes` sono «non applicabili» (`optional()` → null, `param()` → errore) (registrata il 2026-11-30; fonte di dettaglio Master §1; stato nel registro: Da confermare per slice; effetto: Un dato mancante va aggiunto ai pending con una nuova versione del Balance).
- **Fonte normativa:** Master §1 (contratto di configurazione).
- **Comportamento attuale:** 90 null fuori da `pending_notes` trattati come «non applicabili»: `param()` li rifiuta, `optional()` restituisce null.
- **Alternativa:** Elencare i 90 percorsi nel Balance come non applicabili espliciti (MIG-DISC-04).
- **Impatto economico:** nessuno. **Impatto sul gameplay:** nessuno.
- **Dipendenze:** MIG-DISC-04.
- **Raccomandazione:** Approvare e chiedere in una futura versione del Balance l'elenco esplicito (chiude MIG-DISC-04).

### DEC-010 · M00–M01 · classe A

- **Descrizione:** `packages/simulation/q.ts` (script di debug non referenziato) candidato REMOVE (registrata il 2026-11-30; fonte di dettaglio Censimento M00; stato nel registro: Da approvare; effetto: Nessuna cancellazione eseguita).
- **Fonte normativa:** Censimento M00.
- **Comportamento attuale:** `packages/simulation/q.ts` presente, non referenziato; nessuna cancellazione.
- **Alternativa:** Mantenerlo.
- **Impatto economico:** nessuno. **Impatto sul gameplay:** nessuno.
- **Dipendenze:** —.
- **Raccomandazione:** Approvare la rimozione in una slice tecnica dedicata.

### DEC-013 · M01–M03 · classe A

- **Descrizione:** Ranghi di priorità degli eventi v3.5.22 (output < completamenti < pagamenti < aggiornamenti < chiusura < apertura < vacanza < partenze); barriere solo chiusura/apertura annata (registrata il 2026-11-30; fonte di dettaglio Master §2; stato nel registro: Scelta implementativa, da confermare; effetto: `EVENT_ORDER_V3522`; vacanza collocata dopo l'apertura (non specificato)).
- **Fonte normativa:** Master §2 (ordine eventi a parità d'istante).
- **Comportamento attuale:** Ranghi EVENT_ORDER_V3522; barriere solo chiusura/apertura; vacanza dopo l'apertura.
- **Alternativa:** Collocare la vacanza prima della chiusura.
- **Impatto economico:** Indiretto: un evento a parità d'istante cade in un'annata o nell'altra. **Impatto sul gameplay:** nessuno.
- **Dipendenze:** DEC-226.
- **Raccomandazione:** Approvare: coerente con il Master; la posizione della vacanza non è normata ma non produce benefici.

### DEC-016 · M01–M03 · classe A

- **Descrizione:** Con `API_ENGINE=3.5.22` si registrano solo le rotte 3.5.22; il web decide shell/legacy da `health.engine` (registrata il 2026-11-30; fonte di dettaglio Migration_Master; MIG-048; stato nel registro: Scelta implementativa, da confermare; effetto: Nessun mescolamento legacy/3.5.22).
- **Fonte normativa:** Migration_Master; MIG-048.
- **Comportamento attuale:** Con `API_ENGINE=3.5.22` solo rotte 3.5.22; il web sceglie la shell da `/health`.
- **Alternativa:** Rotte miste legacy/3.5.22.
- **Impatto economico:** nessuno. **Impatto sul gameplay:** nessuno.
- **Dipendenze:** —.
- **Raccomandazione:** Approvare: impedisce il mescolamento dei motori.

### DEC-018 · M01–M03 · classe D

- **Descrizione:** Dashboard/shell leggibili appena scelto lo starter (il tutorial gira sulla dashboard reale); mutazioni di dominio restano bloccate (registrata il 2026-11-30; fonte di dettaglio UX OE-042; stato nel registro: Scelta implementativa, da confermare; effetto: `requireOnboarded` = azienda + starter).
- **Fonte normativa:** UX OE-042; Master §3 (starter).
- **Comportamento attuale:** Shell e dashboard leggibili dopo la scelta dello starter; mutazioni bloccate fino all'onboarding completo.
- **Alternativa:** Shell visibile solo dopo il tutorial.
- **Impatto economico:** nessuno. **Impatto sul gameplay:** Il tutorial si svolge sulla dashboard reale.
- **Dipendenze:** —.
- **Raccomandazione:** Approvare.

### DEC-082 · M06 · classe A

- **Descrizione:** Stub di trasporto solo nei test (VITEST), inerte in produzione (registrata il 2026-12-01; fonte di dettaglio `docs/M06_Decisioni_Progettuali.md`; stato nel registro: Interpretazione, da approvare; effetto: Reversibile, isolata nel codice M06).
- **Fonte normativa:** CLAUDE.md (niente dati demo in produzione).
- **Comportamento attuale:** Stub di trasporto attivo solo con VITEST.
- **Alternativa:** —.
- **Impatto economico:** nessuno. **Impatto sul gameplay:** nessuno.
- **Dipendenze:** P0-09.
- **Raccomandazione:** Approvare; diventa superflua quando P0-09 sarà valorizzato.

### DEC-117 · M07 · classe A

- **Descrizione:** Clienti e offerte B2B vuoti in produzione; `origin = 'test_fixture'` solo in test e fixture dichiarate (registrata il 2026-12-02; fonte di dettaglio `docs/M07_S02_Decisioni.md`; stato nel registro: Interpretazione, da approvare; effetto: Reversibile, isolata nel codice M07).
- **Fonte normativa:** CLAUDE.md (fixture solo in ambiente dichiarato).
- **Comportamento attuale:** Clienti/offerte di fixture marcati `test_fixture`, assenti in produzione.
- **Alternativa:** —.
- **Impatto economico:** nessuno. **Impatto sul gameplay:** nessuno.
- **Dipendenze:** —.
- **Raccomandazione:** Approvare (regola trasversale delle fixture).

### DEC-160 · M08 · classe A

- **Descrizione:** buySite: blocco della liquidità prima del controllo d'idempotenza (registrata il 2026-12-07; fonte di dettaglio `docs/M08_S03_Decisioni_e_Discrepanze.md` §3; stato nel registro: Da approvare; effetto: Reversibile).
- **Fonte normativa:** Master §18 (idempotenza, lock).
- **Comportamento attuale:** `buySite`: lock della liquidità prima del controllo d'idempotenza.
- **Alternativa:** —.
- **Impatto economico:** nessuno. **Impatto sul gameplay:** nessuno.
- **Dipendenze:** —.
- **Raccomandazione:** Approvare (correttezza della concorrenza).

### DEC-161 · M08 · classe A

- **Descrizione:** Approvazioni test_fixture eliminate; un solo percorso di approvazione (regole); conferma generica rinviata all'acquisto (registrata il 2026-12-07; fonte di dettaglio `docs/M08_S03_Decisioni_e_Discrepanze.md` §3; stato nel registro: Da approvare; effetto: Reversibile).
- **Fonte normativa:** Master §13; CLAUDE.md.
- **Comportamento attuale:** Un solo percorso di approvazione del credito (regole); approvazioni di fixture eliminate.
- **Alternativa:** —.
- **Impatto economico:** nessuno. **Impatto sul gameplay:** nessuno.
- **Dipendenze:** —.
- **Raccomandazione:** Approvare.

### DEC-162 · M08 · classe B

- **Descrizione:** Snapshot anteriori alla 3.5.22.10: rating statico, credito non attivabile, credito fornitori sul PN contabile (registrata il 2026-12-07; fonte di dettaglio `docs/M08_S03_Decisioni_e_Discrepanze.md` §3; stato nel registro: Da approvare; effetto: Reversibile).
- **Fonte normativa:** Master §1 (snapshot di versione).
- **Comportamento attuale:** Mondi con snapshot anteriore alla 3.5.22.10: rating statico, credito non attivabile, credito fornitori sul PN contabile.
- **Alternativa:** Aggiornare gli snapshot (vietato senza autorizzazione).
- **Impatto economico:** Mondi vecchi senza credito bancario. **Impatto sul gameplay:** Limitazioni nei soli mondi pre-3.5.22.10.
- **Dipendenze:** —.
- **Raccomandazione:** Approvare: rispetta l'immutabilità degli snapshot.

### DEC-195 · M10 · classe A

- **Descrizione:** Commesse `test_fixture` solo per test e prove isolate, senza rotta API (registrata il 2026-12-08; fonte di dettaglio idem; stato nel registro: Da approvare; effetto: Reversibile).
- **Fonte normativa:** CLAUDE.md.
- **Comportamento attuale:** Commesse `test_fixture` solo in test e prove isolate, nessuna rotta.
- **Alternativa:** —.
- **Impatto economico:** nessuno. **Impatto sul gameplay:** nessuno.
- **Dipendenze:** P0-12.
- **Raccomandazione:** Approvare.

### DEC-212 · M11-S01 · classe A

- **Descrizione:** Voto segreto anche nel database: registro dei votanti separato dal conteggio per candidato; secondo voto sempre rifiutato (registrata il 2026-12-08; fonte di dettaglio `docs/M11_S01_Decisioni_e_Proposte.md`; stato nel registro: Da approvare; effetto: Reversibile).
- **Fonte normativa:** Master §12; Balance `consortium.succession_vote_rules` (voto segreto).
- **Comportamento attuale:** Registro dei votanti separato dal conteggio per candidato; nessuna riga lega elettore e scelta; secondo voto rifiutato.
- **Alternativa:** Cifratura della scelta con chiave di audit.
- **Impatto economico:** nessuno. **Impatto sul gameplay:** Garantisce la segretezza richiesta.
- **Dipendenze:** DEC-203.
- **Raccomandazione:** Approvare: è l'unico modo di rendere il voto segreto anche per l'amministrazione.

### DEC-225 · M11-S01 · classe A

- **Descrizione:** Sessioni: elenco e revoca delle sole proprie (registrata il 2026-12-08; fonte di dettaglio `docs/M11_S01_Decisioni_e_Proposte.md`; stato nel registro: Da approvare; effetto: Reversibile).
- **Fonte normativa:** Master §17; sicurezza.
- **Comportamento attuale:** Elenco e revoca delle sole sessioni proprie.
- **Alternativa:** Revoca di tutte le sessioni («esci ovunque») in aggiunta.
- **Impatto economico:** nessuno. **Impatto sul gameplay:** nessuno.
- **Dipendenze:** —.
- **Raccomandazione:** Approvare; «esci ovunque» come miglioria futura.

### DEC-238 · M11-S02 · classe A

- **Descrizione:** Premium amministrativo: servizio/script con attore `admin:`, audit, nessuna rotta API; revoca non retroattiva (registrata il 2026-12-08; fonte di dettaglio `docs/M11_S02_Decisioni_e_Proposte.md`; stato nel registro: Da approvare; effetto: Reversibile).
- **Fonte normativa:** Balance `account.premium_activation` (3.5.22.14).
- **Comportamento attuale:** Premium solo da servizio/script con attore `admin:`, audit, nessuna rotta; revoca non retroattiva.
- **Alternativa:** Rotta amministrativa protetta.
- **Impatto economico:** Nessuno (nessun pagamento). **Impatto sul gameplay:** Nessun accesso autonomo a Premium.
- **Dipendenze:** —.
- **Raccomandazione:** Approvare: applica direttamente la regola approvata.

## G02 — Contabilità: piano dei conti e prospetti

Codici di conto, istantanee di chiusura, rendiconto e indicatori: cambiano la presentazione, non cassa né ricavi (tranne DEC-167).

Classi nel gruppo: A 12, C 1.

### DEC-044 · M04 · classe A

- **Descrizione:** Conti 1300 depositi cauzionali e 5200 canoni (registrata il 2026-12-01; fonte di dettaglio `docs/M04_Decisioni_Progettuali.md`; stato nel registro: Provvisoria (proprietario) 2026-12-01; effetto: Reversibile, isolata nel codice M04).
- **Fonte normativa:** Master §13 (partita doppia, prospetti); Master §12 per DEC-191.
- **Comportamento attuale:** Implementato: Conti 1300 depositi cauzionali e 5200 canoni.
- **Alternativa:** Altri codici del piano dei conti.
- **Impatto economico:** Solo classificazione. **Impatto sul gameplay:** —.
- **Dipendenze:** —.
- **Raccomandazione:** Approvare in blocco: scelte di piano dei conti e di presentazione, senza effetto su cassa o ricavi.

### DEC-131 · M08 · classe A

- **Descrizione:** Commissioni all'incasso su 5450 (codice legacy «Commissioni di mercato»); commissione venditore M06 da 5100 a 5450 (aliquota P2P 0%) (registrata il 2026-12-07; fonte di dettaglio `docs/M08_S01_Analisi_e_Proposte.md` §1; stato nel registro: Da approvare; effetto: Reversibile).
- **Fonte normativa:** Master §13 (partita doppia, prospetti); Master §12 per DEC-191.
- **Comportamento attuale:** Implementato: Commissioni su 5450; commissione venditore M06 spostata da 5100 a 5450 (aliquota P2P 0%).
- **Alternativa:** Conto separato per le commissioni P2P.
- **Impatto economico:** Solo classificazione. **Impatto sul gameplay:** —.
- **Dipendenze:** —.
- **Raccomandazione:** Approvare in blocco: scelte di piano dei conti e di presentazione, senza effetto su cassa o ricavi.

### DEC-132 · M08 · classe A

- **Descrizione:** Chiusura d'annata con istantanee immutabili (saldi e flussi cumulati), nessuna scrittura di chiusura; prospetti d'annata come differenze (registrata il 2026-12-07; fonte di dettaglio `docs/M08_S01_Analisi_e_Proposte.md` §8; stato nel registro: Da approvare; effetto: Reversibile (le istantanee non alterano il ledger)).
- **Fonte normativa:** Master §13 (partita doppia, prospetti); Master §12 per DEC-191.
- **Comportamento attuale:** Implementato: Istantanee immutabili di chiusura (saldi e flussi), nessuna scrittura di chiusura dei conti di risultato.
- **Alternativa:** Scritture di chiusura e riapertura.
- **Impatto economico:** Solo classificazione. **Impatto sul gameplay:** —.
- **Dipendenze:** —.
- **Raccomandazione:** Approvare in blocco: scelte di piano dei conti e di presentazione, senza effetto su cassa o ricavi.

### DEC-133 · M08 · classe A

- **Descrizione:** Rendiconto a metodo diretto con priorità investimento > finanziamento > imposte > vendite > acquisti > altro (registrata il 2026-12-07; fonte di dettaglio `docs/M08_S01_Analisi_e_Proposte.md` §8; stato nel registro: Da approvare; effetto: Reversibile).
- **Fonte normativa:** Master §13 (partita doppia, prospetti); Master §12 per DEC-191.
- **Comportamento attuale:** Implementato: Rendiconto a metodo diretto con priorità investimento > finanziamento > imposte > vendite > acquisti > altro.
- **Alternativa:** Metodo indiretto.
- **Impatto economico:** Solo classificazione. **Impatto sul gameplay:** —.
- **Dipendenze:** —.
- **Raccomandazione:** Approvare in blocco: scelte di piano dei conti e di presentazione, senza effetto su cassa o ricavi.

### DEC-134 · M08 · classe A

- **Descrizione:** Indicatori con definizioni contabili standard, senza soglie (registrata il 2026-12-07; fonte di dettaglio `docs/M08_S01_Analisi_e_Proposte.md` §8; stato nel registro: Da approvare; effetto: Reversibile).
- **Fonte normativa:** Master §13 (partita doppia, prospetti); Master §12 per DEC-191.
- **Comportamento attuale:** Implementato: Indicatori con definizioni contabili standard, senza soglie.
- **Alternativa:** Soglie di allerta.
- **Impatto economico:** Solo classificazione. **Impatto sul gameplay:** —.
- **Dipendenze:** —.
- **Raccomandazione:** Approvare in blocco: scelte di piano dei conti e di presentazione, senza effetto su cassa o ricavi.

### DEC-140 · M08 · classe A

- **Descrizione:** Commissioni per competenza: 5450/2300 alla fatturazione, incasso 1000 + 2300 / 1100; crediti anteriori in regime S01; 2300 = codice legacy «Servizi maturati da pagare» (registrata il 2026-12-07; fonte di dettaglio `docs/M08_S02_Proposte.md` §1; stato nel registro: Correzione richiesta dal proprietario, scritture da approvare; effetto: Reversibile).
- **Fonte normativa:** Master §10/§13 (commissioni sul valore incassato, competenza).
- **Comportamento attuale:** Commissioni per competenza alla fatturazione (5450/2300), incasso netto; crediti anteriori in regime S01.
- **Alternativa:** —.
- **Impatto economico:** nessuno. **Impatto sul gameplay:** nessuno.
- **Dipendenze:** DEC-130.
- **Raccomandazione:** Approvare: attua la correzione richiesta dal proprietario.

### DEC-141 · M08 · classe A

- **Descrizione:** Nuovo conto 5750 «Oneri finanziari» (5700 è R&D nel piano 3.5.22); interessi nei flussi di finanziamento (registrata il 2026-12-07; fonte di dettaglio `docs/M08_S02_Proposte.md` §6; stato nel registro: Da approvare; effetto: Reversibile).
- **Fonte normativa:** Master §13 (partita doppia, prospetti); Master §12 per DEC-191.
- **Comportamento attuale:** Implementato: Nuovo conto 5750 «Oneri finanziari» (5700 è R&D).
- **Alternativa:** Sottoconto di 5700.
- **Impatto economico:** Solo classificazione. **Impatto sul gameplay:** —.
- **Dipendenze:** —.
- **Raccomandazione:** Approvare in blocco: scelte di piano dei conti e di presentazione, senza effetto su cassa o ricavi.

### DEC-147 · M08 · classe A

- **Descrizione:** Composizione della previsione OE-089 (solo flussi contrattuali datati; retail su richiesta a parte; prenotazioni già dedotte; canone e deposito all'apertura d'annata) (registrata il 2026-12-07; fonte di dettaglio `docs/M08_S02_Proposte.md` §4; stato nel registro: Da approvare; effetto: Reversibile).
- **Fonte normativa:** Master §13 (partita doppia, prospetti); Master §12 per DEC-191.
- **Comportamento attuale:** Implementato: Previsione OE-089 con soli flussi contrattuali datati; retail a parte; prenotazioni già dedotte.
- **Alternativa:** Includere stime di vendita.
- **Impatto economico:** Solo classificazione. **Impatto sul gameplay:** —.
- **Dipendenze:** —.
- **Raccomandazione:** Approvare in blocco: scelte di piano dei conti e di presentazione, senza effetto su cassa o ricavi.

### DEC-155 · M08 · classe A

- **Descrizione:** Interessi delle rate scadute rilevati per competenza alla scadenza (5750/2100) (registrata il 2026-12-07; fonte di dettaglio `docs/M08_S03_Decisioni_e_Discrepanze.md` §3; stato nel registro: Da approvare; effetto: Reversibile).
- **Fonte normativa:** Master §13 (partita doppia, prospetti); Master §12 per DEC-191.
- **Comportamento attuale:** Implementato: Interessi delle rate scadute per competenza alla scadenza (5750/2100).
- **Alternativa:** Rilevazione al pagamento.
- **Impatto economico:** Solo classificazione. **Impatto sul gameplay:** —.
- **Dipendenze:** —.
- **Raccomandazione:** Approvare in blocco: scelte di piano dei conti e di presentazione, senza effetto su cassa o ricavi.

### DEC-165 · M09 · classe A

- **Descrizione:** Rata = costo/annate arrotondata per difetto, l'ultima riconcilia (registrata il 2026-12-07; fonte di dettaglio `docs/M09_S01_Proposte_e_Decisioni.md` §3.3; stato nel registro: Da approvare; effetto: Reversibile).
- **Fonte normativa:** Master §13 (partita doppia, prospetti); Master §12 per DEC-191.
- **Comportamento attuale:** Implementato: Rata di ricerca = costo/annate per difetto, l'ultima riconcilia.
- **Alternativa:** Rate uguali con arrotondamento commerciale.
- **Impatto economico:** Solo classificazione. **Impatto sul gameplay:** —.
- **Dipendenze:** —.
- **Raccomandazione:** Approvare in blocco: scelte di piano dei conti e di presentazione, senza effetto su cassa o ricavi.

### DEC-167 · M09 · classe C

- **Descrizione:** Ricerca e opex del centro su 5700, flussi operativi, mai capitalizzati né finanziabili (registrata il 2026-12-07; fonte di dettaglio `docs/M09_S01_Proposte_e_Decisioni.md` §3.3; stato nel registro: Da approvare; effetto: Reversibile).
- **Fonte normativa:** Master §13 (partita doppia, prospetti); Master §12 per DEC-191.
- **Comportamento attuale:** Implementato: Ricerca e opex del centro su 5700, flussi operativi, mai capitalizzati né finanziabili.
- **Alternativa:** Capitalizzazione della ricerca.
- **Impatto economico:** Ricerca sempre a costo: riduce l'utile dell'annata, nessun attivo. **Impatto sul gameplay:** Nessuna leva di finanziamento sulla R&D.
- **Dipendenze:** —.
- **Raccomandazione:** Approvare: coerente con Master §15 (ricerca come costo), da confermare.

### DEC-191 · M10 · classe A

- **Descrizione:** Riparto per unità, arrotondamenti per difetto, centesimi per resto maggiore (registrata il 2026-12-08; fonte di dettaglio idem; stato nel registro: Da approvare; effetto: Reversibile).
- **Fonte normativa:** Master §13 (partita doppia, prospetti); Master §12 per DEC-191.
- **Comportamento attuale:** Implementato: Riparto consortile per unità, arrotondamento per difetto, centesimi col resto maggiore.
- **Alternativa:** Riparto proporzionale al centesimo.
- **Impatto economico:** Solo classificazione. **Impatto sul gameplay:** —.
- **Dipendenze:** —.
- **Raccomandazione:** Approvare in blocco: scelte di piano dei conti e di presentazione, senza effetto su cassa o ricavi.

### DEC-196 · M10 · classe A

- **Descrizione:** Conto 5850 costo operativo, fuori dalla metrica CFO (registrata il 2026-12-08; fonte di dettaglio idem; stato nel registro: Da approvare; effetto: Reversibile).
- **Fonte normativa:** Master §13 (partita doppia, prospetti); Master §12 per DEC-191.
- **Comportamento attuale:** Implementato: 5850 costo operativo, fuori dalla metrica CFO.
- **Alternativa:** Includere nel CFO.
- **Impatto economico:** Solo classificazione. **Impatto sul gameplay:** —.
- **Dipendenze:** —.
- **Raccomandazione:** Approvare in blocco: scelte di piano dei conti e di presentazione, senza effetto su cassa o ricavi.

## G03 — Terreni, biologia e cessione dei terreni

Prezzo marginale, saturazione, età e maturazione; definizioni operative della cessione approvata nella 3.5.22.8.

Classi nel gruppo: A 3, B 2, C 3, D 3.

### DEC-008 · M00–M01 · classe A

- **Descrizione:** Mapping categorie fondiarie §3: confronto prima per età poi per superficie, parità verso l'inferiore (registrata il 2026-11-30; fonte di dettaglio Master §3 (ordine non specificato); stato nel registro: Da confermare; effetto: Usato solo per lettura storica / eventuale opzione B).
- **Fonte normativa:** Master §3 (categorie fondiarie, ordine non specificato).
- **Comportamento attuale:** Confronto per età poi superficie, parità verso l'inferiore; usato solo per lettura storica.
- **Alternativa:** Ordine superficie → età.
- **Impatto economico:** nessuno. **Impatto sul gameplay:** nessuno.
- **Dipendenze:** —.
- **Raccomandazione:** Approvare: non incide sul mondo nuovo.

### DEC-019 · M01–M03 · classe C

- **Descrizione:** Conteggio storico del prezzo marginale = acquisti personali storici dello SKU prima dell'acquisto corrente (registrata il 2026-11-30; fonte di dettaglio Master §3 (formulazione da confermare); stato nel registro: Da confermare; effetto: `land_sku_counters` monotono; nessun azzeramento).
- **Fonte normativa:** Master §3 (prezzo marginale con `count` personale storico).
- **Comportamento attuale:** Contatore personale monotono per SKU, mai azzerato.
- **Alternativa:** Contatore per cultivar/tecnologia/età/superficie come da formula letterale.
- **Impatto economico:** Determina il prezzo dei terreni successivi. **Impatto sul gameplay:** Limita l'accumulo rapido di terreni.
- **Dipendenze:** —.
- **Raccomandazione:** Approvare dopo verifica della formulazione: il Master indica il conteggio «per cultivar, tecnologia, età originaria e superficie»; confermare che lo SKU coincide con questa chiave.

### DEC-020 · M01–M03 · classe D

- **Descrizione:** Saturazione S = ettari controllati dopo l'acquisto / area nominale del distretto (può superare 1); cap aziendale `land.company_area_cap`; `direct_crop_cap` «non valutabile» finché non esiste il raccolto (registrata il 2026-11-30; fonte di dettaglio Master §3; Balance `land`; stato nel registro: Da confermare; effetto: Ordine lock: azienda → registro distretto → contatore SKU).
- **Fonte normativa:** Master §3; Balance `land`.
- **Comportamento attuale:** Saturazione S = ettari controllati dopo l'acquisto / area nominale (può superare 1); cap aziendale; `direct_crop_cap` non valutabile senza raccolto.
- **Alternativa:** S limitata a 1.
- **Impatto economico:** Prezzo crescente con la saturazione. **Impatto sul gameplay:** Cap territoriali.
- **Dipendenze:** P0-01 (raccolto reale).
- **Raccomandazione:** Approvare; riesaminare `direct_crop_cap` quando P0-01 sarà chiuso.

### DEC-021 · M01–M03 · classe C

- **Descrizione:** Commissione fondiaria capitalizzata nel conto 1500 insieme al terreno (registrata il 2026-11-30; fonte di dettaglio Master §3; stato nel registro: Da confermare; effetto: Una sola volta, nello stesso commit dell'acquisto).
- **Fonte normativa:** Master §3, §13 (costo storico).
- **Comportamento attuale:** Commissione fondiaria capitalizzata in 1500 col terreno.
- **Alternativa:** Spesa dell'esercizio.
- **Impatto economico:** Terreno non ammortizzato: la commissione resta in attivo. **Impatto sul gameplay:** —.
- **Dipendenze:** —.
- **Raccomandazione:** Approvare: coerente con il costo storico.

### DEC-022 · M01–M03 · classe B

- **Descrizione:** Età biologica derivata (età d'acquisto + stagioni trascorse); `age_health_risk` letto come [età_da, moltiplicatore]; stato agronomico persistito senza riscritture (registrata il 2026-11-30; fonte di dettaglio Balance `agriculture.biology`; stato nel registro: Da confermare; effetto: Nessun valore numerico nel codice).
- **Fonte normativa:** Balance `agriculture.biology`.
- **Comportamento attuale:** Età = età d'acquisto + stagioni (al netto delle annate in vacanza dalla 3.5.22.14); `age_health_risk` come [età, moltiplicatore].
- **Alternativa:** —.
- **Impatto economico:** nessuno. **Impatto sul gameplay:** nessuno.
- **Dipendenze:** DEC-229.
- **Raccomandazione:** Approvare.

### DEC-023 · M01–M03 · classe A

- **Descrizione:** Mappa distretti schematica (il Balance non ha coordinate); IsoMap legacy non riusata (registrata il 2026-11-30; fonte di dettaglio Balance; UX OE-010; stato nel registro: Da confermare; effetto: Nessuna coordinata inventata).
- **Fonte normativa:** Balance (coordinate assenti); UX OE-010.
- **Comportamento attuale:** Mappa schematica dei distretti.
- **Alternativa:** Mappa geografica con coordinate validate.
- **Impatto economico:** —. **Impatto sul gameplay:** Solo visualizzazione.
- **Dipendenze:** P0-09.
- **Raccomandazione:** Approvare ora; rivalutare con le coordinate del registro P0-09.

### DEC-046 · M04 · classe B

- **Descrizione:** Maturazione alla raccolta dalla finestra `mature_h` [108,144]: verde/precoce, invaiata/ottimale, nera/tardiva (registrata il 2026-12-01; fonte di dettaglio `docs/M04_Decisioni_Progettuali.md`; stato nel registro: Interpretazione, da approvare; effetto: Reversibile, isolata nel codice M04).
- **Fonte normativa:** Balance `agriculture.phenology` mature_h [108,144].
- **Comportamento attuale:** Maturazione alla raccolta: verde/precoce, invaiata/ottimale, nera/tardiva.
- **Alternativa:** —.
- **Impatto economico:** Resa e prezzo per maturazione. **Impatto sul gameplay:** Momento della raccolta.
- **Dipendenze:** MIG-DISC-22.
- **Raccomandazione:** Approvare; resta aperta MIG-DISC-22 (finestre).

### DEC-108 · M07 · classe D

- **Descrizione:** «Fuori stagione» = annata dell'appezzamento non avviata (nessun passaggio, nulla raccolto); «raccolto chiuso» = raccolta completata, poi annata chiusa alla raccolta anche per l'acquirente (registrata il 2026-12-02; fonte di dettaglio `docs/M07_S02_Decisioni.md`; stato nel registro: Interpretazione della regola approvata, da confermare; effetto: Reversibile, isolata nel codice M07).
- **Fonte normativa:** Master §11 (3.5.22.8: «fuori stagione», «raccolto chiuso»).
- **Comportamento attuale:** Definizioni operative per la cessione dei terreni.
- **Alternativa:** —.
- **Impatto economico:** nessuno. **Impatto sul gameplay:** Quando un terreno è cedibile.
- **Dipendenze:** —.
- **Raccomandazione:** Approvare: interpretazione testuale della regola approvata.

### DEC-109 · M07 · classe D

- **Descrizione:** Terreno: verifiche a pubblicazione e chiusura; in asta nessuna lavorazione, rinnovo o impianto (registrata il 2026-12-02; fonte di dettaglio `docs/M07_S02_Decisioni.md`; stato nel registro: Interpretazione, da approvare; effetto: Reversibile, isolata nel codice M07).
- **Fonte normativa:** Master §11.
- **Comportamento attuale:** Verifiche a pubblicazione e chiusura; nessuna lavorazione in asta.
- **Alternativa:** Consentire lavori fino all'aggiudicazione.
- **Impatto economico:** nessuno. **Impatto sul gameplay:** Terreno in asta congelato.
- **Dipendenze:** —.
- **Raccomandazione:** Approvare.

### DEC-110 · M07 · classe A

- **Descrizione:** Cessione terreno: storno 1500/1510/fondo e 4950/5950; costo acquirente ripartito su terreno, irrigazione e rinnovi per valori di libro; base nulla al terreno, segnalata (registrata il 2026-12-02; fonte di dettaglio `docs/M07_S02_Decisioni.md`; stato nel registro: Interpretazione, da approvare; effetto: Reversibile, isolata nel codice M07).
- **Fonte normativa:** Master §11 (3.5.22.8 ripartizione per valori di libro).
- **Comportamento attuale:** Storno 1500/1510/fondo e 4950/5950; costo acquirente ripartito; base nulla segnalata.
- **Alternativa:** —.
- **Impatto economico:** Plus/minusvalenze corrette. **Impatto sul gameplay:** nessuno.
- **Dipendenze:** —.
- **Raccomandazione:** Approvare (applicazione della regola approvata).

### DEC-111 · M07 · classe C

- **Descrizione:** Impianto irriguo ceduto: costo fisico immutabile (base della manutenzione), ammortamento sul costo dell'acquirente e vita residua (registrata il 2026-12-02; fonte di dettaglio `docs/M07_S02_Decisioni.md`; stato nel registro: Interpretazione, da approvare; effetto: Reversibile, isolata nel codice M07).
- **Fonte normativa:** Master §11; §16.
- **Comportamento attuale:** Impianto irriguo ceduto: costo fisico immutabile per la manutenzione; ammortamento sul costo dell'acquirente e vita residua.
- **Alternativa:** Manutenzione sul costo dell'acquirente.
- **Impatto economico:** Manutenzione indipendente dal prezzo d'asta. **Impatto sul gameplay:** —.
- **Dipendenze:** —.
- **Raccomandazione:** Approvare: impedisce di abbassare la manutenzione comprando a poco.

## G04 — Ammortamenti, vite utili e fine vita

Determinano il costo d'annata degli asset e quindi utile, rating e DSCR.

Classi nel gruppo: C 9, D 1.

### DEC-036 · M04 · classe C

- **Descrizione:** Ammortamento: edifici 30 annate, serbatoi vita in annate, macchine per uso (capex·work_h/life_work_h); manutenzione automatica serbatoi (registrata il 2026-12-01; fonte di dettaglio `docs/M04_Decisioni_Progettuali.md`; stato nel registro: Provvisoria (proprietario) 2026-12-01; effetto: Reversibile, isolata nel codice M04).
- **Fonte normativa:** Master §6, §16 (ciclo di vita); §13 (costo storico).
- **Comportamento attuale:** Implementato: Edifici 30 annate, serbatoi in annate, macchine a ore (capex·ore/vita ore); manutenzione automatica serbatoi.
- **Alternativa:** Vite diverse dal registro.
- **Impatto economico:** Costo d'annata e valore contabile degli asset; incide su utile, rating e DSCR. **Impatto sul gameplay:** Nessuna diretta.
- **Dipendenze:** —.
- **Raccomandazione:** Confermare: valori derivati dal registro; la provvisorietà riguarda gli edifici (30 annate non nel Balance).

### DEC-038 · M04 · classe D

- **Descrizione:** Silos e inox attivi all'acquisto (nessuna durata d'installazione nel registro) (registrata il 2026-12-01; fonte di dettaglio `docs/M04_Decisioni_Progettuali.md`; stato nel registro: Provvisoria (proprietario) 2026-12-01; effetto: Reversibile, isolata nel codice M04).
- **Fonte normativa:** Balance (nessuna durata d'installazione per silos e inox).
- **Comportamento attuale:** Silos e inox attivi all'acquisto.
- **Alternativa:** Durata d'installazione da approvare.
- **Impatto economico:** nessuno. **Impatto sul gameplay:** Capacità disponibile subito.
- **Dipendenze:** —.
- **Raccomandazione:** Confermare: nessun valore nel registro; non inventare durate.

### DEC-039 · M04 · classe C

- **Descrizione:** Revisione solo al livello 10, costo capitalizzato, senza durata (registrata il 2026-12-01; fonte di dettaglio `docs/M04_Decisioni_Progettuali.md`; stato nel registro: Provvisoria (proprietario) 2026-12-01; effetto: Reversibile, isolata nel codice M04).
- **Fonte normativa:** Master §6, §16 (ciclo di vita); §13 (costo storico).
- **Comportamento attuale:** Implementato: Revisione solo al livello 10, costo capitalizzato, senza durata.
- **Alternativa:** Revisione a ogni livello.
- **Impatto economico:** Costo d'annata e valore contabile degli asset; incide su utile, rating e DSCR. **Impatto sul gameplay:** Nessuna diretta.
- **Dipendenze:** —.
- **Raccomandazione:** Confermare.

### DEC-056 · M04 · classe C

- **Descrizione:** Fine vita: ore strutturali limitate alla vita (macchine), età in annate inclusa quella d'acquisto (serbatoi); asset in sede senza produrre (registrata il 2026-12-01; fonte di dettaglio `docs/M04_Decisioni_Progettuali.md`; stato nel registro: Interpretazione, da approvare; effetto: Reversibile, isolata nel codice M04).
- **Fonte normativa:** Master §6, §16 (ciclo di vita); §13 (costo storico).
- **Comportamento attuale:** Implementato: Fine vita: ore strutturali entro la vita (macchine), età inclusa l'annata d'acquisto (serbatoi); asset fermi in sede.
- **Alternativa:** —.
- **Impatto economico:** Costo d'annata e valore contabile degli asset; incide su utile, rating e DSCR. **Impatto sul gameplay:** Nessuna diretta.
- **Dipendenze:** —.
- **Raccomandazione:** Approvare.

### DEC-057 · M04 · classe C

- **Descrizione:** Dismissione solo a fine vita, serbatoi vuoti, residuo a costo una volta, rottamazione 0 (registrata il 2026-12-01; fonte di dettaglio `docs/M04_Decisioni_Progettuali.md`; stato nel registro: Interpretazione, da approvare; effetto: Reversibile, isolata nel codice M04).
- **Fonte normativa:** Master §6, §16 (ciclo di vita); §13 (costo storico).
- **Comportamento attuale:** Implementato: Dismissione solo a fine vita, serbatoi vuoti, residuo a costo una volta, rottamazione 0.
- **Alternativa:** Valore di rottamazione positivo.
- **Impatto economico:** Costo d'annata e valore contabile degli asset; incide su utile, rating e DSCR. **Impatto sul gameplay:** Limita cessioni e dismissioni.
- **Dipendenze:** —.
- **Raccomandazione:** Approvare: nessun valore di rottamazione nel Balance.

### DEC-058 · M04 · classe C

- **Descrizione:** Sostituzione: prezzo tecnico al livello senza premio, contatore storico invariato, 24 h reali, diritto monouso (registrata il 2026-12-01; fonte di dettaglio `docs/M04_Decisioni_Progettuali.md`; stato nel registro: Interpretazione, da approvare; effetto: Reversibile, isolata nel codice M04).
- **Fonte normativa:** Master §6, §16 (ciclo di vita); §13 (costo storico).
- **Comportamento attuale:** Implementato: Sostituzione: prezzo tecnico senza premio, contatore storico invariato, 24 h, diritto monouso.
- **Alternativa:** —.
- **Impatto economico:** Costo d'annata e valore contabile degli asset; incide su utile, rating e DSCR. **Impatto sul gameplay:** Nessuna diretta.
- **Dipendenze:** —.
- **Raccomandazione:** Approvare (P0-08 già approvato).

### DEC-127 · M07 · classe C

- **Descrizione:** Ammortamento lineare a chiusura d'annata (30 annate in proprietà, durata residua in affitto); gestione su cassa o debito `retail_opex` (registrata il 2026-12-07; fonte di dettaglio `docs/M07_S03_Decisioni.md` §3; stato nel registro: Interpretazione, da approvare; effetto: Reversibile).
- **Fonte normativa:** Master §6, §16 (ciclo di vita); §13 (costo storico).
- **Comportamento attuale:** Implementato: Retail: ammortamento lineare, 30 annate in proprietà, durata residua in affitto; opex su cassa o debito.
- **Alternativa:** —.
- **Impatto economico:** Costo d'annata e valore contabile degli asset; incide su utile, rating e DSCR. **Impatto sul gameplay:** Nessuna diretta.
- **Dipendenze:** —.
- **Raccomandazione:** Approvare (P0-17).

### DEC-159 · M08 · classe C

- **Descrizione:** Vita utile residua: edifici e silos/inox in annate; macchine a ore senza limite in annate (MIG-DISC-35) (registrata il 2026-12-07; fonte di dettaglio `docs/M08_S03_Decisioni_e_Discrepanze.md` §3; stato nel registro: Da approvare; effetto: Reversibile).
- **Fonte normativa:** Master §6, §16 (ciclo di vita); §13 (costo storico).
- **Comportamento attuale:** Implementato: Vita utile residua: edifici e serbatoi in annate; macchine a ore senza limite in annate (MIG-DISC-35).
- **Alternativa:** Limite in annate anche per le macchine.
- **Impatto economico:** Costo d'annata e valore contabile degli asset; incide su utile, rating e DSCR. **Impatto sul gameplay:** Nessuna diretta.
- **Dipendenze:** —.
- **Raccomandazione:** Approvare.

### DEC-172 · M09 · classe C

- **Descrizione:** Centro di ricerca come componente di una sede di proprietà: terreno su 1500, capex su 1520 ammortizzato a ogni chiusura, nessuna manutenzione edifici; sede con centro non cedibile (registrata il 2026-12-08; fonte di dettaglio `docs/M09_S02_Decisioni_e_Proposte.md` §2; stato nel registro: Da approvare; effetto: Reversibile).
- **Fonte normativa:** Master §6, §16 (ciclo di vita); §13 (costo storico).
- **Comportamento attuale:** Implementato: Centro di ricerca come componente della sede: 1500/1520, ammortizzato, nessuna manutenzione edifici; sede con centro non cedibile.
- **Alternativa:** Edificio autonomo cedibile.
- **Impatto economico:** Costo d'annata e valore contabile degli asset; incide su utile, rating e DSCR. **Impatto sul gameplay:** Limita cessioni e dismissioni.
- **Dipendenze:** —.
- **Raccomandazione:** Approvare.

### DEC-180 · M09 · classe C

- **Descrizione:** Vita finanziabile a ore da istantanee annue per macchina (registrata il 2026-12-08; fonte di dettaglio `docs/M09_S02_Decisioni_e_Proposte.md` §2; stato nel registro: Da approvare; effetto: Reversibile).
- **Fonte normativa:** Master §6, §16 (ciclo di vita); §13 (costo storico).
- **Comportamento attuale:** Implementato: Vita finanziabile a ore da istantanee annue per macchina.
- **Alternativa:** —.
- **Impatto economico:** Costo d'annata e valore contabile degli asset; incide su utile, rating e DSCR. **Impatto sul gameplay:** Nessuna diretta.
- **Dipendenze:** —.
- **Raccomandazione:** Approvare.

## G05 — Industria e trasformazione

Code, vasche, rese, travasi, linee di confezionamento.

Classi nel gruppo: B 2, C 3, D 4.

### DEC-042 · M04 · classe D

- **Descrizione:** Blend in serbatoio vuoto; conservazione inox ordinaria; servizio capitalizzato (registrata il 2026-12-01; fonte di dettaglio `docs/M04_Decisioni_Progettuali.md`; stato nel registro: Provvisoria (proprietario) 2026-12-01; effetto: Reversibile, isolata nel codice M04).
- **Fonte normativa:** Master §6–§8 (industria, ricette, qualità).
- **Comportamento attuale:** Implementato: Blend in serbatoio vuoto; conservazione inox ordinaria; servizio capitalizzato.
- **Alternativa:** Blend in serbatoio parziale.
- **Impatto economico:** Servizio nel costo del lotto. **Impatto sul gameplay:** Serve un serbatoio libero.
- **Dipendenze:** —.
- **Raccomandazione:** Confermare.

### DEC-048 · M04 · classe D

- **Descrizione:** Coda: capienza d'uscita prenotata al conferimento, rifiuto atomico senza capienza; un lavoro per famiglia e sede (registrata il 2026-12-01; fonte di dettaglio `docs/M04_Decisioni_Progettuali.md`; stato nel registro: Interpretazione, da approvare; effetto: Reversibile, isolata nel codice M04).
- **Fonte normativa:** Master §6–§8 (industria, ricette, qualità).
- **Comportamento attuale:** Implementato: Capienza d'uscita prenotata al conferimento, rifiuto atomico senza capienza; un lavoro per famiglia e sede.
- **Alternativa:** Coda senza prenotazione d'uscita.
- **Impatto economico:** nessuno. **Impatto sul gameplay:** Niente conferimenti oltre la capienza.
- **Dipendenze:** —.
- **Raccomandazione:** Approvare: evita merce senza destinazione.

### DEC-049 · M04 · classe D

- **Descrizione:** Vasche assegnate per cultivar, calibro e maturazione (prima parziali compatibili); una campagna per vasca per annata (registrata il 2026-12-01; fonte di dettaglio `docs/M04_Decisioni_Progettuali.md`; stato nel registro: Interpretazione, da approvare; effetto: Reversibile, isolata nel codice M04).
- **Fonte normativa:** Master §6–§8 (industria, ricette, qualità).
- **Comportamento attuale:** Implementato: Vasche per cultivar, calibro e maturazione; una campagna per vasca per annata.
- **Alternativa:** Vasche miste.
- **Impatto economico:** —. **Impatto sul gameplay:** Pianificazione delle vasche.
- **Dipendenze:** —.
- **Raccomandazione:** Approvare.

### DEC-050 · M04 · classe C

- **Descrizione:** Crivellatura: costo CR + lavaggio/selezione `mensa.wash_selection_eur_kg` (registrata il 2026-12-01; fonte di dettaglio `docs/M04_Decisioni_Progettuali.md`; stato nel registro: Interpretazione, da approvare; effetto: Reversibile, isolata nel codice M04).
- **Fonte normativa:** Master §6–§8 (industria, ricette, qualità).
- **Comportamento attuale:** Implementato: Crivellatura: costo CR + lavaggio/selezione `mensa.wash_selection_eur_kg`.
- **Alternativa:** Solo CR.
- **Impatto economico:** Costo per kg della mensa. **Impatto sul gameplay:** —.
- **Dipendenze:** —.
- **Raccomandazione:** Approvare: entrambe le voci sono nel registro.

### DEC-051 · M04 · classe B

- **Descrizione:** Secondarie: uscita nella stessa vasca, percorsi da `recipe_paths`, olio dagli inox al costo storico (registrata il 2026-12-01; fonte di dettaglio `docs/M04_Decisioni_Progettuali.md`; stato nel registro: Interpretazione, da approvare; effetto: Reversibile, isolata nel codice M04).
- **Fonte normativa:** Master §6–§8 (industria, ricette, qualità).
- **Comportamento attuale:** Implementato: Secondarie nella stessa vasca, percorsi da `recipe_paths`, olio dagli inox al costo storico.
- **Alternativa:** —.
- **Impatto economico:** —. **Impatto sul gameplay:** —.
- **Dipendenze:** —.
- **Raccomandazione:** Approvare.

### DEC-052 · M04 · classe B

- **Descrizione:** Californiana: WIP non commerciabile; CF→ST preventivabile, autorizzazione bloccata fino a M05 (registrata il 2026-12-01; fonte di dettaglio `docs/M04_Decisioni_Progettuali.md`; stato nel registro: Interpretazione, da approvare; effetto: Reversibile, isolata nel codice M04).
- **Fonte normativa:** Master §6–§8 (industria, ricette, qualità).
- **Comportamento attuale:** Implementato: Californiana: WIP non commerciabile; CF→ST preventivabile (autorizzazione sbloccata dalla 3.5.22.5).
- **Alternativa:** —.
- **Impatto economico:** —. **Impatto sul gameplay:** —.
- **Dipendenze:** P0-18 (chiuso) per DEC-052.
- **Raccomandazione:** Approvare; aggiornare il testo (blocco M05 superato).

### DEC-053 · M04 · classe C

- **Descrizione:** Molitura: resa per maturazione limitata a [0,08; 0,28], 0,916 kg/L, filtro 0,04 €/L facoltativo, lotto con salute, attesa e condizione frantoio (registrata il 2026-12-01; fonte di dettaglio `docs/M04_Decisioni_Progettuali.md`; stato nel registro: Interpretazione, da approvare; effetto: Reversibile, isolata nel codice M04).
- **Fonte normativa:** Master §6–§8 (industria, ricette, qualità).
- **Comportamento attuale:** Implementato: Resa per maturazione in [0,08; 0,28], 0,916 kg/L, filtro 0,04 €/L facoltativo.
- **Alternativa:** Altri limiti di resa.
- **Impatto economico:** Litri prodotti e ricavo per kg di olive. **Impatto sul gameplay:** —.
- **Dipendenze:** —.
- **Raccomandazione:** Confermare i limiti di resa (derivati dalle curve del registro).

### DEC-054 · M04 · classe C

- **Descrizione:** Travaso solo tra serbatoi dello stesso tipo, 0,01 €/kg o €/L capitalizzato, istantanea di qualità invariata; fusti/IBC con M05 (registrata il 2026-12-01; fonte di dettaglio `docs/M04_Decisioni_Progettuali.md`; stato nel registro: Interpretazione, da approvare; effetto: Reversibile, isolata nel codice M04).
- **Fonte normativa:** Master §6–§8 (industria, ricette, qualità).
- **Comportamento attuale:** Implementato: Travaso tra serbatoi dello stesso tipo, 0,01 €/kg o €/L capitalizzato; qualità invariata; fusti/IBC con M05.
- **Alternativa:** Travaso tra tipi diversi.
- **Impatto economico:** Costo di 0,01 €/unità (P0-04 approvato). **Impatto sul gameplay:** —.
- **Dipendenze:** —.
- **Raccomandazione:** Approvare.

### DEC-072 · M05 · classe D

- **Descrizione:** Confezionamento: una linea per famiglia con coda, confezioni intere, posti netti per lotto, contenitore svuotato = sporco (registrata il 2026-12-01; fonte di dettaglio `docs/M05_Decisioni_Progettuali.md`; stato nel registro: Interpretazione, da approvare; effetto: Reversibile, isolata nel codice M05).
- **Fonte normativa:** Master §6–§8 (industria, ricette, qualità).
- **Comportamento attuale:** Implementato: Una linea di confezionamento per famiglia con coda, confezioni intere, posti netti per lotto, contenitore svuotato = sporco.
- **Alternativa:** Linee parallele.
- **Impatto economico:** nessuno. **Impatto sul gameplay:** Throughput del confezionamento.
- **Dipendenze:** —.
- **Raccomandazione:** Approvare.

## G06 — Affitti

Canoni e fine locazione.

Classi nel gruppo: C 2.

### DEC-043 · M04 · classe C

- **Descrizione:** Affitto: canone anticipato a ogni annata, debito fornitori se manca cassa, disdetta a produzione vuota, deposito restituito (registrata il 2026-12-01; fonte di dettaglio `docs/M04_Decisioni_Progettuali.md`; stato nel registro: Provvisoria (proprietario) 2026-12-01; effetto: Reversibile, isolata nel codice M04).
- **Fonte normativa:** Master §6 (affitto NPC del complesso).
- **Comportamento attuale:** Canone anticipato a ogni annata, debito fornitori se manca cassa, disdetta a produzione vuota, deposito restituito.
- **Alternativa:** Canone frazionato.
- **Impatto economico:** Esborso concentrato all'apertura d'annata. **Impatto sul gameplay:** Disdetta solo a produzione ferma.
- **Dipendenze:** DEC-227.
- **Raccomandazione:** Confermare.

### DEC-128 · M07 · classe C

- **Descrizione:** Fine locazione: residuo a 5950, stock al magazzino della sede; cantiere in corso → prenotazione liberata (registrata il 2026-12-07; fonte di dettaglio `docs/M07_S03_Decisioni.md` §3; stato nel registro: Interpretazione, da approvare; effetto: Reversibile).
- **Fonte normativa:** Master §10 (3.5.22.9 retail in affitto).
- **Comportamento attuale:** Fine locazione: residuo a 5950, stock alla sede, cantiere liberato.
- **Alternativa:** —.
- **Impatto economico:** Perdita del residuo non ammortizzato. **Impatto sul gameplay:** nessuno.
- **Dipendenze:** P0-17.
- **Raccomandazione:** Approvare (applicazione di P0-17).

## G07 — Magazzino, packaging e fornitori

Prezzi del packaging, sconti, spazio, scadenze.

Classi nel gruppo: A 1, B 2, C 4, D 1.

### DEC-061 · M05 · classe C

- **Descrizione:** Credito e minimi fornitore pending: liquidità propria prenotata all'ordine, pagamento alla consegna, nessun minimo (registrata il 2026-12-01; fonte di dettaglio `docs/M05_Decisioni_Progettuali.md`; stato nel registro: Interpretazione, da approvare; effetto: Reversibile, isolata nel codice M05).
- **Fonte normativa:** Master §9 (credito fornitori, minimi SKU).
- **Comportamento attuale:** Credito fornitori attivo da P0-13 (3.5.22.6); nessun minimo d'ordine (P0-14 pending).
- **Alternativa:** —.
- **Impatto economico:** —. **Impatto sul gameplay:** Ordini di qualsiasi taglia.
- **Dipendenze:** P0-14.
- **Raccomandazione:** Chiudere la parte «credito» come superata da P0-13; mantenere solo «nessun minimo» legata a P0-14.

### DEC-062 · M05 · classe C

- **Descrizione:** Packaging: prezzo base × fascia fornitore come costo a destino; nessun costo di tratta senza matrice (registrata il 2026-12-01; fonte di dettaglio `docs/M05_Decisioni_Progettuali.md`; stato nel registro: Interpretazione, da approvare; effetto: Reversibile, isolata nel codice M05).
- **Fonte normativa:** Master §9 (trasporto con matrice).
- **Comportamento attuale:** Packaging: prezzo base × fascia fornitore come costo a destino; nessun costo di tratta.
- **Alternativa:** Costo di tratta dalla matrice.
- **Impatto economico:** Packaging senza trasporto: costo sottostimato fino a P0-09. **Impatto sul gameplay:** —.
- **Dipendenze:** P0-09.
- **Raccomandazione:** Approvare in via transitoria; rivedere con P0-09.

### DEC-063 · M05 · classe C

- **Descrizione:** Sconto packaging per SKU sull'ordine (nodi del registro), mai cumulato; nessuno sconto per fusti e IBC (registrata il 2026-12-01; fonte di dettaglio `docs/M05_Decisioni_Progettuali.md`; stato nel registro: Interpretazione, da approvare; effetto: Reversibile, isolata nel codice M05).
- **Fonte normativa:** Master §9 (sconto pertinente non cumulato).
- **Comportamento attuale:** Sconto per SKU sull'ordine dai nodi del registro, mai cumulato; nessuno sconto per fusti e IBC.
- **Alternativa:** Sconto su fusti/IBC.
- **Impatto economico:** Sconti quantità. **Impatto sul gameplay:** Incentivo a ordini grandi.
- **Dipendenze:** —.
- **Raccomandazione:** Approvare.

### DEC-064 · M05 · classe D

- **Descrizione:** Posti pallet per SKU (ceil), prenotazione del solo aumento all'ordine, occupazione alla consegna; fusti e IBC fuori dal magazzino (registrata il 2026-12-01; fonte di dettaglio `docs/M05_Decisioni_Progettuali.md`; stato nel registro: Interpretazione, da approvare; effetto: Reversibile, isolata nel codice M05).
- **Fonte normativa:** Master §7 (capienza).
- **Comportamento attuale:** Posti pallet per SKU (ceil), prenotazione all'ordine, occupazione alla consegna; fusti/IBC fuori magazzino.
- **Alternativa:** —.
- **Impatto economico:** nessuno. **Impatto sul gameplay:** Spazio di magazzino.
- **Dipendenze:** MIG-DISC-23.
- **Raccomandazione:** Approvare.

### DEC-066 · M05 · classe A

- **Descrizione:** Stati merci: disponibile, riservato, in lavorazione, in transito (ordini non ancora lotti) (registrata il 2026-12-01; fonte di dettaglio `docs/M05_Decisioni_Progettuali.md`; stato nel registro: Interpretazione, da approvare; effetto: Reversibile, isolata nel codice M05).
- **Fonte normativa:** Master §7.
- **Comportamento attuale:** Stati: disponibile, riservato, in lavorazione, in transito.
- **Alternativa:** —.
- **Impatto economico:** nessuno. **Impatto sul gameplay:** nessuno.
- **Dipendenze:** —.
- **Raccomandazione:** Approvare.

### DEC-067 · M05 · classe C

- **Descrizione:** Scadenze mensa: sconto per mese iniziato oltre soglia, scadenza blocca l'uso, scarto contabile manuale una volta (registrata il 2026-12-01; fonte di dettaglio `docs/M05_Decisioni_Progettuali.md`; stato nel registro: Interpretazione, da approvare; effetto: Reversibile, isolata nel codice M05).
- **Fonte normativa:** Master §7 (shelf-life).
- **Comportamento attuale:** Sconto per mese oltre soglia, scadenza blocca l'uso, scarto contabile manuale una volta.
- **Alternativa:** Scarto automatico alla scadenza.
- **Impatto economico:** Svalutazione delle scorte. **Impatto sul gameplay:** Gestione delle scadenze.
- **Dipendenze:** —.
- **Raccomandazione:** Approvare.

### DEC-068 · M05 · classe B

- **Descrizione:** Distinta IM/CF con costo storico FIFO dalle scorte reali; autorizzazione ancora bloccata da P0-18 (registrata il 2026-12-01; fonte di dettaglio `docs/M05_Decisioni_Progettuali.md`; stato nel registro: Interpretazione, da approvare; autorizzazione sbloccata dalla 3.5.22.5 (P0-18); effetto: Reversibile, isolata nel codice M05).
- **Fonte normativa:** Balance P0-18 (3.5.22.5).
- **Comportamento attuale:** Distinta IM/CF a costo storico FIFO; autorizzazione sbloccata dalla 3.5.22.5.
- **Alternativa:** —.
- **Impatto economico:** nessuno. **Impatto sul gameplay:** nessuno.
- **Dipendenze:** —.
- **Raccomandazione:** Approvare (verificata).

### DEC-070 · M05 · classe B

- **Descrizione:** Olio confezionato: dark_bottle/tin/drum_ibc; mensa: chiavi di format_expiry_month per formato e referenza, limite più breve (registrata il 2026-12-01; fonte di dettaglio `docs/M05_Decisioni_Progettuali.md`; stato nel registro: Interpretazione, da approvare; verificata 2026-12-01 (decorrenza dal trattamento, limite più breve, blocco FORMAT_EXPIRY); effetto: Reversibile, isolata nel codice M05).
- **Fonte normativa:** Balance `oil.pack_expiry_month`, `mensa.format_expiry_month`.
- **Comportamento attuale:** Scadenza dal trattamento, limite più breve, blocco FORMAT_EXPIRY.
- **Alternativa:** —.
- **Impatto economico:** nessuno. **Impatto sul gameplay:** nessuno.
- **Dipendenze:** —.
- **Raccomandazione:** Approvare (verificata).

## G08 — Mercato P2P e aste di asset

Regole operative del marketplace e delle aste, legate a P0-09, P0-12, P0-22, P0-25.

Classi nel gruppo: A 3, B 2, C 1, D 8.

### DEC-073 · M06 · classe B

- **Descrizione:** Tratte eseguibili: solo fresco nello stesso distretto finché P0-09 è pending (registrata il 2026-12-01; fonte di dettaglio `docs/M06_Decisioni_Progettuali.md`; stato nel registro: Interpretazione, da approvare; effetto: Reversibile, isolata nel codice M06).
- **Fonte normativa:** Master §9 («nessuna tariffa inventata»).
- **Comportamento attuale:** Solo fresco nello stesso distretto eseguibile.
- **Alternativa:** —.
- **Impatto economico:** Nessun commercio interdistrettuale. **Impatto sul gameplay:** Mercato locale.
- **Dipendenze:** P0-09.
- **Raccomandazione:** Chiudere quando P0-09 sarà approvato; oggi è applicazione diretta della regola.

### DEC-074 · M06 · classe A

- **Descrizione:** Ricavo e COGS alla partenza, incasso immediato; conti per famiglia, residuo del contenitore ceduto nel COGS (registrata il 2026-12-01; fonte di dettaglio `docs/M06_Decisioni_Progettuali.md`; stato nel registro: Interpretazione, da approvare; effetto: Reversibile, isolata nel codice M06).
- **Fonte normativa:** Master §11.
- **Comportamento attuale:** Ricavo e COGS alla partenza, incasso immediato; residuo del contenitore ceduto nel COGS.
- **Alternativa:** —.
- **Impatto economico:** Tempistica dei ricavi P2P. **Impatto sul gameplay:** nessuno.
- **Dipendenze:** —.
- **Raccomandazione:** Approvare.

### DEC-075 · M06 · classe C

- **Descrizione:** Fee merce a carico del venditore; trasporto a carico del compratore, capitalizzato nel lotto (registrata il 2026-12-01; fonte di dettaglio `docs/M06_Decisioni_Progettuali.md`; stato nel registro: Interpretazione, da approvare; effetto: Reversibile, isolata nel codice M06).
- **Fonte normativa:** Master §11 (commissione `p2p_fee_goods`; trasporto al compratore).
- **Comportamento attuale:** Fee merce al venditore (0%); trasporto al compratore capitalizzato.
- **Alternativa:** Fee all'acquirente come per gli asset.
- **Impatto economico:** Nessun effetto finché la fee merci è 0. **Impatto sul gameplay:** —.
- **Dipendenze:** —.
- **Raccomandazione:** Approvare; nota: per gli asset la fee è a carico dell'acquirente (3.5.22.7), per le merci il Master non indica il soggetto.

### DEC-076 · M06 · classe D

- **Descrizione:** Un lotto per offerta, una offerta attiva per lotto, unità minima per tipo di merce, acquisto parziale per multipli (registrata il 2026-12-01; fonte di dettaglio `docs/M06_Decisioni_Progettuali.md`; stato nel registro: Interpretazione, da approvare; effetto: Reversibile, isolata nel codice M06).
- **Fonte normativa:** Master §11 (unità minima).
- **Comportamento attuale:** Un lotto per offerta, una offerta attiva per lotto, acquisto parziale per multipli dell'unità.
- **Alternativa:** Più offerte per lotto a prezzi diversi.
- **Impatto economico:** nessuno. **Impatto sul gameplay:** Struttura del listino.
- **Dipendenze:** —.
- **Raccomandazione:** Approvare.

### DEC-077 · M06 · classe D

- **Descrizione:** Contenitore ceduto (proprietà e residuo al compratore) o a rendere (custodia presso la controparte, obbligo alla consegna) (registrata il 2026-12-01; fonte di dettaglio `docs/M06_Decisioni_Progettuali.md`; stato nel registro: Interpretazione, da approvare; effetto: Reversibile, isolata nel codice M06).
- **Fonte normativa:** Master §11, §7 (contenitori).
- **Comportamento attuale:** Contenitore ceduto o a rendere con obbligo di reso.
- **Alternativa:** Solo contenitore ceduto.
- **Impatto economico:** Costo del contenitore nel prezzo. **Impatto sul gameplay:** Gestione dei resi.
- **Dipendenze:** DEC-078.
- **Raccomandazione:** Approvare.

### DEC-078 · M06 · classe D

- **Descrizione:** Reso del contenitore a rendere: slot giovedì 20:00 UTC dopo lo svuotamento, trasporto del compratore via preventivo, altrimenti bloccato (registrata il 2026-12-01; fonte di dettaglio `docs/M06_Decisioni_Progettuali.md`; stato nel registro: Interpretazione, da approvare; effetto: Reversibile, isolata nel codice M06).
- **Fonte normativa:** Master §2 (P0-20 giovedì 20:00 UTC).
- **Comportamento attuale:** Reso al giovedì 20:00 UTC dopo lo svuotamento, trasporto del compratore; senza preventivo bloccato.
- **Alternativa:** —.
- **Impatto economico:** Costo del reso. **Impatto sul gameplay:** Resi verso aziende bloccati senza matrice.
- **Dipendenze:** P0-09.
- **Raccomandazione:** Approvare.

### DEC-079 · M06 · classe D

- **Descrizione:** Anti-wash provvisorio: bloccati auto-scambio e aziende con membri comuni (registrata il 2026-12-01; fonte di dettaglio `docs/M06_Decisioni_Progettuali.md`; stato nel registro: Interpretazione, da approvare; effetto: Reversibile, isolata nel codice M06).
- **Fonte normativa:** Master §11 (self-trade, circolari).
- **Comportamento attuale:** Bloccati auto-scambio e aziende con membri comuni.
- **Alternativa:** Soglie statistiche (P0-25).
- **Impatto economico:** nessuno. **Impatto sul gameplay:** Impedisce i trasferimenti di ricchezza più evidenti.
- **Dipendenze:** P0-25.
- **Raccomandazione:** Approvare come presidio minimo; resta aperto P0-25.

### DEC-080 · M06 · classe A

- **Descrizione:** Nessun TTL del preventivo; revalidazione del totale al commit (QUOTE_EXPIRED) (registrata il 2026-12-01; fonte di dettaglio `docs/M06_Decisioni_Progettuali.md`; stato nel registro: Interpretazione, da approvare; effetto: Reversibile, isolata nel codice M06).
- **Fonte normativa:** Master §9 (preventivo verificato al commit).
- **Comportamento attuale:** Nessun TTL; revalidazione del totale al commit (QUOTE_EXPIRED).
- **Alternativa:** TTL di 1 h (P0-22).
- **Impatto economico:** nessuno. **Impatto sul gameplay:** Preventivo può cambiare al commit.
- **Dipendenze:** P0-22.
- **Raccomandazione:** Approvare come transitoria.

### DEC-081 · M06 · classe A

- **Descrizione:** UI M06-S01: OE-005/023/024; OE-075/076 come azioni bloccate dichiarate con API operative (registrata il 2026-12-01; fonte di dettaglio `docs/M06_Decisioni_Progettuali.md`; stato nel registro: Interpretazione, da approvare; effetto: Reversibile, isolata nel codice M06).
- **Fonte normativa:** UX Registry.
- **Comportamento attuale:** OE-075/076 come azioni bloccate dichiarate con API operative.
- **Alternativa:** —.
- **Impatto economico:** nessuno. **Impatto sul gameplay:** nessuno.
- **Dipendenze:** P0-09.
- **Raccomandazione:** Approvare.

### DEC-083 · M06 · classe B

- **Descrizione:** Nessuna offerta NPC finché P0-12 è pending; formula di equilibrio non collegata (registrata il 2026-12-01; fonte di dettaglio `docs/M06_Decisioni_Progettuali.md`; stato nel registro: Interpretazione, da approvare; effetto: Reversibile, isolata nel codice M06).
- **Fonte normativa:** Master §9 (seed da calibrare, niente disponibilità infinita).
- **Comportamento attuale:** Nessuna offerta NPC; formula di equilibrio presente ma non collegata.
- **Alternativa:** Pool individuale D0 = O0 (proposta M06).
- **Impatto economico:** Nessun acquisto NPC di merce. **Impatto sul gameplay:** Filiera senza acquisti esterni.
- **Dipendenze:** P0-12.
- **Raccomandazione:** Duplicato operativo di P0-12: chiudere con la decisione P0-12.

### DEC-094 · M06 · classe D

- **Descrizione:** Impianti industriali non all'asta: trasporto e reinstallazione senza P0-09 né costi di installazione (registrata il 2026-12-02; fonte di dettaglio `docs/M06_S02_S03_Decisioni.md`; stato nel registro: Interpretazione, da approvare; effetto: Reversibile, isolata nel codice M06).
- **Fonte normativa:** Master §11 (aste di asset).
- **Comportamento attuale:** Implementato: Impianti industriali esclusi dalle aste (trasporto e reinstallazione non normati).
- **Alternativa:** Aste con costi di reinstallazione da approvare.
- **Impatto economico:** —. **Impatto sul gameplay:** Niente mercato dell'usato industriale.
- **Dipendenze:** P0-09 per DEC-094.
- **Raccomandazione:** Approvare in via transitoria; rivedere con P0-09.

### DEC-099 · M06 · classe D

- **Descrizione:** Vincoli dell'acquirente (limite sedi, livelli sbloccati) al rilancio e alla chiusura; HQ se assente (registrata il 2026-12-02; fonte di dettaglio `docs/M06_S02_S03_Decisioni.md`; stato nel registro: Interpretazione, da approvare; effetto: Reversibile, isolata nel codice M06).
- **Fonte normativa:** Master §11 (aste di asset).
- **Comportamento attuale:** Implementato: Vincoli dell'acquirente (limite sedi, livelli) verificati al rilancio e alla chiusura; HQ se assente.
- **Alternativa:** Verifica solo alla chiusura.
- **Impatto economico:** —. **Impatto sul gameplay:** Rilanci non ammessi se non idonei.
- **Dipendenze:** P0-09 per DEC-094.
- **Raccomandazione:** Approvare.

### DEC-100 · M06 · classe D

- **Descrizione:** Il miglior offerente non rilancia su sé stesso (registrata il 2026-12-02; fonte di dettaglio `docs/M06_S02_S03_Decisioni.md`; stato nel registro: Interpretazione, da approvare; effetto: Reversibile, isolata nel codice M06).
- **Fonte normativa:** Master §11 (aste di asset).
- **Comportamento attuale:** Implementato: Il miglior offerente non rilancia su sé stesso.
- **Alternativa:** Rilancio consentito.
- **Impatto economico:** —. **Impatto sul gameplay:** Nessuna auto-asta.
- **Dipendenze:** P0-09 per DEC-094.
- **Raccomandazione:** Approvare.

### DEC-101 · M06 · classe D

- **Descrizione:** Nessun anti-snipe per le aste di asset (§12 solo commesse) (registrata il 2026-12-02; fonte di dettaglio `docs/M06_S02_S03_Decisioni.md`; stato nel registro: Interpretazione, da approvare; effetto: Reversibile, isolata nel codice M06).
- **Fonte normativa:** Master §11 (aste di asset).
- **Comportamento attuale:** Implementato: Nessun anti-snipe per le aste di asset.
- **Alternativa:** Anti-snipe come per le commesse.
- **Impatto economico:** —. **Impatto sul gameplay:** Aste di asset chiudono all'ora fissata.
- **Dipendenze:** P0-09 per DEC-094.
- **Raccomandazione:** Approvare.

## G09 — Commerciale, clienti e retail

Reputazione, bacino, B2B, centro vendita, commissioni.

Classi nel gruppo: B 4, C 4, D 9, S 1.

### DEC-102 · M07 · classe C

- **Descrizione:** Reputazione non ancora tracciata: commercial.rep_initial fino al CRM (registrata il 2026-12-02; fonte di dettaglio `docs/M07_S01_Decisioni.md`; stato nel registro: Interpretazione, da approvare; effetto: Reversibile, isolata nel codice M07).
- **Fonte normativa:** Master §10 (reputazione da medie mobili).
- **Comportamento attuale:** Reputazione fissa a `commercial.rep_initial`.
- **Alternativa:** Tracciamento per azienda dalle vendite.
- **Impatto economico:** Conversione campagne a reputazione costante. **Impatto sul gameplay:** Nessun premio alla qualità del servizio.
- **Dipendenze:** —.
- **Raccomandazione:** Rinviare a M12-B: implementare il tracciamento con i pesi già nel registro.

### DEC-103 · M07 · classe D

- **Descrizione:** Brand e awareness 0 in S01: Premium e Luxury non idonei (registrata il 2026-12-02; fonte di dettaglio `docs/M07_S01_Decisioni.md`; stato nel registro: Interpretazione, da approvare; effetto: Reversibile, isolata nel codice M07).
- **Fonte normativa:** Master §10.
- **Comportamento attuale:** Brand e awareness 0: Premium e Luxury non idonei.
- **Alternativa:** —.
- **Impatto economico:** Nessun accesso ai segmenti alti. **Impatto sul gameplay:** Segmenti chiusi.
- **Dipendenze:** Campagne Brand (MIG-DISC-28).
- **Raccomandazione:** Approvare in via transitoria.

### DEC-104 · M07 · classe D

- **Descrizione:** Referenza attivabile solo con prodotto reale libero; il catalogo non riserva né vende (registrata il 2026-12-02; fonte di dettaglio `docs/M07_S01_Decisioni.md`; stato nel registro: Interpretazione, da approvare; effetto: Reversibile, isolata nel codice M07).
- **Fonte normativa:** Master §10 (niente vendite di prodotto non catalogato).
- **Comportamento attuale:** Referenza attivabile solo con prodotto reale libero.
- **Alternativa:** —.
- **Impatto economico:** nessuno. **Impatto sul gameplay:** —.
- **Dipendenze:** —.
- **Raccomandazione:** Approvare (applicazione diretta).

### DEC-105 · M07 · classe S

- **Descrizione:** Domanda solo come intervallo per tipo di cliente finché P0-15 è pendente; un bacino per distretto (registrata il 2026-12-02; fonte di dettaglio `docs/M07_S01_Decisioni.md`; stato nel registro: Interpretazione, da approvare; effetto: Reversibile, isolata nel codice M07).
- **Fonte normativa:** Master §10; Balance P0-15 (3.5.22.9).
- **Comportamento attuale:** Superata: bacino con taglie e fabbisogni approvato (P0-15) e implementato (DEC-119…121).
- **Alternativa:** —.
- **Impatto economico:** —. **Impatto sul gameplay:** —.
- **Dipendenze:** P0-15 chiuso.
- **Raccomandazione:** Chiudere come superata.

### DEC-106 · M07 · classe D

- **Descrizione:** Fattore geografico: valore scelto dal giocatore tra quelli del registro, livelli da nominare (MIG-DISC-24) (registrata il 2026-12-02; fonte di dettaglio `docs/M07_S01_Decisioni.md`; stato nel registro: Interpretazione, da approvare; effetto: Reversibile, isolata nel codice M07).
- **Fonte normativa:** Balance `commercial.geo_factor` (livelli senza nome).
- **Comportamento attuale:** Il giocatore sceglie il fattore tra i valori del registro.
- **Alternativa:** Associare i livelli a locale/regionale/nazionale/….
- **Impatto economico:** CPC della campagna. **Impatto sul gameplay:** Scelta libera del costo.
- **Dipendenze:** MIG-DISC-24.
- **Raccomandazione:** Decisione del proprietario: nominare i cinque livelli (chiude anche MIG-DISC-24).

### DEC-107 · M07 · classe B

- **Descrizione:** channel_commission del Master = packaging.commission del Balance (MIG-DISC-25) (registrata il 2026-12-02; fonte di dettaglio `docs/M07_S01_Decisioni.md`; stato nel registro: Interpretazione, da approvare; effetto: Reversibile, isolata nel codice M07).
- **Fonte normativa:** Master §9 / Balance `packaging.commission`.
- **Comportamento attuale:** Stessa grandezza con nomi diversi.
- **Alternativa:** —.
- **Impatto economico:** nessuno. **Impatto sul gameplay:** nessuno.
- **Dipendenze:** MIG-DISC-25.
- **Raccomandazione:** Approvare e chiudere MIG-DISC-25.

### DEC-112 · M07 · classe D

- **Descrizione:** Capienza CRM = somma degli uffici delle sedi attive (HQ inclusa) (registrata il 2026-12-02; fonte di dettaglio `docs/M07_S02_Decisioni.md`; stato nel registro: Interpretazione, da approvare; effetto: Reversibile, isolata nel codice M07).
- **Fonte normativa:** Master §10 (uffici locali, HQ).
- **Comportamento attuale:** Capienza CRM = somma uffici delle sedi attive.
- **Alternativa:** Solo HQ.
- **Impatto economico:** nessuno. **Impatto sul gameplay:** Più sedi, più capienza.
- **Dipendenze:** —.
- **Raccomandazione:** Approvare.

### DEC-113 · M07 · classe D

- **Descrizione:** Assunzione agenti bloccata finché P0-15 è sospeso (nessun costo senza effetti) (registrata il 2026-12-02; fonte di dettaglio `docs/M07_S02_Decisioni.md`; stato nel registro: Interpretazione, da approvare; effetto: Reversibile, isolata nel codice M07).
- **Fonte normativa:** Master §10 (agenti).
- **Comportamento attuale:** Assunzione agenti bloccata (acquisizione dei prospect non implementata).
- **Alternativa:** Attivare gli agenti con le tabelle `commercial.agents`.
- **Impatto economico:** Nessun costo d'agente. **Impatto sul gameplay:** Canale agenti chiuso.
- **Dipendenze:** Modello dei prospect (MIG-DISC-28).
- **Raccomandazione:** Aggiornare il motivo (P0-15 chiuso) e rinviare a M12-B.

### DEC-114 · M07 · classe D

- **Descrizione:** Riserve B2B: riallocazione completa a ogni accettazione, riordino e nuovo output; lotti FEFO/FIFO; copertura parziale riservata (registrata il 2026-12-02; fonte di dettaglio `docs/M07_S02_Decisioni.md`; stato nel registro: Interpretazione, da approvare; effetto: Reversibile, isolata nel codice M07).
- **Fonte normativa:** Master §10 (riserva output per priorità).
- **Comportamento attuale:** Riallocazione completa a ogni evento; FEFO/FIFO; copertura parziale riservata.
- **Alternativa:** Riallocazione solo su richiesta.
- **Impatto economico:** nessuno. **Impatto sul gameplay:** Coda ordini guidata dal giocatore.
- **Dipendenze:** —.
- **Raccomandazione:** Approvare.

### DEC-115 · M07 · classe C

- **Descrizione:** Penalità B2B mostrate, non registrate automaticamente in S02 (nessuna spedizione possibile, P0-09); registrazione con OE-085 (registrata il 2026-12-02; fonte di dettaglio `docs/M07_S02_Decisioni.md`; stato nel registro: Interpretazione, da approvare; effetto: Reversibile, isolata nel codice M07).
- **Fonte normativa:** Master §10 (penalità a scaglioni).
- **Comportamento attuale:** Penalità mostrate, non registrate (nessuna spedizione).
- **Alternativa:** —.
- **Impatto economico:** Nessuna penalità reale. **Impatto sul gameplay:** —.
- **Dipendenze:** P0-09.
- **Raccomandazione:** Approvare transitoria; registrazione con le spedizioni.

### DEC-119 · M07 · classe B

- **Descrizione:** Bacino: privati in tre coorti con `headcount`, B2B individuali; generazione per distretto al primo uso, deterministica e idempotente (registrata il 2026-12-07; fonte di dettaglio `docs/M07_S03_Decisioni.md` §3; stato nel registro: Interpretazione, da approvare; effetto: Reversibile, isolata nel codice M07).
- **Fonte normativa:** Master §10; P0-15.
- **Comportamento attuale:** Privati in coorti, B2B individuali, bacino deterministico al primo uso.
- **Alternativa:** —.
- **Impatto economico:** nessuno. **Impatto sul gameplay:** nessuno.
- **Dipendenze:** —.
- **Raccomandazione:** Approvare.

### DEC-120 · M07 · classe C

- **Descrizione:** Domanda per annata piena a ogni annata, senza riporto; consumo idempotente per fonte (registrata il 2026-12-07; fonte di dettaglio `docs/M07_S03_Decisioni.md` §3; stato nel registro: Interpretazione, da approvare; effetto: Reversibile).
- **Fonte normativa:** Master §10 (nessun riporto).
- **Comportamento attuale:** Domanda annuale piena, senza riporto; consumo idempotente.
- **Alternativa:** —.
- **Impatto economico:** Ricavi massimi per annata limitati dal bacino. **Impatto sul gameplay:** —.
- **Dipendenze:** —.
- **Raccomandazione:** Approvare (applicazione diretta).

### DEC-121 · M07 · classe D

- **Descrizione:** Fabbisogno impegnato all'accettazione B2B (intero o blocco `CUSTOMER_NEED_EXHAUSTED`), lock sulla riga annuale (registrata il 2026-12-07; fonte di dettaglio `docs/M07_S03_Decisioni.md` §3; stato nel registro: Interpretazione, da approvare; effetto: Reversibile).
- **Fonte normativa:** Master §10.
- **Comportamento attuale:** Fabbisogno impegnato all'accettazione B2B, intero o rifiuto.
- **Alternativa:** Accettazione parziale.
- **Impatto economico:** nessuno. **Impatto sul gameplay:** Ordini B2B tutto o niente.
- **Dipendenze:** —.
- **Raccomandazione:** Approvare.

### DEC-122 · M07 · classe B

- **Descrizione:** Gruppo di aggregazione referenza#canale#distretto#Qmin#contratto, finestra 24 h dal primo ordine, esito senza arrotondamento (registrata il 2026-12-07; fonte di dettaglio `docs/M07_S03_Decisioni.md` §3; stato nel registro: Interpretazione, da approvare; effetto: Reversibile).
- **Fonte normativa:** Master §10; P0-16.
- **Comportamento attuale:** Gruppo di aggregazione e finestra 24 h.
- **Alternativa:** —.
- **Impatto economico:** nessuno. **Impatto sul gameplay:** nessuno.
- **Dipendenze:** —.
- **Raccomandazione:** Approvare.

### DEC-125 · M07 · classe C

- **Descrizione:** Vendita al tick del centro sulla domanda delle coorti dei privati, condivisa con l'e-commerce; 1110 e riscossione senza secondo ricavo (registrata il 2026-12-07; fonte di dettaglio `docs/M07_S03_Decisioni.md` §3; stato nel registro: Interpretazione, da approvare; effetto: Reversibile).
- **Fonte normativa:** Master §10 (bacino privati condiviso diretto/ecommerce).
- **Comportamento attuale:** Vendita al tick sulla domanda dei privati; 1110 senza secondo ricavo.
- **Alternativa:** —.
- **Impatto economico:** Ricavi retail. **Impatto sul gameplay:** —.
- **Dipendenze:** MIG-DISC-27 (C_ref).
- **Raccomandazione:** Approvare; la vendita resta bloccata da MIG-DISC-27.

### DEC-126 · M07 · classe D

- **Descrizione:** Un centro per sede; stock in ubicazione `retail_center` con capienza dal livello (registrata il 2026-12-07; fonte di dettaglio `docs/M07_S03_Decisioni.md` §3; stato nel registro: Interpretazione, da approvare; effetto: Reversibile).
- **Fonte normativa:** Master §10 (quarto edificio).
- **Comportamento attuale:** Un centro per sede; stock in `retail_center`.
- **Alternativa:** Più centri per sede.
- **Impatto economico:** nessuno. **Impatto sul gameplay:** Un punto vendita per sede.
- **Dipendenze:** —.
- **Raccomandazione:** Approvare.

### DEC-129 · M07 · classe D

- **Descrizione:** S03: fiere, BIO/DOP e certificazioni astratte consultabili con preventivi dal registro, conferme bloccate con motivo (registrata il 2026-12-07; fonte di dettaglio `docs/M07_S03_Decisioni.md` §3; stato nel registro: Interpretazione, da approvare; effetto: Reversibile).
- **Fonte normativa:** Master §10 (fiere, BIO/DOP).
- **Comportamento attuale:** Consultazione con preventivi, conferme bloccate.
- **Alternativa:** —.
- **Impatto economico:** nessuno. **Impatto sul gameplay:** Funzioni non giocabili.
- **Dipendenze:** MIG-DISC-28/29/30.
- **Raccomandazione:** Approvare transitoria.

### DEC-130 · M08 · classe B

- **Descrizione:** Commissione HoReCa con l'aliquota `packaging.commission.HoReCa_agent` (stessa corrispondenza del catalogo) (registrata il 2026-12-07; fonte di dettaglio `docs/M08_S01_Analisi_e_Proposte.md` §8; stato nel registro: Interpretazione, da approvare; effetto: Reversibile).
- **Fonte normativa:** Balance `packaging.commission.HoReCa_agent`.
- **Comportamento attuale:** Aliquota HoReCa da `HoReCa_agent`.
- **Alternativa:** —.
- **Impatto economico:** nessuno. **Impatto sul gameplay:** nessuno.
- **Dipendenze:** DEC-107.
- **Raccomandazione:** Approvare.

## G10 — Credito bancario e finanziamenti

Stati del credito, rate, startup, beni gravati.

Classi nel gruppo: C 9, D 6.

### DEC-135 · M08 · classe D

- **Descrizione:** Finalità → prodotto di credito; `grove_renewal` senza prodotto (bloccato) (registrata il 2026-12-07; fonte di dettaglio `docs/M08_S01_Analisi_e_Proposte.md` §8; stato nel registro: Da approvare; effetto: Reversibile).
- **Fonte normativa:** Master §13 (credito, rating, piani).
- **Comportamento attuale:** Implementato: Finalità → prodotto di credito; rinnovo uliveto senza prodotto (bloccato).
- **Alternativa:** Prodotto per il rinnovo.
- **Impatto economico:** —. **Impatto sul gameplay:** Rinnovo solo con liquidità propria.
- **Dipendenze:** —.
- **Raccomandazione:** Decisione del proprietario: associare `grove_renewal` a un prodotto o confermare il blocco.

### DEC-142 · M08 · classe C

- **Descrizione:** Finanziamento: impegno nel cap, quota propria prenotata sulla liquidità propria, erogazione al fornitore al completamento, rate per annata reale, ultima rata di chiusura (registrata il 2026-12-07; fonte di dettaglio `docs/M08_S02_Proposte.md` §6; stato nel registro: Da approvare; effetto: Reversibile).
- **Fonte normativa:** Master §13 (credito, rating, piani).
- **Comportamento attuale:** Implementato: Impegno nel cap, quota propria prenotata, erogazione al completamento, rate per annata reale.
- **Alternativa:** Erogazione all'approvazione.
- **Impatto economico:** Tempistica della liquidità. **Impatto sul gameplay:** —.
- **Dipendenze:** —.
- **Raccomandazione:** Approvare.

### DEC-143 · M08 · classe C

- **Descrizione:** Rata non pagabile: scaduta, un tentativo a fine grace, poi scaduta per M08-S03; pagamento su richiesta; nessuna mora (registrata il 2026-12-07; fonte di dettaglio `docs/M08_S02_Proposte.md` §6; stato nel registro: Da approvare; effetto: Reversibile).
- **Fonte normativa:** Master §13 (credito, rating, piani).
- **Comportamento attuale:** Implementato: Rata non pagabile: scaduta, tentativo a fine grace, nessuna mora.
- **Alternativa:** Interessi di mora.
- **Impatto economico:** Nessuna mora: costo del ritardo solo su rating e stato. **Impatto sul gameplay:** —.
- **Dipendenze:** —.
- **Raccomandazione:** Approvare: il Master non prevede mora.

### DEC-144 · M08 · classe C

- **Descrizione:** Rimborso anticipato: residuo + rate scadute + interessi pro rata (v3.5.21) + penale da parametro (0) (registrata il 2026-12-07; fonte di dettaglio `docs/M08_S02_Proposte.md` §6; stato nel registro: Da approvare; effetto: Reversibile).
- **Fonte normativa:** Master §13 (credito, rating, piani).
- **Comportamento attuale:** Implementato: Rimborso anticipato: residuo + scadute + interessi pro rata + penale (0).
- **Alternativa:** Penale positiva.
- **Impatto economico:** Estinzione anticipata conveniente. **Impatto sul gameplay:** —.
- **Dipendenze:** —.
- **Raccomandazione:** Approvare.

### DEC-150 · M08 · classe C

- **Descrizione:** Servizio del debito dell'annata = rate dei contratti in essere con scadenza nell'annata successiva (S e DSCR prospettico) (registrata il 2026-12-07; fonte di dettaglio `docs/M08_S03_Decisioni_e_Discrepanze.md` §3; stato nel registro: Da approvare; effetto: Reversibile).
- **Fonte normativa:** Master §13 (credito, rating, piani).
- **Comportamento attuale:** Implementato: Servizio del debito = rate in scadenza nell'annata successiva.
- **Alternativa:** Media pluriennale.
- **Impatto economico:** DSCR prospettico. **Impatto sul gameplay:** Capacità di indebitamento.
- **Dipendenze:** —.
- **Raccomandazione:** Approvare.

### DEC-151 · M08 · classe C

- **Descrizione:** Obbligazioni della puntualità: rate, imposte, debiti fornitori a scadenza; finestra dall'annata corrente − rolling_annate (registrata il 2026-12-07; fonte di dettaglio `docs/M08_S03_Decisioni_e_Discrepanze.md` §3; stato nel registro: Da approvare; effetto: Reversibile).
- **Fonte normativa:** Master §13 (credito, rating, piani).
- **Comportamento attuale:** Implementato: Puntualità su rate, imposte e fornitori nella finestra mobile.
- **Alternativa:** Solo rate bancarie.
- **Impatto economico:** Rating. **Impatto sul gameplay:** —.
- **Dipendenze:** —.
- **Raccomandazione:** Approvare.

### DEC-152 · M08 · classe D

- **Descrizione:** Stati del credito: tensione entro la grace, insolvente oltre, ristrutturazione con piano; nuovo credito bloccato in insolvenza, ristrutturazione e insolvenza grave (registrata il 2026-12-07; fonte di dettaglio `docs/M08_S03_Decisioni_e_Discrepanze.md` §3; stato nel registro: Da approvare; effetto: Reversibile).
- **Fonte normativa:** Master §13 (credito, rating, piani).
- **Comportamento attuale:** Implementato: Stati del credito: tensione, insolvente, ristrutturazione; nuovo credito bloccato.
- **Alternativa:** —.
- **Impatto economico:** —. **Impatto sul gameplay:** Accesso al credito.
- **Dipendenze:** —.
- **Raccomandazione:** Approvare.

### DEC-153 · M08 · classe C

- **Descrizione:** Insolvenza grave sul PN contabile positivo (rivista in M09-S01, prima patrimonio prudenziale) e CCC per PN contabile negativo; timer persistito e ricontrollato ogni ora reale; CCC straordinario immediato; recupero alle chiusure (registrata il 2026-12-07; fonte di dettaglio `docs/M08_S03_Decisioni_e_Discrepanze.md` §3; stato nel registro: Da approvare; effetto: Reversibile).
- **Fonte normativa:** Master §13 (credito, rating, piani).
- **Comportamento attuale:** Implementato: Insolvenza grave sul PN contabile; CCC per PN negativo; timer orario; recupero alle chiusure.
- **Alternativa:** Patrimonio prudenziale (versione precedente).
- **Impatto economico:** Rating e credito. **Impatto sul gameplay:** —.
- **Dipendenze:** MIG-DISC-32/33.
- **Raccomandazione:** Approvare.

### DEC-154 · M08 · classe C

- **Descrizione:** Piano di rientro su richiesta dopo la grace: sole rate bancarie, durata nell'intervallo, tasso configurato, nessuna scrittura; garanzia trasferita al piano (registrata il 2026-12-07; fonte di dettaglio `docs/M08_S03_Decisioni_e_Discrepanze.md` §3; stato nel registro: Da approvare; effetto: Reversibile).
- **Fonte normativa:** Master §13 (credito, rating, piani).
- **Comportamento attuale:** Implementato: Piano di rientro su richiesta dopo la grace: sole rate bancarie; garanzia trasferita.
- **Alternativa:** Includere imposte e fornitori (MIG-DISC-33).
- **Impatto economico:** Ristrutturazione. **Impatto sul gameplay:** —.
- **Dipendenze:** MIG-DISC-32/33.
- **Raccomandazione:** Approvare; resta MIG-DISC-33.

### DEC-156 · M08 · classe D

- **Descrizione:** Finanziamento richiesto nella conferma di sette acquisti; inox, macchine agricole, usato all'asta e costruzione nuova sede non integrati (registrata il 2026-12-07; fonte di dettaglio `docs/M08_S03_Decisioni_e_Discrepanze.md` §3; stato nel registro: Da approvare; effetto: Reversibile).
- **Fonte normativa:** Master §13 (credito, rating, piani).
- **Comportamento attuale:** Implementato: Finanziamento in sette acquisti; inox, macchine agricole, usato e nuova sede esclusi.
- **Alternativa:** Estendere a tutti gli investimenti.
- **Impatto economico:** —. **Impatto sul gameplay:** Investimenti finanziabili.
- **Dipendenze:** —.
- **Raccomandazione:** Decisione del proprietario sull'estensione.

### DEC-157 · M08 · classe D

- **Descrizione:** Cessione dei beni gravati bloccata fino all'estinzione del finanziamento (registrata il 2026-12-07; fonte di dettaglio `docs/M08_S03_Decisioni_e_Discrepanze.md` §3; stato nel registro: Da approvare; effetto: Reversibile).
- **Fonte normativa:** Master §13 (credito, rating, piani).
- **Comportamento attuale:** Implementato: Beni gravati non cedibili fino all'estinzione.
- **Alternativa:** —.
- **Impatto economico:** —. **Impatto sul gameplay:** Liquidità degli asset.
- **Dipendenze:** —.
- **Raccomandazione:** Approvare (superata in parte da DEC-181).

### DEC-158 · M08 · classe C

- **Descrizione:** Startup senza annate chiuse: DSCR non dimostrabile, rifiuto; procedura sui flussi contrattuali certi proposta (registrata il 2026-12-07; fonte di dettaglio `docs/M08_S03_Decisioni_e_Discrepanze.md` §3; stato nel registro: Da approvare; effetto: Reversibile).
- **Fonte normativa:** Master §13 (credito, rating, piani).
- **Comportamento attuale:** Implementato: Startup senza annate chiuse: rifiuto; procedura sui flussi certi.
- **Alternativa:** —.
- **Impatto economico:** Accesso al credito iniziale. **Impatto sul gameplay:** —.
- **Dipendenze:** —.
- **Raccomandazione:** Approvare con DEC-179.

### DEC-171 · M09 · classe D

- **Descrizione:** Garanzia in asta attiva non ammissibile (preventivo ed erogazione) (registrata il 2026-12-07; fonte di dettaglio `docs/M09_S01_Proposte_e_Decisioni.md` §3.3; stato nel registro: Da approvare; effetto: Reversibile).
- **Fonte normativa:** Master §13 (credito, rating, piani).
- **Comportamento attuale:** Implementato: Garanzia in asta attiva non ammissibile.
- **Alternativa:** —.
- **Impatto economico:** —. **Impatto sul gameplay:** —.
- **Dipendenze:** —.
- **Raccomandazione:** Approvare.

### DEC-179 · M09 · classe C

- **Descrizione:** Flussi contrattuali netti della procedura startup (registrata il 2026-12-08; fonte di dettaglio `docs/M09_S02_Decisioni_e_Proposte.md` §2; stato nel registro: Da approvare; effetto: Reversibile).
- **Fonte normativa:** Master §13 (credito, rating, piani).
- **Comportamento attuale:** Implementato: Flussi contrattuali netti della procedura startup.
- **Alternativa:** —.
- **Impatto economico:** Credito per le aziende nuove. **Impatto sul gameplay:** —.
- **Dipendenze:** —.
- **Raccomandazione:** Approvare.

### DEC-181 · M09 · classe D

- **Descrizione:** Vendita di bene gravato: integrazione prenotata, ricalcolo alla chiusura, asta nulla se scoperta, estinzione e liberazione contestuali (registrata il 2026-12-08; fonte di dettaglio `docs/M09_S02_Decisioni_e_Proposte.md` §2; stato nel registro: Da approvare; effetto: Reversibile).
- **Fonte normativa:** Master §13 (credito, rating, piani).
- **Comportamento attuale:** Implementato: Vendita di bene gravato con integrazione prenotata, estinzione contestuale.
- **Alternativa:** —.
- **Impatto economico:** —. **Impatto sul gameplay:** Asset gravati vendibili all'asta.
- **Dipendenze:** —.
- **Raccomandazione:** Approvare.

## G11 — Fido revolving

Fido, saturazione e piano.

Classi nel gruppo: B 4, C 1.

### DEC-178 · M09 · classe B

- **Descrizione:** Fido: conto 2150, usi integrati, rientro dagli incassi, interessi e revisione annua; saturazione inattiva (registrata il 2026-12-08; fonte di dettaglio `docs/M09_S02_Decisioni_e_Proposte.md` §2; stato nel registro: Da approvare; effetto: Reversibile).
- **Fonte normativa:** Master §13 (fido).
- **Comportamento attuale:** Conto 2150, usi integrati, rientro dagli incassi, interessi e revisione; saturazione attiva dalla M10-S02/M11.
- **Alternativa:** —.
- **Impatto economico:** —. **Impatto sul gameplay:** —.
- **Dipendenze:** DEC-205, 216.
- **Raccomandazione:** Approvare il testo aggiornato (la frase «saturazione inattiva» è superata).

### DEC-205 · M10 · classe B

- **Descrizione:** Saturazione misurata alla revisione annuale sul concesso in vigore; ≥ 80% satura; persistenza per revisioni consecutive (registrata il 2026-12-08; fonte di dettaglio idem; stato nel registro: Da approvare; effetto: Reversibile).
- **Fonte normativa:** Balance `finance.revolving_saturation_threshold`.
- **Comportamento attuale:** Saturazione alla revisione annuale ≥ 80%, persistenza.
- **Alternativa:** —.
- **Impatto economico:** —. **Impatto sul gameplay:** —.
- **Dipendenze:** —.
- **Raccomandazione:** Approvare.

### DEC-207 · M10 · classe C

- **Descrizione:** Variazioni del concesso, riduzione del cap, insolvenza e piani attivi (registrata il 2026-12-08; fonte di dettaglio idem; stato nel registro: Da approvare; effetto: Reversibile).
- **Fonte normativa:** Master §13.
- **Comportamento attuale:** Variazioni del concesso, riduzione del cap, insolvenza e piani attivi.
- **Alternativa:** —.
- **Impatto economico:** Esposizione e rating. **Impatto sul gameplay:** —.
- **Dipendenze:** —.
- **Raccomandazione:** Approvare.

### DEC-208 · M10 · classe B

- **Descrizione:** Rientro del fido dagli incassi consortili alla consegna confermata, senza somme prenotate (registrata il 2026-12-08; fonte di dettaglio idem; stato nel registro: Da approvare (attua l'indicazione); effetto: Reversibile).
- **Fonte normativa:** Indicazione del proprietario (M10-S02).
- **Comportamento attuale:** Rientro dagli incassi consortili alla consegna confermata.
- **Alternativa:** —.
- **Impatto economico:** —. **Impatto sul gameplay:** —.
- **Dipendenze:** —.
- **Raccomandazione:** Approvare.

### DEC-240 · M11-S02 · classe B

- **Descrizione:** Fido: scadenza a +24 h dall'innesco con evento dedicato; `CHOICE_EXPIRED`; conversione automatica idempotente; utilizzato zero = nessun piano; lock cassa → fido (registrata il 2026-12-08; fonte di dettaglio `docs/M11_S02_Decisioni_e_Proposte.md`; stato nel registro: Da approvare; effetto: Reversibile).
- **Fonte normativa:** Balance `finance.revolving_saturation_plan_duration_choice` (3.5.22.14).
- **Comportamento attuale:** Scadenza a +24 h con evento; CHOICE_EXPIRED; conversione idempotente; utilizzato zero = nessun piano; lock cassa → fido.
- **Alternativa:** —.
- **Impatto economico:** —. **Impatto sul gameplay:** —.
- **Dipendenze:** —.
- **Raccomandazione:** Approvare: applicazione della regola approvata.

## G12 — Ricerca, management e progressione

Centro di ricerca, manager, XP.

Classi nel gruppo: B 1, C 7, D 3, S 1.

### DEC-040 · M04 · classe S

- **Descrizione:** `companies.player_level` = 1 fino a M09 (registrata il 2026-12-01; fonte di dettaglio `docs/M04_Decisioni_Progettuali.md`; stato nel registro: Provvisoria (proprietario) 2026-12-01; effetto: Reversibile, isolata nel codice M04).
- **Fonte normativa:** Master §14.
- **Comportamento attuale:** Superata: livello calcolato dalla progressione M09-S02 (`progression.ts`).
- **Alternativa:** —.
- **Impatto economico:** —. **Impatto sul gameplay:** —.
- **Dipendenze:** —.
- **Raccomandazione:** Chiudere come superata.

### DEC-163 · M09 · classe D

- **Descrizione:** Avvio di una ricerca solo con centro proprio attivo (slot e livello massimo dal centro); senza P0-10 nessun avvio in produzione (registrata il 2026-12-07; fonte di dettaglio `docs/M09_S01_Proposte_e_Decisioni.md` §3.3; stato nel registro: Da approvare; effetto: Reversibile).
- **Fonte normativa:** Master §14–§15.
- **Comportamento attuale:** Implementato: Ricerca solo con centro proprio attivo.
- **Alternativa:** Ricerca senza centro con slot ridotti.
- **Impatto economico:** —. **Impatto sul gameplay:** Ricerca richiede investimento.
- **Dipendenze:** —.
- **Raccomandazione:** Approvare (P0-10 chiuso).

### DEC-164 · M09 · classe C

- **Descrizione:** Rata a inizio annata di ricerca dalla liquidità disponibile, nessuna prenotazione delle rate future; pausa alla rata non pagabile; ripresa su richiesta con slittamento delle scadenze (registrata il 2026-12-07; fonte di dettaglio `docs/M09_S01_Proposte_e_Decisioni.md` §3.3; stato nel registro: Da approvare; effetto: Reversibile).
- **Fonte normativa:** Master §14–§15.
- **Comportamento attuale:** Implementato: Rata a inizio annata dalla liquidità; pausa se non pagabile; ripresa con slittamento.
- **Alternativa:** Prenotazione delle rate future.
- **Impatto economico:** —. **Impatto sul gameplay:** —.
- **Dipendenze:** —.
- **Raccomandazione:** Approvare.

### DEC-166 · M09 · classe C

- **Descrizione:** Opex del centro alla chiusura d'annata (5700), annata intera (registrata il 2026-12-07; fonte di dettaglio `docs/M09_S01_Proposte_e_Decisioni.md` §3.3; stato nel registro: Da approvare; effetto: Reversibile).
- **Fonte normativa:** Master §14–§15.
- **Comportamento attuale:** Implementato: Opex del centro alla chiusura d'annata, annata intera.
- **Alternativa:** Pro rata.
- **Impatto economico:** Costo d'annata. **Impatto sul gameplay:** —.
- **Dipendenze:** —.
- **Raccomandazione:** Approvare.

### DEC-168 · M09 · classe D

- **Descrizione:** Livello massimo dei manager = livello dell'ufficio HQ (≤ 6); senza HQ nessun manager (registrata il 2026-12-07; fonte di dettaglio `docs/M09_S01_Proposte_e_Decisioni.md` §3.3; stato nel registro: Da approvare; effetto: Reversibile).
- **Fonte normativa:** Master §14–§15.
- **Comportamento attuale:** Implementato: Livello massimo dei manager = livello ufficio HQ (≤ 6).
- **Alternativa:** —.
- **Impatto economico:** —. **Impatto sul gameplay:** Progressione dei manager.
- **Dipendenze:** —.
- **Raccomandazione:** Approvare.

### DEC-169 · M09 · classe C

- **Descrizione:** Costo amministrativo di base calcolato e mostrato, non addebitato; inefficienza del solo CEO sulle sedi attive (registrata il 2026-12-07; fonte di dettaglio `docs/M09_S01_Proposte_e_Decisioni.md` §3.3; stato nel registro: Da approvare; effetto: Reversibile).
- **Fonte normativa:** Master §14–§15.
- **Comportamento attuale:** Implementato: Costo amministrativo di base mostrato, non addebitato.
- **Alternativa:** Addebitarlo.
- **Impatto economico:** Costo non addebitato = utile sovrastimato. **Impatto sul gameplay:** —.
- **Dipendenze:** —.
- **Raccomandazione:** Decisione del proprietario: addebitare (regola del Master) o mantenere la sola visualizzazione.

### DEC-170 · M09 · classe D

- **Descrizione:** Abbandono della ricerca non implementato (registrata il 2026-12-07; fonte di dettaglio `docs/M09_S01_Proposte_e_Decisioni.md` §3.3; stato nel registro: Da approvare; effetto: Reversibile).
- **Fonte normativa:** Master §14–§15.
- **Comportamento attuale:** Abbandono della ricerca non implementato.
- **Alternativa:** Abbandono con perdita delle rate pagate.
- **Impatto economico:** —. **Impatto sul gameplay:** Impegno irrevocabile.
- **Dipendenze:** —.
- **Raccomandazione:** Decisione del proprietario.

### DEC-173 · M09 · classe C

- **Descrizione:** Lavori del centro un livello per volta, prenotazione integrale e pagamento al completamento, non finanziabili (registrata il 2026-12-08; fonte di dettaglio `docs/M09_S02_Decisioni_e_Proposte.md` §2; stato nel registro: Da approvare; effetto: Reversibile).
- **Fonte normativa:** Master §14–§15.
- **Comportamento attuale:** Implementato: Lavori del centro un livello per volta, prenotazione integrale, pagamento al completamento, non finanziabili.
- **Alternativa:** Finanziabili.
- **Impatto economico:** —. **Impatto sul gameplay:** —.
- **Dipendenze:** —.
- **Raccomandazione:** Approvare.

### DEC-174 · M09 · classe C

- **Descrizione:** Costi d'annata di centro e management non pagabili → debito operativo nel sottoregistro (registrata il 2026-12-08; fonte di dettaglio `docs/M09_S02_Decisioni_e_Proposte.md` §2; stato nel registro: Da approvare; effetto: Reversibile).
- **Fonte normativa:** Master §14–§15.
- **Comportamento attuale:** Implementato: Costi di centro e management non pagabili → debito operativo.
- **Alternativa:** Blocco dell'attività.
- **Impatto economico:** Debito verso terzi. **Impatto sul gameplay:** —.
- **Dipendenze:** —.
- **Raccomandazione:** Approvare.

### DEC-175 · M09 · classe C

- **Descrizione:** Retrofit IN: linea ferma, prenotazione e capitalizzazione, ore/età/usura invariate, benefici IN solo sulla macchina dopo il completamento (costi diretti CR/FR) (registrata il 2026-12-08; fonte di dettaglio `docs/M09_S02_Decisioni_e_Proposte.md` §2; stato nel registro: Da approvare; effetto: Reversibile).
- **Fonte normativa:** Master §14–§15.
- **Comportamento attuale:** Implementato: Retrofit IN: linea ferma, capitalizzazione, benefici dopo il completamento.
- **Alternativa:** —.
- **Impatto economico:** —. **Impatto sul gameplay:** —.
- **Dipendenze:** —.
- **Raccomandazione:** Approvare (P0-11 IN).

### DEC-176 · M09 · classe C

- **Descrizione:** Management: base eleggibile A × peso del ruolo, metriche per ruolo, CHRO non misurato, addebiti d'annata su 5300; sinergia CEO e benefici COO/CMO/CHRO non applicati (registrata il 2026-12-08; fonte di dettaglio `docs/M09_S02_Decisioni_e_Proposte.md` §2; stato nel registro: Da approvare; effetto: Reversibile).
- **Fonte normativa:** Master §14–§15.
- **Comportamento attuale:** Implementato: Management: base A × peso, metriche per ruolo, addebiti su 5300; sinergie e benefici COO/CMO/CHRO non applicati.
- **Alternativa:** Basi stimate.
- **Impatto economico:** Benefici manageriali parziali. **Impatto sul gameplay:** —.
- **Dipendenze:** MIG-DISC-41.
- **Raccomandazione:** Approvare; resta MIG-DISC-41.

### DEC-177 · M09 · classe B

- **Descrizione:** XP: B2B ~~alla partenza~~ alla consegna confermata (corretta 2026-12-08 su indicazione del proprietario, DEC-183) e vendita diretta, VA netto di commissioni e costo esterno per lotto; achievement non attivi (registrata il 2026-12-08; fonte di dettaglio `docs/M09_S02_Decisioni_e_Proposte.md` §2; `docs/M10_S01_Decisioni_e_Proposte.md` §1; stato nel registro: Corretta; testo aggiornato da approvare; effetto: Reversibile).
- **Fonte normativa:** Master §14–§15.
- **Comportamento attuale:** Implementato: XP B2B alla consegna confermata e vendita diretta, VA netto; achievement non attivi.
- **Alternativa:** —.
- **Impatto economico:** —. **Impatto sul gameplay:** —.
- **Dipendenze:** —.
- **Raccomandazione:** Approvare il testo corretto.

## G13 — Consorzi

Adesione, quote, commesse, consiglio.

Classi nel gruppo: A 1, B 7, C 4, D 6.

### DEC-183 · M10 · classe B

- **Descrizione:** B2B: ricavo alla partenza, XP alla consegna confermata, idempotente (registrata il 2026-12-08; fonte di dettaglio `docs/M10_S01_Decisioni_e_Proposte.md` §4; stato nel registro: Da approvare (attua l'indicazione del proprietario); effetto: Reversibile).
- **Fonte normativa:** Master §12.
- **Comportamento attuale:** Implementato: B2B: ricavo alla partenza, XP alla consegna confermata.
- **Alternativa:** —.
- **Impatto economico:** —. **Impatto sul gameplay:** —.
- **Dipendenze:** —.
- **Raccomandazione:** Approvare (attua l'indicazione).

### DEC-184 · M10 · classe D

- **Descrizione:** Membro operativo compatibile e membri economici reali (presenza nel distretto verificata al momento) (registrata il 2026-12-08; fonte di dettaglio idem; stato nel registro: Da approvare; effetto: Reversibile).
- **Fonte normativa:** Master §12.
- **Comportamento attuale:** Implementato: Membro operativo compatibile e membri economici reali verificati al momento.
- **Alternativa:** —.
- **Impatto economico:** —. **Impatto sul gameplay:** Requisiti d'adesione.
- **Dipendenze:** —.
- **Raccomandazione:** Approvare.

### DEC-185 · M10 · classe C

- **Descrizione:** Costituzione a carico del fondatore su 5850, non conferita al fondo (registrata il 2026-12-08; fonte di dettaglio idem; stato nel registro: Da approvare; effetto: Reversibile).
- **Fonte normativa:** Master §12.
- **Comportamento attuale:** Implementato: Costituzione a carico del fondatore su 5850, non conferita al fondo.
- **Alternativa:** Conferimento al fondo.
- **Impatto economico:** 25.000 € di costo. **Impatto sul gameplay:** —.
- **Dipendenze:** —.
- **Raccomandazione:** Approvare.

### DEC-187 · M10 · classe D

- **Descrizione:** Cooldown 168 h dall'ammissione all'uscita e dall'uscita alla nuova adesione (registrata il 2026-12-08; fonte di dettaglio idem; stato nel registro: Da approvare; effetto: Reversibile).
- **Fonte normativa:** Master §12.
- **Comportamento attuale:** Implementato: Cooldown 168 h fra ammissione, uscita e nuova adesione.
- **Alternativa:** —.
- **Impatto economico:** —. **Impatto sul gameplay:** Niente ingressi/uscite istantanei.
- **Dipendenze:** —.
- **Raccomandazione:** Approvare.

### DEC-188 · M10 · classe B

- **Descrizione:** Anti-snipe: proroga di `anti_snipe_min` entro il tetto `anti_snipe_max_min` (registrata il 2026-12-08; fonte di dettaglio idem; stato nel registro: Da approvare; effetto: Reversibile).
- **Fonte normativa:** Master §12.
- **Comportamento attuale:** Implementato: Anti-snipe nei limiti del registro.
- **Alternativa:** —.
- **Impatto economico:** —. **Impatto sul gameplay:** —.
- **Dipendenze:** —.
- **Raccomandazione:** Approvare.

### DEC-189 · M10 · classe C

- **Descrizione:** Quote immutabili; ingresso prenotato e versato all'ammissione; annuale alla chiusura, arretrata senza debito se senza liquidità (registrata il 2026-12-08; fonte di dettaglio idem; stato nel registro: Da approvare; effetto: Reversibile).
- **Fonte normativa:** Master §12.
- **Comportamento attuale:** Implementato: Quote immutabili; ingresso all'ammissione; annuale alla chiusura, arretrata senza debito.
- **Alternativa:** Debito per quota arretrata.
- **Impatto economico:** Fondo consortile. **Impatto sul gameplay:** —.
- **Dipendenze:** —.
- **Raccomandazione:** Approvare; valutare se la quota arretrata debba diventare debito.

### DEC-190 · M10 · classe D

- **Descrizione:** Conferimenti solo da siti del distretto, unità logistiche intere; fresco non conferibile (registrata il 2026-12-08; fonte di dettaglio idem; stato nel registro: Da approvare; effetto: Reversibile).
- **Fonte normativa:** Master §12.
- **Comportamento attuale:** Implementato: Conferimenti da siti del distretto, unità intere; fresco non conferibile.
- **Alternativa:** —.
- **Impatto economico:** —. **Impatto sul gameplay:** —.
- **Dipendenze:** P0-09, P0-12.
- **Raccomandazione:** Approvare transitoria (MIG-DISC-38).

### DEC-192 · M10 · classe C

- **Descrizione:** Contabilità della commessa (partenza, consegna confermata, garanzia persa); nessun rientro del fido dagli incassi consortili (registrata il 2026-12-08; fonte di dettaglio idem; stato nel registro: Da approvare; effetto: Reversibile).
- **Fonte normativa:** Master §12.
- **Comportamento attuale:** Implementato: Contabilità della commessa; nessun rientro del fido dagli incassi consortili (poi rivisto da DEC-208).
- **Alternativa:** —.
- **Impatto economico:** —. **Impatto sul gameplay:** —.
- **Dipendenze:** —.
- **Raccomandazione:** Approvare il testo aggiornato con DEC-208.

### DEC-193 · M10 · classe D

- **Descrizione:** Regole d'asta: decimali, passo, nessun rilancio su sé stessi, riserva segreta non esposta (registrata il 2026-12-08; fonte di dettaglio idem; stato nel registro: Da approvare; effetto: Reversibile).
- **Fonte normativa:** Master §12.
- **Comportamento attuale:** Implementato: Regole d'asta: decimali, passo, niente auto-rilancio, riserva segreta.
- **Alternativa:** —.
- **Impatto economico:** —. **Impatto sul gameplay:** —.
- **Dipendenze:** —.
- **Raccomandazione:** Approvare.

### DEC-194 · M10 · classe B

- **Descrizione:** Commessa coperta ferma per P0-09; alla scadenza senza partenza fallisce (registrata il 2026-12-08; fonte di dettaglio idem; stato nel registro: Da approvare; effetto: Reversibile).
- **Fonte normativa:** Master §12.
- **Comportamento attuale:** Implementato: Commessa coperta ferma per P0-09; alla scadenza senza partenza fallisce.
- **Alternativa:** —.
- **Impatto economico:** Perdita della garanzia. **Impatto sul gameplay:** —.
- **Dipendenze:** P0-09, P0-12.
- **Raccomandazione:** Approvare; dipende da P0-09.

### DEC-197 · M10 · classe B

- **Descrizione:** Scadenza dall'istante di chiusura dell'asta, provvisoria alla pubblicazione (registrata il 2026-12-08; fonte di dettaglio `docs/M10_S02_Decisioni_e_Proposte.md` §3; stato nel registro: Da approvare; effetto: Reversibile).
- **Fonte normativa:** Master §12.
- **Comportamento attuale:** Implementato: Scadenza dall'istante di chiusura dell'asta.
- **Alternativa:** —.
- **Impatto economico:** —. **Impatto sul gameplay:** —.
- **Dipendenze:** —.
- **Raccomandazione:** Approvare.

### DEC-198 · M10 · classe D

- **Descrizione:** Conferimento solo di lotti non scaduti e con Q ≥ minimo alla scadenza; trasporto con P0-09 (registrata il 2026-12-08; fonte di dettaglio idem; stato nel registro: Da approvare; effetto: Reversibile).
- **Fonte normativa:** Master §12.
- **Comportamento attuale:** Implementato: Conferimento solo lotti validi alla scadenza; trasporto con P0-09.
- **Alternativa:** —.
- **Impatto economico:** —. **Impatto sul gameplay:** —.
- **Dipendenze:** P0-09, P0-12.
- **Raccomandazione:** Approvare.

### DEC-200 · M10 · classe B

- **Descrizione:** Decadenza con evento offline per seggio; uscita o decadenza a consiglio completo = seggio vacante (registrata il 2026-12-08; fonte di dettaglio idem; stato nel registro: Da approvare; effetto: Reversibile).
- **Fonte normativa:** Master §12.
- **Comportamento attuale:** Implementato: Decadenza con evento offline per seggio.
- **Alternativa:** —.
- **Impatto economico:** —. **Impatto sul gameplay:** —.
- **Dipendenze:** —.
- **Raccomandazione:** Approvare.

### DEC-202 · M10 · classe B

- **Descrizione:** Il cambio di consiglio non tocca offerte, garanzie, commesse, conferimenti (registrata il 2026-12-08; fonte di dettaglio idem; stato nel registro: Da approvare (attua l'indicazione); effetto: Reversibile).
- **Fonte normativa:** Master §12.
- **Comportamento attuale:** Implementato: Il cambio di consiglio non tocca obblighi.
- **Alternativa:** —.
- **Impatto economico:** —. **Impatto sul gameplay:** —.
- **Dipendenze:** —.
- **Raccomandazione:** Approvare.

### DEC-204 · M10 · classe C

- **Descrizione:** Donazioni dalla liquidità propria libera, 5850 causale separata, XP senza tetto, nessun XP aziendale (registrata il 2026-12-08; fonte di dettaglio idem; stato nel registro: Da approvare; effetto: Reversibile).
- **Fonte normativa:** Master §12.
- **Comportamento attuale:** Implementato: Donazioni dalla liquidità libera, 5850, XP senza tetto, nessun XP aziendale.
- **Alternativa:** —.
- **Impatto economico:** —. **Impatto sul gameplay:** —.
- **Dipendenze:** —.
- **Raccomandazione:** Approvare.

### DEC-209 · M10 · classe A

- **Descrizione:** OE-036 in consultazione; OE-094 incorporata in OE-035 (registrata il 2026-12-08; fonte di dettaglio idem; stato nel registro: Da approvare; effetto: Reversibile).
- **Fonte normativa:** Master §12.
- **Comportamento attuale:** Implementato: OE-036 in consultazione; OE-094 incorporata in OE-035.
- **Alternativa:** —.
- **Impatto economico:** —. **Impatto sul gameplay:** —.
- **Dipendenze:** —.
- **Raccomandazione:** Approvare.

### DEC-213 · M11-S01 · classe B

- **Descrizione:** Anzianità di adesione = ammissione dell'adesione attiva (registrata il 2026-12-08; fonte di dettaglio `docs/M11_S01_Decisioni_e_Proposte.md`; stato nel registro: Da approvare; effetto: Reversibile).
- **Fonte normativa:** Master §12.
- **Comportamento attuale:** Implementato: Anzianità = ammissione dell'adesione attiva.
- **Alternativa:** Anzianità cumulata.
- **Impatto economico:** —. **Impatto sul gameplay:** Spareggio.
- **Dipendenze:** —.
- **Raccomandazione:** Approvare.

### DEC-219 · M11-S01 · classe D

- **Descrizione:** Fattibilità: commesse aperte consumano per prime (asta: ogni consorzio idoneo; aggiudicate: vincitore), nuove in ordine (registrata il 2026-12-08; fonte di dettaglio `docs/M11_S01_Decisioni_e_Proposte.md`; stato nel registro: Criterio approvato; allocazione da approvare; effetto: Reversibile).
- **Fonte normativa:** Master §12.
- **Comportamento attuale:** Implementato: Fattibilità: commesse aperte consumano per prime, nuove in ordine.
- **Alternativa:** Allocazione proporzionale.
- **Impatto economico:** —. **Impatto sul gameplay:** Numero di commesse generabili.
- **Dipendenze:** P0-09, P0-12.
- **Raccomandazione:** Approvare.

## G14 — Accesso effettivo e inattività

Che cosa conta come accesso.

Classi nel gruppo: B 2.

### DEC-214 · M11-S01 · classe B

- **Descrizione:** Accesso effettivo: login, presenza all'apertura e alla navigazione (≤ 5 min), comandi non GET; mai letture GET (registrata il 2026-12-08; fonte di dettaglio `docs/M11_S01_Decisioni_e_Proposte.md`; stato nel registro: Definizione approvata; meccanismo da approvare; effetto: Reversibile).
- **Fonte normativa:** Balance `consortium.board_inactivity_activity`, `account.inactivity_rules`.
- **Comportamento attuale:** Login, presenza (≤ 5 min), comandi; mai GET.
- **Alternativa:** Login esplicito come unica prova.
- **Impatto economico:** —. **Impatto sul gameplay:** Decadenza e inattività.
- **Dipendenze:** —.
- **Raccomandazione:** Approvare il meccanismo.

### DEC-237 · M11-S02 · classe B

- **Descrizione:** Avvisi d'inattività: catena `ACCOUNT_INACTIVITY_CHECK` per periodo, unicità (utente, periodo, giorno), azzerati da un accesso effettivo (registrata il 2026-12-08; fonte di dettaglio `docs/M11_S02_Decisioni_e_Proposte.md`; stato nel registro: Da approvare; effetto: Reversibile).
- **Fonte normativa:** Balance `account.inactivity_rules` (3.5.22.14).
- **Comportamento attuale:** Catena di controlli per periodo, avvisi unici, azzerati da accesso.
- **Alternativa:** —.
- **Impatto economico:** —. **Impatto sul gameplay:** —.
- **Dipendenze:** —.
- **Raccomandazione:** Approvare (applicazione diretta).

## G15 — Vacanza

Meccanismo approvato nella 3.5.22.14: scelte d'attuazione.

Classi nel gruppo: B 8, C 1, D 3.

### DEC-221 · M11-S01 · classe D

- **Descrizione:** Guardie d'attivazione della vacanza, incluse forniture in consegna e resi di contenitori (registrata il 2026-12-08; fonte di dettaglio `docs/M11_S01_Decisioni_e_Proposte.md`; stato nel registro: Da approvare; effetto: Reversibile).
- **Fonte normativa:** Master §17; Balance `account.vacation_rules` (3.5.22.14).
- **Comportamento attuale:** Guardie: insolvenze, conferimenti, aste, forniture in consegna, resi di contenitori.
- **Alternativa:** —.
- **Impatto economico:** —. **Impatto sul gameplay:** Vacanza attivabile solo senza obblighi esterni.
- **Dipendenze:** —.
- **Raccomandazione:** Approvare (Master §17 elenca le guardie).

### DEC-226 · M11-S02 · classe B

- **Descrizione:** Classificazione degli eventi: solo gli interni sospendibili (elenco esplicito), il resto prosegue; evento interno creato in vacanza nasce sospeso (registrata il 2026-12-08; fonte di dettaglio `docs/M11_S02_Decisioni_e_Proposte.md`; stato nel registro: Da approvare; effetto: Reversibile).
- **Fonte normativa:** Master §17; Balance `account.vacation_rules` (3.5.22.14).
- **Comportamento attuale:** Eventi sospendibili in elenco esplicito; nuovi eventi interni nascono sospesi.
- **Alternativa:** Sospensione per categoria di conto.
- **Impatto economico:** —. **Impatto sul gameplay:** —.
- **Dipendenze:** —.
- **Raccomandazione:** Approvare.

### DEC-227 · M11-S02 · classe C

- **Descrizione:** Stipendi dei manager e affitti: obblighi verso terzi, proseguono in vacanza (registrata il 2026-12-08; fonte di dettaglio `docs/M11_S02_Decisioni_e_Proposte.md`; stato nel registro: Da approvare; effetto: Reversibile).
- **Fonte normativa:** Master §17; Balance `account.vacation_rules` (3.5.22.14); Master §15 (management), §6 (affitto).
- **Comportamento attuale:** Stipendi dei manager e affitti continuano in vacanza.
- **Alternativa:** Sospendere gli stipendi (interni) e continuare gli affitti (terzi).
- **Impatto economico:** Costo fisso durante la vacanza. **Impatto sul gameplay:** La vacanza costa.
- **Dipendenze:** DEC-043.
- **Raccomandazione:** Vedi verifica di conformità: approvare gli affitti; decidere sugli stipendi.

### DEC-228 · M11-S02 · classe D

- **Descrizione:** Guardie aggiuntive della vacanza: passaggi agricoli in esecuzione, lavorazioni industriali in coda o in corso (registrata il 2026-12-08; fonte di dettaglio `docs/M11_S02_Decisioni_e_Proposte.md`; stato nel registro: Da approvare; effetto: Reversibile).
- **Fonte normativa:** Master §17; Balance `account.vacation_rules` (3.5.22.14).
- **Comportamento attuale:** Guardie aggiuntive: passaggi agricoli in esecuzione, lavorazioni industriali.
- **Alternativa:** Sospendere a metà.
- **Impatto economico:** —. **Impatto sul gameplay:** Attendere la fine dei lavori in corso.
- **Dipendenze:** —.
- **Raccomandazione:** Approvare: un lavoro fisico a metà non si sospende senza regola.

### DEC-229 · M11-S02 · classe B

- **Descrizione:** Età congelata con `agri_plot_state.paused_annate` (identità immutabile); potatura e rinnovo slittano; vita dei serbatoi slitta (registrata il 2026-12-08; fonte di dettaglio `docs/M11_S02_Decisioni_e_Proposte.md`; stato nel registro: Da approvare; effetto: Reversibile).
- **Fonte normativa:** Master §17; Balance `account.vacation_rules` (3.5.22.14) («asset, salute, età e fertilità preservati»).
- **Comportamento attuale:** Età congelata (`paused_annate`), potatura e rinnovo slittano, vita dei serbatoi slitta.
- **Alternativa:** —.
- **Impatto economico:** Nessun beneficio di maturità. **Impatto sul gameplay:** —.
- **Dipendenze:** —.
- **Raccomandazione:** Approvare (conforme).

### DEC-230 · M11-S02 · classe B

- **Descrizione:** Chiusura d'annata in vacanza: niente chiusura biologica, ammortamenti, manutenzioni, costi retail e R&D; proseguono quote, imposte, stipendi, affitti, rating, fido, chiusura contabile (registrata il 2026-12-08; fonte di dettaglio `docs/M11_S02_Decisioni_e_Proposte.md`; stato nel registro: Da approvare; effetto: Reversibile).
- **Fonte normativa:** Master §17; Balance `account.vacation_rules` (3.5.22.14).
- **Comportamento attuale:** Chiusura d'annata in vacanza senza chiusura biologica, ammortamenti, manutenzioni, costi retail/R&D.
- **Alternativa:** Ammortamento comunque.
- **Impatto economico:** Costi interni sospesi. **Impatto sul gameplay:** —.
- **Dipendenze:** DEC-227.
- **Raccomandazione:** Approvare; nota: senza ammortamento l'utile della vacanza è più alto del reale.

### DEC-231 · M11-S02 · classe B

- **Descrizione:** Passaggi autorizzati: slittati della durata effettiva, falliti fuori finestra con rilascio di risorse e riserve, materiali conservati (registrata il 2026-12-08; fonte di dettaglio `docs/M11_S02_Decisioni_e_Proposte.md`; stato nel registro: Da approvare; effetto: Reversibile).
- **Fonte normativa:** Master §17; Balance `account.vacation_rules` (3.5.22.14) (finestre biologiche).
- **Comportamento attuale:** Passaggi slittati; falliti fuori finestra con rilascio di risorse.
- **Alternativa:** —.
- **Impatto economico:** Lavori persi senza rimborso del costo non sostenuto. **Impatto sul gameplay:** —.
- **Dipendenze:** —.
- **Raccomandazione:** Approvare.

### DEC-232 · M11-S02 · classe B

- **Descrizione:** Riallineamento di `slot_done` al calendario senza crescita retroattiva (registrata il 2026-12-08; fonte di dettaglio `docs/M11_S02_Decisioni_e_Proposte.md`; stato nel registro: Da approvare; effetto: Reversibile).
- **Fonte normativa:** Master §17; Balance `account.vacation_rules` (3.5.22.14) («riallineare fase fenologica senza maturare frutti persi»).
- **Comportamento attuale:** `slot_done` riallineato senza crescita.
- **Alternativa:** —.
- **Impatto economico:** —. **Impatto sul gameplay:** —.
- **Dipendenze:** —.
- **Raccomandazione:** Approvare.

### DEC-233 · M11-S02 · classe B

- **Descrizione:** Perdita alimentare al rientro al costo storico Dr 5800 / Cr 1200, contenitori svuotati una volta, materiali conservati (registrata il 2026-12-08; fonte di dettaglio `docs/M11_S02_Decisioni_e_Proposte.md`; stato nel registro: Da approvare; effetto: Reversibile).
- **Fonte normativa:** Master §17 (azzerare ogni scorta alimentare al costo storico).
- **Comportamento attuale:** Lotti alimentari al costo storico 5800/1200, contenitori svuotati una volta.
- **Alternativa:** —.
- **Impatto economico:** Perdita alimentare piena. **Impatto sul gameplay:** Vacanza da pianificare dopo le vendite.
- **Dipendenze:** —.
- **Raccomandazione:** Approvare.

### DEC-234 · M11-S02 · classe D

- **Descrizione:** In vacanza comandi rifiutati (`VACATION_ACTIVE`); ammessi letture, presenza, rientro, presa visione, sessioni, logout (registrata il 2026-12-08; fonte di dettaglio `docs/M11_S02_Decisioni_e_Proposte.md`; stato nel registro: Da approvare; effetto: Reversibile).
- **Fonte normativa:** Master §17; Balance `account.vacation_rules` (3.5.22.14).
- **Comportamento attuale:** Ogni comando di gioco rifiutato; ammessi letture, presenza, rientro, sessioni.
- **Alternativa:** Ammettere anche i comandi finanziari volontari (rimborsi, scelta del piano).
- **Impatto economico:** —. **Impatto sul gameplay:** Il giocatore deve rientrare per agire.
- **Dipendenze:** DEC-240.
- **Raccomandazione:** Vedi verifica di conformità.

### DEC-235 · M11-S02 · classe B

- **Descrizione:** Budget: finestra mobile che termina alla fine della nuova vacanza; ore a 4 decimali; attivabile adesso al minuto (registrata il 2026-12-08; fonte di dettaglio `docs/M11_S02_Decisioni_e_Proposte.md`; stato nel registro: Da approvare; effetto: Reversibile).
- **Fonte normativa:** Master §17; Balance `account.vacation_rules` (3.5.22.14) (ore reali, finestra mobile).
- **Comportamento attuale:** Finestra mobile che termina alla fine della nuova vacanza; 4 decimali.
- **Alternativa:** —.
- **Impatto economico:** —. **Impatto sul gameplay:** —.
- **Dipendenze:** —.
- **Raccomandazione:** Approvare.

### DEC-236 · M11-S02 · classe B

- **Descrizione:** Rientro anticipato immediato e automatico offline (`VACATION_END`), idempotenti; esito persistito e presa visione (registrata il 2026-12-08; fonte di dettaglio `docs/M11_S02_Decisioni_e_Proposte.md`; stato nel registro: Da approvare; effetto: Reversibile).
- **Fonte normativa:** Master §17 (rientro anticipato, ripresa automatica).
- **Comportamento attuale:** Rientro anticipato e automatico offline; esito persistito.
- **Alternativa:** —.
- **Impatto economico:** —. **Impatto sul gameplay:** —.
- **Dipendenze:** —.
- **Raccomandazione:** Approvare.

## G16 — Premium

Perimetro funzionale.

Classi nel gruppo: D 1.

### DEC-239 · M11-S02 · classe D

- **Descrizione:** Premium: programmazione di trattamenti e potature delle annate successive entro l'orizzonte, stessi costi; raccolte, irrigazione e industria esclusi (registrata il 2026-12-08; fonte di dettaglio `docs/M11_S02_Decisioni_e_Proposte.md`; stato nel registro: Da approvare; effetto: Reversibile).
- **Fonte normativa:** Master §17 (Premium: pianificazione avanzata, nessun bonus).
- **Comportamento attuale:** Programmazione futura di trattamenti e potature; raccolte, irrigazione e industria escluse.
- **Alternativa:** Estendere a irrigazione e ordini di materiali.
- **Impatto economico:** Nessuno (stessi costi). **Impatto sul gameplay:** Pianificazione anticipata.
- **Dipendenze:** DEC-238.
- **Raccomandazione:** Vedi verifica di conformità.

## G17 — Liquidazione delle aziende inattive

Proposta in esame.

Classi nel gruppo: C 1.

### DEC-241 · M11-S02 · classe C

- **Descrizione:** Proposta di liquidazione delle aziende inattive in tre fasi e per categoria, decisioni L-1…L-13 (registrata il 2026-12-08; fonte di dettaglio `docs/M11_S02_Decisioni_e_Proposte.md`; stato nel registro: Da esaminare (nessuna implementazione); effetto: —).
- **Fonte normativa:** Master §17 (eliminazione dopo la soglia).
- **Comportamento attuale:** Nessuna implementazione; inventario d'impatto in sola lettura.
- **Alternativa:** Vedi L-1…L-13.
- **Impatto economico:** Destino di attivi e passività. **Impatto sul gameplay:** Perdita definitiva dell'azienda.
- **Dipendenze:** `account.inactive_liquidation_rules`.
- **Raccomandazione:** Vedi `docs/M12_A01_Liquidazione.md`.
