import {oilStats} from './oil-direct';
import { commercialV11C } from './commercial-policy';
import { firstOrderAt,alignedOrderWindow } from './commercial-start';
import { ecomTick } from './ecommerce';
import { oilLabel,oilLabelFactor,retailBrandFactor } from './retail-marketing';
import { DomainError } from '@olive/shared';
import { repayFromCollection } from './revolving';
import { D, toMoneyString, type Decimal } from '@olive/simulation';
import { ACCOUNT, eventSpec, finishedPlaces, packFormat, retailBuildRealH, retailDemandMultiplier, retailLevels, retailLifeAnnate, seasonPosition } from '@olive/simulation/v3522';
import type pg from 'pg';
import { many, maybeOne, one, withTx, type Queryable, type Tx } from '../../db';
import { vacationCompanyIds } from './vacation-state';
import { lockOwnCash } from '../context';
import { postEntry } from '../ledger';
import { writeOutbox } from '../outbox';
import { scheduleEvent } from '../scheduler';
import { ACCUMULATED_DEPRECIATION_ACCOUNT, DEPRECIATION_ACCOUNT, DIRECT_COST_ACCOUNT, INVENTORY_ACCOUNT, SUPPLIER_PAYABLE_ACCOUNT } from './agri-assets';
import { awardXp, extCostOf } from './progression';
import { loadWorldV3522, type WorldV3522 } from './context';
import { acquiredPrivateLeft, privateAcquisitionActive } from './private-campaigns';
import { ensureDistrictPool, consumeDemand, privateDemandLeft } from './customers';
import { crefFor } from '@olive/simulation/v3522';
import { inventoryOutflowCents } from './agri-ops';
import { consumeCashReservation, consumeReservedLot, reserveCashV3522, reserveLot } from './reservations';
import { openPayable } from './supplier-credit';

/**
 * Centro vendita diretta (Master §10, 3.5.22.9).
 * - Costruzione in `commercial.retail.build_real_h` ore reali senza SAL: liquidità prenotata per intero all'avvio,
 *   nessun pagamento intermedio, pagamento unico con iscrizione dell'edificio (1520) e attivazione al completamento.
 * - Negozio di proprietà indipendente dallo stabilimento; il distretto iniziale resta invariato.
 * - Stock trasferito manualmente da un magazzino attivo dello stesso distretto (nessun trasporto), entro lo stock del livello.
 * - Vendita passiva al tick (`clock.market_update_h`), anche offline: ricavo 4200 e costo del venduto al tick, credito
 *   su 1110; il click trasferisce 1110 → 1000 senza secondo ricavo. Domanda: bacino dei privati del distretto
 *   (condiviso, finito, senza riporto). Il riferimento NPC del prezzo al consumo non è calcolabile dal registro
 *   (MIG-DISC-27): finché manca, il tick non vende.
 */
const money = (d: Decimal) => toMoneyString(d);
const BUILDING_ACCOUNT = '1520'; // edifici (come `industry.BUILDING_ACCOUNT`, senza dipendenza circolare)
const REVENUE = '4200'; const COGS = '5000'; const RECEIVABLE_RETAIL = '1110'; 
const H = 3_600_000;
export const RETAIL_REFERENCE_BLOCK = { reason: 'PARAMETER_MISSING', key: 'oil.blend (C_ref: quality_price_factor, BOMref, process_ref, prep_ref)',
  message: 'Riferimento NPC del prezzo al consumo non calcolabile: componenti di C_ref assenti dal registro (MIG-DISC-27). Nessuna vendita passiva finché non sono definiti' } as const;

/** Riferimento NPC del prezzo al consumo per confezione (Master §9 P_cons). Assente dal registro: blocca la vendita. */
export type ReferenceResolver = (w: WorldV3522, referenceKey: string) => number;
export const registryRetailReference: ReferenceResolver = () => { throw new DomainError('PARAMETER_PENDING', RETAIL_REFERENCE_BLOCK.message, { key: RETAIL_REFERENCE_BLOCK.key }); };

interface SiteRow { id: string; company_id: string; world_id: string; district_id: string; tenure: string; status: string }
interface CenterRow { id: string; world_id: string; company_id: string; site_id: string; district_id: string; level: number; tenure: string; lease_id: string | null; status: string; capex_eur: string; life_annate: number; depreciated_eur: string; started_at: Date; ready_at: Date; active_season_no: number | null; location_id: string | null; version: number }
const CENTER_COLS = 'id, world_id, company_id, site_id, district_id, level, tenure, lease_id, status, capex_eur::text, life_annate, depreciated_eur::text, started_at, ready_at, active_season_no, location_id, version';

/** Preventivo di costruzione: blocchi, costo, durata, vita di ammortamento e gestione annua dal registro. */
export async function retailBuildPreview(q: Queryable, w: WorldV3522, companyId: string, siteId: string, level: number, now: Date) {
  const s = await maybeOne<SiteRow & { site_kind: string }>(q, 'SELECT id, company_id, world_id, district_id, tenure, status, site_kind FROM ind_sites WHERE id = $1', [siteId]);
  if (!s || s.company_id !== companyId || s.world_id !== w.id) throw new DomainError('NOT_FOUND', 'Sede inesistente');
  const levels = retailLevels(w.reg); const lv = levels.find((x) => x.level === level);
  if (!lv) throw new DomainError('VALIDATION_ERROR', `Livello del centro vendita fuori da 1…${levels.length}`);
  const season = seasonPosition(w.clock, w.epoch, now).season;
  const blocked: Array<{ reason: string; message: string }> = [];
  if (s.status !== 'active') blocked.push({ reason: 'SITE', message: 'Sede non attiva' });
  if (await maybeOne(q, `SELECT 1 FROM com_retail_centers WHERE site_id = $1 AND company_id=$2 AND status IN ('building','active')`, [s.id,companyId])) blocked.push({ reason: 'SITE_CAPACITY', message: 'Hai già un centro vendita collegato a questa sede di origine' });
  const buildH = retailBuildRealH(w.reg);
  const readyAt = new Date(now.getTime() + buildH * H);
  const life = retailLifeAnnate(w.reg,'owned',null,season);
  const available = D((await one<{ f: string }>(q, `SELECT (a.balance - coalesce((SELECT sum(amount) FROM cash_reservations WHERE company_id = $1 AND state = 'active'), 0))::text AS f FROM accounts a WHERE a.company_id = $1 AND a.code = '1000'`, [companyId])).f);
  if (available.lt(lv.capexEur)) blocked.push({ reason: 'INSUFFICIENT_FUNDS', message: `Liquidità propria insufficiente: servono ${lv.capexEur} €` });
  return { site: s, level: lv, capexEur: lv.capexEur.toFixed(2), buildRealH: buildH, readyAt, lifeAnnate: life, depreciationEurAnnata: (lv.capexEur / life).toFixed(2), opexEurAnnata: lv.opexEurAnnata.toFixed(2), blocked };
}

