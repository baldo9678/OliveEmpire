# v3.5.2 — matrice vecchio → nuovo rispetto al repository (catalogo 2.19.0, 27/11/2026)

Legenda stato: **OK** già conforme · **PARZ** presente ma da adeguare · **NO** da realizzare · **DEC** serve una decisione del proprietario prima di procedere.
Milestone secondo §13. Nessuna riga richiede reset: tutte le migrazioni sono additive (stile `0015`–`0021`).

## Parametri economici (gate §10.4 — attivazione solo dopo la decisione sulle simulazioni)

| § | v3.5.2 | Repository oggi | Stato | Azione / milestone |
|---|---|---|---|---|
| 6.5 | Fresco per cultivar e destinazione (Nocellara 2,25/1,30 … Chemlali —/0,85) | Due categorie uniche: mensa 2,25, olio 1,30 per tutte le cultivar | NO | Listino `CultivarDestinationQuote`, prezzo ufficiale per cultivar con esponenti comune/specifico, clamp unico. M22a |
| 6.5 | Curva qualità F(Q) a nodi, Q mensa per mensa, Q olio per olio, fattura sulla qualità accettata | Qualità decide solo l'idoneità (v3.5.1) | NO | `QualityPriceCurve` versionata congelata al booking (T47–T49). M22a |
| 6.5 / 10.2 | EVO mono sfuso per cultivar (Nocellara 10,50, Biancolilla 8,75, Coratina 9,00, Kalamon 8,50, Manzanilla 7,50, Bella 7,00, Arbequina 6,80, Chemlali 6,00) | Decisione 2.18.0: per origine (Nocellara 9,50, italiane 8,00, greche 5,30, iberiche 4,70, tunisine 3,80), premium solo Nocellara | **DEC** | La specifica contraddice la decisione del 27/11 sugli oli esteri (molto più cari in v3.5.2). Scegliere prima di toccare `OIL_ORIGINS` |
| 6.5 / 9.4 / 10.2 | Riferimenti 8.000/12.000 t e domanda 6.100 t mensa, 6,5 M L olio per 1.000 attivi | `MARKET_SCALE = 10` (decisione 2.19.0) su riferimenti, domanda e grossisti; domanda olio 2,8 M L × 10 | **DEC** | La specifica non conosce lo starter kit 10 ha: ×1 manda in perdita quasi tutti (§4 del report). Calibrare la domanda finale separatamente (report §5bis) |
| 4.4 | Servizi €/ha (potatura 350/700/1100/1800, concimazione 150/65/120, fitosanità 130/70/110, trinciatura 160, acqua 0,25 €/m³) e SKU fisici (CO01–CO04, FT01–FT03) | Concimazione 70–90 €/ha + concime 0,45–1,40 €/kg; trattamento 65–75 + fitofarmaco 15–22; trinciatura 90; acqua 0,15 | PARZ | Nuove tariffe e prezzi SKU in `applicationModes`, `fertilizers`, `treatments`; FT02 mosca 28 €, FT03 BIO 35 €. M22a |
| 5.2 | Raccolta a giornate (8 h = 30 min reali), produttività per carico/albero, congestione, €90/100/90 al giorno, noleggio €25 / proprio €8, scuotitore €750/ha 2 ha/giornata, scavallante €850/ha 6 ha/giornata | Manuale 250 kg/h di gioco per addetto e 0,22 €/kg; abbacchiatore 1.050 kg/h (decisione 2.17.0) + €45 fissi; meccanica 0,08 €/kg | **DEC** + NO | La specifica supera la decisione «1.050 kg/h per abbacchiatore» (ora 800 kg/op./giornata = 1.600 kg/ora reale, con supporti 1 ogni 2). Confermare, poi `HarvestPlan/HarvestCrew/HarvestDayCharge/HarvestTranche` (T39–T46). M22a |
| 5.2 | Penalità mensa 0/−10/−25/−40, nessuna sull'olio; decadimento su entrambi gli assi con moltiplicatore 1/1,30/1,75/2 per tranche | Penalità mensa uguali (OK); decadimento senza moltiplicatore di metodo, per lotto | PARZ | Moltiplicatore nel decadimento, timestamp per tranche (T45–T46). M22a |
| 5.1 / 5.2 | Cassetta agricola 25 kg distinta dal cassone 240 kg | Solo cassoni 240 kg | NO | Unità logistica, nessuno SKU di consumo (T39). M22a |
| 8.2 | Costi industriali: crivellatura 0,05, lavaggio 0,06, DO 0,24, SV 0,32, schiacciatura 0,10, denocciolatura 0,18, condimento 0,18, patè 0,28 €/kg | 0,025 (×taglia), 0,03, 0,070, 0,115, 0,040, 0,080, 0,080, 0,120 | NO | Ritaratura `processes` (×2–3). Nuova versione di ricetta per i soli ordini nuovi (§12.1). M22b |
| 10.1 | Frantoio: lavaggio 0,05 + molitura 0,17 €/kg, filtrazione 0,06 €/L | 0,130 €/kg molitura+lavaggio, filtro 0,04 €/L | NO | M22b |
| 8.5 | Servizi: imbottigliamento/vasetti 0,12/u, pastorizzazione 0,05, secchiello 0,60, fusto 2,50, IBC 8, cartone 0,20, pallet 5, banco €28/h | Banco €20/h, secchiello 0,35, fusto 1,50, IBC 5, vaschette contoterzi 0,20, cartone 0,12 | NO | M22b |
| 9.1–9.2 | Listini mensa per canale, classi 1,25/1,00/0,80, coefficienti calibro a stock, qualità 0,80–1,35 | Già nel catalogo (v3.5.1 identico) | OK | — |
| 10.2 | Coefficienti cultivar sulla mensa (Nocellara 1,00, Bella 1,10, Kalamon 0,95, Manzanilla 0,80) | Assenti | NO | M22b |
| 6.6 | Fido rotativo: L = min(rating × (0,30 M + 0,20 I + 0,15 R4 + 0,10 E), 0,60 E, headroom); tassi 4–12% per annata per rating; addebito a chiusura; rientro automatico; finalità ammesse | Decisione 2.17.0: 30% del fatturato più alto, 8% per annata maturato ogni ora, nessuna finalità né rating | **DEC** + NO | La specifica supera la decisione «fido proporzionale al fatturato». Il fatturato pesa solo 15% (R4 medio 4 annate) e c'è credito già in prima annata. `CreditFacility/Draw/Reservation/InterestAccrual/Review/RestructuringPlan` (T53–T59). M22c |
| 6.3 | Plafond credito commerciale aggregato, scaduti, affidabilità | Presente (M1c) | OK | Coordinare riserve con fido (T58). M22c |

