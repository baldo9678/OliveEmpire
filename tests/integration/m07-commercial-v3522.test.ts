import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { many, one, v3522, withTx, type Pool } from '@olive/database';
import { VirtualClock } from '@olive/simulation';
import { freshDatabase, auth, uniqueEmail } from './helpers';

/**
 * M07-S01 su PostgreSQL isolato: Commerciale (OE-006), Catalogo (OE-025), Campagne (OE-026, solo preventivo).
 * Fixture dichiarata: un lotto di olio confezionato (FIXTURE DI TEST) per avere un prodotto reale da mettere a catalogo.
 */
const epoch = new Date('2026-11-30T00:00:00.000Z'); const H = 3_600_000;
let pool: Pool; let worldId: string; let legacyWorldId: string;
let app: Awaited<ReturnType<typeof import('@olive/api').buildApp>>['app'];
const clock = new VirtualClock(new Date(epoch.getTime() + 1 * H), { allowVirtual: true });
let seq = 0; const key = () => `m07-${Date.now()}-${++seq}-abcdef`;
interface P { token: string; companyId: string }
async function player(name: string): Promise<P> {
  const r = await app.inject({ method: 'POST', url: '/api/v1/auth/register', payload: { email: uniqueEmail('m07'), password: 'password-sicura-123', displayName: name, timezone: 'Europe/Rome' } });
  const b = r.json() as { token: string; user: { id: string } };
  await app.inject({ method: 'POST', url: '/api/v1/companies', headers: auth(b.token), payload: { name: `Az ${name} ${Math.random().toString(36).slice(2, 7)}` } });
  expect((await app.inject({ method: 'POST', url: '/api/v1/onboarding/starter', headers: auth(b.token), payload: { districtId: 'IT-NOCELLARA-01', cultivar: 'Nocellara', tech: 'T' } })).statusCode).toBe(201);
  return { token: b.token, companyId: (await one<{ id: string }>(pool, 'SELECT company_id AS id FROM company_members WHERE user_id = $1', [b.user.id])).id };
}
const post = (p: P, url: string, payload: unknown) => app.inject({ method: 'POST', url, headers: auth(p.token, { 'idempotency-key': key() }), payload: payload as Record<string, unknown> });
const get = (p: P, url: string) => app.inject({ method: 'GET', url, headers: auth(p.token) });
const code = (r: { json: () => unknown }) => (r.json() as { error?: { code: string } }).error?.code;
const REF = 'Nocellara|IM|olio GDO|IM|PK06';
/** FIXTURE DI TEST: 600 bottiglie da 1 L di olio EVO Nocellara confezionato (Q 88). */
async function packagedOil(c: string) {
  return withTx(pool, async (tx) => {
    const loc = await v3522.ensureLocation(tx, worldId, c, 'IT-NOCELLARA-01', 'agri_depot');
    return (await one<{ id: string }>(tx, `INSERT INTO inventory_lots(world_id, company_id, location_id, product_code, category_code, unit, quantity, book_value, quality_score, last_quality_at, decay_per_hour, produced_at, cultivar_code, harvest_season, attributes)
      VALUES ($1,$2,$3,'OIL','EVO','kg',600,2400,88,$4,0,$4,'Nocellara',1,$5) RETURNING id`, [worldId, c, loc, clock.now(), JSON.stringify({ reference: REF, formatId: 'PK06', netPerUnit: 1, units: 600, cls: 'EVO', pack: true })])).id;
  });
}
type Ref = { key: string; stock: { freeUnits: number; bestQ: number; cls: string } | null; item: { status: string; unitPriceEur: string; channels: string[]; version: number } | null; activatable: boolean;
  compatibility: { segments: Array<{ segment: string; eligible: boolean; reasons: string[]; byChannel: Array<{ channel: string; wtpMedianEurL: number; probability: number | null }> }> } };
const catalog = async (p: P, qs = '') => (await get(p, `/api/v1/commercial/catalog${qs}`)).json() as { references: Ref[] };

beforeAll(async () => {
  ({ pool, worldId: legacyWorldId } = await freshDatabase('2026-11-23T00:00:00.000Z', { recurring: false }));
  worldId = await v3522.createWorldV3522(pool, { name: 'Mondo 3.5.22 M07', epochAt: epoch, seed: 'm07', clockMode: 'virtual' });
  const { configFromEnv, buildApp } = await import('@olive/api');
  ({ app } = await buildApp({ pool, clock, config: { ...configFromEnv({ NODE_ENV: 'test', API_ENGINE: '3.5.22' }), defaultWorldName: 'Mondo 3.5.22 M07', sessionTtlHours: 24 * 90 }, disableOutboxPolling: true }));
});
afterAll(async () => { await app?.close(); await pool?.end(); });

