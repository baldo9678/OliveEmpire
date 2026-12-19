import { plotDisease } from './agri-care';
import { createHash } from 'node:crypto';
import { DomainError } from '@olive/shared';
import { D, toMoneyString, type Decimal } from '@olive/simulation';
import {
  ACCOUNT, ATTACHMENT_OF, METHOD_INDEX, plotAge, carrierLitres, classifyHarvest, cropModel, ctEquivalentAttachment, ctTariffEurHa,
  cultivarHarvestWindows, cultivarOperationWindows, edfPlanWithExclusions, electricTeam, eventSpec, harvestCompatible, isTractor,
  machineHarvestPlan, manualTeam, mechanicalPruningOwn, nutrientCoverage, passDependents, passWorkHours, plantsPerHa, potentialKg,
  harvestMaturity, pruningFactor, pruningType, recommendedKgPerPlant, seasonBounds, seasonPosition, selectivePruningOwn, speedFactor, teamHarvestPlan, timingFactor,
  tractorCompatible, workHPerRealH, agriMachines, type AgriMachine, type HarvestMethod, type OpKind, type PruningIntensity, type Tech, type Tier,
} from '@olive/simulation/v3522';
import type { BalanceRegistry } from '@olive/balance/v3522';
import { many, maybeOne, one, withTx, type Queryable, type Tx } from '../../db';
import { premiumActive } from './premium';
import { postEntry } from '../ledger';
import { writeOutbox } from '../outbox';
import { scheduleEvent } from '../scheduler';
import { lockOwnCash } from '../context';
import { loadWorldV3522, type WorldV3522 } from './context';
import { assertPlotsNotAtAuction } from './auctions';
import { bookResources, consumeCashReservation, consumeReservedLot, releaseLotReservation, releaseResources, reserveCashV3522, reserveLot } from './reservations';
import { DIRECT_COST_ACCOUNT, INVENTORY_ACCOUNT, ensureLocation, ownedMachineRows } from './agri-assets';
import { assertAgronomyComplete, ensureSeasonRow } from './agri-season';
import type pg from 'pg';

/**
 * M03-S03/S04/S05 — Autorizzazioni cumulative del motore 3.5.22 (Master §5): un'autorizzazione, passaggi distinti per
 * prodotto e appezzamento, pianificati con EDF (P0-26, regole recuperate da agri_jobs.py) su primitive M01:
 * prenotazioni di risorse nel tempo (lock di appezzamento, trattore, attrezzo, squadra), riserve di materiali e cassa,
 * eventi persistenti con clock logico (prosecuzione offline), idempotenza per chiave.
 * Fallimento di un passaggio: bloccati solo i passaggi dipendenti (stesso appezzamento e prodotto), gli indipendenti
 * proseguono (proposta DEC-029). Nessun nuovo intervento fuori autorizzazione.
 */
export const OP_CASH_SOURCE = 'agri_operation';
export const PASS_SOURCE = 'agri_pass';
const H_MS = 3_600_000;

interface PlotRow { id: string; company_id: string; district_id: string; cultivar: string; tech: Tech; ha: string; purchase_age: number; acquired_season_no: number }
async function lockPlots(tx: Tx, worldId: string, companyId: string, districtId: string, ids: string[]): Promise<PlotRow[]> {
  if (!ids.length) throw new DomainError('VALIDATION_ERROR', 'Seleziona almeno un appezzamento');
  const rows = await many<PlotRow>(tx, `SELECT id, company_id, district_id, cultivar, tech, ha::text, purchase_age, acquired_season_no FROM agri_plots
     WHERE world_id = $1 AND company_id = $2 AND id = ANY($3::uuid[]) ORDER BY id FOR UPDATE`, [worldId, companyId, ids]);
  if (rows.length !== new Set(ids).size) throw new DomainError('NOT_FOUND', 'Appezzamento inesistente o non di proprietà dell’azienda');
  if (rows.some((r) => r.district_id !== districtId)) throw new DomainError('DISTRICT_MISMATCH', 'Selezione cumulativa ammessa solo nello stesso distretto');
  await assertPlotsNotAtAuction(tx, rows.map((r) => r.id));
  return rows;
}
const plants = (reg: BalanceRegistry, p: PlotRow) => Math.round(Number(p.ha) * plantsPerHa(reg, p.tech));

interface Ctx { w: WorldV3522; season: number; startsAt: Date; endsAt: Date; nowH: number; abs: (h: number) => Date; rel: (d: Date) => number }
function ctx(w: WorldV3522, now: Date): Ctx {
  const sp = seasonPosition(w.clock, w.epoch, now);
  return { w, season: sp.season, startsAt: sp.startsAt, endsAt: sp.endsAt, nowH: sp.elapsedH.toNumber(),
    abs: (h) => new Date(sp.startsAt.getTime() + Math.round(h * H_MS)), rel: (d) => (d.getTime() - sp.startsAt.getTime()) / H_MS };
}
/**
 * M11-S02 (Master §5, §17): l'annata corrente per tutti; un'annata successiva solo con Premium attivo, con passaggi la cui
 * finestra inizia entro `clock.premium_schedule_days` da ora (pianificazione futura, nessun vantaggio economico).
 */
async function planCtx(q: Queryable, w: WorldV3522, companyId: string, seasonNo: number | undefined, now: Date): Promise<Ctx & { horizonH: number; future: boolean }> {
  const cur = ctx(w, now);
  if (seasonNo === undefined || seasonNo === cur.season) return { ...cur, horizonH: Number.POSITIVE_INFINITY, future: false };
  if (!Number.isInteger(seasonNo) || seasonNo < cur.season) throw new DomainError('VALIDATION_ERROR', 'Annata non pianificabile');
  if (!(await premiumActive(q, companyId, now)).active) throw new DomainError('ACTION_BLOCKED', 'La programmazione oltre l’annata corrente richiede Premium', { reason: 'PREMIUM_REQUIRED' });
  const sb = seasonBounds(w.clock, w.epoch, seasonNo);
  const horizon = new Date(now.getTime() + w.reg.param<number>('clock.premium_schedule_days') * 24 * H_MS);
  if (sb.startsAt.getTime() >= horizon.getTime()) throw new DomainError('ACTION_BLOCKED', 'Annata oltre l’orizzonte di pianificazione Premium', { reason: 'BEYOND_HORIZON' });
  const rel = (d: Date) => (d.getTime() - sb.startsAt.getTime()) / H_MS;
  return { w, season: seasonNo, startsAt: sb.startsAt, endsAt: sb.endsAt, nowH: rel(now), abs: (h) => new Date(sb.startsAt.getTime() + Math.round(h * H_MS)), rel, horizonH: rel(horizon), future: true };
}
async function busy(q: Queryable, c: Ctx, companyId: string, keys: string[]) {
  if (!keys.length) return [];
  const rows = await many<{ resource_key: string; lo: Date; hi: Date }>(q,
    `SELECT resource_key, lower(period) AS lo, upper(period) AS hi FROM resource_bookings WHERE company_id = $1 AND state = 'active' AND resource_key = ANY($2) AND period && tstzrange($3,$4)`,
    [companyId, keys, c.startsAt, c.endsAt]);
  return rows.map((r) => ({ key: r.resource_key, fromH: c.rel(r.lo), toH: c.rel(r.hi) }));
}

// ------------------------------------------------------------------------------------------------ tipi del preventivo
export interface PlannedPass {
  key: string; plotId: string; passId: string; kind: OpKind | 'pruning' | 'harvest'; product: string; sku: string | null;
  materialKg: number; workH: number; durationH: number; costEur: string; windowStartH: number; windowEndH: number;
  resources: string[]; status: 'planned' | 'excluded'; reason: string | null; segments: Array<{ from: string; to: string }>;
  detail: Record<string, unknown>;
}
export interface OperationQuote {
  kind: 'treatment' | 'pruning' | 'harvest'; districtId: string; seasonNo: number; mode: 'own' | 'ct';
  passes: PlannedPass[]; totalCostEur: string; materials: Array<{ sku: string; requiredKg: number; availableKg: number; ok: boolean }>;
  warnings: string[]; blocked: { code: string; reason: string } | null; quoteToken: string;
}
const token = (q: Omit<OperationQuote, 'quoteToken'>, version: string) => createHash('sha256').update(version + JSON.stringify({ p: q.passes.map((x) => [x.key, x.status, x.costEur, x.segments]), t: q.totalCostEur })).digest('hex').slice(0, 16);

function finishPlan(c: Ctx, items: Array<Omit<PlannedPass, 'status' | 'reason' | 'segments'> & { preExcluded?: string }>, rBusy: Array<{ key: string; fromH: number; toH: number }>, plotBusy: Record<string, Array<{ fromH: number; toH: number }>>): PlannedPass[] {
  const live = items.filter((x) => !x.preExcluded);
  const tasks = live.map((x) => ({ id: x.key, plotId: x.plotId, product: x.product, startH: x.windowStartH, endH: x.windowEndH, durationH: x.durationH }));
  const keys = new Set(live.flatMap((x) => x.resources));
  const resourceBusy = rBusy.filter((b) => keys.has(b.key)).map((b) => ({ fromH: b.fromH, toH: b.toH }));
  const r = edfPlanWithExclusions(tasks, (id) => passDependents(tasks, id), { nowH: c.nowH, resourceBusy, plotBusy });
  const ex = new Map(r.excluded.map((e) => [e.id, e]));
  return items.map((x) => {
    if (x.preExcluded) return { ...x, status: 'excluded' as const, reason: x.preExcluded, segments: [] };
    const e = ex.get(x.key);
    if (e) return { ...x, status: 'excluded' as const, reason: e.reason === 'window' ? 'Non completabile entro la finestra con le risorse indicate' : `Dipende da ${e.cause.split(':')[1]} escluso`, segments: [] };
    const segs = r.segments.filter((s) => s.taskId === x.key).map((s) => ({ from: c.abs(s.fromH).toISOString(), to: c.abs(s.toH).toISOString() }));
    return { ...x, status: 'planned' as const, reason: null, segments: segs };
  });
}

