import {
  bulkReferences, calibreFactor, certificationPremiums, commissionQualityFactors, families, listPrices, LUXURY_MIN_QUALITY, marketFactorRange, marketing,
  npcDemand, packingFormats, penaltyTiers, PREMIUM_MIN_QUALITY, secondaryMarket, segments, tableCommerce, isTableFamily, volumeDiscountPoints, type FamilyCode, type SegmentCode,
  OIL_ORIGINS, OIL_ORIGIN_RANK, OIL_LIST_ORIGIN, cultivarOilOrigin, oilGradeFactor, commissionOilOriginWeights, type OilOrigin,
} from '@olive/balance';
import { administration, fundamentalPricing } from '@olive/balance';
import { clamp, D, roundCent, type Decimal } from './money';
import { uniform, uniformBetween } from './rng';

export const tradable = (code: string) => secondaryMarket.products.find((p) => p.code === code);

/** Grado dell'olio per il mercato (v2.9 §6, catalogo v3.0): vergine, EVO, EVO premium (> 85), EVO eccezionale (≥ 93). */
export function oilGrade(oilClass: string, quality: number): string | null {
  if (oilClass === 'virgin') return 'virgin';
  if (oilClass !== 'evo') return null;
  const q = Math.round(quality);
  return q >= LUXURY_MIN_QUALITY ? 'evo_exceptional' : q >= PREMIUM_MIN_QUALITY ? 'evo_premium' : 'evo';
}

/** Suffisso di certificazione della specifica (i lotti certificati non sono fungibili con i convenzionali). */
export const certSuffix = (attributes: Record<string, unknown>) =>
  `${attributes.bio === true ? secondaryMarket.bioSuffix : ''}${attributes.dop === true ? secondaryMarket.dopSuffix : ''}`;

/**
 * Chiave di fungibilità di un lotto sul mercato secondario: prodotto + grado dell'olio o calibro
 * (o «base» per il patè), con suffissi _bio/_dop. `quality` è la qualità corrente del lotto.
 * null se il lotto non è negoziabile (olive fresche, olio lampante, lotti non conformi).
 */
export function specKeyOf(lot: { product_code: string; category_code: string | null; attributes: Record<string, unknown> }, quality?: number): string | null {
  const p = tradable(lot.product_code);
  if (!p) return null;
  if (lot.attributes.conforming === false) return null;
  let spec: string | null;
  if (p.specBy === 'oilClass') {
    // Decisione del 27/11/2026: grado limitato dall'origine (solo la Nocellara è premium) e origine nella specifica.
    const origin = oilOriginOf(lot.attributes);
    const grade = cappedOilGrade(String(lot.attributes.oilClass ?? ''), quality ?? 0, origin);
    if (!grade || !p.specs.includes(grade)) return null;
    return `${p.code}:${grade}@${origin}${certSuffix(lot.attributes)}`;
  }
  else if (p.specBy === 'fixed') spec = p.specs[0]!;
  else spec = lot.category_code;
  if (!spec || !p.specs.includes(spec)) return null;
  return `${p.code}:${spec}${certSuffix(lot.attributes)}`;
}

/** Origine dell'olio di un lotto: attributo esplicito, altrimenti dalle cultivar (miscela = origine più bassa). */
export function oilOriginOf(attributes: Record<string, unknown>): OilOrigin {
  const o = attributes.oilOrigin as string | undefined;
  if (o && o in OIL_ORIGINS) return o as OilOrigin;
  const cv = (attributes.cultivars as string[] | undefined) ?? [];
  return lowestOrigin(cv.map((c) => cultivarOilOrigin[c]).filter((x): x is OilOrigin => !!x)) ?? OIL_LIST_ORIGIN;
}
export const lowestOrigin = (list: OilOrigin[]): OilOrigin | null =>
  list.length ? list.reduce((a, b) => (OIL_ORIGIN_RANK.indexOf(a) <= OIL_ORIGIN_RANK.indexOf(b) ? a : b)) : null;
