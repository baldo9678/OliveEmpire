/** M12-B06 (N6): qualità consegnata dello sfuso NPC per cultivar, premio di qualità e premio di curva (uso: npx tsx scripts/m12/n6-sfuso.ts). */
import { writeFileSync } from 'node:fs';
import { loadBalance } from '@olive/balance/v3522';
import { bulkOilPrice, generateOilLot, npcSupplyTotal, oilQuality } from '@olive/simulation/v3522';
const reg = loadBalance();
const cultivars = Object.keys(reg.param<Record<string, unknown>>('oil.profile'));
const rows = [['cultivar', 'q_media', 'q_min', 'q_max', 'classe', 'prezzo_q90_eur_l', 'fattore_q_medio', 'pbase_medio_eur_l', 'premio_qualita_pct', 'media_curva_5000_su_50000', 'premio_curva_pct']];
for (const c of cultivars) {
  const qs: number[] = []; let cls = '';
  for (let n = 0; n < 40; n++) { const a = generateOilLot(reg, { lotKey: `n6:${c}:${n}`, cultivar: c, health: 1, freshDecayPerH: reg.param<number>('agriculture.harvest.fresh_decay_real_h'), damageMultiplier: 1, waitingH: 0, millCondition: 1, maturity: 'optimal' }); const q = oilQuality(reg, a); qs.push(q.q); cls = q.cls; }
  const qm = qs.reduce((a, b) => a + b, 0) / qs.length; const ref = bulkOilPrice(reg, c, 90); const at = bulkOilPrice(reg, c, qm); if (!ref || !at) continue;
  const p = at.pBaseEurL; const curve = npcSupplyTotal(reg, 'bulk_oil', p, 50000, 50000, 5000).div(5000);
  rows.push([c, qm.toFixed(2), Math.min(...qs).toFixed(2), Math.max(...qs).toFixed(2), cls, ref.pBaseEurL.toFixed(4), at.qualityFactor.toFixed(4), p.toFixed(4), ((at.qualityFactor - 1) * 100).toFixed(1), curve.toFixed(4), (curve.div(p).toNumber() * 100 - 100).toFixed(1)]);
}
writeFileSync('docs/m12-b06/n6_sfuso_qualita.csv', rows.map((r) => r.join(',')).join('\n') + '\n');
console.log(rows.map((r) => r.join('\t')).join('\n'));
