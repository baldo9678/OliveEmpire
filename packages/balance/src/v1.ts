/**
 * Catalogo di bilanciamento versionato — versione 1.
 *
 * Fonte: Olive_Empire_Manuale_Claude_v1.2.md (25/11/2026).
 * Ogni blocco riporta la classificazione del manuale:
 *   R = requisito concordato (non modificabile senza autorizzazione)
 *   B = bilanciamento iniziale (parametro, da verificare con simulazioni)
 *   I = implementazione proposta
 * Nessun valore qui è un dato di mercato reale.
 *
 * Tutti i numeri decimali sono stringhe per essere caricati in Decimal.js / NUMERIC
 * senza passare per float.
 */

export const BALANCE_VERSION = '2.24.0';

/** Changelog delle versioni di bilanciamento (§23: modifiche ai parametri B con changelog). */
export const BALANCE_CHANGELOG = [
  { version: '1.0.0', notes: 'Catalogo iniziale dal manuale v1.2 (fondamenta).' },
  { version: '1.1.0', notes: 'Milestone 2: clima regionale per fase, rischi e malattie, trattamenti, specifiche delle lavorazioni contoterzi, metodi di raccolta, buffer di campo, deterioramento, mercato ufficiale olive, uliveti radicati.' },
  { version: '1.3.0', notes: 'Milestone 3: fabbricati €/m², macchine §9, prodotti, processi industriali (crivellatura, molitura, deamarizzazione, fermentazione, imbottigliamento, trasferimento), rese §10. Piante da vivaio: nessun frutto nell’annata d’impianto (decisione del proprietario).' },
  { version: '1.4.0', notes: 'Milestone 4: mercato secondario (commissione 0,5%), prezzi fondamentali dei semilavorati, NPC fornitori e grossisti per regione Alpha, packaging per fascia, SKU e campagne, livelli della rete commerciale, commesse NPC con segmenti e canali, calendario premium 14 giorni, conto 5450.' },
  { version: '1.5.0', notes: 'Milestone 5 (finanza): imposta al 20% dell’utile imponibile per decisione del proprietario, riporto perdite 5 annate, chiusura d’annata, ammortamenti per cespite, regola di Taylor e shock macro, prestiti con rating, stati di crisi e ristrutturazione.' },
  { version: '1.6.0', notes: 'Milestone 5 (ampiezza): perimetro Beta con sei regioni e otto cultivar (volumi NPC e budget di domanda ripartiti sulle regioni); famiglie schiacciate, denocciolate e patè con schiacciatrice, denocciolatrice, trituratore, miscelatore, dosatrice e tappatrice vasetti, pastorizzatore; vasetti 300 g e 180 g; certificazione BIO con conversione, mantenimento e segmento BIO nelle commesse; conto 5350.' },
  { version: '1.2.0', notes: 'Decisione del proprietario (25/11/2026): fabbisogno idrico stagionale per ettaro; pioggia e irrigazione si sommano mm per mm fino al fabbisogno; il giocatore sceglie quanto irrigare. Uliveti comprati a stagione avanzata: fruttificano nell’annata e pagano le lavorazioni standard già eseguite.' },
  { version: '2.0.0', notes: 'Integrazione aggiornamenti v2.1, v2.9 e catalogo prezzi v3.0: classi di calibro nominali, qualità per cultivar con fattori sul fresco, macchine S/M/L/XL, ricette e tempi ritarati, condite, formati al dettaglio parametrici, listino per segmento, sconti volume, domanda per 1.000 attivi, BIO/DOP, logistica a tariffa, costi strutturali e amministrazione progressiva.' },
  { version: '2.1.0', notes: 'Catalogo v3.0 §5 e §7: concimi e fitofarmaci a dose variabile per pianta con risposta a saturazione sull\'esposizione dell\'annata, eccesso e residui, modalità di somministrazione €/ha; installazione delle macchine (3–10%, ore per classe e taglia), usura per ora di lavoro, manutenzione (leggera/ordinaria/straordinaria/rigenerazione) e guasti con RNG persistente.' },
  { version: '2.2.0', notes: 'Decisione del proprietario (26/11/2026): raccolta manuale a squadra variabile, 25 kg/h per persona, manodopera per kg × (persone/12)^0,2, da 2 persone fino a 15 per ettaro (massimo 150).' },
  { version: '2.3.0', notes: 'Decisione del proprietario (26/11/2026): raccolta manuale a squadra variabile: 25 kg/h reali per addetto × 10 ore di lavoro per ora di gioco (250 kg/h di gioco), manodopera €0,22/kg invariata + €12 di costi amministrativi per addetto, da 1 addetto fino a 15 per ettaro (massimo 150).' },
  { version: '2.4.0', notes: 'Decisione del proprietario (26/11/2026): cassoni a bordo campo 2.000 kg per ettaro (prima 1.500).' },
  { version: '2.8.0', notes: 'Milestone 5 parte 2: mezzi agricoli propri dal catalogo v3.0 «Farm Asset» (trattori usato/compatto/professionale, attrezzatura potatura, trincia, atomizzatore, spandiconcime, abbacchiatore, scuotitore, scavallante) con usura, manutenzione e guasti; sbloccano la modalità «mezzi propri» per potatura, trinciatura, concimazione, trattamenti e raccolta agevolata o meccanica. Costo d’uso: manodopera × salari + materiali + carburante (decisione del proprietario); usabili su tutti gli uliveti; trattore usato al 75%.' },
  { version: '2.9.0', notes: 'Aggiornamento v3.1 (prevale su v2.9 e catalogo v3.0 dove incompatibili): silos in vetroresina multifunzione S/M/L/XL e fusti alimentari riutilizzabili 50–250 kg al posto delle vasche di trattamento e fermentazione; carico, deamarizzazione, maturazione e conservazione nello stesso contenitore con stati, pulizia e riuso; budget dei trattamenti con ripartizione analitica consumabili/lavoro/energia e fattori operativi del contenitore; schiacciatura (resa 98%) e denocciolatura solo su olive intere già trattate, a fine ciclo; banco manuale per secchielli e fusti non retail a €20/ora reale × indice salari; retail solo industriale; termosigillatrice vaschette RETAIL_TRAY_SEALER con vaschette 150/250/500 g e contoterzismo €0,20/unità.' },
  { version: '2.7.0', notes: 'Decisioni del proprietario (26/11/2026): cartoni S/M/L da 16/32/48 pezzi a €0,35/0,50/0,60, solo per i prodotti al dettaglio fino a 1 kg o 1 l, taglia scelta all’avvio; la schiacciatrice lavora olive già deamarizzate (fresche → deamarizzazione → schiacciatura → maturazione 12 h).' },
  { version: '2.6.0', notes: 'Richiesta del proprietario (26/11/2026): macchine di confezionamento e imballaggio. Riempitrice e chiuditrice secchielli, riempitrici fusti olive, fusti e taniche olio, IBC, incartonatrice (v2.9 §2.3) e termosigillatrice vaschette (B proposta). Formati: vaschette 300/500 g, secchielli 5/10/15 kg, fusti olive 50–250 kg (70% sgocciolato), taniche 10/25 l, fusti olio 50/100/200 l, IBC 1.000 l; cartoni obbligatori per bottiglie, vasetti e vaschette: con l’incartonatrice o a mano (60 cartoni/h, €0,35 a cartone).' },
  { version: '2.19.0', notes: 'Decisione del proprietario (27/11/2026, Fase 4 punto 1B): starter kit invariato, MARKET_SCALE = 10 su riferimenti del fresco, domanda finale delle commesse e acquisti dei grossisti NPC. Simulazione: mondo simmetrico a 1.000 attivi in utile per tutte le strategie, fresco ~7%.' },
  { version: '2.22.0', notes: 'v3.5.3 consolidato C3–C4: logistica (tariffe agricole €/kg e commerciali a pallet per distanza, autocarro proprio); ritenzione dell’olio per 168 h inox 0,90, climatizzato 0,95, fusti/taniche/IBC 0,85 (k = −ln r ÷ 168); conti 4950/5950 plusvalenze e minusvalenze da cessione di cespiti.' },
  { version: '2.23.0', notes: 'v3.5.5 D1: cataloghi versionati del nuovo modello (420 categorie fondiarie, 60 linee complete, 48 distretti, metodi mensa, listini olio e mensa, curve T/I/S, amministrazione progressiva); vivaio e terra nuda non più acquistabili. Prezzi operativi v3.5.3 invariati fino a D2–D4.' },
  { version: '2.24.0', notes: 'v3.5.5 D2: mercato degli appezzamenti per categoria e distretto (coorti NPC, contatori, prezzo marginale, onere 2%), rinnovo come servizio, pool starter protetto (v3.5.9), superintensivo fermo al 60% oltre 25 anni, conti 1515/1595/5960 per il premio d’espansione; capacità annua unica delle linee (v3.5.9).' },
  { version: '2.21.0', notes: 'v3.5.3 consolidato C1: catalogo di 12 cultivar (Nocellara, Bella di Cerignola, Coratina, Leccino, Picual, Arbequina, Hojiblanca, Manzanilla, Koroneiki, Tsounati, Kalamon, Chalkidiki) e 20 combinazioni; Chemlali, Biancolilla e Lecciana legacy senza relabel; quote logaritmiche di domanda; nuove regioni Italia centrale, Catalogna, Creta, Macedonia greca con hub e distanze di gioco; Tunisia solo legacy; partenza per cultivar nella regione dove è predominante; curva tradizionale fino a 95% a 100 anni; zone DOP di gioco per cultivar.' },
  { version: '2.20.0', notes: 'v3.5.3 M2: fresco k 0,010/h e cella 0,001/h × moltiplicatore del metodo (fotografia dei lotti esistenti all’attivazione); Lecciana al posto della Chemlali (legacy: nessun impianto, vivaio, NPC, commessa nuovi); compatibilità impianti (mensa solo tradizionale, intensivo/superintensivo solo olio); superintensivo resa ×2; vivaio 3…58 €/pianta; uliveto tradizionale adulto 30.000 €/ha; pagamenti clienti alla partenza, GDO +72 h; configurazione v3.5.3 nel catalogo.' },
  { version: '2.18.0', notes: 'Decisione del proprietario (27/11/2026): prezzo dell’olio per cultivar d’origine. EVO sfuso Nocellara 9,50 €/L, altre italiane 8,00, greche 5,30, spagnole/portoghesi 4,70, tunisine 3,80 (B); solo la Nocellara sale ai gradi premium (+3%) ed eccezionale (+5%); miscele = origine più bassa. Origine nella specifica del secondario, NPC con l’olio della propria regione, commesse d’olio con origine richiesta (Premium e Luxury solo Nocellara), listini confezionati in proporzione all’origine.' },
  { version: '2.17.0', notes: 'Decisioni del proprietario (27/11/2026): raccolta agevolata a squadra (N abbacchiatori × 1.050 kg/h, € 45 fissi per abbacchiatore del contoterzista, B; avviso della quota fuori finestra mensa); fido di cassa pari al 30% del fatturato più alto fra ultima annata chiusa e corrente (B), interessi 8% per annata sullo scoperto maturati ogni ora (B).' },
  { version: '2.16.0', notes: 'Decisione del proprietario (27/11/2026): la classificazione è gratuita per gli agricoltori; ogni acquirente paga solo quella di ciò che compra. Chi compra la mensa non paga il sottocrivello (salvo se compra entrambe); chi compra l’olio paga la classificazione del sottocrivello; la parte che resta all’agricoltore non la paga nessuno. Confermate le proposte del 2.15.0 (rosa 4 + 3 per livello, avviso al 10% di cassa residua, orizzonte della previsione, classificazione alla consegna senza tempo macchina).' },
  { version: '2.15.0', notes: 'M1c v3.5.1 (chiusura): rosa personale di agricoltori (4 iniziali + 3 per livello di rete oltre il primo, B) con rinnovo annuo esplicito; classificazione del sottocrivello a carico del primo stabilimento che classifica (acquirente mensa, o acquirente olio se la mensa non è convocata: tutta la massa da classificare), alla tariffa della calibratrice propria o del contoterzista; previsione di cassa e avviso di deficit prospettico prima della convocazione (T36); conferimento per calibro dai produttori della zona ritirato.' },
  { version: '2.5.0', notes: 'Decisione del proprietario (26/11/2026): dotazione iniziale di ogni giocatore oltre ai 250.000 di capitale: 10 ha di uliveto tradizionale di 30 anni con la cultivar tipica della regione e un magazzino di stoccaggio da 200 m², conferiti come capitale in natura.' },
] as const;

export const worldRules = {
  /** R §1 */ initialCapital: '250000.00',
  /** R §3 */ seasonSeconds: 604_800,
  /** R §4 */ outputTickSeconds: 1_200,
  /** R §4 */ premiumHorizonSeconds: 14 * 24 * 3_600,
  /** R — decisione del proprietario del 26/11/2026: 20% dell'utile imponibile (sostituisce il 25% B del §1/§17) */ taxRate: '0.20',
  /** B §17 */ taxLossCarryforwardSeasons: 5,
  /** B §17 — pagamento imposte entro le prime 24 h dell'annata successiva */ taxPaymentHours: 24,
  /** I §3 — la epoch deve cadere di lunedì 00:00 UTC */ epochWeekday: 1,
} as const;

/** §3 — fasi per giorno server (0 = lunedì). R per struttura, testi descrittivi. */
export const seasonPhases = [
  { day: 0, code: 'dormancy', name: 'Riposo vegetativo', activities: 'Potatura se eleggibile, manutenzione, concimazione fondo' },
  { day: 1, code: 'budbreak', name: 'Ripresa vegetativa', activities: 'Concimazione, terreno' },
  { day: 2, code: 'flowering', name: 'Fioritura/allegagione', activities: 'Monitoraggio e trattamenti compatibili' },
  { day: 3, code: 'growth', name: 'Crescita', activities: 'Irrigazione, nutrizione, rischio parassiti' },
  { day: 4, code: 'ripening', name: 'Maturazione', activities: 'Valutazione calibri, raccolta mensa' },
  { day: 5, code: 'harvest', name: 'Raccolta principale', activities: 'Mensa e olio, trasformazione' },
  { day: 6, code: 'season_end', name: 'Fine annata', activities: 'Ultime raccolte, consuntivo' },
] as const;

/** B §3 — finestre operative in giorni dall'inizio annata [start, end). */
export const operationWindows = {
  pruning: ['0', '1'],
  fertilization: ['0', '2'],
  flowering: ['1.5', '3.1'],
  irrigation: ['1', '5.5'],
  treatments: ['1', '5.7'],
  ripening: ['3.6', '6'],
  harvestTable: ['4', '5.6'],
  harvestOil: ['5', '7'],
} as const;

/**
 * §3 — priorità degli eventi alla stessa execute_at (numero minore = prima).
 * I: output e pagamenti in scadenza → chiusura annata → apertura annata → nuove partenze.
 */
export const eventPriorities = {
  OPERATION_OUTPUT_TICK: 100,
  OPERATION_COMPLETE: 110,
  FACILITY_READY: 105,
  /** Fine installazione, manutenzione o riparazione: prima dei tick allo stesso istante. */
  MACHINE_AVAILABLE: 95,
  FERMENTATION_COMPLETE: 120,
  INVOICE_DUE: 130,
  LOAN_PAYMENT: 140,
  CONTRACT_DELIVERY: 150,
  TAX_DUE: 135,
  AGRICULTURE_UPDATE: 160,
  WEATHER_UPDATE: 170,
  MARKET_PRICE_UPDATE: 180,
  SECONDARY_MATCH: 190,
  NPC_DEMAND_UPDATE: 195,
  NPC_DECISION: 198,
  NETWORK_READY: 106,
  /** v3.5.3 §13: arrivo di una spedizione (al minuto, indipendente dai tick). */
  SHIPMENT_ARRIVAL: 107,
  SEASON_CLOSE: 200,
  MACRO_UPDATE: 250,
  SEASON_OPEN: 300,
  SCHEDULED_START: 400,
} as const;
export type EventType = keyof typeof eventPriorities;

/** Eventi globali di mondo che fungono da barriera di ordinamento (I §21). */
export const barrierEventTypes: readonly EventType[] = ['SEASON_CLOSE', 'MACRO_UPDATE', 'SEASON_OPEN', 'MARKET_PRICE_UPDATE'];

/**
 * R §2 — fase del gioco. Alpha: Sicilia e Andalusia, tre cultivar. Beta: sei regioni e otto cultivar.
 * `phase` indica da quale fase la voce è disponibile; il seed abilita le voci della fase corrente.
 */
export const GAME_PHASE: 'alpha' | 'beta' = 'beta';
const PHASE_ORDER = { alpha: 0, beta: 1 } as const;
export const enabledInPhase = (item: { phase: 'alpha' | 'beta' }) => PHASE_ORDER[item.phase] <= PHASE_ORDER[GAME_PHASE];

/** B §5 — regioni. phase: perimetro in cui la regione entra (§2). */
export const regions = [
  { code: 'sicilia', name: 'Sicilia', country: 'IT', wageIndex: 100, waterRisk: 65, vocation: 'Mensa e premium', phase: 'alpha' as const, hub: [37.68, 12.79], retired: false },
  { code: 'puglia', name: 'Puglia', country: 'IT', wageIndex: 95, waterRisk: 55, vocation: 'Olio e mensa', phase: 'beta' as const, hub: [41.23, 15.98], retired: false },
  { code: 'italia_centrale', name: 'Italia centrale', country: 'IT', wageIndex: 105, waterRisk: 40, vocation: 'Olio', phase: 'beta' as const, hub: [42.95, 12.55], retired: false },
  { code: 'andalusia', name: 'Andalusia', country: 'ES', wageIndex: 90, waterRisk: 70, vocation: 'Volumi, olio e mensa', phase: 'alpha' as const, hub: [37.80, -4.30], retired: false },
  { code: 'catalogna', name: 'Catalogna', country: 'ES', wageIndex: 95, waterRisk: 60, vocation: 'Olio e alta densità', phase: 'beta' as const, hub: [41.45, 0.85], retired: false },
  { code: 'alentejo', name: 'Alentejo', country: 'PT', wageIndex: 85, waterRisk: 65, vocation: 'Alta densità', phase: 'beta' as const, hub: [38.02, -7.86], retired: false },
  { code: 'peloponneso', name: 'Peloponneso', country: 'GR', wageIndex: 80, waterRisk: 50, vocation: 'Olio e mensa premium', phase: 'beta' as const, hub: [37.04, 22.11], retired: false },
  { code: 'creta', name: 'Creta', country: 'GR', wageIndex: 78, waterRisk: 60, vocation: 'Olio', phase: 'beta' as const, hub: [35.30, 24.60], retired: false },
  { code: 'macedonia', name: 'Macedonia greca', country: 'GR', wageIndex: 82, waterRisk: 45, vocation: 'Mensa', phase: 'beta' as const, hub: [40.38, 23.44], retired: false },
  // v3.5.3 consolidato: territori europei, nessuna cultivar attiva in Tunisia. Resta per i salvataggi esistenti (asset, lotti, ledger),
  // non si apre nei nuovi mondi né per le nuove aziende.
  { code: 'tunisia', name: 'Tunisia', country: 'TN', wageIndex: 45, waterRisk: 85, vocation: 'Olio sfuso (legacy)', phase: 'beta' as const, hub: [34.74, 10.76], retired: true },
] as const satisfies ReadonlyArray<{ code: string; name: string; country: string; wageIndex: number; waterRisk: number; vocation: string; phase: 'alpha' | 'beta'; hub: readonly [number, number]; retired: boolean }>;
/** v3.5.3 consolidato — regioni nuove aperte anche nei mondi esistenti all'aggiornamento del catalogo (§11). */
export const regionsOpenedOnUpgrade: string[] = ['italia_centrale', 'catalogna', 'creta', 'macedonia'];
/** v3.5.3 consolidato — regione aperta alle nuove aziende e ai nuovi mondi. */
export const regionOpen = (r: { phase: 'alpha' | 'beta'; retired: boolean }) => enabledInPhase(r) && !r.retired;

/**
 * v3.5.3 consolidato §8 — catalogo delle 12 cultivar attive (quattro per Italia, Spagna e Grecia: due a vocazione
 * mensa e due a vocazione olio), parametri B dalla fixture `Olive_Empire_12cultivar_catalogo.csv`.
 * meanFruitWeightG contiene la MEDIANA del peso del frutto (v2.1 §8): I — il «frutto g» del catalogo è il peso medio,
 * convertito in mediana della lognormale con la sigma della cultivar (mediana = media / e^(σ²/2)).
 * Chemlali, Biancolilla e Lecciana restano solo legacy (ID e lineage storici leggibili e liquidabili, nessuna nuova
 * generazione, nessun relabel).
 */
