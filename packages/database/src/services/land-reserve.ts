import { landReserve } from '@olive/balance';
import { DomainError } from '@olive/shared';
import { landAvailable } from '@olive/simulation';
import { many, maybeOne, type Queryable, type Tx } from '../db';

/**
 * v3.5.3 consolidato §1 — riserva fisica di superficie per regione, condivisa da NPC e giocatori.
 * total_ha è la superficie della regione (B); player_ha la parte posseduta dai giocatori; network_ha la parte coltivata dagli
 * agricoltori NPC materializzati (reti personali e rete regionale storica). Un acquisto trasferisce proprietà dalla riserva NPC,
 * non crea superficie; l'allocazione è atomica (UPDATE condizionato, riga bloccata). Nessun cap individuale.
 */
export async function ensureRegionLand(tx: Tx, worldId: string, regionCode: string) {
  const ex = await maybeOne(tx, 'SELECT 1 FROM region_land WHERE world_id = $1 AND region_code = $2', [worldId, regionCode]);
  if (ex) return;
  // Inizializzazione lazy, anche per i mondi esistenti: si parte dalla superficie già occupata (nessun reset). Se il seed
  // storico supera il riferimento, il totale viene alzato a quanto già esiste (I: ricalibrare, non distruggere asset).
  await tx.query(`INSERT INTO region_land(world_id, region_id, region_code, total_ha, player_ha, network_ha)
    SELECT $1, r.id, $2,
      CASE WHEN $3::numeric = 0 THEN 0 ELSE greatest($3::numeric, p.ha + f.ha) END, p.ha, f.ha
      FROM regions r JOIN worlds w ON w.id = $1 AND w.balance_version_id = r.balance_version_id
      CROSS JOIN LATERAL (SELECT coalesce(sum(lp.area_ha),0) AS ha FROM land_plots lp JOIN regions x ON x.id = lp.region_id
        WHERE lp.world_id = $1 AND x.code = $2) p
      CROSS JOIN LATERAL (SELECT coalesce(sum(fn.hectares),0) AS ha FROM farmer_npcs fn JOIN regions x ON x.id = fn.region_id
        WHERE fn.world_id = $1 AND x.code = $2) f
     WHERE r.code = $2
    ON CONFLICT DO NOTHING`, [worldId, regionCode, landReserve.regionHa[regionCode] ?? 0]);
}

/** Alloca ettari dalla riserva NPC della regione: ai giocatori (acquisto) o a una rete di agricoltori. */
export async function allocateLand(tx: Tx, i: { worldId: string; regionCode: string; hectares: number; to: 'player' | 'network' }) {
  await ensureRegionLand(tx, i.worldId, i.regionCode);
  const col = i.to === 'player' ? 'player_ha' : 'network_ha';
  const r = await tx.query(`UPDATE region_land SET ${col} = ${col} + $3
    WHERE world_id = $1 AND region_code = $2 AND total_ha - player_ha - network_ha >= $3 RETURNING total_ha`, [i.worldId, i.regionCode, i.hectares]);
  if (!r.rowCount) {
    const v = await maybeOne<{ total_ha: string; player_ha: string; network_ha: string }>(tx,
      'SELECT total_ha, player_ha, network_ha FROM region_land WHERE world_id = $1 AND region_code = $2', [i.worldId, i.regionCode]);
    const free = v ? landAvailable({ totalHa: Number(v.total_ha), playerHa: Number(v.player_ha), networkHa: Number(v.network_ha) }) : 0;
    throw new DomainError('NO_CAPACITY', `Superficie disponibile nella regione insufficiente: ${free.toLocaleString('it-IT')} ha liberi`, { regionCode: i.regionCode, freeHa: free });
  }
}

/** Superficie per regione del mondo (osservatorio, terreni). */
export async function landReserveView(q: Queryable, worldId: string) {
  const rows = await many<{ region_code: string; total_ha: string; player_ha: string; network_ha: string }>(q,
    'SELECT region_code, total_ha, player_ha, network_ha FROM region_land WHERE world_id = $1 ORDER BY region_code', [worldId]);
  return rows.map((r) => {
    const t = { totalHa: Number(r.total_ha), playerHa: Number(r.player_ha), networkHa: Number(r.network_ha) };
    return { regionCode: r.region_code, ...t, availableHa: landAvailable(t) };
  });
}

/** Inizializza la riserva di tutte le regioni del mondo (all'apertura d'annata e all'osservatorio). */
export async function ensureWorldLand(tx: Tx, worldId: string) {
  const rs = await many<{ code: string }>(tx, `SELECT r.code FROM world_regions wr JOIN regions r ON r.id = wr.region_id WHERE wr.world_id = $1`, [worldId]);
  for (const r of rs) await ensureRegionLand(tx, worldId, r.code);
}
