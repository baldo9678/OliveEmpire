/**
 * v3.5.3 consolidato §8.2 / A34 — TIR, VAN al 15%, payback e capitale circolante minimo per le 20 combinazioni
 * cultivar × impianto, per tutte le età di vivaio ammesse e per l'adulto tradizionale, su 10/20/30 annate e tre scenari.
 * Porting del modello di benchmark `olive_v353_cultivar.py`: tutti gli input vengono dalla configurazione versionata
 * (catalogo, prezzi, costi colturali, curve, ipotesi `tirModel`), nessun valore inserito a mano. Il test A34 confronta
 * le 1.782 righe con la fixture `Olive_Empire_12cultivar_TIR.csv`.
 * Uso: pnpm tsx scripts/sim/v353-tir.ts → docs/simulations/v3.5.3-consolidato/tir-report.md
 */
import { writeFileSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { cultivarRules, cultivars, landPrices, orchardHealth, plantingRules, tirModel, V353_CONFIG_VERSION } from '@olive/balance';
import { activeCombinations, ageShare, irr, npv, nurseryTreePrice } from '@olive/simulation';

type Sys = 'traditional' | 'intensive' | 'superintensive';
export const TIR_ASSUMPTIONS = [
  'Investimento vivaio: terreno nudo 7.500 €/ha + oneri 2% + irrigazione 3.500 + preparazione (2.000/3.500/6.000) + piante × prezzo vivaio per età × moltiplicatore cultivar. Adulto tradizionale 30 anni: 30.000 €/ha + 2%.',
  'Ricavi: resa × moltiplicatore impianto (1/1,45/2) × curva età × stress da trapianto (prima annata 1 − 0,025 × (età − 1), seconda metà) × prezzo del fresco; mensa solo nel tradizionale con la frazione mensa media della cultivar.',
  'Costi: costo colturale della cultivar × (0,45 + 0,55 × fattore età); raccolta mensa manuale a giornate (kg/albero → kg/giornata, 90 €), olio scuotitore 750 €/ha, superintensivo scavallante 850 €/ha.',
  'Rinnovo intensivo a 45 anni e superintensivo a 25: preparazione + piante di 1 anno + 1.000 €/ha, senza ricomprare terreno né irrigazione.',
  'Valore residuo prudenziale all\'ultima annata: (7.500 + min(22.500, investito − terreno) × 0,85/0,65/0,5 × fattore età) × 0,9.',
  'Scenari: pessimista prezzo ×0,85 raccolto ×0,8 costi ×1,1; base 1/1/1; ottimista prezzo ×1,15 raccolto ×1,1 costi ×1. VAN al 15%.',
  'Esclusi (come nel benchmark): malattie per età, logistica, invenduto, finanziamenti, certificazioni, Q effettiva, alternanza. Non è una simulazione integrata del motore.',
];
const SYS_ORDER: Sys[] = ['traditional', 'intensive', 'superintensive'];
const interp = (xs: readonly number[], ys: readonly number[], x: number) => {
  if (x <= xs[0]!) return ys[0]!;
  for (let i = 1; i < xs.length; i++) if (x <= xs[i]!) return ys[i - 1]! + (ys[i]! - ys[i - 1]!) * (x - xs[i - 1]!) / (xs[i]! - xs[i - 1]!);
  return ys[ys.length - 1]!;
};
const cv = (code: string) => cultivars.find((c) => c.code === code)!;

export interface TirRow { cultivar: string; system: Sys | 'adult'; age: number; horizon: number; scenario: string; cap: number; tir: number | null; van: number; payback: number | null; working: number; residual: number; flows: number[] }

export function run(cultivar: string, system: Sys, startAge: number, horizon: number, scenario: string, adult = false): TirRow {
  const sc = tirModel.scenarios[scenario]!;
  const den = plantingRules.density[system]!; const prep = plantingRules.setupCostHa[system]!; const mult = plantingRules.yieldMultiplier[system]!;
  const care = orchardHealth.careCostHa[cultivar]![system]!;
  const land = landPrices.bareBasePerHa * (1 + landPrices.acquisitionFeeRate);
  const irrigation = tirModel.irrigationInCapex || system === 'superintensive' ? plantingRules.irrigationCostHa : 0;
  const cap = adult ? 30000 * (1 + landPrices.acquisitionFeeRate) : land + irrigation + prep + den * nurseryTreePrice(cultivar, startAge);
  const p = cultivarRules.prices[cultivar]!;
  const frac = system === 'traditional' ? (cultivarRules.tableFraction[cultivar] ?? 0) : 0;
  const price = frac * (p.table ?? 0) + (1 - frac) * p.oil;
  const flows = [-cap]; let age = startAge; let installed = cap; let cum = -cap; let pay: number | null = null; let low = cum;
  for (let t = 0; t < horizon; t++) {
    let renew = 0;
    const ra = tirModel.renewAge[system];
    if (ra !== undefined && age >= ra) {
      renew = prep + den * nurseryTreePrice(cultivar, 1) + tirModel.renewExtraHa; age = 1; installed = land + irrigation + renew;
    }
    const f = ageShare(cultivar, system, age);
    const stress = adult || t >= 2 ? 1 : 1 - plantingRules.transplantStressPerYearOfAge * (startAge - 1) / (t + 1);
    const qty = cv(cultivar).yieldKgHa * mult * f * stress * sc.yield;
    let harvest: number;
    if (qty <= 0) harvest = 0;
    else if (frac > 0) harvest = Math.ceil(qty / interp(tirModel.manualKgPerTree, tirModel.manualKgPerDay, qty / den)) * tirModel.manualDayCost;
    else harvest = system === 'superintensive' ? orchardHealth.harvest.straddlePerHa : orchardHealth.harvest.shakerPerHa;
    const cf = qty * price * sc.price - (care * (tirModel.careBase + tirModel.careGrowthShare * f) + harvest) * sc.cost - renew;
    flows.push(cf); cum += cf; low = Math.min(low, cum);
    if (cum >= 0 && pay === null) pay = t + 1;
    age += 1;
  }
  const residual = (landPrices.bareBasePerHa + Math.max(0, Math.min(tirModel.residualImprovementCap, installed - land)) * tirModel.residualFactor[system]! * ageShare(cultivar, system, age)) * tirModel.residualHaircut;
  flows[flows.length - 1]! += residual;
  return { cultivar, system: adult ? 'adult' : system, age: startAge, horizon, scenario, cap, tir: irr(flows), van: npv(tirModel.discountRate, flows), payback: pay, working: Math.max(0, -low - cap), residual, flows };
}

/** Tutte le righe, nello stesso ordine della fixture (cultivar del catalogo, T/I/S, età, orizzonte, scenario; poi adulto). */
export function tirTable(): TirRow[] {
  const rows: TirRow[] = [];
  const combos = activeCombinations();
  for (const c of cultivars.filter((x) => !x.legacy)) {
    for (const s of SYS_ORDER.filter((x) => combos.some((k) => k.cultivar === c.code && k.system === x))) {
      const [a0, a1] = plantingRules.nurseryAges[s]!;
      for (let a = a0; a <= a1; a++) for (const h of tirModel.horizons) for (const sc of Object.keys(tirModel.scenarios)) rows.push(run(c.code, s, a, h, sc));
    }
    for (const h of tirModel.horizons) for (const sc of Object.keys(tirModel.scenarios)) rows.push(run(c.code, 'traditional', tirModel.adultAge, h, sc, true));
  }
  return rows;
}

export function tirReport() {
  const full = tirTable();
  const base20 = full.filter((r) => r.horizon === 20 && r.scenario === 'base' && r.system !== 'adult');
  const best = activeCombinations().map((c) => base20.filter((r) => r.cultivar === c.cultivar && r.system === c.system).sort((a, b) => (b.tir ?? -9) - (a.tir ?? -9))[0]!);
  const pick = (cvCode: string, sys: string, age: number, h: number, sc: string) => full.find((r) => r.cultivar === cvCode && r.system === sys && r.age === age && r.horizon === h && r.scenario === sc)!;
  return { configVersion: V353_CONFIG_VERSION, assumptions: TIR_ASSUMPTIONS, full, best, pick };
}

function writeReport() {
  const r = tirReport();
  const pc = (v: number | null) => (v === null ? '—' : `${(v * 100).toFixed(1).replace('.', ',')}%`);
  const eur = (v: number) => `€ ${Math.round(v).toLocaleString('it-IT')}`;
  const L = ['# TIR per combinazione cultivar × impianto (v3.5.3 consolidato §8.2, A34)', '',
    `Configurazione \`${r.configVersion}\`. Rigenerare con \`pnpm tsx scripts/sim/v353-tir.ts\`. Flussi per ettaro, ${r.full.length} righe (tutte le età, adulti, 10/20/30 annate, tre scenari).`,
    'Il test A34 verifica che ogni riga coincida con la fixture `Olive_Empire_12cultivar_TIR.csv` del modello Python.', '',
    '## Miglior età di vivaio a 20 annate (scenario base), stesso impianto ed età in tutti gli scenari', '',
    '| Cultivar | Impianto | Età | Capex | TIR 10 / 20 / 30 base | TIR 20 pess. / ott. | VAN 20 | Payback | TIR adulto 20 |', '|---|---|---|---|---|---|---|---|---|'];
  for (const b of r.best) {
    const t = (h: number, sc: string) => pc(r.pick(b.cultivar, b.system, b.age, h, sc).tir);
    const adult = r.pick(b.cultivar, 'adult', 30, 20, 'base');
    L.push(`| ${cv(b.cultivar).name} | ${b.system} | ${b.age} | ${eur(b.cap)} | ${t(10, 'base')} / ${t(20, 'base')} / ${t(30, 'base')} | ${t(20, 'bad')} / ${t(20, 'good')} | ${eur(b.van)} | ${b.payback ?? '—'} | ${pc(adult.tir)} |`);
  }
  L.push('', '## Ipotesi', '', ...r.assumptions.map((a) => `- ${a}`));
  const out = join(dirname(fileURLToPath(import.meta.url)), '../../docs/simulations/v3.5.3-consolidato');
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, 'tir-report.md'), `${L.join('\n')}\n`);
  console.log('ok', out);
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) writeReport();