async function materialAvailability(q: Queryable, companyId: string, districtId: string): Promise<Map<string, number>> {
  const rows = await many<{ product_code: string; free: string }>(q,
    `SELECT l.product_code, sum(l.quantity - l.reserved_quantity)::text AS free FROM inventory_lots l JOIN storage_locations s ON s.id = l.location_id
      WHERE l.company_id = $1 AND s.type = 'agri_depot' AND s.district_code = $2 AND l.status = 'available' GROUP BY l.product_code`, [companyId, districtId]);
  return new Map(rows.map((r) => [r.product_code, Number(r.free)]));
}

// ------------------------------------------------------------------------------------------------ trattamenti cumulativi
export interface TreatmentRequest {
  districtId: string; plotIds: string[]; mode: 'own' | 'ct'; ctTier?: Tier;
  /** Annata da pianificare: assente = corrente; successiva solo con Premium (M11-S02). */
  seasonNo?: number;
  fleet?: Partial<Record<'concime' | 'fito' | 'trincia', Array<{ tractorId: string; attachmentId: string }>>>;
  passes: Array<{ passId: string; sku?: string; doseFraction?: number }>;
}
async function fleetFor(tx: Tx, companyId: string, districtId: string, kind: 'concime' | 'fito' | 'trincia', pairs: Array<{ tractorId: string; attachmentId: string }> | undefined) {
  if (!pairs?.length) return null;
  const ms = await ownedMachineRows(tx, companyId, [...new Set(pairs.flatMap((p) => [p.tractorId, p.attachmentId]))]);
  const by = new Map(ms.map((m) => [m.id, m]));
  const used = new Set<string>();
  for (const p of pairs) {
    const t = by.get(p.tractorId)!; const a = by.get(p.attachmentId)!;
    if (t.districtId !== districtId || a.districtId !== districtId) throw new DomainError('DISTRICT_MISMATCH', 'Trattori e attrezzi lavorano solo nel loro distretto');
    if (!isTractor(t.spec)) throw new DomainError('VALIDATION_ERROR', `${t.spec.id} non è un trattore`);
    if (a.spec.asset !== kind) throw new DomainError('VALIDATION_ERROR', `${a.spec.id} non è un attrezzo ${kind}`);
    if (!tractorCompatible(t.spec, a.spec)) throw new DomainError('INCOMPATIBLE_TRACTOR', `${t.spec.id} non traina ${a.spec.id}`);
    if (used.has(p.tractorId) || used.has(p.attachmentId)) throw new DomainError('VALIDATION_ERROR', 'Un trattore traina un solo attrezzo alla volta');
    used.add(p.tractorId); used.add(p.attachmentId);
  }
  const specs = new Set(pairs.map((p) => by.get(p.attachmentId)!.spec.id));
  if (specs.size > 1) throw new DomainError('VALIDATION_ERROR', 'Flotta non uniforme per lo stesso tipo di attrezzo');
  const hourly = pairs.reduce((s, p) => s + by.get(p.tractorId)!.spec.hourlyEur! + by.get(p.attachmentId)!.spec.hourlyEur!, 0) / pairs.length;
  return { n: pairs.length, attachment: by.get(pairs[0]!.attachmentId)!.spec, hourly, resources: pairs.flatMap((p) => [`machine:${p.tractorId}`, `machine:${p.attachmentId}`]) };
}

export async function treatmentQuote(tx: Tx, worldId: string, companyId: string, req: TreatmentRequest, now: Date): Promise<OperationQuote> {
  const w = await loadWorldV3522(tx, worldId); const c = await planCtx(tx, w, companyId, req.seasonNo, now); const reg = w.reg;
  const plots = await lockPlots(tx, worldId, companyId, req.districtId, req.plotIds);
  if (!req.passes.length) throw new DomainError('VALIDATION_ERROR', 'Seleziona almeno un passaggio');
  const fleets = {} as Record<'concime' | 'fito' | 'trincia', Awaited<ReturnType<typeof fleetFor>>>;
  if (req.mode === 'own') for (const k of ['concime', 'fito', 'trincia'] as const) fleets[k] = await fleetFor(tx, companyId, req.districtId, k, req.fleet?.[k]);
  const ctTier: Tier = req.ctTier ?? 'M';
  const live = new Set((await many<{ plot_id: string; pass_id: string }>(tx, `SELECT plot_id, pass_id FROM agri_passes WHERE company_id = $1 AND season_no = $2 AND status IN ('authorized','running','completed')`, [companyId, c.season])).map((r) => `${r.plot_id}:${r.pass_id}`));
  const items: Array<Parameters<typeof finishPlan>[1][number]> = [];
  for (const p of plots) {
    const wins = cultivarOperationWindows(reg, p.cultivar);
    for (const rq of req.passes) {
      const win = wins.find((x) => x.passId === rq.passId);
      if (!win) throw new DomainError('VALIDATION_ERROR', `Passaggio ${rq.passId} inesistente`);
      const kind = ATTACHMENT_OF[win.kind];
      let sku = win.sku; let materialKg = 0;
      if (win.kind === 'fertilizer') {
        const frac = rq.doseFraction ?? 1;
        if (!(frac >= 0 && frac <= 2)) throw new DomainError('VALIDATION_ERROR', 'Frazione di dose fuori intervallo [0, 2]');
        materialKg = plants(reg, p) * recommendedKgPerPlant(reg, p.cultivar, p.tech, win.sku!) * frac * win.annualShare;
        if (materialKg <= 0) continue;
      } else if (win.kind === 'phytosanitary') {
        if (!rq.sku || !['FT01', 'FT02', 'FT03'].includes(rq.sku)) throw new DomainError('VALIDATION_ERROR', `${rq.passId}: indicare il fitofarmaco (FT01, FT02, FT03)`);
        sku = rq.sku; materialKg = Number(p.ha) * reg.param<number>(`agriculture.phytosanitary.${rq.sku}.dose_kg_ha`);
      }
      const wp = [{ plotId: p.id, ha: Number(p.ha), tech: p.tech }];
      const fl = req.mode === 'own' ? fleets[kind] : null;
      let preExcluded: string | undefined;
      if (req.mode === 'own' && !fl) preExcluded = `Nessun trattore con attrezzo ${kind} assegnato`;
      if (live.has(`${p.id}:${rq.passId}`)) preExcluded = 'Passaggio già autorizzato o eseguito in questa annata';
      if (win.endH <= c.nowH + 1e-9) preExcluded = 'Finestra già chiusa per questa annata';
      if (win.startH > c.horizonH) preExcluded = 'Finestra oltre l’orizzonte di pianificazione Premium';
      const att: AgriMachine = fl ? fl.attachment : ctEquivalentAttachment(reg, kind, ctTier);
      const n = fl ? fl.n : 1;
      const hours = passWorkHours(reg, att, wp, n, win.kind === 'phytosanitary' ? carrierLitres(reg, wp) : materialKg);
      const cost = fl ? hours.totalH * fl.hourly : ctTariffEurHa(reg, kind, ctTier, p.tech) * Number(p.ha);
      items.push({ key: `${p.id}:${rq.passId}`, plotId: p.id, passId: rq.passId, kind: win.kind, product: win.kind === 'fertilizer' ? win.sku! : `${rq.passId}`, sku,
        materialKg, workH: hours.totalH, durationH: hours.totalH / (n * workHPerRealH(reg, 'agriculture')), costEur: toMoneyString(D(cost).toDecimalPlaces(2)),
        windowStartH: win.startH, windowEndH: win.endH, resources: fl ? fl.resources : [`ct:${req.districtId}:${kind}:${ctTier}`],
        detail: { tech: p.tech, ha: p.ha, fieldH: hours.fieldH, refillH: hours.refillH, setupH: hours.setupH, fleet: n, attachment: att.id, ctTier: fl ? null : ctTier },
        ...(preExcluded ? { preExcluded } : {}) });
    }
  }
  const keys = [...new Set(items.flatMap((x) => x.resources))];
  const rb = await busy(tx, c, companyId, keys);
  const pb: Record<string, Array<{ fromH: number; toH: number }>> = {};
  for (const b of await busy(tx, c, companyId, plots.map((p) => `plot:${p.id}`))) (pb[b.key.slice(5)] ??= []).push(b);
  const passes = finishPlan(c, items, rb, pb);
  return quoteOf(tx, w, 'treatment', req.districtId, c.season, req.mode, companyId, passes, [
    'Pioggia e irrigazione non sospendono i lavori (Master §4).',
    ...(passes.some((p) => p.kind === 'phytosanitary') ? ['Protezione preventiva temporanea contro le patologie compatibili: FT01 fungine, FT02/FT03 mosca. Non recupera danni già avvenuti.'] : []),
    ...(passes.some((p) => p.kind === 'tillage') ? ['Trinciatura: riduce la competizione idrica fino al 12%, con effetto decrescente per 42 ore di gioco.'] : []),
  ]);
}

