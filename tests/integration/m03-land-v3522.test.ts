import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadBalance } from '@olive/balance/v3522';
import { many, maybeOne, one, v3522, type Pool } from '@olive/database';
import { VirtualClock } from '@olive/simulation';
import { freshDatabase, auth, uniqueEmail } from './helpers';

/**
 * M03-S01/S02 su PostgreSQL isolato: acquisto NPC atomico e idempotente, prezzo marginale e saturazione dal Balance,
 * limiti antitrust, concorrenza, nessuna doppia assegnazione, conservazione dello stato agronomico tra annate,
 * blocchi dei parametri mancanti, isolamento dei motori. I fixture SQL (ettari di altri giocatori) sono solo di test.
 */
const reg = loadBalance();
const epoch = new Date('2026-11-30T00:00:00.000Z');
let pool: Pool;
let app: Awaited<ReturnType<typeof import('@olive/api').buildApp>>['app'];
let worldId: string;
const clock = new VirtualClock(new Date('2026-12-01T10:00:00.000Z'), { allowVirtual: true });
const DISTRICT = 'IT-NOCELLARA-01';
const SKU = 'NOCELLARA-T-5-10';
let seq = 0;
const key = () => `m03-key-${Date.now()}-${++seq}-abcdef`;

interface Player { token: string; userId: string; companyId: string }
async function player(name: string, district = DISTRICT, cultivar = 'Nocellara'): Promise<Player> {
  const reg1 = await app.inject({ method: 'POST', url: '/api/v1/auth/register', payload: { email: uniqueEmail('m03'), password: 'password-sicura-123', displayName: name, timezone: 'Europe/Rome' } });
  const b = reg1.json() as { token: string; user: { id: string } };
  const c = await app.inject({ method: 'POST', url: '/api/v1/companies', headers: auth(b.token), payload: { name: `Azienda ${name} ${Math.random().toString(36).slice(2, 7)}` } });
  expect([200, 201]).toContain(c.statusCode);
  const s = await app.inject({ method: 'POST', url: '/api/v1/onboarding/starter', headers: auth(b.token), payload: { districtId: district, cultivar, tech: 'T' } });
  expect([200, 201]).toContain(s.statusCode);
  const companyId = (await one<{ id: string }>(pool, 'SELECT company_id AS id FROM company_members WHERE user_id = $1', [b.user.id])).id;
  return { token: b.token, userId: b.user.id, companyId };
}
const buy = (p: Player, body: Record<string, unknown>, k = key()) => app.inject({ method: 'POST', url: '/api/v1/land/purchases', headers: auth(p.token, { 'idempotency-key': k }), payload: body });
const cashOf = async (companyId: string) => (await one<{ b: string }>(pool, `SELECT balance::text AS b FROM accounts WHERE company_id = $1 AND code = '1000'`, [companyId])).b;

beforeAll(async () => {
  ({ pool } = await freshDatabase('2026-11-23T00:00:00.000Z', { recurring: false }));
  worldId = await v3522.createWorldV3522(pool, { name: 'Mondo 3.5.22 M03', epochAt: epoch, seed: 'm03', clockMode: 'virtual' });
  const { configFromEnv, buildApp } = await import('@olive/api');
  const config = { ...configFromEnv({ NODE_ENV: 'test', API_ENGINE: '3.5.22' }), defaultWorldName: 'Mondo 3.5.22 M03', sessionTtlHours: 24 };
  ({ app } = await buildApp({ pool, clock, config, disableOutboxPolling: true }));
});
afterAll(async () => { await app?.close(); await pool?.end(); });

