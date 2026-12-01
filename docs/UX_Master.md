# Olive Empire — Master UX/UI v1.0

**Specifica di implementazione proposta | Motore v3.5.22 | 30 novembre 2026**

Stato: bozza architetturale completa per il primo sviluppo; audit delle immagini finali e test runtime ancora da eseguire. Non sostituisce il Master motore.

## 1. Gerarchia e perimetro

Il Master motore v3.5.22 resta normativo per regole, formule, vincoli e stati; il Balance omonimo è normativo per parametri. Questo documento è normativo **solo per la proposta UX da approvare**: percorsi, gerarchia visiva, componenti e accessi. I due documenti di prompt definiscono il riferimento grafico, non l'economia. I mockup non autorizzano nuove funzioni. In caso di conflitto segnalare l'ID, correggere il mockup e non alterare motore o JSON. Le fixture sono indipendenti; non unire numeri di screenshot diversi in uno stato aziendale. Nessun prezzo, soglia o durata duplicato nel codice frontend. Nessuna funzione dipendente da parametro richiesto null viene resa eseguibile. Fonti lette localmente: Master e Balance del progetto e due raccolte prompt. SHA256 a fine documento. Le 100 immagini finali non sono ancora state consegnate per audit.

## 2. Architettura di navigazione

Nove destinazioni permanenti: Dashboard `/dashboard`, Uliveti `/uliveti`, Stabilimenti `/stabilimenti`, Magazzino `/magazzino`, Mercato `/mercato`, Commerciale `/commerciale`, Finanza `/finanza`, Ricerca & Sviluppo `/ricerca`, Consorzio `/consorzio`. Azienda `/azienda` dal profilo, non decima voce obbligatoria. Login e onboarding fuori dal guscio autenticato. Route proposte, non API esistenti. La gerarchia è menu → tab contestuale → lista → dettaglio → operazione; non più livelli di menu permanenti. Ogni oggetto ha ID stabile; selettori sede/distretto persistono nella URL o stato condiviso, senza applicare filtri di un distretto alla contabilità consolidata. Breadcrumb e ritorno ripristinano selezione e scroll. Una destinazione canonica per funzione: link contestuali aprono lo stesso componente con contesto precompilato, non copie. Tab e dettagli devono essere raggiungibili anche da link notifica. Dialoghi chiudibili senza effetti prima del commit; dopo commit tornare alla scheda con stato aggiornato. Su refresh ripristinare route e dati server, mai ripetere una mutazione. Le varianti mobile e gli stati di errore non creano nuove route economiche.

## 3. Guscio applicativo

Header con logo, cassa disponibile (separata da fido e importi vincolati), annata e fase, timer reale, notifiche e profilo. Fase generale distinta da quella del singolo lotto agricolo. Sidebar compatta con stato attivo e icone; tab orizzontali solo del modulo attivo. Selettore sede per industria e inventario, distretto per agricoltura, consolidato per finanza e CRM; esplicitare la portata di ogni KPI. In mobile menu a drawer accessibile, nessuna duplicazione dei dati. Notifiche con severità, oggetto, scadenza, link canonico, stato letto e deduplicazione per evento. Non introdurre ricompense o penalità per la lettura. Mostrare orario server e locale con fuso, ETA in ore reali distinta da portata per ora operativa. Gli stati di caricamento, connessione assente, errore e sessione scaduta devono essere comuni.

## 4. Dashboard e attività

OE-001/043. KPI: cassa, fido disponibile, patrimonio netto, fatturato/utile distinti, livello e XP, attività per area e rischi. Ogni valore dal servizio autorevole, con periodo e perimetro. Da gestire contiene solo azioni realmente necessarie; lavori autorizzati in corso mostrano progresso e countdown, non falsi pulsanti di avvio. Collegamenti a finestre agronomiche, deficit stock, spazio, commesse, rate e garanzie. Nessun obbligo di login per tick, spedizioni automatiche, manutenzione o premi. Evitare grafici che promettono rendimento. Dashboard in stato vuoto propone azioni disponibili compatibili con capitale e unlock, non forza integrazione verticale.

## 5. Uliveti e agronomia

Master §§3–5; Balance land, cultivars, agriculture, clock. Tab terreni, parco macchine, materiali agricoli, calendario, acquisto. Raggruppare per distretto; selezione cumulativa solo nel medesimo distretto. Dettaglio: SKU, sistema T/I/S, età, superficie, densità, salute, riserve, fertilità, acqua, coltura e fase, finestre, produzione stimata e calibri dinamici. Distinguere forecast e raccolto reale, mensa/olio/scarto riconciliati. Mappa 48 distretti dal registro, no distretti inventati; disponibilità e cap territoriali backend. Acquisto: SKU, età di acquisto, superficie, base e prezzo effettivo con fee, cap, eventuale mutuo. Trattamenti: selezionare appezzamenti e prodotti, dose kg/pianta per lotto, passaggi sequenziali per finestra, risorse proprie o CT; preventivo quantità, ore operative/reali, costo, carenze e conflitti. Una autorizzazione, niente miscela contemporanea. Irrigazione esclusivamente impianto proprio: policy, quota, budget, salute; nessuna pioggia blocca lavori, siccità non interamente compensabile. Potatura selettiva/chioma bassa compatibile, cooldown e residui astratti. Raccolta: metodo e squadre, danno/qualità, destinazione e capacità; proprio prodotto o vendita secondo regole. Mezzi per distretto, acquisto e fine vita, niente trasferimento operativo interdistretto. Rinnovo senza riacquisto terreno. Accessi ulteriori non illustrati separatamente: acquisto/rinnovo mezzi agricoli e consultazione magazzino agricolo in 14; fitofarmaci tramite 13 e 51; vendita/trasporto raccolto da 57. Non creare vivaio o acquisto singolo albero.

## 6. Stabilimenti, immobili e produzione

Master §§6–8,16; Balance property, industry, mensa, oil, packaging. Sede con produzione, magazzino, ufficio obbligatori; HQ indicato fra gli uffici, retail e ricerca secondo regole proprie. Vista complesso con livelli e capacità separati; affitto solo completo stesso livello, proprietà ampliabile indipendentemente. Nessun edificio misto affitto/proprietà. Costruzione: liquidità prenotata al 100%, pagamento e attivazione al termine (3.5.22.4, niente SAL), spazio. Macchine per famiglia e livello, S/M/L/XL solo asset visivi, capacità nominale e reale distinte; condizione separata da vita strutturale; limite livello/slot da edificio. Layout isometrico come vista della capacità, non gioco di trascinamento obbligatorio. Code comuni e assegnazione automatica; ricezione fresco diretta, olio bypass CR, crivellatura per mensa; nessun magazzino fresco. Silos neutri in blocchi da sei, riempimento automatico compatibile, maturazione cumulativa a campagna terminata, metodo e resa in anteprima. Inox per lotto con capacità fisica, analisi, conservazione e blend; ricetta blend valida e perdita/costi backend. Secondarie e packaging in una conferma per catena con riserve input/output, CA solo CF→ST e confezioni consentite. Travaso diretto senza macchine CF/IM. Upgrade dopo batch e senza fermare altre macchine; manutenzione automatica; sostituzione equivalente solo dopo dismissione con diritto univoco. Accessi non illustrati autonomamente: ampliamento produzione/ufficio tramite 16; acquisto silos/inox da 19/20; filtrazione e trasferimento compatibile da 20/67; dettaglio upgrade e installazione da 18; dismissione e vendita sede da 72/77 con vincoli. Non promettere costi/tempi mancanti.

## 7. Magazzino e logistica

Master §§7–9,11. Un magazzino fisico per sede, condiviso da packaging e finiti; totale, posti occupati, riserve output e liberi riconciliati. Scorte impegnate occupano ancora posto, non sottrarle due volte; lotti parziali hanno ingombro reale. Silos, inox, fusti/IBC e retail sono ubicazioni distinte consultabili dal riepilogo, non magazzini aggiuntivi acquistabili. Quantità fisica, disponibile, impegnata, in transito e riservata a destinazione distinte. Dettaglio SKU, formato, quantità, Q, classe, annata, scadenza, costo storico e lineage; FEFO/FIFO compatibile. Azioni: confezionamento, travaso, inserzione P2P, acquisto packaging, trasferimento retail, consultazione reso contenitori. Nessuna scorta alimentare virtuale o doppia vendita. Trasporti esternalizzati e costo acquirente, distanza e tempi validati; se matrice mancante non simulare preventivo definitivo. Non gestire flotta commerciale, piazzale o frigo.

## 8. Mercato e aste

Master §§3,9,11. NPC: categorie e offerte finite per merci, terreno e asset tramite cataloghi contestuali; stagione, origine, qualità, SKU e prezzo; preventivo totale con fee/trasporto, cap e destinazione. Fresco solo locale in campagna. P2P merci: filtri, ordinamento prezzo crescente poi timestamp, scelta manuale offerta, quantità parziale in unità vendibili; niente ordini limite persistenti o matching. Venditore seleziona lotto e prezzo, riserva, può ritirare residuo o cambiare prezzo; qualità continua a evolvere. Aste asset distinte: eligibilità, prezzo base, timer, rilancio minimo e riserva miglior offerta; nessun ritiro dopo prima offerta; chiusura automatica, fee e installazione. Non mostrare asta consortile qui come tipo di asset. Link a pubblicazione da inventario/asset e a finanziamento se applicabile. Mostrare credito fornitori e quota immediata/differita nei preventivi, senza inventare ceiling.

## 9. Commerciale e CRM

Master §10, Balance commercial, packaging. CRM unico: capacità da uffici, bacini territoriali persistenti e deduplicati, segmenti, cliente/prospect, reputazione e retention. Catalogo referenza con cultivar/ricetta, processo, formato, certificazione, classe/Qmin, prezzo, canali; validare compatibilità. Campagne con budget, pubblico, stima conversione e break-even su margine, non vendite garantite. Agenti, fiere, stand, brand, BIO/DOP e certificazioni commerciali con requisiti effettivi; niente bonus Q chimica da branding. Commesse: offerte da valutare senza penalità di rifiuto, accettate vincolanti, coda riordinabile, allocazione automatica compatibile, spedizione automatica integralmente coperta; non produrre senza autorizzazione. Retail opzionale: capacità condivisa fisico/ecommerce, trasferimento manuale, prezzo/budget, throughput, stockout, credito da riscuotere; click incasso non genera secondo ricavo. Nessun prelievo B2B da retail, niente rifornimento automatico. Accessi aggiuntivi in 25/27/29: edit/disattiva referenza, dettaglio cliente e agente, configurazione prezzo/budget e ritorno stock.

## 10. Finanza

Master §13; Balance finance, market, management. Vista consolidata con cassa, disponibilità fido, capitale residuo, affidamento concesso, PN contabile, collateral separato, DSCR e rating. Tre prodotti: immobiliare, strumentale, revolving operativo. Preventivo con asset, prezzo, LTV, durata, tasso, quota propria, rata, costo e condizioni; fido non finanzia quota propria. Nessun leasing/factoring. Fido: draw operativo automatico, rientro da incassi, interessi su utilizzo; cap considera intero affidamento una volta. Forecast solo contratti e scadenze, non invenduto. Rating statico nel prototipo finché normalizzazione non calibrata; mostrare motivo. Bilancio: attivo/passivo/PN, CE, cassa e ledger, imposte e perdite riportabili, crediti e debiti; nessuna IVA V1. Pagamenti automatici e stati regolare/tensione/insolvente/ristrutturazione; mostra grace e piano, nessun nuovo credito incompatibile. Accessi dettaglio rata, rimborso anticipato, imposte e fatture fornitore da 07/31/81/88. Riconciliare ledger e storico, non permettere edit manuale di cassa.

## 11. Ricerca & Sviluppo

Master §15. Sette aree AG, BI, IN, PR, LG, CM, EN con dieci livelli ciascuna; visualizzare livello corrente, prossimo, costo rateizzato per annata, durata, centro, slot, prerequisiti. Centro opzionale proprio, area non calibrata: bloccare acquisto se necessaria e assente. Progetto in corso, pausa per mancato pagamento, completato, retrofit richiesto; nessun beneficio prima di completamento/attivazione. Beneficio per livello corrente, non somma di livelli; niente finanziamento diretto, nessun incremento Q arbitrario. Link da asset a beneficio applicabile, non duplicare ricerca per sede. Centro/upgrade da 08, avvio da 33/92.

## 12. Consorzio

Master §12. Stato non aderente: ricerca consorzi compatibili, crea/entra, quota, requisiti e cooldown; stato aderente: cultivar/distretto, lega, livello, XP, soci e consiglio, fondo libero/vincolato, commesse, aste, licenze e specialisti. Una sola adesione per azienda; solo consiglieri fanno bid; niente votazione ordinaria, debito, acquisti collettivi o deposito consortile. Offerta sconto crescente, garanzia Vbase×(sconto+penale), fondo disponibile e timer; reserve segreto non mostrato. Commesse aggiudicate: conferimenti volontari poi vincolanti, lotti restano nelle sedi, copertura integrale o nessuna spedizione; quota fondo e pro rata soci, successo libera garanzia, fallimento perde garanzia e libera merce senza altre penali monetarie individuali. Licenze e specialisti: slot distinti, bonus temporanei compatibili, niente stacking; licenza solo prezzo NPC ammissibile, non P2P/retail/consorzio. Accessi non illustrati separatamente: crea/entra/esci, gestione consiglio ordinaria e quote da 09, log fondo da 93; successione straordinaria non definita resta bloccata.

## 13. Azienda, management e progressione

Profilo header apre 38 con identità aziendale, HQ, sedi, management e progressione. Master §§6,14–15. HQ è ufficio della sede, non edificio duplicato. Manager CEO/CFO/COO/CMO/CHRO unici, gate ufficio/HQ, stipendio/bonus/durata, convenienza incrementale netta e componenti eleggibili; assunzione e uscita contrattuale, no bonus duplicati. XP sul VA esterno realizzato, non fatturato, non trasferimenti, non premio; cinque rami con quattro achievement e tre stelle; progressi e gate distinti, premi automatici unici. Mostrare unlock e prossimo livello, non obbligare a completare tutti i rami. Nessuna modifica manuale XP. Azioni HQ e ufficio puntano a 16, contratto manager a 32/91.

## 14. Account, onboarding e mobile

Master §§3,17–18. Login/registrazione, azienda unica e starter distretto/cultivar validati dal server; concessione capitale/terreno una sola volta. Tutorial proposto e saltabile, non aggiunge premi. Premium solo pianificazione e analisi, nessun moltiplicatore economico; calendario 95 non preclude le autorizzazioni cumulative Base. Vacanza: verifica obbligazioni, durata/budget, anteprima perdita alimentari, conferma esplicita, congelamento aziendale completo e rientro anticipato/automatico. Mostrare cosa resta e cosa si perde; non congelare altre aziende. Inattività: avvisi e soglia dal registro, distinzione da vacanza. Mobile riusa route, dati e azioni; drawer, lista→dettaglio a schermo intero, conferma bottom sheet o pagina per form lunghi, tabelle scrollabili e filtri accessibili, no funzionalità desktop-only salvo limiti tecnici dichiarati. Pulsanti touch, navigazione indietro e stato preservato.

## 15. Design System e componenti