async function quoteOf(q: Queryable, w: WorldV3522, kind: OperationQuote['kind'], districtId: string, seasonNo: number, mode: 'own' | 'ct', companyId: string, passes: PlannedPass[], warnings: string[], extraBlock: OperationQuote['blocked'] = null): Promise<OperationQuote> {
  const planned = passes.filter((p) => p.status === 'planned');
  const total = planned.reduce((s, p) => s.plus(p.costEur), D(0));
  const avail = await materialAvailability(q, companyId, districtId);
  const req = new Map<string, number>();
  for (const p of planned) if (p.sku && p.materialKg > 0) req.set(p.sku, (req.get(p.sku) ?? 0) + p.materialKg);
  const materials = [...req].map(([sku, kg]) => ({ sku, requiredKg: kg, availableKg: avail.get(sku) ?? 0, ok: (avail.get(sku) ?? 0) + 1e-9 >= kg }));
  const cash = await lockOwnCash(q as Tx, companyId);
  const blocked = extraBlock ?? (!planned.length ? { code: 'NOTHING_TO_SCHEDULE', reason: 'Nessun passaggio pianificabile' }
    : materials.some((m) => !m.ok) ? { code: 'NO_STOCK', reason: `Materiali insufficienti nel deposito del distretto: ${materials.filter((m) => !m.ok).map((m) => m.sku).join(', ')}` }
    : cash.lt(total) ? { code: 'INSUFFICIENT_FUNDS', reason: 'Liquidità propria insufficiente per i costi di lavorazione' } : null);
  const base = { kind, districtId, seasonNo, mode, passes, totalCostEur: toMoneyString(total), materials, warnings, blocked };
  return { ...base, quoteToken: token(base, w.reg.version) };
}

// ------------------------------------------------------------------------------------------------ potatura
export interface PruningRequest { districtId: string; plotIds: string[]; intensity: PruningIntensity; mode: 'own' | 'ct'; seasonNo?: number; kitIds?: string[]; tractorId?: string; trailerId?: string; prunerId?: string }
export async function pruningQuote(tx: Tx, worldId: string, companyId: string, req: PruningRequest, now: Date): Promise<OperationQuote> {
  const w = await loadWorldV3522(tx, worldId); const c = await planCtx(tx, w, companyId, req.seasonNo, now); const reg = w.reg;
  const plots = await lockPlots(tx, worldId, companyId, req.districtId, req.plotIds);
  const [ws, we] = reg.param<[number, number]>('agriculture.pruning.window_h');
  const cooldown = reg.param<number>('agriculture.pruning.cooldown_annate');
  const WORK = workHPerRealH(reg, 'agriculture');
  const own = req.mode === 'own' ? await ownedMachineRows(tx, companyId, [...(req.kitIds ?? []), req.tractorId, req.trailerId, req.prunerId].filter((x): x is string => !!x)) : [];
  const by = new Map(own.map((m) => [m.id, m]));
  if (own.some((m) => m.districtId !== req.districtId)) throw new DomainError('DISTRICT_MISMATCH', 'Mezzi e squadre lavorano solo nel loro distretto');
  const kits = (req.kitIds ?? []).map((id) => by.get(id)!).filter((m) => m.spec.asset === 'kit_potatura_selettiva');
  const tractor = req.tractorId ? by.get(req.tractorId) : undefined; const trailer = req.trailerId ? by.get(req.trailerId) : undefined; const pruner = req.prunerId ? by.get(req.prunerId) : undefined;
  const items: Array<Parameters<typeof finishPlan>[1][number]> = [];
  const states = new Map((await many<{ plot_id: string; last_pruning_season: number | null }>(tx, 'SELECT plot_id, last_pruning_season FROM agri_plot_state WHERE plot_id = ANY($1::uuid[])', [plots.map((p) => p.id)])).map((r) => [r.plot_id, r.last_pruning_season]));
  for (const p of plots) {
    const ha = Number(p.ha); let pre: string | undefined; let workH = 0; let durationH = 0; let cost = 0; let resources: string[] = []; const detail: Record<string, unknown> = { tech: p.tech, ha: p.ha, intensity: req.intensity };
    const last = states.get(p.id);
    if (last !== null && last !== undefined && c.season - last < cooldown) pre = `Cooldown: ultima potatura nell'annata ${last}, prossima dall'annata ${last + cooldown}`;
    if (ws > c.horizonH) pre ??= 'Finestra oltre l’orizzonte di pianificazione Premium';
    if (p.tech === 'T') {
      if (req.mode === 'own') {
        if (!kits.length || !tractor || !trailer || !isTractor(tractor.spec) || trailer.spec.asset !== 'rimorchio') pre ??= 'Servono almeno un kit di potatura selettiva, un trattore e un rimorchio propri nel distretto';
        else if (!tractorCompatible(tractor.spec, trailer.spec)) pre ??= `${tractor.spec.id} non traina ${trailer.spec.id}`;
        else {
          const s = selectivePruningOwn(reg, ha, req.intensity, tractor.spec, trailer.spec);
          workH = s.teamWorkH + s.haulWorkH; durationH = s.teamWorkH / (kits.length * WORK) + s.haulWorkH / WORK; cost = s.totalEur;
          resources = [...kits.map((k) => `machine:${k.id}`), `machine:${tractor.id}`, `machine:${trailer.id}`];
          Object.assign(detail, { teams: kits.length, teamWorkH: s.teamWorkH, haulWorkH: s.haulWorkH, residueT: s.residueT });
        }
      } else {
        cost = pruningType(reg, req.intensity).ctEurHa * ha;
        workH = (ha / reg.param<number>('agriculture.pruning.team_ha_h')) * reg.param<number>(`agriculture.pruning.own_intensity_work_factor.${req.intensity}`);
        durationH = workH / WORK; resources = [`ct:${req.districtId}:pruning`]; detail.ctCapacity = 'una squadra equivalente (DEC-032 proposta)';
      }
    } else {
      if (req.intensity !== 'ordinary') pre ??= 'Chioma bassa I/S: parametrizzata solo l’intensità ordinaria (tariffa CT e potatrice)';
      const ref = agriMachines(reg).find((m) => m.asset === 'potatrice_bassa')!;
      if (req.mode === 'own') {
        if (!pruner || pruner.spec.asset !== 'potatrice_bassa' || !tractor || !isTractor(tractor.spec)) pre ??= 'Servono una potatrice per chioma bassa e un trattore propri nel distretto';
        else if (!tractorCompatible(tractor.spec, pruner.spec)) pre ??= `${tractor.spec.id} non traina la potatrice (richiede ${pruner.spec.tractorMin})`;
        else {
          const s = mechanicalPruningOwn(reg, ha, p.tech, tractor.spec, pruner.spec);
          workH = s.workH; durationH = s.workH / WORK; cost = s.eur; resources = [`machine:${tractor.id}`, `machine:${pruner.id}`];
        }
      } else {
        cost = reg.param<number>(`agriculture.pruning.ct_low_canopy_ordinary_eur_ha.${p.tech}`) * ha;
        workH = ha / (ref.capacityPerWorkH! * speedFactor(reg, 'mechanical_pruning', p.tech)!); durationH = workH / WORK;
        resources = [`ct:${req.districtId}:pruning`]; detail.ctCapacity = 'potatrice equivalente (DEC-032 proposta)';
      }
    }
    if (we <= c.nowH + 1e-9) pre ??= 'Finestra di potatura chiusa per questa annata';
    items.push({ key: `${p.id}:PRUNE`, plotId: p.id, passId: 'PRUNE', kind: 'pruning', product: 'PRUNE', sku: null, materialKg: 0, workH, durationH: Math.max(durationH, 1e-6),
      costEur: toMoneyString(D(cost).toDecimalPlaces(2)), windowStartH: ws, windowEndH: we, resources: resources.length ? resources : ['ct:none'], detail, ...(pre ? { preExcluded: pre } : {}) });
  }
  const rb = await busy(tx, c, companyId, [...new Set(items.flatMap((x) => x.resources))]);
  const pb: Record<string, Array<{ fromH: number; toH: number }>> = {};
  for (const b of await busy(tx, c, companyId, plots.map((p) => `plot:${p.id}`))) (pb[b.key.slice(5)] ??= []).push(b);
  return quoteOf(tx, w, 'pruning', req.districtId, c.season, req.mode, companyId, finishPlan(c, items, rb, pb), ['Residui di potatura: smaltimento astratto, nessun inventario (Master §5).']);
}

