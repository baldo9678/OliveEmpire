import type { BalanceRegistry } from '@olive/balance/v3522';
import { D, roundCent, type Decimal, type DecimalLike } from '../money';
import { interp } from './agri-ops';
import { packFormat } from './industry';
import { methodCfg } from './pipeline';
import type { ClockModel } from './time';

/**
 * M05-S01/S02 — magazzino, packaging, contenitori e scadenze (Master §7 «Fusti, IBC e magazzino unico», «Formati e
 * confezionamento», «Conservazione mensa»; §9 «Fornitori e trasporti»). Funzioni pure, valori solo dal Balance.
 * Tare (P0-18), pulizia (P0-19) e ora dei resi (P0-20) dal Balance 3.5.22.5; le distanze (P0-09) non sono usate: le azioni
 * che ne dipendono restano bloccate dal servizio.
 */
export type PkgSku = string; // 'PK01'…'PK10', 'carton'
export const isContainerFormat = (reg: BalanceRegistry, sku: PkgSku): boolean => { const f = packFormat(reg, sku); return !!f && f.unita_pallet === 0; };

/** Prezzo unitario base dal registro: confezioni `prezzo_imballo`, cartoni `packaging.carton_eur`. */
export function pkgUnitBase(reg: BalanceRegistry, sku: PkgSku): number | null {
  if (sku === 'carton') return null;
  if (sku === 'pallet') return null; // solo unità logistica
  return packFormat(reg, sku)?.prezzo_imballo ?? null;
}
/**
 * Preventivo d'acquisto packaging (OE-068): prezzo base × fattore della fascia fornitore × (1 − sconto per SKU e quantità
 * dell'ordine, interpolato e limitato al massimo dei nodi). Fusti e IBC: nessuno sconto (contenitori autonomi, interi).
 */
export function pkgOrderQuote(reg: BalanceRegistry, sku: PkgSku, units: number, tier: string) {
  const base = pkgUnitBase(reg, sku);
  if (sku === 'carton') return { blocked: 'Il cartone è un imballaggio implicito: non va acquistato' } as const;
  if (sku === 'pallet') return { blocked: 'Il pallet è una unità logistica implicita: non va acquistato' } as const;
  if (base === null) return { blocked: `Materiale ${sku} inesistente nel catalogo` } as const;
  if (!Number.isInteger(units) || units <= 0) return { blocked: 'Quantità: numero intero positivo di unità' } as const;
  const t = reg.param<Array<{ tier: string; price_factor: number; delivery_h: number }>>('market.supplier_tiers').find((x) => x.tier === tier);
  if (!t) return { blocked: `Fascia fornitore ${tier} inesistente` } as const;
  const container = isContainerFormat(reg, sku);
  const nodes = reg.param<Array<[number, number]>>('packaging.discount_nodes');
  const discount = container ? 0 : units < nodes[0]![0] ? 0 : interp(nodes, units);
  const unitEur = D(base).times(t.price_factor).times(1 - discount);
  return { sku, units, tier, unitBaseEur: base, tierFactor: t.price_factor, discount, container, unitEur, totalEur: roundCent(unitEur.times(units)), deliveryRealH: t.delivery_h };
}
/**
 * Posti pallet fisici di uno SKU di packaging vuoto: `ceil(unità / unità per posto)` (`property.empty_pack_per_pallet`);
 * residui su posto reale, nessuna frazione. Fusti e IBC stanno all'esterno implicito: 0 posti (Master §7).
 */
export function pkgPlaces(reg: BalanceRegistry, sku: PkgSku, units: DecimalLike): number {
  if (sku === 'pallet' || sku === 'carton' || isContainerFormat(reg, sku)) return 0;
  const per = reg.param<Record<string, number>>('property.empty_pack_per_pallet')[sku];
  if (!per) throw new Error(`Ingombro del packaging ${sku} non definito`);
  const u = D(units);
  return u.lte(0) ? 0 : u.div(per).ceil().toNumber();
}
/** Posti dei finiti confezionati: `ceil(unità / unità per pallet del formato)`. */
export function finishedPlaces(reg: BalanceRegistry, formatId: string, units: DecimalLike): number {
  const f = packFormat(reg, formatId);
  if (!f || f.unita_pallet === 0) return 0;
  const u = D(units);
  return u.lte(0) ? 0 : u.div(f.unita_pallet).ceil().toNumber();
}
/** Posti aggiuntivi che un ingresso di `add` unità richiede, dato lo stock presente e quello già in arrivo dello stesso SKU. */
export function pkgPlacesDelta(reg: BalanceRegistry, sku: PkgSku, present: DecimalLike, incoming: DecimalLike, add: DecimalLike): number {
  const base = D(present).plus(incoming);
  return pkgPlaces(reg, sku, base.plus(add)) - pkgPlaces(reg, sku, base);
}

