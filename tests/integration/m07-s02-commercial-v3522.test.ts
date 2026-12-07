import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { many, one, v3522, withTx, type Pool } from '@olive/database';
import { VirtualClock } from '@olive/simulation';
import { freshDatabase, auth, uniqueEmail } from './helpers';

/**
 * M07-S02 su PostgreSQL isolato: CRM e agenti (OE-027), commesse B2B e priorità (OE-028), centro vendita (OE-029).
 * FIXTURE DI TEST dichiarate: clienti e offerte (`origin = 'test_fixture'`: in produzione nascono dal CRM, P0-15/P0-16)
 * e lotti di olio confezionato. Verifiche: accettazione/rifiuto idempotenti e concorrenti, priorità, compatibilità,
 * riserve senza doppia assegnazione, riordino con riallocazione, scadenze, conservazione della massa, nessuna scrittura
 * contabile né penalità automatica, blocchi P0-09/P0-15/MIG-DISC-26.
 */
const epoch = new Date('2026-11-30T00:00:00.000Z'); const H = 3_600_000;
let pool: Pool; let worldId: string;
let app: Awaited<ReturnType<typeof import('@olive/api').buildApp>>['app'];
const clock = new VirtualClock(new Date(epoch.getTime() + 1 * H), { allowVirtual: true });
let seq = 0; const key = () => `m07s02-${Date.now()}-${++seq}-abcdef`;
const at = (h: number) => new Date(epoch.getTime() + h * H);
interface P { token: string; companyId: string }
async function player(name: string): Promise<P> {
  const r = await app.inject({ method: 'POST', url: '/api/v1/auth/register', payload: { email: uniqueEmail('m07s02'), password: 'password-sicura-123', displayName: name, timezone: 'Europe/Rome' } });
  const b = r.json() as { token: string; user: { id: string } };
  await app.inject({ method: 'POST', url: '/api/v1/companies', headers: auth(b.token), payload: { name: `Az ${name} ${Math.random().toString(36).slice(2, 7)}` } });
  expect((await app.inject({ method: 'POST', url: '/api/v1/onboarding/starter', headers: auth(b.token), payload: { districtId: 'IT-NOCELLARA-01', cultivar: 'Nocellara', tech: 'T' } })).statusCode).toBe(201);
  return { token: b.token, companyId: (await one<{ id: string }>(pool, 'SELECT company_id AS id FROM company_members WHERE user_id = $1', [b.user.id])).id };
}
const post = (p: P, url: string, payload: unknown, k: string | null = key()) => app.inject({ method: 'POST', url, headers: auth(p.token, k ? { 'idempotency-key': k } : {}), payload: payload as Record<string, unknown> });
const put = (p: P, url: string, payload: unknown) => app.inject({ method: 'PUT', url, headers: auth(p.token), payload: payload as Record<string, unknown> });
const get = (p: P, url: string) => app.inject({ method: 'GET', url, headers: auth(p.token) });
const code = (r: { json: () => unknown }) => (r.json() as { error?: { code: string } }).error?.code;
const REF = 'Nocellara|IM|olio GDO|IM|PK06'; const REF_OTHER = 'Nocellara|IM|olio GDO|IM|PK07';
/** FIXTURE DI TEST: lotto di olio confezionato in bottiglie da 1 L. */
async function packagedOil(c: string, units: number, q: number, producedH: number) {
  return withTx(pool, async (tx) => {
    const loc = await v3522.ensureLocation(tx, worldId, c, 'IT-NOCELLARA-01', 'agri_depot');
    return (await one<{ id: string }>(tx, `INSERT INTO inventory_lots(world_id, company_id, location_id, product_code, category_code, unit, quantity, book_value, quality_score, last_quality_at, decay_per_hour, produced_at, cultivar_code, harvest_season, attributes)
      VALUES ($1,$2,$3,'OIL','EVO','kg',$4,$5,$6,$7,0,$7,'Nocellara',1,$8) RETURNING id`, [worldId, c, loc, units, units * 4, q, at(producedH), JSON.stringify({ reference: REF, formatId: 'PK06', netPerUnit: 1, units, cls: 'EVO', pack: true })])).id;
  });
}
/** FIXTURE DI TEST: cliente del bacino e offerta B2B. */
async function offer(c: string, o: { ref: string; units: number; qMin: number | null; dueH: number; price?: string }) {
  const cu = await one<{ id: string }>(pool, `INSERT INTO com_customers(world_id, district_id, customer_type, size_class, oil_l_annata, origin) VALUES ($1,'IT-NOCELLARA-01','GDO','medium',100000,'test_fixture') RETURNING id`, [worldId]);
  return (await one<{ id: string }>(pool, `INSERT INTO com_b2b_orders(world_id, company_id, customer_id, channel, reference_key, units, unit_price_eur, q_min, offered_at, due_at, origin)
    VALUES ($1,$2,$3,'GDO',$4,$5,$6,$7,$8,$9,'test_fixture') RETURNING id`, [worldId, c, cu.id, o.ref, o.units, o.price ?? '6.5000', o.qMin, at(1), at(o.dueH)])).id;
}
type Order = { id: string; status: string; priority: number | null; units: number; reservedUnits: number; penaltyFractionNow: number; blockedReason: string | null };
const b2b = async (p: P) => (await get(p, '/api/v1/commercial/b2b')).json() as { offers: Order[]; queue: Order[]; closed: Order[]; queueVersion: number };
const journal = async (c: string) => (await one<{ n: string }>(pool, 'SELECT count(*)::text AS n FROM journal_entries WHERE company_id = $1', [c])).n;
const lotQty = async (id: string) => one<{ q: string; r: string }>(pool, 'SELECT quantity::text AS q, reserved_quantity::text AS r FROM inventory_lots WHERE id = $1', [id]);

