/**
 * Enhetstester för v0.36.0-fysiken mot analytisk handräkning:
 *  1. 2-leds 4-axligt svenskt 24 m vändskivesläp / fullsläp med styrbar dolly (`full32` i src/physics/trailer.ts):
 *     - Exakt 2-leds geometrisk inskärning `fullTrailerOffTracking` (dragkrok → dolly → bakboggi)
 *     - `analyzeTrailerCombination` (0 kg stödlast, tågvikt, större inskärning och starkare RWA än 1-leds kärra)
 *     - Realtidssimulering i stadig kurva (både ψ₁ i dragkrok och ψ₂ i vändkrans), dubbel undanmanöver (RWA),
 *       backning med 2-leds knäckning/70°-stopp samt DUOMATIC EBS vs fördröjd släpbroms.
 *  2. Varvtalsberoende motorvridmomentskurva (`engineTorqueAtRpm` i src/physics/drive.ts):
 *     - Handräkning ur registrerad märkeffekt (345 kW → 2 353,1 Nm i gröna bandet 950–1 400 rpm)
 *     - Laddtrycksuppbyggnad 600–950 rpm, konstant effekt 1 400–1 850 rpm, regulatoravtrappning > 1 850 rpm
 *     - 4-DOF backtagning i +8 % motlut med 32 t släp (56 t tågvikt): låg växel i grönt band klättrar
 *       betydligt bättre än för hög växel i lågt varvtal.
 */
import { describe, expect, it } from 'vitest';
import {
  engineTorqueAtRpm,
  stepDrive,
  type DriveCarParams,
  type DriveState,
} from '../src/physics/drive';
import {
  analyzeTrailerCombination,
  fullTrailerOffTracking,
  initTrailerState,
  stepTrailer,
  TRAILER_MODEL,
  TRAILER_PRESETS,
  trailerOffTracking,
} from '../src/physics/trailer';

