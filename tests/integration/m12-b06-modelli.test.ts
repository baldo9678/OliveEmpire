/**
 * M12-B06 — collaudo economico dei modelli ancora da verificare (sandbox `b05_v1`, una annata, motore reale):
 *   VD  confezionatore con vendita diretta: sfuso NPC (DEC-256) → IM PK06 → centro vendita → privati acquisiti (DEC-258)
 *   TR  trasformatore: semilavorati NPC (DEC-256 B) → denocciolatura DN → vendita NPC del trasformato
 *   DI  distributore: confezionati P2P nello stesso distretto (DEC-257, diagonale) → centro vendita → privati acquisiti
 * Prezzi del giocatore: consumo DEC-251 (vendita diretta) e C_ref GDO di riferimento (P2P), dal registro, mai inventati.
 * FIXTURE DI TEST dichiarate: lotto confezionato del venditore P2P (il venditore non è il modello misurato).
 * Misure: capitale impiegato (investimenti + capitale circolante di picco), utile dell'annata, ROIC, utilizzo, margine.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { drainDue, many, one, postEntry, v3522, V3522_ENGINE_VERSION, withTx, type Pool } from '@olive/database';
import { loadBalance } from '@olive/balance/v3522';
import { crefFor } from '@olive/simulation/v3522';
import { VirtualClock } from '@olive/simulation';
import { randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { freshDatabase, auth, uniqueEmail } from './helpers';

const reg = loadBalance(); const epoch = new Date('2026-11-30T00:00:00.000Z'); const H = 3_600_000; const S = reg.param<number>('clock.season_real_h');
let pool: Pool; let worldId: string; let app: Awaited<ReturnType<typeof import('@olive/api').buildApp>>['app'];
const clock = new VirtualClock(new Date(epoch.getTime() + 0.25 * H), { allowVirtual: true });
const at = (h: number) => new Date(epoch.getTime() + h * H);
let nowH = 0.25; const cashMin: Record<string, number> = {};
type P = { name: string; token: string; companyId: string; siteId: string };
const all: P[] = [];
const acct = async (c: string, code: string) => Number((await one<{ b: string }>(pool, 'SELECT balance::text AS b FROM accounts WHERE company_id = $1 AND code = $2', [c, code])).b);
const goTo = async (h: number) => {
  for (let x = nowH; x < h;) { x = Math.min(h, x + 2); for (let i = 0; i < 6000; i++) { const r = await drainDue(pool, v3522.handlersV3522({}), { workerId: 'b06m', now: at(x), leaseSeconds: 60, engineVersion: V3522_ENGINE_VERSION }); if (r.processed === 0) break; } clock.set(at(x)); nowH = x;
    for (const p of all) cashMin[p.name] = Math.min(cashMin[p.name] ?? Infinity, await acct(p.companyId, '1000')); }
};
const post = (p: P, url: string, payload: unknown) => app.inject({ method: 'POST', url, headers: auth(p.token, { 'idempotency-key': randomUUID() }), payload: payload as Record<string, unknown> });
const get = (p: P, url: string) => app.inject({ method: 'GET', url, headers: auth(p.token) });
const ok = async (r: Promise<{ statusCode: number; body: string }>) => { const x = await r; expect(x.statusCode, x.body).toBeLessThan(300); return JSON.parse(x.body) as Record<string, unknown>; };

async function player(name: string, district: string, site: Array<[string, unknown]> = []): Promise<P> {
  const r = (await app.inject({ method: 'POST', url: '/api/v1/auth/register', payload: { email: uniqueEmail('b06m'), password: 'password-sicura-123', displayName: name, timezone: 'Europe/Rome' } })).json() as { token: string; user: { id: string } };
  await app.inject({ method: 'POST', url: '/api/v1/companies', headers: auth(r.token), payload: { name: `B06 ${name} ${randomUUID().slice(0, 4)}` } });
  expect((await app.inject({ method: 'POST', url: '/api/v1/onboarding/starter', headers: auth(r.token), payload: { districtId: district, cultivar: 'Nocellara', tech: 'T' } })).statusCode).toBe(201);
  const companyId = (await one<{ id: string }>(pool, 'SELECT company_id AS id FROM company_members WHERE user_id = $1', [r.user.id])).id;
  const p: P = { name, token: r.token, companyId, siteId: '' };
  p.siteId = String((await ok(post(p, '/api/v1/industry/sites/rent', { districtId: district, level: 1 }))).siteId);
  for (const [k, b] of site) await ok(post(p, `/api/v1/industry/sites/${p.siteId}/${k}`, b));
  all.push(p); return p;
}
const REF = 'Nocellara|IM|olio GDO|IM|PK06';
const out: Record<string, unknown> = {};

beforeAll(async () => {
  ({ pool } = await freshDatabase('2026-11-23T00:00:00.000Z', { recurring: false }));
  worldId = await v3522.createWorldV3522(pool, { name: 'b06m', epochAt: epoch, seed: 'b06m', clockMode: 'virtual', climateMode: 'synthetic_test' });
  await v3522.enableAlphaMarket(pool, worldId, 'b05_v1');
  const { configFromEnv, buildApp } = await import('@olive/api');
  ({ app } = await buildApp({ pool, clock, config: { ...configFromEnv({ NODE_ENV: 'test', API_ENGINE: '3.5.22' }), defaultWorldName: 'b06m' }, disableOutboxPolling: true }));
}, 300000);
afterAll(async () => {
  mkdirSync('docs/m12-b06', { recursive: true });
  writeFileSync('docs/m12-b06/modelli_annata.json', JSON.stringify({ generatedBy: 'tests/integration/m12-b06-modelli.test.ts', balance: reg.version, scenario: 'b05_v1', seasonRealH: S, ...out }, null, 1));
  await app?.close(); await pool?.end();
});

describe('M12-B06 — collaudo economico dei modelli senza terreni (una annata)', () => {
  it('VD, TR, DI: flusso completo nel motore e misure omogenee', async () => {
    const cref = crefFor(reg, REF, { consumerAllFamilies: true }); if ('blocked' in cref) throw new Error(cref.blocked);
    const consumer = cref.consumer.diretta!; const wholesale = cref.gdo.referenceEur!;
    const VD = await player('VD', 'IT-NOCELLARA-01', [['machines', { family: 'IM', level: 1 }], ['tanks', { kind: 'inox', level: 1 }], ['tanks', { kind: 'inox', level: 1 }]]);
    const TR = await player('TR', 'IT-NOCELLARA-02', [['machines', { family: 'CF', level: 1 }], ['machines', { family: 'DN', level: 1 }], ['tanks', { kind: 'silo_block', level: 1 }]]);
    const DI = await player('DI', 'IT-NOCELLARA-01');
    const SELL = await player('Venditore P2P', 'IT-NOCELLARA-01'); all.splice(all.indexOf(SELL), 1);
    const start: Record<string, number> = {}; for (const p of [VD, TR, DI]) start[p.name] = await acct(p.companyId, '1000');
    const centers: Record<string, string> = {};
    for (const p of [VD, DI]) centers[p.name] = String((await ok(post(p, '/api/v1/commercial/retail/centers', { siteId: p.siteId, level: 1, expectedCapexEur: '15000.00' }))).centerId);
    for (const [sku, n] of [['PK06', 1800], ['carton', 300], ['pallet', 3]] as const) await ok(post(VD, `/api/v1/warehouse/sites/${VD.siteId}/packaging`, { sku, units: n, supplierTier: 'regionale', useSupplierCredit: false }));
    await goTo(nowH + 1.5);
    // VD: sfuso NPC 2.000 L, confezionamento di 1.800 bottiglie da 1 L
    const bq = await v3522.npcBuyBulk(pool, { worldId, companyId: VD.companyId, siteId: VD.siteId, liters: 2000, idempotencyKey: 'quote', now: clock.now(), commit: false }) as { quote: { goodsEur: string; avgEurL: string; quality: number } };
    await v3522.npcBuyBulk(pool, { worldId, companyId: VD.companyId, siteId: VD.siteId, liters: 2000, idempotencyKey: randomUUID(), now: clock.now(), commit: true, expectedTotalEur: bq.quote.goodsEur });
    const oilLot = (await one<{ id: string }>(pool, `SELECT id FROM inventory_lots WHERE company_id = $1 AND product_code = 'OIL' AND status = 'available' AND quantity >= 1800 ORDER BY quantity DESC LIMIT 1`, [VD.companyId])).id;
    await ok(post(VD, `/api/v1/industry/sites/${VD.siteId}/packaging`, { formatId: 'PK06', units: 1800, lotId: oilLot }));
    // TR: 30 fusti GR (4.500 kg), denocciolatura
    const sq = await v3522.npcBuySemi(pool, { worldId, companyId: TR.companyId, siteId: TR.siteId, method: 'GR', drums: 30, idempotencyKey: 'quote', now: clock.now(), commit: false }) as { quote: { totalEur: string; blocked: string | null } };
    expect(sq.quote.blocked).toBeNull();
    const semi = await v3522.npcBuySemi(pool, { worldId, companyId: TR.companyId, siteId: TR.siteId, method: 'GR', drums: 30, idempotencyKey: randomUUID(), now: clock.now(), commit: true, expectedTotalEur: sq.quote.totalEur }) as { lotId: string };
    const semiLots = await many<{ id: string; q: string }>(pool, `SELECT id, quantity::text AS q FROM inventory_lots WHERE company_id = $1 AND product_code = 'TABLE_OLIVES' AND status = 'available'`, [TR.companyId]);
    for (const l of semiLots) await ok(post(TR, `/api/v1/industry/sites/${TR.siteId}/secondary`, { lotId: l.id, product: 'denocciolate', kg: Number(l.q) }));
    expect(semi.lotId).toBeTruthy();
    // DI: compra 600 bottiglie P2P al prezzo GDO di riferimento
    const lot = await withTx(pool, async (tx) => {
      const loc = await v3522.siteWarehouseLocation(tx, SELL.siteId); const v = (600 * 6).toFixed(2);
      const id = (await one<{ id: string }>(tx, `INSERT INTO inventory_lots(world_id, company_id, location_id, product_code, category_code, unit, quantity, book_value, quality_score, last_quality_at, decay_per_hour, produced_at, cultivar_code, harvest_season, attributes) VALUES ($1,$2,$3,'OIL','EVO','l',600,$4,90,$5,0,$5,'Nocellara',1,$6) RETURNING id`,
        [worldId, SELL.companyId, loc, v, clock.now(), JSON.stringify({ reference: REF, formatId: 'PK06', netPerUnit: 1, units: 600, cls: 'EVO', pack: true })])).id;
      await tx.query(`INSERT INTO stock_movements(world_id, company_id, event_id, lot_id, movement_type, quantity, value, quality_at, created_at) VALUES ($1,$2,$3,$4,'produce',600,$5,90,$6)`, [worldId, SELL.companyId, `test-fixture:lot:${id}`, id, v, clock.now()]);
      await postEntry(tx, { companyId: SELL.companyId, eventId: `test-fixture:${id}`, postingKey: 'fixture', effectiveAt: clock.now(), description: 'FIXTURE DI TEST: lotto del venditore P2P', lines: [{ accountCode: '1200', debit: v }, { accountCode: '3000', credit: v }] });
      return id;
    });
    const lst = await ok(post(SELL, '/api/v1/market/p2p/listings', { lotId: lot, quantity: 600, unitPriceEur: wholesale.toFixed(2) }));
    await ok(post(DI, `/api/v1/market/p2p/listings/${String(lst.listingId)}/buy`, { quantity: 600, destSiteId: DI.siteId }));
    await goTo(nowH + 14); // centri costruiti (12 h), confezionamento e consegna P2P conclusi
    for (const [p, units] of [[VD, 1800], [DI, 600]] as const) {
      const l = (await one<{ id: string; q: string }>(pool, `SELECT l.id, l.quantity::text AS q FROM inventory_lots l JOIN storage_locations s ON s.id = l.location_id WHERE l.company_id = $1 AND s.type = 'site_warehouse' AND l.attributes->>'reference' = $2 AND l.status = 'available' ORDER BY l.quantity DESC LIMIT 1`, [p.companyId, REF]));
      expect(Number(l.q)).toBeCloseTo(units, 3);
      await ok(post(p, `/api/v1/commercial/retail/centers/${centers[p.name]}/transfer`, { lotId: l.id, units }));
      expect((await app.inject({ method: 'PUT', url: `/api/v1/commercial/retail/centers/${centers[p.name]}/prices`, headers: auth(p.token), payload: { referenceKey: REF, unitPriceEur: consumer.toFixed(2), active: true } })).statusCode).toBeLessThan(300);
      // acquisizione dei privati: Social, budget che non supera il fabbisogno delle bottiglie disponibili
      const pv = (await post(p, '/api/v1/commercial/campaigns/private/preview', { district: 'IT-NOCELLARA-01', kind: 'social', budgetEur: 1500 })).json() as { preview: { spendEur: number } };
      await ok(post(p, '/api/v1/commercial/campaigns/private', { district: 'IT-NOCELLARA-01', kind: 'social', budgetEur: 1500, expectedSpendEur: pv.preview.spendEur.toFixed(2) }));
    }
    // TR: vendita NPC del trasformato quando pronto
    await goTo(nowH + 40);
    for (const l of await many<{ id: string; q: string }>(pool, `SELECT id, quantity::text AS q FROM inventory_lots WHERE company_id = $1 AND product_code = 'TABLE_OLIVES' AND attributes->>'product' = 'denocciolate' AND status = 'available' AND quantity > 0`, [TR.companyId]))
      await v3522.npcSell(pool, { worldId, companyId: TR.companyId, lotId: l.id, quantity: Number(l.q), idempotencyKey: randomUUID(), now: clock.now(), commit: true });
    await goTo(S - 0.5);
    for (const p of [VD, DI]) await post(p, `/api/v1/commercial/retail/centers/${centers[p.name]}/collect`, {}); // incasso al click (credito già guadagnato)
    await goTo(S + 0.5);
    for (const p of [VD, TR, DI]) {
      const st = (await get(p, '/api/v1/finance/statements?season=1')).json() as { incomeStatement: Record<string, string>; balanceSheet: { balanced: boolean; assets: Record<string, string> } };
      const capex = Number(st.balanceSheet.assets.fixedGross ?? 0);
      const peakWc = start[p.name]! - (cashMin[p.name] ?? start[p.name]!) - capex;
      const employed = capex + Math.max(0, peakWc);
      const net = Number(st.incomeStatement.netResult);
      const sold = p.name === 'TR' ? null : Number((await one<{ u: string }>(pool, 'SELECT coalesce(sum(units),0)::text AS u FROM com_retail_sales WHERE center_id = $1', [centers[p.name]])).u);
      const machines = await many<{ family: string; busy: string }>(pool, `SELECT j.family, coalesce(sum(extract(epoch FROM (j.end_at - j.start_at)) / 3600), 0)::text AS busy FROM ind_jobs j WHERE j.company_id = $1 AND j.family IS NOT NULL AND j.start_at IS NOT NULL GROUP BY 1`, [p.companyId]);
      out[p.name] = { revenue: st.incomeStatement.operatingRevenue, cogs: st.incomeStatement.cogs, grossMargin: st.incomeStatement.grossMargin, operatingCosts: st.incomeStatement.operatingCosts, ebitda: st.incomeStatement.ebitda, netResult: net,
        capexEur: capex, peakWorkingCapitalEur: Math.round(Math.max(0, peakWc)), capitalEmployedEur: Math.round(employed), roicOnEmployed: employed > 0 ? Math.round(net / employed * 1000) / 1000 : null,
        starterCashEur: start[p.name], retailUnitsSold: sold, machineBusyRealH: machines.map((m) => ({ family: m.family, h: Math.round(Number(m.busy) * 100) / 100, utilization: Math.round(Number(m.busy) / S * 1000) / 1000 })),
        balanced: st.balanceSheet.balanced, prices: p.name === 'TR' ? null : { consumerEur: consumer, wholesaleRefEur: wholesale } };
      expect(st.balanceSheet.balanced).toBe(true);
    }
    out.notes = ['Annata 1 completa con il motore reale; nessuna produzione forzata. Il bacino dei privati di IT-NOCELLARA-01 è condiviso fra VD e DI.', 'Capitale impiegato = immobilizzazioni lorde + capitale circolante di picco (cassa minima rispetto all’inizio, al netto degli investimenti).'];
  }, 1_800_000);
});
