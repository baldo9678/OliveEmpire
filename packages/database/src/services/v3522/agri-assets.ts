import { DomainError } from '@olive/shared';
import { createHash } from 'node:crypto';
import { coverWithRevolving } from './revolving';
import { D, toMoneyString } from '@olive/simulation';
import {
  ACCOUNT, agriMachines, districtById, eventSpec, machineById, machineNullFields, materialQuote, seasonPosition, FERTILIZER_SKUS, PHYTO_SKUS,
  type AgriMachine,
} from '@olive/simulation/v3522';
import { many, maybeOne, one, withTx, type Queryable, type Tx } from '../../db';
import { vacationCompanyIds } from './vacation-state';
import { postEntry } from '../ledger';
import { writeOutbox } from '../outbox';
import { scheduleEvent } from '../scheduler';
import { lockOwnCash } from '../context';
import { loadWorldV3522 } from './context';
import { consumeCashReservation, reserveCashV3522 } from './reservations';
import { invoiceSupplierCredit, openPayable, reserveSupplierCredit } from './supplier-credit';
import { assertMachinesNotAtAuction } from './auctions';
import type pg from 'pg';

/**
 * M03-S03/S05 — Cespiti agricoli e materiali del motore 3.5.22 (Master §5): acquisto di mezzi propri vincolati al
 * distretto (conto 1530), acquisto di concimi/fitofarmaci dai fornitori NPC con consegna nel deposito del distretto
 * (lotti M01, conto 1200), ammortamento e manutenzione d'annata dei mezzi e degli impianti irrigui.
 * Nessun parametro inventato: i null del catalogo sono classificati e non bloccano l'acquisto.
 */
export const MACHINE_ASSET_ACCOUNT = '1530';
export const IRRIGATION_ASSET_ACCOUNT = '1510';
export const INVENTORY_ACCOUNT = '1200';
export const DIRECT_COST_ACCOUNT = '5100';
export const DEPRECIATION_ACCOUNT = '5600';
export const ACCUMULATED_DEPRECIATION_ACCOUNT = '1590';
export const SUPPLIER_PAYABLE_ACCOUNT = '2000';
/** Capacità tecnica dei depositi agricoli: nessun limite di spazio definito dal Master per i materiali agricoli (non vincolante). */
export const DEPOT_TECHNICAL_CAPACITY = '1000000000000';

export interface MachineAssetDto {
  id: string; machineId: string; asset: string; tier: string | null; districtId: string; capexEur: string; lifeAnnate: number;
  depreciatedEur: string; bookValueEur: string; acquiredAt: string; acquiredSeasonNo: number;
}
const assetDto = (r: { id: string; machine_id: string; asset: string; tier: string | null; district_id: string; capex_eur: string; life_annate: number; depreciated_eur: string; acquired_at: Date; acquired_season_no: number }): MachineAssetDto => ({
  id: r.id, machineId: r.machine_id, asset: r.asset, tier: r.tier, districtId: r.district_id, capexEur: r.capex_eur, lifeAnnate: r.life_annate,
  depreciatedEur: r.depreciated_eur, bookValueEur: toMoneyString(D(r.capex_eur).minus(r.depreciated_eur)), acquiredAt: r.acquired_at.toISOString(), acquiredSeasonNo: r.acquired_season_no,
});
export async function ownedMachines(q: Queryable, companyId: string, districtId?: string): Promise<MachineAssetDto[]> {
  const rows = await many<Parameters<typeof assetDto>[0]>(q,
    `SELECT id, machine_id, asset, tier, district_id, capex_eur::text, life_annate, depreciated_eur::text, acquired_at, acquired_season_no
       FROM agri_machine_assets WHERE company_id = $1 ${districtId ? 'AND district_id = $2' : ''} ORDER BY acquired_at, id`, districtId ? [companyId, districtId] : [companyId]);
  return rows.map(assetDto);
}
export async function ownedMachineRows(q: Queryable, companyId: string, ids: string[]): Promise<Array<{ id: string; districtId: string; spec: AgriMachine }>> {
  if (!ids.length) return [];
  const w = await one<{ world_id: string }>(q, 'SELECT world_id FROM companies WHERE id = $1', [companyId]);
  const reg = (await loadWorldV3522(q, w.world_id)).reg;
  const rows = await many<{ id: string; machine_id: string; district_id: string }>(q, 'SELECT id, machine_id, district_id FROM agri_machine_assets WHERE company_id = $1 AND id = ANY($2::uuid[])', [companyId, ids]);
  if (rows.length !== new Set(ids).size) throw new DomainError('NOT_FOUND', 'Mezzo inesistente o di un\'altra azienda');
  await assertMachinesNotAtAuction(q, ids);
  return rows.map((r) => ({ id: r.id, districtId: r.district_id, spec: machineById(reg, r.machine_id)! }));
}