describe('M07-S01 — OE-006 domanda e canali', () => {
  it('bacino finito del distretto come intervallo (P0-15 pendente), nessun cliente né ricavo inventato', async () => {
    const A = await player('Comm A');
    const o = (await get(A, '/api/v1/commercial/overview')).json() as { company: { districts: string[]; rep: number }; revenueEur: string; demand: { perDistrict: Array<{ district: string; types: Array<{ type: string; prospects: number; oilL: { minTotal: number; maxTotal: number } | null }> }>; blocked: null; pool: { customers: number; oilL: number; tableKg: number } }; sections: Array<{ id: string; status: string }> };
    expect(o.company).toMatchObject({ districts: ['IT-NOCELLARA-01'], rep: 50 });
    expect(Number(o.revenueEur)).toBe(0);
    const priv = o.demand.perDistrict[0]!.types.find((t) => t.type === 'Privato')!;
    expect(priv).toMatchObject({ prospects: 20000, oilL: { minTotal: 100000, maxTotal: 600000 } }); // 20.000 × [5, 30] L
    expect(o.demand.perDistrict[0]!.types.find((t) => t.type === 'Bar')!.oilL).toBeNull(); // il Bar non compra olio
    // 3.5.22.9: P0-15 approvato → bacino puntuale derivato dai dati elementari (tabella approvata)
    expect(o.demand.blocked).toBeNull();
    expect(o.demand.pool).toMatchObject({ customers: 20785, oilL: 7099600, tableKg: 4517800 });
    // M07-S02: CRM, commesse e vendita diretta raggiungibili, con i blocchi residui dichiarati nel motivo
    expect(o.sections.filter((s) => ['crm', 'b2b', 'retail'].includes(s.id)).every((s) => s.status === 'available')).toBe(true);
    // un solo bacino per distretto: due aziende vedono lo stesso bacino, non moltiplicato
    const B = await player('Comm B');
    const ob = (await get(B, '/api/v1/commercial/overview')).json() as typeof o;
    expect(ob.demand.perDistrict[0]!.types.find((t) => t.type === 'Privato')!.prospects).toBe(20000);
  });
});

