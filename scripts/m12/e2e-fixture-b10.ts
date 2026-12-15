/**
 * FIXTURE DI TEST per la verifica browser M12-B10 — solo database locale isolato della sandbox (nome che termina in `_sandbox`).
 * Ogni fixture sostituisce un prerequisito ACCESSIBILE al giocatore ma lungo da ottenere nel browser, ed è dichiarata nel report:
 *   level    EMAIL N                  — livello giocatore N (si ottiene con l'XP; serve per più sedi)
 *   oil      EMAIL SITE_ID LITRI ISO  — olio sfuso nel primo serbatoio inox della sede (equivale all'uscita del frantoio)
 *   packaged EMAIL SITE_ID PEZZI ISO  — confezioni PK07 Nocellara nel magazzino della sede (equivale a un acquisto P2P o a un confezionamento)
 * Uso: DATABASE_URL=postgres://…_sandbox npx tsx scripts/m12/e2e-fixture-b10.ts MODE ARGS…
 */
import { createPool, describeDatabaseUrl, one, postEntry, requireEnv, v3522, withTx } from '@olive/database';

const ANALYSIS = { phenols: 300, oleic: 72, linoleic: 9, palmitic: 13, fruity: 6, bitter: 3, pungent: 3, acidity: 0.2, pv: 6, k232: 1.8, k270: 0.12, deltaK: 0.003, defects: 0, retentionPhenols: 0.9, retentionAroma: 0.9, harmony: 0.9, oxidation: 0.1 };
const TIN = 'Nocellara|IM|olio GDO|IM|PK07';

async function main() {
  const url = requireEnv('DATABASE_URL'); const info = describeDatabaseUrl(url);
  if (!info.local || !/_sandbox$/.test(info.database)) throw new Error(`Rifiutato: ${info.host}/${info.database} non è un database locale di sandbox`);
  const [mode, email, a1, a2, a3] = process.argv.slice(2);
  const pool = createPool(url, 2);
  const c = await one<{ company_id: string; world_id: string }>(pool, `SELECT m.company_id, co.world_id FROM users u JOIN company_members m ON m.user_id = u.id JOIN companies co ON co.id = m.company_id WHERE u.email = lower($1)`, [email]);
  if (mode === 'level') {
    await pool.query('UPDATE companies SET player_level = $2 WHERE id = $1', [c.company_id, Number(a1)]);
  } else if (mode === 'oil') {
    const at = new Date(a3!);
    const loc = await one<{ id: string }>(pool, `SELECT st.id FROM storage_locations st JOIN ind_assets a ON a.id = st.asset_ref WHERE a.site_id = $1 AND st.type = 'inox_tank' ORDER BY st.name LIMIT 1`, [a1]);
    const l = Number(a2);
    await withTx(pool, (tx) => v3522.insertOilLotForTest(tx, { worldId: c.world_id, companyId: c.company_id, locationId: loc.id, cultivar: 'Nocellara', liters: l, bookValueEur: (l * 3).toFixed(2), analysis: ANALYSIS, at }));
  } else if (mode === 'packaged') {
    const at = new Date(a3!); const units = Number(a2);
    await withTx(pool, async (tx) => {
      const loc = await v3522.siteWarehouseLocation(tx, a1!); const L = units * 5; const v = (L * 9).toFixed(2);
      const id = (await one<{ id: string }>(tx, `INSERT INTO inventory_lots(world_id, company_id, location_id, product_code, category_code, unit, quantity, book_value, quality_score, last_quality_at, decay_per_hour, produced_at, cultivar_code, harvest_season, attributes)
        VALUES ($1,$2,$3,'OIL','EVO','l',$4,$5,90,$6,0,$6,'Nocellara',1,$7) RETURNING id`, [c.world_id, c.company_id, loc, L, v, at, JSON.stringify({ reference: TIN, formatId: 'PK07', netPerUnit: 5, units, cls: 'EVO', pack: true })])).id;
      await tx.query(`INSERT INTO stock_movements(world_id, company_id, event_id, lot_id, movement_type, quantity, value, quality_at, created_at) VALUES ($1,$2,$3,$4,'produce',$5,$6,90,$7)`, [c.world_id, c.company_id, `e2e-b10:lot:${id}`, id, L, v, at]);
      await postEntry(tx, { companyId: c.company_id, eventId: `e2e-b10:${id}`, postingKey: 'fixture', effectiveAt: at, description: 'FIXTURE E2E: confezioni equivalenti a un acquisto P2P', lines: [{ accountCode: '1200', debit: v }, { accountCode: '3000', credit: v }] });
    });
  } else throw new Error(`Modalità sconosciuta: ${mode}`);
  console.log('ok', mode);
  await pool.end();
}
main().catch((e) => { console.error(e); process.exit(1); });
