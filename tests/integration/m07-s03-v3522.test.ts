import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { many, one, v3522, withTx, type Pool } from '@olive/database';
import { VirtualClock } from '@olive/simulation';
import { freshDatabase, auth, uniqueEmail } from './helpers';

/**
 * M07-S03 su PostgreSQL isolato: fiere e stand (OE-082), certificazioni BIO e DOP (OE-083), certificazioni commerciali
 * astratte (OE-084). Preventivi e requisiti dal registro; conferme bloccate con motivo (MIG-DISC-28…30, acquisizione).
 * Testo precedente (M07-S02):: CRM e agenti (OE-027), commesse B2B e priorità (OE-028), centro vendita (OE-029).
 * FIXTURE DI TEST dichiarate: clienti e offerte (`origin = 'test_fixture'`: in produzione nascono dal CRM, P0-15/P0-16)
 * e lotti di olio confezionato. Verifiche: accettazione/rifiuto idempotenti e concorrenti, priorità, compatibilità,
 * riserve senza doppia assegnazione, riordino con riallocazione, scadenze, conservazione della massa, nessuna scrittura
 * contabile né penalità automatica, blocchi P0-09/P0-15/MIG-DISC-26.
 */
const epoch = new Date('2026-11-30T00:00:00.000Z'); const H = 3_600_000;
let pool: Pool; let worldId: string;
let app: Awaited<ReturnType<typeof import('@olive/api').buildApp>>['app'];
const clock = new VirtualClock(new Date(epoch.getTime() + 1 * H), { allowVirtual: true });
let seq = 0; const key = () => `m07s03-${Date.now()}-${++seq}-abcdef`;
const at = (h: number) => new Date(epoch.getTime() + h * H);
interface P { token: string; companyId: string }
async function player(name: string): Promise<P> {
  const r = await app.inject({ method: 'POST', url: '/api/v1/auth/register', payload: { email: uniqueEmail('m07s03'), password: 'password-sicura-123', displayName: name, timezone: 'Europe/Rome' } });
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
  worldId = await v3522.createWorldV3522(pool, { name: 'Mondo 3.5.22 M07-S03', epochAt: epoch, seed: 'm07s03', clockMode: 'virtual' });
  const { configFromEnv, buildApp } = await import('@olive/api');
  ({ app } = await buildApp({ pool, clock, config: { ...configFromEnv({ NODE_ENV: 'test', API_ENGINE: '3.5.22' }), defaultWorldName: 'Mondo 3.5.22 M07-S03', sessionTtlHours: 24 * 90 }, disableOutboxPolling: true }));
  A = await player('Commesse');
});
afterAll(async () => { await app?.close(); await pool?.end(); });

describe('M07-S03 — OE-082 fiere e stand', () => {
  it('fiere e stand dal registro, prospect per stand con la formula F4 (M12-B09), capienza CRM, conferma bloccata', async () => {
    const f = (await get(A, '/api/v1/commercial/fairs')).json() as { fairs: Array<{ name: string; periodAnnate: number; stands: Array<{ tier: number; standEur: number; prospects: { min: number; max: number } | null }> }>; crm: { free: number }; confirm: { blocked: Array<{ message: string }> } };
    expect(f.fairs).toHaveLength(7);
    const reg = f.fairs.find((x) => x.name === 'Regionale')!;
    expect(reg.periodAnnate).toBe(1);
    expect(reg.stands.map((s) => [s.tier, s.standEur, s.prospects])).toEqual([[1, 750, { min: 10, max: 10, planned: 10 }], [2, 2500, { min: 13, max: 13, planned: 13 }], [3, 5000, { min: 20, max: 20, planned: 20 }], [4, 10000, { min: 30, max: 30, planned: 30 }]]);
    expect(f.fairs.find((x) => x.name === 'Expo globale')!.stands[0]!.prospects).toBeNull();
    const pv = (await post(A, '/api/v1/commercial/fairs/preview', { fair: 'Regionale', tier: 2 }, null)).json() as { blocked: string[]; quote: { standEur: number } };
    expect(pv.quote.standEur).toBe(2500);
    expect(pv.blocked.join(' ')).toMatch(/capienza libera del CRM \(0\)/);
    expect(f.confirm.blocked.map((b) => b.message).join(' ')).toMatch(/MIG-DISC-28/);
    const j0 = (await one<{ n: string }>(pool, 'SELECT count(*)::text AS n FROM journal_entries WHERE company_id = $1', [A.companyId])).n;
    expect(code(await post(A, '/api/v1/commercial/fairs/registrations', { fair: 'Regionale', tier: 2 }))).toBe('ACTION_BLOCKED');
    expect(code(await post(A, '/api/v1/commercial/fairs/preview', { fair: 'Inesistente', tier: 1 }, null))).toBe('VALIDATION_ERROR');
    expect((await one<{ n: string }>(pool, 'SELECT count(*)::text AS n FROM journal_entries WHERE company_id = $1', [A.companyId])).n).toBe(j0); // nessuna spesa
  });
});

describe('M07-S03 — OE-083/OE-084 certificazioni', () => {
  it('BIO: conversione e costi per appezzamento; DOP: requisiti mancanti; astratte dal registro; richieste bloccate con motivo', async () => {
    const c = (await get(A, '/api/v1/commercial/certifications')).json() as { plots: Array<{ bio: { conversionAnnate: number; initialEur: number; annualEur: number }; dop: { reasons: string[]; requirementsMet: boolean } }>; abstract: Array<{ name: string; activationEur: number; maintenanceEurAnnata: number; access: string }> };
    expect(c.plots).toHaveLength(1);
    expect(c.plots[0]!.bio).toMatchObject({ conversionAnnate: 3, initialEur: 1000, annualEur: 600 }); // starter 10 ha
    expect(c.plots[0]!.dop.requirementsMet).toBe(false);
    expect(c.plots[0]!.dop.reasons.join(' ')).toMatch(/Reputazione 50 < 80/);
    expect(c.abstract).toHaveLength(7);
    expect(c.abstract[1]).toEqual(expect.objectContaining({ name: 'Standard GDO', activationEur: 7500, maintenanceEurAnnata: 3000, access: 'GDO nazionale' }));
    for (const scheme of ['bio', 'dop', 'abstract']) expect(code(await post(A, '/api/v1/commercial/certifications/applications', { scheme }))).toBe('ACTION_BLOCKED');
  });
});
