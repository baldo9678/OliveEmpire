import type { BalanceRegistry } from '@olive/balance/v3522';

/**
 * M07-S02 — CRM e agenti (OE-027), commesse B2B e priorità (OE-028), centro vendita diretta (OE-029). Master §10.
 * Funzioni pure sui parametri del registro; P0-15/16/17 approvati in 3.5.22.9.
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

export interface B2BOrderIn { id: string; priority: number; referenceKey: string; units: number; netPerUnit: number; qMin: number | null; dueAt: number; retailDistrict?: string }
export interface B2BLotIn { id: string; referenceKey: string; free: number; quality: number; expiresAt: number | null; retailDistrict?: string }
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
      if ((l.retailDistrict !== undefined && l.retailDistrict !== o.retailDistrict) || l.referenceKey !== o.referenceKey || (o.qMin !== null && l.quality < o.qMin) || (l.expiresAt !== null && l.expiresAt <= o.dueAt)) continue;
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

// ================================================================================================ 3.5.22.9
// P0-15, P0-16, P0-17, MIG-DISC-26 e termini d'incasso approvati dal proprietario (2026-12-07).

export type SizeClass = 'small' | 'medium' | 'large';
export const SIZE_CLASSES: readonly SizeClass[] = ['small', 'medium', 'large'];

/** Canale commerciale di ciascun tipo di cliente (tabella P0-15 approvata). I privati: vendita diretta ed e-commerce. */
export const CUSTOMER_CHANNEL: Record<string, string> = {
  Privato: 'diretta', Gastronomia: 'HoReCa', Ristorante: 'HoReCa', Bar: 'HoReCa', Hotel: 'HoReCa',
  Grossista: 'grossista', Distributore: 'distributore', GDO: 'GDO', 'Private label': 'private_label',
};

/** Quote piccolo/medio/grande approvate (`commercial.customer_size_distribution`); somma 1 verificata. */
export function sizeShares(reg: BalanceRegistry, type: string): [number, number, number] {
  const s = reg.param<Record<string, number[]>>('commercial.customer_size_distribution')[type];
  if (!s || s.length !== 3) throw new Error(`Quote di taglia non definite per ${type}`);
  if (Math.abs(s[0]! + s[1]! + s[2]! - 1) > 1e-9) throw new Error(`Quote di taglia di ${type} non sommano a 1`);
  return [s[0]!, s[1]!, s[2]!];
}
/** Clienti interi per taglia con il metodo dei resti maggiori: la somma coincide sempre con il bacino del tipo. */
export function sizeCounts(reg: BalanceRegistry, type: string, n: number): Record<SizeClass, number> {
  const sh = sizeShares(reg, type); const raw = sh.map((x) => n * x); const c = raw.map((r) => Math.floor(r + 1e-9));
  const order = [0, 1, 2].sort((a, b) => (raw[b]! - c[b]!) - (raw[a]! - c[a]!) || a - b);
  for (let k = 0, left = n - c.reduce((a, b) => a + b, 0); k < left; k++) c[order[k]!]! += 1;
  return { small: c[0]!, medium: c[1]!, large: c[2]! };
}
/**
 * Assegnazione deterministica e persistente della taglia ai clienti individuali: permutazione stabile per hash del
 * seed del mondo, del distretto, del tipo e dell'ordinale. Stesso seed → stessa assegnazione; seed diversi → diversa.
 */
export function assignSizes(seed: string, districtId: string, type: string, counts: Record<SizeClass, number>, hash: (k: string) => number): SizeClass[] {
  const n = counts.small + counts.medium + counts.large;
  const order = Array.from({ length: n }, (_, i) => i).sort((a, b) => hash(`${seed}:${districtId}:${type}:${a}`) - hash(`${seed}:${districtId}:${type}:${b}`) || a - b);
  const sizes: SizeClass[] = new Array(n);
  order.forEach((ordinal, k) => { sizes[ordinal] = k < counts.small ? 'small' : k < counts.small + counts.medium ? 'medium' : 'large'; });
  return sizes;
}
/** Fabbisogno annuo per taglia (`commercial.client_needs`): olio in L, olive da mensa in kg (null se non previsto). */
export function customerNeeds(reg: BalanceRegistry, type: string, size: SizeClass): { oilL: number | null; tableKg: number | null } {
  const n = reg.param<Array<{ type: string; oil_L: number[] | null; table_kg: number[] | null }>>('commercial.client_needs').find((x) => x.type === type);
  if (!n) throw new Error(`Fabbisogni non definiti per ${type}`);
  const i = SIZE_CLASSES.indexOf(size);
  return { oilL: n.oil_L ? n.oil_L[i]! : null, tableKg: n.table_kg ? n.table_kg[i]! : null };
}

