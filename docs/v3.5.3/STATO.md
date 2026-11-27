# v3.5.3 — Addendum audit parte 1: stato di implementazione (27/11/2026)

Base: v3.5.2 + addendum v3.5.3 (prevalente). Catalogo `2.20.0`, configurazione v3.5.3 `3.5.3-b1` (`packages/balance/src/v353.ts`), migrazioni `0022`–`0023`, nessun reset.

## Regole e parametri

- **R** (decisioni del titolare): vincoli nel motore e nei servizi. Ogni scostamento è un errore del codice, non una taratura.
- **B** (baseline): tutti in `v353.ts`, versionati (`V353_CONFIG_VERSION`) ed entrano nell'hash del catalogo. Cambiarli non richiede codice e cambia la versione.

## Implementato e verificato

| § | Contenuto | Dove | Test |
|---|---|---|---|
| 2 R/B | Fresco k 0,010/h ordinario, 0,001/h cella, × moltiplicatore del metodo (manuale 1, abbacchiatore 1,30, scuotitore 1,75, scavallante 2) per lotto; lotti esistenti fotografati all'attivazione (qualità maturata col vecchio k), idempotente | catalogo, `inventory.ts`, `farmers.ts`, `seed.ts` | A05, A06 (motore e DB) |
| 2 R | Coda di molitura per tutti (anche Base): lotti già presenti e autorizzati, una linea un lotto, linee in parallelo, avvio automatico a linea libera anche offline, priorità manuale/FEFO/qualità, nessun acquisto o lotto implicito | `milling-queue.ts`, API `/facilities/:id/milling-queue`, pannello Stabilimento | A07, A33 (DB) |
| 5 R/B | Banca NPC: tetto aggregato per rating (AAA 70% … B 25%, CCC 0) sul patrimonio; fido accordato alla revisione annuale = minore fra formula di prodotto v3.5.2 × fattore rating e headroom; il fido accordato occupa il tetto per intero; tassi del circolante per rating; interessi semplici sul solo utilizzato, a debito (niente anatocismo); nessun rinnovo di un fido ancora in uso; nuovi finanziamenti bloccati oltre il tetto; rate ed estinzioni solo con cassa propria | `credit.ts`, `overdraft.ts`, `finance.ts`, pannello Credito | A12, A13, A17, A18 (motore e DB) |
| 6 R | Clienti: incasso alla partenza, GDO +72 h fisse; commesse già pubblicate invariate; nessun factoring | catalogo canali | A19, A20 (motore e DB) |
| 8 R/B | Chemlali solo legacy (lotti e uliveti leggibili, nessun impianto, vivaio, NPC, commessa nuovi; agricoltori NPC Chemlali fuori rete e reintegrati); Lecciana (T/I/S, olio, Q olio 96) al suo posto anche nella dotazione in Tunisia; compatibilità: mensa solo tradizionale, intensivo/superintensivo solo olio; superintensivo resa ×2; mercato solo terreno nudo e tradizionale; vivaio 3…58 €/pianta × cultivar; uliveto tradizionale adulto 30.000 €/ha (età 1–100, interpolato) | catalogo, `pricing.ts`, `operations.ts`, `farmers.ts`, Terreni/Uliveti | A24, A25, A26, A27 (motore e DB) |
| 8.2 | TIR, VAN 15%, payback e capitale minimo per le 14 combinazioni, tutte le età di vivaio e adulto T, 10/20/30 annate, tre scenari | `scripts/sim/v353-tir.ts` → `docs/simulations/v3.5.3/tir-report.md` | A34 |
| 10 R/B | Traguardi una tantum (fatturato, raccolta propria, olio molito, primo EVO Q90/Q95 su lotto ≥ 500 L, 10 annate in utile): premio D1000/A4900, imponibile, fuori dai ricavi operativi e dall'EBITDA, idempotente | `achievements.ts`, pannello Credito | A32 (DB) |

## Motore puro pronto, integrazione nel gioco da fare (staging)

Le funzioni sono in `packages/simulation/src/v353.ts`, coperte dai test A01–A34 in `tests/unit/v353-acceptance.test.ts`, ma non ancora collegate a database e interfaccia:

| § | Contenuto | Test sul motore | Cosa manca |
|---|---|---|---|
| 1 | Reti personali (agricoltori, clienti, commesse esclusivi), stabilizzatore NPC su 8.000 ha per 1.000 attivi con media mobile e tetto di correzione | A01, A02 | Sostituire la rete NPC condivisa per regione con reti personali persistenti; controller NPC nel ciclo d'annata (dietro feature flag) |
| 3 | Blend (Q ponderata, composizione per cultivar e annate, lineage anche per blend di blend), valore dalla composizione × curva Q | A08, A09 | Lavorazione «blend» e ottimizzatore Base; passare il prezzo dell'olio dall'origine (2.18.0) alla composizione per cultivar |
| 4 | Vita commerciale della mensa (sconto dal mese 13/15, fine vita 18/21, clock dall'inizio del trattamento) e ritenzione dell'olio per contenitore | A10, A11 | Data d'inizio trattamento sui lotti, sconto nelle commesse e sul secondario, ritenzione per tipo di silos |
| 5.1 | Strutturali finalizzati (LTV per bene, erogazione al venditore, acconto da cassa propria), penali di estinzione, rimborso parziale, vendita di bene vincolato | A14, A15, A16 | Prodotti di credito per bene, vincolo sul cespite, piano di rientro del fido scaduto (24 h + 4–12 annate) |
| 6–7 | Fiere (contatti deduplicati da bacino finito), CRM, online, agenti, controproposta persistente, offerte da domanda residua, fattibilità, gare con spareggio del server | A03, A04, A21, A22, A23 | Clienti persistenti, CRM e moduli di marketing (prima CRM, fiere, online, reputazione) |
| 9 | Condizione C e contatore W, effetti su capacità e costo, vita strutturale e malus Q del frantoio, manutenzione che ripristina C e non W, valore dell'usato, throughput con stadio condiviso | A28, A29, A30, A31 | Contatore W per macchina, migrazione della manutenzione attuale (usura 0,25/h, guasti) al modello C/W, mercato dell'usato, prenotazione degli stadi condivisi |

## Non anticipato (rinviato dall'addendum §12)

Logistica e conto terzi, BIO/DOP/IGP, sottoprodotti e lampante, endgame e acquisizioni, revisione finale Base/Premium, anti-collusione, formula di classificazione olearia, rating numerico definitivo, allineamento delle scadenze del circolante con la raccolta.

## Note per il titolare

- Il fido di una startup con la dotazione vale circa € 60.000 (BBB, patrimonio ≈ € 631.000 con 10 ha a 30.000 €/ha e magazzino); tetto aggregato ≈ € 315.000. Senza dotazione: € 20.000 su € 250.000 (A12).
- Le cultivar da mensa ora si piantano solo in tradizionale (prima anche intensivo): gli uliveti intensivi da mensa già esistenti restano, ma raccolgono solo per olio.
- Il gate economico v3.5.2 (`docs/simulations/v3.5.2/`) è stato eseguito col catalogo 2.19.0: va rifatto quando i listini definitivi saranno attivi.
- Strategia per gli uliveti Chemlali già posseduti da giocatori: restano produttivi come legacy finché non decidi la transizione (addendum §11).
