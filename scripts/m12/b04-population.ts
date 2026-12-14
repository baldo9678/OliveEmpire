/**
 * M12-B04 §6 — Calibrazione NPC per popolazioni distrettuali miste (1…250 aziende attive per distretto).
 *
 * Modello di mercato di UNA annata con le stesse funzioni pure del motore alpha (simulation/v3522/alpha-npc.ts):
 * riserve d'offerta per azienda ritagliate dal tetto distrettuale condiviso (primo arrivato), domanda NPC unica per
 * distretto e prodotto, prezzi integrali `npcSupplyTotal`/`npcDemandTotal`, guardie e elasticità del registro.
 * Le grandezze per azienda che dipendono dall'agronomia e dagli impianti sono MISURATE nella simulazione completa a 10
 * annate di M12-B03 (docs/m12-b03/final10/*.json, annata 3) e dichiarate qui: non sono parametri nuovi.
 *
 * Comportamento razionale (come nella simulazione completa): l'industriale compra finché il prezzo marginale d'acquisto
 * non supera 0,9 × il valore atteso della materia prima (prezzo marginale di vendita al netto della lavorazione),
 * poi vende alla domanda NPC residua. Ordine d'arrivo pseudo-casuale riproducibile.
 *
 * Uso: npx tsx scripts/m12/b04-population.ts [out.json]   (SIM_PARAMS per k, f, m, lambda, lambdaSemi)
 */
import { writeFileSync } from 'node:fs';
import { loadBalance } from '@olive/balance/v3522';
import { D, uniform } from '@olive/simulation';
import { bulkOilPrice, npcDemandTotal, npcSupplyTotal, tableSemiPrice } from '@olive/simulation/v3522';

const reg = loadBalance();
const P = { k: 1, f: 0.1, m: 1.2, lambda: 0.25, lambdaSemi: 0.25, ...(JSON.parse(process.env.SIM_PARAMS ?? '{}') as Record<string, number>) };
const OUT = process.argv[2] ?? 'docs/m12-b04/popolazioni.json';
const district = (id: string) => reg.param<Array<{ district_id: string; cultivar: string; ha_totali: number }>>('land.districts').find((d) => d.district_id === id)!;
const yieldT = (c: string) => reg.param<number>(`cultivars.${c}.yield_T_kg_ha`) * reg.param<number>('agriculture.tech.T.yield_factor');
const rp = reg.param<{ baseline_oil_density: number; baseline_cultivar: Record<string, { fresh_oil_eur_kg: number; fresh_table_eur_kg: number | null; oil_mass_fraction: number }> }>('market.reference_pass_through');

// Misure della simulazione completa (M12-B03, scenario A, annata 3), per azienda e annata
const M = {
  farmHa: 10, poHarvestKg: 60449, pmHarvestKg: 58939, pmTableShare: 55397 / 58939,
  frReserveKg: 782143, frYieldLkg: 0.2486, frProcessEurKg: 0.14, frQualityFactor: 5.9959 / 5.2077 / 0.98, // qualità media del lotto (≈ Q97)
  frFixedEur: 20701.5 + 6255 + 1934.18, // affitto, amministrazione, ammortamento
  stReserveKg: 782143, stMaxKg: 54000, stYield: 0.9, stProcessEurKg: (4590 + 12420) / 54000, stFixedEur: 20701.5 + 4482 + 1390.5,
  poCostEur: 7500 + 22855.92 + 1160.26 + 2333.33, pmCostEur: 39600 + 25418.16 + 1372.45 + 2333.33,
};
type Kind = 'PO' | 'PM' | 'FR' | 'ST' | 'IN' | 'PK' | 'DI';
const MIXES: Record<string, Record<Kind, number>> = {
  equilibrata: { PO: 0.30, PM: 0.10, FR: 0.20, ST: 0.10, IN: 0.15, PK: 0.10, DI: 0.05 },
  industriale: { PO: 0.15, PM: 0.05, FR: 0.35, ST: 0.15, IN: 0.20, PK: 0.05, DI: 0.05 },
  agricola: { PO: 0.50, PM: 0.20, FR: 0.10, ST: 0.05, IN: 0.10, PK: 0.03, DI: 0.02 },
};
function split(n: number, mix: Record<Kind, number>): Record<Kind, number> {
  const ks = Object.keys(mix) as Kind[]; const raw = ks.map((k) => mix[k] * n); const base = raw.map(Math.floor);
  let left = n - base.reduce((a, b) => a + b, 0);
  const order = raw.map((r, i) => [r - base[i]!, i] as const).sort((a, b) => b[0] - a[0] || a[1] - b[1]);
  for (const [, i] of order) { if (left-- <= 0) break; base[i]!++; }
  if (n === 1) return { PO: 0, PM: 0, FR: 1, ST: 0, IN: 0, PK: 0, DI: 0 };
  return Object.fromEntries(ks.map((k, i) => [k, base[i]!])) as Record<Kind, number>;
}
const hhi = (xs: number[]) => { const t = xs.reduce((a, b) => a + b, 0); return t > 0 ? xs.reduce((a, x) => a + (x / t) ** 2, 0) : 0; };

