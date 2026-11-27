/**
 * v3.5.3 — motore puro (nessun I/O) per le regole dell'aggiornamento consolidato (sostituisce l'addendum parte 1).
 * Ogni funzione legge i parametri B dalla configurazione versionata `@olive/balance` (v353.ts), così le
 * simulazioni possono ritararli senza toccare il codice. I servizi del database usano queste funzioni.
 */
import {
  achievements, bank, cultivarHomeRegions, cultivarRules, cultivars as cultivarCatalog, marketShares, regions as regionCatalog, customerPayment, fairs, freshDecay, landPrices, maintenance, marketingV353 as marketing, landReserve, structuralMarket, oilQualityCurve,
  oilRetention168h, orders, orchardHealth, plantingRules, tableShelfLife,
} from '@olive/balance';
import { uniform as hashUnit } from './rng';
import { ageFactor } from './agriculture';

const interp = (pts: ReadonlyArray<readonly [number, number]>, x: number) => {
  if (x <= pts[0]![0]) return pts[0]![1];
  for (let i = 1; i < pts.length; i++) {
    const [x1, y1] = pts[i]!; const [x0, y0] = pts[i - 1]!;
    if (x <= x1) return x1 === x0 ? y1 : y0 + (y1 - y0) * (x - x0) / (x1 - x0);
  }
  return pts[pts.length - 1]![1];
};
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));

// ------------------------------------------------------------------ §2 fresco
export type FreshEnv = 'ordinary' | 'refrigerated';
/** Q_next = Q_prev · exp(−k · mult · ore). R: nessun recupero, una sola applicazione per segmento. */
export function decayFresh(q: number, hours: number, env: FreshEnv, method = 'manual') {
  const k = freshDecay.kPerHour[env]!; const m = freshDecay.damageMultiplier[method] ?? 1;
  return q * Math.exp(-k * m * Math.max(0, hours));
}
/** Decadimento segmentato su più ambienti (es. 6 h a temperatura ambiente, poi cella). */
export function decayFreshSegments(q: number, segments: Array<{ hours: number; env: FreshEnv }>, method = 'manual') {
  return segments.reduce((acc, s) => decayFresh(acc, s.hours, s.env, method), q);
}
export const coldStorageCost = (tons: number, hours: number) => tons * hours * freshDecay.coldStoragePerTonHour;

// ------------------------------------------------------------------ §2 coda di molitura
export interface QueueLot { id: string; kg: number; q: number; expiresAt?: number; authorizedAt: number }
export interface MillLine { id: string; kgH: number }
/**
 * R: una linea molisce un lotto per volta; più linee in parallelo. Coda esplicita di lotti già presenti e
 * autorizzati (disponibile anche Base); priorità manuale, FEFO o qualità. Restituisce le assegnazioni
 * (inizio/fine) e i lotti in attesa; nessun lotto è assegnato due volte (stock unico).
 */
export function scheduleMilling(lines: MillLine[], queue: QueueLot[], now: number, priority: 'manual' | 'fefo' | 'quality' = 'manual') {
  const ordered = [...queue];
  if (priority === 'fefo') ordered.sort((a, b) => (a.expiresAt ?? Infinity) - (b.expiresAt ?? Infinity));
  if (priority === 'quality') ordered.sort((a, b) => b.q - a.q);
  const free = lines.map((l) => ({ line: l, at: now }));
  const running: Array<{ lot: string; line: string; start: number; end: number }> = [];
  const waiting: string[] = [];
  for (const lot of ordered) {
    free.sort((a, b) => a.at - b.at);
    const slot = free[0]!;
    const start = slot.at; const end = start + lot.kg / slot.line.kgH;
    if (start <= now) running.push({ lot: lot.id, line: slot.line.id, start, end });
    else waiting.push(lot.id);
    slot.at = end;
  }
  return { running, waiting };
}

