import { DomainError } from '@olive/shared';
import { verifiedQuantity } from './verified-quantity';
import { D, toMoneyString } from '@olive/simulation';
import { ageOil, eventSpec, oilQuality, transferProcessCost, type OilAnalysis } from '@olive/simulation/v3522';
import type pg from 'pg';
import { many, maybeOne, one, withTx, type Queryable, type Tx } from '../../db';
import { postEntry } from '../ledger';
import { writeOutbox } from '../outbox';
import { scheduleEvent } from '../scheduler';
import { lockOwnCash } from '../context';
import { loadWorldV3522, type WorldV3522 } from './context';
import { INVENTORY_ACCOUNT } from './agri-assets';
import { blockedError } from './industry';
import { consolidateMatureStockTx, freeCapacity } from './industry-pipeline';
import { consumeReservedLot, reserveLot } from './reservations';
import { freightQuote } from './freight';
import { containerEmptied } from './warehouse';

/**
 * M12-B09 — T1 approvata (alternativa A): sfuso e semilavorati fra sedi proprie con contenitori propri compatibili.
 * Riempimento con le regole già esistenti (IBC PK08 = olio da inox; fusto PK04 = olive trattate da vasca); qui si gestiscono
 * il viaggio, il travaso a destinazione e il reso del vuoto:
 *  - pallet equivalenti: 1 IBC = 1, 4 fusti = 1 (per eccesso); tariffa di trasporto P0-09 (oggi solo la prima fascia nello stesso
 *    distretto; fuori distretto bloccato fino alla matrice validata). Nessuna autobotte.
 *  - alla conferma: lotti riservati (non disponibili), contenitori in viaggio, capienza della destinazione prenotata; trasporto
 *    d'andata addebitato e capitalizzato nella merce.
 *  - all'arrivo: travaso nel serbatoio di destinazione (0,01 €/kg o L, P0-04), un lotto per contenitore con la stessa tracciabilità;
 *    l'olio invecchia per la durata del viaggio in modalità IBC (conservazione drum_ibc), le olive col proprio decadimento;
 *    contenitori svuotati → sporchi, partenza del reso vuoto con il suo trasporto (capitalizzato nella merce arrivata).
 *  - al rientro: contenitori sporchi nella sede d'origine; pulizia con le regole esistenti (P0-19).
 */
const MIN = 60_000;
type Dec = ReturnType<typeof D>;
const money = (d: Dec | number | string) => toMoneyString(D(d));
export interface ContainerTransferRequest { fromSiteId: string; toSiteId: string; containerIds: string[]; targetLocationId: string }
interface CLot { container_id: string; format_id: string; status: string; site_id: string; lot_id: string | null; quantity: string | null; reserved: string | null; product_code: string | null; cultivar_code: string | null; harvest_season: number | null; category_code: string | null; expires_at: Date | null; attributes: Record<string, unknown> | null }

