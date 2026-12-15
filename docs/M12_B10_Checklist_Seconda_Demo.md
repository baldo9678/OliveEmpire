# M12-B10 — Checklist di playtesting per la seconda demo

Ambiente: sandbox con scenario predefinito `b10_v1` (Balance 3.5.22.16, orologio virtuale, mercato NPC sperimentale).

Ogni strategia indica i prerequisiti, le operazioni accessibili da verificare a mano e i blocchi noti. Questi ultimi non sono
difetti: sono regole non ancora normate o parametri in attesa.

**Esito da annotare per ogni riga:** ✔ funziona · ✖ errore (con schermata) · ? comportamento poco chiaro.

**Avvertenze generali**

- Usare **Avanza** a passi di ora o giorno.
- Dopo avanzamenti lunghi la sessione può scadere: nuovo accesso.
- La pagina Commesse B2B, con molti ordini, può impiegare fino a 1–2 minuti a caricarsi (vedi backlog UX-B10-01).

## 1. Agricoltore puro da olio

**Prerequisiti**

- Registrazione, azienda, scelta dello starter (distretto, cultivar, tecnologia).
- Terreno gratuito di 10 ha.

**Operazioni da verificare**

- [ ] Calendario dell'annata e finestre di raccolta visibili.
- [ ] Concimazione e trattamenti con preventivo.
- [ ] Irrigazione (clima sintetico della sandbox).
- [ ] Raccolta nella finestra da olio, con anteprima della classificazione.
- [ ] Lotti raggruppati per classe.
- [ ] Vendita delle olive fresche ai frantoi NPC: prezzo dalla riserva finita, tetto condiviso del distretto.
- [ ] Incasso e riconciliazione.
- [ ] XP e livello giocatore.

**Blocchi noti**

| Blocco | Motivo |
|---|---|
| Fitopatie non attive | DEC-035: i trattamenti non hanno effetto produttivo, è dichiarato |
| Conferimento a compratori fuori distretto | P0-09, matrice non approvata |
| Clima reale | P0-01 |

## 2. Agricoltore puro da mensa

**Prerequisiti:** come §1, con una cultivar a duplice attitudine (es. Nocellara: finestra mensa alle ore 96–134).

**Operazioni da verificare**

- [ ] Destinazione «mensa» nel dialogo di raccolta.
- [ ] Avviso se meno della metà del raccolto raggiunge il calibro.
- [ ] Nutrizione CO04 in accrescimento per il peso medio.
- [ ] Vendita delle olive da mensa fresche agli stabilimenti NPC.

**Blocchi noti:** come §1; scarto di cernita non spiegato (UX-06).

## 3. Frantoio indipendente

**Prerequisiti:** sede in affitto o in acquisto; linea di frangitura; serbatoi inox.

**Operazioni da verificare**

- [ ] Acquisto di olive fresche dagli NPC.
- [ ] Lavorazione in coda; olio in serbatoio con analisi e classe.
- [ ] Vendita dello sfuso agli NPC (bande Standard, Selezione e Premium) e del lampante NF.
- [ ] Inserzione P2P con contenitore ceduto o a rendere.
- [ ] Riempimento di IBC.
- [ ] Trasferimento T1 fra due sedi del distretto (scheda «Fusti e IBC»).

**Blocchi noti**

- Domanda d'olio legata al potenziale dei terreni dei giocatori (P0-12 multiplayer).
- Trasporto fuori distretto (P0-09).

## 4. Stabilimento mensa

**Prerequisiti:** sede, linee CF/DN/ST secondo il metodo, silos mensa.

**Operazioni da verificare**

- [ ] Acquisto di semilavorati NPC in fusti interi (DEC-256 B).
- [ ] Travaso in vasca compatibile.
- [ ] Trasformazione (denocciolatura, condimento).
- [ ] Vendita del trasformato agli NPC.
- [ ] Confezionamento e vendita B2B, come §6.
- [ ] Trasferimento di semilavorati in fusti fra sedi (T1).

**Blocchi noti**

- Scadenze mensa: sconto per mese e scarto manuale (DEC-067, da ratificare).
- Fuori distretto (P0-09).

## 5. Azienda integrata

**Prerequisiti:** §1 e §3 (o §4) nella stessa azienda.

**Operazioni da verificare**

- [ ] Conferimento interno alla propria sede.
- [ ] Filiera continua fino al confezionato.
- [ ] Valore e massa conservati nei passaggi.
- [ ] Riconciliazione contabile.

**Blocchi noti:** come §1–§4.

## 6. Confezionatore

**Prerequisiti:** sede con linea IM (olio) o CF (mensa), packaging acquistato, sfuso proprio o acquistato (NPC o P2P).

**Operazioni da verificare**

