/**
 * Lastkapacitet, lossningsförlopp, snabbåtgärder och bruttoviktens osäkerhetsband.
 * Förväntade värden är oberoende handberäkningar (Python, statik med x_eff = 5,242 m), se kommentarer.
 */
import { describe, expect, it } from 'vitest';
import { analyze, grossHalfWidth } from '../src/analysis';
import { capacityProfile } from '../src/capacity';
import { distributeTotal, fillPallets, setAllMass, stopsByRowFromRear } from '../src/cargo/bulk';
import { checkPlacement } from '../src/cargo/collision';
import { cargoSpaceOf, defaultScenarioEAO533, itemsToLoads, makePallet } from '../src/cargo/scenario';
import { unloadingPlan } from '../src/unloading';
import { cloneProfile } from '../src/vehicles/registry';
import { EAO533 } from '../src/vehicles/profiles/EAO533';

const twinAir = () => {
  const v = cloneProfile(EAO533);
  const a2 = v.axles.find((a) => a.id === 'A2')!;
  a2.twinTyres = true;
  a2.airSuspension = true;
  return v;
};
const at = (r: ReturnType<typeof capacityProfile>, u: number) => r.points.find((p) => Math.abs(p.u - u) < 1e-9)!;

describe('Lastkapacitet längs lastutrymmet', () => {
  const items = defaultScenarioEAO533().items;

  it('villkor okänt: bruttovikten (25 t) begränsar överallt – 215 kg', () => {
    const r = capacityProfile(EAO533, items, { roadClass: 'BK1', lifted: [] });
    expect(r.baseAllowed).toBe(true);
    for (const p of r.points) {
      expect(p.kg).toBeGreaterThanOrEqual(214);
      expect(p.kg).toBeLessThanOrEqual(215);
      expect(p.limitedBy?.label).toBe('Bruttovikt');
    }
    // Tekniska axelgränser saknas och redovisas
    expect(r.ignored.length).toBe(3);
  });

  it('dubbelmontage + luftfjädring: zoner A1 → totalvikt 27 t → boggi 19 t (handberäknat)', () => {
    const r = capacityProfile(twinAir(), items, { roadClass: 'BK1', lifted: [] });
    // u = 0 (x = 1,045 m): A1-marginal 704,216 / (1 − 1,045/5,242) = 879,56 kg
    expect(at(r, 0).kg).toBe(879);
    expect(at(r, 0).limitedBy?.id).toBe('legal.axle.A1');
    // u = 2,0: 704,216 / (1 − 3,045/5,242) = 1 680,25
    expect(at(r, 2).kg).toBe(1680);
    // u = 4,0: teknisk totalvikt 27 000 − 24 785 = 2 215 kg
    expect(at(r, 4).kg).toBeGreaterThanOrEqual(2214);
    expect(at(r, 4).kg).toBeLessThanOrEqual(2215);
    expect(at(r, 4).limitedBy?.id).toBe('tech.gross');
    // u = 7,4 (bakkant, x = 8,445): boggimarginal 3 510,784 / (8,445/5,242) = 2 179,22
    expect(at(r, 7.4).kg).toBe(2179);
    expect(at(r, 7.4).limitedBy?.label).toBe('Boggitryck');
    // Zongränser: A1 → totalvikt vid u ≈ 2,530 m, totalvikt → boggi vid u ≈ 7,264 m
    expect(at(r, 2.5).limitedBy?.id).toBe('legal.axle.A1');
    expect(at(r, 2.6).limitedBy?.id).toBe('tech.gross');
    expect(at(r, 7.2).limitedBy?.id).toBe('tech.gross');
    expect(at(r, 7.3).limitedBy?.label).toBe('Boggitryck');
  });

  it('upplyft stödaxel med full last: redan överlast → kapacitet 0 och orsak redovisas', () => {
    const r = capacityProfile(EAO533, items, { roadClass: 'BK1', lifted: ['A3'] });
    expect(r.baseAllowed).toBe(false);
    expect(r.points.every((p) => p.kg === 0)).toBe(true);
    expect(r.baseProblems.join(' ')).toMatch(/A2 axeltryck/);
  });

  it('oberoende kontroll mot huvudanalysen: kapacitet + 0 kg tillåtet, kapacitet + 3 kg inte', () => {
    const v = twinAir();
    const r = capacityProfile(v, items, { roadClass: 'BK1', lifted: [] });
    for (const u of [0.5, 1.7, 3.3, 5.9, 6.9]) {
      const p = at(r, u);
      const probe = (m: number) => ({ ...makePallet('EUR', m, u - 0.05, 1.2, 'Prov'), kind: 'colli' as const, length: 0.1, width: 0.1, height: 0.1, cogHeight: 0.05 });
      const okA = analyze(v, [...items, probe(p.kg)], { roadClass: 'BK1', lifted: [], samples: 0 });
      expect(okA.evaluation!.legal).not.toBe('over');
      expect(okA.evaluation!.technical).not.toBe('over');
      const bad = analyze(v, [...items, probe(p.kg + 3)], { roadClass: 'BK1', lifted: [], samples: 0 });
      const e = bad.evaluation!;
      expect(e.legal === 'over' || e.technical === 'over' || e.legal === 'indeterminate').toBe(true);
    }
  });

  it('tom lastbil: kapaciteten vid framstammen begränsas av framaxeln', () => {
    // Tom: A1 = 5 800 kg, marginal 4 200 kg; andel på A1 vid u = 0: 1 − 1,045/5,242 = 0,80065 → 5 245,8 kg
    const r = capacityProfile(EAO533, [], { roadClass: 'BK1', lifted: [] });
    expect(at(r, 0).kg).toBe(5245);
    expect(at(r, 0).limitedBy?.id).toBe('legal.axle.A1');
  });
});