export const fruitWeightSigma: Record<string, number> = {
  nocellara: 0.42, bella_cerignola: 0.38, coratina: 0.30, leccino: 0.28, picual: 0.30, arbequina: 0.25,
  hojiblanca: 0.35, manzanilla: 0.35, koroneiki: 0.25, tsounati: 0.28, kalamon: 0.35, chalkidiki: 0.38,
  biancolilla: 0.30, lecciana: 0.25, chemlali: 0.25,
};
/** Peso medio del frutto (g) del catalogo v3.5.3 consolidato (B). */
export const fruitWeightMeanG: Record<string, number> = {
  nocellara: 8.0, bella_cerignola: 11.0, coratina: 4.0, leccino: 3.0, picual: 3.5, arbequina: 2.0,
  hojiblanca: 5.0, manzanilla: 5.0, koroneiki: 1.5, tsounati: 3.0, kalamon: 6.0, chalkidiki: 9.0,
};
const medianOf = (code: string) => (fruitWeightMeanG[code]! / Math.exp(fruitWeightSigma[code]! ** 2 / 2)).toFixed(2);
type CultivarDef = { code: string; name: string; country: 'IT' | 'ES' | 'GR' | null; use: string; yieldKgHa: number; oilYield: string; meanFruitWeightG: string;
  nurseryMultiplier: string; phase: 'alpha' | 'beta'; allowedSystems: readonly string[]; legacy?: boolean };
export const cultivars: ReadonlyArray<CultivarDef> = [
  { code: 'nocellara', name: 'Nocellara del Belice', country: 'IT', use: 'mixed', yieldKgHa: 7000, oilYield: '0.16', meanFruitWeightG: medianOf('nocellara'), nurseryMultiplier: '1.15', phase: 'alpha', allowedSystems: ['traditional'] },
  { code: 'bella_cerignola', name: 'Bella di Cerignola', country: 'IT', use: 'table', yieldKgHa: 6000, oilYield: '0.12', meanFruitWeightG: medianOf('bella_cerignola'), nurseryMultiplier: '1.20', phase: 'beta', allowedSystems: ['traditional'] },
  { code: 'coratina', name: 'Coratina', country: 'IT', use: 'oil', yieldKgHa: 6500, oilYield: '0.22', meanFruitWeightG: medianOf('coratina'), nurseryMultiplier: '1.00', phase: 'alpha', allowedSystems: ['traditional', 'intensive'] },
  { code: 'leccino', name: 'Leccino', country: 'IT', use: 'oil', yieldKgHa: 7000, oilYield: '0.18', meanFruitWeightG: medianOf('leccino'), nurseryMultiplier: '1.00', phase: 'beta', allowedSystems: ['traditional', 'intensive'] },
  { code: 'picual', name: 'Picual', country: 'ES', use: 'oil', yieldKgHa: 7500, oilYield: '0.22', meanFruitWeightG: medianOf('picual'), nurseryMultiplier: '1.00', phase: 'beta', allowedSystems: ['intensive'] },
  { code: 'arbequina', name: 'Arbequina', country: 'ES', use: 'oil', yieldKgHa: 6000, oilYield: '0.19', meanFruitWeightG: medianOf('arbequina'), nurseryMultiplier: '0.90', phase: 'alpha', allowedSystems: ['intensive', 'superintensive'] },
  { code: 'hojiblanca', name: 'Hojiblanca', country: 'ES', use: 'mixed', yieldKgHa: 7500, oilYield: '0.18', meanFruitWeightG: medianOf('hojiblanca'), nurseryMultiplier: '1.00', phase: 'beta', allowedSystems: ['traditional', 'intensive'] },
  { code: 'manzanilla', name: 'Manzanilla', country: 'ES', use: 'table', yieldKgHa: 8000, oilYield: '0.17', meanFruitWeightG: medianOf('manzanilla'), nurseryMultiplier: '1.00', phase: 'beta', allowedSystems: ['traditional'] },
  { code: 'koroneiki', name: 'Koroneiki', country: 'GR', use: 'oil', yieldKgHa: 6500, oilYield: '0.21', meanFruitWeightG: medianOf('koroneiki'), nurseryMultiplier: '1.00', phase: 'beta', allowedSystems: ['traditional', 'intensive', 'superintensive'] },
  { code: 'tsounati', name: 'Tsounati', country: 'GR', use: 'oil', yieldKgHa: 8000, oilYield: '0.22', meanFruitWeightG: medianOf('tsounati'), nurseryMultiplier: '1.00', phase: 'beta', allowedSystems: ['traditional'] },
  { code: 'kalamon', name: 'Kalamon', country: 'GR', use: 'table', yieldKgHa: 6500, oilYield: '0.19', meanFruitWeightG: medianOf('kalamon'), nurseryMultiplier: '1.10', phase: 'beta', allowedSystems: ['traditional'] },
  { code: 'chalkidiki', name: 'Chalkidiki', country: 'GR', use: 'table', yieldKgHa: 7500, oilYield: '0.16', meanFruitWeightG: medianOf('chalkidiki'), nurseryMultiplier: '1.10', phase: 'beta', allowedSystems: ['traditional'] },
  // Legacy (v3.5.3 consolidato §8/§20): parametri storici invariati, nessun impianto, vivaio, NPC o commessa nuovi.
  { code: 'biancolilla', name: 'Biancolilla (legacy)', country: null, use: 'oil', yieldKgHa: 5500, oilYield: '0.18', meanFruitWeightG: '2.8', nurseryMultiplier: '0.95', phase: 'beta', allowedSystems: [], legacy: true },
  { code: 'lecciana', name: 'Lecciana (legacy)', country: null, use: 'oil', yieldKgHa: 6500, oilYield: '0.19', meanFruitWeightG: '1.9', nurseryMultiplier: '1.20', phase: 'beta', allowedSystems: [], legacy: true },
  { code: 'chemlali', name: 'Chemlali (legacy)', country: null, use: 'oil', yieldKgHa: 4500, oilYield: '0.21', meanFruitWeightG: '1.5', nurseryMultiplier: '0.85', phase: 'beta', allowedSystems: [], legacy: true },
];
/** v3.5.3 — cultivar per nuove produzioni (escluse le legacy). */
export const activeCultivars = () => cultivars.filter((c) => !c.legacy);

/** B §6 — sistemi d'impianto. setupCostHa esclude gli alberi. */
export const plantingSystems = [
  { code: 'traditional', name: 'Tradizionale', treesPerHa: 150, yieldMultiplier: '1', setupCostHa: '2000', fullProductionYears: 15 },
  { code: 'intensive', name: 'Intensivo', treesPerHa: 400, yieldMultiplier: '1.45', setupCostHa: '3500', fullProductionYears: 9 },
  { code: 'superintensive', name: 'Superintensivo', treesPerHa: 1600, yieldMultiplier: '2', setupCostHa: '6000', fullProductionYears: 5 },
] as const;

/** B §6 — impianto irriguo, separato. */
export const irrigationSetupCostHa = '3500';

/** B §6 — prezzi vivaio per età 1–10 (v3.5.3 §8.1: 3…58 €/pianta × cultivar) e produttività tradizionale %. */
export const nurseryPrices = [
  { age: 1, pricePerTree: '3', traditionalProductivityPct: 0 },
  { age: 2, pricePerTree: '5', traditionalProductivityPct: 0 },
  { age: 3, pricePerTree: '8', traditionalProductivityPct: 5 },
  { age: 4, pricePerTree: '12', traditionalProductivityPct: 15 },
  { age: 5, pricePerTree: '17', traditionalProductivityPct: 25 },
  { age: 6, pricePerTree: '23', traditionalProductivityPct: 35 },
  { age: 7, pricePerTree: '30', traditionalProductivityPct: 45 },
  { age: 8, pricePerTree: '38', traditionalProductivityPct: 55 },
  { age: 9, pricePerTree: '47', traditionalProductivityPct: 60 },
  { age: 10, pricePerTree: '58', traditionalProductivityPct: 67 },
] as const;

/**
 * v3.5.3 §8.1 B — prezzi per pianta degli uliveti tradizionali esistenti, derivati dal listino complessivo €/ha
 * (adulto sano 30.000 €/ha con terreno base 7.500): pianta = (complessivo − 7.500) / 150. I moltiplicatori di
 * fertilità, acqua e pendenza restano sul solo terreno (I). Interpolazione lineare.
 */
export const rootedTraditionalTreePrices = [
  { age: 1, price: '43.333333' },
  { age: 3, price: '63.333333' },
  { age: 5, price: '83.333333' },
  { age: 7, price: '103.333333' },
  { age: 10, price: '130' },
  { age: 15, price: '150' },
  { age: 20, price: '150' },
  { age: 30, price: '150' },
  { age: 40, price: '150' },
  { age: 50, price: '140' },
  { age: 60, price: '130' },
  { age: 80, price: '110' },
  { age: 100, price: '90' },
] as const;

/** B §6 — curva età (% del potenziale per ettaro), interpolazione lineare. Valori a 80 per int/super = estensioni I. */
export const ageCurve = [
  { age: 0, traditional: 0, intensive: 0, superintensive: 0 },
  { age: 2, traditional: 0, intensive: 10, superintensive: 20 },
  { age: 3, traditional: 5, intensive: 25, superintensive: 55 },
  { age: 5, traditional: 25, intensive: 65, superintensive: 100 },
  { age: 9, traditional: 60, intensive: 100, superintensive: 100 },
  { age: 10, traditional: 67, intensive: 100, superintensive: 100 },
  { age: 15, traditional: 100, intensive: 100, superintensive: 95 },
  { age: 20, traditional: 100, intensive: 100, superintensive: 80 },
  { age: 25, traditional: 100, intensive: 95, superintensive: 60 },
  { age: 35, traditional: 100, intensive: 85, superintensive: 60 },
  { age: 50, traditional: 100, intensive: 65, superintensive: 60 },
  { age: 80, traditional: 100, intensive: 30, superintensive: 60 },
  // v3.5.3 consolidato §8: tradizionale lineare fino a 95% a 100 anni. v3.5.5 §2.3: superintensivo oltre 25 anni fermo
  // al nodo finale 60% finché la coda non è calibrata (prima scendeva a 30/10/5%).
  { age: 100, traditional: 95, intensive: 30, superintensive: 60 },
] as const;

/** B §5 — terreni. Prezzo base unico (non regionale). */
export const land = {
  basePricePerHa: '7500',
  acquisitionFeeRate: '0.02',
  minHectares: 1,
  maxHectares: 30,
  fertility: [
    { code: 'low', name: 'Bassa', multiplier: '0.80' },
    { code: 'medium', name: 'Media', multiplier: '1' },
    { code: 'high', name: 'Alta', multiplier: '1.20' },
    { code: 'excellent', name: 'Eccellente', multiplier: '1.40' },
  ],
  water: [
    { code: 'none', name: 'Assente', multiplier: '0.80' },
    { code: 'medium', name: 'Media', multiplier: '1' },
    { code: 'high', name: 'Elevata', multiplier: '1.25' },
  ],
  slope: [
    { code: 'steep', name: 'Elevata', multiplier: '0.80' },
    { code: 'moderate', name: 'Moderata', multiplier: '0.95' },
    { code: 'flat', name: 'Pianeggiante', multiplier: '1.10' },
  ],
} as const;

/** B §7 — potatura biennale. */
export const pruningTypes = [
  { code: 'light', name: 'Leggera', costHa: '200', factorCurrent: '0.95', factorNext: '1.08' },
  { code: 'ordinary', name: 'Ordinaria', costHa: '350', factorCurrent: '0.85', factorNext: '1.25' },
  { code: 'intense', name: 'Intensa', costHa: '550', factorCurrent: '0.65', factorNext: '1.40' },
  { code: 'reform', name: 'Riforma', costHa: '900', factorCurrent: '0.35', factorNext: '1.45' },
] as const;
/** R §7 */ export const pruningCooldownSeasons = 2;
/** B §7 — fattori senza potatura per anni 1–6, poi floor 0,50. */
export const noPruningFactors = ['1.00', '1.00', '0.92', '0.85', '0.75', '0.65'] as const;
export const noPruningFloor = '0.50';

/** B §8 — costi lavorazioni contoterzi (manodopera inclusa, nessuno stipendio fisso). */
export const operationCosts = [
  { code: 'pruning_ordinary', name: 'Potatura ordinaria', unit: 'ha', labor: '280', materials: '10', machinery: '60', total: '350' },
  { code: 'fertilization', name: 'Concimazione', unit: 'ha', labor: '35', materials: '180', machinery: '35', total: '250' },
  { code: 'treatment', name: 'Trattamento', unit: 'ha', labor: '25', materials: '60', machinery: '15', total: '100' },
  { code: 'mulching', name: 'Trinciatura', unit: 'ha', labor: '35', materials: '5', machinery: '50', total: '90' },
  { code: 'irrigation_500m3', name: 'Irrigazione (esempio 500 m³/ha)', unit: 'ha', labor: '10', materials: '75', machinery: '15', total: '100' },
  { code: 'harvest_manual', name: 'Raccolta manuale', unit: 'kg', labor: '0.22', materials: '0.01', machinery: '0.02', total: '0.25' },
  { code: 'harvest_assisted', name: 'Raccolta agevolata', unit: 'kg', labor: '0.10', materials: '0.01', machinery: '0.04', total: '0.15' },
  { code: 'harvest_mechanical', name: 'Raccolta meccanica', unit: 'kg', labor: '0.03', materials: '0.01', machinery: '0.04', total: '0.08' },
] as const;
/** B §7 */ export const waterCostPerM3 = '0.15';
/** I §8 */ export const ownMachineryCostShare = '0.70';

/**
 * Catalogo prezzi v3.0 §9 (R nomi, B prezzi) — classi commerciali di calibro, contigue sul calibro
 * continuo (frutti/kg): ogni classe va da maxFruits della precedente (escluso) al proprio maxFruits
 * (incluso). Sotto 91 frutti/kg si aggrega al Super Mammouth. «oil» è una destinazione, non un calibro.
 * transformedFactor: fattore calibro sui prodotti trasformati (intere, schiacciate, condite, denocciolate).
 * fresh (v3.5.1 §6.5/§7): categoria commerciale del fresco del calibro. Il fresco ha due soli prezzi
 * primari (mensa/olio, `freshMarket`), indipendenti dal calibro: Superior e Small vanno all'olio.
 */
export const officialOliveCategories = [
  { code: 'super_mammouth', name: 'Super Mammouth', short: '≤100/kg', minFruits: 0, maxFruits: 100, transformedFactor: '1.50', fresh: 'table' },
  { code: 'mammouth', name: 'Mammouth', short: '101–110/kg', minFruits: 101, maxFruits: 110, transformedFactor: '1.35', fresh: 'table' },
  { code: 'super_colossal', name: 'Super Colossal', short: '111–120/kg', minFruits: 111, maxFruits: 120, transformedFactor: '1.25', fresh: 'table' },
  { code: 'colossal', name: 'Colossal', short: '121–140/kg', minFruits: 121, maxFruits: 140, transformedFactor: '1.15', fresh: 'table' },
  { code: 'giants', name: 'Giants', short: '141–160/kg', minFruits: 141, maxFruits: 160, transformedFactor: '1.05', fresh: 'table' },
  { code: 'extra_jumbo', name: 'Extra Jumbo', short: '161–180/kg', minFruits: 161, maxFruits: 180, transformedFactor: '1.00', fresh: 'table' },
  { code: 'jumbo', name: 'Jumbo', short: '181–200/kg', minFruits: 181, maxFruits: 200, transformedFactor: '0.95', fresh: 'table' },
  { code: 'extra_large', name: 'Extra Large', short: '201–230/kg', minFruits: 201, maxFruits: 230, transformedFactor: '0.90', fresh: 'table' },
  { code: 'large', name: 'Large', short: '231–260/kg', minFruits: 231, maxFruits: 260, transformedFactor: '0.85', fresh: 'table' },
  { code: 'medium', name: 'Superior / Medium', short: '261–320/kg', minFruits: 261, maxFruits: 320, transformedFactor: '0.75', fresh: 'oil' },
  { code: 'small', name: 'Small / Bullets', short: '>320/kg', minFruits: 321, maxFruits: null, transformedFactor: '0.65', fresh: 'oil' },
  { code: 'oil', name: 'Destinazione molitura', short: 'molitura', minFruits: null, maxFruits: null, transformedFactor: '1.00', fresh: 'oil' },
] as const;
export const TABLE_CALIBRES = officialOliveCategories.filter((c) => c.code !== 'oil').map((c) => c.code);
/** v3.5.1 §7 — calibri idonei alla mensa dopo la crivellatura (Super Mammouth…Large). */
export const TABLE_ELIGIBLE_CALIBRES: string[] = officialOliveCategories.filter((c) => c.fresh === 'table').map((c) => c.code);

/**
 * v3.5.1 §6.1/§6.5 (B) — mercato del fresco a due categorie. P = P_base × clamp((Q_ref/Q_norm)^0,65)
 * con riferimento per 1.000 attivi; nessun moltiplicatore di calibro o di qualità: la qualità decide
 * solo l'idoneità (mensa Q ≥ tableMinQuality, olio Q olio ≥ oilMinQuality).
 * systemLot: distribuzione latente deterministica dei calibri delle olive da mensa non crivellate
 * fornite dal sistema (produttori NPC aggregati), finché non arriva la rete NPC v3.5.1 §6.2.
 */
/**
 * Decisione del proprietario (27/11/2026, punto 1B della Fase 4): lo starter kit di 10 ha resta e si ritarano
 * riferimenti e domanda sulla sua produzione (circa 70 t per attivo). Moltiplicatore unico (B, da tarare con la
 * simulazione) su: riferimenti del fresco, domanda finale delle commesse (olio, mensa, patè) e acquisti dei
 * grossisti NPC. L'offerta dei fornitori NPC non cambia.
 */
export const MARKET_SCALE = 10;

export const freshMarket = {
  categories: [
    { code: 'table', name: 'Olive da mensa', basePrice: '2.25', referenceTonsPer1000: 8000 * MARKET_SCALE },
    { code: 'oil', name: 'Olive da olio', basePrice: '1.30', referenceTonsPer1000: 12000 * MARKET_SCALE },
  ],
  systemLot: { medianFruitWeightG: '5.5', fruitWeightSigma: '0.30' },
} as const;
export type FreshCategory = 'table' | 'oil';
/** Categoria del fresco di un codice di lotto (calibro, «oil», «table»). */
export const freshCategoryOf = (code: string | null | undefined): FreshCategory =>
  code === 'table' ? 'table' : ((officialOliveCategories.find((c) => c.code === code)?.fresh as FreshCategory | undefined) ?? 'oil');
/** Fattore calibro sui trasformati (1 per patè, olio e specifiche senza calibro). */
export const calibreFactor = (code: string | null | undefined) =>
  officialOliveCategories.find((c) => c.code === code && c.code !== 'oil')?.transformedFactor ?? '1';

/**
 * v2.9 §7.1 (R soglia Premium > 85, B altre) — classi di qualità su punteggio intero. Sotto 40 non
 * commercializzabile. v3.5.1 §6.1: la qualità non moltiplica più il prezzo del fresco.
 */
export const qualityClasses = [
  { min: 1, max: 39, code: 'unsaleable', name: 'Non commercializzabile' },
  { min: 40, max: 49, code: 'low', name: 'Bassa (solo molitura)' },
  { min: 50, max: 64, code: 'economy', name: 'Economy' },
  { min: 65, max: 75, code: 'economy_standard', name: 'Economy/Standard' },
  { min: 76, max: 85, code: 'standard_plus', name: 'Standard superiore' },
  { min: 86, max: 92, code: 'premium', name: 'Premium potenziale' },
  { min: 93, max: 100, code: 'exceptional', name: 'Eccezionale' },
] as const;
/** Punteggio intero di qualità (confine 85,5 fra 85 e 86). */
export const qualityScore = (q: number) => Math.max(0, Math.min(100, Math.round(q)));
export const qualityClassOf = (q: number) => {
  const s = qualityScore(q);
  return qualityClasses.find((c) => s >= c.min && s <= c.max) ?? qualityClasses[0];
};
export const PREMIUM_MIN_QUALITY = 86;
export const LUXURY_MIN_QUALITY = 93;

export const officialPriceParams = {
  /** B */ elasticityExponent: '0.65',
  /** B */ clampMin: '0.45',
  /** B */ clampMax: '2.50',
  /** B — epsilon come frazione di Qref */ epsilonShareOfRef: '0.01',
  /** I */ minEffectivePlayers: 100,
  /** B (non obbligatorio) */ maxChangePerUpdate: '0.08',
} as const;

/** B §16 — stato macro iniziale. */
export const macroInitial = {
  baseRate: '0.03',
  inflation: '0.02',
  growth: '0.015',
  outputGap: '0',
  demandIndex: '100',
  energyIndex: '100',
  laborIndex: '100',
  targetInflation: '0.02',
  minRate: '0.005',
  maxRate: '0.12',
  neutralRealRate: '0.01',
  maxRateChangePerSeason: '0.01',
} as const;

export type AccountType = 'asset' | 'contra_asset' | 'liability' | 'equity' | 'revenue' | 'expense';

