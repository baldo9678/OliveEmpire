# M12-B10 — Decisioni P1 ancora da ratificare (testo integrale)

Fonte: `docs/M12_A01_Registro_Decisioni.md`; classificazione in `docs/M12_B09_Registro_Decisioni_P1.md`. Ordine di priorità richiesto dal progettista. **Nessuna decisione è approvata o applicata con questo documento; nessun coefficiente è cambiato.** Ogni ratifica resta individuale.

## DEC-106 — Priorità 1 — modifica economica effettiva e conflitto documentale

### DEC-106 · M07 · classe D

- **Descrizione:** Fattore geografico: valore scelto dal giocatore tra quelli del registro, livelli da nominare (MIG-DISC-24) (registrata il 2026-12-02; fonte di dettaglio `docs/M07_S01_Decisioni.md`; stato nel registro: Interpretazione, da approvare; effetto: Reversibile, isolata nel codice M07).
- **Fonte normativa:** Balance `commercial.geo_factor` (livelli senza nome).
- **Comportamento attuale:** Il giocatore sceglie il fattore tra i valori del registro.
- **Alternativa:** Associare i livelli a locale/regionale/nazionale/….
- **Impatto economico:** CPC della campagna. **Impatto sul gameplay:** Scelta libera del costo.
- **Dipendenze:** MIG-DISC-24.
- **Raccomandazione:** Decisione del proprietario: nominare i cinque livelli (chiude anche MIG-DISC-24).

### Approfondimento richiesto (DEC-106)

- **Coefficienti** (`commercial.geo_factor`): 0,6 · 0,8 · 1 · 1,5 · 2.
- **Significato attuale**: nessuno. Né il Master né il Balance nominano i cinque livelli; il codice (`commercial.ts`, `campaignPreview`) accetta un indice 0–4 scelto liberamente dal giocatore e lo applica come moltiplicatore del CPC.
- **Formula completa** (Master §10): `CPC(x) = cpc0 × geo_factor × (1 + saturation_factor × x^exponent) / (1 + awareness_factor × A)`, con x quota del bacino già raggiunta; la spesa è l'integrale del CPC marginale in x, non il CPC marginale applicato a tutti i contatti; conversione = base del canale × (floor + reputazione/100) × idoneità × prezzo × fattori CM/CMO, con tetti.
- **Conseguenze sul gameplay**: il fattore non cambia il bacino raggiunto né la conversione; scegliere 0,6 riduce il costo di ogni contatto del 40% rispetto a 1 senza alcuna contropartita, quindi un giocatore razionale sceglie sempre 0,6 e i livelli 1,5 e 2 non hanno ragione d'essere. Il costo delle campagne Social e Search è oggi sottostimato fino al 40% rispetto al livello neutro.
- **Proposta da ratificare (non applicata)**: legare il fattore al bacino della campagna con la stessa gerarchia approvata per gli agenti in M12-B10 — distretto 0,6 · regione 0,8 · paese 1 · altri paesi 1,5 · più paesi 2 — e calcolare il bacino della campagna sui distretti corrispondenti con sede attiva. I valori non cambiano; cambia solo che il livello discende dal perimetro e non dalla scelta libera. Alternativa: mantenere la scelta libera ma con bacino proporzionale al livello.

## DEC-111 — Priorità 2 — modifica economica effettiva

### DEC-111 · M07 · classe C

- **Descrizione:** Impianto irriguo ceduto: costo fisico immutabile (base della manutenzione), ammortamento sul costo dell'acquirente e vita residua (registrata il 2026-12-02; fonte di dettaglio `docs/M07_S02_Decisioni.md`; stato nel registro: Interpretazione, da approvare; effetto: Reversibile, isolata nel codice M07).
- **Fonte normativa:** Master §11; §16.
- **Comportamento attuale:** Impianto irriguo ceduto: costo fisico immutabile per la manutenzione; ammortamento sul costo dell'acquirente e vita residua.
- **Alternativa:** Manutenzione sul costo dell'acquirente.
- **Impatto economico:** Manutenzione indipendente dal prezzo d'asta. **Impatto sul gameplay:** —.
- **Dipendenze:** —.
- **Raccomandazione:** Approvare: impedisce di abbassare la manutenzione comprando a poco.

