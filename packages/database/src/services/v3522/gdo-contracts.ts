import { commercialV11C, hasNationalAgent } from './commercial-policy';
import { createHash } from 'node:crypto';
import { DomainError } from '@olive/shared';
import { D, toMoneyString } from '@olive/simulation';
import { crefFor, eventSpec, packFormat, packagingQuote, ratingOrder, seasonPosition } from '@olive/simulation/v3522';
import type pg from 'pg';
import { many, maybeOne, one, withTx, type Queryable, type Tx } from '../../db';
import { lockOwnCash } from '../context';
import { postEntry } from '../ledger';
import { scheduleEvent } from '../scheduler';
import { writeOutbox } from '../outbox';
import { loadWorldV3522, type WorldV3522 } from './context';
import { alphaMarketParams, b10Flags } from './alpha-npc';
import { consumeDemand, ensureDistrictPool, seasonRow } from './customers';
import { cancelOrderNoFault, companyReputation, evaluateOrder, PENALTY_ACCOUNT, retentionStep } from './satisfaction';
import { reallocateB2B } from './commercial-s02';
import { b2bLocalDispatch } from './b2b-pipeline';

/**
 * M12-B07-B — N9 approvata (alternativa A, sperimentale, solo sandbox con `gdoContracts = 1`). Contratti GDO e private label locali.
 *  Acquisizione: campagna lead GDO/PL (`commercial.lead_gdo_eur` per contatto, conversione `lead_gdo_conversion`, estrazione
 *   deterministica per contatto); il lead convertito apre una GARA per il fabbisogno annuo della categoria (olio o mensa),
 *   aperta 48 h (validità dell'offerta N10) a tutte le aziende con sede attiva nel distretto del cliente (nessuna vendita fuori
 *   distretto).
 *  Offerta: referenza ammessa al canale, prezzo fisso, volume in PALLET COMPLETI definito prima dell'aggiudicazione:
 *   confezioni per consegna = floor(fabbisogno annuo / consegne / netto / unità per pallet) × unità per pallet (mai per eccesso,
 *   nessun conguaglio); 4 consegne per annata a 42 h.
 *  Ammissibilità (anche con un solo offerente): prezzo ≤ GDO_ref (GDO) o ≤ 0,99 × GDO_ref (private label, tetto PL); qualità:
 *   scorta della referenza disponibile e classe conforme; capacità: linee di confezionamento attive × 42 h ≥ consegna;
 *   solidità: rating diverso dalla classe peggiore; reputazione ≥ minima della fascia (`gdo_client_tiers`).
 *  Punteggio con i pesi esistenti `gdo_private_score_weights` (prezzo 0,40, qualità 0,25, reputazione 0,20, capacità 0,10,
 *   solidità 0,05): prezzo = 100 × prezzo minimo ammesso / prezzo; qualità = 100 × Q / Q massima ammessa; reputazione;
 *   capacità 100 se ammessa; solidità = punteggio di rating. Nessun contratto se nessuna offerta è ammissibile.
 *  Contratto: durata dalla fascia (GDO: minimo di `gdo_client_tiers.duration_annate`; PL: `private_contract_duration_annate`
 *   per taglia), prezzo fisso, commissione del canale, incasso a 60 giorni simulati dalla partenza.
 *  Consegna k: periodo [inizio + (k−1)·42 h, +42 h]; partenza entro la fine del periodo; ritardo > 6 h 2%, > 24 h 5%;
 *   nessuna partenza entro la fine del periodo successivo → fallimento 10% e consegna annullata; 2 fallimenti → risoluzione.
 *  Recesso volontario: 10% del valore residuo. Rinnovo a scadenza con la retention dalla soddisfazione media del contratto.
 */
const H = 3_600_000;
const GDO_TYPES: Record<string, 'GDO' | 'private_label'> = { GDO: 'GDO', 'Private label': 'private_label' };
const SIZES = ['small', 'medium', 'large'];
const uDraw = (...p: string[]) => parseInt(createHash('sha256').update(p.join(':')).digest('hex').slice(0, 13), 16) / 2 ** 52;

export async function gdoParams(q: Queryable, worldId: string) {
  try { const p = await alphaMarketParams(q, worldId); if (Number(p.gdoContracts ?? 0) !== 1) return null; return { deliveries: Number(p.gdoDeliveries ?? 4), intervalH: Number(p.gdoDeliveryIntervalH ?? 42), tenderH: 48 }; } catch { return null; }
}
const blocked = (reason: string, message: string) => new DomainError('ACTION_BLOCKED', message, { reason });
/** M12-B10: riferimento di prezzo specifico del canale — GDO: GDO_ref; private label: prezzo PL del registro (= tetto 0,99 × GDO_ref). */
export function channelReference(w: WorldV3522, channel: string, referenceKey: string): number | null {
  const cr = crefFor(w.reg, referenceKey, { consumerAllFamilies: true });
  if ('blocked' in cr) return null;
  return channel === 'private_label' ? (cr.privateLabel?.priceEur ?? null) : cr.gdo.referenceEur;
}
function tierOf(w: WorldV3522, size: string) { const t = w.reg.param<Array<{ type: string; duration_annate: [number, number]; min_reputation: number }>>('commercial.gdo_client_tiers'); return t[Math.max(0, SIZES.indexOf(size))]!; }
function durationOf(w: WorldV3522, channel: string, size: string) {
  if (channel === 'private_label') { const d = w.reg.param<number[]>('commercial.private_contract_duration_annate'); return d[Math.min(d.length - 1, Math.max(0, SIZES.indexOf(size)))]!; }
  return tierOf(w, size).duration_annate[0];
}

