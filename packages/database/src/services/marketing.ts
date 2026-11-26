import { marketing, networkLevels, packagingCatalog, packingFormats } from '@olive/balance';
import { DomainError } from '@olive/shared';
import { awarenessAfter, awarenessDecay, D, roundCent, toMoneyString } from '@olive/simulation';
import { many, maybeOne, one, type Queryable, type Tx } from '../db';
import { assertFunds } from './context';
import { postEntry } from './ledger';
import { notify, writeOutbox } from './outbox';
import { scheduleEvent } from './scheduler';

/**
 * Marketing e rete commerciale (§14). La rete parte dal livello 1 (locale) per tutti, premium
 * compreso; i livelli successivi richiedono investimento e tempo di sviluppo, non esperienza.
 */

export interface NetworkState { level: number; pendingLevel: number | null; readyAt: string | null; reliability: number }

export async function networkOf(q: Queryable, companyId: string): Promise<NetworkState> {
  const r = await maybeOne<{ level: number; pending_level: number | null; ready_at: Date | null; reliability: string }>(q,
    'SELECT level, pending_level, ready_at, reliability FROM commercial_networks WHERE company_id = $1', [companyId]);
  return r ? { level: r.level, pendingLevel: r.pending_level, readyAt: r.ready_at ? new Date(r.ready_at).toISOString() : null, reliability: Number(r.reliability) }
    : { level: 1, pendingLevel: null, readyAt: null, reliability: 70 };
}

export async function ensureNetworkRow(tx: Tx, worldId: string, companyId: string) {
  await tx.query(`INSERT INTO commercial_networks(company_id, world_id) VALUES ($1,$2) ON CONFLICT DO NOTHING`, [companyId, worldId]);
  return one<{ level: number; pending_level: number | null; reliability: string }>(tx,
    'SELECT level, pending_level, reliability FROM commercial_networks WHERE company_id = $1 FOR UPDATE', [companyId]);
}

/** Avvia lo sviluppo del livello successivo: investimento a marketing (5300) e tempo di sviluppo. */
export async function upgradeNetwork(tx: Tx, i: { worldId: string; companyId: string; at: Date }) {
  const n = await ensureNetworkRow(tx, i.worldId, i.companyId);
  if (n.pending_level) throw new DomainError('RESOURCE_BUSY', 'Uno sviluppo della rete è già in corso');
  const next = networkLevels.find((l) => l.level === n.level + 1);
  if (!next) throw new DomainError('VALIDATION_ERROR', 'La rete è già al livello massimo');
  const cost = roundCent(next.cost);
  await assertFunds(tx, i.companyId, cost);
  const readyAt = new Date(i.at.getTime() + next.devHours * 3600_000);
  await tx.query('UPDATE commercial_networks SET pending_level = $2, ready_at = $3 WHERE company_id = $1', [i.companyId, next.level, readyAt]);
  const eventId = `network-upgrade:${i.companyId}:${next.level}`;
  await postEntry(tx, { companyId: i.companyId, eventId, postingKey: 'investment', effectiveAt: i.at, description: `Sviluppo rete commerciale: livello ${next.name}`,
    lines: [{ accountCode: '5300', debit: cost.toFixed(2) }, { accountCode: '1000', credit: cost.toFixed(2) }] });
  await scheduleEvent(tx, { worldId: i.worldId, companyId: i.companyId, type: 'NETWORK_READY', executeAt: readyAt, payload: { companyId: i.companyId, level: next.level },
    idempotencyKey: eventId });
  await writeOutbox(tx, { worldId: i.worldId, companyId: i.companyId, type: 'NETWORK_UPGRADE_STARTED', aggregateType: 'company', aggregateId: i.companyId,
    payload: { level: next.level, readyAt: readyAt.toISOString() }, actor: `company:${i.companyId}` });
  return { level: next.level, name: next.name, cost: cost.toFixed(2), readyAt: readyAt.toISOString() };
}

