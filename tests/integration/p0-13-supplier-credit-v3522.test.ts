import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadBalance } from '@olive/balance/v3522';
import { drainDue, many, one, postEntry, v3522, V3522_ENGINE_VERSION, withTx, type Pool } from '@olive/database';
import { D, VirtualClock } from '@olive/simulation';
import { FERTILIZER_SKUS } from '@olive/simulation/v3522';
import { freshDatabase, auth, uniqueEmail } from './helpers';

/**
 * P0-13 approvato (Balance/Master 3.5.22.6) su PostgreSQL isolato: credito fornitori con massimale unico per azienda
 * = 20% del patrimonio prudenziale positivo − esposizione aperta. Fixture dichiarate: apporti e prelievi di capitale e
 * perdite di prova (scritture «FIXTURE DI TEST») per far variare il patrimonio; nessun parametro inventato.
 */
const reg = loadBalance();
const epoch = new Date('2026-11-30T00:00:00.000Z'); const H = 3_600_000;
let pool: Pool; let worldId: string; let legacyWorldId: string;
let app: Awaited<ReturnType<typeof import('@olive/api').buildApp>>['app'];
const clock = new VirtualClock(new Date(epoch.getTime() + 1 * H), { allowVirtual: true });
let seq = 0; const key = () => `p013-${Date.now()}-${++seq}-abcdef`;
const at = (h: number) => new Date(epoch.getTime() + h * H);
const drain = async (h: number) => { for (let i = 0; i < 200; i++) { const r = await drainDue(pool, v3522.handlersV3522({}), { workerId: 'w-p013', now: at(h), leaseSeconds: 60, engineVersion: V3522_ENGINE_VERSION }); if (r.processed === 0) break; } };
const goTo = async (h: number) => { clock.set(at(h)); await drain(h); };
interface P { token: string; companyId: string }
async function player(name: string): Promise<P> {
  const r = await app.inject({ method: 'POST', url: '/api/v1/auth/register', payload: { email: uniqueEmail('p013'), password: 'password-sicura-123', displayName: name, timezone: 'Europe/Rome' } });
  const b = r.json() as { token: string; user: { id: string } };
  await app.inject({ method: 'POST', url: '/api/v1/companies', headers: auth(b.token), payload: { name: `Az ${name} ${Math.random().toString(36).slice(2, 7)}` } });
  expect((await app.inject({ method: 'POST', url: '/api/v1/onboarding/starter', headers: auth(b.token), payload: { districtId: 'IT-NOCELLARA-01', cultivar: 'Nocellara', tech: 'T' } })).statusCode).toBe(201);
  return { token: b.token, companyId: (await one<{ id: string }>(pool, 'SELECT company_id AS id FROM company_members WHERE user_id = $1', [b.user.id])).id };
}
const post = (p: P, url: string, payload: unknown, k: string | null = key()) => app.inject({ method: 'POST', url, headers: auth(p.token, k ? { 'idempotency-key': k } : {}), payload: payload as Record<string, unknown> });
const get = (p: P, url: string) => app.inject({ method: 'GET', url, headers: auth(p.token) });
const acct = async (c: string, code: string) => Number((await one<{ b: string }>(pool, `SELECT balance::text AS b FROM accounts WHERE company_id = $1 AND code = $2`, [c, code])).b);
const balanced = async (c: string) => Number((await one<{ d: string }>(pool, 'SELECT (coalesce(sum(debit),0) - coalesce(sum(credit),0))::text AS d FROM journal_lines l JOIN journal_entries e ON e.id = l.entry_id WHERE e.company_id = $1', [c])).d).toFixed(2);
/** FIXTURE DI TEST: variazioni del patrimonio (apporto/prelievo di capitale, perdita contabile di prova). */
const fixture = (c: string, lines: Array<{ accountCode: string; debit?: string; credit?: string }>) =>
  withTx(pool, (tx) => postEntry(tx, { companyId: c, eventId: `test-fixture:${c}:${++seq}`, postingKey: 'fixture', effectiveAt: clock.now(), description: 'FIXTURE DI TEST: variazione patrimoniale', lines }));
