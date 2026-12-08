/**
 * FIXTURE DI TEST per la verifica browser M11-S02 — solo database locale di sviluppo isolato (nome che termina in `_dev`).
 * Stesso orologio virtuale dell'API di prova (ALLOW_VIRTUAL_CLOCK=true, VIRTUAL_CLOCK_OFFSET_H).
 *   capital   — apporto di capitale di prova (3000)
 *   revenue   — ricavi documentati dell'annata (flusso operativo per il DSCR)
 *   premium   — attivazione Premium amministrativa per test (attore `admin:e2e-m11-s02`, audit; nessun pagamento)
 *   saturate  — utilizzo del fido concesso (9.000 € packaging) con liquidità prenotata, quattro revisioni sature all'istante
 *   release   — rilascia le prenotazioni di liquidità della fixture
 *   drain     — elabora gli eventi dovuti fino all'istante corrente (scheduler del worker)
 * Uso: DATABASE_URL=postgres://…_dev ALLOW_VIRTUAL_CLOCK=true VIRTUAL_CLOCK_OFFSET_H=N npx tsx scripts/m11/e2e-fixture-m11.ts MODE EMAIL
 */
import { createPool, describeDatabaseUrl, drainDue, one, postEntry, requireEnv, v3522, V3522_ENGINE_VERSION, withTx } from '@olive/database';
import { D } from '@olive/simulation';

async function main() {
  const url = requireEnv('DATABASE_URL'); const info = describeDatabaseUrl(url);
  if (!info.local || !/_dev$/.test(info.database)) throw new Error(`Rifiutato: ${info.host}/${info.database} non è un database locale di sviluppo`);
  const [mode, email] = process.argv.slice(2);
  const pool = createPool(url, 4);
  const off = process.env.ALLOW_VIRTUAL_CLOCK === 'true' ? Number(process.env.VIRTUAL_CLOCK_OFFSET_H ?? 0) : 0;
  const now = new Date(Date.now() + off * 3_600_000);
  const drain = async () => { let n = 0; for (let i = 0; i < 500; i++) { const r = await drainDue(pool, v3522.handlersV3522({}), { workerId: 'e2e-m11', now, leaseSeconds: 60, engineVersion: V3522_ENGINE_VERSION }); n += r.processed; if (r.processed === 0) break; } return n; };
  if (mode === 'drain') { console.log('drain', await drain()); await pool.end(); return; }
  const c = await one<{ company_id: string; world_id: string; user_id: string }>(pool, `SELECT m.company_id, co.world_id, u.id AS user_id FROM users u JOIN company_members m ON m.user_id = u.id JOIN companies co ON co.id = m.company_id WHERE u.email = $1`, [email]);
  const reserveFree = () => withTx(pool, async (tx) => {
    const f = await one<{ f: string }>(tx, `SELECT ((SELECT balance FROM accounts WHERE company_id = $1 AND code = '1000') - (SELECT coalesce(sum(amount),0) FROM cash_reservations WHERE company_id = $1 AND state = 'active'))::text AS f`, [c.company_id]);
    if (Number(f.f) > 0) await tx.query(`INSERT INTO cash_reservations(world_id, company_id, source_type, source_id, amount) VALUES ($1,$2,'test_fixture',$3,$4)`, [c.world_id, c.company_id, `e2e-blocco-${Date.now()}-${Math.random()}`, f.f]);
  });
  if (mode === 'capital') {
    await withTx(pool, (tx) => postEntry(tx, { companyId: c.company_id, eventId: `e2e-m11-capital:${c.company_id}`, postingKey: 'fixture', effectiveAt: now, description: 'FIXTURE E2E: apporto di capitale di prova', lines: [{ accountCode: '1000', debit: '200000.00' }, { accountCode: '3000', credit: '200000.00' }] }));
  } else if (mode === 'revenue') {
    await withTx(pool, (tx) => postEntry(tx, { companyId: c.company_id, eventId: `e2e-m11-revenue:${c.company_id}`, postingKey: 'fixture', effectiveAt: now, description: 'FIXTURE DI TEST e2e: ricavi dell’annata', lines: [{ accountCode: '1000', debit: '400000.00' }, { accountCode: '4200', credit: '400000.00' }] }));
  } else if (mode === 'premium') {
    await withTx(pool, (tx) => v3522.adminSetPremium(tx, { actor: 'admin:e2e-m11-s02', userId: c.user_id, validFrom: now, validUntil: null, reason: 'Verifica browser M11-S02 su database isolato', at: now }));
  } else if (mode === 'saturate') {
    await reserveFree();
    const used = await withTx(pool, (tx) => v3522.coverWithRevolving(tx, { companyId: c.company_id, use: 'packaging', amountEur: D('9000.00'), ref: `e2e-draw-${c.company_id}`, at: now }));
    await reserveFree();
    for (const s of [1, 2, 3, 4]) {
      await pool.query(`UPDATE fin_revolving SET review_at = $2 WHERE company_id = $1 AND status = 'active'`, [c.company_id, now]);
      await withTx(pool, (tx) => v3522.reviewRevolvingForSeason(tx, c.world_id, 900 + s, now));
    }
    const r = await one<{ req: boolean; d: Date | null }>(pool, `SELECT saturation_plan_required AS req, saturation_plan_deadline_at AS d FROM fin_revolving WHERE company_id = $1 AND status = 'active'`, [c.company_id]);
    console.log('saturate', used.toFixed(2), r.req, r.d?.toISOString());
  } else if (mode === 'release') {
    await pool.query(`UPDATE cash_reservations SET state = 'released' WHERE company_id = $1 AND source_type = 'test_fixture' AND state = 'active'`, [c.company_id]);
  } else throw new Error(`Modalità sconosciuta: ${mode}`);
  console.log(mode, 'ok');
  await pool.end();
}
main().catch((e) => { console.error(e); process.exit(1); });
