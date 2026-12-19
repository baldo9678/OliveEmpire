import {oilAudience} from './oil-direct';
import {commercialV11C} from './commercial-policy';
import { retailMarketingState } from './retail-marketing';
import { companyReputation } from './satisfaction';
import { DomainError } from '@olive/shared';
import { D } from '@olive/simulation';
import { ACCOUNT, campaignPreview, customerNeeds, sizeCounts, seasonPosition } from '@olive/simulation/v3522';
import type pg from 'pg';
import { many, maybeOne, one, withTx, type Queryable, type Tx } from '../../db';
import { lockOwnCash } from '../context';
import { postEntry } from '../ledger';
import { writeOutbox } from '../outbox';
import { loadWorldV3522, type WorldV3522 } from './context';
import { ensureDistrictPool, seasonRow } from './customers';
import { MARKETING_ACCOUNT } from './b2b-pipeline';

/**
 * M12-B05-B — DEC-258 (approvata, sandbox): il centro vendita vende SOLO ai privati acquisiti dall'azienda con campagne
 * Social/Search; nessuna domanda gratuita dal semplice possesso del centro.
 * - Campagna: CPC, saturazione, conversione × (floor + rep/100) normati (`campaignPreview`); la quota raggiunta resta
 *   per azienda, distretto, tipo e annata (ripetere non azzera la saturazione); spesa reale su 5400.
 * - Privati acquisiti = conversioni attese, ripartite fra le coorti del bacino in proporzione alle persone (P0-15):
 *   coorti, non nuove persone; il fabbisogno resta quello della coorte condivisa fra aziende e canali (nessuna duplicazione).
 * - Domanda dell'azienda per coorte = min(residuo della coorte, persone acquisite × fabbisogno pro capite − già venduto
 *   dall'azienda a quella coorte nell'annata).
 * - Fidelizzazione: `commercial.retention` dipende dalla soddisfazione, i cui cinque fattori non sono definiti
 *   (`commercial.satisfaction_weights` senza fattori nominati) → nessun riporto all'annata successiva (decisione nuova).
 * Attiva con `params.privateAcquisition = 1` nei mondi alpha.
 */
export function privateAcquisitionActive(w: WorldV3522): boolean { return Number(w.alpha?.privateAcquisition ?? 0) === 1; }

async function cohorts(q: Queryable, w: WorldV3522, district: string) {
  return many<{ id: string; headcount: string; oil: string | null; tab: string | null }>(q, `SELECT id, headcount::text, oil_l_annata::text AS oil, table_kg_annata::text AS tab FROM com_customers
    WHERE world_id = $1 AND district_id = $2 AND customer_type = 'Privato' AND origin = 'world_seed' ORDER BY ordinal`, [w.id, district]);
}

