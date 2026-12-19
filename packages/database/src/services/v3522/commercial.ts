import { unitsPerCollo } from "./industrial-order-rules";
import { commercialV11C } from './commercial-policy';
import { validReadyDate } from './order-timing';
import { retailMarketingState } from './retail-marketing';
import {channelWtpFactor} from '@olive/simulation/v3522';
import { ibcReferences,isIbc,ibcPrice,drumReferences, containerLots as drumLots, drumBenchmark, isDrumReference } from './industrial-b2b';
import { districtPoolView } from './customers';
import { companyReputation } from './satisfaction';
import { DomainError } from '@olive/shared';
import { D } from '@olive/simulation';
import { seasonPosition, cultivarHarvestWindows, campaignPreview, crefFor, paymentTermRealH, districtDemandBounds, districtPoolTotals, oilSegments, packFormat, purchaseProbability, segmentEligibility, wtpChannel, wtpMedianEurL } from '@olive/simulation/v3522';
import type pg from 'pg';
import { many, maybeOne, one, withTx, type Queryable } from '../../db';
import { loadWorldV3522, type WorldV3522 } from './context';

/**
 * M07-S01 — Commerciale (OE-006), Catalogo commerciale (OE-025), Campagne marketing (OE-026). Master §10.
 * - Domanda: bacini per distretto e tipo di cliente dal registro; bacino condiviso con taglie deterministiche (P0-15 approvato, 3.5.22.9).
 * - Catalogo: referenze del registro, attivabili indipendentemente dalle scorte; compatibilità per segmento
 *   (Q, classe, reputazione, brand) e WTP/probabilità d'acquisto dal registro; nessuna vendita garantita.
 * - Campagne: preventivo con CPC a saturazione e conversione; l'autorizzazione resta bloccata finché non esiste la
 *   pipeline di acquisizione dei prospect (`commercial.acquisition`): nessuna spesa senza effetti.
 * Reputazione: dal M12-B07-B per azienda (N1-bis, mondi alpha con soddisfazione), altrimenti `commercial.rep_initial`. Brand/awareness: nessun investimento → 0.
 */
const CHANNELS_LABEL: Record<string, string> = { diretta: 'Vendita diretta', ecommerce: 'E-commerce', HoReCa: 'HoReCa', GDO: 'GDO', distributore: 'Distributore', private_label: 'Private label' };
export const COMMERCIAL_BLOCKS = {
  // P0-15, P0-16 e P0-17 approvati (3.5.22.9). Resta da implementare l'acquisizione (campagne, agenti, fiere → prospect
  // → clienti del CRM): finché manca non si spende e non si creano clienti o offerte.
  acquisition: { reason: 'MODULE', key: 'commercial.acquisition', message: 'Acquisizione di prospect e clienti (campagne, agenti, fiere) non ancora implementata: nessuna spesa senza effetti, nessun cliente o offerta inventati' },
  freight: { reason: 'PARAMETER_PENDING', key: 'logistics.distance_matrix_km', message: 'Spedizioni B2B fuori distretto senza matrice delle distanze (P0-09)' },
  // M12-B04: l'acquisizione HoReCa (campagne lead) è attiva; le occasioni d'ordine dei clienti acquisiti no (DEC-253)
  // M12-B08: l'acquisizione esiste (campagne lead HoReCa/GDO/PL, privati); per gli agenti mancano solo le regole di flusso N11-A
  agents: { reason: 'DECISION_PENDING', key: 'N11-A (agenti: clienti raggiunti, cadenza dei prospect, addebito del fisso, attribuzione della commissione, durata e recesso)', message: 'Assunzione degli agenti non attivabile: tabella approvata (costo fisso, commissione sul valore incassato, prospect, conversione), ma mancano le regole di flusso N11-A (quali clienti raggiunge ogni tipo, cadenza dei prospect nell’annata, addebito del fisso, attribuzione della commissione, durata e recesso). Nessuna spesa senza effetti.' },
  orders: { reason: 'DECISION_PENDING', key: 'DEC-253', message: 'Occasioni d’ordine dei clienti acquisiti (frequenza, quantità, accettazione del prezzo) non approvate (DEC-253): attive solo nell’alpha che le abilita' },
} as const;

