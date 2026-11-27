import { V353_CONFIG_VERSION, cultivars, plantingRules, structuralMarket } from '@olive/balance';
import { ageFactor, npcSegmentStep, segmentPriceFactor, seasonAt, structuralRequirement } from '@olive/simulation';
import { many, maybeOne, type Queryable, type Tx } from '../db';
import { ensureWorldLand, landReserveView } from './land-reserve';
import { loadWorldCtx } from './context';

/**
 * v3.5.3 consolidato §1.1 — mercato strutturale per segmento (cultivar, fresco totale da raccogliere).
 * Il fabbisogno non dipende dal numero di giocatori; l'offerta player è la produzione potenziale degli uliveti dei giocatori;
 * gli NPC coprono il deficit con il controller graduale (media mobile 4 annate, tetto per annata, capacità con riserva).
 * I prezzi per segmento restano dietro `structuralMarket.enabled` (falso finché non calibrati): qui si calcolano e si mostrano
 * nell'osservatorio, il mercato ufficiale in vigore non cambia.
 */
type Sys = 'traditional' | 'intensive' | 'superintensive';

/** Produzione potenziale dei giocatori per cultivar (t fresche), nell'annata e nella successiva (alberi di un anno più vecchi). */
export async function playerSupply(q: Queryable, worldId: string, season: number) {
  const rows = await many<{ cv: string; sys: Sys; ha: string; age0: string; planted: number }>(q, `SELECT cv.code AS cv, ps.code AS sys, p.area_ha AS ha,
      o.age_at_planting AS age0, o.planted_season AS planted
    FROM orchards o JOIN land_plots p ON p.id = o.plot_id JOIN cultivars cv ON cv.id = o.cultivar_id JOIN planting_systems ps ON ps.id = o.planting_system_id
    JOIN companies c ON c.id = o.company_id
   WHERE o.world_id = $1 AND o.status = 'active' AND NOT c.is_npc`, [worldId]);
  const now: Record<string, number> = {}; const next: Record<string, number> = {};
  for (const r of rows) {
    const cv = cultivars.find((c) => c.code === r.cv); if (!cv) continue;
    const age = Number(r.age0) + (season - r.planted);
    const base = Number(r.ha) * cv.yieldKgHa * (plantingRules.yieldMultiplier[r.sys] ?? 1) / 1000;
    now[r.cv] = (now[r.cv] ?? 0) + base * ageFactor(r.sys, age);
    next[r.cv] = (next[r.cv] ?? 0) + base * ageFactor(r.sys, age + 1);
  }
  return { now, next };
}

/** Aggiorna (idempotente) il controller NPC e l'osservatorio per l'annata. */
export async function updateStructuralMarket(tx: Tx, worldId: string, season: number, at: Date) {
  await ensureWorldLand(tx, worldId);
  const done = await maybeOne(tx, 'SELECT 1 FROM market_segments WHERE world_id = $1 AND season_no = $2 LIMIT 1', [worldId, season]);
  if (done) return;
  const sup = await playerSupply(tx, worldId, season);
  const hist = await many<{ cultivar_code: string; season_no: number; player_supply_t: string; npc_supply_t: string }>(tx,
    `SELECT cultivar_code, season_no, player_supply_t, npc_supply_t FROM market_segments WHERE world_id = $1 AND season_no BETWEEN $2 AND $3 ORDER BY season_no`,
    [worldId, season - structuralMarket.movingAverageSeasons + 1, season - 1]);
  for (const r of structuralRequirement()) {
    const need = r.tableHarvestT + r.oilFreshT;
    const mine = hist.filter((h) => h.cultivar_code === r.cultivar);
    const prev = mine.find((h) => h.season_no === season - 1);
    const player = sup.now[r.cultivar] ?? 0;
    const st = npcSegmentStep({ need, playerSupplyHistory: [...mine.map((h) => Number(h.player_supply_t)), player], usableStock: 0,
      ...(prev ? { prevNpc: Number(prev.npc_supply_t) } : {}) });
    await tx.query(`INSERT INTO market_segments(world_id, season_no, cultivar_code, need_t, player_supply_t, player_next_t, npc_target_t, npc_supply_t, npc_capacity_t,
        price_factor, config_version, computed_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) ON CONFLICT DO NOTHING`,
      [worldId, season, r.cultivar, need.toFixed(3), player.toFixed(3), (sup.next[r.cultivar] ?? 0).toFixed(3), st.target.toFixed(3), st.npc.toFixed(3),
       st.capacity.toFixed(3), segmentPriceFactor(need, st.npc + player).toFixed(6), V353_CONFIG_VERSION, at]);
  }
}

/** Osservatorio Base (§1.1): fabbisogno, offerta player e NPC, raccolti futuri, capacità, saturazione e superficie per regione. */
export async function marketObservatory(tx: Tx, worldId: string, at: Date) {
  const ctx = await loadWorldCtx(tx, worldId);
  const season = Math.max(1, seasonAt(ctx.epoch, at).seasonNo);
  await updateStructuralMarket(tx, worldId, season, at);
  const req = structuralRequirement();
  // Offerta player attuale (in tempo reale); l'offerta NPC è lo stato del controller fissato all'apertura dell'annata.
  const live = await playerSupply(tx, worldId, season);
  const rows = await many<{ cultivar_code: string; need_t: string; player_supply_t: string; player_next_t: string; npc_target_t: string; npc_supply_t: string;
    npc_capacity_t: string; price_factor: string }>(tx, 'SELECT * FROM market_segments WHERE world_id = $1 AND season_no = $2', [worldId, season]);
  return {
    season, configVersion: V353_CONFIG_VERSION, pricesActive: structuralMarket.enabled,
    structural: { oilLitres: structuralMarket.oilLitres, tableFinishedTons: structuralMarket.tableFinishedTons, accessibleSplit: structuralMarket.accessibleSplit },
    segments: req.map((r) => {
      const m = rows.find((x) => x.cultivar_code === r.cultivar)!;
      const need = Number(m.need_t); const player = live.now[r.cultivar] ?? 0; const npc = Number(m.npc_supply_t);
      return {
        cultivar: r.cultivar, name: cultivars.find((c) => c.code === r.cultivar)!.name,
        oilLitres: Math.round(r.oilL), tableFinishedTons: Math.round(r.tableFinishedT), needTons: Math.round(need), equivHa: Math.round(r.equivHa),
        playerTons: Math.round(player), playerNextTons: Math.round(live.next[r.cultivar] ?? 0), playerAtSeasonOpenTons: Math.round(Number(m.player_supply_t)), npcTons: Math.round(npc), npcCapacityTons: Math.round(Number(m.npc_capacity_t)),
        playerShare: need > 0 ? player / need : 0, saturation: need > 0 ? (player + npc) / need : 0, priceFactor: segmentPriceFactor(need, player + npc),
      };
    }),
    land: await landReserveView(tx, worldId),
  };
}
