import { canonicalKey, operationalGroups } from './operational-groups';
import { DomainError } from '@olive/shared';
import { runIdempotent } from '../idempotency';
import { D, toMoneyString } from '@olive/simulation';
import {
  ACCOUNT, cultivarHarvestWindows, cultivarOperationWindows, eventSpec, plotAge, seasonBounds, seasonPosition, type Tech, type Tier,
} from '@olive/simulation/v3522';
import { many, maybeOne, one, withTx, type Queryable, type Tx } from '../../db';
import { premiumActive } from './premium';
import { postEntry } from '../ledger';
import { writeOutbox } from '../outbox';
import { scheduleEvent } from '../scheduler';
import { lockOwnCash } from '../context';
import { commitFinancing, settlePurchase, type FinancingRequest } from './loans';
import { loadWorldV3522 } from './context';
import { assertPlotsNotAtAuction } from './auctions';
import { bookResources, consumeCashReservation, releaseResources, reserveCashV3522 } from './reservations';
import { IRRIGATION_ASSET_ACCOUNT } from './agri-assets';
import { cropNow, treatmentQuote, type OperationQuote, type TreatmentRequest } from './agri-ops';
import type pg from 'pg';

/**
 * M03-S06/S07/S08 — Pianificazione e chiusura del ciclo agricolo (Master §2, §3, §5, §7, §17):
 * confronto mezzi propri/contoterzista (OE-053), agenda dei passaggi (OE-054), storico agronomico e calibri (OE-055),
 * rinnovo degli impianti I/S (OE-056), conferimento del raccolto (OE-057: interfaccia verso industria/mercato, nessuna
 * destinazione anticipata), calendario avanzato Premium (OE-095: sola consultazione finché l'abbonamento M10 non esiste).
 */
const H_MS = 3_600_000;

// ------------------------------------------------------------------------------------------------ OE-053
/** Confronto della stessa richiesta con contoterzista economico/ordinario/rapido e, se indicata, con la flotta propria. */
export async function compareTreatment(tx: Tx, worldId: string, companyId: string, req: TreatmentRequest, now: Date) {
  const alt: Array<{ key: string; label: string; quote: OperationQuote }> = [];
  for (const tier of ['S', 'M', 'L'] as Tier[]) {
    alt.push({ key: `ct_${tier}`, label: `Contoterzista ${{ S: 'economico', M: 'ordinario', L: 'rapido' }[tier]} (${tier})`, quote: await treatmentQuote(tx, worldId, companyId, { ...req, mode: 'ct', ctTier: tier }, now) });
  }
  if (req.fleet && Object.values(req.fleet).some((x) => x?.length)) alt.push({ key: 'own', label: 'Mezzi propri', quote: await treatmentQuote(tx, worldId, companyId, { ...req, mode: 'own' }, now) });
  return alt.map((a) => {
    const planned = a.quote.passes.filter((p) => p.status === 'planned');
    const end = planned.flatMap((p) => p.segments.map((s) => Date.parse(s.to)));
    return { key: a.key, label: a.label, totalCostEur: a.quote.totalCostEur, workH: planned.reduce((s, p) => s + p.workH, 0), plannedPasses: planned.length,
      excluded: a.quote.passes.filter((p) => p.status === 'excluded').map((p) => ({ passId: p.passId, reason: p.reason })),
      completesAt: end.length ? new Date(Math.max(...end)).toISOString() : null, blocked: a.quote.blocked,
      note: a.key === 'own' ? 'Costo delle ore effettive (trattore + attrezzo); ammortamento e manutenzione separati a fine annata' : 'Tariffa per ettaro con operatore incluso; capacità provvisoria: un’unità per azienda, distretto e tipo (MIG-DISC-13)' };
  });
}

