import { v355 } from '@olive/balance';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { freshDecay, npcDemand } from '@olive/balance';
const channels = npcDemand.channels;
import type { BuiltApp } from '@olive/api/src/app';
import { drainDue, many, one, seasonHandlers, simulationHandlers, snapshotFreshDecayV353, withTx, type Pool } from '@olive/database';
import type { VirtualClock } from '@olive/simulation';
import { auth, freshDatabase, registerAndLogin, testApp, testClock, legacyBareLand } from './helpers';

/**
 * v3.5.3 M2 — integrazione nel gioco: fresco (A05/A06 coefficiente per metodo, fotografia all'attivazione),
 * compatibilità impianti (A24), mercato terreni (A25), cultivar legacy (A27), partenza per cultivar, pagamenti dei clienti (A19/A20).
 */
const DAY = 86_400_000;
const handlers = { ...seasonHandlers, ...simulationHandlers };
let pool: Pool; let built: BuiltApp; let clock: VirtualClock; let epoch: Date; let worldId: string;
let S: { token: string; companyId: string }; let T: { token: string; companyId: string };
let n = 0;
const post = (token: string, url: string, payload: unknown = {}) =>
  built.app.inject({ method: 'POST', url, headers: auth(token, { 'idempotency-key': `v353m2-${++n}` }), payload: payload as object });
const get = (token: string, url: string) => built.app.inject({ method: 'GET', url, headers: auth(token) });
async function advanceTo(days: number) {
  const target = new Date(epoch.getTime() + days * DAY);
  clock.set(target);
  const r = await drainDue(pool, handlers, { workerId: 'w', now: target, leaseSeconds: 300, maxEvents: 100_000 });
  expect(r.results.dead).toBe(0);
}
async function company(name: string, start: { regionCode?: string; cultivarCode?: string }) {
  const p = await registerAndLogin(built.app, name);
  const c = await built.app.inject({ method: 'POST', url: '/api/v1/companies', headers: auth(p.token, { 'idempotency-key': `co-${name}` }), payload: { name, ...start } });
  expect(c.statusCode, c.body).toBe(201);
  return { token: p.token, companyId: c.json().id as string };
}
async function templateId(region: string, fertility: string, water: string, slope: string) {
  return (await one<{ id: string }>(pool, `SELECT p.id FROM property_catalog p JOIN regions r ON r.id = p.region_id JOIN worlds w ON w.balance_version_id = p.balance_version_id
    WHERE r.code = $1 AND p.fertility = $2 AND p.water_access = $3 AND p.slope = $4 AND p.land_type = 'empty'`, [region, fertility, water, slope])).id;
}

beforeAll(async () => {
  ({ pool, epoch, worldId } = await freshDatabase('2026-11-23T00:00:00.000Z', { regions: 'all', starterKit: true }));
  clock = testClock(new Date(epoch.getTime() + 0.02 * DAY));
  built = await testApp(pool, clock);
  S = await company('Siciliana', { regionCode: 'sicilia' });
  T = await company('Cretese', { cultivarCode: 'tsounati' });
});
afterAll(async () => { await built.app.close(); await pool.end(); });

