/**
 * React-hook som samlar alla körläges-, provbane- och rutt-tillstånd (state, refs och
 * knapptoggles) för 3D-provkörningen så att Scene3D förblir fokuserad på WebGL-motorn
 * och kajscenen.
 */
import { useEffect, useRef, useState } from 'react';
import type { TrackId, TrackRecords } from '../../game/drivingTests';
import type { DriveMode } from '../../physics/drive';
import type { VebStage } from '../../physics/driverControls';
import type { TrailerBrakeMode } from '../../physics/pneumatics';
import type { IsoRoadClass } from '../../physics/suspension';
import type { TrailerAxleLiftMode } from '../../physics/tractionAssist';
import type { TrailerLoadPreset, TrailerPresetId } from '../../physics/trailer';
import type { BlowoutWheel } from '../../physics/tyres';
import type { WindPresetId } from '../../physics/wind';
import { KEYS, readJson } from '../../state/store';
import type { PowertrainHudSample } from '../components/PowertrainHud';
import type { RouteHudSnapshot } from '../components/RouteHud';
import { sfx } from '../sound';
import {
  DRIVE_CAMS,
  type DriveCam,
  type MirrorMode,
  type TestHudState,
  type TouchDriveState,
  type TouchPressedState,
  type TrajectoryMode,
} from './sceneTypes';