async function companyState(q: Queryable, w: WorldV3522, companyId: string, now?:Date) {
  const districts = (await many<{ d: string }>(q, `SELECT DISTINCT d FROM (SELECT district_id AS d FROM agri_plots WHERE company_id = $1 UNION SELECT district_id FROM ind_sites WHERE company_id = $1 AND status = 'active' UNION SELECT district_id FROM com_retail_centers WHERE company_id=$1 AND status='active') x ORDER BY d`, [companyId])).map((r) => r.d);
  const marketing=await retailMarketingState(q,w,companyId,now);
  return { districts, rep: await companyReputation(q, w, companyId), brand: marketing.brand, awareness: marketing.awareness, commercial11C:marketing.active }; // M12-B07-B N1-bis
}

// ------------------------------------------------------------------------------------------------ referenze
interface RefInfo { key: string; cultivar: string; method: string; product: string; line: string; formatId: string; oil: boolean; formatLabel: string; netPerUnit: number; b2bColloUnits: number; unit: 'L' | 'kg'; allowed: string[] }
function references(w: WorldV3522): RefInfo[] {
  const table = w.reg.param<Record<string, string[]>>('packaging.allowed_channels_by_reference');
  return [...Object.entries(table), ...ibcReferences(w).map(k=>[k,['distributore']] as [string,string[]]), ...drumReferences(w).map(r => [r.key, ['distributore']] as [string,string[]])].map(([key, allowed]) => {
    const [cultivar, method, product, line, formatId] = key.split('|') as [string, string, string, string, string];
    const f = packFormat(w.reg, formatId);
    const oil = line === 'IM';
    return { key, cultivar, method, product, line, formatId, oil, formatLabel: f?.formato ?? formatId, netPerUnit: Number(f?.netto ?? 0), b2bColloUnits: unitsPerCollo(f?.unita_cartone), unit: oil ? 'L' : 'kg', allowed };
  });
}
/** Scorte reali vendibili all'istante logico del mondo (mai l'orologio del database: riproducibilità). */
async function realStock(q: Queryable, companyId: string, now: Date) {
  const rows = await many<{ ref: string; units: string; free: string; q: string; cls: string | null }>(q,
    `SELECT l.attributes->>'reference' AS ref, sum(floor(l.quantity / nullif((l.attributes->>'netPerUnit')::numeric, 0)))::text AS units,
       sum(floor((l.quantity - l.reserved_quantity) / nullif((l.attributes->>'netPerUnit')::numeric, 0)))::text AS free, max(l.quality_score)::text AS q,
       max(l.attributes->>'cls') AS cls
     FROM inventory_lots l WHERE l.company_id = $1 AND l.status = 'available' AND l.quantity > 0 AND l.attributes ? 'reference' AND (l.expires_at IS NULL OR l.expires_at > $2)
     GROUP BY l.attributes->>'reference'`, [companyId, now]);
  return new Map(rows.map((r) => [r.ref, { units: Number(r.units), free: Number(r.free), q: Number(r.q), cls: r.cls }]));
}
function compatibility(w: WorldV3522, r: RefInfo, st: { q: number; cls: string | null } | undefined, cs: { rep: number; brand: number }, priceEur: number | null, channels: string[]) {
  if (!r.oil) {
    const ref = w.reg.param<Array<{ cultivar: string; method: string; product: string; seed_output_eur_kg: number }>>('mensa.reference_prices').find((x) => x.cultivar === r.cultivar && x.method === r.method && x.product === (r.product==='intere'?'intere sfuse':r.product));
    return { segments: [], tableReferenceEurKg: ref?.seed_output_eur_kg ?? null, note: 'Segmenti WTP definiti solo per l’olio (oil.blend.segments): per le olive il riferimento è il prezzo sfuso del registro' };
  }
  if (!st) return { segments: [], tableReferenceEurKg: null, note: 'Nessun prodotto reale: compatibilità calcolata sul lotto disponibile' };
  const perL = priceEur && r.netPerUnit > 0 ? priceEur / r.netPerUnit : null;
  return {
    tableReferenceEurKg: null, note: null,
    segments: oilSegments(w.reg).map((seg) => {
      const reasons = segmentEligibility(seg, { q: st.q, cls: st.cls, rep: cs.rep, brand: cs.brand });
      const byChannel = channels.map((ch) => wtpChannel(ch)).filter((c): c is string => !!c).filter((c, i, a) => a.indexOf(c) === i).map((ch) => {
        const wtp = wtpMedianEurL(w.reg, seg, ch, { q: st.q, rep: cs.rep, brand: ['diretta','ecommerce'].includes(ch)?cs.brand:0 });
        return { channel: ch, wtpMedianEurL: Number(wtp.toFixed(4)), probability: perL ? Number(purchaseProbability(w.reg, perL, wtp).toFixed(4)) : null };
      });
      return { segment: seg.name, eligible: reasons.length === 0, reasons, audienceFraction: seg.audience_fraction, byChannel };
    }),
  };
}

