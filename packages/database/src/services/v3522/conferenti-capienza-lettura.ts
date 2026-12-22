/**
 * Lettura informativa della capacità per future offerte NPC di olive miste.
 * Non prenota spazio e non autorizza alcun acquisto. Alla conferma è obbligatorio
 * ripetere i controlli sotto lock e utilizzare le normali prenotazioni del motore.
 */
type QueryClient = { query: (sql: string, values: unknown[]) => Promise<{ rows: Record<string, unknown>[] }> };
type FrazioneMensa = 'table_large' | 'table_medium' | 'table_small';
type Contesto = { worldId: string; companyId: string; siteId: string; cultivar: string; maturity: 'green'|'turning'|'black'; season: number; tech: string|null };
export type CapienzaConferenti = { vasche: Array<{id:string; liberaGrammi:number; calibro:FrazioneMensa|null}>; inoxLiberiMicrolitri:number };

/** Scala un NUMERIC positivo senza conversione intermedia in floating point e senza arrotondare in eccesso. */
function scalaDecimale(input: unknown, digits: number): bigint {
 if(typeof input!=='string' || !/^\d+(\.\d+)?$/.test(input)) throw new Error('Capienza numerica non valida');
 const [intera,frazione='']=input.split('.');
 return BigInt(intera!)*10n**BigInt(digits)+BigInt((frazione+'0'.repeat(digits)).slice(0,digits)||'0');
}
function numeroSicuro(n: bigint): number {
 if(n>BigInt(Number.MAX_SAFE_INTEGER))throw new Error('Capienza oltre il limite consentito');
 return Number(n);
}
export async function leggiCapienzaConferenti(q: QueryClient, c: Contesto): Promise<CapienzaConferenti> {
 if(!c.worldId||!c.companyId||!c.siteId||!c.cultivar||!Number.isSafeInteger(c.season)||c.season<1||!['green','turning','black'].includes(c.maturity)) throw new Error('Contesto non valido');
 const site=await q.query(`SELECT id FROM ind_sites WHERE id=$1 AND company_id=$2 AND world_id=$3 AND status='active'`,[c.siteId,c.companyId,c.worldId]);
 if(site.rows.length!==1)throw new Error('Sede non disponibile');
 // Riprende gli stessi vincoli di assignTanks, incluse le prenotazioni e le
 // caratteristiche dei lotti sorgente di lavori non ancora completati.
 const silos=await q.query(`SELECT t.location_id AS id, t.calibre, t.status,
   greatest(0,st.capacity
    -coalesce((SELECT sum(l.quantity) FROM inventory_lots l WHERE l.location_id=st.id AND l.status='available'),0)
    -coalesce((SELECT sum(r.quantity) FROM ind_space_reservations r WHERE r.location_id=st.id AND r.state='active'),0))::text AS free
  FROM ind_silo_tanks t JOIN storage_locations st ON st.id=t.location_id
  JOIN ind_assets a ON a.id=t.block_asset_id
  WHERE t.site_id=$1 AND t.company_id=$2 AND st.world_id=$3 AND a.status='active'
   AND (t.status='empty' OR (t.status='filling' AND t.cultivar=$4 AND t.maturity=$5 AND coalesce(t.campaign_season,0)<$6))
   AND NOT EXISTS (
    SELECT 1 FROM (
     SELECT l.harvest_season,l.attributes FROM inventory_lots l WHERE l.location_id=st.id AND l.status='available' AND l.quantity>0
     UNION ALL
     SELECT src.harvest_season,src.attributes FROM ind_space_reservations r
      LEFT JOIN ind_jobs j ON j.id=r.job_id LEFT JOIN inventory_lots src ON src.id=j.input_lot_id
      WHERE r.location_id=st.id AND r.state='active'
    ) x WHERE x.harvest_season IS DISTINCT FROM $6::integer OR x.attributes->>'tech' IS DISTINCT FROM $7::text
   ) ORDER BY t.ord`,[c.siteId,c.companyId,c.worldId,c.cultivar,c.maturity,c.season,c.tech]);
 const vasche:CapienzaConferenti['vasche']=[];
 const mapped:Record<string,FrazioneMensa>={large:'table_large',medium:'table_medium',small:'table_small'};
 for(const row of silos.rows){
  if(typeof row.id!=='string'||(row.status!=='empty'&&row.status!=='filling'))throw new Error('Vasca non valida');
  const calibro=row.status==='empty'?null:mapped[String(row.calibre)];
  if(calibro===undefined)throw new Error('Calibro non valido');
  const free=numeroSicuro(scalaDecimale(row.free,3));
  if(free>0)vasche.push({id:row.id,liberaGrammi:free,calibro});
 }
 // Come assignInox: esclude blend, lotti e prenotazioni incompatibili.
 const inox=await q.query(`SELECT greatest(0,st.capacity
    -coalesce((SELECT sum(l.quantity) FROM inventory_lots l WHERE l.location_id=st.id AND l.status='available'),0)
    -coalesce((SELECT sum(r.quantity) FROM ind_space_reservations r WHERE r.location_id=st.id AND r.state='active'),0))::text AS free
  FROM storage_locations st JOIN ind_assets a ON a.id=st.asset_ref
  WHERE a.site_id=$1 AND st.company_id=$2 AND st.world_id=$3 AND st.type='inox_tank' AND a.status='active'
   AND NOT EXISTS (SELECT 1 FROM inventory_lots l WHERE l.location_id=st.id AND l.status='available' AND l.quantity>0
    AND (l.cultivar_code IS DISTINCT FROM $4 OR l.harvest_season IS DISTINCT FROM $5 OR coalesce((l.attributes->>'blend')::boolean,false)))
   AND NOT EXISTS (SELECT 1 FROM ind_blend_jobs b WHERE b.target_location_id=st.id AND b.status='running')
   AND NOT EXISTS (SELECT 1 FROM ind_space_reservations r JOIN ind_jobs j ON j.id=r.job_id LEFT JOIN inventory_lots src ON src.id=j.input_lot_id
    WHERE r.location_id=st.id AND r.state='active' AND (src.id IS NULL OR src.cultivar_code IS DISTINCT FROM $4 OR src.harvest_season IS DISTINCT FROM $5 OR j.kind<>'fr'))
  ORDER BY a.acquired_at,a.id`,[c.siteId,c.companyId,c.worldId,c.cultivar,c.season]);
 const litri=inox.rows.reduce((sum,row)=>sum+scalaDecimale(row.free,6),0n);
 return {vasche,inoxLiberiMicrolitri:numeroSicuro(litri)};
}
