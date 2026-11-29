/**
 * Fordonsdata för dynamiken (motorbroms, krängning, bromsfördelning) – formler mot handräkning.
 * Uppgifterna finns inte för CMO123; utan dem blir resultatet "kan inte fastställas" (null).
 */
import { describe, expect, it } from 'vitest';
import { analyze } from '../src/analysis';
import { makePallet } from '../src/cargo/scenario';
import { brakeLimit, downhillHoldSpeed } from '../src/physics/road';
import { rolloverWithRoll } from '../src/physics/stability';
import { validateProfile } from '../src/vehicles/adapter';
import { CMO123 } from '../src/vehicles/profiles/CMO123';

const g = 9.80665;
const o = { roadClass: 'BK1' as const, lifted: [] as string[] };

describe('Motorbroms i nedförsbacke', () => {
  it('26 t, 300 kW, 8 %: v = P / (m·g·(sin θ − C_rr·cos θ))', () => {
    const th = Math.atan(0.08);
    const v = (300000 / (26000 * g * (Math.sin(th) - 0.007 * Math.cos(th)))) * 3.6;
    expect(downhillHoldSpeed(26000, 300, 8)).toBeCloseTo(v, 9);
    expect(v).toBeGreaterThan(50);
    expect(v).toBeLessThan(60);
  });
  it('okänd effekt → null; flackare än rullmotståndet → Infinity', () => {
    expect(downhillHoldSpeed(26000, null, 8)).toBeNull();
    expect(downhillHoldSpeed(26000, 300, 0.5)).toBe(Infinity);
  });
  it('CMO123 (VEB+, overifierat): härledda 327/357 kW ger tillbaka 66/72 km/h i 8 % med 25 t', () => {
    const curve = CMO123.dynamics!.engineBrakeCurve!;
    expect(curve).toEqual([
      { rpm: 2100, kW: 327 },
      { rpm: 2300, kW: 357 },
    ]);
    expect(downhillHoldSpeed(25000, 327, 8)!).toBeCloseTo(66, 0);
    expect(downhillHoldSpeed(25000, 357, 8)!).toBeCloseTo(72, 0);
    expect(CMO123.powertrain!.engineBrake_kW).toBe(327); // försiktigt grundvärde (2 100 varv)
    expect(CMO123.powertrain!.auxBrake).toBe('VEB+');
    for (const k of ['powertrain.engineBrake_kW', 'powertrain.auxBrake', 'dynamics.engineBrakeCurve', 'dynamics.rolloverEstimate'])
      expect(CMO123.provenance[k]!.status, k).not.toBe('verified');
  });
  it('CMO123: tippgränsens externa uppskattning ligger inom sina spann och profilen validerar', () => {
    const e = CMO123.dynamics!.rolloverEstimate!;
    expect(e.tagDown).toEqual({ g: 0.46, min: 0.34, max: 0.57 });
    expect(e.tagLifted).toMatchObject({ g: 0.41, min: 0.34, max: 0.54, firstWheelLift_g: 0.4, roll_deg: 10.7 });
    expect(validateProfile(CMO123)).toEqual([]);
    const bad = { ...CMO123, dynamics: { ...CMO123.dynamics!, rolloverEstimate: { ...e, tagDown: { g: 0.6, min: 0.34, max: 0.57 } } } };
    expect(validateProfile(bad).join(' ')).toContain('Tippgränsens uppskattning');
  });
});

describe('Tippgräns med krängning', () => {
  it('a_y/g = (T/2)/(h + (h − h_r)·R_φ): stel 0,60 g, h 1,5 m, h_r 0,8 m, 5 °/g → 0,577 g', () => {
    const r = rolloverWithRoll(0.6 * g, 1.5, 5, 0.8)!;
    const halfT = 0.6 * 1.5;
    expect(r / g).toBeCloseTo(halfT / (1.5 + 0.7 * ((5 * Math.PI) / 180)), 12);
    expect(r / g).toBeCloseTo(0.5765, 3);
  });
  it('utan krängning blir det den stela gränsen; okända uppgifter → null', () => {
    expect(rolloverWithRoll(0.6 * g, 1.5, 0, 0.8)).toBeCloseTo(0.6 * g, 12);
    expect(rolloverWithRoll(0.6 * g, 1.5, null, 0.8)).toBeNull();
    expect(rolloverWithRoll(null, 1.5, 5, 0.8)).toBeNull();
  });
});

describe('Bromsning med fast bromsfördelning (utan ABS)', () => {
  const items = Array.from({ length: 9 }, (_, k) => ({ ...makePallet('EUR', 800, Math.floor(k / 3) * 1.2, 0.025 + (k % 3) * 0.8, `P${k}`), id: `P${k}` }));
  const mu = 0.8;
  it('vid gränsen är bromskraften på den låsande axeln lika med μ·g·N(a)', () => {
    const shares = { A1: 0.5, A2: 0.3, A3: 0.2 };
    const r = brakeLimit(CMO123, items, o, mu, shares)!;
    const m = analyze(CMO123, items, { ...o, samples: 0 }).gross.nominal;
    const at = analyze(CMO123, items, { ...o, samples: 0, quasiStatic: { gradeRad: 0, ax: -r.decel, ay: 0 } });
    const N = at.axles.find((x) => x.id === r.axle)!.load;
    expect(shares[r.axle as keyof typeof shares] * m * r.decel).toBeCloseTo(mu * g * N, 3);
    expect(r.decel).toBeLessThan(mu * g);
  });
  it('fördelning efter de dynamiska axellasterna vid μ·g ger hela μ·g (ideal)', () => {
    const at = analyze(CMO123, items, { ...o, samples: 0, quasiStatic: { gradeRad: 0, ax: -mu * g, ay: 0 } });
    const tot = at.axles.reduce((s, x) => s + x.load, 0);
    const shares = Object.fromEntries(at.axles.map((x) => [x.id, x.load / tot]));
    expect(brakeLimit(CMO123, items, o, mu, shares)!.decel).toBeCloseTo(mu * g, 6);
  });
  it('okänd fördelning → null; profilvalidering kräver summa 100 %', () => {
    expect(brakeLimit(CMO123, items, o, mu, null)).toBeNull();
    const ok = { ...CMO123, dynamics: { rollRate_degPerG: 5, rollAxisHeight_mm: 900, brakeShares: { A1: 0.4, A2: 0.35, A3: 0.25 } } };
    expect(validateProfile(ok)).toEqual([]);
    const bad = { ...ok, dynamics: { ...ok.dynamics, brakeShares: { A1: 0.4, A2: 0.35, A3: 0.2 } } };
    expect(validateProfile(bad).join(' ')).toContain('100 %');
  });
});
