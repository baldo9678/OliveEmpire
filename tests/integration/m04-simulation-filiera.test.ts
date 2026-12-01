import { writeFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadBalance } from '@olive/balance/v3522';
import { drainDue, many, one, v3522, V3522_ENGINE_VERSION, withTx, type Pool } from '@olive/database';
import { VirtualClock } from '@olive/simulation';
import { plantsPerHa, recommendedKgPerPlant } from '@olive/simulation/v3522';
import { freshDatabase, auth, uniqueEmail } from './helpers';

/**
 * M04 — Due simulazioni integrate agricoltura → industria con CLIMA SINTETICO DI TEST (seed `filiera`), liquidità
 * iniziale dello starter (250.000 €), nessun finanziamento, nessun ricavo, sedi in AFFITTO (opzione più accessibile).
 *  1. Nocellara T: raccolta manuale da mensa → coda → crivellatura → vasche → campagna GR → denocciolate (DN).
 *  2. Coratina I: raccolta con scuotitore CT → coda → molitura → inox → analisi → travaso → blend.
 * Unica fixture: per il blend serve una seconda cultivar che l'azienda non produce e non può comprare (mercato M06):
 * un lotto Leccino di prova, dichiarato e marcato `fixture`. Risultati in docs/M04_Simulazione_Filiera.{md,json}.
 */
const reg = loadBalance();
const epoch = new Date('2026-11-30T00:00:00.000Z'); const H = 3_600_000;
let pool: Pool; let worldId: string;
let app: Awaited<ReturnType<typeof import('@olive/api').buildApp>>['app'];
const clock = new VirtualClock(new Date(epoch.getTime() + 0.25 * H), { allowVirtual: true });
let seq = 0; const key = () => `fil-${Date.now()}-${++seq}-abcdef`;
const at = (h: number) => new Date(epoch.getTime() + h * H);
let now = 0.25;
const goTo = async (h: number) => { for (let i = 0; i < 200; i++) { const r = await drainDue(pool, v3522.handlersV3522({}), { workerId: 'w-fil', now: at(h), leaseSeconds: 60, engineVersion: V3522_ENGINE_VERSION }); if (r.processed === 0) break; } clock.set(at(h)); now = h; };
interface Co { name: string; cultivar: string; tech: string; district: string; token: string; companyId: string; plotId: string; siteId: string; ha: number }
const cos: Record<string, Co> = {};
const post = (c: Co, url: string, payload: unknown, k: string | null = key()) => app.inject({ method: 'POST', url, headers: auth(c.token, k ? { 'idempotency-key': k } : {}), payload: payload as Record<string, unknown> });
const get = (c: Co, url: string) => app.inject({ method: 'GET', url, headers: auth(c.token) });
const cash = async (c: Co) => Number((await one<{ b: string }>(pool, `SELECT balance::text AS b FROM accounts WHERE company_id = $1 AND code = '1000'`, [c.companyId])).b);
const acct = async (c: Co, code: string) => Number((await one<{ b: string }>(pool, `SELECT balance::text AS b FROM accounts WHERE company_id = $1 AND code = $2`, [c.companyId, code])).b);
const report: Record<string, Record<string, unknown>> = {};
const notes: Record<string, string[]> = {};
const note = (c: Co, s: string) => (notes[c.name] ??= []).push(s);
const minCash: Record<string, number> = {};
const ledgerGroups: Record<string, string[]> = {};
const track = async (c: Co) => { const v = await cash(c); minCash[c.name] = Math.min(minCash[c.name] ?? Infinity, v); return v; };

beforeAll(async () => {
  ({ pool } = await freshDatabase('2026-11-23T00:00:00.000Z', { recurring: false }));
  worldId = await v3522.createWorldV3522(pool, { name: 'Mondo filiera', epochAt: epoch, seed: 'filiera', clockMode: 'virtual', climateMode: 'synthetic_test' });
  const { configFromEnv, buildApp } = await import('@olive/api');
  ({ app } = await buildApp({ pool, clock, config: { ...configFromEnv({ NODE_ENV: 'test', API_ENGINE: '3.5.22' }), defaultWorldName: 'Mondo filiera', sessionTtlHours: 24 * 90 }, disableOutboxPolling: true }));
  for (const s of [{ name: 'Nocellara T', cultivar: 'Nocellara', tech: 'T', district: 'IT-NOCELLARA-01' }, { name: 'Coratina I', cultivar: 'Coratina', tech: 'I', district: 'IT-CORATINA-01' }]) {
    const r = await app.inject({ method: 'POST', url: '/api/v1/auth/register', payload: { email: uniqueEmail('fil'), password: 'password-sicura-123', displayName: s.name, timezone: 'Europe/Rome' } });
    const b = r.json() as { token: string; user: { id: string } };
    await app.inject({ method: 'POST', url: '/api/v1/companies', headers: auth(b.token), payload: { name: `Filiera ${s.name} ${Math.random().toString(36).slice(2, 6)}` } });
    expect((await app.inject({ method: 'POST', url: '/api/v1/onboarding/starter', headers: auth(b.token), payload: { districtId: s.district, cultivar: s.cultivar, tech: s.tech } })).statusCode).toBe(201);
    const companyId = (await one<{ id: string }>(pool, 'SELECT company_id AS id FROM company_members WHERE user_id = $1', [b.user.id])).id;
    const plot = await one<{ id: string; ha: string }>(pool, 'SELECT id, ha::text FROM agri_plots WHERE company_id = $1', [companyId]);
    cos[s.cultivar] = { ...s, token: b.token, companyId, plotId: plot.id, siteId: '', ha: Number(plot.ha) };
  }
}, 600_000);
afterAll(async () => { await app?.close(); await pool?.end(); });

