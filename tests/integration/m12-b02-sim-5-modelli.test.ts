import { writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadBalance } from '@olive/balance/v3522';
import { drainDue, many, one, v3522, V3522_ENGINE_VERSION, type Pool } from '@olive/database';
import { VirtualClock } from '@olive/simulation';
import { bulkOilPrice, cultivarHarvestWindows, plantsPerHa, recommendedKgPerPlant, tableSemiPrice } from '@olive/simulation/v3522';
import { freshDatabase, auth, uniqueEmail } from './helpers';

/**
 * M12-B02 — Collaudo economico integrato: 5 modelli d'impresa × 3 annate consecutive, condizioni starter ufficiali (250.000 €
 * e 10 ha gratuiti per ciascuno, anche per chi non coltiva), CLIMA SINTETICO DI TEST, mercato NPC sperimentale alpha
 * (k = 1, f = 0,10, m = 1 approvati; λ = λ_semi = 1 sperimentali, DEC-246 B e DEC-244), prezzo dello sfuso conforme al
 * Master (DEC-242). Nessuna fixture economica, nessun finanziamento, sedi in affitto, Balance invariato.
 * Giocatore simulato razionale (non ottimizzato): acquista solo ciò che capacità residua nella finestra, spazio libero e
 * liquidità (al netto di una riserva per i costi fissi) consentono; riavvia la coda dopo ogni incasso; vende per gruppo.
 *  PO  agricoltore puro da olio       Coratina I  IT-CORATINA-02  vende olive fresche
 *  PM  agricoltore puro da mensa      Nocellara T IT-NOCELLARA-02 raccolta mensa nella finestra, vende olive fresche da mensa
 *  FR  frantoio indipendente          Coratina    IT-CORATINA-04  non coltiva; FR + 4 inox in affitto; compra, molisce, vende sfuso
 *  ST  stabilimento mensa indipendente Nocellara  IT-NOCELLARA-03 non coltiva; CR + 3 blocchi silos; compra, campagne GR, vende semilavorati
 *  IN  azienda integrata              Coratina I  IT-CORATINA-03  coltiva, FR + 4 inox; molisce il proprio raccolto e integra con acquisti NPC
 */
const reg = loadBalance(); const S = reg.param<number>('clock.season_real_h');
// M12-B03: esecuzione parametrica per la sensibilità P0-12 (solo scenari sperimentali, nessun effetto sul Balance)
const OVERRIDE = JSON.parse(process.env.SIM_PARAMS ?? '{}') as Record<string, number>;
const SEASONS = Number(process.env.SIM_SEASONS ?? 3); const OUT = process.env.SIM_OUT ?? join(tmpdir(), 'M12_sim_5_modelli.json'); // i documenti B02/B03 si rigenerano con SIM_OUT esplicito
const ONLY = process.env.SIM_MODELS ? new Set(process.env.SIM_MODELS.split(',')) : null;
const cashMin: Record<string, number> = {};
const epoch = new Date('2026-11-30T00:00:00.000Z'); const H = 3_600_000;
let pool: Pool; let worldId: string;
let app: Awaited<ReturnType<typeof import('@olive/api').buildApp>>['app'];
const clock = new VirtualClock(new Date(epoch.getTime() + 0.25 * H), { allowVirtual: true });
let seq = 0; const key = () => `sim5-${Date.now()}-${++seq}-abcdef`;
const at = (h: number) => new Date(epoch.getTime() + h * H);
const hNow = () => (clock.now().getTime() - epoch.getTime()) / H;
const goTo = async (h: number) => { for (let t = hNow(); t < h;) { t = Math.min(h, t + 6); for (let i = 0; i < 4000; i++) { const r = await drainDue(pool, v3522.handlersV3522({}), { workerId: 'w-sim5', now: at(t), leaseSeconds: 60, engineVersion: V3522_ENGINE_VERSION }); if (r.processed === 0) break; } clock.set(at(t));
  for (const c of cos) { const b = Number((await one<{ b: string }>(pool, `SELECT coalesce(sum(balance),0)::text AS b FROM accounts WHERE company_id = $1 AND code = '1000'`, [c.companyId])).b); cashMin[c.name] = Math.min(cashMin[c.name] ?? Infinity, b); } } };