export async function machinesView(q: Queryable, worldId: string, companyId: string) {
  const w = await loadWorldV3522(q, worldId);
  return {
    catalog: agriMachines(w.reg).map((m) => ({
      id: m.id, asset: m.asset, tier: m.tier, capexEur: toMoneyString(m.capex), lifeAnnate: m.lifeAnnate, tractorMin: m.tractorMin,
      capacityPerWorkH: m.capacityPerWorkH, unit: m.unit, hourlyEur: m.hourlyEur === null ? null : toMoneyString(m.hourlyEur), tank: m.tank, refillH: m.refillH, powerCv: m.powerCv,
      nullFields: machineNullFields(m), purchasable: true,
    })),
    owned: await ownedMachines(q, companyId),
    maintenanceFraction: w.reg.param<number>('agriculture.maintenance_asset_fraction'),
  };
}

/** Acquisto di un mezzo: prezzo di catalogo, liquidità propria, cespite 1530 / cassa 1000, vincolato al distretto. */
export async function buyMachine(pool: pg.Pool, i: { worldId: string; companyId: string; userId: string; districtId: string; machineId: string; idempotencyKey: string; now: Date; expectedCapexEur?: string }) {
  return withTx(pool, async (tx) => {
    const prev = await maybeOne<{ id: string; machine_id: string; district_id: string }>(tx, 'SELECT id, machine_id, district_id FROM agri_machine_assets WHERE company_id = $1 AND idempotency_key = $2', [i.companyId, i.idempotencyKey]);
    if (prev) {
      if (prev.machine_id !== i.machineId || prev.district_id !== i.districtId) throw new DomainError('IDEMPOTENCY_KEY_REUSED', 'Chiave già usata per un altro acquisto');
      return { created: false, asset: (await ownedMachines(tx, i.companyId)).find((a) => a.id === prev.id)! };
    }
    const w = await loadWorldV3522(tx, i.worldId);
    const m = machineById(w.reg, i.machineId);
    if (!m) throw new DomainError('NOT_FOUND', 'Mezzo inesistente nel catalogo');
    if (!districtById(w.reg, i.districtId)) throw new DomainError('NOT_FOUND', 'Distretto inesistente');
    const capex = toMoneyString(m.capex);
    if (i.expectedCapexEur && i.expectedCapexEur !== capex) throw new DomainError('QUOTE_EXPIRED', 'Prezzo cambiato: ricalcolato, conferma di nuovo');
    const available = await lockOwnCash(tx, i.companyId);
    if (available.lt(capex)) throw new DomainError('INSUFFICIENT_FUNDS', 'Liquidità propria insufficiente', { required: capex, available: toMoneyString(available) });
    const season = seasonPosition(w.clock, w.epoch, i.now).season;
    const row = await one<{ id: string }>(tx,
      `INSERT INTO agri_machine_assets(world_id, company_id, district_id, machine_id, asset, tier, capex_eur, life_annate, acquired_at, acquired_season_no, balance_version_id, idempotency_key)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING id`,
      [i.worldId, i.companyId, i.districtId, m.id, m.asset, m.tier, capex, m.lifeAnnate, i.now, season, w.balanceVersionId, i.idempotencyKey]);
    await postEntry(tx, { companyId: i.companyId, eventId: `agri-machine:${row.id}`, postingKey: 'capex', effectiveAt: i.now,
      description: `Acquisto mezzo agricolo ${m.id} (${i.districtId})`, lines: [{ accountCode: MACHINE_ASSET_ACCOUNT, debit: capex }, { accountCode: ACCOUNT.CASH, credit: capex }] });
    await writeOutbox(tx, { worldId: i.worldId, companyId: i.companyId, type: 'AGRI_MACHINE_BOUGHT', aggregateType: 'agri_machine', aggregateId: row.id,
      payload: { machineId: m.id, districtId: i.districtId, capexEur: capex }, actor: `user:${i.userId}` });
    return { created: true, asset: (await ownedMachines(tx, i.companyId)).find((a) => a.id === row.id)! };
  });
}

