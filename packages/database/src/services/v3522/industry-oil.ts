import { DomainError } from '@olive/shared';
import { D, toMoneyString } from '@olive/simulation';
import {
  ACCOUNT, ageOil, blendPreview, eventSpec, oilQuality, packagingQuote, packFormat, palletBom, warehouseNeed, type BlendLotInput, type OilAnalysis, type OilClass,
} from '@olive/simulation/v3522';
import { many, maybeOne, one, withTx, type Queryable, type Tx } from '../../db';
import { postEntry } from '../ledger';
import { writeOutbox } from '../outbox';
import { scheduleEvent } from '../scheduler';
import { lockOwnCash } from '../context';
import { loadWorldV3522, type WorldV3522 } from './context';
import { consumeCashReservation, consumeReservedLot, reserveCashV3522, reserveLot } from './reservations';
import { blockedError } from './industry';
import { warehouseState } from './industry-lifecycle';
import type pg from 'pg';

/**
 * M04-S02/S03 — Serbatoi inox, conservazione dell'olio, laboratorio blend (OE-020, OE-021) e preventivo di
 * confezionamento (OE-022). I lotti d'olio vivono in ubicazioni `inox_tank` (unità L) con l'analisi istantanea negli
 * attributi; la qualità corrente è derivata deterministicamente dal segmento di conservazione (Master §8).
 */
export const OIL_PRODUCT = 'OIL';
const INVENTORY_ACCOUNT = '1200';
const STORAGE_MODE = 'inox_ordinary'; // nessuna dotazione climatica acquistabile in questa fase: mai attribuire clima a un serbatoio senza dotazione
const H_MS = 3_600_000;

interface OilLotRow {
  id: string; location_id: string; asset_ref: string; quantity: string; reserved_quantity: string; book_value: string; quality_score: string; last_quality_at: Date;
  cultivar_code: string | null; harvest_season: number | null; expires_at: Date | null; attributes: { analysis?: OilAnalysis; cls?: OilClass; blend?: boolean; blocked?: boolean; mode?: string; recipeId?: string; fixture?: string };
}
const LOT_COLS = `l.id, l.location_id, s.asset_ref, l.quantity::text, l.reserved_quantity::text, l.book_value::text, l.quality_score::text, l.last_quality_at,
  l.cultivar_code, l.harvest_season, l.expires_at, l.attributes`;

/** Analisi corrente: segmento di conservazione dall'istantanea (`last_quality_at`), senza iterare la stessa durata. */
export function currentAnalysis(w: WorldV3522, l: OilLotRow, now: Date): OilAnalysis {
  if (!l.attributes.analysis) throw new Error(`Lotto ${l.id} senza analisi`);
  return ageOil(w.reg, l.attributes.analysis, Math.max(0, now.getTime() - l.last_quality_at.getTime()) / H_MS, l.attributes.mode ?? STORAGE_MODE);
}
function lotDto(w: WorldV3522, l: OilLotRow, now: Date) {
  const a = currentAnalysis(w, l, now); const q = oilQuality(w.reg, a, l.attributes.cls === 'vergine' ? 'vergine' : undefined);
  return { id: l.id, tankLocationId: l.location_id, cultivar: l.cultivar_code, harvestSeason: l.harvest_season, liters: Number(l.quantity), reservedL: Number(l.reserved_quantity),
    freeL: Number(l.quantity) - Number(l.reserved_quantity), bookValueEur: D(l.book_value).toFixed(2), unitCostEurL: Number(l.book_value) / Number(l.quantity),
    q: Math.round(q.q * 100) / 100, cls: q.cls, blend: !!l.attributes.blend, blocked: !!l.attributes.blocked, analysis: a, expiresAt: l.expires_at?.toISOString() ?? null,
    fixture: l.attributes.fixture ?? null, mode: l.attributes.mode ?? STORAGE_MODE };
}
async function siteOilLots(q: Queryable, companyId: string, siteId: string): Promise<OilLotRow[]> {
  return many<OilLotRow>(q, `SELECT ${LOT_COLS} FROM inventory_lots l JOIN storage_locations s ON s.id = l.location_id JOIN ind_assets a ON a.id = s.asset_ref
    WHERE l.company_id = $1 AND a.site_id = $2 AND s.type = 'inox_tank' AND l.product_code = '${OIL_PRODUCT}' AND l.status = 'available' AND l.quantity > 0 ORDER BY l.produced_at, l.id`, [companyId, siteId]);
}
async function ensureSite(q: Queryable, worldId: string, companyId: string, siteId: string) {
  if (!/^[0-9a-f-]{36}$/i.test(siteId)) throw new DomainError('NOT_FOUND', 'Sede inesistente');
  const s = await maybeOne<{ id: string }>(q, `SELECT id FROM ind_sites WHERE id = $1 AND company_id = $2 AND world_id = $3 AND status = 'active'`, [siteId, companyId, worldId]);
  if (!s) throw new DomainError('NOT_FOUND', 'Sede inesistente o non dell’azienda');
}

