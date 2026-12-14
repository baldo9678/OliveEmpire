import { DomainError } from '@olive/shared';
import { D, toMoneyString, type Decimal } from '@olive/simulation';
import {
  ACCOUNT, caPipelineRealH, eventSpec, fifoCost, finishedPlaces, grossWeight, jobFitsResidualLife, machineSpec, oilQuality, packFormat, packReference, packagedOilMode, packagedTableExpiry,
  packagingQuote, pkgPlaces, stQuote, warehouseNeed, type OilAnalysis,
} from '@olive/simulation/v3522';
import { many, maybeOne, one, withTx, type Queryable, type Tx } from '../../db';
import { postEntry } from '../ledger';
import { writeOutbox } from '../outbox';
import { scheduleEvent } from '../scheduler';
import { lockOwnCash } from '../context';
import { loadWorldV3522, type WorldV3522 } from './context';
import { onPackagedOutput } from './commercial-s02';
import { INVENTORY_ACCOUNT } from './agri-assets';
import { blockedError, siteFor } from './industry';
import { closeWarehouseReservation, reserveWarehousePlaces, warehouseState } from './industry-lifecycle';
import { chargeWork, machines, type Mach } from './industry-pipeline';
import { currentAnalysis } from './industry-oil';
import { consumeCashReservation, consumeReservedLot, reserveCashV3522, reserveLot } from './reservations';
import { containerEmptied, siteWarehouseLocation } from './warehouse';
import type pg from 'pg';

/**
 * M05 — confezionamento definitivo su linea IM (olio) o CF (olive e patè; Californiana CF→ST), sbloccato dalle tare
 * approvate (P0-18, Balance 3.5.22.5). Un lavoro autorizzato prenota input, packaging reale in FIFO, posti pallet netti
 * dell'output e cassa del processo; al completamento (evento, idempotente) consuma tutto in una transazione e crea il
 * lotto confezionato nel magazzino della sede con costo storico, genealogia, peso lordo e scadenza non rinnovata.
 */
const H_MS = 3_600_000;
const money = (v: Decimal) => toMoneyString(v);
const PKG_PRODUCT = 'PACKAGING';
const RES = 'ind_job';
const WH_REF = 'pack_job';

export interface PackRequest { siteId: string; lotId?: string; formatId: string; units?: number; netQty?: number }
interface SrcLot {
  id: string; location_id: string; product_code: string; category_code: string; unit: string; quantity: string; reserved_quantity: string; book_value: string; quality_score: string;
  last_quality_at: Date; decay_per_hour: string; produced_at: Date; expires_at: Date | null; cultivar_code: string | null; harvest_season: number | null; status: string;
  attributes: Record<string, unknown> & { analysis?: OilAnalysis; mode?: string; cls?: string; method?: string; product?: string; wip?: boolean; blocked?: boolean; formatId?: string };
  loc_type: string; site_id: string | null; maturing: boolean; container_id: string | null; asset_ref: string;
}
const SRC_COLS = `l.id, l.location_id, l.product_code, l.category_code, l.unit::text AS unit, l.quantity::text, l.reserved_quantity::text, l.book_value::text, l.quality_score::text,
  l.last_quality_at, l.decay_per_hour::text, l.produced_at, l.expires_at, l.cultivar_code, l.harvest_season, l.status::text AS status, l.attributes, st.type AS loc_type, st.asset_ref,
  coalesce(a.site_id, st.site_ref) AS site_id, EXISTS (SELECT 1 FROM ind_silo_tanks t WHERE t.location_id = l.location_id AND t.status = 'maturing') AS maturing,
  (SELECT c.id FROM pkg_containers c WHERE c.location_id = l.location_id) AS container_id`;
async function sourceLot(q: Queryable, companyId: string, lotId: string, lock: boolean) {
  if (!/^[0-9a-f-]{36}$/i.test(lotId)) return null;
  return maybeOne<SrcLot>(q, `SELECT ${SRC_COLS} FROM inventory_lots l JOIN storage_locations st ON st.id = l.location_id LEFT JOIN ind_assets a ON a.id = st.asset_ref
    WHERE l.id = $1 AND l.company_id = $2 ${lock ? 'FOR UPDATE OF l' : ''}`, [lotId, companyId]);
}
async function pkgLots(q: Queryable, siteId: string) {
  return many<{ id: string; sku: string; quantity: string; reserved_quantity: string; book_value: string }>(q,
    `SELECT l.id, l.category_code AS sku, l.quantity::text, l.reserved_quantity::text, l.book_value::text FROM inventory_lots l JOIN storage_locations s ON s.id = l.location_id
      WHERE s.site_ref = $1 AND s.type = 'site_warehouse' AND l.product_code = $2 AND l.status = 'available' ORDER BY l.produced_at, l.id`, [siteId, PKG_PRODUCT]);
}
const usedFraction = (w: WorldV3522, m: Mach) => Number(m.structural_used_h) / machineSpec(w.reg, m.family).life_work_h;
const best = (ms: Mach[]) => ms[0];
type PQ = Exclude<ReturnType<typeof packagingQuote>, { blocked: string }>; // `machines()` ordina per livello decrescente, poi anzianità