async function plan(q: Queryable, w: WorldV3522, companyId: string, r: ContainerTransferRequest, now: Date) {
  const blocked: string[] = [];
  const sites = await many<{ id: string; district_id: string; status: string; company_id: string }>(q, 'SELECT id, district_id, status, company_id FROM ind_sites WHERE id = ANY($1::uuid[])', [[r.fromSiteId, r.toSiteId]]);
  const from = sites.find((s) => s.id === r.fromSiteId); const to = sites.find((s) => s.id === r.toSiteId);
  if (!from || from.company_id !== companyId || !to || to.company_id !== companyId) throw new DomainError('NOT_FOUND', 'Sede inesistente o di un’altra azienda');
  if (from.id === to.id) blocked.push('Origine e destinazione coincidono: per i serbatoi della stessa sede usa il travaso diretto (OE-067)');
  if (to.status !== 'active') blocked.push('Sede di destinazione non attiva');
  const ids = [...new Set(r.containerIds)];
  if (!ids.length || ids.length > 200 || ids.length !== r.containerIds.length) blocked.push('Seleziona da 1 a 200 contenitori distinti');
  const cs = await many<CLot>(q, `SELECT c.id AS container_id, c.format_id, c.status, c.site_id, l.id AS lot_id, l.quantity::text, l.reserved_quantity::text AS reserved, l.product_code, l.cultivar_code, l.harvest_season, l.category_code, l.expires_at, l.attributes
      FROM pkg_containers c LEFT JOIN inventory_lots l ON l.location_id = c.location_id AND l.status = 'available' AND l.product_code <> 'CONTAINER' AND l.company_id = c.company_id
     WHERE c.id = ANY($1::uuid[]) AND c.company_id = $2 ORDER BY c.serial`, [ids, companyId]);
  if (cs.length !== ids.length) blocked.push('Contenitori inesistenti o di un’altra azienda');
  for (const c of cs) {
    if (c.site_id !== from.id) blocked.push(`Contenitore ${c.container_id.slice(0, 8)} non nella sede d’origine`);
    if (c.status !== 'full' || !c.lot_id) blocked.push(`Contenitore ${c.container_id.slice(0, 8)} non pieno`);
    else if (D(c.reserved ?? 0).gt(0)) blocked.push(`Contenuto del contenitore ${c.container_id.slice(0, 8)} già impegnato`);
    if (c.attributes?.wip) blocked.push('Californiana: WIP non trasferibile prima della sterilizzazione');
    if (c.expires_at && now.getTime() >= c.expires_at.getTime()) blocked.push('Lotto scaduto: uso bloccato');
  }
  const fmt = cs[0]?.format_id;
  if (cs.some((c) => c.format_id !== fmt)) blocked.push('Un trasferimento per formato: solo IBC oppure solo fusti');
  const first = cs.find((c) => c.lot_id);
  if (first && cs.some((c) => c.lot_id && (c.product_code !== first.product_code || c.cultivar_code !== first.cultivar_code || c.harvest_season !== first.harvest_season || c.category_code !== first.category_code || !!c.attributes?.blend !== !!first.attributes?.blend)))
    blocked.push('Contenuti non omogenei: stesso prodotto, cultivar, annata e categoria in un trasferimento');
  const qty = cs.reduce((a, c) => a.plus(c.quantity ?? 0), D(0));
  // destinazione: serbatoio della sede di arrivo dello stesso tipo d'origine (inox per l'olio, vasca per le olive)
  const dst = await maybeOne<{ type: string; site_id: string; status: string }>(q, `SELECT st.type, a.site_id, a.status FROM storage_locations st JOIN ind_assets a ON a.id = st.asset_ref WHERE st.id = $1 AND st.company_id = $2`, [r.targetLocationId, companyId]);
  const needType = fmt === 'PK08' ? 'inox_tank' : 'mensa_silo';
  if (!dst || dst.site_id !== to.id) blocked.push('Serbatoio di destinazione non nella sede d’arrivo');
  else {
    if (dst.type !== needType) blocked.push(fmt === 'PK08' ? 'IBC d’olio: destinazione serbatoio inox' : 'Fusti di olive: destinazione vasca');
    if (dst.status !== 'active') blocked.push('Serbatoio di destinazione non operativo');
    if (first) {
      const others = await many<{ cultivar_code: string; harvest_season: number; product_code: string; category_code: string; attributes: Record<string, unknown> }>(q, `SELECT cultivar_code, harvest_season, product_code, category_code, attributes FROM inventory_lots WHERE location_id = $1 AND status = 'available' AND quantity > 0`, [r.targetLocationId]);
      if (others.some((o) => o.product_code !== first.product_code || o.cultivar_code !== first.cultivar_code || o.harvest_season !== first.harvest_season || !!o.attributes.blend !== !!first.attributes?.blend || (first.product_code !== 'OIL' && o.category_code !== first.category_code)))
        blocked.push('Destinazione con lotti non compatibili: serve un serbatoio vuoto o con lo stesso prodotto, cultivar e annata');
    }
    if (qty.gt(await freeCapacity(q, r.targetLocationId))) blocked.push('Capienza libera della destinazione insufficiente');
  }
  const palletEq = fmt === 'PK08' ? cs.length : Math.ceil(cs.length / 4);
  const fq = freightQuote(w, { kind: 'pallets', fromDistrict: from.district_id, toDistrict: to.district_id, palletEq: Math.max(1, palletEq), purpose: 'sale' });
  if (!fq.ok) blocked.push(from.district_id === to.district_id ? fq.reason : 'Trasferimento fra distretti: matrice delle distanze non approvata (P0-09); nessuna distanza stimata');
  const unload = first ? transferProcessCost(w.reg, first.product_code === 'OIL' ? 'oil' : 'olives', qty.toNumber()) : D(0);
  return { from, to, cs, qty, palletEq: Math.max(1, palletEq), fq, unload, blocked, fmt };
}