describe('M04 — filiera integrata con 250.000 € iniziali (clima sintetico di test)', () => {
  it('programma colturale M03 dell\'annata 1 (come la simulazione a 5 annate) e investimenti industriali minimi', async () => {
    const start: Record<string, number> = {};
    for (const c of Object.values(cos)) {
      start[c.name] = await track(c);
      const plants = Math.round(c.ha * plantsPerHa(reg, c.tech as 'T'));
      for (const sku of ['CO01', 'CO02', 'CO03', 'CO04']) {
        const o = await post(c, '/api/v1/agronomy/materials/orders', { districtId: c.district, sku, qtyKg: Math.ceil(plants * recommendedKgPerPlant(reg, c.cultivar, c.tech as 'T', sku)), supplierTier: 'locale' });
        if (o.statusCode !== 201) note(c, `ordine ${sku} rifiutato`);
      }
      if ((await post(c, '/api/v1/agronomy/materials/orders', { districtId: c.district, sku: 'FT01', qtyKg: c.ha * 2, supplierTier: 'locale' })).statusCode !== 201) note(c, 'ordine FT01 rifiutato');
    }
    await goTo(0.75); await goTo(1);
    for (const c of Object.values(cos)) {
      const op = (kind: string, request: unknown) => app.inject({ method: 'POST', url: '/api/v1/agronomy/operations', headers: auth(c.token, { 'idempotency-key': key() }), payload: { kind, request, acceptPartial: true } as Record<string, unknown> });
      const t = await op('treatment', { districtId: c.district, plotIds: [c.plotId], mode: 'ct', ctTier: 'M', passes: ['CO01', 'CO02_A', 'CO02_B', 'CO03', 'CO04_A', 'CO04_B'].map((passId) => ({ passId })).concat([{ passId: 'FT_1', sku: 'FT01' } as never]) });
      if (t.statusCode !== 201) note(c, `trattamenti rifiutati: ${t.body.slice(0, 120)}`);
      const pr = await op('pruning', { districtId: c.district, plotIds: [c.plotId], intensity: 'ordinary', mode: 'ct' });
      if (pr.statusCode !== 201) note(c, `potatura non pianificata (${pr.statusCode})`);
      expect((await post(c, `/api/v1/agronomy/plots/${c.plotId}/irrigation`, {})).statusCode).toBe(201);
    }
    await goTo(8);
    for (const c of Object.values(cos)) expect((await app.inject({ method: 'PUT', url: `/api/v1/agronomy/plots/${c.plotId}/irrigation/policy`, headers: auth(c.token), payload: { policy: 'quality', budgetEurSeason: '60000' } })).statusCode).toBe(200);
    for (const c of Object.values(cos)) {
      const afterAgri = await track(c);
      const r = await post(c, '/api/v1/industry/sites/rent', { districtId: c.district, level: 1 });
      expect(r.statusCode).toBe(201); c.siteId = (r.json() as { siteId: string }).siteId;
      const buys = c.cultivar === 'Nocellara'
        ? [['machines', { family: 'CR', level: 1 }], ['tanks', { kind: 'silo_block', level: 1 }], ['tanks', { kind: 'silo_block', level: 1 }], ['tanks', { kind: 'silo_block', level: 1 }], ['machines', { family: 'DN', level: 1 }]]
        : [['machines', { family: 'FR', level: 1 }], ['tanks', { kind: 'inox', level: 1 }], ['tanks', { kind: 'inox', level: 1 }], ['tanks', { kind: 'inox', level: 1 }], ['tanks', { kind: 'inox', level: 1 }]];
      for (const [k, b] of buys) { const x = await post(c, `/api/v1/industry/sites/${c.siteId}/${k}`, b); if (x.statusCode !== 201) note(c, `acquisto ${JSON.stringify(b)} rifiutato: ${x.body}`); expect(x.statusCode).toBe(201); }
      report[c.name] = { cashStart: start[c.name], cashAfterAgriSetup: afterAgri, cashAfterIndustrySetup: await track(c), rentEur: await acct(c, '5200'), depositEur: await acct(c, '1300'), capexEur: await acct(c, '1530') };
    }
  });

  it('raccolta reale (M03) e conferimento automatico alla coda della sede', async () => {
    await goTo(110);
    for (const c of Object.values(cos)) {
      const req = { districtId: c.district, plotIds: [c.plotId], method: c.cultivar === 'Nocellara' ? 'manual' : 'shaker', destination: c.cultivar === 'Nocellara' ? 'table' : 'oil', mode: c.cultivar === 'Nocellara' ? 'own' : 'ct', ...(c.cultivar === 'Nocellara' ? { workers: 40 } : {}) };
      const r = await app.inject({ method: 'POST', url: '/api/v1/agronomy/operations', headers: auth(c.token, { 'idempotency-key': key() }), payload: { kind: 'harvest', request: req, acceptPartial: true } as Record<string, unknown> });
      if (r.statusCode !== 201) note(c, `raccolta rifiutata: ${r.body}`);
      expect(r.statusCode).toBe(201);
    }
    const deliveredKg: Record<string, number> = {}; const refused: Record<string, Record<string, number>> = {}; const seen = new Set<string>();
    for (const h of [120, 130, 140, 150, 160, 167.5]) {
      await goTo(h);
      for (const c of Object.values(cos)) {
        await track(c);
        const f = (await get(c, '/api/v1/agronomy/harvest/fresh')).json() as { lots: Array<{ id: string; category: string; kg: string }> };
        for (const l of f.lots) {
          const r = await post(c, '/api/v1/agronomy/harvest/deliveries', { destination: 'own_facility', lotIds: [l.id] }, null);
          if (r.statusCode === 200) deliveredKg[c.name] = (deliveredKg[c.name] ?? 0) + Number(l.kg);
          else if (!seen.has(l.id)) { seen.add(l.id); const reason = ((r.json() as { error: { message: string } }).error.message).slice(0, 90); (refused[c.name] ??= {})[reason] = Math.round(((refused[c.name] ?? {})[reason] ?? 0) + Number(l.kg)); }
        }
      }
    }
    await goTo(168 + 24);
    for (const c of Object.values(cos)) {
      const ps = await one<{ harvested_kg: string; lost_kg: string; crop_yield_kg: string }>(pool, 'SELECT harvested_kg::text, lost_kg::text, crop_yield_kg::text FROM agri_plot_seasons WHERE plot_id = $1 AND season_no = 1', [c.plotId]);
      const harvestCost = Number((await one<{ s: string }>(pool, `SELECT coalesce(sum(cost_eur),0)::text AS s FROM agri_passes WHERE plot_id = $1 AND kind = 'harvest' AND status = 'completed'`, [c.plotId])).s);
      const jobs = await many<{ family: string; quantity: string; queued_at: Date; start_at: Date; end_at: Date; cost_eur: string; status: string; blocked_reason: string | null }>(pool,
        `SELECT family, quantity::text, queued_at, start_at, end_at, cost_eur::text, status, blocked_reason FROM ind_jobs WHERE site_id = $1 AND kind IN ('cr','fr') ORDER BY seq`, [c.siteId]);
      const waits = jobs.filter((j) => j.start_at).map((j) => (j.start_at.getTime() - j.queued_at.getTime()) / H);
      const busy = jobs.filter((j) => j.end_at).reduce((s, j) => s + (j.end_at.getTime() - j.start_at.getTime()) / H, 0);
      Object.assign(report[c.name]!, { cropKg: Math.round(Number(ps.crop_yield_kg)), harvestedKg: Math.round(Number(ps.harvested_kg)), lostKg: Math.round(Number(ps.lost_kg)), harvestCostEur: harvestCost,
        deliveredKg: Math.round(deliveredKg[c.name] ?? 0), refusedKg: refused[c.name] ?? {}, jobs: jobs.length, jobsCompleted: jobs.filter((j) => j.status === 'completed').length,
        processEur: jobs.reduce((s, j) => s + Number(j.cost_eur), 0), maxWaitH: Math.max(0, ...waits), machineBusyRealH: Number(busy.toFixed(2)), blocked: [...new Set(jobs.map((j) => j.blocked_reason).filter(Boolean))] });
      expect(jobs.filter((j) => j.status !== 'completed')).toEqual([]);
    }
  });

  it('Nocellara: vasche per calibro, campagna GR, denocciolate; massa, qualità e costi', async () => {
    const c = cos.Nocellara!;
    const m = (await get(c, `/api/v1/industry/sites/${c.siteId}/silos`)).json() as { tanks: Array<{ calibre: string | null; kg: number; state: string; capacityKg: number }> };
    const silo = m.tanks.reduce((s, t) => s + t.kg, 0);
    const byCal: Record<string, number> = {};
    for (const t of m.tanks) if (t.calibre) byCal[t.calibre] = (byCal[t.calibre] ?? 0) + t.kg;
    const campaigns: Array<Record<string, unknown>> = [];
    for (const cal of Object.keys(byCal)) {
      const pv = (await post(c, `/api/v1/industry/sites/${c.siteId}/campaigns/preview`, { method: 'GR', cultivar: 'Nocellara', calibre: cal, tankCount: 18 }, null)).json() as { quote: { kg: number; costEur: string } | null; availableTanks: number };
      if (!pv.quote) continue;
      const r = await post(c, `/api/v1/industry/sites/${c.siteId}/campaigns`, { method: 'GR', cultivar: 'Nocellara', calibre: cal, tankCount: pv.availableTanks });
      campaigns.push({ calibre: cal, tanks: pv.availableTanks, kg: Math.round(pv.quote.kg), costEur: pv.quote.costEur, status: r.statusCode });
      if (r.statusCode !== 201) note(c, `campagna ${cal} rifiutata: ${r.body}`);
      await track(c);
    }
    await goTo(now + 70.05);
    const table = await many<{ id: string; quantity: string; book_value: string; quality_score: string; category_code: string }>(pool, `SELECT id, quantity::text, book_value::text, quality_score::text, category_code FROM inventory_lots WHERE company_id = $1 AND product_code = 'TABLE_OLIVES' AND status = 'available' ORDER BY quantity DESC`, [c.companyId]);
    // Qualità per fase (media pesata sui kg) e verifica di applicazione unica del decadimento fresco lungo la genealogia
    const wavg = async (sql: string) => one<{ q: string; kg: string; h: string | null }>(pool, sql, [c.companyId]);
    const qHarvest = await wavg(`SELECT (sum(m.quality_at*m.quantity)/sum(m.quantity))::text AS q, sum(m.quantity)::text AS kg, (avg(extract(epoch FROM m.created_at - '${epoch.toISOString()}'::timestamptz))/3600)::text AS h FROM stock_movements m JOIN inventory_lots l ON l.id = m.lot_id WHERE m.company_id = $1 AND m.movement_type = 'harvest' AND l.category_code LIKE 'table_%'`);
    const qDelivery = await wavg(`SELECT (sum(t.quality_after*t.kg)/sum(t.kg))::text AS q, sum(t.kg)::text AS kg, (avg(extract(epoch FROM t.transferred_at - '${epoch.toISOString()}'::timestamptz))/3600)::text AS h FROM agri_fresh_transfers t JOIN inventory_lots l ON l.id = t.to_lot_id WHERE t.company_id = $1 AND l.category_code LIKE 'table_%'`);
    const qSorted = await wavg(`SELECT (sum(l.quality_score*m.quantity)/sum(m.quantity))::text AS q, sum(m.quantity)::text AS kg, (avg(extract(epoch FROM l.last_quality_at - '${epoch.toISOString()}'::timestamptz))/3600)::text AS h FROM inventory_lots l JOIN stock_movements m ON m.lot_id = l.id AND m.movement_type = 'produce' WHERE l.company_id = $1 AND l.product_code = 'FRESH_OLIVES' AND l.attributes->>'status' = 'in_silo'`);
    const grLots = await many<{ id: string; quantity: string; q0: string; started: Date }>(pool, `SELECT l.id, l.quantity::text, (l.attributes->>'qSnapshot') AS q0, c.started_at AS started FROM inventory_lots l JOIN ind_campaigns c ON c.id::text = l.attributes->>'campaignId' WHERE l.company_id = $1 AND l.product_code = 'TABLE_OLIVES' AND l.category_code = 'GR'`, [c.companyId]);
    let maxRelErr = 0; let checked = 0; let qStartW = 0; let kgW = 0; let waitSum = 0;
    for (const g of grLots) {
      const silo = await one<{ id: string; quality_score: string; last_quality_at: Date; decay_per_hour: string }>(pool, `SELECT p.id, p.quality_score::text, p.last_quality_at, p.decay_per_hour::text FROM lot_lineage x JOIN inventory_lots p ON p.id = x.parent_lot_id WHERE x.child_lot_id = $1 LIMIT 1`, [g.id]);
      const intake = await one<{ id: string }>(pool, `SELECT parent_lot_id AS id FROM lot_lineage WHERE child_lot_id = $1 LIMIT 1`, [silo.id]);
      const tr = await one<{ from_lot_id: string }>(pool, 'SELECT from_lot_id FROM agri_fresh_transfers WHERE to_lot_id = $1', [intake.id]);
      const h = await one<{ quality_at: string; created_at: Date }>(pool, `SELECT quality_at::text, created_at FROM stock_movements WHERE lot_id = $1 AND movement_type = 'harvest'`, [tr.from_lot_id]);
      const k = Number(silo.decay_per_hour);
      const expected = Number(h.quality_at) * Math.exp(-k * (g.started.getTime() - h.created_at.getTime()) / H);
      maxRelErr = Math.max(maxRelErr, Math.abs(Number(g.q0) - expected) / expected); checked++;
      qStartW += Number(g.q0) * Number(g.quantity); kgW += Number(g.quantity); waitSum += (g.started.getTime() - silo.last_quality_at.getTime()) / H * Number(g.quantity);
    }
    const r2 = (x: string | number | null) => Number(Number(x ?? 0).toFixed(2));
    report[c.name]!.qualityStages = {
      harvest: { q: r2(qHarvest.q), avgH: r2(qHarvest.h) }, delivery: { q: r2(qDelivery.q), avgH: r2(qDelivery.h) }, afterSorting: { q: r2(qSorted.q), avgH: r2(qSorted.h) },
      waitingInSiloH: r2(waitSum / kgW), campaignStart: { q: r2(qStartW / kgW), avgH: r2((grLots[0]!.started.getTime() - epoch.getTime()) / H) },
      decayPerH: Number((await one<{ k: string }>(pool, `SELECT max(decay_per_hour)::text AS k FROM inventory_lots WHERE company_id = $1 AND product_code = 'FRESH_OLIVES'`, [c.companyId])).k),
      singleApplication: { lotsChecked: checked, maxRelativeError: Number(maxRelErr.toExponential(2)) },
    };
    expect(maxRelErr).toBeLessThan(1e-4); // qualità memorizzata a 4 decimali a ogni passaggio
    const treated = table.reduce((s, l) => s + Number(l.quantity), 0);
    const campaignKg = campaigns.reduce((s, x) => s + Number(x.kg), 0);
    expect(treated).toBeCloseTo(campaignKg * 0.9, -1);
    const big = table[0]!;
    const sp = (await post(c, `/api/v1/industry/sites/${c.siteId}/secondary/preview`, { lotId: big.id, product: 'denocciolate' }, null)).json() as { blocked: string[]; chain: { inKg: number; outKg: number; wasteKg: number; processEur: string; realH: number } };
    expect(sp.blocked).toEqual([]);
    const sr = await post(c, `/api/v1/industry/sites/${c.siteId}/secondary`, { lotId: big.id, product: 'denocciolate' });
    if (sr.statusCode !== 201) note(c, `denocciolatura rifiutata: ${sr.body}`);
    await track(c);
    await goTo(now + sp.chain.realH + 0.05);
    const den = await one<{ id: string; quantity: string; book_value: string }>(pool, `SELECT id, quantity::text, book_value::text FROM inventory_lots WHERE company_id = $1 AND category_code = 'GR:denocciolate'`, [c.companyId]);
    // genealogia: denocciolate ← GR ← fresco in vasca ← fresco in coda ← raccolta
    const chain: string[] = [den.id]; let cur = den.id;
    for (let i = 0; i < 6; i++) { const p = await pool.query<{ parent_lot_id: string }>('SELECT parent_lot_id FROM lot_lineage WHERE child_lot_id = $1 LIMIT 1', [cur]); if (!p.rows[0]) break; cur = p.rows[0].parent_lot_id; chain.push(cur); }
    const root = await one<{ attributes: { passId?: string }; product_code: string }>(pool, 'SELECT attributes, product_code FROM inventory_lots WHERE id = $1', [cur]);
    const fr = await one<{ q: string }>(pool, `SELECT avg(quality_score)::text AS q FROM inventory_lots WHERE company_id = $1 AND product_code = 'TABLE_OLIVES' AND category_code = 'GR'`, [c.companyId]);
    Object.assign(report[c.name]!, { siloKg: Math.round(silo), siloByCalibre: Object.fromEntries(Object.entries(byCal).map(([k, v]) => [k, Math.round(v)])), campaigns, treatedKg: Math.round(treated), campaignWasteKg: Math.round(campaignKg - treated),
      avgQTreated: Number(Number(fr.q).toFixed(2)), denocciolate: { inKg: Math.round(sp.chain.inKg), outKg: Math.round(Number(den.quantity)), pitsKg: Math.round(sp.chain.wasteKg), processEur: sp.chain.processEur, bookValueEur: Number(den.book_value), costPerKg: Number((Number(den.book_value) / Number(den.quantity)).toFixed(3)) },
      genealogyDepth: chain.length, genealogyRoot: root.attributes.passId ? 'raccolta M03' : root.product_code });
    expect(chain.length).toBeGreaterThanOrEqual(4);
    expect(root.attributes.passId).toBeTruthy();
  });

  it('Coratina: molitura, inox, analisi, travaso e blend con una seconda cultivar di prova', async () => {
    const c = cos.Coratina!;
    const oils = await many<{ id: string; quantity: string; book_value: string; location_id: string; attributes: { generation: { waitingH: number; massFraction: number; residueKg: number } } }>(pool,
      `SELECT id, quantity::text, book_value::text, location_id, attributes FROM inventory_lots WHERE company_id = $1 AND product_code = 'OIL' AND status = 'available' ORDER BY quantity DESC`, [c.companyId]);
    const liters = oils.reduce((s, l) => s + Number(l.quantity), 0);
    const residue = oils.reduce((s, l) => s + l.attributes.generation.residueKg, 0);
    const an = (await get(c, `/api/v1/industry/lots/${oils[0]!.id}/analysis`)).json() as { now: { q: number; cls: string; analysis: { phenols: number; acidity: number } }; projection: Array<{ afterAnnate: number; q: number; cls: string }> };
    const tanks = (await many<{ id: string }>(pool, `SELECT s.id FROM storage_locations s JOIN ind_assets a ON a.id = s.asset_ref WHERE a.site_id = $1 AND s.type = 'inox_tank' ORDER BY a.acquired_at`, [c.siteId])).map((x) => x.id);
    const used = new Set(oils.map((o) => o.location_id)); const free = tanks.filter((t) => !used.has(t));
    let blend: Record<string, unknown> = { note: 'nessun serbatoio libero' };
    if (free.length >= 2) {
      // FIXTURE dichiarata: seconda cultivar (Leccino) non producibile né acquistabile (mercato M06)
      const lec = await withTx(pool, (tx) => v3522.insertOilLotForTest(tx, { worldId, companyId: c.companyId, locationId: free[0]!, cultivar: 'Leccino', liters: 2000, bookValueEur: '9000.00',
        analysis: { phenols: 250, oleic: 74, linoleic: 9.5, palmitic: 12, fruity: 5, bitter: 2.5, pungent: 3, acidity: 0.25, pv: 7, k232: 1.9, k270: 0.14, deltaK: 0.004, defects: 0, retentionPhenols: 0.88, retentionAroma: 0.88, harmony: 0.88, oxidation: 0.12 }, at: clock.now() }));
      const body = { recipe: [{ cultivar: 'Coratina', sharePct: 70 }, { cultivar: 'Leccino', sharePct: 30 }], lotIds: [...oils.map((o) => o.id), lec], targetLocationId: free[1] };
      const pv = (await post(c, `/api/v1/industry/sites/${c.siteId}/blend/preview`, body, null)).json() as { ok: boolean; q: number; cls: string; outputL: number; totalCostEur: string; costPerLEur: string; errors?: string[] };
      const r = await post(c, `/api/v1/industry/sites/${c.siteId}/blend`, { ...body, expectedTotalEur: pv.totalCostEur });
      if (r.statusCode !== 201) note(c, `blend rifiutato: ${r.body}`);
      await goTo(now + 1);
      blend = { ok: pv.ok, q: Number(pv.q?.toFixed(2)), cls: pv.cls, outputL: pv.outputL, totalCostEur: pv.totalCostEur, costPerLEur: pv.costPerLEur, status: r.statusCode, errors: pv.errors ?? [] };
    }
    const target = free[2];
    const rem = await one<{ quantity: string; reserved_quantity: string }>(pool, 'SELECT quantity::text, reserved_quantity::text FROM inventory_lots WHERE id = $1', [oils[0]!.id]);
    const trQty = Math.min(500, Number(rem.quantity) - Number(rem.reserved_quantity));
    let tr: { json: () => unknown } | null = null;
    if (target && trQty > 0) { tr = await post(c, `/api/v1/industry/sites/${c.siteId}/transfer`, { lotId: oils[0]!.id, quantity: trQty, targetLocationId: target }); if ((tr as unknown as { statusCode: number }).statusCode !== 201) note(c, 'travaso rifiutato'); }
    Object.assign(report[c.name]!, { oilL: Number(liters.toFixed(1)), oilKg: Number((liters * reg.param<number>('oil.density_kg_L')).toFixed(1)), residueKg: Math.round(residue), massFraction: oils[0]!.attributes.generation.massFraction,
      waitingH: Number(oils[0]!.attributes.generation.waitingH.toFixed(2)), oilBookValueEur: oils.reduce((s, l) => s + Number(l.book_value), 0), oilCostPerL: Number((oils.reduce((s, l) => s + Number(l.book_value), 0) / liters).toFixed(3)),
      oilQ: Number(an.now.q.toFixed(2)), oilClass: an.now.cls, phenols: Math.round(an.now.analysis.phenols), acidity: Number(an.now.analysis.acidity.toFixed(3)), projection: an.projection.map((p) => `${p.afterAnnate} annate: Q ${p.q.toFixed(1)} ${p.cls}`),
      blend, transfer: tr ? (tr.json() as Record<string, unknown>) : 'nessun olio libero o serbatoio per il travaso' });
    expect(liters).toBeGreaterThan(0);
  });

  it('chiusura: quadratura contabile, invarianti di stock, liquidità minima; documento dei risultati', async () => {
    await goTo(168 * 2 + 1);
    for (const c of Object.values(cos)) {
      const d = await one<{ d: string }>(pool, 'SELECT (coalesce(sum(debit),0) - coalesce(sum(credit),0))::text AS d FROM journal_lines l JOIN journal_entries e ON e.id = l.entry_id WHERE e.company_id = $1', [c.companyId]);
      expect(Number(d.d)).toBe(0);
      expect(await withTx(pool, (tx) => v3522.inventoryInvariantViolations(tx, c.companyId))).toEqual([]);
      const ch = await one<{ dep: string; maint: string }>(pool, `SELECT coalesce(sum(depreciation_eur),0)::text AS dep, coalesce(sum(maintenance_eur),0)::text AS maint FROM ind_season_charges WHERE company_id = $1`, [c.companyId]);
      const stock = await one<{ v: string }>(pool, `SELECT coalesce(sum(book_value),0)::text AS v FROM inventory_lots WHERE company_id = $1 AND status = 'available'`, [c.companyId]);
      const groups = await many<{ prefix: string; posting_key: string; code: string; debit: string; credit: string }>(pool, `SELECT split_part(e.event_id, ':', 1) AS prefix, e.posting_key, a.code, sum(l.debit)::text AS debit, sum(l.credit)::text AS credit
        FROM journal_lines l JOIN journal_entries e ON e.id = l.entry_id JOIN accounts a ON a.id = l.account_id WHERE e.company_id = $1 GROUP BY 1, 2, 3 ORDER BY 1, 2, 3`, [c.companyId]);
      ledgerGroups[c.name] = groups.map((g) => `${g.prefix}|${g.posting_key}|${g.code}|D ${Number(g.debit).toFixed(2)}|C ${Number(g.credit).toFixed(2)}`);
      // Riconciliazione economica (nessun ricavo, nessun finanziamento): costi per natura dal ledger
      const sumL = async (where: string, side: 'debit' | 'credit' = 'debit', extra: unknown[] = []) => Number((await one<{ v: string }>(pool, `SELECT coalesce(sum(l.${side}),0)::text AS v FROM journal_lines l JOIN journal_entries e ON e.id = l.entry_id JOIN accounts a ON a.id = l.account_id WHERE e.company_id = $1 AND ${where}`, [c.companyId, ...extra])).v);
      const close1 = at(168 + 0.01);
      const agriWork = await sumL(`e.event_id LIKE 'agri-pass:%' AND e.posting_key = 'work' AND a.code = '5100'`);
      const agriMaterials = await sumL(`e.event_id LIKE 'agri-pass:%' AND e.posting_key = 'materials' AND a.code = '5100'`);
      const agriWater = await sumL(`e.event_id LIKE 'agri-water:%' AND a.code = '5100'`);
      const agriMaint1 = await sumL(`e.event_id LIKE 'agri-asset-season:%' AND e.posting_key = 'maintenance' AND a.code = '5100' AND e.effective_at <= $2`, 'debit', [close1]);
      const agriDep1 = await sumL(`e.event_id LIKE 'agri-asset-season:%' AND a.code = '5600' AND e.effective_at <= $2`, 'debit', [close1]);
      const harvest = await sumL(`e.event_id LIKE 'agri-harvest:%' AND a.code = '1200'`);
      const indProcess = await sumL(`e.event_id LIKE 'ind-job:%' AND a.code = '1200'`);
      const campaign = await sumL(`e.event_id LIKE 'ind-campaign:%' AND a.code = '1200'`);
      const blendService = await sumL(`e.event_id LIKE 'ind-blend:%' AND a.code = '1200'`);
      const indDep1 = await sumL(`e.event_id LIKE 'ind-season:%' AND a.code = '5600' AND e.effective_at <= $2`, 'debit', [close1]);
      const indMaint1 = await sumL(`e.event_id LIKE 'ind-season:%' AND e.posting_key = 'maintenance' AND a.code = '5100' AND e.effective_at <= $2`, 'debit', [close1]);
      const rent1 = Number((await one<{ v: string }>(pool, `SELECT coalesce((SELECT sum(l.debit) FROM journal_lines l JOIN accounts a ON a.id = l.account_id WHERE l.entry_id = e.id AND a.code = '5200'),0)::text AS v FROM journal_entries e WHERE e.company_id = $1 AND e.event_id LIKE 'ind-lease:%' ORDER BY e.effective_at LIMIT 1`, [c.companyId])).v);
      const fixture = await sumL(`e.event_id LIKE 'test-fixture:%' AND a.code = '1200'`);
      const prod = c.cultivar === 'Coratina' ? 'OIL' : 'TABLE_OLIVES';
      const produced = await one<{ q: string; v: string }>(pool, `SELECT coalesce(sum(m.quantity),0)::text AS q, coalesce(sum(m.value),0)::text AS v FROM stock_movements m JOIN inventory_lots l ON l.id = m.lot_id
        WHERE m.company_id = $1 AND m.movement_type = 'produce' AND l.product_code = $2 AND m.event_id LIKE $3`, [c.companyId, prod, c.cultivar === 'Coratina' ? 'ind-job:%' : 'ind-campaign:%']);
      const freshIn = await one<{ v: string }>(pool, `SELECT coalesce(-sum(m.value),0)::text AS v FROM stock_movements m JOIN inventory_lots l ON l.id = m.lot_id WHERE m.company_id = $1 AND m.movement_type = 'consume' AND l.product_code = 'FRESH_OLIVES' AND m.event_id LIKE 'ind-job:%'`, [c.companyId]);
      const units = Number(produced.q); const unitLabel = prod === 'OIL' ? '€/L' : '€/kg';
      const stockBy = await many<{ p: string; v: string; q: string }>(pool, `SELECT product_code AS p, sum(book_value)::text AS v, sum(quantity)::text AS q FROM inventory_lots WHERE company_id = $1 AND status = 'available' GROUP BY 1 ORDER BY 1`, [c.companyId]);
      const attributable = agriWork + agriMaterials + agriWater + agriMaint1 + agriDep1 + harvest + indProcess + campaign + indDep1 + indMaint1 + rent1;
      const r2 = (x: number) => Number(x.toFixed(2)); const r3 = (x: number) => Number(x.toFixed(3));
      const rec: Record<string, unknown> = {
        costiAgricoli: { lavorazioni: r2(agriWork), materiali: r2(agriMaterials), acqua: r2(agriWater), manutenzioneMezziAnnata1: r2(agriMaint1), totale: r2(agriWork + agriMaterials + agriWater + agriMaint1) },
        costiRaccoltaCapitalizzati: r2(harvest), costiIndustrialiCapitalizzati: { crivellaturaOMolitura: r2(indProcess), campagneMaturazione: r2(campaign), servizioBlend: r2(blendService) },
        materialiPackaging: 0, conservazione: 0, ammortamentiAnnata1: { agricoli: r2(agriDep1), industriali: r2(indDep1) }, manutenzioneIndustrialeAnnata1: r2(indMaint1), canoneAnnata1: r2(rent1),
        unitaProdotte: r3(units), costoStoricoAllaProduzione: { valore: r2(Number(produced.v)), [unitLabel]: r3(Number(produced.v) / units) },
        costoEconomicoPienoAnnata1: { totale: r2(attributable), [unitLabel]: r3(attributable / units) },
        costoStoricoInMagazzinoFine: Object.fromEntries(stockBy.map((x) => [x.p, { valore: r2(Number(x.v)), quantita: r3(Number(x.q)) }])),
        fixtureEscluse: r2(fixture),
      };
      if (c.cultivar === 'Coratina') {
        // 1,274 €/L = valore delle olive consumate (raccolta capitalizzata) + molitura, sui litri prodotti
        expect(Number(produced.v)).toBeCloseTo(Number(freshIn.v) + indProcess, 2);
        rec.riconciliazioneCostoOlio = { oliveConsumate: r2(Number(freshIn.v)), molitura: r2(indProcess), totale: r2(Number(freshIn.v) + indProcess), litri: r3(units), perLitro: r3((Number(freshIn.v) + indProcess) / units),
          quotaRaccoltaPerLitro: r3(Number(freshIn.v) / units), quotaMolituraPerLitro: r3(indProcess / units), raccoltaNonConferitaRestaInMagazzino: r2(harvest - Number(freshIn.v)) };
      }
      const cashEnd = await cash(c); const fixedCashPerAnnata = rent1 + indMaint1 + agriMaint1;
      rec.sostenibilita = { cassaIniziale: 250000, cassaMinima: r2(Math.min(minCash[c.name] ?? cashEnd, cashEnd)), cassaFinale: r2(cashEnd), debitiFornitori: r2(await acct(c, '2000')), depositoRecuperabile: r2(await acct(c, '1300')),
        costiFissiDiCassaPerAnnataSenzaProduzione: r2(fixedCashPerAnnata), annateCoperteDallaCassaFinale: r2(cashEnd / fixedCashPerAnnata), capexImmobilizzato: r2((await acct(c, '1530')) + (await acct(c, '1510'))) };
      // Scomposizione per natura sull'intero orizzonte simulato e separazione CAPEX / OPEX / scorte / cassa
      const exp = async (code: string, where = 'true') => sumL(`a.code = '${code}' AND ${where}`);
      const agriAll = (await sumL(`e.event_id LIKE 'agri-pass:%' AND a.code = '5100'`));
      const water = await sumL(`e.event_id LIKE 'agri-water:%' AND a.code = '5100'`);
      const maintAll = (await sumL(`(e.event_id LIKE 'agri-asset-season:%' OR e.event_id LIKE 'ind-season:%') AND e.posting_key = 'maintenance' AND a.code = '5100'`));
      const opexAll = Number((await one<{ v: string }>(pool, `SELECT coalesce(sum(l.debit - l.credit),0)::text AS v FROM journal_lines l JOIN journal_entries e ON e.id = l.entry_id JOIN accounts a ON a.id = l.account_id WHERE e.company_id = $1 AND a.code LIKE '5%'`, [c.companyId])).v);
      const depAll = await exp('5600'); const rentAll = await exp('5200');
      const cashBy = await many<{ k: string; v: string }>(pool, `SELECT CASE WHEN a.code IN ('1500','1510','1520','1530') THEN 'capex' WHEN a.code = '1300' THEN 'deposito' WHEN a.code = '1200' THEN 'scorte' WHEN a.code = '5200' THEN 'canoni'
          WHEN a.code LIKE '5%' THEN 'opex' WHEN a.code = '2000' THEN 'debiti' WHEN a.code = '3000' THEN 'capitale' ELSE a.code END AS k, sum(l.debit - l.credit)::text AS v
        FROM journal_lines l JOIN accounts a ON a.id = l.account_id JOIN journal_entries e ON e.id = l.entry_id
        WHERE e.company_id = $1 AND a.code <> '1000' AND EXISTS (SELECT 1 FROM journal_lines x JOIN accounts y ON y.id = x.account_id WHERE x.entry_id = e.id AND y.code = '1000') GROUP BY 1 ORDER BY 1`, [c.companyId]);
      rec.perNaturaOrizzonte = { agricoli: r2(agriAll), irrigazione: r2(water), raccolta: r2(harvest), lavorazioneIndustriale: r2(indProcess + campaign + blendService), canoni: r2(rentAll), manutenzione: r2(maintAll), ammortamenti: r2(depAll),
        altriCosti: r2(opexAll - agriAll - water - maintAll - depAll - rentAll) };
      rec.capexOpexScorteCassa = {
        capex: { immobilizzazioniLorde: r2((await acct(c, '1500')) + (await acct(c, '1510')) + (await acct(c, '1520')) + (await acct(c, '1530'))), fondoAmmortamento: r2(await acct(c, '1590')) },
        opex: { costiDiPeriodoTotali: r2(opexAll), diCuiAmmortamentiNonMonetari: r2(depAll) },
        scorte: { costoStoricoFine: r2(await acct(c, '1200')) },
        cassaPerControparte: { nota: 'positivo = uscita di cassa, negativo = entrata', ...Object.fromEntries(cashBy.map((x) => [x.k, r2(Number(x.v))])) },
      };
      report[c.name]!.riconciliazione = rec;
      Object.assign(report[c.name]!, { industryDepreciationEur: Number(ch.dep), industryMaintenanceEur: Number(ch.maint), rentTotalEur: await acct(c, '5200'), payablesEur: await acct(c, '2000'), stockBookValueEur: Number(stock.v), inventoryAccountEur: await acct(c, '1200'),
        cashEnd: await track(c), cashMin: minCash[c.name], notes: notes[c.name] ?? [] });
    }
    writeFileSync('docs/M04_Simulazione_Filiera.json', JSON.stringify({ climate: 'SYNTHETIC_TEST (seed filiera) — non osservato', balance: reg.version, provisional: 'DEC-036…DEC-045 provvisorie (utilizzo normale 50%)', report, ledgerGroups }, null, 1));
    const fmt = (v: unknown) => (typeof v === 'number' ? v.toLocaleString('it-IT', { maximumFractionDigits: 3 }) : typeof v === 'object' ? JSON.stringify(v) : String(v));
    const md = ['# M04 — Simulazioni integrate agricoltura → industria (clima SINTETICO DI TEST)', '',
      `Generato da \`tests/integration/m04-simulation-filiera.test.ts\` sul Balance ${reg.version}. Liquidità iniziale dello starter, nessun finanziamento, nessun ricavo (vendite M06/M07), sedi in affitto. Decisioni industriali provvisorie DEC-036…DEC-045 applicate. Unica fixture: lotto Leccino di prova per il blend (seconda cultivar non disponibile senza mercato).`, '',
      ...Object.entries(report).flatMap(([name, r]) => [`## ${name}`, '', '| Voce | Valore |', '|---|---|', ...Object.entries(r).map(([k, v]) => `| ${k} | ${fmt(v).replace(/\|/g, '/')} |`), ''])];
    writeFileSync('docs/M04_Simulazione_Filiera.md', md.join('\n'));
    expect(Object.keys(report)).toHaveLength(2);
  });
});