export async function privateCampaignPreview(q: Queryable, worldId: string, companyId: string, r: { district: string; kind: 'social' | 'search'; budgetEur: number; now: Date }) {
  const w = await loadWorldV3522(q, worldId);
  const season = seasonPosition(w.clock, w.epoch, r.now).season;
  const pool = Object.entries(w.reg.param<Record<string, number>>('commercial.pool_per_district')).find(([t]) => t === 'Privato')![1];
  const reach = Number((await maybeOne<{ r: string }>(q, 'SELECT reach::text AS r FROM com_private_reach WHERE company_id = $1 AND district_id = $2 AND kind = $3 AND season_no = $4', [companyId, r.district, r.kind, season]))?.r ?? 0);
  const p = campaignPreview(w.reg, { kind: r.kind, budgetEur: r.budgetEur, poolProspects: pool, geoFactor: 1, awareness: (await retailMarketingState(q,w,companyId,r.now)).awareness, rep: await companyReputation(q, w, companyId), reachFrom: reach });
  const acquired = await one<{ p: string }>(q, `SELECT coalesce(sum(persons),0)::text AS p FROM com_private_customers pc JOIN com_customers c ON c.id = pc.customer_id WHERE pc.company_id = $1 AND c.district_id = $2 AND pc.season_no = $3`, [companyId, r.district, season]);
  const min = w.reg.param<Record<string, { min_budget: number }>>('commercial.campaign_types')[r.kind]!.min_budget;
  const hasSite=!w.alpha||!String(w.alpha.scenario??'').startsWith('m13_v1')||!!await maybeOne(q,`SELECT 1 FROM ind_sites WHERE company_id=$1 AND district_id=$2 AND status='active' UNION ALL SELECT 1 FROM com_retail_centers WHERE company_id=$1 AND district_id=$2 AND status='active' LIMIT 1`,[companyId,r.district]);
  const online=!hasSite && !!await maybeOne(q,`SELECT 1 FROM com_retail_centers c WHERE c.company_id=$1 AND c.ecommerce_enabled AND c.status='active' AND EXISTS (SELECT 1 FROM agri_plots WHERE company_id=$1 AND district_id=$2)`,[companyId,r.district]);
  const blocked = [...(!hasSite&&!online?['Serve una sede attiva nel distretto oppure un terreno locale con e-commerce attivo']:[]), ...(r.budgetEur < min ? [`Budget minimo ${min} €`] : []), ...(p.clicks <= 0 ? [p.saturated ? 'Pubblico già raggiunto in questa annata (saturazione)' : 'Budget insufficiente per un clic'] : [])];
  const counts=sizeCounts(w.reg,'Privato',pool);
  const mean=(['small','medium','large'] as const).reduce((sum,k)=>sum+counts[k]*(customerNeeds(w.reg,'Privato',k).oilL??0),0)/Math.max(1,pool);
  const potential=Math.min(Math.max(0,pool-Number(acquired.p)),p.expectedConversions)*mean;
  const e=Number(w.alpha?.ecommerceShare??0);
  const direct=potential*(1-e);
  const outreach=await one<{local:boolean;web:boolean;ready:boolean}>(q,`SELECT
    coalesce(bool_or(c.district_id=$2),false) AS local,
    coalesce(bool_or(c.ecommerce_enabled),false) AS web,
    coalesce(bool_or(c.district_id=$2 AND EXISTS(
      SELECT 1 FROM inventory_lots l JOIN com_retail_prices p ON p.center_id=c.id AND p.reference_key=l.attributes->>'reference' AND p.active
      WHERE l.location_id=c.location_id AND l.product_code='OIL' AND l.status='available'
      AND l.quantity>l.reserved_quantity AND (l.expires_at IS NULL OR l.expires_at>$3))),false) AS ready
    FROM com_retail_centers c WHERE c.company_id=$1 AND c.status='active'`,[companyId,r.district,r.now]);
  const oilWarning= commercialV11C(w)?[
    ...(season===1?['Le vendite iniziano in annata 2. I contatti per l’olio della prima annata restano validi al lancio.']:[]),
    ...(!outreach.local?['Nessun punto vendita attivo nel distretto. La quota fisica resta inutilizzata.']:!outreach.ready?['Prima di spendere, trasferisci olio confezionato al centro e salva il prezzo.']:[]),
    ...(p.expectedConversions>0?[`Olio · costo per privato ${(p.spendEur/p.expectedConversions).toFixed(2)} €. Potenziale teorico in annata prima dei vincoli di prezzo e scorte: ${outreach.local?direct.toFixed(0):0} L in negozio, ${outreach.web?(potential*e).toFixed(0):0} L online. Nessuna vendita garantita.`]:[])
  ]:[];
  return { preview: p, reachFrom: reach, acquiredPersons: Number(acquired.p), season, blocked, active: privateAcquisitionActive(w),
    rules: [...oilWarning,'Clienti privati acquisiti come coorti del bacino condiviso: nessuna persona nuova, nessun fabbisogno duplicato fra aziende o fra vendita diretta ed e-commerce.', 'La saturazione raggiunta resta per tutta l’annata: ripetere la campagna costa al CPC marginale.', 'Nella vendita diretta di olio i riacquisti dipendono dai litri venduti e dalla reputazione. Fuori sede serve un centro con e-commerce attivo per vendere online.'] };
}