const TRUCK_24T: DriveCarParams = {
  mass_kg: 24_000,
  power_kW: 345,
  driveLoad_kg: 10_800,
  driveLoadPerAx: 420,
  frontLoad_kg: 7_400,
  frontLoadPerAx: -650,
  rearNonDrivenLoad_kg: 5_800,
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
    izz_kgm2: 185_000,
    ixx_kgm2: 42_000,
    iyy_kgm2: 195_000,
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

describe('2-leds 24 m vändskivesläp / fullsläp (full32) – analytisk inskärning & RWA', () => {
  it('fullTrailerOffTracking stämmer exakt mot handräkning √(√(R² + d_oh² − L_d²)² − L_w²) och ger större inskärning än 12 t kärra', () => {
    // R = 16 m, d_oh = 3,30 m, L_d = 3,15 m, L_w = 7,45 m
    // R_H² = 256 + 10,89 = 266,89
    // R_D² = 266,89 − 9,9225 = 256,9675 → R_D ≈ 16,03021 m
    // R_T² = 256,9675 − 55,5025 = 201,4650 → R_T ≈ 14,19384 m
    // ΔR = 16 − 14,19384 ≈ 1,80616 m
    const res = fullTrailerOffTracking(16, 3.3, 3.15, 7.45);
    const rdHand = Math.sqrt(16 * 16 + 3.3 * 3.3 - 3.15 * 3.15);
    const rtHand = Math.sqrt(rdHand * rdHand - 7.45 * 7.45);
    expect(res.dollyRadius_m).toBeCloseTo(rdHand, 9);
    expect(res.rearRadius_m).toBeCloseTo(rtHand, 9);
    expect(res.offTracking_m).toBeCloseTo(16 - rtHand, 9);
    expect(res.offTracking_m).toBeCloseTo(1.806, 3);

    // Fullsläpets inskärning i R 16 m är markant större än 12 t centralaxelkärrans (~0,56 m)
    const cartOt = trailerOffTracking(16, 3.3, TRAILER_PRESETS.box12.hitchToAxle_m);
    expect(res.offTracking_m).toBeGreaterThan(cartOt * 2.5);
  });

  it('analyzeTrailerCombination för full32 ger 0 kg stödlast, korrekt 56 t tågvikt och högre RWA & inskärning än box12', () => {
    const fullSpec = TRAILER_PRESETS.full32;
    expect(fullSpec.kind).toBe('full_trailer');
    expect(fullSpec.couplingLoad_kg).toBe(0);

    const anFull = analyzeTrailerCombination(24_000, 5.3, 8.6, fullSpec);
    const anCart = analyzeTrailerCombination(24_000, 5.3, 8.6, TRAILER_PRESETS.box12);

    expect(anFull.combinationMass_kg).toBe(56_000);
    expect(anFull.offTrackingR16_m).toBeGreaterThan(1.7);
    expect(anFull.offTrackingR16_m).toBeGreaterThan(anCart.offTrackingR16_m * 2.5);
    expect(anFull.offTrackingR25_m).toBeLessThan(anFull.offTrackingR16_m);
    expect(anFull.rwa80).toBeGreaterThan(anFull.rwa60);
    expect(anFull.rwa80).toBeGreaterThan(anCart.rwa80);
  });
});

describe('2-leds fullsläp – realtidssimulering (dolly ψ₁, vändkrans ψ₂, RWA, backning & DUOMATIC)', () => {
  const fullSpec = TRAILER_PRESETS.full32;

  it('stadig vänsterkurva i låg fart utvecklar både dragkroksvinkel ψ₁ (dolly) och vändkransvinkel ψ₂ (skåp)', () => {
    const hitchBehindCog = 5.0;
    let tr = initTrailerState(0, 0, 0, hitchBehindCog, fullSpec);
    expect(tr.dollyHeading).toBe(0);
    expect(tr.turntableX).toBeCloseTo(hitchBehindCog + fullSpec.dollyHitchToAxle_m!, 6);

    const R = 16;
    const v = 5;
    const yawRate = v / R;
    let heading = 0;
    let x = 0;
    let z = 0;
    let lastOut = stepTrailer(
      tr,
      { x, z, heading, v, vy: 1.65 * yawRate, yawRate, ax: 0, ay: v * yawRate, yawAcc: 0, hitchBehindCog_m: hitchBehindCog, brakeInput: 0, mu: 0.8, gradePct: 0, escEnabled: false },
      fullSpec,
      0.01,
    ).out;

    for (let k = 0; k < 1000; k++) {
      heading += yawRate * 0.01;
      x += -Math.cos(heading) * v * 0.01;
      z += Math.sin(heading) * v * 0.01;
      const step = stepTrailer(
        tr,
        { x, z, heading, v, vy: 1.65 * yawRate, yawRate, ax: 0, ay: v * yawRate, yawAcc: 0, hitchBehindCog_m: hitchBehindCog, brakeInput: 0, mu: 0.8, gradePct: 0, escEnabled: false },
        fullSpec,
        0.01,
      );
      tr = step.state;
      lastOut = step.out;
    }

    // Både dollyleden (ψ₁) och vändkransleden (ψ₂) ska svänga in i samma riktning (negativ i vänsterkurva)
    expect(lastOut.dollyArticulationDeg).toBeLessThan(-5);
    expect(lastOut.turntableArticulationDeg).toBeLessThan(-10);
    expect(Math.abs(lastOut.turntableArticulationDeg)).toBeGreaterThan(Math.abs(lastOut.dollyArticulationDeg));
    expect(lastOut.jackknife).toBe(false);
    // Vändkransens världsavstånd från dragkroken måste alltid vara exakt L_d = 3,15 m
    const distHd = Math.hypot(lastOut.turntableX - tr.hitchX, lastOut.turntableZ - tr.hitchZ);
    expect(distHd).toBeCloseTo(fullSpec.dollyHitchToAxle_m!, 4);
  });

  it('dubbel undanmanöver i 72 km/h ger kraftig 2-leds bakåtförstärkning (RWA > 1,25) och dynamisk sidolastöverföring', () => {
    const hitchBehindCog = 5.0;
    let tr = initTrailerState(0, 0, 0, hitchBehindCog, fullSpec);
    const v = 20;
    let heading = 0;
    let x = 0;
    let z = 0;
    let maxRwa = 0;
    let maxRollDeg = 0;
    const dt = 0.01;
    let prevYawRate = 0;

    for (let k = 0; k < 450; k++) {
      const t = k * dt;
      // 0,5 Hz sinusformad dubbel undanmanöver (2,0 s period)
      const yawRate = t < 2.2 ? 0.14 * Math.sin(Math.PI * t) : 0;
      const yawAcc = (yawRate - prevYawRate) / dt;
      prevYawRate = yawRate;
      heading += yawRate * dt;
      x += -Math.cos(heading) * v * dt;
      z += Math.sin(heading) * v * dt;
      const step = stepTrailer(
        tr,
        {
          x,
          z,
          heading,
          v,
          vy: 0,
          yawRate,
          ax: 0,
          ay: v * yawRate,
          yawAcc,
          hitchBehindCog_m: hitchBehindCog,
          brakeInput: 0,
          mu: 0.85,
          gradePct: 0,
          escEnabled: false,
        },
        fullSpec,
        dt,
      );
      tr = step.state;
      if (step.out.rwaRatio !== null && step.out.rwaRatio > maxRwa) maxRwa = step.out.rwaRatio;
      if (Math.abs(step.out.rollDeg) > maxRollDeg) maxRollDeg = Math.abs(step.out.rollDeg);
    }

    expect(maxRwa).toBeGreaterThan(1.25);
    expect(maxRollDeg).toBeGreaterThan(1.5);
  });

  it('backning med svagt styrutslag utvecklar 2-leds vikning och stoppar hårt vid mekaniskt 70°-stopp på båda lederna', () => {
    const hitchBehindCog = 5.0;
    let tr = initTrailerState(0, 0, 0, hitchBehindCog, fullSpec);
    // Starta med 5° vinkel på dollyn
    tr.dollyHeading = (5 * Math.PI) / 180;
    const v = -2.2;
    const yawRate = -0.18;
    let heading = 0;
    let x = 0;
    let z = 0;
    let maxDollyAbs = 0;
    let maxTurnAbs = 0;
    let sawJackknife = false;
    const maxDeg = (TRAILER_MODEL.maxArticulation_rad * 180) / Math.PI;

    for (let k = 0; k < 600; k++) {
      heading += yawRate * 0.01;
      x += -Math.cos(heading) * v * 0.01;
      z += Math.sin(heading) * v * 0.01;
      const step = stepTrailer(
        tr,
        {
          x,
          z,
          heading,
          v,
          vy: 0,
          yawRate,
          ax: 0,
          ay: 0,
          yawAcc: 0,
          hitchBehindCog_m: hitchBehindCog,
          brakeInput: 0,
          mu: 0.8,
          gradePct: 0,
          escEnabled: false,
        },
        fullSpec,
        0.01,
      );
      tr = step.state;
      maxDollyAbs = Math.max(maxDollyAbs, Math.abs(step.out.dollyArticulationDeg));
      maxTurnAbs = Math.max(maxTurnAbs, Math.abs(step.out.turntableArticulationDeg));
      if (step.out.jackknife) sawJackknife = true;
    }

    expect(maxDollyAbs).toBeGreaterThan(30);
    expect(maxTurnAbs).toBeGreaterThan(10);
    expect(maxDollyAbs).toBeLessThanOrEqual(maxDeg + 0.01);
    expect(maxTurnAbs).toBeLessThanOrEqual(maxDeg + 0.01);
    expect(sawJackknife).toBe(true);
  });

  it('DUOMATIC-bromsning på 32 t fullsläp värmer bromsarna och fördröjd släpbroms skjuter på hårdare i kroken än EBS', () => {
    const hitchBehindCog = 5.0;
    let trEbs = initTrailerState(0, 0, 0, hitchBehindCog, fullSpec);
    let trDel = initTrailerState(0, 0, 0, hitchBehindCog, fullSpec);
    let peakPushEbs = -Infinity;
    let peakPushDel = -Infinity;
    let v = 18;
    const ax = -4.2;
    let x = 0;

    for (let k = 0; k < 45; k++) {
      const dt = 0.02;
      v = Math.max(0.5, v + ax * dt);
      x -= v * dt;
      const base = {
        x,
        z: 0,
        heading: 0,
        v,
        vy: 0,
        yawRate: 0,
        ax,
        ay: 0,
        yawAcc: 0,
        hitchBehindCog_m: hitchBehindCog,
        brakeInput: 0.9,
        mu: 0.8,
        gradePct: 0,
        escEnabled: true,
        usePneumatics: true,
      };
      const rEbs = stepTrailer(trEbs, { ...base, brakeMode: 'ebs' }, fullSpec, dt);
      const rDel = stepTrailer(trDel, { ...base, brakeMode: 'delayed' }, fullSpec, dt);
      trEbs = rEbs.state;
      trDel = rDel.state;
      // Mät kopplingskraften efter 0,20 s (när EBS har byggt tryck men fördröjd ventil släpar efter)
      if (k >= 10) {
        peakPushEbs = Math.max(peakPushEbs, rEbs.out.couplingCompressive_kN);
        peakPushDel = Math.max(peakPushDel, rDel.out.couplingCompressive_kN);
      }
    }

    expect(trEbs.brakeTemp_C!).toBeGreaterThan(40);
    expect(peakPushDel).toBeGreaterThan(peakPushEbs + 30);
  });
});

describe('Varvtalsberoende motorvridmomentskurva (engineTorqueAtRpm) & 56 t backtagning', () => {
  it('engineTorqueAtRpm härleder exakt T_max = P_rated / ω(1 400 rpm) i gröna bandet och ger laddtrycksfall, konstant effekt och regulatoravtrappning', () => {
    // 345 kW (CMO123): ω(1 400 rpm) = 1400 · 2π / 60 ≈ 146,607657 rad/s
    // T_max = 345 000 / 146,607657 ≈ 2 353,22 Nm
    const omega1400 = (1400 * 2 * Math.PI) / 60;
    const tMaxHand = 345_000 / omega1400;

    const at1000 = engineTorqueAtRpm(345, 1000);
    const at1400 = engineTorqueAtRpm(345, 1400);
    expect(at1000.maxTorque_Nm).toBeCloseTo(tMaxHand, 4);
    expect(at1000.torque_Nm).toBeCloseTo(tMaxHand, 4);
    expect(at1400.torque_Nm).toBeCloseTo(tMaxHand, 4);
    expect(at1000.inGreenBand).toBe(true);
    expect(at1400.inGreenBand).toBe(true);
    expect(at1400.power_kW).toBeCloseTo(345, 3);

    // Under 950 rpm (650 rpm): lägre laddtryck → tydligt under T_max
    const at650 = engineTorqueAtRpm(345, 650);
    expect(at650.torque_Nm).toBeCloseTo(tMaxHand * (0.58 + (0.42 * 50) / 350), 3);
    expect(at650.torque_Nm).toBeLessThan(tMaxHand * 0.7);
    expect(at650.inGreenBand).toBe(false);

    // Effektbandet 1 400–1 850 rpm: konstant märkeffekt 345 kW, fallande vridmoment
    const at1700 = engineTorqueAtRpm(345, 1700);
    expect(at1700.power_kW).toBeCloseTo(345, 3);
    expect(at1700.torque_Nm).toBeLessThan(tMaxHand);
    expect(at1700.inGreenBand).toBe(false);

    // Över 1 850 rpm (2 200 rpm): regulatoravtrappning → effekten faller kraftigt under 345 kW
    const at2200 = engineTorqueAtRpm(345, 2200);
    expect(at2200.power_kW).toBeLessThan(200);
    expect(at2200.torque_Nm).toBeLessThan(at1700.torque_Nm * 0.6);

    // Noll/ogiltig märkeffekt → nollutgång
    expect(engineTorqueAtRpm(0, 1200).torque_Nm).toBe(0);
  });

  it('4-DOF backtagning i +8 % motlut med 32 t släp (56 t ekipage): växel 6 i gröna vridmomentsbandet accelererar bättre än lugging i växel 10', () => {
    const startLow: DriveState = { x: 0, z: 0, heading: 0, v: 6.0, steer: 0, gear: 6, rpm: 1325 };
    const startHigh: DriveState = { x: 0, z: 0, heading: 0, v: 6.0, steer: 0, gear: 10, rpm: 650 };

    let sLow = startLow;
    let sHigh = startHigh;
    let initialLowTorque = 0;
    let initialHighTorque = 0;
    for (let k = 0; k < 80; k++) {
      const rL = stepDrive(
        sLow,
        { throttle: 1, brake: 0, steer: 0, reverse: false, gradePct: 8, manualGear: 6, externalMass_kg: 32_000 },
        TRUCK_24T,
        0.05,
      );
      const rH = stepDrive(
        sHigh,
        { throttle: 1, brake: 0, steer: 0, reverse: false, gradePct: 8, manualGear: 10, externalMass_kg: 32_000 },
        TRUCK_24T,
        0.05,
      );
      sLow = rL.state;
      sHigh = rH.state;
      if (k === 5) {
        initialLowTorque = rL.out.engineTorque_Nm;
        initialHighTorque = rH.out.engineTorque_Nm;
      }
    }

    // Vid samma utgångsfart (6 m/s) ligger växel 6 i gröna vridmomentsbandet (~2 353 Nm) medan växel 10 laggar i laddtrycksfall (~1 506 Nm)
    expect(initialLowTorque).toBeGreaterThan(initialHighTorque + 700);
    // Växel 6 klättrar tydligt snabbare i +8 % motlut med 56 t tågvikt
    expect(sLow.v).toBeGreaterThan(sHigh.v + 1.0);
  });
});