Proposta visiva da verificare sulle immagini finali: verde header #293D26, primario #657D38, avorio #F5F2E9, card #FFFDF8, oro #C5A86B, testo #252A23, errore #B54A42, avviso #D5A34D. Non sono campionamenti certificati. Logo serif, UI sans leggibile, icone uniformi; nessun font scelto come vincolo definitivo. Token CSS per colori, spazi (scala 4/8/12/16/24/32), radius, ombre, tipografia, focus; contrasto WCAG AA come obiettivo UX. Layout desktop sidebar stabile e contenuto fluido, pannello dettaglio quando utile; breakpoint da testare, non forzare rapporto 16:9 delle immagini. Componenti comuni: AppShell, Header, Sidebar, ContextTabs, Breadcrumb, ScopeSelector, KPI, DataTable, FilterBar, AssetCard, LotDetail, CapacityMeter, ProgressTimer, StatusLabel, AlertList, Money, Quantity, QuoteSummary, ConfirmDialog, FormField, EmptyState, LoadingState, ErrorState, LockedAction, AuditTimeline, MobileDrawer. Asset per codice famiglia, non screenshot di pulsanti. Stato sempre con testo/icona oltre colore. Tastiera, focus, etichette, errori inline, nessun testo essenziale incorporato in immagine. Figma opzionale; implementare token/componenti una volta nel repository.

## 16. Contratto operativo e dati

Ogni azione mutante usa schema comune: selezione oggetto e contesto → preventivo server con input, quantità, costi/fee, ETA, effetti, risorse, vincoli e balance_version → conferma esplicita → commit atomico con idempotency key e verifica stato aggiornato → esito e link al job/contratto/lotto. I nomi sono proposta di interfaccia, non endpoint esistenti. Il client non calcola esito autoritativo né modifica inventario/ledger. Se quote stale o risorse mutate, mostra differenze e richiede nuova conferma; nessuna ripetizione cieca su timeout, recuperare stato per ID. Annullamento prima del commit libero; dopo commit solo se Master consente. Stati condivisi: loading, ready, empty, locked (gate), unavailable (parametro assente), invalid (input), quote changed, submitting, committed, running, completed, failed. Questi sono stati di UI, non nuovi enum motore. Mostrare unità kg/L/pallet/m²/ha/annate/ore operative e reali; valuta EUR italiana; percentuali formattate una sola volta. Valori reali dal backend, demo soltanto in fixture isolata. Alert con motivo e rimedio, mai un bottone morto o una falsa azione. Non mostrare un parametro null come zero.

## 16. Registro canonico dei 100 mockup

Il codice OE è stabile e non coincide con SKU o ID runtime. Nome file proposto `OE-NNN.png`; eventuali nomi diversi vanno mappati al codice, non rinumerati. Padre 000 = accesso root o fuori shell. Le varianti mobile e gli stati usano componenti esistenti. Le fonti sono riportate come dichiarate nei prompt, da confrontare sempre con il Master.

| ID | Nome | Padre | Tipo | Accesso | Funzione/contratto | Fonte dichiarata |
|---|---|---|---|---|---|---|
| OE-001 | Dashboard | Root | pagina | Menu Dashboard | Panoramica consolidata; aprire alert e lavori pertinenti | Master § 2, 14, 18; corrispondenti sezioni Balance v3.5.22. |
| OE-002 | Uliveti | Root | pagina | Menu Uliveti | Selezionare distretto e appezzamenti; aprire dettaglio | Master § 3–5; corrispondenti sezioni Balance v3.5.22. |
| OE-003 | Stabilimenti | Root | pagina | Menu Stabilimenti | Selezionare sede; aprire edificio e dotazioni | Master § 6–7, 16; corrispondenti sezioni Balance v3.5.22. |
| OE-004 | Magazzino | Root | pagina | Menu Magazzino | Filtrare sede, lotto e disponibilità; navigare alle ubicazioni | Master § 7–8; corrispondenti sezioni Balance v3.5.22. |
| OE-005 | Mercato | Root | pagina | Menu Mercato | Selezionare NPC, P2P o aste | Master § 9,11; corrispondenti sezioni Balance v3.5.22. |
| OE-006 | Commerciale | Root | pagina | Menu Commerciale | Navigare catalogo, CRM, campagne, ordini e retail | Master § 10; corrispondenti sezioni Balance v3.5.22. |
| OE-007 | Finanza | Root | pagina | Menu Finanza | Consultare ledger, credito e previsione | Master § 13; corrispondenti sezioni Balance v3.5.22. |
| OE-008 | Ricerca & Sviluppo | Root | pagina | Menu Ricerca & Sviluppo | Consultare centro, tecnologie, progetti | Master § 15; corrispondenti sezioni Balance v3.5.22. |
| OE-009 | Consorzio | Root | pagina | Menu Consorzio | Consultare adesione, soci, fondo, aste e commesse | Master § 12; corrispondenti sezioni Balance v3.5.22. |
| OE-010 | Mappa dei distretti | OE-002 | tab | Mappa distretti | Selezionare distretto e accedere al catalogo | Master § 3; corrispondenti sezioni Balance v3.5.22. |
| OE-011 | Acquisto terreni | OE-010 | pagina | Acquista terreno | Selezionare SKU e distretto; preventivo e acquisto atomico | Master § 3; corrispondenti sezioni Balance v3.5.22. |
| OE-012 | Cartella agronomica | OE-002 | dettaglio | Riga appezzamento | Consultare stato; aprire azioni compatibili | Master § 4–5; corrispondenti sezioni Balance v3.5.22. |
| OE-013 | Trattamenti cumulativi | OE-012 | dialogo | Configura trattamenti / selezione cumulativa da 02 | Autorizzare sequenza di passaggi con preventivo | Master § 4–5; corrispondenti sezioni Balance v3.5.22. |
| OE-014 | Parco macchine agricolo | OE-002 | tab | Parco macchine | Consultare mezzi per distretto; acquisto, compatibilità, stato | Master § 5,16; corrispondenti sezioni Balance v3.5.22. |
| OE-015 | Raccolta | OE-012 | dialogo | Configura raccolta | Autorizzare metodo, risorse, quantità, destinazione | Master § 2,5,7; corrispondenti sezioni Balance v3.5.22. |
| OE-016 | Acquisto e ampliamento stabilimenti | OE-003 | pagina | Nuova sede / amplia | Selezionare complesso o edificio di proprietà | Master § 6,13; corrispondenti sezioni Balance v3.5.22. |
| OE-017 | Layout interno stabilimento | OE-003 | tab | Layout produzione | Consultare superficie, slot, risorse e upgrade | Master § 6; corrispondenti sezioni Balance v3.5.22. |
| OE-018 | Acquisto e upgrade macchinari | OE-017 | dialogo | Acquista / migliora macchina | Preventivo e autorizzazione compatibile con slot e livello | Master § 6,16; corrispondenti sezioni Balance v3.5.22. |
| OE-019 | Silos e maturazione | OE-003 | tab | Silos e maturazione | Consultare blocchi, campagne, lotti e metodi | Master § 6–7; corrispondenti sezioni Balance v3.5.22. |
| OE-020 | Cisterne e conservazione | OE-003 | tab | Cisterne inox | Consultare olio per lotto, capacità, analisi e travaso | Master § 6–8; corrispondenti sezioni Balance v3.5.22. |
| OE-021 | Laboratorio blend | OE-020 | dialogo | Crea blend | Anteprima chimica, resa, compatibilità, costo; conferma | Master § 8; corrispondenti sezioni Balance v3.5.22. |
| OE-022 | Configurazione confezionamento | OE-003 | dialogo | Confeziona lotto | Selezionare SKU, quantità, catena, spazio e materiali | Master § 7–8; corrispondenti sezioni Balance v3.5.22. |
| OE-023 | Marketplace P2P | OE-005 | tab | Marketplace P2P | Filtrare e scegliere specifica offerta manualmente | Master § 11; corrispondenti sezioni Balance v3.5.22. |
| OE-024 | Aste degli asset | OE-005 | tab | Aste degli asset | Consultare aste, proprie offerte e asset eleggibili | Master § 11,16; corrispondenti sezioni Balance v3.5.22. |
| OE-025 | Catalogo commerciale | OE-006 | tab | Catalogo prodotti | Attivare referenze compatibili e prezzi/canali | Master § 10; corrispondenti sezioni Balance v3.5.22. |
| OE-026 | Campagne marketing | OE-006 | tab | Campagne marketing | Configurare budget, pubblico e campagna | Master § 10; corrispondenti sezioni Balance v3.5.22. |
| OE-027 | CRM e agenti | OE-006 | tab | Clienti e prospect | Consultare clienti, lead, agenti e capacità uffici | Master § 10; corrispondenti sezioni Balance v3.5.22. |
| OE-028 | Commesse B2B e priorità | OE-006 | tab | Commesse B2B | Accettare offerte; ordinare coda; vedere copertura e spedizione | Master § 10; corrispondenti sezioni Balance v3.5.22. |
| OE-029 | Centro vendita diretta | OE-006 | tab | Centro vendita diretta | Gestire edificio, stock, prezzi, budget e incassi | Master § 10; corrispondenti sezioni Balance v3.5.22. |
| OE-030 | Richiesta finanziamenti e fido | OE-007 | dialogo | Richiedi credito / acquisto finanziato | Preventivo, limiti, quota propria, firma | Master § 13; corrispondenti sezioni Balance v3.5.22. |
| OE-031 | Bilancio aziendale | OE-007 | tab | Bilancio | Consultare stato patrimoniale, conto economico e movimenti | Master § 13; corrispondenti sezioni Balance v3.5.22. |
| OE-032 | Management | OE-038 | tab | Management | Consultare cinque ruoli, contratti, convenienza | Master § 15; corrispondenti sezioni Balance v3.5.22. |
| OE-033 | Albero delle tecnologie | OE-008 | tab | Albero tecnologico | Selezionare area e prossimo livello ammissibile | Master § 15; corrispondenti sezioni Balance v3.5.22. |
| OE-034 | Aste consortili | OE-009 | tab | Aste commesse | Consultare gare; consiglieri offrono sconto e vincolano fondo | Master § 12; corrispondenti sezioni Balance v3.5.22. |
| OE-035 | Conferimento commesse consortili | OE-009 | dettaglio | Commessa aggiudicata | Conferimenti volontari poi vincolanti; monitor copertura | Master § 12; corrispondenti sezioni Balance v3.5.22. |
| OE-036 | Licenze e specialisti | OE-009 | tab | Licenze e specialisti | Consultare due categorie, aste, slot, scadenze | Master § 12; corrispondenti sezioni Balance v3.5.22. |
| OE-037 | Progressione e achievement | OE-038 | tab | Progressione | Consultare XP, livelli, unlock e achievement | Master § 14; corrispondenti sezioni Balance v3.5.22. |
| OE-038 | Profilo e modalità vacanza | Root | pagina | Profilo header | Profilo aziendale, HQ, account e accesso vacanza | Master § 17; corrispondenti sezioni Balance v3.5.22. |
| OE-039 | Login e registrazione | Root | pubblica | Accesso non autenticato | Autenticazione e registrazione; nessuna economia client | Master § 18; corrispondenti sezioni Balance v3.5.22. |
| OE-040 | Creazione azienda | OE-039 | onboarding | Primo accesso autenticato | Creare azienda unica | Master § 3,18; corrispondenti sezioni Balance v3.5.22. |
| OE-041 | Scelta primo distretto e cultivar | OE-040 | onboarding | Prosegui creazione | Scegliere distretto/cultivar starter compatibili | Master § 3; corrispondenti sezioni Balance v3.5.22. |
| OE-042 | Tutorial interattivo | OE-041 | onboarding | Starter confermato | Tutorial guidato, nessun premio extra non previsto | Master § 3–5,18; corrispondenti sezioni Balance v3.5.22. |
| OE-043 | Dashboard mobile | OE-001 | mobile | Stessa route Dashboard | Layout responsivo della 01 | Master § 2,18; corrispondenti sezioni Balance v3.5.22. |
| OE-044 | Navigazione mobile | OE-001 | mobile | Apri navigazione mobile | Stesse destinazioni e permessi del menu desktop | Master § 18; corrispondenti sezioni Balance v3.5.22. |
| OE-045 | Gestione operativa mobile | OE-012 | mobile | Apri dettaglio terreno su mobile | Stesso flusso operativo di 12/13 | Master § 5,18; corrispondenti sezioni Balance v3.5.22. |
| OE-046 | Installazione impianto irriguo | OE-012 | dialogo | Installa impianto irriguo | Preventivo; bloccare conferma se manca durata calibrata | Master § 4, 16; corrispondenti sezioni Balance v3.5.22. |
| OE-047 | Politica irrigua e budget | OE-012 | dialogo | Politica irrigua | Selezionare policy e budget; impianto proprio richiesto | Master § 4; corrispondenti sezioni Balance v3.5.22. |
| OE-048 | Clima e bilancio idrico distrettuale | OE-012 | dettaglio | Clima e acqua | Consultare bilancio idrico distrettuale e natura sintetica seed | Master § 4; corrispondenti sezioni Balance v3.5.22. |
| OE-049 | Configurazione potatura selettiva | OE-012 | dialogo | Potatura selettiva | Intensità, cooldown, squadra/CT, residui astratti | Master § 4–5; corrispondenti sezioni Balance v3.5.22. |
| OE-050 | Potatura meccanica su chioma bassa | OE-012 | dialogo | Potatura meccanica | Solo chioma compatibile; preventivo con attrezzo o CT | Master § 5; corrispondenti sezioni Balance v3.5.22. |
| OE-051 | Diagnostica fitosanitaria | OE-012 | dettaglio | Salute e patologie | Consultare rischi e protezione; configurare intervento 13 | Master § 4–5; corrispondenti sezioni Balance v3.5.22. |
| OE-052 | Acquisto concimi e fitofarmaci | OE-014 | dialogo | Acquista materiali agricoli / link Mercato | Acquisto concimi e fitofarmaci nel deposito del distretto | Master § 5, 9; corrispondenti sezioni Balance v3.5.22. |
| OE-053 | Preventivo mezzi propri o contoterzista | OE-013 | stato | Confronta preventivo | Confronto proprio/CT su risorse, tempo, costo; nessuna terza modalità | Master § 5; corrispondenti sezioni Balance v3.5.22. |
| OE-054 | Agenda dei passaggi agricoli | OE-002 | tab | Calendario lavorazioni | Consultare finestre e passaggi autorizzati | Master § 2, 5; corrispondenti sezioni Balance v3.5.22. |
| OE-055 | Storico agronomico e calibri | OE-012 | tab | Storico agronomico | Consultare rese, qualità, distribuzione calibri | Master § 3–4; corrispondenti sezioni Balance v3.5.22. |
| OE-056 | Rinnovo uliveto intensivo | OE-012 | dialogo | Rinnova uliveto | Preventivo e conseguenze biologiche senza riacquisto terreno | Master § 3, 16; corrispondenti sezioni Balance v3.5.22. |
| OE-057 | Conferimento raccolto proprio | OE-015 | dialogo | Destinazione raccolto | Autorizzare vendita o conferimento compatibile; coda automatica | Master § 5, 7, 9; corrispondenti sezioni Balance v3.5.22. |
| OE-058 | Affitto complesso industriale | OE-016 | dialogo | Affitta complesso | Tre edifici stesso livello; canone, deposito, durata | Master § 6; corrispondenti sezioni Balance v3.5.22. |
| OE-059 | Ampliamento indipendente del magazzino | OE-016 | dialogo | Amplia magazzino | Solo proprietà; differenza costo e capacità dopo completamento | Master § 6; corrispondenti sezioni Balance v3.5.22. |
| OE-060 | Costruzione nuova sede | OE-016 | dialogo | Costruisci sede | Configurare edifici minimi; preventivo completo, liquidità prenotata al 100%, pagamento al completamento (3.5.22.4); finanziamento finalizzato | Master § 6, 13; corrispondenti sezioni Balance v3.5.22. |
| OE-061 | Coda automatica olive fresche | OE-003 | tab | Ricezione olive fresche | Consultare coda, ETA e destinazioni; nessun deposito fresco | Master § 7; corrispondenti sezioni Balance v3.5.22. |
| OE-062 | Esito crivellatura e smistamento | OE-061 | dettaglio | Esito lavorazione | Consultare massa per calibro, olio, scarto e lineage | Master § 7; corrispondenti sezioni Balance v3.5.22. |
| OE-063 | Avvio cumulativo maturazione | OE-019 | dialogo | Avvia maturazione cumulativa | Selezionare numero silos compatibili e metodo; costo e resa | Master § 7; corrispondenti sezioni Balance v3.5.22. |
| OE-064 | Catena trasformazioni secondarie | OE-003 | dialogo | Trasforma semilavorato | Configurare percorso ricetta e riserve in una conferma | Master § 7; corrispondenti sezioni Balance v3.5.22. |
| OE-065 | Pipeline Californiana e sterilizzazione | OE-022 | stato | Ricetta CA | Visualizzare pipeline CF→ST; vietare vendita WIP | Master § 7; corrispondenti sezioni Balance v3.5.22. |
| OE-066 | Analisi chimica lotto olio | OE-020 | dettaglio | Analisi lotto | Consultare chimica, Q, classe, evoluzione | Master § 8; corrispondenti sezioni Balance v3.5.22. |
| OE-067 | Travaso sfuso da silo o inox | OE-020 | dialogo | Travaso / link da silo 19 | Selezionare contenitore e quantità; no CF/IM; costo mancante blocca | Master § 7–8; corrispondenti sezioni Balance v3.5.22. |
| OE-068 | Acquisto packaging e sconti volume | OE-004 | dialogo | Acquista packaging / link Mercato | Preventivo SKU, quantità, sconto e spazio | Master § 7, 9; corrispondenti sezioni Balance v3.5.22. |
| OE-069 | Dettaglio distinta base pallet | OE-022 | dettaglio | Dettaglio costi | Distinta materiali e pallet, costi storici e riserve | Master § 7; corrispondenti sezioni Balance v3.5.22. |
| OE-070 | Blocco produzione per spazio insufficiente | OE-022 | stato | Output senza spazio | Mostrare deficit e rimedi; nessun output fantasma | Master § 6–7; corrispondenti sezioni Balance v3.5.22. |
| OE-071 | Scadenze e declassamento lotti | OE-004 | dettaglio | Scadenze lotti | Qualità, classe, scadenza, disponibilità e svalutazione | Master § 7–8; corrispondenti sezioni Balance v3.5.22. |
| OE-072 | Manutenzione automatica e fine vita | OE-017 | dettaglio | Condizione e vita | Manutenzione automatica; distinguere vita strutturale | Master § 16; corrispondenti sezioni Balance v3.5.22. |
| OE-073 | Sostituzione asset a fine vita | OE-072 | dialogo | Sostituisci asset dismesso | Diritto monouso equivalente; blocco se dati necessari nulli | Master § 16; corrispondenti sezioni Balance v3.5.22. |
| OE-074 | Acquisto olive NPC in campagna | OE-005 | dialogo | Offerta NPC fresco | Acquisto locale in finestra; cap e destinazione verificati | Master § 7, 9; corrispondenti sezioni Balance v3.5.22. |
| OE-075 | Pubblica inserzione P2P | OE-023 | dialogo | Pubblica inserzione / link da lotto | Quantità e prezzo; riserva e ritiro residuo | Master § 11; corrispondenti sezioni Balance v3.5.22. |
| OE-076 | Conferma acquisto parziale P2P | OE-023 | dialogo | Acquista offerta | Quantità parziale compatibile, costo totale, spazio | Master § 11; corrispondenti sezioni Balance v3.5.22. |
| OE-077 | Pubblicazione asta asset | OE-024 | dialogo | Metti asset all’asta | Verifica eleggibilità, prezzo iniziale, commissione | Master § 11, 16; corrispondenti sezioni Balance v3.5.22. |
| OE-078 | Rilancio asta e liquidità vincolata | OE-024 | dialogo | Rilancia | Riserve atomiche, minimo rialzo e scadenza | Master § 11; corrispondenti sezioni Balance v3.5.22. |
| OE-079 | Spedizioni e merce in transito | OE-004 | tab | Merci in transito | Consultare spedizioni, stato e destinazione riservata | Master § 7, 9, 11; corrispondenti sezioni Balance v3.5.22. |
| OE-080 | Reso contenitori vuoti | OE-004 | dettaglio | Contenitori / resi | Mostrare pieni/vuoti e ritorni previsti; non forzare orario mancante | Master § 7; corrispondenti sezioni Balance v3.5.22. |
| OE-081 | Credito fornitori e scadenze | OE-007 | tab | Fornitori | Consultare score, debiti e scadenze; link da preventivo acquisto | Master § 9, 13; corrispondenti sezioni Balance v3.5.22. |
| OE-082 | Fiere e scelta stand | OE-026 | dialogo | Fiere | Selezionare stand compatibile e budget | Master § 10; corrispondenti sezioni Balance v3.5.22. |
| OE-083 | Certificazioni BIO e DOP | OE-025 | dettaglio | BIO / DOP | Verificare conversione, conformità e origine; blend escluso DOP | Master § 10; corrispondenti sezioni Balance v3.5.22. |
| OE-084 | Certificazioni commerciali astratte | OE-025 | dettaglio | Certificazioni commerciali | Mostrare requisiti astratti definiti dal registro, non inventare standard | Master § 10; corrispondenti sezioni Balance v3.5.22. |
| OE-085 | Accettazione offerta B2B | OE-028 | dialogo | Apri offerta B2B | Accetta/rifiuta con vincoli, quantità, scadenza, penalità | Master § 10; corrispondenti sezioni Balance v3.5.22. |
| OE-086 | Trasferimento stock al centro vendita | OE-029 | dialogo | Trasferisci stock | Trasferimento fisico manuale con riserva e capacità | Master § 10; corrispondenti sezioni Balance v3.5.22. |
| OE-087 | Incasso vendita diretta e stockout | OE-029 | stato | Incassa / stockout | Riscuotere credito già guadagnato, mostrare stockout | Master § 10, 13; corrispondenti sezioni Balance v3.5.22. |
| OE-088 | Piano ammortamento finanziamento | OE-007 | dettaglio | Apri finanziamento | Piano ammortamento e rimborso anticipato | Master § 13; corrispondenti sezioni Balance v3.5.22. |
| OE-089 | Previsione liquidità e fido | OE-007 | tab | Previsione liquidità e fido | Flussi contrattuali, disponibilità e saturazione | Master § 13; corrispondenti sezioni Balance v3.5.22. |
| OE-090 | Insolvenza e piano di rientro | OE-007 | stato | Tensione / insolvenza | Stato, grace, piano di rientro; niente nuovo credito in ristrutturazione | Master § 13; corrispondenti sezioni Balance v3.5.22. |
| OE-091 | Assunzione manager e convenienza | OE-032 | dialogo | Assumi manager | Confronto netto incrementale, contratto e gate HQ | Master § 15; corrispondenti sezioni Balance v3.5.22. |
| OE-092 | Avvio ricerca e pagamento per annata | OE-033 | dialogo | Avvia ricerca | Costo per annata, slot, durata, pausa e retrofit | Master § 15; corrispondenti sezioni Balance v3.5.22. |
| OE-093 | Fondo consortile e donazione | OE-009 | dialogo | Dona al fondo | Fondo libero/vincolato; donazione irreversibile | Master § 12; corrispondenti sezioni Balance v3.5.22. |
| OE-094 | Commessa consortile fallita | OE-035 | stato | Commessa fallita | Garanzia persa, riserve liberate, zero consegna parziale | Master § 12; corrispondenti sezioni Balance v3.5.22. |
| OE-095 | Calendario avanzato Premium | OE-054 | tab | Pianificazione avanzata | Premium: programma entro orizzonte; nessun vantaggio economico diretto | Master § 2, 17; corrispondenti sezioni Balance v3.5.22. |
| OE-096 | Rientro dalla modalità vacanza | OE-038 | stato | Rientro vacanza | Mostrare perdita alimentari e ripresa; non duplicare inventario | Master § 17; corrispondenti sezioni Balance v3.5.22. |
| OE-097 | Mobile — irrigazione e trattamenti | OE-047 | mobile | Irrigazione su mobile | Riutilizzare policy e trattamenti 47/13 | Master § 4–5; corrispondenti sezioni Balance v3.5.22. |
| OE-098 | Mobile — produzione e saturazione | OE-003 | mobile | Produzione su mobile | Riutilizzare code, capacità e blocchi 61/70 | Master § 6–7; corrispondenti sezioni Balance v3.5.22. |
| OE-099 | Mobile — acquisto marketplace | OE-076 | mobile | Acquisto P2P su mobile | Stesso preventivo e conferma 76 | Master § 11; corrispondenti sezioni Balance v3.5.22. |
| OE-100 | Mobile — commessa consortile e garanzia | OE-035 | mobile | Commessa consortile su mobile | Stesse garanzie e conferimenti 34/35/93 | Master § 12; corrispondenti sezioni Balance v3.5.22. |

