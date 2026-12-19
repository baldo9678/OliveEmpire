import { horecaSelection, isOilReference, orderOpportunityProbability, wholesaleOrderIntervalHours, wholesaleCompanyDailyLimit, horecaCompanyDailyLimit, catalogSpacingHours, wholesaleDrumLimit } from './commercial-calibration';
import { firstOrderAt,alignedOrderWindow } from './commercial-start';
import { buildBasket, type BasketCandidate, type BasketLine } from './basket-rules';
import { basketPallets, orderLines, lineNet } from './basket';
import { b2bTiming, ORDER_TIMING_VERSION } from './order-timing';
import { commercialV11C } from './commercial-policy';
import { industrialB2bActive, INDUSTRIAL_TYPES, isIbc,ibcPrice,isContainerRef,isDrumReference, drumBenchmark } from './industrial-b2b';
import { packagedWholesaleUnits, orderUnitsWithMinimum, unitsPerCollo, floorToCollo } from './industrial-order-rules';
import { reallocateB2B } from './commercial-s02';
import { lockNpcLiquidationCompany } from './npc-liquidation';
import { applyDispatchPenalty, companyReputation, evaluateOrder, satisfactionActive } from './satisfaction';
import { DomainError } from '@olive/shared';
import { D, toMoneyString } from '@olive/simulation';
import {
  ACCOUNT, DEC253, HORECA_LEAD_TYPES, acceptanceProbability, channelWtpFactor, crefFor, eventSpec, leadCampaignPlan, leadDraw, leadOrder, officeCrmCapacity,
  orderDraw, orderUnits, packFormat, seasonPosition, windowsLeft,
} from '@olive/simulation/v3522';
import type pg from 'pg';
import { many, maybeOne, one, withTx, type Queryable, type Tx } from '../../db';
import { lockOwnCash } from '../context';
import { postEntry } from '../ledger';
import { writeOutbox } from '../outbox';
import { scheduleEvent } from '../scheduler';
import { loadWorldV3522, type WorldV3522 } from './context';
import { ensureDistrictPool, seasonRow } from './customers';
import { confirmB2BDelivery, invoiceB2BOrder } from './receivables';
import { freightQuote, intraDistrictActive } from './freight';

/**
 * M12-B04 — Pipeline B2B HoReCa (Master §10).
 *
 * Normato, attivo in ogni mondo 3.5.22:
 *   campagna «lead_b2b» → prospect estratti dal bacino HoReCa del distretto (unico e condiviso, P0-15) → conversione
 *   con estrazione unica → cliente del CRM. Spesa reale (lead × CPL) su 5400; capienza prospect e clienti degli uffici.
 *
 * Sperimentale, solo mondi alpha con `params.b2b = 1` (DEC-253 e partenza intradistrettuale, da approvare):
 *   - occasioni d'ordine dei clienti acquisiti a ogni finestra di aggregazione (vedi simulation/v3522/b2b-pipeline.ts);
 *   - partenza automatica dell'ordine coperto verso un cliente dello stesso distretto della merce: trasporto a carico
 *     del cliente (Master §9), quindi nessuna tariffa per il venditore; ricavo, costo del venduto e credito alla
 *     partenza (receivables.ts); incasso alla scadenza del canale. L'**arrivo** non è calcolabile senza il tempo di
 *     transito intradistrettuale (P0-09): la consegna non viene confermata (XP di consegna non maturata).
 * Nessun ordine garantito, nessuna domanda infinita, nessuna nuova ancora di prezzo.
 */
const money = (n: number) => toMoneyString(D(n));
const H = 3_600_000;
export const MARKETING_ACCOUNT = '5400';
export const ARRIVAL_PENDING = 'Arrivo non calcolabile: tempo di transito intradistrettuale non definito (P0-09). Ricavo e credito registrati alla partenza.';

export async function b2bAlphaActive(q: Queryable, worldId: string): Promise<boolean> {
  if (process.env.NODE_ENV === 'production') return false;
  const r = await maybeOne<{ b2b: string | null }>(q, `SELECT a.params->>'b2b' AS b2b FROM alpha_market_worlds a JOIN worlds w ON w.id = a.world_id WHERE a.world_id = $1 AND w.clock_mode = 'virtual'`, [worldId]);
  return !!r && r.b2b === '1';
}

export async function crmCapacity(q: Queryable, w: WorldV3522, companyId: string, season: number) {
  const sites = await many<{ office_level: number; district_id: string }>(q, `SELECT office_level, district_id FROM ind_sites WHERE company_id = $1 AND status = 'active'`, [companyId]);
  const cap = sites.reduce((a, s) => { const c = officeCrmCapacity(w.reg, s.office_level); return { clients: a.clients + c.clients, prospects: a.prospects + c.prospects }; }, { clients: 0, prospects: 0 });
  const used = await one<{ clients: string; prospects: string }>(q, `SELECT count(*) FILTER (WHERE stage = 'client')::text AS clients,
      count(*) FILTER (WHERE stage IN ('prospect','lead') AND ($3::boolean OR lead_expires_season_no IS NULL OR lead_expires_season_no >= $2))::text AS prospects FROM com_crm_entries WHERE company_id = $1`, [companyId, season, commercialV11C(w)]);
  return { ...cap, usedClients: Number(used.clients), usedProspects: Number(used.prospects), freeClients: Math.max(0, cap.clients - Number(used.clients)), freeProspects: Math.max(0, cap.prospects - Number(used.prospects)), districts: [...new Set(sites.map((s) => s.district_id))] };
}