describe('M07-S01 — OE-025 catalogo: prodotto reale, compatibilità e canali', () => {
  it('patch 7 E: stime di canale e domanda in sola lettura', async () => {
    const A = await player('Scenario E');
    const snapshot = () => one<{lots:string;ledger:string;orders:string}>(pool, `SELECT (SELECT count(*) FROM inventory_lots WHERE company_id=$1)::text AS lots, (SELECT count(*) FROM journal_entries WHERE company_id=$1)::text AS ledger, (SELECT count(*) FROM com_b2b_orders WHERE company_id=$1)::text AS orders`, [A.companyId]);
    const before = await snapshot();
    const response = await get(A, '/api/v1/commercial/catalog'); expect(response.statusCode).toBe(200);
    const data = response.json() as { demand:Array<{district:string;generated:boolean}>; references:Array<{referenceEstimate:{rows:Array<{channel:string;commission:number|null;paymentH:number|null}>}}> };
    expect(data.demand.map(x=>x.district)).toContain('IT-NOCELLARA-01');
    const horeca=data.references.flatMap(x=>x.referenceEstimate.rows).find(x=>x.channel==='HoReCa');
    expect(horeca).toBeDefined(); expect(horeca?.commission).toBeGreaterThan(0);
    expect(await snapshot()).toEqual(before);
  });
  it('patch 6: dieci referenze senza stock né impianti, nessuna variazione di inventario o ledger', async () => {
    const A = await player('Catalogo ex ante');
    const refs = (await catalog(A)).references as Array<Ref & { allowedChannels: Array<{id:string}>; fulfillment:string }>;
    const chosen = refs.filter(r=>r.stock===null && r.allowedChannels.length>0).slice(0,10);
    expect(chosen).toHaveLength(10);
    const snapshot = () => one<{lots:string;ledger:string;sites:string;orders:string}>(pool, `SELECT
      (SELECT count(*) FROM inventory_lots WHERE company_id=$1)::text AS lots,
      (SELECT count(*) FROM journal_entries WHERE company_id=$1)::text AS ledger,
      (SELECT count(*) FROM ind_sites WHERE company_id=$1)::text AS sites,
      (SELECT count(*) FROM com_b2b_orders WHERE company_id=$1)::text AS orders`, [A.companyId]);
    const before = await snapshot(); expect(before.sites).toBe('0');
    for (const r of chosen) {
      expect(r.activatable).toBe(true); expect(r.fulfillment).toBe('on_order');
      expect((await post(A,'/api/v1/commercial/catalog/items',{referenceKey:r.key,status:'active',unitPriceEur:'9.50',channels:[r.allowedChannels[0]!.id]})).statusCode).toBe(201);
    }
    expect((await catalog(A,'?onlyReal=1')).references.filter(r=>r.item?.status==='active')).toHaveLength(10);
    expect(await snapshot()).toEqual(before);
  });
  it('referenza attivabile anche senza prodotto reale; idoneità per segmento; prezzo e canali validati; concorrenza e idempotenza; nessun effetto su stock e contabilità', async () => {
    const A = await player('Catalogo A');
    // senza prodotto reale: configurabile; test dedicato sotto
    let ref = (await catalog(A)).references.find((r) => r.key === REF)!;
    expect(ref).toMatchObject({ stock: null, activatable: true, item: null });
    expect(code(await post(A, '/api/v1/commercial/catalog/items', { referenceKey: 'Inesistente|X|y|IM|PK06', status: 'active', unitPriceEur: '9.50', channels: ['diretta'] }))).toBe('NOT_FOUND');

    const lot = await packagedOil(A.companyId);
    const entries0 = (await many(pool, 'SELECT 1 FROM journal_entries WHERE company_id = $1', [A.companyId])).length;
    ref = (await catalog(A, '?onlyReal=1')).references.find((r) => r.key === REF)!;
    expect(ref).toMatchObject({ activatable: true, stock: { freeUnits: 600, bestQ: 88, cls: 'EVO' } });
    const seg = Object.fromEntries(ref.compatibility.segments.map((s) => [s.segment, s]));
    expect([seg.Economy!.eligible, seg.Standard!.eligible, seg.Premium!.eligible, seg.Luxury!.eligible]).toEqual([true, true, false, false]);
    expect(seg.Premium!.reasons).toContain('brand 0 < 30'); // nessun brand: Premium non idoneo
    expect(seg.Luxury!.reasons.some((r) => r.startsWith('Q 88,0 <'))).toBe(true);
    // WTP mediano Economy, canale diretta: 8 × 1 × (0,8 + 0,002·0 + 0,002·50) × clamp(0,85 + 0,003·(88−75)) = 8 × 0,9 × 0,889
    expect(seg.Economy!.byChannel.find((b) => b.channel === 'diretta')!.wtpMedianEurL).toBeCloseTo(8 * 0.9 * 0.889, 3);

    // validazioni
    expect(code(await post(A, '/api/v1/commercial/catalog/items', { referenceKey: REF, status: 'active', unitPriceEur: '0', channels: ['diretta'] }))).toBe('VALIDATION_ERROR');
    expect(code(await post(A, '/api/v1/commercial/catalog/items', { referenceKey: REF, status: 'active', unitPriceEur: '9.50', channels: ['tv'] }))).toBe('VALIDATION_ERROR');
    const r1 = await post(A, '/api/v1/commercial/catalog/items', { referenceKey: REF, status: 'active', unitPriceEur: '9.50', channels: ['diretta', 'ecommerce'] });
    expect(r1.statusCode).toBe(201);
    const r2 = await post(A, '/api/v1/commercial/catalog/items', { referenceKey: REF, status: 'active', unitPriceEur: '9.50', channels: ['ecommerce', 'diretta'] });
    expect(r2.statusCode).toBe(200); // stessa richiesta: nessuna nuova versione
    ref = (await catalog(A, '?onlyReal=1')).references.find((r) => r.key === REF)!;
    expect(ref.item).toMatchObject({ status: 'active', unitPriceEur: '9.5000', version: 1 });
    expect(ref.compatibility.segments.find((s) => s.segment === 'Economy')!.byChannel.find((b) => b.channel === 'diretta')!.probability).toBeGreaterThan(0); // probabilità al prezzo scelto
    // modifiche concorrenti con la stessa versione: una sola passa
    const [x, y] = await Promise.all([
      post(A, '/api/v1/commercial/catalog/items', { referenceKey: REF, status: 'active', unitPriceEur: '10.00', channels: ['diretta'], expectedVersion: 1 }),
      post(A, '/api/v1/commercial/catalog/items', { referenceKey: REF, status: 'active', unitPriceEur: '11.00', channels: ['diretta'], expectedVersion: 1 }),
    ]);
    expect([x.statusCode, y.statusCode].sort()).toEqual([201, 409]);
    expect(code(x.statusCode === 201 ? y : x)).toBe('QUOTE_EXPIRED');
    // disattivazione ammessa sempre
    const v = (await catalog(A, '?onlyReal=1')).references.find((r) => r.key === REF)!.item!.version;
    expect((await post(A, '/api/v1/commercial/catalog/items', { referenceKey: REF, status: 'inactive', unitPriceEur: '10.00', channels: ['diretta'], expectedVersion: v })).statusCode).toBe(201);
    // il catalogo non riserva merce, non registra vendite né ricavi: massa e ledger invariati
    expect((await one<{ q: string; r: string }>(pool, 'SELECT quantity::text AS q, reserved_quantity::text AS r FROM inventory_lots WHERE id = $1', [lot]))).toEqual({ q: '600.000000', r: '0.000000' });
    expect((await many(pool, 'SELECT 1 FROM journal_entries WHERE company_id = $1', [A.companyId])).length).toBe(entries0);
    expect((await many(pool, `SELECT 1 FROM inventory_reservations WHERE lot_id = $1`, [lot])).length).toBe(0);
    // un'altra azienda non vede né usa il catalogo altrui
    const B = await player('Catalogo B');
    expect((await catalog(B, '?onlyReal=1')).references.find((r) => r.key === REF)).toBeUndefined();
  });
});