/** OE-020: serbatoi della sede con capacità, occupazione, lotti, analisi e Q correnti; azioni con motivi. */
export async function tanksView(q: Queryable, worldId: string, companyId: string, siteId: string, now: Date) {
  await ensureSite(q, worldId, companyId, siteId);
  const w = await loadWorldV3522(q, worldId);
  const tanks = await many<{ location_id: string; asset_id: string; level: number; status: string; capacity: string; area_m2: string; capex_eur: string; depreciated_eur: string; acquired_at: Date }>(q,
    `SELECT s.id AS location_id, a.id AS asset_id, a.level, a.status, s.capacity::text, a.area_m2::text, a.capex_eur::text, a.depreciated_eur::text, a.acquired_at FROM ind_assets a JOIN storage_locations s ON s.asset_ref = a.id
      WHERE a.site_id = $1 AND a.kind = 'inox' AND a.status <> 'retired' ORDER BY a.acquired_at, a.id`, [siteId]);
  const lots = (await siteOilLots(q, companyId, siteId)).map((l) => lotDto(w, l, now));
  const running = await many<{ target_location_id: string; ready_at: Date }>(q, `SELECT target_location_id, ready_at FROM ind_blend_jobs WHERE site_id = $1 AND status = 'running'`, [siteId]);
  return {
    siteId, storageMode: STORAGE_MODE,
    tanks: tanks.map((t) => {
      const ls = lots.filter((l) => l.tankLocationId === t.location_id); const used = ls.reduce((s, l) => s + l.liters, 0);
      const job = running.find((r) => r.target_location_id === t.location_id);
      return { locationId: t.location_id, assetId: t.asset_id, level: t.level, status: t.status, capacityL: Number(t.capacity), usedL: used, freeL: Number(t.capacity) - used, areaM2: Number(t.area_m2),
        lifeAnnate: w.reg.param<number>('industry.inox.life_annate'), bookValueEur: D(t.capex_eur).minus(t.depreciated_eur).toFixed(2), lots: ls, blendRunningUntil: job?.ready_at.toISOString() ?? null };
    }),
    actions: {
      containers: { blocked: { reason: 'MODULE', message: 'Travaso in fusti/IBC e tra sedi con i contenitori del confezionamento (M05); il travaso inox → inox è attivo (OE-067)' } },
      climate: { blocked: { reason: 'NOT_DEFINED', message: 'Conservazione climatizzata: nessuna dotazione acquistabile definita; modalità effettiva inox ordinaria' } },
    },
    notes: ['L’olio entra nei serbatoi dalla molitura della coda automatica (filtro integrato impostabile nella ricezione) o dagli acquisti (M06): nessun olio è creato da questa schermata.', 'Inox non è un silo per olive e non usa il flag di ciclo annuo.'],
  };
}

