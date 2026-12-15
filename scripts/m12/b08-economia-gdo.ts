/**
 * M12-B08 — collaudo economico dei contratti GDO e private label (N9/N10, Balance 3.5.22.15). Nessun parametro nuovo.
 * Per ogni referenza ammessa al canale e per ogni taglia di cliente (fabbisogno da `commercial.client_needs`):
 * volume per consegna in pallet completi, 4 consegne/annata, prezzo fisso = f × GDO_ref (PL ≤ 0,99 × GDO_ref),
 * costo unitario = C_ref (contenuto + imballi + lavorazione), commissione del canale; scenari di esecuzione:
 *   S0 tutte puntuali · S1 una consegna con ritardo > 24 h (5%) · S2 una consegna fallita (10%, merce non consegnata)
 *   S3 due fallite → risoluzione (consegne 3–4 perse) · S4 recesso dopo la prima consegna (gdo_withdrawal_penalty sul residuo).
 * Uso: npx tsx scripts/m12/b08-economia-gdo.ts → docs/m12-b08/economia_gdo_pl.csv
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { loadBalance } from '@olive/balance/v3522';
import { crefTable, packFormat } from '@olive/simulation/v3522';
const reg = loadBalance(); const com = reg.param<Record<string, number>>('packaging.commission'); const cap = reg.param<number>('packaging.b2b_price_cap_gdo');
const late = Math.max(...reg.param<Array<{ fraction: number }>>('commercial.b2b_penalty').map((x) => x.fraction));
const fail = reg.param<number>('commercial.b2b_failure_penalty'); const wd = reg.param<number>('commercial.gdo_withdrawal_penalty');
const needs = reg.param<Array<{ type: string; oil_L: number[]; table_kg: number[] }>>('commercial.client_needs');
const allowed = reg.param<Record<string, string[]>>('packaging.allowed_channels_by_reference');
const rows = [['canale', 'referenza', 'taglia', 'prezzo_su_GDO_ref', 'confezioni_per_consegna', 'pallet', 'margine_unitario', 'S0', 'S1_ritardo', 'S2_un_fallimento', 'S3_risoluzione', 'S4_recesso']];
const stats: Record<string, { n: number; loss: Record<string, number> }> = {};
for (const x of crefTable(reg, { consumerAllFamilies: true })) {
  if ('blocked' in x || x.gdo.referenceEur === null) continue;
  const f = packFormat(reg, x.key.split('|')[4]!)!; const line = x.key.split('|')[3]!;
  for (const [ch, chKey, typeName] of [['GDO', 'GDO', 'GDO'], ['private_label', 'private_label', 'Private label']] as const) {
    if (!(allowed[x.key] ?? []).includes(ch)) continue;
    const n = needs.find((y) => y.type === typeName); if (!n) continue;
    const c = x.contentEur + x.bomEur + x.processEur; const k = com[chKey]!;
    for (const [si, size] of ['small', 'medium', 'large'].entries()) {
      const annual = line === 'IM' ? n.oil_L[si]! : n.table_kg[si]!;
      const units = f.unita_pallet > 0 ? Math.floor(annual / 4 / f.netto / f.unita_pallet + 1e-9) * f.unita_pallet : 0; if (units <= 0) continue;
      for (const pf of [1, 0.95, 0.9]) {
        const p = x.gdo.referenceEur * pf * (ch === 'private_label' ? cap : 1); const m = p * (1 - k) - c; const v = p * units;
        const s0 = 4 * units * m; const s1 = s0 - late * v; const s2 = 3 * units * m - fail * v; const s3 = 1 * units * m - 2 * fail * v; const s4 = units * m - wd * 3 * v;
        const key = `${ch} ${pf}`; stats[key] ??= { n: 0, loss: { S0: 0, S1: 0, S2: 0, S3: 0, S4: 0 } }; stats[key].n++;
        for (const [nm, val] of [['S0', s0], ['S1', s1], ['S2', s2], ['S3', s3], ['S4', s4]] as const) if (val < 0) stats[key].loss[nm]!++;
        rows.push([ch, x.key, size, pf.toFixed(2), String(units), String(units / f.unita_pallet), m.toFixed(4), s0.toFixed(2), s1.toFixed(2), s2.toFixed(2), s3.toFixed(2), s4.toFixed(2)]);
      }
    }
  }
}
mkdirSync('docs/m12-b08', { recursive: true });
writeFileSync('docs/m12-b08/economia_gdo_pl.csv', rows.map((r) => r.map((v) => `"${v}"`).join(',')).join('\n') + '\n');
console.log(`righe ${rows.length - 1}; penali: ritardo ${late}, fallimento ${fail}, recesso ${wd}`);
for (const [kk, s] of Object.entries(stats)) console.log(kk.padEnd(20), 'contratti', s.n, 'in perdita', JSON.stringify(s.loss));