describe('v3.5.3 M2 — fresco, cultivar, impianti, terreni, pagamenti', () => {
  it('Partenza per cultivar: sede nella regione dove la cultivar è predominante; legacy e regioni non vocate rifiutate', async () => {
    const hq = await one<{ code: string }>(pool, 'SELECT r.code FROM companies c JOIN regions r ON r.id = c.headquarters_region_id WHERE c.id = $1', [T.companyId]);
    expect(hq.code).toBe('creta');
    const o = await one<{ code: string; region: string }>(pool, `SELECT cv.code, r.code AS region FROM orchards o JOIN cultivars cv ON cv.id = o.cultivar_id
      JOIN land_plots p ON p.id = o.plot_id JOIN regions r ON r.id = p.region_id WHERE o.company_id = $1`, [T.companyId]);
    expect(o).toEqual({ code: 'tsounati', region: 'creta' });
    const A = await company('Alentejana', { cultivarCode: 'arbequina', regionCode: 'alentejo' });
    expect((await one<{ code: string }>(pool, 'SELECT r.code FROM companies c JOIN regions r ON r.id = c.headquarters_region_id WHERE c.id = $1', [A.companyId])).code).toBe('alentejo');
    const bad = async (name: string, payload: object) => {
      const p = await registerAndLogin(built.app, name);
      return built.app.inject({ method: 'POST', url: '/api/v1/companies', headers: auth(p.token, { 'idempotency-key': `co-${name}` }), payload: { name, ...payload } });
    };
    expect((await bad('Fuori zona', { cultivarCode: 'nocellara', regionCode: 'andalusia' })).json().error.code).toBe('REGION_NOT_AVAILABLE');
    expect((await bad('Legacy Uno', { cultivarCode: 'lecciana' })).statusCode).toBe(422);
    expect((await bad('Tunisi Due', { regionCode: 'tunisia' })).json().error.code).toBe('REGION_NOT_AVAILABLE');
  });

  it('A27: Chemlali, Biancolilla e Lecciana legacy non si piantano, non si comprano, non si convocano; nessun relabel', async () => {
    const land = await legacyBareLand(built, pool, T.token, { templateId: await templateId('creta', 'medium', 'medium', 'flat'), hectares: 1 }, clock.now());
    expect(land.statusCode, land.body).toBe(201);
    // v3.5.5: niente vivaio né listino storico; neanche il completamento del terreno nudo accetta le cultivar legacy.
    for (const cultivarCode of ['chemlali', 'biancolilla', 'lecciana']) {
      const plant = await post(T.token, `/api/v1/plots/${land.json().plotId}/renewal`, { cultivarCode, technology: 'traditional' });
      expect(plant.statusCode).toBe(422);
    }
    expect(v355.landCategories.some((c) => ['chemlali', 'biancolilla', 'lecciana'].includes(c.cultivar))).toBe(false);
    const region = await one<{ id: string }>(pool, `SELECT r.id FROM regions r JOIN worlds w ON w.balance_version_id = r.balance_version_id WHERE w.id = $1 AND r.code = 'creta'`, [worldId]);
    await withTx(pool, (tx) => tx.query(`INSERT INTO farmer_npcs(id, world_id, region_id, seq, name, hectares, cultivar_code, harvest_method)
      VALUES (gen_random_uuid(), $1, $2, 999, 'Legacy (999)', 4, 'biancolilla', 'manual')`, [worldId, region.id]));
    const list = (await get(T.token, '/api/v1/farmers')).json();
    const farmers = (list.farmers ?? list) as Array<{ cultivarCode: string }>;
    expect(farmers.length).toBeGreaterThan(0);
    expect(farmers.some((f) => ['chemlali', 'biancolilla', 'lecciana'].includes(f.cultivarCode))).toBe(false);
    const legacy = await one<{ id: string; cultivar_code: string }>(pool, `SELECT id, cultivar_code FROM farmer_npcs WHERE world_id = $1 AND seq = 999`, [worldId]);
    expect(legacy.cultivar_code).toBe('biancolilla');
    const fac = await post(T.token, '/api/v1/facilities', { regionCode: 'creta', buildingCode: 'agri_shed', coveredM2: 80, storageM2: 40 });
    const book = await post(T.token, `/api/v1/farmers/${legacy.id}/bookings`, { facilityId: fac.json().facilityId, categories: 'oil' });
    expect([404, 410]).toContain(book.statusCode);
  });

  it('A24: Nocellara solo tradizionale; intensivo/superintensivo solo olio; Koroneiki superintensiva ammessa', async () => {
    const land = await legacyBareLand(built, pool, S.token, { templateId: await templateId('sicilia', 'medium', 'high', 'flat'), hectares: 2 }, clock.now());
    expect(land.statusCode, land.body).toBe(201);
    const plotId = land.json().plotId;
    // v3.5.5: le combinazioni ammesse valgono anche per il completamento di un terreno nudo legacy (18 combinazioni).
    for (const technology of ['intensive', 'superintensive']) {
      const r = await post(S.token, `/api/v1/plots/${plotId}/renewal`, { cultivarCode: 'nocellara', technology });
      expect(r.statusCode).toBe(422);
    }
    expect((await post(S.token, `/api/v1/plots/${plotId}/irrigation`)).statusCode).toBe(201);
    const ok = await post(S.token, `/api/v1/plots/${plotId}/renewal`, { cultivarCode: 'koroneiki', technology: 'superintensive' });
    expect(ok.statusCode, ok.body).toBe(201);
    // v3.5.5 §3: 2 ha × 12.000 €/ha × 1,00 (Koroneiki), nessun prezzo per pianta.
    expect(ok.json().cost).toBe('24000.00');
  });

  it('A25 (superato dalla v3.5.5): il listino storico degli uliveti è ritirato; I/S radicati si comprano per categoria', async () => {
    const r = await post(S.token, '/api/v1/orchards/purchase', { templateId: await templateId('sicilia', 'medium', 'medium', 'flat'), hectares: 1, cultivarCode: 'coratina', systemCode: 'intensive', age: 10 });
    expect(r.statusCode).toBe(410);
    expect(v355.landCategories.some((c) => c.id === 'LAND:coratina:I:5:M')).toBe(true);
  });

  it('A05/A06: il lotto fresco nasce col k del metodo; i lotti col vecchio k vengono fotografati una sola volta', async () => {
    const wh = await one<{ id: string }>(pool, `SELECT id FROM storage_locations WHERE company_id = $1 AND type = 'field_buffer' LIMIT 1`, [S.companyId]);
    const mk = (method: string, decay: number, hoursAgo: number) => withTx(pool, async (tx) => (await one<{ id: string }>(tx,
      `INSERT INTO inventory_lots(world_id, company_id, location_id, product_code, category_code, unit, quantity, book_value, quality_score, last_quality_at,
         decay_per_hour, attributes, produced_at, cultivar_code, harvest_season) VALUES ($1,$2,$3,'olive_fresh','oil','kg',100,100,90, now() - make_interval(hours => $4), $5, $6, now(), 'nocellara', 1) RETURNING id`,
      [worldId, S.companyId, wh.id, hoursAgo, decay, JSON.stringify({ method })])).id);
    const legacy = await mk('assisted', 0.030, 10);
    const fresh = await mk('manual', 0.010, 10);
    const first = await withTx(pool, (tx) => snapshotFreshDecayV353(tx, worldId));
    expect(first).toBe(1);
    const l = await one<{ q: string; k: string }>(pool, 'SELECT quality_score AS q, decay_per_hour AS k FROM inventory_lots WHERE id = $1', [legacy]);
    expect(Number(l.q)).toBeCloseTo(90 * Math.exp(-0.30), 1); // 10 h col vecchio k fino all'attivazione
    expect(Number(l.k)).toBeCloseTo(0.010 * freshDecay.damageMultiplier.assisted!, 6);
    expect(await withTx(pool, (tx) => snapshotFreshDecayV353(tx, worldId))).toBe(0); // idempotente
    const f = await one<{ q: string }>(pool, 'SELECT quality_score AS q FROM inventory_lots WHERE id = $1', [fresh]);
    expect(Number(f.q)).toBe(90); // i lotti nuovi non vengono toccati
  });

  it('A05: raccolta reale manuale — k 0,010 sul lotto; Q96 dopo 24 h ≈ 75,52 col coefficiente del lotto', async () => {
    const orchard = (await one<{ id: string }>(pool, `SELECT o.id FROM orchards o JOIN cultivars cv ON cv.id = o.cultivar_id WHERE o.company_id = $1 AND cv.code = 'nocellara'`, [S.companyId])).id;
    await advanceTo(4.05);
    const start = await post(S.token, '/api/v1/farm/tasks', { orchardId: orchard, type: 'harvest', method: 'manual', destination: 'table', quantityKg: 2000, crew: 20 });
    expect(start.statusCode, start.body).toBe(201);
    await advanceTo(4.05 + 2 / 24);
    const lot = await one<{ k: string }>(pool, `SELECT decay_per_hour AS k FROM inventory_lots WHERE company_id = $1 AND product_code = 'olive_fresh' AND attributes->>'method' = 'manual' ORDER BY produced_at DESC LIMIT 1`, [S.companyId]);
    expect(Number(lot.k)).toBeCloseTo(0.010, 6);
    expect(96 * Math.exp(-Number(lot.k) * 24)).toBeCloseTo(75.52, 2);
  });

  it('A19/A20: commesse nuove con incasso alla partenza, GDO +72 h', async () => {
    expect(channels.find((c) => c.code === 'gdo')!.paymentHours).toEqual([72, 72]);
    for (const c of channels.filter((x) => x.code !== 'gdo')) expect(c.paymentHours).toEqual([0, 0]);
    await advanceTo(4.3);
    const rows = await many<{ channel: string; payment_hours: number }>(pool, 'SELECT DISTINCT channel, payment_hours FROM npc_purchase_orders WHERE world_id = $1', [worldId]);
    expect(rows.length).toBeGreaterThan(0);
    for (const r of rows) expect(r.payment_hours).toBe(r.channel === 'gdo' ? 72 : 0);
  });
});
