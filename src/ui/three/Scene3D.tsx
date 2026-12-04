/**
 * 3D-scenen (three.js) – spelets enda vy.
 *
 * Lastbilen står backad mot en lastkaj. Pallarna står på kajen och körs in genom bakdörrarna med pallyft:
 * ett kolli kan bara placeras där det har fri väg från en öppning (src/game/access.ts). Vid avfärd stängs dörrarna,
 * bilen kör till en axelvåg och avläses axel för axel (src/game/weighing.ts levererar värdena).
 *
 * Scenen räknar aldrig själv fram axeltryck – allt den visar kommer från analysen.
 * Koordinater: X = fordonets x (bakåt från framaxeln, m), Y = höjd, Z = vänster sida (+) / höger (−);
 * lastutrymmets v (från vänster innervägg) blir Z = B/2 − v.
 */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { Reflector } from 'three/examples/jsm/objects/Reflector.js';
import { configureRendererForProfile, getGraphicsProfile } from '../../rendering/GraphicsConfig';
import { LightingRig } from '../../rendering/LightingRig';
import { AsphaltMaterial } from '../../rendering/materials/AsphaltMaterial';
import { ACTIVE_LAMP_EMISSIVE_INTENSITY, MaterialLibrary } from '../../rendering/materials/MaterialLibrary';
import { PostProcessingPipeline } from '../../rendering/PostProcessingPipeline';
import { analyze, type Analysis } from '../../analysis';
import { initCargoDyn, stepCargoDyn } from '../../physics/cargoDynamics';
import {
  FORKLIFT_SPECS,
  forkLoadWorldPos,
  initForkliftState,
  stepForklift,
  type ForkliftKind,
  type ForkliftState,
} from '../../physics/forklift';
import { PNEUMATIC_MODEL, type TrailerBrakeMode } from '../../physics/pneumatics';
import { initSloshSystem, stepSloshSystem } from '../../physics/slosh';
import {
  bumpElevationAt,
  initSuspensionState,
  ISO_ROAD_CLASSES,
  isoRoadElevation,
  stepSuspension,
  type IsoRoadClass,
} from '../../physics/suspension';
import { computeTyreDeflection, roadMicroElevation, type BlowoutWheel } from '../../physics/tyres';
import { computeWindForces, gustAtTime, WIND_PRESETS, type WindPresetId } from '../../physics/wind';
import {
  applyTrailerLoadPreset,
  computeTrailerAxleLoads,
  initTrailerState,
  stepTrailer,
  TRAILER_LOAD_PRESETS,
  TRAILER_PRESETS,
  type TrailerAxleLoadBreakdown,
  type TrailerLoadPreset,
  type TrailerOutput,
  type TrailerPresetId,
  type TrailerSpec,
  type TrailerState,
} from '../../physics/trailer';
import { DRIVE_DEFAULTS, motionProfile, sampleAt, type DriveParams, type MotionSample } from '../../physics/longitudinal';
import {
  DRIVE_TEST,
  forwardVector,
  stepDrive,
  type DriveCarParams,
  type DriveMode,
  type DriveOutput,
  type DriveState,
  type LiveAxleWheels,
} from '../../physics/drive';
import {
  evaluateCouplingAlignment,
  parkTrailerFromState,
  type CouplingAlignment,
  type ParkedTrailer,
} from '../../physics/couplingDock';
import { evaluateDockLevel, stepEcasAutoLevel } from '../../physics/dockLeveling';
import {
  effectiveTagSteered,
  evaluateTrailerAxleLift,
  type TrailerAxleLiftMode,
} from '../../physics/tractionAssist';
import {
  initDriverControlState,
  initGamepadEdgeTracker,
  pollGamepadInput,
  predictVehicleTrajectory,
  stepDriverControls,
  type InputSourceKind,
  type VebStage,
} from '../../physics/driverControls';
import {
  BLOWOUT_ZONE,
  DOWNHILL_FADE_ZONE,
  formatTrackRecord,
  HILL_CLIMB_ZONE,
  initDrivingTests,
  SPLIT_MU_ZONE,
  stepDrivingTests,
  TRACK_PRESETS,
  updateTrackRecord,
  WATER_POOL_ZONE,
  type DrivingTestResult,
  type TrackId,
  type TrackRecords,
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
  type RouteId,
  type RouteReport,
  type RouteRunState,
  type RouteSecuringConfig,
  type Stop1AxleSnapshot,
} from '../../game/route';
import {
  initRouteEventsState,
  stepRouteEvents,
  type RouteEventsState,
  type RouteEventsStepResult,
} from '../../game/routeEvents';
import type { CareerBadgeId, RouteEconomics } from '../../game/career';
import type { ContractCompletionResult, FreightContract } from '../../game/contracts';
import {
  analyzeRouteTelemetry,
  createTelemetryRecorder,
  recordTelemetrySample,
  type EcoCoachReport,
  type RouteTelemetryRecorder,
} from '../../game/telemetry';
import {
  HCT_PRESETS,
  initMultiArticulationState,
  stepMultiArticulation,
  type HctPresetId,
  type MultiArticulationState,
  type MultiArticulationStepOutput,
} from '../../physics/multiArticulation';
import { initTrafficState, stepTraffic, type TrafficDensity, type TrafficPlayerObstacle, type TrafficState } from '../../physics/traffic';
import type { HctEvaluationResult } from '../../regulations/hct';
import { RouteHud, type RouteHudSnapshot } from '../components/RouteHud';
import { buildRouteWorld, type RouteWorld } from './roadMesh';
import { buildTrafficMeshes, type TrafficMeshRig } from './trafficMesh';
import { ackermannAngles, rearSteerAngle } from '../../physics/turning';
import { KEYS, readJson, writeJson } from '../../state/store';
import { capacityProfile, type CapacityResult } from '../../capacity';
import { canPlace, checkPlacement, clampToSpace, snapCm } from '../../cargo/collision';
import type { DoubleDeckConfig } from '../../cargo/doubleDeck';
import { cargoSpaceOf, type RoadClass } from '../../cargo/scenario';
import type { ThermoWallConfig } from '../../cargo/thermoWall';
import { footprint, type CargoItem } from '../../cargo/types';
import { canReachPlace, canTakeOut, corridor, openSides, type AccessSide } from '../../game/access';
import type { SecuringResult } from '../../physics/securing';
import type { LashingPlan } from '../../physics/lashing';
import type { PointLoad } from '../../physics/types';
import { ROAD, type RoadSurface } from '../../physics/road';
import { computeEngineCurvePoints, resolvePowertrain } from '../../physics/powertrain';
import { G } from '../../physics/units';
import type { VehicleProfile } from '../../vehicles/types';
import { applyTrailerSpecOverride, type ChassisLabState } from '../../vehicles/chassisLab';
import { statusColor } from '../components/format';
import { hudItems, t1, t2 } from '../components/limits';
import { PowertrainHud, type PowertrainHudSample, type PowertrainLiveTelemetry } from '../components/PowertrainHud';
import { createDriveAudio, sfx } from '../sound';
import {
  clampDockTarget,
  computeDockCameraPose,
  computeDriveHudBounds,
  computePipLayout,
  DEFAULT_CAMERA_SETTINGS,
  type CameraSettings,
} from './cameraConfig';
import {
  buildAxleLabHandles,
  buildDock,
  buildDrivableForklift,
  buildHctUnits,
  buildPallet,
  buildPalletJack,
  buildTrailer,
  buildTruck,
  buildYard,
  disposeTruckModel,
  Cache,
  palletKey,
  setDoors,
  setSideWallFold,
  setTailLift,
  setTrailerAxleLiftVisual,
  setTrailerCargoVisual,
  setTrailerDockGear,
  setTrailerXray,
  syncDoubleDeckVisual,
  syncThermoWallVisual,
  syncTruckAxleGeometry,
  truckGeometry,
  updateCutaway,
  type AxleHandleTag,
  type DockModel,
  type DrivableForkliftModel,
  type HctUnitsModel,
  type TrailerModel,
  type TruckModel,
  type YardModel,
} from './models';
import { gpuInfo } from './gpu';
import { ledCanvas, snowTexture, tyreTreadTexture, wetRoughnessTexture } from './textures';

/**
 * Grafiknivå: låg (ingen skugga), medel (skuggor), hög (skarpa skuggor, ambient occlusion, glöd, kantutjämning),
 * ultra (för speldatorer med eget grafikkort, t.ex. RTX 3070: 8× MSAA, skuggkarta 8192, fler AO-sampel, speglingar
 * i våt asfalt och is, tätare nederbörd).
 */
export type Quality = 'low' | 'medium' | 'high' | 'ultra';

/** Tid på dygnet (ljussättning). */
export type TimeOfDay = 'day' | 'evening' | 'night';

/** Ljussättning per tid på dygnet. Natten: solen under horisonten, svagt månljus, tända gatlyktor och strålkastare. */
const TOD: Record<
  TimeOfDay,
  {
    skyDir: [number, number, number];
    turbidity: number;
    rayleigh: number;
    lightDir: [number, number, number];
    lightColor: number;
    lightI: number;
    hemiSky: number;
    hemiGround: number;
    hemiI: number;
    env: number;
    envGround: number;
    exposure: number;
    fog: number;
    lamps: number;
    head: number;
  }
> = {
  day: { skyDir: [-18, 34, 22], turbidity: 3.5, rayleigh: 1.4, lightDir: [-18, 34, 22], lightColor: 0xfff1dc, lightI: 2.4, hemiSky: 0xdbe8f5, hemiGround: 0x3a3f45, hemiI: 0.65, env: 0.55, envGround: 0x3a3e44, exposure: 0.95, fog: 0xc4d2de, lamps: 0, head: 0 },
  evening: { skyDir: [-40, 3.2, 16], turbidity: 7, rayleigh: 2.6, lightDir: [-40, 6, 16], lightColor: 0xffa860, lightI: 1.5, hemiSky: 0xe8b894, hemiGround: 0x2a2629, hemiI: 0.32, env: 0.4, envGround: 0x2a2a2e, exposure: 1.05, fog: 0x9c8584, lamps: 40, head: 60 },
  night: { skyDir: [-10, -5, 12], turbidity: 2, rayleigh: 0.6, lightDir: [14, 30, -10], lightColor: 0x9fb4ff, lightI: 0.22, hemiSky: 0x22304a, hemiGround: 0x0a0c0f, hemiI: 0.14, env: 0.12, envGround: 0x0c0e12, exposure: 1.15, fog: 0x0b1119, lamps: 85, head: 240 },
};

/** Vad vågen ska visa när bilen kör iväg (null = kör bara iväg) */
export interface DepartPlan {
  readings: { id: string; kg: number; lifted: boolean }[] | null;
  gross: number | null;
}

/** Inställningar och 4-DOF chassidata för provkörningen på gården */
export interface TestDriveSpec {
  id: number;
  params: DriveCarParams;
  /** Alternativ parameteruppsättning för att kunna lyfta/sänka stödaxeln live under provkörningen */
  altLifted?: {
    axleId: string;
    initiallyLifted: boolean;
    paramsWhenLifted: DriveCarParams;
    paramsWhenDown: DriveCarParams;
  } | null;
  cargoMu: number;
  barU: number | null;
  floorHeight_m: number;
  rollDegPerG: number;
  rollSource: string;
  kF: number;
  kR: number;
  limF: number;
  limR: number;
  /** Förvalt typsläp vid start av provkörning (t.ex. 'box12' i Uppdrag 14) */
  defaultTrailer?: TrailerPresetId;
  /** Förvald sidvind vid start av provkörning (t.ex. 'storm' i Uppdrag 15) */
  defaultWind?: WindPresetId;
  /** Förvald bana vid start av provkörning (t.ex. 'split_mu' i Uppdrag 16) */
  defaultTrack?: TrackId;
  /** Vertikal stödlast S [kg] som redan ingår i params.mass_kg (undviker dubbelräkning när typsläp kopplas) */
  couplingIncludedInTruckMass_kg?: number;
  /** Verklig lastad släpspecifikation från ekipagelastning vid Kajport B (ersätter förvalspreset i provkörningen) */
  loadedTrailerSpec?: TrailerSpec | null;
  /** Ruttläge ("Från kaj till kund", "Vinterfjället" eller "E4 Fjärrexpressen & Högbron") */
  routeMode?: boolean;
  /** Vald svensk rutt (standard 'kaj_till_kund') */
  routeId?: RouteId;
  /** Aktivera dynamiska väghändelser (ATK-kameror, TMA-vägarbeten, korsande älg) */
  routeEventsEnabled?: boolean;
  /** Förvald AI-trafiktäthet i ruttläget */
  trafficDensity?: TrafficDensity;
  /** Aktivt 1–3-ledat vändskive-/HCT-ekipage (semi136, nordic27, bdouble32, adouble34) */
  hctPresetId?: HctPresetId | null;
  /** Enhetsmassor [kg] i ordning framifrån → bakåt för HCT-ekipaget */
  hctUnitMasses_kg?: number[];
  /** Sammanvägd tyngdpunktshöjd över mark per HCT-enhet [m] (tara + last, för F15) */
  hctUnitCogHeights_m?: number[];
  /** Sammanvägt tyngdpunktsavstånd bakom främre koppling per HCT-enhet [m] (tara + last, för P1) */
  hctUnitCogFromHitch_m?: number[];
  /** Lastade kollin per HCT-enhet (för live-vägning vid Polisens kontrollplats & nyttolast i rapport) */
  hctUnitItems?: Record<string, CargoItem[]>;
  /** Vändskive-/kopplingsläge [m] för live-analys */
  hctCouplingPos_m?: number | null;
  /** Totallängd för fordon/ekipage [m] (för BK2-bro och 24 m / 34,5 m längdkontroll) */
  hctTotalLength_m?: number;
  /** HCT-regelutvärdering (TSFS 2025:17) för Polisens flygande kontroll */
  hctEvalResult?: HctEvaluationResult | null;
  /** Aktivt lastbart typsläp & dess kollin (för live-vägning i ruttläget) */
  routeTrailerId?: import('../../trailerUnit').LoadableTrailerId | null;
  routeTrailerItems?: CargoItem[];
  routeTrailerOverride?: import('../../vehicles/chassisLab').TrailerChassisOverride | null;
  /** Kopia av lastade kollin (inkl. stoppnummer) för live-delavlastning vid Stopp 1 i ruttläget */
  routeCargoItems?: CargoItem[];
  /** Spelarens (eller uppdragets) lastsäkringsinställningar för Polisens flygande kontroll */
  routeSecuring?: RouteSecuringConfig | null;
  /** Uttalade HCT-utrustningspremisser (endast uppdrag/kontrakt med följesedel; null i fritt läge) */
  hctPremises?: import('../../trailerUnit').HctEquipmentPremises | null;
  /** Aktivt åkerikontrakt från Frakttavlan (ETA-mål & ev. max G-kraft, v2.3.0) */
  activeContract?: FreightContract | null;
  /** Aktivt däckmönsterdjup från åkeriflottan [mm] (matas direkt in i vattenplaning/grepp, v2.3.0) */
  fleetTreadDepth_mm?: number | null;
}

export interface CompanionUnitView {
  vehicle: VehicleProfile;
  items: CargoItem[];
  label: string;
  targetUnit: 'truck' | 'trailer';
}

export interface Scene3DProps {
  vehicle: VehicleProfile;
  /** Bekräftat läge */
  items: CargoItem[];
  /** Förhandsvisad plats för kollit som dras */
  preview: { id: string; u: number; v: number } | null;
  selectedId: string | null;
  /** Analys inklusive förhandsvisning (skyltar, sviktning) */
  analysis: Analysis;
  roadClass: RoadClass;
  lifted: string[];
  /** Öppningar som får användas; null = ingen åtkomstregel (fri placering) */
  access: AccessSide[] | null;
  depart: DepartPlan | null;
  keysEnabled: boolean;
  quality?: Quality;
  /** Lastsäkringsmarkeringar (null = dolda) */
  securing?: SecuringResult | null;
  /** Provbromsning: nytt u per kolli (glider fram och tillbaka) */
  brakeTest?: { id: number; newU: Record<string, number> } | null;
  /** Provsväng: nytt v per kolli; side = åt vilket håll godset glider */
  curveTest?: { id: number; side: 'left' | 'right'; newV: Record<string, number> } | null;
  /** Surrningsplan som driver både 3D-spännband och realtids-lastfysiken */
  lashing?: LashingPlan | null;
  /** Visa 3D-spännband på skåpet (standard: true när lashing finns – frånkopplat från fysiken så L bara växlar siktbarhet!) */
  showLashing3d?: boolean;
  /** Kollin som säkras av monterade band */
  lashed?: Set<string>;
  /** Spärrbalk(ar) tvärs skåpet vid u [m] */
  bar?: { u: number; count: number } | null;
  /** Väglag: markens utseende, nederbörd och greppet vid körningen till vågen */
  road?: RoadSurface;
  /** Tid på dygnet */
  timeOfDay?: TimeOfDay;
  /** Provkörning på gården (null = av). */
  testDrive?: TestDriveSpec | null;
  /** Händelser under provkörningen: gods glider, välter, krock */
  onDriveEvent?: (e: 'cargo-left' | 'cargo-right' | 'cargo-forward' | 'tipped' | 'collision') => void;
  onDriveEnd?: () => void;
  /** Anropas vid målgång (Stopp 2) i ruttläget för att logga körningen i åkeriets körjournal */
  onRouteCompleted?: (
    report: RouteReport,
    extra?: { ecoCoach: EcoCoachReport; grossTon: number },
  ) => {
    economics: RouteEconomics;
    contractEval?: ContractCompletionResult | null;
    wearSummary?: { tyreWear_mm: number; brakeWear_pct: number } | null;
    balance_kr: number;
    isNewBest: boolean;
    newlyUnlockedBadges: CareerBadgeId[];
  } | void;
  /** Öppna Rutter, Åkeri & Körjournal-modalen (t.ex. direkt från Transportrapporten) */
  onOpenCareer?: () => void;
  camSlot?: HTMLElement | null;
  onSelect: (id: string | null) => void;
  onPreview: (id: string, u: number, v: number, w?: number) => void;
  onCommit: (id: string, u: number, v: number, w?: number) => void;
  onUnload: (id: string) => void;
  onCancel: () => void;
  onRotate: (id: string) => void;
  onBlocked?: (message: string) => void;
  onDepartDone?: () => void;
  /** Dubbla lastplan (bomplan / Plan 2) på aktivt fordon */
  doubleDeck?: DoubleDeckConfig;
  /** Aktivt lastplan vid placering av pallar vid kaj (1 = golv, 2 = bomplan) */
  activeDeckLevel?: 1 | 2;
  /** 2-zons flyttbar isolerad mellanvägg */
  thermoWall?: ThermoWallConfig;
  /** ECAS luftfjädringsjustering vid kaj [mm] (−90..+110) */
  ecasOffset_mm?: number;
  onEcasOffsetChange?: (mm: number) => void;
  /** Öppningsbar 4-bladig viksida (vänster sida) */
  sideWallOpen?: boolean;
  onToggleSideWall?: () => void;
  /** Övrig enhet i tvådelat ekipage som står parkerad bredvid vid Kajport B (z = +5,2 m) */
  companion?: CompanionUnitView | null;
  onSelectUnit?: (unit: 'truck' | 'trailer') => void;
  /** Ytterligare punktlaster (t.ex. vertikal stödlast S på dragkopplingen) för 3D-golvets kapacitetszoner */
  extraLoads?: PointLoad[];
  /** Körbar 3D-motviktstruck / el-pallyft vid lastkajen (Truckläge [Y]) */
  forkliftMode?: 'off' | ForkliftKind;
  onForkliftMode?: (mode: 'off' | ForkliftKind) => void;
  onForkliftCommit?: (id: string, patch: Partial<CargoItem>) => void;
  /** Chassi- & axellabb: visa 3D-draghandtag på hjul och boggigrupper vid kajen */
  axleLabMode?: boolean;
  /** Aktuella chassiändringar (används även live för typsläp under Provkörning) */
  chassisLab?: ChassisLabState;
  /** Indikerar om minst en axel är flyttad i Axellabbet (färgmarkering på HUD-knapp) */
  chassisLabModified?: boolean;
  /** Anropas vid 3D-dragning av enskild axel eller hel axelgrupp vid kajen */
  onAxle3dDrag?: (
    ev: { kind: 'axle'; axleId: string; target_mm: number } | { kind: 'group'; groupId: string; targetCenter_mm: number },
    replace: boolean,
  ) => void;
  /** Kompakt Axellabb-panel som kan fällas ut live inne i Provkörning */
  renderDriveLab?: (activeTrailerId: TrailerPresetId) => ReactNode;
  /** Användarens kamerainställningar (FOV, dämpning, känslighet, fri körkamera, följeavstånd m.m.) */
  cameraSettings?: CameraSettings;
  /** Öppna inställningsdialogen (t.ex. snabbknapp för kamera) */
  onOpenCameraSettings?: () => void;
}

export type View = 'snett' | 'last' | 'sida' | 'ovan';
export const VIEWS: [View, string, string][] = [
  ['snett', 'Översikt', '1'],
  ['last', 'Från kajen', '2'],
  ['sida', 'Sida', '3'],
  ['ovan', 'Ovanifrån', '4'],
];
type DriveCam = 'chase' | 'cab' | 'window' | 'wheel' | 'top';
const DRIVE_CAMS: DriveCam[] = ['chase', 'cab', 'window', 'wheel', 'top'];
const DRIVE_CAM_LABEL: Record<DriveCam, string> = {
  chase: 'Följekamera',
  cab: 'Hyttvy',
  window: 'Sidoruta back',
  wheel: 'Hjulvy',
  top: 'Ovanifrån',
};
type MirrorMode = 'auto' | 'both' | 'left' | 'off';
type TrajectoryMode = 'auto' | 'on' | 'off';

const COL = { good: 0x3fb950, bad: 0xf85149, sel: 0xf0b45a, path: 0x58a6ff };
const SNAP_TOUCH = 0.12;
const SNAP_MOUSE = 0.04;
const DOUBLE_TAP_MS = 320;
/** Illustrativa värden (ingen beräknad fjädringsväg) */
const SAG_FRONT_AT_LIMIT = 0.05;
const TYRE_AT_LIMIT = 0.012;
const AIR_DIP_PER_KG = 4e-6;
/** Dynamisk nigning: sviktning per (Δ axellast / gräns) vid acceleration/inbromsning (illustrativ) */
const SAG_DYN = 0.1;
/** Fjädringens egenfrekvens [rad/s] och dämpning (illustrativa – ger en liten efterfjädring) */
const SPRING_W = 8;
const SPRING_Z = 0.32;

interface Drag {
  id: string;
  pointerId: number;
  fromDock: boolean;
  ox: number;
  oz: number;
  moved: boolean;
  overTruck: boolean;
  overDock: boolean;
  fits: boolean;
  reachable: boolean;
  blockers: string[];
  u: number | null;
  v: number | null;
  w: number;
  blockReason: string | null;
  touch: boolean;
}

interface Anim {
  id: string;
  path: THREE.Vector3[];
  lens: number[];
  total: number;
  speed: number;
  start: number;
  rot0: number;
  rot1: number;
  jack: THREE.Group;
  /** Mål: kroppen (i lastbilen) eller kajen */
  toTruck: boolean;
  local: THREE.Vector3;
}

const fmtKg = (kg: number) => `${Math.round(kg).toLocaleString('sv-SE')} kg`;

function labelCanvas(lines: { text: string; color: string; size: number; weight?: number }[], border: string, w = 512, h = 256): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d')!;
  g.fillStyle = 'rgba(11,15,20,0.9)';
  g.strokeStyle = border;
  g.lineWidth = 12;
  const r = 40;
  g.beginPath();
  g.moveTo(r + 6, 6);
  g.arcTo(w - 6, 6, w - 6, h - 6, r);
  g.arcTo(w - 6, h - 6, 6, h - 6, r);
  g.arcTo(6, h - 6, 6, 6, r);
  g.arcTo(6, 6, w - 6, 6, r);
  g.closePath();
  g.fill();
  g.stroke();
  g.textAlign = 'center';
  const total = lines.reduce((a, l) => a + l.size, 0) + 12 * (lines.length - 1);
  let y = (h - total) / 2;
  for (const l of lines) {
    y += l.size * 0.86;
    g.font = `${l.weight ?? 600} ${l.size}px system-ui, -apple-system, 'Segoe UI', sans-serif`;
    g.fillStyle = l.color;
    g.fillText(l.text, w / 2, y, w - 40);
    y += l.size * 0.14 + 12;
  }
  return c;
}

const spriteLruMap = new WeakMap<Cache, Map<string, THREE.SpriteMaterial>>();
const MAX_SPRITE_CACHE = 96;

function spriteFrom(cache: Cache, key: string, make: () => HTMLCanvasElement, depthTest = false): THREE.Sprite {
  let lru = spriteLruMap.get(cache);
  if (!lru) {
    lru = new Map();
    spriteLruMap.set(cache, lru);
  }
  const fullKey = `sprite${depthTest ? 'D' : ''}${key}`;
  let mat = lru.get(fullKey);
  if (mat) {
    lru.delete(fullKey);
    lru.set(fullKey, mat);
  } else {
    mat = cache.m(fullKey, () => {
      const t = new THREE.CanvasTexture(make());
      t.colorSpace = THREE.SRGBColorSpace;
      return new THREE.SpriteMaterial({ map: t, depthTest, transparent: true });
    });
    lru.set(fullKey, mat);
    while (lru.size > MAX_SPRITE_CACHE) {
      const oldest = lru.entries().next().value as [string, THREE.SpriteMaterial] | undefined;
      if (!oldest) break;
      lru.delete(oldest[0]);
      cache.mat.delete(oldest[0]);
      oldest[1].map?.dispose();
      oldest[1].dispose();
    }
  }
  const s = new THREE.Sprite(mat);
  s.raycast = () => undefined;
  return s;
}

interface Sequence {
  start: number;
  stops: { x: number; label: string; kg: number }[];
  gross: number | null;
  shown: number;
  done: boolean;
  x: number;
  phase: 'doors' | 'drive' | 'dwell' | 'end' | 'stalled';
  profile: MotionSample[] | null;
  segStart: number;
  x0: number;
  arrived: number;
  endAt: number;
  a: number;
  v: number;
  drive: DriveParams;
  /** Axellastförändring per m/s² (ur fysikmotorns kvasistatiska fall) [kg/(m/s²)] och gränser [kg] */
  kF: number;
  kR: number;
  limF: number;
  limR: number;
  a1: number;
  rear: number;
  hudAt: number;
}

interface Three {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  controls: OrbitControls;
  cache: Cache;
  matLib: MaterialLibrary;
  asphaltPbr: AsphaltMaterial;
  truck: TruckModel;
  dock: DockModel;
  yard: YardModel;
  /** Kollin på kajen (världskoordinater) och under förflyttning */
  world: THREE.Group;
  pallets: Map<string, THREE.Group>;
  keys: Map<string, string>;
  labels: THREE.Group;
  marker: THREE.Group;
  zones: THREE.Group;
  path: THREE.Group;
  ghost: THREE.Group;
  info: THREE.Group;
  straps: THREE.Group;
  bars: THREE.Group;
  axleHandles: THREE.Group;
  /** Provkörning pågår */
  driving?: boolean;
  /** Live-backspeglar (vänster & höger, aktiva i Hyttvy, Sidorutavy, backväxel eller med tillkopplat släp) */
  mirrorActive?: boolean;
  mirrorRightActive?: boolean;
  mirrorCam: THREE.PerspectiveCamera;
  mirrorRightCam: THREE.PerspectiveCamera;
  /** 3D-back-/VBG-kopplingskamera (PIP i backväxel eller vid parkerat släp) */
  backupCamActive?: boolean;
  backupCam: THREE.PerspectiveCamera;
  /** Direkt åtkomst till strålkastare och bakre arbetsljus för helljus/arbetsljus */
  headLights: THREE.SpotLight[];
  workPointLight: THREE.PointLight;
  setTimeOfDay: (tod: TimeOfDay) => void;
  /** Uppdatera himmel/dimma i LightingRig efter väglag (clear / rain / snow / ice) */
  setWeather: (road: RoadSurface) => void;
  /** Uppdatera strålkastarkäglornas synlighet och opacitet efter tid på dygnet och väglag */
  updateHeadBeam: (tod: TimeOfDay, road: RoadSurface) => void;
  /** Låt solens skuggkamera följa en punkt (provkörning) */
  follow: (x: number, z: number, y?: number) => void;
  /** Nederbörd (regn/snö) som animeras i varje bildruta, null = uppehåll */
  weather: { obj: THREE.Object3D; update: (dt: number) => void } | null;
  snow: THREE.Texture | null;
  /** Planspegel för våt asfalt och is (bara Ultra) */
  reflector: Reflector | null;
  wetRough: THREE.Texture | null;
  companionRig?: THREE.Object3D | null;
  /** True när körbar motviktstruck/el-pallyft äger sin egen 60 fps-renderloop */
  forklifting?: boolean;
  /** Hoppa direkt till slutet av avfärds-/vägningssekvensen */
  finish?: () => void;
  /** Uppdatera OrbitControls tyst utan att trigga re-entrant change-händelse */
  updateControlsSilent: (resetDamping?: boolean) => void;
  render: () => void;
  kick: () => void;
  anim: {
    sagF: number;
    sagR: number;
    tSagF: number;
    tSagR: number;
    dip: number;
    cam: { p0: THREE.Vector3; p1: THREE.Vector3; t0: THREE.Vector3; t1: THREE.Vector3; start: number; dur: number } | null;
    moves: Anim[];
    /** Fjädringens hastigheter (dämpad svängning) och krängning */
    vF: number;
    vR: number;
    roll: number;
    vRoll: number;
    tRoll: number;
    seq: null | Sequence;
    last: number;
  };
}

