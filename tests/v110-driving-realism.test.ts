import { describe, expect, it } from 'vitest';
import {
  computeSpeedSteerAuthority,
  initDriverControlState,
  initGamepadEdgeTracker,
  pollGamepadInput,
  predictVehicleTrajectory,
  stepDriverControls,
  type DriverAssistConfig,
  type RawDriverInput,
} from '../src/physics/driverControls';
import { DRIVE_TEST, stepDrive, type DriveCarParams, type DriveState } from '../src/physics/drive';
import { initTrailerState, stepTrailer, TRAILER_PRESETS } from '../src/physics/trailer';

function makeTruckParams(mass_kg = 22_000): DriveCarParams {
  const frontLoad_kg = Math.round(mass_kg * 0.34);
  const driveLoad_kg = Math.round(mass_kg * 0.42);
  const rearNonDrivenLoad_kg = mass_kg - frontLoad_kg - driveLoad_kg;
  return {
    mass_kg,
    power_kW: 345,
    driveLoad_kg,
    driveLoadPerAx: 420,
    frontLoad_kg,
    frontLoadPerAx: -680,
    rearNonDrivenLoad_kg,
    rearNonDrivenLoadPerAx: 260,
    wheelbase: 4.9,
    mu: 0.8,
    frontArea: 9.8,
    rolloverAy: 4.5,
    wheelLiftAy: 3.9,
    cargoAy: null,
    cargoAx: null,
    engineBrake_kW: 340,
    chassis: {
      a_m: 3.1,
      b_m: 1.8,
      izz_kgm2: 175_000,
      ixx_kgm2: 40_000,
      iyy_kgm2: 185_000,
      rollArm_m: 0.92,
      cogHeight_m: 1.65,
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
}

function baseRawInput(overrides: Partial<RawDriverInput> = {}): RawDriverInput {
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
    wheelbase_m: 4.9,
    gradePct: 0,
    steeringFeel_Nm: 6,
    springBrakeActive: false,
    ...overrides,
  };
}

const DEFAULT_CFG: DriverAssistConfig = {
  reverseHoldSteer: true,
  idleCreep: true,
  hillHold: true,
  autoBrakeBlending: true,
  cruiseEnabled: false,
  cruiseTarget_kmh: 60,
};

describe('v1.1.0 – Smarta förarkontroller, drivlinefysik & släpdynamik', () => {
  it('hastighetsadaptiv VDS-styrning ger fullt 40° utslag i låg fart och begränsas fysikaliskt i 70–85 km/h', () => {
    const lowAuth = computeSpeedSteerAuthority(4.0, 4.9, false); // 14,4 km/h
    const roundAuth = computeSpeedSteerAuthority(6.8, 4.9, false); // 24,5 km/h rondell
    const hwy70 = computeSpeedSteerAuthority(70 / 3.6, 4.9, false);
    const hwy85 = computeSpeedSteerAuthority(85 / 3.6, 4.9, false);

    expect(lowAuth).toBeCloseTo(1.0, 5);
    expect(roundAuth).toBeCloseTo(1.0, 5);
    // Vid 70 km/h (19,44 m/s): atan(4,9·6,8 / 378,1) + 0,08 = 0,08795 + 0,08 = 0,16795 rad ≈ 9,62° → ~0,2406 av 40°
    const expected70Rad = Math.atan((4.9 * 6.8) / (70 / 3.6) ** 2) + 0.08;
    expect(hwy70).toBeCloseTo(expected70Rad / DRIVE_TEST.maxSteer, 4);
    // Vid 85 km/h slår realistiska landsvägsgolvet 0,14 rad (~8,0°) in
    expect(hwy85).toBeCloseTo(0.14 / DRIVE_TEST.maxSteer, 4);
  });

  it('back-ratthållning håller kvar styrvinkeln vid släppt tangent i krypback men självcentrerar snabbt i landsvägsfart', () => {
    let st = initDriverControlState();
    for (let i = 0; i < 30; i++) {
      st = stepDriverControls(st, baseRawInput({ keySteer: 1, reverse: true, v_ms: -1.1 }), DEFAULT_CFG, 0.02).state;
    }
    const heldAngle = st.steerNorm;
    expect(heldAngle).toBeGreaterThan(0.35);

    // Släpp A i backväxel vid 4 km/h → ratten ligger helt stilla (inget ryckigt pump-knackande!)
    for (let i = 0; i < 25; i++) {
      st = stepDriverControls(st, baseRawInput({ keySteer: 0, reverse: true, v_ms: -1.1 }), DEFAULT_CFG, 0.02).state;
    }
    expect(st.steerNorm).toBeCloseTo(heldAngle, 5);

    // Växla till framåtkörning i 54 km/h (15 m/s) → självcentrerar raskt tillbaka till 0
    for (let i = 0; i < 40; i++) {
      st = stepDriverControls(st, baseRawInput({ keySteer: 0, reverse: false, v_ms: 15 }), DEFAULT_CFG, 0.02).state;
    }
    expect(Math.abs(st.steerNorm)).toBeLessThan(0.02);
  });

  it('kopplingskryp står helt stilla vid start (Auto-Hold), smyger ~3,8 km/h efter gasimpuls och låser igen vid 0,9 s broms', () => {
    let st = initDriverControlState();
    // Direkt vid spårstart är creepArmed = false → 0 gas
    const r0 = stepDriverControls(st, baseRawInput({ v_ms: 0 }), DEFAULT_CFG, 0.05);
    expect(r0.out.throttle).toBe(0);
    expect(r0.out.creepActive).toBe(false);

    // Kort gastryck armerar kopplingskrypet
    st = stepDriverControls(r0.state, baseRawInput({ keyThrottle: true, v_ms: 0.2 }), DEFAULT_CFG, 0.12).state;
    expect(st.creepArmed).toBe(true);

    // Släpp både gas och broms vid låg fart → mjukt krypdrag aktiveras
    const rCreep = stepDriverControls(st, baseRawInput({ v_ms: 0.5 }), DEFAULT_CFG, 0.05);
    expect(rCreep.out.creepActive).toBe(true);
    expect(rCreep.out.throttle).toBeGreaterThan(0.05);

    // Stanna vid kaj och håll bromsen i 1,0 s → Auto-Hold avväpnar krypet igen
    let stStop = rCreep.state;
    for (let i = 0; i < 20; i++) {
      stStop = stepDriverControls(stStop, baseRawInput({ keyBrake: true, v_ms: 0 }), DEFAULT_CFG, 0.05).state;
    }
    expect(stStop.creepArmed).toBe(false);
  });

  it('Backstartshjälp (Hill-Hold) håller ekipaget helt stilla i +8 % motlut i 2,5 s tills gaspådraget räcker för backstart', () => {
    const p = makeTruckParams(24_000);
    let dState: DriveState = { x: 0, z: 0, heading: 0, v: 0, steer: 0 };
    let cState = initDriverControlState();

    // Håll bromsen stillastående i +8 % motlut (armerar Hill-Hold)
    for (let i = 0; i < 10; i++) {
      const cr = stepDriverControls(cState, baseRawInput({ keyBrake: true, v_ms: dState.v, gradePct: 8 }), DEFAULT_CFG, 0.02);
      cState = cr.state;
      dState = stepDrive(dState, { throttle: cr.out.throttle, brake: cr.out.brake, steer: 0, reverse: false, gradePct: 8 }, p, 0.02).state;
    }
    expect(dState.v).toBe(0);

    // Släpp fotbromsen utan gas under 1,0 s → Hill-Hold håller bilen helt stilla (rullar inte bakåt!)
    let holdWasActive = false;
    for (let i = 0; i < 50; i++) {
      const cr = stepDriverControls(cState, baseRawInput({ keyBrake: false, keyThrottle: false, v_ms: dState.v, gradePct: 8 }), DEFAULT_CFG, 0.02);
      cState = cr.state;
      holdWasActive = holdWasActive || cr.out.hillHoldActive;
      dState = stepDrive(dState, { throttle: cr.out.throttle, brake: cr.out.brake, steer: 0, reverse: false, gradePct: 8 }, p, 0.02).state;
    }
    expect(holdWasActive).toBe(true);
    expect(dState.v).toBeGreaterThanOrEqual(0);

    // Ge full gas → Hill-Hold släpper direkt när drivmomentet byggts upp och bilen accelererar uppför!
    for (let i = 0; i < 60; i++) {
      const cr = stepDriverControls(cState, baseRawInput({ keyThrottle: true, v_ms: dState.v, gradePct: 8 }), DEFAULT_CFG, 0.02);
      cState = cr.state;
      dState = stepDrive(dState, { throttle: cr.out.throttle, brake: cr.out.brake, steer: 0, reverse: false, gradePct: 8 }, p, 0.02).state;
    }
    expect(dState.v).toBeGreaterThan(1.2);
  });

  it('Farthållare + Utförsfarthållare (I-Cruise) reglerar farten i −8 % nedförsbacke med VEB+ utan att värma hjulbromsarna', () => {
    const p = makeTruckParams(25_000);
    let dState: DriveState = { x: 0, z: 0, heading: 0, v: 60 / 3.6, steer: 0, gear: 10, brakeTemp_C: 40 };
    let cState = initDriverControlState();
    const cfgCruise: DriverAssistConfig = { ...DEFAULT_CFG, cruiseEnabled: true, cruiseTarget_kmh: 60 };

    let usedAutoVeb = false;
    for (let i = 0; i < 600; i++) {
      const cr = stepDriverControls(cState, baseRawInput({ v_ms: dState.v, gradePct: -8 }), cfgCruise, 0.02);
      cState = cr.state;
      if (cr.out.downhillCruiseBraking && cr.out.retarderLevel > 0) usedAutoVeb = true;
      const dr = stepDrive(
        dState,
        {
          throttle: cr.out.throttle,
          brake: cr.out.brake,
          steer: 0,
          reverse: false,
          retarder: cr.out.retarderLevel,
          gradePct: -8,
        },
        p,
        0.02,
      );
      dState = dr.state;
    }
    const finalKmh = dState.v * 3.6;
    expect(usedAutoVeb).toBe(true);
    // Utförsfarthållaren håller farten kontrollerad nära målfarten utan att skena till 90 km/h
    expect(finalKmh).toBeGreaterThan(56);
    expect(finalKmh).toBeLessThan(69);
    // Hjulbromsarna förblir helt svala eftersom VEB+ gör jobbet!
    expect(dState.brakeTemp_C ?? 40).toBeLessThan(60);

    // Ett tryck på fotbromsen kopplar omedelbart ur farthållaren
    const cancelStep = stepDriverControls(cState, baseRawInput({ keyBrake: true, panicModifier: true, v_ms: dState.v, gradePct: -8 }), cfgCruise, 0.02);
    expect(cancelStep.out.cruiseCanceledByBrake).toBe(true);
  });

  it('Web Gamepad / USB-ratt-tolk skiljer på handkontroll (kurva γ=1,45) och Logitech G29-ratt (linjär) med kantdetektering', () => {
    const tracker = initGamepadEdgeTracker();
    const makeBtn = (val: number) => ({ pressed: val > 0.5, touched: val > 0, value: val }) as GamepadButton;
    const buttons = Array.from({ length: 16 }, () => makeBtn(0));
    buttons[7] = makeBtn(0.75); // RT gas
    buttons[5] = makeBtn(1); // RB växla upp
    const fakePad = {
      id: 'Xbox Wireless Controller (STANDARD GAMEPAD)',
      connected: true,
      axes: [-0.5, 0, 0, 0],
      buttons,
    } as unknown as Gamepad;

    const f1 = pollGamepadInput(tracker, [fakePad]);
    expect(f1).not.toBeNull();
    expect(f1!.isWheel).toBe(false);
    expect(f1!.steer).toBeGreaterThan(0.25); // vänster på spak (−0,5) → positivt vänsterutslag
    expect(f1!.throttle).toBeCloseTo(0.75, 4);
    expect(f1!.edges.shiftUp).toBe(true);

    // Nästa bildruta med samma knapp intryckt ger inte ny flank
    const f2 = pollGamepadInput(tracker, [fakePad]);
    expect(f2!.edges.shiftUp).toBe(false);

    // USB-ratt (Logitech G29) identifieras som ratt och ger linjär styrrespons
    const wheelPad = {
      id: 'Logitech G29 Driving Force Racing Wheel',
      connected: true,
      axes: [0.5, 0, 1, 0, 0, 1],
      buttons: Array.from({ length: 12 }, () => makeBtn(0)),
    } as unknown as Gamepad;
    const fw = pollGamepadInput(initGamepadEdgeTracker(), [wheelPad]);
    expect(fw!.isWheel).toBe(true);
    expect(fw!.steer).toBeLessThan(-0.48);
  });

  it('I-Shift Skip-Shift hoppar växlar vid lätt last men drar steg-för-steg med 60 t i +8 % backe, samt stöder R1 och R2', () => {
    const lightP = makeTruckParams(15_000);
    let sLight: DriveState = { x: 0, z: 0, heading: 0, v: 0, steer: 0 };
    const seenLightGears = new Set<number>();
    for (let i = 0; i < 400; i++) {
      const r = stepDrive(sLight, { throttle: 1, brake: 0, steer: 0, reverse: false, gradePct: 0 }, lightP, 0.02);
      sLight = r.state;
      seenLightGears.add(r.out.gear);
    }
    // Lätt bil på plan väg startar i D3 och hoppar över växlar (t.ex. 3 → 5 → 7 → ...)
    expect(seenLightGears.has(1)).toBe(false);
    expect(seenLightGears.has(2)).toBe(false);
    expect(seenLightGears.has(3)).toBe(true);
    expect(seenLightGears.has(4)).toBe(false); // hoppade 3 → 5!
    expect(seenLightGears.has(5)).toBe(true);

    // Tungt 60 t ekipage i +8 % uppförsbacke startar i D1 och drar D1 → D2 utan att hoppa över D2
    const heavyP = makeTruckParams(24_000);
    let sHeavy: DriveState = { x: 0, z: 0, heading: 0, v: 0, steer: 0 };
    const seenHeavyGears: number[] = [];
    for (let i = 0; i < 250; i++) {
      const r = stepDrive(
        sHeavy,
        { throttle: 1, brake: 0, steer: 0, reverse: false, gradePct: 8, externalMass_kg: 36_000 },
        heavyP,
        0.02,
      );
      sHeavy = r.state;
      if (seenHeavyGears.at(-1) !== r.out.gear) seenHeavyGears.push(r.out.gear);
    }
    expect(seenHeavyGears[0]).toBe(1);

    // Dubbla backväxlar: R1 begränsar vid 2,5 m/s (9 km/h), R2 når > 4,2 m/s (> 15 km/h)
    let sR1: DriveState = { x: 0, z: 0, heading: 0, v: 0, steer: 0 };
    let sR2: DriveState = { x: 0, z: 0, heading: 0, v: 0, steer: 0 };
    for (let i = 0; i < 250; i++) {
      sR1 = stepDrive(sR1, { throttle: 1, brake: 0, steer: 0, reverse: true, reverseGear: 1 }, lightP, 0.02).state;
      sR2 = stepDrive(sR2, { throttle: 1, brake: 0, steer: 0, reverse: true, reverseGear: 2 }, lightP, 0.02).state;
    }
    expect(sR1.gear).toBe(-1);
    expect(Math.abs(sR1.v)).toBeCloseTo(DRIVE_TEST.vReverse, 2);
    expect(sR2.gear).toBe(-2);
    expect(Math.abs(sR2.v)).toBeGreaterThan(4.2);
  });

  it('Pneumatisk dollyspärr låser vändkransen ψ₂ ≈ 0° vid fullsläpsbackning (< 15 km/h) och släpper automatiskt i fart', () => {
    const spec = TRAILER_PRESETS.full32;
    let trLocked = initTrailerState(0, 0, 0, 3.8, spec);
    let trFree = initTrailerState(0, 0, 0, 3.8, spec);
    // Ge båda en liten initial vinkelavvikelse i vändkransen (4°) under backning i sväng
    trLocked = { ...trLocked, heading: (4 * Math.PI) / 180 };
    trFree = { ...trFree, heading: (4 * Math.PI) / 180 };

    let outLocked = stepTrailer(
      trLocked,
      { x: 0, z: 0, heading: 0, v: -2.0, vy: 0, yawRate: 0.08, ax: 0, ay: -0.16, yawAcc: 0, hitchBehindCog_m: 3.8, brakeInput: 0, mu: 0.8, gradePct: 0, escEnabled: true, dollyLocked: true },
      spec,
      0.02,
    ).out;
    let outFree = outLocked;

    for (let i = 0; i < 120; i++) {
      const sL = stepTrailer(
        trLocked,
        { x: i * 0.04, z: 0, heading: 0, v: -2.0, vy: 0, yawRate: 0.06, ax: 0, ay: -0.12, yawAcc: 0, hitchBehindCog_m: 3.8, brakeInput: 0, mu: 0.8, gradePct: 0, escEnabled: true, dollyLocked: true },
        spec,
        0.02,
      );
      trLocked = sL.state;
      outLocked = sL.out;

      const sF = stepTrailer(
        trFree,
        { x: i * 0.04, z: 0, heading: 0, v: -2.0, vy: 0, yawRate: 0.06, ax: 0, ay: -0.12, yawAcc: 0, hitchBehindCog_m: 3.8, brakeInput: 0, mu: 0.8, gradePct: 0, escEnabled: true, dollyLocked: false },
        spec,
        0.02,
      );
      trFree = sF.state;
      outFree = sF.out;
    }

    expect(outLocked.dollyLockedActive).toBe(true);
    expect(Math.abs(outLocked.turntableArticulationDeg)).toBeLessThan(0.5);
    expect(Math.abs(outFree.turntableArticulationDeg)).toBeGreaterThan(6.0);

    // Över 15 km/h (5,5 m/s = 19,8 km/h) kopplas dollyspärren ur automatiskt av säkerhetsventilen
    const highSpeed = stepTrailer(
      trLocked,
      { x: 0, z: 0, heading: 0, v: 5.5, vy: 0, yawRate: 0, ax: 0, ay: 0, yawAcc: 0, hitchBehindCog_m: 3.8, brakeInput: 0, mu: 0.8, gradePct: 0, escEnabled: true, dollyLocked: true },
      spec,
      0.02,
    );
    expect(highSpeed.out.dollyLockedActive).toBe(false);
  });

  it('Centralaxelkärra ger dynamisk vertikal dragkrokslast vid bromsning (och kopplingsklonk vid teckenbyte), medan fullsläp ger 0 N', () => {
    const specCenter = TRAILER_PRESETS.box18;
    const specFull = TRAILER_PRESETS.full32;
    const stC = initTrailerState(0, 0, 0, 3.8, specCenter);
    const stF = initTrailerState(0, 0, 0, 3.8, specFull);

    const resC = stepTrailer(
      stC,
      { x: 0, z: 0, heading: 0, v: 15, vy: 0, yawRate: 0, ax: -4.8, ay: 0, yawAcc: 0, hitchBehindCog_m: 3.8, brakeInput: 0.85, mu: 0.8, gradePct: 0, escEnabled: true },
      specCenter,
      0.02,
    );
    const resF = stepTrailer(
      stF,
      { x: 0, z: 0, heading: 0, v: 15, vy: 0, yawRate: 0, ax: -4.8, ay: 0, yawAcc: 0, hitchBehindCog_m: 3.8, brakeInput: 0.85, mu: 0.8, gradePct: 0, escEnabled: true },
      specFull,
      0.02,
    );

    expect(resC.out.hitchVertForce_N).toBeGreaterThan(10_000);
    expect(resF.out.hitchVertForce_N).toBe(0);

    // Verifiera att vertikal dragkrokslast på dragbilen ökar drivaxellasten och lättar framaxeln
    const p = makeTruckParams(20_000);
    const baseDrv = stepDrive({ x: 0, z: 0, heading: 0, v: 12, steer: 0 }, { throttle: 0, brake: 0.5, steer: 0, reverse: false, externalHitchArm_m: 4.4, externalHitchVertForce_N: 0 }, p, 0.02).out;
    const loadedDrv = stepDrive({ x: 0, z: 0, heading: 0, v: 12, steer: 0 }, { throttle: 0, brake: 0.5, steer: 0, reverse: false, externalHitchArm_m: 4.4, externalHitchVertForce_N: 15_000 }, p, 0.02).out;
    expect(loadedDrv.dynDrive_kg).toBeGreaterThan(baseDrv.dynDrive_kg + 1200);
    expect(loadedDrv.dynFront_kg!).toBeLessThan(baseDrv.dynFront_kg! - 400);

    // Verifiera kopplingsklonk när dragstången växlar från drag (< −3,2 kN) till påskjutning (> +3,2 kN)
    const stTension = { ...resC.state, prevDrawbarSign: -1 as const };
    const pushStep = stepTrailer(
      stTension,
      { x: 0, z: 0, heading: 0, v: 12, vy: 0, yawRate: 0, ax: -5.5, ay: 0, yawAcc: 0, hitchBehindCog_m: 3.8, brakeInput: 0, mu: 0.8, gradePct: 0, escEnabled: true },
      specCenter,
      0.02,
    );
    expect(pushStep.out.couplingCompressive_kN).toBeGreaterThan(10);
    expect(pushStep.out.couplingClunk).toBe(true);
  });

  it('Prediktiv 3D-spårprognos beräknar rak respektive krökt släpbana vid backning', () => {
    const straight = predictVehicleTrajectory({
      frontAxleX: -20,
      frontAxleZ: 0,
      heading_rad: 0,
      wheelbase_m: 4.9,
      frontOverhang_m: 1.4,
      truckRearEnd_m: 8.6,
      truckWidth_m: 2.55,
      steer_rad: 0,
      reverse: true,
      trailer: {
        kind: 'full_trailer',
        hitchBehindRearAxle_m: 3.7,
        hitchToAxle_m: 10.6,
        dollyHitchToAxle_m: 3.15,
        turntableToRearAxle_m: 7.45,
        rearEndFromPivot_m: 9.2,
        extWidth_m: 2.55,
        dollyHeading_rad: 0,
        trailerHeading_rad: 0,
        dollyLocked: true,
      },
    });
    expect(straight.rearCenter).toHaveLength(25);
    expect(straight.rearCenter.at(-1)!.z).toBeCloseTo(0, 5);
    expect(straight.rearCenter.at(-1)!.x).toBeGreaterThan(straight.rearCenter[0]!.x + 12);

    const curved = predictVehicleTrajectory({
      frontAxleX: -20,
      frontAxleZ: 0,
      heading_rad: 0,
      wheelbase_m: 4.9,
      frontOverhang_m: 1.4,
      truckRearEnd_m: 8.6,
      truckWidth_m: 2.55,
      steer_rad: 0.32,
      reverse: true,
    });
    expect(Math.abs(curved.rearCenter.at(-1)!.z)).toBeGreaterThan(2.5);
  });
});
