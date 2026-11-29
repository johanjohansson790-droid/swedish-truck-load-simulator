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

describe('Friktionscirkel och hjälpbroms (v0.20)', () => {
  it('friktionscirkeln begränsar inbromsning i kurva', () => {
    // μ 0,5, v 10 m/s, tan δ = 0,2, L 5 m: a_y = 10·10·0,2/5 = 4,0 m/s²; kvar för broms √(4,903² − 4²) = 2,836 m/s²
    // + rull- och luftmotstånd 0,069 + 0,018 → ≈ 2,92 m/s²
    const p: DriveCarParams = { mass_kg: 20000, power_kW: 345, driveLoad_kg: 10000, wheelbase: 5, mu: 0.5, frontArea: 10, rolloverAy: null, wheelLiftAy: null, cargoAy: null, cargoAx: null };
    const steer = Math.atan(0.2);
    const s = { x: 0, z: 0, heading: 0, v: 10, steer };
    const { out } = stepDrive(s, { throttle: 0, brake: 1, steer: steer / DRIVE_TEST.maxSteer, reverse: false }, p, 0.005);
    expect(out.skidding).toBe(true);
    expect(-out.ax).toBeGreaterThan(2.7);
    expect(-out.ax).toBeLessThan(3.2);
  });

  it('hjälpbroms (VEB+) ger P/v på torr asfalt och begränsas av drivgreppet på is', () => {
    // Torrt: 327 kW / 20 m/s = 16 350 N → 0,8175 m/s² + motstånd 0,069 + 0,072 = 0,958 m/s²
    // Is: P/v = 32 700 N men drivgreppet 0,1·10 000·g = 9 807 N → 0,490 + 0,069 + 0,018 = 0,577 m/s²
    const base: DriveCarParams = { mass_kg: 20000, power_kW: 345, driveLoad_kg: 10000, wheelbase: 5, mu: 0.8, frontArea: 10, engineBrake_kW: 327, rolloverAy: null, wheelLiftAy: null, cargoAy: null, cargoAx: null };
    const s = { x: 0, z: 0, heading: 0, v: 20, steer: 0 };
    const dry = stepDrive(s, { throttle: 0, brake: 0, steer: 0, reverse: false, retarder: true }, base, 0.005);
    expect(-dry.out.ax).toBeCloseTo(0.958, 2);
    const ice = stepDrive({ ...s, v: 10 }, { throttle: 0, brake: 0, steer: 0, reverse: false, retarder: true }, { ...base, mu: 0.1 }, 0.005);
    expect(-ice.out.ax).toBeCloseTo(0.577, 2);
  });
});

describe('Dynamisk lastöverföring (v0.21)', () => {
  it('dynamisk lastöverföring ökar drivgreppet vid acceleration och minskar det vid hjälpbroms', () => {
    const base = {
      mass_kg: 20000,
      power_kW: 600,
      driveLoad_kg: 10000,
      driveLoadPerAx: 400,
      wheelbase: 5,
      mu: 0.5,
      frontArea: 10,
      engineBrake_kW: 327,
      rolloverAy: null,
      wheelLiftAy: null,
      cargoAy: null,
      cargoAx: null,
    };
    // Start från stillastående: rullmotstånd = 0.007 * 20000 * 9.80665 = 1372.931 N
    // c = 0.5 * 400 * 9.80665 / 20000 = 0.0980665
    // F_max = (49033.25 - 0.0980665 * 1372.931) / (1 - 0.0980665) ≈ 54215.3 N => a_x ≈ 2.642 m/s²
    // (Utan lastöverföring: (49033.25 - 1372.931) / 20000 ≈ 2.383 m/s²)
    const s0 = { x: 0, z: 0, heading: 0, v: 0, steer: 0 };
    const accStatic = stepDrive(s0, { throttle: 1, brake: 0, steer: 0, reverse: false }, { ...base, driveLoadPerAx: 0 }, 0.005);
    const accDyn = stepDrive(s0, { throttle: 1, brake: 0, steer: 0, reverse: false }, base, 0.005);
    expect(accStatic.out.ax).toBeCloseTo(2.383, 2);
    expect(accDyn.out.ax).toBeCloseTo(2.642, 2);

    // Hjälpbroms på is (mu = 0.1, v = 10 m/s): lastöverföring framåt avlastar drivaxeln => lägre retardation än statiskt
    const iceBase = { ...base, mu: 0.1 };
    const s10 = { x: 0, z: 0, heading: 0, v: 10, steer: 0 };
    const retStatic = stepDrive(s10, { throttle: 0, brake: 0, steer: 0, reverse: false, retarder: true }, { ...iceBase, driveLoadPerAx: 0 }, 0.005);
    const retDyn = stepDrive(s10, { throttle: 0, brake: 0, steer: 0, reverse: false, retarder: true }, iceBase, 0.005);
    expect(-retDyn.out.ax).toBeLessThan(-retStatic.out.ax);
  });
});

