import { containerEmptied } from './warehouse';
/**
 * M12-B01 — Mercato NPC SPERIMENTALE dell'alpha sandbox (P0-12, approvato solo per l'alpha privata).
 *
 * Attivo esclusivamente per i mondi registrati in `alpha_market_worlds`; la registrazione è ammessa solo fuori
 * produzione e su mondi con orologio virtuale, e la fa soltanto il server sandbox. Le rotte esistono solo lì.
 *  - Offerta NPC annuale per azienda, distretto e prodotto = k × capacità compatibile delle linee attive nel distretto
 *    (ritmo per ora reale × `clock.industrial_campaign_h`), entro il tetto distrettuale f × produzione potenziale dei
 *    terreni NPC; acquisti solo nella finestra di raccolta della cultivar del distretto (Master §9: «solo in campagna»),
 *    consegna locale col trasporto `market.local_fresh_*` capitalizzato, lotto in coda della sede.
 *  - Domanda NPC condivisa per distretto, prodotto e annata, ritiro presso il venditore (nessun costo di trasporto):
 *    fresco = m × produzione potenziale dei terreni dei giocatori (approvato per l'alpha, B01);
 *    sfuso (DEC-246 B, M12-B02) = λ × potenziale NPC del distretto (f × ettari NPC × resa, lo stesso tetto che limita
 *    l'offerta) × quota olio / densità, indipendente dagli ettari del singolo giocatore; semilavorati da mensa (DEC-244)
 *    = λ_semi × potenziale NPC. λ e λ_semi sono SPERIMENTALI (non definitivi, in attesa della calibrazione P0-12).
 *  - Prezzo dello sfuso (DEC-242, Master §9): ancora `seed_bulk_Q90_eur_L` + pass-through, qualità una volta; vergine
 *    con lo stesso prezzo (tetto di Q della classe) e segmento `vergine`; lampante non alimentare: non vendibile.
 *  - Nessun riporto: una riserva per annata. Provenienza `origin: npc_purchase` sul lotto; i lotti freschi d'origine NPC
 *    (anche dopo divisioni senza trasformazione) non si rivendono agli NPC.
 *  - Prezzi da `@olive/simulation` `npcSupplyTotal` (≥ Pbase) e `npcDemandTotal` (≤ Pbase): nessun arbitraggio.
 */
import { DomainError } from '@olive/shared';
import { D, toMoneyString, type Decimal } from '@olive/simulation';
import { lampanteNfPrice, tableQualityNow, tableSemiQualityFactor, ALPHA_NPC_SCENARIOS, BULK_SEGMENT, ALPHA_SEGMENT, alphaPbase, bulkOilPrice, tableSemiPrice, cultivarHarvestWindows, harvestMaturity, compatibleTableMethods, localFreshFreight, npcDemandTotal, npcSupplyTotal, oilQuality, plotAge, potentialKg, seasonPosition, type AlphaNpcParams, type AlphaNpcProduct, type Tech } from '@olive/simulation/v3522';
import { many, maybeOne, one, withTx, type Queryable, type Tx } from '../../db';
import { postEntry } from '../ledger';
import { lockOwnCash } from '../context';
import { loadWorldV3522, type WorldV3522 } from './context';
import { INVENTORY_ACCOUNT } from './agri-assets';
import { blockedError, type SiteRow } from './industry';
import { enqueueFreshLot, siteFamilyRatePerRealH, siteProcessEstimate } from './industry-pipeline';
import { currentAnalysis } from './industry-oil';
import { decayedQuality } from './agri-planning';
import { consumeSupply, supplyPrice, supplyState } from './alpha-npc-supply';
import { inventoryOutflowCents } from './agri-ops';
import { consumeReservedLot, reserveLot } from './reservations';
import { coverWithRevolving, revolvingDrawable, repayFromCollection } from './revolving';
import { npcLiquidationActive } from './npc-liquidation-curve';
import { lockNpcLiquidationCompany, npcSemiCompanyView, npcSemiDistrictView, npcSemiSaleState, assertNpcSemiQuantity, npcSemiSalePrice, npcSemiQuotaKg, consumeNpcSemiDemand } from './npc-liquidation';
import type pg from 'pg';

const REVENUE: Record<AlphaNpcProduct, string> = { fresh_oil: '4000', fresh_table: '4000', bulk_oil: '4100', table_semi: '4100', lampante_nf: '4100' };
/** Chiave del bacino di domanda: con DEC-254 fresco da olio e da mensa condividono un unico bacino del fresco (stesso potenziale NPC). */
export const demandPoolKey = (p: AlphaNpcProduct, params: AlphaNpcParams): string => ((p === 'fresh_oil' || p === 'fresh_table') && params.freshBasis === 'npc' ? 'fresh_all' : p);
const TABLE_OLIVES = 'TABLE_OLIVES';
const COGS = '5000';
const H = 3_600_000;
const n = (x: Decimal | number) => Number(D(x).toFixed(3));
/** Quantità disponibile mostrata e allocabile: troncata (mai arrotondata per eccesso oltre il disponibile reale). */
const nDown = (x: Decimal | number) => Number(D(x).toDecimalPlaces(3, 1 /* ROUND_DOWN */).toFixed(3));

/** Guardia: mai in produzione, solo mondi con orologio virtuale registrati dal sandbox. */
export async function alphaMarketParams(q: Queryable, worldId: string): Promise<AlphaNpcParams> {
  if (process.env.NODE_ENV === 'production') throw blockedError('ALPHA_DISABLED', 'Mercato NPC sperimentale vietato in produzione');
  const r = await maybeOne<{ params: AlphaNpcParams; clock_mode: string }>(q, `SELECT a.params, w.clock_mode FROM alpha_market_worlds a JOIN worlds w ON w.id = a.world_id WHERE a.world_id = $1`, [worldId]);
  if (!r || r.clock_mode !== 'virtual') throw blockedError('ALPHA_DISABLED', 'Mercato NPC sperimentale non attivo in questo mondo (solo alpha sandbox)');
  return r.params;
}
/** Registrazione del mondo (solo sandbox): scenario approvato o alternativo documentato. */
export async function enableAlphaMarket(q: Queryable, worldId: string, scenario = 'base', override: Partial<Omit<AlphaNpcParams, 'scenario'>> = {}): Promise<AlphaNpcParams> {
  if (process.env.NODE_ENV === 'production') throw new Error('Mercato NPC sperimentale vietato in produzione');
  const s0 = ALPHA_NPC_SCENARIOS[scenario]; if (!s0) throw new Error(`Scenario sconosciuto: ${scenario}`);
  // M12-B03: scenari di sensibilità autorizzati solo come esperimento (k, f, m, λ, λ_semi); nessun effetto sul Balance
  for (const [k, v] of Object.entries(override)) if (typeof v !== 'number' || !(v > 0) || !Number.isFinite(v)) throw new Error(`Parametro sperimentale non valido: ${k}`);
  const p: AlphaNpcParams = Object.keys(override).length ? { ...s0, ...override, scenario: `${scenario}+${Object.entries(override).map(([k, v]) => `${k}=${v}`).join(',')}` } : s0;
  const w = await one<{ clock_mode: string }>(q, 'SELECT clock_mode FROM worlds WHERE id = $1', [worldId]);
  if (w.clock_mode !== 'virtual') throw new Error('Mercato NPC sperimentale ammesso solo su mondi con orologio virtuale');
  await q.query(`INSERT INTO alpha_market_worlds(world_id, params) VALUES ($1,$2) ON CONFLICT (world_id) DO UPDATE SET params = EXCLUDED.params`, [worldId, JSON.stringify(p)]);
  return p;
}

