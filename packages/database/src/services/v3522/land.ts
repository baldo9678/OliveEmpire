import { randomUUID, createHash } from 'node:crypto';
import { DomainError } from '@olive/shared';
import {
  ACCOUNT, biologicalAge, plotAge, districtById, districts, initialPlotState, landCatalog, matureKg, plantsPerHa, potentialKg, quoteLand, seasonPosition, skuById,
  ageHealthBand, starterGrantPlan, type LandQuote, type LandSku, type StarterGrantKind, type Tech,
} from '@olive/simulation/v3522';
import { D, toMoneyString } from '@olive/simulation';
import { many, maybeOne, one, withTx, type Queryable, type Tx } from '../../db';
import { postEntry } from '../ledger';
import { lockOwnCash } from '../context';
import { writeOutbox } from '../outbox';
import { commitFinancing, settlePurchase, type FinancingRequest } from './loans';
import { loadWorldV3522, type WorldV3522 } from './context';
import type pg from 'pg';

/**
 * M03-S01 — Terreni, acquisto NPC e stato agronomico persistente (Master §3).
 * Preventivo e conferma usano lo stesso calcolo (`computeQuote`); la conferma ricalcola sotto lock su:
 * azienda → riga del distretto → contatore SKU, poi paga e assegna il terreno nella stessa transazione.
 * Concessione starter (DEC-012, MIG-DISC-07): gratuita, una sola volta, fuori dal catalogo commerciale e dai contatori d'acquisto.
 */
const LAND_ENTRY = '1500';

export interface QuoteConstraints {
  companyAreaCap: { status: 'ok' | 'exceeded'; share: string; cap: string };
  /** Tetto sulla quota del raccolto diretto locale: nessun raccolto esiste ancora nel motore (M03-S03+). */
  directCropCap: { status: 'not_evaluable'; cap: string; reason: string };
}

export interface LandQuoteDto {
  sku: string; districtId: string; cultivar: string; tech: string; purchaseAge: number; ha: string;
  countBefore: number; baseLotEur: string; countFactor: string; districtFactor: string;
  priceEur: string; feeEur: string; totalEur: string;
  saturationBefore: string; saturationAfter: string; companyShareBefore: string; companyShareAfter: string;
  cashAvailableEur: string; affordable: boolean;
  constraints: QuoteConstraints;
  blocked: { code: string; reason: string } | null;
  /** Impronta dello stato che determina il prezzo: se cambia, il preventivo è obsoleto. */
  quoteToken: string;
}

interface QuoteState { sku: LandSku; districtId: string; nominalHa: number; countBefore: number; controlledBefore: string; companyBefore: string; quote: LandQuote }

async function currentSeasonNo(w: WorldV3522, now: Date): Promise<number> {
  return seasonPosition(w.clock, w.epoch, now).season;
}

async function readState(q: Queryable, w: WorldV3522, companyId: string, districtId: string, skuId: string, lock: boolean): Promise<QuoteState> {
  const sku = skuById(w.reg, skuId);
  if (!sku) throw new DomainError('NOT_FOUND', 'SKU inesistente nel catalogo fondiario');
  const district = districtById(w.reg, districtId);
  if (!district) throw new DomainError('NOT_FOUND', 'Distretto inesistente');
  if (district.cultivar !== sku.cultivar) throw new DomainError('SKU_NOT_PURCHASABLE', `Lo SKU ${sku.sku} non è venduto nel distretto ${districtId} (cultivar ${district.cultivar})`);
  if (lock) {
    await q.query('INSERT INTO district_land_ledger(world_id, district_id) VALUES ($1,$2) ON CONFLICT DO NOTHING', [w.id, districtId]);
    await q.query('INSERT INTO land_sku_counters(company_id, sku) VALUES ($1,$2) ON CONFLICT DO NOTHING', [companyId, sku.sku]);
  }
  const lk = lock ? ' FOR UPDATE' : '';
  const ledger = await maybeOne<{ controlled_ha: string }>(q, `SELECT controlled_ha::text FROM district_land_ledger WHERE world_id = $1 AND district_id = $2${lk}`, [w.id, districtId]);
  const counter = await maybeOne<{ count: number }>(q, `SELECT count FROM land_sku_counters WHERE company_id = $1 AND sku = $2${lk}`, [companyId, sku.sku]);
  const own = await one<{ ha: string }>(q, `SELECT coalesce(sum(ha),0)::text AS ha FROM agri_plots WHERE world_id = $1 AND company_id = $2 AND district_id = $3`, [w.id, companyId, districtId]);
  const controlledBefore = ledger?.controlled_ha ?? '0';
  const countBefore = counter?.count ?? 0;
  const quote = quoteLand(w.reg, { sku, countBefore, controlledHaBefore: controlledBefore, companyHaBefore: own.ha, nominalHa: district.nominalHa });
  return { sku, districtId, nominalHa: district.nominalHa, countBefore, controlledBefore, companyBefore: own.ha, quote };
}