/** Grado di mercato con il tetto dell'origine: le origini non premium restano EVO anche con qualità da premium. */
export function cappedOilGrade(oilClass: string, quality: number, origin: OilOrigin): string | null {
  const g = oilGrade(oilClass, quality);
  if (!g) return null;
  return !OIL_ORIGINS[origin].premium && (g === 'evo_premium' || g === 'evo_exceptional') ? 'evo' : g;
}
/** Grado e origine di una specifica dell'olio («evo@nocellara»); origine null per le specifiche storiche. */
export function splitOilSpec(spec: string): { grade: string; origin: OilOrigin | null } {
  const [grade, origin] = spec.split('@') as [string, string | undefined];
  return { grade, origin: origin && origin in OIL_ORIGINS ? origin as OilOrigin : null };
}
/** Riferimento €/L dell'olio sfuso per grado e origine. */
export function oilBulkReference(grade: string, origin: OilOrigin): Decimal {
  return D(OIL_ORIGINS[origin].evo).times(oilGradeFactor[grade] ?? '1');
}
/** Fattore dell'origine sui listini dell'olio confezionato (riferiti all'olio italiano). */
export const oilOriginFactor = (origin: OilOrigin) => D(OIL_ORIGINS[origin].evo).div(OIL_ORIGINS[OIL_LIST_ORIGIN].evo);

export const splitSpec = (key: string) => { const [product, spec] = key.split(':') as [string, string]; return { product, spec }; };
/** Specifica senza suffissi di certificazione. */
export function baseSpec(spec: string) {
  let s = spec; let bio = false; let dop = false;
  if (s.endsWith(secondaryMarket.dopSuffix)) { s = s.slice(0, -secondaryMarket.dopSuffix.length); dop = true; }
  if (s.endsWith(secondaryMarket.bioSuffix)) { s = s.slice(0, -secondaryMarket.bioSuffix.length); bio = true; }
  return { spec: s, bio, dop };
}

/** Maggiorazione di certificazione (BIO +20%, DOP +15%, entrambe +30%: non si moltiplicano). */
export function certificationMultiplier(bio: boolean, dop: boolean): Decimal {
  return D(1).plus(bio && dop ? certificationPremiums.both : bio ? certificationPremiums.bio : dop ? certificationPremiums.dop : '0');
}

/**
 * Prezzo fondamentale per unità sul secondario, ancorato al catalogo v3.0: sfuso ai riferimenti
 * industriali (olio per grado, olive × fattore calibro), confezionato al listino Standard ×
 * contenuto (olio vergine ed EVO premium/eccezionale al proprio listino). Certificazioni maggiorate.
 */
export function fundamentalPrice(key: string): Decimal {
  const { product, spec: raw } = splitSpec(key);
  const { spec: fullSpec, bio, dop } = baseSpec(raw);
  const cert = certificationMultiplier(bio, dop);
  const { grade: spec, origin } = splitOilSpec(fullSpec);
  const ref = (bulkReferences as unknown as Record<string, Record<string, string>>)[product];
  if (ref) {
    const base = product === 'oil_bulk' ? (origin ? oilBulkReference(spec, origin) : D(ref[spec] ?? ref.evo!)) : D(ref.industrial!).times(calibreFactor(fullSpec));
    return base.times(cert).toDecimalPlaces(2);
  }
  const fmt = packingFormats[product];
  if (!fmt) throw new Error(`Prodotto senza prezzo fondamentale: ${key}`);
  let perContent: Decimal;
  if (fmt.channel !== 'retail') {
    // Formati per ristorazione e industria (I): contenuto al riferimento sfuso (industriale per l'olio e i fusti,
    // Ho.Re.Ca. per i secchielli di olive) più il contenitore al prezzo Economy, senza ricarico al dettaglio.
    const bulkRef = (bulkReferences as unknown as Record<string, Record<string, string>>)[fmt.input]!;
    const perUnitRef = fmt.family === 'oil' ? (origin ? oilBulkReference(spec, origin) : D(bulkRef[spec] ?? bulkRef.evo!))
      : D(fmt.channel === 'foodservice' ? bulkRef.horeca! : bulkRef.industrial!).times(fmt.family === 'pate' ? 1 : calibreFactor(spec));
    return perUnitRef.times(fmt.perUnit).times(cert).toDecimalPlaces(2);
  }
  if (fmt.family === 'oil') {
    const seg = spec === 'evo_exceptional' ? 'luxury' : spec === 'evo_premium' ? 'premium' : 'standard';
    perContent = D((spec === 'virgin' ? listPrices.virgin!.standard : listPrices.evo![seg])!).times(origin ? oilOriginFactor(origin) : 1);
  } else {
    // v3.5.1 §9.1–9.2: listino retail × riferimento di calibro per lo stock (un solo coefficiente).
    perContent = D(tableCommerce.prices[fmt.family]!.retail).times(fmt.family === 'pate' ? 1 : calibreFactor(spec));
  }
  return perContent.times(fmt.perUnit).times(cert).toDecimalPlaces(2);
}

