import type { ReactNode } from 'react';
import type * as THREE from 'three';
import type { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type { Reflector } from 'three/examples/jsm/objects/Reflector.js';
import type { Analysis } from '../../analysis';
import type { DoubleDeckConfig } from '../../cargo/doubleDeck';
import type { RoadClass } from '../../cargo/scenario';
import type { ThermoWallConfig } from '../../cargo/thermoWall';
import type { CargoItem } from '../../cargo/types';
import type { AccessSide } from '../../game/access';
import type { CareerBadgeId, RouteEconomics } from '../../game/career';
import type { ContractCompletionResult } from '../../game/contracts';
import type { DrivingTestResult } from '../../game/drivingTests';
import type { RouteReport } from '../../game/route';
import type { EcoCoachReport } from '../../game/telemetry';
import type { TestDriveSpec } from '../../game/testDriveBuilder';
import type { CouplingAlignment } from '../../physics/couplingDock';
import type { DriveMode, LiveAxleWheels } from '../../physics/drive';
import type { InputSourceKind, VebStage } from '../../physics/driverControls';
import type { ForkliftKind } from '../../physics/forklift';
import type { LashingPlan } from '../../physics/lashing';
import type { DriveParams, MotionSample } from '../../physics/longitudinal';
import type { TrailerBrakeMode } from '../../physics/pneumatics';
import type { RoadSurface } from '../../physics/road';
import type { SecuringResult } from '../../physics/securing';
import type { IsoRoadClass } from '../../physics/suspension';
import type { TrailerAxleLiftMode } from '../../physics/tractionAssist';
import type {
  TrailerAxleLoadBreakdown,
  TrailerLoadPreset,
  TrailerPresetId,
} from '../../physics/trailer';
import type { PointLoad } from '../../physics/types';
import type { BlowoutWheel } from '../../physics/tyres';
import type { AsphaltMaterial } from '../../rendering/materials/AsphaltMaterial';
import type { MaterialLibrary } from '../../rendering/materials/MaterialLibrary';
import type { ChassisLabState } from '../../vehicles/chassisLab';
import type { VehicleProfile } from '../../vehicles/types';
import type { PowertrainLiveTelemetry } from '../components/PowertrainHud';
import type { CameraSettings } from './cameraConfig';
import type { VehicleRig } from './dockRig';
import type { AxleHandleTag, Cache, DockModel, TruckModel, YardModel } from './models';
import type { PerfSnapshot } from './perfMonitor';

export type { TestDriveSpec };

/**
 * Grafiknivå: låg (ingen skugga), medel (skuggor), hög (skarpa skuggor, ambient occlusion, glöd, kantutjämning),
 * ultra (för speldatorer med eget grafikkort, t.ex. RTX 3070: 4× MSAA, skuggkarta 2048, n8ao full upplösning,
 * speglingar i våt asfalt och is, tätare nederbörd).
 */
export type Quality = 'low' | 'medium' | 'high' | 'ultra';

/** Tid på dygnet (ljussättning). */
export type TimeOfDay = 'day' | 'evening' | 'night';

/** Ljussättning per tid på dygnet. Natten: solen under horisonten, svagt månljus, tända gatlyktor och strålkastare. */
export const TOD: Record<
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
  /** Tillåtet kopplingslastintervall K (stödlast S / kingpinlast U) för 3D-golvets kapacitetszoner */
  couplingBounds?: { minKg?: number; maxKg?: number | null };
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
  /** Visa kompakt FPS- & GPU-prestandamätare i 3D-vyn (av som standard; 0 % vilo-GPU) */
  showPerfHud?: boolean;
  /** Tillåt planspegel i våt asfalt & is på grafiknivå Ultra (standard: true; växlar live utan omstart av WebGL) */
  wetReflections?: boolean;
  /** Passiv prestandauppdatering (högst ~2 ggr/s under aktiv rendering + en gång vid viloläge) */
  onPerfSnapshot?: (snap: PerfSnapshot) => void;
}

