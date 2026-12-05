/**
 * Realtids-provkörnings- och ruttlägeskoordinator för 3D-scenen:
 * - 4-DOF fordonsfysik, däck/broms/växellåda, ECAS, vind, lutning, lastfysik & släp/HCT-koppling
 * - Delegerar DOM-input (`driveSessionInput`), 5 körkameror + PIP (`driveSessionCamera`),
 *   3D-visuell synk & partiklar (`driveSessionSync`) samt ruttläge & AI-trafik (`driveSessionRoute`).
 */
import type { Dispatch, MutableRefObject, SetStateAction } from 'react';
import * as THREE from 'three';
import { cargoSpaceOf } from '../../cargo/scenario';
import type { CargoItem } from '../../cargo/types';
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
  computeSurfaceAudioLevels,
  detectRouteSurfaceHits,
  projectOntoRoute,
  routeGravelAt,
  routeIsoClassAt,
  routeRoadSurfaceImpulse_m,
  type RouteAxlePositions,
} from '../../game/route';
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
import { evaluateTrailerAxleLift } from '../../physics/tractionAssist';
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
import { G } from '../../physics/units';
import { computeWindForces, gustAtTime, WIND_PRESETS, type WindPresetId } from '../../physics/wind';
import { KEYS, writeJson } from '../../state/store';
import { applyTrailerSpecOverride } from '../../vehicles/chassisLab';
import type { PowertrainHudSample, PowertrainLiveTelemetry } from '../components/PowertrainHud';
import { createDriveAudio, sfx } from '../sound';
import type { CameraSettings } from './cameraConfig';
import { createDriveCameraRig } from './driveSessionCamera';
import {
  attachDriveSessionInput,
  createDriveFreeCamState,
  resetDriveFreeCamState,
  type DriveInputState,
} from './driveSessionInput';
import { createDriveRouteManager } from './driveSessionRoute';
import { createDriveSyncState, syncDriveVisualFrame } from './driveSessionSync';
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
import type { Quality, Scene3DProps, TestDriveSpec, Three, View } from './sceneTypes';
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
  let last = performance.now();
  let hudAt = 0;
  let lastImpactAudio = 0;
  let lastBumpAudio = 0;
  let conesKnocked = 0;
  let prevFrontBump = -1;
  let prevRearBump = -1;
  let prevRouteAxles: RouteAxlePositions | null = null;
  const lastJointAudioByAxle: Record<'front' | 'drive' | 'tag', number> = { front: -1, drive: -1, tag: -1 };
  let lastFrostAudioAt = -1;
  const lastEvent: Record<string, number> = {};
  const inputState: DriveInputState = {
    keys: new Set<string>(),
    bKeyDownAt: 0,
    centerSteerFlag: false,
    freeCam: createDriveFreeCamState(),
  };
  const { keys } = inputState;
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
    `${sp.id}|${sp.hitchToAxle_m.toFixed(3)}|${(sp.dollyHitchToAxle_m ?? 0).toFixed(3)}|${(sp.turntableToRearAxle_m ?? 0).toFixed(3)}|${sp.bogieSpread_m.toFixed(3)}|${sp.boxLength_m.toFixed(2)}|${sp.boxWidth_m.toFixed(2)}|${sp.boxHeight_m.toFixed(2)}|${sp.drawbarLength_m.toFixed(2)}`;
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
      c.reset();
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
  let lastEcasPushAt = 0;
  let liveEcasMm = propsRef.current.ecasOffset_mm ?? 0;
  let ctrlState = initDriverControlState();
  const gpTracker = initGamepadEdgeTracker();
  let lastClunkAudio = 0;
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
  const fxRig = createDriveEffects(t.scene, quality, onSnow);
  const { skidGroup, skidGeo, skidMat, skidMarks } = fxRig;
  let sinceMark = 0;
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
        mark.position.set(mx, isRouteMode ? routeMgr.routeElevAt(mx, mz) + 0.048 : 0.005, mz);
        mark.rotation.order = 'YXZ';
        mark.rotation.set(0, s.heading, isRouteMode ? -Math.atan(routeMgr.routeSlopePct / 100) : 0);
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
  // --- Ruttläge (3 svenska rutter + väghändelser), IDM AI-trafik & 1–3-leds HCT-ekipage ---
  const activeHctPresetId: HctPresetId | null = td.hctPresetId ?? null;
  const routeMgr = createDriveRouteManager({
    t,
    td,
    g,
    propsRef,
    treadDepthRef,
    activeHctPresetId,
    getFuelKind: () => curParams.powertrain?.fuelKind ?? 'diesel',
  });
  const { isRouteMode, activeRoute } = routeMgr;
  let hctModel: HctUnitsModel | null = null;
  let hctState: MultiArticulationState | null = null;
  let hctOut: MultiArticulationStepOutput | null = null;
  const activeHctUnitSpecs =
    activeHctPresetId
      ? td.hctUnitSpecs && td.hctUnitSpecs.length > 0
        ? td.hctUnitSpecs
        : HCT_PRESETS[activeHctPresetId].units
      : undefined;
  const hctUnitMasses: number[] =
    activeHctPresetId
      ? td.hctUnitMasses_kg ?? (activeHctUnitSpecs ?? HCT_PRESETS[activeHctPresetId].units).map((u) => u.tare_kg)
      : [];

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

  if (activeHctPresetId) {
    hctModel = buildHctUnits(t.cache, activeHctPresetId, t.matLib, activeHctUnitSpecs);
    t.scene.add(hctModel.group);
  }

  const hits = (s: DriveState, trSt: TrailerState | null = null) => {
    if (isRouteMode) {
      return routeMgr.isOutOfBounds(s, refOffset());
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
        cone.knock(s.heading);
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
          cone.knock(trailerState.heading);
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
  const camRig = createDriveCameraRig(t.camera.position, t.controls.target, driveCamRef.current);
  const syncState = createDriveSyncState();
  let hctRolloverLogged = false;
  const recenterDriveCam = () => {
    resetDriveFreeCamState(inputState.freeCam);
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
    prevRouteAxles = null;
    lastJointAudioByAxle.front = lastJointAudioByAxle.drive = lastJointAudioByAxle.tag = -1;
    lastFrostAudioAt = -1;
    suspState = initSuspensionState();
    camRig.resetCabSuspension();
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
    camRig.snapPose(rx - fx0 * behind, isFull ? 7.4 : activeTrailerId !== 'none' ? 6.4 : 5.2, rz - fz0 * behind, rx + fx0 * 4, 1.6, rz + fz0 * 4);
    sfx.air();
  };
  const spawnAtRouteStart = () => {
    hctRolloverLogged = false;
    prevRouteAxles = null;
    lastJointAudioByAxle.front = lastJointAudioByAxle.drive = lastJointAudioByAxle.tag = -1;
    lastFrostAudioAt = -1;
    const { startPreset, sp } = routeMgr.resetForSpawn(activeTrailerId);
    st = makeStart(startPreset);
    camRig.resetCabSuspension();
    if (activeHctPresetId) {
      const [hx, hz] = hctHitchWorldNow(st);
      hctState = initMultiArticulationState(activeHctPresetId, hx, hz, st.heading, activeHctUnitSpecs);
      hctOut = null;
      hctModel?.sync(hctState, routeMgr.routeElevAt, 0, false);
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
    camRig.snapPose(sp.x - fx0 * behind, sp.y + 6.2 + (hctExtra > 0 ? 2.4 : 0), sp.z - fz0 * behind, sp.x + fx0 * 4, sp.y + 1.6, sp.z + fz0 * 4);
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
    hctState = initMultiArticulationState(activeHctPresetId, hx, hz, st.heading, activeHctUnitSpecs);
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
  const detachInput = attachDriveSessionInput(inputState, {
    canvasEl: t.renderer.domElement,
    isRouteMode,
    mouseSteerRef,
    mouseSteerValRef,
    mouseCenterClientXRef,
    camSettingsRef,
    driveCamRef,
    onDriveEnd: () => propsRef.current.onDriveEnd?.(),
    recenterDriveCam,
    onRouteUnload: () => {
      routeUnloadPendingRef.current = true;
    },
    onRKey: () => {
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
    },
    onCycleVebStage: cycleVebStage,
    cycleDriveCam,
    toggleXrayBox,
    doToggleTagLift,
    toggleEsc,
    toggleDiffLock,
    toggleManualMode,
    onQKey: () => {
      if (reverse) reverseGearRef.current = 2;
      else shiftManualGear(1);
    },
    onZKey: () => {
      if (reverse) reverseGearRef.current = 1;
      else shiftManualGear(-1);
    },
    onToggleCruise: () => toggleCruise(Math.abs(st.v) * 3.6),
    adjustCruiseKmh,
    toggleDollyLock,
    cycleTrajMode,
    cycleMirrorMode,
    toggleMouseSteer,
    toggleReverseHoldSteer,
    doPhysicalToggleCouple,
    toggleTractionAssist,
    toggleCrawlerGear,
    cycleDriveMode,
    cycleTrailerAxleLift,
    toggleTagReverseLock,
    toggleBlinker,
    toggleHighBeam,
    toggleWorkLights,
    onHorn: () => sfx.horn(),
    toggleEngineHud: () => setEngineHudOpen((o) => !o),
  });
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
    const bMomentary = has('b') && now - inputState.bKeyDownAt >= 90;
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
        centerSteerNow: inputState.centerSteerFlag,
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
    inputState.centerSteerFlag = false;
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
    let maxWaterDepthFrame_mm = 0;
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
      const evtNow = routeMgr.lastRouteEvt;
      const routeZoneWind_ms =
        isRouteMode && (evtNow?.extraWindSpeed_ms ?? 0) > 0.2
          ? gustAtTime(evtNow!.extraWindSpeed_ms, evtNow!.extraWindSpeed_ms * 0.22, driveElapsed_s)
          : 0;
      const windNow_ms = Math.max(presetWind_ms, routeZoneWind_ms);
      const windDirNow_rad = routeZoneWind_ms > presetWind_ms ? (evtNow?.extraWindDir_rad ?? Math.PI / 2) : wPreset.worldDir_rad;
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
      const routeSNow = routeMgr.routeRun.s;
      const isoCls = isRouteMode ? routeIsoClassAt(routeSNow, activeRoute) : isoRoadClassRef.current;
      const microScale = Math.min(1, Math.max(0, (spdAbs - 0.3) / 3.0));
      const impFront = isRouteMode ? routeRoadSurfaceImpulse_m(routeSNow, activeRoute) : 0;
      const impDrive = isRouteMode ? routeRoadSurfaceImpulse_m(routeSNow - curParams.wheelbase, activeRoute) : 0;
      const impTag = isRouteMode ? routeRoadSurfaceImpulse_m(routeSNow - curParams.wheelbase - 1.35, activeRoute) : 0;
      if (isRouteMode) {
        const hasTagDown = (curParams.rearNonDrivenLoad_kg ?? 0) > 100;
        const currAxles: RouteAxlePositions = {
          front_s: routeSNow,
          drive_s: routeSNow - curParams.wheelbase,
          tag_s: hasTagDown ? routeSNow - curParams.wheelbase - 1.35 : null,
        };
        if (prevRouteAxles) {
          const surfaceHits = detectRouteSurfaceHits(prevRouteAxles, currAxles, st.v, activeRoute);
          for (const hit of surfaceHits) {
            if (hit.kind === 'bridge_joint') {
              if (driveElapsed_s - lastJointAudioByAxle[hit.axle] >= 0.055) {
                lastJointAudioByAxle[hit.axle] = driveElapsed_s;
                sfx.bridgeJoint(hit.intensity, hit.axle === 'front');
              }
            } else if (driveElapsed_s - lastFrostAudioAt >= 0.16) {
              lastFrostAudioAt = driveElapsed_s;
              sfx.frostHeave(hit.intensity);
            }
          }
        }
        prevRouteAxles = currAxles;
      }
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

      const routeMuCap = isRouteMode ? (evtNow?.effectiveMu ?? curParams.mu) : curParams.mu;
      const muLeftStep = Math.min(sampleSurfaceMu(flX, flZ), sampleSurfaceMu(rlX, rlZ), routeMuCap);
      const muRightStep = Math.min(sampleSurfaceMu(frX, frZ), sampleSurfaceMu(rrX, rrZ), routeMuCap);
      const weatherWater = isRouteMode ? (evtNow?.weatherWaterDepth_mm ?? 0) : 0;
      const frontWaterStep = Math.max(sampleWaterDepth(flX, flZ), sampleWaterDepth(frX, frZ), weatherWater);
      const rearWaterStep = Math.max(sampleWaterDepth(rlX, rlZ), sampleWaterDepth(rrX, rrZ), weatherWater);
      if (frontWaterStep > maxWaterDepthFrame_mm) maxWaterDepthFrame_mm = frontWaterStep;
      if (rearWaterStep > maxWaterDepthFrame_mm) maxWaterDepthFrame_mm = rearWaterStep;
      if (frontWaterStep >= 4 || rearWaterStep >= 4) inWaterPoolNow = true;

      // I ruttläget: mata vägbanans exakta lutning in i drivlinan & färdbromsarna!
      if (isRouteMode) {
        const [rfx, rfz] = forwardVector(st.heading);
        const rpStep = projectOntoRoute(activeRoute, st.x + off * rfx, st.z + off * rfz, routeSNow);
        routeMgr.routeElevY = rpStep.sample.y;
        routeMgr.routeSlopePct = rpStep.sample.gradePct;
        gradePctRef.current = routeMgr.routeSlopePct;
      }

      const r = stepDrive(
        st,
        {
          ...baseInp,
          gradePct: isRouteMode ? routeMgr.routeSlopePct : baseInp.gradePct,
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
        const hctSpecs = activeHctUnitSpecs ?? HCT_PRESETS[activeHctPresetId].units;
        const unitGradesPct = hctState.units.map((up, ui) => {
          if (!isRouteMode) return gradePctRef.current;
          const us = hctSpecs[ui]!;
          const [ufx, ufz] = forwardVector(up.heading);
          const midDist = us.hitchToAxle_m * 0.65;
          const ux = up.hitchX - ufx * midDist;
          const uz = up.hitchZ - ufz * midDist;
          return projectOntoRoute(activeRoute, ux, uz, routeMgr.routeRun.s).sample.gradePct;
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
          activeHctUnitSpecs,
        );
        hctState = hStep.state;
        hctOut = hStep;
        // Vältande HCT-släp får verklig konsekvens i spelet (varning, nödbroms och underkänd rutt)
        if (hctState.tipped) {
          fire('tipped');
          st = { ...st, v: st.v * Math.exp(-subDt * 2.2) };
          if (!hctRolloverLogged) {
            hctRolloverLogged = true;
            sfx.fail();
            routeMgr.logHctRollover();
          }
        }
      }

      // Stega ruttläge (3 svenska rutter + dynamiska väghändelser) & IDM AI-trafik
      if (isRouteMode) {
        const unloadNow = routeUnloadPendingRef.current;
        if (unloadNow) routeUnloadPendingRef.current = false;
        const routeRes = routeMgr.stepSubstep({
          now,
          subDt,
          stepDs,
          hasPtFuel,
          stepFuelL,
          stepLngKg,
          st,
          out,
          curParams,
          off,
          throttle: baseInp.throttle,
          activeTrailerId,
          hctState,
          unloadRequested: unloadNow,
        });
        if (routeRes.speedScale !== 1) st = { ...st, v: st.v * routeRes.speedScale };
        if (routeRes.newMass_kg !== null) curParams = { ...curParams, mass_kg: routeRes.newMass_kg };
      }
      if (isRouteMode && routeTrafficCycleRef.current) {
        routeTrafficCycleRef.current = false;
        routeMgr.cycleTrafficDensity();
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

    // 3D-visuell synk: pallar, lastbil, axlar, släp/DUOMATIC, HCT, rutt-objekt, belysning, spray & rökpartiklar
    const offNow = refOffset();
    const rdNow = propsRef.current.road ?? 'dry';
    const todCur = propsRef.current.timeOfDay ?? 'day';
    const camMode = driveCamRef.current;
    const hb = highBeamRef.current;
    const wlOn = workLightsRef.current;
    const { fx, fz, blinkOn, wantLeftBlink, wantRightBlink } = syncDriveVisualFrame(syncState, {
      t,
      td,
      effects: fxRig,
      front,
      floorY,
      W,
      dt,
      driveElapsed_s,
      travelled,
      st,
      out,
      suspOut,
      curParams,
      baseAnim: base,
      cargoDyn,
      slosh,
      itemRotatedById,
      axleById,
      a1,
      a1Off: a1X(),
      offNow,
      isAxleLiftedNow,
      wheelLoadForAxle,
      reverse,
      tipped,
      throttle: baseInp.throttle,
      brake: baseInp.brake,
      rdNow,
      todCur,
      onSnow,
      inWaterPoolNow,
      blowout: blowoutRef.current,
      tagReverseLock: tagReverseLockRef.current,
      highBeam: highBeamRef.current,
      workLights: workLightsRef.current,
      blinkerModeRef,
      blinkerArmedSteerRef,
      setBlinkerMode,
      isRouteMode,
      routeElevY: routeMgr.routeElevY,
      routeSlopePct: routeMgr.routeSlopePct,
      routeElevAt: routeMgr.routeElevAt,
      routeWorld: routeMgr.routeWorld,
      routeEvents: routeMgr.routeEvents,
      lastRouteEvt: routeMgr.lastRouteEvt,
      trafficRig: routeMgr.trafficRig,
      trafficState: routeMgr.trafficState,
      activeHctPresetId,
      hctUnitSpecs: activeHctUnitSpecs,
      hctModel,
      hctState,
      activeTrailerId,
      trailerModel,
      trailerState,
      trailerOut,
      lastTrailerAxleLifted,
      resolveTrailerSpec,
    });

    lastSteeringFeel_Nm = out.steeringFeel_Nm;
    const onGravelNow = isRouteMode && routeGravelAt(routeMgr.routeRun.s, activeRoute).isGravel;
    const weatherWetnessNow = isRouteMode ? (routeMgr.lastRouteEvt?.weatherWetness ?? 0) : 0;
    const surfaceAudio = computeSurfaceAudioLevels({
      speed_ms: st.v,
      onGravel: onGravelNow,
      road: rdNow,
      weatherWetness: weatherWetnessNow,
      waterDepth_mm: maxWaterDepthFrame_mm,
    });
    // Kontinuerligt Web Audio-körljud med faktiskt motorvarvtal, I-Shift-klonk, turboladdtryck, 3-stegs VEB+, grusknaster & vattenstänk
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
      gravelLevel: surfaceAudio.gravelLevel,
      wetSprayLevel: surfaceAudio.wetSprayLevel,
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

    // Körkamera, 4-punkts hyttfjädring, dubbla PIP-speglar, 3D-back-/VBG-kamera och prediktiva spårband
    const { showTrajectory, wantMirror, wantMirrorRight, mirrorWideAngle, wantBackupCam } = camRig.updateFrame({
      t,
      g,
      effects: fxRig,
      freeCam: inputState.freeCam,
      dt,
      st,
      out,
      suspOut,
      curParams,
      fx,
      fz,
      a1Off: a1X(),
      reverse,
      camMode: driveCamRef.current,
      csNow: camSettingsRef.current,
      trajMode: trajModeRef.current,
      mirrorMode: mirrorModeRef.current,
      currentTrackId,
      activeTrailerId,
      activeHctPresetId,
      trailerModel,
      trailerState,
      trailerOut,
      dollyLockRequested: dollyLockRef.current,
      parkedTrailer,
      lastCouplingAlign,
      resolveTrailerSpec,
      pointHitsObstacle,
    });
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
        setRouteHudSnap(routeMgr.buildHudSnapshot(now, st, offNow));
      }
    }
    raf = requestAnimationFrame(step);
  };
  last = performance.now();
  raf = requestAnimationFrame(step);
  return () => {
    cancelAnimationFrame(raf);
    driveAudio.dispose();
    disposeTrailer();
    disposeParkedTrailer();
    routeMgr.dispose();
    if (hctModel) {
      t.scene.remove(hctModel.group);
      hctModel.dispose();
      hctModel = null;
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
    detachInput();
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
    fxRig.dispose();
    snapCamera(viewRef.current);
    t.kick();
  };
}