/** Preventivo informativo per confezione, basato sullo snapshot del mondo; non è il costo storico del player. */
function commercialReference(w: WorldV3522, r: RefInfo, commission: Record<string, number>) {
  if (isDrumReference(w,r.key)||isIbc(w,r.key)) {
    const price=isIbc(w,r.key)?ibcPrice(w,r.key):drumBenchmark(w,r.key); const rate=commission.distributore??0.02;
    return {blocked:null, rows:[{channel:'distributore', paymentH:paymentTermRealH(w.reg,'distributore'), costEur:null, priceEur:price, commission:rate, breakEvenEur:null, netRevenueEur:price===null?null:price*(1-rate), contributionEur:null, note:isIbc(w,r.key)?'IBC a rendere da 1.000 L. Prezzo sfuso Q90 per contenitore. Minimo 1 IBC.':'Fusto a rendere. Minimo 50 fusti. Prezzo indicativo alpha; costo effettivo non stimato.'}],open:[]};
  }
  try {
    const cr = crefFor(w.reg, r.key, { consumerAllFamilies: !!w.alpha && w.alpha.cref !== '0' });
    if ('blocked' in cr) return { blocked: cr.blocked, rows: [] };
    const rows = r.allowed.map(channel => {
      const cost = channel === 'diretta' ? cr.cref.diretta : channel === 'ecommerce' ? cr.cref.ecommerce : cr.cref.b2bExPrep;
      const rate = commission[channel === 'HoReCa' ? 'HoReCa_agent' : channel] ?? null;
      let paymentH: number | null = null;
      try { paymentH = paymentTermRealH(w.reg, channel); } catch { /* termine non normato */ }
      const price = channel==='HoReCa'&&r.oil&&cr.consumer.diretta ? cr.consumer.diretta*(channelWtpFactor(w.reg,'Ristorante')??0) : channel === 'diretta' ? cr.consumer.diretta : channel === 'ecommerce' ? cr.consumer.ecommerce : channel === 'GDO' ? cr.gdo.referenceEur : channel === 'distributore' ? cr.distributore?.priceEur ?? null : channel === 'private_label' ? cr.privateLabel?.priceEur ?? null : null;
      const valid = (n: number | null): n is number => n !== null && Number.isFinite(n) && n >= 0;
      const validRate = valid(rate) && rate < 1;
      const validCost = valid(cost) && cost > 0;
      const p = valid(price) && price > 0 ? price : null;
      return { channel, paymentH, costEur: validCost ? cost : null, priceEur: p, commission: validRate ? rate : null,
        breakEvenEur: validRate && validCost ? cost / (1 - rate) : null,
        netRevenueEur: validRate && p !== null ? p * (1 - rate) : null,
        contributionEur: validRate && validCost && p !== null ? p * (1 - rate) - cost : null,
        note: channel==='HoReCa'&&r.oil ? 'Prezzo mediano per ristorante, per confezione. La domanda dipende da prezzo e litri residui.' : channel === 'HoReCa' ? 'Riferimento di vendita non definito; commissione di canale del registro, eventuale agente da verificare.' : channel === 'diretta' || channel === 'ecommerce' ? cr.consumer.basis : 'Riferimento B2B del registro; trasporto e costi effettivi da verificare.' };
    });
    return { blocked: null, rows, contentEur: cr.contentEur, bomEur: cr.bomEur, processEur: cr.processEur, prepEcommerceEur: cr.prep.ecommerce, open: cr.open };
  } catch (e) {
    // Snapshot storici possono non avere tutti i parametri. Il configuratore resta disponibile, nessun prezzo sostitutivo.
    return { blocked: `Riferimento non calcolabile nello snapshot: ${e instanceof Error ? e.message : 'parametri mancanti'}`, rows: [] };
  }
}