// ------------------------------------------------------------------ §3 qualità e blend
/** R: Q in uscita ≤ Q in ingresso; la perdita di processo non può essere negativa (nessun bonus). */
export const processOutputQ = (qIn: number, loss = 0) => Math.min(qIn, qIn - Math.max(0, loss));
export const oilValueFactor = (q: number) => (q < 50 ? null : interp(oilQualityCurve, q));
export interface BlendInput { lotId: string; litres: number; q: number; cost: number; composition: Record<string, number>; vintages: Record<string, number>; components?: string[] }
/** Q_blend = Σ L·Q / Σ L; composizione per cultivar e annate ponderata per volume; costo effettivo; lineage anche per blend di blend. */
export function blend(inputs: BlendInput[]) {
  const L = inputs.reduce((s, i) => s + i.litres, 0);
  if (L <= 0) throw new Error('blend vuoto');
  const q = inputs.reduce((s, i) => s + i.litres * i.q, 0) / L;
  const composition: Record<string, number> = {}; const vintages: Record<string, number> = {};
  for (const i of inputs) {
    for (const [c, sh] of Object.entries(i.composition)) composition[c] = (composition[c] ?? 0) + sh * i.litres / L;
    for (const [v, sh] of Object.entries(i.vintages)) vintages[v] = (vintages[v] ?? 0) + sh * i.litres / L;
  }
  const components = [...new Set(inputs.flatMap((i) => [i.lotId, ...(i.components ?? [])]))];
  return { litres: L, q: Math.min(q, Math.max(...inputs.map((i) => i.q))), cost: inputs.reduce((s, i) => s + i.cost, 0), composition, vintages, components };
}
/** Valore sfuso = Σ quota_c · prezzo base cultivar (Q90) × fattore Q × fattore mercato; nessun listino generico in aggiunta. */
export function bulkOilValuePerLitre(composition: Record<string, number>, q: number, marketFactor = 1) {
  const f = oilValueFactor(q);
  if (f === null) return null;
  const base = Object.entries(composition).reduce((s, [c, sh]) => s + sh * (cultivarRules.prices[c]?.evoQ90 ?? 0), 0);
  return base * f * marketFactor;
}

// ------------------------------------------------------------------ §4 rimanenze
export const oilRetention = (q: number, hours: number, storage: keyof typeof oilRetention168h) => q * oilRetention168h[storage] ** (hours / 168);
/** Mese simulato dall'inizio del trattamento (1 mese = 14 h); il confezionamento non lo azzera. */
export const tableMonth = (hoursSinceTreatmentStart: number) => Math.floor(Math.max(0, hoursSinceTreatmentStart) / tableShelfLife.hoursPerMonth) + 1;
/** Sconto età (0–1) o null se oltre la fine vita commerciale. Distinto da Q e prezzo di mercato. */
export function tableAgeDiscount(base: 'do' | 'sv', hoursSinceTreatmentStart: number, formatMonths?: number) {
  const m = tableMonth(hoursSinceTreatmentStart);
  const r = tableShelfLife[base];
  const end = formatMonths !== undefined ? Math.min(r.endMonth, formatMonths) : r.endMonth;
  if (m >= end) return null;
  return Math.max(0, m - r.discountAfterMonth) * tableShelfLife.discountPerMonth;
}