export async function completeNetwork(tx: Tx, companyId: string, level: number) {
  const r = await maybeOne<{ world_id: string }>(tx,
    `UPDATE commercial_networks SET level = pending_level, pending_level = NULL, ready_at = NULL WHERE company_id = $1 AND pending_level = $2 RETURNING world_id`, [companyId, level]);
  if (!r) return;
  const name = networkLevels.find((l) => l.level === level)!.name;
  await notify(tx, { worldId: r.world_id, companyId, type: 'NETWORK_READY', message: `Rete commerciale ${name} attiva: nuove commesse disponibili.` });
  await writeOutbox(tx, { worldId: r.world_id, companyId, type: 'NETWORK_READY', aggregateType: 'company', aggregateId: companyId, payload: { level }, actor: 'system:scheduler' });
}

export async function createBrand(tx: Tx, i: { worldId: string; companyId: string; name: string; at: Date }) {
  const b = await one<{ id: string }>(tx, `INSERT INTO brands(world_id, company_id, name, created_at) VALUES ($1,$2,$3,$4) RETURNING id`,
    [i.worldId, i.companyId, i.name.trim(), i.at]).catch((e: { code?: string }) => {
    if (e.code === '23505') throw new DomainError('VALIDATION_ERROR', 'Nome del marchio già in uso nel mondo');
    throw e;
  });
  return { brandId: b.id };
}

/** Referenza (SKU) di olio in bottiglia: brand + packaging + qualità minima; sviluppo grafico a marketing. */
export async function createSku(tx: Tx, i: { worldId: string; companyId: string; brandId: string; name: string; packagingCode: string; productCode?: string; minQuality: number; at: Date }) {
  const brand = await maybeOne(tx, 'SELECT 1 FROM brands WHERE id = $1 AND company_id = $2', [i.brandId, i.companyId]);
  if (!brand) throw new DomainError('NOT_FOUND', 'Marchio inesistente');
  const pack = packagingCatalog.find((p) => p.code === i.packagingCode);
  if (!pack) throw new DomainError('VALIDATION_ERROR', 'Packaging sconosciuto');
  // Famiglia e formato della referenza (§14): il packaging deve essere quello del formato.
  const formats = Object.entries(packingFormats).filter(([, f]) => (f.packaging as readonly string[]).includes(pack.code)).map(([code]) => code);
  const productCode = i.productCode ?? formats[0]!;
  if (!formats.includes(productCode)) throw new DomainError('VALIDATION_ERROR', 'Il packaging scelto non è del formato di questo prodotto');
  const cost = roundCent(pack.developmentCost);
  await assertFunds(tx, i.companyId, cost);
  const s = await one<{ id: string }>(tx,
    `INSERT INTO skus(world_id, company_id, brand_id, name, product_code, packaging_code, min_quality, development_cost, created_at)
     VALUES ($1,$2,$3,$4,$9,$5,$6,$7,$8) RETURNING id`,
    [i.worldId, i.companyId, i.brandId, i.name.trim(), pack.code, Math.max(0, Math.min(100, i.minQuality)), cost.toFixed(2), i.at, productCode])
    .catch((e: { code?: string }) => { if (e.code === '23505') throw new DomainError('VALIDATION_ERROR', 'Referenza già esistente per questo marchio'); throw e; });
  await postEntry(tx, { companyId: i.companyId, eventId: `sku:${s.id}`, postingKey: 'development', effectiveAt: i.at, description: `Sviluppo packaging referenza ${i.name} (${pack.tier})`,
    lines: [{ accountCode: '5300', debit: cost.toFixed(2) }, { accountCode: '1000', credit: cost.toFixed(2) }] });
  return { skuId: s.id, developmentCost: cost.toFixed(2) };
}

