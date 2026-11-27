import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { BuiltApp } from '@olive/api/src/app';
import { computeRating, districtLedgerCheck, many, one, postEntry, reconcile, withTx, type Pool } from '@olive/database';
import type { VirtualClock } from '@olive/simulation';
import { auth, freshDatabase, legacyBareLand, registerAndLogin, testApp, testClock } from './helpers';

/**
 * v3.5.5 D2 sul database — mercato degli appezzamenti per categoria e distretto (A02–A06, A08, A09), premio fuori dalle
 * garanzie, pool starter protetto (v3.5.9 §4), registro fisico conservato. A07 (usato fra giocatori) e A10 (30%
 * dell'approvvigionamento) non sono in questa milestone.
 */
const DAY = 86_400_000;
let pool: Pool; let built: BuiltApp; let clock: VirtualClock; let epoch: Date; let worldId: string;
let P: { token: string; companyId: string }; let n = 0;
const call = (method: 'GET' | 'POST', url: string, payload?: unknown, token = P.token) =>
  built.app.inject({ method, url, headers: auth(token, method === 'GET' ? {} : { 'idempotency-key': `d2-${++n}-key-x` }), payload: payload as object });
const bal = async (code: string, companyId = P.companyId) =>
  Number((await one<{ balance: string }>(pool, 'SELECT balance FROM accounts WHERE company_id = $1 AND code = $2', [companyId, code])).balance);
const counter = async (key: string) => (await one<{ n: number }>(pool, `SELECT coalesce(max(completed_count),0)::int AS n FROM company_asset_counters
  WHERE company_id = $1 AND counter_key = $2`, [P.companyId, key])).n;
const PICUAL = 'LAND:picual:I:5:M';
const MARTOS = 'ES-PICUAL-01';
const quote = (categoryId: string, districtId: string, units = 1) => call('POST', '/api/v1/land/quotes', { categoryId, districtId, units });
const accept = (id: string) => call('POST', `/api/v1/land/quotes/${id}/accept`, {});
/** Le manipolazioni del test sulle coorti si compensano sulla riserva non piantata, così il registro resta chiuso. */
const rebalance = (districtId: string) => pool.query(`UPDATE world_district_land w SET npc_reserve_ha = w.total_ha - w.player_owned_ha - coalesce((SELECT sum(area_ha)
  FROM npc_land_cohorts c WHERE c.world_id = w.world_id AND c.district_id = w.district_id), 0) WHERE w.world_id = $1 AND w.district_id = $2`, [worldId, districtId]);
const ledgerOk = async () => (await districtLedgerCheck(pool, worldId)).every((r) => Math.abs(Number(r.total) - Number(r.sum)) < 1e-3);

beforeAll(async () => {
  ({ pool, epoch, worldId } = await freshDatabase(undefined, { regions: 'all', starterKit: true, recurring: false }));
  clock = testClock(new Date(epoch.getTime() + 0.02 * DAY));
  built = await testApp(pool, clock);
  const p = await registerAndLogin(built.app, 'Fondi');
  const c = await built.app.inject({ method: 'POST', url: '/api/v1/companies', headers: auth(p.token, { 'idempotency-key': 'd2-company-001' }), payload: { name: 'Olivares Martos', cultivarCode: 'picual' } });
  expect(c.statusCode, c.body).toBe(201);
  P = { token: p.token, companyId: c.json().id };
  await withTx(pool, (tx) => postEntry(tx, { companyId: P.companyId, eventId: 'd2-capital', postingKey: 'capital', effectiveAt: clock.now(), description: 'Capitale di prova',
    lines: [{ accountCode: '1000', debit: '8000000.00' }, { accountCode: '3000', credit: '8000000.00' }] }));
});
afterAll(async () => { await built.app.close(); await pool.end(); });

describe('v3.5.5 D2 — dotazione dal pool starter', () => {
  it('v3.5.9 §4: the starter orchard comes from a Picual district pool (intensive, mature), no counter, ledger conserved', async () => {
    const o = await one<{ district_id: string; code: string; land_category_id: string | null; area_ha: string; age: string }>(pool, `SELECT p.district_id, s.code, o.land_category_id,
      p.area_ha, o.age_at_planting::text AS age FROM orchards o JOIN land_plots p ON p.id = o.plot_id JOIN planting_systems s ON s.id = o.planting_system_id WHERE o.company_id = $1`, [P.companyId]);
    expect(o.district_id).toMatch(/^ES-PICUAL-0\d$/);
    expect(o).toMatchObject({ code: 'intensive', land_category_id: null });
    expect(Number(o.area_ha)).toBe(10);
    expect(Number(o.age)).toBe(5);
    expect(await many(pool, 'SELECT 1 FROM company_asset_counters WHERE company_id = $1', [P.companyId])).toHaveLength(0);
    expect(await ledgerOk()).toBe(true);
    const d = await one<{ starter_reserved_ha: string }>(pool, 'SELECT starter_reserved_ha FROM world_district_land WHERE world_id = $1 AND district_id = $2', [worldId, o.district_id]);
    expect(Number(d.starter_reserved_ha)).toBeGreaterThan(0);
  });
});

