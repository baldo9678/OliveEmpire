import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { drainDue, many, one, v3522, V3522_ENGINE_VERSION, withTx, type Pool } from '@olive/database';
import { loadBalance } from '@olive/balance/v3522';
import { alphaPbase, cultivarHarvestWindows } from '@olive/simulation/v3522';
import { VirtualClock } from '@olive/simulation';
import { freshDatabase, auth, uniqueEmail } from './helpers';

/**
 * M12-B01 — Mercato NPC sperimentale dell'alpha (P0-12, k=1, f=0,10, m=1) su PostgreSQL isolato con clima sintetico
 * di test. FIXTURE DI TEST dichiarate: lotti freschi propri (`insertFreshLotForTest`), riserva residua ridotta via SQL
 * per la prova d'esaurimento, lotto marcato d'origine NPC per la prova di rivendita.
 */
const reg = loadBalance();
const epoch = new Date('2026-11-30T00:00:00.000Z'); const H = 3_600_000;
let pool: Pool; let worldId: string;
let app: Awaited<ReturnType<typeof import('@olive/api').buildApp>>['app'];
const clock = new VirtualClock(new Date(epoch.getTime() + 1 * H), { allowVirtual: true });
let seq = 0; const key = () => `b01-${Date.now()}-${++seq}-abcdef`;
const at = (h: number) => new Date(epoch.getTime() + h * H);
/** Avanzamento a passi di 6 ore come il pannello temporale del sandbox. */
const goTo = async (h: number) => { const from = (clock.now().getTime() - epoch.getTime()) / H; for (let t = from; t < h;) { t = Math.min(h, t + 6); for (let i = 0; i < 500; i++) { const r = await drainDue(pool, v3522.handlersV3522({}), { workerId: 'w-b01', now: at(t), leaseSeconds: 60, engineVersion: V3522_ENGINE_VERSION }); if (r.processed === 0) break; } clock.set(at(t)); } };
interface P { token: string; companyId: string; userId: string }
async function player(name: string, district: string, cultivar: string, tech = 'T'): Promise<P> {
  const r = await app.inject({ method: 'POST', url: '/api/v1/auth/register', payload: { email: uniqueEmail('b01'), password: 'password-sicura-123', displayName: `Giocatore ${name}`, timezone: 'Europe/Rome' } });
  const b = r.json() as { token: string; user: { id: string } };
  await app.inject({ method: 'POST', url: '/api/v1/companies', headers: auth(b.token), payload: { name: `Alpha ${name} ${Math.random().toString(36).slice(2, 6)}` } });
  expect((await app.inject({ method: 'POST', url: '/api/v1/onboarding/starter', headers: auth(b.token), payload: { districtId: district, cultivar, tech } })).statusCode).toBe(201);
  return { token: b.token, userId: b.user.id, companyId: (await one<{ id: string }>(pool, 'SELECT company_id AS id FROM company_members WHERE user_id = $1', [b.user.id])).id };
}
const post = (p: P, url: string, payload: unknown, k: string | null = key()) => app.inject({ method: 'POST', url, headers: auth(p.token, k ? { 'idempotency-key': k } : {}), payload: payload as Record<string, unknown> });
const acct = async (c: string, a: string) => Number((await one<{ b: string }>(pool, 'SELECT balance::text AS b FROM accounts WHERE company_id = $1 AND code = $2', [c, a])).b);
const recon = async (p: P) => ((await app.inject({ method: 'GET', url: '/api/v1/finance/reconciliation', headers: auth(p.token) })).json() as { checks: Array<{ key: string; ok: boolean }> }).checks.filter((c) => !c.ok);
const code = (e: unknown) => (e as { details?: { reason?: string }; code?: string }).details?.reason ?? (e as { code?: string }).code;
const buy = (c: P, siteId: string, kg: number, k = key(), commit = true) => v3522.npcBuy(pool, { worldId, companyId: c.companyId, siteId, product: 'fresh_oil', kg, idempotencyKey: k, now: clock.now(), commit });
const sell = (c: P, lotId: string, q: number, k = key(), commit = true) => v3522.npcSell(pool, { worldId, companyId: c.companyId, lotId, quantity: q, idempotencyKey: k, now: clock.now(), commit });
const D1 = 'IT-CORATINA-01'; const CV = 'Coratina';
let I: P; let A: P; let A2: P; let siteI: string;
const win = cultivarHarvestWindows(reg, CV).oil;