function token(s: QuoteState): string {
  return createHash('sha256').update(`${s.sku.sku}|${s.districtId}|${s.countBefore}|${D(s.controlledBefore).toFixed(4)}|${D(s.companyBefore).toFixed(4)}|${s.quote.total.toFixed(2)}`).digest('hex').slice(0, 24);
}

function dto(w: WorldV3522, s: QuoteState, cash: string): LandQuoteDto {
  const q = s.quote;
  const cap = D(w.reg.param<number>('land.direct_crop_cap'));
  let blocked: LandQuoteDto['blocked'] = null;
  if (!s.sku.purchasable) blocked = { code: 'SKU_NOT_PURCHASABLE', reason: s.sku.notPurchasableReason ?? 'SKU non acquistabile' };
  else if (!q.withinCompanyAreaCap) blocked = { code: 'LAND_CAP_EXCEEDED', reason: `Superato il limite aziendale del ${q.companyAreaCap.times(100).toFixed(0)}% dell'area nominale del distretto` };
  const affordable = D(cash).gte(q.total);
  return {
    sku: s.sku.sku, districtId: s.districtId, cultivar: s.sku.cultivar, tech: s.sku.tech, purchaseAge: s.sku.purchaseAge, ha: D(s.sku.ha).toFixed(4),
    countBefore: s.countBefore, baseLotEur: toMoneyString(q.baseLot), countFactor: q.countFactor.toFixed(10), districtFactor: q.districtFactor.toFixed(10),
    priceEur: toMoneyString(q.price), feeEur: toMoneyString(q.fee), totalEur: toMoneyString(q.total),
    saturationBefore: D(s.controlledBefore).div(s.nominalHa).toFixed(6), saturationAfter: q.saturationAfter.toFixed(6),
    companyShareBefore: D(s.companyBefore).div(s.nominalHa).toFixed(6), companyShareAfter: q.companyShareAfter.toFixed(6),
    cashAvailableEur: toMoneyString(cash), affordable,
    constraints: {
      companyAreaCap: { status: q.withinCompanyAreaCap ? 'ok' : 'exceeded', share: q.companyShareAfter.toFixed(6), cap: q.companyAreaCap.toFixed(4) },
      directCropCap: { status: 'not_evaluable', cap: cap.toFixed(4), reason: 'Nessun raccolto diretto esiste ancora nel motore (raccolta M03-S03, acquisti NPC M06): limite non valutabile, non bloccante' },
    },
    blocked, quoteToken: token(s),
  };
}

async function availableCash(q: Queryable, companyId: string): Promise<string> {
  const r = await one<{ cash: string }>(q,
    `SELECT (coalesce((SELECT balance FROM accounts WHERE company_id = $1 AND code = '1000'),0)
           - coalesce((SELECT sum(amount) FROM cash_reservations WHERE company_id = $1 AND state = 'active'),0))::text AS cash`, [companyId]);
  return r.cash;
}

export async function quoteLandPurchase(q: Queryable, i: { worldId: string; companyId: string; districtId: string; sku: string }): Promise<LandQuoteDto> {
  const w = await loadWorldV3522(q, i.worldId);
  const s = await readState(q, w, i.companyId, i.districtId, i.sku, false);
  return dto(w, s, await availableCash(q, i.companyId));
}