interface Plan {
  blocked: Array<{ reason: string; message: string }>;
  s: { id: string; world_id: string; company_id: string; district_id: string };
  l: SrcLot | null; family: 'IM' | 'CF'; line: Mach | null; st: Mach | null; isCA: boolean; units: number; netQty: Decimal;
  quote: PQ | null; stq: ReturnType<typeof stQuote> | null; durationRealH: Decimal | null; cfRealH: Decimal | null;
  needs: Record<string, number>; picks: Array<{ lotId: string; sku: string; units: Decimal; costEur: Decimal }>; bomEur: Decimal; shortages: Record<string, number>;
  outPlaces: number; freedPlaces: number; space: Awaited<ReturnType<typeof warehouseState>>; need: ReturnType<typeof warehouseNeed>;
  processEur: Decimal; refKey: string | null; expiresAt: Date | null; expiryNote: string | null; queuedBehind: { jobId: string; endAt: string } | null;
}
async function packPlan(q: Queryable, w: WorldV3522, companyId: string, r: PackRequest, now: Date, lock: boolean): Promise<Plan> {
  const s = await siteFor(q, w.id, companyId, r.siteId, lock);
  const f = packFormat(w.reg, r.formatId);
  if (!f) throw new DomainError('NOT_FOUND', 'Formato inesistente');
  const blocked: Plan['blocked'] = [];
  // mondi su uno snapshot precedente alla 3.5.22.5: tare ancora pending → confezionamento bloccato, nessun valore sostitutivo
  if (w.reg.isPending('packaging.tare_kg_by_format')) blocked.push({ reason: 'PARAMETER_PENDING', message: 'Tare dei formati non approvate nello snapshot del mondo (P0-18)' });
  const units = r.units ?? (r.netQty ? Math.ceil(r.netQty / f.netto - 1e-9) : 0);
  if (!Number.isInteger(units) || units <= 0) blocked.push({ reason: 'VALIDATION', message: 'Unità: numero intero positivo di confezioni' });
  const netQty = D(Math.max(0, units)).times(f.netto);
  const l = r.lotId ? await sourceLot(q, companyId, r.lotId, lock) : null;
  if (!r.lotId) blocked.push({ reason: 'NO_SOURCE', message: 'Scegli il lotto da confezionare' });
  else if (!l || l.status !== 'available') blocked.push({ reason: 'NO_SOURCE', message: 'Lotto inesistente o non disponibile' });
  const oil = l ? l.product_code === 'OIL' : f.famiglia === 'olio';
  const isCA = !!l && l.attributes.method === 'CA';
  const family: 'IM' | 'CF' = oil ? 'IM' : 'CF';
  let refKey: string | null = null;
  if (l) {
    const allowedLoc = oil ? ['inox_tank', 'container'] : ['mensa_silo', 'container'];
    if (l.site_id !== s.id) blocked.push({ reason: 'SOURCE_SITE', message: 'Il lotto non è in questa sede (trasferimenti tra sedi bloccati: P0-09)' });
    if (!['OIL', 'TABLE_OLIVES'].includes(l.product_code) || !allowedLoc.includes(l.loc_type)) blocked.push({ reason: 'SOURCE_KIND', message: 'Confezionabili solo olio in inox o in IBC e olive trattate in vasca o in fusto' });
    if (oil && (l.category_code === 'lampante' || l.attributes.cls === 'lampante')) blocked.push({ reason: 'CLASS', message: 'Olio lampante non confezionabile per il consumo' });
    if (l.attributes.blocked) blocked.push({ reason: 'CLASS', message: 'Lotto bloccato (sicurezza o autenticità)' });
    if (!oil && l.maturing) blocked.push({ reason: 'WIP', message: 'Vasca in maturazione: il lotto non è ancora maturo' });
    if (!oil && l.attributes.wip && !isCA) blocked.push({ reason: 'WIP', message: 'Lotto in lavorazione' });
    if (l.expires_at && now.getTime() >= l.expires_at.getTime()) blocked.push({ reason: 'EXPIRED', message: 'Lotto scaduto: vendita e uso bloccati' });
    const ref = packReference(w.reg, { formatId: f.id, oil, cultivar: l.cultivar_code, method: (l.attributes.method as string | undefined) ?? null, product: (l.attributes.product as string | undefined) ?? 'intere' });
    if ('blocked' in ref) blocked.push({ reason: 'FORMAT', message: ref.blocked }); else refKey = ref.key;
    const free = D(l.quantity).minus(l.reserved_quantity);
    if (netQty.gt(free)) blocked.push({ reason: 'NO_STOCK', message: `Quantità oltre il disponibile del lotto (${free.toFixed(1)} ${l.unit === 'l' ? 'L' : 'kg'} liberi)` });
  } else {
    const ref = packReference(w.reg, { formatId: f.id, oil, cultivar: null, method: null, product: null });
    if ('blocked' in ref && oil) blocked.push({ reason: 'FORMAT', message: ref.blocked });
  }
  if (f.unita_pallet === 0) blocked.push({ reason: 'FORMAT', message: `${f.id} è un contenitore autonomo: usa il travaso diretto (OE-067)` });
  const ms = await machines(q, s.id, family); const line = best(ms) ?? null;
  const sts = isCA ? await machines(q, s.id, 'ST') : []; const st = isCA ? (best(sts) ?? null) : null;
  if (!line) blocked.push({ reason: 'NO_LINE', message: `Nessuna linea ${family} attiva nella sede: acquistala dal layout (OE-018)` });
  if (isCA && !st) blocked.push({ reason: 'NO_LINE', message: 'Californiana: manca lo sterilizzatore ST' });
  const quote = line && f.unita_pallet > 0 && netQty.gt(0) ? packagingQuote(w.reg, w.clock, { formatId: f.id, netQty, family, level: line.level, condition: Number(line.condition), usedFraction: usedFraction(w, line) }) : null;
  if (quote && quote.blocked) blocked.push({ reason: 'FORMAT', message: quote.blocked });
  const qq: PQ | null = quote && !quote.blocked ? (quote as PQ) : null;
  const stq = st && netQty.gt(0) ? stQuote(w.reg, w.clock, st.level, netQty) : null;
  const cfRealH = qq ? qq.durationRealH : null;
  const durationRealH = qq ? (stq ? caPipelineRealH(qq.ratePerRealH, netQty, stq) : qq.durationRealH) : null;
  if (qq && line && !jobFitsResidualLife(w.reg, w.clock, { family, level: line.level, usedH: line.structural_used_h }, qq.durationRealH)) blocked.push({ reason: 'END_OF_LIFE', message: `Vita strutturale residua della linea ${family} insufficiente per concludere il lavoro` });
  if (stq && st && !jobFitsResidualLife(w.reg, w.clock, { family: 'ST', level: st.level, usedH: st.structural_used_h }, stq.realH)) blocked.push({ reason: 'END_OF_LIFE', message: 'Vita strutturale residua di ST insufficiente' });
  // distinta reale: confezioni, cartoni e pallet effettivamente in scorta, in FIFO; mancanze bloccano
  // distinta dal formato (indipendente dalla linea): confezioni, cartoni e pallet consumati una volta
  const needs: Record<string, number> = {};
  if (f.unita_pallet > 0 && units > 0) { needs[f.id] = units; if (f.unita_cartone > 0) needs.carton = Math.ceil(units / f.unita_cartone); needs.pallet = Math.ceil(units / f.unita_pallet); }
  const stock = await pkgLots(q, s.id);
  const picks: Plan['picks'] = []; const shortages: Record<string, number> = {}; let bomEur = D(0); let freed = 0;
  for (const [sku, n] of Object.entries(needs)) {
    const lots = stock.filter((x) => x.sku === sku);
    const fc = fifoCost(lots.map((x) => ({ id: x.id, quantity: D(x.quantity).minus(x.reserved_quantity), bookValue: D(x.book_value).times(D(x.quantity).minus(x.reserved_quantity)).div(x.quantity) })), n);
    for (const p of fc.picks) picks.push({ lotId: p.id, sku, units: p.units, costEur: p.costEur });
    bomEur = bomEur.plus(fc.costEur);
    if (fc.shortUnits.gt(0)) shortages[sku] = fc.shortUnits.toNumber();
    const present = lots.reduce((a, x) => a.plus(x.quantity), D(0)); const reservedOthers = lots.reduce((a, x) => a.plus(x.reserved_quantity), D(0));
    const base = present.minus(reservedOthers); const take = D(n).minus(fc.shortUnits);
    freed += pkgPlaces(w.reg, sku, base) - pkgPlaces(w.reg, sku, base.minus(take));
  }
  if (Object.keys(shortages).length) blocked.push({ reason: 'NO_PACKAGING', message: `Packaging insufficiente in magazzino: ${Object.entries(shortages).map(([k, v]) => `${k === 'carton' ? 'cartoni' : k === 'pallet' ? 'pallet' : k} ${v}`).join(', ')}; acquistalo (OE-068)` });
  const outPlaces = f.unita_pallet > 0 && units > 0 ? finishedPlaces(w.reg, f.id, units) : 0;
  const space = await warehouseState(q, w, s.id);
  const need = warehouseNeed(space, outPlaces, freed);
  if (!need.fits) blocked.push({ reason: 'NO_WAREHOUSE_SPACE', message: `Spazio di magazzino insufficiente: servono ${need.netPlaces} posti pallet netti, liberi ${space.free} (deficit ${need.deficit}); riduci il lotto o amplia il magazzino (OE-059)` });
  const processEur = (qq ? qq.process.totalEur : D(0)).plus(stq ? stq.costEur : D(0));
  let expiresAt: Date | null = l?.expires_at ?? null; let expiryNote: string | null = null;
  if (l && !oil) {
    const e = packagedTableExpiry(w.reg, w.clock, { method: String(l.attributes.method), product: String(l.attributes.product ?? 'intere'), formatId: f.id, lotExpiresAt: l.expires_at });
    expiresAt = e.expiresAt; expiryNote = e.formatKey ? `Limite del formato ${e.formatKey} (${e.formatMonths} mesi dal trattamento) e del metodo: vale il più breve` : 'Scadenza del metodo (nessun limite di formato nel registro per questa referenza)';
  } else if (l) expiryNote = 'Olio: nessuna scadenza di confezione nel registro; prevalgono classe e analisi';
  // DEC-070: il formato non può azzerare la vita residua — se il limite del formato è già trascorso dal trattamento, niente confezionato già scaduto
  if (l && expiresAt && expiresAt.getTime() <= now.getTime() && !(l.expires_at && l.expires_at.getTime() <= now.getTime()))
    blocked.push({ reason: 'FORMAT_EXPIRY', message: `Il formato ${f.id} ha una vita più breve dell’età del lotto: il confezionato risulterebbe già scaduto; scegli un formato con limite più lungo` });
  const running = await maybeOne<{ id: string; end_at: Date }>(q, `SELECT id, end_at FROM ind_jobs WHERE site_id = $1 AND family = $2 AND kind = 'pack' AND status IN ('running','queued') ORDER BY (status = 'running') DESC, end_at DESC NULLS LAST LIMIT 1`, [s.id, family]);
  return { blocked, s, l, family, line, st, isCA, units, netQty, quote: qq, stq, durationRealH, cfRealH, needs, picks, bomEur, shortages, outPlaces, freedPlaces: freed, space, need, processEur, refKey, expiresAt, expiryNote,
    queuedBehind: running ? { jobId: running.id, endAt: running.end_at?.toISOString() ?? '' } : null };
}

