import { describe, expect, it } from 'vitest';
import { analyze } from '../src/analysis';
import { applySuggestions, calibrate, compare, type Measurement } from '../src/calibration/calibration';
import { checkPlacement } from '../src/cargo/collision';
import { cargoSpaceOf, defaultScenarioEAO533, makePallet } from '../src/cargo/scenario';
import { optimize, packRows, unloadOrderOk } from '../src/optimizer/optimize';
import { cloneProfile } from '../src/vehicles/registry';
import { CMO123 } from '../src/vehicles/profiles/CMO123';
import { EAO533 } from '../src/vehicles/profiles/EAO533';

describe('Optimering', () => {
  const s = defaultScenarioEAO533();
  const res = optimize({ vehicle: EAO533, items: s.items, roadClass: 'BK1', lifted: [] });

  it('ger flera alternativa planer med förklaringar', () => {
    expect(res.plans.length).toBeGreaterThanOrEqual(2);
    for (const p of res.plans) {
      expect(p.title.length).toBeGreaterThan(0);
      expect(p.pros.length + p.cons.length).toBeGreaterThan(0);
    }
  });
  it('alla planer är kollisionsfria, inom lastutrymmet och utan överlast', () => {
    for (const p of res.plans) {
      expect(checkPlacement(p.items, cargoSpaceOf(EAO533))).toEqual([]);
      expect(p.metrics.overloadKg).toBe(0);
      expect(p.items.reduce((a, i) => a + i.mass, 0)).toBe(11700);
    }
  });
  it('balanserad plan har minst lika stor minsta marginal som utgångsläget', () => {
    const base = analyze(EAO533, s.items, { roadClass: 'BK1', lifted: [], samples: 0 });
    const baseMin = Math.min(
      ...base.evaluation!.checks.filter((c) => c.category !== 'advisory' && !c.isMinimum && c.limit !== null && !c.id.includes('gross')).map((c) => (c.limit! - c.value.nominal) / c.limit!),
    );
    expect(res.plans[0]!.metrics.minRelMargin).toBeGreaterThanOrEqual(baseMin - 1e-9);
  });
  it('A1 tekniskt 8 t: laglig plan mot framstammen finns – den ensamma pallen längst fram (handberäknat)', () => {
    // Ensam pall i första raden, fyra fulla rader bakom: x_last = 1,045 + (0,6 + 3·(1,8+3,0+4,2+5,4))/13 = 4,41423 m
    // A1 = 5 800 + 11 700·(1 − 4,41423/5,242) = 7 647,7 kg ≤ 8 000 kg
    // (Planen kan sammanfalla med "Balanserad" och visas då under den rubriken.)
    const p = res.plans.find((x) => x.metrics.frontGapMm < 1)!;
    expect(p).toBeDefined();
    expect(p.analysis.axles.find((a) => a.id === 'A1')!.load).toBeCloseTo(7647.7, 0);
    expect(p.metrics.overloadKg).toBe(0);
    expect(p.metrics.frontGapMm).toBeLessThan(1);
    expect(p.analysis.axles.find((a) => a.id === 'A1')!.load).toBeLessThanOrEqual(8000);
    expect(res.message).toMatch(/utan överlast/);
    // Alla visade planer klarar framaxelns tekniska gräns
    for (const q of res.plans) expect(q.analysis.axles.find((a) => a.id === 'A1')!.load).toBeLessThanOrEqual(8000);
  });

  it('lyft stödaxel: överlast undviks om möjligt, annars rapporteras', () => {
    const r = optimize({ vehicle: EAO533, items: s.items, roadClass: 'BK1', lifted: ['A3'] });
    // Med 24,8 t på två axlar är drivaxeln ofrånkomligen överlastad
    expect(r.plans.every((p) => p.metrics.overloadKg > 0)).toBe(true);
    expect(r.plans[0]!.cons.some((c) => c.includes('Överlast'))).toBe(true);
  });
  it('lossningsordning: stopp 1 hamnar bakom stopp 2', () => {
    const items = [
      { ...makePallet('EUR', 800), stop: 2 },
      { ...makePallet('EUR', 800), stop: 2 },
      { ...makePallet('EUR', 800), stop: 1 },
      { ...makePallet('EUR', 800), stop: 1 },
    ];
    const r = optimize({ vehicle: EAO533, items, roadClass: 'BK1', lifted: [] });
    for (const p of r.plans) expect(unloadOrderOk(p.items)).toBe(true);
  });
  it('framaxelfällan vid delavlastning: optimeraren undviker kloss mot framstammen när stopp 1 bak avlastar A1', () => {
    const items = [
      ...Array.from({ length: 6 }, (_, i) => ({ ...makePallet('EUR', 1300, 0, 0, `Stopp 2 #${i + 1}`), stop: 2 })),
      ...Array.from({ length: 6 }, (_, i) => ({ ...makePallet('EUR', 800, 0, 0, `Stopp 1 #${i + 1}`), stop: 1 })),
    ];
    const r = optimize({ vehicle: CMO123, items, roadClass: 'BK1', lifted: [] });
    expect(r.plans.length).toBeGreaterThan(0);
    const best = r.plans[0]!;
    expect(best.metrics.overloadKg).toBe(0);
    expect(best.metrics.allUnloadStepsLegal).toBe(true);
    expect(best.metrics.worstUnloadOverloadKg).toBe(0);
    expect(best.metrics.frontGapMm).toBeGreaterThan(100);
  });
  it('för långt gods → inga planer', () => {
    const items = Array.from({ length: 20 }, () => makePallet('EUR', 500));
    const r = optimize({ vehicle: EAO533, items, roadClass: 'BK1', lifted: [] });
    expect(r.plans).toHaveLength(0);
  });
  it('radpackning: 13 EUR längsgående → 5 rader', () => {
    const rows = packRows(s.items, 'length', 2.5)!;
    expect(rows).toHaveLength(5);
    expect(rows.map((r) => r.items.length)).toEqual([3, 3, 3, 3, 1]);
  });
});