// ------------------------------------------------------------------------------------------------ materiali
export const MATERIAL_SKUS = [...FERTILIZER_SKUS, ...PHYTO_SKUS] as readonly string[];
const MATERIAL_SOURCE = 'agri_material_order';

export async function ensureLocation(tx: Tx, worldId: string, companyId: string, districtId: string, type: 'agri_depot' | 'field_buffer'): Promise<string> {
  const ex = await maybeOne<{ id: string }>(tx, 'SELECT id FROM storage_locations WHERE company_id = $1 AND type = $2 AND district_code = $3', [companyId, type, districtId]);
  if (ex) return ex.id;
  return (await one<{ id: string }>(tx,
    `INSERT INTO storage_locations(world_id, company_id, type, name, capacity, decay_class, unit, district_code)
     VALUES ($1,$2,$3,$4,$5,$6,'kg',$7) ON CONFLICT DO NOTHING RETURNING id`,
    [worldId, companyId, type, `${type === 'agri_depot' ? 'Deposito agricolo' : 'Raccolto in campo'} ${districtId}`, DEPOT_TECHNICAL_CAPACITY, type === 'agri_depot' ? 'none' : 'fresh', districtId])).id;
}

export function materialQuoteDto(reg: Parameters<typeof materialQuote>[0], sku: string, qtyKg: number, tier: string) {
  if (!MATERIAL_SKUS.includes(sku)) throw new DomainError('NOT_FOUND', 'Materiale inesistente');
  const q = materialQuote(reg, sku, qtyKg, tier);
  const t = reg.param<Array<{ tier: string; delivery_h: number }>>('market.supplier_tiers').find((x) => x.tier === tier)!;
  return { sku, qtyKg: String(qtyKg), supplierTier: tier, unitBaseEur: String(q.unitBaseEur), tierFactor: q.tierFactor, discount: q.discount,
    discountStatus: q.discountStatus, discountReason: q.discountStatus === 'not_calibrated' ? 'Sconti fitofarmaci: soglie non ancora calibrate nel Balance (nessuno sconto applicato)' : null,
    totalEur: q.totalEur.toFixed(2), deliveryRealH: t.delivery_h,
    minimumStatus: 'not_defined', minimumReason: 'market.supplier_minimum_by_sku pendente: nessun minimo applicato (gate di lancio)' };
}