/** Costo storico FIFO di `units` unità da lotti ordinati per ingresso (nessun prezzo corrente, nessuna media inventata). */
export function fifoCost(lots: ReadonlyArray<{ id: string; quantity: DecimalLike; bookValue: DecimalLike }>, units: DecimalLike): { costEur: Decimal; picks: Array<{ id: string; units: Decimal; costEur: Decimal }>; shortUnits: Decimal } {
  let need = D(units); let cost = D(0); const picks: Array<{ id: string; units: Decimal; costEur: Decimal }> = [];
  for (const l of lots) {
    if (need.lte(0)) break;
    const q = D(l.quantity); if (q.lte(0)) continue;
    const take = q.lt(need) ? q : need;
    const c = D(l.bookValue).times(take).div(q).toDecimalPlaces(4);
    picks.push({ id: l.id, units: take, costEur: c }); cost = cost.plus(c); need = need.minus(take);
  }
  return { costEur: roundCent(cost), picks, shortUnits: need.gt(0) ? need : D(0) };
}

// ------------------------------------------------------------------------------------------------ OE-071 scadenze
export type ExpiryState = 'ok' | 'discount' | 'expired' | 'no_expiry';
/**
 * Mensa trattata (Master §7 «Conservazione mensa»): sconto `overage_discount_month` per mese oltre `discount_from_month`
 * del metodo dalla data di trattamento; la scadenza blocca vendita e uso. Nessun reset con travaso o confezionamento.
 */
export function tableExpiry(reg: BalanceRegistry, clock: ClockModel, method: string, treatedAt: Date, expiresAt: Date | null, now: Date) {
  const c = methodCfg(reg, method);
  const monthH = clock.monthRealH.toNumber();
  const ageMonths = Math.max(0, (now.getTime() - treatedAt.getTime()) / 3_600_000 / monthH);
  const over = ageMonths > c.discount_from_month ? Math.ceil(ageMonths - c.discount_from_month) : 0; // mesi (anche iniziati) oltre la soglia
  const discount = Math.min(1, over * reg.param<number>('mensa.overage_discount_month'));
  const expired = expiresAt ? now.getTime() >= expiresAt.getTime() : false;
  const state: ExpiryState = expired ? 'expired' : discount > 0 ? 'discount' : expiresAt ? 'ok' : 'no_expiry';
  return { ageMonths, discountFromMonth: c.discount_from_month, expiryMonth: c.expiry_month, discount: expired ? 1 : discount, state };
}

// ------------------------------------------------------------------------------------------------ P0-18 tare e peso lordo
/** Tare definitive in kg (3.5.22.5): per unità di formato, per cartone e per pallet. */
export function tareKg(reg: BalanceRegistry, key: string): number {
  const t = reg.param<Record<string, number>>('packaging.tare_kg_by_format')[key];
  if (typeof t !== 'number' || !Number.isFinite(t) || t < 0) throw new Error(`Tara non definita per ${key}`);
  return t;
}
/**
 * Massa del contenuto di `netQty` netti del formato: olio in litri × `oil.density_kg_L`; olive e patè nel netto
 * dichiarato in kg (peso sgocciolato dei lotti; la salamoia di governo non è una massa del registro: Master §7
 * «sale/soda/acqua come costi astratti di processo»).
 */
