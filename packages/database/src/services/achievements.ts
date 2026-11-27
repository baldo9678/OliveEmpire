import { V353_CONFIG_VERSION, achievements } from '@olive/balance';
import { many, type Queryable, type Tx } from '../db';
import { ensureChartOfAccounts, postEntry } from './ledger';
import { notify } from './outbox';

/**
 * v3.5.3 §10 — traguardi una tantum con premio in denaro, separati dai ricavi operativi (D1000 / A4900).
 * Idempotenti per azienda + traguardo + soglia (chiave primaria e chiave dell'evento contabile): un job ripetuto
 * non paga due volte. Metriche misurate dai dati reali: fatturato esterno cumulato, raccolta propria, olio prodotto
 * dalla molitura (blend e riconfezionamenti non contano), primo EVO Q90/Q95 su lotto significativo, annate consecutive
 * in utile. I traguardi dei moduli non ancora presenti (clienti CRM, export/GDO, BIO/DOP, concorsi, insolvenza
 * ventennale) restano configurati ma non si valutano finché il modulo non esiste.
 */
type Row = { company_id: string; v: string };

async function metric(q: Queryable, worldId: string, sql: string) {
  return new Map((await many<Row>(q, sql, [worldId])).map((r) => [r.company_id, Number(r.v)]));
}

export async function evaluateAchievements(q: Queryable, worldId: string) {
  const human = `SELECT c.id FROM companies c WHERE c.world_id = $1 AND NOT EXISTS (SELECT 1 FROM npc_profiles p WHERE p.company_id = c.id)`;
  const revenue = await metric(q, worldId, `SELECT r.company_id, sum(r.revenue)::text AS v FROM company_season_revenue r WHERE r.company_id IN (${human}) GROUP BY r.company_id`);
  const harvest = await metric(q, worldId, `SELECT g.company_id, (sum(g.harvested_kg) / 1000)::text AS v FROM global_crop_production g WHERE g.world_id = $1 AND g.company_id IN (${human}) GROUP BY g.company_id`);
  const oilByOp = `SELECT o.id, o.company_id, sum((e->>'oilLitres')::numeric) AS litres FROM operations o JOIN production_ticks t ON t.operation_id = o.id
    CROSS JOIN LATERAL jsonb_array_elements(t.outputs) e WHERE o.world_id = $1 AND o.type = 'milling' AND e ? 'oilLitres' AND o.company_id IN (${human}) GROUP BY o.id, o.company_id`;
  const oil = await metric(q, worldId, `SELECT x.company_id, sum(x.litres)::text AS v FROM (${oilByOp}) x GROUP BY x.company_id`);
  // Primo EVO Q90/Q95: qualità del lotto d'olio uscito dalla molitura, su un lotto significativo (≥ soglia di litri molita in quell'operazione).
  const evo90 = await metric(q, worldId, `SELECT x.company_id, max(l.quality_score)::text AS v FROM (${oilByOp}) x
    JOIN inventory_lots l ON l.source_operation_id = x.id AND l.product_code = 'oil_bulk' AND l.attributes->>'oilClass' = 'evo'
    WHERE x.litres >= ${achievements.significantLotLitres} GROUP BY x.company_id`);
  const closings = await many<{ company_id: string; net_income: string }>(q, `SELECT company_id, net_income FROM season_closings WHERE world_id = $1 ORDER BY company_id, season_no`, [worldId]);
  const streak = new Map<string, number>();
  for (const c of closings) streak.set(c.company_id, Number(c.net_income) > 0 ? (streak.get(c.company_id) ?? 0) + 1 : 0);
  const out: Array<{ companyId: string; achievement: string; threshold: number; prize: number }> = [];
  const tiers = (m: Map<string, number>, key: 'revenue' | 'ownHarvestTons' | 'oilLitres') => {
    const a = achievements[key];
    for (const [companyId, v] of m) a.thresholds.forEach((t, i) => { if (v >= t) out.push({ companyId, achievement: key, threshold: t, prize: a.prizes[i]! }); });
  };
  tiers(revenue, 'revenue'); tiers(harvest, 'ownHarvestTons'); tiers(oil, 'oilLitres');
  for (const [companyId, q90] of evo90) {
    if (q90 >= 90) out.push({ companyId, achievement: 'firstEvoQ90', threshold: 90, prize: achievements.firstEvoQ90.prize });
    if (q90 >= 95) out.push({ companyId, achievement: 'firstEvoQ95', threshold: 95, prize: achievements.firstEvoQ95.prize });
  }
  for (const [companyId, n] of streak) if (n >= achievements.consecutiveProfitSeasons.threshold) out.push({ companyId, achievement: 'consecutiveProfitSeasons', threshold: achievements.consecutiveProfitSeasons.threshold, prize: achievements.consecutiveProfitSeasons.prize });
  return out;
}

/** Paga i traguardi raggiunti e non ancora pagati (una sola volta). */
export async function awardAchievements(tx: Tx, worldId: string, at: Date) {
  const reached = await evaluateAchievements(tx, worldId);
  let paid = 0;
  for (const r of reached) {
    const ins = await tx.query(`INSERT INTO company_achievements(company_id, achievement, threshold, prize, reached_at, config_version) VALUES ($1,$2,$3,$4,$5,$6)
      ON CONFLICT DO NOTHING RETURNING company_id`, [r.companyId, r.achievement, r.threshold, r.prize.toFixed(2), at, V353_CONFIG_VERSION]);
    if (!ins.rowCount) continue;
    await ensureChartOfAccounts(tx, worldId, r.companyId);
    await postEntry(tx, { companyId: r.companyId, eventId: `achievement:${r.achievement}:${r.threshold}`, postingKey: 'achievement', effectiveAt: at,
      description: `Premio traguardo: ${LABEL[r.achievement] ?? r.achievement} (${r.threshold.toLocaleString('it-IT')})`,
      lines: [{ accountCode: '1000', debit: r.prize.toFixed(2) }, { accountCode: '4900', credit: r.prize.toFixed(2) }] });
    await notify(tx, { worldId, companyId: r.companyId, type: 'ACHIEVEMENT', message: `Traguardo raggiunto: ${LABEL[r.achievement] ?? r.achievement}. Premio € ${r.prize.toLocaleString('it-IT')}` });
    paid++;
  }
  return paid;
}

const LABEL: Record<string, string> = {
  revenue: 'fatturato cumulato', ownHarvestTons: 'raccolta propria (t)', oilLitres: 'olio prodotto (L)', firstEvoQ90: 'primo EVO Q90', firstEvoQ95: 'primo EVO Q95',
  consecutiveProfitSeasons: 'annate consecutive in utile',
};

export async function listAchievements(q: Queryable, companyId: string) {
  const rows = await many<{ achievement: string; threshold: string; prize: string; reached_at: Date }>(q,
    'SELECT achievement, threshold, prize, reached_at FROM company_achievements WHERE company_id = $1 ORDER BY reached_at', [companyId]);
  return rows.map((r) => ({ achievement: r.achievement, label: LABEL[r.achievement] ?? r.achievement, threshold: Number(r.threshold), prize: r.prize, reachedAt: new Date(r.reached_at).toISOString() }));
}