export async function startRetailBuild(pool: pg.Pool, i: { worldId: string; companyId: string; siteId: string; level: number; expectedCapexEur: string; idempotencyKey: string; now: Date }) {
  return withTx(pool, async (tx) => {
    const w = await loadWorldV3522(tx, i.worldId);
    await tx.query('SELECT 1 FROM ind_sites WHERE id = $1 AND company_id = $2 FOR UPDATE', [i.siteId, i.companyId]); // serializza le richieste sulla sede
    const prev = await maybeOne<{ id: string; status: string }>(tx, 'SELECT id, status FROM com_retail_centers WHERE company_id = $1 AND idempotency_key = $2', [i.companyId, i.idempotencyKey]);
    if (prev) return { created: false, centerId: prev.id, status: prev.status };
    const p = await retailBuildPreview(tx, w, i.companyId, i.siteId, i.level, i.now);
    if (!D(p.capexEur).eq(i.expectedCapexEur)) throw new DomainError('QUOTE_EXPIRED', 'Preventivo cambiato: ricalcola e conferma di nuovo', { capexEur: p.capexEur });
    if (p.blocked.length) throw new DomainError('ACTION_BLOCKED', p.blocked[0]!.message, { blocked: p.blocked });
    const c = await one<{ id: string }>(tx, `INSERT INTO com_retail_centers(world_id, company_id, site_id, district_id, level, tenure, status, capex_eur, life_annate, started_at, ready_at, idempotency_key)
      VALUES ($1,$2,$3,$4,$5,'owned','building',$6,$7,$8,$9,$10) RETURNING id`, [w.id, i.companyId, i.siteId, p.site.district_id, i.level, p.capexEur, p.lifeAnnate, i.now, p.readyAt, i.idempotencyKey]);
    await reserveCashV3522(tx, { worldId: w.id, companyId: i.companyId, sourceType: 'retail_build', sourceId: c.id, amount: p.capexEur });
    await scheduleEvent(tx, { worldId: w.id, type: 'RETAIL_BUILD_COMPLETE', ...eventSpec('RETAIL_BUILD_COMPLETE'), executeAt: p.readyAt, payload: { centerId: c.id }, idempotencyKey: `retail-build:${c.id}` });
    await writeOutbox(tx, { worldId: w.id, companyId: i.companyId, type: 'RETAIL_BUILD_STARTED', aggregateType: 'com_retail_center', aggregateId: c.id, payload: { level: i.level, capexEur: p.capexEur }, actor: 'engine:3.5.22' });
    return { created: true, centerId: c.id, status: 'building', readyAt: p.readyAt.toISOString() };
  });
}

/** Completamento (evento, idempotente): pagamento unico, edificio 1520, magazzino del centro, attivazione, primo tick. */
export async function completeRetailBuild(tx: Tx, centerId: string, at: Date): Promise<boolean> {
  const c = await maybeOne<CenterRow>(tx, `SELECT ${CENTER_COLS} FROM com_retail_centers WHERE id = $1 FOR UPDATE`, [centerId]);
  if (!c || c.status !== 'building') return false;
  const w = await loadWorldV3522(tx, c.world_id);
  await lockOwnCash(tx, c.company_id);
  await consumeCashReservation(tx, c.company_id, 'retail_build', c.id, c.capex_eur);
  await postEntry(tx, { companyId: c.company_id, eventId: `retail-build:${c.id}`, postingKey: 'capex', effectiveAt: at, description: `Centro vendita livello ${c.level}: investimento al completamento`,
    lines: [{ accountCode: BUILDING_ACCOUNT, debit: c.capex_eur }, { accountCode: ACCOUNT.CASH, credit: c.capex_eur }] });
  const loc = await one<{ id: string }>(tx, `INSERT INTO storage_locations(world_id, company_id, type, name, capacity, decay_class, unit) VALUES ($1,$2,'retail_center',$3,1000000000000,'none','unit') RETURNING id`,
    [c.world_id, c.company_id, `Centro vendita ${c.district_id}`]);
  const season = seasonPosition(w.clock, w.epoch, at).season;
  const life = retailLifeAnnate(w.reg,'owned',null,season);
  await tx.query(`UPDATE com_retail_centers SET status = 'active', activated_at = $2, active_season_no = $3, location_id = $4, life_annate = $5, version = version + 1 WHERE id = $1`, [c.id, at, season, loc.id, life]);
  if(commercialV11C(w))await ensureDistrictPool(tx,w,c.district_id,at);
  await scheduleTick(tx, w, c.id, at);
  await writeOutbox(tx, { worldId: c.world_id, companyId: c.company_id, type: 'RETAIL_CENTER_ACTIVE', aggregateType: 'com_retail_center', aggregateId: c.id, payload: { level: c.level }, actor: 'engine:3.5.22' });
  return true;
}

async function scheduleTick(tx: Tx, w: WorldV3522, centerId: string, from: Date) {
  const tickH=w.reg.param<number>('clock.market_update_h');
  const next=new Date(commercialV11C(w)?alignedOrderWindow(firstOrderAt(w.epoch.getTime(),w.clock.seasonSeconds),from.getTime()+tickH*H,tickH):from.getTime()+tickH*H);
  await scheduleEvent(tx, { worldId: w.id, type: 'RETAIL_TICK', ...eventSpec('RETAIL_TICK'), ...(commercialV11C(w)&&seasonPosition(w.clock,w.epoch,next).elapsedH.eq(0)?{priority:310}:{}), executeAt: next, payload: { centerId }, idempotencyKey: `retail-tick:${centerId}:${next.toISOString()}` });
}

/** Posti pallet occupati dallo stock del centro (formati confezionati). */
async function centerPlaces(q: Queryable, w: WorldV3522, locationId: string): Promise<number> {
  const rows = await many<{ f: string; u: string }>(q, `SELECT attributes->>'formatId' AS f, (quantity / greatest((attributes->>'netPerUnit')::numeric, 0.000001))::text AS u FROM inventory_lots WHERE location_id = $1 AND status = 'available' AND quantity > 0`, [locationId]);
  return rows.reduce((n, r) => n + (r.f ? finishedPlaces(w.reg, r.f, Number(r.u)) : 0), 0);
}

