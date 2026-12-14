/**
 * M12-B07-B — deliberazioni B07-A approvate (sandbox `b07_v1`): N3 anti-accaparramento, N6 fasce dello sfuso.
 * FIXTURE DI TEST dichiarate: apporto di capitale, lotto confezionato e lotto d'olio in serbatoio inseriti direttamente.
 * Tutti i prerequisiti di gioco (sedi, macchine, vasche, packaging, campagne) sono acquistati con le API reali.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { drainDue, many, one, postEntry, v3522, V3522_ENGINE_VERSION, withTx, type Pool } from '@olive/database';
import { loadBalance } from '@olive/balance/v3522';
import { bulkOilPrice } from '@olive/simulation/v3522';
import { VirtualClock } from '@olive/simulation';
import { randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { freshDatabase, auth, uniqueEmail } from './helpers';

const reg = loadBalance(); const epoch = new Date('2026-11-30T00:00:00.000Z'); const H = 3_600_000;
let pool: Pool; let worldId: string; let app: Awaited<ReturnType<typeof import('@olive/api').buildApp>>['app'];
const clock = new VirtualClock(new Date(epoch.getTime() + 0.25 * H), { allowVirtual: true });
const at = (h: number) => new Date(epoch.getTime() + h * H);
let nowH = 0.25;
const goTo = async (h: number) => { for (let i = 0; i < 6000; i++) { const r = await drainDue(pool, v3522.handlersV3522({}), { workerId: 'b07', now: at(h), leaseSeconds: 60, engineVersion: V3522_ENGINE_VERSION }); if (r.processed === 0) break; } clock.set(at(h)); nowH = h; };
type P = { token: string; companyId: string; siteId: string };
const post = (p: P, url: string, payload: unknown) => app.inject({ method: 'POST', url, headers: auth(p.token, { 'idempotency-key': randomUUID() }), payload: payload as Record<string, unknown> });
const get = (p: P, url: string) => app.inject({ method: 'GET', url, headers: auth(p.token) });
const acct = async (c: string, code: string) => Number((await one<{ b: string }>(pool, 'SELECT balance::text AS b FROM accounts WHERE company_id = $1 AND code = $2', [c, code])).b);
const recon = async (p: P) => ((await get(p, '/api/v1/finance/reconciliation')).json() as { checks: Array<{ ok: boolean; name?: string }> }).checks.filter((x) => !x.ok);
const caps = async () => many<{ d: string; s: number; a: string }>(pool, 'SELECT district_id AS d, season_no AS s, allocated_kg::text AS a FROM alpha_npc_district_caps WHERE world_id = $1 ORDER BY 1, 2', [worldId]);
const pools = async (c: string) => Number((await one<{ n: string }>(pool, 'SELECT count(*)::text AS n FROM alpha_npc_offer_pools WHERE company_id = $1', [c])).n);
const evidence: Record<string, unknown> = {};

async function player(district: string, cultivar: string, site: Array<[string, unknown]> = [], cash = 0, opts: { playerLevel?: number; siteLevel?: number } = {}): Promise<P> {
  const r = (await app.inject({ method: 'POST', url: '/api/v1/auth/register', payload: { email: uniqueEmail('b07'), password: 'password-sicura-123', displayName: 'B06', timezone: 'Europe/Rome' } })).json() as { token: string; user: { id: string } };
  await app.inject({ method: 'POST', url: '/api/v1/companies', headers: auth(r.token), payload: { name: `B07 ${randomUUID().slice(0, 6)}` } });
  expect((await app.inject({ method: 'POST', url: '/api/v1/onboarding/starter', headers: auth(r.token), payload: { districtId: district, cultivar, tech: 'T' } })).statusCode).toBe(201);
  const companyId = (await one<{ id: string }>(pool, 'SELECT company_id AS id FROM company_members WHERE user_id = $1', [r.user.id])).id;
  const p: P = { token: r.token, companyId, siteId: '' };
  if (cash > 0) await withTx(pool, (tx) => postEntry(tx, { companyId, eventId: `test-fixture:cash:${companyId}`, postingKey: 'fixture', effectiveAt: clock.now(), description: 'FIXTURE DI TEST: apporto di capitale', lines: [{ accountCode: '1000', debit: cash.toFixed(2) }, { accountCode: '3000', credit: cash.toFixed(2) }] }));
  if (opts.playerLevel) await pool.query('UPDATE companies SET player_level = $2 WHERE id = $1', [companyId, opts.playerLevel]); // FIXTURE DI TEST dichiarata
  p.siteId = await rentSite(p, district, opts.siteLevel ?? 1);
  for (const [k, b] of site) expect((await post(p, `/api/v1/industry/sites/${p.siteId}/${k}`, b)).statusCode).toBe(201);
  return p;
}
async function rentSite(p: P, district: string, level = 1): Promise<string> {
  const s = await post(p, '/api/v1/industry/sites/rent', { districtId: district, level });
  expect(s.statusCode, s.body).toBe(201);
  return (s.json() as { siteId: string }).siteId;
}
async function packagedFixture(p: P, siteId: string, units: number): Promise<string> {
  return withTx(pool, async (tx) => {
    const loc = await v3522.siteWarehouseLocation(tx, siteId); const v = (units * 4).toFixed(2);
    const id = (await one<{ id: string }>(tx, `INSERT INTO inventory_lots(world_id, company_id, location_id, product_code, category_code, unit, quantity, book_value, quality_score, last_quality_at, decay_per_hour, produced_at, cultivar_code, harvest_season, attributes)
      VALUES ($1,$2,$3,'OIL','EVO','l',$4,$5,90,$6,0,$6,'Nocellara',1,$7) RETURNING id`, [worldId, p.companyId, loc, units, v, clock.now(), JSON.stringify({ reference: 'Nocellara|IM|olio GDO|IM|PK06', formatId: 'PK06', netPerUnit: 1, units, cls: 'EVO', pack: true })])).id;
    await tx.query(`INSERT INTO stock_movements(world_id, company_id, event_id, lot_id, movement_type, quantity, value, quality_at, created_at) VALUES ($1,$2,$3,$4,'produce',$5,$6,90,$7)`, [worldId, p.companyId, `test-fixture:lot:${id}`, id, units, v, clock.now()]);
    await postEntry(tx, { companyId: p.companyId, eventId: `test-fixture:${id}`, postingKey: 'fixture', effectiveAt: clock.now(), description: 'FIXTURE DI TEST: lotto confezionato', lines: [{ accountCode: '1200', debit: v }, { accountCode: '3000', credit: v }] });
    return id;
  });
}

beforeAll(async () => {
  ({ pool } = await freshDatabase('2026-11-23T00:00:00.000Z', { recurring: false }));
  worldId = await v3522.createWorldV3522(pool, { name: 'b07', epochAt: epoch, seed: 'b07', clockMode: 'virtual', climateMode: 'synthetic_test' });
  await v3522.enableAlphaMarket(pool, worldId, 'b07_v1');
  const { configFromEnv, buildApp } = await import('@olive/api');
  ({ app } = await buildApp({ pool, clock, config: { ...configFromEnv({ NODE_ENV: 'test', API_ENGINE: '3.5.22' }), defaultWorldName: 'b07' }, disableOutboxPolling: true }));
}, 300000);
afterAll(async () => {
  mkdirSync('docs/m12-b07b', { recursive: true });
  writeFileSync('docs/m12-b07b/evidenze_npc.json', JSON.stringify({ generatedBy: 'tests/integration/m12-b06.test.ts', balance: reg.version, scenario: 'b07_v1', ...evidence }, null, 1));
  await app?.close(); await pool?.end();
});

describe('M12-B07-B — N3 e N6 (sfuso NPC)', () => {
  const bulk = (p: P, liters: number, commit: boolean, band?: 'standard' | 'selezione' | 'premium', expectedTotalEur?: string) => v3522.npcBuyBulk(pool, { worldId, companyId: p.companyId, siteId: p.siteId, liters, ...(band ? { band } : {}), idempotencyKey: commit ? randomUUID() : 'quote', now: clock.now(), commit, ...(expectedTotalEur ? { expectedTotalEur } : {}) });
  type BQ = { quote: { goodsEur: string; avgEurL: string; pBaseEurL: string; quality: number; cls: string; band: string; reserveO0L: number; reserveRemainingL: number; maxLiters: number; blocked: string | null } };
  const used = async (d: string) => Number((await one<{ a: string }>(pool, `SELECT allocated_kg::text AS a FROM alpha_npc_district_caps WHERE world_id = $1 AND district_id = $2`, [worldId, d])).a);
  const D_ = 'IT-NOCELLARA-04'; const CV = 'Nocellara';
  let A: P; let B: P;
  it('N3: preventivi concorrenti senza consumo; nessuna sottrazione per il solo possesso di impianti', async () => {
    A = await player(D_, CV, [['machines', { family: 'IM', level: 1 }], ['tanks', { kind: 'inox', level: 1 }], ['tanks', { kind: 'inox', level: 1 }]], 200000);
    B = await player(D_, CV, [['machines', { family: 'IM', level: 1 }], ['tanks', { kind: 'inox', level: 1 }], ['tanks', { kind: 'inox', level: 1 }]], 200000);
    await goTo(nowH + 1.5);
    const qs = await Promise.all([bulk(A, 1000, false, 'selezione'), bulk(B, 1000, false, 'selezione'), bulk(A, 1000, false, 'premium'), bulk(B, 2000, false, 'standard')]) as BQ[];
    for (const q of qs) expect(q.quote.blocked).toBeNull();
    const cap = await one<{ a: string }>(pool, `SELECT allocated_kg::text AS a FROM alpha_npc_district_caps WHERE world_id = $1 AND district_id = $2`, [worldId, D_]).catch(() => ({ a: '0' }));
    expect(Number(cap.a)).toBe(0); // né preventivi né impianti consumano il tetto
    expect(Number((await one<{ n: string }>(pool, 'SELECT count(*)::text AS n FROM alpha_npc_offer_pools WHERE company_id = ANY($1::uuid[])', [[A.companyId, B.companyId]])).n)).toBe(0);
    // la qualità del preventivo non cambia riaprendolo (nessuna rigenerazione opportunistica)
    const again = await bulk(A, 1000, false, 'selezione') as BQ; expect(again.quote.quality).toBe(qs[0]!.quote.quality);
  });
  it('N6: fasce EVO con Q effettiva nella fascia, prezzo dal nodo di qualità una volta, curva unica sul cumulato (il cambio fascia non la azzera)', async () => {
    const res: Record<string, unknown> = {};
    for (const band of ['standard', 'selezione', 'premium'] as const) {
      const q = await bulk(A, 1000, false, band) as BQ;
      const [lo, hi] = band === 'standard' ? [70, 85] : band === 'selezione' ? [85, 95] : [95, 100.0001];
      expect(q.quote.cls).toBe('EVO'); expect(q.quote.quality).toBeGreaterThanOrEqual(lo); expect(q.quote.quality).toBeLessThan(hi);
      expect(Number(q.quote.pBaseEurL)).toBeCloseTo(bulkOilPrice(reg, CV, q.quote.quality)!.pBaseEurL.toNumber(), 2); // Q mostrata arrotondata al centesimo
      res[band] = q.quote;
    }
    const q1 = await bulk(A, 1000, false, 'selezione') as BQ;
    const before = await used(D_).catch(() => 0) as number;
    await bulk(A, 1000, true, 'selezione', q1.quote.goodsEur);
    const kpl = (() => { const rp = reg.param<{ baseline_oil_density: number; baseline_cultivar: Record<string, { oil_mass_fraction: number }> }>('market.reference_pass_through'); return rp.baseline_oil_density / rp.baseline_cultivar[CV]!.oil_mass_fraction; })();
    expect(await used(D_)).toBeCloseTo(before + 1000 * kpl, 2); // consumo solo all'acquisto, in olive equivalenti
    // cambio fascia: la curva prosegue dal cumulato (residuo individuale ridotto di 1.000 L)
    const qp = await bulk(A, 1000, false, 'premium') as BQ;
    expect(qp.quote.reserveRemainingL).toBeCloseTo(q1.quote.reserveRemainingL - 1000, 3);
    const fresh = v3522; void fresh;
    res.curveAfterSwitch = { remainingBefore: q1.quote.reserveRemainingL, remainingAfter: qp.quote.reserveRemainingL };
    // preventivo cambiato: nessuna conferma silenziosa, nuovo preventivo restituito
    await expect(bulk(A, 1000, true, 'premium', '1.00')).rejects.toMatchObject({ details: { reason: 'QUOTE_CHANGED' } });
    evidence.n6 = res;
  });
  it('N3: acquisti atomici concorrenti con tetto insufficiente; acquisto fallito senza effetti; cumulato conservato dopo la vendita dell’impianto', async () => {
    const kpl = (() => { const rp = reg.param<{ baseline_oil_density: number; baseline_cultivar: Record<string, { oil_mass_fraction: number }> }>('market.reference_pass_through'); return rp.baseline_oil_density / rp.baseline_cultivar[CV]!.oil_mass_fraction; })();
    // FIXTURE DI TEST dichiarata: tetto del distretto ridotto in modo che la quota Selezione (45%) lasci 1,5 IBC ai due concorrenti
    const u = await used(D_); const selBought = Number((await one<{ q: string }>(pool, `SELECT coalesce(sum(quantity),0)::text AS q FROM alpha_npc_trades WHERE district_id = $1 AND detail->>'band' = 'selezione'`, [D_])).q);
    await pool.query(`UPDATE alpha_npc_district_caps SET cap_kg = $3 WHERE world_id = $1 AND district_id = $2`, [worldId, D_, Math.max(u + 1, (selBought + 1500) * kpl / 0.45).toFixed(3)]);
    const qa = await bulk(A, 1000, false, 'selezione') as BQ; const qb = await bulk(B, 1000, false, 'selezione') as BQ;
    const cashA = await acct(A.companyId, '1000'); const cashB = await acct(B.companyId, '1000');
    const rs = await Promise.allSettled([bulk(A, 1000, true, 'selezione', qa.quote.goodsEur), bulk(B, 1000, true, 'selezione', qb.quote.goodsEur)]);
    const ok = rs.filter((r) => r.status === 'fulfilled').length; expect(ok, JSON.stringify(rs.map((r) => r.status === 'rejected' ? r.reason.message : 'ok'))).toBe(1);
    const failed = rs.find((r) => r.status === 'rejected') as PromiseRejectedResult; expect(['NPC_OFFER_EXHAUSTED', 'QUOTE_CHANGED']).toContain(failed.reason.details?.reason);
    expect(await used(D_)).toBeCloseTo(u + 1000 * kpl, 2); // un solo consumo
    const loser = rs[0]!.status === 'rejected' ? A : B; const cash0 = loser === A ? cashA : cashB;
    expect(await acct(loser.companyId, '1000')).toBeCloseTo(cash0, 2); // nessun pagamento né lotto per l'acquisto fallito
    const pA = Number((await one<{ q: string }>(pool, `SELECT coalesce(sum(quantity),0)::text AS q FROM alpha_npc_trades WHERE company_id = $1 AND side = 'buy'`, [A.companyId])).q);
    // il cumulato non dipende dagli impianti: vendita/dismissione della linea → limite 0, acquisti conservati
    await pool.query(`UPDATE ind_assets SET status = 'end_of_life' WHERE site_id = $1 AND family = 'IM'`, [A.siteId]); // FIXTURE DI TEST: linea non più attiva
    await expect(bulk(A, 1000, false, 'selezione')).rejects.toMatchObject({ details: { reason: 'NO_PACKAGING_LINE' } }); // limite 0 senza capacità attiva
    expect(Number((await one<{ q: string }>(pool, `SELECT coalesce(sum(quantity),0)::text AS q FROM alpha_npc_trades WHERE company_id = $1 AND side = 'buy'`, [A.companyId])).q)).toBe(pA);
    await pool.query(`UPDATE ind_assets SET status = 'active' WHERE site_id = $1 AND family = 'IM'`, [A.siteId]);
    for (const p of [A, B]) expect(await recon(p)).toEqual([]);
  });
  it('N3: migrazione delle riserve precedenti — consumo ricalcolato dagli acquisti effettivi, nessuna disponibilità duplicata', async () => {
    const C = await player('IT-NOCELLARA-03', 'Nocellara', [['machines', { family: 'IM', level: 1 }], ['tanks', { kind: 'inox', level: 1 }]], 100000);
    await goTo(nowH + 1.5);
    const q = await bulk(C, 1000, false, 'premium') as BQ;
    await bulk(C, 1000, true, 'premium', q.quote.goodsEur);
    const real = Number((await one<{ a: string }>(pool, `SELECT allocated_kg::text AS a FROM alpha_npc_district_caps WHERE world_id = $1 AND district_id = 'IT-NOCELLARA-03'`, [worldId])).a);
    // FIXTURE: stato «pre-B07» con riserva non usata inclusa nel consumo e basis NULL
    await pool.query(`UPDATE alpha_npc_district_caps SET allocated_kg = allocated_kg + 50000, consumption_basis = NULL WHERE world_id = $1 AND district_id = 'IT-NOCELLARA-03'`, [worldId]);
    await bulk(C, 1000, false, 'premium');
    const v = await one<{ a: string; b: string }>(pool, `SELECT allocated_kg::text AS a, consumption_basis AS b FROM alpha_npc_district_caps WHERE world_id = $1 AND district_id = 'IT-NOCELLARA-03'`, [worldId]);
    expect(v.b).toBe(null); // il preventivo non scrive (SAVEPOINT)
    const q2 = await bulk(C, 1000, false, 'premium') as BQ;
    await bulk(C, 1000, true, 'premium', q2.quote.goodsEur);
    const v2 = await one<{ a: string; b: string }>(pool, `SELECT allocated_kg::text AS a, consumption_basis AS b FROM alpha_npc_district_caps WHERE world_id = $1 AND district_id = 'IT-NOCELLARA-03'`, [worldId]);
    expect(v2.b).toBe('purchases'); expect(Number(v2.a)).toBeCloseTo(real * 2, 2); // due acquisti effettivi, nessuna riserva fantasma
  });
});
