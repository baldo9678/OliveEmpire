import { linesOf, orderValue, orderLines } from './basket';
import type { BasketLine } from './basket-rules';
import { commercialV11C } from './commercial-policy';
import { isDrumReference, drumPallets } from './industrial-b2b';
import { registerContainerReturn } from './warehouse';
import { freightQuote } from './freight';
import { inventoryOutflowCents } from './agri-ops';
import { DomainError } from '@olive/shared';
import { repayFromCollection } from './revolving';
import { D, toMoneyString, type Decimal } from '@olive/simulation';
import { ACCOUNT, aggregationGroup, channelCommissionRate, eventSpec, packFormat, paymentTermRealH } from '@olive/simulation/v3522';
import { many, maybeOne, one, type Queryable, type Tx } from '../../db';
import { lockOwnCash } from '../context';
import { postEntry } from '../ledger';
import { writeOutbox } from '../outbox';
import { scheduleEvent } from '../scheduler';
import { INVENTORY_ACCOUNT } from './agri-assets';
import { awardXp, extCostOf } from './progression';
import { loadWorldV3522, type WorldV3522 } from './context';
import { consumeReservedLot } from './reservations';

/**
 * Crediti verso clienti B2B (3.5.22.9) e aggregazione sotto-pallet (P0-16).
 * - Alla partenza di un ordine coperto: ricavo 4200 e costo del venduto; credito su 1100 con scadenza dal termine del
 *   canale (`payment_terms_sim_days`, convertito una sola volta in ore reali); incasso automatico alla scadenza con
 *   un evento dello scheduler (offline, idempotente, anche oltre il confine d'annata), mai un secondo ricavo.
 * - DEC-124 per competenza (M08-S02): ricavo e credito lordi; la commissione di canale (`packaging.commission`) è
 *   rilevata alla fatturazione insieme al ricavo (5450 / 2300). L'incasso estingue credito e obbligazione:
 *   1000 netto + 2300 commissione = 1100 lordo, senza secondo costo. Crediti anteriori (commissione non rilevata)
 *   mantengono il regime S01: 5450 all'incasso.
 * - Nessuna insolvenza, mora, factoring o anticipo su fatture (M08). La partenza resta bloccata da P0-09 per tutte le
 *   consegne che richiedono trasporto: questa funzione è il punto di registrazione che la partenza userà.
 * - Aggregazione: ordini HoReCa sotto-pallet compatibili (SKU, canale, territorio, Qmin, contratto) restano aperti per
 *   `b2b_aggregation_min_window_h` ore reali dalla prima accettazione; a fine finestra il gruppo è «pallet pronto» o
 *   resta «sotto pallet» in attesa, senza arrotondare la domanda e senza penalità di rifiuto.
 */
const money = (d: Decimal) => toMoneyString(d);
const H = 3_600_000;
/** M12-B09: agente che ha acquisito il cliente, se in servizio all'istante (attivo, in preavviso, o cessato dopo l'istante). */
async function commissionMaxActive(tx: Tx, worldId: string): Promise<boolean> {
  const r = await maybeOne<{ v: string | null }>(tx, `SELECT params->>'commissionMax' AS v FROM alpha_market_worlds WHERE world_id = $1`, [worldId]);
  return Number(r?.v ?? 0) === 1;
}
async function agentOf(tx: Tx, companyId: string, customerId: string, at: Date): Promise<{ id: string; commission: number } | null> {
  const r = await maybeOne<{ id: string; commission: string; status: string; ended_at: Date | null }>(tx, `SELECT a.id, a.commission::text, a.status, a.ended_at FROM com_crm_entries e JOIN com_agents a ON a.id = e.agent_id WHERE e.company_id = $1 AND e.customer_id = $2`, [companyId, customerId]);
  if (!r || (r.status === 'ended' && (!r.ended_at || r.ended_at.getTime() <= at.getTime()))) return null;
  return { id: r.id, commission: Number(r.commission) };
}
export const RECEIVABLE_ACCOUNT = '1100'; const REVENUE = '4200'; const COGS = '5000';
/** DEC-124: commissioni commerciali di canale, costo separato (codice legacy «Commissioni di mercato»). */
export const COMMISSION_ACCOUNT = '5450';
/** Obbligazione verso il canale per la commissione maturata (codice legacy 2300 «Servizi maturati da pagare»). */
export const COMMISSION_PAYABLE_ACCOUNT = '2300';
export const B2B_CHANNEL_TERMS: Record<string, string> = { HoReCa: 'HoReCa', grossista: 'grossista', distributore: 'distributore', GDO: 'GDO', private_label: 'private_label', diretta: 'diretta', ecommerce: 'ecommerce' };