export async function containerTransferPreview(q: Queryable, worldId: string, companyId: string, r: ContainerTransferRequest, now: Date) {
  const w = await loadWorldV3522(q, worldId); const p = await plan(q, w, companyId, r, now);
  const freight = p.fq.ok ? p.fq.eur : null;
  return { containers: p.cs.length, formatId: p.fmt ?? null, quantity: p.qty.toNumber(), palletEq: p.palletEq,
    freight: p.fq.ok ? { available: true, outboundEur: money(p.fq.eur), returnEur: money(p.fq.eur), minutes: p.fq.minutes, basis: p.fq.basis } : { available: false, reason: p.fq.reason },
    unloadEur: money(p.unload), totalEur: freight ? money(freight.times(2).plus(p.unload)) : null, blocked: p.blocked,
    rules: ['Contenitori propri pieni (riempimento OE-067/fusti e IBC): 1 IBC = 1 pallet, 4 fusti = 1 pallet; trasporto d’andata e reso del vuoto a tariffa P0-09.', 'Alla conferma la merce non è disponibile e la capienza di destinazione è prenotata; disponibile solo all’arrivo, nel serbatoio scelto.',
      'Travaso a destinazione 0,01 €/kg o L; la merce invecchia durante il viaggio; tracciabilità del lotto conservata.', 'I contenitori vuoti tornano sporchi alla sede d’origine; pulizia con le regole esistenti.', 'Fuori distretto solo con la matrice delle distanze validata.'] };
}

/** Largest feasible prefix of the explicitly selected containers; no substitution or mixing. */
export async function containerTransferMax(q:Queryable,worldId:string,companyId:string,r:ContainerTransferRequest,now:Date) {
  if(!r.containerIds.length||r.containerIds.length>200||new Set(r.containerIds).size!==r.containerIds.length)throw new DomainError('VALIDATION_ERROR','Seleziona 1–200 contenitori distinti');
  const w=await loadWorldV3522(q,worldId);
  const cash=D((await one<{a:string}>(q,`SELECT (a.balance-coalesce((SELECT sum(amount) FROM cash_reservations x WHERE x.company_id=a.company_id AND x.state='active'),0))::text AS a FROM accounts a WHERE a.company_id=$1 AND a.code='1000'`,[companyId])).a);
  // Validate ownership and format before searching, to avoid silently excluding unauthorized IDs.
  const full=await plan(q,w,companyId,r,now);
  if(full.cs.length!==r.containerIds.length||full.cs.some(c=>c.site_id!==r.fromSiteId||c.status!=='full'||!c.lot_id||D(c.reserved??0).gt(0)))throw blockedError('CONTAINER_TRANSFER','Selezione non disponibile nella sede di origine');
  const ids=full.cs.map(c=>c.container_id); // existing FIFO/serial order
  let reason:string|null=null;
  const result=await verifiedQuantity(ids.length,async n=>{const subset=ids.slice(0,n);const p=await plan(q,w,companyId,{...r,containerIds:subset},now);
    if(p.blocked.length===0&&p.fq.ok&&cash.gte(p.fq.eur))return subset;
    reason=p.blocked.join('; ')||'Liquidità insufficiente per il trasporto d’andata';return null;
  });
  const best=result.value??[];
  return {containerIds:best,maxCount:best.length,selectedCount:ids.length,reason,preview:best.length?await containerTransferPreview(q,worldId,companyId,{...r,containerIds:best},now):null};
}