let A: P;
beforeAll(async () => {
  ({ pool } = await freshDatabase('2026-11-23T00:00:00.000Z', { recurring: false }));
  worldId = await v3522.createWorldV3522(pool, { name: 'Mondo 3.5.22 M07-S02', epochAt: epoch, seed: 'm07s02', clockMode: 'virtual' });
  const { configFromEnv, buildApp } = await import('@olive/api');
  ({ app } = await buildApp({ pool, clock, config: { ...configFromEnv({ NODE_ENV: 'test', API_ENGINE: '3.5.22' }), defaultWorldName: 'Mondo 3.5.22 M07-S02', sessionTtlHours: 24 * 90 }, disableOutboxPolling: true }));
  A = await player('Commesse');
});
afterAll(async () => { await app?.close(); await pool?.end(); });

describe('M07-S02 — OE-027 CRM e agenti', () => {
  it('capienza dagli uffici delle sedi, CRM vuoto senza P0-15, agenti consultabili ma non assumibili', async () => {
    const c = (await get(A, '/api/v1/commercial/crm')).json() as { offices: unknown[]; capacity: { clients: number; prospects: number }; entries: unknown[]; agents: Array<{ type: string; fixedEurAnnata: number }> };
    expect(c.offices).toEqual([]); // solo terreni: nessun ufficio
    expect(c.capacity).toEqual({ clients: 0, prospects: 0 });
    expect(c.entries).toEqual([]);
    expect(c.agents.map((a) => a.type)).toContain('Locale');
    const pv = (await post(A, '/api/v1/commercial/agents/preview', { staff: [{ type: 'Locale', count: 2 }] }, null)).json() as { plan: { fixedEurAnnata: number; prospectsAnnata: number; withinCapacity: boolean }; blocked: string[] };
    expect(pv.plan).toMatchObject({ fixedEurAnnata: 2000, prospectsAnnata: 60, withinCapacity: false });
    expect(pv.blocked.join(' ')).toMatch(/capienza/);
    const h = await post(A, '/api/v1/commercial/agents', { staff: [{ type: 'Locale', count: 1 }] });
    expect([h.statusCode, code(h)]).toEqual([409, 'ACTION_BLOCKED']);
    // CRM deduplicato: un cliente una sola volta per azienda
    const cu = await one<{ id: string }>(pool, `INSERT INTO com_customers(world_id, district_id, customer_type, size_class, origin) VALUES ($1,'IT-NOCELLARA-01','Ristorante','small','test_fixture') RETURNING id`, [worldId]);
    await pool.query(`INSERT INTO com_crm_entries(world_id, company_id, customer_id, stage, first_channel, first_season_no) VALUES ($1,$2,$3,'prospect','social',1)`, [worldId, A.companyId, cu.id]);
    await expect(pool.query(`INSERT INTO com_crm_entries(world_id, company_id, customer_id, stage, first_channel, first_season_no) VALUES ($1,$2,$3,'lead','search',1)`, [worldId, A.companyId, cu.id])).rejects.toThrow(/duplicate key/);
  });
});

