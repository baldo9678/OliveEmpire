import { DomainError } from '@olive/shared';
import { D, toMoneyString, type Decimal } from '@olive/simulation';
import {
  conditionCapacityFactor, disposalWriteOff, grossWeight, eventSpec, isEndOfLife, machineMaintenanceCost, machineSpec, palletBom, replacementQuote, residualWorkH,
  revisionQuote, seasonPosition, slotLimits, stopForecast, structuralCapacityFactor, tankAgeAnnate, tankLifeAnnate, warehouseNeed, warehouseSpace, type WarehouseSpace,
} from '@olive/simulation/v3522';
import { many, maybeOne, one, withTx, type Queryable, type Tx } from '../../db';
import { postEntry } from '../ledger';
import { writeOutbox } from '../outbox';
import { scheduleEvent } from '../scheduler';
import { lockOwnCash } from '../context';
import { loadWorldV3522, type WorldV3522 } from './context';
import { ACCUMULATED_DEPRECIATION_ACCOUNT, DEPRECIATION_ACCOUNT } from './agri-assets';
import { ASSET_COLS, blockedError, createTanks, footprint, siteUsableM2, depotPallets, insertAsset, payCapex, prevAsset, siteFor, tankEmpty, type AssetRow } from './industry';
import { bomHistoricalCost, isOilPack, warehouseOccupiedPlaces } from './warehouse';
import type pg from 'pg';

/**
 * M04-S07/S08 — Magazzino unico con prenotazione dei posti pallet (OE-069, OE-070), manutenzione automatica e fine
 * vita (OE-072), dismissione e sostituzione con diritto monouso (OE-073), saturazione della sede (OE-098).
 * Pesi lordi con le tare approvate (P0-18, 3.5.22.5); costi logistici pending (P0-09): nessun valore sostitutivo.
 */
const H_MS = 3_600_000;
const money = (v: Decimal) => toMoneyString(v);
const block = (code: string, reason: string) => ({ code, reason });

// ------------------------------------------------------------------------------------------------ fine vita
async function assetEvent(tx: Tx, a: { id: string; company_id: string }, kind: string, at: Date, detail: Record<string, unknown> = {}) {
  await tx.query(`INSERT INTO ind_asset_events(asset_id, company_id, at, kind, detail) VALUES ($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING`, [a.id, a.company_id, at, kind, JSON.stringify(detail)]);
}
/**
 * Arresto obbligatorio (Master §16): l'asset resta in sede (area, slot e stock conservati) ma non produce; nasce il diritto
 * di sostituzione univoco e monouso legato all'asset e alla sede. Idempotente.
 */
export async function markEndOfLife(tx: Tx, assetId: string, at: Date, reason: string): Promise<boolean> {
  const a = await maybeOne<AssetRow>(tx, `SELECT ${ASSET_COLS} FROM ind_assets WHERE id = $1 FOR UPDATE`, [assetId]);
  if (!a || a.status !== 'active') return false;
  await tx.query(`UPDATE ind_assets SET status = 'end_of_life', end_of_life_at = $2, version = version + 1 WHERE id = $1`, [a.id, at]);
  await tx.query(`INSERT INTO ind_replacement_rights(asset_id, company_id, site_id, kind, family, level, underground, created_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT DO NOTHING`,
    [a.id, a.company_id, a.site_id, a.kind, a.family, a.level, a.underground, at]);
  await assetEvent(tx, a, 'end_of_life', at, { reason, structuralUsedH: Number(a.structural_used_h), workH: Number(a.work_h) });
  await writeOutbox(tx, { worldId: a.world_id, companyId: a.company_id, type: 'IND_ASSET_END_OF_LIFE', aggregateType: 'ind_asset', aggregateId: a.id, payload: { kind: a.kind, family: a.family, level: a.level, reason }, actor: 'system' });
  return true;
}
/** Macchine: fine vita quando le ore strutturali consumate raggiungono `life_work_h` (mai oltre). */
export async function checkMachineEndOfLife(tx: Tx, w: WorldV3522, assetIds: string[], at: Date): Promise<void> {
  for (const a of await many<{ id: string; family: string; structural_used_h: string }>(tx, `SELECT id, family, structural_used_h::text FROM ind_assets WHERE id = ANY($1::uuid[]) AND kind = 'machine' AND status = 'active'`, [assetIds])) {
    if (isEndOfLife(w.reg, a.family, a.structural_used_h)) await markEndOfLife(tx, a.id, at, 'Vita strutturale esaurita');
  }
}
/** Serbatoi: fine vita alla chiusura dell'annata che completa `life_annate`; lo stock resta finché non viene travasato o scartato. */
export async function checkTanksEndOfLife(tx: Tx, worldId: string, seasonNo: number, at: Date): Promise<number> {
  const w = await loadWorldV3522(tx, worldId); let n = 0;
  for (const a of await many<{ id: string; kind: 'silo_block' | 'inox'; acquired_season_no: number }>(tx, `SELECT id, kind, acquired_season_no FROM ind_assets WHERE world_id = $1 AND kind <> 'machine' AND status = 'active' ORDER BY id`, [worldId])) {
    if (tankAgeAnnate(a.acquired_season_no, seasonNo) >= tankLifeAnnate(w.reg, a.kind) && await markEndOfLife(tx, a.id, at, `Vita di ${tankLifeAnnate(w.reg, a.kind)} annate esaurita`)) n++;
  }
  return n;
}
export async function logMaintenance(tx: Tx, a: { id: string; company_id: string }, at: Date, detail: Record<string, unknown>) { await assetEvent(tx, a, 'maintenance', at, detail); }