export async function packPreview(q: Queryable, worldId: string, companyId: string, r: PackRequest, now: Date) {
  const w = await loadWorldV3522(q, worldId);
  const p = await packPlan(q, w, companyId, r, now, false);
  const f = packFormat(w.reg, r.formatId)!;
  const cash = D((await one<{ a: string }>(q, `SELECT (a.balance - coalesce((SELECT sum(amount) FROM cash_reservations x WHERE x.company_id = a.company_id AND x.state = 'active'),0))::text AS a FROM accounts a WHERE a.company_id = $1 AND a.code = '1000'`, [companyId])).a);
  if (p.processEur.gt(cash)) p.blocked.push({ reason: 'INSUFFICIENT_FUNDS', message: `Liquidità propria insufficiente per il processo (${money(cash)} € disponibili)` });
  const gross = p.quote && !w.reg.isPending('packaging.tare_kg_by_format') ? grossWeight(w.reg, f.id, { units: p.quote.units, cartons: p.quote.cartons, pallets: p.quote.pallets }) : null;
  const contentEur = p.l ? D(p.l.book_value).times(p.netQty).div(p.l.quantity) : D(0);
  return {
    format: f, family: p.family, line: p.line ? { level: p.line.level } : null, st: p.stq && p.st ? { level: p.st.level, batches: p.stq.batches, batchKg: p.stq.batchKg, realH: p.stq.realH.toNumber(), costEur: money(p.stq.costEur) } : null,
    source: p.l ? { id: p.l.id, product: p.l.product_code, category: p.l.category_code, cultivar: p.l.cultivar_code, unit: p.l.unit, free: Number(p.l.quantity) - Number(p.l.reserved_quantity), location: p.l.loc_type, containerId: p.l.container_id, method: p.l.attributes.method ?? null, product_: p.l.attributes.product ?? null } : null,
    reference: p.refKey, units: p.units, netQty: p.netQty.toNumber(),
    quote: p.quote ? { units: p.quote.units.toNumber(), cartons: p.quote.cartons.toNumber(), pallets: p.quote.pallets.toNumber(), fullPallets: p.quote.fullPallets.toNumber(), partialUnits: p.quote.partialUnits.toNumber(),
      materials: { packEur: money(p.quote.materials.packEur), cartonEur: money(p.quote.materials.cartonEur), palletEur: money(p.quote.materials.palletEur), totalEur: money(p.quote.materials.totalEur) },
      process: { cLevelPerNet: p.quote.process.cLevelPerNet.toNumber(), perNet: p.quote.process.perNet.toNumber(), totalEur: money(p.quote.process.totalEur), timeShare: w.reg.param<number>('industry.pack_process_time_share'), speed: p.quote.speed },
      ratePerRealH: p.quote.ratePerRealH.toNumber(), durationRealH: (p.durationRealH ?? D(0)).toNumber() } : null,
    bom: { needs: p.needs, picks: p.picks.map((x) => ({ lotId: x.lotId, sku: x.sku, units: x.units.toNumber(), costEur: money(x.costEur) })), historicalEur: money(p.bomEur), shortages: p.shortages, complete: !Object.keys(p.shortages).length },
    weight: gross ? { contentKg: gross.contentKg.toNumber(), tareKg: gross.tareKg.toNumber(), grossKg: gross.grossKg.toNumber(), unitTareKg: gross.unitTareKg.toNumber(), cartonTareKg: gross.cartonTareKg.toNumber(), palletTareKg: gross.palletTareKg.toNumber() } : null,
    cost: { contentEur: money(contentEur), packagingEur: money(p.bomEur), processEur: money(p.processEur), totalEur: money(contentEur.plus(p.bomEur).plus(p.processEur)), cashEur: money(p.processEur),
      perUnitEur: p.units > 0 ? contentEur.plus(p.bomEur).plus(p.processEur).div(p.units).toFixed(4) : null },
    warehouse: p.space, need: p.need, expiresAt: p.expiresAt?.toISOString() ?? null, expiryNote: p.expiryNote,
    queue: p.queuedBehind, authorize: { blocked: p.blocked },
    notes: ['Packaging dalle scorte reali della sede, in ordine d’ingresso (FIFO), al costo storico; nessun materiale gratuito.', 'Peso lordo: contenuto + tare approvate (P0-18); liquido di governo e limiti di carico non definiti dal registro.',
      'Qualità, istantanea e scadenza non si rinnovano con il confezionamento.', ...(p.isCA ? ['Californiana: CF e ST in parallelo per tranche; l’output esiste solo a sterilizzazione completa.'] : [])],
  };
}