describe('Friktionscirkel på drivaxeln (v0.22)', () => {
  it('friktionscirkeln begränsar drivkraften i kurva och flaggar hjulspinn', () => {
    // v = 10 m/s, L = 5 m, tan(delta) = 0.2 => R = 25 m => a_y = 4.0 m/s²
    // mu = 0.5 => lim = 4.903325 m/s² => muEff = 0.5 * sqrt(1 - (4/4.903325)^2) ≈ 0.289168
    // tractionDrive = muEff * 10000 * 9.80665 ≈ 28357.65 N (powerForce = 54000 N => hjulspinn)
    // resist = 0.007 * 20000 * 9.80665 + 0.5 * 1.2 * 0.6 * 10 * 100 = 1732.931 N
    // ax = (28357.65 - 1732.931) / 20000 ≈ 1.331 m/s² (rakt fram: ≈ 2.365 m/s²)
    const p = {
      mass_kg: 20000,
      power_kW: 600,
      driveLoad_kg: 10000,
      driveLoadPerAx: 0,
      wheelbase: 5,
      mu: 0.5,
      frontArea: 10,
      rolloverAy: null,
      wheelLiftAy: null,
      cargoAy: null,
      cargoAx: null,
    };
    const steer = Math.atan(0.2);
    const straight = stepDrive({ x: 0, z: 0, heading: 0, v: 10, steer: 0 }, { throttle: 1, brake: 0, steer: 0, reverse: false }, p, 0.005);
    const turning = stepDrive({ x: 0, z: 0, heading: 0, v: 10, steer }, { throttle: 1, brake: 0, steer: steer / DRIVE_TEST.maxSteer, reverse: false }, p, 0.005);
    expect(straight.out.ax).toBeCloseTo(2.365, 2);
    expect(turning.out.ax).toBeCloseTo(1.331, 2);
    expect(turning.out.wheelspin).toBe(true);
  });
});

describe('Kombinerad godsbelastning (v0.23)', () => {
  it('osäkrat gods glider vid kombinerad kurva och inbromsning (friktionsellips)', () => {
    // v = 10 m/s, L = 5 m, tan(delta) = 0,075 => R = 66,67 m => a_y = 1,5 m/s²
    // cargoAy = 2,0 m/s², cargoAx = 2,0 m/s²: varken a_y = 1,5 eller broms ~1,66 räcker ensamt,
    // men (1,5/2,0)² + (1,66/2,0)² ≈ 0,56 + 0,69 = 1,25 > 1 => godset glider framåt.
    const p: DriveCarParams = {
      mass_kg: 20000,
      power_kW: 345,
      driveLoad_kg: 10000,
      wheelbase: 5,
      mu: 0.8,
      frontArea: 10,
      rolloverAy: null,
      wheelLiftAy: null,
      cargoAy: 2.0,
      cargoAx: 2.0,
    };
    const steer = Math.atan(0.075);
    const s = { x: 0, z: 0, heading: 0, v: 10, steer };
    // Bara kurva (ingen broms): glider inte
    const curveOnly = stepDrive(s, { throttle: 0, brake: 0, steer: steer / DRIVE_TEST.maxSteer, reverse: false }, p, 0.005);
    expect(curveOnly.out.cargoSlide).toBeNull();
    // Bara mild broms (brake = 0,2 => ~1,57 m/s² + motstånd ≈ 1,66 m/s² < 2,0): glider inte
    const brakeOnly = stepDrive({ ...s, steer: 0 }, { throttle: 0, brake: 0.2, steer: 0, reverse: false }, p, 0.005);
    expect(brakeOnly.out.cargoSlide).toBeNull();
    // Kurva + samma milda broms: kombinerad belastning > 1 => godset glider
    const combined = stepDrive(s, { throttle: 0, brake: 0.2, steer: steer / DRIVE_TEST.maxSteer, reverse: false }, p, 0.005);
    expect(combined.out.cargoSlide).toBe('forward');
  });
});

