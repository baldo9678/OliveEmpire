import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadBalance } from '@olive/balance/v3522';
import { drainDue, many, one, v3522, V3522_ENGINE_VERSION, withTx, type Pool } from '@olive/database';
import { VirtualClock } from '@olive/simulation';
import { ctTariffEurHa } from '@olive/simulation/v3522';
import { freshDatabase, auth, uniqueEmail } from './helpers';

/**
 * M03-S06/S07/S08 su PostgreSQL isolato: confronto proprio/CT, agenda, dipendenze reali dei passaggi (DEC-029 per
 * causa), rinnovo I/S, conferimento con conservazione di massa e costo storico, calendario Premium in consultazione.
 * Fixture SQL dichiarate nel punto d'uso. Mondo senza clima (P0-01): il raccolto non è calcolabile.
 */
const reg = loadBalance();
const epoch = new Date('2026-11-30T00:00:00.000Z');
const H = 3_600_000;
let pool: Pool;
let app: Awaited<ReturnType<typeof import('@olive/api').buildApp>>['app'];
let worldId: string;
const clock = new VirtualClock(new Date(epoch.getTime() + 1 * H), { allowVirtual: true });
let seq = 0;
const key = () => `m03s8-${Date.now()}-${++seq}-abcdef`;
const at = (h: number) => new Date(epoch.getTime() + h * H);
const drain = async (h: number) => { for (let i = 0; i < 20; i++) { const r = await drainDue(pool, v3522.handlersV3522({}), { workerId: 'w-s8', now: at(h), leaseSeconds: 60, engineVersion: V3522_ENGINE_VERSION }); if (r.processed === 0) break; } };
interface P { token: string; companyId: string; plotId: string; district: string }
async function player(name: string, district = 'IT-NOCELLARA-01', cultivar = 'Nocellara', tech = 'T'): Promise<P> {
  const r = await app.inject({ method: 'POST', url: '/api/v1/auth/register', payload: { email: uniqueEmail('s8'), password: 'password-sicura-123', displayName: name, timezone: 'Europe/Rome' } });
  const b = r.json() as { token: string; user: { id: string } };
  await app.inject({ method: 'POST', url: '/api/v1/companies', headers: auth(b.token), payload: { name: `Azienda ${name} ${Math.random().toString(36).slice(2, 7)}` } });
  expect((await app.inject({ method: 'POST', url: '/api/v1/onboarding/starter', headers: auth(b.token), payload: { districtId: district, cultivar, tech } })).statusCode).toBe(201);
  const companyId = (await one<{ id: string }>(pool, 'SELECT company_id AS id FROM company_members WHERE user_id = $1', [b.user.id])).id;
  return { token: b.token, companyId, district, plotId: (await one<{ id: string }>(pool, 'SELECT id FROM agri_plots WHERE company_id = $1', [companyId])).id };
}
const post = (p: P, url: string, payload: unknown, k: string | null = key()) => app.inject({ method: 'POST', url, headers: auth(p.token, k ? { 'idempotency-key': k } : {}), payload: payload as Record<string, unknown> });
const get = (p: P, url: string) => app.inject({ method: 'GET', url, headers: auth(p.token) });
const balanced = async (c: string) => (await one<{ d: string }>(pool, 'SELECT (coalesce(sum(debit),0) - coalesce(sum(credit),0))::text AS d FROM journal_lines l JOIN journal_entries e ON e.id = l.entry_id WHERE e.company_id = $1', [c])).d;
const order = async (p: P, sku: string, qtyKg: number) => expect((await post(p, '/api/v1/agronomy/materials/orders', { districtId: p.district, sku, qtyKg, supplierTier: 'locale' })).statusCode).toBe(201);
const buyLand = async (p: P) => (((await post(p, '/api/v1/land/purchases', { districtId: p.district, sku: 'NOCELLARA-T-5-5' })).json()) as { plotId: string }).plotId;

