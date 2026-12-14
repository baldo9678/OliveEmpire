import { writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadBalance } from '@olive/balance/v3522';
import { drainDue, many, one, v3522, V3522_ENGINE_VERSION, type Pool } from '@olive/database';
import { VirtualClock } from '@olive/simulation';
import { cultivarHarvestWindows, plantsPerHa, recommendedKgPerPlant } from '@olive/simulation/v3522';
import { freshDatabase, auth, uniqueEmail } from './helpers';

/**
 * M12-B01 — Prima verifica economica dell'alpha: 3 annate, 3 strategie, condizioni starter ufficiali, CLIMA SINTETICO
 * DI TEST, mercato NPC sperimentale (P0-12 alpha: k=1, f=0,10, m=1). Nessuna fixture economica; nessun finanziamento;
 * sedi in affitto. Decisioni deterministiche e semplici (non ottimizzate): programma colturale di riferimento come la
 * simulazione M04, raccolta con scuotitore CT, vendita agli NPC di tutto il vendibile appena disponibile.
 *  AGR  Coratina I, IT-CORATINA-02: vende le olive fresche agli NPC.
 *  FRA  Coratina I, IT-CORATINA-03: frantoio in affitto (FR + 4 inox), molisce il proprio raccolto, vende olio sfuso.
 *  IND  Coratina I, IT-CORATINA-04: frantoio in affitto, nessuna coltivazione, compra olive NPC, molisce, vende olio sfuso.
 * Risultati in docs/M12_B01_Simulazione_Alpha.{md,json}. Il bilanciamento non è modificato.
 */
const reg = loadBalance(); const S = reg.param<number>('clock.season_real_h');
const epoch = new Date('2026-11-30T00:00:00.000Z'); const H = 3_600_000;
let pool: Pool; let worldId: string;
let app: Awaited<ReturnType<typeof import('@olive/api').buildApp>>['app'];
const clock = new VirtualClock(new Date(epoch.getTime() + 0.25 * H), { allowVirtual: true });
let seq = 0; const key = () => `sim-${Date.now()}-${++seq}-abcdef`;
const at = (h: number) => new Date(epoch.getTime() + h * H);
const hNow = () => (clock.now().getTime() - epoch.getTime()) / H;
const goTo = async (h: number) => { for (let t = hNow(); t < h;) { t = Math.min(h, t + 6); for (let i = 0; i < 2000; i++) { const r = await drainDue(pool, v3522.handlersV3522({}), { workerId: 'w-sim', now: at(t), leaseSeconds: 60, engineVersion: V3522_ENGINE_VERSION }); if (r.processed === 0) break; } clock.set(at(t)); } };
interface Co { name: string; strategy: string; district: string; token: string; companyId: string; plotId: string; siteId: string | null; ha: number; farms: boolean; notes: string[] }
const cos: Co[] = [];
const post = (c: Co, url: string, payload: unknown, k: string | null = key()) => app.inject({ method: 'POST', url, headers: auth(c.token, k ? { 'idempotency-key': k } : {}), payload: payload as Record<string, unknown> });
const get = (c: Co, url: string) => app.inject({ method: 'GET', url, headers: auth(c.token) });
const bal = async (c: Co, codes: string[]) => Number((await one<{ b: string }>(pool, `SELECT coalesce(sum(balance),0)::text AS b FROM accounts WHERE company_id = $1 AND code = ANY($2::text[])`, [c.companyId, codes])).b);
const CV = 'Coratina'; const win = cultivarHarvestWindows(reg, CV).oil;
const report: Record<string, { strategy: string; seasons: Array<Record<string, unknown>> }> = {};
const errCode = (e: unknown) => (e as { details?: { reason?: string } }).details?.reason ?? (e as Error).message;