/** Ordine materiale: cassa prenotata all'ordine, pagamento e lotto nel deposito del distretto alla consegna. */
type MaterialOrderInput = { worldId: string; companyId: string; userId: string; districtId: string; sku: string; qtyKg: number; supplierTier: string; idempotencyKey: string; now: Date; expectedTotalEur?: string; useSupplierCredit?: boolean; expectedCreditEur?: string };
export async function orderMaterial(pool: pg.Pool, i: MaterialOrderInput) { return withTx(pool, tx=>orderMaterialTx(tx,i)); }
async function orderMaterialTx(tx:Tx, i:MaterialOrderInput) {
    await lockOwnCash(tx, i.companyId);
    const prev = await maybeOne<{ id: string; sku: string; qty_kg: string }>(tx, 'SELECT id, sku, qty_kg::text FROM agri_material_orders WHERE company_id = $1 AND idempotency_key = $2', [i.companyId, i.idempotencyKey]);
    if (prev) {
      if (prev.sku !== i.sku || !D(prev.qty_kg).eq(i.qtyKg)) throw new DomainError('IDEMPOTENCY_KEY_REUSED', 'Chiave già usata per un altro ordine');
      return { created: false, orderId: prev.id };
    }
    const w = await loadWorldV3522(tx, i.worldId);
    if (!districtById(w.reg, i.districtId)) throw new DomainError('NOT_FOUND', 'Distretto inesistente');
    const q = materialQuoteDto(w.reg, i.sku, i.qtyKg, i.supplierTier);
    if (i.expectedTotalEur && i.expectedTotalEur !== q.totalEur) throw new DomainError('QUOTE_EXPIRED', 'Preventivo cambiato: ricalcolato, conferma di nuovo');
    const deliverAt = new Date(i.now.getTime() + q.deliveryRealH * 3_600_000);
    const row = await one<{ id: string }>(tx,
      `INSERT INTO agri_material_orders(world_id, company_id, district_id, sku, qty_kg, supplier_tier, total_eur, quote, ordered_at, deliver_at, idempotency_key)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id`,
      [i.worldId, i.companyId, i.districtId, i.sku, i.qtyKg, i.supplierTier, q.totalEur, JSON.stringify(q), i.now, deliverAt, i.idempotencyKey]);
    const pay = await reserveSupplierCredit(tx, w, { companyId: i.companyId, sourceType: 'agri_material', sourceId: row.id, total: D(q.totalEur), useCredit: i.useSupplierCredit !== false, expectedCreditEur: i.expectedCreditEur, at: i.now });
    if (pay.cashEur.gt(0)) await coverWithRevolving(tx, { companyId: i.companyId, use: 'fertilizer_phyto', amountEur: pay.cashEur, ref: `agri-material:${row.id}`, at: i.now });
    if (pay.cashEur.gt(0)) await reserveCashV3522(tx, { worldId: i.worldId, companyId: i.companyId, sourceType: MATERIAL_SOURCE, sourceId: row.id, amount: pay.cashEur });
    await scheduleEvent(tx, { worldId: i.worldId, companyId: i.companyId, type: 'AGRI_MATERIAL_DELIVERY', ...eventSpec('AGRI_MATERIAL_DELIVERY'), executeAt: deliverAt,
      payload: { orderId: row.id }, idempotencyKey: `agri-material:${row.id}` });
    return { created: true, orderId: row.id, deliverAt: deliverAt.toISOString(), quote: q, cashEur: pay.cashEur.toFixed(2), creditEur: pay.creditEur.toFixed(2) };
}

interface MaterialBatchInput { worldId:string; companyId:string; userId:string; districtId:string; supplierTier:string; useSupplierCredit:boolean; items:Array<{sku:string;qtyKg:number}>; now:Date; idempotencyKey:string; expectedToken?:string }
interface MaterialBatchQuote { rows:Array<{sku:string;qtyKg:number;totalEur:string;cashEur:string;creditEur:string}>; totalEur:string; cashEur:string; creditEur:string; token:string }
const batchDigest = (v:unknown)=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
class MaterialPreviewRollback extends Error { constructor(readonly quote:MaterialBatchQuote){super('preview');} }
/** Ordini distinti per SKU, autorizzati insieme; il preventivo esegue le stesse verifiche in una transazione annullata. */
export async function materialBatch(pool:pg.Pool,i:MaterialBatchInput,commit:boolean) {
  const items=[...i.items].sort((a,b)=>a.sku.localeCompare(b.sku));
  if(!items.length||items.length>7||new Set(items.map(x=>x.sku)).size!==items.length) throw new DomainError('VALIDATION_ERROR','Indica da 1 a 7 SKU distinti');
  const signature=batchDigest([i.worldId,i.companyId,i.districtId,i.supplierTier,i.useSupplierCredit,items]);
  const key=`mat-batch:${batchDigest(i.idempotencyKey)}`;
  try { return await withTx(pool,async tx=>{
    await lockOwnCash(tx,i.companyId);
    const prev=await maybeOne<{quote:{batchSignature?:string;batchQuote?:MaterialBatchQuote}}>(tx,'SELECT quote FROM agri_material_orders WHERE company_id=$1 AND idempotency_key=$2',[i.companyId,`${key}:0`]);
    if(prev) {
      if(!commit||prev.quote.batchSignature!==signature||!prev.quote.batchQuote||prev.quote.batchQuote.token!==i.expectedToken) throw new DomainError('IDEMPOTENCY_KEY_REUSED','Carrello già autorizzato con parametri diversi');
      return {created:false,quote:prev.quote.batchQuote};
    }
    const rows:MaterialBatchQuote['rows']=[]; let first='';
    for(const [idx,x] of items.entries()) {
      const r=await orderMaterialTx(tx,{worldId:i.worldId,companyId:i.companyId,userId:i.userId,districtId:i.districtId,supplierTier:i.supplierTier,sku:x.sku,qtyKg:x.qtyKg,useSupplierCredit:i.useSupplierCredit,idempotencyKey:`${key}:${idx}`,now:i.now});
      if(!r.created||!r.quote||r.cashEur===undefined||r.creditEur===undefined) throw new DomainError('IDEMPOTENCY_KEY_REUSED','Carrello parzialmente già presente');
      if(idx===0) first=r.orderId;
      rows.push({sku:x.sku,qtyKg:x.qtyKg,totalEur:r.quote.totalEur,cashEur:r.cashEur,creditEur:r.creditEur});
    }
    const total=(field:'totalEur'|'cashEur'|'creditEur')=>rows.reduce((a,x)=>a.plus(x[field]),D(0)).toFixed(2);
    const quote:MaterialBatchQuote={rows,totalEur:total('totalEur'),cashEur:total('cashEur'),creditEur:total('creditEur'),token:batchDigest([signature,rows])};
    if(!commit) throw new MaterialPreviewRollback(quote);
    if(i.expectedToken!==quote.token) throw new DomainError('QUOTE_EXPIRED','Preventivo carrello cambiato: ricalcola');
    await tx.query('UPDATE agri_material_orders SET quote=quote || $2::jsonb WHERE id=$1',[first,JSON.stringify({batchSignature:signature,batchQuote:quote})]);
    return {created:true,quote};
  }); }catch(e){if(e instanceof MaterialPreviewRollback)return {created:false,quote:e.quote};throw e;}
}

