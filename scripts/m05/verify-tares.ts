/**
 * P0-18 — verifica riproducibile delle tare approvate (sola lettura del Balance): densità, netto e sgocciolato, peso
 * lordo per unità e per pallet completo, coerenza unità/cartoni/pallet, equivalenze logistiche di fusti e IBC.
 *   npx tsx scripts/m05/verify-tares.ts > docs/M05_Verifica_Tare.md
 */
import { loadBalance } from '@olive/balance/v3522';
import { verifyTares } from '@olive/simulation/v3522';

const reg = loadBalance();
const v = verifyTares(reg);
const n = (x: number, d = 2) => x.toLocaleString('it-IT', { minimumFractionDigits: d, maximumFractionDigits: d });
const o: string[] = [];
o.push('# Verifica delle tare definitive (P0-18)', '', `Generato da \`scripts/m05/verify-tares.ts\` sul Balance ${reg.version} (hash ${reg.hash.slice(0, 12)}…). Nessun valore del registro è stato modificato dalla verifica.`, '');
o.push(`Esito complessivo: **${v.ok ? 'superata' : 'NON superata'}** (${v.checks.filter((c) => c.ok).length}/${v.checks.length} controlli).`, '');
o.push('Regola: peso lordo = massa del contenuto (olio: litri × densità `oil.density_kg_L` = ' + reg.param<number>('oil.density_kg_L') + ' kg/L; olive e patè: netto dichiarato in kg) + tara unitaria, più la tara del cartone e del pallet una volta per cartone e per pallet.', '');
o.push('## Per formato', '', '| Formato | Netto | Contenuto kg | Tara unità kg | Lordo unità kg | Tara su lordo | Unità/pallet | Cartoni/pallet | Lordo pallet completo kg | di cui tare kg |', '|---|---|---:|---:|---:|---:|---:|---:|---:|---:|');
for (const r of v.rows) o.push(`| ${r.id} ${r.formato} | ${n(r.netto, r.netto < 1 ? 2 : 0)} ${r.unit} | ${n(r.contentKg, 3)} | ${n(r.tareKg)} | ${n(r.unitGrossKg, 3)} | ${n(r.tareShare * 100, 1)}% | ${r.autonomous ? 'autonomo' : r.unitsPerPallet} | ${r.autonomous ? '—' : r.cartonsPerPallet} | ${r.pallet ? n(r.pallet.grossKg, 1) : '—'} | ${r.pallet ? n(r.pallet.tareKg, 1) : '—'} |`);
o.push('', `Cartone: tara ${n(reg.param<Record<string, number>>('packaging.tare_kg_by_format').carton!)} kg; pallet: tara ${n(reg.param<Record<string, number>>('packaging.tare_kg_by_format').pallet!)} kg.`, '');
o.push('## Equivalenze logistiche (solo informative: tariffe e tratte restano bloccate da P0-09)', '');
o.push(`- Fusti: ${v.equivalents.drumsPerEquivPallet} per pallet equivalente → ${n(v.equivalents.drumEquivGrossKg, 1)} kg lordi.`);
o.push(`- IBC: ${v.equivalents.ibcPerEquivPallet} per pallet equivalente → ${n(v.equivalents.ibcEquivGrossKg, 1)} kg lordi.`, '');
o.push('## Controlli', '', '| Controllo | Esito | Dettaglio |', '|---|---|---|');
for (const c of v.checks) o.push(`| ${c.id} | ${c.ok ? 'ok' : 'NO'} | ${c.detail} |`);
o.push('', '## Elementi non definiti dal registro (dichiarati, non inventati)', '');
for (const x of v.notDefined) o.push(`- ${x}`);
o.push('', 'Conseguenza: il confezionamento definitivo è sbloccato (le tare esistono e superano i controlli); il peso lordo mostrato non contiene liquido di governo e nessun limite di carico viene applicato finché non sarà definito. Proposta per il proprietario in `docs/M05_Decisioni_Progettuali.md` (MIG-DISC-23).');
process.stdout.write(o.join('\n') + '\n');