// ------------------------------------------------------------------------------------------------ OE-054
export async function agriAgenda(q: Queryable, worldId: string, companyId: string, now: Date, districtId?: string) {
  const w = await loadWorldV3522(q, worldId);
  const sp = seasonPosition(w.clock, w.epoch, now);
  const plots = await many<{ id: string; district_id: string; cultivar: string; tech: Tech; ha: string; sku: string | null }>(q,
    `SELECT id, district_id, cultivar, tech, ha::text, sku FROM agri_plots WHERE world_id = $1 AND company_id = $2 ${districtId ? 'AND district_id = $3' : ''} ORDER BY district_id, id`, districtId ? [worldId, companyId, districtId] : [worldId, companyId]);
  const abs = (h: number) => new Date(sp.startsAt.getTime() + h * H_MS).toISOString();
  const windows = plots.flatMap((p) => {
    const ops = cultivarOperationWindows(w.reg, p.cultivar).map((x) => ({ plotId: p.id, districtId: p.district_id, passId: x.passId, kind: x.kind, sku: x.sku, start: abs(x.startH), end: abs(x.endH) }));
    const h = cultivarHarvestWindows(w.reg, p.cultivar);
    const pr = w.reg.param<[number, number]>('agriculture.pruning.window_h');
    return [...ops, { plotId: p.id, districtId: p.district_id, passId: 'PRUNE', kind: 'pruning', sku: null, start: abs(pr[0]), end: abs(pr[1]) },
      ...(h.table ? [{ plotId: p.id, districtId: p.district_id, passId: 'HARVEST_TABLE', kind: 'harvest', sku: null, start: abs(h.table[0]), end: abs(h.table[1]) }] : []),
      { plotId: p.id, districtId: p.district_id, passId: 'HARVEST_OIL', kind: 'harvest', sku: null, start: abs(h.oil[0]), end: abs(h.oil[1]) }];
  }).sort((a, b) => a.start.localeCompare(b.start) || a.end.localeCompare(b.end));
  const passes = await many<{ id: string; plot_id: string; pass_id: string; kind: string; status: string; segments: Array<{ from: string; to: string }>; detail: { resources?: string[] }; block_reason: string | null; operation_id: string; season_no: number; cost_eur: string }>(q,
    `SELECT a.id, a.plot_id, a.pass_id, a.kind, a.status, a.segments, a.detail, a.block_reason, a.operation_id, a.season_no, a.cost_eur::text FROM agri_passes a JOIN agri_plots p ON p.id = a.plot_id
      WHERE a.company_id = $1 AND a.season_no >= $2 ${districtId ? 'AND p.district_id = $3' : ''} ORDER BY a.window_end, a.pass_id`, districtId ? [companyId, sp.season, districtId] : [companyId, sp.season]);
  const renewals = await many<{ plot_id: string; started_at: Date; ready_at: Date; status: string }>(q, `SELECT plot_id, started_at, ready_at, status FROM agri_renewals WHERE company_id = $1 AND status = 'running'`, [companyId]);
  return {
    seasonNo: sp.season, startsAt: sp.startsAt.toISOString(), endsAt: sp.endsAt.toISOString(), now: now.toISOString(),
    plots: plots.map((p) => ({ id: p.id, districtId: p.district_id, cultivar: p.cultivar, tech: p.tech, ha: p.ha, sku: p.sku })),
    windows,
    passes: passes.map((p) => ({ id: p.id, plotId: p.plot_id, passId: p.pass_id, kind: p.kind, status: p.status, seasonNo: p.season_no, operationId: p.operation_id, costEur: p.cost_eur,
      start: p.segments[0]?.from ?? null, eta: p.segments[p.segments.length - 1]?.to ?? null, resources: (p.detail.resources ?? []).filter((r) => r !== 'ct:none'), blockReason: p.block_reason,
      waiting: p.status === 'authorized' && p.segments[0] ? Date.parse(p.segments[0].from) > now.getTime() : false })),
    renewals: renewals.map((r) => ({ plotId: r.plot_id, start: r.started_at.toISOString(), eta: r.ready_at.toISOString(), status: r.status })),
    notes: ['L’attesa della finestra non occupa i mezzi; la pioggia non ferma i lavori (Master §4–5).', 'Le autorizzazioni Base coprono l’annata corrente; la pianificazione futura avanzata è Premium (OE-095).'],
  };
}

// ------------------------------------------------------------------------------------------------ OE-055
export async function plotHistory(q: Queryable, worldId: string, companyId: string, plotId: string) {
  const p = await maybeOne<{ id: string; cultivar: string; tech: string; ha: string }>(q, 'SELECT id, cultivar, tech, ha::text FROM agri_plots WHERE id = $1 AND company_id = $2 AND world_id = $3', [plotId, companyId, worldId]);
  if (!p) throw new DomainError('NOT_FOUND', 'Terreno inesistente o non di proprietà dell’azienda');
  const w = await loadWorldV3522(q, worldId);
  const seasons = await many<{ season_no: number; crop_yield_kg: string | null; harvested_kg: string; lost_kg: string; irrigation_mm: string; rain_mm: string; water_cost_eur: string; closed: boolean; closing: Record<string, unknown> | null }>(q,
    `SELECT season_no, crop_yield_kg::text, harvested_kg::text, lost_kg::text, irrigation_mm::text, rain_mm::text, water_cost_eur::text, closed, closing FROM agri_plot_seasons WHERE plot_id = $1 ORDER BY season_no`, [plotId]);
  const tr = await many<{ season_no: number; kg: string; tl: string; tm: string; ts: string; oil: string; rej: string; wg: string | null; qt: string | null; qo: string | null; cost: string }>(q,
    `SELECT season_no, sum(kg)::text AS kg, sum(table_large)::text AS tl, sum(table_medium)::text AS tm, sum(table_small)::text AS ts, sum(oil)::text AS oil, sum(reject)::text AS rej,
            (sum(weight_g*kg)/nullif(sum(kg),0))::text AS wg, (sum(q_table*(table_large+table_medium+table_small))/nullif(sum(table_large+table_medium+table_small),0))::text AS qt,
            (sum(q_oil*oil)/nullif(sum(oil),0))::text AS qo, sum(cost_eur)::text AS cost FROM agri_harvest_tranches WHERE plot_id = $1 GROUP BY season_no ORDER BY season_no`, [plotId]);
  const up = w.reg.param<number[]>('agriculture.biology.calibre_upper_olives_kg');
  return {
    plotId, cultivar: p.cultivar, tech: p.tech, ha: p.ha,
    calibreGroups: { large: `≤ ${up[4]} olive/kg`, medium: `${up[4]! + 1}–${up[6]} olive/kg`, small: `${up[6]! + 1}–${up[8]} olive/kg`, oil: `> ${up[8]} olive/kg o destinazione olio` },
    seasons: seasons.map((s) => {
      const t = tr.find((x) => x.season_no === s.season_no);
      const c = (s.closing ?? {}) as { health?: number[]; fertility?: number[]; reserves?: number[]; ws?: number; wf?: number; n?: number[]; weightG?: number };
      return { seasonNo: s.season_no, closed: s.closed, cropKg: s.crop_yield_kg, harvestedKg: s.harvested_kg, lostKg: s.lost_kg, irrigationMm: s.irrigation_mm, rainMm: s.rain_mm, waterCostEur: s.water_cost_eur,
        harvest: t ? { kg: t.kg, tableLarge: t.tl, tableMedium: t.tm, tableSmall: t.ts, oil: t.oil, reject: t.rej, weightG: t.wg, qTable: t.qt, qOil: t.qo, costEur: t.cost } : null,
        health: c.health ?? null, fertility: c.fertility ?? null, reserves: c.reserves ?? null, summerCoverage: c.ws ?? null, floweringCoverage: c.wf ?? null, nutrients: c.n ?? null };
    }),
  };
}