describe('M03-S01 — letture dai dati reali del motore', () => {
  it('autenticazione e onboarding richiesti; il terreno starter gratuito è già assegnato (DEC-012)', async () => {
    for (const [m, u] of [['GET', '/api/v1/land/plots'], ['GET', '/api/v1/land/districts'], ['POST', '/api/v1/land/quote'], ['POST', '/api/v1/land/purchases'], ['GET', '/api/v1/agronomy/treatments'], ['GET', '/api/v1/agronomy/machines']] as const) {
      expect((await app.inject({ method: m, url: u })).statusCode, `${m} ${u}`).toBe(401);
    }
    const p = await player('Lettura');
    const plots = await app.inject({ method: 'GET', url: '/api/v1/land/plots', headers: auth(p.token) });
    const body = plots.json() as { plots: Array<{ origin: string; sku: string; purchaseAge: number }>; summary: { plots: number }; starterLand: { status: string; reason: string | null } };
    expect(body.plots).toHaveLength(1);
    expect(body.plots[0]).toMatchObject({ origin: 'starter_grant', sku: 'NOCELLARA-T-15-10', purchaseAge: 15 });
    expect(body.summary.plots).toBe(1);
    expect(body.starterLand.status).toBe('assigned');
    expect(body.starterLand.reason).toBeNull();
    expect((await one<{ n: string }>(pool, 'SELECT count(*)::text AS n FROM agri_plots WHERE company_id = $1', [p.companyId])).n).toBe('1');
  });

  it('48 distretti con saturazione e quota aziendale; catalogo del distretto con preventivi reali', async () => {
    const p = await player('Distretti');
    const d = (await app.inject({ method: 'GET', url: '/api/v1/land/districts', headers: auth(p.token) })).json() as { districts: Array<{ districtId: string; nominalHa: number; saturation: string; companyShare: string; purchasableSkuCount: number }> };
    expect(d.districts).toHaveLength(48);
    // DEC-012: il terreno starter gratuito concorre alla saturazione distrettuale e alla quota aziendale; gli altri distretti restano a zero
    const led = new Map((await many<{ district_id: string; controlled_ha: string }>(pool, 'SELECT district_id, controlled_ha::text FROM district_land_ledger WHERE world_id = $1', [worldId])).map((x) => [x.district_id, Number(x.controlled_ha)]));
    for (const x of d.districts) {
      const ha = led.get(x.districtId) ?? 0;
      expect(Number(x.saturation), x.districtId).toBeCloseTo(ha / x.nominalHa, 5);
      if (ha === 0) expect(x.saturation).toBe('0.000000');
    }
    const mine = d.districts.find((x) => x.districtId === DISTRICT)!;
    expect(Number(mine.companyShare)).toBeCloseTo(10 / mine.nominalHa, 5);
    expect(d.districts.filter((x) => x.companyShare !== '0.000000').map((x) => x.districtId)).toEqual([DISTRICT]);
    const c = (await app.inject({ method: 'GET', url: `/api/v1/land/districts/${DISTRICT}/catalog`, headers: auth(p.token) })).json() as { rows: Array<{ sku: string; purchasable: boolean; quote: { totalEur: string; priceEur: string; feeEur: string } }> };
    const nocSkus = reg.document.land.catalog.filter((s) => s.cultivar === 'Nocellara');
    expect(c.rows).toHaveLength(nocSkus.length);
    const row = c.rows.find((r) => r.sku === SKU)!;
    expect(row.quote.priceEur).toBe('145000.00');
    expect(row.quote.feeEur).toBe('2900.00');
    expect(row.quote.totalEur).toBe('147900.00');
    expect((await app.inject({ method: 'GET', url: '/api/v1/land/districts/NON-ESISTE-99/catalog', headers: auth(p.token) })).statusCode).toBe(404);
  });
});