## DEC-067 — Priorità 3 — modifica economica effettiva

### DEC-067 · M05 · classe C

- **Descrizione:** Scadenze mensa: sconto per mese iniziato oltre soglia, scadenza blocca l'uso, scarto contabile manuale una volta (registrata il 2026-12-01; fonte di dettaglio `docs/M05_Decisioni_Progettuali.md`; stato nel registro: Interpretazione, da approvare; effetto: Reversibile, isolata nel codice M05).
- **Fonte normativa:** Master §7 (shelf-life).
- **Comportamento attuale:** Sconto per mese oltre soglia, scadenza blocca l'uso, scarto contabile manuale una volta.
- **Alternativa:** Scarto automatico alla scadenza.
- **Impatto economico:** Svalutazione delle scorte. **Impatto sul gameplay:** Gestione delle scadenze.
- **Dipendenze:** —.
- **Raccomandazione:** Approvare.

## DEC-063 — Priorità 4 — parte non normata con effetto economico

### DEC-063 · M05 · classe C

- **Descrizione:** Sconto packaging per SKU sull'ordine (nodi del registro), mai cumulato; nessuno sconto per fusti e IBC (registrata il 2026-12-01; fonte di dettaglio `docs/M05_Decisioni_Progettuali.md`; stato nel registro: Interpretazione, da approvare; effetto: Reversibile, isolata nel codice M05).
- **Fonte normativa:** Master §9 (sconto pertinente non cumulato).
- **Comportamento attuale:** Sconto per SKU sull'ordine dai nodi del registro, mai cumulato; nessuno sconto per fusti e IBC.
- **Alternativa:** Sconto su fusti/IBC.
- **Impatto economico:** Sconti quantità. **Impatto sul gameplay:** Incentivo a ordini grandi.
- **Dipendenze:** —.
- **Raccomandazione:** Approvare.

## DEC-075 — Priorità 5 — conflitto documentale

### DEC-075 · M06 · classe C

- **Descrizione:** Fee merce a carico del venditore; trasporto a carico del compratore, capitalizzato nel lotto (registrata il 2026-12-01; fonte di dettaglio `docs/M06_Decisioni_Progettuali.md`; stato nel registro: Interpretazione, da approvare; effetto: Reversibile, isolata nel codice M06).
- **Fonte normativa:** Master §11 (commissione `p2p_fee_goods`; trasporto al compratore).
- **Comportamento attuale:** Fee merce al venditore (0%); trasporto al compratore capitalizzato.
- **Alternativa:** Fee all'acquirente come per gli asset.
- **Impatto economico:** Nessun effetto finché la fee merci è 0. **Impatto sul gameplay:** —.
- **Dipendenze:** —.
- **Raccomandazione:** Approvare; nota: per gli asset la fee è a carico dell'acquirente (3.5.22.7), per le merci il Master non indica il soggetto.

## DEC-104 — Da ratificare

### DEC-104 · M07 · classe D

- **Descrizione:** Referenza attivabile solo con prodotto reale libero; il catalogo non riserva né vende (registrata il 2026-12-02; fonte di dettaglio `docs/M07_S01_Decisioni.md`; stato nel registro: Interpretazione, da approvare; effetto: Reversibile, isolata nel codice M07).
- **Fonte normativa:** Master §10 (niente vendite di prodotto non catalogato).
- **Comportamento attuale:** Referenza attivabile solo con prodotto reale libero.
- **Alternativa:** —.
- **Impatto economico:** nessuno. **Impatto sul gameplay:** —.
- **Dipendenze:** —.
- **Raccomandazione:** Approvare (applicazione diretta).