beforeAll(async () => {
  ({ pool } = await freshDatabase('2026-11-23T00:00:00.000Z', { recurring: false }));
  worldId = await v3522.createWorldV3522(pool, { name: 'Mondo alpha NPC', epochAt: epoch, seed: 'b01', clockMode: 'virtual', climateMode: 'synthetic_test' });
  const { configFromEnv, buildApp } = await import('@olive/api');
  ({ app } = await buildApp({ pool, clock, config: { ...configFromEnv({ NODE_ENV: 'test', API_ENGINE: '3.5.22' }), defaultWorldName: 'Mondo alpha NPC', sessionTtlHours: 24 * 90 }, disableOutboxPolling: true }));
  I = await player('Industriale', D1, CV, 'I'); A = await player('Agricola', D1, CV, 'I'); A2 = await player('Agricola2', D1, CV, 'I');
  const r = await post(I, '/api/v1/industry/sites/rent', { districtId: D1, level: 1 }); expect(r.statusCode, r.body).toBe(201); siteI = (r.json() as { siteId: string }).siteId;
  for (const b of [['machines', { family: 'FR', level: 1 }], ['tanks', { kind: 'inox', level: 1 }], ['tanks', { kind: 'inox', level: 1 }], ['tanks', { kind: 'inox', level: 1 }], ['tanks', { kind: 'inox', level: 1 }]] as const)
    expect((await post(I, `/api/v1/industry/sites/${siteI}/${b[0]}`, b[1])).statusCode).toBe(201);
}, 600_000);
afterAll(async () => { await app?.close(); await pool?.end(); });

describe('Guardie: solo alpha sandbox, mai produzione', () => {
  it('mondo non registrato → ALPHA_DISABLED; produzione → rifiuto; nessuna rotta nell’API ordinaria', async () => {
    await expect(v3522.alphaMarketParams(pool, worldId)).rejects.toMatchObject({ details: { reason: 'ALPHA_DISABLED' } });
    expect((await app.inject({ method: 'GET', url: '/api/v1/alpha/npc-market', headers: auth(I.token) })).statusCode).toBe(404);
    const prev = process.env.NODE_ENV; process.env.NODE_ENV = 'production';
    try { await expect(v3522.enableAlphaMarket(pool, worldId)).rejects.toThrow(/produzione/); } finally { process.env.NODE_ENV = prev; }
    const p = await v3522.enableAlphaMarket(pool, worldId);
    expect(p).toEqual({ k: 1, f: 0.1, m: 1, lambda: 1, lambdaSemi: 1, scenario: 'base' });
    process.env.NODE_ENV = 'production';
    try { await expect(v3522.alphaMarketParams(pool, worldId)).rejects.toMatchObject({ details: { reason: 'ALPHA_DISABLED' } }); } finally { process.env.NODE_ENV = prev; }
    expect((await one<{ n: number }>(pool, `SELECT count(*)::int AS n FROM worlds w JOIN alpha_market_worlds a ON a.world_id = w.id WHERE w.clock_mode <> 'virtual'`, [])).n).toBe(0);
  });
});

