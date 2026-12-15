import { many, type Queryable } from '../../db';
import { decayedQuality } from './agri-planning';
import { queueView, siloMatrix } from './industry-pipeline';
import { siteInventory } from './warehouse';

/**
 * M13 P3 — Assistente industriale essenziale (UX-B07-01). SOLA LETTURA: riunisce `queueView`, `siloMatrix` e `siteInventory`
 * e proietta il decadimento con la formula esistente `decayedQuality` (Q·e^(−k·h), k per lotto). Nessuna decisione
 * automatica. Il valore economico della perdita non è determinabile finché DEC-244-Q (correttivo di qualità dei
 * semilavorati) resta aperto: lo si dichiara, senza stimarlo.
 */
const HORIZON_H = 24;
export async function industrialAssistant(q: Queryable, worldId: string, companyId: string, now: Date) {
  const sites = await many<{ id: string; district_id: string }>(q, `SELECT id, district_id FROM ind_sites WHERE company_id = $1 AND status = 'active' ORDER BY is_hq DESC, acquired_at, id`, [companyId]);
  const out = [];
  for (const s of sites) {
    const queue = await queueView(q, worldId, companyId, s.id, now);
    const silos = await siloMatrix(q, worldId, companyId, s.id, now);
    const inv = await siteInventory(q, worldId, companyId, s.id, now);
    const ids = [...inv.lots.filter((l) => l.location.type === 'intake_queue').map((l) => l.id), ...silos.tanks.flatMap((t) => t.lots.map((l) => l.id))];
    const dec = ids.length ? await many<{ id: string; decay_per_hour: string; quality_score: string; last_quality_at: Date; product_code: string }>(q, 'SELECT id, decay_per_hour::text, quality_score::text, last_quality_at, product_code FROM inventory_lots WHERE id = ANY($1::uuid[])', [ids]) : [];
    const horizon = new Date(now.getTime() + HORIZON_H * 3_600_000);
    const risk = (id: string) => { const d = dec.find((x) => x.id === id); if (!d || d.product_code !== 'FRESH_OLIVES') return null;
      const k = Number(d.decay_per_hour); const nowQ = decayedQuality(Number(d.quality_score), k, d.last_quality_at, now); const later = decayedQuality(Number(d.quality_score), k, d.last_quality_at, horizon);
      return { nowQ: Number(nowQ.toFixed(2)), inHorizonQ: Number(later.toFixed(2)), lossPoints: Number((nowQ - later).toFixed(2)) }; };
    const waiting = inv.lots.filter((l) => l.location.type === 'intake_queue').map((l) => ({ lotId: l.id, product: l.product, category: l.category, cultivar: l.cultivar, kg: l.quantity, q: l.q, risk: risk(l.id), expiresAt: l.expiresAt }));
    const tanks = silos.tanks.map((t) => {
      const filling = t.status === 'filling' && t.pendingKg === 0 && t.kg > 0 && (t.campaignSeason ?? 0) < silos.seasonNo;
      const lossPts = filling ? t.lots.map((l) => risk(l.id)?.lossPoints ?? null).filter((x): x is number => x !== null) : [];
      return { locationId: t.locationId, ord: t.ord, cultivar: t.cultivar, calibre: t.calibre, status: t.status, state: t.state, kg: t.kg, capacityKg: t.capacityKg, freeKg: Math.max(0, t.capacityKg - t.kg - t.pendingKg),
        readyForCampaign: filling, maturing: t.status === 'maturing', mature: t.status === 'mature' && t.kg > 0, hasFresh: t.lots.some((l) => l.product === 'FRESH_OLIVES'), lossPoints: lossPts.length ? Number(Math.max(...lossPts).toFixed(2)) : null };
    });
    const blocks: string[] = [];
    for (const f of queue.families) if (f.machines === 0) blocks.push(`Nessuna ${f.family === 'CR' ? 'crivellatrice (CR)' : 'macchina di frangitura (FR)'} nella sede: le olive in coda non possono essere lavorate`);
    for (const j of queue.jobs) if (j.blockedReason && j.status !== 'completed') blocks.push(`Lavoro ${j.kind.toUpperCase()} ${Math.round(j.kg)} kg: ${j.blockedReason}`);
    if (inv.warehouse.free <= 0) blocks.push('Magazzino senza posti pallet liberi: i confezionati non possono entrare');
    out.push({ siteId: s.id, districtId: s.district_id, seasonNo: silos.seasonNo, waiting, tanks, families: queue.families, jobs: queue.jobs.filter((j) => j.status !== 'completed').map((j) => ({ id: j.id, kind: j.kind, kg: j.kg, status: j.status, endAt: j.endAt, blockedReason: j.blockedReason })),
      completedJobs: queue.jobs.filter((j) => j.status === 'completed').length, warehouse: inv.warehouse, blocks, horizonH: HORIZON_H,
      economicLoss: { status: 'unavailable', reason: 'DEC-244-Q (correttivo di qualità dei semilavorati) è ancora aperto: la perdita in euro non è determinabile; è mostrata solo la perdita di qualità in punti.' } });
  }
  return { sites: out };
}