describe('M03-S01 — acquisto atomico, prezzo marginale, saturazione', () => {
  it('acquisto: terreno, stato iniziale dal Balance, contatore, distretto e scrittura contabile in un’unica transazione', async () => {
    const p = await player('Acquisto');
    const k = key();
    const before = await cashOf(p.companyId);
    const r = await buy(p, { districtId: DISTRICT, sku: SKU }, k);
    expect(r.statusCode).toBe(201);
    const out = r.json() as { plotId: string; purchaseId: string; totalEur: string };
    expect(out.totalEur).toBe('147900.00');
    expect(await cashOf(p.companyId)).toBe((Number(before) - 147900).toFixed(2));
    const plot = await one<{ ha: string; district_id: string; origin: string; purchase_age: number }>(pool, 'SELECT ha::text, district_id, origin, purchase_age FROM agri_plots WHERE id = $1', [out.plotId]);
    expect(plot).toMatchObject({ ha: '10.0000', district_id: DISTRICT, origin: 'npc_purchase', purchase_age: 5 });
    const st = await one<{ health: string; fertility: string; reserves: string }>(pool, 'SELECT health::text, fertility::text, reserves::text FROM agri_plot_state WHERE plot_id = $1', [out.plotId]);
    expect(Number(st.health)).toBe(reg.param<number>('agriculture.biology.initial_health'));
    expect(Number(st.fertility)).toBe(reg.param<number>('agriculture.biology.initial_fertility'));
    expect(Number(st.reserves)).toBe(reg.param<number>('agriculture.biology.initial_reserves'));
    expect((await one<{ count: number }>(pool, 'SELECT count FROM land_sku_counters WHERE company_id = $1 AND sku = $2', [p.companyId, SKU])).count).toBe(1);
    // partita doppia: terreni (1500) = prezzo + fee, liquidità in uscita, quadratura
    const lines = await many<{ code: string; debit: string; credit: string }>(pool,
      `SELECT a.code, l.debit::text, l.credit::text FROM journal_lines l JOIN accounts a ON a.id = l.account_id JOIN journal_entries e ON e.id = l.entry_id WHERE e.company_id = $1 AND e.event_id = $2 ORDER BY a.code`, [p.companyId, `land-purchase:${out.purchaseId}`]);
    expect(lines).toEqual([{ code: '1000', debit: '0.00', credit: '147900.00' }, { code: '1500', debit: '147900.00', credit: '0.00' }]);
    expect((await one<{ n: string }>(pool, `SELECT (sum(debit) - sum(credit))::text AS n FROM journal_lines l JOIN journal_entries e ON e.id = l.entry_id WHERE e.company_id = $1`, [p.companyId])).n).toBe('0.00');
    // lettura: il terreno compare con età, piante e potenziale dal Balance
    const list = (await app.inject({ method: 'GET', url: '/api/v1/land/plots', headers: auth(p.token) })).json() as { plots: Array<{ origin: string; ha: string; plants: number; biologicalAge: number; potentialKg: string; matureKg: string }> };
    expect(list.plots).toHaveLength(2); // starter gratuito (DEC-012) + terreno acquistato
    expect(list.plots.find((x) => x.origin === 'npc_purchase')).toMatchObject({ ha: '10.0000', plants: 1500, biologicalAge: 5, potentialKg: '17500', matureKg: '70000' });
  });

  it('replay con la stessa chiave: nessun secondo terreno né secondo addebito; chiave riusata su altro SKU → errore', async () => {
    const p = await player('Idempotenza');
    const k = key();
    const a = await buy(p, { districtId: DISTRICT, sku: SKU }, k);
    const b = await buy(p, { districtId: DISTRICT, sku: SKU }, k);
    expect(a.statusCode).toBe(201);
    expect(b.statusCode).toBe(200);
    expect((b.json() as { plotId: string }).plotId).toBe((a.json() as { plotId: string }).plotId);
    expect((await one<{ n: string }>(pool, 'SELECT count(*)::text AS n FROM agri_plots WHERE company_id = $1', [p.companyId])).n).toBe('2'); // starter + un solo acquisto
    expect(await cashOf(p.companyId)).toBe('102100.00');
    const c = await buy(p, { districtId: DISTRICT, sku: 'NOCELLARA-T-5-5' }, k);
    expect(c.statusCode).toBe(409);
    expect(c.json()).toMatchObject({ error: { code: 'IDEMPOTENCY_KEY_REUSED' } });
    expect((await buy(p, { districtId: DISTRICT, sku: SKU }, '')).statusCode).toBe(422);
  });

  it('prezzo marginale crescente con il contatore e aderente alla formula; contatore mai ridotto', async () => {
    const p = await player('Marginale');
    const quoteOf = async (sku: string) => (await app.inject({ method: 'POST', url: '/api/v1/land/quote', headers: auth(p.token), payload: { districtId: DISTRICT, sku } })).json() as { quote: { priceEur: string; countBefore: number; totalEur: string } };
    const totals: number[] = [];
    for (let n = 0; n < 3; n++) {
      const q = await quoteOf('NOCELLARA-T-5-5');
      expect(q.quote.countBefore).toBe(n);
      expect(Number(q.quote.priceEur)).toBeCloseTo(72500 * Math.exp(0.06 * Math.pow(n, 2.5)), 0);
      totals.push(Number(q.quote.totalEur));
      if (n < 2) expect((await buy(p, { districtId: DISTRICT, sku: 'NOCELLARA-T-5-5', expectedTotalEur: q.quote.totalEur })).statusCode).toBe(201); // il terzo supererebbe la liquidità: solo preventivo
    }
    expect(totals[1]).toBeGreaterThan(totals[0]!);
    expect(totals[2]).toBeGreaterThan(totals[1]!);
    await expect(pool.query('UPDATE land_sku_counters SET count = 0 WHERE company_id = $1', [p.companyId])).rejects.toThrow(/non diminuisce/);
    // i contatori sono per SKU: un altro SKU parte da zero
    const other = await quoteOf(SKU);
    expect(other.quote.countBefore).toBe(0);
    expect(other.quote.priceEur).toBe('145000.00');
  });

  it('preventivo obsoleto: totale o token cambiati → QUOTE_EXPIRED senza addebiti', async () => {
    const p = await player('Obsoleto');
    const q = (await app.inject({ method: 'POST', url: '/api/v1/land/quote', headers: auth(p.token), payload: { districtId: DISTRICT, sku: 'NOCELLARA-T-5-5' } })).json() as { quote: { totalEur: string; quoteToken: string } };
    expect((await buy(p, { districtId: DISTRICT, sku: 'NOCELLARA-T-5-5', quoteToken: q.quote.quoteToken })).statusCode).toBe(201);
    const stale = await buy(p, { districtId: DISTRICT, sku: 'NOCELLARA-T-5-5', quoteToken: q.quote.quoteToken });
    expect(stale.statusCode).toBe(409);
    expect(stale.json()).toMatchObject({ error: { code: 'QUOTE_EXPIRED' } });
    const stale2 = await buy(p, { districtId: DISTRICT, sku: 'NOCELLARA-T-5-5', expectedTotalEur: q.quote.totalEur });
    expect(stale2.statusCode).toBe(409);
    expect((await one<{ n: string }>(pool, 'SELECT count(*)::text AS n FROM agri_plots WHERE company_id = $1', [p.companyId])).n).toBe('2'); // starter + un solo acquisto
  });

  it('saturazione distrettuale: oltre la soglia il prezzo cresce secondo exp(dc·(S−soglia)²) e S può superare 1', async () => {
    const p = await player('Saturazione');
    const d = reg.document.land.districts.find((x) => x.district_id === DISTRICT)!;
    // fixture di test: ettari controllati da altri giocatori
    await pool.query(`INSERT INTO district_land_ledger(world_id, district_id, controlled_ha) VALUES ($1,$2,$3) ON CONFLICT (world_id, district_id) DO UPDATE SET controlled_ha = EXCLUDED.controlled_ha`, [worldId, DISTRICT, d.ha_totali * 0.6]);
    const q = (await app.inject({ method: 'POST', url: '/api/v1/land/quote', headers: auth(p.token), payload: { districtId: DISTRICT, sku: SKU } })).json() as { quote: { saturationAfter: string; districtFactor: string; priceEur: string } };
    const s = (d.ha_totali * 0.6 + 10) / d.ha_totali;
    expect(Number(q.quote.saturationAfter)).toBeCloseTo(s, 5);
    expect(Number(q.quote.districtFactor)).toBeCloseTo(Math.exp(8 * (s - 0.5) ** 2), 6);
    expect(Number(q.quote.priceEur)).toBeGreaterThan(145000);
    await pool.query('UPDATE district_land_ledger SET controlled_ha = $3 WHERE world_id = $1 AND district_id = $2', [worldId, DISTRICT, d.ha_totali * 1.4]);
    const over = (await app.inject({ method: 'POST', url: '/api/v1/land/quote', headers: auth(p.token), payload: { districtId: DISTRICT, sku: SKU } })).json() as { quote: { saturationAfter: string; priceEur: string } };
    expect(Number(over.quote.saturationAfter)).toBeGreaterThan(1);
    expect(Number(over.quote.priceEur)).toBeGreaterThan(Number(q.quote.priceEur));
    await pool.query('UPDATE district_land_ledger SET controlled_ha = 0 WHERE world_id = $1 AND district_id = $2', [worldId, DISTRICT]);
  });

  it('limite antitrust aziendale: oltre company_area_cap l’acquisto è rifiutato e non scrive nulla', async () => {
    const p = await player('Antitrust', 'IT-CERIGNOLA-04', 'Cerignola');
    const d = reg.document.land.districts.find((x) => x.district_id === 'IT-CERIGNOLA-04')!;
    const cap = reg.param<number>('land.company_area_cap');
    const sku = 'CERIGNOLA-T-5-10';
    // fixture: l'azienda controlla già area vicina al tetto (15 ha sotto il limite → il lotto da 10 ha ci sta, il secondo no)
    const nearCap = d.ha_totali * cap - 25; // 10 ha del terreno starter (DEC-012) + 15 ha sotto il limite
    const fx = await one<{ id: string }>(pool, `INSERT INTO agri_plots(world_id, company_id, district_id, sku, cultivar, tech, purchase_age, ha, acquired_season_no, acquired_at, origin)
       VALUES ($1,$2,'IT-CERIGNOLA-04','CERIGNOLA-T-5-50','Cerignola','T',5,$3,1,now(),'npc_purchase') RETURNING id`, [worldId, p.companyId, nearCap]);
    await pool.query(`INSERT INTO agri_plot_state(plot_id, health, fertility, reserves, state_season_no) VALUES ($1,0.95,0.8,75,1)`, [fx.id]);
    await pool.query(`INSERT INTO district_land_ledger(world_id, district_id, controlled_ha) VALUES ($1,'IT-CERIGNOLA-04',$2) ON CONFLICT (world_id, district_id) DO UPDATE SET controlled_ha = EXCLUDED.controlled_ha`, [worldId, nearCap + 10]);
    const quote = (await app.inject({ method: 'POST', url: '/api/v1/land/quote', headers: auth(p.token), payload: { districtId: 'IT-CERIGNOLA-04', sku } })).json() as { quote: { constraints: { companyAreaCap: { status: string }; directCropCap: { status: string } }; blocked: unknown } };
    expect(quote.quote.constraints.companyAreaCap.status).toBe('ok');
    expect(quote.quote.blocked).toBeNull();
    expect((await buy(p, { districtId: 'IT-CERIGNOLA-04', sku })).statusCode).toBe(201);
    const cash = await cashOf(p.companyId);
    const ko = await buy(p, { districtId: 'IT-CERIGNOLA-04', sku });
    expect(ko.statusCode).toBe(409);
    expect(ko.json()).toMatchObject({ error: { code: 'LAND_CAP_EXCEEDED' } });
    expect(await cashOf(p.companyId)).toBe(cash);
    expect((await one<{ n: string }>(pool, 'SELECT count(*)::text AS n FROM agri_plots WHERE company_id = $1', [p.companyId])).n).toBe('3'); // starter + fixture + un acquisto
    // il limite sul raccolto diretto è dichiarato non valutabile (nessun raccolto nel motore), mai inventato
    expect(quote.quote.constraints.directCropCap.status).toBe('not_evaluable');
  });

  it('SKU di un’altra cultivar nel distretto, SKU inesistente e fondi insufficienti sono rifiutati senza effetti', async () => {
    const p = await player('Rifiuti');
    expect((await buy(p, { districtId: DISTRICT, sku: 'CERIGNOLA-T-5-10' })).json()).toMatchObject({ error: { code: 'SKU_NOT_PURCHASABLE' } });
    expect((await buy(p, { districtId: DISTRICT, sku: 'NON-ESISTE-T-5-10' })).statusCode).toBe(404);
    expect((await buy(p, { districtId: DISTRICT, sku: 'NOCELLARA-T-15-50' })).json()).toMatchObject({ error: { code: 'INSUFFICIENT_FUNDS' } });
    expect((await one<{ n: string }>(pool, 'SELECT count(*)::text AS n FROM agri_plots WHERE company_id = $1', [p.companyId])).n).toBe('1'); // solo lo starter
    expect(await cashOf(p.companyId)).toBe('250000.00');
    expect((await one<{ n: string }>(pool, 'SELECT count(*)::text AS n FROM land_purchases WHERE company_id = $1', [p.companyId])).n).toBe('0');
  });

  it('atomicità: un errore dopo l’assegnazione (conto terreni assente) annulla terreno, stato, contatori, distretto e pagamento', async () => {
    const p = await player('Atomico');
    await pool.query(`DELETE FROM accounts WHERE company_id = $1 AND code = '1500'`, [p.companyId]);
    const ledgerBefore = await maybeOne<{ controlled_ha: string }>(pool, 'SELECT controlled_ha::text FROM district_land_ledger WHERE world_id = $1 AND district_id = $2', [worldId, DISTRICT]);
    const r = await buy(p, { districtId: DISTRICT, sku: SKU });
    expect(r.statusCode).toBeGreaterThanOrEqual(400);
    expect((await one<{ n: string }>(pool, 'SELECT count(*)::text AS n FROM agri_plots WHERE company_id = $1', [p.companyId])).n).toBe('1'); // solo lo starter
    expect((await one<{ n: string }>(pool, 'SELECT count(*)::text AS n FROM agri_plot_state s JOIN agri_plots p ON p.id = s.plot_id WHERE p.company_id = $1', [p.companyId])).n).toBe('1');
    expect((await maybeOne<{ n: string }>(pool, 'SELECT count::text AS n FROM land_sku_counters WHERE company_id = $1', [p.companyId]))?.n ?? '0').toBe('0');
    expect((await maybeOne<{ controlled_ha: string }>(pool, 'SELECT controlled_ha::text FROM district_land_ledger WHERE world_id = $1 AND district_id = $2', [worldId, DISTRICT]))?.controlled_ha).toBe(ledgerBefore?.controlled_ha);
    expect(await cashOf(p.companyId)).toBe('250000.00');
  });
});