// ------------------------------------------------------------------------------------------------ dismissione
async function disposeLocked(tx: Tx, w: WorldV3522, a: AssetRow, at: Date): Promise<{ writeOffEur: string }> {
  if (a.status !== 'end_of_life') throw blockedError('NOT_END_OF_LIFE', 'Dismissione solo per asset a fine vita: prima resta la manutenzione, l’upgrade o la revisione');
  if (a.kind === 'machine') {
    if (await maybeOne(tx, `SELECT 1 FROM ind_jobs WHERE status IN ('queued','running') AND ((detail->'machines') ? $1 OR EXISTS (SELECT 1 FROM jsonb_array_elements(detail->'secondary'->'steps') st WHERE st->'machineIds' ? $1))`, [a.id])) throw blockedError('BUSY', 'Macchina impegnata in un lavoro in corso o in coda');
  } else {
    if (!(await tankEmpty(tx, a.id))) throw blockedError('NOT_EMPTY', 'Serbatoio con merce: travaso sicuro (OE-067) o scarto autorizzato prima della dismissione; nessuna cancellazione silenziosa dello stock');
    if (await maybeOne(tx, `SELECT 1 FROM ind_space_reservations r JOIN storage_locations s ON s.id = r.location_id WHERE s.asset_ref = $1 AND r.state = 'active'`, [a.id])) throw blockedError('RESERVED', 'Serbatoio con capienza prenotata da un lavoro');
  }
  const scrap = replacementQuote(w.reg, { kind: a.kind, family: a.family, level: a.level, underground: a.underground, technicalEur: a.technical_eur }).scrapEur;
  if (scrap.gt(0)) throw blockedError('PARAMETER', 'Valore di rottamazione non nullo: contabilizzazione non prevista nel prototipo');
  const writeOff = disposalWriteOff(a.capex_eur, a.depreciated_eur, scrap);
  if (writeOff.gt(0)) {
    await postEntry(tx, { companyId: a.company_id, eventId: `ind-dispose:${a.id}`, postingKey: 'write_off', effectiveAt: at, description: `Dismissione a fine vita ${a.family ?? a.kind} L${a.level}: valore residuo a costo`,
      lines: [{ accountCode: DEPRECIATION_ACCOUNT, debit: money(writeOff) }, { accountCode: ACCUMULATED_DEPRECIATION_ACCOUNT, credit: money(writeOff) }] });
  }
  await tx.query(`UPDATE ind_assets SET status = 'retired', retired_at = $2, retire_reason = 'end_of_life', depreciated_eur = depreciated_eur + $3, version = version + 1 WHERE id = $1`, [a.id, at, money(writeOff)]);
  await assetEvent(tx, a, 'disposed', at, { writeOffEur: money(writeOff), scrapEur: money(scrap) });
  return { writeOffEur: money(writeOff) };
}
/** Dismissione a fine vita (OE-072 `industry.dispose_asset`): fuori servizio, nessun valore salvo rottamazione esplicita (0). */
export async function disposeAsset(pool: pg.Pool, i: { worldId: string; companyId: string; assetId: string; now: Date }) {
  return withTx(pool, async (tx) => {
    const a = await maybeOne<AssetRow>(tx, `SELECT ${ASSET_COLS} FROM ind_assets WHERE id = $1 AND company_id = $2 AND world_id = $3 FOR UPDATE`, [i.assetId, i.companyId, i.worldId]);
    if (!a) throw new DomainError('NOT_FOUND', 'Asset inesistente');
    if (a.status === 'retired') return { disposed: false, assetId: a.id };
    const w = await loadWorldV3522(tx, i.worldId);
    await lockOwnCash(tx, i.companyId);
    const r = await disposeLocked(tx, w, a, i.now);
    return { disposed: true, assetId: a.id, ...r };
  });
}

