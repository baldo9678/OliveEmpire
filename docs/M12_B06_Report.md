# M12-B06 — Chiusura delle lacune commerciali, industriali e logistiche

Data 2026-12-14 · commit 1197de0 · branch `migration-v3.5.22` · baseline 53e68f5 / 57b3013 / e2e664d · Balance 3.5.22.14 invariato · Master invariato · scenario sandbox `b05_v1` invariato.
Nessun intervento sulla VPS, nessun salvataggio cancellato, liquidazione bloccata, nessuna approvazione cumulativa.

## 1. Sintesi

| Area | Esito |
|---|---|
| N1–N12 | Consolidate in `M12_B06_Decisioni_N1_N12.md`: 7 vere decisioni nuove (N1, N3 criterio, N4, N5, N6, N8, N9), 1 parametro mancante su regola normata (N10), 2 implementazioni completate (N7, N12), 1 diagnosi chiusa senza decisione (N2), 1 fuori perimetro (N11) |
| N2 stabilimento mensa | **Causa trovata: gestione, non formula.** Con la campagna avviata appena le vasche sono piene: +33.024 e +29.042 €/annata (prima −15.052 / −15.362). Q85 compatibile. `M12_B06_Diagnosi_N2.md` |
| N3 riserve NPC | Correzione tecnica: i preventivi non creano più riserve né consumano il tetto. Proposta di criterio in `M12_B06_Anti_Accaparramento.md` |
| N6 sfuso NPC | Q 96–99 per costruzione del lotto (maturazione ottimale, attesa 0): premio di qualità +12…+18%, premio di curva +12,4% (5.000 L su 50.000). Q e prezzo noti prima dell'acquisto |
| N7 semilavorati NPC | **Implementato** (DEC-256 B) |
| N12 logistica locale | **Implementato**: trasferimenti di confezionati fra sedi e resi dei contenitori con viaggio e arrivo |
| Svalutazioni | Visibili nel bilancio per lotto (API e interfaccia) |
| Test | Backend 977/977 (121 file), web 24/24, typecheck, Balance; browser e2e-b06 **17/17** |
| Collaudo | ST 3 annate per due politiche; VD, TR, DI in una annata nel motore reale |

## 2. Decisioni N1–N12

Vedi `docs/M12_B06_Decisioni_N1_N12.md` (problema, causa verificata, regola vigente, formula, parametri mancanti, alternativa, esempio, dipendenze, necessità di approvazione). DEC-256, DEC-260, DEC-261 e la diagonale P0-09 non sono state riaperte.

## 3. Implementazioni di regole già approvate

| # | Cosa | Fonte normativa | File |
|---|---|---|---|
| 1 | Semilavorati NPC: fusti PK04 interi, vasca compatibile (travaso 0,01 €/kg), tetto condiviso in olive equivalenti (1/seed_yield), riserva = k × capacità CF × 45 h, prezzo ≥ P_ref, Q85 consegnata (fattore 1), provenienza `npc_purchase`, divieto di rivendita senza trasformazione, il trasformato (DN/PT…) torna vendibile | DEC-256 (a), Master §7 «reverse diretto in silo», §9 | `services/v3522/alpha-npc-semi.ts`, rotte `/alpha/npc-market/buy-semi[/quote]`, scheda «Semilavorati da mensa dagli NPC» |
| 2 | Preventivi NPC senza effetti (fresco, sfuso, semilavorati): SAVEPOINT e annullamento | P0-12 (preventivo informativo, Master §9 «Preventivo verificato al commit») | `alpha-npc.ts`, `alpha-npc-bulk.ts`, `alpha-npc-semi.ts` |
| 3 | Trasferimento di confezionati fra sedi dello stesso distretto: preventivo, posti riservati a destinazione, trasporto capitalizzato, merce in viaggio, arrivo idempotente; fra distretti bloccato | P0-09 diagonale approvata, Master §7 e §9 | `site-transfers.ts`, evento `SITE_TRANSFER_ARRIVAL`, rotte `/industry/site-transfers*`, scheda in Magazzino |
| 4 | Reso dei contenitori a rendere con viaggio: contenitore «in transito» non utilizzabile, rientro «vuoto sporco» all'arrivo; trasporto al soggetto previsto, quotato in prima fascia anche quando paga il proprietario | Master §7 «In transito non utilizzabili», P0-20, P0-09 | `warehouse.ts`, evento `CONTAINER_RETURN_ARRIVAL` |
| 5 | Conservazione mensa applicata alla vendita NPC e al realizzo NRV; clock dal trattamento originale | Master §7 «Conservazione mensa» | `alpha-npc.ts`, `nrv.ts`, `market.ts`, `warehouse.ts` |
| 6 | Perdita di qualità del preventivo d'acquisto in punti esatti | Master §5 | `alpha-npc.ts` |
| 7 | Vista delle svalutazioni: lotto, base di realizzo, valore prima/dopo, residuo attuale, totali del conto 5810 | DEC-248-NRV | `nrv.ts` (`nrvAdjustmentsView`), rotta `/finance/nrv-adjustments`, scheda nel Bilancio |