## 17. Copertura funzionale preliminare

Questa matrice è per dominio e flusso, non certificazione esaustiva delle singole transizioni. A = accesso progettato, C = richiede componente contestuale senza mockup autonomo. Tutti i flussi devono essere validati contro le regole del capitolo e i campi Balance.

| Master | Dominio | Mockup primari | Accessi da completare nel componente |
|---|---|---|---|
| 1–2 | Configurazione, tempo, scheduler | 001,054,095 | C: versione attiva, server time, aggiornamento dati dopo eventi e recupero offline |
| 3–5 | Mondo, agronomia, mezzi | 002,010–015,046–057 | C: acquisto mezzi, materiali, rinnovi, compatibilità, deposito agricolo e conferma starter |
| 6 | Immobili e macchinari | 003,016–020,058–060,072–073 | C: ufficio/HQ, ampliamento produzione, acquisto blocchi/cisterne, dismissione |
| 7–8 | Filiera, qualità e inventario | 004,019–022,061–071 | C: filtrazione olio, ritorno input, scarto autorizzato, ricette incompatibili, lineage |
| 9 | NPC e logistica | 005,052,068,074,079–081 | C: disponibilità aggiornata, preventivo a distanza, minimi e fatture |
| 10 | Domanda e vendita | 006,025–029,082–087 | C: agenti, edit catalogo, reso retail, capacità CRM |
| 11 | P2P e aste | 023–024,075–078 | C: modifica prezzo, ritira residuo, aste senza offerte, trasferimento asset |
| 12 | Consorzi | 009,034–036,093–094 | C: crea/entra/esci, quote, consiglio, log e permessi |
| 13 | Finanza | 007,030–031,081,088–090 | C: fiscalità, rimborso anticipato, dettaglio ledger e riconciliazione |
| 14 | Progressione | 001,037 | C: unlock, storico premi, VA e gate |
| 15 | Ricerca e management | 008,032–033,091–092 | C: centro ricerca, retrofit, uscita manager |
| 16 | Ciclo di vita | 014,018,072–073 | C: dismissione con stock, diritti monouso |
| 17 | Account | 038,095–096 | C: vacanza attivazione, avvisi inattività, abbonamento |
| 18 | Implementazione | 039–045,097–100 | C: accessibilità, errori comuni, responsive e test end-to-end |

## 18. Parametri sospesi e gate UX

Elenco derivato direttamente da `meta.pending_notes`. Il frontend deve distinguere parametro richiesto non calibrato, non applicabile e valore reale zero. Il blocco riguarda soltanto l’operazione dipendente; lancio pubblico resta soggetto ai gate del Master.

| Percorso | Nota originale Balance |
|---|---|
| `agriculture.climate.historical_daily_data` | Observed/reanalysis climate not fetched; synthetic seed usable in tests only. |
| `agriculture.irrigation.installation_h` | Installation time not agreed. |
| `industry.pack_process_time_share` | Split fixed mass vs time-linked costs pending. |
| `industry.transfer_process_eur` | Direct bulk transfer cost pending; no CF/IM used. |
| `industry.silo.underground_preparation_eur_m2` | Predisposition separate cost not set. |
| `industry.wear.upgrade_wear_recovery` | Partial structural recovery approved; fraction not agreed. |
| `industry.wear.revision_cost` | Revision recovery and cost not agreed; cannot use unlimited revision. |
| `industry.wear.replacement_install_h` | Replacement delay unresolved; use explicit validated value before enabling. |
| `logistics.distance_matrix_km` | 48x48 fixed validated distance matrix absent; no invented route costs. |
| `research.center_area_m2` | Research center space unresolved. |
| `research.retrofit_prices` | Physical activation costs other than IN incremental percentages missing. |
| `market.npc_offer_seed_required` | Finite supply and aggregate market D0/O calibration pending. |
| `market.supplier_credit_cap` | Supplier ceiling formula to validate. |
| `market.supplier_minimum_by_sku` | Minima not yet defined. |
| `commercial.customer_size_distribution` | Distribution of small/medium/large demand and segment calibration pending. |
| `commercial.b2b_aggregation_min_window_h` | Window for aggregating sub-pallet demand pending. |
| `commercial.retail.rental_site_permission` | Optional retail building on rental complex not decided. |
| `packaging.tare_kg_by_format` | Gross load and weight validation pending. |
| `packaging.container_cleaning_eur` | Cleaning/return price not decided. |
| `clock.empty_return_utc_hour` | Thursday evening exact hour pending. |
| `finance.rating_function_normalization` | Exact normalized sub-score functions not approved; keep rating static in prototype until calibrated. |
| `market.contract_quote_expiry_h` | Quote TTL not set; backend validates current state at commit regardless. |
| `industry.wear.revision_life_recovery` | Recovery fraction not approved; disable structural revision until validated. |
| `consortium.contract_deadline_rules` | Deadline by product/season and exceptional board succession need explicit validated rules. |
| `progression.p2p_anti_wash` | Benchmark and abuse threshold need calibration. |
| `agriculture.cumulative_scheduler` | Prototype scheduler must be updated for multi-product sequential passes; master is authoritative. |

## 19. Test di accettazione e ordine di sviluppo

Prima di implementare una funzionalità: aprire solo il mockup pertinente, verificare capitolo, percorso Balance e componente esistente; dichiarare scostamenti prima di modificare UI. Ordine: shell e auth, tempo e ledger/inventario di base, agricoltura, immobili e industria, stock/logistica, mercati, commerciale, finanza completa, ricerca/management/progressione, consorzi, account e mobile. Non implementare bottoni finti con dati statici nel prodotto. Prototipo grafico può usare fixture esplicitamente marcate.