export function useDriveControlsState() {
  const [driveLabOpen, setDriveLabOpen] = useState(false);
  const [engineHudOpen, setEngineHudOpen] = useState(false);
  const engineHudOpenRef = useRef(engineHudOpen);
  engineHudOpenRef.current = engineHudOpen;
  const ptHistFlushRef = useRef<(() => void) | null>(null);
  const driveRecenterRef = useRef<(() => void) | null>(null);
  const [ptHistory, setPtHistory] = useState<PowertrainHudSample[]>([]);

  const [routeHudSnap, setRouteHudSnap] = useState<RouteHudSnapshot | null>(null);
  const routeUnloadPendingRef = useRef(false);
  const routeRestartPendingRef = useRef(false);
  const routeTrafficCycleRef = useRef(false);
  const [testHud, setTestHud] = useState<TestHudState | null>(null);

  const [driveCam, setDriveCam] = useState<DriveCam>('chase');
  const driveCamRef = useRef<DriveCam>('chase');
  const [xrayBox, setXrayBox] = useState(false);
  const xrayBoxRef = useRef(false);
  const [escEnabled, setEscEnabled] = useState(true);
  const escEnabledRef = useRef(true);
  const [diffLock, setDiffLock] = useState(false);
  const diffLockRef = useRef(false);
  const [gradePct, setGradePct] = useState(0);
  const gradePctRef = useRef(0);
  const [isoRoadClass, setIsoRoadClass] = useState<IsoRoadClass>('A');
  const isoRoadClassRef = useRef<IsoRoadClass>('A');
  const [treadDepthMm, setTreadDepthMm] = useState<number>(10);
  const treadDepthRef = useRef<number>(10);
  const [blowoutWheel, setBlowoutWheel] = useState<BlowoutWheel>('none');
  const blowoutRef = useRef<BlowoutWheel>('none');
  const [trailerBrakeMode, setTrailerBrakeMode] = useState<TrailerBrakeMode>('ebs');
  const trailerBrakeModeRef = useRef<TrailerBrakeMode>('ebs');
  const [trailerLoadPreset, setTrailerLoadPreset] = useState<TrailerLoadPreset>('balanced');
  const trailerLoadRef = useRef<TrailerLoadPreset>('balanced');
  const [activeTrack, setActiveTrack] = useState<TrackId>('dock');
  const pendingTrackRef = useRef<TrackId | null>(null);
  const [trailerId, setTrailerId] = useState<TrailerPresetId>('none');
  const trailerIdRef = useRef<TrailerPresetId>('none');
  trailerIdRef.current = trailerId;
  const pendingTrailerRef = useRef<TrailerPresetId | null>(null);
  const [windId, setWindId] = useState<WindPresetId>('calm');
  const windIdRef = useRef<WindPresetId>('calm');
  const [manualGear, setManualGear] = useState<number | null>(null);
  const manualGearRef = useRef<number | null>(null);
  const liveGearRef = useRef<number>(1);
  const reverseGearRef = useRef<1 | 2>(1);
  const isReverseRef = useRef(false);
  const [vebStage, setVebStage] = useState<VebStage>(0);
  const vebStageRef = useRef<VebStage>(0);
  const [cruiseEnabled, setCruiseEnabled] = useState(false);
  const cruiseEnabledRef = useRef(false);
  const [cruiseTargetKmh, setCruiseTargetKmh] = useState(60);
  const cruiseTargetRef = useRef(60);
  const [dollyLock, setDollyLock] = useState(false);
  const dollyLockRef = useRef(false);
  const [mirrorMode, setMirrorMode] = useState<MirrorMode>('auto');
  const mirrorModeRef = useRef<MirrorMode>('auto');
  const [trajMode, setTrajMode] = useState<TrajectoryMode>('auto');
  const trajModeRef = useRef<TrajectoryMode>('auto');
  const [mouseSteer, setMouseSteer] = useState(false);
  const mouseSteerRef = useRef(false);
  const mouseSteerValRef = useRef(0);
  const mouseCenterClientXRef = useRef<number | null>(null);
  const [reverseHoldSteer, setReverseHoldSteer] = useState(true);
  const reverseHoldSteerRef = useRef(true);
  const [driveMode, setDriveMode] = useState<DriveMode>('standard');
  const driveModeRef = useRef<DriveMode>('standard');
  const [crawlerGear, setCrawlerGear] = useState(false);
  const crawlerGearRef = useRef(false);
  const [tractionAssist, setTractionAssist] = useState(false);
  const tractionAssistRef = useRef(false);
  const [trailerAxleLiftMode, setTrailerAxleLiftMode] = useState<TrailerAxleLiftMode>('off');
  const trailerAxleLiftRef = useRef<TrailerAxleLiftMode>('off');
  const [tagReverseLock, setTagReverseLock] = useState(false);
  const tagReverseLockRef = useRef(false);
  const [blinkerMode, setBlinkerMode] = useState<'off' | 'left' | 'right' | 'hazard'>('off');
  const blinkerModeRef = useRef<'off' | 'left' | 'right' | 'hazard'>('off');
  const blinkerArmedSteerRef = useRef(false);
  const [highBeam, setHighBeam] = useState(false);
  const highBeamRef = useRef(false);
  const [workLights, setWorkLights] = useState(false);
  const workLightsRef = useRef(false);
  const pendingCoupleToggleRef = useRef(false);
  const [trackRecords, setTrackRecords] = useState<TrackRecords>(() => readJson<TrackRecords>(KEYS.trackRecords, {}));
  const trackRecordsRef = useRef<TrackRecords>(trackRecords);
  trackRecordsRef.current = trackRecords;

  const cycleDriveMode = () => {
    const order: DriveMode[] = ['eco', 'standard', 'power'];
    const next = order[(order.indexOf(driveModeRef.current) + 1) % order.length]!;
    driveModeRef.current = next;
    setDriveMode(next);
  };
  const toggleCrawlerGear = () => {
    const next = !crawlerGearRef.current;
    crawlerGearRef.current = next;
    setCrawlerGear(next);
    if (next) {
      manualGearRef.current = null;
      setManualGear(null);
    }
    sfx.gearShift(false);
  };
  const toggleTractionAssist = () => {
    const next = !tractionAssistRef.current;
    tractionAssistRef.current = next;
    setTractionAssist(next);
    sfx.air();
  };
  const cycleTrailerAxleLift = () => {
    const order: TrailerAxleLiftMode[] = ['off', 'auto', 'up'];
    const next = order[(order.indexOf(trailerAxleLiftRef.current) + 1) % order.length]!;
    trailerAxleLiftRef.current = next;
    setTrailerAxleLiftMode(next);
    sfx.air();
  };
  const toggleTagReverseLock = () => {
    const next = !tagReverseLockRef.current;
    tagReverseLockRef.current = next;
    setTagReverseLock(next);
    sfx.dollyLock(next);
  };
  const toggleBlinker = (target: 'left' | 'right' | 'hazard') => {
    const next = blinkerModeRef.current === target ? 'off' : target;
    blinkerModeRef.current = next;
    blinkerArmedSteerRef.current = false;
    setBlinkerMode(next);
    if (next !== 'off') sfx.turnTick(true);
  };
  const toggleHighBeam = () => {
    const next = !highBeamRef.current;
    highBeamRef.current = next;
    setHighBeam(next);
  };
  const toggleWorkLights = () => {
    const next = !workLightsRef.current;
    workLightsRef.current = next;
    setWorkLights(next);
  };
  const triggerCoupleToggle = () => {
    pendingCoupleToggleRef.current = true;
  };
  const cycleVebStage = () => {
    const next = (((vebStageRef.current + 1) % 4) as VebStage);
    vebStageRef.current = next;
    setVebStage(next);
  };
  const toggleCruise = (currentSpeedKmh?: number) => {
    if (!cruiseEnabledRef.current && isReverseRef.current) return;
    const next = !cruiseEnabledRef.current;
    if (next && currentSpeedKmh !== undefined && currentSpeedKmh >= 18) {
      const snapped = Math.max(15, Math.min(90, Math.round(currentSpeedKmh / 5) * 5));
      cruiseTargetRef.current = snapped;
      setCruiseTargetKmh(snapped);
    }
    cruiseEnabledRef.current = next;
    setCruiseEnabled(next);
  };
  const adjustCruiseKmh = (delta: number) => {
    const next = Math.max(15, Math.min(90, cruiseTargetRef.current + delta));
    cruiseTargetRef.current = next;
    setCruiseTargetKmh(next);
  };
  const toggleDollyLock = () => {
    if (trailerIdRef.current !== 'full32' && trailerIdRef.current !== 'full38') return;
    const next = !dollyLockRef.current;
    dollyLockRef.current = next;
    setDollyLock(next);
    sfx.dollyLock(next);
  };
  const cycleMirrorMode = () => {
    const order: MirrorMode[] = ['auto', 'both', 'left', 'off'];
    const next = order[(order.indexOf(mirrorModeRef.current) + 1) % order.length]!;
    mirrorModeRef.current = next;
    setMirrorMode(next);
  };
  const cycleTrajMode = () => {
    const order: TrajectoryMode[] = ['auto', 'on', 'off'];
    const next = order[(order.indexOf(trajModeRef.current) + 1) % order.length]!;
    trajModeRef.current = next;
    setTrajMode(next);
  };
  const toggleMouseSteer = () => {
    const next = !mouseSteerRef.current;
    mouseSteerRef.current = next;
    mouseSteerValRef.current = 0;
    mouseCenterClientXRef.current = null;
    setMouseSteer(next);
  };
  const toggleReverseHoldSteer = () => {
    const next = !reverseHoldSteerRef.current;
    reverseHoldSteerRef.current = next;
    setReverseHoldSteer(next);
  };
  const toggleXrayBox = () => {
    xrayBoxRef.current = !xrayBoxRef.current;
    setXrayBox(xrayBoxRef.current);
  };
  const toggleEsc = () => {
    escEnabledRef.current = !escEnabledRef.current;
    setEscEnabled(escEnabledRef.current);
  };
  const toggleDiffLock = () => {
    diffLockRef.current = !diffLockRef.current;
    setDiffLock(diffLockRef.current);
    sfx.air();
  };
  const selectGrade = (pct: number) => {
    gradePctRef.current = pct;
    setGradePct(pct);
  };
  const selectIsoRoad = (cls: IsoRoadClass) => {
    isoRoadClassRef.current = cls;
    setIsoRoadClass(cls);
  };
  const selectTreadDepth = (mm: 10 | 2) => {
    treadDepthRef.current = mm;
    setTreadDepthMm(mm);
  };
  const triggerBlowoutWheel = (w: BlowoutWheel) => {
    if (w !== 'none' && w !== blowoutRef.current) sfx.blowout();
    else if (w === 'none' && blowoutRef.current !== 'none') sfx.air();
    blowoutRef.current = w;
    setBlowoutWheel(w);
  };
  const selectTrailerBrakeMode = (mode: TrailerBrakeMode) => {
    trailerBrakeModeRef.current = mode;
    setTrailerBrakeMode(mode);
    sfx.air();
  };
  const selectTrailerLoadPreset = (preset: TrailerLoadPreset) => {
    trailerLoadRef.current = preset;
    setTrailerLoadPreset(preset);
    sfx.place();
  };
  const jumpToTrack = (id: TrackId) => {
    setActiveTrack(id);
    pendingTrackRef.current = id;
  };
  const selectTrailer = (id: TrailerPresetId) => {
    trailerIdRef.current = id;
    setTrailerId(id);
    if (id !== 'full32' && id !== 'full38' && dollyLockRef.current) {
      dollyLockRef.current = false;
      setDollyLock(false);
    }
    pendingTrailerRef.current = id;
  };
  const selectWind = (id: WindPresetId) => {
    windIdRef.current = id;
    setWindId(id);
  };
  const shiftManualGear = (delta: -1 | 1) => {
    const baseG = manualGearRef.current ?? Math.max(1, liveGearRef.current);
    const next = Math.max(1, Math.min(12, baseG + delta));
    manualGearRef.current = next;
    setManualGear(next);
  };
  const toggleManualMode = () => {
    const next = manualGearRef.current === null ? Math.max(1, liveGearRef.current) : null;
    manualGearRef.current = next;
    setManualGear(next);
  };
  const cycleDriveCam = () => {
    const next = DRIVE_CAMS[(DRIVE_CAMS.indexOf(driveCamRef.current) + 1) % DRIVE_CAMS.length]!;
    driveCamRef.current = next;
    setDriveCam(next);
  };

  const [touchUi, setTouchUi] = useState(
    () => typeof window !== 'undefined' && !!window.matchMedia?.('(pointer: coarse)').matches,
  );
  const touchUiRef = useRef(touchUi);
  touchUiRef.current = touchUi;
  const [touchPressed, setTouchPressed] = useState<TouchPressedState>({
    left: false,
    right: false,
    throttle: false,
    brake: false,
    panicBrake: false,
    retarder: false,
    stretchBrake: false,
  });
  const [analogSteer, setAnalogSteer] = useState(0);
  const sliderPtrIdRef = useRef<number | null>(null);
  const touchCtrlRef = useRef<TouchDriveState>({
    left: false,
    right: false,
    throttle: false,
    brake: false,
    panicBrake: false,
    retarder: false,
    stretchBrake: false,
    toggleReverse: false,
    toggleTagLift: false,
    steerAnalog: null,
  });

  useEffect(() => {
    if (touchUi || typeof window === 'undefined') return;
    const onPtr = (e: PointerEvent) => {
      if (e.pointerType === 'touch') setTouchUi(true);
    };
    window.addEventListener('pointerdown', onPtr, { passive: true });
    return () => window.removeEventListener('pointerdown', onPtr);
  }, [touchUi]);

  return {
    driveLabOpen,
    setDriveLabOpen,
    engineHudOpen,
    setEngineHudOpen,
    engineHudOpenRef,
    ptHistFlushRef,
    driveRecenterRef,
    ptHistory,
    setPtHistory,
    routeHudSnap,
    setRouteHudSnap,
    routeUnloadPendingRef,
    routeRestartPendingRef,
    routeTrafficCycleRef,
    testHud,
    setTestHud,
    driveCam,
    setDriveCam,
    driveCamRef,
    xrayBox,
    setXrayBox,
    xrayBoxRef,
    escEnabled,
    setEscEnabled,
    escEnabledRef,
    diffLock,
    setDiffLock,
    diffLockRef,
    gradePct,
    setGradePct,
    gradePctRef,
    isoRoadClass,
    setIsoRoadClass,
    isoRoadClassRef,
    treadDepthMm,
    setTreadDepthMm,
    treadDepthRef,
    blowoutWheel,
    setBlowoutWheel,
    blowoutRef,
    trailerBrakeMode,
    setTrailerBrakeMode,
    trailerBrakeModeRef,
    trailerLoadPreset,
    setTrailerLoadPreset,
    trailerLoadRef,
    activeTrack,
    setActiveTrack,
    pendingTrackRef,
    trailerId,
    setTrailerId,
    trailerIdRef,
    pendingTrailerRef,
    windId,
    setWindId,
    windIdRef,
    manualGear,
    setManualGear,
    manualGearRef,
    liveGearRef,
    reverseGearRef,
    isReverseRef,
    vebStage,
    setVebStage,
    vebStageRef,
    cruiseEnabled,
    setCruiseEnabled,
    cruiseEnabledRef,
    cruiseTargetKmh,
    setCruiseTargetKmh,
    cruiseTargetRef,
    dollyLock,
    setDollyLock,
    dollyLockRef,
    mirrorMode,
    setMirrorMode,
    mirrorModeRef,
    trajMode,
    setTrajMode,
    trajModeRef,
    mouseSteer,
    setMouseSteer,
    mouseSteerRef,
    mouseSteerValRef,
    mouseCenterClientXRef,
    reverseHoldSteer,
    setReverseHoldSteer,
    reverseHoldSteerRef,
    driveMode,
    setDriveMode,
    driveModeRef,
    crawlerGear,
    setCrawlerGear,
    crawlerGearRef,
    tractionAssist,
    setTractionAssist,
    tractionAssistRef,
    trailerAxleLiftMode,
    setTrailerAxleLiftMode,
    trailerAxleLiftRef,
    tagReverseLock,
    setTagReverseLock,
    tagReverseLockRef,
    blinkerMode,
    setBlinkerMode,
    blinkerModeRef,
    blinkerArmedSteerRef,
    highBeam,
    setHighBeam,
    highBeamRef,
    workLights,
    setWorkLights,
    workLightsRef,
    pendingCoupleToggleRef,
    trackRecords,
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
    triggerCoupleToggle,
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
    selectGrade,
    selectIsoRoad,
    selectTreadDepth,
    triggerBlowoutWheel,
    selectTrailerBrakeMode,
    selectTrailerLoadPreset,
    jumpToTrack,
    selectTrailer,
    selectWind,
    shiftManualGear,
    toggleManualMode,
    cycleDriveCam,
    touchUi,
    touchUiRef,
    touchPressed,
    setTouchPressed,
    analogSteer,
    setAnalogSteer,
    sliderPtrIdRef,
    touchCtrlRef,
  };
}

export type DriveControlsState = ReturnType<typeof useDriveControlsState>;