Migrazione **0065** (additiva): prodotto `table_semi` nelle riserve NPC, tabella `ind_site_transfers`, stato `in_transit` e colonne `arrive_at`, `freight_eur` negli obblighi di reso, tipo evento `return_departed`.

### Esempio N7 (test)
Nocellara GR, 10 fusti = 1.500 kg: Q85, fattore 1, P_ref 3,8239 €/kg, media ≥ P_ref, travaso 15 €; tetto del distretto ridotto di 1.500/0,9 kg; lotto in vasca `npc_purchase`; vendita all'NPC rifiutata; denocciolato DN: vendibile.

### Esempio N12 (test)
700 bottiglie PK06 (2 pallet equivalenti) fra due sedi di IT-NOCELLARA-01: 29,25 € (15 €/pallet, sconto 2,5%), 2 minuti, 2 posti riservati e poi consumati; verso IT-NOCELLARA-02 bloccato («matrice delle distanze non approvata»). Reso IBC: slot giovedì 20:00 UTC → in transito → arrivo 20:02, 15 € all'acquirente.

## 4. Diagnosi N2

`docs/M12_B06_Diagnosi_N2.md`: qualità per fase (acquisto, attesa, crivellatura, fermentazione/maturazione, conservazione, vendita), perdite inevitabili e da gestione, 5 metodi (CA non applicabile a Nocellara), scenari ottimizzato/inefficiente nel motore, sensibilità (`docs/m12-b06/n2_sensibilita.csv`), alternative. Q85 e ritenzioni non modificati.

## 5. Proposta anti-accaparramento

`docs/M12_B06_Anti_Accaparramento.md`: sei vie analizzate; limite individuale dalla capacità attiva; consumo atomico del tetto solo all'acquisto; nessuna riserva persistente; effetti sulla curva (individuale vs distrettuale). Nessun criterio applicato.

## 6. Prezzi GDO (N4) e Californiane

`docs/m12-b06/n4_gdo_floor_ancora.csv` (`scripts/m12/n4-gdo.ts`): le ancore storiche incorporano un margine mediano dello 0,2% sul C_ref attuale (−46%…+6%), il floor richiede il 9,5% (commissione 1,5% + target 8%). Floor/ancora: IM 1,04–1,05; ST 1,08–1,09; CF 1,10–1,62. Patè: ancora sotto il solo contenuto → possibile errore d'unità, da verificare alla fonte. Le 6 Californiane intere non sono risolvibili: manca un prezzo di riferimento del semilavorato CA (il Master ne vieta la vendita prima della sterilizzazione).

## 7. E-commerce (N8) e GDO/PL (N9)

