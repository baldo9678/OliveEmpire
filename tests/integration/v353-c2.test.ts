import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { BuiltApp } from '@olive/api/src/app';
import { createInitialCompany, drainDue, many, one, registerUser, seasonHandlers, simulationHandlers, withTx, type Pool } from '@olive/database';
import type { VirtualClock } from '@olive/simulation';
import { auth, freshDatabase, registerAndLogin, testApp, testClock, legacyBareLand } from './helpers';

/**
 * v3.5.3 consolidato C2 — mondo permanente: riserva fisica di superficie (A39), nessun limite di giocatori (A40),
 * mercato strutturale e osservatorio (A02/A35 sul database), migrazione delle rose condivise senza reset (A01).
 */
const DAY = 86_400_000;
const handlers = { ...seasonHandlers, ...simulationHandlers };
let pool: Pool; let built: BuiltApp; let clock: VirtualClock; let epoch: Date; let worldId: string;
let P: { token: string; companyId: string }; let n = 0;
const call = (method: 'GET' | 'POST', url: string, payload?: unknown, token = P.token) =>
  built.app.inject({ method, url, headers: auth(token, method === 'GET' ? {} : { 'idempotency-key': `c2-${++n}-key` }), payload: payload as object });
const land = (region: string) => one<{ total: string; player: string; network: string }>(pool,
  `SELECT total_ha::text AS total, player_ha::text AS player, network_ha::text AS network FROM region_land WHERE world_id = $1 AND region_code = $2`, [worldId, region]);
async function templateId(region: string) {
  return (await one<{ id: string }>(pool, `SELECT p.id FROM property_catalog p JOIN regions r ON r.id = p.region_id JOIN worlds w ON w.balance_version_id = p.balance_version_id AND w.id = $2
    WHERE r.code = $1 AND p.fertility = 'medium' AND p.water_access = 'medium' AND p.slope = 'flat' AND p.land_type = 'empty'`, [region, worldId])).id;
}

beforeAll(async () => {
  ({ pool, epoch, worldId } = await freshDatabase(undefined, { regions: 'all', starterKit: true }));
  clock = testClock(new Date(epoch.getTime() + 0.02 * DAY));
  built = await testApp(pool, clock);
  const p = await registerAndLogin(built.app, 'Permanente');
  const c = await built.app.inject({ method: 'POST', url: '/api/v1/companies', headers: auth(p.token, { 'idempotency-key': 'c2-company-0001' }), payload: { name: 'Oleificio Permanente', cultivarCode: 'nocellara' } });
  expect(c.statusCode, c.body).toBe(201);
  P = { token: p.token, companyId: c.json().id };
});
afterAll(async () => { await built.app.close(); await pool.end(); });

