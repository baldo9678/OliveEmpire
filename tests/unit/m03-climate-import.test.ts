import { describe, expect, it } from 'vitest';
import { loadBalance } from '@olive/balance/v3522';
import { v3522 } from '@olive/database';
import { climateSeed } from '@olive/simulation/v3522';

/** P0-01 — Validazione e aggregazione della serie giornaliera (regole di importa_clima.py). Periodo ridotto solo nel test. */
const reg = loadBalance();
const ids = climateSeed(reg).map((d) => d.district_id);
const days = (y: number) => { const out: string[] = []; for (let d = Date.UTC(y, 0, 1); d <= Date.UTC(y, 11, 31); d += 86_400_000) out.push(new Date(d).toISOString().slice(0, 10)); return out; };
const full = (y: number) => ids.flatMap((id) => days(y).map((date) => ({ district_id: id, date, rain_mm: 1, tmax_c: date.slice(5, 7) === '07' ? 36 : 20, tmin_c: 10, et0_mm: 3 })));

describe('P0-01 — importazione e validazione del clima storico', () => {
  it('dataset completo di un anno: valido; aggregazione in 48 sottointervalli e giorni di caldo critico', () => {
    const rows = full(2001);
    expect(v3522.validateDailyClimate(reg, rows, [2001, 2001])).toEqual([]);
    const a = v3522.aggregateDailyClimate(reg, rows);
    expect(a.slots.size).toBe(48 * 48);
    const jan = [...a.slots.entries()].filter(([k]) => k.startsWith(`2001|${ids[0]}|`)).reduce((s, [, v]) => s + v.rain, 0);
    expect(jan).toBe(365);
    expect(a.hot.get(`2001|${ids[0]}`)).toBe(31);
  });
  it('rifiuta date mancanti o duplicate, valori negativi o non finiti, temperature incoerenti, distretti sconosciuti', () => {
    const rows = full(2001);
    const bad = [...rows.slice(1), rows[5]!, { ...rows[10]!, rain_mm: -1 }, { ...rows[11]!, tmax_c: 0, tmin_c: 5 }, { ...rows[12]!, et0_mm: Number.NaN }, { ...rows[13]!, district_id: 'XX-NONE-01' }];
    const errs = v3522.validateDailyClimate(reg, bad, [2001, 2001]);
    expect(errs.join('\n')).toMatch(/giorni mancanti/);
    expect(errs.join('\n')).toMatch(/duplicato/);
    expect(errs.join('\n')).toMatch(/negativi/);
    expect(errs.join('\n')).toMatch(/incoerenti/);
    expect(errs.join('\n')).toMatch(/mancanti/);
    expect(errs.join('\n')).toMatch(/sconosciuto/);
  });
});