Regola proposta e parametri mancanti in `M12_B06_Decisioni_N1_N12.md` §N8 e §N9. Nessun componente implementato: senza frequenza, paniere e scadenze non esiste una parte normata isolabile (il bacino condiviso e il fabbisogno residuo sono già quelli della vendita diretta).

## 8. Collaudo economico

### 8.1 Stabilimento mensa (motore, 3 annate, `b05_v1`, stesso Balance)

| Politica | Annata 1 | Annata 2 | Annata 3 | €/kg semilavorato | Utilizzo CR |
|---|---:|---:|---:|---:|---:|
| Fine finestra (baseline B05B) | −14.586 | −15.052 | −15.362 | 2,49 | 2% |
| Campagna appena la vasca è piena | −14.586 | **+33.024** | **+29.042** | 3,61 | 2% |

Capitale impiegato: circolante 104.491 € (54 t × 1,935 €/kg) + immobilizzazioni nette 66.219 € (CR e vasche). Con circa +31.000 €/annata il ROIC è circa il 18%; con la politica di fine finestra è negativo.

### 8.2 Modelli senza terreni (motore, annata 1, `docs/m12-b06/modelli_annata.json`)

| Modello | Ricavi | Margine lordo | Costi operativi | Utile | Investimenti | Circolante di picco | ROIC | Utilizzo |
|---|---:|---:|---:|---:|---:|---:|---:|---|
| VD confezionatore + vendita diretta (1.800 bottiglie, 1.500 € di campagna) | 20.959 | 8.097 | 14.923 | −10.810 | 35.000 | 5.880 | −0,26 | IM 0,6% |
| TR trasformatore (4.500 kg GR → denocciolate → NPC) | 18.588 | **13** | 12.633 | −13.085 | 48.000 | 0 | −0,27 | DN 1,5% |
| DI distributore (600 bottiglie P2P a 11,41 €, vendita a 19,98 €) | 11.988 | 5.127 | 14.851 | −13.474 | 15.000 | 9.724 | −0,55 | — |

