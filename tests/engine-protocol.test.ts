import { describe, expect, it } from 'vitest';
import { analyze } from '../src/analysis';
import { defaultScenarioCMO123 } from '../src/cargo/scenario';
import {
  STLS_ENGINE_PROTOCOL_VERSION,
  StlsHeadlessEngine,
  generateGoldenVectorSuite,
} from '../src/engine';
import { CMO123 } from '../src/vehicles/profiles/CMO123';
import { EAO533 } from '../src/vehicles/profiles/EAO533';
import { TYP_DRAGBIL_6X4 } from '../src/vehicles/profiles/TYP_DRAGBIL_6X4';

describe('UE5 headless motorprotokoll (src/engine)', () => {
  it('ger exakt samma statiska axeltryck och bruttovikt som analyze() utan DOM eller Three.js', () => {
    const scenario = defaultScenarioCMO123();
    const engine = new StlsHeadlessEngine({ vehicle: CMO123, scenario, roadSurface: 'dry' });
    const dock = engine.getDockSnapshot();
    const direct = analyze(CMO123, scenario.items, { roadClass: scenario.roadClass, lifted: [], samples: 0 });

    expect(dock.protocolVersion).toBe(STLS_ENGINE_PROTOCOL_VERSION);
    expect(dock.vehicleId).toBe('CMO123');
    expect(dock.gross_kg).toBeCloseTo(direct.gross.nominal, 9);
    expect(dock.payload_kg).toBeCloseTo(direct.payload, 9);
    expect(dock.axles).toHaveLength(3);
    for (const ax of direct.axles) {
      const snapAx = dock.axles.find((a) => a.id === ax.id);
      expect(snapAx).toBeDefined();
      expect(snapAx!.load_kg).toBeCloseTo(ax.load, 9);
    }
    // Saknad invändig skåphöjd på CMO123 ska alltid förbli null (aldrig påhittad)
    expect(dock.dimensions_m.cargoInteriorHeight).toBeNull();
  });

  it('stöder JSON-rundresa och deterministisk 120 Hz 4-DOF-körning med styrkänsla för USB-ratt FFB', () => {
    const a = new StlsHeadlessEngine({ vehicle: CMO123, roadSurface: 'dry' });
    const b = new StlsHeadlessEngine({ vehicle: CMO123, roadSurface: 'dry' });

    const startA = JSON.parse(a.startDriveJson(JSON.stringify({ routeMode: false, initialSpeed_ms: 14 })));
    const startB = b.startDrive({ routeMode: false, initialSpeed_ms: 14 });
    expect(startA.speed_ms).toBeCloseTo(startB.speed_ms, 9);

    let frameA = startA;
    let frameB = startB;
    for (let i = 0; i < 120; i++) {
      const inp = { dt_s: 1 / 120, throttle: 0.4, brake: 0, steer: 0.3, escEnabled: true };
      frameA = JSON.parse(a.stepDriveJson(JSON.stringify(inp)));
      frameB = b.stepDrive(inp);
    }

    // Determinism mellan JSON-API och direkt FFI-API
    expect(frameA.truckPos_m.x).toBeCloseTo(frameB.truckPos_m.x, 9);
    expect(frameA.truckPos_m.z).toBeCloseTo(frameB.truckPos_m.z, 9);
    expect(frameA.truckHeading_rad).toBeCloseTo(frameB.truckHeading_rad, 9);
    expect(frameA.chassisRoll_rad).toBeCloseTo(frameB.chassisRoll_rad, 9);
    expect(Math.abs(frameB.ay_mps2)).toBeGreaterThan(0.2);
    expect(Number.isFinite(frameB.steeringFeelTorque_Nm)).toBe(true);
    expect(frameB.audio.engineCylinders).toBe(6);
    expect(frameB.axles[0]!.steerLeft_rad).toBeGreaterThan(0);
    expect(frameB.axles[0]!.steerRight_rad).toBeGreaterThan(0);
    // Inre hjulet i vänstersväng (vänster framhjul) ska styra skarpare än yttre (Ackermann)
    expect(frameB.axles[0]!.steerLeft_rad).toBeGreaterThan(frameB.axles[0]!.steerRight_rad);
  });

  it('stöder svensk rutt (kaj_till_kund), 34,5 m HCT (adouble34), 90° V8-ljudprofil (EAO533) och körbar truck', () => {
    const eaoEngine = new StlsHeadlessEngine({ vehicle: EAO533, roadSurface: 'dry' });
    eaoEngine.startDrive({ routeMode: true, routeId: 'kaj_till_kund', trafficDensity: 'normal', initialSpeed_ms: 12 });
    const eaoFrame = eaoEngine.stepDrive({ dt_s: 1 / 60, throttle: 0.5, brake: 0, steer: 0 });
    expect(eaoFrame.route.active).toBe(true);
    expect(eaoFrame.route.routeId).toBe('kaj_till_kund');
    expect(eaoFrame.audio.engineCylinders).toBe(8);
    expect(eaoFrame.traffic.length).toBeGreaterThan(0);

    const hctEngine = new StlsHeadlessEngine({ vehicle: TYP_DRAGBIL_6X4, hctPresetId: 'adouble34' });
    hctEngine.startDrive({ routeMode: false, initialSpeed_ms: 15 });
    const hctFrame = hctEngine.stepDrive({ dt_s: 1 / 60, throttle: 0.3, brake: 0, steer: 0.15 });
    expect(hctFrame.articulatedUnits).toHaveLength(3); // S1 + D1 + S2

    const fl = eaoEngine.stepForklift({ drive: 0.6, steer: 0.2, lift: 0.5, carriedMass_kg: 0, groundY_m: 0 }, 0.05);
    expect(fl.state.forkHeight_m).toBeGreaterThan(0.05);
  });

  it('genererar reproducerbar Golden-Vector-svit för UE5 Automation Tests', () => {
    const s1 = generateGoldenVectorSuite('test');
    const s2 = generateGoldenVectorSuite('test');
    expect(s1).toEqual(s2);
    expect(s1.staticCases).toHaveLength(4);
    expect(s1.securingCases).toHaveLength(1);
    expect(s1.hctCases).toHaveLength(1);
    expect(s1.hctCases[0]!.totalLength_m).toBeGreaterThan(30);
    expect(s1.driveSequence.steps).toBe(600);
    expect(s1.driveSequence.maxAbsAy_mps2).toBeGreaterThan(0.5);
  });

  it('ue5Bridge skickar giltig dock-snapshot, körstart och 120 Hz V8-körsteg till UE5 CEF window.ue.stlsbridge', async () => {
    const { isUe5WebUi, pushDockStateToUe5, requestUe5StartDrive } = await import('../src/ui/ue5Bridge');
    expect(isUe5WebUi()).toBe(false);

    let pushedJson = '';
    let pushedDriveJson = '';
    let startedArgs: [boolean, string] | null = null;
    const origWindow = (globalThis as unknown as { window?: unknown }).window;
    const mockWin: Record<string, unknown> = {
      location: { search: '?ue5=1' },
      ue: {
        stlsbridge: {
          pushdocksnapshotjson: (j: string) => {
            pushedJson = j;
          },
          pushdriveframejson: (j: string) => {
            pushedDriveJson = j;
          },
          requeststartdrive: (rm: boolean, rid: string) => {
            startedArgs = [rm, rid];
          },
        },
      },
    };
    (globalThis as unknown as { window: unknown }).window = mockWin;
    try {
      expect(isUe5WebUi()).toBe(true);
      const okPush = pushDockStateToUe5({
        vehicle: CMO123,
        scenario: defaultScenarioCMO123(),
        lifted: [],
        roadSurface: 'dry',
        cargoMu: 0.2,
        bodyStrength: 'L',
      });
      expect(okPush).toBe(true);
      const parsed = JSON.parse(pushedJson);
      expect(parsed.vehicleId).toBe('CMO123');
      expect(parsed.axles).toHaveLength(3);

      expect(requestUe5StartDrive(true, 'kaj_till_kund')).toBe(true);
      expect(startedArgs).toEqual([true, 'kaj_till_kund']);

      // Verifiera noll-plugin V8-körloopen (1/60 s frame → två 120 Hz-substeg → pushdriveframejson)
      const startHook = mockWin.__stlsUe5StartDrive as (optsJson?: string) => string;
      const stepHook = mockWin.__stlsUe5StepFrame as (inpJson: string) => string;
      expect(typeof startHook).toBe('function');
      expect(typeof stepHook).toBe('function');
      startHook(JSON.stringify({ routeMode: false, initialSpeed_ms: 10 }));
      stepHook(JSON.stringify({ dt_s: 1 / 60, throttle: 0.8, brake: 0, steer: 0.25, escEnabled: true }));
      const frame = JSON.parse(pushedDriveJson);
      expect(frame.elapsed_s).toBeCloseTo(1 / 60, 6);
      expect(frame.speed_ms).toBeGreaterThan(10);
      expect(frame.axles).toHaveLength(3);

      // Verifiera gaffeltruck-V8-brygga (körning + lyft i kajläge, alltid i marknivå y === 0)
      const flHook = mockWin.__stlsUe5StepForklift as (inpJson: string) => string;
      expect(typeof flHook).toBe('function');
      const flBefore = JSON.parse(pushedJson).forklift;
      expect(flBefore.y).toBe(0);
      expect(flBefore.z).toBeCloseTo(4.2, 6);
      flHook(JSON.stringify({ dt_s: 0.05, drive: 1.0, steer: 0.3, lift: 1.0, brake: false, carriedMass_kg: 0 }));
      const flAfter = JSON.parse(pushedJson).forklift;
      expect(flAfter.forkHeight_m).toBeGreaterThan(flBefore.forkHeight_m);
      expect(flAfter.v).toBeGreaterThan(0);

      // Verifiera nya brygg-hooks (provbanehopp, axellyft, dygnsläge)
      const jumpHook = mockWin.__stlsUe5JumpTrack as (id: string) => string;
      const liftHook = mockWin.__stlsUe5ToggleTagLift as () => string;
      expect(typeof jumpHook).toBe('function');
      expect(typeof liftHook).toBe('function');
      const hillFrame = JSON.parse(jumpHook('hill_climb'));
      expect(hillFrame.provingTrackId).toBe('hill_climb');
      expect(hillFrame.slopePct).toBeCloseTo(8, 3);
      const liftedNow = JSON.parse(liftHook()) as string[];
      expect(liftedNow).toContain('A3');
    } finally {
      if (origWindow === undefined) delete (globalThis as unknown as { window?: unknown }).window;
      else (globalThis as unknown as { window: unknown }).window = origWindow;
    }
  });

  it('stöder kaj-ekipage (HCT 3-led), provbanehopp, trafiktäthet, axellyft och gaffeltruck-plockning', () => {
    const hctEng = new StlsHeadlessEngine({ vehicle: TYP_DRAGBIL_6X4, hctPresetId: 'adouble34', timeOfDay: 'night' });
    const dock = hctEng.getDockSnapshot();
    expect(dock.articulatedUnits).toHaveLength(3);
    expect(dock.timeOfDay).toBe('night');

    const eng = new StlsHeadlessEngine({ vehicle: CMO123, scenario: defaultScenarioCMO123() });
    const lifted1 = eng.toggleTagAxleLift();
    expect(lifted1).toContain('A3');
    const lifted2 = eng.toggleTagAxleLift();
    expect(lifted2).not.toContain('A3');

    eng.startDrive({ routeMode: true, routeId: 'e4_hct' });
    expect(eng.cycleTrafficDensity()).toBe('dense');
    expect(eng.cycleTrafficDensity()).toBe('none');
    expect(eng.cycleTrafficDensity()).toBe('normal');

    const trackFrame = eng.jumpToTrack('downhill_fade');
    expect(trackFrame.provingTrackId).toBe('downhill_fade');
    expect(trackFrame.slopePct).toBeCloseTo(-8, 3);

    // Truckplockning: kör/placera gaffeltruck utan krasch och testa toggleForkliftCarry-meddelande
    const pickMiss = eng.toggleForkliftCarry();
    expect(pickMiss.toast.length).toBeGreaterThan(5);
    expect(eng.getDockSnapshot().forkliftToast).toBe(pickMiss.toast);
  });

  it('kör komplett svensk ruttloop i StlsHeadlessEngine: Stopp 1, Poliskontroll, Stopp 2 och Eco-Coach karriäråterkoppling', async () => {
    const { getRouteById, routeWorldPoint } = await import('../src/game/route');
    const route = getRouteById('kaj_till_kund');
    const baseScenario = defaultScenarioCMO123();
    // Märk sista pallen (längst bak, obehindrad bakifrån/sidan) med Stopp 1
    const items = baseScenario.items.map((it, idx) =>
      idx === baseScenario.items.length - 1 ? { ...it, stop: 1 as const } : it,
    );
    let completedCallbackCount = 0;
    let lastEcoScore = -1;
    const eng = new StlsHeadlessEngine({
      vehicle: CMO123,
      scenario: { ...baseScenario, items },
      roadSurface: 'dry',
      bodyStrength: 'L',
      onRouteCompleted: (_rep, extra) => {
        completedCallbackCount++;
        lastEcoScore = extra.ecoCoach.ecoScore;
        return { net_kr: 8450, balance_kr: 108450, summaryExtra: 'Kontrakt uppfyllt' };
      },
    });

    const fStart = eng.startDrive({ routeMode: true, routeId: 'kaj_till_kund', trafficDensity: 'none' });
    expect(fStart.route.active).toBe(true);
    expect(fStart.route.hasStop1Cargo).toBe(true);
    expect(fStart.route.stop1Done).toBe(false);
    expect(fStart.route.s_m).toBeGreaterThanOrEqual(16);

    // 1. Placera fordonet stillastående i Stopp 1-zonen och utlös live-delavlastning
    const rt = (eng as unknown as { drive: { state: { x: number; z: number; heading: number; v: number }; params: { wheelbase: number } } }).drive;
    const placeAtS = (sTarget: number, speed = 0) => {
      const pt = routeWorldPoint(route, sTarget, route.laneOffset_m);
      const fx = -Math.cos(pt.heading);
      const fz = Math.sin(pt.heading);
      rt.state.x = pt.x - rt.params.wheelbase * fx;
      rt.state.z = pt.z - rt.params.wheelbase * fz;
      rt.state.heading = pt.heading;
      rt.state.v = speed;
    };

    placeAtS(route.stop1S, 0);
    const fStop1 = eng.stepDrive({ dt_s: 1 / 60, throttle: 0, brake: 1, steer: 0, unloadStop1: true });
    expect(fStop1.route.inStop1Zone).toBe(true);
    expect(fStop1.route.stop1Done).toBe(true);
    expect(fStop1.route.audioCue).toBe('unload');
    expect(fStop1.route.toast).toContain('Stopp 1 lossat');

    // 2. Passera Polisens flygande kontrollplats
    placeAtS(route.inspectionS, 12);
    const fInsp = eng.stepDrive({ dt_s: 1 / 60, throttle: 0.2, brake: 0, steer: 0 });
    expect(fInsp.route.inspectionDone).toBe(true);
    expect(fInsp.route.inspectionVerdict).not.toBe('none');

    // 3. Stanna i Stopp 2-målzonen → Transportrapport 3.0 + Eco-Coach + karriäråterkoppling
    placeAtS(route.totalLength_m - route.stop2OffsetFromEnd_m, 0);
    const fDone = eng.stepDrive({ dt_s: 1 / 60, throttle: 0, brake: 1, steer: 0 });
    expect(fDone.route.completed).toBe(true);
    expect(fDone.route.reportPassed).not.toBeNull();
    expect(fDone.route.reportEcoScore).toBe(lastEcoScore);
    expect(fDone.route.reportNetKr).toBe(8450);
    expect(fDone.route.reportBalanceKr).toBe(108450);
    expect(completedCallbackCount).toBe(1);
    expect(eng.getLastRouteReport()).not.toBeNull();
  });

  it('applicerar aerodynamisk sidvind på dragbilen (sidokraft, kursavdrift & krängning vid 18 m/s sidvind)', () => {
    const calm = new StlsHeadlessEngine({ vehicle: CMO123, scenario: defaultScenarioCMO123(), roadSurface: 'dry' });
    const windy = new StlsHeadlessEngine({ vehicle: CMO123, scenario: defaultScenarioCMO123(), roadSurface: 'dry' });
    calm.startDrive({ routeMode: false, initialSpeed_ms: 20 });
    windy.startDrive({ routeMode: false, initialSpeed_ms: 20 });

    let fCalm = calm.stepDrive({ dt_s: 1 / 120, throttle: 0.25, brake: 0, steer: 0, windSpeed_ms: 0 });
    let fWind = windy.stepDrive({
      dt_s: 1 / 120,
      throttle: 0.25,
      brake: 0,
      steer: 0,
      windSpeed_ms: 18,
      windDir_rad: Math.PI / 2,
    });
    let maxRollDiff = 0;
    for (let i = 0; i < 180; i++) {
      fCalm = calm.stepDrive({ dt_s: 1 / 120, throttle: 0.25, brake: 0, steer: 0, windSpeed_ms: 0 });
      fWind = windy.stepDrive({
        dt_s: 1 / 120,
        throttle: 0.25,
        brake: 0,
        steer: 0,
        windSpeed_ms: 18,
        windDir_rad: Math.PI / 2,
      });
      maxRollDiff = Math.max(maxRollDiff, Math.abs(fWind.chassisRoll_rad - fCalm.chassisRoll_rad));
    }

    expect(fWind.windSpeed_ms).toBeCloseTo(18, 6);
    expect(fWind.windDir_rad).toBeCloseTo(Math.PI / 2, 6);
    expect(maxRollDiff).toBeGreaterThan(0.002);
    expect(Math.abs(fWind.truckPos_m.z - fCalm.truckPos_m.z)).toBeGreaterThan(0.05);
  });

  it('kopplar tvåvägs IBC-vätskeskvalp till dragbilens chassikrängning och sloshIntensity', () => {
    const base = defaultScenarioCMO123();
    const mkItem = (idx: number, isIbc: boolean) => ({
      id: `t_${idx}`,
      name: isIbc ? `IBC ${idx}` : `Fast ${idx}`,
      kind: (isIbc ? 'IBC' : 'IND') as 'IBC' | 'IND',
      length: 1.2,
      width: 1.0,
      height: 1.16,
      mass: 800,
      cogHeight: 0.58,
      cogOffsetU: 0,
      cogOffsetV: 0,
      rotated: false,
      u: 1.0 + Math.floor(idx / 2) * 1.3,
      v: (idx % 2) * 1.15 + 0.15,
      w: 0,
      loaded: true,
      stop: null,
      fixed: false,
      stackable: false,
      ...(isIbc ? { liquidFill: 0.6 } : {}),
    });
    const rigidItems = Array.from({ length: 6 }, (_, i) => mkItem(i, false));
    const sloshItems = Array.from({ length: 6 }, (_, i) => mkItem(i, true));

    const engRigid = new StlsHeadlessEngine({ vehicle: CMO123, scenario: { ...base, items: rigidItems }, roadSurface: 'dry' });
    const engSlosh = new StlsHeadlessEngine({ vehicle: CMO123, scenario: { ...base, items: sloshItems }, roadSurface: 'dry' });
    engRigid.startDrive({ routeMode: false, initialSpeed_ms: 15 });
    engSlosh.startDrive({ routeMode: false, initialSpeed_ms: 15 });

    let peakRigidRoll = 0;
    let peakSloshRoll = 0;
    let peakSloshIntensity = 0;
    for (let i = 0; i < 240; i++) {
      const steer = i < 90 ? 0.42 : i < 180 ? -0.42 : 0;
      const fr = engRigid.stepDrive({ dt_s: 1 / 120, throttle: 0.2, brake: 0, steer, escEnabled: true });
      const fs = engSlosh.stepDrive({ dt_s: 1 / 120, throttle: 0.2, brake: 0, steer, escEnabled: true });
      peakRigidRoll = Math.max(peakRigidRoll, Math.abs(fr.chassisRoll_rad));
      peakSloshRoll = Math.max(peakSloshRoll, Math.abs(fs.chassisRoll_rad));
      peakSloshIntensity = Math.max(peakSloshIntensity, fs.sloshIntensity);
    }

    expect(peakSloshIntensity).toBeGreaterThan(0.05);
    expect(peakSloshRoll).toBeGreaterThan(peakRigidRoll);
  });

  it('hanterar Split-μ, live däckpunktering (triggerBlowout), luftfjädrad förarstol och per-axel axleRoll_rad', () => {
    const eng = new StlsHeadlessEngine({ vehicle: CMO123, scenario: defaultScenarioCMO123(), roadSurface: 'dry' });
    eng.startDrive({ routeMode: false, initialSpeed_ms: 16 });

    // Split-μ inbromsning (torr asfalt vänster, blankis höger)
    let fSplit = eng.stepDrive({
      dt_s: 1 / 120,
      throttle: 0,
      brake: 0.7,
      steer: 0,
      muLeft: 0.8,
      muRight: 0.14,
      escEnabled: false,
    });
    for (let i = 0; i < 60; i++) {
      fSplit = eng.stepDrive({
        dt_s: 1 / 120,
        throttle: 0,
        brake: 0.7,
        steer: 0,
        muLeft: 0.8,
        muRight: 0.14,
        escEnabled: false,
      });
    }
    expect(fSplit.splitMuActive).toBe(true);
    expect(fSplit.muLeft).toBeGreaterThan(0.72);
    expect(fSplit.muRight).toBeLessThan(0.16);
    expect(fSplit.muLeft / fSplit.muRight).toBeCloseTo(0.8 / 0.14, 2);
    expect(Math.abs(fSplit.truckHeading_rad)).toBeGreaterThan(0.005);

    // Live däckpunktering VF → tydligt girmoment & blowoutWheel === 'FL', sedan återställning
    const engBlow = new StlsHeadlessEngine({ vehicle: CMO123, scenario: defaultScenarioCMO123(), roadSurface: 'dry' });
    engBlow.startDrive({ routeMode: false, initialSpeed_ms: 18 });
    expect(engBlow.triggerBlowout('FL')).toBe('FL');

    let fBlow = engBlow.stepDrive({ dt_s: 1 / 120, throttle: 0.25, brake: 0, steer: 0, escEnabled: false });
    for (let i = 0; i < 90; i++) {
      fBlow = engBlow.stepDrive({ dt_s: 1 / 120, throttle: 0.25, brake: 0, steer: 0, escEnabled: false });
    }
    expect(fBlow.blowoutWheel).toBe('FL');
    expect(Math.abs(fBlow.truckHeading_rad)).toBeGreaterThan(0.005);
    expect(Number.isFinite(fBlow.cabSeatHeave_m)).toBe(true);
    expect(Number.isFinite(fBlow.tyreTemp_C)).toBe(true);
    for (const ax of fBlow.axles) {
      expect(Number.isFinite(ax.axleRoll_rad)).toBe(true);
      expect(Number.isFinite(ax.tyreTemp_C)).toBe(true);
    }

    expect(engBlow.triggerBlowout('none')).toBe('none');
    const fClear = engBlow.stepDrive({ dt_s: 1 / 120, throttle: 0.2, brake: 0, steer: 0 });
    expect(fClear.blowoutWheel).toBe('none');
  });
});
