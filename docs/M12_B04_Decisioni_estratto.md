# M12-B04 — Estratto esatto delle decisioni aperte da M12-B03

Testo copiato senza modifiche da `docs/M12_B03_Decisioni.md` (commit 0e49e49). Nessuna di queste decisioni è approvata; la classificazione e gli aggiornamenti di M12-B04 sono in `docs/M12_B04_Decisioni.md`.

## 2. DEC-244-Q — Qualità del semilavorato da mensa

- **Problema:** oggi il semilavorato è pagato a P_ref qualunque sia la sua Q.
- **Proposta (nessun moltiplicatore nuovo):** applicare `market.fresh_quality_nodes` (gli stessi del fresco da mensa, normalizzati a Q85) alla Q del semilavorato, **una sola volta**. Il pass-through Δinput usa la quotazione del fresco senza qualità, come per DEC-242, quindi non c'è doppio premio.
- **Esempio:** Nocellara GR intere, P_ref 3,8239 €/kg. Q95 → ×1,10 = 4,206 €/kg; Q85 → 3,824; Q70 → ×0,85 = 3,250.
- **Rischio:** la Q del semilavorato deriva dalla Q del fresco (`qSnapshot`) e dalla ritenzione del metodo. Con questa scelta le olive di alta qualità valgono di più anche dopo la trasformazione: è voluto e non si somma al premio del fresco, perché il fresco non viene rivenduto.
- **Alternativa:** nodi dedicati ai semilavorati (nuovo parametro).


## 3. DEC-247-NF — Lampante a operatori industriali non alimentari

- **Problema:** il lampante oggi si può solo scartare (DEC-248).
- **Proposta, non implementata:**
  - **acquirente:** raffinerie NPC solo per uso non alimentare, tracciato; il prodotto non può rientrare in nessun canale alimentare;
  - **prezzo:** ancora dello sfuso della cultivar × nodi di qualità dell'olio, con la Q bloccata al nodo minimo (Q50 → 0,30); nessun fattore di classe. Coratina: 5,2077 × 0,30 = **1,562 €/L**; Nocellara 2,884 €/L;
  - **quantità:** domanda finita, d0_NF = λ_NF × d0 dello sfuso del distretto, con **λ_NF = 0,02** (esempio: 0,02 × 2,9 milioni di L con λ = 0,25 ≈ 58.000 L/annata); segmento `industria` (ε 1,4), guardia 0,45;
  - **requisiti:** classe lampante certificata dall'analisi del lotto; unità minima un IBC (1.000 L) o un fusto; ritiro presso il venditore;
  - **limiti:** nessun riacquisto dall'NPC, nessuna miscelazione con EVO o vergine, nessun accesso a blend o confezionamento.
- **Rischio:** convenienza a produrre lampante di proposito. È limitato dal prezzo (30% dell'ancora contro 100–120% dell'EVO) e dalla domanda piccola.


## 4. DEC-248-NRV — Svalutazione al valore recuperabile

