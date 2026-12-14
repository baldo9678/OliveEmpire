import type { BalanceRegistry } from '@olive/balance/v3522';
import { D } from '../money';
import { bulkOilPrice, tableSemiPrice } from './alpha-npc';

/**
 * M12-B03 — Prezzi di riferimento dei confezionati (Master §9 «Prezzi a valle», §8 «Prezzo e clientela del blend»),
 * referenze monocultivar del registro (`packaging.allowed_channels_by_reference`, chiave cultivar|metodo|prodotto|linea|formato).
 *
 * C_ref per confezione = contenuto di riferimento + BOMref + process_ref (+ prep_ref dove definito), senza duplicare il
 * contenuto, la qualità (una sola volta, nel contenuto a Q90) né le commissioni:
 *  - contenuto: olio = prezzo di riferimento dello sfuso (DEC-242) × L; mensa = P_ref del semilavorato (DEC-244) × kg;
 *  - BOMref = `packaging.formats[].prezzo_imballo` + `carton_eur`/unità per cartone + `pallet_eur`/unità per pallet;
 *  - process_ref = `industry.machines.<linea>.reference_process_eur` × quantità netta (IM €/L, CF €/kg; ST €/kg di lotto);
 *  - prep_ref: e-commerce = `packaging.ecommerce_prep_eur_order` × netto / `packaging.reference_basket_net`; vendita
 *    diretta = nessuna preparazione (il cliente ritira al centro); altri canali: NON DEFINITO (MIG-DISC-27, prep_ref).
 * GDO di riferimento = max(ancora storica `packaging.gdo_legacy_anchor_eur_net` × netto + Δcontenuto, floor
 *   C_ref/(1 − commissione GDO − `packaging.b2b_target_margin`)); il floor GDO è parziale finché prep_ref B2B è aperto.
 * Distributore / private label: C_ref/(1 − commissione − target), con tetto `b2b_price_cap_gdo` × GDO; sotto
 *   `b2b_special_margin_floor` = offerta speciale. Nessun compratore né margine garantito.
 * Prezzo al consumo (diretta, e-commerce) = C_ref/(1 − reference_margin − commissione): `reference_margin` esiste solo
 *   in `oil.blend.reference_margin`; la sua applicazione all'olio monocultivar è un'INTERPRETAZIONE (DEC-251, aperta); per
 *   la mensa non esiste: prezzo al consumo non calcolabile.
 */
export interface CrefBreakdown {
  key: string; cultivar: string; method: string; product: string; line: string; formatId: string; family: 'olio' | 'mensa' | 'pate'; netto: number;
  contentEur: number; bomEur: number; processEur: number; prep: Record<'diretta' | 'ecommerce', number> & { b2b: number };
  cref: Record<'diretta' | 'ecommerce', number> & { b2bExPrep: number };
  gdo: { anchorEur: number | null; deltaContentEur: number; anchorNetOnlyEur: number | null; referenceFormat: string; floorExPrepEur: number; referenceEur: number | null; partial: string };
  distributore: { priceEur: number; special: boolean } | null; privateLabel: { priceEur: number; special: boolean } | null;
  consumer: { diretta: number | null; ecommerce: number | null; basis: string };
  open: string[];
}
type Fmt = { id: string; famiglia: 'olio' | 'mensa' | 'pate'; netto: number; prezzo_imballo: number; unita_pallet: number; unita_cartone: number };
const r4 = (x: number) => Math.round(x * 10000) / 10000;