// ------------------------------------------------------------------------------------------------ sostituzione (OE-073)
interface Right { asset_id: string; company_id: string; site_id: string; kind: 'machine' | 'silo_block' | 'inox'; family: string | null; level: number; underground: boolean; used_at: Date | null; new_asset_id: string | null }
async function replacementPlan(q: Queryable, w: WorldV3522, companyId: string, assetId: string, lock: boolean) {
  const r = await maybeOne<Right>(q, `SELECT asset_id, company_id, site_id, kind, family, level, underground, used_at, new_asset_id FROM ind_replacement_rights WHERE asset_id = $1 AND company_id = $2 ${lock ? 'FOR UPDATE' : ''}`, [assetId, companyId]);
  const a = await maybeOne<AssetRow>(q, `SELECT ${ASSET_COLS} FROM ind_assets WHERE id = $1 AND company_id = $2 ${lock ? 'FOR UPDATE' : ''}`, [assetId, companyId]);
  if (!a) throw new DomainError('NOT_FOUND', 'Asset inesistente');
  const blocked: Array<{ code: string; reason: string }> = [];
  if (!r) blocked.push(block('NO_RIGHT', 'Nessun diritto di sostituzione: nasce solo a fine vita (gli asset ceduti all’asta non lo generano)'));
  else if (r.used_at) blocked.push(block('RIGHT_USED', 'Diritto di sostituzione già usato (monouso)'));
  const quote = replacementQuote(w.reg, { kind: a.kind, family: a.family, level: a.level, underground: a.underground, technicalEur: a.technical_eur });
  if (w.reg.isPending('industry.wear.replacement_install_h')) blocked.push(block('PARAMETER_PENDING', 'Durata dell’installazione sostitutiva non calibrata'));
  const s = await siteFor(q, w.id, companyId, a.site_id, lock);
  if (s.status !== 'active') blocked.push(block('SITE', 'Sede non attiva'));
  if (a.status === 'end_of_life') {
    if (a.kind !== 'machine' && !(await tankEmpty(q, a.id))) blocked.push(block('NOT_EMPTY', 'Serbatoio con merce: travaso sicuro prima della sostituzione'));
    if (a.kind === 'machine' && await maybeOne(q, `SELECT 1 FROM ind_jobs WHERE status IN ('queued','running') AND ((detail->'machines') ? $1 OR EXISTS (SELECT 1 FROM jsonb_array_elements(detail->'secondary'->'steps') st WHERE st->'machineIds' ? $1))`, [a.id])) blocked.push(block('BUSY', 'Macchina impegnata in un lavoro in corso o in coda'));
  }
  // Area e slot: il vecchio asset libera esattamente ciò che il nuovo occupa; se era già dismesso, servono area e slot liberi.
  const fp = await footprint(q, s.id);
  const freed = a.status === 'retired' ? D(0) : D(a.area_m2);
  const free = siteUsableM2(w, s).minus(fp.surfaceM2).plus(freed);
  if (quote.areaM2.gt(free)) blocked.push(block('NO_SPACE', `Area libera insufficiente (${free.toFixed(1)} m², servono ${quote.areaM2.toFixed(1)})`));
  if (a.kind === 'machine') {
    const n = Number((await one<{ n: string }>(q, `SELECT count(*)::text AS n FROM ind_assets WHERE site_id = $1 AND kind = 'machine' AND family = $2 AND status <> 'retired' AND id <> $3`, [s.id, a.family, a.id])).n);
    const lim = slotLimits(w.reg, s.production_level);
    if (n >= lim.perFamily) blocked.push(block('SLOT_FULL', `Slot ${a.family} occupati (${n}/${lim.perFamily})`));
    if (a.level > lim.maxMachineLevel) blocked.push(block('BUILDING_CAP', `Produzione livello ${s.production_level}: macchine fino al livello ${lim.maxMachineLevel}`));
  }
  if (a.underground && D(a.underground_m2).gt(0) && a.status === 'retired') {
    if (D(quote.undergroundM2).plus(fp.undergroundM2).gt(s.underground_prepared_m2)) blocked.push(block('NO_SPACE', 'Superficie interrata predisposta insufficiente'));
  }
  const avail = lock ? await lockOwnCash(q as Tx, companyId) : D((await one<{ a: string }>(q, `SELECT (a.balance - coalesce((SELECT sum(amount) FROM cash_reservations r WHERE r.company_id = a.company_id AND r.state = 'active'),0))::text AS a FROM accounts a WHERE a.company_id = $1 AND a.code = '1000'`, [companyId])).a);
  if (avail.lt(quote.costEur)) blocked.push(block('INSUFFICIENT_FUNDS', `Liquidità propria insufficiente (${money(avail)} €, servono ${money(quote.costEur)} €)`));
  return { right: r, asset: a, site: s, quote, blocked };
}
export async function replacementPreview(q: Queryable, worldId: string, companyId: string, assetId: string, now: Date) {
  const w = await loadWorldV3522(q, worldId);
  const p = await replacementPlan(q, w, companyId, assetId, false);
  return {
    asset: { id: p.asset.id, kind: p.asset.kind, family: p.asset.family, level: p.asset.level, status: p.asset.status, structuralUsedH: Number(p.asset.structural_used_h), areaM2: Number(p.asset.area_m2), bookValueEur: money(D(p.asset.capex_eur).minus(p.asset.depreciated_eur)) },
    right: p.right ? { createdAt: (p.right as unknown as { created_at?: Date }).created_at ?? null, used: !!p.right.used_at } : null,
    quote: { costEur: money(p.quote.costEur), areaM2: p.quote.areaM2.toNumber(), installH: p.quote.installH, readyAt: new Date(now.getTime() + p.quote.installH * H_MS).toISOString(), scrapEur: money(p.quote.scrapEur), nominal: p.quote.nominal,
      writeOffEur: p.asset.status === 'retired' ? '0.00' : money(disposalWriteOff(p.asset.capex_eur, p.asset.depreciated_eur, p.quote.scrapEur)) },
    blocked: p.blocked,
    rules: ['Stesso modello, famiglia, livello, capacità e slot; prezzo nuovo equivalente senza premio storico di espansione; nessun XP.', 'Il diritto è monouso, legato all’asset dismesso e alla sede; non si converte in denaro.',
      `Installazione ${p.quote.installH} h reali senza ulteriore compressione: durante la sostituzione l’asset non produce.`, 'Capacità superiore o unità aggiuntive restano acquisti o upgrade con le differenze previste.'],
  };
}
/** Conferma (idempotente, atomica): dismissione se ancora in sede, nuovo asset in installazione, diritto consumato, CAPEX pagato. */
export async function replaceAsset(pool: pg.Pool, i: { worldId: string; companyId: string; userId: string; assetId: string; idempotencyKey: string; now: Date; expectedTotalEur?: string }) {
  return withTx(pool, async (tx) => {
    const w = await loadWorldV3522(tx, i.worldId);
    const p0 = await maybeOne<{ id: string; kind: string; family: string | null; level: number; site_id: string }>(tx, `SELECT id, kind, family, level, site_id FROM ind_assets WHERE id = $1 AND company_id = $2`, [i.assetId, i.companyId]);
    if (!p0) throw new DomainError('NOT_FOUND', 'Asset inesistente');
    const prev = await prevAsset(tx, i.companyId, i.idempotencyKey, { siteId: p0.site_id, kind: p0.kind, family: p0.family, level: p0.level });
    if (prev) return { created: false, assetId: prev.id };
    await siteFor(tx, i.worldId, i.companyId, p0.site_id, true);
    await lockOwnCash(tx, i.companyId);
    const p = await replacementPlan(tx, w, i.companyId, i.assetId, true);
    if (p.blocked.length) throw blockedError(p.blocked[0]!.code, p.blocked.map((b) => b.reason).join('; '));
    if (i.expectedTotalEur && i.expectedTotalEur !== money(p.quote.costEur)) throw new DomainError('QUOTE_EXPIRED', 'Prezzo cambiato: ricalcolato, conferma di nuovo');
    const old = p.asset;
    const disposal = old.status === 'end_of_life' ? await disposeLocked(tx, w, old, i.now) : { writeOffEur: '0.00' };
    const readyAt = new Date(i.now.getTime() + p.quote.installH * H_MS);
    const a = await insertAsset(tx, w, { companyId: i.companyId, siteId: old.site_id, kind: old.kind, family: old.family, level: old.level, underground: old.underground, areaM2: p.quote.areaM2, undergroundM2: p.quote.undergroundM2,
      status: 'installing', readyAt, capacityCounted: D(0), technical: p.quote.costEur, capex: p.quote.costEur, premium: D(1), now: i.now, idempotencyKey: i.idempotencyKey });
    await tx.query('UPDATE ind_assets SET replaces_asset_id = $2 WHERE id = $1', [a.id, old.id]);
    await payCapex(tx, i.companyId, `ind-asset:${a.id}`, i.now, p.quote.costEur, `Sostituzione a fine vita ${old.family ?? old.kind} L${old.level} (diritto monouso, senza premio storico)`);
    if (old.kind !== 'machine') await createTanks(tx, w, i.companyId, a.id, old.kind, old.level, old.underground, p.site.district_id);
    await tx.query(`UPDATE ind_replacement_rights SET used_at = $2, new_asset_id = $3 WHERE asset_id = $1 AND used_at IS NULL`, [old.id, i.now, a.id]);
    await assetEvent(tx, old, 'replaced_by', i.now, { newAssetId: a.id, costEur: money(p.quote.costEur) });
    await assetEvent(tx, { id: a.id, company_id: i.companyId }, 'replaces', i.now, { oldAssetId: old.id });
    await scheduleEvent(tx, { worldId: i.worldId, companyId: i.companyId, type: 'IND_ASSET_READY', ...eventSpec('IND_ASSET_READY'), executeAt: readyAt, payload: { assetId: a.id }, idempotencyKey: `ind-asset-ready:${a.id}` });
    await writeOutbox(tx, { worldId: i.worldId, companyId: i.companyId, type: 'IND_ASSET_REPLACED', aggregateType: 'ind_asset', aggregateId: a.id, payload: { oldAssetId: old.id, costEur: money(p.quote.costEur) }, actor: `user:${i.userId}` });
    return { created: true, assetId: a.id, oldAssetId: old.id, totalEur: money(p.quote.costEur), writeOffEur: disposal.writeOffEur, readyAt: readyAt.toISOString() };
  });
}