// ------------------------------------------------------------------------------------------------ raccolta
export interface HarvestRequest {
  districtId: string; plotIds: string[]; method: HarvestMethod; destination: 'table' | 'oil'; mode: 'own' | 'ct';
  workers?: number; operators?: number; helpers?: number; rentedTools?: number; ownToolIds?: string[]; machineIds?: string[];
}
/** Stato colturale corrente dell'appezzamento (frutti e peso alla data, Master §4 «distribuire secondo fenologia»). */
export async function cropNow(q: Queryable, w: WorldV3522, plotId: string, seasonNo: number) {
  const p = await one<PlotRow>(q, 'SELECT p.id, p.company_id, p.district_id, p.cultivar, p.tech, p.ha::text, p.purchase_age, (p.acquired_season_no + coalesce((SELECT z.paused_annate FROM agri_plot_state z WHERE z.plot_id = p.id), 0)) AS acquired_season_no FROM agri_plots p WHERE p.id = $1', [plotId]); // età al netto delle annate di vacanza
  const s = await maybeOne<{ h_start: string; wf_actual: string; wf_demand: string; ws_actual: string; ws_demand: string; early_water_mm: string; harvested_kg: string; slot_done: number }>(q,
    'SELECT h_start::text, wf_actual::text, wf_demand::text, ws_actual::text, ws_demand::text, early_water_mm::text, harvested_kg::text, slot_done FROM agri_plot_seasons WHERE plot_id = $1 AND season_no = $2', [plotId, seasonNo]);
  if (!s || Number(s.wf_demand) <= 0 || Number(s.ws_demand) <= 0) return null;
  const st = await one<{ health: string; fertility: string; reserves: string; last_pruning_season: number | null; last_pruning_type: PruningIntensity | null; renewed_season_no: number | null; renewal_age: number | null }>(q,
    'SELECT health::text, fertility::text, reserves::text, last_pruning_season, last_pruning_type, renewed_season_no, renewal_age FROM agri_plot_state WHERE plot_id = $1', [plotId]);
  const clim = await one<{ heat: string; rain_slots: string[] }>(q, 'SELECT heat::text, rain_slots::text[] FROM world_climate WHERE world_id = $1 AND season_no = $2 AND district_id = $3', [w.id, seasonNo, p.district_id]);
  const reg = w.reg; const pl = plants(reg, p);
  const apps = await many<{ sku: string; kg: string; timing: string }>(q, 'SELECT sku, kg::text, timing::text FROM agri_nutrient_applications WHERE plot_id = $1 AND season_no = $2', [plotId, seasonNo]);
  const n = (['CO01', 'CO02', 'CO03', 'CO04'] as const).map((sku) => nutrientCoverage(reg, sku, apps.filter((a) => a.sku === sku).map((a) => ({ kg: Number(a.kg), timing: Number(a.timing) })),
    pl * recommendedKgPerPlant(reg, p.cultivar, p.tech, sku), Number(s.early_water_mm))) as [number, number, number, number];
  const age = plotAge(p.purchase_age, p.acquired_season_no, seasonNo, { seasonNo: st.renewed_season_no, age: st.renewal_age });
  const pot = potentialKg(reg, { cultivar: p.cultivar, tech: p.tech, ha: p.ha, age }).toNumber();
  const since = st.last_pruning_season === null ? seasonNo - p.acquired_season_no + 2 : seasonNo - st.last_pruning_season;
  const care = await plotDisease(q,w,plotId,p.cultivar,seasonNo,s.slot_done,clim.rain_slots.map(Number));
  const input = { cultivar: p.cultivar, tech: p.tech, potentialKg: pot, n, wf: Number(s.wf_actual) / Number(s.wf_demand), ws: Number(s.ws_actual) / Number(s.ws_demand),
    heat: Number(clim.heat), disease: care.damage, hStart: Number(s.h_start), h: Number(st.health), f: Number(st.fertility), r: Number(st.reserves), pruningFactor: pruningFactor(reg, since, st.last_pruning_type) };
  const model = cropModel(reg, input);
  // rinnovo nell'annata: le piante rimosse non producono altro, nessun frutto delle nuove piante nella stessa annata (Master §3)
  const renewedNow = st.renewed_season_no === seasonNo;
  const crop = renewedNow ? { ...model, yieldKg: Number(s.harvested_kg) } : model;
  return { input, crop, care, harvestedKg: Number(s.harvested_kg), harvestableKg: Math.max(0, crop.yieldKg - Number(s.harvested_kg)), plants: pl, potentialKg: pot, renewedNow };
}

export async function harvestQuote(tx: Tx, worldId: string, companyId: string, req: HarvestRequest, now: Date): Promise<OperationQuote> {
  const w = await loadWorldV3522(tx, worldId); const c = ctx(w, now); const reg = w.reg;
  const plots = await lockPlots(tx, worldId, companyId, req.districtId, req.plotIds);
  const mode = (await one<{ climate_mode: string }>(tx, 'SELECT climate_mode FROM worlds WHERE id = $1', [worldId])).climate_mode;
  if (mode === 'none') {
    return quoteOf(tx, w, 'harvest', req.districtId, c.season, req.mode, companyId, [], [], { code: 'PARAMETER_PENDING', reason: 'agriculture.climate.historical_daily_data (P0-01): senza serie climatica validata il raccolto non è calcolabile' });
  }
  const H = workHPerRealH(reg, 'harvest');
  const ownTools = req.mode === 'own' ? await ownedMachineRows(tx, companyId, req.ownToolIds ?? []) : [];
  const machines = req.mode === 'own' ? await ownedMachineRows(tx, companyId, req.machineIds ?? []) : [];
  if ([...ownTools, ...machines].some((m) => m.districtId !== req.districtId)) throw new DomainError('DISTRICT_MISMATCH', 'Mezzi e attrezzi lavorano solo nel loro distretto');
  const penalty = reg.param<number[]>('agriculture.harvest.table_quality_penalty')[METHOD_INDEX[req.method]]!;
  const items: Array<Parameters<typeof finishPlan>[1][number]> = [];
  await assertAgronomyComplete(tx, worldId, c.season, now); // niente raccolto su bilancio idrico incompleto
  for (const p of plots) {
    const win = cultivarHarvestWindows(reg, p.cultivar);
    const window = req.destination === 'table' ? win.table : win.oil;
    const detail: Record<string, unknown> = { method: req.method, destination: req.destination, qTablePenalty: penalty };
    let pre: string | undefined; let kg = 0; let durationH = 1e-6; let workH = 0; let cost = 0; let resources: string[] = [];
    const cr = await cropNow(tx, w, p.id, c.season);
    const closedByTransfer = await maybeOne(tx, 'SELECT 1 FROM agri_plot_seasons WHERE plot_id = $1 AND season_no = $2 AND harvest_closed', [p.id, c.season]);
    if (closedByTransfer) pre = 'Raccolto dell’annata già chiuso prima del subentro: un solo raccolto per appezzamento e annata';
    else if (!window) pre = 'Cultivar senza uso mensa: destinazione mensa non disponibile';
    else if (!harvestCompatible(req.method, p.tech)) pre = req.method === 'overrow' ? 'Scavallante solo su superintensivo' : 'Scuotitore compatibile solo con T e I';
    else if (!cr) pre = 'Stato colturale non ancora calcolabile (fioritura o estate senza bilancio idrico)';
    else if (cr.harvestableKg <= 0) pre = 'Nessun frutto raccoglibile';
    else if (window[1] <= c.nowH + 1e-9) pre = 'Finestra di raccolta chiusa per questa annata';
    if (!pre && cr) {
      kg = cr.harvestableKg; const load = kg / cr.plants;
      Object.assign(detail, { kgTarget: kg, loadKgTree: load, weightG: cr.crop.weightG });
      // M12-B01: anteprima della classificazione (stima con lo stato colturale attuale; le tranche usano lo stato al momento della raccolta)
      const est = classifyHarvest(reg, { kg, cultivar: p.cultivar, weightG: cr.crop.weightG, h: cr.input.h, ws: cr.input.ws, methodPenaltyQ: penalty, destination: req.destination });
      detail.expectedSplit = { tableLarge: est.tableLarge, tableMedium: est.tableMedium, tableSmall: est.tableSmall, oil: est.oil, reject: est.reject, qTable: est.qTable, qOil: est.qOil,
        minTableWeightG: 1000 / reg.param<number[]>('agriculture.biology.calibre_upper_olives_kg')[8]! };
      if (req.method === 'manual' || req.method === 'electric') {
        const team = req.method === 'manual'
          ? manualTeam(reg, { workers: req.workers ?? 0, ha: Number(p.ha), loadKgTree: load })
          : electricTeam(reg, { operators: req.operators ?? 0, helpers: req.helpers ?? 0, ownTools: ownTools.filter((t) => t.spec.asset === 'abbacchiatore').length, rentedTools: req.mode === 'own' ? (req.rentedTools ?? 0) : (req.operators ?? 0), ha: Number(p.ha), loadKgTree: load });
        if (team.kgDay <= 0) pre = 'Squadra senza capacità (operai, aiuti o attrezzi insufficienti)';
        else {
          const plan = teamHarvestPlan(reg, kg, team);
          durationH = plan.realH; cost = plan.eur; workH = plan.days * reg.param<number>('agriculture.harvest.harvest_shift_work_h');
          resources = [`team:${req.districtId}:${companyId}:harvest`, ...ownTools.map((t) => `machine:${t.id}`)];
          Object.assign(detail, { kgDay: team.kgDay, dayEur: team.dayEur, days: plan.days });
        }
      } else {
        const asset = req.method === 'shaker' ? 'scuotitore' : 'scavallante';
        const own = machines.filter((m) => m.spec.asset === asset);
        if (req.mode === 'own' && !own.length) pre = `Nessun ${asset} proprio nel distretto`;
        else {
          const ref = req.mode === 'own' ? own[0]!.spec : agriMachines(reg).find((m) => m.asset === asset && (asset === 'scavallante' || m.tier === 'M'))!;
          const plan = machineHarvestPlan(reg, { method: req.method, ha: Number(p.ha), machine: ref, units: req.mode === 'own' ? own.length : 1, ct: req.mode === 'ct' });
          durationH = plan.realH; cost = plan.eur; workH = plan.workH;
          resources = req.mode === 'own' ? own.map((m) => `machine:${m.id}`) : [`ct:${req.districtId}:${asset}`];
        }
      }
      void H;
    }
    items.push({ key: `${p.id}:HARVEST_${req.destination.toUpperCase()}`, plotId: p.id, passId: `HARVEST_${req.destination.toUpperCase()}`, kind: 'harvest', product: 'HARVEST', sku: null,
      materialKg: 0, workH, durationH: Math.max(durationH, 1e-6), costEur: toMoneyString(D(cost).toDecimalPlaces(2)), windowStartH: window?.[0] ?? 0, windowEndH: window?.[1] ?? 0,
      resources: resources.length ? resources : ['ct:none'], detail, ...(pre ? { preExcluded: pre } : {}) });
  }
  const rb = await busy(tx, c, companyId, [...new Set(items.flatMap((x) => x.resources))]);
  const pb: Record<string, Array<{ fromH: number; toH: number }>> = {};
  for (const b of await busy(tx, c, companyId, plots.map((p) => `plot:${p.id}`))) (pb[b.key.slice(5)] ??= []).push(b);
  return quoteOf(tx, w, 'harvest', req.districtId, c.season, req.mode, companyId, finishPlan(c, items, rb, pb), [
    'Raccolto in campo in attesa di conferimento (M03-S07) o trasformazione (M04): nessun deposito fresco, la qualità decade nel tempo.',
    'Clima: provenienza ' + (mode === 'synthetic_test' ? 'SINTETICA DI TEST (non osservata)' : 'serie storica validata'),
  ]);
}

