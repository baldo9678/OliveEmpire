/** Read-only grouping, never an authorization or physical merge. */
export interface ContainerGroupIdentity {
  id: string; siteId: string; formatId: string; status?: string; ownership?: string;
  product?: string | null; cultivar?: string | null; category?: string | null; harvestSeason?: number | null;
  unit?: string | null; expiresAt?: string | null; method?: unknown; maturity?: unknown; calibre?: unknown;
  cls?: unknown; blend?: boolean; wip?: boolean; reserved?: number;
}
export function containerGroupKey(c: ContainerGroupIdentity): string {
  return JSON.stringify([c.siteId,c.formatId,c.status,c.ownership,c.product,c.cultivar,c.category,c.harvestSeason,c.unit,c.expiresAt,c.method,c.maturity,c.calibre,c.cls,c.blend ? c.id : null,c.wip, (c.reserved ?? 0) > 0]);
}
export function groupRows<T>(rows: readonly T[], keyOf: (row: T) => string): Map<string,T[]> {
  const out = new Map<string,T[]>();
  for (const row of rows) { const key = keyOf(row); const group = out.get(key) ?? []; group.push(row); out.set(key,group); }
  return out;
}
export const CONTAINER_BATCH_LIMIT = 200;