describe('M03-S01 — concorrenza e doppia assegnazione', () => {
  it('stessa chiave in parallelo: un solo terreno e un solo addebito', async () => {
    const p = await player('Parallelo');
    const k = key();
    const rs = await Promise.all(Array.from({ length: 5 }, () => buy(p, { districtId: DISTRICT, sku: SKU }, k)));
    expect(rs.every((r) => [200, 201].includes(r.statusCode))).toBe(true);
    expect(rs.filter((r) => r.statusCode === 201)).toHaveLength(1);
    expect(new Set(rs.map((r) => (r.json() as { plotId: string }).plotId)).size).toBe(1);
    expect((await one<{ n: string }>(pool, 'SELECT count(*)::text AS n FROM agri_plots WHERE company_id = $1', [p.companyId])).n).toBe('2'); // starter + un solo acquisto
    expect(await cashOf(p.companyId)).toBe('102100.00');
  });

  it('chiavi diverse in parallelo, stesso giocatore: acquisti serializzati, contatore coerente, ognuno a prezzo diverso', async () => {
    const p = await player('Seriale');
    const rs = await Promise.all(Array.from({ length: 2 }, () => buy(p, { districtId: DISTRICT, sku: 'NOCELLARA-T-5-5' })));
    expect(rs.map((r) => r.statusCode)).toEqual([201, 201]);
    expect((await one<{ count: number }>(pool, 'SELECT count FROM land_sku_counters WHERE company_id = $1 AND sku = $2', [p.companyId, 'NOCELLARA-T-5-5'])).count).toBe(2);
    const prices = (await many<{ price_eur: string }>(pool, 'SELECT price_eur::text FROM land_purchases WHERE company_id = $1 ORDER BY count_before', [p.companyId])).map((x) => Number(x.price_eur));
    expect(new Set(prices).size).toBe(2);
    expect(prices).toEqual([...prices].sort((a, b) => a - b));
  });

  it('giocatori diversi nello stesso distretto in parallelo: ettari controllati = somma dei terreni, nessun terreno condiviso', async () => {
    await pool.query('DELETE FROM district_land_ledger WHERE world_id = $1 AND district_id = $2', [worldId, DISTRICT]).catch(() => undefined);
    const base = Number((await maybeOne<{ s: string }>(pool, 'SELECT coalesce(sum(ha),0)::text AS s FROM agri_plots WHERE world_id = $1 AND district_id = $2', [worldId, DISTRICT]))!.s);
    await pool.query('INSERT INTO district_land_ledger(world_id, district_id, controlled_ha) VALUES ($1,$2,$3) ON CONFLICT (world_id, district_id) DO UPDATE SET controlled_ha = EXCLUDED.controlled_ha', [worldId, DISTRICT, base]);
    const ps = await Promise.all(['A', 'B', 'C', 'D'].map((n) => player(`Conc${n}`)));
    const rs = await Promise.all(ps.map((p) => buy(p, { districtId: DISTRICT, sku: SKU })));
    expect(rs.map((r) => r.statusCode)).toEqual([201, 201, 201, 201]);
    const sum = Number((await one<{ s: string }>(pool, 'SELECT coalesce(sum(ha),0)::text AS s FROM agri_plots WHERE world_id = $1 AND district_id = $2', [worldId, DISTRICT])).s);
    const led = Number((await one<{ c: string }>(pool, 'SELECT controlled_ha::text AS c FROM district_land_ledger WHERE world_id = $1 AND district_id = $2', [worldId, DISTRICT])).c);
    expect(led).toBe(sum);
    const plotIds = rs.map((r) => (r.json() as { plotId: string }).plotId);
    expect(new Set(plotIds).size).toBe(4);
    // vincoli: un acquisto ↔ un terreno
    expect((await one<{ n: string }>(pool, 'SELECT count(*)::text AS n FROM (SELECT purchase_id FROM agri_plots WHERE purchase_id IS NOT NULL GROUP BY purchase_id HAVING count(*) > 1) x')).n).toBe('0');
    await expect(pool.query(`INSERT INTO agri_plots(world_id, company_id, district_id, sku, cultivar, tech, purchase_age, ha, acquired_season_no, acquired_at, origin, purchase_id)
      SELECT world_id, company_id, district_id, sku, cultivar, tech, purchase_age, ha, acquired_season_no, acquired_at, origin, purchase_id FROM agri_plots WHERE id = $1`, [plotIds[0]])).rejects.toThrow();
    await expect(pool.query('UPDATE agri_plots SET company_id = $1 WHERE id = $2', [ps[1]!.companyId, plotIds[0]])).resolves.toBeTruthy(); // il passaggio di proprietà è ammesso (M06 P2P)…
    await expect(pool.query('UPDATE agri_plots SET ha = 99 WHERE id = $1', [plotIds[0]])).rejects.toThrow(/immutabile/); // …ma l’identità del terreno no
    await expect(pool.query('DELETE FROM agri_plots WHERE id = $1', [plotIds[0]])).rejects.toThrow(/non si cancellano/);
  });

  it('storico acquisti append-only', async () => {
    const p = await player('Storico');
    const r = await buy(p, { districtId: DISTRICT, sku: 'NOCELLARA-T-5-5' });
    const out = r.json() as { purchaseId: string };
    const h = (await app.inject({ method: 'GET', url: '/api/v1/land/purchases', headers: auth(p.token) })).json() as { purchases: Array<{ id: string; total_eur: string }> };
    expect(h.purchases).toHaveLength(1);
    expect(h.purchases[0]).toMatchObject({ id: out.purchaseId, total_eur: '73950.00' });
    await expect(pool.query('UPDATE land_purchases SET price_eur = 1 WHERE id = $1', [out.purchaseId])).rejects.toThrow(/append-only/);
    await expect(pool.query('DELETE FROM land_purchases WHERE id = $1', [out.purchaseId])).rejects.toThrow(/append-only/);
  });
});

