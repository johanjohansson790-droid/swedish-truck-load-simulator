/**
 * Typat protokoll för extern 3D-motor (Unreal Engine 5 / Puerts V8 / C++20 StlsCore).
 *
 * Helt fritt från React, Three.js och DOM-API:er. Alla fysikaliska storheter anges i SI-enheter
 * (meter, kilogram, radianer, sekund, newton, bar, °C) med samma koordinatkonventioner som
 * `docs/FYSIK.md` (lokalt fordon: x bakåt från A1, y vänster, z uppåt) och `src/physics/drive.ts`
 * (värld: X bakåt, Y uppåt, Z vänster, kurs h=0 mot −X).
 *
 * Omvandling till UE5 (centimeter, vänsterhänt Z-upp) görs uteslutande i `FStlsCoordBridge` på UE5-sidan.
 */
import type { Analysis } from '../analysis';
import type { DoubleDeckConfig } from '../cargo/doubleDeck';
import type { RoadClass, Scenario } from '../cargo/scenario';
import type { ThermoWallConfig } from '../cargo/thermoWall';
import type { CargoItem } from '../cargo/types';
import type { FreightContract } from '../game/contracts';
import type { TrackId } from '../game/drivingTests';
import type { RouteId, RouteReport, RouteSecuringConfig, RouteSegmentId } from '../game/route';
import type { EcoCoachReport } from '../game/telemetry';
import type { DriveMode } from '../physics/drive';
import type { ForkliftKind, ForkliftState } from '../physics/forklift';
import type { HctPresetId } from '../physics/multiArticulation';
import type { RoadSurface } from '../physics/road';
import type { BodyStrength, SecuringResult } from '../physics/securing';
import type { TrafficDensity } from '../physics/traffic';
import type { TrailerPresetId } from '../physics/trailer';
import type { BlowoutWheel } from '../physics/tyres';
import type { CheckStatus } from '../regulations/evaluate';
import type { EkipageAnalysis, HctCombinationAnalysis, HctEquipmentPremises, LoadableTrailerId } from '../trailerUnit';
import type { CustomSemiProfile } from '../vehicles/semiBuilder';
import type { CustomTrailerProfile } from '../vehicles/trailerBuilder';
import type { VehicleProfile } from '../vehicles/types';

export const STLS_ENGINE_PROTOCOL_VERSION = 1 as const;

export interface StlsVec3Si {
  x: number;
  y: number;
  z: number;
}

export interface StlsAxleVisualState {
  id: string;
  label: string;
  /** Avstånd bakom A1 [m] */
  x_m: number;
  driven: boolean;
  steered: boolean | null;
  liftable: boolean;
  lifted: boolean;
  /** Vänster resp. höger hjuls styrvinkel [rad] (+ = vänster) */
  steerLeft_rad: number;
  steerRight_rad: number;
  /** Ackumulerad hjulrotation [rad] */
  wheelSpin_rad: number;
  /** Vertikal fjädringskompression (axel − kaross) [m] (+ = hoptryckt) */
  suspensionCompression_m: number;
  /** Däckets radiella nedfjädring vänster/höger [m] */
  tyreDeflectionLeft_m: number;
  tyreDeflectionRight_m: number;
  /** Fysisk sidolutning av axelbalken [rad] (+ = höger sida lägre) från V/H-fjädring & hjullyft */
  axleRoll_rad: number;
  /** Aktuell bromsskivetemperatur [°C] (för termisk värmeglöd & Niagara-rök) */
  brakeTemp_C: number;
  /** Däckets slitbanetemperatur [°C] */
  tyreTemp_C: number;
  /** Dynamisk eller statisk axellast [kg] */
  load_kg: number;
  /** Dynamisk vänster-/högerhjullast [kg] (null om spårvidd saknas i statik) */
  leftLoad_kg: number | null;
  rightLoad_kg: number | null;
  /** Laglig/teknisk status enligt svensk regelkontroll */
  status: CheckStatus;
}

export interface StlsCargoVisualState {
  id: string;
  name: string;
  kind: CargoItem['kind'];
  loaded: boolean;
  mass_kg: number;
  /** Längs-, sido- och höjdposition i lastutrymmet [m] (från framstam, vänster innervägg, golv) */
  u_m: number;
  v_m: number;
  w_m: number;
  /** Aktuella ytterdimensioner efter ev. 90°-rotation [m] */
  length_m: number;
  width_m: number;
  height_m: number;
  rotated: boolean;
  /** Dynamisk sidotippvinkel (+ höger), längstippvinkel (+ framåt) och rullrotation [rad] */
  tiltRoll_rad: number;
  tiltPitch_rad: number;
  rollAngle_rad: number;
  shifted: boolean;
  tipped: boolean;
  /** Vätskeytans lutning i IBC-tank [rad] (endast för vätskekollin) */
  sloshTiltX_rad: number | null;
  sloshTiltY_rad: number | null;
}