/**
 * Fatturazione alla partenza (idempotente per ordine). Consuma le riserve dell'ordine, registra ricavo, costo del
 * venduto e credito, e programma l'incasso alla scadenza.
 */
export async function invoiceB2BOrder(tx: Tx, orderId: string, at: Date): Promise<{ receivableId: string; dueAt: Date; created: boolean }> {
  const prev = await maybeOne<{ id: string; due_at: Date }>(tx, 'SELECT id, due_at FROM com_receivables WHERE order_id = $1', [orderId]);
  if (prev) return { receivableId: prev.id, dueAt: prev.due_at, created: false };
  const o = await maybeOne<{ id: string; world_id: string; company_id: string; customer_id: string; channel: string; units: number; unit_price_eur: string; status: string; reference_key:string; basket_lines:BasketLine[]|null }>(tx,
    'SELECT id, world_id, company_id, customer_id, channel, units, unit_price_eur::text, status,reference_key,basket_lines FROM com_b2b_orders WHERE id = $1 FOR UPDATE', [orderId]);
  if (!o) throw new DomainError('NOT_FOUND', 'Ordine inesistente');
  if (o.status !== 'covered') throw new DomainError('ACTION_BLOCKED', 'Partenza solo a ordine integralmente coperto', { reason: 'NOT_COVERED' });
  const w = await loadWorldV3522(tx, o.world_id);
  const ev = `b2b-dispatch:${o.id}`;
  let cogs = D(0); let ext = D(0);
  const lines=linesOf(o);const drums=lines.every(l=>isDrumReference(w,l.referenceKey));const totalUnits=lines.reduce((a,l)=>a+l.units,0);
  const returns:Array<{id:string;district:string}>=[];
  for (const r of await many<{ lot_id: string; source_id: string; quantity: string }>(tx, `SELECT lot_id, source_id, quantity::text FROM inventory_reservations WHERE company_id = $1 AND source_type = 'b2b_order' AND state = 'active' AND split_part(source_id, '#', 1) = $2 ORDER BY lot_id`, [o.company_id, o.id]))
    {
    if(drums){
      const c=await maybeOne<{id:string;district:string}>(tx,`SELECT c.id,s.district_id AS district FROM pkg_containers c JOIN inventory_lots l ON l.location_id=c.location_id AND l.company_id=c.company_id JOIN ind_sites s ON s.id=c.site_id JOIN com_customers u ON u.id=$3 AND u.district_id=s.district_id WHERE l.id=$1 AND c.company_id=$2 AND c.status='full' AND c.format_id='PK04' AND l.quantity=150 FOR UPDATE OF c`,[r.lot_id,o.company_id,o.customer_id]);
      if(!c||!D(r.quantity).eq(150))throw new DomainError('ACTION_BLOCKED','Fusto intero locale non disponibile');
      returns.push(c);
    }
    ext = ext.plus(await extCostOf(tx, r.lot_id, r.quantity));
    cogs = cogs.plus((await consumeReservedLot(tx, { companyId: o.company_id, lotId: r.lot_id, sourceType: 'b2b_order', sourceId: r.source_id, quantity: r.quantity, eventId: ev, at })).value); }
  if(drums){
    if(returns.length!==totalUnits||new Set(returns.map(c=>c.id)).size!==totalUnits)throw new DomainError('ACTION_BLOCKED','Ordine non coperto da fusti interi distinti');
    const district=returns[0]!.district;
    const fq=freightQuote(w,{kind:'pallets',fromDistrict:district,toDistrict:district,palletEq:drumPallets(w,totalUnits),purpose:'sale'});
    if(!fq.ok)throw new DomainError('ACTION_BLOCKED','Trasporto fusti non quotabile');
    for(const c of returns)await registerContainerReturn(tx,{worldId:w.id,companyId:o.company_id,containerId:c.id,counterpartyKind:'customer',counterpartyRef:o.customer_id,counterpartyDistrict:c.district,freightPayer:'counterparty',dueAt:new Date(at.getTime()+fq.minutes*60000),sourceRef:`b2b:${o.id}:${c.id}`,at});
  }
  const revenue = orderValue(o).toDecimalPlaces(2);
  await postEntry(tx, { companyId: o.company_id, eventId: ev, postingKey: 'sale', effectiveAt: at, description: `Vendita B2B ${totalUnits} pz (${o.channel})`, lines: [{ accountCode: RECEIVABLE_ACCOUNT, debit: money(revenue) }, { accountCode: REVENUE, credit: money(revenue) }] });
  const cg = drums ? await inventoryOutflowCents(tx,o.company_id) : cogs.toDecimalPlaces(2);
  if (cg.gt(0)) await postEntry(tx, { companyId: o.company_id, eventId: ev, postingKey: 'cogs', effectiveAt: at, description: 'Costo del venduto B2B', lines: [{ accountCode: COGS, debit: money(cg) }, { accountCode: INVENTORY_ACCOUNT, credit: money(cg) }] });
  const termKey = B2B_CHANNEL_TERMS[o.channel];
  if (!termKey) throw new DomainError('VALIDATION_ERROR', `Termine d'incasso non definito per il canale ${o.channel}`);
  const dueAt = new Date(at.getTime() + Math.round(paymentTermRealH(w.reg, termKey) * H));
  // M12-B09 A5: cliente acquisito da un agente in servizio → commissione dell'agente sull'incasso; per l'HoReCa sostituisce la
  // commissione d'agente di canale (`HoReCa_agent`), così la fee non si duplica (Master §10). GDO/PL: la commissione di canale resta.
  // M12-B10 (approvata): commissione totale = max(commissione di canale, commissione dell'agente); la commissione di canale resta
  // per competenza alla fatturazione, all'incasso si aggiunge solo l'eccedenza dell'agente sul canale (nessun secondo addebito).
  const ag = await agentOf(tx, o.company_id, o.customer_id, at);
  const cmax = await commissionMaxActive(tx, w.id);
  const rate = ag && o.channel === 'HoReCa' && !cmax ? 0 : channelCommissionRate(w.reg, (drums || commercialV11C(w)) && o.channel==='grossista'?'distributore':o.channel);
  const commission = revenue.times(rate).toDecimalPlaces(2);
  const rec = await one<{ id: string }>(tx, `INSERT INTO com_receivables(world_id, company_id, order_id, customer_id, channel, amount_eur, issued_at, due_at, commission_rate, commission_eur, commission_accrued_at, agent_id, agent_commission_rate)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$7,$11,$12) RETURNING id`, [w.id, o.company_id, o.id, o.customer_id, o.channel, money(revenue), at, dueAt, rate, money(commission), ag?.id ?? null, ag?.commission ?? null]);
  // competenza: la commissione è un costo dello stesso periodo del ricavo, con obbligazione verso il canale fino all'incasso
  if (commission.gt(0)) await postEntry(tx, { companyId: o.company_id, eventId: ev, postingKey: 'commission', effectiveAt: at, description: `Commissione di canale maturata (${o.channel}, ${(rate * 100).toLocaleString('it-IT')}%)`,
    lines: [{ accountCode: COMMISSION_ACCOUNT, debit: money(commission) }, { accountCode: COMMISSION_PAYABLE_ACCOUNT, credit: money(commission) }] });
  // M10-S01 (correzione DEC-177): alla partenza si rileva il ricavo, ma l'XP matura solo alla consegna confermata
  // (`confirmB2BDelivery`); si fissano qui ricavo netto e costo esterno della merce effettivamente partita.
  await tx.query(`UPDATE com_b2b_orders SET status = 'dispatched', priority = NULL, blocked_reason = NULL, dispatched_at = $2, xp_revenue_net_eur = $3, xp_ext_cost_eur = $4, version = version + 1 WHERE id = $1`,
    [o.id, at, money(revenue.minus(commission)), ext.toFixed(4)]);
  if (dueAt.getTime() <= at.getTime()) await collectReceivable(tx, rec.id, at);
  else await scheduleEvent(tx, { worldId: w.id, type: 'RECEIVABLE_DUE', ...eventSpec('RECEIVABLE_DUE'), executeAt: dueAt, payload: { receivableId: rec.id }, idempotencyKey: `receivable:${rec.id}` });
  await writeOutbox(tx, { worldId: w.id, companyId: o.company_id, type: 'B2B_ORDER_DISPATCHED', aggregateType: 'com_b2b_order', aggregateId: o.id, payload: { revenueEur: money(revenue), commissionEur: money(commission), dueAt: dueAt.toISOString() }, actor: 'engine:3.5.22' });
  return { receivableId: rec.id, dueAt, created: true };
}