/**
 * Prezzo di riferimento NPC (§13): ln P* = (1−μ) ln Pprev + μ ln Pfund + α ln((D+ε)/(S+ε)),
 * con variazione massima ±8% per aggiornamento. Non è imposto agli utenti.
 */
export function referencePrice(previous: string | null, fundamental: Decimal, demand: number, supply: number, epsilon?: number): Decimal {
  const r = fundamentalPricing.reference;
  const prev = previous ? D(previous) : fundamental;
  // ε nella scala dei volumi scambiati (I): evita che un lato vuoto del book porti il prezzo all'infinito.
  const eps = Math.max(Number(r.epsilon), epsilon ?? 0);
  const lnP = (1 - Number(r.mu)) * Math.log(prev.toNumber()) + Number(r.mu) * Math.log(fundamental.toNumber())
    + Number(r.alpha) * Math.log((demand + eps) / (supply + eps));
  const target = D(Math.exp(lnP));
  return clamp(target, prev.times(D(1).minus(r.maxChange)), prev.times(D(1).plus(r.maxChange))).toDecimalPlaces(2);
}

/** Commissione di mercato per controparte (§13, 0,5%), al centesimo. */
export const marketFee = (gross: Decimal) => roundCent(gross.times(secondaryMarket.feeRate));

/**
 * Notorietà del brand dopo una campagna (§14): A' = clamp(A(1−δ) + (100−A)(1−e^(−B/K)), 0, 100).
 * Il decadimento δ si applica a fine annata, non a ogni campagna: qui δ = 0.
 */
export function awarenessAfter(current: number, budget: number, networkLevel: number): number {
  const k = marketing.kByLevel[networkLevel as keyof typeof marketing.kByLevel];
  return Math.min(100, Math.max(0, current + (100 - current) * (1 - Math.exp(-budget / k))));
}
export const awarenessDecay = (a: number) => a * (1 - Number(marketing.awarenessDecayPerSeason));

/** Affidabilità commerciale: media mobile esponenziale degli esiti (100 = consegna completa). */
export const reliabilityAfter = (current: number, deliveredShare: number) => {
  const w = Number(marketing.reliabilityWeight);
  return Math.min(100, Math.max(0, current * (1 - w) + 100 * Math.min(1, Math.max(0, deliveredShare)) * w));
};

type Weighted<T> = ReadonlyArray<T & { weight: number }>;
export function pickWeighted<T>(key: string, items: Weighted<T>): T & { weight: number } {
  const total = items.reduce((s, x) => s + x.weight, 0);
  let u = uniform(key) * total;
  for (const x of items) { if ((u -= x.weight) < 0) return x; }
  return items[items.length - 1]!;
}

/** Sconto volume interpolato sulla quantità totale del contratto (kg o l), prima del fattore segmento. */
export function volumeDiscount(totalQty: number): number {
  const pts = volumeDiscountPoints;
  if (totalQty <= pts[0]![0]) return 0;
  for (let k = 1; k < pts.length; k++) {
    const [x1, y1] = pts[k]!; const [x0, y0] = pts[k - 1]!;
    if (totalQty <= x1) return y0 + (y1 - y0) * (totalQty - x0) / (x1 - x0);
  }
  return pts[pts.length - 1]![1];
}
export const qualityPriceFactor = (minQuality: number) => D(commissionQualityFactors.find(([q]) => minQuality >= q)![1]);
export const segmentOf = (code: string) => segments.find((s) => s.code === code)!;

/**
 * Prezzo unitario NPC (catalogo v3.0 §2): base × qualità × certificazione × calibro × mercato ×
 * (1 − sconto volume × fattore segmento). Base: listino per segmento (€/l o €/kg) × contenuto per i
 * confezionati; per gli sfusi il riferimento Ho.Re.Ca. (olive, patè) o industriale (olio). Nessun
 * arrotondamento intermedio; il prezzo si congela alla generazione della commessa.
 */
