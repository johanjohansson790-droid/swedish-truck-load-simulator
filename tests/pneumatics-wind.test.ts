/**
 * Handräknade enhetstester för pneumatiskt 2-krets tryckluftsbromssystem (src/physics/pneumatics.ts)
 * och aerodynamisk sidvinds-/stormmodell (src/physics/wind.ts) samt deras koppling i drive.ts & trailer.ts.
 */
import { describe, expect, it } from 'vitest';
import { stepDrive, type DriveCarParams, type DriveState } from '../src/physics/drive';
import { initPneumatics, PNEUMATIC_MODEL, stepPneumatics } from '../src/physics/pneumatics';
import { initTrailerState, stepTrailer, TRAILER_PRESETS } from '../src/physics/trailer';
import { G } from '../src/physics/units';
import { analyzeCrosswind, computeWindForces, gustAtTime, WIND_MODEL, WIND_PRESETS } from '../src/physics/wind';

const testTruckParams = (): DriveCarParams => ({
  mass_kg: 22_000,
  power_kW: 345,
  driveLoad_kg: 11_000,
  frontLoad_kg: 7_500,
  rearNonDrivenLoad_kg: 3_500,
  wheelbase: 5.2,
  mu: 0.8,
  frontArea: 9.8,
  rolloverAy: 0.45 * G,
  wheelLiftAy: 0.38 * G,
  cargoAy: null,
  cargoAx: null,
  engineBrake_kW: 327,
  chassis: {
    a_m: 2.9,
    b_m: 2.3,
    izz_kgm2: 145_000,
    ixx_kgm2: 38_000,
    iyy_kgm2: 155_000,
    rollArm_m: 0.95,
    cogHeight_m: 1.67,
    cogY_m: 0,
    rollStiffness_NmPerRad: 1_680_000,
    frontRollStiffnessShare: 0.23,
    rollDamping_NmsPerRad: 80_000,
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
});

describe('Pneumatiskt tryckluftsbromssystem (pneumatics.ts)', () => {
  it('bromscylinderns svälltid följer exakt 1 − e^(−t / τ_apply) vid full ansättning (handräknat)', () => {
    let st = initPneumatics(10.5);
    // Ett enda steg eller många små steg ger exakt samma exponentiella lösning!
    for (let k = 0; k < 36; k++) {
      st = stepPneumatics(st, 1.0, 1200, false, 0.005).state;
    }
    // t = 36 · 0,005 = 0,18 s = τ_apply → 1 − e^(−1) = 0,63212056
    expect(st.chamberDemand).toBeCloseTo(1 - Math.exp(-1), 5);
    // Luftförbrukning efter Δchamber = (1 − e^−1): 10,5 − 0,63212 · 0,58 = 10,1334 bar (> cutIn 9,4 bar → kompressor fortfarande av)
    expect(st.tankPressure_bar).toBeCloseTo(10.5 - (1 - Math.exp(-1)) * PNEUMATIC_MODEL.airDropPerFullApply_bar, 4);
    expect(st.compressorOn).toBe(false);
  });

  it('upprepad "pumpning" av fotbromsen tömmer tankarna snabbare än tomgångsladdning → lågtrycksvarning (< 6 bar) och fjäderbroms (< 4,5 bar)', () => {
    let st = initPneumatics(10.5);
    let warned = false;
    let springEngaged = false;

    // 18 cykler: 0,45 s full broms + 0,45 s släppt broms på tomgång (650 rpm), med tillkopplat släp (×1,35 luftåtgång)
    for (let cyc = 0; cyc < 18; cyc++) {
      for (let k = 0; k < 45; k++) {
        const r = stepPneumatics(st, 1.0, 650, true, 0.01);
        st = r.state;
        if (r.lowPressureWarn) warned = true;
        if (r.springBrakeActive) springEngaged = true;
      }
      for (let k = 0; k < 45; k++) {
        const r = stepPneumatics(st, 0.0, 650, true, 0.01);
        st = r.state;
        if (r.lowPressureWarn) warned = true;
        if (r.springBrakeActive) springEngaged = true;
      }
    }

    expect(warned).toBe(true);
    expect(springEngaged).toBe(true);
    expect(st.tankPressure_bar).toBeLessThan(4.5);

    // Med släppt pedal (0) ligger den mekaniska fjäderbromsen ändå kvar tills trycket laddats upp över 4,5 bar!
    const holdCheck = stepPneumatics(st, 0, 650, true, 0.01);
    expect(holdCheck.springBrakeActive).toBe(true);
    expect(holdCheck.effectiveBrake).toBeGreaterThan(0.05);

    // Höj motorvarvtalet till 2 100 rpm utan att röra bromsen → kompressorn laddar 0,16 · (2100/1500) = 0,224 bar/s (~48 s från tom tank till 10,8 bar)
    for (let k = 0; k < 520; k++) {
      st = stepPneumatics(st, 0, 2100, true, 0.1).state;
    }
    expect(st.tankPressure_bar).toBeCloseTo(PNEUMATIC_MODEL.cutOut_bar, 3);
    expect(st.compressorOn).toBe(false);
  });

  it('i 4-DOF stepDrive ger pneumatisk svälltid längre stoppsträcka än idealt ögonblicklig broms, och luftbrist stryper gasen', () => {
    const p = testTruckParams();
    const s0: DriveState = { x: 0, z: 0, heading: 0, v: 20, steer: 0, gear: 10, rpm: 1450 };

    let sIdeal = { ...s0 };
    let sPneu = { ...s0 };
    for (let k = 0; k < 1200; k++) {
      if (sIdeal.v > 0.02) {
        sIdeal = stepDrive(sIdeal, { throttle: 0, brake: 1, steer: 0, reverse: false, usePneumatics: false }, p, 0.005).state;
      }
      if (sPneu.v > 0.02) {
        sPneu = stepDrive(sPneu, { throttle: 0, brake: 1, steer: 0, reverse: false, usePneumatics: true }, p, 0.005).state;
      }
    }
    const distIdeal = Math.abs(sIdeal.x);
    const distPneu = Math.abs(sPneu.x);
    // Vid 20 m/s ger τ ≈ 0,18 s ~2,5–3,5 m längre bromssträcka!
    expect(distPneu - distIdeal).toBeGreaterThan(1.8);
    expect(distPneu - distIdeal).toBeLessThan(5.0);

    // Start med tömd tank (3,0 bar): fjäderbroms aktiv och full gas ger ingen acceleration framåt
    const sLowAir: DriveState = { x: 0, z: 0, heading: 0, v: 0, steer: 0, airPressure_bar: 3.0 };
    const rLow = stepDrive(sLowAir, { throttle: 1, brake: 0, steer: 0, reverse: false, usePneumatics: true }, p, 0.05);
    expect(rLow.out.springBrakeActive).toBe(true);
    expect(rLow.out.lowAirWarn).toBe(true);
    expect(rLow.state.v).toBe(0);
  });
});

describe('Aerodynamisk sidvind & stormbyar (wind.ts)', () => {
  it('handräknad ren 90° sidvind (20 m/s mot stillastående 35 m² skåp): kraft, krängmoment och girmoment stämmer exakt', () => {
    // F_y = ½ · 1,22 · 35 · 20² · 1,22 = 10 418,8 N (åt vänster +y)
    const w = computeWindForces(
      20,
      Math.PI / 2,
      0,
      0,
      { sideArea_m2: 35, cpX_m: 5.0, cpZ_m: 2.2 },
      3.5,
      0.7,
    );
    const expectedFy = 0.5 * WIND_MODEL.rho * 35 * 400 * WIND_MODEL.cs90;
    expect(w.latForce_N).toBeCloseTo(expectedFy, 5);
    expect(w.longForce_N).toBeCloseTo(0, 6);
    // Krängmoment kring krängaxeln (arm 2,2 − 0,7 = 1,5 m): −10 418,8 · 1,5 = −15 628,2 Nm (negativt = lutar åt vänster!)
    expect(w.rollTorque_Nm).toBeCloseTo(-expectedFy * 1.5, 4);
    // Tryckcentrum bakom TP (5,0 > 3,5): vinden trycker bakändan mer åt vänster → vrider nosen åt höger (−15 628,2 Nm, mot vinden)
    expect(w.yawTorque_Nm).toBeCloseTo(-expectedFy * 1.5, 4);
  });

  it('vektoriell relativvind i 80 km/h + 15 m/s tvärvind ökar dynamiska trycket V_rel² och analyzeCrosswind redovisar kN', () => {
    const v80 = 80 / 3.6;
    const w80 = computeWindForces(15, Math.PI / 2, 0, v80, { sideArea_m2: 34, cpX_m: 4.5, cpZ_m: 2.2 }, 3.2, 0.72);
    const vRelSq = v80 * v80 + 15 * 15;
    const sinBeta = 15 / Math.sqrt(vRelSq);
    const cs = WIND_MODEL.cs90 * sinBeta * (0.75 + 0.25 * sinBeta);
    expect(w80.latForce_N).toBeCloseTo(0.5 * WIND_MODEL.rho * 34 * vRelSq * cs, 4);

    // Vindbymodellen varierar mjukt runt medelvinden och blir aldrig negativ
    const gPeak = Math.max(...Array.from({ length: 40 }, (_, i) => gustAtTime(21, 7, i * 0.2)));
    const gMin = Math.min(...Array.from({ length: 40 }, (_, i) => gustAtTime(21, 7, i * 0.2)));
    expect(gPeak).toBeGreaterThan(25);
    expect(gMin).toBeGreaterThan(13);

    const cw = analyzeCrosswind(9.9, 4.3, 4.1, 3.1, 0.72, 23_000, 1.94);
    expect(cw.force22_kN).toBeGreaterThan(cw.force15_kN);
    expect(cw.rollPenalty22_g).toBeGreaterThan(0.04);
  });

  it('stormbyar (21 m/s) på 4-DOF skåpbil + 18 t släpkärra lutar ekipaget i lä (roll < 0) och driver det i sidled utan styringrepp', () => {
    const p = testTruckParams();
    let st: DriveState = { x: 0, z: 0, heading: 0, v: 20, steer: 0, gear: 11, rpm: 1400 };
    const spec = TRAILER_PRESETS.box18;
    let trSt = initTrailerState(st.x, st.z, st.heading, 6.0);
    let trOut = stepTrailer(
      trSt,
      { x: 0, z: 0, heading: 0, v: 20, vy: 0, yawRate: 0, ax: 0, ay: 0, yawAcc: 0, hitchBehindCog_m: 6.0, brakeInput: 0, mu: 0.8, gradePct: 0, escEnabled: false },
      spec,
      0.005,
    ).out;

    for (let k = 0; k < 400; k++) {
      const dt = 0.005;
      const wSpd = gustAtTime(WIND_PRESETS.storm.meanSpeed_ms, WIND_PRESETS.storm.gustAmp_ms, k * dt);
      const wTruck = computeWindForces(wSpd, Math.PI / 2, st.heading, st.v, { sideArea_m2: 36, cpX_m: 4.2, cpZ_m: 2.3 }, 2.9, 0.72);
      const r = stepDrive(
        st,
        {
          throttle: 0.35,
          brake: 0,
          steer: 0,
          reverse: false,
          externalMass_kg: spec.mass_kg,
          externalLongForce_N: trOut.hitchLongForce_N + wTruck.longForce_N,
          externalLatForce_N: trOut.hitchLatForce_N + wTruck.latForce_N,
          externalYawTorque_Nm: trOut.hitchYawTorque_Nm + wTruck.yawTorque_Nm,
          rollTorque_Nm: wTruck.rollTorque_Nm,
        },
        p,
        dt,
      );
      st = r.state;
      const wTr = computeWindForces(wSpd, Math.PI / 2, trSt.heading, st.v, { sideArea_m2: 29, cpX_m: 5.8, cpZ_m: 2.25 }, spec.hitchToCog_m, spec.rollAxisHeight_m);
      const ts = stepTrailer(
        trSt,
        {
          x: st.x,
          z: st.z,
          heading: st.heading,
          v: st.v,
          vy: st.vy ?? 0,
          yawRate: st.yawRate ?? 0,
          ax: r.out.ax,
          ay: r.out.ay,
          yawAcc: r.out.yawAcc,
          hitchBehindCog_m: 6.0,
          brakeInput: 0,
          mu: 0.8,
          gradePct: 0,
          escEnabled: false,
          windLatForce_N: wTr.latForce_N,
          windLongForce_N: wTr.longForce_N,
          windRollTorque_Nm: wTr.rollTorque_Nm,
        },
        spec,
        dt,
      );
      trSt = ts.state;
      trOut = ts.out;
    }

    // Vind från höger (+Z = vänster) lutar både dragbil och släp åt vänster (roll < 0), och eftersom tryckcentrum + släp
    // ligger bakom dragbilens TP vrids nosen upp mot vinden (weathercocking: heading < 0)!
    expect(st.roll!).toBeLessThan(-0.015);
    expect(trSt.roll).toBeLessThan(-0.015);
    expect(st.heading).toBeLessThan(-0.01);

    // Omvänt: ensam baktung bil (cogX = 4,1 m bakom tryckcentrum cpX = 3,2 m) trycks med vinden både i kurs (heading > 0) och sidoläge (z > 0,3 m)
    let stRearCog: DriveState = { x: 0, z: 0, heading: 0, v: 20, steer: 0, gear: 11, rpm: 1400 };
    for (let k = 0; k < 300; k++) {
      const dt = 0.005;
      const wTruck = computeWindForces(22, Math.PI / 2, stRearCog.heading, stRearCog.v, { sideArea_m2: 36, cpX_m: 3.2, cpZ_m: 2.3 }, 4.1, 0.72);
      stRearCog = stepDrive(
        stRearCog,
        {
          throttle: 0.25,
          brake: 0,
          steer: 0,
          reverse: false,
          externalLatForce_N: wTruck.latForce_N,
          externalYawTorque_Nm: wTruck.yawTorque_Nm,
          rollTorque_Nm: wTruck.rollTorque_Nm,
        },
        p,
        dt,
      ).state;
    }
    expect(stRearCog.heading).toBeGreaterThan(0.01);
    expect(stRearCog.z).toBeGreaterThan(0.3);
  });
});