/** Trasferimento manuale e fisico da un magazzino attivo dello stesso distretto al centro (nessun trasporto, nessun rifornimento automatico). */
export async function transferToRetail(pool: pg.Pool, i: { worldId: string; companyId: string; centerId: string; lotId: string; units: number; idempotencyKey: string; now: Date }) {
  return withTx(pool, async (tx) => {
    const w = await loadWorldV3522(tx, i.worldId);
    const ev = `retail-transfer:${i.companyId}:${i.idempotencyKey}`;
    const done = await maybeOne<{ lot_id: string }>(tx, `SELECT lot_id FROM stock_movements WHERE event_id = $1 AND movement_type = 'transfer_in'`, [ev]);
    if (done) return { created: false, lotId: done.lot_id };
    const c = await maybeOne<CenterRow>(tx, `SELECT ${CENTER_COLS} FROM com_retail_centers WHERE id = $1 FOR UPDATE`, [i.centerId]);
    if (!c || c.company_id !== i.companyId || c.world_id !== w.id) throw new DomainError('NOT_FOUND', 'Centro vendita inesistente');
    if (c.status !== 'active') throw new DomainError('ACTION_BLOCKED', 'Centro vendita non attivo', { reason: 'CENTER_NOT_ACTIVE' });
    if (!Number.isInteger(i.units) || i.units <= 0) throw new DomainError('VALIDATION_ERROR', 'Numero di confezioni intero e positivo');
    const l = await maybeOne<{ id: string; quantity: string; reserved_quantity: string; attributes: Record<string, unknown>; site_ref: string | null; type: string; product_code: string; category_code: string; unit: string; quality_score: string; last_quality_at: Date; decay_per_hour: string; produced_at: Date; expires_at: Date | null; cultivar_code: string | null; harvest_season: number | null }>(tx,
      `SELECT l.id, l.quantity::text, l.reserved_quantity::text, l.attributes, s.site_ref, s.type, l.product_code, l.category_code, l.unit, l.quality_score::text, l.last_quality_at, l.decay_per_hour::text, l.produced_at, l.expires_at, l.cultivar_code, l.harvest_season
         FROM inventory_lots l JOIN storage_locations s ON s.id = l.location_id WHERE l.id = $1 AND l.company_id = $2 AND l.status = 'available' FOR UPDATE OF l`, [i.lotId, i.companyId]);
    if (!l || l.type !== 'site_warehouse' || !(await maybeOne(tx, `SELECT 1 FROM ind_sites WHERE id=$1 AND company_id=$2 AND world_id=$3 AND district_id=$4 AND status='active'`,[l.site_ref,i.companyId,w.id,c.district_id])) || !l.attributes.reference) throw new DomainError('NOT_FOUND', 'Lotto confezionato non presente in un magazzino attivo del distretto del negozio');
    if (l.expires_at && l.expires_at.getTime() <= i.now.getTime()) throw new DomainError('ACTION_BLOCKED', 'Lotto scaduto', { reason: 'EXPIRED' });
    if (l.attributes.blocked || l.attributes.wip || !w.reg.param<Record<string,string[]>>('packaging.allowed_channels_by_reference')[String(l.attributes.reference)]?.includes('diretta')) throw new DomainError('ACTION_BLOCKED','Lotto non trasferibile alla vendita diretta');
    const npu = Number(l.attributes.netPerUnit); if (!Number.isFinite(npu) || npu<=0) throw new DomainError('VALIDATION_ERROR','Formato non valido');
    const qty = D(i.units).times(npu);
    if (qty.gt(D(l.quantity).minus(l.reserved_quantity))) throw new DomainError('NO_STOCK', 'Confezioni libere insufficienti nel lotto');
    const lv = retailLevels(w.reg).find((x) => x.level === c.level)!;
    const add = finishedPlaces(w.reg, String(l.attributes.formatId), i.units);
    const used = await centerPlaces(tx, w, c.location_id!);
    if (used + add > lv.stockPallet) throw new DomainError('ACTION_BLOCKED', `Stock del centro insufficiente: ${used + add} posti pallet su ${lv.stockPallet}`, { reason: 'RETAIL_STOCK_FULL' });
    await reserveLot(tx, { worldId: w.id, companyId: i.companyId, lotId: l.id, sourceType: 'retail_transfer', sourceId: ev, quantity: qty.toString() });
    const out = await consumeReservedLot(tx, { companyId: i.companyId, lotId: l.id, sourceType: 'retail_transfer', sourceId: ev, quantity: qty.toString(), eventId: ev, at: i.now });
    const attrs = { ...l.attributes, units: i.units, retailCenterId: c.id };
    const nl = await one<{ id: string }>(tx, `INSERT INTO inventory_lots(world_id, company_id, location_id, product_code, category_code, unit, quantity, book_value, quality_score, last_quality_at, decay_per_hour, produced_at, expires_at, cultivar_code, harvest_season, attributes)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16) RETURNING id`,
      [w.id, i.companyId, c.location_id, l.product_code, l.category_code, l.unit, qty.toString(), out.value, l.quality_score, l.last_quality_at, l.decay_per_hour, l.produced_at, l.expires_at, l.cultivar_code, l.harvest_season, JSON.stringify(attrs)]);
    await tx.query(`INSERT INTO stock_movements(world_id, company_id, event_id, lot_id, movement_type, quantity, value, quality_at, created_at) VALUES ($1,$2,$3,$4,'transfer_in',$5,$6,$7,$8)`,
      [w.id, i.companyId, ev, nl.id, qty.toString(), out.value, Math.max(0, Math.min(100, Number(l.quality_score))).toFixed(4), i.now]);
    await tx.query(`INSERT INTO lot_lineage(parent_lot_id, child_lot_id, consumed_quantity, unit) VALUES ($1,$2,$3,$4)`, [l.id, nl.id, qty.toString(), l.unit]);
    return { created: true, lotId: nl.id };
  });
}

export async function setRetailPrice(pool: pg.Pool, i: { now?:Date; worldId: string; companyId: string; centerId: string; referenceKey: string; unitPriceEur: string; active: boolean; expectedVersion?: number }) {
  return withTx(pool, async (tx) => {
    const w = await loadWorldV3522(tx, i.worldId);
    const c = await maybeOne<CenterRow>(tx, `SELECT ${CENTER_COLS} FROM com_retail_centers WHERE id = $1`, [i.centerId]);
    if (!c || c.company_id !== i.companyId || c.world_id !== w.id) throw new DomainError('NOT_FOUND', 'Centro vendita inesistente');
    if (!w.reg.param<Record<string, string[]>>('packaging.allowed_channels_by_reference')[i.referenceKey]?.includes('diretta')) throw new DomainError('VALIDATION_ERROR', 'Referenza non ammessa alla vendita diretta');
    if (!D(i.unitPriceEur).gt(0)) throw new DomainError('VALIDATION_ERROR', 'Prezzo positivo obbligatorio');
    if(i.active && i.now && commercialV11C(w) && c.status==='active'){
      await tx.query('SELECT id FROM com_retail_centers WHERE id=$1 FOR UPDATE',[c.id]);
      if(!await maybeOne(tx,`SELECT 1 FROM scheduled_events WHERE world_id=$1 AND type='RETAIL_TICK' AND payload->>'centerId'=$2 AND status IN ('pending','running')`,[w.id,c.id])) await scheduleTick(tx,w,c.id,i.now);
    }
    const prev = await maybeOne<{ version: number; unit_price_eur: string; active: boolean }>(tx, 'SELECT version, unit_price_eur::text, active FROM com_retail_prices WHERE center_id = $1 AND reference_key = $2 FOR UPDATE', [c.id, i.referenceKey]);
    if (prev && i.expectedVersion !== undefined && prev.version !== i.expectedVersion) throw new DomainError('QUOTE_EXPIRED', 'Prezzo modificato nel frattempo', { version: prev.version });
    if (prev && D(prev.unit_price_eur).eq(i.unitPriceEur) && prev.active === i.active) return { version: prev.version, created: false };
    const r = prev ? await one<{ version: number }>(tx, 'UPDATE com_retail_prices SET unit_price_eur = $3, active = $4, version = version + 1 WHERE center_id = $1 AND reference_key = $2 RETURNING version', [c.id, i.referenceKey, D(i.unitPriceEur).toFixed(4), i.active])
      : await one<{ version: number }>(tx, 'INSERT INTO com_retail_prices(center_id, reference_key, unit_price_eur, active) VALUES ($1,$2,$3,$4) RETURNING version', [c.id, i.referenceKey, D(i.unitPriceEur).toFixed(4), i.active]);
    return { version: r.version, created: true };
  });
}

