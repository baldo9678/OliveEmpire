# M12 — Preparazione

Data 2026-12-08. Base: M11-S02 (Master/Balance 3.5.22.14, migrazione 0060). **M12 non avviato**: questo documento prepara la sequenza e le decisioni; nessuna implementazione M12 è stata eseguita. Roadmap: `docs/Development_Roadmap.md` §M12 (dipendenze M00–M11, Master §18, audit di tutti gli OE-ID, copertura inversa FC, e2e desktop/mobile, test multiplayer, simulazione di 260 annate, gate P0 prima del pubblico).

Priorità assoluta: **P0-09** (matrice delle distanze) e **P0-12** (offerta NPC e calibrazione D0/O0). Sbloccano da soli la maggior parte delle funzioni economiche ancora bloccate (spedizioni, trasferimenti, resi, commesse consortili, offerte NPC, prezzi di riferimento) e condizionano il bilanciamento del blocco C.

## Sintesi dei blocchi

| Blocco | Contenuto | Priorità | Dipende da | Bloccanti principali |
|---|---|---|---|---|
| A | Parametri P0 e discrepanze normative | 1 (P0-09, P0-12 per primi) | Decisioni del proprietario | Dati non presenti nel repository (matrice 48×48, dataset climatico, calibrazione D0/O0) |
| B | Sblocco delle funzioni economiche e produttive | 2 | A | Valori approvati e versionati nel Balance |
| C | Bilanciamento e stress test multiplayer | 3 | A, B | Calibrazioni e funzioni sbloccate; dataset climatico per i mondi reali |
| D | Audit grafico, integrazione asset, sicurezza, beta | 2 (in parallelo a B dove indipendente) | 100 mockup e catalogo dei 54 asset nel repository; A per il lancio | File grafici assenti (MIG-DISC-46) |

## Blocco A — Parametri P0 e discrepanze normative

**Funzionalità.** Nessuna funzione di gioco nuova: approvazione e versionamento (Balance 3.5.22.15+) dei parametri pending e chiusura delle discrepanze normative, con test di validazione.

| Ordine | Voce | Decisione richiesta | Sblocca | Test d'accettazione |
|---|---|---|---|---|
| 1 | **P0-09** `logistics.distance_matrix_km` | Matrice 48×48 validata (fonte, simmetria, unità km) o metodo approvato (`docs/M06_Proposte_Parametri.md`); unità logistica del fresco (MIG-DISC-38); limiti di carico (MIG-DISC-23) | Spedizioni B2B ed e-commerce, trasferimenti tra sedi, resi verso aziende, consegna consortile tra distretti, partenza delle commesse | `m00:validate` con matrice completa; preventivo di trasporto riproducibile per ogni coppia; nessuna tratta mancante; e2e spedizione e reso |
| 2 | **P0-12** `market.npc_offer_seed_required` | Offerta finita e calibrazione aggregata D0/O0 (pool individuali con D0 = O0 proposto in M06); riferimento di prezzo senza offerta NPC (decisione M10 n. 3); `C_ref` (MIG-DISC-27) | Offerte NPC, generazione delle commesse consortili, valore base, vendita al tick del centro retail | Simulazione di mercato a più annate: nessuna scorta NPC infinita, prezzi entro le bande; generazione commesse con fattibilità |
| 3 | P0-01 clima storico | Dataset (ERA5-Land o equivalente, MIG-DISC-16) importato e validato | Raccolto nei mondi reali, irrigazione automatica, previsione | `scripts/m03/import-climate.ts` su dataset definitivo; m03-climate-import; simulazione 5 annate su clima reale |
| 4 | P0-14, P0-22, P0-25, P0-11 | Minimi fornitore per SKU; TTL dei preventivi; soglie anti-wash; prezzi di retrofit delle altre aree | Minimi, scadenza dei preventivi, XP P2P, retrofit AG/BI/PR/LG/CM/EN | Test di blocco e sblocco per ciascuna chiave |
| 5 | `account.inactive_liquidation_rules` (MIG-DISC-45) | Decisioni L-1…L-13 (`docs/M11_S02_Decisioni_e_Proposte.md` §5) | Eliminazione delle aziende inattive | Liquidazione idempotente in ambiente isolato; nessun credito di altri giocatori cancellato; ledger in pareggio; archiviazione leggibile |
| 6 | Discrepanze normative: MIG-DISC-13, 14, 17, 18, 22, 24, 25, 27–30, 32, 33, 39–42 | Scelte del proprietario (vedi registro) | Fitopatie, CT, rinnovo ammortizzabile, fiere, BIO/DOP, liquidazione per insolvenza, rientro di imposte e fornitori, incasso pubblico, energia, basi manageriali, fresco consortile | Un test per regola recepita |

**Dipendenze.** Nessuna tecnica; tutte dal proprietario. **Priorità.** P0-09 e P0-12 prima di ogni altra voce. **Bloccanti.** Dati non presenti nel repository; nessun valore va inventato.

## Blocco B — Sblocco delle funzioni economiche e produttive

| Funzione | Dipende da | Decisioni | Test d'accettazione | Priorità |
|---|---|---|---|---|
| Spedizioni B2B ed e-commerce, trasferimenti tra sedi, resi verso aziende | P0-09, MIG-DISC-23 | — | e2e commerciale con consegna; massa e stock conservati; ledger | 1 |
| Offerte NPC e mercato completo | P0-12 | P0-22, P0-14 | Integrazione mercato multi-annata; nessuna liquidità creata | 1 |
| Commesse consortili: generazione, partenza, fresco | P0-12, P0-09, MIG-DISC-38/42 | Decisioni M10 n. 6 (ripartizione del ricavo), 7 (licenze), 8 (XP) | m10 integr. + e2e con generazione reale; fallimento e garanzie | 1 |
| Raccolto nei mondi reali, irrigazione automatica | P0-01 | — | Simulazione 5 annate su clima reale | 2 |
| Fitopatie | MIG-DISC-14 | DEC-035 | Trattamenti FT con effetto; test di incidenza | 3 |
| Acquisizione dei prospect (fiere, BIO/DOP, campagne) | MIG-DISC-28/29/30 | — | e2e commerciale S03 senza blocchi | 3 |
| Liquidazione per insolvenza grave; rientro di imposte e fornitori | MIG-DISC-32/33 | — | Integrazione finanza S03 estesa | 2 |
| Eliminazione delle aziende inattive | Blocco A n. 5 | L-1…L-13 | Integrazione dedicata; e2e avvisi → blocco → archiviazione | 2 |
| Retrofit delle altre aree, XP P2P | P0-11, P0-25 | — | m09 integr. | 3 |
| OE-100 (M10-S03) | P0-09, P0-12 | — | e2e mobile commessa e garanzia | 2 |