function oilChain(n: Record<Kind, number>, seed: string) {
  const d = district('IT-CORATINA-04'); const c = d.cultivar; const b = rp.baseline_cultivar[c]!;
  const farmers = n.PO + n.IN; const playerHa = farmers * M.farmHa;
  const cap = P.f * Math.max(0, d.ha_totali - playerHa) * yieldT(c);
  const d0Bulk = P.lambda * cap * b.oil_mass_fraction / rp.baseline_oil_density;
  const d0Fresh = P.m * farmers * M.poHarvestKg; // potenziale dei giocatori (B01, m)
  const pFresh = D(b.fresh_oil_eur_kg); const bulk = bulkOilPrice(reg, c, 90)!; const pBulk = bulk.pBaseEurL.times(M.frQualityFactor);
  let capLeft = cap; let bulkLeft = d0Bulk; let freshLeft = d0Fresh;
  const actors: Array<{ kind: Kind; id: number }> = [];
  for (const k of ['FR', 'IN', 'PO'] as Kind[]) for (let i = 0; i < n[k]; i++) actors.push({ kind: k, id: actors.length });
  actors.sort((a, z) => uniform(`${seed}:${a.id}`) - uniform(`${seed}:${z.id}`));
  const res: Array<{ kind: Kind; reserveKg: number; boughtKg: number; buyEur: number; soldL: number; sellEur: number; freshSoldKg: number; freshEur: number; marginEur: number }> = [];
  for (const a of actors) {
    const r = { kind: a.kind, reserveKg: 0, boughtKg: 0, buyEur: 0, soldL: 0, sellEur: 0, freshSoldKg: 0, freshEur: 0, marginEur: 0 };
    if (a.kind === 'PO') { // vende il raccolto alla domanda del fresco (residua, condivisa)
      const q = Math.min(M.poHarvestKg, freshLeft); if (q > 0) { r.freshEur = npcDemandTotal(reg, 'fresh_oil', pFresh, d0Fresh, freshLeft, q).toNumber(); freshLeft -= q; r.freshSoldKg = q; }
      r.marginEur = r.freshEur - M.poCostEur; res.push(r); continue;
    }
    const o0 = Math.max(0, Math.min(P.k * M.frReserveKg, capLeft)); capLeft -= o0; r.reserveKg = o0;
    const own = a.kind === 'IN' ? M.poHarvestKg : 0;
    // valore marginale dell'olio prodotto: prezzo marginale di vendita × resa − lavorazione
    const marginalSaleL = (extraL: number) => bulkLeft - extraL > 0 ? pBulk.toNumber() * Math.max(reg.param<[number, number]>('market.price_guard')[0], Math.pow((bulkLeft - extraL) / d0Bulk, 1 / 0.45)) : 0;
    let q = 0;
    if (o0 > 0) {
      let lo = 0, hi = o0;
      for (let it = 0; it < 50; it++) {
        const mid = (lo + hi) / 2; const ratio = Math.min(reg.param<[number, number]>('market.price_guard')[1], Math.pow(o0 / Math.max(1e-9, o0 - mid), 1 / 1.4));
        const mBuy = pFresh.toNumber() * ratio; const mVal = 0.9 * (marginalSaleL((own + mid) * M.frYieldLkg) * M.frYieldLkg - M.frProcessEurKg);
        if (mBuy <= mVal) lo = mid; else hi = mid;
      }
      q = Math.floor(lo / 500) * 500;
      if (q > 0) { r.buyEur = npcSupplyTotal(reg, 'fresh_oil', pFresh, o0, o0, q).toNumber(); r.boughtKg = q; }
    }
    const L = (own + q) * M.frYieldLkg; const sell = Math.min(L, bulkLeft);
    if (sell > 0) { r.sellEur = npcDemandTotal(reg, 'bulk_oil', pBulk, d0Bulk, bulkLeft, sell).toNumber(); bulkLeft -= sell; r.soldL = sell; }
    r.marginEur = r.sellEur - r.buyEur - (own + q) * M.frProcessEurKg - M.frFixedEur - (a.kind === 'IN' ? M.poCostEur : 0);
    res.push(r);
  }
  const by = (k: Kind) => res.filter((x) => x.kind === k);
  const avg = (xs: typeof res, f: (x: (typeof res)[number]) => number) => (xs.length ? xs.reduce((s, x) => s + f(x), 0) / xs.length : null);
  const soldL = res.reduce((s, x) => s + x.soldL, 0); const sellEur = res.reduce((s, x) => s + x.sellEur, 0);
  const bought = res.reduce((s, x) => s + x.boughtKg, 0); const buyEur = res.reduce((s, x) => s + x.buyEur, 0);
  const fresh = res.reduce((s, x) => s + x.freshSoldKg, 0); const freshEur = res.reduce((s, x) => s + x.freshEur, 0);
  const industrials = res.filter((x) => x.kind !== 'PO');
  return {
    district: d.district_id, capKg: Math.round(cap), allocatedKg: Math.round(cap - capLeft), capAllocatedPct: cap ? (cap - capLeft) / cap : 0,
    reserveZeroShare: industrials.length ? industrials.filter((x) => x.reserveKg === 0).length / industrials.length : null,
    bulk: { d0L: Math.round(d0Bulk), soldL: Math.round(soldL), consumedPct: d0Bulk ? soldL / d0Bulk : 0, avgEurL: soldL ? sellEur / soldL : null, pBaseEurL: pBulk.toNumber(), hhi: hhi(industrials.map((x) => x.soldL)) },
    freshBuy: { boughtKg: bought, avgEurKg: bought ? buyEur / bought : null, seedEurKg: b.fresh_oil_eur_kg },
    freshSell: { d0Kg: Math.round(d0Fresh), soldKg: Math.round(fresh), avgEurKg: fresh ? freshEur / fresh : null, seedEurKg: b.fresh_oil_eur_kg },
    p2pSpreadEurKg: bought && fresh ? buyEur / bought - freshEur / fresh : null,
    marginPerCompany: { PO: avg(by('PO'), (x) => x.marginEur), FR: avg(by('FR'), (x) => x.marginEur), IN: avg(by('IN'), (x) => x.marginEur) },
    lossMaking: { FR: by('FR').filter((x) => x.marginEur < 0).length, IN: by('IN').filter((x) => x.marginEur < 0).length, PO: by('PO').filter((x) => x.marginEur < 0).length },
  };
}