type Model = 'PO' | 'PM' | 'FR' | 'ST' | 'IN';
interface Co { name: Model; label: string; cultivar: string; tech: 'T' | 'I'; district: string; token: string; companyId: string; plotId: string; siteId: string | null; ha: number; farms: boolean; family: 'FR' | 'CR' | null; notes: string[] }
const cos: Co[] = [];
const note = (c: Co, m: string) => { if (!c.notes.includes(m)) c.notes.push(m); };
const post = (c: Co, url: string, payload: unknown, k: string | null = key()) => app.inject({ method: 'POST', url, headers: auth(c.token, k ? { 'idempotency-key': k } : {}), payload: payload as Record<string, unknown> });
const get = (c: Co, url: string) => app.inject({ method: 'GET', url, headers: auth(c.token) });
const acct = async (c: Co, like: string) => Number((await one<{ b: string }>(pool, `SELECT coalesce(sum(balance),0)::text AS b FROM accounts WHERE company_id = $1 AND code LIKE $2`, [c.companyId, like])).b);
const errCode = (e: unknown) => (e as { details?: { reason?: string } }).details?.reason ?? (e as Error).message;
const RESERVE = 15_000; // riserva di cassa per canoni e costi fissi (scelta del giocatore simulato, non un parametro di gioco)
const report: Record<string, { label: string; seasons: Array<Record<string, unknown>> }> = {};
const flows: Record<string, { bought: number; boughtEur: number; harvested: number }> = {};
const decisions: Array<Record<string, unknown>> = [];

beforeAll(async () => {
  ({ pool } = await freshDatabase('2026-11-23T00:00:00.000Z', { recurring: false }));
  worldId = await v3522.createWorldV3522(pool, { name: 'Mondo alpha 5 modelli', epochAt: epoch, seed: 'alpha-sim5', clockMode: 'virtual', climateMode: 'synthetic_test' });
  await v3522.enableAlphaMarket(pool, worldId, process.env.SIM_SCENARIO ?? 'base', OVERRIDE);
  const { configFromEnv, buildApp } = await import('@olive/api');
  ({ app } = await buildApp({ pool, clock, config: { ...configFromEnv({ NODE_ENV: 'test', API_ENGINE: '3.5.22' }), defaultWorldName: 'Mondo alpha 5 modelli', sessionTtlHours: 24 * 90 }, disableOutboxPolling: true }));
  const defs: Array<Omit<Co, 'token' | 'companyId' | 'plotId' | 'siteId' | 'ha' | 'notes'>> = [
    { name: 'PO', label: 'Agricoltore puro da olio', cultivar: 'Coratina', tech: 'I', district: 'IT-CORATINA-02', farms: true, family: null },
    { name: 'PM', label: 'Agricoltore puro da mensa', cultivar: 'Nocellara', tech: 'T', district: 'IT-NOCELLARA-02', farms: true, family: null },
    { name: 'FR', label: 'Frantoio indipendente', cultivar: 'Coratina', tech: 'I', district: 'IT-CORATINA-04', farms: false, family: 'FR' },
    { name: 'ST', label: 'Stabilimento mensa indipendente', cultivar: 'Nocellara', tech: 'T', district: 'IT-NOCELLARA-03', farms: false, family: 'CR' },
    { name: 'IN', label: 'Azienda integrata', cultivar: 'Coratina', tech: 'I', district: 'IT-CORATINA-03', farms: true, family: 'FR' },
  ];
  for (const s of defs.filter((d) => !ONLY || ONLY.has(d.name))) {
    const r = await app.inject({ method: 'POST', url: '/api/v1/auth/register', payload: { email: uniqueEmail('sim5'), password: 'password-sicura-123', displayName: `Modello ${s.name}`, timezone: 'Europe/Rome' } });
    const b = r.json() as { token: string; user: { id: string } };
    await app.inject({ method: 'POST', url: '/api/v1/companies', headers: auth(b.token), payload: { name: `Sim5 ${s.name} ${Math.random().toString(36).slice(2, 6)}` } });
    expect((await app.inject({ method: 'POST', url: '/api/v1/onboarding/starter', headers: auth(b.token), payload: { districtId: s.district, cultivar: s.cultivar, tech: s.tech } })).statusCode).toBe(201);
    const companyId = (await one<{ id: string }>(pool, 'SELECT company_id AS id FROM company_members WHERE user_id = $1', [b.user.id])).id;
    const plot = await one<{ id: string; ha: string }>(pool, 'SELECT id, ha::text FROM agri_plots WHERE company_id = $1', [companyId]);
    const c: Co = { ...s, token: b.token, companyId, plotId: plot.id, siteId: null, ha: Number(plot.ha), notes: [] };
    if (s.family) {
      const x = await post(c, '/api/v1/industry/sites/rent', { districtId: s.district, level: 1 }); expect(x.statusCode, x.body).toBe(201); c.siteId = (x.json() as { siteId: string }).siteId;
      const buys = s.family === 'FR' ? [['machines', { family: 'FR', level: 1 }], ...Array(4).fill(['tanks', { kind: 'inox', level: 1 }])] : [['machines', { family: 'CR', level: 1 }], ...Array(3).fill(['tanks', { kind: 'silo_block', level: 1 }])];
      for (const [k, body] of buys as Array<[string, unknown]>) { const y = await post(c, `/api/v1/industry/sites/${c.siteId}/${k}`, body); expect(y.statusCode, y.body).toBe(201); }
    }
    cos.push(c); report[c.name] = { label: c.label, seasons: [] };
  }
}, 600_000);
afterAll(async () => { await app?.close(); await pool?.end(); });