// ------------------------------------------------------------------------------------------------ OE-021 blend
export interface BlendRequest { siteId: string; recipe: Array<{ cultivar: string; sharePct: number }>; lotIds: string[]; inputL?: number; targetLocationId?: string }
async function blendInputs(q: Queryable, w: WorldV3522, companyId: string, r: BlendRequest, now: Date, lock: boolean) {
  const rows = await many<OilLotRow>(q, `SELECT ${LOT_COLS} FROM inventory_lots l JOIN storage_locations s ON s.id = l.location_id JOIN ind_assets a ON a.id = s.asset_ref
    WHERE l.id = ANY($1::uuid[]) AND l.company_id = $2 AND a.site_id = $3 AND l.product_code = '${OIL_PRODUCT}' AND l.status = 'available' ORDER BY l.id ${lock ? 'FOR UPDATE OF l' : ''}`, [r.lotIds, companyId, r.siteId]);
  if (rows.length !== new Set(r.lotIds).size) throw new DomainError('NOT_FOUND', 'Lotti inesistenti, esauriti o di un’altra sede');
  return rows.map((l): BlendLotInput & { row: OilLotRow } => {
    const a = currentAnalysis(w, l, now);
    return { row: l, lotId: l.id, cultivar: l.cultivar_code ?? '—', analysis: a, cls: oilQuality(w.reg, a, l.attributes.cls === 'vergine' ? 'vergine' : undefined).cls,
      freeL: Number(l.quantity) - Number(l.reserved_quantity), bookValueEur: Number(l.book_value), quantityL: Number(l.quantity), isBlend: !!l.attributes.blend, blocked: !!l.attributes.blocked, expiresAt: l.expires_at };
  });
}
async function targetCheck(q: Queryable, siteId: string, locationId: string | undefined, outputL: number) {
  if (!locationId) return { message: 'Seleziona un serbatoio di destinazione vuoto' };
  const t = await maybeOne<{ capacity: string; site_id: string; status: string }>(q, `SELECT s.capacity::text, a.site_id, a.status FROM storage_locations s JOIN ind_assets a ON a.id = s.asset_ref WHERE s.id = $1 AND s.type = 'inox_tank'`, [locationId]);
  if (!t || t.site_id !== siteId) return { message: 'Serbatoio di destinazione inesistente in questa sede' };
  if (t.status !== 'active') return { message: 'Serbatoio di destinazione non operativo' };
  const used = await one<{ n: string }>(q, `SELECT count(*)::text AS n FROM inventory_lots WHERE location_id = $1 AND status = 'available' AND quantity > 0`, [locationId]);
  if (used.n !== '0') return { message: 'Il blend richiede un serbatoio di destinazione vuoto: niente miscelazione automatica con altri lotti' };
  const busy = await one<{ n: string }>(q, `SELECT count(*)::text AS n FROM ind_blend_jobs WHERE target_location_id = $1 AND status = 'running'`, [locationId]);
  if (busy.n !== '0') return { message: 'Serbatoio di destinazione già impegnato da un blend in corso' };
  if (Number(t.capacity) < outputL) return { message: `Capacità del serbatoio insufficiente (${t.capacity} L)` };
  return null;
}
/** Anteprima gratuita e senza effetti: chimica, Q, classe, resa, costi, durata, disponibilità e vincoli. */
export async function previewBlend(q: Queryable, worldId: string, companyId: string, r: BlendRequest, now: Date) {
  await ensureSite(q, worldId, companyId, r.siteId);
  const w = await loadWorldV3522(q, worldId);
  const inputs = await blendInputs(q, w, companyId, r, now, false);
  const p = blendPreview(w.reg, r.recipe, inputs, r.inputL, now);
  if (!p.ok) return { ok: false as const, errors: p.errors };
  const target = await targetCheck(q, r.siteId, r.targetLocationId, p.outputL);
  return { ok: true as const, analysis: p.analysis, q: p.q, cls: p.cls, scores: p.scores, inputL: p.inputL, outputL: p.outputL, lossL: p.lossL, maxInputL: p.maxInputL,
    volumeShares: p.volumeShares, consumption: p.consumption, inputCostEur: p.inputCostEur.toFixed(2), serviceEur: toMoneyString(p.serviceEur), totalCostEur: (p.inputCostEur + p.serviceEur).toFixed(2),
    costPerLEur: ((p.inputCostEur + p.serviceEur) / p.outputL).toFixed(4), minutes: p.minutes, expiresAt: p.expiresAt?.toISOString() ?? null, target,
    catalog: { blocked: { reason: 'MODULE', message: 'Aggiunta al catalogo commerciale con prezzo e canali nel commerciale (M07)' } } };
}
/** Conferma unica idempotente: riserva dei lotti e della cassa del servizio, job con durata da registro, output al completamento. */
export async function startBlend(pool: pg.Pool, i: { worldId: string; companyId: string; userId: string; request: BlendRequest; recipeId?: string; idempotencyKey: string; now: Date; expectedTotalEur?: string }) {
  return withTx(pool, async (tx) => {
    const prev = await maybeOne<{ id: string; site_id: string }>(tx, 'SELECT id, site_id FROM ind_blend_jobs WHERE company_id = $1 AND idempotency_key = $2', [i.companyId, i.idempotencyKey]);
    if (prev) { if (prev.site_id !== i.request.siteId) throw new DomainError('IDEMPOTENCY_KEY_REUSED', 'Chiave già usata'); return { created: false, jobId: prev.id }; }
    await ensureSite(tx, i.worldId, i.companyId, i.request.siteId);
    const w = await loadWorldV3522(tx, i.worldId);
    await lockOwnCash(tx, i.companyId);
    const inputs = await blendInputs(tx, w, i.companyId, i.request, i.now, true);
    const p = blendPreview(w.reg, i.request.recipe, inputs, i.request.inputL, i.now);
    if (!p.ok) throw new DomainError('VALIDATION_ERROR', p.errors.join('; '));
    const t = await targetCheck(tx, i.request.siteId, i.request.targetLocationId, p.outputL);
    if (t) throw blockedError('TARGET', t.message);
    const total = (p.inputCostEur + p.serviceEur).toFixed(2);
    if (i.expectedTotalEur && i.expectedTotalEur !== total) throw new DomainError('QUOTE_EXPIRED', 'Preventivo cambiato: ricalcolato, conferma di nuovo');
    if (i.recipeId) { const rr = await maybeOne<{ id: string }>(tx, 'SELECT id FROM ind_blend_recipes WHERE id = $1 AND company_id = $2', [i.recipeId, i.companyId]); if (!rr) throw new DomainError('NOT_FOUND', 'Ricetta inesistente'); }
    const readyAt = new Date(i.now.getTime() + Math.ceil(p.minutes * 60) * 1000);
    const service = toMoneyString(p.serviceEur);
    const job = await one<{ id: string }>(tx, `INSERT INTO ind_blend_jobs(world_id, company_id, site_id, recipe_id, target_location_id, input_l, output_l, service_eur, preview, started_at, ready_at, idempotency_key)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING id`,
      [i.worldId, i.companyId, i.request.siteId, i.recipeId ?? null, i.request.targetLocationId, p.inputL.toFixed(4), p.outputL.toFixed(4), service,
        JSON.stringify({ recipe: i.request.recipe, analysis: p.analysis, q: p.q, cls: p.cls, consumption: p.consumption.map((c) => ({ lotId: c.lotId, liters: Number(c.liters.toFixed(4)) })), expiresAt: p.expiresAt?.toISOString() ?? null }), i.now, readyAt, i.idempotencyKey]);
    for (const c of p.consumption) await reserveLot(tx, { worldId: i.worldId, companyId: i.companyId, lotId: c.lotId, sourceType: 'ind_blend', sourceId: job.id, quantity: c.liters.toFixed(4) });
    const res = await reserveCashV3522(tx, { worldId: i.worldId, companyId: i.companyId, sourceType: 'ind_blend', sourceId: job.id, amount: service });
    await tx.query('UPDATE ind_blend_jobs SET cash_reservation_id = $2 WHERE id = $1', [job.id, res]);
    await scheduleEvent(tx, { worldId: i.worldId, companyId: i.companyId, type: 'IND_BLEND_COMPLETE', ...eventSpec('IND_BLEND_COMPLETE'), executeAt: readyAt, payload: { jobId: job.id }, idempotencyKey: `ind-blend:${job.id}` });
    await writeOutbox(tx, { worldId: i.worldId, companyId: i.companyId, type: 'IND_BLEND_STARTED', aggregateType: 'ind_blend', aggregateId: job.id, payload: { inputL: p.inputL, outputL: p.outputL, q: p.q, cls: p.cls }, actor: `user:${i.userId}` });
    return { created: true, jobId: job.id, readyAt: readyAt.toISOString(), outputL: p.outputL, totalEur: total };
  });
}
/**
 * Completamento: consumo delle quantità riservate (costo storico), lotto d'olio nuovo nel serbatoio di destinazione con
 * analisi del preview, genealogia per ogni input, servizio capitalizzato (1200/1000). Perdita allocata all'output.
 */
