/** Read-only operational groups. A group is NOT a lot and must never be passed as a lot ID. */
export function canonicalKey(value: unknown): string {
  const normal = (v: unknown): unknown => {
    if (v instanceof Date) return v.toISOString();
    if (Array.isArray(v)) return v.map(normal);
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).sort(([a], [b]) => a.localeCompare(b)).map(([k, x]) => [k, normal(x)]));
    return v ?? null;
  };
  return JSON.stringify(normal(value));
}
// Numeric DB values have fixed scale. Sum with integers, not binary floating point.
function scaled(value: string | number, places: number): bigint {
  const s = typeof value === 'number' ? value.toFixed(places) : value;
  const m = /^(\d+)(?:\.(\d+))?$/.exec(s);
  if (!m || (m[2]?.length ?? 0) > places) throw new Error(`Invalid operational group amount: ${s}`);
  return BigInt(m[1]!) * 10n ** BigInt(places) + BigInt((m[2] ?? '').padEnd(places, '0') || '0');
}
function decimal(v: bigint, places: number): string {
  const s = v.toString().padStart(places + 1, '0');
  return `${s.slice(0, -places)}.${s.slice(-places)}`;
}
export interface OperationalRow { id: string; key: unknown; quantity: string | number; available: string | number; value: string | number; quality?: number | null }
export function operationalGroups(rows: OperationalRow[]) {
  const map = new Map<string, { ids: string[]; quantity: bigint; available: bigint; value: bigint; minQ: number | null; maxQ: number | null }>();
  const seen = new Set<string>();
  for (const r of rows) {
    if (seen.has(r.id)) throw new Error(`Duplicate operational row: ${r.id}`);
    seen.add(r.id);
    const k = canonicalKey(r.key); const q = scaled(r.quantity, 6), a = scaled(r.available, 6), v = scaled(r.value, 4);
    if (a > q) throw new Error(`Availability exceeds quantity: ${r.id}`);
    const g = map.get(k) ?? { ids: [], quantity: 0n, available: 0n, value: 0n, minQ: null, maxQ: null };
    g.ids.push(r.id); g.quantity += q; g.available += a; g.value += v;
    if (r.quality != null && Number.isFinite(r.quality)) { g.minQ = Math.min(g.minQ ?? r.quality, r.quality); g.maxQ = Math.max(g.maxQ ?? r.quality, r.quality); }
    map.set(k, g);
  }
  return [...map.entries()].map(([key, g]) => ({ key, lotIds: g.ids, count: g.ids.length, quantity: decimal(g.quantity, 6), available: decimal(g.available, 6), bookValueEur: decimal(g.value, 4), minQ: g.minQ, maxQ: g.maxQ }));
}

/** Physical consolidation is stricter than a display group. This key is only used for outputs from one completed campaign. */
export interface CampaignComponentKey {
  lotId: string; locationId: string; cultivar: string | null; harvestSeason: number | null; category: string | null;
  originRegionId: string | null; method: string; qSnapshot: number; extCost: string; extUnitCost: string;
  attributes: { tech?: string; maturity?: unknown; calibre?: string; [key: string]: unknown };
}
export function campaignConsolidationKey(c: CampaignComponentKey): string {
  const a = c.attributes;
  // Only fully traced own-harvest components with no external cost. Exact equality, not a weighted-Q blend.
  const compatible = c.method !== 'CA' && scaled(c.extCost,4) === 0n && scaled(c.extUnitCost,10) === 0n &&
    !!c.cultivar && c.harvestSeason !== null && !!c.category && Number.isFinite(c.qSnapshot) &&
    !!a.tech && !!a.maturity && !!a.calibre && !!a.districtId && !!a.plotId && !!a.passId &&
    a.origin !== 'npc_purchase' && !a.fixture;
  // Only provenance identifiers and the CR completion timestamp may differ. Their original records
  // remain reachable through lot_lineage and ind_jobs. Quality at campaign start is compared exactly above;
  // all other attributes (including unknown material attributes) remain significant.
  const { plotId: _plot, passId: _pass, lineage: _lineage, jobId: _job, sortedAt: _sorted, ...materialAttributes } = a;
  return canonicalKey(compatible ? ['merge',c.locationId,c.cultivar,c.harvestSeason,c.category,c.originRegionId,c.method,c.qSnapshot,materialAttributes] : ['single',c.lotId]);
}