**Bloccanti.** Il blocco A. Ogni sblocco richiede versione del Balance, test e aggiornamento dei registri.

## Blocco C — Bilanciamento e stress test multiplayer

**Funzionalità.** Simulazione di 260 annate e strategie del Master (§18, roadmap M12) con misure economiche (redditività per strategia senza imporre parità); stress multiplayer: concorrenza su mercato, aste, consorzi, fido, vacanze e inattività con centinaia di aziende; tick e recupero offline su più annate; prestazioni del worker.

| Test d'accettazione | Misura |
|---|---|
| 260 annate deterministiche per seed | Nessuna quantità o riserva negativa; ledger in pareggio ogni annata; massa conservata |
| Strategie del Master (agricola, industriale, commerciale, integrata, consortile) | Redditività e liquidità per strategia; nessuna strategia dominante non normativa |
| Stress concorrenza (N aziende × comandi concorrenti) | Idempotenza, lock, nessun doppione; tempi del worker; barriere d'annata |
| Recupero offline multi-annata | Nessun tick ripetuto; stessa istantanea di un'elaborazione continua |
| Vacanze e inattività in massa | Obblighi verso terzi puntuali; nessun beneficio; avvisi una sola volta |

**Dipendenze.** A (calibrazioni) e B (funzioni). **Decisioni.** Criteri di accettazione del bilanciamento (bande di redditività, tempi di recupero). **Bloccanti.** P0-01 per i mondi reali (i test possono usare il clima sintetico solo come test); MIG-DISC-06 (test lenti su hardware ridotto). **Priorità.** 3.

## Blocco D — Audit grafico, integrazione asset, sicurezza, beta

| Funzionalità | Dipendenze | Decisioni | Test d'accettazione | Priorità |
|---|---|---|---|---|
| Audit dei 100 OE-ID a gruppi con copertura inversa FC | 100 file `references/ux/OE-*.png` nel repository (oggi 0, MIG-DISC-46) | — | Manifest con 100 presenti; ogni OE-ID `auditata` con screenshot desktop/mobile e scostamenti registrati | 1 appena caricati |
| Integrazione dei 54 asset approvati | Catalogo e file in `public/assets/` | Mappatura asset → componente (riuso, nessuna pagina duplicata) | Nessun mockup intero usato come sfondo; asset per codice; regressione visiva | 2 |
| Logo, foto login, banner dashboard (MIG-DISC-11) | File approvati | — | Segnaposto rimossi | 2 |
| Sicurezza | — | Politica di sessione, rate limit, header, segreti | Test di autorizzazione per ogni rotta (proprietà e scope lato server), nessun privilegio amministrativo esposto (Premium incluso), revisione delle dipendenze | 1 |
| Beta | A, B critici; D sicurezza | Gate di lancio pubblico (pending = 0 o azioni bloccate accettate) | Smoke su ambiente isolato; nessun accesso a Neon né deploy senza autorizzazione | 4 |

**Bloccanti.** File grafici assenti; nessun mockup sostitutivo va generato. Redesign generale non avviato.

## Registro unico delle decisioni aperte (DEC e MIG-DISC)

Fonte: `docs/Implementation_Status.md` (registro decisioni e gate) al 2026-12-08, dopo M11-S02. Escluse le decisioni approvate, chiuse, superate o risolte da altre. Le liste delle «otto decisioni» M10 e M11 non sono ripetute perché coincidono con voci del registro: M10 n. 1, 2, 5 chiuse (P0-24, DEC-203, fattibilità), n. 3 = P0-12, n. 4 = P0-09, n. 6–8 aperte (blocco B); M11 n. 1–4 e 7 chiuse in 3.5.22.14, n. 5 = MIG-DISC-45 / DEC-241, n. 6 chiusa (Premium amministrativo; pagamento non previsto), n. 8 applicata (DEC-221).

<!-- generato da docs/Implementation_Status.md il 2026-12-08: 167 DEC aperte, 38 P0/MIG-DISC aperti, 15 DEC superate escluse, 58 DEC chiuse escluse -->

### Parametri P0 e discrepanze MIG-DISC aperti

