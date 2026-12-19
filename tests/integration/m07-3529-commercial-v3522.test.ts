import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { drainDue, many, maybeOne, one, postEntry, v3522, V3522_ENGINE_VERSION, withTx, type Pool } from '@olive/database';
import { loadBalance } from '@olive/balance/v3522';
import { VirtualClock } from '@olive/simulation';
import { assignSizes, districtPoolTotals, paymentTermRealH, sizeCounts } from '@olive/simulation/v3522';
import { uniform } from '@olive/simulation';
import { freshDatabase, auth, uniqueEmail } from './helpers';

/**
 * 3.5.22.9 su PostgreSQL isolato: bacino clienti (P0-15), aggregazione 24 h (P0-16), centro vendita anche in affitto
 * (P0-17, costruzione 12 h senza SAL), crediti verso clienti e incassi a 30/45/60 giorni simulati, vendite al tick.
 * FIXTURE DI TEST dichiarate: offerte B2B (`origin = 'test_fixture'`, su clienti reali del bacino), lotti confezionati,
 * apporti di capitale, riferimento NPC del prezzo al consumo per il tick (assente dal registro: MIG-DISC-27).
 */
const reg = loadBalance();
const epoch = new Date('2026-11-30T00:00:00.000Z'); const H = 3_600_000; const SEASON = reg.param<number>('clock.season_real_h');
let pool: Pool; let worldId: string;
let app: Awaited<ReturnType<typeof import('@olive/api').buildApp>>['app'];
const clock = new VirtualClock(new Date(epoch.getTime() + 1 * H), { allowVirtual: true });
let seq = 0; const key = () => `m73529-${Date.now()}-${++seq}-abcdef`;
const at = (h: number) => new Date(epoch.getTime() + h * H);
const drain = async (h: number) => { for (let i = 0; i < 200; i++) { const r = await drainDue(pool, v3522.handlersV3522({}), { workerId: 'w-3529', now: at(h), leaseSeconds: 60, engineVersion: V3522_ENGINE_VERSION }); if (r.processed === 0) break; } };
const goTo = async (h: number) => { await drain(h); clock.set(at(h)); };
interface P { token: string; companyId: string }
async function player(name: string, district = 'IT-NOCELLARA-01'): Promise<P> {
  const r = await app.inject({ method: 'POST', url: '/api/v1/auth/register', payload: { email: uniqueEmail('m73529'), password: 'password-sicura-123', displayName: name, timezone: 'Europe/Rome' } });
  const b = r.json() as { token: string; user: { id: string } };
  await app.inject({ method: 'POST', url: '/api/v1/companies', headers: auth(b.token), payload: { name: `Az ${name} ${Math.random().toString(36).slice(2, 7)}` } });
  expect((await app.inject({ method: 'POST', url: '/api/v1/onboarding/starter', headers: auth(b.token), payload: { districtId: district, cultivar: 'Nocellara', tech: 'T' } })).statusCode).toBe(201);
  return { token: b.token, companyId: (await one<{ id: string }>(pool, 'SELECT company_id AS id FROM company_members WHERE user_id = $1', [b.user.id])).id };
}
const post = (p: P, url: string, payload: unknown, k: string | null = key()) => app.inject({ method: 'POST', url, headers: auth(p.token, k ? { 'idempotency-key': k } : {}), payload: payload as Record<string, unknown> });
const put = (p: P, url: string, payload: unknown) => app.inject({ method: 'PUT', url, headers: auth(p.token), payload: payload as Record<string, unknown> });
const get = (p: P, url: string) => app.inject({ method: 'GET', url, headers: auth(p.token) });
const code = (r: { json: () => unknown }) => (r.json() as { error?: { code: string } }).error?.code;
const acct = async (c: string, a: string) => Number((await one<{ b: string }>(pool, 'SELECT balance::text AS b FROM accounts WHERE company_id = $1 AND code = $2', [c, a])).b);
const balanced = async (c: string) => (await one<{ d: string }>(pool, 'SELECT (coalesce(sum(debit),0) - coalesce(sum(credit),0))::text AS d FROM journal_lines l JOIN journal_entries e ON e.id = l.entry_id WHERE e.company_id = $1', [c])).d;
/** FIXTURE DI TEST: apporto di capitale. */
const capitalIn = (c: string, eur: string) => withTx(pool, (tx) => postEntry(tx, { companyId: c, eventId: `test-fixture:${c}:${++seq}`, postingKey: 'fixture', effectiveAt: clock.now(), description: 'FIXTURE DI TEST: apporto di capitale', lines: [{ accountCode: '1000', debit: eur }, { accountCode: '3000', credit: eur }] }));
const REF = 'Nocellara|IM|olio GDO|IM|PK06'; const REF05 = 'Nocellara|IM|olio GDO|IM|PK05';
/** FIXTURE DI TEST: lotto di olio confezionato (bottiglie da 1 L) nel magazzino della sede. */
async function packagedAtSite(c: string, siteId: string, units: number, q = 88, ref = REF, npu = 1) {
  return withTx(pool, async (tx) => {
    const loc = await v3522.siteWarehouseLocation(tx, siteId);
    const id = (await one<{ id: string }>(tx, `INSERT INTO inventory_lots(world_id, company_id, location_id, product_code, category_code, unit, quantity, book_value, quality_score, last_quality_at, decay_per_hour, produced_at, cultivar_code, harvest_season, attributes)
      VALUES ($1,$2,$3,'OIL','EVO','kg',$4,$5,$6,$7,0,$7,'Nocellara',1,$8) RETURNING id`, [worldId, c, loc, units * npu, units * npu * 4, q, clock.now(), JSON.stringify({ reference: ref, formatId: ref.split('|')[4], netPerUnit: npu, units, cls: 'EVO', pack: true })])).id;
    await tx.query(`INSERT INTO stock_movements(world_id, company_id, event_id, lot_id, movement_type, quantity, value, quality_at, created_at) VALUES ($1,$2,$3,$4,'produce',$5,$6,$7,$8)`, [worldId, c, `test-fixture:lot:${id}`, id, units * npu, units * npu * 4, q, clock.now()]);
    return id;
  });
}
/** FIXTURE DI TEST: offerta B2B da un cliente reale del bacino. */
async function offer(c: string, customerId: string, o: { units: number; channel: string; dueH: number; ref?: string }) {
  return (await one<{ id: string }>(pool, `INSERT INTO com_b2b_orders(world_id, company_id, customer_id, channel, reference_key, units, unit_price_eur, offered_at, due_at, origin)
    VALUES ($1,$2,$3,$4,$5,$6,'6.5000',$7,$8,'test_fixture') RETURNING id`, [worldId, c, customerId, o.channel, o.ref ?? REF, o.units, clock.now(), at(o.dueH)])).id;
}
const customer = (type: string, size: string) => one<{ id: string; oil: string }>(pool, `SELECT id, oil_l_annata::text AS oil FROM com_customers WHERE world_id = $1 AND district_id = 'IT-NOCELLARA-01' AND customer_type = $2 AND size_class = $3 AND origin = 'world_seed' ORDER BY ordinal LIMIT 1`, [worldId, type, size]);

