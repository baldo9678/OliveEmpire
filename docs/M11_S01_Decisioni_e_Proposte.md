# M11-S01 — Decisioni, proposte e preparazione di M11

Data 2026-12-08. Base: commit 1300107 (M10-S02) + commit del proprietario fa12a9a. Balance e Master **3.5.22.13**; 3.5.22.12 archiviata in `docs/balance-history/` (Balance `…v3.5.22.12.sha256-2bbd5ef6.json`, Master `…v3.5.22.12.sha256-7bccfa57.md`).

Legenda: **[N]** normativa (Master/Balance); **[A]** approvata dal proprietario; **[P]** proposta o interpretazione da approvare; **[S]** superata. Nessuna DEC aperta è considerata approvata.

## 1. Decisioni del proprietario recepite in 3.5.22.13 [A]

| Tema | Recepimento | Chiavi |
|---|---|---|
| DEC-203 votazione straordinaria | 48 h: candidature nelle prime 24 h, voto nelle successive 24 h; un voto per azienda aderente avente diritto, segreto e immutabile; quorum 50%; eletto chi ha più voti; parità: maggiore anzianità di adesione al consorzio, poi ordine di candidatura; senza candidati o senza quorum il seggio resta vacante e si può chiedere una nuova votazione; nessun consigliere duplicato | `consortium.succession_vote_rules` |
| Inattività del consigliere | Decadenza dopo 168 h reali dall'ultimo accesso effettivo autenticato; non contano scheduler, elaborazioni automatiche, refresh dei token, polling in background, attività economiche automatiche | `consortium.board_inactivity_activity` |
| Piano da saturazione del fido | Soglia 80%; aumenti bloccati dopo 2 revisioni sature consecutive; piano dopo 4; capitale = fido effettivamente utilizzato; 4–12 annate; tasso fisso 6%; alla francese; nessuna nuova liquidità; nessun nuovo utilizzo durante il piano; conversione atomica senza duplicare l'esposizione; rientro dagli incassi invariato | `finance.revolving_saturation_plan_terms` (durata e tasso dalle chiavi esistenti `restructure_annate`, `restructure_rate`) |
| Fattibilità delle commesse consortili | Solo scorte esistenti, disponibili, compatibili, non riservate, non impegnate in altre commesse, nel distretto del consorzio, valide per qualità e vita residua; niente capacità futura, raccolti attesi, ordini non consegnati, merci ipotetiche; generazione simultanea senza sovrastima | `consortium.contract_feasibility_rule` |

Dettagli operativi ancora non normati (pending, 3.5.22.13): `finance.revolving_saturation_plan_duration_choice` — chi sceglie la durata del piano e cosa accade se l'azienda non la sceglie. Il Master §13 dice soltanto «piano rateale entro intervallo e tasso configurato»; il piano di rientro dei finanziamenti già esistente fa scegliere la durata all'azienda. Nessun altro coefficiente è cambiato; pending da 9 a 8.

## 2. Decisioni d'implementazione M11-S01