// ------------------------------------------------------------------------------------------------ OE-056 rinnovo
const RENEWAL_SOURCE = 'agri_renewal';
export async function renewalQuote(q: Queryable, worldId: string, companyId: string, plotId: string, now: Date) {
  const w = await loadWorldV3522(q, worldId); const reg = w.reg;
  const p = await maybeOne<{ id: string; cultivar: string; tech: Tech; ha: string; purchase_age: number; acquired_season_no: number }>(q,
    'SELECT id, cultivar, tech, ha::text, purchase_age, acquired_season_no FROM agri_plots WHERE id = $1 AND company_id = $2 AND world_id = $3', [plotId, companyId, worldId]);
  if (!p) throw new DomainError('NOT_FOUND', 'Terreno inesistente o non di proprietà dell’azienda');
  const st = await one<{ renewed_season_no: number | null; renewal_age: number | null }>(q, 'SELECT renewed_season_no, renewal_age FROM agri_plot_state WHERE plot_id = $1', [plotId]);
  const sp = seasonPosition(w.clock, w.epoch, now);
  const age = plotAge(p.purchase_age, p.acquired_season_no, sp.season, { seasonNo: st.renewed_season_no, age: st.renewal_age });
  const recommended = reg.param<Record<string, number>>('land.renewal_recommended_age')[p.tech] ?? null;
  const cost = D(p.ha).times(reg.param<number>(`land.renewal_eur_ha.${p.tech}`)).times(reg.param<number>(`land.renewal_factor.${p.cultivar}`)).toDecimalPlaces(2);
  const durationH = Math.ceil(Number(p.ha) / reg.param<number>('agriculture.renewal_duration_unit_ha')) * reg.param<number>('agriculture.renewal_duration_h_per_lot_ha');
  const running = await maybeOne<{ ready_at: Date }>(q, `SELECT ready_at FROM agri_renewals WHERE plot_id = $1 AND status = 'running'`, [plotId]);
  const live = await one<{ n: string }>(q, `SELECT count(*)::text AS n FROM agri_passes WHERE plot_id = $1 AND status IN ('authorized','running')`, [plotId]);
  const cr = await cropNow(q, w, plotId, sp.season);
  const cash = await lockOwnCash(q as Tx, companyId);
  const blocked = p.tech === 'T' ? { code: 'NOT_APPLICABLE', reason: 'Rinnovo periodico solo per impianti intensivi e superintensivi (Master §3)' }
    : running ? { code: 'RENEWAL_RUNNING', reason: `Rinnovo già in corso fino al ${running.ready_at.toISOString()}` }
    : Number(live.n) > 0 ? { code: 'RESOURCE_BUSY', reason: 'Lavorazioni autorizzate sull’appezzamento: il rinnovo parte dopo il loro completamento' }
    : cr && cr.harvestableKg > 1 ? { code: 'HARVEST_PENDING', reason: `Avviare dopo la raccolta: ${cr.harvestableKg.toFixed(0)} kg ancora raccoglibili` }
    : cash.lt(cost) ? { code: 'INSUFFICIENT_FUNDS', reason: 'Liquidità propria insufficiente' } : null;
  return {
    plotId, cultivar: p.cultivar, tech: p.tech, ha: p.ha, ageNow: age, recommendedAge: recommended,
    noticeFromAge: recommended === null ? null : recommended - reg.param<number>('agriculture.renewal_notice_annate'),
    costEur: toMoneyString(cost), durationRealH: durationH, ageAfter: reg.param<number>('agriculture.renewal_age_after'),
    readyAtIfStartedNow: new Date(now.getTime() + durationH * H_MS).toISOString(), blocked,
    keeps: ['stesso terreno e identificativo', 'superficie, distretto e cultivar', 'impianto irriguo esistente', 'stato del suolo e contatori'],
    notes: ['Le piante rimosse non producono più nell’annata; le nuove producono secondo la curva d’età dalla prossima annata.', 'Il costo è prenotato all’avvio e capitalizzato nel conto impianti al completamento; vita utile del rinnovo non definita nel Balance: nessun ammortamento applicato (gate).', 'Sospensione in vacanza: modulo vacanze non ancora attivo.'],
  };
}
export async function startRenewal(pool: pg.Pool, i: { worldId: string; companyId: string; userId: string; plotId: string; idempotencyKey: string; now: Date; expectedCostEur?: string; financing?: FinancingRequest }) {
  return withTx(pool, async (tx) => {
    await lockOwnCash(tx, i.companyId);
    const prev = await maybeOne<{ id: string; plot_id: string }>(tx, 'SELECT id, plot_id FROM agri_renewals WHERE company_id = $1 AND idempotency_key = $2', [i.companyId, i.idempotencyKey]);
    if (prev) { if (prev.plot_id !== i.plotId) throw new DomainError('IDEMPOTENCY_KEY_REUSED', 'Chiave già usata per un altro terreno'); return { created: false, renewalId: prev.id }; }
    await tx.query('SELECT 1 FROM agri_plots WHERE id = $1 FOR UPDATE', [i.plotId]);
    await assertPlotsNotAtAuction(tx, [i.plotId]); // M07-S02: terreno in asta, nessun rinnovo
    const q = await renewalQuote(tx, i.worldId, i.companyId, i.plotId, i.now);
    if (q.blocked && !(i.financing && q.blocked.code === 'INSUFFICIENT_FUNDS')) throw new DomainError(q.blocked.code === 'INSUFFICIENT_FUNDS' ? 'INSUFFICIENT_FUNDS' : q.blocked.code === 'RESOURCE_BUSY' ? 'RESOURCE_BUSY' : 'VALIDATION_ERROR', q.blocked.reason);
    if (i.expectedCostEur && i.expectedCostEur !== q.costEur) throw new DomainError('QUOTE_EXPIRED', 'Preventivo cambiato: ricalcolato, conferma di nuovo');
    const w = await loadWorldV3522(tx, i.worldId);
    const season = seasonPosition(w.clock, w.epoch, i.now).season;
    const ready = new Date(i.now.getTime() + q.durationRealH * H_MS);
    const r = await one<{ id: string }>(tx, `INSERT INTO agri_renewals(world_id, company_id, plot_id, season_no, ha, cost_eur, duration_real_h, age_before, age_after, started_at, ready_at, balance_version_id, idempotency_key)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING id`, [i.worldId, i.companyId, i.plotId, season, q.ha, q.costEur, q.durationRealH, q.ageNow, q.ageAfter, i.now, ready, w.balanceVersionId, i.idempotencyKey]);
    if (i.financing) { // DEC-149: finanziamento strumentale solo su terreno acquistato; garanzia il solo nuovo impianto; starter non finanziabile
      const starter = !!(await maybeOne(tx, 'SELECT 1 FROM agri_plots WHERE id = $1 AND origin = \'starter_grant\'', [i.plotId]));
      await commitFinancing(tx, i.worldId, i.companyId, { purpose: 'grove_renewal', assetAccount: IRRIGATION_ASSET_ACCOUNT, sourceType: RENEWAL_SOURCE, sourceRef: r.id, assetPriceEur: q.costEur, assetLifeAnnate: null,
        collateral: { kind: 'grove_renewal', assetRef: i.plotId, componentRef: r.id, owned: !starter, starterConcession: starter, onRentedProperty: false, bookValueEur: null } }, i.financing, i.now);
    } else await reserveCashV3522(tx, { worldId: i.worldId, companyId: i.companyId, sourceType: RENEWAL_SOURCE, sourceId: r.id, amount: q.costEur });
    // blocco delle altre lavorazioni sul lotto fino al termine (lock dell'appezzamento)
    await bookResources(tx, { worldId: i.worldId, companyId: i.companyId, sourceType: RENEWAL_SOURCE, sourceId: r.id, resources: [{ resourceKey: `plot:${i.plotId}`, from: i.now, to: ready }] });
    await scheduleEvent(tx, { worldId: i.worldId, companyId: i.companyId, type: 'AGRI_RENEWAL_COMPLETE', ...eventSpec('AGRI_RENEWAL_COMPLETE'), executeAt: ready, payload: { renewalId: r.id }, idempotencyKey: `agri-renewal:${r.id}` });
    await writeOutbox(tx, { worldId: i.worldId, companyId: i.companyId, type: 'AGRI_RENEWAL_STARTED', aggregateType: 'agri_plot', aggregateId: i.plotId, payload: { renewalId: r.id, costEur: q.costEur, readyAt: ready.toISOString() }, actor: `user:${i.userId}` });
    return { created: true, renewalId: r.id, readyAt: ready.toISOString() };
  });
}
export async function completeRenewal(tx: Tx, renewalId: string, at: Date): Promise<boolean> {
  const r = await maybeOne<{ world_id: string; company_id: string; plot_id: string; season_no: number; cost_eur: string; age_after: number; status: string }>(tx,
    'SELECT world_id, company_id, plot_id, season_no, cost_eur::text, age_after, status FROM agri_renewals WHERE id = $1 FOR UPDATE', [renewalId]);
  if (!r || r.status === 'completed') return false;
  await lockOwnCash(tx, r.company_id);
  const owned = !(await maybeOne(tx, 'SELECT 1 FROM agri_plots WHERE id = $1 AND origin = \'starter_grant\'', [r.plot_id])) && !!(await maybeOne(tx, 'SELECT 1 FROM agri_plots WHERE id = $1 AND company_id = $2', [r.plot_id, r.company_id]));
  const pay = await settlePurchase(tx, { companyId: r.company_id, sourceType: RENEWAL_SOURCE, sourceRef: renewalId, totalEur: r.cost_eur, at, cash: { sourceType: RENEWAL_SOURCE, sourceId: renewalId }, verify: { owned } });
  await postEntry(tx, { companyId: r.company_id, eventId: `agri-renewal:${renewalId}`, postingKey: 'capex', effectiveAt: at, description: `Rinnovo dell’impianto arboreo (CAPEX biologico, non acquisto di terreno)${pay.loanId ? ' con finanziamento strumentale' : ''}`,
    lines: [{ accountCode: IRRIGATION_ASSET_ACCOUNT, debit: r.cost_eur }, ...pay.lines] });
  const w = await loadWorldV3522(tx, r.world_id);
  const season = seasonPosition(w.clock, w.epoch, at).season;
  await tx.query('UPDATE agri_plot_state SET renewed_season_no = $2, renewal_age = $3, version = version + 1, updated_at = $4 WHERE plot_id = $1', [r.plot_id, season, r.age_after, at]);
  await tx.query(`UPDATE agri_renewals SET status = 'completed', completed_at = $2 WHERE id = $1`, [renewalId, at]);
  await releaseResources(tx, r.company_id, RENEWAL_SOURCE, renewalId, 'completed');
  await writeOutbox(tx, { worldId: r.world_id, companyId: r.company_id, type: 'AGRI_RENEWAL_COMPLETED', aggregateType: 'agri_plot', aggregateId: r.plot_id, payload: { renewalId, ageAfter: r.age_after }, actor: 'engine:3.5.22' });
  return true;
}