// ------------------------------------------------------------------ §5 banca
export interface CreditBook { structuralResidual: number; fidoGranted: number; restructured: number; reservedDisbursements: number }
export const committedCredit = (b: CreditBook) => b.structuralResidual + b.fidoGranted + b.restructured + b.reservedDisbursements;
/** Headroom = max(0, tetto_rating × E_prudenziale − impegnato). Il fido utilizzato non si somma al fido accordato. */
export const aggregateHeadroom = (rating: string, prudentEquity: number, b: CreditBook) => Math.max(0, (bank.aggregateCap[rating] ?? 0) * Math.max(0, prudentEquity) - committedCredit(b));
/** Formula di prodotto del fido v3.5.2 × fattore rating (limite ulteriore). */
export function fidoProductLimit(i: { machinesNet: number; buildingsNet: number; avgRevenue4: number; equity: number; rating: string }) {
  const f = bank.fidoFormula;
  return (f.m * i.machinesNet + f.i * i.buildingsNet + f.r4 * i.avgRevenue4 + f.e * Math.max(0, i.equity)) * (bank.ratingFactor[i.rating] ?? 0);
}
/** Fido concedibile = minimo fra formula, headroom aggregato e sostenibilità (I: sostenibilità da calibrare, qui un tetto opzionale). */
export const fidoGrantable = (formula: number, headroom: number, sustainability = Infinity) => Math.max(0, Math.min(formula, headroom, sustainability));
/** Interesse semplice sul solo utilizzato: saldo × tasso × secondi / 604.800. */
export const simpleInterest = (used: number, ratePerSeason: number, seconds: number) => Math.max(0, used) * ratePerSeason * seconds / 604800;
export const ratingFromScore = (score: number) => bank.ratingThresholds.find(([t]) => score >= t)![1];
/** Rating: al massimo una classe per annata salvo grave insolvenza. */
export function nextRating(current: string, score: number, severeInsolvency = false) {
  const target = ratingFromScore(score); const order = bank.ratings as readonly string[];
  const ci = order.indexOf(current); const ti = order.indexOf(target);
  if (severeInsolvency) return target;
  return order[ci + Math.sign(ti - ci)] ?? current;
}
/** R: nuovo credito bloccato oltre il tetto; i mutui esistenti restano a scadenza (nessuna accelerazione). */
export const newCreditAllowed = (rating: string, prudentEquity: number, b: CreditBook) => rating !== 'CCC' && committedCredit(b) < (bank.aggregateCap[rating] ?? 0) * Math.max(0, prudentEquity);
/** Penale di estinzione anticipata sul solo capitale anticipato. */
export function prepaymentPenalty(prepaid: number, elapsedShare: number, durationSeasons: number, kind: 'mortgage' | 'leasing' = 'mortgage') {
  const row = bank.prepaymentPenalty.find((r) => elapsedShare >= r.from && elapsedShare < r.to) ?? bank.prepaymentPenalty[bank.prepaymentPenalty.length - 1]!;
  const rate = kind === 'leasing' ? row.leasing : durationSeasons <= 10 ? row.short : row.long;
  return prepaid * rate;
}
/** Vendita di un bene vincolato: saldo e penale alla banca, eccedenza al giocatore (negativa = deficit da integrare). */
export function securedAssetSale(i: { salePrice: number; debt: number; elapsedShare: number; durationSeasons: number; kind?: 'mortgage' | 'leasing' }) {
  const penalty = prepaymentPenalty(i.debt, i.elapsedShare, i.durationSeasons, i.kind);
  return { toBank: i.debt + penalty, penalty, toSeller: i.salePrice - i.debt - penalty };
}
/** Rimborso parziale: penale solo sul capitale anticipato, durata originaria invariata; riduce la rata o la durata residua. */
export function partialRepayment(i: { residual: number; prepaid: number; originalSeasons: number; elapsedSeasons: number; rate: number; mode: 'installment' | 'duration' }) {
  const penalty = prepaymentPenalty(i.prepaid, i.elapsedSeasons / i.originalSeasons, i.originalSeasons);
  const residual = i.residual - i.prepaid;
  const remaining = i.originalSeasons - i.elapsedSeasons;
  const installment = (n: number) => (i.rate === 0 ? residual / n : residual * i.rate / (1 - (1 + i.rate) ** -n));
  if (i.mode === 'installment') return { penalty, residual, originalSeasons: i.originalSeasons, remainingSeasons: remaining, installment: installment(remaining) };
  const oldInstallment = (i.rate === 0 ? i.residual / remaining : i.residual * i.rate / (1 - (1 + i.rate) ** -remaining));
  const n = i.rate === 0 ? Math.ceil(residual / oldInstallment) : Math.ceil(-Math.log(1 - residual * i.rate / oldInstallment) / Math.log(1 + i.rate));
  return { penalty, residual, originalSeasons: i.originalSeasons, remainingSeasons: n, installment: oldInstallment };
}
/** §5.1 R — erogazione finalizzata: va al venditore, la cassa del giocatore cambia solo per l'acconto proprio. */
export function structuralDisbursement(i: { assetKind: string; price: number; prudentValue: number; requested: number; ownCash: number }) {
  const s = bank.structural[i.assetKind];
  if (!s) throw new Error(`bene non finanziabile: ${i.assetKind}`);
  const max = s.ltv * Math.min(i.price, i.prudentValue);
  const loan = Math.min(i.requested, max);
  const downPayment = i.price - loan;
  if (downPayment > i.ownCash) return { ok: false as const, reason: 'ACCONTO_DA_CASSA_PROPRIA' };
  return { ok: true as const, loan, downPayment, toSeller: i.price, playerCashDelta: -downPayment, freeCashFromLoan: 0 };
}
/** Fido (circolante) a scadenza: un solo evento idempotente, capitale + interessi dovuti, nessun rinnovo né anatocismo. */
export function workingCapitalExpiry(state: { principal: number; accrued: number; expiredEventApplied: boolean }) {
  if (state.expiredEventApplied) return { ...state, due: 0, applied: false };
  return { principal: state.principal, accrued: state.accrued, expiredEventApplied: true, due: state.principal + state.accrued, applied: true };
}

