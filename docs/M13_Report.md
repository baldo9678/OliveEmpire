# M13-PLAYABLE — Report sintetico

Baseline f23c4bb. Scenario sandbox `m13_v1` (= b10_v1 + spedizione dei gruppi HoReCa sotto pallet). Migrazione **0068** (solo ampliamento di un vincolo CHECK). Master e Balance restano 3.5.22.16: nessun valore economico modificato.

## Funzionalità completate
- **P0 Ordini HoReCa sotto pallet.** Finestra di 24 h invariata. Alla chiusura un gruppo incompleto parte (stato `partial_ready`) se la merce è riservata; trasporto a carico del compratore alla tariffa minima di 1 pallet equivalente (prima fascia, regole esistenti), mostrato già nell'offerta; nessuna penale per il solo pallet incompleto; penale di fallimento (10%) e di ritardo invariate per gli inadempimenti reali. Test d'integrazione: 6 ordini da 64 confezioni totali, partenza, credito, incasso, scorta scaricata una sola volta, riconciliazione.
- **P1 Magazzino centralizzato.** `/magazzino` mostra in alto tutte le sedi e i depositi agricoli: olive fresche, olio sfuso, semilavorati, confezionati, packaging, contenitori, concimi, fitofarmaci. Disponibile/impegnato, sede, qualità, scadenza, valore storico; lotti compatibili raggruppati (conteggio lotti, tracciabilità nel dettaglio per sede); link alle azioni esistenti. Endpoint di sola lettura `GET /warehouse/central` sopra `siteInventory` e `materialStock`: nessun secondo inventario. Funziona anche senza sede industriale.
- **P2 Assistente agronomico** (Uliveti). Terreno, stagione, finestre aperte, acqua, raccolto atteso, finestra di raccolta, trattamenti consigliati (finestre aperte), materiali necessari/in scorta/mancanti, costo stimato (preventivo trattamenti + preventivo materiali). Dati non determinabili dichiarati come tali. Pulsanti verso Trattamenti, Acquisto materiali, Potatura, Raccolta. Solo formule e preventivi esistenti.
- **P3 Assistente industriale** (Stabilimenti, UX-B07-01). Lotti in coda con qualità e rischio a 24 h (formula `decayedQuality` esistente), vasche pronte per la campagna, capacità e coda per linea, vasche e maturazioni, spazio, cause dei blocchi, lavorazioni. La perdita **in euro non è mostrata**: DEC-244-Q è ancora aperta, è dichiarato nel pannello. Endpoint di sola lettura `GET /industry/assistant`.

## Rinviato
- **P4 Dashboard operativa**: non avviata per il budget.
- Pulsanti diretti da lotto a vendita HoReCa/agenti dal magazzino: solo collegamenti alle pagine.
- Perdita economica dei semilavorati in attesa (richiede DEC-244-Q).
- Modifica del testo del Master per la regola HoReCa: non fatta (la regola è attiva solo in `m13_v1`); da recepire al prossimo bump del Balance. Decisione: `docs/M13_Report.md` §Regola.

## Regola recepita (autorizzazione del 15/12/2026)
Gruppi HoReCa incompleti spediti alla chiusura della finestra di 24 h; merce disponibile e conforme; tariffa minima a carico del compratore; nessuna penale per il pallet incompleto; penali confermate per gli inadempimenti del venditore; nessuna duplicazione di costi, scorte o consegne.

## Test
- Integrazione `m13-partial-pallet` (2 test: spedizione sotto pallet; endpoint di magazzino e assistente in sola lettura). Il caso «scorte insufficienti» non ha un test nuovo: resta coperto dal fallimento con penale di `m12-b07b` e `m12-b04`; il caso «pallet completo» è nei test B04 (`pallet_ready`); il caso «ordine piccolo isolato» è uno degli esiti del test M13 (1 ordine, 20 confezioni).
- Suite completa (`docs/test-evidence/m13/suite.log`): 127 file su 128 e 1019 test su 1020 superati. L'unico fallimento era il test nuovo `m13-partial-pallet` (la campagna lead piccola, estrazione deterministica per azienda, non portava clienti): corretto ripetendo la campagna, poi eseguito da solo 3 volte di seguito con esito positivo (casi: 1 ordine isolato da 20 confezioni, 4 ordini aggregati da 92). **La suite completa non è stata rieseguita dopo la correzione** (budget): solo quel file è stato rieseguito. Web 24/24. Typecheck backend e web puliti. `m00:validate` 3.5.22.16.
- **Browser** (`e2e-m13`, 28/28, `docs/test-evidence/m13/e2e-m13.log`, screenshot in `docs/screenshots/m13/`). Percorsi giocabili senza fixture, tutti dall'interfaccia salvo gli ordini di materiali e l'affitto della sede, fatti via API come investimenti del giocatore (come in B02):
  - A agricoltore: nuova azienda, assistente agronomico con mancanze e costo, acquisto materiali, trattamenti, irrigazione, raccolta dall'interfaccia, magazzino centralizzato, vendita al mercato, incasso, riconciliazione;
  - B trasformatore: sede con crivellatrice e silos, acquisto al mercato con preventivo, campagna, assistente industriale (prima e dopo), maturazione, vendita del semilavorato, incasso.
- **Non provato nel browser:** il piccolo ordine HoReCa dalla generazione all'incasso. È provato solo come integrazione (`m13-partial-pallet`, con campagna lead, ordini generati dal motore, accettazione, partenza, incasso). Fixture dichiarata in quel test: solo il lotto confezionato e il livello di ufficio.

## Bug residui noti
- Nessun bloccante emerso. Aperti: reputazione HoReCa non ancora ricontrollata a fine annata con la nuova regola (da osservare giocando); dashboard operativa assente; le 74 grafiche non sono collegate.

## VPS (da eseguire dal proprietario)
1. Backup del database della sandbox (`pg_dump`).
2. `git fetch origin && git checkout migration-v3.5.22 && git pull --ff-only`.
3. `pnpm install --frozen-lockfile` (nessuna dipendenza nuova, per sicurezza).
4. **Migrazione 0068** applicata automaticamente al riavvio (`[migrate] 68 migrazioni applicate`): solo ampliamento di un vincolo, nessun dato toccato, compatibile con i mondi esistenti.
5. Riavviare la sandbox. Lo scenario predefinito dei mondi **nuovi** è `m13_v1`; i mondi esistenti restano con le regole con cui sono nati. Per creare mondi con le regole precedenti: `SANDBOX_NPC_SCENARIO=b10_v1`.
6. Nessun calcolo P0-09 né uso della VPS per la geografia.

## Nuova partita senza perdere i salvataggi
Barra gialla della sandbox → «Nuova partita» → nome del mondo → scrivere `NUOVA PARTITA` → «Crea il mondo». Il mondo attuale resta salvato e riprendibile con «Riprendi partita» (scrivere `RIPRENDI`). Non usare reset né cancellazioni.
