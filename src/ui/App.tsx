import { lazy, Suspense, useDeferredValue, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { analyze } from '../analysis';
import { canPlace } from '../cargo/collision';
import { deckUtilization } from '../cargo/ldm';
import { formatLoadReport, type UnitSecuringSummary } from '../report';
import {
  analyzeEkipage,
  analyzeHctCombination,
  trailerAxleLayout,
  weighEkipage,
  weighHctCombination,
} from '../trailerUnit';
import { HCT_PRESETS, type HctPresetId } from '../physics/multiArticulation';
import type { TrainOptimizeInput, TrainSplitPlan } from '../optimizer/trainOptimizer';
import { unloadingPlan } from '../unloading';
import { autoNumberTrainStopsFromRear, trainUnloadingPlan } from '../trainUnloading';
import { applyShift, shiftRemedy } from '../remedy';
import { stopsByRowFromRear } from '../cargo/bulk';
import {
  cargoSpaceOf,
  DEFAULT_FLOOR_HEIGHT_M,
  makePallet,
  type Scenario,
} from '../cargo/scenario';
import type { CargoItem } from '../cargo/types';
import { coachTip, MISSIONS, missionExtraLoads, missionScenario, missionState, recordResult, scoreMission, type MissionRecord, type Score } from '../game/missions';
import { getRouteById, type RouteId, type RouteReport, type RouteSecuringConfig } from '../game/route';
import {
  loadCareerState,
  recordCompletedRoute,
  resetCareerState,
  saveCareerState,
  type CareerState,
} from '../game/career';
import { contractSpecsToItems, type FreightContract } from '../game/contracts';
import {
  applyWorkshopService,
  getVehicleMaintenance,
  purchaseFleetUpgrade,
  setVehicleFuelBlend,
  type FleetUpgradeId,
  type FuelBlendId,
  type WorkshopServiceId,
} from '../game/fleet';
import type { EcoCoachReport } from '../game/telemetry';
import { buildTestDriveSpec, type TestDriveSpec } from '../game/testDriveBuilder';
import { canReachPlace, canTakeOut, openSides, type AccessSide } from '../game/access';
import { weigh, type Weighing } from '../game/weighing';
import type { CareerTab } from './components/CareerModal';
import type { DepartPlan, Quality, TimeOfDay } from './three/Scene3D';
import {
  DEFAULT_CAMERA_SETTINGS,
  loadCameraSettings,
  sanitizeCameraSettings,
  saveCameraSettings,
  type CameraSettings,
} from './three/cameraConfig';
import { exportFleetBackupJson, mergeFleetBackup, parseFleetBackupJson } from '../state/fleetBackup';
import { initHistory, KEYS, readJson, reducer, writeJson } from '../state/store';
import { BUILTIN_PROFILES, cloneProfile } from '../vehicles/registry';
import {
  applyTruckChassisOverride,
  hasAnyChassisOverride,
  moveTruckAxle,
  moveTruckGroupToDelta,
  pruneTrailerOverride,
  type LoadableTrailerKey,
} from '../vehicles/chassisLab';
import type { CustomSemiProfile } from '../vehicles/semiBuilder';
import { customTrailerToSpec, type CustomTrailerProfile } from '../vehicles/trailerBuilder';
import type { VehicleProfile } from '../vehicles/types';
import type { VehicleModalTab } from './components/AdvancedVehicleModal';
import { AxleLabPanel } from './components/AxleLabPanel';
import { BodyEquipPanel } from './components/BodyEquipPanel';
import { bestPlacement } from '../placement';
import type { CapacityOptions } from '../capacity';
import { captureLoadSnapshot, type LoadSnapshot } from '../comparison';
import { thermoWallSpan } from '../cargo/thermoWall';
import { evaluateDockLevel } from '../physics/dockLeveling';
import { UnloadingPanel } from './components/UnloadingPanel';
import { CargoPanel } from './components/CargoPanel';
import { LoadCapacityChart } from './components/LoadCapacityChart';
import { LoadComparisonCard } from './components/LoadComparisonCard';
import { kgs, statusColor } from './components/format';
import { findFree, rotate } from './components/cargoActions';
import { LiveStrip } from './components/LiveStrip';
import { SelectionBar } from './components/SelectionBar';
import { AxleGauges, ChecksTable, Kpis } from './components/Results';
import { overallStatus } from './components/limits';
import { MissionCard } from './components/MissionCard';
import { DockBar, DockSelection } from './components/DockBar';
import { MissionHud } from './components/GameMenus';
import { Icon } from './components/Icon';
import { AppModals, type AppMenu } from './components/AppModals';
import { TopBar, type AccessMode } from './components/TopBar';
import { useKeyboardShortcuts } from './hooks/useKeyboardShortcuts';
import { useAutosaveFreeScenario, useScenarioPersistence } from './hooks/useScenarioPersistence';
import { useVehicleStore } from './hooks/useVehicleStore';
import { hasPowertrainOverride, resolvePowertrain } from '../physics/powertrain';
import type { ForkliftKind } from '../physics/forklift';
import { gpuInfo, isDesktopApp } from './three/gpu';
import type { PerfSnapshot } from './three/perfMonitor';
import { CombinationPanel, DynamicsPanel, SecuringPanel, type SecuringSettings } from './components/PhysicsPanels';
import { frictionOption, securingAnalysis, slideForward, slideSideways } from '../physics/securing';
import { lashedIds, lashingPlan } from '../physics/lashing';
import {
  brakingInCurve,
  curveLimit,
  ROAD,
  stoppingDistance,
  type RoadSurface,
} from '../physics/road';
import { computeDynamicsSummary, computeTrainCargoLimits } from '../physics/dynamicsSummary';
import { TRAILER_PRESETS } from '../physics/trailer';
import { brakingLoads, combinedWheelLoads, rolloverThreshold } from '../physics/stability';
import { G, kgToN } from '../physics/units';
import { isMuted, setMuted, sfx } from './sound';
import {
  isUe5WebUi,
  pushDockStateToUe5,
  requestUe5SetTimeOfDay,
  requestUe5StartDrive,
  requestUe5ToggleForklift,
} from './ue5Bridge';

// 3D-scenen (three.js) laddas som egen del så att menyerna syns direkt.
const Scene3D = lazy(() => import('./three/Scene3D'));

const VERSION = '2.18.0';

type Menu = AppMenu;

type Game =
  | { kind: 'free' }
  | {
      kind: 'mission';
      id: string;
      /** Spelad tid [ms] före runningSince */
      elapsed: number;
      /** Klockan går sedan (ms), null = pausad (meny öppen) eller avslutad */
      runningSince: number | null;
      moves: number;
      hints: number;
      ended: boolean;
      score: Score | null;
      /** Kontrollvägningen efter avfärd */
      weighing: Weighing | null;
    };

type ToastKind = 'info' | 'ok' | 'warn' | 'error';
interface Toast {
  id: number;
  text: string;
  kind: ToastKind;
}
let toastSeq = 0;
type SideTab = 'status' | 'axlar' | 'sakring' | 'dynamik' | 'lossning' | 'gods' | 'regler';

/** Staplade meddelanden; vart och ett försvinner efter 7 s (9 s för varningar). */
function Toasts({ toasts, onClose }: { toasts: Toast[]; onClose: (id: number) => void }) {
  return (
    <div className="toasts" role="status" aria-live="polite">
      {toasts.map((t) => (
        <ToastItem key={t.id} t={t} onClose={onClose} />
      ))}
    </div>
  );
}
function ToastItem({ t, onClose }: { t: Toast; onClose: (id: number) => void }) {
  const ms = t.kind === 'warn' || t.kind === 'error' ? 9000 : 7000;
  useEffect(() => {
    const h = setTimeout(() => onClose(t.id), ms);
    return () => clearTimeout(h);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [t.id]);
  return (
    <div className={`toast ${t.kind}`}>
      <Icon name={t.kind === 'ok' ? 'check' : t.kind === 'warn' ? 'warn' : t.kind === 'error' ? 'stop' : 'info'} />
      <span>{t.text}</span>
      <button className="btn ghost" onClick={() => onClose(t.id)} aria-label="Stäng meddelande">
        <Icon name="close" size={16} />
      </button>
      <i className="toast-timer" style={{ animationDuration: `${ms}ms` }} />
    </div>
  );
}

export function App() {
  const {
    initialMessage,
    vehicles,
    validVehicleIds,
    customTrailers,
    validCustomTrailerIds,
    addCustomTrailer,
    updateCustomTrailer,
    deleteCustomTrailer,
    customSemis,
    validCustomSemiIds,
    addCustomSemi,
    updateCustomSemi,
    deleteCustomSemi,
    cargoPresets,
    addCargoPreset,
    updateCargoPreset,
    deleteCargoPreset,
    measurements,
    replaceVehicle,
    importVehicle,
    deleteCustomVehicle,
    resetBuiltinVehicle,
    addMeasurement,
    importMeasurements,
    removeMeasurement,
    applyBackupSlice,
  } = useVehicleStore();
  const {
    switchedToCmo,
    hadPrevious,
    loadFreeScenario,
    saved,
    saveScenarioEntry,
    deleteSavedScenario,
    replaceSavedScenarios,
    parseImportedScenario,
  } = useScenarioPersistence({ validVehicleIds, validCustomTrailerIds, validCustomSemiIds });
  const [hist, dispatch] = useReducer(reducer, undefined, () => initHistory(loadFreeScenario(true)));
  const [game, setGame] = useState<Game>({ kind: 'free' });
  const [menu, setMenu] = useState<Menu>(() => (isUe5WebUi() ? null : 'start'));
  const [vehTab, setVehTab] = useState<VehicleModalTab>('card');
  const [vehTrailerSection, setVehTrailerSection] = useState<'drawbar' | 'semi'>('drawbar');
  const [records, setRecords] = useState<Record<string, MissionRecord>>(() => readJson(KEYS.missions, {}));
  const [depart, setDepart] = useState<DepartPlan | null>(null);
  const [freeWeighing, setFreeWeighing] = useState<Weighing | null>(null);
  const [accessMode, setAccessMode] = useState<AccessMode>(() => readJson<AccessMode>('stls.access.v1', 'rear'));
  // Windows-appen på en speldator (eget grafikkort) startar på Ultra; annars Hög
  const [timeOfDay, setTimeOfDay] = useState<TimeOfDay>(() => readJson<TimeOfDay>('stls.tod.v1', 'day'));
  useEffect(() => void writeJson('stls.tod.v1', timeOfDay), [timeOfDay]);
  const [quality, setQuality] = useState<Quality>(() => readJson<Quality>('stls.quality.v1', isDesktopApp() && gpuInfo().discrete ? 'ultra' : 'high'));
  const [showPerfHud, setShowPerfHud] = useState<boolean>(() => readJson<boolean>('stls.perfHud.v1', false));
  useEffect(() => void writeJson('stls.perfHud.v1', showPerfHud), [showPerfHud]);
  const [wetReflections, setWetReflections] = useState<boolean>(() => readJson<boolean>('stls.wetReflections.v1', true));
  useEffect(() => void writeJson('stls.wetReflections.v1', wetReflections), [wetReflections]);
  const [perfSnap, setPerfSnap] = useState<PerfSnapshot | null>(null);
  const [cameraSettings, setCameraSettings] = useState<CameraSettings>(loadCameraSettings);
  const updateCameraSettings = (patch: Partial<CameraSettings>) => {
    setCameraSettings((prev) => {
      const next = sanitizeCameraSettings({ ...prev, ...patch });
      saveCameraSettings(next);
      return next;
    });
  };
  const resetCameraSettings = () => {
    const fresh = { ...DEFAULT_CAMERA_SETTINGS };
    saveCameraSettings(fresh);
    setCameraSettings(fresh);
  };
  const [sideOpen, setSideOpen] = useState<boolean>(() => readJson('stls.side.v1', typeof window === 'undefined' || window.innerWidth > 1100));
  const [muted, setMutedState] = useState(isMuted());
  const [preview, setPreview] = useState<{ id: string; u: number; v: number; w?: number } | null>(null);
  const [activeDeckLevel, setActiveDeckLevel] = useState<1 | 2>(1);
  const [sideWallOpen, setSideWallOpen] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const [saveName, setSaveName] = useState<string | null>(null);
  const [toasts, setToasts] = useState<Toast[]>(() => {
    const t = [switchedToCmo && hadPrevious ? 'Standardfordon är nu CMO123 (Volvo FM). EAO533 finns kvar i fordonslistan och dina sparade scenarier är orörda.' : null, initialMessage]
      .filter(Boolean)
      .join(' ');
    return t ? [{ id: ++toastSeq, text: t, kind: 'info' }] : [];
  });
  /** Visa ett meddelande (staplas, försvinner av sig själv). null rensar alla. */
  const setNotice = (text: string | null, kind: ToastKind = 'info') => {
    if (!text) return setToasts([]);
    setToasts((ts) => [...ts.filter((x) => x.text !== text).slice(-2), { id: ++toastSeq, text, kind }]);
  };
  const [sideTab, setSideTab] = useState<SideTab>(() => readJson<SideTab>('stls.sidetab.v1', 'status'));
  const [secSettings, setSecSettings] = useState<SecuringSettings>(() => ({
    frictionId: 'none',
    body: 'unknown',
    stf: 250,
    deformable: false,
    lashOn: false,
    bar: false,
    barCount: 2,
    barLc: null,
    loop: false,
    loopLc: 2000,
    direct: false,
    directLc: 2000,
    ...readJson<Partial<SecuringSettings>>('stls.securing.v2', {}),
  }));
  const [roadChoice, setRoad] = useState<RoadSurface>(() => readJson<RoadSurface>('stls.road.v1', 'dry'));
  const [showSecuring, setShowSecuring] = useState(false);
  // Justerbara fordonsdata i Dynamikfliken: motorbromsens varvtal och tippgränsen att räkna med (null = grundvärde)
  const [dynAdj, setDynAdj] = useState<{ rpm: number | null; rollG: number | null }>(() => readJson('stls.dynadj.v1', { rpm: null, rollG: null }));
  const [brakeTest, setBrakeTest] = useState<{ id: number; newU: Record<string, number> } | null>(null);
  const [curveTest, setCurveTest] = useState<{ id: number; side: 'left' | 'right'; newV: Record<string, number> } | null>(null);
  const [previewUnloadStop, setPreviewUnloadStop] = useState<number | null>(null);
  const [testDrive, setTestDrive] = useState<TestDriveSpec | null>(null);
  const [selectedRouteId, setSelectedRouteId] = useState<RouteId>(() => readJson<RouteId>('stls.routeId.v1', 'kaj_till_kund'));
  const [routeEventsEnabled, setRouteEventsEnabled] = useState<boolean>(() => readJson<boolean>('stls.routeEvents.v1', true));
  const [career, setCareer] = useState<CareerState>(() => loadCareerState());
  const [careerTab, setCareerTab] = useState<CareerTab>('contracts');
  const [activeContract, setActiveContract] = useState<FreightContract | null>(null);
  const [activeUnit, setActiveUnit] = useState<string>('truck');
  const [forkliftMode, setForkliftMode] = useState<'off' | ForkliftKind>('off');
  const [printOpen, setPrintOpen] = useState(false);
  const [compareRef, setCompareRef] = useState<LoadSnapshot | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const [camSlot, setCamSlot] = useState<HTMLDivElement | null>(null);

  const scenario = hist.present;
  const mission = game.kind === 'mission' ? MISSIONS.find((m) => m.id === game.id)! : null;
  const missionIndex = mission ? MISSIONS.indexOf(mission) : -1;
  // Uppdrag kan ha ett eget väglag (spelpremiss); annars spelarens val
  const road: RoadSurface = mission?.road ?? roadChoice;
  // Uppdrag använder alltid den inbyggda fordonsprofilen, så att alla spelar på samma villkor.
  const builtin = useMemo(
    () =>
      mission
        ? cloneProfile(
            BUILTIN_PROFILES.find((p) => p.id === mission.vehicleId || p.registration === mission.vehicleId)!,
          )
        : null,
    [mission],
  );
  const baseVehicle =
    builtin ??
    vehicles.find((v) => v.id === scenario.vehicleId || v.registration === scenario.vehicleId) ??
    vehicles[0]!;
  // I Fritt läge tillämpas ev. flyttade axlar/axelgrupper från Chassi- & axellabbet (icke-förstörande mot registerprofilen).
  const vehicle = useMemo(
    () => (mission ? baseVehicle : applyTruckChassisOverride(baseVehicle, scenario.chassisLab?.truck)),
    [mission, baseVehicle, scenario.chassisLab?.truck],
  );
  const activeCustomTrailer = useMemo(
    () => (!mission && scenario.customTrailerId ? customTrailers.find((t) => t.id === scenario.customTrailerId) ?? null : null),
    [mission, scenario.customTrailerId, customTrailers],
  );
  const baseTrailerSpec = useMemo(
    () => (activeCustomTrailer ? customTrailerToSpec(activeCustomTrailer) : null),
    [activeCustomTrailer],
  );
  const activeTrailerOverride = !mission && scenario.trailerId ? scenario.chassisLab?.trailer?.[scenario.trailerId] : undefined;
  const chassisLabModified = !mission && hasAnyChassisOverride(baseVehicle, scenario.chassisLab, scenario.trailerId ?? null, baseTrailerSpec);
  const resolvedPowertrain = useMemo(
    () => resolvePowertrain(vehicle, mission ? null : scenario.powertrainLab),
    [vehicle, mission, scenario.powertrainLab],
  );
  const powertrainLabModified = !mission && hasPowertrainOverride(scenario.powertrainLab);

  useAutosaveFreeScenario(scenario, game.kind === 'free');
  useEffect(() => void writeJson('stls.side.v1', sideOpen), [sideOpen]);
  useEffect(() => void writeJson('stls.access.v1', accessMode), [accessMode]);
  useEffect(() => void writeJson('stls.quality.v1', quality), [quality]);
  useEffect(() => void writeJson('stls.sidetab.v1', sideTab), [sideTab]);
  useEffect(() => void writeJson('stls.securing.v2', secSettings), [secSettings]);
  useEffect(() => void writeJson('stls.road.v1', roadChoice), [roadChoice]);
  useEffect(() => void writeJson('stls.dynadj.v1', dynAdj), [dynAdj]);

  // Uppdragsklockan går bara när ingen meny är öppen.
  useEffect(() => {
    setGame((g) => {
      if (g.kind !== 'mission' || g.ended) return g;
      const running = menu === null;
      if (running && g.runningSince === null) return { ...g, runningSince: Date.now() };
      if (!running && g.runningSince !== null) return { ...g, elapsed: g.elapsed + Date.now() - g.runningSince, runningSince: null };
      return g;
    });
  }, [menu, game.kind]);
  const clockRunning = game.kind === 'mission' && game.runningSince !== null;
  useEffect(() => {
    if (!clockRunning) return;
    const t = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(t);
  }, [clockRunning]);
  const seconds = game.kind === 'mission' ? (game.elapsed + (game.runningSince !== null ? Math.max(0, now - game.runningSince) : 0)) / 1000 : 0;

  // Öppningar som pallarna får föras in/ut genom. Uppdrag: alltid bakifrån vid kajen.
  const space = useMemo(() => cargoSpaceOf(vehicle), [vehicle]);

  const hctUnitItemsRaw = useMemo(() => scenario.hctUnitItems ?? {}, [scenario.hctUnitItems]);
  const hctLoadableIds = useMemo(
    () =>
      scenario.hctPresetId && HCT_PRESETS[scenario.hctPresetId]
        ? HCT_PRESETS[scenario.hctPresetId].units.filter((u) => u.boxLength_m > 0).map((u) => u.id)
        : [],
    [scenario.hctPresetId],
  );
  const effUnit: string = scenario.trailerId
    ? activeUnit === 'trailer'
      ? 'trailer'
      : 'truck'
    : scenario.hctPresetId && hctLoadableIds.includes(activeUnit)
      ? activeUnit
      : 'truck';
  const isHctUnit = effUnit !== 'truck' && effUnit !== 'trailer';
  const trailerItemsRaw: CargoItem[] = useMemo(() => scenario.trailerItems ?? [], [scenario.trailerItems]);

  useEffect(() => {
    setPreviewUnloadStop(null);
  }, [scenario.items, trailerItemsRaw, effUnit, depart, testDrive]);
  useEffect(() => {
    setBrakeTest(null);
    setCurveTest(null);
  }, [effUnit]);

  const items: CargoItem[] = useMemo(() => {
    if (preview && effUnit === 'truck')
      return scenario.items.map((i) =>
        i.id === preview.id ? { ...i, u: preview.u, v: preview.v, ...(preview.w !== undefined ? { w: preview.w } : {}), loaded: true } : i,
      );
    if (previewUnloadStop !== null) {
      return scenario.items.map((i) => (i.loaded && i.stop !== null && i.stop <= previewUnloadStop ? { ...i, loaded: false } : i));
    }
    return scenario.items;
  }, [scenario.items, preview, effUnit, previewUnloadStop]);

  const trailerItems: CargoItem[] = useMemo(() => {
    if (preview && effUnit === 'trailer') {
      return trailerItemsRaw.map((i) =>
        i.id === preview.id ? { ...i, u: preview.u, v: preview.v, ...(preview.w !== undefined ? { w: preview.w } : {}), loaded: true } : i,
      );
    }
    if (previewUnloadStop !== null) {
      return trailerItemsRaw.map((i) => (i.loaded && i.stop !== null && i.stop <= previewUnloadStop ? { ...i, loaded: false } : i));
    }
    return trailerItemsRaw;
  }, [trailerItemsRaw, preview, effUnit, previewUnloadStop]);

  const truckDoubleDeck = mission || vehicle.category === 'tractor' ? undefined : (scenario.doubleDeck ?? undefined);
  const truckThermoWall = mission || vehicle.category === 'tractor' ? undefined : (scenario.thermoWall ?? undefined);
  const trailerDoubleDeck = mission ? undefined : (scenario.trailerDoubleDeck ?? undefined);
  const trailerThermoWall = mission ? undefined : (scenario.trailerThermoWall ?? undefined);
  const activeDoubleDeck = effUnit === 'truck' ? truckDoubleDeck : effUnit === 'trailer' ? trailerDoubleDeck : undefined;
  const activeThermoWall = effUnit === 'truck' ? truckThermoWall : effUnit === 'trailer' ? trailerThermoWall : undefined;
  const ecasOffsetMm = mission ? 0 : (scenario.ecasOffset_mm ?? 0);

  useEffect(() => {
    if (!activeDoubleDeck?.enabled && activeDeckLevel !== 1) setActiveDeckLevel(1);
  }, [activeDoubleDeck?.enabled, activeDeckLevel]);

  const missionExtras = useMemo(() => (mission ? missionExtraLoads(mission, vehicle) : []), [mission, vehicle]);

  // Ekipageanalys när ett lastbart typsläp eller egen släpprofil är tillkopplad vid Kajport B (matar live stödlast S in i dragbilens analys!)
  const ekipagePack = useMemo(() => {
    if (!scenario.trailerId) return null;
    return analyzeEkipage({
      truck: vehicle,
      truckItems: items,
      trailerId: scenario.trailerId,
      trailerItems,
      roadClass: scenario.roadClass,
      lifted: scenario.liftedAxles,
      couplingPos_m: scenario.couplingPos_m ?? mission?.couplingPos_m ?? null,
      samples: preview ? 0 : 200,
      otherExtraLoads: missionExtras,
      trailerOverride: activeTrailerOverride,
      customTrailer: activeCustomTrailer,
      truckDoubleDeck,
      truckThermoWall,
      trailerDoubleDeck,
      trailerThermoWall,
    });
  }, [
    scenario.trailerId,
    scenario.roadClass,
    scenario.liftedAxles,
    scenario.couplingPos_m,
    vehicle,
    items,
    trailerItems,
    preview,
    mission,
    missionExtras,
    activeTrailerOverride,
    activeCustomTrailer,
    truckDoubleDeck,
    truckThermoWall,
    trailerDoubleDeck,
    trailerThermoWall,
  ]);

  const ekipage = ekipagePack?.ekipage ?? null;

  const hctUnitItemsWithPreview = useMemo(() => {
    if (preview && isHctUnit) {
      const list = hctUnitItemsRaw[effUnit] ?? [];
      return {
        ...hctUnitItemsRaw,
        [effUnit]: list.map((i) =>
          i.id === preview.id ? { ...i, u: preview.u, v: preview.v, ...(preview.w !== undefined ? { w: preview.w } : {}), loaded: true } : i,
        ),
      };
    }
    if (previewUnloadStop !== null) {
      const out: Record<string, CargoItem[]> = {};
      for (const [uid, list] of Object.entries(hctUnitItemsRaw)) {
        out[uid] = list.map((i) => (i.loaded && i.stop !== null && i.stop <= previewUnloadStop ? { ...i, loaded: false } : i));
      }
      return out;
    }
    return hctUnitItemsRaw;
  }, [hctUnitItemsRaw, preview, previewUnloadStop, isHctUnit, effUnit]);

  const activeCustomSemis = useMemo<Partial<Record<string, CustomSemiProfile>> | null>(() => {
    if (mission || !scenario.hctPresetId || !scenario.customSemiIds) return null;
    const map: Partial<Record<string, CustomSemiProfile>> = {};
    let count = 0;
    for (const [slot, id] of Object.entries(scenario.customSemiIds)) {
      const found = customSemis.find((s) => s.id === id);
      if (found) {
        map[slot] = found;
        count++;
      }
    }
    return count > 0 ? map : null;
  }, [mission, scenario.hctPresetId, scenario.customSemiIds, customSemis]);

  const activeHctPremises = mission?.hctPremises ?? (!mission ? activeContract?.hctPremises : undefined) ?? null;
  const hctAnalysis = useMemo(() => {
    if (!scenario.hctPresetId) return null;
    const preset = HCT_PRESETS[scenario.hctPresetId];
    if (!preset) return null;
    return analyzeHctCombination({
      tractor: vehicle,
      tractorItems: items,
      presetId: scenario.hctPresetId,
      unitItems: hctUnitItemsWithPreview,
      roadClass: scenario.roadClass,
      routeAllowance: preset.nominalTotalLength_m > 25.25 ? 'hct_345m' : 'public_road',
      lifted: scenario.liftedAxles,
      couplingPos_m: scenario.couplingPos_m ?? mission?.couplingPos_m ?? null,
      equipmentPremises: activeHctPremises,
      customSemis: activeCustomSemis,
      samples: preview ? 0 : 120,
    });
  }, [scenario.hctPresetId, vehicle, items, hctUnitItemsWithPreview, scenario.roadClass, scenario.liftedAxles, scenario.couplingPos_m, mission, activeHctPremises, activeCustomSemis, preview]);

  // Under dragning: snabb analys utan Monte Carlo. Annars full analys med osäkerhetsband.
  const analysis = useMemo(
    () =>
      hctAnalysis
        ? hctAnalysis.tractorAnalysis
        : ekipagePack
          ? ekipagePack.truckAnalysis
          : analyze(vehicle, items, {
              roadClass: scenario.roadClass,
              lifted: scenario.liftedAxles,
              samples: preview ? 0 : 200,
              ...(missionExtras.length ? { extraLoads: missionExtras } : {}),
              doubleDeck: truckDoubleDeck,
              thermoWall: truckThermoWall,
            }),
    [hctAnalysis, ekipagePack, vehicle, items, scenario.roadClass, scenario.liftedAxles, preview, missionExtras, truckDoubleDeck, truckThermoWall],
  );

  // Aktiv enhet som visas/redigeras i 3D och detaljpanelerna (dragbil vid Kajport A, släp vid Kajport B eller HCT-semitrailer S1/S2/L1)
  const activeHctEntry = isHctUnit && hctAnalysis ? hctAnalysis.units.find((u) => u.spec.id === effUnit) ?? null : null;
  const activeVehicle = activeHctEntry?.profile ?? (effUnit === 'trailer' && ekipage ? ekipage.trailerProfile : vehicle);
  const activeItemsRaw = isHctUnit ? (hctUnitItemsRaw[effUnit] ?? []) : effUnit === 'trailer' && ekipage ? trailerItemsRaw : scenario.items;
  const activeItems = useMemo(
    () => (isHctUnit ? (hctUnitItemsWithPreview[effUnit] ?? []) : effUnit === 'trailer' && ekipage ? trailerItems : items),
    [isHctUnit, hctUnitItemsWithPreview, effUnit, ekipage, trailerItems, items],
  );
  const activeAnalysis = activeHctEntry?.analysis ?? (effUnit === 'trailer' && ekipage ? ekipage.trailerAnalysis : analysis);
  const activeSpace = useMemo(() => cargoSpaceOf(activeVehicle), [activeVehicle]);
  const activeLifted = useMemo(() => (effUnit === 'truck' ? scenario.liftedAxles : []), [effUnit, scenario.liftedAxles]);
  const activeAccessSides: AccessSide[] | null = useMemo(() => {
    const open = openSides(activeVehicle);
    const sides = mission ? open.filter((s) => s === 'rear') : accessMode === 'free' ? null : accessMode === 'rearSide' ? open : open.filter((s) => s === 'rear');
    return sides && sides.length ? sides : null;
  }, [activeVehicle, mission, accessMode]);
  const reachFilter = (it: CargoItem) =>
    activeAccessSides ? (u: number, v: number, rotated: boolean = it.rotated) => canReachPlace(it, u, v, activeItemsRaw, activeSpace, activeAccessSides, rotated).ok : undefined;
  const activeUtil = useMemo(
    () => deckUtilization(activeItems, activeSpace, activeVehicle.weights.payloadMax_kg),
    [activeItems, activeSpace, activeVehicle.weights.payloadMax_kg],
  );
  const companion = useMemo(() => {
    if (!ekipage) return null;
    const trLbl = ekipage.isCustomTrailer
      ? `${ekipage.trailerProfile.registration} (${ekipage.trailerProfile.make} ${ekipage.trailerProfile.model})`
      : ekipage.trailerProfile.model;
    return effUnit === 'truck'
      ? { vehicle: ekipage.trailerProfile, items: previewUnloadStop !== null ? trailerItems : trailerItemsRaw, label: `Kajport B · ${trLbl}`, targetUnit: 'trailer' as const }
      : { vehicle, items: previewUnloadStop !== null ? items : scenario.items, label: `Kajport A · ${vehicle.registration}`, targetUnit: 'truck' as const };
  }, [ekipage, effUnit, previewUnloadStop, trailerItems, trailerItemsRaw, vehicle, items, scenario.items]);

  const selected = activeItems.find((i) => i.id === hist.selectedId) ?? null;
  // Senaste riskskattning (Monte Carlo körs inte under dragning)
  const riskRef = useRef<number | null>(null);
  if (activeAnalysis.overRisk !== null) riskRef.current = activeAnalysis.overRisk;
  const risk = riskRef.current;
  const deferredItems = useDeferredValue(scenario.items);
  const activeDeferredItems = useDeferredValue(activeItemsRaw);
  const activeUnitMeta = useMemo(() => {
    if (effUnit === 'truck') {
      return {
        shortLabel: 'Bil',
        headingSuffix: '',
        parenSuffix: '',
        kpiSuffix: '',
      };
    }
    if (effUnit === 'trailer') {
      const reg = ekipage?.isCustomTrailer ? ekipage.trailerProfile.registration : null;
      return {
        shortLabel: reg ?? 'Släp',
        headingSuffix: reg ? ` – ${reg} (släp)` : ' – släp',
        parenSuffix: reg ? ` (${reg})` : ' (släp)',
        kpiSuffix: reg ? ` (${reg} · egen släpprofil)` : ' (släp · antaget typsläp)',
      };
    }
    const lbl = activeHctEntry ? `${effUnit} (${activeHctEntry.spec.label})` : effUnit;
    return {
      shortLabel: effUnit,
      headingSuffix: ` – ${lbl}`,
      parenSuffix: ` (${effUnit})`,
      kpiSuffix: activeHctEntry?.isCustom
        ? ` (${effUnit} · ${activeHctEntry.profile?.registration ?? activeHctEntry.spec.label} · egen påhängsvagn)`
        : ` (${lbl} · antagen typenhet)`,
    };
  }, [effUnit, ekipage, activeHctEntry]);

  const activeHctExtraLoads = useMemo(() => {
    if (!isHctUnit || !hctAnalysis) return undefined;
    const idx = hctAnalysis.units.findIndex((u) => u.spec.id === effUnit);
    if (idx < 0) return undefined;
    const unit = hctAnalysis.units[idx]!;
    const rearIn = hctAnalysis.cascade.units[idx]?.receivedFromRear_kg ?? 0;
    if (rearIn > 0 && unit.spec.hitchToRearCoupling_m !== null) {
      return [{ id: '__rear_kingpin', forceN: kgToN(rearIn), x: unit.spec.hitchToRearCoupling_m, y: 0, z: 1.22 }];
    }
    return undefined;
  }, [isHctUnit, hctAnalysis, effUnit]);

  const stale = deferredItems !== scenario.items || activeDeferredItems !== activeItemsRaw;
  const heavyOpts = useMemo(
    () => ({
      roadClass: scenario.roadClass,
      lifted: scenario.liftedAxles,
      extraLoads: [...missionExtras, ...(ekipage?.couplingExtraLoads ?? []), ...(hctAnalysis?.tractorCouplingLoads ?? [])],
      doubleDeck: truckDoubleDeck,
      thermoWall: truckThermoWall,
    }),
    [scenario.roadClass, scenario.liftedAxles, missionExtras, ekipage, hctAnalysis, truckDoubleDeck, truckThermoWall],
  );
  const unload = useMemo(() => unloadingPlan(vehicle, deferredItems, heavyOpts), [vehicle, deferredItems, heavyOpts]);
  const activeUnload = useMemo(
    () =>
      effUnit === 'truck'
        ? unload
        : unloadingPlan(activeVehicle, activeDeferredItems, {
            roadClass: scenario.roadClass,
            lifted: [],
            extraLoads: activeHctExtraLoads,
            doubleDeck: activeDoubleDeck,
            thermoWall: activeThermoWall,
          }),
    [effUnit, unload, activeVehicle, activeDeferredItems, scenario.roadClass, activeHctExtraLoads, activeDoubleDeck, activeThermoWall],
  );
  const trainUnload = useMemo(() => {
    if (scenario.trailerId) {
      return trainUnloadingPlan({
        kind: 'ekipage',
        truck: vehicle,
        truckItems: deferredItems,
        trailerId: scenario.trailerId,
        trailerItems: trailerItemsRaw,
        roadClass: scenario.roadClass,
        lifted: scenario.liftedAxles,
        couplingPos_m: scenario.couplingPos_m ?? mission?.couplingPos_m ?? null,
        otherExtraLoads: missionExtras,
        trailerOverride: activeTrailerOverride,
        customTrailer: activeCustomTrailer,
        truckDoubleDeck,
        truckThermoWall,
        trailerDoubleDeck,
        trailerThermoWall,
      });
    }
    if (scenario.hctPresetId) {
      return trainUnloadingPlan({
        kind: 'hct',
        tractor: vehicle,
        tractorItems: deferredItems,
        presetId: scenario.hctPresetId,
        unitItems: hctUnitItemsRaw,
        roadClass: scenario.roadClass,
        lifted: scenario.liftedAxles,
        couplingPos_m: scenario.couplingPos_m ?? mission?.couplingPos_m ?? null,
        hctPremises: activeHctPremises,
        customSemis: activeCustomSemis,
      });
    }
    return null;
  }, [
    scenario.trailerId,
    scenario.hctPresetId,
    scenario.roadClass,
    scenario.liftedAxles,
    scenario.couplingPos_m,
    vehicle,
    deferredItems,
    trailerItemsRaw,
    hctUnitItemsRaw,
    mission,
    missionExtras,
    activeTrailerOverride,
    activeCustomTrailer,
    truckDoubleDeck,
    truckThermoWall,
    trailerDoubleDeck,
    trailerThermoWall,
    activeHctPremises,
    activeCustomSemis,
  ]);
  const activeCouplingBounds = useMemo<{ minKg?: number; maxKg?: number | null } | undefined>(() => {
    if (effUnit === 'truck') return undefined;
    if (effUnit === 'trailer') {
      if (activeVehicle.category !== 'center_axle_trailer') return undefined;
      const maxCands = [vehicle.coupling?.maxVertical_kg, activeCustomTrailer?.maxVertical_kg].filter(
        (x): x is number => typeof x === 'number' && Number.isFinite(x) && x > 0,
      );
      return { minKg: 50, maxKg: maxCands.length ? Math.min(...maxCands) : null };
    }
    const hctIdx = hctAnalysis?.units.findIndex((u) => u.spec.id === effUnit) ?? -1;
    const isDirectOnTractor = hctIdx === 0 && vehicle.category === 'tractor';
    const maxKingpin = isDirectOnTractor ? (vehicle.coupling?.maxVertical_kg ?? null) : null;
    return { minKg: 500, maxKg: maxKingpin };
  }, [effUnit, activeVehicle.category, vehicle, activeCustomTrailer, hctAnalysis]);

  useEffect(() => {
    setCompareRef(null);
  }, [vehicle.id]);

  const activeCapacityOptions = useMemo<CapacityOptions>(
    () =>
      effUnit === 'truck'
        ? {
            roadClass: scenario.roadClass,
            lifted: scenario.liftedAxles,
            extraLoads: heavyOpts.extraLoads,
            doubleDeck: truckDoubleDeck,
            thermoWall: truckThermoWall,
          }
        : effUnit === 'trailer'
          ? {
              roadClass: scenario.roadClass,
              lifted: [],
              doubleDeck: trailerDoubleDeck,
              thermoWall: trailerThermoWall,
              couplingBounds: activeCouplingBounds,
            }
          : {
              roadClass: scenario.roadClass,
              lifted: [],
              extraLoads: activeHctExtraLoads,
              couplingBounds: activeCouplingBounds,
            },
    [
      effUnit,
      scenario.roadClass,
      scenario.liftedAxles,
      heavyOpts.extraLoads,
      truckDoubleDeck,
      truckThermoWall,
      trailerDoubleDeck,
      trailerThermoWall,
      activeCouplingBounds,
      activeHctExtraLoads,
    ],
  );

  const currentLoadSnapshot = useMemo<LoadSnapshot>(() => {
    const trainGross_kg = hctAnalysis
      ? hctAnalysis.multiCombination.trainGross_kg
      : ekipage
        ? ekipage.combination.trainGross_kg
        : null;
    let couplingSymbol: 'S' | 'U' | null = null;
    let couplingLoad_kg: number | null = null;
    if (effUnit === 'truck') {
      if (hctAnalysis) {
        couplingSymbol = vehicle.category === 'tractor' ? 'U' : 'S';
        couplingLoad_kg = hctAnalysis.cascade.tractorCouplingLoad_kg;
      } else if (ekipage && ekipage.trailerProfile.category === 'center_axle_trailer') {
        couplingSymbol = 'S';
        couplingLoad_kg = ekipage.couplingLoad_kg;
      }
    } else if (effUnit === 'trailer' && ekipage && ekipage.trailerProfile.category === 'center_axle_trailer') {
      couplingSymbol = 'S';
      couplingLoad_kg = ekipage.couplingLoad_kg;
    } else if (isHctUnit && activeHctEntry) {
      const kAx = activeAnalysis.axles.find((a) => a.id === 'K');
      if (kAx) {
        couplingSymbol = 'U';
        couplingLoad_kg = kAx.load;
      }
    }
    return captureLoadSnapshot({
      unitId: effUnit,
      unitLabel: activeUnitMeta.shortLabel,
      vehicle: activeVehicle,
      analysis: activeAnalysis,
      utilization: activeUtil,
      trainGross_kg,
      couplingSymbol,
      couplingLoad_kg,
    });
  }, [
    effUnit,
    activeUnitMeta.shortLabel,
    activeVehicle,
    activeAnalysis,
    activeUtil,
    ekipage,
    hctAnalysis,
    vehicle.category,
    isHctUnit,
    activeHctEntry,
  ]);

  const activeRemedy = useMemo(() => {
    if (effUnit === 'truck') {
      return shiftRemedy(vehicle, deferredItems, heavyOpts);
    }
    if (effUnit === 'trailer') {
      return shiftRemedy(activeVehicle, activeDeferredItems, {
        roadClass: scenario.roadClass,
        lifted: [],
        doubleDeck: trailerDoubleDeck,
        thermoWall: trailerThermoWall,
        couplingBounds: activeCouplingBounds,
      });
    }
    return shiftRemedy(activeVehicle, activeDeferredItems, {
      roadClass: scenario.roadClass,
      lifted: [],
      extraLoads: activeHctExtraLoads,
      couplingBounds: activeCouplingBounds,
    });
  }, [
    effUnit,
    vehicle,
    deferredItems,
    heavyOpts,
    activeVehicle,
    activeDeferredItems,
    scenario.roadClass,
    trailerDoubleDeck,
    trailerThermoWall,
    activeCouplingBounds,
    activeHctExtraLoads,
  ]);
  const mState = useMemo(() => {
    if (!mission) return null;
    const trPack = scenario.trailerId
      ? analyzeEkipage({
          truck: vehicle,
          truckItems: scenario.items,
          trailerId: scenario.trailerId,
          trailerItems: trailerItemsRaw,
          roadClass: scenario.roadClass,
          lifted: scenario.liftedAxles,
          couplingPos_m: scenario.couplingPos_m ?? mission.couplingPos_m ?? null,
          samples: 0,
          otherExtraLoads: missionExtras,
        })
      : null;
    const truckAn = hctAnalysis
      ? hctAnalysis.tractorAnalysis
      : trPack
        ? trPack.truckAnalysis
        : analyze(vehicle, scenario.items, { ...heavyOpts, samples: 0 });
    return missionState(
      mission,
      vehicle,
      scenario.items,
      truckAn,
      unloadingPlan(vehicle, scenario.items, heavyOpts),
      heavyOpts.lifted,
      trPack?.ekipage ?? null,
      trailerItemsRaw,
      hctAnalysis,
      hctUnitItemsRaw,
    );
  }, [
    mission,
    vehicle,
    scenario.items,
    scenario.trailerId,
    scenario.roadClass,
    scenario.liftedAxles,
    scenario.couplingPos_m,
    trailerItemsRaw,
    missionExtras,
    heavyOpts,
    hctAnalysis,
    hctUnitItemsRaw,
  ]);
  const liftable = useMemo(() => vehicle.axles.filter((a) => a.liftable), [vehicle]);
  const liftInfo = useMemo(() => {
    const base = analyze(vehicle, deferredItems, { ...heavyOpts, samples: 0 });
    return liftable.map((a) => {
      const toggled = heavyOpts.lifted.includes(a.id) ? heavyOpts.lifted.filter((x) => x !== a.id) : [...heavyOpts.lifted, a.id];
      const other = analyze(vehicle, deferredItems, { ...heavyOpts, lifted: toggled, samples: 0 });
      return {
        id: a.id,
        lifting: !heavyOpts.lifted.includes(a.id),
        delta: other.axles.map((x) => ({ id: x.id, d: x.load - (base.axles.find((y) => y.id === x.id)?.load ?? 0) })),
        legal: other.evaluation?.legal,
      };
    });
  }, [vehicle, deferredItems, heavyOpts, liftable]);
  // Fysik: lastsäkring, tippgräns och inbromsning (på bekräftat läge, låg prioritet)
  // I uppdrag med lastsäkring gäller uppdragets förutsättningar (låsta), och banden räknas som monterade.
  const premise = mission?.securing ?? null;
  const effSec: SecuringSettings = useMemo(
    () =>
      premise
        ? {
            ...secSettings,
            frictionId: premise.frictionId,
            body: premise.body,
            stf: premise.stf_daN,
            deformable: false,
            lashOn: true,
            bar: false,
            loop: false,
            direct: Boolean(premise.directLc_daN),
            directLc: premise.directLc_daN ?? 2000,
          }
        : secSettings,
    [premise, secSettings],
  );
  const mu = frictionOption(effSec.frictionId).mu;
  const payload = vehicle.weights.payloadMax_kg;
  const barOpt = useMemo(() => (effSec.bar ? { count: effSec.barCount, capacity_daN: effSec.barLc } : null), [effSec.bar, effSec.barCount, effSec.barLc]);
  const truckDividerSpan = useMemo(
    () => (truckThermoWall?.enabled && truckThermoWall.lockedInRails ? thermoWallSpan(truckThermoWall) : null),
    [truckThermoWall],
  );
  const trailerDividerSpan = useMemo(
    () => (trailerThermoWall?.enabled && trailerThermoWall.lockedInRails ? thermoWallSpan(trailerThermoWall) : null),
    [trailerThermoWall],
  );
  const truckDividerCapacity =
    truckThermoWall?.enabled && truckThermoWall.lockedInRails ? (truckThermoWall.ratedCapacity_daN ?? null) : null;
  const trailerDividerCapacity =
    trailerThermoWall?.enabled && trailerThermoWall.lockedInRails ? (trailerThermoWall.ratedCapacity_daN ?? null) : null;
  const securing = useMemo(
    () =>
      securingAnalysis(deferredItems, space, {
        mu,
        body: effSec.body,
        payload_kg: payload,
        bar: barOpt,
        dividerSpan: truckDividerSpan,
        dividerCapacity_daN: truckDividerCapacity,
        deckHeight_m: truckDoubleDeck?.enabled ? truckDoubleDeck.deckHeight_m : null,
      }),
    [deferredItems, space, mu, effSec.body, payload, barOpt, truckDividerSpan, truckDividerCapacity, truckDoubleDeck],
  );
  const lashing = useMemo(
    () =>
      lashingPlan(deferredItems, space, securing, {
        stf_daN: effSec.stf,
        lc_daN: effSec.topLc ?? null,
        deformable: effSec.deformable,
        loop: !effSec.direct && effSec.loop ? { lc_daN: effSec.loopLc } : null,
        direct: effSec.direct ? { lc_daN: effSec.directLc ?? 2000 } : null,
        anchorLc_daN: effSec.anchorLc ?? null,
      }),
    [deferredItems, space, securing, effSec.stf, effSec.topLc, effSec.deformable, effSec.loop, effSec.loopLc, effSec.direct, effSec.directLc, effSec.anchorLc],
  );
  const lashed = useMemo(() => (effSec.lashOn ? lashedIds(lashing) : new Set<string>()), [effSec.lashOn, lashing]);
  const activePayload = activeVehicle.weights.payloadMax_kg;
  const activeSecuring = useMemo(
    () =>
      effUnit === 'truck'
        ? securing
        : securingAnalysis(activeDeferredItems, activeSpace, {
            mu,
            body: effSec.body,
            payload_kg: activePayload,
            bar: barOpt,
            dividerSpan: effUnit === 'trailer' ? trailerDividerSpan : null,
            dividerCapacity_daN: effUnit === 'trailer' ? trailerDividerCapacity : null,
            deckHeight_m: effUnit === 'trailer' && trailerDoubleDeck?.enabled ? trailerDoubleDeck.deckHeight_m : null,
          }),
    [effUnit, securing, activeDeferredItems, activeSpace, mu, effSec.body, activePayload, barOpt, trailerDividerSpan, trailerDividerCapacity, trailerDoubleDeck],
  );
  const activeLashing = useMemo(
    () =>
      effUnit === 'truck'
        ? lashing
        : lashingPlan(activeDeferredItems, activeSpace, activeSecuring, {
            stf_daN: effSec.stf,
            lc_daN: effSec.topLc ?? null,
            deformable: effSec.deformable,
            loop: !effSec.direct && effSec.loop ? { lc_daN: effSec.loopLc } : null,
            direct: effSec.direct ? { lc_daN: effSec.directLc ?? 2000 } : null,
            anchorLc_daN: effSec.anchorLc ?? null,
          }),
    [effUnit, lashing, activeDeferredItems, activeSpace, activeSecuring, effSec.stf, effSec.topLc, effSec.deformable, effSec.loop, effSec.loopLc, effSec.direct, effSec.directLc, effSec.anchorLc],
  );
  const activeLashed = useMemo(() => (effSec.lashOn ? lashedIds(activeLashing) : new Set<string>()), [effSec.lashOn, activeLashing]);

  // Hel-ekipage lastsäkring (TSFS 2017:25) & lossningsförlopp för släp och HCT-enheter (till A4-lastblad & textrapport)
  const trailerSecuringSummary = useMemo<UnitSecuringSummary | null>(() => {
    if (!ekipage) return null;
    const sp = cargoSpaceOf(ekipage.trailerProfile);
    const sec = securingAnalysis(trailerItemsRaw, sp, {
      mu,
      body: effSec.body,
      payload_kg: ekipage.trailerProfile.weights.payloadMax_kg,
      bar: barOpt,
      dividerSpan: trailerDividerSpan,
      dividerCapacity_daN: trailerDividerCapacity,
      deckHeight_m: trailerDoubleDeck?.enabled ? trailerDoubleDeck.deckHeight_m : null,
    });
    const lash = lashingPlan(trailerItemsRaw, sp, sec, {
      stf_daN: effSec.stf,
      lc_daN: effSec.topLc ?? null,
      deformable: effSec.deformable,
      loop: !effSec.direct && effSec.loop ? { lc_daN: effSec.loopLc } : null,
      direct: effSec.direct ? { lc_daN: effSec.directLc ?? 2000 } : null,
      anchorLc_daN: effSec.anchorLc ?? null,
    });
    const unl = unloadingPlan(ekipage.trailerProfile, trailerItemsRaw, {
      roadClass: scenario.roadClass,
      lifted: [],
      doubleDeck: trailerDoubleDeck,
      thermoWall: trailerThermoWall,
    });
    const label = ekipage.isCustomTrailer
      ? `${ekipage.trailerProfile.registration} (${ekipage.trailerProfile.model})`
      : ekipage.trailerProfile.model;
    return { unitId: 'trailer', label, items: trailerItemsRaw, securing: sec, lashing: lash, unload: unl };
  }, [
    ekipage,
    trailerItemsRaw,
    mu,
    effSec,
    barOpt,
    trailerDividerSpan,
    trailerDividerCapacity,
    trailerDoubleDeck,
    trailerThermoWall,
    scenario.roadClass,
  ]);

  const hctUnitSecurings = useMemo<UnitSecuringSummary[] | null>(() => {
    if (!hctAnalysis) return null;
    const out: UnitSecuringSummary[] = [];
    for (let idx = 0; idx < hctAnalysis.units.length; idx++) {
      const u = hctAnalysis.units[idx]!;
      if (!u.profile) continue;
      const list = hctUnitItemsRaw[u.spec.id] ?? [];
      const sp = cargoSpaceOf(u.profile);
      const sec = securingAnalysis(list, sp, {
        mu,
        body: effSec.body,
        payload_kg: u.profile.weights.payloadMax_kg,
        bar: barOpt,
      });
      const lash = lashingPlan(list, sp, sec, {
        stf_daN: effSec.stf,
        lc_daN: effSec.topLc ?? null,
        deformable: effSec.deformable,
        loop: !effSec.direct && effSec.loop ? { lc_daN: effSec.loopLc } : null,
        direct: effSec.direct ? { lc_daN: effSec.directLc ?? 2000 } : null,
        anchorLc_daN: effSec.anchorLc ?? null,
      });
      const rearIn = hctAnalysis.cascade.units[idx]?.receivedFromRear_kg ?? 0;
      const extraLoads =
        rearIn > 0 && u.spec.hitchToRearCoupling_m !== null
          ? [{ id: '__rear_kingpin', forceN: kgToN(rearIn), x: u.spec.hitchToRearCoupling_m, y: 0, z: 1.22 }]
          : undefined;
      const unl = unloadingPlan(u.profile, list, {
        roadClass: scenario.roadClass,
        lifted: [],
        extraLoads,
      });
      out.push({
        unitId: u.spec.id,
        label: `${u.spec.id} – ${u.spec.label}`,
        items: list,
        securing: sec,
        lashing: lash,
        unload: unl,
      });
    }
    return out;
  }, [hctAnalysis, hctUnitItemsRaw, mu, effSec, barOpt, scenario.roadClass]);
  const trainSecuringUnits = useMemo<UnitSecuringSummary[] | undefined>(() => {
    if (!ekipage && !hctAnalysis) return undefined;
    const list: UnitSecuringSummary[] = [];
    if (vehicle.category !== 'tractor' || deferredItems.some((i) => i.loaded)) {
      list.push({
        unitId: 'truck',
        label: vehicle.registration,
        items: deferredItems,
        securing,
        lashing,
        unload,
      });
    }
    if (trailerSecuringSummary) {
      list.push(trailerSecuringSummary);
    }
    if (hctUnitSecurings) {
      for (const u of hctUnitSecurings) {
        list.push({ ...u, label: u.unitId });
      }
    }
    return list.length > 0 ? list : undefined;
  }, [ekipage, hctAnalysis, vehicle.category, vehicle.registration, deferredItems, securing, lashing, unload, trailerSecuringSummary, hctUnitSecurings]);
  const activeEurSlots = useMemo(() => Math.max(1, Math.floor(activeSpace.width / 0.8) * Math.floor(activeSpace.length / 1.2)), [activeSpace]);
  const roadMu = ROAD[road].mu;
  // Tunga dynamikberäkningar (bisektioner med många analyser) körs bara när Dynamikfliken visas
  const dynOpen = sideOpen && sideTab === 'dynamik';
  const [slope, setSlope] = useState(0);
  const stopping = useMemo(() => [30, 50, 70, 80].map((s) => stoppingDistance(s, roadMu, undefined, slope)), [roadMu, slope]);
  const curveBraking = useMemo(
    () =>
      [
        [50, 50],
        [70, 100],
        [80, 200],
      ].map(([speed, radius]) => ({ speed: speed!, radius: radius!, r: brakingInCurve(speed!, radius!, roadMu) })),
    [roadMu],
  );
  const combined = useMemo(() => {
    if (!dynOpen) return null;
    // Högerkurva (a_y < 0) med inbromsning, inom greppet: a_y 0,3 g och resten av friktionscirkeln (högst 0,5 g) till broms
    const ay = Math.min(0.3 * G, 0.9 * roadMu * G);
    const decel = Math.min(0.5 * G, Math.sqrt(Math.max(0, (roadMu * G) ** 2 - ay * ay)));
    const r = combinedWheelLoads(vehicle, deferredItems, heavyOpts, decel, -ay);
    return r.wheels.length ? { decel, ay, wheels: r.wheels, min: r.min } : null;
  }, [dynOpen, vehicle, deferredItems, heavyOpts, roadMu]);
  const { cargoAy, cargoAx } = useMemo(() => {
    const units: Array<{ unitId: string; unitLabel: string; items: CargoItem[]; securing: typeof securing; lashed: Set<string> }> = [];
    if (vehicle.category !== 'tractor' || deferredItems.some((i) => i.loaded)) {
      units.push({ unitId: 'truck', unitLabel: vehicle.registration, items: deferredItems, securing, lashed });
    }
    if (trailerSecuringSummary) {
      units.push({
        unitId: 'trailer',
        unitLabel: trailerSecuringSummary.label,
        items: trailerSecuringSummary.items,
        securing: trailerSecuringSummary.securing,
        lashed: effSec.lashOn ? lashedIds(trailerSecuringSummary.lashing) : new Set<string>(),
      });
    }
    if (hctUnitSecurings) {
      for (const u of hctUnitSecurings) {
        units.push({
          unitId: u.unitId,
          unitLabel: u.unitId,
          items: u.items,
          securing: u.securing,
          lashed: effSec.lashOn ? lashedIds(u.lashing) : new Set<string>(),
        });
      }
    }
    return computeTrainCargoLimits(units);
  }, [vehicle.category, vehicle.registration, deferredItems, securing, lashed, trailerSecuringSummary, hctUnitSecurings, effSec.lashOn]);
  const rollover = useMemo(() => rolloverThreshold(vehicle, deferredItems, heavyOpts), [vehicle, deferredItems, heavyOpts]);
  const braking = useMemo(() => [0.3, 0.5, 0.8].map((gf) => ({ decel: gf * G, analysis: brakingLoads(vehicle, deferredItems, heavyOpts, gf * G) })), [vehicle, deferredItems, heavyOpts]);
  // Fordonsdata för dynamiken (null tills användaren anger dem under Fordon)
  // Extern tippgränsuppskattning för aktuellt läge på stödaxeln, och värdet spelaren valt inom spannet
  const rollEst = useMemo(() => {
    const est = vehicle.dynamics?.rolloverEstimate ?? null;
    if (!est) return null;
    const lifted = vehicle.axles.some((a) => a.liftable && heavyOpts.lifted.includes(a.id));
    const r = lifted ? est.tagLifted : est.tagDown;
    const chosen = dynAdj.rollG === null ? r.g : Math.min(r.max, Math.max(r.min, dynAdj.rollG));
    return { lifted, range: r, chosen, firstWheel: lifted ? (est.tagLifted.firstWheelLift_g ?? null) : null, roll_deg: lifted ? (est.tagLifted.roll_deg ?? null) : null, note: est.note };
  }, [vehicle, heavyOpts, dynAdj.rollG]);
  const vehicleDyn = useMemo(
    () =>
      dynOpen
        ? computeDynamicsSummary({
            vehicle,
            items: deferredItems,
            heavyOpts,
            rollover,
            rollEst,
            roadMu,
            dynRpm: dynAdj.rpm,
            ekipage,
            activeCustomTrailer,
            trailerItems: trailerItemsRaw,
            hctAnalysis,
            hctUnitItems: hctUnitItemsRaw,
          })
        : null,
    [
      dynOpen,
      vehicle,
      deferredItems,
      heavyOpts,
      rollover,
      rollEst,
      roadMu,
      dynAdj.rpm,
      ekipage,
      activeCustomTrailer,
      trailerItemsRaw,
      hctAnalysis,
      hctUnitItemsRaw,
    ],
  );
  const traction = vehicleDyn?.traction ?? null;
  const curves = useMemo(() => {
    const rigid = rollover.leftTurn === null || rollover.rightTurn === null ? null : Math.min(rollover.leftTurn, rollover.rightTurn);
    // Med en extern uppskattning (fjädring, däck) räknas den lägsta av den och appens stela gräns
    const roll = rigid === null ? null : rollEst ? Math.min(rigid, rollEst.chosen * G) : rigid;
    return [25, 50, 100, 200].map((R) => curveLimit(R, { roadMu, rolloverAy: roll, cargoAy: cargoAy?.ay ?? null }));
  }, [rollover, roadMu, cargoAy, rollEst]);
  const brakeTestRun = () => {
    const newU = Object.fromEntries(slideForward(activeItemsRaw, activeSpace, activeSecuring, activeLashed));
    const moving = Object.entries(newU).filter(([id, u]) => Math.abs((activeItemsRaw.find((i) => i.id === id)?.u ?? u) - u) > 0.01).length;
    setCurveTest(null);
    setBrakeTest({ id: Date.now(), newU });
    setNotice(
      moving
        ? `Provbromsning 0,8 g${activeUnitMeta.parenSuffix}: ${moving} pall${moving > 1 ? 'ar' : ''} glider fram – de behöver lastsäkring framåt.`
        : `Provbromsning 0,8 g${activeUnitMeta.parenSuffix}: inga pallar glider (förstängda${activeLashed.size ? ', surrade' : ''} eller tillräcklig friktion).`,
      moving ? 'warn' : 'ok',
    );
  };
  /** Provsväng 0,5 g: kurvan väljs så att tröghetskraften trycker godset åt den sida där flest kollin saknar stöd. */
  const curveTestRun = (forced?: 'left' | 'right') => {
    const side: 'left' | 'right' = forced ?? (activeSecuring.needs.right > activeSecuring.needs.left ? 'right' : 'left');
    const newV = Object.fromEntries(slideSideways(activeItemsRaw, activeSpace, activeSecuring, side, activeLashed));
    const moving = Object.entries(newV).filter(([id, v]) => Math.abs((activeItemsRaw.find((i) => i.id === id)?.v ?? v) - v) > 0.01).length;
    setBrakeTest(null);
    setCurveTest({ id: Date.now(), side, newV });
    const turn = side === 'left' ? 'högerkurva' : 'vänsterkurva';
    const unitTag = effUnit !== 'truck' ? ` · ${activeUnitMeta.shortLabel}` : '';
    setNotice(
      moving
        ? `Provsväng 0,5 g (${turn}${unitTag}): ${moving} pall${moving > 1 ? 'ar' : ''} glider åt ${side === 'left' ? 'vänster' : 'höger'} – de behöver lastsäkring i sidled.`
        : `Provsväng 0,5 g (${turn}${unitTag}): inga pallar glider.`,
      moving ? 'warn' : 'ok',
    );
  };

  // ---------- Provkörning på gården & ruttläge (4-DOF chassi + tvåvägs lastfysik) ----------
  const buildTestDriveData = (driveId: number, routeMode = false, routeIdOverride?: RouteId) =>
    buildTestDriveSpec({
      driveId,
      vehicle,
      scenario,
      resolvedPowertrain,
      lifted: heavyOpts.lifted,
      roadMu,
      cargoMu: mu,
      securing,
      lashed,
      mission,
      missionExtras,
      ekipage,
      customTrailer: activeCustomTrailer,
      customSemis: activeCustomSemis,
      hctAnalysis,
      hctPremises: activeHctPremises,
      truckDoubleDeck,
      truckThermoWall,
      routeMode,
      routeIdOverride,
      selectedRouteId,
      routeEventsEnabled,
      routeSecuring: {
        frictionId: effSec.frictionId,
        body: effSec.body,
        lashOn: effSec.lashOn,
        stf_daN: effSec.stf,
        lc_daN: effSec.topLc ?? null,
        deformable: effSec.deformable,
        bar: barOpt,
        loop: !effSec.direct && effSec.loop ? { lc_daN: effSec.loopLc } : null,
        direct: effSec.direct ? { lc_daN: effSec.directLc ?? 2000 } : null,
        anchorLc_daN: effSec.anchorLc ?? null,
        thermoWall: truckThermoWall,
        doubleDeck: truckDoubleDeck,
      } satisfies RouteSecuringConfig,
      activeContract,
      fleetTreadDepth_mm: getVehicleMaintenance(careerRef.current.fleet, vehicle.registration).treadDepth_mm,
    });

  const careerRef = useRef(career);
  careerRef.current = career;
  const activeContractRef = useRef(activeContract);
  activeContractRef.current = activeContract;
  const selectRouteId = (id: RouteId) => {
    setSelectedRouteId(id);
    writeJson('stls.routeId.v1', id);
  };
  const toggleRouteEvents = (enabled: boolean) => {
    setRouteEventsEnabled(enabled);
    writeJson('stls.routeEvents.v1', enabled);
  };
  const commitCareer = (next: CareerState) => {
    careerRef.current = next;
    saveCareerState(next);
    setCareer(next);
  };
  const handleWorkshopService = (vehicleId: string, serviceId: WorkshopServiceId) => {
    const res = applyWorkshopService(careerRef.current.balance_kr, careerRef.current.fleet, vehicleId, serviceId);
    if (!res.ok) {
      sfx.error();
      setNotice(res.message, 'warn');
      return;
    }
    commitCareer({ ...careerRef.current, balance_kr: res.balance_kr, fleet: res.fleet });
    sfx.place();
    setNotice(res.message, 'ok');
  };
  const handleBuyUpgrade = (upgradeId: FleetUpgradeId) => {
    const res = purchaseFleetUpgrade(careerRef.current.balance_kr, careerRef.current.ownedUpgrades, upgradeId);
    if (!res.ok) {
      sfx.error();
      setNotice(res.message, 'warn');
      return;
    }
    commitCareer({ ...careerRef.current, balance_kr: res.balance_kr, ownedUpgrades: res.ownedUpgrades });
    sfx.success();
    setNotice(res.message, 'ok');
  };
  const handleChangeFuelBlend = (vehicleId: string, blend: FuelBlendId) => {
    const nextFleet = setVehicleFuelBlend(careerRef.current.fleet, vehicleId, blend);
    commitCareer({ ...careerRef.current, fleet: nextFleet });
  };
  const handleRefreshContracts = () => {
    commitCareer({ ...careerRef.current, contractBoardSeed: careerRef.current.contractBoardSeed + 1 });
  };
  const acceptContract = (contract: FreightContract) => {
    setGame({ kind: 'free' });
    setDepart(null);
    setTestDrive(null);
    setForkliftMode('off');
    setMenu(null);
    setActiveUnit('truck');
    selectRouteId(contract.routeId);
    setRoad(contract.road);
    writeJson('stls.road.v1', contract.road);
    setTimeOfDay(contract.timeOfDay);
    writeJson('stls.tod.v1', contract.timeOfDay);

    const truckItems = contractSpecsToItems(contract.cargo, `c-${contract.id}`);
    const trItems = contract.trailerCargo ? contractSpecsToItems(contract.trailerCargo, `ctr-${contract.id}`) : undefined;
    let hctItems: Record<string, CargoItem[]> | undefined;
    if (contract.hctUnitCargo) {
      hctItems = {};
      for (const [uid, specs] of Object.entries(contract.hctUnitCargo)) {
        hctItems[uid] = contractSpecsToItems(specs, `chct-${contract.id}-${uid}`);
      }
    }
    const nextScen: Scenario = {
      schemaVersion: 1,
      id: `contract-${contract.id}`,
      name: contract.title,
      vehicleId: contract.vehicleId,
      roadClass: contract.roadClass,
      liftedAxles: [],
      items: truckItems,
      ...(contract.trailerId ? { trailerId: contract.trailerId, trailerItems: trItems } : {}),
      ...(contract.hctPresetId ? { hctPresetId: contract.hctPresetId, hctUnitItems: hctItems } : {}),
      ...(contract.requireThermoWall
        ? { bodyEquip: { truck: { thermoWall: { enabled: true, u_m: 3.3, locked: true, frontZone: 'frozen', rearZone: 'chilled' } } } }
        : {}),
      notes: `${contract.customer}: ${contract.description}`,
      updatedAt: new Date().toISOString(),
    };
    dispatch({ type: 'load', scenario: nextScen });
    setActiveContract(contract);
    sfx.success();
    setNotice(
      `Kontrakt accepterat (${contract.customer}): lasta godset på kajen och tryck "Kör rutt" → ${getRouteById(contract.routeId).shortName}!`,
      'ok',
    );
  };
  const handleRouteCompleted = (
    report: RouteReport,
    extra?: { ecoCoach: EcoCoachReport; grossTon: number },
  ) => {
    const vehLabel = scenario.hctPresetId
      ? `${vehicle.registration} + ${HCT_PRESETS[scenario.hctPresetId].short}`
      : scenario.trailerId
        ? `${vehicle.registration} + ${activeCustomTrailer ? activeCustomTrailer.registration : TRAILER_PRESETS[scenario.trailerId].short}`
        : vehicle.registration;
    const maint = getVehicleMaintenance(careerRef.current.fleet, vehicle.registration);
    const curContract =
      !mission && activeContractRef.current?.routeId === report.routeId ? activeContractRef.current : null;
    const res = recordCompletedRoute(careerRef.current, report, {
      vehicleId: vehicle.registration,
      vehicleLabel: vehLabel,
      isHct: Boolean(scenario.hctPresetId),
      grossTon: extra?.grossTon,
      fuelBlend: maint.fuelBlend,
      contract: curContract,
      ecoScore: extra?.ecoCoach?.ecoScore ?? null,
    });
    commitCareer(res.next);
    if (curContract && report.passed) {
      setActiveContract(null);
    }
    return {
      economics: res.economics,
      contractEval: res.contractEval,
      wearSummary: { tyreWear_mm: res.tyreWear_mm, brakeWear_pct: res.brakeWear_pct },
      balance_kr: res.next.balance_kr,
      isNewBest: res.isNewBest,
      newlyUnlockedBadges: res.newlyUnlockedBadges,
    };
  };

  const ue5WebUi = isUe5WebUi();
  const handleRouteCompletedRef = useRef(handleRouteCompleted);
  handleRouteCompletedRef.current = handleRouteCompleted;

  // Synka aktuell lastkaj (fordon, kollin, axellyft, väglag, släp/HCT, kontrakt, däckskick & dygnsläge) till Unreal Engine 5.8
  useEffect(() => {
    if (!ue5WebUi) return;
    const ueTod = timeOfDay === 'evening' ? 'dusk' : timeOfDay;
    const fleetTread = getVehicleMaintenance(careerRef.current.fleet, vehicle.registration).treadDepth_mm;
    pushDockStateToUe5({
      vehicle,
      scenario,
      lifted: scenario.liftedAxles,
      roadSurface: road,
      cargoMu: mu,
      bodyStrength: effSec.body,
      customTrailer: activeCustomTrailer,
      customSemis: activeCustomSemis,
      hctPremises: activeHctPremises,
      routeSecuring: {
        frictionId: effSec.frictionId,
        body: effSec.body,
        lashOn: effSec.lashOn,
        stf_daN: effSec.stf,
        lc_daN: effSec.topLc ?? null,
        deformable: effSec.deformable,
        bar: barOpt,
        loop: !effSec.direct && effSec.loop ? { lc_daN: effSec.loopLc } : null,
        direct: effSec.direct ? { lc_daN: effSec.directLc ?? 2000 } : null,
        anchorLc_daN: effSec.anchorLc ?? null,
        thermoWall: truckThermoWall,
        doubleDeck: truckDoubleDeck,
      },
      activeContract,
      fleetTreadDepth_mm: fleetTread,
      timeOfDay: ueTod,
      onRouteCompleted: (report, extra) => {
        const res = handleRouteCompletedRef.current(report, extra);
        return {
          net_kr: res.economics.netProfit_kr,
          balance_kr: res.balance_kr,
          summaryExtra: res.contractEval
            ? res.contractEval.onTime && res.contractEval.fragileOk
              ? `Kontrakt uppfyllt (${res.contractEval.netAdjustment_kr >= 0 ? '+' : ''}${Math.round(res.contractEval.netAdjustment_kr).toLocaleString('sv-SE')} kr)`
              : `Kontrakt: ${res.contractEval.notes[0] ?? 'ej uppfyllt'}`
            : undefined,
        };
      },
      onCargoItemsChanged: (items) => {
        dispatch({ type: 'load', scenario: { ...scenario, items } });
      },
      onTimeOfDayChanged: (tod) => {
        const mapped: TimeOfDay = tod === 'dusk' ? 'evening' : tod;
        setTimeOfDay(mapped);
        writeJson('stls.tod.v1', mapped);
      },
    });
  }, [
    ue5WebUi,
    vehicle,
    scenario,
    road,
    mu,
    effSec,
    barOpt,
    activeCustomTrailer,
    activeCustomSemis,
    activeHctPremises,
    truckThermoWall,
    truckDoubleDeck,
    activeContract,
    timeOfDay,
  ]);

  const launchDrive = (routeMode: boolean, routeIdOverride?: RouteId) => {
    if (depart || testDrive) return;
    setForkliftMode('off');
    setMenu(null);
    if (effUnit !== 'truck') setActiveUnit('truck');
    const chosenRouteId = routeIdOverride ?? mission?.routeId ?? selectedRouteId;
    if (ue5WebUi && requestUe5StartDrive(routeMode, chosenRouteId)) {
      setSideOpen(false);
      return;
    }
    const chosenRoute = getRouteById(chosenRouteId);
    // Om spelaren i Fritt läge explicit startar Vinterfjället via ruttväljaren, ställ in snöväglag automatiskt om det var torrt
    if (routeMode && !mission && routeIdOverride === 'vinterfjall' && roadChoice === 'dry') {
      setRoad('snow');
      writeJson('stls.road.v1', 'snow');
    }
    const { spec, handling } = buildTestDriveData(Date.now(), routeMode, chosenRouteId);
    setTestDrive(spec);
    setSideOpen(false);
    if (!analysis.ok) {
      setNotice(
        'Varning: lastfallet är fysikaliskt orimligt (t.ex. lyfter framaxeln när tyngdpunkten hamnar bakom bakboggin) – bilen får inget styrgrepp. Flytta last eller axlar och prova igen.',
        'warn',
      );
      return;
    }
    setNotice(
      routeMode
        ? `Ruttläge "${chosenRoute.name}": ${ROAD[road].label.toLowerCase()} · AI-trafik aktiv${scenario.hctPresetId ? ` · ${HCT_PRESETS[scenario.hctPresetId].short}` : ''}. Följ vägskyltar, minikarta och händelser mot Stopp 1, kontrollplats och mål!`
        : `Provkörning (4-DOF): ${ROAD[road].label.toLowerCase()} · krängning ${handling.rollGradient_degPerG.toLocaleString('sv-SE', { maximumFractionDigits: 1 })} °/g · K_us ${handling.understeerGradient_degPerG.toLocaleString('sv-SE', { maximumFractionDigits: 1 })} °/g. Älgtest till vänster, gupp rakt fram, kurvcirkel & slalom till höger.`,
    );
  };
  const startTestDrive = () => launchDrive(Boolean(mission?.defaultRoute), mission?.routeId);
  const startRouteDrive = (routeIdOverride?: RouteId) => launchDrive(true, routeIdOverride);

  // Live-synk av körfysiken när spelaren justerar axlar i Axellabbet eller drivlina i Drivlinelabbet mitt under pågående Provkörning
  useEffect(() => {
    if (!testDrive || mission) return;
    setTestDrive((prev) => (prev ? buildTestDriveData(prev.id, Boolean(prev.routeMode), prev.routeId).spec : null));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scenario.chassisLab, scenario.powertrainLab]);
  const onDriveEvent = (e: 'cargo-left' | 'cargo-right' | 'cargo-forward' | 'tipped' | 'collision') => {
    if (e === 'tipped') {
      sfx.error();
      setNotice('Bilen välte! Krängningen passerade tippgränsen. R: börja om · Esc: avsluta.', 'error');
    } else if (e === 'collision') {
      setNotice('Krock – bilen stannade mot ett hinder.', 'warn');
    }
  };

  // ---------- Åtgärder (stöder aktiv enhet: dragbil eller släp) ----------
  const countMove = () => setGame((g) => (g.kind === 'mission' && !g.ended ? { ...g, moves: g.moves + 1 } : g));
  const countHint = () => setGame((g) => (g.kind === 'mission' && !g.ended ? { ...g, hints: g.hints + 1 } : g));
  const setItems = (next: CargoItem[], message: string) => {
    if (isHctUnit) dispatch({ type: 'setHctUnitItems', unitId: effUnit, items: next });
    else dispatch(effUnit === 'trailer' ? { type: 'setTrailerItems', items: next } : { type: 'setItems', items: next });
    setNotice(message);
  };
  const update = (id: string, patch: Partial<CargoItem>, move = true) => {
    if (isHctUnit) dispatch({ type: 'updateHctUnitItem', unitId: effUnit, id, patch });
    else dispatch(effUnit === 'trailer' ? { type: 'updateTrailerItem', id, patch } : { type: 'updateItem', id, patch });
    if (move) countMove();
  };
  const addActiveItem = (item: CargoItem) => {
    if (isHctUnit) dispatch({ type: 'addHctUnitItem', unitId: effUnit, item });
    else dispatch(effUnit === 'trailer' ? { type: 'addTrailerItem', item } : { type: 'addItem', item });
  };
  const removeActiveItem = (id: string) => {
    if (isHctUnit) dispatch({ type: 'removeHctUnitItem', unitId: effUnit, id });
    else dispatch(effUnit === 'trailer' ? { type: 'removeTrailerItem', id } : { type: 'removeItem', id });
  };
  const moveUnitTarget = useMemo<{ toUnit: string; buttonLabel: string; noticeLabel: string } | null>(() => {
    if (scenario.trailerId && ekipage) {
      return effUnit === 'truck'
        ? { toUnit: 'trailer', buttonLabel: 'Till släp', noticeLabel: 'släpets kaj (Kajport B)' }
        : { toUnit: 'truck', buttonLabel: 'Till dragbil', noticeLabel: 'dragbilens kaj (Kajport A)' };
    }
    if (hctAnalysis) {
      const loadable: Array<{ id: string; label: string }> = [
        ...(vehicle.category !== 'tractor' ? [{ id: 'truck', label: 'dragbil' }] : []),
        ...hctAnalysis.units.filter((u) => u.profile !== null).map((u) => ({ id: u.spec.id, label: u.spec.id })),
      ];
      if (loadable.length >= 2) {
        const curIdx = loadable.findIndex((u) => u.id === effUnit);
        if (curIdx >= 0) {
          const next = loadable[(curIdx + 1) % loadable.length]!;
          return {
            toUnit: next.id,
            buttonLabel: `Till ${next.label}`,
            noticeLabel: `${next.label}:s kaj`,
          };
        }
      }
    }
    return null;
  }, [scenario.trailerId, ekipage, effUnit, hctAnalysis, vehicle.category]);

  const moveItemOtherUnit = (id: string) => {
    if (!moveUnitTarget) return;
    dispatch({ type: 'moveItemAnyUnit', id, fromUnit: effUnit, toUnit: moveUnitTarget.toUnit });
    setNotice(`Kollit flyttat till ${moveUnitTarget.noticeLabel}.`);
  };
  /** Lossa till kajen – bara om kollit har fri väg till en öppning. */
  const unloadItem = (id: string) => {
    const it = activeItemsRaw.find((i) => i.id === id);
    if (!it || !it.loaded) return;
    if (activeAccessSides) {
      const r = canTakeOut(it, activeItemsRaw, activeSpace, activeAccessSides);
      if (!r.ok) {
        sfx.error();
        setNotice(`${it.name} kan inte tas ut – ${r.blockedBy.slice(0, 3).map((b) => b.name).join(', ')} står i vägen.`, 'warn');
        return;
      }
    }
    update(id, { loaded: false });
    sfx.lift();
  };

  const startMission = (id: string) => {
    const m = MISSIONS.find((x) => x.id === id)!;
    setPreview(null);
    setDepart(null);
    setTestDrive(null);
    setForkliftMode('off');
    setPrintOpen(false);
    setActiveUnit('truck');
    setPreviewUnloadStop(null);
    setSideTab((t) => (t === 'gods' ? 'status' : t));
    dispatch({ type: 'reset', scenario: missionScenario(m) });
    setGame({ kind: 'mission', id, elapsed: 0, runningSince: null, moves: 0, hints: 0, ended: false, score: null, weighing: null });
    setMenu(null);
    setNotice(null);
  };
  const toFree = () => {
    setPreview(null);
    setDepart(null);
    setTestDrive(null);
    setForkliftMode('off');
    setPrintOpen(false);
    setActiveUnit('truck');
    setPreviewUnloadStop(null);
    setFreeWeighing(null);
    if (game.kind !== 'free') dispatch({ type: 'reset', scenario: loadFreeScenario() });
    setGame({ kind: 'free' });
    setMenu(null);
    setNotice(null);
  };
  const runCurrentWeighing = (seed: number) => {
    if (scenario.hctPresetId && HCT_PRESETS[scenario.hctPresetId]) {
      const preset = HCT_PRESETS[scenario.hctPresetId];
      return weighHctCombination({
        tractor: vehicle,
        tractorItems: scenario.items,
        presetId: scenario.hctPresetId,
        unitItems: hctUnitItemsRaw,
        roadClass: scenario.roadClass,
        routeAllowance: preset.nominalTotalLength_m > 25.25 ? 'hct_345m' : 'public_road',
        lifted: scenario.liftedAxles,
        couplingPos_m: scenario.couplingPos_m ?? mission?.couplingPos_m ?? null,
        equipmentPremises: activeHctPremises,
        customSemis: activeCustomSemis,
        seed,
      });
    }
    if (scenario.trailerId && ekipage) {
      return weighEkipage({
        truck: vehicle,
        truckItems: scenario.items,
        trailerId: scenario.trailerId,
        trailerItems: trailerItemsRaw,
        roadClass: scenario.roadClass,
        lifted: scenario.liftedAxles,
        couplingPos_m: scenario.couplingPos_m ?? mission?.couplingPos_m ?? null,
        otherExtraLoads: missionExtras,
        trailerOverride: activeTrailerOverride,
        customTrailer: activeCustomTrailer,
        truckDoubleDeck,
        truckThermoWall,
        trailerDoubleDeck,
        trailerThermoWall,
        seed,
      });
    }
    const w = weigh(vehicle, scenario.items, heavyOpts, seed);
    if (!w) return null;
    return {
      weighing: w,
      tractorReadings: w.axles.map((a) => ({ id: a.id, kg: a.kg, lifted: a.lifted })),
      trainGrossKg: w.gross.kg,
    };
  };
  const finishMission = () => {
    if (game.kind !== 'mission' || game.ended || !mission || !mState) return;
    if (!mState.passed) {
      sfx.fail();
      const missing = mState.objectives.filter((o) => !o.done).map((o) => (o.detail ? `${o.text} (${o.detail})` : o.text));
      setNotice(`Inte klart än: ${missing.join('; ')}.`, 'warn');
      return;
    }
    setForkliftMode('off');
    if (effUnit !== 'truck') setActiveUnit('truck');
    const secs = seconds;
    // Kontrollvägning: verkligheten är ett stickprov inom fordonsdatans osäkerhet (nytt frö varje försök).
    const seed = (Date.now() ^ Math.floor(Math.random() * 0x7fffffff)) >>> 0;
    const res = runCurrentWeighing(seed);
    const mergedWeighing: Weighing | null = res?.weighing ?? null;
    const weighedOk = !!mergedWeighing && mergedWeighing.over.length === 0;
    const score: Score = weighedOk
      ? scoreMission(mission, { passed: true, margin: mState.margin, seconds: secs, moves: game.moves, hints: game.hints })
      : { total: 0, stars: 0, parts: [{ label: 'Överlast vid kontrollvägningen', points: 0 }] };
    setGame({ ...game, ended: true, elapsed: secs * 1000, runningSince: null, score, weighing: mergedWeighing });
    if (weighedOk) {
      const rec = recordResult(records, mission.id, score);
      setRecords(rec);
      writeJson(KEYS.missions, rec);
    }
    dispatch({ type: 'select', id: null });
    setDepart({
      readings: res?.tractorReadings ?? null,
      gross: res?.trainGrossKg ?? null,
    });
  };
  /** Fritt läge: kör till vågen (simulerad vägning med samma osäkerhetsmodell). */
  const weighFree = () => {
    const hasHctLoaded = Object.values(hctUnitItemsRaw).some((list) => list.some((i) => i.loaded));
    if (!scenario.items.some((i) => i.loaded) && !trailerItemsRaw.some((i) => i.loaded) && !hasHctLoaded)
      return setNotice('Lasta något på fordonet först.');
    setForkliftMode('off');
    if (effUnit !== 'truck') setActiveUnit('truck');
    const seed = (Date.now() ^ Math.floor(Math.random() * 0x7fffffff)) >>> 0;
    const res = runCurrentWeighing(seed);
    if (!res) return setNotice('Lastfallet kan inte vägas (fysikaliskt orimligt).');
    dispatch({ type: 'select', id: null });
    setFreeWeighing(res.weighing);
    setDepart({ readings: res.tractorReadings, gross: res.trainGrossKg });
  };
  const onDepartDone = () => {
    const w = game.kind === 'mission' ? game.weighing : freeWeighing;
    if (w && w.over.length === 0) sfx.success();
    else sfx.fail();
    setMenu(game.kind === 'mission' ? 'result' : 'weigh');
  };

  const activePlaceOpts = useMemo(
    () => ({ doubleDeck: activeDoubleDeck, thermoWall: activeThermoWall }),
    [activeDoubleDeck, activeThermoWall],
  );
  const bestFor = (it: CargoItem) => {
    const bestOpts =
      effUnit === 'trailer'
        ? {
            roadClass: scenario.roadClass,
            lifted: [] as string[],
            doubleDeck: trailerDoubleDeck,
            thermoWall: trailerThermoWall,
          }
        : heavyOpts;
    const p = bestPlacement(activeVehicle, activeItemsRaw, it.id, bestOpts, reachFilter(it));
    if (!p) return setNotice(activeAccessSides ? `${it.name} får inte plats – eller pallyften kommer inte fram. Lasta framifrån och bakåt.` : `${it.name} får inte plats på flaket.`);
    update(it.id, { u: p.u, v: p.v, rotated: p.rotated, loaded: true });
    if (mission) countHint();
    sfx.place();
    setNotice(
      p.allowed
        ? `${it.name} placerad där marginalen blir störst (${(p.margin * 100).toLocaleString('sv-SE', { maximumFractionDigits: 1 })} %).${mission ? ' Hjälp: −100 p.' : ''}`
        : `${it.name} placerad på minst dåliga plats – ingen plats klarar alla gränser.`,
    );
  };
  const frontFor = (it: CargoItem) => {
    const pos = findFree(it, activeItemsRaw, activeVehicle, reachFilter(it), activePlaceOpts);
    if (!pos) {
      sfx.error();
      return setNotice(activeAccessSides ? `${it.name} får inte plats där pallyften kommer fram.` : `${it.name} får inte plats på flaket.`);
    }
    update(it.id, { ...pos, loaded: true });
    sfx.place();
  };
  const rotateItem = (id: string) => {
    const it = activeItemsRaw.find((i) => i.id === id);
    if (!it) return;
    const r = rotate(it, activeItemsRaw, activeVehicle, activePlaceOpts);
    if (r) update(id, r);
    else {
      sfx.error();
      setNotice(`${it.name} kan inte roteras här – ingen plats.`);
    }
  };

  const updateVehicle = (p: VehicleProfile) => {
    if (p.powertrain?.engineBrake_kW !== vehicle.powertrain?.engineBrake_kW) {
      setDynAdj((d) => (d.rpm === null ? d : { ...d, rpm: null }));
    }
    replaceVehicle(p);
  };
  const createAndSelectVehicle = (p: VehicleProfile) => {
    importVehicle(p);
    if (game.kind !== 'free') {
      setNotice(`Sparade ${p.registration} (${p.make} ${p.model}) i fordonslistan. Byt till den i Fritt läge.`, 'ok');
      return;
    }
    const isTractor = p.category === 'tractor';
    const nextLab = scenario.chassisLab?.trailer ? { trailer: scenario.chassisLab.trailer } : undefined;
    const makeStarterSemi = (prefix: string) =>
      Array.from({ length: 18 }, (_, k) =>
        makePallet('EUR', 1000, 1.8 + Math.floor(k / 3) * 1.2, 0.05 + (k % 3) * 0.8, `${prefix} Pall ${k + 1}`),
      );
    dispatch({
      type: 'load',
      scenario: {
        ...scenario,
        vehicleId: p.id,
        liftedAxles: [],
        powertrainLab: undefined,
        ...(isTractor
          ? {
              roadClass: 'BK4',
              items: [],
              trailerId: null,
              customTrailerId: null,
              hctPresetId: 'adouble34',
              hctUnitItems: { S1: makeStarterSemi('S1'), S2: makeStarterSemi('S2') },
            }
          : {
              hctPresetId:
                scenario.hctPresetId && HCT_PRESETS[scenario.hctPresetId].requiredTractorCategory === 'tractor'
                  ? null
                  : scenario.hctPresetId,
            }),
        ...(nextLab ? { chassisLab: nextLab } : { chassisLab: undefined }),
      },
    });
    setActiveUnit('truck');
    setDynAdj((d) => (d.rpm === null ? d : { ...d, rpm: null }));
    setNotice(
      isTractor
        ? `Skapade och valde ${p.registration} (${p.make} ${p.model} ${p.axleConfiguration}) med 34,5 m A-dubbel HCT (BK4).`
        : `Skapade och valde egen fordonsprofil ${p.registration} (${p.make} ${p.model} ${p.axleConfiguration}).`,
      'ok',
    );
  };
  const handleDeleteVehicle = (vehicleId: string) => {
    const target = vehicles.find((v) => v.id === vehicleId);
    if (!deleteCustomVehicle(vehicleId)) return;
    if (scenario.vehicleId === vehicleId) {
      dispatch({
        type: 'load',
        scenario: {
          ...scenario,
          vehicleId: 'CMO123',
          liftedAxles: [],
          chassisLab: undefined,
          powertrainLab: undefined,
          hctPresetId:
            scenario.hctPresetId && HCT_PRESETS[scenario.hctPresetId].requiredTractorCategory === 'tractor'
              ? null
              : scenario.hctPresetId,
        },
      });
      setActiveUnit('truck');
      setDynAdj((d) => (d.rpm === null ? d : { ...d, rpm: null }));
    }
    setNotice(`Tog bort egen fordonsprofil ${target?.registration ?? vehicleId}. Växlade tillbaka till CMO123.`, 'info');
  };
  const handleAttachCustomTrailer = (ct: CustomTrailerProfile) => {
    if (game.kind !== 'free' || vehicle.category === 'tractor') {
      setNotice(`Sparade ${ct.registration} (${ct.make} ${ct.model}). Koppla den i Fritt läge med skåp-/flakbil.`, 'info');
      return;
    }
    dispatch({ type: 'setTrailer', trailerId: ct.basePreset, customTrailerId: ct.id });
    setActiveUnit('truck');
    setNotice(
      `Egen släpprofil kopplad vid Kajport B: ${ct.registration} (${ct.make} ${ct.model}). Växla enhet med Dragbil / ${ct.registration} (Kaj B).`,
      'ok',
    );
  };
  const handleCreateCustomTrailer = (ct: CustomTrailerProfile, attachNow: boolean) => {
    addCustomTrailer(ct);
    if (attachNow && game.kind === 'free' && vehicle.category !== 'tractor') {
      dispatch({ type: 'setTrailer', trailerId: ct.basePreset, customTrailerId: ct.id });
      setActiveUnit('truck');
      setNotice(
        `Skapade och kopplade eget släp ${ct.registration} (${ct.make} ${ct.model}) vid Kajport B.`,
        'ok',
      );
    } else {
      setNotice(`Sparade egen släpprofil ${ct.registration} (${ct.make} ${ct.model}).`, 'ok');
    }
  };
  const handleUpdateCustomTrailer = (ct: CustomTrailerProfile) => {
    if (!updateCustomTrailer(ct)) return;
    if (scenario.customTrailerId === ct.id && scenario.trailerId !== ct.basePreset) {
      dispatch({ type: 'setTrailer', trailerId: ct.basePreset, customTrailerId: ct.id });
    }
    setNotice(`Uppdaterade egen släpprofil ${ct.registration} (${ct.make} ${ct.model}).`, 'ok');
  };
  const handleDeleteCustomTrailer = (id: string) => {
    const target = customTrailers.find((t) => t.id === id);
    if (!deleteCustomTrailer(id)) return;
    if (scenario.customTrailerId === id) {
      dispatch({ type: 'setTrailer', trailerId: null, customTrailerId: null });
      setActiveUnit('truck');
    }
    setNotice(`Tog bort egen släpprofil ${target?.registration ?? id}.`, 'info');
  };
  const buildDefaultHctUnitItemsForSemi = (pid: HctPresetId, slotId: string, cs: CustomSemiProfile) => {
    const preset = HCT_PRESETS[pid];
    const defaultUnitItems: Record<string, CargoItem[]> = {};
    for (const u of preset.units) {
      if (u.boxLength_m <= 0) continue;
      const existing = scenario.hctUnitItems?.[u.id];
      if (existing && existing.length > 0) {
        defaultUnitItems[u.id] = existing;
      } else {
        const lenM = u.id === slotId ? cs.boxLength_mm / 1000 : u.boxLength_m;
        const count = lenM >= 12 ? 18 : 12;
        defaultUnitItems[u.id] = Array.from({ length: count }, (_, k) =>
          makePallet('EUR', 1000, 1.5 + Math.floor(k / 3) * 1.2, 0.05 + (k % 3) * 0.8, `${u.id} Pall ${k + 1}`),
        );
      }
    }
    return defaultUnitItems;
  };
  const handleAttachCustomSemi = (cs: CustomSemiProfile) => {
    if (game.kind !== 'free') {
      setNotice(`Sparade ${cs.registration} (${cs.make} ${cs.model}). Koppla den i Fritt läge.`, 'info');
      return;
    }
    if (cs.template === 'link_3ax' && vehicle.category !== 'tractor') {
      setNotice('B-dubbel link-påhängsvagn kräver en dragbil med vändskiva (t.ex. TYP6X4).', 'info');
      return;
    }
    const pid: HctPresetId =
      cs.template === 'link_3ax' ? 'bdouble32' : vehicle.category === 'tractor' ? 'semi136' : 'nordic27';
    const slotId = cs.template === 'link_3ax' ? 'L1' : 'S1';
    const unitItems = buildDefaultHctUnitItemsForSemi(pid, slotId, cs);
    dispatch({ type: 'setHctPreset', presetId: pid, customSemiIds: { [slotId]: cs.id }, unitItems });
    setActiveUnit(slotId);
    setNotice(
      `Egen påhängsvagn kopplad: ${cs.registration} (${cs.make} ${cs.model}) i ${HCT_PRESETS[pid].short}.`,
      'ok',
    );
  };
  const handleAttachCustomSemiToSlot = (slotId: string, cs: CustomSemiProfile) => {
    if (game.kind !== 'free' || !scenario.hctPresetId) return;
    dispatch({ type: 'setHctSlotSemi', slotId, semiId: cs.id });
    setActiveUnit(slotId);
    setNotice(`Satta ${cs.registration} (${cs.make} ${cs.model}) på enhetsplats ${slotId}.`, 'ok');
  };
  const handleCreateCustomSemi = (cs: CustomSemiProfile, attachNow: boolean) => {
    addCustomSemi(cs);
    if (attachNow && game.kind === 'free' && (cs.template !== 'link_3ax' || vehicle.category === 'tractor')) {
      const pid: HctPresetId =
        cs.template === 'link_3ax' ? 'bdouble32' : vehicle.category === 'tractor' ? 'semi136' : 'nordic27';
      const slotId = cs.template === 'link_3ax' ? 'L1' : 'S1';
      const unitItems = buildDefaultHctUnitItemsForSemi(pid, slotId, cs);
      dispatch({ type: 'setHctPreset', presetId: pid, customSemiIds: { [slotId]: cs.id }, unitItems });
      setActiveUnit(slotId);
      setNotice(
        `Skapade och kopplade egen påhängsvagn ${cs.registration} (${cs.make} ${cs.model}) i ${HCT_PRESETS[pid].short}.`,
        'ok',
      );
    } else {
      setNotice(`Sparade egen påhängsvagn ${cs.registration} (${cs.make} ${cs.model}).`, 'ok');
    }
  };
  const handleUpdateCustomSemi = (cs: CustomSemiProfile) => {
    if (!updateCustomSemi(cs)) return;
    setNotice(`Uppdaterade egen påhängsvagn ${cs.registration} (${cs.make} ${cs.model}).`, 'ok');
  };
  const handleDeleteCustomSemi = (id: string) => {
    const target = customSemis.find((s) => s.id === id);
    if (!deleteCustomSemi(id)) return;
    if (scenario.customSemiIds) {
      for (const [slot, sid] of Object.entries(scenario.customSemiIds)) {
        if (sid === id) {
          dispatch({ type: 'setHctSlotSemi', slotId: slot, semiId: null });
        }
      }
    }
    setNotice(`Tog bort egen påhängsvagn ${target?.registration ?? id}.`, 'info');
  };
  const handleExportFleetBackup = () => {
    const json = exportFleetBackupJson({
      appVersion: VERSION,
      vehicles,
      customTrailers,
      customSemis,
      customCargoPresets: cargoPresets,
      measurements,
      savedScenarios: saved,
    });
    const stamp = new Date().toISOString().slice(0, 10);
    const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `lastsimulator-akeribackup-${stamp}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    setNotice('Exporterade Åkeribackup (egna fordon, släp, påhängsvagnar, godsmallar, vågprotokoll & scenarier).', 'ok');
  };
  const handleImportFleetBackup = (jsonText: string) => {
    const parsed = parseFleetBackupJson(jsonText, {
      existingVehicles: vehicles,
      existingTrailers: customTrailers,
      existingSemis: customSemis,
    });
    if (!parsed.backup || parsed.errors.length > 0) {
      return { errors: parsed.errors };
    }
    const merged = mergeFleetBackup(
      { vehicles, customTrailers, customSemis, customCargoPresets: cargoPresets, measurements, savedScenarios: saved },
      parsed.backup,
      parsed.warnings,
    );
    applyBackupSlice(merged);
    replaceSavedScenarios(merged.nextSavedScenarios);
    const s = merged.summary;
    setNotice(
      `Åkeribackup importerad: +${s.addedVehicles} fordon, +${s.addedTrailers} släp, +${s.addedSemis} påhängsvagnar, +${s.addedCargoPresets} godsmallar, +${s.addedMeasurements} vågmätningar, +${s.addedScenarios} scenarier.`,
      'ok',
    );
    return { summary: s, errors: [] };
  };

  // Hel-ekipagefördelare (Auto-split): aktiv endast i fritt läge när ≥ 2 lastbara enheter är kopplade
  const trainOptimizeInput = useMemo<TrainOptimizeInput | null>(() => {
    if (mission) return null;
    if (scenario.trailerId && ekipage) {
      return {
        mode: 'ekipage',
        truck: vehicle,
        trailerId: scenario.trailerId,
        customTrailer: activeCustomTrailer,
        trailerOverride: activeTrailerOverride,
        truckItems: scenario.items,
        trailerItems: trailerItemsRaw,
        roadClass: scenario.roadClass,
        lifted: scenario.liftedAxles,
        couplingPos_m: scenario.couplingPos_m ?? null,
        otherExtraLoads: missionExtras,
        truckDoubleDeck,
        truckThermoWall,
        trailerDoubleDeck,
        trailerThermoWall,
      };
    }
    if (scenario.hctPresetId && hctAnalysis) {
      const loadableCount =
        (vehicle.category !== 'tractor' ? 1 : 0) + hctAnalysis.units.filter((u) => u.profile !== null).length;
      if (loadableCount < 2) return null;
      const preset = HCT_PRESETS[scenario.hctPresetId];
      return {
        mode: 'hct',
        tractor: vehicle,
        presetId: scenario.hctPresetId,
        customSemis: activeCustomSemis,
        tractorItems: scenario.items,
        hctUnitItems: hctUnitItemsRaw,
        roadClass: scenario.roadClass,
        lifted: scenario.liftedAxles,
        couplingPos_m: scenario.couplingPos_m ?? null,
        routeAllowance: preset.nominalTotalLength_m > 25.25 ? 'hct_345m' : 'public_road',
        equipmentPremises: activeHctPremises,
      };
    }
    return null;
  }, [
    mission,
    scenario.trailerId,
    scenario.hctPresetId,
    scenario.items,
    scenario.roadClass,
    scenario.liftedAxles,
    scenario.couplingPos_m,
    ekipage,
    hctAnalysis,
    vehicle,
    activeCustomTrailer,
    activeTrailerOverride,
    trailerItemsRaw,
    missionExtras,
    truckDoubleDeck,
    truckThermoWall,
    trailerDoubleDeck,
    trailerThermoWall,
    activeCustomSemis,
    hctUnitItemsRaw,
    activeHctPremises,
  ]);

  const orderExportEntries = useMemo(() => {
    const out: Array<{ item: CargoItem; unitTag?: string }> = [];
    const hasMulti = Boolean(ekipage || hctAnalysis);
    for (const item of scenario.items) {
      out.push({ item, ...(hasMulti ? { unitTag: 'truck' } : {}) });
    }
    if (ekipage) {
      for (const item of trailerItemsRaw) {
        out.push({ item, unitTag: 'trailer' });
      }
    }
    if (hctAnalysis) {
      for (const u of hctAnalysis.units) {
        if (!u.profile) continue;
        for (const item of hctUnitItemsRaw[u.spec.id] ?? []) {
          out.push({ item, unitTag: u.spec.id });
        }
      }
    }
    return out;
  }, [ekipage, hctAnalysis, scenario.items, trailerItemsRaw, hctUnitItemsRaw]);

  const handleApplyTrainSplit = (plan: TrainSplitPlan) => {
    const nextTruck = plan.unitItems.truck;
    const nextTrailer = plan.unitItems.trailer;
    const nextHct: Record<string, CargoItem[]> = {};
    for (const [uid, list] of Object.entries(plan.unitItems)) {
      if (uid !== 'truck' && uid !== 'trailer') nextHct[uid] = list;
    }
    dispatch({
      type: 'applyTrainSplit',
      ...(nextTruck !== undefined ? { truckItems: nextTruck } : {}),
      ...(nextTrailer !== undefined ? { trailerItems: nextTrailer } : {}),
      ...(Object.keys(nextHct).length > 0 ? { hctUnitItems: nextHct } : {}),
    });
    sfx.place();
    const s = plan.summary;
    const summaryTxt = s.unitSummaries.map((u) => `${u.label}: ${u.loadedCount} st (${kgs(u.payload_kg)})`).join(' · ');
    setNotice(
      `Hel-ekipagefördelning använd (${plan.title}): ${summaryTxt}. Tågbruttovikt ${kgs(s.trainGross_kg)}. Ångra med Ctrl+Z.`,
      s.weightsLegal && s.unplacedCount === 0 ? 'ok' : 'warn',
    );
  };

  const handleOrderImportToDock = (incoming: CargoItem[], replace: boolean) => {
    const kept = replace ? activeItemsRaw.filter((i) => i.loaded && i.fixed) : activeItemsRaw;
    const docked = incoming.map((i) => ({ ...i, loaded: false, u: 0, v: 0, w: 0 }));
    setItems(
      [...kept, ...docked],
      `Importerade ${docked.length} kollin (${kgs(docked.reduce((s, i) => s + i.mass, 0))}) till kajen.`,
    );
    sfx.place();
  };

  const handleOrderImportAndLoad = (incoming: CargoItem[], replace: boolean) => {
    let next = replace ? activeItemsRaw.filter((i) => i.loaded && i.fixed) : [...activeItemsRaw];
    let placed = 0;
    const acceptFn = activeAccessSides
      ? (it: CargoItem, its: CargoItem[], u: number, v: number) =>
          canReachPlace(it, u, v, its, activeSpace, activeAccessSides).ok
      : undefined;
    for (const it of incoming) {
      const cand: CargoItem = { ...it, loaded: false, u: 0, v: 0, w: 0 };
      const pos = findFree(
        cand,
        next,
        activeVehicle,
        acceptFn ? (u, v) => acceptFn(cand, next, u, v) : undefined,
        activePlaceOpts,
      );
      if (pos) {
        next = [...next, { ...cand, ...pos, loaded: true }];
        placed++;
      } else {
        next = [...next, cand];
      }
    }
    setItems(
      next,
      placed === incoming.length
        ? `Importerade och lastade ${placed} kollin på aktiv enhet.`
        : `Importerade ${incoming.length} kollin: ${placed} lastades, ${incoming.length - placed} står på kajen.`,
    );
    sfx.place();
  };
  const availableOrderUnits = useMemo(() => {
    const out: Array<{ id: string; label: string }> = [];
    if (vehicle.category !== 'tractor') {
      out.push({ id: 'truck', label: `${vehicle.registration} (Dragbil)` });
    }
    if (ekipage) {
      out.push({
        id: 'trailer',
        label: ekipage.isCustomTrailer ? `${ekipage.trailerProfile.registration} (Släp)` : `${ekipage.trailerProfile.model} (Släp)`,
      });
    }
    if (hctAnalysis) {
      for (const u of hctAnalysis.units) {
        if (u.profile) out.push({ id: u.spec.id, label: `${u.spec.id} – ${u.spec.label}` });
      }
    }
    return out;
  }, [vehicle, ekipage, hctAnalysis]);

  const handleOrderImportByUnitHints = (byUnit: Record<string, CargoItem[]>, replace: boolean) => {
    const placeOnUnit = (
      unitVehicle: VehicleProfile,
      existing: CargoItem[],
      incoming: CargoItem[],
      opts?: { doubleDeck?: typeof truckDoubleDeck; thermoWall?: typeof truckThermoWall },
    ) => {
      let next = replace ? existing.filter((i) => i.loaded && i.fixed) : [...existing];
      let placed = 0;
      for (const it of incoming) {
        const cand: CargoItem = { ...it, loaded: false, u: 0, v: 0, w: 0 };
        const pos = findFree(cand, next, unitVehicle, undefined, opts);
        if (pos) {
          next = [...next, { ...cand, ...pos, loaded: true }];
          placed++;
        } else {
          next = [...next, cand];
        }
      }
      return { next, placed };
    };

    let totalIncoming = 0;
    let totalPlaced = 0;
    let nextTruck: CargoItem[] | undefined;
    let nextTrailer: CargoItem[] | undefined;
    const nextHct: Record<string, CargoItem[]> = {};

    if (byUnit.truck !== undefined && vehicle.category !== 'tractor') {
      totalIncoming += byUnit.truck.length;
      const r = placeOnUnit(vehicle, scenario.items, byUnit.truck, { doubleDeck: truckDoubleDeck, thermoWall: truckThermoWall });
      nextTruck = r.next;
      totalPlaced += r.placed;
    }
    if (byUnit.trailer !== undefined && ekipage) {
      totalIncoming += byUnit.trailer.length;
      const r = placeOnUnit(ekipage.trailerProfile, trailerItemsRaw, byUnit.trailer, {
        doubleDeck: trailerDoubleDeck,
        thermoWall: trailerThermoWall,
      });
      nextTrailer = r.next;
      totalPlaced += r.placed;
    }
    if (hctAnalysis) {
      for (const u of hctAnalysis.units) {
        if (!u.profile || byUnit[u.spec.id] === undefined) continue;
        const inc = byUnit[u.spec.id]!;
        totalIncoming += inc.length;
        const r = placeOnUnit(u.profile, hctUnitItemsRaw[u.spec.id] ?? [], inc);
        nextHct[u.spec.id] = r.next;
        totalPlaced += r.placed;
      }
    }

    dispatch({
      type: 'applyTrainSplit',
      ...(nextTruck !== undefined ? { truckItems: nextTruck } : {}),
      ...(nextTrailer !== undefined ? { trailerItems: nextTrailer } : {}),
      ...(Object.keys(nextHct).length > 0 ? { hctUnitItems: nextHct } : {}),
    });
    sfx.place();
    setNotice(
      totalPlaced === totalIncoming
        ? `Importerade och lastade ${totalPlaced} kollin enligt Enhet-kolumnen. Ångra med Ctrl+Z.`
        : `Importerade ${totalIncoming} kollin enligt Enhet-kolumnen: ${totalPlaced} lastades, ${totalIncoming - totalPlaced} på kajen.`,
      totalPlaced === totalIncoming ? 'ok' : 'warn',
    );
  };

  const saveScenario = (raw: string) => {
    const entry = saveScenarioEntry(scenario, raw);
    if (!entry) return;
    setSaveName(null);
    setNotice(`Sparat: ${entry.name}`, 'ok');
    dispatch({ type: 'setName', name: entry.name });
  };
  const buildCurrentReportText = () =>
    formatLoadReport({
      version: VERSION,
      scenarioName: scenario.name,
      vehicle,
      roadClass: scenario.roadClass,
      lifted: scenario.liftedAxles,
      items: scenario.items,
      analysis: analyze(vehicle, scenario.items, { ...heavyOpts, samples: 200 }),
      securing,
      lashing,
      stf_daN: effSec.stf,
      directLc_daN: effSec.direct ? (effSec.directLc ?? 2000) : null,
      needsFrictionCertificate: frictionOption(effSec.frictionId).needsCertificate,
      unload,
      trainUnload,
      trailerSecuring: trailerSecuringSummary,
      hctUnitSecurings: hctUnitSecurings ?? undefined,
      ekipage,
      trailerItems: trailerItemsRaw,
      hctAnalysis,
      hctUnitItems: hctUnitItemsRaw,
    });
  const toggleFullscreen = () => {
    const doc = document as Document & { webkitFullscreenElement?: Element | null; webkitExitFullscreen?: () => Promise<void> | void };
    const el = document.documentElement as HTMLElement & { webkitRequestFullscreen?: () => Promise<void> | void };
    const fail = () =>
      setNotice(
        /iPad|iPhone|Macintosh/i.test(navigator.userAgent) && navigator.maxTouchPoints > 1
          ? 'På iPad: välj Dela → Lägg till på hemskärmen i Safari för äkta helskärm.'
          : 'Helskärm stöds inte här – tryck F11.',
      );
    try {
      if (document.fullscreenElement || doc.webkitFullscreenElement) {
        const p = document.exitFullscreen ? document.exitFullscreen() : doc.webkitExitFullscreen?.();
        if (p && typeof (p as Promise<void>).catch === 'function') (p as Promise<void>).catch(fail);
      } else if (el.requestFullscreen) {
        el.requestFullscreen().catch(fail);
      } else if (el.webkitRequestFullscreen) {
        const p = el.webkitRequestFullscreen();
        if (p && typeof (p as Promise<void>).catch === 'function') (p as Promise<void>).catch(fail);
      } else fail();
    } catch {
      fail();
    }
  };

  // ---------- Globala kortkommandon ----------
  useKeyboardShortcuts({
    hist,
    scenario,
    vehicle: activeVehicle,
    activeItemsRaw,
    activePlaceOpts,
    effUnit,
    menu,
    mission,
    testDrive,
    forkliftMode,
    printOpen,
    depart,
    timeOfDay,
    road,
    saveName,
    dispatch,
    setMenu,
    setPrintOpen,
    setForkliftMode,
    setTimeOfDay,
    setRoad,
    setSaveName,
    setDepart,
    clearFreeWeighing: () => setFreeWeighing(null),
    setSideOpen,
    setShowSecuring,
    startTestDrive,
    finishMission,
    curveTestRun,
    unloadItem,
    rotateItem,
    bestFor,
    frontFor,
    update,
    setNotice,
  });

  const inMission = !!mission;
  const ended = game.kind === 'mission' && game.ended;
  const liftLocked = !!mission?.liftLocked || ended;

  const handleAxle3dDrag = (
    ev: { kind: 'axle'; axleId: string; target_mm: number } | { kind: 'group'; groupId: string; targetCenter_mm: number },
    replace: boolean,
  ) => {
    if (mission) return;
    if (effUnit === 'truck') {
      const curOv = scenario.chassisLab?.truck;
      if (ev.kind === 'axle') {
        dispatch({ type: 'setTruckChassis', override: moveTruckAxle(baseVehicle, curOv, ev.axleId, ev.target_mm), replace });
      } else {
        const g = baseVehicle.groups.find((x) => x.id === ev.groupId);
        if (!g) return;
        const members = g.axleIds.map((id) => baseVehicle.axles.find((a) => a.id === id)!).filter(Boolean);
        const xs = members.map((m) => m.position_mm);
        const baseCenter = Math.round((Math.min(...xs) + Math.max(...xs)) / 2);
        dispatch({
          type: 'setTruckChassis',
          override: moveTruckGroupToDelta(baseVehicle, curOv, ev.groupId, ev.targetCenter_mm - baseCenter),
          replace,
        });
      }
      return;
    }
    if (effUnit === 'trailer' && scenario.trailerId) {
      const tid = scenario.trailerId;
      const curTrOv = scenario.chassisLab?.trailer?.[tid];
      const baseLay = trailerAxleLayout(tid, null, activeCustomTrailer);
      const curLay = trailerAxleLayout(tid, curTrOv, activeCustomTrailer);
      const origin = baseLay.origin_m;
      const isFull = (baseTrailerSpec ?? TRAILER_PRESETS[tid]).kind === 'full_trailer';
      if (ev.kind === 'group') {
        const xFromHitch = origin + ev.targetCenter_mm / 1000;
        if (!isFull) {
          dispatch({
            type: 'setTrailerChassis',
            trailerId: tid,
            override: pruneTrailerOverride(tid, { ...curTrOv, hitchToAxle_m: xFromHitch }, baseTrailerSpec),
            replace,
          });
        } else if (ev.groupId === 'dolly') {
          dispatch({
            type: 'setTrailerChassis',
            trailerId: tid,
            override: pruneTrailerOverride(tid, { ...curTrOv, dollyHitchToAxle_m: xFromHitch }, baseTrailerSpec),
            replace,
          });
        } else {
          dispatch({
            type: 'setTrailerChassis',
            trailerId: tid,
            override: pruneTrailerOverride(tid, { ...curTrOv, rearAxleCenter_m: xFromHitch }, baseTrailerSpec),
            replace,
          });
        }
      } else {
        // Enskild släpaxel: justera både gruppcentrum och inbördes spridning så hjulet följer pekaren direkt
        const xNew = origin + ev.target_mm / 1000;
        const entry = curLay.axles.find((a) => a.id === ev.axleId);
        if (!entry) return;
        const peers = curLay.axles.filter((a) => a.group === entry.group && !a.coupling);
        if (peers.length === 2) {
          const other = peers.find((a) => a.id !== entry.id)!;
          const newCenter = (xNew + other.xFromHitch) / 2;
          const newSpread = Math.abs(xNew - other.xFromHitch);
          const patch = !isFull
            ? { ...curTrOv, hitchToAxle_m: newCenter, bogieSpread_m: newSpread }
            : entry.group === 'front'
              ? { ...curTrOv, dollyHitchToAxle_m: newCenter, bogieSpread_m: newSpread }
              : { ...curTrOv, rearAxleCenter_m: newCenter, bogieSpread_m: newSpread };
          dispatch({ type: 'setTrailerChassis', trailerId: tid, override: pruneTrailerOverride(tid, patch, baseTrailerSpec), replace });
        } else if (peers.length === 3) {
          const mid = peers[1]!;
          if (entry.id === mid.id) {
            dispatch({
              type: 'setTrailerChassis',
              trailerId: tid,
              override: pruneTrailerOverride(tid, { ...curTrOv, rearAxleCenter_m: xNew }, baseTrailerSpec),
              replace,
            });
          } else {
            const newSpread = Math.abs(xNew - mid.xFromHitch);
            dispatch({
              type: 'setTrailerChassis',
              trailerId: tid,
              override: pruneTrailerOverride(tid, { ...curTrOv, bogieSpread_m: newSpread }, baseTrailerSpec),
              replace,
            });
          }
        }
      }
    }
  };

  return (
    <div className={`game3d${ue5WebUi ? ' ue5-webui' : ''}`}>
      {!ue5WebUi && (
        <Suspense fallback={<div className="loading3d">Laddar 3D…</div>}>
          <Scene3D
          key={quality}
          quality={quality}
          vehicle={activeVehicle}
          items={previewUnloadStop !== null ? activeItems : activeItemsRaw}
          preview={preview}
          selectedId={hist.selectedId}
          analysis={activeAnalysis}
          roadClass={scenario.roadClass}
          lifted={activeLifted}
          extraLoads={effUnit === 'truck' ? heavyOpts.extraLoads : activeHctExtraLoads}
          couplingBounds={activeCouplingBounds}
          doubleDeck={activeDoubleDeck}
          activeDeckLevel={activeDeckLevel}
          thermoWall={activeThermoWall}
          ecasOffset_mm={ecasOffsetMm}
          onEcasOffsetChange={mission ? undefined : (mm) => dispatch({ type: 'setEcasOffset', offset_mm: mm, replace: true })}
          sideWallOpen={!mission && sideWallOpen}
          onToggleSideWall={mission ? undefined : () => setSideWallOpen((s) => !s)}
          access={activeAccessSides}
          depart={depart}
          securing={showSecuring ? activeSecuring : null}
          lashing={effSec.lashOn ? activeLashing : null}
          showLashing3d={showSecuring}
          bar={activeSecuring.bar ? { u: activeSecuring.bar.u, count: effSec.barCount } : null}
          lashed={activeLashed}
          brakeTest={brakeTest}
          curveTest={curveTest}
          road={road}
          keysEnabled={menu === null && !depart && !testDrive && forkliftMode === 'off' && !printOpen}
          testDrive={testDrive}
          timeOfDay={timeOfDay}
          cameraSettings={cameraSettings}
          onOpenCameraSettings={() => setMenu('info')}
          showPerfHud={showPerfHud}
          wetReflections={wetReflections}
          onPerfSnapshot={menu === 'info' ? setPerfSnap : undefined}
          companion={companion}
          axleLabMode={!mission && sideOpen && sideTab === 'axlar'}
          chassisLab={mission ? undefined : scenario.chassisLab}
          chassisLabModified={chassisLabModified}
          onAxle3dDrag={mission ? undefined : handleAxle3dDrag}
          renderDriveLab={
            mission
              ? undefined
              : (liveTrId) => {
                  const effTrId: LoadableTrailerKey | null = liveTrId !== 'none' ? liveTrId : (scenario.trailerId ?? null);
                  return (
                    <AxleLabPanel
                      compact
                      baseTruck={baseVehicle}
                      truck={vehicle}
                      truckItems={scenario.items}
                      truckAnalysis={analysis}
                      roadClass={scenario.roadClass}
                      lifted={scenario.liftedAxles}
                      roadMu={roadMu}
                      truckOverride={scenario.chassisLab?.truck}
                      onChangeTruck={(ov, rep) => dispatch({ type: 'setTruckChassis', override: ov, replace: rep })}
                      trailerId={effTrId}
                      customTrailer={effTrId && activeCustomTrailer?.basePreset === effTrId ? activeCustomTrailer : null}
                      trailerOverride={effTrId ? scenario.chassisLab?.trailer?.[effTrId] : undefined}
                      onChangeTrailer={(tid, ov, rep) =>
                        dispatch({ type: 'setTrailerChassis', trailerId: tid, override: ov, replace: rep })
                      }
                      couplingLoad_kg={ekipage && ekipage.trailerId === effTrId ? ekipage.couplingLoad_kg : null}
                      onResetAll={() => dispatch({ type: 'resetChassisLab', scope: 'all' })}
                    />
                  );
                }
          }
          onSelectUnit={(u) => {
            setPreview(null);
            dispatch({ type: 'select', id: null });
            setActiveUnit(u);
          }}
          forkliftMode={forkliftMode}
          onForkliftMode={(m) => {
            setForkliftMode(m);
            if (m === 'off') setNotice('Truckläget avslutat.');
          }}
          onForkliftCommit={(id, patch) => update(id, patch, true)}
          onDriveEvent={onDriveEvent}
          onRouteCompleted={handleRouteCompleted}
          onOpenCareer={() => {
            setTestDrive(null);
            setCareerTab('logbook');
            setMenu('career');
          }}
          onDriveEnd={() => {
            setTestDrive(null);
            setNotice('Provkörningen avslutad – bilen står vid kajen igen.');
          }}
          onSelect={(id) => dispatch({ type: 'select', id })}
          onPreview={(id, u, v, w) => setPreview({ id, u, v, w })}
          onCommit={(id, u, v, w) => {
            setPreview(null);
            const it = activeItemsRaw.find((i) => i.id === id);
            if (!it) return;
            const nextW = w !== undefined ? w : it.w;
            if (!mission && effUnit === 'truck' && !it.loaded && !sideWallOpen && it.mass > 900) {
              const floorH = vehicle.cargoSpace.floorHeight_mm != null ? vehicle.cargoSpace.floorHeight_mm / 1000 : DEFAULT_FLOOR_HEIGHT_M;
              const dl = evaluateDockLevel(floorH, ecasOffsetMm, { referenceMass_kg: it.mass });
              if (dl.status === 'blocked') {
                sfx.error();
                setNotice(dl.warning ?? 'Kajbryggan lutar för brant – justera ECAS-höjden först.', 'warn');
                return;
              }
            }
            if (previewUnloadStop !== null) {
              const others = activeItemsRaw.filter((x) => x.id !== id);
              if (!canPlace({ ...it, w: nextW }, u, v, others, activeSpace, it.rotated, { doubleDeck: activeDoubleDeck, thermoWall: activeThermoWall })) {
                sfx.error();
                setNotice('Platsen upptas vid avgång av gods från ett tidigare stopp – klicka "Återgå till Avgång" för att flytta bägge.', 'warn');
                return;
              }
            }
            if (it.u !== u || it.v !== v || Math.abs(it.w - nextW) > 1e-4 || !it.loaded) {
              update(id, { u, v, w: nextW, loaded: true });
            }
          }}
          onUnload={(id) => {
            setPreview(null);
            unloadItem(id);
          }}
          onCancel={() => setPreview(null)}
          onRotate={rotateItem}
          onBlocked={(msg) => {
            sfx.error();
            setNotice(msg, 'warn');
          }}
          onDepartDone={onDepartDone}
          camSlot={camSlot}
        />
      </Suspense>
      )}

      <div className={`hud ${mission ? 'has-left' : ''}`}>
        <div className="hud-top">
          <TopBar
            version={VERSION}
            mission={mission}
            missionIndex={missionIndex}
            inMission={inMission}
            ended={ended}
            liftLocked={liftLocked}
            testDrive={testDrive}
            depart={depart}
            forkliftMode={forkliftMode}
            vehicle={vehicle}
            vehicles={vehicles}
            customTrailers={customTrailers}
            customSemis={customSemis}
            scenario={scenario}
            accessMode={accessMode}
            setAccessMode={setAccessMode}
            effUnit={effUnit}
            ekipage={ekipage}
            hctAnalysis={hctAnalysis}
            liftable={liftable}
            powertrainLabModified={powertrainLabModified}
            chassisLabModified={chassisLabModified}
            canUndo={hist.past.length > 0}
            canRedo={hist.future.length > 0}
            selectedRouteId={selectedRouteId}
            career={career}
            saved={saved}
            road={road}
            timeOfDay={timeOfDay}
            muted={muted}
            fileRef={fileRef}
            onOpenMenu={(m) => {
              if (m === 'veh') setVehTab('card');
              setMenu(m);
            }}
            onOpenTrailerProfiles={() => {
              setVehTrailerSection('drawbar');
              setVehTab('trailers');
              setMenu('veh');
            }}
            onOpenSemiProfiles={() => {
              setVehTrailerSection('semi');
              setVehTab('trailers');
              setMenu('veh');
            }}
            onOpenCareer={(tab) => {
              setCareerTab(tab);
              setMenu('career');
            }}
            onLoadScenario={(s) => dispatch({ type: 'load', scenario: s })}
            onSetRoadClass={(rc) => dispatch({ type: 'setRoadClass', roadClass: rc })}
            onSetHctPreset={(pid, unitItems, customSemiIds) =>
              dispatch({ type: 'setHctPreset', presetId: pid, unitItems, customSemiIds })
            }
            onSetTrailer={(val, cid) => dispatch({ type: 'setTrailer', trailerId: val, customTrailerId: cid ?? null })}
            onSelectUnit={(u) => {
              setPreview(null);
              dispatch({ type: 'select', id: null });
              setActiveUnit(u);
            }}
            onToggleLift={(axleId) => {
              dispatch({ type: 'toggleLift', axleId });
              countMove();
            }}
            onUndo={() => dispatch({ type: 'undo' })}
            onRedo={() => dispatch({ type: 'redo' })}
            onSetForkliftMode={(m) => {
              if (ue5WebUi && requestUe5ToggleForklift(m !== 'off')) {
                setSideOpen(false);
                return;
              }
              setForkliftMode(m);
            }}
            onOpenPrint={() => setPrintOpen(true)}
            onStartTestDrive={startTestDrive}
            onStartRouteDrive={startRouteDrive}
            onLaunchYardDrive={() => launchDrive(false)}
            onSelectRouteId={selectRouteId}
            onWeighFree={weighFree}
            onBrakeTestRun={brakeTestRun}
            onCurveTestRun={() => curveTestRun()}
            onOpenSaveDialog={() => setSaveName(scenario.name)}
            onCopyReport={() => {
              const txt = buildCurrentReportText();
              navigator.clipboard?.writeText(txt).then(
                () => setNotice('Beräkningsbesked kopierat till urklipp.', 'ok'),
                () => setNotice('Kunde inte kopiera till urklipp – välj Exportera beräkningsbesked (.txt).', 'warn'),
              );
            }}
            onExportReportTxt={() => {
              const txt = buildCurrentReportText();
              const blob = new Blob([txt], { type: 'text/plain;charset=utf-8' });
              const url = URL.createObjectURL(blob);
              const a = document.createElement('a');
              a.href = url;
              a.download = `${scenario.name.replace(/[^\wåäöÅÄÖ-]+/g, '_')}_besked.txt`;
              a.click();
              setTimeout(() => URL.revokeObjectURL(url), 1000);
            }}
            onDeleteSaved={(x) => {
              deleteSavedScenario(x.id);
              setNotice(`Raderat: ${x.name}`);
            }}
            onEndTestDrive={() => {
              setTestDrive(null);
              setNotice('Provkörningen avslutad – bilen står vid kajen igen.');
            }}
            onCycleRoad={() => {
              if (mission?.road) {
                setNotice(`Väglaget är bestämt i uppdraget: ${ROAD[mission.road].label.toLowerCase()}.`);
                return;
              }
              const order: RoadSurface[] = ['dry', 'wet', 'snow', 'ice'];
              const next = order[(order.indexOf(road) + 1) % order.length]!;
              setRoad(next);
              setNotice(`Väglag: ${ROAD[next].label.toLowerCase()} (μ ≈ ${ROAD[next].mu.toLocaleString('sv-SE')}).`);
            }}
            onCycleTimeOfDay={() => {
              const order: TimeOfDay[] = ['day', 'evening', 'night'];
              const next = order[(order.indexOf(timeOfDay) + 1) % order.length]!;
              setTimeOfDay(next);
              if (ue5WebUi) {
                requestUe5SetTimeOfDay(next === 'evening' ? 'dusk' : next);
              }
              setNotice(`Tid på dygnet: ${({ day: 'dag', evening: 'kväll', night: 'natt' } as const)[next]}.`);
            }}
            onToggleMuted={() => {
              setMuted(!muted);
              setMutedState(!muted);
            }}
            onToggleFullscreen={toggleFullscreen}
            onImportScenarioFile={async (f) => {
              try {
                const res = parseImportedScenario(await f.text());
                if (!res.scenario) throw new Error(res.warnings[0] ?? 'Fel format');
                dispatch({ type: 'load', scenario: res.scenario });
                setNotice(
                  res.warnings.length
                    ? `Importerat: ${res.scenario.name} (${res.warnings.join(' ')})`
                    : `Importerat: ${res.scenario.name}`,
                  res.warnings.length ? 'warn' : 'ok',
                );
              } catch (err) {
                setNotice(`Kunde inte läsa filen: ${(err as Error).message}`, 'error');
              }
            }}
            setNotice={setNotice}
          />
          {!testDrive && (
            <LiveStrip
              analysis={activeAnalysis}
              risk={risk}
              utilization={activeUtil}
              ekipageInfo={
                ekipage
                  ? {
                      unitLabel: activeUnitMeta.shortLabel,
                      trainGross_kg: ekipage.combination.trainGross_kg,
                      couplingLoad_kg: ekipage.couplingLoad_kg,
                      couplingSymbol: 'S',
                      totalLdm: ekipage.totalLdm,
                      status: ekipage.combination.legal === 'over' || ekipage.combination.technical === 'over' ? 'over' : ekipage.combination.legal,
                    }
                  : hctAnalysis
                    ? {
                        unitLabel: activeUnitMeta.shortLabel,
                        trainGross_kg: hctAnalysis.multiCombination.trainGross_kg,
                        couplingLoad_kg: hctAnalysis.cascade.tractorCouplingLoad_kg,
                        couplingSymbol: vehicle.category === 'tractor' ? 'U' : 'S',
                        totalLdm: hctAnalysis.totalLdm,
                        status:
                          hctAnalysis.multiCombination.legal === 'over' ||
                          hctAnalysis.multiCombination.technical === 'over' ||
                          hctAnalysis.hct.status === 'over'
                            ? 'over'
                            : hctAnalysis.multiCombination.legal,
                      }
                    : null
              }
            />
          )}
          {previewUnloadStop !== null && !testDrive && (
            <div className="toast info" style={{ marginTop: 4 }}>
              <span>
                👁 Förhandsgranskar i 3D: <strong>Efter stopp {previewUnloadStop}</strong>
              </span>
              <button className="btn small" onClick={() => setPreviewUnloadStop(null)}>
                Återgå till Avgång
              </button>
            </div>
          )}
          {saveName !== null && (
            <form
              className="row panel savebar"
              onSubmit={(e) => {
                e.preventDefault();
                saveScenario(saveName);
              }}
            >
              <label className="field" style={{ flex: 1, minWidth: 0 }}>
                <span>Namn på lastscenariot</span>
                <input id="save-name" type="text" autoFocus value={saveName} onChange={(e) => setSaveName(e.target.value)} />
              </label>
              <button type="submit" className="btn primary" disabled={!saveName.trim()}>
                Spara
              </button>
              <button type="button" className="btn" onClick={() => setSaveName(null)}>
                Avbryt
              </button>
            </form>
          )}
          <Toasts toasts={toasts} onClose={(id) => setToasts((ts) => ts.filter((x) => x.id !== id))} />
        </div>

        {mission && mState && game.kind === 'mission' && !testDrive && (
          <aside className="hud-left">
            <MissionHud
              mission={mission}
              index={missionIndex}
              state={mState}
              seconds={seconds}
              moves={game.moves}
              hints={game.hints}
              risk={risk}
              coach={coachTip(
                mission,
                mState,
                scenario.items.filter((i) => i.loaded).length +
                  (scenario.trailerId ? trailerItemsRaw.filter((i) => i.loaded).length : 0),
              )}
              busy={game.ended}
              onFinish={finishMission}
              onRestart={() => startMission(mission.id)}
            />
          </aside>
        )}

        <aside className={`hud-right ${sideOpen && !depart && !testDrive && forkliftMode === 'off' ? 'open' : 'closed'}`} hidden={!!depart || !!testDrive || forkliftMode !== 'off'}>
          <button className="btn side-toggle" onClick={() => setSideOpen(!sideOpen)} title="Detaljpanel (D)" aria-expanded={sideOpen}>
            {sideOpen ? 'Dölj ▸' : '◂ Detaljer'}
          </button>
          {sideOpen && (
            <div className="side-panel">
              <div className="side-tabs" role="tablist" aria-label="Detaljer">
                {(
                  [
                    ['status', 'Status', 'check'],
                    ['axlar', 'Axlar', 'axle'],
                    ['sakring', 'Säkring', 'strap'],
                    ['dynamik', 'Dynamik', 'gauge'],
                    ['lossning', 'Lossning', 'unload'],
                    ...(inMission ? [] : [['gods', 'Gods', 'list']]),
                    ['regler', 'Regler', 'info'],
                  ] as [SideTab, string, string][]
                ).map(([id, label, icon]) => {
                  const badge =
                    id === 'status'
                      ? statusColor(overallStatus(activeAnalysis.evaluation).status)
                      : id === 'axlar' && chassisLabModified
                        ? '#f59e0b'
                        : id === 'sakring' && activeSecuring.items.length && [...Object.values(activeSecuring.walls), ...activeSecuring.barriers].some((w) => w.ok === false)
                          ? statusColor('over')
                          : id === 'sakring' && activeSecuring.items.length && Object.values(activeSecuring.needs).some((n) => n > 0) && !(effSec.lashOn && activeLashing.total > 0)
                            ? statusColor('near')
                          : id === 'lossning' && activeUnload && activeUnload.problems.length
                            ? statusColor('over')
                            : null;
                  return (
                    <button key={id} role="tab" aria-selected={sideTab === id} className="side-tab" onClick={() => setSideTab(id)} title={label}>
                      <Icon name={icon} size={17} />
                      <span>{label}</span>
                      {badge && <i className="tab-dot" style={{ background: badge }} />}
                    </button>
                  );
                })}
              </div>
              <div className="side-scroll" role="tabpanel">
                {sideTab === 'status' && (
                  <>
                    <MissionCard
                      analysis={activeAnalysis}
                      remedy={!stale && !preview ? activeRemedy : null}
                      unload={activeUnload}
                      trainUnload={trainUnload}
                      risk={risk}
                      onApplyShift={(shift, text) => {
                        setItems(applyShift(activeItemsRaw, shift), text);
                        if (inMission) {
                          countHint();
                          setNotice(`${text} Hjälp: −100 p.`);
                        }
                      }}
                    />
                    <div className="panel">
                      <h2>Nyckeltal{activeUnitMeta.kpiSuffix}</h2>
                      <Kpis analysis={activeAnalysis} vehicle={activeVehicle} />
                    </div>
                    {!inMission && !isHctUnit && !(effUnit === 'truck' && vehicle.category === 'tractor') && (
                      <BodyEquipPanel
                        vehicle={activeVehicle}
                        items={activeItemsRaw}
                        unitLabel={effUnit === 'trailer' ? 'Släp' : 'Dragbil'}
                        doubleDeck={activeDoubleDeck}
                        activeDeckLevel={activeDeckLevel}
                        onActiveDeckLevel={setActiveDeckLevel}
                        onDoubleDeckChange={(cfg, rep) =>
                          dispatch({ type: 'setDoubleDeck', unit: effUnit === 'trailer' ? 'trailer' : 'truck', config: cfg ?? null, replace: rep })
                        }
                        thermoWall={activeThermoWall}
                        onThermoWallChange={(cfg, rep) =>
                          dispatch({ type: 'setThermoWall', unit: effUnit === 'trailer' ? 'trailer' : 'truck', config: cfg ?? null, replace: rep })
                        }
                        ecasOffset_mm={ecasOffsetMm}
                        onEcasChange={(mm, rep) => dispatch({ type: 'setEcasOffset', offset_mm: mm, replace: rep })}
                        sideWallOpen={sideWallOpen}
                        onToggleSideWall={() => {
                          setSideWallOpen((s) => !s);
                          sfx.doorSlide();
                        }}
                        showEcasAndSideWall={effUnit === 'truck'}
                      />
                    )}
                  </>
                )}
                {sideTab === 'axlar' && (
                  <div className="panel">
                    <h2>Axeltryck i detalj{activeUnitMeta.headingSuffix}</h2>
                    <AxleGauges analysis={activeAnalysis} vehicle={activeVehicle} />
                    {effUnit === 'truck' && liftInfo.map((l) => (
                      <div key={l.id} className="small muted" style={{ marginTop: 6 }}>
                        Om {l.id} {l.lifting ? 'lyfts' : 'sänks'}:{' '}
                        {l.delta
                          .filter((d) => Math.abs(d.d) > 0.5)
                          .map((d) => `${d.id} ${d.d > 0 ? '+' : '−'}${kgs(Math.abs(d.d))}`)
                          .join(', ')}
                        {l.legal === 'over' ? ' → ÖVERLAST' : ''}
                      </div>
                    ))}
                    <LoadComparisonCard
                      reference={compareRef}
                      current={currentLoadSnapshot}
                      onCapture={() => {
                        setCompareRef(currentLoadSnapshot);
                        setNotice(`Referensläge sparat (${currentLoadSnapshot.unitLabel}).`, 'info');
                      }}
                      onClear={() => setCompareRef(null)}
                    />
                    {activeVehicle.category !== 'tractor' && activeVehicle.cargoSpace.length_mm > 0 && (
                      <LoadCapacityChart
                        vehicle={activeVehicle}
                        items={activeDeferredItems}
                        options={activeCapacityOptions}
                        cargoCog={activeAnalysis.cargoCog}
                        thermoWall={activeThermoWall}
                      />
                    )}
                    <AxleLabPanel
                      baseTruck={baseVehicle}
                      truck={vehicle}
                      truckItems={scenario.items}
                      truckAnalysis={analysis}
                      roadClass={scenario.roadClass}
                      lifted={scenario.liftedAxles}
                      roadMu={roadMu}
                      truckOverride={scenario.chassisLab?.truck}
                      onChangeTruck={(ov, rep) => dispatch({ type: 'setTruckChassis', override: ov, replace: rep })}
                      trailerId={scenario.trailerId ?? null}
                      customTrailer={activeCustomTrailer}
                      trailerOverride={scenario.trailerId ? scenario.chassisLab?.trailer?.[scenario.trailerId] : undefined}
                      onChangeTrailer={(tid, ov, rep) =>
                        dispatch({ type: 'setTrailerChassis', trailerId: tid, override: ov, replace: rep })
                      }
                      couplingLoad_kg={ekipage ? ekipage.couplingLoad_kg : null}
                      onResetAll={() => {
                        dispatch({ type: 'resetChassisLab', scope: 'all' });
                        setNotice('Axlar återställda till originalchassi.', 'info');
                      }}
                      onStartTestDrive={!depart && !testDrive ? startTestDrive : undefined}
                      lockedMessage={
                        mission
                          ? 'Chassi- & axellabbet är avstängt i uppdrag så att alla spelar med fordonets originalchassi. Byt till Fritt läge för att flytta axlar fritt!'
                          : null
                      }
                      initialUnit={effUnit === 'trailer' ? 'trailer' : 'truck'}
                    />
                  </div>
                )}
                {sideTab === 'sakring' && (
                  <div className="panel">
                    <h2>Lastsäkring{activeUnitMeta.headingSuffix}</h2>
                    <SecuringPanel
                      result={activeSecuring}
                      plan={activeLashing}
                      settings={effSec}
                      lashed={activeLashed}
                      items={activeItemsRaw}
                      space={activeSpace}
                      dividerSpan={effUnit === 'truck' ? truckDividerSpan : effUnit === 'trailer' ? trailerDividerSpan : null}
                      dividerCapacity_daN={effUnit === 'truck' ? truckDividerCapacity : effUnit === 'trailer' ? trailerDividerCapacity : null}
                      deckHeight_m={
                        effUnit === 'truck' && truckDoubleDeck?.enabled
                          ? truckDoubleDeck.deckHeight_m
                          : effUnit === 'trailer' && trailerDoubleDeck?.enabled
                            ? trailerDoubleDeck.deckHeight_m
                            : null
                      }
                      trainSecuringUnits={trainSecuringUnits}
                      locked={
                        premise
                          ? `Uppdragets förutsättningar: EN 12642 kod ${premise.body}, STF ${premise.stf_daN} daN${premise.directLc_daN ? `, diagonalsurrning LC ${premise.directLc_daN} daN` : ''}, μ ${frictionOption(premise.frictionId).mu.toLocaleString('sv-SE')}, högst ${premise.maxStraps} band. Banden räknas som monterade enligt planen.`
                          : null
                      }
                      onSettings={(p) => setSecSettings((s) => ({ ...s, ...p }))}
                      show3d={showSecuring}
                      onShow3d={setShowSecuring}
                      onBrakeTest={brakeTestRun}
                      onCurveTest={() => curveTestRun()}
                      busy={!!depart}
                      payload={activePayload}
                      eurSlots={activeEurSlots}
                    />
                  </div>
                )}
                {sideTab === 'dynamik' && (
                  <div className="panel">
                    <h2>Fordonsdynamik</h2>
                    {vehicleDyn && <DynamicsPanel
                      analysis={analysis}
                      rollover={rollover}
                      braking={braking}
                      road={road}
                      onRoad={mission?.road ? () => setNotice(`Väglaget är bestämt i uppdraget: ${ROAD[mission.road!].label.toLowerCase()}.`) : setRoad}
                      traction={traction}
                      curves={curves}
                      stopping={stopping}
                      slope={slope}
                      onSlope={setSlope}
                      curveBraking={curveBraking}
                      combined={combined}
                      vehicleDyn={vehicleDyn}
                      onDynAdj={(p) => setDynAdj((d) => ({ ...d, ...p }))}
                      cargoAy={cargoAy}
                      cargoAx={cargoAx}
                    />}
                  </div>
                )}
                {sideTab === 'lossning' && (
                  <div className="panel">
                    <h2>Lossningsförlopp{activeUnitMeta.headingSuffix}</h2>
                    <UnloadingPanel
                      vehicle={activeVehicle}
                      plan={activeUnload}
                      trainPlan={trainUnload}
                      previewStop={previewUnloadStop}
                      onPreviewStop={setPreviewUnloadStop}
                      onAutoStops={() =>
                        setItems(
                          stopsByRowFromRear(activeItemsRaw),
                          'Stopp numrerade rad för rad: raden närmast bakdörren är stopp 1.',
                        )
                      }
                      onAutoStopsAll={
                        ekipage || hctAnalysis
                          ? () => {
                              if (ekipage) {
                                const numbered = autoNumberTrainStopsFromRear([
                                  { unitId: 'trailer', items: trailerItemsRaw },
                                  { unitId: 'truck', items: scenario.items },
                                ]);
                                dispatch({
                                  type: 'applyTrainSplit',
                                  truckItems: numbered.truck ?? scenario.items,
                                  trailerItems: numbered.trailer ?? trailerItemsRaw,
                                });
                                setNotice('Stopp numrerade bakifrån över hela ekipaget (släp först, sedan bil).', 'ok');
                              } else if (hctAnalysis) {
                                const loadableHct = hctAnalysis.units
                                  .filter((u) => u.spec.boxLength_m > 0)
                                  .map((u) => u.spec.id)
                                  .reverse();
                                const unitsBackToFront: { unitId: string; items: CargoItem[] }[] = loadableHct.map((uid) => ({
                                  unitId: uid,
                                  items: hctUnitItemsRaw[uid] ?? [],
                                }));
                                if (vehicle.category !== 'tractor') {
                                  unitsBackToFront.push({ unitId: 'truck', items: scenario.items });
                                }
                                const numbered = autoNumberTrainStopsFromRear(unitsBackToFront);
                                const nextHct: Record<string, CargoItem[]> = { ...hctUnitItemsRaw };
                                for (const uid of loadableHct) {
                                  if (numbered[uid]) nextHct[uid] = numbered[uid]!;
                                }
                                dispatch({
                                  type: 'applyTrainSplit',
                                  ...(vehicle.category !== 'tractor' && numbered.truck ? { truckItems: numbered.truck } : {}),
                                  hctUnitItems: nextHct,
                                });
                                setNotice('Stopp numrerade bakifrån över hela HCT-fordonståget.', 'ok');
                              }
                            }
                          : undefined
                      }
                    />
                  </div>
                )}
                {sideTab === 'gods' && !inMission && (
                  <div className="panel">
                    <h2>Godslista och snabbåtgärder{activeUnitMeta.parenSuffix}</h2>
                    <CargoPanel
                      vehicle={activeVehicle}
                      items={activeItemsRaw}
                      selectedId={hist.selectedId}
                      placeOpts={activePlaceOpts}
                      cargoPresets={cargoPresets}
                      onSaveCargoPreset={(cp) => {
                        addCargoPreset(cp);
                        setNotice(`Sparade egen godsmall "${cp.name}".`, 'ok');
                      }}
                      onUpdateCargoPreset={(cp) => {
                        if (updateCargoPreset(cp)) {
                          setNotice(`Uppdaterade godsmallen "${cp.name}".`, 'ok');
                        }
                      }}
                      onDeleteCargoPreset={(id) => {
                        const found = cargoPresets.find((x) => x.id === id);
                        if (deleteCargoPreset(id)) {
                          setNotice(`Tog bort godsmallen "${found?.name ?? id}".`, 'info');
                        }
                      }}
                      onOpenOrderImport={() => setMenu('order')}
                      onSelect={(id) => dispatch({ type: 'select', id })}
                      onUpdate={(id, patch) => update(id, patch, false)}
                      onAdd={addActiveItem}
                      onRemove={removeActiveItem}
                      onSetItems={setItems}
                    />
                  </div>
                )}
                {sideTab === 'regler' && (
                  <div className="panel">
                    <h2>Alla kontroller och källor{activeUnitMeta.parenSuffix}</h2>
                    {activeAnalysis.evaluation && <ChecksTable checks={activeAnalysis.evaluation.checks} />}
                    {(!inMission || ekipage || hctAnalysis) && (
                      <CombinationPanel
                        vehicle={vehicle}
                        analysis={analysis}
                        items={scenario.items}
                        roadClass={scenario.roadClass}
                        lifted={scenario.liftedAxles}
                        ekipage={ekipage}
                        hctAnalysis={hctAnalysis}
                      />
                    )}
                  </div>
                )}
                <div className="small muted disclaimer">Hjälpmedel för lastplanering. Ersätter inte vägning eller kontroll av tillåtna vikter.</div>
              </div>
            </div>
          )}
        </aside>

        <div className="hud-cams" ref={setCamSlot} hidden={!!testDrive || forkliftMode !== 'off'} />
        <div className="hud-bottom" hidden={!!testDrive || !!depart || forkliftMode !== 'off'}>
          {ended ? null : selected && selected.loaded ? (
            <SelectionBar
              key={selected.id}
              vehicle={activeVehicle}
              items={activeItemsRaw}
              item={selected}
              locked={inMission}
              onUpdate={(id, patch) => (patch.loaded === false ? unloadItem(id) : update(id, patch, patch.rotated !== undefined))}
              onAdd={addActiveItem}
              onRemove={removeActiveItem}
              onMoveUnit={moveUnitTarget && !inMission ? () => moveItemOtherUnit(selected.id) : undefined}
              moveUnitLabel={moveUnitTarget?.buttonLabel ?? 'Byt enhet'}
              doubleDeck={activeDoubleDeck}
              thermoWall={activeThermoWall}
              onClose={() => dispatch({ type: 'select', id: null })}
            />
          ) : selected && !selected.loaded ? (
            <DockSelection
              key={selected.id}
              item={selected}
              locked={inMission}
              onBest={() => bestFor(selected)}
              onFront={() => frontFor(selected)}
              onMass={(kg) => {
                const m = Math.max(0, Math.round(kg));
                const patch: Partial<CargoItem> = { mass: m };
                if (selected.kind === 'IBC') {
                  const fill = Math.max(0, Math.min(1, (m - 60) / 1000));
                  patch.liquidFill = fill;
                  patch.cogHeight = Math.round((0.15 + 0.5 * fill) * 100) / 100;
                }
                update(selected.id, patch, false);
              }}
              onPatch={(patch) => update(selected.id, patch, false)}
              onMoveUnit={moveUnitTarget && !inMission ? () => moveItemOtherUnit(selected.id) : undefined}
              moveUnitLabel={moveUnitTarget?.buttonLabel ?? 'Byt enhet'}
              onRemove={() => removeActiveItem(selected.id)}
              onClose={() => dispatch({ type: 'select', id: null })}
            />
          ) : (
            <div className="hintbar small">
              <span>
                {activeAccessSides ? 'Pallyften kör in bakifrån – lasta framifrån och bakåt. ' : ''}
                <kbd>Vänsterklick</kbd> dra pall · <kbd>Dubbelklick</kbd> rotera · <kbd>Y</kbd> Truckläge · <kbd>Ctrl+P</kbd> A4-lastblad ·{' '}
                <kbd>Tab</kbd> nästa pall på kajen
                {inMission ? (
                  <>
                    {' '}
                    · <kbd>Enter</kbd> kör iväg
                  </>
                ) : null}
              </span>
            </div>
          )}
          {!inMission && !depart && (
            <DockBar
              vehicle={activeVehicle}
              items={activeItemsRaw}
              onSetItems={setItems}
              placeOpts={activePlaceOpts}
              cargoPresets={cargoPresets}
              onOpenOrderImport={() => setMenu('order')}
              accept={activeAccessSides ? (it, its, u, v) => canReachPlace(it, u, v, its, activeSpace, activeAccessSides).ok : undefined}
            />
          )}
        </div>
      </div>

      <AppModals
        version={VERSION}
        menu={menu}
        setMenu={setMenu}
        vehTab={vehTab}
        records={records}
        mission={mission}
        missionIndex={missionIndex}
        missionResult={
          game.kind === 'mission' && game.score
            ? { score: game.score, elapsed: game.elapsed, moves: game.moves, weighing: game.weighing }
            : null
        }
        missionMargin={mState?.margin ?? null}
        onStartMission={startMission}
        onToFree={toFree}
        freeWeighing={freeWeighing}
        onCloseWeighing={() => {
          setMenu(null);
          setDepart(null);
          setFreeWeighing(null);
        }}
        effUnit={effUnit}
        activeVehicle={activeVehicle}
        activeItemsRaw={activeItemsRaw}
        activeLifted={activeLifted}
        activeDoubleDeck={activeDoubleDeck}
        activeThermoWall={activeThermoWall}
        truckExtraLoads={heavyOpts.extraLoads}
        onApplyOptimizedItems={setItems}
        trainOptimizeInput={trainOptimizeInput}
        onApplyTrainSplit={handleApplyTrainSplit}
        orderExportEntries={orderExportEntries}
        availableOrderUnits={availableOrderUnits}
        onOrderImportToDock={handleOrderImportToDock}
        onOrderImportAndLoad={handleOrderImportAndLoad}
        onOrderImportByUnitHints={handleOrderImportByUnitHints}
        baseVehicle={baseVehicle}
        vehicle={vehicle}
        vehicles={vehicles}
        customTrailers={customTrailers}
        customSemis={customSemis}
        cargoPresets={cargoPresets}
        vehTrailerSection={vehTrailerSection}
        scenario={scenario}
        analysis={analysis}
        resolvedPowertrain={resolvedPowertrain}
        chassisLabModified={chassisLabModified}
        activeTrailerOverride={activeTrailerOverride}
        ekipage={ekipage}
        hctAnalysis={hctAnalysis}
        hctUnitItems={hctUnitItemsRaw}
        roadMu={roadMu}
        measurements={measurements}
        depart={depart}
        testDrive={testDrive}
        onChangePowertrainLab={(ov, rep) => dispatch({ type: 'setPowertrainLab', override: ov, replace: rep })}
        onResetChassisLab={() => dispatch({ type: 'resetChassisLab', scope: 'all' })}
        onUpdateVehicle={updateVehicle}
        onImportVehicle={createAndSelectVehicle}
        onCreateVehicle={createAndSelectVehicle}
        onDeleteVehicle={handleDeleteVehicle}
        onResetVehicle={() => {
          const b = resetBuiltinVehicle(baseVehicle.id);
          if (b && b.powertrain?.engineBrake_kW !== vehicle.powertrain?.engineBrake_kW) {
            setDynAdj((d) => (d.rpm === null ? d : { ...d, rpm: null }));
          }
        }}
        onCreateCustomTrailer={handleCreateCustomTrailer}
        onUpdateCustomTrailer={handleUpdateCustomTrailer}
        onAttachCustomTrailer={handleAttachCustomTrailer}
        onDeleteCustomTrailer={handleDeleteCustomTrailer}
        onCreateCustomSemi={handleCreateCustomSemi}
        onUpdateCustomSemi={handleUpdateCustomSemi}
        onAttachCustomSemi={handleAttachCustomSemi}
        onAttachCustomSemiToSlot={handleAttachCustomSemiToSlot}
        onDeleteCustomSemi={handleDeleteCustomSemi}
        onAddMeasurement={addMeasurement}
        onImportMeasurements={importMeasurements}
        onRemoveMeasurement={removeMeasurement}
        onStartTestDrive={startTestDrive}
        savedScenarioCount={saved.length}
        onExportFleetBackup={handleExportFleetBackup}
        onImportFleetBackup={handleImportFleetBackup}
        quality={quality}
        setQuality={setQuality}
        timeOfDay={timeOfDay}
        setTimeOfDay={setTimeOfDay}
        showPerfHud={showPerfHud}
        setShowPerfHud={setShowPerfHud}
        wetReflections={wetReflections}
        setWetReflections={setWetReflections}
        perfSnap={perfSnap}
        cameraSettings={cameraSettings}
        updateCameraSettings={updateCameraSettings}
        resetCameraSettings={resetCameraSettings}
        activeContract={activeContract}
        onCancelContract={() => setActiveContract(null)}
        careerTab={careerTab}
        selectedRouteId={selectedRouteId}
        routeEventsEnabled={routeEventsEnabled}
        career={career}
        onSelectRoute={selectRouteId}
        onToggleRouteEvents={toggleRouteEvents}
        onStartRoute={(id) => startRouteDrive(id)}
        onAcceptContract={acceptContract}
        onRefreshContracts={handleRefreshContracts}
        onWorkshopService={handleWorkshopService}
        onBuyUpgrade={handleBuyUpgrade}
        onChangeFuelBlend={handleChangeFuelBlend}
        onResetCareer={() => {
          const fresh = resetCareerState();
          commitCareer(fresh);
          setActiveContract(null);
          setNotice('Åkerisaldo, flotta, certifikat och körjournal nollställda.', 'info');
        }}
        printOpen={printOpen}
        onClosePrint={() => setPrintOpen(false)}
        securing={securing}
        lashing={lashing}
        effSec={effSec}
        unload={unload}
        trainUnload={trainUnload}
        trailerSecuring={trailerSecuringSummary}
        hctUnitSecurings={hctUnitSecurings}
        trailerItemsRaw={trailerItemsRaw}
        truckDoubleDeck={truckDoubleDeck}
        truckThermoWall={truckThermoWall}
        trailerDoubleDeck={trailerDoubleDeck}
        trailerThermoWall={trailerThermoWall}
      />
    </div>
  );
}