const capitalIn = (c: string, eur: string) => fixture(c, [{ accountCode: '1000', debit: eur }, { accountCode: '3000', credit: eur }]);
const capitalOut = (c: string, eur: string) => fixture(c, [{ accountCode: '3000', debit: eur }, { accountCode: '1000', credit: eur }]);
const err = (r: { json: () => unknown }) => r.json() as { error: { code: string } };
type State = { status: string; reason: string | null; equityEur: string; ceilingEur: string; exposureEur: string; reservedEur: string; payablesEur: string; availableEur: string; advance: string; balanceDay: string; overdue: number };
type View = { state: State; commitments: Array<{ id: string; amountEur: string; status: string; dueAt: string | null; overdue: boolean; settledHow: string | null }> };
const view = async (p: P) => (await get(p, '/api/v1/finance/supplier-credit')).json() as View;
const SKU = FERTILIZER_SKUS[0]!;
type MatQuote = { quote: { totalEur: string; payment: { cashEur: string; creditEur: string; creditStatus: string; creditAvailableEur: string | null } } };
const matQuote = async (p: P, qtyKg: number, useSupplierCredit = true) => ((await post(p, '/api/v1/agronomy/materials/quote', { districtId: 'IT-NOCELLARA-01', sku: SKU, qtyKg, supplierTier: 'regionale', useSupplierCredit }, null)).json() as MatQuote).quote;
const order = (p: P, qtyKg: number, k = key(), extra: Record<string, unknown> = {}) => post(p, '/api/v1/agronomy/materials/orders', { districtId: 'IT-NOCELLARA-01', sku: SKU, qtyKg, supplierTier: 'regionale', ...extra }, k);
/** Quantità che costa circa `eur` (prezzo unitario rilevato dal preventivo, sconto per quantità incluso). */
const qtyFor = async (p: P, eur: number) => { const probe = 100_000; const q = await matQuote(p, probe); return Math.round(eur / (Number(q.totalEur) / probe)); };
const cent = (x: number) => Math.round(x * 100) / 100;

beforeAll(async () => {
  ({ pool, worldId: legacyWorldId } = await freshDatabase('2026-11-23T00:00:00.000Z', { recurring: false }));
  worldId = await v3522.createWorldV3522(pool, { name: 'Mondo 3.5.22 P0-13', epochAt: epoch, seed: 'p013', clockMode: 'virtual' });
  const { configFromEnv, buildApp } = await import('@olive/api');
  ({ app } = await buildApp({ pool, clock, config: { ...configFromEnv({ NODE_ENV: 'test', API_ENGINE: '3.5.22' }), defaultWorldName: 'Mondo 3.5.22 P0-13', sessionTtlHours: 24 * 90 }, disableOutboxPolling: true }));
});
afterAll(async () => { await app?.close(); await pool?.end(); });