/** Programma colturale di riferimento: ordini dei materiali per tutte le aziende, consegna, poi trattamenti e irrigazione. */
async function farmProgram(list: Co[], h0: number) {
  const plants = (c: Co) => Math.round(c.ha * plantsPerHa(reg, c.tech));
  const order = async (c: Co, f: number) => { for (const sku of ['CO01', 'CO02', 'CO03', 'CO04']) { const o = await post(c, '/api/v1/agronomy/materials/orders', { districtId: c.district, sku, qtyKg: Math.ceil(f * plants(c) * recommendedKgPerPlant(reg, c.cultivar, c.tech, sku)), supplierTier: 'locale' }); if (o.statusCode !== 201) note(c, `ordine ${sku}: ${o.statusCode}`); } };
  const treat = (c: Co) => app.inject({ method: 'POST', url: '/api/v1/agronomy/operations', headers: auth(c.token, { 'idempotency-key': key() }), payload: { kind: 'treatment', request: { districtId: c.district, plotIds: [c.plotId], mode: 'ct', ctTier: 'M', passes: ['CO01', 'CO02_A', 'CO02_B', 'CO03', 'CO04_A', 'CO04_B'].map((passId) => ({ passId })) }, acceptPartial: true } });
  for (const c of list) await order(c, 1);
  await goTo(hNow() + 1); // consegna locale dei materiali prima dei trattamenti (in B01 i trattamenti partivano prima: NO_STOCK)
  const retry: Co[] = [];
  for (const c of list) { const t = await treat(c); if (t.statusCode === 201) continue; if (t.body.includes('NO_STOCK')) retry.push(c); else note(c, `trattamenti: ${t.body.slice(0, 140)}`); }
  if (retry.length) { // la dose effettiva (età, carico) supera la raccomandazione per pianta: il giocatore integra e riprova
    for (const c of retry) await order(c, 0.5);
    await goTo(hNow() + 1);
    for (const c of retry) { const t = await treat(c); note(c, `annata ${Math.floor(h0 / S) + 1}: materiali integrati (+50%) dopo NO_STOCK, trattamenti ${t.statusCode === 201 ? 'autorizzati' : t.body.slice(0, 120)}`); }
  }
  for (const c of list) {
    if (process.env.SIM_FARM === 'no_irrigation') continue; // M12-B03: variante «agricoltore a basso impegno» (solo nutrizione)
    const ir = await post(c, `/api/v1/agronomy/plots/${c.plotId}/irrigation`, {}); if (![201, 200, 409].includes(ir.statusCode)) note(c, `irrigazione ${ir.statusCode}`);
    await app.inject({ method: 'PUT', url: `/api/v1/agronomy/plots/${c.plotId}/irrigation/policy`, headers: auth(c.token), payload: { policy: 'quality', budgetEurSeason: '20000' } });
  }
}
async function harvest(c: Co) {
  const table = c.name === 'PM';
  const request = table ? { districtId: c.district, plotIds: [c.plotId], method: 'manual', destination: 'table', mode: 'own', workers: 40 } : { districtId: c.district, plotIds: [c.plotId], method: 'shaker', destination: 'oil', mode: 'ct' };
  const r = await app.inject({ method: 'POST', url: '/api/v1/agronomy/operations', headers: auth(c.token, { 'idempotency-key': key() }), payload: { kind: 'harvest', request, acceptPartial: true } });
  if (r.statusCode !== 201) note(c, `raccolta: ${r.body.slice(0, 140)}`);
}
async function deliverOwn(c: Co) {
  const f = (await get(c, '/api/v1/agronomy/harvest/fresh')).json() as { lots: Array<{ id: string }> };
  for (const l of f.lots) { const r = await post(c, '/api/v1/agronomy/harvest/deliveries', { destination: 'own_facility', lotIds: [l.id] }, null); if (r.statusCode !== 200) note(c, `conferimento: ${(r.json() as { error: { message: string } }).error.message.slice(0, 100)}`); }
}
/** Acquisto razionale: min(riserva NPC, capacità residua nella finestra − coda, spazio libero, liquidità − riserva). */
async function rationalBuy(c: Co) {
  if (!c.siteId || !c.family) return;
  const product = c.family === 'FR' ? 'fresh_oil' : 'fresh_table';
  const cats = product === 'fresh_oil' ? ['oil'] : ['table_large', 'table_medium', 'table_small'];
  for (const category of cats) {
    let q: { quote: { avgEurKg: string; poolRemainingKg: number; processing: { ratePerRealH: number; queueKg: number; windowLeftH: number; processEurPerKg: string; ownCashEur: string } } };
    try { q = await v3522.npcBuy(pool, { worldId, companyId: c.companyId, siteId: c.siteId, product, ...(product === 'fresh_table' ? { category } : {}), kg: 100, idempotencyKey: 'q', now: clock.now(), commit: false }) as never; }
    catch (e) { note(c, `preventivo acquisto: ${errCode(e)}`); return; }
    const p = q.quote.processing; const unit = Number(q.quote.avgEurKg) * 1.25 + Number(p.processEurPerKg) + 0.01;
    const capKg = c.family === 'FR' ? p.ratePerRealH * p.windowLeftH - p.queueKg : Infinity;
    let spaceKg: number;
    if (c.family === 'FR') { // spazio inox libero in litri → kg d'olive
      const free = await one<{ l: string }>(pool, `SELECT coalesce(sum(s.capacity - coalesce((SELECT sum(quantity) FROM inventory_lots x WHERE x.location_id = s.id AND x.status = 'available'),0) - coalesce((SELECT sum(quantity) FROM ind_space_reservations r WHERE r.location_id = s.id AND r.state = 'active'),0)),0)::text AS l FROM storage_locations s WHERE s.company_id = $1 AND s.type = 'inox_tank'`, [c.companyId]);
      spaceKg = Number(free.l) * 0.916 / 0.22 * 0.9;
    } else { // capienza libera dei silos per calibro (vasche vuote o in riempimento dello stesso calibro, senza campagna nell'annata)
      const m = (await get(c, `/api/v1/industry/sites/${c.siteId}/silos`)).json() as { seasonNo: number; tanks: Array<{ calibre: string | null; status: string; capacityKg: number; kg: number; pendingKg: number; campaignSeason: number | null }> };
      const free = m.tanks.filter((t) => (t.status === 'empty' || (t.status === 'filling' && t.calibre === category)) && (t.campaignSeason ?? 0) < m.seasonNo).reduce((s, t) => s + t.capacityKg - t.kg - t.pendingKg, 0);
      spaceKg = free / Math.max(1, cats.length - cats.indexOf(category)); // lascia spazio agli altri calibri
    }
    const cashKg = (Number(p.ownCashEur) - RESERVE) / unit;
    let kg = Math.floor(Math.min(q.quote.poolRemainingKg, capKg, spaceKg, cashKg) / 500) * 500;
    let limit = [['riserva NPC', q.quote.poolRemainingKg], ['capacità nella finestra', capKg], ['spazio di stoccaggio', spaceKg], ['liquidità', cashKg]].sort((x, y) => Number(x[1]) - Number(y[1]))[0]![0] as string;
    // M12-B03: il giocatore razionale non compra oltre il punto in cui il prezzo marginale supera il valore netto atteso
    // dell'output per kg di olive (sfuso a Q95 o semilavorato GR alla resa seed, al netto della lavorazione), con 10% di prudenza
    const breakeven = 0.9 * (c.family === 'FR'
      ? bulkOilPrice(reg, c.cultivar, 95)!.pBaseEurL.toNumber() * 0.22 / 0.916 - Number(p.processEurPerKg)
      : tableSemiPrice(reg, 'Nocellara', 'GR', 'intere')!.pRefEurKg.toNumber() * 0.9 - reg.param<number>('mensa.methods.GR.process_eur_kg') - Number(p.processEurPerKg));
    const goods = async (x: number) => (x <= 0 ? 0 : Number(((await v3522.npcBuy(pool, { worldId, companyId: c.companyId, siteId: c.siteId!, product, ...(product === 'fresh_table' ? { category } : {}), kg: x, idempotencyKey: 'q', now: clock.now(), commit: false })) as { quote: { goodsEur: string } }).quote.goodsEur));
    const marginal = async (x: number) => (await goods(x) - await goods(x - 500)) / 500;
    if (kg >= 500 && await marginal(kg) > breakeven) {
      let lo = 0, hi = kg; // ricerca dicotomica sul prezzo marginale (multipli di 500 kg)
      while (hi - lo > 500) { const mid = Math.floor((lo + hi) / 1000) * 500; if (mid <= lo) break; if (await marginal(mid) <= breakeven) lo = mid; else hi = mid; }
      kg = lo; limit = 'prezzo marginale oltre il pareggio';
    }
    decisions.push({ co: c.name, h: Math.round(hNow() * 10) / 10, category, kg, limit, breakeven: Math.round(breakeven * 1000) / 1000, poolKg: Math.round(q.quote.poolRemainingKg), capKg: Number.isFinite(capKg) ? Math.round(capKg) : null, spaceKg: Math.round(spaceKg), cashKg: Math.round(cashKg) });
    if (kg < 500) continue;
    try {
      const r = await v3522.npcBuy(pool, { worldId, companyId: c.companyId, siteId: c.siteId, product, ...(product === 'fresh_table' ? { category } : {}), kg, idempotencyKey: key(), now: clock.now(), commit: true }) as { goodsEur: string; freightEur: string };
      flows[c.name]!.bought += kg; flows[c.name]!.boughtEur += Number(r.goodsEur) + Number(r.freightEur);
    } catch (e) { note(c, `acquisto: ${errCode(e)}`); }
  }
}
async function sellAll(c: Co, opts: { keepFresh?: boolean } = {}) {
  const v = await v3522.npcMarketView(pool, worldId, c.companyId, clock.now());
  const groups = new Map<string, number>();
  for (const l of v.sellable) if (!l.blocked && l.product && !(opts.keepFresh && l.product.startsWith('fresh'))) groups.set(l.groupKey, (groups.get(l.groupKey) ?? 0) + l.freeQty);
  for (const l of v.sellable) if (l.blocked) note(c, `invendibile: ${l.blocked}`);
  for (const [g, qty] of groups) {
    const head = v.sellable.find((l) => l.groupKey === g)!;
    const dp = v.demand.find((d) => d.districtId === head.districtId && d.product === head.product);
    const q = Math.floor(Math.min(qty, dp ? dp.remaining : qty) * 1000) / 1000;
    if (q <= 0) { if (dp && dp.remaining < 1) note(c, `domanda NPC esaurita per ${head.product}`); continue; }
    try { const r = await v3522.npcSellBatch(pool, { worldId, companyId: c.companyId, groupKey: g, quantity: q, idempotencyKey: key(), now: clock.now(), commit: true }) as { sold: number; lines: Array<{ ok: boolean; error?: string }> }; for (const x of r.lines) if (!x.ok) note(c, `vendita lotto: ${x.error?.replace(/[\d.]+/g, '#')}`); if (r.sold < q - 1e-3) note(c, `vendita parziale ${head.product}`); }
    catch (e) { note(c, `vendita: ${errCode(e)}`); }
  }
  if (c.siteId) await post(c, `/api/v1/industry/sites/${c.siteId}/queue/resume`, {}, null); // il giocatore riavvia la coda dopo gli incassi
}
async function campaigns(c: Co) {
  if (c.family !== 'CR' || !c.siteId) return;
  for (const cal of ['large', 'medium', 'small']) {
    const pv = (await post(c, `/api/v1/industry/sites/${c.siteId}/campaigns/preview`, { method: 'GR', cultivar: 'Nocellara', calibre: cal, tankCount: 18 }, null)).json() as { quote: { kg: number; costEur: string } | null; availableTanks: number; blocked: string | null };
    if (!pv.quote || pv.availableTanks === 0) continue;
    const r = await post(c, `/api/v1/industry/sites/${c.siteId}/campaigns`, { method: 'GR', cultivar: 'Nocellara', calibre: cal, tankCount: pv.availableTanks });
    if (r.statusCode !== 201) note(c, `campagna ${cal}: ${r.body.slice(0, 120)}`);
  }
}