const districtOf = (w: WorldV3522, districtId: string) => { const d = w.reg.param<Array<{ district_id: string; cultivar: string; ha_totali: number }>>('land.districts').find((x) => x.district_id === districtId); if (!d) throw new DomainError('NOT_FOUND', 'Distretto inesistente'); return d; };
const seasonOf = (w: WorldV3522, at: Date) => seasonPosition(w.clock, w.epoch, at);
/** kg di olive equivalenti per unità di un acquisto registrato (fresco 1; sfuso densità/resa massica; semilavorato 1/resa seed). */
export const kgEqOfTrade = (w: WorldV3522) => (t: { product: string; cultivar: string | null; detail: Record<string, unknown> | null }): number => {
  if (t.product === 'bulk_oil') { const rp = w.reg.param<{ baseline_oil_density: number; baseline_cultivar: Record<string, { oil_mass_fraction: number }> }>('market.reference_pass_through'); return rp.baseline_oil_density / rp.baseline_cultivar[t.cultivar ?? '']!.oil_mass_fraction; }
  if (t.product === 'table_semi') { const r = tableSemiPrice(w.reg, t.cultivar ?? '', String(t.detail?.method ?? ''), 'intere'); return r ? 1 / r.row.seed_yield : 1; }
  return 1;
};
/** N3: se prezzo o disponibilità sono cambiati, nessuna conferma silenziosa: errore con il nuovo preventivo da confermare. */
export const quoteChanged = (quote: unknown, total: string) => new DomainError('ACTION_BLOCKED', `Il preventivo è cambiato (nuovo totale ${total} €): confermare il nuovo preventivo`, { reason: 'QUOTE_CHANGED', quote });
const productOfCategory = (cat: string): AlphaNpcProduct | null => (cat === 'oil' ? 'fresh_oil' : cat.startsWith('table_') ? 'fresh_table' : null);
const familyOf = (p: AlphaNpcProduct) => (p === 'fresh_oil' ? 'FR' : 'CR');
const accepts = (policy: string, p: AlphaNpcProduct) => (p === 'fresh_oil' ? policy !== 'table' : policy !== 'oil');

/** Produzione potenziale dei terreni dei giocatori nel distretto all'annata (età al netto delle annate in vacanza). */
async function playersPotentialKg(q: Queryable, w: WorldV3522, districtId: string, season: number): Promise<{ kg: Decimal; ha: Decimal }> {
  const rows = await many<{ cultivar: string; tech: Tech; ha: string; purchase_age: number; acq: number; renewed_season_no: number | null; renewal_age: number | null }>(q,
    `SELECT p.cultivar, p.tech, p.ha::text, p.purchase_age, p.acquired_season_no + coalesce(s.paused_annate,0) AS acq, s.renewed_season_no, s.renewal_age
       FROM agri_plots p LEFT JOIN agri_plot_state s ON s.plot_id = p.id WHERE p.world_id = $1 AND p.district_id = $2`, [w.id, districtId]);
  let kg = D(0); let ha = D(0);
  for (const r of rows) { ha = ha.plus(r.ha); kg = kg.plus(potentialKg(w.reg, { cultivar: r.cultivar, tech: r.tech, ha: r.ha, age: plotAge(r.purchase_age, r.acq, season, { seasonNo: r.renewed_season_no, age: r.renewal_age }) })); }
  return { kg, ha };
}
/** Potenziale produttivo NPC del distretto all'annata: f × (ettari totali − ettari dei giocatori) × resa T (tetto approvato per l'alpha). */
export async function npcPotentialKg(q: Queryable, w: WorldV3522, params: AlphaNpcParams, districtId: string, season: number): Promise<Decimal> {
  const d = districtOf(w, districtId); const players = await playersPotentialKg(q, w, districtId, season);
  const npcHa = D(d.ha_totali).minus(players.ha); const yieldT = D(w.reg.param<number>(`cultivars.${d.cultivar}.yield_T_kg_ha`)).times(w.reg.param<number>('agriculture.tech.T.yield_factor'));
  return D(params.f).times(npcHa.gt(0) ? npcHa : 0).times(yieldT).toDecimalPlaces(3);
}
export async function compatibleCapacityKg(q: Queryable, w: WorldV3522, companyId: string, districtId: string, p: AlphaNpcProduct): Promise<Decimal> {
  const sites = await many<{ id: string; intake_policy: string }>(q, `SELECT id, intake_policy FROM ind_sites WHERE company_id = $1 AND district_id = $2 AND status = 'active'`, [companyId, districtId]);
  let rate = D(0);
  for (const s of sites) if (accepts(s.intake_policy, p)) rate = rate.plus(await siteFamilyRatePerRealH(q, w, s.id, familyOf(p)));
  return rate.times(w.reg.param<number>('clock.industrial_campaign_h'));
}
/** Domanda condivisa dell'annata (creata al primo uso, mai rigenerata nell'annata). */
async function demandPool(tx: Tx, w: WorldV3522, params: AlphaNpcParams, districtId: string, p: AlphaNpcProduct, season: number, at: Date) {
  const key = demandPoolKey(p, params);
  const cur = await maybeOne<{ d0: string; remaining: string }>(tx, `SELECT d0::text, remaining::text FROM alpha_npc_demand_pools WHERE world_id = $1 AND district_id = $2 AND product = $3 AND season_no = $4 FOR UPDATE`, [w.id, districtId, key, season]);
  if (cur) return { d0: Number(cur.d0), remaining: Number(cur.remaining), key };
  const d = districtOf(w, districtId);
  const rp = w.reg.param<{ baseline_oil_density: number; baseline_cultivar: Record<string, { oil_mass_fraction: number }> }>('market.reference_pass_through');
  const oilL = (kg: Decimal) => kg.times(rp.baseline_cultivar[d.cultivar]!.oil_mass_fraction).div(rp.baseline_oil_density);
  let d0: Decimal; let basis: string;
  if (p === 'bulk_oil') { // DEC-246 B: dal potenziale NPC del distretto, mai dagli ettari dei giocatori
    d0 = oilL(await npcPotentialKg(tx, w, params, districtId, season)).times(params.lambda ?? 1); basis = 'npc_potential';
  } else if (p === 'lampante_nf') { // DEC-247-NF: domanda non alimentare separata, λ_NF × domanda di riferimento dello sfuso
    d0 = oilL(await npcPotentialKg(tx, w, params, districtId, season)).times(params.lambdaNF ?? 0); basis = 'npc_potential_nf';
  } else if (p === 'table_semi') { // DEC-244: semilavorati da mensa, kg di prodotto; sperimentale
    d0 = (await npcPotentialKg(tx, w, params, districtId, season)).times(params.lambdaSemi ?? 1); basis = 'npc_potential';
  } else if (params.freshBasis === 'npc') { // DEC-254: λ_fresco = λ sul potenziale NPC, bacino unico del fresco (olio + mensa)
    d0 = (await npcPotentialKg(tx, w, params, districtId, season)).times(params.lambda ?? 1); basis = 'npc_potential_fresh';
  } else { d0 = (await playersPotentialKg(tx, w, districtId, season)).kg.times(params.m); basis = 'players_potential'; }
  d0 = d0.toDecimalPlaces(3);
  await tx.query(`INSERT INTO alpha_npc_demand_pools(world_id, district_id, product, season_no, cultivar, unit, d0, remaining, created_at, basis) VALUES ($1,$2,$3,$4,$5,$6,$7,$7,$8,$9) ON CONFLICT DO NOTHING`,
    [w.id, districtId, key, season, d.cultivar, p === 'bulk_oil' || p === 'lampante_nf' ? 'l' : 'kg', d0.toFixed(3), at, basis]);
  const r = await one<{ d0: string; remaining: string }>(tx, `SELECT d0::text, remaining::text FROM alpha_npc_demand_pools WHERE world_id = $1 AND district_id = $2 AND product = $3 AND season_no = $4 FOR UPDATE`, [w.id, districtId, key, season]);
  return { d0: Number(r.d0), remaining: Number(r.remaining), key };
}
const inWindow = (w: WorldV3522, cultivar: string, p: AlphaNpcProduct, at: Date) => {
  const win = cultivarHarvestWindows(w.reg, cultivar); const h = seasonOf(w, at).elapsedH.toNumber();
  const x = p === 'fresh_oil' ? win.oil : win.table; return !!x && h >= x[0] && h <= x[1];
};