- [ ] Confezionamento e catalogo.
- [ ] Prezzo libero con avvisi di offerta speciale e sottocosto.
- [ ] Campagne lead HoReCa e GDO.
- [ ] Ordini HoReCa: accettazione, scadenze, penali, soddisfazione, reputazione a fine annata.
- [ ] Agenti: Locale, Regionale (regione amministrativa), Nazionale, Key Account GDO, Direttore.
- [ ] Commissione totale = max(canale, agente).
- [ ] Fiere: iscrizione, stand e prospect all'apertura.
- [ ] Gare GDO e PL con anteprima del rischio E1.
- [ ] Capacità commerciale: scorta + confezionabile da sfuso − impegni.
- [ ] Punteggio prezzo con tetto sul riferimento.
- [ ] Contratti, consegne a 42 h e recesso.

**Blocchi noti**

- Export e International Key Account: segmento clienti non normato.
- Fiere Internazionale ed Expo globale.
- Ordini dei distributori.
- Reputazione minima delle gare (60 per la fascia Locale): si raggiunge solo dopo un'annata di ordini valutati.

## 7. Distributore

**Prerequisiti:** sede con magazzino; nessuna linea obbligatoria.

**Operazioni da verificare**

- [ ] Acquisto di confezionati da altri giocatori (P2P), già verificato in M12-B06 (FC-0083).
- [ ] Partecipazione alle gare GDO e PL con la sola scorta: ammessa dalla capacità commerciale B10.
- [ ] Vendita HoReCa.
- [ ] Centro vendita.

**Blocchi noti**

- I distributori e grossisti NPC come **clienti** non ordinano: frequenza, quantità, WTP e prezzo del grossista non sono normati (proposta nel report §5).
- Il giocatore distributore non ha un canale dedicato.

## 8. Vendita diretta ed e-commerce

**Prerequisiti:** sede (anche in affitto) e centro vendita (costruzione in 12 ore reali).

**Operazioni da verificare**

- [ ] Trasferimento manuale di pallet al centro.
- [ ] Prezzo per SKU.
- [ ] Vendita passiva a tick.
- [ ] E-commerce sul bacino condiviso (70/30).
- [ ] Preparazione e commissione.
- [ ] Incasso al click.
- [ ] Ritorno dell'invenduto.

**Blocchi noti:** nessuno funzionale; UX-B08-01 (canali affiancati).

## 9. Controlli trasversali

- [ ] Riconciliazione contabile verde dopo ogni sessione (Finanza → Riconciliazione).
- [ ] Nessun duplicato dopo un riavvio dell'API.
- [ ] Mobile 390 px sulle schermate usate.
- [ ] Vacanza e fido (M11) se previsti dal test.
- [ ] Liquidazione: resta bloccata, da non esercitare.

## 10. Backlog UX da considerare (nessun restyling generalizzato)

### Prima demo (M12-B01)

| Codice | Problema | Stato |
|---|---|---|
| UX-04 | Frammentazione dei lotti di raccolta (fino a 48 lotti) | aperto |
| UX-05 | Vendita NPC lotto per lotto; manca la vendita massiva | parziale |
| UX-06 | Scarto di cernita non spiegato | aperto |
| UX-07 | Residuo raccoglibile dopo una raccolta «completata» | aperto |

### Consolidato B08 (`docs/M12_B08_Backlog_UX.md`)

| Codice | Problema | Stato |
|---|---|---|
| UX-B08-01 | Canali affiancati nel centro vendita | aperto |
| UX-B08-02 | Prezzi a 2 decimali negli input | aperto |
| UX-B08-07 | Illustrazioni, icone, logo e fotografie | aperto |
| UX-B08-08 | Mockup mancanti e varianti R1 | proprietario |
| UX-B08-09 | Calendario grafico delle consegne GDO | aperto |
| UX-B08-10 | Barra del limite individuale nel mercato | aperto |
| UX-B08-11 | Scheda GDO separata (tocca `Navigation.json`) | da decidere |

UX-B08-03, 04, 05 e 06 sono fatti.

### Nuovi da B09 e B10

| Codice | Problema |
|---|---|
| UX-B10-01 | Commesse B2B lenta da caricare con molti ordini (fino a 1–2 minuti dopo avanzamenti lunghi) |
| UX-B10-02 | Tabella CRM molto lunga sul mobile: aggregare per tipo e stato |
| UX-B10-03 | Sessione scaduta dopo avanzamenti lunghi: rinnovo automatico in sandbox |
| UX-B10-04 | Selettori dei form agenti e T1 resi elastici sul mobile (fatto in B09) |
| UX-B10-05 | Spareggio delle gare: a parità di punteggio e di istante decide l'id dell'offerta; da rendere visibile o da normare |
