/**
 * M12-B03 §3.2 — Concorrenza nello stesso distretto: N = 1, 5, 10, 25 aziende per mercato, una annata, mondo alpha.
 * Verifica che l'offerta NPC non sia duplicata per azienda (riserve individuali ritagliate dal tetto distrettuale
 * condiviso, primo arrivato), che la domanda NPC sia unica per distretto e prodotto, e che il bacino dei privati sia
 * unico (vendita diretta). Mercati separati: materie prime (agricoltori, fresco da olio), sfuso (frantoi), semilavorati
 * (stabilimenti mensa), prodotti finiti (centri vendita diretta, riferimento sperimentale DEC-251).
 * FIXTURE DI TEST dichiarate: solo i lotti confezionati nel magazzino dei centri (mercato dei finiti), per isolare la
 * domanda dal confezionamento. Parametri: SIM_PARAMS (λ, λ_semi, k, f, m sperimentali). Uscita: CONC_OUT.
 */
import { writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadBalance } from '@olive/balance/v3522';
import { drainDue, many, one, v3522, V3522_ENGINE_VERSION, withTx, type Pool } from '@olive/database';
import { VirtualClock } from '@olive/simulation';
import { bulkOilPrice, cultivarHarvestWindows } from '@olive/simulation/v3522';
import { randomUUID } from 'node:crypto';
import { freshDatabase, auth, uniqueEmail } from './helpers';

const reg = loadBalance(); const S = reg.param<number>('clock.season_real_h'); const H = 3_600_000;
const OVERRIDE = JSON.parse(process.env.SIM_PARAMS ?? '{}') as Record<string, number>;
const NS = (process.env.CONC_N ?? '1,5,10,25').split(',').map(Number);
const OUT = process.env.CONC_OUT ?? join(tmpdir(), 'M12_B03_concorrenza.json');
let pool: Pool; let app: Awaited<ReturnType<typeof import('@olive/api').buildApp>>['app'];
const results: Array<Record<string, unknown>> = [];
afterAll(async () => { await app?.close(); await pool?.end(); });
beforeAll(async () => { ({ pool } = await freshDatabase('2026-11-23T00:00:00.000Z', { recurring: false })); }, 300000);

