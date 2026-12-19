import { commercialV11C } from './commercial-policy';
import { oilLabel,oilLabelFactor,retailBrandFactor } from './retail-marketing';
import { DomainError } from '@olive/shared';
import { D, toMoneyString, type Decimal } from '@olive/simulation';
import { crefFor, eventSpec, packFormat, retailDemandMultiplier, retailLevels, seasonPosition } from '@olive/simulation/v3522';
import type pg from 'pg';
import { many, maybeOne, one, withTx, type Queryable, type Tx } from '../../db';
import { lockOwnCash } from '../context';
import { postEntry } from '../ledger';
import { scheduleEvent } from '../scheduler';
import { writeOutbox } from '../outbox';
import { loadWorldV3522, type WorldV3522 } from './context';
import { INVENTORY_ACCOUNT, DIRECT_COST_ACCOUNT } from './agri-assets';
import { acquiredPrivateLeft } from './private-campaigns';
import { consumeDemand } from './customers';
import { inventoryOutflowCents } from './agri-ops';
import { consumeReservedLot, reserveLot } from './reservations';
import { awardXp, extCostOf } from './progression';
import { freightQuote } from './freight';

/**
 * M12-B07-B — N8 approvata (alternativa A, e = 0,30 sperimentale; solo mondi alpha con `ecommerceShare`).
 * Il centro vendita è condiviso fisico/e-commerce (Master §10): stessi lotti, stessa portata in pallet del tick (prima la
 * vendita fisica, poi l'e-commerce sul residuo). Domanda: quota e-commerce fissa del fabbisogno annuo acquisito (DEC-258),
 * mai ricalcolata sul residuo; il residuo comune della coorte resta il limite (bacino unico fra aziende e canali).
 * Per referenza attiva online: riferimento = consumo e-commerce DEC-251 × `commercial.channel_WTP.ecommerce` (0,95);
 * domanda del tick = quota residua / tick residui / referenze × moltiplicatore prezzo del centro; paniere per ordine =
 * max(1, round(AOV della campagna d'acquisizione / prezzo)), AOV medio pesato sulle persone acquisite (Social 65, Search 85).
 * Ordine: alla generazione parte subito (preparazione 2,5 € a carico del venditore, commissione 1,8% dell'incassato, ricavo
 * e costo del venduto alla partenza, credito 1110 incassabile al clic come il centro); consegna con lo scheduler dopo il
 * tempo della prima fascia; trasporto a carico del cliente. Idempotenza: (centro, istante, referenza, progressivo).
 */
const REVENUE = '4200'; const COGS = '5000'; const RECEIVABLE_RETAIL = '1110'; const COMMISSION = '5450';
const H = 3_600_000;
const money = (d: Decimal) => toMoneyString(d);

export function ecommerceShare(w: WorldV3522): number | null {
  const e = Number((w.alpha as Record<string, unknown> | null | undefined)?.ecommerceShare ?? NaN);
  return Number.isFinite(e) && e > 0 && e < 1 ? e : null;
}
export function ecomReference(w: WorldV3522, key: string): number {
  const r = crefFor(w.reg, key, { consumerAllFamilies: true });
  if ('blocked' in r) throw new DomainError('PARAMETER_PENDING', r.blocked, { key });
  if (r.consumer.ecommerce === null || r.consumer.ecommerce === undefined) throw new DomainError('PARAMETER_PENDING', `Prezzo al consumo e-commerce non definito per ${key}`, { key: 'DEC-251' });
  return r.consumer.ecommerce * w.reg.param<Record<string, number>>('commercial.channel_WTP').ecommerce!;
}
async function aovOf(q: Queryable, w: WorldV3522, companyId: string, district: string, season: number): Promise<number> {
  const rows = await many<{ kind: string; p: string }>(q, 'SELECT kind, sum(persons)::text AS p FROM com_private_campaigns WHERE company_id = $1 AND district_id = $2 AND season_no = $3 GROUP BY kind', [companyId, district, season]);
  const types = w.reg.param<Record<string, { aov_reference_eur?: number }>>('commercial.campaign_types');
  const tot = rows.reduce((a, r) => a + Number(r.p), 0);
  if (!(tot > 0)) return types.social!.aov_reference_eur!;
  return rows.reduce((a, r) => a + Number(r.p) * (types[r.kind]?.aov_reference_eur ?? 0), 0) / tot;
}

