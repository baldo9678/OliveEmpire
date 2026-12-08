# M12-A01 — Eliminazione e liquidazione delle aziende inattive (L-1…L-13)

Data 2026-12-08. Base: Master/Balance 3.5.22.14. Parametro sospeso: `account.inactive_liquidation_rules`. Proposta d'origine: DEC-241 (`docs/M11_S02_Decisioni_e_Proposte.md` §5). **L'eliminazione effettiva resta disattivata**: nessuna scrittura distruttiva esiste nel codice, l'inventario d'impatto (`inactivityDeletionImpact`) è in sola lettura.

## 1. Vincoli normativi (Master §17 e collegati)

- Soglia: `account.inactive_days` = 90 giorni dall'ultimo accesso effettivo; avvisi a 30/60/83 (attivi dalla 3.5.22.14).
- Dopo la soglia: chiudere o rilasciare le obbligazioni verso terzi **secondo contratto**, rimuovere inserzioni, merci, cassa e asset, liberare i terreni alla disponibilità NPC, chiudere i debiti nel ledger, revocare l'adesione; le donazioni consortili restano al fondo.
- Nessuna distribuzione gratuita ad altri account; non si cancellano proprietà o crediti legittimi di controparti.
- Conservazione tecnica degli audit separata dall'account di gioco, nel rispetto dei requisiti privacy applicabili.
- Il Master **non** fissa: priorità dei creditori, prezzi di liquidazione, procedura di escussione delle garanzie, periodo di grazia, destino della cassa residua. Le raccomandazioni che seguono non introducono numeri nuovi: dove serve una durata riusano parametri già nel registro.

## 2. Criteri economici adottati per le raccomandazioni

1. **Nessuna creazione di moneta**: la liquidazione non può generare liquidità per nessun giocatore che non derivi da un pagamento reale di un altro soggetto.
2. **Nessuna distruzione di crediti dei giocatori**: le perdite non recuperabili ricadono sui soggetti NPC (banca, fisco, fornitori NPC), che non hanno conto economico di gioco.
3. **Nessun arbitraggio**: un giocatore non deve poter acquistare beni della liquidazione sotto un prezzo formato dal mercato, né provocare la liquidazione di altri.
4. **Riuso dei meccanismi esistenti** (aste di asset, scadenze automatiche, regola alimentare della vacanza), senza nuove procedure.
5. **Reversibilità** fino alla fase di liquidazione: un accesso effettivo durante la grazia annulla tutto.

## 3. Le tredici decisioni

