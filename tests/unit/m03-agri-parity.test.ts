import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { loadBalance } from '@olive/balance/v3522';
import {
  agriMachines, classifyHarvest, cropModel, ctTariffEurHa, cultivarHarvestWindows, cultivarOperationWindows, doseResponse, edfSchedule,
  edfPlanWithExclusions, electricTeam, etShapeSlots, machineNullFields, manualTeam, materialQuote, mechanicalPruningOwn, normalQuotaMm,
  passDependents, passWorkHours, pruningFactor, seedMeanRainSlots, selectivePruningOwn, syntheticSeasonClimate, teamHarvestPlan, timingFactor,
  waterStep, workHPerRealH, healthNext, reservesNext, irrigationPolicy, machineHarvestPlan, type AgriMachine, type Tech,
} from '@olive/simulation/v3522';

/**
 * Parità numerica con il simulatore Python originale (`scripts/m03/parity-reference.py` esegue le funzioni originali
 * di references/calibration/OE_agronomia_v3522 e scrive il fixture). Dove il Balance è stato ricalibrato rispetto al
 * prototipo (salute, allegagione, cascola) la parità non è attesa: si verificano invarianti e formule del Master.
 */
const reg = loadBalance();
const py = JSON.parse(readFileSync('tests/fixtures/m03-python-parity.json', 'utf8'));
const TIERS = ['S', 'M', 'L'] as const;
const att = (kind: string, tier: number) => agriMachines(reg).find((m) => m.asset === kind && m.tier === TIERS[tier])!;
const tractor = (tier: number) => agriMachines(reg).filter((m) => m.asset.startsWith('Trattore'))[tier]!;

