/**
 * Gate economico v3.5.2 §10.4 — backtest riproducibile: 1.000 imprese × 20 annate, semi multipli.
 * Uso: pnpm sim:v352 [--years=20] [--n=1000] [--seeds=5]
 * Scrive docs/simulations/v3.5.2/{config.json,results.json,report.md}. Stesso seme e catalogo → stessi file.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as balance from '@olive/balance';
import {
  ASSUMPTIONS, DEFAULT_MIX, ISOLATIONS, SCENARIOS, STRATEGY_NAMES, STRESSES, TABLE_STRATEGIES, V352, concentration, runWorld, specChecksV352, summarize,
  type CellStats, type Econ, type Strategy, type WorldResult,
} from '../../packages/simulation/src/v352gate';

const arg = (k: string, d: string) => process.argv.find((a) => a.startsWith(`--${k}=`))?.split('=')[1] ?? d;
const years = Number(arg('years', '20'));
const n = Number(arg('n', '1000'));
const seedsMain = Number(arg('seeds', '5'));
const seedsSide = Math.max(2, Math.ceil(seedsMain / 2));
const out = join(dirname(fileURLToPath(import.meta.url)), '../../docs/simulations/v3.5.2');
mkdirSync(out, { recursive: true });
const catalogHash = createHash('sha256').update(JSON.stringify({ balance, V352 }, (_k, v) => (typeof v === 'function' ? String(v) : v))).digest('hex').slice(0, 16);
const seeds = (k: number) => Array.from({ length: k }, (_, i) => `v352-gate-${i + 1}`);
const run = (e: Econ, k: number, extra: { monoculture?: Strategy; probes?: boolean } = {}) =>
  seeds(k).map((seed) => runWorld({ e, seed, years, nCompanies: n, mix: {}, probes: extra.probes ?? true, monoculture: extra.monoculture }));

const t0 = Date.now();
const STRATS = Object.keys(STRATEGY_NAMES) as Strategy[];
const main: Record<string, WorldResult[]> = {};
for (const [k, e] of Object.entries(SCENARIOS)) main[k] = run(e, seedsMain);
const iso: Record<string, WorldResult[]> = {};
for (const e of ISOLATIONS) iso[e.code] = run(e, seedsSide);
const stress: Record<string, WorldResult[]> = {};
for (const e of STRESSES) stress[e.code] = run(e, seedsSide);
const sweep: Record<string, WorldResult[]> = {};
for (const ds of [1, 2, 3, 4, 6, 10]) sweep[String(ds)] = run({ ...SCENARIOS.C, code: `C-demand${ds}`, label: `C, domanda finale ×${ds}`, demandScale: ds }, seedsSide, { probes: false });
const mono: Record<string, WorldResult[]> = {};
for (const s of STRATS) mono[s] = run(SCENARIOS.C, seedsSide, { monoculture: s, probes: false });
const elapsed = Date.now() - t0;

// ---------------------------------------------------------------- sintesi
const world = (rs: WorldResult[]) => summarize(rs, (c) => c.weight > 0, (c) => c.strategy);
const worldCv = (rs: WorldResult[]) => summarize(rs, (c) => c.weight > 0, (c) => `${c.strategy}:${c.cultivar}`);
const probes = (rs: WorldResult[], size = 'S') => summarize(rs, (c) => c.weight === 0 && c.size === size, (c) => `${c.strategy}:${c.cultivar}`);
const probesSize = (rs: WorldResult[], cv: string) => summarize(rs, (c) => c.weight === 0 && c.cultivar === cv, (c) => `${c.strategy}:${c.size}`);
const by = (xs: CellStats[], k: string) => xs.find((x) => x.key === k);

const summary = {
  main: Object.fromEntries(Object.entries(main).map(([k, rs]) => [k, { world: world(rs), worldCv: worldCv(rs), probesS: probes(rs), concentration: concentration(rs),
    sizeNoc: probesSize(rs, 'nocellara'), sizeCor: probesSize(rs, 'coratina') }])),
  isolation: Object.fromEntries(Object.entries(iso).map(([k, rs]) => [k, { probesS: probes(rs), world: world(rs) }])),
  stress: Object.fromEntries(Object.entries(stress).map(([k, rs]) => [k, { world: world(rs), probesS: probes(rs) }])),
  baseline3: { A: { probesS: probes(main.A!.slice(0, seedsSide)), world: world(main.A!.slice(0, seedsSide)) }, C: { probesS: probes(main.C!.slice(0, seedsSide)), world: world(main.C!.slice(0, seedsSide)) } },
  demandSweep: Object.fromEntries(Object.entries(sweep).map(([k, rs]) => [k, { world: world(rs), worldCv: worldCv(rs), market: rs[0]!.market }])),
  monoculture: Object.fromEntries(Object.entries(mono).map(([k, rs]) => [k, { worldCv: worldCv(rs), market: rs[0]!.market }])),
  market: Object.fromEntries(Object.entries(main).map(([k, rs]) => [k, rs[0]!.market])),
  specChecks: specChecksV352(),
};

writeFileSync(join(out, 'config.json'), `${JSON.stringify({
  balanceVersion: balance.BALANCE_VERSION, catalogHash, years, companies: n, seedsMain: seeds(seedsMain), seedsSide: seeds(seedsSide), mix: DEFAULT_MIX,
  scenarios: SCENARIOS, isolations: ISOLATIONS, stresses: STRESSES, v352Proposal: V352, assumptions: ASSUMPTIONS,
}, null, 2)}\n`);
writeFileSync(join(out, 'results.json'), `${JSON.stringify(summary, null, 1)}\n`);

// ---------------------------------------------------------------- report
const pc = (v: number) => (Number.isFinite(v) ? `${v < 0 ? '−' : ''}${Math.abs(v * 100).toFixed(1).replace('.', ',')}%` : '—');
const eur = (v: number) => (Number.isFinite(v) ? `${v < 0 ? '−' : ''}€ ${Math.abs(Math.round(v)).toLocaleString('it-IT')}` : '—');
const k = (v: number) => (Number.isFinite(v) ? `${v < 0 ? '−' : ''}${Math.abs(v / 1000).toLocaleString('it-IT', { maximumFractionDigits: 0 })}k` : '—');
const L: string[] = [];
const p = (s = '') => L.push(s);
const cvName = (c: string) => balance.cultivars.find((x) => x.code === c)?.name ?? c;
p('# Gate economico v3.5.2 — backtest multi-impresa e multi-annata');
p();
p(`Catalogo attivo \`${balance.BALANCE_VERSION}\`, hash catalogo+proposta \`${catalogHash}\`; ${n} imprese × ${years} annate; ${seedsMain} semi per gli scenari principali, ${seedsSide} per isolamenti, stress e monocolture (${(elapsed / 1000).toFixed(0)} s). Rigenerare con \`pnpm sim:v352\`.`);
p();
p('Modello: `packages/simulation/src/v352gate.ts`. Il blocco **A** è il catalogo attivo; i parametri **v3.5.2** sono una proposta (`V352`) non ancora attiva nel gioco. Mondo: 1.000 imprese con la dotazione iniziale (10 ha della cultivar regionale + €250.000), sei regioni in parti uguali, mix di strategie fisso; le «sonde» sono imprese di peso nullo che coprono ogni strategia × cultivar × dimensione ai prezzi del mondo. Non è un backtest multiplayer con giocatori reali: non dichiara validato il bilanciamento (§10.4).');
p();
p('ROE = utile netto / patrimonio iniziale E0 (cassa + dotazione in natura ≈ €654.000 per la taglia S). Fra parentesi p10–p90.');
p();
p('## 0. Verifiche degli esempi della specifica');
p();
p('| Rif. | Voce | Specifica | Modello |'); p('|---|---|---|---|');
for (const c of summary.specChecks) p(`| ${c.ref} | ${c.item} | ${c.spec} | ${c.model} |`);
p();
p('## 1. Scenari A/B/C/D per strategia (imprese reali del mondo, taglia S, cultivar regionali)');
p();
p('| Strategia | Scenario | ROE 1ª annata | ROE 1ª su cassa €250k | ROE medio 20 annate | Patrimonio 5 / 10 / 20 (mediana) | ×E0 a 20 | Cassa minima p10 | Fido picco p90 | Interessi 20 annate | Annate in default | Fresco invenduto |');
p('|---|---|---|---|---|---|---|---|---|---|---|---|');
for (const s of STRATS) for (const sc of Object.keys(main)) {
  const x = by(summary.main[sc]!.world, s); if (!x) continue;
  p(`| ${STRATEGY_NAMES[s]} | ${sc} | ${pc(x.roe1[1])} (${pc(x.roe1[0])}–${pc(x.roe1[2])}) | ${pc(x.roe1OnCash[1])} | ${pc(x.roeAvg[1])} | ${k(x.equity[5][1])} / ${k(x.equity[10][1])} / ${k(x.equity[20][1])} | ${x.equityMultiple20.toFixed(1)} | ${eur(x.troughMin)} | ${eur(x.fidoPeak)} | ${eur(x.interestTot)} | ${pc(x.defaults)} | ${pc(x.lostFreshShare)} |`);
}
p();
p('## 2. Per cultivar — scenario C, sonde taglia S');
p();
const cvs = balance.cultivars.map((c) => c.code);
p(`| Strategia | ${cvs.map(cvName).join(' | ')} |`); p(`|---|${cvs.map(() => '---').join('|')}|`);
for (const s of STRATS) {
  p(`| ${STRATEGY_NAMES[s]} | ${cvs.map((cv) => { const x = by(summary.main.C!.probesS, `${s}:${cv}`); return x ? `${pc(x.roe1[1])} / ${pc(x.roeAvg[1])}` : 'n.a.'; }).join(' | ')} |`);
}
p();
p('Celle: ROE prima annata / ROE medio 20 annate (mediana sui semi). «n.a.»: la cultivar non ha mercato mensa.');
p();
p('Stesso quadro con il catalogo attivo (A):');
p();
p(`| Strategia | ${cvs.map(cvName).join(' | ')} |`); p(`|---|${cvs.map(() => '---').join('|')}|`);
for (const s of STRATS) p(`| ${STRATEGY_NAMES[s]} | ${cvs.map((cv) => { const x = by(summary.main.A!.probesS, `${s}:${cv}`); return x ? `${pc(x.roe1[1])} / ${pc(x.roeAvg[1])}` : 'n.a.'; }).join(' | ')} |`);
p();
p('## 3. Per dimensione aziendale — scenario C (S = 10 ha e €250k; M ×4; L ×15)');
p();
for (const [cv, key] of [['nocellara', 'sizeNoc'], ['coratina', 'sizeCor']] as const) {
  p(`### ${cvName(cv)}`); p();
  p('| Strategia | S: ROE 1ª / medio | M: ROE 1ª / medio | L: ROE 1ª / medio | Utile/ha mediano S / M / L | Cassa minima p10 S / M / L | Default S / M / L |'); p('|---|---|---|---|---|---|---|');
  for (const s of STRATS) {
    const cell = (sz: string) => by(summary.main.C![key], `${s}:${sz}`);
    const [a, b, c] = [cell('S'), cell('M'), cell('L')];
    if (!a) continue;
    p(`| ${STRATEGY_NAMES[s]} | ${pc(a.roe1[1])} / ${pc(a.roeAvg[1])} | ${b ? `${pc(b.roe1[1])} / ${pc(b.roeAvg[1])}` : '—'} | ${c ? `${pc(c.roe1[1])} / ${pc(c.roeAvg[1])}` : '—'} | ${eur(a.marginPerHa)} / ${eur(b?.marginPerHa ?? NaN)} / ${eur(c?.marginPerHa ?? NaN)} | ${k(a.troughMin)} / ${k(b?.troughMin ?? NaN)} / ${k(c?.troughMin ?? NaN)} | ${pc(a.defaults)} / ${pc(b?.defaults ?? NaN)} / ${pc(c?.defaults ?? NaN)} |`);
  }
  p();
}
p('## 4. Isolamento degli effetti (sonde S, ROE prima annata mediano; differenza rispetto ad A)');
p();
const isoKeys = Object.keys(summary.isolation);
const isoCells: Array<[Strategy, string]> = [['FARM', 'nocellara'], ['FARM', 'coratina'], ['FARM_MECH', 'coratina'], ['MILL', 'nocellara'], ['MILL', 'coratina'], ['MILL', 'arbequina'], ['MILL_BOTTLE', 'coratina'], ['BASES', 'nocellara'], ['PACKER', 'nocellara'], ['INTEGRATED', 'nocellara'], ['INTEGRATED', 'manzanilla'], ['BRAND', 'nocellara']];
p('Le colonne `A+…` sono confrontate con A, le colonne `C-…` con C.');
p();
p(`| Cella | A | C | ${isoKeys.join(' | ')} |`); p(`|---|---|---|${isoKeys.map(() => '---').join('|')}|`);
for (const [s, cv] of isoCells) {
  const a = by(summary.baseline3.A.probesS, `${s}:${cv}`); const cc = by(summary.baseline3.C.probesS, `${s}:${cv}`); if (!a || !cc) continue;
  p(`| ${STRATEGY_NAMES[s]} — ${cvName(cv)} | ${pc(a.roe1[1])} | ${pc(cc.roe1[1])} | ${isoKeys.map((ik) => { const b = ik.startsWith('C') ? cc : a; const x = by(summary.isolation[ik]!.probesS, `${s}:${cv}`); return x ? `${pc(x.roe1[1])} (${x.roe1[1] - b.roe1[1] >= 0 ? '+' : '−'}${Math.abs((x.roe1[1] - b.roe1[1]) * 100).toFixed(1).replace('.', ',')})` : '—'; }).join(' | ')} |`);
}
p();
for (const e of ISOLATIONS) p(`- \`${e.code}\`: ${e.label}`);
p();
p('Base delle differenze: A e C sugli stessi semi degli isolamenti.');
p();
p('## 5. Stress sullo scenario C (imprese reali, ROE prima annata / medio / annate in default)');
p();
const stKeys = Object.keys(summary.stress);
p(`| Strategia | C | ${stKeys.join(' | ')} |`); p(`|---|---|${stKeys.map(() => '---').join('|')}|`);
for (const s of STRATS) {
  const c = by(summary.baseline3.C.world, s); if (!c) continue;
  p(`| ${STRATEGY_NAMES[s]} | ${pc(c.roe1[1])} / ${pc(c.roeAvg[1])} | ${stKeys.map((sk) => { const x = by(summary.stress[sk]!.world, s); return x ? `${pc(x.roe1[1])} / ${pc(x.roeAvg[1])}${x.defaults > 0 ? ` / d ${pc(x.defaults)}` : ''}` : '—'; }).join(' | ')} |`);
}
p();
for (const e of STRESSES) p(`- \`${e.code}\`: ${e.label}`);
p();
p('## 5bis. Calibrazione della domanda finale (scenario C, solo la domanda di mensa trasformata e olio ×k; riferimenti del fresco ×10)');
p();
p('| Strategia | ' + Object.keys(summary.demandSweep).map((d) => `×${d}`).join(' | ') + ' |'); p(`|---|${Object.keys(summary.demandSweep).map(() => '---').join('|')}|`);
for (const s of STRATS) p(`| ${STRATEGY_NAMES[s]} | ${Object.values(summary.demandSweep).map((d) => { const x = by(d.world, s); return x ? `${pc(x.roe1[1])} / ${pc(x.roeAvg[1])}` : '—'; }).join(' | ')} |`);
p();
p('| Domanda ×k | Quota venduta minima mensa a1 / a10 | Fattore mercato mensa a1 / a10 | Quota venduta olio sfuso a1 / a10 |'); p('|---|---|---|---|');
for (const [d, v] of Object.entries(summary.demandSweep)) { const fams = ['dolcificata', 'schiacciate', 'sivigliana', 'denocciolate', 'condite', 'pate']; const at = (y: number) => v.market[y - 1]!; const mn = (y: number) => Math.min(...fams.map((f) => at(y).sellShare[f] ?? 1)); const mf = (y: number) => Math.min(...fams.map((f) => at(y).marketFactor[f] ?? 1)); p(`| ×${d} | ${pc(mn(1))} / ${pc(mn(10))} | ${mf(1).toFixed(2)} / ${mf(10).toFixed(2)} | ${pc(at(1).sellShare.oil_bulk ?? 1)} / ${pc(at(10).sellShare.oil_bulk ?? 1)} |`); }
p();
p('## 6. Monocolture — tutte le 1.000 imprese con la stessa strategia (scenario C)');
p();
p('| Strategia (tutti) | Nocellara: ROE 1ª / medio | Coratina: ROE 1ª / medio | Prezzo mensa Nocellara a1 | Quota venduta mensa/olio (a1) | Fattore mercato olio sfuso a1 |'); p('|---|---|---|---|---|---|');
for (const s of STRATS) {
  const m = summary.monoculture[s]!;
  const noc = by(m.worldCv, `${s}:nocellara`); const cor = by(m.worldCv, `${s}:coratina`);
  const y1 = m.market[0]!;
  const famShare = ['dolcificata', 'schiacciate', 'denocciolate'].map((f) => y1.sellShare[f]).filter((v) => v !== undefined) as number[];
  p(`| ${STRATEGY_NAMES[s]} | ${noc ? `${pc(noc.roe1[1])} / ${pc(noc.roeAvg[1])}` : '—'} | ${cor ? `${pc(cor.roe1[1])} / ${pc(cor.roeAvg[1])}` : '—'} | €${y1.freshPrice.nocellara!.table.toFixed(2)} | ${famShare.length ? pc(Math.min(...famShare)) : '—'} / ${pc(y1.sellShare.oil_bulk ?? 1)} | ${(y1.marketFactor.oil_bulk ?? 1).toFixed(2)} |`);
}
p();
p('## 7. Mercato del mondo (seme 1)');
p();
for (const sc of ['A', 'C']) {
  const ms = summary.market[sc]!;
  p(`### Scenario ${sc}`); p();
  p('| Annata | Mensa Noc €/kg | Olio Noc €/kg | Olio Coratina €/kg | Pool fresco venduto mensa / olio | NPC assegnati mensa / olio | Quote vendute (min famiglie mensa) | Fattore mercato mensa / olio sfuso |'); p('|---|---|---|---|---|---|---|---|');
  for (const y of [1, 2, 5, 10, 20]) {
    const m = ms[y - 1]; if (!m) continue;
    const fams = ['dolcificata', 'schiacciate', 'sivigliana', 'denocciolate', 'condite', 'pate'];
    const mins = Math.min(...fams.map((f) => m.sellShare[f] ?? 1)); const mf = Math.min(...fams.map((f) => m.marketFactor[f] ?? 1));
    p(`| ${y} | ${m.freshPrice.nocellara!.table.toFixed(2)} | ${m.freshPrice.nocellara!.oil.toFixed(2)} | ${m.freshPrice.coratina!.oil.toFixed(2)} | ${pc(m.poolShare.table)} / ${pc(m.poolShare.oil)} | ${pc(m.npcShare.table)} / ${pc(m.npcShare.oil)} | ${pc(mins)} | ${mf.toFixed(2)} / ${(m.marketFactor.oil_bulk ?? 1).toFixed(2)} |`);
  }
  p();
}
p('## 8. Concentrazione del patrimonio a 20 annate');
p();
p('| Scenario | Quota del 10% più ricco | Gini |'); p('|---|---|---|');
for (const sc of Object.keys(main)) { const c = summary.main[sc]!.concentration; p(`| ${sc} | ${pc(c.top10Share)} | ${c.gini.toFixed(2).replace('.', ',')} |`); }
p();
p('## 9. Ipotesi del modello');
p();
for (const [tag, text] of ASSUMPTIONS) p(`- **${tag}** — ${text}`);
p();
p('Non misurati: tempo e azioni del giocatore per giorno (servono dati d\'uso reali), shock macro di tasso, ristrutturazioni (il modello conta i saldi scaduti ma non simula il piano di rientro).');
writeFileSync(join(out, 'report.md'), `${L.join('\n')}\n`);
console.log(`ok ${(elapsed / 1000).toFixed(1)} s → ${out}`);
void TABLE_STRATEGIES;