export async function ecomTick(tx: Tx, centerId: string, at: Date): Promise<{ orders: number } | null> {
  const c = await maybeOne<{ id: string; world_id: string; company_id: string; site_id: string; district_id:string; level: number; status: string; location_id: string; ecommerce_enabled: boolean }>(tx,
    'SELECT id, world_id, company_id, site_id, district_id, level, status, location_id, ecommerce_enabled FROM com_retail_centers WHERE id = $1', [centerId]);
  if (!c || c.status !== 'active' || !c.ecommerce_enabled) return null;
  const w = await loadWorldV3522(tx, c.world_id); const e = ecommerceShare(w); if (e === null) return null;
  if (await maybeOne(tx, 'SELECT 1 FROM com_ecom_orders WHERE center_id = $1 AND tick_at = $2', [c.id, at])) return { orders: 0 }; // riavvii e replay
  const district = c.district_id;
  const tickH = w.reg.param<number>('clock.market_update_h'); const seasonH = w.reg.param<number>('clock.season_real_h');
  const pos = seasonPosition(w.clock, w.epoch, at);
  if(commercialV11C(w)&&pos.season<2)return {orders:0};
  const ticksLeft = Math.max(1, Math.ceil((pos.endsAt.getTime() - at.getTime()) / (tickH * H)));
  const prices = await many<{ reference_key: string; ecom_price_eur: string; ecom_carry: string }>(tx, `SELECT reference_key, ecom_price_eur::text, ecom_carry::text FROM com_retail_prices WHERE center_id = $1 AND ecom_active AND ecom_price_eur IS NOT NULL ORDER BY reference_key FOR UPDATE`, [c.id]);
  const stock = new Map((await many<{ ref: string; q: string }>(tx, `SELECT attributes->>'reference' AS ref, sum(quantity - reserved_quantity)::text AS q FROM inventory_lots WHERE location_id = $1 AND status = 'available' AND quantity > 0 AND (expires_at IS NULL OR expires_at > $2) GROUP BY 1`, [c.location_id, at])).map((r) => [r.ref, Number(r.q)]));
  const offered = prices.filter((p) => (stock.get(p.reference_key) ?? 0) > 0);
  if (!offered.length) return { orders: 0 };
  // portata del tick condivisa: quanto già usato dalla vendita fisica nello stesso istante
  const lv = retailLevels(w.reg).find((x) => x.level === c.level)!;
  const usedPe = (await many<{ reference_key: string; units: number }>(tx, `SELECT reference_key, units FROM com_retail_sales WHERE center_id = $1 AND tick_at = $2 AND channel = 'diretta'`, [c.id, at]))
    .reduce((a, r) => a + r.units / (packFormat(w.reg, r.reference_key.split('|')[4]!)?.unita_pallet || 1), 0);
  let capPe = Math.max(0, lv.throughputPalletAnnata * tickH / seasonH - usedPe);
  // Orders use one district at a time, never combining fractional customers into a shipment.
  const remote= commercialV11C(w) && offered.some(p=>p.reference_key.split('|')[3]==='IM')
    ? await many<{d:string}>(tx,`SELECT DISTINCT district_id d FROM com_private_campaigns
       WHERE company_id=$1 AND district_id<>$2 AND (season_no=$3 OR ($3=2 AND season_no=1)) ORDER BY d`,[c.company_id,district,pos.season]):[];
  const zones=[district,...remote.map(x=>x.d)].sort();
  const oilPools=new Map<string,Awaited<ReturnType<typeof acquiredPrivateLeft>>>();
  for(const zone of zones)oilPools.set(zone,await acquiredPrivateLeft(tx,w,c.company_id,zone,'oil',at,'ecommerce'));
  const left = { oil: [...oilPools.values()].flat(), table: await acquiredPrivateLeft(tx, w, c.company_id, district, 'table', at, 'ecommerce') };
  const brandFactor=await retailBrandFactor(tx,w,c.company_id,at);
  const label=await oilLabel(tx,c.company_id);
  const byProduct = { oil: offered.filter((p) => p.reference_key.split('|')[3] === 'IM').length, table: offered.filter((p) => p.reference_key.split('|')[3] !== 'IM').length };
  const aov = await aovOf(tx, w, c.company_id, district, pos.season);
  let orders = 0;
  for (const p of offered) {
    let ref: number; try { ref = ecomReference(w, p.reference_key); } catch { continue; }
    const f = packFormat(w.reg, p.reference_key.split('|')[4]!)!; const product = p.reference_key.split('|')[3] === 'IM' ? 'oil' as const : 'table' as const;
    const price = Number(p.ecom_price_eur);
    const quota = left[product].reduce((a, x) => a + Number(x.left), 0);
    const demandUnits = quota / ticksLeft / Math.max(1, byProduct[product]) * retailDemandMultiplier(w.reg, price, ref * brandFactor * oilLabelFactor(label,p.reference_key)) / f.netto;
    const destination=product==='oil' && remote.length ? zones.map(d=>({d,qty:oilPools.get(d)!.reduce((sum,r)=>sum+Number(r.left),0)})).sort((a,b)=>b.qty-a.qty)[0]!.d:district;
    const target=destination===district?aov:await aovOf(tx,w,c.company_id,destination,pos.season);
    const basket = Math.max(1, Math.round(target / price));
    const x = demandUnits / basket + Number(p.ecom_carry);
    let n = Math.floor(x + 1e-9);
    const stockUnits = Math.floor((stock.get(p.reference_key)! + 1e-9) / f.netto);
    const perPallet = f.unita_pallet || 1;
    n = Math.min(n, Math.floor(stockUnits / basket), Math.floor(capPe * perPallet / basket + 1e-9));
    await tx.query('UPDATE com_retail_prices SET ecom_carry = $3 WHERE center_id = $1 AND reference_key = $2', [c.id, p.reference_key, n > 0 || x < 1 ? Math.max(0, Math.min(0.999999, x - Math.floor(x + 1e-9))).toFixed(6) : '0']);
    for (let k = 1; k <= n; k++) {
      // consumo del bacino (quota e-commerce) in proporzione al residuo delle coorti: mai oltre la quota né il residuo comune
      const pool = await acquiredPrivateLeft(tx, w, c.company_id, destination, product, at, 'ecommerce');
      const poolTot = pool.reduce((a, r) => a.plus(r.left), D(0)); const want = D(basket).times(f.netto);
      if (poolTot.lt(want)) break;
      let got = D(0); const src = `${c.id}:${at.toISOString()}:${p.reference_key}:${k}`;
      for (const [j, r] of pool.entries()) {
        const share = j === pool.length - 1 ? want.minus(got) : want.times(r.left).div(poolTot).toDecimalPlaces(3, 1);
        if (share.lte(0)) continue;
        got = got.plus(await consumeDemand(tx, w, { customerId: r.customerId, companyId: c.company_id, product, quantity: share.toFixed(3), sourceType: 'ecom_order', sourceId: src, at, exact: false }));
      }
      if (got.lt(want.minus(1e-6))) break;
      await postEcomOrder(tx, w, c, district, destination, p.reference_key, k, basket, f.netto, D(price), at);
      capPe -= basket / perPallet; orders++;
    }
  }
  return { orders };
}

