/**
 * v3.5.3 §8.2 / A34 — TIR, VAN al 15%, payback e capitale minimo per le 14 combinazioni cultivar × impianto,
 * per tutte le età di vivaio ammesse e per l'adulto tradizionale, su 10/20/30 annate e tre scenari.
 * Flussi per ettaro, prezzi del fresco neutri (Q coerente con la vendita), nessun valore inserito a mano.
 * Uso: pnpm tsx scripts/sim/v353-tir.ts → docs/simulations/v3.5.3/tir-report.md
 */
import { writeFileSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { cultivarRules, cultivars, landPrices, orchardHealth, plantingRules, V353_CONFIG_VERSION } from '@olive/balance';
import { irr, npv, nurseryTreePrice, payback, plantingAllowed, potentialKgHa, traditionalOrchardPricePerHa } from '@olive/simulation';

export const TIR_ASSUMPTIONS = [
  'Ricavi: resa potenziale per età × prezzo del fresco del listino v3.5.3; cultivar da mensa in tradizionale 80% mensa e 20% olio, le altre tutto olio.',
  'Costi colturali medi €/ha da §8.2 dal primo anno; raccolta: mensa a mano 0,40 €/kg (90 €/giornata ÷ 225 kg), olio tradizionale/intensivo scuotitore 750 €/ha, superintensivo scavallante 850 €/ha; trasporto 0,05 €/kg.',
  'Investimento: terreno nudo 7.500 €/ha + preparazione (2.000/3.500/6.000) + piante del vivaio × moltiplicatore cultivar; irrigazione 3.500 €/ha solo dove obbligatoria (superintensivo). Adulto tradizionale: prezzo complessivo per età + oneri 2% sull\'immobile.',
  'Stress da trapianto (master): prima annata 1 − 0,025 × (età − 1), seconda metà della perdita, poi nessuno.',
  'Valore residuo: tradizionale al listino dell\'età raggiunta; intensivo/superintensivo terreno + (preparazione + piante) × vita residua (vita 42 e 22 annate).',
  'Scenari: pessimista prezzo ×0,85 raccolto ×0,8 costi ×1,1; base 1/1/1; ottimista prezzo ×1,15 raccolto ×1,1 costi ×1. Nessun seme stocastico in questa versione (alternanza e malattie non incluse).',
];
const SCEN = { pessimista: { price: 0.85, yield: 0.8, cost: 1.1 }, base: { price: 1, yield: 1, cost: 1 }, ottimista: { price: 1.15, yield: 1.1, cost: 1 } } as const;
const LIFE: Record<string, number> = { intensive: 42, superintensive: 22 };

export function combos() {
  const out: Array<{ cultivar: string; system: string }> = [];
  for (const cv of Object.keys(cultivarRules.prices)) for (const sys of ['traditional', 'intensive', 'superintensive']) if (plantingAllowed(cv, sys).ok) out.push({ cultivar: cv, system: sys });
  return out;
}
const careHa = (cv: string, sys: string) => orchardHealth.careCostHa[`${cv}_${sys}`] ?? orchardHealth.careCostHa[sys]!;
const yieldOf = (cv: string) => cultivars.find((c) => c.code === cv)?.yieldKgHa ?? (cv === 'lecciana' ? 6500 : 0);

export function flowsFor(i: { cultivar: string; system: string; startAge: number; adult: boolean; years: number; s: { price: number; yield: number; cost: number } }) {
  const p = cultivarRules.prices[i.cultivar]!;
  const tableShare = p.table !== null && i.system === 'traditional' ? 0.8 : 0;
  const trees = plantingRules.density[i.system]!;
  let invest: number;
  if (i.adult) { const price = traditionalOrchardPricePerHa(i.startAge); invest = price * (1 + landPrices.acquisitionFeeRate); }
  else {
    invest = landPrices.bareBasePerHa * (1 + landPrices.acquisitionFeeRate) + plantingRules.setupCostHa[i.system]! + trees * nurseryTreePrice(i.cultivar, i.startAge)
      + (i.system === 'superintensive' ? plantingRules.irrigationCostHa : 0);
  }
  const flows = [-invest];
  for (let t = 1; t <= i.years; t++) {
    const age = i.startAge + t;
    const stress = i.adult ? 1 : t === 1 ? 1 - plantingRules.transplantStressPerYearOfAge * (i.startAge - 1) : t === 2 ? 1 - plantingRules.transplantStressPerYearOfAge * (i.startAge - 1) / 2 : 1;
    const kg = potentialKgHa(yieldOf(i.cultivar), i.cultivar, i.system, age) * Math.max(0, stress) * i.s.yield;
    const rev = kg * (tableShare * (p.table ?? 0) + (1 - tableShare) * p.oil) * i.s.price;
    const harvest = kg <= 0 ? 0 : tableShare > 0 ? kg * 0.40 : i.system === 'superintensive' ? orchardHealth.harvest.straddlePerHa : orchardHealth.harvest.shakerPerHa;
    const cost = (careHa(i.cultivar, i.system) + harvest + kg * orchardHealth.transportPerKg) * i.s.cost;
    let f = rev - cost;
    if (t === i.years) {
      const residual = i.system === 'traditional' ? traditionalOrchardPricePerHa(age)
        : landPrices.bareBasePerHa + (plantingRules.setupCostHa[i.system]! + trees * nurseryTreePrice(i.cultivar, i.startAge)) * Math.max(0, 1 - age / LIFE[i.system]!);
      f += residual;
    }
    flows.push(f);
  }
  return flows;
}

export function metrics(flows: number[]) {
  let cum = 0; let min = 0; for (const f of flows) { cum += f; min = Math.min(min, cum); }
  return { irr: irr(flows), npv15: npv(0.15, flows), payback: payback(flows), minCapital: -min };
}

export function tirReport() {
  const full: Array<{ cultivar: string; system: string; kind: 'vivaio' | 'adulto'; startAge: number; years: number; scenario: string; flows: number[]; irr: number | null; npv15: number; payback: number | null; minCapital: number }> = [];
  for (const c of combos()) {
    const [a0, a1] = plantingRules.nurseryAges[c.system]!;
    for (const years of [10, 20, 30]) for (const [sn, s] of Object.entries(SCEN)) {
      for (let age = a0; age <= a1; age++) { const flows = flowsFor({ ...c, startAge: age, adult: false, years, s }); full.push({ ...c, kind: 'vivaio', startAge: age, years, scenario: sn, flows, ...metrics(flows) }); }
      if (c.system === 'traditional') { const flows = flowsFor({ ...c, startAge: 30, adult: true, years, s }); full.push({ ...c, kind: 'adulto', startAge: 30, years, scenario: sn, flows, ...metrics(flows) }); }
    }
  }
  const best = (cv: string, sys: string, years: number, scenario: string) => full.filter((r) => r.cultivar === cv && r.system === sys && r.kind === 'vivaio' && r.years === years && r.scenario === scenario)
    .sort((a, b) => (b.irr ?? -9) - (a.irr ?? -9))[0]!;
  const rows = [
    ...combos().map((c) => best(c.cultivar, c.system, 20, 'base')),
    ...full.filter((r) => r.kind === 'adulto' && r.years === 20 && r.scenario === 'base'),
  ];
  return { configVersion: V353_CONFIG_VERSION, assumptions: TIR_ASSUMPTIONS, rows, full, best };
}

function writeReport() {
  const r = tirReport();
  const pc = (v: number | null) => (v === null ? '—' : `${(v * 100).toFixed(1).replace('.', ',')}%`);
  const eur = (v: number) => `€ ${Math.round(v).toLocaleString('it-IT')}`;
  const L = ['# TIR per combinazione cultivar × impianto (v3.5.3 §8.2, A34)', '', `Configurazione \`${r.configVersion}\`. Rigenerare con \`pnpm tsx scripts/sim/v353-tir.ts\`. Flussi per ettaro.`, '',
    'Benchmark della chat da ricostruire (non certificazione): Nocellara T 28,5%, Cerignola T 22,9%, Manzanilla T 21,3%, Kalamon T 20,1%, Biancolilla I 20,2%, Coratina I 29,1%, Arbequina S 20,3%, Lecciana S 26,7%.', '',
    '## Età di vivaio migliore, 20 annate', '', '| Cultivar | Impianto | Età migliore | TIR pess. / base / ott. | VAN 15% base | Payback | Capitale minimo | TIR 10 / 30 annate (base) |', '|---|---|---|---|---|---|---|---|'];
  for (const row of r.rows.filter((x) => x.kind === 'vivaio')) {
    const t = (sc: string, y = 20) => r.best(row.cultivar, row.system, y, sc);
    L.push(`| ${row.cultivar} | ${row.system} | ${row.startAge} | ${pc(t('pessimista').irr)} / ${pc(row.irr)} / ${pc(t('ottimista').irr)} | ${eur(row.npv15)} | ${row.payback ?? '—'} | ${eur(row.minCapital)} | ${pc(t('base', 10).irr)} / ${pc(t('base', 30).irr)} |`);
  }
  L.push('', '## Adulto tradizionale (30 anni), 20 annate, base', '', '| Cultivar | TIR | VAN 15% | Payback | Capitale minimo |', '|---|---|---|---|---|');
  for (const row of r.rows.filter((x) => x.kind === 'adulto')) L.push(`| ${row.cultivar} | ${pc(row.irr)} | ${eur(row.npv15)} | ${row.payback ?? '—'} | ${eur(row.minCapital)} |`);
  L.push('', '## Tutte le età di vivaio, 20 annate, base', '', '| Cultivar | Impianto | ' + Array.from({ length: 10 }, (_, i) => `età ${i + 1}`).join(' | ') + ' |', `|---|---|${Array.from({ length: 10 }, () => '---').join('|')}|`);
  for (const c of combos()) L.push(`| ${c.cultivar} | ${c.system} | ${Array.from({ length: 10 }, (_, i) => { const x = r.full.find((f) => f.cultivar === c.cultivar && f.system === c.system && f.kind === 'vivaio' && f.years === 20 && f.scenario === 'base' && f.startAge === i + 1); return x ? pc(x.irr) : '—'; }).join(' | ')} |`);
  L.push('', '## Ipotesi', '', ...r.assumptions.map((a) => `- ${a}`));
  const out = join(dirname(fileURLToPath(import.meta.url)), '../../docs/simulations/v3.5.3');
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, 'tir-report.md'), `${L.join('\n')}\n`);
  writeFileSync(join(out, 'tir-results.json'), `${JSON.stringify({ configVersion: r.configVersion, rows: r.rows }, null, 1)}\n`);
  console.log('ok', out);
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) writeReport();
