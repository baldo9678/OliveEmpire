# M05 — Preparazione (non avviato)

Data 2026-12-01 · Balance/Master 3.5.22.3 · branch `migration-v3.5.22`. Documento di sola ricognizione: nessun codice M05, nessun parametro introdotto. Valori letti dal Balance con script; le chiavi `null` sono pending dichiarati in `meta.pending_notes`.

## Parametri P0 aperti che condizionano M05
| P0 | Chiave | Stato nel Balance | Nota del Balance | Cosa blocca |
|---|---|---|---|---|
| P0-09 | `logistics.distance_matrix_km` | `null` (pending) | Matrice 48×48 fissa e validata assente; nessun costo di tratta inventato | Preventivi di trasporto, trasferimenti tra sedi e verso clienti, tempi di consegna, resi tra distretti |
| P0-18 | `packaging.tare_kg_by_format` | **chiuso 3.5.22.5** (tare approvate il 2026-12-01; prima: `null`) | Validazione di carico lordo e pesi in sospeso | Autorizzazione definitiva del confezionamento, peso lordo dei pallet e delle spedizioni |
| P0-19 | `packaging.container_cleaning_eur` | **chiuso 3.5.22.5** (PK04 5 €, PK08 15 € per ciclo; prima: `null`) | Prezzo di pulizia/reso non deciso | Costo del riuso di fusti e IBC propri e dei resi |
| P0-20 | `clock.empty_return_utc_hour` | **chiuso 3.5.22.5** (20, giovedì 20:00 UTC fisso; prima: `null`) | Ora esatta del giovedì sera da decidere | Reso automatico dei vuoti (giorno definito: `empty_return_weekday` = Thursday) |

Disponibili nel Balance e già usabili: `logistics.distance_bands_km` [50, 150, 300, 600, 1000, 1500, 2500, oltre], `logistics.eur_per_pallet` [15, 25, 40, 60, 85, 110, 150, 200], `logistics.real_minutes` [2, 5, 10, 30, 60, 120, 240, 360], `logistics.discount_nodes`, `logistics.drums_per_equiv_pallet` = 4, `logistics.ibc_per_equiv_pallet` = 1, `logistics.fresh_interdistrict_kg_equiv` = 480, `packaging.pallet_dimensions_m` = [1,2; 0,8], `packaging.container_reuse_reference_uses` = 10, `market.local_fresh_delivery_min` = 5. Senza la matrice delle distanze le fasce non sono applicabili a una tratta concreta.

## Formati di packaging e contenitori (`packaging.formats`)
Materiali: `packaging.carton_eur` = 0,20 €, `packaging.pallet_eur` = 5,00 €; sconti per quantità ordinata `packaging.discount_nodes` da 0% (1.000 pz) a 35% (500.000 pz). Tara e peso lordo: **non definiti** (P0-18).

| ID | Formato | Famiglia | Netto | Prezzo imballo | Unità/pallet | Unità/cartone | Cartoni/pallet | Velocità (`industry.pack_speed`) | Vuoti per posto pallet (`property.empty_pack_per_pallet`) |
|---|---|---|---|---|---|---|---|---|---|
| PK01 | Olive 500 g | mensa | 0,5 kg | 0,70 € | 960 | 12 | 80 | 0,5 | 1.200 |
| PK02 | Olive 1 kg | mensa | 1 kg | 0,95 € | 600 | 6 | 100 | 1 | 800 |
| PK03 | Secchiello 10 kg | mensa | 10 kg | 3,20 € | 60 | — | — | 6 | 600 |
| PK04 | Fusto 150 kg | mensa (contenitore autonomo) | 150 kg | 35,00 € | — | — | — | — (travaso diretto) | — (4 fusti = 1 pallet equivalente in logistica) |
| PK05 | Olio 500 ml | olio | 0,5 L | 0,35 € | 1.200 | 12 | 100 | 0,5 | 1.500 |
| PK06 | Olio 1 L | olio | 1 L | 0,55 € | 600 | 6 | 100 | 1 | 900 |
| PK07 | Latta 5 L | olio | 5 L | 2,50 € | 160 | 4 | 40 | 4 | 220 |
| PK08 | IBC 1000 L | olio (contenitore autonomo) | 1.000 L | 150,00 € | — | — | — | — (travaso diretto) | — (1 IBC = 1 pallet equivalente) |
| PK09 | Patè 180 g | patè | 0,18 kg | 0,50 € | 2.880 | 12 | 240 | 0,18 | 3.000 |
| PK10 | Patè 1 kg | patè | 1 kg | 0,95 € | 600 | 6 | 100 | 1 | 800 |

Cartoni vuoti: 1.000 per posto pallet; pallet vuoti: 15 per posto. Scadenze: `mensa.format_expiry_month` (DO secchiello 6, DO vasetto 12, SV secchiello 12, SV vasetto 24, schiacciate e condite non pastorizzate 6, condite/patè pastorizzati 18), `oil.pack_expiry_month` = 18. Contenitori PRFV, frigo e depositi freschi non esistono (Master §1, §7).

## Funzionalità industriali che M05 sbloccherà
- Acquisto del packaging (OE-068) con costo storico effettivo nella distinta pallet (OE-069 oggi mostra solo il prezzo base).
- Occupazione reale del magazzino da packaging e finiti: la primitiva di prenotazione dei posti (`reserveWarehousePlaces`, M04-S07) è pronta; oggi l'occupato è 0 dichiarato.
- Autorizzazione definitiva del confezionamento IM/CF (OE-022) — anche con la tara (P0-18).
- Pipeline Californiana CF→ST e prodotto finale PK01/PK02 (OE-065).
- Travaso in fusti PK04 e IBC PK08, depositi, resi e riuso (OE-067, OE-080) — anche con P0-19 e P0-20.
- Trasferimenti tra sedi e spedizioni (OE-079) — con la matrice delle distanze (P0-09).
- Scadenze, FEFO e declassamento dei lotti confezionati (OE-071).
- Uscita commerciale dello stock (M06/M07) che libera i posti pallet.

## Roadmap M05 (`docs/Development_Roadmap.md`)
- Master §§ 7, 8, 9, 10. Criteri di uscita: nessuna doppia disponibilità; WIP e transito non vendibili; conteggio fisico coerente; resi unici; distanza mancante blocca le quote dipendenti.
- **M05-S01:** OE-004 Magazzino; OE-068 Acquisto packaging e sconti volume; OE-071 Scadenze e declassamento lotti.
- **M05-S02:** OE-079 Spedizioni e merce in transito; OE-080 Reso contenitori vuoti.
- Migrazione (`docs/Migration_Roadmap.md`): riuso di `inventory.ts`, `shipments.ts` (arrivo idempotente); riscrittura packaging (MIG-025) e contenitori (MIG-027); rimozione dell'autocarro proprio (MIG-026); bloccati da P0-09, P0-18, P0-19, P0-20.