beforeAll(async () => {
  ({ pool } = await freshDatabase('2026-11-23T00:00:00.000Z', { recurring: false }));
  worldId = await v3522.createWorldV3522(pool, { name: 'Mondo alpha simulazione', epochAt: epoch, seed: 'alpha-sim', clockMode: 'virtual', climateMode: 'synthetic_test' });
  await v3522.enableAlphaMarket(pool, worldId, 'base');
  const { configFromEnv, buildApp } = await import('@olive/api');
  ({ app } = await buildApp({ pool, clock, config: { ...configFromEnv({ NODE_ENV: 'test', API_ENGINE: '3.5.22' }), defaultWorldName: 'Mondo alpha simulazione', sessionTtlHours: 24 * 90 }, disableOutboxPolling: true }));
  for (const s of [{ name: 'AGR', strategy: 'Azienda agricola', district: 'IT-CORATINA-02', farms: true, site: false }, { name: 'FRA', strategy: 'Agricola con frantoio', district: 'IT-CORATINA-03', farms: true, site: true }, { name: 'IND', strategy: 'Industriale', district: 'IT-CORATINA-04', farms: false, site: true }]) {
    const r = await app.inject({ method: 'POST', url: '/api/v1/auth/register', payload: { email: uniqueEmail('sim'), password: 'password-sicura-123', displayName: `Strategia ${s.name}`, timezone: 'Europe/Rome' } });
    const b = r.json() as { token: string; user: { id: string } };
    await app.inject({ method: 'POST', url: '/api/v1/companies', headers: auth(b.token), payload: { name: `Sim ${s.name} ${Math.random().toString(36).slice(2, 6)}` } });
    expect((await app.inject({ method: 'POST', url: '/api/v1/onboarding/starter', headers: auth(b.token), payload: { districtId: s.district, cultivar: CV, tech: 'I' } })).statusCode).toBe(201);
    const companyId = (await one<{ id: string }>(pool, 'SELECT company_id AS id FROM company_members WHERE user_id = $1', [b.user.id])).id;
    const plot = await one<{ id: string; ha: string }>(pool, 'SELECT id, ha::text FROM agri_plots WHERE company_id = $1', [companyId]);
    const c: Co = { name: s.name, strategy: s.strategy, district: s.district, token: b.token, companyId, plotId: plot.id, siteId: null, ha: Number(plot.ha), farms: s.farms, notes: [] };
    if (s.site) {
      const x = await post(c, '/api/v1/industry/sites/rent', { districtId: s.district, level: 1 }); expect(x.statusCode, x.body).toBe(201); c.siteId = (x.json() as { siteId: string }).siteId;
      for (const [k, body] of [['machines', { family: 'FR', level: 1 }], ['tanks', { kind: 'inox', level: 1 }], ['tanks', { kind: 'inox', level: 1 }], ['tanks', { kind: 'inox', level: 1 }], ['tanks', { kind: 'inox', level: 1 }]] as const)
        expect((await post(c, `/api/v1/industry/sites/${c.siteId}/${k}`, body)).statusCode).toBe(201);
    }
    cos.push(c); report[c.name] = { strategy: c.strategy, seasons: [] };
  }
}, 600_000);
afterAll(async () => { await app?.close(); await pool?.end(); });

