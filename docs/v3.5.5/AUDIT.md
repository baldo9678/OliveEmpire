# v3.5.5 — audit del repository e piano di consegna (27/11/2026)

Specifica: `docs/v3.5.5/Olive_Empire_v3.5.5_Aggiornamento_Consolidato.md` (prevale sulle regole riscritte; il resto resta v3.5.3 consolidato > v3.5.2 > v3.5.1 > v3.0 > manuale v1.2).
Nessun reset: aziende, lotti, debiti e commesse accettate restano; le nuove regole valgono per i nuovi acquisti e lavori.

## 1. Stato del repository rispetto alla v3.5.5 (§0.1)

| Sistema v3.5.5 | Cosa c'è oggi nel repository | Lavoro | Milestone |
|---|---|---|---|
| 420 categorie fondiarie `LAND:{cultivar}:{T/I/S}:{età}:{taglia}` | Catalogo «standard» v3.0/v3.5.3 per regione: terreno nudo €7.500/ha × fattori, uliveto radicato a prezzo per pianta, età 1–100, solo tradizionale dal mercato | Catalogo versionato e seminato (fatto); acquisto per categoria, preventivo con scadenza, offerte da inventario fisico per distretto | D1 / D2 |
| Prezzo marginale `exp(0,06·n^2,5)` per categoria e azienda, onere 2% | Nessun contatore; prezzo uguale all'infinito | Motore puro e tabella `company_asset_counters` (fatti); integrazione con acquisto atomico | D1 / D2 |
| Rinnovo dell'impianto (T 4.500 · I 6.500 · S 12.000 €/ha × fattore, 2 h ogni 10 ha) | Estirpo + vivaio | Motore puro (fatto); servizio sull'uliveto | D1 / D2 |
| Niente vivaio, niente terra nuda | Vivaio e terra nuda acquistabili | Terra nuda ritirata dall'API e dall'interfaccia (fatto); il terreno nudo legacy si completa ancora | D1 |
| 60 linee complete `LINE:{famiglia}:{taglia}` | ~40 macchine singole assemblate in stabilimento, colli di bottiglia per componente | Catalogo versionato e seminato (fatto); acquisto, installazione, capacità batch/continue, scheduler, conversione assistita delle catene legacy | D1 / D3 |
| Premio industriale `exp(0,015·count^1,6)` su capacità equivalente di famiglia | Nessuno | Motore puro (fatto) | D1 / D3 |
| C/W, ripristino, usato (§6.6) | Fatti nel C4 (macchine) | Riuso sulle linee | D3 |
| Metodi DO, SV, GR, CA, SS; secondarie SC DN AF RI CO PT; ST obbligatoria per CA | DO, SV, schiacciate, denocciolate, paté, vasetti | Catalogo (fatto); ricette, vita commerciale per metodo, whitelist lato server | D1 / D3 |
| Listini fresco, olio, mensa per cultivar (§2, §8) | Prezzi v3.5.3 | Tabelle versionate (fatte); il §8 chiede di mantenere i prezzi operativi finché non si rifà il test industriale | D1 / D4 |
| 48 distretti, registro fisico unico, antitrust 20% terra e 30% approvvigionamento | 9 regioni con superficie finita (C2), hub e distanze per regione | Catalogo seminato (fatto); ledger per mondo, migrazione regioni → distretti, matrice 48×48, conferimento locale 0,005 €/kg in 5 min | D1 / D4 |
| NPC, crescita 0,3%/annata, prezzi elastici | Controller NPC dietro flag (C2), domanda per regione | Domanda 2,25 mld L e 900 kt, elasticità per segmento | D4 |
| Amministrazione progressiva e C-level | Assente | Motore puro (fatto, E07); contabilizzazione per annata | D1 / D4 |
| Credito, insolvenza oraria, vacanze, inattività, consorzi distrettuali | Banca NPC e rating (v3.5.3); nessun timer d'insolvenza, nessuna vacanza | — | D4 / D5 |
| Simulazione multiagente 260 annate | Simulazioni aggregate v3.5.3/v3.5.4 (storico) | — | D6 |