export async function startPack(pool: pg.Pool, i: { worldId: string; companyId: string; userId: string; request: PackRequest; idempotencyKey: string; now: Date; expectedCashEur?: string }) {
  return withTx(pool, async (tx) => {
    await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`pack:${i.companyId}:${i.idempotencyKey}`]);
    const prev = await maybeOne<{ id: string; status: string; detail: { formatId?: string; units?: number } }>(tx, `SELECT id, status, detail FROM ind_jobs WHERE company_id = $1 AND idempotency_key = $2`, [i.companyId, i.idempotencyKey]);
    if (prev) {
      if (prev.detail.formatId !== i.request.formatId || (i.request.units !== undefined && prev.detail.units !== i.request.units)) throw new DomainError('IDEMPOTENCY_KEY_REUSED', 'Chiave già usata per un altro confezionamento');
      return { created: false, jobId: prev.id, status: prev.status };
    }
    const w = await loadWorldV3522(tx, i.worldId);
    await lockOwnCash(tx, i.companyId);
    const p = await packPlan(tx, w, i.companyId, i.request, i.now, true);
    const avail = await lockOwnCash(tx, i.companyId);
    if (p.processEur.gt(avail)) p.blocked.push({ reason: 'INSUFFICIENT_FUNDS', message: 'Liquidità propria insufficiente per il processo' });
    if (p.blocked.length || !p.l || !p.quote || !p.durationRealH || !p.line) throw blockedError(p.blocked[0]?.reason ?? 'VALIDATION', p.blocked.map((b) => b.message).join('; '));
    if (i.expectedCashEur && i.expectedCashEur !== money(p.processEur)) throw new DomainError('QUOTE_EXPIRED', 'Preventivo cambiato: ricalcolato, conferma di nuovo');
    const f = packFormat(w.reg, i.request.formatId)!;
    const gross = grossWeight(w.reg, f.id, { units: p.quote.units, cartons: p.quote.cartons, pallets: p.quote.pallets });
    const detail = {
      pack: true, formatId: f.id, units: p.units, netPerUnit: f.netto, cartons: p.quote.cartons.toNumber(), pallets: p.quote.pallets.toNumber(), reference: p.refKey, isCA: p.isCA,
      machines: [p.line.id], stMachines: p.st ? [p.st.id] : [], cfRealH: p.cfRealH!.toNumber(), stRealH: p.stq ? p.stq.realH.toNumber() : 0, realH: p.durationRealH.toNumber(),
      picks: p.picks.map((x) => ({ lotId: x.lotId, sku: x.sku, units: x.units.toNumber() })), places: p.need.netPlaces, outPlaces: p.outPlaces, freedPlaces: p.freedPlaces,
      expiresAt: p.expiresAt?.toISOString() ?? null, grossKg: gross.grossKg.toNumber(), tareKg: gross.tareKg.toNumber(), contentKg: gross.contentKg.toNumber(), processEur: money(p.processEur),
    };
    const running = await maybeOne(tx, `SELECT 1 FROM ind_jobs WHERE site_id = $1 AND family = $2 AND kind = 'pack' AND status IN ('running','queued') FOR UPDATE`, [p.s.id, p.family]);
    const j = await one<{ id: string }>(tx, `INSERT INTO ind_jobs(world_id, company_id, site_id, kind, family, input_lot_id, quantity, status, queued_at, cost_eur, detail, idempotency_key)
      VALUES ($1,$2,$3,'pack',$4,$5,$6,'queued',$7,$8,$9,$10) RETURNING id`, [i.worldId, i.companyId, p.s.id, p.family, p.l.id, p.netQty.toFixed(6), i.now, money(p.processEur), JSON.stringify(detail), i.idempotencyKey]);
    await reserveLot(tx, { worldId: i.worldId, companyId: i.companyId, lotId: p.l.id, sourceType: RES, sourceId: j.id, quantity: p.netQty.toFixed(6) });
    for (const x of p.picks) await reserveLot(tx, { worldId: i.worldId, companyId: i.companyId, lotId: x.lotId, sourceType: RES, sourceId: j.id, quantity: x.units.toString() });
    if (p.need.netPlaces > 0) await reserveWarehousePlaces(tx, { worldId: i.worldId, companyId: i.companyId, siteId: p.s.id, refType: WH_REF, refId: j.id, places: p.need.netPlaces, at: i.now });
    if (p.processEur.gt(0)) { const res = await reserveCashV3522(tx, { worldId: i.worldId, companyId: i.companyId, sourceType: RES, sourceId: j.id, amount: money(p.processEur) }); await tx.query('UPDATE ind_jobs SET cash_reservation_id = $2 WHERE id = $1', [j.id, res]); }
    if (!running) await pumpPack(tx, w, p.s.id, p.family, i.now);
    const row = await one<{ status: string; end_at: Date | null }>(tx, 'SELECT status, end_at FROM ind_jobs WHERE id = $1', [j.id]);
    await writeOutbox(tx, { worldId: i.worldId, companyId: i.companyId, type: 'PACK_JOB_AUTHORIZED', aggregateType: 'ind_job', aggregateId: j.id, payload: { formatId: f.id, units: p.units }, actor: i.userId });
    return { created: true, jobId: j.id, status: row.status, endAt: row.end_at?.toISOString() ?? null, processEur: money(p.processEur), places: p.need.netPlaces };
  });
}

