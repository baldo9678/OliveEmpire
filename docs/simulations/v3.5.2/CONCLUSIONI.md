# Gate economico v3.5.2 — conclusioni per il proprietario (27/11/2026)

Dati: `report.md` (stessa cartella, rigenerabile con `pnpm sim:v352`), `farmer-options.md`, matrice in `docs/v3.5.2/MATRICE_GAP.md`.
Mondo di 1.000 imprese × 20 annate, 5 semi; ROE sul patrimonio iniziale E0 ≈ €654.000 (cassa 250k + dotazione in natura). Sul solo capitale in denaro di €250.000 i rendimenti sono circa 2,6 volte più alti. I parametri v3.5.2 **non sono ancora attivi** nel gioco: aspettano le decisioni elencate in fondo. Il modello è aggregato: non è il backtest con giocatori reali e non dichiara validato il bilanciamento.

Gli esempi numerici della specifica tornano tutti (T40, T41, T43, T47, T50, T53, T54, benchmark §10.4, conferimenti T29/T30).

## 1. Per strategia (scenario C = v3.5.2 completo, taglia S)

| Strategia | ROE 1ª annata | ROE medio 20 annate | Patrimonio a 20 annate | Note |
|---|---|---|---|---|
| Agricoltore, fresco | −0,5% (Nocellara 5,9%, Bella 9,4%) | 0,6% | ×1,1 | 20% del fresco invenduto: il pool di sistema compra il 15% del riferimento e non esiste molitura contoterzi |
| Agricoltore meccanizzato | −0,6% | −0,3% | ×0,9 | perde soldi in quasi tutte le cultivar |
| Frantoio, olio sfuso | 10,2% | 5,3% | ×2,8 | molto sensibile a resa olio e prezzi |
| Frantoio + imbottigliamento | 18,6% | 8,3% | ×4,9 | |
| Basi DO/SV a stock | 31,5% | 11,1% | ×7,9 | |
| Confezionatore (compra basi) | 8,6% | 7,1% | ×3,9 | |
| Integrato mensa Ho.Re.Ca. | 33,0% | 12,9% | ×10,7 | |
| Integrato mensa retail con marchio | 34,0% (p90 46%) | 15,4% | ×16,0 | unico con saldi scaduti (2,7% delle annate) |

Rispetto alle fasce di progetto §10.4 (prima annata ben gestita 25–40%, a regime 15–25%): la mensa trasformata sta in cima alla fascia della prima annata, il frantoio sotto, l'agricoltore fuori (sotto la gestione «debole»). A regime nessuna strategia arriva al 15–25% tranne il marchio: la crescita si ferma perché i rifornimenti dagli agricoltori NPC diventano scarsi (dall'annata 10 ognuno riceve un terzo di quello che chiede).

## 2. Per cultivar (C, ROE 1ª annata)

- **Mensa:** Bella di Cerignola 45–49% > Nocellara 35–45% > Kalamon 31–36% > Manzanilla 22–29%. La Bella vince grazie al coefficiente cultivar 1,10 e all'87% di calibri grandi.
- **Olio (frantoio + imbottigliamento):** Coratina 27% ≈ Nocellara 22% ≈ Kalamon 20% > Biancolilla 18% > Manzanilla 14% > Arbequina 13% > Chemlali 11% > Bella 6%.
- Con i prezzi v3.5.2 gli oli esteri valgono molto più di quanto avevi deciso il 27/11 (Arbequina 6,80 contro 4,70 €/L, Chemlali 6,00 contro 3,80, Kalamon 8,50 contro 5,30): il frantoio con l'Arbequina passa da 1,8% a 10,3% per il solo effetto prezzi.

## 3. Per dimensione (C, Nocellara)

Il rendimento scende con la dimensione: integrato Ho.Re.Ca. 39% (S) → 37% (M) → 28% (L); utile per ettaro 36k → 22k → 16k. Non c'è una strategia che vince perché più grande. Il freno è la rosa di agricoltori (limite massimo 16), insieme all'amministrazione progressiva e agli sconti volume. Il confezionatore M/L va in scoperto il primo anno (compra basi in contanti, senza credito commerciale).

## 4. Squilibri trovati