// ------------------------------------------------------------------------------------------------ OE-057 conferimento
/**
 * Porta di conferimento verso industria (M04) e mercato (M06/M09). Le destinazioni sono registrate dai moduli che le
 * implementano: questo modulo non anticipa capacità, prezzi, code o costi logistici. Il trasferimento conserva massa e
 * costo storico (nessun ricavo per trasferimento interno) e applica il decadimento della qualità maturato.
 */
export interface FreshDestination {
  key: string; label: string; module: string;
  availability(q: Queryable, companyId: string, districtId: string, lot?: { category: string; cultivar: string; kg: string; excludeSiteIds?: string[]; preferredSiteId?: string }): Promise<{ status: 'available' | 'unavailable'; reason: string | null; locationId?: string; siteId?: string }>;
  /** Chiamato nella stessa transazione dopo il trasferimento (es. ingresso nella coda industriale M04). */
  onDelivered?(tx: Tx, newLotId: string, at: Date, av: { locationId?: string; siteId?: string }): Promise<void>;
}
const destinations = new Map<string, FreshDestination>();
export function registerFreshDestination(d: FreshDestination): void { destinations.set(d.key, d); }
export function unregisterFreshDestination(key: string): void { destinations.delete(key); }
export const freshDestination = (key: string): FreshDestination | undefined => destinations.get(key);
registerFreshDestination({ key: 'own_facility', label: 'Sede integrata o frantoio proprio', module: 'M04',
  availability: async () => ({ status: 'unavailable', reason: 'Stabilimenti, code di crivellatura e molitura arrivano con il modulo industria (M04)' }) });