let A: P; let B: P;
beforeAll(async () => {
  ({ pool } = await freshDatabase('2026-11-23T00:00:00.000Z', { recurring: false }));
  worldId = await v3522.createWorldV3522(pool, { name: 'Mondo 3.5.22 commerciale 3.5.22.9', epochAt: epoch, seed: 'm73529', clockMode: 'virtual' });
  const { configFromEnv, buildApp } = await import('@olive/api');
  ({ app } = await buildApp({ pool, clock, config: { ...configFromEnv({ NODE_ENV: 'test', API_ENGINE: '3.5.22' }), defaultWorldName: 'Mondo 3.5.22 commerciale 3.5.22.9', sessionTtlHours: 24 * 90 }, disableOutboxPolling: true }));
  A = await player('Concorrente A'); B = await player('Concorrente B');
  for (const p of [A, B]) await capitalIn(p.companyId, '400000.00');
  await goTo(1);
}, 300_000);
afterAll(async () => { await app?.close(); await pool?.end(); });

describe('P0-15 — bacino clienti del distretto', () => {
  it('generazione deterministica e idempotente; totali derivati dai dati elementari; clienti interi = bacino', async () => {
    const w = await withTx(pool, (tx) => v3522.loadWorldV3522(tx, worldId));
    await withTx(pool, (tx) => v3522.ensureDistrictPool(tx, w, 'IT-NOCELLARA-01', clock.now()));
    await withTx(pool, (tx) => v3522.ensureDistrictPool(tx, w, 'IT-NOCELLARA-01', clock.now())); // idempotente
    const rows = await many<{ t: string; s: string; n: string; oil: string; tab: string }>(pool, `SELECT customer_type AS t, size_class AS s, sum(headcount)::text AS n, sum(coalesce(oil_l_annata,0)*headcount)::text AS oil, sum(coalesce(table_kg_annata,0)*headcount)::text AS tab
      FROM com_customers WHERE world_id = $1 AND district_id = 'IT-NOCELLARA-01' AND origin = 'world_seed' GROUP BY 1,2`, [worldId]);
    // verifica aritmetica indipendente: pool × quote (resti maggiori) × fabbisogni, sommati per tipo
    const pools = reg.param<Record<string, number>>('commercial.pool_per_district'); const needs = reg.param<Array<{ type: string; oil_L: number[] | null; table_kg: number[] | null }>>('commercial.client_needs');
    let oil = 0; let tab = 0; let n = 0;
    for (const [type, cnt] of Object.entries(pools)) {
      const c = sizeCounts(reg, type, cnt); const nd = needs.find((x) => x.type === type)!;
      expect(c.small + c.medium + c.large).toBe(cnt);
      (['small', 'medium', 'large'] as const).forEach((s, k) => { n += c[s]; oil += c[s] * (nd.oil_L?.[k] ?? 0); tab += c[s] * (nd.table_kg?.[k] ?? 0); });
    }
    const t = districtPoolTotals(reg);
    expect([t.customers, t.oilL, t.tableKg]).toEqual([n, oil, tab]);
    expect([n, oil, tab]).toEqual([20785, 7099600, 4517800]); // tabella approvata
    expect(rows.reduce((a, r) => a + Number(r.n), 0)).toBe(n);
    expect(rows.reduce((a, r) => a + Number(r.oil), 0)).toBe(oil);
    expect(rows.reduce((a, r) => a + Number(r.tab), 0)).toBe(tab);
    // riproducibilità: stessa assegnazione per lo stesso seed, diversa con un altro seed
    const counts = sizeCounts(reg, 'Ristorante', 300);
    const mine = (await many<{ s: string }>(pool, `SELECT size_class AS s FROM com_customers WHERE world_id = $1 AND district_id = 'IT-NOCELLARA-01' AND customer_type = 'Ristorante' ORDER BY ordinal`, [worldId])).map((r) => r.s);
    expect(mine).toEqual(assignSizes('m73529', 'IT-NOCELLARA-01', 'Ristorante', counts, uniform));
    expect(assignSizes('altro-seed', 'IT-NOCELLARA-01', 'Ristorante', counts, uniform)).not.toEqual(mine);
  });

  it('domanda condivisa tra aziende concorrenti, esaurimento del fabbisogno, concorrenza, nessun riporto all’annata successiva', async () => {
    const gdo = await customer('GDO', 'small'); // 20.000 L/annata
    const o1 = await offer(A.companyId, gdo.id, { units: 15000, channel: 'GDO', dueH: 60 });
    expect((await post(A, `/api/v1/commercial/b2b/offers/${o1}/accept`, {})).statusCode).toBe(201);
    // B: fabbisogno residuo 5.000 L; due offerte concorrenti da 4.000 → ne passa una sola
    const b1 = await offer(B.companyId, gdo.id, { units: 4000, channel: 'GDO', dueH: 60 });
    const b2 = await offer(B.companyId, gdo.id, { units: 4000, channel: 'GDO', dueH: 60 });
    const [r1, r2] = await Promise.all([post(B, `/api/v1/commercial/b2b/offers/${b1}/accept`, {}), post(B, `/api/v1/commercial/b2b/offers/${b2}/accept`, {})]);
    expect([r1.statusCode, r2.statusCode].sort()).toEqual([201, 409]);
    expect(code(r1.statusCode === 409 ? r1 : r2)).toBe('ACTION_BLOCKED');
    const left = await one<{ l: string }>(pool, 'SELECT oil_l_remaining::text AS l FROM com_customer_season WHERE customer_id = $1 AND season_no = 1', [gdo.id]);
    expect(Number(left.l)).toBe(1000);
    const cons = await many<{ company_id: string; q: string }>(pool, 'SELECT company_id, quantity::text AS q FROM com_demand_consumptions WHERE customer_id = $1 ORDER BY at, id', [gdo.id]);
    expect(cons.reduce((a, c) => a + Number(c.q), 0)).toBe(19000);
    expect(new Set(cons.map((c) => c.company_id))).toEqual(new Set([A.companyId, B.companyId]));
    // annata 2: fabbisogno pieno, il residuo non si trasferisce
    const w = await withTx(pool, (tx) => v3522.loadWorldV3522(tx, worldId));
    const o2 = await offer(A.companyId, gdo.id, { units: 20000, channel: 'GDO', dueH: SEASON + 60 });
    clock.set(at(SEASON + 2));
    expect((await post(A, `/api/v1/commercial/b2b/offers/${o2}/accept`, {})).statusCode).toBe(201);
    expect(Number((await one<{ l: string }>(pool, 'SELECT oil_l_remaining::text AS l FROM com_customer_season WHERE customer_id = $1 AND season_no = 2', [gdo.id])).l)).toBe(0);
    void w; clock.set(at(1));
  });
});