/** R/I §17 — piano dei conti. normalSide determina il segno del saldo proiettato. */
export const chartOfAccounts: ReadonlyArray<{ code: string; name: string; type: AccountType }> = [
  { code: '1000', name: 'Liquidità', type: 'asset' },
  { code: '1100', name: 'Crediti clienti', type: 'asset' },
  { code: '1200', name: 'Materie prime', type: 'asset' },
  { code: '1210', name: 'WIP/semilavorati', type: 'asset' },
  { code: '1220', name: 'Prodotti finiti', type: 'asset' },
  { code: '1230', name: 'Packaging', type: 'asset' },
  { code: '1240', name: 'Colture in corso', type: 'asset' },
  { code: '1500', name: 'Terreni', type: 'asset' },
  { code: '1510', name: 'Uliveti/impianti', type: 'asset' },
  { code: '1520', name: 'Fabbricati', type: 'asset' },
  { code: '1530', name: 'Macchinari', type: 'asset' },
  { code: '1590', name: 'Fondi ammortamento', type: 'contra_asset' },
  // v3.5.5 §5: premio d'espansione pagato all'NPC, costo storico non recuperabile, svalutato subito; fuori da garanzie e plafond.
  { code: '1515', name: 'Premi d’espansione (costo storico)', type: 'asset' },
  { code: '1595', name: 'Svalutazione premi d’espansione', type: 'contra_asset' },
  { code: '2000', name: 'Debiti fornitori', type: 'liability' },
  { code: '2100', name: 'Debiti finanziari', type: 'liability' },
  { code: '2200', name: 'Debiti tributari', type: 'liability' },
  { code: '2300', name: 'Servizi maturati da pagare', type: 'liability' },
  { code: '3000', name: 'Capitale sociale', type: 'equity' },
  { code: '3100', name: 'Utili portati a nuovo', type: 'equity' },
  { code: '4000', name: 'Ricavi agricoli', type: 'revenue' },
  { code: '4100', name: 'Ricavi industriali', type: 'revenue' },
  { code: '4200', name: 'Ricavi prodotti finiti', type: 'revenue' },
  { code: '4300', name: 'Ricavi servizi', type: 'revenue' },
  // v3.5.3 §10: premi dei traguardi, separati dai ricavi operativi (nel patrimonio, non nel fatturato).
  { code: '4900', name: 'Premi e traguardi (non operativi)', type: 'revenue' },
  // v3.5.3 §9: cessione di macchine e mezzi (usato), fuori dai ricavi operativi.
  { code: '4950', name: 'Plusvalenze da cessione di cespiti', type: 'revenue' },
  { code: '5000', name: 'Costo del venduto', type: 'expense' },
  { code: '5100', name: 'Lavoro non capitalizzato', type: 'expense' },
  { code: '5200', name: 'Energia non capitalizzata', type: 'expense' },
  { code: '5300', name: 'Marketing', type: 'expense' },
  { code: '5150', name: 'Costi amministrativi', type: 'expense' },
  { code: '5350', name: 'Certificazioni e audit', type: 'expense' },
  { code: '5400', name: 'Logistica non capitalizzata', type: 'expense' },
  { code: '5450', name: 'Commissioni di mercato', type: 'expense' },
  { code: '5500', name: 'Manutenzione', type: 'expense' },
  { code: '5550', name: 'Costi strutturali', type: 'expense' },
  { code: '5600', name: 'Ammortamenti', type: 'expense' },
  { code: '5700', name: 'Oneri finanziari', type: 'expense' },
  { code: '5800', name: 'Imposte', type: 'expense' },
  { code: '5900', name: 'Svalutazioni/scarti/penali', type: 'expense' },
  { code: '5950', name: 'Minusvalenze da cessione di cespiti', type: 'expense' },
  { code: '5960', name: 'Svalutazione premi d’espansione', type: 'expense' },
];

/** Conti a saldo naturale "Dare" (saldo = dare − avere); gli altri: avere − dare. */
export const debitNormalTypes: readonly AccountType[] = ['asset', 'expense'];

// =====================================================================
// Milestone 2 — agricoltura (versione 1.1.0)
// =====================================================================

/**
 * I/B §7 — clima per giorno server (= fase). Valori in mm per giorno reale, cioè per ~52 giorni
 * biologici. Somme annue: Sicilia pioggia 500 / ET 760; Andalusia 440 / 805. Parametri di gioco,
 * non dati climatici reali.
 */
export const regionClimate: Record<string, { rainMmPerDay: readonly number[]; etMmPerDay: readonly number[] }> = {
  sicilia: { rainMmPerDay: [150, 90, 50, 10, 20, 80, 100], etMmPerDay: [40, 90, 140, 200, 160, 80, 50] },
  puglia: { rainMmPerDay: [140, 85, 50, 15, 25, 85, 100], etMmPerDay: [35, 85, 130, 190, 150, 75, 45] },
  andalusia: { rainMmPerDay: [130, 80, 45, 5, 15, 70, 95], etMmPerDay: [40, 95, 150, 215, 170, 85, 50] },
  alentejo: { rainMmPerDay: [140, 85, 50, 5, 15, 75, 100], etMmPerDay: [38, 90, 145, 210, 165, 80, 48] },
  peloponneso: { rainMmPerDay: [160, 90, 45, 10, 20, 85, 110], etMmPerDay: [38, 88, 135, 195, 155, 78, 46] },
  tunisia: { rainMmPerDay: [90, 60, 30, 3, 10, 50, 70], etMmPerDay: [45, 100, 160, 230, 180, 90, 55] },
  // v3.5.3 consolidato: nuove regioni (parametri di gioco B, non dati climatici reali).
  italia_centrale: { rainMmPerDay: [170, 110, 70, 30, 40, 110, 130], etMmPerDay: [30, 75, 120, 170, 135, 65, 38] },
  catalogna: { rainMmPerDay: [120, 85, 55, 15, 25, 80, 95], etMmPerDay: [35, 85, 135, 195, 155, 75, 45] },
  creta: { rainMmPerDay: [150, 80, 35, 3, 10, 70, 110], etMmPerDay: [42, 95, 150, 215, 170, 85, 52] },
  macedonia: { rainMmPerDay: [140, 95, 60, 25, 30, 90, 115], etMmPerDay: [30, 80, 125, 180, 140, 70, 40] },
};

/**
 * Decisione del proprietario (25/11/2026) — acqua.
 * Ogni ettaro ha un fabbisogno stagionale (pioggia + irrigazione) per fruttificare al massimo.
 * Pioggia e irrigazione contano 1:1 (1 mm su 1 ha = 10 m³) se cadono/arrivano nella finestra
 * di formazione della resa; oltre il fabbisogno l'acqua non aumenta la resa (§7: l'eccesso non premia).
 * B: valori proposti, crescono con la densità d'impianto.
 */
export const water = {
  /** m³ per ettaro per annata per la resa massima, per sistema d'impianto. */
  requirementM3PerHa: { traditional: 5500, intensive: 6500, superintensive: 7500 } as Record<string, number>,
  /** Giorni dell'annata in cui pioggia e irrigazione contano per la resa [inizio, fine). */
  accountingWindow: ['0', '5.5'],
  /** 1 mm su 1 ha = 10 m³ (§7). */ m3PerMmHa: 10,
} as const;

/**
 * Decisione del proprietario (25/11/2026) — uliveti comprati a stagione avanzata.
 * Il sistema gestisce gli uliveti di catalogo con queste lavorazioni standard; chi compra dopo il
 * giorno indicato paga la lavorazione (a costo contoterzi della regione) e riceve l'uliveto nello
 * stato colturale che ne deriva. Nessuna irrigazione: gli uliveti di catalogo non hanno impianto irriguo.
 */
export const catalogCare = [
  { code: 'fertilization', day: '0.5' },
  { code: 'mulching', day: '1.0' },
  { code: 'treatment', treatmentCode: 'copper', day: '1.6' },
  { code: 'treatment', treatmentCode: 'fly_control', day: '3.6' },
] as const;

/** I §7 — stato colturale e dinamiche orarie (per ora reale). */
export const cropDynamics = {
  initial: { nutrition: 70, health: 90, vegetativeBalance: 70, energyReserves: 50 },
  /** Punti di nutrizione persi per ora reale durante la crescita (giorni 1–6). */
  nutritionDecayPerHour: '0.30',
  /** Punti di equilibrio vegetativo persi per ora reale (competizione infestanti). */
  vegetativeDecayPerHour: '0.15',
  /** Recupero di salute per ora reale senza malattie attive. */
  healthRecoveryPerHour: '0.10',
  /** Punteggio di fertilità strutturale del suolo per classe di fertilità del terreno. */
  soilFertilityScore: { low: 55, medium: 70, high: 85, excellent: 95 } as Record<string, number>,
  /** Maturazione: da 0 a 100 tra i giorni [ripening]. */
  /** Limite Qeff ≤ 1,5 × Qpot (I §7). */ maxQeffOverQpot: '1.5',
  fClimateMin: '0', fClimateMax: '1.10',
  /** Fioritura regionale: fattore annata ~ lognormale, sigma B. */ floweringSigma: '0.08',
  /** I §6: fattore trapianto prima annata 1 − 0,025 (età − 1); seconda annata recupera metà. */
  transplantPenaltyPerYear: '0.025',
} as const;

/** B §7 — rischi. window = finestra di rischio in giorni dall'inizio annata. scope = regionale/appezzamento. */
export const cropRisks = [
  { code: 'olive_fly', name: 'Mosca dell’olivo', kind: 'disease', pBase: '0.35', lossMin: '0.05', lossMax: '0.30', window: ['3', '7'], scope: 'orchard' },
  { code: 'peacock_spot', name: 'Occhio di pavone', kind: 'disease', pBase: '0.20', lossMin: '0.03', lossMax: '0.15', window: ['0', '4'], scope: 'orchard' },
  { code: 'anthracnose', name: 'Lebbra', kind: 'disease', pBase: '0.12', lossMin: '0.05', lossMax: '0.25', window: ['4', '7'], scope: 'orchard' },
  { code: 'olive_knot', name: 'Rogna', kind: 'disease', pBase: '0.10', lossMin: '0.02', lossMax: '0.10', window: ['0', '3'], scope: 'orchard' },
  { code: 'drought', name: 'Siccità significativa', kind: 'weather', pBase: '0.25', lossMin: '0.10', lossMax: '0.40', window: ['0', '7'], scope: 'region' },
  { code: 'hail', name: 'Grandine', kind: 'weather', pBase: '0.05', lossMin: '0.10', lossMax: '0.60', window: ['3', '7'], scope: 'region' },
  { code: 'frost', name: 'Gelata', kind: 'weather', pBase: '0.04', lossMin: '0.05', lossMax: '0.40', window: ['0', '2'], scope: 'region' },
  { code: 'flowering_heat', name: 'Calore in fioritura', kind: 'weather', pBase: '0.15', lossMin: '0.10', lossMax: '0.35', window: ['1.5', '3.1'], scope: 'region' },
] as const;
export type CropRiskCode = (typeof cropRisks)[number]['code'];

/** I — malattie: incubazione e progressione in ore reali. */
export const diseaseTiming = { incubationHours: 12, progressionHours: 24 } as const;

/**
 * B — rischio regionale per evento (moltiplicatore di lambda). Per la siccità deriva dal rischio
 * idrico (water_risk/60); gli altri valgono 1 salvo indicazione.
 */
export const regionRiskMultiplier = (regionWaterRisk: number, risk: CropRiskCode): string =>
  risk === 'drought' ? (regionWaterRisk / 60).toFixed(4) : '1';

/**
 * B — suscettibilità per cultivar (1 = media). Valori di gioco, non agronomici certificati.
 * droughtTolerance riduce lo stress idrico sul fattore acqua.
 */
/**
 * fruitWeightSigma: sigma della lognormale del peso (v2.1 §8). qualityTable/qualityOil: potenziale
 * qualitativo per destinazione (v2.9 §7.2, parametri di game design).
 */
export const cultivarTraits: Record<string, { susceptibility: Partial<Record<CropRiskCode, string>>; droughtTolerance: string; tableSuitable: boolean;
  fruitWeightSigma: string; qualityTable: number; qualityOil: number }> = {
  nocellara: { susceptibility: { olive_fly: '1.30', peacock_spot: '1.10', anthracnose: '1.00', olive_knot: '1.00' }, droughtTolerance: '0.10', tableSuitable: true, fruitWeightSigma: '0.42', qualityTable: 97, qualityOil: 96 },
  bella_cerignola: { susceptibility: { olive_fly: '1.40', peacock_spot: '1.00', anthracnose: '1.10', olive_knot: '1.00' }, droughtTolerance: '0.05', tableSuitable: true, fruitWeightSigma: '0.38', qualityTable: 98, qualityOil: 85 },
  manzanilla: { susceptibility: { olive_fly: '1.20', peacock_spot: '1.10', anthracnose: '1.00', olive_knot: '1.00' }, droughtTolerance: '0.10', tableSuitable: true, fruitWeightSigma: '0.35', qualityTable: 93, qualityOil: 91 },
  kalamon: { susceptibility: { olive_fly: '1.10', peacock_spot: '1.00', anthracnose: '1.10', olive_knot: '1.00' }, droughtTolerance: '0.15', tableSuitable: true, fruitWeightSigma: '0.35', qualityTable: 96, qualityOil: 88 },
  biancolilla: { susceptibility: { olive_fly: '0.90', peacock_spot: '1.00', anthracnose: '0.90', olive_knot: '1.00' }, droughtTolerance: '0.15', tableSuitable: false, fruitWeightSigma: '0.30', qualityTable: 78, qualityOil: 97 },
  coratina: { susceptibility: { olive_fly: '0.80', peacock_spot: '1.10', anthracnose: '0.80', olive_knot: '1.00' }, droughtTolerance: '0.20', tableSuitable: false, fruitWeightSigma: '0.30', qualityTable: 80, qualityOil: 98 },
  arbequina: { susceptibility: { olive_fly: '0.90', peacock_spot: '0.80', anthracnose: '1.00', olive_knot: '1.10' }, droughtTolerance: '0.05', tableSuitable: false, fruitWeightSigma: '0.25', qualityTable: 75, qualityOil: 94 },
  // v3.5.3 consolidato B — nuove cultivar: Q potenziali dal catalogo; sensibilità ai patogeni e tolleranza alla siccità NEUTRE
  // (1,00 / 0,15) in attesa della parametrizzazione sanitaria e fenologica (§8, «da definire»), nessuna eredità da varietà eliminate.
  leccino: { susceptibility: { olive_fly: '1.00', peacock_spot: '1.00', anthracnose: '1.00', olive_knot: '1.00' }, droughtTolerance: '0.15', tableSuitable: false, fruitWeightSigma: '0.28', qualityTable: 75, qualityOil: 95 },
  picual: { susceptibility: { olive_fly: '1.00', peacock_spot: '1.00', anthracnose: '1.00', olive_knot: '1.00' }, droughtTolerance: '0.15', tableSuitable: false, fruitWeightSigma: '0.30', qualityTable: 75, qualityOil: 95 },
  hojiblanca: { susceptibility: { olive_fly: '1.00', peacock_spot: '1.00', anthracnose: '1.00', olive_knot: '1.00' }, droughtTolerance: '0.15', tableSuitable: true, fruitWeightSigma: '0.35', qualityTable: 94, qualityOil: 94 },
  koroneiki: { susceptibility: { olive_fly: '1.00', peacock_spot: '1.00', anthracnose: '1.00', olive_knot: '1.00' }, droughtTolerance: '0.15', tableSuitable: false, fruitWeightSigma: '0.25', qualityTable: 75, qualityOil: 96 },
  tsounati: { susceptibility: { olive_fly: '1.00', peacock_spot: '1.00', anthracnose: '1.00', olive_knot: '1.00' }, droughtTolerance: '0.15', tableSuitable: false, fruitWeightSigma: '0.28', qualityTable: 75, qualityOil: 95 },
  chalkidiki: { susceptibility: { olive_fly: '1.00', peacock_spot: '1.00', anthracnose: '1.00', olive_knot: '1.00' }, droughtTolerance: '0.15', tableSuitable: true, fruitWeightSigma: '0.38', qualityTable: 97, qualityOil: 89 },
  // v3.5.3 B: Lecciana — parametri propri (non ereditati dalla Chemlali), da calibrare: Q olio potenziale 96, tollerante ai patogeni principali.
  lecciana: { susceptibility: { olive_fly: '0.90', peacock_spot: '0.70', anthracnose: '0.80', olive_knot: '0.90' }, droughtTolerance: '0.45', tableSuitable: false, fruitWeightSigma: '0.25', qualityTable: 70, qualityOil: 96 },
  chemlali: { susceptibility: { olive_fly: '0.80', peacock_spot: '0.90', anthracnose: '0.90', olive_knot: '1.00' }, droughtTolerance: '0.30', tableSuitable: false, fruitWeightSigma: '0.25', qualityTable: 72, qualityOil: 92 },
};

/** B §7 — trattamenti specifici: nessun trattamento universale. */
/**
 * Catalogo v3.0 §7 (R principio, B prezzi): fitofarmaci in unità equivalenti simulate per pianta
 * (non dosi agronomiche reali). `labelDose` = dose di riferimento per pianta tradizionale;
 * `efficacy` = efficacia alla dose di riferimento; risposta a saturazione
 * efficacia(d) = efficacyMax × (1 − e^(−k·d/labelDose)) con k tale che efficacia(label) = efficacy.
 * Oltre `residueFrom` × label il raccolto perde qualità (residui); oltre `maxDoseFactor` × label la
 * dose è rifiutata (limite di sicurezza di gioco). bio: compatibile con l'agricoltura biologica.
 */
export const treatments = [
  { code: 'copper', name: 'Fitosanitario BIO (rameico)', targets: ['peacock_spot', 'olive_knot'], efficacy: '0.70', durationHours: 48, pricePerUnit: '22', labelDose: '0.012', bio: true },
  { code: 'fly_control', name: 'Contro mosca', targets: ['olive_fly'], efficacy: '0.75', durationHours: 36, pricePerUnit: '18', labelDose: '0.022', bio: true },
  { code: 'systemic_fungicide', name: 'Fungicida sistemico', targets: ['anthracnose', 'peacock_spot'], efficacy: '0.65', durationHours: 48, pricePerUnit: '15', labelDose: '0.031', bio: false },
] as const;
export const treatmentDosing = {
  /** I: efficacia massima raggiungibile con qualsiasi dose. */ efficacyMax: '0.90',
  /** B: da questa frazione della dose di riferimento in su, residui → penalità qualità. */ residueFrom: '1.5',
  /** B: punti di qualità persi per ogni dose di riferimento oltre la soglia dei residui. */ residueQualityPerLabel: 6,
  /** B: limite di sicurezza di gioco. */ maxDoseFactor: '2.5',
} as const;

/**
 * Catalogo v3.0 §7 / v2.1 §7 — concimi scelti dal giocatore: prezzo €/kg, dose in kg per pianta.
 * Risposta biologica sull'esposizione cumulativa dell'annata (mai per singola somministrazione:
 * frazionare non dà vantaggi): guadagno di nutrizione G(E) = nutritionMax × (1 − e^(−k·E)) con E in
 * kg per pianta equivalente tradizionale (dose × piante/ha ÷ 150). Il guadagno di un intervento è
 * G(E_dopo) − G(E_prima), proporzionale alla superficie lavorata. `window`: giorni d'annata in cui
 * il prodotto agisce pienamente; fuori finestra rende `offWindowShare`. L'effetto sui kg passa per la
 * nutrizione in F_management, quindi in valore assoluto è maggiore in carica (F_alt) e minore in
 * scarica, senza duplicare il fattore di alternanza. Organico: +riserve per l'annata successiva.
 * Eccesso: F_eccesso = max(min, 1 − coeff × max(0, E_tot − soglia)²) sul raccolto (v2.1 §7).
 */
export const fertilizers = [
  { code: 'organic', name: 'Concime organico', pricePerKg: '0.45', nutritionMax: 40, k: '0.7', window: ['0', '2'], bio: true, reservesPerKg: '2' },
  { code: 'mineral', name: 'Concime minerale', pricePerKg: '0.80', nutritionMax: 60, k: '0.95', window: ['0', '3'], bio: false, reservesPerKg: '0' },
  { code: 'flowering', name: 'Concime per fioritura', pricePerKg: '1.20', nutritionMax: 35, k: '1.2', window: ['1', '3.1'], bio: false, reservesPerKg: '0' },
  { code: 'growth', name: 'Concime per accrescimento', pricePerKg: '1.40', nutritionMax: 70, k: '1.0', window: ['2', '5'], bio: false, reservesPerKg: '0' },
] as const;
export type FertilizerCode = (typeof fertilizers)[number]['code'];
export const fertilizerResponse = {
  /** Piante/ha del sesto tradizionale: base dell'esposizione equivalente. */ referenceTreesPerHa: 150,
  offWindowShare: '0.5',
  excessThresholdKg: '3', excessCoeff: '0.025', excessMinFactor: '0.5',
  /** I: riserve aggiunte per kg/pianta di organico, al massimo. */ maxReservesBonus: 6,
  /** Limite di sicurezza di gioco per singolo intervento (kg/pianta equivalente). */ maxDosePerApplication: '6',
} as const;