export async function authorizePrivateCampaign(pool: pg.Pool, i: { worldId: string; companyId: string; district: string; kind: 'social' | 'search'; budgetEur: number; expectedSpendEur: string; idempotencyKey: string; now: Date }) {
  return withTx(pool, async (tx) => {
    const prev = await maybeOne<{ id: string; persons: string; spend_eur: string }>(tx, 'SELECT id, persons::text, spend_eur::text FROM com_private_campaigns WHERE company_id = $1 AND idempotency_key = $2', [i.companyId, i.idempotencyKey]);
    if (prev) return { created: false, campaignId: prev.id, persons: Number(prev.persons), spendEur: prev.spend_eur };
    const w = await loadWorldV3522(tx, i.worldId);
    if (!privateAcquisitionActive(w)) throw new DomainError('ACTION_BLOCKED', 'Acquisizione di clienti privati non attiva in questo mondo (DEC-258, sandbox)', { reason: 'CAMPAIGN_BLOCKED' });
    const avail = await lockOwnCash(tx, i.companyId);
    await ensureDistrictPool(tx, w, i.district, i.now);
    const season = seasonPosition(w.clock, w.epoch, i.now).season;
    await tx.query(`INSERT INTO com_private_reach(company_id, district_id, kind, season_no, reach) VALUES ($1,$2,$3,$4,0) ON CONFLICT DO NOTHING`, [i.companyId, i.district, i.kind, season]);
    await tx.query('SELECT 1 FROM com_private_reach WHERE company_id = $1 AND district_id = $2 AND kind = $3 AND season_no = $4 FOR UPDATE', [i.companyId, i.district, i.kind, season]);
    const pv = await privateCampaignPreview(tx, i.worldId, i.companyId, i);
    if (pv.blocked.length) throw new DomainError('ACTION_BLOCKED', pv.blocked.join('; '), { reason: 'CAMPAIGN_BLOCKED' });
    const spend = D(pv.preview.spendEur).toFixed(2);
    if (spend !== D(i.expectedSpendEur).toFixed(2)) throw new DomainError('QUOTE_EXPIRED', `Preventivo cambiato: spesa ${spend} €`, { spendEur: spend });
    if (avail.lt(spend)) throw new DomainError('INSUFFICIENT_FUNDS', `Liquidità propria insufficiente: servono ${spend} €`);
    const persons = pv.preview.expectedConversions;
    const c = await one<{ id: string }>(tx, `INSERT INTO com_private_campaigns(world_id, company_id, district_id, kind, budget_eur, spend_eur, reach_from, reach_to, clicks, persons, season_no, idempotency_key, at)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING id`, [w.id, i.companyId, i.district, i.kind, i.budgetEur.toFixed(2), spend, pv.reachFrom.toFixed(8), pv.preview.reachFraction.toFixed(8), pv.preview.clicks, persons.toFixed(4), season, i.idempotencyKey, i.now]);
    await tx.query('UPDATE com_private_reach SET reach = $5 WHERE company_id = $1 AND district_id = $2 AND kind = $3 AND season_no = $4', [i.companyId, i.district, i.kind, season, pv.preview.reachFraction.toFixed(8)]);
    // ripartizione fra le coorti del bacino in proporzione alle persone, mai oltre la coorte
    const cs = await cohorts(tx, w, i.district); const tot = cs.reduce((a, x) => a + Number(x.headcount), 0);
    for (const k of cs) {
      const add = persons * Number(k.headcount) / tot;
      await tx.query(`INSERT INTO com_private_customers(company_id, customer_id, season_no, persons) VALUES ($1,$2,$3,LEAST($4::numeric, $5::numeric))
        ON CONFLICT (company_id, customer_id, season_no) DO UPDATE SET persons = LEAST(com_private_customers.persons + EXCLUDED.persons, $5::numeric)`, [i.companyId, k.id, season, add.toFixed(4), k.headcount]);
    }
    await postEntry(tx, { companyId: i.companyId, eventId: `private-campaign:${c.id}`, postingKey: 'spend', effectiveAt: i.now, description: `Campagna ${i.kind} privati ${i.district}: ${pv.preview.clicks} clic`,
      lines: [{ accountCode: MARKETING_ACCOUNT, debit: spend }, { accountCode: ACCOUNT.CASH, credit: spend }] });
    await writeOutbox(tx, { worldId: w.id, companyId: i.companyId, type: 'PRIVATE_CAMPAIGN_AUTHORIZED', aggregateType: 'com_private_campaign', aggregateId: c.id, payload: { persons, spendEur: spend }, actor: 'engine:3.5.22' });
    return { created: true, campaignId: c.id, persons, clicks: pv.preview.clicks, spendEur: spend };
  });
}

