/**
 * Provkörningens realtidsfysik (src/physics/drive.ts) mot handräkning.
 */
import { describe, expect, it } from 'vitest';
import { brakeFadeFactor, DRIVE_TEST, forwardVector, stepDrive, type DriveCarParams, type DriveInput, type DriveState } from '../src/physics/drive';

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

describe('4-DOF chassi, växellåda, bromsvärme, älgtest-översläng och tvåvägskoppling (v0.29)', () => {
  const P4: DriveCarParams = {
    mass_kg: 24000,
    power_kW: 345,
    driveLoad_kg: 10500,
    driveLoadPerAx: 420,
    frontLoad_kg: 7500,
    frontLoadPerAx: -650,
    rearNonDrivenLoad_kg: 6000,
    rearNonDrivenLoadPerAx: 230,
    wheelbase: 5.3,
    mu: 0.8,
    frontArea: 11.1,
    rolloverAy: null,
    wheelLiftAy: null,
    cargoAy: null,
    cargoAx: null,
    engineBrake_kW: 327,
    chassis: {
      a_m: 3.65,
      b_m: 1.65,
      izz_kgm2: 185000,
      ixx_kgm2: 42000,
      iyy_kgm2: 195000,
      rollArm_m: 0.95,
      cogHeight_m: 1.67,
      cogY_m: 0,
      rollStiffness_NmPerRad: 1_680_000,
      frontRollStiffnessShare: 0.23,
      rollDamping_NmsPerRad: 75_000,
      frontTrack_m: 2.05,
      rearTrack_m: 1.83,
      frontTwin: false,
      driveTwin: true,
      tagTwin: false,
      tagSteered: true,
      scrubArm_kgm: 0,
      engineBrakeCurve: [
        { rpm: 2100, kW: 327 },
        { rpm: 2300, kW: 357 },
      ],
    },
  };

  it('12-stegs automatlåda växlar upp vid acceleration och växlar ned till högt varvtal med VEB+', () => {
    let st: DriveState = { ...S0, gear: 1, rpm: 650, brakeTemp_C: 40 };
    let out = stepDrive(st, I({ throttle: 1 }), P4, 0.01).out;
    for (let k = 0; k < 2200; k++) ({ state: st, out } = stepDrive(st, I({ throttle: 1 }), P4, 0.01));
    expect(st.v).toBeGreaterThan(18);
    expect(out.gear).toBeGreaterThanOrEqual(9);
    expect(out.rpm).toBeGreaterThan(900);
    expect(out.rpm).toBeLessThan(2000);

    // Aktivera VEB+: automatlådan växlar ned för högre motorvarvtal utan att värma färdbromsarna!
    const gearBefore = out.gear;
    const tempBefore = out.brakeTemp_C;
    for (let k = 0; k < 150; k++) ({ state: st, out } = stepDrive(st, I({ retarder: true }), P4, 0.01));
    expect(out.retarderActive).toBe(true);
    expect(out.gear).toBeLessThan(gearBefore);
    expect(out.rpm).toBeGreaterThan(1700);
    expect(out.brakeTemp_C).toBeLessThanOrEqual(tempBefore + 0.01);
  });

  it('termisk bromsfading: upprepade hårda färdbromsningar värmer bromsarna över 320 °C och sänker brakeFade', () => {
    expect(brakeFadeFactor(200)).toBe(1);
    expect(brakeFadeFactor(485)).toBeCloseTo(0.775, 3);
    expect(brakeFadeFactor(700)).toBe(0.55);

    // Fem nödstopp från 24 m/s (86 km/h) i rad värmer skivorna ordentligt
    let temp = 40;
    for (let runIdx = 0; runIdx < 5; runIdx++) {
      let st: DriveState = { ...S0, v: 24, gear: 12, rpm: 1200, brakeTemp_C: temp };
      for (let k = 0; k < 400 && st.v > 0.1; k++) {
        const r = stepDrive(st, I({ brake: 1 }), P4, 0.01);
        st = r.state;
      }
      temp = st.brakeTemp_C ?? temp;
    }
    expect(temp).toBeGreaterThan(330);
    const faded = stepDrive({ ...S0, v: 20, brakeTemp_C: temp }, I({ brake: 1 }), P4, 0.01).out;
    expect(faded.brakeFade).toBeLessThan(1);
  });

  it('krängningspendel: snabb dubbel undanmanöver (älgtest) ger tydlig dynamisk översläng över stadig kurva i samma fart', () => {
    const ch = P4.chassis!;
    const kEff = ch.rollStiffness_NmPerRad - P4.mass_kg * g * ch.rollArm_m;
    const steerCmd = 0.12; // realistiskt älgtest vid 15 m/s (54 km/h, stadig kurva ≈ 0,32 g – linjärt däckgrepp)

    // Fall 1: stadig vänstersväng (4 s) – krängningen ställer in sig nära statisk jämvikt φ_eq = M·h_s·a_y / k_φ,eff
    let stSteady: DriveState = { ...S0, v: 15, gear: 10, rpm: 1300 };
    let steadyOut = stepDrive(stSteady, I({ throttle: 0.08, steer: steerCmd }), P4, 0.005).out;
    for (let k = 0; k < 800; k++) {
      ({ state: stSteady, out: steadyOut } = stepDrive(stSteady, I({ throttle: 0.08, steer: steerCmd }), P4, 0.005));
      stSteady.v = 15;
    }
    const steadyEq = (P4.mass_kg * ch.rollArm_m * steadyOut.ay) / kEff;
    expect(steadyOut.rollRad).toBeCloseTo(steadyEq, 2);

    // Fall 2: dubbel undanmanöver i exakt samma fart 15 m/s – etablerad högerkurva följt av snabbt motkast till vänster
    let stMoose: DriveState = { ...S0, v: 15, gear: 10, rpm: 1300 };
    for (let k = 0; k < 400; k++) {
      const r = stepDrive(stMoose, I({ throttle: 0.08, steer: -steerCmd }), P4, 0.005);
      stMoose = { ...r.state, v: 15 };
    }
    let moosePeakRoll = 0;
    for (let k = 0; k < 400; k++) {
      const r = stepDrive(stMoose, I({ throttle: 0.08, steer: steerCmd }), P4, 0.005);
      stMoose = { ...r.state, v: 15 };
      moosePeakRoll = Math.max(moosePeakRoll, r.out.rollRad);
    }
    // Dynamisk översläng i motfas: toppkrängningen överstiger stadig kurva i samma fart och rattutslag
    expect(moosePeakRoll).toBeGreaterThan(steadyOut.rollRad * 1.01);
  });

  it('tvåvägskoppling: förskjuten last (cogShiftY_m) och väggimpuls flyttar hjullaster och lutar skåpet', () => {
    // Förskjutning åt höger (cogShiftY_m = −0,12 m) belastar höger hjulpar och lutar skåpet åt höger (rollRad > 0)
    let st: DriveState = { ...S0, v: 0, roll: 0, rollRate: 0 };
    let out = stepDrive(st, I({ cogShiftY_m: -0.12 }), P4, 0.005).out;
    for (let k = 0; k < 400; k++) ({ state: st, out } = stepDrive(st, I({ cogShiftY_m: -0.12 }), P4, 0.005));
    expect(out.rollRad).toBeGreaterThan(0.01);
    expect(out.wheelLoads.drive.right_kg).toBeGreaterThan(out.wheelLoads.drive.left_kg + 1200);
    // Väggslagimpuls ger omedelbar ökning av rollRate
    const hit = stepDrive({ ...S0, v: 10 }, I({ rollImpulse_Nms: 4000 }), P4, 0.005);
    expect(hit.state.rollRate!).toBeGreaterThan(0.05);
  });

  it('2-DOF däckdynamik: motstyrning häver bakvagnssladd snabbare än att hålla kvar ratten in i kurvan', () => {
    // Bilen ligger i en vänstersladd (yawRate = +0,45 rad/s, bakvagnen ute åt höger vy = −2,2 m/s) på halt underlag
    const slideStart: DriveState = { ...S0, v: 14, steer: 0.15, vy: -2.2, yawRate: 0.45, gear: 9, rpm: 1300 };
    const pWet = { ...P4, mu: 0.35 };
    let stKeep = { ...slideStart };
    let stCounter = { ...slideStart };
    for (let k = 0; k < 160; k++) {
      stKeep = stepDrive(stKeep, I({ steer: 0.6 }), pWet, 0.005).state;
      stCounter = stepDrive(stCounter, I({ steer: -0.6 }), pWet, 0.005).state;
    }
    // Under 0,8 s motstyrning bromsas girhastigheten tydligt ned jämfört med att fortsätta styra inåt
    expect(stCounter.yawRate!).toBeLessThan(stKeep.yawRate! - 0.15);
  });
});

