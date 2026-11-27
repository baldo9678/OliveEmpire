/**
 * v3.5.5 — motore puro del nuovo modello d'investimento: prezzo marginale esponenziale per categoria fondiaria (§5) e per
 * famiglia di linee a capacità equivalente (§6.5), preventivi sequenziali multi-unità, rinnovo (§3), resa per età (§2.3),
 * costi amministrativi progressivi e C-level (§11). Nessun accesso al database; parametri in `@olive/balance` (`v355`).
 * Prezzi in Decimal: il moltiplicatore non si plafona (§5) e non va mai in overflow.
 */
import { v355 } from '@olive/balance';
import { D, roundCent, type Decimal, type DecimalLike } from './money';

type Tech = v355.Tech;

const interpNodes = (nodes: ReadonlyArray<readonly [number, number]>, x: number) => {
  if (x <= nodes[0]![0]) return nodes[0]![1];
  for (let i = 1; i < nodes.length; i++) {
    const [x1, y1] = nodes[i]!; const [x0, y0] = nodes[i - 1]!;
    if (x <= x1) return y0 + (y1 - y0) * (x - x0) / (x1 - x0);
  }
  return nodes[nodes.length - 1]![1];
};

// ------------------------------------------------------------------ §5 terra
/** `M_land = exp(k × count^α)`; count = acquisti d'espansione già conclusi della stessa categoria (primo acquisto: 0 → 1). */
export function landMultiplier(count: number): Decimal {
  const { k, alpha } = v355.landMarket.curve;
  if (count <= 0) return D(1);
  return D(k).times(D(count).pow(alpha)).exp();
}

export interface LandQuoteLine { categoryId: string; count: number; physical: Decimal; multiplier: Decimal; premium: Decimal; npcPrice: Decimal; fee: Decimal; total: Decimal }

/**
 * Preventivo NPC di una categoria: prezzo fisico (base × fattori dell'offerta) × M, più onere 2% sul prezzo NPC. Il premio
 * (`npcPrice − physical`) è costo d'acquisizione non recuperabile e non entra nelle garanzie.
 */
export function landQuote(categoryId: string, count: number, physicalTotal?: DecimalLike): LandQuoteLine {
  const cat = v355.landCategoryById.get(categoryId);
  if (!cat) throw new Error(`Categoria fondiaria sconosciuta: ${categoryId}`);
  const physical = roundCent(physicalTotal ?? cat.baseTotal);
  const multiplier = landMultiplier(count);
  const npcPrice = roundCent(physical.times(multiplier));
  const fee = roundCent(npcPrice.times(v355.landMarket.acquisitionFee));
  return { categoryId, count, physical, multiplier, premium: npcPrice.minus(physical), npcPrice, fee, total: npcPrice.plus(fee) };
}

/** Multi-acquisto: ogni unità al prezzo marginale del proprio contatore, in sequenza (§5); mai il prezzo del primo per tutte. */
export function sequentialLandQuote(categoryId: string, startCount: number, units: number, physicalTotal?: DecimalLike) {
  const lines = Array.from({ length: units }, (_, i) => landQuote(categoryId, startCount + i, physicalTotal));
  return { lines, total: lines.reduce((s, l) => s.plus(l.total), D(0)), endCount: startCount + units };
}

/** §4.1 (I): prezzo fisico per ettaro `7500 × F_land + (base − 7500) × F_bio`, F_land = clamp(√(fertilità × acqua × pendenza)). */
export function physicalPricePerHa(basePerHa: number, f: { fertility: number; water: number; slope: number }, bio: string = 'good') {
  const [lo, hi] = v355.landMarket.fLandClamp;
  const fLand = Math.min(hi, Math.max(lo, Math.sqrt(f.fertility * f.water * f.slope)));
  const fBio = v355.landMarket.fBio[bio] ?? 1;
  const land = v355.landMarket.physicalLandPerHa;
  return D(land).times(fLand).plus(D(basePerHa - land).times(fBio));
}

/** §3: rinnovo dell'impianto sugli ettari posseduti — €/ha × fattore varietale, durata 2 h ogni 10 ha (arrotondata per eccesso). */
export function renewalQuote(cultivar: string, tech: Tech, hectares: number) {
  const factor = v355.renewal.factor[cultivar];
  if (factor === undefined) throw new Error(`Cultivar senza fattore di rinnovo: ${cultivar}`);
  if (!v355.combinations.some((c) => c.cultivar === cultivar && c.tech === tech)) throw new Error(`Combinazione non ammessa: ${cultivar} ${tech}`);
  const perHa = D(v355.renewal.basePerHa[tech]).times(factor);
  return { perHa, total: roundCent(perHa.times(hectares)), hours: Math.ceil(hectares / 10) * v355.renewal.hoursPer10Ha, restartAge: v355.renewal.restartAge };
}

/** §2.3: frazione della resa adulta per età e tecnologia (nodi lineari); resa = kg/ha T × moltiplicatore tecnologia × frazione. */
export const yieldFraction = (tech: Tech, age: number) => interpNodes(v355.yieldCurve[tech], age);
export function yieldPerHa(cultivar: string, tech: Tech, age: number) {
  const c = v355.cultivarTable.find((x) => x.code === cultivar);
  if (!c) throw new Error(`Cultivar sconosciuta: ${cultivar}`);
  return c.traditionalKgHa * v355.techProfile[tech].adultYieldMultiplier * yieldFraction(tech, age);
}
export const healthRiskMultiplier = (age: number) => v355.healthAgeRisk.find(([max]) => age <= max)![1];