// ------------------------------------------------------------------------------------------------ acquisto dagli NPC
export interface NpcBuyInput { expectedMaturity?: string; worldId: string; companyId: string; siteId: string; product: 'fresh_oil' | 'fresh_table'; category?: string; kg: number; idempotencyKey: string; expectedTotalEur?: string; now: Date; commit: boolean }
export async function npcBuy(pool: pg.Pool, i: NpcBuyInput) {
  return withTx(pool, async (tx) => {
    const params = await alphaMarketParams(tx, i.worldId); const w = await loadWorldV3522(tx, i.worldId);
    if (i.commit) { const prev = await maybeOne<{ lot_id: string; goods_eur: string; freight_eur: string }>(tx, `SELECT lot_id, goods_eur::text, freight_eur::text FROM alpha_npc_trades WHERE company_id = $1 AND idempotency_key = $2`, [i.companyId, i.idempotencyKey]); if (prev) return { replay: true, lotId: prev.lot_id, goodsEur: prev.goods_eur, freightEur: prev.freight_eur }; }
    if (!(i.kg > 0) || !Number.isFinite(i.kg)) throw new DomainError('VALIDATION_ERROR', 'Quantità non valida');
    const site = await maybeOne<SiteRow & { intake_policy: string; oil_filter: boolean }>(tx, `SELECT * FROM ind_sites WHERE id = $1 AND company_id = $2`, [i.siteId, i.companyId]);
    if (!site || site.status !== 'active') throw new DomainError('NOT_FOUND', 'Sede inesistente o non attiva');
    const category = i.product === 'fresh_oil' ? 'oil' : i.category ?? '';
    if (i.product === 'fresh_table' && !['table_large', 'table_medium', 'table_small'].includes(category)) throw new DomainError('VALIDATION_ERROR', 'Calibro della mensa non valido');
    if (!accepts(site.intake_policy, i.product)) throw blockedError('POLICY', 'La politica d’ingresso della sede non accetta questa categoria');
    const d = districtOf(w, site.district_id); const season = seasonOf(w, i.now).season;
    if (!inWindow(w, d.cultivar, i.product, i.now)) throw blockedError('OUT_OF_CAMPAIGN', 'Olive fresche acquistabili solo nella finestra di raccolta della cultivar (Master §9)');
    const maturity = harvestMaturity(w.reg, seasonOf(w, i.now).elapsedH.toNumber(), d.cultivar);
    const currentMaturity = i.product === 'fresh_table' ? maturity.table : maturity.oil;
    const maturityLabel:Record<string,string>={green:'verdi',turning:'invaiate',black:'nere',early:'precoci',optimal:'ottimali',late:'tardive'};
    if(i.expectedMaturity!==undefined && i.expectedMaturity!==currentMaturity)throw blockedError('MATURITY_UNAVAILABLE',`Richieste olive ${maturityLabel[i.expectedMaturity]??i.expectedMaturity}; gli NPC oggi hanno soltanto olive ${maturityLabel[currentMaturity]??currentMaturity}. Nessuna sostituzione o acquisto eseguito.`);
    const q = w.reg.param<number>('market.fresh_reference_Q'); const pBase = alphaPbase(w.reg, i.product, d.cultivar, q);
    if (!pBase) throw blockedError('NO_REFERENCE_PRICE', `Nessun prezzo di riferimento per ${i.product} ${d.cultivar}`);
    // M12-B07-B (N3, alternativa B approvata): nessuna riserva; limite individuale dalla capacità attiva, curva sul cumulato,
    // tetto consumato solo all'acquisto (lock della riga del tetto al commit). Il preventivo non lascia effetti (SAVEPOINT).
    if (!i.commit) await tx.query('SAVEPOINT npc_quote');
    const capUnits = (await compatibleCapacityKg(tx, w, i.companyId, site.district_id, i.product)).toNumber();
    const skey = { companyId: i.companyId, districtId: site.district_id, product: i.product, season };
    const sup = await supplyState(tx, w, skey, { k: Number(params.k), capacityUnits: capUnits, kgEq: 1, capKg: () => npcPotentialKg(tx, w, params, site.district_id, season), kgEqOf: kgEqOfTrade(w), lock: i.commit });
    const pool0 = { o0: sup.limit, remaining: sup.individualLeft, capacity: capUnits };
    if (i.kg > sup.maxQty + 1e-9) {
      if (!i.commit) await tx.query('ROLLBACK TO SAVEPOINT npc_quote');
      throw blockedError('NPC_OFFER_EXHAUSTED', `Disponibile per l'azienda ${n(sup.maxQty)} kg (limite individuale residuo ${n(sup.individualLeft)} kg, tetto del distretto residuo ${n(sup.districtLeft)} kg)`);
    }
    const goods = supplyPrice(w.reg, i.product, pBase, sup, i.kg); const freight = localFreshFreight(w.reg, i.kg).eur; const total = goods.plus(freight);
    // M12-B02: preventivo informativo (nessun vincolo aggiunto): capacità, coda, costi di lavorazione, liquidità, deterioramento
    const est = await siteProcessEstimate(tx, w, site.id, familyOf(i.product));
    const win = cultivarHarvestWindows(w.reg, d.cultivar); const winEnd = (i.product === 'fresh_oil' ? win.oil : win.table)![1];
    const hLeft = Math.max(0, winEnd - seasonOf(w, i.now).elapsedH.toNumber());
    const waitH = est.ratePerRealH.gt(0) ? est.queueKg.plus(i.kg).div(est.ratePerRealH).toNumber() : null;
    const processEur = est.eurPerKg.times(i.kg).toDecimalPlaces(2);
    const ownCash = await lockOwnCash(tx, i.companyId);
    const decay = w.reg.param<number>('agriculture.harvest.fresh_decay_real_h');
    const risks: string[] = [];
    if (waitH === null) risks.push('Nessuna macchina attiva compatibile: le olive resterebbero in coda');
    else if (waitH > hLeft) risks.push(`Lavorazione stimata ${waitH.toFixed(1)} h oltre la fine della finestra (${hLeft.toFixed(1)} h)`);
    if (est.blockedJobs > 0) risks.push(`Lavori in coda bloccati: ${est.blockedReasons.join('; ')}`);
    const budget = ownCash.plus(await revolvingDrawable(tx,{companyId:i.companyId,use:'olive_oil_purchase',at:i.now}));
    if (budget.lt(total.plus(processEur))) risks.push(`Cassa e fido ${toMoneyString(budget)} € inferiori ad acquisto + lavorazione stimata ${toMoneyString(total.plus(processEur))} €: la lavorazione resterebbe bloccata`);
    const processing = { family: familyOf(i.product), ratePerRealH: n(est.ratePerRealH), queueKg: n(est.queueKg), waitRealH: waitH === null ? null : Math.round(waitH * 10) / 10, windowLeftH: Math.round(hLeft * 10) / 10,
      processEurPerKg: est.eurPerKg.toFixed(4), processEur: toMoneyString(processEur), cashNeededEur: toMoneyString(total.plus(processEur)), ownCashEur: toMoneyString(ownCash), operatingBudgetEur: toMoneyString(budget), qualityLossPoints: waitH === null ? null : Math.round(q * (1 - Math.exp(-decay * waitH)) * 100) / 100, risks, note: 'Stima informativa: non riserva capacità né liquidità' };
    // NPC supply is modelled on traditional (T) cultivation by npcPotentialKg.
    // Show compatible partially filled tanks; assignTanks rechecks exact capacity at commit.
    const compatibleTanks=i.product==='fresh_table'?await many<{ord:number;free:string}>(tx,`SELECT t.ord,greatest(0,st.capacity-coalesce((SELECT sum(l.quantity) FROM inventory_lots l WHERE l.location_id=t.location_id AND l.status='available'),0)-coalesce((SELECT sum(r.quantity) FROM ind_space_reservations r WHERE r.location_id=t.location_id AND r.state='active'),0))::text AS free
      FROM ind_silo_tanks t JOIN storage_locations st ON st.id=t.location_id JOIN ind_assets a ON a.id=t.block_asset_id
      WHERE t.site_id=$1 AND t.company_id=$2 AND a.status='active' AND t.status='filling' AND t.cultivar=$3 AND t.calibre=$4 AND t.maturity=$5 AND coalesce(t.campaign_season,0)<$6 AND NOT EXISTS (
        SELECT 1 FROM inventory_lots l WHERE l.location_id=t.location_id AND l.status='available' AND l.quantity>0 AND (l.harvest_season IS DISTINCT FROM $6::integer OR l.attributes->>'tech' IS DISTINCT FROM 'T'))
      AND NOT EXISTS (SELECT 1 FROM ind_space_reservations r JOIN ind_jobs j ON j.id=r.job_id LEFT JOIN inventory_lots l ON l.id=j.input_lot_id WHERE r.location_id=t.location_id AND r.state='active' AND (l.harvest_season IS DISTINCT FROM $6::integer OR l.attributes->>'tech' IS DISTINCT FROM 'T')) ORDER BY t.ord`,[site.id,i.companyId,d.cultivar,category.replace('table_',''),maturity.table,season]):[];
    const quote = { product: i.product, category, compatibleTanks:compatibleTanks.filter(t=>Number(t.free)>0).map(t=>({ord:t.ord,freeKg:Number(t.free)})), cultivar: d.cultivar, maturity, compatibleMethods: i.product === "fresh_table" ? compatibleTableMethods(w.reg, d.cultivar, maturity.table) : null, kg: i.kg, pBaseEur: pBase.toFixed(4), goodsEur: toMoneyString(goods), freightEur: toMoneyString(freight), totalEur: toMoneyString(total), avgEurKg: goods.div(i.kg).toFixed(4), poolO0Kg: pool0.o0, poolRemainingKg: n(pool0.remaining), capacityKg: n(pool0.capacity), districtLeftKg: n(sup.districtLeft), maxKg: n(sup.maxQty), season, processing };
    if (!i.commit) { await tx.query('ROLLBACK TO SAVEPOINT npc_quote'); return { quote: { ...quote, reserveCreatedOnCommit: false } }; }
    if (i.expectedTotalEur !== undefined && i.expectedTotalEur !== quote.totalEur) throw quoteChanged(quote, quote.totalEur);
    await coverWithRevolving(tx,{companyId:i.companyId,use:'olive_oil_purchase',amountEur:total,ref:`npc-buy:${i.idempotencyKey}`,at:i.now});
    const available = await lockOwnCash(tx, i.companyId);
    if (available.lt(total)) throw new DomainError('INSUFFICIENT_FUNDS', 'Liquidità propria insufficiente', { required: quote.totalEur, available: toMoneyString(available) });
    const qLoc = await one<{ id: string }>(tx, `SELECT id FROM storage_locations WHERE company_id = $1 AND type = 'intake_queue' AND name = $2`, [i.companyId, `Coda ${site.id}`]);
    const lot = await one<{ id: string }>(tx, `INSERT INTO inventory_lots(world_id, company_id, location_id, product_code, category_code, unit, quantity, book_value, quality_score, last_quality_at, decay_per_hour, produced_at, cultivar_code, harvest_season, attributes)
      VALUES ($1,$2,$3,'FRESH_OLIVES',$4,'kg',$5,$6,$7,$8,$9,$8,$10,$11,$12) RETURNING id`,
      [i.worldId, i.companyId, qLoc.id, category, String(i.kg), toMoneyString(total), q.toFixed(4), i.now, w.reg.param<number>('agriculture.harvest.fresh_decay_real_h'), d.cultivar, season,
        JSON.stringify({ origin: 'npc_purchase', alphaNpc: true, health: 1, ...(i.product==='fresh_table'?{tech:'T'}:{}), maturity: quote.maturity, status: 'delivered', deliveredAt: i.now.toISOString(), freightEur: quote.freightEur })]);
    const ev = `alpha-npc-buy:${i.companyId}:${i.idempotencyKey}`;
    await tx.query(`INSERT INTO stock_movements(world_id, company_id, event_id, lot_id, movement_type, quantity, value, quality_at, created_at) VALUES ($1,$2,$3,$4,'purchase',$5,$6,$7,$8)`, [i.worldId, i.companyId, ev, lot.id, String(i.kg), toMoneyString(total), q.toFixed(4), i.now]);
    await postEntry(tx, { companyId: i.companyId, eventId: ev, postingKey: 'purchase', effectiveAt: i.now, description: `ALPHA — acquisto NPC sperimentale ${i.kg} kg ${d.cultivar} (merce e trasporto locale capitalizzati)`,
      lines: [{ accountCode: INVENTORY_ACCOUNT, debit: toMoneyString(total) }, { accountCode: '1000', credit: toMoneyString(total) }] });
    await enqueueFreshLot(tx, w, site as SiteRow & { intake_policy: 'table' | 'oil' | 'both'; oil_filter: boolean }, lot.id, i.now);
    await consumeSupply(tx, w, skey, sup, i.kg, d.cultivar, i.now);
    await tx.query(`INSERT INTO alpha_npc_trades(world_id, company_id, side, product, district_id, season_no, cultivar, lot_id, quantity, unit, pbase_eur, goods_eur, freight_eur, idempotency_key, created_at) VALUES ($1,$2,'buy',$3,$4,$5,$6,$7,$8,'kg',$9,$10,$11,$12,$13)`,
      [i.worldId, i.companyId, i.product, site.district_id, season, d.cultivar, lot.id, String(i.kg), pBase.toFixed(6), quote.goodsEur, quote.freightEur, i.idempotencyKey, i.now]);
    return { replay: false, lotId: lot.id, goodsEur: quote.goodsEur, freightEur: quote.freightEur, quote };
  });
}