| ID | Oggetto | Opzioni | Raccomandazione | Motivazione |
|---|---|---|---|---|
| L-1 | Periodo di grazia dopo il blocco al 90° giorno | (a) nessuna grazia; (b) una durata nuova da fissare; (c) fino alla prima chiusura d'annata successiva al blocco (almeno `clock.season_real_h` = 168 h) | **(c)** | Nessun numero nuovo; lascia maturare gli incassi e le scadenze contrattuali dell'annata in corso; un accesso effettivo durante la grazia riporta l'azienda operativa |
| L-2 | Concessione iniziale (terreno starter) | (a) restituzione al registro NPC senza realizzo; (b) asta | **(a)** | È gratuita e non cedibile (Master §11): nessun valore da realizzare; storia dell'appezzamento archiviata |
| L-3 | Terreni acquistati | (a) liberati al registro NPC senza incasso (lettera del Master); (b) asta di asset fra giocatori con prezzo di partenza = valore netto contabile, poi registro NPC se invenduti; (c) riacquisto NPC al valore contabile | **(b)**, con modifica del Master | (a) distrugge valore che spetterebbe ai creditori; (c) crea moneta dal nulla; (b) usa un prezzo formato dal mercato e paga i creditori. Richiede di integrare la frase «liberare terreni alla disponibilità NPC» con «se invenduti all'asta» |
| L-4 | Edifici, sedi, macchinari, serbatoi | (a) asta di asset, poi rimozione a zero; (b) rimozione al valore contabile (perdita) | **(a)** per gli asset già ammessi alle aste; impianti industriali esclusi dalle aste (DEC-094) rimossi a zero | Stesso criterio di L-3; contenitori con merce di terzi esclusi fino alla restituzione |
| L-5 | Scorte alimentari e materiali | (a) azzeramento al costo storico (regola del rientro dalla vacanza); (b) realizzo | **(a)** per gli alimentari; materiali (concimi, fitofarmaci, packaging, contenitori vuoti) azzerati allo stesso modo | Senza P0-12 non esiste un acquirente NPC; il realizzo P2P richiederebbe un venditore attivo. Coerente con la regola ludica della vacanza |
| L-6 | Crediti commerciali | (a) incasso alle scadenze originali durante grazia e liquidazione; (b) cessione | **(a)** | Gli incassi sono già automatici e offline; nessuna nuova procedura, il cliente paga quanto dovuto |
| L-7 | Ordine dei creditori | (a) pro rata fra tutti; (b) ordine fisso per categoria; (c) garantiti sul proprio bene, poi giocatori, poi NPC pro rata | **(c)** | Protegge i giocatori (Master: crediti legittimi non cancellati) e assegna le perdite ai soggetti NPC, che non hanno risultato di gioco |
| L-8 | Tutela dei giocatori creditori (consorzio, P2P, aste) | (a) nessuna priorità; (b) priorità piena | **(b)**, entro la liquidità realizzata | Coerente con L-7; il residuo non coperto è registrato come perdita del creditore giocatore solo se la liquidità è esaurita (da segnalare in UI) |
| L-9 | Garanzie | (a) escussione del bene gravato a favore del finanziatore; (b) nessuna escussione | **(a)**: il bene gravato va all'asta (L-3/L-4) e il ricavato estingue prima il finanziamento garantito | Applica la logica di DEC-181 (vendita di bene gravato con estinzione contestuale) |
| L-10 | Aste, contratti, commesse | (a) tutti risolti; (b) secondo contratto | **(b)**: inserzioni P2P e offerte non vincolanti ritirate al blocco; offerte d'asta vincenti mantenute fino alla chiusura (bene acquisito e poi liquidato); conferimenti consortili assegnati mantenuti riservati fino alla scadenza della commessa; ordini B2B accettati non evadibili falliscono con `commercial.b2b_failure_penalty` | Nessun danno agli altri membri del consorzio (consegna tutto o niente) né ai venditori in asta |
| L-11 | Adesione consortile | (a) revoca al blocco; (b) revoca dopo gli obblighi | **(b)**: revoca dopo la risoluzione dei conferimenti vincolanti; quota annuale dell'annata in corso dovuta, nessuna quota futura; seggio vacante → votazione DEC-203; donazioni al fondo | Master §12 (uscita solo dopo obblighi risolti) e §17 (donazioni restano) |
| L-12 | Cassa residua dopo le passività | (a) esce dal sistema; (b) fondo NPC; (c) ai soci di consorzio | **(a)** | (c) è una distribuzione vietata; (b) non ha uso nel modello; (a) evita ogni trasferimento |
| L-13 | Storico contabile e audit | (a) conservazione in sola lettura separata dall'account, durata da politica privacy; (b) cancellazione | **(a)**; durata e pseudonimizzazione da fissare con la politica privacy del proprietario | Master §17; necessario per l'audit e per le controparti |

## 4. Procedura proposta (non implementata)

1. **Giorno 90**: stato `inactive_locked`; comandi bloccati come in vacanza; eventi interni sospesi; obbligazioni verso terzi alle scadenze originali; inserzioni P2P ritirate. Notifica in app.
2. **Grazia (L-1)**: un accesso effettivo riporta l'azienda operativa (stesso rientro della vacanza, con perdita alimentare solo se la grazia supera l'annata: da decidere insieme a L-1).
3. **Liquidazione**: aste dei beni (L-3, L-4, L-9) → incassi (L-6) → azzeramento scorte (L-5) → pagamento dei creditori nell'ordine L-7/L-8 → chiusura delle passività residue NPC come perdita del creditore NPC → cassa residua fuori dal sistema (L-12). Ogni passo idempotente e registrato, con anteprima amministrativa.
4. **Archiviazione (L-13)**: azienda `archived`, ledger e audit in sola lettura; nome e quote liberati.

## 5. Test di accettazione per l'attivazione futura

- Liquidazione idempotente rieseguita da capo: nessuna scrittura duplicata.
- Ledger in pareggio a ogni passo; nessuna liquidità creata (somma delle casse dei giocatori variata solo dagli acquisti all'asta).
- Crediti di altri giocatori: pagati per intero se la liquidità basta, altrimenti residuo segnalato; mai cancellati in silenzio.
- Commessa consortile con conferimento dell'azienda bloccata: esito invariato per gli altri soci.
- Accesso durante la grazia: azienda operativa, nessuna perdita oltre quelle previste.
- Isolamento: nessuna rotta utente avvia o modifica la liquidazione.
