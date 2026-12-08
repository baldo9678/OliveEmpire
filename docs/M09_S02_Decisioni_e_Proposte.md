# M09-S02 — Decisioni, stato delle discrepanze e verifiche

Data: 2026-12-08 · Branch `migration-v3.5.22` · Master e Balance **3.5.22.11** (approvazioni del proprietario del 2026-12-07: P0-10, P0-11 componente IN, sette decisioni M09, MIG-DISC-31, 34, 35, 36). Release 3.5.22.10 archiviata in `docs/balance-history/` (Balance `sha256-0bcb71e2…`, Master `sha256-9edd74e2…`).

## 1. DEC-163…171 (testo integrale, M09-S01) e stato dopo la 3.5.22.11

| ID | Decisione | Motivo |
|---|---|---|
| DEC-163 | Avvio di una ricerca solo con un centro proprio attivo (slot e livello massimo dal centro). Senza P0-10 nessun centro è costruibile, quindi l'avvio è bloccato con motivo in produzione. | Storico v3.5.21 «progressi paralleli secondo slot centro» e mockup; il Master non ammette esplicitamente la ricerca senza centro (decisione 3). |
| DEC-164 | Rata pagata all'inizio di ogni annata di ricerca dalla liquidità disponibile (contabile − prenotazioni attive); nessuna prenotazione delle rate future. Rata non pagabile alla scadenza → pausa (avanzamento conservato, completamento sospeso). Ripresa solo su richiesta, con pagamento della rata e slittamento di tutte le scadenze residue della durata della pausa. | Master «pausa senza pagamento»; v3.5.21 «pagamento a inizio step». |
| DEC-165 | Rata = costo/annate arrotondata al centesimo per difetto; l'ultima riconcilia. | v3.5.21. |
| DEC-166 | Opex del centro attivo addebitato alla chiusura di ogni annata (5700), annata intera senza pro rata. | Balance `center_opex` per annata; pro rata non normato. |
| DEC-167 | Ricerca e opex del centro su 5700 (costo d'esercizio, flussi operativi): riducono risultato, PN, DSCR storico e rating; mai capitalizzati, mai garanzia, nessuna finalità di credito. | Master §15; P0-21. |
| DEC-168 | Livello massimo dei manager = livello dell'ufficio della sede HQ (≤ 6); senza HQ nessun manager. | Master §15 «un solo manager per ruolo nella sede HQ»; storico HQ/C-level. |
| DEC-169 | Costo amministrativo di base calcolato (fisso + sedi attive + paesi oltre il primo da prefisso del distretto + fasce marginali sul fatturato medio 4xxx delle ultime `admin_rolling_annate` annate chiuse) e mostrato come preventivo, **non addebitato**. Inefficienza del CEO sulle sedi attive; altri ruoli non calcolati. | Basi idonee e «sede operativa» non definite. |
| DEC-170 | Abbandono di una ricerca non implementato. | Solo «I» nello storico. |
| DEC-171 | Garanzia in asta attiva non ammissibile (preventivo ed erogazione). | Escutibilità (1.2). |

Stato: DEC-163 superata nella sostanza dalla decisione approvata 3 (ricerca subordinata al centro, ora costruibile); DEC-169 superata: il costo amministrativo ora è addebitato (DEC-176); DEC-164…168, 170, 171 restano come implementate e **da approvare**.

## 2. Nuove decisioni operative M09-S02 (da approvare)

| ID | Decisione | Motivo |
|---|---|---|
| DEC-172 | Centro di ricerca come componente dedicata di una sede **di proprietà e attiva** (sedi in affitto escluse): terreno aggiuntivo `Δsuperficie × center_land_to_cover × land_eur_m2` sommato al terreno della sede (1500); capex del centro su 1520, registrato nel centro (`rd_centers.capex_eur`) e ammortizzato a ogni chiusura su `property.life_building_annate` (5600/1590), **senza** manutenzione degli edifici (l'opex del centro la sostituisce). Sede con centro (o lavori in corso) non cedibile all'asta. | Componente dedicata (approvazione P0-10); la cessione del centro con la sede non è normata. |
| DEC-173 | Lavori del centro un livello per volta, nella stessa sede del centro; prenotazione integrale all'avvio, pagamento, capitalizzazione e attivazione al completamento (evento `RD_CENTER_COMPLETE`); livello 1 immediato (`center_new_h[0] = 0`); non finanziabile né con il fido; preventivo con importo atteso (preventivo cambiato → ricalcolo). | Modello senza SAL; durate degli uffici (approvate). |
| DEC-174 | Opex del centro, costi amministrativi, diseconomie e stipendi non pagabili per liquidità insufficiente → debito operativo nel sottoregistro (origini `research_center`, `management`), mai saldo di cassa negativo. | Stesso trattamento delle manutenzioni (P0-13). |
| DEC-175 | Retrofit IN verso il livello IN corrente dell'azienda; linea ferma (`status upgrading`) per la durata dell'upgrade del livello della macchina; prenotazione all'avvio, pagamento e capitalizzazione (1530, `capex_eur` della macchina) al completamento; ore di lavoro, ore strutturali, età e usura invariate; benefici IN (capacità, costi diretti di lavorazione CR/FR, usura sull'incremento) solo sulla macchina, dal completamento, riga del livello installato. Costi diretti delle catene secondarie e del confezionamento: riduzione non applicata (componente macchina non separata). | P0-11 IN approvato; decisione 4. |
| DEC-176 | Management: base eleggibile di ciascun ruolo = costo amministrativo di base A × `admin_role_weights`; metriche: CEO sedi attive, CFO flussi economici dell'ultima annata chiusa (ricavi 4000–4200 + costi operativi), COO capex produttivo (macchine + edifici di proprietà), CMO clienti ponderati del CRM (`client_weight`), CHRO non misurato (costo del lavoro non separato: inefficienza 0). Addebito a ogni chiusura su 5300 (A, diseconomie nette, stipendi pro rata alle ore in carica); sinergia CEO e benefici specifici COO/CMO/CHRO non applicati (componenti di costo eleggibili da classificare; lo storico v3.5.21 elenca energia, acqua, manodopera, manutenzione, materiali, esclusi materie prime acquistate, salari manager e oneri finanziari); applicati sconto CFO sui nuovi contratti (fido incluso) e riduzione CEO della durata delle nuove ricerche (snapshot). Contratto: fine alla chiusura dell'annata `hired + contract_annate − 1`, nessun rinnovo automatico; preavviso alla chiusura dell'annata corrente + preavviso − 1; uscita anticipata con indennità sulle annate residue. | Decisioni 5 e 6 approvate; base non classificabile sul piano dei conti 3.5.22 (un solo conto 5100). |
| DEC-177 | XP: consegna B2B alla partenza (ricavo e COGS), vendita diretta al tick; VA = ricavo − commissione di canale − costo esterno della merce (`inventory_lots.ext_cost_eur`: acquisti `purchase`/`trade_in` al valore, trasformazioni nella stessa azienda per genealogia, riduzioni proporzionali; olive proprie zero); idempotente per evento; livello monotono; premi alle soglie una volta su 4900 senza XP. Achievement non attivi (contatori per ramo e VA di fase non predisposti). | Decisioni 1–2 approvate; nessun moltiplicatore o soglia nuova. |
| DEC-178 | Fido: conto 2150; concessione (o aumento) entro `revolvingTerms`, conta intero nell'impegnato; utilizzo automatico per la sola parte scoperta negli usi ammessi integrati: acquisti P2P di olive/olio e packaging (trasporto compreso nel totale), ordini di packaging, ordini di concimi e fitofarmaci, manutenzione industriale alla chiusura; acqua/energia non ancora integrate come utilizzo separato (l'irrigazione è limitata dalla liquidità libera); rientro automatico negli incassi da crediti B2B, riscossioni retail e vendite P2P (scrittura separata, stessa transazione); interessi semplici sull'utilizzato maturati a ogni movimento e alla chiusura, pagati alla chiusura dalla liquidità libera; interessi non pagati bloccano nuovi utilizzi; revisione annua senza azzeramento (concesso ridotto al massimo tra nuovo limite e utilizzato; eccedenza → aumenti bloccati). Saturazione intermedia non attiva. | MIG-DISC-31 approvato nei limiti; parametri mancanti → componente non attiva. |
| DEC-179 | Flussi contrattuali netti della procedura startup (orizzonte un'annata reale): crediti aperti in scadenza + ordini B2B accettati/coperti non spediti senza credito emesso, netti di commissione di canale; meno debiti verso fornitori in scadenza o esigibili, debito tributario 2200, canoni di locazione dell'annata; il servizio del debito resta al denominatore. | MIG-DISC-34 approvato. |
| DEC-180 | Vita finanziabile a ore: istantanea delle ore cumulate di ogni macchina a ogni chiusura; utilizzo annuo = differenza fra chiusure consecutive della stessa macchina nella stessa azienda (la prima annata senza istantanea precedente non conta); massimo sulla famiglia nelle ultime `finance.rolling_annate` annate; macchina nuova: ore residue = vita intera. | MIG-DISC-35 approvato. |
| DEC-181 | Vendita di un bene gravato: alla pubblicazione si prenota l'integrazione al prezzo minimo `max(0, estinzione − prezzo di partenza)`; alla chiusura si rilascia la prenotazione e si ricalcola l'estinzione; se il prezzo aggiudicato + la liquidità libera del venditore non coprono, asta nulla senza trasferimento e con rilascio di offerta e prenotazioni; altrimenti nella stessa transazione: trasferimento e plus/minusvalenza (regole d'asta esistenti), rimborso anticipato integrale di ogni finanziamento garantito dal bene (estinzione senza duplicare le rate scadute), liberazione della garanzia. Finanziamento approvato non ancora erogato sul bene: vendita non ammessa. Ritiro o asta senza offerte: rilascio della prenotazione. | MIG-DISC-36 approvato. |
| DEC-182 | Livelli IN senza componente fisica (frazione cumulata 0: L1–L3) applicati a tutte le macchine dell'azienda senza retrofit; il retrofit si paga dai livelli successivi. | Decisione 4: «benefici che richiedono retrofit fisico»; nessun costo inventato. |

## 3. Stato delle discrepanze finanziarie

| ID | Stato | Note |
|---|---|---|
| MIG-DISC-31 fido | **parzialmente risolta** | Usi ammessi/esclusi e rientro automatico implementati (DEC-178); sospesi: soglia intermedia di saturazione (`finance.revolving_saturation_threshold` pending), classificazione di lavoro, salari, affitti, servizi agricoli di terzi, commissioni e marketing (non ammessi), utilizzo separato per acqua/energia. |
| MIG-DISC-32 liquidazione storica | aperta | Invariata. |
| MIG-DISC-33 rientro imposte/fornitori scaduti | aperta | Invariata. |
| MIG-DISC-34 startup | **risolta** | Procedura approvata e implementata (DEC-179). |
| MIG-DISC-35 vita finanziabile | **risolta** | Metodo approvato e implementato (DEC-180). |
| MIG-DISC-36 cessione di beni gravati | **risolta** | Estinzione contestuale implementata (DEC-181). |
| MIG-DISC-27…30 | aperte | Non toccate. |

## 4. Parametri

P0-10 **chiuso** (3.5.22.11). P0-11 **parzialmente approvato** (componente IN; prezzi di AG, BI, PR, LG, CM, EN pending in `research.retrofit_prices.other_areas`). P0-25 sospeso (nessun XP P2P). Nuovo pending: `finance.revolving_saturation_threshold`. Pending totali: 9.

## 5. Verifiche richieste

- Costo cumulato del retrofit: L0→L10 = 20% del costo tecnico (somma delle frazioni incrementali 0, 0, 0, 1, 1,5, 2, 2,5, 3, 4, 6%), mai 20% per livello: test unit e integrazione (salto 0→4 e 4→10 = 20%).
- Vita utile residua: retrofit senza variazione di ore di lavoro, ore strutturali, data d'acquisto, usura (test d'integrazione).
- Benefici prima dei prerequisiti: nessun beneficio di ricerca prima del completamento, IN solo dopo il retrofit (o livelli senza componente fisica), CFO solo nei nuovi preventivi (il tasso è fissato nel contratto all'erogazione), CEO solo nelle nuove ricerche (snapshot).
- Nessuna duplicazione: livello di ricerca una volta, XP per evento, premi per livello, addebiti d'annata per (azienda, annata), interessi e movimenti del fido per evento.