- **Tre grandezze distinte, una registrazione ciascuna:**
  1. **decadimento qualitativo** (Q del fresco −0,01/h, invecchiamento dell'olio): nessuna scrittura contabile; agisce sul prezzo alla vendita;
  2. **perdita economica non realizzata** (valore recuperabile < costo): svalutazione una tantum;
  3. **scarto definitivo** (merce non recuperabile, DEC-248 già in vigore): perdita al costo storico residuo, conto 5800.
- **Metodo proposto (costo o valore netto di realizzo, il minore):**
  - a ogni chiusura d'annata, per ogni lotto di fresco, sfuso, semilavorato o confezionato: NRV = prezzo di riferimento corrente alla Q attuale × quantità − costi per completare (lavorazione di riferimento, BOM e processo per i confezionati) − costi di vendita (commissione del canale);
  - se NRV < valore contabile: movimento `revalue` per la differenza, Dr 5810 «Svalutazione scorte» / Cr 1200;
  - ripristino consentito fino al costo originario se il valore recupera, mai oltre;
  - **nessuna doppia imputazione:** il costo del venduto successivo usa il valore svalutato; lo scarto definitivo di un lotto già svalutato registra solo il residuo.
- **Esempi:**
  - fresco proprio dell'integrata in M12-B02: 52.378 kg a Q56, valore contabile 6.518 €. NRV come fresco = 0,795 × 0,62 × 52.378 = 25.817 € > valore, quindi **nessuna svalutazione**;
  - 90 t di olive NPC a 0,98 €/kg (valore 88.200 €), non rivendibili come fresco. NRV come olio: 21.618 L × 5,2077 × f_Q(65) = 0,55 → 61.917 €, meno la molitura (0,14 × 90.000 = 12.600 €) = 49.317 €. Svalutazione di **38.883 €**.
- **Da decidere:** conto 5810 nuovo oppure 5800; cadenza (fine annata oppure a ogni tick di qualità); ripristino sì o no.


## 5. DEC-251 — Margine di riferimento al consumo (nuova)

- **Problema:** il Master definisce P_cons = C_ref/(1 − reference_margin − commissione), ma `reference_margin` esiste solo in `oil.blend.reference_margin`.
- **Implementato solo nell'alpha** come interpretazione sperimentale: per l'olio monocultivar si usa il margine del blend (diretta 0,4832; e-commerce 0,3911); mensa e patè restano bloccati. Disattivabile con `SANDBOX_CREF=false`.
- **Effetto osservato:**
  - Nocellara 1 L: C_ref 10,33 € → riferimento al consumo 19,98 €;
  - nella e2e 500 bottiglie vendute in circa 6 ore a 19,50 €;
  - con 25 centri nello stesso distretto ogni centro ha venduto le sue 600 bottiglie nell'annata: 15.000 L, circa il 7% del bacino dei privati (210.000 L).
  - **Margine lordo stimato per un centro L1 a pieno throughput:** 15.000 × (19,98 − 10,33) ≈ 145.000 €/annata, contro 15.000 € di investimento. È molto alto per una strategia che il Master §1 definisce ancillare.
- **Da decidere:**
  1. confermare `reference_margin` per l'olio monocultivar oppure definirne uno separato (più basso);
  2. definire il margine per mensa e patè;
  3. valutare se il throughput del centro L1 (25 pallet per annata) sia coerente.


## 7. DEC-253 — Ordini dai clienti acquisiti (B2B, HoReCa)

- **Problema:** il Master §10 definisce bacini, clienti, CPC e CPL, conversione, aggregazione, priorità, penalità e incassi, ma **non quando e quanto ordina un cliente acquisito**, né il WTP di base dell'olio monocultivar per HoReCa (i WTP del registro sono quelli dei segmenti del blend).
- **Proposta:**
  - un ordine per cliente e finestra di `b2b_aggregation_min_window_h`, quantità = quota del fabbisogno annuo residuo / finestre residue dell'annata;
  - accettazione del prezzo con la curva Pr(WTP ≥ prezzo) del Master, WTPmedian = riferimento del canale × `channel_WTP`.
- **Dipendenza:** anche con DEC-253 la **partenza** resta bloccata da P0-09.


## 8. DEC-254 — Base della domanda del fresco (opzionale)

- **Problema:** la domanda del fresco è m × potenziale dei giocatori, quindi un agricoltore solo vende l'84% della «sua» domanda e il prezzo scende al 72% del seed.
- **Opzione:** come per lo sfuso (DEC-246 B), domanda del fresco = λ_fresco × potenziale NPC del distretto.
- **Effetto:** l'agricoltore smette di essere l'unico offerente della propria domanda.
- **Alternativa:** m = 1,2 (raccomandato, §1). In 10 annate PO genera +19.800 € e PM perde 12.300 €, per il costo della raccolta manuale da mensa (36–40 mila €/annata).

