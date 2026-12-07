import type { BalanceRegistry } from '@olive/balance/v3522';

/**
 * M07-S02 — CRM e agenti (OE-027), commesse B2B e priorità (OE-028), centro vendita diretta (OE-029). Master §10.
 * Funzioni pure sui parametri del registro; nessun parametro sospeso usato (P0-15/16/17 restano bloccanti a valle).
 */

// ------------------------------------------------------------------------------------------------ uffici e CRM
/** Capienza CRM dell'ufficio di livello `level` (1…n): clienti B2B e prospect (`property.office_*_capacity`). */
export function officeCrmCapacity(reg: BalanceRegistry, level: number): { clients: number; prospects: number } {
  const c = reg.param<number[]>('property.office_client_capacity'); const p = reg.param<number[]>('property.office_prospect_capacity');
  if (!Number.isInteger(level) || level < 1 || level > c.length || level > p.length) throw new Error(`Livello ufficio ${level} fuori da 1…${Math.min(c.length, p.length)}`);
  return { clients: c[level - 1]!, prospects: p[level - 1]! };
}

export interface AgentType { type: string; fixed_eur_annate: number; commission: number; prospects_annate: number; conversion: number }
export function agentTypes(reg: BalanceRegistry): AgentType[] { return reg.param<AgentType[]>('commercial.agents'); }

/**
 * Verifica di un organico di agenti: costo fisso per annata, prospect per annata e conversione attesa (prospect ×
 * conversione, non ordini garantiti), contro la capienza prospect del CRM. La commissione si applica al valore incassato.
 */
export function agentPlan(reg: BalanceRegistry, staff: Array<{ type: string; count: number }>, crm: { prospectCapacity: number; prospectsInCrm: number }) {
  const types = agentTypes(reg);
  const lines = staff.filter((s) => s.count > 0).map((s) => {
    const t = types.find((x) => x.type === s.type);
    if (!t) throw new Error(`Agente non previsto: ${s.type}`);
    if (!Number.isInteger(s.count) || s.count < 0) throw new Error('Numero di agenti non valido');
    return { type: t.type, count: s.count, fixedEurAnnata: t.fixed_eur_annate * s.count, commission: t.commission, prospectsAnnata: t.prospects_annate * s.count, expectedConversions: t.prospects_annate * s.count * t.conversion };
  });
  const prospects = lines.reduce((a, l) => a + l.prospectsAnnata, 0);
  const free = Math.max(0, crm.prospectCapacity - crm.prospectsInCrm);
  return { lines, fixedEurAnnata: lines.reduce((a, l) => a + l.fixedEurAnnata, 0), prospectsAnnata: prospects, expectedConversions: lines.reduce((a, l) => a + l.expectedConversions, 0),
    prospectCapacityFree: free, withinCapacity: prospects <= free };
}

// ------------------------------------------------------------------------------------------------ B2B
/**
 * Penalità di ritardo (Master §10): scaglioni `commercial.b2b_penalty` (frazione del valore dell'ordine) non sommati per
 * lo stesso evento → si applica lo scaglione più alto raggiunto; il fallimento (`b2b_failure_penalty`) sostituisce gli
 * scaglioni. Nessuna penalità prima della scadenza né per il rifiuto in accettazione.
 */
export function b2bPenaltyFraction(reg: BalanceRegistry, delayH: number, failed = false): number {
  if (failed) return reg.param<number>('commercial.b2b_failure_penalty');
  if (!(delayH > 0)) return 0;
  const tiers = [...reg.param<Array<{ after_h: number; fraction: number }>>('commercial.b2b_penalty')].sort((a, b) => a.after_h - b.after_h);
  let f = 0;
  for (const t of tiers) if (delayH >= t.after_h) f = t.fraction;
  return f;
}

export interface B2BOrderIn { id: string; priority: number; referenceKey: string; units: number; netPerUnit: number; qMin: number | null; dueAt: number }
export interface B2BLotIn { id: string; referenceKey: string; free: number; quality: number; expiresAt: number | null }
/**
 * Allocazione deterministica dell'output alle commesse accettate (Master §10): in ordine di priorità, ogni ordine prende
 * dai lotti compatibili (stessa referenza, qualità ≥ Qmin, non in scadenza prima della consegna) solo confezioni intere,
 * nell'ordine dei lotti ricevuto; gli ordini incompatibili si saltano senza bloccare gli altri. Nessun lotto è
 * assegnato oltre la quantità libera; nessun ordine oltre la quantità richiesta.
 */