registerFreshDestination({ key: 'buyer', label: 'Vendita a un compratore effettivo', module: 'M06/M09',
  availability: async () => ({ status: 'unavailable', reason: 'Compratori, prezzi e logistica arrivano con mercato e logistica (M06/M09); nessuna vendita NPC automatica' }) });

/** Qualità attuale: `Q(t) = Q_snapshot·exp(−k·elapsed_real_h)`, k del lotto già moltiplicato per il danno di raccolta. */
export const decayedQuality = (q0: number, kPerH: number, from: Date, at: Date) => q0 * Math.exp(-kPerH * Math.max(0, at.getTime() - from.getTime()) / H_MS);

export async function freshHarvest(q: Queryable, companyId: string, now: Date) {
  const lots = await many<{ id: string; location_id: string; category_code: string; cultivar_code: string; harvest_season: number; quantity: string; reserved_quantity: string; book_value: string; quality_score: string; last_quality_at: Date; decay_per_hour: string; expires_at: Date | null; origin_region_id: string | null; attributes: { plotId?: string; method?: string; destination?: string; maturity?: unknown; tech?: string; origin?: unknown }; district_code: string }>(q,
    `SELECT l.id, l.location_id, l.category_code, l.cultivar_code, l.harvest_season, l.quantity::text, l.reserved_quantity::text, l.book_value::text, l.quality_score::text, l.last_quality_at, l.decay_per_hour::text, l.expires_at, l.origin_region_id, l.attributes, s.district_code
       FROM inventory_lots l JOIN storage_locations s ON s.id = l.location_id WHERE l.company_id = $1 AND l.product_code = 'FRESH_OLIVES' AND l.status = 'available' AND l.quantity > 0 AND s.type = 'field_buffer' ORDER BY l.produced_at, l.id`, [companyId]);
  const districts = [...new Set(lots.map((l) => l.district_code))];
  const byDistrict = districts.length ? districts : ['*']; // senza lotti: disponibilità generale della destinazione, con il suo motivo
  const dest = await Promise.all([...destinations.values()].map(async (d) => ({ key: d.key, label: d.label, module: d.module,
    byDistrict: Object.fromEntries(await Promise.all(byDistrict.map(async (x) => [x, await d.availability(q, companyId, x)]))) })));
  const groupKey = (l: typeof lots[number]) => [l.location_id, l.category_code, l.cultivar_code, l.harvest_season, l.origin_region_id, l.attributes.maturity ?? l.id, l.attributes.tech ?? l.id, l.attributes.method ?? l.id, l.attributes.destination ?? null, l.attributes.origin ?? null, l.decay_per_hour, l.expires_at, D(l.reserved_quantity).gt(0)];
  const deliverable = (l: typeof lots[number]) => D(l.reserved_quantity).eq(0) && (!l.expires_at || l.expires_at > now);
  return {
    groups: operationalGroups(lots.map(l => ({ id: l.id, key: groupKey(l), quantity: l.quantity, available: deliverable(l) ? l.quantity : '0', value: l.book_value, quality: decayedQuality(Number(l.quality_score), Number(l.decay_per_hour), l.last_quality_at, now) }))),
    lots: lots.map((l) => ({ id: l.id, groupKey: canonicalKey(groupKey(l)), deliverable: deliverable(l), maturity: l.attributes.maturity ?? null, tech: l.attributes.tech ?? null, category: l.category_code, cultivar: l.cultivar_code, seasonNo: l.harvest_season, districtId: l.district_code, kg: l.quantity, bookValueEur: D(l.book_value).toFixed(2),
      qualityAtHarvest: l.quality_score, qualityNow: decayedQuality(Number(l.quality_score), Number(l.decay_per_hour), l.last_quality_at, now).toFixed(2), method: l.attributes.method ?? null, plotId: l.attributes.plotId ?? null })),
    totals: { kg: lots.reduce((s, l) => s + Number(l.quantity), 0).toFixed(3), bookValueEur: lots.reduce((s, l) => s.plus(l.book_value), D(0)).toFixed(2) },
    destinations: dest,
    notes: ['Nessun deposito fresco: il raccolto attende in campo e la qualità decade (Master §5).', 'Il trasferimento interno non genera ricavo; massa e costo storico sono conservati.'],
  };
}