export function contentMassKg(reg: BalanceRegistry, formatId: string, netQty: DecimalLike): Decimal {
  const f = packFormat(reg, formatId);
  if (!f) throw new Error(`Formato ${formatId} inesistente`);
  return f.famiglia === 'olio' ? D(netQty).times(reg.param<number>('oil.density_kg_L')) : D(netQty);
}
/** Peso lordo (Master §7, 3.5.22.5): contenuto + tara unitaria × unità + tara cartone × cartoni + tara pallet × pallet. */
export function grossWeight(reg: BalanceRegistry, formatId: string, i: { units: DecimalLike; cartons?: DecimalLike; pallets?: DecimalLike }) {
  const f = packFormat(reg, formatId);
  if (!f) throw new Error(`Formato ${formatId} inesistente`);
  const units = D(i.units); const cartons = D(i.cartons ?? 0); const pallets = D(i.pallets ?? 0);
  const contentKg = contentMassKg(reg, formatId, units.times(f.netto));
  const unitTareKg = units.times(tareKg(reg, formatId)); const cartonTareKg = cartons.times(tareKg(reg, 'carton')); const palletTareKg = pallets.times(tareKg(reg, 'pallet'));
  return { contentKg, unitTareKg, cartonTareKg, palletTareKg, tareKg: unitTareKg.plus(cartonTareKg).plus(palletTareKg), grossKg: contentKg.plus(unitTareKg).plus(cartonTareKg).plus(palletTareKg) };
}
export interface TareCheck { id: string; ok: boolean; detail: string }
/**
 * Verifica delle tare approvate (P0-18) contro densità, netto, unità per cartone/pallet e capacità del registro.
 * Ciò che il registro non definisce (salamoia, volumi delle olive, limiti di carico) è dichiarato, mai inventato.
 */
export function verifyTares(reg: BalanceRegistry) {
  const formats = reg.param<Array<{ id: string; formato: string; famiglia: string; netto: number; unita_pallet: number; unita_cartone: number; cartoni_pallet: number }>>('packaging.formats');
  const density = reg.param<number>('oil.density_kg_L');
  const checks: TareCheck[] = [];
  const rows = formats.map((f) => {
    const t = tareKg(reg, f.id);
    const unit = grossWeight(reg, f.id, { units: 1 });
    const autonomous = f.unita_pallet === 0;
    const pallet = autonomous ? null : grossWeight(reg, f.id, { units: f.unita_pallet, cartons: f.unita_cartone > 0 ? f.cartoni_pallet : 0, pallets: 1 });
    checks.push({ id: `${f.id}.tara_positiva`, ok: t > 0, detail: `tara ${t} kg` });
    checks.push({ id: `${f.id}.tara_minore_contenuto`, ok: D(t).lt(unit.contentKg), detail: `tara ${t} kg < contenuto ${unit.contentKg.toFixed(3)} kg` });
    if (f.famiglia === 'olio') checks.push({ id: `${f.id}.densita`, ok: unit.contentKg.eq(D(f.netto).times(density)), detail: `${f.netto} L × ${density} kg/L = ${unit.contentKg.toFixed(3)} kg` });
    if (!autonomous && f.unita_cartone > 0) checks.push({ id: `${f.id}.unita_cartoni_pallet`, ok: f.unita_cartone * f.cartoni_pallet === f.unita_pallet, detail: `${f.unita_cartone} × ${f.cartoni_pallet} = ${f.unita_pallet} unità per pallet` });
    return { id: f.id, formato: f.formato, famiglia: f.famiglia, netto: f.netto, unit: f.famiglia === 'olio' ? 'L' : 'kg', tareKg: t, contentKg: unit.contentKg.toNumber(), unitGrossKg: unit.grossKg.toNumber(),
      tareShare: D(t).div(unit.grossKg).toNumber(), autonomous, unitsPerPallet: f.unita_pallet, cartonsPerPallet: f.unita_cartone > 0 ? f.cartoni_pallet : 0,
      pallet: pallet ? { contentKg: pallet.contentKg.toNumber(), tareKg: pallet.tareKg.toNumber(), grossKg: pallet.grossKg.toNumber() } : null };
  });
  for (const k of ['carton', 'pallet']) checks.push({ id: `${k}.tara_positiva`, ok: tareKg(reg, k) > 0, detail: `tara ${tareKg(reg, k)} kg` });
  const drum = rows.find((r) => r.id === 'PK04')!; const ibc = rows.find((r) => r.id === 'PK08')!;
  const drumsPerEq = reg.param<number>('logistics.drums_per_equiv_pallet'); const ibcPerEq = reg.param<number>('logistics.ibc_per_equiv_pallet');
  return {
    rows, checks, ok: checks.every((c) => c.ok),
    equivalents: { drumsPerEquivPallet: drumsPerEq, drumEquivGrossKg: drumsPerEq * drum.unitGrossKg, ibcPerEquivPallet: ibcPerEq, ibcEquivGrossKg: ibcPerEq * ibc.unitGrossKg },
    notDefined: [
      'Salamoia o liquido di governo: nessuna massa nel registro (Master §7: sale, soda e acqua come costi astratti di processo); il netto delle olive e dei patè è il peso sgocciolato dei lotti e il lordo non include liquido di governo.',
      'Capacità volumetrica dei formati olive e patè e del fusto: nessun volume nel registro (il riferimento storico v3.5.21 cita un fusto da 220 L con 150 kg netti, non normativo).',
      'Limiti di carico per pallet o per mezzo: non definiti nel registro né nel Master; nessun limite applicato. La verifica dei mezzi resta legata alla logistica (P0-09).',
    ],
  };
}