describe('P0-13 — massimale condiviso, ripartizione anticipo/credito, debito alla consegna, saldo alla scadenza', () => {
  it('20% del patrimonio prudenziale, condiviso tra ordini e fornitori; riduzione all’impegno, ripristino al pagamento', async () => {
    const A = await player('Credito A');
    const s0 = (await view(A)).state;
    // patrimonio prudenziale = PN contabile (starter: 250.000 € di liquidità, nessun'altra attività o passività)
    expect(s0).toMatchObject({ status: 'ok', equityEur: '250000.00', ceilingEur: '50000.00', exposureEur: '0.00', availableEur: '50000.00', advance: '0.5', balanceDay: 'Wednesday' });
    expect(reg.param('market.supplier_credit_cap')).toEqual({ prudential_equity_fraction: 0.2 });

    // ordine 1 (~70.000 €): anticipo minimo 50%, metà a credito
    const q1 = await qtyFor(A, 70_000);
    const pq1 = await matQuote(A, q1);
    const t1 = Number(pq1.totalEur); const c1 = Math.floor(t1 * 0.5 * 100) / 100;
    expect(Number(pq1.payment.creditEur)).toBeCloseTo(c1, 2);
    const o1 = await order(A, q1, key(), { expectedTotalEur: pq1.totalEur, expectedCreditEur: pq1.payment.creditEur });
    expect(o1.statusCode).toBe(201);
    let s = (await view(A)).state;
    expect(Number(s.reservedEur)).toBeCloseTo(c1, 2);
    expect(Number(s.availableEur)).toBeCloseTo(50_000 - c1, 2); // riduzione all'assunzione dell'impegno
    expect(await acct(A.companyId, '2000')).toBe(0); // nessun debito prima della fattura (consegna)

    // ordine 2 (~70.000 €) dallo stesso massimale (un fornitore diverso: altra fascia), credito limitato al residuo
    const q2 = await qtyFor(A, 70_000);
    const r2 = await post(A, '/api/v1/agronomy/materials/orders', { districtId: 'IT-NOCELLARA-01', sku: SKU, qtyKg: q2, supplierTier: 'locale' });
    expect(r2.statusCode).toBe(201);
    const b2 = r2.json() as { creditEur: string; cashEur: string };
    expect(Number(b2.creditEur)).toBeCloseTo(50_000 - c1, 2); // non replicato per fornitore: resta un solo massimale
    s = (await view(A)).state;
    expect(s).toMatchObject({ status: 'blocked', availableEur: '0.00', exposureEur: '50000.00' });
    // ordine 3: credito esaurito → tutto in liquidità
    const r3 = await order(A, 1000);
    expect((r3.json() as { creditEur: string }).creditEur).toBe('0.00');

    // consegna (1 h): debiti verso fornitori sul conto 2000, liquidità solo per l'anticipo
    const cash0 = await acct(A.companyId, '1000');
    await goTo(3);
    expect(await acct(A.companyId, '2000')).toBeCloseTo(50_000, 2);
    expect(cash0 - (await acct(A.companyId, '1000'))).toBeCloseTo(t1 - c1 + Number(b2.cashEur) + Number((r3.json() as { cashEur: string }).cashEur), 2);
    s = (await view(A)).state;
    expect(s).toMatchObject({ reservedEur: '0.00', payablesEur: '50000.00', exposureEur: '50000.00', equityEur: '250000.00' }); // acquisto a credito: PN invariato
    const v = await view(A);
    expect(v.commitments.every((c) => c.status === 'payable' && c.dueAt === '2026-12-02T00:00:00.000Z')).toBe(true); // mercoledì, calendario del mondo
    // sottoregistro: credito commerciale utilizzato distinto, con scadenza, riconciliato con il conto 2000
    const subA = (await view(A)) as unknown as { payables: Array<{ origin: string; dueAt: string | null }>; reconciliation: { diffEur: string }; state: { tradePayablesEur: string; otherPayablesEur: string } };
    expect(subA.payables.every((p) => p.origin === 'trade_credit' && p.dueAt === '2026-12-02T00:00:00.000Z')).toBe(true);
    expect(subA.state).toMatchObject({ tradePayablesEur: '50000.00', otherPayablesEur: '0.00' });
    expect(subA.reconciliation.diffEur).toBe('0.00');
    expect(await balanced(A.companyId)).toBe('0.00');

    // scadenza: saldo automatico (INVOICE_DUE), disponibilità ripristinata
    await goTo(47);
    expect(await acct(A.companyId, '2000')).toBeCloseTo(50_000, 2);
    await goTo(48);
    expect(await acct(A.companyId, '2000')).toBe(0);
    s = (await view(A)).state;
    expect(s).toMatchObject({ status: 'ok', exposureEur: '0.00', availableEur: '50000.00' });
    expect((await view(A)).commitments.every((c) => c.status === 'settled' && c.settledHow === 'due')).toBe(true);
    expect(((await view(A)) as unknown as { reconciliation: { diffEur: string } }).reconciliation.diffEur).toBe('0.00');
    // replay: nessun doppio pagamento
    for (const c of (await view(A)).commitments) expect(await withTx(pool, (tx) => v3522.settleSupplierPayable(tx, c.id, at(49), 'due'))).toBe('already');
    expect(await acct(A.companyId, '2000')).toBe(0);
    expect(await balanced(A.companyId)).toBe('0.00');
    // separato dal fido bancario (M08): nessun debito finanziario, fido ancora non disponibile
    expect(await acct(A.companyId, '2100')).toBe(0);
  });

  it('packaging a credito: stessa ripartizione, debito alla consegna, ledger in pareggio', async () => {
    const P1 = await player('Credito Pack');
    const site = ((await post(P1, '/api/v1/industry/sites/purchase', { districtId: 'IT-NOCELLARA-01', level: 1 })).json() as { siteId: string }).siteId;
    const pv = (await post(P1, `/api/v1/warehouse/sites/${site}/packaging/preview`, { sku: 'PK01', units: 1000, supplierTier: 'regionale' }, null)).json() as { quote: { totalEur: string }; payment: { creditEur: string; cashEur: string } };
    expect(Number(pv.payment.creditEur)).toBeCloseTo(Math.floor(Number(pv.quote.totalEur) * 0.5 * 100) / 100, 2);
    const o = await post(P1, `/api/v1/warehouse/sites/${site}/packaging`, { sku: 'PK01', units: 1000, supplierTier: 'regionale', expectedTotalEur: pv.quote.totalEur, expectedCreditEur: pv.payment.creditEur });
    expect(o.statusCode).toBe(201);
    await goTo(48 + 3); // consegna dopo 1 h; il saldo cade al mercoledì successivo
    expect(await acct(P1.companyId, '2000')).toBeCloseTo(Number(pv.payment.creditEur), 2);
    const c = (await view(P1)).commitments[0]!;
    expect(c).toMatchObject({ status: 'payable', dueAt: '2026-12-09T00:00:00.000Z' });
    expect(await balanced(P1.companyId)).toBe('0.00');
  });
});