export interface PurchaseLandInput { worldId: string; companyId: string; userId: string; districtId: string; sku: string; idempotencyKey: string; expectedTotalEur?: string; expectedToken?: string; now: Date; financing?: FinancingRequest }
export interface PurchaseLandResult { purchaseId: string; plotId: string; created: boolean; totalEur: string; quote: LandQuoteDto }

export async function purchaseLand(pool: pg.Pool, i: PurchaseLandInput): Promise<PurchaseLandResult> {
  if (!i.idempotencyKey || i.idempotencyKey.length < 8) throw new DomainError('IDEMPOTENCY_KEY_REQUIRED', 'Chiave di idempotenza obbligatoria (almeno 8 caratteri)');
  return withTx(pool, async (tx) => {
    const w = await loadWorldV3522(tx, i.worldId);
    // 1) lock azienda (serializza gli acquisti concorrenti dello stesso giocatore)
    await tx.query('SELECT 1 FROM companies WHERE id = $1 FOR UPDATE', [i.companyId]);
    const prev = await maybeOne<{ id: string; sku: string; district_id: string; plot_id: string; total_eur: string }>(tx,
      'SELECT id, sku, district_id, plot_id, total_eur::text FROM land_purchases WHERE company_id = $1 AND idempotency_key = $2', [i.companyId, i.idempotencyKey]);
    if (prev) {
      if (prev.sku !== i.sku || prev.district_id !== i.districtId) throw new DomainError('IDEMPOTENCY_KEY_REUSED', 'Chiave già usata per un altro acquisto');
      return { purchaseId: prev.id, plotId: prev.plot_id, created: false, totalEur: prev.total_eur, quote: dto(w, await readState(tx, w, i.companyId, i.districtId, i.sku, false), await availableCash(tx, i.companyId)) };
    }
    // 2) lock distretto e contatore SKU, preventivo ricalcolato sul commit
    const s = await readState(tx, w, i.companyId, i.districtId, i.sku, true);
    const cashBefore = await lockOwnCash(tx, i.companyId);
    const quote = dto(w, s, cashBefore.toFixed(2));
    if (quote.blocked) throw new DomainError(quote.blocked.code as 'SKU_NOT_PURCHASABLE' | 'LAND_CAP_EXCEEDED', quote.blocked.reason, { quote });
    if ((i.expectedTotalEur && i.expectedTotalEur !== quote.totalEur) || (i.expectedToken && i.expectedToken !== quote.quoteToken)) {
      throw new DomainError('QUOTE_EXPIRED', 'Il preventivo è cambiato: ricalcolato, conferma di nuovo', { quote });
    }
    if (!i.financing && cashBefore.lt(s.quote.total)) throw new DomainError('INSUFFICIENT_FUNDS', 'Liquidità propria insufficiente', { required: quote.totalEur, available: toMoneyString(cashBefore) });
    // 3) assegnazione: acquisto, terreno, stato, contatori, pagamento — tutto o niente
    const purchaseId = randomUUID();
    const seasonNo = await currentSeasonNo(w, i.now);
    const plot = await one<{ id: string }>(tx,
      `INSERT INTO agri_plots(world_id, company_id, district_id, sku, cultivar, tech, purchase_age, ha, acquired_season_no, acquired_at, origin, purchase_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'npc_purchase',$11) RETURNING id`,
      [w.id, i.companyId, i.districtId, s.sku.sku, s.sku.cultivar, s.sku.tech, s.sku.purchaseAge, s.sku.ha, seasonNo, i.now, purchaseId]);
    const st = initialPlotState(w.reg);
    await tx.query('INSERT INTO agri_plot_state(plot_id, health, fertility, reserves, state_season_no) VALUES ($1,$2,$3,$4,$5)', [plot.id, st.health, st.fertility, st.reserves, seasonNo]);
    await tx.query('UPDATE district_land_ledger SET controlled_ha = controlled_ha + $3, version = version + 1 WHERE world_id = $1 AND district_id = $2', [w.id, i.districtId, s.sku.ha]);
    await tx.query('UPDATE land_sku_counters SET count = count + 1 WHERE company_id = $1 AND sku = $2', [i.companyId, s.sku.sku]);
    // M08-S03: mutuo immobiliare richiesto con l'acquisto (garanzia: il terreno acquistato); erogazione diretta al venditore
    if (i.financing) await commitFinancing(tx, w.id, i.companyId, { purpose: 'land', assetAccount: '1500', sourceType: 'land_purchase', sourceRef: purchaseId, assetPriceEur: quote.totalEur, assetLifeAnnate: null,
      collateral: { kind: 'land_plot', assetRef: plot.id, componentRef: plot.id, owned: true, starterConcession: false, onRentedProperty: false, bookValueEur: null } }, i.financing, i.now);
    const pay = await settlePurchase(tx, { companyId: i.companyId, sourceType: 'land_purchase', sourceRef: purchaseId, totalEur: quote.totalEur, at: i.now, cash: null, verify: { owned: true } });
    // il costo di acquisizione (prezzo + fee, una sola volta) è capitalizzato nei terreni (DEC-021, da confermare)
    const posted = await postEntry(tx, {
      companyId: i.companyId, eventId: `land-purchase:${purchaseId}`, postingKey: 'purchase', effectiveAt: i.now,
      description: `Acquisto terreno ${s.sku.sku} (${s.districtId})${pay.loanId ? ' con mutuo immobiliare' : ''}`,
      lines: [{ accountCode: LAND_ENTRY, debit: quote.totalEur }, ...pay.lines],
    });
    await tx.query(
      `INSERT INTO land_purchases(id, world_id, company_id, idempotency_key, district_id, sku, ha, count_before, base_lot_eur, count_factor, district_factor,
         price_eur, fee_eur, total_eur, saturation_after, company_share_after, season_no, plot_id, journal_entry_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19)`,
      [purchaseId, w.id, i.companyId, i.idempotencyKey, i.districtId, s.sku.sku, s.sku.ha, s.countBefore, quote.baseLotEur, quote.countFactor, quote.districtFactor,
        quote.priceEur, quote.feeEur, quote.totalEur, quote.saturationAfter, quote.companyShareAfter, seasonNo, plot.id, posted.entryId]);
    await writeOutbox(tx, { worldId: w.id, companyId: i.companyId, type: 'LAND_PURCHASED', aggregateType: 'agri_plot', aggregateId: plot.id,
      payload: { sku: s.sku.sku, districtId: i.districtId, ha: s.sku.ha, totalEur: quote.totalEur, purchaseId }, actor: `user:${i.userId}` });
    return { purchaseId, plotId: plot.id, created: true, totalEur: quote.totalEur, quote };
  });
}