## 2. Migrazione dei beni esistenti (§16)

- **Uliveti**: restano con età, salute e storico; `land_category_id` NULL = bene legacy, nessun contatore. I nuovi acquisti registrano la categoria d'emissione, immutabile.
- **Terreno nudo legacy**: non confiscato; si completa (oggi con la messa a dimora storica, in D2 col servizio di rinnovo a prezzo v3.5.5) o si vende.
- **Macchine singole**: restano funzionanti e vendibili come usato (C4). In D3: raggruppamento delle sole catene complete realmente presenti in una linea legacy con portata, valore storico, usura e WIP effettivi; mai un decanter isolato trasformato in una linea gratuita. Conversione assistita con differenza di CAPEX prudenziale.
- **Contenitori, silos, celle, mezzi, edifici**: non sostituiti, restano attivi.
- **Contatori**: nascono vuoti; la dotazione iniziale e i beni anteriori alla v3.5.5 non li incrementano.

## 3. Roadmap

| | Contenuto | Test |
|---|---|---|
| **D1** | Audit; cataloghi versionati e deterministici (generati dalle tabelle del documento); migrazione additiva `0027`; seed per versione di bilanciamento; motore puro di prezzi marginali, rinnovo, curve, linee, amministrazione; terra nuda ritirata | A01, A02–A04 e A08 sul motore, I01, I05/I06 e I13 sul motore, E02 (seed), E07 |
| D2 | Mercato fondiario per categoria: offerte NPC da inventario fisico, preventivo con scadenza, acquisto atomico su contatore e riserva, multi-acquisto sequenziale, rinnovo, valore prudenziale e LTV senza premio, mercato secondario con premio individuale all'NPC | A02–A10 sul database |
| D3 | Linee: acquisto con premio di famiglia, installazione, capacità batch a compartimenti e continue, routing, metodi e secondarie, ST, packaging per formato, manutenzione C/W, conversione delle catene legacy, componenti singoli ritirati, tutorial | I01–I13 |
| D4 | Distretti e ledger, NPC, logistica distrettuale, antitrust, contratti, mercato elastico, amministrazione e C-level | E01–E09 |
| D5 | Vacanze, inattività, consorzi, antiabuso, eventi e promozioni fondiarie, Base/Premium | E10–E15 |
| D6 | Simulazione multiagente 260 annate riproducibile, calibrazione canali e industriale prima del freeze | — |

## 4. Scelte implementative D1 (I) e punti per il titolare

1. **Ordine dei ritiri.** Terra nuda e vivaio sono ritirati subito per i nuovi acquisti. I componenti industriali singoli restano acquistabili fino a D3, perché sono l'unico modo di trasformare finché le 60 linee non si possono comprare (`v355.retired.industrialComponentPurchase = false`).
2. **Intensivi e superintensivi.** Fino a D2 il catalogo radicato resta quello v3.5.3 (solo tradizionale): fra D1 e D2 non si possono acquistare nuovi impianti intensivi o superintensivi; tornano col mercato per categorie di D2, che li vende già radicati.
3. **Prezzi operativi.** Come chiede il §8, fresco, olio e mensa restano ai prezzi operativi correnti: le nuove tabelle sono caricate e versionate, l'attivazione avviene in D4 insieme al mercato elastico per non sommare due cambi di prezzo.
4. **Numeri del documento.** Le tabelle sono lette dal documento con uno script (`scripts/v355/gen-catalog.py`): nessun valore ricopiato a mano. Verificato che ogni totale del §4 sia €/ha × ettari, che i minimi d'impianto siano rispettati, che la domanda mensa faccia 900.000 t con le quote per metodo e che i distretti sommino ~4 milioni di ha con produttivo + riserva = totale.
5. **Codici delle categorie.** `LAND:nocellara:T:15:M` (cultivar in minuscolo come nel resto del codice, tecnologia con la lettera T/I/S del documento).
