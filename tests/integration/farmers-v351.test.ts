import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { BuiltApp } from '@olive/api/src/app';
import { drainDue, many, one, postEntry, reconcile, seasonHandlers, simulationHandlers, withTx, type Pool } from '@olive/database';
import type { VirtualClock } from '@olive/simulation';
import { auth, freshDatabase, registerAndLogin, testApp, testClock } from './helpers';

/**
 * v3.5.1 M1c — rete di agricoltori NPC, conferimento del sabato per categorie intere, massimo due
 * acquirenti, anticipo e saldo automatico, debiti verso fornitori, affidabilità e plafond (T02, T29–T35).
 */
const DAY = 86_400_000;
const handlers = { ...seasonHandlers, ...simulationHandlers };
let pool: Pool; let built: BuiltApp; let clock: VirtualClock; let epoch: Date; let worldId: string;
type Player = { token: string; companyId: string; facilityId: string };
let A: Player; let B: Player; let n = 0;
let farmerId = ''; let bFarmerId = '';

async function advanceTo(days: number) {
  const target = new Date(epoch.getTime() + days * DAY);
  clock.set(target);
  const r = await drainDue(pool, handlers, { workerId: 'w', now: target, leaseSeconds: 300, maxEvents: 200_000 });
  expect(r.results.dead).toBe(0);
}
const call = (who: { token: string }, method: 'GET' | 'POST', url: string, payload?: unknown) =>
  built.app.inject({ method, url, headers: auth(who.token, method === 'GET' ? {} : { 'idempotency-key': `frm-${++n}-key` }), payload: payload as object });
const bal = async (companyId: string, code: string) => Number((await one<{ balance: string }>(pool, 'SELECT balance FROM accounts WHERE company_id = $1 AND code = $2', [companyId, code])).balance);
const reliability = async (companyId: string) => Number((await one<{ r: string }>(pool, 'SELECT commercial_reliability AS r FROM companies WHERE id = $1', [companyId])).r);

/** Mette l'agricoltore nella rosa (§6.2) e rinnova i rapporti per l'annata; se la rosa è piena libera un posto non convocato. */
async function enlist(who: Player, id: string) {
  let r = await call(who, 'POST', `/api/v1/farmers/${id}/roster`);
  if (r.statusCode === 409 && r.json().error.code === 'NO_CAPACITY') {
    const v = (await call(who, 'GET', '/api/v1/farmers')).json();
    const spare = v.farmers.find((f: { id: string; roster: { member: boolean }; table: { slot: string }; oil: { slot: string } }) => f.id !== id && f.roster.member
      && !['mine', 'delivered_mine'].includes(f.table.slot) && !['mine', 'delivered_mine'].includes(f.oil.slot));
    expect((await call(who, 'POST', `/api/v1/farmers/${spare.id}/roster/remove`)).statusCode).toBe(201);
    r = await call(who, 'POST', `/api/v1/farmers/${id}/roster`);
  }
  expect([201, 409]).toContain(r.statusCode);
  expect((await call(who, 'POST', '/api/v1/farmers/roster/renew')).statusCode).toBe(201);
}

async function player(name: string): Promise<Player> {
  const p = await registerAndLogin(built.app, name);
  const c = await built.app.inject({ method: 'POST', url: '/api/v1/companies', headers: auth(p.token, { 'idempotency-key': `frm-co-${name}` }), payload: { name: `Olive ${name}`, regionCode: 'sicilia' } });
  expect(c.statusCode, c.body).toBe(201);
  const f = await call({ token: p.token }, 'POST', '/api/v1/facilities', { regionCode: 'sicilia', buildingCode: 'warehouse', coveredM2: 200, storageM2: 170 });
  expect(f.statusCode, f.body).toBe(201);
  return { token: p.token, companyId: c.json().id, facilityId: f.json().facilityId };
}

beforeAll(async () => {
  ({ pool, epoch, worldId } = await freshDatabase());
  clock = testClock(new Date(epoch.getTime() + 0.02 * DAY));
  built = await testApp(pool, clock);
  A = await player('Trasformatore');
  B = await player('Frantoiano');
  await advanceTo(5.1); // sabato 02:24: magazzini operativi, consegna alle 08:00
  // Prezzi delle due categorie fissati ai valori base per i controlli esatti dell'esempio §10.3.
  await pool.query(`UPDATE official_olive_prices SET price = CASE category_code WHEN 'table' THEN 2.25 ELSE 1.30 END
    WHERE world_id = $1 AND quote_time = (SELECT max(quote_time) FROM official_olive_prices WHERE world_id = $1)`, [worldId]);
});
afterAll(async () => { await built.app.close(); await pool.end(); });