export interface StarterGrantDto {
  plotId: string; kind: StarterGrantKind; sku: string | null; districtId: string; cultivar: string; tech: string; ha: string; initialAge: number; seasonNo: number;
  /** Valore contabile di apertura: concessione gratuita, costo storico nullo, nessuna scrittura di ledger (DEC-024, da confermare). */
  bookValueEur: string;
  /** Solo informativo (ettari × prezzo base dello SKU di riferimento); nullo per la concessione dal registro. Non è un valore contabile. */
  referenceValueEur: string | null;
}

async function readGrant(q: Queryable, companyId: string): Promise<StarterGrantDto | null> {
  const r = await maybeOne<{ plot_id: string; kind: StarterGrantKind; sku: string | null; district_id: string; cultivar: string; tech: string; ha: string; initial_age: number; season_no: number; book_value_eur: string; reference_value_eur: string | null }>(q,
    'SELECT plot_id, kind, sku, district_id, cultivar, tech, ha::text, initial_age, season_no, book_value_eur::text, reference_value_eur::text FROM starter_grants WHERE company_id = $1', [companyId]);
  return r ? { plotId: r.plot_id, kind: r.kind, sku: r.sku, districtId: r.district_id, cultivar: r.cultivar, tech: r.tech, ha: D(r.ha).toFixed(4), initialAge: r.initial_age, seasonNo: r.season_no,
    bookValueEur: r.book_value_eur, referenceValueEur: r.reference_value_eur } : null;
}

/**
 * Assegna l'appezzamento starter gratuito dalla scelta registrata in onboarding (DEC-012, MIG-DISC-07). Eseguita nella
 * transazione del chiamante. Idempotente: la chiave naturale è l'azienda (starter_grants.company_id, indice unico sui
 * terreni `starter_grant`), quindi una ripetizione o una corsa parallela non crea un secondo terreno.
 * Nessuna scrittura di ledger (gratuito); concorre a superficie del distretto; non tocca i contatori d'acquisto NPC.
 */