/**
 * Catalogo v3.0 §7 (B) — modalità di somministrazione €/ha (lavoro, energia e mezzi inclusi;
 * sostituiscono le vecchie tariffe fisse). `requires`: mezzo proprio necessario (non ancora
 * acquistabile: modalità non disponibile finché non ci sono i mezzi agricoli propri).
 */
export const applicationModes = {
  fertilization: [
    { code: 'manual', name: 'Manuale', costHa: '90', capacityPerHour: '1', requires: null },
    { code: 'contractor', name: 'Contoterzi', costHa: '70', capacityPerHour: '4', requires: null },
    { code: 'own', name: 'Mezzi propri (spandiconcime)', costHa: '35', capacityPerHour: '4', requires: 'spreader' },
  ],
  treatment: [
    { code: 'manual', name: 'Manuale', costHa: '75', capacityPerHour: '1', requires: null },
    { code: 'contractor', name: 'Contoterzi', costHa: '65', capacityPerHour: '3', requires: null },
    { code: 'own', name: 'Atomizzatore proprio', costHa: '40', capacityPerHour: '3', requires: 'atomizer' },
  ],
} as const;
/** Intervento di riferimento degli uliveti di catalogo e delle simulazioni (equivalente alle vecchie tariffe). */
export const standardCare = { fertilizer: 'mineral' as FertilizerCode, doseKgPerTraditionalTree: '1.5', mode: 'contractor' } as const;

/**
 * B/I §8 — lavorazioni contoterzi (manodopera inclusa, nessuno stipendio fisso).
 * Costi per unità: labor × indice regionale/100 + materiali + mezzi. Capacità di una squadra
 * standard (operator_factor 1,0). window in giorni annata [start, end).
 */
export const farmOperations = {
  pruning: { unit: 'ha', capacityPerHour: '0.5', setupSeconds: 900, window: ['0', '1'] },
  /** v3.0 §7: costo = piante × dose × prezzo + ha × tariffa della modalità; finestra generale 0–5 (ogni concime ha la sua). */
  fertilization: { unit: 'ha', setupSeconds: 600, window: ['0', '5'] },
  treatment: { unit: 'ha', setupSeconds: 600, window: ['1', '5.7'] },
  mulching: { unit: 'ha', capacityPerHour: '2', setupSeconds: 600, window: ['0', '5.5'], vegetativeGain: 25, labor: '35', materials: '5', machinery: '50' },
  irrigation: { unit: 'ha', capacityPerHour: '2', setupSeconds: 300, window: ['1', '5.5'], labor: '10', machinery: '15', minM3PerHa: 50, maxM3PerHa: 3000 },
  monitoring: { unit: 'ha', capacityPerHour: '10', setupSeconds: 300, window: ['0', '7'], labor: '20', materials: '0', machinery: '5' },
  harvest: { unit: 'kg', setupSeconds: 900, windowTable: ['4', '5.6'], windowOil: ['5', '7'], window: ['4', '7'] },
} as const;

/** B §7/§8 — componenti di costo delle potature (proporzioni dell'ordinaria 280/10/60 su 350). */
export const pruningCostSplit = { labor: '0.80', materials: '0.0285714', machinery: '0.1714286' } as const;

/**
 * B §8, v2.5 §4 — metodi di raccolta contoterzi con portate ritarate (×3).
 * v3.5.1 §5.2 (R principio, B coefficienti): la raccolta penalizza solo la qualità da mensa
 * (abbacchiatore −10, scuotitore −25, scavallante −40 punti su 100); nessuna penalità diretta sulla
 * qualità olearia. integrity resta per la salute dei frutti.
 */
export const harvestMethods = [
  { code: 'manual', name: 'Raccolta manuale', capacityKgH: 300, labor: '0.22', materials: '0.01', machinery: '0.02', integrity: 100, tableQualityDelta: 0, oilQualityDelta: 0, systems: ['traditional', 'intensive', 'superintensive'], maxSlope: 'steep' },
  { code: 'assisted', name: 'Raccolta agevolata (abbacchiatore)', capacityKgH: 1050, labor: '0.10', materials: '0.01', machinery: '0.04', integrity: 92, tableQualityDelta: -10, oilQualityDelta: 0, systems: ['traditional', 'intensive', 'superintensive'], maxSlope: 'steep' },
  { code: 'mechanical', name: 'Raccolta meccanica (scuotitore)', capacityKgH: 7500, labor: '0.03', materials: '0.01', machinery: '0.04', integrity: 82, tableQualityDelta: -25, oilQualityDelta: 0, systems: ['traditional', 'intensive'], maxSlope: 'moderate' },
  { code: 'straddle', name: 'Raccolta meccanica (scavallante)', capacityKgH: 24000, labor: '0.03', materials: '0.01', machinery: '0.04', integrity: 85, tableQualityDelta: -40, oilQualityDelta: 0, systems: ['superintensive'], maxSlope: 'moderate' },
] as const;
/**
 * Decisioni del proprietario (26/11/2026) — raccolta manuale modulare: il giocatore sceglie quante
 * persone impiegare.
 * - Resa reale: 25 kg/h per addetto. Compressione del tempo: un giorno di gioco simula circa un mese
 *   e mezzo, cioè ~30 giornate lavorative da 8 h = 240 ore di lavoro per 24 ore di gioco: ogni ora di
 *   gioco vale 10 ore di lavoro reale. Capacità = addetti × 25 × 10 = 250 kg/h di gioco per addetto.
 * - Costo: manodopera per kg invariata (€0,22, × indice salari) più un piccolo costo amministrativo
 *   per ogni addetto assunto per la raccolta (contratto, assicurazione, buste paga): più persone
 *   costano un po' di più, senza penalizzare le squadre grandi.
 * - Limiti: da 1 addetto fino a 15 per ettaro (affollamento), al massimo 150.
 */
export const harvestCrew = {
  manual: { realKgPerWorkerHour: 25, workHoursPerGameHour: 10, standardCrew: 12, minCrew: 1, maxPerHa: 15, maxCrew: 150, adminPerWorker: '12' },
  /**
   * Decisione del proprietario (27/11/2026) — raccolta agevolata a squadra: ogni abbacchiatore (un operatore
   * con la sua macchina) raccoglie 1.050 kg/h; più abbacchiatori = meno tempo e un po' più di spesa.
   * B: costo fisso per abbacchiatore del contoterzista (noleggio, trasporto e amministrazione) ripartito sui
   * kg autorizzati; manodopera, materiali e mezzi per kg invariati. Limiti di affollamento per ettaro.
   */
  assisted: { kgPerUnitHour: 1050, standardCrew: 1, minCrew: 1, maxPerHa: 2, maxCrew: 30, fixedPerUnit: '45' },
} as const;

/**
 * Decisione del proprietario (27/11/2026) — fido di cassa: la cassa può scendere sotto zero fino a un limite
 * proporzionale al fatturato (il maggiore fra l'ultima annata chiusa e quella in corso). Interessi settimanali
 * (per annata) pesanti, pagati solo sull'utilizzo e maturati ogni ora. B: quota e tasso da validare.
 */
export const overdraft = { revenueShare: '0.30', weeklyRate: '0.08' } as const;

/** Ordine delle pendenze per i vincoli dei mezzi (dalla più dolce). */
export const slopeOrder = ['flat', 'moderate', 'steep'] as const;

/** B §8 — sopralluogo: migliora diagnosi e stima. */
export const monitoring = { forecastSpreadWithout: '0.30', forecastSpreadWith: '0.10', validityHours: 48 } as const;

/** I §4/§11 — buffer di campo (cassoni a bordo campo): capacità finita per ettaro. */
/**
 * Decisione del proprietario (26/11/2026) — dotazione iniziale di ogni giocatore, oltre al capitale
 * in denaro: un uliveto produttivo e un magazzino, così la prima annata ha già un raccolto da
 * gestire. Con il capitale il giocatore sceglie poi se trasformare o espandere i terreni.
 * Valori ai prezzi di catalogo, registrati come conferimento in natura (attività / A3000).
 */
/**
 * Decisione del titolare (27/11/2026) e v3.5.3 consolidato §8/§11/§14.2 — regioni in cui ogni cultivar attiva è predominante
 * (B, parametro di gioco). La prima è la zona DOP di gioco. La sede iniziale viene posta in una di queste regioni e fa da hub
 * per le distanze (§13).
 */
export const cultivarHomeRegions: Record<string, readonly string[]> = {
  nocellara: ['sicilia'], bella_cerignola: ['puglia'], coratina: ['puglia'], leccino: ['italia_centrale'],
  picual: ['andalusia'], arbequina: ['catalogna', 'alentejo'], hojiblanca: ['andalusia'], manzanilla: ['andalusia'],
  koroneiki: ['peloponneso', 'creta'], tsounati: ['creta'], kalamon: ['peloponneso'], chalkidiki: ['macedonia'],
};
/** Cultivar predominanti per regione (derivate da cultivarHomeRegions). */
export const regionCultivars: Record<string, string[]> = Object.entries(cultivarHomeRegions).reduce((m, [cv, rs]) => {
  for (const r of rs) (m[r] ??= []).push(cv);
  return m;
}, {} as Record<string, string[]>);

export const starterKit = {
  orchard: { hectares: 10, age: 30, system: 'traditional', fertility: 'medium', water: 'medium', slope: 'flat', name: 'Uliveto di famiglia' },
  /**
   * Cultivar di default della regione quando la richiesta non la indica (compatibilità API). v3.5.3 consolidato: il giocatore
   * sceglie la cultivar e la sede viene posta in una regione dove quella cultivar è predominante (cultivarHomeRegions).
   */
  cultivarByRegion: { sicilia: 'nocellara', puglia: 'coratina', italia_centrale: 'leccino', andalusia: 'manzanilla', catalogna: 'arbequina',
    alentejo: 'arbequina', peloponneso: 'kalamon', creta: 'tsounati', macedonia: 'chalkidiki' } as Record<string, string>,
  warehouse: { buildingCode: 'warehouse', coveredM2: 200, storageM2: 180, name: 'Magazzino aziendale' },
} as const;

/** Decisione del proprietario (26/11/2026): 2.000 kg/ha (prima 1.500) per reggere le squadre di raccolta grandi. */
export const fieldBufferKgPerHa = 2000;

/** B §11 — deterioramento Q(t) = Q0·exp(−k·h). */
export const decayPerHour = {
  /** v3.5.3 §2 B: 0,010/h ordinario e 0,001/h in cella (prima 0,030 e 0,009), × moltiplicatore del metodo di raccolta. */
  freshOrdinary: '0.010',
  freshRefrigerated: '0.001',
  treatedOlives: '0.0005',
  /** v3.5.3 §4 B: ritenzione Q per 168 h inox ordinario 0,90 e climatizzato 0,95 → k = −ln r ÷ 168. */
  oilSilosOrdinary: '0.000627',
  oilSilosOptimized: '0.000305',
  /** v3.5.3 §4 B: fusti, taniche e IBC d'olio ordinari 0,85 per 168 h. */
  oilDrumsIbc: '0.000967',
  packaged: '0.00015',
} as const;

/**
 * v2.9 §7.4 — qualità del raccolto: Q = potenziale cultivar/destinazione − penalità (massimi B).
 * La salute dell'albero riassume malattie e grandine: una sola penalità, niente doppio conteggio.
 * Soglie: < 40 non commercializzabile; 40–49 solo molitura; mensa da 50 (Economy).
 */
export const harvestQuality = {
  penalties: { nutrition: 15, water: 15, health: 45, timing: 15, vegetative: 10 },
  /** Nutrizione/equilibrio sotto questo livello (0–100) generano penalità proporzionali. */ nutritionTarget: 80, vegetativeTarget: 70,
  /** Maturazione oltre la quale la mensa perde qualità (raccolta tardiva). */ tableLateMaturity: '0.85',
  tableMinQuality: 50, tableMinHealth: 50, oilMinQuality: 40, saleMinQuality: 40,
  /** I v2.1 §8: limiti biologici del peso del frutto come multipli della mediana (da calibrare per cultivar). */
  fruitWeightMinFactor: '0.45', fruitWeightMaxFactor: '1.80',
} as const;

/** I §12 — mercato ufficiale olive fresche. */
export const officialMarket = {
  updateHours: 3,
  /** Costo logistico esplicito di conferimento/ritiro (€/kg), separato dal prezzo. */ transportPerKg: '0.02',
  /** Pool di domanda del sistema per annata: quota del riferimento scalato su N_effective. */ buyBudgetShare: '0.15',
  /** Stock del sistema (NPC produttori aggregati) disponibile all'acquisto. */ sellStockShare: '0.05',
  /** Qualità dei lotti venduti dal sistema al momento della consegna. */ marketLotQuality: 85,
  /** Sigma del fattore produttivo stagionale degli NPC aggregati. */ npcSeasonSigma: '0.12',
  /** Finestra di media mobile degli attivi per N_effective. */ activeAverageSeasons: 4,
} as const;

/** I §5/§6 — uliveti radicati: età ammesse a catalogo. */
export const rootedOrchards = {
  /** v3.5.3 §8.1: età del listino degli uliveti tradizionali esistenti. */
  ages: [1, 3, 5, 7, 10, 15, 20, 30, 40, 50, 60, 80, 100],
  /** Fattore residuo (floor) per intensivo/superintensivo nel valore piante. */ minAgeFactor: '0.10',
} as const;

// =====================================================================
// Milestone 3 — industria (versione 1.3.0)
// =====================================================================

/** B §9 — fabbricati: costo €/m², tempo di costruzione (ore reali), uso alimentare. */
export const buildingTypes = [
  { code: 'agri_shed', name: 'Capannone agricolo', costM2: '250', constructionHours: 24, food: false },
  { code: 'warehouse', name: 'Magazzino ordinario', costM2: '300', constructionHours: 24, food: false },
  { code: 'food_plant', name: 'Stabilimento alimentare', costM2: '450', constructionHours: 48, food: true },
] as const;
export type BuildingCode = (typeof buildingTypes)[number]['code'];

/** I §9 — regole di dimensionamento. */
export const facilityRules = {
  industrialLandM2: '25',
  /** Terreno minimo = 1,5 × area coperta. */ landToCoveredRatio: '1.5',
  minCoveredM2: 50,
  stepM2: 10,
  technicalAreaM2: 20,
  footprintFactor: '1.35',
  /** B: potenza elettrica disponibile inclusa nel fabbricato (kW per m² coperto). */ powerKwPerM2: '0.5',
  /** B: capacità di stoccaggio dell'area di magazzino dedicata (kg per m²). */ storageKgPerM2: 300,
} as const;

/**
 * v2.9 §2.4 (B) — taglie delle macchine: fattore sul costo operativo della fase, ingombro rispetto
 * alla M, avviamento per macchina a ogni lotto (sostituisce la pulizia ordinaria, non si somma).
 */
export const machineSizes = {
  S: { costFactor: '1.25', footprintFactor: '0.55', startupCost: '5' },
  M: { costFactor: '1.00', footprintFactor: '1.00', startupCost: '15' },
  L: { costFactor: '0.85', footprintFactor: '2.10', startupCost: '40' },
  XL: { costFactor: '0.70', footprintFactor: '4.20', startupCost: '90' },
} as const;
export type MachineSize = keyof typeof machineSizes;
const SIZES = ['S', 'M', 'L', 'XL'] as const;
const sized = (capacity: readonly number[], price: readonly string[]) =>
  Object.fromEntries(SIZES.map((s, k) => [s, { capacity: capacity[k]!, price: price[k]! }])) as Record<MachineSize, { capacity: number; price: string }>;

/**
 * v2.9 §2 / catalogo v3.0 — macchine a quattro taglie, portate GIÀ ritarate (non moltiplicare).
 * Capacità per ora reale; vasche in kg per ciclo; silos in litri. Ingombro m² della taglia M
 * (v1.2) × fattore taglia. kW della M proposti (I), scalati con l'ingombro.
 * Il microfrantoio integrato ha una sola taglia (1.250 kg/h, €40.000) e non si amplia per componenti.
 */
