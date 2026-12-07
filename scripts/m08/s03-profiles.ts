/**
 * M08-S03 — Simulazioni economiche riproducibili di sette profili con le regole approvate (Balance 3.5.22.10).
 * Funzioni pure del dominio (stesse usate dai servizi): rating (P, S, E), DSCR storico e prospettico, patrimonio
 * prudenziale, credito fornitori P0-13, cap bancario, limite del fido (non concedibile: MIG-DISC-31), preventivo del
 * finanziamento con garanzia, rata, liquidità residua, motivi di rifiuto; rimborso anticipato con rate scadute.
 * Input sintetici dichiarati qui sotto (nessun coefficiente alterato). Uso: npx tsx scripts/m08/s03-profiles.ts [OUT_DIR]
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { loadBalance } from '@olive/balance/v3522';
import { D } from '@olive/simulation';
import { earlyRepaymentQuote, equityScore, frenchInstallment, loanQuote, prospectiveDscr, punctualityScore, quoteApprovable, ratingNormalization, ratingUpdate, revolvingTerms, serviceCapacityScore, type CollateralKind } from '@olive/simulation/v3522';

const reg = loadBalance(); const n = ratingNormalization(reg)!; const H = 3_600_000;
interface Profile {
  name: string; prevClass: string | null; closedAnnate: number; cashEur: number; assetsEur: number; liabilitiesEur: number; nrvWriteDownEur: number; supplierExposureEur: number;
  ocf: number[]; revenue: number[]; existingServiceEur: number; obligations: Array<{ amount: number; dueH: number; paidH: number | null }>; arrearsEur: number; arrearsH: number;
  request: { purpose: string; priceEur: number; principalEur: number; annate: number; collateral: CollateralKind; life: number | null };
}
const onTime = (k: number, amount: number) => Array.from({ length: k }, (_, i) => ({ amount, dueH: i * 10, paidH: i * 10 }));
const P: Profile[] = [
  { name: '1. Startup senza storico', prevClass: null, closedAnnate: 0, cashEur: 250000, assetsEur: 250000, liabilitiesEur: 0, nrvWriteDownEur: 0, supplierExposureEur: 0, ocf: [], revenue: [], existingServiceEur: 0, obligations: [], arrearsEur: 0, arrearsH: 0,
    request: { purpose: 'building', priceEur: 172512.5, principalEur: 120000, annate: 10, collateral: 'site', life: 30 } },
  { name: '2. Agricola patrimonializzata', prevClass: 'BBB', closedAnnate: 3, cashEur: 120000, assetsEur: 720000, liabilitiesEur: 50000, nrvWriteDownEur: 0, supplierExposureEur: 30000, ocf: [90000, 110000, 100000], revenue: [300000, 320000, 310000], existingServiceEur: 0, obligations: onTime(12, 4000), arrearsEur: 0, arrearsH: 0,
    request: { purpose: 'land', priceEur: 200000, principalEur: 110000, annate: 15, collateral: 'land_plot', life: null } },
  { name: '3. Industriale con leva', prevClass: 'BBB', closedAnnate: 3, cashEur: 100000, assetsEur: 900000, liabilitiesEur: 560000, nrvWriteDownEur: 0, supplierExposureEur: 40000, ocf: [95000, 105000, 100000], revenue: [600000, 650000, 640000], existingServiceEur: 70000, obligations: onTime(9, 23000), arrearsEur: 0, arrearsH: 0,
    request: { purpose: 'new_machine', priceEur: 150000, principalEur: 100000, annate: 7, collateral: 'ind_asset', life: null } },
  { name: '4. Commerciale con crediti verso clienti', prevClass: 'BBB', closedAnnate: 3, cashEur: 60000, assetsEur: 410000, liabilitiesEur: 120000, nrvWriteDownEur: 15000, supplierExposureEur: 50000, ocf: [60000, 70000, 65000], revenue: [500000, 520000, 540000], existingServiceEur: 0,
    obligations: [...onTime(190, 100), ...Array.from({ length: 10 }, (_, i) => ({ amount: 100, dueH: i, paidH: i + 12 })), ...onTime(5, 10000)], arrearsEur: 0, arrearsH: 0,
    request: { purpose: 'building', priceEur: 120000, principalEur: 90000, annate: 15, collateral: 'site_expansion', life: 30 } },
  { name: '5. Redditizia ma illiquida', prevClass: 'A', closedAnnate: 2, cashEur: 5000, assetsEur: 700000, liabilitiesEur: 200000, nrvWriteDownEur: 0, supplierExposureEur: 20000, ocf: [80000, 90000], revenue: [400000, 420000], existingServiceEur: 30000, obligations: onTime(6, 10000), arrearsEur: 0, arrearsH: 0,
    request: { purpose: 'silo', priceEur: 18000, principalEur: 10000, annate: 5, collateral: 'ind_asset', life: 40 } },
  { name: '6. In perdita', prevClass: 'BBB', closedAnnate: 3, cashEur: 80000, assetsEur: 400000, liabilitiesEur: 150000, nrvWriteDownEur: 0, supplierExposureEur: 10000, ocf: [-20000, -10000, -15000], revenue: [150000, 140000, 130000], existingServiceEur: 25000, obligations: onTime(6, 8000), arrearsEur: 0, arrearsH: 0,
    request: { purpose: 'upgrade', priceEur: 40000, principalEur: 28000, annate: 5, collateral: 'asset_upgrade', life: null } },
  { name: '7. Insolvente', prevClass: 'BB', closedAnnate: 3, cashEur: 0, assetsEur: 300000, liabilitiesEur: 240000, nrvWriteDownEur: 0, supplierExposureEur: 25000, ocf: [10000, -5000, 2000], revenue: [100000, 80000, 70000], existingServiceEur: 30000,
    obligations: [...onTime(3, 15000), { amount: 15000, dueH: 100, paidH: null }, { amount: 15000, dueH: 110, paidH: null }], arrearsEur: 30000, arrearsH: 200,
    request: { purpose: 'new_machine', priceEur: 30000, principalEur: 20000, annate: 5, collateral: 'ind_asset', life: null } },
];
const fmt = (x: number | null) => (x === null ? '—' : x.toLocaleString('it-IT', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
const rows = P.map((p) => {
  const pn = p.assetsEur - p.liabilitiesEur; const pe = pn - p.nrvWriteDownEur; const pa = p.assetsEur - p.nrvWriteDownEur;
  const Pn = punctualityScore(p.obligations.map((o) => ({ amount: o.amount, dueAt: o.dueH * H, paidAt: o.paidH === null ? null : o.paidH * H })), 10_000 * H, n);
  const avgOcf = p.ocf.length ? p.ocf.reduce((a, b) => a + b, 0) / p.ocf.length : null;
  const S = serviceCapacityScore(avgOcf, p.existingServiceEur, n); const E = equityScore(pe, pa, n);
  const severe = pe > 0 && p.arrearsEur > reg.param<number>('finance.severe_overdue_equity_fraction') * pe && p.arrearsH >= reg.param<number>('finance.severe_duration_h');
  const r = ratingUpdate(reg, n, { closedAnnate: p.closedAnnate, punctuality: Pn.score, serviceCapacity: S.score, equity: E.score, previousClass: p.prevClass, severeInsolvency: severe, negativeEquity: pe < 0 });
  const supplier = Math.max(0, 0.2 * Math.max(pe, 0) - p.supplierExposureEur);
  const committed = D(p.liabilitiesEur > 0 && p.existingServiceEur > 0 ? p.liabilitiesEur - p.supplierExposureEur : 0);
  const q = loanQuote(reg, { purpose: p.request.purpose, assetPriceEur: D(p.request.priceEur), requestedEur: D(p.request.principalEur), durationAnnate: p.request.annate }, {
    rating: r.cls, ratingDynamic: true, prudentialEquityEur: D(pe), committedEur: committed, availableCashEur: D(p.cashEur), averageOperatingCashFlow: avgOcf === null ? null : D(avgOcf), existingServiceEur: D(p.existingServiceEur),
    collateral: { kind: p.request.collateral, owned: true, starterConcession: false, onRentedProperty: false, alreadyEncumbered: false, priceEur: D(p.request.priceEur), bookValueEur: null }, assetLifeAnnate: p.request.life,
    stateBlocks: severe ? [{ code: 'SEVERE_INSOLVENCY', reason: 'Insolvenza grave: nessun nuovo credito' }] : p.arrearsEur > 0 ? [{ code: 'STATE_INSOLVENT', reason: 'Obbligazioni scadute oltre la grace: nessun nuovo credito' }] : [] });
  const ok = quoteApprovable(q);
  const fido = revolvingTerms(reg, { equityEur: D(pe), closedAnnateRevenue: p.revenue.map((x) => D(x)), committedEur: committed, rating: r.cls, dynamic: true, averageOperatingCashFlow: avgOcf === null ? null : D(avgOcf), existingServiceEur: D(p.existingServiceEur) });
  const dscrHist = p.existingServiceEur > 0 && avgOcf !== null ? avgOcf / p.existingServiceEur : null;
  const reasons = [...q.blocks.map((b) => b.reason), ...q.checks.filter((c) => c.ok !== true).map((c) => `${c.label}: ${c.detail}`)];
  return { profile: p.name, input: p, pn, pe, ratingStart: p.prevClass ?? reg.param<string>('finance.rating_start'), ratingEnd: r.cls, score: r.score, reason: r.reason, P: Pn.score, S: S.score, E: E.score, dscrHist,
    dscrProspective: q.dscrProspective, supplierCreditEur: supplier, capEur: Number(q.globalCapEur), fidoUpperBoundEur: Number(fido.upperBoundEur), fidoBlocks: fido.blocks.map((b) => b.code),
    requestedEur: p.request.principalEur, approvedEur: ok ? p.request.principalEur : 0, collateralFinanceableEur: q.collateralFinanceableEur, installmentEur: q.installmentEur, rate: q.rate,
    residualCashEur: ok ? p.cashEur - Number(q.ownShareEur) : p.cashEur, approved: ok, reasons };
});
// rimborso anticipato con rate scadute: capitale contato una volta
const loan = D(100000); const rate = 0.035; const inst = frenchInstallment(loan, rate, 10); const int1 = loan.times(rate); const prin1 = inst.minus(int1);
const early = earlyRepaymentQuote({ outstanding: loan, rate, lastDueOrStart: new Date(168 * H), at: new Date((168 + 84) * H), seasonRealH: 168, overdue: int1, feeRate: reg.param<number>('finance.early_repayment_fee') });
const earlyCheck = { installmentEur: inst.toFixed(2), overduePrincipalEur: prin1.toFixed(2), overdueInterestEur: int1.toFixed(2), ...early,
  note: 'Rata 1 scaduta e non pagata: la sua quota capitale resta nel capitale residuo (100.000) e non è sommata di nuovo; si aggiungono solo gli interessi scaduti e il pro rata dall’ultima scadenza.' };
const md = ['# M08-S03 — Simulazioni dei profili (Balance 3.5.22.10)', '', 'Input sintetici dichiarati in `scripts/m08/s03-profiles.ts`; funzioni pure del dominio; coefficienti del registro invariati.', '',
  '| Profilo | PN | Patrimonio prudenziale | Rating iniziale → finale (punteggio) | P | S | E | DSCR storico | DSCR prospettico | Credito fornitori disp. | Cap bancario | Fido (limite, non concedibile) | Richiesto | Approvato | Garanzia finanziabile | Rata | Liquidità residua | Motivi di rifiuto |',
  '|---|---:|---:|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|',
  ...rows.map((r) => `| ${r.profile} | ${fmt(r.pn)} | ${fmt(r.pe)} | ${r.ratingStart} → ${r.ratingEnd} (${r.score}, ${r.reason}) | ${r.P.toFixed(2)} | ${r.S.toFixed(2)} | ${r.E.toFixed(2)} | ${r.dscrHist === null ? '—' : r.dscrHist.toFixed(2)} | ${r.dscrProspective === null ? '—' : r.dscrProspective.toFixed(2)} | ${fmt(r.supplierCreditEur)} | ${fmt(r.capEur)} | ${fmt(r.fidoUpperBoundEur)} | ${fmt(r.requestedEur)} | ${fmt(r.approvedEur)} | ${r.collateralFinanceableEur ?? '—'} | ${r.installmentEur ?? '—'} | ${fmt(r.residualCashEur)} | ${r.reasons.join('; ') || '—'} |`),
  '', '## Rimborso anticipato con rata scaduta', '', '```json', JSON.stringify(earlyCheck, null, 2), '```', ''].join('\n');
const out = process.argv[2] ?? 'docs/test-evidence/m08-s03'; mkdirSync(out, { recursive: true });
writeFileSync(`${out}/profiles.md`, md); writeFileSync(`${out}/profiles.json`, JSON.stringify({ rows, earlyCheck }, null, 2));
console.log(md);