async function scenario(N: number) {
  const epoch = new Date(Date.UTC(2026, 10, 30) + results.length * 0); // mondi distinti, stessa epoca e stesso seme
  const clock = new VirtualClock(new Date(epoch.getTime() + 0.25 * H), { allowVirtual: true });
  const at = (h: number) => new Date(epoch.getTime() + h * H);
  const name = `conc-${N}-${randomUUID().slice(0, 6)}`;
  const worldId = await v3522.createWorldV3522(pool, { name, epochAt: epoch, seed: 'conc', clockMode: 'virtual', climateMode: 'synthetic_test' });
  const params = await v3522.enableAlphaMarket(pool, worldId, process.env.SIM_SCENARIO ?? 'base', OVERRIDE);
  const { configFromEnv, buildApp } = await import('@olive/api');
  if (app) await app.close();
  ({ app } = await buildApp({ pool, clock, config: { ...configFromEnv({ NODE_ENV: 'test', API_ENGINE: '3.5.22' }), defaultWorldName: name, sessionTtlHours: 24 * 30 }, disableOutboxPolling: true }));
  const goTo = async (h: number) => { for (let i = 0; i < 20000; i++) { const r = await drainDue(pool, v3522.handlersV3522({}), { workerId: 'conc', now: at(h), leaseSeconds: 60, engineVersion: V3522_ENGINE_VERSION }); if (r.processed === 0) break; } clock.set(at(h)); };
  type Co = { token: string; companyId: string; plotId: string; siteId: string | null };
  const post = (c: Co, url: string, payload: unknown) => app.inject({ method: 'POST', url, headers: auth(c.token, { 'idempotency-key': randomUUID() }), payload: payload as Record<string, unknown> });
  const mk = async (district: string, cultivar: string, tech: string, site: Array<[string, unknown]> | null): Promise<Co> => {
    const r = (await app.inject({ method: 'POST', url: '/api/v1/auth/register', payload: { email: uniqueEmail('conc'), password: 'password-sicura-123', displayName: 'Conc', timezone: 'Europe/Rome' } })).json() as { token: string; user: { id: string } };
    await app.inject({ method: 'POST', url: '/api/v1/companies', headers: auth(r.token), payload: { name: `Conc ${randomUUID().slice(0, 8)}` } });
    expect((await app.inject({ method: 'POST', url: '/api/v1/onboarding/starter', headers: auth(r.token), payload: { districtId: district, cultivar, tech } })).statusCode).toBe(201);
    const p = await one<{ id: string; company_id: string }>(pool, 'SELECT p.id, p.company_id FROM agri_plots p JOIN company_members m ON m.company_id = p.company_id WHERE m.user_id = $1', [r.user.id]);
    const c: Co = { token: r.token, companyId: p.company_id, plotId: p.id, siteId: null };
    if (site) {
      const s = await post(c, '/api/v1/industry/sites/rent', { districtId: district, level: 1 }); expect(s.statusCode, s.body).toBe(201); c.siteId = (s.json() as { siteId: string }).siteId;
      for (const [k, b] of site) expect((await post(c, `/api/v1/industry/sites/${c.siteId}/${k}`, b)).statusCode).toBe(201);
    }
    return c;
  };
  const DO = 'IT-CORATINA-04'; const DT = 'IT-NOCELLARA-03'; const DR = 'IT-NOCELLARA-01';
  const farmers: Co[] = []; const mills: Co[] = []; const plants: Co[] = []; const shops: Array<Co & { centerId?: string }> = [];
  for (let i = 0; i < N; i++) {
    farmers.push(await mk(DO, 'Coratina', 'I', null));
    mills.push(await mk(DO, 'Coratina', 'I', [['machines', { family: 'FR', level: 1 }], ...Array(4).fill(['tanks', { kind: 'inox', level: 1 }])]));
    plants.push(await mk(DT, 'Nocellara', 'T', [['machines', { family: 'CR', level: 1 }], ['tanks', { kind: 'silo_block', level: 1 }]]));
    shops.push(await mk(DR, 'Nocellara', 'T', []));
  }
  // centri vendita (12 h) costruiti subito
  for (const c of shops) { const r = await post(c, '/api/v1/commercial/retail/centers', { siteId: c.siteId, level: 1, expectedCapexEur: '15000.00' }); expect(r.statusCode, r.body).toBe(201); c.centerId = (r.json() as { centerId: string }).centerId; }
  const winOil = cultivarHarvestWindows(reg, 'Coratina').oil; const winTab = cultivarHarvestWindows(reg, 'Nocellara').table!;
  // finiti: 600 bottiglie da 1 L di Nocellara per centro (FIXTURE), prezzo = riferimento sperimentale al consumo
  await goTo(13);
  const REF = 'Nocellara|IM|olio GDO|IM|PK06'; const pRef = v3522.alphaCrefRetailReference(await v3522.loadWorldV3522(pool, worldId), REF);
  for (const c of shops) {
    const lot = await withTx(pool, async (tx) => {
      const loc = await v3522.siteWarehouseLocation(tx, c.siteId!);
      const id = (await one<{ id: string }>(tx, `INSERT INTO inventory_lots(world_id, company_id, location_id, product_code, category_code, unit, quantity, book_value, quality_score, last_quality_at, decay_per_hour, produced_at, cultivar_code, harvest_season, attributes)
        VALUES ($1,$2,$3,'OIL','EVO','kg',600,3600,90,$4,0,$4,'Nocellara',1,$5) RETURNING id`, [worldId, c.companyId, loc, clock.now(), JSON.stringify({ reference: REF, formatId: 'PK06', netPerUnit: 1, units: 600, cls: 'EVO', pack: true })])).id;
      await tx.query(`INSERT INTO stock_movements(world_id, company_id, event_id, lot_id, movement_type, quantity, value, quality_at, created_at) VALUES ($1,$2,$3,$4,'produce',600,3600,90,$5)`, [worldId, c.companyId, `test-fixture:lot:${id}`, id, clock.now()]);
      await (await import('@olive/database')).postEntry(tx, { companyId: c.companyId, eventId: `test-fixture:${id}`, postingKey: 'fixture', effectiveAt: clock.now(), description: 'FIXTURE DI TEST: lotto confezionato', lines: [{ accountCode: '1200', debit: '3600.00' }, { accountCode: '3000', credit: '3600.00' }] });
      return id;
    });
    expect((await post(c, `/api/v1/commercial/retail/centers/${c.centerId}/transfer`, { lotId: lot, units: 600 })).statusCode).toBe(201);
    expect((await app.inject({ method: 'PUT', url: `/api/v1/commercial/retail/centers/${c.centerId}/prices`, headers: auth(c.token), payload: { referenceKey: REF, unitPriceEur: pRef.toFixed(4), active: true } })).statusCode).toBe(200);
  }
  // mensa: acquisti nella finestra, per stabilimento quanto cabe nei silos (18 t, un blocco) — tutti nello stesso istante
  await goTo(winTab[0] + 2);
  const semiBuys: number[] = [];
  for (const c of plants) {
    let kg = 0;
    for (const category of ['table_large', 'table_medium', 'table_small']) {
      try { await v3522.npcBuy(pool, { worldId, companyId: c.companyId, siteId: c.siteId!, product: 'fresh_table', category, kg: 6000, idempotencyKey: randomUUID(), now: clock.now(), commit: true }); kg += 6000; } catch { /* riserva o spazio esauriti */ }
    }
    semiBuys.push(kg);
  }
  await goTo(winTab[1] + 0.5);
  for (const c of plants) for (const cal of ['large', 'medium', 'small']) {
    const pv = (await post(c, `/api/v1/industry/sites/${c.siteId}/campaigns/preview`, { method: 'GR', cultivar: 'Nocellara', calibre: cal, tankCount: 6 })).json() as { availableTanks: number; quote: unknown };
    if (pv.quote && pv.availableTanks) await post(c, `/api/v1/industry/sites/${c.siteId}/campaigns`, { method: 'GR', cultivar: 'Nocellara', calibre: cal, tankCount: pv.availableTanks });
  }
  // olio: agricoltori raccolgono senza programma (CT), frantoi comprano 100 t ciascuno (entro la propria riserva)
  await goTo(winOil[0] - 2);
  for (const c of farmers) await app.inject({ method: 'POST', url: '/api/v1/agronomy/operations', headers: auth(c.token, { 'idempotency-key': randomUUID() }), payload: { kind: 'harvest', request: { districtId: DO, plotIds: [c.plotId], method: 'shaker', destination: 'oil', mode: 'ct' }, acceptPartial: true } });
  await goTo(winOil[0] + 1);
  const offers: Array<{ o0: number; bought: number }> = [];
  for (const c of mills) {
    let bought = 0;
    for (const kg of [50000, 50000]) { try { await v3522.npcBuy(pool, { worldId, companyId: c.companyId, siteId: c.siteId!, product: 'fresh_oil', kg, idempotencyKey: randomUUID(), now: clock.now(), commit: true }); bought += kg; } catch { /* riserva, spazio o cassa */ } }
    const o = await one<{ o0: string }>(pool, `SELECT o0_kg::text AS o0 FROM alpha_npc_offer_pools WHERE company_id = $1 AND product = 'fresh_oil'`, [c.companyId]);
    offers.push({ o0: Number(o.o0), bought });
  }
  await goTo(S - 1);
  // vendite: tutto il sellable per gruppo, prima gli agricoltori (fresco), poi i frantoi (sfuso)
  const sellAll = async (c: Co) => { const v = await v3522.npcMarketView(pool, worldId, c.companyId, clock.now()); const g = new Map<string, number>(); for (const l of v.sellable) if (!l.blocked && l.product) g.set(l.groupKey, (g.get(l.groupKey) ?? 0) + l.freeQty);
    let eur = 0; let qty = 0; for (const [k, q] of g) { try { const r = await v3522.npcSellBatch(pool, { worldId, companyId: c.companyId, groupKey: k, quantity: q, idempotencyKey: randomUUID(), now: clock.now(), commit: true }) as { totalEur: string; sold: number }; eur += Number(r.totalEur); qty += r.sold; } catch { /* domanda esaurita */ } } return { eur, qty }; };
  const fSales = []; for (const c of farmers) fSales.push(await sellAll(c));
  const mSales = []; for (const c of mills) mSales.push(await sellAll(c));
  await goTo(S + 40); // campagne GR concluse (70 h dall'avvio)
  const sSales = []; for (const c of plants) sSales.push(await sellAll(c));
  const cap = await one<{ cap: string; alloc: string }>(pool, `SELECT cap_kg::text AS cap, allocated_kg::text AS alloc FROM alpha_npc_district_caps WHERE world_id = $1 AND district_id = $2 AND season_no = 1`, [worldId, DO]);
  const dem = await many<{ district_id: string; product: string; season_no: number; d0: string; rem: string }>(pool, `SELECT district_id, product, season_no, d0::text, remaining::text AS rem FROM alpha_npc_demand_pools WHERE world_id = $1 ORDER BY 1,2,3`, [worldId]);
  const retail = await many<{ units: string; rev: string }>(pool, `SELECT coalesce(sum(units),0)::text AS units, coalesce(sum(revenue_eur),0)::text AS rev FROM com_retail_sales s JOIN com_retail_centers c ON c.id = s.center_id WHERE c.world_id = $1 GROUP BY c.id`, [worldId]);
  const priv = await one<{ need: string; left: string }>(pool, `SELECT coalesce(sum(c.oil_l_annata),0)::text AS need, (coalesce(sum(c.oil_l_annata),0) - coalesce((SELECT sum(x.quantity) FROM com_demand_consumptions x JOIN com_customers y ON y.id = x.customer_id WHERE y.world_id = $1 AND y.district_id = $2 AND x.product = 'oil'),0))::text AS left FROM com_customers c WHERE c.world_id = $1 AND c.district_id = $2 AND c.customer_type = 'Privato'`, [worldId, DR]).catch((e) => ({ need: String(e).slice(0, 80), left: 'n/d' }));
  const avg = (xs: Array<{ eur: number; qty: number }>) => { const q = xs.reduce((a, x) => a + x.qty, 0); return q > 0 ? Math.round(xs.reduce((a, x) => a + x.eur, 0) / q * 10000) / 10000 : null; };
  const r = {
    N, params,
    rawMaterials: { districtCapKg: Number(cap.cap), allocatedKg: Number(cap.alloc), perCompanyO0Kg: offers.map((o) => Math.round(o.o0)), boughtKg: offers.reduce((a, o) => a + o.bought, 0),
      farmerFreshSold: fSales.reduce((a, x) => a + x.qty, 0), farmerAvgEurKg: avg(fSales), freshSeedEurKg: 0.795 },
    bulk: { millsSoldL: mSales.reduce((a, x) => a + x.qty, 0), avgEurL: avg(mSales), seedQ90EurL: bulkOilPrice(reg, 'Coratina', 90)!.pBaseEurL.toNumber() },
    semi: { bought: semiBuys, soldKg: sSales.reduce((a, x) => a + x.qty, 0), avgEurKg: avg(sSales), seedEurKg: 3.8239 },
    finished: { centers: shops.length, unitsByCenter: retail.map((x) => Number(x.units)), revenueTotal: retail.reduce((a, x) => a + Number(x.rev), 0), referenceEur: pRef, privateOilNeedL: priv.need, privateOilLeftL: priv.left },
    demandPools: dem.map((d) => ({ district: d.district_id, product: d.product, season: d.season_no, d0: Math.round(Number(d.d0)), consumed: Math.round(Number(d.d0) - Number(d.rem)) })),
  };
  // invarianti
  expect(Number(cap.alloc)).toBeLessThanOrEqual(Number(cap.cap) + 1e-6); // offerta non duplicata: riserve ⊆ tetto condiviso
  expect(new Set(dem.map((d) => `${d.district_id}|${d.product}|${d.season_no}`)).size).toBe(dem.length); // una domanda per distretto/prodotto/annata
  results.push(r);
  return r;
}

describe('M12-B03 — concorrenza nello stesso distretto', () => {
  it('N = ' + NS.join(', '), async () => {
    for (const N of NS) await scenario(N);
    writeFileSync(OUT, JSON.stringify({ generatedBy: 'tests/integration/m12-b03-concorrenza.test.ts', override: OVERRIDE, results }, null, 1));
  }, 7_200_000);
});