// ------------------------------------------------------------------------------------------------ OE-072 condizione e vita
export async function assetCondition(q: Queryable, worldId: string, companyId: string, siteId: string, assetId: string, now: Date) {
  const w = await loadWorldV3522(q, worldId); await siteFor(q, worldId, companyId, siteId);
  const a = await maybeOne<AssetRow & { end_of_life_at: Date | null; retired_at: Date | null; replaces_asset_id: string | null }>(q,
    `SELECT ${ASSET_COLS}, end_of_life_at, retired_at, replaces_asset_id FROM ind_assets WHERE id = $1 AND company_id = $2 AND site_id = $3`, [assetId, companyId, siteId]);
  if (!a) throw new DomainError('NOT_FOUND', 'Asset inesistente in questa sede');
  const season = seasonPosition(w.clock, w.epoch, now).season;
  const charges = await many<{ season_no: number; depreciation_eur: string; maintenance_eur: string }>(q, `SELECT season_no, depreciation_eur::text, maintenance_eur::text FROM ind_season_charges WHERE asset_id = $1 ORDER BY season_no`, [a.id]);
  const events = await many<{ at: Date; kind: string; detail: Record<string, unknown> }>(q, `SELECT at, kind, detail FROM ind_asset_events WHERE asset_id = $1 ORDER BY at, id`, [a.id]);
  const upgrades = await many<{ from_level: number; to_level: number; status: string; started_at: Date | null; ready_at: Date | null }>(q, `SELECT from_level, to_level, status, started_at, ready_at FROM ind_upgrades WHERE asset_id = $1 ORDER BY started_at`, [a.id]);
  const revision = await maybeOne<{ revised_at: Date; cost_eur: string; used_before_h: string; used_after_h: string }>(q, 'SELECT revised_at, cost_eur::text, used_before_h::text, used_after_h::text FROM ind_asset_revisions WHERE asset_id = $1', [a.id]);
  const right = await maybeOne<{ created_at: Date; used_at: Date | null; new_asset_id: string | null }>(q, 'SELECT created_at, used_at, new_asset_id FROM ind_replacement_rights WHERE asset_id = $1', [a.id]);
  const timeline = [
    { at: a.acquired_at.toISOString(), description: a.replaces_asset_id ? 'Installazione sostitutiva (diritto monouso)' : 'Acquisto e installazione' },
    ...upgrades.filter((u) => u.started_at).map((u) => ({ at: u.started_at!.toISOString(), description: `Upgrade L${u.from_level} → L${u.to_level} (${u.status === 'completed' ? 'completato' : u.status})` })),
    ...(revision ? [{ at: revision.revised_at.toISOString(), description: `Revisione strutturale: ${Number(revision.used_before_h).toFixed(0)} → ${Number(revision.used_after_h).toFixed(0)} h consumate` }] : []),
    ...charges.filter((c) => Number(c.maintenance_eur) > 0).map((c) => ({ at: '', season: c.season_no, description: `Annata ${c.season_no}: manutenzione automatica ${c.maintenance_eur} €` })),
    ...events.filter((e) => e.kind !== 'maintenance').map((e) => ({ at: e.at.toISOString(), description: e.kind === 'end_of_life' ? `Fine vita: ${String(e.detail.reason ?? '')}` : e.kind === 'disposed' ? `Dismissione: valore residuo a costo ${String(e.detail.writeOffEur)} €` : e.kind === 'replaced_by' ? 'Sostituito da un nuovo asset' : 'Sostituisce un asset dismesso' })),
  ].filter((x) => x.at).sort((x, y) => x.at.localeCompare(y.at));
  const base = { id: a.id, siteId, kind: a.kind, family: a.family, level: a.level, underground: a.underground, status: a.status, condition: Number(a.condition), areaM2: Number(a.area_m2),
    capexEur: a.capex_eur, depreciatedEur: a.depreciated_eur, bookValueEur: money(D(a.capex_eur).minus(a.depreciated_eur)), acquiredAt: a.acquired_at.toISOString(), endOfLifeAt: a.end_of_life_at?.toISOString() ?? null,
    retiredAt: a.retired_at?.toISOString() ?? null, replacesAssetId: a.replaces_asset_id, revisions: a.revisions,
    maintenance: { mode: 'automatica a chiusura d’annata', history: charges.map((c) => ({ seasonNo: c.season_no, depreciationEur: c.depreciation_eur, maintenanceEur: c.maintenance_eur })) },
    right: right ? { createdAt: right.created_at.toISOString(), used: !!right.used_at, newAssetId: right.new_asset_id } : null, timeline };
  if (a.kind === 'machine') {
    const s = machineSpec(w.reg, a.family!); const usedF = Number(a.structural_used_h) / s.life_work_h;
    const f = stopForecast(w.reg, w.clock, { family: a.family!, level: a.level, usedH: a.structural_used_h });
    const lost = D(100).minus(a.condition);
    const rev = revisionQuote(w.reg, { family: a.family!, level: a.level, usedH: a.structural_used_h, revisions: a.revisions });
    return { ...base, life: { unit: 'ore operative', lifeH: s.life_work_h, usedH: Number(a.structural_used_h), residualH: residualWorkH(w.reg, a.family!, a.structural_used_h).toNumber(), workH: Number(a.work_h),
        usedFraction: usedF, continuousRealH: f.continuousRealH.toNumber(), normalAnnate: f.normalAnnate.toNumber() },
      factors: { condition: conditionCapacityFactor(w.reg, Number(a.condition)).toNumber(), structural: structuralCapacityFactor(w.reg, usedF).toNumber() },
      nextMaintenance: { pointsToRestore: lost.toNumber(), estimatedEur: lost.gt(0) ? money(machineMaintenanceCost(w.reg, a.family!, a.technical_eur, lost)) : '0.00', at: 'chiusura dell’annata', note: 'Ripristina la condizione, non le ore strutturali.' },
      revision: { costEur: money(rev.costEur), blocked: rev.blocked },
      notes: ['Condizione operativa (ripristinabile) e vita strutturale (consumata dal lavoro effettivo) sono separate; nessun reset delle ore con la manutenzione.', 'Utilizzo normale al 50% delle ore operative teoriche: calibrazione provvisoria (DEC-037).'] };
  }
  const life = tankLifeAnnate(w.reg, a.kind); const age = tankAgeAnnate(a.acquired_season_no, season);
  return { ...base, life: { unit: 'annate', lifeAnnate: life, ageAnnate: age, residualAnnate: Math.max(0, life - age) },
    nextMaintenance: { at: 'chiusura dell’annata', note: 'Manutenzione automatica a quota fissa del costo tecnico (DEC-036 provvisoria).' }, revision: { costEur: null, blocked: 'Revisione strutturale prevista solo per le macchine' },
    notes: ['A fine vita il serbatoio resta in sede con lo stock: travaso sicuro prima della dismissione.'] };
}

