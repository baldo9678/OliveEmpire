# M12-B06 — Proposta anti-accaparramento delle riserve NPC (N3)

Stato: **proposta**, nessun criterio nuovo applicato. Applicata solo la correzione tecnica dei preventivi.

## 1. Regola vigente (P0-12 alpha, DEC-256)

`o0 = min(k × capacità compatibile, tetto libero del distretto)`, creata una volta per annata e azienda, sottratta subito al tetto condiviso (`alpha_npc_district_caps.allocated_kg`). Il prezzo segue la curva d'offerta sulla riserva individuale (`npcSupplyTotal`, sempre ≥ Pbase).

## 2. Vie di accaparramento analizzate

| Via | Prima di B06 | Dopo B06 | Rimedio proposto |
|---|---|---|---|
| Apertura dei preventivi | **Sì**: il preventivo creava la riserva e toglieva il tetto | **Chiusa** (correzione tecnica, test con 5 preventivi ripetuti) | — |
| Impianti inattivi | Sì: conta la capacità installata, anche ferma per liquidità o coda | Invariato | Capacità **attiva e non impegnata** nella finestra |
| Ampliamenti non utilizzati | Sì: più macchine → riserva più grande anche senza usarle | Invariato | Limite = capacità effettivamente lavorabile nella finestra residua |
| Aziende fittizie | Sì: ogni azienda con una macchina riceve una riserva | Invariato | Il tetto si consuma solo con acquisti pagati: un'azienda vuota non toglie nulla |
| Richieste concorrenti | Ordine di creazione delle riserve: la prima prende fino a k × capacità | Lock della riga del tetto: nessuna doppia assegnazione | Consumo atomico all'acquisto (stesso lock) |
| Prenotazioni abbandonate | Sì: la riserva non usata resta bloccata per l'annata | Invariato (una riserva nasce solo con un acquisto, ma il residuo resta) | Nessuna riserva persistente |

## 3. Sistema proposto

1. **Preventivo informativo.** Nessun effetto sul mercato (già in vigore).
2. **Limite individuale** per annata: `L_i = k × capacità compatibile attiva × ore lavorabili residue nella finestra` (fresco) o `× industrial_campaign_h` (sfuso, semilavorati). Ricalcolato a ogni acquisto; diminuisce con gli acquisti già fatti.
3. **Tetto condiviso consumato solo all'acquisto**, in modo atomico (lock della riga del tetto e della riga dell'azienda nella stessa transazione): `quantità ≤ min(L_i − acquistato_i, tetto − consumato_distretto)`.
4. **Nessuna riserva persistente**: niente residui bloccati; il tetto non acquistato resta disponibile a tutti.

## 4. Effetti sulla curva dei prezzi e sulla concorrenza

Oggi la curva si calcola sulla riserva individuale: chi compra tutta la propria riserva paga in media il doppio di Pbase (54.000 kg su 54.000: ×2,01), chi compra il 2% del tetto del distretto paga ×1,05.
Con il consumo all'acquisto ci sono due opzioni:

| Curva calcolata su | Primo acquirente 54 t (tetto 782 t) | Acquirente quando il tetto residuo è 300 t | Effetto |
|---|---:|---:|---|
| (a) Limite individuale `L_i` | dipende solo da L_i | invariato | Nessuna interazione di prezzo fra aziende; concorrenza solo sulle quantità |
| (b) Tetto residuo del distretto | ×1,05 | ×2,50 (guardia) | Chi arriva tardi paga di più: concorrenza reale, rischio di corsa all'acquisto a inizio finestra |

Consiglio: **(a)** per l'alpha (stessa curva di oggi, nessun effetto corsa), (b) da valutare nel collaudo multiplayer.

## 5. Decisioni richieste

1. Capacità «attiva» o «installata» nel limite individuale.
2. Abolizione della riserva persistente (consumo all'acquisto).
3. Curva su limite individuale (a) o tetto del distretto (b).
