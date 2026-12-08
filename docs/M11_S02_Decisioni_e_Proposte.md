# M11-S02 — Decisioni, proposte e completamento dell'account

Data 2026-12-08. Base: commit e6f6634 (M11-S01). Balance e Master **3.5.22.14**; 3.5.22.13 archiviata integralmente in `docs/balance-history/` (Balance `…v3.5.22.13.sha256-73642ef9.json`, Master `…v3.5.22.13.sha256-9364379c.md`). Migrazione `0060_v3522_m11_s02.sql`.

Legenda: **[N]** normativa (Master/Balance); **[A]** approvata dal proprietario; **[P]** proposta o interpretazione da approvare; **[S]** superata. Nessuna DEC aperta è considerata approvata.

## 1. Decisioni del proprietario recepite in 3.5.22.14 [A]

| Tema | Recepimento | Chiavi Balance / Master |
|---|---|---|
| Vacanza | Si sospendono soltanto gli eventi interni dell'azienda, riprogrammati al rientro della durata effettiva. Obblighi e incassi verso terzi mantengono le scadenze originali e sono contabilizzati durante la vacanza: incassi alla scadenza originale, quote consortili dovute, obbligazioni finanziarie e commerciali né cancellate né rinviate. Orologio del mondo mai sospeso; nessuna produzione o raccolta fuori dalle finestre biologiche; nessuna crescita, produzione, XP o beneficio per attività non svolte. Al rientro: regole del Master sulle scorte alimentari | `account.vacation_rules`; Master §17 (frase del «congelamento aziendale completo» riallineata: i terzi non si congelano) |
| Budget della vacanza | Ore reali effettive su finestra mobile UTC; massimo 336 h consecutive e 672 h ogni 365 giorni mobili; frazioni di giornata mai arrotondate | `account.vacation_max_days` × 24, `account.vacation_budget_rolling_days` × 24, `account.vacation_budget_period_days` (valori invariati) |
| Consiglieri | Nessuna eccezione: le 168 h dall'ultimo accesso effettivo autenticato continuano in vacanza; alla decadenza si applica la votazione DEC-203; gli obblighi consortili dell'azienda restano intatti | `consortium.board_inactivity_activity`; DEC-215 → [A] |
| Inattività dell'account | Stesso criterio di accesso effettivo dei consiglieri (non contano scheduler, polling, refresh dei token, elaborazioni in background, incassi e produzioni automatiche); avvisi in app a 30/60/83 giorni, idempotenti per periodo; un nuovo accesso effettivo azzera il periodo; nessuna eliminazione irreversibile | `account.inactivity_rules`, `account.inactive_notice_days` |
| Eliminazione delle aziende inattive | Regola dei 90 giorni recuperata (`account.inactive_days`); eliminazione **non attiva**: proposta di liquidazione al §5 da esaminare | `account.inactive_liquidation_rules` **pending** (nuova nota) |
| Premium | Attivazione solo amministrativa per test; nessun pagamento, nessun fornitore, nessuna attivazione autonoma, nessun privilegio amministrativo esposto, nessun vantaggio economico competitivo non normativo | `account.premium_activation` |
| Piano da saturazione del fido | Dopo 4 revisioni sature: nuovi utilizzi bloccati; 24 h reali per scegliere 4–12 annate; senza scelta conversione automatica in 12 annate; 6%, francese; capitale = utilizzato al momento della conversione (i rimborsi nelle 24 h lo riducono); nessuna nuova liquidità; nessun debito duplicato; interessi maturati separati | `finance.revolving_saturation_plan_duration_choice` (pending chiuso); DEC-216, DEC-217, DEC-218 → [A] |

Pending del Balance: 8 (chiusa la scelta della durata, aggiunte le regole di liquidazione). Hash 3.5.22.14 `c280913b…`.

## 2. Classificazione degli eventi: interni sospesi, verso terzi in corso (DEC-226 [P])