describe('Elektroniska stödsystem (ESC/RSP/ASR/ABS), väglutning och externt skvalpmoment (v0.30)', () => {
  const P4: DriveCarParams = {
    mass_kg: 24000,
    power_kW: 345,
    driveLoad_kg: 10500,
    driveLoadPerAx: 420,
    frontLoad_kg: 7500,
    frontLoadPerAx: -650,
    rearNonDrivenLoad_kg: 6000,
    rearNonDrivenLoadPerAx: 230,
    wheelbase: 5.3,
    mu: 0.8,
    frontArea: 11.1,
    rolloverAy: null,
    wheelLiftAy: null,
    cargoAy: null,
    cargoAx: null,
    engineBrake_kW: 327,
    chassis: {
      a_m: 3.65,
      b_m: 1.65,
      izz_kgm2: 185000,
      ixx_kgm2: 42000,
      iyy_kgm2: 195000,
      rollArm_m: 0.95,
      cogHeight_m: 1.67,
      cogY_m: 0,
      rollStiffness_NmPerRad: 1_680_000,
      frontRollStiffnessShare: 0.23,
      rollDamping_NmsPerRad: 75_000,
      frontTrack_m: 2.05,
      rearTrack_m: 1.83,
      frontTwin: false,
      driveTwin: true,
      tagTwin: false,
      tagSteered: true,
      scrubArm_kgm: 0,
      engineBrakeCurve: [
        { rpm: 2100, kW: 327 },
        { rpm: 2300, kW: 357 },
      ],
    },
  };

  it('körbar väglutning: −8 % nedförsbacke accelererar utan gas (a ≈ g·sin θ − motstånd) och färdbroms värmer skivor medan VEB+ håller kallt', () => {
    const theta = Math.atan(-0.08); // −8 % nedför
    const rCoast = stepDrive({ ...S0, v: 15, gear: 10, rpm: 1300 }, I({ gradePct: -8 }), P4, 0.01);
    const resist = DRIVE_TEST.crr * g * Math.cos(theta) + (0.5 * DRIVE_TEST.rho * DRIVE_TEST.cd * P4.frontArea * 15 * 15) / P4.mass_kg;
    expect(rCoast.out.ax).toBeCloseTo(-g * Math.sin(theta) - resist, 3);
    expect(rCoast.out.ax).toBeGreaterThan(0.5);

    // 25 s hållbromsning i −8 % nedförsbacke: lätt färdbroms (~10 %) värmer bromsarna över 120 °C medan VEB+ håller kallt
    let stBrake: DriveState = { ...S0, v: 18, gear: 11, rpm: 1400, brakeTemp_C: 40 };
    let stVeb: DriveState = { ...S0, v: 18, gear: 11, rpm: 1400, brakeTemp_C: 40 };
    for (let k = 0; k < 2500; k++) {
      stBrake = stepDrive(stBrake, I({ brake: 0.1, gradePct: -8 }), P4, 0.01).state;
      stVeb = stepDrive(stVeb, I({ retarder: true, gradePct: -8 }), P4, 0.01).state;
    }
    expect(stBrake.brakeTemp_C!).toBeGreaterThan(120);
    expect(stVeb.brakeTemp_C!).toBeLessThan(45);
  });

  it('uppförsbacke +12 % kräver dragkraft mot tyngdkraften (m·g·sin θ) och minskar accelerationen', () => {
    const flat = stepDrive({ ...S0, v: 5, gear: 5, rpm: 1300 }, I({ throttle: 1, gradePct: 0 }), P4, 0.01);
    const uphill = stepDrive({ ...S0, v: 5, gear: 5, rpm: 1300 }, I({ throttle: 1, gradePct: 12 }), P4, 0.01);
    const gradeA = g * Math.sin(Math.atan(0.12));
    expect(flat.out.ax - uphill.out.ax).toBeCloseTo(gradeA, 2);
  });

  it('ASR antispinn på is begränsar drivkraften och eliminerar hjulspinn när escEnabled är på', () => {
    const pIce = { ...P4, mu: 0.1 };
    const off = stepDrive({ ...S0, v: 2, gear: 2, rpm: 1200 }, I({ throttle: 1, escEnabled: false }), pIce, 0.01).out;
    const on = stepDrive({ ...S0, v: 2, gear: 2, rpm: 1200 }, I({ throttle: 1, escEnabled: true }), pIce, 0.01).out;
    expect(off.wheelspin).toBe(true);
    expect(off.asrActive).toBe(false);
    expect(on.asrActive).toBe(true);
    expect(on.wheelspin).toBe(false);
  });

  it('RSP vältprevention stryper gas och bromsar automatiskt innan lastbilen når vältning i för snabb kurva', () => {
    let stOff: DriveState = { ...S0, v: 18, steer: 0, gear: 11, rpm: 1350 };
    let stOn: DriveState = { ...S0, v: 18, steer: 0, gear: 11, rpm: 1350 };
    let rspFired = false;
    let tippedOff = false;
    let tippedOn = false;
    for (let k = 0; k < 500; k++) {
      const rOff = stepDrive(stOff, I({ throttle: 0.8, steer: 0.35, escEnabled: false }), P4, 0.005);
      const rOn = stepDrive(stOn, I({ throttle: 0.8, steer: 0.35, escEnabled: true }), P4, 0.005);
      stOff = rOff.state;
      stOn = rOn.state;
      if (rOff.out.tipped) tippedOff = true;
      if (rOn.out.tipped) tippedOn = true;
      if (rOn.out.rspActive) rspFired = true;
    }
    expect(tippedOff).toBe(true);
    expect(rspFired).toBe(true);
    expect(tippedOn).toBe(false);
    expect(stOn.v).toBeLessThan(13); // RSP har bromsat ned farten!
  });

  it('ESC antisladd dämpar överstyrning (girhastighetsfel) på halt underlag snabbare än utan ESC', () => {
    const slideStart: DriveState = { ...S0, v: 14, steer: 0.06, vy: -2.0, yawRate: 0.48, gear: 9, rpm: 1300 };
    const pWet = { ...P4, mu: 0.35 };
    let stOff = { ...slideStart };
    let stOn = { ...slideStart };
    let escFired = false;
    for (let k = 0; k < 160; k++) {
      stOff = stepDrive(stOff, I({ steer: 0.1, escEnabled: false }), pWet, 0.005).state;
      const rOn = stepDrive(stOn, I({ steer: 0.1, escEnabled: true }), pWet, 0.005);
      stOn = rOn.state;
      if (rOn.out.escActive) escFired = true;
    }
    expect(escFired).toBe(true);
    expect(Math.abs(stOn.yawRate!)).toBeLessThan(Math.abs(stOff.yawRate!) - 0.12);
  });

  it('externt krängningsmoment (rollTorque_Nm från vätskeskvalp) kränger karossen och omfördelar hjullaster', () => {
    let st: DriveState = { ...S0, v: 10, gear: 8, rpm: 1200 };
    let out = stepDrive(st, I({ rollTorque_Nm: 35_000 }), P4, 0.005).out;
    for (let k = 0; k < 120; k++) {
      ({ state: st, out } = stepDrive(st, I({ rollTorque_Nm: 35_000 }), P4, 0.005));
    }
    expect(out.rollRad).toBeGreaterThan(0.015);
    expect(out.wheelLoads.drive.right_kg).toBeGreaterThan(out.wheelLoads.drive.left_kg + 1000);
  });

  it('ABS-flaggan (absActive) tänds vid hård inbromsning som når däckens friktionsgräns', () => {
    const hard = stepDrive({ ...S0, v: 18, gear: 11, rpm: 1300 }, I({ brake: 1 }), { ...P4, mu: 0.25 }, 0.01).out;
    const gentle = stepDrive({ ...S0, v: 18, gear: 11, rpm: 1300 }, I({ brake: 0.1 }), P4, 0.01).out;
    expect(hard.absActive).toBe(true);
    expect(gentle.absActive).toBe(false);
  });

  it('manuell I-Shift-växling (manualGear): låg växel ger högt varvtal och starkare VEB+, övervarvningsskydd kliver upp', () => {
    const v = 16; // ~58 km/h
    const lowG = stepDrive({ ...S0, v, gear: 8, rpm: 1500 }, I({ retarder: true, manualGear: 8 }), P4, 0.01).out;
    const highG = stepDrive({ ...S0, v, gear: 11, rpm: 1000 }, I({ retarder: true, manualGear: 11 }), P4, 0.01).out;
    expect(lowG.gear).toBe(8);
    expect(highG.gear).toBe(11);
    expect(lowG.rpm).toBeGreaterThan(highG.rpm + 400);
    expect(-lowG.ax).toBeGreaterThan(-highG.ax); // starkare VEB+ på lägre växel!

    // Övervarvningsskydd: begär växel 1 i 20 m/s → växellådan kliver upp så motorn håller ≤ 2 450 rpm
    const prot = stepDrive({ ...S0, v: 20, gear: 10, rpm: 1400 }, I({ manualGear: 1 }), P4, 0.01).out;
    expect(prot.gear).toBeGreaterThanOrEqual(8);
    expect(prot.rpm).toBeLessThanOrEqual(2450);
  });

  it('extern släpmassa och dragkrokskraft (externalMass_kg, externalLongForce_N) följer a_x = F_net / (m_bil + m_släp)', () => {
    const r = stepDrive(
      { ...S0, v: 10, gear: 8, rpm: 1300 },
      I({ throttle: 0, brake: 0, externalMass_kg: 12_000, externalLongForce_N: -1200 }),
      P4,
      0.01,
    );
    const resist = DRIVE_TEST.crr * P4.mass_kg * g + 0.5 * DRIVE_TEST.rho * DRIVE_TEST.cd * P4.frontArea * 100;
    const expectedAx = (-resist - 1200) / (P4.mass_kg + 12_000);
    expect(r.out.ax).toBeCloseTo(expectedAx, 5);
  });

  it('S2 orakel: vid fullt innerhjulslyft (isFullLift) skiftas krängningströgheten via Steiners sats till ytterhjulslinjen', () => {
    const ch = P4.chassis!;
    const m = P4.mass_kg;
    const dt = 0.005;
    // Starta just i fullt hjullyft (roll = 0,16 rad, ay starkt åt vänster via skarp sväng i 18 m/s → |mGroundElastic| > mRestorePre)
    const liftedState: DriveState = {
      ...S0,
      v: 18,
      steer: 0.25,
      vy: 0,
      yawRate: 0.42,
      roll: 0.16,
      rollRate: 0.0,
      gear: 10,
      rpm: 1350,
    };
    const r = stepDrive(liftedState, I({ throttle: 0.1, steer: 0.25, rollTorque_Nm: 80_000 }), P4, dt);
    const ay = r.out.ay;
    const roll0 = liftedState.roll!;
    const zRoll = Math.max(0, ch.cogHeight_m - ch.rollArm_m);
    const nFront = r.out.dynFront_kg ?? P4.frontLoad_kg!;
    const nDrive = r.out.dynDrive_kg ?? P4.driveLoad_kg;
    const nTag = r.out.dynRearNonDriven_kg ?? P4.rearNonDrivenLoad_kg ?? 0;
    const nTot = nFront + nDrive + nTag;
    const effHalfTrack = 0.5 * ((nFront * ch.frontTrack_m + nDrive * ch.rearTrack_m + nTag * ch.frontTrack_m) / nTot);
    const mRestorePre = (nFront * ch.frontTrack_m + nDrive * ch.rearTrack_m + nTag * ch.frontTrack_m) * (g / 2);
    const mUnsprung = m * ay * zRoll;
    const mGroundElastic = ch.rollStiffness_NmPerRad * roll0 + mUnsprung;
    // Säkerställ att testfallet verkligen befinner sig i isFullLift
    expect(Math.abs(mGroundElastic)).toBeGreaterThan(mRestorePre);

    const rollSuspRestore =
      Math.sign(mGroundElastic) * Math.max(0, mRestorePre * Math.cos(roll0)) -
      m * g * zRoll * Math.sin(roll0) -
      mUnsprung * Math.cos(roll0);
    const mRoll =
      m * ch.rollArm_m * (ay * Math.cos(roll0) + g * Math.sin(roll0)) +
      80_000 -
      rollSuspRestore;

    const iOuter =
      ch.ixx_kgm2 +
      m * (effHalfTrack * effHalfTrack + ch.cogHeight_m * ch.cogHeight_m - ch.rollArm_m * ch.rollArm_m);
    const measuredRollAcc = (r.state.rollRate! - 0) / dt;
    const expectedSteinerAcc = mRoll / iOuter;
    const oldUnshiftedAcc = mRoll / ch.ixx_kgm2;

    // Med Steiners sats ska uppmätt rollAcc ligga inom ±8 % från mRoll / I_outer och vara minst 35 % lägre än mRoll / ixx
    expect(Math.abs(measuredRollAcc - expectedSteinerAcc) / Math.abs(expectedSteinerAcc)).toBeLessThan(0.08);
    expect(Math.abs(measuredRollAcc)).toBeLessThan(Math.abs(oldUnshiftedAcc) * 0.65);
  });

  it('P3 orakel: drivmomentsvridning i låg växel (växel 1, rakt fram) vrider chassit märkbart vid fullgas jämfört med gassläpp', () => {
    let stGas: DriveState = { ...S0, v: 2, gear: 1, rpm: 1200, roll: 0, rollRate: 0 };
    let stCoast: DriveState = { ...S0, v: 2, gear: 1, rpm: 1200, roll: 0, rollRate: 0 };
    let rollGas = 0;
    let rollCoast = 0;
    for (let k = 0; k < 120; k++) {
      const rGas = stepDrive(stGas, I({ throttle: 1, steer: 0, manualGear: 1 }), P4, 0.005);
      const rCoast = stepDrive(stCoast, I({ throttle: 0, steer: 0, manualGear: 1 }), P4, 0.005);
      stGas = rGas.state;
      stCoast = rCoast.state;
      rollGas = rGas.out.rollRad;
      rollCoast = rCoast.out.rollRad;
    }
    expect(rollGas).toBeGreaterThan(rollCoast + 0.002);
  });
});