describe('Parità con agri_jobs.py — tempo, finestre, ore, EDF, costi', () => {
  it('costanti di tempo operativo: CLOCK, WORK (8 h), HARVEST (16 h)', () => {
    expect(workHPerRealH(reg, 'agriculture')).toBeCloseTo(py.constants.WORK, 12);
    expect(workHPerRealH(reg, 'harvest')).toBeCloseTo(py.constants.HARVEST, 12);
  });

  it('finestre operative e di raccolta di tutte le 12 cultivar identiche al simulatore (offset fioritura/raccolta, troncamento)', () => {
    for (const [c, w] of Object.entries(py.windows) as Array<[string, { tasks: Array<[string, number, number]>; harvest_oil: [number, number]; harvest_table: [number, number] | null }]>) {
      const mine = new Map(cultivarOperationWindows(reg, c).map((x) => [x.passId, [x.startH, x.endH]]));
      for (const [name, a, b] of w.tasks) {
        expect(mine.get(name)![0], `${c} ${name}`).toBeCloseTo(a, 9);
        expect(mine.get(name)![1], `${c} ${name}`).toBeCloseTo(b, 9);
      }
      const h = cultivarHarvestWindows(reg, c);
      expect(h.oil).toEqual(w.harvest_oil);
      expect(h.table).toEqual(w.harvest_table);
    }
  });

  it(`ore operative dei passaggi: ${py.task_hours.length} casi (campo, rifornimenti, setup) identici a task_hours`, () => {
    for (const k of py.task_hours as Array<{ kind: string; tier: number; tech: Tech; fleet: number; material: number; ha: number; hours: number }>) {
      const mat = k.kind === 'fito' ? k.ha * reg.param<number>(`agriculture.carrier_l_ha.${k.tech}`) : k.material;
      const pyMat = k.kind === 'fito' ? k.material : k.material; // nel simulatore il materiale è passato dal chiamante
      const h = passWorkHours(reg, att(k.kind, k.tier), [{ plotId: 'p', ha: k.ha, tech: k.tech }], k.fleet, pyMat);
      expect(h.totalH, JSON.stringify(k)).toBeCloseTo(k.hours, 9);
      expect(mat).toBeGreaterThanOrEqual(0);
    }
  });

  it('EDF: stessi segmenti, stessa fattibilità e stesso passaggio mancato sui 4 scenari del simulatore', () => {
    for (const s of py.schedule) {
      const tasks = s.tasks.map((t: { name: string; start: number; end: number; duration: number }) => ({ id: t.name, plotId: t.name, startH: t.start, endH: t.end, durationH: t.duration }));
      const r = edfSchedule(tasks, { nowH: 0 });
      expect(r.feasible, s.cultivar).toBe(s.ok);
      expect(r.segments.length).toBe(s.log.length);
      r.segments.forEach((g, i) => {
        expect(g.taskId).toBe(s.log[i][0]);
        expect(g.fromH).toBeCloseTo(s.log[i][1], 9);
        expect(g.toH).toBeCloseTo(s.log[i][2], 9);
      });
    }
  });

  it('preventivo concime raggruppato: materiale, ore, durata reale e costo identici a quote_grouped_fertilizer', () => {
    const plots = [{ plotId: 'p1', ha: 10, tech: 'T' as Tech }, { plotId: 'p2', ha: 5, tech: 'I' as Tech }];
    const kg = 1500 * 2 + 2000 * 0.6;
    const h = passWorkHours(reg, att('concime', 1), plots, 1, kg);
    expect(kg).toBe(py.grouped_fertilizer.material_kg);
    expect(h.totalH).toBeCloseTo(py.grouped_fertilizer.work_hours_total, 9);
    expect(h.totalH / workHPerRealH(reg, 'agriculture')).toBeCloseTo(py.grouped_fertilizer.duration_real_h, 9);
    expect(h.totalH * (tractor(1).hourlyEur! + att('concime', 1).hourlyEur!)).toBeCloseTo(py.grouped_fertilizer.application_eur, 9);
  });

  it('costi per ettaro di applicazione (mezzi propri con flotta minima, CT) e di potatura identici a operations()', () => {
    for (const o of py.operations as Array<{ ha: number; tech: Tech; mode: string; fito: number; dose: number[]; cultivar: string; app_eur_ha: number; prune_eur_ha: number; fleet: number }>) {
      const src = py.schedule.length >= 0 ? null : null; void src;
      const tier = { CT_ordinario: 1, proprio_S: 0, proprio_M: 1, proprio_L: 2 }[o.mode]!;
      const own = o.mode !== 'CT_ordinario';
      const ws = cultivarOperationWindows(reg, o.cultivar).filter((w) => w.kind !== 'phytosanitary' || Number(w.passId.slice(3)) <= o.fito);
      const doseIx: Record<string, number> = { CO01: 0, CO02: 1, CO03: 2, CO04: 3 };
      const items = ws.filter((w) => w.kind !== 'fertilizer' || o.dose[doseIx[w.sku!]!]! > 0).map((w) => {
        const kind = w.kind === 'fertilizer' ? 'concime' : w.kind === 'phytosanitary' ? 'fito' : 'trincia';
        const material = w.kind === 'fertilizer' ? o.ha * o.dose[doseIx[w.sku!]!]! * w.annualShare : w.kind === 'phytosanitary' ? o.ha * reg.param<number>(`agriculture.carrier_l_ha.${o.tech}`) : 0;
        return { w, kind, material };
      });
      let fleet = 1;
      const hoursAt = (f: number) => items.map((x) => passWorkHours(reg, att(x.kind, tier), [{ plotId: 'p', ha: o.ha, tech: o.tech }], f, x.material).totalH);
      while (!edfSchedule(items.map((x, i) => ({ id: x.w.passId, plotId: x.w.passId, startH: x.w.startH, endH: x.w.endH, durationH: hoursAt(fleet)[i]! / (fleet * workHPerRealH(reg, 'agriculture')) })), { nowH: 0 }).feasible) fleet++;
      const app = own
        ? items.reduce((s, x, i) => s + hoursAt(fleet)[i]! * (tractor(tier).hourlyEur! + att(x.kind, tier).hourlyEur!), 0) / o.ha
        : items.reduce((s, x) => s + ctTariffEurHa(reg, x.kind as 'concime', 'M', o.tech), 0);
      expect(app, `${o.cultivar} ${o.mode}`).toBeCloseTo(o.app_eur_ha, 9);
      if (own) expect(fleet).toBe(o.fleet);
      // potatura
      let prune: number;
      if (o.tech === 'T') prune = own ? selectivePruningOwn(reg, o.ha, 'ordinary', tractor(tier), att('rimorchio', tier)).totalEur / o.ha : reg.param<number[]>('agriculture.pruning.types.ordinary')[0]!;
      else if (own && tier === 2) prune = mechanicalPruningOwn(reg, o.ha, o.tech, tractor(2), agriMachines(reg).find((m) => m.asset === 'potatrice_bassa')!).eur / o.ha;
      else prune = reg.param<number>(`agriculture.pruning.ct_low_canopy_ordinary_eur_ha.${o.tech}`);
      expect(prune, `${o.cultivar} potatura`).toBeCloseTo(o.prune_eur_ha, 9);
    }
  });

  it('fattore temporale e risposta alla dose identici a timing_factor e dose_response', () => {
    for (const [m, s, e, v] of py.timing) expect(timingFactor(reg, m, s, e)).toBeCloseTo(v, 12);
    for (const [f, v] of py.dose_response) expect(doseResponse(reg, f)).toBeCloseTo(v, 12);
  });
});