export async function catalogView(q: Queryable, worldId: string, companyId: string, f: { product?: string; onlyReal?: boolean }, now: Date) {
  const w = await loadWorldV3522(q, worldId); const cs = await companyState(q, w, companyId,now); const stock = await realStock(q, companyId, now);
  for (const l of await drumLots(q,w,companyId,now)) {
    const st=stock.get(l.ref)??{units:0,free:0,q:0,cls:null};
    st.units++; if(Number(l.free)>=(l.ref.endsWith("|PK08")?1000:150))st.free++; if("cls" in l)st.cls=String(l.cls); st.q=Math.max(st.q,Number(l.quality)); stock.set(l.ref,st);
  }
  const items = new Map((await many<{ id: string; reference_key: string; status: string; unit_price_eur: string; horeca_price_eur: string | null; distributor_price_eur: string | null; channels: string[]; version: number; updated_at: Date; b2b_ready_from: Date | null }>(q,
    'SELECT id, reference_key, status, unit_price_eur::text, horeca_price_eur::text, distributor_price_eur::text, channels, version, updated_at, b2b_ready_from FROM com_catalog_items WHERE company_id = $1', [companyId])).map((i) => [i.reference_key, i]));
  const production = new Map((await many<{ref:string;units:string}>(q,`SELECT detail->>'reference' AS ref,sum((detail->>'units')::numeric)::text AS units FROM ind_jobs
    WHERE world_id=$1 AND company_id=$2 AND kind='pack' AND status IN ('queued','running') AND detail->>'reference' IS NOT NULL GROUP BY 1`,[worldId,companyId])).map(x=>[x.ref,Number(x.units)]));
  const ownCultivars= new Set((await many<{cultivar:string}>(q,'SELECT DISTINCT cultivar FROM agri_plots WHERE world_id=$1 AND company_id=$2',[worldId,companyId])).map(x=>x.cultivar));
  const season=seasonPosition(w.clock,w.epoch,now);
  const harvests=new Map([...ownCultivars].map(cv=>[cv,cultivarHarvestWindows(w.reg,cv)]));
  const commission = w.reg.param<Record<string, number>>('packaging.commission');
  const margin = w.reg.param<Record<string, number>>('oil.blend.reference_margin');
  const rows = references(w).filter((r) => (!f.product || (f.product === 'oil' ? r.oil : !r.oil)) && (!f.onlyReal || stock.has(r.key) || items.has(r.key) || production.has(r.key))).map((r) => {
    const st = stock.get(r.key); const it = items.get(r.key);
    const harvest=harvests.get(r.cultivar);const hw=harvest?(r.oil?harvest.oil:harvest.table):null;
    const harvestWindow=hw?{start:new Date(season.startsAt.getTime()+hw[0]*3600000).toISOString(),end:new Date(season.startsAt.getTime()+hw[1]*3600000).toISOString()}:null;
    return {
      key: r.key, cultivar: r.cultivar, method: r.method, product: r.product, line: r.line, formatId: r.formatId, formatLabel: r.formatLabel, netPerUnit: r.netPerUnit, b2bColloUnits: r.b2bColloUnits, unit: r.unit, oil: r.oil,
      allowedChannels: r.allowed.map((c) => ({ id: c, label: CHANNELS_LABEL[c] ?? c, commission: commission[c === 'HoReCa' ? 'HoReCa_agent' : c] ?? null, referenceMargin: margin[wtpChannel(c) ?? ''] ?? null })),
      stock: st ? { units: st.units, freeUnits: st.free, bestQ: st.q, cls: st.cls } : null,
      item: it ? { id: it.id, status: it.status, unitPriceEur: it.unit_price_eur, horecaPriceEur: it.horeca_price_eur, distributorPriceEur: it.distributor_price_eur, channels: it.channels, version: it.version, updatedAt: it.updated_at.toISOString(), b2bReadyFrom: it.b2b_ready_from?.toISOString() ?? null } : null,
      harvestWindow, activatable: true, blockedReason: null, fulfillment: st && st.free > 0 ? 'ready' : 'on_order', productionUnits:production.get(r.key)??0,
      referenceEstimate: commercialReference(w, r, commission),
      compatibility: compatibility(w, r, st, cs, it ? Number(it.unit_price_eur) : null, it?.channels ?? r.allowed),
    };
  }).sort((a, b) => Number(!!b.item) - Number(!!a.item) || Number(!!b.stock) - Number(!!a.stock) || a.key.localeCompare(b.key));
  const demand = await Promise.all(cs.districts.map(async district => ({district, ...await districtPoolView(q,w,district,now)})));
  const oilClients=await one<{horeca:number;bulk:number}>(q,`SELECT count(*) FILTER(WHERE c.customer_type IN ('Ristorante','Hotel'))::int horeca,
 count(*) FILTER(WHERE c.customer_type IN ('Grossista','Distributore'))::int bulk
 FROM com_crm_entries e JOIN com_customers c ON c.id=e.customer_id WHERE e.company_id=$1 AND e.stage='client' AND c.oil_l_annata>0
 AND EXISTS(SELECT 1 FROM ind_sites s WHERE s.company_id=e.company_id AND s.status='active' AND s.district_id=c.district_id)`,[companyId]);
  const next=await one<{at:Date|null}>(q,`SELECT min(execute_at) at FROM scheduled_events WHERE world_id=$1 AND type='B2B_ORDER_WINDOW' AND payload->>'companyId'=$2 AND status IN ('pending','running')`,[worldId,companyId]);
  const recent=await one<{rejected:number}>(q,`SELECT count(*)::int rejected FROM com_b2b_order_draws WHERE company_id=$1 AND window_at>$2 AND window_at<=$3 AND outcome='declined_price' AND split_part(reference_key,'|',4)='IM'`,[companyId,new Date(now.getTime()-86400000),now]);
  return {oilClients:{...oilClients,next:next.at,rejected:recent.rejected}, references: rows, company: cs, demand, orderTimingEnabled: commercialV11C(w), rules: [
    'Catalogo = offerta, non possesso: attivabile anche a scorte zero. Pronta consegna indica solo scorta libera attuale; su ordinazione richiede verifica della fattibilità. Il catalogo non crea merci, consegne o ricavi. Le unità in produzione sono lavori reali in coda, non preordini né scorta garantita.',
    'Prezzi unitari per canale, liberi e positivi; canali tra quelli ammessi dalla referenza; commissioni di canale dal registro (packaging.commission).',
    ...(drumReferences(w).length?['Fusti PK04 a rendere: prezzo per fusto da 150 kg, ordini grossisti/distributori da almeno 50 fusti; HoReCa minimo 250 € di merce.']:[]),
    'Compatibilità per segmento da Q, classe, reputazione e brand; Premium e Luxury richiedono EVO. WTP e probabilità d’acquisto sono stime, non vendite.',
    `Reputazione attuale ${cs.rep} (iniziale del registro: storico non ancora tracciato); brand ${cs.brand}.`] };
}

