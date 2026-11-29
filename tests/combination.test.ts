/**
 * Fordonståg och koppling: TrF 4 kap. 13 § (första och andra stycket) samt D/Dc-krafter (UNECE R55)
 * kontrollerat mot handräkning.
 */
import { describe, expect, it } from 'vitest';
import { analyzeWithCouplingLoad } from '../src/analysis';
import { G } from '../src/physics/units';
import {
  combinationSubLimit,
  evaluateCombination,
  minCouplingSpacing,
  requiredDcValue_kN,
  requiredDValue_kN,
  requiredVValue_kN,
  type TrailerSpec,
} from '../src/regulations/combination';
import { CMO123 } from '../src/vehicles/profiles/CMO123';
import { EAO533 } from '../src/vehicles/profiles/EAO533';

describe('Kopplingskrafter D och Dc (UNECE R55: g·T·R/(T + R))', () => {
  it('CMO123 28 t + 60 t släpvagn → 187,2 kN ≤ 190 kN; 28 t + 24 t släpkärra → 126,7 kN ≤ 130 kN', () => {
    expect(requiredDValue_kN(28000, 60000)).toBeCloseTo((G * 28 * 60) / (28 + 60), 6);
    expect(requiredDValue_kN(28000, 60000)).toBeLessThan(CMO123.coupling!.dValue_kN!);
    expect(requiredDcValue_kN(28000, 24000)).toBeCloseTo((G * 28 * 24) / (28 + 24), 6);
    expect(requiredDcValue_kN(28000, 24000)).toBeLessThan(CMO123.coupling!.dcValue_kN!);
    expect(requiredDValue_kN(0, 20000)).toBe(0);
  });
});