beforeAll(async () => {
  ({ pool } = await freshDatabase('2026-11-23T00:00:00.000Z', { recurring: false }));
  worldId = await v3522.createWorldV3522(pool, { name: 'Mondo 3.5.22 S08', epochAt: epoch, seed: 's8', clockMode: 'virtual' });
  const { configFromEnv, buildApp } = await import('@olive/api');
  ({ app } = await buildApp({ pool, clock, config: { ...configFromEnv({ NODE_ENV: 'test', API_ENGINE: '3.5.22' }), defaultWorldName: 'Mondo 3.5.22 S08', sessionTtlHours: 24 * 30 }, disableOutboxPolling: true }));
});
afterAll(async () => { await app?.close(); await pool?.end(); });

describe('OE-053 / OE-054 — confronto proprio/CT e agenda', () => {
  it('confronto: CT economico/ordinario/rapido a tariffa/ha e mezzi propri a ore; agenda con finestre ordinate e passaggi autorizzati', async () => {
    const p = await player('Confronto');
    const tr = ((await post(p, '/api/v1/agronomy/machines/purchase', { districtId: p.district, machineId: 'AG-TRATTORE-COMPATTO-M' })).json() as { asset: { id: string } }).asset.id;
    const sp = ((await post(p, '/api/v1/agronomy/machines/purchase', { districtId: p.district, machineId: 'AG-CONCIME-M' })).json() as { asset: { id: string } }).asset.id;
    await order(p, 'CO01', 3000); await drain(2); clock.set(at(2));
    const request = { districtId: p.district, plotIds: [p.plotId], mode: 'ct', passes: [{ passId: 'CO01' }], fleet: { concime: [{ tractorId: tr, attachmentId: sp }] } };
    const c = (await post(p, '/api/v1/agronomy/operations/compare', { request }, null)).json() as { alternatives: Array<{ key: string; totalCostEur: string; completesAt: string | null; blocked: unknown }> };
    expect(c.alternatives.map((a) => a.key)).toEqual(['ct_S', 'ct_M', 'ct_L', 'own']);
    expect(c.alternatives.find((a) => a.key === 'ct_M')!.totalCostEur).toBe((ctTariffEurHa(reg, 'concime', 'M', 'T') * 10).toFixed(2));
    expect(Number(c.alternatives.find((a) => a.key === 'own')!.totalCostEur)).toBeLessThan(Number(c.alternatives.find((a) => a.key === 'ct_S')!.totalCostEur));
    expect((await post(p, '/api/v1/agronomy/operations', { kind: 'treatment', request: { ...request, mode: 'own' } })).statusCode).toBe(201);
    const ag = (await get(p, '/api/v1/agronomy/agenda')).json() as { windows: Array<{ passId: string; start: string }>; passes: Array<{ passId: string; status: string; eta: string; resources: string[] }> };
    expect(ag.windows.map((w) => w.start)).toEqual([...ag.windows.map((w) => w.start)].sort());
    expect(ag.windows.some((w) => w.passId === 'HARVEST_OIL')).toBe(true);
    expect(ag.passes[0]).toMatchObject({ passId: 'CO01', status: 'authorized' });
    expect(ag.passes[0]!.resources).toEqual([`machine:${tr}`, `machine:${sp}`]);
  });
});

