import {
  activeCultivars, cultivarRules,
  BALANCE_VERSION, logistics, applicationModes, decayPerHour, freshDecay, fertilizers, manualWork, packagingCatalog, farmOperations, farmerNetwork, freshMarket, harvestMethods, machineSpec, processes, seasonPhases, tableOliveContainers, tradeCredit,
} from '@olive/balance';
import { commercialMinutes } from '@olive/simulation';

/**
 * v3.5.1 §11 — definizioni versionate del tutorial. Ogni lezione ha quattro blocchi («A cosa serve», «Come si
 * fa», «Quanto dura», «Risultato e costo»), un obiettivo e l'evento che la completa:
 * - `observe`: lezioni di lettura, completate con «Avanti» (nessun ordine reale richiesto);
 * - `commit`: un esito effettivo nel mondo isolato (lavorazione conclusa, consegna, ordine completato…),
 *   verificato dal server sullo stato del sandbox, mai da un click.
 * I numeri nei testi sono segnaposto `{chiave}` sostituiti con i valori del catalogo versionato al momento
 * della lettura (nessun numero statico obsoleto, T24). Nessuna istruzione reale su dosi, sicurezza alimentare
 * o uso di macchinari: sono simulazioni astratte di gioco.
 */
export const TUTORIAL_VERSION = `tutorial-1.0.0+${BALANCE_VERSION}`;

export type TutorialPath = 'A' | 'B' | 'C' | 'D';
export type LessonCheck =
  | { kind: 'observe' }
  | { kind: 'operation'; types: string[]; status: 'started' | 'completed' }
  | { kind: 'booking'; category?: 'table' | 'oil'; delivered: boolean }
  | { kind: 'production_order'; status: 'started' | 'completed' }
  | { kind: 'sale' }
  | { kind: 'payable_paid' }
  | { kind: 'season_closed' }
  | { kind: 'land_purchase' }
  | { kind: 'packaging_purchase' }
  | { kind: 'contract_accepted' };

export interface LessonDef {
  id: string; path: TutorialPath; title: string; objective: string;
  /** Schermata dove si svolge (chiave della navigazione del client) e controllo da evidenziare. */
  screen: string; highlight: string;
  purpose: string; how: string; duration: string; result: string;
  check: LessonCheck;
}

export const TUTORIAL_PATHS: Record<TutorialPath, { name: string; summary: string; startDay: number }> = {
  A: { name: 'Coltivazione', summary: 'Dal terreno alla raccolta: lavorazioni, previsione, doppia qualità e chiusura dell’annata.', startDay: 0.014 },
  B: { name: 'Frantoio', summary: 'Dalle olive da olio alla bottiglia: convocazione, molitura, deposito, imbottigliamento e vendita.', startDay: 4.5 },
  C: { name: 'Olive da mensa', summary: 'Crivellatura, dolcificata in fusti rossi, sivigliana in silos, ordine commerciale e commesse per classe.', startDay: 4.5 },
  D: { name: 'Magazzino, fornitori, commesse e finanza', summary: 'Scorte, pianificazione, commesse, costi e flussi di cassa, credito commerciale.', startDay: 4.5 },
};

const L = (id: string, path: TutorialPath, screen: string, highlight: string, title: string, objective: string,
  purpose: string, how: string, duration: string, result: string, check: LessonCheck): LessonDef =>
  ({ id, path, screen, highlight, title, objective, purpose, how, duration, result, check });
const observe: LessonCheck = { kind: 'observe' };