describe('Lossningsförlopp', () => {
  const items = stopsByRowFromRear(defaultScenarioEAO533().items);

  it('stopp numreras rad för rad bakifrån', () => {
    const byName = Object.fromEntries(items.map((i) => [i.name, i.stop]));
    expect(byName['Pall 13']).toBe(1);
    expect(byName['Pall 10']).toBe(2);
    expect(byName['Pall 1']).toBe(5);
  });

  it('framaxeln blir TYNGRE när bakre rader lossas (handberäknat)', () => {
    const plan = unloadingPlan(EAO533, items, { roadClass: 'BK1', lifted: [] })!;
    expect(plan.steps.map((s) => s.label)).toEqual(['Avgång', 'Efter stopp 1', 'Efter stopp 2', 'Efter stopp 3', 'Efter stopp 4', 'Efter stopp 5']);
    const a1 = plan.steps.map((s) => s.analysis.axles.find((a) => a.id === 'A1')!.load);
    // Avgång 9 295,78 · stopp 1: 9 502,33 · stopp 2: 9 503,87 · stopp 3: 8 887,33 · stopp 4: 7 652,71 · tom 5 800
    expect(a1[0]).toBeCloseTo(9295.78, 1);
    expect(a1[1]).toBeCloseTo(9502.33, 1);
    expect(a1[2]).toBeCloseTo(9503.87, 1);
    expect(a1[3]).toBeCloseTo(8887.33, 1);
    expect(a1[4]).toBeCloseTo(7652.71, 1);
    expect(a1[5]).toBeCloseTo(5800, 6);
    expect(plan.steps[1]!.unloaded).toEqual(['Pall 13']);
    expect(plan.worstLegal).not.toBe('over');
  });

  it('stödaxeln kan lyftas när bilen är tom men inte vid avgång', () => {
    const plan = unloadingPlan(EAO533, items, { roadClass: 'BK1', lifted: [] })!;
    expect(plan.steps[0]!.canLift).toEqual([]);
    expect(plan.steps.at(-1)!.canLift).toEqual(['A3']);
  });

  it('utan stopp: ingen plan', () => {
    expect(unloadingPlan(EAO533, defaultScenarioEAO533().items, { roadClass: 'BK1', lifted: [] })).toBeNull();
  });

  it('överlast under rundan rapporteras även om avgången är laglig', () => {
    // 3 pallar à 2 100 kg mot framstammen (stopp 2) och 3 à 1 000 kg längst bak (stopp 1).
    const heavyFront = [0, 0.8, 1.6].map((v, k) => ({ ...makePallet('EUR', 2100, 0, v, `F${k}`), stop: 2 }));
    const rear = [0, 0.8, 1.6].map((v, k) => ({ ...makePallet('EUR', 1000, 6.2, v, `B${k}`), stop: 1 }));
    const plan = unloadingPlan(EAO533, [...heavyFront, ...rear], { roadClass: 'BK1', lifted: [] })!;
    const a1 = plan.steps.map((s) => s.analysis.axles.find((a) => a.id === 'A1')!.load);
    // Avgång: x_last = (6 300·1,645 + 3 000·7,845)/9 300 = 3,645 m → A1 = 5 800 + 9 300 − 9 300·3,645/5,242 = 8 633,3
    expect(a1[0]).toBeCloseTo(8633.3, 0);
    expect(plan.steps[0]!.analysis.evaluation!.legal).not.toBe('over');
    // Efter stopp 1: A1 = 5 800 + 6 300 − 6 300·1,645/5,242 = 10 123,1 kg > 10 000 kg
    expect(a1[1]).toBeCloseTo(10123.1, 0);
    expect(plan.worstLegal).toBe('over');
    expect(plan.problems).toHaveLength(1);
    expect(plan.problems[0]!.label).toBe('Efter stopp 1');
    expect(plan.problems[0]!.checks.join()).toMatch(/Axeltryck A1/);
  });
});