// ------------------------------------------------------------------------------------------------ magazzino (OE-069, OE-070)
export async function warehouseState(q: Queryable, w: WorldV3522, siteId: string): Promise<WarehouseSpace & { level: number; occupiedNote: string }> {
  const s = await one<{ warehouse_level: number; site_kind: string }>(q, 'SELECT warehouse_level, site_kind FROM ind_sites WHERE id = $1', [siteId]);
  const reserved = Number((await one<{ r: string }>(q, `SELECT coalesce(sum(places),0)::text AS r FROM ind_warehouse_reservations WHERE site_id = $1 AND state = 'active'`, [siteId])).r);
  const occupied = await warehouseOccupiedPlaces(q, w, siteId);
  const normal = warehouseSpace(w.reg, s.warehouse_level, occupied, reserved);
  const capacity = s.site_kind === "oil_depot" ? depotPallets(w) : normal.capacity;
  return { capacity, occupied, reserved, free: Math.max(0, capacity - occupied - reserved), level: s.warehouse_level, occupiedNote: 'Occupazione fisica effettiva: bottiglie e latte vuote e piene insieme per formato, altri finiti per lotto, fusti e IBC all’esterno implicito.' };
}
/**
 * Prenotazione atomica dei posti pallet prima dell'avvio (Master §7): lock della sede, verifica dei posti liberi, nessuna
 * capacità negativa. Primitiva per il confezionamento e la ricezione packaging di M05.
 */