/** Termine d'incasso del canale in ore reali: giorni simulati convertiti una sola volta (`biological_days`, `season_real_h`). */
export function paymentTermRealH(reg: BalanceRegistry, channel: string): number {
  const d = reg.param<Record<string, number>>('commercial.payment_terms_sim_days')[channel];
  if (d === undefined) throw new Error(`Termine d'incasso non definito per il canale ${channel}`);
  return (d * reg.param<number>('clock.season_real_h')) / reg.param<number>('clock.biological_days');
}

/**
 * Commissione commerciale di canale (DEC-124): aliquota approvata `packaging.commission`, HoReCa su `HoReCa_agent`
 * (stessa corrispondenza del catalogo). Nessuna aliquota inventata: canale assente → errore.
 */
export function channelCommissionRate(reg: BalanceRegistry, channel: string): number {
  const rates = reg.param<Record<string, number>>('packaging.commission');
  const r = rates[channel === 'HoReCa' ? 'HoReCa_agent' : channel];
  if (r === undefined) throw new Error(`Commissione di canale non definita per ${channel}`);
  return r;
}

/** Durata di costruzione del centro vendita in ore reali (MIG-DISC-26): nessuna ulteriore compressione. */
export function retailBuildRealH(reg: BalanceRegistry): number { return reg.param<number>('commercial.retail.build_real_h'); }
/**
 * Vita di ammortamento del centro vendita: edifici (`property.life_building_annate`) su sede di proprietà; su sede in
 * affitto (P0-17, variante A) entro la durata residua del contratto, dall'annata di attivazione alla fine contrattuale.
 */
export function retailLifeAnnate(reg: BalanceRegistry, tenure: 'owned' | 'rented', lease: { endSeasonNo: number } | null, activationSeason: number): number {
  if (tenure === 'owned') return reg.param<number>('property.life_building_annate');
  if (!lease) throw new Error('Contratto di locazione mancante');
  return Math.max(1, lease.endSeasonNo - activationSeason + 1);
}
/** Gruppo di aggregazione B2B (Master §10): SKU, canale, territorio, qualità minima e contratto compatibili. */
export function aggregationGroup(o: { referenceKey: string; channel: string; districtId: string; qMin: number | null; contract: string }): string {
  return [o.referenceKey, o.channel, o.districtId, o.qMin ?? '-', o.contract].join('#');
}
/**
 * Bacino del distretto derivato dai dati elementari approvati (clienti per tipo × quote di taglia → clienti interi ×
 * fabbisogni): nessun totale introdotto come costante. Stessi numeri della generazione persistente.
 */
export function districtPoolTotals(reg: BalanceRegistry) {
  const pool = reg.param<Record<string, number>>('commercial.pool_per_district');
  const types = Object.entries(pool).map(([type, n]) => {
    const counts = sizeCounts(reg, type, n);
    const needs = SIZE_CLASSES.map((s) => customerNeeds(reg, type, s));
    const oilL = SIZE_CLASSES.reduce((a, s, k) => a + counts[s] * (needs[k]!.oilL ?? 0), 0);
    const tableKg = SIZE_CLASSES.reduce((a, s, k) => a + counts[s] * (needs[k]!.tableKg ?? 0), 0);
    return { type, customers: n, shares: sizeShares(reg, type), counts, needs, oilL, tableKg, channel: CUSTOMER_CHANNEL[type] ?? null };
  });
  return { types, customers: types.reduce((a, t) => a + t.customers, 0), oilL: types.reduce((a, t) => a + t.oilL, 0), tableKg: types.reduce((a, t) => a + t.tableKg, 0) };
}