export interface StlsArticulatedUnitVisualState {
  unitId: string;
  label: string;
  kind: 'center_axle' | 'full_trailer' | 'semitrailer' | 'link' | 'dolly';
  /** Enhetens referenspunkt (främre koppling / vändskiva) i världskoordinater [m] */
  hitchPos_m: StlsVec3Si;
  /** Enhetens axel-/skåpcentrum i världskoordinater [m] */
  pos_m: StlsVec3Si;
  heading_rad: number;
  pitch_rad: number;
  roll_rad: number;
  /** För 2-leds vändskivesläp: dollyns separata kurs [rad] */
  dollyHeading_rad: number | null;
  brakeTemp_C: number;
  rollRatio: number;
  axleLoads_kg: number[];
}

export interface StlsTrafficVisualState {
  id: string;
  kind: 'car' | 'van' | 'truck';
  pos_m: StlsVec3Si;
  heading_rad: number;
  speed_ms: number;
  braking: boolean;
}

export interface StlsWildlifeVisualState {
  id: string;
  kind: 'moose' | 'reindeer';
  pos_m: StlsVec3Si;
  heading_rad: number;
  walkPhase: number;
  visible: boolean;
}

export interface StlsSlowVehicleVisualState {
  id: string;
  pos_m: StlsVec3Si;
  heading_rad: number;
  pitch_rad: number;
  visible: boolean;
}

/**
 * 1:1-spegling av `DriveAudioState` i `src/ui/sound.ts` för direkt matning till UE5 MetaSounds.
 */
export interface StlsDriveAudioFrame {
  speed_ms: number;
  throttle: number;
  brake: number;
  reverse: boolean;
  retarderActive: boolean;
  skidding: boolean;
  wheelspin: boolean;
  snowOrIce: boolean;
  rpm: number;
  absEscPulse: boolean;
  lowAirWarn: boolean;
  windSpeed_ms: number;
  turboBoost: number;
  retarderLevel: number;
  gear: number;
  engineCylinders: 6 | 8;
  fanActive: boolean;
  isRangeShift: boolean;
  gravelLevel: number;
  wetSprayLevel: number;
}

export type StlsAudioCue =
  | 'none'
  | 'camera_flash'
  | 'wildlife_warn'
  | 'collision'
  | 'success'
  | 'fail'
  | 'unload';

export type StlsTimeOfDay = 'day' | 'dusk' | 'night';

export interface StlsDockSceneSnapshot {
  protocolVersion: typeof STLS_ENGINE_PROTOCOL_VERSION;
  vehicleId: string;
  registration: string;
  vehicleName: string;
  roadClass: RoadClass;
  roadSurface: RoadSurface;
  /** Fordonsmått [m] (null om uppgift saknas i profilen — hitta aldrig på fordonsdata!) */
  dimensions_m: {
    length: number | null;
    width: number | null;
    height: number | null;
    cargoFrontFromA1: number;
    cargoLength: number;
    cargoWidth: number;
    cargoInteriorHeight: number | null;
    floorHeight: number;
  };
  axles: StlsAxleVisualState[];
  cargoItems: StlsCargoVisualState[];
  /** Eventuellt kopplat släp / 1–3-ledat HCT-ekipage som även visas bakom dragbilen vid lastkajen */
  articulatedUnits: StlsArticulatedUnitVisualState[];
  overallStatus: CheckStatus;
  gross_kg: number;
  payload_kg: number;
  remainingCapacity_kg: number | null;
  remainingLimitedBy: string | null;
  cog_m: StlsVec3Si | null;
  securingOk: boolean | null;
  securingStrapsTotal: number;
  trailerId: TrailerPresetId;
  hctPresetId: HctPresetId | null;
  timeOfDay: StlsTimeOfDay;
  forklift: ForkliftState;
  forkliftToast: string | null;
}