Test minimi da eseguire (non eseguiti in questo documento):

- Navigazione: tutti i nove root accessibili, profilo accessibile, padre e ritorno validi per ogni ID; link notifica e cross-link aprono stesso oggetto con scope corretto; refresh e logout sicuri.
- Operazioni: quote stale, doppio click, timeout/retry, risorsa concorrente, liquidità insufficiente, parametro null, permessi, gate livello, stato vuoto e errore. Nessuna mutazione al solo aprire un dialogo.
- Agricoltura: selezione locale, passaggi distinti, irrigazione senza CT, finestre effettive, raccolto riconciliato e niente stoccaggio fresco.
- Industria: spazio e slot, blocchi silos, CA obbligo ST, blend e aging, riserva atomica, manutenzione/fine vita, upgrade mentre altri impianti operano.
- Magazzino/mercato: inventario comune, riserve non duplicate, transito, P2P manuale parziale, rilanci concorrenti e rilascio vincoli.
- Commerciale: CRM deduplicato, coda B2B riordinabile, auto dispatch, retail incasso una volta, stockout senza riordino automatico.
- Finanza: PN/ledger riconciliati, fido concesso contato una volta, forecast esclude invenduto, rate e default, nessun prodotto credito extra.
- Consorzio: permessi consiglio, garanzia piena, consegna integrale o nulla, fallimento libera merce, slot e scadenze bonus.
- Account: starter una volta, XP e premi unici, vacanza guardie e perdita alimentari, nessun effetto su altre aziende.
- Responsive: stessi comandi e permessi su desktop/mobile, leggibilità, keyboard/focus, no overflow critico, tabelle filtrabili, contrasto.
- Patch Balance: versione attiva e snapshot contratto preservati, nessun numero demo in runtime, migrazioni esplicite e null correttamente bloccati.

Definition of done per ID: mockup ricevuto e auditato; route/parent e accessi verificati; componenti condivisi; dati e autorizzazioni reali; stati normali/errore/locked; test passati; review di coerenza con Master; aggiornamento registro stato. Nessun ID è marcato implementato in questa bozza.

## 20. Consegna a Claude e controllo immagini

Collocare `UX_Master.md` accanto ai documenti motore in `docs/`, immagini numerate in `references/ux/`, asset per SKU in `public/assets/`. Il file CLAUDE.md deve indicare gerarchia delle fonti e lavoro per moduli, mai importare tutte le immagini in una singola richiesta. Prima del codice, generare routing e componenti comuni dal registro, poi implementare un flusso verticale con backend e test. Nessun bisogno di Figma per la V1. Il layout proposto resta modificabile dopo audit dei mockup, senza cambiare regole.

Audit visivo da fare quando arrivano le 100 immagini: verificare corrispondenza codice/nome, dimensioni e leggibilità; evidenziare meccaniche inventate, unità errate, incoerenze di numeri, sidebar divergenti, componenti duplicati; normalizzare grafica e conservare originali in archivio. Verificare anche la copertura inversa a livello di singola azione/evento del Master. I flussi senza mockup autonomo vanno implementati con componenti comuni, non esclusi. Non è stato svolto un audit delle 100 immagini né un test del gioco.

### Provenienza verificabile

- `Olive_Empire_Master_v3.5.22(1).md` — SHA256 `49916a4f3691cd1d8b05a623df904db14d5d16be52bc36abb4b85c1f0ee169fa`
- `Olive_Empire_Balance_v3.5.22(2).json` — SHA256 `6f145661763528aa23f4727c8ac67fdf69ba15f8154db3c293943c7e8ab9ed73`
- `Olive_Empire_45_Prompt_UX_v3522.md` — SHA256 `bb96e08178b055563386631f4fedf855b0906235a13cdc60519116db2c8ef6b2`
- `Olive_Empire_55_Prompt_UX_46-100_v3522.md` — SHA256 `492993f6040ab497a69ce21e26c6bdeb32976a2fac566636892f26191f9e72ee`

## Appendice A — Riferimento ai contenuti dei 100 prompt

Estratti letterali dei brief specifici, non requisiti normativi. Numeri dimostrativi e pulsanti illustrati devono essere verificati contro il motore; in conflitto valgono le sezioni precedenti e il Master.

### OE-001 — Dashboard

Schermata: Dashboard. Panoramica aziendale con cassa €284.500, fido separato, patrimonio netto, fatturato, utile e livello 14. Mostra XP 180.000/196.000 verso livello 15, annata 18 e fase corrente. Due colonne: interventi da gestire e attività in corso con countdown reali; avvisi liquidità, spazio, scadenze. Banner fotografico mediterraneo. Non richiedere interventi manuali per manutenzione ordinaria o spedizioni già autorizzate. I dati aziendali sono esempi dimostrativi, non nuove regole. Non aggiungere funzioni, campi o valori non richiesti; ometti numeri non specificati invece di inventarli. Genera solo la schermata descritta.

### OE-002 — Uliveti

Schermata: Uliveti. Raggruppa per distretto con checkbox di selezione locale. Esempio: Castelvetrano Nocellara T 25 ha/3.750 piante, Corato Coratina I 25 ha/10.000 piante, Arbeca Arbequina S 50 ha/80.000 piante: totale 100 ha/93.750 piante. Pannello Nocellara: salute, riserve, acqua, impianto irriguo, previsione mensa grande/media/piccola, olio e scarto. Tab Interventi, Raccolta, Macchinari, Acquista terreni, Storico. Mai irrigazione conto terzi o quota mensa fissa. I dati aziendali sono esempi dimostrativi, non nuove regole. Non aggiungere funzioni, campi o valori non richiesti; ometti numeri non specificati invece di inventarli. Genera solo la schermata descritta.

### OE-003 — Stabilimenti

Schermata: Stabilimenti. Sede di proprietà Castelvetrano, produzione livello 3: 1.000 m²/750 utili, magazzino livello 3:124 posti pallet, ufficio livello 2:60 m². Lista FR4 2.500 kg/h operative e 200 m², CR4 2.000 kg/h e 30 m², IM1 100 L/h e 5 m²; blocco silos livello 4, 6×8 t=48 t, 122 m²; inox3 25.000 L/21 m². Dettaglio FR4: €0,105/kg, vita residua, condizione, coda unica, upgrade bloccato dal limite edificio. Manutenzione automatica, niente famiglie S/M/L separate. I dati aziendali sono esempi dimostrativi, non nuove regole. Non aggiungere funzioni, campi o valori non richiesti; ometti numeri non specificati invece di inventarli. Genera solo la schermata descritta.

### OE-004 — Magazzino

Schermata: Magazzino. Selettore sede, tab magazzino fisico e consultazione stoccaggi separati. Magazzino livello 3:124 posti. Esempio 20 posti bottiglie PK05 (30.000 vuote), 10 posti cartoni (10.000), 10 posti pallet vuoti (150), 30 posti EVO PK05 (36.000 bottiglie), 20 posti olive PK01 (19.200 confezioni):90 occupati, 10 riservati per output, 24 liberi. Dettaglio lotto con quantità disponibile/impegnata, annata, Q, valore storico. Silos, inox, fusti olive e IBC olio separati; niente fresco, frigo o capacità per singolo SKU. I dati aziendali sono esempi dimostrativi, non nuove regole. Non aggiungere funzioni, campi o valori non richiesti; ometti numeri non specificati invece di inventarli. Genera solo la schermata descritta.

### OE-005 — Mercato

Schermata: Mercato. Tre tab principali Mercato NPC, Marketplace P2P, Aste asset. Nella vista NPC mostra categorie fresco, semilavorati, finiti, materiali; offerte per cultivar, qualità, formato, origine, quantità e prezzo. Fresco solo in campagna e locale; usa come esempio fuori campagna fusti SV Nocellara da 150 kg. Pannello preventivo quantità, costo merce, trasporto a carico acquirente, totale e sede destinazione. Se manca distanza validata mostra preventivo non disponibile; niente flotte proprie o disponibilità infinita. I dati aziendali sono esempi dimostrativi, non nuove regole. Non aggiungere funzioni, campi o valori non richiesti; ometti numeri non specificati invece di inventarli. Genera solo la schermata descritta.

### OE-006 — Commerciale

Schermata: Commerciale. Tab Catalogo, CRM, Campagne, Agenti, Ordini B2B, Vendita diretta. KPI clienti attivi, prospect, reputazione, fatturato e ordini. Elenco referenze con cultivar/metodo/formato/prezzo/Q minima e canali abilitati. Pannello di una referenza EVO Nocellara PK05 500 ml, prezzo libero, costo storico e margine. Ordini da accettare e produzione decisa dal giocatore. Nessun cliente garantito o acquisto collettivo. I dati aziendali sono esempi dimostrativi, non nuove regole. Non aggiungere funzioni, campi o valori non richiesti; ometti numeri non specificati invece di inventarli. Genera solo la schermata descritta.

### OE-007 — Finanza

Schermata: Finanza. Cassa €284.500, fido accordato €100.000, utilizzato €0, disponibile €100.000; rating BBB, patrimonio netto €500.000, debiti finanziari €200.000. Esposizione impegnata €300.000 includendo tutto il fido, limite globale BBB €500.000. Tre tab credito immobiliare, strumentale, revolving; tassi BBB 3,5%,4%,7% per annata. Scadenzario e flussi 168h, crediti e fornitori; niente leasing/factoring. Rating statico nel prototipo, niente formula inventata. I dati aziendali sono esempi dimostrativi, non nuove regole. Non aggiungere funzioni, campi o valori non richiesti; ometti numeri non specificati invece di inventarli. Genera solo la schermata descritta.

### OE-008 — Ricerca & Sviluppo

Schermata: Ricerca & Sviluppo. Sette aree AG Agronomia, BI Biologia, IN Industriale, PR Conservazione, LG Logistica, CM Commerciale, EN Energia, ciascuna 10 livelli. Centro livello 2: massimo ricerca 4, due slot, costo centro €75.000 e gestione €15.000/annata. Seleziona ricerca livello 2: €20.000 totali, 2 annate, €10.000/annata. Stato in corso e benefici solo al completamento; livelli oltre 4 bloccati. Niente bonus Q diretto o finanziamento bancario R&D. I dati aziendali sono esempi dimostrativi, non nuove regole. Non aggiungere funzioni, campi o valori non richiesti; ometti numeri non specificati invece di inventarli. Genera solo la schermata descritta.

### OE-009 — Consorzio

Schermata: Consorzio. Consorzio Nocellara Castelvetrano, livello 4 Argento, 6/7 soci, consiglio 3, fondo totale €120.000, vincolato €50.000, libero €70.000. Tab Commesse, Aste, Conferimenti, Licenze, Specialisti, Soci. Gara esempio valore base €200.000, sconto 10%, garanzia €50.000 (sconto+15%), ricavo netto €180.000, quota fondo €9.000. Due slot licenze e due specialisti; una sola adesione aziendale. Niente deposito consortile, acquisti collettivi, debito, aste macchinari o votazioni operative. I dati aziendali sono esempi dimostrativi, non nuove regole. Non aggiungere funzioni, campi o valori non richiesti; ometti numeri non specificati invece di inventarli. Genera solo la schermata descritta.

### OE-010 — Mappa dei distretti

Schermata: Mappa dei distretti. Mappa stilizzata di Italia, Spagna e Grecia con 48 distretti, quattro per cultivar. Filtri paese/cultivar e proprietà. Evidenzia Castelvetrano Nocellara, Corato Coratina, Martos Picual, Arbeca Arbequina, Koroni Koroneiki e Kalamata Kalamon. Pannello Castelvetrano: superficie nominale 117.150 ha, cap aziendale 20%, cultivar Nocellara T, terreni posseduti 25 ha. Non inventare distretti né distanze stradali; mappa illustrativa, non navigatore. I dati aziendali sono esempi dimostrativi, non nuove regole. Non aggiungere funzioni, campi o valori non richiesti; ometti numeri non specificati invece di inventarli. Genera solo la schermata descritta.

### OE-011 — Acquisto terreni

Schermata: Acquisto terreni. Catalogo NPC con selettori distretto, cultivar, tecnologia, età e superficie. Castelvetrano Nocellara T, età originaria 5 anni, opzioni 5/10/25/50 ha. Seleziona 5 ha, primo acquisto categoria e nessun sovrapprezzo territoriale: €72.500 + fee 2% €1.450 = €73.950. Mostra prezzo base €14.500/ha, contatore storico, cap territoriale e liquidità residua. Terreni P2P in aste separate, nessun gate XP. I dati aziendali sono esempi dimostrativi, non nuove regole. Non aggiungere funzioni, campi o valori non richiesti; ometti numeri non specificati invece di inventarli. Genera solo la schermata descritta.

### OE-012 — Cartella agronomica

Schermata: Cartella agronomica. Appezzamento Nocellara T adulto, 25 ha/3.750 piante, salute 94/100, acqua 74/100, fertilità, riserve, peso medio frutto e fase. Grafico pioggia e fabbisogno, quota acqua residua e previsione raccolto per 3 calibri, olio e scarto. Mostra CO01 2 kg/pianta annui, CO02 1,2, CO03 0,4, CO04 1,2 come riferimenti adulti da correggere per stato. Impianto e politica irrigua; siccità non completamente compensabile. Non rendere editabili gli indici biologici. I dati aziendali sono esempi dimostrativi, non nuove regole. Non aggiungere funzioni, campi o valori non richiesti; ometti numeri non specificati invece di inventarli. Genera solo la schermata descritta.

### OE-013 — Trattamenti cumulativi

Schermata: Trattamenti cumulativi. Due appezzamenti Nocellara T nello stesso distretto, 10+15 ha, 3.750 piante complessive (15 ha come aggregato di lotti, non SKU NPC). Seleziona CO01 2 kg/pianta (7.500 kg) e CO02 primo passaggio 0,84 (3.150 kg), costo materiali base €5.250+€3.780=€9.030 prima di sconti. Sequenza due passaggi distinti, finestre effettive, mezzi propri o CT, preview costi e durata reali, stock e conflitti. Trattore compatto con spandiconcime M 2,5 ha/h operative, serbatoio 1.000 kg. Niente miscela simultanea, niente lavoro in altri distretti. I dati aziendali sono esempi dimostrativi, non nuove regole. Non aggiungere funzioni, campi o valori non richiesti; ometti numeri non specificati invece di inventarli. Genera solo la schermata descritta.

### OE-014 — Parco macchine agricolo

Schermata: Parco macchine agricolo. Selettore distretto Castelvetrano. Trattore usato 45 CV, compatto 75 CV, professionale 120 CV. Dettaglio compatto €35.000, €28/h operativa; spandiconcime M €4.000, 2,5 ha/h, 1.000 kg; atomizzatore M 1,5 ha/h, trincia M 1,2 ha/h, rimorchio M 6 t. Mostra compatibilità, stato, job assegnati, vita residua e acquisto. No trasferimento operativo tra distretti, niente camion merci. I dati aziendali sono esempi dimostrativi, non nuove regole. Non aggiungere funzioni, campi o valori non richiesti; ometti numeri non specificati invece di inventarli. Genera solo la schermata descritta.

### OE-015 — Raccolta