describe('PALLET02 — HoReCa senza aggregazione', () => {
  it('ordini sotto pallet senza gruppo né finestra, quantità inalterate', async () => {
    const rs = await many<{ id: string }>(pool, `SELECT id FROM com_customers WHERE world_id = $1 AND district_id = 'IT-NOCELLARA-01' AND customer_type = 'Hotel' AND size_class = 'large' ORDER BY ordinal LIMIT 3`, [worldId]);
    clock.set(at(3));
    const x = await offer(A.companyId, rs[0]!.id, { units: 250, channel: 'HoReCa', dueH: 80 });
    const y = await offer(A.companyId, rs[1]!.id, { units: 200, channel: 'HoReCa', dueH: 80 });
    for (const o of [x, y]) expect((await post(A, `/api/v1/commercial/b2b/offers/${o}/accept`, {})).statusCode).toBe(201);
    clock.set(at(5));
    const z = await offer(B.companyId, rs[2]!.id, { units: 450, channel: 'HoReCa', dueH: 80 }); // azienda diversa: gruppo separato
    expect((await post(B, `/api/v1/commercial/b2b/offers/${z}/accept`, {})).statusCode).toBe(201);
    const check = async()=> {
      const rows=await many<{g:string|null;e:Date|null;s:string|null;u:number;sub:boolean}>(pool,'SELECT aggregation_group AS g,window_ends_at AS e,aggregation_status AS s,units AS u,sub_pallet AS sub FROM com_b2b_orders WHERE id = ANY($1::uuid[]) ORDER BY units',[[x,y,z]]);
      expect(rows).toEqual([200,250,450].map(u=>({g:null,e:null,s:null,u,sub:false})));
    };
    await check();
    await goTo(5 + 24.01); // nessun evento aggregazione altera gli ordini
    await check();
  });
});