// ------------------------------------------------------------------------------------------------ misure per annata
async function seasonMeasures(c: Co, s: number, startCash: number, startCapex: number) {
  const from = at((s - 1) * S); const to = at(s * S + 0.5);
  const st = (await get(c, `/api/v1/finance/statements?season=${s}`)).json() as { incomeStatement: Record<string, string>; balanceSheet: { assets: Record<string, string>; liabilities: Record<string, string>; equity: Record<string, string>; balanced: boolean }; cashFlow: Record<string, string> };
  const byAcct = await many<{ code: string; net: string }>(pool, `SELECT a.code, sum(l.debit - l.credit)::text AS net FROM journal_lines l JOIN journal_entries e ON e.id = l.entry_id JOIN accounts a ON a.id = l.account_id
    WHERE e.company_id = $1 AND e.effective_at >= $2 AND e.effective_at < $3 AND (a.code LIKE '4%' OR a.code LIKE '5%') GROUP BY 1 ORDER BY 1`, [c.companyId, from, to]);
  const cashOut = await many<{ nature: string; eur: string }>(pool, `SELECT split_part(e.event_id, ':', 1) AS nature, sum(l.credit - l.debit)::text AS eur FROM journal_lines l JOIN journal_entries e ON e.id = l.entry_id JOIN accounts a ON a.id = l.account_id
    WHERE e.company_id = $1 AND e.effective_at >= $2 AND e.effective_at < $3 AND a.code = '1000' GROUP BY 1 HAVING sum(l.credit - l.debit) <> 0 ORDER BY 2 DESC`, [c.companyId, from, to]);
  const trades = await many<{ side: string; product: string; q: string; eur: string }>(pool, `SELECT side, product, sum(quantity)::text AS q, sum(goods_eur + coalesce(freight_eur,0))::text AS eur FROM alpha_npc_trades WHERE company_id = $1 AND season_no = $2 GROUP BY 1,2`, [c.companyId, s]);
  const jobs = await many<{ family: string; status: string; kg: string; busy: string; blocked: string | null }>(pool, `SELECT family, status, sum(quantity)::text AS kg, coalesce(sum(extract(epoch FROM (least(end_at, $3) - greatest(start_at, $2))) / 3600) FILTER (WHERE start_at IS NOT NULL AND end_at > $2 AND start_at < $3), 0)::text AS busy, max(blocked_reason) AS blocked
    FROM ind_jobs WHERE company_id = $1 AND kind IN ('cr','fr') AND (end_at IS NULL OR end_at >= $2) AND queued_at < $3 GROUP BY 1,2`, [c.companyId, from, to]);
  const milled = await one<{ kg: string; l: string }>(pool, `SELECT coalesce(sum(j.quantity),0)::text AS kg, coalesce((SELECT sum(m.quantity) FROM stock_movements m JOIN inventory_lots ol ON ol.id = m.lot_id WHERE m.company_id = $1 AND m.movement_type = 'produce' AND ol.product_code = 'OIL' AND m.created_at >= $2 AND m.created_at < $3),0)::text AS l
    FROM ind_jobs j WHERE j.company_id = $1 AND j.kind = 'fr' AND j.status = 'completed' AND j.end_at >= $2 AND j.end_at < $3`, [c.companyId, from, to]);
  const camp = await one<{ kg: string; out: string }>(pool, `SELECT coalesce(sum(kg),0)::text AS kg, coalesce((SELECT sum(m.quantity) FROM stock_movements m WHERE m.company_id = $1 AND m.movement_type = 'produce' AND m.event_id LIKE 'ind-campaign:%' AND m.created_at >= $2 AND m.created_at < $3),0)::text AS out FROM ind_campaigns WHERE company_id = $1 AND started_at >= $2 AND started_at < $3`, [c.companyId, from, to]);
  const tr = await one<{ kg: string; rej: string; w: string }>(pool, `SELECT coalesce(sum(kg),0)::text AS kg, coalesce(sum(reject),0)::text AS rej, coalesce(sum(weight_g * kg) / nullif(sum(kg),0),0)::text AS w FROM agri_harvest_tranches WHERE plot_id = $1 AND season_no = $2`, [c.plotId, s]);
  const inv = await many<{ product_code: string; unit: string; qty: string; eur: string; q: string }>(pool, `SELECT product_code, unit, sum(quantity)::text AS qty, sum(book_value)::text AS eur, round(sum(quality_score * quantity) / nullif(sum(quantity),0), 2)::text AS q FROM inventory_lots WHERE company_id = $1 AND status = 'available' AND quantity > 0 AND product_code IN ('FRESH_OLIVES','OIL','TABLE_OLIVES') GROUP BY 1,2`, [c.companyId]);
  const scrap = await one<{ kg: string; eur: string }>(pool, `SELECT coalesce(-sum(quantity),0)::text AS kg, coalesce(-sum(value),0)::text AS eur FROM stock_movements WHERE company_id = $1 AND movement_type = 'scrap' AND created_at >= $2 AND created_at < $3`, [c.companyId, from, to]);
  const dem = await many<{ product: string; d0: string; rem: string; unit: string; basis: string }>(pool, `SELECT product, d0::text, remaining::text AS rem, unit, basis FROM alpha_npc_demand_pools WHERE world_id = $1 AND district_id = $2 AND season_no = $3`, [worldId, c.district, s]);
  const off = await many<{ product: string; o0: string; rem: string }>(pool, `SELECT product, o0_kg::text AS o0, remaining_kg::text AS rem FROM alpha_npc_offer_pools WHERE company_id = $1 AND season_no = $2`, [c.companyId, s]);
  const recon = ((await get(c, '/api/v1/finance/reconciliation')).json() as { checks: Array<{ ok: boolean; key?: string; label?: string }> }).checks;
  const capacityH = c.family ? S : 0; const busyH = jobs.reduce((x, j) => x + Number(j.busy), 0);
  const A = st.balanceSheet.assets; const Lb = st.balanceSheet.liabilities; const I = st.incomeStatement;
  const r2 = (x: number) => Math.round(x * 100) / 100;
  const net = (codes: string[]) => r2(byAcct.filter((a) => codes.includes(a.code)).reduce((x, a) => x + Number(a.net), 0));
  const capexNow = await acct(c, '15%');
  return {
    season: s, cashStart: r2(startCash), cashEnd: r2(await acct(c, '1000')), investmentsEur: r2(capexNow - startCapex),
    boughtKg: Math.round(flows[c.name]!.bought), boughtEur: r2(flows[c.name]!.boughtEur), harvestedKg: Math.round(Number(tr.kg)), avgFruitWeightG: r2(Number(tr.w)), rejectKg: Math.round(Number(tr.rej)),
    milledKg: Math.round(Number(milled.kg)), oilL: Math.round(Number(milled.l)), oilYieldLkg: Number(milled.kg) > 0 ? Math.round(Number(milled.l) / Number(milled.kg) * 10000) / 10000 : null,
    campaignKg: Math.round(Number(camp.kg)), semiOutKg: Math.round(Number(camp.out)), tableYield: Number(camp.kg) > 0 ? r2(Number(camp.out) / Number(camp.kg)) : null,
    scrapKg: Math.round(Number(scrap.kg)), scrapEur: r2(Number(scrap.eur)),
    revenueByAccount: { '4000 agricoli': -net(['4000']), '4100 industriali': -net(['4100']), '4200 prodotti finiti': -net(['4200']) },
    cogs: net(['5000']), directCosts: net(['5100']), rent: net(['5200']), admin: net(['5300']), depreciation: net(['5600']), stockLosses: net(['5800']), financial: net(['5750']),
    cashOutByNature: Object.fromEntries(cashOut.map((x) => [x.nature, r2(Number(x.eur))])),
    income: { revenue: I.operatingRevenue, cogs: I.cogs, grossMargin: I.grossMargin, operatingCosts: I.operatingCosts, ebitda: I.ebitda, depreciation: I.depreciation, netResult: I.netResult },
    equityEur: Number(st.balanceSheet.equity.total), totalAssetsEur: Number(A.total), fixedNetEur: Number(A.fixedNet), liabilitiesEur: Number(Lb.total), tradePayablesEur: Number(Lb.tradePayables),
    inventoryBookEur: Number(A.inventory), receivablesEur: Number(A.receivables), operatingCashFlowEur: Number(st.cashFlow.operating), investingCashFlowEur: Number(st.cashFlow.investing), cashMinEur: r2(cashMin[c.name] ?? 0),
    workingCapitalEur: r2(Number(A.currentTotal) - (Number(Lb.tradePayables) + Number(Lb.taxPayables) + Number(Lb.commissionPayables ?? 0) + Number(Lb.other ?? 0))), balanced: st.balanceSheet.balanced,
    inventoryEnd: inv.map((x) => ({ product: x.product_code, qty: Math.round(Number(x.qty)), unit: x.unit, eur: r2(Number(x.eur)), q: Number(x.q) })),
    capacity: c.family ? { family: c.family, busyRealH: r2(busyH), availableRealH: capacityH, utilization: r2(busyH / capacityH), jobs: jobs.map((j) => ({ status: j.status, kg: Math.round(Number(j.kg)), blocked: j.blocked })) } : null,
    npcDemand: dem.map((d) => ({ product: d.product, basis: d.basis, d0: Math.round(Number(d.d0)), consumed: Math.round(Number(d.d0) - Number(d.rem)), remaining: Math.round(Number(d.rem)), unit: d.unit })),
    npcOffer: off.map((o) => ({ product: o.product, o0Kg: Math.round(Number(o.o0)), consumedKg: Math.round(Number(o.o0) - Number(o.rem)) })),
    npcTrades: trades.map((t) => ({ side: t.side, product: t.product, qty: Math.round(Number(t.q)), eur: r2(Number(t.eur)), avg: Number(t.q) > 0 ? Math.round(Number(t.eur) / Number(t.q) * 10000) / 10000 : null })),
    reconciliation: recon.every((x) => x.ok), failedChecks: recon.filter((x) => !x.ok),
  };
}