Schermata: Raccolta. Distretto, appezzamenti compatibili, previsione kg, finestra mensa/olio, metodo e qualità stimata. Scuotitore M richiede compatto, 0,25 ha/h operativa, CT €750/ha; scavallante per S 0,75 ha/h, CT €850/ha. Squadre/abbacchiatori con costi e turni, non terza modalità generale. Mostra destinazione vendita o coda sito, quantità raccolta e residua, tempo reale. Nessun magazzino fresco. I dati aziendali sono esempi dimostrativi, non nuove regole. Non aggiungere funzioni, campi o valori non richiesti; ometti numeri non specificati invece di inventarli. Genera solo la schermata descritta.

### OE-016 — Acquisto e ampliamento stabilimenti

Schermata: Acquisto e ampliamento stabilimenti. Confronta complesso pronto, locazione completa e costruzione. Tre edifici obbligatori; esempio proprietà livello 1: produzione 250 m², magazzino 50 m²/12 posti pallet, ufficio 25 m². Costo base complesso allestito €170.012,50. Ampliamento indipendente solo proprietà; mostra superficie, costi, durata, liquidità prenotata al 100% con pagamento al completamento (3.5.22.4, niente SAL), finanziamento ammissibile. Nessun affitto singolo o mixed ownership. I dati aziendali sono esempi dimostrativi, non nuove regole. Non aggiungere funzioni, campi o valori non richiesti; ometti numeri non specificati invece di inventarli. Genera solo la schermata descritta.

### OE-017 — Layout interno stabilimento

Schermata: Layout interno stabilimento. Vista isometrica 2.5D di produzione livello 3, 1.000 m²/750 utili. Colloca FR4 200 m², CR4 30 m², IM1 5 m², blocco silos4 122 m² e inox3 21 m²:378 occupati,372 liberi. Pannello asset e slot famiglia (max 2), limite macchina 4. Magazzino e ufficio in edifici separati. Piazzale implicito, niente deposito fresco, nessun silo interrato a questo livello. I dati aziendali sono esempi dimostrativi, non nuove regole. Non aggiungere funzioni, campi o valori non richiesti; ometti numeri non specificati invece di inventarli. Genera solo la schermata descritta.

### OE-018 — Acquisto e upgrade macchinari

Schermata: Acquisto e upgrade macchinari. Catalogo famiglie FR CR SC DN AF RI CO PT IM CF ST; livelli 1–10, taglie solo grafiche. FR1 €100.000 base, 500 kg/h operative, 75 m²; FR2 upgrade tecnico €135.000, 1.000 kg/h, 100 m², 2h reali. Preventivo mostra sovrapprezzo applicabile, spazio, slot, cap edificio, unlock e costo definitivo calcolato. NPC acquisto diretto 1/4/7/10, P2P asset in asta. Non mostrare sostituzione a fine vita come espansione. I dati aziendali sono esempi dimostrativi, non nuove regole. Non aggiungere funzioni, campi o valori non richiesti; ometti numeri non specificati invece di inventarli. Genera solo la schermata descritta.

### OE-019 — Silos e maturazione

Schermata: Silos e maturazione. Blocco livello 4 con 6 silos da 8 t, totale 48 t, 122 m². Silo 1 Nocellara grande 8 t, silo 2 Nocellara grande 5 t, silo 3 Nocellara media 8 t, altri neutri. Assegnazione automatica cultivar/calibro, nessuna configurazione manuale. Dopo fine approvvigionamento e coda vuota seleziona due silos grandi, SV 13 t input, resa 85%=11.050 kg, costo €3.900, durata 49h reali. Una maturazione per silo per annata; CA richiede CF→ST, non vendibile sfuso. I dati aziendali sono esempi dimostrativi, non nuove regole. Non aggiungere funzioni, campi o valori non richiesti; ometti numeri non specificati invece di inventarli. Genera solo la schermata descritta.

### OE-020 — Cisterne e conservazione

Schermata: Cisterne e conservazione. Lista inox per sede: livello 3 capacità 25.000 L, 21 m², due lotti compatibili o serbatoi distinti. Seleziona cisterna con 18.000 L EVO Coratina, 7.000 L liberi, Q e analisi, annata, qualità nel tempo, vita residua. Travaso diretto in IBC interi 1.000 L, senza IM. Prezzo operazione non disponibile se parametro mancante. Niente frigo, PRFV, miscelazione automatica di cultivar diverse. I dati aziendali sono esempi dimostrativi, non nuove regole. Non aggiungere funzioni, campi o valori non richiesti; ometti numeri non specificati invece di inventarli. Genera solo la schermata descritta.

### OE-021 — Laboratorio blend

Schermata: Laboratorio blend. Un'unica schermata con input Coratina 60% e Leccino 40%, ricetta a quote di massa intere, totale 100%. Lotti EVO disponibili, analisi, fruttato/amaro/piccante, profilo sensoriale, Q ricalcolata, costo storico e riferimento prezzo separati. Input 1.000 L, perdita 0,2%, output 998 L, servizio €30 prima di altri costi. Mostra segmenti Economy/Standard/Premium/Luxury e quantità producibile. Salva ricetta, Produci, Aggiungi al catalogo distinti. Niente DOP, blend ricorsivi, classe superiore al peggior input o gara consortile. I dati aziendali sono esempi dimostrativi, non nuove regole. Non aggiungere funzioni, campi o valori non richiesti; ometti numeri non specificati invece di inventarli. Genera solo la schermata descritta.

### OE-022 — Configurazione confezionamento

Schermata: Configurazione confezionamento. Seleziona lotto EVO e IM livello 4: nominale 500 L/h operative. Formato PK05 500 ml: fattore 0,5, capacità 250 L/h operative, 1.200 bottiglie/pallet=600 L. Ordine 10 pallet:12.000 bottiglie,6.000 L,10 pallet fisici; bottiglie base €0,35 cad. Preview BOM, cartoni, spazio riservato, output e coda. Costo processo definitivo non disponibile se coefficiente manca. IBC e fusti esclusi dalla linea; CA obbligo CF→ST. I dati aziendali sono esempi dimostrativi, non nuove regole. Non aggiungere funzioni, campi o valori non richiesti; ometti numeri non specificati invece di inventarli. Genera solo la schermata descritta.

### OE-023 — Marketplace P2P

Schermata: Marketplace P2P. Offerte EVO Picual IBC da 1.000 L ordinate €3,85/3,90/3,95 al litro; quantità 20/35/50 IBC, origini Martos/Baeza/Úbeda. Seleziona manualmente seconda offerta e 10 IBC:10.000 L, costo merce €39.000, residuo venditore 25 IBC. Mostra destinazione, preventivo trasporto e totale se verificato, Q e annata. Tab Le mie inserzioni con quantità e prezzo libero. Niente matching, ordini limite, scelta automatica o frazioni di IBC. I dati aziendali sono esempi dimostrativi, non nuove regole. Non aggiungere funzioni, campi o valori non richiesti; ometti numeri non specificati invece di inventarli. Genera solo la schermata descritta.

### OE-024 — Aste degli asset

Schermata: Aste degli asset. Tab Terreni, Immobili, Macchine industriali, Mezzi agricoli. Asta trattore compatto usato, prezzo corrente €20.000, rilancio minimo 1%=€20.200, countdown reale entro 24h, condizioni ed età effettive. Pannello offerta e liquidità vincolata; costo trasporto/installazione se definito. Asset non ritirabile dopo prima offerta, usura non azzerata, niente prezzo fisso P2P per asset. I dati aziendali sono esempi dimostrativi, non nuove regole. Non aggiungere funzioni, campi o valori non richiesti; ometti numeri non specificati invece di inventarli. Genera solo la schermata descritta.

### OE-025 — Catalogo commerciale

Schermata: Catalogo commerciale. Elenco SKU attivi con cultivar o ricetta, metodo, lavorazione, formato, certificazione, classe/Q minima, prezzo e canali. Dettaglio olive Nocellara SV intere PK01 500 g, prezzo libero, Q minima, canali compatibili, costo storico e prezzo riferimento distinti. Attiva/disattiva referenza, salva. Non creare stock o domanda attivando un prodotto; CA solo PK01/02 con ST. I dati aziendali sono esempi dimostrativi, non nuove regole. Non aggiungere funzioni, campi o valori non richiesti; ometti numeri non specificati invece di inventarli. Genera solo la schermata descritta.

### OE-026 — Campagne marketing

Schermata: Campagne marketing. Sei tab Social, Search, CRM, B2B, Brand, Internazionale. Configura campagna Social su distretto, referenza catalogata, budget €5.000, pubblico residuo, CPC, conversioni stimate, spesa e ROAS di pareggio. Search sottoinsieme 25% Social, deduplica pubblico. Mostra risultati attesi come stima, non vendite garantite, nessun pubblico illimitato. I dati aziendali sono esempi dimostrativi, non nuove regole. Non aggiungere funzioni, campi o valori non richiesti; ometti numeri non specificati invece di inventarli. Genera solo la schermata descritta.

### OE-027 — CRM e agenti

Schermata: CRM e agenti. CRM aziendale unico, filtri segmento, distretto, stato e soddisfazione. Cliente ristorante con fabbisogno residuo, acquisti per annata, preferenze, prossima opportunità e storico. Ufficio livello 2: cap B2B 100 clienti e 250 prospect. Pannello agenti con compenso, commissione, capacità e conversione attesa, nessuna duplicazione clienti. Non inventare messaggistica o telefonate operative. I dati aziendali sono esempi dimostrativi, non nuove regole. Non aggiungere funzioni, campi o valori non richiesti; ometti numeri non specificati invece di inventarli. Genera solo la schermata descritta.

### OE-028 — Commesse B2B e priorità

Schermata: Commesse B2B e priorità. Tab Offerte ricevute e Ordini accettati. Offerta GDO con SKU, Qmin, quantità, prezzo, consegna; Accetta/Rifiuta senza penale prima di accettazione. Coda riordinabile, quantità richiesta/prodotta/riservata, scadenza reale; indicare riallocazione di riserve non spedite. Produzione autorizzata manualmente, partenza automatica quando tutto coperto; GDO incasso 72h reali dalla partenza. Niente pulsante spedizione manuale obbligatorio. I dati aziendali sono esempi dimostrativi, non nuove regole. Non aggiungere funzioni, campi o valori non richiesti; ometti numeri non specificati invece di inventarli. Genera solo la schermata descritta.

### OE-029 — Centro vendita diretta

Schermata: Centro vendita diretta. Edificio opzionale livello 2, 60 m², 15 posti pallet, throughput 100 pallet equivalenti/annata, costo gestione €2.500/annata. Stock fisico ed ecommerce condiviso, prezzi per SKU, budget, vendite passive e incassi da riscuotere €4.250. Pulsante Riscuoti incassi, trasferimento manuale da magazzino, indicatore stockout. Niente auto refill o duplicazione ricavi al click, nessuna flotta. I dati aziendali sono esempi dimostrativi, non nuove regole. Non aggiungere funzioni, campi o valori non richiesti; ometti numeri non specificati invece di inventarli. Genera solo la schermata descritta.

### OE-030 — Richiesta finanziamenti e fido

Schermata: Richiesta finanziamenti e fido. Selezione immobiliare/strumentale/revolving. Esempio BBB, acquisto edificio €200.000, LTV massimo 80%=€160.000, richiesta €120.000, durata 10 annate, tasso 3,5% fisso per annata, rata francese circa €14.429/annata. Mostra patrimonio, impegni incluso fido pieno, DSCR e verifica garanzie; preventivo non approvazione garantita. Fido solo circolante; no leasing/factoring. I dati aziendali sono esempi dimostrativi, non nuove regole. Non aggiungere funzioni, campi o valori non richiesti; ometti numeri non specificati invece di inventarli. Genera solo la schermata descritta.

### OE-031 — Bilancio aziendale

Schermata: Bilancio aziendale. Tab Stato patrimoniale, Conto economico, Flussi, Ledger. Stato patrimoniale esempio: cassa €284.500, crediti €65.500, stock €150.000, immobilizzazioni nette €500.000 = attivo €1.000.000; debiti finanziari €400.000, fornitori €100.000, PN €500.000. Conto economico distinto, costo storico e ammortamenti, imposte 25% su imponibile positivo, niente IVA V1. Trasferimenti interni non ricavi. I dati aziendali sono esempi dimostrativi, non nuove regole. Non aggiungere funzioni, campi o valori non richiesti; ometti numeri non specificati invece di inventarli. Genera solo la schermata descritta.

### OE-032 — Management

Schermata: Management. HQ unico, cinque ruoli CEO CFO COO CMO CHRO, ciascuno fino a 6 livelli compatibili con HQ/ufficio. Esempio COO livello 2 stipendio €15.000/annata, bonus assunzione €3.750. Mostra diseconomia eleggibile, mitigazione 35% della sola inefficienza, beneficio netto dopo stipendio e durata contratto 6 annate. Nessun manager duplicato nelle sedi, niente sconto su tutto il fatturato. I dati aziendali sono esempi dimostrativi, non nuove regole. Non aggiungere funzioni, campi o valori non richiesti; ometti numeri non specificati invece di inventarli. Genera solo la schermata descritta.

### OE-033 — Albero delle tecnologie

Schermata: Albero delle tecnologie. Griglia sette righe AG BI IN PR LG CM EN, dieci nodi lineari per riga. Centro livello 2, due ricerche simultanee, livello massimo 4. Nodi completati, attivi e bloccati, dettaglio livello 3 €75.000 in 3 annate, €25.000/annata. Mostra benefici soltanto se completati e retrofit quando definito. Nessuna dipendenza incrociata inventata o bonus cumulato di tutti i livelli. I dati aziendali sono esempi dimostrativi, non nuove regole. Non aggiungere funzioni, campi o valori non richiesti; ometti numeri non specificati invece di inventarli. Genera solo la schermata descritta.

### OE-034 — Aste consortili

Schermata: Aste consortili. Consorzio Argento Nocellara, tab Commesse/Licenze/Specialisti. Gara commessa base €200.000, sconto corrente 10%, prossimo minimo 10,5%, garanzia richiesta €51.000 al nuovo bid, fondo libero sufficiente. Countdown 12h per commesse, 48h licenze,72h specialisti; solo consiglieri possono offrire. Mostra valore prima della quantità, nessuna asta macchine o acquisto collettivo. I dati aziendali sono esempi dimostrativi, non nuove regole. Non aggiungere funzioni, campi o valori non richiesti; ometti numeri non specificati invece di inventarli. Genera solo la schermata descritta.

### OE-035 — Conferimento commesse consortili

Schermata: Conferimento commesse consortili. Commessa aggiudicata Nocellara SV in fusti da 150 kg; esempio 100 fusti richiesti, 75 riservati, 25 mancanti. Valore base da prezzo contratto, sconto, garanzia e scadenza; lista soci e quantità promesse. Seleziona fusti disponibili del proprio sito e Conferisci. Nessuna partenza parziale; in caso di fallimento perdita sconto+15% sul valore base, merci sbloccate presso soci, zero ricavi. Nessun deposito fisico consortile. I dati aziendali sono esempi dimostrativi, non nuove regole. Non aggiungere funzioni, campi o valori non richiesti; ometti numeri non specificati invece di inventarli. Genera solo la schermata descritta.

### OE-036 — Licenze e specialisti

