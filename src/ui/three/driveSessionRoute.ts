/**
 * Ruttlägeskontroller för 3D-provkörningen (3 svenska rutter):
 * - 3D-vägvärld (buildRouteWorld) och IDM AI-trafik (buildTrafficMeshes / stepTraffic)
 * - Dynamiska väghändelser (ATK, TMA, LGF-traktor, tjälskott, vilt, blankis/grus/vind/väderfront)
 * - BK2-brokontroll, Polisens flygande kontrollplats, Stopp 1 live-delavlastning och Stopp 2 målgång
 * - Transportrapport 3.0, Eco-coach-telemetri, färdskrivare, HUD-snapshot och full 3D-resursfrigöring
 */
import type { MutableRefObject } from 'react';
import * as THREE from 'three';
import type { CargoItem } from '../../cargo/types';
import type { CareerBadgeId, RouteEconomics } from '../../game/career';
import type { ContractCompletionResult } from '../../game/contracts';
import type { TrackStartPreset } from '../../game/drivingTests';
import {
  buildRouteReport,
  computeFuelStep_l,
  computeRoutePayloadTon,
  evaluateBridgeCrossing,
  evaluateRouteInspection,
  evaluateStop1Live,
  getRouteById,
  initRouteRunState,
  projectOntoRoute,
  routeWorldPoint,
  type RouteDefinition,
  type RouteRunState,
  type Stop1AxleSnapshot,
} from '../../game/route';
import {
  initRouteEventsState,
  stepRouteEvents,
  type RouteEventsState,
  type RouteEventsStepResult,
} from '../../game/routeEvents';
import {
  analyzeRouteTelemetry,
  createTelemetryRecorder,
  recordTelemetrySample,
  type EcoCoachReport,
  type RouteTelemetryRecorder,
} from '../../game/telemetry';
import { forwardVector, type DriveCarParams, type DriveOutput, type DriveState } from '../../physics/drive';
import {
  HCT_PRESETS,
  type HctPresetId,
  type MultiArticulationState,
} from '../../physics/multiArticulation';
import {
  initTrafficState,
  stepTraffic,
  type TrafficDensity,
  type TrafficPlayerObstacle,
  type TrafficState,
} from '../../physics/traffic';
import type { TrailerPresetId } from '../../physics/trailer';
import { G } from '../../physics/units';
import type { RouteHudSnapshot } from '../components/RouteHud';
import { sfx } from '../sound';
import type { TruckGeometry } from './models';
import { buildRouteWorld, type RouteWorld } from './roadMesh';
import type { Scene3DProps, TestDriveSpec, Three } from './sceneTypes';
import { buildTrafficMeshes, type TrafficMeshRig } from './trafficMesh';

export interface DriveRouteDeps {
  t: Three;
  td: TestDriveSpec;
  g: TruckGeometry;
  propsRef: MutableRefObject<Scene3DProps>;
  treadDepthRef: MutableRefObject<number>;
  activeHctPresetId: HctPresetId | null;
  getFuelKind: () => 'diesel' | 'lng';
}

export interface RouteSubstepArgs {
  now: number;
  subDt: number;
  stepDs: number;
  hasPtFuel: boolean;
  stepFuelL: number;
  stepLngKg: number;
  st: DriveState;
  out: DriveOutput;
  curParams: DriveCarParams;
  off: number;
  throttle: number;
  activeTrailerId: TrailerPresetId;
  hctState: MultiArticulationState | null;
  unloadRequested: boolean;
}

export interface RouteSubstepResult {
  speedScale: number;
  newMass_kg: number | null;
}

export interface DriveRouteManager {
  readonly isRouteMode: boolean;
  readonly activeRoute: RouteDefinition;
  readonly routeWorld: RouteWorld | null;
  readonly trafficRig: TrafficMeshRig | null;
  readonly routeRun: RouteRunState;
  readonly routeEvents: RouteEventsState;
  readonly lastRouteEvt: RouteEventsStepResult | null;
  readonly trafficState: TrafficState;
  routeElevY: number;
  routeSlopePct: number;
  showToast: (msg: string, ms?: number) => void;
  routeElevAt: (wx: number, wz: number) => number;
  isOutOfBounds: (s: DriveState, off: number) => boolean;
  logHctRollover: () => void;
  resetForSpawn: (activeTrailerId: TrailerPresetId) => {
    startPreset: TrackStartPreset;
    sp: ReturnType<typeof routeWorldPoint>;
  };
  stepSubstep: (args: RouteSubstepArgs) => RouteSubstepResult;
  cycleTrafficDensity: () => void;
  buildHudSnapshot: (now: number, st: DriveState, offNow: number) => RouteHudSnapshot;
  dispose: () => void;
}