describe('DEC-029 — dipendenze reali per causa del fallimento', () => {
  it('appezzamento non più di proprietà: bloccati tutti i passaggi successivi su quell’appezzamento, anche di altre autorizzazioni; l’altro appezzamento prosegue', async () => {
    clock.set(at(1));
    const p = await player('CausaAppezzamento');
    const other = await player('Ricevente');
    const p2 = await buyLand(p);
    await order(p, 'CO01', 5000); await order(p, 'CO02', 2000); await drain(1.5); clock.set(at(1.5));
    const A = await post(p, '/api/v1/agronomy/operations', { kind: 'treatment', request: { districtId: p.district, plotIds: [p.plotId, p2], mode: 'ct', passes: [{ passId: 'CO01' }, { passId: 'CO02_A' }] } });
    const B = await post(p, '/api/v1/agronomy/operations', { kind: 'treatment', request: { districtId: p.district, plotIds: [p2], mode: 'ct', passes: [{ passId: 'TR_1' }] } });
    expect([A.statusCode, B.statusCode]).toEqual([201, 201]);
    // fixture: passaggio di proprietà del terreno acquistato (M06 P2P ammesso dal DB) prima dell'avvio dei suoi passaggi
    const first = await one<{ t: Date }>(pool, `SELECT min((segments->0->>'from')::timestamptz) AS t FROM agri_passes WHERE plot_id = $1`, [p2]);
    await drain((first.t.getTime() - epoch.getTime()) / H - 0.01);
    await pool.query('UPDATE agri_plots SET company_id = $1 WHERE id = $2', [other.companyId, p2]);
    await drain(60);
    const rows = await many<{ plot_id: string; pass_id: string; status: string; block_reason: string | null }>(pool, 'SELECT plot_id, pass_id, status, block_reason FROM agri_passes WHERE company_id = $1', [p.companyId]);
    const s = (pl: string, id: string) => rows.find((r) => r.plot_id === pl && r.pass_id === id)!;
    const failed = rows.filter((r) => r.plot_id === p2 && r.status === 'failed');
    expect(failed).toHaveLength(1);
    expect(rows.filter((r) => r.plot_id === p2 && r.status === 'blocked').length).toBe(2);
    expect(rows.filter((r) => r.plot_id === p2 && r.status === 'blocked').every((r) => /appezzamento/.test(r.block_reason!))).toBe(true);
    expect([s(p.plotId, 'CO01').status, s(p.plotId, 'CO02_A').status]).toEqual(['completed', 'completed']);
    expect((await one<{ n: string }>(pool, `SELECT count(*)::text AS n FROM inventory_reservations WHERE company_id = $1 AND state = 'active'`, [p.companyId])).n).toBe('0');
    expect((await one<{ n: string }>(pool, `SELECT count(*)::text AS n FROM cash_reservations WHERE company_id = $1 AND state = 'active'`, [p.companyId])).n).toBe('0');
    expect(await balanced(p.companyId)).toBe('0.00');
  });

  it('materiale perso: bloccati i passaggi con riserva non più attiva sugli stessi lotti; prodotti diversi e riserve integre proseguono', async () => {
    clock.set(at(1));
    const p = await player('CausaMateriale');
    const p2 = await buyLand(p);
    await order(p, 'CO01', 5000); await order(p, 'CO02', 2000); await drain(1.5); clock.set(at(1.5));
    const A = await post(p, '/api/v1/agronomy/operations', { kind: 'treatment', request: { districtId: p.district, plotIds: [p.plotId, p2], mode: 'ct', passes: [{ passId: 'CO01' }, { passId: 'CO02_A' }] } });
    expect(A.statusCode).toBe(201);
    // fixture: il lotto CO01 è perso (riserve CO01 annullate) prima dell'avvio
    await pool.query(`UPDATE inventory_reservations r SET state = 'released' FROM agri_passes a WHERE r.source_id = a.id::text AND a.company_id = $1 AND a.pass_id = 'CO01'`, [p.companyId]);
    await drain(60);
    const rows = await many<{ plot_id: string; pass_id: string; status: string }>(pool, 'SELECT plot_id, pass_id, status FROM agri_passes WHERE company_id = $1 ORDER BY pass_id', [p.companyId]);
    expect(rows.filter((r) => r.pass_id === 'CO01').map((r) => r.status).sort()).toEqual(['blocked', 'failed']);
    expect(rows.filter((r) => r.pass_id === 'CO02_A').map((r) => r.status)).toEqual(['completed', 'completed']);
    expect(await balanced(p.companyId)).toBe('0.00');
    expect(await withTx(pool, (tx) => v3522.inventoryInvariantViolations(tx, p.companyId))).toEqual([]);
  });
});