/**
 * Consegna confermata di un ordine B2B partito (idempotente): XP aziendale sul VA della merce consegnata (DEC-177
 * corretta, Master §14 «XP a consegna confermata»). Ricavo e credito restano quelli rilevati alla partenza; nessun XP
 * per ordini non partiti. Oggi la partenza resta bloccata da P0-09: questa funzione è il punto di registrazione che
 * l'evento d'arrivo della spedizione userà.
 */
export async function confirmB2BDelivery(tx: Tx, orderId: string, at: Date): Promise<{ confirmed: boolean }> {
  const o = await maybeOne<{ id: string; world_id: string; company_id: string; status: string; dispatched_at: Date | null; xp_revenue_net_eur: string | null; xp_ext_cost_eur: string | null }>(tx,
    'SELECT id, world_id, company_id, status, dispatched_at, xp_revenue_net_eur::text, xp_ext_cost_eur::text FROM com_b2b_orders WHERE id = $1 FOR UPDATE', [orderId]);
  if (!o) throw new DomainError('NOT_FOUND', 'Ordine inesistente');
  if (o.status === 'delivered') return { confirmed: false };
  if (o.status !== 'dispatched') throw new DomainError('ACTION_BLOCKED', 'Consegna confermabile solo per un ordine partito', { reason: 'NOT_DISPATCHED' });
  if (o.dispatched_at && at.getTime() < o.dispatched_at.getTime()) throw new DomainError('VALIDATION_ERROR', 'Consegna anteriore alla partenza');
  await tx.query(`UPDATE com_b2b_orders SET status = 'delivered', delivered_at = $2, version = version + 1 WHERE id = $1`, [o.id, at]);
  if (o.xp_revenue_net_eur !== null) await awardXp(tx, { worldId: o.world_id, companyId: o.company_id, eventId: `b2b-delivery:${o.id}`, source: 'b2b', revenueNetEur: D(o.xp_revenue_net_eur), extCostEur: D(o.xp_ext_cost_eur ?? 0), at });
  return { confirmed: true };
}

