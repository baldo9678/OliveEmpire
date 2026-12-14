/** M12-B06 (N2): sensibilità della qualità e del margine del semilavorato al tempo d'attesa e alla conservazione (uso: npx tsx scripts/m12/n2-sensibilita.ts). */
import { writeFileSync, mkdirSync } from 'node:fs';
import { loadBalance } from '@olive/balance/v3522';
import { alphaPbase, freshQualityMultiplier, methodCfg, tableSemiPrice } from '@olive/simulation/v3522';
const reg = loadBalance(); const k = reg.param<number>('agriculture.harvest.fresh_decay_real_h'); const S = reg.param<number>('clock.season_real_h');
const fresh = alphaPbase(reg, 'fresh_table', 'Nocellara', 85)!.toNumber();
const rows: string[][] = [['metodo', 'q_ingresso', 'attesa_h', 'conservazione_h', 'q_vendita', 'fattore', 'p_ref_eur_kg', 'ricavo_eur_kg', 'costo_eur_kg', 'margine_eur_kg', 'margine_pct']];
for (const m of ['DO', 'SV', 'GR', 'SS']) {
  const tp = tableSemiPrice(reg, 'Nocellara', m, 'intere'); if (!tp) continue; const c = methodCfg(reg, m);
  const cost = (fresh + c.process_eur_kg) / c.yield;
  for (const q0 of [85, 97, 87]) for (const w of [0, 1, 2, 4, 8, 12, 24, 36, 48]) for (const h of [0, 84, 168]) {
    const q = q0 * Math.exp(-k * w) * Math.pow(c.retention_ordinary, h / S); const f = freshQualityMultiplier(reg, q); const rev = tp.pRefEurKg.toNumber() * f;
    rows.push([m, String(q0), String(w), String(h), q.toFixed(2), f.toFixed(4), tp.pRefEurKg.toFixed(4), rev.toFixed(4), cost.toFixed(4), (rev - cost).toFixed(4), ((rev - cost) / rev * 100).toFixed(1)]);
  }
}
mkdirSync('docs/m12-b06', { recursive: true });
writeFileSync('docs/m12-b06/n2_sensibilita.csv', rows.map((r) => r.join(',')).join('\n') + '\n');
const be = (m: string) => { const tp = tableSemiPrice(reg, 'Nocellara', m, 'intere')!; const c = methodCfg(reg, m); const cost = (fresh + c.process_eur_kg) / c.yield; for (let w = 0; w <= 200; w += 0.5) { if (tp.pRefEurKg.toNumber() * freshQualityMultiplier(reg, 85 * Math.exp(-k * w)) < cost) return w; } return null; };
console.log(`fresco ${fresh.toFixed(4)} €/kg; attesa di pareggio (Q85, vendita immediata):`, ['DO', 'SV', 'GR', 'SS'].map((m) => `${m} ${be(m)} h`).join(', '));