export async function assignStarterLand(tx: Tx, i: { companyId: string; now: Date; actor: string }): Promise<{ created: boolean; grant: StarterGrantDto }> {
  const ob = await maybeOne<{ world_id: string; starter_district_id: string | null; starter_cultivar: string | null; starter_tech: string | null; starter_land_status: string }>(tx,
    'SELECT world_id, starter_district_id, starter_cultivar, starter_tech, starter_land_status FROM company_onboarding WHERE company_id = $1 FOR UPDATE', [i.companyId]);
  if (!ob || ob.starter_land_status === 'not_chosen' || !ob.starter_district_id || !ob.starter_cultivar || !ob.starter_tech) {
    throw new DomainError('FORBIDDEN', 'Scegliere prima distretto, cultivar e sistema iniziali');
  }
  const prev = await readGrant(tx, i.companyId);
  if (prev) {
    if (ob.starter_land_status !== 'assigned') await tx.query(`UPDATE company_onboarding SET starter_land_status = 'assigned' WHERE company_id = $1`, [i.companyId]);
    return { created: false, grant: prev };
  }
  const w = await loadWorldV3522(tx, ob.world_id);
  const plan = starterGrantPlan(w.reg, ob.starter_district_id, ob.starter_cultivar, ob.starter_tech);
  if (!plan) throw new DomainError('VALIDATION_ERROR', 'Concessione starter non prevista per questa combinazione nel Balance del mondo');
  await tx.query('INSERT INTO district_land_ledger(world_id, district_id) VALUES ($1,$2) ON CONFLICT DO NOTHING', [w.id, plan.districtId]);
  await tx.query('SELECT 1 FROM district_land_ledger WHERE world_id = $1 AND district_id = $2 FOR UPDATE', [w.id, plan.districtId]);
  const seasonNo = await currentSeasonNo(w, i.now);
  const plot = await one<{ id: string }>(tx,
    `INSERT INTO agri_plots(world_id, company_id, district_id, sku, cultivar, tech, purchase_age, ha, acquired_season_no, acquired_at, origin, purchase_id)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'starter_grant',NULL) RETURNING id`,
    [w.id, i.companyId, plan.districtId, plan.sku, plan.cultivar, plan.tech, plan.initialAge, plan.ha, seasonNo, i.now]);
  const st = initialPlotState(w.reg);
  await tx.query('INSERT INTO agri_plot_state(plot_id, health, fertility, reserves, state_season_no) VALUES ($1,$2,$3,$4,$5)', [plot.id, st.health, st.fertility, st.reserves, seasonNo]);
  await tx.query('UPDATE district_land_ledger SET controlled_ha = controlled_ha + $3, version = version + 1 WHERE world_id = $1 AND district_id = $2', [w.id, plan.districtId, plan.ha]);
  await tx.query(
    `INSERT INTO starter_grants(company_id, world_id, balance_version_id, district_id, cultivar, tech, ha, initial_age, kind, sku, plot_id, season_no, book_value_eur, reference_value_eur)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,0,$13)`,
    [i.companyId, w.id, w.balanceVersionId, plan.districtId, plan.cultivar, plan.tech, plan.ha, plan.initialAge, plan.kind, plan.sku, plot.id, seasonNo, plan.referenceValueEur]);
  await tx.query(`UPDATE company_onboarding SET starter_land_status = 'assigned' WHERE company_id = $1`, [i.companyId]);
  await writeOutbox(tx, { worldId: w.id, companyId: i.companyId, type: 'STARTER_LAND_GRANTED', aggregateType: 'agri_plot', aggregateId: plot.id,
    payload: { districtId: plan.districtId, cultivar: plan.cultivar, tech: plan.tech, ha: plan.ha, initialAge: plan.initialAge, kind: plan.kind, sku: plan.sku }, actor: i.actor });
  return { created: true, grant: (await readGrant(tx, i.companyId))! };
}