async function audienceIds(q: Queryable, w: WorldV3522, companyId: string, district: string): Promise<string[]> {
  return (await many<{ id: string }>(q, `SELECT c.id FROM com_customers c WHERE c.world_id = $1 AND c.district_id = $2 AND c.customer_type = ANY($3::text[]) AND c.origin = 'world_seed'
      AND NOT EXISTS (SELECT 1 FROM com_crm_entries e WHERE e.company_id = $4 AND e.customer_id = c.id) ORDER BY c.id`, [w.id, district, [...HORECA_LEAD_TYPES], companyId])).map((r) => r.id);
}

export async function leadCampaignPreview(q: Queryable, worldId: string, companyId: string, r: { district: string; budgetEur: number; now: Date }) {
  const w = await loadWorldV3522(q, worldId);
  const season = seasonPosition(w.clock, w.epoch, r.now).season;
  const cap = await crmCapacity(q, w, companyId, season);
  const pooled = await maybeOne(q, 'SELECT 1 FROM com_district_pools WHERE world_id = $1 AND district_id = $2', [w.id, r.district]);
  const audience = pooled ? (await audienceIds(q, w, companyId, r.district)).length : Object.entries(w.reg.param<Record<string, number>>('commercial.pool_per_district')).filter(([t]) => (HORECA_LEAD_TYPES as readonly string[]).includes(t)).reduce((a, [, n]) => a + n, 0);
  const plan = leadCampaignPlan(w.reg, { budgetEur: r.budgetEur, audience, crmFree: cap.freeProspects, rep: await companyReputation(q, w, companyId) });
  if (commercialV11C(w)) plan.blocked.push('Campagne B2B disattivate: usa agenti locali/regionali o fiere');
  if (!cap.districts.includes(r.district)) plan.blocked.push('Serve una sede attiva con ufficio nel distretto (capienza CRM)');
  return { plan, crm: cap, audience, types: [...HORECA_LEAD_TYPES], leadDurationAnnate: w.reg.param<number>('commercial.lead_duration_annate'),
    ordersExperimental: await b2bAlphaActive(q, worldId),
    rules: ['Lead = budget / CPL, limitati dal pubblico HoReCa del distretto non ancora nel CRM e dalla capienza prospect degli uffici; si paga solo il lead generato.',
      'Conversione con estrazione unica per lead (seed del mondo): nessuna ripetizione, nessun cliente garantito. I lead non convertiti restano per la durata del registro.',
      'Un cliente acquisito ha un fabbisogno annuo finito e condiviso con le altre aziende: nessun ordine garantito.'] };
}

export async function authorizeLeadCampaign(pool: pg.Pool, i: { worldId: string; companyId: string; district: string; budgetEur: number; expectedSpendEur: string; idempotencyKey: string; now: Date }) {
  return withTx(pool, async (tx) => {
    const prev = await maybeOne<{ id: string; leads: number; clients: number; spend_eur: string }>(tx, 'SELECT id, leads, clients, spend_eur::text FROM com_lead_campaigns WHERE company_id = $1 AND idempotency_key = $2', [i.companyId, i.idempotencyKey]);
    if (prev) return { created: false, campaignId: prev.id, leads: prev.leads, clients: prev.clients, spendEur: prev.spend_eur };
    const w = await loadWorldV3522(tx, i.worldId);
    if (commercialV11C(w)) throw new DomainError('ACTION_BLOCKED','Campagne B2B disattivate: usa agenti o fiere');
    const avail = await lockOwnCash(tx, i.companyId);
    await ensureDistrictPool(tx, w, i.district, i.now);
    await tx.query('SELECT id FROM com_crm_entries WHERE company_id = $1 FOR UPDATE', [i.companyId]);
    const season = seasonPosition(w.clock, w.epoch, i.now).season;
    const cap = await crmCapacity(tx, w, i.companyId, season);
    const ids = await audienceIds(tx, w, i.companyId, i.district);
    const plan = leadCampaignPlan(w.reg, { budgetEur: i.budgetEur, audience: ids.length, crmFree: cap.freeProspects, rep: await companyReputation(tx, w, i.companyId) });
    if (!cap.districts.includes(i.district)) plan.blocked.push('Serve una sede attiva con ufficio nel distretto (capienza CRM)');
    if (plan.blocked.length) throw new DomainError('ACTION_BLOCKED', plan.blocked.join('; '), { reason: 'CAMPAIGN_BLOCKED' });
    if (money(plan.spendEur) !== D(i.expectedSpendEur).toFixed(2)) throw new DomainError('QUOTE_EXPIRED', `Preventivo cambiato: spesa ${money(plan.spendEur)} €`, { spendEur: money(plan.spendEur) });
    if (avail.lt(plan.spendEur)) throw new DomainError('INSUFFICIENT_FUNDS', `Liquidità propria insufficiente: servono ${money(plan.spendEur)} €, disponibili ${avail.toFixed(2)} €`);
    const seed = (await one<{ seed: string }>(tx, 'SELECT seed FROM worlds WHERE id = $1', [w.id])).seed;
    const chosen = leadOrder(seed, i.companyId, i.idempotencyKey, ids).slice(0, plan.leads);
    const c = await one<{ id: string }>(tx, `INSERT INTO com_lead_campaigns(world_id, company_id, kind, district_id, customer_types, budget_eur, cpl_eur, leads, spend_eur, conversion, clients, season_no, balance_version, idempotency_key, authorized_at)
      VALUES ($1,$2,'lead_b2b',$3,$4,$5,$6,$7,$8,$9,0,$10,$11,$12,$13) RETURNING id`,
      [w.id, i.companyId, i.district, [...HORECA_LEAD_TYPES], money(i.budgetEur), money(plan.cplEur), plan.leads, money(plan.spendEur), plan.conversion.toFixed(6), season, w.balanceVersionId, i.idempotencyKey, i.now]);
    await postEntry(tx, { companyId: i.companyId, eventId: `lead-campaign:${c.id}`, postingKey: 'spend', effectiveAt: i.now, description: `Campagna lead B2B HoReCa ${i.district}: ${plan.leads} lead × ${money(plan.cplEur)} €`,
      lines: [{ accountCode: MARKETING_ACCOUNT, debit: money(plan.spendEur) }, { accountCode: ACCOUNT.CASH, credit: money(plan.spendEur) }] });
    let clients = 0; const expires = season + w.reg.param<number>('commercial.lead_duration_annate') - 1;
    // DEC-261 (a), sandbox: il lead definitivamente non convertito (estrazione sfavorevole) passa a «lost» e libera la
    // capienza prospect, restando nel CRM per la deduplica; la capienza clienti resta invariata
    const lostFrees = Number(w.alpha?.leadLostFrees ?? 0) === 1;
    for (const cid of chosen) {
      const u = leadDraw(seed, i.companyId, cid);
      const convert = u < plan.conversion && clients < cap.freeClients;
      if (convert) clients++;
      const stage = convert ? 'client' : lostFrees && u >= plan.conversion ? 'lost' : 'lead';
      await tx.query(`INSERT INTO com_crm_entries(world_id, company_id, customer_id, stage, first_channel, first_season_no, campaign_id, lead_expires_season_no, conversion_draw, created_at)
        VALUES ($1,$2,$3,$4,'lead_b2b',$5,$6,$7,$8,$9)`, [w.id, i.companyId, cid, stage, season, c.id, stage === 'lead' ? expires : null, u.toFixed(16), i.now]);
    }
    await tx.query('UPDATE com_lead_campaigns SET clients = $2 WHERE id = $1', [c.id, clients]);
    if (clients > 0 && await b2bAlphaActive(tx, w.id)) await scheduleOrderWindow(tx, w, i.companyId, new Date(i.now.getTime() + w.reg.param<number>('commercial.b2b_aggregation_min_window_h') * H));
    await writeOutbox(tx, { worldId: w.id, companyId: i.companyId, type: 'LEAD_CAMPAIGN_AUTHORIZED', aggregateType: 'com_lead_campaign', aggregateId: c.id, payload: { leads: plan.leads, clients, spendEur: money(plan.spendEur) }, actor: 'engine:3.5.22' });
    return { created: true, campaignId: c.id, leads: plan.leads, clients, spendEur: money(plan.spendEur) };
  });
}

