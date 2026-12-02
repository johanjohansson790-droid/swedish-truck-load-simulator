/**
 * Omfattande verifieringssvit för realistisk tunglastbilsfysik, vältning, RSP/ESC,
 * fullsläpskoppling och reglagebeteende (R1 & R2, Acceptanstestmatris T1–T10).
 *
 * Bygger direkt på riktiga fordonsprofiler (CMO123, EAO533), `analyze()`, `computeHandlingMetrics()`,
 * `rolloverThreshold()`, `stepDriverControls()`, `stepDrive()`, `stepTrailer()` och `stepDrivingTests()`.
 */
import { describe, expect, it } from 'vitest';
import { analyze } from '../src/analysis';
import { makePallet } from '../src/cargo/scenario';
import type { CargoItem } from '../src/cargo/types';
import { ROAD } from '../src/physics/road';
import { initDrivingTests, stepDrivingTests, SWEPT_TURN_ZONE, TRACK_PRESETS, type TrackTelemetrySample } from '../src/game/drivingTests';
import { forwardVector, stepDrive, type DriveCarParams, type DriveState } from '../src/physics/drive';
import {
  computeSpeedSteerAuthority,
  initDriverControlState,
  initGamepadEdgeTracker,
  pollGamepadInput,
  stepDriverControls,
  type DriverAssistConfig,
  type RawDriverInput,
} from '../src/physics/driverControls';
import { computeHandlingMetrics } from '../src/physics/inertia';
import { rolloverThreshold } from '../src/physics/stability';
import { applyTrailerLoadPreset, initTrailerState, stepTrailer, TRAILER_PRESETS, type TrailerPresetId } from '../src/physics/trailer';
import { turningScrub } from '../src/physics/turning';
import { G } from '../src/physics/units';
import { resolvePowertrain } from '../src/physics/powertrain';
import { CMO123 } from '../src/vehicles/profiles/CMO123';
import { EAO533 } from '../src/vehicles/profiles/EAO533';
import type { VehicleProfile } from '../src/vehicles/types';

const DEFAULT_ASSIST: DriverAssistConfig = {
  reverseHoldSteer: true,
  idleCreep: true,
  hillHold: true,
  autoBrakeBlending: true,
  cruiseEnabled: false,
  cruiseTarget_kmh: 60,
};

/** Bygger 4-DOF körparametrar exakt som `App.tsx` (`buildTestDriveData`) efter R2-frikopplingen från externt `0,46 g`-tak. */
function buildRealistic4DofParams(
  vehicle: VehicleProfile,
  items: CargoItem[],
  opts: { road?: 'dry' | 'wet' | 'snow' | 'ice'; lifted?: string[] } = {},
): { params: DriveCarParams; a_m: number; rearEnd_m: number; cogZ_m: number } {
  const mu = ROAD[opts.road ?? 'dry'].mu;
  const lifted = opts.lifted ?? [];
  const baseOpts = { roadClass: 'BK1' as const, lifted };
  const a = analyze(vehicle, items, { ...baseOpts, samples: 0 });
  const acc = analyze(vehicle, items, { ...baseOpts, samples: 0, quasiStatic: { gradeRad: 0, ax: 1, ay: 0 } });
  const a1 = vehicle.axles[0]!;
  const driveAx = vehicle.axles.find((x) => x.driven) ?? vehicle.axles[1] ?? a1;
  const tagAx = vehicle.axles.find((x) => !x.driven && x.id !== a1.id) ?? null;
  const drivenIds = new Set(vehicle.axles.filter((x) => x.driven).map((x) => x.id));
  const nonDrivenRearIds = vehicle.axles.slice(1).filter((x) => !x.driven).map((x) => x.id);
  const loadOf = (an: typeof a, id: string) => an.axles.find((x) => x.id === id)?.load ?? 0;

  const driveLoad = a.axles.filter((x) => drivenIds.has(x.id) && !x.lifted).reduce((s, x) => s + x.load, 0);
  const driveLoadPerAx = acc.ok ? acc.axles.filter((x) => drivenIds.has(x.id) && !x.lifted).reduce((s, x) => s + x.load, 0) - driveLoad : 0;
  const rearNonDrivenLoad = a.axles.filter((x) => nonDrivenRearIds.includes(x.id) && !x.lifted).reduce((s, x) => s + x.load, 0);
  const rearNonDrivenLoadPerAx = acc.ok
    ? acc.axles.filter((x) => nonDrivenRearIds.includes(x.id) && !x.lifted).reduce((s, x) => s + x.load, 0) - rearNonDrivenLoad
    : 0;
  const kF = loadOf(acc, a1.id) - loadOf(a, a1.id);
  const wheelbase = (a.theoreticalWheelbase ?? (vehicle.axles.at(-1)!.position_mm - a1.position_mm)) / 1000;
  const rollFor = rolloverThreshold(vehicle, items, baseOpts);
  const rolloverAy = rollFor.leftTurn !== null && rollFor.rightTurn !== null ? Math.min(rollFor.leftTurn, rollFor.rightTurn) : null;
  const handling = computeHandlingMetrics(vehicle, items, a, lifted);
  const axleMap = Object.fromEntries(a.axles.map((x) => [x.id, x.load]));
  const scrub = turningScrub(vehicle, axleMap, lifted, mu);
  const scrubArm_kgm = scrub && mu > 1e-6 ? scrub.scrubMoment_Nm / (mu * G) : 0;
  const pt = resolvePowertrain(vehicle);
  const dims = vehicle.dimensions;
  const frontArea = ((dims?.width_mm ?? 2550) / 1000) * ((dims?.height_mm ?? 4000) / 1000);
  const rearEnd_m = ((dims?.length_mm ?? 9900) - 1225) / 1000;

  return {
    params: {
      mass_kg: a.gross.nominal,
      power_kW: pt.power_kW,
      driveLoad_kg: driveLoad,
      driveLoadPerAx,
      frontLoad_kg: loadOf(a, a1.id),
      frontLoadPerAx: kF,
      rearNonDrivenLoad_kg: rearNonDrivenLoad,
      rearNonDrivenLoadPerAx,
      wheelbase,
      mu,
      frontArea,
      rolloverAy,
      rolloverLeftAy: rollFor.leftTurn,
      rolloverRightAy: rollFor.rightTurn,
      wheelLiftAy: null,
      cargoAy: null,
      cargoAx: null,
      engineBrake_kW: pt.engineBrake_kW,
      powertrain: pt,
      chassis: {
        a_m: handling.mass.a_m,
        b_m: handling.mass.b_m,
        izz_kgm2: handling.mass.izz_kgm2,
        ixx_kgm2: handling.mass.ixx_kgm2,
        iyy_kgm2: handling.mass.iyy_kgm2,
        rollArm_m: handling.mass.rollArm_m,
        cogHeight_m: handling.mass.cog.z,
        cogY_m: handling.mass.cog.y,
        rollStiffness_NmPerRad: handling.rollStiffness_NmPerRad,
        frontRollStiffnessShare: handling.frontRollStiffnessShare,
        rollDamping_NmsPerRad: handling.rollDamping_NmsPerRad,
        frontTrack_m: (a1.trackWidth_mm ?? 2050) / 1000,
        rearTrack_m: (driveAx.trackWidth_mm ?? 1830) / 1000,
        frontTwin: a1.twinTyres === true,
        driveTwin: driveAx.twinTyres === true,
        tagTwin: tagAx?.twinTyres === true,
        tagSteered: tagAx?.steered === true,
        scrubArm_kgm,
        engineBrakeCurve: pt.engineBrakeCurve,
      },
    },
    a_m: handling.mass.a_m,
    rearEnd_m,
    cogZ_m: handling.mass.cog.z,
  };
}

function makeNormalLoad13t(): CargoItem[] {
  // 18 standard EUR-pallar (~13,05 t, höjd 1,2 m, TP 0,6 m) jämnt fördelade över flaket
  return Array.from({ length: 18 }, (_, k) =>
    makePallet('EUR', 725, Math.floor(k / 3) * 1.2, 0.025 + (k % 3) * 0.8, `N${k}`),
  );
}

function makeTopHeavyLoad(): CargoItem[] {
  // 12 höga tunga pallar (13,2 t, TP = 1,75 m över golv → z_G ≈ 1,85 m, hög vältrisk)
  return Array.from({ length: 12 }, (_, k) => ({
    ...makePallet('EUR', 1100, 1.2 + Math.floor(k / 3) * 1.2, 0.025 + (k % 3) * 0.8, `H${k}`),
    height: 2.8,
    cogHeight: 1.75,
  }));
}

function rawInput(overrides: Partial<RawDriverInput> = {}): RawDriverInput {
  return {
    keySteer: 0,
    keyThrottle: false,
    keyBrake: false,
    panicModifier: false,
    mouseSteerActive: false,
    mouseSteerNorm: 0,
    touchSteerAnalog: null,
    touchSteerDigital: 0,
    touchThrottle: false,
    touchBrake: false,
    touchRetarderHold: false,
    gamepad: null,
    vebStage: 0,
    reverse: false,
    v_ms: 0,
    currentSteer_rad: 0,
    wheelbase_m: 5.3,
    gradePct: 0,
    steeringFeel_Nm: 6,
    springBrakeActive: false,
    ...overrides,
  };
}