export interface CatalogRequest { referenceKey: string; status: 'active' | 'inactive'; unitPriceEur: string; channels: string[]; expectedVersion?: number; b2bReadyFrom?: string | null; horecaPriceEur?: string; distributorPriceEur?: string }
export async function upsertCatalogItem(pool: pg.Pool, i: { worldId: string; companyId: string; request: CatalogRequest; now: Date }) {
  return withTx(pool, async (tx) => {
    const w = await loadWorldV3522(tx, i.worldId);
    const r = references(w).find((x) => x.key === i.request.referenceKey);
    if (!r) throw new DomainError('NOT_FOUND', 'Referenza non prevista nel registro');
    const price = D(i.request.unitPriceEur);
    if (!price.isFinite() || !price.gt(0) || !D(price.toFixed(4)).gt(0)) throw new DomainError('VALIDATION_ERROR', 'Prezzo positivo obbligatorio');
    const ch = [...new Set(i.request.channels)];
    if (!ch.length || ch.some((c) => !r.allowed.includes(c))) throw new DomainError('VALIDATION_ERROR', 'Canali non ammessi per la referenza', { allowed: r.allowed });
    await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`catalog:${i.companyId}:${r.key}`]);
    const prev = await maybeOne<{ id: string; status: string; unit_price_eur: string; horeca_price_eur: string | null; distributor_price_eur: string | null; channels: string[]; version: number; b2b_ready_from: Date | null }>(tx, 'SELECT id, status, unit_price_eur::text, horeca_price_eur::text, distributor_price_eur::text, channels, version, b2b_ready_from FROM com_catalog_items WHERE company_id = $1 AND reference_key = $2 FOR UPDATE', [i.companyId, r.key]);
    if (prev && i.request.expectedVersion !== undefined && prev.version !== i.request.expectedVersion) throw new DomainError('QUOTE_EXPIRED', 'Referenza modificata nel frattempo: ricarica e conferma di nuovo', { version: prev.version });
    const ready = i.request.b2bReadyFrom === undefined ? prev?.b2b_ready_from ?? null : i.request.b2bReadyFrom === null ? null : new Date(i.request.b2bReadyFrom);
    if (i.request.b2bReadyFrom !== undefined && ready && (!commercialV11C(w) || !validReadyDate(ready,i.now,2*w.reg.param<number>('clock.season_real_h')))) throw new DomainError('VALIDATION_ERROR','Disponibilità B2B non valida: massimo due annate da oggi');
    const hp = i.request.horecaPriceEur ?? prev?.horeca_price_eur ?? null;
    const dp = i.request.distributorPriceEur ?? prev?.distributor_price_eur ?? null;
    for (const value of [hp,dp]) if (value !== null && (!D(value).isFinite() || !D(value).gt(0))) throw new DomainError('VALIDATION_ERROR','Prezzo B2B positivo obbligatorio');
    if (commercialV11C(w) && i.request.status==='active' && !r.key.endsWith('|PK04') && (ch.includes('HoReCa') && ch.includes('distributore') || hp!==null && dp!==null) && !D(D(dp??price).toFixed(4)).lt(D(D(hp??price).toFixed(4)))) throw new DomainError('VALIDATION_ERROR','Il prezzo distributore deve essere inferiore al prezzo HoReCa');
    const same = prev && prev.horeca_price_eur === hp && prev.distributor_price_eur === dp && (prev.b2b_ready_from?.getTime() ?? null) === (ready?.getTime() ?? null) && prev.status === i.request.status && D(prev.unit_price_eur).eq(price) && [...prev.channels].sort().join() === [...ch].sort().join();
    if(r.oil&&commercialV11C(w)&&i.request.status==='active'&&ch.some(k=>k==='HoReCa'||k==='distributore')){
      const {b2bAlphaActive,scheduleOrderWindow}=await import('./b2b-pipeline');
      if(await b2bAlphaActive(tx,w.id)&&!await maybeOne(tx,`SELECT 1 FROM scheduled_events WHERE world_id=$1 AND type='B2B_ORDER_WINDOW' AND payload->>'companyId'=$2 AND status IN ('pending','running') LIMIT 1`,[w.id,i.companyId])){
        await scheduleOrderWindow(tx,w,i.companyId,new Date(i.now.getTime()+1000));
      }
    }
    if (same) return { id: prev.id, version: prev.version, created: false };
    const row = prev
      ? await one<{ id: string; version: number }>(tx, 'UPDATE com_catalog_items SET status = $2, unit_price_eur = $3, channels = $4, version = version + 1, updated_at = $5, b2b_ready_from = $6, horeca_price_eur=$7, distributor_price_eur=$8 WHERE id = $1 RETURNING id, version', [prev.id, i.request.status, price.toFixed(4), ch, i.now, ready, hp, dp])
      : await one<{ id: string; version: number }>(tx, 'INSERT INTO com_catalog_items(world_id, company_id, reference_key, status, unit_price_eur, channels, created_at, updated_at, b2b_ready_from, horeca_price_eur, distributor_price_eur) VALUES ($1,$2,$3,$4,$5,$6,$7,$7,$8,$9,$10) RETURNING id, version', [w.id, i.companyId, r.key, i.request.status, price.toFixed(4), ch, i.now, ready, hp, dp]);
    return { id: row.id, version: row.version, created: true };
  });
}

