/**
 * "Från kaj till kund" – ren TypeScript-ruttmotor (~3,4 km svensk landsvägs- & distributionsrutt).
 *
 * Innehåller noll beroende mot Three.js eller React:
 *  - C¹-samplad 3D-vägkorridor (x, y, z, kurs, lutning, hastighetsgräns, BK-klass, HCT-tillåtelse)
 *    från terminalporten via tätort, trafikplats, 80-landsväg med +7 % / −8 % backe, BK2-bro med
 *    BK4/HCT-omfart, Stopp 1 (kundgård utan lastkaj), Polisens flygande kontrollplats till Stopp 2.
 *  - Live-projektion av lastbilens världskoordinater (x, z) → (s, lateralOffset, segment, gradePct).
 *  - Live-delavlastning vid Stopp 1 (kontrollerar åtkomst via access.ts, räknar om axeltryck och
 *    lastsäkring för kvarvarande gods — exponerar framaxelfällan inför flygande kontroll).
 *  - Polisens flygande inspektion (vägning, TSFS 2017:25, HCT > 64 t och lag 1972:435 avgift).
 *  - Transportrapport (`RouteReport`) vid målgång.
 */
import { analyze, type Analysis } from '../analysis';
import type { DoubleDeckConfig } from '../cargo/doubleDeck';
import { cargoSpaceOf, type RoadClass } from '../cargo/scenario';
import { thermoWallSpan, type ThermoWallConfig } from '../cargo/thermoWall';
import type { CargoItem } from '../cargo/types';
import { lashedIds, lashingPlan } from '../physics/lashing';
import type { HctPresetId } from '../physics/multiArticulation';
import type { RoadSurface } from '../physics/road';
import {
  barrierLabel,
  DIRS,
  frictionOption,
  securingAnalysis,
  type BodyStrength,
  type Dir,
  type SecuringResult,
} from '../physics/securing';
import type { IsoRoadClass } from '../physics/suspension';
import { worst, type CheckStatus } from '../regulations/evaluate';
import type { HctRouteAllowance, HctEvaluationResult } from '../regulations/hct';
import {
  analyzeEkipage,
  analyzeHctCombination,
  type HctEquipmentPremises,
  type LoadableTrailerId,
} from '../trailerUnit';
import type { TrailerChassisOverride } from '../vehicles/chassisLab';
import type { CustomSemiProfile } from '../vehicles/semiBuilder';
import type { CustomTrailerProfile } from '../vehicles/trailerBuilder';
import type { VehicleProfile } from '../vehicles/types';
import { openSides, unloadSequence } from './access';
import { fullTrainOverloadFee, overloadFee, type OverloadUnit } from './weighing';

export type RouteId = 'kaj_till_kund' | 'vinterfjall' | 'e4_hct' | 'norrland_skog';
export type RouteScenery = 'summer_rural' | 'alpine_winter' | 'highway_coast' | 'gravel_forest';

export type RouteSegmentId =
  | 'terminal_exit'
  | 'roundabout_approach'
  | 'highway_climb'
  | 'highway_descent'
  | 'bridge_split'
  | 'customer_stop1'
  | 'inspection_highway'
  | 'logistics_stop2';

export interface RouteSample {
  /** Båglängd från rutstart [m] */
  s: number;
  x: number;
  /** Höjd över terminalplanet [m] */
  y: number;
  z: number;
  /** Enhetstangent längs körriktningen */
  tx: number;
  tz: number;
  /** Enhetsvektor åt höger (mot höger körfält/vägren) */
  rx: number;
  rz: number;
  /** Kurs [rad] enligt DriveState-konventionen (fx = −cos ψ, fz = sin ψ) */
  heading: number;
  /** Längslutning [%] (+ uppför, − utför) */
  gradePct: number;
  speedLimit_kmh: number;
  roadClass: RoadClass;
  routeAllowance: HctRouteAllowance;
  segmentId: RouteSegmentId;
  segmentLabel: string;
}

export interface RouteLandmark {
  id: 'start' | 'roundabout' | 'hill_climb' | 'hill_descent' | 'bk2_bridge' | 'stop1' | 'inspection' | 'stop2';
  label: string;
  short: string;
  sStart: number;
  sEnd: number;
  /** Sidoförskjutning [m] (+ höger, − vänster) för hållficka/omfart */
  lateralCenter_m: number;
  lateralHalfWidth_m: number;
  signText: string;
}

export interface RouteBridgeSpan {
  sStart: number;
  sEnd: number;
  /** 'truss_bk2' = stålfackverksbro med BK2-begränsning; 'cable_stay_bk4' = högbro BK4/HCT utan BK2-spärr */
  style: 'truss_bk2' | 'cable_stay_bk4';
  /** Lokal trafikföreskrift för maxlängd på bron (spelpremiss; null = ingen längdspärr) */
  localMaxLength_m: number | null;
  waterY: number;
  riverBedY: number;
}

export interface RouteBypassSpec {
  sStart: number;
  sEnd: number;
  lateralOffset_m: number;
  width_m: number;
}

export interface SpeedCameraSpec {
  id: string;
  s: number;
  limit_kmh: number;
  label: string;
}

export interface RoadworkSpec {
  id: string;
  sStart: number;
  sEnd: number;
  limit_kmh: number;
  /** Högsta säkra sidoförskjutning (+ = höger) innan man klippar avspärrningen/TMA-vagnen [m] */
  maxSafeLat_m: number;
  label: string;
}

export interface WildlifeZoneSpec {
  id: string;
  s: number;
  /** Startsidan vid skogskanten (−1 = vänster, +1 = höger) */
  startSide: -1 | 1;
  speed_ms: number;
  label: string;
}

export interface WindZoneSpec {
  id: string;
  sStart: number;
  sEnd: number;
  windSpeed_ms: number;
  /** Vindriktning i världskoordinater [rad] */
  windDir_rad: number;
  label: string;
}

export interface IcePatchSpec {
  sStart: number;
  sEnd: number;
  mu: number;
  label: string;
}

export interface GravelSpanSpec {
  sStart: number;
  sEnd: number;
  /** Uppskattad rullgrusfriktion μ (spelpremiss, t.ex. 0,55 på packad skogsbilväg) */
  mu: number;
  label: string;
}

export type WeatherFrontKind = 'rain_squall' | 'snow_squall' | 'dense_fog';

export interface WeatherZoneSpec {
  id: string;
  sStart: number;
  sEnd: number;
  kind: WeatherFrontKind;
  /** Ytväta 0..1 (driver AsphaltMaterial uWetness lokalt) */
  wetness: number;
  /** Vattenfilm [mm] vid regnskur (driver NASA TN D-2056 vattenplaning i realtid) */
  waterDepth_mm: number;
  /** Extra dimtäthet 0..1 (sänker siktsträckan i 3D-scenen) */
  fogDensityBoost: number;
  label: string;
}

export interface SlowVehicleSpec {
  id: string;
  sStart: number;
  sEnd: number;
  /** Fart [km/h] (t.ex. 30 km/h för svensk LGF-traktor) */
  speed_kmh: number;
  /** Sidoläge i höger körfält [m] */
  lateralOffset_m: number;
  label: string;
}

export interface FrostHeaveSpec {
  id: string;
  sStart: number;
  sEnd: number;
  /** Toppamplitud på tjälskott/vägskada [m] (matas in i 2-DOF-fjädringen) */
  depth_m: number;
  /** Rekommenderad maxfart över skadan [km/h] */
  recommendedMax_kmh: number;
  label: string;
}

export interface RouteDefinition {
  id: RouteId;
  name: string;
  shortName: string;
  description: string;
  scenery: RouteScenery;
  defaultRoad: RoadSurface;
  recommendedVehicleHint: string;
  maxClimbPct: number;
  maxDescentPct: number;
  totalLength_m: number;
  /** Total asfalterad vägbredd (två körfält + vägren) [m] */
  roadWidth_m: number;
  /** Halv körfältsförskjutning från mittlinje till höger/mötande körfält [m] */
  laneOffset_m: number;
  /** Samplingssteg [m] */
  step_m: number;
  samples: readonly RouteSample[];
  landmarks: readonly RouteLandmark[];
  bridgeSpan: RouteBridgeSpan | null;
  /** Parallell BK4/HCT-omfart förbi BK2-bron (null om huvudbron redan är BK4/HCT) */
  bk4Bypass: RouteBypassSpec | null;
  bridgeJoints_s: readonly number[];
  isoZones: readonly { sStart: number; sEnd: number; cls: IsoRoadClass }[];
  stop1S: number;
  stop1Label: string;
  inspectionS: number;
  stop2OffsetFromEnd_m: number;
  stop2Label: string;
  guardrailSpans: readonly [number, number][];
  signs: readonly { s: number; lat: number; text: string }[];
  lampSites: readonly { s: number; side: -1 | 1 }[];
  speedCameras: readonly SpeedCameraSpec[];
  roadworks: readonly RoadworkSpec[];
  wildlifeZones: readonly WildlifeZoneSpec[];
  windZones: readonly WindZoneSpec[];
  icePatches: readonly IcePatchSpec[];
  gravelSpans: readonly GravelSpanSpec[];
  weatherZones: readonly WeatherZoneSpec[];
  slowVehicles: readonly SlowVehicleSpec[];
  frostHeaves: readonly FrostHeaveSpec[];
}

interface SegmentMeta {
  id: RouteSegmentId;
  label: string;
  speedLimit_kmh: number;
  roadClass: RoadClass;
  routeAllowance: HctRouteAllowance;
}

interface RouteBuildInput {
  id: RouteId;
  name: string;
  shortName: string;
  description: string;
  scenery: RouteScenery;
  defaultRoad: RoadSurface;
  recommendedVehicleHint: string;
  maxClimbPct: number;
  maxDescentPct: number;
  roadWidth_m: number;
  laneOffset_m: number;
  controlPoints: readonly [number, number][];
  elevationFn: (s: number) => number;
  segmentMetaFn: (s: number) => SegmentMeta;
  buildLandmarks: (totalLength_m: number) => RouteLandmark[];
  bridgeSpan: RouteBridgeSpan | null;
  bk4Bypass: RouteBypassSpec | null;
  bridgeJoints_s: readonly number[];
  isoZones: readonly { sStart: number; sEnd: number; cls: IsoRoadClass }[];
  stop1S: number;
  stop1Label: string;
  inspectionS: number;
  stop2OffsetFromEnd_m: number;
  stop2Label: string;
  guardrailSpans: readonly [number, number][];
  buildSigns: (totalLength_m: number, halfW: number) => { s: number; lat: number; text: string }[];
  buildLampSites: (totalLength_m: number) => { s: number; side: -1 | 1 }[];
  speedCameras: readonly SpeedCameraSpec[];
  roadworks: readonly RoadworkSpec[];
  wildlifeZones: readonly WildlifeZoneSpec[];
  windZones: readonly WindZoneSpec[];
  icePatches: readonly IcePatchSpec[];
  gravelSpans?: readonly GravelSpanSpec[];
  weatherZones?: readonly WeatherZoneSpec[];
  slowVehicles?: readonly SlowVehicleSpec[];
  frostHeaves?: readonly FrostHeaveSpec[];
}