| Categoria | Durante la vacanza | Al rientro | Implementazione |
|---|---|---|---|
| Lavori agricoli autorizzati (passaggi, raccolte, rinnovi, impianti irrigui) | Sospesi (`held_by`) | Slittati della durata effettiva; falliti con rilascio di mezzi, riserve e materiali se escono dalla finestra biologica | `VACATION_SUSPENDED_EVENTS`, `shiftPassesAfterVacation` |
| Biologia (aggiornamenti per slot, bilancio idrico, chiusura biologica d'annata) | Non elaborata | `slot_done` riallineato al calendario corrente senza crescita retroattiva | `agriSlotUpdate`, `onSeasonCloseAgri` |
| Età, potature, rinnovi | Non avanzano | Annate sospese in `agri_plot_state.paused_annate` (identità del terreno immutabile) | DEC-229 |
| Lavorazioni industriali, campagne, fermentazioni, pulizie, retrofit | Sospese | Timer slittati della durata effettiva | 13 tabelle di timer, eventi `IND_*` |
| Retail (cantiere, tick di vendita), R&D (passi, centro) | Sospesi | Slittati | idem |
| Ammortamenti, manutenzioni, costi d'esercizio retail e R&D | Non addebitati | — | `charge*ForSeason` |
| Crediti verso clienti | **Incassati alla scadenza originale** | — | `RECEIVABLE_DUE` non sospendibile |
| Rate e interessi dei finanziamenti, revisione del fido, piano da saturazione | **Alle scadenze originali** | — | `LOAN_PAYMENT`, `FIN_*` |
| Imposte, rating, chiusura contabile d'annata | **Regolari** | — | `closeFinance` |
| Quote consortili annuali | **Dovute e pagate** alla chiusura d'annata | — | `chargeConsortiumDuesForSeason` |
| Fornitori (debiti commerciali) | **Alle scadenze originali** | — | eventi fornitori non sospendibili |
| Stipendi dei manager e affitti | Continuano (DEC-227 [P]) | — | contratti verso terzi |
| Decadenza dei consiglieri, avvisi d'inattività | **Continuano** | — | eventi non sospendibili |
| Scorte alimentari | Ferme | Azzerate al costo storico (Master §17) | DEC-233 |

## 3. Decisioni d'implementazione M11-S02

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

Stato delle DEC M11-S01: DEC-215 [A]; DEC-216, DEC-217, DEC-218 [A] (piano approvato); DEC-220 [S] (attivazione sbloccata); DEC-222 [A] come applicazione del Master; DEC-223 [S] (avvisi attivi); DEC-224 [S] da DEC-238; DEC-212, 213, 214 (meccanismo), 219 (allocazione), 221, 225 restano [P]. MIG-DISC-43 e MIG-DISC-44 chiuse; MIG-DISC-45 aperta (liquidazione); MIG-DISC-46 aperta (grafica).

## 4. Verifiche eseguite

| Requisito | Verifica | Prova |
|---|---|---|
| Attivazione reale, idempotenza, concorrenza | Due attivazioni concorrenti: una sola vacanza; seconda rifiutata `VACATION_ACTIVE` | integr. m11-s02 «Budget e attivazione» |
| Rientro anticipato | 1,25 h: passaggi slittati esattamente di 1,25 h, budget 670,75 h | idem; e2e A |
| Rientro automatico offline | `VACATION_END` elaborato dal drain senza API; esito `auto` | integr.; e2e fase 2 |
| Esaurimento del budget | 200 h godute: 500 h rifiutate (`MAX_CONSECUTIVE`, `BUDGET`); finestra mobile | integr.; unit m11-s02 |
| Obblighi verso terzi | Credito incassato alla scadenza originale durante la vacanza; quota consortile dell'annata pagata alla chiusura | integr. «chiusura d'annata» |
| Chiusure contabili in vacanza | Nessun ammortamento per V2, addebitato all'azienda di confronto; riconciliazioni verdi | idem |
| Consigliere | Decade dopo 168 h in vacanza, seggio vacante, votazione aperta; adesione attiva | idem |
| Scorte alimentari | 120 kg al costo storico 480 € su 5800; lotto `scrapped` | idem |
| Finestre biologiche | Vacanza lunga: passaggi falliti, prenotazioni e riserve rilasciate, materiali conservati | integr. «vacanza lunga» |
| Avvisi | 30 e 60 giorni dopo 61 giorni, idempotenti, prossimo a 83; accesso: nuovo periodo | integr. «Avvisi» |
| Premium | `PREMIUM_REQUIRED`, rotte inesistenti (404), attore non admin rifiutato, audit, isolamento, stesso costo, `BEYOND_HORIZON`, revoca non retroattiva | integr. «Premium»; e2e P |
| Fido 24 h | Rimborso nelle 24 h: capitale 7.500 €; conversione automatica 12 annate; scelta scaduta; concorrenza scelta/incasso: un piano, capitale + rimborsi = utilizzato | integr. «Piano da saturazione»; e2e F1/F2 |

## 5. Proposta di liquidazione delle aziende inattive (da esaminare, nessuna implementazione)

Base normativa (Master §17): dopo la soglia si chiudono o rilasciano le obbligazioni verso terzi **secondo contratto**, si rimuovono inserzioni, merci, cassa e asset, si liberano i terreni alla disponibilità NPC, si chiudono i debiti nel ledger, si revoca l'adesione; le donazioni consortili restano; nessuna distribuzione gratuita ad altri account; non si cancellano proprietà o crediti legittimi di controparti. Il Master **non** stabilisce priorità dei creditori, prezzi di liquidazione né procedure di espropriazione: questa proposta non li inventa e li elenca come decisioni.

### 5.1 Struttura proposta in tre fasi

1. **Blocco alla soglia** (giorno 90): azienda in stato `inactive_locked`. Nessun nuovo comando, nessuna nuova obbligazione; obbligazioni esistenti alle scadenze originali come in vacanza (eventi verso terzi attivi, interni sospesi). Reversibile con un accesso effettivo entro un periodo di grazia (durata: **decisione L-1**).
2. **Liquidazione ordinata**, solo dopo la grazia e solo con regole approvate: realizzo degli attivi, estinzione delle passività nell'ordine approvato, chiusura delle posizioni verso terzi. Idempotente, a passi registrati, con anteprima per l'amministrazione.
3. **Archiviazione**: storico contabile, movimenti e audit conservati in sola lettura e separati dall'account di gioco; azienda `archived`; nome e quote liberati.

### 5.2 Trattamento per categoria

| Categoria | Proposta | Decisione richiesta |
|---|---|---|
| Concessione iniziale (terreno starter) | Restituita alla disponibilità NPC senza valore di realizzo (concessione gratuita); storia dell'appezzamento archiviata | L-2: restituzione senza realizzo? |
| Terreni acquistati | Liberati alla disponibilità NPC (Master); valore di realizzo **non normato** | L-3: prezzo (valore contabile, catalogo, asta, nessuno) e destinatario dell'eventuale incasso |
| Edifici e sedi | Rimossi o messi all'asta; nessun prezzo definito | L-4: asta tra giocatori, ritiro NPC o cancellazione al valore contabile |
| Macchinari e serbatoi | Come gli edifici; contenitori con merce di terzi esclusi | L-4 |
| Scorte alimentari | Azzerate al costo storico (stessa regola del rientro dalla vacanza) o vendute | L-5: azzeramento o realizzo |
| Materiali (concimi, fitofarmaci, packaging, contenitori vuoti) | Come le scorte | L-5 |
| Crediti commerciali | Restano esigibili: incassati alle scadenze originali prima della chiusura; nessuna cancellazione a danno del cliente | L-6: attesa delle scadenze o cessione |
| Debiti bancari (mutui, fido, piani) | Estinti con la liquidità realizzata secondo l'ordine approvato; residuo non coperto → **decisione** (perdita della banca NPC, insolvenza registrata) | L-7: ordine tra creditori; trattamento del residuo |
| Debiti commerciali (fornitori NPC e giocatori) | Pagati nell'ordine approvato; i crediti di altri **giocatori** non si cancellano | L-7; L-8: tutela specifica dei giocatori creditori |
| Debiti fiscali | Pagati nell'ordine approvato | L-7 |
| Garanzie (personali, reali, fideiussioni) | Escusse secondo contratto; nessuna regola di escussione nel Master | L-9 |
| Aste, contratti, commesse | Offerte non vincolanti ritirate; vincolanti eseguite o risolte **secondo contratto**; inserzioni ritirate | L-10: risoluzione dei vincolanti (penale? esecuzione?) |
| Adesione consortile | Revocata; quote dell'annata dovute; donazioni restano al fondo; seggio vacante → DEC-203 | L-11: quote non ancora maturate |
| Cassa residua | Dopo le passività: nessuna distribuzione ad altri account (Master); destinazione | L-12: distrutta (uscita dal sistema) o fondo NPC |
| Storico contabile | Conservato in sola lettura, separato dall'account; esportazione per audit | L-13: durata di conservazione e privacy |

Implementazione già predisposta: inventario dell'impatto in sola lettura (`inactivityDeletionImpact`, M11-S01) e blocco dell'eliminazione; nessuna scrittura distruttiva esiste nel codice.

## 6. Premium: perimetro

Funzioni Premium del Master (§17, §5) e della roadmap: pianificazione avanzata su orizzonte configurato (`clock.premium_schedule_days` = 14 giorni reali), strumenti di analisi/anteprima; mai bonus produttivi, prezzo, XP, capienza o accesso a cultivar. Implementato: calendario avanzato OE-095 con programmazione delle annate successive (trattamenti e potature). Già disponibili a tutti (Base): anteprime, preventivi, previsione di liquidità. Il passaggio Base/Premium non altera attività già avviate (verificato con la revoca dopo un'autorizzazione futura). Prezzi e trial non applicabili: nessun pagamento.

## 7. Grafica

Ricontrollati tutti i rami remoti (`main`, `migration-v3.5.22`): **0 file `OE-*.png`**; nessun catalogo dei 54 asset nel repository (presente solo il registro legacy `docs/assets/Olive_Empire_Registro_Asset.csv`, 293 voci v3.0). Nessun mockup sostitutivo generato; audit grafico `non_auditata`; redesign non avviato. Il catalogo dei 54 asset è approvato: il principio di riuso resta (stesso componente per accessi incrociati e mobile, nessuna pagina duplicata).