/** Avvia il prossimo confezionamento in coda sulla linea (risorse già prenotate all'autorizzazione). */
export async function pumpPack(tx: Tx, w: WorldV3522, siteId: string, family: string, at: Date): Promise<void> {
  if (await maybeOne(tx, `SELECT 1 FROM ind_jobs WHERE site_id = $1 AND family = $2 AND kind = 'pack' AND status = 'running'`, [siteId, family])) return;
  const j = await maybeOne<{ id: string; world_id: string; company_id: string; detail: { realH: number; machines: string[] } }>(tx,
    `SELECT id, world_id, company_id, detail FROM ind_jobs WHERE site_id = $1 AND family = $2 AND kind = 'pack' AND status = 'queued' ORDER BY seq LIMIT 1 FOR UPDATE`, [siteId, family]);
  if (!j) return;
  const ok = await one<{ n: string }>(tx, `SELECT count(*)::text AS n FROM ind_assets WHERE id = ANY($1::uuid[]) AND status = 'active'`, [j.detail.machines]);
  if (Number(ok.n) !== j.detail.machines.length) { await tx.query('UPDATE ind_jobs SET blocked_reason = $2 WHERE id = $1', [j.id, `Linea ${family} non operativa: il lavoro riparte quando torna attiva`]); return; }
  const end = new Date(at.getTime() + Math.ceil(j.detail.realH * H_MS));
  await tx.query(`UPDATE ind_jobs SET status = 'running', start_at = $2, end_at = $3, blocked_reason = NULL WHERE id = $1`, [j.id, at, end]);
  await scheduleEvent(tx, { worldId: j.world_id, companyId: j.company_id, type: 'IND_JOB_COMPLETE', ...eventSpec('IND_JOB_COMPLETE'), executeAt: end, payload: { jobId: j.id }, idempotencyKey: `ind-job:${j.id}` });
}