/**
 * Tick di vendita passiva (evento, idempotente per istante). Domanda per tick = residuo annuo dei privati del distretto
 * ripartito sui tick rimanenti dell'annata, diviso tra le referenze offerte dello stesso prodotto e moltiplicato per
 * R; capacità = throughput annuo × quota temporale del tick; ripartizione proporzionale con riporto di frazioni.
 */
/**
 * M12-B03 — SOLO ALPHA SANDBOX (sperimentale, in attesa di DEC-251): prezzo al consumo di riferimento della vendita
 * diretta = C_ref/(1 − reference_margin.diretta − commissione) con C_ref da `crefFor` (contenuto all'ancora Q90 dello
 * sfuso, BOMref, process_ref; nessuna preparazione in negozio). Solo olio monocultivar: per mensa e patè il margine di
 * riferimento non esiste e la vendita resta bloccata con motivo. Nel registro ufficiale resta `registryRetailReference`.
 */
export const alphaCrefRetailReference: ReferenceResolver = (w, key) => {
  const r = crefFor(w.reg, key, { consumerAllFamilies: true });
  if ('blocked' in r) throw new DomainError('PARAMETER_PENDING', r.blocked, { key });
  if (r.consumer.diretta === null) throw new DomainError('PARAMETER_PENDING', `Prezzo al consumo di riferimento non definito per ${key}: ${r.consumer.basis}`, { key: 'DEC-251' });
  return r.consumer.diretta;
};
export async function alphaCrefActive(q: Queryable, worldId: string): Promise<boolean> {
  if (process.env.NODE_ENV === 'production') return false;
  const r = await maybeOne<{ cref: string | null }>(q, `SELECT a.params->>'cref' AS cref FROM alpha_market_worlds a JOIN worlds w ON w.id = a.world_id WHERE a.world_id = $1 AND w.clock_mode = 'virtual'`, [worldId]);
  return !!r && r.cref !== '0';
}
/** Tick del centro: vendita fisica, poi e-commerce (M12-B07-B N8) sulla capacità residua del tick. */
export async function retailTick(tx: Tx, centerId: string, at: Date, resolveArg?: ReferenceResolver): Promise<{ sold: number; blocked: string | null; ecomOrders?: number }> {
  const row=await maybeOne<{world_id:string}>(tx,'SELECT world_id FROM com_retail_centers WHERE id=$1',[centerId]);
  if(row){const w=await loadWorldV3522(tx,row.world_id);if(commercialV11C(w)){const first=firstOrderAt(w.epoch.getTime(),w.clock.seasonSeconds);const tick=w.reg.param<number>('clock.market_update_h');const next=alignedOrderWindow(first,at.getTime(),tick);if(at.getTime()!==next){await scheduleTick(tx,w,centerId,new Date(next-tick*H));return {sold:0,blocked:'Vendite dal Day 1 della seconda annata o prossimo tick commerciale'};}}}
  const r = await retailTickPhysical(tx, centerId, at, resolveArg);
  const e = await ecomTick(tx, centerId, at);
  return { ...r, ...(e ? { ecomOrders: e.orders } : {}) };
}
async function retailTickPhysical(tx: Tx, centerId: string, at: Date, resolveArg?: ReferenceResolver): Promise<{ sold: number; blocked: string | null }> {
  const c = await maybeOne<CenterRow>(tx, `SELECT ${CENTER_COLS} FROM com_retail_centers WHERE id = $1 FOR UPDATE`, [centerId]);
  if (!c || c.status !== 'active') return { sold: 0, blocked: 'Centro non attivo' };
  await lockOwnCash(tx,c.company_id);
  await tx.query("SELECT id FROM inventory_lots WHERE location_id=$1 AND status='available' ORDER BY id FOR UPDATE",[c.location_id]);
  const w = await loadWorldV3522(tx, c.world_id);
  const resolve = resolveArg ?? (await alphaCrefActive(tx, w.id) ? alphaCrefRetailReference : registryRetailReference);
  await scheduleTick(tx, w, c.id, at);
  if (await maybeOne(tx, `SELECT 1 FROM com_retail_sales WHERE center_id = $1 AND tick_at = $2 AND channel = 'diretta'`, [c.id, at])) return { sold: 0, blocked: null };
  const district = c.district_id;
  const tickH = w.reg.param<number>('clock.market_update_h'); const seasonH = w.reg.param<number>('clock.season_real_h');
  const pos = seasonPosition(w.clock, w.epoch, at);
  const ticksLeft = Math.max(1, Math.ceil((pos.endsAt.getTime() - at.getTime()) / (tickH * H)));
  const prices = await many<{ reference_key: string; unit_price_eur: string; carry: string }>(tx, 'SELECT reference_key, unit_price_eur::text, carry::text FROM com_retail_prices WHERE center_id = $1 AND active ORDER BY reference_key FOR UPDATE', [c.id]);
  const stockRows=await many<{ref:string;q:string;quality:number}>(tx,`SELECT attributes->>'reference' AS ref,
    coalesce(sum(quality_score*(quantity-reserved_quantity))/nullif(sum(quantity-reserved_quantity),0),90)::float8 quality,
    sum(quantity - reserved_quantity)::text AS q FROM inventory_lots WHERE location_id = $1 AND status = 'available' AND quantity > 0 AND (expires_at IS NULL OR expires_at > $2) GROUP BY 1`, [c.location_id, at]);
  const stock=new Map(stockRows.map(r=>[r.ref,Number(r.q)]));
  const quality=new Map(stockRows.map(r=>[r.ref,r.quality]));
  const offered = prices.filter((p) => (stock.get(p.reference_key) ?? 0) > 0);
  if (!offered.length) return { sold: 0, blocked: 'Nessuna referenza in stock con prezzo' };
  const lv = retailLevels(w.reg).find((x) => x.level === c.level)!;
  const capPallets = lv.throughputPalletAnnata * tickH / seasonH;
  const items: Array<{ key: string; price: number; npu: number; perPallet: number; product: 'oil' | 'table'; demandUnits: number; stockUnits: number; carry: number }> = [];
  // M12-B05-B DEC-258 (sandbox): con l'acquisizione attiva il centro vende solo ai privati acquisiti dall'azienda
  const acq = privateAcquisitionActive(w);
  const leftOf = (p: 'oil' | 'table') => (acq ? acquiredPrivateLeft(tx, w, c.company_id, district, p, at, 'diretta') : privateDemandLeft(tx, w, district, p, at));
  const left: Record<'oil' | 'table', Array<{ customerId: string; left: string }>> = { oil: await leftOf('oil'), table: await leftOf('table') };
  if (acq && left.oil.every((x) => Number(x.left) <= 0) && left.table.every((x) => Number(x.left) <= 0)) return { sold: 0, blocked: 'Nessun cliente privato acquisito con fabbisogno residuo: serve una campagna Social/Search (DEC-258)' };
  const brandFactor=await retailBrandFactor(tx,w,c.company_id,at);
  const label=await oilLabel(tx,c.company_id);
  const byProduct = { oil: offered.filter((p) => p.reference_key.split('|')[3] === 'IM').length, table: offered.filter((p) => p.reference_key.split('|')[3] !== 'IM').length };
  const unresolved: string[] = [];
  for (const p of offered) {
    let ref: number;
    // M12-B03: una referenza senza riferimento non blocca le altre (prima il tick si fermava alla prima)
    try { ref = resolve(w, p.reference_key); } catch (e) { unresolved.push((e as Error).message); continue; }
    const f = packFormat(w.reg, p.reference_key.split('|')[4]!)!; const product = p.reference_key.split('|')[3] === 'IM' ? 'oil' : 'table';
    const need = left[product].reduce((a, x) => a + Number(x.left), 0) / ticksLeft / Math.max(1, byProduct[product]);
    const factor=product==='oil' && commercialV11C(w)?qualityPremium(quality.get(p.reference_key)??90):1;
    const mult = retailDemandMultiplier(w.reg, Number(p.unit_price_eur), ref * brandFactor * factor * oilLabelFactor(label,p.reference_key));
    items.push({ key: p.reference_key, price: Number(p.unit_price_eur), npu: f.netto, perPallet: f.unita_pallet || 1, product, demandUnits: need * mult / f.netto, stockUnits: Math.floor((stock.get(p.reference_key)! + 1e-9) / f.netto), carry: Number(p.carry) });
  }
  if (!items.length) return { sold: 0, blocked: unresolved[0] ?? 'Nessuna referenza vendibile' };
  // capacità in pallet equivalenti ripartita in proporzione alla domanda servibile; riporto delle frazioni, niente arretrato
  const servablePe = items.map((it) => Math.max(0, Math.min(it.demandUnits, it.stockUnits)) / it.perPallet);
  const tot = servablePe.reduce((a, b) => a + b, 0); const scale = tot > capPallets && tot > 0 ? capPallets / tot : 1;
  let soldTotal = 0;
  for (const [k, it] of items.entries()) {
    if (servablePe[k]! <= 0) { await tx.query('UPDATE com_retail_prices SET carry = 0 WHERE center_id = $1 AND reference_key = $2', [c.id, it.key]); continue; }
    const x = servablePe[k]! * scale * it.perPallet + it.carry;
    let units = Math.min(Math.floor(x + 1e-9), it.stockUnits);
    if(acq && commercialV11C(w) && it.product==='oil'){
      const limit=left.oil.reduce((s,r)=>s+Number(r.left),0);
      units=Math.min(units,Math.floor(limit/it.npu+1e-9));
    }
    // la domanda reale del bacino è il limite: consumo tra le coorti dei privati in proporzione al residuo
    const want = D(units).times(it.npu); let got = D(0);
    const pool = left[it.product]; const poolTot = pool.reduce((a, r) => a.plus(r.left), D(0));
    if (units > 0 && poolTot.gt(0)) {
      for (const [j, r] of pool.entries()) {
        const share = j === pool.length - 1 ? want.minus(got) : want.times(r.left).div(poolTot).toDecimalPlaces(3, 1);
        if (share.lte(0)) continue;
        got = got.plus(await consumeDemand(tx, w, { customerId: r.customerId, companyId: c.company_id, product: it.product, quantity: share.toFixed(3), sourceType: 'retail_sale', sourceId: `${c.id}:${at.toISOString()}:${it.key}`, at, exact: false }));
      }
      if (acq) { const fresh = await leftOf(it.product); for (const [j2, r] of pool.entries()) r.left = fresh[j2]!.left; }
      else for (const r of pool) r.left = (await one<{ v: string }>(tx, `SELECT ${it.product === 'oil' ? 'oil_l_remaining' : 'table_kg_remaining'}::text AS v FROM com_customer_season WHERE customer_id = $1 AND season_no = $2`, [r.customerId, pos.season])).v;
    }
    units = Math.min(units, Math.floor(got.div(it.npu).toNumber() + 1e-9));
    const carry = units >= it.stockUnits ? 0 : Math.max(0, Math.min(0.999999, x - units));
    await tx.query('UPDATE com_retail_prices SET carry = $3 WHERE center_id = $1 AND reference_key = $2', [c.id, it.key, carry.toFixed(6)]);
    if (units <= 0) continue;
    await postRetailSale(tx, w, c, it.key, units, it.npu, D(it.price), at);
    soldTotal += units;
  }
  return { sold: soldTotal, blocked: null };
}

