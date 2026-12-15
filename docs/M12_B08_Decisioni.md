# M12-B08 — Decisioni residue (da sottoporre al progettista)

Data 2026-12-15. Balance 3.5.22.15. Nessuna di queste decisioni è applicata: il codice blocca le sole azioni dipendenti e ne mostra il motivo.

Quanto è già normato è attivo o consultabile:
- **Agenti.** Tabella `commercial.agents` (7 tipi: costo fisso per annata, commissione sul valore incassato, prospect per annata, conversione); verifica della capienza CRM; anteprima dei costi e dei prospect attesi (OE-027).
- **Fiere.** Tabella `commercial.fairs` (7 fiere: periodicità, intervallo di prospect, quattro stand), `stand_prospect_factor`, `stand_conversion_relative`; anteprima per fiera e stand (OE-082).
- **Conversione.** Conversione base × (`conversion_rep_floor` + reputazione/100), come le campagne.

Mancano soltanto le regole di flusso. Sono decisioni di gameplay o economiche, non parametri tecnici.

## N11-A — Agenti commerciali

| # | Decisione | Alternative | Raccomandazione |
|---|---|---|---|
| A1 | Clienti raggiunti da ogni tipo | (a) Locale, Regionale, Nazionale → HoReCa e distributori; Key Account GDO, Direttore grandi clienti → GDO e private label; Export e International Key Account → clienti esteri; (b) tutti i tipi su tutti i clienti B2B | **(a)**. Export e International restano bloccati finché mancano P0-09 e un mercato estero |
| A2 | Territorio | (a) distretti con sede attiva, finché P0-09 non è approvato; (b) già ora per regione o paese | **(a)**. L’ampiezza Locale → Nazionale conta solo dopo P0-09 |
| A3 | Cadenza dei prospect | (a) distribuiti uniformemente nell’annata (168 h), con estrazione deterministica; (b) tutti all’assunzione | **(a)**. Evita picchi e arbitraggi di assunzione e licenziamento |
| A4 | Addebito del costo fisso | (a) intero all’inizio di ogni annata di servizio, senza rimborso; (b) quota oraria | **(a)**. Nessun numero nuovo, nessuna micro-contabilità |
| A5 | Commissione | Sul valore **incassato** degli ordini dei clienti acquisiti dall’agente: (a) finché l’agente è in servizio; (b) per `lead_duration_annate` (2) | **(a)**. La commissione non si somma alla fee del canale (Master §10) |
| A6 | Durata e recesso | (a) contratto per annata, rinnovo automatico, recesso con effetto a fine annata; (b) recesso immediato senza rimborso | **(a)** |
| A7 | Capienza CRM | I prospect oltre la capienza libera non si generano e non si recuperano (nessuna coda) | Approvare. È coerente con DEC-261 (a) |

**Effetti.** Con A1–A7 approvate l’agente usa il percorso di acquisizione già in produzione nella sandbox (prospect → estrazione → cliente del CRM → occasioni d’ordine DEC-253). Non servono parametri nuovi.

## N11-F — Fiere

| # | Decisione | Alternative | Raccomandazione |
|---|---|---|---|
| F1 | Calendario | (a) ogni fiera si tiene nelle annate multiple della sua periodicità, in una finestra fissa dell’annata (es. ore 48–72); (b) date diverse per fiera | **(a)**, con una finestra per fiera da indicare |
| F2 | Sede e accesso | (a) fiera virtuale, aperta a tutte le aziende, i prospect arrivano dai distretti con sede dell’espositore; (b) sede fisica (richiede P0-09) | **(a)** finché P0-09 non è pubblicato |
| F3 | Clienti raggiunti | Regionale e Agroalimentare → HoReCa, distributori, grossisti; HoReCa → HoReCa; Private Label → PL; Salone EVO → HoReCa e GDO premium; Internazionale ed Expo globale → esteri (bloccati) | Approvare la tabella, o correggerla |
| F4 | Prospect per stand | `stand_prospect_factor` [1, 2, 4, 7] contro `prospect_range` [min, max]: (a) prospect = min + (max − min) × (fattore − 1)/6; (b) min × fattore, con tetto a max | **(a)**: resta nell’intervallo approvato e usa il fattore come peso relativo. Expo globale ha `prospect_range` nullo e resta bloccata |
| F5 | Concorrenza fra espositori | (a) prospect estratti dallo stesso bacino di clienti, senza duplicati: due espositori non ricevono lo stesso cliente nella stessa fiera; (b) bacini indipendenti | **(a)**. Il bacino finito è già la regola dei clienti (P0-15) |
| F6 | Conversione | base del canale × (1 + `stand_conversion_relative`) × fattore di reputazione | Approvare |

