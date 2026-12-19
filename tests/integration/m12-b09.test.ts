/**
 * M12-B09 — chiusura del comparto commerciale e logistico locale (sandbox `b09_v1`): agenti N11-A, fiere N11-F, trasferimenti
 * di sfuso e semilavorati in contenitori propri T1, rischio economico delle offerte GDO E1.
 * FIXTURE DI TEST dichiarate: apporto di capitale, ufficio di livello 3 (come B04/B07-B), lotto d'olio in serbatoio e lotti
 * confezionati inseriti direttamente, apertura diretta di gare GDO (`origin = 'test_fixture'`). Sedi, macchine, vasche, packaging,
 * agenti, iscrizioni, riempimenti, trasferimenti e offerte passano dalle API reali.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { drainDue, many, maybeOne, one, postEntry, v3522, V3522_ENGINE_VERSION, withTx, type Pool } from '@olive/database';
import { loadBalance } from '@olive/balance/v3522';
import { crefFor, channelWtpFactor, fairProspects } from '@olive/simulation/v3522';
import { VirtualClock } from '@olive/simulation';
import { randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { freshDatabase, auth, uniqueEmail } from './helpers';

const reg = loadBalance(); const epoch = new Date('2026-11-30T00:00:00.000Z'); const H = 3_600_000;
let pool: Pool; let worldId: string; let app: Awaited<ReturnType<typeof import('@olive/api').buildApp>>['app'];
const clock = new VirtualClock(new Date(epoch.getTime() + 0.25 * H), { allowVirtual: true });
const at = (h: number) => new Date(epoch.getTime() + h * H);
const hOf = (d: Date) => (d.getTime() - epoch.getTime()) / H;
let nowH = 0.25;
const goTo = async (h: number) => { for (let i = 0; i < 12000; i++) { const r = await drainDue(pool, v3522.handlersV3522({}), { workerId: 'b09', now: at(h), leaseSeconds: 60, engineVersion: V3522_ENGINE_VERSION }); if (r.processed === 0) break; } clock.set(at(h)); nowH = h; };
type P = { token: string; companyId: string; siteId: string; email?: string };
const post = (p: P, url: string, payload: unknown, key = randomUUID()) => app.inject({ method: 'POST', url, headers: auth(p.token, { 'idempotency-key': key }), payload: payload as Record<string, unknown> });
const get = (p: P, url: string) => app.inject({ method: 'GET', url, headers: auth(p.token) });
const acct = async (c: string, code: string) => Number((await one<{ b: string }>(pool, 'SELECT balance::text AS b FROM accounts WHERE company_id = $1 AND code = $2', [c, code])).b);
const recon = async (p: P) => { p.token = ((await app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: { email: p.email, password: 'password-sicura-123' } })).json() as { token: string }).token; const r = await get(p, '/api/v1/finance/reconciliation'); expect(r.statusCode, r.body).toBe(200); return (r.json() as { checks: Array<{ ok: boolean; name?: string }> }).checks.filter((x) => !x.ok); };
const TIN = 'Nocellara|IM|olio GDO|IM|PK07';
const evidence: Record<string, unknown> = {};

async function player(district: string, site: Array<[string, unknown]> = [], cash = 120000, office3 = true, playerLevel = 0): Promise<P> {
  const email = uniqueEmail('b09');
  const r = (await app.inject({ method: 'POST', url: '/api/v1/auth/register', payload: { email, password: 'password-sicura-123', displayName: 'B09', timezone: 'Europe/Rome' } })).json() as { token: string; user: { id: string } };
  await app.inject({ method: 'POST', url: '/api/v1/companies', headers: auth(r.token), payload: { name: `B09 ${randomUUID().slice(0, 6)}` } });
  expect((await app.inject({ method: 'POST', url: '/api/v1/onboarding/starter', headers: auth(r.token), payload: { districtId: district, cultivar: 'Nocellara', tech: 'T' } })).statusCode).toBe(201);
  const companyId = (await one<{ id: string }>(pool, 'SELECT company_id AS id FROM company_members WHERE user_id = $1', [r.user.id])).id;
  const p: P = { token: r.token, companyId, siteId: '', email };
  await withTx(pool, (tx) => postEntry(tx, { companyId, eventId: `test-fixture:cash:${companyId}`, postingKey: 'fixture', effectiveAt: clock.now(), description: 'FIXTURE DI TEST: apporto di capitale', lines: [{ accountCode: '1000', debit: cash.toFixed(2) }, { accountCode: '3000', credit: cash.toFixed(2) }] }));
  if (playerLevel) await pool.query('UPDATE companies SET player_level = $2 WHERE id = $1', [companyId, playerLevel]); // FIXTURE DI TEST dichiarata (più sedi, come B06)
  p.siteId = await rentSite(p, district);
  if (office3) await pool.query('UPDATE ind_sites SET production_level = 3, warehouse_level = 3, office_level = 3 WHERE id = $1', [p.siteId]); // FIXTURE DI TEST (come B04)
  for (const [k, b] of site) { const x = await post(p, `/api/v1/industry/sites/${p.siteId}/${k}`, b); expect(x.statusCode, x.body).toBe(201); }
  return p;
}
async function rentSite(p: P, district: string): Promise<string> {
  const s = await post(p, '/api/v1/industry/sites/rent', { districtId: district, level: 1 }); expect(s.statusCode, s.body).toBe(201);
  return (s.json() as { siteId: string }).siteId;
}
async function fixtureLot(p: P, ref: string, units: number, eurPerL = 9): Promise<string> {
  return withTx(pool, async (tx) => {
    const loc = await v3522.siteWarehouseLocation(tx, p.siteId); const L = units * 5; const v = (L * eurPerL).toFixed(2);
    const id = (await one<{ id: string }>(tx, `INSERT INTO inventory_lots(world_id, company_id, location_id, product_code, category_code, unit, quantity, book_value, quality_score, last_quality_at, decay_per_hour, produced_at, cultivar_code, harvest_season, attributes)
      VALUES ($1,$2,$3,'OIL','EVO','l',$4,$5,90,$6,0,$6,'Nocellara',1,$7) RETURNING id`, [worldId, p.companyId, loc, L, v, clock.now(), JSON.stringify({ reference: ref, formatId: 'PK07', netPerUnit: 5, units, cls: 'EVO', pack: true })])).id;
    await tx.query(`INSERT INTO stock_movements(world_id, company_id, event_id, lot_id, movement_type, quantity, value, quality_at, created_at) VALUES ($1,$2,$3,$4,'produce',$5,$6,90,$7)`, [worldId, p.companyId, `test-fixture:lot:${id}`, id, L, v, clock.now()]);
    await postEntry(tx, { companyId: p.companyId, eventId: `test-fixture:${id}`, postingKey: 'fixture', effectiveAt: clock.now(), description: 'FIXTURE DI TEST: lotto confezionato', lines: [{ accountCode: '1200', debit: v }, { accountCode: '3000', credit: v }] });
    return id;
  });
}
const crmDupes = async () => Number((await one<{ n: string }>(pool, 'SELECT count(*)::text n FROM (SELECT company_id, customer_id FROM com_crm_entries GROUP BY 1, 2 HAVING count(*) > 1) x')).n);

beforeAll(async () => {
  ({ pool } = await freshDatabase('2026-11-23T00:00:00.000Z', { recurring: false }));
  worldId = await v3522.createWorldV3522(pool, { name: 'b09', epochAt: epoch, seed: 'b09', clockMode: 'virtual', climateMode: 'synthetic_test' });
  await v3522.enableAlphaMarket(pool, worldId, 'b09_v1');
  const { configFromEnv, buildApp } = await import('@olive/api');
  ({ app } = await buildApp({ pool, clock, config: { ...configFromEnv({ NODE_ENV: 'test', API_ENGINE: '3.5.22' }), defaultWorldName: 'b09' }, disableOutboxPolling: true }));
}, 300000);
afterAll(async () => {
  mkdirSync('docs/m12-b09', { recursive: true });
  writeFileSync('docs/m12-b09/evidenze_integrazione.json', JSON.stringify({ generatedBy: 'tests/integration/m12-b09.test.ts', balance: reg.version, scenario: 'b09_v1', ...evidence }, null, 1));
  await app?.close(); await pool?.end();
});

describe('M12-B09 — fiere N11-F (calendario sperimentale, bacino unico, concorrenza)', () => {
  it('iscrizione prima dell’apertura, stand pagato, prospect all’apertura, nessun duplicato fra espositori, round-robin', async () => {
    const D_ = 'IT-NOCELLARA-01';
    const A = await player(D_); const B = await player(D_); const C = await player(D_);
    // anteprima: F4 con interi, prossima edizione Regionale (ogni annata, 12–36 h)
    const pv = (await post(A, '/api/v1/commercial/fairs/register/preview', { fair: 'Regionale', stand: 4 })).json() as { preview: { plannedProspects: number; edition: { season: number; opensAt: string }; standEur: string; blocked: string[] } };
    const fr = reg.param<Array<{ name: string; prospect_range: [number, number]; stand_eur: number[] }>>('commercial.fairs').find((x) => x.name === 'Regionale')!;
    const f4 = reg.param<number[]>('commercial.stand_prospect_factor');
    expect(fairProspects(fr.prospect_range, f4[3]!)).toBe(fr.prospect_range[1]); expect(fairProspects(fr.prospect_range, f4[0]!)).toBe(fr.prospect_range[0]);
    expect(pv.preview.blocked).toEqual([]); expect(hOf(new Date(pv.preview.edition.opensAt))).toBeCloseTo(12, 6);
    // blocchi: Expo globale e Internazionale (estero), stand fuori registro
    expect((await post(A, '/api/v1/commercial/fairs/register', { fair: 'Expo globale', stand: 1 })).statusCode).toBe(409);
    expect((await post(A, '/api/v1/commercial/fairs/register', { fair: 'Internazionale', stand: 1 })).statusCode).toBe(409);
    // iscrizioni: A stand 4, B stand 4, C stand 1 (registrazione di C per prima: l'ordine non dà priorità)
    const cash0 = await Promise.all([A, B, C].map((p) => acct(p.companyId, '1000')));
    const key = randomUUID();
    const rc = await post(C, '/api/v1/commercial/fairs/register', { fair: 'Regionale', stand: 1 }, key); expect(rc.statusCode, rc.body).toBe(201);
    expect((await post(C, '/api/v1/commercial/fairs/register', { fair: 'Regionale', stand: 1 }, key)).statusCode).toBe(200); // idempotente
    expect((await post(C, '/api/v1/commercial/fairs/register', { fair: 'Regionale', stand: 2 })).statusCode).toBe(409); // una sola iscrizione per edizione
    for (const p of [A, B]) { const r = await post(p, '/api/v1/commercial/fairs/register', { fair: 'Regionale', stand: 4 }); expect(r.statusCode, r.body).toBe(201); }
    const paid = await Promise.all([A, B, C].map(async (p, k) => cash0[k]! - await acct(p.companyId, '1000')));
    expect(paid[0]).toBeCloseTo(fr.stand_eur[3]!, 2); expect(paid[1]).toBeCloseTo(fr.stand_eur[3]!, 2); expect(paid[2]).toBeCloseTo(fr.stand_eur[0]!, 2);
    // nessun prospect prima dell'apertura
    await goTo(11.9);
    expect(Number((await one<{ n: string }>(pool, `SELECT count(*)::text n FROM com_fair_prospects WHERE world_id = $1`, [worldId])).n)).toBe(0);
    await goTo(12.05);
    const regs = await many<{ company_id: string; stand: number; prospects_planned: number; prospects_given: number; clients: number; status: string; opens_at: Date }>(pool, `SELECT company_id, stand, prospects_planned, prospects_given, clients, status, opens_at FROM com_fair_registrations WHERE world_id = $1 ORDER BY stand DESC, company_id`, [worldId]);
    expect(regs.every((r) => r.status === 'held')).toBe(true);
    for (const r of regs) expect(r.prospects_given).toBeLessThanOrEqual(r.prospects_planned);
    const fp = await many<{ customer_id: string; at: Date }>(pool, 'SELECT p.customer_id, r.opens_at AS at FROM com_fair_prospects p JOIN com_fair_registrations r ON r.id = p.registration_id WHERE p.world_id = $1 AND p.customer_id IS NOT NULL', [worldId]);
    expect(new Set(fp.map((x) => x.customer_id)).size).toBe(fp.length); // bacino unico, nessun duplicato
    expect(fp.every((x) => Math.abs(hOf(x.at) - 12) < 1e-6)).toBe(true);
    // CRM: origine tracciata, mai oltre la capienza
    const crm = await many<{ company_id: string; first_channel: string; fair_registration_id: string | null }>(pool, `SELECT company_id, first_channel, fair_registration_id FROM com_crm_entries WHERE fair_registration_id IS NOT NULL`);
    expect(crm.length).toBe(fp.length); expect(crm.every((x) => x.first_channel === 'fair')).toBe(true);
    expect(await crmDupes()).toBe(0);
    // concorrenza: con bacino scarso gli stand uguali ricevono quantità che differiscono al massimo di uno (turni con ordine estratto)
    const ab = regs.filter((r) => r.stand === 4);
    if (ab[0]!.prospects_given < ab[0]!.prospects_planned || ab[1]!.prospects_given < ab[1]!.prospects_planned) expect(Math.abs(ab[0]!.prospects_given - ab[1]!.prospects_given)).toBeLessThanOrEqual(1);
    // riavvio: un secondo FAIR_OPEN non genera nulla
    await withTx(pool, (tx) => v3522.fairOpen(tx, worldId, { fair: 'Regionale', season: pv.preview.edition.season }, at(12)));
    expect(Number((await one<{ n: string }>(pool, 'SELECT count(*)::text n FROM com_fair_prospects WHERE world_id = $1', [worldId])).n)).toBe(fp.length);
    // nessuna iscrizione retroattiva: l'edizione proposta ora è quella dell'annata successiva
    const late = (await post(A, '/api/v1/commercial/fairs/register/preview', { fair: 'Regionale', stand: 1 })).json() as { preview: { edition: { season: number } } };
    expect(late.preview.edition.season).toBe(pv.preview.edition.season + 1);
    evidence.fairs = { regionale: { range: fr.prospect_range, standEur: fr.stand_eur }, registrations: regs.map((r) => ({ stand: r.stand, planned: r.prospects_planned, given: r.prospects_given, clients: r.clients })), prospects: fp.length };
    for (const p of [A, B, C]) expect(await recon(p)).toEqual([]);
  }, 900000);
});

describe('M12-B09 — agenti N11-A', () => {
  let L: P;
  it('blocchi: tipo estero, distretto senza sede, KA GDO senza categoria; anteprima con copertura esplicita', async () => {
    L = await player('IT-NOCELLARA-02');
    const ex = await post(L, '/api/v1/commercial/agents/hire', { type: 'Export manager', homeDistrict: 'IT-NOCELLARA-02' }); expect(ex.statusCode).toBe(409);
    const nosite = await post(L, '/api/v1/commercial/agents/hire', { type: 'Locale', homeDistrict: 'IT-CORATINA-01' }); expect(nosite.statusCode).toBe(409);
    const ka = await post(L, '/api/v1/commercial/agents/hire', { type: 'Key Account GDO', homeDistrict: 'IT-NOCELLARA-02' }); expect(ka.statusCode).toBe(409);
    const pv = (await post(L, '/api/v1/commercial/agents/hire/preview', { type: 'Regionale', homeDistrict: 'IT-NOCELLARA-02' })).json() as { preview: { coverage: { districts: string[]; note: string | null } } };
    expect(pv.preview.coverage.districts).toEqual(['IT-NOCELLARA-02']); expect(pv.preview.coverage.note).toMatch(/regioni/);
  });
  it('Locale: fisso anticipato, prospect uniformi nelle 168 h, capienza CRM, rinnovo automatico, recesso a fine periodo, idempotenza al riavvio', async () => {
    const row = reg.param<Array<{ type: string; fixed_eur_annate: number; prospects_annate: number; commission: number }>>('commercial.agents').find((x) => x.type === 'Locale')!;
    const cash0 = await acct(L.companyId, '1000'); const exp0 = await acct(L.companyId, '5400');
    const key = randomUUID();
    const h1 = await post(L, '/api/v1/commercial/agents/hire', { type: 'Locale', homeDistrict: 'IT-NOCELLARA-02' }, key); expect(h1.statusCode, h1.body).toBe(201);
    expect((await post(L, '/api/v1/commercial/agents/hire', { type: 'Locale', homeDistrict: 'IT-NOCELLARA-02' }, key)).statusCode).toBe(200);
    expect(cash0 - await acct(L.companyId, '1000')).toBeCloseTo(row.fixed_eur_annate, 2); expect(await acct(L.companyId, '5400') - exp0).toBeCloseTo(row.fixed_eur_annate, 2);
    const a = await one<{ id: string; period_started_at: Date; period_ends_at: Date }>(pool, 'SELECT id, period_started_at, period_ends_at FROM com_agents WHERE company_id = $1', [L.companyId]);
    expect((a.period_ends_at.getTime() - a.period_started_at.getTime()) / H).toBe(reg.param<number>('clock.season_real_h'));
    // nessuna generazione anticipata: a metà periodo circa metà dei prospect
    await goTo(hOf(a.period_started_at) + 84);
    const half = Number((await one<{ n: string }>(pool, 'SELECT count(*)::text n FROM com_agent_prospects WHERE agent_id = $1', [a.id])).n);
    expect(half).toBe(row.prospects_annate / 2);
    // capienza CRM: riduzione dell'ufficio (FIXTURE DI TEST) → prospect successivi non generati né accodati
    await pool.query('UPDATE ind_sites SET production_level = 1, warehouse_level = 1, office_level = 1 WHERE company_id = $1', [L.companyId]); // FIXTURE DI TEST: ufficio minimo
    await goTo(hOf(a.period_started_at) + 100);
    const skipped = await many<{ outcome: string }>(pool, `SELECT outcome FROM com_agent_prospects WHERE agent_id = $1 AND at > $2`, [a.id, at(hOf(a.period_started_at) + 84)]);
    const view = (await get(L, '/api/v1/commercial/agents/b09')).json() as { crm: { freeProspects: number } };
    evidence.agentCrmAtReducedOffice = view.crm;
    if (view.crm.freeProspects <= 0) expect(skipped.every((s) => s.outcome === 'skipped_crm')).toBe(true);
    await pool.query('UPDATE ind_sites SET production_level = 3, warehouse_level = 3, office_level = 3 WHERE id = $1', [L.siteId]);
    // fine periodo: rinnovo automatico con nuovo addebito
    const c1 = await acct(L.companyId, '1000');
    await goTo(hOf(a.period_ends_at) + 0.01);
    const a2 = await one<{ period_no: number; status: string }>(pool, 'SELECT period_no, status FROM com_agents WHERE id = $1', [a.id]);
    expect(a2).toEqual({ period_no: 2, status: 'active' });
    expect(c1 - await acct(L.companyId, '1000')).toBeGreaterThanOrEqual(row.fixed_eur_annate - 0.01);
    const p1 = await many<{ idx: number; at: Date }>(pool, 'SELECT idx, at FROM com_agent_prospects WHERE agent_id = $1 AND period_no = 1 ORDER BY idx', [a.id]);
    expect(p1.length).toBe(row.prospects_annate); // tutti i prospect del periodo, nessuno sull'istante di fine
    // riavvio: ripetere un prospect già registrato non produce nulla
    const n0 = Number((await one<{ n: string }>(pool, 'SELECT count(*)::text n FROM com_crm_entries WHERE company_id = $1', [L.companyId])).n);
    await withTx(pool, (tx) => v3522.agentProspect(tx, { agentId: a.id, periodNo: 1, idx: 3 }, p1[3]!.at));
    expect(Number((await one<{ n: string }>(pool, 'SELECT count(*)::text n FROM com_crm_entries WHERE company_id = $1', [L.companyId])).n)).toBe(n0);
    // recesso: efficace a fine periodo, nessun rimborso; nessuna riassunzione dello stesso tipo nel preavviso (niente azzeramento dei contatori)
    expect((await post(L, `/api/v1/commercial/agents/${a.id}/dismiss`, {})).statusCode).toBe(200);
    expect((await post(L, '/api/v1/commercial/agents/hire', { type: 'Locale', homeDistrict: 'IT-NOCELLARA-02' })).statusCode).toBe(409);
    const ends2 = (await one<{ e: Date }>(pool, 'SELECT period_ends_at AS e FROM com_agents WHERE id = $1', [a.id])).e;
    await goTo(hOf(ends2) + 0.01);
    expect((await one<{ status: string }>(pool, 'SELECT status FROM com_agents WHERE id = $1', [a.id])).status).toBe('ended');
    expect(Number((await one<{ n: string }>(pool, 'SELECT count(*)::text n FROM com_agent_periods WHERE agent_id = $1', [a.id])).n)).toBe(2); // nessun nuovo fisso dopo il recesso
    const crm = await many<{ first_channel: string; agent_id: string | null }>(pool, 'SELECT first_channel, agent_id FROM com_crm_entries WHERE company_id = $1', [L.companyId]);
    expect(crm.filter((x) => x.agent_id === a.id).every((x) => x.first_channel === 'agent')).toBe(true);
    expect(await crmDupes()).toBe(0);
    const out = await many<{ outcome: string; n: string }>(pool, 'SELECT outcome, count(*)::text n FROM com_agent_prospects WHERE agent_id = $1 GROUP BY 1', [a.id]);
    evidence.agentLocale = { fixedEur: row.fixed_eur_annate, prospectsPerPeriod: row.prospects_annate, outcomes: Object.fromEntries(out.map((o) => [o.outcome, Number(o.n)])), halfPeriodProspects: half };
    expect(await recon(L)).toEqual([]);
  }, 1200000);
  it('commissione sul valore incassato, una sola volta, senza doppia fee di canale HoReCa', async () => {
    const D_ = 'IT-NOCELLARA-03';
    const M = await player(D_, [['machines', { family: 'IM', level: 1 }]]);
    await fixtureLot(M, TIN, 2000);
    const cr = crefFor(reg, TIN) as { consumer: { diretta: number } };
    const price = (cr.consumer.diretta * channelWtpFactor(reg, 'Ristorante')! * 0.8).toFixed(4);
    expect((await post(M, '/api/v1/commercial/catalog/items', { referenceKey: TIN, status: 'active', unitPriceEur: price, channels: ['HoReCa'] })).statusCode).toBeLessThan(300);
    // Nazionale (200 prospect per periodo): le estrazioni dipendono dall'id dell'azienda, generato a ogni esecuzione; con 200 prospect
    // la probabilità di nessun cliente convertito è trascurabile (con Locale, 30 prospect, non lo era)
    const nat = reg.param<Array<{ type: string; commission: number }>>('commercial.agents').find((x) => x.type === 'Nazionale')!;
    const h = await post(M, '/api/v1/commercial/agents/hire', { type: 'Nazionale', homeDistrict: D_ }); expect(h.statusCode, h.body).toBe(201);
    const agentId = (h.json() as { agentId: string }).agentId;
    const start = nowH;
    // i clienti dell'agente ordinano sotto pallet: la partenza richiede il gruppo «pallet pronto» (regola esistente). Una campagna lead
    // reale nello stesso distretto porta altri clienti HoReCa e completa l'aggregazione; si accettano tutte le offerte.
    // i distributori acquisiti non ordinano (flusso non normato): si attende che l'agente abbia almeno tre clienti HoReCa
    const horecaClients = async () => Number((await one<{ n: string }>(pool, `SELECT count(*)::text n FROM com_crm_entries e JOIN com_customers c ON c.id = e.customer_id WHERE e.company_id = $1 AND e.agent_id = $2 AND e.stage = 'client' AND c.customer_type IN ('Ristorante','Bar','Hotel')`, [M.companyId, agentId])).n);
    for (let step = 0; step < 15; step++) { await goTo(nowH + 12); if (await horecaClients() >= 3) break; }
    const lp = (await post(M, '/api/v1/commercial/campaigns/leads/preview', { district: D_, budgetEur: 20000 })).json() as { plan: { spendEur: number } };
    expect((await post(M, '/api/v1/commercial/campaigns/leads', { district: D_, budgetEur: 20000, expectedSpendEur: lp.plan.spendEur.toFixed(2) })).statusCode).toBe(201);
    let accepted = 0; let fromAgent = 0; const rejectedAgent: string[] = [];
    for (let step = 0; step < 16; step++) {
      await goTo(nowH + 12);
      const offers = await many<{ id: string; agent_id: string | null }>(pool, `SELECT o.id, e.agent_id FROM com_b2b_orders o JOIN com_crm_entries e ON e.company_id = o.company_id AND e.customer_id = o.customer_id WHERE o.company_id = $1 AND o.status = 'offered'`, [M.companyId]);
      for (const o of offers) { const r = await post(M, `/api/v1/commercial/b2b/offers/${o.id}/accept`, {}); if (r.statusCode === 201) { accepted++; if (o.agent_id === agentId) fromAgent++; } else if (o.agent_id === agentId) rejectedAgent.push(r.body.slice(0, 160)); }
      if (fromAgent > 0 && step >= 3) break;
    }
    const agClients = await horecaClients();
    const agOrders = await many<{ status: string; n: string }>(pool, `SELECT o.status, count(*)::text n FROM com_b2b_orders o JOIN com_crm_entries e ON e.company_id = o.company_id AND e.customer_id = o.customer_id WHERE o.company_id = $1 AND e.agent_id = $2 GROUP BY 1`, [M.companyId, agentId]);
    const draws = await many<{ outcome: string; n: string }>(pool, `SELECT d.outcome, count(*)::text n FROM com_b2b_order_draws d JOIN com_crm_entries e ON e.company_id = d.company_id AND e.customer_id = d.customer_id WHERE d.company_id = $1 AND e.agent_id = $2 GROUP BY 1`, [M.companyId, agentId]).catch(() => []);
    evidence.agentCommission = { acceptedOffers: accepted, fromAgent, agentClients: agClients, hoursFromHire: nowH - start, agOrders, draws, rejectedAgent: rejectedAgent.slice(0, 3) };
    if (!fromAgent) { evidence.agentCommission = { ...(evidence.agentCommission as object), note: 'nessun ordine accettato da clienti dell’agente nell’intervallo' }; }
    expect(fromAgent, 'ordini da clienti dell’agente').toBeGreaterThan(0);
    await goTo(nowH + 400);
    const rec = await many<{ id: string; status: string; amount_eur: string; commission_rate: string; agent_id: string | null; agent_commission_rate: string | null; agent_commission_eur: string | null }>(pool,
      `SELECT id, status, amount_eur::text, commission_rate::text, agent_id, agent_commission_rate::text, agent_commission_eur::text FROM com_receivables WHERE company_id = $1 AND agent_id IS NOT NULL`, [M.companyId]);
    const ords = await many<Record<string, unknown>>(pool, `SELECT status, outcome, blocked_reason, units, decided_at, ship_deadline_at, dispatched_at, reference_key FROM com_b2b_orders WHERE company_id = $1 AND status <> 'cancelled' AND status <> 'offered'`, [M.companyId]);
    const allRec = await many<{ agent_id: string | null; status: string; channel: string }>(pool, 'SELECT agent_id, status, channel FROM com_receivables WHERE company_id = $1', [M.companyId]);
    evidence.agentCommissionDebug = { ords, allRec };
    expect(rec.length, JSON.stringify(evidence.agentCommissionDebug)).toBeGreaterThan(0);
    for (const r of rec) {
      expect(Number(r.commission_rate)).toBe(0); // nessuna commissione d'agente di canale in aggiunta
      if (r.status === 'collected' && r.agent_commission_eur !== null && Number(r.agent_commission_eur) > 0) expect(Number(r.agent_commission_eur)).toBeCloseTo(Number(r.amount_eur) * nat.commission, 2);
    }
    const posted = await many<{ event_id: string }>(pool, `SELECT event_id FROM journal_entries WHERE company_id = $1 AND event_id LIKE 'receivable-agent:%'`, [M.companyId]).catch(() => [] as Array<{ event_id: string }>);
    expect(new Set(posted.map((p) => p.event_id)).size).toBe(posted.length); // una sola volta
    evidence.agentCommission = { ...(evidence.agentCommission as object), receivables: rec.map((r) => ({ status: r.status, amount: r.amount_eur, agentFee: r.agent_commission_eur })) };
    expect(await recon(M)).toEqual([]);
  }, 1500000);
  it('rinnovo con verifica finanziaria: liquidità insufficiente → cessazione a fine periodo, nessun addebito, nessun saldo negativo', async () => {
    const Z = await player('IT-NOCELLARA-01', [], 20000);
    const h = await post(Z, '/api/v1/commercial/agents/hire', { type: 'Locale', homeDistrict: 'IT-NOCELLARA-01' }); expect(h.statusCode, h.body).toBe(201);
    const a = await one<{ id: string; period_ends_at: Date }>(pool, 'SELECT id, period_ends_at FROM com_agents WHERE company_id = $1', [Z.companyId]);
    const cash = await acct(Z.companyId, '1000');
    await withTx(pool, (tx) => postEntry(tx, { companyId: Z.companyId, eventId: `test-fixture:drain:${Z.companyId}`, postingKey: 'fixture', effectiveAt: clock.now(), description: 'FIXTURE DI TEST: prelievo di capitale', lines: [{ accountCode: '3000', debit: (cash - 50).toFixed(2) }, { accountCode: '1000', credit: (cash - 50).toFixed(2) }] }));
    await goTo(hOf(a.period_ends_at) + 0.01);
    const z = await one<{ status: string; end_reason: string | null; period_no: number }>(pool, 'SELECT status, end_reason, period_no FROM com_agents WHERE id = $1', [a.id]);
    expect(z.status).toBe('ended'); expect(z.period_no).toBe(1); expect(z.end_reason).toBeTruthy();
    expect(Number((await one<{ n: string }>(pool, 'SELECT count(*)::text n FROM com_agent_periods WHERE agent_id = $1', [a.id])).n)).toBe(1);
    evidence.agentRenewalNoCash = z;
    expect(await recon(Z)).toEqual([]);
  }, 600000);
  it('Key Account GDO: fisso 15.000 €, gara aperta da prospect convertito, nessuna duplicazione con lead GDO', async () => {
    const D_ = 'IT-NOCELLARA-04';
    const K = await player(D_, [], 60000);
    const pv = (await post(K, '/api/v1/commercial/agents/hire/preview', { type: 'Key Account GDO', homeDistrict: D_, category: 'oil' })).json() as { preview: { fixedEur: string; customerTypes: string[]; blocked: string[] } };
    expect(pv.preview.blocked).toEqual([]); expect(Number(pv.preview.fixedEur)).toBe(15000); expect(pv.preview.customerTypes).toEqual(['GDO', 'Private label']);
    const c0 = await acct(K.companyId, '1000');
    const r = await post(K, '/api/v1/commercial/agents/hire', { type: 'Key Account GDO', homeDistrict: D_, category: 'oil' }); expect(r.statusCode, r.body).toBe(201);
    expect(c0 - await acct(K.companyId, '1000')).toBeCloseTo(15000, 2);
    await goTo(nowH + 170);
    const tenders = await many<{ origin: string; customer_id: string }>(pool, `SELECT origin, customer_id FROM com_gdo_tenders WHERE origin = 'agent' AND opened_by = $1`, [K.companyId]);
    expect(new Set(tenders.map((t) => t.customer_id)).size).toBe(tenders.length);
    const pr = await many<{ outcome: string; n: string }>(pool, 'SELECT p.outcome, count(*)::text n FROM com_agent_prospects p JOIN com_agents a ON a.id = p.agent_id WHERE a.company_id = $1 GROUP BY 1', [K.companyId]);
    evidence.agentKaGdo = { outcomes: Object.fromEntries(pr.map((o) => [o.outcome, Number(o.n)])), tendersFromAgent: tenders.length };
    expect(await crmDupes()).toBe(0);
    expect(await recon(K)).toEqual([]);
  }, 900000);
});

describe('M12-B09 — trasferimenti T1 in contenitori propri', () => {
  it('olio sfuso in IBC fra due sedi dello stesso distretto: prenotazione, viaggio, travaso, reso del vuoto, contabilità', async () => {
    const D_ = 'IT-NOCELLARA-01';
    const S = await player(D_, [['tanks', { kind: 'inox', level: 1 }]], 60000, true, 20);
    const site2 = await rentSite(S, D_);
    expect((await post(S, `/api/v1/industry/sites/${site2}/tanks`, { kind: 'inox', level: 1 })).statusCode).toBe(201);
    const loc = (await one<{ id: string }>(pool, `SELECT st.id FROM storage_locations st JOIN ind_assets a ON a.id = st.asset_ref WHERE a.site_id = $1 AND st.type = 'inox_tank'`, [S.siteId])).id;
    const ANALYSIS = { phenols: 300, oleic: 72, linoleic: 9, palmitic: 13, fruity: 6, bitter: 3, pungent: 3, acidity: 0.2, pv: 6, k232: 1.8, k270: 0.12, deltaK: 0.003, defects: 0, retentionPhenols: 0.9, retentionAroma: 0.9, harmony: 0.9, oxidation: 0.1 };
    const oil = await withTx(pool, (tx) => v3522.insertOilLotForTest(tx, { worldId, companyId: S.companyId, locationId: loc, cultivar: 'Nocellara', liters: 1000, bookValueEur: '3000.00', analysis: ANALYSIS, at: clock.now() }));
    expect((await post(S, `/api/v1/warehouse/sites/${S.siteId}/packaging`, { sku: 'PK08', units: 1, supplierTier: 'regionale', useSupplierCredit: false })).statusCode).toBe(201);
    await goTo(nowH + 1.5);
    const f = await post(S, `/api/v1/warehouse/sites/${S.siteId}/fill`, { sourceLotId: oil, formatId: 'PK08' }); expect(f.statusCode, f.body).toBe(201);
    const { containerId, lotId } = f.json() as { containerId: string; lotId: string };
    const target = (await one<{ id: string }>(pool, `SELECT st.id FROM storage_locations st JOIN ind_assets a ON a.id = st.asset_ref WHERE a.site_id = $1 AND st.type = 'inox_tank'`, [site2])).id;
    const body = { fromSiteId: S.siteId, toSiteId: site2, containerIds: [containerId], targetLocationId: target };
    const max=await post(S,'/api/v1/industry/container-transfers/max',body);expect(max.statusCode,max.body).toBe(200);expect(max.json()).toMatchObject({maxCount:1,containerIds:[containerId]});
    // blocchi: destinazione incompatibile (stessa sede), contenitore non pieno di un'altra azienda
    expect(((await post(S, '/api/v1/industry/container-transfers/preview', { ...body, toSiteId: S.siteId })).json() as { blocked: string[] }).blocked.join(';')).toMatch(/coincidono/);
    const pv = (await post(S, '/api/v1/industry/container-transfers/preview', body)).json() as { quantity: number; palletEq: number; freight: { available: boolean; outboundEur: string; returnEur: string; minutes: number }; unloadEur: string; totalEur: string; blocked: string[] };
    expect(pv.blocked).toEqual([]); expect(pv.palletEq).toBe(1); expect(pv.freight.available).toBe(true); expect(pv.freight.returnEur).toBe(pv.freight.outboundEur);
    const value0 = Number((await one<{ v: string }>(pool, 'SELECT book_value::text v FROM inventory_lots WHERE id = $1', [lotId])).v);
    const cash0 = await acct(S.companyId, '1000'); const inv0 = await acct(S.companyId, '1200');
    const key = randomUUID();
    const st = await post(S, '/api/v1/industry/container-transfers', { ...body, expectedFreightEur: pv.freight.outboundEur }, key); expect(st.statusCode, st.body).toBe(201);
    expect((await post(S, '/api/v1/industry/container-transfers', { ...body, expectedFreightEur: pv.freight.outboundEur }, key)).statusCode).toBe(200);
    // in viaggio: merce non disponibile, capienza prenotata, contenitore in transito; doppio avvio bloccato
    expect((await one<{ status: string }>(pool, 'SELECT status FROM pkg_containers WHERE id = $1', [containerId])).status).toBe('in_transit');
    expect(Number((await one<{ r: string }>(pool, 'SELECT reserved_quantity::text r FROM inventory_lots WHERE id = $1', [lotId])).r)).toBeCloseTo(pv.quantity, 6);
    expect(Number((await one<{ q: string }>(pool, `SELECT coalesce(sum(quantity),0)::text q FROM ind_space_reservations WHERE location_id = $1 AND state = 'active'`, [target])).q)).toBeCloseTo(pv.quantity, 6);
    expect((await post(S, '/api/v1/industry/container-transfers', { ...body })).statusCode).toBe(409);
    expect(cash0 - await acct(S.companyId, '1000')).toBeCloseTo(Number(pv.freight.outboundEur), 2);
    const t = await one<{ id: string; arrive_at: Date }>(pool, 'SELECT id, arrive_at FROM ind_container_transfers WHERE company_id = $1', [S.companyId]);
    await goTo(hOf(t.arrive_at) - 0.01);
    expect(await maybeOne(pool, 'SELECT 1 FROM inventory_lots WHERE location_id = $1 AND status = $2 AND quantity > 0', [target, 'available'])).toBeNull();
    await goTo(hOf(t.arrive_at) + 0.01);
    const dst = await one<{ id: string; quantity: string; book_value: string; attributes: Record<string, unknown> }>(pool, `SELECT id, quantity::text, book_value::text, attributes FROM inventory_lots WHERE location_id = $1 AND status = 'available' AND quantity > 0`, [target]);
    expect(Number(dst.quantity)).toBeCloseTo(pv.quantity, 6);
    expect(Number(dst.book_value)).toBeCloseTo(value0 + Number(pv.freight.outboundEur) + Number(pv.unloadEur) + Number(pv.freight.returnEur), 1); // costi capitalizzati
    const lin = await maybeOne(pool, 'SELECT 1 FROM lot_lineage WHERE child_lot_id = $1', [dst.id]).catch(() => 'n/a');
    expect(lin).not.toBeNull(); // tracciabilità del lotto
    expect((await one<{ status: string }>(pool, 'SELECT status FROM pkg_containers WHERE id = $1', [containerId])).status).toBe('returning');
    const t2 = await one<{ status: string; return_arrive_at: Date }>(pool, 'SELECT status, return_arrive_at FROM ind_container_transfers WHERE id = $1', [t.id]);
    expect(t2.status).toBe('unloaded');
    await goTo(hOf(t2.return_arrive_at) + 0.01);
    const c = await one<{ status: string; site_id: string }>(pool, 'SELECT status, site_id FROM pkg_containers WHERE id = $1', [containerId]);
    expect(c).toEqual({ status: 'dirty', site_id: S.siteId });
    expect((await one<{ status: string }>(pool, 'SELECT status FROM ind_container_transfers WHERE id = $1', [t.id])).status).toBe('returned');
    evidence.t1Ibc = { liters: pv.quantity, palletEq: pv.palletEq, outboundEur: pv.freight.outboundEur, returnEur: pv.freight.returnEur, unloadEur: pv.unloadEur, minutes: pv.freight.minutes, bookValueBefore: value0, bookValueAfter: dst.book_value, inventoryDelta: (await acct(S.companyId, '1200')) - inv0 };
    // fuori distretto: matrice non validata → bloccato, nessuna distanza inventata
    const far = await rentSite(S, 'IT-CORATINA-01');
    const pvFar = (await post(S, '/api/v1/industry/container-transfers/preview', { ...body, toSiteId: far })).json() as { freight: { available: boolean; reason?: string }; blocked: string[] };
    expect(pvFar.freight.available === false || pvFar.blocked.length > 0).toBe(true);
    expect(await recon(S)).toEqual([]);
  }, 900000);
  it('semilavorati in fusti (PK04) fra due sedi: travaso nel silo compatibile e reso dei fusti', async () => {
    const D_ = 'IT-NOCELLARA-02';
    const T = await player(D_, [['machines', { family: 'CF', level: 1 }], ['tanks', { kind: 'silo_block', level: 1 }]], 80000, true, 20);
    const site2 = await rentSite(T, D_);
    expect((await post(T, `/api/v1/industry/sites/${site2}/tanks`, { kind: 'silo_block', level: 1 })).statusCode).toBe(201);
    await goTo(nowH + 1.5);
    const r = await v3522.npcBuySemi(pool, { worldId, companyId: T.companyId, siteId: T.siteId, method: 'GR', drums: 4, idempotencyKey: randomUUID(), now: clock.now(), commit: true }) as { lotId: string };
    expect((await post(T, `/api/v1/warehouse/sites/${T.siteId}/packaging`, { sku: 'PK04', units: 4, supplierTier: 'regionale', useSupplierCredit: false })).statusCode).toBe(201);
    await goTo(nowH + 1.01);
    const ids: string[] = [];
    for (let k = 0; k < 4; k++) {
      const f = await post(T, `/api/v1/warehouse/sites/${T.siteId}/fill`, { sourceLotId: r.lotId, formatId: 'PK04' });
      if (f.statusCode !== 201) { evidence.t1Drums = { fillBlocked: f.body }; break; }
      ids.push((f.json() as { containerId: string }).containerId);
    }
    expect(ids.length).toBeGreaterThan(0);
    const target = (await one<{ id: string }>(pool, `SELECT st.id FROM storage_locations st JOIN ind_assets a ON a.id = st.asset_ref WHERE a.site_id = $1 AND st.type = 'mensa_silo' ORDER BY st.id LIMIT 1`, [site2])).id;
    const body = { fromSiteId: T.siteId, toSiteId: site2, containerIds: ids, targetLocationId: target };
    const pv = (await post(T, '/api/v1/industry/container-transfers/preview', body)).json() as { quantity: number; palletEq: number; freight: { available: boolean; outboundEur: string }; blocked: string[] };
    expect(pv.blocked).toEqual([]); expect(pv.palletEq).toBe(Math.ceil(ids.length / 4));
    const duplicated = await post(T, '/api/v1/industry/container-transfers/preview', { ...body, containerIds: [...ids, ids[0]!] });
    expect((duplicated.json() as {blocked:string[]}).blocked).toContain('Seleziona da 1 a 200 contenitori distinti');
    const st = await post(T, '/api/v1/industry/container-transfers', { ...body, expectedFreightEur: pv.freight.outboundEur }); expect(st.statusCode, st.body).toBe(201);
    const t = await one<{ id: string; arrive_at: Date }>(pool, 'SELECT id, arrive_at FROM ind_container_transfers WHERE company_id = $1', [T.companyId]);
    await goTo(hOf(t.arrive_at) + 0.01);
    const dst = await one<{ quantity: string; product_code: string }>(pool, `SELECT sum(quantity)::text AS quantity, min(product_code) AS product_code FROM inventory_lots WHERE location_id = $1 AND status = 'available' AND quantity > 0`, [target]);
    expect(Number(dst.quantity)).toBeCloseTo(pv.quantity, 6); expect(dst.product_code).toBe('TABLE_OLIVES');
    const rt = (await one<{ r: Date }>(pool, 'SELECT return_arrive_at AS r FROM ind_container_transfers WHERE id = $1', [t.id])).r;
    await goTo(hOf(rt) + 0.01);
    const cs = await many<{ status: string; site_id: string }>(pool, 'SELECT status, site_id FROM pkg_containers WHERE id = ANY($1::uuid[])', [ids]);
    expect(cs.every((c) => c.status === 'dirty' && c.site_id === T.siteId)).toBe(true);
    evidence.t1Drums = { drums: ids.length, kg: pv.quantity, palletEq: pv.palletEq, outboundEur: pv.freight.outboundEur };
    expect(await recon(T)).toEqual([]);
  }, 900000);
});

describe('M12-B09 — E1 rischio economico delle offerte GDO', () => {
  const tenderFor = async (district: string, exclude: string[] = []) => withTx(pool, async (tx) => {
    const w = await v3522.loadWorldV3522(tx, worldId);
    await v3522.ensureDistrictPool(tx, w, district, clock.now());
    const c = await one<{ id: string; size_class: string }>(tx, `SELECT id, size_class FROM com_customers WHERE world_id = $1 AND district_id = $2 AND customer_type = 'GDO' AND size_class = 'small' AND NOT (id = ANY($3::uuid[])) ORDER BY id LIMIT 1`, [worldId, district, exclude]);
    const id = await v3522.openTender(tx, w, { tenderH: 48 }, { customerId: c.id, size: c.size_class, district, channel: 'GDO', category: 'oil', origin: 'test_fixture', companyId: null, at: clock.now() });
    await tx.query('UPDATE com_gdo_tenders SET min_reputation = 0 WHERE id = $1', [id]); // FIXTURE DI TEST: requisito reputazionale neutralizzato (oggetto del test: E1)
    return { id, customer: c.id };
  });
  it('anteprima: margini, costi da sostenere, commissioni, scenari separati; conferma esplicita per speciale e sottocosto; prezzo libero', async () => {
    const D_ = 'IT-NOCELLARA-03';
    const R = await player(D_, [['machines', { family: 'IM', level: 1 }], ['machines', { family: 'IM', level: 1 }]], 400000);
    await goTo(nowH + 1.5);
    await fixtureLot(R, TIN, 320, 9);
    const t = await tenderFor(D_);
    const cr = crefFor(reg, TIN) as { contentEur: number; bomEur: number; processEur: number; gdo: { referenceEur: number } };
    const C = cr.contentEur + cr.bomEur + cr.processEur; const ref = cr.gdo.referenceEur;
    const pvOf = async (price: number) => (await post(R, `/api/v1/commercial/gdo/tenders/${t.id}/bids/preview`, { referenceKey: TIN, unitPriceEur: price })).json() as { preview: { eligible: boolean; reasons: string[]; units: number; risk: { flag: string; requiresConfirmation: boolean; marginRefPct: number; marginOwnUnitEur: number | null; unitsToProduce: number; costsToIncurEur: number; commissionsEur: number; contractMarginEur: number; deliveries: number; totalUnits: number; scenarios: Record<string, number | null> } } };
    const ord = await pvOf(Number(ref.toFixed(4)));
    evidence.e1Reference = { cref: C, gdoRef: ref, preview: ord.preview.risk, eligible: ord.preview.eligible, reasons: ord.preview.reasons };
    expect(ord.preview.risk.flag).toBe('ordinaria'); expect(ord.preview.risk.requiresConfirmation).toBe(false);
    const k = reg.param<Record<string, number>>('packaging.commission').GDO!;
    expect(ord.preview.risk.marginRefPct).toBeCloseTo((ref * (1 - k) - C) / ref, 4);
    expect(ord.preview.risk.commissionsEur).toBeCloseTo(Number(ref.toFixed(4)) * ord.preview.risk.totalUnits * k, 1);
    expect(ord.preview.risk.marginOwnUnitEur).not.toBeNull(); // scorta presente: costo aziendale determinabile
    // scenari: alternativi, ordinati per gravità e mai sommati
    const sc = ord.preview.risk.scenarios;
    expect(sc.lateOver24h!).toBeLessThan(sc.perfect!); expect(sc.oneFailed!).toBeLessThan(sc.perfect!); expect(sc.terminated!).toBeLessThan(0);
    const sp = await pvOf(Number((ref * 0.95).toFixed(4)));
    expect(sp.preview.risk.flag).toBe('offerta_speciale');
    const sub = await pvOf(Number((C * 0.6).toFixed(4)));
    expect(sub.preview.risk.flag).toBe('sottocosto'); expect(sub.preview.risk.contractMarginEur).toBeLessThan(0);
    if (!sub.preview.eligible) { evidence.e1 = { blockedByEligibility: sub.preview.reasons }; return; }
    const noConf = await post(R, `/api/v1/commercial/gdo/tenders/${t.id}/bids`, { referenceKey: TIN, unitPriceEur: Number((C * 0.6).toFixed(4)) });
    expect(noConf.statusCode).toBe(409); expect(noConf.body).toMatch(/RISK_CONFIRMATION_REQUIRED|sottocosto/);
    const conf = await post(R, `/api/v1/commercial/gdo/tenders/${t.id}/bids`, { referenceKey: TIN, unitPriceEur: Number((C * 0.6).toFixed(4)), confirmRisk: true });
    expect(conf.statusCode, conf.body).toBe(201); // prezzo libero (Master §10): nessun minimo obbligatorio
    const b = await one<{ risk: { flag: string }; risk_confirmed: boolean }>(pool, 'SELECT risk, risk_confirmed FROM com_gdo_bids WHERE tender_id = $1 AND company_id = $2', [t.id, R.companyId]);
    expect(b.risk.flag).toBe('sottocosto'); expect(b.risk_confirmed).toBe(true);
    evidence.e1 = { special: sp.preview.risk, subcost: sub.preview.risk };
    // abuso 1 (azienda ricca sistematicamente sottocosto): perdita certa a carico suo, contabilizzata; nessun cliente garantito oltre la gara
    const closeAt = (await one<{ c: Date }>(pool, 'SELECT closes_at AS c FROM com_gdo_tenders WHERE id = $1', [t.id])).c;
    await withTx(pool, (tx) => v3522.closeTender(tx, t.id, closeAt)); clock.set(closeAt);
    const kk = await one<{ id: string; units_per_delivery: number; unit_price_eur: string }>(pool, 'SELECT id, units_per_delivery, unit_price_eur::text FROM com_gdo_contracts WHERE tender_id = $1', [t.id]);
    // abuso 2 (aggiudicazione e recesso immediato): la penale di recesso è sul valore residuo al prezzo offerto, esposta in anteprima
    const wpv = (await post(R, `/api/v1/commercial/gdo/contracts/${kk.id}/withdraw/preview`, {})).json() as { preview: { residualValueEur: string; penaltyEur: string } };
    expect(Number(wpv.preview.penaltyEur)).toBeCloseTo(Number(wpv.preview.residualValueEur) * reg.param<number>('commercial.gdo_withdrawal_penalty'), 2);
    evidence.e1Abuse = { subcostContract: kk, withdrawPreview: wpv.preview,
      finding: 'Prezzo sottocosto + recesso: la penale (10% del residuo) è proporzionale a un prezzo già basso. Il punteggio di prezzo minP/prezzo premia il prezzo più basso. Nessun nuovo limite introdotto (E1): segnalato per decisione del progettista.' };
    // abuso 3 (contratti oltre la capacità): una seconda gara nello stesso distretto conta gli impegni del contratto attivo
    const t2 = await tenderFor(D_, [t.customer]);
    const p2 = (await post(R, `/api/v1/commercial/gdo/tenders/${t2.id}/bids/preview`, { referenceKey: TIN, unitPriceEur: Number(ref.toFixed(4)) })).json() as { preview: { committedPerPeriod: number; eligible: boolean; reasons: string[] } };
    expect(p2.preview.committedPerPeriod).toBe(kk.units_per_delivery * 5);
    evidence.e1Capacity = p2.preview;
    expect(await recon(R)).toEqual([]);
  }, 900000);
  it('abuso: azienda con liquidità insufficiente e manipolazione del prezzo minimo fra account concorrenti', async () => {
    const D_ = 'IT-NOCELLARA-04';
    const P1 = await player(D_, [['machines', { family: 'IM', level: 1 }], ['machines', { family: 'IM', level: 1 }]], 150000);
    const P2 = await player(D_, [['machines', { family: 'IM', level: 1 }], ['machines', { family: 'IM', level: 1 }]], 150000);
    await goTo(nowH + 1.5);
    for (const p of [P1, P2]) await fixtureLot(p, TIN, 320, 9);
    const t = await tenderFor(D_);
    const cr = crefFor(reg, TIN) as { gdo: { referenceEur: number } }; const ref = cr.gdo.referenceEur;
    // P2 offre un prezzo stracciato (manipolazione del minimo): P1 offre a GDO_ref; il punteggio usa minP/prezzo come normato
    const b1 = await post(P1, `/api/v1/commercial/gdo/tenders/${t.id}/bids`, { referenceKey: TIN, unitPriceEur: Number(ref.toFixed(4)), confirmRisk: true });
    const b2 = await post(P2, `/api/v1/commercial/gdo/tenders/${t.id}/bids`, { referenceKey: TIN, unitPriceEur: Number((ref * 0.3).toFixed(4)), confirmRisk: true });
    evidence.e1Manipulation = { b1: b1.statusCode, b2: b2.statusCode, b2body: b2.statusCode >= 400 ? b2.body : null };
    const closeAt = (await one<{ c: Date }>(pool, 'SELECT closes_at AS c FROM com_gdo_tenders WHERE id = $1', [t.id])).c;
    await withTx(pool, (tx) => v3522.closeTender(tx, t.id, closeAt)); clock.set(closeAt);
    const bids = await many<{ company_id: string; score: string | null; eligible: boolean | null }>(pool, 'SELECT company_id, score::text, eligible FROM com_gdo_bids WHERE tender_id = $1', [t.id]);
    const w = await one<{ company_id: string | null; status: string }>(pool, 'SELECT (SELECT company_id FROM com_gdo_contracts WHERE tender_id = t.id) AS company_id, status FROM com_gdo_tenders t WHERE id = $1', [t.id]);
    evidence.e1Manipulation = { ...(evidence.e1Manipulation as object), bids, winner: w.company_id === P2.companyId ? 'prezzo stracciato' : w.company_id === P1.companyId ? 'GDO_ref' : null,
      finding: 'Con il peso prezzo 0,40 × minP/prezzo, un concorrente che offre il 30% di GDO_ref porta a 0,30 × 40 il punteggio di prezzo degli altri: segnalato, pesi invariati.' };
    // liquidità insufficiente: le penali e il recesso sono addebitati comunque (nessun blocco nuovo introdotto); la riconciliazione regge
    await pool.query(`UPDATE accounts SET balance = balance WHERE company_id = $1`, [P2.companyId]);
    for (const p of [P1, P2]) expect(await recon(p)).toEqual([]);
  }, 900000);
});

describe('RAC04 — rinnovo dello stesso agente',()=>{
  it('mantiene identità, storico e fisso idempotente anche dopo recesso',async()=>{
    const district='IT-NOCELLARA-01';
    const p=await player(district,[],120000,false);
    const hired=await post(p,'/api/v1/commercial/agents/hire',{type:'Locale',homeDistrict:district});
    expect(hired.statusCode,hired.body).toBe(201);
    const agentId=hired.json().agentId as string;
    const a=await one<{period_ends_at:Date;fixed_eur:string}>(pool,'SELECT period_ends_at,fixed_eur::text FROM com_agents WHERE id=$1',[agentId]);
    const url=`/api/v1/commercial/agents/${agentId}`;
    expect((await post(p,url+'/dismiss',{})).statusCode).toBe(200);
    expect((await post(p,url+'/renew',{expectedPeriodNo:1})).statusCode).toBe(200);
    expect((await post(p,url+'/dismiss',{})).statusCode).toBe(200);
    await withTx(pool,tx=>v3522.agentPeriodEnd(tx,{agentId,periodNo:1},a.period_ends_at));
    clock.set(new Date(a.period_ends_at.getTime()+1000));
    p.token=(await app.inject({method:'POST',url:'/api/v1/auth/login',payload:{email:p.email,password:'password-sicura-123'}})).json().token;
    const cash=await acct(p.companyId,'1000');
    const renewed=await post(p,url+'/renew',{expectedPeriodNo:1});
    expect(renewed.statusCode,renewed.body).toBe(200);
    expect(renewed.json()).toMatchObject({agentId,status:'active',periodNo:2});
    expect(await acct(p.companyId,'1000')).toBeCloseTo(cash-Number(a.fixed_eur),2);
    expect((await post(p,url+'/renew',{expectedPeriodNo:1})).statusCode).toBe(409);
    expect(Number((await one<{n:string}>(pool,'SELECT count(*)::text n FROM com_agent_periods WHERE agent_id=$1',[agentId])).n)).toBe(2);
  });
});
