import { BALANCE_VERSION, farmOperations, harvestMethods, machineSpec, machines, processes, tableTreatments, TABLE_ELIGIBLE_CALIBRES, officialOliveCategories } from '@olive/balance';
import { LESSONS } from './tutorial-content';

/**
 * v3.5.1 §11.7 — enciclopedia contestuale. Ogni scheda è generata dal catalogo versionato in esecuzione
 * (tempi, costi, rese, capacità): nessun valore congelato nel testo, `recipeVersion` = versione del catalogo.
 * Le schede descrivono il gioco, non protocolli alimentari o agronomici reali.
 */
export interface EncyclopediaEntry {
  id: string; kind: 'process' | 'farm' | 'machine' | 'concept'; title: string; synonyms: string[];
  purpose: string; howInGame: string; prerequisites: string[]; inputs: string; durationFormula: string; outputs: string;
  qualityEffects: string; costComponents: string[]; commonErrors: string[]; relatedLessons: string[]; recipeVersion: string;
}

const eur = (v: string | number, d = 3) => `€ ${Number(v).toLocaleString('it-IT', { minimumFractionDigits: 2, maximumFractionDigits: d })}`;
const num = (v: number, d = 2) => v.toLocaleString('it-IT', { maximumFractionDigits: d });
const lessonsFor = (...ids: string[]) => ids.filter((id) => LESSONS.some((l) => l.id === id));
const machineName = (code: string | null) => (code ? machines.find((m) => m.code === code)?.name ?? code : null);

type ProcDef = { name: string; kind: string; machine: string | null; machines?: readonly string[]; inputUnit: string; setupSeconds?: number; labor?: string; other?: string;
  yield?: string; batchHours?: number; budgetPerFreshKg?: string; minQuality?: number; capacityKgH?: number;
  contractor?: { capacityKgH?: number; pricePerKg?: string; pricePerUnit?: string; capacityUnitsH?: number; setupSeconds: number } };

const PROCESS_META: Record<string, { synonyms: string[]; purpose: string; lessons: string[]; errors: string[]; quality?: string; prerequisites?: string[] }> = {
  calibration: { synonyms: ['crivellatura', 'calibratura', 'calibrazione', 'calibri'], purpose: 'Divide le olive da mensa per calibro; il sottocrivello va all’olio.',
    lessons: ['C02'], errors: ['Crivellare fuori dallo stabilimento: la crivellatura propria richiede il lotto nel magazzino dello stabilimento.'],
    quality: 'Non cambia la qualità olearia; separa la massa senza perdite artificiali.', prerequisites: ['Lotto di olive fresche da mensa', 'Calibratrice o contoterzista'] },
  milling: { synonyms: ['molitura', 'frantoio', 'olio', 'frangitura', 'gramolazione', 'decanter'], purpose: 'Trasforma le olive da olio in olio sfuso in un silos inox.',
    lessons: ['B03', 'B04', 'B05'], errors: ['Silos di destinazione non vuoto o di classe diversa.', 'Olive sotto la soglia di qualità olearia.'],
    quality: 'La classe dell’olio dipende dalla qualità olearia e dalla conformità; la resa massica decide i litri.', prerequisites: ['Microfrantoio o linea modulare', 'Silos inox vuoto'] },
  treatment_do: { synonyms: ['dolcificata', 'dolcificazione', 'DO', 'fusti rossi'], purpose: 'Base dolcificata per i calibri grandi, nei fusti rossi da 220 L.',
    lessons: ['C04'], errors: ['Avviarla in un silo: il fusto rosso è obbligatorio.', 'Calibri fuori raccomandazione: resa ridotta.'], prerequisites: ['Lotto crivellato', 'Fusti rossi puliti'] },
  treatment_sv: { synonyms: ['sivigliana', 'SV', 'silos PRFV', 'vetroresina'], purpose: 'Base sivigliana per i calibri medi, nei silos in vetroresina.',
    lessons: ['C05'], errors: ['Avviarla in fusto: il silo PRFV è obbligatorio.'], prerequisites: ['Lotto crivellato', 'Silo PRFV vuoto e pulito'] },
  crushing: { synonyms: ['schiacciatura', 'schiacciate'], purpose: 'Lavorazione finale della dolcificata matura.', lessons: ['C06'], errors: ['Schiacciare olive fresche o sivigliane.'] },
  pitting: { synonyms: ['denocciolatura', 'denocciolate'], purpose: 'Lavorazione finale della sivigliana matura, con selezione.', lessons: ['C06'], errors: ['Denocciolare la dolcificata.'] },
  pate: { synonyms: ['patè', 'pate', 'triturazione'], purpose: 'Patè dalle sivigliane denocciolate con olio EVO come ingrediente.', lessons: ['C06'], errors: ['Manca l’olio EVO in un silos.'] },
  seasoning: { synonyms: ['condite', 'condimento'], purpose: 'Olive condite dalle sivigliane denocciolate con olio come ingrediente.', lessons: ['C06'], errors: [] },
  bottling: { synonyms: ['imbottigliamento', 'bottiglie'], purpose: 'Olio dal silos in bottiglia, con il packaging in magazzino.', lessons: ['B08'], errors: ['Olio lampante: non si imbottiglia.', 'Packaging esaurito.'] },
  container_cleaning: { synonyms: ['pulizia', 'fusti sporchi'], purpose: 'Riporta un contenitore vuoto e sporco allo stato pulito per il riuso.', lessons: [], errors: [] },
  transfer: { synonyms: ['trasporto', 'trasferimento'], purpose: 'Sposta lotti a peso fra le ubicazioni dell’azienda.', lessons: [], errors: [] },
};