describe('Asymmetrisk tippgräns och sidoförstängning (v0.24)', () => {
  it('last längs vänster sida: högerkurva når sin lägre tippgräns medan motsvarande vänsterkurva är stabil', () => {
    // tan(delta) = 0,2, L = 5 m => R = 25 m; v = 10 m/s => |a_y| = 4,0 m/s² (≈ 0,41 g)
    const steer = Math.atan(0.2);
    const p: DriveCarParams = {
      ...P,
      rolloverAy: 3.5,
      rolloverLeftAy: 5.2, // vänsterkurva (last på insidan): högre gräns
      rolloverRightAy: 3.5, // högerkurva (last på utsidan): lägre gräns
      cargoAy: null,
      cargoAx: null,
    };
    const leftTurn = stepDrive({ ...S0, v: 10, steer }, I({ steer: steer / DRIVE_TEST.maxSteer }), p, 0.001);
    const rightTurn = stepDrive({ ...S0, v: 10, steer: -steer }, I({ steer: -steer / DRIVE_TEST.maxSteer }), p, 0.001);
    expect(leftTurn.out.tipped).toBe(false);
    expect(leftTurn.out.rollRatio!).toBeCloseTo(leftTurn.out.ay / 5.2, 3);
    expect(rightTurn.out.tipped).toBe(true);
    expect(rightTurn.out.rollRatio!).toBeCloseTo(Math.abs(rightTurn.out.ay) / 3.5, 3);
  });

  it('gods förstängt mot vänster vägg glider inte i högerkurva + mild broms, men glider i vänsterkurva + mild broms', () => {
    const steer = Math.atan(0.075); // |a_y| ≈ 1,5 m/s² vid v = 10 m/s
    const p: DriveCarParams = {
      mass_kg: 20000,
      power_kW: 345,
      driveLoad_kg: 10000,
      wheelbase: 5,
      mu: 0.8,
      frontArea: 10,
      rolloverAy: null,
      wheelLiftAy: null,
      cargoAy: 2.0,
      cargoLeftAy: null, // förstängt mot vänster vägg
      cargoRightAy: 2.0, // öppet åt höger
      cargoAx: 2.0,
    };
    // Högerkurva (steer < 0 => a_y < 0 => tröghetskraft åt vänster mot väggen): bara bromsen < 2,0 verkar mot friktionen
    const rightTurn = stepDrive({ ...S0, v: 10, steer: -steer }, { throttle: 0, brake: 0.2, steer: -steer / DRIVE_TEST.maxSteer, reverse: false }, p, 0.005);
    expect(rightTurn.out.cargoSlide).toBeNull();
    // Vänsterkurva (steer > 0 => a_y > 0 => tröghetskraft åt höger ut från väggen): friktionsellipsen löser ut
    const leftTurn = stepDrive({ ...S0, v: 10, steer }, { throttle: 0, brake: 0.2, steer: steer / DRIVE_TEST.maxSteer, reverse: false }, p, 0.005);
    expect(leftTurn.out.cargoSlide).toBe('forward');
  });
});