// ------------------------------------------------------------------ §6.5 linee
/** `M_ind = exp(k × effective_count^α)`. */
export function industrialMultiplier(effectiveCount: number): Decimal {
  const { k, alpha } = v355.industrialMarket.curve;
  if (effectiveCount <= 0) return D(1);
  return D(k).times(D(effectiveCount).pow(alpha)).exp();
}
/** effective_count = capacità nominale cumulata della famiglia ÷ capacità nominale della linea richiesta (§6.5 I). */
export const effectiveCount = (cumulativeCapacity: number, requestedCapacity: number) => requestedCapacity > 0 ? cumulativeCapacity / requestedCapacity : 0;

/** Preventivo di una linea: prezzo base × M_ind sul registro di famiglia; il premio non entra in manutenzione né in garanzia. */
export function lineQuote(sku: string, familyCumulativeCapacity: number) {
  const l = v355.lineBySku.get(sku);
  if (!l) throw new Error(`Linea sconosciuta: ${sku}`);
  const count = effectiveCount(familyCumulativeCapacity, l.capacity);
  const multiplier = industrialMultiplier(count);
  const price = roundCent(D(l.price).times(multiplier));
  return { sku, family: l.family, size: l.size, effectiveCount: count, multiplier, base: D(l.price), premium: price.minus(l.price), price, cumulativeAfter: familyCumulativeCapacity + l.capacity };
}
/** Multi-unità: la capacità cumulata cresce a ogni unità (§6.5). */
export function sequentialLineQuote(sku: string, familyCumulativeCapacity: number, units: number) {
  const lines: ReturnType<typeof lineQuote>[] = [];
  let cum = familyCumulativeCapacity;
  for (let i = 0; i < units; i++) { const q = lineQuote(sku, cum); lines.push(q); cum = q.cumulativeAfter; }
  return { lines, total: lines.reduce((s, q) => s.plus(q.price), D(0)), cumulativeAfter: cum };
}
/** §6.3: capacità equivalente t/h di una linea (batch: statico ÷ ciclo; solo benchmark). */
export function lineEquivalentTonsPerHour(sku: string) {
  const l = v355.lineBySku.get(sku)!;
  if (l.family === 'ST') return v355.lineIntake.stPayloadTons[l.size] / 2;
  return l.cycleHours ? l.capacity / l.cycleHours / 1000 : l.capacity / 1000;
}
/**
 * v3.5.9 §2 — capacità annua di una linea: fisica e operativa (× utilizzo, una sola volta), con il vincolo che la limita.
 * Batch: cicli interi `floor(168 / ciclo)` × kg/ciclo, ma mai oltre il ricevimento del fresco nella finestra di raccolta.
 */
export function lineAnnualCapacity(sku: string) {
  const l = v355.lineBySku.get(sku);
  if (!l) throw new Error(`Linea sconosciuta: ${sku}`);
  const c = v355.annualCapacity;
  let physical: number; let limitedBy: 'cycles' | 'receiving' | 'hours';
  if (v355.lineFamilies[l.family].kind === 'batch') {
    const cycles = l.capacity * Math.floor(c.seasonHours / l.cycleHours!);
    const receiving = v355.lineIntake.freshTonsPerHour[l.size] * 1000 * c.receivingWindowHours;
    physical = Math.min(cycles, receiving);
    limitedBy = receiving < cycles ? 'receiving' : 'cycles';
  } else {
    physical = l.capacity * c.continuousHours;
    limitedBy = 'hours';
  }
  return { sku, physical, operational: physical * c.utilisation, limitedBy };
}
/** §6.3: capacità netta del confezionamento per formato: `min(rate_ref, unit_rate × netto_per_unità)`, unit_rate = rate_ref ÷ 1. */
export const packagingNetRate = (rateRef: number, netPerUnit: number) => Math.min(rateRef, rateRef * netPerUnit);

// ------------------------------------------------------------------ §11 amministrazione
/** Costo variabile sul fatturato esterno annuo, aliquote marginali progressive. */
export function adminVariable(revenue: number) {
  let prev = 0; let cost = 0;
  for (const [cap, rate] of v355.admin.brackets) {
    if (revenue <= prev) break;
    cost += (Math.min(revenue, cap) - prev) * rate;
    prev = cap;
  }
  return cost;
}
/** Costo amministrativo netto: fisso + bucket per ruolo ridotti dal dirigente assunto + stipendi (§11). */
export function adminCost(i: { revenue: number; sites: number; extraCountries: number; executives?: Partial<Record<string, string>> }) {
  const variable = adminVariable(i.revenue);
  const fixed = v355.admin.fixedPerSeason + v355.admin.perSite * i.sites + v355.admin.perExtraCountry * i.extraCountries;
  let buckets = 0; let salaries = 0; let savings = 0;
  for (const [role, share] of Object.entries(v355.admin.roles)) {
    const bucket = variable * share;
    const lvl = i.executives?.[role] ? v355.admin.levels[i.executives[role]!] : undefined;
    const saving = lvl ? bucket * lvl.reduction : 0;
    buckets += bucket - saving; savings += saving; salaries += lvl?.salary ?? 0;
  }
  return { variable, fixed, buckets, savings, salaries, total: fixed + buckets + salaries };
}