// ------------------------------------------------------------------ §6 pagamenti e marketing
/** R: incasso alla partenza; GDO +72 h fisse (anche oltre cambio annata). */
export const paymentDueAt = (departureMs: number, channel: string) => departureMs + (channel === 'gdo' || channel.startsWith('gdo_') ? customerPayment.gdoHours : customerPayment.otherHours) * 3600_000;
export const fairConversion = (q: number, brand: number) => Math.min(fairs.conversion.max, fairs.conversion.base + Math.max(0, q - 70) * fairs.conversion.perQualityAbove70 + brand * fairs.conversion.perBrand);
export function fairContacts(tier: string, stand: string, staff: number) {
  const t = fairs.tiers[tier]!; const s = fairs.stands[stand]!;
  return { cost: t.baseCost * s.cost + staff * fairs.staffCost, contacts: Math.round(t.contacts * s.contacts * (1 + 0.3 * Math.log(Math.max(1, staff)))) };
}
/**
 * Contatti da fiera deduplicati e senza reroll: estrazione deterministica (seme azienda+evento+annata) da un
 * bacino finito; i clienti già contattati sono esclusi. Restituisce i nuovi contatti e il bacino residuo.
 */
export function drawFairContacts(i: { companyId: string; eventCode: string; season: number; pool: string[]; alreadyContacted: Set<string>; n: number }) {
  const available = i.pool.filter((c) => !i.alreadyContacted.has(c));
  const ranked = available.map((c) => ({ c, u: hashUnit(`${i.companyId}:${i.eventCode}:${i.season}:${c}`) })).sort((a, b) => a.u - b.u);
  const chosen = ranked.slice(0, i.n).map((x) => x.c);
  return { contacts: chosen, remainingPool: available.length - chosen.length };
}
export const onlineCpc = (awareness: number, budget: number) => { const o = marketing.online; return o.cpcBase * (1 - awareness * o.awarenessDiscount) * (1 + Math.max(0, budget - o.budgetKnee) / o.budgetScale); };
export const reorderProbability = (score: number) => [...marketing.reorderProbability].reverse().find(([t]) => score >= t)![1];

// ------------------------------------------------------------------ §7 commesse
/** Probabilità di accettazione della controproposta (clamp 0,05–0,99). */
export function counterOfferProbability(satisfaction: number, askedOverOffer: number) {
  const c = orders.counterOffer;
  return clamp(c.base + (satisfaction - c.satisfactionRef) * c.perSatisfaction - (askedOverOffer - 1) * c.priceElasticity, c.min, c.max);
}
/** Esito persistente della controproposta: deterministico sulla chiave, al massimo una per offerta (reload = stesso esito). */
export function counterOfferOutcome(store: Map<string, { accepted: boolean }>, offerId: string, satisfaction: number, askedOverOffer: number) {
  const prev = store.get(offerId);
  if (prev) return { ...prev, repeated: true };
  const accepted = hashUnit(`counter:${offerId}`) < counterOfferProbability(satisfaction, askedOverOffer);
  store.set(offerId, { accepted });
  return { accepted, repeated: false };
}
/**
 * Offerte generate dalla domanda residua del cliente quando il giocatore riduce il prezzo dei finiti: più offerte,
 * ma mai oltre il budget residuo (nessuna duplicazione con continui cambi di prezzo: il residuo è persistente).
 */