// ----------------------------------------------------------------------------------------------------- viste di lettura
export interface PlotDto {
  id: string; districtId: string; locality: string; sku: string | null; cultivar: string; tech: string; ha: string; plants: number;
  purchaseAge: number; biologicalAge: number; origin: string; acquiredSeasonNo: number;
  health: string; fertility: string; reserves: string; stateSeasonNo: number;
  potentialKg: string; matureKg: string; potentialShare: string; ageHealthMultiplier: string;
}

export async function listPlots(q: Queryable, worldId: string, companyId: string, now: Date, filter?: { districtId?: string; plotId?: string }): Promise<PlotDto[]> {
  const w = await loadWorldV3522(q, worldId);
  const season = await currentSeasonNo(w, now);
  const rows = await many<{ id: string; district_id: string; sku: string | null; cultivar: string; tech: Tech; ha: string; purchase_age: number; origin: string; acquired_season_no: number;
    health: string; fertility: string; reserves: string; state_season_no: number; renewed_season_no: number | null; renewal_age: number | null; paused_annate: number }>(q,
    `SELECT p.id, p.district_id, p.sku, p.cultivar, p.tech, p.ha::text, p.purchase_age, p.origin, p.acquired_season_no,
            s.health::text, s.fertility::text, s.reserves::text, s.state_season_no, s.renewed_season_no, s.renewal_age, s.paused_annate
       FROM agri_plots p JOIN agri_plot_state s ON s.plot_id = p.id
      WHERE p.world_id = $1 AND p.company_id = $2 AND ($3::text IS NULL OR p.district_id = $3) AND ($4::uuid IS NULL OR p.id = $4)
      ORDER BY p.acquired_at, p.id`, [worldId, companyId, filter?.districtId ?? null, filter?.plotId ?? null]);
  return rows.map((r) => {
    const age = plotAge(r.purchase_age, r.acquired_season_no + r.paused_annate, season, { seasonNo: r.renewed_season_no, age: r.renewal_age });
    const pot = potentialKg(w.reg, { cultivar: r.cultivar, tech: r.tech, ha: r.ha, age });
    const mature = matureKg(w.reg, { cultivar: r.cultivar, tech: r.tech, ha: r.ha });
    return {
      id: r.id, districtId: r.district_id, locality: districtById(w.reg, r.district_id)?.locality ?? r.district_id, sku: r.sku, cultivar: r.cultivar, tech: r.tech,
      ha: D(r.ha).toFixed(4), plants: D(r.ha).times(plantsPerHa(w.reg, r.tech)).round().toNumber(), purchaseAge: r.purchase_age, biologicalAge: age, origin: r.origin, acquiredSeasonNo: r.acquired_season_no,
      health: r.health, fertility: r.fertility, reserves: r.reserves, stateSeasonNo: r.state_season_no,
      potentialKg: pot.toFixed(0), matureKg: mature.toFixed(0), potentialShare: mature.gt(0) ? pot.div(mature).toFixed(4) : '0', ageHealthMultiplier: String(ageHealthBand(w.reg, age).multiplier),
    };
  });
}

export interface DistrictDto {
  districtId: string; country: string; locality: string; cultivar: string; nominalHa: number;
  controlledHa: string; saturation: string; companyHa: string; companyShare: string; companyAreaCap: string; skuCount: number; purchasableSkuCount: number;
}

export async function listDistricts(q: Queryable, worldId: string, companyId: string): Promise<DistrictDto[]> {
  const w = await loadWorldV3522(q, worldId);
  const led = new Map((await many<{ district_id: string; controlled_ha: string }>(q, 'SELECT district_id, controlled_ha::text FROM district_land_ledger WHERE world_id = $1', [worldId])).map((r) => [r.district_id, r.controlled_ha]));
  const own = new Map((await many<{ district_id: string; ha: string }>(q, 'SELECT district_id, sum(ha)::text AS ha FROM agri_plots WHERE world_id = $1 AND company_id = $2 GROUP BY district_id', [worldId, companyId])).map((r) => [r.district_id, r.ha]));
  const cat = landCatalog(w.reg);
  const cap = D(w.reg.param<number>('land.company_area_cap')).toFixed(4);
  return districts(w.reg).map((d) => {
    const skus = cat.filter((c) => c.cultivar === d.cultivar);
    return {
      districtId: d.districtId, country: d.country, locality: d.locality, cultivar: d.cultivar, nominalHa: d.nominalHa,
      controlledHa: D(led.get(d.districtId) ?? 0).toFixed(4), saturation: D(led.get(d.districtId) ?? 0).div(d.nominalHa).toFixed(6),
      companyHa: D(own.get(d.districtId) ?? 0).toFixed(4), companyShare: D(own.get(d.districtId) ?? 0).div(d.nominalHa).toFixed(6), companyAreaCap: cap,
      skuCount: skus.length, purchasableSkuCount: skus.filter((s) => s.purchasable).length,
    };
  });
}

