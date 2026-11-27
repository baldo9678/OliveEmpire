# Conclusioni — simulazione della prima annata (catalogo 2.19.0)

Lettura dei risultati di `report.md` (generato, riproducibile con `pnpm sim:startup`). Scritto a mano: va aggiornato quando cambiano catalogo o modello.

## Decisioni del proprietario applicate (27/11/2026)

1. **Starter kit invariato, mercato ritarato (1B)**: `MARKET_SCALE = 10` su riferimenti del fresco (80.000 t mensa, 120.000 t olio per 1.000 attivi), domanda finale delle commesse (olio, mensa, patè) e acquisti dei grossisti NPC. L'offerta dei fornitori NPC non cambia.
2. **Rendimenti alti accettati**: il 40% per annata (settimana) da giocatore singolo va bene (riferimento: Sim Companies, 6–7% composto al giorno). Nessuna riduzione.
3. **Fido** al posto dell'avviso: 30% del fatturato, interessi 8% per annata sullo scoperto (B).
4. **Olio per cultivar**: Nocellara 9,50 €/L (unico olio premium), altre italiane 8,00, greche 5,30, spagnole/portoghesi 4,70, tunisine 3,80 (B).
5. **Squadre di abbacchiatori**: N × 1.050 kg/h; l'anteprima dice quanto resta fuori dalla finestra mensa.

## Esiti con il catalogo 2.19.0

- **Mondo simmetrico a 1.000 attivi**: tutte le strategie ora chiudono in utile. Il fresco rende circa €18k (7%), come obiettivo («leggero utile»); basi DO/SV circa €153k, integrato circa €96k, microfrantoio circa €61k, integrato con conferimenti circa €88k. Monte Carlo: probabilità di perdita 0% per tutte.
- **Giocatore singolo**: invariato per la mensa (fresco circa €101k, integrato circa €192k); il microfrantoio con Nocellara sale da €29k a €61k grazie al prezzo dell'olio per cultivar.
- **Cassa**: nel modello (senza fido) l'integrato va sotto zero nel 9% delle annate da singolo e nel 4–5% nel mondo simmetrico, fino a circa −€41k nel caso peggiore.

## Punti aperti

1. **Fido nella prima annata.** Il fido è il 30% del fatturato, ma il picco di cassa negativa dell'integrato arriva prima delle prime vendite: nella prima annata il fido può essere ancora zero proprio quando serve. Opzioni: un fido iniziale minimo (per esempio legato al valore della dotazione), oppure lasciarlo così (chi integra subito deve dosare gli investimenti). Serve una decisione.
2. **Mondi piccoli.** Con meno di 100 attivi N_effective resta a 100, quindi riferimenti e domanda per attivo sono ancora più alti: con 10 attivi il fresco rende il 114% per annata. È l'effetto del minimo di N_effective già nel catalogo, amplificato dalla nuova scala. Per la demo e l'avvio con pochi giocatori va valutato un minimo più basso o una scala che cresce con gli attivi.
3. **Costi dei trattamenti DO/SV**: il proprietario ritiene che le olive trattate costino molto perché trattarle costa molto; oggi la dolcificata costa €0,070/kg e la sivigliana €0,115/kg (B). Da rivedere insieme ai listini se si vogliono margini di trasformazione più stretti.

## Limiti del modello

Aggregato e a una sola annata. Non modella fido, usura, deterioramento del fresco invenduto, tempi di incasso né concorrenza NPC nella domanda finale. Non sostituisce il gate §10.3 (1.000 imprese × 20 annate).