## DEC-121 — Da ratificare

### DEC-121 · M07 · classe D

- **Descrizione:** Fabbisogno impegnato all'accettazione B2B (intero o blocco `CUSTOMER_NEED_EXHAUSTED`), lock sulla riga annuale (registrata il 2026-12-07; fonte di dettaglio `docs/M07_S03_Decisioni.md` §3; stato nel registro: Interpretazione, da approvare; effetto: Reversibile).
- **Fonte normativa:** Master §10.
- **Comportamento attuale:** Fabbisogno impegnato all'accettazione B2B, intero o rifiuto.
- **Alternativa:** Accettazione parziale.
- **Impatto economico:** nessuno. **Impatto sul gameplay:** Ordini B2B tutto o niente.
- **Dipendenze:** —.
- **Raccomandazione:** Approvare.

## DEC-126 — Da ratificare

### DEC-126 · M07 · classe D

- **Descrizione:** Un centro per sede; stock in ubicazione `retail_center` con capienza dal livello (registrata il 2026-12-07; fonte di dettaglio `docs/M07_S03_Decisioni.md` §3; stato nel registro: Interpretazione, da approvare; effetto: Reversibile).
- **Fonte normativa:** Master §10 (quarto edificio).
- **Comportamento attuale:** Un centro per sede; stock in `retail_center`.
- **Alternativa:** Più centri per sede.
- **Impatto economico:** nessuno. **Impatto sul gameplay:** Un punto vendita per sede.
- **Dipendenze:** —.
- **Raccomandazione:** Approvare.

## DEC-064 — Da ratificare

### DEC-064 · M05 · classe D

- **Descrizione:** Posti pallet per SKU (ceil), prenotazione del solo aumento all'ordine, occupazione alla consegna; fusti e IBC fuori dal magazzino (registrata il 2026-12-01; fonte di dettaglio `docs/M05_Decisioni_Progettuali.md`; stato nel registro: Interpretazione, da approvare; effetto: Reversibile, isolata nel codice M05).
- **Fonte normativa:** Master §7 (capienza).
- **Comportamento attuale:** Posti pallet per SKU (ceil), prenotazione all'ordine, occupazione alla consegna; fusti/IBC fuori magazzino.
- **Alternativa:** —.
- **Impatto economico:** nessuno. **Impatto sul gameplay:** Spazio di magazzino.
- **Dipendenze:** MIG-DISC-23.
- **Raccomandazione:** Approvare.

## DEC-072 — Da ratificare

### DEC-072 · M05 · classe D

- **Descrizione:** Confezionamento: una linea per famiglia con coda, confezioni intere, posti netti per lotto, contenitore svuotato = sporco (registrata il 2026-12-01; fonte di dettaglio `docs/M05_Decisioni_Progettuali.md`; stato nel registro: Interpretazione, da approvare; effetto: Reversibile, isolata nel codice M05).
- **Fonte normativa:** Master §6–§8 (industria, ricette, qualità).
- **Comportamento attuale:** Implementato: Una linea di confezionamento per famiglia con coda, confezioni intere, posti netti per lotto, contenitore svuotato = sporco.
- **Alternativa:** Linee parallele.
- **Impatto economico:** nessuno. **Impatto sul gameplay:** Throughput del confezionamento.
- **Dipendenze:** —.
- **Raccomandazione:** Approvare.

## DEC-076 — Da ratificare

### DEC-076 · M06 · classe D

