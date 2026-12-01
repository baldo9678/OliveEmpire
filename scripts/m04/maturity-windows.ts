/**
 * MIG-DISC-22 — analisi riproducibile (sola lettura del Balance): per ogni cultivar finestra di raccolta, classi di
 * maturazione ottenibili con la regola attuale (DEC-046: `agriculture.phenology.mature_h` non traslata), metodi mensa
 * compatibili e prodotti oggi impossibili. Variante A: soglie traslate con l'offset di raccolta della cultivar.
 *   npx tsx scripts/m04/maturity-windows.ts > docs/M04_Finestre_Maturazione.generated.md
 */
import { loadBalance } from '@olive/balance/v3522';
import { cultivarHarvestWindows, cultivarOffsets } from '@olive/simulation/v3522';

const reg = loadBalance();
const [ma, mb] = reg.param<[number, number]>('agriculture.phenology.mature_h');
const compat = reg.param<Record<string, string[]>>('mensa.compatibility');
const mm = reg.param<Record<string, string[]>>('mensa.method_maturity');
const mono = reg.param<string[]>('oil.mono_cultivars');
const tableCls = (w: [number, number], a: number, b: number) => [w[0] < a ? 'green' : null, w[0] <= b && w[1] >= a ? 'turning' : null, w[1] > b ? 'black' : null].filter(Boolean) as string[];
const oilCls = (w: [number, number], a: number, b: number) => [w[0] < a ? 'early' : null, w[0] <= b && w[1] >= a ? 'optimal' : null, w[1] > b ? 'late' : null].filter(Boolean) as string[];
const out: string[] = [];
out.push(`Balance ${reg.version}; mature_h [${ma}, ${mb}]; method_maturity ${JSON.stringify(mm)}`, '');
out.push('| Cultivar | Finestra mensa (h) | Classi mensa (attuale) | Finestra olio (h) | Classi olio (attuale) | Metodi compatibili | Impossibili oggi | Variante A (soglie traslate): classi mensa / olio |');
out.push('|---|---|---|---|---|---|---|---|');
for (const c of Object.keys(reg.param<Record<string, unknown>>('cultivars'))) {
  const w = cultivarHarvestWindows(reg, c); const off = cultivarOffsets(reg, c).harvestH;
  const tc = w.table ? tableCls(w.table, ma, mb) : []; const oc = oilCls(w.oil, ma, mb);
  const tcA = w.table ? tableCls(w.table, ma + off, mb + off) : []; const ocA = oilCls(w.oil, ma + off, mb + off);
  const methods = compat[c] ?? [];
  const impossible: string[] = [];
  for (const m of methods) { const ok = mm[m]!.filter((x) => tc.includes(x)); const ko = mm[m]!.filter((x) => !tc.includes(x)); if (!ok.length) impossible.push(`${m} (tutto: richiede ${mm[m]!.join('/')})`); else if (ko.length) impossible.push(`${m} su ${ko.join('/')}`); }
  if (!oc.includes('early')) impossible.push('olio precoce');
  if (!oc.includes('late')) impossible.push('olio tardivo');
  out.push(`| ${c} | ${w.table ? w.table.join('–') : '—'} | ${tc.join(', ') || '—'} | ${w.oil.join('–')} | ${oc.join(', ')} | ${methods.join(', ') || (mono.includes(c) ? 'solo olio (mono)' : 'solo olio (blend)')} | ${impossible.join('; ') || '—'} | ${tcA.join(', ') || '—'} / ${ocA.join(', ')} |`);
}
console.log(out.join('\n'));