/** Residuo di domanda dei privati acquisiti dall'azienda (per coorte), limitato dal residuo condiviso della coorte. */
/**
 * M12-B07-B N8: con `ecommerceShare` (e = 0,30) il fabbisogno annuo acquisito è ripartito UNA volta in quote fisse:
 * (1 − e) vendita fisica (`retail_sale`) ed e e-commerce (`ecom_order`); ciascun canale consuma solo la propria quota e il
 * residuo comune della coorte resta il limite (bacino unico, nessuna duplicazione). Senza `channel` → comportamento B05-B.
 */
export async function acquiredPrivateLeft(tx: Tx, w: WorldV3522, companyId: string, district: string, product: 'oil' | 'table', at: Date, channel?: 'diretta' | 'ecommerce'): Promise<Array<{ customerId: string; left: string }>> {
  const e = channel ? Number((w.alpha as Record<string, unknown> | null | undefined)?.ecommerceShare ?? NaN) : NaN;
  const split = Number.isFinite(e) && e > 0 && e < 1;
  await ensureDistrictPool(tx, w, district, at);
  const season = seasonPosition(w.clock, w.epoch, at).season;
  if(product==='oil' && channel==='diretta' && commercialV11C(w)) {
    for(const k of await cohorts(tx,w,district)) await seasonRow(tx,k.id,season);
    return (await oilAudience(tx,w,companyId,district,at)).pool;
  }
  const out: Array<{ customerId: string; left: string }> = [];
  for (const k of await cohorts(tx, w, district)) {
    const acq = await maybeOne<{ p: string }>(tx, 'SELECT persons::text AS p FROM com_private_customers WHERE company_id = $1 AND customer_id = $2 AND season_no = $3', [companyId, k.id, season]);
    const launch=season===2 && product==='oil' && channel==='ecommerce' && commercialV11C(w)
      ?await maybeOne<{p:string}>(tx,'SELECT persons::text AS p FROM com_private_customers WHERE company_id=$1 AND customer_id=$2 AND season_no=1',[companyId,k.id]):null;
    const per = Number(product === 'oil' ? k.oil ?? 0 : k.tab ?? 0);
    const own = Math.min(Number(k.headcount),Number(acq?.p??0)+Number(launch?.p??0)) * per * (split ? (channel === 'ecommerce' ? e : 1 - e) : 1);
    const sold = Number((await one<{ q: string }>(tx, `SELECT coalesce(sum(quantity),0)::text AS q FROM com_demand_consumptions WHERE company_id = $1 AND customer_id = $2 AND season_no = $3 AND product = $4
      AND (NOT $5::boolean OR source_type = $6)`, [companyId, k.id, season, product, split, channel === 'ecommerce' ? 'ecom_order' : 'retail_sale'])).q);
    const r = await seasonRow(tx, k.id, season);
    const left = Math.max(0, Math.min(Number(product === 'oil' ? r.oil : r.tab), own - sold));
    out.push({ customerId: k.id, left: left.toFixed(3) });
  }
  return out;
}
