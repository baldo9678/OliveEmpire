/**
 * DEC-012 / MIG-DISC-07 — Dotazioni iniziali per cultivar/tecnologia dal Balance (sola lettura, nessun parametro modificato).
 * Uso: `npx tsx scripts/m03/starter-imbalance.ts` → riscrive docs/M03_Squilibri_Dotazioni.md (tabella calcolata + analisi).
 */
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { loadBalance, } from '@olive/balance/v3522';
import { matureKg, plantsPerHa, potentialKg, starterGrantOptions, type Tech } from '@olive/simulation/v3522';

const reg = loadBalance();
const rows = [] as Array<{ key: string; tech: string; kind: string; age: number; plants: number; pot: number; mature: number; share: number; ref: number | null; refPerKg: number | null }>;
const seen = new Set<string>();
for (const o of starterGrantOptions(reg)) {
  const key = `${o.cultivar} ${o.tech}`;
  if (seen.has(key)) continue; seen.add(key);
  const pot = potentialKg(reg, { cultivar: o.cultivar, tech: o.tech as Tech, ha: o.ha, age: o.initialAge }).toNumber();
  const mature = matureKg(reg, { cultivar: o.cultivar, tech: o.tech as Tech, ha: o.ha }).toNumber();
  const ref = o.referenceValueEur === null ? null : Number(o.referenceValueEur);
  rows.push({ key, tech: o.tech, kind: o.kind, age: o.initialAge, plants: Math.round(o.ha * plantsPerHa(reg, o.tech as Tech)), pot, mature, share: pot / mature, ref, refPerKg: ref === null || pot === 0 ? null : ref / pot });
}
const n0 = (x: number) => Math.round(x).toLocaleString('it-IT');
const pct = (x: number) => `${(x * 100).toFixed(1)}%`;
rows.sort((a, b) => a.tech.localeCompare(b.tech) || b.pot - a.pot);
const byTech = (t: string) => rows.filter((r) => r.tech === t);
const range = (t: string) => { const p = byTech(t).map((r) => r.pot); return `${n0(Math.min(...p))}–${n0(Math.max(...p))} kg`; };
const maxAll = rows.reduce((a, b) => (b.pot > a.pot ? b : a));
const minAll = rows.reduce((a, b) => (b.pot < a.pot ? b : a));
const lines = [
  '# M03 — Squilibri tra le dotazioni iniziali (DEC-012, MIG-DISC-07)',
  '',
  `Generato da \`scripts/m03/starter-imbalance.ts\` sul Balance ${reg.version}. Sola lettura: nessun parametro approvato è stato modificato. Il potenziale è teorico (\`potential_kg\` del Master §3), non una previsione di raccolto (P0-01 aperto).`,
  '',
  '| Combinazione | Tipo | Età | Piante | Potenziale kg | % del potenziale maturo | Valore di riferimento € | € per kg potenziale |',
  '|---|---|---:|---:|---:|---:|---:|---:|',
  ...rows.map((r) => `| ${r.key} | ${r.kind === 'catalog_sku' ? 'SKU catalogo' : 'concessione dal registro'} | ${r.age} | ${n0(r.plants)} | ${n0(r.pot)} | ${pct(r.share)} | ${r.ref === null ? 'n.d.' : n0(r.ref)} | ${r.refPerKg === null ? 'n.d.' : r.refPerKg.toFixed(2)} |`),
  '',
  '## Lettura',
  `- Potenziale per tecnologia: T ${range('T')}; I ${range('I')}; S ${range('S')}. Massimo ${maxAll.key} (${n0(maxAll.pot)} kg), minimo ${minAll.key} (${n0(minAll.pot)} kg): rapporto ${(maxAll.pot / minAll.pot).toFixed(1)}×.`,
  `- Maturità all'età di partenza: T a 15 anni ${pct(Math.min(...byTech('T').map((r) => r.share)))}; I a 5 anni ${pct(Math.min(...byTech('I').map((r) => r.share)))}–${pct(Math.max(...byTech('I').map((r) => r.share)))} (cresce nelle annate successive); S a 5 anni ${pct(Math.min(...byTech('S').map((r) => r.share)))}: la curva di età di S è già a regime a 5 anni.`,
  `- **Squilibrio principale**: le due concessioni S hanno un potenziale di ${n0(Math.min(...byTech('S').map((r) => r.pot)))}–${n0(Math.max(...byTech('S').map((r) => r.pot)))} kg, circa ${(Math.min(...byTech('S').map((r) => r.pot)) / Math.max(...byTech('T').map((r) => r.pot))).toFixed(1)}–${(Math.max(...byTech('S').map((r) => r.pot)) / Math.min(...byTech('T').map((r) => r.pot))).toFixed(1)}× quello delle dotazioni T e ${(Math.min(...byTech('S').map((r) => r.pot)) / Math.max(...byTech('I').map((r) => r.pot))).toFixed(1)}–${(Math.max(...byTech('S').map((r) => r.pot)) / Math.min(...byTech('I').map((r) => r.pot))).toFixed(1)}× quello delle I, a parità di 10 ha e di liquidità. Il confronto è teorico (costi di coltivazione, densità ${n0(byTech('S')[0]!.plants / 10)} piante/ha contro ${n0(byTech('T')[0]!.plants / 10)} per T, meccanizzazione e clima non sono modellati qui), ma da solo suggerisce un vantaggio iniziale netto per S.`,
  `- Tra le T il divario è contenuto (${range('T')}) e dipende dalla resa della cultivar; tra le I il potenziale varia con la cultivar (${range('I')}). Il valore di riferimento in € è quasi uniforme tra SKU T (265–290 mila €) e I (210–215 mila €): le T "costano" di più ma rendono meno kg di S.`,
  '- Le concessioni dal registro (Arbequina S, Koroneiki S) non hanno SKU di riferimento: valore di riferimento e prezzo per kg non sono calcolabili; il valore contabile resta 0 per tutte le concessioni (DEC-024 proposta).',
  '- Liquidità iniziale invariata (250.000 €) per tutti: la differenza di dotazione è tutta nel capitale agronomico, non nella cassa.',
  '',
  '_Nessuna correzione proposta in questo documento: eventuali riequilibri (età, superficie, valore) restano decisioni del proprietario._',
  '',
];
writeFileSync(resolve('docs/M03_Squilibri_Dotazioni.md'), lines.join('\n'));
console.log(lines.join('\n'));
