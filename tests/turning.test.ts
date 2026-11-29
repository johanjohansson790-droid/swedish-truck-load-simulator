/**
 * Styrgeometri, Ackermann, boggiskrubb och EU-vändcirkel (12,50 / 5,30 m) kontrollerat mot handräkning.
 */
import { describe, expect, it } from 'vitest';
import { ackermannAngles, EU_TURNING_CIRCLE, euTurningCircle, rearSteerAngle, sweptPathAtRadius, turningScrub } from '../src/physics/turning';
import { G } from '../src/physics/units';
import { CMO123 } from '../src/vehicles/profiles/CMO123';
import { EAO533 } from '../src/vehicles/profiles/EAO533';

describe('Ackermann och medstyrande axel', () => {
  it('uppfyller cot(δ_yttre) − cot(δ_inre) = T / L exakt i både vänster- och högersväng', () => {
    expect(ackermannAngles(0, 4.8, 2.05)).toEqual({
      leftRad: 0,
      rightRad: 0,
      innerRad: 0,
      outerRad: 0,
      turnRadius_m: Infinity,
    });
    const L = 4.8;
    const T = 2.05;
    const left = ackermannAngles((25 * Math.PI) / 180, L, T);
    expect(left.innerRad).toBeGreaterThan(left.outerRad);
    expect(left.leftRad).toBeCloseTo(left.innerRad, 12);
    expect(left.rightRad).toBeCloseTo(left.outerRad, 12);
    expect(1 / Math.tan(left.outerRad) - 1 / Math.tan(left.innerRad)).toBeCloseTo(T / L, 10);

    const right = ackermannAngles((-25 * Math.PI) / 180, L, T);
    expect(right.leftRad).toBeCloseTo(-left.outerRad, 12);
    expect(right.rightRad).toBeCloseTo(-left.innerRad, 12);
  });

  it('medstyrande stödaxel bakom drivaxeln styr emot och pusher framför styr med', () => {
    // CMO123: A2 vid 4,80 m, A3 vid 6,17 m → Δx = +1,37 m bakom vridcentrum
    const a3Left = rearSteerAngle(10, 4.8, 6.17, 1);
    expect(a3Left).toBeCloseTo(-Math.atan2(1.37, 10), 12);
    const a3Right = rearSteerAngle(10, 4.8, 6.17, -1);
    expect(a3Right).toBeCloseTo(Math.atan2(1.37, 10), 12);
    // Pusher framför drivaxeln (t.ex. 3,45 m framför 4,80 m → Δx = −1,35 m): styr åt samma håll som framhjulen
    expect(rearSteerAngle(10, 4.8, 3.45, 1)).toBeCloseTo(Math.atan2(1.35, 10), 12);
    expect(rearSteerAngle(Infinity, 4.8, 6.17, 1)).toBe(0);
  });
});

describe('Boggiskrubb och vridcentrum', () => {
  it('CMO123 med medstyrande A3 har gemensamt vridcentrum på A2 (4,80 m) och noll boggiskrubb', () => {
    const s = turningScrub(CMO123, { A1: 7500, A2: 11000, A3: 7500 }, [], 0.8)!;
    expect(s.pivotX_m).toBeCloseTo(4.8, 9);
    expect(s.effectiveWheelbase_m).toBeCloseTo(4.8, 9);
    expect(s.unsteeredRearCount).toBe(1);
    expect(s.scrubMoment_Nm).toBe(0);
    expect(s.steerUsageRatio).toBe(0);
  });

  it('stel 6×4-boggi (båda bakaxlarna ostyrda): skrubbmoment mot handräkning, μ-oberoende styraxelkvot och 0 vid lyft A3', () => {
    const rigidBogie = {
      ...CMO123,
      axles: CMO123.axles.map((a) => (a.id === 'A3' ? { ...a, steered: false } : a)),
    };
    const loads = { A1: 6000, A2: 10500, A3: 8500 };
    const dry = turningScrub(rigidBogie, loads, [], 0.8)!;
    const ice = turningScrub(rigidBogie, loads, [], 0.1)!;
    // A2 > A3 → medianen ligger på A2 (4,80 m), endast A3 glider på armen 1,37 m
    expect(dry.pivotX_m).toBeCloseTo(4.8, 9);
    expect(dry.scrubMoment_Nm).toBeCloseTo(0.8 * G * 8500 * 1.37, 4);
    expect(ice.scrubMoment_Nm).toBeCloseTo(0.1 * G * 8500 * 1.37, 4);
    // Kvoten F_krav / F_grepp = (8500 · 1,37) / (6000 · 4,80) = 0,40434 – identisk på torr asfalt och is!
    expect(dry.steerUsageRatio).toBeCloseTo((8500 * 1.37) / (6000 * 4.8), 9);
    expect(ice.steerUsageRatio).toBeCloseTo(dry.steerUsageRatio, 12);

    // Lyfts A3 försvinner boggiskrubben helt
    const lifted = turningScrub(rigidBogie, { A1: 5200, A2: 19800, A3: 0 }, ['A3'], 0.8)!;
    expect(lifted.scrubMoment_Nm).toBe(0);
    expect(lifted.steerUsageRatio).toBe(0);

    // Okänd styrbarhet på A3 när A3 är i marken → kan inte fastställas (null)
    const unknownSteer = {
      ...CMO123,
      axles: CMO123.axles.map((a) => (a.id === 'A3' ? { ...a, steered: null } : a)),
    };
    expect(turningScrub(unknownSteer, loads, [], 0.8)).toBeNull();
  });
});

describe('Svepbredd, bakutsväng och EU:s vändcirkelprov (12,50 / 5,30 m)', () => {
  it('CMO123 klarar EU-vändcirkeln med handräknad inre radie 8,362 m, svepbredd 4,138 m och bakutsväng 66,6 cm', () => {
    const loads = { A1: 7500, A2: 11000, A3: 7500 };
    const eu = euTurningCircle(CMO123, loads, [])!;
    // Främre överhäng = 9,901 − 6,170 − 2,506 = 1,225 m → d_fram = 4,800 + 1,225 = 6,025 m
    // R + 1,295 = √(12,5² − 6,025²) = 10,95214 m → R = 9,65714 m, R_inre = 8,36214 m
    const outerBase = Math.sqrt(12.5 * 12.5 - 6.025 * 6.025);
    const R = outerBase - 2.59 / 2;
    expect(eu.outerRadius_m).toBeCloseTo(EU_TURNING_CIRCLE.outerRadius_m, 9);
    expect(eu.turnRadius_m).toBeCloseTo(R, 6);
    expect(eu.innerRadius_m).toBeCloseTo(R - 2.59 / 2, 6);
    expect(eu.sweptWidth_m).toBeCloseTo(12.5 - (R - 2.59 / 2), 6);
    // d_bak = (6,170 + 2,506) − 4,800 = 3,876 m
    expect(eu.tailSwing_m).toBeCloseTo(Math.hypot(outerBase, 3.876) - outerBase, 6);
    expect(eu.passesCorridor).toBe(true);
    expect(eu.innerMargin_m).toBeGreaterThan(3.0);

    // EAO533 klarar också och saknade yttermått ger null ("kan inte fastställas")
    expect(euTurningCircle(EAO533, { A1: 7000, A2: 10000, A3: 7000 }, [])!.passesCorridor).toBe(true);
    expect(euTurningCircle({ ...CMO123, dimensions: null }, loads, [])).toBeNull();
    expect(sweptPathAtRadius(CMO123, loads, [], 1.0)).toBeNull(); // R ≤ B/2
  });
});