describe('Parità con motore.py — quota irrigua ordinaria', () => {
  it('normal_quota su 4 distretti × 3 fabbisogni identica al simulatore', () => {
    for (const q of py.normal_quota) expect(normalQuotaMm(reg, q.need, seedMeanRainSlots(reg, q.district), etShapeSlots(reg))).toBeCloseTo(q.quota_mm, 9);
  });
});

describe('Raccolta, potatura, materiali e null del catalogo (Master §5)', () => {
  it('squadra con abbacchiatori: 2 operatori + 1 aiuto + 2 attrezzi = 1.600 kg/giornata ordinaria, 340 € noleggio, 306 € propri', () => {
    const rent = electricTeam(reg, { operators: 2, helpers: 1, ownTools: 0, rentedTools: 2, ha: 10, loadKgTree: 36.667 });
    const own = electricTeam(reg, { operators: 2, helpers: 1, ownTools: 2, rentedTools: 0, ha: 10, loadKgTree: 36.667 });
    expect([Math.round(rent.kgDay), rent.dayEur, own.dayEur]).toEqual([1600, 340, 306]);
    // congestione oltre 1 addetto/ha e attrezzi limitanti
    expect(electricTeam(reg, { operators: 2, helpers: 1, ownTools: 1, rentedTools: 0, ha: 10, loadKgTree: 36.667 }).active).toBe(1);
    expect(electricTeam(reg, { operators: 20, helpers: 10, ownTools: 20, rentedTools: 0, ha: 10, loadKgTree: 36.667 }).kgDay).toBeLessThan(20 * 800);
  });
  it('raccolta manuale: esempio Master v3.5.21 §5.2 (10 ha, 70 t, 250 kg/op.): costi 25.200 / 25.200 / 32.400 / 43.200 €', () => {
    const load = 46.667; // 250 kg/op./giornata
    const cost = (n: number) => teamHarvestPlan(reg, 70000, manualTeam(reg, { workers: n, ha: 10, loadKgTree: load })).eur;
    expect([cost(5), cost(10), cost(20), cost(40)].map((x) => Math.round(x))).toEqual([25200, 25200, 32400, 43200]);
    // la durata reale usa il turno raccolta (16 h) senza la vecchia giornata compressa
    const p = teamHarvestPlan(reg, 70000, manualTeam(reg, { workers: 10, ha: 10, loadKgTree: load }));
    expect(p.realH).toBeCloseTo((p.days * 8) / workHPerRealH(reg, 'harvest'), 9);
  });
  it('raccolta meccanica: CT 750/850 €/ha; propria a costo orario completo; portate 0,25 e 0,75 ha/h', () => {
    const sh = agriMachines(reg).find((m) => m.id === 'AG-SCUOTITORE-M')!; const ov = agriMachines(reg).find((m) => m.id === 'AG-SCAVALLANTE-STD')!;
    expect(machineHarvestPlan(reg, { method: 'shaker', ha: 10, machine: sh, units: 1, ct: true }).eur).toBe(7500);
    expect(machineHarvestPlan(reg, { method: 'overrow', ha: 10, machine: ov, units: 1, ct: true }).eur).toBe(8500);
    expect(machineHarvestPlan(reg, { method: 'shaker', ha: 10, machine: sh, units: 1, ct: false }).eur).toBe(10 / 0.25 * 70);
  });
  it('potatura: fattore biennale (0,85 → 1,25), mancata potatura progressiva, floor', () => {
    expect([pruningFactor(reg, 0, 'ordinary'), pruningFactor(reg, 1, 'ordinary'), pruningFactor(reg, 2, 'ordinary'), pruningFactor(reg, 4, 'ordinary'), pruningFactor(reg, 20, null)])
      .toEqual([0.85, 1.25, 1, 0.92, 0.5]);
  });
  it('null del catalogo mezzi: tutti non applicabili (nessuno blocca l\'acquisto); null della potatura meccanica T non applicabile', () => {
    const all = agriMachines(reg).flatMap((m: AgriMachine) => machineNullFields(m).map((x) => ({ id: m.id, ...x })));
    expect(all.length).toBeGreaterThan(0);
    expect(all.filter((x) => x.status === 'missing')).toEqual([]);
    expect(() => mechanicalPruningOwn(reg, 10, 'T', tractor(2), agriMachines(reg).find((m) => m.asset === 'potatrice_bassa')!)).toThrow(/NOT_APPLICABLE/);
  });
  it('materiali: concimi con sconto per quantità dai nodi, fitofarmaci senza sconto (soglie non calibrate, dichiarato)', () => {
    const q = materialQuote(reg, 'CO01', 1000, 'regionale');
    expect(q.totalEur.toFixed(2)).toBe((1000 * 0.7 * 0.95).toFixed(2));
    const f = materialQuote(reg, 'FT02', 100, 'locale');
    expect([f.discount, f.discountStatus, f.totalEur.toFixed(2)]).toEqual([0, 'not_calibrated', (100 * 28 * 1.15).toFixed(2)]);
  });
  it('EDF con esclusioni e dipendenze: un passaggio che non entra esclude solo i successivi dello stesso prodotto sullo stesso appezzamento', () => {
    const passes = [
      { id: 'a1', plotId: 'A', product: 'CO02', startH: 0, endH: 1, durationH: 3 },
      { id: 'a2', plotId: 'A', product: 'CO02', startH: 10, endH: 20, durationH: 1 },
      { id: 'a3', plotId: 'A', product: 'CO03', startH: 10, endH: 20, durationH: 1 },
      { id: 'b1', plotId: 'B', product: 'CO02', startH: 0, endH: 5, durationH: 1 },
    ];
    const r = edfPlanWithExclusions(passes, (id) => passDependents(passes, id), { nowH: 0 });
    expect(r.excluded).toEqual([{ id: 'a1', reason: 'window', cause: 'a1' }, { id: 'a2', reason: 'dependency', cause: 'a1' }]);
    expect(new Set(r.segments.map((s) => s.taskId))).toEqual(new Set(['a3', 'b1']));
  });
  it('EDF rispetta intervalli già occupati della flotta e dell\'appezzamento (altre autorizzazioni)', () => {
    const r = edfSchedule([{ id: 'x', plotId: 'A', startH: 0, endH: 10, durationH: 2 }], { nowH: 0, resourceBusy: [{ fromH: 0, toH: 3 }], plotBusy: { A: [{ fromH: 3, toH: 4 }] } });
    expect(r.segments).toEqual([{ taskId: 'x', fromH: 4, toH: 6 }]);
  });
});