1. **Mensa trasformata dominante.** In ogni scenario (A, B con costi +50%, C, D) le tre strategie da mensa rendono 3 volte il frantoio e 30 volte l'agricoltore. Reggono anche a tutti gli stress (sempre ≥ 18% nella prima annata). La causa principale è il valore aggiunto: un ettaro trasformato in basi rende circa tre volte il ricavo dello stesso ettaro venduto fresco. Si aggiungono i fattori qualità dei prodotti finiti (1,20–1,35) e una domanda che non si satura (punto 3).
2. **Agricoltore puro non sostenibile.** Rende 0–6% (Nocellara/Bella) o è in perdita (oli e meccanizzato). Fra A e C perde 4,6 punti: curva qualità −2,4, costi colturali −0,8, raccolta −0,4. Il pool del sistema al 35% porta la media a 1,5%; la molitura contoterzi del fresco invenduto a 2,6% (Coratina 7,5%). Nessuna delle due basta da sola a raggiungere la fascia «poco attiva» 5–12%.
3. **Domanda finale.** Con `MARKET_SCALE = 10` la domanda di mensa e d'olio non si satura mai, nemmeno se tutte le 1.000 imprese fanno mensa: i prezzi restano al tetto +15%, e gli stress su prezzo e domanda della specifica non hanno effetto. Con i valori letterali della specifica (×1) succede il contrario: fresco al prezzo minimo (−55%) e mensa venduta al 17%, quindi prima annata 3–14% e perdite a regime. La domanda comincia a pesare fra ×4 e ×6: a ×4 nell'annata 10 si vende il 34% della mensa, a ×6 il 56%.
4. **Vantaggio della programmazione Premium.** Il decadimento §5.2 (0,03/h su entrambi gli assi) toglie il 16% di qualità in 6 ore. Con la programmazione Premium (attesa 1 h) la prima annata sale di 6–7 punti per basi e integrato e di 15 punti per il marchio (34% → 49%). È un vantaggio a pagamento, che la specifica vieta. Anche con 4 accessi al giorno si guadagnano 6 punti.
5. **Liquidità.** Il fido v3.5.1 (30% del fatturato) vale zero nella prima annata. Il fido v3.5.2 vale circa €52.000 grazie al 10% del patrimonio e copre il punto minimo di frantoio e integrato (−35/−58k), non quello del marchio (−171k): da qui i saldi scaduti. Gli interessi sono trascurabili (€0–4.000 in 20 annate) e non si vedono spirali di debito. Il fido v3.5.2 vale +2,5/+5,5 punti alle strategie con NPC, perché permette le convocazioni già nella prima annata.
6. **Rete NPC del catalogo insufficiente.** 24 agricoltori per regione e per mondo, cioè 144 per 1.000 attivi: i trasformatori perdono 5–11 punti. La simulazione usa 1.000 agricoltori per 1.000 attivi, e anche così la rete satura dopo 5–10 annate.
7. **Concentrazione:** il 10% più ricco ha il 36% del patrimonio (Gini 0,52). Dipende dalla strategia scelta, non dalla dimensione.

## 5. Decisioni che servono prima di attivare i listini

1. **Prezzo dell'olio per cultivar:** valori v3.5.2 (oli esteri 6–8,5 €/L) oppure la tua decisione del 27/11 (3,80–5,30 €/L)?
2. **Raccolta:** il modello v3.5.2 a giornate (800 kg per operatore a giornata = 1.600 kg/h reali, un supporto ogni due operatori, €340 al giorno per 2+1) sostituisce la tua regola «1.050 kg/h per abbacchiatore»?
3. **Fido:** la formula v3.5.2 (macchinari, immobili, fatturato medio, patrimonio, rating, 4–12% per annata) sostituisce il «30% del fatturato all'8%»?
4. **Domanda finale:** tengo ×10 sui riferimenti del fresco (necessario con 10 ha di dotazione) e porto la sola domanda finale a ×5 (proposta, fra i due estremi misurati)?
5. **Agricoltore:** aggiungo la molitura contoterzi (servizio a tariffa) e/o alzo il pool del sistema al 35%? Oppure accetti che il solo fresco sia la strategia «debole»?
6. **Decadimento e Premium:** per togliere il vantaggio a pagamento propongo che la crivellatura e la molitura dei lotti in arrivo si avviino da sole anche per gli utenti Base (un ordine permanente «lavora all'arrivo» autorizzato dal giocatore, senza capacità o costi privilegiati), oppure di dimezzare k a 0,015/h. Quale preferisci?
7. **Mensa dominante:** va bene così (la trasformazione deve rendere di più) o la riduciamo, per esempio portando il fattore qualità dei prodotti finiti da 1,35 a 1,20 per Q ≥ 93 e rivedendo il coefficiente della Bella?
8. **Rete NPC:** circa 1.000 agricoltori per 1.000 attivi (scalati con N_effective) al posto dei 24 per regione?
