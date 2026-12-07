/**
 * P0-21 — PROPOSTA NON ATTIVA: simulazione di sei profili aziendali con le normalizzazioni proposte
 * (`proposedRating`, `punctualityScore`, `serviceCapacityScore`, `equityScore`). Pesi e soglie dal Balance vigente.
 * Uso: npx tsx scripts/m08/rating-profiles.ts  → tabella markdown su stdout.
 */
import { loadBalance } from '@olive/balance/v3522';
import { equityScore, proposedRating, punctualityScore, serviceCapacityScore, type Obligation } from '@olive/simulation/v3522';

const reg = loadBalance(); const G = reg.param<number>('finance.grace_h'); const H = 3_600_000; const T = 1000 * H;
const onTime = (n: number, amount: number): Obligation[] => Array.from({ length: n }, (_, i) => ({ amount, dueAt: i * H, paidAt: i * H }));
const late = (n: number, amount: number, hours: number): Obligation[] => Array.from({ length: n }, (_, i) => ({ amount, dueAt: i * H, paidAt: i * H + hours * H }));
const unpaid = (amount: number, dueAt: number): Obligation => ({ amount, dueAt, paidAt: null });
export const PROFILES = [
  { name: '1. Startup senza debiti, nessuna annata chiusa', closed: 0, obl: [] as Obligation[], cfo: null as number | null, ds: 0, eq: 250000, assets: 250000, prev: null as string | null, severe: false },
  { name: '2. Agricola sana con mutuo', closed: 3, obl: onTime(3, 15000), cfo: 40000, ds: 15000, eq: 300000, assets: 400000, prev: 'BBB', severe: false },
  { name: '3. Industriale a leva elevata', closed: 4, obl: onTime(4, 25000), cfo: 30000, ds: 25000, eq: 120000, assets: 600000, prev: 'BBB', severe: false },
  { name: '4. Commerciale: 200 piccoli pagamenti (10 in ritardo di 12 h) e 5 grandi in tempo', closed: 2, obl: [...onTime(190, 100), ...late(10, 100, 12), ...onTime(5, 10000)], cfo: 20000, ds: 0, eq: 90000, assets: 200000, prev: 'BBB', severe: false },
  { name: '5. Azienda in perdita, pagamenti regolari', closed: 2, obl: onTime(2, 10000), cfo: -5000, ds: 10000, eq: 60000, assets: 400000, prev: 'BBB', severe: false },
  { name: '6. Azienda insolvente (rata oltre la grace, PN negativo)', closed: 3, obl: [...onTime(1, 5000), unpaid(20000, T - 200 * H)], cfo: 2000, ds: 20000, eq: -15000, assets: 300000, prev: 'BB', severe: true },
];
export function simulate() {
  return PROFILES.map((p) => {
    const P = punctualityScore(p.obl, T, G); const S = serviceCapacityScore(p.cfo, p.ds); const E = equityScore(p.eq, p.assets);
    const r = proposedRating(reg, { closedAnnate: p.closed, punctuality: P.score, serviceCapacity: S.score, equity: E.score, previousClass: p.prev, severeInsolvency: p.severe, negativeEquity: p.eq < 0 });
    const lateCount = p.obl.filter((o) => o.paidAt === null || o.paidAt > o.dueAt).length;
    return { name: p.name, P: P.score, S: S.score, dscr: S.dscr, E: E.score, ratio: E.ratio, score: r.score, raw: r.rawClass, cls: r.cls, reason: r.reason, countBased: Math.max(0, 100 - 25 * lateCount) };
  });
}
const f = (x: number | null, d = 1) => (x === null ? 'n.d.' : x.toLocaleString('it-IT', { minimumFractionDigits: d, maximumFractionDigits: d }));
if (process.argv[1]?.endsWith('rating-profiles.ts')) {
  console.log('| Profilo | Puntualità | DSCR | Capacità | PN/attivo | Patrimonio | Punteggio | Classe grezza | Classe assegnata | Motivo |');
  console.log('|---|---:|---:|---:|---:|---:|---:|---|---|---|');
  for (const r of simulate()) console.log(`| ${r.name} | ${f(r.P, 2)} | ${f(r.dscr, 2)} | ${f(r.S, 2)} | ${f(r.ratio, 2)} | ${f(r.E, 2)} | ${f(r.score, 2)} | ${r.raw} | ${r.cls} | ${r.reason} |`);
}