describe('M07-S01 — OE-026 campagne: preventivo senza spesa', () => {
  it('spesa integrale con saturazione, Search sottoinsieme del Social, budget minimo, autorizzazione bloccata (P0-15)', async () => {
    const A = await player('Campagne A');
    type Plan = { preview: { poolProspects: number; reachFraction: number; clicks: number; spendEur: number; expectedConversions: number; saturated: boolean }; blocked: string[]; authorize: { blocked: { key: string } } };
    const plan = async (b: Record<string, unknown>) => (await post(A, '/api/v1/commercial/campaigns/preview', { kind: 'social', budgetEur: 1000, district: 'IT-NOCELLARA-01', geoIndex: 2, ...b })).json() as Plan;
    const s1 = await plan({}); const s2 = await plan({ budgetEur: 2000 });
    expect(s1.preview.poolProspects).toBe(20000);
    expect(s1.preview.spendEur).toBeLessThanOrEqual(1000);
    expect(s2.preview.reachFraction).toBeGreaterThan(s1.preview.reachFraction);
    expect(s2.preview.clicks / s1.preview.clicks).toBeLessThan(2); // costo marginale crescente
    expect(s1.authorize.blocked.key).toBe('commercial.acquisition'); // acquisizione non ancora implementata
    const big = await plan({ budgetEur: 10_000_000 });
    expect(big.preview).toMatchObject({ reachFraction: 1, clicks: 20000, saturated: true }); // nessun pubblico infinito
    expect((await plan({ kind: 'search' })).preview.poolProspects).toBe(5000); // 25% del Social
    expect((await plan({ budgetEur: 100 })).blocked).toContain('Budget minimo 250 €');
    expect((await plan({ district: 'IT-ALTRO-99' })).blocked).toContain('Distretto senza presenza aziendale (terreni o sedi)');
    expect((await many(pool, `SELECT 1 FROM journal_entries WHERE company_id = $1 AND description ILIKE '%campagna%'`, [A.companyId])).length).toBe(0);
  });
});

it('il catalogo commerciale rifiuta i mondi legacy', async () => {
  const c = await one<{ id: string }>(pool, 'SELECT id FROM companies WHERE world_id = $1 LIMIT 1', [worldId]);
  await expect(pool.query(`INSERT INTO com_catalog_items(world_id, company_id, reference_key, status, unit_price_eur, channels, created_at, updated_at) VALUES ($1,$2,'x','active',1,'{diretta}',now(),now())`, [legacyWorldId, c.id]))
    .rejects.toThrow(/ammessa solo per mondi del motore 3\.5\.22/);
});