export function createDriveRouteManager(deps: DriveRouteDeps): DriveRouteManager {
  const { t, td, g, propsRef, treadDepthRef, activeHctPresetId, getFuelKind } = deps;
  const isRouteMode = Boolean(td.routeMode);
  const activeRoute = getRouteById(td.routeId);
  const routeEventsOn = td.routeEventsEnabled ?? true;

  const prevCamFar = t.camera.far;
  const prevFogFar = t.scene.fog instanceof THREE.Fog ? t.scene.fog.far : null;
  const prevFogNear = t.scene.fog instanceof THREE.Fog ? t.scene.fog.near : null;
  const prevTreadBeforeRoute = treadDepthRef.current;
  if (isRouteMode && td.fleetTreadDepth_mm != null && Number.isFinite(td.fleetTreadDepth_mm)) {
    treadDepthRef.current = td.fleetTreadDepth_mm;
  }

  let routeWorld: RouteWorld | null = null;
  let trafficRig: TrafficMeshRig | null = null;
  let routeItems: CargoItem[] = (td.routeCargoItems ?? propsRef.current.items).map((it) => ({ ...it }));
  const currentRoutePayloadTon = () =>
    computeRoutePayloadTon({
      truckItems: routeItems,
      hctUnitItems: activeHctPresetId ? td.hctUnitItems : null,
      trailerItems: !activeHctPresetId && td.routeTrailerId ? td.routeTrailerItems : null,
    });
  let routeStartPayloadTon = currentRoutePayloadTon();
  let routeRun: RouteRunState = initRouteRunState(
    routeItems.some((it) => it.loaded && it.stop === 1),
    getFuelKind(),
    activeRoute,
  );
  let routeEvents: RouteEventsState = initRouteEventsState(activeRoute, routeEventsOn);
  let lastRouteEvt: RouteEventsStepResult | null = null;
  let routeTel: RouteTelemetryRecorder = createTelemetryRecorder(30);
  let routeReport: ReturnType<typeof buildRouteReport> | null = null;
  let lastRouteEconomics: RouteEconomics | null = null;
  let lastContractEval: ContractCompletionResult | null = null;
  let lastEcoCoach: EcoCoachReport | null = null;
  let lastWearSummary: { tyreWear_mm: number; brakeWear_pct: number } | null = null;
  let lastRouteBalance_kr: number | null = null;
  let lastRouteNewBest = false;
  let lastRouteBadges: CareerBadgeId[] = [];
  let stop1DiffSlip: { before: Stop1AxleSnapshot[]; after: Stop1AxleSnapshot[]; unloadedKg: number; until: number } | null = null;
  let policeSlipUntil = 0;
  let routeToastMsg: string | null = null;
  let routeToastUntil = 0;
  let routeElevY = 0;
  let routeSlopePct = 0;
  let trafficDensityNow: TrafficDensity = td.trafficDensity ?? 'normal';
  let trafficState: TrafficState = isRouteMode
    ? initTrafficState(activeRoute, trafficDensityNow)
    : { density: 'none', vehicles: [], collisionCooldown_s: 0 };

  if (isRouteMode) {
    t.yard.group.visible = false;
    t.dock.group.visible = false;
    if (t.reflector) t.reflector.visible = false;
    t.camera.far = Math.max(t.camera.far, 900);
    t.camera.updateProjectionMatrix();
    if (t.scene.fog instanceof THREE.Fog) {
      t.scene.fog.near = 180;
      t.scene.fog.far = 720;
    }
    routeWorld = buildRouteWorld(t.cache, activeRoute, {
      asphaltMat: t.asphaltPbr.material,
      waterMat: t.matLib.waterPool,
      eventsEnabled: routeEventsOn,
    });
    routeWorld.setNightMode((propsRef.current.timeOfDay ?? 'day') !== 'day');
    trafficRig = buildTrafficMeshes(t.cache, 24);
    t.scene.add(routeWorld.group, trafficRig.group);
  }

  const showToast = (msg: string, ms = 6500) => {
    routeToastMsg = msg;
    routeToastUntil = performance.now() + ms;
  };

  const routeElevAt = (wx: number, wz: number) =>
    isRouteMode ? projectOntoRoute(activeRoute, wx, wz, routeRun.s).sample.y : 0;

  const isOutOfBounds = (s: DriveState, off: number) => {
    const [hfx, hfz] = forwardVector(s.heading);
    const proj = projectOntoRoute(activeRoute, s.x + off * hfx, s.z + off * hfz, routeRun.s);
    return Math.abs(proj.lateralOffset_m) > 27;
  };

  const logHctRollover = () => {
    if (isRouteMode && !routeRun.completed) {
      routeRun.violations.push({
        s: routeRun.s,
        kind: 'trailer_rollover',
        message: 'Släpet välte i kurva (HCT-vältning).',
      });
      showToast('SLÄPET VÄLTE! Sänk farten i kurvor med hög tyngdpunkt.', 8000);
    }
  };

  const resetForSpawn = (activeTrailerId: TrailerPresetId) => {
    // Placera ruttstarten så att hela fordonståget (inkl. 34,5 m HCT) ligger på positivt s ≥ 8 m
    const trainLenStart =
      td.hctTotalLength_m ??
      (activeTrailerId !== 'none' ? 24.5 : (propsRef.current.vehicle.dimensions?.length_mm ?? 9900) / 1000);
    const startS = Math.max(16, Math.ceil(trainLenStart + 8));
    const sp = routeWorldPoint(activeRoute, startS, activeRoute.laneOffset_m);
    routeItems = (td.routeCargoItems ?? propsRef.current.items).map((it) => ({ ...it }));
    for (const it of routeItems) {
      const pal = t.pallets.get(it.id);
      if (pal) pal.visible = it.loaded;
    }
    routeStartPayloadTon = currentRoutePayloadTon();
    routeRun = initRouteRunState(
      routeItems.some((it) => it.loaded && it.stop === 1),
      getFuelKind(),
      activeRoute,
    );
    routeRun.s = startS;
    routeEvents = initRouteEventsState(activeRoute, routeEventsOn);
    lastRouteEvt = null;
    routeTel = createTelemetryRecorder(30);
    routeReport = null;
    lastRouteEconomics = null;
    lastContractEval = null;
    lastEcoCoach = null;
    lastWearSummary = null;
    lastRouteBalance_kr = null;
    lastRouteNewBest = false;
    lastRouteBadges = [];
    stop1DiffSlip = null;
    policeSlipUntil = 0;
    routeElevY = sp.y;
    routeSlopePct = sp.gradePct;
    trafficState = initTrafficState(activeRoute, trafficDensityNow);
    trafficRig?.update(trafficState, (propsRef.current.timeOfDay ?? 'day') !== 'day');
    showToast(`${activeRoute.name}: kör ut mot vägen och håll koll på skyltar, händelser och kontrollplatsen!`);
    return {
      startPreset: {
        id: 'dock' as const,
        label: 'Ruttstart',
        short: 'Rutt',
        frontX: sp.x,
        frontZ: sp.z,
        heading: sp.heading,
        startV: 0,
        hint: '',
      },
      sp,
    };
  };

  const stepSubstep = (args: RouteSubstepArgs): RouteSubstepResult => {
    let speedScale = 1;
    let newMass_kg: number | null = null;
    if (!isRouteMode || routeRun.completed) return { speedScale, newMass_kg };

    const { now, subDt, stepDs, hasPtFuel, stepFuelL, stepLngKg, st, out, curParams, off, throttle, activeTrailerId, hctState, unloadRequested } = args;
    const [rfx, rfz] = forwardVector(st.heading);
    const frontXNow = st.x + off * rfx;
    const frontZNow = st.z + off * rfz;
    const proj = projectOntoRoute(activeRoute, frontXNow, frontZNow, routeRun.s);
    routeRun.s = proj.s;
    if (proj.s > routeRun.maxS) routeRun.maxS = proj.s;
    routeRun.lateralOffset_m = proj.lateralOffset_m;
    routeRun.elapsed_s += subDt;
    routeRun.distanceDriven_m += stepDs;
    if (hasPtFuel) {
      routeRun.fuelUsed_l += stepFuelL;
      routeRun.lngUsed_kg += stepLngKg;
    } else {
      const pwrKw = Math.max(12, out.enginePower_kW ?? 45);
      routeRun.fuelUsed_l += computeFuelStep_l(pwrKw, subDt);
    }
    if (out.brakeTemp_C > routeRun.peakBrakeTemp_C) routeRun.peakBrakeTemp_C = out.brakeTemp_C;
    const rRatio = out.rollRatio ?? 0;
    if (rRatio > routeRun.peakRollRatio) routeRun.peakRollRatio = rRatio;
    const combGNow = Math.hypot(out.ax, out.ay) / G;
    if (combGNow > (routeRun.peakCombinedG ?? 0)) routeRun.peakCombinedG = combGNow;
    if (routeRun.speedViolationCooldown_s > 0) routeRun.speedViolationCooldown_s -= subDt;

    // Stega dynamiska väghändelser (ATK, TMA, LGF-traktor, tjälskott, korsande älg, vind/blankis/grus/väderfronter)
    const trainLenForEvt =
      td.hctTotalLength_m ??
      (activeTrailerId !== 'none' ? 24.5 : (propsRef.current.vehicle.dimensions?.length_mm ?? 9900) / 1000);
    const evtRes = stepRouteEvents(
      routeEvents,
      activeRoute,
      {
        sFront: proj.s + g.frontOverhang,
        sRear: proj.s - Math.max(6, trainLenForEvt - g.frontOverhang),
        lateralOffset_m: proj.lateralOffset_m,
        speed_ms: st.v,
        halfWidth_m: g.extWidth * 0.5,
        frontX: frontXNow,
        frontZ: frontZNow,
        baseMu: curParams.mu,
      },
      subDt,
    );
    routeEvents = evtRes.state;
    lastRouteEvt = evtRes;
    recordTelemetrySample(routeTel, {
      s: proj.s,
      t_s: routeRun.elapsed_s,
      speed_kmh: Math.abs(st.v) * 3.6,
      speedLimit_kmh: evtRes.effectiveSpeedLimit_kmh,
      brakeTemp_C: out.brakeTemp_C,
      latG: Math.abs(out.ay) / G,
      longG: Math.abs(out.ax) / G,
      combinedG: combGNow,
      rpm: out.rpm,
      gear: out.gear,
      vebActive: out.retarderActive,
      gradePct: routeSlopePct,
      throttle,
    });
    for (const ci of evtRes.flashedCameraIndices) routeWorld?.triggerCameraFlash(ci);
    if (evtRes.newViolations.length > 0) routeRun.violations.push(...evtRes.newViolations);
    if (evtRes.cameraFineAdded_kr > 0) routeRun.cameraFines_kr += evtRes.cameraFineAdded_kr;
    if (evtRes.wildlifeSavedAdded > 0) routeRun.wildlifeSavedCount += evtRes.wildlifeSavedAdded;
    if (evtRes.wildlifeCollision) {
      speedScale *= 0.25;
      sfx.fail();
    } else if (evtRes.slowVehicleCollision) {
      speedScale *= 0.35;
      sfx.fail();
    } else if (evtRes.alertKind === 'camera_flash') {
      sfx.cameraFlash();
    } else if (evtRes.alertKind === 'wildlife_warn') {
      sfx.wildlifeAlert();
    } else if (evtRes.alertKind === 'collision') {
      sfx.cone();
    }
    if (evtRes.toast) showToast(evtRes.toast, 6500);

    // Fortkörningskontroll (+8 km/h tolerans, respekterar tillfällig sänkning vid vägarbete)
    const kmhNow = Math.abs(st.v) * 3.6;
    const limNow = evtRes.effectiveSpeedLimit_kmh;
    if (kmhNow > limNow + 8 && routeRun.speedViolationCooldown_s <= 0) {
      routeRun.violations.push({
        s: proj.s,
        kind: 'speeding',
        message: `Fortkörning ${Math.round(kmhNow)} km/h på ${limNow}-sträcka.`,
      });
      routeRun.speedViolationCooldown_s = 12;
      showToast(`Hastighetsöverträdelse (${Math.round(kmhNow)} / ${limNow} km/h)`, 4000);
    }

    // BK2-brokontroll (datadrivet från activeRoute.bridgeSpan, ej på BK4-omfarten)
    const brSpan = activeRoute.bridgeSpan;
    if (
      brSpan &&
      brSpan.style === 'truss_bk2' &&
      proj.s >= brSpan.sStart + 15 &&
      proj.s <= brSpan.sEnd - 15 &&
      !proj.onBk4Bypass &&
      !routeRun.bk2ViolationLogged
    ) {
      const vNow = propsRef.current.vehicle;
      const bridge = evaluateBridgeCrossing({
        vehicle: vNow,
        truckItems: routeItems,
        lifted: propsRef.current.lifted,
        localMaxLength_m: brSpan.localMaxLength_m,
        hct: activeHctPresetId
          ? {
              presetId: activeHctPresetId,
              unitItems: td.hctUnitItems ?? {},
              couplingPos_m: td.hctCouplingPos_m ?? null,
              customSemis: td.routeCustomSemis ?? null,
            }
          : null,
        ekipage:
          !activeHctPresetId && td.routeTrailerId
            ? {
                trailerId: td.routeTrailerId,
                trailerItems: td.routeTrailerItems ?? [],
                couplingPos_m: td.hctCouplingPos_m ?? null,
                ...(td.routeTrailerOverride ? { trailerOverride: td.routeTrailerOverride } : {}),
                ...(td.routeCustomTrailer ? { customTrailer: td.routeCustomTrailer } : {}),
              }
            : null,
      });
      if (!bridge.allowed) {
        routeRun.bk2ViolationLogged = true;
        routeRun.violations.push({ s: proj.s, kind: 'bk2_bridge', message: bridge.reason });
        sfx.fail();
        showToast(`BROÖVERTRÄDELSE: ${bridge.reason}`, 8000);
      }
    }

    // Polisens flygande kontrollplats (datadrivet s) – väger HELA fordonståget live + däckskick
    if (proj.s >= activeRoute.inspectionS - 20 && !routeRun.inspectionDone) {
      routeRun.inspectionDone = true;
      const vNow = propsRef.current.vehicle;
      const insp = evaluateRouteInspection({
        vehicle: vNow,
        remainingTruckItems: routeItems,
        roadClass: propsRef.current.roadClass,
        lifted: propsRef.current.lifted,
        securing: td.routeSecuring ?? null,
        treadDepth_mm: td.fleetTreadDepth_mm ?? null,
        hct: activeHctPresetId
          ? {
              presetId: activeHctPresetId,
              unitItems: td.hctUnitItems ?? {},
              couplingPos_m: td.hctCouplingPos_m ?? null,
              routeAllowance: proj.effectiveAllowance,
              equipmentPremises: td.hctPremises ?? null,
              customSemis: td.routeCustomSemis ?? null,
            }
          : null,
        ekipage:
          !activeHctPresetId && td.routeTrailerId
            ? {
                trailerId: td.routeTrailerId,
                trailerItems: td.routeTrailerItems ?? [],
                couplingPos_m: td.hctCouplingPos_m ?? null,
                trailerOverride: td.routeTrailerOverride ?? null,
                customTrailer: td.routeCustomTrailer ?? null,
              }
            : null,
      });
      routeRun.inspectionResult = insp;
      policeSlipUntil = now + 9500;
      if (insp.verdict === 'passed') {
        sfx.success();
        showToast('Polisens flygande kontroll: GODKÄND ✓ – lagliga axeltryck och säkrad last!', 7500);
      } else if (insp.verdict === 'indeterminate') {
        sfx.fail();
        showToast(
          `Polisens kontroll: KAN INTE FASTSTÄLLAS – ${insp.findings[0] ?? insp.securingNote}`,
          9500,
        );
      } else {
        sfx.fail();
        showToast(
          `Polisens kontroll UNDERKÄND ✕${insp.overloadFee_kr > 0 ? ` · Överlastavgift ${insp.overloadFee_kr.toLocaleString('sv-SE')} kr` : ''} – ${insp.findings[0] ?? insp.securingNote}`,
          9500,
        );
      }
    }

    // Stopp 1 live-delavlastning (datadrivet s) + animerad 3D-kundtruck + axeltrycks-diff
    if (unloadRequested) {
      const inStop1 = Math.abs(proj.s - activeRoute.stop1S) <= 55;
      if (inStop1 && Math.abs(st.v) < 0.9 && routeRun.hasStop1Cargo && !routeRun.stop1Done) {
        const vNow = propsRef.current.vehicle;
        const stop1Res = evaluateStop1Live({
          vehicle: vNow,
          items: routeItems,
          roadClass: propsRef.current.roadClass,
          lifted: propsRef.current.lifted,
        });
        const { outcome } = stop1Res;
        routeItems = outcome.remainingItems;
        routeRun.stop1Done = true;
        routeRun.stop1Outcome = outcome;
        routeWorld?.triggerStop1Forklift();
        stop1DiffSlip = {
          before: stop1Res.beforeAxles,
          after: stop1Res.afterAxles,
          unloadedKg: outcome.unloadedMass_kg,
          until: now + 9000,
        };
        for (const uid of outcome.unloadedIds) {
          const pal = t.pallets.get(uid);
          if (pal) pal.visible = false;
        }
        if (outcome.blockedNames.length > 0) {
          routeRun.violations.push({
            s: proj.s,
            kind: 'blocked_stop1',
            message: `${outcome.blockedNames.length} kolli till Stopp 1 var blockerade vid kundgården.`,
          });
        }
        newMass_kg = stop1Res.newMass_kg;
        sfx.place();
        showToast(
          `Stopp 1 lossat (−${Math.round(outcome.unloadedMass_kg).toLocaleString('sv-SE')} kg) · Nytt A1-tryck: ${Math.round(stop1Res.newA1Load_kg).toLocaleString('sv-SE')} kg${stop1Res.frontAxleOver ? ' ⚠ FRAMAXELÖVERLAST!' : ' ✓'}`,
          8500,
        );
      }
    }

    // Stopp 2 målgång (datadrivet s) → Transportrapport 3.0 + Färdskrivare + Åkeri/Körjournal
    if (proj.s >= activeRoute.totalLength_m - (activeRoute.stop2OffsetFromEnd_m + 65) && Math.abs(st.v) < 0.8) {
      routeRun.completed = true;
      recordTelemetrySample(
        routeTel,
        {
          s: proj.s,
          t_s: routeRun.elapsed_s,
          speed_kmh: Math.abs(st.v) * 3.6,
          speedLimit_kmh: evtRes.effectiveSpeedLimit_kmh,
          brakeTemp_C: out.brakeTemp_C,
          latG: Math.abs(out.ay) / G,
          longG: Math.abs(out.ax) / G,
          combinedG: combGNow,
          rpm: out.rpm,
          gear: out.gear,
          vebActive: out.retarderActive,
          gradePct: routeSlopePct,
          throttle,
        },
        true,
      );
      const endPayloadTon = currentRoutePayloadTon();
      const avgPayloadTon = routeRun.hasStop1Cargo
        ? 0.6 * routeStartPayloadTon + 0.4 * endPayloadTon
        : endPayloadTon;
      routeReport = buildRouteReport(routeRun, avgPayloadTon, activeRoute);
      lastEcoCoach = analyzeRouteTelemetry(routeTel.samples, routeReport);
      const effMassKg = newMass_kg ?? curParams.mass_kg;
      const careerRes = propsRef.current.onRouteCompleted?.(routeReport, {
        ecoCoach: lastEcoCoach,
        grossTon: effMassKg / 1000,
      });
      if (careerRes) {
        lastRouteEconomics = careerRes.economics;
        lastContractEval = careerRes.contractEval ?? null;
        lastWearSummary = careerRes.wearSummary ?? null;
        lastRouteBalance_kr = careerRes.balance_kr;
        lastRouteNewBest = careerRes.isNewBest;
        lastRouteBadges = careerRes.newlyUnlockedBadges;
      }
      if (routeReport.passed) sfx.success();
      else sfx.fail();
    }

    // IDM AI-trafiksteg + kollisionskontroll mot hela fordonståget
    const trainLenNow =
      td.hctTotalLength_m ??
      (activeTrailerId !== 'none' ? 24.5 : (propsRef.current.vehicle.dimensions?.length_mm ?? 9900) / 1000);
    const worldBoxes: { x: number; z: number; halfLen: number; halfWid: number; heading: number }[] = [
      { x: st.x, z: st.z, halfLen: Math.max(3.2, g.rearEnd * 0.5), halfWid: g.extWidth * 0.48, heading: st.heading },
    ];
    if (hctState && activeHctPresetId) {
      const specs = td.hctUnitSpecs && td.hctUnitSpecs.length > 0 ? td.hctUnitSpecs : HCT_PRESETS[activeHctPresetId].units;
      for (let ui = 0; ui < hctState.units.length; ui++) {
        const up = hctState.units[ui]!;
        const us = specs[ui]!;
        if (us.boxLength_m <= 0) continue;
        const [ufx, ufz] = forwardVector(up.heading);
        const midDist = us.boxLength_m * 0.5 - us.frontOverhangFromHitch_m;
        worldBoxes.push({
          x: up.hitchX - ufx * midDist,
          z: up.hitchZ - ufz * midDist,
          halfLen: us.boxLength_m * 0.48,
          halfWid: us.boxWidth_m * 0.48,
          heading: up.heading,
        });
      }
    }
    const playerObs: TrafficPlayerObstacle = {
      sFront: proj.s + g.frontOverhang,
      sRear: proj.s - Math.max(6, trainLenNow - g.frontOverhang),
      lateralOffset_m: proj.lateralOffset_m,
      speed_ms: Math.max(0, st.v * speedScale),
      worldBoxes,
    };
    const tfStep = stepTraffic(trafficState, activeRoute, playerObs, subDt);
    trafficState = tfStep.state;
    if (tfStep.collision) {
      routeRun.violations.push({
        s: proj.s,
        kind: 'ai_collision',
        message: `Kollision med ${tfStep.collision.label} (${tfStep.collision.relativeSpeed_kmh} km/h).`,
      });
      speedScale *= 0.35;
      sfx.fail();
      showToast(`Kollision med ${tfStep.collision.label}! Håll avstånd i körfältet.`, 6000);
    }

    return { speedScale, newMass_kg };
  };

  const cycleTrafficDensity = () => {
    const order: TrafficDensity[] = ['none', 'normal', 'dense'];
    trafficDensityNow = order[(order.indexOf(trafficDensityNow) + 1) % order.length]!;
    trafficState = initTrafficState(activeRoute, trafficDensityNow);
  };

  const buildHudSnapshot = (now: number, st: DriveState, offNow: number): RouteHudSnapshot => {
    const [hfx, hfz] = forwardVector(st.heading);
    const projHud = projectOntoRoute(activeRoute, st.x + offNow * hfx, st.z + offNow * hfz, routeRun.s);
    const toastActive = routeToastMsg && now < routeToastUntil ? routeToastMsg : null;
    const activeEventBadge =
      lastRouteEvt?.activeWildlifeLabel
        ? '🦌 Vilt på väg'
        : lastRouteEvt?.activeSlowVehicleLabel
          ? '🚜 LGF 30 km/h'
          : lastRouteEvt?.activeFrostHeaveLabel
            ? '⚠ Tjälskott'
            : lastRouteEvt?.activeRoadworkLabel
              ? '🚧 Vägarbete'
              : lastRouteEvt?.activeIceLabel
                ? '❄ Blankis'
                : lastRouteEvt?.activeWeatherKind === 'rain_squall'
                  ? '🌧 Regnskur'
                  : lastRouteEvt?.activeWeatherKind === 'snow_squall'
                    ? '🌨 Snödrev'
                    : lastRouteEvt?.activeWeatherKind === 'dense_fog'
                      ? '🌫 Dimma'
                      : lastRouteEvt?.activeGravelLabel
                        ? '🪨 Grusväg'
                        : lastRouteEvt?.activeWindLabel
                          ? `💨 Vind ${Math.round(lastRouteEvt.extraWindSpeed_ms)} m/s`
                          : null;
    const curContract = td.activeContract ?? null;
    return {
      routeId: activeRoute.id,
      s: projHud.s,
      totalLength_m: activeRoute.totalLength_m,
      lateralOffset_m: projHud.lateralOffset_m,
      segmentLabel: projHud.sample.segmentLabel,
      speedLimit_kmh: lastRouteEvt?.effectiveSpeedLimit_kmh ?? projHud.sample.speedLimit_kmh,
      effectiveRoadClass: projHud.effectiveRoadClass,
      onBk4Bypass: projHud.onBk4Bypass,
      gradePct: projHud.sample.gradePct,
      nextLandmarkLabel: projHud.nextLandmark?.landmark.short ?? null,
      nextLandmarkDist_m: projHud.nextLandmark?.distance_m ?? null,
      inStop1Zone: Math.abs(projHud.s - activeRoute.stop1S) <= 55,
      stopped: Math.abs(st.v) < 0.9,
      hasStop1Cargo: routeRun.hasStop1Cargo,
      stop1Done: routeRun.stop1Done,
      inspectionDone: routeRun.inspectionDone,
      inspectionResult: routeRun.inspectionResult,
      lastToast: toastActive,
      violationCount: routeRun.violations.length,
      trafficDensity: trafficDensityNow,
      hctLabel: activeHctPresetId ? HCT_PRESETS[activeHctPresetId].short : null,
      activeEventBadge,
      aiMarkers: trafficState.vehicles.slice(0, 12).map((v) => ({ s: v.s, direction: v.direction })),
      contractTitle: curContract?.title ?? null,
      contractEtaRemaining_s: curContract ? curContract.targetTime_s - routeRun.elapsed_s : null,
      contractMaxPeakG: curContract?.maxPeakG ?? null,
      livePeakG: routeRun.peakCombinedG ?? 0,
      stop1Diff:
        stop1DiffSlip && now < stop1DiffSlip.until
          ? { before: stop1DiffSlip.before, after: stop1DiffSlip.after, unloadedKg: stop1DiffSlip.unloadedKg }
          : null,
      policeSlipVisible: Boolean(routeRun.inspectionResult && now < policeSlipUntil),
      report: routeReport,
      economics: lastRouteEconomics,
      contractEval: lastContractEval,
      ecoCoach: lastEcoCoach,
      wearSummary: lastWearSummary,
      careerBalance_kr: lastRouteBalance_kr,
      isNewBest: lastRouteNewBest,
      newlyUnlockedBadges: lastRouteBadges,
    };
  };

  const dispose = () => {
    treadDepthRef.current = prevTreadBeforeRoute;
    if (routeWorld) {
      t.scene.remove(routeWorld.group);
      routeWorld.dispose();
      routeWorld = null;
    }
    if (trafficRig) {
      t.scene.remove(trafficRig.group);
      trafficRig.dispose();
      trafficRig = null;
    }
    if (isRouteMode) {
      t.yard.group.visible = true;
      t.dock.group.visible = true;
      if (t.reflector) {
        const rdNowEnd = propsRef.current.road ?? 'dry';
        t.reflector.visible = propsRef.current.wetReflections !== false && (rdNowEnd === 'wet' || rdNowEnd === 'ice');
      }
      t.camera.far = prevCamFar;
      t.camera.updateProjectionMatrix();
      if (t.scene.fog instanceof THREE.Fog && prevFogNear !== null && prevFogFar !== null) {
        t.scene.fog.near = prevFogNear;
        t.scene.fog.far = prevFogFar;
      }
      t.truck.rig.rotation.set(0, 0, 0);
      for (const pal of t.pallets.values()) pal.visible = true;
    }
  };

  return {
    isRouteMode,
    activeRoute,
    get routeWorld() {
      return routeWorld;
    },
    get trafficRig() {
      return trafficRig;
    },
    get routeRun() {
      return routeRun;
    },
    get routeEvents() {
      return routeEvents;
    },
    get lastRouteEvt() {
      return lastRouteEvt;
    },
    get trafficState() {
      return trafficState;
    },
    get routeElevY() {
      return routeElevY;
    },
    set routeElevY(v: number) {
      routeElevY = v;
    },
    get routeSlopePct() {
      return routeSlopePct;
    },
    set routeSlopePct(v: number) {
      routeSlopePct = v;
    },
    showToast,
    routeElevAt,
    isOutOfBounds,
    logHctRollover,
    resetForSpawn,
    stepSubstep,
    cycleTrafficDensity,
    buildHudSnapshot,
    dispose,
  };
}