export const machines = [
  { code: 'micro_mill', name: 'Microfrantoio integrato', kind: 'continuous', capacityUnit: 'kg/h', footprintM2: 30, powerKw: 15, food: true, lifespanSeasons: 12, processes: ['milling'],
    sizes: { M: { capacity: 1250, price: '40000' } } as Partial<Record<MachineSize, { capacity: number; price: string }>> },
  // Linea olearia modulare (v2.9 §2.1): portata = minimo delle fasi convertite in kg di olive/h.
  { code: 'washer', name: 'Lavatrice/defogliatrice', kind: 'continuous', capacityUnit: 'kg/h', footprintM2: 10, powerKw: 4, food: true, lifespanSeasons: 12, processes: [],
    sizes: sized([2500, 7500, 20000, 50000], ['6000', '15000', '32000', '65000']) },
  { code: 'oil_crusher', name: 'Frangitore', kind: 'continuous', capacityUnit: 'kg/h', footprintM2: 8, powerKw: 15, food: true, lifespanSeasons: 12, processes: [],
    sizes: sized([2000, 6000, 15000, 40000], ['8000', '18000', '40000', '85000']) },
  { code: 'malaxer', name: 'Gramolatrice', kind: 'continuous', capacityUnit: 'kg/h', footprintM2: 15, powerKw: 8, food: true, lifespanSeasons: 12, processes: [],
    sizes: sized([1250, 4000, 12500, 30000], ['10000', '22000', '55000', '120000']) },
  { code: 'decanter', name: 'Decanter', kind: 'continuous', capacityUnit: 'kg/h', footprintM2: 15, powerKw: 20, food: true, lifespanSeasons: 12, processes: ['milling'],
    sizes: sized([1500, 5000, 15000, 40000], ['28000', '65000', '150000', '320000']) },
  { code: 'separator', name: 'Separatore centrifugo', kind: 'continuous', capacityUnit: 'kg olio/h', footprintM2: 8, powerKw: 6, food: true, lifespanSeasons: 12, processes: [],
    sizes: sized([500, 1250, 3750, 10000], ['9000', '18000', '40000', '85000']) },
  { code: 'oil_silo', name: 'Silos inox', kind: 'storage', capacityUnit: 'l', footprintM2: 8, powerKw: 0.5, food: true, lifespanSeasons: 15, processes: [],
    sizes: sized([2000, 10000, 50000, 200000], ['3000', '7000', '25000', '80000']) },
  // Olive da mensa (v2.9 §2.2).
  { code: 'calibrator', name: 'Calibratrice', kind: 'continuous', capacityUnit: 'kg/h', footprintM2: 15, powerKw: 3, food: false, lifespanSeasons: 12, processes: ['calibration'],
    sizes: sized([2500, 10000, 25000, 60000], ['7000', '20000', '42000', '85000']) },
  { code: 'crusher', name: 'Schiacciatrice', kind: 'continuous', capacityUnit: 'kg/h', footprintM2: 8, powerKw: 2, food: true, lifespanSeasons: 12, processes: ['crushing'],
    sizes: sized([1000, 3000, 10000, 25000], ['3000', '8000', '20000', '42000']) },
  /**
   * v3.1 §2.1 (R) — TABLE_OLIVE_FIBERGLASS_TANK: un solo silo multifunzione per carico, deamarizzazione,
   * maturazione e conservazione (sostituisce vasche di trattamento e fermentazione). Capacità = kg utili di
   * olive a riempimento standard; prezzi ereditati dalla vecchia vasca di fermentazione; ingombro M 8 m² (da verificare).
   */
  { code: 'fiberglass_tank', name: 'Silo in vetroresina', kind: 'container', capacityUnit: 'kg olive', footprintM2: 8, powerKw: 0.3, food: true, lifespanSeasons: 15,
    processes: ['table_load', 'debittering', 'fermentation', 'container_cleaning'], sizes: sized([2000, 10000, 40000, 100000], ['1500', '5000', '16000', '35000']) },
  /**
   * v3.1 §4.1 — MANUAL_BULK_PACKING_STATION (B valori, R disponibilità): tramoggia alimentare con scarico,
   * banco e bilancia; un operatore per banco; €750, 6 m², 12 annate, installazione inclusa.
   */
  { code: 'manual_bulk_station', name: 'Banco manuale di confezionamento', kind: 'workstation', capacityUnit: 'unità/h per operatore', footprintM2: 6, powerKw: 0, food: true,
    lifespanSeasons: 12, processes: ['bucketing', 'olive_drumming'], sizes: { M: { capacity: 1, price: '750' } } as Partial<Record<MachineSize, { capacity: number; price: string }>> },
  { code: 'pitter', name: 'Denocciolatrice', kind: 'continuous', capacityUnit: 'kg/h', footprintM2: 12, powerKw: 4, food: true, lifespanSeasons: 12, processes: ['pitting'],
    sizes: sized([500, 2000, 6000, 15000], ['9000', '25000', '60000', '130000']) },
  { code: 'grinder', name: 'Trituratore', kind: 'continuous', capacityUnit: 'kg/h', footprintM2: 8, powerKw: 5, food: true, lifespanSeasons: 12, processes: ['pate'],
    sizes: sized([500, 1500, 5000, 12500], ['5000', '12000', '32000', '70000']) },
  { code: 'mixer', name: 'Miscelatore', kind: 'continuous', capacityUnit: 'kg/h', footprintM2: 8, powerKw: 3, food: true, lifespanSeasons: 12, processes: ['seasoning'],
    sizes: sized([750, 2500, 7500, 20000], ['3500', '9000', '22000', '48000']) },
  // Confezionamento (v2.9 §2.3).
  { code: 'bottler', name: 'Imbottigliatrice', kind: 'continuous', capacityUnit: 'unità/h', footprintM2: 20, powerKw: 6, food: true, lifespanSeasons: 12, processes: ['bottling'],
    sizes: sized([750, 2500, 10000, 30000], ['9000', '24000', '65000', '150000']) },
  { code: 'capper_labeler', name: 'Tappatrice/etichettatrice', kind: 'continuous', capacityUnit: 'unità/h', footprintM2: 12, powerKw: 3, food: true, lifespanSeasons: 12, processes: [],
    sizes: sized([1000, 3000, 12500, 40000], ['6000', '16000', '45000', '100000']) },
  { code: 'jar_filler', name: 'Dosatrice vasetti', kind: 'continuous', capacityUnit: 'unità/h', footprintM2: 15, powerKw: 4, food: true, lifespanSeasons: 12, processes: ['jarring'],
    sizes: sized([1250, 4000, 12500, 30000], ['7000', '18000', '50000', '115000']) },
  { code: 'jar_capper', name: 'Tappatrice vasetti', kind: 'continuous', capacityUnit: 'unità/h', footprintM2: 10, powerKw: 2, food: true, lifespanSeasons: 12, processes: [],
    sizes: sized([1500, 5000, 15000, 40000], ['5000', '12000', '35000', '80000']) },
  { code: 'pasteurizer', name: 'Pastorizzatore', kind: 'continuous', capacityUnit: 'unità/h', footprintM2: 20, powerKw: 12, food: true, lifespanSeasons: 12, processes: [],
    sizes: sized([1000, 3000, 10000, 25000], ['15000', '35000', '90000', '200000']) },
  /**
   * v3.1 §5.1 (B) — RETAIL_TRAY_SEALER: vaschette sottovuoto/termosigillate con dosaggio integrato (nessuna
   * tappatrice vasetti). Ingombri per taglia del documento (6/12/25/50 m²); kW proposti da me (I).
   */
  { code: 'retail_tray_sealer', name: 'Termosigillatrice vaschette retail', kind: 'continuous', capacityUnit: 'unità/h', footprintM2: 12, powerKw: 6, food: true, lifespanSeasons: 12, processes: ['traying'],
    sizes: sized([500, 2000, 6000, 15000], ['8000', '22000', '55000', '120000']), footprintBySize: { S: 6, M: 12, L: 25, XL: 50 } },
  // Formati industriali (v2.9 §2.3; ingombri catalogo v3.0; vita utile «TBD» → 12 annate, I; kW I).
  { code: 'bucket_filler', name: 'Riempitrice secchielli', kind: 'continuous', capacityUnit: 'kg/h', footprintM2: 10, powerKw: 3, food: true, lifespanSeasons: 12, processes: ['bucketing'],
    sizes: sized([1000, 3000, 10000, 25000], ['5000', '12000', '30000', '65000']) },
  { code: 'bucket_closer', name: 'Chiuditrice secchielli', kind: 'continuous', capacityUnit: 'unità/h', footprintM2: 5, powerKw: 1.5, food: true, lifespanSeasons: 12, processes: [],
    sizes: sized([250, 750, 2500, 6000], ['2000', '5000', '13000', '28000']) },
  { code: 'olive_drum_filler', name: 'Riempitrice fusti olive', kind: 'continuous', capacityUnit: 'kg/h', footprintM2: 12, powerKw: 3, food: true, lifespanSeasons: 12, processes: ['olive_drumming'],
    sizes: sized([2500, 10000, 25000, 60000], ['4000', '9000', '22000', '48000']) },
  { code: 'oil_drum_filler', name: 'Riempitrice fusti e taniche olio', kind: 'continuous', capacityUnit: 'l/h', footprintM2: 10, powerKw: 2.5, food: true, lifespanSeasons: 12, processes: ['oil_drumming'],
    sizes: sized([2500, 7500, 25000, 60000], ['3500', '8000', '20000', '45000']) },
  { code: 'ibc_filler', name: 'Riempitrice IBC', kind: 'continuous', capacityUnit: 'l/h', footprintM2: 12, powerKw: 2, food: true, lifespanSeasons: 12, processes: ['ibc_filling'],
    sizes: sized([5000, 15000, 40000, 100000], ['2500', '6000', '16000', '38000']) },
  /** Incartonatrice (v2.9 §2.3): a valle di bottiglie, vasetti e vaschette, obbligatoria (v2.9 §1.8). */
  { code: 'cartoner', name: 'Incartonatrice', kind: 'continuous', capacityUnit: 'cartoni/h', footprintM2: 15, powerKw: 3, food: false, lifespanSeasons: 12, processes: [],
    sizes: sized([150, 500, 2000, 5000], ['4000', '10000', '28000', '65000']) },
] as const;
export type MachineCode = (typeof machines)[number]['code'];

/**
 * Catalogo v3.0 «Farm Asset» / manuale v1.2 §8 (B) — mezzi agricoli propri. Capacità operativa reale
 * (ha/h o kg/h già ritarate dal catalogo v3.0), vita utile in annate. Gli attrezzi trainati richiedono un
 * trattore libero; abbacchiatore e scavallante no. Usabili su tutti gli uliveti dell'azienda.
 * Costo d'uso (decisione del proprietario 26/11/2026): manodopera × indice regionale + materiali + solo
 * il carburante (gasolio v2.1 €1,10/l × litri/ora del mezzo che lavora, trattore o semovente); usura,
 * manutenzione e ammortamento restano a parte. fuelLph: consumi orari proposti da me (I).
 */
export const farmEquipment = [
  { code: 'tractor_used', name: 'Trattore usato', price: '15000', lifespanSeasons: 8, role: 'tractor', capacity: 0, unit: '', initialCondition: 75, fuelLph: 9 },
  { code: 'tractor_compact', name: 'Trattore compatto', price: '35000', lifespanSeasons: 20, role: 'tractor', capacity: 0, unit: '', initialCondition: 100, fuelLph: 7 },
  { code: 'tractor_pro', name: 'Trattore professionale', price: '75000', lifespanSeasons: 20, role: 'tractor', capacity: 0, unit: '', initialCondition: 100, fuelLph: 11 },
  { code: 'pruning_kit', name: 'Attrezzatura potatura', price: '2500', lifespanSeasons: 8, role: 'implement', task: 'pruning', capacity: 0.5, unit: 'ha/h', needsTractor: true, initialCondition: 100, fuelLph: 0 },
  { code: 'mulcher', name: 'Trincia', price: '5000', lifespanSeasons: 10, role: 'implement', task: 'mulching', capacity: 2, unit: 'ha/h', needsTractor: true, initialCondition: 100, fuelLph: 0 },
  { code: 'atomizer', name: 'Atomizzatore', price: '9000', lifespanSeasons: 12, role: 'implement', task: 'treatment', capacity: 3, unit: 'ha/h', needsTractor: true, initialCondition: 100, fuelLph: 0 },
  { code: 'spreader', name: 'Spandiconcime', price: '4000', lifespanSeasons: 12, role: 'implement', task: 'fertilization', capacity: 4, unit: 'ha/h', needsTractor: true, initialCondition: 100, fuelLph: 0 },
  { code: 'beater', name: 'Abbacchiatore', price: '1500', lifespanSeasons: 6, role: 'implement', task: 'harvest', method: 'assisted', capacity: 1050, unit: 'kg/h', needsTractor: false, initialCondition: 100, fuelLph: 1 },
  { code: 'shaker', name: 'Scuotitore', price: '28000', lifespanSeasons: 12, role: 'implement', task: 'harvest', method: 'mechanical', capacity: 7500, unit: 'kg/h', needsTractor: true, initialCondition: 100, fuelLph: 0 },
  { code: 'straddle_harvester', name: 'Raccoglitrice scavallante', price: '230000', lifespanSeasons: 15, role: 'implement', task: 'harvest', method: 'straddle', capacity: 24000, unit: 'kg/h', needsTractor: false, initialCondition: 100, fuelLph: 25 },
  // v3.5.3 §13 B — mezzo di trasporto proprio facoltativo: capacità in pallet per viaggio, costo d'uso 50% del conto terzi.
  { code: 'truck', name: 'Autocarro', price: '65000', lifespanSeasons: 25, role: 'vehicle', task: 'transport', capacity: 24, unit: 'pallet', needsTractor: false, initialCondition: 100, fuelLph: 0 },
] as ReadonlyArray<{ code: string; name: string; price: string; lifespanSeasons: number; role: 'tractor' | 'implement' | 'vehicle'; task?: string; method?: string;
  capacity: number; unit: string; needsTractor?: boolean; initialCondition: number; fuelLph: number }>;
/** v2.1 §5 (B) — gasolio agricolo €/l. */
export const agriculturalDieselPerLitre = '1.10';
/** Manuale v1.2 §8 (B) — manodopera per ettaro di concimazione e trattamento (componente «manodopera» del servizio). */
export const ownApplicationLaborHa = { fertilization: '35', treatment: '25' } as const;
/** Attrezzo che esegue una lavorazione in campagna (e il metodo, per la raccolta). */
export const implementFor = (task: string, method?: string) =>
  farmEquipment.find((e) => e.role === 'implement' && e.task === task && (task !== 'harvest' || e.method === method)) ?? null;

/**
 * Catalogo v3.0 §5 / v2.1 — installazione (B: % del valore a nuovo e ore). La taglia sceglie le ore
 * nell'intervallo (S minimo, XL massimo). Il costo d'installazione si capitalizza con la macchina.
 * Classi (I): linea integrata = microfrantoio; complesse = macchine di linea con più funzioni;
 * semplici = macchine a singola funzione; silos/vasche.
 */
export const machineInstallation = {
  classes: {
    simple: { name: 'Industriale semplice', pct: '0.05', hours: [1, 3] },
    complex: { name: 'Industriale complessa', pct: '0.08', hours: [3, 8] },
    line: { name: 'Linea integrata', pct: '0.10', hours: [6, 24] },
    tank: { name: 'Silos e vasche', pct: '0.03', hours: [1, 4] },
    /** v3.1 §4.1: attrezzatura semplice, installazione inclusa nel prezzo. */
    included: { name: 'Installazione inclusa', pct: '0', hours: [0, 0] },
  },
  /** I: classe di ogni macchina; le non elencate sono semplici (o silos/vasche se di stoccaggio o a lotti). */
  machineClass: {
    micro_mill: 'line', decanter: 'complex', separator: 'complex', malaxer: 'complex', pasteurizer: 'complex', bottler: 'complex',
    jar_filler: 'complex', retail_tray_sealer: 'complex', cartoner: 'complex', oil_silo: 'tank', fiberglass_tank: 'tank', manual_bulk_station: 'included',
  } as Record<string, 'simple' | 'complex' | 'line' | 'tank' | 'included'>,
  sizeShare: { S: 0, M: 1 / 3, L: 2 / 3, XL: 1 } as Record<string, number>,
} as const;

/**
 * Manuale v1.2 §8 / v2.1 — usura, manutenzione e guasti delle macchine.
 * Stato 80–100 ordinario; 60–79 capacità ridotta; 40–59 più consumi e guasti; 20–39 alto rischio
 * fermo; sotto 20 blocco. machine_factor = 0,6 + 0,4·stato/100 (≥ 20). RNG persistente per chiave.
 * Manutenzione (B): % del valore a nuovo e recupero di stato, mai oltre il limite strutturale che
 * scende con l'età (la manutenzione non azzera l'età). Guasti (B): costo % del valore a nuovo e
 * fermo in ore, ricambi e lavoro inclusi; il costo matura come servizio da pagare a fine annata.
 */
export const machineWear = {
  /** I: punti di stato persi per ora di lavoro effettivo. */
  wearPerHour: { continuous: '0.25', batch: '0.05', storage: '0', container: '0.05', workstation: '0' },
  minOperating: 20,
  factorBase: '0.6', factorSpan: '0.4',
  /** I: rischio di guasto per ora di lavoro per fascia di stato (soglia minima della fascia). */
  hazardPerHour: [[80, '0.0005'], [60, '0.003'], [40, '0.01'], [20, '0.03']] as ReadonlyArray<readonly [number, string]>,
  /** I: +5% di rischio per annata d'età. */
  ageHazardPerSeason: '0.05',
  /** I: maggiori consumi (costo operativo) per fascia di stato. */
  extraCost: [[80, '0'], [60, '0'], [40, '0.10'], [20, '0.20']] as ReadonlyArray<readonly [number, string]>,
  /** I: probabilità minore/moderato/grave/critico per fascia di stato. */
  severityMix: [[80, [0.75, 0.2, 0.05, 0]], [60, [0.6, 0.28, 0.1, 0.02]], [40, [0.45, 0.33, 0.17, 0.05]], [20, [0.3, 0.35, 0.25, 0.1]]] as
    ReadonlyArray<readonly [number, readonly [number, number, number, number]]>,
  failures: [
    { code: 'minor', name: 'Guasto minore', costPct: ['0.005', '0.02'], hours: [1 / 3, 1], conditionLoss: 2 },
    { code: 'moderate', name: 'Guasto moderato', costPct: ['0.02', '0.05'], hours: [1, 3], conditionLoss: 5 },
    { code: 'severe', name: 'Guasto grave', costPct: ['0.05', '0.15'], hours: [3, 8], conditionLoss: 10 },
    { code: 'critical', name: 'Guasto critico', costPct: ['0.15', '0.30'], hours: [8, 24], conditionLoss: 20 },
  ],
  maintenance: [
    { code: 'light', name: 'Manutenzione leggera', pct: '0.01', gain: 10, hours: 1 },
    { code: 'ordinary', name: 'Manutenzione ordinaria', pct: '0.03', gain: 30, hours: 3 },
    { code: 'extraordinary', name: 'Manutenzione straordinaria', pct: '0.08', gain: 60, hours: 8 },
    { code: 'regeneration', name: 'Rigenerazione', pct: '0.20', gain: 100, hours: 24 },
  ],
  /** I: limite strutturale = max(floor, 100 − perSeason × età in annate). */
  structuralLimit: { perSeason: '2.5', floor: 60 },
} as const;
export const machineSpec = (code: string, size: string = 'M') => {
  const m = machines.find((x) => x.code === code);
  if (!m) {
    // Mezzi agricoli: una sola «taglia», nessun ingombro di stabilimento; si usurano come le macchine continue.
    const e = farmEquipment.find((x) => x.code === code);
    if (!e) return null;
    return { code: e.code, name: e.name, kind: 'continuous' as const, capacityUnit: e.unit, footprintM2: 0, powerKw: 0, food: false, lifespanSeasons: e.lifespanSeasons,
      processes: [] as readonly string[], size: 'M' as MachineSize, capacity: e.capacity, price: e.price, costFactor: '1.00', startupCost: '0', farm: true };
  }
  const v = (m.sizes as Partial<Record<string, { capacity: number; price: string }>>)[size];
  if (!v) return null;
  const f = machineSizes[size as MachineSize];
  // Ingombri espliciti per taglia (termosigillatrice v3.1 §5.1) al posto del fattore di taglia.
  const explicit = 'footprintBySize' in m ? (m.footprintBySize as Record<string, number>)[size] : undefined;
  const footprintM2 = explicit ?? m.footprintM2 * Number(f.footprintFactor);
  // Contenitori e banco manuale: nessun avviamento di linea (v3.1 §3.2: solo il lavoro realmente previsto, una volta).
  const noStartup = m.kind === 'container' || m.kind === 'workstation';
  return { ...m, size: size as MachineSize, capacity: v.capacity, price: v.price, footprintM2,
    powerKw: Number((m.powerKw * (explicit ? explicit / m.footprintM2 : Number(f.footprintFactor))).toFixed(2)), costFactor: f.costFactor,
    startupCost: noStartup ? '0' : f.startupCost };
};

/**
 * Famiglie produttive (R v2.9 §5: olio, sivigliana, schiacciate, denocciolate, condite, patè)
 * e i loro sfusi. Il calibro conta per le olive intere, schiacciate, denocciolate e condite.
 */
export const families = {
  oil: { name: 'Olio', bulk: 'oil_bulk', unit: 'l', calibre: false },
  /** v3.5.1 §8: base dolcificata (DO), trattata in fusti rossi, calibri grandi. */
  dolcificata: { name: 'Olive dolcificate', bulk: 'olive_dolcificata', unit: 'kg', calibre: true },
  sivigliana: { name: 'Olive alla sivigliana', bulk: 'olive_sivigliana', unit: 'kg', calibre: true },
  schiacciate: { name: 'Olive schiacciate', bulk: 'olive_schiacciate', unit: 'kg', calibre: true },
  denocciolate: { name: 'Olive denocciolate', bulk: 'olive_pitted', unit: 'kg', calibre: true },
  condite: { name: 'Olive condite', bulk: 'olive_condite', unit: 'kg', calibre: true },
  pate: { name: 'Patè di olive', bulk: 'pate_base', unit: 'kg', calibre: false },
} as const;
export type FamilyCode = keyof typeof families;

/**
 * Catalogo v3.0 §3 / v2.9 §1.8 — formati di vendita, generati per prodotto × formato.
 * perUnit = litri d'olio, kg sgocciolati (olive) o kg netti (patè). packKg = peso del contenitore
 * vuoto (I); gross = peso lordo della confezione piena (I: liquido di governo delle olive = 20% del
 * contenuto sgocciolato, incluso nel contenitore «completo»). Prezzi del packaging per fascia (B v2.1 §3).
 * channel: retail (negozio, gourmet, GDO), foodservice (anche Ho.Re.Ca. e grossisti), industrial (fusti
 * e IBC: grossisti e importatori). carton: va in cartone S/M/L (solo dettaglio fino a 1 kg o 1 l).
 */
const OLIVE_FAMILIES = ['dolcificata', 'sivigliana', 'schiacciate', 'denocciolate', 'condite'] as const;
type Container = 'bottle' | 'tin' | 'jar' | 'tray' | 'bucket' | 'drum' | 'tank' | 'ibc';
type FormatDef = {
  family: FamilyCode; container: Container; key: string; label: string; perUnit: string; packKg: number; prices: Partial<Record<'economy' | 'standard' | 'premium' | 'luxury', string>>;
  /** kg (o l) nominali del contenitore, se diversi dal contenuto utile (fusti di olive: sgocciolato = 70% del nominale). */ nominal?: number;
  /** Va in cartone (prodotti al dettaglio fino a 1 kg o 1 l). */ carton?: boolean;
};
/** v2.9 §1.8 — peso sgocciolato utile dei fusti di olive: 70% del nominale (ipotesi del simulatore, configurabile). */
export const oliveDrumDrainedShare = '0.70';
/**
 * Decisione del proprietario (26/11/2026): cartoni S / M / L da 16 / 32 / 48 pezzi a €0,35 / 0,50 / 0,60,
 * solo per i prodotti al dettaglio fino a 1 kg o 1 l (bottiglie, vasetti, vaschette). Peso del cartone vuoto I.
 */
export const cartonSizes = {
  S: { code: 'pkg_carton_s', name: 'Cartone S (16 pezzi)', per: 16, price: '0.35', kg: 0.25 },
  M: { code: 'pkg_carton_m', name: 'Cartone M (32 pezzi)', per: 32, price: '0.50', kg: 0.40 },
  L: { code: 'pkg_carton_l', name: 'Cartone L (48 pezzi)', per: 48, price: '0.60', kg: 0.55 },
} as const;
export type CartonSize = keyof typeof cartonSizes;
const drumOlive = (nominal: number, price: string): FormatDef[] => OLIVE_FAMILIES.map((family) => ({ family, container: 'drum', key: String(nominal), label: `fusto ${nominal} kg`,
  perUnit: String(Number((nominal * Number(oliveDrumDrainedShare)).toFixed(3))), nominal, packKg: nominal <= 100 ? 3 + nominal * 0.04 : 5 + nominal * 0.03, prices: { economy: price } }));