/** Campagna: la notorietà cresce con rendimenti decrescenti (§14), costante K dalla copertura della rete. */
export async function runCampaign(tx: Tx, i: { worldId: string; companyId: string; brandId: string; type: string; budget: number; season: number; at: Date }) {
  const t = marketing.campaignTypes.find((c) => c.code === i.type);
  if (!t) throw new DomainError('VALIDATION_ERROR', 'Tipo di campagna sconosciuto');
  if (i.budget < Number(t.min) || i.budget > Number(t.max)) {
    throw new DomainError('VALIDATION_ERROR', `Budget fra € ${Number(t.min).toLocaleString('it-IT')} e € ${Number(t.max).toLocaleString('it-IT')}`);
  }
  const b = await maybeOne<{ awareness: string; name: string }>(tx, 'SELECT awareness, name FROM brands WHERE id = $1 AND company_id = $2 FOR UPDATE', [i.brandId, i.companyId]);
  if (!b) throw new DomainError('NOT_FOUND', 'Marchio inesistente');
  const budget = roundCent(i.budget);
  await assertFunds(tx, i.companyId, budget);
  const net = await networkOf(tx, i.companyId);
  const before = Number(b.awareness);
  const after = awarenessAfter(before, budget.toNumber(), net.level);
  await tx.query('UPDATE brands SET awareness = $2 WHERE id = $1', [i.brandId, after.toFixed(4)]);
  const c = await one<{ id: string }>(tx,
    `INSERT INTO campaigns(world_id, company_id, brand_id, type, budget, season_no, awareness_before, awareness_after, created_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`, [i.worldId, i.companyId, i.brandId, t.code, budget.toFixed(2), i.season, before.toFixed(4), after.toFixed(4), i.at]);
  await postEntry(tx, { companyId: i.companyId, eventId: `campaign:${c.id}`, postingKey: 'campaign', effectiveAt: i.at, description: `${t.name} per ${b.name}`,
    lines: [{ accountCode: '5300', debit: budget.toFixed(2) }, { accountCode: '1000', credit: budget.toFixed(2) }] });
  return { campaignId: c.id, awarenessBefore: Math.round(before * 10) / 10, awarenessAfter: Math.round(after * 10) / 10, cost: budget.toFixed(2) };
}

/** Fine annata: la notorietà decade del 5% (§14). */
export async function decayAwareness(tx: Tx, worldId: string) {
  const rows = await many<{ id: string; awareness: string }>(tx, 'SELECT id, awareness FROM brands WHERE world_id = $1 FOR UPDATE', [worldId]);
  for (const r of rows) await tx.query('UPDATE brands SET awareness = $2 WHERE id = $1', [r.id, awarenessDecay(Number(r.awareness)).toFixed(4)]);
}

export async function marketingOverview(q: Queryable, companyId: string) {
  const brands = await many<{ id: string; name: string; awareness: string; reputation: string; created_at: Date }>(q,
    'SELECT id, name, awareness, reputation, created_at FROM brands WHERE company_id = $1 ORDER BY created_at', [companyId]);
  const skus = await many<{ id: string; brand_id: string; name: string; product_code: string; packaging_code: string; min_quality: string; development_cost: string }>(q,
    'SELECT id, brand_id, name, product_code, packaging_code, min_quality, development_cost FROM skus WHERE company_id = $1 ORDER BY created_at', [companyId]);
  const campaigns = await many<{ id: string; brand_id: string; type: string; budget: string; awareness_before: string; awareness_after: string; created_at: Date }>(q,
    'SELECT id, brand_id, type, budget, awareness_before, awareness_after, created_at FROM campaigns WHERE company_id = $1 ORDER BY created_at DESC LIMIT 30', [companyId]);
  const network = await networkOf(q, companyId);
  return {
    network: { ...network, levels: networkLevels.map((l) => ({ level: l.level, name: l.name, cost: toMoneyString(l.cost), devHours: l.devHours, quantity: l.quantity })) },
    brands: brands.map((b) => ({ id: b.id, name: b.name, awareness: Math.round(Number(b.awareness) * 10) / 10, reputation: Math.round(Number(b.reputation) * 10) / 10,
      skus: skus.filter((s) => s.brand_id === b.id).map((s) => {
        const p = packagingCatalog.find((x) => x.code === s.packaging_code)!;
        return { id: s.id, name: s.name, productCode: s.product_code, packagingCode: s.packaging_code, tier: p.tier, design: p.design, minQuality: Number(s.min_quality), developmentCost: s.development_cost };
      }) })),
    campaigns: campaigns.map((c) => ({ id: c.id, brandId: c.brand_id, type: c.type, budget: c.budget, before: Number(c.awareness_before), after: Number(c.awareness_after),
      createdAt: new Date(c.created_at).toISOString() })),
    catalog: { packaging: packagingCatalog.map((p) => ({ ...p })),
      formats: Object.entries(packingFormats).map(([code, f]) => ({ code, format: f.format, perUnitLabel: f.perUnitLabel, packaging: [...f.packaging] })), campaignTypes: marketing.campaignTypes.map((c) => ({ ...c })), kByLevel: marketing.kByLevel },
  };
}

export { D };