| ID | Oggetto | Stato | Sintesi | Blocco M12 |
|---|---|---|---|---|
| P0-01 | `agriculture.climate.historical_daily_data` | aperto | Importazione e validazione predisposte (`scripts/m03/import-climate.ts`, regole di importa_clima.py; test m03-climate-import). Dataset definitivo assente; rete verso o… | A |
| P0-09 | `logistics.distance_matrix_km` | aperto | M06-S01: eseguibile solo il fresco nello stesso distretto; altre tratte e resi verso aziende PARAMETER_PENDING (test m06-market-v3522). Metodo proposto in `docs/M06_Pr… | A |
| P0-11 | `research.retrofit_prices` | **parzialmente approvato** (componente IN, 3.5.22.11) | Retrofit IN implementato (cumulato 20%, durata dell'upgrade, nessun recupero di vita); AG, BI, PR, LG, CM, EN pending (`research.retrofit_prices.other_areas`) | A |
| P0-12 | `market.npc_offer_seed_required` | aperto | M06-S01: nessuna offerta NPC; proposta pool individuali con D0 = O0 in `docs/M06_Proposte_Parametri.md` | A |
| P0-14 | `market.supplier_minimum_by_sku` | aperto | Nessun minimo applicato (DEC-061); proposta per gruppo SKU in `docs/M06_Proposte_Parametri.md` | A |
| P0-22 | `market.contract_quote_expiry_h` | aperto | Revalidazione al commit (QUOTE_EXPIRED, DEC-080); proposta 1 h NPC/trasporto, nessun TTL P2P in `docs/M06_Proposte_Parametri.md` | A |
| P0-25 | `progression.p2p_anti_wash` | aperto | Bloccati auto-scambio e membri comuni (DEC-079); soglie di segnalazione proposte in `docs/M06_Proposte_Parametri.md`; controlli su scambi circolari, riacquisti, prezzi… | A |
| MIG-DISC-04 | Balance v3.5.22, null non pending | aperto | 90 percorsi null non elencati in `pending_notes` trattati come «non applicabili» (es. `agriculture.machines[20].hourly_eur`, `commercial.client_needs[…]`): conferma pe… | A |
| MIG-DISC-05 | Balance v3.5.22, provisional_values | aperto | `progression.phase_VA_allocation`, `account.counterparty_guard` descrivono regole senza percorso numerico: avvertenze non bloccanti | A |
| MIG-DISC-06 | Test legacy | aperto | `demo-advance.test.ts` supera il timeout di 30 s su 2 vCPU (34–37 s); asserzioni invariate, nessuna modifica fatta | C |
| MIG-DISC-11 | Asset / UX | aperto | Mancano logo approvato, foto login, banner dashboard e i PNG `references/ux/OE-*.png`: segnaposto espliciti, audit visivo non eseguibile | D |
| MIG-DISC-13 | Master §5 / Balance | aperto | Capacità e attesa dei contoterzisti per distretto non parametrizzate: un'unità CT equivalente al mezzo di riferimento per azienda, distretto e tipo (prenotata nel temp… | A |
| MIG-DISC-14 | Master §4 / fonti storiche | aperto | Fitopatie: `region_risk`, `susceptibility`, durate di incubazione/progressione, associazione evento → FT e zone Xylella assenti anche in v3.5.21 e nel prototipo; patol… | A |
| MIG-DISC-16 | Balance clima | aperto | Fonte storica: Balance «ERA5-Land or equivalent», importatore originale `models=era5`; mesi del caldo critico (32 °C aprile–maggio, 35 °C giugno–settembre) non scritti… | A |
| MIG-DISC-17 | Master v3.5.21 (budget acqua) / Balance acqua | aperto | Simulazione 5 annate (clima sintetico): costo irriguo 830–1.480 €/ha/annata contro il budget indicativo 300–450 €/ha; nessun parametro modificato. Da verificare con il… | C |
| MIG-DISC-18 | Master §3, §16 / Balance | aperto | Rinnovo capitalizzato nel conto impianti (1510) ma vita utile del rinnovo non definita: nessun ammortamento applicato (gate), nessun valore inventato | A |
| MIG-DISC-19 | Prompt UX OE-016 / Master §6 | aperto | Esempio del prompt (170.012,50 €) diverso dalla formula del Master (172.512,50 €: +2.500 € di terreno extra del magazzino). Seguito il Master | A |
| MIG-DISC-20 | references/calibration | aperto | Assenti 5 materiali di calibrazione industriale e, per M04-S04/S06, gli archivi di blend e packaging (Motore_Blend.zip, Diagnostica.zip, Laboratorio_Blend.md, Immobili… | A |
| MIG-DISC-21 | Balance `industry.wear` | aperto | Terza colonna di `condition_nodes`/`structural_nodes` senza significato documentato; non usata | A |
| MIG-DISC-22 | Balance `agriculture.phenology` | aperto | Finestre di raccolta (anche traslate per cultivar) mai oltre 144 h per la mensa e mai prima di 108 h per l'olio: maturazione «nera»/«precoce» irraggiungibile con DEC-0… | A |
| MIG-DISC-23 | Balance `packaging` / `logistics` | aperto | Liquido di governo, volumi dei formati olive/patè e del fusto, limiti di carico per pallet o mezzo non definiti: peso lordo su netto sgocciolato + tare, nessun limite … | A |
| MIG-DISC-24 | Balance `commercial.geo_factor` / Master §10 | aperto | Cinque valori del fattore geografico senza denominazione dei livelli (locale, regionale, nazionale…): scelta del valore lasciata al giocatore (DEC-106) | A |
| MIG-DISC-25 | Master §9 `channel_commission` / Balance `packaging.commission` | aperto | Nome diverso per la commissione di canale; HoReCa = `HoReCa_agent`. Usata come la stessa grandezza (DEC-107) | A |
| MIG-DISC-27 | Master §9 `C_ref` / Balance `commercial` | aperto | Riferimento NPC del prezzo al consumo non calcolabile: `quality_price_factor`, `BOMref`, `process_ref`, `prep_ref` assenti; vendita al tick del centro bloccata con mot… | A |
| MIG-DISC-28 | Master §10 fiere / Balance `commercial.fairs` | aperto | Calendario, territorio e tipi di cliente raggiunti, estrazione dei prospect non definiti: preventivo consultabile, partecipazione bloccata (OE-082) | A |
| MIG-DISC-29 | Master §10 BIO / Balance `commercial.certifications` | aperto | Input e processi ammessi per la conformità BIO non definiti: richiesta di conversione bloccata (OE-083) | A |
| MIG-DISC-30 | Master §10 DOP / Balance `commercial.certifications` | aperto | Specifica DOP cultivar/territorio e storico Q dell'olio per origine non definiti: richiesta bloccata (OE-083) | A |
| MIG-DISC-31 | Master §13 fido / Balance `finance.revolving_*` | **parzialmente risolto** (3.5.22.11) | Usi ammessi/esclusi e rientro automatico implementati (DEC-178); acqua dell'irrigazione agganciata in M10-S01 (energia: MIG-DISC-40); saturazione intermedia pending, u… | A |
| MIG-DISC-32 | Master §13 insolvenza grave / v3.5.21 liquidazione | aperto | Nessuna procedura di liquidazione nella 3.5.22 (la soglia v3.5.21 non è recepita): insolvenza grave = rating CCC e nessun nuovo credito, nessun game over | B |
| MIG-DISC-33 | Master §13 piano di rientro | aperto | Rientro di imposte e debiti fornitori scaduti non normato: restano esigibili senza mora; il piano copre le sole rate bancarie | B |
| MIG-DISC-37 | Navigation `shared_views` consortium.soci/fondo/commesse | aperto (M10-S01) | L'adapter instrada solo schermate OE: sezioni di OE-009, tab bloccate con motivo | A |
| MIG-DISC-38 | Master §12 unità logistica del fresco | aperto (M10-S01) | Fresco non conferibile alle commesse finché l'unità non è definita | A |
| MIG-DISC-39 | Master §12 incasso dell'acquirente pubblico | aperto (M10-S01) | Termini non normati; proposta DEC-192 (incasso alla consegna confermata) | A |
| MIG-DISC-40 | Master §13 fido «acqua ed energia» | aperto (M10-S01) | Nessun costo d'energia distinto nel motore: agganciata solo l'acqua dell'irrigazione | A |
| MIG-DISC-42 | Master §12 «fuori campagna niente fresco» | aperto (M10-S02) | Finestra di raccolta per la generazione di commesse di fresco non definita (generazione bloccata) | A |
| MIG-DISC-41 | Master §15 basi COO/CMO/CHRO | aperto (M10-S01) | Basi non misurabili con il ledger attuale; censimento e proposta di sottoconti in `docs/M10_S01_Decisioni_e_Proposte.md` §1 | A |
| MIG-DISC-45 | Master §17 eliminazione per inattività | aperto (M11-S01) | Regole contabili e verso le controparti mancanti (decisione M11 n. 5): nessuna eliminazione; inventario in sola lettura; 3.5.22.14: soglia di 90 giorni recuperata, avv… | B |
| MIG-DISC-46 | Riferimenti grafici `references/ux/OE-*.png` | aperto (M11-S01) | Il caricamento del proprietario non contiene i 100 file (solo `.gitkeep`); manifest con 100 mancanti; catalogo dei 54 asset assente; ricontrollato in M11-S02 su tutti … | D |

### Decisioni DEC aperte (una riga per decisione; superate ed esistenti duplicati esclusi)

| ID | Modulo | Decisione | Stato | Collegata a |
|---|---|---|---|---|
| DEC-001 | M00–M01 | Ordine modulare e tranche di consultazione proposti | Da confermare in fase di implementazione | — |
| DEC-007 | M00–M01 | Autorizzazione esplicita per DB remoti: `OLIVE_DB_AUTHORIZED=<nome db>` (migrate, seed, upgrade), più `OLIVE_DB_RESET_AUTHORIZED` per il reset; test solo su DB locale `*_test` | Scelta implementativa, da confermare | — |
| DEC-008 | M00–M01 | Mapping categorie fondiarie §3: confronto prima per età poi per superficie, parità verso l'inferiore | Da confermare | — |
| DEC-009 | M00–M01 | I 90 null non elencati in `pending_notes` sono «non applicabili» (`optional()` → null, `param()` → errore) | Da confermare per slice | — |
| DEC-010 | M00–M01 | `packages/simulation/q.ts` (script di debug non referenziato) candidato REMOVE | Da approvare | — |
| DEC-013 | M03 | Ranghi di priorità degli eventi v3.5.22 (output < completamenti < pagamenti < aggiornamenti < chiusura < apertura < vacanza < partenze); barriere solo chiusura/apertura annata | Scelta implementativa, da confermare | — |
| DEC-016 | M03 | Con `API_ENGINE=3.5.22` si registrano solo le rotte 3.5.22; il web decide shell/legacy da `health.engine` | Scelta implementativa, da confermare | — |
| DEC-018 | M03 | Dashboard/shell leggibili appena scelto lo starter (il tutorial gira sulla dashboard reale); mutazioni di dominio restano bloccate | Scelta implementativa, da confermare | — |
| DEC-019 | M03 | Conteggio storico del prezzo marginale = acquisti personali storici dello SKU prima dell'acquisto corrente | Da confermare | — |
| DEC-020 | M03 | Saturazione S = ettari controllati dopo l'acquisto / area nominale del distretto (può superare 1); cap aziendale `land.company_area_cap`; `direct_crop_cap` «non valutabile» finc… | Da confermare | — |
| DEC-021 | M03 | Commissione fondiaria capitalizzata nel conto 1500 insieme al terreno | Da confermare | — |
| DEC-022 | M03 | Età biologica derivata (età d'acquisto + stagioni trascorse); `age_health_risk` letto come [età_da, moltiplicatore]; stato agronomico persistito senza riscritture | Da confermare | — |
| DEC-023 | M03 | Mappa distretti schematica (il Balance non ha coordinate); IsoMap legacy non riusata | Da confermare | — |
| DEC-036 | M04 | Ammortamento: edifici 30 annate, serbatoi vita in annate, macchine per uso (capex·work_h/life_work_h); manutenzione automatica serbatoi | Provvisoria (proprietario) 2026-12-01 | — |
| DEC-038 | M04 | Silos e inox attivi all'acquisto (nessuna durata d'installazione nel registro) | Provvisoria (proprietario) 2026-12-01 | — |
| DEC-039 | M04 | Revisione solo al livello 10, costo capitalizzato, senza durata | Provvisoria (proprietario) 2026-12-01 | — |
| DEC-040 | M04 | `companies.player_level` = 1 fino a M09 | Provvisoria (proprietario) 2026-12-01 | — |
| DEC-042 | M04 | Blend in serbatoio vuoto; conservazione inox ordinaria; servizio capitalizzato | Provvisoria (proprietario) 2026-12-01 | — |
| DEC-043 | M04 | Affitto: canone anticipato a ogni annata, debito fornitori se manca cassa, disdetta a produzione vuota, deposito restituito | Provvisoria (proprietario) 2026-12-01 | — |
| DEC-044 | M04 | Conti 1300 depositi cauzionali e 5200 canoni | Provvisoria (proprietario) 2026-12-01 | — |
| DEC-046 | M04 | Maturazione alla raccolta dalla finestra `mature_h` [108,144]: verde/precoce, invaiata/ottimale, nera/tardiva | Interpretazione, da approvare | — |
| DEC-048 | M04 | Coda: capienza d'uscita prenotata al conferimento, rifiuto atomico senza capienza; un lavoro per famiglia e sede | Interpretazione, da approvare | — |
| DEC-049 | M04 | Vasche assegnate per cultivar, calibro e maturazione (prima parziali compatibili); una campagna per vasca per annata | Interpretazione, da approvare | — |
| DEC-050 | M04 | Crivellatura: costo CR + lavaggio/selezione `mensa.wash_selection_eur_kg` | Interpretazione, da approvare | — |
| DEC-051 | M04 | Secondarie: uscita nella stessa vasca, percorsi da `recipe_paths`, olio dagli inox al costo storico | Interpretazione, da approvare | — |
| DEC-052 | M04 | Californiana: WIP non commerciabile; CF→ST preventivabile, autorizzazione bloccata fino a M05 | Interpretazione, da approvare | — |
| DEC-053 | M04 | Molitura: resa per maturazione limitata a [0,08; 0,28], 0,916 kg/L, filtro 0,04 €/L facoltativo, lotto con salute, attesa e condizione frantoio | Interpretazione, da approvare | — |
| DEC-054 | M04 | Travaso solo tra serbatoi dello stesso tipo, 0,01 €/kg o €/L capitalizzato, istantanea di qualità invariata; fusti/IBC con M05 | Interpretazione, da approvare | — |
| DEC-056 | M04 | Fine vita: ore strutturali limitate alla vita (macchine), età in annate inclusa quella d'acquisto (serbatoi); asset in sede senza produrre | Interpretazione, da approvare | — |
| DEC-057 | M04 | Dismissione solo a fine vita, serbatoi vuoti, residuo a costo una volta, rottamazione 0 | Interpretazione, da approvare | — |
| DEC-058 | M04 | Sostituzione: prezzo tecnico al livello senza premio, contatore storico invariato, 24 h reali, diritto monouso | Interpretazione, da approvare | — |
| DEC-061 | M05 | Credito e minimi fornitore pending: liquidità propria prenotata all'ordine, pagamento alla consegna, nessun minimo | Interpretazione, da approvare | — |
| DEC-062 | M05 | Packaging: prezzo base × fascia fornitore come costo a destino; nessun costo di tratta senza matrice | Interpretazione, da approvare | — |
| DEC-063 | M05 | Sconto packaging per SKU sull'ordine (nodi del registro), mai cumulato; nessuno sconto per fusti e IBC | Interpretazione, da approvare | — |
| DEC-064 | M05 | Posti pallet per SKU (ceil), prenotazione del solo aumento all'ordine, occupazione alla consegna; fusti e IBC fuori dal magazzino | Interpretazione, da approvare | — |
| DEC-066 | M05 | Stati merci: disponibile, riservato, in lavorazione, in transito (ordini non ancora lotti) | Interpretazione, da approvare | — |
| DEC-067 | M05 | Scadenze mensa: sconto per mese iniziato oltre soglia, scadenza blocca l'uso, scarto contabile manuale una volta | Interpretazione, da approvare | — |
| DEC-068 | M05 | Distinta IM/CF con costo storico FIFO dalle scorte reali; autorizzazione ancora bloccata da P0-18 | Interpretazione, da approvare; autorizzazione sbloccata dall | P0-18 |
| DEC-070 | M05 | Olio confezionato: dark_bottle/tin/drum_ibc; mensa: chiavi di format_expiry_month per formato e referenza, limite più breve | Interpretazione, da approvare; verificata 2026-12-01 (decorr | — |
| DEC-072 | M05 | Confezionamento: una linea per famiglia con coda, confezioni intere, posti netti per lotto, contenitore svuotato = sporco | Interpretazione, da approvare | — |
| DEC-073 | M06 | Tratte eseguibili: solo fresco nello stesso distretto finché P0-09 è pending | Interpretazione, da approvare | P0-09 |
| DEC-074 | M06 | Ricavo e COGS alla partenza, incasso immediato; conti per famiglia, residuo del contenitore ceduto nel COGS | Interpretazione, da approvare | — |
| DEC-075 | M06 | Fee merce a carico del venditore; trasporto a carico del compratore, capitalizzato nel lotto | Interpretazione, da approvare | — |
| DEC-076 | M06 | Un lotto per offerta, una offerta attiva per lotto, unità minima per tipo di merce, acquisto parziale per multipli | Interpretazione, da approvare | — |
| DEC-077 | M06 | Contenitore ceduto (proprietà e residuo al compratore) o a rendere (custodia presso la controparte, obbligo alla consegna) | Interpretazione, da approvare | — |
| DEC-078 | M06 | Reso del contenitore a rendere: slot giovedì 20:00 UTC dopo lo svuotamento, trasporto del compratore via preventivo, altrimenti bloccato | Interpretazione, da approvare | — |
| DEC-079 | M06 | Anti-wash provvisorio: bloccati auto-scambio e aziende con membri comuni | Interpretazione, da approvare | — |
| DEC-080 | M06 | Nessun TTL del preventivo; revalidazione del totale al commit (QUOTE_EXPIRED) | Interpretazione, da approvare | — |
| DEC-081 | M06 | UI M06-S01: OE-005/023/024; OE-075/076 come azioni bloccate dichiarate con API operative | Interpretazione, da approvare | — |
| DEC-082 | M06 | Stub di trasporto solo nei test (VITEST), inerte in produzione | Interpretazione, da approvare | — |
| DEC-083 | M06 | Nessuna offerta NPC finché P0-12 è pending; formula di equilibrio non collegata | Interpretazione, da approvare | P0-12 |
| DEC-094 | M06 | Impianti industriali non all'asta: trasporto e reinstallazione senza P0-09 né costi di installazione | Interpretazione, da approvare | P0-09 |
| DEC-099 | M06 | Vincoli dell'acquirente (limite sedi, livelli sbloccati) al rilancio e alla chiusura; HQ se assente | Interpretazione, da approvare | — |
| DEC-100 | M06 | Il miglior offerente non rilancia su sé stesso | Interpretazione, da approvare | — |
| DEC-101 | M06 | Nessun anti-snipe per le aste di asset (§12 solo commesse) | Interpretazione, da approvare | — |
| DEC-102 | M07 | Reputazione non ancora tracciata: commercial.rep_initial fino al CRM | Interpretazione, da approvare | — |
| DEC-103 | M07 | Brand e awareness 0 in S01: Premium e Luxury non idonei | Interpretazione, da approvare | — |
| DEC-104 | M07 | Referenza attivabile solo con prodotto reale libero; il catalogo non riserva né vende | Interpretazione, da approvare | — |
| DEC-105 | M07 | Domanda solo come intervallo per tipo di cliente finché P0-15 è pendente; un bacino per distretto | Interpretazione, da approvare | P0-15 |
| DEC-106 | M07 | Fattore geografico: valore scelto dal giocatore tra quelli del registro, livelli da nominare (MIG-DISC-24) | Interpretazione, da approvare | MIG-DISC-24 |
| DEC-107 | M07 | channel_commission del Master = packaging.commission del Balance (MIG-DISC-25) | Interpretazione, da approvare | MIG-DISC-25 |
| DEC-108 | M07 | «Fuori stagione» = annata dell'appezzamento non avviata (nessun passaggio, nulla raccolto); «raccolto chiuso» = raccolta completata, poi annata chiusa alla raccolta anche per l'… | Interpretazione della regola approvata, da confermare | — |
| DEC-109 | M07 | Terreno: verifiche a pubblicazione e chiusura; in asta nessuna lavorazione, rinnovo o impianto | Interpretazione, da approvare | — |
| DEC-110 | M07 | Cessione terreno: storno 1500/1510/fondo e 4950/5950; costo acquirente ripartito su terreno, irrigazione e rinnovi per valori di libro; base nulla al terreno, segnalata | Interpretazione, da approvare | — |
| DEC-111 | M07 | Impianto irriguo ceduto: costo fisico immutabile (base della manutenzione), ammortamento sul costo dell'acquirente e vita residua | Interpretazione, da approvare | — |
| DEC-112 | M07 | Capienza CRM = somma degli uffici delle sedi attive (HQ inclusa) | Interpretazione, da approvare | — |
| DEC-113 | M07 | Assunzione agenti bloccata finché P0-15 è sospeso (nessun costo senza effetti) | Interpretazione, da approvare | P0-15 |
| DEC-114 | M07 | Riserve B2B: riallocazione completa a ogni accettazione, riordino e nuovo output; lotti FEFO/FIFO; copertura parziale riservata | Interpretazione, da approvare | — |
| DEC-115 | M07 | Penalità B2B mostrate, non registrate automaticamente in S02 (nessuna spedizione possibile, P0-09); registrazione con OE-085 | Interpretazione, da approvare | P0-09 |
| DEC-117 | M07 | Clienti e offerte B2B vuoti in produzione; `origin = 'test_fixture'` solo in test e fixture dichiarate | Interpretazione, da approvare | — |
| DEC-119 | M07 | Bacino: privati in tre coorti con `headcount`, B2B individuali; generazione per distretto al primo uso, deterministica e idempotente | Interpretazione, da approvare | — |
| DEC-120 | M07 | Domanda per annata piena a ogni annata, senza riporto; consumo idempotente per fonte | Interpretazione, da approvare | — |
| DEC-121 | M07 | Fabbisogno impegnato all'accettazione B2B (intero o blocco `CUSTOMER_NEED_EXHAUSTED`), lock sulla riga annuale | Interpretazione, da approvare | — |
| DEC-122 | M07 | Gruppo di aggregazione referenza#canale#distretto#Qmin#contratto, finestra 24 h dal primo ordine, esito senza arrotondamento | Interpretazione, da approvare | — |
| DEC-125 | M07 | Vendita al tick del centro sulla domanda delle coorti dei privati, condivisa con l'e-commerce; 1110 e riscossione senza secondo ricavo | Interpretazione, da approvare | — |
| DEC-126 | M07 | Un centro per sede; stock in ubicazione `retail_center` con capienza dal livello | Interpretazione, da approvare | — |
| DEC-127 | M07 | Ammortamento lineare a chiusura d'annata (30 annate in proprietà, durata residua in affitto); gestione su cassa o debito `retail_opex` | Interpretazione, da approvare | — |
| DEC-128 | M07 | Fine locazione: residuo a 5950, stock al magazzino della sede; cantiere in corso → prenotazione liberata | Interpretazione, da approvare | — |
| DEC-129 | M07 | S03: fiere, BIO/DOP e certificazioni astratte consultabili con preventivi dal registro, conferme bloccate con motivo | Interpretazione, da approvare | — |
| DEC-130 | M08 | Commissione HoReCa con l'aliquota `packaging.commission.HoReCa_agent` (stessa corrispondenza del catalogo) | Interpretazione, da approvare | — |
| DEC-131 | M08 | Commissioni all'incasso su 5450 (codice legacy «Commissioni di mercato»); commissione venditore M06 da 5100 a 5450 (aliquota P2P 0%) | Da approvare | — |
| DEC-132 | M08 | Chiusura d'annata con istantanee immutabili (saldi e flussi cumulati), nessuna scrittura di chiusura; prospetti d'annata come differenze | Da approvare | — |
| DEC-133 | M08 | Rendiconto a metodo diretto con priorità investimento > finanziamento > imposte > vendite > acquisti > altro | Da approvare | — |
| DEC-134 | M08 | Indicatori con definizioni contabili standard, senza soglie | Da approvare | — |
| DEC-135 | M08 | Finalità → prodotto di credito; `grove_renewal` senza prodotto (bloccato) | Da approvare | — |
| DEC-140 | M08 | Commissioni per competenza: 5450/2300 alla fatturazione, incasso 1000 + 2300 / 1100; crediti anteriori in regime S01; 2300 = codice legacy «Servizi maturati da pagare» | Correzione richiesta dal proprietario, scritture da approvar | — |
| DEC-141 | M08 | Nuovo conto 5750 «Oneri finanziari» (5700 è R&D nel piano 3.5.22); interessi nei flussi di finanziamento | Da approvare | — |
| DEC-142 | M08 | Finanziamento: impegno nel cap, quota propria prenotata sulla liquidità propria, erogazione al fornitore al completamento, rate per annata reale, ultima rata di chiusura | Da approvare | — |
| DEC-143 | M08 | Rata non pagabile: scaduta, un tentativo a fine grace, poi scaduta per M08-S03; pagamento su richiesta; nessuna mora | Da approvare | — |
| DEC-144 | M08 | Rimborso anticipato: residuo + rate scadute + interessi pro rata (v3.5.21) + penale da parametro (0) | Da approvare | — |
| DEC-147 | M08 | Composizione della previsione OE-089 (solo flussi contrattuali datati; retail su richiesta a parte; prenotazioni già dedotte; canone e deposito all'apertura d'annata) | Da approvare | — |
| DEC-150 | M08 | Servizio del debito dell'annata = rate dei contratti in essere con scadenza nell'annata successiva (S e DSCR prospettico) | Da approvare | — |
| DEC-151 | M08 | Obbligazioni della puntualità: rate, imposte, debiti fornitori a scadenza; finestra dall'annata corrente − rolling_annate | Da approvare | — |
| DEC-152 | M08 | Stati del credito: tensione entro la grace, insolvente oltre, ristrutturazione con piano; nuovo credito bloccato in insolvenza, ristrutturazione e insolvenza grave | Da approvare | — |
| DEC-153 | M08 | Insolvenza grave sul PN contabile positivo (rivista in M09-S01, prima patrimonio prudenziale) e CCC per PN contabile negativo; timer persistito e ricontrollato ogni ora reale; C… | Da approvare | — |
| DEC-154 | M08 | Piano di rientro su richiesta dopo la grace: sole rate bancarie, durata nell'intervallo, tasso configurato, nessuna scrittura; garanzia trasferita al piano | Da approvare | — |
| DEC-155 | M08 | Interessi delle rate scadute rilevati per competenza alla scadenza (5750/2100) | Da approvare | — |
| DEC-156 | M08 | Finanziamento richiesto nella conferma di sette acquisti; inox, macchine agricole, usato all'asta e costruzione nuova sede non integrati | Da approvare | — |
| DEC-157 | M08 | Cessione dei beni gravati bloccata fino all'estinzione del finanziamento | Da approvare | — |
| DEC-158 | M08 | Startup senza annate chiuse: DSCR non dimostrabile, rifiuto; procedura sui flussi contrattuali certi proposta | Da approvare | — |
| DEC-159 | M08 | Vita utile residua: edifici e silos/inox in annate; macchine a ore senza limite in annate (MIG-DISC-35) | Da approvare | MIG-DISC-35 |
| DEC-160 | M08 | buySite: blocco della liquidità prima del controllo d'idempotenza | Da approvare | — |
| DEC-161 | M08 | Approvazioni test_fixture eliminate; un solo percorso di approvazione (regole); conferma generica rinviata all'acquisto | Da approvare | — |
| DEC-162 | M08 | Snapshot anteriori alla 3.5.22.10: rating statico, credito non attivabile, credito fornitori sul PN contabile | Da approvare | — |
| DEC-163 | M09 | Avvio di una ricerca solo con centro proprio attivo (slot e livello massimo dal centro); senza P0-10 nessun avvio in produzione | Da approvare | P0-10 |
| DEC-164 | M09 | Rata a inizio annata di ricerca dalla liquidità disponibile, nessuna prenotazione delle rate future; pausa alla rata non pagabile; ripresa su richiesta con slittamento delle sca… | Da approvare | — |
| DEC-165 | M09 | Rata = costo/annate arrotondata per difetto, l'ultima riconcilia | Da approvare | — |
| DEC-166 | M09 | Opex del centro alla chiusura d'annata (5700), annata intera | Da approvare | — |
| DEC-167 | M09 | Ricerca e opex del centro su 5700, flussi operativi, mai capitalizzati né finanziabili | Da approvare | — |
| DEC-168 | M09 | Livello massimo dei manager = livello dell'ufficio HQ (≤ 6); senza HQ nessun manager | Da approvare | — |
| DEC-169 | M09 | Costo amministrativo di base calcolato e mostrato, non addebitato; inefficienza del solo CEO sulle sedi attive | Da approvare | — |
| DEC-170 | M09 | Abbandono della ricerca non implementato | Da approvare | — |
| DEC-171 | M09 | Garanzia in asta attiva non ammissibile (preventivo ed erogazione) | Da approvare | — |
| DEC-172 | M09 | Centro di ricerca come componente di una sede di proprietà: terreno su 1500, capex su 1520 ammortizzato a ogni chiusura, nessuna manutenzione edifici; sede con centro non cedibile | Da approvare | — |
| DEC-173 | M09 | Lavori del centro un livello per volta, prenotazione integrale e pagamento al completamento, non finanziabili | Da approvare | — |
| DEC-174 | M09 | Costi d'annata di centro e management non pagabili → debito operativo nel sottoregistro | Da approvare | — |
| DEC-175 | M09 | Retrofit IN: linea ferma, prenotazione e capitalizzazione, ore/età/usura invariate, benefici IN solo sulla macchina dopo il completamento (costi diretti CR/FR) | Da approvare | — |
| DEC-176 | M09 | Management: base eleggibile A × peso del ruolo, metriche per ruolo, CHRO non misurato, addebiti d'annata su 5300; sinergia CEO e benefici COO/CMO/CHRO non applicati | Da approvare | — |
| DEC-177 | M09 | XP: B2B ~~alla partenza~~ alla consegna confermata (corretta 2026-12-08 su indicazione del proprietario, DEC-183) e vendita diretta, VA netto di commissioni e costo esterno per … | Corretta; testo aggiornato da approvare | — |
| DEC-178 | M09 | Fido: conto 2150, usi integrati, rientro dagli incassi, interessi e revisione annua; saturazione inattiva | Da approvare | — |
| DEC-179 | M09 | Flussi contrattuali netti della procedura startup | Da approvare | — |
| DEC-180 | M09 | Vita finanziabile a ore da istantanee annue per macchina | Da approvare | — |
| DEC-181 | M09 | Vendita di bene gravato: integrazione prenotata, ricalcolo alla chiusura, asta nulla se scoperta, estinzione e liberazione contestuali | Da approvare | — |
| DEC-183 | M10 | B2B: ricavo alla partenza, XP alla consegna confermata, idempotente | Da approvare (attua l'indicazione del proprietario) | — |
| DEC-184 | M10 | Membro operativo compatibile e membri economici reali (presenza nel distretto verificata al momento) | Da approvare | — |
| DEC-185 | M10 | Costituzione a carico del fondatore su 5850, non conferita al fondo | Da approvare | — |
| DEC-187 | M10 | Cooldown 168 h dall'ammissione all'uscita e dall'uscita alla nuova adesione | Da approvare | — |
| DEC-188 | M10 | Anti-snipe: proroga di `anti_snipe_min` entro il tetto `anti_snipe_max_min` | Da approvare | — |
| DEC-189 | M10 | Quote immutabili; ingresso prenotato e versato all'ammissione; annuale alla chiusura, arretrata senza debito se senza liquidità | Da approvare | — |
| DEC-190 | M10 | Conferimenti solo da siti del distretto, unità logistiche intere; fresco non conferibile | Da approvare | — |
| DEC-191 | M10 | Riparto per unità, arrotondamenti per difetto, centesimi per resto maggiore | Da approvare | — |
| DEC-192 | M10 | Contabilità della commessa (partenza, consegna confermata, garanzia persa); nessun rientro del fido dagli incassi consortili | Da approvare | — |
| DEC-193 | M10 | Regole d'asta: decimali, passo, nessun rilancio su sé stessi, riserva segreta non esposta | Da approvare | — |
| DEC-194 | M10 | Commessa coperta ferma per P0-09; alla scadenza senza partenza fallisce | Da approvare | P0-09 |
| DEC-195 | M10 | Commesse `test_fixture` solo per test e prove isolate, senza rotta API | Da approvare | — |
| DEC-196 | M10 | Conto 5850 costo operativo, fuori dalla metrica CFO | Da approvare | — |
| DEC-197 | M10 | Scadenza dall'istante di chiusura dell'asta, provvisoria alla pubblicazione | Da approvare | — |
| DEC-198 | M10 | Conferimento solo di lotti non scaduti e con Q ≥ minimo alla scadenza; trasporto con P0-09 | Da approvare | P0-09 |
| DEC-200 | M10 | Decadenza con evento offline per seggio; uscita o decadenza a consiglio completo = seggio vacante | Da approvare | — |
| DEC-202 | M10 | Il cambio di consiglio non tocca offerte, garanzie, commesse, conferimenti | Da approvare (attua l'indicazione) | — |
| DEC-204 | M10 | Donazioni dalla liquidità propria libera, 5850 causale separata, XP senza tetto, nessun XP aziendale | Da approvare | — |
| DEC-205 | M10 | Saturazione misurata alla revisione annuale sul concesso in vigore; ≥ 80% satura; persistenza per revisioni consecutive | Da approvare | — |
| DEC-207 | M10 | Variazioni del concesso, riduzione del cap, insolvenza e piani attivi | Da approvare | — |
| DEC-208 | M10 | Rientro del fido dagli incassi consortili alla consegna confermata, senza somme prenotate | Da approvare (attua l'indicazione) | — |
| DEC-209 | M10 | OE-036 in consultazione; OE-094 incorporata in OE-035 | Da approvare | — |
| DEC-212 | M11-S01 | Voto segreto anche nel database: registro dei votanti separato dal conteggio per candidato; secondo voto sempre rifiutato | Da approvare | — |
| DEC-213 | M11-S01 | Anzianità di adesione = ammissione dell'adesione attiva | Da approvare | — |
| DEC-214 | M11-S01 | Accesso effettivo: login, presenza all'apertura e alla navigazione (≤ 5 min), comandi non GET; mai letture GET | Definizione approvata; meccanismo da approvare | — |
| DEC-219 | M11-S01 | Fattibilità: commesse aperte consumano per prime (asta: ogni consorzio idoneo; aggiudicate: vincitore), nuove in ordine | Criterio approvato; allocazione da approvare | — |
| DEC-221 | M11-S01 | Guardie d'attivazione della vacanza, incluse forniture in consegna e resi di contenitori | Da approvare | — |
| DEC-225 | M11-S01 | Sessioni: elenco e revoca delle sole proprie | Da approvare | — |
| DEC-226 | M11-S02 | Classificazione degli eventi: solo gli interni sospendibili (elenco esplicito), il resto prosegue; evento interno creato in vacanza nasce sospeso | Da approvare | — |
| DEC-227 | M11-S02 | Stipendi dei manager e affitti: obblighi verso terzi, proseguono in vacanza | Da approvare | — |
| DEC-228 | M11-S02 | Guardie aggiuntive della vacanza: passaggi agricoli in esecuzione, lavorazioni industriali in coda o in corso | Da approvare | — |
| DEC-229 | M11-S02 | Età congelata con `agri_plot_state.paused_annate` (identità immutabile); potatura e rinnovo slittano; vita dei serbatoi slitta | Da approvare | — |
| DEC-230 | M11-S02 | Chiusura d'annata in vacanza: niente chiusura biologica, ammortamenti, manutenzioni, costi retail e R&D; proseguono quote, imposte, stipendi, affitti, rating, fido, chiusura con… | Da approvare | — |
| DEC-231 | M11-S02 | Passaggi autorizzati: slittati della durata effettiva, falliti fuori finestra con rilascio di risorse e riserve, materiali conservati | Da approvare | — |
| DEC-232 | M11-S02 | Riallineamento di `slot_done` al calendario senza crescita retroattiva | Da approvare | — |
| DEC-233 | M11-S02 | Perdita alimentare al rientro al costo storico Dr 5800 / Cr 1200, contenitori svuotati una volta, materiali conservati | Da approvare | — |
| DEC-234 | M11-S02 | In vacanza comandi rifiutati (`VACATION_ACTIVE`); ammessi letture, presenza, rientro, presa visione, sessioni, logout | Da approvare | — |
| DEC-235 | M11-S02 | Budget: finestra mobile che termina alla fine della nuova vacanza; ore a 4 decimali; attivabile adesso al minuto | Da approvare | — |
| DEC-236 | M11-S02 | Rientro anticipato immediato e automatico offline (`VACATION_END`), idempotenti; esito persistito e presa visione | Da approvare | — |
| DEC-237 | M11-S02 | Avvisi d'inattività: catena `ACCOUNT_INACTIVITY_CHECK` per periodo, unicità (utente, periodo, giorno), azzerati da un accesso effettivo | Da approvare | — |
| DEC-238 | M11-S02 | Premium amministrativo: servizio/script con attore `admin:`, audit, nessuna rotta API; revoca non retroattiva | Da approvare | — |
| DEC-239 | M11-S02 | Premium: programmazione di trattamenti e potature delle annate successive entro l'orizzonte, stessi costi; raccolte, irrigazione e industria esclusi | Da approvare | — |
| DEC-240 | M11-S02 | Fido: scadenza a +24 h dall'innesco con evento dedicato; `CHOICE_EXPIRED`; conversione automatica idempotente; utilizzato zero = nessun piano; lock cassa → fido | Da approvare | — |
| DEC-241 | M11-S02 | Proposta di liquidazione delle aziende inattive in tre fasi e per categoria, decisioni L-1…L-13 | Da esaminare (nessuna implementazione) | — |

DEC superate, sostituite o risolte da altre (escluse): DEC-124, DEC-011, DEC-047, DEC-059, DEC-065, DEC-097, DEC-136, DEC-145, DEC-186, DEC-199, DEC-201, DEC-206, DEC-210, DEC-220, DEC-223, DEC-224.
