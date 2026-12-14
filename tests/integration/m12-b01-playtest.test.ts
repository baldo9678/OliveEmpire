/**
 * M12-B01 — regressione del primo playtesting (Nocellara del Belice, impianto tradizionale, agricoltore puro).
 * P0-A: finestre di raccolta esposte nella cartella; raccolta da mensa autorizzabile senza alcun impianto proprio dentro la finestra
 *       normativa [96,134] h; chiusa dopo; anteprima della classificazione per calibro coerente con il raccolto effettivo.
 * P0-B: conferimento interno bloccato con motivo senza sede; con sede CR + silos conferimento lotto per lotto con massa e valore
 *       conservati, nessuna duplicazione (ripetizione rifiutata), ingresso nella coda della crivellatura.
 * P0-E: raccolto = lotti + scarto di cernita (tranche); riconciliazione contabile.
 * Soglie e finestre lette dal Balance, mai ridefinite qui.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { drainDue, many, one, v3522, V3522_ENGINE_VERSION, type Pool } from '@olive/database';
import { loadBalance } from '@olive/balance/v3522';
import { cultivarHarvestWindows } from '@olive/simulation/v3522';
import { VirtualClock } from '@olive/simulation';
import { randomUUID } from 'node:crypto';
import { freshDatabase, auth, uniqueEmail } from './helpers';

const reg = loadBalance(); const epoch = new Date('2026-11-30T00:00:00.000Z'); const H = 3_600_000; const D = 'IT-NOCELLARA-01';
const win = cultivarHarvestWindows(reg, 'Nocellara');
let pool: Pool; let worldId: string; let app: Awaited<ReturnType<typeof import('@olive/api').buildApp>>['app'];
const clock = new VirtualClock(new Date(epoch.getTime() + H), { allowVirtual: true });
const at = (h: number) => new Date(epoch.getTime() + h * H);
const goTo = async (h: number) => { for (let i = 0; i < 5000; i++) { const r = await drainDue(pool, v3522.handlersV3522({}), { workerId: 'pt', now: at(h), leaseSeconds: 60, engineVersion: V3522_ENGINE_VERSION }); if (r.processed === 0) break; } clock.set(at(h)); };
let token = ''; let companyId = ''; let plot = '';
const get = async (url: string) => app.inject({ method: 'GET', url, headers: auth(token) });
const post = async (url: string, payload: unknown, idem = false) => app.inject({ method: 'POST', url, headers: { ...auth(token), ...(idem ? { 'idempotency-key': randomUUID() } : {}) }, payload: payload as object });
const harvestReq = { districtId: D, plotIds: [] as string[], method: 'manual', destination: 'table', mode: 'own', workers: 10 };
type Pass = { status: string; reason: string | null; passId: string; detail: { kgTarget?: number; expectedSplit?: { tableLarge: number; tableMedium: number; tableSmall: number; oil: number; reject: number } } };

beforeAll(async () => {
  ({ pool } = await freshDatabase('2026-11-23T00:00:00.000Z', { recurring: false }));
  worldId = await v3522.createWorldV3522(pool, { name: 'b01-playtest', epochAt: epoch, seed: 'b01', clockMode: 'virtual', climateMode: 'synthetic_test' });
  const { configFromEnv, buildApp } = await import('@olive/api');
  ({ app } = await buildApp({ pool, clock, config: { ...configFromEnv({ NODE_ENV: 'test', API_ENGINE: '3.5.22' }), defaultWorldName: 'b01-playtest' }, disableOutboxPolling: true }));
  const r = (await app.inject({ method: 'POST', url: '/api/v1/auth/register', payload: { email: uniqueEmail('b01'), password: 'password-sicura-123', displayName: 'Playtester', timezone: 'Europe/Rome' } })).json() as { token: string; user: { id: string } };
  token = r.token;
  expect((await post('/api/v1/companies', { name: 'Tenuta Belice' })).statusCode).toBeLessThan(300);
  expect((await post('/api/v1/onboarding/starter', { districtId: D, cultivar: 'Nocellara', tech: 'T' })).statusCode).toBeLessThan(300);
  const p = await one<{ id: string; company_id: string }>(pool, `SELECT p.id, p.company_id FROM agri_plots p JOIN company_members m ON m.company_id = p.company_id WHERE m.user_id = $1`, [r.user.id]);
  plot = p.id; companyId = p.company_id; harvestReq.plotIds = [plot];
}, 300000);
afterAll(async () => { await app?.close(); await pool?.end(); });

describe('M12-B01 playtest — agricoltore puro Nocellara', () => {
  it('P0-A: la cartella espone le finestre normative e il loro stato', async () => {
    expect(win.table).not.toBeNull();
    await goTo(win.table![0] - 10);
    let f = (await get(`/api/v1/agronomy/plots/${plot}`)).json() as { harvestWindows: { table: { fromH: number; toH: number; status: string }; oil: { fromH: number; toH: number; status: string } } };
    expect(f.harvestWindows.table).toMatchObject({ fromH: win.table![0], toH: win.table![1], status: 'not_yet' });
    expect(f.harvestWindows.oil).toMatchObject({ fromH: win.oil[0], toH: win.oil[1], status: 'not_yet' });
    await goTo(win.table![0] + 4);
    f = (await get(`/api/v1/agronomy/plots/${plot}`)).json() as typeof f;
    expect(f.harvestWindows.table.status).toBe('open');
  }, 600000);

  it('P0-A: raccolta da mensa senza impianti propri, anteprima per calibro e massa conservata', async () => {
    const sites = await many(pool, 'SELECT id FROM ind_sites WHERE company_id = $1', [companyId]);
    expect(sites).toHaveLength(0); // agricoltore puro
    const q = (await post('/api/v1/agronomy/operations/quote', { kind: 'harvest', request: harvestReq })).json() as { quote: { blocked: unknown; quoteToken: string; passes: Pass[] } };
    expect(q.quote.blocked).toBeNull();
    const pass = q.quote.passes[0]!;
    expect(pass).toMatchObject({ status: 'planned', passId: 'HARVEST_TABLE' });
    const e = pass.detail.expectedSplit!;
    expect(e).toBeTruthy();
    expect(e.tableLarge + e.tableMedium + e.tableSmall + e.oil + e.reject).toBeCloseTo(pass.detail.kgTarget!, 3);
    const ok = await app.inject({ method: 'POST', url: '/api/v1/agronomy/operations', headers: { ...auth(token), 'Idempotency-Key': randomUUID() }, payload: { kind: 'harvest', request: harvestReq, quoteToken: q.quote.quoteToken, acceptPartial: false } });
    expect(ok.statusCode, ok.body).toBeLessThan(300);
    await goTo(win.table![0] + 30);
    const pr = await one<{ status: string }>(pool, `SELECT status FROM agri_passes WHERE plot_id = $1 AND pass_id = 'HARVEST_TABLE'`, [plot]);
    expect(pr.status).toBe('completed');
    const t = await one<{ kg: string; rej: string; tab: string }>(pool, `SELECT sum(kg)::text kg, sum(reject)::text rej, sum(table_large + table_medium + table_small)::text tab FROM agri_harvest_tranches WHERE plot_id = $1`, [plot]);
    const lots = await one<{ kg: string; tab: string }>(pool, `SELECT sum(l.quantity)::text kg, coalesce(sum(l.quantity) FILTER (WHERE l.category_code LIKE 'table_%'), 0)::text tab
      FROM inventory_lots l JOIN storage_locations s ON s.id = l.location_id WHERE l.company_id = $1 AND l.product_code = 'FRESH_OLIVES' AND s.type = 'field_buffer'`, [companyId]);
    const seasonKg = Number((await one<{ harvested_kg: string }>(pool, 'SELECT harvested_kg::text FROM agri_plot_seasons WHERE plot_id = $1 AND season_no = 1', [plot])).harvested_kg);
    expect(Number(t.kg)).toBeCloseTo(seasonKg, 4);
    expect(Number(lots.kg) + Number(t.rej)).toBeCloseTo(seasonKg, 3); // raccolto = lotti in campo + scarto di cernita
    expect(Number(lots.tab)).toBeCloseTo(Number(t.tab), 3);
    expect(Number(lots.tab)).toBeGreaterThan(0);
  }, 900000);

  it('P0-A: residuo ricalcolato entro la finestra; dopo la finestra la raccolta da mensa è rifiutata con motivo (soglie invariate)', async () => {
    const seasonKg = Number((await one<{ harvested_kg: string }>(pool, 'SELECT harvested_kg::text FROM agri_plot_seasons WHERE plot_id = $1 AND season_no = 1', [plot])).harvested_kg);
    let q = (await post('/api/v1/agronomy/operations/quote', { kind: 'harvest', request: harvestReq })).json() as { quote: { passes: Pass[] } };
    const p0 = q.quote.passes[0]!; // la resa è dinamica (peso dei frutti): può restare un residuo raccoglibile nella finestra
    if (p0.status === 'planned') expect(p0.detail.kgTarget!).toBeLessThan(0.15 * seasonKg);
    await goTo(win.table![1] + 1);
    q = (await post('/api/v1/agronomy/operations/quote', { kind: 'harvest', request: harvestReq })).json() as typeof q;
    expect(q.quote.passes[0]).toMatchObject({ status: 'excluded' });
    expect(q.quote.passes[0]!.reason).toMatch(/Finestra di raccolta chiusa/);
  }, 600000);

  it('P0-B: senza sede il conferimento interno è bloccato con motivo; con CR + silos i lotti entrano in coda conservando massa e valore', async () => {
    const fresh = (await get('/api/v1/agronomy/harvest/fresh')).json() as { lots: Array<{ id: string; kg: string; category: string; bookValueEur: string }>; destinations: Array<{ key: string; byDistrict: Record<string, { status: string; reason: string | null }> }> };
    const own = fresh.destinations.find((d) => d.key === 'own_facility')!;
    expect(own.byDistrict[D]).toMatchObject({ status: 'unavailable' });
    expect(own.byDistrict[D]!.reason).toMatch(/stabilimento/i);
    const table = fresh.lots.filter((l) => l.category.startsWith('table_'));
    expect(table.length).toBeGreaterThan(0);
    const blocked = await post('/api/v1/agronomy/harvest/deliveries', { destination: 'own_facility', lotIds: [table[0]!.id] });
    expect(blocked.statusCode).toBeGreaterThanOrEqual(400);

    const rent = await post('/api/v1/industry/sites/rent', { districtId: D, level: 1 }, true);
    expect(rent.statusCode, rent.body).toBe(201);
    const site = (rent.json() as { siteId: string }).siteId;
    for (const [path, body] of [['machines', { family: 'CR', level: 1 }], ['tanks', { kind: 'silo_block', level: 1 }]] as const) {
      const r = await post(`/api/v1/industry/sites/${site}/${path}`, body, true); expect(r.statusCode, r.body).toBe(201);
    }
    const before = table.reduce((s, l) => s + Number(l.kg), 0); const valBefore = table.reduce((s, l) => s + Number(l.bookValueEur), 0);
    for (const l of table) { const r = await post('/api/v1/agronomy/harvest/deliveries', { destination: 'own_facility', lotIds: [l.id] }); expect(r.statusCode, r.body).toBe(200); }
    const tr = await one<{ kg: string; v: string; n: string }>(pool, `SELECT sum(kg)::text kg, sum(book_value)::text v, count(*)::text n FROM agri_fresh_transfers WHERE company_id = $1`, [companyId]);
    expect(Number(tr.n)).toBe(table.length);
    expect(Number(tr.kg)).toBeCloseTo(before, 5);
    expect(Number(tr.v)).toBeCloseTo(valBefore, 1);
    const again = await post('/api/v1/agronomy/harvest/deliveries', { destination: 'own_facility', lotIds: [table[0]!.id] });
    expect(again.statusCode).toBeGreaterThanOrEqual(400); // lotto esaurito: nessuna duplicazione
    const queued = await one<{ kg: string }>(pool, `SELECT coalesce(sum(l.quantity), 0)::text kg FROM agri_fresh_transfers t JOIN inventory_lots l ON l.id = t.to_lot_id WHERE t.company_id = $1`, [companyId]);
    expect(Number(queued.kg)).toBeLessThanOrEqual(before + 1e-6);
    const recon = (await get('/api/v1/finance/reconciliation')).json() as { checks: Array<{ ok: boolean; key?: string }> };
    expect(recon.checks.filter((c) => !c.ok)).toEqual([]);
  }, 600000);
});