/** v3.5.1 §9.2: fattore qualità continuo della mensa (sulla qualità minima quotata). */
export const tableQualityFactor = (minQuality: number) => D(tableCommerce.qualityFactors.find(([q]) => minQuality >= q)?.[1] ?? '0');
/** v3.5.1 §9.2: classe commerciale di un calibro (null se non eleggibile alla mensa). */
export const commercialClassOf = (calibre: string | null) =>
  Object.entries(tableCommerce.classes).find(([, c]) => calibre && c.calibres.includes(calibre))?.[0] ?? null;

/**
 * v3.5.1 §9.1–9.3 — prezzo NPC delle olive da mensa e del patè: base del canale (retail per le confezioni al
 * dettaglio, Ho.Re.Ca. per sfuso e ristorazione, stock per grossisti e formati industriali) × classe ×
 * qualità × certificazione × mercato × (1 − sconto volume × 0,85). Nessun segmento.
 */
export function tableCommissionUnitPrice(i: {
  family: FamilyCode; product: string; channel: string; classCode: string | null; minQuality: number;
  certification: 'bio' | 'dop' | null; marketFactor: number; totalContent: number;
}): { unitPrice: Decimal; discount: number } {
  const prices = tableCommerce.prices[i.family]!;
  const packed = packingFormats[i.product];
  const base = packed ? (packed.channel === 'retail' ? prices.retail : packed.channel === 'foodservice' ? prices.horeca : prices.stock)
    : (i.channel === 'grossisti' || i.channel === 'importatori' ? prices.stock : prices.horeca);
  const cls = i.classCode ? D(tableCommerce.classes[i.classCode]!.factor) : D(1);
  const discount = volumeDiscount(i.totalContent) * Number(tableCommerce.discountFactor);
  const per = D(base).times(cls).times(tableQualityFactor(i.minQuality)).times(certificationMultiplier(i.certification === 'bio', i.certification === 'dop'))
    .times(i.marketFactor).times(1 - discount);
  return { unitPrice: per.times(packed ? packed.perUnit : 1).toDecimalPlaces(4), discount };
}

export function commissionUnitPrice(i: {
  family: FamilyCode; segment: SegmentCode; product: string; oilClass: 'evo' | 'virgin' | null; categories: string[]; minQuality: number;
  certification: 'bio' | 'dop' | null; marketFactor: number; totalContent: number; oilOrigin?: OilOrigin | null;
}): { unitPrice: Decimal; discount: number } {
  const origin = i.family === 'oil' ? i.oilOrigin ?? null : null;
  const grade = i.oilClass === 'virgin' ? 'virgin' : i.segment === 'luxury' ? 'evo_exceptional' : i.segment === 'premium' ? 'evo_premium' : 'evo';
  const packed = packingFormats[i.product];
  let perContent: Decimal;
  if (packed && packed.channel !== 'retail') {
    // Ristorazione e industria (I): riferimento sfuso Ho.Re.Ca. (secchielli, taniche) o industriale (fusti, IBC).
    const ref = (bulkReferences as unknown as Record<string, Record<string, string>>)[packed.input]!;
    perContent = i.family === 'oil'
      ? (origin ? oilBulkReference(grade, origin) : D(i.oilClass === 'virgin' ? ref.virgin! : i.segment === 'premium' ? ref.evo_premium! : ref.evo!))
      : D(packed.channel === 'foodservice' ? ref.horeca! : ref.industrial!);
  } else if (packed) {
    const key = i.family === 'oil' ? (i.oilClass === 'virgin' ? 'virgin' : 'evo') : i.family;
    perContent = D(listPrices[key]![i.segment] ?? listPrices[key]!.standard!).times(origin ? oilOriginFactor(origin) : 1);
  } else if (i.family === 'oil') {
    const r = bulkReferences.oil_bulk;
    perContent = origin ? oilBulkReference(grade, origin)
      : D(i.oilClass === 'virgin' ? r.virgin : i.segment === 'premium' ? r.evo_premium : i.segment === 'luxury' ? r.evo_exceptional : r.evo);
  } else {
    perContent = D((bulkReferences as unknown as Record<string, { horeca: string }>)[families[i.family].bulk]!.horeca);
  }
  // Fattore calibro: il più basso fra i calibri ammessi (la commessa accetta tutta la fascia).
  const cal = i.categories.length ? i.categories.map((c) => D(calibreFactor(c))).reduce((a, b) => (a.lt(b) ? a : b)) : D(1);
  const discount = volumeDiscount(i.totalContent) * Number(segmentOf(i.segment).discountFactor);
  const per = perContent.times(qualityPriceFactor(i.minQuality)).times(certificationMultiplier(i.certification === 'bio', i.certification === 'dop'))
    .times(cal).times(i.marketFactor).times(1 - discount);
  return { unitPrice: per.times(packed ? packed.perUnit : 1).toDecimalPlaces(4), discount };
}