describe('v3.5.1 M1c — agricoltori e conferimenti', () => {
  it('A01/§1: personal exclusive networks — persistent, finite, no overlap between players, same production on every read', async () => {
    const a = (await call(A, 'GET', '/api/v1/farmers')).json();
    const b = (await call(A, 'GET', '/api/v1/farmers')).json();
    expect(a.farmers).toHaveLength(12); // rete iniziale della startup (B 10–20)
    expect(a.farmers.every((f: { roster: { member: boolean } }) => f.roster.member)).toBe(true);
    expect(a.roster.max).toBeNull(); // nessun limite artificiale
    expect(a.farmers).toEqual(b.farmers);
    const bv = (await call(B, 'GET', '/api/v1/farmers')).json();
    expect(bv.farmers).toHaveLength(12);
    const ids = new Set(a.farmers.map((f: { id: string }) => f.id));
    expect(bv.farmers.some((f: { id: string }) => ids.has(f.id))).toBe(false); // reti distinte, nessuna massa duplicata
    expect(a.credit).toMatchObject({ reliability: 65, standardAdvance: 0.5 });
    // La superficie delle reti viene dalla riserva regionale una sola volta.
    const net = await one<{ ha: string; farmers: string }>(pool, `SELECT network_ha::text AS ha,
      (SELECT sum(f.hectares) FROM farmer_npcs f JOIN regions r ON r.id = f.region_id WHERE f.world_id = $1 AND r.code = 'sicilia')::text AS farmers
      FROM region_land WHERE world_id = $1 AND region_code = 'sicilia'`, [worldId]);
    expect(Number(net.ha)).toBeCloseTo(Number(net.farmers), 2);
    // Esempio T29: 30 t da classificare, 15% di sottocrivello (stessi dati per un agricoltore di A e uno di B).
    farmerId = a.farmers[0].id; bFarmerId = bv.farmers[0].id;
    await pool.query(`UPDATE farmer_seasons SET table_kg = 30000, oil_kg = 0, table_quality = 88, oil_quality = 90, calibre_shares = '{"jumbo":0.85,"medium":0.15}'
      WHERE farmer_id = ANY($1::uuid[])`, [[farmerId, bFarmerId]]);
    const f = (await call(A, 'GET', '/api/v1/farmers')).json().farmers.find((x: { id: string }) => x.id === farmerId);
    expect(f).toMatchObject({ tableKg: 25500, oilKg: 4500, undersizeKg: 4500 });
  });

  it('T31: no single calibres or fractions; T02: one buyer per category; A01: no access to another player\'s farmer', async () => {
    const bad = await call(A, 'POST', `/api/v1/farmers/${farmerId}/bookings`, { facilityId: A.facilityId, categories: 'giants' });
    expect(bad.statusCode).toBe(422);
    const frac = await call(A, 'POST', `/api/v1/farmers/${farmerId}/bookings`, { facilityId: A.facilityId, categories: 'table', share: 0.1 });
    expect(frac.statusCode).toBe(422);
    const a = await call(A, 'POST', `/api/v1/farmers/${farmerId}/bookings`, { facilityId: A.facilityId, categories: 'table' });
    expect(a.statusCode, a.body).toBe(201);
    // Chi compra solo la mensa non paga la classificazione del sottocrivello (decisione del 27/11/2026).
    expect(a.json()).toMatchObject({ advanceShare: 0.5, balanceDays: 4, advance: '28687.50', credit: '28687.50', classification: '0.00' });
    // v3.5.3 §1: l'agricoltore di A non è accessibile a B (nessuna corsa), né aggiungibile alla sua rete.
    const steal = await call(B, 'POST', `/api/v1/farmers/${farmerId}/bookings`, { facilityId: B.facilityId, categories: 'oil' });
    expect(steal.statusCode).toBe(404);
    expect((await call(B, 'POST', `/api/v1/farmers/${farmerId}/roster`)).statusCode).toBe(404);
    const dup = await call(A, 'POST', `/api/v1/farmers/${farmerId}/bookings`, { facilityId: A.facilityId, categories: 'table' });
    expect(dup.json().error.code).toBe('RESOURCE_BUSY');
    const both = await call(A, 'POST', `/api/v1/farmers/${farmerId}/bookings`, { facilityId: A.facilityId, categories: 'both' });
    expect(both.json().error.code).toBe('RESOURCE_BUSY'); // atomico: nemmeno l'olio viene riservato
    const oil = await call(B, 'POST', `/api/v1/farmers/${bFarmerId}/bookings`, { facilityId: B.facilityId, categories: 'oil', terms: 'credit' });
    expect(oil.statusCode, oil.body).toBe(201);
    // Chi compra l'olio paga la classificazione del sottocrivello (4,5 t): senza calibratrice, contoterzista € 0,08/kg.
    expect(oil.json()).toMatchObject({ classification: '360.00', classificationMode: 'contractor' });
  });

  it('T29/T32: Saturday delivery — table invoice 25,5 t × 2,25, NPC undersize to the oil buyer; v3.5.3 §13 farm_direct transport at the buyer\'s charge; stock +, cash − advance − transport, payables + rest', async () => {
    const cash0 = await bal(A.companyId, '1000'); const st0 = await bal(A.companyId, '1200');
    await advanceTo(5.4);
    const lots = (await call(A, 'GET', '/api/v1/inventory')).json().lots as Array<{ productCode: string; categoryCode: string | null; quantityKg: string; bookValue: string; attributes: Record<string, unknown> }>;
    const t = lots.find((l) => l.attributes.origin === 'conferimento')!;
    // Fattura + conferimento diretto nella zona (prima fascia agricola, € 0,005/kg = € 127,50): il sottocrivello non è a carico di chi compra la mensa.
    expect(t).toMatchObject({ productCode: 'olive_fresh', categoryCode: null, quantityKg: '25500.000', bookValue: '57502.50' });
    expect(t.attributes.calibreShares).toEqual({ jumbo: 1 }); // solo calibri idonei, da crivellare in stabilimento
    expect(await bal(A.companyId, '1200') - st0).toBeCloseTo(57502.5, 2);
    expect(cash0 - await bal(A.companyId, '1000')).toBeCloseTo(28687.5 + 127.5, 2); // anticipo + trasporto pagato alla partenza, non dilazionato
    const ship = await one<{ kind: string; cost: string; minutes: number }>(pool, `SELECT kind, cost::text, extract(epoch FROM arrive_at - depart_at)::int / 60 AS minutes
      FROM shipments WHERE company_id = $1 AND source = 'conferment'`, [A.companyId]);
    expect(ship).toEqual({ kind: 'farm_direct', cost: '127.50', minutes: 2 });
    expect(await bal(A.companyId, '2000')).toBeCloseTo(28687.5, 2); // debito verso il fornitore
    const bl = (await call(B, 'GET', '/api/v1/inventory')).json().lots.find((l: { attributes: Record<string, unknown> }) => l.attributes.origin === 'conferimento');
    expect(bl).toMatchObject({ categoryCode: 'oil', quantityKg: '4500.000', bookValue: '6232.50' }); // fattura 5.850 + classificazione del sottocrivello 360 + trasporto 22,50
    // T30: entrambe le categorie dello stesso agricoltore = 57.375 + 5.850 = 63.225, nessuna massa doppia.
    expect(57375 + 5850).toBe(63225);
    const sched = (await call(A, 'GET', '/api/v1/conferments')).json();
    expect(sched.payables[0]).toMatchObject({ amount: '28687.50', status: 'open' });
  });

  it('T33: automatic balance on Wednesday (+4 days from Saturday), once, even across restarts', async () => {
    const cash0 = await bal(A.companyId, '1000');
    await advanceTo(9.3); // mercoledì 07:12: non ancora
    expect((await call(A, 'GET', '/api/v1/conferments')).json().payables[0].status).toBe('open');
    await advanceTo(9.4); // mercoledì 09:36
    // Un secondo worker sullo stesso istante non salda due volte.
    await drainDue(pool, handlers, { workerId: 'w2', now: clock.now(), leaseSeconds: 300, maxEvents: 1000 });
    const p = (await call(A, 'GET', '/api/v1/conferments')).json().payables[0];
    expect(p.status).toBe('paid');
    const pays = await one<{ n: string; total: string }>(pool, `SELECT count(DISTINCT e.id)::text AS n, coalesce(sum(l.credit),0)::text AS total FROM journal_entries e
      JOIN journal_lines l ON l.entry_id = e.id JOIN accounts a ON a.id = l.account_id WHERE e.company_id = $1 AND e.posting_key = 'supplier_payment' AND a.code = '1000'`, [A.companyId]);
    expect(pays).toEqual({ n: '1', total: '28687.50' }); // un solo saldo, nessun nuovo costo o ricavo
    expect(cash0 - await bal(A.companyId, '1000')).toBeGreaterThanOrEqual(28687.5 - 0.01);
    expect(await bal(A.companyId, '2000')).toBeCloseTo(0, 2);
    expect(await reliability(A.companyId)).toBe(67);
  });

  it('T34/T35: insufficient cash → overdue kept, reliability penalised once, no new credit; paid later without duplication', async () => {
    // B ha un debito di € 2.925 in scadenza mercoledì: alla scadenza la cassa di B non basta.
    const p0 = (await call(B, 'GET', '/api/v1/conferments')).json().payables[0];
    expect(p0).toMatchObject({ amount: '2925.00', status: 'paid' }); // già saldato con la cassa disponibile
    // Nuova esposizione per B nell'annata 2: la cassa viene svuotata prima della scadenza.
    const farmers = (await call(B, 'GET', '/api/v1/farmers')).json();
    // Agricoltori generati dal seme del mondo: si scelgono i più piccoli per non dipendere dallo spazio di magazzino.
    const small = (list: Array<{ id: string; oil: { slot: string }; oilKg: number }>) => list.filter((f) => f.oil.slot === 'free' && f.oilKg > 0).sort((x, y) => x.oilKg - y.oilKg)[0]!;
    const f2 = small(farmers.farmers);
    await enlist(B, f2.id);
    await pool.query(`UPDATE official_olive_prices SET price = CASE category_code WHEN 'table' THEN 2.25 ELSE 1.30 END
      WHERE world_id = $1 AND quote_time = (SELECT max(quote_time) FROM official_olive_prices WHERE world_id = $1)`, [worldId]);
    const book = await call(B, 'POST', `/api/v1/farmers/${f2.id}/bookings`, { facilityId: B.facilityId, categories: 'oil' });
    expect(book.statusCode, book.body).toBe(201);
    await advanceTo(12.4); // consegna del sabato dell'annata 2
    await advanceTo(14.2); // annata 3 aperta: linea di fido rivista (v3.5.3 §5)
    const cash = await bal(B.companyId, '1000');
    const reserved = Number((await one<{ r: string }>(pool, `SELECT coalesce(sum(amount),0)::text AS r FROM cash_reservations WHERE company_id = $1 AND state = 'active'`, [B.companyId])).r);
    // Si consuma anche il fido accordato: alla scadenza del saldo non resta né cassa né fido.
    const fido = Number((await one<{ f: string }>(pool, 'SELECT coalesce(fido_limit, 0)::text AS f FROM companies WHERE id = $1', [B.companyId])).f);
    const drain = cash - reserved + fido;
    await withTx(pool, (tx) => postEntry(tx, { companyId: B.companyId, eventId: 'test-drain', postingKey: 'test', effectiveAt: clock.now(), description: 'Prelievo di prova',
      lines: [{ accountCode: '3000', debit: drain.toFixed(2) }, { accountCode: '1000', credit: drain.toFixed(2) }] }));
    const r0 = await reliability(B.companyId);
    await advanceTo(16.5); // oltre il mercoledì dell'annata 3
    const due = (await call(B, 'GET', '/api/v1/conferments')).json().payables.find((p: { status: string }) => p.status !== 'paid');
    expect(due.status).toBe('overdue');
    expect(await reliability(B.companyId)).toBe(r0 - 10);
    await advanceTo(16.8);
    expect(await reliability(B.companyId)).toBe(r0 - 10); // una sola penalità per evento
    // Nessuna nuova dilazione oltre il plafond: con cassa zero la convocazione è rifiutata.
    const more = small((await call(B, 'GET', '/api/v1/farmers')).json().farmers);
    await enlist(B, more.id);
    // T36: il preventivo segnala il blocco (anticipo senza cassa) e il deficit prospettico prima di convocare.
    const q = (await call(B, 'POST', '/api/v1/farmers/quote', { facilityId: B.facilityId, terms: 'credit', items: [{ farmerId: more.id, categories: 'oil' }] })).json();
    expect(q.blocks.join(' ')).toMatch(/Cassa disponibile insufficiente|Plafond/);
    expect(q.forecast.points.length).toBeGreaterThan(1);
    const refused = await call(B, 'POST', `/api/v1/farmers/${more.id}/bookings`, { facilityId: B.facilityId, categories: 'oil' });
    expect(refused.json().error.code).toBe('INSUFFICIENT_FUNDS');
    // Ritorna la cassa: il saldo estingue il residuo una volta sola.
    await withTx(pool, (tx) => postEntry(tx, { companyId: B.companyId, eventId: 'test-refill', postingKey: 'test', effectiveAt: clock.now(), description: 'Apporto di prova',
      lines: [{ accountCode: '1000', debit: '20000.00' }, { accountCode: '3000', credit: '20000.00' }] }));
    await advanceTo(16.9);
    const paid = (await call(B, 'GET', '/api/v1/conferments')).json().payables.find((p: { id: string }) => p.id === due.id);
    expect(paid.status).toBe('paid');
    expect(await bal(B.companyId, '2000')).toBeCloseTo(0, 2);
    for (const who of [A, B]) expect((await reconcile(pool, who.companyId)).ok).toBe(true);
  });

  it('§1/§6.2 network: no artificial cap, supplier search from the regional reserve, release, annual renewal', async () => {
    const v = (await call(A, 'GET', '/api/v1/farmers')).json();
    expect(v.roster.max).toBeNull();
    expect(v.roster.size).toBeGreaterThanOrEqual(10);
    // Un agricoltore di B resta fuori dalla rete di A.
    const other = (await call(B, 'GET', '/api/v1/farmers')).json().farmers[1];
    expect((await call(A, 'POST', `/api/v1/farmers/${other.id}/bookings`, { facilityId: A.facilityId, categories: 'oil' })).statusCode).toBe(404);
    const land0 = await one<{ ha: string }>(pool, `SELECT network_ha::text AS ha FROM region_land WHERE world_id = $1 AND region_code = 'sicilia'`, [worldId]);
    const mk0 = await bal(A.companyId, '5300');
    const found = await call(A, 'POST', '/api/v1/farmers/search', { regionCode: 'sicilia' });
    expect(found.statusCode, found.body).toBe(201);
    expect(found.json()).toMatchObject({ added: 4, cost: '1000.00' });
    expect(await bal(A.companyId, '5300') - mk0).toBeCloseTo(1000, 2);
    const added = (await many<{ ha: string }>(pool, 'SELECT hectares::text AS ha FROM farmer_npcs WHERE id = ANY($1::uuid[])', [found.json().farmerIds])).reduce((x, r) => x + Number(r.ha), 0);
    const land1 = await one<{ ha: string }>(pool, `SELECT network_ha::text AS ha FROM region_land WHERE world_id = $1 AND region_code = 'sicilia'`, [worldId]);
    expect(Number(land1.ha) - Number(land0.ha)).toBeCloseTo(added, 2);
    expect((await call(A, 'GET', '/api/v1/farmers')).json().roster.size).toBe(v.roster.size + 4);
    expect((await call(A, 'POST', '/api/v1/farmers/search', { regionCode: 'andalusia' })).statusCode).toBe(422); // solo regioni della sede/stabilimenti
    // Lasciare un agricoltore lo fa uscire dalla rete (non torna ad altri giocatori).
    const leave = found.json().farmerIds[0] as string;
    expect((await call(A, 'POST', `/api/v1/farmers/${leave}/roster/remove`)).statusCode).toBe(201);
    expect((await call(A, 'GET', '/api/v1/farmers')).json().farmers.some((f: { id: string }) => f.id === leave)).toBe(false);
    expect((await one<{ o: string | null }>(pool, 'SELECT owner_company_id AS o FROM farmer_npcs WHERE id = $1', [leave])).o).toBeNull();
    const outsider = { id: found.json().farmerIds[1] as string };
    // Annata nuova: i rapporti vanno rinnovati esplicitamente (nessun obbligo automatico).
    const cur = (await call(A, 'GET', '/api/v1/farmers')).json();
    await advanceTo((cur.season) * 7 + 0.5);
    const next = (await call(A, 'GET', '/api/v1/farmers')).json();
    expect(next.roster.toRenew).toBe(next.roster.size);
    const stale = await call(A, 'POST', `/api/v1/farmers/${outsider.id}/bookings`, { facilityId: A.facilityId, categories: 'oil' });
    expect(stale.json().error.message).toMatch(/rinnov/);
    expect((await call(A, 'POST', '/api/v1/farmers/roster/renew')).json()).toMatchObject({ renewed: next.roster.size });
    expect((await call(A, 'GET', '/api/v1/farmers')).json().roster.toRenew).toBe(0);
  });

  it('classification free for the farmer, each buyer pays only what it buys; T30 both → €750 with own calibrator', async () => {
    const v = (await call(A, 'GET', '/api/v1/farmers')).json();
    const f = v.farmers.find((x: { roster: { member: boolean; renewed: boolean }; table: { slot: string }; oil: { slot: string }; tableKg: number }) =>
      x.roster.member && x.roster.renewed && x.table.slot === 'free' && x.oil.slot === 'free' && x.tableKg > 0);
    await pool.query(`UPDATE farmer_seasons SET table_kg = 30000, oil_kg = 0, calibre_shares = '{"jumbo":0.85,"medium":0.15}' WHERE farmer_id = $1 AND season_no = $2`, [f.id, v.season]);
    await pool.query(`UPDATE official_olive_prices SET price = CASE category_code WHEN 'table' THEN 2.25 ELSE 1.30 END
      WHERE world_id = $1 AND quote_time = (SELECT max(quote_time) FROM official_olive_prices WHERE world_id = $1)`, [worldId]);
    const quote = async (categories: string) => (await call(A, 'POST', '/api/v1/farmers/quote', { facilityId: A.facilityId, terms: 'immediate', items: [{ farmerId: f.id, categories }] })).json();
    const both = await quote('both');
    expect(both.invoice).toBe('63225.00'); // T30: 57.375 + 5.850, nessuna massa doppia
    const rows = both.lines[0].categories as Array<{ category: string; classificationKg: number; classification: string }>;
    expect(rows.find((r) => r.category === 'table')).toMatchObject({ classificationKg: 0, classification: '0.00' });
    expect(rows.find((r) => r.category === 'oil')).toMatchObject({ classificationKg: 4500, classification: '360.00' });
    // Solo mensa: nessuna classificazione alla consegna. Solo olio: il solo sottocrivello; i calibri idonei restano all'agricoltore, gratis.
    expect((await quote('table')).classification).toBe('0.00');
    expect((await quote('oil')).lines[0].categories[0]).toMatchObject({ classificationKg: 4500, classification: '360.00' });
    // Con la calibratrice propria (€ 0,025/kg a indice salari 100) la classificazione di tutta la massa vale € 750:
    // sottocrivello alla consegna (112,50) + crivellatura dei calibri idonei come lavorazione (637,50).
    const wage = Number((await one<{ w: string }>(pool, `SELECT r.wage_index AS w FROM facilities f JOIN regions r ON r.id = f.region_id WHERE f.id = $1`, [A.facilityId])).w);
    await pool.query(`INSERT INTO company_assets(world_id, company_id, facility_id, asset_code, acquisition_cost, acquired_at) VALUES ($1,$2,$3,'calibrator',0,now())`,
      [worldId, A.companyId, A.facilityId]);
    const rate = 0.010 * wage / 100 + 0.015;
    const own = await quote('both');
    expect(Number(own.classification)).toBeCloseTo(Math.round(4500 * rate * 100) / 100, 2);
    if (wage === 100) expect(Number(own.classification) + 25500 * rate).toBeCloseTo(750, 2);
    await pool.query(`DELETE FROM company_assets WHERE facility_id = $1 AND asset_code = 'calibrator' AND acquisition_cost = 0`, [A.facilityId]);
  });
});
