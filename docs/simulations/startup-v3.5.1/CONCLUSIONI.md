# Conclusioni — simulazione della prima annata (catalogo 2.14.0)

Lettura dei risultati di `report.md` (generato, riproducibile con `pnpm sim:startup`). Questo file è scritto a mano e va aggiornato quando cambiano catalogo o modello.

## Cosa regge

- Gli esempi numerici della specifica (§6.4 fattura agricoltore e limiti di finanziamento, §10.3 olio da 1.000 kg, conferimento 30 t, crivellatura) coincidono al centesimo con i valori del catalogo.
- Da giocatore singolo ogni strategia chiude la prima annata in utile. In annata media il fresco rende circa €101k senza investimenti, le basi DO/SV a stock circa €160k e l'integrato HoReCa circa €192k. Il microfrantoio si ferma a circa €29k.
- Le capacità dello starter kit bastano: raccolta manuale con 12 addetti in 23 h su 38 h di finestra mensa, schiacciatrice e denocciolatrice S sotto le 50 h, banco manuale 117 h su 168.

## Cosa non regge (da decidere)

1. **Sovraofferta strutturale dello starter kit.** Ogni attivo riceve 10 ha di Nocellara, cioè 70 t, di cui 65 t idonee alla mensa. Il catalogo prevede invece 8 t di riferimento del fresco mensa per attivo, 6,1 t di domanda finale mensa e 2.800 L di olio. Se 1.000 attivi hanno lo stesso starter kit, il pool di sistema compra 1,2 t di mensa a testa e il prezzo va al minimo (0,45 × 2,25). In quel caso **tutte le strategie chiudono in perdita** già in prima annata. Con 10 attivi va bene solo perché N_effective ha un minimo di 100. Servono riferimenti e domanda ritarati (circa ×10), uno starter kit più piccolo oppure una domanda NPC più ampia: è una scelta di design.
2. **Prima annata molto generosa da giocatore singolo.** Con il solo fresco il ROI è del 40% sul capitale senza investire; con l'integrato è del 77%. L'uliveto in dotazione vale più del capitale circolante che serve.
3. **La cassa dell'integrato è al limite.** La cassa minima media è di €25k. Nel 9% delle annate (13% con i conferimenti NPC) va sotto zero prima degli incassi, soprattutto con raccolti abbondanti, per via di fusti, packaging e lavorazioni anticipati. Ci vuole l'avviso di deficit prospettico del §6.4/T36 prima di avviare trattamenti e ordini.
4. **Prezzo dell'olio.** Il catalogo ha EVO sfuso a 6,20 €/L, il §10.2 propone 7,80. Con Nocellara (resa 16%) il microfrantoio resta marginale anche a 7,80 (circa €44k). Va decisa la conversione del listino olio.
5. **Abbacchiatore e finestra mensa.** A 1.050 kg/h servono 66,7 h per 70 t contro 38,4 h di finestra: solo il 58% del raccolto resta raccoglibile da mensa. L'anteprima della raccolta dovrebbe dirlo prima di confermare.

## Limiti del modello

Aggregato e a una sola annata. Senza usura, interessi, deterioramento del fresco invenduto né tempi di incasso, e senza concorrenza NPC nella domanda finale. Non sostituisce il gate §10.3 (1.000 imprese × 20 annate), che resta da fare dopo le decisioni sopra.
