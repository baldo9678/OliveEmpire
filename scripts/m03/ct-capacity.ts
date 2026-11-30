import { loadBalance } from '@olive/balance/v3522';
import { agriMachines, ctEquivalentAttachment, ctTariffEurHa, cultivarOperationWindows, passWorkHours, workHPerRealH, plantsPerHa, recommendedKgPerPlant, carrierLitres } from '@olive/simulation/v3522';
const reg = loadBalance(); const W = workHPerRealH(reg, 'agriculture'); const HV = workHPerRealH(reg, 'harvest');
const wins = cultivarOperationWindows(reg, 'Nocellara').filter((w) => w.kind !== 'phytosanitary' || w.passId === 'FT_1');
for (const tech of ['T','I','S'] as const) for (const ha of [10, 50, 250]) {
  const plots = [{ plotId: 'x', ha, tech }]; const pl = ha * plantsPerHa(reg, tech);
  const prof = tech === 'T' ? 'Nocellara' : tech === 'I' ? 'Coratina' : 'Arbequina';
  for (const tier of ['S','M','L'] as const) {
    let realH = 0; let ct = 0; let own = 0; let worst = 0;
    for (const w of wins) {
      const kind = w.kind === 'fertilizer' ? 'concime' : w.kind === 'phytosanitary' ? 'fito' : 'trincia';
      const mat = w.kind === 'fertilizer' ? pl * recommendedKgPerPlant(reg, prof, tech, w.sku!) * w.annualShare : w.kind === 'phytosanitary' ? carrierLitres(reg, plots) : 0;
      const a = ctEquivalentAttachment(reg, kind, tier); const h = passWorkHours(reg, a, plots, 1, mat);
      realH += h.totalH / W; worst = Math.max(worst, (h.totalH / W) / (w.endH - w.startH));
      ct += ctTariffEurHa(reg, kind, tier, tech) * ha;
      const tr = agriMachines(reg).filter((m) => m.asset.startsWith('Trattore'))[{S:0,M:1,L:2}[tier]]!;
      own += h.totalH * (tr.hourlyEur! + a.hourlyEur!);
    }
    const tr = agriMachines(reg).filter((m) => m.asset.startsWith('Trattore'))[{S:0,M:1,L:2}[tier]]!;
    const capex = tr.capex + ctEquivalentAttachment(reg,'concime',tier).capex + ctEquivalentAttachment(reg,'fito',tier).capex + ctEquivalentAttachment(reg,'trincia',tier).capex;
    const fixed = tr.capex/tr.lifeAnnate + ['concime','fito','trincia'].reduce((s,k)=>{const m=ctEquivalentAttachment(reg,k as 'concime',tier);return s+m.capex/m.lifeAnnate;},0) + capex*reg.param<number>('agriculture.maintenance_asset_fraction');
    console.log([tech, ha, tier, realH.toFixed(2), (worst*100).toFixed(0)+'%', Math.round(ct), Math.round(own), Math.round(capex), Math.round(fixed), ((ct-own)>0? (fixed/((ct-own)/ha)).toFixed(0):'—')].join(' | '));
  }
}
console.log('harvest shaker ha/real h', (0.25*HV).toFixed(2), 'overrow', (0.75*HV).toFixed(2));