Schermata: Licenze e specialisti. Consorzio livello 4 Argento, due slot per ciascun tipo. Licenza SV: bonus base €0,25/kg ×0,75=€0,1875/kg NPC compatibile, durata 48h. Specialista agronomo: riduzione base 15%×0,75=11,25% sui costi eleggibili, durata 72h. Mostra slot occupati, aste, scadenze e costo fondo una tantum. Non sono certificazioni BIO/DOP, niente bonus su P2P, retail o commesse già accettate. I dati aziendali sono esempi dimostrativi, non nuove regole. Non aggiungere funzioni, campi o valori non richiesti; ometti numeri non specificati invece di inventarli. Genera solo la schermata descritta.

### OE-037 — Progressione e achievement

Schermata: Progressione e achievement. Livello 14, XP 180.000/196.000 verso livello 15; prossimo premio €25.000. Cinque rami Agricoltura, Frantoio, Mensa, Confezionamento, Commercio, quattro obiettivi per ramo, tre stelle. Esempio superficie produttiva 15/75/750 ha, gate livelli 1/5/20, premi per stella €5.000/25.000/250.000 e 4.000/12.000/27.000 XP. XP sul VA realizzato €100=1 XP, non fatturato o CAPEX. Premi unici automatici. I dati aziendali sono esempi dimostrativi, non nuove regole. Non aggiungere funzioni, campi o valori non richiesti; ometti numeri non specificati invece di inventarli. Genera solo la schermata descritta.

### OE-038 — Profilo e modalità vacanza

Schermata: Profilo e modalità vacanza. Dati azienda, Base/Premium, impostazioni e vacanza. Max 14 giorni consecutivi, budget 28 giorni/365 giorni mobili, esempio 14 residui dopo uso di 14. Avviso esplicito: congelamento di attività, biologia, costi e scadenze, scorte alimentari tutte azzerate al rientro, materiali conservati. Checklist obblighi incompatibili, pulsante attiva solo se ammissibile. Inattività 90 giorni elimina azienda. Premium pianificazione 14 giorni, nessun bonus economico. I dati aziendali sono esempi dimostrativi, non nuove regole. Non aggiungere funzioni, campi o valori non richiesti; ometti numeri non specificati invece di inventarli. Genera solo la schermata descritta.

### OE-039 — Login e registrazione

Schermata: Login e registrazione. Schermata accesso Olive Empire con fotografia panoramica oliveto mediterraneo, logo e form email/password, Accedi e Crea account. Nessuna promessa di guadagno reale, nessun social login o provider inventato. Layout essenziale, senza sidebar prima dell'accesso. Il flusso di autenticazione è proposta UX, non regola economica. I dati aziendali sono esempi dimostrativi, non nuove regole. Non aggiungere funzioni, campi o valori non richiesti; ometti numeri non specificati invece di inventarli. Genera solo la schermata descritta.

### OE-040 — Creazione azienda

Schermata: Creazione azienda. Wizard essenziale con nome azienda, anteprima logo neutro, capitale iniziale €250.000 e terreno gratuito 10 ha. Pulsante Continua verso scelta distretto. Mostra regole annata 7 giorni reali, nessuna classe professionale vincolante o bonus iniziale extra. Non introdurre selezione avatar o premi di registrazione non definiti. I dati aziendali sono esempi dimostrativi, non nuove regole. Non aggiungere funzioni, campi o valori non richiesti; ometti numeri non specificati invece di inventarli. Genera solo la schermata descritta.

### OE-041 — Scelta primo distretto e cultivar

Schermata: Scelta primo distretto e cultivar. Wizard con paesi Italia/Spagna/Grecia, lista distretti e cultivar, opzioni compatibili con starter 10 ha e catalogo. Evidenzia Castelvetrano Nocellara T, 150 piante/ha, 1.500 piante su 10 ha. Mostra capitale €250.000 e terreno gratuito; età iniziale non specificata nel mockup se non verificata. Non offrire combinazioni fuori catalogo né assegnare irrigazione gratuita. I dati aziendali sono esempi dimostrativi, non nuove regole. Non aggiungere funzioni, campi o valori non richiesti; ometti numeri non specificati invece di inventarli. Genera solo la schermata descritta.

### OE-042 — Tutorial interattivo

Schermata: Tutorial interattivo. Una sola schermata dashboard con overlay tutorial: primo intervento agricolo. Evidenzia selezione appezzamento locale, dosaggio kg/pianta, preventivo e conferma; step successivo consultazione cassa e mercato. Pulsanti Avanti/Salta tutorial, senza premi o produzione gratuita. Tutorial è guida UX, nessuna meccanica aggiuntiva. I dati aziendali sono esempi dimostrativi, non nuove regole. Non aggiungere funzioni, campi o valori non richiesti; ometti numeri non specificati invece di inventarli. Genera solo la schermata descritta.

### OE-043 — Dashboard mobile

Schermata: Dashboard mobile. Un solo schermo smartphone verticale. Header compatto logo, cassa €284.500, annata18, fase, notifiche; KPI fido, patrimonio, utile, livello14 e XP. Card avvisi e attività con countdown, navigazione inferiore Dashboard/Uliveti/Stabilimenti/Mercato/Altro. Niente sidebar desktop, nessun mosaico o cornice telefono. I dati aziendali sono esempi dimostrativi, non nuove regole. Non aggiungere funzioni, campi o valori non richiesti; ometti numeri non specificati invece di inventarli. Genera solo la schermata descritta.

### OE-044 — Navigazione mobile

Schermata: Navigazione mobile. Un solo schermo smartphone verticale con menu Altro aperto sopra interfaccia neutra. Voci Dashboard, Uliveti, Stabilimenti, Magazzino, Mercato, Commerciale, Finanza, Ricerca & Sviluppo, Consorzio, Profilo. Header cassa e annata, icone coerenti, area touch ampia. Nessuna funzionalità esclusiva mobile o nuove macroaree. I dati aziendali sono esempi dimostrativi, non nuove regole. Non aggiungere funzioni, campi o valori non richiesti; ometti numeri non specificati invece di inventarli. Genera solo la schermata descritta.

### OE-045 — Gestione operativa mobile

Schermata: Gestione operativa mobile. Un solo schermo smartphone verticale per trattamento cumulativo. Castelvetrano Nocellara, due lotti da 5 e 10 ha, totale 15 ha/2.250 piante. CO01 2 kg/pianta=4.500 kg, CO02 0,84=1.890 kg, due passaggi sequenziali nelle finestre. Selettore mezzi propri/CT, preventivo materiali base €3.150+€2.268=€5.418, applicazione separata e tempo reale, pulsante conferma. Nessuna irrigazione CT, niente selezione interdistrettuale. I dati aziendali sono esempi dimostrativi, non nuove regole. Non aggiungere funzioni, campi o valori non richiesti; ometti numeri non specificati invece di inventarli. Genera solo la schermata descritta.

### OE-046 — Installazione impianto irriguo

Schermata: Installazione impianto irriguo. Finestra di investimento sopra Uliveti: Nocellara T, Castelvetrano, 10 ha, 1.500 piante, attualmente in asciutta. Impianto €3.500/ha, totale €35.000, vita utile 15 annate, manutenzione €350/annata. Confronto stato prima/dopo: accesso a irrigazione autorizzata, non garanzia di resa. Durata installazione non calibrata: mostra azione non disponibile nel prototipo. Nessun servizio irriguo conto terzi. I dati aziendali sono esempi dimostrativi indipendenti, non nuove regole. Non aggiungere funzioni, campi o valori non richiesti; ometti numeri non specificati invece di inventarli. Genera solo la schermata descritta.


### OE-047 — Politica irrigua e budget

Schermata: Politica irrigua e budget. Pannello di configurazione su 10 ha con impianto presente. Quattro opzioni: Nessuna, Risparmio (soglia 30%, target 45%, quota 65%), Bilanciata (50%, 65%, 75%), Massima qualità (70%, 85%, 100%). Seleziona Bilanciata, budget dimostrativo €5.000, costo variabile €0,28/m³. Mostra riserva suolo, quota residua, acqua acquistata e previsione non garantita. Pioggia riduce consumo; siccità limita quota, niente compensazione totale. I dati aziendali sono esempi dimostrativi indipendenti, non nuove regole. Non aggiungere funzioni, campi o valori non richiesti; ometti numeri non specificati invece di inventarli. Genera solo la schermata descritta.


### OE-048 — Clima e bilancio idrico distrettuale

Schermata: Clima e bilancio idrico distrettuale. Vista Uliveti con grafico mensile pioggia e fabbisogno, riserva suolo 72/100 mm, quota irrigua residua e stress estivo. Castelvetrano: seed sintetico media 550 mm, deviazione 110 mm; etichetta chiaramente “Scenario climatico di test”. Mostra effetto pioggia sui nutrienti e siccità residua. Non mostrare dati storici come verificati né stop lavori per pioggia. I dati aziendali sono esempi dimostrativi indipendenti, non nuove regole. Non aggiungere funzioni, campi o valori non richiesti; ometti numeri non specificati invece di inventarli. Genera solo la schermata descritta.


### OE-049 — Configurazione potatura selettiva

Schermata: Configurazione potatura selettiva. Dialogo su 10 ha Nocellara tradizionale. Leggera €350/ha, ordinaria €700, intensa €1.100, riforma €1.800 in conto terzi. Ordinaria selezionata: €7.000, resa corrente −15%, successiva +25% come fattori della potatura, non raccolto garantito. Alternativa mezzi propri: squadra di quattro, kit manuale, trattore e rimorchio solo per residui. Cooldown due annate. Nessuna potatrice meccanica su T. I dati aziendali sono esempi dimostrativi indipendenti, non nuove regole. Non aggiungere funzioni, campi o valori non richiesti; ometti numeri non specificati invece di inventarli. Genera solo la schermata descritta.


### OE-050 — Potatura meccanica su chioma bassa

Schermata: Potatura meccanica su chioma bassa. Dialogo Coratina intensiva 25 ha con chioma compatibile. Potatrice L, trattore professionale 120 CV, portata base 1,2 ha/ora operativa, fattore I 1,4, portata 1,68 ha/ora operativa. Ore di campo circa 14,9 prima del setup. Mostra compatibilità, finestra, risorse e costo stimato da backend senza inventare totale. Riforma strutturale non consentita con potatrice; alternativa selettiva. I dati aziendali sono esempi dimostrativi indipendenti, non nuove regole. Non aggiungere funzioni, campi o valori non richiesti; ometti numeri non specificati invece di inventarli. Genera solo la schermata descritta.


### OE-051 — Diagnostica fitosanitaria

Schermata: Diagnostica fitosanitaria. Scheda salute di Nocellara con monitoraggio mosca, occhio di pavone, lebbra, rogna e rischio eventi climatici. Seleziona rischio mosca, prodotto FT02, dose ludica 1,5 kg/ha, €28/kg, 10 ha = 15 kg e €420 materiali; protezione 18 ore reali, efficacia di riferimento 75%. Mostra pressione attuale illustrativa, trattamento preventivo, nessun recupero automatico del danno già subito. Non presentare dosi come istruzioni agricole reali. I dati aziendali sono esempi dimostrativi indipendenti, non nuove regole. Non aggiungere funzioni, campi o valori non richiesti; ometti numeri non specificati invece di inventarli. Genera solo la schermata descritta.


### OE-052 — Acquisto concimi e fitofarmaci

Schermata: Acquisto concimi e fitofarmaci. Mercato fornitori agricoli con CO01 €0,70/kg, CO02 €1,20/kg, CO03 €1,80/kg, CO04 €2,10/kg e FT01/02/03 €22/28/35 per kg come prezzi base. Seleziona CO02, quantità 1.000 kg, sconto base 5%, subtotale di riferimento €1.140 prima di fattore fornitore e trasporto. Destinazione magazzino agricolo Castelvetrano. Confronto offerte locale, regionale, nazionale, diretto, internazionale con tempi 20 min, 1h, 4h, 12h, 24h. Minimi non calibrati, nessuna offerta garantita. I dati aziendali sono esempi dimostrativi indipendenti, non nuove regole. Non aggiungere funzioni, campi o valori non richiesti; ometti numeri non specificati invece di inventarli. Genera solo la schermata descritta.


### OE-053 — Preventivo mezzi propri o contoterzista

Schermata: Preventivo mezzi propri o contoterzista. Confronto per concimazione 10 ha tradizionali: CT S/M/L €55/65/80 per ha; mezzi propri M con trattore €28/ora e spandiconcime €3/ora, portata 2,5 ha/ora operativa. Mostra costo base applicazione propria €124 prima di setup e rifornimenti; CT M €650 prima di eventuali componenti contrattuali. Materiali separati, disponibilità e ETA distinti. Nessuna terza modalità manuale generica. I dati aziendali sono esempi dimostrativi indipendenti, non nuove regole. Non aggiungere funzioni, campi o valori non richiesti; ometti numeri non specificati invece di inventarli. Genera solo la schermata descritta.


### OE-054 — Agenda dei passaggi agricoli

Schermata: Agenda dei passaggi agricoli. Vista agenda per Castelvetrano: passaggi CO01, CO02 A/B, CO03, CO04 A/B con finestre base in ore dall’inizio annata: 0–24, 18–42, 56–68, 30–36, 62–82, 84–96. Ordina cronologicamente per finestra, mostra attesa, completato, in coda, risorse occupate. Una sola autorizzazione cumulativa; passaggi distinti, attesa non blocca trattore, niente pioggia come causa di stop. Pianificazione futura avanzata distinta da autorizzazioni Base. I dati aziendali sono esempi dimostrativi indipendenti, non nuove regole. Non aggiungere funzioni, campi o valori non richiesti; ometti numeri non specificati invece di inventarli. Genera solo la schermata descritta.


### OE-055 — Storico agronomico e calibri

Schermata: Storico agronomico e calibri. Vista analitica di singolo appezzamento, grafici per annata di kg raccolti, peso medio frutto, salute e acqua. Esempio singola annata 50.000 kg: grande 25.000, media 10.000, piccola 5.000, olio 9.000, scarto 1.000; gruppi ≤160, 161–200, 201–260 olive/kg. Mostra fattori nutrizione, carico, maturazione e acqua. Dati illustrativi non quote varietali fisse. I dati aziendali sono esempi dimostrativi indipendenti, non nuove regole. Non aggiungere funzioni, campi o valori non richiesti; ometti numeri non specificati invece di inventarli. Genera solo la schermata descritta.


### OE-056 — Rinnovo uliveto intensivo

Schermata: Rinnovo uliveto intensivo. Finestra su Picual I a Martos, 25 ha, età 45 annate. Rinnovo facoltativo €8.000/ha = €200.000, durata 6 ore reali, nuova età 1 annata. Avvio dopo raccolta, blocco lavorazioni durante rinnovo, mantenimento terreno, cultivar e impianto irriguo se integro. Nessun riacquisto suolo, nessun reset contatori. I dati aziendali sono esempi dimostrativi indipendenti, non nuove regole. Non aggiungere funzioni, campi o valori non richiesti; ometti numeri non specificati invece di inventarli. Genera solo la schermata descritta.


### OE-057 — Conferimento raccolto proprio