export type View = 'snett' | 'last' | 'sida' | 'ovan';
export const VIEWS: [View, string, string][] = [
  ['snett', 'Översikt', '1'],
  ['last', 'Från kajen', '2'],
  ['sida', 'Sida', '3'],
  ['ovan', 'Ovanifrån', '4'],
];
export type DriveCam = 'chase' | 'cab' | 'window' | 'wheel' | 'top';
export const DRIVE_CAMS: DriveCam[] = ['chase', 'cab', 'window', 'wheel', 'top'];
export const DRIVE_CAM_LABEL: Record<DriveCam, string> = {
  chase: 'Följekamera',
  cab: 'Hyttvy',
  window: 'Sidoruta back',
  wheel: 'Hjulvy',
  top: 'Ovanifrån',
};
export type MirrorMode = 'auto' | 'both' | 'left' | 'off';
export type TrajectoryMode = 'auto' | 'on' | 'off';

export const COL = { good: 0x3fb950, bad: 0xf85149, sel: 0xf0b45a, path: 0x58a6ff };
export const SNAP_TOUCH = 0.12;
export const SNAP_MOUSE = 0.04;
export const DOUBLE_TAP_MS = 320;
/** Illustrativa värden (ingen beräknad fjädringsväg) */
export const SAG_FRONT_AT_LIMIT = 0.05;
export const TYRE_AT_LIMIT = 0.012;
export const AIR_DIP_PER_KG = 4e-6;
/** Dynamisk nigning: sviktning per (Δ axellast / gräns) vid acceleration/inbromsning (illustrativ) */
export const SAG_DYN = 0.1;
/** Fjädringens egenfrekvens [rad/s] och dämpning (illustrativa – ger en liten efterfjädring) */
export const SPRING_W = 8;
export const SPRING_Z = 0.32;
/** Lager för skyltar och markörer som ritas ovanpå efterbehandlingen */
export const OVERLAY = 1;

export interface Drag {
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

export interface AxleDragState {
  tag: AxleHandleTag;
  pointerId: number;
  startHitX: number;
  startPosMm: number;
  firstCommit: boolean;
}

export interface Anim {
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

export interface Sequence {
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

export interface Three {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  controls: OrbitControls;
  cache: Cache;
  matLib: MaterialLibrary;
  asphaltPbr: AsphaltMaterial;
  rig: VehicleRig;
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
  /** Direkt åtkomst till gatlyktor, strålkastare, bromsljus och bakre arbetsljus */
  lampLights: THREE.PointLight[];
  headLights: THREE.SpotLight[];
  brakeLight: THREE.PointLight | null;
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
  /** Uppdatera axelvågens LED-display */
  setDisplay?: (lines: { text: string; color?: string; size?: number }[]) => void;
  /** Uppdatera OrbitControls tyst utan att trigga re-entrant change-händelse */
  updateControlsSilent: (resetDamping?: boolean) => void;
  /** Skicka aktuell prestandastatus utan att tvinga ny rendering */
  emitPerfNow?: () => void;
  render: () => void;
  kick: () => void;
  anim: {
    sagF: number;
    sagR: number;
    tSagF: number;
    tSagR: number;
    dip: number;
    vF: number;
    vR: number;
    roll: number;
    vRoll: number;
    tRoll: number;
    cam: { p0: THREE.Vector3; p1: THREE.Vector3; t0: THREE.Vector3; t1: THREE.Vector3; start: number; dur: number } | null;
    moves: Anim[];
    seq: Sequence | null;
    last: number;
  };
}

export interface DriveHudState {
  v: number;
  a: number;
  a1: number;
  rear: number;
}

export interface ForkliftHudState {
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
}

export interface ForkliftTouchState {
  throttle: number;
  steer: number;
  lift: number;
  brake: boolean;
  togglePickup: boolean;
  cycleCam: boolean;
  resetTipped: boolean;
}

export interface TouchPressedState {
  left: boolean;
  right: boolean;
  throttle: boolean;
  brake: boolean;
  panicBrake: boolean;
  retarder: boolean;
  stretchBrake: boolean;
}

export interface TouchDriveState extends TouchPressedState {
  toggleReverse: boolean;
  toggleTagLift: boolean;
  steerAnalog: number | null;
}

export interface TestHudState {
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
}

export type TrailerBrakeModeSetting = TrailerBrakeMode;