// ------------------------------------------------------------------------------------------------ vendita agli NPC
interface SellLot { id: string; company_id: string; world_id: string; product_code: string; category_code: string; quantity: string; reserved_quantity: string; book_value: string; quality_score: string; last_quality_at: Date; produced_at: Date; decay_per_hour: string; cultivar_code: string | null; status: string; attributes: Record<string, unknown>; district: string | null; loc_type: string; expires_at: Date | null }
/** Il lotto (o un suo antenato senza trasformazione) proviene da un acquisto NPC? */
async function npcOrigin(q: Queryable, lotId: string): Promise<boolean> {
  const r = await maybeOne<{ hit: boolean }>(q, `WITH RECURSIVE anc(id) AS (SELECT $1::uuid UNION SELECT ll.parent_lot_id FROM lot_lineage ll JOIN anc ON ll.child_lot_id = anc.id JOIN inventory_lots p ON p.id = ll.parent_lot_id WHERE p.product_code = 'FRESH_OLIVES')
    SELECT bool_or(l.attributes->>'origin' = 'npc_purchase') AS hit FROM anc JOIN inventory_lots l ON l.id = anc.id`, [lotId]);
  return !!r?.hit;
}
export interface NpcSellInput { worldId: string; companyId: string; lotId: string; quantity: number; idempotencyKey: string; expectedTotalEur?: string; now: Date; commit: boolean }
export async function npcSell(pool: pg.Pool, i: NpcSellInput) { return withTx(pool, (tx) => npcSellTx(tx, i)); }
async function npcSellTx(tx: Tx, i: NpcSellInput) {
  {
    const params = await alphaMarketParams(tx, i.worldId); const w = await loadWorldV3522(tx, i.worldId);
    if (npcLiquidationActive(params.scenario)) await lockNpcLiquidationCompany(tx, i.worldId, i.companyId);
    if (i.commit) { const prev = await maybeOne<{ lot_id: string; goods_eur: string }>(tx, `SELECT lot_id, goods_eur::text FROM alpha_npc_trades WHERE company_id = $1 AND idempotency_key = $2`, [i.companyId, i.idempotencyKey]); if (prev) return { replay: true, lotId: prev.lot_id, goodsEur: prev.goods_eur }; }
    if (!(i.quantity > 0) || !Number.isFinite(i.quantity)) throw new DomainError('VALIDATION_ERROR', 'Quantità non valida');
    const l = await maybeOne<SellLot>(tx, `SELECT l.id, l.company_id, l.world_id, l.product_code, l.category_code, l.quantity::text, l.reserved_quantity::text, l.book_value::text, l.quality_score::text, l.last_quality_at, l.produced_at, l.decay_per_hour::text, l.cultivar_code, l.status::text, l.attributes,
        coalesce(s.district_code, (SELECT x.district_id FROM ind_sites x WHERE x.id = s.site_ref)) AS district, s.type::text AS loc_type
      FROM inventory_lots l JOIN storage_locations s ON s.id = l.location_id WHERE l.id = $1 FOR UPDATE OF l`, [i.lotId]);
    if (!l || l.company_id !== i.companyId || l.world_id !== i.worldId) throw new DomainError('NOT_FOUND', 'Lotto inesistente o di un’altra azienda');
    if (l.status !== 'available') throw blockedError('LOT_NOT_AVAILABLE', 'Lotto non disponibile');
    if(l.expires_at && l.expires_at<=i.now)throw blockedError('EXPIRED','Lotto scaduto');
    let product: AlphaNpcProduct | null = null; let quality: number | undefined; let segment: string | undefined; let pBase: Decimal | null = null; let detail: Record<string, unknown> = {};
    if (l.product_code === 'FRESH_OLIVES') {
      product = productOfCategory(l.category_code);
      if (await npcOrigin(tx, l.id)) throw blockedError('NPC_RESALE_FORBIDDEN', 'Olive acquistate dagli NPC e non trasformate: non rivendibili agli NPC');
      quality = decayedQuality(Number(l.quality_score), Number(l.decay_per_hour), l.last_quality_at, i.now);
      if (product && l.cultivar_code) pBase = alphaPbase(w.reg, product, l.cultivar_code, quality);
    } else if (l.product_code === 'OIL' && !l.attributes.pack && ['inox_tank', 'container'].includes(l.loc_type)) {
      // M12-B05-B: lotti NPC non trasformati e blend (nessuna cultivar di riferimento) non sono rivendibili agli NPC; l'olio molito da olive NPC è trasformato e resta vendibile
      if (l.attributes.origin === 'npc_purchase' || l.attributes.blend) throw blockedError('NPC_RESALE_FORBIDDEN', l.attributes.blend ? 'Blend: nessun acquirente NPC (nessuna cultivar di riferimento)' : 'Merce NPC non trasformata');
      const a = currentAnalysis(w, { ...l, attributes: l.attributes } as never, i.now); const oq = oilQuality(w.reg, a, l.attributes.cls === 'vergine' ? 'vergine' : undefined);
      if (oq.cls === 'lampante') {
        if (!(Number(params.lambdaNF ?? 0) > 0)) throw blockedError('NON_FOOD', 'Olio lampante: non vendibile per consumo alimentare; acquirente non alimentare non attivo (DEC-247-NF)');
        // DEC-247-NF: acquirente industriale non alimentare, fusti o IBC interi (multipli di 1.000 L) oppure l'intero lotto
        const whole = Math.abs(i.quantity - D(l.quantity).minus(l.reserved_quantity).toNumber()) < 1e-6;
        if (!whole && Math.abs(i.quantity / 1000 - Math.round(i.quantity / 1000)) > 1e-9) throw blockedError('WHOLE_CONTAINERS', 'Lampante non alimentare: quantità in IBC interi da 1.000 L o l’intero lotto');
        product = 'lampante_nf'; quality = oq.q; segment = 'industria';
        const pnf = l.cultivar_code ? lampanteNfPrice(w.reg, l.cultivar_code) : null;
        if (pnf) { pBase = pnf; detail = { cls: oq.cls, destination: 'non_alimentare', analysisQ: oq.q, basis: 'ancora Q90 × nodo minimo (0,30), curva industria, guardia 0,45' }; }
      } else {
      product = 'bulk_oil'; quality = oq.q; segment = BULK_SEGMENT[oq.cls];
      const bp = l.cultivar_code ? bulkOilPrice(w.reg, l.cultivar_code, oq.q) : null;
      if (bp) { pBase = bp.pBaseEurL; detail = { cls: oq.cls, segment, anchorEurL: bp.anchorEurL, deltaInputEurL: bp.deltaInputEurL, deltaProcessEurL: bp.deltaProcessEurL, qualityFactor: bp.qualityFactor, bidDiscount: Number(params.bulkBidDiscount ?? 0) }; }
      }
    } else if (l.product_code === TABLE_OLIVES && !l.attributes.pack && !l.attributes.wip) {
      // M12-B06 (DEC-256 parte B): semilavorato NPC non trasformato → nessuna rivendita all'NPC
      if (l.attributes.origin === 'npc_purchase') throw blockedError('NPC_RESALE_FORBIDDEN', 'Semilavorato acquistato dagli NPC e non trasformato: non rivendibile agli NPC');
      product = 'table_semi'; segment = ALPHA_SEGMENT.table_semi;
      const tp = l.cultivar_code ? tableSemiPrice(w.reg, l.cultivar_code, String(l.attributes.method ?? ''), String(l.attributes.product ?? '')) : null;
      if (tp) { // DEC-244-Q: qualità una sola volta, nodi del fresco normalizzati a Q85
        // M12-B06 (N2, conformità al Master §7 «Conservazione mensa»): Q al momento della vendita = Q_snapshot ·
        // retention^(tempo dal trattamento originale / annata), come nel P2P e nel magazzino (prima: Q_snapshot)
        quality = tableQualityNow(w.reg, String(l.attributes.method), Number(l.attributes.qSnapshot ?? l.quality_score), (i.now.getTime() - new Date(String(l.attributes.treatedAt ?? l.produced_at.toISOString())).getTime()) / 3_600_000);
        const qf = tableSemiQualityFactor(w.reg, quality);
        pBase = tp.pRefEurKg.times(qf); detail = { method: tp.row.method, product: tp.row.product, seedOutputEurKg: tp.row.seed_output_eur_kg, pRefEurKg: tp.pRefEurKg.toNumber(), qualityFactor: qf };
      }
    }
    if (!product) throw blockedError('NOT_SELLABLE_TO_NPC', 'Gli NPC acquistano olive fresche, olio sfuso EVO e vergine monocultivar e semilavorati da mensa maturi; i confezionati seguono i canali commerciali');
    if (!l.cultivar_code || !l.district) throw blockedError('NO_REFERENCE_PRICE', 'Lotto senza cultivar (blend) o senza distretto');
    const free = D(l.quantity).minus(l.reserved_quantity).toNumber();
    if (i.quantity > free + 1e-9) throw blockedError('INSUFFICIENT_QUANTITY', `Disponibile ${n(free)}`);
    if (!pBase) throw blockedError('NO_REFERENCE_PRICE', `Nessun prezzo di riferimento per ${product} ${l.cultivar_code}`);
    const season = seasonOf(w, i.now).season;
    const residualMarket = product === 'table_semi' && npcLiquidationActive(params.scenario);
    // A standalone quote must not initialize or consume any new industrial demand.
    if (residualMarket && !i.commit) await tx.query('SAVEPOINT npc_liquidation_quote');
    const liquidation = residualMarket ? await npcSemiSaleState(tx,w,i.companyId,l.district,season,i.now) : null;
    if (liquidation) assertNpcSemiQuantity(liquidation,i.quantity);
    const dp = liquidation ? { d0:liquidation.district.capKg, remaining:liquidation.district.remainingKg, key:'table_semi' } : await demandPool(tx, w, params, l.district, product, season, i.now);
    if (i.quantity > dp.remaining + 1e-9) throw blockedError('NPC_DEMAND_EXHAUSTED', `Domanda NPC residua ${n(dp.remaining)} ${product === 'bulk_oil' || product === 'lampante_nf' ? 'L' : 'kg'}`);
    const curve = liquidation ? npcSemiSalePrice(pBase,liquidation.company.soldKg,i.quantity) : npcDemandTotal(w.reg, segment ?? product, pBase, dp.d0, dp.remaining, i.quantity);
    // DEC-255: bid NPC dello sfuso scontato di `bulkBidDiscount` (sperimentale), dopo la curva e la guardia, una sola volta
    const goods = product === 'bulk_oil' && Number(params.bulkBidDiscount ?? 0) > 0 ? curve.times(1 - Number(params.bulkBidDiscount)).toDecimalPlaces(2) : curve;
    if (!goods.gt(0)) throw blockedError('QUANTITY_TOO_SMALL', 'Quantità troppo piccola: incasso inferiore a un centesimo');
    const quote = { product, segment: segment ?? ALPHA_SEGMENT[product], priceDetail: detail, liquidation: liquidation ? { ...liquidation.company, districtRemainingKg: liquidation.district.remainingKg, maxKg: liquidation.maxKg, quotaKg: npcSemiQuotaKg(i.quantity), afterKg: liquidation.company.soldKg+npcSemiQuotaKg(i.quantity) } : null, cultivar: l.cultivar_code, quantity: i.quantity, unit: product === 'bulk_oil' || product === 'lampante_nf' ? 'l' : 'kg', quality: quality === undefined ? null : Math.round(quality * 100) / 100, pBaseEur: pBase.toFixed(4), goodsEur: toMoneyString(goods), avgEur: goods.div(i.quantity).toFixed(4), demandD0: dp.d0, demandRemaining: n(dp.remaining), freightEur: '0.00', pickup: 'ritiro presso il venditore', season };
    if (!i.commit) { if (liquidation) await tx.query('ROLLBACK TO SAVEPOINT npc_liquidation_quote'); return { quote }; }
    if (i.expectedTotalEur !== undefined && i.expectedTotalEur !== quote.goodsEur) throw blockedError('QUOTE_CHANGED', `Il totale è cambiato: ${quote.goodsEur} €`);
    const tradeId = (await one<{ id: string }>(tx, 'SELECT gen_random_uuid() AS id')).id; const ev = `alpha-npc-sell:${i.companyId}:${i.idempotencyKey}`;
    await lockOwnCash(tx, i.companyId); // serializza le operazioni contabili dell'azienda prima di misurare magazzino e conti
    await reserveLot(tx, { worldId: i.worldId, companyId: i.companyId, lotId: l.id, sourceType: 'alpha_npc', sourceId: tradeId, quantity: String(i.quantity) });
    await consumeReservedLot(tx, { companyId: i.companyId, lotId: l.id, sourceType: 'alpha_npc', sourceId: tradeId, quantity: String(i.quantity), eventId: ev, at: i.now });
    await postEntry(tx, { companyId: i.companyId, eventId: ev, postingKey: 'sale', effectiveAt: i.now, description: `ALPHA — vendita NPC sperimentale ${i.quantity} ${quote.unit} ${l.cultivar_code} (ritiro presso il venditore)`,
      lines: [{ accountCode: '1000', debit: quote.goodsEur }, { accountCode: REVENUE[product], credit: quote.goodsEur }] });
    // M12-B02: costo del venduto al centesimo pari alla riduzione del valore dei lotti (valori a 4 decimali) rispetto ai conti di
    // magazzino: lotti e conti restano allineati anche quando la vendita esaurisce il lotto (nessun residuo sotto il centesimo).
    const cogs = await inventoryOutflowCents(tx, i.companyId);
    if (cogs.gt(0)) await postEntry(tx, { companyId: i.companyId, eventId: ev, postingKey: 'cogs', effectiveAt: i.now, description: 'ALPHA — costo del venduto NPC', lines: [{ accountCode: COGS, debit: toMoneyString(cogs) }, { accountCode: INVENTORY_ACCOUNT, credit: toMoneyString(cogs) }] });
    else if (cogs.lt(0)) await postEntry(tx, { companyId: i.companyId, eventId: ev, postingKey: 'cogs', effectiveAt: i.now, description: 'ALPHA — rettifica di arrotondamento del costo del venduto', lines: [{ accountCode: INVENTORY_ACCOUNT, debit: toMoneyString(cogs.neg()) }, { accountCode: COGS, credit: toMoneyString(cogs.neg()) }] });
    if(l.loc_type==='container') {const c=await maybeOne<{id:string}>(tx,`SELECT c.id FROM pkg_containers c JOIN inventory_lots l ON l.location_id=c.location_id WHERE l.id=$1 AND c.company_id=$2`,[l.id,i.companyId]);if(c)await containerEmptied(tx,c.id,i.companyId,i.now,{tradeId});}
    await repayFromCollection(tx, { companyId: i.companyId, collectedEur: goods, ref: `alpha-npc:${tradeId}`, at: i.now });
    if (liquidation) await consumeNpcSemiDemand(tx,w,{companyId:i.companyId,district:l.district,cultivar:l.cultivar_code,season,quantity:i.quantity,at:i.now,tradeId},liquidation);
    else await tx.query(`UPDATE alpha_npc_demand_pools SET remaining = remaining - $5 WHERE world_id = $1 AND district_id = $2 AND product = $3 AND season_no = $4`, [i.worldId, l.district, dp.key, season, String(i.quantity)]);
    await tx.query(`INSERT INTO alpha_npc_trades(id, world_id, company_id, side, product, district_id, season_no, cultivar, lot_id, quantity, unit, pbase_eur, goods_eur, idempotency_key, created_at, detail) VALUES ($1,$2,$3,'sell',$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)`,
      [tradeId, i.worldId, i.companyId, product, l.district, season, l.cultivar_code, l.id, String(i.quantity), quote.unit, pBase.toFixed(6), quote.goodsEur, i.idempotencyKey, i.now, JSON.stringify({ segment: quote.segment, quality: quote.quality, ...detail, ...(liquidation ? { liquidation:quote.liquidation } : {}) })]);
    return { replay: false, lotId: l.id, goodsEur: quote.goodsEur, cogsEur: toMoneyString(cogs), quote };
  }
}

