/**
 * M04-S04/S06 — FIXTURE DI SVILUPPO per l'e2e in browser (mai produzione, mai Neon): su database LOCALE *_dev
 * prepara lo stato della filiera per l'azienda indicata, retrodatando gli eventi entro l'annata corrente perché il
 * mondo di sviluppo usa l'orologio reale. Tutto è marcato `fixture`:
 *   capital  — apporto di capitale di prova (conto 3000) per acquistare FR1 e un secondo inox;
 *   olives   — lotti freschi di prova (Nocellara: grandi verdi, medie invaiate, olio) conferiti in coda a T−30 h,
 *              campagna DO sulle grandi a T−24 h, eventi drenati fino ad ora (lavori e campagna completati).
 *   eol      — (M04-S07/S08) storia d'uso pregressa: crivellatrice al 99,99% della vita strutturale, poi 2.000 kg di olive
 *              medie e 1.500 kg da olio conferiti a T−30 h: il lavoro CR si divide, la macchina va a fine vita.
 *   DATABASE_URL=postgres://postgres@localhost:55432/olive_m04c_dev npx tsx scripts/m04/e2e-fixture-pipeline.ts capital|olives|eol EMAIL
 */
import { createPool, describeDatabaseUrl, drainDue, one, postEntry, requireEnv, v3522, V3522_ENGINE_VERSION, withTx } from '@olive/database';

async function main() {
  const url = requireEnv('DATABASE_URL'); const info = describeDatabaseUrl(url);
  if (!info.local || !/_dev$/.test(info.database)) throw new Error(`Rifiutato: ${info.host}/${info.database} non è un database locale di sviluppo`);
  const [mode, email] = process.argv.slice(2);
  const pool = createPool(url, 4);
  const c = await one<{ company_id: string; world_id: string; user_id: string }>(pool, `SELECT m.company_id, co.world_id, u.id AS user_id FROM users u JOIN company_members m ON m.user_id = u.id JOIN companies co ON co.id = m.company_id WHERE u.email = $1`, [email]);
  const H = 3_600_000; const now = new Date(); const at = (h: number) => new Date(now.getTime() - h * H);
  if (mode === 'capital') {
    await withTx(pool, (tx) => postEntry(tx, { companyId: c.company_id, eventId: `e2e-fixture-capital:${c.company_id}`, postingKey: 'fixture', effectiveAt: now, description: 'FIXTURE E2E: apporto di capitale di prova', lines: [{ accountCode: '1000', debit: '200000.00' }, { accountCode: '3000', credit: '200000.00' }] }));
    console.log('capital ok');
  } else if (mode === 'olives') {
    const s = await one<v3522.SiteRow>(pool, `SELECT * FROM ind_sites WHERE company_id = $1 AND status = 'active' ORDER BY acquired_at LIMIT 1`, [c.company_id]);
    const drain = async (t: Date) => { for (let i = 0; i < 60; i++) { const r = await drainDue(pool, v3522.handlersV3522({}), { workerId: 'e2e-fixture', now: t, leaseSeconds: 60, engineVersion: V3522_ENGINE_VERSION }); if (r.processed === 0) break; } };
    const lots: Array<[string, number, 'green' | 'turning', 'early' | 'optimal']> = [['table_large', 2400, 'green', 'early'], ['table_medium', 2000, 'turning', 'optimal'], ['oil', 1500, 'turning', 'optimal']];
    for (const [category, kg, table, oil] of lots) {
      await withTx(pool, async (tx) => {
        const w = await v3522.loadWorldV3522(tx, c.world_id);
        const id = await v3522.insertFreshLotForTest(tx, { worldId: c.world_id, companyId: c.company_id, districtId: s.district_id, cultivar: 'Nocellara', category, kg, bookValueEur: (kg * 0.5).toFixed(2), quality: 90, health: 0.95, maturity: { table, oil }, at: at(30) });
        await v3522.enqueueFreshLot(tx, w, s, id, at(30));
      });
    }
    await drain(at(25));
    const r = await v3522.startCampaign(pool, { worldId: c.world_id, companyId: c.company_id, userId: c.user_id, request: { siteId: s.id, method: 'DO', cultivar: 'Nocellara', calibre: 'large', tankCount: 1 }, idempotencyKey: `e2e-fixture-do-${c.company_id}`, now: at(24) });
    await drain(now);
    console.log('olives ok', JSON.stringify(r).slice(0, 200));
  } else if (mode === 'eol') {
    const s = await one<v3522.SiteRow>(pool, `SELECT * FROM ind_sites WHERE company_id = $1 AND status = 'active' ORDER BY acquired_at LIMIT 1`, [c.company_id]);
    const life = await withTx(pool, async (tx) => (await v3522.loadWorldV3522(tx, c.world_id)).reg.param<number>('industry.machines.CR.life_work_h'));
    await pool.query(`UPDATE ind_assets SET structural_used_h = $2, work_h = $2 WHERE site_id = $1 AND kind = 'machine' AND family = 'CR'`, [s.id, (life * 0.9999).toFixed(4)]);
    for (const [category, kg] of [['table_medium', 2000], ['oil', 1500]] as const) {
      await withTx(pool, async (tx) => {
        const w = await v3522.loadWorldV3522(tx, c.world_id);
        const id = await v3522.insertFreshLotForTest(tx, { worldId: c.world_id, companyId: c.company_id, districtId: s.district_id, cultivar: 'Nocellara', category, kg, bookValueEur: (kg * 0.5).toFixed(2), quality: 90, health: 0.95, maturity: { table: 'turning', oil: 'optimal' }, at: at(30) });
        await v3522.enqueueFreshLot(tx, w, s, id, at(30));
      });
    }
    for (let i = 0; i < 60; i++) { const r = await drainDue(pool, v3522.handlersV3522({}), { workerId: 'e2e-fixture', now, leaseSeconds: 60, engineVersion: V3522_ENGINE_VERSION }); if (r.processed === 0) break; }
    console.log('eol ok');
  } else throw new Error('modo: capital|olives|eol');
  await pool.end();
}
main().catch((e) => { console.error(e); process.exit(1); });