// ------------------------------------------------------------------------------------------------ commit
const canonical = (v: unknown): string => JSON.stringify(v, (_k, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => a.localeCompare(b))) : x));
export interface AuthorizeInput { worldId: string; companyId: string; userId: string; idempotencyKey: string; now: Date; quoteToken?: string; acceptPartial?: boolean }

export async function authorizeOperation(pool: pg.Pool, kind: 'treatment' | 'pruning' | 'harvest', request: TreatmentRequest | PruningRequest | HarvestRequest, i: AuthorizeInput) {
  return withTx(pool, async (tx) => {
    // serializza le autorizzazioni dell'azienda (lock della cassa) prima del controllo di idempotenza
    await lockOwnCash(tx, i.companyId);
    const prev = await maybeOne<{ id: string; kind: string; request: unknown }>(tx, 'SELECT id, kind, request FROM agri_operations WHERE company_id = $1 AND idempotency_key = $2', [i.companyId, i.idempotencyKey]);
    if (prev) {
      if (prev.kind !== kind || canonical(prev.request) !== canonical(request)) throw new DomainError('IDEMPOTENCY_KEY_REUSED', 'Chiave già usata per un’altra autorizzazione');
      return { created: false, operation: await operationDto(tx, prev.id) };
    }
    await lockOwnCash(tx, i.companyId);
    const quote = kind === 'treatment' ? await treatmentQuote(tx, i.worldId, i.companyId, request as TreatmentRequest, i.now)
      : kind === 'pruning' ? await pruningQuote(tx, i.worldId, i.companyId, request as PruningRequest, i.now)
      : await harvestQuote(tx, i.worldId, i.companyId, request as HarvestRequest, i.now);
    if (i.quoteToken && i.quoteToken !== quote.quoteToken) throw new DomainError('QUOTE_EXPIRED', 'Il preventivo è cambiato: ricalcolato, conferma di nuovo');
    if (quote.blocked) throw new DomainError(quote.blocked.code === 'NO_STOCK' ? 'NO_STOCK' : quote.blocked.code === 'INSUFFICIENT_FUNDS' ? 'INSUFFICIENT_FUNDS' : quote.blocked.code === 'PARAMETER_PENDING' ? 'PARAMETER_PENDING' : 'VALIDATION_ERROR', quote.blocked.reason);
    if (quote.passes.some((p) => p.status === 'excluded') && !i.acceptPartial) throw new DomainError('PARTIAL_PLAN', 'Alcuni passaggi non sono pianificabili: confermare esplicitamente l’autorizzazione parziale');
    const w = await loadWorldV3522(tx, i.worldId);
    const op = await one<{ id: string }>(tx,
      `INSERT INTO agri_operations(world_id, company_id, district_id, season_no, kind, mode, request, quote, cash_reserved_eur, balance_version_id, idempotency_key, created_by, created_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING id`,
      [i.worldId, i.companyId, quote.districtId, quote.seasonNo, kind, quote.mode, JSON.stringify(request), JSON.stringify(quote), quote.totalCostEur, w.balanceVersionId, i.idempotencyKey, i.userId, i.now]);
    if (D(quote.totalCostEur).gt(0)) await reserveCashV3522(tx, { worldId: i.worldId, companyId: i.companyId, sourceType: OP_CASH_SOURCE, sourceId: op.id, amount: quote.totalCostEur });
    const sp = seasonPosition(w.clock, w.epoch, i.now);
    for (const p of quote.passes.filter((x) => x.status === 'planned')) {
      const row = await one<{ id: string }>(tx,
        `INSERT INTO agri_passes(world_id, company_id, plot_id, season_no, pass_id, kind, status, window_start, window_end, operation_id, product, segments, work_h, material_qty, cost_eur, detail)
         VALUES ($1,$2,$3,$4,$5,$6,'authorized',$7,$8,$9,$10,$11,$12,$13,$14,$15) RETURNING id`,
        [i.worldId, i.companyId, p.plotId, quote.seasonNo, p.passId, p.kind, new Date(sp.startsAt.getTime() + p.windowStartH * H_MS), new Date(sp.startsAt.getTime() + p.windowEndH * H_MS),
          op.id, p.product, JSON.stringify(p.segments), p.workH, p.materialKg, p.costEur, JSON.stringify({ ...p.detail, sku: p.sku, resources: p.resources, durationH: p.durationH, windowH: [p.windowStartH, p.windowEndH] })]);
      // lock nel tempo: appezzamento e risorse, per ogni segmento EDF
      for (const [k, s] of p.segments.entries()) {
        await bookResources(tx, { worldId: i.worldId, companyId: i.companyId, sourceType: PASS_SOURCE, sourceId: `${row.id}:${k}`,
          resources: [`plot:${p.plotId}`, ...p.resources.filter((r) => r !== 'ct:none')].map((resourceKey) => ({ resourceKey, from: new Date(s.from), to: new Date(s.to) })) });
      }
      // riserva dei materiali (lotti del deposito del distretto, FIFO)
      if (p.sku && p.materialKg > 0) {
        let need = p.materialKg; const alloc: Array<{ lotId: string; qty: number }> = [];
        const lots = await many<{ id: string; free: string }>(tx, `SELECT l.id, (l.quantity - l.reserved_quantity)::text AS free FROM inventory_lots l JOIN storage_locations s ON s.id = l.location_id
           WHERE l.company_id = $1 AND s.type = 'agri_depot' AND s.district_code = $2 AND l.product_code = $3 AND l.status = 'available' AND l.quantity > l.reserved_quantity ORDER BY l.produced_at, l.id FOR UPDATE OF l`, [i.companyId, quote.districtId, p.sku]);
        for (const l of lots) {
          if (need <= 1e-9) break;
          const take = Math.min(need, Number(l.free));
          await reserveLot(tx, { worldId: i.worldId, companyId: i.companyId, lotId: l.id, sourceType: PASS_SOURCE, sourceId: row.id, quantity: take.toFixed(6) });
          alloc.push({ lotId: l.id, qty: Number(take.toFixed(6)) }); need -= take;
        }
        if (need > 1e-6) throw new DomainError('NO_STOCK', `Materiale ${p.sku} insufficiente`);
        await tx.query(`UPDATE agri_passes SET detail = detail || $2::jsonb WHERE id = $1`, [row.id, JSON.stringify({ lots: alloc })]);
      }
      const first = new Date(p.segments[0]!.from); const last = new Date(p.segments[p.segments.length - 1]!.to);
      await scheduleEvent(tx, { worldId: i.worldId, companyId: i.companyId, type: 'AGRI_PASS_START', ...eventSpec('AGRI_PASS_START'), executeAt: first, payload: { passId: row.id }, idempotencyKey: `agri-pass-start:${row.id}` });
      if (p.kind === 'harvest') {
        const tickMs = w.clock.productionTickMin * 60_000;
        for (let t = first.getTime() + tickMs; t < last.getTime(); t += tickMs) {
          await scheduleEvent(tx, { worldId: i.worldId, companyId: i.companyId, type: 'AGRI_HARVEST_TICK', ...eventSpec('AGRI_HARVEST_TICK'), executeAt: new Date(t), payload: { passId: row.id }, idempotencyKey: `agri-harvest:${row.id}:${t}` });
        }
        await scheduleEvent(tx, { worldId: i.worldId, companyId: i.companyId, type: 'AGRI_HARVEST_TICK', ...eventSpec('AGRI_HARVEST_TICK'), executeAt: last, payload: { passId: row.id }, idempotencyKey: `agri-harvest:${row.id}:${last.getTime()}` });
      }
      await scheduleEvent(tx, { worldId: i.worldId, companyId: i.companyId, type: 'AGRI_PASS_COMPLETE', ...eventSpec('AGRI_PASS_COMPLETE'), executeAt: last, payload: { passId: row.id }, idempotencyKey: `agri-pass-complete:${row.id}` });
    }
    await writeOutbox(tx, { worldId: i.worldId, companyId: i.companyId, type: 'AGRI_OPERATION_AUTHORIZED', aggregateType: 'agri_operation', aggregateId: op.id,
      payload: { kind, passes: quote.passes.filter((p) => p.status === 'planned').length, totalCostEur: quote.totalCostEur }, actor: `user:${i.userId}` });
    return { created: true, operation: await operationDto(tx, op.id) };
  });
}

export async function operationDto(q: Queryable, id: string) {
  const op = await one<{ id: string; kind: string; mode: string; status: string; district_id: string; season_no: number; cash_reserved_eur: string; created_at: Date; quote: OperationQuote }>(q,
    'SELECT id, kind, mode, status, district_id, season_no, cash_reserved_eur::text, created_at, quote FROM agri_operations WHERE id = $1', [id]);
  const passes = await many<{ id: string; plot_id: string; pass_id: string; kind: string; status: string; segments: unknown; cost_eur: string; material_qty: string; block_reason: string | null; detail: Record<string, unknown>; completed_at: Date | null }>(q,
    'SELECT id, plot_id, pass_id, kind, status, segments, cost_eur::text, material_qty::text, block_reason, detail, completed_at FROM agri_passes WHERE operation_id = $1 ORDER BY created_at, pass_id', [id]);
  return { id: op.id, kind: op.kind, mode: op.mode, status: op.status, districtId: op.district_id, seasonNo: op.season_no, cashReservedEur: op.cash_reserved_eur, createdAt: op.created_at.toISOString(),
    excluded: op.quote.passes.filter((p) => p.status === 'excluded').map((p) => ({ plotId: p.plotId, passId: p.passId, reason: p.reason })),
    passes: passes.map((p) => ({ id: p.id, plotId: p.plot_id, passId: p.pass_id, kind: p.kind, status: p.status, segments: p.segments, costEur: p.cost_eur, materialKg: p.material_qty,
      blockReason: p.block_reason, completedAt: p.completed_at?.toISOString() ?? null, producedKg: p.detail.harvestedKg ?? null })) };
}
export async function listOperations(q: Queryable, companyId: string) {
  const ids = await many<{ id: string }>(q, 'SELECT id FROM agri_operations WHERE company_id = $1 ORDER BY created_at DESC LIMIT 30', [companyId]);
  return Promise.all(ids.map((r) => operationDto(q, r.id)));
}