export async function startContainerTransfer(pool: pg.Pool, i: { worldId: string; companyId: string; request: ContainerTransferRequest; idempotencyKey: string; now: Date; expectedFreightEur?: string }) {
  return withTx(pool, async (tx) => {
    await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`container-transfer:${i.companyId}:${i.idempotencyKey}`]);
    const prev = await maybeOne<{ id: string; arrive_at: Date; from_site_id: string; to_site_id: string; target_location_id: string; container_ids: string[] }>(tx, 'SELECT id, arrive_at, from_site_id, to_site_id, target_location_id, container_ids FROM ind_container_transfers WHERE company_id = $1 AND world_id = $2 AND idempotency_key = $3', [i.companyId, i.worldId, i.idempotencyKey]);
    if (prev) {
      if (prev.from_site_id !== i.request.fromSiteId || prev.to_site_id !== i.request.toSiteId || prev.target_location_id !== i.request.targetLocationId || JSON.stringify([...prev.container_ids].sort()) !== JSON.stringify([...i.request.containerIds].sort())) throw new DomainError('IDEMPOTENCY_KEY_REUSED', 'Chiave già usata per un altro trasferimento');
      return { created: false, transferId: prev.id, arriveAt: prev.arrive_at.toISOString() };
    }
    const w = await loadWorldV3522(tx, i.worldId);
    await lockOwnCash(tx, i.companyId);
    await tx.query('SELECT 1 FROM pkg_containers WHERE id = ANY($1::uuid[]) FOR UPDATE', [i.request.containerIds]);
    await tx.query('SELECT 1 FROM storage_locations WHERE id = $1 FOR UPDATE', [i.request.targetLocationId]);
    const p = await plan(tx, w, i.companyId, i.request, i.now);
    if (p.blocked.length) throw blockedError('CONTAINER_TRANSFER', p.blocked.join('; '));
    if (!p.fq.ok) throw blockedError('FREIGHT', p.fq.reason);
    const freight = p.fq.eur;
    if (i.expectedFreightEur !== undefined && i.expectedFreightEur !== money(freight)) throw blockedError('QUOTE_CHANGED', `Il trasporto è cambiato: ${money(freight)} €`);
    const avail = await lockOwnCash(tx, i.companyId);
    if (avail.lt(freight)) throw new DomainError('INSUFFICIENT_FUNDS', 'Liquidità propria insufficiente per il trasporto', { required: money(freight), available: money(avail) });
    const arrive = new Date(i.now.getTime() + Math.ceil(p.fq.minutes) * MIN);
    const t = await one<{ id: string }>(tx, `INSERT INTO ind_container_transfers(world_id, company_id, from_site_id, to_site_id, target_location_id, container_ids, format_id, quantity, pallet_eq, freight_out_eur, minutes, departed_at, arrive_at, idempotency_key)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING id`, [i.worldId, i.companyId, p.from.id, p.to.id, i.request.targetLocationId, p.cs.map((c) => c.container_id), p.fmt, p.qty.toFixed(6), p.palletEq, money(freight), Math.ceil(p.fq.minutes), i.now, arrive, i.idempotencyKey]);
    const ev = `container-transfer:${t.id}`;
    await tx.query(`INSERT INTO ind_space_reservations(location_id, job_id, quantity) VALUES ($1,$2,$3)`, [i.request.targetLocationId, t.id, p.qty.toFixed(6)]);
    for (const c of p.cs) {
      await reserveLot(tx, { worldId: i.worldId, companyId: i.companyId, lotId: c.lot_id!, sourceType: 'container_transfer', sourceId: `${t.id}#${c.container_id}`, quantity: c.quantity! });
      await tx.query(`UPDATE pkg_containers SET status = 'in_transit', version = version + 1 WHERE id = $1`, [c.container_id]);
      await tx.query(`INSERT INTO pkg_container_events(container_id, company_id, at, kind, lot_id, detail) VALUES ($1,$2,$3,'dispatched',$4,$5)`, [c.container_id, i.companyId, i.now, c.lot_id, JSON.stringify({ transferId: t.id, toSiteId: p.to.id })]);
    }
    // trasporto d'andata capitalizzato nella merce, ripartito sulle quantità
    if (freight.gt(0)) {
      await postEntry(tx, { companyId: i.companyId, eventId: ev, postingKey: 'freight', effectiveAt: i.now, description: `Trasferimento di ${p.cs.length} ${p.fmt === 'PK08' ? 'IBC' : 'fusti'} fra sedi: trasporto d’andata (capitalizzato)`, lines: [{ accountCode: INVENTORY_ACCOUNT, debit: money(freight) }, { accountCode: '1000', credit: money(freight) }] });
      await spreadValue(tx, i.worldId, i.companyId, ev, p.cs.map((c) => ({ lotId: c.lot_id!, qty: c.quantity! })), freight, i.now);
    }
    await scheduleEvent(tx, { worldId: i.worldId, type: 'CONTAINER_TRANSFER_ARRIVAL', ...eventSpec('CONTAINER_TRANSFER_ARRIVAL'), executeAt: arrive, payload: { transferId: t.id }, idempotencyKey: `container-transfer-arrival:${t.id}` });
    await writeOutbox(tx, { worldId: i.worldId, companyId: i.companyId, type: 'CONTAINER_TRANSFER_DEPARTED', aggregateType: 'ind_container_transfer', aggregateId: t.id, payload: { containers: p.cs.length, arriveAt: arrive.toISOString() }, actor: 'engine:3.5.22' });
    return { created: true, transferId: t.id, freightEur: money(freight), arriveAt: arrive.toISOString() };
  });
}