export function allocateB2B(orders: B2BOrderIn[], lots: B2BLotIn[]): { assignments: Array<{ orderId: string; lotId: string; units: number; quantity: number }>; coverage: Record<string, number> } {
  const free = new Map(lots.map((l) => [l.id, l.free]));
  const assignments: Array<{ orderId: string; lotId: string; units: number; quantity: number }> = [];
  const coverage: Record<string, number> = {};
  for (const o of [...orders].sort((a, b) => a.priority - b.priority)) {
    let need = o.units; coverage[o.id] = 0;
    for (const l of lots) {
      if (need <= 0) break;
      if (l.referenceKey !== o.referenceKey || (o.qMin !== null && l.quality < o.qMin) || (l.expiresAt !== null && l.expiresAt <= o.dueAt)) continue;
      const units = Math.min(need, Math.floor((free.get(l.id)! + 1e-9) / o.netPerUnit));
      if (units <= 0) continue;
      const quantity = Number((units * o.netPerUnit).toFixed(6));
      free.set(l.id, free.get(l.id)! - quantity);
      assignments.push({ orderId: o.id, lotId: l.id, units, quantity });
      need -= units; coverage[o.id] = (coverage[o.id] ?? 0) + units;
    }
  }
  return { assignments, coverage };
}

// ------------------------------------------------------------------------------------------------ retail
export interface RetailLevel { level: number; areaM2: number; capexEur: number; stockPallet: number; throughputPalletAnnata: number; opexEurAnnata: number }
export function retailLevels(reg: BalanceRegistry): RetailLevel[] {
  const r = (k: string) => reg.param<number[]>(`commercial.retail.${k}`);
  const area = r('area_m2'); const capex = r('capex'); const stock = r('stock_pallet'); const thr = r('throughput_pallet_annate'); const opex = r('opex_annate');
  return area.map((a, i) => ({ level: i + 1, areaM2: a, capexEur: capex[i]!, stockPallet: stock[i]!, throughputPalletAnnata: thr[i]!, opexEurAnnata: opex[i]! }));
}
/** `R = prezzo/riferimento NPC`; R ≤ 1 → min(max_demand_multiplier, R^-discount_elasticity), altrimenti R^-premium_elasticity. */
export function retailDemandMultiplier(reg: BalanceRegistry, playerPrice: number, npcReference: number): number {
  if (!(playerPrice > 0)) throw new Error('Prezzo positivo obbligatorio');
  if (!(npcReference > 0)) throw new Error('Riferimento NPC non disponibile');
  const R = playerPrice / npcReference;
  const p = (k: string) => reg.param<number>(`commercial.retail.${k}`);
  return R <= 1 ? Math.min(p('max_demand_multiplier'), R ** -p('discount_elasticity')) : R ** -p('premium_elasticity');
}
/**
 * Ripartizione della capacità del tick tra SKU (Master §10): proporzionale alla domanda servibile (min tra domanda del
 * tick e stock), frazioni di unità riportate fino all'unità vendibile, nessun arretrato di domanda persa (la frazione si
 * azzera se lo SKU è senza stock o domanda). Restituisce unità vendute intere e nuovo riporto per SKU.
 */
export function retailTickAllocation(items: Array<{ sku: string; demandUnits: number; stockUnits: number; carry: number }>, capacityUnits: number) {
  const servable = items.map((i) => Math.max(0, Math.min(i.demandUnits, i.stockUnits)));
  const tot = servable.reduce((a, b) => a + b, 0);
  const scale = tot > capacityUnits && tot > 0 ? capacityUnits / tot : 1;
  return items.map((it, k) => {
    if (servable[k]! <= 0) return { sku: it.sku, sold: 0, carry: 0 };
    const x = servable[k]! * scale + it.carry;
    const sold = Math.min(Math.floor(x + 1e-9), it.stockUnits);
    return { sku: it.sku, sold, carry: sold === it.stockUnits ? 0 : Math.max(0, Math.min(0.999999, x - sold)) };
  });
}
