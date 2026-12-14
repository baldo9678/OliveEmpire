/**
 * M12-B02 §6 — Riproduzione separata del primo playtesting (Nocellara del Belice, impianto tradizionale, 10 ha starter),
 * clima sintetico di test, nessuna modifica di soglie o finestre:
 *  A. trattamento agronomico insufficiente (nessuna concimazione, nessuna irrigazione) → peso medio vicino a 2,6 g;
 *  B. concimazione CO01–CO04 e irrigazione → peso medio compatibile con la raccolta da mensa (riferimento proprietario 6,86 g).
 * Verifica: finestre effettive dalla cartella, destinazione «mensa» selezionabile nella finestra, classificazione per calibro.
 * Risultati in docs/M12_B02_Playtest_AB.json. Il peso medio unitario (g) non va confuso con i kg raccolti.
 */
import { writeFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { drainDue, many, one, v3522, V3522_ENGINE_VERSION, type Pool } from '@olive/database';
import { loadBalance } from '@olive/balance/v3522';
import { cultivarHarvestWindows, plantsPerHa, recommendedKgPerPlant } from '@olive/simulation/v3522';
import { VirtualClock } from '@olive/simulation';
import { randomUUID } from 'node:crypto';
import { freshDatabase, auth, uniqueEmail } from './helpers';

const reg = loadBalance(); const epoch = new Date('2026-11-30T00:00:00.000Z'); const H = 3_600_000; const D = 'IT-NOCELLARA-01';
const win = cultivarHarvestWindows(reg, 'Nocellara');
let pool: Pool; let worldId: string; let app: Awaited<ReturnType<typeof import('@olive/api').buildApp>>['app'];
const clock = new VirtualClock(new Date(epoch.getTime() + 0.25 * H), { allowVirtual: true });
const at = (h: number) => new Date(epoch.getTime() + h * H);
const hNow = () => (clock.now().getTime() - epoch.getTime()) / H;
const goTo = async (h: number) => { for (let t = hNow(); t < h;) { t = Math.min(h, t + 6); for (let i = 0; i < 4000; i++) { const r = await drainDue(pool, v3522.handlersV3522({}), { workerId: 'ab', now: at(t), leaseSeconds: 60, engineVersion: V3522_ENGINE_VERSION }); if (r.processed === 0) break; } clock.set(at(t)); } };
interface Co { name: 'A' | 'B'; token: string; companyId: string; plotId: string; ha: number }
const cos: Co[] = [];
const post = (c: Co, url: string, payload: unknown, idem = true) => app.inject({ method: 'POST', url, headers: auth(c.token, idem ? { 'idempotency-key': randomUUID() } : {}), payload: payload as Record<string, unknown> });
const out: Record<string, unknown> = { windows: win };

beforeAll(async () => {
  ({ pool } = await freshDatabase('2026-11-23T00:00:00.000Z', { recurring: false }));
  worldId = await v3522.createWorldV3522(pool, { name: 'b02-ab', epochAt: epoch, seed: 'b02-ab', clockMode: 'virtual', climateMode: 'synthetic_test' });
  const { configFromEnv, buildApp } = await import('@olive/api');
  ({ app } = await buildApp({ pool, clock, config: { ...configFromEnv({ NODE_ENV: 'test', API_ENGINE: '3.5.22' }), defaultWorldName: 'b02-ab' }, disableOutboxPolling: true }));
  for (const name of ['A', 'B'] as const) {
    const r = (await app.inject({ method: 'POST', url: '/api/v1/auth/register', payload: { email: uniqueEmail(`ab${name}`), password: 'password-sicura-123', displayName: `Playtest ${name}`, timezone: 'Europe/Rome' } })).json() as { token: string; user: { id: string } };
    await app.inject({ method: 'POST', url: '/api/v1/companies', headers: auth(r.token), payload: { name: `Tenuta ${name} ${randomUUID().slice(0, 4)}` } });
    expect((await app.inject({ method: 'POST', url: '/api/v1/onboarding/starter', headers: auth(r.token), payload: { districtId: D, cultivar: 'Nocellara', tech: 'T' } })).statusCode).toBe(201);
    const p = await one<{ id: string; company_id: string; ha: string }>(pool, `SELECT p.id, p.company_id, p.ha::text FROM agri_plots p JOIN company_members m ON m.company_id = p.company_id WHERE m.user_id = $1`, [r.user.id]);
    cos.push({ name, token: r.token, companyId: p.company_id, plotId: p.id, ha: Number(p.ha) });
  }
}, 300000);
afterAll(async () => { await app?.close(); await pool?.end(); });

describe('M12-B02 §6 — playtest A/B Nocellara', () => {
  it('B: concimazione e irrigazione; A: nessun intervento', async () => {
    const b = cos[1]!; const plants = Math.round(b.ha * plantsPerHa(reg, 'T'));
    for (const sku of ['CO01', 'CO02', 'CO03', 'CO04']) expect((await post(b, '/api/v1/agronomy/materials/orders', { districtId: D, sku, qtyKg: Math.ceil(1.5 * plants * recommendedKgPerPlant(reg, 'Nocellara', 'T', sku)), supplierTier: 'locale' })).statusCode).toBe(201);
    await goTo(1.5);
    const t = await post(b, '/api/v1/agronomy/operations', { kind: 'treatment', request: { districtId: D, plotIds: [b.plotId], mode: 'ct', ctTier: 'M', passes: ['CO01', 'CO02_A', 'CO02_B', 'CO03', 'CO04_A', 'CO04_B'].map((passId) => ({ passId })) }, acceptPartial: true });
    expect(t.statusCode, t.body).toBe(201);
    expect((await post(b, `/api/v1/agronomy/plots/${b.plotId}/irrigation`, {})).statusCode).toBe(201);
    expect((await app.inject({ method: 'PUT', url: `/api/v1/agronomy/plots/${b.plotId}/irrigation/policy`, headers: auth(b.token), payload: { policy: 'quality', budgetEurSeason: '20000' } })).statusCode).toBe(200);
  }, 600000);

  it('nella finestra mensa: finestre aperte, destinazione mensa pianificabile per entrambi, anteprima per calibro', async () => {
    await goTo(win.table![0] + 4);
    for (const c of cos) {
      const f = (await app.inject({ method: 'GET', url: `/api/v1/agronomy/plots/${c.plotId}`, headers: auth(c.token) })).json() as { harvestWindows: { table: { fromH: number; toH: number; status: string }; oil: { status: string } } };
      expect(f.harvestWindows.table).toMatchObject({ fromH: win.table![0], toH: win.table![1], status: 'open' });
      const req = { districtId: D, plotIds: [c.plotId], method: 'manual', destination: 'table', mode: 'own', workers: 40 };
      const q = (await post(c, '/api/v1/agronomy/operations/quote', { kind: 'harvest', request: req }, false)).json() as { quote: { quoteToken: string; passes: Array<{ status: string; passId: string; detail: { kgTarget: number; weightG: number; expectedSplit: { tableLarge: number; tableMedium: number; tableSmall: number; oil: number; reject: number; minTableWeightG: number } } }> } };
      const p = q.quote.passes[0]!; expect(p).toMatchObject({ status: 'planned', passId: 'HARVEST_TABLE' });
      const e = p.detail.expectedSplit; const table = e.tableLarge + e.tableMedium + e.tableSmall;
      out[`${c.name}_preview`] = { weightG: Math.round(p.detail.weightG * 100) / 100, kgTarget: Math.round(p.detail.kgTarget), tableShare: Math.round(table / p.detail.kgTarget * 1000) / 1000, oilShare: Math.round(e.oil / p.detail.kgTarget * 1000) / 1000, rejectShare: Math.round(e.reject / p.detail.kgTarget * 1000) / 1000, minTableWeightG: Math.round(e.minTableWeightG * 100) / 100 };
      const ok = await app.inject({ method: 'POST', url: '/api/v1/agronomy/operations', headers: auth(c.token, { 'Idempotency-Key': randomUUID() }), payload: { kind: 'harvest', request: req, quoteToken: q.quote.quoteToken, acceptPartial: false } });
      expect(ok.statusCode, ok.body).toBeLessThan(300);
    }
  }, 900000);

  it('esito: A sotto calibro (quasi tutto a olio), B prevalentemente mensa; massa conservata', async () => {
    await goTo(win.table![1] + 1);
    for (const c of cos) {
      const t = await one<{ kg: string; tab: string; oil: string; rej: string; w: string; n: string; wmin: string; wmax: string }>(pool, `SELECT sum(kg)::text kg, sum(table_large + table_medium + table_small)::text tab, sum(oil)::text oil, sum(reject)::text rej,
        (sum(weight_g * kg) / nullif(sum(kg),0))::text w, count(*)::text n, min(weight_g)::text wmin, max(weight_g)::text wmax FROM agri_harvest_tranches WHERE plot_id = $1`, [c.plotId]);
      const lots = await one<{ kg: string }>(pool, `SELECT coalesce(sum(m.quantity),0)::text kg FROM stock_movements m JOIN inventory_lots l ON l.id = m.lot_id WHERE l.company_id = $1 AND m.movement_type = 'harvest'`, [c.companyId]);
      const scrap = await one<{ kg: string; v: string }>(pool, `SELECT coalesce(-sum(m.quantity),0)::text kg, coalesce(sum(m.value),0)::text v FROM stock_movements m WHERE m.company_id = $1 AND m.movement_type = 'scrap'`, [c.companyId]);
      const kg = Number(t.kg);
      out[`${c.name}_harvest`] = { tranches: Number(t.n), harvestedKg: Math.round(kg), avgWeightG: Math.round(Number(t.w) * 100) / 100, weightRangeG: [Math.round(Number(t.wmin) * 100) / 100, Math.round(Number(t.wmax) * 100) / 100],
        tableKg: Math.round(Number(t.tab)), oilKg: Math.round(Number(t.oil)), rejectKg: Math.round(Number(t.rej)), tableShare: Math.round(Number(t.tab) / kg * 1000) / 1000 };
      // DEC-249: harvest = lotti conformi + scarto registrato; scarto a valore zero
      expect(Number(lots.kg)).toBeCloseTo(kg, 3); expect(Number(scrap.kg)).toBeCloseTo(Number(t.rej), 3); expect(Number(scrap.v)).toBe(0);
      const recon = (await app.inject({ method: 'GET', url: '/api/v1/finance/reconciliation', headers: auth(c.token) })).json() as { checks: Array<{ ok: boolean }> };
      expect(recon.checks.filter((x) => !x.ok), c.name).toEqual([]);
    }
    const A = out.A_harvest as { avgWeightG: number; tableShare: number }; const B = out.B_harvest as { avgWeightG: number; tableShare: number };
    expect(A.avgWeightG).toBeLessThan(3.85); expect(A.tableShare).toBeLessThan(0.2);
    expect(B.avgWeightG).toBeGreaterThan(6); expect(B.tableShare).toBeGreaterThan(0.7);
    writeFileSync('docs/M12_B02_Playtest_AB.json', JSON.stringify({ generatedBy: 'tests/integration/m12-b02-playtest-ab.test.ts', climate: 'SINTETICO DI TEST', ownerReference: { avgWeightG: 6.86, harvestedKg: 31796, oilKg: 31350, qOil: 95 }, ...out }, null, 1));
  }, 900000);
});
