/**
 * Fase 4 v3.5.1 — simulazione riproducibile della prima annata di startup (10 ha + €250.000).
 * Uso: pnpm sim:startup [--seed=v351-startup] [--n=1000]
 * Scrive docs/simulations/startup-v3.5.1/{config.json,results.json,report.md}. Stesso seme e stesso
 * catalogo → stessi file (nessun timestamp nei risultati; l'hash del catalogo identifica i coefficienti).
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as balance from '@olive/balance';
import {
  DRAW_MODEL, NEUTRAL_DRAW, STRATEGIES, defaultStartupConfig, monteCarlo, simulateSeason, specChecks, stressScenarios,
  type StartupConfig, type SeasonResult,
} from '@olive/simulation';

const arg = (k: string, d: string) => process.argv.find((a) => a.startsWith(`--${k}=`))?.split('=')[1] ?? d;
const seed = arg('seed', 'v351-startup');
const n = Number(arg('n', '1000'));
const out = join(dirname(fileURLToPath(import.meta.url)), '../../docs/simulations/startup-v3.5.1');
mkdirSync(out, { recursive: true });

const catalogHash = createHash('sha256').update(JSON.stringify(balance, (_k, v) => (typeof v === 'function' ? String(v) : v))).digest('hex').slice(0, 16);
const base = defaultStartupConfig();
const markets: Array<{ code: string; label: string; market: StartupConfig['market'] }> = [
  { code: 'taker', label: 'Giocatore singolo (prezzi e domanda non vincolanti)', market: { mode: 'price_taker', activePlayers: 1000 } },
  { code: 'sym1000', label: 'Mondo simmetrico, 1.000 attivi con lo stesso starter kit e la stessa strategia', market: { mode: 'symmetric', activePlayers: 1000 } },
  { code: 'sym10', label: 'Mondo simmetrico, 10 attivi (N_effective al minimo di catalogo 100)', market: { mode: 'symmetric', activePlayers: 10 } },
];

const deterministic: Record<string, Record<string, SeasonResult>> = {};
for (const m of markets) {
  deterministic[m.code] = {};
  for (const s of STRATEGIES) deterministic[m.code]![s.code] = simulateSeason({ ...base, market: m.market }, s.code, NEUTRAL_DRAW);
}
const stress = stressScenarios().map((sc) => ({
  ...sc,
  results: Object.fromEntries(STRATEGIES.map((s) => [s.code, simulateSeason({ ...base, ...sc.cfg }, s.code, { ...NEUTRAL_DRAW, ...sc.draw })])),
}));
const mc = Object.fromEntries(markets.filter((m) => m.code !== 'sym10').map((m) => [m.code,
  STRATEGIES.map((s) => monteCarlo({ ...base, market: m.market }, s.code, n, seed))]));
const checks = specChecks();

writeFileSync(join(out, 'config.json'), `${JSON.stringify({
  balanceVersion: balance.BALANCE_VERSION, catalogHash, seed, n, startup: base, markets, drawModel: DRAW_MODEL,
}, null, 2)}\n`);
writeFileSync(join(out, 'results.json'), `${JSON.stringify({ deterministic, stress, monteCarlo: mc, specChecks: checks }, null, 2)}\n`);

// ---------------------------------------------------------------- report
const eur = (v: number) => `${v < 0 ? '−' : ''}€ ${Math.abs(Math.round(v)).toLocaleString('it-IT')}`;
const pctf = (v: number) => `${v < 0 ? '−' : ''}${Math.abs(v * 100).toLocaleString('it-IT', { maximumFractionDigits: 1 })}%`;
const sum = (o: Record<string, number>) => Object.values(o).reduce((a, b) => a + b, 0);
const name = Object.fromEntries(STRATEGIES.map((s) => [s.code, s.name]));
const L: string[] = [];
L.push('# Simulazione economica della prima annata — startup v3.5.1');
L.push('');
L.push(`Catalogo \`${balance.BALANCE_VERSION}\` (hash \`${catalogHash}\`), seme \`${seed}\`, ${n} estrazioni Monte Carlo. Rigenerare con \`pnpm sim:startup\`: stesso seme e catalogo danno gli stessi file.`);
L.push('');
L.push('Modello aggregato (`packages/simulation/src/startup.ts`): prezzi, costi, rese, capacità, finestre e domanda vengono dal catalogo versionato; calibri dalla lognormale troncata del motore, fabbricati da `quoteFacility`/`requiredAreaM2`. **Non** è il backtest multiplayer del gate §10.3 (1.000 imprese × 20 annate): misura la tenuta della startup e quali coefficienti B pesano.');
L.push('');
L.push(`Scenario: starter kit ${base.hectares} ha ${base.cultivarCode}, ${base.treeAge} anni, tradizionale, ${base.regionCode}; capitale €250.000; raccolta ${base.harvest.method} con ${base.harvest.crew} addetti; cure: ${base.care.fertilization} concimazione, ${base.care.treatments} trattamenti, ${base.care.mulching} trinciatura, potatura ordinaria ogni due annate (½ per annata).`);
L.push('');
L.push('## 1. Esito per strategia, annata media');
for (const m of markets) {
  L.push('');
  L.push(`### ${m.label}`);
  L.push('');
  L.push('| Strategia | Investimenti | Costi | Ricavi | Utile netto | Cassa minima | Cassa fine annata | ROI su 250k | Avvisi |');
  L.push('|---|---:|---:|---:|---:|---:|---:|---:|---|');
  for (const s of STRATEGIES) {
    const r = deterministic[m.code]![s.code]!;
    L.push(`| ${s.name} | ${eur(sum(r.capex))} | ${eur(sum(r.opex))} | ${eur(sum(r.revenue))} | ${eur(r.netIncome)} | ${eur(r.cashTrough)} | ${eur(r.cashEnd)} | ${pctf(r.roiOnCapital)} | ${r.warnings.join('; ') || '—'} |`);
  }
}
const t = deterministic.taker!;
L.push('');
L.push('Dettaglio (giocatore singolo):');
L.push('');
for (const s of STRATEGIES) {
  const r = t[s.code]!;
  L.push(`- **${s.name}**: raccolto ${Math.round(r.harvestKg).toLocaleString('it-IT')} kg, Q mensa ${r.qTable}; masse ${Object.entries(r.massKg).map(([k, v]) => `${k} ${Math.round(v).toLocaleString('it-IT')}`).join(', ')}; investimenti ${Object.entries(r.capex).map(([k, v]) => `${k} ${eur(v)}`).join(', ') || 'nessuno'}; capacità ${Object.entries(r.capacity).map(([k, v]) => `${k} ${v}`).join(', ')}.`);
}
L.push('');
L.push('## 2. Monte Carlo');
L.push('');
L.push(`Annata: produzione × lognormale (σ ${DRAW_MODEL.yieldSigma}) con evento avverso p ${DRAW_MODEL.riskProbability} (perdita ${DRAW_MODEL.riskLossRange.join('–')}); peso del frutto × ${DRAW_MODEL.fruitWeightRange.join('–')}; Q mensa −${DRAW_MODEL.qTablePenaltyRange.join('–')} punti; mercato trasformati × ${DRAW_MODEL.marketRange.join('–')}; venduto entro l'annata ${DRAW_MODEL.sellThroughRange.join('–')} (B).`);
for (const [code, rows] of Object.entries(mc)) {
  L.push('');
  L.push(`### ${markets.find((m) => m.code === code)!.label}`);
  L.push('');
  L.push('| Strategia | Utile P10 | P50 | P90 | Prob. perdita | Cassa minima P10 | Peggiore | Prob. cassa < 0 |');
  L.push('|---|---:|---:|---:|---:|---:|---:|---:|');
  for (const r of rows) L.push(`| ${name[r.strategy]} | ${eur(r.netIncome.p10)} | ${eur(r.netIncome.p50)} | ${eur(r.netIncome.p90)} | ${pctf(r.lossProbability)} | ${eur(r.cashTrough.p10)} | ${eur(r.cashTrough.min)} | ${pctf(r.negativeCashProbability)} |`);
}
L.push('');
L.push('## 3. Stress (giocatore singolo)');
L.push('');
L.push(`| Scenario | ${STRATEGIES.map((s) => s.name.split(':')[0]).join(' | ')} |`);
L.push(`|---|${STRATEGIES.map(() => '---:').join('|')}|`);
for (const sc of stress) L.push(`| ${sc.label} | ${STRATEGIES.map((s) => eur(sc.results[s.code]!.netIncome)).join(' | ')} |`);
L.push('');
L.push('Utile netto dopo imposte (20%). Avvisi negli scenari: ');
for (const sc of stress) {
  const w = STRATEGIES.flatMap((s) => sc.results[s.code]!.warnings.map((x) => `${s.code}: ${x}`));
  if (w.length) L.push(`- ${sc.label}: ${[...new Set(w)].join('; ')}`);
}
L.push('');
L.push('## 4. Verifica degli esempi della specifica');
L.push('');
L.push('| Rif. | Voce | Specifica | Modello | Esito |');
L.push('|---|---|---:|---:|---|');
for (const c of checks) L.push(`| ${c.ref} | ${c.item} | ${c.spec.toLocaleString('it-IT')} | ${c.model.toLocaleString('it-IT')} | ${Math.abs(c.spec - c.model) < 0.011 ? 'coincide' : 'diverge'} |`);
L.push('');
L.push('## 5. Ipotesi fuori catalogo (B/I)');
L.push('');
for (const a of [
  'B piano colturale per annata: 1 concimazione, 2 trattamenti, 1 trinciatura, potatura ordinaria biennale (½ del costo); tariffe contoterzi di catalogo.',
  'I stabilimento alimentare nuovo, dimensionato con `requiredAreaM2` sulle macchine e su un magazzino per i fusti pieni (300 kg/m² di catalogo); il magazzino dello starter kit non è alimentare e non viene usato.',
  'I ammortamenti: macchine sulla vita di catalogo, fabbricato 30 annate, fusti 10 annate; installazione in % di catalogo inclusa negli investimenti.',
  'I calibratrice, schiacciatrice, denocciolatrice in taglia S; DO tutta a schiacciate e SV tutta a denocciolate; secchielli da 10 kg Standard su un banco manuale.',
  'I prezzi HoReCa = listino × classe (SV 75% medie / 25% piccole) × qualità minima della commessa (76 → 1,05) × 0,85 sconto volume; costi commerciali 7% dei ricavi.',
  'I basi a stock: listino stock × coefficiente medio di calibro (§9.2) pesato sui calibri raccomandati; nessun costo di vendita.',
  'I silos PRFV: la taglia singola più piccola che contiene la massa fresca SV; fusti = massa DO matura / 150 kg utili.',
  'I NPC: stessa distribuzione dei calibri dello starter kit; 50% della cassa minima residua, anticipo 50%, costo successivo 0,65 €/kg (esempio §6.4).',
  'I mondo simmetrico: tutti gli attivi con lo stesso starter kit e la stessa strategia; la domanda finale per 1.000 attivi è divisa fra gli attivi, senza produzione NPC concorrente (ipotesi favorevole al giocatore).',
  'Fuori modello: cassoni da 240 kg (non ancora a catalogo), usura e guasti, interessi, deterioramento del fresco invenduto (vale zero), tempi di trasporto e incasso (incassi entro l\'annata).',
]) L.push(`- ${a}`);
writeFileSync(join(out, 'report.md'), `${L.join('\n')}\n`);
console.log(`Scritto ${out} (catalogo ${balance.BALANCE_VERSION}, hash ${catalogHash})`);
