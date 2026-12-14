/**
 * M12-B07-B — economia dei modelli commerciali per referenza: margine unitario per canale ai prezzi di riferimento normati
 * (C_ref = contenuto + imballi + lavorazione; nessun parametro nuovo). Uso: npx tsx scripts/m12/b07b-economia.ts
 * Canali: GDO a GDO_ref (commissione 1,5%), PL a 0,99 × GDO_ref (3%), e-commerce al riferimento × WTP 0,95 (1,8% + 2,5 €/ordine
 * con paniere da AOV 65 € — social — o 85 € — search), vendita diretta al riferimento al consumo.
 */
import { writeFileSync, mkdirSync } from 'node:fs';
import { loadBalance } from '@olive/balance/v3522';
import { crefTable } from '@olive/simulation/v3522';
const reg = loadBalance(); const com = reg.param<Record<string, number>>('packaging.commission'); const cap = reg.param<number>('packaging.b2b_price_cap_gdo');
const wtpE = reg.param<Record<string, number>>('commercial.channel_WTP' as never)?.ecommerce ?? 0.95;
const rows = [['referenza', 'netto', 'C_ref', 'GDO_ref', 'margine_GDO', 'margine_PL', 'prezzo_ecom', 'margine_ecom_AOV65', 'margine_ecom_AOV85', 'prezzo_diretta', 'margine_diretta']];
const loss: Record<string, number> = { GDO: 0, PL: 0, ecom65: 0, ecom85: 0, diretta: 0 }; let n = 0;
for (const x of crefTable(reg, { consumerAllFamilies: true })) {
  if ('blocked' in x) continue; n++;
  const c = x.contentEur + x.bomEur + x.processEur; const g = x.gdo.referenceEur;
  const mG = g === null ? null : g * (1 - com.GDO!) - c; const mP = g === null ? null : g * cap * (1 - com.private_label!) - c;
  const pe = x.consumer.ecommerce === null ? null : x.consumer.ecommerce * wtpE;
  const me = (aov: number) => { if (pe === null) return null; const units = Math.max(1, Math.round(aov / pe)); return pe * (1 - com.ecommerce!) - c - 2.5 / units; };
  const pd = x.consumer.diretta; const md = pd === null ? null : pd - c;
  for (const [k, v] of [['GDO', mG], ['PL', mP], ['ecom65', me(65)], ['ecom85', me(85)], ['diretta', md]] as const) if (v !== null && v < 0) loss[k]!++;
  const f = (v: number | null) => (v === null ? '' : v.toFixed(4));
  rows.push([x.key, String(x.netto), c.toFixed(4), f(g), f(mG), f(mP), f(pe), f(me(65)), f(me(85)), f(pd), f(md)]);
}
mkdirSync('docs/m12-b07b', { recursive: true });
writeFileSync('docs/m12-b07b/economia_canali.csv', rows.map((r) => r.map((v) => `"${v}"`).join(',')).join('\n') + '\n');
console.log(`referenze calcolabili ${n}; referenze in perdita per canale:`, JSON.stringify(loss));
