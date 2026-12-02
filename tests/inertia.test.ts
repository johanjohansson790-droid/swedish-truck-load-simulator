/**
 * Handräknade enhetstester för 3D-tröghetstensor, krängningspendel och däckens lastkänslighet (src/physics/inertia.ts).
 */
import { describe, expect, it } from 'vitest';
import { analyze } from '../src/analysis';
import { makePallet } from '../src/cargo/scenario';
import { axleCorneringStiffness, CHASSIS_MODEL, computeHandlingMetrics, computeMassProperties } from '../src/physics/inertia';
import { G } from '../src/physics/units';
import { CMO123 } from '../src/vehicles/profiles/CMO123';

describe('Däckets sidostyvhet och lastkänslighet (axleCorneringStiffness)', () => {
  it('följer C_α = c_0·N·g·(1 − λ·N/N_ref) och ger lägre sidostyvhet per ton vid högre axellast', () => {
    // Enkelmontage 8 000 kg: c0 = 8,8, ref = 8 000, λ = 0,24 → factor = 0,76 (C_α/F_z ≈ 6,69 rad⁻¹)
    expect(axleCorneringStiffness(8000, false)).toBeCloseTo(8.8 * 8000 * G * 0.76, 3);
    // Dubbelmontage 11 500 kg: c0 = 10,2, ref = 11 500, λ = 0,22 → factor = 0,78 (C_α/F_z ≈ 7,96 rad⁻¹)
    expect(axleCorneringStiffness(11500, true)).toBeCloseTo(10.2 * 11500 * G * 0.78, 3);
    // Lastkänslighet: sidostyvhet per kg är lägre vid 12 t än vid 6 t
    const perKgLow = axleCorneringStiffness(6000, true) / 6000;
    const perKgHigh = axleCorneringStiffness(12000, true) / 12000;
    expect(perKgHigh).toBeLessThan(perKgLow);
    expect(axleCorneringStiffness(0, false)).toBe(0);
  });
});

describe('3D-tröghetstensor (computeMassProperties)', () => {
  it('tom CMO123: totalmassa, tyngdpunkt och tröghetsmoment stämmer mot Steiners sats', () => {
    const a = analyze(CMO123, [], { roadClass: 'BK1', lifted: [], samples: 0 });
    const mp = computeMassProperties(CMO123, [], a);
    const tareSum = 5147 + 6148 + 2045; // 13 340 kg
    expect(mp.totalMass_kg).toBeCloseTo(tareSum, 6);
    expect(mp.cargoMass_kg).toBe(0);
    expect(mp.cargoIzz_kgm2).toBe(0);
    expect(mp.cargoIxx_kgm2).toBe(0);
    // Tom bils krängningsradie 1,15 m och höjd över krängaxel 1,00 − 0,72 = 0,28 m
    const expectedIxx = tareSum * (CHASSIS_MODEL.tareRollRadius_m ** 2 + (1.0 - CHASSIS_MODEL.defaultRollAxisHeight_m) ** 2);
    expect(mp.ixx_kgm2).toBeCloseTo(expectedIxx, 3);
  });

  it('hantellast (tungt fram + bak) ger markant högre girtröghet I_zz och polaritetskvot κ_z än koncentrerad mittlast', () => {
    const center = [
      makePallet('EUR', 1500, 2.4, 0.025, 'M1'),
      makePallet('EUR', 1500, 2.4, 0.825, 'M2'),
      makePallet('EUR', 1500, 2.4, 1.625, 'M3'),
      makePallet('EUR', 1500, 3.6, 0.025, 'M4'),
      makePallet('EUR', 1500, 3.6, 0.825, 'M5'),
      makePallet('EUR', 1500, 3.6, 1.625, 'M6'),
    ];
    const dumbbell = [
      makePallet('EUR', 1500, 0.0, 0.025, 'F1'),
      makePallet('EUR', 1500, 0.0, 0.825, 'F2'),
      makePallet('EUR', 1500, 0.0, 1.625, 'F3'),
      makePallet('EUR', 1500, 6.0, 0.025, 'B1'),
      makePallet('EUR', 1500, 6.0, 0.825, 'B2'),
      makePallet('EUR', 1500, 6.0, 1.625, 'B3'),
    ];
    const mC = computeMassProperties(CMO123, center, analyze(CMO123, center, { roadClass: 'BK1', lifted: [], samples: 0 }));
    const mD = computeMassProperties(CMO123, dumbbell, analyze(CMO123, dumbbell, { roadClass: 'BK1', lifted: [], samples: 0 }));
    // Samma totalmassa och samma längs-TP (mitt på u = 3,6 m), men helt olika girtröghet!
    expect(mC.totalMass_kg).toBeCloseTo(mD.totalMass_kg, 6);
    expect(mC.cog.x).toBeCloseTo(mD.cog.x, 3);
    // Hantellasten har 9 000 kg på ±3,0 m från mitten → +9 000 · (3,0² − 0,6²) ≈ +77 760 kg·m² högre I_zz!
    expect(mD.izz_kgm2 - mC.izz_kgm2).toBeCloseTo(9000 * (3.0 * 3.0 - 0.6 * 0.6), -1);
    expect(mD.gyrationRatio).toBeGreaterThan(mC.gyrationRatio + 0.35);
  });
});

