# v3.5.5 — stato di implementazione (27/11/2026)

Audit e roadmap D1–D6: `docs/v3.5.5/AUDIT.md`. Configurazione `packages/balance/src/v355.ts` (`3.5.5-d1`), tabelle generate
`packages/balance/src/v355-data.ts`, motore puro `packages/simulation/src/v355.ts`. Catalogo di bilanciamento `2.23.0`, migrazione `0027`.

## D1 — audit, cataloghi, ritiro della terra nuda (completata)

| § | Regola | Stato | Test eseguiti |
|---|---|---|---|
| 2, 2.1, 2.2, 3 | 12 cultivar, 18 combinazioni, fasce storiche, costi colturali, fattori di rinnovo | Catalogo versionato | `v355-catalog` |
| 2.3 | Curve T/I/S, densità, piena produzione, rischio per età | Catalogo + motore (`yieldFraction`) | `v355-catalog` |
| 3–4 | 420 categorie `LAND:*` con €/ha e totali per taglia | Catalogo, seme in `land_categories` | A01 (`v355-catalog`, `v355-d1`) |
| 5 | `M = exp(0,06·n^2,5)`, onere 2%, multi-acquisto sequenziale, nessun plafond (Decimal) | Motore puro; tabella `company_asset_counters` vuota | A02, A03, A04 sul motore |
| 3 | Rinnovo €/ha × fattore, 2 h / 10 ha, età 1, nessun contatore | Motore puro | A08 (costo) sul motore |
| 6.1, 6.3, 6.5 | 60 linee, gerarchia di capacità, packaging per formato, premio a capacità equivalente | Catalogo, seme in `line_skus`, motore | I01, I05, I06, I13 sul motore |
| 7, 7.1, 7.2, 8, 8.1 | Metodi, whitelist, domanda 900 kt, listini olio e mensa | Catalogo (prezzi operativi invariati fino a D4, §8) | E02 (seme) |
| 9.1 | 48 distretti | Catalogo, seme in `districts` | `v355-catalog`, `v355-d1` |
| 11 | Amministrazione progressiva e C-level | Motore puro | E07 |
| 0.1 | Terra nuda non acquistabile (API 410 `RULE_RETIRED`, scheda rimossa); terreno nudo legacy completabile; vivaio solo come completamento legacy | Attivo | `v355-d1` |

Suite completa: 366 test verdi (43 file), typecheck e build web verdi; demo avviata su un database esistente: mondo aggiornato
dal catalogo 2.21.0 al 2.23.0 senza reset.

### Non ancora attivo (dichiarato)

- Acquisto per categoria fondiaria, contatori, rinnovo come servizio, valore prudenziale: D2 (A02–A10 sul database).
- Linee acquistabili, ritiro dei componenti singoli, nuovi metodi mensa: D3.
- Distretti come geografia del gioco, antitrust, prezzi v3.5.5 operativi, amministrazione contabilizzata: D4.
- Fra D1 e D2 non si comprano nuovi impianti intensivi o superintensivi.
