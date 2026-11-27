/**
 * v3.5.2 — opzioni per l'agricoltore puro (scenario C): pool del sistema 15% → 35% e molitura contoterzi del
 * fresco invenduto. Uso: pnpm tsx scripts/sim/v352-farmer-options.ts → docs/simulations/v3.5.2/farmer-options.md
 */
import { writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runWorld, SCENARIOS, STRATEGY_NAMES, summarize, type Econ } from '../../packages/simulation/src/v352gate';
const C = SCENARIOS.C;
const vars: Array<[string, Econ]> = [['C (pool 15%, nessuna molitura contoterzi)', C], ['Pool 35%', { ...C, code: 'pool35', poolShare: 0.35 }],
  ['Molitura contoterzi (costi frantoio v3.5.2 × 1,5)', { ...C, code: 'toll', farmerMilling: true }]];
const L = ['# Opzioni per l\'agricoltore puro — scenario C', '', 'Semi `v352-gate-1`, `v352-gate-2`; 1.000 imprese × 20 annate; 3 sonde per cella. ROE prima annata / medio 20 annate su E0.', ''];
const pc = (v: number) => `${(v * 100).toFixed(1).replace('.', ',')}%`;
for (const [label, e] of vars) {
  const rs = ['v352-gate-1', 'v352-gate-2'].map((seed) => runWorld({ e, seed, years: 20, nCompanies: 1000, mix: {}, probes: true, probeReplicas: 3 }));
  const w = summarize(rs, (c) => c.weight > 0, (c) => c.strategy);
  const p = summarize(rs, (c) => c.weight === 0 && c.size === 'S' && c.strategy.startsWith('FARM'), (c) => `${c.strategy}:${c.cultivar}`);
  L.push(`## ${label}`, '', '| Strategia (mondo) | ROE 1ª / medio |', '|---|---|');
  for (const x of w) L.push(`| ${STRATEGY_NAMES[x.strategy]} | ${pc(x.roe1[1])} / ${pc(x.roeAvg[1])} |`);
  L.push('', `Sonde agricole S (ROE 1ª): ${p.map((x) => `${x.strategy === 'FARM' ? 'fresco' : 'meccanizzato'} ${x.cultivar} ${pc(x.roe1[1])}`).join('; ')}.`, '');
}
writeFileSync(join(dirname(fileURLToPath(import.meta.url)), '../../docs/simulations/v3.5.2/farmer-options.md'), `${L.join('\n')}\n`);