async function farmProgram(c: Co, h0: number) {
  const plants = Math.round(c.ha * plantsPerHa(reg, 'I'));
  for (const sku of ['CO01', 'CO02', 'CO03', 'CO04']) { const o = await post(c, '/api/v1/agronomy/materials/orders', { districtId: c.district, sku, qtyKg: Math.ceil(plants * recommendedKgPerPlant(reg, CV, 'I', sku)), supplierTier: 'locale' }); if (o.statusCode !== 201) c.notes.push(`annata ${h0 / S + 1}: ordine ${sku} rifiutato`); }
  await goTo(h0 + 1);
  const t = await app.inject({ method: 'POST', url: '/api/v1/agronomy/operations', headers: auth(c.token, { 'idempotency-key': key() }), payload: { kind: 'treatment', request: { districtId: c.district, plotIds: [c.plotId], mode: 'ct', ctTier: 'M', passes: ['CO01', 'CO02_A', 'CO02_B', 'CO03', 'CO04_A', 'CO04_B'].map((passId) => ({ passId })) }, acceptPartial: true } });
  if (t.statusCode !== 201) c.notes.push(`annata ${h0 / S + 1}: trattamenti rifiutati ${t.body.slice(0, 100)}`);
  const ir = await post(c, `/api/v1/agronomy/plots/${c.plotId}/irrigation`, {}); if (![201, 200, 409].includes(ir.statusCode)) c.notes.push(`irrigazione ${ir.statusCode}`);
}
async function harvest(c: Co, h0: number) {
  const r = await app.inject({ method: 'POST', url: '/api/v1/agronomy/operations', headers: auth(c.token, { 'idempotency-key': key() }), payload: { kind: 'harvest', request: { districtId: c.district, plotIds: [c.plotId], method: 'shaker', destination: 'oil', mode: 'ct' }, acceptPartial: true } });
  if (r.statusCode !== 201) c.notes.push(`annata ${h0 / S + 1}: raccolta rifiutata ${r.body.slice(0, 120)}`);
}
const trades = (c: Co, s: number) => many<{ side: string; product: string; q: string; eur: string; fr: string }>(pool, `SELECT side, product, sum(quantity)::text AS q, sum(goods_eur)::text AS eur, sum(freight_eur)::text AS fr FROM alpha_npc_trades WHERE company_id = $1 AND season_no = $2 GROUP BY 1, 2`, [c.companyId, s]);
async function sellAll(c: Co) {
  const v = await v3522.npcMarketView(pool, worldId, c.companyId, clock.now());
  for (const l of v.sellable) {
    if (!l.product || l.npcOrigin || l.freeQty <= 0) continue;
    const dp = (await v3522.npcMarketView(pool, worldId, c.companyId, clock.now())).demand.find((d) => d.districtId === l.districtId && d.product === l.product);
    const q = Math.floor(Math.min(l.freeQty, dp ? dp.remaining : l.freeQty));
    if (q <= 0) { if (dp && dp.remaining < 1) c.notes.push(`domanda NPC esaurita per ${l.product}`); continue; }
    try { await v3522.npcSell(pool, { worldId, companyId: c.companyId, lotId: l.lotId, quantity: q, idempotencyKey: key(), now: clock.now(), commit: true }); }
    catch (e) { const r = errCode(e); if (!c.notes.includes(`vendita: ${r}`)) c.notes.push(`vendita: ${r}`); }
  }
}
async function industrialBuys(c: Co) {
  for (let i = 0; i < 40; i++) {
    try { await v3522.npcBuy(pool, { worldId, companyId: c.companyId, siteId: c.siteId!, product: 'fresh_oil', kg: 5000, idempotencyKey: key(), now: clock.now(), commit: true }); }
    catch (e) { const r = errCode(e); if (!c.notes.includes(`acquisto: ${r}`)) c.notes.push(`acquisto: ${r}`); break; }
  }
}