describe('Krängningspendel, statisk lutning och styrbalans (computeHandlingMetrics)', () => {
  it('hög last ökar I_xx, sänker krängningsfrekvensen f_φ, sänker dämpningen ζ_φ och ökar älgtest-översläng', () => {
    const low = Array.from({ length: 6 }, (_, k) => ({
      ...makePallet('EUR', 1000, Math.floor(k / 3) * 1.2, 0.025 + (k % 3) * 0.8, `L${k}`),
      height: 0.6,
      cogHeight: 0.3,
    }));
    const high = Array.from({ length: 6 }, (_, k) => ({
      ...makePallet('EUR', 1000, Math.floor(k / 3) * 1.2, 0.025 + (k % 3) * 0.8, `H${k}`),
      height: 2.2,
      cogHeight: 1.1,
    }));
    const hLow = computeHandlingMetrics(CMO123, low, analyze(CMO123, low, { roadClass: 'BK1', lifted: [], samples: 0 }), []);
    const hHigh = computeHandlingMetrics(CMO123, high, analyze(CMO123, high, { roadClass: 'BK1', lifted: [], samples: 0 }), []);

    expect(hHigh.mass.ixx_kgm2).toBeGreaterThan(hLow.mass.ixx_kgm2);
    expect(hHigh.effectiveRollStiffness_NmPerRad).toBeLessThan(hLow.effectiveRollStiffness_NmPerRad);
    expect(hHigh.rollFreq_Hz).toBeLessThan(hLow.rollFreq_Hz);
    expect(hHigh.rollDampingRatio).toBeLessThan(hLow.rollDampingRatio);
    expect(hHigh.rollGradient_degPerG).toBeGreaterThan(hLow.rollGradient_degPerG);
    expect(hHigh.doubleLaneOvershoot).toBeGreaterThan(hLow.doubleLaneOvershoot);
  });

  it('snedlast längs vänster vägg ger positiv statisk snedlutning φ_0 = M·g·y_G / k_φ,eff', () => {
    const leftOnly = Array.from({ length: 4 }, (_, k) => makePallet('EUR', 1200, k * 1.2, 0.025, `V${k}`));
    const a = analyze(CMO123, leftOnly, { roadClass: 'BK1', lifted: [], samples: 0 });
    const h = computeHandlingMetrics(CMO123, leftOnly, a, []);
    const expectedDeg = (((h.mass.totalMass_kg * G * h.mass.cog.y) / h.effectiveRollStiffness_NmPerRad) * 180) / Math.PI;
    expect(h.mass.cog.y).toBeGreaterThan(0.15);
    expect(h.staticRoll_deg).toBeCloseTo(expectedDeg, 6);
    expect(h.staticRoll_deg).toBeGreaterThan(0.8);
  });

  it('upplyft stödaxel A3 sänker krängstyvheten, ökar krängningen och minskar understyrningsmarginalen K_us', () => {
    const load = Array.from({ length: 6 }, (_, k) => makePallet('EUR', 900, 1.2 + Math.floor(k / 3) * 1.2, 0.025 + (k % 3) * 0.8, `P${k}`));
    const down = computeHandlingMetrics(CMO123, load, analyze(CMO123, load, { roadClass: 'BK1', lifted: [], samples: 0 }), []);
    const up = computeHandlingMetrics(CMO123, load, analyze(CMO123, load, { roadClass: 'BK1', lifted: ['A3'], samples: 0 }), ['A3']);

    expect(up.rollStiffness_NmPerRad).toBe(down.rollStiffness_NmPerRad - CHASSIS_MODEL.rollStiffness_NmPerRad.tag);
    expect(up.rollGradient_degPerG).toBeGreaterThan(down.rollGradient_degPerG);
    expect(up.understeerGradient_degPerG).toBeLessThan(down.understeerGradient_degPerG);
  });
});