/** Vendita al tick: consumo FIFO dei lotti del centro, ricavo 4200 su 1110 e costo del venduto (un'unica volta per istante). */
async function postRetailSale(tx: Tx, w: WorldV3522, c: CenterRow, key: string, units: number, npu: number, price: Decimal, at: Date) {
  const ev = `retail-sale:${c.id}:${at.toISOString()}:${key}`;
  let need = D(units).times(npu); let cogs = D(0); let ext = D(0);
  for (const l of await many<{ id: string; free: string }>(tx, `SELECT id, (quantity - reserved_quantity)::text AS free FROM inventory_lots WHERE location_id = $1 AND attributes->>'reference' = $2 AND status = 'available' AND quantity > reserved_quantity AND (expires_at IS NULL OR expires_at > $3) ORDER BY expires_at NULLS LAST, produced_at, created_at, id FOR UPDATE`, [c.location_id, key, at])) {
    if (need.lte(0)) break;
    const take = need.lt(l.free) ? need : D(l.free);
    await reserveLot(tx, { worldId: w.id, companyId: c.company_id, lotId: l.id, sourceType: 'retail_sale', sourceId: ev, quantity: take.toString() });
    ext = ext.plus(await extCostOf(tx, l.id, take));
    cogs = cogs.plus((await consumeReservedLot(tx, { companyId: c.company_id, lotId: l.id, sourceType: 'retail_sale', sourceId: ev, quantity: take.toString(), eventId: ev, at })).value);
    need = need.minus(take);
  }
  if (need.gt(0)) throw new DomainError('NO_STOCK','Giacenza del negozio cambiata durante la vendita');
  const revenue = price.times(units).toDecimalPlaces(2);
  await postEntry(tx, { companyId: c.company_id, eventId: ev, postingKey: 'sale', effectiveAt: at, description: `Vendita diretta ${units} pz (${key})`, lines: [{ accountCode: RECEIVABLE_RETAIL, debit: money(revenue) }, { accountCode: REVENUE, credit: money(revenue) }] });
  // M12-B03: costo del venduto al centesimo pari alla riduzione dei lotti rispetto ai conti di magazzino (nessun residuo)
  await lockOwnCash(tx, c.company_id);
  const cg = await inventoryOutflowCents(tx, c.company_id);
  if (cg.gt(0)) await postEntry(tx, { companyId: c.company_id, eventId: ev, postingKey: 'cogs', effectiveAt: at, description: 'Costo del venduto (vendita diretta)', lines: [{ accountCode: COGS, debit: money(cg) }, { accountCode: INVENTORY_ACCOUNT, credit: money(cg) }] });
  await tx.query('INSERT INTO com_retail_sales(center_id, company_id, tick_at, reference_key, units, revenue_eur, cogs_eur) VALUES ($1,$2,$3,$4,$5,$6,$7)', [c.id, c.company_id, at, key, units, money(revenue), cogs.toFixed(4)]);
  await awardXp(tx, { worldId: w.id, companyId: c.company_id, eventId: ev, source: 'retail', revenueNetEur: revenue, extCostEur: ext, at }); // M09-S02: XP alla vendita diretta
}