## Meccaniche e dati

| § | v3.5.2 | Repository oggi | Stato | Milestone |
|---|---|---|---|---|
| 0 | Naturale eliminata, Premium mensa eliminato, nessun prezzo fresco per calibro | Fatto in M1a/M1b (legacy leggibile) | OK | — |
| 3 | Cartella agronomica: sottoindici N/P/K/B/Mg/Ca, mappe, storico pluriennale, simulatore preventivo interventi, alternanza | Panoramica e indicatori aggregati; nessun simulatore preventivo, nessun sottoindice nutrizionale | PARZ | M10–M15 |
| 4 | Fornitori NPC (locale 1,15 … internazionale 0,85, consegna 20 min–24 h), preventivi con scadenza, scorte in transito, FEFO, scadenze in annate | Acquisto diretto a prezzo di catalogo con sconti quantità | NO | M16–M20 |
| 5.3 | Configuratore raccolta (manuale/economica/rapida/qualitativa) con ETA, €/kg, rischio | Slider squadra manuale e abbacchiatori | PARZ | M22a |
| 6.1–6.2 | Rete NPC calibrata sulla produzione mondiale | 24 agricoltori per regione e per mondo: con 1.000 attivi è insufficiente (report §4, `C-npcRepo`) | PARZ | Parametro per 1.000 attivi. M1c/M22d |
| 8.3–8.4 | `ProductionOrder` con DAG di `OperationStep`, stati, riserve atomiche, pausa/ripresa | Ordine commerciale integrato (M1b.3, migrazione `0017`) senza DAG esplicito | PARZ | M1b/M2 |
| 9.3 | Commesse per classe con più lotti, Q minima su ogni lotto | Classi presenti; selezione multi-lotto parziale | PARZ | M3–M4 |
| 10.3 | Blend a requisiti (Q minima, minimi per cultivar), ottimizzatore min costo / max qualità su lotti finiti, blend di blend | Origine più bassa per le miscele (2.18.0); nessun ottimizzatore | NO | M22b (T50–T52, T62) |
| 11.9 | Tutorial: A04/A07 materiale e servizio separati, A09 squadre e €/ha, A10 cultivar/qualità, B02 prezzo congelato, B07 blend 40/20/40 e ottimizzatore, D05/D07 fido e insolvenza | 36 lezioni v3.5.1 con valori dal catalogo | PARZ | Aggiornare dopo M22a–c (i numeri si leggono già dal catalogo) |
| 12 | `Lot.qTable/qOil` con `legacyEstimated`, `qLegacy` per audit | Doppia qualità presente; nessun flag di stima legacy | PARZ | M1 |
| 2 | Design system, sprite isolati, scene da snapshot | M9 parziale | PARZ | M9 |

## Test di accettazione §14

Coperti in tutto o in parte dalla suite attuale (275 test verdi, regole v3.5.1): T01, T02, T04–T08, T11, T13–T17, T22–T25, T29–T38 (M1a, M1b, M1c, M21); vanno riverificati con i parametri v3.5.2 quando saranno attivi. Da scrivere con le nuove milestone: T03/T46 (decadimento per metodo), T09–T10 con le nuove tariffe, T18 con 0,05+0,17+0,06, T21 (fornitori), T26–T28, T39–T45 (raccolta), T47–T49 (curva qualità), T50–T52 e T62 (blend), T53–T59 (fido), T60–T61.
