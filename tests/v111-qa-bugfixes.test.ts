// @vitest-environment jsdom
import { renderToStaticMarkup } from 'react-dom/server';
import { createElement } from 'react';
import { beforeAll, describe, expect, it } from 'vitest';

beforeAll(() => {
  const grad = { addColorStop: () => undefined };
  const ctxStub = new Proxy(
    {
      createImageData: (w: number, h: number) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }),
      getImageData: (x: number, y: number, w: number, h: number) => ({
        x,
        y,
        width: w,
        height: h,
        data: new Uint8ClampedArray(Math.max(1, w * h * 4)),
      }),
      createLinearGradient: () => grad,
      createRadialGradient: () => grad,
      measureText: (t: string) => ({ width: t.length * 8 }),
    },
    {
      get(target, prop) {
        if (prop in target) return target[prop as keyof typeof target];
        return () => undefined;
      },
      set() {
        return true;
      },
    },
  );
  HTMLCanvasElement.prototype.getContext = (() => ctxStub) as unknown as typeof HTMLCanvasElement.prototype.getContext;
});
import { analyze } from '../src/analysis';
import { calibrate, type Measurement } from '../src/calibration/calibration';
import { cargoSpaceOf, makePallet } from '../src/cargo/scenario';
import { initDrivingTests, stepDrivingTests, TRAILER_DOCK_ZONE } from '../src/game/drivingTests';
import { MISSIONS, missionState } from '../src/game/missions';
import {
  initDriverControlState,
  predictVehicleTrajectory,
  stepDriverControls,
  type DriverAssistConfig,
  type RawDriverInput,
} from '../src/physics/driverControls';
import { FORKLIFT_SPECS, forkLoadWorldPos, initForkliftState } from '../src/physics/forklift';
import { lashingPlan } from '../src/physics/lashing';
import { securingAnalysis } from '../src/physics/securing';
import { analyzeEkipage } from '../src/trailerUnit';
import { unloadingPlan } from '../src/unloading';
import { hudItems } from '../src/ui/components/limits';
import { PrintLoadSheet } from '../src/ui/components/PrintLoadSheet';
import {
  buildDrivableForklift,
  buildPallet,
  buildTruck,
  Cache,
  disposeTruckModel,
  truckGeometry,
} from '../src/ui/three/models';
import { CMO123 } from '../src/vehicles/profiles/CMO123';
import { EAO533 } from '../src/vehicles/profiles/EAO533';