describe('Acquisto NPC', () => {
  it('solo in campagna; riserva = k × capacità compatibile entro il tetto f; prezzo ≥ Pbase; contabilità; idempotenza; concorrenza', async () => {
    await expect(buy(I, siteI, 1000)).rejects.toMatchObject({ details: { reason: 'OUT_OF_CAMPAIGN' } });
    await goTo(win[0] + 1);
    const q = await buy(I, siteI, 2000, 'q', false) as { quote: { pBaseEur: string; goodsEur: string; freightEur: string; totalEur: string; poolO0Kg: number; capacityKg: number } };
    const pb = alphaPbase(reg, 'fresh_oil', CV, reg.param<number>('market.fresh_reference_Q'))!;
    expect(q.quote.poolO0Kg).toBeCloseTo(q.quote.capacityKg * 1.0, 2); // k = 1
    // M12-B06 (N3): il preventivo non crea la riserva né sottrae il tetto
    expect(await one<{ n: number }>(pool, `SELECT count(*)::int AS n FROM alpha_npc_offer_pools WHERE company_id = $1`, [I.companyId])).toEqual({ n: 0 });
    expect(Number(q.quote.goodsEur)).toBeGreaterThanOrEqual(Number(pb.times(2000).toFixed(2)));
    expect(q.quote.freightEur).toBe((2000 * reg.param<number>('market.local_fresh_eur_kg')).toFixed(2));
    const cash0 = await acct(I.companyId, '1000'); const inv0 = await acct(I.companyId, '1200');
    const k1 = key(); const b1 = await buy(I, siteI, 2000, k1) as { lotId: string; goodsEur: string; freightEur: string };
    expect((await buy(I, siteI, 2000, k1) as { replay: boolean }).replay).toBe(true); // idempotente: nessun doppio consumo
    const tot = Number(b1.goodsEur) + Number(b1.freightEur);
    expect(await acct(I.companyId, '1000')).toBeCloseTo(cash0 - tot, 2);
    expect(await acct(I.companyId, '1200')).toBeCloseTo(inv0 + tot, 2);
    const lot = await one<{ attributes: { origin: string }; reserved_quantity: string }>(pool, 'SELECT attributes, reserved_quantity::text FROM inventory_lots WHERE id = $1', [b1.lotId]);
    expect(lot.attributes.origin).toBe('npc_purchase'); expect(Number(lot.reserved_quantity)).toBe(2000); // in coda di molitura
    const cap = await one<{ cap_kg: string; allocated_kg: string }>(pool, `SELECT cap_kg::text, allocated_kg::text FROM alpha_npc_district_caps WHERE world_id = $1 AND district_id = $2`, [worldId, D1]);
    expect(Number(cap.allocated_kg)).toBeLessThanOrEqual(Number(cap.cap_kg));
    const pool1 = await one<{ o0_kg: string; remaining_kg: string }>(pool, `SELECT o0_kg::text, remaining_kg::text FROM alpha_npc_offer_pools WHERE company_id = $1`, [I.companyId]);
    expect(Number(pool1.o0_kg) - Number(pool1.remaining_kg)).toBeCloseTo(2000, 3);
    // concorrenza (M12-B07-B N3: niente riserve, disponibilità = min(limite individuale, tetto del distretto) consumata solo all'acquisto):
    // FIXTURE residuo del tetto del distretto portato a 1.500 kg; due acquisti simultanei da 1.000 → uno solo
    await pool.query(`UPDATE alpha_npc_district_caps SET cap_kg = allocated_kg + 1500 WHERE world_id = $1 AND district_id = $2`, [worldId, D1]);
    const rs = await Promise.allSettled([buy(I, siteI, 1000), buy(I, siteI, 1000)]);
    expect(rs.map((r) => (r.status === 'fulfilled' ? 'ok' : code(r.reason))).sort()).toEqual(['NPC_OFFER_EXHAUSTED', 'ok']);
    await buy(I, siteI, 500); // esattamente il residuo
    await expect(buy(I, siteI, 1)).rejects.toMatchObject({ details: { reason: 'NPC_OFFER_EXHAUSTED' } });
    const capLeft = await one<{ c: string; a: string }>(pool, `SELECT cap_kg::text AS c, allocated_kg::text AS a FROM alpha_npc_district_caps WHERE world_id = $1 AND district_id = $2`, [worldId, D1]);
    expect(Number(capLeft.a)).toBeCloseTo(Number(capLeft.c), 3); // tetto esaurito esattamente, mai superato
    // senza linea compatibile nessuna offerta
    await expect(v3522.npcBuy(pool, { worldId, companyId: A.companyId, siteId: siteI, product: 'fresh_oil', kg: 10, idempotencyKey: key(), now: clock.now(), commit: true })).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect(await recon(I)).toEqual([]);
  });
});