export async function deliverMaterial(tx: Tx, orderId: string, at: Date): Promise<boolean> {
  const o = await maybeOne<{ world_id: string; company_id: string; district_id: string; sku: string; qty_kg: string; total_eur: string; status: string }>(tx,
    'SELECT world_id, company_id, district_id, sku, qty_kg::text, total_eur::text, status FROM agri_material_orders WHERE id = $1 FOR UPDATE', [orderId]);
  if (!o || o.status === 'delivered') return false;
  const loc = await ensureLocation(tx, o.world_id, o.company_id, o.district_id, 'agri_depot');
  const lot = await one<{ id: string }>(tx,
    `INSERT INTO inventory_lots(world_id, company_id, location_id, product_code, category_code, unit, quantity, book_value, quality_score, last_quality_at, decay_per_hour, produced_at, attributes)
     VALUES ($1,$2,$3,$4,'agri_material','kg',$5,$6,100,$7,0,$7,$8) RETURNING id`,
    [o.world_id, o.company_id, loc, o.sku, o.qty_kg, o.total_eur, at, JSON.stringify({ orderId, districtId: o.district_id })]);
  await tx.query(`INSERT INTO stock_movements(world_id, company_id, event_id, lot_id, movement_type, quantity, value, quality_at, created_at) VALUES ($1,$2,$3,$4,'purchase',$5,$6,100,$7)`,
    [o.world_id, o.company_id, `agri-material:${orderId}`, lot.id, o.qty_kg, o.total_eur, at]);
  await lockOwnCash(tx, o.company_id);
  const w = await loadWorldV3522(tx, o.world_id);
  const credit = await invoiceSupplierCredit(tx, w, o.company_id, 'agri_material', orderId, at); const cashPart = D(o.total_eur).minus(credit);
  if (cashPart.gt(0)) await consumeCashReservation(tx, o.company_id, MATERIAL_SOURCE, orderId, cashPart.toFixed(2));
  await postEntry(tx, { companyId: o.company_id, eventId: `agri-material:${orderId}`, postingKey: 'delivery', effectiveAt: at,
    description: `Consegna ${o.sku} ${o.qty_kg} kg (${o.district_id})`, lines: [{ accountCode: INVENTORY_ACCOUNT, debit: o.total_eur },
      ...(cashPart.gt(0) ? [{ accountCode: ACCOUNT.CASH, credit: cashPart.toFixed(2) }] : []), ...(credit.gt(0) ? [{ accountCode: SUPPLIER_PAYABLE_ACCOUNT, credit: credit.toFixed(2) }] : [])] });
  await tx.query(`UPDATE agri_material_orders SET status = 'delivered', lot_id = $2 WHERE id = $1`, [orderId, lot.id]);
  await writeOutbox(tx, { worldId: o.world_id, companyId: o.company_id, type: 'AGRI_MATERIAL_DELIVERED', aggregateType: 'agri_material_order', aggregateId: orderId, payload: { sku: o.sku, qtyKg: o.qty_kg }, actor: 'engine:3.5.22' });
  return true;
}