describe('v3.5.5 D2 — mercato per categoria', () => {
  let premiumBefore = 0;
  it('A02: first Picual I5 M at 525k + fee 10.5k, counter 0 → 1, land 1500 / trees 1510, no premium', async () => {
    const m = (await call('GET', '/api/v1/land/market?cultivar=picual&tech=intensive&size=M')).json();
    const row = m.categories.find((c: { categoryId: string }) => c.categoryId === PICUAL);
    expect(row).toMatchObject({ counter: 0, marginalPrice: '525000.00', fee: '10500.00', total: '535500.00' });
    expect(row.offers.find((o: { districtId: string }) => o.districtId === MARTOS).lots).toBeGreaterThan(0);
    const q = await quote(PICUAL, MARTOS);
    expect(q.statusCode, q.body).toBe(201);
    expect(q.json()).toMatchObject({ counterFrom: 0, total: '535500.00' });
    const cash0 = await bal('1000');
    const a = await accept(q.json().quoteId);
    expect(a.statusCode, a.body).toBe(201);
    expect(await counter(PICUAL)).toBe(1);
    const care = Number((await one<{ c: string }>(pool, 'SELECT care_cost::text AS c FROM orchards WHERE id = $1', [a.json().plots[0].orchardId])).c);
    expect(cash0 - await bal('1000')).toBeCloseTo(535500 + care, 2);
    const plot = await one<{ district_id: string; land_category_id: string }>(pool, `SELECT p.district_id, o.land_category_id FROM land_plots p JOIN orchards o ON o.plot_id = p.id WHERE p.id = $1`, [a.json().plots[0].plotId]);
    expect(plot).toEqual({ district_id: MARTOS, land_category_id: PICUAL });
    expect(await bal('1515')).toBe(0);
    expect(await ledgerOk()).toBe(true);
    expect((await reconcile(pool, P.companyId)).ok).toBe(true);
  });

  it('A03 + E08: second unit at 525k × exp(0.06), premium in 1515 impaired at once, outside collateral and prudential equity', async () => {
    const r0 = await computeRating(pool, P.companyId, clock.now());
    const q = await quote(PICUAL, MARTOS);
    const l = q.json().lines[0];
    expect(Number(l.npcPrice)).toBeCloseTo(525000 * Math.exp(0.06), 1);
    expect(Number(l.fee)).toBeCloseTo(Number(l.npcPrice) * 0.02, 1);
    expect((await accept(q.json().quoteId)).statusCode).toBe(201);
    premiumBefore = await bal('1515');
    expect(premiumBefore).toBeCloseTo(Number(l.premium) * 1.02, 0);
    expect(await bal('1595')).toBeCloseTo(premiumBefore, 2);
    expect(await bal('5960')).toBeCloseTo(premiumBefore, 2);
    const r1 = await computeRating(pool, P.companyId, clock.now());
    // garanzia fondiaria cresce solo del valore fisico (piante + terreno + quota d'onere), non del premio
    expect(r1.collateral.mortgage - r0.collateral.mortgage).toBeCloseTo(525000 + 525000 * 0.02, 0);
    const third = (await quote(PICUAL, MARTOS)).json().lines[0];
    expect(Number(third.npcPrice) / Number(l.npcPrice) - 1).toBeGreaterThan(Number(l.npcPrice) / 525000 - 1);
    expect((await reconcile(pool, P.companyId)).ok).toBe(true);
  });

  it('A04/A05: other age or size starts its own counter; another district uses the same counter', async () => {
    const m = (await call('GET', '/api/v1/land/market?cultivar=picual')).json().categories as Array<{ categoryId: string; marginalPrice: string; counter: number }>;
    expect(m.find((c) => c.categoryId === 'LAND:picual:I:5:L')).toMatchObject({ counter: 0, marginalPrice: '735000.00' });
    expect(m.find((c) => c.categoryId === 'LAND:picual:I:3:M')).toMatchObject({ counter: 0, marginalPrice: '412500.00' });
    const other = await quote(PICUAL, 'ES-PICUAL-02');
    expect(other.json().counterFrom).toBe(2);
  });

  it('A06: multi-lot quote is sequential; two quotes on the same counter → only one accepted, the failed one charges nothing', async () => {
    const cat = 'LAND:picual:I:3:M';
    const multi = (await quote(cat, MARTOS, 3)).json();
    expect(multi.lines.map((l: { count: number }) => l.count)).toEqual([0, 1, 2]);
    expect(Number(multi.lines[2].npcPrice)).toBeGreaterThan(Number(multi.lines[1].npcPrice));
    const a = (await quote(cat, MARTOS)).json(); const b = (await quote(cat, 'ES-PICUAL-03')).json();
    const res = await Promise.all([accept(a.quoteId), accept(b.quoteId)]);
    expect(res.map((r) => r.statusCode).sort()).toEqual([201, 409]);
    expect(res.find((r) => r.statusCode === 409)!.json().error.code).toBe('QUOTE_EXPIRED');
    expect(await counter(cat)).toBe(1);
    // il preventivo multiplo, fotografato sul contatore 0, ora è superato
    expect((await accept(multi.quoteId)).json().error.code).toBe('QUOTE_EXPIRED');
    expect(await ledgerOk()).toBe(true);
  });

  it('A09: no surface is created — exhausted cohort and the 20% district cap block the purchase atomically', async () => {
    const cat = 'LAND:picual:I:1:XL';
    const d = 'ES-PICUAL-04';
    const ctx = await one<{ s: number }>(pool, 'SELECT max(season_no)::int AS s FROM seasons WHERE world_id = $1', [worldId]);
    await pool.query(`UPDATE npc_land_cohorts SET area_ha = 30 WHERE world_id = $1 AND district_id = $2 AND technology = 'intensive' AND birth_season = $3`, [worldId, d, ctx.s - 1]);
    await rebalance(d);
    const q = (await quote(cat, d)).json();
    expect(q.warnings.join(' ')).toMatch(/0 lotti/);
    const cash0 = await bal('1000');
    expect((await accept(q.quoteId)).json().error.code).toBe('NO_CAPACITY');
    expect(await bal('1000')).toBe(cash0);
    // tetto antitrust: per il test la superficie fisica del distretto è ridotta così che il 20% sia quasi pieno
    const owned = await one<{ ha: string }>(pool, `SELECT sum(area_ha)::text AS ha FROM land_plots WHERE company_id = $1 AND district_id = $2`, [P.companyId, MARTOS]);
    const total0 = (await one<{ t: string }>(pool, 'SELECT total_ha::text AS t FROM world_district_land WHERE world_id = $1 AND district_id = $2', [worldId, MARTOS])).t;
    await pool.query(`UPDATE world_district_land SET total_ha = $3 WHERE world_id = $1 AND district_id = $2`, [worldId, MARTOS, (Number(owned.ha) + 10) / 0.2]);
    const cap = (await quote('LAND:picual:I:5:L', MARTOS)).json();
    const r = await accept(cap.quoteId);
    expect(r.json().error.code).toBe('CONTRACT_INELIGIBLE');
    expect(r.json().error.message).toMatch(/20%/);
    await pool.query(`UPDATE world_district_land SET total_ha = $3 WHERE world_id = $1 AND district_id = $2`, [worldId, MARTOS, total0]);
    expect(await ledgerOk()).toBe(true);
  });

  it('starter pool: expansion purchases cannot dip into the mature ha reserved for new entrants', async () => {
    const d = 'ES-PICUAL-02';
    const ctx = await one<{ s: number }>(pool, 'SELECT max(season_no)::int AS s FROM seasons WHERE world_id = $1', [worldId]);
    // tutta la superficie matura intensiva del distretto ridotta alla sola riserva starter
    const res = await one<{ r: string }>(pool, 'SELECT starter_reserved_ha::text AS r FROM world_district_land WHERE world_id = $1 AND district_id = $2', [worldId, d]);
    await pool.query(`UPDATE npc_land_cohorts SET area_ha = CASE WHEN birth_season = $3 THEN $4::numeric ELSE 0 END
      WHERE world_id = $1 AND district_id = $2 AND technology = 'intensive' AND $5::int - birth_season >= 5`, [worldId, d, ctx.s - 5, res.r, ctx.s]);
    await rebalance(d);
    const q = (await quote('LAND:picual:I:5:XS', d)).json();
    expect(q.availableHa).toBe(0);
    expect((await accept(q.quoteId)).json().error.code).toBe('NO_CAPACITY');
    // i giovani non sono protetti
    const young = (await quote('LAND:picual:I:1:XS', d)).json();
    expect(young.availableHa).toBeGreaterThan(10);
  });
});