export function crefFor(reg: BalanceRegistry, key: string, opts: { consumerAllFamilies?: boolean; unitContentNow?: number } = {}): CrefBreakdown | { blocked: string } {
  const [cultivar, method, productGdo, line, formatId] = key.split('|') as [string, string, string, string, string];
  if (!reg.param<Record<string, string[]>>('packaging.allowed_channels_by_reference')[key]) return { blocked: `Referenza ${key} non prevista dal registro` };
  const f = reg.param<Fmt[]>('packaging.formats').find((x) => x.id === formatId); if (!f) return { blocked: `Formato ${formatId} inesistente` };
  const product = productGdo.replace(/ GDO$/, '');
  const open: string[] = [];
  let unitContent: number;
  if (line === 'IM') {
    const b = bulkOilPrice(reg, cultivar, reg.param<number>('oil.quality_ref')); if (!b) return { blocked: `Ancora dello sfuso assente per ${cultivar}` };
    unitContent = b.pBaseEurL.toNumber();
  } else {
    // M12-B07-B (N4): il CA intero si vende solo sterilizzato; il suo contenuto è il WIP ossidato già nel registro
    // (`mensa.reference_prices` CA «WIP ossidato», seed_input dal fresco, resa 0,85), che non ne autorizza la vendita sfusa
    const t = method === 'CA' && product === 'intere' ? caWip(reg, cultivar) : tableSemiPrice(reg, cultivar, method, product);
    if (!t) return { blocked: `Prezzo di riferimento del semilavorato assente per ${cultivar} ${method} ${product}` };
    unitContent = t.pRefEurKg.toNumber();
  }
  // M12-B07-B (N4, Master §9 «ancora adeguata alle variazioni input/processo»): Δcontenuto = (contenuto unitario corrente −
  // contenuto seed) × netto; senza quotazioni correnti vale 0
  const unitSeed = unitContent; if (opts.unitContentNow !== undefined) unitContent = opts.unitContentNow;
  const deltaContentEur = (unitContent - unitSeed) * f.netto;
  const contentEur = unitContent * f.netto;
  const bomEur = f.prezzo_imballo + (f.unita_cartone > 0 ? reg.param<number>('packaging.carton_eur') / f.unita_cartone : 0) + (f.unita_pallet > 0 ? reg.param<number>('packaging.pallet_eur') / f.unita_pallet : 0);
  const procUnit = reg.optional<number>(`industry.machines.${line}.reference_process_eur`);
  if (procUnit === null) return { blocked: `reference_process_eur assente per la linea ${line}` };
  const processEur = procUnit * f.netto;
  const base = contentEur + bomEur + processEur;
  const prepEcom = reg.param<number>('packaging.ecommerce_prep_eur_order') * f.netto / reg.param<number>('packaging.reference_basket_net');
  const com = reg.param<Record<string, number>>('packaging.commission'); const target = reg.param<number>('packaging.b2b_target_margin');
  const anchorNet = reg.param<Record<string, number>>('packaging.gdo_legacy_anchor_eur_net')[`${cultivar}|${method}|${productGdo}|${line}`];
  const floor = base / (1 - com.GDO! - target);
  // DEC-259 (approvata, M12-B05-B): ancora per unità netta al formato di riferimento + delta di BOM e lavorazione per formato
  // (Master §9 «Formati diversi ricalcolano il delta BOM e lavorazione»). Formato di riferimento: olio PK06 (1 L), olive
  // PK02 (1 kg sgocciolato), patè PK10 (1 kg; M12-B07-B: corretto l'uso improprio di PK09). La provenienza storica delle 62 ancore non è documentata nel repository.
  const refId = gdoReferenceFormat(line, product);
  const fr = reg.param<Fmt[]>('packaging.formats').find((x) => x.id === refId)!;
  const bomOf = (x: Fmt) => x.prezzo_imballo + (x.unita_cartone > 0 ? reg.param<number>('packaging.carton_eur') / x.unita_cartone : 0) + (x.unita_pallet > 0 ? reg.param<number>('packaging.pallet_eur') / x.unita_pallet : 0);
  const anchorFmt = anchorNet === undefined ? null : anchorNet * f.netto + (bomEur - bomOf(fr) * f.netto / fr.netto) + (processEur - procUnit * fr.netto * f.netto / fr.netto) + deltaContentEur;
  const gdoRef = anchorFmt === null ? null : Math.max(anchorFmt, floor);
  if (anchorNet === undefined) open.push(`Ancora GDO storica assente per ${cultivar}|${method}|${productGdo}|${line}`);
  const cap = reg.param<number>('packaging.b2b_price_cap_gdo'); const special = reg.param<number>('packaging.b2b_special_margin_floor');
  const b2b = (ch: 'distributore' | 'private_label') => {
    if (gdoRef === null) return null;
    const p = Math.min(base / (1 - com[ch]! - target), cap * gdoRef); const margin = 1 - com[ch]! - base / p;
    return { priceEur: r4(p), special: margin < special };
  };
  const rm = reg.optional<Record<string, number>>('oil.blend.reference_margin');
  const consumer = (line === 'IM' || opts.consumerAllFamilies) && rm
    ? { diretta: r4(base / (1 - rm.diretta! - (com.diretta ?? 0))), ecommerce: r4((base + prepEcom) / (1 - rm.ecommerce! - com.ecommerce!)), basis: line === 'IM' ? 'DEC-251 (approvata, sperimentale): margini del blend applicati all’olio monocultivar' : 'DEC-251 (approvata, solo sandbox): margini del blend applicati a mensa e patè' }
    : { diretta: null, ecommerce: null, basis: 'reference_margin non definito per olive da mensa e patè (DEC-251)' };
  if (line !== 'IM' && !opts.consumerAllFamilies) open.push('reference_margin al consumo per mensa/patè: solo nella sandbox (DEC-251)');
  return {
    key, cultivar, method, product, line, formatId, family: f.famiglia, netto: f.netto,
    contentEur: r4(contentEur), bomEur: r4(bomEur), processEur: r4(processEur), prep: { diretta: 0, ecommerce: r4(prepEcom), b2b: 0 /* DEC-252: compreso nel BOM secondario */ },
    cref: { diretta: r4(base), ecommerce: r4(base + prepEcom), b2bExPrep: r4(base) },
    gdo: { anchorEur: anchorFmt === null ? null : r4(anchorFmt), deltaContentEur: r4(deltaContentEur), anchorNetOnlyEur: anchorNet === undefined ? null : r4(anchorNet * f.netto), referenceFormat: refId, floorExPrepEur: r4(floor), referenceEur: gdoRef === null ? null : r4(gdoRef), partial: 'prep_ref B2B = 0 (DEC-252)' },
    distributore: b2b('distributore'), privateLabel: b2b('private_label'), consumer, open,
  };
}
export function crefTable(reg: BalanceRegistry, opts: { consumerAllFamilies?: boolean } = {}): Array<CrefBreakdown | { key: string; blocked: string }> {
  return Object.keys(reg.param<Record<string, string[]>>('packaging.allowed_channels_by_reference')).sort().map((k) => { const r = crefFor(reg, k, opts); return 'blocked' in r ? { key: k, blocked: r.blocked } : r; });
}

/** DEC-259: formato di riferimento delle ancore GDO per unità netta. */
export function gdoReferenceFormat(line: string, product: string): string { return line === 'IM' ? 'PK06' : product.startsWith('pat') ? 'PK10' : 'PK02'; }
/** Riga seed del WIP ossidato CA (contenuto del CA sterilizzato nel C_ref). */
function caWip(reg: BalanceRegistry, cultivar: string) {
  const row = reg.param<Array<{ cultivar: string; method: string; product: string; seed_output_eur_kg: number; seed_input_eur_kg: number; seed_yield: number; line: string }>>('mensa.reference_prices').find((r) => r.cultivar === cultivar && r.method === 'CA' && r.product === 'WIP ossidato');
  return row ? { row, pRefEurKg: D(row.seed_output_eur_kg) } : null;
}