describe('Vendita NPC', () => {
  let ownLot: string; let ownLot2: string; let npcLot: string;
  it('olive proprie a prezzo ≤ Pbase; domanda condivisa fra aziende, concorrenza, esaurimento; nessuna rivendita di merce NPC', async () => {
    const pb = alphaPbase(reg, 'fresh_oil', CV, 85)!;
    const mk = (c: P, kg: number) => withTx(pool, (tx) => v3522.insertFreshLotForTest(tx, { worldId, companyId: c.companyId, districtId: D1, cultivar: CV, category: 'oil', kg, bookValueEur: (kg * 0.4).toFixed(2), quality: 85, health: 1, maturity: { table: 'turning', oil: 'optimal' }, at: clock.now(), season: 1 }));
    ownLot = await mk(A, 3000); ownLot2 = await mk(A2, 3000);
    const q = await sell(A, ownLot, 1000, 'q', false) as { quote: { goodsEur: string; demandD0: number } };
    expect(Number(q.quote.goodsEur)).toBeLessThanOrEqual(Number(pb.times(1000).toFixed(2)) + 0.01);
    expect(Number(q.quote.goodsEur)).toBeGreaterThan(0);
    const rev0 = await acct(A.companyId, '4000'); const cash0 = await acct(A.companyId, '1000'); const cogs0 = await acct(A.companyId, '5000');
    const s1 = await sell(A, ownLot, 1000) as { goodsEur: string; cogsEur: string };
    expect(await acct(A.companyId, '4000') - rev0).toBeCloseTo(Number(s1.goodsEur), 2);
    expect(await acct(A.companyId, '1000') - cash0).toBeCloseTo(Number(s1.goodsEur), 2);
    expect(await acct(A.companyId, '5000') - cogs0).toBeCloseTo(400, 2); // costo storico della quota venduta
    // domanda condivisa: due aziende in parallelo, la riserva scende della somma
    const d0 = await one<{ remaining: string }>(pool, `SELECT remaining::text FROM alpha_npc_demand_pools WHERE world_id = $1 AND district_id = $2 AND product = 'fresh_oil'`, [worldId, D1]);
    await Promise.all([sell(A, ownLot, 500), sell(A2, ownLot2, 500)]);
    const d1 = await one<{ remaining: string }>(pool, `SELECT remaining::text FROM alpha_npc_demand_pools WHERE world_id = $1 AND district_id = $2 AND product = 'fresh_oil'`, [worldId, D1]);
    expect(Number(d0.remaining) - Number(d1.remaining)).toBeCloseTo(1000, 3);
    // esaurimento (FIXTURE: domanda residua ridotta)
    await pool.query(`UPDATE alpha_npc_demand_pools SET remaining = 300 WHERE world_id = $1 AND district_id = $2 AND product = 'fresh_oil'`, [worldId, D1]);
    await expect(sell(A, ownLot, 301)).rejects.toMatchObject({ details: { reason: 'NPC_DEMAND_EXHAUSTED' } });
    await sell(A, ownLot, 300);
    await expect(sell(A2, ownLot2, 1)).rejects.toMatchObject({ details: { reason: 'NPC_DEMAND_EXHAUSTED' } });
    // FIXTURE: lotto marcato d'origine NPC e suo derivato senza trasformazione → rivendita vietata
    npcLot = await mk(A2, 100); await pool.query(`UPDATE inventory_lots SET attributes = attributes || '{"origin":"npc_purchase"}'::jsonb WHERE id = $1`, [npcLot]);
    await expect(sell(A2, npcLot, 10)).rejects.toMatchObject({ details: { reason: 'NPC_RESALE_FORBIDDEN' } });
    const child = await mk(A2, 50); await pool.query(`INSERT INTO lot_lineage(parent_lot_id, child_lot_id, consumed_quantity, unit) VALUES ($1,$2,50,'kg')`, [npcLot, child]);
    await expect(sell(A2, child, 10)).rejects.toMatchObject({ details: { reason: 'NPC_RESALE_FORBIDDEN' } });
    for (const p of [A, A2]) expect(await recon(p)).toEqual([]);
  });
  it('olio sfuso EVO prodotto dalle olive NPC (trasformate) vendibile a ≤ Pbase; nessun arbitraggio NPC→NPC', async () => {
    await goTo(win[0] + 30); // molitura completata elaborando gli eventi intermedi
    const oil = await many<{ id: string; quantity: string; book_value: string }>(pool, `SELECT l.id, l.quantity::text, l.book_value::text FROM inventory_lots l JOIN storage_locations s ON s.id = l.location_id WHERE l.company_id = $1 AND l.product_code = 'OIL' AND s.type = 'inox_tank' AND l.quantity > 0`, [I.companyId]);
    expect(oil.length).toBeGreaterThan(0);
    const L = Math.floor(Number(oil[0]!.quantity) / 2);
    const s = await sell(I, oil[0]!.id, L) as unknown as { goodsEur: string; quote: { avgEur: string; quality: number; pBaseEur: string; priceDetail: { anchorEurL: number; qualityFactor: number } } };
    // M12-B02 (DEC-242): Pbase = ancora seed_bulk_Q90 × fattore di qualità del lotto (una sola volta)
    expect(s.quote.priceDetail.anchorEurL).toBe(reg.param<number>(`oil.profile.${CV}.seed_bulk_Q90_eur_L`));
    expect(Number(s.quote.pBaseEur)).toBeCloseTo(alphaPbase(reg, 'bulk_oil', CV, s.quote.quality)!.toNumber(), 3);
    expect(Number(s.quote.avgEur)).toBeLessThanOrEqual(Number(s.quote.pBaseEur) + 1e-6);
    // arbitraggio: per gli stessi beni il prezzo d'acquisto NPC (≥ Pbase) non è mai inferiore a quello di vendita (≤ Pbase)
    const t = await many<{ side: string; product: string; goods_eur: string; quantity: string; pbase_eur: string }>(pool, `SELECT side, product, goods_eur::text, quantity::text, pbase_eur::text FROM alpha_npc_trades WHERE world_id = $1`, [worldId]);
    for (const x of t) {
      const avg = Number(x.goods_eur) / Number(x.quantity);
      if (x.side === 'buy') expect(avg).toBeGreaterThanOrEqual(Number(x.pbase_eur) - 1e-6); else expect(avg).toBeLessThanOrEqual(Number(x.pbase_eur) + 1e-6);
    }
    expect(await recon(I)).toEqual([]);
  });
});