describe('v3.5.5 D2 — rinnovo (A08)', () => {
  it('A08: renewal on owned ha — cost × factor, age 1, no counter, no new land, irrigation kept, orchard unavailable; bare legacy plot completed', async () => {
    const plot = await one<{ id: string; district_id: string }>(pool, `SELECT p.id, p.district_id FROM land_plots p JOIN orchards o ON o.plot_id = p.id AND o.status = 'active'
      WHERE p.company_id = $1 AND o.land_category_id = $2 LIMIT 1`, [P.companyId, PICUAL]);
    await pool.query('UPDATE land_plots SET irrigation_installed = true WHERE id = $1', [plot.id]);
    const owned0 = await one<{ o: string }>(pool, 'SELECT player_owned_ha::text AS o FROM world_district_land WHERE world_id = $1 AND district_id = $2', [worldId, plot.district_id]);
    const pv = (await call('POST', `/api/v1/plots/${plot.id}/renewal/preview`, {})).json();
    expect(pv).toMatchObject({ cost: '162500.00', hours: 6, restartAge: 1, technology: 'intensive' }); // 25 ha × 6.500 × 1,00
    const cash0 = await bal('1000'); const c0 = await counter(PICUAL);
    const r = await call('POST', `/api/v1/plots/${plot.id}/renewal`, {});
    expect(r.statusCode, r.body).toBe(201);
    expect(cash0 - await bal('1000')).toBeCloseTo(162500, 2);
    expect(await counter(PICUAL)).toBe(c0);
    const o = await one<{ age_at_planting: string; origin: string; renewal_until: Date; irrigation_installed: boolean }>(pool, `SELECT o.age_at_planting, o.origin, o.renewal_until, p.irrigation_installed
      FROM orchards o JOIN land_plots p ON p.id = o.plot_id WHERE o.id = $1`, [r.json().orchardId]);
    expect(Number(o.age_at_planting)).toBe(1);
    expect(o.origin).toBe('renewal');
    expect(o.irrigation_installed).toBe(true);
    const owned1 = await one<{ o: string }>(pool, 'SELECT player_owned_ha::text AS o FROM world_district_land WHERE world_id = $1 AND district_id = $2', [worldId, plot.district_id]);
    expect(owned1.o).toBe(owned0.o);
    const task = await call('POST', '/api/v1/farm/tasks', { orchardId: r.json().orchardId, type: 'mulching' });
    expect(task.json().error.code).toBe('RESOURCE_BUSY');
    expect((await call('POST', `/api/v1/plots/${plot.id}/renewal`, { technology: 'superintensive' })).json().error.code).toBe('RULE_RETIRED');
    // terreno nudo legacy: completamento con una combinazione ammessa; vivaio e Picual tradizionale rifiutati
    const tpl = await one<{ id: string }>(pool, `SELECT p.id FROM property_catalog p JOIN regions r ON r.id = p.region_id JOIN worlds w ON w.balance_version_id = p.balance_version_id AND w.id = $1
      WHERE r.code = 'andalusia' AND p.land_type = 'empty' LIMIT 1`, [worldId]);
    const bare = await legacyBareLand(built, pool, P.token, { templateId: tpl.id, hectares: 2 }, clock.now());
    expect((await call('POST', '/api/v1/orchards/plant', { plotId: bare.json().plotId, cultivarCode: 'picual', systemCode: 'intensive', age: 2 })).statusCode).toBe(410);
    expect((await call('POST', `/api/v1/plots/${bare.json().plotId}/renewal`, { cultivarCode: 'picual', technology: 'traditional' })).statusCode).toBe(422);
    const done = await call('POST', `/api/v1/plots/${bare.json().plotId}/renewal`, { cultivarCode: 'picual', technology: 'intensive' });
    expect(done.statusCode, done.body).toBe(201);
    expect(done.json().cost).toBe('13000.00');
    expect((await reconcile(pool, P.companyId)).ok).toBe(true);
    expect(await ledgerOk()).toBe(true);
  });

  it('the old fixed-price orchard list and the nursery are retired', async () => {
    expect((await call('GET', '/api/v1/catalog/orchards?regionCode=andalusia&hectares=5&cultivarCode=picual&systemCode=intensive&age=10')).statusCode).toBe(410);
    expect((await call('POST', '/api/v1/orchards/purchase', {})).statusCode).toBe(410);
  });
});
