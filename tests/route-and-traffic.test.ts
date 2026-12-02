import { describe, expect, it } from 'vitest';
import { analyze } from '../src/analysis';
import { makePallet } from '../src/cargo/scenario';
import {
  buildRouteReport,
  evaluateFlyingInspection,
  executeStop1Unload,
  initRouteRunState,
  projectOntoRoute,
  routeWorldPoint,
  sampleRouteAt,
  SWEDISH_ROUTE,
} from '../src/game/route';
import { initTrafficState, stepTraffic, type TrafficPlayerObstacle } from '../src/physics/traffic';
import { CMO123 } from '../src/vehicles/profiles/CMO123';

describe('Ruttmotor (Från kaj till kund) & IDM AI-trafik', () => {
  it('SWEDISH_ROUTE har kontinuerlig C¹-geometri (~3,4 km), +7 % stigning, −8 % backe och ortogonala enhetsvektorer', () => {
    expect(SWEDISH_ROUTE.totalLength_m).toBeGreaterThan(3200);
    expect(SWEDISH_ROUTE.totalLength_m).toBeLessThan(3700);
    expect(SWEDISH_ROUTE.samples.length).toBeGreaterThan(600);

    let maxClimb = -Infinity;
    let maxDescent = Infinity;
    for (let i = 0; i < SWEDISH_ROUTE.samples.length; i++) {
      const sp = SWEDISH_ROUTE.samples[i]!;
      expect(Math.hypot(sp.tx, sp.tz)).toBeCloseTo(1, 5);
      expect(Math.hypot(sp.rx, sp.rz)).toBeCloseTo(1, 5);
      expect(sp.tx * sp.rx + sp.tz * sp.rz).toBeCloseTo(0, 5);
      if (sp.gradePct > maxClimb) maxClimb = sp.gradePct;
      if (sp.gradePct < maxDescent) maxDescent = sp.gradePct;
      if (i > 0) {
        const prev = SWEDISH_ROUTE.samples[i - 1]!;
        const stepDist = Math.hypot(sp.x - prev.x, sp.z - prev.z);
        expect(stepDist).toBeGreaterThan(4.5);
        expect(stepDist).toBeLessThan(5.5);
      }
    }
    expect(maxClimb).toBeGreaterThan(6.5);
    expect(maxDescent).toBeLessThan(-7.5);
  });

  it('projectOntoRoute skiljer BK2-bron från den parallella BK4/HCT-omfarten och projicerar exakt', () => {
    // Mitt på BK2-bron (s = 1550 m, lateralOffset = +2,15 m → huvudbro BK2)
    const onBridgePt = routeWorldPoint(SWEDISH_ROUTE, 1550, 2.15);
    const bridgeProj = projectOntoRoute(SWEDISH_ROUTE, onBridgePt.x, onBridgePt.z, 1540);
    expect(bridgeProj.s).toBeCloseTo(1550, 0);
    expect(bridgeProj.lateralOffset_m).toBeCloseTo(2.15, 1);
    expect(bridgeProj.onBk4Bypass).toBe(false);
    expect(bridgeProj.effectiveRoadClass).toBe('BK2');
    expect(bridgeProj.effectiveAllowance).toBe('standard_24m');

    // På parallella BK4/HCT-omfarten (lateralOffset = +13,5 m)
    const onBypassPt = routeWorldPoint(SWEDISH_ROUTE, 1550, 13.5);
    const bypassProj = projectOntoRoute(SWEDISH_ROUTE, onBypassPt.x, onBypassPt.z, 1540);
    expect(bypassProj.onBk4Bypass).toBe(true);
    expect(bypassProj.effectiveRoadClass).toBe('BK4');
    expect(bypassProj.effectiveAllowance).toBe('hct_345m');
  });

  it('live delavlastning vid Stopp 1 avslöjar framaxelfällan vid Polisens flygande kontroll', () => {
    // Tung Stopp 2 längst fram vid framstammen (3 × 1 500 kg i rad 1 = 4 500 kg vid u = 0,6 m → tung A1!)
    // + motvikt Stopp 1 längst bak (3 × 1 200 kg i rad 6 = 3 600 kg vid u = 6,6 m → lyfter A1 vid avfärd!)
    const stop2 = [
      { ...makePallet('EUR', 1500, 0.0, 0.05, 'Tung S2-1'), stop: 2 },
      { ...makePallet('EUR', 1500, 0.0, 0.85, 'Tung S2-2'), stop: 2 },
      { ...makePallet('EUR', 1500, 0.0, 1.65, 'Tung S2-3'), stop: 2 },
    ];
    const stop1 = [
      { ...makePallet('EUR', 1200, 6.0, 0.05, 'Motvikt S1-1'), stop: 1 },
      { ...makePallet('EUR', 1200, 6.0, 0.85, 'Motvikt S1-2'), stop: 1 },
      { ...makePallet('EUR', 1200, 6.0, 1.65, 'Motvikt S1-3'), stop: 1 },
    ];
    const allItems = [...stop2, ...stop1];

    const beforeAn = analyze(CMO123, allItems, { roadClass: 'BK1', lifted: [], samples: 0 });
    const a1Before = beforeAn.axles.find((a) => a.id === 'A1')!.load;
    expect(beforeAn.evaluation?.legal).not.toBe('over');

    // Lossa Stopp 1 live på kundgården → A1-trycket stiger kraftigt och överskrider 8 000 kg / 10 000 kg-gränsen
    const outcome = executeStop1Unload(CMO123, allItems);
    expect(outcome.unloadedIds.length).toBe(3);
    expect(outcome.unloadedMass_kg).toBe(3600);
    expect(outcome.blockedNames).toEqual([]);

    const afterAn = analyze(CMO123, outcome.remainingItems, { roadClass: 'BK1', lifted: [], samples: 0 });
    const a1After = afterAn.axles.find((a) => a.id === 'A1')!.load;
    expect(a1After).toBeGreaterThan(a1Before + 500);

    // Om vi dessutom har juridisk & teknisk överlast på A1 (6 × 1 650 kg längst fram → A1 > 10 000 kg):
    const heavyTrap = [
      { ...makePallet('EUR', 1650, 0.0, 0.05, 'Tung S2-1'), stop: 2 },
      { ...makePallet('EUR', 1650, 0.0, 0.85, 'Tung S2-2'), stop: 2 },
      { ...makePallet('EUR', 1650, 0.0, 1.65, 'Tung S2-3'), stop: 2 },
      { ...makePallet('EUR', 1650, 1.2, 0.05, 'Tung S2-4'), stop: 2 },
      { ...makePallet('EUR', 1650, 1.2, 0.85, 'Tung S2-5'), stop: 2 },
      { ...makePallet('EUR', 1650, 1.2, 1.65, 'Tung S2-6'), stop: 2 },
      ...stop1,
    ];
    const trapUnload = executeStop1Unload(CMO123, heavyTrap);
    const trapAfterAn = analyze(CMO123, trapUnload.remainingItems, { roadClass: 'BK1', lifted: [], samples: 0 });
    const insp = evaluateFlyingInspection({
      vehicle: CMO123,
      remainingItems: trapUnload.remainingItems,
      currentAnalysis: trapAfterAn,
      lifted: [],
    });
    expect(insp.passed).toBe(false);
    expect(insp.axleLegalStatus).toBe('over');
    expect(insp.overloadFee_kr).toBeGreaterThan(0);
    expect(insp.findings.length).toBeGreaterThan(0);

    // Transportrapport ska underkänna körningen när flygande kontroll underkänns
    const run = initRouteRunState(true);
    run.distanceDriven_m = 3350;
    run.elapsed_s = 240;
    run.fuelUsed_l = 1.4;
    run.stop1Done = true;
    run.inspectionDone = true;
    run.inspectionResult = insp;
    const report = buildRouteReport(run, 9.0);
    expect(report.passed).toBe(false);
    expect(report.stars).toBe(0);
    expect(report.fuelPer100km_l).toBeGreaterThan(20);
  });

  it('IDM AI-trafik kör 120 s utan krascher, bromsar mjukt bakom stillastående 34,5 m tåg och detekterar sidokollision', () => {
    expect(initTrafficState(SWEDISH_ROUTE, 'none').vehicles.length).toBe(0);
    expect(initTrafficState(SWEDISH_ROUTE, 'normal').vehicles.length).toBe(8);
    expect(initTrafficState(SWEDISH_ROUTE, 'dense').vehicles.length).toBe(14);

    let tf = initTrafficState(SWEDISH_ROUTE, 'dense');
    // Placera ett stillastående 34,5 m HCT-tåg vid s = 600 m i höger körfält
    const pPt = routeWorldPoint(SWEDISH_ROUTE, 600, SWEDISH_ROUTE.laneOffset_m);
    const playerStopped: TrafficPlayerObstacle = {
      sFront: 600,
      sRear: 565.5,
      lateralOffset_m: SWEDISH_ROUTE.laneOffset_m,
      speed_ms: 0,
      worldBoxes: [{ x: pPt.x, z: pPt.z, halfLen: 3.5, halfWid: 1.25, heading: pPt.heading }],
    };

    const dt = 1 / 60;
    let sawBrakeLights = false;
    let unexpectedCollisions = 0;
    for (let step = 0; step < 120 * 60; step++) {
      const res = stepTraffic(tf, SWEDISH_ROUTE, playerStopped, dt);
      tf = res.state;
      if (res.collision) unexpectedCollisions++;
      for (const v of tf.vehicles) {
        expect(Number.isFinite(v.s)).toBe(true);
        expect(Number.isFinite(v.speed_ms)).toBe(true);
        expect(v.speed_ms).toBeGreaterThanOrEqual(0);
        if (v.brakeLights) sawBrakeLights = true;
      }
    }
    expect(sawBrakeLights).toBe(true);
    expect(unexpectedCollisions).toBe(0);

    // Flytta spelarboxen rakt ovanpå ett AI-fordon → kollision måste detekteras omedelbart
    const targetAi = tf.vehicles[0]!;
    const hitObs: TrafficPlayerObstacle = {
      sFront: targetAi.s + 2,
      sRear: targetAi.s - 2,
      lateralOffset_m: targetAi.lateralOffset_m,
      speed_ms: 15,
      worldBoxes: [{ x: targetAi.x, z: targetAi.z, halfLen: 3.5, halfWid: 1.25, heading: sampleRouteAt(SWEDISH_ROUTE, targetAi.s).heading }],
    };
    const hitRes = stepTraffic(tf, SWEDISH_ROUTE, hitObs, dt);
    expect(hitRes.collision).not.toBeNull();
    expect(hitRes.collision?.vehicleId).toBe(targetAi.id);
  });
});