// ------------------------------------------------------------------------------------------------ vendita massiva (M12-B02)
export interface NpcSellBatchInput { worldId: string; companyId: string; groupKey?: string; lotIds?: string[]; quantity: number; idempotencyKey: string; expectedTotalEur?: string; now: Date; commit: boolean }
class BatchPreview extends Error { constructor(readonly payload: unknown) { super('preview'); } }
/**
 * Vendita di una quantità a scelta da un gruppo di lotti omogenei (stesso prodotto, categoria/classe, cultivar,
 * distretto, annata, metodo): allocazione automatica (fresco: prima la qualità corrente più bassa, che decade; olio e
 * semilavorati: prima i più vecchi), poi una vendita per lotto nella stessa transazione con punto di salvataggio, esito per
 * lotto. Il preventivo esegue le stesse vendite e annulla la transazione: totale identico al commit (prezzi additivi
 * lungo la domanda). Idempotenza per lotto con chiave derivata; le tranche restano lotti distinti (tracciabilità).
 */
async function replayLiquidationBatch(q: Queryable, i: NpcSellBatchInput) {
  if (!i.commit) return null;
  const rows = await many<{lot_id:string; quantity:string; goods_eur:string; quality:string|null}>(q, `SELECT lot_id,quantity::text,goods_eur::text,detail->>'quality' AS quality FROM alpha_npc_trades
    WHERE world_id=$1 AND company_id=$2 AND side='sell' AND product='table_semi' AND detail ? 'liquidation'
    AND left(idempotency_key,length($3::text)+1)=$3::text||':' ORDER BY created_at,lot_id`, [i.worldId,i.companyId,i.idempotencyKey]);
  if (!rows.length) return null;
  const sold=rows.reduce((s,r)=>s+Number(r.quantity),0);
  return {groupKey:i.groupKey??'',product:'table_semi',unit:'kg',requested:i.quantity,sold:n(sold),totalEur:toMoneyString(rows.reduce((s,r)=>s.plus(r.goods_eur),D(0))),lines:rows.map(r=>({lotId:r.lot_id,quantity:Number(r.quantity),quality:Number(r.quality??0),ok:true,goodsEur:r.goods_eur,avgEur:D(r.goods_eur).div(r.quantity).toFixed(4),replay:true}))};
}
export async function npcSellBatch(pool: pg.Pool, i: NpcSellBatchInput) {
  if (!(i.quantity > 0) || !Number.isFinite(i.quantity)) throw new DomainError('VALIDATION_ERROR', 'Quantità non valida');
  const replay = await replayLiquidationBatch(pool,i); if (replay) return replay;
  const view = await npcMarketView(pool, i.worldId, i.companyId, i.now);
  const pick = view.sellable.filter((l) => !l.blocked && (i.lotIds ? i.lotIds.includes(l.lotId) : l.groupKey === i.groupKey));
  if (!pick.length) throw blockedError('NO_LOTS', 'Nessun lotto vendibile nel gruppo selezionato');
  if (i.lotIds && new Set(pick.map((l) => l.groupKey)).size > 1) throw new DomainError('VALIDATION_ERROR', 'Lotti non omogenei: selezionare un solo gruppo');
  const fresh = pick[0]!.product === 'fresh_oil' || pick[0]!.product === 'fresh_table';
  pick.sort((a, b) => (fresh ? a.quality - b.quality : 0) || a.producedAt.localeCompare(b.producedAt) || a.lotId.localeCompare(b.lotId));
  const available = pick.reduce((s, l) => s + l.freeQty, 0);
  if (i.quantity > available + 1e-9) throw blockedError('INSUFFICIENT_QUANTITY', `Disponibile nel gruppo ${n(available)}`);
  const run = async (tx: Tx) => {
    const params = await alphaMarketParams(tx,i.worldId);
    if (npcLiquidationActive(params.scenario)) { await lockNpcLiquidationCompany(tx,i.worldId,i.companyId); const replay=await replayLiquidationBatch(tx,i); if(replay) return replay; }
    const head=pick[0]!;
    if (head.product==='table_semi' && head.districtId && npcLiquidationActive(params.scenario)) {
      const w=await loadWorldV3522(tx,i.worldId); const season=seasonOf(w,i.now).season;
      // Reject oversized requests before the first lot, not after a partial unauthorized sale.
      assertNpcSemiQuantity(await npcSemiSaleState(tx,w,i.companyId,head.districtId,season,i.now),i.quantity);
    }
    let left = i.quantity; const lines: Array<{ lotId: string; quantity: number; quality: number; ok: boolean; goodsEur?: string; avgEur?: string; error?: string; replay?: boolean }> = []; let total = D(0);
    for (const l of pick) {
      if (left <= 1e-9) break;
      // lotto intero: quantità esatta (nessun residuo sotto il millesimo che bloccherebbe serbatoi o vasche); altrimenti al millesimo
      const whole = left >= l.freeQty - 1e-9; const q = whole ? Number(l.freeExact) : Math.round(left * 1000) / 1000; if (q <= 0) continue;
      await tx.query('SAVEPOINT lotto');
      try {
        const r = await npcSellTx(tx, { worldId: i.worldId, companyId: i.companyId, lotId: l.lotId, quantity: q, idempotencyKey: `${i.idempotencyKey}:${l.lotId}`, now: i.now, commit: true }) as { goodsEur: string; replay: boolean; quote?: { avgEur: string } };
        await tx.query('RELEASE SAVEPOINT lotto');
        lines.push({ lotId: l.lotId, quantity: q, quality: l.quality, ok: true, goodsEur: r.goodsEur, avgEur: r.quote?.avgEur, replay: r.replay }); total = total.plus(r.goodsEur); left = Math.max(0, left - (whole ? l.freeQty : q));
      } catch (e) {
        await tx.query('ROLLBACK TO SAVEPOINT lotto');
        lines.push({ lotId: l.lotId, quantity: q, quality: l.quality, ok: false, error: e instanceof Error ? e.message : String(e) });
      }
    }
    return { groupKey: pick[0]!.groupKey, product: pick[0]!.product, unit: pick[0]!.unit, requested: i.quantity, sold: n(i.quantity - left), totalEur: toMoneyString(total), lines };
  };
  if (!i.commit) {
    try { await withTx(pool, async (tx) => { throw new BatchPreview(await run(tx)); }, { retries: 0 }); } catch (e) { if (e instanceof BatchPreview) return { quote: e.payload }; throw e; }
  }
  return withTx(pool, async (tx) => {
    const res = await run(tx);
    if (i.expectedTotalEur !== undefined && i.expectedTotalEur !== res.totalEur && !res.lines.every((x) => x.replay)) throw blockedError('QUOTE_CHANGED', `Il totale è cambiato: ${res.totalEur} €`);
    return res;
  });
}

