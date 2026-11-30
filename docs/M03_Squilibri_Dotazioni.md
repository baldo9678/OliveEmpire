# M03 — Squilibri tra le dotazioni iniziali (DEC-012, MIG-DISC-07)

Generato da `scripts/m03/starter-imbalance.ts` sul Balance 3.5.22.1. Sola lettura: nessun parametro approvato è stato modificato. Il potenziale è teorico (`potential_kg` del Master §3), non una previsione di raccolto (P0-01 aperto).

| Combinazione | Tipo | Età | Piante | Potenziale kg | % del potenziale maturo | Valore di riferimento € | € per kg potenziale |
|---|---|---:|---:|---:|---:|---:|---:|
| Picual I | SKU catalogo | 5 | 4000 | 70.688 | 65.0% | 210.000 | 2.97 |
| Hojiblanca I | SKU catalogo | 5 | 4000 | 70.688 | 65.0% | 210.000 | 2.97 |
| Leccino I | SKU catalogo | 5 | 4000 | 65.975 | 65.0% | 215.000 | 3.26 |
| Coratina I | SKU catalogo | 5 | 4000 | 61.263 | 65.0% | 215.000 | 3.51 |
| Koroneiki I | SKU catalogo | 5 | 4000 | 61.263 | 65.0% | 210.000 | 3.43 |
| Koroneiki S | concessione dal registro | 5 | 16.000 | 130.000 | 100.0% | n.d. | n.d. |
| Arbequina S | concessione dal registro | 5 | 16.000 | 120.000 | 100.0% | n.d. | n.d. |
| Manzanilla T | SKU catalogo | 15 | 1500 | 80.000 | 100.0% | 270.000 | 3.38 |
| Tsounati T | SKU catalogo | 15 | 1500 | 80.000 | 100.0% | 265.000 | 3.31 |
| Hojiblanca T | SKU catalogo | 15 | 1500 | 75.000 | 100.0% | 270.000 | 3.60 |
| Chalkidiki T | SKU catalogo | 15 | 1500 | 75.000 | 100.0% | 280.000 | 3.73 |
| Nocellara T | SKU catalogo | 15 | 1500 | 70.000 | 100.0% | 290.000 | 4.14 |
| Leccino T | SKU catalogo | 15 | 1500 | 70.000 | 100.0% | 265.000 | 3.79 |
| Coratina T | SKU catalogo | 15 | 1500 | 65.000 | 100.0% | 265.000 | 4.08 |
| Kalamon T | SKU catalogo | 15 | 1500 | 65.000 | 100.0% | 285.000 | 4.38 |
| Cerignola T | SKU catalogo | 15 | 1500 | 60.000 | 100.0% | 290.000 | 4.83 |

## Lettura
- Potenziale per tecnologia: T 60.000–80.000 kg; I 61.263–70.688 kg; S 120.000–130.000 kg. Massimo Koroneiki S (130.000 kg), minimo Cerignola T (60.000 kg): rapporto 2.2×.
- Maturità all'età di partenza: T a 15 anni 100.0%; I a 5 anni 65.0%–65.0% (cresce nelle annate successive); S a 5 anni 100.0%: la curva di età di S è già a regime a 5 anni.
- **Squilibrio principale**: le due concessioni S hanno un potenziale di 120.000–130.000 kg, circa 1.5–2.2× quello delle dotazioni T e 1.7–2.1× quello delle I, a parità di 10 ha e di liquidità. Il confronto è teorico (costi di coltivazione, densità 1600 piante/ha contro 150 per T, meccanizzazione e clima non sono modellati qui), ma da solo suggerisce un vantaggio iniziale netto per S.
- Tra le T il divario è contenuto (60.000–80.000 kg) e dipende dalla resa della cultivar; tra le I il potenziale varia con la cultivar (61.263–70.688 kg). Il valore di riferimento in € è quasi uniforme tra SKU T (265–290 mila €) e I (210–215 mila €): le T "costano" di più ma rendono meno kg di S.
- Le concessioni dal registro (Arbequina S, Koroneiki S) non hanno SKU di riferimento: valore di riferimento e prezzo per kg non sono calcolabili; il valore contabile resta 0 per tutte le concessioni (DEC-024 proposta).
- Liquidità iniziale invariata (250.000 €) per tutti: la differenza di dotazione è tutta nel capitale agronomico, non nella cassa.

_Nessuna correzione proposta in questo documento: eventuali riequilibri (età, superficie, valore) restano decisioni del proprietario._