describe('M03 — stato agronomico persistente tra annate', () => {
  it('salute, fertilità e riserve restano invariate mentre l’età biologica avanza di un’annata alla volta', async () => {
    const p = await player('Annate');
    const r = await buy(p, { districtId: DISTRICT, sku: SKU });
    const plotId = (r.json() as { plotId: string }).plotId;
    const read = async () => (await app.inject({ method: 'GET', url: `/api/v1/agronomy/plots/${plotId}`, headers: auth(p.token) })).json() as { plot: { biologicalAge: number; health: string; fertility: string; reserves: string; potentialKg: string; stateSeasonNo: number } };
    const s1 = await read();
    expect(s1.plot.biologicalAge).toBe(5);
    const season = reg.param<number>('clock.season_real_h');
    // l'orologio virtuale avanza di tre annate: età derivata, stato conservato (nessun ricalcolo senza clima, P0-01)
    clock.advanceSeconds(3 * season * 3600);
    // la sessione API scade con l'orologio virtuale (TTL 24 h): la seconda lettura usa il servizio sullo stesso stato
    const s2 = await v3522.agronomyFolder(pool, worldId, p.companyId, plotId, clock.now());
    expect(s2.plot.biologicalAge).toBe(8);
    expect([s2.plot.health, s2.plot.fertility, s2.plot.reserves, s2.plot.stateSeasonNo]).toEqual([s1.plot.health, s1.plot.fertility, s1.plot.reserves, s1.plot.stateSeasonNo]);
    expect(Number(s2.plot.potentialKg)).toBeGreaterThan(Number(s1.plot.potentialKg));
  });
});