/** Catmull-Rom-interpolering i 2D för mjuk C¹-väggeometri. */
function catmullRom2D(p0: readonly [number, number], p1: readonly [number, number], p2: readonly [number, number], p3: readonly [number, number], t: number): [number, number] {
  const t2 = t * t;
  const t3 = t2 * t;
  const x =
    0.5 *
    (2 * p1[0] +
      (-p0[0] + p2[0]) * t +
      (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * t2 +
      (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * t3);
  const z =
    0.5 *
    (2 * p1[1] +
      (-p0[1] + p2[1]) * t +
      (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * t2 +
      (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * t3);
  return [x, z];
}

function buildRouteFromSpec(spec: RouteBuildInput): RouteDefinition {
  // 1. Översampla Catmull-Rom-kurvan tätt och beräkna båglängd
  const dense: { s: number; x: number; z: number }[] = [];
  const n = spec.controlPoints.length;
  const subsPerSeg = 40;
  let accumS = 0;
  let prevX = spec.controlPoints[0]![0];
  let prevZ = spec.controlPoints[0]![1];
  dense.push({ s: 0, x: prevX, z: prevZ });

  for (let i = 0; i < n - 1; i++) {
    const p0 = spec.controlPoints[Math.max(0, i - 1)]!;
    const p1 = spec.controlPoints[i]!;
    const p2 = spec.controlPoints[i + 1]!;
    const p3 = spec.controlPoints[Math.min(n - 1, i + 2)]!;
    for (let k = 1; k <= subsPerSeg; k++) {
      const [x, z] = catmullRom2D(p0, p1, p2, p3, k / subsPerSeg);
      accumS += Math.hypot(x - prevX, z - prevZ);
      dense.push({ s: accumS, x, z });
      prevX = x;
      prevZ = z;
    }
  }

  // 2. Omsampla likformigt med 5 m steg
  const step_m = 5;
  const totalLength_m = Math.floor(accumS / step_m) * step_m;
  const pts: { s: number; x: number; z: number }[] = [];
  let j = 0;
  for (let s = 0; s <= totalLength_m; s += step_m) {
    while (j + 1 < dense.length && dense[j + 1]!.s < s) j++;
    const a = dense[j]!;
    const b = dense[Math.min(dense.length - 1, j + 1)]!;
    const span = Math.max(1e-6, b.s - a.s);
    const f = Math.max(0, Math.min(1, (s - a.s) / span));
    pts.push({ s, x: a.x + (b.x - a.x) * f, z: a.z + (b.z - a.z) * f });
  }

  // 3. Beräkna tangent, högervektor, kurs och lutning i varje punkt
  const samples: RouteSample[] = pts.map((pt, idx) => {
    const pPrev = pts[Math.max(0, idx - 1)]!;
    const pNext = pts[Math.min(pts.length - 1, idx + 1)]!;
    const dx = pNext.x - pPrev.x;
    const dz = pNext.z - pPrev.z;
    const len = Math.max(1e-6, Math.hypot(dx, dz));
    const tx = dx / len;
    const tz = dz / len;
    // DriveState: framåt = (−cos ψ, sin ψ) → ψ = atan2(tz, −tx); högervektor T × Up = (−tz, tx)
    const heading = Math.atan2(tz, -tx);
    const rx = -tz;
    const rz = tx;
    const y = spec.elevationFn(pt.s);
    const dy = spec.elevationFn(pNext.s) - spec.elevationFn(pPrev.s);
    const ds = Math.max(1e-6, pNext.s - pPrev.s);
    const gradePct = (dy / ds) * 100;
    const meta = spec.segmentMetaFn(pt.s);
    return {
      s: pt.s,
      x: pt.x,
      y,
      z: pt.z,
      tx,
      tz,
      rx,
      rz,
      heading,
      gradePct,
      speedLimit_kmh: meta.speedLimit_kmh,
      roadClass: meta.roadClass,
      routeAllowance: meta.routeAllowance,
      segmentId: meta.id,
      segmentLabel: meta.label,
    };
  });

  const halfW = spec.roadWidth_m / 2;
  return {
    id: spec.id,
    name: spec.name,
    shortName: spec.shortName,
    description: spec.description,
    scenery: spec.scenery,
    defaultRoad: spec.defaultRoad,
    recommendedVehicleHint: spec.recommendedVehicleHint,
    maxClimbPct: spec.maxClimbPct,
    maxDescentPct: spec.maxDescentPct,
    totalLength_m,
    roadWidth_m: spec.roadWidth_m,
    laneOffset_m: spec.laneOffset_m,
    step_m,
    samples,
    landmarks: spec.buildLandmarks(totalLength_m),
    bridgeSpan: spec.bridgeSpan,
    bk4Bypass: spec.bk4Bypass,
    bridgeJoints_s: spec.bridgeJoints_s,
    isoZones: spec.isoZones,
    stop1S: spec.stop1S,
    stop1Label: spec.stop1Label,
    inspectionS: spec.inspectionS,
    stop2OffsetFromEnd_m: spec.stop2OffsetFromEnd_m,
    stop2Label: spec.stop2Label,
    guardrailSpans: spec.guardrailSpans,
    signs: spec.buildSigns(totalLength_m, halfW),
    lampSites: spec.buildLampSites(totalLength_m),
    speedCameras: spec.speedCameras,
    roadworks: spec.roadworks,
    wildlifeZones: spec.wildlifeZones,
    windZones: spec.windZones,
    icePatches: spec.icePatches,
    gravelSpans: spec.gravelSpans ?? [],
    weatherZones: spec.weatherZones ?? [],
    slowVehicles: spec.slowVehicles ?? [],
    frostHeaves: spec.frostHeaves ?? [],
  };
}

// ============================================================================
// Rutt 1: Från kaj till kund (3,4 km) — klassisk svensk landsväg (SWEDISH_ROUTE)
// ============================================================================
const KAJ_CONTROL_POINTS: readonly [number, number][] = [
  [-36, 0],
  [-190, 0],
  [-360, -10],
  [-510, -55], // tätortsutfart → mjuk sväng mot trafikplats
  [-620, -145], // trafikplatskurva (minsta krökningsradie R ≈ 154 m, klarar 34,5 m HCT)
  [-760, -210],
  [-980, -230], // 80 km/h landsväg +7 % stigning
  [-1230, -230], // krön → −8 % utförsbacke
  [-1480, -230], // broinfart & BK2-bro / BK4-omfart
  [-1760, -230],
  [-1980, -195], // infart mot Stopp 1 (kundgård utan lastkaj)
  [-2170, -130],
  [-2380, -110], // landsväg mot Polisens flygande kontrollplats
  [-2680, -110], // Polisens kontrollplats (s ≈ 2650 m)
  [-2950, -110],
  [-3170, -70], // infart mot Stopp 2 logistiknav
  [-3380, -40],
];

/** Smidig C¹-höjdprofil y(s) [m]: plan tätort, +7,0 % klättring 740..1020 m, platå 12,48 m, −8,0 % utför 1070..1315 m. */
function kajElevation(s: number): number {
  if (s >= 740 && s <= 1020) {
    const t = (s - 740) / 280;
    return 12.48 * 0.5 * (1 - Math.cos(Math.PI * t));
  }
  if (s > 1020 && s < 1070) return 12.48;
  if (s >= 1070 && s <= 1315) {
    const t = (s - 1070) / 245;
    return 12.48 * 0.5 * (1 + Math.cos(Math.PI * t));
  }
  if (s >= 1460 && s <= 1640) {
    const t = (s - 1460) / 180;
    return 1.8 * Math.sin(Math.PI * t);
  }
  return 0;
}

export const SWEDISH_ROUTE: RouteDefinition = buildRouteFromSpec({
  id: 'kaj_till_kund',
  name: 'Från kaj till kund (3,4 km)',
  shortName: 'Kaj → Kund',
  description: 'Klassisk svensk landsväg: tätort, +7 % / −8 % backe, Älvbron (BK2) med BK4-omfart, delavlastning Stopp 1 och Polisens kontroll.',
  scenery: 'summer_rural',
  defaultRoad: 'dry',
  recommendedVehicleHint: 'Passar alla fordon – CMO123, EAO533, fullsläp eller 34,5 m HCT (via BK4-omfarten).',
  maxClimbPct: 7.0,
  maxDescentPct: -8.0,
  roadWidth_m: 8.6,
  laneOffset_m: 2.15,
  controlPoints: KAJ_CONTROL_POINTS,
  elevationFn: kajElevation,
  segmentMetaFn: (s) => {
    if (s < 420) return { id: 'terminal_exit', label: 'Terminalutfart & tätort', speedLimit_kmh: 50, roadClass: 'BK4', routeAllowance: 'hct_345m' };
    if (s < 640) return { id: 'roundabout_approach', label: 'Trafikplats & utfart', speedLimit_kmh: 40, roadClass: 'BK4', routeAllowance: 'hct_345m' };
    if (s < 1050) return { id: 'highway_climb', label: 'Landsväg 80 · Stigning +7 %', speedLimit_kmh: 80, roadClass: 'BK4', routeAllowance: 'hct_345m' };
    if (s < 1360) return { id: 'highway_descent', label: 'Landsväg 80 · Backe −8 %', speedLimit_kmh: 80, roadClass: 'BK4', routeAllowance: 'hct_345m' };
    if (s < 1760) return { id: 'bridge_split', label: 'Älvbron (BK2) / BK4-omfart', speedLimit_kmh: 60, roadClass: 'BK2', routeAllowance: 'standard_24m' };
    if (s < 2180) return { id: 'customer_stop1', label: 'Stopp 1 · Kundgård (utan kaj)', speedLimit_kmh: 40, roadClass: 'BK4', routeAllowance: 'hct_345m' };
    if (s < 2860) return { id: 'inspection_highway', label: 'Landsväg · Kontrollplats', speedLimit_kmh: 70, roadClass: 'BK4', routeAllowance: 'hct_345m' };
    return { id: 'logistics_stop2', label: 'Stopp 2 · Logistiknav', speedLimit_kmh: 40, roadClass: 'BK4', routeAllowance: 'hct_345m' };
  },
  buildLandmarks: (totalLength_m) => [
    { id: 'start', label: 'Terminalport (Kaj)', short: 'Start', sStart: 0, sEnd: 40, lateralCenter_m: 2.15, lateralHalfWidth_m: 4.5, signText: '50 · UTFART' },
    { id: 'roundabout', label: 'Trafikplats', short: 'Trafikplats', sStart: 420, sEnd: 640, lateralCenter_m: 2.15, lateralHalfWidth_m: 4.5, signText: '40 · KURVA' },
    { id: 'hill_climb', label: 'Stigning +7 %', short: 'Backe +7 %', sStart: 740, sEnd: 1020, lateralCenter_m: 2.15, lateralHalfWidth_m: 4.5, signText: '80 · +7 %' },
    { id: 'hill_descent', label: 'Utförsbacke −8 %', short: 'Backe −8 %', sStart: 1070, sEnd: 1320, lateralCenter_m: 2.15, lateralHalfWidth_m: 4.5, signText: '−8 % · VEB+' },
    { id: 'bk2_bridge', label: 'Älvbron (BK2 · lokal max 24 m)', short: 'BK2-bro', sStart: 1470, sEnd: 1630, lateralCenter_m: 0, lateralHalfWidth_m: 5.5, signText: 'BK2 · LOKAL MAX 24 M' },
    { id: 'stop1', label: 'Stopp 1 · Kundgård (utan kaj)', short: 'Stopp 1', sStart: 1965, sEnd: 2045, lateralCenter_m: 6.5, lateralHalfWidth_m: 6.5, signText: 'STOPP 1 · KUND' },
    { id: 'inspection', label: 'Polisens kontrollplats', short: 'Kontroll', sStart: 2610, sEnd: 2700, lateralCenter_m: 4.0, lateralHalfWidth_m: 6.0, signText: 'KONTROLLPLATS' },
    { id: 'stop2', label: 'Stopp 2 · Logistiknav (mål)', short: 'Stopp 2', sStart: totalLength_m - 110, sEnd: totalLength_m - 10, lateralCenter_m: 3.5, lateralHalfWidth_m: 7.5, signText: 'STOPP 2 · MÅL' },
  ],
  bridgeSpan: { sStart: 1470, sEnd: 1630, style: 'truss_bk2', localMaxLength_m: 24.0, waterY: -2.15, riverBedY: -5.5 },
  bk4Bypass: { sStart: 1360, sEnd: 1760, lateralOffset_m: 13.5, width_m: 5.4 },
  bridgeJoints_s: [1470, 1630],
  isoZones: [
    { sStart: 0, sEnd: 120, cls: 'A' },
    { sStart: 1960, sEnd: 2050, cls: 'C' },
  ],
  stop1S: 2005,
  stop1Label: 'Stopp 1 · Kundgård',
  inspectionS: 2655,
  stop2OffsetFromEnd_m: 60,
  stop2Label: 'Stopp 2 · Logistiknav',
  guardrailSpans: [
    [720, 1360],
    [1450, 1650],
  ],
  buildSigns: (totalLength_m, halfW) => [
    { s: 40, lat: halfW + 1.5, text: '50 · UTFART' },
    { s: 410, lat: halfW + 1.5, text: '40 · TRAFIKPLATS' },
    { s: 660, lat: halfW + 1.5, text: '80 · BK4 74T' },
    { s: 760, lat: halfW + 1.5, text: 'STIGNING +7 %' },
    { s: 1070, lat: halfW + 1.5, text: 'BACKE -8 % · VEB+' },
    { s: 1370, lat: halfW + 1.6, text: 'BK2 BRO / BK4 ->' },
    { s: 1465, lat: halfW + 1.5, text: 'BK2 · LOKAL MAX 24 M' },
    { s: 1930, lat: halfW + 1.6, text: 'STOPP 1 · KUND ->' },
    { s: 2290, lat: halfW + 1.6, text: '70 · FARTKAMERA' },
    { s: 2560, lat: halfW + 1.6, text: 'KONTROLLPLATS' },
    { s: totalLength_m - 140, lat: halfW + 1.6, text: 'STOPP 2 · LOGISTIK' },
  ],
  buildLampSites: (totalLength_m) => [
    { s: 55, side: 1 },
    { s: 440, side: 1 },
    { s: 1455, side: -1 },
    { s: 1645, side: -1 },
    { s: 1985, side: -1 },
    { s: 2025, side: -1 },
    { s: 2635, side: -1 },
    { s: 2675, side: -1 },
    { s: totalLength_m - 85, side: -1 },
    { s: totalLength_m - 40, side: -1 },
  ],
  speedCameras: [
    { id: 'kaj-atk-1', s: 2350, limit_kmh: 70, label: 'ATK-kamera (70 km/h)' },
  ],
  roadworks: [
    { id: 'kaj-rw-1', sStart: 510, sEnd: 590, limit_kmh: 40, maxSafeLat_m: 3.1, label: 'Vägarbete · TMA-skydd (40 km/h)' },
  ],
  wildlifeZones: [
    { id: 'kaj-moose-1', s: 2210, startSide: -1, speed_ms: 3.1, label: 'Viltpassage · Älg på vägbanan' },
  ],
  windZones: [],
  icePatches: [],
  slowVehicles: [
    { id: 'kaj-lgf-1', sStart: 820, sEnd: 1360, speed_kmh: 30, lateralOffset_m: 1.95, label: 'LGF-traktor (30 km/h) i högerfilen' },
  ],
  frostHeaves: [
    { id: 'kaj-frost-1', sStart: 2220, sEnd: 2285, depth_m: 0.036, recommendedMax_kmh: 50, label: 'Tjälskott & ojämn vägbana (rek. ≤ 50 km/h)' },
  ],
});

// ============================================================================
// Rutt 2: Vinterfjället & Skogsleden (3,8 km) — ±9 % snöbacke, fjällvind & isfläck
// ============================================================================
const VINTER_CONTROL_POINTS: readonly [number, number][] = [
  [-36, 0],
  [-240, 0],
  [-460, -25],
  [-690, -90],
  [-920, -175],
  [-1150, -210],
  [-1390, -180],
  [-1620, -110],
  [-1860, -70],
  [-2120, -70],
  [-2350, -95],
  [-2580, -140],
  [-2820, -165],
  [-3080, -165],
  [-3350, -145],
  [-3620, -110],
  [-3870, -90],
];

/** C¹ fjällprofil: +9,00 % stigning 680..1020 m (A = 19,48 m, L = 340 m), platå 1020..1160 m, −9,00 % 1160..1500 m. */
function vinterElevation(s: number): number {
  if (s >= 680 && s <= 1020) {
    const t = (s - 680) / 340;
    return 19.48 * 0.5 * (1 - Math.cos(Math.PI * t));
  }
  if (s > 1020 && s < 1160) return 19.48;
  if (s >= 1160 && s <= 1500) {
    const t = (s - 1160) / 340;
    return 19.48 * 0.5 * (1 + Math.cos(Math.PI * t));
  }
  if (s >= 1670 && s <= 1830) {
    const t = (s - 1670) / 160;
    return 1.6 * Math.sin(Math.PI * t);
  }
  return 0;
}

export const VINTERFJALL_ROUTE: RouteDefinition = buildRouteFromSpec({
  id: 'vinterfjall',
  name: 'Vinterfjället & Skogsleden (3,8 km)',
  shortName: 'Vinterfjället',
  description: 'Snötäckt fjäll- och skogsled med ±9 % stigning/utförsbacke, kraftig fjällvind, lokal blankis, BK2-älvbro, korsande älg och vinterkontroll.',
  scenery: 'alpine_winter',
  defaultRoad: 'snow',
  recommendedVehicleHint: 'Använd Boggipress [P], Diffspärr [G] i +9 %-backen och VEB+ [B] utför −9 %.',
  maxClimbPct: 9.0,
  maxDescentPct: -9.0,
  roadWidth_m: 8.4,
  laneOffset_m: 2.1,
  controlPoints: VINTER_CONTROL_POINTS,
  elevationFn: vinterElevation,
  segmentMetaFn: (s) => {
    if (s < 460) return { id: 'terminal_exit', label: 'Sågverksutfart · Vinterväg', speedLimit_kmh: 50, roadClass: 'BK4', routeAllowance: 'hct_345m' };
    if (s < 680) return { id: 'roundabout_approach', label: 'Dalbotten · Infart fjällpass', speedLimit_kmh: 60, roadClass: 'BK4', routeAllowance: 'hct_345m' };
    if (s < 1120) return { id: 'highway_climb', label: 'Fjällstigning +9 % · Sidvind', speedLimit_kmh: 70, roadClass: 'BK4', routeAllowance: 'hct_345m' };
    if (s < 1560) return { id: 'highway_descent', label: 'Fjällbacke −9 % · Blankis i dal', speedLimit_kmh: 60, roadClass: 'BK4', routeAllowance: 'hct_345m' };
    if (s < 1940) return { id: 'bridge_split', label: 'Fjällälvsbron (BK2) / BK4-omfart', speedLimit_kmh: 50, roadClass: 'BK2', routeAllowance: 'standard_24m' };
    if (s < 2450) return { id: 'customer_stop1', label: 'Stopp 1 · Skogsterminal', speedLimit_kmh: 40, roadClass: 'BK4', routeAllowance: 'hct_345m' };
    if (s < 3280) return { id: 'inspection_highway', label: 'Skogsled · Älg & Vinterkontroll', speedLimit_kmh: 70, roadClass: 'BK4', routeAllowance: 'hct_345m' };
    return { id: 'logistics_stop2', label: 'Stopp 2 · Norrlandsterminalen', speedLimit_kmh: 40, roadClass: 'BK4', routeAllowance: 'hct_345m' };
  },
  buildLandmarks: (totalLength_m) => [
    { id: 'start', label: 'Sågverk (Start)', short: 'Start', sStart: 0, sEnd: 40, lateralCenter_m: 2.1, lateralHalfWidth_m: 4.5, signText: '50 · VINTERVÄG' },
    { id: 'hill_climb', label: 'Fjällstigning +9 %', short: 'Pass +9 %', sStart: 680, sEnd: 1020, lateralCenter_m: 2.1, lateralHalfWidth_m: 4.5, signText: 'STIGNING +9 %' },
    { id: 'hill_descent', label: 'Fjällbacke −9 %', short: 'Backe −9 %', sStart: 1160, sEnd: 1500, lateralCenter_m: 2.1, lateralHalfWidth_m: 4.5, signText: '−9 % · VEB+ & IS' },
    { id: 'bk2_bridge', label: 'Fjällälvsbron (BK2 · max 24 m)', short: 'BK2-bro', sStart: 1680, sEnd: 1820, lateralCenter_m: 0, lateralHalfWidth_m: 5.5, signText: 'BK2 · MAX 24 M' },
    { id: 'stop1', label: 'Stopp 1 · Skogsterminal', short: 'Stopp 1', sStart: 2240, sEnd: 2320, lateralCenter_m: 6.5, lateralHalfWidth_m: 6.5, signText: 'STOPP 1 · SKOG' },
    { id: 'inspection', label: 'Polisens vinterkontroll', short: 'Kontroll', sStart: 3040, sEnd: 3130, lateralCenter_m: 4.0, lateralHalfWidth_m: 6.0, signText: 'VINTERKONTROLL' },
    { id: 'stop2', label: 'Stopp 2 · Norrlandsterminalen', short: 'Stopp 2', sStart: totalLength_m - 110, sEnd: totalLength_m - 10, lateralCenter_m: 3.5, lateralHalfWidth_m: 7.5, signText: 'STOPP 2 · MÅL' },
  ],
  bridgeSpan: { sStart: 1680, sEnd: 1820, style: 'truss_bk2', localMaxLength_m: 24.0, waterY: -2.6, riverBedY: -6.0 },
  bk4Bypass: { sStart: 1560, sEnd: 1940, lateralOffset_m: 13.5, width_m: 5.4 },
  bridgeJoints_s: [1680, 1820],
  isoZones: [
    { sStart: 0, sEnd: 120, cls: 'A' },
    { sStart: 2220, sEnd: 2350, cls: 'C' },
  ],
  stop1S: 2280,
  stop1Label: 'Stopp 1 · Skogsterminal',
  inspectionS: 3080,
  stop2OffsetFromEnd_m: 60,
  stop2Label: 'Stopp 2 · Norrlandsterminalen',
  guardrailSpans: [
    [660, 1520],
    [1660, 1840],
  ],
  buildSigns: (totalLength_m, halfW) => [
    { s: 45, lat: halfW + 1.5, text: '50 · VINTERLED' },
    { s: 650, lat: halfW + 1.5, text: 'STIGNING +9 % · DIFF' },
    { s: 1010, lat: halfW + 1.5, text: 'FJÄLLPASS · SIDVIND' },
    { s: 1150, lat: halfW + 1.5, text: 'BACKE -9 % · VEB+' },
    { s: 1410, lat: halfW + 1.5, text: 'VARNING BLANKIS' },
    { s: 1570, lat: halfW + 1.6, text: 'BK2 BRO / BK4 ->' },
    { s: 2210, lat: halfW + 1.6, text: 'STOPP 1 · SKOG ->' },
    { s: 2520, lat: halfW + 1.6, text: 'VARNING ÄLG' },
    { s: 2790, lat: halfW + 1.6, text: '70 · FARTKAMERA' },
    { s: 2990, lat: halfW + 1.6, text: 'VINTERKONTROLL' },
    { s: totalLength_m - 140, lat: halfW + 1.6, text: 'STOPP 2 · TERMINAL' },
  ],
  buildLampSites: (totalLength_m) => [
    { s: 55, side: 1 },
    { s: 1090, side: 1 },
    { s: 1665, side: -1 },
    { s: 1835, side: -1 },
    { s: 2260, side: -1 },
    { s: 2300, side: -1 },
    { s: 3060, side: -1 },
    { s: 3100, side: -1 },
    { s: totalLength_m - 85, side: -1 },
    { s: totalLength_m - 40, side: -1 },
  ],
  speedCameras: [
    { id: 'vinter-atk-1', s: 2850, limit_kmh: 70, label: 'ATK-kamera Skogsleden (70 km/h)' },
  ],
  roadworks: [
    { id: 'vinter-rw-1', sStart: 470, sEnd: 550, limit_kmh: 40, maxSafeLat_m: 3.0, label: 'Snöröjning & TMA-skydd (40 km/h)' },
  ],
  wildlifeZones: [
    { id: 'vinter-moose-1', s: 2620, startSide: 1, speed_ms: 3.3, label: 'Älg kliver ut från skogskanten!' },
  ],
  windZones: [
    { id: 'vinter-wind-1', sStart: 980, sEnd: 1200, windSpeed_ms: 16, windDir_rad: Math.PI / 2, label: 'Kuling i fjällpasset (16 m/s)' },
  ],
  icePatches: [
    { sStart: 1430, sEnd: 1560, mu: 0.15, label: 'Skuggig blankis i dalgången (μ ≈ 0,15)' },
  ],
  weatherZones: [
    {
      id: 'vinter-squall-1',
      sStart: 1180,
      sEnd: 2150,
      kind: 'snow_squall',
      wetness: 0.45,
      waterDepth_mm: 0.4,
      fogDensityBoost: 0.55,
      label: 'Snödrev över fjällpasset – nedsatt sikt',
    },
  ],
  frostHeaves: [
    { id: 'vinter-frost-1', sStart: 2040, sEnd: 2105, depth_m: 0.04, recommendedMax_kmh: 45, label: 'Tjälskott i dalgången (rek. ≤ 45 km/h)' },
  ],
});

// ============================================================================
// Rutt 3: E4 Fjärrexpressen & Högbron (4,5 km) — bred BK4/HCT-korridor & 18 m/s brovind
// ============================================================================
const E4_CONTROL_POINTS: readonly [number, number][] = [
  [-36, 0],
  [-300, 0],
  [-600, -12],
  [-920, -45],
  [-1240, -95],
  [-1560, -135],
  [-1880, -145],
  [-2200, -145],
  [-2540, -120],
  [-2880, -75],
  [-3220, -40],
  [-3560, -25],
  [-3900, -25],
  [-4220, -15],
  [-4550, 0],
];

/** C¹ Högbro-profil: +5,50 % ramp upp 1600..1900 m (A = 10,50 m, L = 300 m), brospann 1900..2020 m, −5,50 % ned 2020..2320 m. */
function e4Elevation(s: number): number {
  if (s >= 1600 && s <= 1900) {
    const t = (s - 1600) / 300;
    return 10.5 * 0.5 * (1 - Math.cos(Math.PI * t));
  }
  if (s > 1900 && s < 2020) return 10.5;
  if (s >= 2020 && s <= 2320) {
    const t = (s - 2020) / 300;
    return 10.5 * 0.5 * (1 + Math.cos(Math.PI * t));
  }
  return 0;
}

export const E4_HCT_ROUTE: RouteDefinition = buildRouteFromSpec({
  id: 'e4_hct',
  name: 'E4 Fjärrexpressen & Högbron (4,5 km)',
  shortName: 'E4 Högbron (HCT)',
  description: 'Bred BK4/HCT-motorväg (10,4 m) byggd för 34,5 m / 74 t tåg: TMA-vägarbete, två ATK-kameror, 420 m Högbro i 18 m/s sidvind och HCT-vågstation.',
  scenery: 'highway_coast',
  defaultRoad: 'dry',
  recommendedVehicleHint: 'Optimerad för TYP6X4 + 32–34,5 m A-/B-dubbel eller 25,25 m BK4-fullsläp.',
  maxClimbPct: 5.5,
  maxDescentPct: -5.5,
  roadWidth_m: 10.4,
  laneOffset_m: 2.55,
  controlPoints: E4_CONTROL_POINTS,
  elevationFn: e4Elevation,
  segmentMetaFn: (s) => {
    if (s < 480) return { id: 'terminal_exit', label: 'Påfart E4 · Logistikpark', speedLimit_kmh: 60, roadClass: 'BK4', routeAllowance: 'hct_345m' };
    if (s < 1600) return { id: 'roundabout_approach', label: 'E4 Norrgående · BK4 74 t', speedLimit_kmh: 80, roadClass: 'BK4', routeAllowance: 'hct_345m' };
    if (s < 1960) return { id: 'highway_climb', label: 'Högbron +5,5 % · Kraftig sidvind', speedLimit_kmh: 80, roadClass: 'BK4', routeAllowance: 'hct_345m' };
    if (s < 2340) return { id: 'highway_descent', label: 'Högbron −5,5 % · BK4/HCT', speedLimit_kmh: 80, roadClass: 'BK4', routeAllowance: 'hct_345m' };
    if (s < 2760) return { id: 'customer_stop1', label: 'Stopp 1 · Omlastningsplats E4', speedLimit_kmh: 50, roadClass: 'BK4', routeAllowance: 'hct_345m' };
    if (s < 3750) return { id: 'inspection_highway', label: 'E4 · HCT-vågstation & Kontroll', speedLimit_kmh: 80, roadClass: 'BK4', routeAllowance: 'hct_345m' };
    return { id: 'logistics_stop2', label: 'Stopp 2 · Hamnterminalen (Mål)', speedLimit_kmh: 40, roadClass: 'BK4', routeAllowance: 'hct_345m' };
  },
  buildLandmarks: (totalLength_m) => [
    { id: 'start', label: 'Påfart E4', short: 'Start', sStart: 0, sEnd: 40, lateralCenter_m: 2.55, lateralHalfWidth_m: 5.5, signText: '60 · E4 PÅFART' },
    { id: 'hill_climb', label: 'Högbron (+5,5 % · 18 m/s vind)', short: 'Högbron', sStart: 1680, sEnd: 2220, lateralCenter_m: 2.55, lateralHalfWidth_m: 5.5, signText: 'E4 HÖGBRON · BK4' },
    { id: 'stop1', label: 'Stopp 1 · Omlastningsplats', short: 'Stopp 1', sStart: 2540, sEnd: 2620, lateralCenter_m: 7.5, lateralHalfWidth_m: 6.5, signText: 'STOPP 1 · OMLASTN.' },
    { id: 'inspection', label: 'HCT-vågstation & Poliskontroll', short: 'Vågstation', sStart: 3440, sEnd: 3530, lateralCenter_m: 5.0, lateralHalfWidth_m: 6.5, signText: 'HCT-VÅGSTATION' },
    { id: 'stop2', label: 'Stopp 2 · Hamnterminalen', short: 'Hamnen', sStart: totalLength_m - 120, sEnd: totalLength_m - 10, lateralCenter_m: 4.0, lateralHalfWidth_m: 8.0, signText: 'HAMNTERMINAL · MÅL' },
  ],
  bridgeSpan: { sStart: 1700, sEnd: 2220, style: 'cable_stay_bk4', localMaxLength_m: null, waterY: -4.2, riverBedY: -9.5 },
  bk4Bypass: null,
  bridgeJoints_s: [1700, 2220],
  isoZones: [
    { sStart: 0, sEnd: 160, cls: 'A' },
    { sStart: 2520, sEnd: 2640, cls: 'C' },
  ],
  stop1S: 2580,
  stop1Label: 'Stopp 1 · Omlastningsplats',
  inspectionS: 3480,
  stop2OffsetFromEnd_m: 70,
  stop2Label: 'Stopp 2 · Hamnterminalen',
  guardrailSpans: [
    [1560, 2360],
  ],
  buildSigns: (totalLength_m, halfW) => [
    { s: 55, lat: halfW + 1.6, text: 'E4 · BK4 74T / 34,5 M' },
    { s: 940, lat: halfW + 1.6, text: 'VÄGARBETE 50 · TMA' },
    { s: 1450, lat: halfW + 1.6, text: '80 · FARTKAMERA' },
    { s: 1640, lat: halfW + 1.6, text: 'HÖGBRON · SIDVIND 18 M/S' },
    { s: 2500, lat: halfW + 1.6, text: 'STOPP 1 · OMLASTN. ->' },
    { s: 2990, lat: halfW + 1.6, text: '80 · FARTKAMERA' },
    { s: 3390, lat: halfW + 1.6, text: 'HCT-VÅGSTATION' },
    { s: totalLength_m - 160, lat: halfW + 1.6, text: 'HAMNTERMINAL · MÅL' },
  ],
  buildLampSites: (totalLength_m) => [
    { s: 70, side: 1 },
    { s: 1690, side: -1 },
    { s: 1860, side: -1 },
    { s: 2060, side: -1 },
    { s: 2230, side: -1 },
    { s: 2560, side: -1 },
    { s: 2600, side: -1 },
    { s: 3460, side: -1 },
    { s: 3500, side: -1 },
    { s: totalLength_m - 95, side: -1 },
    { s: totalLength_m - 45, side: -1 },
  ],
  speedCameras: [
    { id: 'e4-atk-1', s: 1520, limit_kmh: 80, label: 'ATK-kamera före Högbron (80 km/h)' },
    { id: 'e4-atk-2', s: 3050, limit_kmh: 80, label: 'ATK-kamera före Vågstation (80 km/h)' },
  ],
  roadworks: [
    { id: 'e4-rw-1', sStart: 1020, sEnd: 1160, limit_kmh: 50, maxSafeLat_m: 3.6, label: 'E4 Vägarbete · TMA-bil (50 km/h)' },
  ],
  wildlifeZones: [
    { id: 'e4-moose-1', s: 2820, startSide: -1, speed_ms: 3.2, label: 'Viltpassage vid skogsglänta!' },
  ],
  windZones: [
    { id: 'e4-wind-1', sStart: 1700, sEnd: 2220, windSpeed_ms: 18, windDir_rad: Math.PI / 2, label: 'Hårda sidvindsbyar på Högbron (18 m/s)' },
  ],
  icePatches: [],
  weatherZones: [
    {
      id: 'e4-squall-1',
      sStart: 1740,
      sEnd: 2360,
      kind: 'rain_squall',
      wetness: 0.95,
      waterDepth_mm: 2.2,
      fogDensityBoost: 0.35,
      label: 'Kustregnskur över Högbron – vattenplaningsrisk',
    },
  ],
});

// ============================================================================
// Rutt 4: Norrlands Timmer- & Gruvled (4,2 km) — grusväg, ±8,5 % & BK4 74 t
// ============================================================================
const NORRLAND_CONTROL_POINTS: readonly [number, number][] = [
  [-36, 0],
  [-280, 0],
  [-560, -16],
  [-840, -56],
  [-1120, -108],
  [-1410, -142],
  [-1700, -140],
  [-1990, -102],
  [-2280, -54],
  [-2570, -22],
  [-2870, -18],
  [-3160, -40],
  [-3450, -76],
  [-3740, -90],
  [-4010, -76],
  [-4210, -55],
];

/** C¹ Norrlandsprofil: +8,50 % grusstigning 1150..1450 m (A = 16,234 m, L = 300 m), platå 1450..1550 m, −8,50 % 1550..1850 m, svagt brovalv 2560..2760 m. */
function norrlandElevation(s: number): number {
  if (s >= 1150 && s <= 1450) {
    const t = (s - 1150) / 300;
    return 16.234 * 0.5 * (1 - Math.cos(Math.PI * t));
  }
  if (s > 1450 && s < 1550) return 16.234;
  if (s >= 1550 && s <= 1850) {
    const t = (s - 1550) / 300;
    return 16.234 * 0.5 * (1 + Math.cos(Math.PI * t));
  }
  if (s >= 2560 && s <= 2760) {
    const t = (s - 2560) / 200;
    return 2.4 * Math.sin(Math.PI * t);
  }
  return 0;
}

export const NORRLAND_SKOG_ROUTE: RouteDefinition = buildRouteFromSpec({
  id: 'norrland_skog',
  name: 'Norrlands Timmer- & Gruvled (4,2 km)',
  shortName: 'Norrlands Skogsled',
  description: 'Smal BK4-korridor i inlandet: 1,4 km packad grus-/skogsbilväg (μ ≈ 0,55), ±8,5 % backar, tjälskott, LGF-traktor, dalgångsdimma och timmerupplag.',
  scenery: 'gravel_forest',
  defaultRoad: 'dry',
  recommendedVehicleHint: 'Utmanar grepp, fjädring och svepbredd – CMO123/EAO533 + full38 BK4 eller 64–74 t tungtransport.',
  maxClimbPct: 8.5,
  maxDescentPct: -8.5,
  roadWidth_m: 7.4,
  laneOffset_m: 1.85,
  controlPoints: NORRLAND_CONTROL_POINTS,
  elevationFn: norrlandElevation,
  segmentMetaFn: (s) => {
    if (s < 460) return { id: 'terminal_exit', label: 'Sågverksterminal · Utfart', speedLimit_kmh: 50, roadClass: 'BK4', routeAllowance: 'hct_345m' };
    if (s < 1080) return { id: 'roundabout_approach', label: 'Inlandsvägen 70 · BK4', speedLimit_kmh: 70, roadClass: 'BK4', routeAllowance: 'hct_345m' };
    if (s < 1550) return { id: 'highway_climb', label: 'Skogsbilväg Grus · +8,5 %', speedLimit_kmh: 60, roadClass: 'BK4', routeAllowance: 'hct_345m' };
    if (s < 2080) return { id: 'highway_descent', label: 'Skogsbilväg Grus · −8,5 % & Tjälskott', speedLimit_kmh: 60, roadClass: 'BK4', routeAllowance: 'hct_345m' };
    if (s < 2480) return { id: 'customer_stop1', label: 'Stopp 1 · Timmerupplag (Grusplan)', speedLimit_kmh: 40, roadClass: 'BK4', routeAllowance: 'hct_345m' };
    if (s < 2820) return { id: 'bridge_split', label: 'Indalsbron · BK4 Tungbro', speedLimit_kmh: 70, roadClass: 'BK4', routeAllowance: 'hct_345m' };
    if (s < 3750) return { id: 'inspection_highway', label: 'Inlandsvägen · Kontrollplats', speedLimit_kmh: 70, roadClass: 'BK4', routeAllowance: 'hct_345m' };
    return { id: 'logistics_stop2', label: 'Stopp 2 · Massabruket (Mål)', speedLimit_kmh: 40, roadClass: 'BK4', routeAllowance: 'hct_345m' };
  },
  buildLandmarks: (totalLength_m) => [
    { id: 'start', label: 'Sågverksterminalen', short: 'Start', sStart: 0, sEnd: 40, lateralCenter_m: 1.85, lateralHalfWidth_m: 4.5, signText: '50 · SÅGVERK' },
    { id: 'hill_climb', label: 'Grusbacke +8,5 %', short: 'Grus +8,5 %', sStart: 1150, sEnd: 1450, lateralCenter_m: 1.85, lateralHalfWidth_m: 4.5, signText: 'GRUSVÄG +8,5 %' },
    { id: 'hill_descent', label: 'Grusbacke −8,5 % & Tjälskott', short: 'Grus −8,5 %', sStart: 1550, sEnd: 1850, lateralCenter_m: 1.85, lateralHalfWidth_m: 4.5, signText: '−8,5 % · VEB+' },
    { id: 'stop1', label: 'Stopp 1 · Timmerupplag', short: 'Stopp 1', sStart: 2280, sEnd: 2360, lateralCenter_m: 6.2, lateralHalfWidth_m: 6.0, signText: 'STOPP 1 · TIMMER' },
    { id: 'inspection', label: 'Polisens tungtrafikkontroll', short: 'Kontroll', sStart: 3380, sEnd: 3470, lateralCenter_m: 4.0, lateralHalfWidth_m: 6.0, signText: 'TUNGKONTROLL' },
    { id: 'stop2', label: 'Stopp 2 · Massabruket', short: 'Massabruk', sStart: totalLength_m - 115, sEnd: totalLength_m - 10, lateralCenter_m: 3.5, lateralHalfWidth_m: 7.5, signText: 'MASSABRUK · MÅL' },
  ],
  bridgeSpan: { sStart: 2580, sEnd: 2740, style: 'cable_stay_bk4', localMaxLength_m: null, waterY: -3.2, riverBedY: -7.5 },
  bk4Bypass: null,
  bridgeJoints_s: [2580, 2740],
  isoZones: [
    { sStart: 0, sEnd: 120, cls: 'A' },
    { sStart: 1080, sEnd: 2460, cls: 'C' },
  ],
  stop1S: 2320,
  stop1Label: 'Stopp 1 · Timmerupplag',
  inspectionS: 3425,
  stop2OffsetFromEnd_m: 65,
  stop2Label: 'Stopp 2 · Massabruket',
  guardrailSpans: [
    [1140, 1880],
    [2560, 2760],
  ],
  buildSigns: (totalLength_m, halfW) => [
    { s: 45, lat: halfW + 1.5, text: '50 · BK4 74T' },
    { s: 520, lat: halfW + 1.5, text: '70 · LGF-TRAFIK' },
    { s: 1050, lat: halfW + 1.5, text: 'GRUSVÄG 1,4 KM' },
    { s: 1140, lat: halfW + 1.5, text: 'STIGNING +8,5 %' },
    { s: 1540, lat: halfW + 1.5, text: 'BACKE -8,5 % · VEB+' },
    { s: 1595, lat: halfW + 1.5, text: 'OJÄMN VÄG · TJÄLSKOTT' },
    { s: 2245, lat: halfW + 1.6, text: 'STOPP 1 · TIMMER ->' },
    { s: 2530, lat: halfW + 1.6, text: 'INDALSBRON · BK4' },
    { s: 2860, lat: halfW + 1.6, text: 'VARNING ÄLG' },
    { s: 3120, lat: halfW + 1.6, text: '70 · FARTKAMERA' },
    { s: 3340, lat: halfW + 1.6, text: 'TUNGKONTROLL' },
    { s: totalLength_m - 150, lat: halfW + 1.6, text: 'MASSABRUK · MÅL' },
  ],
  buildLampSites: (totalLength_m) => [
    { s: 60, side: 1 },
    { s: 2300, side: -1 },
    { s: 2340, side: -1 },
    { s: 2570, side: -1 },
    { s: 2750, side: -1 },
    { s: 3405, side: -1 },
    { s: 3445, side: -1 },
    { s: totalLength_m - 90, side: -1 },
    { s: totalLength_m - 40, side: -1 },
  ],
  speedCameras: [
    { id: 'norr-atk-1', s: 3180, limit_kmh: 70, label: 'ATK-kamera Inlandsvägen (70 km/h)' },
  ],
  roadworks: [
    { id: 'norr-rw-1', sStart: 3640, sEnd: 3730, limit_kmh: 50, maxSafeLat_m: 2.75, label: 'Vägarbete · Trumbyte TMA (50 km/h)' },
  ],
  wildlifeZones: [
    { id: 'norr-moose-1', s: 2940, startSide: -1, speed_ms: 3.4, label: 'Älg vid skogskanten – bromsa!' },
  ],
  windZones: [
    { id: 'norr-wind-1', sStart: 2580, sEnd: 2740, windSpeed_ms: 11, windDir_rad: Math.PI / 2, label: 'Älvdalsvind på Indalsbron (11 m/s)' },
  ],
  icePatches: [],
  gravelSpans: [
    { sStart: 1080, sEnd: 2460, mu: 0.55, label: 'Packad grus-/skogsbilväg (μ ≈ 0,55)' },
  ],
  weatherZones: [
    {
      id: 'norr-fog-1',
      sStart: 2460,
      sEnd: 3140,
      kind: 'dense_fog',
      wetness: 0.35,
      waterDepth_mm: 0.3,
      fogDensityBoost: 0.5,
      label: 'Tät älvdalsdimma – sänk farten',
    },
  ],
  slowVehicles: [
    { id: 'norr-lgf-1', sStart: 560, sEnd: 1040, speed_kmh: 30, lateralOffset_m: 1.75, label: 'Skogstraktor LGF (30 km/h)' },
  ],
  frostHeaves: [
    { id: 'norr-frost-1', sStart: 1620, sEnd: 1710, depth_m: 0.044, recommendedMax_kmh: 40, label: 'Grovt tjälskott på grusvägen (rek. ≤ 40 km/h)' },
  ],
});

export const ROUTES: Record<RouteId, RouteDefinition> = {
  kaj_till_kund: SWEDISH_ROUTE,
  vinterfjall: VINTERFJALL_ROUTE,
  e4_hct: E4_HCT_ROUTE,
  norrland_skog: NORRLAND_SKOG_ROUTE,
};

export const ROUTE_LIST: readonly RouteDefinition[] = [
  SWEDISH_ROUTE,
  VINTERFJALL_ROUTE,
  E4_HCT_ROUTE,
  NORRLAND_SKOG_ROUTE,
];

export function getRouteById(id?: string | null): RouteDefinition {
  if (id === 'vinterfjall') return VINTERFJALL_ROUTE;
  if (id === 'e4_hct') return E4_HCT_ROUTE;
  if (id === 'norrland_skog') return NORRLAND_SKOG_ROUTE;
  return SWEDISH_ROUTE;
}

/**
 * Kontinuerliga korta vägimpulser [m] längs rutten: broexpansionsfogar och tjälskott.
 * Matas in i 2-DOF-fjädringen (`stepSuspension`) så man både känner och ser fjädring + 4-punkts hyttfjädring arbeta!
 */
export function routeRoadSurfaceImpulse_m(s: number, route: RouteDefinition = SWEDISH_ROUTE): number {
  let maxH = 0;
  for (const j of route.bridgeJoints_s) {
    const d = Math.abs(s - j);
    if (d < 0.65) {
      const h = 0.016 * 0.5 * (1 + Math.cos((Math.PI * d) / 0.65));
      if (h > maxH) maxH = h;
    }
  }
  // Tjälskott / grova vägskador: fler-vågs guppprofil med mjuk in-/utgång
  for (const fh of route.frostHeaves) {
    if (s >= fh.sStart && s <= fh.sEnd) {
      const span = Math.max(1, fh.sEnd - fh.sStart);
      const u = (s - fh.sStart) / span;
      const env = Math.sin(Math.PI * u);
      const wave = 0.5 * (1 - Math.cos(2 * Math.PI * ((s - fh.sStart) / 9.0)));
      const h = fh.depth_m * env * wave;
      if (h > maxH) maxH = h;
    }
  }
  return maxH;
}

/** Effektiv ISO 8608-vägklass längs rutten (datadriven per rutt: A vid utfart, C på grus/tjälskott, B på landsväg). */
export function routeIsoClassAt(s: number, route: RouteDefinition = SWEDISH_ROUTE): IsoRoadClass {
  for (const fh of route.frostHeaves) {
    if (s >= fh.sStart && s <= fh.sEnd) return 'C';
  }
  for (const z of route.isoZones) {
    if (s >= z.sStart && s <= z.sEnd) return z.cls;
  }
  return 'B';
}

/** Kontrollera om positionen s ligger på en grus-/skogsbilvägssträcka. */
export function routeGravelAt(
  s: number,
  route: RouteDefinition = SWEDISH_ROUTE,
): { isGravel: boolean; mu: number | null; label: string | null } {
  for (const gs of route.gravelSpans) {
    if (s >= gs.sStart && s <= gs.sEnd) {
      return { isGravel: true, mu: gs.mu, label: gs.label };
    }
  }
  return { isGravel: false, mu: null, label: null };
}

/** Lokal vägfriktion μ med hänsyn till ruttens eventuella isfläckar och grussträckor. */
export function routeLocalMuAt(
  s: number,
  baseMu: number,
  route: RouteDefinition = SWEDISH_ROUTE,
): { mu: number; iceLabel: string | null; gravelLabel: string | null } {
  let mu = baseMu;
  let iceLabel: string | null = null;
  let gravelLabel: string | null = null;
  for (const gs of route.gravelSpans) {
    if (s >= gs.sStart && s <= gs.sEnd) {
      mu = Math.min(mu, gs.mu);
      gravelLabel = gs.label;
      break;
    }
  }
  for (const ip of route.icePatches) {
    if (s >= ip.sStart && s <= ip.sEnd) {
      mu = Math.min(mu, ip.mu);
      iceLabel = ip.label;
      break;
    }
  }
  return { mu, iceLabel, gravelLabel };
}

/** Lokal dynamisk väderfront längs rutten (blandas mjukt vid zonens ändar ±35 m). */
export function routeWeatherAt(
  s: number,
  route: RouteDefinition = SWEDISH_ROUTE,
): {
  kind: WeatherFrontKind | null;
  wetness: number;
  waterDepth_mm: number;
  fogDensityBoost: number;
  label: string | null;
  id: string | null;
} {
  for (const wz of route.weatherZones) {
    if (s >= wz.sStart - 35 && s <= wz.sEnd + 35) {
      let blend = 1;
      if (s < wz.sStart) blend = Math.max(0, (s - (wz.sStart - 35)) / 35);
      else if (s > wz.sEnd) blend = Math.max(0, (wz.sEnd + 35 - s) / 35);
      return {
        kind: wz.kind,
        wetness: wz.wetness * blend,
        waterDepth_mm: wz.waterDepth_mm * blend,
        fogDensityBoost: wz.fogDensityBoost * blend,
        label: wz.label,
        id: wz.id,
      };
    }
  }
  return { kind: null, wetness: 0, waterDepth_mm: 0, fogDensityBoost: 0, label: null, id: null };
}

/** Lokal bro- eller fjällvindzon längs rutten (blandas mjukt vid zonens ändar ±25 m). */
export function routeWindAt(
  s: number,
  route: RouteDefinition = SWEDISH_ROUTE,
): { windSpeed_ms: number; windDir_rad: number; label: string | null } {
  for (const wz of route.windZones) {
    if (s >= wz.sStart - 25 && s <= wz.sEnd + 25) {
      let blend = 1;
      if (s < wz.sStart) blend = Math.max(0, (s - (wz.sStart - 25)) / 25);
      else if (s > wz.sEnd) blend = Math.max(0, (wz.sEnd + 25 - s) / 25);
      return { windSpeed_ms: wz.windSpeed_ms * blend, windDir_rad: wz.windDir_rad, label: wz.label };
    }
  }
  return { windSpeed_ms: 0, windDir_rad: Math.PI / 2, label: null };
}

export interface RouteAxlePositions {
  front_s: number;
  drive_s: number;
  tag_s: number | null;
}

export interface RouteSurfaceHit {
  kind: 'bridge_joint' | 'frost_heave';
  axle: 'front' | 'drive' | 'tag';
  /** Normaliserad styrka 0..1 baserad på hastighet och ojämnhetsdjup */
  intensity: number;
  s: number;
}

/**
 * Deterministisk detektion av axelpassager över broexpansionsfogar (`bridgeJoints_s`) och
 * tjälskottsvågor (`frostHeaves`, samma 9,0 m våglängd som `routeRoadSurfaceImpulse_m`).
 * Skyddar automatiskt mot teleportering/omstart (`|Δs| > 12 m`).
 */
export function detectRouteSurfaceHits(
  prevAxles: RouteAxlePositions,
  currAxles: RouteAxlePositions,
  speed_ms: number,
  route: RouteDefinition = SWEDISH_ROUTE,
): RouteSurfaceHit[] {
  if (Math.abs(currAxles.front_s - prevAxles.front_s) > 12) return [];
  const spd = Math.abs(speed_ms);
  if (spd < 1.2) return [];

  const crossed = (a: number, b: number, target: number) =>
    (a < target && b >= target) || (a > target && b <= target);

  const hits: RouteSurfaceHit[] = [];
  const axles: { id: 'front' | 'drive' | 'tag'; prev: number; curr: number }[] = [
    { id: 'front', prev: prevAxles.front_s, curr: currAxles.front_s },
    { id: 'drive', prev: prevAxles.drive_s, curr: currAxles.drive_s },
  ];
  if (prevAxles.tag_s !== null && currAxles.tag_s !== null) {
    axles.push({ id: 'tag', prev: prevAxles.tag_s, curr: currAxles.tag_s });
  }

  // 1. Broexpansionsfogar: varje axel ger egen träff med verklig hjulbasfördröjning
  const jointIntensity = Math.max(0.25, Math.min(1, spd / 20));
  for (const ax of axles) {
    for (const j of route.bridgeJoints_s) {
      if (crossed(ax.prev, ax.curr, j)) {
        hits.push({ kind: 'bridge_joint', axle: ax.id, intensity: jointIntensity, s: j });
      }
    }
  }

  // 2. Tjälskott: vågtoppar vid sStart + (k + 0,5)·9,0 m (fram- och drivaxel)
  if (spd >= 1.5 && route.frostHeaves.length > 0) {
    const spdScale = Math.min(1, spd / 14);
    for (const ax of axles) {
      if (ax.id === 'tag') continue;
      const lo = Math.min(ax.prev, ax.curr);
      const hi = Math.max(ax.prev, ax.curr);
      for (const fh of route.frostHeaves) {
        if (hi < fh.sStart || lo > fh.sEnd) continue;
        const span = Math.max(1, fh.sEnd - fh.sStart);
        const depthScale = Math.min(1, fh.depth_m / 0.044);
        const kStart = Math.max(0, Math.floor((lo - fh.sStart) / 9.0 - 0.5));
        const kEnd = Math.ceil((hi - fh.sStart) / 9.0 - 0.5);
        for (let k = kStart; k <= kEnd; k++) {
          const sCrest = fh.sStart + (k + 0.5) * 9.0;
          if (sCrest <= fh.sStart || sCrest >= fh.sEnd) continue;
          if (crossed(ax.prev, ax.curr, sCrest)) {
            const u = (sCrest - fh.sStart) / span;
            const env = Math.sin(Math.PI * u);
            const intensity = Math.max(0.2, Math.min(1, env * depthScale * spdScale));
            hits.push({ kind: 'frost_heave', axle: ax.id, intensity, s: sCrest });
          }
        }
      }
    }
  }

  return hits;
}

export interface SurfaceAudioInput {
  speed_ms: number;
  onGravel: boolean;
  road: RoadSurface;
  weatherWetness: number;
  waterDepth_mm: number;
}

export interface SurfaceAudioLevels {
  /** Kontinuerligt grusknaster & grusmuller 0..1 */
  gravelLevel: number;
  /** Kontinuerligt våt-asfalt- & vattenstänkbrus 0..1 */
  wetSprayLevel: number;
}

/**
 * Beräknar normaliserade underlagsljudsnivåer (grusvägsknaster & vattenstänk) ur fysikens
 * hastighet, vägunderlag, väderfront och vattendjup.
 */
export function computeSurfaceAudioLevels(inp: SurfaceAudioInput): SurfaceAudioLevels {
  const spd = Math.abs(inp.speed_ms);
  const gravelLevel = inp.onGravel && spd > 1.0 ? Math.max(0, Math.min(1, (spd - 1.0) / 17.0)) : 0;

  const speedFactor = spd > 2.0 ? Math.max(0, Math.min(1, (spd - 2.0) / 20.0)) : 0;
  const isWinterSurface = inp.road === 'snow' || inp.road === 'ice';
  const roadWet = inp.road === 'wet' ? 0.48 : 0;
  const weatherWet = isWinterSurface ? 0 : Math.max(0, Math.min(1, inp.weatherWetness)) * 0.72;
  const waterWet = isWinterSurface
    ? inp.waterDepth_mm >= 1.0
      ? inp.waterDepth_mm / 3.5
      : 0
    : Math.max(0, inp.waterDepth_mm) / 3.5;
  const wetnessFactor = Math.max(0, Math.min(1, Math.max(roadWet, weatherWet, waterWet)));

  return {
    gravelLevel,
    wetSprayLevel: speedFactor * wetnessFactor,
  };
}

/** Interpolera vägsample vid godtycklig båglängd s [m]. */
export function sampleRouteAt(route: RouteDefinition, s: number): RouteSample {
  const clamped = Math.max(0, Math.min(route.totalLength_m, s));
  const idxF = clamped / route.step_m;
  const i0 = Math.min(route.samples.length - 1, Math.floor(idxF));
  const i1 = Math.min(route.samples.length - 1, i0 + 1);
  if (i0 === i1) return route.samples[i0]!;
  const f = idxF - i0;
  const a = route.samples[i0]!;
  const b = route.samples[i1]!;
  const tx = a.tx + (b.tx - a.tx) * f;
  const tz = a.tz + (b.tz - a.tz) * f;
  const len = Math.max(1e-6, Math.hypot(tx, tz));
  const ntx = tx / len;
  const ntz = tz / len;
  return {
    s: clamped,
    x: a.x + (b.x - a.x) * f,
    y: a.y + (b.y - a.y) * f,
    z: a.z + (b.z - a.z) * f,
    tx: ntx,
    tz: ntz,
    rx: -ntz,
    rz: ntx,
    heading: Math.atan2(ntz, -ntx),
    gradePct: a.gradePct + (b.gradePct - a.gradePct) * f,
    speedLimit_kmh: f < 0.5 ? a.speedLimit_kmh : b.speedLimit_kmh,
    roadClass: f < 0.5 ? a.roadClass : b.roadClass,
    routeAllowance: f < 0.5 ? a.routeAllowance : b.routeAllowance,
    segmentId: f < 0.5 ? a.segmentId : b.segmentId,
    segmentLabel: f < 0.5 ? a.segmentLabel : b.segmentLabel,
  };
}

/** Beräkna världskoordinat (x, y, z) på given båglängd s och sidoförskjutning (+ = höger om mittlinjen). */
export function routeWorldPoint(route: RouteDefinition, s: number, lateralOffset_m = 0): { x: number; y: number; z: number; heading: number; gradePct: number } {
  const sp = sampleRouteAt(route, s);
  return {
    x: sp.x + sp.rx * lateralOffset_m,
    y: sp.y,
    z: sp.z + sp.rz * lateralOffset_m,
    heading: sp.heading,
    gradePct: sp.gradePct,
  };
}

export interface RouteProjection {
  s: number;
  /** Sidoförskjutning från mittlinjen [m] (+ = höger körfält/vägren, − = mötande körfält) */
  lateralOffset_m: number;
  sample: RouteSample;
  /** Kör fordonet just nu på den parallella BK4/HCT-omfarten förbi BK2-bron? */
  onBk4Bypass: boolean;
  /** Effektiv bärighetsklass på bilens nuvarande bana (BK2 på bron, BK4 på omfarten/övrig väg) */
  effectiveRoadClass: RoadClass;
  /** Effektiv längdtillåtelse på bilens nuvarande bana */
  effectiveAllowance: HctRouteAllowance;
  /** Är fordonet inom ett namngivet delmål (t.ex. stop1, inspection, stop2, bk2_bridge)? */
  activeLandmark: RouteLandmark | null;
  /** Nästa kommande delmål framåt längs rutten */
  nextLandmark: { landmark: RouteLandmark; distance_m: number } | null;
}

/** Projicera en världspunkt (x, z) mot ruttens närmaste båglängd s och sidoförskjutning. */
export function projectOntoRoute(route: RouteDefinition, x: number, z: number, hintS?: number): RouteProjection {
  const samples = route.samples;
  let bestIdx = 0;
  let bestD2 = Infinity;

  // Lokal sökning runt hintS för O(1) i realtidsloop, annars full sökning
  let lo = 0;
  let hi = samples.length - 1;
  if (hintS !== undefined && Number.isFinite(hintS)) {
    const center = Math.round(hintS / route.step_m);
    lo = Math.max(0, center - 35);
    hi = Math.min(samples.length - 1, center + 35);
  }
  for (let i = lo; i <= hi; i++) {
    const sp = samples[i]!;
    const d2 = (x - sp.x) ** 2 + (z - sp.z) ** 2;
    if (d2 < bestD2) {
      bestD2 = d2;
      bestIdx = i;
    }
  }
  // Om hint-sökningen hamnade långt bort (> 35 m), gör full sökning
  if (hintS !== undefined && bestD2 > 35 * 35) {
    for (let i = 0; i < samples.length; i++) {
      const sp = samples[i]!;
      const d2 = (x - sp.x) ** 2 + (z - sp.z) ** 2;
      if (d2 < bestD2) {
        bestD2 = d2;
        bestIdx = i;
      }
    }
  }

  const base = samples[bestIdx]!;
  const dx = x - base.x;
  const dz = z - base.z;
  const along = dx * base.tx + dz * base.tz;
  const s = Math.max(0, Math.min(route.totalLength_m, base.s + along));
  const sample = sampleRouteAt(route, s);
  const lateralOffset_m = (x - sample.x) * sample.rx + (z - sample.z) * sample.rz;

  const bp = route.bk4Bypass;
  const onBk4Bypass = bp != null && s >= bp.sStart && s <= bp.sEnd && lateralOffset_m >= 6.5;
  const br = route.bridgeSpan;
  const onBk2Bridge = br != null && br.style === 'truss_bk2' && s >= br.sStart && s <= br.sEnd && !onBk4Bypass;
  const effectiveRoadClass: RoadClass = onBk2Bridge ? 'BK2' : 'BK4';
  const effectiveAllowance: HctRouteAllowance = onBk2Bridge ? 'standard_24m' : 'hct_345m';

  let activeLandmark: RouteLandmark | null = null;
  for (const lm of route.landmarks) {
    if (
      s >= lm.sStart &&
      s <= lm.sEnd &&
      Math.abs(lateralOffset_m - lm.lateralCenter_m) <= lm.lateralHalfWidth_m + 3.0
    ) {
      activeLandmark = lm;
      break;
    }
  }

  let nextLandmark: { landmark: RouteLandmark; distance_m: number } | null = null;
  for (const lm of route.landmarks) {
    if (lm.sStart > s + 5) {
      nextLandmark = { landmark: lm, distance_m: lm.sStart - s };
      break;
    }
  }

  return {
    s,
    lateralOffset_m,
    sample,
    onBk4Bypass,
    effectiveRoadClass,
    effectiveAllowance,
    activeLandmark,
    nextLandmark,
  };
}

// ============================================================================
// Live delavlastning (Stopp 1), Polisens flygande kontroll & Transportrapport
// ============================================================================

export interface Stop1UnloadOutcome {
  unloadedIds: string[];
  unloadedMass_kg: number;
  /** Kollin till Stopp 1 som blockerades av annat gods vid lossning (krävde omlastningstid) */
  blockedNames: string[];
  remainingItems: CargoItem[];
}

/**
 * Genomför live-delavlastning av Stopp 1 på kundgården utan lastkaj.
 * Kontrollerar åtkomst via `unloadSequence()` (`src/game/access.ts`) och tar ut alla Stopp 1-kollin.
 */
export function executeStop1Unload(
  vehicle: VehicleProfile,
  items: CargoItem[],
): Stop1UnloadOutcome {
  const space = cargoSpaceOf(vehicle);
  const sides = openSides(vehicle);
  const seq = unloadSequence(items, space, sides);
  const stop1Seq = seq.stops.find((st) => st.stop === 1);
  const stop1Loaded = items.filter((it) => it.loaded && it.stop === 1);
  const unloadedIds = stop1Loaded.map((it) => it.id);
  const unloadedMass_kg = stop1Loaded.reduce((s, it) => s + it.mass, 0);
  const blockedNames = stop1Seq ? stop1Seq.blocked.map((b) => b.name) : [];

  const remainingItems = items.map((it) =>
    it.loaded && it.stop === 1 ? { ...it, loaded: false } : it,
  );
  return { unloadedIds, unloadedMass_kg, blockedNames, remainingItems };
}

export interface InspectionAxleReading {
  id: string;
  load_kg: number;
  limit_kg: number | null;
  over: boolean;
}

export type InspectionVerdict = 'passed' | 'failed' | 'indeterminate';

export interface RouteSecuringConfig {
  frictionId?: string;
  body?: BodyStrength;
  lashOn?: boolean;
  stf_daN?: number;
  lc_daN?: number | null;
  deformable?: boolean;
  bar?: { count: number; capacity_daN: number | null } | null;
  loop?: { lc_daN: number } | null;
  direct?: { lc_daN: number } | null;
  anchorLc_daN?: number | null;
  thermoWall?: ThermoWallConfig | null;
  doubleDeck?: DoubleDeckConfig | null;
}

export interface FlyingInspectionResult {
  passed: boolean;
  /** Samlat utfall: 'passed' endast när laglighet, lastsäkring, HCT och däck är fastställt godkända (aldrig indeterminate) */
  verdict: InspectionVerdict;
  /** Juridisk axel-/boggi-/bruttostatus för kvarvarande gods vid kontrollplatsen */
  axleLegalStatus: 'ok' | 'near' | 'over' | 'indeterminate';
  /** Eventuell överlastavgift enligt lag (1972:435) [kr] */
  overloadFee_kr: number;
  /** Är kvarvarande last fortsatt säkrad (förstängd/surrad) enligt TSFS 2017:25? */
  securingOk: boolean;
  /** Detaljerad status för lastsäkringen ('ok' | 'over' | 'indeterminate') */
  securingStatus: CheckStatus;
  securingNote: string;
  /** HCT-status (längd & > 64 t krav) om tillämpligt */
  hctOk: boolean;
  hctStatus: CheckStatus;
  findings: string[];
  /** Uppmätta axeltryck för Polisens vågsedel-banner (v2.3.0) */
  axleReadings?: InspectionAxleReading[];
  /** Uppmätt bruttovikt på dragbil/fordonståg [kg] */
  gross_kg?: number;
  /** Kontrollerat däckmönsterdjup i åkeriläget [mm] (spelpremiss) */
  treadDepth_mm?: number | null;
  treadOk?: boolean;
}

function extractAxleReadings(an: Analysis): InspectionAxleReading[] {
  const ev = an.evaluation;
  return an.axles
    .filter((a) => !a.lifted)
    .map((a) => {
      const checks =
        ev?.checks.filter((c) => c.category !== 'advisory' && (c.id.includes(`.${a.id}`) || c.label.includes(a.id))) ?? [];
      let minLim: number | null = null;
      let over = false;
      for (const c of checks) {
        if (c.limit != null && (minLim == null || c.limit < minLim)) minLim = c.limit;
        if (c.status === 'over') over = true;
      }
      return { id: a.id, load_kg: Math.round(a.load), limit_kg: minLim != null ? Math.round(minLim) : null, over };
    });
}

const ROUTE_DIR_SV: Record<Dir, string> = {
  forward: 'framåt',
  backward: 'bakåt',
  left: 'åt vänster',
  right: 'åt höger',
};
const ROUTE_WALL_SV: Record<Dir, string> = {
  forward: 'framstammen',
  backward: 'bakdörrarna',
  left: 'vänster sida',
  right: 'höger sida',
};

/**
 * Gemensam lastsäkringsprövning vid Polisens flygande kontroll (TSFS 2017:25):
 * använder spelarens egna säkringsval (standard försiktigt μ 0,2 & okänd kaross – aldrig påhittat XL/0,45).
 */
function evaluateRouteSecuring(
  vehicle: VehicleProfile,
  remainingItems: CargoItem[],
  opts: {
    frictionId?: string;
    bodyStrength?: BodyStrength;
    securing?: RouteSecuringConfig | null;
    securingResultOverride?: SecuringResult;
  },
): { status: CheckStatus; ok: boolean; note: string; findings: string[] } {
  const loadedRem = remainingItems.filter((i) => i.loaded);
  if (loadedRem.length === 0 || vehicle.category === 'tractor') {
    return { status: 'ok', ok: true, note: 'Inget kvarvarande gods på bilflaket.', findings: [] };
  }
  const space = cargoSpaceOf(vehicle);
  const cfg = opts.securing ?? null;
  const frictionId = cfg?.frictionId ?? opts.frictionId ?? 'none';
  const body: BodyStrength = cfg?.body ?? opts.bodyStrength ?? 'unknown';
  const dividerSpan = cfg?.thermoWall?.enabled && cfg.thermoWall.lockedInRails ? thermoWallSpan(cfg.thermoWall) : null;
  const dividerCapacity_daN =
    cfg?.thermoWall?.enabled && cfg.thermoWall.lockedInRails ? (cfg.thermoWall.ratedCapacity_daN ?? null) : null;
  const deckHeight_m = cfg?.doubleDeck?.enabled ? cfg.doubleDeck.deckHeight_m : null;
  const sec =
    opts.securingResultOverride ??
    securingAnalysis(loadedRem, space, {
      mu: frictionOption(frictionId).mu,
      body,
      payload_kg: vehicle.weights.payloadMax_kg,
      bar: cfg?.bar ?? null,
      dividerSpan,
      dividerCapacity_daN,
      deckHeight_m,
    });

  let lashed = new Set<string>();
  let planFinite = false;
  let anchorOver = false;
  if (cfg?.lashOn) {
    const plan = lashingPlan(loadedRem, space, sec, {
      stf_daN: cfg.stf_daN ?? 250,
      lc_daN: cfg.lc_daN ?? null,
      deformable: cfg.deformable ?? false,
      loop: cfg.loop ?? null,
      direct: cfg.direct ?? null,
      anchorLc_daN: cfg.anchorLc_daN ?? null,
    });
    planFinite = Number.isFinite(plan.total);
    if (planFinite) lashed = lashedIds(plan);
    if (plan.total > 0 && plan.anchorCheck.ok === false) anchorOver = true;
  }

  const openDirs = new Set<Dir>();
  let tipping = 0;
  let rollingNeeds = 0;
  for (const r of sec.items) {
    const covered = lashed.has(r.id) && planFinite;
    for (const d of DIRS) {
      if (r.status[d] === 'needs' && !covered) {
        openDirs.add(d);
        if (r.rolls[d]) rollingNeeds++;
      }
    }
    if (DIRS.some((d) => r.tips[d]) && !covered) tipping++;
  }

  const wallBad = [
    ...DIRS.filter((d) => sec.walls[d].ok === false).map((d) => ROUTE_WALL_SV[d]),
    ...sec.barriers.filter((b) => b.ok === false).map((b) => barrierLabel(b)),
  ];
  const wallUnknown = [
    ...DIRS.filter((d) => sec.walls[d].ok === null).map((d) => ROUTE_WALL_SV[d]),
    ...sec.barriers.filter((b) => b.ok === null).map((b) => barrierLabel(b)),
  ];

  const findings: string[] = [];
  let status: CheckStatus = 'ok';
  let note = 'Kvarvarande gods är säkrat enligt TSFS 2017:25.';

  if (wallBad.length > 0) {
    status = 'over';
    note = `Förstängning mot ${wallBad[0]} överskrider väggens/barriärens hållfasthet.`;
    findings.push(`TSFS 2017:25: ${note}`);
  } else if (anchorOver) {
    status = 'over';
    note = 'Golvets surrningspunkter (15 §) överskrids av bandkraften.';
    findings.push(`TSFS 2017:25: ${note}`);
  } else if (tipping > 0) {
    status = 'over';
    note = `${tipping} kvarvarande kolli riskerar att tippa.`;
    findings.push(`TSFS 2017:25: ${note}`);
  } else if (rollingNeeds > 0) {
    status = 'over';
    note = `Rullande gods saknar klossning/vagga (${[...openDirs].map((d) => ROUTE_DIR_SV[d]).join(', ')}).`;
    findings.push(`TSFS 2017:25: ${note}`);
  } else if (openDirs.size > 0) {
    status = 'over';
    note = openDirs.has('forward')
      ? `Kvarvarande gods saknar säkring framåt (0,8 g${openDirs.size > 1 ? ' m.fl.' : ''}).`
      : `Kvarvarande gods saknar surrning/förstängning ${[...openDirs].map((d) => ROUTE_DIR_SV[d]).join(', ')}.`;
    findings.push(`TSFS 2017:25: ${note}`);
  } else if (sec.rollUnknown > 0) {
    status = 'indeterminate';
    note = 'Klosshöjd på rullande gods är okänd – kan inte fastställas.';
    findings.push(`TSFS 2017:25: ${note}`);
  } else if (wallUnknown.length > 0) {
    status = 'indeterminate';
    note = `Hållfasthet mot ${wallUnknown[0]} kan inte fastställas (karossklass/barriär okänd – välj EN 12642 kod L/XL i Säkring eller surra lasten).`;
    findings.push(`TSFS 2017:25: ${note}`);
  }

  return { status, ok: status === 'ok', note, findings };
}

function finalizeVerdict(
  axleLegalStatus: CheckStatus,
  securingStatus: CheckStatus,
  hctStatus: CheckStatus,
  treadOk: boolean,
): { verdict: InspectionVerdict; passed: boolean } {
  if (axleLegalStatus === 'over' || securingStatus === 'over' || hctStatus === 'over' || !treadOk) {
    return { verdict: 'failed', passed: false };
  }
  if (axleLegalStatus === 'indeterminate' || securingStatus === 'indeterminate' || hctStatus === 'indeterminate') {
    return { verdict: 'indeterminate', passed: false };
  }
  return { verdict: 'passed', passed: true };
}

/**
 * Polisens flygande kontroll vid s ≈ 2 650 m: väger fordonet/tåget i aktuellt lasttillstånd
 * (efter Stopp 1), kontrollerar TSFS 2017:25 (förstängning kan ha försvunnit efter delavlastning!)
 * samt HCT-krav (TSFS 2025:17).
 */
export function evaluateFlyingInspection(p: {
  vehicle: VehicleProfile;
  remainingItems: CargoItem[];
  currentAnalysis: Analysis;
  lifted: string[];
  hctResult?: HctEvaluationResult | null;
  frictionId?: string;
  bodyStrength?: BodyStrength;
  securing?: RouteSecuringConfig | null;
  securingResultOverride?: SecuringResult;
}): FlyingInspectionResult {
  const ev = p.currentAnalysis.evaluation;
  const techOver = ev?.technical === 'over';
  const axleLegalStatus: CheckStatus = techOver ? 'over' : ev ? ev.legal : 'indeterminate';
  const feeObj = ev ? overloadFee(p.vehicle, ev, p.lifted) : null;
  const overloadFee_kr = feeObj?.total ?? 0;

  const findings: string[] = [];
  if (ev?.legal === 'over' || techOver) {
    const overChecks = ev!.checks.filter((c) => c.category !== 'advisory' && c.status === 'over');
    for (const c of overChecks) {
      findings.push(`Överlast: ${c.label} (${Math.round(c.value.nominal).toLocaleString('sv-SE')} kg > ${Math.round(c.limit ?? 0).toLocaleString('sv-SE')} kg)`);
    }
  } else if (axleLegalStatus === 'indeterminate') {
    findings.push('Laglighet kan inte fastställas (uppgift saknas i profilen).');
  }

  // Lastsäkringskontroll (TSFS 2017:25) utifrån spelarens val (standard μ 0,2 & okänd kaross)
  const secEval = evaluateRouteSecuring(p.vehicle, p.remainingItems, {
    frictionId: p.frictionId,
    bodyStrength: p.bodyStrength,
    securing: p.securing,
    securingResultOverride: p.securingResultOverride,
  });
  findings.push(...secEval.findings);

  const hctStatus: CheckStatus = p.hctResult ? p.hctResult.status : 'ok';
  const hctOk = hctStatus === 'ok' || hctStatus === 'near';
  if (p.hctResult && hctStatus === 'over') {
    for (const c of p.hctResult.checks.filter((x) => x.status === 'over')) {
      findings.push(`HCT/Längd: ${c.label} – ${c.message}`);
    }
  } else if (p.hctResult && hctStatus === 'indeterminate') {
    for (const c of p.hctResult.checks.filter((x) => x.status === 'indeterminate')) {
      findings.push(`HCT (kan inte fastställas): ${c.label} – ${c.message || 'uppgift saknas'}`);
    }
  }

  const axleReadings = extractAxleReadings(p.currentAnalysis);
  const gross_kg = Math.round(p.currentAnalysis.gross.nominal);
  const { verdict, passed } = finalizeVerdict(axleLegalStatus, secEval.status, hctStatus, true);
  return {
    passed,
    verdict,
    axleLegalStatus,
    overloadFee_kr,
    securingOk: secEval.ok,
    securingStatus: secEval.status,
    securingNote: secEval.note,
    hctOk,
    hctStatus,
    findings,
    axleReadings,
    gross_kg,
  };
}

export interface RouteInspectionInput {
  vehicle: VehicleProfile;
  remainingTruckItems: CargoItem[];
  roadClass: RoadClass;
  lifted: string[];
  hct?: {
    presetId: HctPresetId;
    unitItems: Record<string, CargoItem[]>;
    couplingPos_m?: number | null;
    routeAllowance?: HctRouteAllowance;
    equipmentPremises?: HctEquipmentPremises | null;
    customSemis?: Partial<Record<string, CustomSemiProfile>> | null;
  } | null;
  ekipage?: {
    trailerId: LoadableTrailerId;
    trailerItems: CargoItem[];
    couplingPos_m?: number | null;
    trailerOverride?: TrailerChassisOverride | null;
    customTrailer?: CustomTrailerProfile | null;
  } | null;
  frictionId?: string;
  bodyStrength?: BodyStrength;
  securing?: RouteSecuringConfig | null;
  securingResultOverride?: SecuringResult;
  /** Aktivt däckmönsterdjup i åkeriläget [mm] (spelpremiss; < 1,6 mm underkänner däckskick) */
  treadDepth_mm?: number | null;
}

/**
 * Fullständig live-vägning vid Polisens flygande kontrollplats (F5 + T4):
 * väger hela fordonståget i sitt aktuella lasttillstånd efter Stopp 1 — solo, bil + släp (`analyzeEkipage`)
 * eller 1–3-ledat vändskive-/HCT-tåg (`analyzeHctCombination`), inklusive dollyboggi, tekniska/juridiska gränser
 * och fullständig överlastavgift enligt lag (1972:435) 2–5 §§.
 */
export function evaluateRouteInspection(inp: RouteInspectionInput): FlyingInspectionResult {
  const findings: string[] = [];

  // 1. Lastsäkringskontroll (TSFS 2017:25) på kvarvarande gods på bilflaket
  const secEval = evaluateRouteSecuring(inp.vehicle, inp.remainingTruckItems, {
    frictionId: inp.frictionId,
    bodyStrength: inp.bodyStrength,
    securing: inp.securing,
    securingResultOverride: inp.securingResultOverride,
  });
  findings.push(...secEval.findings);

  // 2A. Flerledat vändskive-/HCT-ekipage: väg dragbil MED kingpin-last + dolly + alla påhängsvagnar + tågvikt
  if (inp.hct) {
    const hctAn = analyzeHctCombination({
      tractor: inp.vehicle,
      tractorItems: inp.remainingTruckItems,
      presetId: inp.hct.presetId,
      unitItems: inp.hct.unitItems,
      roadClass: inp.roadClass,
      routeAllowance: inp.hct.routeAllowance,
      lifted: inp.lifted,
      couplingPos_m: inp.hct.couplingPos_m,
      equipmentPremises: inp.hct.equipmentPremises,
      customSemis: inp.hct.customSemis ?? null,
      samples: 0,
    });

    let worstStatus: CheckStatus = 'ok';
    const trkEv = hctAn.tractorAnalysis.evaluation;
    if (trkEv) {
      worstStatus = worst(worstStatus, trkEv.legal);
      if (trkEv.technical === 'over') worstStatus = 'over';
      for (const c of trkEv.checks.filter((x) => x.category !== 'advisory' && x.status === 'over')) {
        findings.push(
          `Överlast dragbil: ${c.label} (${Math.round(c.value.nominal).toLocaleString('sv-SE')} kg > ${Math.round(c.limit ?? 0).toLocaleString('sv-SE')} kg)`,
        );
      }
    } else {
      worstStatus = worst(worstStatus, 'indeterminate');
    }

    for (const u of hctAn.units) {
      const uEv = u.analysis?.evaluation;
      if (!uEv) continue;
      worstStatus = worst(worstStatus, uEv.legal);
      if (uEv.technical === 'over') worstStatus = 'over';
      for (const c of uEv.checks.filter((x) => x.category !== 'advisory' && x.status === 'over')) {
        findings.push(
          `Överlast ${u.spec.label}: ${c.label} (${Math.round(c.value.nominal).toLocaleString('sv-SE')} kg > ${Math.round(c.limit ?? 0).toLocaleString('sv-SE')} kg)`,
        );
      }
    }

    worstStatus = worst(worstStatus, hctAn.multiCombination.legal);
    if (hctAn.multiCombination.technical === 'over') worstStatus = 'over';
    for (const c of hctAn.multiCombination.checks.filter((x) => x.status === 'over')) {
      findings.push(
        `Fordonståg/överlast: ${c.label} (${Math.round(c.value).toLocaleString('sv-SE')} ${c.unit} > ${Math.round(c.limit ?? 0).toLocaleString('sv-SE')} ${c.unit})`,
      );
    }
    if (worstStatus === 'indeterminate') {
      findings.push('Fordonstågets laglighet kan inte fastställas (uppgift saknas i profilen).');
    }

    const hctStatus: CheckStatus = hctAn.hct.status;
    const hctOk = hctStatus === 'ok' || hctStatus === 'near';
    if (hctStatus === 'over') {
      for (const c of hctAn.hct.checks.filter((x) => x.status === 'over')) {
        findings.push(`HCT/Längd: ${c.label} – ${c.message}`);
      }
    } else if (hctStatus === 'indeterminate') {
      for (const c of hctAn.hct.checks.filter((x) => x.status === 'indeterminate')) {
        findings.push(`HCT (kan inte fastställas): ${c.label} – ${c.message || 'uppgift saknas'}`);
      }
    }

    const treadOk = inp.treadDepth_mm == null || inp.treadDepth_mm >= 1.6;
    if (!treadOk) {
      findings.push(
        `Däckskick (spelpremiss): uppmätt mönsterdjup ${inp.treadDepth_mm!.toFixed(1).replace('.', ',')} mm (< 1,6 mm) – kör till verkstad och byt däck!`,
      );
    }

    const { verdict, passed } = finalizeVerdict(worstStatus, secEval.status, hctStatus, treadOk);
    return {
      passed,
      verdict,
      axleLegalStatus: worstStatus,
      overloadFee_kr: hctAn.trainFee.total,
      securingOk: secEval.ok,
      securingStatus: secEval.status,
      securingNote: secEval.note,
      hctOk,
      hctStatus,
      findings,
      axleReadings: extractAxleReadings(hctAn.tractorAnalysis),
      gross_kg: Math.round(hctAn.multiCombination.trainGross_kg),
      treadDepth_mm: inp.treadDepth_mm ?? null,
      treadOk,
    };
  }

  // 2B. Vanligt ekipage (skåpbil + typsläp / fullsläp / centralaxelkärra): väg hela ekipaget live
  if (inp.ekipage) {
    const { truckAnalysis, ekipage } = analyzeEkipage({
      truck: inp.vehicle,
      truckItems: inp.remainingTruckItems,
      trailerId: inp.ekipage.trailerId,
      trailerItems: inp.ekipage.trailerItems,
      roadClass: inp.roadClass,
      lifted: inp.lifted,
      couplingPos_m: inp.ekipage.couplingPos_m,
      trailerOverride: inp.ekipage.trailerOverride,
      customTrailer: inp.ekipage.customTrailer,
      truckDoubleDeck: inp.securing?.doubleDeck ?? null,
      truckThermoWall: inp.securing?.thermoWall ?? null,
      samples: 0,
    });

    let worstStatus: CheckStatus = 'ok';
    const addEv = (prefix: string, an: Analysis) => {
      const ev = an.evaluation;
      if (!ev) {
        worstStatus = worst(worstStatus, 'indeterminate');
        return;
      }
      worstStatus = worst(worstStatus, ev.legal);
      if (ev.technical === 'over') worstStatus = 'over';
      for (const c of ev.checks.filter((x) => x.category !== 'advisory' && x.status === 'over')) {
        findings.push(
          `Överlast ${prefix}: ${c.label} (${Math.round(c.value.nominal).toLocaleString('sv-SE')} kg > ${Math.round(c.limit ?? 0).toLocaleString('sv-SE')} kg)`,
        );
      }
    };
    addEv('dragbil', truckAnalysis);
    addEv('släp', ekipage.trailerAnalysis);

    worstStatus = worst(worstStatus, ekipage.combination.legal);
    if (ekipage.combination.technical === 'over') worstStatus = 'over';
    for (const c of ekipage.combination.checks.filter((x) => x.status === 'over')) {
      findings.push(
        `Ekipage/överlast: ${c.label} (${Math.round(c.value).toLocaleString('sv-SE')} ${c.unit} > ${Math.round(c.limit ?? 0).toLocaleString('sv-SE')} ${c.unit})`,
      );
    }
    if (worstStatus === 'indeterminate') {
      findings.push('Ekipagets laglighet kan inte fastställas (uppgift saknas i profilen).');
    }

    // Fullständig 2–5 §§ överlastavgift för bil + släp
    const axleUnits: OverloadUnit[] = [];
    for (const l of ekipage.truckFee?.axleLines ?? []) {
      axleUnits.push({ label: `Dragbil ${l.label}`, overKg: l.overKg, axles: Math.max(1, Math.round(l.deductionKg / 1000)) });
    }
    for (const l of ekipage.trailerFee?.axleLines ?? []) {
      axleUnits.push({ label: `Släp ${l.label}`, overKg: l.overKg, axles: Math.max(1, Math.round(l.deductionKg / 1000)) });
    }
    const grossCks = ekipage.combination.checks.filter((c) => c.id === 'comb.legal.gross' || c.id === 'comb.tech.train');
    const trainOverKg = grossCks.reduce((m, c) => (c.limit != null ? Math.max(m, Math.max(0, c.value - c.limit)) : m), 0);
    const truckGrossCks = truckAnalysis.evaluation?.checks.filter((c) => c.category !== 'advisory' && c.id.includes('gross')) ?? [];
    const truckGrossOver = truckGrossCks.reduce((m, c) => (c.limit != null ? Math.max(m, Math.max(0, c.value.nominal - c.limit)) : m), 0);
    const trCks = ekipage.combination.checks.filter((c) => c.id === 'comb.legal.trailerGross' || c.id === 'comb.tech.trailer');
    const trGrossOver = trCks.reduce((m, c) => (c.limit != null ? Math.max(m, Math.max(0, c.value - c.limit)) : m), 0);
    const activeTruckAx = inp.vehicle.axles.filter((a) => !inp.lifted.includes(a.id)).length;
    const realTrAx = ekipage.trailerProfile.axles.filter((a) => !a.coupling).length;
    const fee = fullTrainOverloadFee({
      trainOverKg,
      totalTrainAxles: activeTruckAx + realTrAx,
      vehicleGrossOverloads: [
        { label: 'Dragbil', overKg: truckGrossOver, axles: activeTruckAx },
        { label: 'Släp', overKg: trGrossOver, axles: realTrAx },
      ],
      axleAndGroupUnits: axleUnits,
    });

    const treadOk = inp.treadDepth_mm == null || inp.treadDepth_mm >= 1.6;
    if (!treadOk) {
      findings.push(
        `Däckskick (spelpremiss): uppmätt mönsterdjup ${inp.treadDepth_mm!.toFixed(1).replace('.', ',')} mm (< 1,6 mm) – kör till verkstad och byt däck!`,
      );
    }

    const { verdict, passed } = finalizeVerdict(worstStatus, secEval.status, 'ok', treadOk);
    return {
      passed,
      verdict,
      axleLegalStatus: worstStatus,
      overloadFee_kr: fee.total,
      securingOk: secEval.ok,
      securingStatus: secEval.status,
      securingNote: secEval.note,
      hctOk: true,
      hctStatus: 'ok',
      findings,
      axleReadings: extractAxleReadings(truckAnalysis),
      gross_kg: Math.round(truckAnalysis.gross.nominal + ekipage.trailerAnalysis.gross.nominal - ekipage.couplingLoad_kg),
      treadDepth_mm: inp.treadDepth_mm ?? null,
      treadOk,
    };
  }

  // 2C. Enskilt fordon (solo)
  const soloAn = analyze(inp.vehicle, inp.remainingTruckItems, {
    roadClass: inp.roadClass,
    lifted: inp.lifted,
    doubleDeck: inp.securing?.doubleDeck ?? null,
    thermoWall: inp.securing?.thermoWall ?? null,
    samples: 0,
  });
  const soloRes = evaluateFlyingInspection({
    vehicle: inp.vehicle,
    remainingItems: inp.remainingTruckItems,
    currentAnalysis: soloAn,
    lifted: inp.lifted,
    frictionId: inp.frictionId,
    bodyStrength: inp.bodyStrength,
    securing: inp.securing,
    securingResultOverride: inp.securingResultOverride,
  });
  const treadOk = inp.treadDepth_mm == null || inp.treadDepth_mm >= 1.6;
  if (!treadOk) {
    soloRes.findings.push(
      `Däckskick (spelpremiss): uppmätt mönsterdjup ${inp.treadDepth_mm!.toFixed(1).replace('.', ',')} mm (< 1,6 mm) – kör till verkstad och byt däck!`,
    );
    soloRes.passed = false;
    soloRes.verdict = 'failed';
  }
  return {
    ...soloRes,
    treadDepth_mm: inp.treadDepth_mm ?? null,
    treadOk,
  };
}

export interface Stop1AxleSnapshot {
  id: string;
  load_kg: number;
}

export interface Stop1LiveResult {
  outcome: Stop1UnloadOutcome;
  newMass_kg: number;
  newA1Load_kg: number;
  frontAxleOver: boolean;
  /** Axeltryck före och efter Stopp 1-lossning för live axeltrycks-diff i HUD:en (v2.3.0) */
  beforeAxles: Stop1AxleSnapshot[];
  afterAxles: Stop1AxleSnapshot[];
}

/**
 * Genomför Stopp 1-lossning och räkna om ny fordonsmassa samt A1-tryck i en ren modul (T4).
 */
export function evaluateStop1Live(p: {
  vehicle: VehicleProfile;
  items: CargoItem[];
  roadClass: RoadClass;
  lifted: string[];
  extraLoads?: import('../physics/types').PointLoad[];
}): Stop1LiveResult {
  const beforeAn = analyze(p.vehicle, p.items, {
    roadClass: p.roadClass,
    lifted: p.lifted,
    samples: 0,
    ...(p.extraLoads?.length ? { extraLoads: p.extraLoads } : {}),
  });
  const outcome = executeStop1Unload(p.vehicle, p.items);
  const newAn = analyze(p.vehicle, outcome.remainingItems, {
    roadClass: p.roadClass,
    lifted: p.lifted,
    samples: 0,
    ...(p.extraLoads?.length ? { extraLoads: p.extraLoads } : {}),
  });
  const newA1Load_kg = newAn.axles.find((a) => a.id === 'A1')?.load ?? 0;
  const frontAxleOver = newAn.evaluation?.legal === 'over' || newAn.evaluation?.technical === 'over';
  const beforeAxles = beforeAn.axles.filter((a) => !a.lifted).map((a) => ({ id: a.id, load_kg: Math.round(a.load) }));
  const afterAxles = newAn.axles.filter((a) => !a.lifted).map((a) => ({ id: a.id, load_kg: Math.round(a.load) }));
  return {
    outcome,
    newMass_kg: Math.max(4000, newAn.gross.nominal),
    newA1Load_kg,
    frontAxleOver,
    beforeAxles,
    afterAxles,
  };
}

export interface BridgeCrossingInput {
  vehicle: VehicleProfile;
  truckItems: CargoItem[];
  lifted: string[];
  /** Lokal längdbegränsning vid bron (lokal trafikföreskrift / spelpremiss — ej generell BK2-regel). */
  localMaxLength_m?: number | null;
  hct?: {
    presetId: HctPresetId;
    unitItems: Record<string, CargoItem[]>;
    couplingPos_m?: number | null;
    customSemis?: Partial<Record<string, CustomSemiProfile>> | null;
  } | null;
  ekipage?: {
    trailerId: LoadableTrailerId;
    trailerItems: CargoItem[];
    couplingPos_m?: number | null;
    trailerOverride?: TrailerChassisOverride;
    customTrailer?: CustomTrailerProfile | null;
  } | null;
}

export interface BridgeCrossingResult {
  allowed: boolean;
  bk2WeightViolation: boolean;
  localLengthViolation: boolean;
  trainLength_m: number | null;
  reason: string;
}

/**
 * Prövar passage över Älvbron enligt faktisk BK2 (TrF 4 kap. 12 § + bilaga 2 bruttovikttabell,
 * 10 t enkelaxel / 16 t boggi) samt separat eventuell lokal längdföreskrift (spelpremiss).
 * Inga påhittade viktgränser används.
 */
export function evaluateBridgeCrossing(inp: BridgeCrossingInput): BridgeCrossingResult {
  let bk2WeightViolation = false;
  let trainLength_m: number | null =
    inp.vehicle.dimensions?.length_mm != null ? inp.vehicle.dimensions.length_mm / 1000 : null;

  if (inp.hct) {
    const hctAn = analyzeHctCombination({
      tractor: inp.vehicle,
      tractorItems: inp.truckItems,
      presetId: inp.hct.presetId,
      unitItems: inp.hct.unitItems,
      roadClass: 'BK2',
      // BK2-viktprövning frikopplas från längdtillåtelse så lokal längdföreskrift rapporteras separat
      routeAllowance: 'hct_345m',
      lifted: inp.lifted,
      couplingPos_m: inp.hct.couplingPos_m ?? null,
      customSemis: inp.hct.customSemis ?? null,
      samples: 0,
    });
    trainLength_m = hctAn.totalLength_m;
    bk2WeightViolation =
      hctAn.multiCombination.legal === 'over' ||
      hctAn.multiCombination.technical === 'over' ||
      hctAn.tractorAnalysis.evaluation?.legal === 'over' ||
      hctAn.tractorAnalysis.evaluation?.technical === 'over' ||
      hctAn.units.some(
        (u) => u.analysis?.evaluation?.legal === 'over' || u.analysis?.evaluation?.technical === 'over',
      );
  } else if (inp.ekipage) {
    const { truckAnalysis, ekipage } = analyzeEkipage({
      truck: inp.vehicle,
      truckItems: inp.truckItems,
      trailerId: inp.ekipage.trailerId,
      trailerItems: inp.ekipage.trailerItems,
      roadClass: 'BK2',
      lifted: inp.lifted,
      couplingPos_m: inp.ekipage.couplingPos_m ?? null,
      samples: 0,
      ...(inp.ekipage.trailerOverride ? { trailerOverride: inp.ekipage.trailerOverride } : {}),
      ...(inp.ekipage.customTrailer ? { customTrailer: inp.ekipage.customTrailer } : {}),
    });
    const lastTrkAx_m = Math.max(...inp.vehicle.axles.map((a) => a.position_mm)) / 1000;
    const frontOverhang_m = Math.max(
      1.1,
      (inp.vehicle.dimensions?.length_mm ?? 9900) / 1000 - lastTrkAx_m - (inp.vehicle.rearOverhang_mm ?? 2200) / 1000,
    );
    const trLen_m = (ekipage.trailerProfile.dimensions?.length_mm ?? 13600) / 1000;
    trainLength_m = Math.round((frontOverhang_m + ekipage.couplingPos_m + trLen_m) * 100) / 100;
    bk2WeightViolation =
      ekipage.combination.legal === 'over' ||
      ekipage.combination.technical === 'over' ||
      truckAnalysis.evaluation?.legal === 'over' ||
      truckAnalysis.evaluation?.technical === 'over' ||
      ekipage.trailerAnalysis.evaluation?.legal === 'over' ||
      ekipage.trailerAnalysis.evaluation?.technical === 'over';
  } else {
    const soloAn = analyze(inp.vehicle, inp.truckItems, {
      roadClass: 'BK2',
      lifted: inp.lifted,
      samples: 0,
    });
    bk2WeightViolation =
      soloAn.evaluation?.legal === 'over' || soloAn.evaluation?.technical === 'over';
  }

  const localLengthViolation =
    inp.localMaxLength_m != null &&
    trainLength_m != null &&
    trainLength_m > inp.localMaxLength_m + 0.05;

  const allowed = !bk2WeightViolation && !localLengthViolation;
  let reason: string;
  if (bk2WeightViolation && localLengthViolation) {
    reason = `Överlast enligt BK2 (TrF 4 kap. 12 § / bilaga 2) och fordonståg ${trainLength_m!.toFixed(1).replace('.', ',')} m överskrider brons lokala längdföreskrift (max ${inp.localMaxLength_m!.toFixed(0)} m, spelpremiss) – ta BK4-omfarten till höger!`;
  } else if (bk2WeightViolation) {
    reason = 'Överlast på BK2-bron (bilaga 2 bruttovikt / 10 t axel / 16 t boggi enligt TrF 4 kap. 12 §) – ta BK4-omfarten till höger!';
  } else if (localLengthViolation) {
    reason = `Fordonståg ${trainLength_m!.toFixed(1).replace('.', ',')} m överskrider Älvbrons lokala längdföreskrift (max ${inp.localMaxLength_m!.toFixed(0)} m, spelpremiss – ej generell BK2-regel) – ta BK4-omfarten till höger!`;
  } else {
    reason = 'Godkänd passage över Älvbron (BK2 vikt och lokal maxlängd uppfyllda).';
  }

  return {
    allowed,
    bk2WeightViolation,
    localLengthViolation,
    trainLength_m,
    reason,
  };
}

export interface RouteViolation {
  s: number;
  kind:
    | 'speeding'
    | 'speed_camera'
    | 'bk2_bridge'
    | 'ai_collision'
    | 'roadwork_hit'
    | 'wildlife_collision'
    | 'frost_heave_speed'
    | 'cargo_shift'
    | 'blocked_stop1'
    | 'trailer_rollover';
  message: string;
}

/**
 * Exakt bränsleförbrukning [liter] för ett tidssteg vid given axeleffekt `power_kW`,
 * specifik förbrukning `bsfc_gPerKwh` [g/kWh] och bränsledensitet `density_kgPerL` [kg/l]:
 *   V [l] = P [kW] · (BSFC / 1000) [kg/kWh] / ρ [kg/l] · (dt / 3600) [h].
 */
export function computeFuelStep_l(
  power_kW: number,
  dt_s: number,
  bsfc_gPerKwh = 215,
  density_kgPerL = 0.835,
): number {
  if (power_kW <= 0 || dt_s <= 0 || bsfc_gPerKwh <= 0 || density_kgPerL <= 0) return 0;
  return ((power_kW * (bsfc_gPerKwh / 1000)) / density_kgPerL) * (dt_s / 3600);
}

/**
 * Summera verklig lastad nyttolast [ton] över dragbil, ev. HCT-släpenheter och ev. typsläp.
 * Räknar enbart verkligt lastade `CargoItem` (`it.loaded === true`), aldrig tara.
 */
export function computeRoutePayloadTon(p: {
  truckItems: readonly CargoItem[];
  hctUnitItems?: Record<string, readonly CargoItem[]> | null;
  trailerItems?: readonly CargoItem[] | null;
}): number {
  let mass_kg = 0;
  for (const it of p.truckItems) {
    if (it.loaded) mass_kg += it.mass;
  }
  if (p.hctUnitItems) {
    for (const list of Object.values(p.hctUnitItems)) {
      for (const it of list) {
        if (it.loaded) mass_kg += it.mass;
      }
    }
  }
  if (p.trailerItems) {
    for (const it of p.trailerItems) {
      if (it.loaded) mass_kg += it.mass;
    }
  }
  return mass_kg / 1000;
}

export interface RouteRunState {
  active: boolean;
  /** Nuvarande projektion på rutten */
  s: number;
  maxS: number;
  lateralOffset_m: number;
  elapsed_s: number;
  distanceDriven_m: number;
  /** Drivmedelstyp från drivlinemodellen ('diesel' eller 'lng') */
  fuelKind: 'diesel' | 'lng';
  /** Ackumulerad dieselförbrukning [liter] (huvudbränsle för dieselbil; pilotdiesel för LNG HPDI) */
  fuelUsed_l: number;
  /** Ackumulerad LNG-förbrukning [kg] (0 för dieselbil) */
  lngUsed_kg: number;
  peakBrakeTemp_C: number;
  peakRollRatio: number;
  /** Högsta sammanlagda horisontella G-kraft √(a_x² + a_y²)/g under körningen (bräckligt gods & Eco-coach) */
  peakCombinedG?: number;
  /** Har Stopp 1 genomförts (eller ej tillämpligt om inga Stopp 1-kollin finns)? */
  hasStop1Cargo: boolean;
  stop1Done: boolean;
  stop1Outcome: Stop1UnloadOutcome | null;
  /** Har Polisens flygande kontroll passerats? */
  inspectionDone: boolean;
  inspectionResult: FlyingInspectionResult | null;
  /** Har BK2-bron redan loggat överträdelse denna körning? */
  bk2ViolationLogged: boolean;
  /** Har fordonet nått Stopp 2 och stannat (rutt slutförd)? */
  completed: boolean;
  violations: RouteViolation[];
  /** Kvarvarande sekund-cooldown innan nästa fortkörningsvarning loggas */
  speedViolationCooldown_s: number;
  /** Ackumulerade ATK-fartkameraböter (schablon/spelpremiss) [kr] */
  cameraFines_kr: number;
  /** Antal säkra viltpassager utan kollision */
  wildlifeSavedCount: number;
}

export function initRouteRunState(
  hasStop1Cargo: boolean,
  fuelKind: 'diesel' | 'lng' = 'diesel',
  route: RouteDefinition = SWEDISH_ROUTE,
): RouteRunState {
  return {
    active: true,
    s: 0,
    maxS: 0,
    lateralOffset_m: route.laneOffset_m,
    elapsed_s: 0,
    distanceDriven_m: 0,
    fuelKind,
    fuelUsed_l: 0,
    lngUsed_kg: 0,
    peakBrakeTemp_C: 60,
    peakRollRatio: 0,
    peakCombinedG: 0,
    hasStop1Cargo,
    stop1Done: !hasStop1Cargo,
    stop1Outcome: null,
    inspectionDone: false,
    inspectionResult: null,
    bk2ViolationLogged: false,
    completed: false,
    violations: [],
    speedViolationCooldown_s: 0,
    cameraFines_kr: 0,
    wildlifeSavedCount: 0,
  };
}

export interface RouteReport {
  routeId: RouteId;
  routeName: string;
  passed: boolean;
  stars: 0 | 1 | 2 | 3;
  distance_km: number;
  elapsed_s: number;
  avgSpeed_kmh: number;
  avgPayloadTon: number;
  fuelKind: 'diesel' | 'lng';
  fuelUsed_l: number;
  fuelPer100km_l: number;
  /** Liter diesel per ton·km (null vid tomkörning utan nyttolast) */
  fuelPerTonKm_l: number | null;
  /** Förbrukad LNG [kg] (0 för dieselbil) */
  lngUsed_kg: number;
  /** kg LNG per 100 km (null för dieselbil) */
  lngPer100km_kg: number | null;
  /** kg LNG per ton·km (null för dieselbil eller tomkörning) */
  lngPerTonKm_kg: number | null;
  /** Tank-to-wheel CO₂ [kg] (EN 590 diesel 2,68 kg/l; fossil LNG 2,75 kg/kg + pilotdiesel 2,68 kg/l) */
  co2_kg: number;
  co2Note: string;
  peakBrakeTemp_C: number;
  peakRollRatio: number;
  peakCombinedG?: number;
  hasStop1Cargo: boolean;
  stop1Done: boolean;
  inspection: FlyingInspectionResult | null;
  violations: RouteViolation[];
  cameraFines_kr: number;
  wildlifeSavedCount: number;
  summary: string;
}

/** Generera slutlig Transportrapport vid målgång (Stopp 2). */
export function buildRouteReport(
  st: RouteRunState,
  avgPayloadTon: number,
  route: RouteDefinition = SWEDISH_ROUTE,
): RouteReport {
  const distKm = Math.max(0.1, st.distanceDriven_m / 1000);
  const avgSpeed_kmh = st.elapsed_s > 1 ? (distKm / st.elapsed_s) * 3600 : 0;
  const fuelKind = st.fuelKind ?? 'diesel';
  const lngUsed_kg = st.lngUsed_kg ?? 0;
  const fuelPer100km_l = (st.fuelUsed_l / distKm) * 100;
  const hasPayload = avgPayloadTon > 1e-6;
  const tonKm = hasPayload ? avgPayloadTon * distKm : 0;
  const fuelPerTonKm_l = hasPayload ? st.fuelUsed_l / tonKm : null;
  const lngPer100km_kg = fuelKind === 'lng' ? (lngUsed_kg / distKm) * 100 : null;
  const lngPerTonKm_kg = fuelKind === 'lng' && hasPayload ? lngUsed_kg / tonKm : null;
  // Tank-to-wheel CO₂: diesel 2,68 kg/l (EN 590), fossil LNG (CH₄) 2,75 kg/kg + pilotdiesel 2,68 kg/l.
  // (Biogas-/LBG-andel kan inte fastställas ur fordonsprofilen och anges därför som fossil LNG-referens.)
  const co2_kg = fuelKind === 'lng' ? lngUsed_kg * 2.75 + st.fuelUsed_l * 2.68 : st.fuelUsed_l * 2.68;
  const co2Note =
    fuelKind === 'lng'
      ? 'Tank-to-wheel fossil LNG-referens (2,75 kg CO₂/kg CH₄ + 2,68 kg/l pilotdiesel; LBG-andel okänd).'
      : 'Tank-to-wheel diesel (2,68 kg CO₂/l, EN 590 B0-referens).';

  const hasCritical =
    st.violations.some(
      (v) =>
        v.kind === 'bk2_bridge' ||
        v.kind === 'ai_collision' ||
        v.kind === 'wildlife_collision' ||
        v.kind === 'trailer_rollover',
    ) ||
    (st.inspectionResult != null && !st.inspectionResult.passed) ||
    (st.hasStop1Cargo && !st.stop1Done);

  const minorCount = st.violations.filter(
    (v) =>
      v.kind === 'speeding' ||
      v.kind === 'speed_camera' ||
      v.kind === 'roadwork_hit' ||
      v.kind === 'frost_heave_speed' ||
      v.kind === 'blocked_stop1' ||
      v.kind === 'cargo_shift',
  ).length;
  const passed = !hasCritical;
  const stars: 0 | 1 | 2 | 3 = !passed
    ? 0
    : minorCount === 0 && st.peakBrakeTemp_C < 320 && st.peakRollRatio < 0.72
      ? 3
      : minorCount <= 1 && st.peakBrakeTemp_C < 420
        ? 2
        : 1;

  const inspectionIndet = st.inspectionResult?.verdict === 'indeterminate';
  const summary = !passed
    ? inspectionIndet && st.violations.every((v) => v.kind !== 'bk2_bridge' && v.kind !== 'ai_collision' && v.kind !== 'wildlife_collision' && v.kind !== 'trailer_rollover') && (!st.hasStop1Cargo || st.stop1Done)
      ? 'Transporten kunde inte godkännas vid flygande kontroll (uppgift saknas – kan inte fastställas). Se anmärkningar nedan.'
      : 'Transporten underkändes vid kontroll, kollision eller brorestriktion – se anmärkningar nedan.'
    : stars === 3
      ? `Mönstergill leverans längs ${route.shortName}: laglig hela vägen, säkrad last och mjuk körning!`
      : `Leveransen längs ${route.shortName} slutförd och godkänd vid flygande kontroll.`;

  return {
    routeId: route.id,
    routeName: route.name,
    passed,
    stars,
    distance_km: Math.round(distKm * 100) / 100,
    elapsed_s: Math.round(st.elapsed_s),
    avgSpeed_kmh: Math.round(avgSpeed_kmh * 10) / 10,
    avgPayloadTon: Math.round(Math.max(0, avgPayloadTon) * 100) / 100,
    fuelKind,
    fuelUsed_l: Math.round(st.fuelUsed_l * 100) / 100,
    fuelPer100km_l: Math.round(fuelPer100km_l * 10) / 10,
    fuelPerTonKm_l: fuelPerTonKm_l != null ? Math.round(fuelPerTonKm_l * 1000) / 1000 : null,
    lngUsed_kg: Math.round(lngUsed_kg * 100) / 100,
    lngPer100km_kg: lngPer100km_kg != null ? Math.round(lngPer100km_kg * 10) / 10 : null,
    lngPerTonKm_kg: lngPerTonKm_kg != null ? Math.round(lngPerTonKm_kg * 1000) / 1000 : null,
    co2_kg: Math.round(co2_kg * 10) / 10,
    co2Note,
    peakBrakeTemp_C: Math.round(st.peakBrakeTemp_C),
    peakRollRatio: Math.round(st.peakRollRatio * 100) / 100,
    peakCombinedG: Math.round((st.peakCombinedG ?? 0) * 100) / 100,
    hasStop1Cargo: st.hasStop1Cargo,
    stop1Done: st.stop1Done,
    inspection: st.inspectionResult,
    violations: [...st.violations],
    cameraFines_kr: Math.round(st.cameraFines_kr ?? 0),
    wildlifeSavedCount: st.wildlifeSavedCount ?? 0,
    summary,
  };
}