function tableChain(n: Record<Kind, number>, seed: string) {
  const d = district('IT-NOCELLARA-03'); const c = d.cultivar; const b = rp.baseline_cultivar[c]!;
  const playerHa = n.PM * M.farmHa;
  const cap = P.f * Math.max(0, d.ha_totali - playerHa) * yieldT(c);
  const d0Semi = P.lambdaSemi * cap; const d0Fresh = P.m * n.PM * M.pmHarvestKg;
  const pFresh = D(b.fresh_table_eur_kg!); const pSemi = tableSemiPrice(reg, c, 'GR', 'intere')!.pRefEurKg;
  let capLeft = cap; let semiLeft = d0Semi; let freshLeft = d0Fresh;
  const actors: Array<{ kind: Kind; id: number }> = [];
  for (const k of ['ST', 'PM'] as Kind[]) for (let i = 0; i < n[k]; i++) actors.push({ kind: k, id: actors.length });
  actors.sort((a, z) => uniform(`${seed}:t:${a.id}`) - uniform(`${seed}:t:${z.id}`));
  const res: Array<{ kind: Kind; margin: number; semiKg: number; reserve: number }> = []; let freshEur = 0, fresh = 0, semiEur = 0, semi = 0, buyEur = 0, bought = 0;
  for (const a of actors) {
    if (a.kind === 'PM') {
      const q = Math.min(M.pmHarvestKg * M.pmTableShare, freshLeft); let e = 0; if (q > 0) { e = npcDemandTotal(reg, 'fresh_table', pFresh, d0Fresh, freshLeft, q).toNumber(); freshLeft -= q; }
      fresh += q; freshEur += e; res.push({ kind: 'PM', margin: e - M.pmCostEur, semiKg: 0, reserve: 0 }); continue;
    }
    const o0 = Math.max(0, Math.min(P.k * M.stReserveKg, capLeft)); capLeft -= o0;
    const q = Math.min(M.stMaxKg, o0); let be = 0, se = 0, s = 0;
    if (q > 0) { be = npcSupplyTotal(reg, 'fresh_table', pFresh, o0, o0, q).toNumber(); s = Math.min(q * M.stYield, semiLeft); if (s > 0) { se = npcDemandTotal(reg, 'table_semi', pSemi, d0Semi, semiLeft, s).toNumber(); semiLeft -= s; } }
    bought += q; buyEur += be; semi += s; semiEur += se;
    res.push({ kind: 'ST', margin: se - be - q * M.stProcessEurKg - M.stFixedEur, semiKg: s, reserve: o0 });
  }
  const avg = (k: Kind) => { const xs = res.filter((x) => x.kind === k); return xs.length ? xs.reduce((a, x) => a + x.margin, 0) / xs.length : null; };
  return {
    district: d.district_id, capKg: Math.round(cap), capAllocatedPct: cap ? (cap - capLeft) / cap : 0,
    semi: { d0Kg: Math.round(d0Semi), soldKg: Math.round(semi), consumedPct: d0Semi ? semi / d0Semi : 0, avgEurKg: semi ? semiEur / semi : null, pRefEurKg: pSemi.toNumber(), hhi: hhi(res.filter((x) => x.kind === 'ST').map((x) => x.semiKg)) },
    freshBuy: { avgEurKg: bought ? buyEur / bought : null, seedEurKg: b.fresh_table_eur_kg },
    freshSell: { d0Kg: Math.round(d0Fresh), soldKg: Math.round(fresh), avgEurKg: fresh ? freshEur / fresh : null },
    marginPerCompany: { PM: avg('PM'), ST: avg('ST') }, lossMaking: { PM: res.filter((x) => x.kind === 'PM' && x.margin < 0).length, ST: res.filter((x) => x.kind === 'ST' && x.margin < 0).length },
  };
}

