import { lazy, Suspense, useDeferredValue, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { analyze } from '../analysis';
import { canPlace } from '../cargo/collision';
import { deckUtilization } from '../cargo/ldm';
import { formatLoadReport } from '../report';
import {
  analyzeEkipage,
  analyzeHctCombination,
  LOADABLE_TRAILERS,
  trailerAxleLayout,
  weighEkipage,
  weighHctCombination,
  type LoadableTrailerId,
} from '../trailerUnit';
import { HCT_PRESETS, type HctPresetId } from '../physics/multiArticulation';
import { unloadingPlan } from '../unloading';
import { applyShift, shiftRemedy } from '../remedy';
import { stopsByRowFromRear } from '../cargo/bulk';
import type { Measurement } from '../calibration/calibration';
import {
  cargoSpaceOf,
  DEFAULT_FLOOR_HEIGHT_M,
  defaultScenarioCMO123,
  defaultScenarioFor,
  makePallet,
  sanitizeScenario,
  type RoadClass,
  type Scenario,
} from '../cargo/scenario';
import { seedMeasurementsCMO123 } from '../calibration/calibration';
import type { CargoItem } from '../cargo/types';
import { coachTip, MISSIONS, missionExtraLoads, missionScenario, missionState, recordResult, scoreMission, type MissionRecord, type Score } from '../game/missions';
import { getRouteById, ROUTE_LIST, type RouteId, type RouteReport, type RouteSecuringConfig } from '../game/route';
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
import { canReachPlace, canTakeOut, openSides, type AccessSide } from '../game/access';
import { weigh, type Weighing } from '../game/weighing';
import { CareerModal, type CareerTab } from './components/CareerModal';
import type { DepartPlan, Quality, TestDriveSpec, TimeOfDay } from './three/Scene3D';
import {
  DEFAULT_CAMERA_SETTINGS,
  loadCameraSettings,
  sanitizeCameraSettings,
  saveCameraSettings,
  type CameraSettings,
} from './three/cameraConfig';
import { downloadJson, initHistory, KEYS, readJson, reducer, writeJson } from '../state/store';
import { BUILTIN_PROFILES, cloneProfile, filterStorableVehicles, MANUAL_SOURCE, resolveStoredVehicles } from '../vehicles/registry';
import {
  applyTruckChassisOverride,
  hasAnyChassisOverride,
  moveTruckAxle,
  moveTruckGroupToDelta,
  pruneTrailerOverride,
  type LoadableTrailerKey,
} from '../vehicles/chassisLab';
import type { VehicleProfile } from '../vehicles/types';
import { AxleLabPanel } from './components/AxleLabPanel';
import { BodyEquipPanel } from './components/BodyEquipPanel';
import { bestPlacement } from '../placement';
import { thermoWallSpan } from '../cargo/thermoWall';
import { evaluateDockLevel } from '../physics/dockLeveling';
import { AdvancedVehicleModal } from './components/AdvancedVehicleModal';
import { UnloadingPanel } from './components/UnloadingPanel';
import { CargoPanel } from './components/CargoPanel';
import { kgs } from './components/format';
import { findFree, nudge, rotate } from './components/cargoActions';
import { InfoPanel } from './components/InfoPanel';
import { LiveStrip } from './components/LiveStrip';
import { SelectionBar } from './components/SelectionBar';
import { OptimizerPanel } from './components/OptimizerPanel';
import { AxleGauges, ChecksTable, Kpis } from './components/Results';
import { statusColor } from './components/format';
import { overallStatus } from './components/limits';
import { MissionCard } from './components/MissionCard';
import { DockBar, DockSelection } from './components/DockBar';
import { ControlsHelp, MissionHud, MissionSelect, Overlay, ResultDialog, WeighingReport } from './components/GameMenus';
import { Icon } from './components/Icon';
import { MenuButton, type MenuItem } from './components/MenuButton';
import { PrintLoadSheet } from './components/PrintLoadSheet';
import type { DriveCarParams } from '../physics/drive';
import { hasPowertrainOverride, resolvePowertrain } from '../physics/powertrain';
import type { ForkliftKind } from '../physics/forklift';
import { GpuNotice } from './components/GpuNotice';
import { gpuInfo, isDesktopApp } from './three/gpu';
import { CombinationPanel, DynamicsPanel, SecuringPanel, type SecuringSettings } from './components/PhysicsPanels';
import { frictionOption, securingAnalysis, slideForward, slideSideways } from '../physics/securing';
import { lashedIds, lashingPlan } from '../physics/lashing';
import {
  brakeLimit,
  brakingInCurve,
  cargoDirectionLimit,
  cargoForwardLimit,
  cargoLateralLimit,
  cruiseEnergyBudget,
  curveLimit,
  downhillAuxBrakeHold,
  downhillBrakePower,
  ROAD,
  roadWearEsal,
  stoppingDistance,
  tractionComparison,
  uphillBalanceSpeed,
  type RoadSurface,
} from '../physics/road';
import { euTurningCircle, turningScrub } from '../physics/turning';
import { computeHandlingMetrics } from '../physics/inertia';
import { analyzeBrakeCompatibility } from '../physics/pneumatics';
import { analyzeSlosh } from '../physics/slosh';
import { analyzeSuspension } from '../physics/suspension';
import { analyzeTrailerCombination, TRAILER_PRESETS } from '../physics/trailer';
import { analyzeBlowout, analyzeHydroplaning, analyzeSplitMu, computeTyreDeflection, parseTyreSize } from '../physics/tyres';
import { analyzeCrosswind } from '../physics/wind';
import { brakingLoads, combinedWheelLoads, rolloverThreshold, rolloverWithRoll, torsionalRolloverThreshold } from '../physics/stability';
import { G } from '../physics/units';
import { isMuted, setMuted, sfx } from './sound';

// 3D-scenen (three.js) laddas som egen del så att menyerna syns direkt.
const Scene3D = lazy(() => import('./three/Scene3D'));

const VERSION = '2.3.1';

type Menu = null | 'start' | 'opt' | 'veh' | 'info' | 'result' | 'weigh' | 'career';
/** Lastning i fritt läge: bakifrån med pallyft, bak + öppningsbar sida, eller fri placering (planering) */
type AccessMode = 'rear' | 'rearSide' | 'free';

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

/** Ladda fordon: inbyggda profiler + användarens sparade. Oförändrade inbyggda profiler sparas aldrig. */
function loadVehicles(): { vehicles: VehicleProfile[]; message: string | null } {
  const user = readJson<VehicleProfile[]>(KEYS.vehicles, []);
  const res = resolveStoredVehicles(Array.isArray(user) ? user : [], BUILTIN_PROFILES);
  if (res.shouldRewriteStorage) {
    writeJson(KEYS.vehicles, filterStorableVehicles(res.vehicles, BUILTIN_PROFILES));
  }
  return { vehicles: res.vehicles, message: res.messages.length ? res.messages.join(' ') : null };
}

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

const isField = (t: EventTarget | null) => t instanceof HTMLInputElement || t instanceof HTMLSelectElement || t instanceof HTMLTextAreaElement;

export function App() {
  const [initial] = useState(loadVehicles);
  const [vehicles, setVehicles] = useState<VehicleProfile[]>(initial.vehicles);
  // Engångsbyte av standardfordon till CMO123 (v0.5). Meddelas bara om det fanns ett tidigare scenario.
  const [switchedToCmo] = useState(() => {
    const done = readJson<string | null>(KEYS.defaultVehicle, null) === 'CMO123';
    if (!done) writeJson(KEYS.defaultVehicle, 'CMO123');
    return !done;
  });
  const [hadPrevious] = useState(() => readJson<Scenario | null>(KEYS.current, null) !== null);
  const validVehicleIds = useMemo(
    () => [...new Set(vehicles.flatMap((v) => [v.id, v.registration]))],
    [vehicles],
  );
  const freeScenario = (consumeMigration = false) => {
    if (consumeMigration && switchedToCmo) return defaultScenarioCMO123();
    const raw = readJson<unknown>(KEYS.current, null);
    if (!raw) return defaultScenarioCMO123();
    const res = sanitizeScenario(raw, { validVehicleIds, fallbackVehicleId: 'CMO123' });
    return res.scenario ?? defaultScenarioCMO123();
  };
  const [hist, dispatch] = useReducer(reducer, undefined, () => initHistory(freeScenario(true)));
  const [game, setGame] = useState<Game>({ kind: 'free' });
  const [menu, setMenu] = useState<Menu>('start');
  const [records, setRecords] = useState<Record<string, MissionRecord>>(() => readJson(KEYS.missions, {}));
  const [depart, setDepart] = useState<DepartPlan | null>(null);
  const [freeWeighing, setFreeWeighing] = useState<Weighing | null>(null);
  const [accessMode, setAccessMode] = useState<AccessMode>(() => readJson<AccessMode>('stls.access.v1', 'rear'));
  // Windows-appen på en speldator (eget grafikkort) startar på Ultra; annars Hög
  const [timeOfDay, setTimeOfDay] = useState<TimeOfDay>(() => readJson<TimeOfDay>('stls.tod.v1', 'day'));
  useEffect(() => void writeJson('stls.tod.v1', timeOfDay), [timeOfDay]);
  const [quality, setQuality] = useState<Quality>(() => readJson<Quality>('stls.quality.v1', isDesktopApp() && gpuInfo().discrete ? 'ultra' : 'high'));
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
  const [saved, setSaved] = useState<Scenario[]>(() => {
    const raw = readJson<unknown>(KEYS.scenarios, []);
    if (!Array.isArray(raw)) return [];
    const ids = [...new Set(initial.vehicles.flatMap((v) => [v.id, v.registration]))];
    return raw
      .map((s) => sanitizeScenario(s, { validVehicleIds: ids, fallbackVehicleId: 'CMO123' }).scenario)
      .filter((s): s is Scenario => s !== null);
  });
  const [measurements, setMeasurements] = useState<Measurement[]>(() => {
    const stored = readJson<Measurement[]>(KEYS.measurements, []);
    if (stored.some((m) => m.vehicleId === 'CMO123')) return stored;
    // Användarens vägningar 2026-11-26: 200 kg gods mot framstammen (kolli 0,8 m långt → tyngdpunkt 0,4 m)
    const cargo = { ...makePallet('EUR', 200, 0, 0.825, 'Gods 200 kg'), kind: 'colli' as const, length: 0.8, width: 0.8, height: 0.5, cogHeight: 0.25 };
    return [...stored, ...seedMeasurementsCMO123(cargo)];
  });
  const [now, setNow] = useState(() => Date.now());
  const [saveName, setSaveName] = useState<string | null>(null);
  const [toasts, setToasts] = useState<Toast[]>(() => {
    const t = [switchedToCmo && hadPrevious ? 'Standardfordon är nu CMO123 (Volvo FM). EAO533 finns kvar i fordonslistan och dina sparade scenarier är orörda.' : null, initial.message]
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
  const activeTrailerOverride = !mission && scenario.trailerId ? scenario.chassisLab?.trailer?.[scenario.trailerId] : undefined;
  const chassisLabModified = !mission && hasAnyChassisOverride(baseVehicle, scenario.chassisLab, scenario.trailerId ?? null);
  const resolvedPowertrain = useMemo(
    () => resolvePowertrain(vehicle, mission ? null : scenario.powertrainLab),
    [vehicle, mission, scenario.powertrainLab],
  );
  const powertrainLabModified = !mission && hasPowertrainOverride(scenario.powertrainLab);

  useEffect(() => {
    if (game.kind === 'free') writeJson(KEYS.current, scenario);
  }, [scenario, game.kind]);
  useEffect(() => void writeJson(KEYS.measurements, measurements), [measurements]);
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
    if (effUnit === 'truck' && previewUnloadStop !== null) {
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
    if (effUnit === 'trailer' && previewUnloadStop !== null) {
      return trailerItemsRaw.map((i) => (i.loaded && i.stop !== null && i.stop <= previewUnloadStop ? { ...i, loaded: false } : i));
    }
    return trailerItemsRaw;
  }, [trailerItemsRaw, preview, effUnit, previewUnloadStop]);

  const truckDoubleDeck = mission ? undefined : (scenario.doubleDeck ?? undefined);
  const truckThermoWall = mission ? undefined : (scenario.thermoWall ?? undefined);
  const trailerDoubleDeck = mission ? undefined : (scenario.trailerDoubleDeck ?? undefined);
  const trailerThermoWall = mission ? undefined : (scenario.trailerThermoWall ?? undefined);
  const activeDoubleDeck = effUnit === 'trailer' ? trailerDoubleDeck : truckDoubleDeck;
  const activeThermoWall = effUnit === 'trailer' ? trailerThermoWall : truckThermoWall;
  const ecasOffsetMm = mission ? 0 : (scenario.ecasOffset_mm ?? 0);

  useEffect(() => {
    if (!activeDoubleDeck?.enabled && activeDeckLevel !== 1) setActiveDeckLevel(1);
  }, [activeDoubleDeck?.enabled, activeDeckLevel]);

  const missionExtras = useMemo(() => (mission ? missionExtraLoads(mission, vehicle) : []), [mission, vehicle]);

  // Ekipageanalys när ett lastbart typsläp är tillkopplat vid Kajport B (matar live stödlast S in i dragbilens analys!)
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
    truckDoubleDeck,
    truckThermoWall,
    trailerDoubleDeck,
    trailerThermoWall,
  ]);

  const ekipage = ekipagePack?.ekipage ?? null;

  const hctUnitItemsWithPreview = useMemo(() => {
    if (!preview || !isHctUnit) return hctUnitItemsRaw;
    const list = hctUnitItemsRaw[effUnit] ?? [];
    return {
      ...hctUnitItemsRaw,
      [effUnit]: list.map((i) =>
        i.id === preview.id ? { ...i, u: preview.u, v: preview.v, ...(preview.w !== undefined ? { w: preview.w } : {}), loaded: true } : i,
      ),
    };
  }, [hctUnitItemsRaw, preview, isHctUnit, effUnit]);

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
      samples: preview ? 0 : 120,
    });
  }, [scenario.hctPresetId, vehicle, items, hctUnitItemsWithPreview, scenario.roadClass, scenario.liftedAxles, scenario.couplingPos_m, mission, activeHctPremises, preview]);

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
    return effUnit === 'truck'
      ? { vehicle: ekipage.trailerProfile, items: trailerItemsRaw, label: `Kajport B · ${ekipage.trailerProfile.model}`, targetUnit: 'trailer' as const }
      : { vehicle, items: scenario.items, label: `Kajport A · ${vehicle.registration}`, targetUnit: 'truck' as const };
  }, [ekipage, effUnit, trailerItemsRaw, vehicle, scenario.items]);

  const selected = activeItems.find((i) => i.id === hist.selectedId) ?? null;
  // Senaste riskskattning (Monte Carlo körs inte under dragning)
  const riskRef = useRef<number | null>(null);
  if (activeAnalysis.overRisk !== null) riskRef.current = activeAnalysis.overRisk;
  const risk = riskRef.current;
  const deferredItems = useDeferredValue(scenario.items);
  const activeDeferredItems = useDeferredValue(activeItemsRaw);
  const stale = deferredItems !== scenario.items;
  const heavyOpts = useMemo(
    () => ({
      roadClass: scenario.roadClass,
      lifted: scenario.liftedAxles,
      extraLoads: [...missionExtras, ...(ekipage?.couplingExtraLoads ?? [])],
      doubleDeck: truckDoubleDeck,
      thermoWall: truckThermoWall,
    }),
    [scenario.roadClass, scenario.liftedAxles, missionExtras, ekipage, truckDoubleDeck, truckThermoWall],
  );
  const unload = useMemo(() => unloadingPlan(vehicle, deferredItems, heavyOpts), [vehicle, deferredItems, heavyOpts]);
  const activeUnload = useMemo(
    () =>
      effUnit === 'truck'
        ? unload
        : unloadingPlan(activeVehicle, activeDeferredItems, {
            roadClass: scenario.roadClass,
            lifted: [],
            doubleDeck: trailerDoubleDeck,
            thermoWall: trailerThermoWall,
          }),
    [effUnit, unload, activeVehicle, activeDeferredItems, scenario.roadClass, trailerDoubleDeck, trailerThermoWall],
  );
  const remedy = useMemo(() => shiftRemedy(vehicle, deferredItems, heavyOpts), [vehicle, deferredItems, heavyOpts]);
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
            dividerSpan: trailerDividerSpan,
            dividerCapacity_daN: trailerDividerCapacity,
            deckHeight_m: trailerDoubleDeck?.enabled ? trailerDoubleDeck.deckHeight_m : null,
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
  const activeEurSlots = useMemo(() => Math.max(1, Math.floor(activeSpace.width / 0.8) * Math.floor(activeSpace.length / 1.2)), [activeSpace]);
  const roadMu = ROAD[road].mu;
  // Tunga dynamikberäkningar (bisektioner med många analyser) körs bara när Dynamikfliken visas
  const dynOpen = sideOpen && sideTab === 'dynamik';
  const traction = useMemo(() => (dynOpen ? tractionComparison(vehicle, deferredItems, heavyOpts, roadMu) : null), [dynOpen, vehicle, deferredItems, heavyOpts, roadMu]);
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
  const cargoAy = useMemo(() => cargoLateralLimit(deferredItems, securing, lashed), [deferredItems, securing, lashed]);
  const cargoAx = useMemo(() => cargoForwardLimit(deferredItems, securing, lashed), [deferredItems, securing, lashed]);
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
  const vehicleDyn = useMemo(() => {
    if (!dynOpen) return null;
    const dyn = vehicle.dynamics ?? null;
    const baseAn = analyze(vehicle, deferredItems, { ...heavyOpts, samples: 0 });
    const gross = baseAn.gross.nominal;
    const axleMap = Object.fromEntries(baseAn.axles.map((a) => [a.id, a.load]));
    const curve = dyn?.engineBrakeCurve ?? null;
    const manualEngineBrake = vehicle.provenance['powertrain.engineBrake_kW']?.source === MANUAL_SOURCE;
    const point = !manualEngineBrake && curve && dynAdj.rpm !== null ? curve.find((p) => p.rpm === dynAdj.rpm) : null;
    const retard = point ? point.kW : (vehicle.powertrain?.engineBrake_kW ?? null);
    const rigid = rollover.leftTurn === null || rollover.rightTurn === null ? null : Math.min(rollover.leftTurn, rollover.rightTurn);
    const hold = [4, 6, 8, 10].map((slopePct) => ({ slopePct, r: downhillAuxBrakeHold(vehicle, deferredItems, heavyOpts, retard, slopePct, roadMu) }));
    const frontArea =
      vehicle.dimensions?.width_mm && vehicle.dimensions?.height_mm
        ? (vehicle.dimensions.width_mm / 1000) * (vehicle.dimensions.height_mm / 1000)
        : null;
    const thermal = [
      [6, 60],
      [8, 70],
      [10, 60],
    ].map(([slopePct, speed_kmh]) => {
      const h = hold.find((x) => x.slopePct === slopePct)?.r ?? null;
      return {
        slopePct: slopePct!,
        speed_kmh: speed_kmh!,
        distance_km: 6,
        r: downhillBrakePower(gross, slopePct!, speed_kmh!, { retard_kW: retard, driveGrip_N: h?.driveGrip_N ?? null, frontArea_m2: frontArea, distance_km: 6 }),
      };
    });
    const tag = vehicle.axles.find((x) => x.liftable && !x.driven && !heavyOpts.lifted.includes(x.id));
    const liftedAn = tag ? analyze(vehicle, deferredItems, { ...heavyOpts, lifted: [...heavyOpts.lifted, tag.id], samples: 0 }) : null;
    const handling = computeHandlingMetrics(vehicle, deferredItems, baseAn, heavyOpts.lifted);
    const floorH = vehicle.cargoSpace.floorHeight_mm != null ? vehicle.cargoSpace.floorHeight_mm / 1000 : DEFAULT_FLOOR_HEIGHT_M;
    const wbM = (baseAn.theoreticalWheelbase ?? vehicle.axles.at(-1)!.position_mm) / 1000;
    const hitchM =
      (vehicle.coupling?.position_mm ?? (vehicle.axles.at(-1)!.position_mm + (vehicle.rearOverhang_mm ?? 2600))) / 1000;
    const trailers = [TRAILER_PRESETS.box12, TRAILER_PRESETS.box18, TRAILER_PRESETS.full32, TRAILER_PRESETS.full38].map((sp) =>
      analyzeTrailerCombination(gross, wbM, hitchM, sp),
    );
    const rollTorsion = torsionalRolloverThreshold(vehicle, deferredItems, heavyOpts);
    const frontTrackMm = vehicle.axles[0]?.trackWidth_mm ?? null;
    const driveTrackMm = vehicle.axles.find((x) => x.driven)?.trackWidth_mm ?? null;
    const crosswind =
      vehicle.dimensions?.length_mm != null &&
      vehicle.dimensions?.height_mm != null &&
      frontTrackMm != null &&
      driveTrackMm != null
        ? analyzeCrosswind(
            vehicle.dimensions.length_mm / 1000,
            vehicle.dimensions.height_mm / 1000,
            (vehicle.dimensions.length_mm / 1000) * 0.42,
            handling.mass.a_m,
            handling.mass.cog.z - handling.mass.rollArm_m,
            gross,
            (frontTrackMm + driveTrackMm) / 2000,
          )
        : null;
    const tyres = vehicle.axles.map((ax) => {
      const res = baseAn.axles.find((a) => a.id === ax.id);
      const lifted = Boolean(res?.lifted);
      const parsed = parseTyreSize(ax.tyre?.size);
      const radiusM = (parsed?.diameter ?? 1.0) / 2;
      const twin = ax.twinTyres === true;
      const sideKg = lifted || !res ? 0 : Math.max(res.left ?? res.load / 2, res.right ?? res.load / 2);
      const defl = computeTyreDeflection(sideKg, radiusM, twin);
      return {
        id: ax.id,
        twin,
        lifted,
        deflection_mm: defl.deflection_m * 1000,
        contactLength_mm: defl.contactLength_m * 1000,
        meanPressure_kPa: defl.meanPressure_kPa,
      };
    });
    const knownTracks = vehicle.axles.map((a) => a.trackWidth_mm).filter((t): t is number => t != null && t > 500);
    const splitTrackM = knownTracks.length > 0 ? knownTracks.reduce((s, x) => s + x, 0) / knownTracks.length / 1000 : null;
    const frontStaticKg = baseAn.axles[0] && !baseAn.axles[0].lifted ? baseAn.axles[0].load : 0;
    const driveStaticKg = vehicle.axles
      .filter((a) => a.driven)
      .reduce((s, a) => {
        const r = baseAn.axles.find((x) => x.id === a.id);
        return s + (r && !r.lifted ? r.load : 0);
      }, 0);
    const splitMu = analyzeSplitMu(gross, frontStaticKg, driveStaticKg, splitTrackM, wbM, 0.8, 0.1);
    const frontTrackRaw = vehicle.axles[0]?.trackWidth_mm;
    const driveAxleObj = vehicle.axles.find((a) => a.driven);
    const driveTrackRaw = driveAxleObj?.trackWidth_mm;
    const blowout = analyzeBlowout(
      frontStaticKg,
      driveStaticKg,
      frontTrackRaw != null && frontTrackRaw > 500 ? frontTrackRaw / 1000 : null,
      driveTrackRaw != null && driveTrackRaw > 500 ? driveTrackRaw / 1000 : null,
      wbM,
      vehicle.axles[0]?.twinTyres === true,
      driveAxleObj?.twinTyres === true,
    );
    const hydroplaning = analyzeHydroplaning(tyres, 6);
    const suspension = analyzeSuspension(
      vehicle.axles.map((ax) => {
        const res = baseAn.axles.find((a) => a.id === ax.id);
        return {
          id: ax.id,
          load_kg: res?.load ?? 0,
          lifted: Boolean(res?.lifted),
          steered: ax.steered === true,
          driven: ax.driven === true,
          twin: ax.twinTyres === true,
        };
      }),
      80,
    );
    const brakeCompat = [TRAILER_PRESETS.box12, TRAILER_PRESETS.box18, TRAILER_PRESETS.full32, TRAILER_PRESETS.full38].map((sp) => ({
      spec: sp,
      ebs: analyzeBrakeCompatibility(gross, sp.mass_kg, 4.5, 'ebs'),
      delayed: analyzeBrakeCompatibility(gross, sp.mass_kg, 4.5, 'delayed'),
    }));
    return {
      retard_kW: retard,
      auxBrake: vehicle.powertrain?.auxBrake ?? null,
      power_kW: vehicle.powertrain?.power_kW ?? null,
      curve,
      rpm: point ? point.rpm : (curve?.find((p) => p.kW === retard)?.rpm ?? null),
      rollEst,
      hold,
      thermal,
      uphill: [4, 6, 8, 10].map((slopePct) => ({ slopePct, r: uphillBalanceSpeed(vehicle, deferredItems, heavyOpts, slopePct, roadMu) })),
      rollRigid: rigid,
      rollWith: rolloverWithRoll(rigid, rollover.cogHeight, dyn?.rollRate_degPerG ?? null, dyn?.rollAxisHeight_mm != null ? dyn.rollAxisHeight_mm / 1000 : null),
      rollTorsion,
      brake: brakeLimit(vehicle, deferredItems, heavyOpts, roadMu, dyn?.brakeShares ?? null),
      roadMu,
      turning: euTurningCircle(vehicle, axleMap, heavyOpts.lifted),
      scrub: turningScrub(vehicle, axleMap, heavyOpts.lifted, roadMu),
      energy: cruiseEnergyBudget(vehicle, gross, 80, 0),
      wear: roadWearEsal(baseAn.axles.map((a) => ({ id: a.id, load_kg: a.load, lifted: a.lifted }))),
      wearLifted: liftedAn?.ok ? roadWearEsal(liftedAn.axles.map((a) => ({ id: a.id, load_kg: a.load, lifted: a.lifted }))) : null,
      handling,
      handlingLifted:
        tag && liftedAn?.ok ? computeHandlingMetrics(vehicle, deferredItems, liftedAn, [...heavyOpts.lifted, tag.id]) : null,
      slosh: analyzeSlosh(deferredItems, gross, floorH, handling.mass.cog.z - handling.mass.rollArm_m),
      trailers,
      crosswind,
      tyres,
      splitMu,
      blowout,
      hydroplaning,
      suspension,
      brakeCompat,
    };
  }, [dynOpen, vehicle, deferredItems, heavyOpts, rollover, roadMu, dynAdj.rpm, rollEst]);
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
        ? `Provbromsning 0,8 g${effUnit === 'trailer' ? ' (släp)' : ''}: ${moving} pall${moving > 1 ? 'ar' : ''} glider fram – de behöver lastsäkring framåt.`
        : `Provbromsning 0,8 g${effUnit === 'trailer' ? ' (släp)' : ''}: inga pallar glider (förstängda${activeLashed.size ? ', surrade' : ''} eller tillräcklig friktion).`,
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
    setNotice(
      moving
        ? `Provsväng 0,5 g (${turn}${effUnit === 'trailer' ? ' · släp' : ''}): ${moving} pall${moving > 1 ? 'ar' : ''} glider åt ${side === 'left' ? 'vänster' : 'höger'} – de behöver lastsäkring i sidled.`
        : `Provsväng 0,5 g (${turn}${effUnit === 'trailer' ? ' · släp' : ''}): inga pallar glider.`,
      moving ? 'warn' : 'ok',
    );
  };

  // ---------- Provkörning på gården & ruttläge (4-DOF chassi + tvåvägs lastfysik) ----------
  const buildTestDriveData = (driveId: number, routeMode = false, routeIdOverride?: RouteId) => {
    const dims = vehicle.dimensions;
    const frontArea = ((dims?.width_mm ?? 2550) / 1000) * ((dims?.height_mm ?? 4000) / 1000);
    const a1 = vehicle.axles[0]!;
    const driveAx = vehicle.axles.find((x) => x.driven) ?? vehicle.axles[1] ?? a1;
    const tagAx = vehicle.axles.find((x) => !x.driven && x.id !== a1.id) ?? null;
    const cLeft = cargoDirectionLimit(scenario.items, securing, 'left', lashed);
    const cRight = cargoDirectionLimit(scenario.items, securing, 'right', lashed);
    const cFwd = cargoForwardLimit(scenario.items, securing, lashed);
    const cargoAyLim = cargoLateralLimit(scenario.items, securing, lashed)?.ay ?? null;

    const buildParamsFor = (liftedList: string[]) => {
      const opts = {
        roadClass: scenario.roadClass,
        lifted: liftedList,
        extraLoads: [...missionExtras, ...(ekipage?.couplingExtraLoads ?? []), ...(hctAnalysis?.tractorCouplingLoads ?? [])],
        doubleDeck: truckDoubleDeck,
        thermoWall: truckThermoWall,
      };
      const a = analyze(vehicle, scenario.items, { ...opts, samples: 0 });
      const acc = analyze(vehicle, scenario.items, { ...opts, samples: 0, quasiStatic: { gradeRad: 0, ax: 1, ay: 0 } });
      const driven = new Set(vehicle.axles.filter((x) => x.driven).map((x) => x.id));
      const loadOf = (an: typeof a, id: string) => an.axles.find((x) => x.id === id)?.load ?? 0;
      const rearOf = (an: typeof a) => vehicle.axles.slice(1).reduce((sum, x) => sum + loadOf(an, x.id), 0);
      const nonDrivenRearIds = vehicle.axles.slice(1).filter((x) => !x.driven).map((x) => x.id);
      const nonDrivenRearOf = (an: typeof a) =>
        an.axles.filter((x) => nonDrivenRearIds.includes(x.id) && !x.lifted).reduce((sum, x) => sum + x.load, 0);

      const driveLoad = a.axles.filter((x) => driven.has(x.id) && !x.lifted).reduce((sum, x) => sum + x.load, 0);
      const driveLoadPerAx = acc.ok ? acc.axles.filter((x) => driven.has(x.id) && !x.lifted).reduce((sum, x) => sum + x.load, 0) - driveLoad : 0;
      const rearNonDrivenLoad = nonDrivenRearOf(a);
      const rearNonDrivenLoadPerAx = acc.ok ? nonDrivenRearOf(acc) - rearNonDrivenLoad : 0;
      const kF = loadOf(acc, a1.id) - loadOf(a, a1.id);
      const kR = rearOf(acc) - rearOf(a);
      const wheelbase = (a.theoreticalWheelbase ?? (vehicle.axles.at(-1)!.position_mm - a1.position_mm)) / 1000;

      // I 4-DOF-provkörningen är lastfall och 3D-tyngdpunkt kända: frikoppla okänt externt 0,46/0,41 g-tak
      // (rolloverEstimate behålls i profilen och i statiska curveLimit/Dynamikfliken).
      const rollFor = rolloverThreshold(vehicle, scenario.items, opts);
      const rollLeft = rollFor.leftTurn;
      const rollRight = rollFor.rightTurn;
      const rolloverAy = rollLeft === null || rollRight === null ? null : Math.min(rollLeft, rollRight);

      const handling = computeHandlingMetrics(vehicle, scenario.items, a, liftedList);
      const axleMap = Object.fromEntries(a.axles.map((x) => [x.id, x.load]));
      const scrub = turningScrub(vehicle, axleMap, liftedList, roadMu);
      const scrubArm_kgm = scrub && roadMu > 1e-6 ? scrub.scrubMoment_Nm / (roadMu * G) : 0;

      const params: DriveCarParams = {
        mass_kg: a.gross.nominal,
        power_kW: resolvedPowertrain.power_kW,
        driveLoad_kg: driveLoad,
        driveLoadPerAx,
        frontLoad_kg: loadOf(a, a1.id),
        frontLoadPerAx: kF,
        rearNonDrivenLoad_kg: rearNonDrivenLoad,
        rearNonDrivenLoadPerAx,
        wheelbase,
        mu: roadMu,
        frontArea,
        rolloverAy,
        rolloverLeftAy: rollLeft,
        rolloverRightAy: rollRight,
        wheelLiftAy: null,
        cargoAy: cargoAyLim,
        cargoLeftAy: cLeft?.accel ?? null,
        cargoRightAy: cRight?.accel ?? null,
        cargoAx: cFwd?.ax ?? null,
        engineBrake_kW: resolvedPowertrain.engineBrake_kW,
        powertrain: resolvedPowertrain,
        chassis: {
          a_m: handling.mass.a_m,
          b_m: handling.mass.b_m,
          izz_kgm2: handling.mass.izz_kgm2,
          ixx_kgm2: handling.mass.ixx_kgm2,
          iyy_kgm2: handling.mass.iyy_kgm2,
          rollArm_m: handling.mass.rollArm_m,
          cogHeight_m: handling.mass.cog.z,
          cogY_m: handling.mass.cog.y,
          rollStiffness_NmPerRad: handling.rollStiffness_NmPerRad,
          frontRollStiffnessShare: handling.frontRollStiffnessShare,
          rollDamping_NmsPerRad: handling.rollDamping_NmsPerRad,
          frontTrack_m: (a1.trackWidth_mm ?? 2050) / 1000,
          rearTrack_m: (driveAx.trackWidth_mm ?? 1830) / 1000,
          frontTwin: a1.twinTyres === true,
          driveTwin: driveAx.twinTyres === true,
          tagTwin: tagAx?.twinTyres === true,
          tagSteered: tagAx?.steered === true,
          scrubArm_kgm,
          engineBrakeCurve: resolvedPowertrain.engineBrakeCurve,
        },
      };
      return { params, handling, kF, kR };
    };

    const cur = buildParamsFor(heavyOpts.lifted);
    const liftableTag = !mission?.liftLocked ? vehicle.axles.find((x) => x.liftable && !x.driven) ?? null : null;
    let altLifted: TestDriveSpec['altLifted'] = null;
    if (liftableTag) {
      const initiallyLifted = heavyOpts.lifted.includes(liftableTag.id);
      const otherList = initiallyLifted ? heavyOpts.lifted.filter((x) => x !== liftableTag.id) : [...heavyOpts.lifted, liftableTag.id];
      const other = buildParamsFor(otherList);
      altLifted = {
        axleId: liftableTag.id,
        initiallyLifted,
        paramsWhenLifted: initiallyLifted ? cur.params : other.params,
        paramsWhenDown: initiallyLifted ? other.params : cur.params,
      };
    }

    const limF = a1.technicalMax_kg ?? 10000;
    const limR = vehicle.groups[1]?.technicalMax_kg ?? 19000;
    const floorHeight_m = vehicle.cargoSpace.floorHeight_mm === null ? DEFAULT_FLOOR_HEIGHT_M : vehicle.cargoSpace.floorHeight_mm / 1000;

    const spec: TestDriveSpec = {
      id: driveId,
      params: cur.params,
      altLifted,
      cargoMu: mu,
      barU: securing.bar?.u ?? null,
      floorHeight_m,
      rollDegPerG: cur.handling.rollGradient_degPerG,
      rollSource: cur.handling.rollSource,
      kF: cur.kF,
      kR: cur.kR,
      limF,
      limR,
      defaultTrailer: scenario.hctPresetId ? 'none' : (scenario.trailerId ?? mission?.defaultTrailer),
      defaultWind: mission?.defaultWind,
      defaultTrack: routeMode ? 'dock' : mission?.defaultTrack,
      couplingIncludedInTruckMass_kg: hctAnalysis
        ? Math.max(0, hctAnalysis.cascade.tractorCouplingLoad_kg)
        : ekipage
          ? Math.max(0, ekipage.couplingLoad_kg)
          : (mission?.couplingLoad_kg ?? 0),
      loadedTrailerSpec: scenario.hctPresetId ? null : (ekipage?.loadedSpec ?? null),
      routeMode,
      routeId: routeMode ? (routeIdOverride ?? mission?.routeId ?? selectedRouteId) : undefined,
      routeEventsEnabled,
      trafficDensity: mission?.trafficDensity ?? 'normal',
      hctPresetId: scenario.hctPresetId ?? null,
      hctUnitMasses_kg: hctAnalysis?.unitMasses_kg,
      hctUnitCogHeights_m: hctAnalysis?.unitCogHeights_m,
      hctUnitCogFromHitch_m: hctAnalysis?.unitCogFromHitch_m,
      hctUnitItems: scenario.hctPresetId ? scenario.hctUnitItems : undefined,
      hctCouplingPos_m: scenario.couplingPos_m ?? null,
      hctTotalLength_m: hctAnalysis?.totalLength_m,
      hctEvalResult: hctAnalysis?.hct ?? null,
      routeTrailerId: !scenario.hctPresetId && scenario.trailerId ? scenario.trailerId : null,
      routeTrailerItems: !scenario.hctPresetId && scenario.trailerId ? scenario.trailerItems : undefined,
      routeTrailerOverride: !scenario.hctPresetId && scenario.trailerId ? (scenario.chassisLab?.trailer?.[scenario.trailerId] ?? null) : null,
      routeCargoItems: scenario.items,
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
      hctPremises: activeHctPremises,
      activeContract:
        routeMode && !mission && activeContract && activeContract.routeId === (routeIdOverride ?? selectedRouteId)
          ? activeContract
          : null,
      fleetTreadDepth_mm: routeMode && !mission ? getVehicleMaintenance(careerRef.current.fleet, vehicle.registration).treadDepth_mm : null,
    };
    return { spec, handling: cur.handling };
  };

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
        ? `${vehicle.registration} + ${TRAILER_PRESETS[scenario.trailerId].short}`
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

  const launchDrive = (routeMode: boolean, routeIdOverride?: RouteId) => {
    if (depart || testDrive) return;
    setForkliftMode('off');
    setMenu(null);
    if (effUnit !== 'truck') setActiveUnit('truck');
    const chosenRouteId = routeIdOverride ?? mission?.routeId ?? selectedRouteId;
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
  const moveItemOtherUnit = (id: string) => {
    if (!scenario.trailerId) return;
    const from: 'truck' | 'trailer' = effUnit === 'trailer' ? 'trailer' : 'truck';
    const to: 'truck' | 'trailer' = from === 'truck' ? 'trailer' : 'truck';
    dispatch({ type: 'moveItemUnit', id, from, to });
    setNotice(to === 'trailer' ? 'Kollit flyttat till släpets kaj (Kajport B).' : 'Kollit flyttat till dragbilens kaj (Kajport A).');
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
    if (game.kind !== 'free') dispatch({ type: 'reset', scenario: freeScenario() });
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
    const next = vehicles.map((v) => (v.id === p.id ? p : v));
    setVehicles(next);
    writeJson(KEYS.vehicles, filterStorableVehicles(next, BUILTIN_PROFILES));
  };
  const saveScenario = (raw: string) => {
    const name = raw.trim();
    if (!name) return;
    setSaveName(null);
    setNotice(`Sparat: ${name}`, 'ok');
    const s = { ...scenario, name, id: `s-${Date.now()}`, updatedAt: new Date().toISOString() };
    const next = [s, ...saved.filter((x) => x.name !== name)];
    setSaved(next);
    writeJson(KEYS.scenarios, next);
    dispatch({ type: 'setName', name });
  };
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

  // ---------- Tangentbord ----------
  const keyState = useRef({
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
  keyState.current = {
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
    startTestDrive,
    finishMission,
    curveTestRun,
    unloadItem,
    rotateItem,
    bestFor,
    frontFor,
    update,
    setNotice,
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const ks = keyState.current;
      // Om en modal dialog (t.ex. Hjälp/Kamerainställningar) är öppen ovanpå Provkörning eller Truckläge ska Esc stänga dialogen
      if (e.key === 'Escape' && ks.printOpen) {
        e.preventDefault();
        setPrintOpen(false);
        return;
      }
      if (e.key === 'Escape' && ks.menu && (ks.testDrive || ks.forkliftMode !== 'off')) {
        if (ks.menu !== 'result') {
          e.preventDefault();
          setMenu(null);
        }
        return;
      }
      // Under provkörningen eller Truckläge styr 3D-scenen tangentbordet
      if (ks.testDrive || ks.forkliftMode !== 'off') return;
      const ctrl = e.ctrlKey || e.metaKey;
      const field = isField(e.target);
      if (ctrl && e.key.toLowerCase() === 'p') {
        e.preventDefault();
        if (ks.depart) return;
        if (ks.printOpen) window.print();
        else setPrintOpen(true);
        return;
      }
      if (e.key === 'Escape' && ks.printOpen) {
        e.preventDefault();
        setPrintOpen(false);
        return;
      }
      if (ks.printOpen) return;
      if ((e.key === 'y' || e.key === 'Y') && !ks.menu && !ks.depart && !field && !ctrl && !e.altKey) {
        e.preventDefault();
        setForkliftMode('counterbalance');
        ks.setNotice('Truckläge: W/S kör · A/D bakhjulsstyrning · R/F gaffelhöjd · Mellanslag lyft/ställ ned · Esc/Y avsluta.');
        return;
      }
      if ((e.key === 'n' || e.key === 'N') && !ks.menu && !field && !ctrl && !e.altKey) {
        const order: TimeOfDay[] = ['day', 'evening', 'night'];
        const next = order[(order.indexOf(ks.timeOfDay) + 1) % order.length]!;
        setTimeOfDay(next);
        ks.setNotice(`Tid på dygnet: ${({ day: 'dag', evening: 'kväll', night: 'natt' } as const)[next]}.`);
        return;
      }
      if ((e.key === 'p' || e.key === 'P') && !ks.menu && !ks.depart && !field && !ctrl && !e.altKey) {
        e.preventDefault();
        ks.startTestDrive();
        return;
      }
      const { hist: h, vehicle: v, menu: mn, mission: ms } = ks;
      if (e.key === 'Escape') {
        if (ks.saveName !== null) setSaveName(null);
        else if (mn === 'result') return;
        else if (mn === 'weigh') {
          setMenu(null);
          setDepart(null);
          setFreeWeighing(null);
        } else if (mn) setMenu(null);
        else if (h.selectedId) dispatch({ type: 'select', id: null });
        else setMenu('start');
        return;
      }
      if (mn || field || ks.depart) return;
      if (ctrl && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        dispatch({ type: e.shiftKey ? 'redo' : 'undo' });
        return;
      }
      if (ctrl && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        dispatch({ type: 'redo' });
        return;
      }
      if (ctrl || e.altKey) return;
      const it = ks.activeItemsRaw.find((i) => i.id === h.selectedId);
      if (e.key.startsWith('Arrow') && it?.loaded) {
        e.preventDefault();
        const st = e.shiftKey ? 0.1 : 0.01;
        const d = { ArrowLeft: [-st, 0], ArrowRight: [st, 0], ArrowUp: [0, st], ArrowDown: [0, -st] }[e.key] as [number, number] | undefined;
        if (!d) return;
        const p = nudge(it, d[0], d[1], ks.activeItemsRaw, v, ks.activePlaceOpts);
        if (p) ks.update(it.id, p, false);
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && it?.loaded) {
        e.preventDefault();
        ks.unloadItem(it.id);
      } else if (e.key.toLowerCase() === 'r' && it) {
        ks.rotateItem(it.id);
      } else if (e.key.toLowerCase() === 'b' && it && !it.loaded) {
        ks.bestFor(it);
      } else if (e.key.toLowerCase() === 'f' && it && !it.loaded) {
        ks.frontFor(it);
      } else if (e.key === 'Tab') {
        const dock = ks.activeItemsRaw.filter((i) => !i.loaded);
        if (!dock.length) return;
        e.preventDefault();
        const k = dock.findIndex((i) => i.id === h.selectedId);
        dispatch({ type: 'select', id: dock[(k + (e.shiftKey ? dock.length - 1 : 1)) % dock.length]!.id });
      } else if (e.key === 'Enter' && ms) {
        e.preventDefault();
        ks.finishMission();
      } else if (e.key.toLowerCase() === 'd') {
        setSideOpen((o) => !o);
      } else if (e.key.toLowerCase() === 'l') {
        setShowSecuring((val) => !val);
      } else if (e.key.toLowerCase() === 'k' && !ks.depart) {
        ks.curveTestRun();
      } else if (e.key.toLowerCase() === 'v') {
        const order: RoadSurface[] = ['dry', 'wet', 'snow', 'ice'];
        if (ms?.road) {
          ks.setNotice(`Väglaget är bestämt i uppdraget: ${ROAD[ms.road].label.toLowerCase()}.`);
          return;
        }
        const next = order[(order.indexOf(ks.road) + 1) % order.length]!;
        setRoad(next);
        ks.setNotice(`Väglag: ${ROAD[next].label} (μ ≈ ${ROAD[next].mu.toLocaleString('sv-SE')}, uppskattat).`);
      } else if (e.key === 'F1' || e.key.toLowerCase() === 'h') {
        e.preventDefault();
        setMenu('info');
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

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
      const baseLay = trailerAxleLayout(tid);
      const curLay = trailerAxleLayout(tid, curTrOv);
      const origin = baseLay.origin_m;
      const isFull = TRAILER_PRESETS[tid].kind === 'full_trailer';
      if (ev.kind === 'group') {
        const xFromHitch = origin + ev.targetCenter_mm / 1000;
        if (!isFull) {
          dispatch({
            type: 'setTrailerChassis',
            trailerId: tid,
            override: pruneTrailerOverride(tid, { ...curTrOv, hitchToAxle_m: xFromHitch }),
            replace,
          });
        } else if (ev.groupId === 'dolly') {
          dispatch({
            type: 'setTrailerChassis',
            trailerId: tid,
            override: pruneTrailerOverride(tid, { ...curTrOv, dollyHitchToAxle_m: xFromHitch }),
            replace,
          });
        } else {
          dispatch({
            type: 'setTrailerChassis',
            trailerId: tid,
            override: pruneTrailerOverride(tid, { ...curTrOv, rearAxleCenter_m: xFromHitch }),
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
          dispatch({ type: 'setTrailerChassis', trailerId: tid, override: pruneTrailerOverride(tid, patch), replace });
        } else if (peers.length === 3) {
          const mid = peers[1]!;
          if (entry.id === mid.id) {
            dispatch({
              type: 'setTrailerChassis',
              trailerId: tid,
              override: pruneTrailerOverride(tid, { ...curTrOv, rearAxleCenter_m: xNew }),
              replace,
            });
          } else {
            const newSpread = Math.abs(xNew - mid.xFromHitch);
            dispatch({
              type: 'setTrailerChassis',
              trailerId: tid,
              override: pruneTrailerOverride(tid, { ...curTrOv, bogieSpread_m: newSpread }),
              replace,
            });
          }
        }
      }
    }
  };

  return (
    <div className="game3d">
      <Suspense fallback={<div className="loading3d">Laddar 3D…</div>}>
        <Scene3D
          key={`${quality}-${activeVehicle.id}`}
          quality={quality}
          vehicle={activeVehicle}
          items={previewUnloadStop !== null ? activeItems : activeItemsRaw}
          preview={preview}
          selectedId={hist.selectedId}
          analysis={activeAnalysis}
          roadClass={scenario.roadClass}
          lifted={activeLifted}
          extraLoads={effUnit === 'truck' ? heavyOpts.extraLoads : undefined}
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

      <div className={`hud ${mission ? 'has-left' : ''}`}>
        <div className="hud-top">
          <header className={testDrive ? 'topbar topbar-drive' : 'topbar'}>
            <button className="brand" onClick={() => setMenu('start')} title="Meny (Esc)">
              <Icon name="truck" size={20} />
              Lastsimulator<small>v{VERSION}</small>
            </button>
            {mission ? (
              <span className="chip mode" title={`Uppdrag ${missionIndex + 1}: ${mission.title}`}>
                {testDrive ? `Provkör · #${missionIndex + 1} ${mission.title}` : `Uppdrag ${missionIndex + 1}: ${mission.title}`}
              </span>
            ) : (
              <span className="chip mode free">{testDrive ? 'Provkör · Fritt läge' : 'Fritt läge'}</span>
            )}
            {!testDrive && (
              <>
            <div className="tb-group">
              {inMission ? (
                <>
                  <span className="small muted tb-info">
                    {vehicle.registration} · {vehicle.make} {vehicle.model} · {scenario.roadClass}
                  </span>
                  <button
                    type="button"
                    className="btn"
                    onClick={() => setMenu('veh')}
                    title="Avancerad fordonsinfo: tekniskt datablad, motor-/växellådsdiagram och dragkraft"
                  >
                    Fordonsinfo
                  </button>
                </>
              ) : (
                <>
                  <select
                    value={vehicle.id}
                    aria-label="Fordon"
                    title="Fordon"
                    onChange={(e) => {
                      const nextVeh = vehicles.find((x) => x.id === e.target.value);
                      const isTractor = nextVeh?.category === 'tractor';
                      const nextLab = scenario.chassisLab?.trailer ? { trailer: scenario.chassisLab.trailer } : undefined;
                      const makeStarterSemi = (prefix: string) =>
                        Array.from({ length: 18 }, (_, k) =>
                          makePallet('EUR', 1000, 1.8 + Math.floor(k / 3) * 1.2, 0.05 + (k % 3) * 0.8, `${prefix} Pall ${k + 1}`),
                        );
                      dispatch({
                        type: 'load',
                        scenario: {
                          ...scenario,
                          vehicleId: e.target.value,
                          liftedAxles: [],
                          powertrainLab: undefined,
                          ...(isTractor
                            ? {
                                roadClass: 'BK4',
                                items: [],
                                trailerId: null,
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
                      setActiveUnit(isTractor ? 'truck' : 'truck');
                      if (isTractor) {
                        setNotice(
                          'Typdragbil 6×4 (TYP6X4) vald med 34,5 m A-dubbel HCT (BK4). Justera skjutbar vändskiva i Axellabbet eller klicka Kör rutt!',
                        );
                      }
                    }}
                  >
                    {vehicles.map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.registration} · {v.make} {v.model} {v.axleConfiguration}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    className={`btn ${powertrainLabModified || chassisLabModified ? 'on' : ''}`}
                    onClick={() => setMenu('veh')}
                    title="Avancerad fordonsinfo, motor-/sågtands-/dragkraftsdiagram, Drivlinelabb, redigering & vågkalibrering"
                  >
                    Fordonsinfo{powertrainLabModified || chassisLabModified ? ' ●' : ''}
                  </button>
                  <select value={scenario.roadClass} aria-label="Bärighetsklass" title="Bärighetsklass" onChange={(e) => dispatch({ type: 'setRoadClass', roadClass: e.target.value as RoadClass })}>
                    {(['BK1', 'BK2', 'BK3', 'BK4'] as RoadClass[]).map((b) => (
                      <option key={b}>{b}</option>
                    ))}
                  </select>
                  <select value={accessMode} aria-label="Lastning" title="Hur pallarna kommer in i lastutrymmet" onChange={(e) => setAccessMode(e.target.value as AccessMode)}>
                    <option value="rear">Pallyft bakifrån</option>
                    {openSides(vehicle).some((x) => x !== 'rear') && <option value="rearSide">Bak + öppningsbar sida</option>}
                    <option value="free">Fri placering</option>
                  </select>
                  <select
                    value={scenario.hctPresetId ? `hct:${scenario.hctPresetId}` : (scenario.trailerId ?? '')}
                    aria-label="Tillkopplat släp eller HCT-ekipage"
                    title="Koppla ett lastbart typsläp (Kajport B) eller 16,5–34,5 m vändskive-/HCT-ekipage"
                    onChange={(e) => {
                      const raw = e.target.value;
                      if (raw.startsWith('hct:')) {
                        const pid = raw.slice(4) as HctPresetId;
                        const preset = HCT_PRESETS[pid];
                        const defaultUnitItems: Record<string, CargoItem[]> = {};
                        for (const u of preset.units) {
                          if (u.boxLength_m <= 0) continue;
                          const existing = scenario.hctUnitItems?.[u.id];
                          if (existing && existing.length > 0) {
                            defaultUnitItems[u.id] = existing;
                          } else {
                            const count = u.boxLength_m >= 12 ? 18 : 12;
                            defaultUnitItems[u.id] = Array.from({ length: count }, (_, k) =>
                              makePallet('EUR', 1000, 1.5 + Math.floor(k / 3) * 1.2, 0.05 + (k % 3) * 0.8, `${u.id} Pall ${k + 1}`),
                            );
                          }
                        }
                        dispatch({ type: 'setHctPreset', presetId: pid, unitItems: defaultUnitItems });
                        setActiveUnit('truck');
                        setNotice(`HCT-/vändskiveekipage kopplat: ${preset.label}. Växla enhet i toppraden eller klicka Kör rutt!`);
                      } else {
                        const val = (raw || null) as LoadableTrailerId | null;
                        dispatch({ type: 'setTrailer', trailerId: val });
                        setActiveUnit('truck');
                        if (val) setNotice(`Typsläp kopplat vid Kajport B (${TRAILER_PRESETS[val].label}). Byt enhet med Dragbil / Släp.`);
                      }
                    }}
                  >
                    <option value="">Solo (inget släp)</option>
                    {vehicle.category !== 'tractor' && (
                      <optgroup label="Typsläp (Kajport B · ≤ 25,25 m)">
                        {LOADABLE_TRAILERS.map((tid) => (
                          <option key={tid} value={tid}>
                            + {TRAILER_PRESETS[tid].label}
                          </option>
                        ))}
                      </optgroup>
                    )}
                    <optgroup label="Vändskiva & 34,5 m HCT (TSFS 2025:17)">
                      {(Object.keys(HCT_PRESETS) as HctPresetId[])
                        .filter((pid) =>
                          vehicle.category === 'tractor'
                            ? HCT_PRESETS[pid].requiredTractorCategory === 'tractor'
                            : HCT_PRESETS[pid].requiredTractorCategory === 'rigid_truck',
                        )
                        .map((pid) => (
                          <option key={pid} value={`hct:${pid}`}>
                            + {HCT_PRESETS[pid].label}
                          </option>
                        ))}
                    </optgroup>
                  </select>
                </>
              )}
              {hctAnalysis && (
                <div className="unit-switch" role="group" aria-label="Aktiv enhet i HCT-fordonståg">
                  <button
                    type="button"
                    className={`btn ${effUnit === 'truck' ? 'sel' : ''}`}
                    onClick={() => {
                      setPreview(null);
                      dispatch({ type: 'select', id: null });
                      setActiveUnit('truck');
                    }}
                    title="Visa dragfordonet (vändskiva / hytt)"
                  >
                    {vehicle.category === 'tractor' ? 'Dragbil' : 'Lastbil'}
                  </button>
                  {hctAnalysis.units
                    .filter((u) => u.profile !== null)
                    .map((u) => (
                      <button
                        key={u.spec.id}
                        type="button"
                        className={`btn ${effUnit === u.spec.id ? 'sel' : ''}`}
                        onClick={() => {
                          setPreview(null);
                          dispatch({ type: 'select', id: null });
                          setActiveUnit(u.spec.id);
                        }}
                        title={`Lasta ${u.spec.label}`}
                      >
                        {u.spec.id} ({u.spec.boxLength_m.toFixed(1).replace('.', ',')} m)
                      </button>
                    ))}
                </div>
              )}
              {ekipage && (
                <div className="unit-switch" role="group" aria-label="Aktiv enhet (dragbil eller släp)">
                  <button
                    type="button"
                    className={`btn ${effUnit === 'truck' ? 'sel' : ''}`}
                    onClick={() => {
                      setPreview(null);
                      dispatch({ type: 'select', id: null });
                      setActiveUnit('truck');
                    }}
                    title="Lasta dragbilen vid Kajport A"
                  >
                    Dragbil (Kaj A)
                  </button>
                  <button
                    type="button"
                    className={`btn ${effUnit === 'trailer' ? 'sel' : ''}`}
                    onClick={() => {
                      setPreview(null);
                      dispatch({ type: 'select', id: null });
                      setActiveUnit('trailer');
                    }}
                    title="Lasta tillkopplat släp vid Kajport B (antaget typsläp)"
                  >
                    Släp (Kaj B)
                  </button>
                </div>
              )}
              {effUnit === 'truck' && liftable.map((a) => (
                <button
                  key={a.id}
                  className={`btn ${scenario.liftedAxles.includes(a.id) ? 'on' : ''}`}
                  disabled={liftLocked}
                  title={mission?.liftLocked ? 'Låst i det här uppdraget' : `Lyft eller sänk ${a.id}`}
                  onClick={() => {
                    dispatch({ type: 'toggleLift', axleId: a.id });
                    countMove();
                  }}
                >
                  <Icon name="axle" />
                  {a.id} {scenario.liftedAxles.includes(a.id) ? 'upplyft' : 'nedsänkt'}
                </button>
              ))}
            </div>
            <div className="spacer" />
            <div className="tb-group">
              <button className="btn icon" onClick={() => dispatch({ type: 'undo' })} disabled={!hist.past.length || ended} title="Ångra (Ctrl+Z)" aria-label="Ångra">
                <Icon name="undo" />
              </button>
              <button className="btn icon" onClick={() => dispatch({ type: 'redo' })} disabled={!hist.future.length || ended} title="Gör om (Ctrl+Y)" aria-label="Gör om">
                <Icon name="redo" />
              </button>
            </div>
            <div className="tb-group">
              <button className="btn" onClick={() => setMenu('start')} title="Uppdrag och fritt läge">
                <Icon name="flag" />
                Uppdrag
              </button>
              <button
                className={`btn ${forkliftMode !== 'off' ? 'on' : ''}`}
                disabled={!!depart || !!testDrive || ended}
                onClick={() => {
                  const next = forkliftMode === 'off' ? 'counterbalance' : 'off';
                  setForkliftMode(next);
                  if (next !== 'off') setNotice('Truckläge: W/S kör · A/D bakhjulsstyrning · R/F gaffelhöjd · Mellanslag lyft/ställ ned · Y/Esc avsluta.');
                }}
                title="Kör 3D-motviktstruck / el-pallyft vid lastkajen (Y)"
              >
                Truck <kbd>Y</kbd>
              </button>
              <button
                className="btn"
                disabled={!!depart || !!testDrive}
                onClick={() => setPrintOpen(true)}
                title="Öppna utskrivbart grafiskt A4-lastblad / PDF (Ctrl+P)"
              >
                A4-blad
              </button>
              {inMission && !ended && (
                <button className="btn" onClick={startTestDrive} disabled={!!depart || !!testDrive} title={mission?.defaultRoute ? 'Kör 3,4 km rutten från kaj till kund (P)' : 'Provkör på gården (P)'}>
                  <Icon name="truck" />
                  {mission?.defaultRoute ? 'Kör rutt' : 'Provkör'}
                </button>
              )}
              {!inMission && (
                <>
                  <button
                    className="btn primary"
                    onClick={() => startRouteDrive()}
                    disabled={!!depart || !!testDrive}
                    title={`Kör vald rutt: ${getRouteById(selectedRouteId).name}`}
                  >
                    <Icon name="truck" />
                    Kör rutt
                  </button>
                  <button
                    className="btn"
                    onClick={() => {
                      setCareerTab('contracts');
                      setMenu('career');
                    }}
                    disabled={!!depart || !!testDrive}
                    title={`Frakttavla, 4 svenska rutter, flotta/verkstad & åkerisaldo (${career.balance_kr.toLocaleString('sv-SE')} kr)`}
                  >
                    Rutter &amp; Åkeri
                  </button>
                  <MenuButton
                    label="Verktyg"
                    icon="tools"
                    items={[
                      { label: 'Lastplaner (optimering)', icon: 'plan', onSelect: () => setMenu('opt') },
                      { label: 'Fordon, vägning och kalibrering', icon: 'truck', onSelect: () => setMenu('veh') },
                      { label: 'Kör till vågen (simulerad)', icon: 'scale', disabled: !!depart, onSelect: weighFree },
                      { label: 'Provbromsa 0,8 g', icon: 'brake', disabled: !!depart, onSelect: brakeTestRun },
                      { label: 'Provsväng 0,5 g', icon: 'curve', disabled: !!depart, onSelect: () => curveTestRun() },
                      { label: 'Körbar 3D-motviktstruck', icon: 'truck', hint: 'Y', disabled: !!depart, onSelect: () => setForkliftMode('counterbalance') },
                      { label: 'Provkör på gården', icon: 'truck', hint: 'P', disabled: !!depart, onSelect: () => launchDrive(false) },
                      { label: 'Svenska rutter & Åkeri', heading: true },
                      ...ROUTE_LIST.map((rt): MenuItem => ({
                        label: `Kör rutt: ${rt.name}`,
                        icon: 'flag',
                        disabled: !!depart,
                        onSelect: () => {
                          selectRouteId(rt.id);
                          startRouteDrive(rt.id);
                        },
                      })),
                      {
                        label: `Åkeri & Körjournal (${career.balance_kr.toLocaleString('sv-SE')} kr)`,
                        icon: 'plan',
                        onSelect: () => {
                          setCareerTab('company');
                          setMenu('career');
                        },
                      },
                    ]}
                  />
                  <MenuButton
                    label="Arkiv"
                    icon="folder"
                    items={[
                      { label: 'Spara som…', icon: 'save', onSelect: () => setSaveName(scenario.name) },
                      { label: 'Öppna', heading: true },
                      { label: `Grundscenario för ${vehicle.registration}`, icon: 'truck', onSelect: () => dispatch({ type: 'load', scenario: defaultScenarioFor(vehicle.id) }) },
                      ...saved.map((x): MenuItem => ({ label: x.name, icon: 'folder', onSelect: () => dispatch({ type: 'load', scenario: x }) })),
                      { label: 'Fil', heading: true },
                      { label: 'Exportera scenario (JSON)', icon: 'unload', onSelect: () => downloadJson(`${scenario.name.replace(/[^\wåäöÅÄÖ-]+/g, '_')}.json`, scenario) },
                      { label: 'Importera scenario (JSON)…', icon: 'folder', onSelect: () => fileRef.current?.click() },
                      { label: 'Beräkningsbesked & utskrift', heading: true },
                      { label: 'Skriv ut A4-lastblad / PDF…', icon: 'plan', hint: 'Ctrl+P', onSelect: () => setPrintOpen(true) },
                      {
                        label: 'Kopiera beräkningsbesked',
                        icon: 'plan',
                        onSelect: () => {
                          const txt = formatLoadReport({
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
                            ekipage,
                            trailerItems: trailerItemsRaw,
                          });
                          navigator.clipboard?.writeText(txt).then(
                            () => setNotice('Beräkningsbesked kopierat till urklipp.', 'ok'),
                            () => setNotice('Kunde inte kopiera till urklipp – välj Exportera beräkningsbesked (.txt).', 'warn'),
                          );
                        },
                      },
                      {
                        label: 'Exportera beräkningsbesked (.txt)',
                        icon: 'save',
                        onSelect: () => {
                          const txt = formatLoadReport({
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
                            ekipage,
                            trailerItems: trailerItemsRaw,
                          });
                          const blob = new Blob([txt], { type: 'text/plain;charset=utf-8' });
                          const url = URL.createObjectURL(blob);
                          const a = document.createElement('a');
                          a.href = url;
                          a.download = `${scenario.name.replace(/[^\wåäöÅÄÖ-]+/g, '_')}_besked.txt`;
                          a.click();
                          setTimeout(() => URL.revokeObjectURL(url), 1000);
                        },
                      },
                      ...(saved.length ? [{ label: 'Radera', heading: true } as MenuItem] : []),
                      ...saved.map(
                        (x): MenuItem => ({
                          label: x.name,
                          icon: 'close',
                          danger: true,
                          onSelect: () => {
                            const next = saved.filter((q) => q.id !== x.id);
                            setSaved(next);
                            writeJson(KEYS.scenarios, next);
                            setNotice(`Raderat: ${x.name}`);
                          },
                        }),
                      ),
                    ]}
                  />
                </>
              )}
            </div>
              </>
            )}
            {testDrive && (
              <>
                <span className="small muted tb-info tb-drive-veh">
                  {vehicle.registration} · {scenario.roadClass}
                </span>
                <div className="spacer" />
                <button
                  className="btn danger"
                  onClick={() => {
                    setTestDrive(null);
                    setNotice('Provkörningen avslutad – bilen står vid kajen igen.');
                  }}
                  title="Avsluta provkörning och återgå till lastkajen (Esc)"
                >
                  ✕ Avsluta provkörning <kbd>Esc</kbd>
                </button>
              </>
            )}
            <div className="tb-group">
              <button
                className="btn"
                onClick={() => {
                  if (mission?.road) {
                    setNotice(`Väglaget är bestämt i uppdraget: ${ROAD[mission.road].label.toLowerCase()}.`);
                    return;
                  }
                  const order: RoadSurface[] = ['dry', 'wet', 'snow', 'ice'];
                  const next = order[(order.indexOf(road) + 1) % order.length]!;
                  setRoad(next);
                  setNotice(`Väglag: ${ROAD[next].label.toLowerCase()} (μ ≈ ${ROAD[next].mu.toLocaleString('sv-SE')}).`);
                }}
                title="Byt väglag (V)"
                aria-label="Byt väglag"
              >
                {({ dry: 'Torrt', wet: 'Vått', snow: 'Snö', ice: 'Is' } as const)[road]}
              </button>
              <button
                className="btn"
                onClick={() => {
                  const order: TimeOfDay[] = ['day', 'evening', 'night'];
                  const next = order[(order.indexOf(timeOfDay) + 1) % order.length]!;
                  setTimeOfDay(next);
                  setNotice(`Tid på dygnet: ${({ day: 'dag', evening: 'kväll', night: 'natt' } as const)[next]}.`);
                }}
                title="Byt tid på dygnet (N)"
                aria-label="Byt tid på dygnet"
              >
                {({ day: '☀ Dag', evening: '◐ Kväll', night: '☾ Natt' } as const)[timeOfDay]}
              </button>
              <button className="btn icon" onClick={() => setMenu('info')} title="Hjälp och inställningar (F1)" aria-label="Hjälp och inställningar">
                <Icon name="help" />
              </button>
              <button
                className="btn icon"
                onClick={() => {
                  setMuted(!muted);
                  setMutedState(!muted);
                }}
                title={muted ? 'Slå på ljud' : 'Stäng av ljud'}
                aria-label={muted ? 'Slå på ljud' : 'Stäng av ljud'}
              >
                <Icon name={muted ? 'mute' : 'sound'} />
              </button>
              <button className="btn icon" onClick={toggleFullscreen} title="Helskärm (F11)" aria-label="Helskärm">
                <Icon name="full" />
              </button>
            </div>
            <input
              ref={fileRef}
              type="file"
              accept="application/json"
              hidden
              onChange={async (e) => {
                const f = e.target.files?.[0];
                if (!f) return;
                try {
                  const parsed: unknown = JSON.parse(await f.text());
                  const res = sanitizeScenario(parsed, { validVehicleIds, fallbackVehicleId: 'CMO123' });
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
                e.target.value = '';
              }}
            />
          </header>
          {!testDrive && (
            <LiveStrip
              analysis={activeAnalysis}
              risk={risk}
              utilization={activeUtil}
              ekipageInfo={
                ekipage
                  ? {
                      unitLabel: effUnit === 'trailer' ? 'Släp' : 'Bil',
                      trainGross_kg: ekipage.combination.trainGross_kg,
                      couplingLoad_kg: ekipage.couplingLoad_kg,
                      totalLdm: ekipage.totalLdm,
                      status: ekipage.combination.legal === 'over' || ekipage.combination.technical === 'over' ? 'over' : ekipage.combination.legal,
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
                      remedy={effUnit === 'truck' && !stale && !preview ? remedy : null}
                      unload={effUnit === 'truck' ? unload : null}
                      risk={risk}
                      onApplyShift={(shift, text) => {
                        setItems(applyShift(scenario.items, shift), text);
                        if (inMission) {
                          countHint();
                          setNotice(`${text} Hjälp: −100 p.`);
                        }
                      }}
                    />
                    <div className="panel">
                      <h2>Nyckeltal{effUnit === 'trailer' ? ' (släp · antaget typsläp)' : ''}</h2>
                      <Kpis analysis={activeAnalysis} vehicle={activeVehicle} />
                    </div>
                    {!inMission && (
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
                    <h2>Axeltryck i detalj{effUnit === 'trailer' ? ' – släp' : ''}</h2>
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
                    <h2>Lastsäkring{effUnit === 'trailer' ? ' – släp' : ''}</h2>
                    <SecuringPanel
                      result={activeSecuring}
                      plan={activeLashing}
                      settings={effSec}
                      lashed={activeLashed}
                      items={activeItemsRaw}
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
                    <h2>Lossningsförlopp{effUnit === 'trailer' ? ' – släp' : ''}</h2>
                    <UnloadingPanel
                      vehicle={activeVehicle}
                      plan={activeUnload}
                      previewStop={previewUnloadStop}
                      onPreviewStop={setPreviewUnloadStop}
                      onAutoStops={() =>
                        setItems(
                          stopsByRowFromRear(activeItemsRaw),
                          'Stopp numrerade rad för rad: raden närmast bakdörren är stopp 1.',
                        )
                      }
                    />
                  </div>
                )}
                {sideTab === 'gods' && !inMission && (
                  <div className="panel">
                    <h2>Godslista och snabbåtgärder{effUnit === 'trailer' ? ' (släp)' : ''}</h2>
                    <CargoPanel
                      vehicle={activeVehicle}
                      items={activeItemsRaw}
                      selectedId={hist.selectedId}
                      placeOpts={activePlaceOpts}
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
                    <h2>Alla kontroller och källor{effUnit === 'trailer' ? ' (släp)' : ''}</h2>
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
              onMoveUnit={ekipage && !inMission ? () => moveItemOtherUnit(selected.id) : undefined}
              moveUnitLabel={effUnit === 'truck' ? 'Till släp' : 'Till dragbil'}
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
              onMoveUnit={ekipage && !inMission ? () => moveItemOtherUnit(selected.id) : undefined}
              moveUnitLabel={effUnit === 'truck' ? 'Till släp' : 'Till dragbil'}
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
              accept={activeAccessSides ? (it, its, u, v) => canReachPlace(it, u, v, its, activeSpace, activeAccessSides).ok : undefined}
            />
          )}
        </div>
      </div>

      {menu === 'start' && (
        <Overlay title="Meny" wide onClose={() => setMenu(null)}>
          <MissionSelect records={records} onStart={startMission} onFree={toFree} />
        </Overlay>
      )}
      {menu === 'result' && mission && game.kind === 'mission' && game.score && (
        <Overlay title={game.weighing && game.weighing.over.length > 0 ? `Underkänd vid vägning: ${mission.title}` : `Uppdrag klart: ${mission.title}`}>
          <ResultDialog
            mission={mission}
            score={game.score}
            record={records[mission.id]}
            seconds={game.elapsed / 1000}
            moves={game.moves}
            margin={mState?.margin ?? null}
            weighing={game.weighing}
            hasNext={missionIndex < MISSIONS.length - 1}
            onNext={() => startMission(MISSIONS[missionIndex + 1]!.id)}
            onRetry={() => startMission(mission.id)}
            onMenu={() => setMenu('start')}
          />
        </Overlay>
      )}
      {menu === 'weigh' && freeWeighing && (
        <Overlay
          title="Kontrollvägning (simulerad)"
          onClose={() => {
            setMenu(null);
            setDepart(null);
            setFreeWeighing(null);
          }}
        >
          <WeighingReport weighing={freeWeighing} />
          <div className="row result-actions">
            <button
              className="btn primary"
              autoFocus
              onClick={() => {
                setMenu(null);
                setDepart(null);
                setFreeWeighing(null);
              }}
            >
              Tillbaka till kajen
            </button>
          </div>
        </Overlay>
      )}
      {menu === 'opt' && (
        <Overlay title={effUnit === 'trailer' ? 'Lastplaner (släp)' : 'Lastplaner'} wide onClose={() => setMenu(null)}>
          <OptimizerPanel
            vehicle={activeVehicle}
            items={activeItemsRaw}
            roadClass={scenario.roadClass}
            lifted={activeLifted}
            extraLoads={effUnit === 'truck' ? heavyOpts.extraLoads : undefined}
            onApply={(it) => {
              setItems(it, effUnit === 'trailer' ? 'Lastplan använd på släpet.' : 'Lastplan använd på dragbilen.');
              setMenu(null);
            }}
          />
        </Overlay>
      )}
      {menu === 'veh' && (
        <Overlay title={`Fordonsinfo & Drivlina – ${vehicle.registration}`} wide onClose={() => setMenu(null)}>
          <AdvancedVehicleModal
            baseVehicle={baseVehicle}
            vehicle={vehicle}
            vehicles={vehicles}
            resolvedPowertrain={resolvedPowertrain}
            powertrainLab={scenario.powertrainLab}
            onChangePowertrainLab={(ov, rep) => dispatch({ type: 'setPowertrainLab', override: ov, replace: rep })}
            chassisLabModified={chassisLabModified}
            onResetChassisLab={() => dispatch({ type: 'resetChassisLab', scope: 'all' })}
            grossMass_kg={ekipage ? ekipage.combination.trainGross_kg : analysis.gross.nominal}
            driveLoad_kg={vehicle.axles
              .filter((a) => a.driven)
              .reduce((s, a) => {
                const r = analysis.axles.find((x) => x.id === a.id);
                return s + (r && !r.lifted ? r.load : 0);
              }, 0)}
            roadMu={roadMu}
            hasTrailer={Boolean(ekipage)}
            lockedMission={Boolean(mission)}
            items={scenario.items}
            lifted={scenario.liftedAxles}
            measurements={measurements}
            onUpdateVehicle={updateVehicle}
            onImportVehicle={(p) => {
              const exists = vehicles.some((v) => v.id === p.id);
              const next = exists ? vehicles.map((v) => (v.id === p.id ? p : v)) : [...vehicles, p];
              setVehicles(next);
              writeJson(KEYS.vehicles, filterStorableVehicles(next, BUILTIN_PROFILES));
            }}
            onResetVehicle={() => {
              const b = BUILTIN_PROFILES.find((x) => x.id === baseVehicle.id);
              if (b) updateVehicle(cloneProfile(b));
            }}
            onAddMeasurement={(m) => setMeasurements([...measurements, m])}
            onRemoveMeasurement={(id) => setMeasurements(measurements.filter((m) => m.id !== id))}
            onStartTestDrive={
              !depart && !testDrive
                ? () => {
                    setMenu(null);
                    startTestDrive();
                  }
                : undefined
            }
          />
        </Overlay>
      )}
      {menu === 'info' && (
        <Overlay title="Hjälp och information" wide onClose={() => setMenu(null)}>
          <div className="col">
            <div className="panel">
              <h2>Inställningar</h2>
              <label className="field" style={{ maxWidth: 360 }}>
                <span>Grafiknivå</span>
                <select value={quality} onChange={(e) => setQuality(e.target.value as Quality)}>
                  <option value="ultra">Ultra – speldator / iPad Pro: 4× MSAA, skuggkarta 2048, n8ao full upplösning, speglingar i vått/is</option>
                  <option value="high">Hög – skuggkarta 2048, n8ao full upplösning, HDR-bloom, 4× MSAA</option>
                  <option value="medium">Medel – skuggkarta 2048, n8ao halv upplösning, HDR-bloom</option>
                  <option value="low">Låg – skuggkarta 1024, utan efterbehandling (äldre datorer)</option>
                </select>
              </label>
              <label className="field" style={{ maxWidth: 360, marginTop: 8 }}>
                <span>Tid på dygnet</span>
                <select value={timeOfDay} onChange={(e) => setTimeOfDay(e.target.value as TimeOfDay)}>
                  <option value="day">Dag</option>
                  <option value="evening">Kväll – låg sol, gatlyktor och strålkastare tända</option>
                  <option value="night">Natt – månljus, gatlyktor, kajbelysning och strålkastare</option>
                </select>
              </label>
              <GpuNotice />
            </div>
            <div className="panel">
              <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                <h2 style={{ margin: 0 }}>Kamerainställningar</h2>
                <button type="button" className="btn small" onClick={resetCameraSettings}>
                  Återställ standard
                </button>
              </div>
              <div className="cam-settings-grid">
                <label className="field">
                  <span>
                    Synfält (FOV): <strong className="num">{cameraSettings.fovDeg}°</strong>
                  </span>
                  <input
                    type="range"
                    min={35}
                    max={65}
                    step={1}
                    value={cameraSettings.fovDeg}
                    onChange={(e) => updateCameraSettings({ fovDeg: Number(e.target.value) })}
                  />
                </label>
                <label className="field">
                  <span>
                    Avstånd följekamera: <strong className="num">{Math.round(cameraSettings.chaseDistanceScale * 100)} %</strong>
                  </span>
                  <input
                    type="range"
                    min={0.7}
                    max={1.6}
                    step={0.05}
                    value={cameraSettings.chaseDistanceScale}
                    onChange={(e) => updateCameraSettings({ chaseDistanceScale: Number(e.target.value) })}
                  />
                </label>
                <label className="field">
                  <span>
                    Rotationskänslighet: <strong className="num">{cameraSettings.rotateSpeed.toLocaleString('sv-SE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}×</strong>
                  </span>
                  <input
                    type="range"
                    min={0.4}
                    max={2.0}
                    step={0.1}
                    value={cameraSettings.rotateSpeed}
                    onChange={(e) => updateCameraSettings({ rotateSpeed: Number(e.target.value) })}
                  />
                </label>
                <label className="field">
                  <span>
                    Zoomkänslighet: <strong className="num">{cameraSettings.zoomSpeed.toLocaleString('sv-SE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}×</strong>
                  </span>
                  <input
                    type="range"
                    min={0.4}
                    max={2.0}
                    step={0.1}
                    value={cameraSettings.zoomSpeed}
                    onChange={(e) => updateCameraSettings({ zoomSpeed: Number(e.target.value) })}
                  />
                </label>
                <label className="field">
                  <span>
                    Panoreringskänslighet: <strong className="num">{cameraSettings.panSpeed.toLocaleString('sv-SE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}×</strong>
                  </span>
                  <input
                    type="range"
                    min={0.4}
                    max={2.0}
                    step={0.1}
                    value={cameraSettings.panSpeed}
                    onChange={(e) => updateCameraSettings({ panSpeed: Number(e.target.value) })}
                  />
                </label>
                <label className="field">
                  <span>Ovanifrån-körkamera (orientering)</span>
                  <select
                    value={cameraSettings.topCamFollowHeading ? 'heading' : 'north'}
                    onChange={(e) => updateCameraSettings({ topCamFollowHeading: e.target.value === 'heading' })}
                  >
                    <option value="north">Fast kartorientering (Nord upp)</option>
                    <option value="heading">Fordonets färdriktning upp</option>
                  </select>
                </label>
              </div>
              <div className="cam-settings-checks">
                <label className="check">
                  <input
                    type="checkbox"
                    checked={cameraSettings.damping}
                    onChange={(e) => updateCameraSettings({ damping: e.target.checked })}
                  />{' '}
                  Mjuk kameradämpning vid lastkajen (OrbitControls)
                </label>
                <label className="check">
                  <input
                    type="checkbox"
                    checked={cameraSettings.driveFreeLook}
                    onChange={(e) => updateCameraSettings({ driveFreeLook: e.target.checked })}
                  />{' '}
                  Fri kamerarotation (dra med mus/finger) &amp; mushjulszoom i Provkörning och Truckläge
                </label>
                <label className="check">
                  <input
                    type="checkbox"
                    checked={cameraSettings.driveAutoCenter}
                    disabled={!cameraSettings.driveFreeLook}
                    onChange={(e) => updateCameraSettings({ driveAutoCenter: e.target.checked })}
                  />{' '}
                  Återcentrera fri körkamera mjukt mot färdriktningen under färd
                </label>
                <label className="check">
                  <input
                    type="checkbox"
                    checked={cameraSettings.invertY}
                    onChange={(e) => updateCameraSettings({ invertY: e.target.checked })}
                  />{' '}
                  Invertera vertikal styrning (upp/ned) vid fri kamerarotation
                </label>
              </div>
              <div className="small muted" style={{ marginTop: 6 }}>
                Tips: tryck <kbd>0</kbd> eller <kbd>Home</kbd> (eller dubbelklicka i körvyn) för att direkt centrera kameran. När Musratt (<kbd>N</kbd>) är aktiv pausas fri musrotation automatiskt.
              </div>
            </div>
            <ControlsHelp />
            <InfoPanel />
          </div>
        </Overlay>
      )}
      {activeContract && !mission && !testDrive && !depart && menu === null && (
        <div className="dock-contract-banner" role="region" aria-label="Aktivt kontrakt">
          <span>
            <strong>📋 {activeContract.title}</strong> ({activeContract.customer}) ·{' '}
            {getRouteById(activeContract.routeId).shortName} · ETA{' '}
            {Math.floor(activeContract.targetTime_s / 60)}:{String(activeContract.targetTime_s % 60).padStart(2, '0')}
            {activeContract.maxPeakG != null ? ` · ≤ ${activeContract.maxPeakG.toFixed(2).replace('.', ',')} g` : ''}
          </span>
          <button
            type="button"
            className="btn primary small"
            onClick={() => startRouteDrive(activeContract.routeId)}
          >
            Kör kontrakt
          </button>
          <button
            type="button"
            className="btn ghost small"
            onClick={() => setActiveContract(null)}
            title="Avbryt aktivt kontrakt"
          >
            Avbryt
          </button>
        </div>
      )}
      {menu === 'career' && (
        <CareerModal
          initialTab={careerTab}
          selectedRouteId={selectedRouteId}
          routeEventsEnabled={routeEventsEnabled}
          career={career}
          activeContract={activeContract}
          onSelectRoute={selectRouteId}
          onToggleEvents={toggleRouteEvents}
          onStartRoute={(id) => {
            selectRouteId(id);
            startRouteDrive(id);
          }}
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
          onClose={() => setMenu(null)}
        />
      )}
      {printOpen && (
        <PrintLoadSheet
          version={VERSION}
          scenarioName={scenario.name}
          vehicle={vehicle}
          roadClass={scenario.roadClass}
          lifted={scenario.liftedAxles}
          items={scenario.items}
          analysis={analysis}
          securing={securing}
          lashing={lashing}
          stf_daN={effSec.stf}
          directLc_daN={effSec.direct ? (effSec.directLc ?? 2000) : null}
          needsFrictionCertificate={frictionOption(effSec.frictionId).needsCertificate}
          unload={unload}
          ekipage={ekipage}
          trailerItems={trailerItemsRaw}
          doubleDeck={truckDoubleDeck}
          thermoWall={truckThermoWall}
          trailerDoubleDeck={trailerDoubleDeck}
          trailerThermoWall={trailerThermoWall}
          chassisNote={
            chassisLabModified
              ? `Beräkningen bygger på ändrade axellägen från Chassi- & axellabbet (${vehicle.axles
                  .map((a) => `${a.id} ${a.position_mm.toLocaleString('sv-SE')} mm`)
                  .join(', ')}${activeTrailerOverride ? ', samt flyttade släpaxlar' : ''}). Detta är inte fordonets registrerade chassi.`
              : null
          }
          onClose={() => setPrintOpen(false)}
        />
      )}
    </div>
  );
}