const formatDefs: FormatDef[] = [
  { family: 'oil', container: 'bottle', key: '250', label: '250 ml', perUnit: '0.25', packKg: 0.25, prices: { economy: '0.30', standard: '0.60', premium: '1.10', luxury: '2.50' }, carton: true },
  { family: 'oil', container: 'bottle', key: '500', label: '500 ml', perUnit: '0.5', packKg: 0.4, prices: { economy: '0.45', standard: '0.85', premium: '1.50', luxury: '3.20' }, carton: true },
  { family: 'oil', container: 'bottle', key: '750', label: '750 ml', perUnit: '0.75', packKg: 0.5, prices: { economy: '0.55', standard: '1.00', premium: '1.80', luxury: '4.00' }, carton: true },
  { family: 'oil', container: 'bottle', key: '1000', label: '1 l', perUnit: '1', packKg: 0.6, prices: { economy: '0.65', standard: '1.20', premium: '2.10' }, carton: true },
  { family: 'oil', container: 'tin', key: '5000', label: '5 l', perUnit: '5', packKg: 0.35, prices: { economy: '2.10', standard: '2.80', premium: '4.00' } },
  // Olio industriale (v2.1 §3): taniche 10/25 l, fusti 50/100/200 l, IBC 1.000 l; prezzo unico (fascia Economy).
  { family: 'oil', container: 'tank', key: '10000', label: 'tanica 10 l', perUnit: '10', packKg: 0.6, prices: { economy: '3.50' } },
  { family: 'oil', container: 'tank', key: '25000', label: 'tanica 25 l', perUnit: '25', packKg: 1.2, prices: { economy: '6' } },
  { family: 'oil', container: 'drum', key: '50000', label: 'fusto 50 l', perUnit: '50', packKg: 4, prices: { economy: '18' } },
  { family: 'oil', container: 'drum', key: '100000', label: 'fusto 100 l', perUnit: '100', packKg: 7, prices: { economy: '30' } },
  { family: 'oil', container: 'drum', key: '200000', label: 'fusto 200 l', perUnit: '200', packKg: 15, prices: { economy: '45' } },
  { family: 'oil', container: 'ibc', key: '1000000', label: 'IBC 1.000 l', perUnit: '1000', packKg: 60, prices: { economy: '180' } },
  ...OLIVE_FAMILIES.flatMap((family): FormatDef[] => [
    { family, container: 'jar', key: '300', label: '300 g', perUnit: '0.3', packKg: 0.25, prices: { economy: '0.35', standard: '0.55', premium: '0.95' }, carton: true },
    { family, container: 'jar', key: '500', label: '500 g', perUnit: '0.5', packKg: 0.32, prices: { economy: '0.45', standard: '0.70', premium: '1.20' }, carton: true },
    { family, container: 'jar', key: '1000', label: '1 kg', perUnit: '1', packKg: 0.45, prices: { economy: '0.60', standard: '0.95', premium: '1.60' }, carton: true },
    // Vaschette retail v3.1 §5.1 (B): 150/250/500 g, packaging completo vaschetta + film + etichetta; pesi vuoti I.
    { family, container: 'tray', key: '150', label: 'vaschetta 150 g', perUnit: '0.15', packKg: 0.012, prices: { economy: '0.25', standard: '0.40', premium: '0.65' }, carton: true },
    { family, container: 'tray', key: '250', label: 'vaschetta 250 g', perUnit: '0.25', packKg: 0.018, prices: { economy: '0.30', standard: '0.45', premium: '0.75' }, carton: true },
    { family, container: 'tray', key: '500', label: 'vaschetta 500 g', perUnit: '0.5', packKg: 0.03, prices: { economy: '0.40', standard: '0.65', premium: '1.05' }, carton: true },
    // Secchielli 5/10/15 kg sgocciolati (v2.1 §3), solo Economy e Standard.
    { family, container: 'bucket', key: '5', label: 'secchiello 5 kg', perUnit: '5', packKg: 0.35, prices: { economy: '1.80', standard: '2.30' } },
    { family, container: 'bucket', key: '10', label: 'secchiello 10 kg', perUnit: '10', packKg: 0.55, prices: { economy: '2.50', standard: '3.20' } },
    { family, container: 'bucket', key: '15', label: 'secchiello 15 kg', perUnit: '15', packKg: 0.75, prices: { economy: '3.20', standard: '4.00' } },
  ]),
  ...drumOlive(50, '12'), ...drumOlive(100, '19'), ...drumOlive(150, '26'), ...drumOlive(200, '32'), ...drumOlive(250, '38'),
  { family: 'pate', container: 'jar', key: '100', label: '100 g', perUnit: '0.1', packKg: 0.08, prices: { economy: '0.25', standard: '0.40', premium: '0.70' }, carton: true },
  { family: 'pate', container: 'jar', key: '180', label: '180 g', perUnit: '0.18', packKg: 0.12, prices: { economy: '0.30', standard: '0.50', premium: '0.85' }, carton: true },
  { family: 'pate', container: 'jar', key: '300', label: '300 g', perUnit: '0.3', packKg: 0.15, prices: { economy: '0.35', standard: '0.55', premium: '0.95' }, carton: true },
];
/** v2.9 §8.2 — fasce del packaging = segmenti: design minimo e sviluppo grafico della referenza. */
export const packagingTiers = {
  economy: { name: 'Economy', design: 20, developmentCost: '300' },
  standard: { name: 'Standard', design: 45, developmentCost: '1000' },
  premium: { name: 'Premium', design: 75, developmentCost: '3500' },
  luxury: { name: 'Luxury', design: 95, developmentCost: '10000' },
} as const;
export type PackagingTier = keyof typeof packagingTiers;
export type PackingProcess = 'bottling' | 'jarring' | 'traying' | 'bucketing' | 'olive_drumming' | 'oil_drumming' | 'ibc_filling';
export type FormatChannel = 'retail' | 'foodservice' | 'industrial';
const containerInfo: Record<Container, { name: string; process: (family: FamilyCode) => PackingProcess; channel: FormatChannel; codeTag: string }> = {
  bottle: { name: 'Bottiglia', process: () => 'bottling', channel: 'retail', codeTag: 'bottle' },
  tin: { name: 'Lattina', process: () => 'bottling', channel: 'retail', codeTag: 'tin' },
  jar: { name: 'Vasetto', process: () => 'jarring', channel: 'retail', codeTag: 'jar' },
  tray: { name: 'Vaschetta', process: () => 'traying', channel: 'retail', codeTag: 'tray' },
  bucket: { name: 'Secchiello', process: () => 'bucketing', channel: 'foodservice', codeTag: 'bucket' },
  tank: { name: 'Tanica', process: () => 'oil_drumming', channel: 'foodservice', codeTag: 'tank' },
  drum: { name: 'Fusto', process: (f) => (f === 'oil' ? 'oil_drumming' : 'olive_drumming'), channel: 'industrial', codeTag: 'drum' },
  ibc: { name: 'Cisternetta IBC', process: () => 'ibc_filling', channel: 'industrial', codeTag: 'ibc' },
};
const isOliveDrum = (f: FormatDef) => f.container === 'drum' && f.family !== 'oil';
/** Codice del tipo di fusto riutilizzabile per taglia nominale (v3.1 §2.2). */
export const containerDrumCode = (nominal: number) => `drum_${nominal}`;
// I codici storici (bottiglie, lattina, vasetti e relativo packaging) restano invariati.
const packedCode = (f: FormatDef) => (f.family === 'oil' ? `oil_${f.container}_${f.key}` : `${f.family}_${containerInfo[f.container].codeTag}_${f.key}`);
const pkgGroup = (f: FormatDef) => (f.family === 'oil' ? 'oil' : f.family === 'pate' ? 'pate' : 'olive');
const pkgCode = (f: FormatDef, tier: string) => {
  const legacy = ['bottle', 'tin', 'jar'].includes(f.container);
  const key = f.family === 'oil' && !legacy ? String(Number(f.key) / 1000) : f.key;
  return `pkg_${pkgGroup(f)}_${legacy ? '' : `${f.container}_`}${key}_${tier}`;
};

export const packingFormats = Object.fromEntries(formatDefs.map((f) => {
  const code = packedCode(f);
  const bulk = families[f.family].bulk;
  const contentKg = f.family === 'oil' ? Number(f.perUnit) * 0.915 : f.nominal ?? Number(f.perUnit) * (f.family === 'pate' ? 1 : 1.2);
  const info = containerInfo[f.container];
  return [code, {
    family: f.family, input: bulk, perUnit: f.perUnit, format: f.label, container: f.container, channel: info.channel,
    perUnitLabel: f.family === 'oil' ? `${f.perUnit} l` : f.family === 'pate' ? `${f.label} netti` : f.nominal ? `${f.label} (${f.perUnit} kg sgocciolati)` : `${f.perUnit.replace('.', ',')} kg sgocciolati`,
    process: info.process(f.family), pasteurize: f.family === 'pate',
    grossKg: Number((f.packKg + contentKg).toFixed(3)),
    // v3.1 §2.2: i fusti di olive sono contenitori riutilizzabili (acquistati come fusti, non come packaging).
    packaging: isOliveDrum(f) ? [containerDrumCode(f.nominal!)] : Object.keys(f.prices).map((tier) => pkgCode(f, tier)),
    carton: !!f.carton && Number(f.perUnit) <= 1,
    /** Fusto di olive: si riempie con un fusto riutilizzabile pulito della stessa taglia nominale. */
    drumNominal: isOliveDrum(f) ? f.nominal! : null,
    /** v3.1 §5: formati retail solo con macchine idonee (proprie o conto terzi); fusti e secchielli anche a mano. */
    manualAllowed: info.channel !== 'retail' && f.family !== 'oil',
  }];
})) as Record<string, { family: FamilyCode; input: string; perUnit: string; format: string; container: Container; channel: FormatChannel; perUnitLabel: string;
  process: PackingProcess; pasteurize: boolean; grossKg: number; packaging: string[]; carton: boolean; drumNominal: number | null; manualAllowed: boolean }>;
export type PackedProduct = string;

/** B §3 — packaging completo (contenitore, tappo, etichetta) dal fornitore NPC, per formato e fascia; poi i cartoni. */
export const packagingCatalog: ReadonlyArray<{ code: string; tier: PackagingTier; name: string; price: string; design: number; developmentCost: string; kgPerUnit: number; kind: 'primary' | 'carton' }> = [
  ...Array.from(new Map(formatDefs.filter((f) => !isOliveDrum(f)).flatMap((f) => Object.entries(f.prices).map(([tier, price]) => {
    const code = pkgCode(f, tier);
    const what = pkgGroup(f) === 'oil' ? 'olio' : pkgGroup(f) === 'pate' ? 'patè' : 'olive';
    const label = f.container === 'tray' || f.container === 'bucket' || f.container === 'drum' || f.container === 'tank' || f.container === 'ibc'
      ? `${f.label.charAt(0).toUpperCase()}${f.label.slice(1)}` : `${containerInfo[f.container].name} ${f.label}`;
    return [code, { code, tier: tier as PackagingTier, name: `${label} ${what} — ${packagingTiers[tier as PackagingTier].name}`,
      price: price!, design: packagingTiers[tier as PackagingTier].design, developmentCost: packagingTiers[tier as PackagingTier].developmentCost, kgPerUnit: f.packKg, kind: 'primary' as const }] as const;
  }))).values()),
  // Cartoni S / M / L (decisione del proprietario). Fascia neutra: non entrano nel design della confezione.
  ...Object.values(cartonSizes).map((c) => ({ code: c.code, tier: 'economy' as PackagingTier, name: c.name, price: c.price, design: 0, developmentCost: '0', kgPerUnit: c.kg, kind: 'carton' as const })),
];

/** v2.9 §1.8 — costo operativo dell'incartonamento (€ per cartone, lavoro e consumi). */
export const cartoningCostPerCarton = '0.12';
/** I — incartonamento a mano senza incartonatrice: cartoni/h della postazione e manodopera € a cartone (× indice salari). */
export const manualCartoning = { cartonsPerHour: 60, laborPerCarton: '0.35' } as const;

/** v2.9 §1.8 — sconti sull'acquisto di packaging per ordine (interpolazione lineare, B). */
export const packagingDiscountPoints = [[1000, 0], [5000, 0.05], [10000, 0.10], [25000, 0.15], [50000, 0.20], [100000, 0.25], [250000, 0.30], [500000, 0.35]] as const;

/**
 * Prodotti (§2, §10, §11). account = conto delle rimanenze; decay = classe di deterioramento;
 * kgPerUnit = peso lordo per unità (occupazione di spazio).
 */
export const products = [
  { code: 'olive_fresh', name: 'Olive fresche', unit: 'kg', account: '1200', decay: 'freshOrdinary', kgPerUnit: 1, food: true },
  { code: 'olive_debittered', name: 'Olive deamarizzate', unit: 'kg', account: '1210', decay: 'treatedOlives', kgPerUnit: 1, food: true },
  { code: 'olive_dolcificata', name: 'Olive dolcificate (sfuse)', unit: 'kg', account: '1210', decay: 'treatedOlives', kgPerUnit: 1, food: true },
  { code: 'olive_sivigliana', name: 'Olive alla sivigliana (sfuse)', unit: 'kg', account: '1210', decay: 'treatedOlives', kgPerUnit: 1, food: true },
  { code: 'olive_schiacciate', name: 'Olive schiacciate (sfuse)', unit: 'kg', account: '1210', decay: 'treatedOlives', kgPerUnit: 1, food: true },
  { code: 'olive_pitted', name: 'Olive denocciolate (sfuse)', unit: 'kg', account: '1210', decay: 'treatedOlives', kgPerUnit: 1, food: true },
  { code: 'olive_condite', name: 'Olive condite (sfuse)', unit: 'kg', account: '1210', decay: 'treatedOlives', kgPerUnit: 1.02, food: true },
  { code: 'pate_base', name: 'Base patè di olive (sfusa)', unit: 'kg', account: '1210', decay: 'treatedOlives', kgPerUnit: 1, food: true },
  { code: 'oil_bulk', name: 'Olio sfuso', unit: 'l', account: '1210', decay: 'oilSilosOrdinary', kgPerUnit: 0.915, food: true },
  ...packagingCatalog.map((p) => ({ code: p.code, name: p.name, unit: 'unit', account: '1230', decay: null, kgPerUnit: p.kgPerUnit, food: false })),
  ...Object.entries(packingFormats).map(([code, f]) => ({ code, name: `${families[f.family].name} — ${f.format}`, unit: 'unit', account: '1220',
    decay: (/^oil_(tank|drum|ibc)_/.test(code) ? 'oilDrumsIbc' : 'packaged') as 'oilDrumsIbc' | 'packaged',
    kgPerUnit: f.grossKg, food: true })),
] as ReadonlyArray<{ code: string; name: string; unit: 'kg' | 'l' | 'unit'; account: string; decay: keyof typeof decayPerHour | null; kgPerUnit: number; food: boolean }>;
export type ProductCode = string;

/**
 * I v2.9 §7.1 — classe dell'olio da qualità e acidità simulata. L'EVO copre i segmenti da Economy
 * (≥ 50) in su: la soglia di qualità per l'EVO è quella Standard (65), il vergine da 50; sotto è lampante.
 */
export const oilClasses = { evoMin: 65, virginMin: 50 } as const;

/**
 * v2.9 §8.2 (B) — segmento di lavorazione scelto dal giocatore: costo operativo, capacità effettiva,
 * qualità minima in ingresso e perdita di qualità (v2.9 §7.4: Standard −1…−4, Premium 0…−2; valori
 * centrali I). Indipendente dall'abbonamento Premium.
 */
export const processingSegments = {
  economy: { name: 'Economy', costFactor: '0.90', capacityFactor: '1.00', minQuality: 50, qualityDelta: -3 },
  standard: { name: 'Standard', costFactor: '1.00', capacityFactor: '1.00', minQuality: 65, qualityDelta: -2.5 },
  premium: { name: 'Premium', costFactor: '1.30', capacityFactor: '0.80', minQuality: 86, qualityDelta: -1 },
  luxury: { name: 'Luxury (solo EVO)', costFactor: '1.60', capacityFactor: '0.65', minQuality: 93, qualityDelta: -0.5 },
} as const;
export type ProcessingSegment = keyof typeof processingSegments;

/**
 * v2.9 §1 / catalogo v3.0 §4 — ricette. Costi interni per unità di input (manodopera × indice
 * regionale + altri costi), già comprensivi di consumabili, lavoro ed energia. Rese in massa.
 * Il lavaggio/selezione (€0,030/kg) si addebita una volta, alla prima lavorazione delle olive fresche.
 * Nessun sottoprodotto commerciabile né costo di smaltimento (v2.1 §11): le perdite di resa restano interne.
 */
export const processes = {
  calibration: { name: 'Crivellatura (calibrazione)', kind: 'continuous', machine: 'calibrator', inputUnit: 'kg', labor: '0.010', other: '0.015', setupSeconds: 600,
    contractor: { capacityKgH: 10000, pricePerKg: '0.080', setupSeconds: 1800 } },
  /** Molitura + lavaggio €0,130/kg; microfrantoio integrato o linea modulare (decanter + lavatrice, frangitore, gramolatrice, separatore). */
  milling: { name: 'Molitura', kind: 'continuous', machine: 'micro_mill', machines: ['micro_mill', 'decanter'], lineRequires: { decanter: ['washer', 'oil_crusher', 'malaxer', 'separator'] },
    inputUnit: 'kg', labor: '0.052', other: '0.078', setupSeconds: 900 },
  /**
   * v3.1 §3.1 — lavaggio/selezione (€0,030/kg, una sola volta) e carico manuale nel fusto o nel silo
   * (600 kg/h per operatore, §4.1). Il lavoro di carico è movimentazione esplicita oltre i €170/t storici.
   */
  table_load: { name: 'Lavaggio, selezione e carico nel contenitore', kind: 'continuous', machine: null, inputUnit: 'kg', setupSeconds: 0, minQuality: 50,
    kgPerOperatorHour: 600, maxOperators: 10 },
  /**
   * v3.1 §3.1–3.2 — deamarizzazione nel contenitore: 2 h, resa 95%. Budget €0,055/kg di olive fresche
   * iniziali (base comune della catena), ripartizione B 60% consumabili / 40% lavoro ed energia; il fattore
   * operativo del contenitore si applica alla sola quota lavoro/energia. Nessun avviamento delle vecchie vasche.
   */
  debittering: { name: 'Deamarizzazione', kind: 'batch', machine: null, inputUnit: 'kg', batchHours: 2, yield: '0.95', minQuality: 50,
    budgetPerFreshKg: '0.055', consumablesShare: '0.60', consumables: [{ item: 'debittering_agent', share: '0.80' }, { item: 'water', share: '0.20' }],
    laborShareOfLaborEnergy: '0.75', liquidLitresPerKg: '0.40' },
  /** v3.1 §3.1 — salamoia e maturazione sivigliana nello stesso contenitore: 24 h, resa 0,8947 (→ 85%); €0,060/kg fresco, 65% consumabili. */
  fermentation: { name: 'Salamoia e maturazione', kind: 'batch', machine: null, inputUnit: 'kg', batchHours: 24, yield: '0.894736842105263', minQuality: 50,
    budgetPerFreshKg: '0.060', consumablesShare: '0.65', consumables: [{ item: 'salt', share: '0.70' }, { item: 'water', share: '0.30' }],
    laborShareOfLaborEnergy: '0.75', liquidLitresPerKg: '0.40' },
  /**
   * v3.5.1 §8.1–8.2 (B) — due basi alternative, un solo avvio di trattamento e maturazione nel contenitore
   * obbligatorio per il metodo. Dolcificata (DO): fusto rosso 220 L, 21 h reali, resa 0,90, €0,070/kg in
   * ingresso. Sivigliana (SV): silo in vetroresina, 49 h, resa 0,85, €0,115/kg. Le tariffe comprendono
   * soda, sale, acqua, aromi e lavoro ordinario (nessuno stock separato, §4.1); la ripartizione interna serve
   * solo a mostrare le quantità equivalenti. La durata DO (1–2 mesi simulati) è provvisoria: da confermare.
   */
  treatment_do: { name: 'Dolcificazione e maturazione (fusto rosso)', kind: 'batch', machine: null, inputUnit: 'kg', batchHours: 21, yield: '0.90', minQuality: 50,
    budgetPerFreshKg: '0.070', consumablesShare: '0.60', consumables: [{ item: 'debittering_agent', share: '0.50' }, { item: 'salt', share: '0.30' }, { item: 'water', share: '0.20' }],
    laborShareOfLaborEnergy: '0.75', liquidLitresPerKg: '0.40' },
  treatment_sv: { name: 'Sivigliana: deamarizzazione, salamoia e maturazione (silo PRFV)', kind: 'batch', machine: null, inputUnit: 'kg', batchHours: 49, yield: '0.85', minQuality: 50,
    budgetPerFreshKg: '0.115', consumablesShare: '0.62', consumables: [{ item: 'debittering_agent', share: '0.45' }, { item: 'salt', share: '0.40' }, { item: 'water', share: '0.15' }],
    laborShareOfLaborEnergy: '0.75', liquidLitresPerKg: '0.40' },
  /** Pulizia di un contenitore vuoto e sporco prima del riuso (B, vedi tableOliveContainers.cleaning). */
  container_cleaning: { name: 'Pulizia contenitori', kind: 'batch', machine: null, inputUnit: 'unit', batchHours: 1, minQuality: 0 },
  /** v3.5.1 §8.2 — schiacciatura finale della sola dolcificata: €0,040/kg, resa 0,98. Nessuna seconda maturazione. */
  crushing: { name: 'Schiacciatura', kind: 'continuous', machine: 'crusher', inputUnit: 'kg', labor: '0.025', other: '0.015', setupSeconds: 600, yield: '0.98', minQuality: 50 },
  /** v3.5.1 §8.2 — denocciolatura finale della sola sivigliana con selezione inclusa: €0,080/kg, resa 0,82 (perdite di selezione comprese). */
  pitting: { name: 'Denocciolatura e selezione', kind: 'continuous', machine: 'pitter', inputUnit: 'kg', labor: '0.030', other: '0.050', setupSeconds: 900, yield: '0.82', minQuality: 50,
    opticalSelectionPerKg: '0' },
  /** Patè: triturazione + miscelazione €0,120/kg olive; 100 l di EVO ogni 1.000 kg; resa olive 96% (+ massa dell'olio). */
  pate: { name: 'Patè (triturazione e miscelazione)', kind: 'continuous', machine: 'grinder', requires: ['mixer'], inputUnit: 'kg', labor: '0.050', other: '0.070', setupSeconds: 900,
    yield: '0.96', oilLitresPerKg: '0.1', minQuality: 50 },
  /** Condite: 20 l d'olio ogni 1.000 kg, miscelazione €0,080/kg, maturazione 1 h; uscita = kg sgocciolati in ingresso. */
  seasoning: { name: 'Condimento (olive condite)', kind: 'continuous', machine: 'mixer', inputUnit: 'kg', labor: '0.040', other: '0.040', setupSeconds: 3600,
    oilLitresPerKg: '0.02', minQuality: 50 },
  bottling: { name: 'Imbottigliamento', kind: 'continuous', machine: 'bottler', requires: ['capper_labeler'], inputUnit: 'unit', labor: '0.040', other: '0.030', setupSeconds: 600 },
  jarring: { name: 'Invasettamento', kind: 'continuous', machine: 'jar_filler', requires: ['jar_capper'], inputUnit: 'unit', labor: '0.040', other: '0.030', setupSeconds: 600,
    pasteurizer: 'pasteurizer', pasteurizationPerUnit: '0.025' },
  /**
   * v3.1 §5.1 (B) — vaschette retail: €0,09/unità comprensivi di dosaggio e sigillatura; contoterzismo
   * €0,20/unità escluso packaging (portata e preparazione del contoterzista proposte da me, I).
   */
  traying: { name: 'Confezionamento in vaschette', kind: 'continuous', machine: 'retail_tray_sealer', requires: [], inputUnit: 'unit', labor: '0.050', other: '0.040', setupSeconds: 600,
    contractor: { pricePerUnit: '0.20', capacityUnitsH: 3000, setupSeconds: 3600 } },
  /** v2.9 §1.8 — secchiello €0,35 a confezione (riempitrice + chiuditrice). */
  bucketing: { name: 'Riempimento secchielli', kind: 'continuous', machine: 'bucket_filler', requires: ['bucket_closer'], inputUnit: 'unit', labor: '0.200', other: '0.150', setupSeconds: 600 },
  /** v2.9 §1.8 — fusto €1,50. */
  olive_drumming: { name: 'Riempimento fusti di olive', kind: 'continuous', machine: 'olive_drum_filler', requires: [], inputUnit: 'unit', labor: '0.800', other: '0.700', setupSeconds: 900 },
  /** v2.9 §1.8 — fusto €1,50; taniche come i secchielli, €0,35 (I). */
  oil_drumming: { name: 'Riempimento fusti e taniche di olio', kind: 'continuous', machine: 'oil_drum_filler', requires: [], inputUnit: 'unit', labor: '0.800', other: '0.700', setupSeconds: 900,
    tankLabor: '0.200', tankOther: '0.150' },
  /** v2.9 §1.8 — IBC €5. */
  ibc_filling: { name: 'Riempimento IBC', kind: 'continuous', machine: 'ibc_filler', requires: [], inputUnit: 'unit', labor: '2.500', other: '2.500', setupSeconds: 1200 },
  transfer: { name: 'Trasporto', kind: 'continuous', machine: null, inputUnit: 'kg', capacityKgH: 20000 },
} as const;
export type ProcessCode = keyof typeof processes;
/** v2.9 §1 / v3.1 §3.1 — lavaggio e selezione delle olive fresche da mensa (€0,030/kg), una sola volta, al carico nel contenitore. */
export const washing = { labor: '0.015', other: '0.015' } as const;