describe('OE-056 — rinnovo I/S', () => {
  it('preventivo dal Balance, lock dell’appezzamento, capitalizzazione 1510 al completamento, nuova età, idempotenza; T non applicabile', async () => {
    clock.set(at(30));
    const c = await player('Rinnovo', 'IT-CORATINA-01', 'Coratina', 'I');
    const q = (await get(c, `/api/v1/agronomy/plots/${c.plotId}/renewal/quote`)).json() as { quote: { costEur: string; durationRealH: number; ageNow: number; ageAfter: number; blocked: unknown } };
    expect(q.quote).toMatchObject({ costEur: (10 * 8000 * 1).toFixed(2), durationRealH: 2, ageNow: 5, ageAfter: 1, blocked: null });
    const k = key();
    const r1 = await post(c, `/api/v1/agronomy/plots/${c.plotId}/renewal`, { expectedCostEur: q.quote.costEur }, k);
    const r2 = await post(c, `/api/v1/agronomy/plots/${c.plotId}/renewal`, { expectedCostEur: q.quote.costEur }, k);
    expect([r1.statusCode, r2.statusCode]).toEqual([201, 200]);
    expect((await post(c, `/api/v1/agronomy/plots/${c.plotId}/renewal`, {})).statusCode).toBe(422);
    // durante il rinnovo l'appezzamento è bloccato: un trattamento viene pianificato dopo la fine del rinnovo
    const tq = (await post(c, '/api/v1/agronomy/operations/quote', { kind: 'treatment', request: { districtId: c.district, plotIds: [c.plotId], mode: 'ct', passes: [{ passId: 'TR_1' }] } }, null)).json() as { quote: { passes: Array<{ segments: Array<{ from: string }> }> } };
    expect(Date.parse(tq.quote.passes[0]!.segments[0]!.from)).toBeGreaterThanOrEqual(at(32).getTime());
    await drain(32.01);
    const pl = ((await get(c, '/api/v1/land/plots')).json() as { plots: Array<{ biologicalAge: number }> }).plots[0]!;
    expect(pl.biologicalAge).toBe(1);
    expect((await one<{ b: string }>(pool, `SELECT balance::text AS b FROM accounts WHERE company_id = $1 AND code = '1510'`, [c.companyId])).b).toBe('80000.00');
    expect(await balanced(c.companyId)).toBe('0.00');
    const t = await player('RinnovoT');
    expect(((await get(t, `/api/v1/agronomy/plots/${t.plotId}/renewal/quote`)).json() as { quote: { blocked: { code: string } } }).quote.blocked.code).toBe('NOT_APPLICABLE');
  });
});

