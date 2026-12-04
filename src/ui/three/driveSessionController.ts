/**
 * Realtids-provkörnings- och ruttlägeskontroller för 3D-scenen:
 * - 4-DOF fordonsfysik, däck/broms/växellåda, ECAS, vind och lutning
 * - Levande lastfysik (friktion, surrning, vätskeskvalp, koner)
 * - Släp/VBG-koppling och 1–3-leds HCT-ekipage
 * - 3 svenska rutter med väghändelser, IDM AI-trafik och Eco-coach-telemetri
 * - Drivline-HUD, backspeglar (PIP), kamera, ljud och tangentbord/mus/gamepad/touch
 */
import type { Dispatch, MutableRefObject, SetStateAction } from 'react';
import * as THREE from 'three';
import { cargoSpaceOf } from '../../cargo/scenario';
import type { CargoItem } from '../../cargo/types';
import type { CareerBadgeId, RouteEconomics } from '../../game/career';
import type { ContractCompletionResult } from '../../game/contracts';
import {
  BLOWOUT_ZONE,
  DOWNHILL_FADE_ZONE,
  HILL_CLIMB_ZONE,
  initDrivingTests,
  SPLIT_MU_ZONE,
  stepDrivingTests,
  TRACK_PRESETS,
  updateTrackRecord,
  WATER_POOL_ZONE,
  type TrackId,
  type TrackStartPreset,
} from '../../game/drivingTests';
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
  routeIsoClassAt,
  routeRoadSurfaceImpulse_m,
  routeWorldPoint,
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
import { stepCargoDyn } from '../../physics/cargoDynamics';
import {
  evaluateCouplingAlignment,
  parkTrailerFromState,
  type CouplingAlignment,
  type ParkedTrailer,
} from '../../physics/couplingDock';
import { stepEcasAutoLevel } from '../../physics/dockLeveling';
import {
  forwardVector,
  stepDrive,
  type DriveCarParams,
  type DriveOutput,
  type DriveState,
  type LiveAxleWheels,
} from '../../physics/drive';
import {
  initDriverControlState,
  initGamepadEdgeTracker,
  pollGamepadInput,
  predictVehicleTrajectory,
  stepDriverControls,
} from '../../physics/driverControls';
import {
  HCT_PRESETS,
  initMultiArticulationState,
  stepMultiArticulation,
  type HctPresetId,
  type MultiArticulationState,
  type MultiArticulationStepOutput,
} from '../../physics/multiArticulation';
import { PNEUMATIC_MODEL } from '../../physics/pneumatics';
import { computeEngineCurvePoints, resolvePowertrain } from '../../physics/powertrain';
import { ROAD } from '../../physics/road';
import { initSloshSystem, stepSloshSystem } from '../../physics/slosh';
import {
  bumpElevationAt,
  initSuspensionState,
  isoRoadElevation,
  stepSuspension,
} from '../../physics/suspension';
import { effectiveTagSteered, evaluateTrailerAxleLift } from '../../physics/tractionAssist';
import {
  initTrafficState,
  stepTraffic,
  type TrafficDensity,
  type TrafficPlayerObstacle,
  type TrafficState,
} from '../../physics/traffic';
import {
  applyTrailerLoadPreset,
  computeTrailerAxleLoads,
  initTrailerState,
  stepTrailer,
  TRAILER_PRESETS,
  type TrailerLoadPreset,
  type TrailerOutput,
  type TrailerPresetId,
  type TrailerSpec,
  type TrailerState,
} from '../../physics/trailer';
import { ackermannAngles, rearSteerAngle } from '../../physics/turning';
import { computeTyreDeflection, roadMicroElevation } from '../../physics/tyres';
import { G } from '../../physics/units';
import { computeWindForces, gustAtTime, WIND_PRESETS, type WindPresetId } from '../../physics/wind';
import { ACTIVE_LAMP_EMISSIVE_INTENSITY } from '../../rendering/materials/MaterialLibrary';
import { KEYS, writeJson } from '../../state/store';
import { applyTrailerSpecOverride } from '../../vehicles/chassisLab';
import type { PowertrainHudSample, PowertrainLiveTelemetry } from '../components/PowertrainHud';
import { createDriveAudio, sfx } from '../sound';
import { DEFAULT_CAMERA_SETTINGS, type CameraSettings } from './cameraConfig';
import { buildDriveCargoDynamics, createDriveEffects } from './driveSessionVisuals';
import {
  buildHctUnits,
  buildTrailer,
  setDoors,
  setTailLift,
  setTrailerAxleLiftVisual,
  setTrailerCargoVisual,
  setTrailerDockGear,
  setTrailerXray,
  syncTruckAxleGeometry,
  type HctUnitsModel,
  type TrailerModel,
  type TruckModel,
  type truckGeometry,
} from './models';
import { buildRouteWorld, type RouteWorld } from './roadMesh';
import { SAG_DYN, TOD, type DriveCam, type Quality, type Scene3DProps, type TestDriveSpec, type Three, type View } from './sceneTypes';
import { buildTrafficMeshes, type TrafficMeshRig } from './trafficMesh';
import type { DriveControlsState } from './useDriveControlsState';

export interface DriveSessionContext {
  three: Three;
  testDrive: TestDriveSpec;
  geo: ReturnType<typeof truckGeometry>;
  quality: Quality;
  propsRef: MutableRefObject<Scene3DProps>;
  camSettingsRef: MutableRefObject<CameraSettings>;
  viewRef: MutableRefObject<View>;
  localOf: (it: CargoItem) => THREE.Vector3;
  snapCamera: (v: View) => void;
  tailLiftTargetRef: MutableRefObject<{ deploy: number; drop: number }>;
  setTailLiftMode: Dispatch<SetStateAction<'stowed' | 'level' | 'ground'>>;
  drive: DriveControlsState;
}

