import { randomUUID } from 'node:crypto';
import { D } from '@olive/simulation';
import { ageOil, oilQuality, worseClass, type OilAnalysis, type OilClass } from '@olive/simulation/v3522';
import { many, maybeOne, one, withTx, type Tx } from '../../db';
import { DomainError } from '@olive/shared';
import { loadWorldV3522, type WorldV3522 } from './context';
import { consumeReservedLot, reserveLot } from './reservations';
import type pg from 'pg';

// Una cisterna fisica: riclassificazione del contenuto, non ricetta blend commerciale.
type OilRow = {id:string; quantity:string; reserved_quantity:string; book_value:string; quality_score:string; last_quality_at:Date; produced_at:Date; expires_at:Date|null; cultivar_code:string|null; harvest_season:number|null; category_code:string|null; unit:string; origin_region_id:string|null; product_code:string; attributes:Record<string,unknown> & {analysis?:OilAnalysis;cls?:OilClass;mode?:string;blend?:boolean;blocked?:boolean;wip?:boolean}};
const KEYS: Array<keyof OilAnalysis> = ['phenols','oleic','linoleic','palmitic','fruity','bitter','pungent','acidity','pv','k232','k270','deltaK','retentionPhenols','retentionAroma','harmony','oxidation'];
const clean = (a:OilRow['attributes']) => {const o={...a}; for(const k of ['analysis','cls','generation','origin','jobId','homogenizedOil','homogenizedAt','sourceComponents']) delete o[k]; return Object.keys(o).sort().reduce<Record<string,unknown>>((v,k)=>(v[k]=o[k],v),{});};

/**
 * Sostituisce lotti liberi già contenuti nello stesso inox con un lotto fisico omogeneo.
 * Nessuna cancellazione: movimenti e lineage restano verificabili. Blocca la cisterna se
 * ci sono prenotazioni, prodotti scaduti/bloccati o metadati commerciali incompatibili.
 */