describe('OE-057 — conferimento: interfaccia verso industria e mercato', () => {
  it('destinazioni M04/M06 non disponibili con motivo; con una destinazione registrata massa e costo storico sono conservati e la qualità decade', async () => {
    const p = await player('Conferimento');
    // fixture di test: lotto di olive fresche raccolto (costo storico 1.234,56 €) nell'area di campo del distretto
    const lot = await withTx(pool, async (tx) => {
      const loc = await v3522.ensureLocation(tx, worldId, p.companyId, p.district, 'field_buffer');
      const l = await one<{ id: string }>(tx, `INSERT INTO inventory_lots(world_id, company_id, location_id, product_code, category_code, unit, quantity, book_value, quality_score, last_quality_at, decay_per_hour, produced_at, cultivar_code, harvest_season, attributes)
        VALUES ($1,$2,$3,'FRESH_OLIVES','oil','kg',1500,1234.56,90,$4,0.013,$4,'Nocellara',1,'{}') RETURNING id`, [worldId, p.companyId, loc, at(30)]);
      await tx.query(`INSERT INTO stock_movements(world_id, company_id, event_id, lot_id, movement_type, quantity, value, quality_at, created_at) VALUES ($1,$2,'fixture-harvest',$3,'harvest',1500,1234.56,90,$4)`, [worldId, p.companyId, l.id, at(30)]);
      await tx.query(`INSERT INTO journal_entries(world_id, company_id, event_id, posting_key, effective_at, description) SELECT $1,$2,'fixture','x',$3,'fixture' WHERE false`, [worldId, p.companyId, at(30)]);
      return l.id;
    });
    clock.set(at(40));
    const f = (await get(p, '/api/v1/agronomy/harvest/fresh')).json() as { lots: Array<{ id: string; qualityNow: string }>; destinations: Array<{ key: string; byDistrict: Record<string, { status: string; reason: string }> }> };
    expect(Number(f.lots[0]!.qualityNow)).toBeCloseTo(90 * Math.exp(-0.013 * 10), 1);
    expect(f.destinations.every((d) => d.byDistrict[p.district]!.status === 'unavailable')).toBe(true);
    const ko = await app.inject({ method: 'POST', url: '/api/v1/agronomy/harvest/deliveries', headers: auth(p.token), payload: { destination: 'own_facility', lotIds: [lot] } });
    expect(ko.statusCode).toBe(409);
    expect(ko.json()).toMatchObject({ error: { code: 'PARAMETER_PENDING' } });
    // destinazione di test registrata come farebbe M04 (fixture: magazzino di stabilimento)
    const destLoc = (await one<{ id: string }>(pool, `INSERT INTO storage_locations(world_id, company_id, type, name, capacity, decay_class, unit) VALUES ($1,$2,'facility_warehouse','Fixture stabilimento',100000,'none','kg') RETURNING id`, [worldId, p.companyId])).id;
    v3522.registerFreshDestination({ key: 'test_facility', label: 'Stabilimento di test', module: 'test', availability: async () => ({ status: 'available', reason: null, locationId: destLoc }) });
    try {
      const r = (await app.inject({ method: 'POST', url: '/api/v1/agronomy/harvest/deliveries', headers: auth(p.token), payload: { destination: 'test_facility', lotIds: [lot] } })).json() as { transfers: Array<{ toLotId: string; kg: string; bookValue: string; qualityAfter: string }> };
      const to = await one<{ quantity: string; book_value: string; quality_score: string; location_id: string }>(pool, 'SELECT quantity::text, book_value::text, quality_score::text, location_id FROM inventory_lots WHERE id = $1', [r.transfers[0]!.toLotId]);
      expect([to.quantity, to.book_value, to.location_id]).toEqual(['1500.000000', '1234.5600', destLoc]);
      expect(Number(to.quality_score)).toBeCloseTo(90 * Math.exp(-0.013 * 10), 3);
      expect((await one<{ quantity: string; status: string }>(pool, 'SELECT quantity::text, status FROM inventory_lots WHERE id = $1', [lot]))).toEqual({ quantity: '0.000000', status: 'depleted' });
      // nessuna scrittura contabile: il trasferimento interno non genera ricavo né costo
      expect((await one<{ n: string }>(pool, `SELECT count(*)::text AS n FROM journal_entries WHERE company_id = $1 AND event_id LIKE 'agri-fresh-transfer:%'`, [p.companyId])).n).toBe('0');
      expect(await withTx(pool, (tx) => v3522.inventoryInvariantViolations(tx, p.companyId))).toEqual([]);
      const again = await app.inject({ method: 'POST', url: '/api/v1/agronomy/harvest/deliveries', headers: auth(p.token), payload: { destination: 'test_facility', lotIds: [lot] } });
      expect(again.statusCode).toBeGreaterThanOrEqual(400);
    } finally { v3522.unregisterFreshDestination('test_facility'); }
  });
});

describe('OE-095 / OE-055 — calendario Premium e storico', () => {
  it('Premium: orizzonte dal Balance, consultazione, nessuna programmazione futura senza abbonamento; storico per annata con gruppi di calibro', async () => {
    const p = await player('Premium');
    const c = (await get(p, '/api/v1/agronomy/agenda/premium')).json() as { horizonDays: number; seasons: unknown[]; entitlement: { status: string; reason: string }; funds: { conflict: boolean } };
    expect(c.horizonDays).toBe(reg.param<number>('clock.premium_schedule_days'));
    expect(c.seasons.length).toBeGreaterThanOrEqual(2);
    expect(c.entitlement.status).toBe('base'); // 3.5.22.14: Premium attivabile solo dall'amministrazione per test
    expect(c.funds.conflict).toBe(false);
    const h = (await get(p, `/api/v1/agronomy/plots/${p.plotId}/history`)).json() as { calibreGroups: Record<string, string>; seasons: unknown[] };
    expect(h.calibreGroups.large).toBe('≤ 160 olive/kg');
    const other = await player('Estraneo');
    expect((await get(other, `/api/v1/agronomy/plots/${p.plotId}/history`)).statusCode).toBe(404);
  });
});