function finishedGoods(n: Record<Kind, number>) {
  // Bacino dei privati del distretto (P0-15) e centro L1 (25 pallet/annata, 600 bottiglie da 1 L): saturazione
  const pool = reg.param<Record<string, number>>('commercial.pool_per_district'); const needs = reg.param<Array<{ type: string; oil_L: number[] | null }>>('commercial.client_needs');
  const sizes = reg.param<Record<string, number[]>>('commercial.customer_size_distribution');
  const oilNeed = (t: string) => { const nd = needs.find((x) => x.type === t)!.oil_L; const s = sizes[t]!; return nd ? pool[t]! * nd.reduce((a, v, i) => a + v * s[i]!, 0) : 0; };
  const centers = n.IN + n.PK; const L1 = reg.param<{ throughput_pallet_annate: number[] }>('commercial.retail').throughput_pallet_annate[0]! * 600;
  const privL = oilNeed('Privato'); const sold = Math.min(privL, centers * L1);
  return { centers, privateNeedL: Math.round(privL), soldL: Math.round(sold), saturationPct: sold / privL, centersToSaturate: Math.ceil(privL / L1),
    horecaNeedL: Math.round(oilNeed('Ristorante') + oilNeed('Hotel') + oilNeed('Gastronomia')),
    packersDistributors: { packers: n.PK, distributors: n.DI, npcAccess: 'nessuna offerta NPC di sfuso o confezionati (bloccato, decisione §5)' } };
}

