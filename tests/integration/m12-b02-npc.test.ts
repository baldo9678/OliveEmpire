/**
 * M12-B02 — mercato NPC sperimentale corretto e integrità:
 *  - vendita massiva per gruppo: allocazione automatica (fresco: prima la qualità più bassa), quantità a scelta, esito per
 *    lotto, preventivo identico al commit, lotto intero senza residui, idempotenza per lotto, gruppi non mescolati;
 *  - DEC-246 B: domanda dello sfuso dal potenziale NPC del distretto, non dagli ettari del giocatore;
 *  - DEC-242/247: sfuso EVO e vergine all'ancora × qualità (una volta); lampante non vendibile (non alimentare);
 *  - DEC-248: perdita del lampante non recuperabile registrata una volta al costo storico (5800);
 *  - lotti e conti di magazzino allineati al centesimo dopo vendite che esauriscono i lotti.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { drainDue, one, v3522, V3522_ENGINE_VERSION, withTx, type Pool } from '@olive/database';
import { loadBalance } from '@olive/balance/v3522';
import { bulkOilPrice, cultivarHarvestWindows, generateOilLot, oilQuality } from '@olive/simulation/v3522';
import { VirtualClock } from '@olive/simulation';
import { randomUUID } from 'node:crypto';
import { freshDatabase, auth, uniqueEmail } from './helpers';

const reg = loadBalance(); const epoch = new Date('2026-11-30T00:00:00.000Z'); const H = 3_600_000; const D1 = 'IT-CORATINA-01'; const CV = 'Coratina';
let pool: Pool; let worldId: string; let app: Awaited<ReturnType<typeof import('@olive/api').buildApp>>['app'];
const clock = new VirtualClock(new Date(epoch.getTime() + 0.25 * H), { allowVirtual: true });
const goTo = async (h: number) => { for (let i = 0; i < 4000; i++) { const r = await drainDue(pool, v3522.handlersV3522({}), { workerId: 'b02', now: new Date(epoch.getTime() + h * H), leaseSeconds: 60, engineVersion: V3522_ENGINE_VERSION }); if (r.processed === 0) break; } clock.set(new Date(epoch.getTime() + h * H)); };
interface P { token: string; companyId: string }
let A: P; let siteId: string;
const recon = async (p: P) => ((await app.inject({ method: 'GET', url: '/api/v1/finance/reconciliation', headers: auth(p.token) })).json() as { checks: Array<{ key: string; ok: boolean; detail: string }> }).checks.filter((c) => !c.ok);
const fresh = (kg: number, quality: number, value: string) => withTx(pool, (tx) => v3522.insertFreshLotForTest(tx, { worldId, companyId: A.companyId, districtId: D1, cultivar: CV, category: 'oil', kg, bookValueEur: value, quality, health: 1, maturity: { table: 'green', oil: 'optimal' }, at: clock.now() } as never));
const acct = async (code: string) => Number((await one<{ b: string }>(pool, 'SELECT balance::text AS b FROM accounts WHERE company_id = $1 AND code = $2', [A.companyId, code])).b);

beforeAll(async () => {
  ({ pool } = await freshDatabase('2026-11-23T00:00:00.000Z', { recurring: false }));
  worldId = await v3522.createWorldV3522(pool, { name: 'b02-npc', epochAt: epoch, seed: 'b02-npc', clockMode: 'virtual', climateMode: 'synthetic_test' });
  await v3522.enableAlphaMarket(pool, worldId, 'base');
  const { configFromEnv, buildApp } = await import('@olive/api');
  ({ app } = await buildApp({ pool, clock, config: { ...configFromEnv({ NODE_ENV: 'test', API_ENGINE: '3.5.22' }), defaultWorldName: 'b02-npc' }, disableOutboxPolling: true }));
  const r = (await app.inject({ method: 'POST', url: '/api/v1/auth/register', payload: { email: uniqueEmail('b02'), password: 'password-sicura-123', displayName: 'B02', timezone: 'Europe/Rome' } })).json() as { token: string; user: { id: string } };
  await app.inject({ method: 'POST', url: '/api/v1/companies', headers: auth(r.token), payload: { name: `B02 ${randomUUID().slice(0, 4)}` } });
  expect((await app.inject({ method: 'POST', url: '/api/v1/onboarding/starter', headers: auth(r.token), payload: { districtId: D1, cultivar: CV, tech: 'I' } })).statusCode).toBe(201);
  A = { token: r.token, companyId: (await one<{ id: string }>(pool, 'SELECT company_id AS id FROM company_members WHERE user_id = $1', [r.user.id])).id };
  const s = await app.inject({ method: 'POST', url: '/api/v1/industry/sites/rent', headers: auth(A.token, { 'idempotency-key': randomUUID() }), payload: { districtId: D1, level: 1 } }); siteId = (s.json() as { siteId: string }).siteId;
  for (const b of [['machines', { family: 'FR', level: 1 }], ['tanks', { kind: 'inox', level: 1 }]] as const) expect((await app.inject({ method: 'POST', url: `/api/v1/industry/sites/${siteId}/${b[0]}`, headers: auth(A.token, { 'idempotency-key': randomUUID() }), payload: b[1] })).statusCode).toBe(201);
}, 300000);
afterAll(async () => { await app?.close(); await pool?.end(); });

describe('M12-B02 — vendita massiva per gruppo', () => {
  it('allocazione dalla qualità più bassa, preventivo = commit, esito per lotto, lotto intero senza residui, idempotenza', async () => {
    const l70 = await fresh(1000.123456, 70, '400.05'); const l90 = await fresh(800.654321, 90, '320.27'); const l80 = await fresh(600.5, 80, '240.21');
    const view = await v3522.npcMarketView(pool, worldId, A.companyId, clock.now());
    const g = view.sellable.find((l) => l.lotId === l70)!.groupKey;
    expect(view.sellable.filter((l) => l.groupKey === g).map((l) => l.lotId).sort()).toEqual([l70, l80, l90].sort()); // un solo gruppo omogeneo
    const q = (await v3522.npcSellBatch(pool, { worldId, companyId: A.companyId, groupKey: g, quantity: 1300, idempotencyKey: 'q', now: clock.now(), commit: false })) as { quote: { totalEur: string; lines: Array<{ lotId: string; quantity: number; ok: boolean }> } };
    expect(q.quote.lines.map((x) => x.lotId)).toEqual([l70, l80]); // Q70 intero (esatto), poi Q80
    expect(q.quote.lines[0]!.quantity).toBe(1000.123456);
    expect(await one<{ n: string }>(pool, `SELECT count(*)::text AS n FROM alpha_npc_trades WHERE company_id = $1`, [A.companyId])).toEqual({ n: '0' }); // il preventivo non lascia tracce
    const k = randomUUID();
    const c = (await v3522.npcSellBatch(pool, { worldId, companyId: A.companyId, groupKey: g, quantity: 1300, idempotencyKey: k, expectedTotalEur: q.quote.totalEur, now: clock.now(), commit: true })) as { totalEur: string; sold: number; lines: Array<{ ok: boolean; replay?: boolean }> };
    expect(c.totalEur).toBe(q.quote.totalEur); expect(c.sold).toBeCloseTo(1300, 6); expect(c.lines.every((x) => x.ok)).toBe(true);
    const lot70 = await one<{ quantity: string; status: string }>(pool, 'SELECT quantity::text, status::text FROM inventory_lots WHERE id = $1', [l70]);
    expect(lot70).toEqual({ quantity: '0.000000', status: 'depleted' }); // nessun residuo sotto il millesimo
    const again = (await v3522.npcSellBatch(pool, { worldId, companyId: A.companyId, lotIds: [l80], quantity: 299.876544, idempotencyKey: k, now: clock.now(), commit: true })) as { lines: Array<{ ok: boolean; replay?: boolean }> };
    expect(again.lines[0]).toMatchObject({ ok: true, replay: true }); // stessa chiave per lotto: nessuna doppia vendita
    expect(await recon(A)).toEqual([]);
  });
  it('lotti di gruppi diversi non si mescolano', async () => {
    const x = await fresh(100, 85, '40.00');
    const t = await withTx(pool, (tx) => v3522.insertFreshLotForTest(tx, { worldId, companyId: A.companyId, districtId: D1, cultivar: CV, category: 'oil', kg: 100, bookValueEur: '40.00', quality: 85, health: 1, maturity: { table: 'green', oil: 'optimal' }, at: clock.now(), season: 2 } as never));
    await expect(v3522.npcSellBatch(pool, { worldId, companyId: A.companyId, lotIds: [x, t], quantity: 150, idempotencyKey: 'q', now: clock.now(), commit: false })).rejects.toThrow(/non omogenei/);
  });
});

describe('M12-B02 — sfuso: DEC-242/246/247/248', () => {
  let evo: string; let lamp: string;
  it('prezzo dell’olio = ancora × qualità (una volta); domanda dal potenziale NPC del distretto', async () => {
    const tank = await one<{ id: string }>(pool, `SELECT id FROM storage_locations WHERE company_id = $1 AND type = 'inox_tank' LIMIT 1`, [A.companyId]);
    const mk = async (cls: 'EVO' | 'lampante', over: Record<string, number>) => withTx(pool, async (tx) => {
      const a = { ...generateOilLot(reg, { lotKey: `t-${cls}`, cultivar: CV, health: 1, freshDecayPerH: 0, damageMultiplier: 1, waitingH: 0, millCondition: 1, maturity: 'optimal' }), ...over };
      const Q = oilQuality(reg, a); expect(Q.cls).toBe(cls);
      const l = await one<{ id: string }>(tx, `INSERT INTO inventory_lots(world_id, company_id, location_id, product_code, category_code, unit, quantity, book_value, quality_score, last_quality_at, decay_per_hour, produced_at, cultivar_code, harvest_season, attributes)
        VALUES ($1,$2,$3,'OIL',$4,'l',500,1500,$5,$6,0,$6,$7,1,$8) RETURNING id`, [worldId, A.companyId, tank.id, Q.cls, Q.q.toFixed(4), clock.now(), CV, JSON.stringify({ analysis: a, cls: Q.cls, mode: 'inox_ordinary' })]);
      await tx.query(`INSERT INTO stock_movements(world_id, company_id, event_id, lot_id, movement_type, quantity, value, quality_at, created_at) VALUES ($1,$2,$3,$4,'purchase',500,1500,$5,$6)`, [worldId, A.companyId, `test-fixture:${l.id}`, l.id, Q.q.toFixed(4), clock.now()]);
      const { postEntry } = await import('@olive/database');
      await (postEntry as never as (tx: unknown, e: unknown) => Promise<void>)(tx, { companyId: A.companyId, eventId: `test-fixture:${l.id}`, postingKey: 'fixture', effectiveAt: clock.now(), description: 'FIXTURE DI TEST', lines: [{ accountCode: '1200', debit: '1500.00' }, { accountCode: '3000', credit: '1500.00' }] });
      return l.id;
    });
    evo = await mk('EVO', {}); lamp = await mk('lampante', { acidity: 3, defects: 5 });
    const q = (await v3522.npcSell(pool, { worldId, companyId: A.companyId, lotId: evo, quantity: 100, idempotencyKey: 'q', now: clock.now(), commit: false })) as unknown as { quote: { quality: number; pBaseEur: string; segment: string; priceDetail: { anchorEurL: number; qualityFactor: number }; demandD0: number } };
    expect(q.quote.segment).toBe('mono'); expect(q.quote.priceDetail.anchorEurL).toBe(5.2077);
    expect(Number(q.quote.pBaseEur)).toBeCloseTo(bulkOilPrice(reg, CV, q.quote.quality)!.pBaseEurL.toNumber(), 2); // qualità mostrata a 2 decimali
    // DEC-246 B: d0 = λ × f × (ettari totali − ettari dei giocatori) × resa T × resa massica / densità
    const d = reg.param<Array<{ district_id: string; ha_totali: number }>>('land.districts').find((x) => x.district_id === D1)!;
    const playersHa = Number((await one<{ ha: string }>(pool, `SELECT coalesce(sum(ha),0)::text AS ha FROM agri_plots WHERE world_id = $1 AND district_id = $2`, [worldId, D1])).ha);
    const yieldT = reg.param<number>(`cultivars.${CV}.yield_T_kg_ha`) * reg.param<number>('agriculture.tech.T.yield_factor');
    const expected = 1 * 0.1 * (d.ha_totali - playersHa) * yieldT * 0.22 / 0.916;
    expect(q.quote.demandD0).toBeCloseTo(expected, -1);
    expect(q.quote.demandD0).toBeGreaterThan(1_000_000); // non dipende dai 10 ha del giocatore
  });
  it('lampante: non vendibile agli NPC; perdita registrata una volta al costo storico (DEC-248)', async () => {
    await expect(v3522.npcSell(pool, { worldId, companyId: A.companyId, lotId: lamp, quantity: 10, idempotencyKey: 'q', now: clock.now(), commit: false })).rejects.toMatchObject({ details: { reason: 'NON_FOOD' } });
    const view = await v3522.npcMarketView(pool, worldId, A.companyId, clock.now());
    expect(view.sellable.find((l) => l.lotId === lamp)!.blocked).toMatch(/non alimentare/);
    const loss0 = await acct('5800');
    const r = await app.inject({ method: 'POST', url: `/api/v1/warehouse/lots/${lamp}/scrap`, headers: auth(A.token, { 'idempotency-key': randomUUID() }), payload: {} });
    expect(r.statusCode, r.body).toBeLessThan(300);
    expect(await acct('5800') - loss0).toBeCloseTo(1500, 2);
    const r2 = await app.inject({ method: 'POST', url: `/api/v1/warehouse/lots/${lamp}/scrap`, headers: auth(A.token, { 'idempotency-key': randomUUID() }), payload: {} });
    expect((r2.json() as { scrapped: boolean }).scrapped).toBe(false); // una sola volta
    expect(await acct('5800') - loss0).toBeCloseTo(1500, 2);
    // un lotto EVO non è «non recuperabile»: lo scarto è rifiutato
    expect((await app.inject({ method: 'POST', url: `/api/v1/warehouse/lots/${evo}/scrap`, headers: auth(A.token, { 'idempotency-key': randomUUID() }), payload: {} })).statusCode).toBeGreaterThanOrEqual(400);
    expect(await recon(A)).toEqual([]);
  });
});

describe('M12-B02 — preventivo d’acquisto informativo', () => {
  it('capacità, coda, costo di lavorazione, liquidità e rischi; nessun effetto', async () => {
    await goTo(cultivarHarvestWindows(reg, CV).oil[0] + 1);
    const q = (await v3522.npcBuy(pool, { worldId, companyId: A.companyId, siteId, product: 'fresh_oil', kg: 5000, idempotencyKey: 'q', now: clock.now(), commit: false })) as { quote: { processing: { family: string; ratePerRealH: number; windowLeftH: number; processEurPerKg: string; cashNeededEur: string; ownCashEur: string; risks: string[]; qualityLossPoints: number } } };
    const p = q.quote.processing;
    expect(p.family).toBe('FR'); expect(p.ratePerRealH).toBeGreaterThan(0); expect(p.windowLeftH).toBeGreaterThan(0);
    expect(Number(p.processEurPerKg)).toBeCloseTo(reg.param<{ process_eur_per_input: number[] }>('industry.machines.FR').process_eur_per_input[0]!, 6);
    expect(Number(p.cashNeededEur)).toBeGreaterThan(0); expect(p.qualityLossPoints).toBeGreaterThanOrEqual(0);
    const huge = (await v3522.npcBuy(pool, { worldId, companyId: A.companyId, siteId, product: 'fresh_oil', kg: 400000, idempotencyKey: 'q', now: clock.now(), commit: false }).catch((e) => ({ quote: { processing: { risks: [String((e as Error).message)] } } }))) as { quote: { processing: { risks: string[] } } };
    expect(huge.quote.processing.risks.join(' ')).toMatch(/Liquidità|Riserva|finestra/);
  });
});