describe('P0-13 — concorrenza, idempotenza e rimborso anticipato', () => {
  it('ordini concorrenti non superano il massimale; stessa chiave → stesso ordine, un solo impegno', async () => {
    const B = await player('Credito B');
    const q = await qtyFor(B, 40_000); // ~20.000 € di credito ciascuno su 50.000 disponibili
    const rs = await Promise.all([0, 1, 2, 3].map(() => order(B, q)));
    expect(rs.map((r) => r.statusCode)).toEqual([201, 201, 201, 201]);
    const credits = rs.map((r) => Number((r.json() as { creditEur: string }).creditEur));
    expect(cent(credits.reduce((a, b) => a + b, 0))).toBe(50_000); // mai oltre il massimale
    expect(credits.filter((x) => x === 0).length).toBeGreaterThanOrEqual(1);
    const rows = await many<{ a: string }>(pool, `SELECT amount_eur::text AS a FROM supplier_credit_commitments WHERE company_id = $1`, [B.companyId]);
    expect(cent(rows.reduce((s, r) => s + Number(r.a), 0))).toBe(50_000);

    // idempotenza dell'ordine: stessa chiave, stesso esito, nessun secondo impegno
    const C = await player('Credito C');
    const k = key();
    const a = await order(C, 10_000, k); const b = await order(C, 10_000, k);
    expect([a.statusCode, b.statusCode]).toEqual([201, 200]);
    expect((await many(pool, 'SELECT 1 FROM supplier_credit_commitments WHERE company_id = $1', [C.companyId])).length).toBe(1);
    expect((await order(C, 20_000, k)).statusCode).toBe(409); // chiave riusata per un altro ordine

    // preventivo superato: il credito disponibile è cambiato tra preventivo e conferma
    const pq = await matQuote(C, 10_000);
    await order(C, await qtyFor(C, 100_000)); // consuma tutto il credito residuo
    const stale = await order(C, 10_000, key(), { expectedTotalEur: pq.totalEur, expectedCreditEur: pq.payment.creditEur });
    expect(err(stale).error.code).toBe('QUOTE_EXPIRED');
  });

  it('rimborso anticipato: ripristina subito la disponibilità, idempotente, la scadenza successiva non ripaga', async () => {
    const E = await player('Credito E');
    const q = await qtyFor(E, 20_000);
    expect((await order(E, q)).statusCode).toBe(201);
    const id = (await view(E)).commitments[0]!.id;
    // prima della consegna il debito non esiste: nessun pagamento
    expect(err(await post(E, `/api/v1/finance/supplier-credit/${id}/pay`, {})).error.code).toBe('VALIDATION_ERROR');
    await goTo(51 + 2);
    const debt = await acct(E.companyId, '2000');
    expect(debt).toBeGreaterThan(9_000);
    const before = (await view(E)).state;
    expect(Number(before.availableEur)).toBeCloseTo(50_000 - debt, 2);
    const k = key();
    const p1 = await post(E, `/api/v1/finance/supplier-credit/${id}/pay`, {}, k);
    const p2 = await post(E, `/api/v1/finance/supplier-credit/${id}/pay`, {}, k);
    expect([p1.statusCode, p2.statusCode]).toEqual([201, 200]);
    expect(await acct(E.companyId, '2000')).toBe(0);
    expect((await view(E)).state).toMatchObject({ availableEur: '50000.00', exposureEur: '0.00' });
    expect((await many(pool, `SELECT 1 FROM journal_entries WHERE company_id = $1 AND event_id = $2`, [E.companyId, `supplier-credit:${id}`])).length).toBe(1);
    await goTo(48 + 168); // giorno di saldo: nessun secondo pagamento
    expect(await acct(E.companyId, '2000')).toBe(0);
    expect((await view(E)).commitments[0]).toMatchObject({ status: 'settled', settledHow: 'early' });
    // l'azienda non può pagare debiti altrui
    const X = await player('Credito X');
    expect((await post(X, `/api/v1/finance/supplier-credit/${id}/pay`, {})).statusCode).toBe(404);
    expect(await balanced(E.companyId)).toBe('0.00');
  });
});

