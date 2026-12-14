/** M12-B06 (N4): scomposizione floor GDO vs ancora storica per tutte le referenze (uso: npx tsx scripts/m12/n4-gdo.ts). */
import { writeFileSync } from 'node:fs';
import { loadBalance } from '@olive/balance/v3522';
import { crefTable } from '@olive/simulation/v3522';
const reg = loadBalance(); const com = reg.param<Record<string, number>>('packaging.commission').GDO!; const target = reg.param<number>('packaging.b2b_target_margin');
const t = crefTable(reg, { consumerAllFamilies: true });
const rows = [['referenza', 'netto', 'contenuto', 'bom', 'processo', 'base', 'ancora_formato', 'floor', 'floor_su_ancora', 'margine_implicito_ancora', 'margine_richiesto_floor', 'quota_contenuto_base']];
const stats: number[] = []; const blocked: string[] = [];
for (const x of t) {
  if ('blocked' in x) { blocked.push(`${x.key}: ${x.blocked}`); continue; }
  if (x.gdo.anchorEur === null) continue;
  const base = x.contentEur + x.bomEur + x.processEur; const implied = 1 - base / x.gdo.anchorEur; stats.push(x.gdo.floorExPrepEur / x.gdo.anchorEur);
  rows.push([x.key, String(x.netto), x.contentEur.toFixed(4), x.bomEur.toFixed(4), x.processEur.toFixed(4), base.toFixed(4), x.gdo.anchorEur.toFixed(4), x.gdo.floorExPrepEur.toFixed(4), (x.gdo.floorExPrepEur / x.gdo.anchorEur).toFixed(4), implied.toFixed(4), (com + target).toFixed(4), (x.contentEur / base).toFixed(4)]);
}
writeFileSync('docs/m12-b06/n4_gdo_floor_ancora.csv', rows.map((r) => r.map((v) => `"${v}"`).join(',')).join('\n') + '\n');
stats.sort((a, b) => a - b);
console.log(`referenze con ancora ${stats.length}; floor/ancora min ${stats[0]!.toFixed(3)} mediana ${stats[Math.floor(stats.length / 2)]!.toFixed(3)} max ${stats[stats.length - 1]!.toFixed(3)}; commissione GDO ${com}, target ${target}`);
console.log('bloccate:', blocked.length); for (const b of blocked) console.log(' ', b);