describe('Kalibrering', () => {
  // Syntetiskt "verkligt" fordon: tomvikter 6000/4300/2800, boggiandel A2 = 0,55
  const truth = cloneProfile(EAO533);
  truth.axles[0]!.tare_kg = 6000;
  truth.axles[1]!.tare_kg = 4300;
  truth.axles[2]!.tare_kg = 2800;
  truth.weights.kerb_kg = 13100;
  truth.groups[1].share = { kind: 'fixed', shares: { A2: 0.55, A3: 0.45 } };
  const meas = (items: ReturnType<typeof defaultScenarioEAO533>['items'], id: string): Measurement => {
    const a = analyze(truth, items, { roadClass: 'BK1', lifted: [], samples: 0 });
    const r: Record<string, number> = {};
    for (const x of a.axles) r[x.id] = Math.round(x.load);
    return { id, vehicleId: 'EAO533', date: '2026-11-27', description: '', scaleType: 'axle_scale', uncertainty_kg: 100, lifted: [], axleReadings: r, items, notes: '' };
  };
  const s = defaultScenarioEAO533();
  const ms = [meas([], 'tom'), meas(s.items, 'full'), meas(s.items.slice(0, 6), 'halv')];

  it('jämförelse mot mätning ger avvikelse i kg och %', () => {
    const c = compare(EAO533, ms[1]!);
    expect(c.axles).toHaveLength(3);
    for (const a of c.axles) expect(a.deviationKg).toBeCloseTo(a.simulated - a.measured, 9);
    expect(c.grossMeasured).not.toBeNull();
  });
  it('föreslår tomvikter och boggiandel som återskapar det verkliga fordonet', () => {
    const rep = calibrate(EAO533, ms);
    const get = (p: string) => rep.suggestions.find((s) => s.parameter === p)!.suggested;
    expect(get('axles.A1.tare_kg')).toBe(6000);
    expect(get('axles.A2.tare_kg')).toBe(4300);
    expect(get('axles.A3.tare_kg')).toBe(2800);
    expect(get('groups.bogie.share.A2')).toBeCloseTo(0.55, 2);
    const cal = applySuggestions(EAO533, rep.suggestions, 'test');
    const after = calibrate(cal, ms);
    for (const c of after.comparisons) for (const a of c.axles) expect(Math.abs(a.deviationKg)).toBeLessThan(5);
    expect(cal.provenance['axles.A1.tare_kg']!.status).toBe('measured');
  });
  it('tillförlitlighet graderas efter antal mätningar', () => {
    expect(calibrate(EAO533, []).reliability).toBe('ingen');
    expect(calibrate(EAO533, ms.slice(0, 1)).reliability).toBe('låg');
    expect(calibrate(EAO533, ms.slice(0, 2)).reliability).toBe('medel');
  });
});