export default function Scene3D(props: Scene3DProps) {
  const { vehicle, items, selectedId, analysis } = props;
  const mountRef = useRef<HTMLDivElement>(null);
  const [view, setView] = useState<View>('snett');
  const viewRef = useRef<View>(view);
  viewRef.current = view;
  const camSettingsRef = useRef<CameraSettings>(props.cameraSettings ?? DEFAULT_CAMERA_SETTINGS);
  camSettingsRef.current = props.cameraSettings ?? DEFAULT_CAMERA_SETTINGS;
  const [viewportSize, setViewportSize] = useState<{ w: number; h: number }>(() => ({
    w: typeof window !== 'undefined' ? window.innerWidth : 1280,
    h: typeof window !== 'undefined' ? window.innerHeight : 720,
  }));
  const trackStackRef = useRef<HTMLDivElement>(null);
  const [trackBottomPx, setTrackBottomPx] = useState(124);
  const [webglError, setWebglError] = useState<string | null>(null);
  const [hoverId, setHoverId] = useState<string | null>(null);
  const [axleHoverKey, setAxleHoverKey] = useState<string | null>(null);
  const axleHoverRef = useRef<string | null>(null);
  const [driveLabOpen, setDriveLabOpen] = useState(false);
  const [engineHudOpen, setEngineHudOpen] = useState(false);
  const engineHudOpenRef = useRef(engineHudOpen);
  engineHudOpenRef.current = engineHudOpen;
  const ptHistFlushRef = useRef<(() => void) | null>(null);
  const driveRecenterRef = useRef<(() => void) | null>(null);
  const [ptHistory, setPtHistory] = useState<PowertrainHudSample[]>([]);
  const [tip, setTip] = useState<{ text: string; bad: boolean } | null>(null);
  const axleDragRef = useRef<{
    tag: AxleHandleTag;
    pointerId: number;
    startHitX: number;
    startPosMm: number;
    firstCommit: boolean;
  } | null>(null);
  const [driveHud, setDriveHud] = useState<{ v: number; a: number; a1: number; rear: number } | null>(null);
  const [forkliftHud, setForkliftHud] = useState<{
    kind: ForkliftKind;
    speedKmh: number;
    forkHeight_m: number;
    maxLift_m: number;
    carriedName: string | null;
    carriedKg: number;
    tipRatio: number;
    rearWheelLift: boolean;
    tippedForward: boolean;
    camMode: 'chase' | 'cab' | 'overview';
    msg: string | null;
  } | null>(null);
  const flTouchRef = useRef({
    throttle: 0,
    steer: 0,
    lift: 0,
    brake: false,
    togglePickup: false,
    cycleCam: false,
    resetTipped: false,
  });
  const [departRunning, setDepartRunning] = useState(false);
  const [routeHudSnap, setRouteHudSnap] = useState<RouteHudSnapshot | null>(null);
  const routeUnloadPendingRef = useRef(false);
  const routeRestartPendingRef = useRef(false);
  const routeTrafficCycleRef = useRef(false);
  const [testHud, setTestHud] = useState<{
    v: number;
    ax: number;
    ay: number;
    rollRatio: number | null;
    rollDeg: number;
    betaDeg: number;
    gear: number;
    rpm: number;
    brakeTemp_C: number;
    brakeFade: number;
    skidding: boolean;
    skidMode: 'none' | 'understeer' | 'oversteer';
    wheelspin: boolean;
    wheelLift: boolean;
    tipped: boolean;
    reverse: boolean;
    radius: number;
    cargo: string | null;
    shiftedCount: number;
    tippedCargoCount: number;
    conesKnocked: number;
    gripUsage: number;
    retarderActive: boolean;
    dynFront_kg: number | null;
    dynDrive_kg: number;
    wheelLoads: { front: LiveAxleWheels; drive: LiveAxleWheels; tag: LiveAxleWheels | null };
    tagLiftedLive: boolean;
    lastStop: { kmh: number; dist_m: number } | null;
    absActive: boolean;
    asrActive: boolean;
    escActive: boolean;
    rspActive: boolean;
    escEnabled: boolean;
    gradePct: number;
    sloshIntensity: number;
    sloshCount: number;
    activeTest: { title: string; progress: string } | null;
    testResult: DrivingTestResult | null;
    lastWasRecord: boolean;
    manualGear: number | null;
    airPressure_bar: number;
    lowAirWarn: boolean;
    springBrakeActive: boolean;
    compressorOn: boolean;
    windSpeed_ms: number;
    windLat_kN: number;
    mirrorVisible: boolean;
    diffLock: boolean;
    diffLockActive: boolean;
    steeringFeel_Nm: number;
    muLeft: number;
    muRight: number;
    tyreTemp_C: number;
    hydroplaning: boolean;
    hydroplaningSpeed_kmh: number | null;
    isoRoadClass: IsoRoadClass;
    dlc: number;
    treadDepth_mm: number;
    engineTorque_Nm: number;
    blowout: BlowoutWheel;
    blowoutYawTorque_Nm: number;
    stretchBrakeActive: boolean;
    turboBoost: number;
    vebStage: VebStage;
    retarderLevel: number;
    cruiseEnabled: boolean;
    cruiseTarget_kmh: number;
    downhillCruiseBraking: boolean;
    hillHoldActive: boolean;
    dollyLocked: boolean;
    dollyLockedActive: boolean;
    mirrorRightVisible: boolean;
    mirrorWideAngle: boolean;
    mouseSteerActive: boolean;
    mouseSteerNorm: number;
    steerDeg: number;
    reverseHoldSteer: boolean;
    trajectoryVisible: boolean;
    activeInputSource: InputSourceKind;
    gamepadLabel: string | null;
    driveMode: DriveMode;
    iRollActive: boolean;
    crawlerActive: boolean;
    tractionAssist: boolean;
    tractionAssistActive: boolean;
    tractionTransfer_kg: number;
    trailerAxleLiftMode: TrailerAxleLiftMode;
    trailerAxleLifted: boolean;
    tagReverseLock: boolean;
    blinkerMode: 'off' | 'left' | 'right' | 'hazard';
    blinkOn: boolean;
    highBeam: boolean;
    workLights: boolean;
    backupCamVisible: boolean;
    parkedTrailerLabel: string | null;
    couplingAlign: CouplingAlignment | null;
    onboardScale: { front_t: number; rear_t: number; trailer_t: number | null; total_t: number };
    /** Live friktion μ och tippgräns [m/s²] ur aktuella curParams (uppdateras vid väglagsbyte V / stödaxel L) */
    liveMu: number;
    liveRolloverAy: number | null;
    powertrain: PowertrainLiveTelemetry;
    trailer: {
      id: Exclude<TrailerPresetId, 'none'>;
      isFullTrailer: boolean;
      rearAxles: number;
      loadPreset: TrailerLoadPreset;
      axleLoads: TrailerAxleLoadBreakdown;
      combinationMass_kg: number;
      articulationDeg: number;
      turntableArticulationDeg: number;
      rollDeg: number;
      rwaRatio: number | null;
      skidding: boolean;
      wheelLift: boolean;
      jackknifeWarn: boolean;
      jackknife: boolean;
      tipped: boolean;
      brakeTemp_C: number;
      brakeFade: number;
      airPressure_bar: number;
      emergencyBrakeActive: boolean;
      hydroplaning: boolean;
      couplingCompressive_kN: number;
    } | null;
  } | null>(null);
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
  const [tailLiftMode, setTailLiftMode] = useState<'stowed' | 'level' | 'ground'>('stowed');
  const tailLiftTargetRef = useRef<{ deploy: number; drop: number }>({ deploy: 0, drop: 0 });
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
  const [trackRecords, setTrackRecords] = useState<TrackRecords>(() => readJson<TrackRecords>(KEYS.trackRecords, {}));
  const trackRecordsRef = useRef<TrackRecords>(trackRecords);
  trackRecordsRef.current = trackRecords;
  const isTrailerVehicle =
    vehicle.category === 'full_trailer' ||
    vehicle.category === 'center_axle_trailer' ||
    vehicle.category === 'semi_trailer';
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
  const cycleTailLift = () => {
    if (isTrailerVehicle) return;
    setTailLiftMode((prev) => {
      const next: 'stowed' | 'level' | 'ground' = prev === 'stowed' ? 'level' : prev === 'level' ? 'ground' : 'stowed';
      tailLiftTargetRef.current =
        next === 'stowed' ? { deploy: 0, drop: 0 } : next === 'level' ? { deploy: 1, drop: 0 } : { deploy: 1, drop: 1 };
      sfx.air();
      three.current?.kick();
      return next;
    });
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
  const [touchUi, setTouchUi] = useState(() => typeof window !== 'undefined' && !!window.matchMedia?.('(pointer: coarse)').matches);
  const touchUiRef = useRef(touchUi);
  touchUiRef.current = touchUi;
  const [touchPressed, setTouchPressed] = useState({ left: false, right: false, throttle: false, brake: false, panicBrake: false, retarder: false, stretchBrake: false });
  const [analogSteer, setAnalogSteer] = useState(0);
  const sliderPtrIdRef = useRef<number | null>(null);
  const touchCtrlRef = useRef({
    left: false,
    right: false,
    throttle: false,
    brake: false,
    panicBrake: false,
    retarder: false,
    stretchBrake: false,
    toggleReverse: false,
    toggleTagLift: false,
    steerAnalog: null as number | null,
  });
  useEffect(() => {
    if (touchUi || typeof window === 'undefined') return;
    const onPtr = (e: PointerEvent) => {
      if (e.pointerType === 'touch') setTouchUi(true);
    };
    window.addEventListener('pointerdown', onPtr, { passive: true });
    return () => window.removeEventListener('pointerdown', onPtr);
  }, [touchUi]);
  // Programvarurendering (dator utan grafikkort/drivrutin): använd delad gpuInfo() som frigör sin testkontext direkt.
  const [softwareGL] = useState(() => {
    try {
      if (typeof location !== 'undefined' && new URLSearchParams(location.search).has('hq')) return false;
      return gpuInfo().software;
    } catch {
      return false;
    }
  });
  const quality: Quality = softwareGL && (props.quality === 'high' || props.quality === 'ultra') ? 'medium' : (props.quality ?? 'high');
  const hq = quality === 'high' || quality === 'ultra';
  const ultra = quality === 'ultra';

  const three = useRef<Three | null>(null);
  const propsRef = useRef(props);
  propsRef.current = props;
  const dragRef = useRef<Drag | null>(null);
  const lastTap = useRef<{ id: string; t: number } | null>(null);
  const committed = useRef(new Map<string, { loaded: boolean; u: number; v: number; w: number; rotated: boolean }>());
  const lastRear = useRef<number | null>(null);

  const geo = truckGeometry(vehicle);
  const { W, L, front, floorY, rearEnd } = geo;

  /** Lokal position i lastbilskroppen för ett lastat kolli (fotavtryckets mitt på golvet). */
  const localOf = (it: CargoItem, u = it.u, v = it.v) => {
    const f = footprint({ ...it, u, v });
    return new THREE.Vector3(front + (f.u0 + f.u1) / 2, floorY + it.w, W / 2 - (f.v0 + f.v1) / 2);
  };

  const camPose = (v: View, dockX0: number) => {
    const mount = mountRef.current;
    const aspect = mount && mount.clientHeight > 0 ? mount.clientWidth / mount.clientHeight : 16 / 9;
    const pose = computeDockCameraPose(v, geo, dockX0, aspect, camSettingsRef.current.fovDeg);
    return {
      pos: new THREE.Vector3(pose.pos.x, pose.pos.y, pose.pos.z),
      target: new THREE.Vector3(pose.target.x, pose.target.y, pose.target.z),
      maxDistance: pose.maxDistance,
    };
  };

  // ---------- Init (en gång per fordon) ----------
  useEffect(() => {
    const mount = mountRef.current!;
    const gfxProfile = getGraphicsProfile(quality);
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: !gfxProfile.usePostProcessing,
        alpha: false,
        powerPreference: 'high-performance',
      });
    } catch {
      setWebglError('Spelet kräver WebGL (3D-grafik), som inte är tillgängligt i den här webbläsaren. Uppdatera grafikdrivrutinen eller prova Edge/Chrome.');
      return;
    }
    renderer.setPixelRatio(quality === 'low' ? 1 : Math.min(window.devicePixelRatio, hq ? 2 : 1.5));
    configureRendererForProfile(renderer, gfxProfile, gfxProfile.usePostProcessing);
    mount.appendChild(renderer.domElement);
    Object.assign(renderer.domElement.style, { touchAction: 'none', display: 'block', width: '100%', height: '100%' });

    const cache = new Cache();
    const scene = new THREE.Scene();
    scene.fog = new THREE.Fog(0xc8d6e5, 80, 300);

    // Fysisk nordisk himmel, PMREM-miljökarta och texelsnappade solskuggor (LightingRig)
    const lightingRig = new LightingRig(scene, renderer, quality);
    lightingRig.updateShadowTarget(rearEnd - 2, 0);

    const cs0 = camSettingsRef.current;
    const camera = new THREE.PerspectiveCamera(cs0.fovDeg, 1, 0.1, 400);
    camera.layers.enable(OVERLAY);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = cs0.damping;
    controls.dampingFactor = 0.12;
    controls.rotateSpeed = cs0.rotateSpeed;
    controls.zoomSpeed = cs0.zoomSpeed;
    controls.panSpeed = cs0.panSpeed;
    controls.maxPolarAngle = Math.PI / 2 - 0.03;
    controls.minDistance = 3;
    controls.maxDistance = Math.max(65, Math.round((geo.rearEnd + geo.frontOverhang) * 4.8));
    controls.screenSpacePanning = false;

    const matLib = new MaterialLibrary({ tyreBumpMap: cache.texture('tyreTread', tyreTreadTexture) });
    matLib.setLightSignals({ headlights: false, positionLights: 0.1, brakeLights: 0.11, reverseLights: false });
    const truck = buildTruck(vehicle, geo, cache, matLib);
    scene.add(truck.rig);
    setDoors(truck, 1);
    for (const x of [front + L * 0.3, front + L * 0.75]) {
      const lamp = new THREE.PointLight(0xfff4e0, 6, 6, 1.5);
      lamp.position.set(x, geo.boxTop - 0.35, 0);
      truck.body.add(lamp);
    }
    const dock = buildDock(geo, cache);
    scene.add(dock.group);
    for (const x of [dock.x0 + 2.5, dock.x0 + 7]) {
      const l = new THREE.PointLight(0xf0f6ff, 14, 16, 1.4);
      l.position.set(x, floorY + 4.2, 1);
      scene.add(l);
    }
    const asphaltPbr = new AsphaltMaterial({
      quality,
      maxRendererAnisotropy: renderer.capabilities.getMaxAnisotropy(),
    });
    const yard = buildYard(geo, cache, asphaltPbr.albedoMap, asphaltPbr.material, matLib);
    scene.add(yard.group);
    // Ultra: planspegel strax över marken för våt asfalt och is. Egen skuggare som blandar in speglingen med
    // genomskinlighet (Reflectors standardskuggare ritar helt ogenomskinligt). Spärras när scene.overrideMaterial är
    // satt (GTAO:s normalpass), så att speglingen inte renderas om i fel pass.
    let reflector: Reflector | null = null;
    if (ultra) {
      reflector = new Reflector(new THREE.PlaneGeometry(300, 300), {
        clipBias: 0.003,
        textureWidth: 1024,
        textureHeight: 1024,
        color: 0x8899aa,
        shader: {
          name: 'WetReflector',
          uniforms: { color: { value: null }, tDiffuse: { value: null }, textureMatrix: { value: null }, opacity: { value: 0.22 } },
          vertexShader: `
            uniform mat4 textureMatrix;
            varying vec4 vUv;
            #include <common>
            #include <logdepthbuf_pars_vertex>
            void main() {
              vUv = textureMatrix * vec4( position, 1.0 );
              gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );
              #include <logdepthbuf_vertex>
            }`,
          fragmentShader: `
            uniform vec3 color;
            uniform sampler2D tDiffuse;
            uniform float opacity;
            varying vec4 vUv;
            #include <logdepthbuf_pars_fragment>
            void main() {
              #include <logdepthbuf_fragment>
              vec4 base = texture2DProj( tDiffuse, vUv );
              gl_FragColor = vec4( base.rgb * color, opacity );
              #include <tonemapping_fragment>
              #include <colorspace_fragment>
            }`,
        },
      });
      reflector.rotation.x = -Math.PI / 2;
      reflector.position.set(-30, 0.002, 0);
      reflector.visible = false;
      reflector.raycast = () => undefined;
      const mat = reflector.material as THREE.ShaderMaterial;
      mat.transparent = true;
      mat.depthWrite = false;
      const origBeforeRender = reflector.onBeforeRender.bind(reflector);
      reflector.onBeforeRender = (r, sc, c, g, m, grp) => {
        if (sc.overrideMaterial || c === mirrorCam || c === mirrorRightCam || c === backupCam) return;
        origBeforeRender(r, sc, c, g, m, grp);
      };
      scene.add(reflector);
    }
    // Gatlyktor (tänds på kvällen och natten) och bilens strålkastare
    const lampLights = [-30, -6, rearEnd + 2].map((x) => {
      const l = new THREE.PointLight(0xffd7a0, 0, 34, 1.3);
      l.position.set(x, 6.8, -7.2);
      scene.add(l);
      return l;
    });
    const headLights = [-1, 1].map((sd) => {
      const l = new THREE.SpotLight(0xfff3dc, 0, 70, 0.42, 0.55, 1.2);
      l.position.set(-geo.frontOverhang + 0.05, 1.05, sd * 0.95);
      l.target.position.set(-30, -0.5, sd * 1.5);
      truck.body.add(l, l.target);
      return l;
    });
    // Bromsljus på hög och ultra: röd punktljuskälla precis bakom baklyktorna. Intensiteten följer baklyktans
    // emissive (stark vid inbromsning) och är svagare i dagsljus.
    const brakeLight = hq ? new THREE.PointLight(0xff2020, 0, 12, 1.8) : null;
    if (brakeLight) {
      brakeLight.position.set(rearEnd + 0.1, 0.72, 0);
      truck.body.add(brakeLight);
    }
    // Bakre arbets-/backstrålkastare (tänds med Arbetsljus-knappen [O])
    const workPointLight = new THREE.PointLight(0xeef6ff, 0, 22, 1.4);
    workPointLight.position.set(rearEnd + 0.5, floorY + 0.35, 0);
    truck.body.add(workPointLight);
    let todNow: TimeOfDay = props.timeOfDay ?? 'day';
    // Tid på dygnet: fysisk himmel, PMREM-miljökarta, texelsnappad sol och lokal belysning via LightingRig
    const follow = (x: number, z: number, y = 0) => {
      lightingRig.updateShadowTarget(x, z, y);
    };
    const setWeather = (road: RoadSurface) => {
      lightingRig.setWeather(road === 'wet' ? 'rain' : road === 'snow' ? 'snow' : road === 'ice' ? 'ice' : 'clear');
    };
    const updateHeadBeam = (tod: TimeOfDay, road: RoadSurface) => {
      const misty = road === 'wet' || road === 'snow';
      const op = tod === 'night' ? (misty ? 0.11 : 0.075) : tod === 'evening' ? (misty ? 0.055 : 0.035) : 0;
      truck.headBeam.opacity = op;
      truck.headBeam.visible = truck.headBeam.opacity > 0;
    };
    const setTimeOfDay = (tod: TimeOfDay) => {
      todNow = tod;
      const c = TOD[tod];
      lightingRig.setTimeOfDay(tod);
      renderer.toneMappingExposure = tod === 'day' ? gfxProfile.toneMappingExposure : c.exposure;
      for (const l of lampLights) l.intensity = c.lamps;
      for (const l of headLights) l.intensity = c.head;
      matLib.setLightSignals({
        headlights: tod === 'night' ? true : tod === 'evening' ? 0.72 : false,
        positionLights: tod === 'night' ? 0.85 : tod === 'evening' ? 0.55 : 0.1,
      });
      yard.windowMat.emissiveIntensity = tod === 'night' ? 1.4 : tod === 'evening' ? 0.65 : 0;
      updateHeadBeam(tod, propsRef.current.road ?? 'dry');
      follow(truck.rig.position.x + rearEnd - 2, truck.rig.position.z);
    };
    const setDisplay = (lines: { text: string; color?: string; size?: number }[]) => {
      const old = yard.display.map;
      const t = new THREE.CanvasTexture(ledCanvas(lines));
      t.colorSpace = THREE.SRGBColorSpace;
      yard.display.map = t;
      yard.display.needsUpdate = true;
      old?.dispose();
    };
    setDisplay([{ text: 'AXELVÅG', size: 64 }, { text: 'KÖR UPP', color: '#6be36b', size: 52 }, { text: 'EN AXEL I TAGET', color: '#6be36b', size: 36 }]);

    const world = new THREE.Group();
    scene.add(world);
    const labels = new THREE.Group();
    truck.rig.add(labels);
    const marker = new THREE.Group();
    truck.body.add(marker);
    const zones = new THREE.Group();
    truck.body.add(zones);
    const path = new THREE.Group();
    truck.body.add(path);
    const ghost = new THREE.Group();
    truck.body.add(ghost);
    const info = new THREE.Group();
    scene.add(info);
    const straps = new THREE.Group();
    truck.body.add(straps);
    const bars = new THREE.Group();
    truck.body.add(bars);
    const axleHandles = new THREE.Group();
    truck.rig.add(axleHandles);

    // Efterbehandling (pmndrs postprocessing + n8ao + selektiv HDR-bloom 1.1 + ACES Filmic i ett gemensamt shader-pass;
    // WebGLRenderer har då NoToneMapping för att undvika dubbel tone mapping)
    const postPipeline: PostProcessingPipeline | null = gfxProfile.usePostProcessing
      ? new PostProcessingPipeline(
          renderer,
          scene,
          camera,
          Math.max(1, mount.clientWidth),
          Math.max(1, mount.clientHeight),
          gfxProfile.quality,
        )
      : null;
    // Live vänster & höger konvexa backspeglar (horisontellt spegelvända, aktiva i Hyttvy, Sidorutavy, backning och med släp)
    const mirrorCam = new THREE.PerspectiveCamera(38, 224 / 122, 0.3, 220);
    const mirrorRT = new THREE.WebGLRenderTarget(352, 192, { type: THREE.HalfFloatType });
    const mirrorScene = new THREE.Scene();
    const mirrorOrtho = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    const mirrorQuad = new THREE.Mesh(
      new THREE.PlaneGeometry(2, 2),
      new THREE.MeshBasicMaterial({ map: mirrorRT.texture, side: THREE.DoubleSide }),
    );
    mirrorQuad.scale.x = -1;
    mirrorScene.add(mirrorQuad);

    const mirrorRightCam = new THREE.PerspectiveCamera(38, 224 / 122, 0.3, 220);
    const mirrorRightRT = new THREE.WebGLRenderTarget(352, 192, { type: THREE.HalfFloatType });
    const mirrorRightScene = new THREE.Scene();
    const mirrorRightQuad = new THREE.Mesh(
      new THREE.PlaneGeometry(2, 2),
      new THREE.MeshBasicMaterial({ map: mirrorRightRT.texture, side: THREE.DoubleSide }),
    );
    mirrorRightQuad.scale.x = -1;
    mirrorRightScene.add(mirrorRightQuad);
    // 3D-back-/VBG-kopplingskamera (ej spegelvänd – visar rakt bakåt mot dragkrok & släpögla i backväxel eller nära parkerat släp)
    const backupCam = new THREE.PerspectiveCamera(64, 240 / 136, 0.25, 95);
    const backupRT = new THREE.WebGLRenderTarget(320, 180, { type: THREE.HalfFloatType });
    const backupScene = new THREE.Scene();
    const backupQuad = new THREE.Mesh(
      new THREE.PlaneGeometry(2, 2),
      new THREE.MeshBasicMaterial({ map: backupRT.texture, side: THREE.DoubleSide }),
    );
    backupScene.add(backupQuad);
    let mirrorParity = 0;
    let mirrorPrimedL = false;
    let mirrorPrimedR = false;
    // Cachade viewportmått (uppdateras i ResizeObserver) så render() aldrig tvingar DOM-layout/reflow
    let viewW = Math.max(1, mount.clientWidth);
    let viewH = Math.max(1, mount.clientHeight);

    const render = () => {
      if (brakeLight) brakeLight.intensity = truck.rearLamp.emissiveIntensity > 1 ? (todNow === 'day' ? 1.2 : 4.5) : 0;
      const cwNow = viewW;
      const chNow = viewH;
      const pip = computePipLayout(
        cwNow,
        chNow,
        touchUiRef.current,
        Boolean(three.current?.mirrorActive),
        Boolean(three.current?.mirrorRightActive),
        Boolean(three.current?.backupCamActive),
      );
      const showMirror = pip.leftMirror !== null;
      const showMirrorR = pip.rightMirror !== null;
      const showBackupCam = pip.backupCam !== null;
      if (!showMirror) mirrorPrimedL = false;
      if (!showMirrorR) mirrorPrimedR = false;
      if (showMirror || showMirrorR || showBackupCam) {
        mirrorParity = (mirrorParity + 1) & 1;
        const bothActive = showMirror && showMirrorR;
        const doLeft = showMirror && (hq || !bothActive || !mirrorPrimedL || mirrorParity === 0);
        const doRight = showMirrorR && (hq || !bothActive || !mirrorPrimedR || mirrorParity === 1);
        const wasCabVis = truck.cabInterior.visible;
        truck.cabInterior.visible = false;
        const prevRt = renderer.getRenderTarget();
        if (doLeft) {
          renderer.setRenderTarget(mirrorRT);
          renderer.clear();
          renderer.render(scene, mirrorCam);
          mirrorPrimedL = true;
        }
        if (doRight) {
          renderer.setRenderTarget(mirrorRightRT);
          renderer.clear();
          renderer.render(scene, mirrorRightCam);
          mirrorPrimedR = true;
        }
        if (showBackupCam) {
          renderer.setRenderTarget(backupRT);
          renderer.clear();
          renderer.render(scene, backupCam);
        }
        renderer.setRenderTarget(prevRt);
        truck.cabInterior.visible = wasCabVis;
      }
      // Genomskärningen gäller bara lastningen vid kajen; under provkörning och vägning visas skåpet helt
      if (!three.current?.driving && !(three.current?.anim.seq && !three.current.anim.seq.done)) {
        updateCutaway(truck.panels, camera, truck.rig.position.x);
      }
      updateCutaway(dock.panels, camera, 0);
      if (postPipeline) {
        // Skyltar och markörer (lager 1) ritas efter efterbehandlingen så att de förblir skarpa
        const prevAutoClear = renderer.autoClear;
        camera.layers.disable(OVERLAY);
        postPipeline.render(1 / 60);
        camera.layers.set(OVERLAY);
        renderer.autoClear = false;
        renderer.render(scene, camera);
        renderer.autoClear = prevAutoClear;
        camera.layers.enable(0);
      } else renderer.render(scene, camera);

      if (showMirror || showMirrorR || showBackupCam) {
        const prevTm = renderer.toneMapping;
        const prevAutoClear = renderer.autoClear;
        renderer.toneMapping = THREE.ACESFilmicToneMapping;
        renderer.autoClear = false;
        renderer.setScissorTest(true);
        if (pip.leftMirror) {
          const r = pip.leftMirror;
          renderer.setViewport(r.x, r.y, r.w, r.h);
          renderer.setScissor(r.x, r.y, r.w, r.h);
          renderer.clearDepth();
          renderer.render(mirrorScene, mirrorOrtho);
        }
        if (pip.rightMirror) {
          const r = pip.rightMirror;
          renderer.setViewport(r.x, r.y, r.w, r.h);
          renderer.setScissor(r.x, r.y, r.w, r.h);
          renderer.clearDepth();
          renderer.render(mirrorRightScene, mirrorOrtho);
        }
        if (pip.backupCam) {
          const r = pip.backupCam;
          renderer.setViewport(r.x, r.y, r.w, r.h);
          renderer.setScissor(r.x, r.y, r.w, r.h);
          renderer.clearDepth();
          renderer.render(backupScene, mirrorOrtho);
        }
        renderer.setScissorTest(false);
        renderer.setViewport(0, 0, cwNow, chNow);
        renderer.autoClear = prevAutoClear;
        renderer.toneMapping = prevTm;
      }
    };
    const anim: Three['anim'] = { sagF: 0, sagR: 0, tSagF: 0, tSagR: 0, dip: 0, vF: 0, vR: 0, roll: 0, vRoll: 0, tRoll: 0, cam: null, moves: [], seq: null, last: performance.now() };
    let raf = 0;
    let disposed = false;
    let inTick = false;
    let controlsInternalUpdate = false;
    const clampOrbitTargetIfNeeded = () => {
      const clamped = clampDockTarget(controls.target, geo, dock.x0);
      const dx = clamped.x - controls.target.x;
      const dy = clamped.y - controls.target.y;
      const dz = clamped.z - controls.target.z;
      if (Math.abs(dx) > 1e-4 || Math.abs(dy) > 1e-4 || Math.abs(dz) > 1e-4) {
        controls.target.set(clamped.x, clamped.y, clamped.z);
        camera.position.x += dx;
        camera.position.y += dy;
        camera.position.z += dz;
      }
    };
    const updateControlsSilent = (resetDamping = false) => {
      controlsInternalUpdate = true;
      const prevDamp = controls.enableDamping;
      if (resetDamping) controls.enableDamping = false;
      try {
        controls.update();
      } finally {
        if (resetDamping) controls.enableDamping = prevDamp;
        controlsInternalUpdate = false;
      }
    };
    const tick = (now: number) => {
      raf = 0;
      if (disposed) return;
      inTick = true;
      let active = false;
      try {
        const dt = Math.max(0, Math.min(0.1, (now - anim.last) / 1000));
        anim.last = now;
        // Fjädring: fram följer lasten, bak nivåregleras (luftfjädring) efter en kort dykning
        anim.dip *= Math.exp(-dt / 0.7);
        if (Math.abs(anim.dip) > 1e-4) active = true;
        else anim.dip = 0;
        // Dynamisk nigning vid acceleration/inbromsning (axellastöverföring ur fysikmotorn)
        const sq = anim.seq && !anim.seq.done ? anim.seq : null;
        const dynF = sq ? ((sq.kF * sq.a) / sq.limF) * SAG_DYN : 0;
        const dynR = sq ? ((sq.kR * sq.a) / sq.limR) * SAG_DYN : 0;
        // Dämpad svängning (fjäder + stötdämpare) mot målet
        const spring = (x: number, v: number, target: number): [number, number] => {
          const steps = Math.max(1, Math.ceil(dt / 0.008));
          const h = dt / steps;
          for (let k = 0; k < steps; k++) {
            const acc = -SPRING_W * SPRING_W * (x - target) - 2 * SPRING_Z * SPRING_W * v;
            v += acc * h;
            x += v * h;
          }
          return [x, v];
        };
        const tf = anim.tSagF + dynF;
        const tr = anim.tSagR + anim.dip + dynR;
        [anim.sagF, anim.vF] = spring(anim.sagF, anim.vF, tf);
        [anim.sagR, anim.vR] = spring(anim.sagR, anim.vR, tr);
        [anim.roll, anim.vRoll] = spring(anim.roll, anim.vRoll, anim.tRoll);
        if (Math.abs(anim.sagF - tf) + Math.abs(anim.vF) + Math.abs(anim.sagR - tr) + Math.abs(anim.vR) + Math.abs(anim.roll - anim.tRoll) + Math.abs(anim.vRoll) > 2e-4) active = true;
        const xRear = (propsRef.current.vehicle.axles.at(-1)!.position_mm || 1) / 1000;
        const ecasY = !three.current?.driving && !(anim.seq && !anim.seq.done) ? (propsRef.current.ecasOffset_mm ?? 0) / 1000 : 0;
        truck.body.position.y = -anim.sagF + ecasY;
        truck.body.rotation.z = -Math.atan((anim.sagR - anim.sagF) / xRear);
        truck.body.rotation.x = anim.roll;
        // Öppningsbar 4-bladig viksida på vänster sida (animeras mjukt mellan 0 och 1)
        if (truck.sideWallFold) {
          const swCur = (truck.sideWallFold.group.userData.open01 as number | undefined) ?? 0;
          const swGoal =
            !three.current?.driving && !(anim.seq && !anim.seq.done) && propsRef.current.sideWallOpen ? 1 : 0;
          const swNext = swCur + Math.max(-1.8 * dt, Math.min(1.8 * dt, swGoal - swCur));
          truck.sideWallFold.group.userData.open01 = swNext;
          setSideWallFold(truck, swNext);
          if (Math.abs(swNext - swGoal) > 1e-3) active = true;
        }
        // Kamera (förinställd mjuk förflyttning + OrbitControls-dämpning vid kajen)
        if (anim.cam) {
          const t = Math.max(0, Math.min(1, (now - anim.cam.start) / anim.cam.dur));
          if (t > 0) {
            const e = t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2;
            camera.position.lerpVectors(anim.cam.p0, anim.cam.p1, e);
            controls.target.lerpVectors(anim.cam.t0, anim.cam.t1, e);
            // Nollställ eventuell kvarvarande dämpningsrörelse utan att trigga re-entrant 'change'
            updateControlsSilent(true);
          }
          if (t >= 1) anim.cam = null;
          else active = true;
        } else if (
          controls.enabled &&
          controls.enableDamping &&
          !three.current?.driving &&
          !three.current?.forklifting
        ) {
          const pPrevX = camera.position.x;
          const pPrevY = camera.position.y;
          const pPrevZ = camera.position.z;
          const tPrevX = controls.target.x;
          const tPrevY = controls.target.y;
          const tPrevZ = controls.target.z;
          updateControlsSilent(false);
          if (!(anim.seq && !anim.seq.done)) clampOrbitTargetIfNeeded();
          const moved =
            Math.abs(camera.position.x - pPrevX) +
            Math.abs(camera.position.y - pPrevY) +
            Math.abs(camera.position.z - pPrevZ) +
            Math.abs(controls.target.x - tPrevX) +
            Math.abs(controls.target.y - tPrevY) +
            Math.abs(controls.target.z - tPrevZ);
          if (moved > 5e-4) active = true;
        }
        // Pallyftar
        for (const m of [...anim.moves]) {
          const pal = three.current?.pallets.get(m.id);
          const dist = ((now - m.start) / 1000) * m.speed;
          const done = dist >= m.total || !pal;
          if (pal) {
            let d = Math.min(dist, m.total);
            let k = 0;
            while (k < m.lens.length - 1 && d > m.lens[k]!) d -= m.lens[k++]!;
            const a = m.path[k]!;
            const b = m.path[k + 1]!;
            const f = m.lens[k]! > 0 ? Math.min(1, d / m.lens[k]!) : 1;
            const p = a.clone().lerp(b, f);
            p.y += 0.03;
            pal.position.copy(p);
            pal.rotation.y = m.rot0 + (m.rot1 - m.rot0) * Math.min(1, dist / m.total);
            m.jack.position.set(p.x + 0.62, a.y + (b.y - a.y) * f, p.z);
          }
          if (done) {
            anim.moves = anim.moves.filter((x) => x !== m);
            world.remove(m.jack);
            if (pal) {
              if (m.toTruck) {
                truck.body.add(pal);
                pal.position.copy(m.local);
              } else {
                world.add(pal);
                pal.position.copy(m.local);
              }
              pal.rotation.y = m.rot1;
              sfx.place();
            }
          } else active = true;
        }
        // Nederbörd & vindrutetorkare
        const wx = three.current?.weather;
        if (wx) {
          wx.update(dt);
          const rdDock = propsRef.current.road ?? 'dry';
          if (truck.wipers.length && !three.current?.driving) {
            const speedW = rdDock === 'wet' ? 3.8 : 2.3;
            const ang = Math.sin((now / 1000) * speedW) * 0.58 - 0.58;
            for (const wp of truck.wipers) wp.rotation.x = ang;
          }
          active = true;
        } else if (truck.wipers.length && !three.current?.driving) {
          for (const wp of truck.wipers) wp.rotation.x = -1.18;
        }
        // Underhängd bakgavellyft: mjuk sekvens (vid sänkning skjut ut först; vid infällning lyft upp först)
        const tlCur = (truck.tailLift.slider.userData.animState as { deploy: number; drop: number } | undefined) ?? { deploy: 0, drop: 0 };
        truck.tailLift.slider.userData.animState = tlCur;
        const inForklift = Boolean(propsRef.current.forkliftMode && propsRef.current.forkliftMode !== 'off');
        const forceStow = Boolean(three.current?.driving || (anim.seq && !anim.seq.done) || dragRef.current || inForklift || isTrailerVehicle);
        const tlGoal = forceStow ? { deploy: 0, drop: 0 } : tailLiftTargetRef.current;
        const stepRate = 1.65 * dt;
        if (tlGoal.deploy > tlCur.deploy) {
          tlCur.deploy = Math.min(tlGoal.deploy, tlCur.deploy + stepRate);
        } else if (tlGoal.drop < tlCur.drop) {
          tlCur.drop = Math.max(tlGoal.drop, tlCur.drop - stepRate);
        } else if (tlGoal.drop > tlCur.drop && tlCur.deploy >= 0.98) {
          tlCur.drop = Math.min(tlGoal.drop, tlCur.drop + stepRate);
        } else if (tlGoal.deploy < tlCur.deploy && tlCur.drop <= 0.02) {
          tlCur.deploy = Math.max(tlGoal.deploy, tlCur.deploy - stepRate);
        }
        setTailLift(truck, tlCur.deploy, tlCur.drop);
        if (!three.current?.driving && !(anim.seq && !anim.seq.done)) {
          truck.rig.position.x = -tlCur.deploy * 1.68;
          if (tlCur.deploy > 0.01) {
            dock.lip.rotation.z = tlCur.deploy * 1.25;
          } else {
            const ecasMmNow = propsRef.current.ecasOffset_mm ?? 0;
            const dl = evaluateDockLevel(floorY, ecasMmNow, { dockHeight_m: floorY });
            dock.lip.rotation.z = Math.max(-0.45, Math.min(0.45, -dl.slopeRad * 1.6));
          }
        }
        if (Math.abs(tlCur.deploy - tlGoal.deploy) + Math.abs(tlCur.drop - tlGoal.drop) > 1e-3) active = true;

        // Avfärd och vägning
        if (anim.seq && !anim.seq.done) {
          active = runSequence(now) || active;
        }
        if (active && !three.current?.driving) yard.forklift.update(now / 1000);
        // I truckläge ritar truckens egen 60 fps-loop scenen – undvik dubbelrendering under nederbörd
        if (!three.current?.forklifting) render();
      } finally {
        inTick = false;
      }
      // Garanti: schemalägg högst EN enda requestAnimationFrame åt gången (förhindrar 2^N RAF-förgrening!)
      if (active && !disposed && raf === 0) raf = requestAnimationFrame(tick);
    };
    const kick = () => {
      if (disposed) return;
      if (raf === 0) {
        anim.last = performance.now();
        raf = requestAnimationFrame(tick);
      }
    };

    /**
     * Avfärd: dörrar stängs (0–0,9 s), sedan körning till vågen enligt längsdynamiken (motoreffekt ur registret,
     * friktion på drivaxeln, rullmotstånd, inbromsning) och stopp vid varje axel (1,1 s). Returnerar om aktiv.
     */
    const startSegment = (s: Sequence, now: number) => {
      const target = s.stops.length ? s.stops[s.shown]!.x : -45;
      s.x0 = s.x;
      s.profile = motionProfile(Math.max(0, s.x - target), s.drive);
      s.segStart = now;
      s.phase = 'drive';
    };
    const runSequence = (now: number): boolean => {
      const s = anim.seq!;
      const t = (now - s.start) / 1000;
      setDoors(truck, Math.max(0, 1 - t / 0.9));
      dock.lip.rotation.z = -Math.min(1, t / 0.9) * (Math.PI / 2);
      if (t < 1.0) return true;
      if (s.phase === 'doors') startSegment(s, now);
      if (s.phase === 'stalled') return false;
      if (s.phase === 'drive') {
        const ts = (now - s.segStart) / 1000;
        const m = sampleAt(s.profile!, ts);
        s.x = s.x0 - m.x;
        s.a = m.a;
        s.v = m.v;
        truck.rig.position.x = s.x;
        follow(s.x + rearEnd - 2, 0);
        spinWheels(-s.x);
        truck.rearLamp.emissiveIntensity = m.a < 0 ? 2.5 : 0.35;
        if (now - s.hudAt > 120) {
          s.hudAt = now;
          setDriveHud({ v: m.v, a: m.a, a1: s.a1 + s.kF * m.a, rear: s.rear + s.kR * m.a });
        }
        if (ts >= s.profile![s.profile!.length - 1]!.t) {
          s.a = 0;
          s.v = 0;
          truck.rearLamp.emissiveIntensity = 2.5;
          const target = s.stops[s.shown]?.x ?? -45;
          if (s.x > target + 1e-6) {
            s.phase = 'stalled';
            propsRef.current.onBlocked?.('Bilen nådde inte vågen. Tryck Enter för att hoppa över körningen.');
            return false;
          }
          if (s.stops.length === 0) {
            s.done = true;
            setDepartRunning(false);
            setDriveHud(null);
            propsRef.current.onDepartDone?.();
            return false;
          }
          s.phase = 'dwell';
          s.arrived = now;
          const next = s.stops[s.shown]!;
          setDisplay([
            { text: 'AXELVÅG', size: 44 },
            { text: next.label, color: '#ffb23a', size: 50 },
            { text: `${Math.round(next.kg).toLocaleString('sv-SE')} kg`, size: 76 },
          ]);
          setDriveHud({ v: 0, a: 0, a1: s.a1, rear: s.rear });
          sfx.beep();
        }
        return true;
      }
      if (s.phase === 'dwell') {
        if (now - s.arrived > 1100) {
          s.shown++;
          if (s.shown >= s.stops.length) {
            if (s.gross !== null)
              setDisplay([
                { text: 'BRUTTO', size: 48 },
                { text: `${Math.round(s.gross).toLocaleString('sv-SE')} kg`, size: 76 },
                { text: 'VÄGNING KLAR', color: '#6be36b', size: 38 },
              ]);
            s.phase = 'end';
            s.endAt = now + 1400;
          } else startSegment(s, now);
        }
        return true;
      }
      if (now > s.endAt) {
        s.done = true;
        setDepartRunning(false);
        setDriveHud(null);
        propsRef.current.onDepartDone?.();
        return false;
      }
      return true;
    };
    const spinWheels = (dist: number) => {
      for (const axle of truck.axles) {
        if (propsRef.current.lifted.includes(axle.id)) continue;
        for (const wheel of axle.spinners) wheel.rotation.z = dist / axle.R;
      }
      truck.propShaft.rotation.x = (dist / 0.5) * 2.64;
    };

    const resize = () => {
      const w = Math.max(1, mount.clientWidth);
      const h = Math.max(1, mount.clientHeight);
      viewW = w;
      viewH = h;
      renderer.setSize(w, h, false);
      postPipeline?.resize(w, h);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      setViewportSize((prev) => (prev.w === w && prev.h === h ? prev : { w, h }));
      render();
    };
    const ro = new ResizeObserver(resize);
    ro.observe(mount);
    let clampingTarget = false;
    controls.addEventListener('start', () => {
      // Avbryt pågående kameraförflyttning omedelbart när spelaren själv drar eller zoomar
      anim.cam = null;
    });
    controls.addEventListener('change', () => {
      // Kör aldrig re-entrant inifrån tick() eller updateControlsSilent() – annars kan RAF förgrenas!
      if (controlsInternalUpdate || inTick || clampingTarget) return;
      if (!three.current?.driving && !three.current?.forklifting && !(anim.seq && !anim.seq.done) && !anim.cam) {
        clampingTarget = true;
        clampOrbitTargetIfNeeded();
        clampingTarget = false;
      }
      // Samla alltid ihop högfrekventa mus-/hjulevents (500–1000 Hz) till högst en rendering per bildruta
      if (controls.enabled && !three.current?.driving && !three.current?.forklifting) {
        kick();
      }
    });

    three.current = { renderer, scene, camera, mirrorCam, mirrorRightCam, backupCam, headLights, workPointLight, controls, cache, matLib, asphaltPbr, truck, dock, yard, world, pallets: new Map(), keys: new Map(), labels, marker, zones, path, ghost, info, straps, bars, axleHandles, reflector, wetRough: null, weather: null, setTimeOfDay, setWeather, updateHeadBeam, follow, snow: null, updateControlsSilent, render, kick, anim };
    const start = camPose(viewRef.current, dock.x0);
    controls.maxDistance = start.maxDistance;
    camera.position.copy(start.pos);
    controls.target.copy(start.target);
    updateControlsSilent(true);
    resize();

    // ---------- Pekare ----------
    const raycaster = new THREE.Raycaster();
    const ndc = new THREE.Vector2();
    const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -(floorY + 0.4));
    const pointer = (e: PointerEvent) => {
      const r = renderer.domElement.getBoundingClientRect();
      ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
      raycaster.setFromCamera(ndc, camera);
    };
    const hitPlane = (yLevel?: number) => {
      const p = new THREE.Vector3();
      const pl = yLevel === undefined ? plane : new THREE.Plane(new THREE.Vector3(0, 1, 0), -yLevel);
      return raycaster.ray.intersectPlane(pl, p) ? p : null;
    };
    const pickAxleHandle = (): AxleHandleTag | null => {
      if (!propsRef.current.axleLabMode || !axleHandles.visible || axleHandles.children.length === 0) return null;
      const hits = raycaster.intersectObjects(axleHandles.children, true);
      for (const h of hits) {
        let o: THREE.Object3D | null = h.object;
        while (o && !o.userData.axleHandle) o = o.parent;
        if (o?.userData.axleHandle) return o.userData.axleHandle as AxleHandleTag;
      }
      return null;
    };
    const pick = (): THREE.Object3D | null => {
      const t = three.current!;
      const hits = raycaster.intersectObjects([...t.pallets.values()], true);
      for (const h of hits) {
        let o: THREE.Object3D | null = h.object;
        while (o && !o.userData.itemId) o = o.parent;
        if (o) return o;
      }
      return null;
    };
    const space = () => cargoSpaceOf(propsRef.current.vehicle);

    const showZones = (item: CargoItem, cap: CapacityResult) => {
      zones.clear();
      const step = cap.points.length > 1 ? cap.points[1]!.u - cap.points[0]!.u : 0.1;
      const ok = cache.basic(COL.good, { transparent: true, opacity: 0.3, depthWrite: false });
      const bad = cache.basic(COL.bad, { transparent: true, opacity: 0.24, depthWrite: false });
      const unk = cache.basic(0xa371f7, { transparent: true, opacity: 0.24, depthWrite: false });
      const unknown = !cap.baseAllowed && cap.baseProblems.some((p) => p.includes('kan inte fastställas'));
      for (const pnt of cap.points) {
        const good = cap.baseAllowed && pnt.kg >= item.mass;
        const seg = new THREE.Mesh(cache.plane(step, W), good ? ok : unknown ? unk : bad);
        seg.rotation.x = -Math.PI / 2;
        seg.position.set(front + Math.min(L - step / 2, Math.max(step / 2, pnt.u)), floorY + 0.006, 0);
        seg.raycast = () => undefined;
        zones.add(seg);
      }
    };

    /** Rita korridoren från öppningen till målet och markera hinder. */
    const showPath = (item: CargoItem, u: number, v: number, side: AccessSide | null, blockers: CargoItem[], fits: boolean) => {
      path.clear();
      const sides = propsRef.current.access;
      if (!sides) return;
      const f = footprint({ ...item, u, v });
      const s = side ?? sides[0] ?? 'rear';
      const c = corridor(f, s, space());
      const ok = fits && blockers.length === 0;
      const mat = cache.basic(ok ? 0x58a6ff : COL.bad, { transparent: true, opacity: 0.9, depthWrite: false });
      const fill = cache.basic(ok ? 0x58a6ff : COL.bad, { transparent: true, opacity: 0.12, depthWrite: false });
      const len = c.u1 - c.u0;
      const wid = c.v1 - c.v0;
      const cxl = front + (c.u0 + c.u1) / 2;
      const czl = W / 2 - (c.v0 + c.v1) / 2;
      const floorFill = new THREE.Mesh(cache.plane(len, wid), fill);
      floorFill.rotation.x = -Math.PI / 2;
      floorFill.position.set(cxl, floorY + 0.012, czl);
      path.add(floorFill);
      const lines: [number, number, number, number][] =
        s === 'rear'
          ? [
              [cxl, len, W / 2 - c.v0, 0.03],
              [cxl, len, W / 2 - c.v1, 0.03],
            ]
          : [
              [front + c.u0, 0.03, czl, wid],
              [front + c.u1, 0.03, czl, wid],
            ];
      for (const [x, lx, z, lz] of lines) {
        const b = new THREE.Mesh(cache.box(lx, 0.02, lz), mat);
        b.position.set(x, floorY + 0.015, z);
        path.add(b);
      }
      for (const o of path.children) o.raycast = () => undefined;
      // Hinder markeras
      const t = three.current!;
      for (const [id, g] of t.pallets) setOutline(g, blockers.some((b) => b.id === id) ? COL.bad : null);
    };

    const clearDragVisuals = () => {
      zones.clear();
      path.clear();
      ghost.clear();
      const t = three.current;
      if (t) for (const g of t.pallets.values()) setOutline(g, null);
      setTip(null);
    };

    const onDown = (e: PointerEvent) => {
      const P = propsRef.current;
      if (P.testDrive || (P.forkliftMode && P.forkliftMode !== 'off')) return;
      if (P.depart) {
        if (anim.seq && !anim.seq.done) finishSequence();
        return;
      }
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      pointer(e);
      const axTag = pickAxleHandle();
      if (axTag && P.onAxle3dDrag) {
        const hit = hitPlane(axTag.y);
        if (hit) {
          controls.enabled = false;
          renderer.domElement.setPointerCapture(e.pointerId);
          renderer.domElement.style.cursor = 'ew-resize';
          const vNow = P.vehicle;
          let startPosMm = 0;
          if (axTag.kind === 'axle') {
            startPosMm = vNow.axles.find((a) => a.id === axTag.id)?.position_mm ?? 0;
          } else {
            const grp = vNow.groups.find((g) => g.id === axTag.id);
            const members = (grp?.axleIds ?? [])
              .map((id) => vNow.axles.find((a) => a.id === id))
              .filter((a): a is NonNullable<typeof a> => Boolean(a));
            if (members.length) {
              const xs = members.map((m) => m.position_mm);
              startPosMm = Math.round((Math.min(...xs) + Math.max(...xs)) / 2);
            }
          }
          axleDragRef.current = {
            tag: axTag,
            pointerId: e.pointerId,
            startHitX: hit.x,
            startPosMm,
            firstCommit: true,
          };
          setTip({ text: `Drar ${axTag.label} längs chassit…`, bad: false });
          sfx.lift();
          return;
        }
      }
      const obj = pick();
      if (!obj) {
        const compRig = three.current?.companionRig;
        if (compRig && P.companion && P.onSelectUnit) {
          const compHits = raycaster.intersectObject(compRig, true);
          if (compHits.length > 0) {
            P.onSelectUnit(P.companion.targetUnit);
            return;
          }
        }
        lastTap.current = null;
        return;
      }
      const id = obj.userData.itemId as string;
      const it = P.items.find((i) => i.id === id);
      if (!it) return;
      // Pågående pallyftsanimation för kollit avslutas direkt
      const mv = anim.moves.find((m) => m.id === id);
      if (mv) mv.start = -1e9;
      P.onSelect(id);
      const now = performance.now();
      if (it.loaded && lastTap.current?.id === id && now - lastTap.current.t < DOUBLE_TAP_MS) {
        lastTap.current = null;
        if (!it.fixed) P.onRotate(id);
        return;
      }
      lastTap.current = { id, t: now };
      if (it.fixed) return;
      if (it.loaded && P.access) {
        const r = canTakeOut(it, P.items, space(), P.access);
        if (!r.ok) {
          P.onBlocked?.(`${it.name} kan inte tas ut – ${r.blockedBy.slice(0, 3).map((b) => b.name).join(', ')} står i vägen. Flytta det godset först.`);
          return;
        }
      }
      const p = hitPlane();
      if (!p) return;
      controls.enabled = false;
      tailLiftTargetRef.current = { deploy: 0, drop: 0 };
      setTailLiftMode('stowed');
      truck.rig.position.x = 0;
      dock.lip.rotation.z = 0;
      renderer.domElement.setPointerCapture(e.pointerId);
      renderer.domElement.style.cursor = 'grabbing';
      // Målmarkeringen följer pekaren (pallen står kvar tills pallyften hämtar den) – ingen greppförskjutning.
      dragRef.current = {
        id,
        pointerId: e.pointerId,
        fromDock: !it.loaded,
        ox: 0,
        oz: 0,
        moved: false,
        overTruck: it.loaded,
        overDock: !it.loaded,
        fits: true,
        reachable: true,
        blockers: [],
        u: null,
        v: null,
        w: P.doubleDeck?.enabled && P.activeDeckLevel === 2 ? P.doubleDeck.deckHeight_m : 0,
        blockReason: null,
        touch: e.pointerType !== 'mouse',
      };
      setOutline(obj as THREE.Group, COL.path);
      sfx.lift();
      try {
        const others = P.items.map((i) => (i.id === id ? { ...i, loaded: false } : i));
        showZones(it, capacityProfile(P.vehicle, others, { roadClass: P.roadClass, lifted: P.lifted, extraLoads: P.extraLoads }));
      } catch {
        zones.clear();
      }
      render();
    };

    const onMove = (e: PointerEvent) => {
      const P0 = propsRef.current;
      if (P0.forkliftMode && P0.forkliftMode !== 'off') return;
      const ad = axleDragRef.current;
      if (ad) {
        if (e.pointerId !== ad.pointerId) return;
        pointer(e);
        const hit = hitPlane(ad.tag.y);
        if (!hit || !P0.onAxle3dDrag) return;
        const dxMm = Math.round(((hit.x - ad.startHitX) * 1000) / 10) * 10;
        const replace = !ad.firstCommit;
        ad.firstCommit = false;
        if (ad.tag.kind === 'axle') {
          const target_mm = ad.startPosMm + dxMm;
          P0.onAxle3dDrag({ kind: 'axle', axleId: ad.tag.id, target_mm }, replace);
          setTip({
            text: `${ad.tag.id}: ${target_mm.toLocaleString('sv-SE')} mm (${dxMm >= 0 ? '+' : '−'}${Math.abs(dxMm)} mm)`,
            bad: false,
          });
        } else {
          P0.onAxle3dDrag({ kind: 'group', groupId: ad.tag.id, targetCenter_mm: ad.startPosMm + dxMm }, replace);
          setTip({
            text: `${ad.tag.label}: centrum ${(ad.startPosMm + dxMm).toLocaleString('sv-SE')} mm (${dxMm >= 0 ? '+' : '−'}${Math.abs(dxMm)} mm)`,
            bad: false,
          });
        }
        return;
      }
      const d = dragRef.current;
      if (d && e.pointerId !== d.pointerId) return;
      pointer(e);
      if (!d) {
        if (e.pointerType === 'mouse' && !propsRef.current.depart && !propsRef.current.testDrive) {
          const axTag = pickAxleHandle();
          if (axTag) {
            const k = `${axTag.kind}:${axTag.id}`;
            renderer.domElement.style.cursor = 'ew-resize';
            if (axleHoverRef.current !== k) {
              axleHoverRef.current = k;
              setAxleHoverKey(k);
              setTip({ text: `Dra längs ramen: ${axTag.label}`, bad: false });
            }
            setHoverId((h) => (h === null ? h : null));
            return;
          }
          if (axleHoverRef.current !== null) {
            axleHoverRef.current = null;
            setAxleHoverKey(null);
            setTip(null);
          }
          const o = pick();
          const id = (o?.userData.itemId as string | undefined) ?? null;
          renderer.domElement.style.cursor = id ? 'grab' : '';
          setHoverId((h) => (h === id ? h : id));
        }
        return;
      }
      const p = hitPlane();
      if (!p) return;
      const P = propsRef.current;
      const it = P.items.find((i) => i.id === d.id);
      if (!it) return;
      lastTap.current = null;
      const f = footprint({ ...it, u: 0, v: 0 });
      const lu = f.u1 - f.u0;
      const lv = f.v1 - f.v0;
      const gx = p.x - d.ox;
      const gz = p.z - d.oz;
      const t = three.current!;
      const overDock = gx > t.dock.x0 + 0.5 && gx < t.dock.area.x1 && gz > t.dock.area.z0 && gz < t.dock.area.z1;
      const overTruck = !overDock && gx > front - 0.6 && gx < rearEnd + 0.4 && Math.abs(gz) < W / 2 + 0.6;
      let u: number | null = null;
      let v: number | null = null;
      const wTarget = P.doubleDeck?.enabled && P.activeDeckLevel === 2 ? P.doubleDeck.deckHeight_m : 0;
      let fits = false;
      let reachable = false;
      let blockReason: string | null = null;
      let blockers: CargoItem[] = [];
      const sp = space();
      ghost.clear();
      if (overTruck) {
        // mitt → hörn: u från framstammen, v från vänster vägg (z = B/2 − v)
        ({ u, v } = clampToSpace(it, snapCm(gx - front - lu / 2), snapCm(W / 2 - gz - lv / 2), sp));
        const us = [0, sp.length - lu];
        const vs = [0, sp.width - lv];
        for (const o of P.items) {
          if (o.id === it.id || !o.loaded) continue;
          const g = footprint(o);
          us.push(g.u1, g.u0 - lu);
          vs.push(g.v1, g.v0 - lv);
        }
        const snap = d.touch ? SNAP_TOUCH : SNAP_MOUSE;
        const near = (val: number, c: number[]) => c.reduce((b, x) => (Math.abs(x - val) < Math.abs(b - val) && Math.abs(x - val) < snap ? x : b), val);
        u = snapCm(near(u, us));
        v = snapCm(near(v, vs));
        const placeOpts = { doubleDeck: P.doubleDeck, thermoWall: P.thermoWall };
        const cand: CargoItem = { ...it, loaded: true, u, v, w: wTarget };
        fits = canPlace(cand, u, v, P.items, sp, undefined, placeOpts);
        if (!fits) {
          const allTest = P.items.map((o) => (o.id === it.id ? cand : o));
          const probs = checkPlacement(allTest, sp, placeOpts).filter((pr) => pr.itemId === it.id);
          blockReason = probs[0]?.message ?? 'Krockar med en annan pall eller väggen.';
        }
        let side: AccessSide | null = null;
        if (P.access) {
          // Kollin på Plan 2 eller vid öppen viksida får fri åtkomst ovanför golvpallar / genom viksida
          const effAccess: AccessSide[] =
            P.sideWallOpen && P.vehicle.bodyAccess?.left && !P.access.includes('left')
              ? [...P.access, 'left']
              : P.access;
          const sameLevelItems = P.items.filter((o) => Math.abs(o.w - wTarget) < 0.25);
          const r = canReachPlace(cand, u, v, sameLevelItems, sp, effAccess);
          reachable = r.ok;
          side = r.side;
          blockers = r.blockedBy;
        } else reachable = true;
        // Målmarkering
        const okAll = fits && reachable;
        const gm = cache.basic(okAll ? COL.good : COL.bad, { transparent: true, opacity: 0.28, depthWrite: false });
        const box = new THREE.Mesh(cache.box(lu, it.height, lv), gm);
        const lp = localOf(cand, u, v);
        box.position.set(lp.x, lp.y + it.height / 2, lp.z);
        box.raycast = () => undefined;
        const edges = new THREE.LineSegments(cache.edges(lu, it.height, lv), cache.line(okAll ? COL.good : COL.bad));
        edges.position.copy(box.position);
        edges.raycast = () => undefined;
        ghost.add(box, edges);
        showPath(cand, u, v, side, blockers, fits);
        if (okAll) P.onPreview(it.id, u, v, wTarget);
        else P.onCancel();
        setTip(
          !fits
            ? { text: blockReason ?? 'Krockar med en annan pall eller väggen.', bad: true }
            : !reachable
              ? { text: `Vägen in är blockerad av ${blockers.slice(0, 2).map((b) => b.name).join(', ')}${blockers.length > 2 ? ' m.fl.' : ''} – lasta framifrån och bakåt.`, bad: true }
              : wTarget > 0.1
                ? { text: `Plan 2 (bomplan ${wTarget.toLocaleString('sv-SE', { maximumFractionDigits: 2 })} m): släpp för att placera på övervåningen.`, bad: false }
                : { text: 'Grönt golv: här kan pallens mitt stå utan att någon gräns överskrids. Blå korridor: pallyftens väg in.', bad: false },
        );
      } else {
        path.clear();
        for (const g of t.pallets.values()) if (g.userData.itemId !== it.id) setOutline(g, null);
        P.onCancel();
        if (overDock) {
          const s = t.dock.slot(P.items.findIndex((x) => x.id === it.id));
          const gm = cache.basic(COL.good, { transparent: true, opacity: 0.25, depthWrite: false });
          const box = new THREE.Mesh(cache.box(lu, 0.05, lv), gm);
          // Markeringen ligger i kroppens koordinater – räkna om från världen
          const wpos = new THREE.Vector3(s.x, floorY + 0.03, s.z);
          t.truck.body.worldToLocal(wpos);
          box.position.copy(wpos);
          box.raycast = () => undefined;
          ghost.add(box);
          setTip(d.fromDock ? null : { text: 'Släpp för att ställa tillbaka pallen på kajen.', bad: false });
        } else setTip(null);
      }
      dragRef.current = { ...d, moved: true, overDock, overTruck, fits, reachable, blockers: blockers.map((b) => b.name), u, v, w: wTarget, blockReason };
      // Samla ihop snabba musrörelser till högst 1 rendering per skärmuppdatering
      kick();
    };

    const onUp = (e: PointerEvent) => {
      const P = propsRef.current;
      if (P.forkliftMode && P.forkliftMode !== 'off') {
        dragRef.current = null;
        axleDragRef.current = null;
        controls.enabled = false;
        return;
      }
      const ad = axleDragRef.current;
      if (ad) {
        if (e.pointerId !== ad.pointerId) return;
        axleDragRef.current = null;
        controls.enabled = !P.testDrive;
        renderer.domElement.style.cursor = '';
        setTip(null);
        sfx.place();
        render();
        return;
      }
      const d = dragRef.current;
      if (d && e.pointerId !== d.pointerId) return;
      dragRef.current = null;
      controls.enabled = !P.testDrive;
      renderer.domElement.style.cursor = '';
      clearDragVisuals();
      if (!d) return;
      const t = three.current!;
      const g = t.pallets.get(d.id);
      if (g) setOutline(g, null);
      if (d.moved) {
        if (d.overDock) {
          if (!d.fromDock) P.onUnload(d.id);
          P.onCancel();
        } else if (d.overTruck && d.fits && d.reachable && d.u !== null && d.v !== null) P.onCommit(d.id, d.u, d.v, d.w);
        else {
          if (d.overTruck && !d.fits) P.onBlocked?.(d.blockReason ?? 'Pallen får inte plats där – den krockar med en annan pall eller väggen.');
          else if (d.overTruck && !d.reachable) P.onBlocked?.(`Pallyften kommer inte fram – ${d.blockers.slice(0, 2).join(', ')} står i vägen. Lasta framifrån och bakåt.`);
          P.onCancel();
        }
      } else P.onCancel();
      render();
    };
    const onLeave = () => {
      setHoverId(null);
      axleHoverRef.current = null;
      setAxleHoverKey(null);
      if (!dragRef.current && !axleDragRef.current) setTip(null);
    };

    const finishSequence = () => {
      const s = anim.seq;
      if (!s || s.done) return;
      const lastStop = s.stops.at(-1);
      s.x = lastStop ? lastStop.x : -40;
      truck.rig.position.x = s.x;
      follow(s.x + rearEnd - 2, 0);
      spinWheels(-s.x);
      truck.rearLamp.emissiveIntensity = 2.5;
      setDoors(truck, 0);
      dock.lip.rotation.z = -Math.PI / 2;
      if (s.gross !== null)
        setDisplay([
          { text: 'BRUTTO', size: 48 },
          { text: `${Math.round(s.gross).toLocaleString('sv-SE')} kg`, size: 76 },
          { text: 'VÄGNING KLAR', color: '#6be36b', size: 38 },
        ]);
      s.done = true;
      s.a = 0;
      setDepartRunning(false);
      setDriveHud(null);
      render();
      propsRef.current.onDepartDone?.();
    };
    (three.current as Three & { finish?: () => void; setDisplay?: typeof setDisplay }).finish = finishSequence;
    (three.current as Three & { setDisplay?: typeof setDisplay }).setDisplay = setDisplay;

    const onCtxLost = (e: Event) => {
      e.preventDefault();
      setWebglError('WebGL-kontexten förlorades (grafikdrivrutinen återställdes). Ladda om sidan om 3D-vyn inte kommer tillbaka.');
    };
    const onCtxRestored = () => {
      setWebglError(null);
      kick();
    };
    const el = renderer.domElement;
    el.addEventListener('webglcontextlost', onCtxLost);
    el.addEventListener('webglcontextrestored', onCtxRestored);
    el.addEventListener('pointerdown', onDown);
    el.addEventListener('pointermove', onMove);
    el.addEventListener('pointerup', onUp);
    el.addEventListener('pointercancel', onUp);
    el.addEventListener('pointerleave', onLeave);

    // Testkrok för automatiska gränssnittstester (endast med ?e2e i adressen).
    if (typeof location !== 'undefined' && new URLSearchParams(location.search).has('e2e')) {
      const project = (wp: THREE.Vector3) => {
        wp.project(camera);
        const r = renderer.domElement.getBoundingClientRect();
        return { x: r.left + ((wp.x + 1) / 2) * r.width, y: r.top + ((1 - wp.y) / 2) * r.height };
      };
      (window as unknown as { __stls3d?: unknown }).__stls3d = {
        screenOf: (id: string) => {
          const o = three.current?.pallets.get(id);
          if (!o) return null;
          const wp = new THREE.Vector3();
          o.getWorldPosition(wp);
          wp.y += 0.6;
          return project(wp);
        },
        floorPoint: (u: number, v: number) => project(truck.body.localToWorld(new THREE.Vector3(front + u, floorY + 0.4, W / 2 - v))),
        busy: () => anim.moves.length > 0 || (anim.seq !== null && !anim.seq.done),
        straps: () => three.current?.straps.children.length ?? 0,
        weather: () => (three.current?.weather ? three.current.weather.obj.type : null),
      };
    }

    return () => {
      disposed = true;
      ro.disconnect();
      if (raf) {
        cancelAnimationFrame(raf);
        raf = 0;
      }
      el.removeEventListener('webglcontextlost', onCtxLost);
      el.removeEventListener('webglcontextrestored', onCtxRestored);
      el.removeEventListener('pointerdown', onDown);
      el.removeEventListener('pointermove', onMove);
      el.removeEventListener('pointerup', onUp);
      el.removeEventListener('pointercancel', onUp);
      el.removeEventListener('pointerleave', onLeave);
      controls.dispose();
      lightingRig.dispose();
      disposeTruckModel(truck, cache);
      yard.display.map?.dispose?.();
      scene.traverse((o) => {
        const m = o as THREE.Mesh;
        m.geometry?.dispose?.();
        const mat = m.material as THREE.Material | THREE.Material[] | undefined;
        if (Array.isArray(mat)) mat.forEach((x) => x.dispose());
        else mat?.dispose?.();
      });
      mirrorRT.dispose();
      mirrorQuad.geometry.dispose();
      (mirrorQuad.material as THREE.Material).dispose();
      mirrorRightRT.dispose();
      mirrorRightQuad.geometry.dispose();
      (mirrorRightQuad.material as THREE.Material).dispose();
      backupRT.dispose();
      backupQuad.geometry.dispose();
      (backupQuad.material as THREE.Material).dispose();
      reflector?.dispose();
      three.current?.wetRough?.dispose();
      three.current?.snow?.dispose();
      asphaltPbr.dispose();
      matLib.dispose();
      postPipeline?.dispose();
      cache.dispose();
      renderer.dispose();
      mount.removeChild(renderer.domElement);
      three.current = null;
      committed.current = new Map();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vehicle.id, W, L, front, floorY, rearEnd, quality]);

  const setCamera = (v: View) => {
    setView(v);
    viewRef.current = v;
    const t = three.current;
    if (!t || t.driving || t.forklifting) return;
    const pose = camPose(v, t.dock.x0);
    t.controls.maxDistance = pose.maxDistance;
    t.camera.up.set(0, 1, 0);
    t.anim.cam = { p0: t.camera.position.clone(), p1: pose.pos, t0: t.controls.target.clone(), t1: pose.target, start: performance.now(), dur: 520 };
    t.kick();
  };
  const snapCamera = (v: View) => {
    setView(v);
    viewRef.current = v;
    const t = three.current;
    if (!t) return;
    const pose = camPose(v, t.dock.x0);
    t.anim.cam = null;
    t.controls.maxDistance = pose.maxDistance;
    t.camera.up.set(0, 1, 0);
    t.camera.fov = camSettingsRef.current.fovDeg;
    t.camera.updateProjectionMatrix();
    t.camera.position.copy(pose.pos);
    t.controls.target.copy(pose.target);
    t.updateControlsSilent(true);
    t.render();
  };
  const orbit = (deg: number) => {
    const t = three.current;
    if (!t || t.driving || t.forklifting) return;
    const off = t.camera.position.clone().sub(t.controls.target);
    off.applyAxisAngle(new THREE.Vector3(0, 1, 0), (deg * Math.PI) / 180);
    t.anim.cam = { p0: t.camera.position.clone(), p1: t.controls.target.clone().add(off), t0: t.controls.target.clone(), t1: t.controls.target.clone(), start: performance.now(), dur: 220 };
    t.kick();
  };
  const zoom = (f: number) => {
    const t = three.current;
    if (!t || t.driving || t.forklifting) return;
    const off = t.camera.position.clone().sub(t.controls.target).multiplyScalar(f);
    off.setLength(Math.min(t.controls.maxDistance, Math.max(t.controls.minDistance, off.length())));
    t.anim.cam = { p0: t.camera.position.clone(), p1: t.controls.target.clone().add(off), t0: t.controls.target.clone(), t1: t.controls.target.clone(), start: performance.now(), dur: 200 };
    t.kick();
  };

  // ---------- Synka användarens kamerainställningar live till OrbitControls & FOV ----------
  useEffect(() => {
    const t = three.current;
    const cs = props.cameraSettings ?? DEFAULT_CAMERA_SETTINGS;
    if (!t) return;
    t.controls.enableDamping = cs.damping;
    t.controls.rotateSpeed = cs.rotateSpeed;
    t.controls.zoomSpeed = cs.zoomSpeed;
    t.controls.panSpeed = cs.panSpeed;
    if (!t.driving && !t.forklifting && !(t.anim.seq && !t.anim.seq.done)) {
      if (Math.abs(t.camera.fov - cs.fovDeg) > 0.05) {
        t.camera.fov = cs.fovDeg;
        t.camera.updateProjectionMatrix();
      }
      t.render();
    }
  }, [props.cameraSettings, vehicle.id, quality]);

  // ---------- Fyll Motor-HUD-historik direkt när panelen öppnas ----------
  useEffect(() => {
    if (engineHudOpen) ptHistFlushRef.current?.();
  }, [engineHudOpen]);

  // ---------- Mät toppanelens faktiska nederkant i Provkörning (0 DOM-läsningar i renderloopen) ----------
  const driveHudMounted = Boolean(props.testDrive && testHud);
  useEffect(() => {
    if (!driveHudMounted) return;
    const el = trackStackRef.current;
    if (!el) return;
    const measure = () => {
      const bottom = Math.ceil(el.offsetTop + el.offsetHeight);
      if (bottom > 0) setTrackBottomPx((prev) => (Math.abs(prev - bottom) <= 1 ? prev : bottom));
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [driveHudMounted, viewportSize.w, viewportSize.h]);

  // ---------- Tangentbord: 1–4 vyer, 0/Home centrera, Q/E rotera, +/− zooma; under vägning hoppar Enter/Esc/Mellanslag till slutet ----------
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tg = e.target as HTMLElement | null;
      if (
        tg instanceof HTMLInputElement ||
        tg instanceof HTMLSelectElement ||
        tg instanceof HTMLTextAreaElement ||
        tg?.isContentEditable ||
        Boolean(document.querySelector('.overlay, .modal-backdrop, .print-modal-backdrop'))
      )
        return;
      const t = three.current;
      if (propsRef.current.depart && t?.anim.seq && !t.anim.seq.done && (e.key === 'Enter' || e.key === 'Escape' || e.key === ' ')) {
        e.preventDefault();
        e.stopImmediatePropagation();
        if (!e.repeat) t.finish?.();
        return;
      }
      if (!propsRef.current.keysEnabled || e.ctrlKey || e.metaKey || e.altKey) return;
      if (propsRef.current.testDrive || propsRef.current.depart) return;
      if (propsRef.current.forkliftMode && propsRef.current.forkliftMode !== 'off') return;
      const v = VIEWS.find((x) => x[2] === e.key);
      if (v) setCamera(v[0]);
      else if (e.key === '0' || e.key === 'Home') setCamera(viewRef.current);
      else if (e.key === 'q' || e.key === 'Q') orbit(15);
      else if (e.key === 'e' || e.key === 'E') orbit(-15);
      else if (e.key === '+' || e.key === '=') zoom(0.85);
      else if (e.key === '-') zoom(1 / 0.85);
      else if ((e.key === 't' || e.key === 'T') && !isTrailerVehicle) cycleTailLift();
      else if ((e.key === 'o' || e.key === 'O') && propsRef.current.vehicle.bodyAccess?.left === true) {
        propsRef.current.onToggleSideWall?.();
        sfx.doorSlide();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vehicle.id]);

  // ---------- Tid på dygnet ----------
  useEffect(() => {
    const t = three.current;
    if (!t) return;
    t.setTimeOfDay(props.timeOfDay ?? 'day');
    t.kick();
  }, [props.timeOfDay, vehicle.id, quality]);

  // ---------- Påbyggnad i 3D: Dubbla lastplan (Plan 2), 2-zons mellanvägg, ECAS & viksida ----------
  useEffect(() => {
    const t = three.current;
    if (!t) return;
    syncDoubleDeckVisual(t.truck, vehicle, props.doubleDeck, t.cache);
    syncThermoWallVisual(t.truck, vehicle, props.thermoWall, t.cache);
    t.kick();
  }, [props.doubleDeck, props.thermoWall, vehicle, quality]);

  useEffect(() => {
    const t = three.current;
    if (!t) return;
    t.kick();
  }, [props.ecasOffset_mm, props.sideWallOpen]);

  // ---------- Provkörning: spelaren kör bilen på gården (4-DOF realtidsfysik + levande lastfysik) ----------
  useEffect(() => {
    const t = three.current;
    const td = props.testDrive;
    if (!t || !td) return;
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
    const makeCargoDyn = () => {
      const lashedSet = propsRef.current.lashed ?? new Set<string>();
      const lashPlan = propsRef.current.lashing;
      let clampForces_N: Record<string, number> | undefined;
      let directSecuredIds: Set<string> | undefined;
      if (lashPlan && lashedSet.size > 0) {
        clampForces_N = {};
        directSecuredIds = new Set<string>();
        const byId = new Map(propsRef.current.items.map((it) => [it.id, it]));
        for (const r of lashPlan.rows) {
          const rowLashed = r.ids.some((id) => lashedSet.has(id));
          if (!rowLashed) continue;
          if ((r.directSets ?? 0) > 0) {
            for (const id of r.ids) if (lashedSet.has(id)) directSecuredIds.add(id);
            continue;
          }
          const topStraps = Math.max(0, r.total - r.loops - (r.directSets ?? 0) * 4);
          if (Number.isFinite(topStraps) && topStraps > 0) {
            const rowClamp = 2 * topStraps * Math.sin(r.alpha) * lashPlan.ft_N;
            const totM = Math.max(1, r.mass);
            for (const id of r.ids) {
              const item = byId.get(id);
              if (item && lashedSet.has(id)) {
                clampForces_N[id] = rowClamp * (item.mass / totM);
              }
            }
          }
        }
      }
      return initCargoDyn({
        items: propsRef.current.items,
        space: sp0,
        mu: td.cargoMu,
        lashed: lashedSet,
        clampForces_N,
        directSecuredIds,
        barU: td.barU,
        floorHeight_m: td.floorHeight_m,
        rollAxisHeight_m,
        totalVehicleMass_kg: td.params.mass_kg,
      });
    };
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
    // Däckspår vid sladd: två märken per läge, högst 240 stycken i en ringbuffert.
    const skidGroup = new THREE.Group();
    t.scene.add(skidGroup);

    // Prediktiva 3D-spårband på asfalten (noll allokeringar per bildruta; visar framsvep & släpets/bakstammens bana!)
    const TRAJ_STEPS = 24;
    const makeTrajRibbon = (hex: number, opacity: number) => {
      const arr = new Float32Array((TRAJ_STEPS + 1) * 3);
      const geoL = new THREE.BufferGeometry();
      geoL.setAttribute('position', new THREE.BufferAttribute(arr, 3));
      const matL = new THREE.LineBasicMaterial({ color: hex, transparent: true, opacity, depthWrite: false });
      const ln = new THREE.Line(geoL, matL);
      ln.frustumCulled = false;
      ln.raycast = () => undefined;
      return { arr, geoL, matL, ln };
    };
    const trajRearL = makeTrajRibbon(0x3fb950, 0.9);
    const trajRearR = makeTrajRibbon(0x3fb950, 0.9);
    const trajRearMid = makeTrajRibbon(0xf0b45a, 0.55);
    const trajFrontL = makeTrajRibbon(0x58a6ff, 0.62);
    const trajFrontR = makeTrajRibbon(0x58a6ff, 0.62);
    const trajGroup = new THREE.Group();
    trajGroup.add(trajRearL.ln, trajRearR.ln, trajRearMid.ln, trajFrontL.ln, trajFrontR.ln);
    trajGroup.visible = false;
    t.scene.add(trajGroup);
    const skidGeo = new THREE.PlaneGeometry(0.45, 0.34);
    skidGeo.rotateX(-Math.PI / 2);
    const onSnow = (propsRef.current.road ?? 'dry') === 'snow';
    const skidMat = new THREE.MeshBasicMaterial({
      color: onSnow ? 0x8c96a2 : 0x141619,
      opacity: onSnow ? 0.55 : 0.45,
      transparent: true,
      depthWrite: false,
    });
    const skidMarks: THREE.Mesh[] = [];
    let sinceMark = 0;
    // Vägspray / vattenkaskad i vattenbassängen / snörök: fast pool (aktiv på alla nivåer utom låg)
    const sprayOn = quality !== 'low';
    const SPRAY_N = 160;
    const sprayPos = sprayOn ? new Float32Array(SPRAY_N * 3) : null;
    const sprayVel = sprayOn ? new Float32Array(SPRAY_N * 3) : null;
    const sprayLife = sprayOn ? new Float32Array(SPRAY_N) : null;
    const sprayAlpha = sprayOn ? new Float32Array(SPRAY_N) : null;
    let sprayCursor = 0;
    let sprayPoints: THREE.Points | null = null;
    if (sprayPos && sprayAlpha) {
      for (let i = 0; i < SPRAY_N; i++) sprayPos[i * 3 + 1] = -4;
      const sprayGeo = new THREE.BufferGeometry();
      sprayGeo.setAttribute('position', new THREE.BufferAttribute(sprayPos, 3));
      sprayGeo.setAttribute('aAlpha', new THREE.BufferAttribute(sprayAlpha, 1));
      const sprayMat = new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        uniforms: { uColor: { value: new THREE.Color(onSnow ? 0xf4f7fb : 0xc5ced6) } },
        vertexShader: `
          attribute float aAlpha;
          varying float vAlpha;
          void main() {
            vAlpha = aAlpha;
            vec4 mv = modelViewMatrix * vec4(position, 1.0);
            gl_PointSize = 48.0 / max(1.0, -mv.z);
            gl_Position = projectionMatrix * mv;
          }`,
        fragmentShader: `
          uniform vec3 uColor;
          varying float vAlpha;
          void main() {
            vec2 p = gl_PointCoord - vec2(0.5);
            if (dot(p, p) > 0.25) discard;
            gl_FragColor = vec4(uColor, vAlpha);
          }`,
      });
      sprayPoints = new THREE.Points(sprayGeo, sprayMat);
      sprayPoints.frustumCulled = false;
      sprayPoints.raycast = () => undefined;
      t.scene.add(sprayPoints);
    }
    // Fysikdrivet rök- och avgaspartikelsystem (1 draw call, noll allokeringar per frame):
    // vitgrå däckrök (sladd/spinn/ABS), mörkgrå punkteringsrök, blågrå bromsrök (> 240 °C på bil/släp) och avgasplym!
    const SMOKE_N = 180;
    const smokePos = new Float32Array(SMOKE_N * 3);
    const smokeVel = new Float32Array(SMOKE_N * 3);
    const smokeLife = new Float32Array(SMOKE_N);
    const smokeMaxLife = new Float32Array(SMOKE_N);
    const smokeAlpha = new Float32Array(SMOKE_N);
    const smokeSize = new Float32Array(SMOKE_N);
    const smokeCol = new Float32Array(SMOKE_N * 3);
    let smokeCursor = 0;
    for (let i = 0; i < SMOKE_N; i++) smokePos[i * 3 + 1] = -6;
    const smokeGeo = new THREE.BufferGeometry();
    smokeGeo.setAttribute('position', new THREE.BufferAttribute(smokePos, 3));
    smokeGeo.setAttribute('aAlpha', new THREE.BufferAttribute(smokeAlpha, 1));
    smokeGeo.setAttribute('aSize', new THREE.BufferAttribute(smokeSize, 1));
    smokeGeo.setAttribute('aColor', new THREE.BufferAttribute(smokeCol, 3));
    const smokeMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      vertexShader: `
        attribute float aAlpha;
        attribute float aSize;
        attribute vec3 aColor;
        varying float vAlpha;
        varying vec3 vColor;
        void main() {
          vAlpha = aAlpha;
          vColor = aColor;
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_PointSize = clamp(aSize / max(1.0, -mv.z), 2.0, 96.0);
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: `
        varying float vAlpha;
        varying vec3 vColor;
        void main() {
          vec2 p = gl_PointCoord - vec2(0.5);
          float r2 = dot(p, p);
          if (r2 > 0.25) discard;
          float soft = pow(1.0 - r2 * 4.0, 1.45);
          gl_FragColor = vec4(vColor, vAlpha * soft);
        }`,
    });
    const smokePoints = new THREE.Points(smokeGeo, smokeMat);
    smokePoints.frustumCulled = false;
    smokePoints.raycast = () => undefined;
    t.scene.add(smokePoints);
    const spawnSmoke = (
      x: number,
      y: number,
      z: number,
      vx: number,
      vy: number,
      vz: number,
      life: number,
      size: number,
      rC: number,
      gC: number,
      bC: number,
    ) => {
      const i = smokeCursor;
      smokeCursor = (smokeCursor + 1) % SMOKE_N;
      smokePos[i * 3] = x;
      smokePos[i * 3 + 1] = y;
      smokePos[i * 3 + 2] = z;
      smokeVel[i * 3] = vx;
      smokeVel[i * 3 + 1] = vy;
      smokeVel[i * 3 + 2] = vz;
      smokeLife[i] = life;
      smokeMaxLife[i] = life;
      smokeSize[i] = size;
      smokeCol[i * 3] = rC;
      smokeCol[i * 3 + 1] = gC;
      smokeCol[i * 3 + 2] = bC;
    };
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
      t.scene.remove(skidGroup);
      skidGeo.dispose();
      skidMat.dispose();
      t.scene.remove(trajGroup);
      for (const rb of [trajRearL, trajRearR, trajRearMid, trajFrontL, trajFrontR]) {
        rb.geoL.dispose();
        rb.matL.dispose();
      }
      t.scene.remove(smokePoints);
      smokeGeo.dispose();
      smokeMat.dispose();
      if (sprayPoints) {
        t.scene.remove(sprayPoints);
        sprayPoints.geometry.dispose();
        (sprayPoints.material as THREE.Material).dispose();
      }
      snapCamera(viewRef.current);
      t.kick();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.testDrive?.id]);

  // ---------- Ekipagelastning: parkerad motpart (släp vid Kajport B eller dragbil bredvid) i 3D ----------
  useEffect(() => {
    const t = three.current;
    const comp = props.companion;
    if (!t || !comp || props.testDrive || props.depart) {
      if (t) t.companionRig = null;
      return;
    }
    const compGeo = truckGeometry(comp.vehicle);
    const compModel = buildTruck(comp.vehicle, compGeo, t.cache, t.matLib, { companion: true });
    setDoors(compModel, 1);
    // Justera så motpartens bakstam ligger exakt dikt mot Kajport B (x = dock.x0 − 0,08, z = −4,8 m, bakom aktivt fordon)
    const offsetX = t.dock.x0 - 0.08 - compGeo.rearEnd;
    compModel.rig.position.set(offsetX, 0, -4.8);
    // Gör skåpväggar och tak halvgenomskinliga så alla lastade pallar/coils på släpet syns direkt!
    for (const p of compModel.panels) {
      p.mesh.material = p.ghost;
      p.mesh.castShadow = false;
    }
    const builtPalletGeos: THREE.BufferGeometry[] = [];
    for (const it of comp.items) {
      if (!it.loaded) continue;
      const pm = buildPallet(it, t.cache);
      pm.traverse((o) => {
        const m = o as THREE.Mesh;
        if (m.geometry && !t.cache.hasGeo(m.geometry)) builtPalletGeos.push(m.geometry);
      });
      const f = footprint(it);
      pm.position.set(
        compGeo.front + (f.u0 + f.u1) / 2,
        compGeo.floorY + it.w,
        compGeo.W / 2 - (f.v0 + f.v1) / 2,
      );
      pm.rotation.y = it.rotated ? Math.PI / 2 : 0;
      compModel.body.add(pm);
    }
    // Diskret 3D-skylt ovanför motparten (Kajport B / Kajport A) med djuptest så den aldrig täcker HUD eller aktiv axelskylt
    const tagSprite = spriteFrom(
      t.cache,
      `comp|${comp.vehicle.id}|${comp.label}|${comp.items.filter((i) => i.loaded).length}|${Math.round(comp.items.filter((i) => i.loaded).reduce((s, i) => s + i.mass, 0))}`,
      () =>
        labelCanvas(
          [
            { text: comp.label, color: '#f0f6fc', size: 42, weight: 700 },
            {
              text: `${comp.items.filter((i) => i.loaded).length} kollin · ${fmtKg(
                comp.items.filter((i) => i.loaded).reduce((s, i) => s + i.mass, 0),
              )}`,
              color: '#79c0ff',
              size: 34,
            },
          ],
          '#58a6ff',
        ),
      true,
    );
    tagSprite.scale.set(2.2, 0.98, 1);
    tagSprite.position.set(offsetX + compGeo.front + compGeo.L / 2, compGeo.boxTop + 1.0, -4.8);
    t.companionRig = compModel.rig;
    t.scene.add(compModel.rig);
    t.scene.add(tagSprite);
    t.kick();
    return () => {
      if (t.companionRig === compModel.rig) t.companionRig = null;
      t.scene.remove(compModel.rig);
      t.scene.remove(tagSprite);
      disposeTruckModel(compModel, t.cache);
      for (const g of builtPalletGeos) g.dispose();
      t.kick();
    };
  }, [props.companion, props.testDrive, props.depart, vehicle.id]);

  // ---------- Körbar 3D-motviktstruck & el-pallyft vid lastkajen (Truckläge [Y]) ----------
  useEffect(() => {
    const t = three.current;
    const mode = props.forkliftMode ?? 'off';
    if (!t || mode === 'off' || props.testDrive || props.depart) {
      setForkliftHud(null);
      return;
    }
    const g = truckGeometry(vehicle);
    const space = cargoSpaceOf(vehicle);
    const spec = FORKLIFT_SPECS[mode];
    const flModel: DrivableForkliftModel = buildDrivableForklift(mode, t.cache);
    t.scene.add(flModel.rig);

    let flSt: ForkliftState = initForkliftState(mode, t.dock.x0 + 3.4, g.floorY, -2.8, 0);
    let camMode: 'chase' | 'cab' | 'overview' = 'chase';
    let carriedItem: CargoItem | null = null;
    let carriedPreview: THREE.Group | null = null;
    let feedbackMsg: string | null = null;
    let feedbackUntil = 0;

    const showMsg = (m: string) => {
      feedbackMsg = m;
      feedbackUntil = performance.now() + 3400;
    };

    const rampX0 = t.dock.x0 + 3.2;
    const rampLen = 8.5;
    const inRampZone = (x: number, z: number) =>
      z >= t.dock.area.z0 - 2.35 && z < t.dock.area.z0 + 0.35 && x >= rampX0 - 0.6 && x <= rampX0 + rampLen + 0.9;

    const groundAt = (x: number, z: number, curY: number): number => {
      // Södra betongrampen mellan gårdsplanen (x = rampX0, y = 0) och lastkajen (x = rampX0 + rampLen, y = floorY)
      if (inRampZone(x, z)) {
        const frac = Math.max(0, Math.min(1, (x - rampX0) / rampLen));
        // Tillåt bara övergång vid kajänden om man är nära kajhöjd, eller vid markänden om man är nära marknivå/mitt på rampen
        if (Math.abs(g.floorY * frac - curY) <= 0.55) {
          return g.floorY * frac;
        }
      }
      // På lastkajens betongplan eller inne i skåpet – ENDAST om trucken redan befinner sig på kajhöjd (ingen +1,25 m teleportering från gården!)
      if (curY >= g.floorY - 0.42) {
        if (x >= t.dock.x0 - 0.25 && x <= t.dock.area.x1 + 0.2 && z >= t.dock.area.z0 - 0.15 && z <= t.dock.area.z1 + 0.15) {
          return g.floorY;
        }
        if (x >= g.front - 0.2 && x <= g.rearEnd + 0.3 && Math.abs(z) <= g.W / 2 + 0.15) {
          return g.floorY;
        }
      }
      return 0;
    };

    const resetTippedForklift = () => {
      clearCarriedPreview();
      flSt = { ...flSt, v: 0, pitchRad: 0, tippedForward: false, forkHeight_m: spec.minForkY_m + 0.04 };
      sfx.air();
      showMsg('Trucken rätades upp och sänkte gafflarna – buret kolli återställdes tryggt.');
    };

    const setCarriedVisibility = (id: string, visible: boolean) => {
      const m = t.pallets.get(id);
      if (m) m.visible = visible;
    };

    const clearCarriedPreview = () => {
      if (carriedPreview) {
        flModel.carriedAnchor.remove(carriedPreview);
        carriedPreview.traverse((o) => {
          const m = o as THREE.Mesh;
          if (m.geometry && !t.cache.hasGeo(m.geometry)) m.geometry.dispose();
        });
        carriedPreview = null;
      }
      if (carriedItem) {
        setCarriedVisibility(carriedItem.id, true);
        carriedItem = null;
      }
      flSt = { ...flSt, carriedId: null, carriedUnit: null };
    };

    const togglePickupDrop = () => {
      if (flSt.tippedForward) {
        sfx.error();
        showMsg('Trucken har tippat framåt – tryck U (eller "Räta upp truck") först!');
        return;
      }
      const curItems = propsRef.current.items;
      const fw = forkLoadWorldPos(flSt);
      const rawAllowed = propsRef.current.access ?? openSides(vehicle);
      const allowedSides: AccessSide[] = rawAllowed.length ? rawAllowed : ['rear'];
      if (!carriedItem) {
        // Leta närmaste nåbara kolli på kajen (exakt samma slot(idx) som 3D-scenen!) eller i skåpet
        let best: { it: CargoItem; dist: number; worldY: number } | null = null;
        for (let idx = 0; idx < curItems.length; idx++) {
          const it = curItems[idx]!;
          let ix: number;
          let iy: number;
          let iz: number;
          if (it.loaded) {
            const f = footprint(it);
            ix = g.front + (f.u0 + f.u1) / 2;
            iy = g.floorY + it.w;
            iz = g.W / 2 - (f.v0 + f.v1) / 2;
          } else {
            const sl = t.dock.slot(idx);
            ix = sl.x;
            iy = sl.y;
            iz = sl.z;
          }
          const dXZ = Math.hypot(ix - fw.x, iz - fw.z);
          const dY = Math.abs(iy - fw.y);
          if (dXZ <= 2.35 && dY <= 1.0 && (!best || dXZ < best.dist)) {
            best = { it, dist: dXZ, worldY: iy };
          }
        }
        if (!best) {
          sfx.error();
          showMsg('Inget kolli inom räckhåll – kör närmare med gafflarna i rätt höjd (R/F).');
          return;
        }
        if (best.it.fixed) {
          sfx.error();
          showMsg(`${best.it.name} är fastlåst i uppdraget och får inte flyttas.`);
          return;
        }
        if (best.it.loaded) {
          const check = canTakeOut(best.it, curItems, space, allowedSides);
          if (!check.ok) {
            sfx.error();
            showMsg(`${best.it.name} blockeras av ${check.blockedBy[0]?.name ?? 'annat kolli'} (åtkomst: ${allowedSides.join('/')}).`);
            return;
          }
        }
        carriedItem = best.it;
        flSt = { ...flSt, carriedId: best.it.id, carriedUnit: 'truck' };
        setCarriedVisibility(best.it.id, false);
        carriedPreview = buildPallet(best.it, t.cache);
        if (best.it.rotated) carriedPreview.rotation.y = Math.PI / 2;
        flModel.carriedAnchor.add(carriedPreview);
        sfx.lift();
        showMsg(`Lyfte ${best.it.name} (${fmtKg(best.it.mass)}) – kör till flaket eller kajen och tryck Mellanslag.`);
      } else {
        // Släpp buret kolli på flaket eller på kajen
        const it = carriedItem;
        const lu = it.rotated ? it.width : it.length;
        const lv = it.rotated ? it.length : it.width;
        const overDeck =
          fw.x >= g.front - 0.3 &&
          fw.x <= g.front + g.L + 0.3 &&
          Math.abs(fw.z) <= g.W / 2 + 0.25 &&
          fw.y >= g.floorY - 0.55;
        if (overDeck) {
          // Om trucken står nere på gårdsplanen (y < floorY − 0,4 m) kan den bara lasta in genom en öppen sida (t.ex. vänster sida)!
          if (flSt.y < g.floorY - 0.4) {
            const fromLeft = flSt.z > 0;
            const sideNeeded: AccessSide = fromLeft ? 'left' : 'right';
            if (!allowedSides.includes(sideNeeded)) {
              sfx.error();
              showMsg(`Sidan (${sideNeeded === 'left' ? 'vänster' : 'höger'}) är stängd i detta uppdrag – lasta bakifrån via kajen!`);
              return;
            }
          }
          const rawU = fw.x - g.front - lu / 2;
          const rawV = g.W / 2 - fw.z - lv / 2;
          const ddCfg = propsRef.current.doubleDeck;
          const twCfg = propsRef.current.thermoWall;
          const wTarget =
            ddCfg?.enabled && fw.y >= g.floorY + ddCfg.deckHeight_m - 0.38 ? ddCfg.deckHeight_m : 0;
          const clamped = clampToSpace(it, snapCm(rawU), snapCm(rawV), space);
          const others = curItems.filter((x) => x.id !== it.id);
          const candItem: CargoItem = { ...it, loaded: true, u: clamped.u, v: clamped.v, w: wTarget };
          const fits = canPlace(candItem, clamped.u, clamped.v, others, space, it.rotated, {
            doubleDeck: ddCfg,
            thermoWall: twCfg,
          });
          const sameLvl = others.filter((o) => Math.abs(o.w - wTarget) < 0.25);
          const reach = canReachPlace(candItem, clamped.u, clamped.v, sameLvl, space, allowedSides, it.rotated).ok;
          if (!fits || !reach) {
            sfx.error();
            showMsg(!fits ? 'Kollision, frihöjd, mellanvägg eller saknat bomplan – justera läge/gaffelhöjd.' : 'Vägen in är blockerad från tillåtna öppningar.');
            return;
          }
          clearCarriedPreview();
          propsRef.current.onForkliftCommit?.(it.id, { loaded: true, u: clamped.u, v: clamped.v, w: wTarget });
          sfx.place();
          showMsg(`Placerade ${it.name} på ${wTarget > 0.1 ? 'Plan 2' : 'Plan 1'} (u=${Math.round(clamped.u * 100)} cm, v=${Math.round(clamped.v * 100)} cm).`);
        } else if (
          fw.x >= t.dock.x0 - 0.35 &&
          fw.x <= t.dock.area.x1 + 0.4 &&
          fw.z >= t.dock.area.z0 - 0.4 &&
          fw.z <= t.dock.area.z1 + 0.4 &&
          fw.y >= g.floorY - 0.35
        ) {
          clearCarriedPreview();
          propsRef.current.onForkliftCommit?.(it.id, { loaded: false });
          sfx.lift();
          showMsg(`Ställde ned ${it.name} på lastkajen.`);
        } else {
          sfx.error();
          showMsg('Kör fram till flaket (bakdörr eller öppen sida med höjda gafflar) eller upp på kajen.');
        }
      }
    };

    const held = new Set<string>();
    let flYaw = 0;
    let flPitch = 0;
    let flZoom = 1.0;
    let flDragging = false;
    let flPtrId: number | null = null;
    let flLastX = 0;
    let flLastY = 0;
    const recenterFlCam = () => {
      flYaw = 0;
      flPitch = 0;
      flZoom = 1.0;
    };
    const flCanvas = t.renderer.domElement;
    const onFlPtrDown = (e: PointerEvent) => {
      if (!camSettingsRef.current.driveFreeLook) return;
      if (e.pointerType === 'mouse' && e.button !== 0 && e.button !== 2) return;
      flDragging = true;
      flPtrId = e.pointerId;
      flLastX = e.clientX;
      flLastY = e.clientY;
      try {
        flCanvas.setPointerCapture(e.pointerId);
      } catch {
        /* äldre webbläsare */
      }
    };
    const onFlPtrMove = (e: PointerEvent) => {
      if (!flDragging || flPtrId !== e.pointerId) return;
      const dx = e.clientX - flLastX;
      const dy = e.clientY - flLastY;
      flLastX = e.clientX;
      flLastY = e.clientY;
      const cs = camSettingsRef.current;
      const sens = 0.0055 * cs.rotateSpeed;
      const ySign = cs.invertY ? -1 : 1;
      if (camMode === 'cab') {
        flYaw = Math.max(-1.2, Math.min(1.2, flYaw - dx * sens));
        flPitch = Math.max(-0.35, Math.min(0.45, flPitch - dy * sens * ySign));
      } else {
        flYaw -= dx * sens;
        if (flYaw > Math.PI) flYaw -= 2 * Math.PI;
        if (flYaw < -Math.PI) flYaw += 2 * Math.PI;
        flPitch = Math.max(-0.25, Math.min(0.8, flPitch + dy * sens * ySign));
      }
    };
    const onFlPtrUp = (e: PointerEvent) => {
      if (flPtrId !== e.pointerId) return;
      flDragging = false;
      flPtrId = null;
    };
    const onFlWheel = (e: WheelEvent) => {
      if (!camSettingsRef.current.driveFreeLook) return;
      e.preventDefault();
      const step = Math.sign(e.deltaY) * 0.08 * camSettingsRef.current.zoomSpeed;
      flZoom = Math.max(0.55, Math.min(1.9, flZoom * (1 + step)));
    };
    const onFlDblClick = () => {
      if (camSettingsRef.current.driveFreeLook) recenterFlCam();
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
        if (e.type === 'keyup') held.delete(k);
        return;
      }
      if (e.type === 'keydown') {
        if (k === 'escape' || k === 'y') {
          e.preventDefault();
          e.stopPropagation();
          propsRef.current.onForkliftMode?.('off');
          if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
          return;
        }
        if ((k === '0' || k === 'home') && !e.repeat) {
          e.preventDefault();
          e.stopPropagation();
          recenterFlCam();
          return;
        }
        if (k === 'u' && !e.repeat && flSt.tippedForward) {
          e.preventDefault();
          e.stopPropagation();
          resetTippedForklift();
          return;
        }
        if (k === ' ') {
          e.preventDefault();
          e.stopPropagation();
          if (!e.repeat) togglePickupDrop();
          return;
        }
        if (k === 'c' && !e.repeat) {
          e.preventDefault();
          e.stopPropagation();
          camMode = camMode === 'chase' ? 'cab' : camMode === 'cab' ? 'overview' : 'chase';
          recenterFlCam();
          return;
        }
        if (k === 'tab' && !e.repeat) {
          e.preventDefault();
          e.stopPropagation();
          propsRef.current.onForkliftMode?.(mode === 'counterbalance' ? 'pallet_jack' : 'counterbalance');
          return;
        }
        if (['w', 'a', 's', 'd', 'r', 'f', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright', 'shift'].includes(k)) {
          e.preventDefault();
          e.stopPropagation();
          held.add(k);
        }
      } else {
        held.delete(k);
      }
    };
    const clearHeld = () => {
      held.clear();
      flDragging = false;
      flPtrId = null;
    };
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('keyup', onKey, true);
    window.addEventListener('blur', clearHeld);
    flCanvas.addEventListener('pointerdown', onFlPtrDown);
    flCanvas.addEventListener('pointermove', onFlPtrMove);
    flCanvas.addEventListener('pointerup', onFlPtrUp);
    flCanvas.addEventListener('pointercancel', onFlPtrUp);
    flCanvas.addEventListener('wheel', onFlWheel, { passive: false });
    flCanvas.addEventListener('dblclick', onFlDblClick);

    t.anim.cam = null;
    t.forklifting = true;
    t.controls.enabled = false;
    let raf = 0;
    let lastT = performance.now();
    let hudAt = 0;
    const camPos = t.camera.position.clone();
    const camTgt = t.controls.target.clone();

    const loop = (now: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (now - lastT) / 1000));
      lastT = now;

      if (flTouchRef.current.resetTipped) {
        flTouchRef.current.resetTipped = false;
        resetTippedForklift();
      }
      if (flTouchRef.current.togglePickup) {
        flTouchRef.current.togglePickup = false;
        togglePickupDrop();
      }
      if (flTouchRef.current.cycleCam) {
        flTouchRef.current.cycleCam = false;
        camMode = camMode === 'chase' ? 'cab' : camMode === 'cab' ? 'overview' : 'chase';
      }

      const drive =
        (held.has('w') || held.has('arrowup') ? 1 : 0) -
        (held.has('s') || held.has('arrowdown') ? 1 : 0) +
        flTouchRef.current.throttle;
      const steer =
        (held.has('a') || held.has('arrowleft') ? 1 : 0) -
        (held.has('d') || held.has('arrowright') ? 1 : 0) +
        flTouchRef.current.steer;
      const lift = (held.has('r') ? 1 : 0) - (held.has('f') ? 1 : 0) + flTouchRef.current.lift;
      const brake = held.has('shift') || flTouchRef.current.brake;

      const prevX = flSt.x;
      const prevZ = flSt.z;
      const prevY = flSt.y;
      const out = stepForklift(
        flSt,
        {
          drive: Math.max(-1, Math.min(1, drive)),
          steer: Math.max(-1, Math.min(1, steer)),
          lift: Math.max(-1, Math.min(1, lift)),
          brake,
          carriedMass_kg: carriedItem?.mass ?? 0,
          carriedCogH_m: carriedItem?.cogHeight ?? 0.6,
          groundY_m: groundAt(flSt.x, flSt.z, flSt.y),
        },
        dt,
      );
      flSt = out.state;
      // Förhindra att trucken kör rakt genom solida kajväggen/lastbilschassit på marknivå eller faller 1,25 m ut över kajkanten
      const nextGround = groundAt(flSt.x, flSt.z, prevY);
      if (prevY < 0.35 && !inRampZone(flSt.x, flSt.z)) {
        const hitDockWall =
          flSt.x > t.dock.x0 - 0.55 && flSt.x < t.dock.area.x1 + 0.4 && flSt.z > t.dock.area.z0 - 0.45 && flSt.z < t.dock.area.z1 + 0.45;
        const hitTruckChassis =
          flSt.x > -g.frontOverhang - 0.45 && flSt.x < g.rearEnd + 0.35 && Math.abs(flSt.z) < g.extWidth / 2 + 0.55;
        if (hitDockWall || hitTruckChassis) {
          flSt = { ...flSt, x: prevX, z: prevZ, y: prevY, v: 0 };
        } else {
          flSt = { ...flSt, y: nextGround };
        }
      } else if (prevY >= g.floorY - 0.35 && nextGround < g.floorY - 0.45 && !inRampZone(flSt.x, flSt.z)) {
        // Stoppa vid kajkanten / skåpets sidokant så trucken inte stupar ut i luften utanför rampen!
        flSt = { ...flSt, x: prevX, z: prevZ, y: prevY, v: 0 };
      } else {
        flSt = { ...flSt, y: nextGround };
      }
      // Begränsa inom gårdsområdet kring kaj och lastbil
      flSt.x = Math.max(-18, Math.min(t.dock.area.x1 - 0.8, flSt.x));
      flSt.z = Math.max(-14, Math.min(12, flSt.z));

      // Synka 3D-truckens rigg, lyftgafflar, bakhjulsstyrning, hjulrullning, tippvinkel & rotorljus
      flModel.rig.position.set(flSt.x, flSt.y, flSt.z);
      flModel.rig.rotation.y = flSt.heading;
      flModel.pitchGroup.rotation.z = flSt.pitchRad;
      flModel.forkCarriage.position.y = flSt.forkHeight_m - spec.minForkY_m;
      for (const sp of flModel.rearSteerPivots) sp.rotation.y = -flSt.steer;
      for (const fw of flModel.frontWheels) fw.rotation.z = flSt.travelled / 0.32;
      for (const rw of flModel.rearWheels) rw.rotation.z = flSt.travelled / 0.25;
      flModel.beaconMat.emissiveIntensity = 0.8 + 1.8 * (0.5 + 0.5 * Math.sin(now * 0.012));
      const darkTime = (propsRef.current.timeOfDay ?? 'day') !== 'day';
      for (const hl of flModel.headlights) hl.intensity = darkTime ? 24 : 0;
      // Öppna 4-bladig viksida automatiskt när trucken kör in längs vänster sida
      if (t.truck.sideWallFold) {
        const swCur = (t.truck.sideWallFold.group.userData.open01 as number | undefined) ?? 0;
        const nearLeft = flSt.z > g.W / 2 + 0.25 && flSt.x >= g.front - 2.5 && flSt.x <= g.rearEnd + 2.5;
        const swGoal = propsRef.current.sideWallOpen || nearLeft ? 1 : 0;
        const swNext = swCur + Math.max(-1.8 * dt, Math.min(1.8 * dt, swGoal - swCur));
        t.truck.sideWallFold.group.userData.open01 = swNext;
        setSideWallFold(t.truck, swNext);
      }

      // Kamera: Följekamera / Förarplats (fri sikt förbi mastcylindern) / Översikt – med fri musrotation & zoom
      const [fx, fz] = [-Math.cos(flSt.heading), Math.sin(flSt.heading)];
      const [rxSide, rzSide] = [Math.sin(flSt.heading), Math.cos(flSt.heading)];
      const csFl = camSettingsRef.current;
      const flScale = csFl.chaseDistanceScale * flZoom;
      let wantPos: THREE.Vector3;
      let wantTgt: THREE.Vector3;
      if (camMode === 'cab') {
        // Sidoförskjutning förbi den mittersta hydraulcylindern på motviktstrucken så gaffelspetsarna syns tydligt!
        const sideOff = mode === 'counterbalance' ? 0.24 : 0;
        const eyeY = mode === 'counterbalance' ? 1.82 : 1.56;
        wantPos = new THREE.Vector3(
          flSt.x - fx * 0.16 + rxSide * sideOff,
          flSt.y + eyeY,
          flSt.z - fz * 0.16 + rzSide * sideOff,
        );
        const lookVec = new THREE.Vector3(
          fx * 6.0,
          -0.78 + flSt.forkHeight_m * 0.38,
          fz * 6.0,
        );
        if (flYaw !== 0 || flPitch !== 0) {
          lookVec.applyAxisAngle(new THREE.Vector3(0, 1, 0), flYaw);
          lookVec.y += Math.sin(flPitch) * 4.5;
        }
        wantTgt = wantPos.clone().add(lookVec);
      } else if (camMode === 'overview') {
        wantTgt = new THREE.Vector3(flSt.x, flSt.y + 1.0, flSt.z);
        const ovOff = new THREE.Vector3(4.5 * flZoom, 13.5 * flZoom, 12.0 * flZoom);
        if (flYaw !== 0) ovOff.applyAxisAngle(new THREE.Vector3(0, 1, 0), flYaw);
        if (flPitch !== 0) ovOff.y = Math.max(4.5, ovOff.y * (1 + flPitch * 0.6));
        wantPos = wantTgt.clone().add(ovOff);
      } else {
        const behindFl = (mode === 'counterbalance' ? 7.2 : 5.6) * flScale;
        const hFl = (mode === 'counterbalance' ? 4.2 : 3.2) * Math.sqrt(flScale);
        wantTgt = new THREE.Vector3(flSt.x + fx * 1.8, flSt.y + 1.15 + flSt.forkHeight_m * 0.25, flSt.z + fz * 1.8);
        const chOff = new THREE.Vector3(
          flSt.x - fx * behindFl - wantTgt.x,
          hFl - 1.15,
          flSt.z - fz * behindFl - wantTgt.z,
        );
        if (flYaw !== 0 || flPitch !== 0) {
          chOff.applyAxisAngle(new THREE.Vector3(0, 1, 0), flYaw);
          const horiz = Math.hypot(chOff.x, chOff.z);
          chOff.y = Math.max(0.8, Math.min(12, chOff.y + horiz * Math.sin(flPitch) * 0.7));
        }
        wantPos = wantTgt.clone().add(chOff);
      }
      const kCam = Math.min(1, dt * 7);
      camPos.lerp(wantPos, kCam);
      camTgt.lerp(wantTgt, kCam);
      t.camera.position.copy(camPos);
      t.controls.target.copy(camTgt);
      t.camera.lookAt(camTgt);
      const flFov = camMode === 'cab' ? Math.max(44, Math.min(72, csFl.fovDeg + 14)) : csFl.fovDeg;
      if (Math.abs(t.camera.fov - flFov) > 0.05) {
        t.camera.fov += (flFov - t.camera.fov) * kCam;
        t.camera.updateProjectionMatrix();
      }
      updateCutaway(t.truck.panels, t.camera, 0);
      updateCutaway(t.dock.panels, t.camera, 0);
      t.render();

      if (now - hudAt > 85) {
        hudAt = now;
        setForkliftHud({
          kind: mode,
          speedKmh: Math.abs(flSt.v) * 3.6,
          forkHeight_m: flSt.forkHeight_m,
          maxLift_m: spec.maxForkY_m,
          carriedName: carriedItem?.name ?? null,
          carriedKg: carriedItem?.mass ?? 0,
          tipRatio: out.tipRatio,
          rearWheelLift: out.rearWheelLift,
          tippedForward: flSt.tippedForward,
          camMode,
          msg: now < feedbackUntil ? feedbackMsg : null,
        });
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);

    return () => {
      cancelAnimationFrame(raf);
      clearCarriedPreview();
      flTouchRef.current = {
        throttle: 0,
        steer: 0,
        lift: 0,
        brake: false,
        togglePickup: false,
        cycleCam: false,
        resetTipped: false,
      };
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('keyup', onKey, true);
      window.removeEventListener('blur', clearHeld);
      flCanvas.removeEventListener('pointerdown', onFlPtrDown);
      flCanvas.removeEventListener('pointermove', onFlPtrMove);
      flCanvas.removeEventListener('pointerup', onFlPtrUp);
      flCanvas.removeEventListener('pointercancel', onFlPtrUp);
      flCanvas.removeEventListener('wheel', onFlWheel);
      flCanvas.removeEventListener('dblclick', onFlDblClick);
      t.forklifting = false;
      t.scene.remove(flModel.rig);
      flModel.rig.traverse((o) => {
        const m = o as THREE.Mesh;
        if (m.geometry && !t.cache.hasGeo(m.geometry)) m.geometry.dispose();
      });
      flModel.beaconMat.dispose();
      t.controls.enabled = !propsRef.current.testDrive;
      setForkliftHud(null);
      if (!propsRef.current.testDrive) snapCamera(viewRef.current);
      t.kick();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.forkliftMode, props.testDrive, props.depart, vehicle.id]);

  // ---------- Avfärd och vägning ----------
  useEffect(() => {
    const t = three.current as (Three & { setDisplay?: (l: { text: string; color?: string; size?: number }[]) => void }) | null;
    if (!t) return;
    const dep = props.depart;
    if (dep) {
      setDepartRunning(true);
      t.labels.visible = false;
      t.info.clear();
      // Avsluta ev. pågående pallyftsanimationer direkt innan dörrarna stängs så ingen blå pallyft följer med till vågen
      if (t.anim.moves.length > 0) {
        for (const m of t.anim.moves) {
          t.world.remove(m.jack);
          const pal = t.pallets.get(m.id);
          if (pal) {
            if (m.toTruck) t.truck.body.add(pal);
            else t.world.add(pal);
            pal.position.copy(m.local);
            pal.rotation.y = m.rot1;
          }
        }
        t.anim.moves = [];
      }
      const scaleX = t.yard.scaleX;
      const stops = (dep.readings ?? [])
        .filter((r) => !r.lifted)
        .map((r) => ({ r, x: (vehicle.axles.find((a) => a.id === r.id)?.position_mm ?? 0) / 1000 }))
        .sort((a, b) => a.x - b.x)
        .map(({ r, x }) => ({ x: scaleX - x, label: r.id, kg: r.kg }));
      // Längsdynamik: massa och drivaxellast ur analysen, effekt ur registret
      const its = propsRef.current.items;
      const o = { roadClass: propsRef.current.roadClass, lifted: propsRef.current.lifted, samples: 0 };
      const base = analyze(vehicle, its, o);
      const acc = analyze(vehicle, its, { ...o, quasiStatic: { gradeRad: 0, ax: 1, ay: 0 } });
      const loadOf = (a: Analysis, id: string) => a.axles.find((x) => x.id === id)?.load ?? 0;
      const a1id = vehicle.axles[0]!.id;
      const rearIds = vehicle.axles.slice(1).map((x) => x.id);
      const rearOf = (a: Analysis) => rearIds.reduce((sum, id) => sum + loadOf(a, id), 0);
      const driveLoad = vehicle.axles.filter((x) => x.driven).reduce((sum, x) => sum + loadOf(base, x.id), 0);
      const limF = vehicle.axles[0]!.technicalMax_kg ?? 10000;
      const limR = vehicle.groups[1]?.technicalMax_kg ?? 19000;
      t.anim.seq = {
        start: performance.now(),
        stops,
        gross: dep.gross,
        shown: 0,
        done: false,
        x: 0,
        phase: 'doors',
        profile: null,
        segStart: 0,
        x0: 0,
        arrived: 0,
        endAt: 0,
        a: 0,
        v: 0,
        drive: {
          mass_kg: base.gross.nominal,
          power_kW: vehicle.powertrain?.power_kW ?? DRIVE_DEFAULTS.powerFallback_kW,
          driveLoad_kg: driveLoad,
          // Väglaget begränsar greppet vid start och inbromsning (uppskattade friktionstal)
          mu: ROAD[propsRef.current.road ?? 'dry'].mu,
          brake: Math.min(DRIVE_DEFAULTS.brake, ROAD[propsRef.current.road ?? 'dry'].mu * G),
        },
        kF: loadOf(acc, a1id) - loadOf(base, a1id),
        kR: rearOf(acc) - rearOf(base),
        limF,
        limR,
        a1: loadOf(base, a1id),
        rear: rearOf(base),
        hudAt: 0,
      };
      t.setDisplay?.([{ text: 'AXELVÅG', size: 64 }, { text: 'KÖR UPP', color: '#6be36b', size: 52 }, { text: 'EN AXEL I TAGET', color: '#6be36b', size: 36 }]);
      const p1 = new THREE.Vector3(scaleX - 1.5, 4.6, 14);
      const tg = new THREE.Vector3(scaleX - 1.5, 1.7, 0);
      t.anim.cam = { p0: t.camera.position.clone(), p1, t0: t.controls.target.clone(), t1: tg, start: performance.now() + 900, dur: 1600 };
      sfx.air();
      sfx.engine();
      t.kick();
    } else {
      t.anim.seq = null;
      setDepartRunning(false);
      setDriveHud(null);
      // Om scenen redan är i Provkörning (t.ex. ommonterad direkt från Släpfliken i Kajport B), rör INTE dörrar, skyltar eller kamera!
      if (t.driving || propsRef.current.testDrive) return;
      t.labels.visible = true;
      t.truck.rig.position.x = 0;
      t.follow(rearEnd - 2, 0);
      t.truck.rearLamp.emissiveIntensity = 0.35;
      for (const a of t.truck.axles) for (const sp of a.spinners) sp.rotation.z = 0;
      setDoors(t.truck, 1);
      t.dock.lip.rotation.z = 0;
      t.setDisplay?.([{ text: 'AXELVÅG', size: 64 }, { text: 'KÖR UPP', color: '#6be36b', size: 52 }, { text: 'EN AXEL I TAGET', color: '#6be36b', size: 36 }]);
      setCamera('snett');
      t.render();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.depart]);

  // ---------- Pallar: skapa, flytta (med pallyft) och ta bort ----------
  useEffect(() => {
    const t = three.current;
    if (!t) return;
    const prev = committed.current;
    const changed = items.filter((it) => {
      const p = prev.get(it.id);
      return (
        p &&
        (p.loaded !== it.loaded ||
          Math.abs(p.u - it.u) > 1e-6 ||
          Math.abs(p.v - it.v) > 1e-6 ||
          Math.abs((p.w ?? 0) - it.w) > 1e-6 ||
          p.rotated !== it.rotated)
      );
    });
    const inForkliftNow = Boolean(propsRef.current.forkliftMode && propsRef.current.forkliftMode !== 'off');
    const animate = !t.driving && !propsRef.current.testDrive && !inForkliftNow && changed.length > 0 && changed.length <= 3;
    const ids = new Set(items.map((i) => i.id));
    for (const [id, g] of t.pallets)
      if (!ids.has(id)) {
        g.parent?.remove(g);
        t.pallets.delete(id);
        t.keys.delete(id);
      }
    items.forEach((it, idx) => {
      let g = t.pallets.get(it.id);
      const key = palletKey(it);
      if (!g || t.keys.get(it.id) !== key) {
        const parent = g?.parent ?? null;
        const pos = g?.position.clone();
        const rot = g?.rotation.y;
        g?.parent?.remove(g);
        g = buildPallet(it, t.cache);
        g.userData.itemId = it.id;
        const f = footprint({ ...it, u: 0, v: 0, rotated: false });
        const outline = new THREE.LineSegments(t.cache.edges(f.u1 - f.u0 + 0.04, it.height + 0.04, f.v1 - f.v0 + 0.04), t.cache.line(0xffffff));
        outline.position.y = it.height / 2;
        outline.visible = false;
        outline.raycast = () => undefined;
        g.add(outline);
        g.userData.outline = outline;
        if (parent && pos) {
          parent.add(g);
          g.position.copy(pos);
          g.rotation.y = rot ?? 0;
        }
        t.pallets.set(it.id, g);
        t.keys.set(it.id, key);
      }
      const rot1 = it.rotated ? Math.PI / 2 : 0;
      const toTruck = it.loaded;
      const local = toTruck ? localOf(it) : t.dock.slot(idx);
      const isChanged = changed.includes(it);
      const moving = t.anim.moves.find((m) => m.id === it.id);
      if (animate && isChanged && g.parent) {
        // Från nuvarande världsläge till målet, via kajens ramp (pallyftens väg)
        const from = new THREE.Vector3();
        g.getWorldPosition(from);
        const to = toTruck ? t.truck.body.localToWorld(local.clone()) : local.clone();
        const rampX = t.dock.x0 + 1.6;
        const wasIn = prev.get(it.id)!.loaded;
        const pts = [from];
        if (!wasIn && toTruck) pts.push(new THREE.Vector3(rampX, floorY, to.z));
        else if (wasIn && !toTruck) pts.push(new THREE.Vector3(rampX, floorY, from.z));
        else if (wasIn && toTruck && Math.abs(from.z - to.z) > 0.05) pts.push(new THREE.Vector3(Math.max(from.x, to.x), from.y, to.z));
        pts.push(to);
        const lens = pts.slice(1).map((p, k) => p.distanceTo(pts[k]!));
        const total = lens.reduce((a, b) => a + b, 0);
        if (moving) {
          t.anim.moves = t.anim.moves.filter((m) => m !== moving);
          t.world.remove(moving.jack);
        }
        if (total > 0.02) {
          t.world.attach(g);
          const jack = buildPalletJack(t.cache);
          t.world.add(jack);
          t.anim.moves.push({ id: it.id, path: pts, lens, total, speed: toTruck && wasIn ? 2.2 : 3.4, start: performance.now(), rot0: g.rotation.y, rot1, jack, toTruck, local });
          return;
        }
      }
      if (moving) return;
      const parent = toTruck ? t.truck.body : t.world;
      if (g.parent !== parent) parent.add(g);
      g.position.copy(local);
      g.rotation.y = rot1;
    });
    committed.current = new Map(items.map((i) => [i.id, { loaded: i.loaded, u: i.u, v: i.v, w: i.w, rotated: i.rotated }]));
    if (!t.driving && !propsRef.current.testDrive) t.kick();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items, vehicle]);

  // ---------- Markeringar (vald / under muspekaren) ----------
  useEffect(() => {
    const t = three.current;
    if (!t || dragRef.current) return;
    for (const [id, g] of t.pallets) setOutline(g, id === selectedId ? 0xffffff : id === hoverId ? COL.sel : null);
    t.render();
  }, [selectedId, hoverId, items]);

  // ---------- Live 3D-axelsynk & interaktiva 3D-draghandtag vid kajen (noll WebGL-flimmer!) ----------
  const axleLayoutKey = vehicle.axles.map((a) => `${a.id}:${a.position_mm}:${a.steered ? 1 : 0}`).join('|');
  useEffect(() => {
    const t = three.current;
    if (!t) return;
    syncTruckAxleGeometry(t.truck, vehicle);
    t.axleHandles.clear();
    const showHandles =
      Boolean(props.axleLabMode) &&
      !props.testDrive &&
      !props.depart &&
      (!props.forkliftMode || props.forkliftMode === 'off');
    t.axleHandles.visible = showHandles;
    if (showHandles) {
      const gizmos = buildAxleLabHandles(vehicle, truckGeometry(vehicle), t.cache, axleHoverKey);
      t.axleHandles.add(gizmos);
    }
    t.render();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [axleLayoutKey, props.axleLabMode, axleHoverKey, props.testDrive, props.depart, props.forkliftMode, vehicle.id, quality]);

  // ---------- Axeltryck vid hjulen, sviktning, tyngdpunkt ----------
  useEffect(() => {
    const t = three.current;
    if (!t) return;
    const c = t.cache;
    t.labels.clear();
    t.marker.clear();
    const hud = hudItems(analysis);
    vehicle.axles.forEach((a, idx) => {
      const res = analysis.axles.find((x) => x.id === a.id);
      const lifted = !!res?.lifted;
      const ax = t.truck.axles.find((x) => x.id === a.id);
      if (ax) {
        ax.group.position.y = ax.R + (lifted ? 0.22 : 0);
        for (const w of ax.wheels) {
          const sideKg = lifted || !res ? 0 : (w.side === 'left' ? res.left : res.right) ?? res.load / 2;
          const defl = computeTyreDeflection(sideKg, ax.R, w.twin);
          const eps = defl.squishRatio;
          w.pivot.position.y = -defl.deflection_m;
          w.squish.scale.set(1 + 0.14 * eps, 1 - eps, 1 + 0.36 * eps);
        }
      }
      const x = a.position_mm / 1000;
      const item = hud.find((h) => h.key === a.id);
      const color = item && !lifted ? statusColor(item.gov.status) : '#6f7d8e';
      const text = lifted ? 'LYFT' : item?.value != null ? `${t2(item.value)} t` : '–';
      const sub = !lifted && item?.gov.limit ? `av ${t1(item.gov.limit)} t${item.gov.technical ? ' tekn.' : ''}` : '';
      const sprite = spriteFrom(c, `axle|${a.id}|${text}|${sub}|${color}`, () =>
        labelCanvas(
          [{ text: `${a.id} beräknat`, color: '#8b98a8', size: 40 }, { text, color, size: 84, weight: 800 }, ...(sub ? [{ text: sub, color: '#8b98a8', size: 38, weight: 500 }] : [])],
          color,
        ),
      );
      const lift = idx % 2 === 0 ? 0 : 0.85;
      sprite.scale.set(1.35, 0.68, 1);
      sprite.position.set(x, geo.boxTop + 0.9 + lift, 0);
      sprite.renderOrder = 10;
      t.labels.add(overlay(sprite));
      const stalkH = 0.5 + lift;
      const stalk = new THREE.Mesh(c.box(0.04, stalkH, 0.04), c.basic(color));
      stalk.position.set(x, geo.boxTop + 0.25 + stalkH / 2 - 0.05, 0);
      stalk.raycast = () => undefined;
      t.labels.add(overlay(stalk));
    });
    // Lastens tyngdpunkt (syns genom pallarna)
    if (analysis.cargoCog && items.some((i) => i.loaded)) {
      const x = analysis.cargoCog.x / 1000;
      const z = analysis.cargoCog.y / 1000;
      const y = analysis.cargoCog.z / 1000;
      const mat = c.basic(0xff8a3d, { depthTest: false, transparent: true, opacity: 0.95 });
      const ball = new THREE.Mesh(c.sphere(0.11), mat);
      ball.position.set(x, y, z);
      ball.renderOrder = 15;
      const stalk = new THREE.Mesh(c.cyl(0.015, 1, 8), mat);
      stalk.scale.y = Math.max(0.01, y - floorY);
      stalk.position.set(x, (y + floorY) / 2, z);
      stalk.renderOrder = 15;
      const ring = new THREE.Mesh(c.ring(0.16, 0.22), c.basic(0xff8a3d, { transparent: true, opacity: 0.9, depthWrite: false }));
      ring.rotation.x = -Math.PI / 2;
      ring.position.set(x, floorY + 0.01, z);
      for (const o of [ball, stalk, ring]) o.raycast = () => undefined;
      t.marker.add(overlay(ball), overlay(stalk), ring);
    }
    // Sviktning (illustrativ): fram efter A1; bak nivåregleras av luftfjädringen – bara däcken trycks ihop,
    // men en lastförändring ger en kort dykning innan nivåregleringen hinner ikapp.
    const frontItem = hud.find((h) => h.key === vehicle.axles[0]!.id);
    const rearItem = hud.find((h) => h.key.startsWith('legal.group.')) ?? hud.find((h) => h.key === vehicle.axles[1]?.id);
    const util = (h: typeof frontItem) => (h && h.value !== null && h.gov.limit ? Math.min(1.25, h.value / h.gov.limit) : 0);
    const air = vehicle.axles.slice(1).some((a) => a.airSuspension === true);
    // Krängning (illustrativ): andel av lasten på vänster sida ur fysikmotorns hjullaster
    let left = 0;
    let right = 0;
    for (const x of analysis.axles)
      if (x.left !== null && x.right !== null) {
        left += x.left;
        right += x.right;
      }
    t.anim.tRoll = left + right > 0 ? Math.max(-0.03, Math.min(0.03, ((left - right) / (left + right)) * 0.15)) : 0;
    t.anim.tSagF = util(frontItem) * SAG_FRONT_AT_LIMIT;
    t.anim.tSagR = util(rearItem) * (air ? TYRE_AT_LIMIT : SAG_FRONT_AT_LIMIT);
    if (!props.preview && rearItem?.value != null) {
      const prevRear = lastRear.current;
      lastRear.current = rearItem.value;
      if (air && prevRear !== null && Math.abs(rearItem.value - prevRear) > 150) {
        t.anim.dip += Math.max(-0.05, Math.min(0.05, (rearItem.value - prevRear) * AIR_DIP_PER_KG));
        window.setTimeout(() => sfx.air(), 350);
      }
    }
    if (!t.driving && !propsRef.current.testDrive) t.kick();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [analysis, vehicle]);

  // ---------- Lastsäkring i 3D: färgad bricka ovanpå varje pall ----------
  useEffect(() => {
    const t = three.current;
    if (!t) return;
    for (const g of t.pallets.values()) {
      const old = g.userData.secMark as THREE.Object3D | undefined;
      if (old) {
        g.remove(old);
        g.userData.secMark = undefined;
      }
    }
    const sec = props.securing;
    if (sec && !props.depart) {
      for (const r of sec.items) {
        const g = t.pallets.get(r.id);
        const it = items.find((i) => i.id === r.id);
        if (!g || !it) continue;
        const dirs = ['forward', 'backward', 'left', 'right'] as const;
        const needs = dirs.filter((d) => r.status[d] === 'needs' || r.tips[d]);
        const isLashed = needs.length > 0 && !!props.lashed?.has(r.id);
        const color = isLashed ? '#58a6ff' : needs.length ? '#f85149' : dirs.some((d) => r.status[d] === 'friction') ? '#d29922' : '#3fb950';
        const label = isLashed ? 'surrad' : needs.length ? `! ${needs.map((d) => ({ forward: 'fram', backward: 'bak', left: 'vä', right: 'hö' })[d]).join(' ')}` : '✔';
        const sp = spriteFrom(t.cache, `sec|${label}|${color}`, () => labelCanvas([{ text: label, color, size: needs.length ? 64 : 96, weight: 800 }], color, 320, 160));
        sp.scale.set(0.62, 0.31, 1);
        sp.position.set(0, it.height + 0.32, 0);
        sp.renderOrder = 18;
        g.add(overlay(sp));
        g.userData.secMark = sp;
      }
    }
    t.render();
  }, [props.securing, props.lashed, props.depart, items, vehicle.id, quality]);

  // ---------- Spännband: överfallssurrning över varje rad som behöver band ----------
  useEffect(() => {
    const t = three.current;
    if (!t) return;
    t.straps.clear();
    const plan = props.showLashing3d === false ? null : props.lashing;
    if (plan) {
      // Blå överfallssurrningar, orange grimmor (ekv. 35) och smaragdgröna diagonalsurrningar (direktsurrning EN 12195-1)
      const mat = t.cache.std(0x2f6fde, { roughness: 0.6, emissive: 0x0b2a66 });
      const loopMat = t.cache.std(0xf08826, { roughness: 0.55, emissive: 0x5c2b00 });
      const directMat = t.cache.std(0x1f9d5e, { roughness: 0.52, emissive: 0x083b21 });
      const metal = t.cache.std(0x9aa3ad, { metalness: 0.8, roughness: 0.35 });
      // Orientering i kroppens lokala koordinater (Object3D.lookAt tar en världspunkt, så den används inte här)
      const Z = new THREE.Vector3(0, 0, 1);
      const orient = (m: THREE.Object3D, a: THREE.Vector3, b: THREE.Vector3) => m.quaternion.setFromUnitVectors(Z, b.clone().sub(a).normalize());
      const seg = (a: THREE.Vector3, b: THREE.Vector3, width: number, mMat: THREE.Material = mat) => {
        const len = a.distanceTo(b);
        if (len < 1e-4) return;
        const m = new THREE.Mesh(t.cache.box(width, 0.01, len), mMat);
        m.position.copy(a).add(b).multiplyScalar(0.5);
        orient(m, a, b);
        m.castShadow = true;
        t.straps.add(m);
      };
      for (const r of plan.rows) {
        if (!(r.total > 0) || !Number.isFinite(r.total)) continue;
        const directN = Math.min(r.directSets ?? 0, 3);
        const overN = Math.min(Math.max(0, r.total - r.loops - (r.directSets ?? 0) * 4), 8);
        const top = floorY + r.height + 0.008;
        const zl = W / 2 - r.v0 + 0.004;
        const zr = W / 2 - r.v1 - 0.004;
        for (let k = 0; k < overN; k++) {
          const x = front + r.u0 + ((k + 0.5) * (r.u1 - r.u0)) / overN;
          const pts = [
            new THREE.Vector3(x, floorY + 0.01, W / 2 - 0.02),
            new THREE.Vector3(x, top, zl),
            new THREE.Vector3(x, top, zr),
            new THREE.Vector3(x, floorY + 0.01, -W / 2 + 0.02),
          ];
          for (let j = 0; j < 3; j++) seg(pts[j]!, pts[j + 1]!, 0.05);
          // Spärrhandtag på högersidan
          const ratchet = new THREE.Mesh(t.cache.box(0.07, 0.05, 0.16), metal);
          ratchet.position.copy(pts[2]!).lerp(pts[3]!, 0.6);
          orient(ratchet, pts[2]!, pts[3]!);
          t.straps.add(ratchet);
        }
        // Grimmor framåt: anliggning mot radens framsida runt halva höjden och fästa vid golvkanten en radlängd bakåt
        const loopsN = Math.min(r.loops, 4);
        for (let k = 0; k < loopsN; k++) {
          const yMid = floorY + r.height * (loopsN === 1 ? 0.5 : 0.35 + (k * 0.35) / (loopsN - 1));
          const xFront = front + r.u0 - 0.012;
          const xAnchor = front + r.u1;
          const lPts = [
            new THREE.Vector3(xAnchor, floorY + 0.01, W / 2 - 0.02),
            new THREE.Vector3(xFront, yMid, zl),
            new THREE.Vector3(xFront, yMid, zr),
            new THREE.Vector3(xAnchor, floorY + 0.01, -W / 2 + 0.02),
          ];
          for (let j = 0; j < 3; j++) seg(lPts[j]!, lPts[j + 1]!, 0.055, loopMat);
        }
        // Diagonalsurrning (direktsurrning EN 12195-1): 4 symmetriska diagonalband från radens övre hörn till golvöglor
        const spanOut = Math.max(0.42, Math.min(1.1, (r.u1 - r.u0) * 0.65));
        for (let k = 0; k < directN; k++) {
          const yAttach = floorY + r.height * (directN === 1 ? 0.82 : 0.58 + (k * 0.3) / (directN - 1));
          const xFwdAnchor = front + Math.max(0.04, r.u0 - spanOut);
          const xAftAnchor = front + Math.min(L - 0.04, r.u1 + spanOut);
          const xRowFwd = front + r.u0 + 0.04;
          const xRowAft = front + r.u1 - 0.04;
          const diagPairs: [THREE.Vector3, THREE.Vector3][] = [
            [new THREE.Vector3(xRowFwd, yAttach, zl), new THREE.Vector3(xFwdAnchor, floorY + 0.015, W / 2 - 0.03)],
            [new THREE.Vector3(xRowFwd, yAttach, zr), new THREE.Vector3(xFwdAnchor, floorY + 0.015, -W / 2 + 0.03)],
            [new THREE.Vector3(xRowAft, yAttach, zl), new THREE.Vector3(xAftAnchor, floorY + 0.015, W / 2 - 0.03)],
            [new THREE.Vector3(xRowAft, yAttach, zr), new THREE.Vector3(xAftAnchor, floorY + 0.015, -W / 2 + 0.03)],
          ];
          for (const [pA, pB] of diagPairs) {
            seg(pA, pB, 0.052, directMat);
            const hook = new THREE.Mesh(t.cache.box(0.065, 0.045, 0.14), metal);
            hook.position.copy(pA).lerp(pB, 0.58);
            orient(hook, pA, pB);
            t.straps.add(hook);
          }
        }
      }
    }
    t.render();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.lashing, props.showLashing3d, vehicle.id, quality]);

  // ---------- Spärrbalkar: aluminiumrör mellan sidoväggarna direkt bakom sista raden ----------
  useEffect(() => {
    const t = three.current;
    if (!t) return;
    t.bars.clear();
    const b = props.bar;
    if (b) {
      const alu = t.cache.std(0xc3cad2, { metalness: 0.85, roughness: 0.3 });
      const pad = t.cache.std(0x22262b, { roughness: 0.9 });
      const n = Math.max(1, Math.min(3, b.count));
      const r = 0.025;
      for (let k = 0; k < n; k++) {
        const y = floorY + (n === 1 ? 0.9 : 0.35 + (k * 0.7) / (n - 1));
        const x = front + b.u + r + 0.005;
        const tube = new THREE.Mesh(t.cache.cyl(r, W - 0.06, 16), alu);
        tube.rotation.x = Math.PI / 2;
        tube.position.set(x, y, 0);
        tube.castShadow = true;
        t.bars.add(tube);
        for (const s of [-1, 1]) {
          const foot = new THREE.Mesh(t.cache.box(0.09, 0.14, 0.03), pad);
          foot.position.set(x, y, s * (W / 2 - 0.015));
          t.bars.add(foot);
        }
      }
    }
    t.render();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.bar?.u, props.bar?.count, vehicle.id, quality]);

  // ---------- Provsväng: osäkrade pallar glider i sidled, skåpet kränger ----------
  useEffect(() => {
    const t = three.current;
    const ct = props.curveTest;
    if (!t || !ct) return;
    const moves: { g: THREE.Group; z0: number; z1: number }[] = [];
    for (const it of items) {
      if (!it.loaded) continue;
      const g = t.pallets.get(it.id);
      const nv = ct.newV[it.id];
      if (!g || nv === undefined || Math.abs(nv - it.v) < 0.005 || g.parent !== t.truck.body) continue;
      moves.push({ g, z0: g.position.z, z1: g.position.z - (nv - it.v) });
    }
    // Godset glider åt vänster (+Z) i en högerkurva: skåpet kränger utåt åt samma håll
    const sign = ct.side === 'left' ? 1 : -1;
    const baseRoll = t.anim.tRoll;
    t.anim.tRoll = baseRoll + sign * 0.035;
    t.anim.vRoll += sign * 0.12;
    t.kick();
    if (moves.length) sfx.error();
    const start = performance.now();
    let raf = 0;
    const step = (now: number) => {
      if (t.driving || propsRef.current.depart) {
        t.anim.tRoll = baseRoll;
        for (const m of moves) m.g.position.z = m.z0;
        return;
      }
      const s = (now - start) / 1000;
      const f = s < 0.6 ? (s / 0.6) ** 2 : s < 1.8 ? 1 : s < 2.6 ? 1 - ((s - 1.8) / 0.8) ** 2 : 0;
      for (const m of moves) m.g.position.z = m.z0 + (m.z1 - m.z0) * f;
      if (s >= 1.8 && t.anim.tRoll !== baseRoll) {
        t.anim.tRoll = baseRoll;
        t.kick();
      }
      t.render();
      if (s < 2.6) raf = requestAnimationFrame(step);
      else for (const m of moves) m.g.position.z = m.z0;
    };
    raf = requestAnimationFrame(step);
    return () => {
      cancelAnimationFrame(raf);
      t.anim.tRoll = baseRoll;
      for (const m of moves) m.g.position.z = m.z0;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.curveTest]);

  // ---------- Väglag: markens textur och glans, regn eller snöfall ----------
  useEffect(() => {
    const t = three.current;
    if (!t) return;
    const road = props.road ?? 'dry';
    const gm = t.yard.groundMat;
    if (road === 'snow') {
      t.snow ??= snowTexture();
      gm.map = t.snow;
    } else gm.map = t.asphaltPbr.albedoMap;
    const look: Record<RoadSurface, { color: number; rough: number; metal: number; fog: number }> = {
      dry: { color: 0xffffff, rough: 1.0, metal: 0, fog: 0xc8d6e5 },
      wet: { color: 0xd8dde4, rough: 1.0, metal: 0.08, fog: 0xa9b4bf },
      snow: { color: 0xffffff, rough: 0.85, metal: 0, fog: 0xd4dce4 },
      ice: { color: 0xb9c9d8, rough: 0.1, metal: 0.25, fog: 0xc8d6e2 },
    };
    const l = look[road];
    gm.color.setHex(l.color);
    gm.roughness = l.rough;
    gm.metalness = l.metal;
    gm.bumpMap = null;
    t.asphaltPbr.wetnessUniform.value = road === 'wet' ? 1.0 : 0.0;
    if (road === 'dry') {
      gm.normalMap = t.asphaltPbr.normalMap;
      gm.roughnessMap = t.asphaltPbr.roughnessMap;
      t.asphaltPbr.macroStrengthUniform.value = 1.0;
    } else if (road === 'wet') {
      gm.normalMap = t.asphaltPbr.normalMap;
      t.wetRough ??= wetRoughnessTexture();
      gm.roughnessMap = t.wetRough;
      t.asphaltPbr.macroStrengthUniform.value = 0.0;
    } else {
      gm.normalMap = null;
      gm.roughnessMap = null;
      t.asphaltPbr.macroStrengthUniform.value = 0.0;
    }
    if (t.reflector) {
      const showRefl = !propsRef.current.testDrive?.routeMode && (road === 'wet' || road === 'ice');
      t.reflector.visible = showRefl;
      if (showRefl) {
        const mat = t.reflector.material as THREE.ShaderMaterial;
        mat.uniforms.opacity!.value = road === 'ice' ? 0.38 : 0.22;
      }
    }
    gm.needsUpdate = true;
    t.setWeather(road);
    t.updateHeadBeam(propsRef.current.timeOfDay ?? 'day', road);
    if (road !== 'wet' && road !== 'snow') {
      for (const wp of t.truck.wipers) wp.rotation.x = -1.18;
    }
    // Nederbörd (inte på låg grafiknivå)
    if (t.weather) {
      t.scene.remove(t.weather.obj);
      t.weather.obj.traverse((o) => {
        const m = o as THREE.Mesh;
        m.geometry?.dispose();
        (m.material as THREE.Material | undefined)?.dispose?.();
      });
      t.weather = null;
    }
    if ((road === 'wet' || road === 'snow') && quality !== 'low') {
      const halfX = 26;
      const halfZ = 22;
      const yH = 16;
      const rnd = (a: number, b: number) => a + Math.random() * (b - a);
      const centerXYZ = (): [number, number, number] =>
        t.driving
          ? [t.truck.rig.position.x, t.truck.rig.position.y, t.truck.rig.position.z]
          : [(front + rearEnd) / 2 + 4, 0, 0];
      if (road === 'wet') {
        const N = ultra ? 4000 : quality === 'high' ? 2400 : 1400;
        const pos = new Float32Array(N * 6);
        const len = 0.45;
        for (let i = 0; i < N; i++) {
          const x = rnd(-halfX, halfX);
          const y = rnd(0, yH);
          const z = rnd(-halfZ, halfZ);
          pos.set([x, y, z, x + 0.04, y + len, z], i * 6);
        }
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
        const lines = new THREE.LineSegments(geo, new THREE.LineBasicMaterial({ color: 0xc8d4e0, transparent: true, opacity: 0.38, depthWrite: false }));
        lines.frustumCulled = false;
        const [cx0, cy0, cz0] = centerXYZ();
        lines.position.set(cx0, cy0, cz0);
        t.scene.add(lines);
        const attr = geo.getAttribute('position') as THREE.BufferAttribute;
        t.weather = {
          obj: lines,
          update: (dt) => {
            const [cx, cy, cz] = centerXYZ();
            lines.position.set(cx, cy, cz);
            const a = attr.array as Float32Array;
            const dy = 13 * dt;
            for (let i = 0; i < N; i++) {
              const k = i * 6;
              a[k + 1]! -= dy;
              a[k + 4]! -= dy;
              if (a[k + 1]! < 0) {
                a[k + 1]! += yH;
                a[k + 4]! += yH;
              }
            }
            attr.needsUpdate = true;
          },
        };
      } else {
        const N = ultra ? 5000 : quality === 'high' ? 3000 : 1800;
        const pos = new Float32Array(N * 3);
        const phase = new Float32Array(N);
        for (let i = 0; i < N; i++) {
          pos.set([rnd(-halfX, halfX), rnd(0, yH), rnd(-halfZ, halfZ)], i * 3);
          phase[i] = Math.random() * Math.PI * 2;
        }
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
        const pts = new THREE.Points(geo, new THREE.PointsMaterial({ color: 0xffffff, size: 0.07, transparent: true, opacity: 0.9, depthWrite: false }));
        pts.frustumCulled = false;
        const [cx0, cy0, cz0] = centerXYZ();
        pts.position.set(cx0, cy0, cz0);
        t.scene.add(pts);
        const attr = geo.getAttribute('position') as THREE.BufferAttribute;
        let time = 0;
        t.weather = {
          obj: pts,
          update: (dt) => {
            const [cx, cy, cz] = centerXYZ();
            pts.position.set(cx, cy, cz);
            time += dt;
            const a = attr.array as Float32Array;
            for (let i = 0; i < N; i++) {
              const k = i * 3;
              a[k + 1]! -= 1.1 * dt;
              a[k + 2]! += Math.sin(time * 1.3 + phase[i]!) * 0.35 * dt;
              if (a[k + 1]! < 0) a[k + 1]! += yH;
            }
            attr.needsUpdate = true;
          },
        };
      }
    }
    t.kick();
    t.render();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.road, vehicle.id, quality]);

  // ---------- Provbromsning: osäkrade pallar glider fram och tillbaka ----------
  useEffect(() => {
    const t = three.current;
    const bt = props.brakeTest;
    if (!t || !bt) return;
    const moves: { g: THREE.Group; x0: number; x1: number }[] = [];
    for (const it of items) {
      if (!it.loaded) continue;
      const g = t.pallets.get(it.id);
      const nu = bt.newU[it.id];
      if (!g || nu === undefined || Math.abs(nu - it.u) < 0.005 || g.parent !== t.truck.body) continue;
      moves.push({ g, x0: g.position.x, x1: g.position.x - (it.u - nu) });
    }
    t.anim.vF += 0.5; // framvagnen nigar
    t.kick();
    if (!moves.length) return;
    sfx.error();
    const start = performance.now();
    let raf = 0;
    const step = (now: number) => {
      if (t.driving || propsRef.current.depart) {
        for (const m of moves) m.g.position.x = m.x0;
        return;
      }
      const s = (now - start) / 1000;
      // 0–0,6 s glider (accelererar), håller 1,2 s, tillbaka på 0,8 s
      const f = s < 0.6 ? (s / 0.6) ** 2 : s < 1.8 ? 1 : s < 2.6 ? 1 - ((s - 1.8) / 0.8) ** 2 : 0;
      for (const m of moves) m.g.position.x = m.x0 + (m.x1 - m.x0) * f;
      t.render();
      if (s < 2.6) raf = requestAnimationFrame(step);
      else for (const m of moves) m.g.position.x = m.x0;
    };
    raf = requestAnimationFrame(step);
    return () => {
      cancelAnimationFrame(raf);
      for (const m of moves) m.g.position.x = m.x0;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.brakeTest]);

  // ---------- Infoskylt över pall under muspekaren (eller vald pall) ----------
  useEffect(() => {
    const t = three.current;
    if (!t) return;
    t.info.clear();
    const id = props.depart || props.testDrive ? null : (hoverId ?? selectedId);
    const it = id ? items.find((i) => i.id === id) : null;
    const g = it ? t.pallets.get(it.id) : null;
    if (!it || !g) return void t.render();
    const wp = new THREE.Vector3();
    g.getWorldPosition(wp);
    const lines = [
      { text: it.name, color: '#e6edf3', size: 52, weight: 700 },
      { text: fmtKg(it.mass), color: '#f0b45a', size: 70, weight: 800 },
      { text: it.stop !== null ? `Stopp ${it.stop}${it.loaded ? '' : ' · på kajen'}` : it.loaded ? 'i skåpet' : 'på kajen', color: '#8b98a8', size: 40, weight: 500 },
    ];
    const s = spriteFrom(t.cache, `info|${lines.map((l) => l.text).join('|')}`, () => labelCanvas(lines, '#f0b45a'));
    s.scale.set(1.5, 0.75, 1);
    s.position.set(wp.x, wp.y + it.height + 0.75, wp.z);
    s.renderOrder = 20;
    t.info.add(overlay(s));
    t.render();
  }, [hoverId, selectedId, items, props.depart, props.testDrive]);

  const cams = (
    <div className="scene3d-cams" role="group" aria-label="Kameravinkel">
      {VIEWS.map(([v, label, key]) => (
        <button key={v} className={`btn ${view === v ? 'sel' : ''}`} onClick={() => setCamera(v)} title={`${label} (${key})`}>
          {label}
          <kbd>{key}</kbd>
        </button>
      ))}
      <button className="btn" onClick={() => orbit(15)} title="Rotera vänster (Q)" aria-label="Rotera kameran vänster">
        ⟲<kbd>Q</kbd>
      </button>
      <button className="btn" onClick={() => orbit(-15)} title="Rotera höger (E)" aria-label="Rotera kameran höger">
        ⟳<kbd>E</kbd>
      </button>
      <button className="btn" onClick={() => setCamera(viewRef.current)} title="Centrera och anpassa kameran efter fordonet (0 eller Home)" aria-label="Centrera kamera">
        ⌖<kbd>0</kbd>
      </button>
      {props.onOpenCameraSettings && (
        <button className="btn" onClick={props.onOpenCameraSettings} title="Kamerainställningar (FOV, dämpning, känslighet, fri körkamera)" aria-label="Kamerainställningar">
          ⚙ Kamera
        </button>
      )}
      {!props.testDrive && !props.depart && !isTrailerVehicle && (!props.forkliftMode || props.forkliftMode === 'off') && (
        <button
          className={`btn ${tailLiftMode !== 'stowed' ? 'sel' : ''}`}
          onClick={cycleTailLift}
          title="Underhängd bakgavellyft (T): infälld → kajhöjd → marknivå"
        >
          Lyft: {tailLiftMode === 'stowed' ? 'Inne' : tailLiftMode === 'level' ? 'Kaj' : 'Mark'}
          <kbd>T</kbd>
        </button>
      )}
      {!props.testDrive && !props.depart && vehicle.bodyAccess?.left === true && props.onToggleSideWall && (
        <button
          className={`btn ${props.sideWallOpen ? 'sel' : ''}`}
          onClick={() => {
            props.onToggleSideWall?.();
            sfx.doorSlide();
          }}
          title="Öppna eller stäng den 4-bladiga vänstra viksidan (O)"
        >
          Viksida: {props.sideWallOpen ? 'Öppen' : 'Stängd'}
          <kbd>O</kbd>
        </button>
      )}
    </div>
  );
  if (webglError) return <div className="notice err" style={{ margin: 24 }}>{webglError}</div>;
  return (
    <div className="scene3d">
      <div ref={mountRef} className="scene3d-canvas" />
      {props.camSlot ? createPortal(cams, props.camSlot) : cams}
      {tip && <div className={`zone-tip ${tip.bad ? 'bad' : ''}`}>{tip.text}</div>}
      {props.depart && departRunning && (
        <button
          type="button"
          className="skip-tip"
          onClick={() => three.current?.finish?.()}
          title="Hoppa direkt till vägningsresultatet"
        >
          Enter, mellanslag eller klick: hoppa till resultatet
        </button>
      )}
      {props.testDrive && testHud && (() => {
        const lim = Math.max(0.5, testHud.liveMu * G);
        const gx = Math.max(-1.05, Math.min(1.05, testHud.ay / lim));
        const gy = Math.max(-1.05, Math.min(1.05, -testHud.ax / lim));
        const dotColor = testHud.gripUsage >= 0.9 || testHud.skidding ? '#f85149' : testHud.gripUsage >= 0.7 ? '#d29922' : '#3fb950';
        const rollR = testHud.liveRolloverAy ? Math.min(1, testHud.liveRolloverAy / lim) * 34 : null;
        const pip = computePipLayout(
          viewportSize.w,
          viewportSize.h,
          touchUi,
          testHud.mirrorVisible,
          testHud.mirrorRightVisible,
          testHud.backupCamVisible,
        );
        const hudBounds = computeDriveHudBounds(viewportSize.h, trackBottomPx, touchUi, pip.ptHudBottomPx);
        const bindHold = (key: 'left' | 'right' | 'throttle' | 'brake' | 'panicBrake' | 'retarder' | 'stretchBrake') => ({
          onPointerDown: (e: React.PointerEvent<HTMLButtonElement>) => {
            e.preventDefault();
            e.stopPropagation();
            try {
              e.currentTarget.setPointerCapture(e.pointerId);
            } catch {
              /* äldre webbläsare */
            }
            touchCtrlRef.current[key] = true;
            setTouchPressed((p) => (p[key] ? p : { ...p, [key]: true }));
          },
          onPointerUp: (e: React.PointerEvent<HTMLButtonElement>) => {
            e.preventDefault();
            touchCtrlRef.current[key] = false;
            setTouchPressed((p) => (!p[key] ? p : { ...p, [key]: false }));
          },
          onPointerCancel: () => {
            touchCtrlRef.current[key] = false;
            setTouchPressed((p) => (!p[key] ? p : { ...p, [key]: false }));
          },
          onLostPointerCapture: () => {
            touchCtrlRef.current[key] = false;
            setTouchPressed((p) => (!p[key] ? p : { ...p, [key]: false }));
          },
          onContextMenu: (e: React.MouseEvent) => e.preventDefault(),
        });
        const rpmPct = Math.max(0, Math.min(100, ((testHud.rpm - 600) / 1800) * 100));
        const rpmCol =
          testHud.rpm >= 2150
            ? '#f85149'
            : testHud.rpm >= 1800
              ? '#d29922'
              : testHud.rpm >= 950 && testHud.rpm <= 1450
                ? '#3fb950'
                : '#58a6ff';
        const brkCol = testHud.brakeTemp_C >= 320 ? '#f85149' : testHud.brakeTemp_C >= 220 ? '#d29922' : '#3fb950';
        const wheelColor = (kg: number, halfRef: number) =>
          kg <= 10 ? '#f85149' : kg < halfRef * 0.35 ? '#d29922' : kg > halfRef * 1.45 ? '#f85149' : '#3fb950';
        const wl = testHud.wheelLoads;
        const isTandem6x4 = !wl.tag && vehicle.axles.filter((a) => a.driven).length >= 2;
        const a2Left_kg = isTandem6x4 ? wl.drive.left_kg / 2 : wl.drive.left_kg;
        const a2Right_kg = isTandem6x4 ? wl.drive.right_kg / 2 : wl.drive.right_kg;
        const a3Left_kg = wl.tag ? wl.tag.left_kg : isTandem6x4 ? wl.drive.left_kg / 2 : 0;
        const a3Right_kg = wl.tag ? wl.tag.right_kg : isTandem6x4 ? wl.drive.right_kg / 2 : 0;
        const fRef = Math.max(1000, (wl.front.left_kg + wl.front.right_kg) / 2);
        const dRef = Math.max(1000, (a2Left_kg + a2Right_kg) / 2);
        const tRef = wl.tag ? Math.max(800, (wl.tag.left_kg + wl.tag.right_kg) / 2) : isTandem6x4 ? dRef : 1000;
        const t1k = (kg: number) => (kg <= 10 ? '0,0' : (kg / 1000).toLocaleString('sv-SE', { minimumFractionDigits: 1, maximumFractionDigits: 1 }));
        const activePreset = TRACK_PRESETS.find((p) => p.id === activeTrack);
        const blowoutLbl =
          testHud.blowout === 'FL'
            ? 'VF'
            : testHud.blowout === 'FR'
              ? 'HF'
              : testHud.blowout === 'RL'
                ? 'VB'
                : testHud.blowout === 'RR'
                  ? 'HB'
                  : '';
        return (
          <>
          <div
            ref={trackStackRef}
            className={`track-stack ${touchUi ? 'touch-stack' : ''}`}
            style={props.testDrive.routeMode ? { display: 'none' } : undefined}
          >
          <div className={`track-bar ${touchUi ? 'touch-bar' : ''}`} role="region" aria-label="Provbana och körhjälpmedel">
            <div className="tb-group" role="group" aria-label="Snabbstart provmoment">
              {TRACK_PRESETS.map((p) => {
                const rec = p.id !== 'dock' ? trackRecords[p.id] : undefined;
                return (
                  <button
                    key={p.id}
                    type="button"
                    className={`btn ghost small ${activeTrack === p.id ? 'sel' : ''}`}
                    onClick={() => jumpToTrack(p.id)}
                    title={rec ? `${p.hint} (Personbästa: ${rec.headline})` : p.hint}
                  >
                    {p.short}
                    {rec && <span className="tb-rec"> {formatTrackRecord(p.id as Exclude<TrackId, 'dock'>, rec.value)}</span>}
                  </button>
                );
              })}
            </div>
            <div className="tb-sep" />
            <div className="tb-group" role="group" aria-label="Typsläp (kärra / 24–25,25 m fullsläp)">
              {(
                [
                  { id: 'none', lbl: 'Solo' },
                  { id: 'box12', lbl: 'Släp 12 t' },
                  { id: 'box18', lbl: 'Släp 18 t' },
                  { id: 'full32', lbl: 'Fullsläp 32 t' },
                  { id: 'full38', lbl: 'BK4 38 t' },
                ] as { id: TrailerPresetId; lbl: string }[]
              ).map((tr) => (
                <button
                  key={tr.id}
                  type="button"
                  className={`btn ghost small ${trailerId === tr.id ? 'sel' : ''}`}
                  onClick={() => selectTrailer(tr.id)}
                  title={
                    tr.id === 'none'
                      ? 'Ensam lastbil utan släp'
                      : `${TRAILER_PRESETS[tr.id].note} – testa inskärning, bakåtförstärkning (RWA) och tungt ekipage!`
                  }
                >
                  {tr.lbl}
                </button>
              ))}
              {(trailerId !== 'none' || testHud.parkedTrailerLabel) && (
                <button
                  type="button"
                  className={`btn ghost small ${testHud.couplingAlign?.canLatch ? 'sel' : ''}`}
                  onClick={triggerCoupleToggle}
                  title={
                    trailerId !== 'none'
                      ? 'Koppla loss släpet fysiskt här på gården (sänker stödben & lägger hjulklossar, kräver låg fart) – tangent T'
                      : 'Backa mot släpets dragögla med VBG-kameran och lås kopplingen (tangent T)'
                  }
                >
                  {trailerId !== 'none'
                    ? 'Koppla loss'
                    : testHud.couplingAlign?.canLatch
                      ? '✔ Lås VBG'
                      : 'Koppla till'}{' '}
                  <kbd>T</kbd>
                </button>
              )}
            </div>
            {trailerId !== 'none' && (
              <>
                <div className="tb-sep" />
                <div className="tb-group" role="group" aria-label="Släpets lastfördelning">
                  {props.testDrive.loadedTrailerSpec?.id === trailerId ? (
                    <span className="btn ghost small sel" title="Släpet använder din verkliga lastfördelning från Kajport B!">
                      Kajport B-last
                    </span>
                  ) : (
                    (['balanced', 'front', 'rear', 'high'] as TrailerLoadPreset[]).map((p) => (
                      <button
                        key={p}
                        type="button"
                        className={`btn ghost small ${trailerLoadPreset === p ? 'sel' : ''}`}
                        onClick={() => selectTrailerLoadPreset(p)}
                        title={`${TRAILER_LOAD_PRESETS[p].label}: ${TRAILER_LOAD_PRESETS[p].note} (tryck X för genomsikt i släpskåpet)`}
                      >
                        {TRAILER_LOAD_PRESETS[p].short}
                      </button>
                    ))
                  )}
                </div>
              </>
            )}
            <div className="tb-sep" />
            <div className="tb-group" role="group" aria-label="Körbar backlutning">
              {[
                { pct: 0, lbl: '0 %' },
                { pct: 8, lbl: '+8 %' },
                { pct: 10, lbl: '+10 %' },
                { pct: -8, lbl: '−8 %' },
              ].map((gOpt) => (
                <button
                  key={gOpt.pct}
                  type="button"
                  className={`btn ghost small ${gradePct === gOpt.pct ? 'sel' : ''}`}
                  onClick={() => selectGrade(gOpt.pct)}
                  title="Simulerad väglutning (testa motorbroms VEB+ i nedförsbacke eller dragkraft uppför)"
                >
                  {gOpt.lbl}
                </button>
              ))}
            </div>
            <div className="tb-sep" />
            <div className="tb-group" role="group" aria-label="Sidvind och stormbyar">
              {(['calm', 'gale', 'storm'] as WindPresetId[]).map((wid) => {
                const wp = WIND_PRESETS[wid];
                return (
                  <button
                    key={wid}
                    type="button"
                    className={`btn ghost small ${windId === wid ? 'sel' : ''}`}
                    onClick={() => selectWind(wid)}
                    title={`${wp.label} – påverkar sidokraft, krängning och girbalans på skåp och släp`}
                  >
                    {wp.short}
                  </button>
                );
              })}
            </div>
            <div className="tb-sep" />
            <div className="tb-group" role="group" aria-label="ISO 8608 vägprofil">
              {(['A', 'B', 'C'] as IsoRoadClass[]).map((cls) => (
                <button
                  key={cls}
                  type="button"
                  className={`btn ghost small ${isoRoadClass === cls ? 'sel' : ''}`}
                  onClick={() => selectIsoRoad(cls)}
                  title={ISO_ROAD_CLASSES[cls].note}
                >
                  {ISO_ROAD_CLASSES[cls].short}
                </button>
              ))}
            </div>
            <div className="tb-sep" />
            <div className="tb-group" role="group" aria-label="Däckens mönsterdjup">
              {([10, 2] as const).map((mm) => (
                <button
                  key={mm}
                  type="button"
                  className={`btn ghost small ${treadDepthMm === mm ? 'sel' : ''}`}
                  onClick={() => selectTreadDepth(mm)}
                  title={mm === 10 ? 'Fräscha 10 mm lastbilsdäck (högre vattenplaningsgräns)' : 'Slitna 2 mm däck – vattenplanar långt tidigare i 6 mm vattenbassängen!'}
                >
                  Däck {mm} mm
                </button>
              ))}
            </div>
            <div className="tb-sep" />
            <div className="tb-group" role="group" aria-label="Simulera däckpunktering">
              {(
                [
                  { id: 'none', lbl: 'Däck OK', tip: 'Alla däck hela (normalt rullmotstånd och kurvstyvhet)' },
                  { id: 'FL', lbl: 'Punka VF', tip: 'Punktering vänster framhjul (enkelhjul) – kraftigt vänsterdrag och styrryck!' },
                  { id: 'FR', lbl: 'Punka HF', tip: 'Punktering höger framhjul (enkelhjul) – kraftigt högerdrag och styrryck!' },
                  { id: 'RL', lbl: 'Punka VB', tip: 'Punktering vänster drivhjul (dubbelmontage) – mildare sidodrag då grannhjulet bär!' },
                  { id: 'RR', lbl: 'Punka HB', tip: 'Punktering höger drivhjul (dubbelmontage) – mildare sidodrag då grannhjulet bär!' },
                ] as { id: BlowoutWheel; lbl: string; tip: string }[]
              ).map((b) => (
                <button
                  key={b.id}
                  type="button"
                  className={`btn ghost small ${blowoutWheel === b.id ? 'sel' : ''}`}
                  onClick={() => triggerBlowoutWheel(b.id)}
                  title={b.tip}
                >
                  {b.lbl}
                </button>
              ))}
            </div>
            {trailerId !== 'none' && (
              <>
                <div className="tb-sep" />
                <div className="tb-group" role="group" aria-label="Släpbroms DUOMATIC">
                  {(
                    [
                      { id: 'ebs', lbl: 'Släp EBS' },
                      { id: 'delayed', lbl: 'Släp fördröjd' },
                    ] as { id: TrailerBrakeMode; lbl: string }[]
                  ).map((bm) => (
                    <button
                      key={bm.id}
                      type="button"
                      className={`btn ghost small ${trailerBrakeMode === bm.id ? 'sel' : ''}`}
                      onClick={() => selectTrailerBrakeMode(bm.id)}
                      title={
                        bm.id === 'ebs'
                          ? 'EBS-synkroniserad släpbroms med lätt förinställning (sträcker ekipaget enligt UNECE R13 bilaga 10)'
                          : 'Fördröjd pneumatisk släpventil (τ = 0,46 s) – släpet skjuter på dragkroken i början av inbromsning!'
                      }
                    >
                      {bm.lbl}
                    </button>
                  ))}
                </div>
              </>
            )}
            <div className="tb-sep" />
            <button
              type="button"
              className={`btn ghost small ${escEnabled ? 'sel' : ''}`}
              onClick={toggleEsc}
              title="Elektronisk stabilitets- och vältprevention (ESC / RSP / ASR) – tangent E"
            >
              ESC {escEnabled ? 'PÅ' : 'AV'} <kbd>E</kbd>
            </button>
            {(trailerId === 'full32' || trailerId === 'full38') && (
              <button
                type="button"
                className={`btn ghost small ${dollyLock ? 'sel' : ''}`}
                onClick={toggleDollyLock}
                title="Pneumatisk dolly-/vändkransspärr (< 15 km/h) – låser bakre leden ψ₂ så 24/25,25 m fullsläp backar stabilt som ett 1-ledssläp! (U)"
              >
                Dollyspärr {dollyLock ? 'LÅST' : 'FRI'} <kbd>U</kbd>
              </button>
            )}
            <button
              type="button"
              className={`btn ghost small ${cruiseEnabled ? 'sel' : ''}`}
              onClick={() => toggleCruise(Math.abs(testHud.v) * 3.6)}
              title="Farthållare & utförsfarthållare (I-Cruise + automatisk VEB+-broms i nedförsbackar) – F på/av, +/− ändrar ±5 km/h"
            >
              CC {cruiseEnabled ? `${cruiseTargetKmh} km/h` : 'AV'} <kbd>F</kbd>
            </button>
            <div className="tb-sep" />
            <div className="tb-group" role="group" aria-label="I-Shift, boggipress och släpaxel">
              <button
                type="button"
                className={`btn ghost small ${driveMode !== 'standard' ? 'sel' : ''}`}
                onClick={cycleDriveMode}
                title="I-Shift körläge: Eco (tidig uppväxling + I-Roll frirullning) / Standard / Power (högre varv) – tangent 2"
              >
                {driveMode === 'eco' ? 'Eco/I-Roll' : driveMode === 'power' ? 'Power' : 'Standard'} <kbd>2</kbd>
              </button>
              <button
                type="button"
                className={`btn ghost small ${crawlerGear ? 'sel' : ''}`}
                onClick={toggleCrawlerGear}
                title="I-Shift krypväxel C1/RC1 (max 3,6 km/h) för millimeterprecision mot kaj & VBG – tangent 1"
              >
                Kryp C1 <kbd>1</kbd>
              </button>
              {vehicle.axles.length >= 3 && (
                <button
                  type="button"
                  className={`btn ghost small ${tractionAssist ? 'sel' : ''}`}
                  onClick={toggleTractionAssist}
                  title="ECAS Boggipress / Traktionshjälp (EU 1230/2012, ≤ 30 km/h): flyttar upp till +30 % drivaxeltryck från A3 → A2 – tangent P"
                >
                  Boggipress <kbd>P</kbd>
                </button>
              )}
              {trailerId !== 'none' && (
                <button
                  type="button"
                  className={`btn ghost small ${trailerAxleLiftMode !== 'off' ? 'sel' : ''}`}
                  onClick={cycleTrailerAxleLift}
                  title="Släpets lyftbara 1:a bakaxel (T1/B1): Av → Auto (lyfter vid lätt släp) → Lyft – minskar boggiskrubb & rullmotstånd (3)"
                >
                  Släpaxel: {trailerAxleLiftMode === 'off' ? 'Av' : trailerAxleLiftMode === 'auto' ? 'Auto' : 'Lyft'} <kbd>3</kbd>
                </button>
              )}
              {vehicle.axles.some((a, i) => i > 0 && a.steered) && (
                <button
                  type="button"
                  className={`btn ghost small ${tagReverseLock ? 'sel' : ''}`}
                  onClick={toggleTagReverseLock}
                  title="Backlås på medstyrande stödaxel A3 – låser A3 rakt i backväxel för exakt kajbackning (4)"
                >
                  Backlås A3 <kbd>4</kbd>
                </button>
              )}
            </div>
            {props.renderDriveLab && (
              <>
                <div className="tb-sep" />
                <button
                  type="button"
                  className={`btn ghost small ${driveLabOpen || props.chassisLabModified ? 'sel' : ''}`}
                  onClick={() => setDriveLabOpen((o) => !o)}
                  title="Öppna Chassi- & axellabbet live under provkörning – flytta axlar, boggi och släpaxlar direkt på testbanan!"
                >
                  Axellabb{props.chassisLabModified ? ' ●' : ''}
                </button>
              </>
            )}
          </div>
          {driveLabOpen && props.renderDriveLab && (
            <div className="drive-lab-popover" role="dialog" aria-label="Chassi- & axellabb (live)">
              <div className="drive-lab-head">
                <strong>Chassi- & axellabb (live)</strong>
                <button type="button" className="btn ghost small" onClick={() => setDriveLabOpen(false)} aria-label="Stäng Axellabb">
                  ✕
                </button>
              </div>
              <div className="drive-lab-body">{props.renderDriveLab(trailerId)}</div>
            </div>
          )}
          {testHud.activeTest ? (
            <div className="track-banner active" role="status">
              <strong>{testHud.activeTest.title}:</strong> {testHud.activeTest.progress}
            </div>
          ) : testHud.testResult ? (
            <div className={`track-banner ${testHud.testResult.passed ? 'pass' : 'fail'}`} role="status">
              {testHud.lastWasRecord && <span className="tb-newrec">★ NYTT REKORD! </span>}
              <strong>
                {testHud.testResult.title} – {testHud.testResult.headline}
              </strong>{' '}
              <span>{testHud.testResult.detail}</span>
            </div>
          ) : activePreset && activePreset.id !== 'dock' ? (
            <div className="track-banner hint" role="status">
              <strong>{activePreset.label}:</strong> {activePreset.hint}
            </div>
          ) : null}
          </div>
          {pip.leftMirror && (
            <div
              className={`mirror-frame ${touchUi ? 'mirror-touch' : ''}`}
              style={{ left: pip.leftMirror.x, bottom: pip.leftMirror.y, top: 'auto', right: 'auto', width: pip.leftMirror.w, height: pip.leftMirror.h }}
              aria-hidden="true"
            >
              <span>VÄNSTER BACKSPEGEL</span>
              {testHud.mirrorWideAngle && <em>VIDVINKEL</em>}
            </div>
          )}
          {pip.rightMirror && (
            <div
              className={`mirror-frame mirror-right ${touchUi ? 'mirror-touch' : ''}`}
              style={{ left: pip.rightMirror.x, bottom: pip.rightMirror.y, top: 'auto', right: 'auto', width: pip.rightMirror.w, height: pip.rightMirror.h }}
              aria-hidden="true"
            >
              <span>HÖGER BACKSPEGEL</span>
              {testHud.mirrorWideAngle && <em>VIDVINKEL</em>}
            </div>
          )}
          {pip.backupCam && (
            <div
              className={`backup-cam-frame ${touchUi ? 'backup-touch' : ''} ${testHud.couplingAlign?.canLatch ? 'latch-ready' : ''}`}
              style={{ left: pip.backupCam.x, bottom: pip.backupCam.y, transform: 'none', width: pip.backupCam.w, height: pip.backupCam.h }}
            >
              <div className="bc-head">
                <span>{testHud.parkedTrailerLabel ? 'VBG-KOPPLINGSKAMERA' : 'BACKKAMERA'}</span>
                {testHud.couplingAlign && (
                  <em>
                    {testHud.couplingAlign.dist_m.toLocaleString('sv-SE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} m ·{' '}
                    {Math.round(testHud.couplingAlign.latErr_m * 100)} cm
                  </em>
                )}
              </div>
              <svg className="bc-grid" viewBox="0 0 240 136" aria-hidden="true">
                <line x1="120" y1="22" x2="120" y2="122" stroke="rgba(240,180,90,0.65)" strokeWidth="1" strokeDasharray="4 4" />
                <line x1="48" y1="118" x2="86" y2="54" stroke="rgba(63,185,80,0.75)" strokeWidth="1.4" />
                <line x1="192" y1="118" x2="154" y2="54" stroke="rgba(63,185,80,0.75)" strokeWidth="1.4" />
                <line x1="66" y1="90" x2="174" y2="90" stroke="rgba(210,153,34,0.65)" strokeWidth="1" />
                <line x1="56" y1="110" x2="184" y2="110" stroke="rgba(248,81,73,0.75)" strokeWidth="1.4" />
              </svg>
              {testHud.couplingAlign && (
                <div className={`bc-hint ${testHud.couplingAlign.canLatch ? 'ok' : ''}`}>
                  {testHud.couplingAlign.hint}
                </div>
              )}
            </div>
          )}
          {testHud.mouseSteerActive && (
            <div className="mouse-steer-hud" role="status" aria-label="Musratt aktiv">
              <div className="ms-top">
                <span>🖱 Musratt (N · högerklick centrerar)</span>
                <strong>{Math.round(-testHud.steerDeg)}°</strong>
              </div>
              <div className="ms-track">
                <i className="ms-mid" />
                <b
                  className="ms-knob"
                  style={{ left: `${Math.max(4, Math.min(96, 50 - (testHud.steerDeg / ((DRIVE_TEST.maxSteer * 180) / Math.PI)) * 46))}%` }}
                />
              </div>
            </div>
          )}
          <div
            className={`test-hud num ${touchUi ? 'touch-top' : ''} ${hudBounds.compact ? 'compact' : ''}`}
            style={{
              maxHeight: `${hudBounds.testHudMaxHeightPx}px`,
              ...(hudBounds.testHudTopPx !== null ? { top: `${hudBounds.testHudTopPx}px` } : {}),
            }}
            aria-live="off"
          >
            <div className="th-head">
              <div style={{ flex: 1, minWidth: 0 }}>
                <div className="th-speed">
                  <strong>{Math.round(Math.abs(testHud.v) * 3.6)}</strong> km/h{' '}
                  <span
                    className={`th-gear ${manualGear !== null ? 'man' : ''}`}
                    title="Växelläge (M: Auto/Manuell, Q/Z: växla upp/ned framåt eller R2/R1 i back)"
                  >
                    {testHud.gear === 0
                      ? 'C1'
                      : testHud.gear === -3
                        ? 'RC1'
                        : testHud.gear < 0
                          ? `R${Math.abs(testHud.gear)}`
                          : `${manualGear !== null ? 'M' : 'D'}${testHud.gear}`}
                  </span>
                  {testHud.iRollActive ? (
                    <span className="th-cc" title="I-Shift Eco I-Roll frirullning aktiv – motorn kopplas ur på tomgång i lätt medlut">
                      I-ROLL
                    </span>
                  ) : testHud.driveMode !== 'standard' ? (
                    <span className="th-grade">{testHud.driveMode === 'eco' ? 'ECO' : 'PWR'}</span>
                  ) : null}
                  {(testHud.retarderActive || testHud.vebStage > 0) && (
                    <span className="th-veb">
                      {testHud.downhillCruiseBraking ? 'VEB+ AUTO' : testHud.vebStage > 0 ? `VEB ${testHud.vebStage}` : 'VEB+'}
                    </span>
                  )}
                  {testHud.cruiseEnabled && <span className="th-cc">CC {testHud.cruiseTarget_kmh}</span>}
                  {testHud.gradePct !== 0 && (
                    <span className="th-grade">{testHud.gradePct > 0 ? `+${testHud.gradePct}%` : `${testHud.gradePct}%`}</span>
                  )}
                </div>
                <div className="th-rpm" title="Motorvarvtal, aktuellt vridmoment och turboladdtryck (grönt fält 950–1 450 rpm)">
                  <i style={{ width: `${rpmPct}%`, background: rpmCol }} />
                  <span>
                    {Math.round(testHud.rpm)} rpm · {Math.round(testHud.engineTorque_Nm)} Nm · {(testHud.turboBoost * 2.4).toLocaleString('sv-SE', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} bar
                  </span>
                </div>
                <div className="th-lamps" aria-label="Elektroniska stödsystem">
                  <span className={`th-lamp ${testHud.absActive ? 'on warn' : ''}`} title="Låsningsfria bromsar (ABS)">ABS</span>
                  <span className={`th-lamp ${testHud.asrActive ? 'on warn' : !testHud.escEnabled ? 'off' : ''}`} title="Antispinn (ASR)">ASR</span>
                  <span className={`th-lamp ${testHud.escActive ? 'on warn' : !testHud.escEnabled ? 'off' : ''}`} title="Elektronisk antisladd (ESC)">ESC</span>
                  <span className={`th-lamp ${testHud.rspActive ? 'on bad' : !testHud.escEnabled ? 'off' : ''}`} title="Vältprevention (Roll Stability Program)">RSP</span>
                  <span
                    className={`th-lamp ${testHud.diffLockActive ? 'on warn' : testHud.diffLock ? 'off' : ''}`}
                    title={
                      testHud.diffLockActive
                        ? 'Mekanisk diffspärr (DLC) låst på drivaxeln'
                        : testHud.diffLock
                          ? 'Diffspärr begärd – kopplas in automatiskt ≤ 30 km/h'
                          : 'Mekanisk diffspärr (tangent G, aktiv ≤ 30 km/h)'
                    }
                  >
                    DIFF
                  </span>
                  {Math.abs(testHud.muLeft - testHud.muRight) > 0.05 && (
                    <span
                      className="th-lamp on bad"
                      title={`Split-μ! Vänster hjulspår μ = ${testHud.muLeft.toLocaleString('sv-SE', { maximumFractionDigits: 2 })} / Höger hjulspår μ = ${testHud.muRight.toLocaleString('sv-SE', { maximumFractionDigits: 2 })}`}
                    >
                      SPLIT-μ {testHud.muLeft.toLocaleString('sv-SE', { maximumFractionDigits: 1 })}/{testHud.muRight.toLocaleString('sv-SE', { maximumFractionDigits: 1 })}
                    </span>
                  )}
                  {testHud.springBrakeActive ? (
                    <span className="th-lamp on bad" title="Fjäderbroms aktiverad (< 4,5 bar lufttryck) – stanna och låt kompressorn ladda!">
                      FJÄDERBROMS!
                    </span>
                  ) : testHud.lowAirWarn ? (
                    <span className="th-lamp on bad" title="Lågt lufttryck i bromstankarna (< 6,0 bar)">
                      LUFT!
                    </span>
                  ) : null}
                  {testHud.windSpeed_ms >= 1 && (
                    <span
                      className={`th-lamp ${testHud.windSpeed_ms >= 18 ? 'on bad' : 'on warn'}`}
                      title={`Sidvind mot skåpet: ${testHud.windLat_kN.toLocaleString('sv-SE', { maximumFractionDigits: 1, minimumFractionDigits: 1 })} kN tvärkraft`}
                    >
                      VIND {Math.round(testHud.windSpeed_ms)} m/s
                    </span>
                  )}
                  {testHud.blowout !== 'none' && (
                    <span
                      className="th-lamp on bad"
                      title={`Däckpunktering på ${blowoutLbl} – sidodrag ${(Math.abs(testHud.blowoutYawTorque_Nm) / 1000).toLocaleString('sv-SE', { maximumFractionDigits: 1, minimumFractionDigits: 1 })} kNm`}
                    >
                      PUNKA {blowoutLbl}
                    </span>
                  )}
                  {testHud.stretchBrakeActive && (
                    <span className="th-lamp on info" title="Släpsträckbroms aktiv (H) – bromsar enbart släpet för att sträcka dragstången i kurva/nedförsbacke">
                      STRÄCK
                    </span>
                  )}
                  {testHud.hillHoldActive && (
                    <span className="th-lamp on ok" title="Backstartshjälp (Hill-Hold) håller bromstrycket i motlut tills gas ges!">
                      HILL-HOLD
                    </span>
                  )}
                  {testHud.dollyLockedActive && (
                    <span className="th-lamp on ok" title="Pneumatisk vändkransspärr aktiv (< 15 km/h) – ψ₂ låst för stabil fullsläpsbackning!">
                      DOLLY LÅST
                    </span>
                  )}
                  {testHud.tractionAssistActive && (
                    <span
                      className="th-lamp on info"
                      title={`ECAS Boggipress aktiv: +${Math.round(testHud.tractionTransfer_kg).toLocaleString('sv-SE')} kg överfört från A3 → A2`}
                    >
                      BOGGI +{Math.round(testHud.tractionTransfer_kg / 100) / 10}t
                    </span>
                  )}
                  {testHud.trailerAxleLifted && (
                    <span className="th-lamp on ok" title="Släpets 1:a bakaxel (T1/B1) är upplyft – minskat rullmotstånd & boggiskrubb">
                      SLÄPAXEL UPPE
                    </span>
                  )}
                  {testHud.tagReverseLock && testHud.reverse && (
                    <span className="th-lamp on info" title="Backlås aktivt: medstyrande stödaxel A3 låst rakt">
                      A3 LÅST
                    </span>
                  )}
                  {testHud.gamepadLabel && (
                    <span className="th-lamp on info" title="Ansluten Web Gamepad / USB-ratt & pedaler">
                      🎮 {testHud.gamepadLabel.toUpperCase()}
                    </span>
                  )}
                  {testHud.sloshCount > 0 && (
                    <span
                      className={`th-lamp ${testHud.sloshIntensity >= 0.6 ? 'on bad' : testHud.sloshIntensity >= 0.28 ? 'on warn' : 'on info'}`}
                      title={`Vätskeskvalp i ${testHud.sloshCount} delvis fylld${testHud.sloshCount > 1 ? 'a' : ''} tank${testHud.sloshCount > 1 ? 'ar' : ''}`}
                    >
                      SKVALP {Math.round(testHud.sloshIntensity * 100)}%
                    </span>
                  )}
                </div>
                <div className="th-btns">
                  <button className="btn ghost small th-cam" onClick={cycleDriveCam} title="Byt körkamera inkl. Sidoruta back (C)">
                    {DRIVE_CAM_LABEL[driveCam]} <kbd>C</kbd>
                  </button>
                  <button
                    type="button"
                    className="btn ghost small th-cam"
                    onClick={() => driveRecenterRef.current?.()}
                    title="Centrera fri kamera och zoom (0, Home eller dubbelklick i vyn)"
                    aria-label="Centrera körkamera"
                  >
                    ⌖<kbd>0</kbd>
                  </button>
                  {props.onOpenCameraSettings && (
                    <button
                      type="button"
                      className="btn ghost small th-cam"
                      onClick={props.onOpenCameraSettings}
                      title="Kamerainställningar (FOV, känslighet, fri kamera, följeavstånd)"
                      aria-label="Kamerainställningar"
                    >
                      ⚙
                    </button>
                  )}
                  <button
                    className={`btn ghost small th-cam ${mirrorMode !== 'off' ? 'sel' : ''}`}
                    onClick={cycleMirrorMode}
                    title="Backspeglar: Auto (båda vid släp/back/hytt) → Alltid båda → Vänster → Av (V)"
                  >
                    Speglar: {mirrorMode === 'auto' ? 'Auto' : mirrorMode === 'both' ? 'Båda' : mirrorMode === 'left' ? 'Vänster' : 'Av'}{' '}
                    <kbd>V</kbd>
                  </button>
                  <button
                    className={`btn ghost small th-cam ${testHud.trajectoryVisible ? 'sel' : ''}`}
                    onClick={cycleTrajMode}
                    title="Prediktiva 3D-spårlinjer på asfalten för bil & släp: Auto → På → Av (J)"
                  >
                    Spår: {trajMode === 'auto' ? 'Auto' : trajMode === 'on' ? 'På' : 'Av'} <kbd>J</kbd>
                  </button>
                  <button
                    className={`btn ghost small th-cam ${vebStage > 0 || testHud.retarderActive ? 'sel' : ''}`}
                    onClick={cycleVebStage}
                    title="3-stegs VEB+-spak: klicka/tryck B för steg 0→1→2→3, eller håll inne B för 100 % motorbroms!"
                  >
                    VEB+ {vebStage > 0 ? `${vebStage}/3` : 'Av'} <kbd>B</kbd>
                  </button>
                  <button
                    className={`btn ghost small th-cam ${cruiseEnabled ? 'sel' : ''}`}
                    onClick={() => toggleCruise(Math.abs(testHud.v) * 3.6)}
                    title="Farthållare & utförsfarthållare (F på/av, +/− ändrar ±5 km/h)"
                  >
                    CC {cruiseEnabled ? `${cruiseTargetKmh}` : 'Av'} <kbd>F</kbd>
                  </button>
                  {!touchUi && (
                    <button
                      className={`btn ghost small th-cam ${mouseSteer ? 'sel' : ''}`}
                      onClick={toggleMouseSteer}
                      title="Steglös musstyrning (Musratt) – högerklick centrerar ratten till 0° (N)"
                    >
                      Musratt <kbd>N</kbd>
                    </button>
                  )}
                  <button
                    className={`btn ghost small th-cam ${reverseHoldSteer ? 'sel' : ''}`}
                    onClick={toggleReverseHoldSteer}
                    title="Back-ratthållning: håller styrvinkeln lugnt under 9 km/h i back så du slipper pump-knacka! (K)"
                  >
                    Backratt: {reverseHoldSteer ? 'Håll' : 'Auto'} {!touchUi && <kbd>K</kbd>}
                  </button>
                  <button className={`btn ghost small th-cam ${xrayBox ? 'sel' : ''}`} onClick={toggleXrayBox} title="Genomskinliga skåpväggar för att se lasten röra sig (X)">
                    Skåp {xrayBox ? 'genomsikt' : 'tätt'} <kbd>X</kbd>
                  </button>
                  <button
                    className="btn ghost small th-cam"
                    onClick={() => {
                      if (testHud.reverse) {
                        reverseGearRef.current = 1;
                      } else shiftManualGear(-1);
                    }}
                    title="Växla ned framåt eller välj R1 krypback (Z)"
                  >
                    −<kbd>Z</kbd>
                  </button>
                  <button className={`btn ghost small th-cam ${manualGear !== null ? 'sel' : ''}`} onClick={toggleManualMode} title="Växla mellan automat och manuell I-Shift (M)">
                    {manualGear !== null ? 'Man' : 'Auto'}<kbd>M</kbd>
                  </button>
                  <button
                    className="btn ghost small th-cam"
                    onClick={() => {
                      if (testHud.reverse) {
                        reverseGearRef.current = 2;
                      } else shiftManualGear(1);
                    }}
                    title="Växla upp framåt eller välj R2 högback 16 km/h (Q)"
                  >
                    +<kbd>Q</kbd>
                  </button>
                  <button
                    className={`btn ghost small th-cam ${diffLock ? 'sel' : ''}`}
                    onClick={toggleDiffLock}
                    title="Mekanisk differentialspärr på drivaxeln – maxgrepp på iskant/Split-μ upp till 30 km/h (G)"
                  >
                    Diff<kbd>G</kbd>
                  </button>
                  {(trailerId === 'full32' || trailerId === 'full38') && (
                    <button
                      type="button"
                      className={`btn ghost small th-cam ${dollyLock ? 'sel' : ''}`}
                      onClick={toggleDollyLock}
                      title="Pneumatisk dolly-/vändkransspärr (< 15 km/h) – låser vändkransen vid backning av 24/25,25 m fullsläp (U)"
                    >
                      Dolly {dollyLock ? 'låst' : 'fri'}<kbd>U</kbd>
                    </button>
                  )}
                  <button
                    type="button"
                    className={`btn ghost small th-cam th-panic ${touchPressed.panicBrake ? 'sel' : ''}`}
                    title="Håll inne för 100 % nödbroms (Skift / Mellanslag)"
                    aria-label="100 procent nödbroms"
                    {...bindHold('panicBrake')}
                  >
                    100 % Nödbroms
                  </button>
                  {trailerId !== 'none' && (
                    <button
                      type="button"
                      className={`btn ghost small th-cam ${testHud.stretchBrakeActive ? 'sel' : ''}`}
                      title="Släpsträckbroms (håll H) – bromsar enbart släpet och sträcker ekipaget i utförsbacke och halka"
                      {...bindHold('stretchBrake')}
                    >
                      Sträck<kbd>H</kbd>
                    </button>
                  )}
                  {props.testDrive.altLifted && (
                    <button
                      className={`btn ghost small th-cam ${testHud.tagLiftedLive ? 'sel' : ''}`}
                      onClick={() => {
                        touchCtrlRef.current.toggleTagLift = true;
                      }}
                      title="Lyft/sänk stödaxeln live under körning (L)"
                    >
                      {props.testDrive.altLifted.axleId} {testHud.tagLiftedLive ? 'uppe' : 'nere'} <kbd>L</kbd>
                    </button>
                  )}
                </div>
                <div className="th-btns th-lights-row" aria-label="Belysning, blinkers och signalhorn">
                  <button
                    type="button"
                    className={`btn ghost small th-cam ${blinkerMode === 'left' || blinkerMode === 'hazard' ? (testHud.blinkOn ? 'sel blink-on' : 'sel') : ''}`}
                    onClick={() => toggleBlinker('left')}
                    title="Vänster blinkers (med automatisk rattåtergång, synkad med släp) – tangent ,"
                  >
                    ◀<kbd>,</kbd>
                  </button>
                  <button
                    type="button"
                    className={`btn ghost small th-cam ${blinkerMode === 'right' || blinkerMode === 'hazard' ? (testHud.blinkOn ? 'sel blink-on' : 'sel') : ''}`}
                    onClick={() => toggleBlinker('right')}
                    title="Höger blinkers (med automatisk rattåtergång, synkad med släp) – tangent ."
                  >
                    ▶<kbd>.</kbd>
                  </button>
                  <button
                    type="button"
                    className={`btn ghost small th-cam ${blinkerMode === 'hazard' ? 'sel' : ''}`}
                    onClick={() => toggleBlinker('hazard')}
                    title="Varningsblinkers på bil och släp – tangent 5"
                  >
                    ⚠<kbd>5</kbd>
                  </button>
                  <button
                    type="button"
                    className={`btn ghost small th-cam ${highBeam ? 'sel' : ''}`}
                    onClick={toggleHighBeam}
                    title="Helljus + takljusbåge (kraftigare ljuskäglor vid kväll/natt) – tangent I"
                  >
                    Helljus<kbd>I</kbd>
                  </button>
                  <button
                    type="button"
                    className={`btn ghost small th-cam ${workLights ? 'sel' : ''}`}
                    onClick={toggleWorkLights}
                    title="Vita bakre LED-arbets-/backstrålkastare runt VBG och lastkaj – tangent O"
                  >
                    Arbljus<kbd>O</kbd>
                  </button>
                  <button
                    type="button"
                    className="btn ghost small th-cam"
                    onClick={() => sfx.horn()}
                    title="Pneumatiskt tvåtons tryckluftshorn – tangent Y"
                  >
                    Tuta<kbd>Y</kbd>
                  </button>
                  <button
                    type="button"
                    className={`btn ghost small th-cam ${engineHudOpen ? 'sel' : ''}`}
                    onClick={() => setEngineHudOpen((o) => !o)}
                    title="Visa/dölj detaljerad live motortelemetri (momentkurva, kopplingstemp, kylvätska, BSFC-förbrukning & 15 s graf) – tangent 6"
                  >
                    Motor<kbd>6</kbd>
                  </button>
                </div>
              </div>
              <svg className="th-gcircle" viewBox="-42 -42 84 84" aria-label="Friktionscirkel (G-kraft)">
                <circle r="34" fill="rgba(255,255,255,0.03)" stroke="rgba(160,180,200,0.45)" strokeWidth="1.2" strokeDasharray="3 3" />
                {rollR !== null && rollR < 33 && (
                  <circle r={rollR} fill="none" stroke="rgba(248,81,73,0.45)" strokeWidth="1" strokeDasharray="2 2" />
                )}
                <line x1="-34" y1="0" x2="34" y2="0" stroke="rgba(255,255,255,0.12)" strokeWidth="1" />
                <line x1="0" y1="-34" x2="0" y2="34" stroke="rgba(255,255,255,0.12)" strokeWidth="1" />
                <line x1="0" y1="0" x2={gx * 34} y2={gy * 34} stroke={dotColor} strokeWidth="1.5" opacity="0.65" />
                <circle cx={gx * 34} cy={gy * 34} r="4.2" fill={dotColor} />
                <text x="0" y="-36" textAnchor="middle" fontSize="6.5" fill="#8b98a8">
                  μ·g
                </text>
              </svg>
            </div>
            <div className="th-chassis">
              <svg className="th-wheels" viewBox="0 0 130 74" aria-label="Dynamiska hjullaster per axel">
                {/* Chassiram ovanifrån (fronten uppåt) */}
                <rect x="44" y="6" width="42" height="62" rx="4" fill="rgba(255,255,255,0.04)" stroke="rgba(160,180,200,0.28)" strokeWidth="1" />
                <line x1="40" y1="18" x2="90" y2="18" stroke="rgba(160,180,200,0.4)" strokeWidth="1.5" />
                <line x1="40" y1="45" x2="90" y2="45" stroke="rgba(160,180,200,0.4)" strokeWidth="2" />
                {vehicle.axles.length >= 3 && (
                  <line
                    x1="40"
                    y1="60"
                    x2="90"
                    y2="60"
                    stroke={isTandem6x4 ? 'rgba(160,180,200,0.4)' : 'rgba(160,180,200,0.28)'}
                    strokeWidth={isTandem6x4 ? '2' : '1.5'}
                    strokeDasharray={wl.tag || isTandem6x4 ? undefined : '2 2'}
                  />
                )}
                {/* A1 framhjul */}
                <rect
                  x="34"
                  y="12"
                  width="7"
                  height="12"
                  rx="1.5"
                  fill={testHud.blowout === 'FL' ? '#f85149' : wheelColor(wl.front.left_kg, fRef)}
                  opacity={testHud.blowout === 'FL' ? 0.95 : wl.front.left_kg <= 10 ? 0.35 : 0.9}
                  stroke={testHud.blowout === 'FL' ? '#ffffff' : wl.front.left_kg <= 10 ? '#f85149' : 'none'}
                  strokeWidth={testHud.blowout === 'FL' ? 1.4 : undefined}
                  strokeDasharray={testHud.blowout === 'FL' ? '2 1' : undefined}
                />
                <rect
                  x="89"
                  y="12"
                  width="7"
                  height="12"
                  rx="1.5"
                  fill={testHud.blowout === 'FR' ? '#f85149' : wheelColor(wl.front.right_kg, fRef)}
                  opacity={testHud.blowout === 'FR' ? 0.95 : wl.front.right_kg <= 10 ? 0.35 : 0.9}
                  stroke={testHud.blowout === 'FR' ? '#ffffff' : wl.front.right_kg <= 10 ? '#f85149' : 'none'}
                  strokeWidth={testHud.blowout === 'FR' ? 1.4 : undefined}
                  strokeDasharray={testHud.blowout === 'FR' ? '2 1' : undefined}
                />
                <text x="31" y="21" textAnchor="end" fontSize="8" fill="#cdd6e0">{t1k(wl.front.left_kg)}</text>
                <text x="99" y="21" textAnchor="start" fontSize="8" fill="#cdd6e0">{t1k(wl.front.right_kg)}</text>
                <text x="65" y="21" textAnchor="middle" fontSize="7" fill="#8b98a8">A1</text>
                {/* A2 drivaxel (dubbelmontage) */}
                <rect
                  x="31"
                  y="39"
                  width="10"
                  height="12"
                  rx="1.5"
                  fill={testHud.blowout === 'RL' ? '#f85149' : wheelColor(a2Left_kg, dRef)}
                  opacity={testHud.blowout === 'RL' ? 0.95 : a2Left_kg <= 10 ? 0.35 : 0.9}
                  stroke={testHud.blowout === 'RL' ? '#ffffff' : a2Left_kg <= 10 ? '#f85149' : 'none'}
                  strokeWidth={testHud.blowout === 'RL' ? 1.4 : undefined}
                  strokeDasharray={testHud.blowout === 'RL' ? '2 1' : undefined}
                />
                <rect
                  x="89"
                  y="39"
                  width="10"
                  height="12"
                  rx="1.5"
                  fill={testHud.blowout === 'RR' ? '#f85149' : wheelColor(a2Right_kg, dRef)}
                  opacity={testHud.blowout === 'RR' ? 0.95 : a2Right_kg <= 10 ? 0.35 : 0.9}
                  stroke={testHud.blowout === 'RR' ? '#ffffff' : a2Right_kg <= 10 ? '#f85149' : 'none'}
                  strokeWidth={testHud.blowout === 'RR' ? 1.4 : undefined}
                  strokeDasharray={testHud.blowout === 'RR' ? '2 1' : undefined}
                />
                <text x="28" y="48" textAnchor="end" fontSize="8" fill="#cdd6e0">{t1k(a2Left_kg)}</text>
                <text x="102" y="48" textAnchor="start" fontSize="8" fill="#cdd6e0">{t1k(a2Right_kg)}</text>
                <text x="65" y="48" textAnchor="middle" fontSize="7" fill="#8b98a8">A2</text>
                {/* A3 stödaxel (6×2) eller bakre tandemdrivaxel (6×4) */}
                {wl.tag || isTandem6x4 ? (
                  <>
                    <rect
                      x={isTandem6x4 ? '31' : '34'}
                      y="54"
                      width={isTandem6x4 ? '10' : '7'}
                      height="12"
                      rx="1.5"
                      fill={wheelColor(a3Left_kg, tRef)}
                      opacity={a3Left_kg <= 10 ? 0.35 : 0.9}
                      stroke={a3Left_kg <= 10 ? '#f85149' : 'none'}
                    />
                    <rect
                      x="89"
                      y="54"
                      width={isTandem6x4 ? '10' : '7'}
                      height="12"
                      rx="1.5"
                      fill={wheelColor(a3Right_kg, tRef)}
                      opacity={a3Right_kg <= 10 ? 0.35 : 0.9}
                      stroke={a3Right_kg <= 10 ? '#f85149' : 'none'}
                    />
                    <text x={isTandem6x4 ? '28' : '31'} y="63" textAnchor="end" fontSize="8" fill="#cdd6e0">{t1k(a3Left_kg)}</text>
                    <text x={isTandem6x4 ? '102' : '99'} y="63" textAnchor="start" fontSize="8" fill="#cdd6e0">{t1k(a3Right_kg)}</text>
                    <text x="65" y="63" textAnchor="middle" fontSize="7" fill="#8b98a8">A3</text>
                  </>
                ) : vehicle.axles.length >= 3 ? (
                  <text x="65" y="63" textAnchor="middle" fontSize="6.5" fill="#6f7d8e">A3 LYFT</text>
                ) : null}
              </svg>
              <div className="th-rollbox" title="Skåpets dynamiska krängningsvinkel (4-DOF pendel)">
                <svg viewBox="-36 -30 72 52" className="th-rollsvg" aria-label="Krängningshorisont">
                  <line x1="-32" y1="16" x2="32" y2="16" stroke="rgba(160,180,200,0.4)" strokeWidth="1" />
                  <g transform={`rotate(${Math.max(-25, Math.min(25, testHud.rollDeg))}, 0, 14)`}>
                    <rect x="-13" y="-14" width="26" height="24" rx="2" fill="rgba(88,166,255,0.2)" stroke={Math.abs(testHud.rollDeg) > 8 ? '#f85149' : '#79b8ff'} strokeWidth="1.5" />
                    <line x1="0" y1="-14" x2="0" y2="10" stroke="rgba(255,255,255,0.22)" strokeWidth="1" />
                  </g>
                </svg>
                <div className="th-rollval">
                  <strong>{Math.abs(testHud.rollDeg).toLocaleString('sv-SE', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}°</strong>
                  <span className="muted"> krängn.</span>
                </div>
                <div className="small muted">
                  β {Math.abs(testHud.betaDeg).toLocaleString('sv-SE', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}°
                </div>
              </div>
            </div>
            {testHud.rollRatio !== null && (
              <div className="th-bar" title="Dynamisk tippgränsandel (krängningspendel + hjullast)">
                <i style={{ width: `${Math.min(100, testHud.rollRatio * 100)}%`, background: testHud.rollRatio >= 0.9 ? '#f85149' : testHud.rollRatio >= 0.7 ? '#d29922' : '#3fb950' }} />
                <span>{Math.round(testHud.rollRatio * 100)} % av tippgränsen</span>
              </div>
            )}
            <div className="th-row">
              <span className="muted">Sidoacc. / {testHud.ax < -0.05 ? 'Broms' : 'Acc.'}</span>{' '}
              <strong>
                {(Math.abs(testHud.ay) / G).toLocaleString('sv-SE', { maximumFractionDigits: 2, minimumFractionDigits: 2 })} /{' '}
                {(Math.abs(testHud.ax) / G).toLocaleString('sv-SE', { maximumFractionDigits: 2, minimumFractionDigits: 2 })} g
              </strong>
            </div>
            <div className="th-row">
              <span className="muted">Färdbroms / Grepp</span>{' '}
              <span>
                <strong style={{ color: brkCol }}>{Math.round(testHud.brakeTemp_C)} °C</strong>
                {testHud.brakeFade < 0.99 && <span className="th-fade"> FADING {Math.round(testHud.brakeFade * 100)}%</span>}
                {' · '}
                <strong>{Math.min(100, Math.round(testHud.gripUsage * 100))} %</strong>
              </span>
            </div>
            <div className="th-row small">
              <span className="muted">Tryckluft (krets 1/2)</span>{' '}
              <span>
                <strong
                  style={{
                    color: testHud.lowAirWarn ? '#f85149' : testHud.airPressure_bar < 7.5 ? '#d29922' : '#3fb950',
                  }}
                >
                  {testHud.airPressure_bar.toLocaleString('sv-SE', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} bar
                </strong>
                {testHud.compressorOn && <span className="muted"> (laddar)</span>}
                {testHud.windLat_kN >= 0.3 && (
                  <>
                    {' · '}
                    <span className="muted">Sidvind</span>{' '}
                    <strong>{testHud.windLat_kN.toLocaleString('sv-SE', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} kN</strong>
                  </>
                )}
              </span>
            </div>
            <div className="th-row small">
              <span className="muted">Styrkänsla / Däck</span>{' '}
              <span>
                <strong>{Math.abs(testHud.steeringFeel_Nm).toLocaleString('sv-SE', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} Nm</strong>
                {' · '}
                <strong style={{ color: testHud.tyreTemp_C > 95 ? '#f85149' : testHud.tyreTemp_C < 25 ? '#79b8ff' : '#3fb950' }}>
                  {Math.round(testHud.tyreTemp_C)} °C
                </strong>
                {testHud.isoRoadClass !== 'A' && (
                  <>
                    {' · '}
                    <span className="muted">Väg {testHud.isoRoadClass}</span>{' '}
                    <strong>DLC {testHud.dlc.toLocaleString('sv-SE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong>
                  </>
                )}
                {Math.abs(testHud.muLeft - testHud.muRight) > 0.05 && (
                  <>
                    {' · '}
                    <span className="muted">μ V/H</span>{' '}
                    <strong style={{ color: '#f85149' }}>
                      {testHud.muLeft.toLocaleString('sv-SE', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} /{' '}
                      {testHud.muRight.toLocaleString('sv-SE', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}
                    </strong>
                  </>
                )}
              </span>
            </div>
            <div className="th-row small" title="Digital ombordvåg (Load Indicator i hytten – luftfjädringens tryckgivare ±0,15 t)">
              <span className="muted">Ombordvåg</span>{' '}
              <strong>
                A1 {testHud.onboardScale.front_t.toLocaleString('sv-SE', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}t · Boggi{' '}
                {testHud.onboardScale.rear_t.toLocaleString('sv-SE', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}t
                {testHud.onboardScale.trailer_t != null
                  ? ` · Släp ${testHud.onboardScale.trailer_t.toLocaleString('sv-SE', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}t`
                  : ''}{' '}
                ({testHud.onboardScale.total_t.toLocaleString('sv-SE', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} t)
              </strong>
            </div>
            <div className="th-row small">
              <span className="muted">Last i skåpet</span>{' '}
              <strong style={{ color: testHud.tippedCargoCount > 0 ? '#f85149' : testHud.shiftedCount > 0 ? '#d29922' : '#3fb950' }}>
                {testHud.tippedCargoCount > 0
                  ? `${testHud.tippedCargoCount} tippade · ${testHud.shiftedCount} förskjutna`
                  : testHud.shiftedCount > 0
                    ? `${testHud.shiftedCount} kollin förskjutna`
                    : 'Stilla / säkrad'}
              </strong>
            </div>
            {testHud.conesKnocked > 0 && (
              <div className="th-row small">
                <span className="muted">Koner fällda (älgtest/slalom)</span> <strong style={{ color: '#d29922' }}>{testHud.conesKnocked}</strong>
              </div>
            )}
            {testHud.lastStop && (
              <div className="th-row small">
                <span className="muted">Senaste stopp ({testHud.lastStop.kmh} → 0)</span>{' '}
                <strong>{testHud.lastStop.dist_m.toLocaleString('sv-SE', { maximumFractionDigits: 1, minimumFractionDigits: 1 })} m</strong>
              </div>
            )}
            {testHud.trailer && (() => {
              const tr = testHud.trailer;
              const absPsi = Math.abs(tr.articulationDeg);
              const absPsi2 = Math.abs(tr.turntableArticulationDeg);
              const psiCol = tr.jackknife ? '#f85149' : tr.jackknifeWarn ? '#d29922' : '#79b8ff';
              const trBrkCol = tr.brakeTemp_C >= 320 ? '#f85149' : tr.brakeTemp_C >= 220 ? '#d29922' : '#3fb950';
              const al = tr.axleLoads;
              const isBk4 = tr.id === 'full38' || tr.rearAxles >= 3;
              const boxH = isBk4 ? 21 : 19;
              return (
                <div className="th-trailer" title="Kopplat typsläp: ledvinkel ψ (samt vändkransled ψ₂ för fullsläp), axellastfördelning, krängning, RWA, DUOMATIC-luftkrets och släpbromstemperatur">
                  <svg viewBox={tr.isFullTrailer ? '-28 -14 56 48' : '-26 -14 52 38'} className="th-hitchsvg" aria-label="Ledvinkel dragbil–släp">
                    <rect x="-6" y="-12" width="12" height="14" rx="2" fill="rgba(255,255,255,0.16)" stroke="#8b98a8" strokeWidth="1" />
                    <circle cx="0" cy="3" r="2" fill="#f0b45a" />
                    {tr.isFullTrailer ? (
                      <g transform={`rotate(${Math.max(-70, Math.min(70, -tr.articulationDeg))}, 0, 3)`}>
                        <line x1="0" y1="3" x2="0" y2="10" stroke={psiCol} strokeWidth="1.5" />
                        <rect x="-4.2" y="8" width="8.4" height="5" rx="1" fill="rgba(160,180,200,0.22)" stroke={psiCol} strokeWidth="1" />
                        <circle cx="0" cy="10.5" r="1.8" fill="#3fb950" />
                        <g transform={`rotate(${Math.max(-70, Math.min(70, -tr.turntableArticulationDeg))}, 0, 10.5)`}>
                          <rect x="-5.5" y="10.5" width="11" height={boxH} rx="1.5" fill="rgba(88,166,255,0.22)" stroke={psiCol} strokeWidth="1.3" />
                          {isBk4 && (
                            <>
                              <line x1="-7.2" y1="22.5" x2="-5.5" y2="22.5" stroke={psiCol} strokeWidth="1.4" />
                              <line x1="5.5" y1="22.5" x2="7.2" y2="22.5" stroke={psiCol} strokeWidth="1.4" />
                              <line x1="-7.2" y1="25.5" x2="-5.5" y2="25.5" stroke={psiCol} strokeWidth="1.4" />
                              <line x1="5.5" y1="25.5" x2="7.2" y2="25.5" stroke={psiCol} strokeWidth="1.4" />
                              <line x1="-7.2" y1="28.5" x2="-5.5" y2="28.5" stroke={psiCol} strokeWidth="1.4" />
                              <line x1="5.5" y1="28.5" x2="7.2" y2="28.5" stroke={psiCol} strokeWidth="1.4" />
                            </>
                          )}
                        </g>
                      </g>
                    ) : (
                      <g transform={`rotate(${Math.max(-70, Math.min(70, -tr.articulationDeg))}, 0, 3)`}>
                        <line x1="0" y1="3" x2="0" y2="9" stroke={psiCol} strokeWidth="1.5" />
                        <rect x="-5.5" y="9" width="11" height="13" rx="1.5" fill="rgba(88,166,255,0.22)" stroke={psiCol} strokeWidth="1.3" />
                      </g>
                    )}
                  </svg>
                  <div className="th-trinfo">
                    <div className="small">
                      <strong>
                        {tr.id === 'full38' ? '25,25 m BK4' : tr.isFullTrailer ? '24 m Fullsläp' : 'Typsläp'} · {(tr.combinationMass_kg / 1000).toLocaleString('sv-SE', { maximumFractionDigits: 1 })} t tåg
                      </strong>
                    </div>
                    <div className="small muted">
                      {tr.isFullTrailer ? (
                        <>
                          Led ψ₁/ψ₂{' '}
                          <strong style={{ color: psiCol }}>
                            {absPsi.toLocaleString('sv-SE', { maximumFractionDigits: 0 })}°/{absPsi2.toLocaleString('sv-SE', { maximumFractionDigits: 0 })}°
                          </strong>
                        </>
                      ) : (
                        <>
                          Led <strong style={{ color: psiCol }}>{absPsi.toLocaleString('sv-SE', { maximumFractionDigits: 0 })}°</strong>
                        </>
                      )}{' '}
                      · Krängn.{' '}
                      <strong>{Math.abs(tr.rollDeg).toLocaleString('sv-SE', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}°</strong>
                      {tr.rwaRatio !== null && (
                        <>
                          {' '}· RWA <strong style={{ color: tr.rwaRatio >= 1.4 ? '#d29922' : '#e6edf3' }}>×{tr.rwaRatio.toLocaleString('sv-SE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong>
                        </>
                      )}
                    </div>
                    <div className="small muted">
                      {tr.isFullTrailer ? (
                        <>
                          Dolly{' '}
                          <strong style={{ color: al.frontGroupLimit_kg !== null && al.frontGroup_kg > al.frontGroupLimit_kg ? '#f85149' : '#cdd6e0' }}>
                            {(al.frontGroup_kg / 1000).toLocaleString('sv-SE', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}/18 t
                          </strong>
                          {' · '}
                          {al.rearAxles >= 3 ? 'Trippel' : 'Bak'}{' '}
                          <strong style={{ color: al.rearGroup_kg > al.rearGroupLimit_kg ? '#f85149' : '#cdd6e0' }}>
                            {(al.rearGroup_kg / 1000).toLocaleString('sv-SE', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}/{Math.round(al.rearGroupLimit_kg / 1000)} t
                          </strong>
                        </>
                      ) : (
                        <>
                          Boggi{' '}
                          <strong style={{ color: al.rearGroup_kg > al.rearGroupLimit_kg ? '#f85149' : '#cdd6e0' }}>
                            {(al.rearGroup_kg / 1000).toLocaleString('sv-SE', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}/{Math.round(al.rearGroupLimit_kg / 1000)} t
                          </strong>
                          {' · '}Krok S{' '}
                          <strong style={{ color: al.couplingLoad_kg > 1500 || al.couplingLoad_kg < 0 ? '#f85149' : '#cdd6e0' }}>
                            {Math.round(al.couplingLoad_kg)} kg
                          </strong>
                        </>
                      )}
                    </div>
                    <div className="small muted">
                      Broms <strong style={{ color: trBrkCol }}>{Math.round(tr.brakeTemp_C)} °C</strong> · Luft{' '}
                      <strong>{tr.airPressure_bar.toLocaleString('sv-SE', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} bar</strong>
                      {Math.abs(tr.couplingCompressive_kN) >= 4 && (
                        <>
                          {' · '}
                          <strong style={{ color: tr.couplingCompressive_kN > 8 ? '#f85149' : '#79b8ff' }}>
                            {tr.couplingCompressive_kN > 0 ? `Skjuter +${Math.round(tr.couplingCompressive_kN)} kN` : `Sträcker ${Math.round(Math.abs(tr.couplingCompressive_kN))} kN`}
                          </strong>
                        </>
                      )}
                    </div>
                  </div>
                </div>
              );
            })()}
            <div className="th-warn">
              {testHud.blowout !== 'none' && (
                <div className="bad">
                  DÄCKPUNKTERING ({blowoutLbl}) – sidodrag{' '}
                  {(Math.abs(testHud.blowoutYawTorque_Nm) / 1000).toLocaleString('sv-SE', { maximumFractionDigits: 1, minimumFractionDigits: 1 })}{' '}
                  kNm! Styr emot och undvik panikbromsning!
                </div>
              )}
              {testHud.trailer?.axleLoads.warning && (
                <div className="warn">{testHud.trailer.axleLoads.warning}</div>
              )}
              {testHud.tipped && (
                <div className="bad">{testHud.trailer?.tipped ? 'Släpet välte!' : 'Bilen välte!'} R: börja om · Esc: avsluta</div>
              )}
              {(testHud.hydroplaning || testHud.trailer?.hydroplaning) && (
                <div className="bad">
                  VATTENPLANING! Däcken rider på vattenkilen{testHud.hydroplaningSpeed_kmh ? ` (v_p ≈ ${Math.round(testHud.hydroplaningSpeed_kmh)} km/h)` : ''} – lätta gasen!
                </div>
              )}
              {!testHud.tipped && testHud.wheelLift && <div className="bad">Hjul lyfter från marken!</div>}
              {!testHud.tipped && testHud.trailer?.wheelLift && <div className="bad">Släpets innerhjul lyfter!</div>}
              {testHud.trailer?.jackknife && <div className="bad">Släpknäck! Dragstången tar emot – kör framåt!</div>}
              {!testHud.trailer?.jackknife && testHud.trailer?.jackknifeWarn && (
                <div className="warn">
                  Varning: skarp ledvinkel (
                  {Math.round(Math.max(Math.abs(testHud.trailer.articulationDeg), Math.abs(testHud.trailer.turntableArticulationDeg)))}
                  °)!
                </div>
              )}
              {testHud.trailer?.skidding && <div className="warn">Släpet sladdar ut i sidled!</div>}
              {testHud.trailer && testHud.trailer.brakeFade < 0.99 && (
                <div className="warn">Släpets bromsar överhettade ({Math.round(testHud.trailer.brakeTemp_C)} °C) – minska farten!</div>
              )}
              {testHud.trailer?.emergencyBrakeActive && (
                <div className="bad">Släpets relänödventil utlöst (röd matningsledning &lt; 4,5 bar)!</div>
              )}
              {testHud.skidding && !testHud.hydroplaning && (
                <div className="bad">
                  {testHud.skidMode === 'oversteer' ? 'Bakvagnssladd – styr emot!' : 'Understyrning – framvagnen plogar!'}
                </div>
              )}
              {testHud.wheelspin && <div className="warn">Hjulspinn – drivgreppet räcker inte</div>}
              {testHud.powertrain.clutchOverheatWarn && (
                <div className={testHud.powertrain.clutchTemp_C >= 360 ? 'bad' : 'warn'}>
                  {testHud.powertrain.clutchTemp_C >= 360
                    ? `Koppling överhettad (${Math.round(testHud.powertrain.clutchTemp_C)} °C) – moment skyddsbegränsat! Välj krypväxel C1 [1].`
                    : `Varm torrlamellkoppling (${Math.round(testHud.powertrain.clutchTemp_C)} °C) – undvik tung start på hög växel!`}
                </div>
              )}
              {testHud.brakeFade < 0.99 && <div className="warn">Överhettade färdbromsar – använd VEB+!</div>}
              {testHud.springBrakeActive ? (
                <div className="bad">Luftbrist (&lt; 4,5 bar) – fjäderbromsen låser! Släpp bromsen så kompressorn laddar!</div>
              ) : (
                testHud.lowAirWarn && <div className="bad">Varning: lågt bromslufttryck (&lt; 6,0 bar) – sluta pumpa bromsen!</div>
              )}
            </div>
            <div className="small muted">
              {touchUi
                ? 'Välj provmoment & släp upptill · dra i rattreglaget · dra i bilden för fri kamera'
                : 'W/S gas/broms · R back · T koppla VBG · P boggipress · 1 kryp · 2 Eco/Pwr · 3 släpaxel · 6 motor · ,/. blink · I/O ljus · Y tuta · C kamera · dra/hjul fri kamera · 0 centrera'}
            </div>
          </div>
          {routeHudSnap && (
            <RouteHud
              snap={routeHudSnap}
              onUnloadStop1={() => {
                routeUnloadPendingRef.current = true;
              }}
              onCycleTraffic={() => {
                routeTrafficCycleRef.current = true;
              }}
              onRestartRoute={() => {
                routeRestartPendingRef.current = true;
              }}
              onExitRoute={() => props.onDriveEnd?.()}
              onOpenCareer={props.onOpenCareer}
            />
          )}
          {engineHudOpen && (
            <PowertrainHud
              spec={props.testDrive.params.powertrain ?? resolvePowertrain(vehicle)}
              telemetry={testHud.powertrain}
              history={ptHistory}
              bottomPx={pip.ptHudBottomPx}
              maxHeightPx={hudBounds.ptHudMaxHeightPx}
              onClose={() => setEngineHudOpen(false)}
            />
          )}
          {touchUi && (
            <div className="touch-drive" aria-label="Pekskärmsstyrning för provkörning">
              <div className="td-cluster td-left">
                <div className="td-aux">
                  <button type="button" className="td-btn td-exit" onClick={() => props.onDriveEnd?.()}>
                    ✕ Avsluta
                  </button>
                  <button
                    type="button"
                    className={`td-btn td-gear ${testHud.reverse ? 'rev' : ''}`}
                    disabled={!testHud.tipped && Math.abs(testHud.v) >= 0.3}
                    onClick={() => {
                      touchCtrlRef.current.toggleReverse = true;
                    }}
                  >
                    {testHud.tipped ? '↺ Räta upp' : testHud.reverse ? 'Växel: R (byt)' : 'Växel: D (back)'}
                  </button>
                </div>
                <div
                  className="td-slider"
                  role="slider"
                  aria-label="Steglös rattstyrning"
                  aria-valuemin={-100}
                  aria-valuemax={100}
                  aria-valuenow={Math.round(-analogSteer * 100)}
                  onPointerDown={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    sliderPtrIdRef.current = e.pointerId;
                    try {
                      e.currentTarget.setPointerCapture(e.pointerId);
                    } catch {
                      /* äldre webbläsare */
                    }
                    const r = e.currentTarget.getBoundingClientRect();
                    const raw = ((e.clientX - r.left) / Math.max(1, r.width)) * 2 - 1;
                    const sVal = Math.abs(raw) < 0.06 ? 0 : Math.max(-1, Math.min(1, -raw));
                    touchCtrlRef.current.steerAnalog = sVal;
                    setAnalogSteer(sVal);
                  }}
                  onPointerMove={(e) => {
                    if (sliderPtrIdRef.current !== e.pointerId || touchCtrlRef.current.steerAnalog === null) return;
                    const r = e.currentTarget.getBoundingClientRect();
                    const raw = ((e.clientX - r.left) / Math.max(1, r.width)) * 2 - 1;
                    const sVal = Math.abs(raw) < 0.06 ? 0 : Math.max(-1, Math.min(1, -raw));
                    touchCtrlRef.current.steerAnalog = sVal;
                    setAnalogSteer(sVal);
                  }}
                  onPointerUp={(e) => {
                    if (sliderPtrIdRef.current !== e.pointerId) return;
                    sliderPtrIdRef.current = null;
                    touchCtrlRef.current.steerAnalog = null;
                    setAnalogSteer(0);
                  }}
                  onPointerCancel={(e) => {
                    if (sliderPtrIdRef.current !== e.pointerId) return;
                    sliderPtrIdRef.current = null;
                    touchCtrlRef.current.steerAnalog = null;
                    setAnalogSteer(0);
                  }}
                  onLostPointerCapture={() => {
                    sliderPtrIdRef.current = null;
                    touchCtrlRef.current.steerAnalog = null;
                    setAnalogSteer(0);
                  }}
                >
                  <span className="td-slider-lbl">◀ Dra för steglös ratt ▶</span>
                  <i className="td-slider-mid" />
                  <b className="td-slider-knob" style={{ left: `${50 - analogSteer * 44}%` }} />
                </div>
                <div className="td-pedals">
                  <button type="button" className={`td-pad td-steer ${touchPressed.left ? 'pressed' : ''}`} aria-label="Styr vänster" {...bindHold('left')}>
                    <span>◀</span>
                    <small>Vänster</small>
                  </button>
                  <button type="button" className={`td-pad td-steer ${touchPressed.right ? 'pressed' : ''}`} aria-label="Styr höger" {...bindHold('right')}>
                    <span>▶</span>
                    <small>Höger</small>
                  </button>
                </div>
              </div>
              <div className="td-cluster td-right">
                <div className="td-aux td-aux-right">
                  {cruiseEnabled && (
                    <>
                      <button type="button" className="td-btn" onClick={() => adjustCruiseKmh(-5)} aria-label="Sänk farthållare 5 km/h">
                        CC −5
                      </button>
                      <button type="button" className="td-btn" onClick={() => adjustCruiseKmh(5)} aria-label="Höj farthållare 5 km/h">
                        CC +5
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    className={`td-btn td-exit ${touchPressed.panicBrake ? 'pressed' : ''}`}
                    aria-label="100 procent nödbroms"
                    {...bindHold('panicBrake')}
                  >
                    100 % Nödbroms
                  </button>
                  {trailerId !== 'none' && (
                    <button
                      type="button"
                      className={`td-btn td-veb ${touchPressed.stretchBrake || testHud.stretchBrakeActive ? 'pressed' : ''}`}
                      aria-label="Släpsträckbroms"
                      {...bindHold('stretchBrake')}
                    >
                      Sträckbroms
                    </button>
                  )}
                  {props.testDrive.params.engineBrake_kW != null && (
                    <button
                      type="button"
                      className={`td-btn td-veb ${touchPressed.retarder || testHud.retarderActive ? 'pressed' : ''}`}
                      aria-label="VEB+ motorbroms"
                      {...bindHold('retarder')}
                    >
                      VEB+ motorbroms
                    </button>
                  )}
                </div>
                <div className="td-pedals">
                  <button type="button" className={`td-pad td-brake ${touchPressed.brake ? 'pressed' : ''}`} aria-label="Broms" {...bindHold('brake')}>
                    <span>BROMS</span>
                    <small>ABS</small>
                  </button>
                  <button type="button" className={`td-pad td-gas ${touchPressed.throttle ? 'pressed' : ''}`} aria-label="Gas" {...bindHold('throttle')}>
                    <span>GAS</span>
                    <small>{testHud.reverse ? 'Back' : 'Fram'}</small>
                  </button>
                </div>
              </div>
            </div>
          )}
          </>
        );
      })()}
      {forkliftHud && (
        <div className="forklift-hud" role="region" aria-label="Körbar motviktstruck">
          <div className="fl-head">
            <strong>{FORKLIFT_SPECS[forkliftHud.kind].label}</strong>
            <div className="row">
              {forkliftHud.tippedForward && (
                <button
                  type="button"
                  className="btn primary small"
                  onClick={() => {
                    flTouchRef.current.resetTipped = true;
                  }}
                  title="Räta upp den tippade motviktstrucken (U)"
                >
                  ↺ Räta upp truck <kbd>U</kbd>
                </button>
              )}
              <button
                type="button"
                className="btn small"
                onClick={() => props.onForkliftMode?.(forkliftHud.kind === 'counterbalance' ? 'pallet_jack' : 'counterbalance')}
                title="Byt mellan motviktstruck (3 t) och el-pallyft (2,2 t) (Tab)"
              >
                {forkliftHud.kind === 'counterbalance' ? 'Byt → El-pallyft' : 'Byt → Motviktstruck'} <kbd>Tab</kbd>
              </button>
              <button
                type="button"
                className="btn small"
                onClick={() => {
                  flTouchRef.current.cycleCam = true;
                }}
                title="Byt kamera (C)"
              >
                Kamera: {forkliftHud.camMode === 'chase' ? 'Följe' : forkliftHud.camMode === 'cab' ? 'Förare' : 'Översikt'} <kbd>C</kbd>
              </button>
              <button type="button" className="btn danger small" onClick={() => props.onForkliftMode?.('off')}>
                Avsluta <kbd>Y</kbd>
              </button>
            </div>
          </div>
          <div className="fl-metrics num">
            <div>
              <span className="muted">Fart</span>
              <strong>{forkliftHud.speedKmh.toLocaleString('sv-SE', { maximumFractionDigits: 1 })} km/h</strong>
            </div>
            <div>
              <span className="muted">Gaffelhöjd</span>
              <strong>
                {forkliftHud.forkHeight_m.toLocaleString('sv-SE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} /{' '}
                {forkliftHud.maxLift_m.toLocaleString('sv-SE', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} m
              </strong>
            </div>
            <div>
              <span className="muted">Last på gafflar</span>
              <strong>{forkliftHud.carriedName ? `${forkliftHud.carriedName} (${fmtKg(forkliftHud.carriedKg)})` : 'Tomma gafflar'}</strong>
            </div>
            <div className={forkliftHud.tippedForward || forkliftHud.rearWheelLift ? 'fl-warn' : ''}>
              <span className="muted">Framåttippning</span>
              <strong>
                {Math.round(forkliftHud.tipRatio * 100)} %
                {forkliftHud.tippedForward ? ' · TIPPAD!' : forkliftHud.rearWheelLift ? ' · BAKHJUL LÄTTAR!' : ''}
              </strong>
            </div>
          </div>
          {forkliftHud.msg && <div className="fl-msg small">{forkliftHud.msg}</div>}
          <div className="small muted fl-keys">
            <kbd>W/S</kbd> kör · <kbd>A/D</kbd> bakhjulsstyrning · <kbd>R/F</kbd> höj/sänk gafflar · <kbd>Mellanslag</kbd> lyft/ställ ned ·{' '}
            <kbd>Skift</kbd> hård broms (testa tipprisk!) · Dra/mushjul roterar/zoomar kameran (<kbd>0</kbd> centrerar) · Södra betongrampen leder ner till gården &amp; vänster sida.
          </div>
          {touchUi && (
            <div className="fl-touch">
              <div className="row">
                <button
                  type="button"
                  className="btn"
                  onPointerDown={() => (flTouchRef.current.steer = 1)}
                  onPointerUp={() => (flTouchRef.current.steer = 0)}
                  onPointerCancel={() => (flTouchRef.current.steer = 0)}
                  onPointerLeave={() => (flTouchRef.current.steer = 0)}
                >
                  ◀ Vänster
                </button>
                <button
                  type="button"
                  className="btn"
                  onPointerDown={() => (flTouchRef.current.steer = -1)}
                  onPointerUp={() => (flTouchRef.current.steer = 0)}
                  onPointerCancel={() => (flTouchRef.current.steer = 0)}
                  onPointerLeave={() => (flTouchRef.current.steer = 0)}
                >
                  Höger ▶
                </button>
                <button
                  type="button"
                  className="btn"
                  onPointerDown={() => (flTouchRef.current.lift = 1)}
                  onPointerUp={() => (flTouchRef.current.lift = 0)}
                  onPointerCancel={() => (flTouchRef.current.lift = 0)}
                  onPointerLeave={() => (flTouchRef.current.lift = 0)}
                >
                  ▲ Lyft
                </button>
                <button
                  type="button"
                  className="btn"
                  onPointerDown={() => (flTouchRef.current.lift = -1)}
                  onPointerUp={() => (flTouchRef.current.lift = 0)}
                  onPointerCancel={() => (flTouchRef.current.lift = 0)}
                  onPointerLeave={() => (flTouchRef.current.lift = 0)}
                >
                  ▼ Sänk
                </button>
              </div>
              <div className="row">
                <button type="button" className="btn primary" onClick={() => (flTouchRef.current.togglePickup = true)}>
                  {forkliftHud.carriedName ? 'Ställ ned' : 'Lyft pall'}
                </button>
                <button
                  type="button"
                  className="btn danger"
                  onPointerDown={() => (flTouchRef.current.brake = true)}
                  onPointerUp={() => (flTouchRef.current.brake = false)}
                  onPointerCancel={() => (flTouchRef.current.brake = false)}
                  onPointerLeave={() => (flTouchRef.current.brake = false)}
                >
                  Broms
                </button>
                <button
                  type="button"
                  className="btn"
                  onPointerDown={() => (flTouchRef.current.throttle = -1)}
                  onPointerUp={() => (flTouchRef.current.throttle = 0)}
                  onPointerCancel={() => (flTouchRef.current.throttle = 0)}
                  onPointerLeave={() => (flTouchRef.current.throttle = 0)}
                >
                  Backa
                </button>
                <button
                  type="button"
                  className="btn"
                  onPointerDown={() => (flTouchRef.current.throttle = 1)}
                  onPointerUp={() => (flTouchRef.current.throttle = 0)}
                  onPointerCancel={() => (flTouchRef.current.throttle = 0)}
                  onPointerLeave={() => (flTouchRef.current.throttle = 0)}
                >
                  Kör fram
                </button>
              </div>
            </div>
          )}
        </div>
      )}
      {props.depart && driveHud && (
        <div className="drive-hud num" aria-live="off">
          <div>
            <span className="muted">Fart</span> <strong>{(driveHud.v * 3.6).toLocaleString('sv-SE', { maximumFractionDigits: 0 })} km/h</strong>
          </div>
          <div>
            <span className="muted">{driveHud.a < -0.05 ? 'Inbromsning' : driveHud.a > 0.05 ? 'Acceleration' : 'Rullar'}</span>{' '}
            <strong>{Math.abs(driveHud.a).toLocaleString('sv-SE', { maximumFractionDigits: 1, minimumFractionDigits: 1 })} m/s²</strong>
          </div>
          <div>
            <span className="muted">{vehicle.axles[0]!.id} dynamiskt</span> <strong>{fmtKg(driveHud.a1)}</strong>
          </div>
          <div>
            <span className="muted">Bakaxlar dynamiskt</span> <strong>{fmtKg(driveHud.rear)}</strong>
          </div>
          <div className="small muted">Beräknat: lastöverföring vid acceleration/inbromsning. Gränserna gäller statisk last.</div>
        </div>
      )}
    </div>
  );
}

/** Lager för skyltar och markörer som ritas ovanpå efterbehandlingen */
const OVERLAY = 1;
function overlay<T extends THREE.Object3D>(o: T): T {
  o.layers.set(OVERLAY);
  return o;
}

function setOutline(g: THREE.Group, color: number | null) {
  const o = g.userData.outline as THREE.LineSegments | undefined;
  if (!o) return;
  o.visible = color !== null;
  if (color !== null) (o.material as THREE.LineBasicMaterial).color.setHex(color);
}