describe('M12-B02 — collaudo economico: 5 modelli × 3 annate', () => {
  it('ciclo completo con il mercato NPC sperimentale corretto', async () => {
    const winOil = cultivarHarvestWindows(reg, 'Coratina').oil; const winTab = cultivarHarvestWindows(reg, 'Nocellara').table!;
    for (let s = 1; s <= SEASONS; s++) {
      const h0 = (s - 1) * S;
      const start: Record<string, { cash: number; capex: number }> = {};
      for (const c of cos) cashMin[c.name] = Infinity;
      for (const c of cos) { start[c.name] = { cash: await acct(c, '1000'), capex: await acct(c, '15%') }; flows[c.name] = { bought: 0, boughtEur: 0, harvested: 0 }; }
      for (const c of cos) await sellAll(c); // giacenze dell'annata precedente (lavorazioni concluse a cavallo dell'annata)
      if (process.env.SIM_FARM !== 'none') await farmProgram(cos.filter((c) => c.farms), h0);
      // mensa: raccolta e acquisti nella finestra mensa
      await goTo(h0 + winTab[0] + 1);
      for (const c of cos) if (c.name === 'PM') await harvest(c);
      // M12-B06 (N2): SIM_ST_POLICY=pronta → lo stabilimento avvia la campagna appena la crivellatura riempie le vasche
      // (controllo orario nelle 4 h successive all'acquisto) invece di attendere la fine della finestra; stessa regola, solo diversa gestione
      const prompt = process.env.SIM_ST_POLICY === 'pronta';
      for (const h of [winTab[0] + 2, winTab[0] + 14, winTab[0] + 26]) {
        await goTo(h0 + h); for (const c of cos) if (c.name === 'ST') { await sellAll(c); await rationalBuy(c); } for (const c of cos) if (c.name === 'PM') await sellAll(c);
        if (prompt) for (let k = 1; k <= 4; k++) { await goTo(h0 + h + k); for (const c of cos) if (c.name === 'ST') await campaigns(c); } // ogni ora finché la crivellatura riempie le vasche
      }
      await goTo(h0 + winTab[1] - 1);
      for (const c of cos) if (c.name === 'ST') { await rationalBuy(c); }
      await goTo(h0 + winTab[1] + 0.5);
      for (const c of cos) if (c.name === 'ST') await campaigns(c);
      for (const c of cos) if (c.name === 'PM') await sellAll(c);
      // olio: raccolta, conferimento, acquisti e vendite nella finestra da olio
      await goTo(h0 + winOil[0] - 2);
      for (const c of cos) if (c.farms && c.name !== 'PM') await harvest(c);
      for (const h of [winOil[0] + 2, winOil[0] + 12, winOil[0] + 24, winOil[0] + 36, Math.min(winOil[1], S) - 1]) {
        await goTo(h0 + h);
        for (const c of cos) {
          if (c.name === 'IN') await deliverOwn(c); // l'integrata molisce il proprio raccolto: conferisce prima di vendere
          if (c.name !== 'PM') await sellAll(c, { keepFresh: c.name === 'IN' }); // vende (libera serbatoi e cassa), poi acquista
          if (c.name === 'FR' || c.name === 'IN') await rationalBuy(c);
        }
      }
      await goTo(h0 + S - 0.5);
      for (const c of cos) { if (c.name === 'IN') await deliverOwn(c); await sellAll(c); }
      await goTo(h0 + S + 0.5); // chiusura dell'annata
      for (const c of cos) report[c.name]!.seasons.push(await seasonMeasures(c, s, start[c.name]!.cash, start[c.name]!.capex));
    }
    // coda: lavorazioni e campagne dell'ultima annata completate e vendute nella quarta (fuori dal confronto per annata)
    await goTo(SEASONS * S + 80); for (const c of cos) await sellAll(c); await goTo(SEASONS * S + 100);
    const tail = Object.fromEntries(await Promise.all(cos.map(async (c) => [c.name, { cash: await acct(c, '1000'), inventory: await many(pool, `SELECT product_code, round(sum(quantity),1)::text AS qty, round(sum(book_value),2)::text AS eur FROM inventory_lots WHERE company_id = $1 AND status = 'available' AND quantity > 0 AND product_code IN ('FRESH_OLIVES','OIL','TABLE_OLIVES') GROUP BY 1`, [c.companyId]) }])));
    const notes = Object.fromEntries(cos.map((c) => [c.name, c.notes]));
    writeFileSync(OUT, JSON.stringify({ generatedBy: 'tests/integration/m12-b02-sim-5-modelli.test.ts', balance: reg.version, climate: 'SINTETICO DI TEST', seasons: SEASONS, npcMarket: await v3522.alphaMarketParams(pool, worldId), override: OVERRIDE, stPolicy: process.env.SIM_ST_POLICY ?? 'fine_finestra', farmProgram: process.env.SIM_FARM ?? 'full', reservePolicyEur: RESERVE, report, purchaseDecisions: decisions, tailSeason4: tail, notes }, null, 1));
    for (const c of cos) for (const x of report[c.name]!.seasons as Array<{ reconciliation: boolean; balanced: boolean }>) { expect(x.reconciliation, c.name).toBe(true); expect(x.balanced, c.name).toBe(true); }
    if (ONLY || SEASONS < 3) return;
    type Sx = { campaignKg: number; harvestedKg: number; milledKg: number; npcTrades: Array<{ side: string; product: string; avg: number | null }> };
    const st = report.ST!.seasons as Sx[]; const fr = report.FR!.seasons as Sx[];
    expect(st[1]!.campaignKg, 'vasche riutilizzate dopo la vendita').toBeGreaterThan(0); expect(st[2]!.campaignKg).toBeGreaterThan(0);
    for (const x of st.slice(1)) { const t = x.npcTrades.find((y) => y.product === 'table_semi')!; expect(t).toBeTruthy(); expect(t.avg!).toBeLessThanOrEqual(3.8239 + 1e-6); }
    for (const x of fr) { expect(x.harvestedKg).toBe(0); expect(x.milledKg).toBeGreaterThan(0); } // il frantoio opera senza produzione agricola propria
  }, 3_600_000);
});