interface PackDetail { formatId: string; units: number; netPerUnit: number; cartons: number; pallets: number; reference: string | null; isCA: boolean; machines: string[]; stMachines: string[]; cfRealH: number; stRealH: number;
  picks: Array<{ lotId: string; sku: string; units: number }>; places: number; expiresAt: string | null; grossKg: number; tareKg: number; contentKg: number }
/** Completamento (evento IND_JOB_COMPLETE, idempotente): consumi, pagamento del processo, lotto confezionato e genealogia. */
export async function completePack(tx: Tx, jobId: string, at: Date): Promise<boolean> {
  const j = await maybeOne<{ id: string; world_id: string; company_id: string; site_id: string; family: string; input_lot_id: string; quantity: string; status: string; cost_eur: string; detail: PackDetail }>(tx,
    `SELECT id, world_id, company_id, site_id, family, input_lot_id, quantity::text, status, cost_eur::text, detail FROM ind_jobs WHERE id = $1 AND kind = 'pack' FOR UPDATE`, [jobId]);
  if (!j || j.status !== 'running') return false;
  const w = await loadWorldV3522(tx, j.world_id); const d = j.detail; const ev = `ind-job:${j.id}`;
  const loadM = (ids: string[]) => many<Mach>(tx, `SELECT id, family, level, condition::text, structural_used_h::text, technical_eur::text, in_level, coalesce((SELECT r.level FROM rd_levels r WHERE r.company_id = ind_assets.company_id AND r.area = 'IN'), 0) AS rd_in FROM ind_assets WHERE id = ANY($1::uuid[])`, [ids]);
  const workH = (await chargeWork(tx, w, await loadM(d.machines), D(d.cfRealH), at)).plus(d.stMachines.length ? await chargeWork(tx, w, await loadM(d.stMachines), D(d.stRealH), at) : D(0));
  await lockOwnCash(tx, j.company_id);
  if (D(j.cost_eur).gt(0)) {
    await consumeCashReservation(tx, j.company_id, RES, j.id, j.cost_eur);
    await postEntry(tx, { companyId: j.company_id, eventId: ev, postingKey: 'process', effectiveAt: at, description: `Confezionamento ${d.formatId} × ${d.units} (processo capitalizzato)`, lines: [{ accountCode: INVENTORY_ACCOUNT, debit: j.cost_eur }, { accountCode: ACCOUNT.CASH, credit: j.cost_eur }] });
  }
  const src = (await sourceLot(tx, j.company_id, j.input_lot_id, true))!;
  const oilNow = src.product_code === 'OIL' && src.attributes.analysis ? currentAnalysis(w, { ...src, attributes: src.attributes } as never, at) : null;
  const c = await consumeReservedLot(tx, { companyId: j.company_id, lotId: src.id, sourceType: RES, sourceId: j.id, quantity: j.quantity, eventId: ev, at });
  let value = D(c.value).plus(j.cost_eur); let packEur = D(0);
  for (const x of d.picks) { const r = await consumeReservedLot(tx, { companyId: j.company_id, lotId: x.lotId, sourceType: RES, sourceId: j.id, quantity: x.units, eventId: ev, at }); value = value.plus(r.value); packEur = packEur.plus(r.value); }
  value = value.toDecimalPlaces(4);
  const loc = await siteWarehouseLocation(tx, j.site_id);
  const common = { formatId: d.formatId, netPerUnit: d.netPerUnit, units: d.units, cartons: d.cartons, pallets: d.pallets, reference: d.reference, packJobId: j.id, line: d.isCA ? 'CF>ST' : j.family,
    grossKg: d.grossKg, tareKg: d.tareKg, contentKg: d.contentKg, packagingEur: packEur.toFixed(4), processEur: j.cost_eur, packedAt: at.toISOString(), sourceLotId: src.id };
  let attrs: Record<string, unknown>; let quality: string; let lastQ: Date;
  if (oilNow) {
    const Q = oilQuality(w.reg, oilNow, src.attributes.cls === 'vergine' ? 'vergine' : undefined);
    attrs = { ...src.attributes, analysis: oilNow, cls: Q.cls, mode: packagedOilMode(d.formatId), ...common }; quality = Q.q.toFixed(4); lastQ = at;
  } else {
    attrs = { ...src.attributes, wip: false, sterilized: d.isCA ? true : undefined, ...common }; quality = src.quality_score; lastQ = src.last_quality_at;
  }
  const out = await one<{ id: string }>(tx, `INSERT INTO inventory_lots(world_id, company_id, location_id, product_code, category_code, unit, quantity, book_value, quality_score, last_quality_at, decay_per_hour, produced_at, expires_at, cultivar_code, harvest_season, attributes)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16) RETURNING id`,
    [j.world_id, j.company_id, loc, src.product_code, src.category_code, src.unit, j.quantity, value.toString(), quality, lastQ, src.decay_per_hour, src.produced_at, d.expiresAt ? new Date(d.expiresAt) : src.expires_at, src.cultivar_code, src.harvest_season, JSON.stringify(attrs)]);
  await tx.query(`INSERT INTO stock_movements(world_id, company_id, event_id, lot_id, movement_type, quantity, value, quality_at, created_at) VALUES ($1,$2,$3,$4,'produce',$5,$6,$7,$8)`,
    [j.world_id, j.company_id, ev, out.id, j.quantity, value.toString(), Math.max(0, Math.min(100, Number(quality))).toFixed(4), at]);
  await tx.query(`INSERT INTO lot_lineage(parent_lot_id, child_lot_id, consumed_quantity, unit) VALUES ($1,$2,$3,$4)`, [src.id, out.id, j.quantity, src.unit]);
  for (const x of d.picks) await tx.query(`INSERT INTO lot_lineage(parent_lot_id, child_lot_id, consumed_quantity, unit) VALUES ($1,$2,$3,'unit')`, [x.lotId, out.id, x.units]);
  if (d.places > 0) await closeWarehouseReservation(tx, { siteId: j.site_id, refType: WH_REF, refId: j.id, state: 'consumed', at });
  if (src.container_id) await containerEmptied(tx, src.container_id, j.company_id, at, { jobId: j.id });
  await tx.query(`UPDATE ind_jobs SET status = 'completed', work_h = $2, detail = detail || $3::jsonb WHERE id = $1`, [j.id, workH.toFixed(4), JSON.stringify({ outputs: [{ lotId: out.id, qty: Number(j.quantity) }], valueEur: value.toFixed(4) })]);
  await writeOutbox(tx, { worldId: j.world_id, companyId: j.company_id, type: 'PACK_JOB_COMPLETED', aggregateType: 'ind_job', aggregateId: j.id, payload: { lotId: out.id, formatId: d.formatId, units: d.units }, actor: 'engine:3.5.22' });
  // M07-S02: l'output confezionato con referenza è riservato subito alle commesse B2B aperte (priorità, compatibilità)
  if (d.reference) await onPackagedOutput(tx, w, j.company_id, at);
  await pumpPack(tx, w, j.site_id, j.family, at);
  return true;
}