describe('Crediti verso clienti e incassi a 30, 45 e 60 giorni simulati', () => {
  it('ricavo e costo del venduto alla partenza, credito 1100, incasso automatico alla scadenza anche oltre l’annata, senza secondo ricavo', async () => {
    const site = (await post(A, '/api/v1/industry/sites/purchase', { districtId: 'IT-NOCELLARA-01', level: 1 })).json() as { siteId: string };
    const terms: Array<[string, string, number]> = [['HoReCa', 'Hotel', 30], ['distributore', 'Distributore', 45], ['GDO', 'GDO', 60]];
    const issued = SEASON - 10; // emissione vicina al confine d'annata
    clock.set(at(issued));
    const recs: Array<{ id: string; due: Date; amount: number }> = [];
    for (const [channel, type, days] of terms) {
      const cu = await customer(type, 'large');
      await packagedAtSite(A.companyId, site.siteId, 100, 88, REF05, 0.5);
      const o = await offer(A.companyId, cu.id, { units: 100, channel, dueH: issued + 50, ref: REF05 });
      expect((await post(A, `/api/v1/commercial/b2b/offers/${o}/accept`, {})).statusCode).toBe(201);
      expect((await one<{ s: string }>(pool, 'SELECT status AS s FROM com_b2b_orders WHERE id = $1', [o])).s).toBe('covered');
      // la partenza reale è bloccata da P0-09: si invoca il punto di registrazione che la partenza userà
      const inv = await withTx(pool, (tx) => v3522.invoiceB2BOrder(tx, o, clock.now()));
      expect(inv.created).toBe(true);
      expect((await withTx(pool, (tx) => v3522.invoiceB2BOrder(tx, o, clock.now()))).created).toBe(false); // idempotente
      // M10-S01 (DEC-177 corretta): ricavo alla partenza, nessun XP finché la consegna non è confermata
      expect(await maybeOne(pool, `SELECT 1 FROM prog_xp_events WHERE event_id LIKE $1`, [`%${o}`])).toBeNull();
      expect((await withTx(pool, (tx) => v3522.confirmB2BDelivery(tx, o, clock.now()))).confirmed).toBe(true);
      expect((await withTx(pool, (tx) => v3522.confirmB2BDelivery(tx, o, clock.now()))).confirmed).toBe(false); // idempotente
      expect((await many(pool, `SELECT 1 FROM prog_xp_events WHERE event_id = $1`, [`b2b-delivery:${o}`])).length).toBe(1);
      const termH = (days * SEASON) / reg.param<number>('clock.biological_days');
      expect(paymentTermRealH(reg, channel)).toBeCloseTo(termH, 9);
      expect(inv.dueAt.getTime()).toBe(at(issued).getTime() + Math.round(termH * H));
      recs.push({ id: inv.receivableId, due: inv.dueAt, amount: 650 });
    }
    expect(await acct(A.companyId, '1100')).toBeCloseTo(1950, 2);
    const rev0 = await acct(A.companyId, '4200');
    expect(rev0).toBeCloseTo(1950 + 0, 2);
    // DEC-124: commissione di canale fissata alla fatturazione (packaging.commission, HoReCa → HoReCa_agent)
    const fixed = await many<{ ch: string; r: string; c: string }>(pool, 'SELECT channel AS ch, commission_rate::text AS r, commission_eur::text AS c FROM com_receivables WHERE id = ANY($1::uuid[]) ORDER BY due_at', [recs.map((r) => r.id)]);
    expect(fixed.map((x) => [x.ch, Number(x.r), x.c])).toEqual([['HoReCa', 0.025, '16.25'], ['distributore', 0.02, '13.00'], ['GDO', 0.015, '9.75']]);
    // competenza (M08-S02): commissione rilevata con il ricavo, obbligazione verso il canale fino all'incasso
    expect(await acct(A.companyId, '5450')).toBeCloseTo(39, 2);
    expect(await acct(A.companyId, '2300')).toBeCloseTo(39, 2);
    // incassi offline in ordine di scadenza: 30 gg (13,8 h) prima del confine, 45 e 60 gg dopo
    await goTo(issued + 14);
    expect(await acct(A.companyId, '1100')).toBeCloseTo(1300, 2);
    await goTo(SEASON + 30);
    expect(await acct(A.companyId, '1100')).toBeCloseTo(0, 2);
    expect(await acct(A.companyId, '4200')).toBeCloseTo(rev0, 2); // nessun secondo ricavo
    expect(await acct(A.companyId, '5450')).toBeCloseTo(39, 2); // 16,25 + 13,00 + 9,75: nessun secondo costo all'incasso
    expect(await acct(A.companyId, '2300')).toBe(0); // obbligazione estinta con l'incasso
    const cashIn = await one<{ d: string }>(pool, `SELECT coalesce(sum(l.debit), 0)::text AS d FROM journal_lines l JOIN journal_entries e ON e.id = l.entry_id JOIN accounts a ON a.id = l.account_id
      WHERE e.company_id = $1 AND a.code = '1000' AND e.event_id = ANY($2::text[])`, [A.companyId, recs.map((r) => `receivable:${r.id}`)]);
    expect(Number(cashIn.d)).toBeCloseTo(1950 - 39, 2); // incasso netto
    const done = await many<{ c: string; n: string }>(pool, 'SELECT commission_eur::text AS c, net_collected_eur::text AS n FROM com_receivables WHERE id = ANY($1::uuid[]) ORDER BY due_at', [recs.map((r) => r.id)]);
    expect(done).toEqual([{ c: '16.25', n: '633.75' }, { c: '13.00', n: '637.00' }, { c: '9.75', n: '640.25' }]);
    const st = await many<{ s: string; c: Date }>(pool, 'SELECT status AS s, collected_at AS c FROM com_receivables WHERE id = ANY($1::uuid[]) ORDER BY due_at', [recs.map((r) => r.id)]);
    expect(st.every((r, k) => r.s === 'collected' && r.c.getTime() === recs[k]!.due.getTime())).toBe(true);
    expect(recs[2]!.due.getTime()).toBeGreaterThan(at(SEASON).getTime()); // scadenza oltre il confine d'annata
    expect(await balanced(A.companyId)).toBe('0.00');
    clock.set(at(SEASON + 30));
  });
});