export async function completeBlend(tx: Tx, jobId: string, at: Date): Promise<boolean> {
  const j = await maybeOne<{ world_id: string; company_id: string; target_location_id: string; output_l: string; service_eur: string; preview: { analysis: OilAnalysis; q: number; cls: OilClass; recipe: unknown; consumption: Array<{ lotId: string; liters: number }>; expiresAt: string | null }; status: string; recipe_id: string | null }>(tx,
    'SELECT world_id, company_id, target_location_id, output_l::text, service_eur::text, preview, status, recipe_id FROM ind_blend_jobs WHERE id = $1 FOR UPDATE', [jobId]);
  if (!j || j.status === 'completed') return false;
  await lockOwnCash(tx, j.company_id);
  let inputValue = D(0);
  for (const c of j.preview.consumption) {
    const r = await consumeReservedLot(tx, { companyId: j.company_id, lotId: c.lotId, sourceType: 'ind_blend', sourceId: jobId, quantity: c.liters, eventId: `ind-blend:${jobId}`, at });
    inputValue = inputValue.plus(r.value);
  }
  await consumeCashReservation(tx, j.company_id, 'ind_blend', jobId, j.service_eur);
  await postEntry(tx, { companyId: j.company_id, eventId: `ind-blend:${jobId}`, postingKey: 'service', effectiveAt: at, description: 'Servizio di miscelazione blend (capitalizzato nel lotto)',
    lines: [{ accountCode: INVENTORY_ACCOUNT, debit: j.service_eur }, { accountCode: ACCOUNT.CASH, credit: j.service_eur }] });
  const value = inputValue.plus(j.service_eur).toDecimalPlaces(4);
  const cultivars = [...new Set(((j.preview.recipe as Array<{ cultivar: string }>) ?? []).map((x) => x.cultivar))].join('+');
  const out = await one<{ id: string }>(tx, `INSERT INTO inventory_lots(world_id, company_id, location_id, product_code, category_code, unit, quantity, book_value, quality_score, last_quality_at, decay_per_hour, produced_at, expires_at, cultivar_code, attributes)
    VALUES ($1,$2,$3,'${OIL_PRODUCT}',$4,'l',$5,$6,$7,$8,0,$8,$9,$10,$11) RETURNING id`,
    [j.world_id, j.company_id, j.target_location_id, j.preview.cls, j.output_l, value.toString(), Math.max(0, Math.min(100, j.preview.q)).toFixed(4), at, j.preview.expiresAt, cultivars,
      JSON.stringify({ analysis: j.preview.analysis, cls: j.preview.cls, blend: true, mode: STORAGE_MODE, recipeId: j.recipe_id, recipe: j.preview.recipe, jobId })]);
  await tx.query(`INSERT INTO stock_movements(world_id, company_id, event_id, lot_id, movement_type, quantity, value, quality_at, created_at) VALUES ($1,$2,$3,$4,'produce',$5,$6,$7,$8)`,
    [j.world_id, j.company_id, `ind-blend:${jobId}`, out.id, j.output_l, value.toString(), Math.max(0, Math.min(100, j.preview.q)).toFixed(4), at]);
  for (const c of j.preview.consumption) {
    await tx.query(`INSERT INTO lot_lineage(parent_lot_id, child_lot_id, consumed_quantity, unit) VALUES ($1,$2,$3,'l')`, [c.lotId, out.id, c.liters]);
  }
  await tx.query(`UPDATE ind_blend_jobs SET status = 'completed', output_lot_id = $2 WHERE id = $1`, [jobId, out.id]);
  return true;
}
/** Salvataggio ricetta versionata (gratuito, non produce olio né domanda). */
export async function saveBlendRecipe(pool: pg.Pool, i: { worldId: string; companyId: string; name: string; shares: Array<{ cultivar: string; sharePct: number }>; now: Date }) {
  return withTx(pool, async (tx) => {
    const w = await loadWorldV3522(tx, i.worldId);
    const pv = blendPreview(w.reg, i.shares, []);
    const errs = pv.ok ? [] : pv.errors.filter((e) => !e.startsWith('Nessun lotto'));
    if (!/^[\p{L}\p{N} .,'&-]{3,60}$/u.test(i.name)) errs.push('Nome ricetta non valido (3–60 caratteri)');
    if (errs.length) throw new DomainError('VALIDATION_ERROR', errs.join('; '));
    await tx.query('SELECT 1 FROM companies WHERE id = $1 FOR UPDATE', [i.companyId]);
    const v = await one<{ v: number }>(tx, 'SELECT coalesce(max(version),0) + 1 AS v FROM ind_blend_recipes WHERE company_id = $1 AND name = $2', [i.companyId, i.name]);
    const r = await one<{ id: string }>(tx, 'INSERT INTO ind_blend_recipes(world_id, company_id, name, version, shares, created_at) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id', [i.worldId, i.companyId, i.name, v.v, JSON.stringify(i.shares), i.now]);
    return { id: r.id, version: v.v };
  });
}
export async function blendRecipes(q: Queryable, companyId: string) {
  return (await many<{ id: string; name: string; version: number; shares: unknown; created_at: Date }>(q, 'SELECT id, name, version, shares, created_at FROM ind_blend_recipes WHERE company_id = $1 ORDER BY name, version DESC', [companyId]))
    .map((r) => ({ id: r.id, name: r.name, version: r.version, shares: r.shares, createdAt: r.created_at.toISOString() }));
}
/** Genealogia di un lotto: genitori e figli (lot_lineage). */
export async function lotGenealogy(q: Queryable, companyId: string, lotId: string) {
  const own = await maybeOne<{ id: string }>(q, 'SELECT id FROM inventory_lots WHERE id = $1 AND company_id = $2', [lotId, companyId]);
  if (!own) throw new DomainError('NOT_FOUND', 'Lotto inesistente');
  const parents = await many<{ parent_lot_id: string; consumed_quantity: string }>(q, 'SELECT parent_lot_id, consumed_quantity::text FROM lot_lineage WHERE child_lot_id = $1 ORDER BY id', [lotId]);
  const children = await many<{ child_lot_id: string; consumed_quantity: string }>(q, 'SELECT child_lot_id, consumed_quantity::text FROM lot_lineage WHERE parent_lot_id = $1 ORDER BY id', [lotId]);
  return { lotId, parents: parents.map((p) => ({ lotId: p.parent_lot_id, liters: Number(p.consumed_quantity) })), children: children.map((c) => ({ lotId: c.child_lot_id, liters: Number(c.consumed_quantity) })) };
}

// ------------------------------------------------------------------------------------------------ OE-022 confezionamento
/**
 * Configurazione e preventivo di confezionamento sulla migliore linea attiva della sede (IM per olio, CF per olive):
 * capacità effettiva, BOM, costi di processo con la ripartizione tempo/massa (P0-03). L'autorizzazione definitiva resta
 * bloccata finché mancano le primitive M05 (posti pallet e riserva di spazio nel magazzino, tara dei formati).
 */
export async function packagingPreview(q: Queryable, worldId: string, companyId: string, i: { siteId: string; lotId?: string; formatId: string; netQty: number }, now: Date) {
  await ensureSite(q, worldId, companyId, i.siteId);
  const w = await loadWorldV3522(q, worldId);
  const f = packFormat(w.reg, i.formatId);
  if (!f) throw new DomainError('NOT_FOUND', 'Formato inesistente');
  const family = f.famiglia === 'olio' ? 'IM' : 'CF';
  const line = await maybeOne<{ level: number; condition: string; structural_used_h: string }>(q,
    `SELECT level, condition::text, structural_used_h::text FROM ind_assets WHERE site_id = $1 AND kind = 'machine' AND family = $2 AND status = 'active' ORDER BY level DESC LIMIT 1`, [i.siteId, family]);
  let lot: ReturnType<typeof lotDto> | null = null;
  if (i.lotId) {
    const rows = (await siteOilLots(q, companyId, i.siteId)).filter((l) => l.id === i.lotId);
    if (!rows.length) throw new DomainError('NOT_FOUND', 'Lotto inesistente in questa sede');
    lot = lotDto(w, rows[0]!, now);
  }
  const blockers: Array<{ reason: string; message: string }> = [];
  if (!line) blockers.push({ reason: 'NO_LINE', message: `Nessuna linea ${family} attiva nella sede: acquistala dal layout (OE-018)` });
  if (lot && lot.cls === 'lampante') blockers.push({ reason: 'CLASS', message: 'Olio lampante non confezionabile per il consumo' });
  if (lot && i.netQty > lot.freeL + 1e-9) blockers.push({ reason: 'NO_STOCK', message: `Quantità oltre il disponibile del lotto (${lot.freeL.toFixed(1)} L)` });
  if (w.reg.isPending('packaging.tare_kg_by_format')) blockers.push({ reason: 'PARAMETER_PENDING', message: 'Peso lordo e tara dei formati da validare (packaging.tare_kg_by_format)' });
  const wh = await warehouseState(q, w, i.siteId);
  const bom = palletBom(w.reg, f.id, i.netQty);
  const need = 'blocked' in bom ? null : warehouseNeed(wh, bom.finishedPlaces, 0);
  if (need && !need.fits) blockers.push({ reason: 'NO_WAREHOUSE_SPACE', message: `Spazio di magazzino insufficiente: servono ${need.netPlaces} posti pallet, liberi ${wh.free} (deficit ${need.deficit}); riduci il lotto o amplia il magazzino (OE-059)` });
  blockers.push({ reason: 'MODULE', message: 'Acquisto del packaging, ingresso in magazzino e spedizione arrivano con M05: produzione definitiva non autorizzabile' });
  const quote = line ? packagingQuote(w.reg, w.clock, { formatId: f.id, netQty: i.netQty, family, level: line.level, condition: Number(line.condition),
    usedFraction: Number(line.structural_used_h) / w.reg.param<number>(`industry.machines.${family}.life_work_h`) }) : null;
  if (quote && quote.blocked) blockers.unshift({ reason: 'FORMAT', message: quote.blocked });
  const qq = quote && !quote.blocked ? quote : null;
  return {
    format: f, family, line: line ? { level: line.level } : null, lot,
    quote: qq ? { units: qq.units.toNumber(), cartons: qq.cartons.toNumber(), pallets: qq.pallets.toNumber(), fullPallets: qq.fullPallets.toNumber(), partialUnits: qq.partialUnits.toNumber(),
      materials: { packEur: toMoneyString(qq.materials.packEur), cartonEur: toMoneyString(qq.materials.cartonEur), palletEur: toMoneyString(qq.materials.palletEur), totalEur: toMoneyString(qq.materials.totalEur) },
      process: { cLevelPerNet: qq.process.cLevelPerNet.toNumber(), perNet: qq.process.perNet.toNumber(), totalEur: toMoneyString(qq.process.totalEur), timeShare: w.reg.param<number>('industry.pack_process_time_share'), speed: qq.speed },
      ratePerRealH: qq.ratePerRealH.toNumber(), durationRealH: qq.durationRealH.toNumber(), emptyPackPerPallet: w.reg.param<Record<string, number>>('property.empty_pack_per_pallet')[f.id] ?? null } : null,
    warehouse: wh, need, authorize: { blocked: blockers },
    notes: ['Materiali al prezzo base senza sconti presunti; la riduzione per velocità vale solo per la quota temporale del processo.', 'Fusti e IBC non usano IM/CF: travaso diretto (OE-067).'],
  };
}

/** Lotto d'olio di prova nei test di integrazione: SOLO per test, marcato `fixture` negli attributi; mai usato dal gioco. */
export async function insertOilLotForTest(tx: Tx, i: { worldId: string; companyId: string; locationId: string; cultivar: string; liters: number; bookValueEur: string; analysis: OilAnalysis; cls?: OilClass; at: Date; harvestSeason?: number }) {
  const w = await loadWorldV3522(tx, i.worldId);
  const q = oilQuality(w.reg, i.analysis, i.cls === 'vergine' ? 'vergine' : undefined);
  const lot = await one<{ id: string }>(tx, `INSERT INTO inventory_lots(world_id, company_id, location_id, product_code, category_code, unit, quantity, book_value, quality_score, last_quality_at, decay_per_hour, produced_at, cultivar_code, harvest_season, attributes)
    VALUES ($1,$2,$3,'${OIL_PRODUCT}',$4,'l',$5,$6,$7,$8,0,$8,$9,$10,$11) RETURNING id`,
    [i.worldId, i.companyId, i.locationId, q.cls, String(i.liters), i.bookValueEur, q.q.toFixed(4), i.at, i.cultivar, i.harvestSeason ?? 1, JSON.stringify({ analysis: i.analysis, cls: i.cls ?? q.cls, mode: STORAGE_MODE, fixture: 'test' })]);
  await tx.query(`INSERT INTO stock_movements(world_id, company_id, event_id, lot_id, movement_type, quantity, value, quality_at, created_at) VALUES ($1,$2,$3,$4,'purchase',$5,$6,$7,$8)`,
    [i.worldId, i.companyId, `test-fixture:${lot.id}`, lot.id, String(i.liters), i.bookValueEur, q.q.toFixed(4), i.at]);
  await postEntry(tx, { companyId: i.companyId, eventId: `test-fixture:${lot.id}`, postingKey: 'fixture', effectiveAt: i.at, description: 'FIXTURE DI TEST: lotto d’olio acquistato (solo test)',
    lines: [{ accountCode: INVENTORY_ACCOUNT, debit: i.bookValueEur }, { accountCode: ACCOUNT.CASH, credit: i.bookValueEur }] });
  return lot.id;
}