export const LESSONS: LessonDef[] = [
  // ---------------------------------------------------------------- Percorso A — Coltivazione (§11.3)
  L('A01', 'A', 'land', 'land-quote', 'Terreno, cultivar e densità', 'Apri il preventivo di un terreno o di un uliveto e confronta le combinazioni.',
    'Scegliere dove e cosa coltivare decide resa, costi e mezzi utilizzabili per decenni.',
    'In Terreni scegli una categoria (cultivar, tecnologia, età, taglia) e un distretto che abbia lotti disponibili: si comprano solo uliveti già radicati, che producono nell’annata. Ogni categoria ha un contatore: il secondo acquisto della stessa categoria costa di più, un’altra età o taglia riparte dal prezzo base. Terra nuda e vivaio non sono più in vendita; il rinnovo rifà l’impianto sugli ettari che hai. Cultivar e impianti ammessi: {cultivarSystems}. Intensivo e superintensivo producono solo olio.',
    'Il preventivo è immediato; le piante crescono in annate (prima produzione tradizionale/intensivo/superintensivo: 3/2/2).',
    'Costo dell’investimento, numero di piante e produzione potenziale: nessun acquisto senza conferma.', observe),
  L('A02', 'A', 'agriculture', 'orchard-folder', 'Cartella dell’uliveto', 'Apri la cartella del tuo uliveto e leggi salute, acqua, nutrizione e doppia qualità.',
    'La previsione mostra un intervallo, non un ricavo certo: impari a leggerla prima di spendere.',
    'In Uliveti apri l’appezzamento: indicatori, fattori della resa, pezzature per massa, qualità mensa e olio per metodo di raccolta.',
    'Lettura immediata; l’agronomia si aggiorna ogni ora di gioco (un’annata dura 168 ore reali).',
    'Capisci da cosa dipende il raccolto atteso e quali avvisi richiedono un intervento.', observe),
  L('A03', 'A', 'agriculture', 'farm-task:pruning', 'Potatura in riposo vegetativo', 'Avvia e porta a termine una potatura.',
    'La potatura riduce un po’ il raccolto corrente e lo aumenta nell’annata successiva: è un compromesso biennale.',
    'Lavorazioni → Potatura: scegli il tipo, leggi preventivo e durata, conferma. Riposo vegetativo: {pruningWindow}.',
    'Capacità {pruningCapacity} ha/h più {pruningSetup} min di preparazione: 10 ha ≈ {pruning10ha} ore di gioco.',
    'Chioma potata, costo addebitato una volta, nuova potatura possibile solo dopo il periodo di attesa.', { kind: 'operation', types: ['pruning'], status: 'completed' }),
  L('A04', 'A', 'agriculture', 'farm-task:fertilization', 'Concimazione', 'Concima l’uliveto con un prodotto e una dose di gioco.',
    'La nutrizione entra nella resa con rendimenti decrescenti: frazionare non conviene, eccedere costa resa.',
    'Lavorazioni → Concimazione: prodotto, dose per pianta (unità di gioco) e modalità; il preventivo mostra punti attesi e saturazione.',
    'Durata secondo superficie e modalità indicate nel preventivo.',
    'Nutrizione e previsione aggiornate; costo del prodotto e della somministrazione separati.', { kind: 'operation', types: ['fertilization'], status: 'completed' }),
  L('A05', 'A', 'agriculture', 'farm-task:mulching', 'Trinciatura e terreno', 'Esegui una trinciatura (contoterzista o mezzi propri).',
    'Il terreno lavorato migliora l’equilibrio dell’uliveto; con i mezzi propri paghi solo manodopera e carburante.',
    'Lavorazioni → Trinciatura: scegli chi esegue, leggi capacità e costo.',
    'Ettari ÷ capacità della trincia o del contoterzista, più la preparazione.',
    'Stato del terreno aggiornato, costo e disponibilità del mezzo.', { kind: 'operation', types: ['mulching'], status: 'completed' }),
  L('A06', 'A', 'agriculture', 'farm-task:irrigation', 'Irrigazione', 'Leggi il fabbisogno e irriga il volume che manca (se l’impianto c’è).',
    'Pioggia e irrigazione si sommano fino al fabbisogno; oltre, l’acqua non aumenta la resa.',
    'Lavorazioni → Irrigazione: il modulo propone quanto manca; scegli i m³/ha.',
    'Volume ÷ portata dell’impianto più la preparazione.',
    'Copertura idrica e previsione aggiornate subito; l’eccesso resta pagato senza effetto.', observe),
  L('A07', 'A', 'agriculture', 'farm-task:treatment', 'Fitosanità', 'Riconosci la pressione di mosca o occhio di pavone ed esegui un trattamento.',
    'Distinguere rischio, danno in corso e perdita già subita evita trattamenti inutili e residui.',
    'Lavorazioni → Trattamento: prodotto e dose di gioco; il preventivo mostra protezione attesa e penalità per residui.',
    'Ettari ÷ capacità della modalità più la preparazione.',
    'Protezione residua, costo e scorte: il danno già subito non si recupera.', { kind: 'operation', types: ['treatment'], status: 'completed' }),
  L('A08', 'A', 'agriculture', 'season-band', 'Fioritura, allegagione, accrescimento', 'Avanza il tempo del tutorial e osserva come cambia la previsione.',
    'Meteo, riserve e lavorazioni spostano resa, calibri e qualità nel corso dell’annata.',
    'Usa «Avanza» nella barra del tutorial e riapri la cartella dell’uliveto.',
    'Fasi del calendario: {phases}.',
    'Previsione aggiornata con i motivi; nessun evento futuro rivelato.', observe),
  L('A09', 'A', 'agriculture', 'farm-task:harvest', 'Maturazione e raccolta', 'Raccogli una parte delle olive scegliendo metodo e destinazione.',
    'Il metodo cambia tempi, costi e qualità da mensa; la qualità olearia non cambia alla raccolta.',
    'Lavorazioni → Raccolta: metodo, destinazione mensa o olio, quantità; i cassoni a bordo campo limitano quanto puoi raccogliere senza svuotarli.',
    'Capacità nominali: {harvestCapacities}. Esempio 2.400 kg: a mano {manual2400}, con lo scuotitore {shaker2400}, più la preparazione.',
    'Penalità sulla qualità da mensa: {harvestPenalties}. Lotti nei cassoni con doppia qualità. Il fresco perde {freshDecay} della qualità all’ora a temperatura ambiente, moltiplicato per il metodo ({decayMultipliers}); in cella {freshDecayCold}. Gli impianti intensivi e superintensivi producono solo olive da olio.', { kind: 'operation', types: ['harvest'], status: 'started' }),
  L('A10', 'A', 'warehouse', 'lot-sell', 'Vendita a peso', 'Vendi un lotto al mercato ufficiale come mensa o come olio.',
    'Il fresco ha due prezzi: mensa e olio, senza moltiplicatori di calibro.',
    'Magazzino → Vendi: scegli la categoria; la quota non idonea alla mensa è pagata come olio.',
    'Immediata, alla quotazione corrente (aggiornata ogni 3 ore).',
    'Prezzi base: mensa € {tablePrice}/kg, olio € {oilPrice}/kg; incasso e costo di raccolta attribuito al lotto.', { kind: 'sale' }),
  L('A11', 'A', 'finance', 'season-close', 'Chiusura dell’annata e storico', 'Avanza fino alla chiusura dell’annata e leggi il consuntivo.',
    'Il confronto fra annate mostra alternanza, costi e redditività per programmare la prossima stagione.',
    'Avanza alla nuova annata, poi apri Finanze e la cartella dell’uliveto.',
    'La chiusura avviene a 168 ore dall’inizio dell’annata.',
    'Rendiconto immutabile, riserve aggiornate, alberi un’annata più vecchi.', { kind: 'season_closed' }),
  // ---------------------------------------------------------------- Percorso B — Frantoio (§11.4)
  L('B01', 'B', 'industry', 'build-panel', 'Microfrantoio o linea modulare', 'Confronta nel ricettario e nella costruzione le taglie e il contoterzista.',
    'La capacità del collo di bottiglia decide quanto moli e a che costo per litro.',
    'Stabilimento → ricettario e progetto: capacità, ingombro, potenza, prezzo per taglia.',
    'Preventivo immediato; installazione da catalogo (ore secondo classe e taglia).',
    'Microfrantoio {millCapacity} kg/h; investimento e costo per litro atteso a confronto.', observe),
  L('B02', 'B', 'farmers', 'farmer-booking', 'Convocare l’olio', 'Convoca un agricoltore della tua rete per la categoria olio.',
    'Senza campi propri compri olive dagli agricoltori: categorie intere, consegna il sabato, anticipo e saldo.',
    'Agricoltori → rinnova i rapporti se serve (la rete è tua: nessun altro giocatore la contende), scegli «Olio», leggi preventivo e previsione di cassa, conferma.',
    'Consegna il sabato alle {deliveryHour}:00; saldo dopo {wednesday} o {thursday} giorni secondo l’anticipo.',
    'Stock fresco nel magazzino, anticipo pagato e debito verso l’agricoltore.', { kind: 'booking', category: 'oil', delivered: true }),
  L('B03', 'B', 'industry', 'process:milling', 'Ricezione e lavaggio', 'Osserva nel preventivo di molitura il lavaggio incluso alla prima lavorazione.',
    'Il lavaggio si paga una volta alla prima lavorazione delle olive fresche.',
    'Avvia lavorazione → Molitura: il dettaglio dei costi mostra il lavaggio.',
    'Fa parte della stessa lavorazione: nessun avvio separato.',
    'Olive pronte per la molitura, costo esplicito.', observe),
  L('B04', 'B', 'industry', 'process:milling', 'Frangitura e gramolazione: la molitura', 'Avvia una molitura verso un silos vuoto.',
    'Frangitore e gramola sono sottofasi della stessa molitura: un solo avvio per la linea.',
    'Avvia lavorazione → Molitura: lotti, silos di destinazione, quantità; conferma il preventivo.',
    '1.000 kg al collo di bottiglia di {millCapacity} kg/h ≈ {mill1000} a regime, più la preparazione.',
    'Olio in silos secondo la resa del lotto (litri = kg × resa ÷ 0,915).', { kind: 'operation', types: ['milling'], status: 'started' }),
  L('B05', 'B', 'industry', 'silo', 'Decanter e separatore', 'Segui la molitura fino alla fine e leggi i litri prodotti.',
    'La resa massica decide i litri: un’ottima qualità olearia non aumenta la quantità.',
    'Avanza fino alla fine della lavorazione; apri il silos nello schema dell’impianto.',
    'Fine prevista nel Centro operativo.',
    'Litri prodotti, classe e acidità simulata dell’olio.', { kind: 'operation', types: ['milling'], status: 'completed' }),
  L('B06', 'B', 'industry', 'silo', 'Deposito inox e classificazione', 'Leggi classe e qualità dell’olio nel silos.',
    'Qualità olearia e categoria commerciale sono distinte: l’EVO richiede conformità.',
    'Stabilimento → silos: classe (EVO, vergine, lampante) e grado sul mercato.',
    'Lettura immediata.',
    'Olio sfuso disponibile per vendita o imbottigliamento.', observe),
  L('B07', 'B', 'industry', 'blend', 'Blend', 'Leggi come funziona un blend di lotti compatibili.',
    'Un blend somma volumi e costi e pondera la qualità: nessun premio automatico.',
    'Il blend fra silos non è ancora disponibile nel gioco: questa scheda resta testuale.',
    '—', 'Nessuna trasformazione di vergine in EVO.', observe),
  L('B08', 'B', 'industry', 'process:bottling', 'Imbottigliamento', 'Imbottiglia olio dal silos con bottiglie in magazzino.',
    'Le bottiglie sono la forma per le commesse al dettaglio dell’olio.',
    'Compra il packaging, poi Avvia lavorazione → Imbottigliamento: formato, quantità, referenza.',
    'Unità ÷ capacità della linea più la preparazione.',
    'Bottiglie reali in magazzino, residuo nel silos.', { kind: 'operation', types: ['bottling'], status: 'started' }),
  L('B09', 'B', 'contracts', 'contract-accept', 'Vendere sfuso o in commessa', 'Vendi olio sfuso sul secondario o consegna una commessa.',
    'Il ricavo nasce alla consegna, l’incasso alla scadenza della fattura: margine e cassa sono diversi.',
    'Mercato secondario o Commesse: leggi requisiti, margine stimato e penali.',
    'Consegna e incasso secondo canale.', 'Ricavo sul consegnato, credito e incasso automatico.', { kind: 'sale' }),
  // ---------------------------------------------------------------- Percorso C — Olive da mensa (§11.5)
  L('C01', 'C', 'farmers', 'farmer-booking', 'Convocare la mensa', 'Convoca un agricoltore della tua rete per mensa o entrambe e attendi la consegna.',
    'Compri tutti i calibri idonei al prezzo mensa; il sottocrivello va a chi compra l’olio.',
    'Agricoltori → «Mensa» o «Entrambe»: preventivo con classificazione e previsione di cassa.',
    'Consegna il sabato alle {deliveryHour}:00.', 'Fresco da crivellare in magazzino, fattura per categoria.', { kind: 'booking', category: 'table', delivered: true }),
  L('C02', 'C', 'industry', 'process:calibration', 'Crivellatura', 'Avvia la crivellatura del lotto mensa.',
    'Separa i calibri: grandi per la dolcificata, medi per la sivigliana, sottocrivello all’olio.',
    'Avvia lavorazione → Crivellatura con la calibratrice dello stabilimento.',
    'Calibratrice S {calibratorS} kg/h: 2.400 kg ≈ {calib2400} più la preparazione; costo € {calibrationCost}/kg.',
    'Lotti per calibro e un lotto di sottocrivello da olio, massa conservata.', { kind: 'operation', types: ['calibration'], status: 'completed' }),
  L('C03', 'C', 'warehouse', 'lot-sell', 'Valorizzare il sottocrivello', 'Vendi o molisci il sottocrivello.',
    'Il sottocrivello è olio di buona qualità: il calibro non riduce la qualità olearia.',
    'Magazzino → vendi come olio, oppure molitura se hai un frantoio.',
    'Immediata o secondo la molitura.', 'Recupero economico al prezzo olio corrente (€ {oilPrice}/kg base).', { kind: 'sale' }),
  L('C04', 'C', 'industry', 'process:treatment_do', 'Dolcificata in fusti rossi', 'Avvia una dolcificata su calibri grandi nei fusti rossi.',
    'La dolcificata è la base dei calibri grandi; il fusto rosso è obbligatorio.',
    'Stabilimento → fusti: «Avvia dolcificata», scegli i fusti e il lotto.',
    'Ciclo {doHours} ore (provvisorio), resa {doYield}.', 'Base dolcificata matura; i fusti restano occupati fino al prelievo.', { kind: 'operation', types: ['treatment_do'], status: 'started' }),
  L('C05', 'C', 'industry', 'process:treatment_sv', 'Sivigliana in silos PRFV', 'Avvia una sivigliana su calibri medi in un silo in vetroresina.',
    'La sivigliana è la base dei calibri medi e del patè; il silo PRFV è obbligatorio.',
    'Stabilimento → silos: «Avvia sivigliana».',
    'Ciclo {svHours} ore, resa {svYield}.', 'Base sivigliana matura; il silo resta occupato fino al prelievo.', { kind: 'operation', types: ['treatment_sv'], status: 'started' }),
  L('C06', 'C', 'industry', 'production-order', 'Ordine commerciale', 'Configura un ordine dalla base matura (intere, schiacciate, denocciolate…).',
    'Un solo avvio: il server orchestra schiacciatura o denocciolatura e l’eventuale confezionamento.',
    'Ordini di produzione → base, prodotto, quantità, confezionamento facoltativo.',
    'Somma delle fasi secondo le capacità; il preventivo mostra la prima fase e le rese delle successive.', 'Prodotto finito o sfuso, la base non usata resta in magazzino.', { kind: 'production_order', status: 'started' }),
  L('C07', 'C', 'industry', 'production-order', 'Sfuso o confezionato', 'Completa un ordine commerciale.',
    'Il confezionamento è facoltativo: lo sfuso si vende a stock o si confeziona dopo, senza rifare il trattamento.',
    'Avanza fino alla fine dell’ordine e controlla il magazzino.', 'Secondo le fasi dell’ordine.', 'Confezioni o sfuso pronti alla vendita.', { kind: 'production_order', status: 'completed' }),
  L('C08', 'C', 'contracts', 'contract-accept', 'Commesse per classe', 'Accetta una commessa: classe, qualità minima, formato.',
    'Più calibri della stessa classe soddisfano la stessa riga, senza miscelarli.',
    'Commesse: classe Grandi/Medie/Piccole, qualità minima verificata su ogni lotto; accetta solo se puoi consegnare (la penale scatta sul non consegnato).',
    'Accettazione immediata; consegna entro la scadenza della commessa.', 'Impegno con prezzo bloccato; ricavo solo sul consegnato.', { kind: 'contract_accepted' }),
  L('C09', 'C', 'finance', 'statements', 'Margini e capitale immobilizzato', 'Confronta costi, tempi dei contenitori e capitale immobilizzato.',
    'Fusti e silos occupati sono capacità ferma: dimensionarli decide la prossima partita.',
    'Finanze e Stabilimento: costi storici, contenitori occupati, scorte.', 'Lettura immediata.', 'Decisione sul dimensionamento di fusti e silos.', observe),
  // ---------------------------------------------------------------- Moduli trasversali (§11.6)
  L('D01', 'D', 'industry', 'packaging', 'Fornitori', 'Compra packaging per lo stabilimento.',
    'Le scorte fisiche si pagano all’acquisto e si consumano al costo storico.',
    'Stabilimento → acquisto packaging (compare con una linea che lo usa: per il banco manuale servono i secchielli): quantità, fornitore, spazio. Ogni fornitore mostra merce, sconto volume, pallet, trasporto, costo consegnato ed ETA.',
    'Consegna dopo il tempo reale della distanza (locale {supplierLocalEta} min, regionale {supplierRegionalEta} min): fino ad allora la merce è «in viaggio», occupa già lo spazio e non si usa.',
    'Scorta in magazzino al costo storico merce + trasporto.', { kind: 'packaging_purchase' }),
  L('D02', 'D', 'warehouse', 'warehouse-filters', 'Magazzino', 'Filtra i lotti per prodotto, calibro e ubicazione.',
    'Le scene 2.5D e l’elenco mostrano le stesse scorte reali.',
    'Magazzino: unità, ubicazione (cassoni, fusti, silos), quantità in lavorazione.', 'Lettura immediata.', 'Sai dove sono i lotti e cosa puoi farne.', observe),
  L('D03', 'D', 'calendar', 'calendar', 'Pianificazione', 'Leggi ordini indipendenti e sottofasi integrate.',
    'Base: nessuna fase parte da sola; Premium: programmazione fino a 14 giorni senza vantaggi di capacità o costo.',
    'Calendario e Centro operativo.', 'Lettura immediata.', 'Sai cosa parte da solo e cosa no.', observe),
  L('D04', 'D', 'contracts', 'contracts', 'Commesse', 'Leggi sconto volume, penali, scadenze, ricavo e incasso.',
    'Una commessa accettata è un impegno: la penale scatta sul valore non consegnato.',
    'Commesse: requisiti, stock idoneo, margine stimato, scaglioni della penale.', 'Lettura immediata.', 'Sai valutare una commessa prima di accettarla.', observe),
  L('D05', 'D', 'finance', 'statements', 'Finanza', 'Leggi conto economico, stato patrimoniale e flussi di cassa.',
    'Spesa, costo storico e immobilizzo sono cose diverse: il margine non è cassa.',
    'Finanze: rendiconti, flussi per area, crediti in scadenza.', 'Lettura immediata.', 'Sai leggere il punto di pareggio della tua filiera.', observe),
  L('D06', 'D', 'industry', 'build-panel', 'Espansione', 'Valuta una nuova macchina o il contoterzista.',
    'Comprare capacità conviene solo se la usi: il contoterzista evita l’investimento.',
    'Stabilimento → progetto e macchine: costo, ingombro, manutenzione.', 'Preventivo immediato.', 'Nessun acquisto obbligato.', observe),
  L('D07', 'D', 'farmers', 'cash-forecast', 'Credito commerciale', 'Convoca a credito e arriva al saldo automatico.',
    'Anticipo e saldo dipendono dall’affidabilità commerciale; i saldi si pagano da soli, anche offline.',
    'Agricoltori → pagamento con anticipo; avanza fino al saldo e leggi lo scadenzario.',
    'Saldo mercoledì (+{wednesday} giorni) con anticipo ≥ 50%, altrimenti giovedì (+{thursday}).',
    'Anticipi per affidabilità: {advanceBands}. Un saldo scaduto riduce l’affidabilità di {overduePenalty} punti una volta.', { kind: 'payable_paid' }),
];