/** Lavori di confezionamento della sede (OE-022): in corso, in coda, ultimi completati. */
export async function packJobs(q: Queryable, worldId: string, companyId: string, siteId: string) {
  const w = await loadWorldV3522(q, worldId); await siteFor(q, worldId, companyId, siteId);
  const rows = await many<{ id: string; family: string; status: string; quantity: string; queued_at: Date; start_at: Date | null; end_at: Date | null; cost_eur: string; blocked_reason: string | null; detail: PackDetail & { outputs?: Array<{ lotId: string }>; valueEur?: string } }>(q,
    `SELECT id, family, status, quantity::text, queued_at, start_at, end_at, cost_eur::text, blocked_reason, detail FROM ind_jobs WHERE site_id = $1 AND company_id = $2 AND kind = 'pack' ORDER BY (status = 'completed'), seq DESC LIMIT 40`, [siteId, companyId]);
  return { jobs: rows.map((r) => ({ id: r.id, family: r.family, status: r.status, formatId: r.detail.formatId, label: packFormat(w.reg, r.detail.formatId)?.formato ?? r.detail.formatId, units: r.detail.units, netQty: Number(r.quantity),
    queuedAt: r.queued_at.toISOString(), startAt: r.start_at?.toISOString() ?? null, endAt: r.end_at?.toISOString() ?? null, processEur: r.cost_eur, grossKg: r.detail.grossKg, blockedReason: r.blocked_reason,
    outputLotId: r.detail.outputs?.[0]?.lotId ?? null, valueEur: r.detail.valueEur ?? null })) };
}