// ------------------------------------------------------------------------------------------------ vista
export async function npcMarketView(pool: pg.Pool, worldId: string, companyId: string, now: Date) {
  const params = await alphaMarketParams(pool, worldId); const w = await loadWorldV3522(pool, worldId); const pos = seasonOf(w, now);
  const sites = await many<{ id: string; district_id: string; intake_policy: string }>(pool, `SELECT id, district_id, intake_policy FROM ind_sites WHERE company_id = $1 AND status = 'active' ORDER BY acquired_at`, [companyId]);
  const offers = [];
  for (const s of sites) for (const p of ['fresh_oil', 'fresh_table'] as const) {
    if (!accepts(s.intake_policy, p)) continue;
    const d = districtOf(w, s.district_id); const pBase = alphaPbase(w.reg, p, d.cultivar, w.reg.param<number>('market.fresh_reference_Q')); if (!pBase) continue;
    const ex = await maybeOne<{ o0_kg: string; remaining_kg: string }>(pool, `SELECT o0_kg::text, remaining_kg::text FROM alpha_npc_offer_pools WHERE company_id = $1 AND district_id = $2 AND product = $3 AND season_no = $4`, [companyId, s.district_id, p, pos.season]);
    const win = cultivarHarvestWindows(w.reg, d.cultivar); const x = p === 'fresh_oil' ? win.oil : win.table;
    offers.push({ siteId: s.id, districtId: s.district_id, cultivar: d.cultivar, product: p, maturity: harvestMaturity(w.reg,pos.elapsedH.toNumber(),d.cultivar), pBaseEurKg: pBase.toFixed(4), capacityKg: n(await compatibleCapacityKg(pool, w, companyId, s.district_id, p)), o0Kg: ex ? Number(ex.o0_kg) : null, remainingKg: ex ? Number(ex.remaining_kg) : null,
      window: x ? { from: new Date(pos.startsAt.getTime() + x[0] * H).toISOString(), to: new Date(pos.startsAt.getTime() + x[1] * H).toISOString() } : null, open: inWindow(w, d.cultivar, p, now) });
  }
  const lots = await many<{ id: string; product_code: string; category_code: string; quantity: string; reserved_quantity: string; cultivar_code: string | null; district: string | null; origin: string | null; loc_type: string; pack: boolean; wip: boolean;
      quality_score: string; decay_per_hour: string; last_quality_at: Date; produced_at: Date; harvest_season: number | null; method: string | null; semi: string | null; qsnap: string | null; treated: string | null }>(pool,
    `SELECT l.id, l.product_code, l.category_code, l.quantity::text, l.reserved_quantity::text, l.cultivar_code, coalesce(s.district_code, (SELECT x.district_id FROM ind_sites x WHERE x.id = s.site_ref)) AS district, l.attributes->>'origin' AS origin, s.type::text AS loc_type,
            coalesce((l.attributes->>'pack')::boolean, false) AS pack, coalesce((l.attributes->>'wip')::boolean, false) AS wip, l.quality_score::text, l.decay_per_hour::text, l.last_quality_at, l.produced_at, l.harvest_season, l.attributes->>'method' AS method, l.attributes->>'product' AS semi, l.attributes->>'qSnapshot' AS qsnap, l.attributes->>'treatedAt' AS treated
       FROM inventory_lots l JOIN storage_locations s ON s.id = l.location_id WHERE l.company_id = $1 AND l.status = 'available' AND l.quantity > l.reserved_quantity
        AND (l.product_code = 'FRESH_OLIVES' OR (l.product_code = 'OIL' AND s.type IN ('inox_tank','container')) OR l.product_code = '${TABLE_OLIVES}') ORDER BY l.produced_at`, [companyId]);
  const sellable = await Promise.all(lots.filter((l) => !l.pack && !l.wip).map(async (l) => {
    const fromNpc = l.product_code === 'FRESH_OLIVES' ? await npcOrigin(pool, l.id) : l.origin === 'npc_purchase';
    const product: AlphaNpcProduct | null = l.product_code === 'OIL' ? 'bulk_oil' : l.product_code === TABLE_OLIVES ? 'table_semi' : productOfCategory(l.category_code);
    const quality = l.product_code === 'FRESH_OLIVES' ? decayedQuality(Number(l.quality_score), Number(l.decay_per_hour), l.last_quality_at, now)
      : l.product_code === TABLE_OLIVES && l.method ? tableQualityNow(w.reg, l.method, Number(l.qsnap ?? l.quality_score), (now.getTime() - new Date(l.treated ?? l.produced_at.toISOString()).getTime()) / 3_600_000) : Number(l.quality_score);
    const blocked = fromNpc ? 'Merce NPC non trasformata' : l.product_code === 'OIL' && l.category_code === 'lampante' ? 'Lampante: non alimentare (DEC-247)' : l.product_code === 'OIL' && !l.cultivar_code ? 'Blend: prezzo da C_ref (MIG-DISC-27)'
      : l.product_code === TABLE_OLIVES && !(l.cultivar_code && tableSemiPrice(w.reg, l.cultivar_code, l.method ?? '', l.semi ?? '')) ? 'Nessun prezzo di riferimento per metodo e prodotto' : null;
    return { lotId: l.id, product, category: l.category_code, freeQty: nDown(D(l.quantity).minus(l.reserved_quantity)), freeExact: D(l.quantity).minus(l.reserved_quantity).toString(), unit: l.product_code === 'OIL' ? 'l' : 'kg', cultivar: l.cultivar_code, districtId: l.district,
      npcOrigin: fromNpc, quality: Math.round(quality * 100) / 100, season: l.harvest_season, method: l.method, semiProduct: l.semi, producedAt: l.produced_at.toISOString(), blocked,
      groupKey: [product, l.category_code, l.cultivar_code, l.district, l.harvest_season, l.method ?? '', l.semi ?? ''].join('|') };
  }));
  const demand = await many<{ district_id: string; product: string; d0: string; remaining: string; unit: string; basis: string | null }>(pool, `SELECT district_id, product, d0::text, remaining::text, unit, basis FROM alpha_npc_demand_pools WHERE world_id = $1 AND season_no = $2`, [worldId, pos.season]);
  const liquidation = npcLiquidationActive(params.scenario) ? await npcSemiCompanyView(pool,worldId,companyId,pos.season) : null;
  const liquidationDistricts = liquidation ? await Promise.all([...new Set([...sites.map(x=>x.district_id),...sellable.filter(x=>x.product==='table_semi').map(x=>x.districtId),...demand.filter(x=>x.product==='table_semi').map(x=>x.district_id)].filter((x):x is string=>!!x))].map(async districtId=>({districtId,...await npcSemiDistrictView(pool,w,districtId,pos.season)}))) : [];
  const trades = await many<{ side: string; product: string; quantity: string; unit: string; goods_eur: string; freight_eur: string; created_at: Date; season_no: number }>(pool, `SELECT side, product, quantity::text, unit, goods_eur::text, freight_eur::text, created_at, season_no FROM alpha_npc_trades WHERE company_id = $1 ORDER BY created_at DESC LIMIT 50`, [companyId]);
  return { experimental: true, params, season: pos.season, offers,
    liquidation: liquidation ? {...liquidation, districts:liquidationDistricts} : null,
    sellable,
    demand: [...demand.filter(d=>!liquidation || d.product!=='table_semi').map((d) => ({ districtId: d.district_id, product: d.product, d0: Number(d.d0), remaining: Number(d.remaining), unit: d.unit, basis: d.basis })), ...liquidationDistricts.map(d=>({districtId:d.districtId,product:'table_semi',d0:d.capKg,remaining:d.remainingKg,unit:'kg',basis:'industrial_liquidation_5pct'}))],
    trades: trades.map((t) => ({ side: t.side, product: t.product, quantity: Number(t.quantity), unit: t.unit, goodsEur: t.goods_eur, freightEur: t.freight_eur, at: t.created_at.toISOString(), season: t.season_no })),
    rules: ['SPERIMENTALE — solo alpha privata (P0-12 approvato per la sandbox: k, f, m); fuori dal Balance ufficiale.', 'Acquisto: olive fresche solo nella finestra di raccolta, consegna locale con trasporto capitalizzato, prezzo ≥ Pbase e crescente col consumo della riserva.',
      liquidation ? 'Vendita: ritiro presso il venditore; semilavorati con curva individuale cumulativa, altri prodotti con curva distrettuale. Merce NPC non trasformata non rivendibile.' : 'Vendita: ritiro presso il venditore, prezzo ≤ Pbase e decrescente col consumo della domanda condivisa del distretto; merce NPC non trasformata non rivendibile.',
      liquidation ? 'Sfuso: ancora seed_bulk_Q90 della cultivar + pass-through, qualità una volta (DEC-242); domanda dello sfuso dal potenziale NPC del distretto (λ sperimentale).' : 'Sfuso: ancora seed_bulk_Q90 della cultivar + pass-through, qualità una volta (DEC-242); vergine con segmento vergine; lampante non vendibile. Domanda dello sfuso e dei semilavorati dal potenziale NPC del distretto (λ sperimentale).', 'Riserve e domanda annuali, senza riporto.', ...(liquidation ? ['Semilavorati da mensa: canale residuale. Tetto 24.000 kg per azienda e annata, cumulativo in tutti i distretti. Prezzo marginale 95% fino a 6 t, poi 85% a 12 t, 65% a 18 t, 40% a 24 t. Domanda anonima fino al 5% del fabbisogno industriale di grossisti e distributori, condivisa fra aziende.'] : [])] };
}

/** M12-B10: deliberazioni sperimentali attive nel mondo (scenario b10_v1); mondi precedenti invariati. */
export async function b10Flags(q: Queryable, worldId: string): Promise<{ tenderPriceRef: boolean; commissionMax: boolean; regions: boolean; commercialCapacity: boolean }> {
  try {
    const p = await alphaMarketParams(q, worldId) as unknown as Record<string, unknown>;
    return { tenderPriceRef: Number(p.tenderPriceRef ?? 0) === 1, commissionMax: Number(p.commissionMax ?? 0) === 1, regions: Number(p.regions ?? 0) === 1, commercialCapacity: Number(p.commercialCapacity ?? 0) === 1 };
  } catch { return { tenderPriceRef: false, commissionMax: false, regions: false, commercialCapacity: false }; }
}
