# M12-B09 — Registro sintetico delle 24 decisioni P1 (sezione 6)

Fonte dei testi: `docs/M12_A01_Registro_Decisioni.md` (schede `### DEC-xxx`). Ogni decisione è confrontata con il Master 3.5.22.15,
il Balance 3.5.22.15 e il codice. **Nessuna approvazione cumulativa**: la colonna «Esito proposto» è una classificazione, non una
ratifica. Nessuna decisione è stata applicata o modificata in questa slice.

Classi usate:

- **Superata**: sostituita da una regola approvata successiva.
- **Già normata (verificata)**: il Master o il Balance la contengono già; l'implementazione è stata individuata.
- **Da ratificare**: interpretazione senza base esplicita nelle fonti, senza effetto economico rilevante.
- **Conflitto documentale**: le fonti non concordano o tacciono su un punto che la decisione assume.
- **Modifica economica effettiva**: interpretazione con effetto su costi, ricavi o prezzi; serve una decisione del progettista.

| DEC | Oggetto | Master / Balance | Implementazione individuata | Classe |
|---|---|---|---|---|
| 102 | Reputazione fissa a `rep_initial` | §10 (medie mobili); N1-bis approvato in B07-B | `satisfaction.ts` (reputazione per azienda, media `rep_rolling_annate`) | **Superata** (B07-B N1-bis) |
| 104 | Referenza attivabile solo con prodotto reale libero | §10 vieta di vendere prodotto non catalogato; non impone scorta libera per attivare | `commercial.ts` | Da ratificare (nessun effetto economico) |
| 106 | Fattore geografico scelto dal giocatore | Balance `commercial.geo_factor` = [0,6; 0,8; 1; 1,5; 2]; Master §10: `CPC = cpc0 × geo_factor × (1 + saturation × x^exponent) / (1 + awareness × A)` | `commercial.ts` (indice 0–4 scelto liberamente) | **Modifica economica effettiva** + conflitto documentale (vedi sotto) |
| 108 | «Fuori stagione» / «raccolto chiuso» | Master §11, revisione 3.5.22.8 | `auctions.ts` (righe 112 e 205) | Già normata (verificata) |
| 109 | Terreno in asta congelato | Master §11: asset «libero da lavori, riserve» | `auctions.ts` | Già normata (verificata) |
| 111 | Impianto irriguo ceduto: manutenzione sul costo fisico | §11, §16 non indicano la base | `agri-assets.ts` | **Modifica economica effettiva** (impedisce di abbassare la manutenzione comprando all'asta a poco) |
| 112 | Capienza CRM = somma uffici delle sedi attive | Master §9 (uffici per livello, HQ) | `officeCrmCapacity` (commercial-s02, b2b-pipeline) | Già normata (verificata) |
| 114 | Riserve B2B: riallocazione, FEFO/FIFO, copertura parziale | §10 (riserva per priorità) | `commercial-s02.ts`, `warehouse.ts` | Già normata (verificata) |
| 120 | Domanda per annata, senza riporto | Master 3.5.22.9 («nessun riporto») | `customers.ts` | Già normata (verificata) |
| 121 | Fabbisogno impegnato all'accettazione B2B | §10 non specifica il momento | `customers.ts` (`CUSTOMER_NEED_EXHAUSTED`) | Da ratificare |
| 126 | Un centro vendita per sede | 3.5.22.9 (variante A) non fissa il numero | `retail.ts` | Da ratificare (effetto sul gameplay) |
| 127 | Ammortamento centro vendita | P0-17 approvato; vita = `property.life_building_annate` in proprietà, durata residua in affitto | `retailLifeAnnate` | Già normata (verificata) |
| 128 | Fine locazione: residuo a 5950, stock alla sede | Applicazione di P0-17 | `retail.ts` | Già normata (verificata) |
| 063 | Sconto packaging per SKU, mai cumulato, nessuno sconto per fusti e IBC | Master §9: «1 − sconto per quantità»; il resto non è indicato | `warehouse.ts` | Già normata in parte; la parte «mai cumulato / niente sconto contenitori» è una **modifica economica** da ratificare |
| 064 | Posti pallet per SKU, prenotazione all'ordine | Non dettagliato | `warehouse.ts`, `packaging.ts` | Da ratificare (dipende da MIG-DISC-23) |
| 067 | Scadenze mensa: sconto per mese, blocco, scarto manuale | Non dettagliato | `warehouse.ts`, `industry-lifecycle.ts` | **Modifica economica effettiva** |
| 072 | Una linea di confezionamento per famiglia con coda | Non dettagliato | `packaging.ts`, `industry-pipeline.ts` | Da ratificare |
| 075 | Fee merce al venditore, trasporto al compratore | 3.5.22.7: fee asset all'acquirente; per le merci il Master non indica il soggetto | `market.ts` | **Conflitto documentale** |
| 076 | Un lotto per offerta, acquisto per multipli | Non dettagliato | `market.ts` | Da ratificare |
| 077 | Contenitore ceduto o a rendere | Non dettagliato | `market.ts` (`returnable`) | Da ratificare (dipende da DEC-078) |
| 079 | Anti-wash provvisorio | Master §13: `progression.p2p_anti_wash` non approvato; P2P sospetto senza ricompense | `market.ts` riga 39 e righe 202–203 | Già normata in parte; regola provvisoria da ratificare; P0-25 aperto |
| 099 | Vincoli dell'acquirente all'asta | Non dettagliato | `auctions.ts`, `industry.ts` (`SITE_LIMIT`) | Da ratificare |
| 100 | Il miglior offerente non rilancia su sé stesso | Non dettagliato | `auctions.ts` | Da ratificare |
| 101 | Nessun anti-snipe nelle aste di asset | Master §12: anti-snipe solo per le commesse | `auctions.ts` (nessuna estensione) | Già normata (verificata) |

## DEC-106 — fattore geografico, testo completo

- **Coefficienti** (Balance `commercial.geo_factor`): 0,6 · 0,8 · 1 · 1,5 · 2.
- **Formula** (Master §10): `CPC = cpc0 × geo_factor × (1 + saturation_factor × x^exponent) / (1 + awareness_factor × A)`.
  La spesa cumulata integra x, non il CPC marginale. Il codice applica il fattore in `campaignPreview`
  (`packages/simulation/src/v3522/commercial.ts`, riga 80).
- **Significato dei cinque livelli**: non definito né nel Master né nel Balance. Il registro chiede di nominarli (MIG-DISC-24).
  Oggi il giocatore sceglie liberamente l'indice. Un giocatore razionale sceglie 0,6, cioè il 40% di costo in meno rispetto al
  livello 1, senza alcuna contropartita sul bacino raggiunto.
- **Nessun nome inventato.** Servono due scelte del progettista:
  1. il nome di ciascun livello;
  2. se il livello debba essere determinato dal bacino della campagna (distretto, paese, estero) anziché scelto dal giocatore.

## DEC-079 — regola anti-wash provvisoria, testo completo dal codice

Il blocco è verificato all'acquisto P2P, prima del commit (`market.ts`).

1. **Auto-scambio.** Un'azienda non può acquistare una propria inserzione. Ragione `SELF_TRADE`, messaggio
   «Non puoi acquistare una tua inserzione».
2. **Membri comuni.** Lo scambio è vietato fra due aziende che hanno almeno un utente membro di entrambe. Ragione `SELF_TRADE`,
   messaggio «Aziende con membri in comune: scambio non ammesso (anti-wash)».
3. **Nessuna ricompensa.** Il P2P non genera XP finché le soglie anti-wash non sono calibrate. Blocco di parametro
   `progression.p2p_anti_wash` (P0-25), messaggio «Soglie anti-wash non calibrate (P0-25): bloccati solo self-trade e aziende con
   membri comuni; nessun XP P2P».

Non sono previsti controlli su prezzi anomali, scambi circolari fra più aziende o volumi. Restano a P0-25.

## Sintesi

| Classe | Decisioni | Numero |
|---|---|---|
| Superata | 102 | 1 |
| Già normata (verificata) | 108, 109, 112, 114, 120, 127, 128, 101 | 8 |
| Già normata in parte | 063, 079 | 2 |
| Da ratificare | 104, 121, 126, 064, 072, 076, 077, 099, 100 | 9 |
| Conflitto documentale | 075; 106 per il significato dei livelli | 1 + 106 |
| Modifica economica effettiva | 106, 111, 067; 063 per la parte non normata | 3 + 063 |

Le singole ratifiche restano al progettista, decisione per decisione.