export function offersFromResidualDemand(i: { residualKg: number; priceIndex: number; baseProbability: number; candidateOrders: number[] }) {
  const p = clamp(i.baseProbability * (1 + 3 * (1 - i.priceIndex)), 0, 1);
  let left = i.residualKg; const out: number[] = [];
  for (let k = 0; k < i.candidateOrders.length; k++) {
    if (hashUnit(`offer:${k}`) >= p) continue;
    const q = Math.min(i.candidateOrders[k]!, left);
    if (q <= 0) break; out.push(q); left -= q;
  }
  return { orders: out, residualKg: left, probability: p };
}
/** Fattibilità di accettazione: stock libero (non riservato due volte) e produzione futura con avviso. */
export function feasibility(i: { freeStock: number; reserved: number; orderQty: number; futureCapacity: number }) {
  const free = Math.max(0, i.freeStock - i.reserved);
  const fromStock = Math.min(free, i.orderQty); const gap = i.orderQty - fromStock;
  return { reserveFromStock: fromStock, needsProduction: gap, warning: gap > 0 ? (gap <= i.futureCapacity ? 'PRODUZIONE_FUTURA' : 'OLTRE_CAPACITA') : null };
}
/** Gare: requisiti rigidi prima del punteggio; pesi normalizzati; spareggio deterministico del server (no click-first). */
export function scoreTender(i: { tenderId: string; bids: Array<{ company: string; price: number; quality: number; reliability: number; capacity: number; solidity: number; meetsHard: boolean; submittedAt: number }> }) {
  const w = orders.tender.weights;
  const ok = i.bids.filter((b) => b.meetsHard);
  if (!ok.length) return [];
  const minP = Math.min(...ok.map((b) => b.price));
  const norm = (v: number, xs: number[]) => { const mx = Math.max(...xs); return mx > 0 ? v / mx : 0; };
  const scored = ok.map((b) => ({ company: b.company, submittedAt: b.submittedAt, score:
    w.price * (minP / b.price) + w.quality * norm(b.quality, ok.map((x) => x.quality)) + w.reliability * norm(b.reliability, ok.map((x) => x.reliability))
    + w.capacity * norm(b.capacity, ok.map((x) => x.capacity)) + w.solidity * norm(b.solidity, ok.map((x) => x.solidity)), tie: hashUnit(`tender:${i.tenderId}:${b.company}`) }));
  return scored.sort((a, b) => b.score - a.score || a.tie - b.tie);
}

// ------------------------------------------------------------------ §1 reti personali e mercato strutturale
/** Allocazione personale: ogni rete vede solo i propri NPC; il conteggio macro somma ogni lotto una volta. */
export function personalNetworks(companies: Array<{ id: string; npcIds: string[] }>, npcProduction: Record<string, number>) {
  const owner = new Map<string, string>();
  for (const c of companies) for (const n of c.npcIds) { if (owner.has(n) && owner.get(n) !== c.id) throw new Error(`NPC ${n} in due reti`); owner.set(n, c.id); }
  const perCompany = Object.fromEntries(companies.map((c) => [c.id, c.npcIds.reduce((s, n) => s + (npcProduction[n] ?? 0), 0)]));
  const macro = [...owner.keys()].reduce((s, n) => s + (npcProduction[n] ?? 0), 0);
  return { perCompany, macro };
}
/**
 * §1.1 / §8 — fabbisogno strutturale a mercato completo per cultivar, a ritroso con le rese, senza contare due volte l'olio da
 * scarti mensa: gli scarti conformi coprono prima la quota olio della propria cultivar; l'eccedenza (anche di cultivar con quota
 * olio zero) entra solo nel pool generico e riduce pro rata l'olio dedicato delle altre. Indipendente dal numero di giocatori.
 */