async function uncollected(q: Queryable, centerId: string): Promise<Decimal> {
  const r = await one<{ s: string; c: string }>(q, `SELECT (SELECT coalesce(sum(revenue_eur),0) FROM com_retail_sales WHERE center_id = $1)::text AS s, (SELECT coalesce(sum(amount_eur),0) FROM com_retail_collections WHERE center_id = $1)::text AS c`, [centerId]);
  return D(r.s).minus(r.c);
}

/** Riscossione al click: 1110 → 1000, nessun secondo ricavo; idempotente sulla chiave. */
export async function collectRetail(pool: pg.Pool, i: { worldId: string; companyId: string; centerId: string; idempotencyKey: string; now: Date }) {
  return withTx(pool, async (tx) => {
    const c = await maybeOne<CenterRow>(tx, `SELECT ${CENTER_COLS} FROM com_retail_centers WHERE id = $1 FOR UPDATE`, [i.centerId]);
    if (!c || c.company_id !== i.companyId || c.world_id !== i.worldId) throw new DomainError('NOT_FOUND', 'Centro vendita inesistente');
    const prev = await maybeOne<{ amount_eur: string }>(tx, 'SELECT amount_eur::text FROM com_retail_collections WHERE company_id = $1 AND idempotency_key = $2', [i.companyId, i.idempotencyKey]);
    if (prev) return { created: false, amountEur: prev.amount_eur };
    const amt = await uncollected(tx, c.id);
    if (!amt.gt(0)) throw new DomainError('ACTION_BLOCKED', 'Nessun incasso da riscuotere', { reason: 'NOTHING_TO_COLLECT' });
    await lockOwnCash(tx, c.company_id);
    await postEntry(tx, { companyId: c.company_id, eventId: `retail-collect:${c.id}:${i.idempotencyKey}`, postingKey: 'collect', effectiveAt: i.now, description: 'Riscossione incassi del centro vendita',
      lines: [{ accountCode: ACCOUNT.CASH, debit: money(amt) }, { accountCode: RECEIVABLE_RETAIL, credit: money(amt) }] });
    await tx.query('INSERT INTO com_retail_collections(center_id, company_id, amount_eur, at, idempotency_key) VALUES ($1,$2,$3,$4,$5)', [c.id, c.company_id, money(amt), i.now, i.idempotencyKey]);
    await repayFromCollection(tx, { companyId: c.company_id, collectedEur: D(amt), ref: `retail-collect:${c.id}:${i.idempotencyKey}`, at: i.now }); // MIG-DISC-31
    return { created: true, amountEur: money(amt) };
  });
}

/** Chiusura d'annata dei centri attivi: ammortamento sulla vita (affitto: residuo del contratto) e gestione (cassa o debito). */
export async function chargeRetailForSeason(tx: Tx, worldId: string, seasonNo: number, at: Date): Promise<void> {
  const w = await loadWorldV3522(tx, worldId);
  const vac = await vacationCompanyIds(tx, worldId, at);
  for (const c of await many<CenterRow>(tx, `SELECT ${CENTER_COLS} FROM com_retail_centers WHERE world_id = $1 AND status = 'active' AND active_season_no <= $2 ORDER BY company_id, site_id FOR UPDATE`, [worldId, seasonNo])) {
    if (vac.has(c.company_id)) continue; // M11-S02: vendite e gestione sospese in vacanza
    const lv = retailLevels(w.reg).find((x) => x.level === c.level)!;
    const residual = D(c.capex_eur).minus(c.depreciated_eur);
    const quota = D(c.capex_eur).div(c.life_annate).toDecimalPlaces(2);
    const dep = quota.gt(residual) ? residual : quota; const opex = D(lv.opexEurAnnata);
    const ins = await maybeOne(tx, 'INSERT INTO com_retail_season_charges(center_id, season_no, depreciation_eur, opex_eur) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING RETURNING center_id', [c.id, seasonNo, money(dep), money(opex)]);
    if (!ins) continue;
    const ev = `retail-season:${c.id}:${seasonNo}`;
    if (dep.gt(0)) {
      await postEntry(tx, { companyId: c.company_id, eventId: ev, postingKey: 'depreciation', effectiveAt: at, description: `Ammortamento centro vendita annata ${seasonNo}`, lines: [{ accountCode: DEPRECIATION_ACCOUNT, debit: money(dep) }, { accountCode: ACCUMULATED_DEPRECIATION_ACCOUNT, credit: money(dep) }] });
      await tx.query('UPDATE com_retail_centers SET depreciated_eur = depreciated_eur + $2 WHERE id = $1', [c.id, money(dep)]);
    }
    if (opex.gt(0)) {
      const cash = await lockOwnCash(tx, c.company_id); const paid = cash.gte(opex);
      await postEntry(tx, { companyId: c.company_id, eventId: ev, postingKey: 'opex', effectiveAt: at, description: `Gestione centro vendita annata ${seasonNo}`, lines: [{ accountCode: DIRECT_COST_ACCOUNT, debit: money(opex) }, { accountCode: paid ? ACCOUNT.CASH : SUPPLIER_PAYABLE_ACCOUNT, credit: money(opex) }] });
      if (!paid) await openPayable(tx, { worldId, companyId: c.company_id, origin: 'retail_opex', sourceRef: `${c.id}:${seasonNo}`, description: `Gestione centro vendita annata ${seasonNo} non pagata`, amount: money(opex), at });
    }
  }
}