export async function materialStock(q: Queryable, companyId: string, districtId?: string) {
  const lots = await many<{ district_code: string; product_code: string; quantity: string; reserved_quantity: string; book_value: string }>(q,
    `SELECT s.district_code, l.product_code, l.quantity::text, l.reserved_quantity::text, l.book_value::text
       FROM inventory_lots l JOIN storage_locations s ON s.id = l.location_id
      WHERE l.company_id = $1 AND s.type = 'agri_depot' AND l.status = 'available' ${districtId ? 'AND s.district_code = $2' : ''}`, districtId ? [companyId, districtId] : [companyId]);
  const by = new Map<string, { districtId: string; sku: string; quantityKg: number; reservedKg: number; bookValueEur: number }>();
  for (const l of lots) {
    const k = `${l.district_code}|${l.product_code}`;
    const e = by.get(k) ?? { districtId: l.district_code, sku: l.product_code, quantityKg: 0, reservedKg: 0, bookValueEur: 0 };
    e.quantityKg += Number(l.quantity); e.reservedKg += Number(l.reserved_quantity); e.bookValueEur += Number(l.book_value); by.set(k, e);
  }
  const orders = await many<{ id: string; district_id: string; sku: string; qty_kg: string; total_eur: string; deliver_at: Date; status: string }>(q,
    `SELECT id, district_id, sku, qty_kg::text, total_eur::text, deliver_at, status FROM agri_material_orders WHERE company_id = $1 ${districtId ? 'AND district_id = $2' : ''} ORDER BY ordered_at DESC LIMIT 50`, districtId ? [companyId, districtId] : [companyId]);
  return {
    stock: [...by.values()].map((e) => ({ ...e, availableKg: e.quantityKg - e.reservedKg })),
    orders: orders.map((o) => ({ id: o.id, districtId: o.district_id, sku: o.sku, qtyKg: o.qty_kg, totalEur: o.total_eur, deliverAt: o.deliver_at.toISOString(), status: o.status })),
  };
}

// ------------------------------------------------------------------------------------------------ ammortamenti e manutenzioni
/**
 * Chiusura d'annata dei cespiti agricoli (proposta DEC-031): ammortamento a quote costanti capex/vita per annata
 * chiusa dopo l'annata di acquisto/installazione, fino al costo; manutenzione `maintenance_asset_fraction` del capex
 * per i mezzi e `irrigation.maintenance_fraction` per gli impianti, pagata con liquidità propria o, se insufficiente,
 * registrata come debito verso fornitori (2000). Una sola volta per cespite e annata (PK).
 */