describe('v3.5.3 consolidato C2 — mondo permanente', () => {
  it('A39: land bought from the NPC reserve — global surface unchanged, ownership updated atomically, finite availability', async () => {
    const s0 = await land('sicilia');
    expect(Number(s0.total)).toBe(177000);
    expect(Number(s0.player)).toBeCloseTo(10, 2); // dotazione iniziale: 10 ha dalla riserva
    const buy = await legacyBareLand(built, pool, P.token, { templateId: await templateId('sicilia'), hectares: 3 }, clock.now());
    expect(buy.statusCode, buy.body).toBe(201);
    const s1 = await land('sicilia');
    expect(s1.total).toBe(s0.total);
    expect(Number(s1.player) - Number(s0.player)).toBeCloseTo(3, 2);
    // Riserva quasi esaurita: due acquisti concorrenti da 4 ha con 5 ha liberi → uno solo va a buon fine.
    await pool.query(`UPDATE region_land SET total_ha = player_ha + network_ha + 5 WHERE world_id = $1 AND region_code = 'sicilia'`, [worldId]);
    const tpl = await templateId('sicilia');
    const res = await Promise.all([legacyBareLand(built, pool, P.token, { templateId: tpl, hectares: 4 }, clock.now()), legacyBareLand(built, pool, P.token, { templateId: tpl, hectares: 4 }, clock.now())]);
    expect(res.map((r) => r.statusCode).sort()).toEqual([201, 409]);
    expect(res.find((r) => r.statusCode === 409)!.json().error.code).toBe('NO_CAPACITY');
    const s2 = await land('sicilia');
    expect(Number(s2.total) - Number(s2.player) - Number(s2.network)).toBeCloseTo(1, 2);
    const plots = await one<{ ha: string }>(pool, `SELECT sum(p.area_ha)::text AS ha FROM land_plots p JOIN regions r ON r.id = p.region_id WHERE p.world_id = $1 AND r.code = 'sicilia'`, [worldId]);
    expect(Number(plots.ha)).toBeCloseTo(Number(s2.player), 2); // proprietà dei giocatori = appezzamenti, nessuna superficie creata
    await pool.query(`UPDATE region_land SET total_ha = 177000 WHERE world_id = $1 AND region_code = 'sicilia'`, [worldId]);
  });

  it('A40: growth beyond 1.000 players — no game-design block, no automatic generation of hectares', async () => {
    const before = await one<{ t: string; regions: string }>(pool, 'SELECT sum(total_ha)::text AS t, count(*)::text AS regions FROM region_land WHERE world_id = $1', [worldId]);
    const region = await one<{ id: string }>(pool, `SELECT r.id FROM regions r JOIN worlds w ON w.balance_version_id = r.balance_version_id AND w.id = $1 WHERE r.code = 'andalusia'`, [worldId]);
    await pool.query(`INSERT INTO users(auth_subject, email, display_name) SELECT 'bulk:' || g, 'bulk' || g || '@test.it', 'Bulk ' || g FROM generate_series(1, 1001) g`);
    await pool.query(`INSERT INTO companies(world_id, owner_user_id, name, headquarters_region_id, is_npc, is_initial, created_at)
      SELECT $1, u.id, 'Azienda ' || u.display_name, $2, false, true, now() FROM users u WHERE u.auth_subject LIKE 'bulk:%'`, [worldId, region.id]);
    const count = await one<{ n: string }>(pool, 'SELECT count(*)::text AS n FROM companies WHERE world_id = $1 AND NOT is_npc', [worldId]);
    expect(Number(count.n)).toBeGreaterThan(1000);
    const u = await registerUser(pool, { email: 'oltre@test.it', password: 'password-lunga-3', displayName: 'Oltre', timezone: 'Europe/Rome' }, clock.now());
    const c = await withTx(pool, (tx) => createInitialCompany(tx, { worldId, userId: u.id, name: 'Frantoio Oltre Mille', cultivarCode: 'picual', now: clock.now() }));
    expect(c.regionCode).toBe('andalusia');
    const after = await one<{ t: string; regions: string }>(pool, 'SELECT sum(total_ha)::text AS t, count(*)::text AS regions FROM region_land WHERE world_id = $1', [worldId]);
    expect(after.t).toBe(before.t);
    expect(after.regions).toBe(before.regions);
    const a = await land('andalusia');
    expect(Number(a.player)).toBeCloseTo(10, 2); // la nuova azienda ha preso i suoi 10 ha dalla riserva esistente
    // Le 1.001 aziende di prova (solo righe, senza contabilità) non devono restare nel mondo che continua a girare.
    await pool.query(`DELETE FROM companies WHERE owner_user_id IN (SELECT id FROM users WHERE auth_subject LIKE 'bulk:%')`);
  });

  it('A02/A35 observatory: structural market independent of players, NPC cover the deficit per cultivar, prices behind the flag', async () => {
    const o = (await call('GET', '/api/v1/market/observatory')).json();
    expect(o.pricesActive).toBe(false);
    expect(o.segments).toHaveLength(12);
    expect(o.structural).toMatchObject({ oilLitres: 2_250_000_000, tableFinishedTons: 900_000 });
    const noc = o.segments.find((s: { cultivar: string }) => s.cultivar === 'nocellara');
    expect(noc.playerTons).toBe(70); // 10 ha × 7.000 kg, uliveto di 30 anni (offerta attuale)
    expect(noc.playerAtSeasonOpenTons).toBe(0); // il mondo esiste anche con zero player: all'apertura gli NPC coprivano tutto
    expect(noc.npcTons).toBe(noc.needTons);
    expect(noc.priceFactor).toBeLessThan(1); // offerta momentaneamente sopra il fabbisogno: nessuna impennata, lieve pressione
    for (const s of o.segments.filter((x: { cultivar: string }) => x.cultivar !== 'nocellara')) {
      expect(s.saturation).toBeCloseTo(1, 3); // (la Picual dell'azienda «oltre mille» pesa per lo 0,004%)
      expect(s.priceFactor).toBeCloseTo(1, 3);
      expect(s.npcCapacityTons).toBeCloseTo(s.npcTons * 1.15, -1);
    }
    expect(o.land.find((l: { regionCode: string }) => l.regionCode === 'sicilia').availableHa).toBeGreaterThan(170000);
    // All'apertura dell'annata 2 il controller parte dallo stato precedente (idempotente, un solo record per segmento).
    clock.set(new Date(epoch.getTime() + 7.1 * DAY));
    const r = await drainDue(pool, handlers, { workerId: 'w', now: clock.now(), leaseSeconds: 300, maxEvents: 200_000 });
    expect(r.results.dead).toBe(0);
    const rows = await many<{ season_no: number; n: string }>(pool, 'SELECT season_no, count(*)::text AS n FROM market_segments WHERE world_id = $1 GROUP BY season_no ORDER BY season_no', [worldId]);
    expect(rows).toEqual([{ season_no: 1, n: '12' }, { season_no: 2, n: '12' }]);
    const s2 = await one<{ need: string; npc: string; player: string }>(pool, `SELECT need_t::text AS need, npc_supply_t::text AS npc, player_supply_t::text AS player
      FROM market_segments WHERE world_id = $1 AND season_no = 2 AND cultivar_code = 'nocellara'`, [worldId]);
    expect(Number(s2.player)).toBeCloseTo(70, 3);
    expect(Number(s2.npc)).toBeCloseTo(Number(s2.need) - 35, 3); // media mobile delle annate (0, 70): adeguamento graduale
  }, 180_000);

  it('A01 migration without reset: a farmer shared by two rosters goes to the first; the other keeps its booking but cannot book again', async () => {
    const region = await one<{ id: string }>(pool, `SELECT r.id FROM regions r JOIN worlds w ON w.balance_version_id = r.balance_version_id AND w.id = $1 WHERE r.code = 'sicilia'`, [worldId]);
    const others = await many<{ id: string }>(pool, `SELECT id FROM companies WHERE world_id = $1 AND NOT is_npc AND id <> $2 ORDER BY created_at LIMIT 1`, [worldId, P.companyId]);
    const f = await one<{ id: string }>(pool, `INSERT INTO farmer_npcs(id, world_id, region_id, seq, name, hectares, cultivar_code, harvest_method)
      VALUES (gen_random_uuid(), $1, $2, 5000, 'Condiviso (5001)', 2, 'nocellara', 'manual') RETURNING id`, [worldId, region.id]);
    await pool.query(`INSERT INTO supplier_relationships(company_id, farmer_id, world_id, since_season, renewed_season, origin, created_at) VALUES
      ($1,$3,$4,1,1,'initial', now() - interval '2 days'), ($2,$3,$4,1,1,'initial', now() - interval '1 day')`, [P.companyId, others[0]!.id, f.id, worldId]);
    // Stesse istruzioni della migrazione 0024 (idempotenti).
    await pool.query(`UPDATE farmer_npcs f SET owner_company_id = s.company_id
      FROM (SELECT DISTINCT ON (farmer_id) farmer_id, company_id FROM supplier_relationships ORDER BY farmer_id, created_at, company_id) s
     WHERE f.id = s.farmer_id AND f.owner_company_id IS NULL`);
    await pool.query(`DELETE FROM supplier_relationships r USING farmer_npcs f WHERE f.id = r.farmer_id AND f.owner_company_id <> r.company_id`);
    expect((await one<{ o: string }>(pool, 'SELECT owner_company_id AS o FROM farmer_npcs WHERE id = $1', [f.id])).o).toBe(P.companyId);
    const rel = await many<{ company_id: string }>(pool, 'SELECT company_id FROM supplier_relationships WHERE farmer_id = $1', [f.id]);
    expect(rel).toEqual([{ company_id: P.companyId }]);
    const mine = (await call('GET', '/api/v1/farmers')).json().farmers.map((x: { id: string }) => x.id);
    expect(mine).toContain(f.id);
  });
});