// ------------------------------------------------------------------------------------------------ confezionamento definitivo
/**
 * Compatibilità formato/referenza (Master §7 «Catalogo canale/SKU da allowed_channels_by_reference e vincoli di ricetta»):
 * olive e patè per cultivar, metodo e prodotto; CA solo sulla riga ST (PK01/PK02). L'olio usa i formati olio (IM),
 * escluso il lampante; il blend non ha righe di catalogo per cultivar e resta confezionabile nei formati olio.
 */
export type PackReference = { blocked: string } | { line: 'IM' | 'CF' | 'ST'; key: string | null };
export function packReference(reg: BalanceRegistry, i: { formatId: string; oil: boolean; cultivar: string | null; method?: string | null; product?: string | null }): PackReference {
  const f = packFormat(reg, i.formatId);
  if (!f) return { blocked: `Formato ${i.formatId} inesistente` };
  if (f.unita_pallet === 0) return { blocked: `${f.id} è un contenitore autonomo: travaso diretto (OE-067), non IM/CF` };
  if (i.oil) return f.famiglia === 'olio' ? { line: 'IM', key: i.cultivar ? `${i.cultivar}|IM|olio GDO|IM|${f.id}` : null } : { blocked: 'Olio solo nei formati olio (PK05, PK06, PK07)' };
  if (f.famiglia === 'olio') return { blocked: 'Olive e patè non vanno nei formati olio' };
  const line = i.method === 'CA' ? 'ST' : 'CF';
  const key = `${i.cultivar}|${i.method}|${i.product} GDO|${line}|${f.id}`;
  const table = reg.param<Record<string, string[]>>('packaging.allowed_channels_by_reference');
  if (!table[key]) return { blocked: `Referenza ${i.cultivar} ${i.method} ${i.product} non prevista nel formato ${f.id}${i.method === 'CA' ? ' (Californiana solo PK01/PK02 dopo ST)' : ''}` };
  return { line, key };
}
/** Modalità di conservazione dell'olio confezionato (`oil.storage.modes`): bottiglie → dark_bottle, latta → tin, fusti/IBC → drum_ibc. */
export function packagedOilMode(formatId: string): 'dark_bottle' | 'tin' | 'drum_ibc' {
  if (formatId === 'PK07') return 'tin';
  if (formatId === 'PK08' || formatId === 'PK04') return 'drum_ibc';
  return 'dark_bottle';
}
/**
 * Scadenza del confezionato mensa (Master §7: «limite più breve metodo/formato», «non resettare con confezionamento»):
 * mesi di `mensa.format_expiry_month` dalla data di confezionamento se fornita (legacy: dal trattamento); mai oltre la scadenza
 * del lotto. Chiavi: DO/SV secchiello (PK03) → `*_bucket`, vasetto (PK01/PK02) → `*_jar`; DO schiacciate →
 * `crushed_unpasteurized`; SV condite → `seasoned_unpasteurized`; patè → `seasoned_pate_pasteurized`.
 */
