# M12-B01 — Simulazione di tre annate nell'alpha (P0-12 sperimentale)

I dati vengono da `docs/M12_B01_Simulazione_Alpha.json`, generato da `tests/integration/m12-b01-sim-alpha.test.ts`.

> **Errata 2026-12-14.** Vedi `docs/M12_B01_Decisioni_DEC242_249.md` §0: (1) il Pbase dello sfuso (DEC-242) non è conforme al Master §9 (ancora `seed_bulk_Q90_eur_L`); (2) il «97% a olio» vale solo per la riproduzione non gestita a 2,6 g, non per la partita del proprietario (6,86 g); (3) DEC-245, 246 e 247 sono riformulate. **Le perdite di FRA e IND sono in gran parte dovute a (1) e non vanno lette come dato di bilanciamento.**

Condizioni: Balance 3.5.22.14, clima SINTETICO DI TEST, mercato NPC k = 1,0, f = 0,10, m = 1,0 (scenario base). Database isolato.

Sono **tre aziende, non 500**: le simulazioni massive restano escluse, come da vincolo.

| Strategia | Annata | Cassa iniziale → finale (€) | Ricavi (€) | Risultato (€) | Raccolto (kg) | Scambi NPC | Riconciliazione |
|---|---|---|---|---|---|---|---|
| AGR — agricola pura (IT-CORATINA-02) | 1 | 250.000 → 215.764 | 19.338 | −1.569 | 33.700 | vende 33.226 kg di fresco da olio a 0,582 €/kg | ok |
| | 2 | 215.764 → 217.836 | 20.742 | −262 | 34.616 | vende 34.186 kg a 0,607 €/kg | ok |
| | 3 | 217.836 → 220.215 | 21.053 | +46 | 34.242 | vende 33.871 kg a 0,622 €/kg | ok |
| FRA — agricola con frantoio (IT-CORATINA-03, FR in affitto + 4 inox) | 1 | 109.062 → 52.875 | 8.252 | −16.602 | 11.651 | vende 2.758 L di sfuso a 2,99 €/L | ok |
| | 2 | 52.875 → 35.468 | 17.941 | −20.369 | 33.357 | vende 7.902 L a 2,27 €/L | ok |
| | 3 | 35.468 → 19.047 | 19.202 | −19.390 | 35.068 | vende 8.319 L a 2,31 €/L | ok |
| IND — industriale senza produzione propria (IT-CORATINA-04) | 1 | 109.062 → 6.012 | 20.207 | −31.282 | 0 | compra 135 t di fresco a 0,85 €/kg; vende 9.600 L a 2,10 €/L | ok |
| | 2 | 6.012 → 415 | 0 | −13.157 | 0 | compra 5 t a 0,80 €/kg | ok |
| | 3 | 415 → 266 | 0 | −13.016 | 0 | nessuno scambio | ok |

## Lettura

- **L'olivicoltore puro arriva circa in pareggio dalla terza annata.** I prezzi crescono di poco perché la domanda condivisa del distretto è usata al 54% circa.
- **Il frantoio perde circa 20.000 € all'anno**, perché l'affitto e i costi della sede superano il margine sullo sfuso. Nella prima annata i trattamenti sono stati rifiutati per mancanza di materiali (`NO_STOCK`): è un errore della strategia simulata, non del motore.
- **L'industriale va in crisi di liquidità.** Compra più fresco di quanto riesca a molire e a vendere:
  - la domanda d'olio del suo distretto è dimensionata sui terreni dei giocatori;
  - l'olio non EVO non ha prezzo (`OIL_CLASS_NOT_PRICED`);
  - 90 t di fresco restano a valore contabile pieno per due annate.

  Sono la decisione DEC-246 e la criticità DEC-248 (`docs/M12_B01_Audit_Playtest.md` §7–8).
- In tutte le annate stato patrimoniale, flussi di cassa e riconciliazione inventario–contabilità sono in quadratura.

Questi numeri sono indicativi: dipendono dai parametri sperimentali approvati solo per l'alpha e non costituiscono un bilanciamento.