/** Compatibilità con chiamanti storici: il negozio non è più un bene della locazione. */
export async function closeRetailForLeaseEnd(_tx: Tx, _siteId: string, _at: Date): Promise<void> {}

interface RetailExpansion {id:string; center_id:string; company_id:string; world_id:string; from_level:number; to_level:number; cost_eur:string; ready_at:Date; status:string}
const EXP_COLS='id,center_id,company_id,world_id,from_level,to_level,cost_eur::text,ready_at,status';
async function expansionView(q:Queryable,w:WorldV3522,c:CenterRow){
 if(c.status!=='active')return null;
 const running=await maybeOne<RetailExpansion>(q,`SELECT ${EXP_COLS} FROM com_retail_expansions WHERE center_id=$1 AND status='running'`,[c.id]);
 if(running)return {running:true,to:running.to_level,costEur:running.cost_eur,readyAt:running.ready_at.toISOString(),blocked:null};
 const levels=retailLevels(w.reg), next=levels.find(l=>l.level===c.level+1);
 if(!next)return null;
 const cost=D(next.capexEur).minus(levels.find(l=>l.level===c.level)!.capexEur);
 const free=D((await one<{f:string}>(q,`SELECT (a.balance-coalesce((SELECT sum(amount) FROM cash_reservations WHERE company_id=$1 AND state='active'),0))::text f FROM accounts a WHERE a.company_id=$1 AND a.code='1000'`,[c.company_id])).f);
 return {running:false,to:next.level,costEur:money(cost),readyAt:null,blocked:free.lt(cost)?'Liquidità propria insufficiente':null};
}
export async function startRetailExpansion(pool:pg.Pool,i:{worldId:string;companyId:string;centerId:string;expectedLevel:number;expectedCostEur:string;now:Date;idempotencyKey:string}){
 return withTx(pool,async tx=>{
  const w=await loadWorldV3522(tx,i.worldId);
  const c=await maybeOne<CenterRow>(tx,`SELECT ${CENTER_COLS} FROM com_retail_centers WHERE id=$1 FOR UPDATE`,[i.centerId]);
  if(!c||c.company_id!==i.companyId||c.world_id!==w.id)throw new DomainError('NOT_FOUND','Centro vendita inesistente');
  const prev=await maybeOne<RetailExpansion>(tx,`SELECT ${EXP_COLS} FROM com_retail_expansions WHERE company_id=$1 AND idempotency_key=$2`,[i.companyId,i.idempotencyKey]);
  if(prev){if(prev.center_id!==c.id||prev.from_level!==i.expectedLevel||!D(prev.cost_eur).eq(i.expectedCostEur))throw new DomainError('IDEMPOTENCY_KEY_REUSED','Chiave già usata');return {created:false,expansionId:prev.id,readyAt:prev.ready_at.toISOString()};}
  const p=await expansionView(tx,w,c);
  if(!p||p.running||p.blocked)throw new DomainError('ACTION_BLOCKED',p?.blocked??'Ampliamento non disponibile');
  if(c.level!==i.expectedLevel||!D(p.costEur).eq(i.expectedCostEur))throw new DomainError('QUOTE_EXPIRED','Preventivo cambiato');
  const readyAt=new Date(i.now.getTime()+retailBuildRealH(w.reg)*H);
  const e=await one<{id:string}>(tx,`INSERT INTO com_retail_expansions(center_id,world_id,company_id,from_level,to_level,cost_eur,started_at,ready_at,idempotency_key) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,[c.id,w.id,c.company_id,c.level,p.to,p.costEur,i.now,readyAt,i.idempotencyKey]);
  await reserveCashV3522(tx,{worldId:w.id,companyId:c.company_id,sourceType:'retail_expansion',sourceId:e.id,amount:p.costEur});
  await scheduleEvent(tx,{worldId:w.id,companyId:c.company_id,type:'RETAIL_BUILD_COMPLETE',...eventSpec('RETAIL_BUILD_COMPLETE'),executeAt:readyAt,payload:{centerId:c.id,expansionId:e.id},idempotencyKey:`retail-expand:${e.id}`});
  return {created:true,expansionId:e.id,readyAt:readyAt.toISOString()};
 });
}
export async function completeRetailExpansion(tx:Tx,expansionId:string,at:Date):Promise<boolean>{
 const initial=await maybeOne<{center_id:string}>(tx,'SELECT center_id FROM com_retail_expansions WHERE id=$1',[expansionId]);if(!initial)return false;
 const c=await one<CenterRow>(tx,`SELECT ${CENTER_COLS} FROM com_retail_centers WHERE id=$1 FOR UPDATE`,[initial.center_id]);
 const e=await one<RetailExpansion>(tx,`SELECT ${EXP_COLS} FROM com_retail_expansions WHERE id=$1 FOR UPDATE`,[expansionId]);
 if(e.status!=='running')return false;
 if(at<e.ready_at||c.status!=='active'||c.level!==e.from_level)throw new DomainError('ACTION_BLOCKED','Ampliamento non pronto o livello non valido');
 await lockOwnCash(tx,c.company_id);
 await consumeCashReservation(tx,c.company_id,'retail_expansion',e.id,e.cost_eur);
 await postEntry(tx,{companyId:c.company_id,eventId:`retail-expand:${e.id}`,postingKey:'capex',effectiveAt:at,description:`Ampliamento negozio L${e.to_level}`,lines:[{accountCode:BUILDING_ACCOUNT,debit:e.cost_eur},{accountCode:ACCOUNT.CASH,credit:e.cost_eur}]});
 await tx.query('UPDATE com_retail_centers SET level=$2,capex_eur=capex_eur+$3,version=version+1 WHERE id=$1',[c.id,e.to_level,e.cost_eur]);
 await tx.query("UPDATE com_retail_expansions SET status='completed' WHERE id=$1",[e.id]);
 return true;
}

export async function retailCenterView(q: Queryable, w: WorldV3522, companyId: string, now: Date) {
  const centers = await many<CenterRow & { activated_at: Date | null; closed_at: Date | null }>(q, `SELECT ${CENTER_COLS}, activated_at, closed_at FROM com_retail_centers WHERE company_id = $1 ORDER BY started_at, id`, [companyId]);
  const out = [];
  for (const c of centers) {
    const lv = retailLevels(w.reg).find((x) => x.level === c.level)!;
    const stock = c.location_id ? await many<{ id: string; ref: string; q: string; npu: string; quality: string; reserved: string }>(q, `SELECT id, attributes->>'reference' AS ref, quantity::text AS q, reserved_quantity::text AS reserved, attributes->>'netPerUnit' AS npu, quality_score::text AS quality FROM inventory_lots WHERE location_id = $1 AND status = 'available' AND quantity > 0 ORDER BY produced_at, id`, [c.location_id]) : [];
    const prices = await many<{ reference_key: string; unit_price_eur: string; active: boolean; version: number }>(q, 'SELECT reference_key, unit_price_eur::text, active, version FROM com_retail_prices WHERE center_id = $1 ORDER BY reference_key', [c.id]);
    const sales = await one<{ u: string; r: string }>(q, 'SELECT coalesce(sum(units),0)::text AS u, coalesce(sum(revenue_eur),0)::text AS r FROM com_retail_sales WHERE center_id = $1', [c.id]);
    const oil= c.status==='active' && commercialV11C(w) && privateAcquisitionActive(w) ? await oilStats(q,w,companyId,c.id,c.district_id,now) : null;
    const net=(key:string)=>packFormat(w.reg,key.split('|')[4]!)?.netto??0;
    async function dashboard(o:NonNullable<typeof oil>){
      const resolve=await alphaCrefActive(q,w.id);
      const brand=await retailBrandFactor(q,w,companyId,now);
      const label=await oilLabel(q,companyId);
      const lots=await many<{key:string;free:number;quality:number}>(q,`SELECT attributes->>'reference' key,
        coalesce(sum(quality_score*(quantity-reserved_quantity))/nullif(sum(quantity-reserved_quantity),0),90)::float8 quality,sum(quantity-reserved_quantity)::float8 free FROM inventory_lots WHERE location_id=$1 AND product_code='OIL' AND status='available' AND quantity>reserved_quantity AND (expires_at IS NULL OR expires_at>$2) GROUP BY 1`,[c.location_id,now]);
      const offers=lots.map(x=>{
        const price=prices.find(p=>p.reference_key===x.key && p.active);
        let ref=0;
        try{if(resolve) ref=alphaCrefRetailReference(w,x.key)*qualityPremium(x.quality)*brand*oilLabelFactor(label,x.key)}catch{ref=0}
        const ratio=price&&ref?Number(price.unit_price_eur)/ref:null;
        const reason=!price?'Salva il prezzo':!ref?'Riferimento assente':x.free<net(x.key)?'Quantità insufficiente':'';
        return {...x,ratio,reason,ref,labelBoost:oilLabelFactor(label,x.key)>1};
      });
      const viable=offers.filter(f=>!f.reason);
      const status=o.season<2?'Vendite dalla seconda annata':!o.next?(o.failed?'Evento di vendita fallito. Salva di nuovo il prezzo':'Evento assente. Salva di nuovo il prezzo'):o.next.getTime()<now.getTime()?'Aggiornamento in ritardo':!lots.length?'Trasferisci olio confezionato libero e non scaduto':!viable.length?'Nessun formato vendibile':o.litres<Math.min(...viable.map(f=>net(f.key)))?'Domanda residua inferiore a una confezione':'In vendita';
      const sum=(f:(r:typeof o.sales[number])=>number)=>o.sales.reduce((n,r)=>n+f(r),0);
      return {label,district:o.district,paid:o.paid,organic:o.organic,repeat:o.repeat,litres:o.litres,spend:o.spend,offers,status,next:o.next?.toISOString()??null,
        available:lots.reduce((s,r)=>s+r.free,0),sold:sum(r=>r.units*net(r.key)),recent:sum(r=>r.recent*net(r.key)),revenue:sum(r=>r.revenue),margin:sum(r=>r.margin)};
    }
    out.push({ oil:oil?await dashboard(oil):null,id: c.id, siteId: c.site_id, district:c.district_id, expansion:await expansionView(q,w,c), level: c.level, tenure: c.tenure, status: c.status, capexEur: c.capex_eur, lifeAnnate: c.life_annate, depreciatedEur: c.depreciated_eur, readyAt: c.ready_at.toISOString(),
      stockPallet: lv.stockPallet, usedPallet: c.location_id ? await centerPlaces(q, w, c.location_id) : 0,
      stock: stock.map((l) => ({ lotId: l.id, referenceKey: l.ref, units: Math.floor(Number(l.q) / Number(l.npu) + 1e-9), reservedUnits:Math.floor(Number(l.reserved)/Number(l.npu)+1e-9), quality: Number(l.quality) })),
      prices: prices.map((p) => ({ referenceKey: p.reference_key, unitPriceEur: p.unit_price_eur, active: p.active, version: p.version })),
      soldUnits: Number(sales.u), revenueEur: money(D(sales.r)), uncollectedEur: money(await uncollected(q, c.id)), stockout: c.status === 'active' && stock.length === 0 });
  }
  void now;
  return out;
}

/** Lotti confezionati trasferibili: magazzino della sede del centro, referenza ammessa alla vendita diretta, non scaduti, liberi. */
export async function retailTransferableLots(q: Queryable, worldId: string, companyId: string, centerId: string, now: Date) {
  const w = await loadWorldV3522(q, worldId);
  const c = await maybeOne<{ site_id: string; district_id:string; company_id: string; location_id:string|null; world_id:string; status:string; level:number }>(q, 'SELECT site_id, district_id, company_id, location_id, world_id, status, level FROM com_retail_centers WHERE id = $1', [centerId]);
  if (!c || c.company_id !== companyId || c.world_id!==worldId) throw new DomainError('NOT_FOUND', 'Centro vendita inesistente');
  const allowed = w.reg.param<Record<string, string[]>>('packaging.allowed_channels_by_reference');
  if (c.status!=='active'||!c.location_id) return [];
  const freePlaces=Math.max(0,retailLevels(w.reg).find(x=>x.level===c.level)!.stockPallet-await centerPlaces(q,w,c.location_id));
  const rows = await many<{ id: string; ref: string; free: string; npu: string; format:string }>(q, `SELECT l.id, l.attributes->>'reference' AS ref, (l.quantity - l.reserved_quantity)::text AS free, l.attributes->>'netPerUnit' AS npu, l.attributes->>'formatId' AS format
     FROM inventory_lots l JOIN storage_locations s ON s.id = l.location_id JOIN ind_sites si ON si.id=s.site_ref AND si.status='active' AND si.company_id=l.company_id WHERE si.district_id = $1 AND s.type = 'site_warehouse' AND l.company_id = $2 AND l.status = 'available' AND l.attributes ? 'reference'
       AND l.quantity > l.reserved_quantity AND coalesce(l.attributes->>'blocked','false')='false' AND coalesce(l.attributes->>'wip','false')='false' AND (l.expires_at IS NULL OR l.expires_at > $3) ORDER BY l.produced_at, l.id`, [c.district_id, companyId, now]);
  return rows.filter(r=>allowed[r.ref]?.includes('diretta')&&Number(r.npu)>0).map(r=>{
    const units=D(r.free).div(r.npu).floor().toNumber();
    const per=packFormat(w.reg,r.format)?.unita_pallet??0;
    const maxUnits=Math.min(units,per>0?Math.floor(freePlaces*per):units,10_000_000);
    return {id:r.id,reference:r.ref,units,maxUnits};
  }).filter(r=>r.units>0);
}

function qualityPremium(q:number){return Math.max(0.82,Math.min(1.06,1+(q-90)*0.006))}