export function structuralRequirement() {
  const m = structuralMarket;
  const sm = cultivarMarketShares('table'); const so = cultivarMarketShares('oil');
  const rows = cultivarCatalog.filter((c) => !c.legacy).map((c) => {
    const ext = Number(c.oilYield); const frac = cultivarRules.tableFraction[c.code] ?? 0;
    const tableFinishedT = (sm[c.code] ?? 0) * m.tableFinishedTons; const oilL = (so[c.code] ?? 0) * m.oilLitres;
    const tableFreshT = tableFinishedT / m.tableFinishedYield;
    const tableHarvestT = frac > 0 ? tableFreshT / frac : 0;
    const cullT = tableHarvestT - tableFreshT;
    const cullL = cullT * 1000 * ext / m.oilDensity;
    return { cultivar: c.code, yieldKgHa: c.yieldKgHa, ext, tableFinishedT, oilL, tableHarvestT, cullT, cullL };
  });
  const remaining = rows.map((r) => Math.max(0, r.oilL - r.cullL));
  const pool = rows.reduce((a, r) => a + Math.max(0, r.cullL - r.oilL), 0);
  const remSum = remaining.reduce((a, b) => a + b, 0);
  return rows.map((r, i) => {
    const dedicatedOilL = remaining[i]! * (1 - pool / remSum);
    const oilFreshT = dedicatedOilL * m.oilDensity / r.ext / 1000;
    return { ...r, dedicatedOilL, oilFreshT, equivHa: (r.tableHarvestT + oilFreshT) * 1000 / r.yieldKgHa };
  });
}
/**
 * §1.1 I — controller NPC per segmento: target = max(0, fabbisogno − offerta player (media mobile 4 annate) − scorte utilizzabili);
 * adeguamento graduale con tetto per annata (quota del fabbisogno), mai sotto zero; capacità con riserva separata. Alla prima
 * annata (nessuno stato precedente) gli NPC coprono il deficit corrente: il mondo esiste anche con zero player.
 */
export function npcSegmentStep(i: { need: number; playerSupplyHistory: number[]; usableStock?: number; prevNpc?: number }) {
  const m = structuralMarket;
  const hist = i.playerSupplyHistory.slice(-m.movingAverageSeasons);
  const avgPlayer = hist.length ? hist.reduce((a, b) => a + b, 0) / hist.length : 0;
  const target = Math.max(0, i.need - avgPlayer - (i.usableStock ?? 0));
  const cap = m.maxCorrectionShare * i.need;
  const next = i.prevNpc === undefined ? target : Math.max(0, i.prevNpc + clamp(target - i.prevNpc, -cap, cap));
  return { target, npc: next, capacity: next * (1 + m.capacityReserve), avgPlayer };
}
/** §1.1 B — fattore di mercato del segmento M = (D/O)^ε con clamp e salvaguardia per offerta nulla. */
export function segmentPriceFactor(demand: number, offer: number) {
  const [lo, hi] = structuralMarket.priceClamp;
  if (demand <= 0) return lo;
  if (offer <= 0) return hi;
  return clamp((demand / offer) ** structuralMarket.elasticity, lo, hi);
}
/** §1 — riserva fisica: superficie disponibile alla vendita (NPC) = totale − giocatori − reti personali; nessuna superficie creata. */
export function landAvailable(r: { totalHa: number; playerHa: number; networkHa: number }) { return Math.max(0, r.totalHa - r.playerHa - r.networkHa); }
export const regionReserveHa = (region: string) => landReserve.regionHa[region] ?? 0;

// ------------------------------------------------------------------ §8 cultivar, impianti, prezzi
export function plantingAllowed(cultivar: string, system: string): { ok: boolean; reason?: string } {
  if (cultivarRules.legacy.includes(cultivar)) return { ok: false, reason: 'CULTIVAR_LEGACY' };
  if (!(cultivarRules.systems[cultivar] ?? []).includes(system)) return { ok: false, reason: 'SISTEMA_NON_AMMESSO' };
  return { ok: true };
}
export const tableDestinationAllowed = (system: string) => !cultivarRules.oilOnlySystems.includes(system);
/** Fattore età (0–1): curve v3.5.3 consolidato (prima produzione T3/I2/S2, piena T15/I9/S5), uguali per tutte le cultivar. */
export function ageShare(_cultivar: string, system: string, age: number) {
  return ageFactor(system as 'traditional' | 'intensive' | 'superintensive', age);
}