// ================================================================================================ M07-S03
// Fiere e stand (OE-082), certificazioni BIO/DOP (OE-083) e commerciali astratte (OE-084). Solo parametri del registro.
export interface Fair { name: string; period_annate: number; prospect_range: [number, number] | null; stand_eur: number[] }
export function fairs(reg: BalanceRegistry): Fair[] { return reg.param<Fair[]>('commercial.fairs'); }
/** Preventivo di uno stand: costo, prospect stimati (intervallo × fattore dello stand), conversione relativa. Nessun ordine garantito. */
export function fairQuote(reg: BalanceRegistry, fairName: string, tier: number) {
  const f = fairs(reg).find((x) => x.name === fairName);
  if (!f) throw new Error(`Fiera inesistente: ${fairName}`);
  const factor = reg.param<number[]>('commercial.stand_prospect_factor'); const conv = reg.param<number[]>('commercial.stand_conversion_relative');
  if (!Number.isInteger(tier) || tier < 1 || tier > f.stand_eur.length) throw new Error(`Stand fuori da 1…${f.stand_eur.length}`);
  const k = tier - 1;
  return { fair: f.name, periodAnnate: f.period_annate, tier, standEur: f.stand_eur[k]!, prospectFactor: factor[k]!, conversionRelative: conv[k]!,
    // M12-B09 F4 approvata: prospect = min + (max − min) × (fattore − 1)/6, interi, nell'intervallo del registro
    prospects: f.prospect_range ? (() => { const n = Math.min(f.prospect_range[1], Math.max(f.prospect_range[0], Math.round(f.prospect_range[0] + ((f.prospect_range[1] - f.prospect_range[0]) * (factor[k]! - 1)) / 6))); return { min: n, max: n, planned: n }; })() : null };
}
/** BIO: conversione in annate, costo iniziale e annuale per appezzamento (fisso + per ettaro). */
export function bioQuote(reg: BalanceRegistry, ha: number) {
  const b = reg.param<{ conversion_annate: number; agri_initial_fixed: number; agri_initial_per_ha: number; agri_annual_fixed: number; agri_annual_per_ha: number }>('commercial.certifications.bio');
  return { conversionAnnate: b.conversion_annate, initialEur: b.agri_initial_fixed + b.agri_initial_per_ha * ha, annualEur: b.agri_annual_fixed + b.agri_annual_per_ha * ha };
}
/** DOP: requisiti verificabili dal registro (Q minima, reputazione minima, annate produttive, storico qualità); blend esclusi. */
export function dopCheck(reg: BalanceRegistry, s: { productiveAnnate: number; qualityLookback: number[]; rep: number; blend: boolean; ha: number }) {
  const d = reg.param<{ min_q: number; min_rep: number; productive_annate: number; quality_lookback_annate: number; agri_initial: number; agri_annual_fixed: number; agri_annual_per_ha: number; industrial_initial: number; industrial_annual: number }>('commercial.certifications.dop');
  const reasons: string[] = [];
  if (s.blend) reasons.push('Blend esclusi dalla DOP');
  if (s.productiveAnnate < d.productive_annate) reasons.push(`Annate produttive ${s.productiveAnnate} < ${d.productive_annate}`);
  if (s.qualityLookback.length < d.quality_lookback_annate) reasons.push(`Storico qualità di ${s.qualityLookback.length} annate < ${d.quality_lookback_annate}`);
  else if (s.qualityLookback.some((q) => q < d.min_q)) reasons.push(`Qualità sotto ${d.min_q} in almeno un’annata dello storico`);
  if (s.rep < d.min_rep) reasons.push(`Reputazione ${s.rep} < ${d.min_rep}`);
  return { reasons, minQ: d.min_q, minRep: d.min_rep, productiveAnnate: d.productive_annate, lookbackAnnate: d.quality_lookback_annate,
    agriInitialEur: d.agri_initial, agriAnnualEur: d.agri_annual_fixed + d.agri_annual_per_ha * s.ha, industrialInitialEur: d.industrial_initial, industrialAnnualEur: d.industrial_annual };
}
/** Certificazioni commerciali astratte di gioco (`commercial.certifications.abstract`): nomi, costi e accesso dal registro. */
export function abstractCertifications(reg: BalanceRegistry) {
  return reg.param<Array<Record<string, string | number>>>('commercial.certifications.abstract').map((c) => ({
    name: String(c['Certificazione astratta di gioco']), activationEur: Number(c['Attivazione €']), maintenanceEurAnnata: Number(c['Mantenimento €/annata']), access: String(c['Accesso']) }));
}