export interface CommissionDraft {
  family: FamilyCode; product: string; segment: SegmentCode; channel: string; channelName: string; minNetwork: number;
  quantity: number; contentQty: number; unitPrice: Decimal; discount: number; paymentHours: number; deliveryHours: number; acceptHours: number;
  minQuality: number; oilClasses: string[]; categories: string[]; minDesign: number; minReputation: number; certification: 'bio' | 'dop' | null;
  /** v3.5.1 §9.3: classe commerciale della riga (Grandi/Medie/Piccole), null per olio e patè. */
  commercialClass: string | null;
  /** Origine dell'olio richiesta (decisione del 27/11/2026), null per le altre famiglie. */
  oilOrigin: OilOrigin | null;
}

const CAL_BANDS = [['mammouth', 'super_colossal'], ['colossal', 'giants'], ['giants', 'extra_jumbo'], ['extra_jumbo', 'jumbo'], ['jumbo', 'extra_large'], ['extra_large', 'large']];

/**
 * Commessa NPC deterministica (v2.9 §6, catalogo v3.0) per una famiglia e un segmento: canale
 * compatibile, forma (sfuso o formato al dettaglio), livello minimo di rete, quantità nell'intervallo
 * del livello limitata dal budget residuo (kg o l di contenuto), requisiti del segmento e prezzo dal
 * listino. Restituisce null se il budget non basta per la quantità minima.
 */