describe('M03-S02 — cartella, trattamenti e parco macchine: blocchi espliciti', () => {
  it('cartella agronomica: acqua e previsione non disponibili con motivo (P0-01, P0-02); azioni non compatibili con motivo', async () => {
    const p = await player('Cartella');
    const plotId = ((await buy(p, { districtId: DISTRICT, sku: SKU })).json() as { plotId: string }).plotId;
    const f = (await app.inject({ method: 'GET', url: `/api/v1/agronomy/plots/${plotId}`, headers: auth(p.token) })).json() as {
      sections: { water: { status: string; reason: string }; forecast: { status: string; reason: string }; treatments: { blockers: Array<{ key: string }> } };
      compatibleActions: Array<{ key: string; enabled: boolean; reason: string | null }>; history: unknown[]; biology: { initialHealth: number };
    };
    expect(f.sections.water.status).toBe('unavailable');
    expect(f.sections.water.reason).not.toMatch(/installation_h/); // P0-02 risolto (DEC-012/P0-02): resta solo il blocco climatico P0-01
    expect(f.sections.forecast.status).toBe('unavailable');
    expect(f.sections.forecast.reason).toMatch(/historical_daily_data/);
    expect(f.sections.treatments.blockers.map((b) => b.key)).toEqual(['agriculture.cumulative_scheduler']);
    // P0-02 risolto: l'impianto irriguo è l'unica azione abilitata; trattamenti (P0-26) e raccolta (M03-S03) restano bloccati con motivo
    expect(f.compatibleActions.filter((a) => a.key !== 'irrigation').every((a) => a.enabled === false && !!a.reason)).toBe(true);
    expect(f.compatibleActions.find((a) => a.key === 'irrigation')).toMatchObject({ enabled: true, reason: null });
    expect(f.history.length).toBeGreaterThanOrEqual(1);
    expect(f.biology.initialHealth).toBe(reg.param<number>('agriculture.biology.initial_health'));
  });

  it('un terreno altrui o inesistente non è leggibile (scope server)', async () => {
    const a = await player('ScopeA');
    const b = await player('ScopeB');
    const plotId = ((await buy(a, { districtId: DISTRICT, sku: 'NOCELLARA-T-5-5' })).json() as { plotId: string }).plotId;
    expect((await app.inject({ method: 'GET', url: `/api/v1/agronomy/plots/${plotId}`, headers: auth(b.token) })).statusCode).toBe(404);
    expect((await app.inject({ method: 'GET', url: '/api/v1/agronomy/plots/non-un-uuid', headers: auth(b.token) })).statusCode).toBe(404);
    const bl = (await app.inject({ method: 'GET', url: '/api/v1/land/plots', headers: auth(b.token) })).json() as { plots: unknown[] };
    expect(JSON.stringify(bl.plots)).not.toContain(plotId); // b vede solo il proprio starter, mai il terreno di a
  });

  it('trattamenti cumulativi: riferimenti dal Balance, programmazione bloccata da P0-26 (PARAMETER_PENDING), nessuna riga scritta', async () => {
    const p = await player('Trattamenti');
    await buy(p, { districtId: DISTRICT, sku: SKU });
    const t = (await app.inject({ method: 'GET', url: '/api/v1/agronomy/treatments', headers: auth(p.token) })).json() as {
      scheduler: { status: string; blockers: Array<{ key: string }> }; quote: { status: string; reason: string };
      plots: Array<{ plants: number; kgPerPlantProfile: Record<string, number>; passes: Array<{ passId: string; referenceKg: string; referenceMaterialEur: string }> }>;
      products: Array<{ sku: string }>;
    };
    expect(t.scheduler).toMatchObject({ status: 'blocked', blockers: [{ key: 'agriculture.cumulative_scheduler' }] });
    expect(t.quote.status).toBe('unavailable');
    expect(t.products.map((x) => x.sku)).toEqual(['CO01', 'CO02', 'CO03', 'CO04']);
    const pl = t.plots[0]!;
    expect(pl.passes).toHaveLength(6);
    const co01 = pl.passes.find((x) => x.passId === 'CO01')!;
    expect(Number(co01.referenceKg)).toBe(Math.round(pl.plants * pl.kgPerPlantProfile.CO01!));
    const r = await app.inject({ method: 'POST', url: '/api/v1/agronomy/treatments', headers: auth(p.token), payload: {} });
    expect(r.statusCode).toBe(409);
    expect(r.json()).toMatchObject({ error: { code: 'PARAMETER_PENDING' } });
    expect((await one<{ n: string }>(pool, 'SELECT count(*)::text AS n FROM agri_passes WHERE company_id = $1', [p.companyId])).n).toBe('0');
  });

  it('parco macchine: 21 mezzi dal Balance, null mostrati come non disponibili (mai zero), acquisto non disponibile, nessun mezzo posseduto', async () => {
    const p = await player('Macchine');
    const m = (await app.inject({ method: 'GET', url: '/api/v1/agronomy/machines', headers: auth(p.token) })).json() as {
      catalog: Array<{ id: string; hourlyEur: { status: string; value?: string }; capacityPerWorkH: { status: string; reason?: string } }>; owned: unknown[]; purchase: { status: string };
    };
    expect(m.catalog).toHaveLength(21);
    expect(m.owned).toEqual([]);
    expect(m.purchase.status).toBe('unavailable');
    const abb = m.catalog.find((x) => x.id === 'AG-ABBACCHIATORE-STD')!;
    expect(abb.hourlyEur.status).toBe('unavailable');
    expect(abb.capacityPerWorkH.status).toBe('unavailable');
    const tr = m.catalog.find((x) => x.id === 'AG-TRATTORE-COMPATTO-M')!;
    expect(tr.hourlyEur).toEqual({ status: 'available', value: '28.00' });
    expect(tr.capacityPerWorkH.status).toBe('unavailable');
    expect(m.catalog.every((x) => x.hourlyEur.status !== 'available' || Number(x.hourlyEur.value) > 0)).toBe(true);
  });
});