/** Rivalutazione dei lotti per un costo capitalizzato, ripartito per quantità (centesimi all'ultimo). */
async function spreadValue(tx: Tx, worldId: string, companyId: string, ev: string, lots: Array<{ lotId: string; qty: string }>, amount: Dec, at: Date) {
  const tot = lots.reduce((a, l) => a.plus(l.qty), D(0)); let left = amount;
  for (const [k, l] of lots.entries()) {
    const share = k === lots.length - 1 ? left : amount.times(l.qty).div(tot).toDecimalPlaces(4); left = left.minus(share);
    await tx.query('UPDATE inventory_lots SET book_value = book_value + $2 WHERE id = $1', [l.lotId, share.toString()]);
    await tx.query(`INSERT INTO stock_movements(world_id, company_id, event_id, lot_id, movement_type, quantity, value, quality_at, created_at) VALUES ($1,$2,$3,$4,'revalue',0,$5,100,$6)`, [worldId, companyId, ev, l.lotId, share.toString(), at]);
  }
}

/** Arrivo (evento, idempotente): travaso nel serbatoio prenotato, contenitori sporchi in partenza per il reso. */
export async function containerTransferArrival(tx: Tx, transferId: string, at: Date): Promise<boolean> {
  const t = await maybeOne<{ id: string; world_id: string; company_id: string; from_site_id: string; to_site_id: string; target_location_id: string; container_ids: string[]; format_id: string; status: string; minutes: number; freight_out_eur: string; pallet_eq: number }>(tx,
    'SELECT id, world_id, company_id, from_site_id, to_site_id, target_location_id, container_ids, format_id, status, minutes, freight_out_eur::text, pallet_eq FROM ind_container_transfers WHERE id = $1 FOR UPDATE', [transferId]);
  if (!t || t.status !== 'in_transit') return false;
  const w = await loadWorldV3522(tx, t.world_id); const ev = `container-transfer-arrival:${t.id}`;
  const out: Array<{ lotId: string; qty: string }> = []; let total = D(0);
  for (const cid of t.container_ids) {
    const c = await one<{ location_id: string }>(tx, 'SELECT location_id FROM pkg_containers WHERE id = $1 FOR UPDATE', [cid]);
    const l = await one<{ id: string; quantity: string; product_code: string; category_code: string; unit: string; quality_score: string; last_quality_at: Date; decay_per_hour: string; produced_at: Date; expires_at: Date | null; cultivar_code: string | null; harvest_season: number | null; origin_region_id:string|null; attributes: Record<string, unknown> }>(tx,
      `SELECT id, quantity::text, product_code, category_code, unit, quality_score::text, last_quality_at, decay_per_hour::text, produced_at, expires_at, cultivar_code, harvest_season, origin_region_id, attributes FROM inventory_lots WHERE location_id = $1 AND status = 'available' AND product_code <> 'CONTAINER' FOR UPDATE`, [c.location_id]);
    const r = await consumeReservedLot(tx, { companyId: t.company_id, lotId: l.id, sourceType: 'container_transfer', sourceId: `${t.id}#${cid}`, quantity: l.quantity, eventId: ev, at });
    let qScore = l.quality_score; let lastQ = l.last_quality_at; let attrs: Record<string, unknown> = { ...l.attributes, containerTransferId: t.id, fromContainerId: cid };
    delete attrs.containerId; delete attrs.formatId; delete attrs.packaged; delete attrs.containerUseEur;
    if (l.product_code === 'OIL' && l.attributes.analysis) { // invecchiamento del viaggio in IBC, poi conservazione inox
      const a = ageOil(w.reg, l.attributes.analysis as OilAnalysis, Math.max(0, at.getTime() - l.last_quality_at.getTime()) / 3_600_000, String(l.attributes.mode ?? 'drum_ibc'));
      const oq = oilQuality(w.reg, a, l.attributes.cls === 'vergine' ? 'vergine' : undefined);
      qScore = oq.q.toFixed(4); lastQ = at; attrs = { ...attrs, analysis: a, cls: oq.cls, mode: 'inox_ordinary' };
    }
    const lot = await one<{ id: string }>(tx, `INSERT INTO inventory_lots(world_id, company_id, location_id, product_code, category_code, unit, quantity, book_value, quality_score, last_quality_at, decay_per_hour, produced_at, expires_at, cultivar_code, harvest_season, attributes, origin_region_id)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17) RETURNING id`, [t.world_id, t.company_id, t.target_location_id, l.product_code, l.category_code, l.unit, l.quantity, D(r.value).toDecimalPlaces(4).toString(), qScore, lastQ, l.decay_per_hour, l.produced_at, l.expires_at, l.cultivar_code, l.harvest_season, JSON.stringify(attrs),l.origin_region_id]);
    await tx.query(`INSERT INTO stock_movements(world_id, company_id, event_id, lot_id, movement_type, quantity, value, quality_at, created_at) VALUES ($1,$2,$3,$4,'produce',$5,$6,$7,$8)`, [t.world_id, t.company_id, ev, lot.id, l.quantity, r.value.toString(), Math.max(0, Math.min(100, Number(qScore))).toFixed(4), at]);
    await tx.query('INSERT INTO lot_lineage(parent_lot_id, child_lot_id, consumed_quantity, unit) VALUES ($1,$2,$3,$4)', [l.id, lot.id, l.quantity, l.unit]);
    out.push({ lotId: lot.id, qty: l.quantity }); total = total.plus(l.quantity);
    await tx.query(`UPDATE pkg_containers SET status = 'full', version = version + 1 WHERE id = $1`, [cid]);
    await containerEmptied(tx, cid, t.company_id, at, { containerTransferId: t.id, unloadedAt: t.to_site_id });
    await tx.query(`UPDATE pkg_containers SET status = 'returning', version = version + 1 WHERE id = $1`, [cid]);
  }
  if (t.format_id === 'PK04') { // vasca: attributi della campagna come nel travaso diretto, se vuota
    const first = await one<{ cultivar_code: string | null; harvest_season: number | null; attributes: Record<string, unknown> }>(tx, 'SELECT cultivar_code, harvest_season, attributes FROM inventory_lots WHERE id = $1', [out[0]!.lotId]);
    await tx.query(`UPDATE ind_silo_tanks SET status = 'mature', cultivar = coalesce(cultivar, $2), calibre = coalesce(calibre, $3), maturity = coalesce(maturity, $4), campaign_season = greatest(coalesce(campaign_season,0), coalesce($5,0)) WHERE location_id = $1`,
      [t.target_location_id, first.cultivar_code, (first.attributes.calibre as string) ?? null, (first.attributes.maturity as string) ?? null, first.harvest_season]);
  }
  await tx.query(`UPDATE ind_space_reservations SET state = 'consumed' WHERE job_id = $1 AND state = 'active'`, [t.id]);
  // travaso a destinazione e trasporto del reso vuoto: costi capitalizzati nella merce arrivata
  const unload = transferProcessCost(w.reg, t.format_id === 'PK08' ? 'oil' : 'olives', total.toNumber());
  const back = D(t.freight_out_eur); const extra = unload.plus(back);
  if (extra.gt(0)) {
    await postEntry(tx, { companyId: t.company_id, eventId: ev, postingKey: 'unload_return', effectiveAt: at, description: 'Travaso a destinazione e trasporto del reso dei contenitori vuoti (capitalizzati)', lines: [{ accountCode: INVENTORY_ACCOUNT, debit: money(extra) }, { accountCode: '1000', credit: money(extra) }] });
    await spreadValue(tx, t.world_id, t.company_id, ev, out, extra, at);
  }
  if(t.format_id==='PK04')await consolidateMatureStockTx(tx,t.world_id,t.company_id,t.to_site_id,at);
  const back_at = new Date(at.getTime() + t.minutes * MIN);
  await tx.query(`UPDATE ind_container_transfers SET status = 'unloaded', unloaded_at = $2, unload_eur = $3, freight_back_eur = $4, return_arrive_at = $5, result_lot_id = $6 WHERE id = $1`, [t.id, at, money(unload), money(back), back_at, out[0]!.lotId]);
  await scheduleEvent(tx, { worldId: t.world_id, type: 'CONTAINER_TRANSFER_RETURN', ...eventSpec('CONTAINER_TRANSFER_RETURN'), executeAt: back_at, payload: { transferId: t.id }, idempotencyKey: `container-transfer-return:${t.id}` });
  await writeOutbox(tx, { worldId: t.world_id, companyId: t.company_id, type: 'CONTAINER_TRANSFER_UNLOADED', aggregateType: 'ind_container_transfer', aggregateId: t.id, payload: { lots: out.map((o) => o.lotId) }, actor: 'engine:3.5.22' });
  return true;
}