// ------------------------------------------------------------------------------------------------ DEC-253 (sperimentale)
export async function scheduleOrderWindow(tx: Tx, w: WorldV3522, companyId: string, at: Date) {
  if(commercialV11C(w))at=new Date(alignedOrderWindow(firstOrderAt(w.epoch.getTime(),w.clock.seasonSeconds),at.getTime(),w.reg.param<number>('commercial.b2b_aggregation_min_window_h')));
  await scheduleEvent(tx, { worldId: w.id, type: 'B2B_ORDER_WINDOW', ...eventSpec('B2B_ORDER_WINDOW'), ...(commercialV11C(w)&&seasonPosition(w.clock,w.epoch,at).elapsedH.eq(0)?{priority:310}:{}), executeAt: at, payload: { companyId }, idempotencyKey: `b2b-window:${companyId}:${at.toISOString()}` });
}

/** An unanswered offer is not an obligation; no demand was consumed and no penalty is due. */
export async function expireB2BOffer(tx: Tx, orderId: string, at: Date): Promise<boolean> {
  const r=await tx.query(`UPDATE com_b2b_orders SET status='cancelled', decided_at=$2, blocked_reason='Offerta scaduta senza decisione (nessuna penale)', version=version+1 WHERE id=$1 AND status='offered' AND due_at<=$2`,[orderId,at]);
  return (r.rowCount??0)>0;
}
/** Finestra d'ordine dell'azienda (evento, idempotente per (azienda, cliente, istante)). */
export async function b2bOrderWindow(tx: Tx, w: WorldV3522, companyId: string, at: Date): Promise<{ orders: number; draws: number }> {
  if (!(await b2bAlphaActive(tx, w.id))) return { orders: 0, draws: 0 };
  if(commercialV11C(w)){
    const aligned=alignedOrderWindow(firstOrderAt(w.epoch.getTime(),w.clock.seasonSeconds),at.getTime(),w.reg.param<number>('commercial.b2b_aggregation_min_window_h'));
    if(at.getTime()!==aligned){await scheduleOrderWindow(tx,w,companyId,new Date(aligned));return {orders:0,draws:0};}
  }
  const industrial = industrialB2bActive(w);
  if(industrial){
    await lockNpcLiquidationCompany(tx,w.id,companyId);
    await lockOwnCash(tx,companyId);
    await tx.query('INSERT INTO com_b2b_queue(company_id) VALUES ($1) ON CONFLICT DO NOTHING',[companyId]);
    await tx.query('SELECT company_id FROM com_b2b_queue WHERE company_id=$1 FOR UPDATE',[companyId]);
  }
  const windowH = w.reg.param<number>('commercial.b2b_aggregation_min_window_h');
  await scheduleOrderWindow(tx, w, companyId, new Date(at.getTime() + windowH * H));
  // offerte non decise oltre la scadenza: decadono senza penalità (nessun obbligo assunto)
  await tx.query(`UPDATE com_b2b_orders SET status = 'cancelled', decided_at = $2, blocked_reason = 'Offerta del cliente scaduta senza decisione', version = version + 1 WHERE company_id = $1 AND status = 'offered' AND due_at <= $2`, [companyId, at]);
  const pos = seasonPosition(w.clock, w.epoch, at);
  const nWin = windowsLeft(pos.endsAt.getTime(), at.getTime(), windowH);
  const seed = (await one<{ seed: string }>(tx, 'SELECT seed FROM worlds WHERE id = $1', [w.id])).seed;
  const clients = await many<{ customer_id: string; customer_type: string; agent_type:string|null }>(tx, `SELECT e.customer_id, c.customer_type, a.agent_type FROM com_crm_entries e JOIN com_customers c ON c.id = e.customer_id LEFT JOIN com_agents a ON a.id=e.agent_id AND a.company_id=e.company_id
     WHERE e.company_id = $1 AND e.stage = 'client' AND c.customer_type = ANY($2::text[])
       AND (NOT $3::boolean OR EXISTS (SELECT 1 FROM ind_sites s WHERE s.company_id = e.company_id AND s.district_id = c.district_id AND s.status = 'active')) ORDER BY e.customer_id`, [companyId, industrial ? [...HORECA_LEAD_TYPES,...INDUSTRIAL_TYPES] : [...HORECA_LEAD_TYPES], industrial || await satisfactionActive(tx, w.id)]); // N10: nessun nuovo ordine non eseguibile (P0-09)
  const items = await many<{ reference_key: string; unit_price_eur: string; horeca_price_eur: string | null; distributor_price_eur: string | null; channels:string[]; b2b_ready_from: Date | null }>(tx, `SELECT reference_key, unit_price_eur::text, horeca_price_eur::text, distributor_price_eur::text, channels, b2b_ready_from FROM com_catalog_items WHERE company_id = $1 AND status = 'active' AND ('HoReCa' = ANY(channels) OR ($2::boolean AND 'distributore'=ANY(channels))) ORDER BY reference_key`, [companyId,industrial]);
  if(industrial && await maybeOne(tx, `SELECT 1 FROM com_b2b_orders WHERE company_id=$1 AND status='accepted' AND (reference_key LIKE '%|PK04' OR reference_key LIKE '%|PK08')`,[companyId])) await reallocateB2B(tx,w,companyId);
  let orders = 0; let draws = 0;
  const calibrated=industrial&&commercialV11C(w);
  const recentSince=new Date(at.getTime()-wholesaleOrderIntervalHours*H);
  const agents=calibrated?await one<{n:string; horeca:string}>(tx,`SELECT count(*) FILTER (WHERE category='table')::text AS n, count(*) FILTER (WHERE agent_type IN ('Locale','Regionale') AND category IS DISTINCT FROM 'table')::text AS horeca FROM com_agents WHERE company_id=$1 AND status IN ('active','notice') AND agent_type IN ('Locale','Regionale','Nazionale') AND period_started_at<=$2 AND period_ends_at>$2`,[companyId,at]):{n:'0',horeca:'0'};
  const limit=wholesaleCompanyDailyLimit(Number(agents.n));
  const history=calibrated?await one<{wholesale:string;horeca:string;last_wholesale:Date|null;last_horeca:Date|null}>(tx,`SELECT count(*) FILTER (WHERE channel IN ('distributore','grossista') AND offered_at>$2)::text AS wholesale, count(*) FILTER (WHERE channel='HoReCa' AND offered_at>$2)::text AS horeca, max(offered_at) FILTER (WHERE channel IN ('distributore','grossista')) AS last_wholesale,max(offered_at) FILTER (WHERE channel='HoReCa' AND EXISTS (
    SELECT 1 FROM com_b2b_order_lines_v l WHERE l.order_id=orders.id AND split_part(l.reference_key,'|',4)<>'IM'
  )) AS last_horeca FROM com_b2b_orders orders WHERE company_id=$1 AND offered_at<=$3 AND origin='crm'`,[companyId,recentSince,at]):{wholesale:'0',horeca:'0',last_wholesale:null,last_horeca:null};
  let wholesaleOffers=Number(history.wholesale);
  let lastWholesale=history.last_wholesale?.getTime()??-Infinity;
  let lastHoreca=history.last_horeca?.getTime()??-Infinity;
  const wholesaleKeys=items.filter(x=>x.channels.includes('distributore')).map(x=>x.reference_key);
  const wholesaleSpacing=wholesaleKeys.some(isOilReference)?24/limit:catalogSpacingHours(wholesaleKeys,limit);

  const horecaLimit=horecaCompanyDailyLimit(Number(agents.horeca));
  let horecaOffers=Number(history.horeca);
  const tableSpacing=catalogSpacingHours(items.filter(x=>x.channels.includes('HoReCa')&&!isOilReference(x.reference_key)).map(x=>x.reference_key),horecaLimit);
  // A full daily quota must not permanently favour clients with the lowest UUID.
  const orderedClients=calibrated?[...clients].sort((a,b)=>orderDraw(seed+':rotation',companyId,a.customer_id,at.toISOString())-orderDraw(seed+':rotation',companyId,b.customer_id,at.toISOString())):clients;
  for (const cl of orderedClients) {
    if (await maybeOne(tx, 'SELECT 1 FROM com_b2b_order_draws WHERE company_id = $1 AND customer_id = $2 AND window_at = $3', [companyId, cl.customer_id, at])) continue;
    const rec = async (o: { outcome: string; ref?: string; units?: number; price?: number; wtp?: number; p?: number; u?: number; orderId?: string }) => {
      draws++;
      await tx.query(`INSERT INTO com_b2b_order_draws(company_id, customer_id, window_at, reference_key, units, unit_price_eur, wtp_median_eur, probability, draw, outcome, order_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
        [companyId, cl.customer_id, at, o.ref ?? null, o.units ?? 0, o.price?.toFixed(4) ?? null, o.wtp?.toFixed(4) ?? null, o.p?.toFixed(6) ?? null, o.u?.toFixed(16) ?? null, o.outcome, o.orderId ?? null]);
    };
    if (!items.length) { await rec({ outcome: 'no_catalog' }); continue; }
    const wholesale = industrial && (INDUSTRIAL_TYPES as readonly string[]).includes(cl.customer_type);
    if(calibrated&&wholesale&&(wholesaleOffers>=limit||at.getTime()-lastWholesale<wholesaleSpacing*H||await maybeOne(tx,`SELECT 1 FROM com_b2b_orders WHERE company_id=$1 AND customer_id=$2 AND channel IN ('distributore','grossista') AND (offered_at>$3 OR status IN ('offered','accepted','covered')) LIMIT 1`,[companyId,cl.customer_id,recentSince]))){await rec({outcome:'no_reference'});continue;}
    if(calibrated&&!wholesale&&(horecaOffers>=horecaLimit||await maybeOne(tx,`SELECT 1 FROM com_b2b_orders WHERE company_id=$1 AND customer_id=$2 AND channel='HoReCa' AND (offered_at>$3 OR status IN ('offered','accepted','covered')) LIMIT 1`,[companyId,cl.customer_id,new Date(at.getTime()-12*H)]))){await rec({outcome:'no_reference'});continue;}
    const channel = wholesale ? (cl.customer_type==='Grossista'?'grossista':'distributore') : 'HoReCa';
    const factor = channelWtpFactor(w.reg, cl.customer_type);
    const row = await seasonRow(tx, cl.customer_id, pos.season);
    // la stessa azienda non riceve un secondo ordine per un fabbisogno già impegnato in offerte aperte
    // fabbisogno già richiesto in offerte non ancora decise di questa azienda: non si richiede due volte
    const openOffers = await many<{ reference_key: string; units: number }>(tx, `SELECT l.reference_key,l.units FROM com_b2b_orders o JOIN com_b2b_order_lines_v l ON l.order_id=o.id WHERE o.company_id = $1 AND o.customer_id = $2 AND o.status = 'offered'`, [companyId, cl.customer_id]);
    const pendingOf = (product: 'oil' | 'table') => openOffers.filter((x) => (x.reference_key.split('|')[3] === 'IM') === (product === 'oil')).reduce((a, x) => a + x.units * (packFormat(w.reg, x.reference_key.split('|')[4]!)?.netto ?? 0), 0);
    let best: { ref: string; units: number; price: number; wtp: number; p: number; readyFrom: Date | null; lines?:BasketLine[] } | null = null;
    let candidates:BasketCandidate[]=[];
    const mixed=industrial&&commercialV11C(w);
    for (const it of items) {
      const [, , , line, fmt] = it.reference_key.split('|');
      const product = line === 'IM' ? 'oil' : 'table';
      const remaining = Number(product === 'oil' ? row.oil : row.tab) - pendingOf(product);
      const f = packFormat(w.reg, fmt!); if (!f || !(f.netto > 0)) continue;
      const drum = isDrumReference(w,it.reference_key);
      const ibc=isIbc(w,it.reference_key);
      if(ibc&&!wholesale)continue;
      const perCollo=unitsPerCollo(f.unita_cartone);
      if (wholesale ? (!it.channels.includes('distributore') || (!drum && !commercialV11C(w))) : (drum || !it.channels.includes('HoReCa'))) continue;
      let wtp:number|null;
      if(ibc)wtp=ibcPrice(w,it.reference_key);
      else if(wholesale && drum) wtp=drumBenchmark(w,it.reference_key);
      else if(wholesale){const cr=crefFor(w.reg,it.reference_key,{consumerAllFamilies:true});wtp='blocked' in cr?null:cr.distributore?.priceEur??null;}
      else {const cr=crefFor(w.reg,it.reference_key,{consumerAllFamilies:true});wtp='blocked' in cr||cr.consumer.diretta===null||factor===null?null:cr.consumer.diretta*factor;}
      if(wtp===null||!(wtp>0))continue;
      if(mixed && wholesale && !drum && it.channels.includes('HoReCa') && Number(it.distributor_price_eur??it.unit_price_eur)>=Number(it.horeca_price_eur??it.unit_price_eur))continue;
      const price=Number(wholesale ? it.distributor_price_eur ?? it.unit_price_eur : it.horeca_price_eur ?? it.unit_price_eur);
      if(mixed){candidates.push({referenceKey:it.reference_key,price,wtp,p:acceptanceProbability(w.reg,price,wtp),net:f.netto,perPallet:ibc?1:f.unita_pallet??0,perCollo,product,family:ibc?it.reference_key:f.famiglia,drum,readyFrom:it.b2b_ready_from&&it.b2b_ready_from>at?it.b2b_ready_from:null});continue;}
      const normal=orderUnits(remaining,nWin,f.netto);
      const units=wholesale&&!drum?packagedWholesaleUnits(remaining,f.netto,normal,f.unita_pallet??0):industrial?orderUnitsWithMinimum(remaining,f.netto,normal,channel,price,perCollo):floorToCollo(normal,perCollo);
      if(!units)continue;
      const p = acceptanceProbability(w.reg, price, wtp);
      if (!best || p > best.p) best = { ref: it.reference_key, units, price, wtp, p, readyFrom: it.b2b_ready_from && it.b2b_ready_from > at ? it.b2b_ready_from : null };
    }
    if(mixed){
      // A catalog attracts demand according to distinct products eligible for this customer;
      // different pack sizes of the same product do not manufacture extra demand.
      // Repeat restaurant orders remain subject to normal cooldown, price acceptance, case size and annual demand.
      const lastOil=!wholesale && cl.customer_type==='Ristorante' && candidates.some(x=>x.product==='oil')
        ?await maybeOne<{reference_key:string}>(tx,`SELECT l.reference_key FROM com_b2b_orders o JOIN com_b2b_order_lines_v l ON l.order_id=o.id
        WHERE o.company_id=$1 AND o.customer_id=$2 AND o.channel='HoReCa' AND o.status='delivered'
        AND o.delivered_at>=$3 AND split_part(l.reference_key,'|',4)='IM' ORDER BY o.delivered_at DESC,o.id,l.line_no LIMIT 1`,
        [companyId,cl.customer_id,new Date(at.getTime()-w.clock.seasonSeconds*1000)]):null;
      const repeat=candidates.find(x=>x.referenceKey===lastOil?.reference_key && x.net*x.perCollo<=Number(row.oil)-pendingOf('oil'));
      candidates=candidates.filter(c=>c.product!=='oil'||c.net*c.perCollo<=Number(row.oil)-pendingOf('oil'));
      const baseProbability=wholesale&&candidates.some(c=>c.product==='oil')?0.25:orderOpportunityProbability(candidates.map(c=>c.referenceKey),wholesale);
      const probability=repeat?Math.min(1,baseProbability*1.35):baseProbability;
      const opportunity=orderDraw(JSON.stringify([seed,'catalog-opportunity']),companyId,cl.customer_id,at.toISOString());
      if(opportunity>=probability){await rec({outcome:'no_reference'});continue;}
      const remaining={oil:Number(row.oil)-pendingOf('oil'),table:Number(row.tab)-pendingOf('table')};
      if(!wholesale){
        // All customers are evaluated in the same 24-hour batch. Only table olives use breadth spacing.
        candidates=horecaSelection(candidates,opportunity,at.getTime()-lastHoreca>=tableSpacing*H);
      }
      // Stable, independent draws for basket size, SKU preference and quantity; never reuse the order acceptance draw.
      const draw=(kind:'drums'|'packaged'|'horeca')=>(key:string)=>orderDraw(JSON.stringify([seed,'B2B01',kind,key]),companyId,cl.customer_id,at.toISOString());
      const baskets=wholesale?[buildBasket(candidates,remaining,nWin,'drums',draw('drums'),true,wholesaleDrumLimit(cl.agent_type)),...[...new Set(candidates.filter(c=>!c.drum).map(c=>c.family))].map(f=>buildBasket(candidates.filter(c=>c.family===f),remaining,nWin,'packaged',draw('packaged'),true))]:[buildBasket(candidates,remaining,nWin,'horeca',draw('horeca'))];
      // Un paniere misto può essere impossibile pur avendo domanda sufficiente per una singola latta.
      if(!wholesale&&!baskets[0]?.length){
        for(const c of candidates.filter(x=>x.product==='oil'))baskets.push(buildBasket([c],remaining,nWin,'horeca',draw('horeca')));
      }
      if(repeat && opportunity>=baseProbability){
        const refill=buildBasket([repeat],remaining,nWin,'horeca',draw('horeca'));
        if(!refill.length){await rec({outcome:'no_reference'});continue;}
        baskets.splice(0,baskets.length,refill);
      }
      const feasible=baskets.filter(x=>x.length>0);
      if(wholesale&&wholesaleKeys.some(isOilReference)&&!feasible.some(b=>b[0]?.product==='oil')){
        const tableKeys=wholesaleKeys.filter(k=>!isOilReference(k));
        if(at.getTime()-lastWholesale<catalogSpacingHours(tableKeys,limit)*H||opportunity>=orderOpportunityProbability(tableKeys,true)){await rec({outcome:'no_reference'});continue;}
      }
      // Alterna famiglie a parità di convenienza senza aumentare il tetto di ordini.
      if(wholesale&&feasible.some(b=>b[0]?.product==='oil')&&feasible.length>1){
        const weights=feasible.map(b=>b[0]!.p);
        let pick=draw('packaged')('family')*weights.reduce((a,b)=>a+b,0);
        const idx=weights.findIndex(x=>(pick-=x)<0);
        feasible.splice(0,feasible.length,feasible[Math.max(0,idx)]!);
      }
      for(const basket of feasible){
        const value=basket.reduce((s,l)=>s+l.units*l.price,0);const wtpTotal=basket.reduce((s,l)=>s+l.units*l.wtp,0);
        const p=acceptanceProbability(w.reg,value,wtpTotal);const first=basket[0]!;
        if(!best||p>best.p)best={ref:first.referenceKey,units:first.units,price:first.price,wtp:first.wtp,p,readyFrom:basket.reduce<Date|null>((d,l)=>l.readyFrom&&(!d||l.readyFrom>d)?l.readyFrom:d,null),lines:basket.map(l=>({referenceKey:l.referenceKey,units:l.units,unitPriceEur:l.price.toFixed(4),wtpEur:l.wtp}))};
      }
    }
    if (!best) { const anyNeed = Number(row.oil) > 0 || Number(row.tab) > 0; await rec({ outcome: anyNeed ? 'no_reference' : 'no_need' }); continue; }
    const u = orderDraw(seed, companyId, cl.customer_id, at.toISOString());
    if (u >= best.p) { await rec({ outcome: 'declined_price', ref: best.ref, units: best.units, price: best.price, wtp: best.wtp, p: best.p, u }); continue; }
    const timing = commercialV11C(w) && await satisfactionActive(tx,w.id);
    const expires = new Date(at.getTime() + (timing ? b2bTiming(channel).acceptH : DEC253.dueWindows * windowH) * H);
    const o = await one<{ id: string }>(tx, `INSERT INTO com_b2b_orders(world_id, company_id, customer_id, channel, reference_key, units, unit_price_eur, q_min, offered_at, due_at, origin, ready_from_at, timing_version, offer_expires_at,basket_lines)
      VALUES ($1,$2,$3,$9,$4,$5,$6,NULL,$7,$8,'crm',$10,$11,$8,$12::jsonb) RETURNING id`, [w.id, companyId, cl.customer_id, best.ref, best.units, best.price.toFixed(4), at, expires,channel,timing?best.readyFrom:null,timing?ORDER_TIMING_VERSION:0,best.lines&&best.lines.length>1?JSON.stringify(best.lines):null]);
    if(timing) await scheduleEvent(tx,{worldId:w.id,type:'B2B_OFFER_EXPIRE',...eventSpec('B2B_OFFER_EXPIRE'),executeAt:expires,payload:{orderId:o.id},idempotencyKey:`b2b-offer-expire:${o.id}`});
    await rec({ outcome: 'order', ref: best.ref, units: best.units, price: best.price, wtp: best.wtp, p: best.p, u, orderId: o.id });
    orders++;
    if(wholesale){wholesaleOffers++;lastWholesale=at.getTime();}else{
      horecaOffers++;
      if((best.lines??[{referenceKey:best.ref}]).some(l=>!isOilReference(l.referenceKey)))lastHoreca=at.getTime();
    }
    await writeOutbox(tx, { worldId: w.id, companyId, type: 'B2B_OFFER_RECEIVED', aggregateType: 'com_b2b_order', aggregateId: o.id, payload: { units: best.lines?.reduce((a,l)=>a+l.units,0)??best.units, referenceKey: best.ref,lines:best.lines??null }, actor: 'engine:3.5.22' });
  }
  if (orders) for (const m of await many<{ user_id: string }>(tx, 'SELECT user_id FROM company_members WHERE company_id = $1', [companyId]))
    await tx.query(`INSERT INTO notifications(world_id, company_id, user_id, type, message, payload, created_at) VALUES ($1,$2,$3,'B2B_OFFER_RECEIVED',$4,$5,$6)`,
      [w.id, companyId, m.user_id, `${orders} nuove richieste d'ordine B2B da decidere`, JSON.stringify({ orders }), at]);
  await b2bLocalDispatch(tx, w, companyId, at);
  return { orders, draws };
}

/**
 * Partenza automatica (sperimentale) degli ordini integralmente coperti verso clienti dello stesso distretto della
 * merce riservata; nessuna aggregazione: anche una sola confezione può partire. Ricavo e credito alla partenza; arrivo in attesa.
 */
export async function b2bLocalDispatch(tx: Tx, w: WorldV3522, companyId: string, at: Date): Promise<string[]> {
  if (!(await b2bAlphaActive(tx, w.id))) return [];
  // PALLET02: disattiva le vecchie attese, anche se la finestra non è ancora scaduta.
  // Non si accorciano le scadenze promesse agli ordini preesistenti (sub_pallet/window_ends_at restano nello storico).
  await tx.query(`UPDATE com_b2b_orders SET aggregation_status=NULL, aggregation_group=NULL,
    blocked_reason=CASE WHEN blocked_reason='In attesa di aggregazione pallet' THEN NULL ELSE blocked_reason END
    WHERE world_id=$1 AND company_id=$2 AND status IN ('accepted','covered') AND aggregation_status IS NOT NULL`,[w.id,companyId]);
  const rows = await many<{ id: string; customer_district: string }>(tx,
    `SELECT o.id, c.district_id AS customer_district FROM com_b2b_orders o JOIN com_customers c ON c.id = o.customer_id
      WHERE o.world_id=$1 AND o.company_id=$2 AND o.status = 'covered' AND (o.timing_version=0 OR o.fail_at IS NULL OR o.fail_at>$3) ORDER BY o.priority`, [w.id,companyId, at]);
  const out: string[] = [];
  for (const o of rows) {
    const ls=await orderLines(tx,o.id);
    // Non basta lo stato "covered": controlla la copertura effettiva di ogni riga prima della partenza.
    const reservations=await many<{ d:string|null; line:string; quantity:string; valid:boolean }>(tx,
      `SELECT coalesce(rc.district_id,s.district_id) AS d,coalesce(nullif(split_part(r.source_id,'#',3),''),'0') AS line,r.quantity::text,
        (l.status='available' AND (l.expires_at IS NULL OR l.expires_at>$3) AND coalesce(l.attributes->>'blocked','false')='false' AND coalesce(l.attributes->>'wip','false')='false' AND l.quantity>=r.quantity) AS valid
        FROM inventory_reservations r JOIN inventory_lots l ON l.id=r.lot_id JOIN storage_locations sl ON sl.id=l.location_id LEFT JOIN ind_sites s ON s.id=sl.site_ref LEFT JOIN com_retail_centers rc ON rc.location_id=sl.id AND rc.company_id=l.company_id AND rc.status='active'
        WHERE r.company_id=$1 AND r.source_type='b2b_order' AND r.state='active' AND split_part(r.source_id,'#',1)=$2`,[companyId,o.id,at]);
    const covered=ls.length>0&&reservations.length>0&&reservations.every(r=>r.valid&&/^\d+$/.test(r.line)&&Number(r.line)<ls.length)&&
      ls.every((l,i)=>reservations.filter(r=>Number(r.line)===i).reduce((sum,r)=>sum.plus(r.quantity),D(0)).minus(D(l.units).times(lineNet(w,l.referenceKey))).abs().lte('0.000001'));
    if(!covered){
      await tx.query(`UPDATE com_b2b_orders SET status='accepted',blocked_reason='Merce riservata insufficiente o non più utilizzabile',version=version+1 WHERE id=$1`,[o.id]);
      continue;
    }
    if(reservations.some(r=>r.d!==o.customer_district)){
      await tx.query(`UPDATE com_b2b_orders SET blocked_reason='Spedizione fuori distretto senza matrice delle distanze (P0-09)' WHERE id=$1`,[o.id]);continue;
    }
    if(ls.every(l=>isContainerRef(w,l.referenceKey))){
      const fq=freightQuote(w,{kind:'containers',fromDistrict:o.customer_district,toDistrict:o.customer_district,palletEq:basketPallets(w,ls),purpose:'sale'});
      if(!fq.ok){await tx.query('UPDATE com_b2b_orders SET blocked_reason=$2 WHERE id=$1',[o.id,fq.reason]);continue;}
    }
    await invoiceB2BOrder(tx, o.id, at);
    await applyDispatchPenalty(tx, w, o.id, at); // M12-B07-B N10: ritardo rispetto alla scadenza di spedizione
    if (intraDistrictActive(w)) {
      // P0-09 diagonale (sperimentale): trasporto a carico del cliente, arrivo dopo il tempo della prima fascia
      const eq = basketPallets(w,ls);
      const fq = freightQuote(w, { kind: 'pallets', fromDistrict: o.customer_district, toDistrict: o.customer_district, palletEq: eq, purpose: 'sale' });
      const minutes = fq.ok ? fq.minutes : 0;
      const arr = new Date(at.getTime() + minutes * 60_000);
      await tx.query('UPDATE com_b2b_orders SET blocked_reason = $2 WHERE id = $1', [o.id, `In viaggio: arrivo previsto ${arr.toISOString()} (prima fascia, trasporto a carico del cliente${fq.ok ? `, ${fq.eur.toFixed(2)} € al cliente` : ''})`]);
      await scheduleEvent(tx, { worldId: w.id, type: 'B2B_ARRIVAL', ...eventSpec('B2B_ARRIVAL'), executeAt: arr, payload: { orderId: o.id }, idempotencyKey: `b2b-arrival:${o.id}` });
    } else await tx.query('UPDATE com_b2b_orders SET blocked_reason = $2 WHERE id = $1', [o.id, ARRIVAL_PENDING]);
    out.push(o.id);
  }
  return out;
}

// Riutilizzata dal pulsante e dagli eventi legacy: stessi lock e riserve ricalcolate al tempo effettivo.
export async function refreshB2BDispatch(tx:Tx,w:WorldV3522,companyId:string,at:Date){
  if(!(await b2bAlphaActive(tx,w.id)))return [];
  await lockNpcLiquidationCompany(tx,w.id,companyId);await lockOwnCash(tx,companyId);
  await reallocateB2B(tx,w,companyId,at);
  return b2bLocalDispatch(tx,w,companyId,at);
}
export async function retryB2BDispatch(pool:pg.Pool,worldId:string,companyId:string,at:Date){
  return withTx(pool,async tx=>{
    const w=await loadWorldV3522(tx,worldId);
    if(!(await b2bAlphaActive(tx,worldId)))throw new DomainError('ACTION_BLOCKED','Spedizione locale alpha non attiva');
    return {dispatched:(await refreshB2BDispatch(tx,w,companyId,at)).length};
  });
}
export async function b2bPipelineView(q: Queryable, worldId: string, companyId: string, now: Date) {
  const w = await loadWorldV3522(q, worldId);
  const season = seasonPosition(w.clock, w.epoch, now).season;
  const campaigns = await many<{ id: string; district_id: string; leads: number; clients: number; spend_eur: string; conversion: string; authorized_at: Date; season_no: number }>(q,
    `SELECT id, district_id, leads, clients, spend_eur::text, conversion::text, authorized_at, season_no FROM com_lead_campaigns WHERE company_id = $1 ORDER BY authorized_at DESC`, [companyId]);
  const draws = await many<{ outcome: string; n: string }>(q, `SELECT outcome, count(*)::text AS n FROM com_b2b_order_draws WHERE company_id = $1 GROUP BY outcome ORDER BY outcome`, [companyId]);
  return { season, crm: await crmCapacity(q, w, companyId, season), experimentalOrders: await b2bAlphaActive(q, worldId),
    campaigns: campaigns.map((c) => ({ id: c.id, district: c.district_id, leads: c.leads, clients: c.clients, spendEur: c.spend_eur, conversion: Number(c.conversion), authorizedAt: c.authorized_at.toISOString(), season: c.season_no })),
    orderDraws: Object.fromEntries(draws.map((d) => [d.outcome, Number(d.n)])) };
}

/** Arrivo della consegna (evento, idempotente): conferma e XP di consegna solo ora; la soddisfazione resta non calcolata
 *  finché non sono definiti i cinque fattori di `commercial.satisfaction_weights` (decisione nuova, isolata). */
export async function b2bArrival(tx: Tx, orderId: string, at: Date): Promise<boolean> {
  const r = await confirmB2BDelivery(tx, orderId, at);
  if (r.confirmed) { await tx.query(`UPDATE com_b2b_orders SET blocked_reason = 'Consegnato' WHERE id = $1`, [orderId]); const o = await one<{ world_id: string }>(tx, 'SELECT world_id FROM com_b2b_orders WHERE id = $1', [orderId]); await evaluateOrder(tx, await loadWorldV3522(tx, o.world_id), orderId, at); await tx.query(`UPDATE com_gdo_deliveries SET status = 'delivered' WHERE order_id = $1`, [orderId]); }
  return r.confirmed;
}