// ------------------------------------------------------------------------------------------------ esecuzione
interface PassRow { id: string; world_id: string; company_id: string; plot_id: string; season_no: number; pass_id: string; kind: string; status: string; operation_id: string; product: string; segments: Array<{ from: string; to: string }>; cost_eur: string; material_qty: string; detail: Record<string, unknown> }
async function lockPass(tx: Tx, id: string): Promise<PassRow | null> {
  return maybeOne<PassRow>(tx, 'SELECT id, world_id, company_id, plot_id, season_no, pass_id, kind, status, operation_id, product, segments, cost_eur::text, material_qty::text, detail FROM agri_passes WHERE id = $1 FOR UPDATE', [id]);
}
async function reduceOpReservation(tx: Tx, companyId: string, opId: string, amount: string) {
  if (D(amount).lte(0)) return;
  const r = await maybeOne<{ id: string; amount: string }>(tx, `SELECT id, amount::text FROM cash_reservations WHERE company_id = $1 AND source_type = $2 AND source_id = $3 AND state = 'active' FOR UPDATE`, [companyId, OP_CASH_SOURCE, opId]);
  if (!r) return;
  const left = D(r.amount).minus(amount);
  await tx.query(left.gt(0) ? 'UPDATE cash_reservations SET amount = $2 WHERE id = $1' : `UPDATE cash_reservations SET state = 'released' WHERE id = $1`, left.gt(0) ? [r.id, toMoneyString(left)] : [r.id]);
}
async function releasePassHolds(tx: Tx, p: PassRow) {
  for (let k = 0; k < p.segments.length; k++) await releaseResources(tx, p.company_id, PASS_SOURCE, `${p.id}:${k}`);
  for (const l of (p.detail.lots as Array<{ lotId: string }> | undefined) ?? []) await releaseLotReservation(tx, p.company_id, l.lotId, PASS_SOURCE, p.id);
  await reduceOpReservation(tx, p.company_id, p.operation_id, p.cost_eur);
}
/**
 * Fallimento di un passaggio (DEC-029, verifica delle dipendenze reali). Sono bloccati solo i passaggi autorizzati che
 * dipendono effettivamente dalla causa del fallimento, con riserve, lock e quota di cassa rilasciati:
 *  - dose: i successivi dello stesso prodotto sullo stesso appezzamento (dose annua ripartita) — sempre;
 *  - appezzamento (non più di proprietà): tutti i passaggi successivi su quell'appezzamento, di qualunque prodotto e
 *    autorizzazione, perché nessuno potrebbe più essere eseguito;
 *  - materiale (riserva persa): i passaggi le cui riserve insistono sugli stessi lotti e non sono più attive.
 * Non sono dipendenti: passaggi di altri appezzamenti, altri prodotti sullo stesso appezzamento per cause di dose,
 * passaggi che condividono solo trattore o attrezzo (il fallimento libera tempo, non lo consuma).
 */
export type FailureCause = 'plot' | 'material' | 'window';
async function failPass(tx: Tx, p: PassRow, reason: string, at: Date, cause: FailureCause) {
  await tx.query(`UPDATE agri_passes SET status = 'failed', block_reason = $2 WHERE id = $1`, [p.id, reason]);
  await releasePassHolds(tx, p);
  const ids = new Set((await many<{ id: string }>(tx, `SELECT id FROM agri_passes WHERE operation_id = $1 AND plot_id = $2 AND product = $3 AND status = 'authorized' AND id <> $4 AND window_end >= (SELECT window_end FROM agri_passes WHERE id = $4)`,
    [p.operation_id, p.plot_id, p.product, p.id])).map((r) => r.id));
  if (cause === 'plot') {
    for (const r of await many<{ id: string }>(tx, `SELECT id FROM agri_passes WHERE company_id = $1 AND plot_id = $2 AND status = 'authorized' AND id <> $3`, [p.company_id, p.plot_id, p.id])) ids.add(r.id);
  } else if (cause === 'material') {
    const lots = ((p.detail.lots as Array<{ lotId: string }> | undefined) ?? []).map((l) => l.lotId);
    if (lots.length) {
      for (const r of await many<{ id: string; detail: { lots?: Array<{ lotId: string }> } }>(tx, `SELECT id, detail FROM agri_passes WHERE company_id = $1 AND status = 'authorized' AND id <> $2`, [p.company_id, p.id])) {
        const mine = (r.detail.lots ?? []).filter((l) => lots.includes(l.lotId));
        for (const l of mine) {
          const ok = await maybeOne<{ id: string }>(tx, `SELECT id FROM inventory_reservations WHERE lot_id = $1 AND source_type = $2 AND source_id = $3 AND state = 'active'`, [l.lotId, PASS_SOURCE, r.id]);
          if (!ok) { ids.add(r.id); break; }
        }
      }
    }
  }
  const ops = new Set<string>([p.operation_id]);
  for (const id of ids) {
    const dp = (await lockPass(tx, id))!;
    await tx.query(`UPDATE agri_passes SET status = 'blocked', block_reason = $2 WHERE id = $1`, [id, `Dipende dal passaggio ${p.pass_id} fallito (${cause === 'plot' ? 'appezzamento' : cause === 'window' ? 'finestra' : 'materiale'}): ${reason}`]);
    await releasePassHolds(tx, dp);
    ops.add(dp.operation_id);
  }
  for (const op of ops) {
    const open = await one<{ n: string }>(tx, `SELECT count(*) FILTER (WHERE status IN ('authorized','running'))::text AS n FROM agri_passes WHERE operation_id = $1`, [op]);
    await tx.query(`UPDATE agri_operations SET status = 'partially_blocked' WHERE id = $1`, [op]);
    if (open.n === '0') await tx.query(`UPDATE cash_reservations SET state = 'released' WHERE source_type = $1 AND source_id = $2 AND state = 'active'`, [OP_CASH_SOURCE, op]);
  }
  await writeOutbox(tx, { worldId: p.world_id, companyId: p.company_id, type: 'AGRI_PASS_FAILED', aggregateType: 'agri_pass', aggregateId: p.id, payload: { reason, cause, blockedDependents: ids.size, at: at.toISOString() }, actor: 'engine:3.5.22' });
}

export async function startPass(tx: Tx, passId: string, at: Date): Promise<void> {
  const p = await lockPass(tx, passId);
  if (!p || p.status !== 'authorized') return;
  const owner = await maybeOne<{ company_id: string }>(tx, 'SELECT company_id FROM agri_plots WHERE id = $1', [p.plot_id]);
  if (owner?.company_id !== p.company_id) return failPass(tx, p, 'Appezzamento non più di proprietà dell’azienda', at, 'plot');
  for (const l of (p.detail.lots as Array<{ lotId: string; qty: number }> | undefined) ?? []) {
    const r = await maybeOne<{ quantity: string }>(tx, `SELECT quantity::text FROM inventory_reservations WHERE lot_id = $1 AND source_type = $2 AND source_id = $3 AND state = 'active'`, [l.lotId, PASS_SOURCE, p.id]);
    if (!r || Number(r.quantity) + 1e-6 < l.qty) return failPass(tx, p, 'Riserva di materiale non più disponibile', at, 'material');
  }
  await tx.query(`UPDATE agri_passes SET status = 'running' WHERE id = $1`, [p.id]);
}

const workedMidpointH = (segs: Array<{ from: string; to: string }>, seasonStart: Date) => {
  let w = 0; let m = 0;
  for (const s of segs) { const a = (Date.parse(s.from) - seasonStart.getTime()) / H_MS; const b = (Date.parse(s.to) - seasonStart.getTime()) / H_MS; w += b - a; m += ((a + b) / 2) * (b - a); }
  return w > 0 ? m / w : 0;
};

/**
 * M12-B02 (integrità): differenza al centesimo fra i conti di magazzino (1200–1230) e il valore dei lotti non esauriti
 * (4 decimali). Chiamata dopo un'uscita di magazzino, restituisce l'importo da registrare perché lotti e conti restino
 * allineati anche quando l'uscita esaurisce un lotto; richiede il blocco della cassa dell'azienda (serializzazione).
 */