/** v3.1 §3.2 — consumabili del catalogo v3.0 (prezzi di riferimento delle quantità equivalenti simulate). */
export const consumablePrices = {
  debittering_agent: { name: 'Materiale deamarizzante (soda, equivalente di gioco)', unit: 'kg', price: '1.20' },
  salt: { name: 'Sale', unit: 'kg', price: '0.25' },
  water: { name: 'Acqua industriale', unit: 'm³', price: '1.80' },
  energy: { name: 'Energia', unit: 'kWh', price: '0.25' },
  detergent: { name: 'Detergente', unit: 'l', price: '2.50' },
  aroma_mix: { name: 'Mix aromi', unit: 'kg', price: '5' },
} as const;
export type ConsumableCode = keyof typeof consumablePrices;

/**
 * v3.1 §2 — contenitori delle olive da mensa. Silos in vetroresina (macchine installate, sopra) e fusti
 * alimentari riutilizzabili acquistati in quantità. Capacità utile = kg di olive a riempimento standard
 * (fusti: ipotesi 70% del nominale, B); volume lordo e liquido registrati a parte. Fattori operativi B
 * sulla sola quota lavoro/energia delle fasi, mai su consumabili o olive. Liquido di processo I: 0,40 l/kg.
 */
export const tableOliveContainers = {
  tankOperatingFactor: { S: '1.10', M: '1.00', L: '0.85', XL: '0.70' } as Record<string, string>,
  /** I: volume lordo dei silos = capacità utile / 0,70 (stessa ipotesi di riempimento dei fusti). */
  tankGrossVolumeFactor: '1.4286',
  drumOperatingFactor: '1.30',
  drumUsefulShare: '0.70',
  drums: [
    { nominal: 50, price: '12', tareKg: 5 },
    { nominal: 100, price: '19', tareKg: 7 },
    { nominal: 150, price: '26', tareKg: 9.5 },
    { nominal: 200, price: '32', tareKg: 11 },
    { nominal: 250, price: '38', tareKg: 12.5 },
    /** v3.5.1 §8.1 (B): fusto rosso alimentare 220 L nominali, 150 kg utili sgocciolati, €35. Contenitore obbligatorio della DO. */
    { nominal: 220, price: '35', tareKg: 11.5, usefulKg: 150, red: true },
  ] as ReadonlyArray<{ nominal: number; price: string; tareKg: number; usefulKg?: number; red?: boolean }>,
  /**
   * B (proposta mia): pulizia prima del riuso — ore di lavoro attivo, detergente (l) e acqua (m³) per
   * contenitore; nessun salario per ore passive.
   */
  cleaning: {
    drum: { laborHours: '0.10', detergentL: '0.05', waterM3: '0.02' },
    tank: {
      S: { laborHours: '0.5', detergentL: '1', waterM3: '0.5' }, M: { laborHours: '1', detergentL: '2', waterM3: '1.5' },
      L: { laborHours: '2', detergentL: '5', waterM3: '5' }, XL: { laborHours: '4', detergentL: '10', waterM3: '12' },
    } as Record<string, { laborHours: string; detergentL: string; waterM3: string }>,
  },
} as const;
export const drumSpec = (nominal: number) => {
  const d = tableOliveContainers.drums.find((x) => x.nominal === nominal);
  if (!d) return null;
  return { ...d, code: `drum_${nominal}`, name: d.red ? `Fusto rosso ${nominal} L` : `Fusto alimentare ${nominal} kg`,
    usefulKg: d.usefulKg ?? Number((nominal * Number(tableOliveContainers.drumUsefulShare)).toFixed(3)), grossVolumeL: nominal };
};

/**
 * v3.5.1 §7–§8 — basi da mensa: contenitore obbligatorio e prodotto. Decisione del proprietario (26/11/2026):
 * i calibri sono **consigliati**, non obbligatori. Grandi (Super Mammouth…Giants) rendono meglio in
 * dolcificata, Extra Jumbo…Large in sivigliana; fuori raccomandazione la base si fa lo stesso con resa
 * ridotta (B, da confermare): resa × offRecommendationYieldFactor. Superior e Small restano olive da olio.
 * Le lavorazioni finali: schiacciatura solo DO; denocciolatura (e poi condite, patè) solo SV.
 */
export const tableTreatments = {
  do: { process: 'treatment_do', container: 'drum', drumNominal: 220, product: 'olive_dolcificata', name: 'Dolcificata',
    recommendedCalibres: ['super_mammouth', 'mammouth', 'super_colossal', 'colossal', 'giants'] },
  sv: { process: 'treatment_sv', container: 'tank', drumNominal: null, product: 'olive_sivigliana', name: 'Sivigliana',
    recommendedCalibres: ['extra_jumbo', 'jumbo', 'extra_large', 'large'] },
} as const;
export type TableMethod = keyof typeof tableTreatments;
/** B (proposta, da confermare): fattore sulla resa del trattamento per calibri fuori raccomandazione. */
export const offRecommendationYieldFactor = '0.94';
/** Resa del trattamento per metodo e calibro (consigliato: resa piena; altrimenti ridotta). */
export const treatmentYield = (method: TableMethod, calibre: string | null) => {
  const base = Number(processes[tableTreatments[method].process].yield);
  const recommended = !!calibre && (tableTreatments[method].recommendedCalibres as readonly string[]).includes(calibre);
  return { yield: recommended ? base : Number((base * Number(offRecommendationYieldFactor)).toFixed(6)), recommended };
};
export const finishingInputs = { crushing: ['olive_dolcificata'], pitting: ['olive_sivigliana'], seasoning: ['olive_pitted'], pate: ['olive_pitted'] } as const;

/**
 * v3.1 §4.1 (B) — lavoro manuale a ore: €20 per ora reale × indice salari regionale, nessuna paga fissa.
 * Portate per operatore (ciclo completo: dosaggio, chiusura, verifica). Un operatore per banco: si
 * parallelizza comprando altri banchi.
 */
export const manualWork = {
  hourlyRate: '20',
  transferKgPerHour: 600,
  units: {
    bucket: { 5: 60, 10: 45, 15: 35 } as Record<number, number>,
    drum: { 50: 12, 100: 8, 150: 6, 200: 5, 250: 4 } as Record<number, number>,
  },
  station: 'manual_bulk_station',
} as const;

/**
 * Catalogo v3.0 «Logistica» (B) — trasporto conto terzi: fisso per spedizione + €/kg lordo, tempo in
 * ore reali secondo la distanza. Classe dalla coppia di regioni (I): stessa regione = locale, stesso
 * paese = nazionale, UE = europeo, verso/da Tunisia = Mediterraneo extra UE. Refrigerato +35%.
 */
export const transportTariffs = {
  local: { name: 'Locale', fixed: '25', perKg: '0.025', hours: 0.5 },
  regional: { name: 'Regionale', fixed: '60', perKg: '0.045', hours: 1.5 },
  national: { name: 'Nazionale', fixed: '150', perKg: '0.09', hours: 3 },
  european: { name: 'Europeo', fixed: '300', perKg: '0.15', hours: 6 },
  mediterranean: { name: 'Mediterraneo extra UE', fixed: '400', perKg: '0.20', hours: 9 },
  refrigeratedSurcharge: '0.35',
} as const;
export const regionCountry: Record<string, string> = Object.fromEntries(regions.map((r) => [r.code, r.country]));
export function transportClass(fromRegion: string, toRegion: string): 'local' | 'national' | 'european' | 'mediterranean' {
  if (fromRegion === toRegion) return 'local';
  const a = regionCountry[fromRegion]; const b = regionCountry[toRegion];
  if (a === b) return 'national';
  if (a === 'TN' || b === 'TN') return 'mediterranean';
  return 'european';
}

// =====================================================================
// Commerciale (catalogo v3.0)
// =====================================================================

/**
 * v2.9 §8.2 / catalogo v3.0 «Segmenti» (B). Reputazione minima = affidabilità commerciale (0–100) (I).
 * commercial: % dei ricavi delle vendite NPC (marketing + distribuzione). Luxury solo EVO.
 */
export const segments = [
  { code: 'economy', name: 'Economy', minQuality: 50, minDesign: 20, minReputation: 0, discountFactor: '1', commercial: { marketing: '0.01', distribution: '0.02' } },
  { code: 'standard', name: 'Standard', minQuality: 65, minDesign: 40, minReputation: 15, discountFactor: '0.85', commercial: { marketing: '0.03', distribution: '0.04' } },
  { code: 'premium', name: 'Premium', minQuality: 86, minDesign: 75, minReputation: 50, discountFactor: '0.60', commercial: { marketing: '0.03', distribution: '0.04' } },
  { code: 'luxury', name: 'Luxury', minQuality: 93, minDesign: 90, minReputation: 80, discountFactor: '0.35', commercial: { marketing: '0.15', distribution: '0.10' }, oilOnly: true },
] as const;
export type SegmentCode = (typeof segments)[number]['code'];

/**
 * v3.5.1 §9 (B: listino da testare) — olive da mensa e patè senza segmenti commerciali. Prezzo per kg
 * sgocciolato (patè netto) per canale: stock (grossisti, industria), Ho.Re.Ca. (sfuso e ristorazione),
 * retail (confezioni al dettaglio). Prezzo = base canale × classe × qualità × certificazione × mercato ×
 * (1 − sconto volume × 0,85). Un solo coefficiente di classe e uno di qualità; nessun premio di segmento,
 * nessun requisito di design o reputazione. Le classi distribuiscono la domanda solo dove ammissibili.
 */
export const tableCommerce = {
  prices: {
    dolcificata: { stock: '3.80', horeca: '5.00', retail: '8.50' },
    schiacciate: { stock: '4.30', horeca: '5.80', retail: '10.00' },
    sivigliana: { stock: '3.60', horeca: '4.80', retail: '8.00' },
    denocciolate: { stock: '5.20', horeca: '6.50', retail: '12.00' },
    condite: { stock: '6.20', horeca: '7.80', retail: '14.00' },
    pate: { stock: '8.50', horeca: '11.00', retail: '19.00' },
  } as Record<string, { stock: string; horeca: string; retail: string }>,
  classes: {
    grandi: { name: 'Grandi', factor: '1.25', calibres: ['super_mammouth', 'mammouth', 'super_colossal', 'colossal', 'giants'] },
    medie: { name: 'Medie', factor: '1.00', calibres: ['extra_jumbo', 'jumbo', 'extra_large'] },
    piccole: { name: 'Piccole', factor: '0.80', calibres: ['large'] },
  } as Record<string, { name: string; factor: string; calibres: string[] }>,
  /** Classi realmente producibili per famiglia, con la quota di domanda (SV 75% medie / 25% piccole). */
  familyClasses: {
    dolcificata: [['grandi', 1]], schiacciate: [['grandi', 1]],
    sivigliana: [['medie', 0.75], ['piccole', 0.25]], denocciolate: [['medie', 0.75], ['piccole', 0.25]], condite: [['medie', 0.75], ['piccole', 0.25]],
    pate: [],
  } as Record<string, Array<[string, number]>>,
  /** Qualità continua (I: si prezza la qualità minima richiesta): <50 inidoneo. */
  qualityFactors: [[93, '1.35'], [86, '1.20'], [76, '1.05'], [65, '1.00'], [50, '0.80']] as ReadonlyArray<readonly [number, string]>,
  /** I — distribuzione della qualità minima richiesta dalle commesse. */
  minQualityWeights: [[50, 15], [65, 35], [76, 30], [86, 15], [93, 5]] as ReadonlyArray<readonly [number, number]>,
  /** Unico fattore di sconto volume per la mensa (ex Standard). */
  discountFactor: '0.85',
  /** Costi commerciali in % dei ricavi (ex Standard). */
  commercial: { marketing: '0.03', distribution: '0.04' },
} as const;
export const isTableFamily = (f: string) => f in tableCommerce.prices;

/**
 * v3.5.1 §6 (I/B) — rete di agricoltori NPC e credito commerciale. Agricoltori persistenti per regione con
 * produzione finita per annata; conferimento in stabilimento il sabato, senza trasporto a carico del
 * compratore; categorie intere (mensa, olio o entrambe), un acquirente per categoria per annata. Anticipo
 * alla consegna, saldo automatico mercoledì (+4 giorni) o giovedì (+5) secondo le condizioni.
 */
export const farmerNetwork = {
  /** I: agricoltori per regione abilitata (non si creano NPC per ogni richiesta). */
  perRegion: 24,
  /** B §6.2: distribuzione delle superfici (ha) con le quote. */
  sizeBands: [[0.5, 1, 25], [1, 3, 30], [3, 5, 20], [5, 10, 15], [10, 20, 7], [20, 50, 2], [50, 80, 1]] as ReadonlyArray<readonly [number, number, number]>,
  /** I: variabilità annuale della resa rispetto alla resa di catalogo della cultivar. */
  yieldRange: ['0.70', '1.10'],
  /** I: quota del raccolto conferito come mensa (da classificare) per cultivar da mensa o miste (esempio §6.4: 80/20). */
  tableShare: '0.80',
  /** I: metodo di raccolta per superficie (fino a 3 ha a mano o agevolata, oltre meccanica). */
  mechanicalFromHa: 3,
  /** Consegna il sabato (giorno 5 dell'annata) alle 08:00. */
  deliveryDay: 5, deliveryHour: 8,
  /** Storico v3.5.1 (rosa non esclusiva con limite per livello di rete): non più usato dal gioco, resta per il gate v3.5.2. */
  rosterInitial: 4, rosterPerNetworkLevel: 3,
  /**
   * v3.5.3 consolidato §1 R/B — rete personale esclusiva e persistente: agricoltori iniziali della startup (indicativo 10–20),
   * espansione con la ricerca fornitori (costo e nominativi per ricerca B), nessun limite artificiale al numero.
   */
  personalInitial: 12, searchCost: '1000', searchYield: 4,
  names: ['Giuseppe Lo Bue', 'Rosa Ferrante', 'Antonino Russo', 'Maria Cusumano', 'Salvatore Pace', 'Francesca Bono', 'Vito Gentile', 'Caterina Leone',
    'Pietro Marino', 'Anna Greco', 'Calogero Messina', 'Lucia Barone', 'Domenico Vitale', 'Giovanna Rizzo', 'Carmelo Sciortino', 'Teresa Amato',
    'Michele Galati', 'Concetta Lombardo', 'Rosario Ferraro', 'Angela Parisi', 'Filippo Caruso', 'Grazia Morello', 'Gaetano Riccobono', 'Nunzia Palazzolo'],
} as const;

export const tradeCredit = {
  /** B §6.3: affidabilità commerciale iniziale (distinta da rating bancario e brand). */
  initialReliability: 65,
  /** B §6.3: anticipo minimo per fascia di affidabilità (soglia minima → quota). */
  advanceBands: [[90, '0.20'], [75, '0.30'], [60, '0.50'], [40, '0.70'], [0, '1.00']] as ReadonlyArray<readonly [number, string]>,
  /** Saldo: mercoledì (+4 giorni dal sabato) con anticipo ≥ 50%, altrimenti giovedì (+5). */
  wednesdayDays: 4, thursdayDays: 5,
  /** B (prototipo): plafond = quota del patrimonio prudenziale (cassa disponibile + scorte − debiti verso fornitori aperti). */
  creditLimitShare: '0.50',
  /** B: penalità di affidabilità per un saldo scaduto (una volta per evento), premio per un saldo puntuale. */
  overduePenalty: 10, onTimeBonus: 2,
} as const;
export const advanceFor = (reliability: number) => Number(tradeCredit.advanceBands.find(([min]) => reliability >= min)![1]);

/** Catalogo v3.0 §2 (B) — listino base incassato dal produttore: €/l olio, €/kg sgocciolato olive, €/kg netto patè. */
export const listPrices: Record<string, Partial<Record<SegmentCode, string>>> = {
  virgin: { economy: '6', standard: '7' },
  evo: { economy: '8', standard: '11', premium: '19', luxury: '38' },
  evo_mono: { economy: '9', standard: '13', premium: '23', luxury: '45' },
  // v3.5.1 §9: olive da mensa e patè non hanno più listini per segmento (vedi tableCommerce).
};
/** Catalogo v3.0 §2 — sfusi: riferimento industriale libero (secondario) e base NPC Ho.Re.Ca. (€/kg o €/l). */
export const bulkReferences = {
  oil_bulk: { virgin: '4.80', evo: '6.20', evo_premium: '7.44', evo_exceptional: '8.37' },
  // v3.5.1 §9.1 (B): stock (industrial) e Ho.Re.Ca. per kg sgocciolato, classe media e qualità base.
  olive_dolcificata: { industrial: '3.80', horeca: '5.00' },
  olive_sivigliana: { industrial: '3.60', horeca: '4.80' },
  olive_schiacciate: { industrial: '4.30', horeca: '5.80' },
  olive_pitted: { industrial: '5.20', horeca: '6.50' },
  olive_condite: { industrial: '6.20', horeca: '7.80' },
  pate_base: { industrial: '8.50', horeca: '11.00' },
  /** I: semilavorato senza listino; 85% della sivigliana. */ olive_debittered: { industrial: '2.40', horeca: '2.40' },
} as const;
/**
 * Decisione del proprietario (27/11/2026) — l'olio vale secondo la cultivar d'origine. Riferimento EVO sfuso
 * franco frantoio per origine (B): Nocellara 9,50 €/L (si vende fra 9,50 e 10), altre italiane 8,00
 * (Biancolilla 8 €), greche, spagnole/portoghesi e tunisine molto meno (rapporti di mercato IT/GR 1,5, IT/ES 1,7,
 * IT/TN 2,1 applicati a 8,00). Solo la Nocellara è un olio premium: le altre origini non salgono oltre l'EVO
 * standard, qualunque sia la qualità (niente olive spagnole vendute come olio premium). Un olio da più origini
 * vale come l'origine più bassa.
 */