Letture:
- **VD**: 1.049 bottiglie vendute su 1.800 (il limite è la domanda acquisita, non l'impianto); margine 12,8 €/bottiglia meno 1,43 €/bottiglia di campagna. Pareggio stimato con circa 1.180 bottiglie per annata.
- **DI**: margine 8,5 €/bottiglia; pareggio stimato oltre 2.000 bottiglie per annata, con costi fissi della sede di circa 13.000 €.
- **TR**: comprare il semilavorato all'NPC e rivenderlo trasformato all'NPC dà un margine nullo. È la conseguenza voluta del divieto di arbitraggio: P_ref del denocciolato ≈ P_ref dell'intero / resa + lavorazione. Il trasformatore guadagna solo vendendo confezionati sui canali commerciali.
- **Confezionatore puro** (GDO): resta in pareggio, perché il floor GDO coincide con il costo più il target (N4).
- I volumi in prova sono piccoli: i costi fissi della sede (affitto e amministrazione, circa 13.000 € per annata) dominano. Queste non sono stime di redditività a regime.

I parametri sperimentali `b05_v1` non sono stati modificati. Non sono stati ripetuti gli stress test estesi.

## 9. Test e regressioni

| Livello | Evidenza | Esito |
|---|---|---|
| Dominio + integrazione | `tests/integration/m12-b06.test.ts`: N3, N7, N12 trasferimenti, N12 resi, N2 nel motore, NRV via API | 6/6 |
| Integrazione economica | `tests/integration/m12-b06-modelli.test.ts` | 1/1 |
| Simulazione | `m12-b02-sim-5-modelli` con `SIM_ST_POLICY` | 2 esecuzioni ok |
| API | test di integrazione sulle rotte (`/industry/site-transfers*`, `/finance/nrv-adjustments`) | inclusi sopra |
| Browser | `scripts/alpha/e2e-b06.py` (desktop + mobile) | **17/17** |
| Suite completa | `docs/test-evidence/m12-b06/suite.log` | **977/977** |
| Web | `vitest --project web` | 24/24 |
| Typecheck, Balance | `tsc`, `pnpm --filter @olive/web typecheck`, `m00:validate` | OK |

Test aggiornati, con il comportamento nuovo e motivato:
- `m06-market` e `m12-b01-alpha-npc`, `m12-b05b` (DEC-256): il reso ora viaggia e il preventivo non crea la riserva.
- `m12-b05b` (DEC-261): il test era instabile, perché le estrazioni dipendono dall'id casuale dell'azienda. Ora verifica solo i gruppi chiusi a «pallet pronto».

Criteri browser incompleti in B05B, ora chiusi:
- criterio 5: distributore che compra P2P dall'interfaccia e rivende ai propri privati;
- criterio 10: svalutazione visibile nel bilancio.

Verificati solo in integrazione (motivo):
- trasferimento fra sedi: la seconda sede richiede il livello giocatore 10 (`progression.hq_unlock`), non raggiungibile in una sessione di browser senza fixture. Nel browser è verificata la causa di blocco mostrata;
- reso dei contenitori: richiede un ciclo P2P con contenitore a rendere fino allo slot del giovedì;
- vendita dopo svalutazione: coperta in `m12-b05b` e `m12-b06`;
- soddisfazione all'arrivo B2B: non definita (N1).

### 9.1 Suite completa

**121 file, 977/977** in 629 s (`docs/test-evidence/m12-b06/suite.log`). Regressioni nel browser sotto `b05_v1`: e2e-b05b **18/18**, e2e-cycle-b02 **21/21** (`docs/test-evidence/m12-b06/`).

## 10. Matrice funzionale

`docs/M12_B06_Matrice_Funzionale.csv` (418 righe; `python3 scripts/m12/functional-matrix.py`). Aggiornate FC-0054, 0058, 0064, 0067, 0068, 0081, 0083, 0100. Corretto anche un difetto del generatore: le voci B05-B venivano sovrascritte da quelle più vecchie (chiavi duplicate nel dizionario); ora vincono le più recenti.

Accessibile in gioco:

| Stato | B05B | B06 |
|---|---:|---:|
| sì | 221 | 223 |
| parziale | 118 | 119 |
| no | 59 | 59 |

Test e2e «sì»: 322 in B06.

## 11. Decisioni ancora aperte

N1, N3 (criterio), N4, N5, N6, N8, N9, N10 (scadenza di consegna), N11; matrice P0-09 interdistrettuale (rete non raggiungibile da questo ambiente); più le decisioni cumulative precedenti, non approvate.

## 12. Aggiornamento della VPS (a cura del proprietario)

1. Backup del database della sandbox (`pg_dump`), come per le milestone precedenti.
2. `git fetch && git checkout migration-v3.5.22 && git pull`.
3. `pnpm install --frozen-lockfile`.
4. `pnpm db:migrate`: applica **0065** (solo aggiunte: un vincolo di prodotto esteso, una tabella nuova, due colonne nuove, uno stato in più). Nessun salvataggio modificato.
5. `pnpm --filter @olive/web build` e riavvio del servizio della sandbox.
6. Effetti visibili:
   - scheda «Semilavorati da mensa dagli NPC» nel Mercato;
   - scheda «Trasferimento fra sedi» nel Magazzino;
   - svalutazioni nel Bilancio;
   - i resi dei contenitori a rendere passano dallo stato «in transito» prima di rientrare;
   - nessuna riserva NPC nasce dai preventivi.
   Le riserve già create restano valide fino a fine annata.
7. Lo scenario resta `b05_v1`; `SANDBOX_NPC_SCENARIO=base` ripristina il precedente.

## 13. Milestone successiva proposta

M12-B07: ratifica di N1, N3, N4, N6, N8, N9, N10. Poi soddisfazione e penali B2B, e-commerce, contratti GDO e PL, matrice delle distanze calcolata fuori dalla VPS, e collaudo multiplayer con aziende concorrenti nello stesso distretto.