- **Descrizione:** Un lotto per offerta, una offerta attiva per lotto, unità minima per tipo di merce, acquisto parziale per multipli (registrata il 2026-12-01; fonte di dettaglio `docs/M06_Decisioni_Progettuali.md`; stato nel registro: Interpretazione, da approvare; effetto: Reversibile, isolata nel codice M06).
- **Fonte normativa:** Master §11 (unità minima).
- **Comportamento attuale:** Un lotto per offerta, una offerta attiva per lotto, acquisto parziale per multipli dell'unità.
- **Alternativa:** Più offerte per lotto a prezzi diversi.
- **Impatto economico:** nessuno. **Impatto sul gameplay:** Struttura del listino.
- **Dipendenze:** —.
- **Raccomandazione:** Approvare.

## DEC-077 — Da ratificare

### DEC-077 · M06 · classe D

- **Descrizione:** Contenitore ceduto (proprietà e residuo al compratore) o a rendere (custodia presso la controparte, obbligo alla consegna) (registrata il 2026-12-01; fonte di dettaglio `docs/M06_Decisioni_Progettuali.md`; stato nel registro: Interpretazione, da approvare; effetto: Reversibile, isolata nel codice M06).
- **Fonte normativa:** Master §11, §7 (contenitori).
- **Comportamento attuale:** Contenitore ceduto o a rendere con obbligo di reso.
- **Alternativa:** Solo contenitore ceduto.
- **Impatto economico:** Costo del contenitore nel prezzo. **Impatto sul gameplay:** Gestione dei resi.
- **Dipendenze:** DEC-078.
- **Raccomandazione:** Approvare.

## DEC-099 — Da ratificare

### DEC-099 · M06 · classe D

- **Descrizione:** Vincoli dell'acquirente (limite sedi, livelli sbloccati) al rilancio e alla chiusura; HQ se assente (registrata il 2026-12-02; fonte di dettaglio `docs/M06_S02_S03_Decisioni.md`; stato nel registro: Interpretazione, da approvare; effetto: Reversibile, isolata nel codice M06).
- **Fonte normativa:** Master §11 (aste di asset).
- **Comportamento attuale:** Implementato: Vincoli dell'acquirente (limite sedi, livelli) verificati al rilancio e alla chiusura; HQ se assente.
- **Alternativa:** Verifica solo alla chiusura.
- **Impatto economico:** —. **Impatto sul gameplay:** Rilanci non ammessi se non idonei.
- **Dipendenze:** P0-09 per DEC-094.
- **Raccomandazione:** Approvare.

## DEC-100 — Da ratificare

### DEC-100 · M06 · classe D

- **Descrizione:** Il miglior offerente non rilancia su sé stesso (registrata il 2026-12-02; fonte di dettaglio `docs/M06_S02_S03_Decisioni.md`; stato nel registro: Interpretazione, da approvare; effetto: Reversibile, isolata nel codice M06).
- **Fonte normativa:** Master §11 (aste di asset).
- **Comportamento attuale:** Implementato: Il miglior offerente non rilancia su sé stesso.
- **Alternativa:** Rilancio consentito.
- **Impatto economico:** —. **Impatto sul gameplay:** Nessuna auto-asta.
- **Dipendenze:** P0-09 per DEC-094.
- **Raccomandazione:** Approvare.

## DEC-079 — Già normata in parte; regola provvisoria da ratificare

### DEC-079 · M06 · classe D

- **Descrizione:** Anti-wash provvisorio: bloccati auto-scambio e aziende con membri comuni (registrata il 2026-12-01; fonte di dettaglio `docs/M06_Decisioni_Progettuali.md`; stato nel registro: Interpretazione, da approvare; effetto: Reversibile, isolata nel codice M06).
- **Fonte normativa:** Master §11 (self-trade, circolari).
- **Comportamento attuale:** Bloccati auto-scambio e aziende con membri comuni.
- **Alternativa:** Soglie statistiche (P0-25).
- **Impatto economico:** nessuno. **Impatto sul gameplay:** Impedisce i trasferimenti di ricchezza più evidenti.
- **Dipendenze:** P0-25.
- **Raccomandazione:** Approvare come presidio minimo; resta aperto P0-25.