async function postEcomOrder(tx: Tx, w: WorldV3522, c: { id: string; world_id: string; company_id: string; location_id: string }, district: string,destination:string, key: string, seq: number, units: number, npu: number, price: Decimal, at: Date) {
  const ev = `ecom-order:${c.id}:${at.toISOString()}:${key}:${seq}`;
  let need = D(units).times(npu); let ext = D(0);
  for (const l of await many<{ id: string; free: string }>(tx, `SELECT id, (quantity - reserved_quantity)::text AS free FROM inventory_lots WHERE location_id = $1 AND attributes->>'reference' = $2 AND status = 'available' AND quantity > reserved_quantity AND (expires_at IS NULL OR expires_at > $3) ORDER BY expires_at NULLS LAST, produced_at, created_at, id FOR UPDATE`, [c.location_id, key, at])) {
    if (need.lte(0)) break;
    const take = need.lt(l.free) ? need : D(l.free);
    await reserveLot(tx, { worldId: w.id, companyId: c.company_id, lotId: l.id, sourceType: 'ecom_order', sourceId: ev, quantity: take.toString() });
    ext = ext.plus(await extCostOf(tx, l.id, take));
    await consumeReservedLot(tx, { companyId: c.company_id, lotId: l.id, sourceType: 'ecom_order', sourceId: ev, quantity: take.toString(), eventId: ev, at });
    need = need.minus(take);
  }
  if (need.gt(0)) throw new DomainError('NO_STOCK','Giacenza e-commerce cambiata durante la vendita');
  const revenue = price.times(units).toDecimalPlaces(2);
  const prep = D(w.reg.param<number>('packaging.ecommerce_prep_eur_order')).toDecimalPlaces(2);
  const commission = revenue.times(w.reg.param<Record<string, number>>('packaging.commission').ecommerce!).toDecimalPlaces(2);
  await postEntry(tx, { companyId: c.company_id, eventId: ev, postingKey: 'sale', effectiveAt: at, description: `Ordine e-commerce ${units} pz (${key})`, lines: [{ accountCode: RECEIVABLE_RETAIL, debit: money(revenue) }, { accountCode: REVENUE, credit: money(revenue) }] });
  await lockOwnCash(tx, c.company_id);
  const cg = await inventoryOutflowCents(tx, c.company_id);
  if (cg.gt(0)) await postEntry(tx, { companyId: c.company_id, eventId: ev, postingKey: 'cogs', effectiveAt: at, description: 'Costo del venduto (e-commerce)', lines: [{ accountCode: COGS, debit: money(cg) }, { accountCode: INVENTORY_ACCOUNT, credit: money(cg) }] });
  await postEntry(tx, { companyId: c.company_id, eventId: ev, postingKey: 'ecom_costs', effectiveAt: at, description: 'Preparazione ordine (2,5 €) e commissione e-commerce (1,8%)', lines: [{ accountCode: DIRECT_COST_ACCOUNT, debit: money(prep) }, { accountCode: COMMISSION, debit: money(commission) }, { accountCode: '1000', credit: money(prep.plus(commission)) }] });
  const fq = freightQuote(w, { kind: 'pallets', fromDistrict: district, toDistrict: destination, palletEq: 1, purpose: 'sale' });
  const arrive = new Date(at.getTime() + (fq.ok ? fq.minutes : destination!==district?360:0) * 60_000);
  const o = await one<{ id: string }>(tx, `INSERT INTO com_ecom_orders(world_id, company_id, center_id, tick_at, seq, reference_key, units, unit_price_eur, revenue_eur, prep_eur, commission_eur, status, dispatched_at, arrive_at)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'dispatched',$4,$12) RETURNING id`, [w.id, c.company_id, c.id, at, seq, key, units, price.toFixed(4), money(revenue), money(prep), money(commission), arrive]);
  await tx.query(`INSERT INTO com_retail_sales(center_id, company_id, tick_at, reference_key, units, revenue_eur, cogs_eur, channel) VALUES ($1,$2,$3,$4,$5,$6,$7,'ecommerce')
    ON CONFLICT (center_id, tick_at, reference_key, channel) DO UPDATE SET units = com_retail_sales.units + EXCLUDED.units, revenue_eur = com_retail_sales.revenue_eur + EXCLUDED.revenue_eur, cogs_eur = com_retail_sales.cogs_eur + EXCLUDED.cogs_eur`,
    [c.id, c.company_id, at, key, units, money(revenue), cg.toFixed(4)]);
  await scheduleEvent(tx, { worldId: w.id, type: 'ECOM_ARRIVAL', ...eventSpec('ECOM_ARRIVAL'), executeAt: arrive, payload: { orderId: o.id }, idempotencyKey: `ecom-arrival:${o.id}` });
  await awardXp(tx, { worldId: w.id, companyId: c.company_id, eventId: ev, source: 'retail', revenueNetEur: revenue, extCostEur: ext, at });
}