const NS = [1, 5, 10, 25, 50, 100, 250];
const out: Record<string, unknown> = { generatedBy: 'scripts/m12/b04-population.ts', params: P, measuredFrom: 'docs/m12-b03/final10/A_m1.2_l0.25.json (annata 3)', measures: M, runs: [] as unknown[] };
for (const [mix, shares] of Object.entries(MIXES)) for (const N of NS) {
  const n = split(N, shares);
  (out.runs as unknown[]).push({ mix, N, population: n, oil: oilChain(n, `${mix}:${N}`), table: tableChain(n, `${mix}:${N}`), finished: finishedGoods(n) });
}
writeFileSync(OUT, JSON.stringify(out, null, 1));
const f = (x: number | null | undefined, d = 0) => (x === null || x === undefined ? '—' : x.toLocaleString('it-IT', { maximumFractionDigits: d, minimumFractionDigits: d }));
console.log('| Mix | N | FR/IN/PO | tetto allocato | sfuso: domanda usata | €/L sfuso (Pbase) | HHI sfuso | FR senza riserva | margine FR | margine IN | margine PO | FR in perdita | P2P spread €/kg | semi usata | margine ST | margine PM | centri/saturazione |');
console.log('|---|---:|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|');
for (const r of out.runs as Array<{ mix: string; N: number; population: Record<Kind, number>; oil: ReturnType<typeof oilChain>; table: ReturnType<typeof tableChain>; finished: ReturnType<typeof finishedGoods> }>)
  console.log(`| ${r.mix} | ${r.N} | ${r.population.FR}/${r.population.IN}/${r.population.PO} | ${f(r.oil.capAllocatedPct * 100, 1)}% | ${f(r.oil.bulk.consumedPct * 100, 1)}% | ${f(r.oil.bulk.avgEurL, 2)} (${f(r.oil.bulk.pBaseEurL, 2)}) | ${f(r.oil.bulk.hhi, 3)} | ${r.oil.reserveZeroShare === null ? '—' : f(r.oil.reserveZeroShare * 100, 0) + '%'} | ${f(r.oil.marginPerCompany.FR)} | ${f(r.oil.marginPerCompany.IN)} | ${f(r.oil.marginPerCompany.PO)} | ${r.oil.lossMaking.FR}/${r.population.FR} | ${f(r.oil.p2pSpreadEurKg, 3)} | ${f(r.table.semi.consumedPct * 100, 1)}% | ${f(r.table.marginPerCompany.ST)} | ${f(r.table.marginPerCompany.PM)} | ${r.finished.centers}/${f(r.finished.saturationPct * 100, 0)}% |`);
