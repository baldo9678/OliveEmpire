/** M12-B03: tabella di C_ref per tutte le referenze del registro → docs/M12_B03_Cref.csv (uso: npx tsx scripts/m12/cref-table.ts). */
import { writeFileSync } from 'node:fs';
import { loadBalance } from '@olive/balance/v3522';
import { crefTable } from '@olive/simulation/v3522';
const t = crefTable(loadBalance(), { consumerAllFamilies: true });
const head = ['referenza', 'contenuto', 'bom', 'processo', 'cref_diretta', 'cref_ecommerce', 'gdo_ancora', 'gdo_floor_senza_prep', 'gdo_riferimento', 'distributore', 'distr_speciale', 'private_label', 'pl_speciale', 'consumo_diretta_DEC251', 'consumo_ecommerce_DEC251', 'bloccata'];
const rows = t.map((x) => ('blocked' in x) ? [x.key, '', '', '', '', '', '', '', '', '', '', '', '', '', '', x.blocked]
  : [x.key, x.contentEur, x.bomEur, x.processEur, x.cref.diretta, x.cref.ecommerce, x.gdo.anchorEur ?? '', x.gdo.floorExPrepEur, x.gdo.referenceEur ?? '', x.distributore?.priceEur ?? '', x.distributore?.special ?? '', x.privateLabel?.priceEur ?? '', x.privateLabel?.special ?? '', x.consumer.diretta ?? '', x.consumer.ecommerce ?? '', x.consumer.diretta === null ? x.consumer.basis : '']);
writeFileSync((process.argv[2] ?? 'docs/M12_B05B_Cref.csv'), [head, ...rows].map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(',')).join('\n') + '\n');
const ok = t.filter((x) => !('blocked' in x)) as Array<{ gdo: { anchorEur: number | null; floorExPrepEur: number }; consumer: { diretta: number | null } }>;
console.log(`referenze ${t.length}, calcolabili ${ok.length}, GDO = floor (floor > ancora) in ${ok.filter((x) => x.gdo.anchorEur !== null && x.gdo.floorExPrepEur > x.gdo.anchorEur).length}, prezzo al consumo definito ${ok.filter((x) => x.consumer.diretta !== null).length}`);
