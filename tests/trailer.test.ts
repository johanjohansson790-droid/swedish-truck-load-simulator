/**
 * Realtidsfysik för centralaxel-skåpkärra (src/physics/trailer.ts) mot handräkning:
 * inskärning (off-tracking), krängningspendel, backningsvikning (knäckning),
 * bakåtförstärkning (Rearward Amplification, RWA) i dubbel undanmanöver samt tvåvägs dragkrokskrafter.
 */
import { describe, expect, it } from 'vitest';
import { stepDrive, type DriveCarParams, type DriveState } from '../src/physics/drive';
import {
  analyzeTrailerCombination,
  initTrailerState,
  stepTrailer,
  TRAILER_MODEL,
  TRAILER_PRESETS,
  trailerOffTracking,
} from '../src/physics/trailer';
import { G } from '../src/physics/units';

const P4: DriveCarParams = {
  mass_kg: 24_000,
  power_kW: 345,
  driveLoad_kg: 10_500,
  driveLoadPerAx: 420,
  frontLoad_kg: 7_500,
  frontLoadPerAx: -650,
  rearNonDrivenLoad_kg: 6_000,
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

describe('Centralaxelsläp – analytisk inskärning, krängningsfrekvens och RWA', () => {
  it('geometrisk inskärning (off-tracking) stämmer exakt mot R − √(R² + d_oh² − L_t²)', () => {
    // R = 16 m, d_oh = 8,676 − 5,30 = 3,376 m, L_t = 5,40 m
    // R_T = √(256 + 11,397376 − 29,16) = √(238,237376) ≈ 15,43494 m → ΔR ≈ 0,56506 m
    const ot = trailerOffTracking(16, 3.376, 5.4);
    expect(ot).toBeCloseTo(16 - Math.sqrt(16 * 16 + 3.376 * 3.376 - 5.4 * 5.4), 9);
    expect(ot).toBeCloseTo(0.565, 3);
    // Större kurvradie (R = 25 m) ger mindre inskärning
    expect(trailerOffTracking(25, 3.376, 5.4)).toBeLessThan(ot);
  });

  it('analyzeTrailerCombination beräknar tågvikt, krängningsfrekvens mot handräkning och högre RWA i 80 än 60 km/h', () => {
    const spec = TRAILER_PRESETS.box18;
    const an = analyzeTrailerCombination(24_000, 5.3, 8.676, spec);
    expect(an.combinationMass_kg).toBe(42_000);

    // Handräkning krängningsfrekvens: h_s = 1,95 − 0,72 = 1,23 m
    // k_eff = 1 220 000 − 18 000·g·1,23 ≈ 1 002 881 Nm/rad → f_φ = √(1 002 881 / 46 000) / (2π) ≈ 0,743 Hz
    const kEff = spec.rollStiffness_NmPerRad - spec.mass_kg * G * (spec.cogHeight_m - spec.rollAxisHeight_m);
    const fHand = Math.sqrt(kEff / spec.ixx_kgm2) / (2 * Math.PI);
    expect(an.rollFreq_Hz).toBeCloseTo(fHand, 5);
    expect(an.rwa60).toBeGreaterThan(1.0);
    expect(an.rwa80).toBeGreaterThan(an.rwa60);
  });
});

describe('Centralaxelsläp – realtidssimulering (ledvinkel, knäckning, RWA & kraftåterkoppling)', () => {
  it('stadig vänsterkurva i låg fart: släpet genar inåt (ψ < 0) och ställer in sig kring geometrisk ledvinkel', () => {
    const spec = TRAILER_PRESETS.box12;
    const hitchBehindCog = 5.0; // dragkroken 5 m bakom dragbilens tyngdpunkt
    let tr = initTrailerState(0, 0, 0, hitchBehindCog);
    const R = 20;
    const v = 4; // m/s
    const yawRate = v / R; // +0,2 rad/s vänstersväng
    let heading = 0;
    let x = 0;
    let z = 0;
    let lastOut = stepTrailer(
      tr,
      { x, z, heading, v, vy: 1.65 * yawRate, yawRate, ax: 0, ay: v * yawRate, yawAcc: 0, hitchBehindCog_m: hitchBehindCog, brakeInput: 0, mu: 0.8, gradePct: 0, escEnabled: false },
      spec,
      0.01,
    ).out;
    for (let k = 0; k < 800; k++) {
      heading += yawRate * 0.01;
      x += -Math.cos(heading) * v * 0.01;
      z += Math.sin(heading) * v * 0.01;
      const step = stepTrailer(
        tr,
        { x, z, heading, v, vy: 1.65 * yawRate, yawRate, ax: 0, ay: v * yawRate, yawAcc: 0, hitchBehindCog_m: hitchBehindCog, brakeInput: 0, mu: 0.8, gradePct: 0, escEnabled: false },
        spec,
        0.01,
      );
      tr = step.state;
      lastOut = step.out;
    }
    // I stadig vänsterkurva pekar släpet snett bakåt-höger (ψ < 0) med |ψ| ~ 15–30°
    expect(lastOut.articulationDeg).toBeLessThan(-10);
    expect(lastOut.articulationDeg).toBeGreaterThan(-35);
    expect(lastOut.jackknife).toBe(false);
    expect(lastOut.tipped).toBe(false);
  });

  it('backningsinstabilitet: litet begynnelsefel i ledvinkel vid rak backning växer till knäckvarning och 70° knäckstopp', () => {
    const spec = TRAILER_PRESETS.box12;
    let tr = initTrailerState(0, 0, 0, 5.0);
    tr = { ...tr, heading: -0.1 }; // −5,7° begynnelsevinkel
    let sawWarn = false;
    let sawJackknife = false;
    let x = 0;
    for (let k = 0; k < 1000; k++) {
      x += 2.0 * 0.01; // backar 2 m/s mot +X (τ = L_t / |v| = 2,7 s → når 70° på ~7,5 s)
      const res = stepTrailer(
        tr,
        { x, z: 0, heading: 0, v: -2.0, vy: 0, yawRate: 0, ax: 0, ay: 0, yawAcc: 0, hitchBehindCog_m: 5.0, brakeInput: 0, mu: 0.8, gradePct: 0, escEnabled: false },
        spec,
        0.01,
      );
      tr = res.state;
      if (res.out.jackknifeWarn) sawWarn = true;
      if (res.out.jackknife) {
        sawJackknife = true;
        expect(Math.abs(res.out.articulationRad)).toBeCloseTo(TRAILER_MODEL.maxArticulation_rad, 5);
        break;
      }
    }
    expect(sawWarn).toBe(true);
    expect(sawJackknife).toBe(true);
  });

  it('tvåvägskopplat älgtest (stepDrive ↔ stepTrailer): 18 t skåpkärra uppvisar äkta bakåtförstärkning (RWA > 1,15) och tynger bilens acceleration', () => {
    const spec = TRAILER_PRESETS.box18;
    const hitchBehindCog = 8.676 - P4.chassis!.a_m;

    // 1. Jämför acceleration från 5 m/s solo vs. med 18 t släp på kroken
    const stSolo = stepDrive({ x: 3.65, z: 0, heading: 0, v: 5, steer: 0, gear: 5, rpm: 1300 }, { throttle: 1, brake: 0, steer: 0, reverse: false }, P4, 0.01);
    const tr0 = initTrailerState(3.65, 0, 0, hitchBehindCog);
    const tOut0 = stepTrailer(
      tr0,
      { x: 3.65, z: 0, heading: 0, v: 5, vy: 0, yawRate: 0, ax: 0, ay: 0, yawAcc: 0, hitchBehindCog_m: hitchBehindCog, brakeInput: 0, mu: 0.8, gradePct: 0, escEnabled: false },
      spec,
      0.01,
    ).out;
    const stCombo = stepDrive(
      { x: 3.65, z: 0, heading: 0, v: 5, steer: 0, gear: 5, rpm: 1300 },
      {
        throttle: 1,
        brake: 0,
        steer: 0,
        reverse: false,
        externalMass_kg: spec.mass_kg,
        externalLongForce_N: tOut0.hitchLongForce_N,
        externalHoldForce_N: tOut0.hitchHoldForce_N,
      },
      P4,
      0.01,
    );
    // 42 t tåg accelererar markant långsammare än 24 t ensam lastbil
    expect(stCombo.out.ax).toBeLessThan(stSolo.out.ax * 0.65);

    // 2. Dubbel undanmanöver i 17 m/s (61 km/h, sinusstyrning 0,5 Hz): släpets topp-sidoacc överstiger dragbilens (RWA > 1,15)
    let st: DriveState = { x: 3.65, z: 0, heading: 0, v: 17, steer: 0, gear: 10, rpm: 1400 };
    let tr = initTrailerState(st.x, st.z, st.heading, hitchBehindCog);
    let trOut = tOut0;
    let maxTruckAy = 0;
    let maxTrailerAy = 0;
    const dt = 0.005;
    for (let k = 0; k < 600; k++) {
      const t = k * dt;
      // 1 hel sinusperiod (2,0 s = 0,5 Hz) dubbel undanmanöver följt av upprätning (3,8° hjulutslag med 22,5"-lastbilsdäck)
      const steer = t <= 2.0 ? 0.095 * Math.sin(Math.PI * t) : 0;
      const dr = stepDrive(
        st,
        {
          throttle: 0.15,
          brake: 0,
          steer,
          reverse: false,
          externalMass_kg: spec.mass_kg,
          externalLongForce_N: trOut.hitchLongForce_N,
          externalHoldForce_N: trOut.hitchHoldForce_N,
          externalLatForce_N: trOut.hitchLatForce_N,
          externalYawTorque_Nm: trOut.hitchYawTorque_Nm,
        },
        P4,
        dt,
      );
      st = { ...dr.state, v: 17 };
      const ts = stepTrailer(
        tr,
        {
          x: st.x,
          z: st.z,
          heading: st.heading,
          v: st.v,
          vy: st.vy ?? 0,
          yawRate: st.yawRate ?? 0,
          ax: dr.out.ax,
          ay: dr.out.ay,
          yawAcc: dr.out.yawAcc,
          hitchBehindCog_m: hitchBehindCog,
          brakeInput: 0,
          mu: 0.8,
          gradePct: 0,
          escEnabled: false,
        },
        spec,
        dt,
      );
      tr = ts.state;
      trOut = ts.out;
      maxTruckAy = Math.max(maxTruckAy, Math.abs(dr.out.ay));
      maxTrailerAy = Math.max(maxTrailerAy, Math.abs(trOut.ay));
    }
    expect(maxTruckAy).toBeGreaterThan(1.5);
    expect(maxTrailerAy / maxTruckAy).toBeGreaterThan(1.15);
  });
});