/** Fatti dal catalogo versionato per i segnaposto dei testi (T24: uguali al motore). */
export function lessonFacts(): Record<string, string> {
  const fmt = (n: number, d = 2) => n.toLocaleString('it-IT', { maximumFractionDigits: d, minimumFractionDigits: 0 });
  const dur = (hours: number) => hours < 1 ? `${fmt(hours * 60, 1)} min` : `${fmt(hours, 2)} h`;
  const p = processes as unknown as Record<string, { yield?: string; batchHours?: number }>;
  const mill = machineSpec('micro_mill', 'M');
  const calS = machineSpec('calibrator', 'S');
  const manual = harvestMethods.find((m) => m.code === 'manual')!;
  const shaker = harvestMethods.find((m) => m.code === 'mechanical')!;
  const pruning = farmOperations.pruning;
  const prune = Number(pruning.capacityPerHour);
  const cycle = (code: string) => Number(p[code]?.batchHours ?? 0);
  return {
    cultivarSystems: activeCultivars().map((c) => `${c.name} ${(cultivarRules.systems[c.code] ?? []).map((x) => ({ traditional: 'T', intensive: 'I', superintensive: 'S' } as Record<string, string>)[x]).join('/')}`).join(', '),
    pruningCapacity: fmt(prune), pruningSetup: fmt(pruning.setupSeconds / 60, 0),
    pruning10ha: fmt(10 / prune + pruning.setupSeconds / 3600, 2),
    pruningWindow: `giorni ${pruning.window.join('–')} dell’annata`,
    phases: seasonPhases.map((s) => s.name).join(', '),
    harvestCapacities: harvestMethods.map((m) => `${m.name.toLowerCase()} ${fmt(m.capacityKgH, 0)} kg/h`).join('; '),
    harvestPenalties: harvestMethods.map((m) => `${m.name.toLowerCase()} ${m.tableQualityDelta}`).join('; '),
    supplierLocalEta: String(commercialMinutes(logistics.supplierTiers.local!.km)), supplierRegionalEta: String(commercialMinutes(logistics.supplierTiers.regional!.km)),
    freshDecay: `${fmt(Number(decayPerHour.freshOrdinary) * 100, 1)}%`, freshDecayCold: `${fmt(Number(decayPerHour.freshRefrigerated) * 100, 1)}%`,
    decayMultipliers: harvestMethods.map((m) => `${m.name.toLowerCase()} ×${fmt(freshDecay.damageMultiplier[m.code] ?? 1, 2)}`).join(', '),
    manual2400: dur(2400 / manual.capacityKgH), shaker2400: dur(2400 / shaker.capacityKgH),
    tablePrice: fmt(Number(freshMarket.categories[0]!.basePrice)), oilPrice: fmt(Number(freshMarket.categories[1]!.basePrice)),
    millCapacity: fmt(Number(mill?.capacity ?? 0), 0), mill1000: dur(1000 / Number(mill?.capacity ?? 1)),
    calibratorS: fmt(Number(calS?.capacity ?? 0), 0), calib2400: dur(2400 / Number(calS?.capacity ?? 1)),
    calibrationCost: fmt(Number(processes.calibration.labor) + Number(processes.calibration.other), 3),
    doHours: fmt(cycle('treatment_do'), 1), doYield: fmt(Number(p.treatment_do?.yield ?? 0) * 100, 1) + '%',
    svHours: fmt(cycle('treatment_sv'), 1), svYield: fmt(Number(p.treatment_sv?.yield ?? 0) * 100, 1) + '%',
    deliveryHour: String(farmerNetwork.deliveryHour),
    wednesday: String(tradeCredit.wednesdayDays), thursday: String(tradeCredit.thursdayDays),
    advanceBands: tradeCredit.advanceBands.map(([min, share]) => `da ${min} → ${fmt(Number(share) * 100, 0)}%`).join(', '),
    overduePenalty: String(tradeCredit.overduePenalty),
    redDrumUseful: String(tableOliveContainers.drums.find((d) => d.red)?.usefulKg ?? ''),
    pruningSetupSeconds: String(pruning.setupSeconds),
  };
}

