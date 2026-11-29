/**
 * Provkörningens realtidsfysik (src/physics/drive.ts) mot handräkning.
 */
import { describe, expect, it } from 'vitest';
import { DRIVE_TEST, forwardVector, stepDrive, type DriveCarParams, type DriveInput, type DriveState } from '../src/physics/drive';

const g = 9.80665;
const P: DriveCarParams = {
  mass_kg: 20000,
  power_kW: 345,
  driveLoad_kg: 9000,
  wheelbase: 5.0,
  mu: 0.8,
  frontArea: 10,
  rolloverAy: 0.45 * g,
  wheelLiftAy: 0.4 * g,
  cargoAy: 0.2 * g,
  cargoAx: 0.2 * g,
};
const S0: DriveState = { x: 0, z: 0, heading: 0, v: 0, steer: 0 };
const I = (p: Partial<DriveInput> = {}): DriveInput => ({ throttle: 0, brake: 0, steer: 0, reverse: false, ...p });
const run = (s: DriveState, inp: DriveInput, p: DriveCarParams, t: number, dt = 0.01) => {
  let st = s;
  let out = stepDrive(st, inp, p, dt).out;
  for (let k = 0; k < Math.round(t / dt); k++) ({ state: st, out } = stepDrive(st, inp, p, dt));
  return { st, out };
};

describe('Längsled', () => {
  it('start: friktionsbegränsad acceleration (μ·N_driv·g − C_rr·m·g)/m', () => {
    const { out } = stepDrive(S0, I({ throttle: 1 }), P, 0.01);
    const a = (0.8 * 9000 * g - DRIVE_TEST.crr * 20000 * g) / 20000;
    expect(out.ax).toBeCloseTo(a, 6);
  });
  it('på is spinner hjulen: accelerationen blir μ_is-begränsad', () => {
    const { out } = stepDrive(S0, I({ throttle: 1 }), { ...P, mu: 0.1 }, 0.01);
    expect(out.ax).toBeCloseTo((0.1 * 9000 * g - DRIVE_TEST.crr * 20000 * g) / 20000, 6);
  });
  it('full broms från 20 m/s: retardation μ·g + motstånd, bilen stannar och backar inte', () => {
    const s = { ...S0, v: 20 };
    const { out } = stepDrive(s, I({ brake: 1 }), P, 0.01);
    const res = DRIVE_TEST.crr * g + (0.5 * DRIVE_TEST.rho * DRIVE_TEST.cd * 10 * 400) / 20000;
    expect(-out.ax).toBeCloseTo(0.8 * g + res, 3);
    const { st } = run(s, I({ brake: 1 }), P, 5);
    expect(st.v).toBe(0);
  });
  it('rakt fram mot −X: framåtriktningen (−cos h, sin h)', () => {
    const { st } = run({ ...S0, v: 10 }, I({ throttle: 0.2 }), P, 1);
    expect(st.x).toBeLessThan(-9);
    expect(Math.abs(st.z)).toBeLessThan(1e-9);
    expect(forwardVector(Math.PI / 2)[1]).toBeCloseTo(1, 12);
  });
  it('backväxel: backar högst 2,5 m/s', () => {
    const { st } = run(S0, I({ throttle: 1, reverse: true }), P, 10);
    expect(st.v).toBeCloseTo(-DRIVE_TEST.vReverse, 9);
  });
});

describe('Sidled', () => {
  it('kinematisk kurva: R = L / tan δ och a_y = v² / R', () => {
    const steer = 0.2;
    const s = { ...S0, v: 8, steer };
    const { out } = stepDrive(s, I({ steer: steer / DRIVE_TEST.maxSteer, throttle: 0.15 }), P, 0.001);
    const R = 5 / Math.tan(steer);
    expect(out.radius).toBeCloseTo(R, 9);
    expect(out.ay).toBeCloseTo((out.ay / Math.abs(out.ay)) * (8 * 8) / R, 1);
    expect(out.ay).toBeGreaterThan(0); // vänster
  });
  it('för skarp kurva i hög fart: bilen glider, a_y begränsas till μ·g', () => {
    const s = { ...S0, v: 20, steer: 0.3 };
    const { out } = stepDrive(s, I({ steer: 0.3 / DRIVE_TEST.maxSteer }), P, 0.001);
    expect(out.skidding).toBe(true);
    expect(Math.abs(out.ay)).toBeCloseTo(0.8 * g, 6);
    expect(out.tipped).toBe(true); // 0,8 g > tippgränsen 0,45 g – tippningen kommer före glidningen
  });
  it('varningar i rätt ordning: gods (0,2 g) → hjullyft (0,4 g) → tippning (0,45 g)', () => {
    const at = (ayG: number) => {
      // v vald så att a_y = ayG·g vid δ = 0,1
      const R = 5 / Math.tan(0.1);
      const v = Math.sqrt(ayG * g * R);
      return stepDrive({ ...S0, v, steer: 0.1 }, I({ steer: 0.1 / DRIVE_TEST.maxSteer, throttle: 0.3 }), P, 1e-4).out;
    };
    expect(at(0.15)).toMatchObject({ cargoSlide: null, wheelLift: false, tipped: false });
    expect(at(0.3)).toMatchObject({ cargoSlide: 'right', wheelLift: false, tipped: false });
    expect(at(0.42)).toMatchObject({ wheelLift: true, tipped: false });
    expect(at(0.47).tipped).toBe(true);
    expect(at(0.3).rollRatio!).toBeCloseTo(0.3 / 0.45, 2);
  });
  it('hård inbromsning får osäkrat gods att glida framåt', () => {
    const { out } = stepDrive({ ...S0, v: 15 }, I({ brake: 0.5 }), P, 0.01);
    expect(out.cargoSlide).toBe('forward');
  });
  it('ratten vrids med begränsad hastighet', () => {
    const { state } = stepDrive(S0, I({ steer: 1 }), P, 0.1);
    expect(state.steer).toBeCloseTo(DRIVE_TEST.steerRate * 0.1, 12);
  });
});