export const OIL_ORIGINS = {
  nocellara: { name: 'Nocellara', evo: '9.50', premium: true },
  italiana: { name: 'Italiana', evo: '8.00', premium: false },
  greca: { name: 'Greca', evo: '5.30', premium: false },
  iberica: { name: 'Spagnola/portoghese', evo: '4.70', premium: false },
  tunisina: { name: 'Tunisina', evo: '3.80', premium: false },
} as const;
export type OilOrigin = keyof typeof OIL_ORIGINS;
/** Dalla più bassa alla più alta (miscele: vale l'origine più bassa). */
export const OIL_ORIGIN_RANK: readonly OilOrigin[] = ['tunisina', 'iberica', 'greca', 'italiana', 'nocellara'];
export const cultivarOilOrigin: Record<string, OilOrigin> = {
  nocellara: 'nocellara', biancolilla: 'italiana', coratina: 'italiana', bella_cerignola: 'italiana',
  kalamon: 'greca', manzanilla: 'iberica', arbequina: 'iberica', chemlali: 'tunisina', lecciana: 'italiana',
  leccino: 'italiana', picual: 'iberica', hojiblanca: 'iberica', koroneiki: 'greca', tsounati: 'greca', chalkidiki: 'greca',
};
/** Origine dell'olio dei fornitori NPC per regione (producono l'olio tipico della zona). */
export const regionOilOrigin: Record<string, OilOrigin> = {
  sicilia: 'nocellara', puglia: 'italiana', andalusia: 'iberica', alentejo: 'iberica', peloponneso: 'greca', tunisia: 'italiana',
  italia_centrale: 'italiana', catalogna: 'iberica', creta: 'greca', macedonia: 'greca',
};
/** Fattori di grado sul riferimento dell'origine (B): vergine come 6,50/7,80; premium ed eccezionale solo per origini premium. */
export const oilGradeFactor: Record<string, string> = { virgin: '0.83', evo: '1', evo_premium: '1.03', evo_exceptional: '1.05' };
/** I listini dell'olio confezionato sono riferiti all'olio italiano: le altre origini in proporzione al loro riferimento. */
export const OIL_LIST_ORIGIN: OilOrigin = 'italiana';
/** B: origini richieste dalle commesse di olio Economy/Standard (Premium e Luxury: solo Nocellara). */
export const commissionOilOriginWeights: ReadonlyArray<readonly [OilOrigin, number]> = [['nocellara', 0.15 / 0.9], ['italiana', 0.35 / 0.9], ['greca', 0.15 / 0.9], ['iberica', 0.25 / 0.9]] /* v3.5.3: quota tunisina ridistribuita senza aumentare il totale */;
/** Catalogo v3.0 §2 — maggiorazioni di certificazione (non si moltiplicano fra loro). */
export const certificationPremiums = { bio: '0.20', dop: '0.15', both: '0.30' } as const;
/** Catalogo v3.0 §2 — sconto volume sulla quantità totale del contratto (kg o l), interpolato; × fattore segmento. */
export const volumeDiscountPoints = [[100, 0], [500, 0.03], [1000, 0.06], [2500, 0.10], [5000, 0.15], [10000, 0.20], [25000, 0.25], [50000, 0.30], [100000, 0.35], [200000, 0.40]] as const;
/** Catalogo v3.0 §2 — fattore qualità sul prezzo NPC (sulla qualità minima richiesta dalla commessa, I). */
export const commissionQualityFactors = [[95, '1.30'], [90, '1.20'], [80, '1.10'], [70, '1.00'], [60, '0.90'], [0, '0.80']] as const;
/** Catalogo v3.0 §2 — fattore mercato. */ export const marketFactorRange = ['0.85', '1.15'] as const;
/** v2.9 §5.3 (B) — penale sul valore mancante a seconda della quota consegnata (bonus solo al 100%). */
export const penaltyTiers = [[1, '0'], [0.95, '0.05'], [0.8, '0.10'], [0.5, '0.15'], [0, '0.20']] as const;

/**
 * R/B §13 — mercato secondario: solo semilavorati e prodotti finiti conformi (mai olive fresche).
 * Specifiche: classe e grado dell'olio (vergine, EVO, EVO premium > 85, EVO eccezionale ≥ 93),
 * calibro per le olive, «base» per il patè; suffisso _bio/_dop per i lotti certificati.
 */
export const OIL_SPECS = ['virgin', 'evo', 'evo_premium', 'evo_exceptional'] as const;
export const secondaryMarket = {
  /** B */ feeRate: '0.005',
  /** I */ defaultOrderHours: 48,
  /** I */ maxOrderHours: 168,
  products: [
    { code: 'oil_bulk', specBy: 'oilClass', specs: OIL_SPECS, revenueAccount: '4100', destination: 'silo' },
    ...(['olive_debittered', 'olive_dolcificata', 'olive_sivigliana', 'olive_schiacciate', 'olive_pitted', 'olive_condite'] as const).map((code) =>
      ({ code, specBy: 'category', specs: TABLE_CALIBRES, revenueAccount: '4100', destination: 'facility_warehouse' })),
    { code: 'pate_base', specBy: 'fixed', specs: ['base'], revenueAccount: '4100', destination: 'facility_warehouse' },
    ...Object.entries(packingFormats).map(([code, f]) => ({ code, specBy: f.family === 'oil' ? 'oilClass' : f.family === 'pate' ? 'fixed' : 'category',
      specs: f.family === 'oil' ? OIL_SPECS : f.family === 'pate' ? ['base'] : TABLE_CALIBRES, revenueAccount: '4200', destination: 'facility_warehouse' })),
  ] as ReadonlyArray<{ code: string; specBy: 'oilClass' | 'category' | 'fixed'; specs: readonly string[]; revenueAccount: string; destination: 'silo' | 'facility_warehouse' }>,
  bioSuffix: '_bio',
  dopSuffix: '_dop',
} as const;

/**
 * Prezzi di riferimento NPC sul secondario: ancorati ai riferimenti industriali del catalogo v3.0
 * (sfuso) e al listino Standard × contenuto (confezionato); il calibro pesa con il suo fattore.
 */
export const fundamentalPricing = {
  /** §13; ε minimo, poi scalato sul volume NPC di una finestra (I) */ reference: { mu: '0.15', alpha: '0.08', maxChange: '0.08', epsilon: '100' },
} as const;

/**
 * B §16 — NPC per regione, con bilancio reale. Volumi per annata a N_effective = 100 tarati su
 * 2 regioni e ripartiti sulle regioni abilitate. Fornitori: stock finito offerto sul secondario.
 * Grossisti: budget finito di acquisto, rivenduto a clienti esterni al perimetro.
 */
export const npcActors = [
  { role: 'supplier', name: 'Oleificio NPC', capital: '1500000', askMarkup: '0.04', windowShare: '0.25',
    volumes: { 'oil_bulk:evo': 3000, 'oil_bulk:virgin': 2000, 'olive_sivigliana:giants': 1500, 'olive_sivigliana:extra_jumbo': 2000,
      'olive_schiacciate:extra_jumbo': 800, 'olive_pitted:extra_jumbo': 800, 'denocciolate_jar_300:extra_jumbo': 1000, 'pate_jar_180:base': 800 } },
  { role: 'wholesaler', name: 'Grossista NPC', capital: '1500000', bidDiscount: '0.06', windowShare: '0.25',
    volumes: { 'oil_bulk:evo': 4000 * MARKET_SCALE, 'oil_bulk:virgin': 3000 * MARKET_SCALE, 'olive_sivigliana:giants': 2000 * MARKET_SCALE, 'olive_sivigliana:extra_jumbo': 2500 * MARKET_SCALE,
      'olive_debittered:giants': 1500 * MARKET_SCALE, 'olive_debittered:extra_jumbo': 1500 * MARKET_SCALE, 'oil_bottle_500:evo': 3000 * MARKET_SCALE,
      'olive_schiacciate:extra_jumbo': 1000 * MARKET_SCALE, 'olive_pitted:extra_jumbo': 1200 * MARKET_SCALE, 'pate_base:base': 300 * MARKET_SCALE, 'sivigliana_jar_300:extra_jumbo': 1500 * MARKET_SCALE,
      'denocciolate_jar_300:extra_jumbo': 1500 * MARKET_SCALE, 'pate_jar_180:base': 1000 * MARKET_SCALE } },
] as const;

/**
 * Catalogo v3.0 «Certificazioni» (R: solo BIO e DOP; B importi). Nessuna certificazione istantanea.
 * BIO agricolo: €1.500 + €80/ha, rinnovo €500 + €25/ha, attesa 3 annate. BIO industriale: €2.500,
 * rinnovo €900, 1 annata. DOP: €1.800, rinnovo €600, 1 annata, vincolata a regione e cultivar del
 * disciplinare simulato (non attestazioni reali, I) e a trasformazione nella regione d'origine.
 */
export const certifications = {
  bio: {
    name: 'Biologico (BIO)',
    plot: { applicationBase: '1500', applicationPerHa: '80', maintenanceBase: '500', maintenancePerHa: '25', conversionSeasons: 3 },
    facility: { application: '2500', maintenance: '900', conversionSeasons: 1 },
    /** I: i prodotti non compatibili col biologico (fitofarmaci di sintesi, concimi minerali) revocano la certificazione dell'appezzamento. */
    forbiddenTreatments: ['systemic_fungicide', 'mineral', 'flowering', 'growth'],
  },
  dop: {
    name: 'DOP (disciplinare simulato)',
    plot: { applicationBase: '1800', applicationPerHa: '0', maintenanceBase: '600', maintenancePerHa: '0', conversionSeasons: 1 },
    /** I — disciplinari simulati: cultivar ammesse per regione d'origine. */
    /** v3.5.3 consolidato §14.2 — una zona DOP di gioco per cultivar (semplificazione di game design, non disciplinari reali). */
    disciplinari: { sicilia: ['nocellara'], puglia: ['bella_cerignola', 'coratina'], italia_centrale: ['leccino'],
      andalusia: ['picual', 'hojiblanca', 'manzanilla'], catalogna: ['arbequina'], peloponneso: ['koroneiki', 'kalamon'],
      creta: ['tsounati'], macedonia: ['chalkidiki'] } as Record<string, string[]>,
    /** §14.2 — prodotti ammessi alla DOP per cultivar. */
    products: { nocellara: ['table', 'oil'], bella_cerignola: ['table'], coratina: ['oil'], leccino: ['oil'], picual: ['oil'], arbequina: ['oil'],
      hojiblanca: ['table', 'oil'], manzanilla: ['table'], koroneiki: ['oil'], tsounati: ['oil'], kalamon: ['table'], chalkidiki: ['table'] } as Record<string, string[]>,
  },
} as const;

/** I §2 — numero di regioni su cui sono tarati i volumi NPC (perimetro Alpha). */
export const regionVolumeBase = 2;

/** B §14 — rete commerciale: investimento incrementale e sviluppo (I) per livello. */
export const networkLevels = [
  { level: 1, name: 'Locale', cost: '0', devHours: 0, quantity: [100, 3000] },
  { level: 2, name: 'Regionale', cost: '10000', devHours: 24, quantity: [1000, 10000] },
  { level: 3, name: 'Nazionale', cost: '35000', devHours: 48, quantity: [5000, 50000] },
  { level: 4, name: 'Europeo', cost: '85000', devHours: 72, quantity: [10000, 150000] },
  { level: 5, name: 'Internazionale', cost: '180000', devHours: 96, quantity: [30000, 500000] },
] as const;

/** B §14 / catalogo v3.0 «Marketing» — campagne, K per livello di rete, decadimento della notorietà. */
export const marketing = {
  campaignTypes: [
    { code: 'social', name: 'Social advertising', min: '500', max: '10000' },
    { code: 'ecommerce', name: 'E-commerce', min: '1000', max: '20000' },
    { code: 'fair', name: 'Fiera', min: '1000', max: '15000' },
    { code: 'promo', name: 'GDO/promozione', min: '5000', max: '50000' },
  ],
  kByLevel: { 1: 10000, 2: 25000, 3: 60000, 4: 150000, 5: 300000 },
  /** I */ awarenessDecayPerSeason: '0.05',
  /** I */ reliabilityWeight: '0.2',
  /** Catalogo v3.0: creazione del marchio. */ brandCost: '500',
} as const;

/**
 * v2.9 §6 / catalogo v3.0 «Domanda potenziale» (B) — domanda finale annua per 1.000 attivi per
 * famiglia e segmento (l per l'olio, kg per olive e patè). Olio: si parte dal riferimento effettivo
 * di 2,8 milioni di litri (v2.9), non dal tetto di 6,5 milioni; Premium e Luxury in valori assoluti.
 * Scala con N_effective (domanda = valore × N_effective / 1.000) e si divide fra le regioni abilitate.
 */
export const npcDemand = {
  per1000: {
    oil: { economy: 1260000 * MARKET_SCALE, standard: 1120000 * MARKET_SCALE, premium: 392000 * MARKET_SCALE, luxury: 28000 * MARKET_SCALE },
    /** v3.5.1 §9.4 (B), kg per 1.000 attivi: nessun segmento per mensa e patè (la chiave «standard» è solo il contenitore del budget). Totale 6.100 t × MARKET_SCALE. */
    dolcificata: { standard: 1900000 * MARKET_SCALE },
    sivigliana: { standard: 500000 * MARKET_SCALE },
    schiacciate: { standard: 1200000 * MARKET_SCALE },
    denocciolate: { standard: 1600000 * MARKET_SCALE },
    condite: { standard: 600000 * MARKET_SCALE },
    pate: { standard: 300000 * MARKET_SCALE },
  } as Record<FamilyCode, Partial<Record<SegmentCode, number>>>,
  /** B (proposta) — frazione delle commesse che chiede una certificazione (prezzo maggiorato). */
  certificationShare: { bio: '0.08', dop: '0.05' },
  /** Canali: forme ammesse (sfuso o confezionato), tempi di pagamento del manuale, rete minima. */
  channels: [
    // formats: classi di formato ammesse nelle commesse confezionate (I): al dettaglio, ristorazione, industriali.
    // v3.5.3 §6 R: incasso alla partenza per tutti i canali; GDO e grandi catene +72 h fisse. Nessun factoring in Alpha.
    { code: 'negozio', name: 'Negozio', paymentHours: [0, 0], minNetwork: 1, forms: ['packed'], formats: ['retail'] },
    { code: 'horeca', name: 'Ho.Re.Ca.', paymentHours: [0, 0], minNetwork: 1, forms: ['bulk', 'packed'], formats: ['retail', 'foodservice'] },
    { code: 'gourmet', name: 'Gourmet', paymentHours: [0, 0], minNetwork: 1, forms: ['packed'], formats: ['retail'] },
    { code: 'grossisti', name: 'Grossista', paymentHours: [0, 0], minNetwork: 2, forms: ['bulk', 'packed'], formats: ['foodservice', 'industrial'] },
    { code: 'gdo', name: 'GDO', paymentHours: [72, 72], minNetwork: 3, forms: ['packed'], formats: ['retail'] },
    { code: 'importatori', name: 'Importatore', paymentHours: [0, 0], minNetwork: 4, forms: ['packed', 'bulk'], formats: ['retail', 'foodservice', 'industrial'] },
  ],
  /** I — probabilità del livello minimo di rete della commessa. */
  levelWeights: { 1: 60, 2: 25, 3: 10, 4: 5, 5: 0 },
  /** I */ acceptHours: [4, 12],
  /** I — v2.5 §4: commesse locali 4–24 h, nazionali 24–72 h, internazionali 48–120 h. */ deliveryHours: [24, 48],
  /** I */ maxNewPerHour: 3,
} as const;

/** R §4 — programmazione premium. */
export const premiumCalendar = { horizonDays: 14 } as const;

// =====================================================================
// Milestone 5 — finanza (versione 1.5.0)
// =====================================================================

/**
 * I §9/§17 — vita utile per l'ammortamento lineare (in annate di gioco). Terreni non ammortizzabili.
 * Gli uliveti si ammortizzano sulla vita economica residua (rinnovo §6 meno età all'acquisto, minimo 5).
 */
export const depreciation = {
  buildingSeasons: 30,
  irrigationSeasons: 15,
  orchardRenewalAge: { traditional: 80, intensive: 45, superintensive: 22 },
  orchardMinSeasons: 5,
} as const;

/** B §16 — dinamica macro: regola di Taylor semplificata e shock deterministici. */
export const macroDynamics = {
  rateSmoothing: '0.7', taylorInflation: '0.5', taylorGap: '0.5',
  gapPersistence: '0.65', gapRateSensitivity: '0.20',
  inflationPersistence: '0.6', inflationAnchor: '0.4', inflationGap: '0.2', inflationMin: '-0.02', inflationMax: '0.15',
  baseGrowth: '0.015',
  /** I — deviazioni standard degli shock per annata */ demandShockSd: '0.005', costShockSd: '0.003',
  /** I — indice di domanda = 100 × (1 + elasticità × gap) */ demandGapElasticity: '2',
} as const;

/** B §17 — credito. Spread per classe; CCC solo ristrutturazione. */
export const credit = {
  spreads: { AAA: '0.008', AA: '0.012', A: '0.018', BBB: '0.028', BB: '0.045', B: '0.070' },
  classes: [
    { cls: 'AAA', min: 90 }, { cls: 'AA', min: 80 }, { cls: 'A', min: 70 }, { cls: 'BBB', min: 60 },
    { cls: 'BB', min: 45 }, { cls: 'B', min: 30 }, { cls: 'CCC', min: 0 },
  ],
  weights: { debtToEbitda: 25, dscr: 25, equityRatio: 20, liquidity: 15, history: 15 },
  /** I — rating provvisorio di una startup (nessuna annata chiusa) con patrimonio positivo. */
  startupScore: 60,
  /** I — haircut sulle garanzie per le startup senza EBITDA positivo (al posto del DSCR). */
  startupHaircut: '0.5',
  minDscr: '1.3',
  products: [
    { code: 'mortgage', name: 'Mutuo fondiario', maxSeasons: 20, ltv: '0.70', collateral: ['1500', '1510'], rateType: 'fixed' },
    { code: 'industrial', name: 'Finanziamento industriale', maxSeasons: 10, ltv: '0.80', collateral: ['1520', '1530'], rateType: 'variable' },
    { code: 'working', name: 'Credito circolante', maxSeasons: 1, ltv: '0.50', collateral: ['1100', '1200', '1210', '1220', '1230'], rateType: 'variable' },
  ],
  /** I — anti-svuotamento: in crisi non si vende sul secondario sotto questa quota del riferimento. */
  distressMinPriceShare: '0.80',
  /** I — ristrutturazione: rate sospese per un'annata e durata allungata di due. */
  restructuring: { suspendSeasons: 1, extendSeasons: 2 },
} as const;


// =====================================================================
// Catalogo v3.0 §5–§6 — amministrazione progressiva e costi strutturali
// =====================================================================

/**
 * R principio, B scaglioni (v3.0 §6): costo amministrativo marginale sul fatturato esterno
 * cumulato dell'annata; nessun costo fisso. A(R) = Σ max(0, min(R, sup) − inf) × aliquota.
 */
export const administration = {
  brackets: [
    { from: 0, to: 100_000, rate: '0' },
    { from: 100_000, to: 250_000, rate: '0.01' },
    { from: 250_000, to: 500_000, rate: '0.02' },
    { from: 500_000, to: 1_000_000, rate: '0.03' },
    { from: 1_000_000, to: 2_500_000, rate: '0.04' },
    { from: 2_500_000, to: 5_000_000, rate: '0.05' },
    { from: 5_000_000, to: 10_000_000, rate: '0.06' },
    { from: 10_000_000, to: 25_000_000, rate: '0.07' },
    { from: 25_000_000, to: 50_000_000, rate: '0.08' },
    { from: 50_000_000, to: null, rate: '0.10' },
  ] as ReadonlyArray<{ from: number; to: number | null; rate: string }>,
} as const;

/** B (v3.0 §5): mantenimento per annata, addebitato alla chiusura. Nessuna assicurazione. */
export const structuralCosts = {
  landPerHa: '25',
  buildingRate: '0.005',
  electricityPerFacility: '200',
  inspectionsPerFacility: '150',
} as const;