describe('Snabbåtgärder', () => {
  it.each([
    ['EUR', 'length', 18],
    ['EUR', 'cross', 18],
    ['FIN', 'length', 12],
    ['FIN', 'cross', 14],
  ] as const)('%s %s: högst %i pallar', (kind, orient, max) => {
    const ok = fillPallets(EAO533, kind, max, 500, orient);
    expect(ok.ok).toBe(true);
    if (ok.ok) {
      expect(ok.items).toHaveLength(max);
      expect(checkPlacement(ok.items, cargoSpaceOf(EAO533))).toEqual([]);
    }
    const tooMany = fillPallets(EAO533, kind, max + 1, 500, orient);
    expect(tooMany.ok).toBe(false);
    if (!tooMany.ok) expect(tooMany.max).toBe(max);
  });

  it('fördela totalvikt jämnt (rest på de första) och sätt samma vikt', () => {
    const items = defaultScenarioEAO533().items;
    const d = distributeTotal(items, 11705);
    expect(d.reduce((s, i) => s + i.mass, 0)).toBe(11705);
    expect(Math.max(...d.map((i) => i.mass)) - Math.min(...d.map((i) => i.mass))).toBeLessThanOrEqual(1);
    expect(setAllMass(items, 650).every((i) => i.mass === 650)).toBe(true);
  });
});

describe('Bruttoviktens osäkerhetsband', () => {
  it('95 %-intervall ur oberoende likformiga osäkerheter: ±592,6 kg för grundscenariot', () => {
    // Var = 3·300²/3 + 13·(0,02·900)²/3 = 91 404 kg² → 1,96·√91 404 = 592,57 kg
    const loads = itemsToLoads(EAO533, defaultScenarioEAO533().items);
    expect(grossHalfWidth(EAO533, loads)).toBeCloseTo(592.57, 1);
    const a = analyze(EAO533, defaultScenarioEAO533().items, { roadClass: 'BK1', lifted: [], samples: 0 });
    expect(a.gross.high - a.gross.nominal).toBeCloseTo(592.57, 1);
  });
});