/** Lotti confezionabili della sede: olio in inox o IBC, olive trattate in vasca o in fusto (disponibile = giacenza − riservato). */
export async function packSources(q: Queryable, worldId: string, companyId: string, siteId: string, now: Date) {
  await siteFor(q, worldId, companyId, siteId);
  const rows = await many<SrcLot>(q, `SELECT ${SRC_COLS} FROM inventory_lots l JOIN storage_locations st ON st.id = l.location_id LEFT JOIN ind_assets a ON a.id = st.asset_ref
    WHERE l.company_id = $1 AND l.status = 'available' AND l.product_code IN ('OIL','TABLE_OLIVES') AND st.type IN ('inox_tank','mensa_silo','container') AND coalesce(a.site_id, st.site_ref) = $2 AND l.quantity > l.reserved_quantity
    ORDER BY l.product_code, l.produced_at, l.id`, [companyId, siteId]);
  return { lots: rows.map((l) => ({ id: l.id, product: l.product_code, category: l.category_code, cultivar: l.cultivar_code, unit: l.unit, free: Number(l.quantity) - Number(l.reserved_quantity), location: l.loc_type, containerId: l.container_id,
    method: (l.attributes.method as string | undefined) ?? null, productKind: (l.attributes.product as string | undefined) ?? (l.product_code === 'OIL' ? 'olio' : 'intere'), maturing: l.maturing, wip: !!l.attributes.wip,
    expired: !!l.expires_at && now.getTime() >= l.expires_at.getTime(), cls: (l.attributes.cls as string | undefined) ?? null })) };
}