/**
 * Incasso alla scadenza (evento, idempotente), nessun nuovo ricavo:
 * - commissione già rilevata per competenza: 1000 netto + 2300 commissione ← 1100 lordo (nessun secondo costo);
 * - credito anteriore alla competenza (regime S01): 1000 netto + 5450 commissione ← 1100 lordo;
 * - credito anteriore a DEC-124 (commissione non fissata): aliquota dallo snapshot Balance del mondo, persistita.
 */
export async function collectReceivable(tx: Tx, receivableId: string, at: Date): Promise<boolean> {
  const r = await maybeOne<{ id: string; world_id: string; company_id: string; channel: string; amount_eur: string; status: string; commission_eur: string | null; accrued: boolean; crate: string | null }>(tx,
    'SELECT id, world_id, company_id, channel, amount_eur::text, status, commission_eur::text, commission_accrued_at IS NOT NULL AS accrued, commission_rate::text AS crate FROM com_receivables WHERE id = $1 FOR UPDATE', [receivableId]);
  if (!r || r.status !== 'open') return false;
  let commission = r.commission_eur === null ? null : D(r.commission_eur);
  if (commission === null) {
    const rate = channelCommissionRate((await loadWorldV3522(tx, r.world_id)).reg, r.channel);
    commission = D(r.amount_eur).times(rate).toDecimalPlaces(2);
    await tx.query('UPDATE com_receivables SET commission_rate = $2, commission_eur = $3 WHERE id = $1', [r.id, rate, money(commission)]);
  }
  const net = D(r.amount_eur).minus(commission);
  await lockOwnCash(tx, r.company_id);
  await postEntry(tx, { companyId: r.company_id, eventId: `receivable:${r.id}`, postingKey: 'collect', effectiveAt: at, description: `Incasso credito verso cliente alla scadenza (${r.channel})`,
    lines: [{ accountCode: ACCOUNT.CASH, debit: money(net) }, ...(commission.gt(0) ? [{ accountCode: r.accrued ? COMMISSION_PAYABLE_ACCOUNT : COMMISSION_ACCOUNT, debit: money(commission) }] : []), { accountCode: RECEIVABLE_ACCOUNT, credit: r.amount_eur }] });
  await tx.query(`UPDATE com_receivables SET status = 'collected', collected_at = $2, net_collected_eur = $3 WHERE id = $1`, [r.id, at, money(net)]);
  // M12-B09 A5: commissione dell'agente sul valore effettivamente incassato, una sola volta, se l'agente è ancora in servizio
  const ag = await maybeOne<{ agent_id: string | null; rate: string | null; done: string | null; customer_id: string }>(tx, 'SELECT agent_id, agent_commission_rate::text AS rate, agent_commission_eur::text AS done, customer_id FROM com_receivables WHERE id = $1', [r.id]);
  if (ag?.agent_id && ag.rate !== null && ag.done === null) {
    const live = await agentOf(tx, r.company_id, ag.customer_id, at);
    // M12-B10: con la regola del massimo l'agente riceve solo l'eccedenza sulla commissione di canale già rilevata
    const chRate = Number(r.crate ?? 0);
    const agRate = (await commissionMaxActive(tx, r.world_id)) ? Math.max(0, Number(ag.rate) - chRate) : Number(ag.rate);
    const fee = live && live.id === ag.agent_id ? D(r.amount_eur).times(agRate).toDecimalPlaces(2) : D(0);
    await tx.query('UPDATE com_receivables SET agent_commission_eur = $2 WHERE id = $1', [r.id, money(fee)]);
    if (fee.gt(0)) await postEntry(tx, { companyId: r.company_id, eventId: `receivable-agent:${r.id}`, postingKey: 'agent_commission', effectiveAt: at, description: `Commissione dell’agente sul valore incassato (${(Number(ag.rate) * 100).toLocaleString('it-IT')}%)`,
      lines: [{ accountCode: COMMISSION_ACCOUNT, debit: money(fee) }, { accountCode: ACCOUNT.CASH, credit: money(fee) }] });
  }
  await repayFromCollection(tx, { companyId: r.company_id, collectedEur: net, ref: `receivable:${r.id}`, at }); // MIG-DISC-31: rientro automatico del fido
  return true;
}