export interface StlsDriveTickInput {
  /** Tidssteg [s] (rekommenderas fast 1/120 s i UE5 ackumulator; klampas säkert ≤ 0,05 s) */
  dt_s: number;
  /** 0..1 */
  throttle: number;
  /** 0..1 */
  brake: number;
  /** −1 (höger) … +1 (vänster), exakt samma tecken som `DriveInput.steer` */
  steer: number;
  reverse?: boolean;
  reverseGear?: 1 | 2;
  /** VEB+ / hjälpbroms: 0 (av) .. 3 (max) */
  retarderStep?: 0 | 1 | 2 | 3;
  /** Manuellt valt växelläge (1–12), null/utelämnad = automatlåda */
  manualGear?: number | null;
  driveMode?: DriveMode;
  crawlerGear?: boolean;
  diffLock?: boolean;
  bogiePress?: boolean;
  escEnabled?: boolean;
  dollyLocked?: boolean;
  /** Släpsträckbroms 0..1 */
  trailerStretchBrake?: number;
  /** Begär live-delavlastning vid Stopp 1 när fordonet står stilla i zonen */
  unloadStop1?: boolean;
  blowout?: BlowoutWheel;
  /** Valfri återkoppling från UE5 Landscape/Spline-raycast */
  groundElevation_m?: number;
  groundSlope_pct?: number;
  surfaceMuOverride?: number;
  muLeft?: number;
  muRight?: number;
  waterDepth_mm?: number;
  windSpeed_ms?: number;
  windDir_rad?: number;
}

export interface StlsRouteProgressSnapshot {
  active: boolean;
  routeId: RouteId | null;
  s_m: number;
  totalLength_m: number;
  segmentId: RouteSegmentId | null;
  segmentLabel: string;
  speedLimit_kmh: number;
  gradePct: number;
  roadClass: RoadClass;
  onBk4Bypass: boolean;
  lateralOffset_m: number;
  weatherWetness: number;
  weatherFogBoost: number;
  nextLandmarkLabel: string | null;
  nextLandmarkDist_m: number | null;
  activeEventBadge: string | null;
  toast: string | null;
  inStop1Zone: boolean;
  hasStop1Cargo: boolean;
  stop1Done: boolean;
  inspectionDone: boolean;
  inspectionVerdict: 'none' | 'passed' | 'failed' | 'indeterminate';
  inspectionOverloadFee_kr: number;
  violationCount: number;
  cameraFines_kr: number;
  wildlifeSavedCount: number;
  fuelUsed_l: number;
  peakBrakeTemp_C: number;
  peakCombinedG: number;
  trafficDensity: TrafficDensity;
  completed: boolean;
  reportPassed: boolean | null;
  reportStars: 0 | 1 | 2 | 3;
  reportEcoScore: number | null;
  reportNetKr: number | null;
  reportBalanceKr: number | null;
  reportSummary: string | null;
  contractTitle: string | null;
  contractEtaRemaining_s: number | null;
  audioCue: StlsAudioCue;
}

export interface StlsDriveFrameSnapshot {
  protocolVersion: typeof STLS_ENGINE_PROTOCOL_VERSION;
  elapsed_s: number;
  /** Dragbilens origo (framaxel A1) i världskoordinater [m] */
  truckPos_m: StlsVec3Si;
  truckHeading_rad: number;
  slopePct: number;
  chassisRoll_rad: number;
  chassisPitch_rad: number;
  cabRoll_rad: number;
  cabPitch_rad: number;
  /** Luftfjädrad förarstols vertikala fjädringsrörelse [m] */
  cabSeatHeave_m: number;
  heave_m: number;
  speed_ms: number;
  speed_kmh: number;
  ax_mps2: number;
  ay_mps2: number;
  beta_rad: number;
  rpm: number;
  gear: number;
  brakeTemp_C: number;
  brakeFade: number;
  tyreTemp_C: number;
  airPressure_bar: number;
  /** Självcentrerande styrmoment [Nm] — matas direkt till USB-ratt Force Feedback */
  steeringFeelTorque_Nm: number;
  rollRatio: number | null;
  /** Momentan vindhastighet [m/s] och vindriktning i världen [rad] */
  windSpeed_ms: number;
  windDir_rad: number;
  /** Aktuell friktion under vänster resp. höger hjulspår (Split-μ) */
  muLeft: number;
  muRight: number;
  splitMuActive: boolean;
  /** Dominerande greppförlust ('none' | 'understeer' | 'oversteer') */
  skidMode: 'none' | 'understeer' | 'oversteer';
  /** Skvalpintensitet i delvis fyllda IBC-tankar (0..1) */
  sloshIntensity: number;
  /** Stående vattendjup på vägen [mm] */
  waterDepth_mm: number;
  /** Aktiv däckpunktering ('none' | 'FL' | 'FR' | 'RL' | 'RR') */
  blowoutWheel: BlowoutWheel;
  /** true i steget när framaxeln passerar en broskarv (för kamerastöt & ljud) */
  bridgeJointBump: boolean;
  /** Momentan bränsleförbrukning [l/100 km], null vid stillastående */
  fuelRate_lPer100km: number | null;
  absActive: boolean;
  asrActive: boolean;
  escActive: boolean;
  rspActive: boolean;
  wheelLift: boolean;
  tipped: boolean;
  skidding: boolean;
  wheelspin: boolean;
  hydroplaning: boolean;
  provingTrackId: TrackId;
  axles: StlsAxleVisualState[];
  cargoItems: StlsCargoVisualState[];
  articulatedUnits: StlsArticulatedUnitVisualState[];
  traffic: StlsTrafficVisualState[];
  wildlife: StlsWildlifeVisualState[];
  slowVehicles: StlsSlowVehicleVisualState[];
  route: StlsRouteProgressSnapshot;
  audio: StlsDriveAudioFrame;
}