Schermata: Conferimento raccolto proprio. Finestra scelta destinazione di raccolto Nocellara a Castelvetrano: sede integrata locale con crivellatura per mensa e FR per olio; alternativa vendita a compratore effettivo. Mostra quantità stimata per categoria, coda e qualità in attesa, output progressivo. Il trasferimento interno non genera ricavo. Olive già da olio saltano CR. Nessun cassone, cella fredda, deposito fresco o vendita NPC automatica senza compratore. I dati aziendali sono esempi dimostrativi indipendenti, non nuove regole. Non aggiungere funzioni, campi o valori non richiesti; ometti numeri non specificati invece di inventarli. Genera solo la schermata descritta.


### OE-058 — Affitto complesso industriale

Schermata: Affitto complesso industriale. Preventivo per complesso livello 1: produzione 250 m², magazzino 50 m²/12 posti pallet, ufficio 25 m². Valore completo €170.012,50, canone 6% = €10.200,75/annata, deposito 25% canone €2.550,19, anticipo e deposito €12.750,94. Minimo 4 annate, preavviso 1. Produzione vuota, ufficio e magazzino allestiti. Nessun affitto singolo o riscatto, nessun ampliamento di sede locata. I dati aziendali sono esempi dimostrativi indipendenti, non nuove regole. Non aggiungere funzioni, campi o valori non richiesti; ometti numeri non specificati invece di inventarli. Genera solo la schermata descritta.


### OE-059 — Ampliamento indipendente del magazzino

Schermata: Ampliamento indipendente del magazzino. Finestra sede di proprietà: magazzino da livello 2, 100 m²/50 posti pallet a livello 3, 250 m²/124 posti. Costo immobile livello 2 €40.000, livello 3 €100.000; incremento allestimento €12.400; espansione €84.400 (1,2×€60.000 + €12.400). Durata 24 ore reali. Capacità precedente resta utilizzabile fino al termine. Non ampliare automaticamente produzione o ufficio. I dati aziendali sono esempi dimostrativi indipendenti, non nuove regole. Non aggiungere funzioni, campi o valori non richiesti; ometti numeri non specificati invece di inventarli. Genera solo la schermata descritta.


### OE-060 — Costruzione nuova sede

Schermata: Costruzione nuova sede. Vista progetto nuova sede di proprietà con tre edifici obbligatori, fasi lavori e pagamenti SAL 30/40/30%. Esempio solo edificio produzione livello 5, 3.000 m², costo €1.575.000, tranche €472.500/630.000/472.500; etichetta che ufficio e magazzino sono conteggiati separatamente nel progetto completo. Tempi livello 5 provvisori: 120 ore reali. Mostra stato liquidità e sospensione se non pagato; nessun costo duplicato per terreno. I dati aziendali sono esempi dimostrativi indipendenti, non nuove regole. Non aggiungere funzioni, campi o valori non richiesti; ometti numeri non specificati invece di inventarli. Genera solo la schermata descritta. *[Superato dalla 3.5.22.4: niente fasi di pagamento SAL; solo costo complessivo, liquidità prenotata, avanzamento temporale, tempo residuo e completamento previsto.]*


### OE-061 — Coda automatica olive fresche

Schermata: Coda automatica olive fresche. Vista ricezione industriale con lotti freschi in coda, origine, timestamp, Q, kg in attesa, destinazione automatica CR o FR. Esempio 8.000 kg mensa alla CR e 5.000 kg da olio direttamente al FR. Mostra qualità in attesa e capacità output riservata; non mostrare fresco come stock in magazzino. Nessuna cernita per olive già da olio, nessuna assegnazione manuale a ogni macchina. I dati aziendali sono esempi dimostrativi indipendenti, non nuove regole. Non aggiungere funzioni, campi o valori non richiesti; ometti numeri non specificati invece di inventarli. Genera solo la schermata descritta.


### OE-062 — Esito crivellatura e smistamento

Schermata: Esito crivellatura e smistamento. Schermata esito lotto Nocellara 10.000 kg: 5.000 grande, 2.000 media, 1.000 piccola, 1.800 olio sano, 200 scarto. Visualizza tre gruppi di calibro e assegnazione automatica in vasche compatibili prima parziali poi vuote. Olio sano verso FR se presente; scarto sanitario non vendibile. Nessuna configurazione manuale delle vasche o stock fittizio. I dati aziendali sono esempi dimostrativi indipendenti, non nuove regole. Non aggiungere funzioni, campi o valori non richiesti; ometti numeri non specificati invece di inventarli. Genera solo la schermata descritta.


### OE-063 — Avvio cumulativo maturazione

Schermata: Avvio cumulativo maturazione. Dialogo dopo chiusura acquisti e coda CR esaurita: seleziona Nocellara grande, trattamento SV, tre vasche compatibili di 3 t nominali con carichi 2.900, 2.700 e 2.400 kg. Input reale 8.000 kg, costo trattamento €2.400, resa 85% = 6.800 kg attesi, durata 49 ore reali. Una conferma, assegnazione automatica, una campagna per vasca per annata. Nessun secondo ciclo dopo svuotamento. I dati aziendali sono esempi dimostrativi indipendenti, non nuove regole. Non aggiungere funzioni, campi o valori non richiesti; ometti numeri non specificati invece di inventarli. Genera solo la schermata descritta.


### OE-064 — Catena trasformazioni secondarie

Schermata: Catena trasformazioni secondarie. Configuratore olive Nocellara SV mature per ricetta patè: DN precede PT; 1.000 kg input → 820 kg denocciolati, polpa PT 787,2 kg e 82 L olio aggiunto secondo coefficienti; mostra massa ingredienti e scarti separati, non dichiarare peso finito senza verificare ricetta/netto. Selezione lotto, disponibilità olio, macchine, riserva output, una conferma per catena. Nessuna linea sansa o olive al forno. I dati aziendali sono esempi dimostrativi indipendenti, non nuove regole. Non aggiungere funzioni, campi o valori non richiesti; ometti numeri non specificati invece di inventarli. Genera solo la schermata descritta.


### OE-065 — Pipeline Californiana e sterilizzazione

Schermata: Pipeline Californiana e sterilizzazione. Vista lavorazione Cerignola CA: maturazione 28h reali, WIP ossidato non commerciabile → CF confezionamento PK01/PK02 → ST sterilizzazione obbligatoria. ST livello 1 200 kg/batch, 2 ore operative simulate per batch. Mostra avanzamento parallelo per tranche, prodotti disponibili solo dopo ST. Nessuna vendita sfusa, nessuna linea chimica autonoma, nessun PK03. I dati aziendali sono esempi dimostrativi indipendenti, non nuove regole. Non aggiungere funzioni, campi o valori non richiesti; ometti numeri non specificati invece di inventarli. Genera solo la schermata descritta.


### OE-066 — Analisi chimica lotto olio

Schermata: Analisi chimica lotto olio. Scheda tecnica di lotto EVO Coratina: esempio didattico acidità 0,40%, PV 10 meq O2/kg, K232 2,10, K270 0,15, DeltaK 0,005, difetti 0, fruttato positivo; soglie EVO rispettive 0,8%, 20, 2,5, 0,22, 0,01, 0. Mostra fenoli, profilo sensoriale, acidi grassi, classe e Q calcolata senza inventare punteggio. Nessun bonus Q da marketing, nessuna analisi editabile. I dati aziendali sono esempi dimostrativi indipendenti, non nuove regole. Non aggiungere funzioni, campi o valori non richiesti; ometti numeri non specificati invece di inventarli. Genera solo la schermata descritta.


### OE-067 — Travaso sfuso da silo o inox

Schermata: Travaso sfuso da silo o inox. Dialogo da cisterna inox con 6.000 L disponibili: riempi 4 IBC vuoti PK08 da 1.000 L, 4.000 L trasferiti, 2.000 L residui. Mostra contenitori disponibili, lotto, qualità/scadenza invariata e prenotazione. Non usare IM/CF, nessun posto pallet di magazzino, costo travaso non calibrato: azione disabilitata nel prototipo. Nessun azzeramento età lotto. I dati aziendali sono esempi dimostrativi indipendenti, non nuove regole. Non aggiungere funzioni, campi o valori non richiesti; ometti numeri non specificati invece di inventarli. Genera solo la schermata descritta.


### OE-068 — Acquisto packaging e sconti volume

Schermata: Acquisto packaging e sconti volume. Catalogo materiali con PK05 bottiglia olio 500 ml €0,35 base. Seleziona 10.000 unità, sconto volume 10%, subtotale €3.150 prima di fornitore/trasporto. 1.500 vuoti per posto pallet, 7 posti se lotto separato. Mostra cartoni/pallet come materiali distinti, PK04/PK08 esclusi da sconti consumabili. Non inventare costo trasporto se matrice non validata. I dati aziendali sono esempi dimostrativi indipendenti, non nuove regole. Non aggiungere funzioni, campi o valori non richiesti; ometti numeri non specificati invece di inventarli. Genera solo la schermata descritta.


### OE-069 — Dettaglio distinta base pallet

Schermata: Dettaglio distinta base pallet. Pannello BOM per un pallet PK01: 960 confezioni da 500 g, 480 kg netti, 80 cartoni e un pallet. Costo materiali a prezzi base: 960×€0,70 = €672, cartoni 80×€0,20 = €16, pallet €5, totale €693; contenuto, lavorazione e trasporto separati. Mostra storico costo effettivo e riferimento distinti. Non duplicare imballi o chiusure. I dati aziendali sono esempi dimostrativi indipendenti, non nuove regole. Non aggiungere funzioni, campi o valori non richiesti; ometti numeri non specificati invece di inventarli. Genera solo la schermata descritta.


### OE-070 — Blocco produzione per spazio insufficiente

Schermata: Blocco produzione per spazio insufficiente. Stato di errore realistico su magazzino livello 3, 124 posti: 100 occupati, 20 riservati, 4 liberi. Nuovo job richiede 6 posti netti dopo consumo packaging; deficit 2. Mostra bottone Avvia disabilitato, opzioni ridurre lotto o liberare spazio con operazioni reali. Nessuna eliminazione automatica stock, nessuna capacità negativa; riserva atomica input/output. I dati aziendali sono esempi dimostrativi indipendenti, non nuove regole. Non aggiungere funzioni, campi o valori non richiesti; ometti numeri non specificati invece di inventarli. Genera solo la schermata descritta.


### OE-071 — Scadenze e declassamento lotti

Schermata: Scadenze e declassamento lotti. Vista magazzino con lotti alimentari ordinati per scadenza, avvisi perdita Q e riduzione prezzo, prodotti scaduti bloccati, azione scarto con conferma contabile. Mostra metodo, annata, formato, costo storico e stato commerciale. Esempio DO in secchiello scadenza 6 mesi simulati, DO vasetto 12; decorrenza dal trattamento originario. Nessun reset con travaso o riconfezionamento, niente vendita di lampante per consumo. I dati aziendali sono esempi dimostrativi indipendenti, non nuove regole. Non aggiungere funzioni, campi o valori non richiesti; ometti numeri non specificati invece di inventarli. Genera solo la schermata descritta.


### OE-072 — Manutenzione automatica e fine vita

Schermata: Manutenzione automatica e fine vita. Scheda FR livello 1: vita strutturale 40.000 ore operative, 38.000 consumate, 2.000 residue, condizione distinta. Mostra manutenzione ordinaria automatica, previsione arresto e lavori in corso; revisione strutturale non disponibile (parametri pending). Nessun reset ore con manutenzione, niente bottone riparazione infinita. I dati aziendali sono esempi dimostrativi indipendenti, non nuove regole. Non aggiungere funzioni, campi o valori non richiesti; ometti numeri non specificati invece di inventarli. Genera solo la schermata descritta.


### OE-073 — Sostituzione asset a fine vita

Schermata: Sostituzione asset a fine vita. Dialogo FR livello 1 dismesso: 40.000/40.000 ore, nuovo equivalente €100.000 senza premio storico di espansione, stessa area 75 m² e slot, nessun XP. Diritto monouso, rottamazione seed €0, durata installazione non calibrata quindi conferma non disponibile. Distingui sostituzione da acquisto aggiuntivo, nessuna asta per asset a fine vita. I dati aziendali sono esempi dimostrativi indipendenti, non nuove regole. Non aggiungere funzioni, campi o valori non richiesti; ometti numeri non specificati invece di inventarli. Genera solo la schermata descritta.


### OE-074 — Acquisto olive NPC in campagna

Schermata: Acquisto olive NPC in campagna. Mercato NPC con filtro olive fresche da olio o mensa, cultivar, origine e Q, offerta finita. Esempio Nocellara da olio prezzo base €1,170/kg, quantità 5.000 kg, valore base €5.850 prima quotazione dinamica. Destinazione FR locale, ingresso in coda, previsione output, trasporto locale. Nessuna scelta artificiale calibro prima di CR, nessuna offerta infinita o deposito fresco. I dati aziendali sono esempi dimostrativi indipendenti, non nuove regole. Non aggiungere funzioni, campi o valori non richiesti; ometti numeri non specificati invece di inventarli. Genera solo la schermata descritta.


### OE-075 — Pubblica inserzione P2P

Schermata: Pubblica inserzione P2P. Dialogo venditore: lotto olio EVO in 20 IBC interi da 1.000 L, offerta 12 IBC a €4,20/L, valore €50.400, residuo non offerto 8 IBC. Attributi e qualità derivati dal lotto, quantità e prezzo editabili. Commissione merci 0%, trasporto acquirente, inserzione senza scadenza fino a vendita/ritiro. Riserva fisica, niente aste merci o ordini di acquisto automatici. I dati aziendali sono esempi dimostrativi indipendenti, non nuove regole. Non aggiungere funzioni, campi o valori non richiesti; ometti numeri non specificati invece di inventarli. Genera solo la schermata descritta.


### OE-076 — Conferma acquisto parziale P2P

Schermata: Conferma acquisto parziale P2P. Dialogo acquirente su specifica offerta già scelta: 12 IBC disponibili, acquisto 4 a €4,20/L = €16.800 merce, residuo venditore 8. Destinazione selezionata, costo trasporto e totale da preventivo backend; se non disponibile, mostra “Preventivo non disponibile” e conferma disabilitata. Nessun matching automatico, niente frazioni di IBC, venditore offline non deve confermare. I dati aziendali sono esempi dimostrativi indipendenti, non nuove regole. Non aggiungere funzioni, campi o valori non richiesti; ometti numeri non specificati invece di inventarli. Genera solo la schermata descritta.


### OE-077 — Pubblicazione asta asset

Schermata: Pubblicazione asta asset. Dialogo venditore per trattore compatto usato 75 CV, condizione e vita residua illustrative, distretto Castelvetrano. Prezzo di partenza scelto €20.000, asta 24 ore reali, rilancio minimo 1%, commissione macchinari 1%. Controlli asset libero, gravami risolti, nessun lavoro attivo; dopo prima offerta non ritirabile. Nessuna vendita a prezzo fisso o reset usura. I dati aziendali sono esempi dimostrativi indipendenti, non nuove regole. Non aggiungere funzioni, campi o valori non richiesti; ometti numeri non specificati invece di inventarli. Genera solo la schermata descritta.


### OE-078 — Rilancio asta e liquidità vincolata