export async function homogenizeOilTankTx(tx:Tx,w:WorldV3522,companyId:string,siteId:string,locationId:string,at:Date) {
  const tank=await maybeOne<{id:string}>(tx,`SELECT st.id FROM storage_locations st JOIN ind_assets a ON a.id=st.asset_ref JOIN ind_sites s ON s.id=a.site_id WHERE st.id=$1 AND st.type='inox_tank' AND s.id=$2 AND s.world_id=$3 AND s.company_id=$4 AND s.status='active' AND a.status='active' FOR UPDATE OF st`,[locationId,siteId,w.id,companyId]);
  if(!tank) throw new DomainError('NOT_FOUND','Cisterna non disponibile nella sede');
  const rows=await many<OilRow>(tx,`SELECT id,quantity::text,reserved_quantity::text,book_value::text,quality_score::text,last_quality_at,produced_at,expires_at,cultivar_code,harvest_season,category_code,unit::text,origin_region_id,product_code,attributes FROM inventory_lots WHERE company_id=$1 AND world_id=$2 AND location_id=$3 AND status='available' AND quantity>0 ORDER BY id FOR UPDATE`,[companyId,w.id,locationId]);
  if(rows.length<2) return {changed:false,lotId:rows[0]?.id??null,liters:rows[0]?Number(rows[0].quantity):0,sourceCount:rows.length};
  const head=rows[0]!;
  if(rows.some(l=>l.product_code!=='OIL'||l.unit!=='l'||l.cultivar_code!==head.cultivar_code||l.harvest_season!==head.harvest_season||l.origin_region_id!==head.origin_region_id||l.attributes.blend||l.attributes.blocked||l.attributes.wip||!l.attributes.analysis||l.expires_at&&l.expires_at<=at||JSON.stringify(clean(l.attributes))!==JSON.stringify(clean(head.attributes))))
    throw new DomainError('ACTION_BLOCKED','Cisterna con lotti incompatibili, bloccati, scaduti o senza analisi: accorpamento non eseguito');
  if(rows.some(l=>D(l.reserved_quantity).gt(0))) throw new DomainError('ACTION_BLOCKED','Cisterna con olio già prenotato: attendi la conclusione delle operazioni prima di accorpare');
  const total=rows.reduce((n,l)=>n.plus(l.quantity),D(0));
  const value=rows.reduce((n,l)=>n.plus(l.book_value),D(0));
  const analyses=rows.map(l=>ageOil(w.reg,l.attributes.analysis!,Math.max(0,at.getTime()-l.last_quality_at.getTime())/3_600_000,l.attributes.mode??'inox_ordinary'));
  if(analyses.some(a=>[...KEYS,'defects' as const].some(k=>!Number.isFinite(a[k])))) throw new DomainError('ACTION_BLOCKED','Analisi incompleta: impossibile accorpare');
  const analysis={} as OilAnalysis;
  for(const k of KEYS) analysis[k]=rows.reduce((n,l,i)=>n+Number(l.quantity)*analyses[i]![k],0)/total.toNumber();
  analysis.defects=Math.max(...analyses.map(a=>a.defects));
  const worst=rows.reduce<OilClass>((c,l,i)=>worseClass(c,oilQuality(w.reg,analyses[i]!,l.attributes.cls).cls),'EVO');
  const quality=oilQuality(w.reg,analysis,worst);
  const expiry=rows.flatMap(l=>l.expires_at?[l.expires_at.getTime()]:[]);
  const earliest=rows.reduce((d,l)=>l.produced_at<d?l.produced_at:d,head.produced_at);
  const id=randomUUID(); const event=`oil-homogenize:${id}`;
  for(const l of rows) {
    await reserveLot(tx,{worldId:w.id,companyId,lotId:l.id,sourceType:'oil_homogenize',sourceId:id,quantity:l.quantity});
    await consumeReservedLot(tx,{companyId,lotId:l.id,sourceType:'oil_homogenize',sourceId:id,quantity:l.quantity,eventId:event,at});
  }
  const attributes={...clean(head.attributes),analysis,cls:quality.cls,homogenizedOil:true,homogenizedAt:at.toISOString(),sourceComponents:rows.map(l=>({lotId:l.id,liters:l.quantity,bookValueEur:l.book_value}))};
  await tx.query(`INSERT INTO inventory_lots(id,world_id,company_id,location_id,product_code,category_code,unit,quantity,book_value,quality_score,last_quality_at,decay_per_hour,produced_at,expires_at,cultivar_code,harvest_season,attributes,origin_region_id) VALUES($1,$2,$3,$4,'OIL',$5,'l',$6,$7,$8,$9,0,$10,$11,$12,$13,$14,$15)`,[id,w.id,companyId,locationId,quality.cls,total.toFixed(6),value.toFixed(4),quality.q.toFixed(4),at,earliest,expiry.length?new Date(Math.min(...expiry)):null,head.cultivar_code,head.harvest_season,JSON.stringify(attributes),head.origin_region_id]);
  await tx.query(`INSERT INTO stock_movements(world_id,company_id,event_id,lot_id,movement_type,quantity,value,quality_at,created_at) VALUES($1,$2,$3,$4,'produce',$5,$6,$7,$8)`,[w.id,companyId,event,id,total.toFixed(6),value.toFixed(4),quality.q.toFixed(4),at]);
  for(const l of rows) await tx.query(`INSERT INTO lot_lineage(parent_lot_id,child_lot_id,consumed_quantity,unit) VALUES($1,$2,$3,'l')`,[l.id,id,l.quantity]);
  return {changed:true,lotId:id,liters:total.toNumber(),sourceCount:rows.length};
}
export async function homogenizeOilTank(pool:pg.Pool,i:{worldId:string;companyId:string;siteId:string;locationId:string;now:Date}) {
  return withTx(pool,async tx=>homogenizeOilTankTx(tx,await loadWorldV3522(tx,i.worldId),i.companyId,i.siteId,i.locationId,i.now));
}