| ID | Decisione | Stato |
|---|---|---|
| DEC-211 | Votazione aperta automaticamente alla registrazione del seggio vacante (uscita o decadenza), con le regole fissate nello snapshot del mondo; nuova votazione su richiesta di un membro attivo dopo un esito senza eletto. Candidature e voto devono coprire esattamente `succession_vote_h` | [A] applicazione di DEC-203 |
| DEC-212 | Segretezza anche nel database: registro dei votanti (unicità, istante al minuto) separato dal conteggio per candidato (`cons_ballot_tally`), nessuna riga lega l'elettore alla scelta. Log e API riportano partecipazione e numero di schede, mai la scelta né i voti per candidato. Un secondo voto è sempre rifiutato (`ALREADY_VOTED`): non esiste replay idempotente perché il voto non è ricostruibile | [P] |
| DEC-213 | Anzianità di adesione = istante di ammissione dell'adesione attiva; chi esce e rientra riparte dalla nuova ammissione | [P] |
| DEC-214 | Accesso effettivo: login e registrazione; beacon `POST /api/v1/presence` inviato dall'applicazione solo all'apertura e alla navigazione dell'utente (al più ogni 5 minuti); ogni comando non GET. Le letture GET non aggiornano mai l'ultimo accesso. Registrazione al più ogni 5 minuti sull'orologio del server | [A] definizione; [P] meccanismo |
| DEC-215 | Consigliere in vacanza: nessuna eccezione. Le 168 h continuano a decorrere anche in vacanza; il seggio decade e va alla votazione straordinaria. Coerente con «la vacanza non azzera il conteggio» dell'inattività (Master §17) | [P] risposta al punto 2 della richiesta |
| DEC-216 | Piano da saturazione: dall'innesco (4ª revisione satura) nessun nuovo utilizzo del fido; conversione su scelta della durata dell'azienda (4–12) con anteprima; piano registrato come finanziamento di ristrutturazione (stato del credito «ristrutturazione»: niente nuovo credito, Master §13); blocchi mantenuti finché il piano è aperto | [P] (durata: pending) |
| DEC-217 | Interessi: maturati sul fido fino alla conversione (5750/2150), restano dovuti sul fido e si pagano dalla liquidità libera alla chiusura d'annata; non entrano nel capitale del piano. Il piano matura i propri interessi per rata come i finanziamenti | [P] verifica richiesta |
| DEC-218 | Conversione: Dr 2150 / Cr 2100 per l'utilizzato; nessun movimento di cassa; una sola conversione per fido (indice unico); il rientro automatico dagli incassi resta sull'utilizzato del fido (zero dopo la conversione) e non anticipa le rate del piano | [P] |
| DEC-219 | Fattibilità: commesse aperte in asta consumano prudenzialmente in ogni consorzio idoneo (l'aggiudicatario non è noto); aggiudicate consumano le unità mancanti nel consorzio vincitore; le nuove si valutano in ordine, generabili solo se un consorzio idoneo copre tutte le unità. Lotti: dei membri attivi, in siti del distretto, compatibili (prodotto, cultivar, metodo, formato o contenitore, Q minima), liberi, validi alla scadenza. Sola lettura: nessuna generazione (P0-12, P0-09). Rimosso il blocco M10-D5 | [A] criterio; [P] allocazione |
| DEC-220 | Vacanza: lettura completa (budget, durata massima, guardie, azioni automatiche, anteprima del rientro); attivazione verificata lato server e bloccata con `VACATION_FREEZE_PENDING` finché non sono approvate le regole del §5. Nessun congelamento parziale | [P] |
| DEC-221 | Guardie d'attivazione: insolvenza maturata (stato insolvente o insolvenza grave); conferimenti consortili riservati; ordini B2B accettati o coperti; contratti di mercato accettati; offerte in testa su aste attive; aste proprie con offerte; merci in transito (contratti in viaggio, B2B spediti, spedizioni, commesse consortili partite); forniture in consegna (concimi, packaging); restituzioni di contenitori pendenti. Le ultime due come «altre obbligazioni esterne incompatibili» | [N] + [P] |
| DEC-222 | Anteprima del rientro (OE-096): lotti alimentari disponibili (fresco, olio in ogni contenitore, olive da mensa e semilavorati) al valore contabile (costo storico), per prodotto e collocazione; lavorazioni industriali in corso indicate a parte; materiali non alimentari conservati | [P] |
| DEC-223 | Inattività: contatore, soglia e calendario degli avvisi visibili; nessun avviso inviato (canale da approvare) e nessuna eliminazione; inventario degli effetti in sola lettura | [P] |
| DEC-224 | Premium: piano Base per tutti; nessun pagamento, nessun flag amministrativo, nessuna funzione Premium nuova; prezzi e prova solo mostrati dal registro | [P] |
| DEC-225 | Sessioni: elenco delle proprie sessioni (dispositivo, IP mascherato), revoca solo delle proprie, idempotente; la sessione revocata non autentica più | [P] |

## 3. DEC-183…210: stato

| DEC | Oggetto | Stato |
|---|---|---|
| 183 | XP B2B alla consegna confermata | [A] (correzione di DEC-177 richiesta dal proprietario) |
| 184 | Membri compatibili e membri economici reali | [P] |
| 185 | Costo di costituzione su 5850, non conferito al fondo | [P] |
| 186 | Consiglio iniziale per ordine d'ammissione | [P]; la parte «seggi vacanti fino a P0-24» è [S] da DEC-203/211 |
| 187 | Cooldown 168 h | [P] |
| 188 | Anti-snipe | [P] |
| 189 | Quote; quote non pagate come arretrato | [P] |
| 190 | Conferimenti solo da siti del distretto, unità intere, fresco non conferibile | [P] |
| 191 | Riparto per unità | [P] |
| 192 | Contabilità della commessa | [P] |
| 193 | Regole dell'asta | [P] |
| 194 | Commessa coperta in attesa di P0-09, fallisce alla scadenza | [P] |
| 195 | Commesse `test_fixture` | [P] |
| 196 | Classificazione del conto 5850 | [P] |
| 197 | Scadenza dall'aggiudicazione | [P] |
| 198 | Conservazione del lotto alla scadenza | [P] |
| 199 | Attività = richiesta API autenticata | [S] dalla definizione approvata (3.5.22.13) e DEC-214 |
| 200 | Decadenza offline, regole del seggio vacante | [P] (base dell'attività aggiornata da DEC-214) |
| 201 | Seggio vacante fino all'approvazione delle regole | [S] da DEC-203/211 |
| 202 | Il cambio di consiglio non tocca gli obblighi | [P] (istruzione del proprietario) |
| 203 | Regole della votazione | [A] con parità per anzianità di adesione, poi ordine di candidatura |
| 204 | Donazioni | [P] |
| 205 | Saturazione misurata alla revisione annuale | [P] |
| 206 | Effetti a 2 e 4 revisioni senza piano | [S] dai termini approvati e DEC-216 |
| 207 | Variazioni del concesso | [P] |
| 208 | Rientro anche dagli incassi consortili | [P] |
| 209 | OE-036 consultazione, OE-094 incorporata | [P] |
| 210 | Generazione bloccata da P0-12, fattibilità, P0-09 | [S] per la fattibilità (DEC-219); P0-12 e P0-09 restano |

## 4. Preparazione M11 (rapporto)

### 4.1 Le otto decisioni M11 (`docs/M11_Preparazione.md` §5), riportate integralmente

1. **Ultimo accesso valido:** confermare la richiesta autenticata (DEC-199) oppure richiedere un login esplicito. — *Stato:* [A] per i consiglieri come «ultimo accesso effettivo autenticato» (non la semplice richiesta: polling e automatismi esclusi); [P] estensione della stessa definizione all'inattività dell'account (DEC-214), già usata per il contatore.
2. **Meccanismo di congelamento:**
   - opzione A, consigliata: un evento di sospensione per azienda che rinvia i suoi eventi della durata effettiva al rientro;
   - opzione B: un orologio logico per azienda.

   Va chiarito come rinviare interessi e imposte senza toccare i diritti dei terzi. — *Stato:* da approvare (proposta nel §5).
3. **Consigliere in vacanza:**
   - se perde il seggio (e il seggio entra nella votazione straordinaria);
   - come si concilia con «la vacanza non azzera il conteggio» dell'inattività;
   - le 168 h di inattività del consigliere continuano a decorrere durante la vacanza? — *Stato:* [P] DEC-215 (nessuna eccezione).
4. **Budget su finestra mobile:** come si contano i giorni (frazioni di giorno, inizio e fine in UTC). — *Stato:* da approvare (proposta nel §5).
5. **Eliminazione per inattività**, dettaglio contabile:
   - chiusura dei debiti (verso chi va la perdita: banca, fornitori);
   - destino della cassa residua;
   - terreni acquistati e starter;
   - crediti verso clienti già maturati. — *Stato:* da approvare; inventario in sola lettura implementato (§6).
6. **Premium senza sistema di pagamento:** solo flag amministrativo o trial; nessun incasso reale. — *Stato:* da approvare; oggi solo Base (DEC-224).
7. **Avvisi a 30, 60 e 83 giorni:** canale (notifiche in app) ed eventuale email. — *Stato:* da approvare; calendario visibile, nessun invio.
8. **Inserzioni e aste all'attivazione della vacanza:** ritiro automatico delle sole ordinarie; aste con offerte = obbligo che blocca l'attivazione. — *Stato:* coerente con Master §17; applicato nelle guardie e nell'anteprima (DEC-221), attivazione comunque bloccata.

### 4.2 Classificazione

| Categoria | Contenuto |
|---|---|
| Regole normative | Master §17 integrale (vacanza, guardie, rientro, inattività, Premium); `account.*` (14 giorni, 28/365 mobile, 90 giorni, avvisi 30/60/83, prezzi e prova); 3.5.22.13: voto, attività valida, piano da saturazione, fattibilità |
| Decisioni mancanti | M11 n. 2, 4, 5, 6, 7 (n. 3 proposta); durata del piano da saturazione; regole del §5 (scadenze ammissibili, chiusure d'annata durante la vacanza, quote consortili, crediti verso clienti, riallineamento fenologico, valorizzazione dei semilavorati) |
| Funzionalità implementabili e implementate | OE-038 profilo, sessioni e revoca, piano Base, inattività (contatore), vacanza in lettura con guardie e anteprima OE-096; attività valida; voto attivo; piano da saturazione; fattibilità (sola lettura) |
| Funzionalità mantenute bloccate | attivazione e rientro della vacanza; invio degli avvisi; eliminazione per inattività; acquisto Premium; generazione delle commesse (P0-12, P0-09); pianificazione Premium operativa (OE-095 resta consultazione) |
| Dipendenze esterne | sistema di pagamento (Premium); canale email (avvisi); requisiti privacy per la conservazione degli audit separata dall'account; i 100 mockup grafici (assenti dal repository, §7) |

## 5. Vacanza: verifica del congelamento e proposta

Master §17, integralmente: vacanza per Base e Premium, durata massima e budget a finestra annuale mobile da `account`. Congelamento aziendale completo: biologia, età, salute, riserve, crescita, lavori agricoli, irrigazione, produzione, usura, ammortamenti, rate, interessi, fornitori, imposte, salari, affitti, R&D, campagne, vendite, XP e liquidità. Non produce né spende. Debiti non cancellati; timer propri e scadenze ammissibili posticipati della durata effettiva. Il server e le altre aziende continuano, nessun diritto retroattivo a raccolti, premi o opportunità. Attivazione vietata con insolvenze già maturate, commesse/conferimenti vincolanti, bid o aste vincolanti, merci in transito o altre obbligazioni esterne incompatibili con sospensione; risolverle prima, non alterare diritti terzi. Ritirare inserzioni ordinarie automaticamente, rilasciare riserve non contrattuali. Rientro anticipato consentito, ripresa automatica alla scadenza. Al rientro azzerare ogni scorta alimentare (fresco, WIP, olive nei silos, semilavorati in fusti, olio anche in inox/IBC, prodotti confezionati, retail), perdita al costo storico; packaging non utilizzato, concimi, fitofarmaci e contenitori vuoti restano; contenitori riutilizzabili svuotati non duplicati. Asset, salute, età e fertilità preservati; fenologia riallineata al calendario corrente senza maturare retroattivamente frutti o raccolti persi. Non congelare tutto il server.

**Inventario dei punti da congelare** (motore 3.5.22): eventi per azienda dello scheduler (`scheduled_events`, molti con `company_id` nullo: consegne, contratti, retail, eventi consortili, da risolvere per payload); barriere d'annata (un evento sospeso precedente non deve bloccare la chiusura del mondo); dodici elaborazioni alla chiusura d'annata (agricoltura, industria, retail, centri di ricerca, management, ore macchina, quote consortili, fido, imposte, istantanea contabile, rating) e due all'apertura; aggiornamenti per slot agricoli, restituzioni dei contenitori, retail per centro, aggregazioni B2B, controlli di credito; deterioramento dei lotti calcolato dal tempo (irrilevante per gli alimentari, azzerati al rientro).

**Perché l'attivazione resta bloccata:** un congelamento parziale lascerebbe maturare rate, interessi, imposte o deterioramento oppure, al contrario, sospenderebbe diritti di terzi; entrambe le cose sono vietate. Servono le decisioni seguenti.

**Proposta da approvare:**
1. Meccanismo (opzione A): all'attivazione gli eventi pendenti dell'azienda sono «trattenuti» (esclusi dall'esecuzione e dalle barriere) e al rientro slittano della durata effettiva; le elaborazioni del mondo escludono l'azienda in vacanza; gli eventi nuovi dell'azienda nascono trattenuti.
2. Chiusure d'annata durante la vacanza: l'azienda è esclusa da tutte (ammortamenti, interessi, imposte, salari, R&D, revisione del fido, rating, quote): «non produce né spende». Da scegliere: quote consortili annuali non addebitate oppure addebitate come arretrato al rientro.
3. Scadenze ammissibili: rate bancarie, interessi, imposte e debiti verso fornitori slittano (Master §13: «debiti e fornitori esigibili offline salvo vacanza valida»). Da scegliere: crediti verso clienti incassati alla scadenza originaria (diritto del creditore aziendale, nessun pregiudizio a terzi) oppure slittati.
4. Riallineamento fenologico: al rientro ogni appezzamento riprende dallo slot corrente; gli slot persi non producono crescita né raccolto (nessuna maturazione retroattiva); se l'annata ha perso fioritura o allegagione il raccolto dell'annata è nullo.
5. Budget: giorni = ore effettive / 24 con frazioni, finestra mobile di 365 × 24 h in UTC calcolata sugli istanti di attivazione e rientro; durata richiesta in giorni interi da 1 a 14; ripresa automatica all'istante previsto.
6. Rientro: perdita alimentare in un'unica scrittura per lotto (5800 / 1200 al valore contabile), semilavorati delle lavorazioni in corso annullati al costo accumulato.

## 6. Inattività ed eliminazione: verifiche e regole mancanti

Prima di qualunque eliminazione irreversibile vanno verificati: debiti bancari, debiti commerciali, crediti, garanzie, beni impegnati, aste, contratti, consorzi, conservazione della storia contabile, impatto sugli altri giocatori. `inactivityDeletionImpact` li inventaria in sola lettura (finanziamenti, fido e interessi, debiti e crediti fornitori, imposte, crediti verso clienti, garanzie, riserve di merce e di cassa, aste come venditore e offerente, contratti di mercato, ordini B2B, conferimenti, adesione e seggio, donazioni, appezzamenti, sedi, scritture, controparti). Nessuna eliminazione è implementata. Regole da sottoporre: chi sopporta la perdita sui debiti chiusi (banca, fornitori, fisco); destino della liquidità residua; terreni acquistati e concessione starter; crediti già maturati; garanzie e beni gravati; aste, contratti e conferimenti in corso; seggio e voti in corso; conservazione tecnica della storia contabile.

## 7. Grafica: verifica del caricamento

Il commit del proprietario fa12a9a contiene soltanto `references/ux_import/.gitkeep`; il commit 59f4e3f un file di 1 byte `references/ux_imports`. Nessun file OE-001…OE-100 è presente sul branch, su `main`, in altri branch o tag. Il registro UX si aspetta `references/ux/OE-xxx.png`. Manifest generato (`docs/UX_Mockup_Manifest.md` e `.json`, script `scripts/m11/ux-manifest.py`): 100 mancanti, 0 duplicati, 0 associazioni ambigue, 0 formati non conformi. Lo script cerca anche in `references/ux_import/` e segnala nomi non canonici, estensioni diverse da PNG, contenuti duplicati e file senza ID; va rieseguito dopo il nuovo caricamento. Il catalogo dei 54 asset riutilizzabili non è presente nel repository (`public/assets/` assente): nessun asset inventato. Audit grafico: M12; stato `non_auditata`.
