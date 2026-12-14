# M12-B06 — Diagnosi della qualità dei semilavorati da mensa (N2)

Fonti: Master §5 (raccolta e decadimento del fresco), §7 (campagna mensa, conservazione), DEC-244 e DEC-244-Q; Balance 3.5.22.14
(`cultivars.*.q_table`, `agriculture.harvest.*`, `agriculture.biology.table_*`, `mensa.methods`, `market.fresh_quality_nodes`, `market.fresh_reference_Q`).
Evidenze: `tests/integration/m12-b06.test.ts` (traccia nel motore, `docs/m12-b06/evidenze_integrazione.json`), `scripts/m12/n2-sensibilita.ts` (`docs/m12-b06/n2_sensibilita.csv`), simulazioni `docs/m12-b06/sim_ST_*_3.json`.
Riferimento Q85 e coefficienti di ritenzione **non modificati**.

## 1. Conclusione

La perdita di −11.044 €/annata non dipende dalla formula DEC-244-Q né dal riferimento Q85. Dipende dalla **gestione** simulata: lo stabilimento acquistava all'inizio della finestra e avviava la campagna solo a fine finestra, lasciando le olive crivellate in vasca fino a 37,5 h con il decadimento del fresco attivo (`exp(−0,01·h)`). Con la campagna avviata appena la vasca è piena, il semilavorato esce a Q84 e lo stabilimento guadagna circa +30.000 €/annata. Il riferimento Q85 è compatibile con le qualità ottenibili.

## 2. Qualità lungo la filiera (motore, Nocellara GR, olive NPC)

| Fase | Formula | Ottimizzato: Q iniziale → finale | Tempo | Inefficiente: Q iniziale → finale | Tempo |
|---|---|---|---:|---|---:|
| Acquisto NPC | Q = `fresh_reference_Q` | 85 | — | 85 | — |
| Attesa e crivellatura (CR) | Q·exp(−0,01·h·danno) | 85 → 84,15 | 1 h | 85 → 84,15 | 1 h |
| Attesa in vasca prima dell'avvio | stessa formula (Master §7: «decadimento attivo fino all'avvio») | — | 0 h | 84,15 → 58,42 | 36,5 h |
| Fermentazione/maturazione GR | istantanea all'avvio, nessuna perdita | 84,15 | 70 h | 58,42 | 70 h |
| Conservazione ordinaria | Q·0,94^(h/168) | — | 0 h | 58,42 → 54,91 | 168 h |
| Vendita NPC | P_ref × n(Q)/n(85) | 3,79 €/kg (fattore 0,99) | — | 2,29 €/kg (fattore 0,60) | — |

Il motore conferma le formule al centesimo (asserzioni del test: Q all'avvio = 85·exp(−0,01·attesa)).
Raccolta propria (non NPC): Q mensa = `q_table` (Nocellara 97) − penalità acqua (20·(1−ws)) − sanità (15·(1−h)) − metodo (`table_quality_penalty` 0/10/25/40); il decadimento usa il moltiplicatore di danno del metodo (1; 1,3; 1,75; 2).

## 3. Perdite inevitabili e perdite da gestione

| Perdita | Natura | Entità |
|---|---|---|
| Tempo di crivellatura (coda CR) | inevitabile, ridotta dalla capacità CR | 1–3 h → −1…−3 punti |
| Attesa in vasca prima dell'avvio | **gestione** | 0,8 punti/h circa: 12 h → −10, 36 h → −26 |
| Raccolta meccanica (solo raccolta propria) | scelta: −10/−25/−40 punti e decadimento più rapido | — |
| Maturazione del metodo | nessuna (Q fissata all'avvio) | 0 |
| Conservazione | inevitabile se si conserva; 0,90–0,95 per annata a seconda del metodo | −3…−8 punti per annata |

## 4. Metodi di trasformazione (Nocellara, olive NPC a Q85, vendita immediata)

| Metodo | Resa | Processo €/kg | P_ref €/kg | Costo €/kg semilavorato | Margine attesa 0 h | 4 h | 36 h | Attesa di pareggio |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| DO | 0,90 | 0,24 | 3,46 | 2,32 | 33% | 31% | 2,5% | 37,5 h |
| SV | 0,85 | 0,30 | 3,79 | 2,52 | 33% | 31% | 2,9% | 38 h |
| GR | 0,90 | 0,23 | 3,82 | 2,31 | 40% | 38% | 12% | 43,5 h |
| SS | 0,65 | 0,27 | 4,76 | 3,26 | 32% | 29% | 0,4% | 36,5 h |
| CA | — | — | — | — | Nocellara non ammessa; CA non vendibile prima di ST |

Costo al prezzo seed del fresco (1,846 €/kg); nella simulazione il prezzo medio con la curva d'offerta è 1,935 €/kg.

## 5. Scenari riprodotti nel motore (3 annate, `b05_v1`, solo ST, stessa regola)

| Politica | Annata 1 | Annata 2 | Annata 3 | Prezzo medio semilavorato |
|---|---:|---:|---:|---:|
| Campagna a fine finestra (B05B) | −14.586 € | −15.052 € | −15.362 € | 2,49 €/kg |
| Campagna appena la vasca è piena | −14.586 € | **+33.024 €** | **+29.042 €** | 3,61 €/kg |

L'annata 1 è identica per costruzione: i semilavorati maturano a cavallo dell'annata e si vendono nella successiva.
Il collo di bottiglia è la capienza delle vasche (una campagna per vasca per annata): utilizzo della CR 2%.

## 6. Qualità attesa secondo il Master e compatibilità di Q85

- Olive NPC (Q85), gestione corretta: Q all'avvio 82–84 → fattore 0,97–0,99.
- Raccolta propria manuale, ben irrigata e sana: Q 97 → fattore 1,10 (limite superiore dei nodi).
- Raccolta propria con scuotitore (−10): Q 87 → fattore 1,02.
Q85 si raggiunge solo con attesa nulla; con 1–3 h inevitabili il fattore è 0,97–0,99. **Q85 è compatibile.**

## 7. Alternative (nessuna applicata)

| Alternativa | Effetto | Valutazione |
|---|---|---|
| A. Nessuna modifica; guida in interfaccia sul decadimento in vasca (già mostrato) | Premia la gestione | **Consigliata** |
| B. Normalizzare DEC-244-Q alla Q d'uscita tipica (es. Q82) | +3,5% sul prezzo a parità di gestione | Non necessaria |
| C. Fermare il decadimento dopo la crivellatura (olive in salamoia) | Toglie la penalità di attesa | Regola nuova del Master §7: da deliberare solo se voluta |

## 8. Correzioni tecniche applicate (regole già vigenti)

1. Vendita NPC e realizzo NRV del semilavorato: Q = Q_istantanea × retention^(tempo dal trattamento/168) (Master §7), come già nel P2P e nel magazzino; prima usavano l'istantanea.
2. Il clock della conservazione parte dal trattamento originale (`treatedAt`) e non si azzera con la trasformazione secondaria.
3. Il preventivo d'acquisto del fresco mostra la perdita in punti di Q (prima: percentuale).