describe('M03 — isolamento e regressioni', () => {
  it('le tabelle di terreni accettano solo mondi 3.5.22 e non toccano il legacy', async () => {
    const legacy = await one<{ id: string }>(pool, `SELECT id FROM worlds WHERE engine_version <> '3.5.22' LIMIT 1`);
    const anyCompany = (await one<{ id: string }>(pool, 'SELECT id FROM companies LIMIT 1')).id;
    await expect(pool.query(`INSERT INTO agri_plots(world_id, company_id, district_id, sku, cultivar, tech, purchase_age, ha, acquired_season_no, acquired_at, origin)
      VALUES ($1,$2,'X','X','X','T',1,1,1,now(),'npc_purchase')`, [legacy.id, anyCompany])).rejects.toThrow(/3\.5\.22/);
    await expect(pool.query(`INSERT INTO district_land_ledger(world_id, district_id) VALUES ($1,'X')`, [legacy.id])).rejects.toThrow(/3\.5\.22/);
    // nessuna delle tabelle legacy di terreni è stata scritta dall'API 3.5.22
    expect((await one<{ n: string }>(pool, 'SELECT count(*)::text AS n FROM land_plots WHERE world_id = $1', [worldId])).n).toBe('0');
  });

  it('il tutto è quadrato: riconciliazione del ledger di ogni azienda del mondo 3.5.22', async () => {
    const rows = await many<{ company_id: string; diff: string }>(pool, `SELECT e.company_id, (sum(l.debit) - sum(l.credit))::text AS diff FROM journal_lines l JOIN journal_entries e ON e.id = l.entry_id WHERE e.world_id = $1 GROUP BY e.company_id`, [worldId]);
    expect(rows.length).toBeGreaterThan(5);
    expect(rows.every((r) => r.diff === '0.00')).toBe(true);
  });
});