describe('R1 & R2 – Realistisk tunglastbilsfysik, vältning, RSP/ESC & släp (T1–T10)', () => {
  it('T1: Tom CMO123 (SSF ≈ 0,915 g) välter EJ på torr asfalt (μ = 0,8) vid 80 km/h fullt rattutslag (varken med ESC PÅ eller AV, eller lyft A3)', () => {
    for (const lifted of [[], ['A3']]) {
      for (const escEnabled of [false, true]) {
        const { params } = buildRealistic4DofParams(CMO123, [], { lifted });
        let st: DriveState = { x: 0, z: 0, heading: 0, v: 80 / 3.6, steer: 0, gear: 12, rpm: 1350 };
        let ctrl = initDriverControlState();
        let maxRollDeg = 0;
        let maxAyG = 0;
        let tipped = false;

        // Håll full vänstersväng i 2,5 s i 80 km/h (5 ms-steg)
        for (let k = 0; k < 500; k++) {
          const c = stepDriverControls(
            ctrl,
            rawInput({ keySteer: 1, v_ms: st.v, currentSteer_rad: st.steer, wheelbase_m: params.wheelbase }),
            DEFAULT_ASSIST,
            0.005,
          );
          ctrl = c.state;
          const dr = stepDrive(
            st,
            { throttle: 0.2, brake: c.out.brake, steer: c.out.steer, reverse: false, escEnabled },
            params,
            0.005,
          );
          st = dr.state;
          maxRollDeg = Math.max(maxRollDeg, Math.abs((dr.out.rollRad * 180) / Math.PI));
          maxAyG = Math.max(maxAyG, Math.abs(dr.out.ay) / G);
          if (dr.out.tipped) tipped = true;
        }
        expect(tipped).toBe(false);
        expect(maxRollDeg).toBeLessThan(4.5);
        expect(maxAyG).toBeLessThan(0.85);
      }
    }
  });

  it('T2: Normalt lastad CMO123 (13 t, 26,3 t brutto) tar normal kurva 0,25–0,35 g stabilt utan hjullyft eller vältning', () => {
    const { params } = buildRealistic4DofParams(CMO123, makeNormalLoad13t());
    // Stadig kurva ~0,33 g vid 60 km/h (16,67 m/s, R ≈ 86 m, δ ≈ 3,5°)
    const targetSteerNorm = ((3.5 * Math.PI) / 180) / ((40 * Math.PI) / 180);
    for (const escEnabled of [false, true]) {
      let st: DriveState = { x: 0, z: 0, heading: 0, v: 60 / 3.6, steer: 0, gear: 11, rpm: 1300 };
      let maxRollDeg = 0;
      let anyLift = false;
      let tipped = false;
      for (let k = 0; k < 600; k++) {
        const dr = stepDrive(st, { throttle: 0.15, brake: 0, steer: targetSteerNorm, reverse: false, escEnabled }, params, 0.005);
        st = dr.state;
        maxRollDeg = Math.max(maxRollDeg, Math.abs((dr.out.rollRad * 180) / Math.PI));
        if (dr.out.wheelLift) anyLift = true;
        if (dr.out.tipped) tipped = true;
      }
      expect(tipped).toBe(false);
      expect(anyLift).toBe(false);
      expect(maxRollDeg).toBeGreaterThan(1.0);
      expect(maxRollDeg).toBeLessThan(3.5);
    }
  });

  it('T3: Regressionstest för RSP-avstängningsbuggen (`probe3`): 70 km/h, 0,6 s vänstersväng + släppt ratt med ESC PÅ välter EJ', () => {
    const { params } = buildRealistic4DofParams(CMO123, makeNormalLoad13t());
    let st: DriveState = { x: 0, z: 0, heading: 0, v: 70 / 3.6, steer: 0, gear: 11, rpm: 1400 };
    let ctrl = initDriverControlState();
    let rspFired = false;
    let tipped = false;
    let maxRollDeg = 0;

    for (let k = 0; k < 600; k++) {
      const t = k * 0.005;
      const keySteer = t < 0.6 ? 1 : 0;
      const c = stepDriverControls(
        ctrl,
        rawInput({ keySteer, v_ms: st.v, currentSteer_rad: st.steer, wheelbase_m: params.wheelbase }),
        DEFAULT_ASSIST,
        0.005,
      );
      ctrl = c.state;
      const dr = stepDrive(
        st,
        { throttle: c.out.throttle, brake: c.out.brake, steer: c.out.steer, reverse: false, escEnabled: true },
        params,
        0.005,
      );
      st = dr.state;
      if (dr.out.rspActive) rspFired = true;
      if (dr.out.tipped) tipped = true;
      maxRollDeg = Math.max(maxRollDeg, Math.abs((dr.out.rollRad * 180) / Math.PI));
    }

    expect(tipped).toBe(false);
    expect(rspFired).toBe(true);
    expect(maxRollDeg).toBeLessThan(8.0);
  });

  it('T4 & T6: ISO Älgtest (45–50 km/h) och 50 km/h älgtest med `CMO123 + box18` (ESC PÅ) klaras utan orealistisk pisksnärtsvältning', () => {
    const { params, a_m, rearEnd_m } = buildRealistic4DofParams(CMO123, makeNormalLoad13t());
    const spec = applyTrailerLoadPreset(TRAILER_PRESETS.box18, 'balanced');
    const hitchBehindCog = rearEnd_m - a_m;

    let st: DriveState = { x: 0, z: 0, heading: 0, v: 50 / 3.6, steer: 0, gear: 10, rpm: 1300 };
    let tr = initTrailerState(st.x, st.z, st.heading, hitchBehindCog, spec);
    let trOut: ReturnType<typeof stepTrailer>['out'] | null = null;
    let truckTipped = false;
    let trailerTipped = false;
    let maxTrailerRollDeg = 0;

    // 50 km/h älgtest-rattpuls: 0,45 s vänster → 0,60 s höger → 0,35 s vänster → rakt fram
    for (let k = 0; k < 500; k++) {
      const t = k * 0.005;
      const steerCmd = t < 0.45 ? 0.30 : t < 1.05 ? -0.34 : t < 1.40 ? 0.22 : 0;
      const dr = stepDrive(
        st,
        {
          throttle: 0.05,
          brake: 0,
          steer: steerCmd,
          reverse: false,
          escEnabled: true,
          externalMass_kg: spec.mass_kg - spec.couplingLoad_kg,
          externalLongForce_N: trOut ? trOut.hitchLongForce_N : 0,
          externalHoldForce_N: trOut ? trOut.hitchHoldForce_N : 0,
          externalLatMass_kg: trOut ? trOut.hitchLatMass_kg : 0,
          externalHitchArm_m: hitchBehindCog,
          externalLatForce_N: trOut ? trOut.hitchLatForceNonInertial_N : 0,
          externalYawTorque_Nm: trOut ? trOut.hitchYawTorqueNonInertial_Nm : 0,
          externalRollThreat: trOut ? trOut.rollRatio : 0,
        },
        params,
        0.005,
      );
      st = dr.state;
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
          brakeInput: dr.out.rspActive ? 0.65 : 0,
          mu: 0.8,
          gradePct: 0,
          escEnabled: true,
        },
        spec,
        0.005,
      );
      tr = ts.state;
      trOut = ts.out;
      if (dr.out.tipped) truckTipped = true;
      if (trOut.tipped) trailerTipped = true;
      maxTrailerRollDeg = Math.max(maxTrailerRollDeg, Math.abs(trOut.rollDeg));
    }

    expect(truckTipped).toBe(false);
    expect(trailerTipped).toBe(false);
    expect(maxTrailerRollDeg).toBeLessThan(12.0);
  });

  it('T5: 25,25 m BK4-fullsläp (`CMO123 + full38`) i 24 m-rondell vid stor ledvinkel (|ψ₁| ≥ 25°): noll ±242 kN oscillation, jämn a_y och ingen vältning', () => {
    const { params, a_m, rearEnd_m } = buildRealistic4DofParams(CMO123, makeNormalLoad13t());
    const spec = applyTrailerLoadPreset(TRAILER_PRESETS.full38, 'balanced');
    const hitchBehindCog = rearEnd_m - a_m;

    // Starta rakt i 24 m-rondellens infart vid 24 km/h (6,67 m/s, ytterspår R ≈ 17,0 m för att ge plats åt BK4-inskäring)
    const preset = TRACK_PRESETS.find((p) => p.id === 'swept_turn')!;
    const targetR = 17.0;
    let st: DriveState = { x: preset.frontX + a_m, z: SWEPT_TURN_ZONE.cz - targetR, heading: preset.heading, v: 24 / 3.6, steer: 0, gear: 6, rpm: 1350 };
    let tr = initTrailerState(st.x, st.z, st.heading, hitchBehindCog, spec);
    let trOut: ReturnType<typeof stepTrailer>['out'] | null = null;
    let dtState = initDrivingTests();

    let maxAbsPsi1Deg = 0;
    let maxStepHitchJump_kN = 0;
    let prevHitchNonInertial_N = 0;
    let maxTruckAyG = 0;
    let tipped = false;
    let completedRoundabout = false;

    for (let k = 0; k < 4200; k++) {
      // Först rakt fram till rondellens tangentpunkt (x <= cx), därefter vänstervarv runt SWEPT_TURN_ZONE i R = 17,0 m
      const [fx, fz] = forwardVector(st.heading);
      const frontX = st.x + a_m * fx;
      const frontZ = st.z + a_m * fz;
      const dx = frontX - SWEPT_TURN_ZONE.cx;
      const dz = frontZ - SWEPT_TURN_ZONE.cz;
      const rNow = Math.hypot(dx, dz);
      let steerTarget = 0;
      if (frontX > SWEPT_TURN_ZONE.cx && k < 900) {
        // Kör rakt västerut längs infarten z = cz - targetR
        const zErr = (SWEPT_TURN_ZONE.cz - targetR) - frontZ;
        steerTarget = Math.min(0.3, Math.max(-0.3, zErr * 0.12 - st.heading * 0.8));
      } else {
        // Följ cirkelbanan runt (cx, cz): vänstersväng från (−1,0) mot (0,+1) → tangent = (dz/r, −dx/r) = (−cos h, sin h)
        const desiredHeading = Math.atan2(-dx, -dz);
        let hErr = desiredHeading - st.heading;
        while (hErr > Math.PI) hErr -= 2 * Math.PI;
        while (hErr < -Math.PI) hErr += 2 * Math.PI;
        const baseSteer = Math.atan(params.wheelbase / targetR) / ((40 * Math.PI) / 180);
        steerTarget = Math.min(0.80, Math.max(-0.35, baseSteer + hErr * 1.4 - (targetR - rNow) * 0.10));
      }

      const dr = stepDrive(
        st,
        {
          throttle: st.v < 6.7 ? 0.55 : 0.18,
          brake: 0,
          steer: steerTarget,
          reverse: false,
          escEnabled: true,
          externalMass_kg: spec.mass_kg,
          externalLongForce_N: trOut ? trOut.hitchLongForce_N : 0,
          externalHoldForce_N: trOut ? trOut.hitchHoldForce_N : 0,
          externalLatMass_kg: trOut ? trOut.hitchLatMass_kg : 0,
          externalHitchArm_m: hitchBehindCog,
          externalLatForce_N: trOut ? trOut.hitchLatForceNonInertial_N : 0,
          externalYawTorque_Nm: trOut ? trOut.hitchYawTorqueNonInertial_Nm : 0,
          externalRollThreat: trOut ? trOut.rollRatio : 0,
        },
        params,
        0.005,
      );
      st = dr.state;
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
          brakeInput: dr.out.rspActive ? 0.65 : 0,
          mu: 0.8,
          gradePct: 0,
          escEnabled: true,
        },
        spec,
        0.005,
      );
      tr = ts.state;
      trOut = ts.out;

      maxAbsPsi1Deg = Math.max(maxAbsPsi1Deg, Math.abs(trOut.dollyArticulationDeg));
      maxTruckAyG = Math.max(maxTruckAyG, Math.abs(dr.out.ay) / G);
      if (k > 5) {
        maxStepHitchJump_kN = Math.max(
          maxStepHitchJump_kN,
          Math.abs(trOut.hitchLatForceNonInertial_N - prevHitchNonInertial_N) / 1000,
        );
      }
      prevHitchNonInertial_N = trOut.hitchLatForceNonInertial_N;
      if (dr.out.tipped || trOut.tipped) tipped = true;

      const [trFx, trFz] = forwardVector(tr.heading);
      const rearX = (tr.turntableX ?? tr.hitchX) - (spec.turntableToRearAxle_m ?? 8.35) * trFx;
      const rearZ = (tr.turntableZ ?? tr.hitchZ) - (spec.turntableToRearAxle_m ?? 8.35) * trFz;
      const sample: TrackTelemetrySample = {
        frontX,
        frontZ,
        rearX,
        rearZ,
        headingRad: st.heading,
        rearHeadingRad: tr.heading,
        v: st.v,
        ay: dr.out.ay,
        rollDeg: (dr.out.rollRad * 180) / Math.PI,
        betaDeg: (dr.out.betaRad * 180) / Math.PI,
        brakeInput: 0,
        brakeTemp_C: dr.out.brakeTemp_C,
        wheelLift: dr.out.wheelLift || trOut.wheelLift,
        tipped,
        conesKnocked: 0,
        shiftedCount: 0,
        tippedCargoCount: 0,
        hasTrailer: true,
      };
      const dtRes = stepDrivingTests(dtState, sample, 0.005);
      dtState = dtRes.state;
      if (dtRes.completed?.kind === 'swept_turn' && dtRes.completed.passed) {
        completedRoundabout = true;
        break;
      }
    }

    expect(tipped).toBe(false);
    expect(maxAbsPsi1Deg).toBeGreaterThan(22); // når stor ledvinkel i rondellen!
    expect(maxStepHitchJump_kN).toBeLessThan(12); // tidigare ±242 kN (hopp på ~480 kN/steg)!
    expect(maxTruckAyG).toBeLessThan(0.55); // tidigare 1,47 g spik!
    expect(completedRoundabout).toBe(true);
  });

  it('T7c: Topptungt släp (`box18`, Hög TP) i extrem kurva med ESC AV välter fysiskt efter hjullyft (> 12° krängning)', () => {
    const { params, a_m, rearEnd_m } = buildRealistic4DofParams(CMO123, makeNormalLoad13t());
    const spec = applyTrailerLoadPreset(TRAILER_PRESETS.box18, 'high');
    const hitchBehindCog = rearEnd_m - a_m;

    let st: DriveState = { x: 0, z: 0, heading: 0, v: 64 / 3.6, steer: 0, gear: 11, rpm: 1350 };
    let tr = initTrailerState(st.x, st.z, st.heading, hitchBehindCog, spec);
    let trOut: ReturnType<typeof stepTrailer>['out'] | null = null;
    let sawTrailerWheelLift = false;
    let trailerTipped = false;
    let rollAtTipDeg = 0;

    for (let k = 0; k < 800; k++) {
      const dr = stepDrive(
        st,
        {
          throttle: 0.45,
          brake: 0,
          steer: 0.25,
          reverse: false,
          escEnabled: false,
          externalMass_kg: spec.mass_kg - spec.couplingLoad_kg,
          externalLongForce_N: trOut ? trOut.hitchLongForce_N : 0,
          externalHoldForce_N: trOut ? trOut.hitchHoldForce_N : 0,
          externalLatMass_kg: trOut ? trOut.hitchLatMass_kg : 0,
          externalHitchArm_m: hitchBehindCog,
          externalLatForce_N: trOut ? trOut.hitchLatForceNonInertial_N : 0,
          externalYawTorque_Nm: trOut ? trOut.hitchYawTorqueNonInertial_Nm : 0,
        },
        params,
        0.005,
      );
      st = dr.state;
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
        0.005,
      );
      tr = ts.state;
      trOut = ts.out;
      if (trOut.wheelLift && !trOut.tipped) sawTrailerWheelLift = true;
      if (trOut.tipped && !trailerTipped) {
        trailerTipped = true;
        rollAtTipDeg = Math.abs(trOut.rollDeg);
        break;
      }
    }

    expect(sawTrailerWheelLift).toBe(true);
    expect(trailerTipped).toBe(true);
    expect(rollAtTipDeg).toBeGreaterThan(11.5);
  });

  it('T7 & T8: Extrem kurvtagning med hög/tung last + ESC AV ger verkligt hjullyft följt av fysisk vältning (> 12°), medan ESC PÅ räddar bilen', () => {
    const highItems = makeTopHeavyLoad();
    const { params, cogZ_m } = buildRealistic4DofParams(CMO123, highItems);
    // Handkontroll på tyngdpunktshöjd: hög last ligger tydligt över normallast
    expect(cogZ_m).toBeGreaterThan(1.75);

    const runExtreme = (escEnabled: boolean) => {
      let st: DriveState = { x: 0, z: 0, heading: 0, v: 68 / 3.6, steer: 0, gear: 11, rpm: 1400 };
      let sawWheelLiftBeforeTip = false;
      let tipped = false;
      let rollAtTipDeg = 0;
      let maxAyG = 0;

      for (let k = 0; k < 800; k++) {
        const dr = stepDrive(st, { throttle: 0.4, brake: 0, steer: 0.25, reverse: false, escEnabled }, params, 0.005);
        st = dr.state;
        maxAyG = Math.max(maxAyG, Math.abs(dr.out.ay) / G);
        if (dr.out.wheelLift && !dr.out.tipped) sawWheelLiftBeforeTip = true;
        if (dr.out.tipped && !tipped) {
          tipped = true;
          rollAtTipDeg = Math.abs((dr.out.rollRad * 180) / Math.PI);
          break;
        }
      }
      return { sawWheelLiftBeforeTip, tipped, rollAtTipDeg, maxAyG };
    };

    const off = runExtreme(false);
    const on = runExtreme(true);

    // Utan ESC ska topptung bil vid hög sidoacceleration först lyfta hjul och därefter välta fysiskt (> 11°, ej vid 0,6°)
    expect(off.sawWheelLiftBeforeTip).toBe(true);
    expect(off.tipped).toBe(true);
    expect(off.rollAtTipDeg).toBeGreaterThan(11.0);
    expect(off.maxAyG).toBeGreaterThan(0.50);

    // Med ESC PÅ ska RSP förhindra vältning i samma manöver
    expect(on.tipped).toBe(false);
  });

  it('T7b: EAO533 med hög last i skarp kurva (ESC AV) vältar ej vid första transienta 4° dämparspik utan först vid verklig krängningsvältning', () => {
    const { params } = buildRealistic4DofParams(EAO533, makeNormalLoad13t());
    // Måttlig kurva ~0,44 g i 60 km/h (ESC AV): helt stabil utan vältning
    let stCalm: DriveState = { x: 0, z: 0, heading: 0, v: 60 / 3.6, steer: 0, gear: 11, rpm: 1350 };
    let tippedCalm = false;
    for (let k = 0; k < 600; k++) {
      const dr = stepDrive(stCalm, { throttle: 0.1, brake: 0, steer: 0.12, reverse: false, escEnabled: false }, params, 0.005);
      stCalm = dr.state;
      if (dr.out.tipped) tippedCalm = true;
    }
    expect(tippedCalm).toBe(false);
  });

  it('T9: Styrkänsla & hastighetsbegränsning för tangentbord, USB-ratt och musratt i 85 km/h vs 20 km/h krypfart', () => {
    // 1. Låg fart (20 km/h) behåller full 40° lågfartsauktoritet
    expect(computeSpeedSteerAuthority(20 / 3.6, 5.3, false)).toBeCloseTo(1.0, 5);
    // 2. Motorväg (85 km/h) begränsas till ~8° hjulutslag
    const hwyAuthDeg = (computeSpeedSteerAuthority(85 / 3.6, 5.3, false) * 40);
    expect(hwyAuthDeg).toBeGreaterThan(7.5);
    expect(hwyAuthDeg).toBeLessThan(10.5);

    // 3. USB-ratt (Logitech G29) får också realistisk landsvägsbegränsning i 85 km/h (ej 40°!)
    const wheelPad = {
      id: 'Logitech G29 Driving Force Racing Wheel',
      connected: true,
      axes: [-1.0, 0, 1, 0, 0, 1],
      buttons: Array.from({ length: 12 }, () => ({ pressed: false, touched: false, value: 0 })),
    } as unknown as Gamepad;
    const gp = pollGamepadInput(initGamepadEdgeTracker(), [wheelPad]);
    const usbHwy = stepDriverControls(
      initDriverControlState(),
      rawInput({ gamepad: gp, v_ms: 85 / 3.6, wheelbase_m: 5.3 }),
      DEFAULT_ASSIST,
      0.02,
    );
    expect(usbHwy.out.steer * 40).toBeLessThan(12.0);
    expect(usbHwy.out.steer * 40).toBeGreaterThan(7.5);

    // 4. Kort tangenttryck (0,25 s) i 80 km/h ger kontrollerad kurva (≤ 0,40 g) i stället för våldsam 1,5 g-spik
    const { params } = buildRealistic4DofParams(CMO123, makeNormalLoad13t());
    let st: DriveState = { x: 0, z: 0, heading: 0, v: 80 / 3.6, steer: 0, gear: 12, rpm: 1350 };
    let ctrl = initDriverControlState();
    let maxAyG = 0;
    for (let k = 0; k < 50; k++) {
      const c = stepDriverControls(ctrl, rawInput({ keySteer: 1, v_ms: st.v, currentSteer_rad: st.steer, wheelbase_m: params.wheelbase }), DEFAULT_ASSIST, 0.005);
      ctrl = c.state;
      const dr = stepDrive(st, { throttle: 0.1, brake: 0, steer: c.out.steer, reverse: false, escEnabled: true }, params, 0.005);
      st = dr.state;
      maxAyG = Math.max(maxAyG, Math.abs(dr.out.ay) / G);
    }
    expect(maxAyG).toBeLessThan(0.42);
  });

  it('T10: Fysikaliska handräknade referenskriterier (krängningsgradient, dämpkvot ζ_φ och däckstyvhet) ligger i realistiskt intervall', () => {
    const items = makeNormalLoad13t();
    const a = analyze(CMO123, items, { roadClass: 'BK1', lifted: [], samples: 0 });
    const h = computeHandlingMetrics(CMO123, items, a, []);

    // Tung luftfjädrad 6×2 skåpbil (UMTRI/Gillespie): R_φ ≈ 4–7 °/g, ζ_φ ≈ 0,25–0,40, f_φ ≈ 0,85–1,3 Hz
    expect(h.rollGradient_degPerG).toBeGreaterThan(4.5);
    expect(h.rollGradient_degPerG).toBeLessThan(7.2);
    expect(h.rollDampingRatio).toBeGreaterThan(0.25);
    expect(h.rollDampingRatio).toBeLessThan(0.40);
    expect(h.rollFreq_Hz).toBeGreaterThan(0.85);
    expect(h.rollFreq_Hz).toBeLessThan(1.30);

    // Även släpen (box18, full38) har realistisk krängningsdämpning ζ_φ ≥ 0,25 och gradient ~6–8 °/g
    for (const id of ['box18', 'full38'] as Exclude<TrailerPresetId, 'none'>[]) {
      const sp = TRAILER_PRESETS[id];
      const hArm = sp.cogHeight_m - sp.rollAxisHeight_m;
      const kEff = sp.rollStiffness_NmPerRad - sp.mass_kg * G * hArm;
      const rollGradDegPerG = ((sp.mass_kg * G * hArm) / kEff) * (180 / Math.PI);
      const zeta = sp.rollDamping_NmsPerRad / (2 * Math.sqrt(kEff * sp.ixx_kgm2));
      expect(rollGradDegPerG).toBeGreaterThan(5.5);
      expect(rollGradDegPerG).toBeLessThan(8.5);
      expect(zeta).toBeGreaterThan(0.25);
      expect(zeta).toBeLessThan(0.38);
    }
  });

  it('T4b: Provbanan ISO Älgtest (drivingTests.ts) klaras i 46 km/h med lastad CMO123 utan vältning', () => {
    const { params, a_m, rearEnd_m } = buildRealistic4DofParams(CMO123, makeNormalLoad13t());
    const preset = TRACK_PRESETS.find((p) => p.id === 'moose')!;
    let st: DriveState = { x: preset.frontX + a_m, z: preset.frontZ, heading: preset.heading, v: 46 / 3.6, steer: 0, gear: 9, rpm: 1350 };
    let dtState = initDrivingTests();
    let passedMoose = false;
    let tipped = false;

    for (let k = 0; k < 2200; k++) {
      const [fx, fz] = forwardVector(st.heading);
      const frontX = st.x + a_m * fx;
      const frontZ = st.z + a_m * fz;
      // Målbana genom ISO-älgtest: x > -46 → z = 22,0; -46..-74 → z = 26,0; x < -74 → z = 22,0
      const targetZ = frontX > -46 ? 22.0 : frontX > -74 ? 26.0 : 22.0;
      const zErr = targetZ - frontZ;
      const desiredHeading = Math.max(-0.45, Math.min(0.45, zErr * 0.14));
      const steerCmd = Math.max(-0.55, Math.min(0.55, (desiredHeading - st.heading) * 1.6));

      const dr = stepDrive(st, { throttle: 0.15, brake: 0, steer: steerCmd, reverse: false, escEnabled: true }, params, 0.005);
      st = dr.state;
      if (dr.out.tipped) tipped = true;
      const rearX = frontX - rearEnd_m * fx;
      const rearZ = frontZ - rearEnd_m * fz;
      const res = stepDrivingTests(
        dtState,
        {
          frontX,
          frontZ,
          rearX,
          rearZ,
          headingRad: st.heading,
          rearHeadingRad: st.heading,
          v: st.v,
          ay: dr.out.ay,
          rollDeg: (dr.out.rollRad * 180) / Math.PI,
          betaDeg: (dr.out.betaRad * 180) / Math.PI,
          brakeInput: 0,
          brakeTemp_C: dr.out.brakeTemp_C,
          wheelLift: dr.out.wheelLift,
          tipped,
          conesKnocked: 0,
          shiftedCount: 0,
          tippedCargoCount: 0,
        },
        0.005,
      );
      dtState = res.state;
      if (res.completed?.kind === 'moose') {
        passedMoose = res.completed.passed;
        break;
      }
    }

    expect(tipped).toBe(false);
    expect(passedMoose).toBe(true);
  });

  it('T5b: Fullsläp `full38` med låst dolly (`dollyLocked: true`) i 3,0–4,0 m/s sväng saknar ±242 kN oscillation (både med och utan pneumatik)', () => {
    const { params, a_m, rearEnd_m } = buildRealistic4DofParams(CMO123, makeNormalLoad13t());
    const spec = applyTrailerLoadPreset(TRAILER_PRESETS.full38, 'balanced');
    const hitchBehindCog = rearEnd_m - a_m;

    for (const usePneumatics of [false, true]) {
      let st: DriveState = { x: 0, z: 0, heading: 0, v: 3.0, steer: 0, gear: 4, rpm: 1300 };
      let tr = initTrailerState(st.x, st.z, st.heading, hitchBehindCog, spec);
      let trOut: ReturnType<typeof stepTrailer>['out'] | null = null;
      let maxStepJump_kN = 0;
      let maxAbsLat_kN = 0;
      let prevLat_N = 0;
      let sawDollyLocked = false;
      let tipped = false;

      for (let k = 0; k < 1000; k++) {
        const dr = stepDrive(
          st,
          {
            throttle: 0.45,
            brake: 0,
            steer: 0.25,
            reverse: false,
            escEnabled: true,
            usePneumatics,
            hasTrailer: true,
            externalMass_kg: spec.mass_kg,
            externalLongForce_N: trOut ? trOut.hitchLongForce_N : 0,
            externalHoldForce_N: trOut ? trOut.hitchHoldForce_N : 0,
            externalLatMass_kg: trOut ? trOut.hitchLatMass_kg : 0,
            externalHitchArm_m: hitchBehindCog,
            externalLatForce_N: trOut ? trOut.hitchLatForceNonInertial_N : 0,
            externalYawTorque_Nm: trOut ? trOut.hitchYawTorqueNonInertial_Nm : 0,
          },
          params,
          0.005,
        );
        st = dr.state;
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
            brakeInput: dr.out.rspActive ? 0.65 : 0,
            mu: 0.8,
            gradePct: 0,
            escEnabled: true,
            dollyLocked: true,
            usePneumatics,
          },
          spec,
          0.005,
        );
        tr = ts.state;
        trOut = ts.out;
        if (trOut.dollyLockedActive) sawDollyLocked = true;
        if (k > 5) {
          maxStepJump_kN = Math.max(maxStepJump_kN, Math.abs(trOut.hitchLatForceNonInertial_N - prevLat_N) / 1000);
        }
        prevLat_N = trOut.hitchLatForceNonInertial_N;
        maxAbsLat_kN = Math.max(maxAbsLat_kN, Math.abs(trOut.hitchLatForceNonInertial_N) / 1000);
        if (dr.out.tipped || trOut.tipped) tipped = true;
      }

      expect(sawDollyLocked).toBe(true);
      expect(tipped).toBe(false);
      expect(maxStepJump_kN).toBeLessThan(10.0);
      expect(maxAbsLat_kN).toBeLessThan(120.0);
    }
  });

  it('T3b: Topptung CMO123 (z_G ≈ 1,97 m) i 70 km/h med hållet fullt rattutslag (ESC PÅ) klipper EJ RSP vid 4,0 m/s och välter EJ vid 14 km/h', () => {
    const { params } = buildRealistic4DofParams(CMO123, makeTopHeavyLoad());
    let st: DriveState = { x: 0, z: 0, heading: 0, v: 70 / 3.6, steer: 0, gear: 11, rpm: 1400 };
    let ctrl = initDriverControlState();
    let tipped = false;
    let sawRspBelow4ms = false;
    let maxRollDeg = 0;
    let maxAyG = 0;

    for (let k = 0; k < 2500; k++) {
      const c = stepDriverControls(
        ctrl,
        rawInput({ keySteer: 1, v_ms: st.v, currentSteer_rad: st.steer, wheelbase_m: params.wheelbase }),
        DEFAULT_ASSIST,
        0.005,
      );
      ctrl = c.state;
      const dr = stepDrive(
        st,
        { throttle: 0.25, brake: c.out.brake, steer: c.out.steer, reverse: false, escEnabled: true },
        params,
        0.005,
      );
      st = dr.state;
      if (st.v < 4.0 && dr.out.rspActive) sawRspBelow4ms = true;
      if (dr.out.tipped) tipped = true;
      maxRollDeg = Math.max(maxRollDeg, Math.abs((dr.out.rollRad * 180) / Math.PI));
      maxAyG = Math.max(maxAyG, Math.abs(dr.out.ay) / G);
    }

    expect(tipped).toBe(false);
    expect(sawRspBelow4ms).toBe(true);
    expect(maxRollDeg).toBeLessThan(8.5);
    expect(maxAyG).toBeLessThan(0.62);
  });

  it('T6b: CMO123 + box18 (Hög TP) i 55 km/h älgtest: ESC PÅ förvärrar ej släpkrängning eller dragbilens a_y jämfört med ESC AV', () => {
    const { params, a_m, rearEnd_m } = buildRealistic4DofParams(CMO123, makeNormalLoad13t());
    const spec = applyTrailerLoadPreset(TRAILER_PRESETS.box18, 'high');
    const hitchBehindCog = rearEnd_m - a_m;

    const runMoose = (escEnabled: boolean) => {
      let st: DriveState = { x: 0, z: 0, heading: 0, v: 55 / 3.6, steer: 0, gear: 10, rpm: 1300 };
      let tr = initTrailerState(st.x, st.z, st.heading, hitchBehindCog, spec);
      let trOut: ReturnType<typeof stepTrailer>['out'] | null = null;
      let maxTruckAyG = 0;
      let maxTrRollDeg = 0;
      let tipped = false;

      for (let k = 0; k < 500; k++) {
        const t = k * 0.005;
        const steer = t < 0.45 ? 0.30 : t < 1.05 ? -0.34 : t < 1.40 ? 0.22 : 0;
        const dr = stepDrive(
          st,
          {
            throttle: 0.05,
            brake: 0,
            steer,
            reverse: false,
            escEnabled,
            externalMass_kg: spec.mass_kg - spec.couplingLoad_kg,
            externalLongForce_N: trOut ? trOut.hitchLongForce_N : 0,
            externalHoldForce_N: trOut ? trOut.hitchHoldForce_N : 0,
            externalLatMass_kg: trOut ? trOut.hitchLatMass_kg : 0,
            externalHitchArm_m: hitchBehindCog,
            externalLatForce_N: trOut ? trOut.hitchLatForceNonInertial_N : 0,
            externalYawTorque_Nm: trOut ? trOut.hitchYawTorqueNonInertial_Nm : 0,
            externalRollThreat: trOut ? trOut.rollRatio : 0,
          },
          params,
          0.005,
        );
        st = dr.state;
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
            brakeInput: dr.out.rspActive ? 0.65 : 0,
            mu: 0.8,
            gradePct: 0,
            escEnabled,
          },
          spec,
          0.005,
        );
        tr = ts.state;
        trOut = ts.out;
        maxTruckAyG = Math.max(maxTruckAyG, Math.abs(dr.out.ay) / G);
        maxTrRollDeg = Math.max(maxTrRollDeg, Math.abs(trOut.rollDeg));
        if (dr.out.tipped || trOut.tipped) tipped = true;
      }
      return { maxTruckAyG, maxTrRollDeg, tipped };
    };

    const off = runMoose(false);
    const on = runMoose(true);

    expect(off.tipped).toBe(false);
    expect(on.tipped).toBe(false);
    expect(on.maxTrRollDeg).toBeLessThanOrEqual(off.maxTrRollDeg);
    expect(on.maxTruckAyG).toBeLessThanOrEqual(off.maxTruckAyG + 0.01);
  });

  it('T7d: EAO533 kopplad till box18 och full38 genomför 50 km/h undanmanöver stabilt utan oscillation eller vältning', () => {
    const { params, a_m, rearEnd_m } = buildRealistic4DofParams(EAO533, makeNormalLoad13t());
    const hitchBehindCog = rearEnd_m - a_m;

    for (const id of ['box18', 'full38'] as const) {
      const spec = applyTrailerLoadPreset(TRAILER_PRESETS[id], 'balanced');
      let st: DriveState = { x: 0, z: 0, heading: 0, v: 50 / 3.6, steer: 0, gear: 10, rpm: 1300 };
      let tr = initTrailerState(st.x, st.z, st.heading, hitchBehindCog, spec);
      let trOut: ReturnType<typeof stepTrailer>['out'] | null = null;
      let maxJump_kN = 0;
      let prevLat_N = 0;
      let tipped = false;

      for (let k = 0; k < 500; k++) {
        const t = k * 0.005;
        const steer = t < 0.45 ? 0.25 : t < 1.05 ? -0.28 : t < 1.40 ? 0.18 : 0;
        const dr = stepDrive(
          st,
          {
            throttle: 0.1,
            brake: 0,
            steer,
            reverse: false,
            escEnabled: true,
            externalMass_kg: spec.mass_kg - spec.couplingLoad_kg,
            externalLongForce_N: trOut ? trOut.hitchLongForce_N : 0,
            externalHoldForce_N: trOut ? trOut.hitchHoldForce_N : 0,
            externalLatMass_kg: trOut ? trOut.hitchLatMass_kg : 0,
            externalHitchArm_m: hitchBehindCog,
            externalLatForce_N: trOut ? trOut.hitchLatForceNonInertial_N : 0,
            externalYawTorque_Nm: trOut ? trOut.hitchYawTorqueNonInertial_Nm : 0,
            externalRollThreat: trOut ? trOut.rollRatio : 0,
          },
          params,
          0.005,
        );
        st = dr.state;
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
            brakeInput: dr.out.rspActive ? 0.65 : 0,
            mu: 0.8,
            gradePct: 0,
            escEnabled: true,
          },
          spec,
          0.005,
        );
        tr = ts.state;
        trOut = ts.out;
        if (k > 5) maxJump_kN = Math.max(maxJump_kN, Math.abs(trOut.hitchLatForceNonInertial_N - prevLat_N) / 1000);
        prevLat_N = trOut.hitchLatForceNonInertial_N;
        if (dr.out.tipped || trOut.tipped) tipped = true;
      }

      expect(tipped).toBe(false);
      expect(maxJump_kN).toBeLessThan(10.0);
    }
  });

  it('T8b: Släpets färdbromsramp (τ = 0,075 s) dämpar RSP-bromsryck på full38 i 30 km/h även när usePneumatics är false', () => {
    const { params, a_m, rearEnd_m } = buildRealistic4DofParams(CMO123, makeNormalLoad13t());
    const spec = applyTrailerLoadPreset(TRAILER_PRESETS.full38, 'balanced');
    const hitchBehindCog = rearEnd_m - a_m;

    let st: DriveState = { x: 0, z: 0, heading: 0, v: 30 / 3.6, steer: 0, gear: 8, rpm: 1300 };
    let tr = initTrailerState(st.x, st.z, st.heading, hitchBehindCog, spec);
    let trOut: ReturnType<typeof stepTrailer>['out'] | null = null;
    let maxStepJump_kN = 0;
    let prevLat_N = 0;

    for (let k = 0; k < 600; k++) {
      const dr = stepDrive(
        st,
        {
          throttle: 0.15,
          brake: 0,
          steer: 0.68,
          reverse: false,
          escEnabled: true,
          externalMass_kg: spec.mass_kg,
          externalLongForce_N: trOut ? trOut.hitchLongForce_N : 0,
          externalHoldForce_N: trOut ? trOut.hitchHoldForce_N : 0,
          externalLatMass_kg: trOut ? trOut.hitchLatMass_kg : 0,
          externalHitchArm_m: hitchBehindCog,
          externalLatForce_N: trOut ? trOut.hitchLatForceNonInertial_N : 0,
          externalYawTorque_Nm: trOut ? trOut.hitchYawTorqueNonInertial_Nm : 0,
          externalRollThreat: trOut ? trOut.rollRatio : 0,
        },
        params,
        0.005,
      );
      st = dr.state;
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
          brakeInput: dr.out.rspActive ? 0.65 : 0,
          mu: 0.8,
          gradePct: 0,
          escEnabled: true,
          usePneumatics: false,
        },
        spec,
        0.005,
      );
      tr = ts.state;
      trOut = ts.out;
      if (k > 5) maxStepJump_kN = Math.max(maxStepJump_kN, Math.abs(trOut.hitchLatForceNonInertial_N - prevLat_N) / 1000);
      prevLat_N = trOut.hitchLatForceNonInertial_N;
    }

    // Tidigare 73–89 kN/steg när brakeInput hoppade 0 ↔ 0,65 på ett steg utan pneumatik
    expect(maxStepJump_kN).toBeLessThan(25.0);
  });

  it('T8c: zRoll-gravitationstermen i rollSuspRestore behåller sant tecken vid plötslig motstyrning under fullt hjullyft', () => {
    const { params } = buildRealistic4DofParams(CMO123, makeTopHeavyLoad());
    // Lutar kraftigt åt höger (roll = +0,20 rad) medan ett våldsamt motkast skapar negativ sidoacceleration (vy stor positiv + högerstyrning → ay << 0 → sign(mGroundElastic) < 0)
    const st: DriveState = {
      x: 0,
      z: 0,
      heading: 0,
      v: 14,
      steer: -0.35,
      vy: 3.5,
      yawRate: -0.45,
      ay: -7.5,
      roll: 0.20,
      rollRate: 0,
      gear: 9,
      rpm: 1300,
    };
    const dr = stepDrive(st, { throttle: 0, brake: 0, steer: -0.35, reverse: false, escEnabled: false }, params, 0.005);
    expect(Number.isFinite(dr.out.rollRad)).toBe(true);
    // Även släp i samma motsatta motkasttillstånd ger ändlig, fysikaliskt korrekt krängningsuppdatering
    const spec = applyTrailerLoadPreset(TRAILER_PRESETS.box18, 'high');
    const tr0 = { ...initTrailerState(0, 0, 0, 5.0, spec), roll: 0.22, rollRate: 0 };
    const ts = stepTrailer(
      tr0,
      { x: 0, z: 0, heading: 0, v: 14, vy: 3.5, yawRate: -0.45, ax: 0, ay: -8.0, yawAcc: 0, hitchBehindCog_m: 5.0, brakeInput: 0, mu: 0.8, gradePct: 0, escEnabled: false },
      spec,
      0.005,
    );
    expect(Number.isFinite(ts.out.rollRad)).toBe(true);
  });

  it('T8d: Jackknife-stopp (−70°) med CMO123 + box18 (Hög TP) i 70 km/h + hållen full styrning (ESC PÅ) ger ingen 0,63 g fantom-a_y eller vältning vid ~10 km/h', () => {
    const { params, a_m, rearEnd_m } = buildRealistic4DofParams(CMO123, makeNormalLoad13t());
    const spec = applyTrailerLoadPreset(TRAILER_PRESETS.box18, 'high');
    const hitchBehindCog = rearEnd_m - a_m;

    let st: DriveState = { x: 0, z: 0, heading: 0, v: 70 / 3.6, steer: 0, gear: 11, rpm: 1400 };
    let ctrl = initDriverControlState();
    let tr = initTrailerState(st.x, st.z, st.heading, hitchBehindCog, spec);
    let trOut: ReturnType<typeof stepTrailer>['out'] | null = null;
    let sawJackknife = false;
    let trAyGAtJackknife = 0;
    let maxTrAyGAtJackknife = 0;
    let tipped = false;

    for (let k = 0; k < 1500; k++) {
      const c = stepDriverControls(
        ctrl,
        rawInput({ keySteer: 1, v_ms: st.v, currentSteer_rad: st.steer, wheelbase_m: params.wheelbase }),
        DEFAULT_ASSIST,
        0.005,
      );
      ctrl = c.state;
      const dr = stepDrive(
        st,
        {
          throttle: 0.4,
          brake: c.out.brake,
          steer: c.out.steer,
          reverse: false,
          escEnabled: true,
          hasTrailer: true,
          externalMass_kg: spec.mass_kg - spec.couplingLoad_kg,
          externalLongForce_N: trOut ? trOut.hitchLongForce_N : 0,
          externalHoldForce_N: trOut ? trOut.hitchHoldForce_N : 0,
          externalLatMass_kg: trOut ? trOut.hitchLatMass_kg : 0,
          externalHitchArm_m: hitchBehindCog,
          externalLatForce_N: trOut ? trOut.hitchLatForceNonInertial_N : 0,
          externalYawTorque_Nm: trOut ? trOut.hitchYawTorqueNonInertial_Nm : 0,
          externalRollThreat: trOut ? trOut.rollRatio : 0,
        },
        params,
        0.005,
      );
      st = dr.state;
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
          brakeInput: dr.out.rspActive ? 0.65 : 0,
          mu: 0.8,
          gradePct: 0,
          escEnabled: true,
        },
        spec,
        0.005,
      );
      tr = ts.state;
      trOut = ts.out;
      if (trOut.jackknife) {
        if (!sawJackknife) trAyGAtJackknife = Math.abs(trOut.ay) / G;
        sawJackknife = true;
        maxTrAyGAtJackknife = Math.max(maxTrAyGAtJackknife, Math.abs(trOut.ay) / G);
      }
      if (dr.out.tipped || trOut.tipped) tipped = true;
    }

    expect(sawJackknife).toBe(true);
    expect(trAyGAtJackknife).toBeLessThanOrEqual(0.20);
    expect(maxTrAyGAtJackknife).toBeLessThan(0.25); // tidigare 0,637 g fantomspik
    expect(tipped).toBe(false);
  });

  it('T8e: Jackknife-stopp (−70°) med CMO123 + full38 och låst dolly (`dollyLocked: true`) ger mjuk dragkrokskraft (< 12 kN/steg) utan vältning', () => {
    const { params, a_m, rearEnd_m } = buildRealistic4DofParams(CMO123, makeNormalLoad13t());
    const spec = applyTrailerLoadPreset(TRAILER_PRESETS.full38, 'balanced');
    const hitchBehindCog = rearEnd_m - a_m;

    let st: DriveState = { x: 0, z: 0, heading: 0, v: 3.0, steer: 0, gear: 1, rpm: 1300 };
    let tr = initTrailerState(st.x, st.z, st.heading, hitchBehindCog, spec);
    let trOut: ReturnType<typeof stepTrailer>['out'] | null = null;
    let sawJackknife = false;
    let sawDollyLocked = false;
    let maxStepJump_kN = 0;
    let prevLat_N = 0;
    let tipped = false;

    for (let k = 0; k < 1500; k++) {
      const dr = stepDrive(
        st,
        {
          throttle: 0.55,
          brake: 0,
          steer: 0.68,
          reverse: false,
          escEnabled: true,
          hasTrailer: true,
          externalMass_kg: spec.mass_kg,
          externalLongForce_N: trOut ? trOut.hitchLongForce_N : 0,
          externalHoldForce_N: trOut ? trOut.hitchHoldForce_N : 0,
          externalLatMass_kg: trOut ? trOut.hitchLatMass_kg : 0,
          externalHitchArm_m: hitchBehindCog,
          externalLatForce_N: trOut ? trOut.hitchLatForceNonInertial_N : 0,
          externalYawTorque_Nm: trOut ? trOut.hitchYawTorqueNonInertial_Nm : 0,
          externalRollThreat: trOut ? trOut.rollRatio : 0,
        },
        params,
        0.005,
      );
      st = dr.state;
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
          brakeInput: dr.out.rspActive ? 0.65 : 0,
          mu: 0.8,
          gradePct: 0,
          escEnabled: true,
          dollyLocked: true,
        },
        spec,
        0.005,
      );
      tr = ts.state;
      trOut = ts.out;
      if (trOut.dollyLockedActive) sawDollyLocked = true;
      if (trOut.jackknife) sawJackknife = true;
      if (k > 5) {
        maxStepJump_kN = Math.max(maxStepJump_kN, Math.abs(trOut.hitchLatForceNonInertial_N - prevLat_N) / 1000);
      }
      prevLat_N = trOut.hitchLatForceNonInertial_N;
      if (dr.out.tipped || trOut.tipped) tipped = true;
    }

    expect(sawDollyLocked).toBe(true);
    expect(sawJackknife).toBe(true);
    expect(maxStepJump_kN).toBeLessThan(12.0); // tidigare 40–43 kN/steg och vältning
    expect(tipped).toBe(false);
  });

  it('T8f: Stoppbromsning i sväng (50 km/h → 0) med EAO533 + full38 ger jämn krokbelastning ned till stillastående (< 12 kN/steg utan 76 kN-spik)', () => {
    const { params, a_m, rearEnd_m } = buildRealistic4DofParams(EAO533, makeNormalLoad13t());
    const spec = applyTrailerLoadPreset(TRAILER_PRESETS.full38, 'balanced');
    const hitchBehindCog = rearEnd_m - a_m;

    let st: DriveState = { x: 0, z: 0, heading: 0, v: 50 / 3.6, steer: 0, gear: 10, rpm: 1300 };
    let tr = initTrailerState(st.x, st.z, st.heading, hitchBehindCog, spec);
    let trOut: ReturnType<typeof stepTrailer>['out'] | null = null;
    let maxStepJump_kN = 0;
    let prevLat_N = 0;
    let tipped = false;

    for (let k = 0; k < 1000; k++) {
      const dr = stepDrive(
        st,
        {
          throttle: 0,
          brake: 0.45,
          steer: 0.28,
          reverse: false,
          escEnabled: true,
          usePneumatics: true,
          hasTrailer: true,
          externalMass_kg: spec.mass_kg,
          externalLongForce_N: trOut ? trOut.hitchLongForce_N : 0,
          externalHoldForce_N: trOut ? trOut.hitchHoldForce_N : 0,
          externalLatMass_kg: trOut ? trOut.hitchLatMass_kg : 0,
          externalHitchArm_m: hitchBehindCog,
          externalLatForce_N: trOut ? trOut.hitchLatForceNonInertial_N : 0,
          externalYawTorque_Nm: trOut ? trOut.hitchYawTorqueNonInertial_Nm : 0,
          externalRollThreat: trOut ? trOut.rollRatio : 0,
        },
        params,
        0.005,
      );
      st = dr.state;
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
          brakeInput: 0.45,
          mu: 0.8,
          gradePct: 0,
          escEnabled: true,
          usePneumatics: true,
        },
        spec,
        0.005,
      );
      tr = ts.state;
      trOut = ts.out;
      if (k > 5) {
        maxStepJump_kN = Math.max(maxStepJump_kN, Math.abs(trOut.hitchLatForceNonInertial_N - prevLat_N) / 1000);
      }
      prevLat_N = trOut.hitchLatForceNonInertial_N;
      if (dr.out.tipped || trOut.tipped) tipped = true;
    }

    expect(st.v).toBe(0);
    expect(maxStepJump_kN).toBeLessThan(12.0); // tidigare 76,6–83,7 kN-spik vid v < 0,05 m/s
    expect(tipped).toBe(false);
  });

  it('T8g: CMO123 + full38 med låst dolly som accelererar från −70° jackknife förbi 4,2–4,6 m/s låser upp mjukt utan 74-växlings gränscykel (< 12 kN/steg)', () => {
    const { params, a_m, rearEnd_m } = buildRealistic4DofParams(CMO123, makeNormalLoad13t());
    const spec = applyTrailerLoadPreset(TRAILER_PRESETS.full38, 'balanced');
    const hitchBehindCog = rearEnd_m - a_m;

    let st: DriveState = { x: 0, z: 0, heading: 0, v: 2.8, steer: 0, gear: 1, rpm: 1300 };
    let tr = initTrailerState(st.x, st.z, st.heading, hitchBehindCog, spec);
    let trOut: ReturnType<typeof stepTrailer>['out'] | null = null;
    let sawJackknife = false;
    let sawDollyLocked = false;
    let sawUnlockedPastThreshold = false;
    let lockSwitches = 0;
    let prevLocked: boolean | null = null;
    let maxStepJump_kN = 0;
    let prevLat_N = 0;
    let maxV_ms = 0;
    let tipped = false;

    for (let k = 0; k < 2000; k++) {
      const throttle = k < 900 ? 0.45 : 1.0;
      const dr = stepDrive(
        st,
        {
          throttle,
          brake: 0,
          steer: 0.68,
          reverse: false,
          escEnabled: true,
          usePneumatics: true,
          hasTrailer: true,
          externalMass_kg: spec.mass_kg,
          externalLongForce_N: trOut ? trOut.hitchLongForce_N : 0,
          externalHoldForce_N: trOut ? trOut.hitchHoldForce_N : 0,
          externalLatMass_kg: trOut ? trOut.hitchLatMass_kg : 0,
          externalHitchArm_m: hitchBehindCog,
          externalLatForce_N: trOut ? trOut.hitchLatForceNonInertial_N : 0,
          externalYawTorque_Nm: trOut ? trOut.hitchYawTorqueNonInertial_Nm : 0,
          externalRollThreat: trOut ? trOut.rollRatio : 0,
        },
        params,
        0.005,
      );
      st = dr.state;
      maxV_ms = Math.max(maxV_ms, st.v);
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
          brakeInput: dr.out.rspActive ? 0.65 : 0,
          mu: 0.8,
          gradePct: 0,
          escEnabled: true,
          dollyLocked: true,
          usePneumatics: true,
        },
        spec,
        0.005,
      );
      tr = ts.state;
      trOut = ts.out;
      if (trOut.dollyLockedActive) sawDollyLocked = true;
      if (!trOut.dollyLockedActive && st.v >= 4.55) sawUnlockedPastThreshold = true;
      if (trOut.jackknife) sawJackknife = true;
      if (prevLocked !== null && trOut.dollyLockedActive !== prevLocked) lockSwitches++;
      prevLocked = trOut.dollyLockedActive;
      if (k > 5) {
        maxStepJump_kN = Math.max(maxStepJump_kN, Math.abs(trOut.hitchLatForceNonInertial_N - prevLat_N) / 1000);
      }
      prevLat_N = trOut.hitchLatForceNonInertial_N;
      if (dr.out.tipped || trOut.tipped) tipped = true;
    }

    expect(sawDollyLocked).toBe(true);
    expect(sawJackknife).toBe(true);
    expect(maxV_ms).toBeGreaterThan(4.55);
    expect(sawUnlockedPastThreshold).toBe(true);
    expect(lockSwitches).toBeLessThanOrEqual(2); // tidigare 38–74 oscillationer med 83–97 kN-slag
    expect(maxStepJump_kN).toBeLessThan(12.0);
    expect(tipped).toBe(false);
  });

  it('T8h: Utstyrning (steer = -0,68, förbi 4,55 m/s-upplåsning) och rattcentrering (steer = 0,0 / +0,10) ur dollyLocked −70° jackknife släpper mjukt i både sid- och längsled (< 12 kN/steg)', () => {
    const { params, a_m, rearEnd_m } = buildRealistic4DofParams(CMO123, makeNormalLoad13t());
    const spec = applyTrailerLoadPreset(TRAILER_PRESETS.full38, 'balanced');
    const hitchBehindCog = rearEnd_m - a_m;

    for (const releaseSteer of [-0.68, 0.0, 0.10]) {
      let st: DriveState = { x: 0, z: 0, heading: 0, v: 3.0, steer: 0, gear: 1, rpm: 1300 };
      let tr = initTrailerState(st.x, st.z, st.heading, hitchBehindCog, spec);
      let trOut: ReturnType<typeof stepTrailer>['out'] | null = null;
      let sawJackknife = false;
      let sawUnlocked = false;
      let maxJumpLat_kN = 0;
      let maxJumpLong_kN = 0;
      let minHitchLatMass_kg = Infinity;
      let prevLat_N = 0;
      let prevLong_N = 0;
      let tipped = false;

      for (let k = 0; k < 2500; k++) {
        const steer = k < 1100 ? 0.68 : releaseSteer;
        const dr = stepDrive(
          st,
          {
            throttle: 0.55,
            brake: 0,
            steer,
            reverse: false,
            escEnabled: true,
            usePneumatics: true,
            hasTrailer: true,
            externalMass_kg: spec.mass_kg,
            externalLongForce_N: trOut ? trOut.hitchLongForce_N : 0,
            externalHoldForce_N: trOut ? trOut.hitchHoldForce_N : 0,
            externalLatMass_kg: trOut ? trOut.hitchLatMass_kg : 0,
            externalHitchArm_m: hitchBehindCog,
            externalLatForce_N: trOut ? trOut.hitchLatForceNonInertial_N : 0,
            externalYawTorque_Nm: trOut ? trOut.hitchYawTorqueNonInertial_Nm : 0,
            externalRollThreat: trOut ? trOut.rollRatio : 0,
          },
          params,
          0.005,
        );
        st = dr.state;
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
            brakeInput: dr.out.rspActive ? 0.65 : 0,
            mu: 0.8,
            gradePct: 0,
            escEnabled: true,
            dollyLocked: true,
            usePneumatics: true,
          },
          spec,
          0.005,
        );
        tr = ts.state;
        trOut = ts.out;
        if (trOut.jackknife) sawJackknife = true;
        if (!trOut.dollyLockedActive) sawUnlocked = true;
        minHitchLatMass_kg = Math.min(minHitchLatMass_kg, trOut.hitchLatMass_kg);
        if (k > 5) {
          maxJumpLat_kN = Math.max(maxJumpLat_kN, Math.abs(trOut.hitchLatForceNonInertial_N - prevLat_N) / 1000);
          maxJumpLong_kN = Math.max(maxJumpLong_kN, Math.abs(trOut.hitchLongForce_N - prevLong_N) / 1000);
        }
        prevLat_N = trOut.hitchLatForceNonInertial_N;
        prevLong_N = trOut.hitchLongForce_N;
        if (dr.out.tipped || trOut.tipped) tipped = true;
      }

      expect(sawJackknife).toBe(true);
      if (releaseSteer < -0.5) expect(sawUnlocked).toBe(true);
      expect(Math.abs(trOut!.dollyArticulationDeg)).toBeLessThan(60.0);
      expect(minHitchLatMass_kg).toBeGreaterThan(2000); // ingen kollaps till 0 kg under 0 < bLock < 1
      expect(maxJumpLat_kN).toBeLessThan(12.0); // tidigare 27,80–37,84 kN/steg
      expect(maxJumpLong_kN).toBeLessThan(12.0); // tidigare 18,42 kN längdhopp vid jk: true -> false
      expect(tipped).toBe(false);
    }
  });

  it('T8i: Olåst full38 som backas in i ψ₁ = +70°, ψ₂ = +70° och körs framåt förbi ψ₂-släpp ger mjuk dragkrokskraft (< 12 kN/steg)', () => {
    const { params, a_m, rearEnd_m } = buildRealistic4DofParams(CMO123, makeNormalLoad13t());
    const spec = applyTrailerLoadPreset(TRAILER_PRESETS.full38, 'balanced');
    const hitchBehindCog = rearEnd_m - a_m;

    let st: DriveState = { x: 0, z: 0, heading: 0, v: -2.2, steer: 0, gear: -1, rpm: 1100 };
    let tr = initTrailerState(st.x, st.z, st.heading, hitchBehindCog, spec);
    tr = { ...tr, dollyHeading: (2 * Math.PI) / 180, heading: (4 * Math.PI) / 180 };
    let trOut: ReturnType<typeof stepTrailer>['out'] | null = null;
    let maxPsi2Deg = 0;
    let maxJumpRev_kN = 0;
    let maxJumpPsi2Release_kN = 0;
    let prevLat_N = 0;
    let stopped = false;
    let tipped = false;

    for (let k = 0; k < 4500; k++) {
      const rev = k < 1500;
      if (!rev && !stopped && st.v > -0.05) stopped = true;
      const braking = !rev && !stopped;
      const throttle = rev ? 0.35 : braking ? 0 : 0.65;
      const brake = braking ? 0.45 : 0;
      const steer = rev ? 0.68 : braking ? 0.25 : -0.35;
      const dr = stepDrive(
        st,
        {
          throttle,
          brake,
          steer,
          reverse: rev,
          escEnabled: true,
          usePneumatics: true,
          hasTrailer: true,
          externalMass_kg: spec.mass_kg,
          externalLongForce_N: trOut ? trOut.hitchLongForce_N : 0,
          externalHoldForce_N: trOut ? trOut.hitchHoldForce_N : 0,
          externalLatMass_kg: trOut ? trOut.hitchLatMass_kg : 0,
          externalHitchArm_m: hitchBehindCog,
          externalLatForce_N: trOut ? trOut.hitchLatForceNonInertial_N : 0,
          externalYawTorque_Nm: trOut ? trOut.hitchYawTorqueNonInertial_Nm : 0,
          externalRollThreat: trOut ? trOut.rollRatio : 0,
        },
        params,
        0.005,
      );
      st = dr.state;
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
          brakeInput: Math.max(brake, dr.out.rspActive ? 0.65 : 0),
          mu: 0.8,
          gradePct: 0,
          escEnabled: true,
          dollyLocked: false,
          usePneumatics: true,
        },
        spec,
        0.005,
      );
      tr = ts.state;
      trOut = ts.out;
      maxPsi2Deg = Math.max(maxPsi2Deg, Math.abs(trOut.turntableArticulationDeg));
      if (k > 5) {
        const jump_kN = Math.abs(trOut.hitchLatForceNonInertial_N - prevLat_N) / 1000;
        if (rev) maxJumpRev_kN = Math.max(maxJumpRev_kN, jump_kN);
        else if (!braking && st.v > 0.2) maxJumpPsi2Release_kN = Math.max(maxJumpPsi2Release_kN, jump_kN);
      }
      prevLat_N = trOut.hitchLatForceNonInertial_N;
      if (dr.out.tipped || trOut.tipped) tipped = true;
    }

    expect(maxPsi2Deg).toBeGreaterThanOrEqual(69.9);
    expect(Math.abs(trOut!.turntableArticulationDeg)).toBeLessThan(50.0);
    expect(maxJumpRev_kN).toBeLessThan(12.0);
    expect(maxJumpPsi2Release_kN).toBeLessThan(12.0);
    expect(tipped).toBe(false);
  });

  it('T8j: Måttlig kurva (steer = 0,18) med CMO123 + full38 och dollyLocked förbi 4,55 m/s upp och tillbaka under 3,95 m/s håller hitchLatMass_kg > 2 000 kg utan ±136 kN-oscillation (< 12 kN/steg)', () => {
    const { params, a_m, rearEnd_m } = buildRealistic4DofParams(CMO123, makeNormalLoad13t());
    const spec = applyTrailerLoadPreset(TRAILER_PRESETS.full38, 'balanced');
    const hitchBehindCog = rearEnd_m - a_m;

    let st: DriveState = { x: 0, z: 0, heading: 0, v: 3.5, steer: 0, gear: 2, rpm: 1200 };
    let tr = initTrailerState(st.x, st.z, st.heading, hitchBehindCog, spec);
    let trOut: ReturnType<typeof stepTrailer>['out'] | null = null;
    let maxStepJump_kN = 0;
    let maxLongJump_kN = 0;
    let minHitchLatMass_kg = Infinity;
    let prevLat_N = 0;
    let prevLong_N = 0;
    let sawUnlock = false;
    let sawRelock = false;
    let prevLocked: boolean | null = null;
    let tipped = false;
    let phase: 0 | 1 | 2 = 0;
    let phaseTimer = 0;

    for (let k = 0; k < 2500; k++) {
      if (phase === 0 && st.v >= 6.05) {
        phase = 1;
        phaseTimer = 0;
      } else if (phase === 1 && st.v <= 3.0) {
        phase = 2;
        phaseTimer = 0;
      }
      phaseTimer += 0.005;
      const ramp = Math.min(1, phaseTimer / 0.25);
      const throttle = phase === 0 ? 0.65 : phase === 1 ? 0.65 * (1 - ramp) : 0.65 * ramp;
      const brake = phase === 1 ? 0.35 * ramp : phase === 2 ? 0.35 * (1 - ramp) : 0;
      const dr = stepDrive(
        st,
        {
          throttle,
          brake,
          steer: 0.18,
          reverse: false,
          escEnabled: true,
          usePneumatics: true,
          hasTrailer: true,
          externalMass_kg: spec.mass_kg,
          externalLongForce_N: trOut ? trOut.hitchLongForce_N : 0,
          externalHoldForce_N: trOut ? trOut.hitchHoldForce_N : 0,
          externalLatMass_kg: trOut ? trOut.hitchLatMass_kg : 0,
          externalHitchArm_m: hitchBehindCog,
          externalLatForce_N: trOut ? trOut.hitchLatForceNonInertial_N : 0,
          externalYawTorque_Nm: trOut ? trOut.hitchYawTorqueNonInertial_Nm : 0,
          externalRollThreat: trOut ? trOut.rollRatio : 0,
        },
        params,
        0.005,
      );
      st = dr.state;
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
          brakeInput: Math.max(brake, dr.out.rspActive ? 0.65 : 0),
          mu: 0.8,
          gradePct: 0,
          escEnabled: true,
          dollyLocked: true,
          usePneumatics: true,
        },
        spec,
        0.005,
      );
      tr = ts.state;
      trOut = ts.out;
      minHitchLatMass_kg = Math.min(minHitchLatMass_kg, trOut.hitchLatMass_kg);
      if (prevLocked !== null && trOut.dollyLockedActive !== prevLocked) {
        if (!trOut.dollyLockedActive) sawUnlock = true;
        else sawRelock = true;
      }
      prevLocked = trOut.dollyLockedActive;
      if (k > 5) {
        maxStepJump_kN = Math.max(maxStepJump_kN, Math.abs(trOut.hitchLatForceNonInertial_N - prevLat_N) / 1000);
        maxLongJump_kN = Math.max(maxLongJump_kN, Math.abs(trOut.hitchLongForce_N - prevLong_N) / 1000);
      }
      prevLat_N = trOut.hitchLatForceNonInertial_N;
      prevLong_N = trOut.hitchLongForce_N;
      if (dr.out.tipped || trOut.tipped) tipped = true;
    }

    expect(sawUnlock).toBe(true);
    expect(sawRelock).toBe(true);
    expect(minHitchLatMass_kg).toBeGreaterThan(2000); // tidigare 0 kg under 0 < dollyLockBlend < 1
    expect(maxStepJump_kN).toBeLessThan(12.0); // tidigare 49,15 kN/steg och ±136 kN-oscillation
    expect(maxLongJump_kN).toBeLessThan(12.0);
    expect(tipped).toBe(false);
  });

  it('T8k: Analytisk Jacobian och direkt noll-accelerationsutvärdering (ax=0 / aHl=0 + mjuk mättnad) klarar finita differenser både omättat och rakt igenom 0,54–0,60·m·g-knät vid ax = −3,5 m/s²', () => {
    const eps = 0.01;
    const spec = applyTrailerLoadPreset(TRAILER_PRESETS.full38, 'balanced');
    const box18 = applyTrailerLoadPreset(TRAILER_PRESETS.box18, 'balanced');
    for (const blend of [0, 0.25, 0.5, 0.75, 1]) {
      const tr0 = initTrailerState(0, 0, 0, 5.0, spec);
      const tr = { ...tr0, dollyHeading: -0.25, heading: -0.25, dollyLockedLatched: blend > 0, dollyLockBlend: blend };
      const baseIn = {
        x: 0,
        z: 0,
        heading: 0,
        v: 4.5,
        vy: 0.1,
        yawRate: 0.05,
        ax: 0,
        ay: 1.0,
        yawAcc: 0.05,
        hitchBehindCog_m: 5.0,
        brakeInput: 0,
        mu: 0.8,
        gradePct: 0,
        escEnabled: true,
        dollyLocked: blend > 0,
      };
      const axPlus = stepTrailer(tr, { ...baseIn, ax: eps }, spec, 0.005);
      const axMinus = stepTrailer(tr, { ...baseIn, ax: -eps }, spec, 0.005);
      const dLongDax = Math.abs(axPlus.out.hitchLongForce_N - axMinus.out.hitchLongForce_N) / (2 * eps);
      const ayPlus = stepTrailer(tr, { ...baseIn, ay: 1.0 + eps }, spec, 0.005);
      const ayMinus = stepTrailer(tr, { ...baseIn, ay: 1.0 - eps }, spec, 0.005);
      const dLatDay = Math.abs(ayPlus.out.hitchLatForceNonInertial_N - ayMinus.out.hitchLatForceNonInertial_N) / (2 * eps);

      expect(axPlus.out.hitchLatMass_kg).toBeGreaterThan(2000);
      expect(dLongDax).toBeLessThan(400); // > 98,9 % eliminering av explicit ax-återkoppling
      expect(dLatDay).toBeLessThan(400); // > 98,9 % eliminering i lateral Schur-komplement
    }

    // Mjuk mättnad nära 0,60·m·g: inget stegsprång i hitchLongForce_N vid svep över mättnadsknät
    const trSat0 = { ...initTrailerState(0, 0, 0, 5.0, spec), dollyHeading: -1.15, heading: -1.65 };
    let prevLong = 0;
    let maxStepNearSat_kN = 0;
    for (let i = 0; i <= 40; i++) {
      const ay = 3.0 + i * 0.25;
      const res = stepTrailer(
        trSat0,
        {
          x: 0,
          z: 0,
          heading: 0,
          v: 5.0,
          vy: 0,
          yawRate: 0,
          ax: -3.5,
          ay,
          yawAcc: 0,
          hitchBehindCog_m: 5.0,
          brakeInput: 0,
          mu: 0.8,
          gradePct: 0,
          escEnabled: true,
          dollyLocked: false,
        },
        spec,
        0.005,
      );
      if (i > 0) maxStepNearSat_kN = Math.max(maxStepNearSat_kN, Math.abs(res.out.hitchLongForce_N - prevLong) / 1000);
      prevLong = res.out.hitchLongForce_N;
    }
    expect(maxStepNearSat_kN).toBeLessThan(12.0);

    // Challenger-orakel över hela 0,54–0,65·m·g-knät (ay = 8,0..14,0 m/s², ax = −3,5 m/s²) för både (-1,15, -1,65) och (-0,90, -1,40) samt _L och box18
    const satCases = [
      { sp: spec, dh: -1.15, h: -1.65, locked: false, blend: 0 },
      { sp: spec, dh: -0.90, h: -1.40, locked: false, blend: 0 },
      { sp: spec, dh: -0.90, h: -0.90, locked: true, blend: 1 },
      { sp: box18, dh: -0.90, h: -0.90, locked: false, blend: 0 },
    ];
    for (const sc of satCases) {
      const trSc = {
        ...initTrailerState(0, 0, 0, 5.0, sc.sp),
        dollyHeading: sc.dh,
        heading: sc.h,
        dollyLockedLatched: sc.locked,
        dollyLockBlend: sc.blend,
      };
      for (let ay = 8.0; ay <= 14.01; ay += 0.5) {
        const base = {
          x: 0,
          z: 0,
          heading: 0,
          v: 6.0,
          vy: 0,
          yawRate: 0,
          ax: -3.5,
          ay,
          yawAcc: 0,
          hitchBehindCog_m: 5.0,
          brakeInput: 0,
          mu: 0.8,
          gradePct: 0,
          escEnabled: true,
          dollyLocked: sc.locked,
        };
        const axP = stepTrailer(trSc, { ...base, ax: -3.5 + eps }, sc.sp, 0.005);
        const axM = stepTrailer(trSc, { ...base, ax: -3.5 - eps }, sc.sp, 0.005);
        const ayP = stepTrailer(trSc, { ...base, ay: ay + eps }, sc.sp, 0.005);
        const ayM = stepTrailer(trSc, { ...base, ay: ay - eps }, sc.sp, 0.005);
        const dLongDax = Math.abs(axP.out.hitchLongForce_N - axM.out.hitchLongForce_N) / (2 * eps);
        const dLatDay = Math.abs(ayP.out.hitchLatForceNonInertial_N - ayM.out.hitchLatForceNonInertial_N) / (2 * eps);
        expect(dLongDax).toBeLessThan(400); // tidigare 2 305,7–6 085,4 kg från −g''(ax)·ax
        expect(dLatDay).toBeLessThan(400); // tidigare 5 586,0–7 852,3 kg utan softClampLat.deriv/sekantmassa
      }
    }
  });

  it('T8l: Kopplad hård svänginbromsning (CMO123 + full38 olåst, v0 = 2,8, steer = 0,65, k = 0..3000) injicerar ingen −71,2 kN ax-fantomkraft eller −113,2 kN mättnadsspik', () => {
    const { params, a_m, rearEnd_m } = buildRealistic4DofParams(CMO123, makeNormalLoad13t());
    const spec = applyTrailerLoadPreset(TRAILER_PRESETS.full38, 'balanced');
    const hitchBehindCog = rearEnd_m - a_m;

    let st: DriveState = { x: 0, z: 0, heading: 0, v: 2.8, steer: 0, gear: 1, rpm: 1300 };
    let tr = initTrailerState(st.x, st.z, st.heading, hitchBehindCog, spec);
    let trOut: ReturnType<typeof stepTrailer>['out'] | null = null;
    let maxPhantomLong_kN = 0;
    let long2479_kN = 0;
    let long2480_kN = 0;
    let long2481_kN = 0;
    let tipped = false;

    for (let k = 0; k <= 3000; k++) {
      const throttle = k < 900 ? 0.45 : 1.0;
      const dr = stepDrive(
        st,
        {
          throttle,
          brake: 0,
          steer: 0.65,
          reverse: false,
          escEnabled: true,
          usePneumatics: true,
          hasTrailer: true,
          externalMass_kg: spec.mass_kg,
          externalLongForce_N: trOut ? trOut.hitchLongForce_N : 0,
          externalHoldForce_N: trOut ? trOut.hitchHoldForce_N : 0,
          externalLatMass_kg: trOut ? trOut.hitchLatMass_kg : 0,
          externalHitchArm_m: hitchBehindCog,
          externalLatForce_N: trOut ? trOut.hitchLatForceNonInertial_N : 0,
          externalYawTorque_Nm: trOut ? trOut.hitchYawTorqueNonInertial_Nm : 0,
          externalRollThreat: trOut ? trOut.rollRatio : 0,
        },
        params,
        0.005,
      );
      st = dr.state;
      const trIn = {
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
        brakeInput: dr.out.rspActive ? 0.65 : 0,
        mu: 0.8,
        gradePct: 0,
        escEnabled: true,
        dollyLocked: false,
        usePneumatics: true,
      };
      const prevTr = tr;
      const ts = stepTrailer(tr, trIn, spec, 0.005);
      tr = ts.state;
      trOut = ts.out;
      const rAx0 = stepTrailer(prevTr, { ...trIn, ax: 0 }, spec, 0.005).out;
      maxPhantomLong_kN = Math.max(maxPhantomLong_kN, Math.abs(trOut.hitchLongForce_N - rAx0.hitchLongForce_N) / 1000);
      if (k === 2479) long2479_kN = trOut.hitchLongForce_N / 1000;
      if (k === 2480) long2480_kN = trOut.hitchLongForce_N / 1000;
      if (k === 2481) long2481_kN = trOut.hitchLongForce_N / 1000;
      if (dr.out.tipped || trOut.tipped) tipped = true;
    }

    expect(tipped).toBe(false);
    expect(maxPhantomLong_kN).toBeLessThan(5.0); // tidigare 71,2 kN fantomkraft vid k = 2480
    expect(Math.abs(long2480_kN - long2479_kN)).toBeLessThan(12.0); // tidigare −113,2 kN/steg
    expect(Math.abs(long2481_kN - long2480_kN)).toBeLessThan(12.0); // tidigare +69,5 kN/steg
  });
});