export function draftCommission(key: string, family: FamilyCode, segment: SegmentCode, budgetLeft: number,
  demandIndex: number, levels: ReadonlyArray<{ level: number; quantity: readonly [number, number] | readonly number[] }>): CommissionDraft | null {
  const seg = segmentOf(segment);
  if ('oilOnly' in seg && seg.oilOnly && family !== 'oil') return null;
  const table = isTableFamily(family);
  const lvlItems = Object.entries(npcDemand.levelWeights).map(([l, w]) => ({ level: Number(l), weight: w })).filter((x) => x.weight > 0);
  const lvl = pickWeighted(`${key}:lvl`, lvlItems).level;
  const luxury = segment === 'luxury';
  const channels = npcDemand.channels.filter((c) => c.minNetwork <= lvl && (!luxury || ((c.forms as readonly string[]).includes('packed') && ((c as { formats?: readonly string[] }).formats ?? ['retail']).includes('retail'))));
  if (channels.length === 0) return null;
  const ch = channels[Math.floor(uniform(`${key}:ch`) * channels.length)]!;
  const forms = ch.forms as readonly string[];
  const form = forms.length > 1 && !luxury ? (uniform(`${key}:form`) < 0.5 ? forms[0]! : forms[1]!) : (luxury ? 'packed' : forms[0]!);
  let product: string; let perUnit = 1;
  if (form === 'bulk') {
    product = families[family].bulk;
  } else {
    const allowed = (ch as { formats?: readonly string[] }).formats ?? ['retail'];
    let fmts = Object.entries(packingFormats).filter(([, f]) => f.family === family && allowed.includes(f.channel)
      // Le fasce Premium non si confezionano in secchielli, fusti o IBC (v2.9 §1.8).
      && (table || f.channel === 'retail' || segment === 'economy' || segment === 'standard'));
    if (luxury) fmts = fmts.filter(([, f]) => ['0.25', '0.5', '0.75'].includes(f.perUnit));
    if (fmts.length === 0) {
      // Nessun formato della famiglia adatto al canale (es. patè dal grossista): commessa di sfuso.
      product = families[family].bulk;
    } else {
      const [code, f] = fmts[Math.floor(uniform(`${key}:fmt`) * fmts.length)]!;
      product = code; perUnit = Number(f.perUnit);
    }
  }
  const bulkForm = !packingFormats[product];
  const range = levels.find((l) => l.level === lvl)!.quantity;
  const min = range[0]!;
  const maxUnits = Math.min(range[1]!, Math.floor(budgetLeft / perUnit + 1e-9));
  if (maxUnits < min) return null;
  const round = bulkForm ? 50 : 10;
  let quantity = Math.round(uniformBetween(`${key}:qty`, min, maxUnits));
  quantity = Math.min(maxUnits, Math.max(min, Math.round(quantity / round) * round));
  const contentQty = Number((quantity * perUnit).toFixed(6));
  const oilClass = family === 'oil' ? (segment === 'economy' && uniform(`${key}:virgin`) < 0.4 ? 'virgin' : 'evo') : null;
  // Decisione del 27/11/2026: ogni commessa d'olio chiede un'origine; Premium e Luxury solo Nocellara.
  const oilOrigin: OilOrigin | null = family !== 'oil' ? null : (segment === 'premium' || segment === 'luxury') ? 'nocellara'
    : pickWeighted(`${key}:origin`, commissionOilOriginWeights.map(([origin, weight]) => ({ origin, weight }))).origin;
  // v3.5.1 §9.3: classi aggregate realmente producibili per la famiglia (nessuna classe per il patè).
  const classItems = table ? (tableCommerce.familyClasses[family] ?? []).map(([code, weight]) => ({ code, weight })) : [];
  const classCode = classItems.length ? pickWeighted(`${key}:class`, classItems).code : null;
  const categories = table ? (classCode ? [...tableCommerce.classes[classCode]!.calibres] : [])
    : families[family].calibre ? [...CAL_BANDS[Math.floor(uniform(`${key}:cal`) * CAL_BANDS.length)]!] : [];
  const minQuality = table ? pickWeighted(`${key}:q`, tableCommerce.minQualityWeights.map(([q, w]) => ({ q, weight: w }))).q : seg.minQuality;
  const cs = npcDemand.certificationShare;
  const u = uniform(`${key}:cert`);
  const certification = luxury ? null : u < Number(cs.bio) ? 'bio' : u < Number(cs.bio) + Number(cs.dop) ? 'dop' : null;
  const [mLo, mHi] = marketFactorRange;
  const marketFactor = (Number(mLo) + uniform(`${key}:mkt`) * (Number(mHi) - Number(mLo))) * demandIndex / 100;
  const { unitPrice, discount } = table
    ? tableCommissionUnitPrice({ family, product, channel: ch.code, classCode, minQuality, certification, marketFactor, totalContent: contentQty })
    : commissionUnitPrice({ family, segment, product, oilClass, categories, minQuality: seg.minQuality, certification, marketFactor, totalContent: contentQty, oilOrigin });
  const pay = ch.paymentHours[0] === ch.paymentHours[1] ? ch.paymentHours[0] : Math.round(uniformBetween(`${key}:pay`, ch.paymentHours[0], ch.paymentHours[1]));
  return {
    family, product, segment, channel: ch.code, channelName: ch.name, minNetwork: lvl, quantity, contentQty, unitPrice, discount, paymentHours: pay,
    deliveryHours: Math.round(uniformBetween(`${key}:del`, npcDemand.deliveryHours[0], npcDemand.deliveryHours[1])),
    acceptHours: Math.round(uniformBetween(`${key}:acc`, npcDemand.acceptHours[0], npcDemand.acceptHours[1])),
    minQuality, oilClasses: oilClass === 'virgin' ? ['virgin', 'evo'] : oilClass ? ['evo'] : [], categories, commercialClass: classCode,
    minDesign: bulkForm || table ? 0 : seg.minDesign, minReputation: table ? 0 : seg.minReputation, certification, oilOrigin,
  };
}

/** v2.9 §5.3 — penale sul valore mancante secondo la quota consegnata (per valore). */
export function penaltyRateFor(deliveredShare: number): Decimal {
  for (const [share, rate] of penaltyTiers) {
    if (deliveredShare >= share - 1e-9) return D(rate);
  }
  return D('0.20');
}


/** v3.0 §6 — costo amministrativo cumulato A(R) sul fatturato dell'annata (scaglioni marginali). */
export function administrationCost(revenue: Decimal | string | number): Decimal {
  const r = D(revenue);
  let total = D(0);
  for (const b of administration.brackets) {
    const top = b.to === null || r.lt(b.to) ? r : D(b.to);
    const slice = top.minus(b.from);
    if (slice.gt(0)) total = total.plus(slice.times(b.rate));
  }
  return roundCent(total);
}