// ------------------------------------------------------------------------------------------------ OE-006
export async function commercialOverview(q: Queryable, worldId: string, companyId: string, now?:Date) {
  const w = await loadWorldV3522(q, worldId); const cs = await companyState(q, w, companyId,now);
  const cat = await one<{ active: string; total: string }>(q, `SELECT count(*) FILTER (WHERE status = 'active')::text AS active, count(*)::text AS total FROM com_catalog_items WHERE company_id = $1`, [companyId]);
  const revenue = await one<{ r: string }>(q, `SELECT coalesce(sum(balance),0)::text AS r FROM accounts WHERE company_id = $1 AND code IN ('4000','4100','4200')`, [companyId]);
  return {
    company: cs, catalog: { active: Number(cat.active), total: Number(cat.total) },
    revenueEur: revenue.r,
    demand: { perDistrict: cs.districts.map((d) => ({ district: d, types: districtDemandBounds(w.reg) })), pool: districtPoolTotals(w.reg), unit: 'annata (clock.season_real_h); olio L, olive da mensa kg', blocked: null },
    channels: Object.entries(w.reg.param<Record<string, number>>('packaging.commission')).map(([id, c]) => ({ id, commission: c })),
    geoFactors: w.reg.param<number[]>('commercial.geo_factor'),
    sections: [
      { id: 'catalog', label: 'Catalogo', href: '/commerciale/catalogo', status: 'available' },
      { id: 'campaigns', label: 'Retail · Marketing', href: '/commerciale/campagne', status: 'available' },
      { id: 'crm', label: 'B2B e GDO · Rete commerciale', href: '/commerciale/crm', status: 'available', reason: cs.commercial11C?'Agenti locali/regionali B2B; nazionali GDO/PL.':'Capienza uffici e agenti consultabili' },
      { id: 'b2b', label: 'B2B · Ordini', href: '/commerciale/commesse', status: 'available', reason: 'Coda, priorità, aggregazione e crediti; ordini dal CRM' },
      { id: 'retail', label: 'Retail · Vendita diretta ed e-commerce', href: '/commerciale/retail', status: 'available', reason: 'Centro vendita e e-commerce; acquisti da clienti privati acquisiti' },
    ],
    rules: ['Bacini finiti e persistenti per distretto e tipo di cliente, non moltiplicati per cultivar, SKU, campagne o sede.', 'Nessuna vendita, cliente o domanda inventati: bacino finito per annata, condiviso tra le aziende, senza riporto del residuo.'],
  };
}