/** Campagna lead GDO/PL: contatti = floor(budget / lead_gdo_eur) fra i clienti del distretto senza gara o contratto aperti. */
export async function gdoLeadCampaign(pool: pg.Pool, i: { worldId: string; companyId: string; district: string; customerType: 'GDO' | 'Private label'; category: 'oil' | 'table'; budgetEur: number; idempotencyKey: string; now: Date; commit: boolean }) {
  return withTx(pool, async (tx) => {
    const w = await loadWorldV3522(tx, i.worldId); const gp = await gdoParams(tx, i.worldId);
    if (commercialV11C(w)) throw blocked('CAMPAIGN_DISABLED','Campagne GDO disattivate: usa agenti nazionali e fiere');
    if (!gp) throw blocked('GDO_DISABLED', 'Contratti GDO e private label non attivi in questo mondo (N9 sperimentale, solo sandbox)');
    const site = await maybeOne(tx, `SELECT 1 FROM ind_sites WHERE company_id = $1 AND district_id = $2 AND status = 'active'`, [i.companyId, i.district]);
    if (!site) throw blocked('NO_SITE', 'Serve una sede attiva nel distretto del cliente (nessuna vendita fuori distretto)');
    await ensureDistrictPool(tx, w, i.district, i.now);
    const unit = w.reg.param<number>('commercial.lead_gdo_eur'); const conv = w.reg.param<number>('commercial.lead_gdo_conversion');
    const cands = await many<{ id: string; size_class: string }>(tx, `SELECT c.id, c.size_class FROM com_customers c WHERE c.world_id = $1 AND c.district_id = $2 AND c.customer_type = $3 AND c.origin = 'world_seed'
       AND NOT EXISTS (SELECT 1 FROM com_gdo_tenders t WHERE t.customer_id = c.id AND t.status = 'open') AND NOT EXISTS (SELECT 1 FROM com_gdo_contracts k WHERE k.customer_id = c.id AND k.status = 'active') ORDER BY c.id`, [w.id, i.district, i.customerType]);
    const contacts = Math.min(cands.length, Math.floor(i.budgetEur / unit)); const spend = D(contacts).times(unit);
    const plan = { contacts, spendEur: toMoneyString(spend), conversion: conv, expectedTenders: Math.round((1 - (1 - conv) ** contacts) * 1000) / 1000, candidates: cands.length,
      blocked: contacts === 0 ? (cands.length === 0 ? 'Nessun cliente disponibile (tutti in gara o sotto contratto)' : `Budget minimo ${unit} € per contatto`) : null };
    if (!i.commit) return { plan };
    if (plan.blocked) throw blocked('NO_CONTACTS', plan.blocked);
    const prev = await maybeOne<{ id: string }>(tx, 'SELECT id FROM com_gdo_lead_campaigns WHERE company_id = $1 AND idempotency_key = $2', [i.companyId, i.idempotencyKey]);
    if (prev) return { replay: true, campaignId: prev.id, plan };
    const avail = await lockOwnCash(tx, i.companyId);
    if (avail.lt(spend)) throw new DomainError('INSUFFICIENT_FUNDS', 'Liquidità propria insufficiente', { required: plan.spendEur });
    const seed = (await one<{ seed: string }>(tx, 'SELECT seed FROM worlds WHERE id = $1', [w.id])).seed;
    const camp = await one<{ id: string }>(tx, `INSERT INTO com_gdo_lead_campaigns(world_id, company_id, district_id, customer_type, category, contacts, spend_eur, idempotency_key, at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
      [w.id, i.companyId, i.district, i.customerType, i.category, contacts, plan.spendEur, i.idempotencyKey, i.now]);
    await postEntry(tx, { companyId: i.companyId, eventId: `gdo-lead:${camp.id}`, postingKey: 'marketing', effectiveAt: i.now, description: `Campagna lead ${i.customerType} (${contacts} contatti)`, lines: [{ accountCode: '5400', debit: plan.spendEur }, { accountCode: '1000', credit: plan.spendEur }] });
    const tenders: string[] = [];
    for (const c of cands.slice(0, contacts)) {
      if (uDraw(seed, 'gdo-lead', i.companyId, i.idempotencyKey, c.id) >= conv) continue;
      tenders.push(await openTender(tx, w, gp, { customerId: c.id, size: c.size_class, district: i.district, channel: GDO_TYPES[i.customerType]!, category: i.category, origin: 'campaign', companyId: i.companyId, at: i.now }));
    }
    await tx.query('UPDATE com_gdo_lead_campaigns SET tenders = $2 WHERE id = $1', [camp.id, tenders.length]);
    return { replay: false, campaignId: camp.id, plan, tenders };
  });
}

export async function openTender(tx: Tx, w: WorldV3522, gp: { tenderH: number }, t: { customerId: string; size: string; district: string; channel: 'GDO' | 'private_label'; category: 'oil' | 'table'; origin: 'campaign' | 'agent' | 'fair' | 'test_fixture'; companyId: string | null; at: Date }) {
  const season = seasonPosition(w.clock, w.epoch, t.at).season;
  const row = await seasonRow(tx, t.customerId, season);
  const need = Number(t.category === 'oil' ? row.oil : row.tab);
  const tier = tierOf(w, t.size);
  const r = await one<{ id: string }>(tx, `INSERT INTO com_gdo_tenders(world_id, district_id, customer_id, channel, category, annual_need, tier, min_reputation, duration_annate, opens_at, closes_at, season_no, origin, opened_by)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING id`, [w.id, t.district, t.customerId, t.channel, t.category, need.toFixed(3), tier.type, tier.min_reputation, durationOf(w, t.channel, t.size), t.at, new Date(t.at.getTime() + gp.tenderH * H), season, t.origin, t.companyId]);
  await scheduleEvent(tx, { worldId: w.id, type: 'GDO_TENDER_CLOSE', ...eventSpec('GDO_TENDER_CLOSE'), executeAt: new Date(t.at.getTime() + gp.tenderH * H), payload: { tenderId: r.id }, idempotencyKey: `gdo-tender-close:${r.id}` });
  return r.id;
}

/**
 * M12-B10 — capacità commerciale effettiva per una consegna (periodo di `intervalH` ore), ratificata dal progettista.
 * Ogni risorsa è contata una sola volta:
 * - scorta libera della referenza (quantità non riservata: la merce già riservata a ordini o consegne è esclusa una volta);
 * - confezionamento possibile nel periodo = min(linee attive della famiglia × ore, sfuso compatibile libero nelle sedi del
 *   distretto): i macchinari senza sfuso non contano (nessuna equiparazione macchine = capacità);
 * - impegni: consegne contrattuali programmate nel periodo senza ordine aperto (la consegna aperta è già un ordine) e quota non
 *   ancora riservata degli ordini B2B accettati non partiti, della stessa famiglia nel distretto.
 * Gli impegni della stessa referenza consumano prima la scorta, gli altri il confezionamento. Nessun credito per forniture future:
 * un confezionatore o distributore senza linee può offrire con la sola scorta acquistata (anche P2P).
 */
async function commercialCapacity(q: Queryable, w: WorldV3522, gp: { intervalH: number }, c: { companyId: string; district: string; referenceKey: string; family: string; netto: number; rateLh: number }) {
  // scorta della referenza nelle sedi del distretto (la partenza locale richiede merce nel distretto del cliente)
  const free = await one<{ l: string }>(q, `SELECT coalesce(sum(l.quantity - l.reserved_quantity),0)::text AS l FROM inventory_lots l JOIN storage_locations st ON st.id = l.location_id JOIN ind_sites s ON s.id = st.site_ref
    WHERE l.company_id = $1 AND s.district_id = $3 AND l.attributes->>'reference' = $2 AND l.status = 'available' AND l.quantity > l.reserved_quantity`, [c.companyId, c.referenceKey, c.district]);
  const product = c.family === 'IM' ? 'OIL' : 'TABLE_OLIVES'; const tank = c.family === 'IM' ? 'inox_tank' : 'mensa_silo';
  const bulk = await one<{ l: string }>(q, `SELECT coalesce(sum(l.quantity - l.reserved_quantity),0)::text AS l FROM inventory_lots l JOIN storage_locations st ON st.id = l.location_id
      JOIN ind_assets a ON a.id = st.asset_ref JOIN ind_sites s ON s.id = a.site_id
     WHERE l.company_id = $1 AND s.district_id = $2 AND st.type = $3 AND l.product_code = $4 AND l.status = 'available' AND l.quantity > l.reserved_quantity
       AND (l.attributes->>'pack') IS NULL AND (l.attributes->>'wip') IS NULL`, [c.companyId, c.district, tank, product]);
  const packCap = c.rateLh * gp.intervalH; const packable = Math.min(packCap, Number(bulk.l));
  const sameFam = (ref: string) => (ref.split('|')[3] === 'IM' ? 'IM' : 'CF') === c.family;
  const nettoOf = (ref: string) => packFormat(w.reg, ref.split('|')[4] ?? '')?.netto ?? 0;
  // consegne contrattuali senza ordine aperto (una per contratto attivo: la prossima programmata)
  const sched = await many<{ reference_key: string; units: number }>(q, `SELECT k.reference_key, k.units_per_delivery AS units FROM com_gdo_contracts k JOIN com_customers cu ON cu.id = k.customer_id
     WHERE k.company_id = $1 AND k.status = 'active' AND cu.district_id = $2 AND EXISTS (SELECT 1 FROM com_gdo_deliveries d WHERE d.contract_id = k.id AND d.status = 'scheduled')
       AND NOT EXISTS (SELECT 1 FROM com_gdo_deliveries d WHERE d.contract_id = k.id AND d.status = 'open')`, [c.companyId, c.district]);
  // ordini accettati non partiti: solo la quota non ancora riservata (la quota riservata è già fuori dalla scorta libera)
  const acc = await many<{ reference_key: string; units: number; reserved: string }>(q, `SELECT l.reference_key,l.units,coalesce((SELECT sum(r.quantity) FROM inventory_reservations r WHERE r.company_id=o.company_id AND r.source_type='b2b_order' AND r.state='active' AND split_part(r.source_id,'#',1)=o.id::text AND coalesce(nullif(split_part(r.source_id,'#',3),''),'0')=l.line_no::text),0)::text AS reserved
       FROM com_b2b_orders o JOIN com_b2b_order_lines_v l ON l.order_id=o.id JOIN com_customers cu ON cu.id = o.customer_id WHERE o.company_id = $1 AND cu.district_id = $2 AND o.status IN ('accepted','covered')`, [c.companyId, c.district]);
  let sameL = 0; let otherL = 0;
  for (const x of sched) if (sameFam(x.reference_key)) { const l = x.units * nettoOf(x.reference_key); if (x.reference_key === c.referenceKey) sameL += l; else otherL += l; }
  for (const x of acc) if (sameFam(x.reference_key)) { const l = Math.max(0, x.units * nettoOf(x.reference_key) - Number(x.reserved)); if (x.reference_key === c.referenceKey) sameL += l; else otherL += l; }
  const freeL = Number(free.l);
  const fromStock = Math.max(0, freeL - sameL); const spill = Math.max(0, sameL - freeL);
  const packLeft = Math.max(0, packable - spill - otherL);
  return { freeStockL: freeL, packagingL: packCap, bulkFreeL: Number(bulk.l), packableL: packable, contractsScheduledL: sched.reduce((a, x) => a + (sameFam(x.reference_key) ? x.units * nettoOf(x.reference_key) : 0), 0),
    acceptedUncoveredL: acc.reduce((a, x) => a + (sameFam(x.reference_key) ? Math.max(0, x.units * nettoOf(x.reference_key) - Number(x.reserved)) : 0), 0), commitmentsL: sameL + otherL, availableL: fromStock + packLeft,
    basis: 'scorta libera della referenza + min(linee × ore, sfuso libero) − impegni (consegne programmate senza ordine aperto, quota non riservata degli ordini accettati); risorse contate una volta' };
}

/**
 * E1 (M12-B09): rischio economico dell'offerta mostrato prima della conferma. Nessun prezzo minimo: solo informazione.
 * Margine rispetto a C_ref e, se determinabile, al costo storico della scorta; costi ancora da sostenere (unità non in scorta,
 * stimate a C_ref); commissioni del canale; margine complessivo del contratto; scenari alternativi e mai sommati fra loro:
 * ritardo (scaglione massimo sul valore di una consegna), una consegna fallita (ricavo e costo di quella consegna non
 * realizzati + penale), risoluzione (prime due fallite: nessuna consegna, due penali), recesso dopo la prima consegna (penale
 * di recesso sul residuo). Speciale sotto `b2b_special_margin_floor`, sottocosto sotto zero.
 */
async function bidRisk(q: Queryable, w: WorldV3522, gp: { deliveries: number }, tender: { channel: string; duration_annate: number }, companyId: string, referenceKey: string, price: number, units: number, cref: number | null, netto: number) {
  const k = w.reg.param<Record<string, number>>('packaging.commission')[tender.channel === 'GDO' ? 'GDO' : 'private_label'] ?? 0;
  const special = w.reg.param<number>('packaging.b2b_special_margin_floor');
  const late = Math.max(...w.reg.param<Array<{ fraction: number }>>('commercial.b2b_penalty').map((x) => x.fraction));
  const fail = w.reg.param<number>('commercial.b2b_failure_penalty');
  let wd: number | null = null; try { wd = w.reg.param<number>('commercial.gdo_withdrawal_penalty'); } catch { wd = null; }
  const st = await one<{ v: string | null; qn: string | null }>(q, `SELECT sum(book_value * (quantity - reserved_quantity) / NULLIF(quantity,0))::text AS v, sum(quantity - reserved_quantity)::text AS qn
     FROM inventory_lots WHERE company_id = $1 AND attributes->>'reference' = $2 AND status = 'available' AND quantity > reserved_quantity`, [companyId, referenceKey]);
  const stockUnits = st.qn ? Math.floor(Number(st.qn) / netto + 1e-9) : 0;
  const ownUnitCost = stockUnits > 0 && st.v ? Number(st.v) / (Number(st.qn) / netto) : null;
  const deliveries = gp.deliveries * tender.duration_annate; const totalUnits = units * deliveries;
  const net = price * (1 - k); const vd = price * units;
  const unitCost = (n: number) => { const fromStock = Math.min(n, stockUnits); return fromStock * (ownUnitCost ?? cref ?? 0) + (n - fromStock) * (cref ?? 0); };
  const toIncurUnits = Math.max(0, totalUnits - stockUnits);
  const totalCost = unitCost(totalUnits); const commissions = price * totalUnits * k;
  const totalMargin = price * totalUnits - commissions - totalCost;
  const perDeliveryMargin = deliveries > 0 ? totalMargin / deliveries : 0;
  const marginRef = cref === null ? null : net - cref; const marginRefPct = marginRef === null ? null : marginRef / price;
  const marginOwn = ownUnitCost === null ? null : net - ownUnitCost;
  const r2 = (x: number) => Math.round(x * 100) / 100;
  const scenarios = {
    perfect: r2(totalMargin),
    lateOver24h: r2(totalMargin - late * vd),
    oneFailed: r2(totalMargin - perDeliveryMargin - fail * vd),
    terminated: r2(-2 * fail * vd),
    withdrawAfterFirst: wd === null ? null : r2(perDeliveryMargin - wd * vd * (deliveries - 1)),
  };
  const subcost = marginRefPct !== null && marginRefPct < 0; const isSpecial = marginRefPct !== null && marginRefPct < special;
  return { commissionRate: k, crefUnitEur: cref, ownUnitCostEur: ownUnitCost === null ? null : Math.round(ownUnitCost * 10000) / 10000, stockUnits,
    unitNetEur: Math.round(net * 10000) / 10000, marginRefUnitEur: marginRef === null ? null : Math.round(marginRef * 10000) / 10000, marginRefPct, marginOwnUnitEur: marginOwn === null ? null : Math.round(marginOwn * 10000) / 10000,
    deliveries, totalUnits, unitsToProduce: toIncurUnits, costsToIncurEur: r2(toIncurUnits * (cref ?? 0)), commissionsEur: r2(commissions), contractMarginEur: r2(totalMargin), deliveryValueEur: r2(vd), scenarios,
    flag: subcost ? 'sottocosto' : isSpecial ? 'offerta_speciale' : 'ordinaria', requiresConfirmation: subcost || isSpecial,
    warning: subcost ? `Offerta sottocosto: margine ${(marginRefPct! * 100).toFixed(1)}% rispetto a C_ref. Perdita prevista anche con esecuzione perfetta. Conferma esplicita richiesta.`
      : isSpecial ? `Offerta speciale: margine ${(marginRefPct! * 100).toFixed(1)}% sotto il ${(special * 100).toFixed(0)}% (Master §10: nessun compratore né margine garantiti). Conferma esplicita richiesta.` : null,
    notes: ['Scenari alternativi, mai sommati fra loro; la merce non consegnata resta in magazzino (costo non sostenuto).', ownUnitCost === null ? 'Costo aziendale non determinabile: nessuna scorta libera della referenza; si usa C_ref.' : 'Costo aziendale = valore contabile medio della scorta libera; le unità oltre la scorta sono stimate a C_ref.',
      'Stime: C_ref è un costo di riferimento, non un costo garantito.'] };
}

/** Valutazione di un'offerta (preventivo e verifica alla chiusura, stessi criteri). */
async function assessBid(q: Queryable, w: WorldV3522, gp: { deliveries: number; intervalH: number }, tender: { channel: string; category: string; annual_need: string; min_reputation: number; district_id: string; duration_annate: number }, companyId: string, referenceKey: string, price: number) {
  const reasons: string[] = []; const parts = referenceKey.split('|'); const line = parts[3]!; const f = packFormat(w.reg, parts[4] ?? '');
  if (!f) throw new DomainError('VALIDATION_ERROR', 'Formato della referenza sconosciuto');
  if ((line === 'IM') !== (tender.category === 'oil')) reasons.push('Referenza non della categoria richiesta');
  const allowed = w.reg.param<Record<string, string[]>>('packaging.allowed_channels_by_reference')[referenceKey] ?? [];
  if (!allowed.includes(tender.channel)) reasons.push(`Referenza non ammessa al canale ${tender.channel}`);
  const cr = crefFor(w.reg, referenceKey, { consumerAllFamilies: true });
  const gdoRef = 'blocked' in cr ? null : cr.gdo.referenceEur;
  const cap = tender.channel === 'private_label' ? w.reg.param<number>('packaging.b2b_price_cap_gdo') : 1;
  if (gdoRef === null) reasons.push('Prezzo GDO di riferimento assente'); else if (price > gdoRef * cap + 1e-9) reasons.push(`Prezzo oltre il limite ${(gdoRef * cap).toFixed(2)} € (${tender.channel === 'private_label' ? 'tetto PL 0,99 × GDO_ref' : 'GDO_ref'})`);
  const perPallet = f.unita_pallet || 0;
  const units = perPallet > 0 ? Math.floor(Number(tender.annual_need) / gp.deliveries / f.netto / perPallet + 1e-9) * perPallet : 0;
  if (units <= 0) reasons.push('Fabbisogno inferiore a un pallet completo per consegna con questo formato');
  const st = await one<{ q: string | null; n: string; cls_ok: boolean }>(q, `SELECT (sum(l.quality_score * (l.quantity - l.reserved_quantity)) / NULLIF(sum(l.quantity - l.reserved_quantity),0))::text AS q, count(*)::text AS n,
       bool_and(coalesce(l.attributes->>'cls', l.category_code) NOT IN ('lampante','vergine')) AS cls_ok
     FROM inventory_lots l WHERE l.company_id = $1 AND l.attributes->>'reference' = $2 AND l.status = 'available' AND l.quantity > l.reserved_quantity`, [companyId, referenceKey]);
  const quality = st.q === null ? null : Number(st.q);
  if (quality === null) reasons.push('Nessuna scorta della referenza per la verifica qualitativa'); else if (!st.cls_ok) reasons.push('Classe non conforme alla referenza');
  const family = line === 'IM' ? 'IM' : 'CF';
  let rate = 0;
  for (const m of await many<{ level: number; condition: string }>(q, `SELECT a.level, a.condition::text FROM ind_assets a JOIN ind_sites s ON s.id = a.site_id WHERE s.company_id = $1 AND s.district_id = $2 AND a.family = $3 AND a.status = 'active'`, [companyId, tender.district_id, family])) {
    const pq = packagingQuote(w.reg, w.clock, { formatId: f.id, netQty: 1000, family, level: m.level, condition: Number(m.condition) }); if ('ratePerRealH' in pq) rate += Number(pq.ratePerRealH);
  }
  // M12-B09 (collaudo anti-abuso E1): la capacità approvata in N9 vale per l'insieme degli impegni, non per una gara isolata:
  // si sottraggono le consegne per periodo dei contratti attivi della stessa famiglia di linee nel distretto.
  let committed = 0;
  for (const k of await many<{ reference_key: string; units_per_delivery: number }>(q, `SELECT reference_key, units_per_delivery FROM com_gdo_contracts c JOIN com_customers cu ON cu.id = c.customer_id
      WHERE c.company_id = $1 AND c.status = 'active' AND cu.district_id = $2`, [companyId, tender.district_id])) {
    const kp = k.reference_key.split('|'); if ((kp[3] === 'IM' ? 'IM' : 'CF') !== family) continue;
    committed += k.units_per_delivery * (packFormat(w.reg, kp[4] ?? '')?.netto ?? 0);
  }
  const flags = await b10Flags(q, w.id);
  let capacity: Record<string, number | string> | null = null; let capOk: boolean;
  if (flags.commercialCapacity) {
    // M12-B10 (ratificata): capacità commerciale effettiva per periodo di consegna, ogni risorsa contata una sola volta.
    capacity = await commercialCapacity(q, w, gp, { companyId, district: tender.district_id, referenceKey, family, netto: f.netto, rateLh: rate });
    capOk = Number(capacity.availableL) >= units * f.netto - 1e-6;
    if (!capOk) reasons.push(`Capacità commerciale insufficiente: ${Math.floor(Number(capacity.availableL) / f.netto)} confezioni disponibili per consegna (scorta libera della referenza ${Math.floor(Number(capacity.freeStockL) / f.netto)}, confezionabili da sfuso libero ${Math.floor(Number(capacity.packableL) / f.netto)}, impegni ${Math.round(Number(capacity.commitmentsL))} L/kg) contro ${units}`);
  } else {
    capOk = rate * gp.intervalH - committed >= units * f.netto - 1e-6;
    if (!capOk) reasons.push(`Capacità di confezionamento nel distretto insufficiente: ${Math.max(0, Math.floor((rate * gp.intervalH - committed) / f.netto))} confezioni libere in ${gp.intervalH} h (già impegnate dai contratti attivi: ${Math.round(committed)}) contro ${units}`);
  }
  const rating = await maybeOne<{ score: string; class: string }>(q, 'SELECT score::text, class FROM fin_ratings WHERE company_id = $1 ORDER BY computed_at DESC LIMIT 1', [companyId]).catch(() => null);
  const order = ratingOrder(w.reg); const solid = rating ? Math.max(0, Math.min(100, Number(rating.score))) : 50;
  if (rating && rating.class === order[order.length - 1]) reasons.push(`Solidità insufficiente (rating ${rating.class})`);
  const rep = await companyReputation(q, w, companyId);
  if (rep < tender.min_reputation) reasons.push(`Reputazione ${rep.toFixed(1)} sotto la minima della fascia ${tender.min_reputation}`);
  const risk = await bidRisk(q, w, gp, tender, companyId, referenceKey, price, units, 'blocked' in cr ? null : cr.contentEur + cr.bomEur + cr.processEur, f.netto);
  return { risk, capacity, committedPerPeriod: Math.round(committed), eligible: reasons.length === 0, reasons, units, pallets: perPallet > 0 ? units / perPallet : 0, annualUnits: units * gp.deliveries, gdoRefEur: gdoRef, quality, reputation: rep, solidity: solid, capacityUnits42h: Math.floor(rate * gp.intervalH / f.netto) };
}

export async function gdoBid(pool: pg.Pool, i: { worldId: string; companyId: string; tenderId: string; referenceKey: string; unitPriceEur: number; now: Date; commit: boolean; confirmRisk?: boolean }) {
  return withTx(pool, async (tx) => {
    const w = await loadWorldV3522(tx, i.worldId); const gp = await gdoParams(tx, i.worldId); if (!gp) throw blocked('GDO_DISABLED', 'Contratti GDO non attivi');
    const t = await maybeOne<{ id: string; status: string; channel: string; category: string; annual_need: string; min_reputation: number; district_id: string; closes_at: Date; duration_annate: number }>(tx, `SELECT id, status, channel, category, annual_need::text, min_reputation, district_id, closes_at, duration_annate FROM com_gdo_tenders WHERE id = $1 AND world_id=$2 ${i.commit ? 'FOR UPDATE' : ''}`, [i.tenderId,i.worldId]);
    if (!t) throw new DomainError('NOT_FOUND', 'Gara inesistente');
    if (commercialV11C(w) && !(await hasNationalAgent(tx,i.companyId,i.now,t.district_id))) throw blocked('NATIONAL_AGENT_REQUIRED','Serve un agente nazionale in servizio nel paese del cliente');
    if (t.status !== 'open' || t.closes_at <= i.now) throw blocked('TENDER_CLOSED', 'Gara chiusa');
    if (!(await maybeOne(tx, `SELECT 1 FROM ind_sites WHERE company_id = $1 AND district_id = $2 AND status = 'active'`, [i.companyId, t.district_id]))) throw blocked('NO_SITE', 'Serve una sede attiva nel distretto del cliente');
    const a = await assessBid(tx, w, gp, t, i.companyId, i.referenceKey, i.unitPriceEur);
    const preview = { ...a, unitPriceEur: i.unitPriceEur.toFixed(4), deliveries: gp.deliveries, intervalH: gp.intervalH, contractValueAnnataEur: toMoneyString(D(i.unitPriceEur).times(a.annualUnits)) };
    if (!i.commit) return { preview };
    if (!a.eligible) throw blocked('BID_NOT_ELIGIBLE', a.reasons.join('; '));
    // E1 (M12-B09): prezzo libero; per offerta speciale (margine < 5%) o sottocosto (< 0) serve la conferma esplicita
    if (a.risk.requiresConfirmation && !i.confirmRisk) throw new DomainError('ACTION_BLOCKED', a.risk.warning!, { reason: 'RISK_CONFIRMATION_REQUIRED', risk: a.risk });
    await tx.query(`INSERT INTO com_gdo_bids(tender_id, company_id, reference_key, unit_price_eur, units_per_delivery, pallets_per_delivery, at, risk, risk_confirmed) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
      ON CONFLICT (tender_id, company_id) DO UPDATE SET reference_key = EXCLUDED.reference_key, unit_price_eur = EXCLUDED.unit_price_eur, units_per_delivery = EXCLUDED.units_per_delivery, pallets_per_delivery = EXCLUDED.pallets_per_delivery, at = EXCLUDED.at, risk = EXCLUDED.risk, risk_confirmed = EXCLUDED.risk_confirmed`,
      [t.id, i.companyId, i.referenceKey, i.unitPriceEur.toFixed(4), a.units, a.pallets, i.now, JSON.stringify(a.risk), a.risk.requiresConfirmation ? true : false]);
    return { preview, submitted: true };
  });
}

/** Chiusura della gara (evento): verifica di ammissibilità di TUTTE le offerte, anche se unica; aggiudicazione o gara deserta. */
export async function closeTender(tx: Tx, tenderId: string, at: Date): Promise<string | null> {
  const t = await maybeOne<{ id: string; world_id: string; status: string; channel: string; category: string; annual_need: string; min_reputation: number; district_id: string; customer_id: string; duration_annate: number }>(tx,
    'SELECT id, world_id, status, channel, category, annual_need::text, min_reputation, district_id, customer_id, duration_annate FROM com_gdo_tenders WHERE id = $1 FOR UPDATE', [tenderId]);
  if (!t || t.status !== 'open') return null;
  const w = await loadWorldV3522(tx, t.world_id); const gp = (await gdoParams(tx, t.world_id))!;
  const bids = await many<{ id: string; company_id: string; reference_key: string; unit_price_eur: string }>(tx, 'SELECT id, company_id, reference_key, unit_price_eur::text FROM com_gdo_bids WHERE tender_id = $1 ORDER BY at, id', [t.id]);
  const assessed = [];
  for (const b of bids) { const a = await assessBid(tx, w, gp, t, b.company_id, b.reference_key, Number(b.unit_price_eur)); if(commercialV11C(w)&&!(await hasNationalAgent(tx,b.company_id,at,t.district_id))){a.eligible=false;a.reasons.push('Agente nazionale non in servizio alla chiusura');} assessed.push({ b, a }); }
  const ok = assessed.filter((x) => x.a.eligible);
  const flags = await b10Flags(tx, t.world_id);
  const minP = Math.min(...ok.map((x) => Number(x.b.unit_price_eur))); const maxQ = Math.max(...ok.map((x) => x.a.quality ?? 0));
  const wts = w.reg.param<number[] | Record<string, number>>('commercial.gdo_private_score_weights');
  const wv = Array.isArray(wts) ? wts : [wts.price ?? wts.prezzo ?? 0.4, wts.quality ?? wts.qualita ?? 0.25, wts.reputation ?? 0.2, wts.capacity ?? 0.1, wts.solidity ?? 0.05];
  let best: { id: string; score: number } | null = null;
  for (const x of assessed) {
    const refP = flags.tenderPriceRef ? channelReference(w, t.channel, x.b.reference_key) : null;
    const priceComp = flags.tenderPriceRef ? (refP === null ? 0 : 100 * Math.min(1, refP / Number(x.b.unit_price_eur))) : Math.min(100, 100 * minP / Number(x.b.unit_price_eur));
    const comp = x.a.eligible ? { price: priceComp, priceRule: flags.tenderPriceRef ? 'min(1, riferimento_canale / prezzo)' : 'prezzo_minimo / prezzo', priceRefEur: refP, quality: maxQ > 0 ? Math.min(100, 100 * (x.a.quality ?? 0) / maxQ) : 0, reputation: x.a.reputation, capacity: 100, solidity: x.a.solidity } : null;
    const score = comp ? wv[0]! * comp.price + wv[1]! * comp.quality + wv[2]! * comp.reputation + wv[3]! * comp.capacity + wv[4]! * comp.solidity : null;
    await tx.query('UPDATE com_gdo_bids SET eligible = $2, reasons = $3, score = $4, components = $5 WHERE id = $1', [x.b.id, x.a.eligible, JSON.stringify(x.a.reasons), score === null ? null : score.toFixed(4), comp ? JSON.stringify(comp) : null]);
    if (score !== null && (!best || score > best.score)) best = { id: x.b.id, score };
  }
  if (!best) { await tx.query(`UPDATE com_gdo_tenders SET status = 'void', closed_at = $2 WHERE id = $1`, [t.id, at]); return null; }
  await tx.query(`UPDATE com_gdo_tenders SET status = 'awarded', closed_at = $2, awarded_bid_id = $3 WHERE id = $1`, [t.id, at, best.id]);
  const win = assessed.find((x) => x.b.id === best!.id)!;
  return startContract(tx, w, gp, { tenderId: t.id, companyId: win.b.company_id, customerId: t.customer_id, channel: t.channel, referenceKey: win.b.reference_key, price: win.b.unit_price_eur, units: win.a.units, pallets: win.a.pallets, durationAnnate: t.duration_annate, at, renewalOf: null });
}

async function startContract(tx: Tx, w: WorldV3522, gp: { deliveries: number; intervalH: number }, c: { tenderId: string; companyId: string; customerId: string; channel: string; referenceKey: string; price: string; units: number; pallets: number; durationAnnate: number; at: Date; renewalOf: string | null }) {
  const seasonH = w.reg.param<number>('clock.season_real_h');
  if(commercialV11C(w)){const pos=seasonPosition(w.clock,w.epoch,c.at);if(pos.season<2)c={...c,at:pos.endsAt};}
  const k = await one<{ id: string }>(tx, `INSERT INTO com_gdo_contracts(world_id, company_id, customer_id, tender_id, channel, reference_key, unit_price_eur, deliveries_per_annata, interval_h, units_per_delivery, pallets_per_delivery, duration_annate, starts_at, ends_at, renewal_of)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) RETURNING id`, [w.id, c.companyId, c.customerId, c.tenderId, c.channel, c.referenceKey, c.price, gp.deliveries, gp.intervalH, c.units, c.pallets, c.durationAnnate, c.at, new Date(c.at.getTime() + c.durationAnnate * seasonH * H), c.renewalOf]);
  const total = gp.deliveries * c.durationAnnate;
  for (let s = 1; s <= total; s++) {
    const from = new Date(c.at.getTime() + ((Math.ceil(s / gp.deliveries) - 1) * seasonH + ((s - 1) % gp.deliveries) * gp.intervalH) * H);
    const dl = new Date(from.getTime() + gp.intervalH * H);
    const d = await one<{ id: string }>(tx, `INSERT INTO com_gdo_deliveries(contract_id, seq, opens_at, deadline_at, fail_at, status) VALUES ($1,$2,$3,$4,$5,'scheduled') RETURNING id`, [k.id, s, from, dl, new Date(dl.getTime() + gp.intervalH * H)]);
    await scheduleEvent(tx, { worldId: w.id, type: 'GDO_DELIVERY_DUE', ...eventSpec('GDO_DELIVERY_DUE'), ...(commercialV11C(w)&&seasonPosition(w.clock,w.epoch,from).elapsedH.eq(0)?{priority:310}:{}), executeAt: from, payload: { deliveryId: d.id }, idempotencyKey: `gdo-delivery-due:${d.id}` });
  }
  await scheduleEvent(tx, { worldId: w.id, type: 'GDO_DELIVERY_CHECK', ...eventSpec('GDO_DELIVERY_CHECK'), executeAt: new Date(c.at.getTime() + c.durationAnnate * seasonH * H), payload: { contractId: k.id, kind: 'end' }, idempotencyKey: `gdo-contract-end:${k.id}` });
  await writeOutbox(tx, { worldId: w.id, companyId: c.companyId, type: 'GDO_CONTRACT_STARTED', aggregateType: 'com_gdo_contract', aggregateId: k.id, payload: { channel: c.channel, units: c.units }, actor: 'engine:3.5.22' });
  return k.id;
}

/** Apertura del periodo di consegna: ordine contrattuale accettato (scadenza = fine periodo), allocazione e tentativo di partenza. */
export async function gdoDeliveryDue(tx: Tx, deliveryId: string, at: Date) {
  const d = await maybeOne<{ id: string; contract_id: string; status: string; deadline_at: Date; fail_at: Date }>(tx, 'SELECT id, contract_id, status, deadline_at, fail_at FROM com_gdo_deliveries WHERE id = $1 FOR UPDATE', [deliveryId]);
  if (!d || d.status !== 'scheduled') return;
  const k = await one<{ world_id: string; company_id: string; customer_id: string; channel: string; reference_key: string; unit_price_eur: string; units_per_delivery: number; status: string }>(tx,
    'SELECT world_id, company_id, customer_id, channel, reference_key, unit_price_eur::text, units_per_delivery, status FROM com_gdo_contracts WHERE id = $1 FOR UPDATE', [d.contract_id]);
  if (k.status !== 'active') { await tx.query(`UPDATE com_gdo_deliveries SET status = 'cancelled' WHERE id = $1`, [d.id]); return; }
  const w = await loadWorldV3522(tx, k.world_id);
  const next = await one<{ p: number }>(tx, `SELECT coalesce(max(priority), 0) + 1 AS p FROM com_b2b_orders WHERE company_id = $1 AND status IN ('accepted','covered')`, [k.company_id]);
  const o = await one<{ id: string }>(tx, `INSERT INTO com_b2b_orders(world_id, company_id, customer_id, channel, reference_key, units, unit_price_eur, q_min, offered_at, due_at, status, priority, decided_at, decision_key, origin, ship_deadline_at, fail_at, contract_delivery_id)
    VALUES ($1,$2,$3,$4,$5,$6,$7,NULL,$8,$9,'accepted',$10,$8,$11,'crm',$12,$13,$14) RETURNING id`,
    [w.id, k.company_id, k.customer_id, k.channel, k.reference_key, k.units_per_delivery, k.unit_price_eur, at, d.deadline_at, next.p, `gdo-delivery:${d.id}`, d.deadline_at, d.fail_at, d.id]);
  const f = packFormat(w.reg, k.reference_key.split('|')[4]!)!;
  await consumeDemand(tx, w, { customerId: k.customer_id, companyId: k.company_id, product: k.reference_key.split('|')[3] === 'IM' ? 'oil' : 'table', quantity: (k.units_per_delivery * f.netto).toFixed(3), sourceType: 'b2b_order', sourceId: o.id, at, exact: false });
  await tx.query(`UPDATE com_gdo_deliveries SET status = 'open', order_id = $2 WHERE id = $1`, [d.id, o.id]);
  await reallocateB2B(tx, w, k.company_id);
  await b2bLocalDispatch(tx, w, k.company_id, at);
  // tentativi di partenza ogni 6 h fino alla scadenza di fallimento (nessuna produzione forzata: solo scorte già disponibili)
  for (let t = at.getTime() + 6 * H; t <= d.fail_at.getTime(); t += 6 * H)
    await scheduleEvent(tx, { worldId: w.id, type: 'GDO_DELIVERY_CHECK', ...eventSpec('GDO_DELIVERY_CHECK'), executeAt: new Date(t), payload: { deliveryId: d.id, kind: 'dispatch' }, idempotencyKey: `gdo-dispatch:${d.id}:${t}` });
  await scheduleEvent(tx, { worldId: w.id, type: 'B2B_SHIP_CHECK', ...eventSpec('B2B_SHIP_CHECK'), executeAt: d.fail_at, payload: { orderId: o.id }, idempotencyKey: `b2b-ship-check:${o.id}` });
}

/** Tentativo di partenza, oppure fine contratto (rinnovo con retention o scadenza). */
export async function gdoDeliveryCheck(tx: Tx, payload: { deliveryId?: string; contractId?: string; kind: string }, at: Date) {
  if (payload.kind === 'dispatch' && payload.deliveryId) {
    const d = await one<{ order_id: string | null; status: string }>(tx, 'SELECT order_id, status FROM com_gdo_deliveries WHERE id = $1', [payload.deliveryId]);
    if (d.status !== 'open' || !d.order_id) return;
    const o = await one<{ company_id: string; world_id: string; status: string }>(tx, 'SELECT company_id, world_id, status FROM com_b2b_orders WHERE id = $1', [d.order_id]);
    if (!['accepted', 'covered'].includes(o.status)) return;
    const w = await loadWorldV3522(tx, o.world_id); await reallocateB2B(tx, w, o.company_id); await b2bLocalDispatch(tx, w, o.company_id, at);
    return;
  }
  if (payload.kind === 'end' && payload.contractId) {
    const k = await maybeOne<{ id: string; world_id: string; company_id: string; customer_id: string; tender_id: string; channel: string; reference_key: string; unit_price_eur: string; units_per_delivery: number; pallets_per_delivery: number; duration_annate: number; status: string }>(tx,
      'SELECT id, world_id, company_id, customer_id, tender_id, channel, reference_key, unit_price_eur::text, units_per_delivery, pallets_per_delivery, duration_annate, status FROM com_gdo_contracts WHERE id = $1 FOR UPDATE', [payload.contractId]);
    if (!k || k.status !== 'active') return;
    const w = await loadWorldV3522(tx, k.world_id); const gp = (await gdoParams(tx, k.world_id))!;
    const s = await one<{ s: string | null; n: string }>(tx, `SELECT avg(o.satisfaction)::text AS s, count(*)::text AS n FROM com_gdo_deliveries d JOIN com_b2b_orders o ON o.id = d.order_id WHERE d.contract_id = $1 AND o.satisfaction IS NOT NULL`, [k.id]);
    const seed = (await one<{ seed: string }>(tx, 'SELECT seed FROM worlds WHERE id = $1', [w.id])).seed;
    const p = s.s === null ? 0 : retentionStep(w.reg, Number(s.s)); const u = uDraw(seed, 'gdo-renewal', k.id);
    const renew = s.s !== null && u < p;
    await tx.query(`UPDATE com_gdo_contracts SET status = $2, closed_at = $3, renewal_probability = $4, renewal_draw = $5 WHERE id = $1`, [k.id, renew ? 'renewed' : 'expired', at, p, u.toFixed(16)]);
    if (renew) await startContract(tx, w, gp, { tenderId: k.tender_id, companyId: k.company_id, customerId: k.customer_id, channel: k.channel, referenceKey: k.reference_key, price: k.unit_price_eur, units: k.units_per_delivery, pallets: k.pallets_per_delivery, durationAnnate: k.duration_annate, at, renewalOf: k.id });
  }
}

/** Dopo un fallimento di consegna contrattuale: conteggio e risoluzione al secondo. */
export async function gdoDeliveryFailed(tx: Tx, orderId: string, at: Date) {
  const d = await maybeOne<{ id: string; contract_id: string }>(tx, 'SELECT id, contract_id FROM com_gdo_deliveries WHERE order_id = $1', [orderId]); if (!d) return;
  await tx.query(`UPDATE com_gdo_deliveries SET status = 'failed' WHERE id = $1`, [d.id]);
  const k = await one<{ failures: number }>(tx, 'UPDATE com_gdo_contracts SET failures = failures + 1 WHERE id = $1 RETURNING failures', [d.contract_id]);
  if (k.failures >= 2) {
    await tx.query(`UPDATE com_gdo_contracts SET status = 'terminated', closed_at = $2, terminated_reason = 'Risoluzione del cliente: due consegne fallite' WHERE id = $1 AND status = 'active'`, [d.contract_id, at]);
    await cancelRemaining(tx, d.contract_id, at, 'Contratto risolto dal cliente (due consegne fallite): consegna non più dovuta');
  }
}
/** Annulla le consegne non ancora partite (programmate o aperte) di un contratto chiuso: nessuna penale, domanda restituita al bacino. */
async function cancelRemaining(tx: Tx, contractId: string, at: Date, reason: string) {
  for (const d of await many<{ id: string; order_id: string | null }>(tx, `SELECT id, order_id FROM com_gdo_deliveries WHERE contract_id = $1 AND status IN ('scheduled','open') FOR UPDATE`, [contractId])) {
    if (d.order_id) {
      const o = await one<{ status: string }>(tx, 'SELECT status FROM com_b2b_orders WHERE id = $1', [d.order_id]);
      if (!['accepted', 'covered'].includes(o.status)) continue; // già partita: resta dovuta e si consegna
      await cancelOrderNoFault(tx, d.order_id, at, reason);
    }
    await tx.query(`UPDATE com_gdo_deliveries SET status = 'cancelled' WHERE id = $1`, [d.id]);
  }
}
export async function gdoDeliveryDelivered(tx: Tx, orderId: string) { await tx.query(`UPDATE com_gdo_deliveries SET status = 'delivered' WHERE order_id = $1`, [orderId]); }

/** Recesso volontario: 10% del valore residuo (consegne non ancora aperte), consegne future annullate. */
export async function withdrawContract(pool: pg.Pool, i: { worldId: string; companyId: string; contractId: string; now: Date; commit: boolean }) {
  return withTx(pool, async (tx) => {
    const k = await maybeOne<{ id: string; company_id: string; status: string; unit_price_eur: string; units_per_delivery: number }>(tx, 'SELECT id, company_id, status, unit_price_eur::text, units_per_delivery FROM com_gdo_contracts WHERE id = $1 FOR UPDATE', [i.contractId]);
    if (!k || k.company_id !== i.companyId) throw new DomainError('NOT_FOUND', 'Contratto inesistente');
    if (k.status !== 'active') throw blocked('CONTRACT_CLOSED', 'Contratto non attivo');
    const w = await loadWorldV3522(tx, i.worldId);
    const n = Number((await one<{ n: string }>(tx, `SELECT count(*)::text AS n FROM com_gdo_deliveries d LEFT JOIN com_b2b_orders o ON o.id = d.order_id
      WHERE d.contract_id = $1 AND (d.status = 'scheduled' OR (d.status = 'open' AND o.status IN ('accepted','covered')))`, [k.id])).n);
    const residual = D(k.unit_price_eur).times(k.units_per_delivery).times(n); let rate: number;
    try { rate = w.reg.param<number>('commercial.gdo_withdrawal_penalty'); } // M12-B08: chiave propria (Balance 3.5.22.15)
    catch { throw blocked('PARAMETER_NOT_IN_SNAPSHOT', 'Recesso non disponibile: la penale di recesso (commercial.gdo_withdrawal_penalty) non è nello snapshot del Balance di questo mondo (precedente alla 3.5.22.15)'); }
    const pen = residual.times(rate).toDecimalPlaces(2);
    const preview = { scheduledDeliveries: n, residualValueEur: toMoneyString(residual), penaltyEur: toMoneyString(pen) };
    if (!i.commit) return { preview };
    await tx.query(`UPDATE com_gdo_contracts SET status = 'terminated', closed_at = $2, terminated_reason = 'Recesso volontario dell''azienda (10% del valore residuo)' WHERE id = $1`, [k.id, i.now]);
    await cancelRemaining(tx, k.id, i.now, 'Recesso volontario dell’azienda: consegna non più dovuta');
    if (pen.gt(0)) await postEntry(tx, { companyId: k.company_id, eventId: `gdo-withdraw:${k.id}`, postingKey: 'withdrawal_penalty', effectiveAt: i.now, description: 'Penale di recesso dal contratto GDO/PL (10% del valore residuo)', lines: [{ accountCode: PENALTY_ACCOUNT, debit: toMoneyString(pen) }, { accountCode: '1000', credit: toMoneyString(pen) }] });
    return { preview, withdrawn: true };
  });
}

export async function gdoView(q: Queryable, worldId: string, companyId: string, now: Date) {
  const gp = await gdoParams(q, worldId);
  const w = await loadWorldV3522(q,worldId);
  const reorganized=commercialV11C(w);
  const districts = (await many<{ d: string }>(q, `SELECT DISTINCT district_id AS d FROM ind_sites WHERE company_id = $1 AND status = 'active'`, [companyId])).map((r) => r.d);
  const tenders = await many<{ id: string; district_id: string; channel: string; category: string; annual_need: string; tier: string; min_reputation: number; duration_annate: number; opens_at: Date; closes_at: Date; status: string; customer_id: string }>(q,
    `SELECT id, district_id, channel, category, annual_need::text, tier, min_reputation, duration_annate, opens_at, closes_at, status, customer_id FROM com_gdo_tenders WHERE world_id = $1 AND district_id = ANY($2::text[]) ORDER BY opens_at DESC LIMIT 50`, [worldId, districts]);
  const bids = await many<{ tender_id: string; reference_key: string; unit_price_eur: string; units_per_delivery: number; eligible: boolean | null; reasons: string[] | null; score: string | null }>(q,
    'SELECT tender_id, reference_key, unit_price_eur::text, units_per_delivery, eligible, reasons, score::text FROM com_gdo_bids WHERE company_id = $1', [companyId]);
  const contracts = await many<{ id: string; channel: string; reference_key: string; unit_price_eur: string; units_per_delivery: number; pallets_per_delivery: number; duration_annate: number; starts_at: Date; ends_at: Date; status: string; failures: number; terminated_reason: string | null }>(q,
    'SELECT id, channel, reference_key, unit_price_eur::text, units_per_delivery, pallets_per_delivery, duration_annate, starts_at, ends_at, status, failures, terminated_reason FROM com_gdo_contracts WHERE company_id = $1 ORDER BY starts_at DESC', [companyId]);
  const deliveries = await many<{ contract_id: string; seq: number; opens_at: Date; deadline_at: Date; fail_at: Date; status: string; order_status: string | null; penalty_eur: string | null; satisfaction: string | null; receivable_due: Date | null; receivable_status: string | null; amount: string | null }>(q,
    `SELECT d.contract_id, d.seq, d.opens_at, d.deadline_at, d.fail_at, d.status, o.status AS order_status, o.penalty_eur::text, o.satisfaction::text, r.due_at AS receivable_due, r.status AS receivable_status, r.amount_eur::text AS amount
       FROM com_gdo_deliveries d JOIN com_gdo_contracts k ON k.id = d.contract_id LEFT JOIN com_b2b_orders o ON o.id = d.order_id LEFT JOIN com_receivables r ON r.order_id = d.order_id WHERE k.company_id = $1 ORDER BY d.contract_id, d.seq`, [companyId]);
  return { active: gp !== null, reorganized, nationalAgent:!reorganized||await hasNationalAgent(q,companyId,now), params: gp, districts, now: now.toISOString(),
    tenders: tenders.map((t) => ({ id: t.id, district: t.district_id, channel: t.channel, category: t.category, annualNeed: Number(t.annual_need), tier: t.tier, minReputation: Number(t.min_reputation), durationAnnate: t.duration_annate, opensAt: t.opens_at.toISOString(), closesAt: t.closes_at.toISOString(), status: t.status,
      myBid: bids.find((b) => b.tender_id === t.id) ?? null })),
    contracts: contracts.map((k) => ({ id: k.id, channel: k.channel, referenceKey: k.reference_key, unitPriceEur: k.unit_price_eur, unitsPerDelivery: k.units_per_delivery, palletsPerDelivery: k.pallets_per_delivery, durationAnnate: k.duration_annate, startsAt: k.starts_at.toISOString(), endsAt: k.ends_at.toISOString(), status: k.status, failures: k.failures, terminatedReason: k.terminated_reason,
      deliveries: deliveries.filter((d) => d.contract_id === k.id).map((d) => ({ seq: d.seq, opensAt: d.opens_at.toISOString(), deadlineAt: d.deadline_at.toISOString(), failAt: d.fail_at.toISOString(), status: d.status, orderStatus: d.order_status, penaltyEur: d.penalty_eur, satisfaction: d.satisfaction === null ? null : Number(d.satisfaction), receivable: d.amount === null ? null : { amountEur: d.amount, dueAt: d.receivable_due!.toISOString(), status: d.receivable_status } })) })),
    rules: ['Gara aperta 48 h a tutte le aziende con sede nel distretto; aggiudicazione al punteggio (prezzo 0,40, qualità 0,25, reputazione 0,20, capacità 0,10, solidità 0,05) fra le sole offerte ammissibili.', '4 consegne per annata ogni 42 h, pallet completi definiti prima dell’aggiudicazione, prezzo fisso.', 'Ritardo > 6 h 2%, > 24 h 5%; nessuna partenza entro il periodo successivo: fallimento 10%; due fallimenti: risoluzione; recesso: 10% del residuo.', 'Incasso a 60 giorni simulati dalla partenza; commissione GDO 1,5%, PL 3%.'] };
}