describe('Dynamiskt framaxelgrepp och telemetri (v0.25)', () => {
  it('friktionscirkelandel (gripUsage) är 0 stillastående, 1,0 vid full ABS-broms och retarderActive följer VEB+', () => {
    const still = stepDrive(S0, I(), P, 0.01).out;
    expect(still.gripUsage).toBe(0);
    expect(still.retarderActive).toBe(false);

    const brake = stepDrive({ ...S0, v: 20 }, I({ brake: 1 }), P, 0.01).out;
    expect(brake.gripUsage).toBeCloseTo(1, 3);

    const ret = stepDrive({ ...S0, v: 20 }, I({ retarder: true }), { ...P, engineBrake_kW: 327 }, 0.01).out;
    expect(ret.retarderActive).toBe(true);
  });

  it('avlastad framaxel under kraftig acceleration ger understyrning (lägre sidogräns) och dynamiska axellaster redovisas', () => {
    // v = 12 m/s, L = 5 m, tan(delta) = 0,20 => a_y = 5,76 m/s² < 0,7·g = 6,865 m/s² (klarar vid rullning)
    // Med mu = 0,7, power = 600 kW, frontLoad_kg = 5 000, frontLoadPerAx = -500 kg/(m/s²):
    // vid full gas blir a_x ≈ 2,0 m/s² => framaxeln sjunker till ~4 000 kg (-20 %)
    // => latLim ≈ 6,865 * 0,80 ≈ 5,49 m/s² < 5,76 m/s² => understyrning (skidding = true, slipRad > 0)!
    const steer = Math.atan(0.2);
    const p: DriveCarParams = {
      ...P,
      power_kW: 600,
      mu: 0.7,
      driveLoad_kg: 11000,
      driveLoadPerAx: 500,
      frontLoad_kg: 5000,
      frontLoadPerAx: -500,
      rolloverAy: null,
      cargoAy: null,
      cargoAx: null,
    };
    const coast = stepDrive({ ...S0, v: 12, steer }, I({ steer: steer / DRIVE_TEST.maxSteer }), p, 0.005).out;
    const accel = stepDrive({ ...S0, v: 12, steer }, I({ throttle: 1, steer: steer / DRIVE_TEST.maxSteer }), p, 0.005).out;
    expect(coast.skidding).toBe(false);
    expect(coast.slipRad).toBe(0);
    expect(accel.ax).toBeGreaterThan(1.5);
    expect(accel.dynFront_kg!).toBeCloseTo(5000 - 500 * accel.ax, 3);
    expect(accel.dynDrive_kg).toBeCloseTo(11000 + 500 * accel.ax, 3);
    expect(accel.skidding).toBe(true);
    expect(accel.skidMode).toBe('understeer');
    expect(accel.slipRad).toBeGreaterThan(0);
    expect(accel.ay).toBeLessThan(coast.ay);
  });

  it('VEB+ motorbroms i kurva på is: upplyft stödaxel ger bakvagnssladd (oversteer), nedfälld stödaxel stabiliserar', () => {
    // v = 10 m/s, L = 5 m, mu = 0,1 (lim = 0,9807 m/s²), tan(delta) = 0,04 => a_y0 = 0,80 m/s²
    const steer = Math.atan(0.04);
    const baseIce: DriveCarParams = {
      ...P,
      mu: 0.1,
      engineBrake_kW: 327,
      frontLoad_kg: 6000,
      frontLoadPerAx: -800,
      rolloverAy: null,
      cargoAy: null,
      cargoAx: null,
    };
    // Stödaxel A3 upplyft (rearNonDrivenLoad_kg = 0): VEB+ mättar drivaxeln A2 som dessutom avlastas framåt => oversteer!
    const tagUp = stepDrive(
      { ...S0, v: 10, steer },
      I({ steer: steer / DRIVE_TEST.maxSteer, retarder: true }),
      { ...baseIce, driveLoad_kg: 14000, driveLoadPerAx: 800, rearNonDrivenLoad_kg: 0, rearNonDrivenLoadPerAx: 0 },
      0.005,
    ).out;
    expect(tagUp.retarderActive).toBe(true);
    expect(tagUp.rearLatLimit_mps2).toBeLessThan(tagUp.frontLatLimit_mps2);
    expect(tagUp.skidding).toBe(true);
    expect(tagUp.skidMode).toBe('oversteer');
    expect(tagUp.slipRad).toBeLessThan(0); // bakändan glider utåt i vänsterkurvan

    // Samma 14 t bak men med nedfälld medrullande stödaxel A3 (5 500 kg som inte bromsas av VEB+): behåller sidogreppet!
    const tagDown = stepDrive(
      { ...S0, v: 10, steer },
      I({ steer: steer / DRIVE_TEST.maxSteer, retarder: true }),
      { ...baseIce, driveLoad_kg: 8500, driveLoadPerAx: 500, rearNonDrivenLoad_kg: 5500, rearNonDrivenLoadPerAx: 300 },
      0.005,
    ).out;
    expect(tagDown.rearLatLimit_mps2).toBeGreaterThan(0.8);
    expect(tagDown.skidding).toBe(false);
    expect(tagDown.skidMode).toBe('none');
  });
});