export async function reserveWarehousePlaces(tx: Tx, i: { worldId: string; companyId: string; siteId: string; refType: string; refId: string; places: number; at: Date }) {
  if (!Number.isInteger(i.places) || i.places <= 0) throw new DomainError('VALIDATION_ERROR', 'Posti da prenotare non validi');
  await tx.query('SELECT id FROM ind_sites WHERE id = $1 AND company_id = $2 FOR UPDATE', [i.siteId, i.companyId]);
  const prev = await maybeOne<{ id: string; places: number }>(tx, `SELECT id, places FROM ind_warehouse_reservations WHERE site_id = $1 AND ref_type = $2 AND ref_id = $3`, [i.siteId, i.refType, i.refId]);
  if (prev) return { reservationId: prev.id, places: prev.places, created: false };
  const w = await loadWorldV3522(tx, i.worldId);
  const sp = await warehouseState(tx, w, i.siteId);
  const need = warehouseNeed(sp, i.places, 0);
  if (!need.fits) throw new DomainError('ACTION_BLOCKED', `Spazio di magazzino insufficiente: servono ${i.places} posti, liberi ${sp.free} (deficit ${need.deficit})`, { reason: 'NO_WAREHOUSE_SPACE', ...sp, deficit: need.deficit });
  const r = await one<{ id: string }>(tx, `INSERT INTO ind_warehouse_reservations(world_id, company_id, site_id, ref_type, ref_id, places, created_at) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
    [i.worldId, i.companyId, i.siteId, i.refType, i.refId, i.places, i.at]);
  return { reservationId: r.id, places: i.places, created: true };
}
export async function closeWarehouseReservation(tx: Tx, i: { siteId: string; refType: string; refId: string; state: 'consumed' | 'released'; at: Date }): Promise<boolean> {
  const r = await tx.query(`UPDATE ind_warehouse_reservations SET state = $4, closed_at = $5 WHERE site_id = $1 AND ref_type = $2 AND ref_id = $3 AND state = 'active'`, [i.siteId, i.refType, i.refId, i.state, i.at]);
  return (r.rowCount ?? 0) > 0;
}
/** OE-069: distinta reale del pallet e fabbisogno di posti; costo storico assente finché il packaging non è acquistato (M05). */
export async function palletBomView(q: Queryable, worldId: string, companyId: string, i: { siteId: string; formatId: string; netQty: number }) {
  const w = await loadWorldV3522(q, worldId); await siteFor(q, worldId, companyId, i.siteId);
  const b = palletBom(w.reg, i.formatId, i.netQty);
  const sp = await warehouseState(q, w, i.siteId);
  if ('blocked' in b) return { formatId: i.formatId, bom: null, blocked: b.blocked, warehouse: sp, need: null, historicalCost: null };
  const historicalCost = await bomHistoricalCost(q, i.siteId, { [b.formatId]: b.units.toNumber() });
  const places = isOilPack(b.formatId) ? b.emptyPackPlaces.pack : b.finishedPlaces;
  const need = warehouseNeed(sp, places, isOilPack(b.formatId) && historicalCost.complete ? places : 0);
  return {
    formatId: b.formatId, blocked: null,
    bom: { netQty: i.netQty, netPerUnit: b.netPerUnit, units: b.units.toNumber(), cartons: b.cartons.toNumber(), pallets: b.pallets.toNumber(), fullPallets: b.fullPallets.toNumber(), partialUnits: b.partialUnits.toNumber(),
      materials: { packEur: money(b.materials.packEur), cartonEur: money(b.materials.cartonEur), palletEur: money(b.materials.palletEur), totalEur: money(b.materials.totalEur), perNetEur: b.materials.perNetEur.toFixed(4) },
      finishedPlaces: b.finishedPlaces, emptyPackPlaces: b.emptyPackPlaces },
    warehouse: sp, need,
    historicalCost,
    weight: (() => { const g = grossWeight(w.reg, b.formatId, { units: b.units, cartons: b.cartons, pallets: b.pallets }); return { contentKg: g.contentKg.toNumber(), tareKg: g.tareKg.toNumber(), grossKg: g.grossKg.toNumber() }; })(),
    notes: ['Prezzo base del registro come riferimento; costo storico FIFO dalle scorte di packaging della sede (nessuno scarico in anteprima).', 'Contenuto, lavorazione e trasporto sono separati dai materiali; chiusura ed etichetta incluse nel costo confezione.',
      'Peso lordo con le tare approvate (P0-18); liquido di governo e limiti di carico non definiti dal registro.'],
  };
}

// ------------------------------------------------------------------------------------------------ OE-070 / OE-098 saturazione
export async function siteSaturation(q: Queryable, worldId: string, companyId: string, siteId: string) {
  const w = await loadWorldV3522(q, worldId); const s = await siteFor(q, worldId, companyId, siteId);
  const fp = await footprint(q, s.id); const usable = siteUsableM2(w, s);
  const silos = await one<{ c: string; u: string; r: string }>(q, `SELECT coalesce(sum(st.capacity),0)::text AS c,
      coalesce(sum((SELECT sum(quantity) FROM inventory_lots l WHERE l.location_id = st.id AND l.status = 'available')),0)::text AS u,
      coalesce(sum((SELECT sum(quantity) FROM ind_space_reservations r WHERE r.location_id = st.id AND r.state = 'active')),0)::text AS r
    FROM storage_locations st JOIN ind_assets a ON a.id = st.asset_ref WHERE a.site_id = $1 AND st.type = 'mensa_silo' AND a.status IN ('active','end_of_life')`, [s.id]);
  const inox = await one<{ c: string; u: string; r: string }>(q, `SELECT coalesce(sum(st.capacity),0)::text AS c,
      coalesce(sum((SELECT sum(quantity) FROM inventory_lots l WHERE l.location_id = st.id AND l.status = 'available')),0)::text AS u,
      coalesce(sum((SELECT sum(quantity) FROM ind_space_reservations r WHERE r.location_id = st.id AND r.state = 'active')),0)::text AS r
    FROM storage_locations st JOIN ind_assets a ON a.id = st.asset_ref WHERE a.site_id = $1 AND st.type = 'inox_tank' AND a.status IN ('active','end_of_life')`, [s.id]);
  const machines = await many<{ id: string; family: string; level: number; status: string; structural_used_h: string; condition: string }>(q,
    `SELECT id, family, level, status, structural_used_h::text, condition::text FROM ind_assets WHERE site_id = $1 AND kind = 'machine' AND status <> 'retired' ORDER BY family, level DESC, acquired_at`, [s.id]);
  const blocked = await many<{ id: string; family: string; quantity: string; blocked_reason: string }>(q, `SELECT id, family, quantity::text, blocked_reason FROM ind_jobs WHERE site_id = $1 AND status = 'queued' AND blocked_reason IS NOT NULL ORDER BY seq`, [s.id]);
  const backlog = await many<{ family: string; kg: string; n: string }>(q, `SELECT family, coalesce(sum(quantity),0)::text AS kg, count(*)::text AS n FROM ind_jobs WHERE site_id = $1 AND kind IN ('cr','fr') AND status IN ('queued','running') GROUP BY family`, [s.id]);
  const sp = await warehouseState(q, w, s.id);
  const meter = (c: string, u: string, r: string) => ({ capacity: Number(c), occupied: Number(u), reserved: Number(r), free: Math.max(0, Number(c) - Number(u) - Number(r)) });
  return {
    siteId: s.id, districtId: s.district_id,
    production: { capacity: usable.toNumber(), occupied: fp.surfaceM2.toNumber(), reserved: 0, free: Math.max(0, usable.minus(fp.surfaceM2).toNumber()), unit: 'm²' },
    silos: { ...meter(silos.c, silos.u, silos.r), unit: 'kg' }, inox: { ...meter(inox.c, inox.u, inox.r), unit: 'L' }, warehouse: { ...sp, unit: 'posti pallet' },
    machines: machines.map((m) => ({ id: m.id, family: m.family, level: m.level, status: m.status, condition: Number(m.condition), residualH: residualWorkH(w.reg, m.family, m.structural_used_h).toNumber(), lifeH: machineSpec(w.reg, m.family).life_work_h })),
    backlog: backlog.map((b) => ({ family: b.family, kg: Number(b.kg), jobs: Number(b.n) })),
    blockedJobs: blocked.map((b) => ({ id: b.id, family: b.family, kg: Number(b.quantity), reason: b.blocked_reason })),
    notes: ['Nessun deposito fresco implicito: le olive entrano solo con capienza d’uscita prenotata.', 'Manutenzione ordinaria automatica: nessun intervento manuale obbligatorio.'],
  };
}