describe('P0-13 — variazione patrimoniale e debiti scaduti', () => {
  it('patrimonio in calo sotto l’esposizione: nuovi utilizzi bloccati senza richiesta di rimborso; nullo o negativo: nessun credito; in aumento: ricalcolo', async () => {
    const F = await player('Credito F');
    const q = await qtyFor(F, 40_000);
    expect((await order(F, q)).statusCode).toBe(201);
    const exposure = Number((await view(F)).state.exposureEur);
    expect(exposure).toBeGreaterThan(19_000);
    const events0 = (await many(pool, `SELECT 1 FROM scheduled_events WHERE company_id = $1`, [F.companyId])).length;
    // perdita di prova: PN 250.000 → 50.000, massimale 10.000 < esposizione
    await fixture(F.companyId, [{ accountCode: '5100', debit: '200000.00' }, { accountCode: '1000', credit: '200000.00' }]);
    let s = (await view(F)).state;
    expect(s).toMatchObject({ status: 'blocked', ceilingEur: '10000.00', availableEur: '0.00' });
    expect(Number(s.exposureEur)).toBeCloseTo(exposure, 2); // nessuna riduzione forzata dell'esposizione
    expect((await many(pool, `SELECT 1 FROM scheduled_events WHERE company_id = $1`, [F.companyId])).length).toBe(events0); // nessun rimborso anticipato programmato
    expect((await many<{ status: string }>(pool, `SELECT status FROM supplier_credit_commitments WHERE company_id = $1`, [F.companyId])).map((x) => x.status)).toEqual(['reserved']);
    const small = await order(F, 1000);
    expect((small.json() as { creditEur: string }).creditEur).toBe('0.00'); // nuovo ordine solo in liquidità
    // patrimonio negativo
    // patrimonio negativo: perdita di prova con passività tributaria di prova (non è un debito verso fornitori)
    await fixture(F.companyId, [{ accountCode: '5100', debit: (await v3522.bookEquity(pool, F.companyId)).plus(1000).toFixed(2) }, { accountCode: '2200', credit: (await v3522.bookEquity(pool, F.companyId)).plus(1000).toFixed(2) }]);
    s = (await view(F)).state;
    expect(Number(s.equityEur)).toBeLessThan(0);
    expect(s).toMatchObject({ status: 'blocked', ceilingEur: '0.00', availableEur: '0.00', reason: 'Patrimonio prudenziale nullo o negativo: nessun nuovo credito' });
    // patrimonio in aumento: il disponibile si ricalcola subito
    await capitalIn(F.companyId, '300000.00');
    s = (await view(F)).state;
    const pn = Number(s.equityEur);
    expect(Number(s.ceilingEur)).toBeCloseTo(cent(pn * 0.2), 2);
    expect(Number(s.availableEur)).toBeCloseTo(cent(pn * 0.2) - Number(s.exposureEur), 2);
    expect(await balanced(F.companyId)).toBe('0.00');
  });

  it('liquidità insufficiente alla scadenza: debito scaduto, nuovi utilizzi bloccati, nessun interesse; saldo al giorno di saldo successivo', async () => {
    const G = await player('Credito G');
    const q = await qtyFor(G, 40_000);
    const o = (await order(G, q)).json() as { creditEur: string };
    const credit = Number(o.creditEur);
    const h0 = 48 + 168 + 2; // dopo il mercoledì 9/12: consegna, scadenza il 16/12
    await goTo(h0);
    expect(await acct(G.companyId, '2000')).toBeCloseTo(credit, 2);
    // prelievo di prova: resta meno liquidità del debito
    const cash = await acct(G.companyId, '1000');
    await capitalOut(G.companyId, (cash - credit / 2).toFixed(2));
    await goTo(48 + 2 * 168);
    let v = await view(G);
    expect(v.commitments[0]).toMatchObject({ status: 'payable', overdue: true });
    expect(await acct(G.companyId, '2000')).toBeCloseTo(credit, 2); // nessun interesse né penale
    expect(v.state).toMatchObject({ status: 'blocked', overdue: 1, availableEur: '0.00' });
    expect((await order(G, 1000)).json()).toMatchObject({ creditEur: '0.00' });
    // nuova liquidità: il saldo avviene al giorno di saldo successivo
    await capitalIn(G.companyId, '100000.00');
    await goTo(48 + 3 * 168);
    v = await view(G);
    expect(v.commitments[0]).toMatchObject({ status: 'settled', overdue: false, settledHow: 'due' });
    expect(v.state.status).toBe('ok');
    expect(await acct(G.companyId, '2000')).toBe(0);
    expect(await balanced(G.companyId)).toBe('0.00');
  });

  it('le tabelle del credito fornitori rifiutano i mondi legacy', async () => {
    // azienda reale (vincolo di chiave esterna soddisfatto): il rifiuto viene dal trigger del motore
    const c = await one<{ id: string }>(pool, 'SELECT id FROM companies WHERE world_id = $1 LIMIT 1', [worldId]);
    await expect(pool.query(`INSERT INTO supplier_credit_commitments(world_id, company_id, source_type, source_id, amount_eur, terms, reserved_at) VALUES ($1,$2,'pkg_order',gen_random_uuid(),1,'{}',now())`, [legacyWorldId, c.id]))
      .rejects.toThrow(/ammessa solo per mondi del motore 3\.5\.22/);
  });
});