/** Trasferimento verso la destinazione registrata: lotto nuovo all'ubicazione di destinazione, stesso costo, qualità decaduta. */
type FreshTransfer = { fromLotId:string; toLotId:string; kg:string; bookValue:string; qualityAfter:string };
type DeliveryLot = { id:string; world_id:string; company_id:string; quantity:string; reserved_quantity:string; book_value:string; quality_score:string; last_quality_at:Date; decay_per_hour:string; category_code:string; cultivar_code:string; harvest_season:number; attributes:Record<string,unknown>; produced_at:Date; district_code:string; status:string; expires_at:Date|null; origin_region_id:string|null };
async function fieldLot(tx:Tx,companyId:string,id:string) {
  const l=await maybeOne<DeliveryLot>(tx,`SELECT l.*, l.quantity::text AS quantity,l.reserved_quantity::text AS reserved_quantity,l.book_value::text AS book_value,l.quality_score::text AS quality_score,l.decay_per_hour::text AS decay_per_hour,s.district_code FROM inventory_lots l JOIN storage_locations s ON s.id=l.location_id WHERE l.id=$1 AND l.company_id=$2 AND l.product_code='FRESH_OLIVES' AND s.type='field_buffer' FOR UPDATE OF l`,[id,companyId]);
  if(!l)throw new DomainError('NOT_FOUND','Lotto non presente in campo o non di proprietà');return l;
}
async function transferFresh(tx:Tx,d:FreshDestination,l:DeliveryLot,kg:string,now:Date,siteId?:string):Promise<FreshTransfer> {
  const qty=D(kg); if(l.status!=='available'||D(l.reserved_quantity).gt(0)||qty.lte(0)||qty.gt(l.quantity)||l.expires_at&&l.expires_at<=now)throw new DomainError('VALIDATION_ERROR','Lotto non disponibile per il conferimento');
  const av=await d.availability(tx,l.company_id,l.district_code,{category:l.category_code,cultivar:l.cultivar_code,kg:qty.toFixed(6), ...(siteId ? {preferredSiteId:siteId}: {})});
  if(av.status!=='available'||!av.locationId)throw new DomainError('PARAMETER_PENDING',av.reason??'Destinazione non disponibile');
  const value=qty.eq(l.quantity)?D(l.book_value):D(l.book_value).times(qty).div(l.quantity).toDecimalPlaces(4);
  const q1=decayedQuality(Number(l.quality_score),Number(l.decay_per_hour),l.last_quality_at,now);
  const to=await one<{id:string}>(tx,`INSERT INTO inventory_lots(world_id,company_id,location_id,product_code,category_code,unit,quantity,book_value,quality_score,last_quality_at,decay_per_hour,produced_at,cultivar_code,harvest_season,attributes,expires_at,origin_region_id) VALUES ($1,$2,$3,'FRESH_OLIVES',$4,'kg',$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) RETURNING id`,[l.world_id,l.company_id,av.locationId,l.category_code,qty.toFixed(6),value.toFixed(4),q1.toFixed(4),now,l.decay_per_hour,l.produced_at,l.cultivar_code,l.harvest_season,JSON.stringify({...l.attributes,lineage:l.id,destination:d.key,status:'delivered'}),l.expires_at,l.origin_region_id]);
  const ev=`agri-fresh-transfer:${to.id}`;
  for(const [id,type,k,v] of [[l.id,'transfer_out',qty.neg().toFixed(6),value.neg().toFixed(4)],[to.id,'transfer_in',qty.toFixed(6),value.toFixed(4)]])await tx.query(`INSERT INTO stock_movements(world_id,company_id,event_id,lot_id,movement_type,quantity,value,quality_at,created_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,[l.world_id,l.company_id,ev,id,type,k,v,q1.toFixed(4),now]);
  const remaining=D(l.quantity).minus(qty);await tx.query(`UPDATE inventory_lots SET quantity=$2,book_value=$3,status=CASE WHEN $2::numeric=0 THEN 'depleted'::lot_status ELSE status END WHERE id=$1`,[l.id,remaining.toFixed(6),D(l.book_value).minus(value).toFixed(4)]);
  await tx.query(`INSERT INTO lot_lineage(parent_lot_id,child_lot_id,consumed_quantity,unit) VALUES ($1,$2,$3,'kg')`,[l.id,to.id,qty.toFixed(6)]);
  await tx.query(`INSERT INTO agri_fresh_transfers(world_id,company_id,destination,from_lot_id,to_lot_id,kg,book_value,quality_before,quality_after,transferred_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,[l.world_id,l.company_id,d.key,l.id,to.id,qty.toFixed(6),value.toFixed(4),l.quality_score,q1.toFixed(4),now]);
  if(d.onDelivered)await d.onDelivered(tx,to.id,now,av);
  return {fromLotId:l.id,toLotId:to.id,kg:qty.toFixed(6),bookValue:value.toFixed(4),qualityAfter:q1.toFixed(4)};
}
export async function deliverFreshLots(pool:pg.Pool,i:{companyId:string;destination:string;lotIds:string[];now:Date}) {
 const d=destinations.get(i.destination);if(!d)throw new DomainError('NOT_FOUND','Destinazione inesistente');
 return withTx(pool,async tx=>{const out:FreshTransfer[]=[];for(const id of [...new Set(i.lotIds)].sort()){const l=await fieldLot(tx,i.companyId,id);out.push(await transferFresh(tx,d,l,l.quantity,i.now));}return {destination:d.key,transfers:out};});
}
class FreshPreviewRollback extends Error {constructor(readonly result:{kg:number;transfers:number}){super('preview rollback');}}
/** MAX per allocazione FEFO/qualità, usando realmente le riserve industriali in una transazione annullata. */
export async function deliverFreshGroup(pool:pg.Pool,i:{companyId:string;userId:string;lotIds:string[];now:Date;kg?:number;idempotencyKey?:string;preview:boolean}) {
 const d=destinations.get('own_facility');if(!d)throw new DomainError('NOT_FOUND','Destinazione inesistente');
 if(!i.lotIds.length||i.lotIds.length>1000||new Set(i.lotIds).size!==i.lotIds.length||i.kg!==undefined&&(!Number.isSafeInteger(i.kg)||i.kg<=0||i.kg>1e9)||!i.preview&&(i.kg===undefined||!i.idempotencyKey))throw new DomainError('VALIDATION_ERROR','Selezione, quantità intera o chiave non valida');
 try{return await withTx(pool,async tx=>{
  const execute=async()=>{
   const lots:DeliveryLot[]=[];for(const id of [...i.lotIds].sort())lots.push(await fieldLot(tx,i.companyId,id));
   lots.sort((a,b)=>(a.expires_at?.getTime()??Infinity)-(b.expires_at?.getTime()??Infinity)||decayedQuality(Number(a.quality_score),Number(a.decay_per_hour),a.last_quality_at,i.now)-decayedQuality(Number(b.quality_score),Number(b.decay_per_hour),b.last_quality_at,i.now)||a.id.localeCompare(b.id));
   let left=i.kg??1e9;const out:FreshTransfer[]=[];
   const attempt=async(l:DeliveryLot,n:number,keep:boolean,siteId?:string)=>{
    await tx.query('SAVEPOINT fresh_group_trial');
    try{const r=await transferFresh(tx,d,l,String(n),i.now,siteId);if(!keep)await tx.query('ROLLBACK TO SAVEPOINT fresh_group_trial');await tx.query('RELEASE SAVEPOINT fresh_group_trial');return r;}
    catch(e){await tx.query('ROLLBACK TO SAVEPOINT fresh_group_trial');await tx.query('RELEASE SAVEPOINT fresh_group_trial');if(e instanceof DomainError&&['NO_SILO_SPACE','NO_INOX_SPACE'].includes(String((e.details as Record<string,unknown>|undefined)?.reason)))return null;throw e;}
   };
   for(const l of lots){if(left<=0)break;if(l.status!=='available'||D(l.reserved_quantity).gt(0)||l.expires_at&&l.expires_at<=i.now)continue;
    const excluded:string[]=[]; let current=l;
    // Allocate deterministically across eligible local sites; each successful transfer updates the source remainder.
    while(left>0 && D(current.quantity).gte(1)) {
      const upper=Math.min(left,D(current.quantity).floor().toNumber());
      const av=await d.availability(tx,current.company_id,current.district_code,{category:current.category_code,cultivar:current.cultivar_code,kg:String(upper),excludeSiteIds:excluded});
      if(av.status!=='available'||!av.locationId)break;
      if(av.siteId && excluded.includes(av.siteId))break;
      let r=await attempt(current,upper,true,av.siteId);
      if(!r){let lo=1,hi=upper-1,best=0;while(lo<=hi){const mid=Math.floor((lo+hi)/2);if(await attempt(current,mid,false,av.siteId)){best=mid;lo=mid+1;}else hi=mid-1;}if(best>0)r=await attempt(current,best,true,av.siteId);}
      if(r){out.push(r);left-=Number(r.kg);current=await fieldLot(tx,i.companyId,current.id);}
      if(!av.siteId)break; excluded.push(av.siteId);
    }
   }
   const kg=out.reduce((n,r)=>n+Number(r.kg),0);
   if(i.preview)throw new FreshPreviewRollback({kg,transfers:out.length});
   if(left!==0)throw new DomainError('ACTION_BLOCKED','Capienza compatibile o raccolto libero insufficiente: ricalcola MAX',{reason:'FRESH_MAX_CHANGED',availableKg:kg});
   return {statusCode:200,body:{kg,transfers:out}};
  };
  if(i.preview)return (await execute()).body;
  return (await runIdempotent(tx,{actorId:i.userId,command:`fresh-group:${i.companyId}`,key:i.idempotencyKey!,body:{lotIds:[...i.lotIds].sort(),kg:i.kg}},execute)).body;
 });}catch(e){if(e instanceof FreshPreviewRollback)return e.result;throw e;}
}

// ------------------------------------------------------------------------------------------------ OE-095 Premium
/** Calendario avanzato (OE-095): orizzonte `clock.premium_schedule_days`; con Premium attivo le annate successive nell'orizzonte sono programmabili (M11-S02). */
export async function premiumCalendar(q: Queryable, worldId: string, companyId: string, now: Date) {
  const w = await loadWorldV3522(q, worldId);
  const days = w.reg.param<number>('clock.premium_schedule_days');
  const until = new Date(now.getTime() + days * 24 * H_MS);
  const sp = seasonPosition(w.clock, w.epoch, now);
  const seasons: Array<{ seasonNo: number; startsAt: string; endsAt: string }> = [];
  for (let s = sp.season; ; s++) { const b = seasonBounds(w.clock, w.epoch, s); if (b.startsAt.getTime() > until.getTime()) break; seasons.push({ seasonNo: s, startsAt: b.startsAt.toISOString(), endsAt: b.endsAt.toISOString() }); }
  const passes = await many<{ pass_id: string; plot_id: string; status: string; segments: Array<{ from: string; to: string }>; cost_eur: string }>(q,
    `SELECT pass_id, plot_id, status, segments, cost_eur::text, season_no FROM agri_passes WHERE company_id = $1 AND status IN ('authorized','running')`, [companyId]);
  const orders = await many<{ sku: string; deliver_at: Date; total_eur: string }>(q, `SELECT sku, deliver_at, total_eur::text FROM agri_material_orders WHERE company_id = $1 AND status = 'ordered' AND deliver_at <= $2`, [companyId, until]);
  const reserved = await one<{ r: string }>(q, `SELECT coalesce(sum(amount),0)::text AS r FROM cash_reservations WHERE company_id = $1 AND state = 'active'`, [companyId]);
  const prem = await premiumActive(q, companyId, now);
  const cash = await one<{ b: string }>(q, `SELECT balance::text AS b FROM accounts WHERE company_id = $1 AND code = '1000'`, [companyId]);
  return {
    horizonDays: days, until: until.toISOString(), seasons,
    entitlement: prem.active ? { status: 'active', reason: null, validUntil: prem.validUntil } : { status: 'base', reason: 'Piano Base: consultazione dell’orizzonte; programmare le annate successive richiede Premium (attivazione solo amministrativa per test)', validUntil: null },
    plannableSeasons: prem.active ? seasons.filter((x) => x.seasonNo > sp.season).map((x) => x.seasonNo) : [],
    items: [...passes.map((p) => ({ type: 'pass', label: `${p.pass_id}`, plotId: p.plot_id, at: p.segments[0]?.from ?? null, until: p.segments[p.segments.length - 1]?.to ?? null, costEur: p.cost_eur })),
      ...orders.map((o) => ({ type: 'delivery', label: `Consegna ${o.sku}`, plotId: null, at: o.deliver_at.toISOString(), until: null, costEur: o.total_eur }))].sort((a, b) => String(a.at).localeCompare(String(b.at))),
    funds: { cashEur: cash.b, reservedEur: reserved.r, availableEur: D(cash.b).minus(reserved.r).toFixed(2), conflict: D(cash.b).lt(reserved.r) },
    rules: ['Nessun bonus di produzione, prezzo, XP o capienza dal Premium (Master §17).', 'Nessun acquisto o credito autorizzato automaticamente.'],
  };
}