export async function inventoryOutflowCents(tx: Tx, companyId: string): Promise<Decimal> {
  const m = await one<{ lots: string; acc: string }>(tx, `SELECT (SELECT coalesce(sum(book_value),0) FROM inventory_lots WHERE company_id = $1 AND status <> 'depleted')::text AS lots,
    (SELECT coalesce(sum(balance),0) FROM accounts WHERE company_id = $1 AND code IN ('1200','1210','1220','1230'))::text AS acc`, [companyId]);
  return D(m.acc).minus(m.lots).toDecimalPlaces(2);
}
export async function completePass(tx: Tx, passId: string, at: Date): Promise<void> {
  const p = await lockPass(tx, passId);
  if (!p || p.status !== 'running') return;
  const w = await loadWorldV3522(tx, p.world_id);
  const sp = seasonPosition(w.clock, w.epoch, new Date(Date.parse(p.segments[0]!.from)));
  const ev = `agri-pass:${p.id}`;
  // materiali al costo storico (consumo delle riserve)
  let matValue = D(0);
  for (const l of (p.detail.lots as Array<{ lotId: string; qty: number }> | undefined) ?? []) {
    const r = await consumeReservedLot(tx, { companyId: p.company_id, lotId: l.lotId, sourceType: PASS_SOURCE, sourceId: p.id, quantity: l.qty.toFixed(6), eventId: ev, at });
    matValue = matValue.plus(r.value);
  }
  if (matValue.gt(0)) {
    // M12-B02: importo al centesimo pari alla riduzione dei lotti (valori a 4 decimali) rispetto ai conti di magazzino
    await lockOwnCash(tx, p.company_id);
    const amount = await inventoryOutflowCents(tx, p.company_id);
    if (amount.gt(0)) await postEntry(tx, { companyId: p.company_id, eventId: ev, postingKey: 'materials', effectiveAt: at, description: `Materiali ${p.detail.sku} passaggio ${p.pass_id}`,
      lines: [{ accountCode: DIRECT_COST_ACCOUNT, debit: toMoneyString(amount) }, { accountCode: INVENTORY_ACCOUNT, credit: toMoneyString(amount) }] });
  }
  // costo di lavorazione (mezzi propri a ore effettive o tariffa CT); la raccolta capitalizza per tranche nei lotti
  const capitalized = D((p.detail.capitalizedEur as string | undefined) ?? 0);
  const residual = D(p.cost_eur).minus(capitalized);
  await lockOwnCash(tx, p.company_id);
  if (residual.gt(0)) {
    await consumeCashReservation(tx, p.company_id, OP_CASH_SOURCE, p.operation_id, toMoneyString(residual));
    await postEntry(tx, { companyId: p.company_id, eventId: ev, postingKey: 'work', effectiveAt: at, description: `Lavorazione ${p.pass_id} (${p.kind})`,
      lines: [{ accountCode: DIRECT_COST_ACCOUNT, debit: toMoneyString(residual) }, { accountCode: ACCOUNT.CASH, credit: toMoneyString(residual) }] });
  }
  const win = p.detail.windowH as [number, number];
  if (p.kind === 'fertilizer') {
    const timing = timingFactor(w.reg, workedMidpointH(p.segments, sp.startsAt), win[0], win[1]);
    await tx.query('INSERT INTO agri_nutrient_applications(pass_ref, plot_id, season_no, sku, kg, timing, applied_at) VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT DO NOTHING',
      [p.id, p.plot_id, p.season_no, p.detail.sku, p.material_qty, timing.toFixed(6), at]);
  } else if (p.kind === 'phytosanitary') {
    const f = w.reg.param<{ protection_h: number; efficacy: number }>(`agriculture.phytosanitary.${p.detail.sku}`);
    await tx.query('INSERT INTO agri_protections(pass_ref, plot_id, sku, kg, efficacy, protected_until, applied_at) VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT DO NOTHING',
      [p.id, p.plot_id, p.detail.sku, p.material_qty, f.efficacy, new Date(at.getTime() + f.protection_h * H_MS), at]);
  } else if (p.kind === 'pruning') {
    await tx.query('UPDATE agri_plot_state SET last_pruning_season = $2, last_pruning_type = $3, version = version + 1, updated_at = $4 WHERE plot_id = $1', [p.plot_id, p.season_no, p.detail.intensity, at]);
  }
  for (let k = 0; k < p.segments.length; k++) await releaseResources(tx, p.company_id, PASS_SOURCE, `${p.id}:${k}`, 'completed');
  await tx.query(`UPDATE agri_passes SET status = 'completed', completed_at = $2, detail = detail || $3::jsonb WHERE id = $1`, [p.id, at, JSON.stringify({ materialsEur: matValue.toFixed(2) })]);
  const open = await one<{ n: string; bad: string }>(tx, `SELECT count(*) FILTER (WHERE status IN ('authorized','running'))::text AS n, count(*) FILTER (WHERE status IN ('failed','blocked'))::text AS bad FROM agri_passes WHERE operation_id = $1`, [p.operation_id]);
  if (open.n === '0') {
    await tx.query(`UPDATE agri_operations SET status = $2 WHERE id = $1`, [p.operation_id, open.bad === '0' ? 'completed' : 'partially_blocked']);
    await tx.query(`UPDATE cash_reservations SET state = 'released' WHERE company_id = $1 AND source_type = $2 AND source_id = $3 AND state = 'active'`, [p.company_id, OP_CASH_SOURCE, p.operation_id]);
  }
}

/** Actual direct agronomic expenditure already posted to the P&L, net of any earlier
 * reclassification. No cash charge: harvest converts the attributable share into stock. */
async function cultivationCostRemaining(tx:Tx,p:{company_id:string;plot_id:string;season_no:number}){
  const r=await one<{total:string;allocated:string}>(tx,`SELECT
    (SELECT coalesce(sum(l.debit-l.credit),0)::text FROM journal_entries e JOIN journal_lines l ON l.entry_id=e.id JOIN accounts a ON a.id=l.account_id
      WHERE e.company_id=$1 AND a.code=$4 AND ((e.posting_key='water' AND e.event_id LIKE $5)
        OR (e.posting_key IN ('materials','work') AND e.event_id IN (SELECT 'agri-pass:'||id::text FROM agri_passes WHERE company_id=$1 AND plot_id=$2 AND season_no=$3 AND kind<>'harvest')))) AS total,
    (SELECT coalesce(sum(coalesce((detail->>'cultivationCapitalizedEur')::numeric,0)),0)::text FROM agri_passes WHERE company_id=$1 AND plot_id=$2 AND season_no=$3 AND kind='harvest') AS allocated`,
    [p.company_id,p.plot_id,p.season_no,DIRECT_COST_ACCOUNT,`agri-water:${p.plot_id}:${p.season_no}:%`]);
  return D(r.total).minus(r.allocated).gt(0)?D(r.total).minus(r.allocated):D(0);
}