function makeRaw(overrides: Partial<RawDriverInput> = {}): RawDriverInput {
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

const ASSIST_CFG: DriverAssistConfig = {
  reverseHoldSteer: true,
  idleCreep: true,
  hillHold: true,
  autoBrakeBlending: true,
  cruiseEnabled: false,
  cruiseTarget_kmh: 60,
};

describe('v1.1.1 – QA-regressionstester för samtliga verifierade buggar', () => {
  it('1. 3D-cylindrar (COIL, DRUM, ROLL_LY) har rätt radie, axelorientering och klossplacering längs X vid rollAxis="v"', () => {
    const cache = new Cache();
    const coil = { ...makePallet('COIL', 2400, 1.0, 0.75, 'Stålcoil'), wedgeHeight_mm: 140 };
    expect(coil.rollAxis).toBe('v');
    const grp = buildPallet(coil, cache);
    const rollPivot = grp.userData.rollPivot;
    expect(rollPivot).toBeDefined();
    // Stålcoil Ø 1,20 m (radie 0,60 m) får inte krympas till 0,44 m: rollPivot.y = R = 0,59 m
    expect(rollPivot.position.y).toBeCloseTo(0.59, 3);
    const cylGroup = rollPivot.children[0]!;
    // Cylinderaxeln ligger tvärs flaket (Z), dvs. CylinderGeometry (Y) är roterad π/2 kring X
    expect(cylGroup.rotation.x).toBeCloseTo(Math.PI / 2, 5);
    expect(cylGroup.rotation.z).toBeCloseTo(0, 5);

    // Klossarna ska sitta framför och bakom cylindern (±X), inte på sidorna
    const wedgeMeshes = grp.children.filter((c) => c !== rollPivot && Math.abs(c.position.x) > 0.25);
    expect(wedgeMeshes.length).toBe(4);

    // Om rollAxis sätts till 'u' (axel längs X → rullar i sidled längs Z) vänds cylinderaxeln längs X
    const latCoil = { ...coil, rollAxis: 'u' as const };
    const grpLat = buildPallet(latCoil, cache);
    const cylLat = grpLat.userData.rollPivot.children[0]!;
    expect(cylLat.rotation.z).toBeCloseTo(Math.PI / 2, 5);
    cache.dispose();
  });

  it('2. Motviktstruckens fysikaliska gaffelcentrum (forkLoadOffset_m) stämmer på millimetern med 3D-modellens carriedAnchor', () => {
    const cache = new Cache();
    const fl = buildDrivableForklift('counterbalance', cache);
    expect(fl.carriedAnchor.position.x).toBeCloseTo(-FORKLIFT_SPECS.counterbalance.forkLoadOffset_m, 3);
    const st = initForkliftState('counterbalance', 10, 1.25, 0, 0);
    const fw = forkLoadWorldPos(st);
    expect(fw.x).toBeCloseTo(10 - 1.66, 3);
    cache.dispose();
  });

  it('3. Körprov #12 (Släpbackning Kajport B) underkänner vändkransknäck ψ₂ > 65° på 2-leds fullsläp', () => {
    let dt = initDrivingTests();
    // Aktivera trailer_dock genom att backa mot Släpficka B3
    dt = stepDrivingTests(
      dt,
      {
        frontX: -18,
        frontZ: TRAILER_DOCK_ZONE.centerZ,
        rearX: TRAILER_DOCK_ZONE.entryX + 1.0,
        rearZ: TRAILER_DOCK_ZONE.centerZ,
        headingRad: 0,
        rearHeadingRad: 0,
        v: -1.5,
        ay: 0,
        rollDeg: 0,
        betaDeg: 0,
        brakeInput: 0,
        brakeTemp_C: 35,
        wheelLift: false,
        tipped: false,
        conesKnocked: 0,
        shiftedCount: 0,
        tippedCargoCount: 0,
        hasTrailer: true,
        articulationDeg: 8,
        turntableArticulationDeg: 10,
      },
      0.1,
    ).state;
    expect(dt.active?.kind).toBe('trailer_dock');

    // Liten dragstångsvinkel ψ₁ = 9°, men kraftig vändkransknäck ψ₂ = 68° (> 65°) → underkänns direkt!
    const res = stepDrivingTests(
      dt,
      {
        frontX: -16,
        frontZ: TRAILER_DOCK_ZONE.centerZ,
        rearX: TRAILER_DOCK_ZONE.entryX + 2.5,
        rearZ: TRAILER_DOCK_ZONE.centerZ,
        headingRad: 0,
        rearHeadingRad: 0.9,
        v: -1.2,
        ay: 0,
        rollDeg: 0,
        betaDeg: 0,
        brakeInput: 0,
        brakeTemp_C: 35,
        wheelLift: false,
        tipped: false,
        conesKnocked: 0,
        shiftedCount: 0,
        tippedCargoCount: 0,
        hasTrailer: true,
        articulationDeg: 9,
        turntableArticulationDeg: 68,
      },
      0.1,
    );
    expect(res.completed).not.toBeNull();
    expect(res.completed?.passed).toBe(false);
    expect(res.completed?.headline).toContain('Fällkniv');
  });

  it('4. Förarkontroller: touch-ratt släpper direkt i back, gamepad-drift blockerar ej A/D, B-hållning bryter CC och bromsblandning är stegfri', () => {
    // (a) Pekskärmens rattreglage fastnar inte i reverseHoldSteer när reglaget släpps
    let st = initDriverControlState();
    st = stepDriverControls(st, makeRaw({ touchSteerAnalog: 0.85, reverse: true, v_ms: -1.0 }), ASSIST_CFG, 0.02).state;
    expect(st.steerNorm).toBeCloseTo(0.85, 4);
    const released = stepDriverControls(st, makeRaw({ touchSteerAnalog: null, reverse: true, v_ms: -1.0 }), ASSIST_CFG, 0.02);
    expect(released.out.steer).toBe(0);

    // (b) Liten spakdrift på ansluten gamepad hindrar aldrig tangentbordsstyrning A/D
    const fakeDriftPad = {
      steer: 0.09,
      throttle: 0,
      brake: 0,
      isWheel: false,
      label: 'Handkontroll',
      edges: { shiftUp: false, shiftDown: false, toggleReverse: false, cycleVeb: false, toggleCruise: false, toggleDollyLock: false, cycleCam: false },
      stretchBrake: false,
    };
    let kbSt = initDriverControlState();
    for (let i = 0; i < 15; i++) {
      kbSt = stepDriverControls(kbSt, makeRaw({ keySteer: -1, gamepad: fakeDriftPad, v_ms: 5 }), ASSIST_CFG, 0.02).state;
    }
    expect(kbSt.steerNorm).toBeLessThan(-0.2);

    // (c) Hållen B (VEB+) stryper aktiv farthållares gaspådrag direkt och aktiverar retarder 100 %
    const ccCfg: DriverAssistConfig = { ...ASSIST_CFG, cruiseEnabled: true, cruiseTarget_kmh: 70 };
    const vebOverCc = stepDriverControls(
      initDriverControlState(),
      makeRaw({ v_ms: 55 / 3.6, touchRetarderHold: true }),
      ccCfg,
      0.05,
    );
    expect(vebOverCc.out.throttle).toBe(0);
    expect(vebOverCc.out.retarderLevel).toBeCloseTo(1.0, 5);

    // (d) Mjuk C¹-kontinuerlig bromsblandning runt rawBrake = 0,22 (inget +82 % bromshopp!)
    const b219 = stepDriverControls(
      { ...initDriverControlState(), brakeRamp: 0.219 },
      makeRaw({ v_ms: 15, gamepad: { ...fakeDriftPad, steer: 0, brake: 0.219 } }),
      ASSIST_CFG,
      0.001,
    ).out.brake;
    const b221 = stepDriverControls(
      { ...initDriverControlState(), brakeRamp: 0.221 },
      makeRaw({ v_ms: 15, gamepad: { ...fakeDriftPad, steer: 0, brake: 0.221 } }),
      ASSIST_CFG,
      0.001,
    ).out.brake;
    expect(b221 - b219).toBeGreaterThan(0);
    expect(b221 - b219).toBeLessThan(0.01);

    // (e) Förarmerad Hill-Hold vid start i +8 % motlut (hill_climb) håller bromsen direkt vid t = 0
    const armed = stepDriverControls(initDriverControlState(true), makeRaw({ v_ms: 0, gradePct: 8 }), ASSIST_CFG, 0.02);
    expect(armed.out.hillHoldActive).toBe(true);
    expect(armed.out.brake).toBeGreaterThan(0.5);
  });

  it('5. Låst dolly i 3D-spårprognos tillåter upp till 15° ψ₂ (samma som trailer.ts) och rätar upp skåpet lugnt', () => {
    const baseInp = {
      frontAxleX: -20,
      frontAxleZ: 0,
      heading_rad: 0,
      wheelbase_m: 4.9,
      frontOverhang_m: 1.4,
      truckRearEnd_m: 8.6,
      truckWidth_m: 2.55,
      steer_rad: 0.06,
      reverse: true,
      steps: 12,
      stepLength_m: 0.5,
    };
    const trBase = {
      kind: 'full_trailer' as const,
      hitchBehindRearAxle_m: 3.7,
      hitchToAxle_m: 10.6,
      dollyHitchToAxle_m: 3.15,
      turntableToRearAxle_m: 7.45,
      rearEndFromPivot_m: 9.2,
      extWidth_m: 2.55,
      dollyHeading_rad: 0,
      trailerHeading_rad: (13.5 * Math.PI) / 180,
    };
    const trajLocked = predictVehicleTrajectory({ ...baseInp, trailer: { ...trBase, dollyLocked: true } });
    const trajFree = predictVehicleTrajectory({ ...baseInp, trailer: { ...trBase, dollyLocked: false } });
    expect(trajLocked.willJackknife).toBe(false);
    // Vid 13,5° (mellan 12° och 15°) griper dollyspärren in och håller släpets bakkant närmare mittlinjen än olåst!
    expect(Math.abs(trajLocked.rearCenter.at(-1)!.z)).toBeLessThan(Math.abs(trajFree.rearCenter.at(-1)!.z));
  });

  it('6. Lastsäkringsmål i uppdrag larmar INTE om "rullande gods" när vanliga EUR-pallar saknar säkring', () => {
    const m = MISSIONS.find((x) => x.securing && x.cargo.every((c) => c.kind === 'EUR'))!;
    // Ställ en ensam EUR-pall mitt på flaket utan förstängning och med stf_daN = 0 så överfallssurrning inte täcker den
    const freeEur = { ...makePallet('EUR', 900, 2.5, 0.8, 'EUR-pall'), loaded: true };
    const mZeroStraps = { ...m, securing: { ...m.securing!, frictionId: 'none', maxStraps: 0, stf_daN: 0 } };
    const an = analyze(CMO123, [freeEur], { roadClass: m.roadClass, lifted: [], samples: 0 });
    const st = missionState(
      mZeroStraps,
      CMO123,
      [freeEur],
      an,
      unloadingPlan(CMO123, [freeEur], { roadClass: m.roadClass, lifted: [] }),
      [],
    );
    const secObj = st.objectives.find((o) => o.id === 'secured');
    expect(secObj?.done).toBe(false);
    expect(secObj?.detail).toContain('osäkrat');
    expect(secObj?.detail ?? '').not.toContain('rullande gods');
  });

  it('7. Kalibrering ignorerar tomma mätningar utan axelvärden och höjer aldrig tillförlitligheten falskt', () => {
    const emptyMeas: Measurement = {
      id: 'm-blank',
      vehicleId: 'EAO533',
      date: '2026-12-01',
      description: 'Tom rad',
      scaleType: 'axle_scale',
      uncertainty_kg: 50,
      lifted: [],
      axleReadings: { A1: null, A2: null, A3: null },
      items: [],
      notes: '',
    };
    const rep = calibrate(EAO533, [emptyMeas, emptyMeas, emptyMeas, emptyMeas]);
    expect(rep.reliability).toBe('ingen');
    expect(rep.comparisons).toHaveLength(0);
  });

  it('8. LiveStrip-etiketter (hudItems) skiljer på Dolly och Trippel på 5-axligt BK4-fullsläp', () => {
    const pack = analyzeEkipage({
      truck: CMO123,
      truckItems: [],
      trailerId: 'full38',
      trailerItems: [makePallet('EUR', 1000, 2.0, 0.2, 'P1')],
      roadClass: 'BK4',
      lifted: [],
      samples: 0,
    });
    const labels = hudItems(pack.ekipage.trailerAnalysis).map((h) => h.label);
    expect(labels).toContain('Dolly');
    expect(labels).toContain('Trippel');
  });

  it('9. A4-lastbladet ritar ut framaxeln A1 för både CMO123 och EAO533 samt markerar för låg kilkloss röd', () => {
    const undersizedCoil = {
      ...makePallet('COIL', 2400, 2.5, 0.75, 'Underklossad'),
      loaded: true,
      wedgeHeight_mm: 100, // 0,67 g < 0,80 g!
    };
    const sp = cargoSpaceOf(CMO123);
    const items = [undersizedCoil];
    const anCmo = analyze(CMO123, items, { roadClass: 'BK1', lifted: [], samples: 0 });
    const sec = securingAnalysis(items, sp, { mu: 0.3, body: 'XL', payload_kg: CMO123.weights.payloadMax_kg });
    const lash = lashingPlan(items, sp, sec, { stf_daN: 500 });
    const htmlCmo = renderToStaticMarkup(
      createElement(PrintLoadSheet, {
        version: '1.1.1',
        scenarioName: 'Test A4',
        vehicle: CMO123,
        roadClass: 'BK1',
        lifted: [],
        items,
        analysis: anCmo,
        securing: sec,
        lashing: lash,
        stf_daN: 500,
        needsFrictionCertificate: false,
        unload: null,
        onClose: () => undefined,
      }),
    );
    expect(htmlCmo).toContain('A1:');
    expect(htmlCmo).toContain('#dc2626'); // 100 mm kloss är otillräcklig för 0,8 g → röd, ej grön!

    const anEao = analyze(EAO533, [], { roadClass: 'BK1', lifted: [], samples: 0 });
    const spEao = cargoSpaceOf(EAO533);
    const secEao = securingAnalysis([], spEao, { mu: 0.3, body: 'unknown', payload_kg: EAO533.weights.payloadMax_kg });
    const htmlEao = renderToStaticMarkup(
      createElement(PrintLoadSheet, {
        version: '1.1.1',
        scenarioName: 'Test EAO',
        vehicle: EAO533,
        roadClass: 'BK1',
        lifted: [],
        items: [],
        analysis: anEao,
        securing: secEao,
        lashing: lashingPlan([], spEao, secEao, { stf_daN: 300 }),
        stf_daN: 300,
        needsFrictionCertificate: false,
        unload: null,
        onClose: () => undefined,
      }),
    );
    expect(htmlEao).toContain('A1:');
  });

  it('10. Kajport B-motpart skapar ingen dubblett av 3D-instrumentpanelen och släp döljer bakgavellyft', () => {
    const cache = new Cache();
    const compTruck = buildTruck(CMO123, truckGeometry(CMO123), cache, undefined, { companion: true });
    expect(compTruck.dashboard).toBeNull();
    expect(cache.tex.has('liveCabDashboard')).toBe(false);
    disposeTruckModel(compTruck, cache);

    const pack = analyzeEkipage({
      truck: CMO123,
      truckItems: [],
      trailerId: 'full38',
      trailerItems: [],
      roadClass: 'BK4',
      lifted: [],
      samples: 0,
    });
    const trModel = buildTruck(pack.ekipage.trailerProfile, truckGeometry(pack.ekipage.trailerProfile), cache);
    expect(trModel.tailLift.slider.visible).toBe(false);
    expect(trModel.dashboard).toBeNull();
    disposeTruckModel(trModel, cache);
    cache.dispose();
  });
});