export const fillFacts = (text: string, facts: Record<string, string>) => text.replace(/\{(\w+)\}/g, (_, k: string) => facts[k] ?? `{${k}}`);

/**
 * «Mostra calcolo» (§11.2): esercizi dei §11.3–11.6 ricalcolati con i valori del catalogo in esecuzione.
 * Le quantità d'esempio sono i seed didattici del documento (non nuove regole); prezzi, rese, capacità e
 * tariffe vengono dal catalogo. Ogni riga: voce, valore, formula. Nessuna garanzia di ricavo.
 */
export interface CalcRow { label: string; value: string; formula: string }
export function lessonCalc(id: string): { title: string; rows: CalcRow[]; note: string } | null {
  const e = (n: number) => `€ ${n.toLocaleString('it-IT', { minimumFractionDigits: 2, maximumFractionDigits: 2, useGrouping: 'always' } as unknown as Intl.NumberFormatOptions)}`;
  const q = (n: number, d = 3) => n.toLocaleString('it-IT', { maximumFractionDigits: d, useGrouping: 'always' } as unknown as Intl.NumberFormatOptions);
  const p2 = (n: number) => n.toLocaleString('it-IT', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const h = (x: number) => x < 1 ? `${q(x * 60, 1)} min` : `${q(x, 2)} h`;
  const table = Number(freshMarket.categories[0]!.basePrice); const oil = Number(freshMarket.categories[1]!.basePrice);
  const rate = Number(manualWork.hourlyRate);
  switch (id) {
    case 'A04': {
      const min = fertilizers.find((f) => f.code === 'mineral')!; const own = applicationModes.fertilization.find((m) => m.code === 'own')!;
      const kg = 150 * 2; const mat = kg * Number(min.pricePerKg); const app = Number(own.costHa);
      return { title: '1 ha tradizionale (150 piante), dose di gioco 2 kg/pianta, concime già in magazzino', note: 'Con il concime già pagato la nuova uscita di cassa è solo la somministrazione. Le dosi sono unità di gioco, non indicazioni agronomiche reali.', rows: [
        { label: 'Concime', value: `${q(kg)} kg`, formula: '150 piante × 2 kg' },
        { label: 'Costo storico del concime', value: e(mat), formula: `${q(kg)} kg × € ${min.pricePerKg.replace('.', ',')}` },
        { label: 'Somministrazione con mezzi propri', value: e(app), formula: `1 ha × € ${own.costHa}/ha` },
        { label: 'Costo economico', value: e(mat + app), formula: 'concime + somministrazione' },
        { label: 'Nuova uscita di cassa', value: e(app), formula: 'solo la somministrazione' },
        { label: 'Durata nominale', value: h(1 / Number(own.capacityPerHour)), formula: `1 ha ÷ ${own.capacityPerHour} ha/h, prima della preparazione` },
      ] };
    }
    case 'A09': {
      const m = harvestMethods;
      return { title: '2.400 kg da raccogliere, 10 cassoni liberi', note: 'Penalità sulla sola qualità da mensa; la qualità olearia non cambia alla raccolta.', rows: m.map((x) => ({
        label: x.name, value: h(2400 / x.capacityKgH), formula: `2.400 kg ÷ ${q(x.capacityKgH, 0)} kg/h; Q mensa 95 → ${95 + x.tableQualityDelta}, Q olio 96 → 96` })) };
    }
    case 'B04': {
      const kg = 1000; const y = 0.19; const l = kg * y / 0.915;
      const proc = Number(processes.milling.labor) + Number(processes.milling.other);
      const cost = kg * oil + kg * proc; const mill = machineSpec('micro_mill', 'M');
      return { title: '1.000 kg di olive da olio, resa 19%, microfrantoio M', note: 'La filtrazione non è ancora nel gioco. Con resa 12% il costo per litro sale molto: non tutte le cultivar danno margine.', rows: [
        { label: 'Olio', value: `${q(l, 2)} L`, formula: '1.000 kg × 19% ÷ 0,915' },
        { label: 'Materia prima', value: e(kg * oil), formula: `1.000 kg × € ${p2(oil)}` },
        { label: 'Lavaggio e molitura', value: e(kg * proc), formula: `1.000 kg × € ${q(proc, 3)}` },
        { label: 'Costo per litro', value: e(cost / l), formula: 'costo totale ÷ litri' },
        { label: 'Tempo a regime', value: h(kg / Number(mill?.capacity ?? 1)), formula: `1.000 kg ÷ ${q(Number(mill?.capacity ?? 0), 0)} kg/h, senza preparazione` },
      ] };
    }
    case 'C02': {
      const cal = machineSpec('calibrator', 'S'); const c = Number(processes.calibration.labor) + Number(processes.calibration.other);
      return { title: '2.400 kg conferiti: 840 kg grandi (DO), 1.200 kg medi (SV), 360 kg sottocrivello', note: 'Distribuzione illustrativa del seed, non un risultato promesso. Solo il sottocrivello acquistato o proprio genera ricavo.', rows: [
        { label: 'Fattura «entrambe»', value: e(2040 * table + 360 * oil), formula: `2.040 kg × € ${p2(table)} + 360 kg × € ${p2(oil)}` },
        { label: 'Fattura «solo mensa»', value: e(2040 * table), formula: '360 kg restano all’agricoltore' },
        { label: 'Crivellatura propria', value: e(2400 * c), formula: `2.400 kg × € ${q(c, 3)} (indice salari 100)` },
        { label: 'Tempo calibratrice S', value: h(2400 / Number(cal?.capacity ?? 1)), formula: `2.400 kg ÷ ${q(Number(cal?.capacity ?? 0), 0)} kg/h, senza preparazione` },
        { label: 'Sottocrivello venduto all’olio', value: e(360 * oil), formula: `360 kg × € ${p2(oil)} (prezzo corrente, non garantito)` },
      ] };
    }
    case 'C04': case 'C05': {
      const yDo = Number(processes.treatment_do.yield); const ySv = Number(processes.treatment_sv.yield);
      return { title: 'Trattamenti del seed C02', note: 'Il contenitore resta occupato fino al prelievo: il conteggio reale dei fusti deriva da quelli prenotati.', rows: [
        { label: 'Dolcificata matura', value: `${q(840 * yDo)} kg`, formula: `840 kg × ${q(yDo)}; ciclo ${q(processes.treatment_do.batchHours, 1)} h` },
        { label: 'Sivigliana matura', value: `${q(1200 * ySv)} kg`, formula: `1.200 kg × ${q(ySv)}; ciclo ${q(processes.treatment_sv.batchHours, 1)} h` },
      ] };
    }
    case 'C06': case 'C07': {
      const y = Number(processes.crushing.yield); const input = 500 / y; const crush = input * (Number(processes.crushing.labor) + Number(processes.crushing.other));
      const per = manualWork.units.bucket[10]!; const hours = 50 / per;
      const pack = Number(packagingCatalog.find((p) => p.tier === 'standard' && /secchiello 10 kg/i.test(p.name))?.price ?? 0);
      return { title: '50 secchielli da 10 kg di dolcificate schiacciate (500 kg finali), banco manuale', note: 'Un solo ordine; la dolcificata non usata resta in magazzino. Packaging prima degli sconti, indice salari 100.', rows: [
        { label: 'Base matura necessaria', value: `${q(input)} kg`, formula: `500 kg ÷ ${q(y)}` },
        { label: 'Schiacciatura', value: e(crush), formula: `${q(input)} kg × € ${q(Number(processes.crushing.labor) + Number(processes.crushing.other), 3)}` },
        { label: 'Banco manuale', value: `${h(hours)} · ${e(hours * rate)}`, formula: `50 ÷ ${per} secchielli/h × € ${rate}/h` },
        { label: 'Secchielli', value: e(50 * pack), formula: `50 × € ${p2(pack)}` },
      ] };
    }
    case 'D07': {
      const adv = Number(tradeCredit.advanceBands.find(([min]) => Number(min) <= 80)?.[1] ?? 0.3);
      return { title: 'Fattura € 10.000 con affidabilità 80', note: 'Il saldo si paga da solo anche offline; nessun ricavo è garantito. Al saldo nessun nuovo costo o ricavo.', rows: [
        { label: 'Anticipo al sabato', value: e(10000 * adv), formula: `€ 10.000 × ${q(adv * 100, 0)}%` },
        { label: 'Debito verso l’agricoltore', value: e(10000 * (1 - adv)), formula: 'fattura − anticipo (D magazzino 10.000 / A cassa, A debiti)' },
        { label: 'Scadenza del saldo', value: `+${adv >= 0.5 ? tradeCredit.wednesdayDays : tradeCredit.thursdayDays} giorni`, formula: 'dal sabato di consegna (anticipo ≥ 50%: mercoledì, altrimenti giovedì)' },
      ] };
    }
    default: return null;
  }
}