function processEntry(code: string, d: ProcDef): EncyclopediaEntry {
  const meta = PROCESS_META[code] ?? { synonyms: [], purpose: d.name, lessons: [], errors: [] };
  const allowed = d.machines ?? (d.machine ? [d.machine] : []);
  const caps = allowed.map((m) => {
    const sizes = (['S', 'M', 'L', 'XL'] as const).map((s) => machineSpec(m, s)).filter((x): x is NonNullable<ReturnType<typeof machineSpec>> => !!x && 'capacity' in x);
    return `${machineName(m)}: ${sizes.map((x) => `${x.size} ${num(Number(x.capacity), 0)} ${x.capacityUnit}`).join(', ')}`;
  });
  const setup = d.setupSeconds ? ` + ${num(d.setupSeconds / 60, 0)} min di preparazione` : '';
  const duration = d.kind === 'batch'
    ? `${num(Number(d.batchHours ?? 0), 1)} ore di ciclo dal carico, timer fissato all’avvio (nessuna uscita prima della fine).`
    : d.capacityKgH ? `quantità ÷ ${num(d.capacityKgH, 0)} kg/h${setup}.` : `quantità ÷ capacità della macchina scelta${setup}${caps.length ? ` (${caps.join('; ')})` : ''}.`;
  const costs: string[] = [];
  if (d.labor) costs.push(`manodopera ${eur(d.labor)}/${d.inputUnit} × indice salari della regione`);
  if (d.other) costs.push(`altri costi ${eur(d.other)}/${d.inputUnit}`);
  if (d.budgetPerFreshKg) costs.push(`tariffa del trattamento ${eur(d.budgetPerFreshKg)}/kg di fresco, comprensiva di consumabili, lavoro ed energia`);
  if (d.contractor?.pricePerKg) costs.push(`contoterzista ${eur(d.contractor.pricePerKg)}/kg (${num(d.contractor.capacityKgH ?? 0, 0)} kg/h)`);
  if (d.contractor?.pricePerUnit) costs.push(`contoterzista ${eur(d.contractor.pricePerUnit)}/unità`);
  const method = (Object.values(tableTreatments) as Array<{ process: string; recommendedCalibres: readonly string[]; name: string }>).find((t) => t.process === code);
  return {
    id: `process:${code}`, kind: 'process', title: d.name, synonyms: meta.synonyms, purpose: meta.purpose,
    howInGame: `Stabilimento → «Avvia lavorazione» → ${d.name}: scegli lotti${allowed.length ? ', macchina' : ''} e quantità, leggi il preventivo del server e conferma.`,
    prerequisites: meta.prerequisites ?? (allowed.length ? [`Macchina: ${allowed.map(machineName).join(' o ')}`] : []),
    inputs: `${d.inputUnit}${d.minQuality ? `, qualità minima ${d.minQuality}` : ''}${method ? `; calibri consigliati: ${method.recommendedCalibres.map((c) => officialOliveCategories.find((o) => o.code === c)?.name ?? c).join(', ')}` : ''}`,
    durationFormula: duration, outputs: d.yield ? `resa in massa ${num(Number(d.yield) * 100, 2)}% sull’input` : 'secondo la ricetta',
    qualityEffects: meta.quality ?? 'Qualità del lotto conservata salvo le perdite indicate nel preventivo.',
    costComponents: costs, commonErrors: meta.errors, relatedLessons: lessonsFor(...meta.lessons), recipeVersion: BALANCE_VERSION,
  };
}