describe('Centro vendita: costruzione 12 h senza SAL, affitto (variante A), ammortamenti, cessazione, vendite al tick', () => {
  it('su complesso in affitto: negozio indipendente, ammortamento ordinario e continuità alla cessazione', async () => {
    const now = SEASON + 31;
    const r = await post(B, '/api/v1/industry/sites/rent', { districtId: 'IT-NOCELLARA-01', level: 1 });
    expect(r.statusCode, r.body).toBe(201);
    const siteId = (r.json() as { siteId: string }).siteId;
    const v = (await get(B, '/api/v1/commercial/retail')).json() as { sites: Array<{ siteId: string; tenure: string; build: Array<{ level: number; capexEur: string; buildRealH: number; lifeAnnate: number; blocked: unknown[] }> }> };
    const lv1 = v.sites.find((s) => s.siteId === siteId)!.build[0]!;
    expect(lv1, JSON.stringify(lv1)).toMatchObject({ level: 1, capexEur: '15000.00', buildRealH: 12, lifeAnnate: 30, blocked: [] }); // contratto: annate 2…5
    const cash0 = await acct(B.companyId, '1000');
    const k = key();
    const [s1, s2] = await Promise.all([post(B, '/api/v1/commercial/retail/centers', { siteId, level: 1, expectedCapexEur: '15000.00' }, k), post(B, '/api/v1/commercial/retail/centers', { siteId, level: 1, expectedCapexEur: '15000.00' }, k)]);
    expect([s1.statusCode, s2.statusCode].sort()).toEqual([200, 201]);
    const centerId = (s1.json() as { centerId: string }).centerId;
    expect(code(await post(B, '/api/v1/commercial/retail/centers', { siteId, level: 2, expectedCapexEur: '35000.00' }))).toBe('ACTION_BLOCKED'); // uno per sede
    expect(await acct(B.companyId, '1000')).toBe(cash0); // nessun pagamento all'avvio
    expect(Number((await one<{ a: string }>(pool, `SELECT amount::text AS a FROM cash_reservations WHERE source_type = 'retail_build' AND source_id = $1 AND state = 'active'`, [centerId])).a)).toBe(15000);
    await goTo(now + 6);
    expect(await acct(B.companyId, '1520')).toBe(0); // nessun pagamento intermedio
    await goTo(now + 12.01);
    const c = await one<{ status: string; life: number }>(pool, 'SELECT status, life_annate AS life FROM com_retail_centers WHERE id = $1', [centerId]);
    expect(c).toEqual({ status: 'active', life: 30 });
    expect(await acct(B.companyId, '1520')).toBe(15000);
    expect(await acct(B.companyId, '1000')).toBeCloseTo(cash0 - 15000, 2);
    // stock e prezzo; vendita al tick bloccata senza riferimento NPC (MIG-DISC-27)
    const lot = await packagedAtSite(B.companyId, siteId, 3600);
    expect(code(await post(B, `/api/v1/commercial/retail/centers/${centerId}/transfer`, { lotId: lot, units: 3600 }))).toBe('ACTION_BLOCKED'); // 6 posti pallet > 5 del livello 1
    const tr = await post(B, `/api/v1/commercial/retail/centers/${centerId}/transfer`, { lotId: lot, units: 1200 });
    expect(tr.statusCode, tr.body).toBe(201);
    expect((await put(B, `/api/v1/commercial/retail/centers/${centerId}/prices`, { referenceKey: REF, unitPriceEur: '9.5000', active: true })).statusCode).toBe(200);
    const tick0 = await withTx(pool, (tx) => v3522.retailTick(tx, centerId, at(now + 13)));
    expect(tick0.sold).toBe(0);
    expect(tick0.blocked).toMatch(/MIG-DISC-27/);
    // ammortamento e gestione a ogni chiusura d'annata (annate 2…5), cessazione all'apertura dell'annata 6
    const notice = await post(B, `/api/v1/industry/sites/${siteId}/lease/notice`, {}, null);
    expect(notice.statusCode).toBe(200);
    await goTo(5 * SEASON + 1);
    const dep = Number((await one<{ d: string }>(pool, 'SELECT depreciated_eur::text AS d FROM com_retail_centers WHERE id = $1', [centerId])).d);
    expect(dep).toBe(2000); // 4 annate × 500
    const ch = await many<{ s: number; d: string; o: string }>(pool, 'SELECT season_no AS s, depreciation_eur::text AS d, opex_eur::text AS o FROM com_retail_season_charges WHERE center_id = $1 ORDER BY season_no', [centerId]);
    expect(ch.map((x) => [x.s, Number(x.d), Number(x.o)])).toEqual([[2, 500, 1000], [3, 500, 1000], [4, 500, 1000], [5, 500, 1000]]);
    await goTo(5 * SEASON + 2);
    expect((await one<{ s: string; r: string }>(pool, 'SELECT status AS s, closed_reason AS r FROM com_retail_centers WHERE id = $1', [centerId]))).toEqual({ s: 'active', r: null });
    expect(await acct(B.companyId, '1520')).toBe(15000);
    // Il negozio conserva la propria ubicazione, scorta e prezzi.
    expect(Number((await one<{ q: string }>(pool, `SELECT coalesce(sum(l.quantity),0)::text AS q FROM inventory_lots l JOIN storage_locations s ON s.id = l.location_id WHERE s.site_ref = $1 AND s.type = 'site_warehouse' AND l.status = 'available'`, [siteId])).q)).toBe(2400);
    expect(Number((await one<{q:string}>(pool,`SELECT sum(l.quantity)::text q FROM inventory_lots l JOIN com_retail_centers c ON c.location_id=l.location_id WHERE c.id=$1`,[centerId])).q)).toBe(1200);
    const view=await get(B,'/api/v1/commercial/retail');expect(view.statusCode,view.body).toBe(200);expect(view.json().centers.find((c:{id:string})=>c.id===centerId)).toMatchObject({status:'active',district:'IT-NOCELLARA-01',level:1,expansion:{costEur:'20000.00',to:2}});
    const expand=await post(B,`/api/v1/commercial/retail/centers/${centerId}/expand`,{expectedLevel:1,expectedCostEur:'20000.00'});expect(expand.statusCode,expand.body).toBe(201);
    expect((await one<{level:number}>(pool,'SELECT level FROM com_retail_centers WHERE id=$1',[centerId])).level).toBe(1);
    const er=expand.json();await withTx(pool,tx=>v3522.completeRetailExpansion(tx,er.expansionId,new Date(er.readyAt)));
    expect(await withTx(pool,tx=>v3522.completeRetailExpansion(tx,er.expansionId,new Date(er.readyAt)))).toBe(false);
    expect(await one(pool,`SELECT level,capex_eur::text capex FROM com_retail_centers WHERE id=$1`,[centerId])).toEqual({level:2,capex:'35000.00'});
    expect(await balanced(B.companyId)).toBe('0.00');
  });

  it('cessazione anticipata: il nuovo negozio conserva il valore', async () => {
    clock.set(at(5 * SEASON + 3));
    const rr = await post(B, '/api/v1/industry/sites/rent', { districtId: 'IT-NOCELLARA-01', level: 1 });
    expect(rr.statusCode, rr.body).toBe(201);
    const site = rr.json() as { siteId: string };
    const original=await one<{id:string}>(pool,`SELECT id FROM com_retail_centers WHERE company_id=$1 AND status='active' ORDER BY started_at LIMIT 1`,[B.companyId]);
    const freshLot=await packagedAtSite(B.companyId,site.siteId,600);
    const available=await get(B,`/api/v1/commercial/retail/centers/${original.id}/warehouse-lots`);
    expect(available.statusCode,available.body).toBe(200);expect(available.json().lots.find((l:{id:string})=>l.id===freshLot)).toMatchObject({maxUnits:600});
    const refill=await post(B,`/api/v1/commercial/retail/centers/${original.id}/transfer`,{lotId:freshLot,units:600});expect(refill.statusCode,refill.body).toBe(201);
    const s = await post(B, '/api/v1/commercial/retail/centers', { siteId: site.siteId, level: 2, expectedCapexEur: '35000.00' });
    expect(s.statusCode, s.body).toBe(201);
    await goTo(5 * SEASON + 16);
    const id = (s.json() as { centerId: string }).centerId;
    const loss0 = await acct(B.companyId, '5950'); const cash0 = await acct(B.companyId, '1000');
    await withTx(pool, (tx) => v3522.closeRetailForLeaseEnd(tx, site.siteId, clock.now())); // cessazione prima di ogni ammortamento
    expect(await acct(B.companyId, '5950')).toBe(loss0);
    expect((await one<{status:string}>(pool,'SELECT status FROM com_retail_centers WHERE id=$1',[id])).status).toBe('active');
    expect(await acct(B.companyId, '1000')).toBe(cash0); // nessun rimborso
    expect(await balanced(B.companyId)).toBe('0.00');
    void id;
  });

  it('su sede di proprietà: vendite al tick con domanda condivisa, 1110 e riscossione senza secondo ricavo (riferimento NPC di test)', async () => {
    const h0 = 5 * SEASON + 20;
    clock.set(at(h0));
    const sites = await many<{ id: string }>(pool, `SELECT id FROM ind_sites WHERE company_id = $1 AND tenure = 'owned' AND status = 'active' ORDER BY acquired_at`, [A.companyId]);
    const siteId = sites[0]!.id;
    const pv = (await get(A, '/api/v1/commercial/retail')).json() as { sites: Array<{ siteId: string; build: Array<{ lifeAnnate: number }> }> };
    expect(pv.sites.find((x) => x.siteId === siteId)!.build[0]!.lifeAnnate).toBe(reg.param<number>('property.life_building_annate'));
    const c = (await post(A, '/api/v1/commercial/retail/centers', { siteId, level: 1, expectedCapexEur: '15000.00' })).json() as { centerId: string };
    await goTo(h0 + 12.01);
    const lot = await packagedAtSite(A.companyId, siteId, 600);
    expect((await post(A, `/api/v1/commercial/retail/centers/${c.centerId}/transfer`, { lotId: lot, units: 600 })).statusCode).toBe(201);
    await put(A, `/api/v1/commercial/retail/centers/${c.centerId}/prices`, { referenceKey: REF, unitPriceEur: '9.5000', active: true });
    const leftBefore = await one<{ l: string }>(pool, `SELECT coalesce(sum(cs.oil_l_remaining), sum(c.oil_l_annata * c.headcount))::text AS l FROM com_customers c LEFT JOIN com_customer_season cs ON cs.customer_id = c.id AND cs.season_no = 6 WHERE c.world_id = $1 AND c.district_id = 'IT-NOCELLARA-01' AND c.customer_type = 'Privato'`, [worldId]);
    // FIXTURE DI TEST: riferimento NPC 10 €/confezione (il registro non lo definisce, MIG-DISC-27)
    const ref = () => 10;
    const t1 = await withTx(pool, (tx) => v3522.retailTick(tx, c.centerId, at(h0 + 15), ref));
    expect(t1.blocked).toBeNull();
    expect(t1.sold).toBeGreaterThan(0);
    const again = await withTx(pool, (tx) => v3522.retailTick(tx, c.centerId, at(h0 + 15), ref)); // stesso istante: nessuna seconda vendita
    expect(again.sold).toBe(0);
    const sales = await one<{ u: string; r: string; c: string }>(pool, 'SELECT sum(units)::text AS u, sum(revenue_eur)::text AS r, sum(cogs_eur)::text AS c FROM com_retail_sales WHERE center_id = $1', [c.centerId]);
    expect(Number(sales.u)).toBe(t1.sold);
    // M09-S02 (3.5.22.11): XP alla vendita diretta, una sola volta per tick, VA = ricavo − costo esterno della merce
    const xp = await many<{ source: string; revenue_net_eur: string; ext_cost_eur: string; va_eur: string; xp: string }>(pool, `SELECT source, revenue_net_eur::text, ext_cost_eur::text, va_eur::text, xp::text FROM prog_xp_events WHERE company_id = $1 AND source = 'retail'`, [A.companyId]);
    expect(xp).toHaveLength(1);
    const b2b = await many<{ event_id: string }>(pool, `SELECT event_id FROM prog_xp_events WHERE company_id = $1 AND source = 'b2b'`, [A.companyId]);
    expect(b2b.length).toBeGreaterThan(0); expect(b2b.every((e) => e.event_id.startsWith('b2b-delivery:'))).toBe(true); // consegne B2B confermate (non la partenza), una per ordine
    expect(new Set(b2b.map((e) => e.event_id)).size).toBe(b2b.length);
    expect(xp[0]!.source).toBe('retail');
    expect(Number(xp[0]!.revenue_net_eur)).toBeCloseTo(Number(sales.r), 2);
    expect(Number(xp[0]!.va_eur)).toBeCloseTo(Number(sales.r) - Number(xp[0]!.ext_cost_eur), 1);
    expect(Number(xp[0]!.xp)).toBeCloseTo(Number(xp[0]!.va_eur) * reg.param<number>('progression.xp_per_eur_VA'), 4);
    expect(await acct(A.companyId, '1110')).toBeCloseTo(Number(sales.r), 2);
    const used = await one<{ q: string }>(pool, `SELECT sum(quantity)::text AS q FROM com_demand_consumptions WHERE source_type = 'retail_sale' AND company_id = $1`, [A.companyId]);
    expect(Number(used.q)).toBeCloseTo(t1.sold * 1, 3); // 1 L per confezione: domanda consumata = venduto
    const leftAfter = await one<{ l: string }>(pool, `SELECT sum(cs.oil_l_remaining)::text AS l FROM com_customers c JOIN com_customer_season cs ON cs.customer_id = c.id AND cs.season_no = 6 WHERE c.world_id = $1 AND c.district_id = 'IT-NOCELLARA-01' AND c.customer_type = 'Privato'`, [worldId]);
    expect(Number(leftBefore.l) - Number(leftAfter.l)).toBeCloseTo(t1.sold, 3);
    // riscossione: 1110 → 1000, ricavo invariato; idempotente; nulla da riscuotere dopo
    const rev = await acct(A.companyId, '4200'); const cash = await acct(A.companyId, '1000');
    const kc = key();
    const [c1, c2] = await Promise.all([post(A, `/api/v1/commercial/retail/centers/${c.centerId}/collect`, {}, kc), post(A, `/api/v1/commercial/retail/centers/${c.centerId}/collect`, {}, kc)]);
    expect([c1.statusCode, c2.statusCode].sort()).toEqual([200, 201]);
    expect(await acct(A.companyId, '1110')).toBe(0);
    expect(await acct(A.companyId, '1000')).toBeCloseTo(cash + Number(sales.r), 2);
    expect(await acct(A.companyId, '4200')).toBe(rev);
    expect(code(await post(A, `/api/v1/commercial/retail/centers/${c.centerId}/collect`, {}))).toBe('ACTION_BLOCKED');
    for (const p of [A, B]) expect(await balanced(p.companyId)).toBe('0.00');
    for (const p of [A, B]) { const v = await withTx(pool, (tx) => v3522.inventoryInvariantViolations(tx, p.companyId)); expect(v, JSON.stringify(v)).toEqual([]); }
    expect((await many(pool, `SELECT 1 FROM scheduled_events WHERE world_id = $1 AND status = 'dead'`, [worldId])).length).toBe(0);
  });
});