describe('M07-S02 — OE-028 commesse B2B e priorità', () => {
  it('rifiuto senza penale, accettazione concorrente e idempotente, priorità, compatibilità, riallocazione, scadenze, massa e contabilità', async () => {
    const L1 = await packagedOil(A.companyId, 600, 88, 0.5);
    const L2 = await packagedOil(A.companyId, 200, 80, 0.75);
    const O1 = await offer(A.companyId, { ref: REF, units: 400, qMin: 85, dueH: 73 });
    const O2 = await offer(A.companyId, { ref: REF, units: 300, qMin: null, dueH: 73 });
    const O3 = await offer(A.companyId, { ref: REF_OTHER, units: 50, qMin: null, dueH: 73 });
    const O4 = await offer(A.companyId, { ref: REF, units: 10, qMin: null, dueH: 73 });
    const O5 = await offer(A.companyId, { ref: REF, units: 10, qMin: null, dueH: 1.5 });
    const j0 = await journal(A.companyId);
    expect((await b2b(A)).offers).toHaveLength(5);

    // rifiuto: nessuna penale, idempotente; una seconda decisione con altra chiave è rifiutata
    const kr = key();
    expect((await post(A, `/api/v1/commercial/b2b/offers/${O4}/reject`, {}, kr)).statusCode).toBe(201);
    expect((await post(A, `/api/v1/commercial/b2b/offers/${O4}/reject`, {}, kr)).statusCode).toBe(200);
    expect(code(await post(A, `/api/v1/commercial/b2b/offers/${O4}/accept`, {}))).toBe('VALIDATION_ERROR');
    // accettazione concorrente con la stessa chiave: un solo obbligo, una sola priorità
    const ka = key();
    const [r1, r2] = await Promise.all([post(A, `/api/v1/commercial/b2b/offers/${O1}/accept`, {}, ka), post(A, `/api/v1/commercial/b2b/offers/${O1}/accept`, {}, ka)]);
    expect([r1.statusCode, r2.statusCode].sort()).toEqual([200, 201]);
    let v = await b2b(A);
    expect(v.queue.map((o) => [o.id, o.priority, o.status, o.reservedUnits])).toEqual([[O1, 1, 'covered', 400]]);
    expect(v.queue[0]!.blockedReason).toMatch(/P0-09/);
    // secondo ordine: copre con il residuo di L1 e poi L2; terzo ordine incompatibile (nessun prodotto) saltato
    expect((await post(A, `/api/v1/commercial/b2b/offers/${O2}/accept`, {})).statusCode).toBe(201);
    expect((await post(A, `/api/v1/commercial/b2b/offers/${O3}/accept`, {})).statusCode).toBe(201);
    v = await b2b(A);
    expect(v.queue.map((o) => [o.id, o.priority, o.status, o.reservedUnits])).toEqual([[O1, 1, 'covered', 400], [O2, 2, 'covered', 300], [O3, 3, 'accepted', 0]]);
    expect(await lotQty(L1)).toEqual({ q: '600.000000', r: '600.000000' });
    expect(await lotQty(L2)).toEqual({ q: '200.000000', r: '100.000000' });
    // offerta con consegna già scaduta: non accettabile
    clock.set(at(2));
    expect(code(await post(A, `/api/v1/commercial/b2b/offers/${O5}/accept`, {}))).toBe('ACTION_BLOCKED');

    // riordino: versione obsoleta e insieme errato rifiutati; nuovo ordine rialloca deterministicamente
    expect(code(await put(A, '/api/v1/commercial/b2b/queue', { orderIds: [O2, O1, O3], expectedVersion: v.queueVersion - 1 }))).toBe('QUOTE_EXPIRED');
    expect(code(await put(A, '/api/v1/commercial/b2b/queue', { orderIds: [O2, O1], expectedVersion: v.queueVersion }))).toBe('VALIDATION_ERROR');
    const ro = await put(A, '/api/v1/commercial/b2b/queue', { orderIds: [O2, O1, O3], expectedVersion: v.queueVersion });
    expect(ro.statusCode, ro.body).toBe(200);
    v = await b2b(A);
    // O2 prende 300 da L1; O1 (Qmin 85) può usare solo L1: 300; L2 (Q 80) resta libero per O1
    expect(v.queue.map((o) => [o.id, o.priority, o.status, o.reservedUnits])).toEqual([[O2, 1, 'covered', 300], [O1, 2, 'accepted', 300], [O3, 3, 'accepted', 0]]);
    expect(await lotQty(L1)).toEqual({ q: '600.000000', r: '600.000000' });
    expect(await lotQty(L2)).toEqual({ q: '200.000000', r: '0.000000' });
    // nessuna doppia assegnazione: riserve attive = riservato dei lotti, una sola epoca attiva
    const act = await many<{ s: string }>(pool, `SELECT DISTINCT split_part(source_id, '#', 2) AS s FROM inventory_reservations WHERE company_id = $1 AND source_type = 'b2b_order' AND state = 'active'`, [A.companyId]);
    expect(act).toHaveLength(1);
    expect(await withTx(pool, (tx) => v3522.inventoryInvariantViolations(tx, A.companyId))).toEqual([]);

    // nuovo output (aggancio della produzione confezionata, eseguito dentro l'evento dello scheduler): copre O1
    const L3 = await packagedOil(A.companyId, 150, 90, 3);
    await withTx(pool, async (tx) => v3522.onPackagedOutput(tx, await v3522.loadWorldV3522(tx, worldId), A.companyId));
    v = await b2b(A);
    expect(v.queue.find((o) => o.id === O1)).toMatchObject({ status: 'covered', reservedUnits: 400 });
    expect(Number((await lotQty(L3)).r)).toBe(100);

    // scadenze: penalità mostrata per scaglione (non sommata), mai registrata automaticamente
    clock.set(at(73 + 7));
    v = await b2b(A);
    expect(v.queue.every((o) => o.penaltyFractionNow === 0.02)).toBe(true);
    clock.set(at(73 + 30));
    expect((await b2b(A)).queue.every((o) => o.penaltyFractionNow === 0.05)).toBe(true);
    // massa e contabilità: nessuna vendita né scrittura; lotti invariati
    expect(await journal(A.companyId)).toBe(j0);
    expect((await one<{ q: string }>(pool, `SELECT sum(quantity)::text AS q FROM inventory_lots WHERE company_id = $1 AND attributes ? 'reference'`, [A.companyId])).q).toBe('950.000000');
    expect((await many(pool, `SELECT 1 FROM com_b2b_orders WHERE company_id = $1 AND status = 'dispatched'`, [A.companyId])).length).toBe(0);
  });
});

describe('M07-S02 — OE-029 centro vendita diretta', () => {
  it('livelli dal registro; costruzione e vendite bloccate con motivo', async () => {
    const r = (await get(A, '/api/v1/commercial/retail')).json() as { levels: Array<{ level: number; capexEur: number; stockPallet: number }>; sites: unknown[]; sales: { blocked: { key: string } } };
    expect(r.levels).toHaveLength(6);
    expect(r.levels[1]).toMatchObject({ level: 2, capexEur: 35000, stockPallet: 15 });
    expect(r.sites).toEqual([]);
    expect(r.sales.blocked.key).toMatch(/C_ref/); // MIG-DISC-27: riferimento NPC del prezzo al consumo assente
  });
});