export interface CatalogRowDto {
  sku: string; cultivar: string; tech: string; purchaseAge: number; ha: string; basePricePerHa: string;
  purchasable: boolean; notPurchasableReason: string | null; plants: number; potentialKg: string; potentialShare: string;
  quote: LandQuoteDto | null;
}

export async function districtCatalog(q: Queryable, worldId: string, companyId: string, districtId: string): Promise<{ district: DistrictDto; rows: CatalogRowDto[] }> {
  const w = await loadWorldV3522(q, worldId);
  const district = (await listDistricts(q, worldId, companyId)).find((d) => d.districtId === districtId);
  if (!district) throw new DomainError('NOT_FOUND', 'Distretto inesistente');
  const cash = await availableCash(q, companyId);
  const rows: CatalogRowDto[] = [];
  for (const s of landCatalog(w.reg).filter((c) => c.cultivar === district.cultivar)) {
    const state = await readState(q, w, companyId, districtId, s.sku, false);
    const mature = matureKg(w.reg, { cultivar: s.cultivar, tech: s.tech, ha: s.ha });
    const pot = potentialKg(w.reg, { cultivar: s.cultivar, tech: s.tech, ha: s.ha, age: s.purchaseAge });
    rows.push({
      sku: s.sku, cultivar: s.cultivar, tech: s.tech, purchaseAge: s.purchaseAge, ha: D(s.ha).toFixed(4), basePricePerHa: toMoneyString(s.basePricePerHa),
      purchasable: s.purchasable, notPurchasableReason: s.notPurchasableReason, plants: D(s.ha).times(plantsPerHa(w.reg, s.tech)).round().toNumber(),
      potentialKg: pot.toFixed(0), potentialShare: mature.gt(0) ? pot.div(mature).toFixed(4) : '0', quote: dto(w, state, cash),
    });
  }
  return { district, rows };
}

export async function listPurchases(q: Queryable, companyId: string, limit = 50) {
  return many<{ id: string; district_id: string; sku: string; ha: string; count_before: number; price_eur: string; fee_eur: string; total_eur: string; season_no: number; plot_id: string; created_at: Date }>(q,
    `SELECT id, district_id, sku, ha::text, count_before, price_eur::text, fee_eur::text, total_eur::text, season_no, plot_id, created_at
       FROM land_purchases WHERE company_id = $1 ORDER BY created_at DESC, id LIMIT $2`, [companyId, limit]);
}

/** Stato della concessione starter: assegnata con la scelta in onboarding; `grant` descrive terreno e valorizzazione. */
export async function starterLandStatus(q: Queryable, companyId: string): Promise<{ status: string; reason: string | null; choice: { districtId: string; cultivar: string; tech: string } | null; grant: StarterGrantDto | null }> {
  const r = await maybeOne<{ starter_land_status: string; starter_district_id: string | null; starter_cultivar: string | null; starter_tech: string | null }>(q,
    'SELECT starter_land_status, starter_district_id, starter_cultivar, starter_tech FROM company_onboarding WHERE company_id = $1', [companyId]);
  if (!r) return { status: 'not_chosen', reason: null, choice: null, grant: null };
  return {
    status: r.starter_land_status,
    reason: r.starter_land_status === 'choice_recorded_land_blocked' ? 'Scelta registrata ma terreno non ancora assegnato: ripeti la conferma della scelta iniziale.' : null,
    choice: r.starter_district_id ? { districtId: r.starter_district_id, cultivar: r.starter_cultivar!, tech: r.starter_tech! } : null,
    grant: await readGrant(q, companyId),
  };
}