// ------------------------------------------------------------------------------------------------ OE-026
export interface MarketingCampaignRequest { kind: 'social' | 'search'; budgetEur: number; district: string; geoIndex: number }
export async function campaignPlan(q: Queryable, worldId: string, companyId: string, r: MarketingCampaignRequest, now?:Date) {
  const w = await loadWorldV3522(q, worldId); const cs = await companyState(q, w, companyId,now);
  const types = w.reg.param<Record<string, { min_budget: number; duration_annate?: number; aov_reference_eur?: number }>>('commercial.campaign_types');
  const geo = w.reg.param<number[]>('commercial.geo_factor');
  const blocked: string[] = [];
  if (!cs.districts.includes(r.district)) blocked.push('Distretto senza presenza aziendale (terreni o sedi)');
  if (!Number.isInteger(r.geoIndex) || r.geoIndex < 0 || r.geoIndex >= geo.length) throw new DomainError('VALIDATION_ERROR', 'Fattore geografico non previsto');
  const t = types[r.kind]!;
  if (r.budgetEur < t.min_budget) blocked.push(`Budget minimo ${t.min_budget} €`);
  const pool = w.reg.param<Record<string, number>>('commercial.pool_per_district').Privato ?? 0;
  const pv = campaignPreview(w.reg, { kind: r.kind, budgetEur: r.budgetEur, poolProspects: pool, geoFactor: geo[r.geoIndex]!, awareness: cs.awareness, rep: cs.rep });
  return { preview: pv, durationAnnate: t.duration_annate ?? null, aovReferenceEur: t.aov_reference_eur ?? null, geoFactors: geo, blocked,
    authorize: { blocked: COMMERCIAL_BLOCKS.acquisition, message: 'Autorizzazione bloccata: la conversione dei contatti in clienti del CRM (acquisizione) non è ancora implementata. Nessuna spesa senza effetti.' },
    rules: ['Spesa = integrale del CPC marginale sulla quota di bacino raggiunta; nessun pubblico infinito.', 'Search è un sottoinsieme deterministico del pubblico Social del distretto.', 'Conversioni attese ≠ vendite: richiedono catalogo compatibile, prezzo e disponibilità.'] };
}