export async function chargeAgriAssetsForSeason(tx: Tx, worldId: string, seasonNo: number, at: Date): Promise<number> {
  const w = await loadWorldV3522(tx, worldId);
  /** `capex`: base dell'ammortamento (costo del proprietario); `maintBase`: base della manutenzione (costo fisico; per i mezzi coincide). */
  const items: Array<{ type: 'machine' | 'irrigation'; id: string; companyId: string; capex: string; maintBase?: string; life: number; depreciated: string; maintFrac: number }> = [];
  for (const m of await many<{ id: string; company_id: string; capex_eur: string; life_annate: number; depreciated_eur: string }>(tx,
    'SELECT id, company_id, capex_eur::text, life_annate, depreciated_eur::text FROM agri_machine_assets WHERE world_id = $1 AND acquired_season_no <= $2', [worldId, seasonNo])) {
    items.push({ type: 'machine', id: m.id, companyId: m.company_id, capex: m.capex_eur, life: m.life_annate, depreciated: m.depreciated_eur, maintFrac: w.reg.param<number>('agriculture.maintenance_asset_fraction') });
  }
  for (const r of await many<{ plot_id: string; company_id: string; capex_eur: string; owner_cost_eur: string | null; depreciated_eur: string; installed_at: Date; life_annate: number | null }>(tx,
    `SELECT i.plot_id, i.company_id, i.capex_eur::text, i.owner_cost_eur::text, i.depreciated_eur::text, i.installed_at, i.life_annate FROM agri_irrigation i WHERE i.world_id = $1 AND i.status = 'installed'`, [worldId])) {
    if (seasonPosition(w.clock, w.epoch, r.installed_at).season > seasonNo) continue;
    // dopo una cessione del terreno: vita residua (M07-S02)
    items.push({ type: 'irrigation', id: r.plot_id, companyId: r.company_id, capex: r.owner_cost_eur ?? r.capex_eur, maintBase: r.capex_eur, life: r.life_annate ?? w.reg.param<number>('agriculture.irrigation.life_annate'), depreciated: r.depreciated_eur, maintFrac: w.reg.param<number>('agriculture.irrigation.maintenance_fraction') });
  }
  // M11-S02: nessun ammortamento né manutenzione per le aziende in vacanza alla chiusura (attività interne sospese)
  const vac = await vacationCompanyIds(tx, worldId, at);
  for (let k = items.length - 1; k >= 0; k--) if (vac.has(items[k]!.companyId)) items.splice(k, 1);
  let n = 0;
  for (const it of items) {
    const dep = D(it.capex).div(it.life).toDecimalPlaces(2);
    const residual = D(it.capex).minus(it.depreciated);
    const depNow = dep.lt(residual) ? dep : residual;
    const maint = D(it.maintBase ?? it.capex).times(it.maintFrac).toDecimalPlaces(2);
    const ins = await maybeOne<{ asset_id: string }>(tx,
      `INSERT INTO agri_asset_season_charges(asset_type, asset_id, season_no, company_id, depreciation_eur, maintenance_eur) VALUES ($1,$2,$3,$4,$5,$6)
       ON CONFLICT DO NOTHING RETURNING asset_id`, [it.type, it.id, seasonNo, it.companyId, toMoneyString(depNow), toMoneyString(maint)]);
    if (!ins) continue;
    n++;
    const ev = `agri-asset-season:${it.type}:${it.id}:${seasonNo}`;
    if (depNow.gt(0)) {
      await postEntry(tx, { companyId: it.companyId, eventId: ev, postingKey: 'depreciation', effectiveAt: at, description: `Ammortamento ${it.type === 'machine' ? 'mezzo agricolo' : 'impianto irriguo'} annata ${seasonNo}`,
        lines: [{ accountCode: DEPRECIATION_ACCOUNT, debit: toMoneyString(depNow) }, { accountCode: ACCUMULATED_DEPRECIATION_ACCOUNT, credit: toMoneyString(depNow) }] });
      await tx.query(it.type === 'machine' ? 'UPDATE agri_machine_assets SET depreciated_eur = depreciated_eur + $2 WHERE id = $1' : 'UPDATE agri_irrigation SET depreciated_eur = depreciated_eur + $2 WHERE plot_id = $1', [it.id, toMoneyString(depNow)]);
    }
    if (maint.gt(0)) {
      const cash = await lockOwnCash(tx, it.companyId);
      const credit = cash.gte(maint) ? ACCOUNT.CASH : SUPPLIER_PAYABLE_ACCOUNT;
      await postEntry(tx, { companyId: it.companyId, eventId: ev, postingKey: 'maintenance', effectiveAt: at, description: `Manutenzione ${it.type === 'machine' ? 'mezzo agricolo' : 'impianto irriguo'} annata ${seasonNo}`,
        lines: [{ accountCode: DIRECT_COST_ACCOUNT, debit: toMoneyString(maint) }, { accountCode: credit, credit: toMoneyString(maint) }] });
      if (credit === SUPPLIER_PAYABLE_ACCOUNT) await openPayable(tx, { worldId, companyId: it.companyId, origin: 'agri_maintenance', sourceRef: `${it.type}:${it.id}:${seasonNo}`, description: `Manutenzione ${it.type === 'machine' ? 'mezzo agricolo' : 'impianto irriguo'} annata ${seasonNo} non pagata`, amount: toMoneyString(maint), at });
    }
  }
  return n;
}