/**
 * §8 B — quote strutturali di domanda per cultivar e settore: w = ln(1+q)·k, quota = w/Σw (precisione piena, somma 1).
 * Le cultivar legacy non hanno quota.
 */
export function cultivarMarketShares(sector: 'table' | 'oil'): Record<string, number> {
  const q = marketShares.q[sector];
  const w: Record<string, number> = {};
  for (const c of cultivarCatalog) {
    if (c.legacy) continue;
    w[c.code] = Math.log1p(q[c.code] ?? 0) * (marketShares.countryWeight[c.country ?? ''] ?? marketShares.defaultWeight);
  }
  const sum = Object.values(w).reduce((a, b) => a + b, 0);
  return Object.fromEntries(Object.entries(w).map(([k, v]) => [k, sum > 0 ? v / sum : 0]));
}

/** Combinazioni cultivar × impianto attive (§8: 20). */
export const activeCombinations = () => cultivarCatalog.filter((c) => !c.legacy)
  .flatMap((c) => (cultivarRules.systems[c.code] ?? []).map((system) => ({ cultivar: c.code, system })));

// ------------------------------------------------------------------ sede iniziale e distanze (§11, §13)
/**
 * Decisione del titolare (27/11/2026): la sede iniziale va in una regione dove la cultivar scelta è predominante.
 * Se il giocatore indica una regione, deve essere fra quelle della cultivar; altrimenti la prima aperta.
 */
export function startRegionFor(cultivar: string, opts: { requested?: string; open: readonly string[] }): { ok: true; region: string } | { ok: false; reason: string } {
  if (cultivarRules.legacy.includes(cultivar)) return { ok: false, reason: 'CULTIVAR_LEGACY' };
  const home = (cultivarHomeRegions[cultivar] ?? []).filter((r) => opts.open.includes(r));
  if (home.length === 0) return { ok: false, reason: 'NESSUNA_REGIONE_APERTA' };
  if (opts.requested !== undefined) return home.includes(opts.requested) ? { ok: true, region: opts.requested } : { ok: false, reason: 'REGIONE_NON_VOCATA' };
  return { ok: true, region: home[0]! };
}

/** B §13 — fattore stradale applicato alla distanza in linea d'aria fra gli hub (I, deterministico). */
export const ROAD_FACTOR = 1.25;
/** Distanza di gioco (km) fra due punti [lat, lon]: ortodromica × fattore stradale, arrotondata al km. */
export function gameDistanceKm(a: readonly [number, number], b: readonly [number, number]): number {
  const rad = Math.PI / 180;
  const dLat = (b[0] - a[0]) * rad; const dLon = (b[1] - a[1]) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a[0] * rad) * Math.cos(b[0] * rad) * Math.sin(dLon / 2) ** 2;
  return Math.round(2 * 6371 * Math.asin(Math.min(1, Math.sqrt(h))) * ROAD_FACTOR);
}
/** Distanza di gioco fra gli hub di due regioni (0 nella stessa regione: zona dello stabilimento). */
export function regionDistanceKm(from: string, to: string): number {
  if (from === to) return 0;
  const a = regionCatalog.find((r) => r.code === from); const b = regionCatalog.find((r) => r.code === to);
  if (!a || !b) throw new Error(`Regione sconosciuta: ${!a ? from : to}`);
  return gameDistanceKm(a.hub, b.hub);
}
export const potentialKgHa = (yieldKgHa: number, cultivar: string, system: string, age: number) => yieldKgHa * (plantingRules.yieldMultiplier[system] ?? 1) * ageShare(cultivar, system, age);
export const nurseryTreePrice = (cultivar: string, age: number) => landPrices.nurseryPerTree[clamp(Math.round(age), 1, 10) - 1]! * (landPrices.nurseryMultiplier[cultivar] ?? 1);
/** Uliveto tradizionale esistente: €/ha complessivo (terreno base + componente biologica) per età e stato. */
export function traditionalOrchardPricePerHa(age: number, landFactor = 1, biological: keyof typeof landPrices.biologicalState = 'good') {
  const total = interp(landPrices.traditionalOrchardPerHa, age);
  const bio = total - landPrices.bareBasePerHa;
  const [a, b] = landPrices.biologicalState[biological]!;
  return landPrices.bareBasePerHa * landFactor + bio * ((a + b) / 2);
}
export const diseaseAgeMultiplier = (age: number) => orchardHealth.ageRisk.find(([max]) => age <= max)![1];

