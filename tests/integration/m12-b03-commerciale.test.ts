/**
 * M12-B03 — Vendita diretta dei confezionati con il riferimento al consumo SPERIMENTALE (DEC-251, solo alpha) e UX dei
 * lavori fermi per liquidità (notifica al blocco, notifica quando risolvibile, nessun riavvio automatico, riavvio manuale).
 * FIXTURE DI TEST dichiarate: lotto confezionato nel magazzino della sede; prelievo e apporto di capitale.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { drainDue, many, one, postEntry, v3522, V3522_ENGINE_VERSION, withTx, type Pool } from '@olive/database';
import { loadBalance } from '@olive/balance/v3522';
import { crefFor } from '@olive/simulation/v3522';
import { VirtualClock } from '@olive/simulation';
import { randomUUID } from 'node:crypto';
import { freshDatabase, auth, uniqueEmail } from './helpers';

const reg = loadBalance(); const epoch = new Date('2026-11-30T00:00:00.000Z'); const H = 3_600_000;
let pool: Pool; let worldId: string; let app: Awaited<ReturnType<typeof import('@olive/api').buildApp>>['app'];
const clock = new VirtualClock(new Date(epoch.getTime() + 0.25 * H), { allowVirtual: true });
const at = (h: number) => new Date(epoch.getTime() + h * H);
const goTo = async (h: number) => { for (let i = 0; i < 4000; i++) { const r = await drainDue(pool, v3522.handlersV3522({}), { workerId: 'b03c', now: at(h), leaseSeconds: 60, engineVersion: V3522_ENGINE_VERSION }); if (r.processed === 0) break; } clock.set(at(h)); };
type P = { token: string; companyId: string; siteId: string };
const post = (p: P, url: string, payload: unknown) => app.inject({ method: 'POST', url, headers: auth(p.token, { 'idempotency-key': randomUUID() }), payload: payload as Record<string, unknown> });
const acct = async (c: string, code: string) => Number((await one<{ b: string }>(pool, 'SELECT balance::text AS b FROM accounts WHERE company_id = $1 AND code = $2', [c, code])).b);
const fixtureCash = (c: string, eur: number) => withTx(pool, (tx) => postEntry(tx, { companyId: c, eventId: `test-fixture:${c}:${randomUUID()}`, postingKey: 'fixture', effectiveAt: clock.now(), description: 'FIXTURE DI TEST: movimento di capitale',
  lines: eur > 0 ? [{ accountCode: '1000', debit: eur.toFixed(2) }, { accountCode: '3000', credit: eur.toFixed(2) }] : [{ accountCode: '3000', debit: (-eur).toFixed(2) }, { accountCode: '1000', credit: (-eur).toFixed(2) }] }));
async function player(district: string, cultivar: string, site: Array<[string, unknown]>): Promise<P> {
  const r = (await app.inject({ method: 'POST', url: '/api/v1/auth/register', payload: { email: uniqueEmail('b03c'), password: 'password-sicura-123', displayName: 'B03', timezone: 'Europe/Rome' } })).json() as { token: string; user: { id: string } };
  await app.inject({ method: 'POST', url: '/api/v1/companies', headers: auth(r.token), payload: { name: `B03 ${randomUUID().slice(0, 6)}` } });
  expect((await app.inject({ method: 'POST', url: '/api/v1/onboarding/starter', headers: auth(r.token), payload: { districtId: district, cultivar, tech: 'T' } })).statusCode).toBe(201);
  const companyId = (await one<{ id: string }>(pool, 'SELECT company_id AS id FROM company_members WHERE user_id = $1', [r.user.id])).id;
  const p: P = { token: r.token, companyId, siteId: '' };
  const s = await post(p, '/api/v1/industry/sites/rent', { districtId: district, level: 1 }); p.siteId = (s.json() as { siteId: string }).siteId;
  for (const [k, b] of site) expect((await post(p, `/api/v1/industry/sites/${p.siteId}/${k}`, b)).statusCode).toBe(201);
  return p;
}

beforeAll(async () => {
  ({ pool } = await freshDatabase('2026-11-23T00:00:00.000Z', { recurring: false }));
  worldId = await v3522.createWorldV3522(pool, { name: 'b03-com', epochAt: epoch, seed: 'b03', clockMode: 'virtual', climateMode: 'synthetic_test' });
  await v3522.enableAlphaMarket(pool, worldId, 'base');
  const { configFromEnv, buildApp } = await import('@olive/api');
  ({ app } = await buildApp({ pool, clock, config: { ...configFromEnv({ NODE_ENV: 'test', API_ENGINE: '3.5.22' }), defaultWorldName: 'b03-com' }, disableOutboxPolling: true }));
}, 300000);
afterAll(async () => { await app?.close(); await pool?.end(); });

describe('M12-B03 — vendita diretta con riferimento sperimentale (alpha)', () => {
  it('olio monocultivar venduto al tick al riferimento C_ref/(1 − margine diretta); mensa bloccata con motivo; contabilità e bacino condiviso', async () => {
    const A = await player('IT-NOCELLARA-01', 'Nocellara', []);
    const c = (await post(A, '/api/v1/commercial/retail/centers', { siteId: A.siteId, level: 1, expectedCapexEur: '15000.00' })).json() as { centerId: string };
    await goTo(13);
    const REF = 'Nocellara|IM|olio GDO|IM|PK06'; const TREF = 'Nocellara|GR|intere GDO|CF|PK01';
    const lots: Record<string, string> = {};
    for (const [ref, units, npu, prod] of [[REF, 200, 1, 'OIL'], [TREF, 100, 0.5, 'TABLE_OLIVES']] as const) lots[ref] = await withTx(pool, async (tx) => {
      const loc = await v3522.siteWarehouseLocation(tx, A.siteId); const kg = units * npu; const v = (kg * 4).toFixed(2);
      const id = (await one<{ id: string }>(tx, `INSERT INTO inventory_lots(world_id, company_id, location_id, product_code, category_code, unit, quantity, book_value, quality_score, last_quality_at, decay_per_hour, produced_at, cultivar_code, harvest_season, attributes)
        VALUES ($1,$2,$3,$4,$5,'kg',$6,$7,90,$8,0,$8,'Nocellara',1,$9) RETURNING id`, [worldId, A.companyId, loc, prod, prod === 'OIL' ? 'EVO' : 'table_large', kg, v, clock.now(), JSON.stringify({ reference: ref, formatId: ref.split('|')[4], netPerUnit: npu, units, cls: 'EVO', pack: true, method: 'GR', product: 'intere' })])).id;
      await tx.query(`INSERT INTO stock_movements(world_id, company_id, event_id, lot_id, movement_type, quantity, value, quality_at, created_at) VALUES ($1,$2,$3,$4,'produce',$5,$6,90,$7)`, [worldId, A.companyId, `test-fixture:lot:${id}`, id, kg, v, clock.now()]);
      await postEntry(tx, { companyId: A.companyId, eventId: `test-fixture:${id}`, postingKey: 'fixture', effectiveAt: clock.now(), description: 'FIXTURE DI TEST: lotto confezionato', lines: [{ accountCode: '1200', debit: v }, { accountCode: '3000', credit: v }] });
      return id;
    });
    for (const [ref, u] of [[REF, 200], [TREF, 100]] as const) expect((await post(A, `/api/v1/commercial/retail/centers/${c.centerId}/transfer`, { lotId: lots[ref], units: u })).statusCode).toBe(201);
    const ref = crefFor(reg, REF) as { consumer: { diretta: number }; cref: { diretta: number } };
    for (const k of [REF, TREF]) expect((await app.inject({ method: 'PUT', url: `/api/v1/commercial/retail/centers/${c.centerId}/prices`, headers: auth(A.token), payload: { referenceKey: k, unitPriceEur: k === REF ? ref.consumer.diretta.toFixed(4) : '3.0000', active: true } })).statusCode).toBe(200);
    const view = (await app.inject({ method: 'GET', url: '/api/v1/commercial/retail', headers: auth(A.token) })).json() as { sales: { experimental: boolean; references: Array<{ key: string; consumerEur: number | null; crefEur: number; blocked: string | null }> } };
    expect(view.sales.experimental).toBe(true);
    expect(view.sales.references.find((x) => x.key === REF)).toMatchObject({ consumerEur: ref.consumer.diretta, blocked: null });
    // M12-B05-B: DEC-251 (a) approvata — nella sandbox anche mensa e patè hanno il riferimento al consumo
    expect(view.sales.references.find((x) => x.key === TREF)!.blocked).toBeNull();
    // la referenza mensa senza riferimento non blocca la vendita dell'olio (M12-B03)
    const t = await withTx(pool, (tx) => v3522.retailTick(tx, c.centerId, at(14)));
    expect(t.blocked).toBeNull(); expect(t.sold).toBeGreaterThan(0);
    const s = await one<{ u: string; rev: string; cogs: string }>(pool, 'SELECT sum(units)::text u, sum(revenue_eur)::text rev, sum(cogs_eur)::text cogs FROM com_retail_sales WHERE center_id = $1 AND reference_key = $2', [c.centerId, REF]);
    expect(Number(s.rev)).toBeCloseTo(Number(s.u) * ref.consumer.diretta, 1);
    expect(Number(s.cogs)).toBeCloseTo(Number(s.u) * 4, 3);
    const all = await one<{ rev: string }>(pool, 'SELECT coalesce(sum(revenue_eur),0)::text rev FROM com_retail_sales WHERE center_id = $1', [c.centerId]);
    expect(await acct(A.companyId, '1110')).toBeCloseTo(Number(all.rev), 2);
    const used = await one<{ q: string }>(pool, `SELECT coalesce(sum(x.quantity),0)::text AS q FROM com_demand_consumptions x JOIN com_customers y ON y.id = x.customer_id WHERE y.world_id = $1 AND y.district_id = 'IT-NOCELLARA-01' AND x.product = 'oil'`, [worldId]);
    expect(Number(used.q)).toBeCloseTo(Number(s.u), 3); // domanda consumata dal bacino condiviso dei privati, una sola volta
    const rec = ((await app.inject({ method: 'GET', url: '/api/v1/finance/reconciliation', headers: auth(A.token) })).json() as { checks: Array<{ ok: boolean }> }).checks.filter((x) => !x.ok);
    expect(rec).toEqual([]);
  });
});

describe('M12-B03 — lavori fermi per liquidità', () => {
  it('notifica al blocco, notifica quando risolvibile, nessun riavvio automatico, riavvio manuale', async () => {
    const B = await player('IT-CORATINA-01', 'Coratina', [['machines', { family: 'FR', level: 1 }], ['tanks', { kind: 'inox', level: 1 }]]);
    const lot = await withTx(pool, (tx) => v3522.insertFreshLotForTest(tx, { worldId, companyId: B.companyId, districtId: 'IT-CORATINA-01', cultivar: 'Coratina', category: 'oil', kg: 5000, bookValueEur: '2000.00', quality: 90, health: 1, maturity: { table: 'green', oil: 'optimal' }, at: clock.now() } as never));
    const cash = await acct(B.companyId, '1000'); await fixtureCash(B.companyId, -(cash - 100)); // restano 100 €
    const d = await app.inject({ method: 'POST', url: '/api/v1/agronomy/harvest/deliveries', headers: auth(B.token), payload: { destination: 'own_facility', lotIds: [lot] } });
    expect(d.statusCode, d.body).toBe(200);
    const job = await one<{ id: string; status: string; blocked_reason: string }>(pool, `SELECT id, status, blocked_reason FROM ind_jobs WHERE company_id = $1 AND kind = 'fr'`, [B.companyId]);
    expect(job.status).toBe('queued'); expect(job.blocked_reason).toMatch(/Liquidità insufficiente/);
    const notes = async (type: string) => many(pool, 'SELECT message FROM notifications WHERE company_id = $1 AND type = $2', [B.companyId, type]);
    expect(await notes('IND_JOB_BLOCKED')).toHaveLength(1);
    const h = (clock.now().getTime() - epoch.getTime()) / H; const step = reg.param<number>('clock.market_update_h');
    await goTo(h + step + 0.1);
    expect(await notes('IND_JOB_RESOLVABLE')).toHaveLength(0); // ancora senza liquidità: nuova verifica programmata
    await fixtureCash(B.companyId, 5000);
    await goTo(h + 2 * step + 0.2);
    expect(await notes('IND_JOB_RESOLVABLE')).toHaveLength(1);
    expect((await one<{ status: string }>(pool, 'SELECT status FROM ind_jobs WHERE id = $1', [job.id])).status).toBe('queued'); // nessun riavvio automatico
    await goTo(h + 3 * step + 0.3);
    expect(await notes('IND_JOB_RESOLVABLE')).toHaveLength(1); // una sola notifica
    expect((await post(B, `/api/v1/industry/sites/${B.siteId}/queue/resume`, {})).statusCode).toBe(200);
    expect((await one<{ status: string }>(pool, 'SELECT status FROM ind_jobs WHERE id = $1', [job.id])).status).toBe('running');
  });
});
