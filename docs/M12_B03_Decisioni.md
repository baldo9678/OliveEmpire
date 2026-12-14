# M12-B03 — Decisioni normative necessarie e proposte

Data 2026-12-14. Nessuna di queste decisioni è stata approvata o applicata al Balance o al Master. I valori sono calcolati sul Balance 3.5.22.14; dove c'è un'ipotesi lo dico.

## 1. Calibrazione P0-12 (raccomandazione, §4 del report)

| Parametro | Valore oggi (alpha) | Raccomandato | Motivo in una riga |
|---|---|---|---|
| k | 1,00 | **1,00** | Con 0,50 il frantoio compra in fondo alla curva d'offerta (utile da 83.000 a 31.000 €/annata); con 1,50 lo spread cresce senza vincoli |
| f | 0,10 | **0,10** | Quasi ininfluente: il tetto distrettuale (48,6 milioni di kg) non vincola nemmeno con 25 frantoi (40% allocato) |
| m | 1,00 | **1,20** | Unico parametro che cambia il segno per gli agricoltori: PO passa da +700 a +2.400 €/annata; in 10 annate +19.800 € di patrimonio |
| λ (sfuso) | 1,00 | **0,25** | Con 1,00 la domanda non vincola mai (25 frantoi ne usano il 5%); con 0,10 il prezzo crolla a 3,65 €/L già con 25 frantoi L1. Con 0,25 il vincolo morde fra 10 e 25 frantoi per distretto |
| λ_semi | 1,00 | **0,25** | Ininfluente nel campo esplorato (uno stabilimento L1 lavora 54 t); 0,25 per coerenza con λ |

Da decidere esplicitamente: **la densità di aziende per distretto attesa**. λ va scelto rispetto a quel numero: con 48 distretti e N giocatori, il vincolo dello sfuso deve mordere al numero di frantoi per distretto che vuoi considerare «affollato».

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

## 6. MIG-DISC-27 (residuo) — prep_ref B2B e Californiane

- **prep_ref** per GDO, HoReCa, distributore e private label non è definito. Il floor GDO è calcolato senza: in 126 referenze su 166 il floor supera già l'ancora storica, quindi il prezzo GDO è il floor.
  - **Proposta:** prep_ref B2B = quota per unità di `packaging.carton_eur` e `pallet_eur`, già nel BOM, quindi **zero aggiuntivo**; oppure un parametro nuovo € per pallet.
- **Californiane «intere»** (6 referenze): manca un P_ref per «CA intere». Il registro ha solo «WIP ossidato».
  - **Proposta:** P_ref = WIP ossidato + lavorazione ST di riferimento (0,24 €/kg). Da approvare.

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

## 9. Offerta NPC di sfuso e semilavorati (modello «confezionatore»)

- Il Master consente l'acquisto di semilavorati maturi in fusto o IBC anche fuori campagna, ma nell'alpha l'NPC offre solo olive fresche (P0-12 approvato per l'offerta di materie prime).
- Senza un'offerta NPC di sfuso, un confezionatore puro può comprare solo da altri giocatori, e il P2P di sfuso e confezionati richiede trasporto (P0-09) anche nello stesso distretto.
- **Decisione:** estendere P0-12 all'offerta di sfuso e semilavorati (riserva = k × capacità di confezionamento, entro un tetto distrettuale), oppure attendere P0-09.

## 10. Master §9–§10 — correzione testuale (pronta, non applicata)

La modifica del Master richiede la tua autorizzazione esplicita. In M12-B02 un controllo di sicurezza automatico ha bloccato la scrittura del file e non l'ho riprovata.

- **Testo attuale (§9, primo paragrafo):** «Il bacino commerciale privato è persistente e indipendente per azienda, non si sottrae pubblico agli altri giocatori.»
- **Testo proposto:** «Il bacino commerciale è unico per distretto e condiviso da tutte le aziende (§10, P0-15): clienti persistenti con fabbisogno annuo finito, nessuna duplicazione del pubblico fra aziende o canali.»
- **Nota di revisione da inserire dopo la Revisione 3.5.22.14:** «**Revisione documentale (data di approvazione, conflitto §9–§10).** Corregge in §9 la frase sul bacino commerciale privato, in contrasto con §10 e con P0-15 (revisione 3.5.22.9): il bacino è unico per distretto e condiviso da tutte le aziende, finito per annata, senza duplicazioni. Nessun coefficiente cambiato, Balance invariato (3.5.22.14); nessun'altra decisione cumulativa approvata. Testo precedente: “…”.»
- **Per autorizzarla:** scrivimi in un messaggio di applicare questa correzione al file `docs/Olive_Empire_Master_v3.5.22.md`.

## 11. P0-09 — Matrice delle distanze

Bloccano il ciclo commerciale: partenza e consegna di tutti gli ordini B2B, e-commerce, P2P di sfuso e confezionati, conferimenti fuori distretto. Restano attivi senza matrice: fresco nello stesso distretto, vendita diretta nel centro, vendite agli NPC con ritiro presso il venditore.
