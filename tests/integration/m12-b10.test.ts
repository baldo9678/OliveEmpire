/**
 * M12-B10 — deliberazioni approvate (sandbox `b10_v1`): punteggio prezzo delle gare con tetto sul riferimento di canale,
 * capacità commerciale effettiva, commissione totale = max(canale, agente), gerarchia geografica degli agenti con regioni
 * amministrative, canale distributori (solo componenti normate).
 * FIXTURE DI TEST dichiarate: apporto di capitale, ufficio di livello 3 (come B04/B07-B), lotto d'olio in serbatoio e lotti
 * confezionati inseriti direttamente, apertura diretta di gare GDO (`origin = 'test_fixture'`). Sedi, macchine, vasche, packaging,
 * agenti, iscrizioni, riempimenti, trasferimenti e offerte passano dalle API reali.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { drainDue, many, maybeOne, one, postEntry, v3522, V3522_ENGINE_VERSION, withTx, type Pool } from '@olive/database';
import { loadBalance } from '@olive/balance/v3522';
import { crefFor, channelWtpFactor } from '@olive/simulation/v3522';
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
const goTo = async (h: number) => { for (let i = 0; i < 12000; i++) { const r = await drainDue(pool, v3522.handlersV3522({}), { workerId: 'b10', now: at(h), leaseSeconds: 60, engineVersion: V3522_ENGINE_VERSION }); if (r.processed === 0) break; } clock.set(at(h)); nowH = h; };
type P = { token: string; companyId: string; siteId: string; email?: string };
const post = (p: P, url: string, payload: unknown, key = randomUUID()) => app.inject({ method: 'POST', url, headers: auth(p.token, { 'idempotency-key': key }), payload: payload as Record<string, unknown> });
const get = (p: P, url: string) => app.inject({ method: 'GET', url, headers: auth(p.token) });
const acct = async (c: string, code: string) => Number((await one<{ b: string }>(pool, 'SELECT balance::text AS b FROM accounts WHERE company_id = $1 AND code = $2', [c, code])).b);
const recon = async (p: P) => { p.token = ((await app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: { email: p.email, password: 'password-sicura-123' } })).json() as { token: string }).token; const r = await get(p, '/api/v1/finance/reconciliation'); expect(r.statusCode, r.body).toBe(200); return (r.json() as { checks: Array<{ ok: boolean; name?: string }> }).checks.filter((x) => !x.ok); };
const TIN = 'Nocellara|IM|olio GDO|IM|PK07';
const evidence: Record<string, unknown> = {};

async function player(district: string, site: Array<[string, unknown]> = [], cash = 120000, office3 = true, playerLevel = 0): Promise<P> {
  const email = uniqueEmail('b10');
  const r = (await app.inject({ method: 'POST', url: '/api/v1/auth/register', payload: { email, password: 'password-sicura-123', displayName: 'B10', timezone: 'Europe/Rome' } })).json() as { token: string; user: { id: string } };
  await app.inject({ method: 'POST', url: '/api/v1/companies', headers: auth(r.token), payload: { name: `B10 ${randomUUID().slice(0, 6)}` } });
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
async function fixtureLot(p: P, ref: string, units: number, eurPerL = 9, quality = 90): Promise<string> {
  return withTx(pool, async (tx) => {
    const loc = await v3522.siteWarehouseLocation(tx, p.siteId); const L = units * 5; const v = (L * eurPerL).toFixed(2);
    const id = (await one<{ id: string }>(tx, `INSERT INTO inventory_lots(world_id, company_id, location_id, product_code, category_code, unit, quantity, book_value, quality_score, last_quality_at, decay_per_hour, produced_at, cultivar_code, harvest_season, attributes)
      VALUES ($1,$2,$3,'OIL','EVO','l',$4,$5,$8,$6,0,$6,'Nocellara',1,$7) RETURNING id`, [worldId, p.companyId, loc, L, v, clock.now(), JSON.stringify({ reference: ref, formatId: 'PK07', netPerUnit: 5, units, cls: 'EVO', pack: true }), quality])).id;
    await tx.query(`INSERT INTO stock_movements(world_id, company_id, event_id, lot_id, movement_type, quantity, value, quality_at, created_at) VALUES ($1,$2,$3,$4,'produce',$5,$6,90,$7)`, [worldId, p.companyId, `test-fixture:lot:${id}`, id, L, v, clock.now()]);
    await postEntry(tx, { companyId: p.companyId, eventId: `test-fixture:${id}`, postingKey: 'fixture', effectiveAt: clock.now(), description: 'FIXTURE DI TEST: lotto confezionato', lines: [{ accountCode: '1200', debit: v }, { accountCode: '3000', credit: v }] });
    return id;
  });
}


beforeAll(async () => {
  ({ pool } = await freshDatabase('2026-11-23T00:00:00.000Z', { recurring: false }));
  worldId = await v3522.createWorldV3522(pool, { name: 'b10', epochAt: epoch, seed: 'b10', clockMode: 'virtual', climateMode: 'synthetic_test' });
  await v3522.enableAlphaMarket(pool, worldId, 'b10_v1');
  const { configFromEnv, buildApp } = await import('@olive/api');
  ({ app } = await buildApp({ pool, clock, config: { ...configFromEnv({ NODE_ENV: 'test', API_ENGINE: '3.5.22' }), defaultWorldName: 'b10' }, disableOutboxPolling: true }));
}, 300000);
afterAll(async () => {
  mkdirSync('docs/m12-b10', { recursive: true });
  writeFileSync('docs/m12-b10/evidenze_integrazione.json', JSON.stringify({ generatedBy: 'tests/integration/m12-b10.test.ts', balance: reg.version, scenario: 'b10_v1', ...evidence }, null, 1));
  await app?.close(); await pool?.end();
});

const ANALYSIS = { phenols: 300, oleic: 72, linoleic: 9, palmitic: 13, fruity: 6, bitter: 3, pungent: 3, acidity: 0.2, pv: 6, k232: 1.8, k270: 0.12, deltaK: 0.003, defects: 0, retentionPhenols: 0.9, retentionAroma: 0.9, harmony: 0.9, oxidation: 0.1 };
const tenderFor = async (district: string, channel: 'GDO' | 'private_label' = 'GDO', exclude: string[] = []) => withTx(pool, async (tx) => {
  const w = await v3522.loadWorldV3522(tx, worldId);
  await v3522.ensureDistrictPool(tx, w, district, clock.now());
  const c = await one<{ id: string; size_class: string }>(tx, `SELECT id, size_class FROM com_customers WHERE world_id = $1 AND district_id = $2 AND customer_type = $3 AND size_class = 'small' AND NOT (id = ANY($4::uuid[]))
     AND NOT EXISTS (SELECT 1 FROM com_gdo_tenders t WHERE t.customer_id = com_customers.id AND t.status = 'open') ORDER BY id LIMIT 1`, [worldId, district, channel === 'GDO' ? 'GDO' : 'Private label', exclude]);
  const id = await v3522.openTender(tx, w, { tenderH: 48 }, { customerId: c.id, size: c.size_class, district, channel, category: 'oil', origin: 'test_fixture', companyId: null, at: clock.now() });
  await tx.query('UPDATE com_gdo_tenders SET min_reputation = 0 WHERE id = $1', [id]); // FIXTURE DI TEST: requisito reputazionale neutralizzato (oggetto: punteggio e capacità)
  return { id, customer: c.id };
});
const close = async (t: string) => { const at0 = (await one<{ c: Date }>(pool, 'SELECT closes_at AS c FROM com_gdo_tenders WHERE id = $1', [t])).c; await withTx(pool, (tx) => v3522.closeTender(tx, t, at0)); clock.set(at0); };
const ref = () => (crefFor(reg, TIN) as { gdo: { referenceEur: number } }).gdo.referenceEur;
const bidsOf = async (t: string) => many<{ company_id: string; unit_price_eur: string; eligible: boolean | null; score: string | null; components: { price: number; priceRule: string; priceRefEur: number } | null; reasons: string[] | null }>(pool,
  'SELECT company_id, unit_price_eur::text, eligible, score::text, components, reasons FROM com_gdo_bids WHERE tender_id = $1 ORDER BY at, id', [t]);

describe('M12-B10 — punteggio delle gare: S_prezzo = 40 × min(1, riferimento / prezzo)', () => {
  it('formula implementata prima della modifica (b09: minP/prezzo) e dopo (b10: tetto sul riferimento di canale); offerte al 30%, 90%, 100%, 110%', async () => {
    const D_ = 'IT-NOCELLARA-01';
    const ps: P[] = [];
    for (let k = 0; k < 4; k++) { const p = await player(D_, [['machines', { family: 'IM', level: 1 }]], 300000); ps.push(p); }
    await goTo(nowH + 1.5);
    for (const [k, p] of ps.entries()) await fixtureLot(p, TIN, 2000, 9, k === 3 ? 80 : 90);
    const t = await tenderFor(D_);
    const R = ref(); const f = [0.30, 0.90, 1.00, 1.10];
    const res = [];
    for (const [k, p] of ps.entries()) { const r = await post(p, `/api/v1/commercial/gdo/tenders/${t.id}/bids`, { referenceKey: TIN, unitPriceEur: Number((R * f[k]!).toFixed(4)), confirmRisk: true }); res.push(r.statusCode); }
    // 110%: oltre il limite contrattuale (prezzo ≤ GDO_ref) → offerta non ammessa all'invio
    expect(res[3]).toBe(409);
    await close(t.id);
    const b = await bidsOf(t.id);
    const byCo = (p: P) => b.find((x) => x.company_id === p.companyId)!;
    for (const k of [0, 1, 2]) { const x = byCo(ps[k]!); expect(x.eligible).toBe(true); expect(x.components!.price).toBeCloseTo(100, 6); expect(x.components!.priceRule).toMatch(/min\(1/); expect(x.components!.priceRefEur).toBeCloseTo(R, 4); }
    // nessun punto per il ribasso: 30%, 90% e 100% hanno la stessa componente prezzo e lo stesso punteggio (qualità, reputazione, solidità uguali)
    const sc = [0, 1, 2].map((k) => Number(byCo(ps[k]!).score));
    expect(new Set(sc.map((x) => x.toFixed(4))).size).toBe(1);
    // parità di punteggio: regola di spareggio invariata = prima offerta nell'ordine (istante di registrazione, poi id)
    const k = await one<{ company_id: string }>(pool, 'SELECT company_id FROM com_gdo_contracts WHERE tender_id = $1', [t.id]);
    const firstTop = b.find((x) => x.eligible && Number(x.score).toFixed(4) === sc[0]!.toFixed(4))!;
    expect(k.company_id).toBe(firstTop.company_id);
    evidence.score = { reference: R, offers: f, httpSubmit: res, scores: sc, winner: 'prima offerta nell’ordine (istante, poi id): spareggio invariato; offerte nello stesso istante → decide l’id', note: 'Con il tetto contrattuale (prezzo ≤ GDO_ref) la componente prezzo vale sempre 40: il prezzo non incide sull’aggiudicazione fra offerte ammesse.' };
  }, 900000);
  it('più concorrenti con qualità diversa: decide la qualità, non il ribasso; offerente unico aggiudica', async () => {
    const D_ = 'IT-NOCELLARA-02';
    const A = await player(D_, [['machines', { family: 'IM', level: 1 }]], 300000); const B = await player(D_, [['machines', { family: 'IM', level: 1 }]], 300000);
    await goTo(nowH + 1.5);
    await fixtureLot(A, TIN, 2000, 9, 92); await fixtureLot(B, TIN, 3000, 9, 70);
    const t = await tenderFor(D_); const R = ref();
    const rb = await post(B, `/api/v1/commercial/gdo/tenders/${t.id}/bids`, { referenceKey: TIN, unitPriceEur: Number((R * 0.30).toFixed(4)), confirmRisk: true }); expect(rb.statusCode, rb.body).toBe(201);
    expect((await post(A, `/api/v1/commercial/gdo/tenders/${t.id}/bids`, { referenceKey: TIN, unitPriceEur: Number(R.toFixed(4)), confirmRisk: true })).statusCode).toBe(201);
    await close(t.id);
    const b = await bidsOf(t.id);
    expect((await one<{ company_id: string }>(pool, 'SELECT company_id FROM com_gdo_contracts WHERE tender_id = $1', [t.id])).company_id).toBe(A.companyId);
    const t2 = await tenderFor(D_, 'private_label');
    const pl = (crefFor(reg, TIN) as { privateLabel: { priceEur: number } }).privateLabel.priceEur;
    const rp = await post(B, `/api/v1/commercial/gdo/tenders/${t2.id}/bids`, { referenceKey: TIN, unitPriceEur: Number((pl * 0.9).toFixed(4)), confirmRisk: true }); expect(rp.statusCode, rp.body).toBe(201);
    await close(t2.id);
    const b2 = await bidsOf(t2.id);
    expect(b2[0]!.components!.priceRefEur).toBeCloseTo(pl, 4); expect(b2[0]!.components!.price).toBeCloseTo(100, 6);
    expect((await one<{ n: string }>(pool, 'SELECT count(*)::text n FROM com_gdo_contracts WHERE tender_id = $1', [t2.id])).n).toBe('1');
    evidence.scoreCompetition = { bids: b.map((x) => ({ price: x.unit_price_eur, score: x.score, components: x.components })), privateLabel: { reference: pl, bid: b2[0] } };
  }, 900000);
});

describe('M12-B10 — capacità commerciale effettiva (ratificata)', () => {
  it('scorta P2P senza linee: ammessa; linee senza sfuso né scorta: non ammessa; linee con sfuso: ammessa; impegni sottratti una volta', async () => {
    const D_ = 'IT-NOCELLARA-03';
    const P2P = await player(D_, [], 300000); // confezionatore/distributore senza linee
    const M = await player(D_, [['machines', { family: 'IM', level: 1 }], ['machines', { family: 'IM', level: 1 }]], 300000);
    const S = await player(D_, [['machines', { family: 'IM', level: 1 }], ['machines', { family: 'IM', level: 1 }], ['tanks', { kind: 'inox', level: 1 }]], 300000);
    await goTo(nowH + 1.5);
    const t = await tenderFor(D_); const R = ref();
    const pv = async (p: P, tid = t.id) => (await post(p, `/api/v1/commercial/gdo/tenders/${tid}/bids/preview`, { referenceKey: TIN, unitPriceEur: Number(R.toFixed(4)) })).json() as { preview: { eligible: boolean; reasons: string[]; units: number; capacity: { freeStockL: number; packagingL: number; bulkFreeL: number; packableL: number; commitmentsL: number; availableL: number } } };
    // P2P: nessuna scorta → non ammessa; con scorta sufficiente (equivalente a un acquisto P2P, FIXTURE dichiarata) → ammessa senza linee
    const p0 = await pv(P2P); expect(p0.preview.eligible).toBe(false);
    await fixtureLot(P2P, TIN, p0.preview.units + 10);
    const p1 = await pv(P2P); expect(p1.preview.reasons.filter((r) => /Capacità/.test(r))).toEqual([]); expect(p1.preview.capacity.packagingL).toBe(0);
    // M: linee senza sfuso e senza scorta → capacità 0 (i macchinari non equivalgono a capacità)
    await fixtureLot(M, TIN, 1); // solo per la verifica qualitativa
    const m0 = await pv(M); expect(m0.preview.reasons.join(';')).toMatch(/Capacità commerciale insufficiente/); expect(m0.preview.capacity.packableL).toBe(0);
    // S: linee + sfuso in serbatoio → confezionabile = min(linee × 42 h, sfuso)
    const loc = (await one<{ id: string }>(pool, `SELECT st.id FROM storage_locations st JOIN ind_assets a ON a.id = st.asset_ref WHERE a.site_id = $1 AND st.type = 'inox_tank'`, [S.siteId])).id;
    await withTx(pool, (tx) => v3522.insertOilLotForTest(tx, { worldId, companyId: S.companyId, locationId: loc, cultivar: 'Nocellara', liters: 9000, bookValueEur: '27000.00', analysis: ANALYSIS, at: clock.now() }));
    await fixtureLot(S, TIN, 1);
    const s0 = await pv(S); expect(s0.preview.capacity.bulkFreeL).toBeCloseTo(9000, 3); expect(s0.preview.capacity.packableL).toBeCloseTo(Math.min(9000, s0.preview.capacity.packagingL), 3);
    expect(s0.preview.reasons.filter((r) => /Capacità/.test(r))).toEqual([]);
    // impegni: P2P vince la gara (unico ammesso) → la consegna programmata consuma la sua scorta; una seconda gara non è coperta
    expect((await post(P2P, `/api/v1/commercial/gdo/tenders/${t.id}/bids`, { referenceKey: TIN, unitPriceEur: Number(R.toFixed(4)), confirmRisk: true })).statusCode).toBe(201);
    await close(t.id);
    const t2 = await tenderFor(D_, 'GDO', [t.customer]);
    const p2 = await pv(P2P, t2.id);
    evidence.capacity = { p2pBefore: p0.preview.capacity, p2pWithStock: p1.preview.capacity, machinesNoBulk: m0.preview.capacity, machinesWithBulk: s0.preview.capacity, p2pAfterContract: p2.preview.capacity, p2pAfterEligible: p2.preview.eligible };
    expect(p2.preview.capacity.commitmentsL + p2.preview.capacity.freeStockL).toBeGreaterThan(0);
    // la consegna aperta riserva scorta: la stessa merce non è contata due volte (scorta libera ridotta OPPURE impegno, non entrambi)
    const reserved = Number((await one<{ r: string }>(pool, `SELECT coalesce(sum(reserved_quantity),0)::text r FROM inventory_lots WHERE company_id = $1`, [P2P.companyId])).r);
    const units = p0.preview.units * 5;
    expect(Math.abs((reserved > 0 ? reserved : 0) + p2.preview.capacity.commitmentsL - units)).toBeLessThan(units * 0.01 + 1);
    expect(p2.preview.eligible).toBe(false);
    expect(await recon(P2P)).toEqual([]);
  }, 900000);
});

describe('M12-B10 — commissione totale = max(canale, agente)', () => {
  it('HoReCa: canale 2,5% per competenza; all’incasso solo l’eccedenza dell’agente (Locale 3% → 0,5%; Nazionale 2% → 0); nessun secondo addebito al riavvio', async () => {
    const D_ = 'IT-NOCELLARA-04';
    const M = await player(D_, [['machines', { family: 'IM', level: 1 }]]);
    await fixtureLot(M, TIN, 3000);
    const cr = crefFor(reg, TIN) as { consumer: { diretta: number } };
    const price = (cr.consumer.diretta * channelWtpFactor(reg, 'Ristorante')! * 0.8).toFixed(4);
    expect((await post(M, '/api/v1/commercial/catalog/items', { referenceKey: TIN, status: 'active', unitPriceEur: price, channels: ['HoReCa'] })).statusCode).toBeLessThan(300);
    // due agenti: Locale (3%, sopra il canale) e Nazionale (2%, sotto il canale); le estrazioni dipendono dall'id dell'azienda
    const ids: Record<string, number> = {};
    for (const [type, rate] of [['Locale', 0.03], ['Nazionale', 0.02]] as const) { const h = await post(M, '/api/v1/commercial/agents/hire', { type, homeDistrict: D_ }); expect(h.statusCode, h.body).toBe(201); ids[(h.json() as { agentId: string }).agentId] = rate; }
    const agentIds = Object.keys(ids);
    const horeca = async () => Number((await one<{ n: string }>(pool, `SELECT count(*)::text n FROM com_crm_entries e JOIN com_customers c ON c.id = e.customer_id WHERE e.company_id = $1 AND e.agent_id = ANY($2::uuid[]) AND e.stage = 'client' AND c.customer_type IN ('Ristorante','Bar','Hotel')`, [M.companyId, agentIds])).n);
    for (let s = 0; s < 15 && (await horeca()) < 2; s++) await goTo(nowH + 12);
    const lp = (await post(M, '/api/v1/commercial/campaigns/leads/preview', { district: D_, budgetEur: 20000 })).json() as { plan: { spendEur: number } };
    expect((await post(M, '/api/v1/commercial/campaigns/leads', { district: D_, budgetEur: 20000, expectedSpendEur: lp.plan.spendEur.toFixed(2) })).statusCode).toBe(201);
    let fromAgent = 0;
    for (let s = 0; s < 16; s++) {
      await goTo(nowH + 12);
      for (const o of await many<{ id: string; agent_id: string | null }>(pool, `SELECT o.id, e.agent_id FROM com_b2b_orders o JOIN com_crm_entries e ON e.company_id = o.company_id AND e.customer_id = o.customer_id WHERE o.company_id = $1 AND o.status = 'offered'`, [M.companyId]))
        if ((await post(M, `/api/v1/commercial/b2b/offers/${o.id}/accept`, {})).statusCode === 201 && o.agent_id !== null && agentIds.includes(o.agent_id)) fromAgent++;
      if (fromAgent > 0 && s >= 3) break;
    }
    expect(fromAgent).toBeGreaterThan(0);
    await goTo(nowH + 400);
    const ch = reg.param<Record<string, number>>('packaging.commission').HoReCa_agent!;
    const rec = await many<{ id: string; agent_id: string; amount_eur: string; commission_rate: string; commission_eur: string; agent_commission_eur: string | null; status: string }>(pool,
      `SELECT id, agent_id, amount_eur::text, commission_rate::text, commission_eur::text, agent_commission_eur::text, status FROM com_receivables WHERE company_id = $1 AND agent_id = ANY($2::uuid[]) AND status = 'collected'`, [M.companyId, agentIds]);
    expect(rec.length).toBeGreaterThan(0);
    for (const r of rec) {
      expect(Number(r.commission_rate)).toBeCloseTo(ch, 6); // canale per competenza (non più azzerato)
      const a = ids[r.agent_id]!;
      expect(Number(r.agent_commission_eur)).toBeCloseTo(Number(r.amount_eur) * Math.max(0, a - ch), 2); // solo l'eccedenza
      expect(Number(r.commission_eur) + Number(r.agent_commission_eur)).toBeCloseTo(Number(r.amount_eur) * Math.max(ch, a), 1);
    }
    const n0 = Number((await one<{ n: string }>(pool, `SELECT count(*)::text n FROM journal_entries WHERE company_id = $1 AND event_id LIKE 'receivable-agent:%'`, [M.companyId])).n);
    for (const r of rec) expect(await withTx(pool, (tx) => v3522.collectReceivable(tx, r.id, clock.now()))).toBe(false); // riavvio: nessun nuovo incasso né commissione
    expect(Number((await one<{ n: string }>(pool, `SELECT count(*)::text n FROM journal_entries WHERE company_id = $1 AND event_id LIKE 'receivable-agent:%'`, [M.companyId])).n)).toBe(n0);
    evidence.commission = { channelRate: ch, receivables: rec.map((r) => ({ agentRate: ids[r.agent_id], amount: r.amount_eur, channel: r.commission_eur, agentExtra: r.agent_commission_eur })),
      gdoPl: { GDO: { channel: reg.param<Record<string, number>>('packaging.commission').GDO, keyAccount: 0.015, direttore: 0.01 }, private_label: { channel: reg.param<Record<string, number>>('packaging.commission').private_label }, note: 'Per GDO e PL le aliquote degli agenti abilitati (0,015 e 0,01) non superano quelle di canale: eccedenza nulla, totale = canale.' } };
    expect(await recon(M)).toEqual([]);
  }, 1500000);
});

describe('M12-B10 — gerarchia geografica e regioni amministrative', () => {
  it('Regionale = regione (Sicilia), non il paese; KA GDO = distretto; Direttore = paese; Export: copertura altri paesi ma assunzione bloccata', async () => {
    const G = await player('IT-NOCELLARA-01', [], 300000, true, 20);
    await rentSite(G, 'IT-CORATINA-01'); await rentSite(G, 'ES-PICUAL-01'); // limite sedi 3 al livello 20
    const pv = async (type: string, extra: Record<string, unknown> = {}) => (await post(G, '/api/v1/commercial/agents/hire/preview', { type, homeDistrict: 'IT-NOCELLARA-01', ...extra })).json() as { preview: { coverage: { districts: string[]; level: string; note: string }; blocked: string[] } };
    const reg_ = await pv('Regionale'); expect(reg_.preview.coverage.districts).toEqual(['IT-NOCELLARA-01']); // Puglia esclusa: regione diversa expect(reg_.preview.coverage.level).toBe('regione'); expect(reg_.preview.coverage.note).toMatch(/Sicilia/);
    const naz = await pv('Nazionale'); expect(naz.preview.coverage.districts.sort()).toEqual(['IT-CORATINA-01', 'IT-NOCELLARA-01']);
    const loc = await pv('Locale'); expect(loc.preview.coverage.districts).toEqual(['IT-NOCELLARA-01']);
    const ka = await pv('Key Account GDO', { category: 'oil' }); expect(ka.preview.coverage.districts).toEqual(['IT-NOCELLARA-01']); expect(ka.preview.coverage.level).toBe('distretto');
    const dir = await pv('Direttore grandi clienti', { category: 'oil' }); expect(dir.preview.coverage.districts.sort()).toEqual(['IT-CORATINA-01', 'IT-NOCELLARA-01']);
    const ex = await pv('Export manager'); expect(ex.preview.coverage.districts).toEqual(['ES-PICUAL-01']); expect(ex.preview.blocked.join(';')).toMatch(/non normato/);
    const ik = await pv('International Key Account'); expect(ik.preview.coverage.districts.length).toBe(3); expect(ik.preview.blocked.join(';')).toMatch(/non normato/);
    // Direttore grandi clienti: assunzione effettiva (fisso 50.000 €)
    const c0 = await acct(G.companyId, '1000');
    const hd = await post(G, '/api/v1/commercial/agents/hire', { type: 'Direttore grandi clienti', homeDistrict: 'IT-NOCELLARA-01', category: 'oil' }); expect(hd.statusCode, hd.body).toBe(201);
    expect(c0 - await acct(G.companyId, '1000')).toBeCloseTo(50000, 2);
    const regions = Object.fromEntries(reg.param<Array<{ district_id: string; regione: string }>>('land.districts').map((x) => [x.district_id, x.regione]));
    evidence.regions = { counts: Object.entries(regions.valueOf()).reduce((a: Record<string, number>, [, r]) => { a[r] = (a[r] ?? 0) + 1; return a; }, {}), coverage: { Regionale: reg_.preview.coverage, Nazionale: naz.preview.coverage.districts, KA: ka.preview.coverage.districts, Direttore: dir.preview.coverage.districts, Export: ex.preview.coverage.districts, International: ik.preview.coverage.districts } };
    expect(await recon(G)).toEqual([]);
  }, 900000);
});

describe('M12-B10 — distributori: solo componenti normate', () => {
  it('parametri normati esposti, lacune dichiarate, nessun ordine generato', async () => {
    const X = await player('IT-NOCELLARA-02');
    const v = (await get(X, '/api/v1/commercial/distributors')).json() as { normed: Array<{ type: string; poolPerDistrict: number; paymentTermsSimDays: number; commission: number | null }>; missing: string[]; orders: { active: boolean } };
    expect(v.normed.find((x) => x.type === 'Distributore')).toMatchObject({ poolPerDistrict: 15, paymentTermsSimDays: 45, commission: 0.02 });
    expect(v.normed.find((x) => x.type === 'Grossista')).toMatchObject({ poolPerDistrict: 30, paymentTermsSimDays: 45 });
    expect(v.orders.active).toBe(false); expect(v.missing.length).toBeGreaterThanOrEqual(4);
    expect(Number((await one<{ n: string }>(pool, `SELECT count(*)::text n FROM com_b2b_orders o JOIN com_customers c ON c.id = o.customer_id WHERE c.customer_type IN ('Distributore','Grossista')`)).n)).toBe(0);
    evidence.distributors = v;
  });
});