// ------------------------------------------------------------------ §9 manutenzione e usato
export function conditionEffect(c: number) {
  const row = maintenance.condition.find(([min]) => c >= min)!;
  return { capacity: row[1], surcharge: row[2], stopped: row[2] === null };
}
/** Vita nominale (t) = capacità oraria × ore equivalenti; W = quantità cumulata / vita. */
export const nominalLifeTons = (kgH: number, hours: number) => kgH * hours / 1000;
export function structuralEffect(wShare: number) {
  const pts = maintenance.structural;
  if (wShare >= 1.2) return { qMalus: null, capacity: 0, stopped: true };
  let i = pts.findIndex(([w]) => wShare < w); if (i <= 0) i = 1;
  const [w0, m0, c0] = pts[i - 1]!; const [w1, m1, c1] = pts[i]!;
  const t = (wShare - w0) / (w1 - w0);
  return { qMalus: (m0 ?? 0) + ((m1 ?? m0 ?? 0) - (m0 ?? 0)) * t, capacity: c0 + (c1 - c0) * t, stopped: false };
}
/** Manutenzione: ripristina C a 100, costo proporzionale ai punti mancanti; W invariato. */
export function maintain(m: { condition: number; wTons: number; newPrice: number; category: string }) {
  const cat = maintenance.categories[m.category]!;
  const missing = 100 - m.condition;
  return { condition: 100, wTons: m.wTons, cost: m.newPrice * cat.restoreCostPerSeasonShare * missing / cat.wearPerSeason };
}
export const usedValue = (newPrice: number, wShare: number, condition: number, ageSeasons: number) => newPrice * interp(maintenance.usedCurve, wShare) * condition / 100 * maintenance.usedAgeFactor ** ageSeasons;
/** Trasferimento dell'usato: storico, seriale, età, condizione invariati; nessun reset al cambio di proprietario. */
export const transferUsed = <T extends { serial: string; condition: number; wTons: number; ageSeasons: number; owner: string }>(m: T, newOwner: string): T => ({ ...m, owner: newOwner });
/** Throughput di linee in parallelo con una macchina condivisa: minimo fra somma delle linee e stadio condiviso. */
export const parallelThroughput = (lineKgH: number[], sharedStageKgH: number[]) => Math.min(lineKgH.reduce((a, b) => a + b, 0), ...sharedStageKgH);

// ------------------------------------------------------------------ §10 traguardi
/** Premi una tantum: paga solo le soglie non ancora pagate (idempotente su azienda+traguardo+soglia). */
export function achievementPayouts(metric: keyof typeof achievements, value: number, paid: Set<string>) {
  const a = achievements[metric] as { thresholds?: number[]; prizes?: number[] };
  if (!a.thresholds || !a.prizes) return [];
  const out: Array<{ key: string; prize: number }> = [];
  a.thresholds.forEach((t, i) => { const key = `${String(metric)}:${t}`; if (value >= t && !paid.has(key)) { out.push({ key, prize: a.prizes![i]! }); paid.add(key); } });
  return out;
}

// ------------------------------------------------------------------ §8.2 TIR
export const npv = (rate: number, flows: number[]) => flows.reduce((s, f, t) => s + f / (1 + rate) ** t, 0);
export function irr(flows: number[]) {
  let lo = -0.99; let hi = 5;
  if (npv(lo, flows) * npv(hi, flows) > 0) return null;
  for (let k = 0; k < 200; k++) { const mid = (lo + hi) / 2; if (npv(mid, flows) * npv(lo, flows) > 0) lo = mid; else hi = mid; }
  return (lo + hi) / 2;
}
export function payback(flows: number[]) { let c = 0; for (let t = 0; t < flows.length; t++) { c += flows[t]!; if (c >= 0) return t; } return null; }