describe('Rinnovo annuale senza riporto', () => {
  it('all’annata successiva nuove riserve piene; le precedenti restano chiuse', async () => {
    const S = reg.param<number>('clock.season_real_h');
    await goTo(S + win[0] + 1);
    const b = await buy(I, siteI, 100) as { quote: { season: number; poolO0Kg: number; poolRemainingKg: number } };
    expect(b.quote.season).toBe(2);
    expect(b.quote.poolRemainingKg).toBeCloseTo(b.quote.poolO0Kg, 3); // nuova riserva intera
    const rows = await many<{ season_no: number; remaining_kg: string }>(pool, `SELECT season_no, remaining_kg::text FROM alpha_npc_offer_pools WHERE company_id = $1 ORDER BY season_no`, [I.companyId]);
    expect(rows.map((r) => r.season_no)).toEqual([1, 2]);
    // nessun riporto: il tetto dell'annata 1 resta esaurito (stato informativo, N3), l'annata 2 riparte dal limite pieno
    const c1 = await one<{ c: string; a: string }>(pool, `SELECT cap_kg::text AS c, allocated_kg::text AS a FROM alpha_npc_district_caps WHERE world_id = $1 AND district_id = $2 AND season_no = 1`, [worldId, D1]);
    expect(Number(c1.a)).toBeCloseTo(Number(c1.c), 3);
    expect(await recon(I)).toEqual([]);
  });
});