export async function receivablesView(q: Queryable, companyId: string) {
  const rows = await many<{ id: string; order_id: string; channel: string; amount_eur: string; commission_eur: string | null; commission_rate: string | null; net_collected_eur: string | null; issued_at: Date; due_at: Date; status: string; collected_at: Date | null }>(q,
    `SELECT id, order_id, channel, amount_eur::text, commission_eur::text, commission_rate::text, net_collected_eur::text, issued_at, due_at, status, collected_at
       FROM com_receivables WHERE company_id = $1 ORDER BY due_at, id`, [companyId]);
  const open = rows.filter((r) => r.status === 'open');
  const sum = (xs: typeof rows, f: (r: (typeof rows)[number]) => string | null) => money(xs.reduce((a, r) => a.plus(f(r) ?? 0), D(0)));
  return {
    openEur: sum(open, (r) => r.amount_eur),
    /** Commissioni fissate sui crediti aperti; crediti anteriori a DEC-124 senza commissione fissata contati a parte. */
    openCommissionEur: sum(open, (r) => r.commission_eur),
    openNetExpectedEur: money(open.filter((r) => r.commission_eur !== null).reduce((a, r) => a.plus(r.amount_eur).minus(r.commission_eur!), D(0))),
    openWithoutCommission: open.filter((r) => r.commission_eur === null).length,
    rows: rows.map((r) => ({
      id: r.id, orderId: r.order_id, channel: r.channel, amountEur: r.amount_eur, commissionRate: r.commission_rate === null ? null : Number(r.commission_rate), commissionEur: r.commission_eur,
      netExpectedEur: r.commission_eur === null ? null : money(D(r.amount_eur).minus(r.commission_eur)), netCollectedEur: r.net_collected_eur,
      issuedAt: r.issued_at.toISOString(), dueAt: r.due_at.toISOString(), status: r.status, collectedAt: r.collected_at?.toISOString() ?? null,
    })),
  };
}

/**
 * Aggregazione all'accettazione (chiamata nella stessa transazione): ordine HoReCa sotto pallet → gruppo compatibile
 * con finestra di 24 h reali dalla prima accettazione del gruppo; chiusura con evento dello scheduler.
 */