it('valori del registro usati senza fallback', () => {
  expect(D(reg.param<{ prudential_equity_fraction: number }>('market.supplier_credit_cap').prudential_equity_fraction).eq(0.2)).toBe(true);
});

describe('P0-13 — distinzione tra debiti da credito commerciale e altri debiti operativi', () => {
  it('manutenzione non pagata per liquidità insufficiente: debito operativo nel conto 2000, nell’esposizione e nel PN, separato dagli impegni di credito', async () => {
    const M = await player('Credito M');
    const r = await post(M, '/api/v1/agronomy/machines/purchase', { districtId: 'IT-NOCELLARA-01', machineId: 'AG-TRATTORE-COMPATTO-M' });
    expect(r.statusCode).toBe(201);
    // FIXTURE DI TEST: resta 1 € di liquidità, la manutenzione di fine annata non si può pagare
    await capitalOut(M.companyId, ((await acct(M.companyId, '1000')) - 1).toFixed(2));
    const pn0 = Number((await view(M)).state.equityEur);
    await goTo(4 * 168 + 1); // chiusura dell'annata 4
    const debt = await acct(M.companyId, '2000');
    expect(debt).toBeGreaterThan(0);
    const v = await view(M);
    expect(v.commitments).toHaveLength(0); // nessun impegno di credito commerciale
    expect(Number((v as unknown as { otherPayablesEur: string }).otherPayablesEur)).toBeCloseTo(debt, 2); // classificato come debito operativo
    expect(Number(v.state.payablesEur)).toBeCloseTo(debt, 2); // concorre all'esposizione
    expect(Number(v.state.equityEur)).toBeLessThan(pn0 - debt + 0.01); // tutte le passività riducono il PN (manutenzione + ammortamento)
    expect(await balanced(M.companyId)).toBe('0.00');
    // sottoregistro (3.5.22.7): obbligazione operativa senza scadenza, riconciliata con il conto 2000, saldabile su richiesta
    type Pay = { id: string; origin: string; initialEur: string; residualEur: string; paidEur: string; dueAt: string | null; status: string };
    const sub = (await view(M)) as unknown as { payables: Pay[]; reconciliation: { diffEur: string }; state: { tradePayablesEur: string; otherPayablesEur: string } };
    expect(sub.payables.length).toBeGreaterThanOrEqual(1);
    for (const p of sub.payables) expect(p).toMatchObject({ origin: expect.stringMatching(/^(agri_maintenance|management)$/), dueAt: null, status: 'open', paidEur: '0.00' }); // 3.5.22.11: anche costi amministrativi non pagati
    expect(sub.payables.reduce((t, p) => t + Number(p.residualEur), 0)).toBeCloseTo(debt, 2);
    expect(sub.reconciliation.diffEur).toBe('0.00');
    expect(sub.state).toMatchObject({ tradePayablesEur: '0.00' });
    const pid = sub.payables[0]!.id;
    expect(err(await post(M, `/api/v1/finance/supplier-payables/${pid}/pay`, {})).error.code).toBe('INSUFFICIENT_FUNDS'); // 1 € di liquidità
    await capitalIn(M.companyId, '10000.00');
    const k = key();
    const p1 = await post(M, `/api/v1/finance/supplier-payables/${pid}/pay`, {}, k);
    const p2 = await post(M, `/api/v1/finance/supplier-payables/${pid}/pay`, {}, k);
    expect([p1.statusCode, p2.statusCode]).toEqual([201, 200]);
    for (const p of sub.payables.slice(1)) expect((await post(M, `/api/v1/finance/supplier-payables/${p.id}/pay`, {})).statusCode).toBe(201);
    expect(await acct(M.companyId, '2000')).toBe(0);
    const after = (await view(M)) as unknown as { payables: Pay[]; reconciliation: { diffEur: string }; state: { otherPayablesEur: string } };
    for (const p of after.payables) expect(p).toMatchObject({ status: 'settled', residualEur: '0.00' });
    expect(after.payables.reduce((t, p) => t + Number(p.paidEur), 0)).toBeCloseTo(debt, 2);
    expect(after.reconciliation.diffEur).toBe('0.00');
    expect(after.state.otherPayablesEur).toBe('0.00');
    expect(await balanced(M.companyId)).toBe('0.00');
  });
});