export function startDriveSession(ctx: DriveSessionContext): () => void {
  const {
    three: t,
    testDrive: td,
    geo,
    quality,
    propsRef,
    camSettingsRef,
    viewRef,
    localOf,
    snapCamera,
    tailLiftTargetRef,
    setTailLiftMode,
    drive,
  } = ctx;
  const { W, front, floorY, rearEnd } = geo;
  const {
    engineHudOpenRef,
    ptHistFlushRef,
    driveRecenterRef,
    setPtHistory,
    setRouteHudSnap,
    routeUnloadPendingRef,
    routeRestartPendingRef,
    routeTrafficCycleRef,
    setTestHud,
    setDriveCam,
    driveCamRef,
    setXrayBox,
    xrayBoxRef,
    setEscEnabled,
    escEnabledRef,
    setDiffLock,
    diffLockRef,
    setGradePct,
    gradePctRef,
    setIsoRoadClass,
    isoRoadClassRef,
    setTreadDepthMm,
    treadDepthRef,
    setBlowoutWheel,
    blowoutRef,
    setTrailerBrakeMode,
    trailerBrakeModeRef,
    setTrailerLoadPreset,
    trailerLoadRef,
    setActiveTrack,
    pendingTrackRef,
    setTrailerId,
    trailerIdRef,
    pendingTrailerRef,
    setWindId,
    windIdRef,
    setManualGear,
    manualGearRef,
    liveGearRef,
    reverseGearRef,
    isReverseRef,
    setVebStage,
    vebStageRef,
    setCruiseEnabled,
    cruiseEnabledRef,
    setCruiseTargetKmh,
    cruiseTargetRef,
    setDollyLock,
    dollyLockRef,
    setMirrorMode,
    mirrorModeRef,
    setTrajMode,
    trajModeRef,
    setMouseSteer,
    mouseSteerRef,
    mouseSteerValRef,
    mouseCenterClientXRef,
    setReverseHoldSteer,
    reverseHoldSteerRef,
    setDriveMode,
    driveModeRef,
    setCrawlerGear,
    crawlerGearRef,
    setTractionAssist,
    tractionAssistRef,
    setTrailerAxleLiftMode,
    trailerAxleLiftRef,
    setTagReverseLock,
    tagReverseLockRef,
    setBlinkerMode,
    blinkerModeRef,
    blinkerArmedSteerRef,
    setHighBeam,
    highBeamRef,
    setWorkLights,
    workLightsRef,
    pendingCoupleToggleRef,
    setTrackRecords,
    trackRecordsRef,
    cycleDriveMode,
    toggleCrawlerGear,
    toggleTractionAssist,
    cycleTrailerAxleLift,
    toggleTagReverseLock,
    toggleBlinker,
    toggleHighBeam,
    toggleWorkLights,
    cycleVebStage,
    toggleCruise,
    adjustCruiseKmh,
    toggleDollyLock,
    cycleMirrorMode,
    cycleTrajMode,
    toggleMouseSteer,
    toggleReverseHoldSteer,
    toggleXrayBox,
    toggleEsc,
    toggleDiffLock,
    shiftManualGear,
    toggleManualMode,
    cycleDriveCam,
    setEngineHudOpen,
    setTouchPressed,
    setAnalogSteer,
    touchCtrlRef,
  } = drive;

  let curParams: DriveCarParams = td.params;
  let tagLiftedLive = td.altLifted ? td.altLifted.initiallyLifted : false;
  const a1X = () => (propsRef.current.vehicle.axles[0]?.position_mm ?? 0) / 1000;
  const refOffset = () => a1X() + (curParams.chassis ? curParams.chassis.a_m : curParams.wheelbase);
  const truckLiveSig = () => {
    const p = propsRef.current.testDrive?.params;
    const vNow = propsRef.current.vehicle;
    const axSig = vNow.axles.map((a) => `${a.id}:${a.position_mm}:${a.steered ? 1 : 0}`).join(',');
    return `${axSig}|${p?.wheelbase.toFixed(4) ?? ''}|${p?.frontLoad_kg?.toFixed(0) ?? ''}|${p?.driveLoad_kg.toFixed(0) ?? ''}|${p?.chassis?.scrubArm_kgm?.toFixed(1) ?? ''}`;
  };
  let lastTruckLiveSig = truckLiveSig();
  let lastTrailerLiveSig = '';
  const g = geo;
  const initRoll = td.params.chassis
    ? (-td.params.mass_kg * G * td.params.chassis.cogY_m) /
      Math.max(100_000, td.params.chassis.rollStiffness_NmPerRad - td.params.mass_kg * G * td.params.chassis.rollArm_m)
    : 0;
  // Utgångsläge: bilen vid kajen eller vald snabbstart på provbanan (i 4-DOF är st.x/st.z tyngdpunkten)
  const makeStart = (preset?: TrackStartPreset): DriveState => {
    const h = preset?.heading ?? 0;
    const [fx0, fz0] = forwardVector(h);
    const off0 = refOffset();
    const frontX = preset?.frontX ?? 0;
    const frontZ = preset?.frontZ ?? 0;
    const v0 = preset?.startV ?? 0;
    const startGear = v0 > 13 ? 9 : v0 > 9 ? 7 : v0 > 5 ? 5 : 1;
    return {
      x: frontX - off0 * fx0,
      z: frontZ - off0 * fz0,
      heading: h,
      v: v0,
      steer: 0,
      vy: 0,
      yawRate: 0,
      roll: initRoll,
      rollRate: 0,
      pitch: 0,
      pitchRate: 0,
      gear: startGear,
      rpm: v0 > 0 ? 1350 : 650,
      shiftTimer: 0,
      brakeTemp_C: 40,
      airPressure_bar: PNEUMATIC_MODEL.nominalPressure_bar,
      brakeChamber: 0,
      compressorOn: false,
    };
  };
  let st = makeStart();
  let reverse = false;
  let tipped = false;
  let travelled = 0;
  let driveElapsed_s = 0;
  let cabPitch = 0;
  let cabPitchRate = 0;
  let cabRoll = 0;
  let cabRollRate = 0;
  let last = performance.now();
  let hudAt = 0;
  let lastImpactAudio = 0;
  let lastBumpAudio = 0;
  let conesKnocked = 0;
  let prevFrontBump = -1;
  let prevRearBump = -1;
  const lastEvent: Record<string, number> = {};
  const keys = new Set<string>();
  const base = { tSagF: t.anim.tSagF, tSagR: t.anim.tSagR, tRoll: t.anim.tRoll };

  // Initiera realtids-lastfysik (inkl. ändlig klämkraft från överfallssurrning!) + Housner vätskeskvalp (IBC) + körprov
  const sp0 = cargoSpaceOf(propsRef.current.vehicle);
  const rollAxisHeight_m = td.params.chassis ? td.params.chassis.cogHeight_m - td.params.chassis.rollArm_m : 0.72;
  const makeCargoDyn = () =>
    buildDriveCargoDynamics(
      propsRef.current.items,
      sp0,
      td,
      propsRef.current.lashed ?? new Set<string>(),
      propsRef.current.lashing,
      rollAxisHeight_m,
    );
  const makeSlosh = () => initSloshSystem(propsRef.current.items, td.params.mass_kg, td.floorHeight_m, rollAxisHeight_m);
  const itemRotatedById = new Map(propsRef.current.items.map((it) => [it.id, it.rotated]));
  let cargoDyn = makeCargoDyn();
  let slosh = makeSlosh();
  let dTests = initDrivingTests();
  let lastWasRecord = false;
  let pendingRollImp = 0;
  let pendingPitchImp = 0;

  // 3D-släp och släptillstånd (centralaxelkärra 12/18 t samt 24 m / 25,25 m BK4 fullsläp) + parkerat frånkopplat släp (VBG)
  let activeTrailerId: TrailerPresetId = 'none';
  let trailerModel: TrailerModel | null = null;
  let trailerState: TrailerState | null = null;
  let trailerOut: TrailerOutput | null = null;
  let lastTrailerLoad: TrailerLoadPreset = 'balanced';
  let parkedTrailer: ParkedTrailer | null = null;
  let parkedTrailerModel: TrailerModel | null = null;
  let lastCouplingAlign: CouplingAlignment | null = null;
  let lastTrailerAxleLifted = false;
  const disposeModelObj = (m: TrailerModel) => {
    t.scene.remove(m.rig);
    m.rig.traverse((o) => {
      const ms = o as THREE.Mesh;
      if (ms.geometry && !t.cache.hasGeo(ms.geometry)) ms.geometry.dispose();
    });
    t.matLib.releaseMaterial(m.rearLamp);
    t.matLib.releaseMaterial(m.reverseLamp);
  };
  const disposeParkedTrailer = () => {
    if (parkedTrailerModel) {
      disposeModelObj(parkedTrailerModel);
      parkedTrailerModel = null;
    }
    parkedTrailer = null;
    lastCouplingAlign = null;
  };
  const disposeTrailer = () => {
    if (trailerModel) {
      disposeModelObj(trailerModel);
      trailerModel = null;
    }
    trailerState = null;
    trailerOut = null;
    activeTrailerId = 'none';
  };
  const hitchWorldNow = (): [number, number] => {
    const [hfx, hfz] = forwardVector(st.heading);
    const arm = g.rearEnd - refOffset();
    return [st.x - arm * hfx, st.z - arm * hfz];
  };
  const attachParkedTrailer = () => {
    if (!parkedTrailer || !parkedTrailerModel) return;
    const [hx, hz] = hitchWorldNow();
    const pid = parkedTrailer.id;
    const spec = resolveTrailerSpec(pid);
    trailerModel = parkedTrailerModel;
    parkedTrailerModel = null;
    setTrailerDockGear(trailerModel, false, 0);
    trailerState = {
      heading: parkedTrailer.heading,
      yawRate: 0,
      dollyHeading: parkedTrailer.dollyHeading,
      dollyYawRate: 0,
      roll: 0,
      rollRate: 0,
      hitchX: hx,
      hitchZ: hz,
      turntableX: parkedTrailer.turntableX,
      turntableZ: parkedTrailer.turntableZ,
      travelled: 0,
      peakTruckAy: 0,
      peakTrailerAy: 0,
      brakeTemp_C: 40,
      airPressure_bar: 9.8,
      brakeChamber: 0,
    };
    trailerOut = null;
    activeTrailerId = pid;
    trailerIdRef.current = pid;
    setTrailerId(pid);
    lastTrailerLiveSig = trailerSpecSig(spec);
    parkedTrailer = null;
    lastCouplingAlign = null;
    sfx.vbgLatch(true);
  };
  const doPhysicalToggleCouple = () => {
    if (activeTrailerId !== 'none' && trailerState && trailerModel) {
      if (Math.abs(st.v) > 0.7) {
        sfx.error();
        return;
      }
      disposeParkedTrailer();
      parkedTrailer = parkTrailerFromState(activeTrailerId, resolveTrailerSpec(activeTrailerId), trailerState);
      parkedTrailerModel = trailerModel;
      setTrailerDockGear(parkedTrailerModel, true, 0);
      setTrailerAxleLiftVisual(parkedTrailerModel, null);
      trailerModel = null;
      trailerState = null;
      trailerOut = null;
      activeTrailerId = 'none';
      trailerIdRef.current = 'none';
      setTrailerId('none');
      if (dollyLockRef.current) {
        dollyLockRef.current = false;
        setDollyLock(false);
      }
      sfx.vbgLatch(false);
      return;
    }
    if (parkedTrailer && parkedTrailerModel) {
      const [hx, hz] = hitchWorldNow();
      const align = evaluateCouplingAlignment(hx, hz, st.heading, st.v, parkedTrailer);
      lastCouplingAlign = align;
      if (align.canLatch) {
        attachParkedTrailer();
      } else {
        sfx.error();
      }
    }
  };
  const resolveTrailerSpec = (id: Exclude<TrailerPresetId, 'none'>): TrailerSpec => {
    const tdNow = propsRef.current.testDrive ?? td;
    if (tdNow.loadedTrailerSpec && tdNow.loadedTrailerSpec.id === id) return tdNow.loadedTrailerSpec;
    const ov = propsRef.current.chassisLab?.trailer?.[id];
    const baseWithLab = applyTrailerSpecOverride(TRAILER_PRESETS[id], ov);
    return applyTrailerLoadPreset(baseWithLab, trailerLoadRef.current);
  };
  // Endast geometrin styr 3D-modellen (lastfördelningsval byter inte släpmodell → ingen onödig ombyggnad)
  const trailerSpecSig = (sp: TrailerSpec) =>
    `${sp.id}|${sp.hitchToAxle_m.toFixed(3)}|${(sp.dollyHitchToAxle_m ?? 0).toFixed(3)}|${(sp.turntableToRearAxle_m ?? 0).toFixed(3)}|${sp.bogieSpread_m.toFixed(3)}`;
  const rebuildTrailerVisualInPlace = (spec: TrailerSpec) => {
    if (!trailerModel || !trailerState) return;
    t.scene.remove(trailerModel.rig);
    trailerModel.rig.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.geometry && !t.cache.hasGeo(m.geometry)) m.geometry.dispose();
    });
    t.matLib.releaseMaterial(trailerModel.rearLamp);
    t.matLib.releaseMaterial(trailerModel.reverseLamp);
    trailerModel = buildTrailer(spec, t.cache, t.matLib);
    setTrailerCargoVisual(trailerModel, trailerLoadRef.current);
    setTrailerXray(trailerModel, xrayBoxRef.current);
    t.scene.add(trailerModel.rig);
    trailerModel.rig.position.set(trailerState.hitchX, 0, trailerState.hitchZ);
    trailerModel.rig.rotation.y = trailerState.dollyHeading ?? trailerState.heading;
    if (trailerModel.boxRig) {
      trailerModel.boxRig.rotation.y = trailerState.heading - (trailerState.dollyHeading ?? trailerState.heading);
    }
    lastTrailerLiveSig = trailerSpecSig(spec);
  };

  const mountTrailer = (id: TrailerPresetId, resetTruckIfNearDock = true) => {
    disposeTrailer();
    disposeParkedTrailer();
    activeTrailerId = id;
    trailerIdRef.current = id;
    if (id !== 'full32' && id !== 'full38' && dollyLockRef.current) {
      dollyLockRef.current = false;
      setDollyLock(false);
    }
    if (id === 'none') return;
    const spec = resolveTrailerSpec(id);
    const isFullMount = id === 'full32' || id === 'full38';
    const safeFrontX = isFullMount ? -19 : -14;
    // Vid kajen står dragbilen backad mot betongkajen – flytta fram på öppen gård så hela 24/25,25 m-släpet står helt fritt från kajen!
    if (resetTruckIfNearDock && st.x > safeFrontX + 1 && Math.abs(st.z) < 8) {
      st = makeStart({ id: 'dock', label: '', short: '', frontX: safeFrontX, frontZ: 0, heading: 0, startV: 0, hint: '' });
    }
    trailerModel = buildTrailer(spec, t.cache, t.matLib);
    setTrailerCargoVisual(trailerModel, trailerLoadRef.current);
    setTrailerXray(trailerModel, xrayBoxRef.current);
    lastTrailerLoad = trailerLoadRef.current;
    t.scene.add(trailerModel.rig);
    trailerState = initTrailerState(st.x, st.z, st.heading, g.rearEnd - refOffset(), spec);
    trailerOut = null;
    trailerModel.rig.position.set(trailerState.hitchX, 0, trailerState.hitchZ);
    trailerModel.rig.rotation.y = trailerState.dollyHeading ?? trailerState.heading;
    if (trailerModel.boxRig) trailerModel.boxRig.rotation.y = 0;
    lastTrailerLiveSig = trailerSpecSig(spec);
  };

  // Spara pallarnas ursprungspositioner kanoniskt från items/localOf (fungerar även om Scene3D monterades om direkt in i Provkörning!)
  const origPalletPos = new Map<string, { x: number; y: number; z: number }>();
  for (const it of propsRef.current.items) {
    if (!it.loaded) continue;
    const lp = localOf(it);
    origPalletPos.set(it.id, { x: lp.x, y: lp.y, z: lp.z });
  }
  const resetPalletsAndCones = () => {
    cargoDyn = makeCargoDyn();
    slosh = makeSlosh();
    dTests = initDrivingTests();
    lastWasRecord = false;
    pendingRollImp = 0;
    pendingPitchImp = 0;
    for (const [id, pos] of origPalletPos) {
      const pal = t.pallets.get(id);
      if (pal) {
        pal.position.set(pos.x, pos.y, pos.z);
        pal.rotation.order = 'ZXY';
        pal.rotation.set(0, itemRotatedById.get(id) ? Math.PI / 2 : 0, 0);
        const liq = pal.userData.liquidPivot as THREE.Object3D | undefined;
        if (liq) liq.rotation.set(0, 0, 0);
        const rp = pal.userData.rollPivot as THREE.Object3D | undefined;
        if (rp) rp.rotation.set(0, 0, 0);
      }
    }
    for (const c of t.yard.cones) {
      c.knocked = false;
      c.mesh.rotation.set(0, 0, 0);
      c.mesh.position.y = 0;
    }
    conesKnocked = 0;
  };

  t.labels.visible = false;
  t.info.clear();
  t.marker.visible = false;
  t.anim.cam = null;
  t.driving = true;
  setTailLift(t.truck, 0, 0);
  t.truck.tailLift.slider.userData.animState = { deploy: 0, drop: 0 };
  tailLiftTargetRef.current = { deploy: 0, drop: 0 };
  setTailLiftMode('stowed');
  xrayBoxRef.current = false;
  setXrayBox(false);
  escEnabledRef.current = true;
  setEscEnabled(true);
  diffLockRef.current = false;
  setDiffLock(false);
  gradePctRef.current = 0;
  setGradePct(0);
  isoRoadClassRef.current = 'A';
  setIsoRoadClass('A');
  treadDepthRef.current = 10;
  setTreadDepthMm(10);
  blowoutRef.current = 'none';
  setBlowoutWheel('none');
  trailerBrakeModeRef.current = 'ebs';
  setTrailerBrakeMode('ebs');
  trailerLoadRef.current = 'balanced';
  setTrailerLoadPreset('balanced');
  let suspState = initSuspensionState();
  let suspOut = stepSuspension(
    suspState,
    {
      frontLeftRoad_m: 0,
      frontRightRoad_m: 0,
      driveLeftRoad_m: 0,
      driveRightRoad_m: 0,
      tagLeftRoad_m: 0,
      tagRightRoad_m: 0,
      frontLoad_kg: curParams.frontLoad_kg ?? 6500,
      driveLoad_kg: curParams.driveLoad_kg,
      tagLoad_kg: curParams.rearNonDrivenLoad_kg ?? 0,
      a_m: curParams.chassis?.a_m ?? 2.8,
      b_m: curParams.chassis?.b_m ?? 2.2,
      frontTrack_m: curParams.chassis?.frontTrack_m ?? 2.02,
      rearTrack_m: curParams.chassis?.rearTrack_m ?? 1.84,
      frontTwin: curParams.chassis?.frontTwin ?? false,
      driveTwin: curParams.chassis?.driveTwin ?? true,
      tagTwin: curParams.chassis?.tagTwin ?? false,
    },
    0,
  );
  manualGearRef.current = null;
  setManualGear(null);
  liveGearRef.current = 1;
  reverseGearRef.current = 1;
  vebStageRef.current = 0;
  setVebStage(0);
  cruiseEnabledRef.current = false;
  setCruiseEnabled(false);
  cruiseTargetRef.current = 60;
  setCruiseTargetKmh(60);
  dollyLockRef.current = false;
  setDollyLock(false);
  mirrorModeRef.current = 'auto';
  setMirrorMode('auto');
  trajModeRef.current = 'auto';
  setTrajMode('auto');
  mouseSteerRef.current = false;
  mouseSteerValRef.current = 0;
  setMouseSteer(false);
  reverseHoldSteerRef.current = true;
  setReverseHoldSteer(true);
  driveModeRef.current = 'standard';
  setDriveMode('standard');
  crawlerGearRef.current = false;
  setCrawlerGear(false);
  tractionAssistRef.current = false;
  setTractionAssist(false);
  trailerAxleLiftRef.current = 'off';
  setTrailerAxleLiftMode('off');
  tagReverseLockRef.current = false;
  setTagReverseLock(false);
  blinkerModeRef.current = 'off';
  blinkerArmedSteerRef.current = false;
  setBlinkerMode('off');
  highBeamRef.current = false;
  setHighBeam(false);
  workLightsRef.current = false;
  setWorkLights(false);
  pendingCoupleToggleRef.current = false;
  let lastBlinkSoundOn = false;
  let lastEcasPushAt = 0;
  let liveEcasMm = propsRef.current.ecasOffset_mm ?? 0;
  let ctrlState = initDriverControlState();
  const gpTracker = initGamepadEdgeTracker();
  let lastClunkAudio = 0;
  let bKeyDownAt = 0;
  let centerSteerFlag = false;
  let cabLookYaw = 0;
  let lastSteeringFeel_Nm = 0;
  const ptHistBuf: PowertrainHudSample[] = [];
  let lastPtHistAt = 0;
  const sideCurvePtsCache = {
    spec: curParams.powertrain,
    pts: curParams.powertrain ? computeEngineCurvePoints(curParams.powertrain, 60) : [],
  };
  setPtHistory([]);
  setActiveTrack('dock');
  pendingTrackRef.current = null;
  const initTr: TrailerPresetId = td.defaultTrailer ?? 'none';
  setTrailerId(initTr);
  pendingTrailerRef.current = null;
  if (initTr !== 'none') mountTrailer(initTr, true);
  const initWind: WindPresetId = td.defaultWind ?? 'calm';
  windIdRef.current = initWind;
  setWindId(initWind);
  const applyPanelMat = (xray: boolean) => {
    for (const pnl of t.truck.panels) {
      pnl.mesh.material = xray ? pnl.ghost : pnl.solid;
      pnl.mesh.castShadow = !xray;
    }
    if (trailerModel) setTrailerXray(trailerModel, xray);
  };
  applyPanelMat(false);
  let lastXray = false;

  setDoors(t.truck, 0);
  t.dock.lip.rotation.z = -Math.PI / 2;
  t.controls.enabled = false;
  const a1 = t.truck.axles[0];
  if (a1) for (const sp of a1.spinners) sp.rotation.order = 'YZX';
  // Medstyrande axlar bakom framaxeln får samma rotationsordning, så att styrning (Y) och rullning (Z) kan kombineras.
  let axleById = new Map(propsRef.current.vehicle.axles.map((a) => [a.id, a]));
  for (const ax of t.truck.axles) {
    if (ax === a1) continue;
    if (axleById.get(ax.id)?.steered !== true) continue;
    for (const sp of ax.spinners) sp.rotation.order = 'YZX';
  }
  const isAxleLiftedNow = (id: string) => {
    const tdNow = propsRef.current.testDrive ?? td;
    return tdNow.altLifted && id === tdNow.altLifted.axleId ? tagLiftedLive : propsRef.current.lifted.includes(id);
  };
  const syncTagVisual = () => {
    const tdNow = propsRef.current.testDrive ?? td;
    if (!tdNow.altLifted) return;
    const ax = t.truck.axles.find((x) => x.id === tdNow.altLifted!.axleId);
    if (ax) ax.group.position.y = ax.R + (tagLiftedLive ? 0.22 : 0);
  };
  const doToggleTagLift = () => {
    const tdNow = propsRef.current.testDrive ?? td;
    if (!tdNow.altLifted) return;
    tagLiftedLive = !tagLiftedLive;
    curParams = tagLiftedLive ? tdNow.altLifted.paramsWhenLifted : tdNow.altLifted.paramsWhenDown;
    syncTagVisual();
    sfx.air();
  };
  // Prediktiva 3D-spårband, däckspår-pool, vägspray och däck-/broms-/avgasrök (noll allokeringar per frame)
  const onSnow = (propsRef.current.road ?? 'dry') === 'snow';
  const fx = createDriveEffects(t.scene, quality, onSnow);
  const {
    TRAJ_STEPS,
    trajGroup,
    trajRearL,
    trajRearR,
    trajRearMid,
    trajFrontL,
    trajFrontR,
    skidGroup,
    skidGeo,
    skidMat,
    skidMarks,
    SPRAY_N,
    sprayPos,
    sprayVel,
    sprayLife,
    sprayAlpha,
    sprayPoints,
    SMOKE_N,
    smokePos,
    smokeVel,
    smokeLife,
    smokeMaxLife,
    smokeAlpha,
    smokeSize,
    smokePoints,
    spawnSmoke,
  } = fx;
  let sinceMark = 0;
  let sprayCursor = 0;
  let exhaustTimer = 0;
  let smokeTimer = 0;
  const wheelLoadForAxle = (ax: TruckModel['axles'][number], wl: DriveOutput['wheelLoads']): LiveAxleWheels | null => {
    if (ax === a1) return wl.front;
    if (axleById.get(ax.id)?.driven === true) return wl.drive;
    return wl.tag;
  };
  const placeSkid = (s: DriveState, o: DriveOutput) => {
    const targetAxles = o.absActive
      ? t.truck.axles.filter((ax) => !isAxleLiftedNow(ax.id))
      : o.skidding && o.skidMode === 'understeer'
        ? (a1 ? [a1] : [])
        : t.truck.axles.filter((ax) => axleById.get(ax.id)?.driven === true && !isAxleLiftedNow(ax.id));
    if (!targetAxles.length) return;
    const [fx, fz] = forwardVector(s.heading);
    const off = refOffset();
    const rx = s.x + off * fx;
    const rz = s.z + off * fz;
    const c = Math.cos(s.heading);
    const sn = Math.sin(s.heading);
    for (const ax of targetAxles) {
      const wl = wheelLoadForAxle(ax, o.wheelLoads);
      for (const w of ax.wheels) {
        // Hjul som lyft i luften lämnar inga gummispår i asfalten
        const wKg = wl ? (w.side === 'left' ? wl.left_kg : wl.right_kg) : 1000;
        if (wKg <= 10) continue;
        const lx = ax.x;
        const lz = w.pivot.position.z;
        const mark = new THREE.Mesh(skidGeo, skidMat);
        const mx = rx + lx * c + lz * sn;
        const mz = rz - lx * sn + lz * c;
        mark.position.set(mx, isRouteMode ? routeElevAt(mx, mz) + 0.048 : 0.005, mz);
        mark.rotation.order = 'YXZ';
        mark.rotation.set(0, s.heading, isRouteMode ? -Math.atan(routeSlopePct / 100) : 0);
        mark.raycast = () => undefined;
        skidGroup.add(mark);
        skidMarks.push(mark);
      }
    }
    while (skidMarks.length > 300) {
      const old = skidMarks.shift();
      if (old) skidGroup.remove(old);
    }
  };
  const driveAudio = createDriveAudio();
  let slipVis = 0;
  let brakeRun: { x0: number; z0: number; v0: number } | null = null;
  let lastStop: { kmh: number; dist_m: number } | null = null;
  let currentTrackId: TrackId = 'dock';
  driveCamRef.current = 'chase';
  setDriveCam('chase');
  sfx.air();
  const fire = (e: Parameters<NonNullable<Scene3DProps['onDriveEvent']>>[0]) => {
    const now = performance.now();
    if (now - (lastEvent[e] ?? -1e9) < 3000) return;
    lastEvent[e] = now;
    propsRef.current.onDriveEvent?.(e);
  };
  // Bilens hörn i världen (för krockkontroll)
  const corners = (s: DriveState) => {
    const [fx, fz] = forwardVector(s.heading);
    const off = refOffset();
    const ox = s.x + off * fx;
    const oz = s.z + off * fz;
    const c = Math.cos(s.heading);
    const sn = Math.sin(s.heading);
    const pts: [number, number][] = [];
    for (const lx of [-g.frontOverhang, g.rearEnd])
      for (const lz of [-g.extWidth / 2, g.extWidth / 2]) pts.push([ox + lx * c + lz * sn, oz - lx * sn + lz * c]);
    return pts;
  };
  const trailerCorners = (trSt: TrailerState | null) => {
    if (!trSt || !trailerModel) return [] as [number, number][];
    const refX = trailerModel.isFullTrailer ? (trSt.turntableX ?? trSt.hitchX) : trSt.hitchX;
    const refZ = trailerModel.isFullTrailer ? (trSt.turntableZ ?? trSt.hitchZ) : trSt.hitchZ;
    const minLx = trailerModel.isFullTrailer ? -1.1 : 1.0;
    const maxLx = trailerModel.isFullTrailer ? trailerModel.rearEnd - trailerModel.dollyOffsetX : trailerModel.rearEnd;
    const tc = Math.cos(trSt.heading);
    const tsn = Math.sin(trSt.heading);
    const hw = trailerModel.extWidth / 2;
    const pts: [number, number][] = [];
    for (const lx of [minLx, maxLx])
      for (const lz of [-hw, hw]) pts.push([refX + lx * tc + lz * tsn, refZ - lx * tsn + lz * tc]);
    return pts;
  };
  // --- v2.0.0–v2.2.0: Ruttläge (3 svenska rutter + väghändelser), IDM AI-trafik & 1–3-leds HCT-ekipage ---
  const isRouteMode = Boolean(td.routeMode);
  const activeRoute = getRouteById(td.routeId);
  const routeEventsOn = td.routeEventsEnabled ?? true;
  const activeHctPresetId: HctPresetId | null = td.hctPresetId ?? null;
  const prevCamFar = t.camera.far;
  const prevFogFar = t.scene.fog instanceof THREE.Fog ? t.scene.fog.far : null;
  const prevFogNear = t.scene.fog instanceof THREE.Fog ? t.scene.fog.near : null;
  let routeWorld: RouteWorld | null = null;
  let trafficRig: TrafficMeshRig | null = null;
  let hctModel: HctUnitsModel | null = null;
  let hctState: MultiArticulationState | null = null;
  let hctOut: MultiArticulationStepOutput | null = null;
  const hctUnitMasses: number[] =
    activeHctPresetId
      ? td.hctUnitMasses_kg ?? HCT_PRESETS[activeHctPresetId].units.map((u) => u.tare_kg)
      : [];
  let routeItems: CargoItem[] = (td.routeCargoItems ?? propsRef.current.items).map((it) => ({ ...it }));
  const currentRouteFuelKind = (): 'diesel' | 'lng' => curParams.powertrain?.fuelKind ?? 'diesel';
  const currentRoutePayloadTon = () =>
    computeRoutePayloadTon({
      truckItems: routeItems,
      hctUnitItems: activeHctPresetId ? td.hctUnitItems : null,
      trailerItems: !activeHctPresetId && td.routeTrailerId ? td.routeTrailerItems : null,
    });
  let routeStartPayloadTon = currentRoutePayloadTon();
  let routeRun: RouteRunState = initRouteRunState(
    routeItems.some((it) => it.loaded && it.stop === 1),
    currentRouteFuelKind(),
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
  const prevTreadBeforeRoute = treadDepthRef.current;
  if (isRouteMode && td.fleetTreadDepth_mm != null && Number.isFinite(td.fleetTreadDepth_mm)) {
    treadDepthRef.current = td.fleetTreadDepth_mm;
  }
  let routeToastMsg: string | null = null;
  let routeToastUntil = 0;
  let routeElevY = 0;
  let routeSlopePct = 0;
  let trafficDensityNow: TrafficDensity = td.trafficDensity ?? 'normal';
  let trafficState: TrafficState = isRouteMode
    ? initTrafficState(activeRoute, trafficDensityNow)
    : { density: 'none', vehicles: [], collisionCooldown_s: 0 };

  const showRouteToast = (msg: string, ms = 6500) => {
    routeToastMsg = msg;
    routeToastUntil = performance.now() + ms;
  };

  const hctHitchArmFromA1 = () => {
    const vNow = propsRef.current.vehicle;
    if (vNow.coupling?.kind === 'fifth_wheel' && vNow.coupling.position_mm != null) {
      return vNow.coupling.position_mm / 1000;
    }
    return g.rearEnd;
  };
  const hctHitchWorldNow = (s: DriveState): [number, number] => {
    const [hfx, hfz] = forwardVector(s.heading);
    const a1x = s.x + refOffset() * hfx;
    const a1z = s.z + refOffset() * hfz;
    const arm = hctHitchArmFromA1();
    return [a1x - arm * hfx, a1z - arm * hfz];
  };
  const routeElevAt = (wx: number, wz: number) =>
    isRouteMode ? projectOntoRoute(activeRoute, wx, wz, routeRun.s).sample.y : 0;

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
  if (activeHctPresetId) {
    hctModel = buildHctUnits(t.cache, activeHctPresetId, t.matLib);
    t.scene.add(hctModel.group);
  }

  const hits = (s: DriveState, trSt: TrailerState | null = null) => {
    if (isRouteMode) {
      const [hfx, hfz] = forwardVector(s.heading);
      const proj = projectOntoRoute(activeRoute, s.x + refOffset() * hfx, s.z + refOffset() * hfz, routeRun.s);
      return Math.abs(proj.lateralOffset_m) > 27;
    }
    const pts = [...corners(s), ...trailerCorners(trSt)];
    const obs = [...t.yard.obstacles, { x0: t.dock.area.x0 + 0.05, x1: t.dock.area.x1, z0: t.dock.area.z0, z1: t.dock.area.z1 }];
    return pts.some(([x, z]) => x < -175 || x > 115 || Math.abs(z) > 142 || obs.some((o) => x > o.x0 && x < o.x1 && z > o.z0 && z < o.z1));
  };
  const pointHitsObstacle = (x: number, z: number) => {
    if (x < -175 || x > 115 || Math.abs(z) > 142) return true;
    if (x > t.dock.area.x0 + 0.05 && x < t.dock.area.x1 && z > t.dock.area.z0 && z < t.dock.area.z1) return true;
    return t.yard.obstacles.some((o) => x > o.x0 && x < o.x1 && z > o.z0 && z < o.z1);
  };
  // Kontrollera fällbara koner och vägbulor längs banan
  const checkCones = (s: DriveState) => {
    const [fx, fz] = forwardVector(s.heading);
    const off = refOffset();
    const ox = s.x + off * fx;
    const oz = s.z + off * fz;
    const c = Math.cos(s.heading);
    const sn = Math.sin(s.heading);
    const halfW = g.extWidth / 2 + 0.16;
    for (const cone of t.yard.cones) {
      if (cone.knocked) continue;
      const dx = cone.x - ox;
      const dz = cone.z - oz;
      // Projektion till bilens lokala system (+lx bakåt, +lz vänster)
      const lx = dx * c - dz * sn;
      const lz = dx * sn + dz * c;
      if (lx >= -g.frontOverhang - 0.15 && lx <= g.rearEnd + 0.15 && Math.abs(lz) <= halfW) {
        cone.knocked = true;
        cone.mesh.rotation.set(0, s.heading, -Math.PI / 2);
        cone.mesh.position.y = 0.16;
        conesKnocked++;
        sfx.cone();
        continue;
      }
      // Även påkopplat släp kan fälla koner i älgtest, slalom och 24 m-rondellen!
      if (trailerState && trailerModel) {
        const refX = trailerModel.isFullTrailer ? (trailerState.turntableX ?? trailerState.hitchX) : trailerState.hitchX;
        const refZ = trailerModel.isFullTrailer ? (trailerState.turntableZ ?? trailerState.hitchZ) : trailerState.hitchZ;
        const minLx = trailerModel.isFullTrailer ? -1.15 : 0.8;
        const maxLx = trailerModel.isFullTrailer ? trailerModel.rearEnd - trailerModel.dollyOffsetX + 0.15 : trailerModel.rearEnd + 0.15;
        const tdx = cone.x - refX;
        const tdz = cone.z - refZ;
        const tc = Math.cos(trailerState.heading);
        const tsn = Math.sin(trailerState.heading);
        const tlx = tdx * tc - tdz * tsn;
        const tlz = tdx * tsn + tdz * tc;
        if (tlx >= minLx && tlx <= maxLx && Math.abs(tlz) <= trailerModel.extWidth / 2 + 0.16) {
          cone.knocked = true;
          cone.mesh.rotation.set(0, trailerState.heading, -Math.PI / 2);
          cone.mesh.position.y = 0.16;
          conesKnocked++;
          sfx.cone();
        }
      }
    }
  };
  const findBumpAt = (wx: number, wz: number): number => {
    for (let i = 0; i < t.yard.bumps.length; i++) {
      const b = t.yard.bumps[i]!;
      if (wx >= b.x0 && wx <= b.x1 && wz >= b.z0 && wz <= b.z1) return i;
    }
    return -1;
  };
  const camPos = t.camera.position.clone();
  const camTgt = t.controls.target.clone();
  // S7: Förallokerade arbetsvektorer för speglar, backkamera och körkameror (noll Vector3-allokering per bildruta)
  const _camV1 = new THREE.Vector3();
  const _camV2 = new THREE.Vector3();
  const _camV3 = new THREE.Vector3();
  const _camV4 = new THREE.Vector3();
  const _axisY = new THREE.Vector3(0, 1, 0);
  const _axisZ = new THREE.Vector3(0, 0, 1);
  let hctRolloverLogged = false;
  let freeYaw = 0;
  let freePitch = 0;
  let freeZoom = 1.0;
  let freeDragging = false;
  let freePtrId: number | null = null;
  let lastFreeX = 0;
  let lastFreeY = 0;
  let prevDriveCamMode: DriveCam = driveCamRef.current;
  const recenterDriveCam = () => {
    freeYaw = 0;
    freePitch = 0;
    freeZoom = 1.0;
  };
  driveRecenterRef.current = recenterDriveCam;
  ptHistFlushRef.current = () => {
    setPtHistory(ptHistBuf.slice());
  };
  const applyTrackPreset = (id: TrackId) => {
    currentTrackId = id;
    // Körprov #12 (Släpbackning Kajport B) kräver ett påkopplat släp – koppla automatiskt om bilen kör solo!
    if (id === 'trailer_dock' && activeTrailerId === 'none') {
      const autoId: Exclude<TrailerPresetId, 'none'> =
        td.defaultTrailer && td.defaultTrailer !== 'none' ? td.defaultTrailer : 'box12';
      setTrailerId(autoId);
      mountTrailer(autoId, false);
    }
    const basePreset = TRACK_PRESETS.find((p) => p.id === id) ?? TRACK_PRESETS[0]!;
    const nextGrade = basePreset.defaultGradePct ?? 0;
    gradePctRef.current = nextGrade;
    setGradePct(nextGrade);
    // Med tillkopplat släp flyttas startläget på Kaj, Bromsprov och Backficka fram så hela 24/25,25 m-ekipaget står fritt utanför betongkajen!
    const isBk4 = activeTrailerId === 'full38';
    const isFullPreset = activeTrailerId === 'full32' || activeTrailerId === 'full38';
    const preset: TrackStartPreset =
      activeTrailerId !== 'none' && id === 'dock'
        ? { ...basePreset, frontX: isFullPreset ? -19 : -14, frontZ: 0 }
        : activeTrailerId !== 'none' && id === 'brake'
          ? { ...basePreset, frontX: isFullPreset ? -16.5 : -11, frontZ: 0 }
          : activeTrailerId !== 'none' && id === 'reverse_dock'
            ? { ...basePreset, frontX: isBk4 ? -27 : -24, frontZ: -14.2 }
            : basePreset;
    st = makeStart(preset);
    reverse = id === 'reverse_dock' || id === 'trailer_dock';
    isReverseRef.current = reverse;
    reverseGearRef.current = 1;
    manualGearRef.current = null;
    setManualGear(null);
    cruiseEnabledRef.current = false;
    setCruiseEnabled(false);
    vebStageRef.current = 0;
    setVebStage(0);
    ctrlState = initDriverControlState(!reverse && preset.startV === 0 && nextGrade >= 1.8);
    tipped = false;
    blowoutRef.current = 'none';
    setBlowoutWheel('none');
    brakeRun = null;
    lastStop = null;
    prevFrontBump = -1;
    prevRearBump = -1;
    suspState = initSuspensionState();
    ptHistBuf.length = 0;
    setPtHistory([]);
    resetPalletsAndCones();
    if (activeTrailerId !== 'none') {
      const specNow = resolveTrailerSpec(activeTrailerId);
      trailerState = initTrailerState(st.x, st.z, st.heading, g.rearEnd - refOffset(), specNow);
      trailerOut = null;
      if (trailerModel) {
        trailerModel.rig.position.set(trailerState.hitchX, 0, trailerState.hitchZ);
        trailerModel.rig.rotation.y = trailerState.dollyHeading ?? trailerState.heading;
        if (trailerModel.boxRig) trailerModel.boxRig.rotation.y = 0;
        trailerModel.body.rotation.x = 0;
      }
    }
    t.matLib.setTrailerBrakeDiscTemperature(20);
    t.anim.tRoll = base.tRoll;
    t.anim.roll = base.tRoll;
    const [fx0, fz0] = forwardVector(st.heading);
    const off0 = refOffset();
    const rx = st.x + off0 * fx0;
    const rz = st.z + off0 * fz0;
    const isFull = activeTrailerId === 'full32' || activeTrailerId === 'full38';
    const behind = g.rearEnd + (isBk4 ? 24 : isFull ? 22 : activeTrailerId !== 'none' ? 16.5 : 10);
    camPos.set(rx - fx0 * behind, isFull ? 7.4 : activeTrailerId !== 'none' ? 6.4 : 5.2, rz - fz0 * behind);
    camTgt.set(rx + fx0 * 4, 1.6, rz + fz0 * 4);
    sfx.air();
  };
  const spawnAtRouteStart = () => {
    // S4: Placera ruttstarten så att hela fordonståget (inkl. 34,5 m HCT) ligger på positivt s ≥ 8 m
    const trainLenStart =
      td.hctTotalLength_m ??
      (activeTrailerId !== 'none' ? 24.5 : (propsRef.current.vehicle.dimensions?.length_mm ?? 9900) / 1000);
    const startS = Math.max(16, Math.ceil(trainLenStart + 8));
    const sp = routeWorldPoint(activeRoute, startS, activeRoute.laneOffset_m);
    hctRolloverLogged = false;
    st = makeStart({
      id: 'dock',
      label: 'Ruttstart',
      short: 'Rutt',
      frontX: sp.x,
      frontZ: sp.z,
      heading: sp.heading,
      startV: 0,
      hint: '',
    });
    routeItems = (td.routeCargoItems ?? propsRef.current.items).map((it) => ({ ...it }));
    for (const it of routeItems) {
      const pal = t.pallets.get(it.id);
      if (pal) pal.visible = it.loaded;
    }
    routeStartPayloadTon = currentRoutePayloadTon();
    routeRun = initRouteRunState(
      routeItems.some((it) => it.loaded && it.stop === 1),
      currentRouteFuelKind(),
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
    if (activeHctPresetId) {
      const [hx, hz] = hctHitchWorldNow(st);
      hctState = initMultiArticulationState(activeHctPresetId, hx, hz, st.heading);
      hctOut = null;
      hctModel?.sync(hctState, routeElevAt, 0, false);
    }
    const [fx0, fz0] = forwardVector(st.heading);
    const hctExtra =
      activeHctPresetId === 'adouble34' || activeHctPresetId === 'bdouble32'
        ? 24
        : activeHctPresetId === 'nordic27'
          ? 18
          : activeHctPresetId === 'semi136'
            ? 12
            : 0;
    const behind = g.rearEnd + 11 + hctExtra;
    camPos.set(sp.x - fx0 * behind, sp.y + 6.2 + (hctExtra > 0 ? 2.4 : 0), sp.z - fz0 * behind);
    camTgt.set(sp.x + fx0 * 4, sp.y + 1.6, sp.z + fz0 * 4);
    showRouteToast(`${activeRoute.name}: kör ut mot vägen och håll koll på skyltar, händelser och kontrollplatsen!`);
  };

  if (isRouteMode) {
    spawnAtRouteStart();
  } else if (activeHctPresetId) {
    // Ställ HCT-ekipaget på fri yta framåt från kajen så alla 34,5 m går fritt
    const safeFrontX = activeHctPresetId === 'adouble34' || activeHctPresetId === 'bdouble32' ? -36 : -22;
    if (st.x > safeFrontX + 1 && Math.abs(st.z) < 8) {
      st = makeStart({ id: 'dock', label: '', short: '', frontX: safeFrontX, frontZ: 0, heading: 0, startV: 0, hint: '' });
    }
    const [hx, hz] = hctHitchWorldNow(st);
    hctState = initMultiArticulationState(activeHctPresetId, hx, hz, st.heading);
    hctModel?.sync(hctState, undefined, 0, false);
  } else if (td.defaultTrack && td.defaultTrack !== 'dock') {
    setActiveTrack(td.defaultTrack);
    applyTrackPreset(td.defaultTrack);
  }
  const sampleSurfaceMu = (wx: number, wz: number): number => {
    if (
      !isRouteMode &&
      wx >= SPLIT_MU_ZONE.x0 &&
      wx <= SPLIT_MU_ZONE.x1 &&
      wz >= SPLIT_MU_ZONE.iceZ0 &&
      wz <= SPLIT_MU_ZONE.iceZ1
    ) {
      return Math.min(curParams.mu, SPLIT_MU_ZONE.iceMu);
    }
    if (
      !isRouteMode &&
      wx >= WATER_POOL_ZONE.x0 &&
      wx <= WATER_POOL_ZONE.x1 &&
      wz >= WATER_POOL_ZONE.z0 &&
      wz <= WATER_POOL_ZONE.z1
    ) {
      // 6 mm vattenbassäng: våt beläggning μ ≤ 0,50 som bas innan vattenplaningsfaktorn skalar ned greppet!
      return Math.min(curParams.mu, 0.5);
    }
    return curParams.mu;
  };
  const sampleWaterDepth = (wx: number, wz: number): number => {
    if (
      !isRouteMode &&
      wx >= WATER_POOL_ZONE.x0 &&
      wx <= WATER_POOL_ZONE.x1 &&
      wz >= WATER_POOL_ZONE.z0 &&
      wz <= WATER_POOL_ZONE.z1
    ) {
      return WATER_POOL_ZONE.depth_mm;
    }
    return (propsRef.current.road ?? 'dry') === 'wet' ? 1.5 : 0;
  };
  const onKey = (e: KeyboardEvent) => {
    const k = e.key.toLowerCase();
    const tg = e.target as HTMLElement | null;
    const inModalOrField =
      tg instanceof HTMLInputElement ||
      tg instanceof HTMLSelectElement ||
      tg instanceof HTMLTextAreaElement ||
      Boolean(tg?.isContentEditable) ||
      Boolean(document.querySelector('.overlay, .modal-backdrop, .print-modal-backdrop'));
    if (inModalOrField) {
      if (e.type === 'keyup') keys.delete(k);
      return;
    }
    if (e.type === 'keydown') {
      if (k === 'escape') {
        e.preventDefault();
        e.stopImmediatePropagation();
        propsRef.current.onDriveEnd?.();
        return;
      }
      if ((k === '0' || k === 'home') && !e.repeat) {
        e.preventDefault();
        e.stopImmediatePropagation();
        recenterDriveCam();
        return;
      }
      if (isRouteMode && k === 'u' && !e.repeat) {
        e.preventDefault();
        routeUnloadPendingRef.current = true;
        return;
      }
      if (k === 'r' && !e.repeat) {
        if (tipped) {
          applyTrackPreset(currentTrackId);
        } else if (Math.abs(st.v) < 0.3) {
          reverse = !reverse;
          isReverseRef.current = reverse;
          ctrlState = { ...ctrlState, creepArmed: false };
          if (reverse && cruiseEnabledRef.current) {
            cruiseEnabledRef.current = false;
            setCruiseEnabled(false);
          }
        }
      }
      if (k === 'b' && !e.repeat) bKeyDownAt = performance.now();
      if (k === 'c' && !e.repeat) cycleDriveCam();
      if (k === 'x' && !e.repeat) toggleXrayBox();
      if (k === 'l' && !e.repeat) doToggleTagLift();
      if (k === 'e' && !e.repeat) toggleEsc();
      if (k === 'g' && !e.repeat) toggleDiffLock();
      if (k === 'm' && !e.repeat) toggleManualMode();
      if (k === 'q' && !e.repeat) {
        if (reverse) {
          reverseGearRef.current = 2;
        } else {
          shiftManualGear(1);
        }
      }
      if (k === 'z' && !e.repeat) {
        if (reverse) {
          reverseGearRef.current = 1;
        } else {
          shiftManualGear(-1);
        }
      }
      if (k === 'f' && !e.repeat) toggleCruise(Math.abs(st.v) * 3.6);
      if ((k === '+' || k === '=') && !e.repeat) adjustCruiseKmh(5);
      if (k === '-' && !e.repeat) adjustCruiseKmh(-5);
      if (k === 'u' && !e.repeat) toggleDollyLock();
      if (k === 'j' && !e.repeat) cycleTrajMode();
      if (k === 'v' && !e.repeat) cycleMirrorMode();
      if (k === 'n' && !e.repeat) toggleMouseSteer();
      if (k === 'k' && !e.repeat) toggleReverseHoldSteer();
      if (k === 't' && !e.repeat) doPhysicalToggleCouple();
      if (k === 'p' && !e.repeat) toggleTractionAssist();
      if (k === '1' && !e.repeat) toggleCrawlerGear();
      if (k === '2' && !e.repeat) cycleDriveMode();
      if (k === '3' && !e.repeat) cycleTrailerAxleLift();
      if (k === '4' && !e.repeat) toggleTagReverseLock();
      if (k === ',' && !e.repeat) toggleBlinker('left');
      if (k === '.' && !e.repeat) toggleBlinker('right');
      if (k === '5' && !e.repeat) toggleBlinker('hazard');
      if (k === 'i' && !e.repeat) toggleHighBeam();
      if (k === 'o' && !e.repeat) toggleWorkLights();
      if (k === 'y' && !e.repeat) sfx.horn();
      if (k === '6' && !e.repeat) setEngineHudOpen((o) => !o);
      keys.add(k);
    } else {
      if (k === 'b' && keys.has('b') && performance.now() - bKeyDownAt < 220) {
        cycleVebStage();
      }
      keys.delete(k);
    }
    if (
      [
        'arrowup',
        'arrowdown',
        'arrowleft',
        'arrowright',
        ' ',
        'shift',
        'w',
        'a',
        's',
        'd',
        'r',
        'b',
        'h',
        'c',
        'x',
        'l',
        'e',
        'g',
        'm',
        'q',
        'z',
        'f',
        'u',
        'j',
        'v',
        'n',
        'k',
        't',
        'p',
        '1',
        '2',
        '3',
        '4',
        '5',
        '6',
        ',',
        '.',
        'i',
        'o',
        'y',
        '+',
        '=',
        '-',
      ].includes(k)
    ) {
      e.preventDefault();
      e.stopImmediatePropagation();
    }
  };
  const onMouseMoveDrive = (e: PointerEvent) => {
    if (!mouseSteerRef.current) return;
    // Uppdatera endast när pekaren befinner sig direkt över 3D-canvasen så besök på HUD-knappar aldrig vrider ratten fullt!
    if (e.target !== t.renderer.domElement) return;
    const rect = t.renderer.domElement.getBoundingClientRect();
    if (mouseCenterClientXRef.current === null) {
      mouseCenterClientXRef.current = rect.left + rect.width * 0.5;
    }
    const span = Math.max(120, Math.min(280, rect.width * 0.32));
    const rel = (e.clientX - mouseCenterClientXRef.current) / span;
    mouseSteerValRef.current = Math.abs(rel) < 0.03 ? 0 : Math.max(-1, Math.min(1, -rel));
  };
  const onMouseDownDrive = (e: MouseEvent) => {
    if (mouseSteerRef.current && e.button === 2) {
      e.preventDefault();
      // Nollställ styrningens mittpunkt till exakt aktuell musposition så 1 px rörelse aldrig snäpper tillbaka ratten!
      mouseCenterClientXRef.current = e.clientX;
      mouseSteerValRef.current = 0;
      centerSteerFlag = true;
    }
  };
  const onContextMenuDrive = (e: MouseEvent) => {
    if (mouseSteerRef.current) e.preventDefault();
  };
  // Fri kamerarotation (dra med mus/finger på canvas), mushjulszoom och dubbelklick för återcentrering
  const canvasEl = t.renderer.domElement;
  const onDriveCamDown = (e: PointerEvent) => {
    if (mouseSteerRef.current || !camSettingsRef.current.driveFreeLook) return;
    if (e.pointerType === 'mouse' && e.button !== 0 && e.button !== 2) return;
    freeDragging = true;
    freePtrId = e.pointerId;
    lastFreeX = e.clientX;
    lastFreeY = e.clientY;
    try {
      canvasEl.setPointerCapture(e.pointerId);
    } catch {
      /* äldre webbläsare */
    }
  };
  const onDriveCamMove = (e: PointerEvent) => {
    if (!freeDragging || freePtrId !== e.pointerId) return;
    if (mouseSteerRef.current || !camSettingsRef.current.driveFreeLook) {
      freeDragging = false;
      freePtrId = null;
      return;
    }
    const dx = e.clientX - lastFreeX;
    const dy = e.clientY - lastFreeY;
    lastFreeX = e.clientX;
    lastFreeY = e.clientY;
    const cs = camSettingsRef.current;
    const sens = 0.0055 * cs.rotateSpeed;
    const ySign = cs.invertY ? -1 : 1;
    const mode = driveCamRef.current;
    if (mode === 'cab') {
      freeYaw = Math.max(-1.3, Math.min(1.3, freeYaw - dx * sens));
      freePitch = Math.max(-0.36, Math.min(0.42, freePitch - dy * sens * ySign));
    } else if (mode === 'window') {
      freeYaw = Math.max(-0.95, Math.min(0.95, freeYaw - dx * sens));
      freePitch = Math.max(-0.32, Math.min(0.32, freePitch - dy * sens * ySign));
    } else {
      freeYaw -= dx * sens;
      if (freeYaw > Math.PI) freeYaw -= 2 * Math.PI;
      if (freeYaw < -Math.PI) freeYaw += 2 * Math.PI;
      freePitch = Math.max(-0.28, Math.min(0.85, freePitch + dy * sens * ySign));
    }
  };
  const onDriveCamUp = (e: PointerEvent) => {
    if (freePtrId !== e.pointerId) return;
    freeDragging = false;
    freePtrId = null;
  };
  const onDriveCamWheel = (e: WheelEvent) => {
    if (!camSettingsRef.current.driveFreeLook) return;
    e.preventDefault();
    const step = Math.sign(e.deltaY) * 0.08 * camSettingsRef.current.zoomSpeed;
    freeZoom = Math.max(0.55, Math.min(1.85, freeZoom * (1 + step)));
  };
  const onDriveCamDblClick = () => {
    if (camSettingsRef.current.driveFreeLook) recenterDriveCam();
  };
  const clearKeys = () => {
    keys.clear();
    freeDragging = false;
    freePtrId = null;
  };
  const onVisChange = () => {
    if (document.hidden) clearKeys();
  };
  window.addEventListener('keydown', onKey, true);
  window.addEventListener('keyup', onKey, true);
  window.addEventListener('pointermove', onMouseMoveDrive, { passive: true });
  window.addEventListener('mousedown', onMouseDownDrive);
  window.addEventListener('contextmenu', onContextMenuDrive);
  canvasEl.addEventListener('pointerdown', onDriveCamDown);
  canvasEl.addEventListener('pointermove', onDriveCamMove);
  canvasEl.addEventListener('pointerup', onDriveCamUp);
  canvasEl.addEventListener('pointercancel', onDriveCamUp);
  canvasEl.addEventListener('wheel', onDriveCamWheel, { passive: false });
  canvasEl.addEventListener('dblclick', onDriveCamDblClick);
  window.addEventListener('blur', clearKeys);
  document.addEventListener('visibilitychange', onVisChange);
  let raf = 0;
  const step = (now: number) => {
    const dt = Math.max(0, Math.min(0.1, (now - last) / 1000));
    last = now;
    if (pendingTrailerRef.current !== null) {
      const nextTr = pendingTrailerRef.current;
      pendingTrailerRef.current = null;
      mountTrailer(nextTr, true);
      if (currentTrackId !== 'dock') applyTrackPreset(currentTrackId);
      else sfx.air();
    }
    if (pendingCoupleToggleRef.current) {
      pendingCoupleToggleRef.current = false;
      doPhysicalToggleCouple();
    }
    // ECAS automatisk nivååtergång mot körläge 0 mm över 15 km/h
    if (Math.abs(liveEcasMm) > 0.5) {
      const nextEcas = stepEcasAutoLevel(liveEcasMm, Math.abs(st.v) * 3.6, dt);
      if (Math.abs(nextEcas - liveEcasMm) > 0.1) {
        liveEcasMm = nextEcas;
        if (now - lastEcasPushAt > 250 || Math.abs(nextEcas) < 0.5) {
          lastEcasPushAt = now;
          propsRef.current.onEcasOffsetChange?.(Math.round(liveEcasMm));
        }
      }
    }
    if (pendingTrackRef.current !== null) {
      const nextId = pendingTrackRef.current;
      pendingTrackRef.current = null;
      applyTrackPreset(nextId);
    }
    if (xrayBoxRef.current !== lastXray) {
      lastXray = xrayBoxRef.current;
      applyPanelMat(lastXray);
    }
    if (trailerLoadRef.current !== lastTrailerLoad) {
      lastTrailerLoad = trailerLoadRef.current;
      if (trailerModel) setTrailerCargoVisual(trailerModel, lastTrailerLoad);
    }
    // Live-synk från Axellabbet mitt under pågående provkörning (noll återställning av bilens läge/fart!)
    const curTruckSig = truckLiveSig();
    if (curTruckSig !== lastTruckLiveSig) {
      lastTruckLiveSig = curTruckSig;
      const tdNow = propsRef.current.testDrive;
      if (tdNow) {
        curParams = tagLiftedLive && tdNow.altLifted ? tdNow.altLifted.paramsWhenLifted : tdNow.params;
      }
      axleById = new Map(propsRef.current.vehicle.axles.map((a) => [a.id, a]));
      syncTruckAxleGeometry(t.truck, propsRef.current.vehicle);
      syncTagVisual();
    }
    if (activeTrailerId !== 'none') {
      const specLive = resolveTrailerSpec(activeTrailerId);
      const curTrSig = trailerSpecSig(specLive);
      if (curTrSig !== lastTrailerLiveSig) {
        rebuildTrailerVisualInPlace(specLive);
      }
    }
    const has = (...ks: string[]) => ks.some((x) => keys.has(x));
    const tc = touchCtrlRef.current;
    if (tc.toggleReverse) {
      tc.toggleReverse = false;
      if (tipped) {
        applyTrackPreset(currentTrackId);
      } else if (Math.abs(st.v) < 0.3) {
        reverse = !reverse;
        isReverseRef.current = reverse;
        ctrlState = { ...ctrlState, creepArmed: false };
        if (reverse && cruiseEnabledRef.current) {
          cruiseEnabledRef.current = false;
          setCruiseEnabled(false);
        }
      }
    }
    if (tc.toggleTagLift) {
      tc.toggleTagLift = false;
      doToggleTagLift();
    }
    const gp = pollGamepadInput(gpTracker);
    if (gp) {
      if (gp.edges.toggleReverse) {
        if (tipped) applyTrackPreset(currentTrackId);
        else if (Math.abs(st.v) < 0.3) {
          reverse = !reverse;
          isReverseRef.current = reverse;
          ctrlState = { ...ctrlState, creepArmed: false };
          if (reverse && cruiseEnabledRef.current) {
            cruiseEnabledRef.current = false;
            setCruiseEnabled(false);
          }
        }
      }
      if (gp.edges.shiftUp) {
        if (reverse) {
          reverseGearRef.current = 2;
        } else shiftManualGear(1);
      }
      if (gp.edges.shiftDown) {
        if (reverse) {
          reverseGearRef.current = 1;
        } else shiftManualGear(-1);
      }
      if (gp.edges.cycleVeb) cycleVebStage();
      if (gp.edges.toggleCruise) toggleCruise(Math.abs(st.v) * 3.6);
      if (gp.edges.toggleDollyLock) toggleDollyLock();
      if (gp.edges.cycleCam) cycleDriveCam();
    }
    const keySteer = (has('a', 'arrowleft') ? 1 : 0) - (has('d', 'arrowright') ? 1 : 0);
    const touchDigitalSteer = (tc.left ? 1 : 0) - (tc.right ? 1 : 0);
    const bMomentary = has('b') && now - bKeyDownAt >= 90;
    const panicModifier = has('shift', ' ') || tc.panicBrake;
    const ctrlRes = stepDriverControls(
      ctrlState,
      {
        keySteer,
        keyThrottle: !tipped && has('w', 'arrowup'),
        keyBrake: has('s', 'arrowdown', ' '),
        panicModifier,
        mouseSteerActive: mouseSteerRef.current,
        mouseSteerNorm: mouseSteerValRef.current,
        touchSteerAnalog: tc.steerAnalog,
        touchSteerDigital: touchDigitalSteer,
        touchThrottle: !tipped && tc.throttle,
        touchBrake: tc.brake || tc.panicBrake,
        touchRetarderHold: tc.retarder || bMomentary,
        gamepad: gp,
        vebStage: vebStageRef.current,
        centerSteerNow: centerSteerFlag,
        reverse,
        v_ms: st.v,
        currentSteer_rad: st.steer,
        wheelbase_m: curParams.wheelbase,
        gradePct: gradePctRef.current,
        steeringFeel_Nm: lastSteeringFeel_Nm,
        springBrakeActive: Boolean(st.airPressure_bar !== undefined && st.airPressure_bar < PNEUMATIC_MODEL.springBrakeStart_bar),
      },
      {
        reverseHoldSteer: reverseHoldSteerRef.current,
        idleCreep: true,
        hillHold: true,
        autoBrakeBlending: true,
        cruiseEnabled: cruiseEnabledRef.current,
        cruiseTarget_kmh: cruiseTargetRef.current,
      },
      dt,
    );
    ctrlState = ctrlRes.state;
    const ctrlOut = ctrlRes.out;
    centerSteerFlag = false;
    if (ctrlOut.cruiseCanceledByBrake && cruiseEnabledRef.current) {
      cruiseEnabledRef.current = false;
      setCruiseEnabled(false);
    }
    const manualStretch = has('h') || tc.stretchBrake || Boolean(gp?.stretchBrake);
    const stretchBrakeCmd = activeTrailerId !== 'none' ? (manualStretch ? 1 : ctrlOut.autoStretchBrake) : 0;
    const stretchBrakeActive = stretchBrakeCmd > 0.02;
    const baseInp = {
      throttle: tipped ? 0 : ctrlOut.throttle,
      brake: has(' ') ? 1 : ctrlOut.brake,
      steer: ctrlOut.steer,
      reverse,
      reverseGear: reverseGearRef.current,
      retarder: ctrlOut.retarderLevel,
      escEnabled: escEnabledRef.current,
      gradePct: gradePctRef.current,
    };
    // Synka friktionstal μ live om spelaren växlar väglag under pågående provkörning
    const rdSurfaceNow = propsRef.current.road ?? 'dry';
    const rdMuNow = ROAD[rdSurfaceNow].mu;
    if (Math.abs(curParams.mu - rdMuNow) > 1e-6) {
      curParams = { ...curParams, mu: rdMuNow };
    }
    // Fysiken i delsteg om högst 5 ms med tvåvägskoppling: drive ↔ suspension ↔ cargoDynamics ↔ Housner slosh + pneumatik + sidvind + vattenplaning + körprov
    let out = stepDrive(st, { ...baseInp, throttle: 0, brake: 0 }, curParams, 1e-4).out;
    let maxStepImpact = 0;
    let lastWindSpeed_ms = 0;
    let lastWindLat_kN = 0;
    let inWaterPoolNow = false;
    const truckAero = {
      sideArea_m2: Math.max(12, (g.rearEnd + g.frontOverhang) * g.boxTop * 0.88),
      cpX_m: (g.rearEnd - g.frontOverhang) * 0.5,
      cpZ_m: g.boxTop * 0.56,
    };
    const ambientTempNow = rdSurfaceNow === 'snow' || rdSurfaceNow === 'ice' ? 2 : rdSurfaceNow === 'wet' ? 12 : 20;
    if (st.tyreTemp_C === undefined) st = { ...st, tyreTemp_C: ambientTempNow + 4 };
    for (let k = 0, n = dt > 1e-6 ? Math.max(1, Math.ceil(dt / 0.005)) : 0; k < n; k++) {
      const subDt = dt / n;
      driveElapsed_s += subDt;
      const wPreset = WIND_PRESETS[windIdRef.current];
      const presetWind_ms = gustAtTime(wPreset.meanSpeed_ms, wPreset.gustAmp_ms, driveElapsed_s);
      const routeZoneWind_ms =
        isRouteMode && (lastRouteEvt?.extraWindSpeed_ms ?? 0) > 0.2
          ? gustAtTime(lastRouteEvt!.extraWindSpeed_ms, lastRouteEvt!.extraWindSpeed_ms * 0.22, driveElapsed_s)
          : 0;
      const windNow_ms = Math.max(presetWind_ms, routeZoneWind_ms);
      const windDirNow_rad = routeZoneWind_ms > presetWind_ms ? (lastRouteEvt?.extraWindDir_rad ?? Math.PI / 2) : wPreset.worldDir_rad;
      const cogXNow = a1X() + (curParams.chassis?.a_m ?? curParams.wheelbase * 0.55) + cargoDyn.cogShiftX_m + slosh.cogShiftX_m;
      const wTruck = computeWindForces(windNow_ms, windDirNow_rad, st.heading, st.v, truckAero, cogXNow, rollAxisHeight_m);
      lastWindSpeed_ms = windNow_ms;
      lastWindLat_kN = Math.abs(wTruck.latForce_N) / 1000;

      // Världslägen för framaxel, drivaxel och ev. stödaxel (för ISO 8608 vägprofil, vägbulor, Split-μ & vattenpöl)
      // refOffset() = tyngdpunkt → riggens origo (ursprungliga A1); framaxelns verkliga läge kan vara flyttat i Axellabbet.
      const [bfx, bfz] = forwardVector(st.heading);
      const off = refOffset();
      const offA1 = off - a1X();
      const frontWx = st.x + offA1 * bfx;
      const frontWz = st.z + offA1 * bfz;
      const rearWx = st.x - (curParams.wheelbase - offA1) * bfx;
      const rearWz = st.z - (curParams.wheelbase - offA1) * bfz;
      const tagWx = rearWx - 1.35 * bfx;
      const tagWz = rearWz - 1.35 * bfz;
      const fb = findBumpAt(frontWx, frontWz);
      const rb = findBumpAt(rearWx, rearWz);
      const spdAbs = Math.abs(st.v);
      if ((fb !== -1 && fb !== prevFrontBump && spdAbs > 1.0) || (rb !== -1 && rb !== prevRearBump && spdAbs > 1.0)) {
        if (now - lastBumpAudio > 140) {
          lastBumpAudio = now;
          sfx.bump(Math.min(1, spdAbs / 14));
        }
      }
      prevFrontBump = fb;
      prevRearBump = rb;

      const trSpecRaw = activeTrailerId !== 'none' ? resolveTrailerSpec(activeTrailerId) : null;
      const trLiftEval = trSpecRaw ? evaluateTrailerAxleLift(trSpecRaw, trailerAxleLiftRef.current) : null;
      const trSpec = trLiftEval ? trLiftEval.effectiveSpec : null;
      lastTrailerAxleLifted = Boolean(trLiftEval?.lifted);
      // Läs av faktisk vägfriktion, vattendjup och kontinuerlig ISO 8608 + vägbulehöjd under vänster/höger hjulspår
      const halfTrack = ((curParams.chassis?.frontTrack_m ?? 2.02) + (curParams.chassis?.rearTrack_m ?? 1.84)) * 0.25;
      const leftNormX = Math.sin(st.heading);
      const leftNormZ = Math.cos(st.heading);
      const flX = frontWx + leftNormX * halfTrack;
      const flZ = frontWz + leftNormZ * halfTrack;
      const frX = frontWx - leftNormX * halfTrack;
      const frZ = frontWz - leftNormZ * halfTrack;
      const rlX = rearWx + leftNormX * halfTrack;
      const rlZ = rearWz + leftNormZ * halfTrack;
      const rrX = rearWx - leftNormX * halfTrack;
      const rrZ = rearWz - leftNormZ * halfTrack;
      const tlX = tagWx + leftNormX * halfTrack;
      const tlZ = tagWz + leftNormZ * halfTrack;
      const trX = tagWx - leftNormX * halfTrack;
      const trZ = tagWz - leftNormZ * halfTrack;

      // Stega 2-DOF vertikal fjädring (ofjädrade axlar + kaross-heave) mot ISO 8608 vägklass A/B/C + vägbulor + broskarvar
      const isoCls = isRouteMode ? routeIsoClassAt(routeRun.s, activeRoute) : isoRoadClassRef.current;
      const microScale = Math.min(1, Math.max(0, (spdAbs - 0.3) / 3.0));
      const impFront = isRouteMode ? routeRoadSurfaceImpulse_m(routeRun.s, activeRoute) : 0;
      const impDrive = isRouteMode ? routeRoadSurfaceImpulse_m(routeRun.s - curParams.wheelbase, activeRoute) : 0;
      const impTag = isRouteMode ? routeRoadSurfaceImpulse_m(routeRun.s - curParams.wheelbase - 1.35, activeRoute) : 0;
      const roadZAt = (wx: number, wz: number) =>
        isoRoadElevation(wx, wz, isoCls) * microScale + (isRouteMode ? 0 : bumpElevationAt(wx, wz, t.yard.bumps));
      suspOut = stepSuspension(
        suspState,
        {
          frontLeftRoad_m: roadZAt(flX, flZ) + impFront,
          frontRightRoad_m: roadZAt(frX, frZ) + impFront,
          driveLeftRoad_m: roadZAt(rlX, rlZ) + impDrive,
          driveRightRoad_m: roadZAt(rrX, rrZ) + impDrive,
          tagLeftRoad_m: roadZAt(tlX, tlZ) + impTag,
          tagRightRoad_m: roadZAt(trX, trZ) + impTag,
          frontLoad_kg: curParams.frontLoad_kg ?? curParams.mass_kg * 0.33,
          driveLoad_kg: curParams.driveLoad_kg,
          tagLoad_kg: curParams.rearNonDrivenLoad_kg ?? 0,
          a_m: curParams.chassis?.a_m ?? curParams.wheelbase * 0.55,
          b_m: curParams.chassis?.b_m ?? curParams.wheelbase * 0.45,
          frontTrack_m: curParams.chassis?.frontTrack_m ?? 2.02,
          rearTrack_m: curParams.chassis?.rearTrack_m ?? 1.84,
          frontTwin: curParams.chassis?.frontTwin ?? false,
          driveTwin: curParams.chassis?.driveTwin ?? true,
          tagTwin: curParams.chassis?.tagTwin ?? false,
        },
        subDt,
      );
      suspState = suspOut.state;

      const routeMuCap = isRouteMode ? (lastRouteEvt?.effectiveMu ?? curParams.mu) : curParams.mu;
      const muLeftStep = Math.min(sampleSurfaceMu(flX, flZ), sampleSurfaceMu(rlX, rlZ), routeMuCap);
      const muRightStep = Math.min(sampleSurfaceMu(frX, frZ), sampleSurfaceMu(rrX, rrZ), routeMuCap);
      const weatherWater = isRouteMode ? (lastRouteEvt?.weatherWaterDepth_mm ?? 0) : 0;
      const frontWaterStep = Math.max(sampleWaterDepth(flX, flZ), sampleWaterDepth(frX, frZ), weatherWater);
      const rearWaterStep = Math.max(sampleWaterDepth(rlX, rlZ), sampleWaterDepth(rrX, rrZ), weatherWater);
      if (frontWaterStep >= 4 || rearWaterStep >= 4) inWaterPoolNow = true;

      // I ruttläget: mata vägbanans exakta lutning in i drivlinan & färdbromsarna!
      if (isRouteMode) {
        const [rfx, rfz] = forwardVector(st.heading);
        const rpStep = projectOntoRoute(activeRoute, st.x + off * rfx, st.z + off * rfz, routeRun.s);
        routeElevY = rpStep.sample.y;
        routeSlopePct = rpStep.sample.gradePct;
        gradePctRef.current = routeSlopePct;
      }

      const r = stepDrive(
        st,
        {
          ...baseInp,
          gradePct: isRouteMode ? routeSlopePct : baseInp.gradePct,
          manualGear: manualGearRef.current,
          usePneumatics: true,
          hasTrailer: activeTrailerId !== 'none' || activeHctPresetId !== null,
          muLeft: muLeftStep,
          muRight: muRightStep,
          diffLock: diffLockRef.current,
          driveMode: driveModeRef.current,
          crawlerGear: crawlerGearRef.current,
          tractionAssist: tractionAssistRef.current,
          frontWaterDepth_mm: frontWaterStep,
          rearWaterDepth_mm: rearWaterStep,
          treadDepth_mm: treadDepthRef.current,
          ambientTemp_C: ambientTempNow,
          blowout: blowoutRef.current,
          frontGripScale: suspOut.frontGripScale,
          rearGripScale: suspOut.rearGripScale,
          cogShiftX_m: cargoDyn.cogShiftX_m + slosh.cogShiftX_m,
          cogShiftY_m: cargoDyn.cogShiftY_m + slosh.cogShiftY_m,
          rollImpulse_Nms: pendingRollImp,
          pitchImpulse_Nms: pendingPitchImp,
          rollTorque_Nm: slosh.rollTorque_Nm + wTruck.rollTorque_Nm + suspOut.rollTorque_Nm,
          pitchTorque_Nm: slosh.pitchTorque_Nm + suspOut.pitchTorque_Nm,
          externalMass_kg: activeHctPresetId
            ? Math.max(0, (hctOut?.trailedMass_kg ?? hctUnitMasses.reduce((a, b) => a + b, 0)) - (td.couplingIncludedInTruckMass_kg ?? 0))
            : trSpec
              ? Math.max(0, trSpec.mass_kg - (td.couplingIncludedInTruckMass_kg ?? 0))
              : 0,
          externalLongForce_N:
            (activeHctPresetId ? (hctOut?.hitchLongForce_N ?? 0) : trailerOut ? trailerOut.hitchLongForce_N : 0) +
            wTruck.longForce_N,
          externalHoldForce_N: activeHctPresetId
            ? (hctOut?.hitchHoldForce_N ?? 0)
            : trailerOut
              ? trailerOut.hitchHoldForce_N
              : 0,
          externalLatMass_kg: activeHctPresetId
            ? (hctOut?.hitchLatMass_kg ?? 0)
            : trailerOut
              ? trailerOut.hitchLatMass_kg
              : 0,
          externalHitchArm_m: activeHctPresetId ? hctHitchArmFromA1() - off : g.rearEnd - off,
          externalHitchVertForce_N: trailerOut ? trailerOut.hitchVertForce_N : 0,
          externalLatForce_N:
            (activeHctPresetId
              ? (hctOut?.hitchLatForceNonInertial_N ?? 0)
              : trailerOut
                ? trailerOut.hitchLatForceNonInertial_N
                : 0) + wTruck.latForce_N,
          externalYawTorque_Nm:
            (activeHctPresetId
              ? (hctOut?.hitchYawTorqueNonInertial_Nm ?? 0)
              : trailerOut
                ? trailerOut.hitchYawTorqueNonInertial_Nm
                : 0) + wTruck.yawTorque_Nm,
          externalRollThreat: activeHctPresetId ? (hctOut?.maxRollThreat ?? 0) : trailerOut ? trailerOut.rollRatio : 0,
        },
        curParams,
        subDt,
      );
      pendingRollImp = 0;
      pendingPitchImp = 0;

      if (hits(r.state, trailerState) && !hits(st, trailerState)) {
        st = { ...st, v: 0, vy: 0, yawRate: 0 };
        fire('collision');
        break;
      }
      const stepDs = Math.abs((st.v + r.state.v) / 2) * subDt;
      const stepFuelL = Math.max(0, (r.state.fuelUsed_l ?? 0) - (st.fuelUsed_l ?? 0));
      const stepLngKg = Math.max(0, (r.state.lngUsed_kg ?? 0) - (st.lngUsed_kg ?? 0));
      const hasPtFuel = curParams.powertrain != null && (r.state.fuelUsed_l !== undefined || r.state.lngUsed_kg !== undefined);
      travelled += ((st.v + r.state.v) / 2) * subDt;
      sinceMark += stepDs;
      st = r.state;
      out = r.out;
      liveGearRef.current = out.gear;

      // Stega påkopplat släp (1-leds kärra eller 2-leds fullsläp + krängningspendel + 2-lednings pneumatik + sträckbroms + vattenplaning!)
      if (trSpec && trailerState) {
        const wTr = computeWindForces(
          windNow_ms,
          wPreset.worldDir_rad,
          trailerState.heading,
          st.v,
          {
            sideArea_m2: trSpec.boxLength_m * Math.max(2, trSpec.boxHeight_m - 0.35),
            cpX_m: trSpec.drawbarLength_m + trSpec.boxLength_m * 0.5,
            cpZ_m: trSpec.boxHeight_m * 0.56,
          },
          trSpec.hitchToCog_m,
          trSpec.rollAxisHeight_m,
        );
        lastWindLat_kN += Math.abs(wTr.latForce_N) / 1000;
        const [trFx, trFz] = forwardVector(trailerState.heading);
        const isFullTr = trSpec.kind === 'full_trailer' && trailerState.turntableX !== undefined && trSpec.turntableToRearAxle_m !== undefined;
        const trAxX = isFullTr
          ? trailerState.turntableX! - trSpec.turntableToRearAxle_m! * trFx
          : trailerState.hitchX - trSpec.hitchToAxle_m * trFx;
        const trAxZ = isFullTr
          ? trailerState.turntableZ! - trSpec.turntableToRearAxle_m! * trFz
          : trailerState.hitchZ - trSpec.hitchToAxle_m * trFz;
        const trWaterStep = sampleWaterDepth(trAxX, trAxZ);
        if (trWaterStep >= 4) inWaterPoolNow = true;
        const tStep = stepTrailer(
          trailerState,
          {
            x: st.x,
            z: st.z,
            heading: st.heading,
            v: st.v,
            vy: st.vy ?? 0,
            yawRate: st.yawRate ?? 0,
            ax: out.ax,
            ay: out.ay,
            yawAcc: out.yawAcc,
            hitchBehindCog_m: g.rearEnd - off,
            brakeInput: Math.max(baseInp.brake, out.rspActive ? 0.65 : 0),
            stretchBrakeInput: stretchBrakeCmd,
            dollyLocked: dollyLockRef.current,
            crrFactor: trLiftEval?.crrFactor ?? 1,
            mu: sampleSurfaceMu(trAxX, trAxZ),
            gradePct: gradePctRef.current,
            escEnabled: escEnabledRef.current,
            usePneumatics: true,
            supplyPressure_bar: out.airPressure_bar,
            brakeMode: trailerBrakeModeRef.current,
            waterDepth_mm: trWaterStep,
            treadDepth_mm: treadDepthRef.current,
            windLatForce_N: wTr.latForce_N,
            windLongForce_N: wTr.longForce_N,
            windRollTorque_Nm: wTr.rollTorque_Nm,
          },
          trSpec,
          subDt,
        );
        if (hits(st, tStep.state) && !hits(st, trailerState)) {
          st = { ...st, v: 0, vy: 0, yawRate: 0 };
          fire('collision');
          break;
        }
        trailerState = tStep.state;
        trailerOut = tStep.out;
        if (trailerOut.couplingClunk && now - lastClunkAudio > 380) {
          lastClunkAudio = now;
          sfx.couplingClunk();
        }
      }

      // Stega 1–3-leds vändskive-/HCT-ekipage (Semi, Nordisk, B-dubbel, 34,5 m A-dubbel)
      if (activeHctPresetId && hctState) {
        const [hx, hz] = hctHitchWorldNow(st);
        const hitchArmBehindRef = hctHitchArmFromA1() - refOffset();
        const hctSpecs = HCT_PRESETS[activeHctPresetId].units;
        const unitGradesPct = hctState.units.map((up, ui) => {
          if (!isRouteMode) return gradePctRef.current;
          const us = hctSpecs[ui]!;
          const [ufx, ufz] = forwardVector(up.heading);
          const midDist = us.hitchToAxle_m * 0.65;
          const ux = up.hitchX - ufx * midDist;
          const uz = up.hitchZ - ufz * midDist;
          return projectOntoRoute(activeRoute, ux, uz, routeRun.s).sample.gradePct;
        });
        const hStep = stepMultiArticulation(
          hctState,
          {
            hitchX: hx,
            hitchZ: hz,
            tractorHeading: st.heading,
            tractorSpeed_ms: st.v,
            tractorVy_ms: st.vy ?? 0,
            tractorAx_ms2: out.ax,
            tractorAy_ms2: out.ay,
            tractorYawRate_rads: st.yawRate ?? 0,
            tractorYawAcc_rads2: out.yawAcc,
            hitchBehindRef_m: hitchArmBehindRef,
            hitchBehindCog_m: hitchArmBehindRef,
            unitGradesPct,
            unitCogHeight_m: td.hctUnitCogHeights_m,
            unitCogFromHitch_m: td.hctUnitCogFromHitch_m,
            couplingIncludedInTruckMass_kg: td.couplingIncludedInTruckMass_kg ?? 0,
            brake: baseInp.brake,
            stretchBrake: stretchBrakeCmd,
            brakeMode: trailerBrakeModeRef.current,
            supplyPressure_bar: out.airPressure_bar,
            windSpeed_ms: windNow_ms,
            windDir_rad: windDirNow_rad,
            waterDepth_mm: sampleWaterDepth(hx, hz),
            treadDepth_mm: treadDepthRef.current,
            ambientTemp_C: ambientTempNow,
            mu: routeMuCap,
            dollyLocked: dollyLockRef.current,
          },
          hctUnitMasses,
          subDt,
        );
        hctState = hStep.state;
        hctOut = hStep;
        // F15: Vältande HCT-släp får verklig konsekvens i spelet (varning, nödbroms och underkänd rutt)
        if (hctState.tipped) {
          fire('tipped');
          st = { ...st, v: st.v * Math.exp(-subDt * 2.2) };
          if (!hctRolloverLogged) {
            hctRolloverLogged = true;
            sfx.fail();
            if (isRouteMode) {
              routeRun.violations.push({
                s: routeRun.s,
                kind: 'trailer_rollover',
                message: 'HCT-släpet välte i kurvan (LTR > 1, hög tyngdpunkt/fart).',
              });
              showRouteToast('SLÄPET VÄLTE! Sänk farten i kurvor med hög tyngdpunkt.', 8000);
            }
          }
        }
      }

      // Stega ruttläge (3 svenska rutter + dynamiska väghändelser) & IDM AI-trafik
      if (isRouteMode && !routeRun.completed) {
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

        // R2/D4: Stega dynamiska väghändelser (ATK, TMA, LGF-traktor, tjälskott, korsande älg, vind/blankis/grus/väderfronter)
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
          throttle: baseInp.throttle,
        });
        for (const ci of evtRes.flashedCameraIndices) routeWorld?.triggerCameraFlash(ci);
        if (evtRes.newViolations.length > 0) routeRun.violations.push(...evtRes.newViolations);
        if (evtRes.cameraFineAdded_kr > 0) routeRun.cameraFines_kr += evtRes.cameraFineAdded_kr;
        if (evtRes.wildlifeSavedAdded > 0) routeRun.wildlifeSavedCount += evtRes.wildlifeSavedAdded;
        if (evtRes.wildlifeCollision) {
          st = { ...st, v: st.v * 0.25 };
          sfx.fail();
        } else if (evtRes.slowVehicleCollision) {
          st = { ...st, v: st.v * 0.35 };
          sfx.fail();
        } else if (evtRes.alertKind === 'camera_flash') {
          sfx.cameraFlash();
        } else if (evtRes.alertKind === 'wildlife_warn') {
          sfx.wildlifeAlert();
        } else if (evtRes.alertKind === 'collision') {
          sfx.cone();
        }
        if (evtRes.toast) showRouteToast(evtRes.toast, 6500);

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
          showRouteToast(`Hastighetsöverträdelse (${Math.round(kmhNow)} / ${limNow} km/h)`, 4000);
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
                }
              : null,
            ekipage:
              !activeHctPresetId && td.routeTrailerId
                ? {
                    trailerId: td.routeTrailerId,
                    trailerItems: td.routeTrailerItems ?? [],
                    couplingPos_m: td.hctCouplingPos_m ?? null,
                    ...(td.routeTrailerOverride ? { trailerOverride: td.routeTrailerOverride } : {}),
                  }
                : null,
          });
          if (!bridge.allowed) {
            routeRun.bk2ViolationLogged = true;
            routeRun.violations.push({ s: proj.s, kind: 'bk2_bridge', message: bridge.reason });
            sfx.fail();
            showRouteToast(`BROÖVERTRÄDELSE: ${bridge.reason}`, 8000);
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
                }
              : null,
            ekipage:
              !activeHctPresetId && td.routeTrailerId
                ? {
                    trailerId: td.routeTrailerId,
                    trailerItems: td.routeTrailerItems ?? [],
                    couplingPos_m: td.hctCouplingPos_m ?? null,
                    trailerOverride: td.routeTrailerOverride ?? null,
                  }
                : null,
          });
          routeRun.inspectionResult = insp;
          policeSlipUntil = now + 9500;
          if (insp.verdict === 'passed') {
            sfx.success();
            showRouteToast('Polisens flygande kontroll: GODKÄND ✓ – lagliga axeltryck och säkrad last!', 7500);
          } else if (insp.verdict === 'indeterminate') {
            sfx.fail();
            showRouteToast(
              `Polisens kontroll: KAN INTE FASTSTÄLLAS – ${insp.findings[0] ?? insp.securingNote}`,
              9500,
            );
          } else {
            sfx.fail();
            showRouteToast(
              `Polisens kontroll UNDERKÄND ✕${insp.overloadFee_kr > 0 ? ` · Överlastavgift ${insp.overloadFee_kr.toLocaleString('sv-SE')} kr` : ''} – ${insp.findings[0] ?? insp.securingNote}`,
              9500,
            );
          }
        }

        // Stopp 1 live-delavlastning (datadrivet s) + animerad 3D-kundtruck + axeltrycks-diff
        if (routeUnloadPendingRef.current) {
          routeUnloadPendingRef.current = false;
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
            curParams = { ...curParams, mass_kg: stop1Res.newMass_kg };
            sfx.place();
            showRouteToast(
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
              throttle: baseInp.throttle,
            },
            true,
          );
          const endPayloadTon = currentRoutePayloadTon();
          const avgPayloadTon = routeRun.hasStop1Cargo
            ? 0.6 * routeStartPayloadTon + 0.4 * endPayloadTon
            : endPayloadTon;
          routeReport = buildRouteReport(routeRun, avgPayloadTon, activeRoute);
          lastEcoCoach = analyzeRouteTelemetry(routeTel.samples, routeReport);
          const careerRes = propsRef.current.onRouteCompleted?.(routeReport, {
            ecoCoach: lastEcoCoach,
            grossTon: curParams.mass_kg / 1000,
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
          const specs = HCT_PRESETS[activeHctPresetId].units;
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
          speed_ms: Math.max(0, st.v),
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
          st = { ...st, v: st.v * 0.35 };
          sfx.fail();
          showRouteToast(`Kollision med ${tfStep.collision.label}! Håll avstånd i körfältet.`, 6000);
        }
      }
      if (isRouteMode && routeTrafficCycleRef.current) {
        routeTrafficCycleRef.current = false;
        const order: TrafficDensity[] = ['none', 'normal', 'dense'];
        trafficDensityNow = order[(order.indexOf(trafficDensityNow) + 1) % order.length]!;
        trafficState = initTrafficState(activeRoute, trafficDensityNow);
      }
      if (isRouteMode && routeRestartPendingRef.current) {
        routeRestartPendingRef.current = false;
        spawnAtRouteStart();
      }

      // Stega realtids-lastfysiken i skåpet och Housners vätskeskvalp (tvåvägskopplade tillbaka in i chassit!)
      const cStep = stepCargoDyn(
        cargoDyn,
        { ax: out.ax, ay: out.ay, rollRad: out.rollRad, pitchRad: out.pitchRad },
        subDt,
      );
      cargoDyn = cStep.state;
      pendingRollImp += cStep.rollImpulse_Nms;
      pendingPitchImp += cStep.pitchImpulse_Nms;
      if (cStep.impactForce_N > maxStepImpact) maxStepImpact = cStep.impactForce_N;

      if (slosh.tanks.length > 0) {
        slosh = stepSloshSystem(
          slosh,
          { ax: out.ax, ay: out.ay, rollRad: out.rollRad, pitchRad: out.pitchRad },
          subDt,
        );
      }

      checkCones(st);

      // Stega provbanans automatiska mätportar (alla 11 körprov)
      const [tfx, tfz] = forwardVector(st.heading);
      const frontNowX = st.x + off * tfx;
      const frontNowZ = st.z + off * tfz;
      const rearNow =
        trailerState && trailerModel
          ? (() => {
              const [trFx, trFz] = forwardVector(trailerState.heading);
              const pivX = trailerModel.isFullTrailer ? (trailerState.turntableX ?? trailerState.hitchX) : trailerState.hitchX;
              const pivZ = trailerModel.isFullTrailer ? (trailerState.turntableZ ?? trailerState.hitchZ) : trailerState.hitchZ;
              const rearArm = trailerModel.isFullTrailer ? trailerModel.rearEnd - trailerModel.dollyOffsetX : trailerModel.rearEnd;
              return {
                x: pivX - rearArm * trFx,
                z: pivZ - rearArm * trFz,
                h: trailerState.heading,
              };
            })()
          : {
              x: frontNowX - g.rearEnd * tfx,
              z: frontNowZ - g.rearEnd * tfz,
              h: st.heading,
            };
      const dtRes = stepDrivingTests(
        dTests,
        {
          frontX: frontNowX,
          frontZ: frontNowZ,
          rearX: rearNow.x,
          rearZ: rearNow.z,
          headingRad: st.heading,
          rearHeadingRad: rearNow.h,
          v: st.v,
          ay: out.ay,
          rollDeg: (out.rollRad * 180) / Math.PI,
          betaDeg: (out.betaRad * 180) / Math.PI,
          brakeInput: baseInp.brake,
          brakeTemp_C: out.brakeTemp_C,
          trailerBrakeTemp_C: trailerOut?.brakeTemp_C,
          airPressure_bar: out.airPressure_bar,
          springBrakeActive: out.springBrakeActive,
          wheelLift: out.wheelLift || (trailerOut?.wheelLift ?? false),
          tipped: tipped || out.tipped || (trailerOut?.tipped ?? false),
          conesKnocked,
          shiftedCount: cargoDyn.shiftedCount,
          tippedCargoCount: cargoDyn.tippedCount,
          hydroplaning: out.hydroplaning || (trailerOut?.hydroplaning ?? false),
          gradePct: gradePctRef.current,
          hasTrailer: activeTrailerId !== 'none',
          articulationDeg: trailerOut?.articulationDeg ?? 0,
          turntableArticulationDeg: trailerOut?.turntableArticulationDeg ?? 0,
        },
        subDt,
      );
      dTests = dtRes.state;
      if (dtRes.triggerBlowout && blowoutRef.current === 'none') {
        blowoutRef.current = dtRes.triggerBlowout;
        setBlowoutWheel(dtRes.triggerBlowout);
        sfx.blowout();
      }
      if (dtRes.completed) {
        const rec = updateTrackRecord(trackRecordsRef.current, dtRes.completed);
        lastWasRecord = rec.isNewRecord;
        if (rec.isNewRecord) {
          trackRecordsRef.current = rec.records;
          setTrackRecords(rec.records);
          writeJson(KEYS.trackRecords, rec.records);
        }
        if (dtRes.completed.passed) sfx.success();
        else sfx.fail();
      }

      if ((out.skidding || out.wheelspin || out.absActive) && sinceMark >= 0.35) {
        placeSkid(st, out);
        sinceMark %= 0.35;
      } else if (sinceMark > 0.35) sinceMark = 0.35;
      if ((out.tipped || trailerOut?.tipped) && !tipped) {
        tipped = true;
        st = { ...st, v: 0, vy: 0, yawRate: 0 };
        fire('tipped');
        if (!propsRef.current.onDriveEvent) sfx.error();
      }
    }
    if (maxStepImpact > 2400 && now - lastImpactAudio > 200) {
      lastImpactAudio = now;
      sfx.cargoImpact(Math.min(1, maxStepImpact / 22000));
    }

    // Synka 3D-pallarnas verkliga läge (inkl. fallande travat gods), sid-/längstippvinkel, rullrotation och vätskeskvalp
    for (const ci of cargoDyn.items) {
      const pal = t.pallets.get(ci.id);
      if (!pal || pal.parent !== t.truck.body) continue;
      const liftY =
        Math.abs(Math.sin(ci.tiltRad)) * ci.lv * 0.44 + Math.abs(Math.sin(ci.pitchTiltRad)) * ci.lu * 0.44;
      pal.position.set(front + ci.u + ci.lu / 2, floorY + ci.w + liftY, W / 2 - (ci.v + ci.lv / 2));
      pal.rotation.order = 'ZXY';
      pal.rotation.set(-ci.tiltRad, itemRotatedById.get(ci.id) ? Math.PI / 2 : 0, ci.pitchTiltRad);
      const rollPiv = pal.userData.rollPivot as THREE.Object3D | undefined;
      if (rollPiv) {
        const axis = pal.userData.rollAxis as 'u' | 'v' | undefined;
        if (axis === 'u') {
          rollPiv.rotation.set(itemRotatedById.get(ci.id) ? ci.rollAngleRad : -ci.rollAngleRad, 0, 0);
        } else {
          rollPiv.rotation.set(0, 0, -ci.rollAngleRad);
        }
      }
    }
    for (const ts of slosh.tanks) {
      const pal = t.pallets.get(ts.params.id);
      const liq = pal?.userData.liquidPivot as THREE.Object3D | undefined;
      if (!liq) continue;
      if (itemRotatedById.get(ts.params.id)) {
        liq.rotation.set(-ts.surfaceTiltX_rad, 0, ts.surfaceTiltY_rad);
      } else {
        liq.rotation.set(ts.surfaceTiltY_rad, 0, ts.surfaceTiltX_rad);
      }
    }

    // Bilen (och ev. 3D-släp / HCT-tåg / AI-trafik) i scenen: bilens rigg har origo i A1
    const [fx, fz] = forwardVector(st.heading);
    const offNow = refOffset();
    slipVis += (out.slipRad - slipVis) * Math.min(1, dt * 8);
    t.truck.rig.position.set(st.x + offNow * fx, isRouteMode ? routeElevY : 0, st.z + offNow * fz);
    t.truck.rig.rotation.order = 'YXZ';
    t.truck.rig.rotation.y = curParams.chassis ? st.heading : st.heading + slipVis;
    t.truck.rig.rotation.z = isRouteMode ? -Math.atan(routeSlopePct / 100) : 0;
    // S1: Skuggfrustumet följer både höjd (y på +12,48 m-backen) och förskjuts ~10 m bakåt för HCT-tåg
    const shadowBack = activeHctPresetId ? 10 : activeTrailerId !== 'none' ? 5 : 0;
    t.follow(
      t.truck.rig.position.x - fx * shadowBack,
      t.truck.rig.position.z - fz * shadowBack,
      t.truck.rig.position.y,
    );

    if (hctModel && hctState) {
      hctModel.sync(hctState, isRouteMode ? routeElevAt : undefined, travelled / 0.5, baseInp.brake > 0);
    }
    if (isRouteMode) {
      const isDarkNow = (propsRef.current.timeOfDay ?? 'day') !== 'day';
      routeWorld?.setNightMode(isDarkNow);
      routeWorld?.updateDynamic(driveElapsed_s, isDarkNow);
      for (let wi = 0; wi < routeEvents.wildlife.length; wi++) {
        const wa = routeEvents.wildlife[wi]!;
        routeWorld?.syncWildlife(wi, wa.x, wa.y, wa.z, wa.heading, wa.walkPhase, wa.visible);
      }
      for (let si = 0; si < routeEvents.slowVehicles.length; si++) {
        const sv = routeEvents.slowVehicles[si]!;
        routeWorld?.syncSlowVehicle(si, sv.x, sv.y, sv.z, sv.heading, sv.pitchRad, sv.visible);
      }
      // D4: Dynamisk väderfront (regnskur/snödrev/dimma) justerar asfaltsväta & siktdimma lokalt
      const baseWet = (propsRef.current.road ?? 'dry') === 'wet' ? 1.0 : 0.0;
      t.asphaltPbr.wetnessUniform.value = Math.max(baseWet, lastRouteEvt?.weatherWetness ?? 0);
      if (t.scene.fog instanceof THREE.Fog) {
        const fogBoost = lastRouteEvt?.weatherFogBoost ?? 0;
        t.scene.fog.near = 180 * (1 - 0.65 * fogBoost);
        t.scene.fog.far = 720 * (1 - 0.62 * fogBoost);
      }
      if (trafficRig) trafficRig.update(trafficState, isDarkNow);
    }

    if (trailerModel && trailerState) {
      setTrailerAxleLiftVisual(trailerModel, lastTrailerAxleLifted ? 0 : null);
      const trHdg = trailerState.dollyHeading ?? trailerState.heading;
      const [trFxP, trFzP] = forwardVector(trHdg);
      const trPitchArm = Math.max(2.0, trailerModel.rearEnd * 0.72);
      const yFrontTr = isRouteMode ? routeElevAt(trailerState.hitchX, trailerState.hitchZ) : 0;
      const yRearTr = isRouteMode
        ? routeElevAt(trailerState.hitchX - trFxP * trPitchArm, trailerState.hitchZ - trFzP * trPitchArm)
        : 0;
      trailerModel.rig.position.set(trailerState.hitchX, yFrontTr, trailerState.hitchZ);
      trailerModel.rig.rotation.order = 'YXZ';
      trailerModel.rig.rotation.set(0, trHdg, isRouteMode ? -Math.atan2(yFrontTr - yRearTr, trPitchArm) : 0);
      if (trailerModel.boxRig) {
        trailerModel.boxRig.rotation.y = trailerOut?.turntableArticulationRad ?? 0;
      }
      const tRollVis = trailerOut
        ? trailerOut.tipped
          ? trailerOut.rollRad >= 0
            ? -0.46
            : 0.46
          : -trailerOut.rollRad
        : 0;
      trailerModel.body.rotation.x = tRollVis;
      trailerModel.rearLamp.emissiveIntensity = baseInp.brake > 0 ? ACTIVE_LAMP_EMISSIVE_INTENSITY : 0.28;
      trailerModel.reverseLamp.emissiveIntensity = reverse ? ACTIVE_LAMP_EMISSIVE_INTENSITY : 0;
      t.matLib.setTrailerBrakeDiscTemperature(trailerOut?.brakeTemp_C ?? 20);
      // Animera röda (matning) & gula (styrning) DUOMATIC-luftslangar mellan dragbilens bakstam och släpets dragstång/framvägg!
      const psiRad = trailerOut?.articulationRad ?? 0;
      const cosPsi = Math.cos(-psiRad);
      const sinPsi = Math.sin(-psiRad);
      const hSpec = trailerModel.hoses;
      for (const [hose, zOff] of [
        [hSpec.red, 0.14],
        [hSpec.yellow, -0.14],
      ] as [THREE.Mesh, number][]) {
        // Kopplingspunkt på dragbilen (-0,22 m framför dragkroken i bilens ram) roterad till släpets/dollyns lokala ram
        const tx = -0.22 * cosPsi + zOff * sinPsi;
        const tz = 0.22 * sinPsi + zOff * cosPsi;
        const axH = hSpec.anchorX - 0.05;
        const azH = zOff;
        const dxH = axH - tx;
        const dzH = azH - tz;
        const lenH = Math.max(0.3, Math.hypot(dxH, dzH));
        hose.position.set((tx + axH) * 0.5, hSpec.hitchY + 0.24, (tz + azH) * 0.5);
        hose.scale.set(1, 1, lenH);
        hose.rotation.set(0, Math.atan2(dxH, dzH), 0);
      }
      // 3D-däckbuktning + hjullyft på släpets boggiaxlar (2 axlar för kärra, 4 axlar för fullsläp)
      const trAxleCount = Math.max(1, trailerModel.axles.length);
      for (const ax of trailerModel.axles) {
        for (const w of ax.wheels) {
          w.spinner.rotation.z = trailerState.travelled / ax.R;
          const sideKg = trailerOut
            ? (w.side === 'left' ? trailerOut.wheelLoads.left_kg : trailerOut.wheelLoads.right_kg) / trAxleCount
            : 1000;
          const defl = computeTyreDeflection(sideKg, ax.R, w.twin);
          const eps = defl.squishRatio;
          const liftY = sideKg <= 10 ? 0.11 : 0;
          const targetPivotY = liftY - defl.deflection_m;
          w.pivot.position.y += (targetPivotY - w.pivot.position.y) * Math.min(1, dt * 16);
          const curEps = w.squish.scale.y > 0 ? 1 - w.squish.scale.y : 0;
          const smEps = curEps + (eps - curEps) * Math.min(1, dt * 16);
          w.squish.scale.set(1 + 0.14 * smEps, 1 - smEps, 1 + 0.36 * smEps);
        }
      }
    } else {
      t.matLib.setTrailerBrakeDiscTemperature(20);
    }

    lastSteeringFeel_Nm = out.steeringFeel_Nm;
    // Kontinuerligt Web Audio-körljud med faktiskt motorvarvtal, I-Shift-klonk, turboladdtryck & 3-stegs VEB+
    const rdNow = propsRef.current.road ?? 'dry';
    driveAudio.update({
      speed_ms: st.v,
      throttle: baseInp.throttle,
      brake: baseInp.brake,
      reverse,
      retarderActive: out.retarderActive,
      skidding: out.skidding || (trailerOut?.skidding ?? false),
      wheelspin: out.wheelspin,
      snowOrIce: rdNow === 'snow' || rdNow === 'ice',
      rpm: out.rpm,
      absEscPulse: out.absActive || out.escActive || out.rspActive,
      lowAirWarn: out.lowAirWarn,
      windSpeed_ms: lastWindSpeed_ms,
      turboBoost: out.turboBoost,
      retarderLevel: out.retarderLevel,
      gear: out.gear,
      engineCylinders: curParams.powertrain?.cylinders,
      fanActive: out.fanActive,
      isRangeShift: out.isRangeShift,
    });

    // Automatisk bromssträckemätare (registrerar stoppsträckan vid full inbromsning från ≥ 15 km/h)
    if (baseInp.brake > 0.25 && st.v >= 4.17 && !brakeRun) {
      brakeRun = { x0: st.x, z0: st.z, v0: st.v };
    } else if (brakeRun) {
      if (baseInp.brake < 0.05 || baseInp.throttle > 0 || st.v < -0.05) brakeRun = null;
      else if (st.v <= 0.05) {
        lastStop = { kmh: Math.round(brakeRun.v0 * 3.6), dist_m: Math.hypot(st.x - brakeRun.x0, st.z - brakeRun.z0) };
        brakeRun = null;
      }
    }

    // Fysisk VBG-kopplingsguide & automatisk fångsttratt mot parkerat släp på gården
    if (parkedTrailer && parkedTrailerModel && activeTrailerId === 'none') {
      const [hxNow, hzNow] = hitchWorldNow();
      lastCouplingAlign = evaluateCouplingAlignment(hxNow, hzNow, st.heading, st.v, parkedTrailer);
      if (lastCouplingAlign.canLatch && lastCouplingAlign.dist_m <= 0.16 && st.v < -0.04) {
        attachParkedTrailer();
      }
    } else {
      lastCouplingAlign = null;
    }

    const a1Track = ((a1 ? axleById.get(a1.id)?.trackWidth_mm : null) ?? 2050) / 1000;
    const ack = ackermannAngles(st.steer, curParams.wheelbase, a1Track);
    for (const ax of t.truck.axles) {
      if (isAxleLiftedNow(ax.id)) continue;
      // 2-DOF vertikal axelrörelse från ISO 8608 & vägbulor (ofjädrad hjulrörelse)
      const axComp =
        ax === a1
          ? suspOut.axleCompression_m.front
          : axleById.get(ax.id)?.driven === true
            ? suspOut.axleCompression_m.drive
            : suspOut.axleCompression_m.tag;
      ax.group.position.y = ax.R + Math.max(-0.07, Math.min(0.12, suspOut.heave_m + axComp));
      const wl = wheelLoadForAxle(ax, out.wheelLoads);
      for (const w of ax.wheels) {
        w.spinner.rotation.z = travelled / ax.R;
        if (ax === a1) w.pivot.rotation.y = w.side === 'left' ? ack.leftRad : ack.rightRad;
        else if (ax.x > a1X() && effectiveTagSteered(axleById.get(ax.id)?.steered === true, reverse, tagReverseLockRef.current)) {
          // Verklig medstyrande stödaxel dämpar ut styrutslaget över 40 km/h (och låses rakt med Backlås A3)
          const fadeSteer = Math.max(0, Math.min(1, 1 - (Math.abs(st.v) - 5) / 7));
          w.pivot.rotation.y = rearSteerAngle(ack.turnRadius_m, curParams.wheelbase, ax.x - a1X(), st.steer) * fadeSteer;
        } else {
          w.pivot.rotation.y = 0;
        }
        // Fysisk 3D-däcknedfjädring & däcksidesbuktning + synligt hjullyft + punkteringskollaps & vobbel!
        const wKg = wl ? (w.side === 'left' ? wl.left_kg : wl.right_kg) : 1000;
        const defl = computeTyreDeflection(wKg, ax.R, w.twin);
        const bo = blowoutRef.current;
        const isBlown =
          (bo === 'FL' && ax === a1 && w.side === 'left') ||
          (bo === 'FR' && ax === a1 && w.side === 'right') ||
          (bo === 'RL' && axleById.get(ax.id)?.driven === true && w.side === 'left') ||
          (bo === 'RR' && axleById.get(ax.id)?.driven === true && w.side === 'right');
        const eps = isBlown ? (w.twin ? 0.14 : 0.28) : defl.squishRatio;
        const wobbleY = isBlown ? Math.sin(travelled * 4.8) * (w.twin ? 0.012 : 0.032) : 0;
        const liftY = wKg <= 10 ? 0.11 : 0;
        // Vid punktering sänks navet med exakt den radiella kollapsen ax.R·eps så fälgen/däcket inte svävar över asfalten
        const targetPivotY = liftY - (isBlown ? ax.R * eps : defl.deflection_m) + wobbleY;
        w.pivot.position.y += (targetPivotY - w.pivot.position.y) * Math.min(1, dt * 16);
        const curEps = w.squish.scale.y > 0 ? 1 - w.squish.scale.y : 0;
        const smEps = curEps + (eps - curEps) * Math.min(1, dt * 16);
        w.squish.scale.set(1 + 0.14 * smEps, 1 - smEps, 1 + (isBlown ? 0.52 : 0.36) * smEps);
      }
    }
    t.truck.propShaft.rotation.x =
      (travelled / (curParams.powertrain?.rollingRadius_m ?? 0.506)) * (curParams.powertrain?.rearAxleRatio ?? 2.64);

    // 4-DOF krängning, nigning och 2-DOF vertikal heave drivs direkt av fysikmotorn (ingen dubbel fjäderfördröjning!)
    if (curParams.chassis) {
      const targetRoll = tipped ? (out.rollRad >= 0 ? -0.48 : 0.48) : -out.rollRad;
      t.anim.roll = targetRoll;
      t.anim.tRoll = targetRoll;
      const halfL = curParams.wheelbase * 0.5;
      const pitchSag = Math.sin(out.pitchRad) * halfL;
      const heaveOffset = suspOut.heave_m;
      t.anim.sagF = base.tSagF + pitchSag - heaveOffset;
      t.anim.tSagF = t.anim.sagF;
      t.anim.sagR = base.tSagR - pitchSag - heaveOffset;
      t.anim.tSagR = t.anim.sagR;
    } else {
      const rollRad = ((td.rollDegPerG * Math.PI) / 180) * (out.ay / G);
      t.anim.tRoll = tipped ? (out.ay >= 0 ? -0.45 : 0.45) : base.tRoll - rollRad;
      t.anim.tSagF = base.tSagF + (td.limF > 1e-6 ? ((td.kF * out.ax) / td.limF) * SAG_DYN : 0);
      t.anim.tSagR = base.tSagR + (td.limR > 1e-6 ? ((td.kR * out.ax) / td.limR) * SAG_DYN : 0);
    }

    // Blinkers (1,5 Hz enligt UNECE R48): manuell vänster/höger med automatisk rattåtergång + reläljud, varningsblinkers, helljus & arbetsljus
    const bMode = blinkerModeRef.current;
    if (bMode === 'left') {
      if (st.steer > 0.16) blinkerArmedSteerRef.current = true;
      else if (blinkerArmedSteerRef.current && st.steer < 0.04) {
        blinkerModeRef.current = 'off';
        blinkerArmedSteerRef.current = false;
        setBlinkerMode('off');
      }
    } else if (bMode === 'right') {
      if (st.steer < -0.16) blinkerArmedSteerRef.current = true;
      else if (blinkerArmedSteerRef.current && st.steer > -0.04) {
        blinkerModeRef.current = 'off';
        blinkerArmedSteerRef.current = false;
        setBlinkerMode('off');
      }
    }
    const blinkOn = Math.floor(driveElapsed_s * 3) % 2 === 0;
    const bModeNow = blinkerModeRef.current;
    const wantLeftBlink = bModeNow === 'left' || bModeNow === 'hazard' || (bModeNow === 'off' && reverse);
    const wantRightBlink = bModeNow === 'right' || bModeNow === 'hazard' || (bModeNow === 'off' && reverse);
    if (bModeNow !== 'off' && blinkOn !== lastBlinkSoundOn) {
      lastBlinkSoundOn = blinkOn;
      sfx.turnTick(blinkOn);
    } else if (bModeNow === 'off') {
      lastBlinkSoundOn = false;
    }
    const todCur = propsRef.current.timeOfDay ?? 'day';
    const hb = highBeamRef.current;
    const wlOn = workLightsRef.current;
    const baseHeadI = TOD[todCur].head;
    t.headLights.forEach((hl, idx) => {
      const sd = idx === 0 ? -1 : 1;
      hl.intensity = hb ? Math.max(460, baseHeadI * 3.4) : todCur !== 'day' ? Math.max(120, baseHeadI * 1.4) : baseHeadI;
      hl.distance = hb ? 165 : 70;
      hl.angle = hb ? 0.58 : 0.44;
      hl.penumbra = hb ? 0.65 : 0.55;
      hl.decay = hb ? 0.85 : 1.15;
      hl.target.position.set(hb ? -70 : -30, hb ? 0.35 : -0.5, sd * (hb ? 1.6 : 1.5));
    });
    for (const bm of t.truck.headBeamMeshes) bm.scale.set(hb ? 1.35 : 1, hb ? 1.75 : 1, hb ? 1.35 : 1);
    if (hb) {
      t.truck.headBeam.visible = true;
      t.truck.headBeam.opacity = todCur === 'day' ? 0.04 : 0.15;
    } else {
      t.updateHeadBeam(todCur, rdNow);
    }
    t.workPointLight.intensity = wlOn ? (todCur === 'day' ? 18 : 65) : 0;
    t.truck.workLamp.emissiveIntensity = wlOn ? ACTIVE_LAMP_EMISSIVE_INTENSITY : 0;
    t.truck.workBeam.visible = wlOn;
    t.truck.workBeam.opacity = wlOn ? (todCur === 'day' ? 0.05 : 0.16) : 0;
    t.matLib.setLightSignals({
      headlights: hb ? 1.45 : todCur === 'night' ? true : todCur === 'evening' ? 0.72 : false,
      brakeLights: baseInp.brake > 0 ? true : 0.11,
      reverseLights: reverse,
      turnLeft: wantLeftBlink && blinkOn,
      turnRight: wantRightBlink && blinkOn,
    });
    t.matLib.setBrakeDiscTemperature(out.brakeTemp_C);
    if (t.truck.wipers.length) {
      if (rdNow === 'wet' || rdNow === 'snow') {
        const speedW = rdNow === 'wet' ? 4.4 : 2.6;
        const ang = Math.sin(driveElapsed_s * speedW) * 0.62 - 0.55;
        for (const wp of t.truck.wipers) wp.rotation.x = ang;
      } else {
        for (const wp of t.truck.wipers) wp.rotation.x = -1.18;
      }
    }
    if (sprayPos && sprayVel && sprayLife && sprayAlpha && sprayPoints) {
      const wetOrSnow = rdNow === 'wet' || rdNow === 'snow';
      const spraying =
        (inWaterPoolNow && Math.abs(st.v) > 2.2) ||
        (wetOrSnow && (Math.abs(st.v) > 3 || out.wheelspin || out.skidding));
      if (spraying) {
        const sprayAxles = inWaterPoolNow
          ? t.truck.axles.filter((ax) => !isAxleLiftedNow(ax.id))
          : t.truck.axles.filter((ax) => axleById.get(ax.id)?.driven === true && !isAxleLiftedNow(ax.id));
        const travel = st.v < 0 ? -1 : 1;
        const bx = fx * travel;
        const bz = fz * travel;
        const c = Math.cos(st.heading);
        const sn = Math.sin(st.heading);
        const rx = st.x + offNow * fx;
        const rz = st.z + offNow * fz;
        const spd = Math.abs(st.v);
        const poolBoost = inWaterPoolNow ? 1.7 : 1.0;
        for (const sAx of sprayAxles) {
          for (const w of sAx.wheels) {
            const i = sprayCursor;
            sprayCursor = (sprayCursor + 1) % SPRAY_N;
            const lx = sAx.x;
            const lz = w.pivot.position.z;
            const kick = (1.4 + Math.random() * 1.1) * poolBoost;
            const along = spd - kick;
            sprayPos[i * 3] = rx + lx * c + lz * sn - bx * 0.3;
            sprayPos[i * 3 + 1] = 0.2;
            sprayPos[i * 3 + 2] = rz - lx * sn + lz * c - bz * 0.3;
            sprayVel[i * 3] = bx * along + (Math.random() - 0.5) * 0.7 * poolBoost;
            sprayVel[i * 3 + 1] = (1.1 + Math.random() * 1.1) * poolBoost;
            sprayVel[i * 3 + 2] = bz * along + (Math.random() - 0.5) * 0.7 * poolBoost;
            sprayLife[i] = inWaterPoolNow ? 0.95 : 0.85;
          }
        }
      }
      const drag = Math.exp(-2.4 * dt);
      for (let i = 0; i < SPRAY_N; i++) {
        if (sprayLife[i]! <= 0) continue;
        sprayLife[i] = sprayLife[i]! - dt;
        sprayVel[i * 3] = sprayVel[i * 3]! * drag;
        sprayVel[i * 3 + 1] = sprayVel[i * 3 + 1]! * drag;
        sprayVel[i * 3 + 2] = sprayVel[i * 3 + 2]! * drag;
        sprayPos[i * 3] = sprayPos[i * 3]! + sprayVel[i * 3]! * dt;
        sprayPos[i * 3 + 1] = sprayPos[i * 3 + 1]! + sprayVel[i * 3 + 1]! * dt;
        sprayPos[i * 3 + 2] = sprayPos[i * 3 + 2]! + sprayVel[i * 3 + 2]! * dt;
        sprayAlpha[i] = sprayLife[i]! > 0 ? (sprayLife[i]! / 0.95) * (inWaterPoolNow ? 0.68 : 0.5) : 0;
        if (sprayLife[i]! <= 0) sprayPos[i * 3 + 1] = -4;
      }
      const attrs = sprayPoints.geometry.attributes;
      attrs.position!.needsUpdate = true;
      attrs.aAlpha!.needsUpdate = true;
    }

    // Levande terminal: patrullerande 3D-motviktstruck med blinkande rotorljus
    t.yard.forklift.update(driveElapsed_s);

    // Fysikdrivna 3D-rökpartiklar: avgasplym, däcksladdrök, punkteringsrök & varm bromsrök (> 240 °C på bil och släp)
    {
      const cS = Math.cos(st.heading);
      const snS = Math.sin(st.heading);
      const rxS = st.x + offNow * fx;
      const rzS = st.z + offNow * fz;
      const spdAbsS = Math.abs(st.v);
      const coldAir = rdNow === 'snow' || rdNow === 'ice';

      // 1. Avgasplym bakom hytt/ljuddämpare (skalar med gaspådrag + vridmoment, vitare och synligare i kyla)
      exhaustTimer += dt;
      const exInterval = baseInp.throttle > 0.2 ? 0.045 : coldAir ? 0.095 : 0.16;
      if (exhaustTimer >= exInterval) {
        exhaustTimer = 0;
        const exLx = 1.65;
        const exLz = -1.02;
        const exWx = rxS + exLx * cS + exLz * snS;
        const exWz = rzS - exLx * snS + exLz * cS;
        const loadFac = Math.min(1, out.engineTorque_Nm / 2200);
        const shade = coldAir ? 0.86 : 0.42 - loadFac * 0.16;
        spawnSmoke(
          exWx,
          0.52,
          exWz,
          fx * st.v * 0.35 - snS * (0.9 + loadFac * 0.9) + (Math.random() - 0.5) * 0.3,
          0.65 + Math.random() * 0.45 + loadFac * 0.4,
          fz * st.v * 0.35 - cS * (0.9 + loadFac * 0.9) + (Math.random() - 0.5) * 0.3,
          coldAir ? 1.15 : 0.72 + loadFac * 0.35,
          coldAir ? 78 + loadFac * 42 : 48 + loadFac * 48,
          shade,
          shade + (coldAir ? 0.03 : 0.01),
          shade + (coldAir ? 0.06 : 0.03),
        );
      }

      // 2. Däcksladdrök, punkteringsrök och varm bromsrök (> 240 °C)
      smokeTimer += dt;
      if (smokeTimer >= 0.032) {
        smokeTimer = 0;
        const boNow = blowoutRef.current;
        const brakeSmoking = out.brakeTemp_C >= 240;
        const tyreSmoking = !onSnow && spdAbsS > 2.2 && (out.wheelspin || out.skidding || out.absActive);
        if (tyreSmoking || brakeSmoking || (boNow !== 'none' && spdAbsS > 2.0)) {
          for (const ax of t.truck.axles) {
            if (isAxleLiftedNow(ax.id)) continue;
            const isDrv = axleById.get(ax.id)?.driven === true;
            for (const w of ax.wheels) {
              const isBlownW =
                (boNow === 'FL' && ax === a1 && w.side === 'left') ||
                (boNow === 'FR' && ax === a1 && w.side === 'right') ||
                (boNow === 'RL' && isDrv && w.side === 'left') ||
                (boNow === 'RR' && isDrv && w.side === 'right');
              const emitBlown = isBlownW && spdAbsS > 0.3;
              const emitSkid =
                tyreSmoking &&
                (out.absActive || (out.wheelspin && isDrv) || (out.skidding && (out.skidMode === 'understeer' ? ax === a1 : isDrv)));
              const emitBrake = brakeSmoking && (ax === a1 || isDrv) && Math.random() < Math.min(1, (out.brakeTemp_C - 230) / 140);
              if (!emitBlown && !emitSkid && !emitBrake) continue;
              const lx = ax.x;
              const lz = w.pivot.position.z;
              const wx = rxS + lx * cS + lz * snS;
              const wz = rzS - lx * snS + lz * cS;
              if (emitBlown) {
                spawnSmoke(
                  wx,
                  0.22,
                  wz,
                  fx * st.v * 0.25 + (Math.random() - 0.5) * 0.9,
                  0.8 + Math.random() * 0.7,
                  fz * st.v * 0.25 + (Math.random() - 0.5) * 0.9,
                  1.05,
                  118,
                  0.26,
                  0.27,
                  0.3,
                );
              } else if (emitSkid) {
                spawnSmoke(
                  wx,
                  0.18,
                  wz,
                  fx * st.v * 0.2 + (Math.random() - 0.5) * 0.8,
                  0.65 + Math.random() * 0.65,
                  fz * st.v * 0.2 + (Math.random() - 0.5) * 0.8,
                  1.15,
                  128,
                  0.82,
                  0.84,
                  0.87,
                );
              }
              if (emitBrake) {
                spawnSmoke(
                  wx,
                  0.44,
                  wz,
                  fx * st.v * 0.15 + (Math.random() - 0.5) * 0.5,
                  0.95 + Math.random() * 0.55,
                  fz * st.v * 0.15 + (Math.random() - 0.5) * 0.5,
                  1.25,
                  112,
                  0.64,
                  0.71,
                  0.82,
                );
              }
            }
          }
        }
        // Varm bromsrök från överhettade släpbromsar (> 240 °C) – använder aktiv (inkl. Axellabb) släpgeometri
        if (trailerOut && trailerState && trailerModel && activeTrailerId !== 'none' && trailerOut.brakeTemp_C >= 240 && Math.random() < 0.75) {
          const [trFx, trFz] = forwardVector(trailerState.heading);
          const trSpecSmoke = resolveTrailerSpec(activeTrailerId);
          const isFullSmoke = trSpecSmoke.kind === 'full_trailer' && trailerState.turntableX !== undefined && trSpecSmoke.turntableToRearAxle_m !== undefined;
          const trAxX = isFullSmoke
            ? trailerState.turntableX! - trSpecSmoke.turntableToRearAxle_m! * trFx
            : trailerState.hitchX - trSpecSmoke.hitchToAxle_m * trFx;
          const trAxZ = isFullSmoke
            ? trailerState.turntableZ! - trSpecSmoke.turntableToRearAxle_m! * trFz
            : trailerState.hitchZ - trSpecSmoke.hitchToAxle_m * trFz;
          for (const sSide of [-1, 1]) {
            spawnSmoke(
              trAxX + Math.sin(trailerState.heading) * sSide * 0.98,
              0.45,
              trAxZ + Math.cos(trailerState.heading) * sSide * 0.98,
              trFx * st.v * 0.15 + (Math.random() - 0.5) * 0.6,
              1.0 + Math.random() * 0.5,
              trFz * st.v * 0.15 + (Math.random() - 0.5) * 0.6,
              1.2,
              115,
              0.66,
              0.73,
              0.84,
            );
          }
        }
        // G3: Varm bromsrök från överhettade HCT-axelgrupper (> 340 °C) i rutt- eller backkörning
        if (hctState && activeHctPresetId) {
          const hctSpecsSmoke = HCT_PRESETS[activeHctPresetId].units;
          for (let ui = 0; ui < hctState.units.length; ui++) {
            const up = hctState.units[ui]!;
            const us = hctSpecsSmoke[ui];
            if (!us || (up.brakeTemp_C ?? 40) <= 340 || Math.random() >= 0.7) continue;
            const [uFx, uFz] = forwardVector(up.heading);
            const ux = up.hitchX - uFx * us.hitchToAxle_m;
            const uz = up.hitchZ - uFz * us.hitchToAxle_m;
            const uy = isRouteMode ? routeElevAt(ux, uz) : 0;
            for (const sSide of [-1, 1]) {
              spawnSmoke(
                ux + Math.sin(up.heading) * sSide * 0.98,
                uy + 0.45,
                uz + Math.cos(up.heading) * sSide * 0.98,
                uFx * st.v * 0.15 + (Math.random() - 0.5) * 0.6,
                1.0 + Math.random() * 0.5,
                uFz * st.v * 0.15 + (Math.random() - 0.5) * 0.6,
                1.25,
                118,
                0.66,
                0.73,
                0.84,
              );
            }
          }
        }
      }

      const smDrag = Math.exp(-1.9 * dt);
      for (let i = 0; i < SMOKE_N; i++) {
        if (smokeLife[i]! <= 0) continue;
        smokeLife[i] = smokeLife[i]! - dt;
        smokeVel[i * 3] = smokeVel[i * 3]! * smDrag;
        smokeVel[i * 3 + 1] = smokeVel[i * 3 + 1]! * Math.exp(-0.7 * dt) + 0.35 * dt;
        smokeVel[i * 3 + 2] = smokeVel[i * 3 + 2]! * smDrag;
        smokePos[i * 3] = smokePos[i * 3]! + smokeVel[i * 3]! * dt;
        smokePos[i * 3 + 1] = smokePos[i * 3 + 1]! + smokeVel[i * 3 + 1]! * dt;
        smokePos[i * 3 + 2] = smokePos[i * 3 + 2]! + smokeVel[i * 3 + 2]! * dt;
        smokeSize[i] = smokeSize[i]! + 34 * dt;
        const frac = Math.max(0, smokeLife[i]! / Math.max(0.1, smokeMaxLife[i]!));
        smokeAlpha[i] = frac * 0.44;
        if (smokeLife[i]! <= 0) {
          smokePos[i * 3 + 1] = -6;
          smokeAlpha[i] = 0;
        }
      }
      const sAttrs = smokePoints.geometry.attributes;
      sAttrs.position!.needsUpdate = true;
      sAttrs.aAlpha!.needsUpdate = true;
      sAttrs.aSize!.needsUpdate = true;
      sAttrs.aColor!.needsUpdate = true;
    }

    // Körkamera (C växlar): följekamera, 1:a-persons hyttvy (med blick-i-kurva), sidorutebackvy, hjulvy eller ovanifrån
    const rp = t.truck.rig.position;
    const camMode = driveCamRef.current;
    const k = 1 - Math.exp(-dt * 3.5);

    // Prediktiva 3D-spårband på asfalten (J växlar Auto / På / Av)
    const tMode = trajModeRef.current;
    const showTrajectory =
      tMode === 'on' || (tMode === 'auto' && (reverse || currentTrackId === 'swept_turn' || currentTrackId === 'circle'));
    trajGroup.visible = showTrajectory;
    if (showTrajectory) {
      const trSpecTraj = activeTrailerId !== 'none' ? resolveTrailerSpec(activeTrailerId) : null;
      // Spårbanden räknas från framaxelns verkliga läge (riggens origo är ursprungliga A1; A1 kan vara flyttad i Axellabbet)
      const a1Off = a1X();
      const traj = predictVehicleTrajectory({
        frontAxleX: rp.x - a1Off * fx,
        frontAxleZ: rp.z - a1Off * fz,
        heading_rad: st.heading,
        wheelbase_m: curParams.wheelbase,
        frontOverhang_m: g.frontOverhang + a1Off,
        truckRearEnd_m: g.rearEnd - a1Off,
        truckWidth_m: g.extWidth,
        steer_rad: st.steer,
        reverse,
        steps: TRAJ_STEPS,
        stepLength_m: 0.6,
        trailer:
          trSpecTraj && trailerState && trailerModel
            ? {
                kind: trSpecTraj.kind ?? 'center_axle',
                hitchBehindRearAxle_m: Math.max(0.4, g.rearEnd - (a1X() + curParams.wheelbase)),
                hitchToAxle_m: trSpecTraj.hitchToAxle_m,
                dollyHitchToAxle_m: trSpecTraj.dollyHitchToAxle_m,
                turntableToRearAxle_m: trSpecTraj.turntableToRearAxle_m,
                rearEndFromPivot_m: trailerModel.isFullTrailer
                  ? trailerModel.rearEnd - trailerModel.dollyOffsetX
                  : trailerModel.rearEnd,
                extWidth_m: trailerModel.extWidth,
                dollyHeading_rad: trailerState.dollyHeading ?? trailerState.heading,
                trailerHeading_rad: trailerState.heading,
                dollyLocked: Boolean(trailerOut?.dollyLockedActive || (dollyLockRef.current && Math.abs(st.v) < 4.2)),
              }
            : null,
      });
      let hitsAny = traj.willJackknife;
      for (let i = 0; i <= TRAJ_STEPS; i++) {
        const rl = traj.rearLeft[i]!;
        const rr = traj.rearRight[i]!;
        const rm = traj.rearCenter[i]!;
        const fl = traj.frontLeft[i]!;
        const fr = traj.frontRight[i]!;
        trajRearL.arr[i * 3] = rl.x;
        trajRearL.arr[i * 3 + 1] = 0.028;
        trajRearL.arr[i * 3 + 2] = rl.z;
        trajRearR.arr[i * 3] = rr.x;
        trajRearR.arr[i * 3 + 1] = 0.028;
        trajRearR.arr[i * 3 + 2] = rr.z;
        trajRearMid.arr[i * 3] = rm.x;
        trajRearMid.arr[i * 3 + 1] = 0.026;
        trajRearMid.arr[i * 3 + 2] = rm.z;
        trajFrontL.arr[i * 3] = fl.x;
        trajFrontL.arr[i * 3 + 1] = 0.024;
        trajFrontL.arr[i * 3 + 2] = fl.z;
        trajFrontR.arr[i * 3] = fr.x;
        trajFrontR.arr[i * 3 + 1] = 0.024;
        trajFrontR.arr[i * 3 + 2] = fr.z;
        if (!hitsAny && i >= 2 && (pointHitsObstacle(rl.x, rl.z) || pointHitsObstacle(rr.x, rr.z))) {
          hitsAny = true;
        }
      }
      const rearHex = hitsAny ? 0xf85149 : 0x3fb950;
      trajRearL.matL.color.setHex(rearHex);
      trajRearR.matL.color.setHex(rearHex);
      trajRearL.geoL.attributes.position!.needsUpdate = true;
      trajRearR.geoL.attributes.position!.needsUpdate = true;
      trajRearMid.geoL.attributes.position!.needsUpdate = true;
      const showFrontSweep = !reverse && Math.abs(st.steer) > 0.035;
      trajFrontL.ln.visible = showFrontSweep;
      trajFrontR.ln.visible = showFrontSweep;
      if (showFrontSweep) {
        trajFrontL.geoL.attributes.position!.needsUpdate = true;
        trajFrontR.geoL.attributes.position!.needsUpdate = true;
      }
    }

    // 4-punkts hyttfjädring (luftfjädrad hytt över ramen, ~1,5 Hz + vertikal ramacceleration från suspension.ts & ISO 8608)
    const cabDt = Math.min(0.03, dt);
    const speedMicro = Math.min(1, Math.max(0, (Math.abs(st.v) - 0.8) / 10));
    const roadL = speedMicro > 0 ? roadMicroElevation(rp.x + Math.sin(st.heading), rp.z + Math.cos(st.heading)) : 0;
    const roadR = speedMicro > 0 ? roadMicroElevation(rp.x - Math.sin(st.heading), rp.z - Math.cos(st.heading)) : 0;
    const microPitch = (roadL + roadR) * 18 * speedMicro + suspOut.cabAccelZ_mps2 * 0.045;
    const microRoll = (roadL - roadR) * 26 * speedMicro;
    cabPitchRate += (-out.ax * 0.011 + microPitch - 92 * cabPitch - 11 * cabPitchRate) * cabDt;
    cabPitch = Math.max(-0.048, Math.min(0.048, cabPitch + cabPitchRate * cabDt));
    cabRollRate += (out.ay * 0.013 + microRoll - 108 * cabRoll - 12 * cabRollRate) * cabDt;
    cabRoll = Math.max(-0.055, Math.min(0.055, cabRoll + cabRollRate * cabDt));

    if (t.truck.cabMount) t.truck.cabMount.rotation.set(-cabRoll, 0, cabPitch);
    t.truck.cabInterior.visible = camMode === 'cab';
    t.truck.steeringWheel.rotation.x = st.steer * 13.5;

    // Dubbla konvexa live-backspeglar (vänster & höger) med automatisk vidvinkel vid backning / skarp släpvinkel
    const mMode = mirrorModeRef.current;
    const autoMirrors = camMode === 'cab' || camMode === 'window' || reverse || activeTrailerId !== 'none';
    const wantMirror = mMode === 'off' ? false : mMode === 'both' || mMode === 'left' ? true : autoMirrors;
    const wantMirrorRight = mMode === 'off' || mMode === 'left' ? false : mMode === 'both' ? true : autoMirrors;
    t.mirrorActive = wantMirror;
    t.mirrorRightActive = wantMirrorRight;
    t.truck.rig.updateMatrixWorld(true);
    const wrapMirrorAng = (a: number) => {
      let r = a;
      while (r > Math.PI) r -= 2 * Math.PI;
      while (r < -Math.PI) r += 2 * Math.PI;
      return r;
    };
    const boxBendRad = trailerState ? wrapMirrorAng(trailerState.heading - st.heading) : 0;
    const psi1Rad = trailerOut?.articulationRad ?? 0;
    const psiBend = Math.abs(boxBendRad) > Math.abs(psi1Rad) ? boxBendRad : psi1Rad;
    const absPsiMirror = Math.max(
      Math.abs(trailerOut?.articulationDeg ?? 0),
      Math.abs(trailerOut?.turntableArticulationDeg ?? 0),
      Math.abs((boxBendRad * 180) / Math.PI),
    );
    const mirrorWideAngle = reverse || absPsiMirror > 8;
    const desiredMirrorFov = 38 + Math.min(14, absPsiMirror * 0.28 + (reverse ? 4 : 0));
    if (wantMirror) {
      const panL = Math.max(0, Math.min(2.6, -Math.sin(psiBend) * 2.8));
      const mEyeL = t.truck.body.localToWorld(_camV1.set(-g.frontOverhang + 0.18, 2.52, g.extWidth / 2 + 0.33));
      const mAimL = t.truck.body.localToWorld(_camV2.set(g.rearEnd + 11, 1.25, g.extWidth / 2 - 0.22 + panL));
      t.mirrorCam.position.copy(mEyeL);
      t.mirrorCam.lookAt(mAimL);
      if (Math.abs(t.mirrorCam.fov - desiredMirrorFov) > 0.2) {
        t.mirrorCam.fov += (desiredMirrorFov - t.mirrorCam.fov) * Math.min(1, dt * 6);
        t.mirrorCam.updateProjectionMatrix();
      }
    }
    if (wantMirrorRight) {
      const panR = Math.max(0, Math.min(2.6, Math.sin(psiBend) * 2.8));
      const mEyeR = t.truck.body.localToWorld(_camV1.set(-g.frontOverhang + 0.18, 2.52, -(g.extWidth / 2 + 0.33)));
      const mAimR = t.truck.body.localToWorld(_camV2.set(g.rearEnd + 11, 1.25, -(g.extWidth / 2 - 0.22 + panR)));
      t.mirrorRightCam.position.copy(mEyeR);
      t.mirrorRightCam.lookAt(mAimR);
      if (Math.abs(t.mirrorRightCam.fov - desiredMirrorFov) > 0.2) {
        t.mirrorRightCam.fov += (desiredMirrorFov - t.mirrorRightCam.fov) * Math.min(1, dt * 6);
        t.mirrorRightCam.updateProjectionMatrix();
      }
    }

    // 3D-back-/VBG-kopplingskamera (PIP): aktiveras automatiskt i backväxel eller inom 15 m från parkerat släp
    const nearParked = Boolean(parkedTrailer && lastCouplingAlign && lastCouplingAlign.dist_m <= 15);
    const wantBackupCam = reverse || nearParked;
    t.backupCamActive = wantBackupCam;
    if (wantBackupCam) {
      if (trailerModel && trailerState && !nearParked) {
        trailerModel.rig.updateMatrixWorld(true);
        const bxRear = trailerModel.isFullTrailer ? trailerModel.rearEnd - trailerModel.dollyOffsetX : trailerModel.rearEnd;
        const bEye = trailerModel.body.localToWorld(_camV1.set(bxRear + 0.05, 3.15, 0));
        const bAim = trailerModel.body.localToWorld(_camV2.set(bxRear + 7.5, 0.35, 0));
        t.backupCam.position.copy(bEye);
        t.backupCam.lookAt(bAim);
      } else {
        // VBG-kamera direkt över dragkroken riktad snett ned mot kopplingskäft och dragstångsögla
        const bEye = t.truck.body.localToWorld(_camV1.set(g.rearEnd - 0.18, nearParked ? 1.55 : 2.95, 0));
        const bAim = t.truck.body.localToWorld(_camV2.set(g.rearEnd + (nearParked ? 3.2 : 6.8), nearParked ? 0.42 : 0.35, 0));
        t.backupCam.position.copy(bEye);
        t.backupCam.lookAt(bAim);
      }
    }

    // Fri kamerarotation & återcentrering under Provkörning
    const csNow = camSettingsRef.current;
    const fovDelta = csNow.fovDeg - DEFAULT_CAMERA_SETTINGS.fovDeg;
    if (camMode !== prevDriveCamMode) {
      prevDriveCamMode = camMode;
      freeYaw = 0;
      freePitch = 0;
      freeZoom = 1.0;
      t.camera.up.set(0, 1, 0);
    }
    if (!csNow.driveFreeLook) {
      freeYaw = 0;
      freePitch = 0;
      freeZoom = 1.0;
    } else if (csNow.driveAutoCenter && !freeDragging && Math.abs(st.v) > 1.2) {
      const decay = Math.exp(-dt * 1.45);
      freeYaw *= decay;
      freePitch *= decay;
      if (Math.abs(freeYaw) < 0.002) freeYaw = 0;
      if (Math.abs(freePitch) < 0.002) freePitch = 0;
    }

    let targetFov = csNow.fovDeg;
    if (camMode === 'cab') {
      t.camera.up.set(0, 1, 0);
      t.truck.cabInterior.rotation.set(-cabRoll * 0.45, 0, cabPitch * 0.45);
      // Mjuk blick-i-kurva (upp till ~±9° med rattutslaget) + fri huvudvridning med musen
      cabLookYaw += (st.steer * 5.8 - cabLookYaw) * Math.min(1, dt * 5.5);
      const eyeLocal = _camV1.set(-g.frontOverhang - 0.1, 2.42 - cabPitch * 0.1, 0.52 - cabRoll * 0.12);
      const baseLookDist = 26;
      const baseDy = -1.07 - cabPitch * 14;
      const baseDz = -cabRoll * 2.0 + cabLookYaw;
      const lookVec = _camV2.set(-baseLookDist, baseDy, baseDz);
      if (freeYaw !== 0 || freePitch !== 0) {
        lookVec.applyAxisAngle(_axisZ, -freePitch);
        lookVec.applyAxisAngle(_axisY, freeYaw);
      }
      const aimLocal = _camV3.copy(eyeLocal).add(lookVec);
      const eye = t.truck.body.localToWorld(eyeLocal);
      const aim = t.truck.body.localToWorld(aimLocal);
      camPos.copy(eye);
      camTgt.copy(aim);
      targetFov = Math.max(40, Math.min(78, 58 + fovDelta + (freeZoom - 1) * 16));
    } else if (camMode === 'window') {
      t.camera.up.set(0, 1, 0);
      // Sidoruta-backvy: föraren lutar ut huvudet genom vänster sidoruta och ser rakt bakåt längs skåp och hela släpet!
      const panOut = trailerOut ? Math.max(-1.2, Math.min(3.6, -Math.sin(psiBend) * 4.0)) : 0;
      const eyeLocal = _camV1.set(-g.frontOverhang + 0.56, 2.38 - cabPitch * 0.1, g.extWidth / 2 + 0.28);
      const aimLocal = _camV2.set(g.rearEnd + (activeTrailerId !== 'none' ? 15 : 8), 1.28, g.extWidth / 2 - 0.08 + panOut);
      const dirLocal = aimLocal.sub(eyeLocal);
      if (freeYaw !== 0 || freePitch !== 0) {
        dirLocal.applyAxisAngle(_axisZ, freePitch);
        dirLocal.applyAxisAngle(_axisY, freeYaw);
      }
      const aimTargetLocal = _camV3.copy(eyeLocal).add(dirLocal);
      const eye = t.truck.body.localToWorld(eyeLocal);
      const aim = t.truck.body.localToWorld(aimTargetLocal);
      camPos.lerp(eye, Math.min(1, dt * 10));
      camTgt.lerp(aim, Math.min(1, dt * 10));
      targetFov = Math.max(36, Math.min(72, 50 + fovDelta + (freeZoom - 1) * 14));
    } else if (camMode === 'wheel') {
      t.camera.up.set(0, 1, 0);
      // Generös hjul- och chassivy (fri från sidoskjol, roterbar och zoombar)
      const ch = Math.cos(st.heading);
      const sh = Math.sin(st.heading);
      const look = _camV1.set(rp.x + 3.0 * ch, 0.95, rp.z - 3.0 * sh);
      const distScale = freeZoom * csNow.chaseDistanceScale;
      const baseOff = _camV2.set(
        (0.9 * ch + 7.4 * sh) * distScale,
        1.15 * distScale,
        (-0.9 * sh + 7.4 * ch) * distScale,
      );
      if (freeYaw !== 0 || freePitch !== 0) {
        baseOff.applyAxisAngle(_axisY, freeYaw);
        const horiz = Math.hypot(baseOff.x, baseOff.z);
        baseOff.y = Math.max(0.35, Math.min(10, baseOff.y + horiz * Math.sin(freePitch) * 0.85));
      }
      const desired = _camV3.copy(look).add(baseOff);
      camPos.lerp(desired, Math.min(1, dt * 8));
      camTgt.lerp(look, Math.min(1, dt * 8));
      targetFov = Math.max(35, Math.min(68, 44 + fovDelta));
    } else if (camMode === 'top') {
      const isFullTr = trailerModel?.isFullTrailer ?? false;
      const isBk4Tr = (trailerModel?.rearAxles ?? 2) >= 3;
      const hctTopExtra =
        activeHctPresetId === 'adouble34' || activeHctPresetId === 'bdouble32'
          ? 24
          : activeHctPresetId === 'nordic27'
            ? 18
            : activeHctPresetId === 'semi136'
              ? 8
              : 0;
      const topH = (isBk4Tr ? 44 : isFullTr ? 40 : activeTrailerId !== 'none' ? 32 : 26 + hctTopExtra) * freeZoom;
      const topBack = isBk4Tr ? 12.5 : isFullTr ? 11 : activeTrailerId !== 'none' ? 7 : 3 + hctTopExtra * 0.48;
      const look = _camV1.set(rp.x - fx * topBack, rp.y + 1.2, rp.z - fz * topBack);
      const tiltOff = _camV2.set(0, topH, 0.01);
      if (freeYaw !== 0) {
        tiltOff.x = Math.sin(freeYaw) * topH * 0.28;
        tiltOff.z = Math.cos(freeYaw) * topH * 0.28;
      }
      const desired = _camV3.copy(look).add(tiltOff);
      if (csNow.topCamFollowHeading && Math.abs(freeYaw) < 0.01) {
        t.camera.up.set(fx, 0, fz);
      } else {
        t.camera.up.set(0, 1, 0);
      }
      camPos.lerp(desired, k);
      camTgt.lerp(look, k);
      targetFov = Math.max(35, Math.min(68, 42 + fovDelta));
    } else {
      t.camera.up.set(0, 1, 0);
      const isFullTr = trailerModel?.isFullTrailer ?? false;
      const isBk4Tr = (trailerModel?.rearAxles ?? 2) >= 3;
      const hctBehindExtra =
        activeHctPresetId === 'adouble34' || activeHctPresetId === 'bdouble32'
          ? 24
          : activeHctPresetId === 'nordic27'
            ? 18
            : activeHctPresetId === 'semi136'
              ? 11
              : 0;
      const distScale = csNow.chaseDistanceScale * freeZoom;
      const behind = (g.rearEnd + (isBk4Tr ? 24.5 : isFullTr ? 22 : activeTrailerId !== 'none' ? 16.5 : 10 + hctBehindExtra)) * distScale;
      const chaseY = (isBk4Tr ? 7.6 : isFullTr ? 7.2 : activeTrailerId !== 'none' ? 6.4 : 5.4 + (hctBehindExtra > 0 ? 2.4 : 0)) * Math.sqrt(distScale);
      let lookX: number;
      let lookZ: number;
      const baseOff = _camV2;
      if (reverse) {
        // Stabil back-följekamera knuten till vald backväxel (aldrig 180°-kast vid stillastående!):
        // snett ovanför förarsidan med fri sikt över hytten mot bakstam/släp och lastficka.
        const lxSide = Math.sin(st.heading) * 3.4 * distScale;
        const lzSide = Math.cos(st.heading) * 3.4 * distScale;
        if (trailerState && trailerModel) {
          const [trFxC, trFzC] = forwardVector(trailerState.heading);
          const pivXC = trailerModel.isFullTrailer ? (trailerState.turntableX ?? trailerState.hitchX) : trailerState.hitchX;
          const pivZC = trailerModel.isFullTrailer ? (trailerState.turntableZ ?? trailerState.hitchZ) : trailerState.hitchZ;
          const armC = trailerModel.isFullTrailer ? trailerModel.rearEnd - trailerModel.dollyOffsetX : trailerModel.rearEnd;
          lookX = rp.x * 0.35 + (pivXC - armC * trFxC) * 0.65;
          lookZ = rp.z * 0.35 + (pivZC - armC * trFzC) * 0.65;
        } else {
          lookX = rp.x - fx * g.rearEnd;
          lookZ = rp.z - fz * g.rearEnd;
        }
        baseOff.set(
          rp.x + fx * (behind * 0.52) + lxSide - lookX,
          chaseY + 3.4 - 1.6,
          rp.z + fz * (behind * 0.52) + lzSide - lookZ,
        );
      } else {
        lookX = rp.x + fx * (isFullTr ? 2 : activeTrailerId !== 'none' ? 3 : 6);
        lookZ = rp.z + fz * (isFullTr ? 2 : activeTrailerId !== 'none' ? 3 : 6);
        baseOff.set(rp.x - fx * behind - lookX, chaseY - 1.6, rp.z - fz * behind - lookZ);
        // När bilen står backad intill lastkajen: vrid automatiskt ut kameran i fri 3/4-vinkel utanför kajväggen/taket,
        // och glid mjukt in rakt bakom bilen så snart man rullar 8–10 m fram från kajen!
        if (rp.x > t.dock.x0 - 12 && Math.abs(rp.z) < 8.5) {
          const dockClear = Math.max(0, Math.min(1, (rp.x - (t.dock.x0 - 12)) / 9));
          baseOff.applyAxisAngle(_axisY, -dockClear * 0.88);
          baseOff.y += dockClear * 2.4;
        }
      }
      if (freeYaw !== 0 || freePitch !== 0) {
        baseOff.applyAxisAngle(_axisY, freeYaw);
        const horiz = Math.hypot(baseOff.x, baseOff.z);
        const curPitch = Math.atan2(baseOff.y, Math.max(0.5, horiz));
        const nextPitch = Math.max(0.08, Math.min(1.22, curPitch + freePitch));
        const rad = baseOff.length();
        const newHoriz = Math.cos(nextPitch) * rad;
        const scaleH = horiz > 1e-4 ? newHoriz / horiz : 1;
        baseOff.x *= scaleH;
        baseOff.z *= scaleH;
        baseOff.y = Math.sin(nextPitch) * rad;
      }
      const look = _camV1.set(lookX, rp.y + 1.6, lookZ);
      const desired = _camV4.copy(look).add(baseOff);
      camPos.lerp(desired, k);
      camTgt.lerp(look, k);
      targetFov = Math.max(35, Math.min(72, csNow.fovDeg + Math.min(7, (Math.abs(st.v) / 25) * 7)));
    }
    t.camera.position.copy(camPos);
    t.controls.target.copy(camTgt);
    t.camera.lookAt(camTgt);
    if (Math.abs(t.camera.fov - targetFov) > 0.01) {
      t.camera.fov += (targetFov - t.camera.fov) * k;
      t.camera.updateProjectionMatrix();
    }
    t.kick();
    if (now - hudAt > 90) {
      hudAt = now;
      // Digital ombordvåg (Load Indicator ur aktuella axellaster, avrundat i typisk 0,1 t upplösning)
      const scaleFrontT = (out.dynFront_kg ?? curParams.frontLoad_kg ?? 6500) / 1000;
      const scaleRearT = (out.dynDrive_kg + (out.dynRearNonDriven_kg ?? 0)) / 1000;
      const scaleTrSpec = activeTrailerId !== 'none' ? resolveTrailerSpec(activeTrailerId) : null;
      const scaleTrT = scaleTrSpec ? Math.max(0, scaleTrSpec.mass_kg - (td.couplingIncludedInTruckMass_kg ?? 0)) / 1000 : null;
      const onboardScale = {
        front_t: Math.round(scaleFrontT * 10) / 10,
        rear_t: Math.round(scaleRearT * 10) / 10,
        trailer_t: scaleTrT != null ? Math.round(scaleTrT * 10) / 10 : null,
        total_t: Math.round((scaleFrontT + scaleRearT + (scaleTrT ?? 0)) * 10) / 10,
      };
      const gearText =
        out.gear === 0
          ? 'C1'
          : out.gear === -3
            ? 'RC1'
            : out.gear < 0
              ? `R${Math.abs(out.gear)}`
              : `${manualGearRef.current !== null ? 'M' : 'D'}${out.gear}`;
      if (t.truck.dashboard && camMode === 'cab') {
        t.truck.dashboard.update({
          speedKmh: Math.abs(st.v) * 3.6,
          rpm: out.rpm,
          gearLabel: gearText,
          airBar: out.airPressure_bar,
          brakeTempC: out.brakeTemp_C,
          torqueNm: out.engineTorque_Nm,
          retarder: out.retarderActive,
          abs: out.absActive,
          esc: out.escActive || out.rspActive,
          diffLock: out.diffLockActive,
          lowAir: out.lowAirWarn || out.springBrakeActive,
          hydroplaning: out.hydroplaning,
          blowout: blowoutRef.current !== 'none',
          vebStage: vebStageRef.current,
          cruiseKmh: cruiseEnabledRef.current ? cruiseTargetRef.current : null,
          dollyLocked: Boolean(trailerOut?.dollyLockedActive),
          hillHold: ctrlOut.hillHoldActive,
          turboBoost: out.turboBoost,
          driveMode: out.driveMode,
          iRoll: out.iRollActive,
          crawler: out.crawlerActive,
          tractionAssist: out.tractionAssistActive,
          blinkLeft: wantLeftBlink && blinkOn,
          blinkRight: wantRightBlink && blinkOn,
          highBeam: hb,
          workLights: wlOn,
          onboardScale,
        });
      }
      const ptSpecNow = curParams.powertrain ?? resolvePowertrain(propsRef.current.vehicle);
      if (sideCurvePtsCache.spec !== ptSpecNow) {
        sideCurvePtsCache.spec = ptSpecNow;
        sideCurvePtsCache.pts = computeEngineCurvePoints(ptSpecNow, 60);
      }
      const isLngNow = out.fuelKind === 'lng';
      const primRateNow = isLngNow ? out.lngRate_kgph : out.fuelRate_lph;
      const primUsedNow = isLngNow ? out.lngUsed_kg : out.fuelUsed_l;
      const distKmNow = out.distance_m / 1000;
      const avgPer100Now = distKmNow >= 0.05 ? (primUsedNow / distKmNow) * 100 : null;
      if (t.truck.sideDisplay && camMode === 'cab') {
        t.truck.sideDisplay.update({
          engineLabel: ptSpecNow.engineLabel,
          fuelKind: out.fuelKind,
          rpm: out.rpm,
          redlineRpm: ptSpecNow.redline_rpm,
          peakTorqueLow_rpm: ptSpecNow.peakTorqueLow_rpm,
          peakTorqueHigh_rpm: ptSpecNow.peakTorqueHigh_rpm,
          peakTorque_Nm: ptSpecNow.torque_Nm,
          torque_Nm: out.engineTorque_Nm,
          power_kW: out.enginePower_kW,
          loadPct: out.engineLoadPct,
          gearLabel: gearText,
          gearRange: out.gearRange,
          gearSplit: out.gearSplit,
          totalRatio: out.totalRatio,
          clutchTemp_C: out.clutchTemp_C,
          clutchSlipPct: out.clutchSlipRatio * 100,
          clutchWarn: out.clutchOverheatWarn,
          coolantTemp_C: out.coolantTemp_C,
          fanActive: out.fanActive,
          oilTemp_C: out.oilTemp_C,
          oilPressure_bar: out.oilPressure_bar,
          egt_C: out.egt_C,
          fuelCutOff: out.fuelCutOff,
          primaryRate: primRateNow,
          fuelPer100km: out.fuelPer100km,
          avgPer100km: avgPer100Now,
          curvePts: sideCurvePtsCache.pts,
        });
      }
      if (now - lastPtHistAt >= 150) {
        lastPtHistAt = now;
        ptHistBuf.push({
          rpm: out.rpm,
          loadPct: out.engineLoadPct,
          rate: out.fuelCutOff ? 0 : primRateNow,
        });
        if (ptHistBuf.length > 100) ptHistBuf.shift();
        // Uppdatera endast React-state när Motor-HUD [6] är synlig (bufferten fylls ändå i bakgrunden)
        if (engineHudOpenRef.current) setPtHistory(ptHistBuf.slice());
      }
      const powertrainHudData: PowertrainLiveTelemetry = {
        speed_kmh: Math.abs(st.v) * 3.6,
        gearLabel: gearText,
        gearRange: out.gearRange,
        gearSplit: out.gearSplit,
        gearboxRatio: out.gearboxRatio,
        rearAxleRatio: out.rearAxleRatio,
        totalRatio: out.totalRatio,
        isRangeShift: out.isRangeShift,
        rotationalInertiaFactor: out.rotationalInertiaFactor,
        rpm: out.rpm,
        engineTorque_Nm: out.engineTorque_Nm,
        enginePower_kW: out.enginePower_kW,
        wheelPower_kW: out.wheelPower_kW,
        drivetrainLoss_kW: out.drivetrainLoss_kW,
        retarderPower_kW: out.retarderPower_kW,
        retarderActive: out.retarderActive,
        engineLoadPct: out.engineLoadPct,
        turboBoost: out.turboBoost,
        clutchSlipRatio: out.clutchSlipRatio,
        clutchTemp_C: out.clutchTemp_C,
        clutchOverheatWarn: out.clutchOverheatWarn,
        coolantTemp_C: out.coolantTemp_C,
        fanActive: out.fanActive,
        oilTemp_C: out.oilTemp_C,
        oilPressure_bar: out.oilPressure_bar,
        egt_C: out.egt_C,
        fuelKind: out.fuelKind,
        fuelCutOff: out.fuelCutOff,
        fuelRate_lph: out.fuelRate_lph,
        lngRate_kgph: out.lngRate_kgph,
        adBlueRate_lph: out.adBlueRate_lph,
        fuelPer100km: out.fuelPer100km,
        bsfc_gPerKwh: out.bsfc_gPerKwh,
        instantThermalEff: out.instantThermalEff,
        fuelUsed_l: out.fuelUsed_l,
        lngUsed_kg: out.lngUsed_kg,
        adBlueUsed_l: out.adBlueUsed_l,
        distance_m: out.distance_m,
        iRollActive: out.iRollActive,
      };
      const activeTest = dTests.active
        ? (() => {
            const a = dTests.active;
            const title = TRACK_PRESETS.find((p) => p.id === a.kind)?.label ?? a.kind;
            const frontHudX = st.x + refOffset() * fx;
            const progress =
              a.kind === 'moose'
                ? a.mooseSwitched
                  ? 'Undanmanöver klar – styr tillbaka i filen!'
                  : 'Sväng ut åt vänster i undanmanöverfilen!'
                : a.kind === 'brake'
                  ? a.brakeStartX !== null
                    ? 'Bromsar – håll kvar till stillastående!'
                    : 'Passerade 0 m – bromsa fullt nu!'
                  : a.kind === 'circle'
                    ? `${Math.min(100, Math.round((a.circleArc / (Math.PI * 1.5)) * 100))} % av varvet (${Math.round((a.circleArc * 180) / Math.PI)}°/270°)`
                    : a.kind === 'swept_turn'
                      ? `${Math.min(100, Math.round((a.circleArc / (Math.PI * 1.5)) * 100))} % av 24 m-rondellen (${Math.round((a.circleArc * 180) / Math.PI)}°/270°) · ${conesKnocked} koner`
                      : a.kind === 'reverse_dock'
                        ? `Backa rakt in i ficka B2 (${a.t.toLocaleString('sv-SE', { maximumFractionDigits: 0 })} s) och stanna före stoppbalken!`
                        : a.kind === 'split_mu'
                          ? a.brakeStartX !== null
                            ? 'Split-μ bromsning pågår – parera girningen och håll filen till stopp!'
                            : 'Höger hjul på blankis (μ 0,1) – bromsa fullt nu och håll kursen!'
                          : a.kind === 'hydroplane'
                            ? a.didHydroplane
                              ? 'VATTENPLANING i 6 mm bassängen – lätta gasen och håll ratten rak!'
                              : 'I 6 mm vattenbassängen – håll spåret rakt till utgången!'
                            : a.kind === 'hill_climb'
                              ? `${Math.max(0, Math.min(100, Math.round(((HILL_CLIMB_ZONE.startX - frontHudX) / (HILL_CLIMB_ZONE.startX - HILL_CLIMB_ZONE.finishX)) * 100)))} % av +8 %-backen · ${Math.round(Math.max(0, st.v) * 3.6)} km/h`
                              : a.kind === 'blowout_test'
                                ? `PUNKTERING HÖGER FRAM (HF)! ${Math.max(0, Math.min(100, Math.round(((BLOWOUT_ZONE.startX - frontHudX) / (BLOWOUT_ZONE.startX - BLOWOUT_ZONE.finishX)) * 100)))} % av korridoren – styr emot åt vänster (A)!`
                                : a.kind === 'downhill_fade'
                                  ? `${Math.max(0, Math.min(100, Math.round(((DOWNHILL_FADE_ZONE.startX - frontHudX) / (DOWNHILL_FADE_ZONE.startX - DOWNHILL_FADE_ZONE.finishX)) * 100)))} % av Hallandsåsen −8 % · broms ${Math.round(Math.max(out.brakeTemp_C, trailerOut?.brakeTemp_C ?? 0))} °C · luft ${out.airPressure_bar.toLocaleString('sv-SE', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} bar${frontHudX <= DOWNHILL_FADE_ZONE.finishX ? ' – STANNA NU I STOPPZONEN!' : ' – håll VEB+ (B)!'}`
                                  : a.kind === 'trailer_dock'
                                    ? `Backa in släpet rakt i Släpficka B3 (${a.t.toLocaleString('sv-SE', { maximumFractionDigits: 0 })} s) · ledvinkel ${Math.round(Math.max(Math.abs(trailerOut?.articulationDeg ?? 0), Math.abs(trailerOut?.turntableArticulationDeg ?? 0)))}°/65°!`
                                    : `${a.slalomSwitches} sidbyten – växla höger/vänster om konerna!`;
            return { title, progress };
          })()
        : null;
      setTestHud({
        v: st.v,
        ax: out.ax,
        ay: out.ay,
        rollRatio: out.rollRatio,
        rollDeg: (out.rollRad * 180) / Math.PI,
        betaDeg: (out.betaRad * 180) / Math.PI,
        gear: out.gear,
        rpm: out.rpm,
        engineTorque_Nm: out.engineTorque_Nm,
        brakeTemp_C: out.brakeTemp_C,
        brakeFade: out.brakeFade,
        skidding: out.skidding,
        skidMode: out.skidMode,
        wheelspin: out.wheelspin,
        wheelLift: out.wheelLift,
        tipped,
        reverse,
        radius: out.radius,
        cargo: out.cargoSlide,
        shiftedCount: cargoDyn.shiftedCount,
        tippedCargoCount: cargoDyn.tippedCount,
        conesKnocked,
        gripUsage: out.gripUsage,
        retarderActive: out.retarderActive,
        dynFront_kg: out.dynFront_kg,
        dynDrive_kg: out.dynDrive_kg,
        wheelLoads: out.wheelLoads,
        tagLiftedLive,
        lastStop,
        absActive: out.absActive,
        asrActive: out.asrActive,
        escActive: out.escActive,
        rspActive: out.rspActive,
        escEnabled: escEnabledRef.current,
        gradePct: gradePctRef.current,
        sloshIntensity: slosh.peakIntensity,
        sloshCount: slosh.tanks.length,
        activeTest,
        testResult: dTests.lastResult,
        lastWasRecord,
        manualGear: manualGearRef.current,
        airPressure_bar: out.airPressure_bar,
        lowAirWarn: out.lowAirWarn,
        springBrakeActive: out.springBrakeActive,
        compressorOn: out.compressorOn,
        windSpeed_ms: lastWindSpeed_ms,
        windLat_kN: lastWindLat_kN,
        mirrorVisible: wantMirror,
        diffLock: diffLockRef.current,
        diffLockActive: out.diffLockActive,
        steeringFeel_Nm: out.steeringFeel_Nm,
        muLeft: out.muLeft,
        muRight: out.muRight,
        tyreTemp_C: out.tyreTemp_C,
        hydroplaning: out.hydroplaning,
        hydroplaningSpeed_kmh: out.hydroplaningSpeed_kmh,
        isoRoadClass: isoRoadClassRef.current,
        dlc: suspOut.dynamicLoadCoeff,
        treadDepth_mm: treadDepthRef.current,
        blowout: out.blowout,
        blowoutYawTorque_Nm: out.blowoutYawTorque_Nm,
        stretchBrakeActive,
        turboBoost: out.turboBoost,
        vebStage: vebStageRef.current,
        retarderLevel: out.retarderLevel,
        cruiseEnabled: cruiseEnabledRef.current,
        cruiseTarget_kmh: cruiseTargetRef.current,
        downhillCruiseBraking: ctrlOut.downhillCruiseBraking,
        hillHoldActive: ctrlOut.hillHoldActive,
        dollyLocked: dollyLockRef.current,
        dollyLockedActive: Boolean(trailerOut?.dollyLockedActive),
        mirrorRightVisible: wantMirrorRight,
        mirrorWideAngle,
        mouseSteerActive: mouseSteerRef.current,
        mouseSteerNorm: mouseSteerValRef.current,
        steerDeg: (st.steer * 180) / Math.PI,
        reverseHoldSteer: reverseHoldSteerRef.current,
        trajectoryVisible: showTrajectory,
        activeInputSource: ctrlOut.activeSource,
        gamepadLabel: gp ? gp.label : null,
        driveMode: out.driveMode,
        iRollActive: out.iRollActive,
        crawlerActive: out.crawlerActive,
        tractionAssist: tractionAssistRef.current,
        tractionAssistActive: out.tractionAssistActive,
        tractionTransfer_kg: out.tractionTransfer_kg,
        trailerAxleLiftMode: trailerAxleLiftRef.current,
        trailerAxleLifted: lastTrailerAxleLifted,
        tagReverseLock: tagReverseLockRef.current,
        blinkerMode: blinkerModeRef.current,
        blinkOn,
        highBeam: highBeamRef.current,
        workLights: workLightsRef.current,
        backupCamVisible: wantBackupCam,
        parkedTrailerLabel: parkedTrailer ? TRAILER_PRESETS[parkedTrailer.id].label : null,
        couplingAlign: lastCouplingAlign,
        onboardScale,
        liveMu: curParams.mu,
        liveRolloverAy: curParams.rolloverAy,
        powertrain: powertrainHudData,
        trailer:
          activeTrailerId !== 'none'
            ? {
                id: activeTrailerId,
                isFullTrailer: trailerModel?.isFullTrailer ?? false,
                rearAxles: trailerModel?.rearAxles ?? 2,
                loadPreset: trailerLoadRef.current,
                axleLoads:
                  td.loadedTrailerSpec && td.loadedTrailerSpec.id === activeTrailerId
                    ? computeTrailerAxleLoads(td.loadedTrailerSpec, 'balanced')
                    : computeTrailerAxleLoads(
                        applyTrailerSpecOverride(TRAILER_PRESETS[activeTrailerId], propsRef.current.chassisLab?.trailer?.[activeTrailerId]),
                        trailerLoadRef.current,
                      ),
                combinationMass_kg:
                  curParams.mass_kg +
                  resolveTrailerSpec(activeTrailerId).mass_kg -
                  (td.couplingIncludedInTruckMass_kg ?? 0),
                articulationDeg: trailerOut?.articulationDeg ?? 0,
                turntableArticulationDeg: trailerOut?.turntableArticulationDeg ?? 0,
                rollDeg: trailerOut?.rollDeg ?? 0,
                rwaRatio: trailerOut?.rwaRatio ?? null,
                skidding: trailerOut?.skidding ?? false,
                wheelLift: trailerOut?.wheelLift ?? false,
                jackknifeWarn: trailerOut?.jackknifeWarn ?? false,
                jackknife: trailerOut?.jackknife ?? false,
                tipped: trailerOut?.tipped ?? false,
                brakeTemp_C: trailerOut?.brakeTemp_C ?? 40,
                brakeFade: trailerOut?.brakeFade ?? 1,
                airPressure_bar: trailerOut?.airPressure_bar ?? 9.8,
                emergencyBrakeActive: trailerOut?.emergencyBrakeActive ?? false,
                hydroplaning: trailerOut?.hydroplaning ?? false,
                couplingCompressive_kN: trailerOut?.couplingCompressive_kN ?? 0,
              }
            : null,
      });
      if (isRouteMode) {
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
        setRouteHudSnap({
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
          stop1Diff: stop1DiffSlip && now < stop1DiffSlip.until ? { before: stop1DiffSlip.before, after: stop1DiffSlip.after, unloadedKg: stop1DiffSlip.unloadedKg } : null,
          policeSlipVisible: Boolean(routeRun.inspectionResult && now < policeSlipUntil),
          report: routeReport,
          economics: lastRouteEconomics,
          contractEval: lastContractEval,
          ecoCoach: lastEcoCoach,
          wearSummary: lastWearSummary,
          careerBalance_kr: lastRouteBalance_kr,
          isNewBest: lastRouteNewBest,
          newlyUnlockedBadges: lastRouteBadges,
        });
      }
    }
    raf = requestAnimationFrame(step);
  };
  last = performance.now();
  raf = requestAnimationFrame(step);
  return () => {
    cancelAnimationFrame(raf);
    treadDepthRef.current = prevTreadBeforeRoute;
    driveAudio.dispose();
    disposeTrailer();
    disposeParkedTrailer();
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
    if (hctModel) {
      t.scene.remove(hctModel.group);
      hctModel.dispose();
      hctModel = null;
    }
    if (isRouteMode) {
      t.yard.group.visible = true;
      t.dock.group.visible = true;
      if (t.reflector) {
        const rdNowEnd = propsRef.current.road ?? 'dry';
        t.reflector.visible = rdNowEnd === 'wet' || rdNowEnd === 'ice';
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
    setRouteHudSnap(null);
    resetPalletsAndCones();
    // Återställ samtliga axlars visuella höjd till scenariot
    for (const ax of t.truck.axles) {
      ax.group.position.y = ax.R + (propsRef.current.lifted.includes(ax.id) ? 0.22 : 0);
    }
    touchCtrlRef.current = { left: false, right: false, throttle: false, brake: false, panicBrake: false, retarder: false, stretchBrake: false, toggleReverse: false, toggleTagLift: false, steerAnalog: null };
    setTouchPressed({ left: false, right: false, throttle: false, brake: false, panicBrake: false, retarder: false, stretchBrake: false });
    setAnalogSteer(0);
    xrayBoxRef.current = false;
    applyPanelMat(false);
    setXrayBox(false);
    escEnabledRef.current = true;
    setEscEnabled(true);
    diffLockRef.current = false;
    setDiffLock(false);
    gradePctRef.current = 0;
    setGradePct(0);
    isoRoadClassRef.current = 'A';
    setIsoRoadClass('A');
    treadDepthRef.current = 10;
    setTreadDepthMm(10);
    blowoutRef.current = 'none';
    setBlowoutWheel('none');
    trailerBrakeModeRef.current = 'ebs';
    setTrailerBrakeMode('ebs');
    trailerLoadRef.current = 'balanced';
    setTrailerLoadPreset('balanced');
    manualGearRef.current = null;
    setManualGear(null);
    reverseGearRef.current = 1;
    isReverseRef.current = false;
    vebStageRef.current = 0;
    setVebStage(0);
    cruiseEnabledRef.current = false;
    setCruiseEnabled(false);
    dollyLockRef.current = false;
    setDollyLock(false);
    mirrorModeRef.current = 'auto';
    setMirrorMode('auto');
    trajModeRef.current = 'auto';
    setTrajMode('auto');
    mouseSteerRef.current = false;
    mouseSteerValRef.current = 0;
    mouseCenterClientXRef.current = null;
    setMouseSteer(false);
    trailerIdRef.current = 'none';
    setTrailerId('none');
    pendingTrailerRef.current = null;
    windIdRef.current = 'calm';
    setWindId('calm');
    setActiveTrack('dock');
    pendingTrackRef.current = null;
    window.removeEventListener('keydown', onKey, true);
    window.removeEventListener('keyup', onKey, true);
    window.removeEventListener('pointermove', onMouseMoveDrive);
    window.removeEventListener('mousedown', onMouseDownDrive);
    window.removeEventListener('contextmenu', onContextMenuDrive);
    canvasEl.removeEventListener('pointerdown', onDriveCamDown);
    canvasEl.removeEventListener('pointermove', onDriveCamMove);
    canvasEl.removeEventListener('pointerup', onDriveCamUp);
    canvasEl.removeEventListener('pointercancel', onDriveCamUp);
    canvasEl.removeEventListener('wheel', onDriveCamWheel);
    canvasEl.removeEventListener('dblclick', onDriveCamDblClick);
    window.removeEventListener('blur', clearKeys);
    document.removeEventListener('visibilitychange', onVisChange);
    driveRecenterRef.current = null;
    ptHistFlushRef.current = null;
    setTestHud(null);
    setEngineHudOpen(false);
    setPtHistory([]);
    t.driving = false;
    t.mirrorActive = false;
    t.mirrorRightActive = false;
    t.backupCamActive = false;
    t.workPointLight.intensity = 0;
    t.truck.workLamp.emissiveIntensity = 0;
    t.truck.workBeam.visible = false;
    t.truck.workBeam.opacity = 0;
    for (const bm of t.truck.headBeamMeshes) bm.scale.set(1, 1, 1);
    t.headLights.forEach((hl, idx) => {
      const sd = idx === 0 ? -1 : 1;
      hl.distance = 70;
      hl.angle = 0.44;
      hl.penumbra = 0.5;
      hl.decay = 1.2;
      hl.target.position.set(-30, -0.5, sd * 1.5);
    });
    t.mirrorCam.fov = 38;
    t.mirrorCam.updateProjectionMatrix();
    t.mirrorRightCam.fov = 38;
    t.mirrorRightCam.updateProjectionMatrix();
    t.truck.cabInterior.visible = false;
    t.truck.cabInterior.rotation.set(0, 0, 0);
    t.truck.cabMount?.rotation.set(0, 0, 0);
    t.truck.steeringWheel.rotation.set(0, 0, 0);
    for (const wp of t.truck.wipers) wp.rotation.x = -1.18;
    t.truck.rig.position.set(0, 0, 0);
    t.truck.rig.rotation.y = 0;
    t.follow(rearEnd - 2, 0);
    for (const ax of t.truck.axles) {
      for (const w of ax.wheels) {
        w.pivot.rotation.set(0, 0, 0);
        w.pivot.position.y = 0;
        w.squish.scale.set(1, 1, 1);
        w.spinner.rotation.set(0, 0, 0);
      }
    }
    t.truck.propShaft.rotation.set(0, 0, 0);
    t.anim.tRoll = base.tRoll;
    t.anim.tSagF = base.tSagF;
    t.anim.tSagR = base.tSagR;
    t.matLib.setLightSignals({ brakeLights: 0.11, reverseLights: false, turnLeft: false, turnRight: false });
    t.setTimeOfDay(propsRef.current.timeOfDay ?? 'day');
    t.matLib.setBrakeDiscTemperature(20);
    t.matLib.setTrailerBrakeDiscTemperature(20);
    t.controls.enabled = true;
    t.labels.visible = true;
    t.marker.visible = true;
    setDoors(t.truck, 1);
    t.dock.lip.rotation.z = 0;
    fx.dispose();
    snapCamera(viewRef.current);
    t.kick();
  };
}