describe('TrF 4 kap. 13 § – kopplingsavstånd och delkombinationer', () => {
  it('första stycket: minsta avstånd efter axelgrupper och bärighetsklass', () => {
    expect(minCouplingSpacing('BK1', 'single', 'single')).toBe(3);
    expect(minCouplingSpacing('BK2', 'single', 'bogie')).toBe(4);
    expect(minCouplingSpacing('BK1', 'bogie', 'bogie')).toBe(4);
    expect(minCouplingSpacing('BK1', 'bogie', 'triple')).toBe(5);
    expect(minCouplingSpacing('BK2', 'bogie', 'triple')).toBeNull(); // "–" i förordningen
    expect(minCouplingSpacing('BK4', 'bogie', 'triple')).toBe(4);
  });

  it('bilaga 1 särskild släpvagnstabell tillämpas i 4 kap. 13 § 2 st: 7,2 m i BK1 ger 36 t (inte 32 t)', () => {
    expect(combinationSubLimit('BK1', 7.2)).toBe(36000);
    expect(combinationSubLimit('BK1', 7.8)).toBe(38000);
    expect(combinationSubLimit('BK1', 10.4)).toBe(41000); // allmänna tabellen: 10,25 men inte 10,50 → 41 t
    expect(combinationSubLimit('BK1', 10.5)).toBe(42000); // allmänna tabellen: 10,50 men inte 10,75 → 42 t
    expect(combinationSubLimit('BK2', 7.2)).toBe(26240);
  });

  const truckLoads = { A1: 7500, A2: 11000, A3: 7500 }; // 26 000 kg
  const baseTrailer: TrailerSpec = {
    kind: 'full_trailer',
    gross_kg: 34000,
    couplingAxleSpacing_m: 4.2,
    axlePositions_m: [0, 1.35, 6.75, 8.1],
    frontGroupKind: 'bogie',
  };

  it('CMO123 (26 t) + 4-axligt släp (32–34 t, 4,2 m kopplingsavstånd) på BK1: 60 t ger nära gränsen, 58 t ger ok', () => {
    const atLimit = evaluateCombination({
      vehicle: CMO123,
      roadClass: 'BK1',
      lifted: [],
      truckAxleLoads_kg: truckLoads,
      truckGross_kg: 26000,
      trailer: baseTrailer,
    });
    expect(atLimit.trainGross_kg).toBe(60000);
    // Första–sista axel: 6,17 + 4,2 + 8,1 = 18,47 m → BK1 tabell 60 t (0 % marginal → 'near')
    expect(atLimit.totalWheelbase_m).toBeCloseTo(18.47, 6);
    expect(atLimit.legal).toBe('near');
    expect(atLimit.technical).toBe('ok');
    expect(atLimit.checks.find((c) => c.id === 'comb.legal.spacing')!.status).toBe('ok');

    const withMargin = evaluateCombination({
      vehicle: CMO123,
      roadClass: 'BK1',
      lifted: [],
      truckAxleLoads_kg: truckLoads,
      truckGross_kg: 26000,
      trailer: { ...baseTrailer, gross_kg: 32000 },
    });
    expect(withMargin.trainGross_kg).toBe(58000);
    expect(withMargin.legal).toBe('ok');
    expect(withMargin.technical).toBe('ok');
  });

  it('kort kopplingsavstånd (3,0 m < 4,0 m): tungt släp underkänns på delkombination, lätt släp godkänns via 13 § 2 st', () => {
    const heavyShort = evaluateCombination({
      vehicle: CMO123,
      roadClass: 'BK1',
      lifted: [],
      truckAxleLoads_kg: truckLoads,
      truckGross_kg: 26000,
      trailer: { ...baseTrailer, couplingAxleSpacing_m: 3.0, gross_kg: 36000 },
    });
    // Boggi A2+A3 (18,5 t) + släpets framboggi S1+S2 (18 t) över 1,37 + 3,0 + 1,35 = 5,72 m = 36,5 t > 29 t (BK1)
    expect(heavyShort.checks.find((c) => c.id === 'comb.legal.spacing')!.status).toBe('over');
    expect(heavyShort.worstSub!.over_kg).toBeGreaterThan(0);

    const lightShort = evaluateCombination({
      vehicle: CMO123,
      roadClass: 'BK1',
      lifted: [],
      truckAxleLoads_kg: { A1: 5500, A2: 6500, A3: 2500 },
      truckGross_kg: 14500,
      trailer: { ...baseTrailer, couplingAxleSpacing_m: 3.0, gross_kg: 14000 },
    });
    expect(lightShort.checks.find((c) => c.id === 'comb.legal.spacing')!.status).toBe('ok');
    expect(lightShort.worstSub).not.toBeNull();
  });

  it('saknat D-värde i fordonsprofilen (EAO533) ger "kan inte fastställas", aldrig falskt godkänt', () => {
    const r = evaluateCombination({
      vehicle: EAO533,
      roadClass: 'BK1',
      lifted: [],
      truckAxleLoads_kg: { A1: 7000, A2: 9500, A3: 6500 },
      truckGross_kg: 23000,
      trailer: baseTrailer,
    });
    expect(r.checks.find((c) => c.id === 'comb.tech.d')!.status).toBe('indeterminate');
    expect(r.technical).toBe('indeterminate');
  });

  it('släpkärra (centralaxelsläp): UNECE R55 V-värde med tre-värd fjädringslogik samt stödlastens hävstångsverkan på dragbilen', () => {
    // C = 24 − 1 = 23 t, X = 7,4 m, L = 5,6 m => X²/L² = 1,74617
    // Med luftfjädring (a = 1,8): V = 1,8 · 1,74617 · 23 = 72,29 kN ≤ 75 kN (CMO123)
    // Utan luftfjädring (a = 2,4): V = 2,4 · 1,74617 · 23 = 96,39 kN > 75 kN
    expect(requiredVValue_kN(23000, 7.4, 5.6, true)).toBeCloseTo(1.8 * (7.4 / 5.6) ** 2 * 23, 6);
    expect(requiredVValue_kN(23000, 7.4, 5.6, false)).toBeCloseTo(2.4 * (7.4 / 5.6) ** 2 * 23, 6);
    // X < L kläms till faktor 1,0 enligt UNECE R55
    expect(requiredVValue_kN(18000, 4.0, 5.0, true)).toBeCloseTo(1.8 * 18, 6);

    const cart: TrailerSpec = {
      kind: 'center_axle_trailer',
      gross_kg: 24000,
      couplingAxleSpacing_m: 4.5,
      axlePositions_m: [0, 1.35, 2.7],
      frontGroupKind: 'triple',
      verticalLoad_kg: 1000,
      bodyLength_m: 7.4,
      drawbarLength_m: 5.6,
    };
    const airOk = evaluateCombination({
      vehicle: CMO123,
      roadClass: 'BK1',
      lifted: [],
      truckAxleLoads_kg: truckLoads,
      truckGross_kg: 26000,
      trailer: cart,
    });
    expect(airOk.checks.find((c) => c.id === 'comb.tech.v')!.status).toBe('ok'); // 72,29 av 75 kN (marginal 3,6 % > 3 %)

    const mechTruck = {
      ...CMO123,
      axles: CMO123.axles.map((a) => (a.id === 'A2' ? { ...a, airSuspension: false } : a)),
    };
    const mechOver = evaluateCombination({
      vehicle: mechTruck,
      roadClass: 'BK1',
      lifted: [],
      truckAxleLoads_kg: truckLoads,
      truckGross_kg: 26000,
      trailer: cart,
    });
    expect(mechOver.checks.find((c) => c.id === 'comb.tech.v')!.status).toBe('over');

    const unkTruck = {
      ...CMO123,
      axles: CMO123.axles.map((a) => (a.id === 'A2' ? { ...a, airSuspension: null } : a)),
    };
    const unkIndet = evaluateCombination({
      vehicle: unkTruck,
      roadClass: 'BK1',
      lifted: [],
      truckAxleLoads_kg: truckLoads,
      truckGross_kg: 26000,
      trailer: cart,
    });
    expect(unkIndet.checks.find((c) => c.id === 'comb.tech.v')!.status).toBe('indeterminate');

    // Stödlastens hävstångsverkan: CMO123 saknar coupling.position_mm → null utan angivet läge
    expect(analyzeWithCouplingLoad(CMO123, [], { roadClass: 'BK1', lifted: [] }, 1000)).toBeNull();
    // Vid bakkant 8,676 m bakom A1 avlastas A1 med > 500 kg medan boggin ökar med > 1 500 kg, och summan är exakt +1 000 kg
    const tr = analyzeWithCouplingLoad(CMO123, [], { roadClass: 'BK1', lifted: [] }, 1000, 8.676)!;
    expect(tr.deltaAxles_kg.A1!).toBeLessThan(-500);
    expect(tr.deltaAxles_kg.A2! + tr.deltaAxles_kg.A3!).toBeGreaterThan(1500);
    expect(tr.deltaAxles_kg.A1! + tr.deltaAxles_kg.A2! + tr.deltaAxles_kg.A3!).toBeCloseTo(1000, 5);
  });
});
