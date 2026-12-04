import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { analyze } from '../src/analysis';
import { makePallet } from '../src/cargo/scenario';
import {
  buildRouteReport,
  computeFuelStep_l,
  computeRoutePayloadTon,
  E4_HCT_ROUTE,
  evaluateBridgeCrossing,
  evaluateFlyingInspection,
  evaluateRouteInspection,
  evaluateStop1Live,
  executeStop1Unload,
  getRouteById,
  initRouteRunState,
  NORRLAND_SKOG_ROUTE,
  projectOntoRoute,
  ROUTE_LIST,
  routeGravelAt,
  routeIsoClassAt,
  routeLocalMuAt,
  routeRoadSurfaceImpulse_m,
  routeWeatherAt,
  routeWindAt,
  routeWorldPoint,
  sampleRouteAt,
  SWEDISH_ROUTE,
  VINTERFJALL_ROUTE,
} from '../src/game/route';
import { initRouteEventsState, stepRouteEvents } from '../src/game/routeEvents';
import { initTrafficState, stepTraffic, type TrafficPlayerObstacle } from '../src/physics/traffic';
import { Cache } from '../src/ui/three/models';
import { buildRouteWorld, computeRoadSurfaceNormal } from '../src/ui/three/roadMesh';
import { CMO123 } from '../src/vehicles/profiles/CMO123';
import { TYP_DRAGBIL_6X4 } from '../src/vehicles/profiles/TYP_DRAGBIL_6X4';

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

  it('F5 + T4 orakel: Polisens flygande kontroll väger hela tåget live (överlastad 87,6 t A-dubbel & överlastat bil+släp underkänns med lag 1972:435 avgift)', () => {
    // 1. Överlastad 87,6 t A-dubbel (30 t på S1 + 30 t på S2 + 27,6 t tara = 87,6 t mot 74 t i BK4 → +13 600 kg tågvikt)
    //    Handräkning lag (1972:435) 4 § 1 st. på 11 axlar:
    //    13 600 / 11 = 1 236,36 kg → floor100 = 1 200 kg → −500 kg = 700 kg avgiftspliktig/axel → 7 × 400 = 2 800 kr/axel
    //    → 2 000 + 11 × 2 800 = 32 800 kr (eller högre via 2 § om någon axel/grupp ger högre belopp!).
    const makeDeck = (perKg: number) =>
      Array.from({ length: 10 }, (_, i) => makePallet('EUR', perKg, 1.0 + i * 1.15, 0.8, `HCT-${i + 1}`));
    const hctInsp = evaluateRouteInspection({
      vehicle: TYP_DRAGBIL_6X4,
      remainingTruckItems: [],
      roadClass: 'BK4',
      lifted: [],
      hct: {
        presetId: 'adouble34',
        unitItems: { S1: makeDeck(3000), S2: makeDeck(3000) },
        routeAllowance: 'hct_345m',
      },
    });
    expect(hctInsp.passed).toBe(false);
    expect(hctInsp.axleLegalStatus).toBe('over');
    expect(hctInsp.overloadFee_kr).toBeGreaterThanOrEqual(32_800);
    expect(hctInsp.findings.some((f) => /tågvikt|överlast/i.test(f))).toBe(true);

    // 2. Överlastat vanligt ekipage (CMO123 + full38-släp med kraftig överlast på släpets bakboggi)
    const heavyTrailerItems = Array.from({ length: 8 }, (_, i) =>
      makePallet('EUR', 3500, 7.0 + (i % 4) * 1.2, i < 4 ? 0.2 : 1.3, `Släp-${i + 1}`),
    );
    const ekipageInsp = evaluateRouteInspection({
      vehicle: CMO123,
      remainingTruckItems: [],
      roadClass: 'BK1',
      lifted: [],
      ekipage: {
        trailerId: 'full38',
        trailerItems: heavyTrailerItems,
      },
    });
    expect(ekipageInsp.passed).toBe(false);
    expect(ekipageInsp.axleLegalStatus).toBe('over');
    expect(ekipageInsp.overloadFee_kr).toBeGreaterThan(2_000);
  });

  it('F12 orakel: BK2-brokontroll prövar faktisk bilaga 2 + 10 t axel / 16 t boggi (ingen påhittad 28 t-gräns) och skiljer BK2 från lokal 24 m-föreskrift', () => {
    // 1. Semitrailer med ~35 t totalvikt (≤ 38 t bilaga 2 vid ~14 m axelbas, alla axlar ≤ 10 t, tandemboggi ≤ 16 t, längd 16,9 m ≤ 24 m):
    //    Trots att släpmassan ensam är 25 t och tåget 35 t (> 28 t!), ska BK2-bron GODKÄNNA passagen!
    const legalBk2Semi = Array.from({ length: 8 }, (_, i) => makePallet('EUR', 2200, 1.8 + i * 1.25, 0.8, `BK2-${i + 1}`));
    const passRes = evaluateBridgeCrossing({
      vehicle: TYP_DRAGBIL_6X4,
      truckItems: [],
      lifted: [],
      hct: { presetId: 'semi136', unitItems: { S1: legalBk2Semi } },
      localMaxLength_m: 24.0,
    });
    expect(passRes.bk2WeightViolation).toBe(false);
    expect(passRes.localLengthViolation).toBe(false);
    expect(passRes.allowed).toBe(true);

    // 2. Tung semitrailer där dragbilens tandemboggi passerar 16 000 kg (BK2-boggigräns i TrF 4 kap. 12 §) → BK2-brott!
    const heavyBk2Semi = Array.from({ length: 10 }, (_, i) => makePallet('EUR', 2800, 0.8 + i * 1.15, 0.8, `Tung-${i + 1}`));
    const weightFail = evaluateBridgeCrossing({
      vehicle: TYP_DRAGBIL_6X4,
      truckItems: [],
      lifted: [],
      hct: { presetId: 'semi136', unitItems: { S1: heavyBk2Semi } },
      localMaxLength_m: 24.0,
    });
    expect(weightFail.bk2WeightViolation).toBe(true);
    expect(weightFail.allowed).toBe(false);

    // 3. Tom 32 m A-dubbel (27,6 t, laglig BK2-vikt men > 24 m lokal föreskrift):
    //    Får INTE vara BK2-viktfel, utan enbart lokal längdföreskrift (spelpremiss)!
    const lenOnly = evaluateBridgeCrossing({
      vehicle: TYP_DRAGBIL_6X4,
      truckItems: [],
      lifted: [],
      hct: { presetId: 'adouble34', unitItems: {} },
      localMaxLength_m: 24.0,
    });
    expect(lenOnly.bk2WeightViolation).toBe(false);
    expect(lenOnly.localLengthViolation).toBe(true);
    expect(lenOnly.allowed).toBe(false);
    expect(lenOnly.reason).toMatch(/lokal/i);
  });

  it('F6 orakel: bränsleformel utan 3,6× enhetsfel, exakt nyttolast utan 0,65×tara och separat LNG/CO₂-beräkning', () => {
    // 1. Handräkning: 300 kW × 215 g/kWh / 0,835 kg/l × 1 h = 64,5 / 0,835 = 77,2455 l (inte 278 l!)
    const fuel1h = computeFuelStep_l(300, 3600, 215, 0.835);
    expect(fuel1h).toBeGreaterThan(77.2455 * 0.99);
    expect(fuel1h).toBeLessThan(77.2455 * 1.01);

    // 2. Verklig nyttolast: tomkörning ger exakt 0 ton (ingen påhittad 0,65 × tara-faktor!)
    expect(computeRoutePayloadTon({ truckItems: [], hctUnitItems: { S1: [], S2: [] }, trailerItems: [] })).toBe(0);
    const s1Items = Array.from({ length: 12 }, (_, i) => makePallet('EUR', 1000, i * 1.0, 0.5, `S1-${i}`));
    const s2Items = Array.from({ length: 6 }, (_, i) => makePallet('EUR', 800, i * 1.0, 0.5, `S2-${i}`));
    expect(
      computeRoutePayloadTon({
        truckItems: [],
        hctUnitItems: { S1: s1Items, S2: s2Items },
      }),
    ).toBeCloseTo(16.8, 6);

    // 3. LNG-bil (HPDI): separat kg LNG + pilotdiesel + CH₄-CO₂-faktor (2,75 kg/kg LNG + 2,68 kg/l diesel), inte 2,68 på LNG-volym
    const lngRun = initRouteRunState(false, 'lng');
    lngRun.distanceDriven_m = 3400;
    lngRun.elapsed_s = 240;
    lngRun.lngUsed_kg = 1.0;
    lngRun.fuelUsed_l = 0.08; // pilotdiesel
    const lngReport = buildRouteReport(lngRun, 10.0);
    expect(lngReport.fuelKind).toBe('lng');
    expect(lngReport.lngUsed_kg).toBeCloseTo(1.0, 3);
    expect(lngReport.lngPer100km_kg).toBeCloseTo((1.0 / 3.4) * 100, 1);
    expect(lngReport.co2_kg).toBeCloseTo(1.0 * 2.75 + 0.08 * 2.68, 1);

    // 4. Tomkörning (0 ton nyttolast) → fuelPerTonKm_l ska vara null (ej felaktigt normaliserad med 1 ton)
    const emptyReport = buildRouteReport(lngRun, 0);
    expect(emptyReport.fuelPerTonKm_l).toBeNull();
    expect(emptyReport.lngPerTonKm_kg).toBeNull();
  });

  it('F7 orakel: backarnas verkliga topplutning stämmer med skyltarna (+7,0 % ± 0,2 och −8,0 % ± 0,2)', () => {
    let maxClimb = -Infinity;
    let maxDescent = Infinity;
    for (const sp of SWEDISH_ROUTE.samples) {
      if (sp.gradePct > maxClimb) maxClimb = sp.gradePct;
      if (sp.gradePct < maxDescent) maxDescent = sp.gradePct;
    }
    expect(maxClimb).toBeGreaterThanOrEqual(6.8);
    expect(maxClimb).toBeLessThanOrEqual(7.2);
    expect(maxDescent).toBeGreaterThanOrEqual(-8.2);
    expect(maxDescent).toBeLessThanOrEqual(-7.8);
  });

  it('F8 orakel: AI-återcirkulation skapar 0 kollisioner mot stillastående 34 m-tåg vid s = 130 m och s = 160 m (180 s, normal) och noll AI-överlapp', () => {
    const dt = 1 / 60;
    for (const sFront of [130, 160]) {
      let tf = initTrafficState(SWEDISH_ROUTE, 'normal');
      const sRear = sFront - 34;
      // Placera världskollisionsboxar längs hela 34 m-tåget (3 delar à ~11 m)
      const worldBoxes = [sFront - 3.5, sFront - 15.5, sFront - 28.0].map((sBox) => {
        const pt = routeWorldPoint(SWEDISH_ROUTE, Math.max(0, sBox), SWEDISH_ROUTE.laneOffset_m);
        return { x: pt.x, z: pt.z, halfLen: 5.5, halfWid: 1.25, heading: pt.heading };
      });
      const player: TrafficPlayerObstacle = {
        sFront,
        sRear,
        lateralOffset_m: SWEDISH_ROUTE.laneOffset_m,
        speed_ms: 0,
        worldBoxes,
      };
      let collisions = 0;
      let aiOverlaps = 0;
      for (let step = 0; step < 180 * 60; step++) {
        const res = stepTraffic(tf, SWEDISH_ROUTE, player, dt);
        tf = res.state;
        if (res.collision) collisions++;
        // Kontrollera AI-AI-överlapp i samma körriktning varje sekund
        if (step % 60 === 0) {
          for (let i = 0; i < tf.vehicles.length; i++) {
            for (let j = i + 1; j < tf.vehicles.length; j++) {
              const a = tf.vehicles[i]!;
              const b = tf.vehicles[j]!;
              if (a.direction !== b.direction) continue;
              const minSep = 0.5 * (a.length_m + b.length_m) - 0.5;
              if (Math.abs(a.s - b.s) < minSep) aiOverlaps++;
            }
          }
        }
      }
      expect(collisions).toBe(0);
      expect(aiOverlaps).toBe(0);
    }
  });

  it('P2 orakel: broexpansionsfogar (s = 1470 / 1630 m) och ruttspecifika ISO 8608-vägklasser', () => {
    expect(routeRoadSurfaceImpulse_m(1470)).toBeGreaterThan(0.01);
    expect(routeRoadSurfaceImpulse_m(1630)).toBeGreaterThan(0.01);
    expect(routeRoadSurfaceImpulse_m(500)).toBe(0);
    expect(routeRoadSurfaceImpulse_m(1550)).toBe(0);
    expect(routeIsoClassAt(50)).toBe('A');
    expect(routeIsoClassAt(900)).toBe('B');
    expect(routeIsoClassAt(2005)).toBe('C');
  });

  it('G1 orakel: computeRoadSurfaceNormal ger enhetslängd och sann 3D-lutningsnormal i +7 %-backe samt RouteWorld.setNightMode/dispose', () => {
    const sp = sampleRouteAt(SWEDISH_ROUTE, 900);
    expect(sp.gradePct).toBeGreaterThan(6.5);
    const [nx, ny, nz] = computeRoadSurfaceNormal(sp);
    const len = Math.hypot(nx, ny, nz);
    expect(len).toBeCloseTo(1.0, 5);
    const theta = Math.atan(sp.gradePct / 100);
    expect(nx).toBeCloseTo(-Math.sin(theta) * sp.tx, 5);
    expect(ny).toBeCloseTo(Math.cos(theta), 5);
    expect(nz).toBeCloseTo(-Math.sin(theta) * sp.tz, 5);

    const cache = new Cache();
    const world = buildRouteWorld(cache, SWEDISH_ROUTE);
    expect(typeof world.setNightMode).toBe('function');
    // Regressionstest: ALLA FrontSide-väg-, linje-, omfarts- och släntgeometrier (även efter v2.6.0-batchning i routeSurfaces) måste ha uppåtriktad winding (cross.y > 0)
    const v0 = new THREE.Vector3();
    const v1 = new THREE.Vector3();
    const v2 = new THREE.Vector3();
    const e1 = new THREE.Vector3();
    const e2 = new THREE.Vector3();
    const cross = new THREE.Vector3();
    const surfaceGroup = world.group.getObjectByName('routeSurfaces');
    expect(surfaceGroup).toBeDefined();
    let checkedSurfaceMeshes = 0;
    let checkedTriangles = 0;
    surfaceGroup!.traverse((child) => {
      if (!(child instanceof THREE.Mesh) || child instanceof THREE.InstancedMesh) return;
      const mat = child.material as THREE.MeshStandardMaterial;
      if (mat.side !== THREE.FrontSide) return;
      const pos = child.geometry.getAttribute('position');
      if (!pos) return;
      const idx = child.geometry.getIndex();
      const count = idx ? idx.count : pos.count;
      if (count < 3) return;
      checkedSurfaceMeshes++;
      const step = Math.max(3, Math.floor(count / 120) * 3);
      for (let i = 0; i + 2 < count; i += step) {
        const i0 = idx ? idx.getX(i) : i;
        const i1 = idx ? idx.getX(i + 1) : i + 1;
        const i2 = idx ? idx.getX(i + 2) : i + 2;
        v0.fromBufferAttribute(pos, i0);
        v1.fromBufferAttribute(pos, i1);
        v2.fromBufferAttribute(pos, i2);
        e1.subVectors(v1, v0);
        e2.subVectors(v2, v0);
        cross.crossVectors(e1, e2);
        expect(cross.y).toBeGreaterThan(0);
        checkedTriangles++;
      }
    });
    expect(checkedSurfaceMeshes).toBeGreaterThanOrEqual(5);
    expect(checkedTriangles).toBeGreaterThan(200);
    world.setNightMode(true);
    world.setNightMode(false);
    world.dispose();
    cache.dispose();
  });

  it('G2 orakel: AI-trafik beräknar sann 3D-lutning (pitchRad) med rätt tecken för medtrafik resp. mötande i +7 %-backen', () => {
    const tf0 = initTrafficState(SWEDISH_ROUTE, 'normal');
    const fwdCar = tf0.vehicles.find((v) => v.direction === 1)!;
    const oppCar = tf0.vehicles.find((v) => v.direction === -1)!;
    const placed = {
      ...tf0,
      vehicles: [
        { ...fwdCar, s: 900, speed_ms: 10 },
        { ...oppCar, s: 900, speed_ms: 10 },
      ],
    };
    const stepped = stepTraffic(placed, SWEDISH_ROUTE, null, 1 / 60).state;
    const fOut = stepped.vehicles[0]!;
    const oOut = stepped.vehicles[1]!;
    const spF = sampleRouteAt(SWEDISH_ROUTE, fOut.s);
    const spO = sampleRouteAt(SWEDISH_ROUTE, oOut.s);
    expect(fOut.pitchRad).toBeCloseTo(Math.atan(spF.gradePct / 100), 4);
    expect(fOut.pitchRad).toBeGreaterThan(0.05);
    expect(oOut.pitchRad).toBeCloseTo(-Math.atan(spO.gradePct / 100), 4);
    expect(oOut.pitchRad).toBeLessThan(-0.05);
  });

  it('v2.2.0–v2.3.0 R1/R3/D4 orakel: alla 4 rutter har C¹-geometri, R_min ≥ 145 m, exakta lutningar, vind/is/grus/väderfronter & cross.y > 0 på all FrontSide-väggeometri', () => {
    expect(ROUTE_LIST.length).toBe(4);
    expect(getRouteById('vinterfjall')).toBe(VINTERFJALL_ROUTE);
    expect(getRouteById('e4_hct')).toBe(E4_HCT_ROUTE);
    expect(getRouteById('norrland_skog')).toBe(NORRLAND_SKOG_ROUTE);
    expect(getRouteById('okand')).toBe(SWEDISH_ROUTE);

    // 1. Vinterfjället: exakt +9,0 % / −9,0 %, 16 m/s fjällvind på krönet och μ = 0,15 blankis i dalgången
    let vMax = -Infinity;
    let vMin = Infinity;
    for (const sp of VINTERFJALL_ROUTE.samples) {
      if (sp.gradePct > vMax) vMax = sp.gradePct;
      if (sp.gradePct < vMin) vMin = sp.gradePct;
    }
    expect(vMax).toBeGreaterThanOrEqual(8.8);
    expect(vMax).toBeLessThanOrEqual(9.2);
    expect(vMin).toBeGreaterThanOrEqual(-9.2);
    expect(vMin).toBeLessThanOrEqual(-8.8);
    expect(routeWindAt(1090, VINTERFJALL_ROUTE).windSpeed_ms).toBeCloseTo(16, 1);
    expect(routeLocalMuAt(1490, 0.25, VINTERFJALL_ROUTE).mu).toBeCloseTo(0.15, 3);
    expect(routeRoadSurfaceImpulse_m(1680, VINTERFJALL_ROUTE)).toBeGreaterThan(0.01);

    // 2. E4 Högbron: exakt +5,5 % / −5,5 %, 18 m/s brovind, kustregnskur och BK4/hct_345m rakt över Högbron
    let eMax = -Infinity;
    let eMin = Infinity;
    for (const sp of E4_HCT_ROUTE.samples) {
      if (sp.gradePct > eMax) eMax = sp.gradePct;
      if (sp.gradePct < eMin) eMin = sp.gradePct;
    }
    expect(eMax).toBeGreaterThanOrEqual(5.3);
    expect(eMax).toBeLessThanOrEqual(5.7);
    expect(eMin).toBeGreaterThanOrEqual(-5.7);
    expect(eMin).toBeLessThanOrEqual(-5.3);
    expect(routeWindAt(1960, E4_HCT_ROUTE).windSpeed_ms).toBeCloseTo(18, 1);
    expect(routeWeatherAt(2000, E4_HCT_ROUTE).kind).toBe('rain_squall');
    expect(routeWeatherAt(2000, E4_HCT_ROUTE).waterDepth_mm).toBeGreaterThanOrEqual(2.0);
    const ptHogbro = routeWorldPoint(E4_HCT_ROUTE, 1960, E4_HCT_ROUTE.laneOffset_m);
    const projHogbro = projectOntoRoute(E4_HCT_ROUTE, ptHogbro.x, ptHogbro.z, 1950);
    expect(projHogbro.effectiveRoadClass).toBe('BK4');
    expect(projHogbro.effectiveAllowance).toBe('hct_345m');
    expect(projHogbro.onBk4Bypass).toBe(false);

    // 3. Norrlands Skogsled: exakt +8,5 % / −8,5 %, 1,4 km grusväg (μ = 0,55, ISO C), tjälskott & dalgångsdimma
    let nMax = -Infinity;
    let nMin = Infinity;
    for (const sp of NORRLAND_SKOG_ROUTE.samples) {
      if (sp.gradePct > nMax) nMax = sp.gradePct;
      if (sp.gradePct < nMin) nMin = sp.gradePct;
    }
    expect(nMax).toBeGreaterThanOrEqual(8.3);
    expect(nMax).toBeLessThanOrEqual(8.7);
    expect(nMin).toBeGreaterThanOrEqual(-8.7);
    expect(nMin).toBeLessThanOrEqual(-8.3);
    expect(routeGravelAt(1500, NORRLAND_SKOG_ROUTE).isGravel).toBe(true);
    expect(routeLocalMuAt(1500, 0.8, NORRLAND_SKOG_ROUTE).mu).toBeCloseTo(0.55, 3);
    expect(routeIsoClassAt(1500, NORRLAND_SKOG_ROUTE)).toBe('C');
    // Topp på tjälskottsvågen vid sStart + 5,5·9 m = 1669,5 m (0,044 m · sin(π·49,5/90) ≈ 0,043 m)
    expect(routeRoadSurfaceImpulse_m(1669.5, NORRLAND_SKOG_ROUTE)).toBeGreaterThan(0.04);
    expect(routeWeatherAt(2800, NORRLAND_SKOG_ROUTE).kind).toBe('dense_fog');

    // 4. Samtliga 4 rutter: minsta krökningsradie R_min ≥ 145 m + uppåtriktad winding (cross.y > 0) i buildRouteWorld
    const v0 = new THREE.Vector3();
    const v1 = new THREE.Vector3();
    const v2 = new THREE.Vector3();
    const e1 = new THREE.Vector3();
    const e2 = new THREE.Vector3();
    const cross = new THREE.Vector3();
    const cache = new Cache();

    for (const rt of ROUTE_LIST) {
      let minRadius = Infinity;
      for (let i = 1; i < rt.samples.length; i++) {
        const a = rt.samples[i - 1]!;
        const b = rt.samples[i]!;
        const dHdg = Math.abs(Math.atan2(Math.sin(b.heading - a.heading), Math.cos(b.heading - a.heading)));
        if (dHdg > 1e-4) {
          const rCur = rt.step_m / dHdg;
          if (rCur < minRadius) minRadius = rCur;
        }
      }
      expect(minRadius).toBeGreaterThanOrEqual(145);

      const world = buildRouteWorld(cache, rt, { eventsEnabled: true });
      const surfGroup = world.group.getObjectByName('routeSurfaces');
      expect(surfGroup).toBeDefined();
      let surfaceMeshCount = 0;
      let triChecked = 0;
      surfGroup!.traverse((child) => {
        if (!(child instanceof THREE.Mesh) || child instanceof THREE.InstancedMesh) return;
        const mat = child.material as THREE.MeshStandardMaterial;
        if (mat.side !== THREE.FrontSide) return;
        const pos = child.geometry.getAttribute('position');
        if (!pos) return;
        const idx = child.geometry.getIndex();
        const count = idx ? idx.count : pos.count;
        if (count < 3) return;
        surfaceMeshCount++;
        const step = Math.max(3, Math.floor(count / 150) * 3);
        for (let i = 0; i + 2 < count; i += step) {
          const i0 = idx ? idx.getX(i) : i;
          const i1 = idx ? idx.getX(i + 1) : i + 1;
          const i2 = idx ? idx.getX(i + 2) : i + 2;
          v0.fromBufferAttribute(pos, i0);
          v1.fromBufferAttribute(pos, i1);
          v2.fromBufferAttribute(pos, i2);
          e1.subVectors(v1, v0);
          e2.subVectors(v2, v0);
          cross.crossVectors(e1, e2);
          expect(cross.y).toBeGreaterThan(0);
          triChecked++;
        }
      });
      expect(surfaceMeshCount).toBeGreaterThanOrEqual(5);
      expect(triChecked).toBeGreaterThan(200);
      world.triggerCameraFlash(0);
      world.triggerStop1Forklift();
      world.updateDynamic(1.2, true);
      world.syncWildlife(0, -100, 0, 0, 0, 1.5, true);
      world.syncSlowVehicle(0, -120, 0, 0, 0, 0, true);
      world.dispose();
    }
    cache.dispose();
  });

  it('v2.3.0 D4 orakel: LGF-traktor (30 km/h), tjälskott i hög fart, Stopp 1 axeltrycks-diff och polisens vågsedel med däckkontroll', () => {
    // 1. LGF-traktor startar på Norrlands Skogsled när lastbilen närmar sig och rullar framåt i 30 km/h
    const sv = NORRLAND_SKOG_ROUTE.slowVehicles[0]!;
    let st = initRouteEventsState(NORRLAND_SKOG_ROUTE, true);
    const approachS = sv.sStart - 100;
    const ptA = routeWorldPoint(NORRLAND_SKOG_ROUTE, approachS, NORRLAND_SKOG_ROUTE.laneOffset_m);
    const res1 = stepRouteEvents(
      st,
      NORRLAND_SKOG_ROUTE,
      {
        sFront: approachS,
        sRear: approachS - 10,
        lateralOffset_m: NORRLAND_SKOG_ROUTE.laneOffset_m,
        speed_ms: 18,
        halfWidth_m: 1.28,
        frontX: ptA.x,
        frontZ: ptA.z,
        baseMu: 0.8,
      },
      0.1,
    );
    st = res1.state;
    expect(st.slowVehicles[0]!.active).toBe(true);
    expect(st.slowVehicles[0]!.s).toBeGreaterThan(sv.sStart);
    expect(res1.activeSlowVehicleLabel).toMatch(/LGF/i);

    // 2. Tjälskott i för hög fart (65 km/h > rek. 40 + 8 km/h) loggar frost_heave_speed
    const fh = NORRLAND_SKOG_ROUTE.frostHeaves[0]!;
    const ptFh = routeWorldPoint(NORRLAND_SKOG_ROUTE, fh.sStart + 20, NORRLAND_SKOG_ROUTE.laneOffset_m);
    const resFh = stepRouteEvents(
      st,
      NORRLAND_SKOG_ROUTE,
      {
        sFront: fh.sStart + 20,
        sRear: fh.sStart + 10,
        lateralOffset_m: NORRLAND_SKOG_ROUTE.laneOffset_m,
        speed_ms: 65 / 3.6,
        halfWidth_m: 1.28,
        frontX: ptFh.x,
        frontZ: ptFh.z,
        baseMu: 0.8,
      },
      0.05,
    );
    expect(resFh.newViolations.some((v) => v.kind === 'frost_heave_speed')).toBe(true);

    // 3. Stopp 1 live-lossning returnerar före/efter-axeltryck (A1 ökar när bakre pallar tas ut!)
    const items = [
      { ...makePallet('EUR', 1100, 0.2, 0.8, 'Fram S2'), id: 'f1', loaded: true, stop: 2 },
      { ...makePallet('EUR', 1100, 5.8, 0.8, 'Bak S1'), id: 'b1', loaded: true, stop: 1 },
    ];
    const s1 = evaluateStop1Live({ vehicle: CMO123, items, roadClass: 'BK1', lifted: [] });
    expect(s1.beforeAxles.length).toBe(3);
    expect(s1.afterAxles.length).toBe(3);
    const a1Before = s1.beforeAxles.find((a) => a.id === 'A1')!.load_kg;
    const a1After = s1.afterAxles.find((a) => a.id === 'A1')!.load_kg;
    expect(a1After).toBeGreaterThan(a1Before);

    // 4. Polisens vågsedel inkluderar axeltryck och underkänner utslitna däck (< 1,6 mm, spelpremiss)
    const inspWorn = evaluateRouteInspection({
      vehicle: CMO123,
      remainingTruckItems: s1.outcome.remainingItems,
      roadClass: 'BK1',
      lifted: [],
      treadDepth_mm: 1.3,
    });
    expect(inspWorn.axleReadings?.length).toBe(3);
    expect(inspWorn.treadOk).toBe(false);
    expect(inspWorn.passed).toBe(false);
  });
});
