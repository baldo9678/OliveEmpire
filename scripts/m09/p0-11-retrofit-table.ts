/**
 * P0-11 — Tabella di proposta dei retrofit IN (non normativa, nessun effetto sul gioco).
 * Fonte dei numeri: Balance 3.5.22.10 (`research.benefits.IN`, `industry.machines.*`, `industry.upgrade_growth`,
 * `industry.upgrade_duration_real_h`, `industry.wear`). Regola storica v3.5.21 §14: retrofit per linea sul CAPEX fisico
 * base senza scarsità, incrementale per livello (cumulato L10 = 20%), livelli saltati pagati al salto, usura ridotta
 * sull'incremento (non azzeramento). Nessun coefficiente nuovo: il costo è la sola percentuale del registro.
 * Uso: npx tsx scripts/m09/p0-11-retrofit-table.ts > docs/m09/P0-11_retrofit_proposta.csv
 */
import { loadBalance } from '@olive/balance/v3522';
import { D } from '@olive/simulation';
import { MACHINE_FAMILIES, machineTechnicalCost } from '@olive/simulation/v3522';
const reg = loadBalance();
const IN = reg.param<Array<Record<string, number | string>>>('research.benefits.IN');
const pct = (L: number) => Number(IN[L - 1]!['Retrofit incrementale % CAPEX base']);
const upH = reg.param<number[]>('industry.upgrade_duration_real_h');
const rows: string[] = ['asset;livello_macchina;livello_ricerca_iniziale;livello_ricerca_finale;costo_acquisto_originario_eur;retrofit_pct_capex_base;costo_retrofit_proposto_eur;durata_proposta_h;effetto_tecnologico;effetto_capacita;effetto_consumi_costi_diretti;effetto_vita_utile'];
const lifeTxt = (L: number) => `nessuna rigenerazione: ore consumate invariate; riduzione usura ${(Number(IN[L - 1]!['Riduz. usura']) * 100).toFixed(0)}% sull'incremento futuro`;
for (const f of MACHINE_FAMILIES) for (const ml of [1, 4, 7, 10]) {
  const capex = machineTechnicalCost(reg, f, ml);
  const line = (from: number, to: number) => {
    let p = 0; for (let L = from + 1; L <= to; L++) p += pct(L);
    if (p === 0) return;
    rows.push([`${f}`, ml, from, to, capex.toFixed(2), (p * 100).toFixed(2) + '%', capex.times(p).toFixed(2), upH[ml - 1] ?? '', String(IN[to - 1]!.Tecnologia),
      `+${(Number(IN[to - 1]!['+capacità']) * 100).toFixed(0)}% (livello corrente, non cumulato)`, `-${(Number(IN[to - 1]!['Riduz. costi diretti']) * 100).toFixed(1)}% costi diretti`, lifeTxt(to)].join(';'));
  };
  for (let L = 4; L <= 10; L++) line(L - 1, L);
  line(0, 10);
}
console.log(rows.join('\n'));
const tot = Array.from({ length: 10 }, (_, k) => pct(k + 1)).reduce((a, b) => a + b, 0);
console.error(`cumulato L10 = ${(tot * 100).toFixed(2)}% (atteso 20%); righe ${rows.length - 1}; D=${D(1).toString()}`);