/** Tick di raccolta: output progressivo (ultimo intervallo parziale), classificato e capitalizzato per tranche; mai biomassa futura. */
export async function harvestTick(tx: Tx, passId: string, at: Date): Promise<void> {
  const p = await lockPass(tx, passId);
  if (!p || p.status !== 'running') return;
  const done = await maybeOne<{ id: string }>(tx, 'SELECT id FROM agri_harvest_tranches WHERE pass_ref = $1 AND at = $2', [p.id, at]);
  if (done) return;
  const w = await loadWorldV3522(tx, p.world_id);
  const total = p.segments.reduce((s, g) => s + (Date.parse(g.to) - Date.parse(g.from)), 0);
  const worked = p.segments.reduce((s, g) => s + Math.max(0, Math.min(at.getTime(), Date.parse(g.to)) - Date.parse(g.from)), 0);
  const target = Number(p.detail.kgTarget);
  const planned = Math.floor(total > 0 ? target * Math.min(1, worked / total) : target);
  const already = Number((p.detail.plannedOutKg as number | undefined) ?? 0);
  const delta = planned - already;
  if (delta <= 1e-9) return;
  await assertAgronomyComplete(tx, w.id, p.season_no, at); // il tick ripete finché lo stato agronomico non è completo
  const cr = await cropNow(tx, w, p.plot_id, p.season_no);
  const take = Math.floor(Math.max(0, Math.min(delta, cr?.harvestableKg ?? 0)));
  const costPerKg = D(p.cost_eur).div(target);
  let capitalized = D((p.detail.capitalizedEur as string | undefined) ?? 0);
  let cultivationAllocated=D((p.detail.cultivationCapitalizedEur as string|undefined)??0);
  if (take > 1e-6 && cr) {
    const plot = await one<{ cultivar: string; district_id: string; tech: string }>(tx, 'SELECT cultivar, district_id, tech FROM agri_plots WHERE id = $1', [p.plot_id]);
    const split = classifyHarvest(w.reg, { kg: take, cultivar: plot.cultivar, weightG: cr.crop.weightG, h: cr.input.h, ws: cr.input.ws, methodPenaltyQ: Number(p.detail.qTablePenalty), destination: p.detail.destination as 'table' | 'oil' });
    // Ripartizione a maggiori resti: kg interi, massa della tranche conservata.
    const keys = ['tableLarge', 'tableMedium', 'tableSmall', 'oil', 'reject'] as const;
    const portions = keys.map(key => ({ key, raw: Math.max(0, split[key]), kg: Math.floor(Math.max(0, split[key])) }));
    let missing = take - portions.reduce((sum, x) => sum + x.kg, 0);
    portions.sort((a,b) => (b.raw-b.kg)-(a.raw-a.kg));
    for (const x of portions) { if (missing > 0) { x.kg++; missing--; } split[x.key] = x.kg; }
    if (missing !== 0) throw new Error('Ripartizione raccolta: massa non conservata');
    const cost = D(take).times(costPerKg).toDecimalPlaces(2);
    const remainingCost = D(p.cost_eur).minus(capitalized);
    const trancheCost = cost.gt(remainingCost) ? remainingCost : cost;
    const loc = await ensureLocation(tx, p.world_id, p.company_id, plot.district_id, 'field_buffer');
    const mIx = METHOD_INDEX[p.detail.method as HarvestMethod];
    const dmg = w.reg.param<number[]>('agriculture.harvest.fresh_damage_multiplier')[mIx]!;
    const decay = w.reg.param<number>('agriculture.harvest.fresh_decay_real_h') * dmg;
    const conformKg = split.tableLarge + split.tableMedium + split.tableSmall + split.oil;
    await lockOwnCash(tx,p.company_id);
    const remainingCultivation=await cultivationCostRemaining(tx,p);
    const cultivationEur=conformKg>0?remainingCultivation.times(take).div(Math.max(take,cr.harvestableKg)).toDecimalPlaces(2):D(0);
    const stockCost=trancheCost.plus(cultivationEur);
    const classes: Array<[string, number, number | null]> = [['table_large', split.tableLarge, split.qTable], ['table_medium', split.tableMedium, split.qTable], ['table_small', split.tableSmall, split.qTable], ['oil', split.oil, split.qOil]];
    const ev = `agri-harvest:${p.id}:${at.toISOString()}`;
    // M12-B02: l'ultima classe prende il resto, così la somma dei valori dei lotti è esattamente il costo registrato in 1200
    const live = classes.filter(([, kg]) => kg > 1e-6); let allocated = D(0);
    for (const [cat, kg, q] of live) {
      const last = cat === live[live.length - 1]![0];
      const value = conformKg > 0 ? (last ? stockCost.minus(allocated) : stockCost.times(kg).div(conformKg).toDecimalPlaces(4)) : D(0);
      allocated = allocated.plus(value);
      const lot = await one<{ id: string }>(tx,
        `INSERT INTO inventory_lots(world_id, company_id, location_id, product_code, category_code, unit, quantity, book_value, quality_score, last_quality_at, decay_per_hour, produced_at, cultivar_code, harvest_season, attributes)
         VALUES ($1,$2,$3,'FRESH_OLIVES',$4,'kg',$5,$6,$7,$8,$9,$8,$10,$11,$12) RETURNING id`,
        [p.world_id, p.company_id, loc, cat, kg.toFixed(6), value.toFixed(4), (q ?? 0).toFixed(4), at, decay, plot.cultivar, p.season_no,
          JSON.stringify({ plotId: p.plot_id, passId: p.id, method: p.detail.method, destination: p.detail.destination, weightG: cr.crop.weightG, status: 'awaiting_delivery',
            health: cr.input.h, maturity: harvestMaturity(w.reg, seasonPosition(w.clock, w.epoch, at).elapsedH.toNumber(), plot.cultivar), tech: plot.tech, districtId: plot.district_id })]);
      await tx.query(`INSERT INTO stock_movements(world_id, company_id, event_id, lot_id, movement_type, quantity, value, quality_at, created_at) VALUES ($1,$2,$3,$4,'harvest',$5,$6,$7,$8)`,
        [p.world_id, p.company_id, ev, lot.id, kg.toFixed(6), value.toFixed(4), (q ?? 0).toFixed(4), at]);
    }
    if (trancheCost.gt(0)) {
      await lockOwnCash(tx, p.company_id);
      await consumeCashReservation(tx, p.company_id, OP_CASH_SOURCE, p.operation_id, toMoneyString(trancheCost));
      await postEntry(tx, { companyId: p.company_id, eventId: ev, postingKey: 'harvest', effectiveAt: at, description: `Raccolta ${take.toFixed(1)} kg (${p.detail.method})`,
        lines: [{ accountCode: INVENTORY_ACCOUNT, debit: toMoneyString(trancheCost) }, { accountCode: ACCOUNT.CASH, credit: toMoneyString(trancheCost) }] });
      capitalized = capitalized.plus(trancheCost);
    }
    if(cultivationEur.gt(0)){
      await postEntry(tx,{companyId:p.company_id,eventId:ev,postingKey:'cultivation',effectiveAt:at,description:`Costi di coltivazione allocati alla raccolta (${take} kg)`,lines:[{accountCode:INVENTORY_ACCOUNT,debit:toMoneyString(cultivationEur)},{accountCode:DIRECT_COST_ACCOUNT,credit:toMoneyString(cultivationEur)}]});
      cultivationAllocated=cultivationAllocated.plus(cultivationEur);
    }
    // M12-B02 (DEC-249): scarto di cernita nel registro quantitativo a valore zero (il costo di raccolta resta sui kg conformi);
    // solo se l'intera tranche è non conforme il costo capitalizzato è una perdita (DEC-248: merce non recuperabile, 5800).
    const rejectKg = take - conformKg;
    if (rejectKg > 1e-6) {
      const lossEur = conformKg > 0 ? D(0) : trancheCost;
      const rl = await one<{ id: string }>(tx,
        `INSERT INTO inventory_lots(world_id, company_id, location_id, product_code, category_code, unit, quantity, book_value, quality_score, last_quality_at, decay_per_hour, produced_at, cultivar_code, harvest_season, status, attributes)
         VALUES ($1,$2,$3,'FRESH_OLIVES','reject','kg',0,0,0,$4,0,$4,$5,$6,'scrapped',$7) RETURNING id`,
        [p.world_id, p.company_id, loc, at, plot.cultivar, p.season_no, JSON.stringify({ plotId: p.plot_id, passId: p.id, reason: 'scarto di cernita', rejectKg })]);
      await tx.query(`INSERT INTO stock_movements(world_id, company_id, event_id, lot_id, movement_type, quantity, value, quality_at, created_at) VALUES ($1,$2,$3,$4,'harvest',$5,$6,0,$7),($1,$2,$3,$4,'scrap',$8,$9,0,$7)`,
        [p.world_id, p.company_id, ev, rl.id, rejectKg.toFixed(6), lossEur.toFixed(4), at, (-rejectKg).toFixed(6), lossEur.negated().toFixed(4)]);
      if (lossEur.gt(0)) await postEntry(tx, { companyId: p.company_id, eventId: `${ev}:scarto`, postingKey: 'write_off', effectiveAt: at, description: `Tranche interamente non conforme: ${rejectKg.toFixed(1)} kg scartati`,
        lines: [{ accountCode: '5800', debit: toMoneyString(lossEur) }, { accountCode: INVENTORY_ACCOUNT, credit: toMoneyString(lossEur) }] });
    }
    await tx.query(`INSERT INTO agri_harvest_tranches(pass_ref, plot_id, season_no, at, kg, table_large, table_medium, table_small, oil, reject, q_table, q_oil, weight_g, cost_eur)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`, [p.id, p.plot_id, p.season_no, at, take.toFixed(6), split.tableLarge.toFixed(6), split.tableMedium.toFixed(6), split.tableSmall.toFixed(6),
      split.oil.toFixed(6), (take - conformKg).toFixed(6), split.qTable?.toFixed(4) ?? null, split.qOil.toFixed(4), cr.crop.weightG.toFixed(4), stockCost.toFixed(2)]);
    await tx.query('UPDATE agri_plot_seasons SET harvested_kg = harvested_kg + $3 WHERE plot_id = $1 AND season_no = $2', [p.plot_id, p.season_no, take.toFixed(6)]);
  }
  const harvested = Number((p.detail.harvestedKg as number | undefined) ?? 0) + take;
  await tx.query(`UPDATE agri_passes SET detail = detail || $2::jsonb WHERE id = $1`, [p.id, JSON.stringify({ plannedOutKg: planned, harvestedKg: harvested, capitalizedEur: capitalized.toFixed(2),cultivationCapitalizedEur:cultivationAllocated.toFixed(2) })]);
}

export { ensureSeasonRow };

/**
 * M11-S02 (3.5.22.14): al rientro dalla vacanza i passaggi autorizzati e non avviati slittano della durata effettiva
 * (segmenti e prenotazioni delle risorse); se il passaggio slittato uscirebbe dalla propria finestra biologica normativa
 * fallisce senza esecuzione (nessuna lavorazione o raccolta fuori finestra), con rilascio di risorse, materiali e cassa.
 */
export async function shiftPassesAfterVacation(tx: Tx, companyId: string, durationMs: number, at: Date) {
  const rows = await many<{ id: string; window_end: Date }>(tx, `SELECT id, window_end FROM agri_passes WHERE company_id = $1 AND status = 'authorized' ORDER BY id`, [companyId]);
  let shifted = 0; const failed: string[] = [];
  for (const r of rows) {
    const p = (await lockPass(tx, r.id))!;
    if (p.status !== 'authorized') continue; // bloccato da un fallimento precedente in questo stesso rientro
    const seg = p.segments.map((x) => ({ from: new Date(new Date(x.from).getTime() + durationMs).toISOString(), to: new Date(new Date(x.to).getTime() + durationMs).toISOString() }));
    if (!seg.length || new Date(seg[seg.length - 1]!.to).getTime() > r.window_end.getTime()) {
      await failPass(tx, p, 'Finestra biologica chiusa durante la vacanza: passaggio non eseguito', at, 'window');
      await tx.query(`UPDATE scheduled_events SET status = 'cancelled' WHERE status = 'pending' AND company_id = $1 AND type IN ('AGRI_PASS_START','AGRI_HARVEST_TICK','AGRI_PASS_COMPLETE') AND payload->>'passId' = $2`, [companyId, p.id]);
      failed.push(p.id); continue;
    }
    // prenotazioni spostate in avanti partendo dall'ultima: nessuna sovrapposizione transitoria
    for (let k = p.segments.length - 1; k >= 0; k--) {
      await tx.query(`UPDATE resource_bookings SET period = tstzrange(lower(period) + $4 * interval '1 millisecond', upper(period) + $4 * interval '1 millisecond', '[)')
        WHERE company_id = $1 AND source_type = $2 AND source_id = $3 AND state = 'active'`, [companyId, PASS_SOURCE, `${p.id}:${k}`, durationMs]);
    }
    await tx.query('UPDATE agri_passes SET segments = $2 WHERE id = $1', [p.id, JSON.stringify(seg)]);
    shifted++;
  }
  return { shifted, failed };
}