export function packagedTableExpiry(reg: BalanceRegistry, clock: ClockModel, i: { method: string; product: string; formatId: string; lotExpiresAt: Date | null; packagedAt?: Date }) {
  const m = reg.param<Record<string, number>>('mensa.format_expiry_month');
  const key = i.product === 'pate' ? 'seasoned_pate_pasteurized' : i.product === 'schiacciate' ? 'crushed_unpasteurized' : i.product === 'condite' ? 'seasoned_unpasteurized'
    : ['DO', 'SV'].includes(i.method) ? `${i.method}_${i.formatId === 'PK03' ? 'bucket' : 'jar'}` : null;
  const months = key ? m[key] : undefined;
  if (!i.lotExpiresAt || months === undefined) return { expiresAt: i.lotExpiresAt, formatKey: key && months !== undefined ? key : null, formatMonths: months ?? null };
  const monthMs = clock.monthRealH.times(3_600_000).toNumber();
  const treatedAt = i.packagedAt?.getTime() ?? (i.lotExpiresAt.getTime() - methodCfg(reg, i.method).expiry_month * monthMs);
  const cap = new Date(Math.round(treatedAt + months * monthMs));
  return { expiresAt: cap.getTime() < i.lotExpiresAt.getTime() ? cap : i.lotExpiresAt, formatKey: key, formatMonths: months };
}
/**
 * Pipeline CF→ST della Californiana (Master §7: «parallela su tranche, output finale solo dopo batch ST completo»):
 * il batch k parte quando CF ha prodotto `min(k·batchKg, kg)` e ST ha finito il batch precedente.
 */
export function caPipelineRealH(cfRatePerRealH: DecimalLike, kg: DecimalLike, st: { batches: number; batchKg: number; realH: DecimalLike }): Decimal {
  const r = D(cfRatePerRealH); const K = D(kg); const b = D(st.realH).div(st.batches);
  let end = D(0);
  for (let k = 1; k <= st.batches; k++) {
    const produced = D(k * st.batchKg).gt(K) ? K : D(k * st.batchKg);
    const ready = produced.div(r);
    end = (ready.gt(end) ? ready : end).plus(b);
  }
  return end;
}

// ------------------------------------------------------------------------------------------------ P0-19 pulizia, P0-20 reso
/** Costo di un ciclo di pulizia del contenitore riutilizzabile (3.5.22.5: PK04 5 €, PK08 15 €). */
export function containerCleaningEur(reg: BalanceRegistry, formatId: string): Decimal {
  const v = reg.param<Record<string, number>>('packaging.container_cleaning_eur')[formatId];
  if (typeof v !== 'number' || v < 0) throw new Error(`Costo di pulizia non definito per ${formatId}`);
  return D(v);
}
/**
 * Quota d'uso al riempimento (Master §7: «riuso su contenitore proprio ammortamento/uso e pulizia/reso solo se
 * effettivo»): costo d'acquisto / `packaging.container_reuse_reference_uses` più la pulizia capitalizzata del ciclo,
 * mai oltre il valore residuo del contenitore. Il riferimento non è una durata garantita: nessuna dismissione automatica.
 */
export function containerUseCharge(reg: BalanceRegistry, c: { purchaseEur: DecimalLike; bookValueEur: DecimalLike; pendingCleaningEur: DecimalLike }): Decimal {
  const per = D(c.purchaseEur).div(reg.param<number>('packaging.container_reuse_reference_uses'));
  const want = per.plus(c.pendingCleaningEur);
  const book = D(c.bookValueEur);
  return (want.gt(book) ? book : want).toDecimalPlaces(4);
}
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
/** Primo slot di reso dei vuoti (giovedì alle 20:00 UTC, 3.5.22.5) non anteriore a `from`; fisso in UTC, senza ora legale. */
export function nextEmptyReturnAt(reg: BalanceRegistry, from: Date): Date {
  const day = WEEKDAYS.indexOf(reg.param<string>('clock.empty_return_weekday'));
  const hour = reg.param<number>('clock.empty_return_utc_hour');
  if (day < 0) throw new Error('Giorno dei resi non valido');
  const d = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), from.getUTCDate(), hour, 0, 0, 0));
  d.setUTCDate(d.getUTCDate() + ((day - d.getUTCDay() + 7) % 7));
  if (d.getTime() < from.getTime()) d.setUTCDate(d.getUTCDate() + 7);
  return d;
}
