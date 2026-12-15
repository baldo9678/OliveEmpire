# M12-B08 — Audit preparatorio alla M13 (lancio pubblico)

Data 2026-12-15, Balance 3.5.22.15. Sola verifica: nessuna regola cambiata. La roadmap non definisce ancora la M13. Qui la intendo come **preparazione al lancio pubblico**, perché il gate di lancio è l'unico criterio d'uscita oltre la M12.

## 1. Gate di lancio (`Development_Roadmap.md`, 26 punti) contro il Balance attuale

La lista della roadmap è ferma alla 3.5.22: **19 punti su 26 sono chiusi** dalle release 3.5.22.1–3.5.22.14. Restano aperti 8 parametri sospesi nel Balance:

| Parametro | Stato |
|---|---|
| `agriculture.climate.historical_daily_data` | aperto |
| `agriculture.irrigation.installation_h` | chiuso |
| `industry.pack_process_time_share` | chiuso |
| `industry.transfer_process_eur` | chiuso |
| `industry.silo.underground_preparation_eur_m2` | chiuso |
| `industry.wear.upgrade_wear_recovery` | chiuso |
| `industry.wear.revision_cost` | chiuso |
| `industry.wear.replacement_install_h` | chiuso |
| `logistics.distance_matrix_km` | aperto |
| `research.center_area_m2` | chiuso |
| `research.retrofit_prices` | aperto |
| `market.npc_offer_seed_required` | aperto |
| `market.supplier_credit_cap` | chiuso |
| `market.supplier_minimum_by_sku` | aperto |
| `commercial.customer_size_distribution` | chiuso |
| `commercial.b2b_aggregation_min_window_h` | chiuso |
| `commercial.retail.rental_site_permission` | chiuso |
| `packaging.tare_kg_by_format` | chiuso |
| `packaging.container_cleaning_eur` | chiuso |
| `clock.empty_return_utc_hour` | chiuso |
| `finance.rating_function_normalization` | chiuso |
| `market.contract_quote_expiry_h` | aperto |
| `industry.wear.revision_life_recovery` | chiuso |
| `consortium.contract_deadline_rules` | chiuso |
| `progression.p2p_anti_wash` | aperto |
| `agriculture.cumulative_scheduler` | chiuso |
| `research.retrofit_prices.other_areas` | aperto (nuovo dopo il ROADMAP) |
| `account.inactive_liquidation_rules` | aperto (nuovo dopo il ROADMAP) |

Lettura:
- `research.retrofit_prices`: aperto solo per le aree diverse da IN (`other_areas`).
- `account.inactive_liquidation_rules`: resta bloccato per scelta del proprietario.

## 2. Blocchi per area funzionale

| Area | Blocco | Cosa serve |
|---|---|---|
| Clima reale | P0-01 `historical_daily_data` | Serie osservate o di rianalisi validate. Il clima sintetico è ammesso solo nei test |
| Logistica fra distretti | P0-09 | Matrice calcolata fuori dalla VPS (workflow `.github/workflows/p0-09-matrice.yml`), validata e approvata, poi Balance 3.5.22.16 |
| Mercato NPC multiplayer | P0-12 `npc_offer_seed_required` | Calibrazione D0/O per il mondo condiviso. Oggi solo la sandbox `b07_v1` |
| Agenti e fiere | N11-A, N11-F | Regole di flusso (`docs/M12_B08_Decisioni.md`) |
| Trasferimenti di sfuso | T1 | Regola dei contenitori propri |
| Fornitori | `supplier_minimum_by_sku`, `contract_quote_expiry_h` | Minimi per SKU, validità dei preventivi |
| Progressione P2P | `p2p_anti_wash` | Soglia antiabuso |
| Ricerca | `retrofit_prices.other_areas` | Prezzi di attivazione AG, BI, PR, LG, CM, EN |
| Liquidazione | `inactive_liquidation_rules` | Decisioni L-1…L-13, **bloccata** |
| Decisioni pregresse | 167 aperte | Classificate in `docs/M12_B08_Classificazione_Decisioni.csv`, nessuna approvata |

## 3. Test obbligatori del Master §18

| Requisito | Stato |
|---|---|
| Ledger e conservazione di stock, massa e acqua; nessuna duplicazione di WIP, trasporto o riserve | Coperto dalla suite (riconciliazioni in ogni test di integrazione); conservazione della domanda fra aziende in `m12-b08-multiplayer` |
| Asset, aste, fine vita, magazzino condiviso, CA, blend | Coperto (M04–M06, M12-B06) |
| P2P concorrente, B2B con priorità e partenza automatica, consorzi integrali | Coperto, ma le partenze fuori distretto sono bloccate da P0-09 |
| Credito, fido, default, XP, vacanza | Coperto (M08–M11); eliminazione degli inattivi bloccata |
| Versionamento del Balance: snapshot per mondo, release archiviate immutabili | Coperto (`m00-balance-version`, 3.5.22 → 3.5.22.15) |
| **Test integrato su 260 annate con le strategie del Master** | **Non eseguito.** Esiste la simulazione a 5 annate (M03). È il requisito principale della M13 |
| Test multiplayer | Iniziato: concorrenza commerciale nello stesso distretto (`m12-b08-multiplayer`, 4 test). Mancano carico, concorrenza su molte aziende e durata |

## 4. Interfaccia e asset

- Mockup caricati: 27 file in `references/ux_import`, senza codici OE. Mappatura per titolo in `docs/m12-b08/mockup_mappatura.csv`: 24 schermate coperte, **76 mancanti** (`docs/m12-b08/mockup_mancanti.txt`), varianti duplicate per OE-024 e OE-058.
- Audit visivo: ho confrontato il solo OE-029 con la schermata implementata. L'ordine dei contenuti è coerente: canali fisico ed e-commerce, stock condiviso, incassi da riscuotere. Le illustrazioni e la scheda «Canali di vendita» in colonna laterale non sono implementate (backlog UX). Le altre schermate restano `non_auditata`.
- Asset mancanti: logo approvato, fotografie (login, dashboard), illustrazioni di centro vendita e stabilimenti, icone di prodotto per SKU.

## 5. Proposta di perimetro M13

1. Simulazione integrata su 260 annate con le strategie del Master, fuori dalla VPS. Misura della redditività, senza imporre parità.
2. Chiusura dei parametri sospesi in ordine di impatto: P0-09, poi P0-12 multiplayer, poi P0-01 clima.
3. Delibere N11-A, N11-F, T1, E1 e attuazione.
4. Audit visivo per gruppi di schermate, dopo il caricamento dei 76 mockup mancanti.
5. Test di carico multiplayer e procedure operative per il lancio: backup, migrazioni, rollback.