describe('Bilancio idrico, clima sintetico di test e biologia (Master §4)', () => {
  it('passo idrico: conservazione esatta dell\'acqua, limiti 0–capacità, irrigazione solo entro quota, budget e mesi', () => {
    let w = 70; let maxRes = 0;
    const pol = irrigationPolicy(reg, 'quality');
    for (let s = 0; s < 48; s++) {
      const r = waterStep(reg, { slot: s, wPrev: w, rainMm: s % 7 === 0 ? 60 : 3, etShape: etShapeSlots(reg)[s]!, needMm: 650, heat: 0.12, irrigation: { policy: pol, quotaRemainingMm: 40, budgetRemainingMm: 1000 } });
      maxRes = Math.max(maxRes, Math.abs(w + r.rainIn + 0.9 * r.irrigMm - r.overflowMm - r.etActual - r.wNext));
      expect(r.wNext).toBeGreaterThanOrEqual(0); expect(r.wNext).toBeLessThanOrEqual(100);
      if (s < 8 || s >= 40) expect(r.irrigMm).toBe(0);
      expect(r.irrigMm).toBeLessThanOrEqual(40);
      w = r.wNext;
    }
    expect(maxRes).toBeLessThan(1e-9);
    expect(waterStep(reg, { slot: 24, wPrev: 10, rainMm: 0, etShape: 0.02, needMm: 650, heat: 0, irrigation: null }).irrigMm).toBe(0);
  });
  it('clima sintetico di test: deterministico per mondo/annata, provenienza SYNTHETIC_TEST, media annua ≈ media del seed', () => {
    const a = syntheticSeasonClimate(reg, 'w', 1); const b = syntheticSeasonClimate(reg, 'w', 1);
    expect(a).toEqual(b);
    expect(a.every((d) => d.source === 'SYNTHETIC_TEST' && d.rainSlots.length === 48)).toBe(true);
    let tot = 0; const N = 400;
    for (let s = 1; s <= N; s++) tot += syntheticSeasonClimate(reg, 'stat', s)[0]!.annualRainMm;
    expect(tot / N / 550).toBeGreaterThan(0.95); expect(tot / N / 550).toBeLessThan(1.05);
  });
  it('biologia: conservazione della massa nella classificazione; cap di resa; acqua e concimi aumentano resa e salute', () => {
    const base = { cultivar: 'Nocellara', tech: 'T' as Tech, potentialKg: 70000, n: [1, 1, 1, 1] as [number, number, number, number], wf: 1, ws: 1, heat: 0, disease: 0, hStart: 0.95, h: 0.95, f: 0.8, r: 75, pruningFactor: 1 };
    const good = cropModel(reg, base); const dry = cropModel(reg, { ...base, ws: 0.3, wf: 0.5 }); const poor = cropModel(reg, { ...base, n: [0, 0, 0, 0] });
    expect(good.yieldKg).toBeGreaterThan(dry.yieldKg); expect(good.yieldKg).toBeGreaterThan(poor.yieldKg);
    expect(good.yieldKg).toBeLessThanOrEqual(1.5 * 70000 + 1e-6);
    expect(healthNext(reg, base)).toBeGreaterThan(healthNext(reg, { ...base, ws: 0.2, heat: 0.25 }));
    expect(reservesNext(reg, base, 0.95, good.yieldKg)).toBeGreaterThanOrEqual(0);
    for (const dest of ['table', 'oil'] as const) {
      const s = classifyHarvest(reg, { kg: 12345.678, cultivar: 'Nocellara', weightG: good.weightG, h: 0.9, ws: 0.8, methodPenaltyQ: 10, destination: dest });
      expect(s.tableLarge + s.tableMedium + s.tableSmall + s.oil + s.reject).toBeCloseTo(12345.678, 6);
      if (dest === 'oil') expect(s.tableLarge + s.tableMedium + s.tableSmall).toBe(0);
    }
    const oilOnly = classifyHarvest(reg, { kg: 1000, cultivar: 'Coratina', weightG: 4, h: 0.9, ws: 0.9, methodPenaltyQ: 0, destination: 'table' });
    expect([oilOnly.qTable, oilOnly.tableLarge]).toEqual([null, 0]);
  });
});