## T1 — Trasferimenti di sfuso e semilavorati fra sedi proprie

Oggi si trasferiscono solo i confezionati: N12, con la diagonale P0-09.

| Alternative | Effetto |
|---|---|
| (a) Contenitori a rendere **propri** (IBC e fusti del magazzino) con viaggio di andata e reso vuoto dalla destinazione, tariffa per pallet equivalente (IBC 1, fusti 4), pulizia già normata | Nessun parametro nuovo; usa le regole di reso esistenti |
| (b) Trasferimento senza contenitore (autobotte esternalizzata) | Richiede una tariffa nuova per litro |

Raccomandazione: **(a)**.

## E1 — Economia dei contratti GDO e private label (rilievo del collaudo)

Fonte: `scripts/m12/b08-economia-gdo.ts` → `docs/m12-b08/economia_gdo_pl.csv`, 912 combinazioni referenza × taglia per prezzo.

| Prezzo offerto | Esecuzione perfetta | Un ritardo > 24 h | Una consegna fallita | Due fallimenti (risoluzione) | Recesso dopo la prima |
|---|---|---|---|---|---|
| = GDO_ref | utile | utile | utile | **perdita** | **perdita** |
| 0,95 × GDO_ref | utile | utile per la GDO, **perdita** per la PL | **perdita** | **perdita** | **perdita** |
| 0,90 × GDO_ref | **perdita** | **perdita** | **perdita** | **perdita** | **perdita** |

Ai prezzi di riferimento il margine è sottile, perché GDO_ref ≈ floor = C_ref/(1 − commissione − margine obiettivo). Il punteggio di gara premia il prezzo minimo relativo (peso 0,40). Fra più aziende questo spinge le offerte sotto il costo di riferimento.

| Alternative | Effetto |
|---|---|
| (a) Nessun intervento: il rischio è parte del gioco | Contratti in perdita possibili |
| (b) Ammissibilità con prezzo minimo = floor (C_ref del canale) | Nessun parametro nuovo, usa il floor esistente |
| (c) Rivedere il peso del prezzo nel punteggio | Richiede nuovi numeri |

Raccomandazione: **(b)**. Non ho modificato il punteggio né l’ammissibilità.

## R1 — Mockup duplicati e marchi reali

Le scelte sono tue. Nessun file è stato rinominato né spostato.
- **OE-058 (affitto del complesso industriale):** due varianti; scegli quale tenere.
- **OE-024 (aste degli asset):** tre varianti; scegli quale tenere.
- Una variante di OE-024 riporta un marchio reale nel nome («John Deere»). Non va usata come riferimento: gli asset del gioco devono essere originali.

## Decisioni già prese in questa milestone (non riaprire)

- **CA:** valori del Balance confermati (Cerignola 3,95, Hojiblanca 2,78, Manzanilla 2,81 €/kg). Opzione I revocata. Nessuna vendita del semilavorato prima della sterilizzazione.
- **Reputazione senza qualità misurabile:** fattore escluso, pesi residui /0,75. Senza attività valutabile nessun effetto.
- **Penale di recesso:** chiave `commercial.gdo_withdrawal_penalty` = 0,10 (Balance 3.5.22.15).