describe('Simulazione alpha di 3 annate', () => {
  it('tre strategie con il mercato NPC sperimentale', async () => {
    for (let s = 1; s <= 3; s++) {
      const h0 = (s - 1) * S;
      const start: Record<string, number> = {};
      for (const c of cos) start[c.name] = await bal(c, ['1000']);
      for (const c of cos) if (c.farms) await farmProgram(c, h0);
      await goTo(h0 + win[0] - 2);
      for (const c of cos) if (c.farms) await harvest(c, h0);
      for (const h of [win[0] + 2, win[0] + 12, win[0] + 24, Math.min(win[1], S - 1) ]) {
        await goTo(h0 + h);
        for (const c of cos) {
          if (c.name === 'IND') await industrialBuys(c);
          if (c.name === 'FRA') {
            const f = (await get(c, '/api/v1/agronomy/harvest/fresh')).json() as { lots: Array<{ id: string }> };
            for (const l of f.lots) { const r = await post(c, '/api/v1/agronomy/harvest/deliveries', { destination: 'own_facility', lotIds: [l.id] }, null); if (r.statusCode !== 200) { const m = (r.json() as { error: { message: string } }).error.message.slice(0, 80); if (!c.notes.includes(`conferimento: ${m}`)) c.notes.push(`conferimento: ${m}`); } }
          }
          await sellAll(c);
        }
      }
      await goTo(h0 + S - 0.5);
      for (const c of cos) await sellAll(c);
      await goTo(h0 + S + 0.5); // chiusura dell'annata
      for (const c of cos) {
        const st = (await get(c, `/api/v1/finance/statements?season=${s}`)).json() as { incomeStatement: Record<string, unknown>; balanceSheet: { assets: Record<string, string>; liabilities: Record<string, string>; equity: Record<string, string>; balanced: boolean }; cashFlow: Record<string, unknown> };
        const tr = await trades(c, s);
        const pools = await many<{ product: string; o0: string; rem: string }>(pool, `SELECT product, o0_kg::text AS o0, remaining_kg::text AS rem FROM alpha_npc_offer_pools WHERE company_id = $1 AND season_no = $2`, [c.companyId, s]);
        const dem = await many<{ product: string; d0: string; rem: string; unit: string }>(pool, `SELECT product, d0::text, remaining::text AS rem, unit FROM alpha_npc_demand_pools WHERE world_id = $1 AND district_id = $2 AND season_no = $3`, [worldId, c.district, s]);
        const inv = await one<{ kg: string; l: string; v: string }>(pool, `SELECT coalesce(sum(quantity) FILTER (WHERE product_code = 'FRESH_OLIVES'),0)::text AS kg, coalesce(sum(quantity) FILTER (WHERE product_code = 'OIL'),0)::text AS l, coalesce(sum(book_value),0)::text AS v FROM inventory_lots WHERE company_id = $1 AND status = 'available' AND quantity > 0 AND product_code IN ('FRESH_OLIVES','OIL')`, [c.companyId]);
        const ps = await one<{ kg: string | null }>(pool, 'SELECT harvested_kg::text AS kg FROM agri_plot_seasons WHERE plot_id = $1 AND season_no = $2', [c.plotId, s]).catch(() => ({ kg: null }));
        report[c.name]!.seasons.push({ season: s, cashStart: start[c.name], cashEnd: await bal(c, ['1000']), statements: { income: Object.fromEntries(Object.entries(st.incomeStatement).filter(([k]) => k !== 'lines')), balanceSheet: st.balanceSheet, cashFlow: Object.fromEntries(Object.entries(st.cashFlow).filter(([k]) => k !== 'rows')) },
          harvestedKg: ps.kg === null ? null : Math.round(Number(ps.kg)), npcTrades: tr.map((t) => ({ side: t.side, product: t.product, qty: Math.round(Number(t.q)), eur: Number(t.eur), freight: Number(t.fr), avg: Number(t.q) > 0 ? Math.round((Number(t.eur) / Number(t.q)) * 10000) / 10000 : null })),
          offerPools: pools.map((p) => ({ product: p.product, o0Kg: Math.round(Number(p.o0)), usedPct: Number(p.o0) > 0 ? Math.round((1 - Number(p.rem) / Number(p.o0)) * 1000) / 10 : null })),
          demandPools: dem.map((d) => ({ product: d.product, d0: Math.round(Number(d.d0)), unit: d.unit, usedPct: Number(d.d0) > 0 ? Math.round((1 - Number(d.rem) / Number(d.d0)) * 1000) / 10 : null })),
          inventory: { freshKg: Math.round(Number(inv.kg)), oilL: Math.round(Number(inv.l)), bookEur: Number(inv.v) }, reconciliation: ((await get(c, '/api/v1/finance/reconciliation')).json() as { checks: Array<{ ok: boolean }> }).checks.every((x) => x.ok), failedChecks: ((await get(c, '/api/v1/finance/reconciliation')).json() as { checks: Array<{ key: string; ok: boolean; detail?: unknown }> }).checks.filter((x) => !x.ok) });
      }
    }
    const notes = Object.fromEntries(cos.map((c) => [c.name, c.notes]));
    writeFileSync(join(tmpdir(), 'M12_B01_Simulazione_Alpha.rerun.json') /* M12-B02: il documento B01 resta come registrato; il collaudo corrente è m12-b02-sim-5-modelli */, JSON.stringify({ generatedBy: 'tests/integration/m12-b01-sim-alpha.test.ts', balance: reg.version, climate: 'SINTETICO DI TEST', npcMarket: { k: 1, f: 0.1, m: 1 }, report, notes }, null, 1));
    for (const c of cos) for (const x of report[c.name]!.seasons) expect(x.reconciliation).toBe(true);
  }, 3_600_000);
});