export async function joinAggregation(tx: Tx, w: WorldV3522, orderId: string, at: Date): Promise<void> {
  const o = await one<{ id: string; company_id: string; channel: string; reference_key: string; units: number; q_min: string | null; district_id: string }>(tx,
    `SELECT o.id, o.company_id, o.channel, o.reference_key, o.units, o.q_min::text, c.district_id FROM com_b2b_orders o JOIN com_customers c ON c.id = o.customer_id WHERE o.id = $1`, [orderId]);
  if (o.channel !== 'HoReCa') return;
  const ls=await orderLines(tx,o.id);const f=packFormat(w.reg,o.reference_key.split('|')[4]!);
  if(!f||!f.unita_pallet)return;
  const families=new Set(ls.map(l=>packFormat(w.reg,l.referenceKey.split('|')[4]!)?.famiglia));
  const pe=ls.reduce((s,l)=>s+l.units/(packFormat(w.reg,l.referenceKey.split('|')[4]!)?.unita_pallet??1),0);
  if(families.size>1||pe>=1-1e-9)return;
  // M12-B05-B DEC-261 (c), sandbox: pallet misto HoReCa fra referenze fisicamente compatibili (stessa famiglia di formato:
  // olio con olio, mensa con mensa, patè con patè), stessa qualità minima, canale, territorio e contratto; tracciabilità per ordine
  const mixed = ls.length>1 || Number(w.alpha?.mixedPallet ?? 0) === 1;
  const group = aggregationGroup({ referenceKey: mixed ? `misto:${f.famiglia}` : o.reference_key, channel: o.channel, districtId: o.district_id, qMin: o.q_min === null ? null : Number(o.q_min), contract: 'spot' });
  const open = await maybeOne<{ window_ends_at: Date }>(tx, `SELECT window_ends_at FROM com_b2b_orders WHERE company_id = $1 AND aggregation_group = $2 AND aggregation_status = 'open' AND status IN ('accepted','covered') ORDER BY window_ends_at LIMIT 1`, [o.company_id, group]);
  const ends = open ? open.window_ends_at : new Date(at.getTime() + w.reg.param<number>('commercial.b2b_aggregation_min_window_h') * H);
  await tx.query(`UPDATE com_b2b_orders SET sub_pallet = true, aggregation_group = $2, window_ends_at = $3, aggregation_status = 'open' WHERE id = $1`, [o.id, group, ends]);
  if (!open) await scheduleEvent(tx, { worldId: w.id, type: 'B2B_AGGREGATION_CLOSE', ...eventSpec('B2B_AGGREGATION_CLOSE'), executeAt: ends, payload: { companyId: o.company_id, group, windowEndsAt: ends.toISOString() }, idempotencyKey: `b2b-agg:${o.company_id}:${group}:${ends.toISOString()}` });
}

/** Chiusura della finestra (evento, idempotente): pallet pieno → pronto alla partenza (P0-09); residuo in attesa senza penalità. */
export async function closeAggregation(tx: Tx, companyId: string, group: string, windowEndsAt: Date): Promise<{ status: string; units: number } | null> {
  const rows = await many<{ id: string; units: number; reference_key: string; world_id: string }>(tx,
    `SELECT id, units, reference_key, world_id FROM com_b2b_orders WHERE company_id = $1 AND aggregation_group = $2 AND window_ends_at = $3 AND aggregation_status = 'open' AND status IN ('accepted','covered') ORDER BY priority FOR UPDATE`, [companyId, group, windowEndsAt]);
  if (!rows.length) return null;
  const w = await loadWorldV3522(tx, rows[0]!.world_id);
  // pallet equivalenti: Σ confezioni / confezioni per pallet di ciascun formato (gruppo a referenza unica: identico a prima)
  const ls=(await Promise.all(rows.map(r=>orderLines(tx,r.id)))).flat();
  const pe=ls.reduce((a,l)=>a+l.units/packFormat(w.reg,l.referenceKey.split('|')[4]!)!.unita_pallet,0);
  const units=ls.reduce((a,l)=>a+l.units,0);
  // M13: con `partialPallet` il gruppo incompleto parte alla chiusura (tariffa minima del pallet equivalente a carico del compratore, nessuna penale)
  const partial = Number(w.alpha?.partialPallet ?? 0) === 1;
  const status = pe >= 1 - 1e-9 ? 'pallet_ready' : partial ? 'partial_ready' : 'below_pallet';
  await tx.query(`UPDATE com_b2b_orders SET aggregation_status = $4 WHERE company_id = $1 AND aggregation_group = $2 AND window_ends_at = $3 AND aggregation_status = 'open'`, [companyId, group, windowEndsAt, status]);
  return { status, units };
}