function farmEntries(): EncyclopediaEntry[] {
  const fo = farmOperations as unknown as Record<string, { unit?: string; capacityPerHour?: string; setupSeconds?: number; window?: readonly string[]; windowTable?: readonly string[]; windowOil?: readonly string[] }>;
  const name: Record<string, [string, string[], string[]]> = {
    pruning: ['Potatura', ['potatura', 'chioma'], ['A03']], fertilization: ['Concimazione', ['concime', 'nutrizione'], ['A04']], mulching: ['Trinciatura', ['trincia', 'terreno'], ['A05']],
    irrigation: ['Irrigazione', ['acqua', 'irrigare'], ['A06']], treatment: ['Trattamento fitosanitario', ['mosca', 'occhio di pavone', 'fitofarmaci'], ['A07']],
    harvest: ['Raccolta', ['raccolta', 'abbacchiatore', 'scuotitore', 'scavallante'], ['A09']],
  };
  return Object.entries(name).map(([code, [title, syn, les]]) => {
    const f = fo[code] ?? {};
    const win = f.window ? `finestra: giorni ${f.window.join('–')} dell’annata` : '';
    const dur = code === 'harvest'
      ? `kg ÷ capacità del metodo (${harvestMethods.map((m) => `${m.name.toLowerCase()} ${num(m.capacityKgH, 0)} kg/h`).join('; ')}) + ${num((f.setupSeconds ?? 0) / 60, 0)} min; finestra mensa giorni ${f.windowTable?.join('–')}, olio ${f.windowOil?.join('–')}.`
      : f.capacityPerHour ? `ettari ÷ ${f.capacityPerHour} ha/h + ${num((f.setupSeconds ?? 0) / 60, 0)} min; ${win}.` : `secondo superficie e modalità del preventivo; ${win}.`;
    return {
      id: `farm:${code}`, kind: 'farm' as const, title, synonyms: syn, purpose: `${title} dell’uliveto: effetto sui fattori della resa e sulla qualità.`,
      howInGame: `Uliveti → cartella → Lavorazioni → ${title}: preventivo dal server, poi conferma.`, prerequisites: [], inputs: f.unit ?? 'ha',
      durationFormula: dur, outputs: code === 'harvest' ? 'lotti nei cassoni a bordo campo con qualità mensa e olio separate' : 'stato colturale aggiornato',
      qualityEffects: code === 'harvest' ? `Penalità sulla sola qualità da mensa: ${harvestMethods.map((m) => `${m.name.toLowerCase()} ${m.tableQualityDelta}`).join('; ')}.` : 'Secondo il preventivo.',
      costComponents: ['manodopera × indice salari', 'materiali', 'mezzi (contoterzista) o solo carburante (mezzi propri)'], commonErrors: ['Fuori finestra stagionale: lavorazione rifiutata o a effetto ridotto.'],
      relatedLessons: lessonsFor(...les), recipeVersion: BALANCE_VERSION,
    };
  });
}

function conceptEntries(): EncyclopediaEntry[] {
  const eligible = TABLE_ELIGIBLE_CALIBRES.map((c) => officialOliveCategories.find((o) => o.code === c)?.name ?? c);
  const base = { prerequisites: [], costComponents: [], commonErrors: [], recipeVersion: BALANCE_VERSION, kind: 'concept' as const };
  return [
    { ...base, id: 'concept:sottocrivello', title: 'Sottocrivello', synonyms: ['sottocrivello', 'superior', 'small', 'piccole'],
      purpose: 'Le olive troppo piccole per la mensa dopo la crivellatura: vanno all’olio.', howInGame: 'Escono dalla crivellatura come lotto fresco da olio: molitura o vendita al prezzo olio.',
      inputs: '—', durationFormula: 'Nessuna lavorazione propria.', outputs: 'Lotto da olio con la qualità olearia conservata.',
      qualityEffects: 'Il calibro non riduce la qualità olearia.', relatedLessons: lessonsFor('C03'), commonErrors: [`Considerarlo mensa: sono idonei solo ${eligible.join(', ')}.`] },
    { ...base, id: 'concept:doppia-qualita', title: 'Doppia qualità (mensa e olio)', synonyms: ['qualità', 'Q mensa', 'Q olio'],
      purpose: 'Ogni lotto fresco ha una qualità da mensa e una qualità olearia, separate.', howInGame: 'Cartella dell’uliveto e magazzino mostrano entrambe; la raccolta penalizza solo la mensa.',
      inputs: '—', durationFormula: '—', outputs: '—', qualityEffects: 'La qualità da mensa non entra nel prezzo dell’olio e viceversa.', relatedLessons: lessonsFor('A02', 'A09') },
    { ...base, id: 'concept:credito-commerciale', title: 'Credito commerciale con gli agricoltori', synonyms: ['anticipo', 'saldo', 'plafond', 'affidabilità'],
      purpose: 'Anticipo al sabato e saldo automatico mercoledì o giovedì, secondo l’affidabilità.', howInGame: 'Agricoltori: preventivo con anticipo, saldo e previsione di cassa; scadenzario.',
      inputs: '—', durationFormula: 'Saldo a +4 o +5 giorni dal sabato di consegna.', outputs: 'Debito verso fornitori senza nuovi costi o ricavi al saldo.', qualityEffects: '—',
      relatedLessons: lessonsFor('D07', 'B02', 'C01') },
  ];
}

export function encyclopedia(query?: string): { recipeVersion: string; entries: EncyclopediaEntry[] } {
  const procs = Object.entries(processes as unknown as Record<string, ProcDef>).filter(([code]) => code in PROCESS_META).map(([code, d]) => processEntry(code, d));
  const all = [...procs, ...farmEntries(), ...conceptEntries()];
  const q = query?.trim().toLowerCase();
  const entries = q ? all.filter((e) => [e.title, ...e.synonyms, e.purpose].some((t) => t.toLowerCase().includes(q))) : all;
  return { recipeVersion: BALANCE_VERSION, entries };
}