export interface StlsRouteCompleteExtra {
  ecoCoach: EcoCoachReport;
  grossTon: number;
}

export interface StlsRouteCompleteOutcome {
  net_kr?: number;
  balance_kr?: number;
  summaryExtra?: string;
}

export interface StlsSessionConfig {
  vehicle?: VehicleProfile;
  scenario?: Scenario;
  lifted?: string[];
  roadSurface?: RoadSurface;
  cargoMu?: number;
  bodyStrength?: BodyStrength;
  doubleDeck?: DoubleDeckConfig | null;
  thermoWall?: ThermoWallConfig | null;
  trailerId?: TrailerPresetId;
  loadableTrailerId?: LoadableTrailerId | null;
  trailerItems?: CargoItem[];
  customTrailer?: CustomTrailerProfile | null;
  hctPresetId?: HctPresetId | null;
  hctUnitItems?: Record<string, CargoItem[]>;
  customSemis?: Partial<Record<string, CustomSemiProfile>> | null;
  hctPremises?: HctEquipmentPremises | null;
  routeSecuring?: RouteSecuringConfig | null;
  activeContract?: FreightContract | null;
  fleetTreadDepth_mm?: number | null;
  timeOfDay?: StlsTimeOfDay;
  forkliftKind?: ForkliftKind;
  onRouteCompleted?: (report: RouteReport, extra: StlsRouteCompleteExtra) => StlsRouteCompleteOutcome | void;
}

export interface StlsStartDriveOptions {
  routeMode?: boolean;
  routeId?: RouteId;
  routeEventsEnabled?: boolean;
  trafficDensity?: TrafficDensity;
  initialSpeed_ms?: number;
  fleetTreadDepth_mm?: number | null;
}

export interface StlsSessionAnalyses {
  truck: Analysis;
  securing: SecuringResult;
  ekipage: EkipageAnalysis | null;
  hct: HctCombinationAnalysis | null;
}

/** Deterministisk orakelsvit som exporteras från Vitest/Node och verifieras i UE5 Automation Tests (`|Δ| ≤ 1e-6`). */
export interface StlsGoldenVectorSuite {
  protocolVersion: typeof STLS_ENGINE_PROTOCOL_VERSION;
  sourceVersion: string;
  generatedBy: string;
  staticCases: Array<{
    id: string;
    description: string;
    vehicleId: string;
    roadClass: RoadClass;
    lifted: string[];
    gross_kg: number;
    payload_kg: number;
    overallStatus: CheckStatus;
    axles_kg: Record<string, number>;
    cogX_mm: number | null;
    bogieEffectiveX_mm: number | null;
  }>;
  securingCases: Array<{
    id: string;
    description: string;
    mu: number;
    bodyStrength: BodyStrength;
    totalStraps: number;
    allSecured: boolean | null;
  }>;
  hctCases: Array<{
    id: string;
    description: string;
    presetId: HctPresetId;
    gross_kg: number;
    totalLength_m: number;
    overallStatus: CheckStatus;
    tractorAxles_kg: Record<string, number>;
  }>;
  driveSequence: {
    id: string;
    description: string;
    dt_s: number;
    steps: number;
    finalPos_m: StlsVec3Si;
    finalHeading_rad: number;
    finalSpeed_ms: number;
    finalRoll_rad: number;
    finalPitch_rad: number;
    finalRpm: number;
    finalGear: number;
    finalSteeringFeel_Nm: number;
    maxAbsAy_mps2: number;
  };
}