Schermata: Rilancio asta e liquidità vincolata. Dialogo acquirente asta trattore: offerta corrente €20.000, rilancio minimo €20.200; offerta nuova €21.000, vincolo €21.000 più eventuali costi da verificare. Sede/distr. destinazione, compatibilità, scadenza. Rilascio fondi se superato, acquisto automatico a chiusura. Trasporto da preventivo, non inventarlo. Nessun tasto acquista subito. I dati aziendali sono esempi dimostrativi indipendenti, non nuove regole. Non aggiungere funzioni, campi o valori non richiesti; ometti numeri non specificati invece di inventarli. Genera solo la schermata descritta.


### OE-079 — Spedizioni e merce in transito

Schermata: Spedizioni e merce in transito. Registro logistico: partenza, origine, destinazione, unità fisiche, stato in transito/consegnato, ETA reale, costo a carico compratore, spazio destinazione riservato. Esempio 4 IBC in transito = 4.000 L non utilizzabili. GDO pagamento 72h dalla partenza. Nessuna flotta aziendale, nessun frigo, nessuna mappa distanze inventate. I dati aziendali sono esempi dimostrativi indipendenti, non nuove regole. Non aggiungere funzioni, campi o valori non richiesti; ometti numeri non specificati invece di inventarli. Genera solo la schermata descritta.


### OE-080 — Reso contenitori vuoti

Schermata: Reso contenitori vuoti. Vista fusti PK04 da 150 kg e IBC PK08 da 1.000 L, pieno/vuoto/in transito/in attesa reso, proprietà e deposito rimborsabile separati. Esempio 12 IBC vuoti di cui 5 soggetti a reso contrattuale, 7 propri disponibili. Reso automatico giovedì sera, orario preciso non calibrato. Nessuna gestione superficie esterna, nessuna vendita frazione contenitore, nessun ricavo da deposito rimborsabile. I dati aziendali sono esempi dimostrativi indipendenti, non nuove regole. Non aggiungere funzioni, campi o valori non richiesti; ometti numeri non specificati invece di inventarli. Genera solo la schermata descritta.


### OE-081 — Credito fornitori e scadenze

Schermata: Credito fornitori e scadenze. Dettaglio fattura fornitore: score dimostrativo 70, anticipo 50%, saldo mercoledì; importo €10.000, pagato €5.000, residuo €5.000. Mostra scadenza server, pagamenti automatici e fatture aperte. Non inventare tetto credito commerciale, nessuna cancellazione debito al riordino, niente IVA V1. I dati aziendali sono esempi dimostrativi indipendenti, non nuove regole. Non aggiungere funzioni, campi o valori non richiesti; ometti numeri non specificati invece di inventarli. Genera solo la schermata descritta.


### OE-082 — Fiere e scelta stand

Schermata: Fiere e scelta stand. Pagina evento Regionale: periodicità 1 annata, prospect stimati 10–30, quattro stand €750/2.500/5.000/10.000. Seleziona stand €2.500, mostra budget e lead potenziali non garantiti, capacità CRM. Niente ordini automatici garantiti o incremento chimico Q. Immagine realistica di stand fieristico, nessun evento reale o marchio estraneo. I dati aziendali sono esempi dimostrativi indipendenti, non nuove regole. Non aggiungere funzioni, campi o valori non richiesti; ometti numeri non specificati invece di inventarli. Genera solo la schermata descritta.


### OE-083 — Certificazioni BIO e DOP

Schermata: Certificazioni BIO e DOP. Vista idoneità appezzamento Nocellara T 10 ha: conversione BIO 3 annate, costo iniziale €1.000, annuale €600; DOP requisiti Q≥90, reputazione≥80, 5 annate produttive e storico qualità 3 annate. Mostra requisiti da verificare e stato conversione. Nessuna DOP per blend, nessuna certificazione immediata acquistabile senza conformità; certificazioni ludiche, non reali. I dati aziendali sono esempi dimostrativi indipendenti, non nuove regole. Non aggiungere funzioni, campi o valori non richiesti; ometti numeri non specificati invece di inventarli. Genera solo la schermata descritta.


### OE-084 — Certificazioni commerciali astratte

Schermata: Certificazioni commerciali astratte. Catalogo separato da BIO/DOP: Sicurezza alimentare €3.500 attivazione/€1.500 annata; Standard GDO €7.500/€3.000; Standard export €15.000/€5.000. Mostra accesso a segmenti compatibili, stato requisiti e mantenimento. Nessun cliente garantito, nessun aumento Q chimica, non presentare come attestati reali. I dati aziendali sono esempi dimostrativi indipendenti, non nuove regole. Non aggiungere funzioni, campi o valori non richiesti; ometti numeri non specificati invece di inventarli. Genera solo la schermata descritta.


### OE-085 — Accettazione offerta B2B

Schermata: Accettazione offerta B2B. Dialogo offerta GDO per 10 pallet omogenei PK06 da 600 bottiglie 1 L: 6.000 L, prezzo contrattuale dimostrativo €7/L, totale €42.000 prima commissioni. Mostra Q minima, scadenza contrattuale, copertura disponibile 6/10 pallet, produzione mancante 4, pagamento 72h dalla partenza. Accetta/Rifiuta senza penalità di rifiuto. Dopo accettazione obbligo, spedizione automatica solo quando integralmente coperta; nessuna produzione forzata. I dati aziendali sono esempi dimostrativi indipendenti, non nuove regole. Non aggiungere funzioni, campi o valori non richiesti; ometti numeri non specificati invece di inventarli. Genera solo la schermata descritta.


### OE-086 — Trasferimento stock al centro vendita

Schermata: Trasferimento stock al centro vendita. Dialogo magazzino → centro vendita proprio livello 2, capienza 15 pallet e throughput 100 pallet/annata. Centro occupato 10/15, trasferimento manuale 3 pallet PK05, 3.600 bottiglie = 1.800 L; dopo 13/15. Magazzino origine ridotto fisicamente. Mostra spazio residuo e prezzo SKU separato. Nessun refill automatico, niente prelievo B2B dallo stock retail. I dati aziendali sono esempi dimostrativi indipendenti, non nuove regole. Non aggiungere funzioni, campi o valori non richiesti; ometti numeri non specificati invece di inventarli. Genera solo la schermata descritta.


### OE-087 — Incasso vendita diretta e stockout

Schermata: Incasso vendita diretta e stockout. Pannello centro vendita: credito incassabile €2.400 già maturato, cassa €20.000 → €22.400 al click “Riscuoti”. Mostra vendite registrate, scorte esaurite per una referenza, campagna ancora attiva, tasto gestione budget e trasferimento manuale. Nessun secondo ricavo o XP al click, nessuna domanda arretrata o pausa marketing automatica. I dati aziendali sono esempi dimostrativi indipendenti, non nuove regole. Non aggiungere funzioni, campi o valori non richiesti; ometti numeri non specificati invece di inventarli. Genera solo la schermata descritta.


### OE-088 — Piano ammortamento finanziamento

Schermata: Piano ammortamento finanziamento. Dettaglio finanziamento strumentale esistente, capitale originario €80.000, rating BBB alla stipula, tasso fisso 4% per annata, durata 5 annate, rata francese circa €17.970,17. Tabella quote capitale/interessi e residuo, scadenze reali, rimborso anticipato gratuito. Nessun ricalcolo retroattivo per variazione rating, nessun leasing o factoring. I dati aziendali sono esempi dimostrativi indipendenti, non nuove regole. Non aggiungere funzioni, campi o valori non richiesti; ometti numeri non specificati invece di inventarli. Genera solo la schermata descritta.


### OE-089 — Previsione liquidità e fido

Schermata: Previsione liquidità e fido. Grafico flussi prossime 168 ore reali: cassa €40.000, fido concesso €50.000, utilizzato €20.000, disponibile €30.000; crediti contrattuali €15.000, uscite €65.000. Risorse potenziali €85.000, saldo di copertura €20.000 prima di altre variazioni. Evidenzia date effettive e automatico rimborso fido con incassi. Non includere stock invenduto come credito certo, non sommare utilizzo al concesso nel cap. I dati aziendali sono esempi dimostrativi indipendenti, non nuove regole. Non aggiungere funzioni, campi o valori non richiesti; ometti numeri non specificati invece di inventarli. Genera solo la schermata descritta.


### OE-090 — Insolvenza e piano di rientro

Schermata: Insolvenza e piano di rientro. Stato Finanza con rata scaduta, importo arretrato dimostrativo €8.000, periodo di grazia 24h reali, timer residuo. Mostra tensione/insolvenza/ristrutturazione, azione consulta piano rateale, nuovo credito bloccato quando previsto. Nessuna perdita immediata account, nessuna cancellazione automatica debito, nessun rating dinamico inventato. Non mostrare condizioni piano non determinate dal backend. I dati aziendali sono esempi dimostrativi indipendenti, non nuove regole. Non aggiungere funzioni, campi o valori non richiesti; ometti numeri non specificati invece di inventarli. Genera solo la schermata descritta.


### OE-091 — Assunzione manager e convenienza

Schermata: Assunzione manager e convenienza. Dialogo ruolo COO presso HQ, livello 3, salario €40.000/annata, bonus assunzione €10.000, contratto 8 annate. Confronto illustrativo base eleggibile €2 milioni, inefficienza 6% = €120.000, mitigazione 50% = €60.000, beneficio ricorrente netto €20.000 prima di bonus specifici e assunzione. Mostra ruolo unico e requisiti HQ/ufficio, nessuno sconto su materia prima o CAPEX. I dati aziendali sono esempi dimostrativi indipendenti, non nuove regole. Non aggiungere funzioni, campi o valori non richiesti; ometti numeri non specificati invece di inventarli. Genera solo la schermata descritta.


### OE-092 — Avvio ricerca e pagamento per annata

Schermata: Avvio ricerca e pagamento per annata. Dialogo ricerca livello 2: costo totale €20.000, durata 2 annate, €10.000/annata, centro ricerca compatibile e slot libero. Mostra calendario rate, stato pausa se fondi mancanti, effetti solo al completamento, eventuale retrofit da validare. Nessun finanziamento diretto della ricerca o beneficio anticipato. Non inventare area del centro. I dati aziendali sono esempi dimostrativi indipendenti, non nuove regole. Non aggiungere funzioni, campi o valori non richiesti; ometti numeri non specificati invece di inventarli. Genera solo la schermata descritta.


### OE-093 — Fondo consortile e donazione

Schermata: Fondo consortile e donazione. Vista consorzio Nocellara livello 4, lega Argento, 6/7 soci, XP 16.000/30.000 verso livello 5. Fondo €80.000 di cui €50.000 vincolato e €30.000 libero. Dialogo donazione €10.000 irreversibile, +100 XP, fondo €90.000 e libero €40.000 dopo conferma. Nessun prelievo, nessun debito/acquisto collettivo, una sola adesione per azienda. I dati aziendali sono esempi dimostrativi indipendenti, non nuove regole. Non aggiungere funzioni, campi o valori non richiesti; ometti numeri non specificati invece di inventarli. Genera solo la schermata descritta.


### OE-094 — Commessa consortile fallita

Schermata: Commessa consortile fallita. Schermata esito negativo: valore base €200.000, sconto 10% (€20.000), penale aggiuntiva 15% (€30.000), garanzia persa €50.000. Copertura insufficiente alla scadenza: nessuna spedizione, ricavo €0, XP €0, riserve merce liberate nei magazzini dei soci. Mostra storico affidabilità, nessuna ulteriore penale monetaria individuale o deposito consortile. I dati aziendali sono esempi dimostrativi indipendenti, non nuove regole. Non aggiungere funzioni, campi o valori non richiesti; ometti numeri non specificati invece di inventarli. Genera solo la schermata descritta.


### OE-095 — Calendario avanzato Premium

Schermata: Calendario avanzato Premium. Vista agenda 14 giorni reali con lavori autorizzati, finestre agricole, ordini e scadenze; evidenzia conflitti e fondi insufficienti. Mostra funzionalità pianificazione avanzata e analisi, Base conserva automazioni essenziali. Nessun bonus produzione, prezzo, XP, cultivar o capienza. Non autorizzare automaticamente acquisti o credito. I dati aziendali sono esempi dimostrativi indipendenti, non nuove regole. Non aggiungere funzioni, campi o valori non richiesti; ometti numeri non specificati invece di inventarli. Genera solo la schermata descritta.


### OE-096 — Rientro dalla modalità vacanza

Schermata: Rientro dalla modalità vacanza. Schermata riepilogo rientro: congelamento terminato, alimentari azzerati, packaging non utilizzato e materiali agricoli conservati; esempio perdita rimanenze al costo storico €12.000. Mostra debiti rinviati non cancellati, età e salute piante conservate, allineamento al calendario server senza recupero raccolti. Max 14 giorni consecutivi, budget 28 giorni su finestra mobile annuale. Nessun ricavo durante vacanza. I dati aziendali sono esempi dimostrativi indipendenti, non nuove regole. Non aggiungere funzioni, campi o valori non richiesti; ometti numeri non specificati invece di inventarli. Genera solo la schermata descritta.


### OE-097 — Mobile — irrigazione e trattamenti

Schermata: Mobile — irrigazione e trattamenti. Un solo schermo smartphone: scheda distretto, riserva idrica, impianto presente, politica irrigua e trattamento cumulativo con prodotti CO02 e CO04, dose kg/pianta, passaggi sequenziali e CTA preventivo. Mostra avviso finestra e risorse; niente irrigazione CT, niente applicazione simultanea sul medesimo appezzamento. I dati aziendali sono esempi dimostrativi indipendenti, non nuove regole. Non aggiungere funzioni, campi o valori non richiesti; ometti numeri non specificati invece di inventarli. Genera solo la schermata descritta.


### OE-098 — Mobile — produzione e saturazione

Schermata: Mobile — produzione e saturazione. Un solo schermo smartphone: coda FR/CR, stato macchine, progresso, spazio magazzino 120/124 tra occupato e riservato; job bloccato per output insufficiente. Mostra CTA dettagli e modifica quantità, nessun deposito fresco, nessuna manutenzione manuale obbligatoria. I dati aziendali sono esempi dimostrativi indipendenti, non nuove regole. Non aggiungere funzioni, campi o valori non richiesti; ometti numeri non specificati invece di inventarli. Genera solo la schermata descritta.


### OE-099 — Mobile — acquisto marketplace

Schermata: Mobile — acquisto marketplace. Un solo schermo smartphone: offerte merci ordinate prezzo crescente, selezione manuale singola offerta, quantità intera IBC, prezzo merce e trasporto separati, totale da preventivo. Nessun matching automatico o prezzo limite; non mostrare tariffa geografica inventata. I dati aziendali sono esempi dimostrativi indipendenti, non nuove regole. Non aggiungere funzioni, campi o valori non richiesti; ometti numeri non specificati invece di inventarli. Genera solo la schermata descritta.


### OE-100 — Mobile — commessa consortile e garanzia

Schermata: Mobile — commessa consortile e garanzia. Un solo schermo smartphone: consorzio Nocellara, livello 4, 6/7 soci, commessa base €200.000 con sconto 10%, garanzia €50.000 (sconto +15% penale). Stato conferimenti, CTA conferisci per membro, asta solo consiglieri. Nessuna consegna parziale, nessun acquisto collettivo. I dati aziendali sono esempi dimostrativi indipendenti, non nuove regole. Non aggiungere funzioni, campi o valori non richiesti; ometti numeri non specificati invece di inventarli. Genera solo la schermata descritta.