export async function ecomArrival(tx: Tx, orderId: string, at: Date): Promise<boolean> {
  const r = await tx.query(`UPDATE com_ecom_orders SET status = 'delivered', delivered_at = $2 WHERE id = $1 AND status = 'dispatched'`, [orderId, at]);
  return (r.rowCount ?? 0) > 0;
}

export async function setEcommerce(pool: pg.Pool, i: { worldId: string; companyId: string; centerId: string; enabled: boolean }) {
  return withTx(pool, async (tx) => {
    const c = await maybeOne<{ company_id: string; status: string }>(tx, 'SELECT company_id, status FROM com_retail_centers WHERE id = $1 FOR UPDATE', [i.centerId]);
    if (!c || c.company_id !== i.companyId) throw new DomainError('NOT_FOUND', 'Centro inesistente');
    const w = await loadWorldV3522(tx, i.worldId);
    if (i.enabled && ecommerceShare(w) === null) throw new DomainError('ACTION_BLOCKED', 'E-commerce non attivo in questo mondo (N8 sperimentale, solo sandbox)', { reason: 'ECOMMERCE_DISABLED' });
    await tx.query('UPDATE com_retail_centers SET ecommerce_enabled = $2 WHERE id = $1', [i.centerId, i.enabled]);
    await writeOutbox(tx, { worldId: i.worldId, companyId: i.companyId, type: 'ECOMMERCE_TOGGLED', aggregateType: 'com_retail_center', aggregateId: i.centerId, payload: { enabled: i.enabled }, actor: 'engine:3.5.22' });
    return { centerId: i.centerId, enabled: i.enabled };
  });
}
export async function setEcomPrice(pool: pg.Pool, i: { worldId: string; companyId: string; centerId: string; referenceKey: string; unitPriceEur: string; active: boolean }) {
  return withTx(pool, async (tx) => {
    const c = await maybeOne<{ company_id: string }>(tx, 'SELECT company_id FROM com_retail_centers WHERE id = $1', [i.centerId]);
    if (!c || c.company_id !== i.companyId) throw new DomainError('NOT_FOUND', 'Centro inesistente');
    if (!(Number(i.unitPriceEur) > 0)) throw new DomainError('VALIDATION_ERROR', 'Prezzo non valido');
    const w = await loadWorldV3522(tx, i.worldId); ecomReference(w, i.referenceKey); // referenza con prezzo di riferimento online
    await tx.query(`INSERT INTO com_retail_prices(center_id, reference_key, unit_price_eur, active, ecom_price_eur, ecom_active) VALUES ($1,$2,$3,false,$3,$4)
      ON CONFLICT (center_id, reference_key) DO UPDATE SET ecom_price_eur = EXCLUDED.ecom_price_eur, ecom_active = EXCLUDED.ecom_active`, [i.centerId, i.referenceKey, Number(i.unitPriceEur).toFixed(4), i.active]);
    return { centerId: i.centerId, referenceKey: i.referenceKey, ecomPriceEur: Number(i.unitPriceEur).toFixed(4), active: i.active };
  });
}
export async function ecommerceView(q: Queryable, worldId: string, companyId: string, centerId: string, now: Date) {
  const w = await loadWorldV3522(q, worldId);
  const c = await maybeOne<{ company_id: string; ecommerce_enabled: boolean; site_id: string; district_id:string }>(q, 'SELECT company_id, ecommerce_enabled, site_id, district_id FROM com_retail_centers WHERE id = $1', [centerId]);
  if (!c || c.company_id !== companyId) throw new DomainError('NOT_FOUND', 'Centro inesistente');
  const district = c.district_id;
  const season = seasonPosition(w.clock, w.epoch, now).season;
  const prices = await many<{ reference_key: string; ecom_price_eur: string | null; ecom_active: boolean }>(q, 'SELECT reference_key, ecom_price_eur::text, ecom_active FROM com_retail_prices WHERE center_id = $1 ORDER BY reference_key', [centerId]);
  const orders = await many<{ id: string; reference_key: string; units: number; revenue_eur: string; status: string; dispatched_at: Date; arrive_at: Date }>(q, 'SELECT id, reference_key, units, revenue_eur::text, status, dispatched_at, arrive_at FROM com_ecom_orders WHERE center_id = $1 ORDER BY dispatched_at DESC, seq LIMIT 50', [centerId]);
  const tot = await one<{ n: string; u: string; r: string; p: string; cm: string }>(q, `SELECT count(*)::text AS n, coalesce(sum(units),0)::text AS u, coalesce(sum(revenue_eur),0)::text AS r, coalesce(sum(prep_eur),0)::text AS p, coalesce(sum(commission_eur),0)::text AS cm FROM com_ecom_orders WHERE center_id = $1`, [centerId]);
  const share = ecommerceShare(w);
  const refOf = (k: string) => { try { return ecomReference(w, k).toFixed(2); } catch { return null; } };
  return { active: share !== null, enabled: c.ecommerce_enabled, share, aovEur: Math.round(await aovOf(q, w, companyId, district, season) * 100) / 100,
    prices: prices.map((p) => ({ referenceKey: p.reference_key, ecomPriceEur: p.ecom_price_eur, ecomActive: p.ecom_active, referenceEur: refOf(p.reference_key) })),
    orders: orders.map((o) => ({ id: o.id, referenceKey: o.reference_key, units: o.units, revenueEur: o.revenue_eur, status: o.status, statusLabel: o.status === 'delivered' ? 'consegnato' : 'in consegna', dispatchedAt: o.dispatched_at.toISOString(), arriveAt: o.arrive_at.toISOString() })),
    totals: { orders: Number(tot.n), units: Number(tot.u), revenueEur: tot.r, prepEur: tot.p, commissionEur: tot.cm },
    rules: [`Quota e-commerce fissa ${share === null ? '—' : `${Math.round(share * 100)}%`} del fabbisogno annuo dei privati acquisiti; il resto alla vendita fisica, bacino unico.`, 'Paniere = AOV della campagna d’acquisizione / prezzo (almeno 1 confezione); preparazione 2,5 € per ordine, commissione 1,8%.', 'Portata e stock condivisi con il punto vendita. Olio online anche nei distretti delle campagne attive. Trasporto a carico del cliente, 6 ore simulate di transito extra distretto se manca la tratta.'] };
}
