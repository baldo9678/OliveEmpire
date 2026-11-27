import { packagingCatalog } from '@olive/balance';
import { simulateSeason, defaultStartupConfig, STRATEGIES, specChecks } from './src/startup';
console.log(packagingCatalog.filter(p=>p.code.includes('bucket')).map(p=>p.code+' '+p.price).slice(0,6));
const c = defaultStartupConfig();
for (const s of STRATEGIES) { const r = simulateSeason(c, s.code); console.log(s.code, JSON.stringify({cap:r.capex,op:r.opex,rev:r.revenue,inv:r.inventoryAtCost,dep:r.depreciation,net:r.netIncome,trough:r.cashTrough,end:r.cashEnd,cap2:r.capacity,m:r.massKg,w:r.warnings})); }
console.table(specChecks());