/** Rientro dei vuoti (evento, idempotente): contenitori sporchi nella sede d'origine. */
export async function containerTransferReturn(tx: Tx, transferId: string, at: Date): Promise<boolean> {
  const t = await maybeOne<{ id: string; company_id: string; container_ids: string[]; status: string; from_site_id: string }>(tx, 'SELECT id, company_id, container_ids, status, from_site_id FROM ind_container_transfers WHERE id = $1 FOR UPDATE', [transferId]);
  if (!t || t.status !== 'unloaded') return false;
  for (const cid of t.container_ids) {
    await tx.query(`UPDATE pkg_containers SET status = 'dirty', version = version + 1 WHERE id = $1 AND status = 'returning'`, [cid]);
    await tx.query(`INSERT INTO pkg_container_events(container_id, company_id, at, kind, detail) VALUES ($1,$2,$3,'returned',$4)`, [cid, t.company_id, at, JSON.stringify({ transferId: t.id, siteId: t.from_site_id })]);
  }
  await tx.query(`UPDATE ind_container_transfers SET status = 'returned', returned_at = $2 WHERE id = $1`, [t.id, at]);
  return true;
}

export async function containerTransfersView(q: Queryable, worldId: string, companyId: string) {
  const rows = await many<{ id: string; from_site_id: string; to_site_id: string; format_id: string; container_ids: string[]; quantity: string; pallet_eq: number; freight_out_eur: string; freight_back_eur: string | null; unload_eur: string | null; status: string; departed_at: Date; arrive_at: Date; return_arrive_at: Date | null; returned_at: Date | null }>(q,
    `SELECT id, from_site_id, to_site_id, format_id, container_ids, quantity::text, pallet_eq, freight_out_eur::text, freight_back_eur::text, unload_eur::text, status, departed_at, arrive_at, return_arrive_at, returned_at FROM ind_container_transfers WHERE company_id = $1 AND world_id = $2 ORDER BY departed_at DESC LIMIT 50`, [companyId, worldId]);
  const sites = await many<{ id: string; district_id: string }>(q, `SELECT id, district_id FROM ind_sites WHERE company_id = $1 AND status = 'active' ORDER BY id`, [companyId]);
  const tanks = await many<{ id: string; type: string; site_id: string; capacity: string; used: string; content: string | null }>(q,
    `SELECT st.id, st.type, a.site_id, st.capacity::text, coalesce((SELECT sum(quantity) FROM inventory_lots l WHERE l.location_id = st.id AND l.status = 'available'),0)::text AS used,
            (SELECT string_agg(DISTINCT coalesce(l.cultivar_code,'') || ' ' || l.product_code || ' ' || coalesce(l.harvest_season::text,''), ', ') FROM inventory_lots l WHERE l.location_id = st.id AND l.status = 'available' AND l.quantity > 0) AS content
       FROM storage_locations st JOIN ind_assets a ON a.id = st.asset_ref JOIN ind_sites s ON s.id = a.site_id WHERE s.company_id = $1 AND s.status = 'active' AND a.status = 'active' AND st.type IN ('inox_tank','mensa_silo') ORDER BY a.site_id, st.type, st.name`, [companyId]);
  const full = await many<{ id: string; serial: string; site_id: string; format_id: string; quantity: string; product_code: string; cultivar_code: string | null; category_code: string; harvest_season: number | null; unit: string; expires_at: Date | null; attributes: Record<string, unknown> }>(q,
    `SELECT c.id, c.serial::text, c.site_id, c.format_id, l.quantity::text, l.product_code, l.cultivar_code, l.category_code, l.harvest_season, l.unit::text, l.expires_at, l.attributes FROM pkg_containers c JOIN inventory_lots l ON l.location_id = c.location_id AND l.status = 'available' AND l.product_code <> 'CONTAINER' AND l.reserved_quantity = 0
      WHERE c.company_id = $1 AND c.world_id = $2 AND c.status = 'full' AND l.quantity > 0 AND coalesce(l.attributes->>'wip','false') <> 'true' ORDER BY c.site_id, c.format_id, c.serial`, [companyId, worldId]);
  return { sites: sites.map((x) => ({ id: x.id, districtId: x.district_id })),
    tanks: tanks.map((t) => ({ id: t.id, type: t.type, siteId: t.site_id, capacity: Number(t.capacity), used: Number(t.used), content: t.content })),
    fullContainers: full.map((c) => ({ id: c.id, serial: c.serial, siteId: c.site_id, formatId: c.format_id, quantity: Number(c.quantity), product: c.product_code, cultivar: c.cultivar_code, category: c.category_code, harvestSeason: c.harvest_season, unit: c.unit, expiresAt: c.expires_at?.toISOString() ?? null, method: c.attributes.method ?? null, maturity: c.attributes.maturity ?? null, calibre: c.attributes.calibre ?? null, cls: c.attributes.cls ?? null, blend: !!c.attributes.blend })),
    transfers: rows.map((r) => ({ id: r.id, fromSiteId: r.from_site_id, toSiteId: r.to_site_id, formatId: r.format_id, containers: r.container_ids.length, quantity: Number(r.quantity), palletEq: r.pallet_eq, freightOutEur: r.freight_out_eur, freightBackEur: r.freight_back_eur, unloadEur: r.unload_eur,
    status: r.status, statusLabel: r.status === 'in_transit' ? 'in viaggio' : r.status === 'unloaded' ? 'travasato, vuoti in rientro' : 'vuoti rientrati', departedAt: r.departed_at.toISOString(), arriveAt: r.arrive_at.toISOString(), returnArriveAt: r.return_arrive_at?.toISOString() ?? null, returnedAt: r.returned_at?.toISOString() ?? null })) };
}
