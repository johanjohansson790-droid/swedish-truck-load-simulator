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
import type { Analysis } from '../analysis';
import { cargoSpaceOf, type RoadClass } from '../cargo/scenario';
import type { CargoItem } from '../cargo/types';
import { frictionOption, securingAnalysis, type BodyStrength, type SecuringResult } from '../physics/securing';
import type { HctRouteAllowance, HctEvaluationResult } from '../regulations/hct';
import type { VehicleProfile } from '../vehicles/types';
import { openSides, unloadSequence } from './access';
import { overloadFee } from './weighing';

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

export interface RouteDefinition {
  id: string;
  name: string;
  totalLength_m: number;
  /** Total asfalterad vägbredd (två körfält + vägren) [m] */
  roadWidth_m: number;
  /** Halv körfältsförskjutning från mittlinje till höger/mötande körfält [m] */
  laneOffset_m: number;
  /** Samplingssteg [m] */
  step_m: number;
  samples: readonly RouteSample[];
  landmarks: readonly RouteLandmark[];
  /** Parallell BK4/HCT-omfart förbi BK2-bron (s ∈ [1360, 1760], höger sidoförskjutning) */
  bk4Bypass: {
    sStart: number;
    sEnd: number;
    lateralOffset_m: number;
    width_m: number;
  };
}

/** Ruttkontrollpunkter (x, z) i meter – startar strax väster om terminalgården (x = −36, z = 0) och löper ~3,4 km. */
const ROUTE_CONTROL_POINTS: readonly [number, number][] = [
  [-36, 0],
  [-190, 0],
  [-360, -10],
  [-510, -55], // tätortsutfart → mjuk sväng mot trafikplats
  [-620, -145], // trafikplats / rondellkurva (R ≥ 65 m, klarar 34,5 m HCT)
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

/** Smidig C¹-höjdprofil y(s) [m]: plan tätort, +7 % klättring 760..1020 m, plan platå, −8 % utför 1060..1300 m. */
function routeElevation(s: number): number {
  // Klättring s ∈ [740, 1020]: smidig cosinus-ramp upp till +15,0 m (topplutning ≈ +7,5 %)
  if (s >= 740 && s <= 1020) {
    const t = (s - 740) / 280;
    return 15.0 * 0.5 * (1 - Math.cos(Math.PI * t));
  }
  if (s > 1020 && s < 1070) return 15.0;
  // Utförsbacke s ∈ [1070, 1320]: smidig cosinus-ramp ned till 0 m (topplutning ≈ −8,4 %)
  if (s >= 1070 && s <= 1320) {
    const t = (s - 1070) / 250;
    return 15.0 * 0.5 * (1 + Math.cos(Math.PI * t));
  }
  // Liten valvning över bron s ∈ [1460, 1640] (+1,8 m mitt på bron)
  if (s >= 1460 && s <= 1640) {
    const t = (s - 1460) / 180;
    return 1.8 * Math.sin(Math.PI * t);
  }
  return 0;
}

function segmentMeta(s: number): {
  id: RouteSegmentId;
  label: string;
  speedLimit_kmh: number;
  roadClass: RoadClass;
  routeAllowance: HctRouteAllowance;
} {
  if (s < 420) return { id: 'terminal_exit', label: 'Terminalutfart & tätort', speedLimit_kmh: 50, roadClass: 'BK4', routeAllowance: 'hct_345m' };
  if (s < 640) return { id: 'roundabout_approach', label: 'Trafikplats & utfart', speedLimit_kmh: 40, roadClass: 'BK4', routeAllowance: 'hct_345m' };
  if (s < 1050) return { id: 'highway_climb', label: 'Landsväg 80 · Stigning +7 %', speedLimit_kmh: 80, roadClass: 'BK4', routeAllowance: 'hct_345m' };
  if (s < 1360) return { id: 'highway_descent', label: 'Landsväg 80 · Backe −8 %', speedLimit_kmh: 80, roadClass: 'BK4', routeAllowance: 'hct_345m' };
  if (s < 1760) return { id: 'bridge_split', label: 'Älvbron (BK2) / BK4-omfart', speedLimit_kmh: 60, roadClass: 'BK2', routeAllowance: 'standard_24m' };
  if (s < 2180) return { id: 'customer_stop1', label: 'Stopp 1 · Kundgård (utan kaj)', speedLimit_kmh: 40, roadClass: 'BK4', routeAllowance: 'hct_345m' };
  if (s < 2860) return { id: 'inspection_highway', label: 'Landsväg · Kontrollplats', speedLimit_kmh: 70, roadClass: 'BK4', routeAllowance: 'hct_345m' };
  return { id: 'logistics_stop2', label: 'Stopp 2 · Logistiknav', speedLimit_kmh: 40, roadClass: 'BK4', routeAllowance: 'hct_345m' };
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

function buildSwedishRoute(): RouteDefinition {
  // 1. Översampla Catmull-Rom-kurvan tätt och beräkna båglängd
  const dense: { s: number; x: number; z: number }[] = [];
  const n = ROUTE_CONTROL_POINTS.length;
  const subsPerSeg = 40;
  let accumS = 0;
  let prevX = ROUTE_CONTROL_POINTS[0]![0];
  let prevZ = ROUTE_CONTROL_POINTS[0]![1];
  dense.push({ s: 0, x: prevX, z: prevZ });

  for (let i = 0; i < n - 1; i++) {
    const p0 = ROUTE_CONTROL_POINTS[Math.max(0, i - 1)]!;
    const p1 = ROUTE_CONTROL_POINTS[i]!;
    const p2 = ROUTE_CONTROL_POINTS[i + 1]!;
    const p3 = ROUTE_CONTROL_POINTS[Math.min(n - 1, i + 2)]!;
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
    const y = routeElevation(pt.s);
    const dy = routeElevation(pNext.s) - routeElevation(pPrev.s);
    const ds = Math.max(1e-6, pNext.s - pPrev.s);
    const gradePct = (dy / ds) * 100;
    const meta = segmentMeta(pt.s);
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

  const landmarks: RouteLandmark[] = [
    { id: 'start', label: 'Terminalport (Kaj)', short: 'Start', sStart: 0, sEnd: 40, lateralCenter_m: 2.15, lateralHalfWidth_m: 4.5, signText: '50 · UTFART' },
    { id: 'roundabout', label: 'Trafikplats', short: 'Trafikplats', sStart: 420, sEnd: 640, lateralCenter_m: 2.15, lateralHalfWidth_m: 4.5, signText: '40 · KURVA' },
    { id: 'hill_climb', label: 'Stigning +7 %', short: 'Backe +7 %', sStart: 740, sEnd: 1020, lateralCenter_m: 2.15, lateralHalfWidth_m: 4.5, signText: '80 · +7 %' },
    { id: 'hill_descent', label: 'Utförsbacke −8 %', short: 'Backe −8 %', sStart: 1070, sEnd: 1320, lateralCenter_m: 2.15, lateralHalfWidth_m: 4.5, signText: '−8 % · VEB+' },
    { id: 'bk2_bridge', label: 'Älvbron (BK2 · max 24 m)', short: 'BK2-bro', sStart: 1470, sEnd: 1630, lateralCenter_m: 0, lateralHalfWidth_m: 5.5, signText: 'BK2 · MAX 24 m' },
    { id: 'stop1', label: 'Stopp 1 · Kundgård (utan kaj)', short: 'Stopp 1', sStart: 1965, sEnd: 2045, lateralCenter_m: 6.5, lateralHalfWidth_m: 6.5, signText: 'STOPP 1 · KUND' },
    { id: 'inspection', label: 'Polisens kontrollplats', short: 'Kontroll', sStart: 2610, sEnd: 2700, lateralCenter_m: 4.0, lateralHalfWidth_m: 6.0, signText: 'KONTROLLPLATS' },
    { id: 'stop2', label: 'Stopp 2 · Logistiknav (mål)', short: 'Stopp 2', sStart: totalLength_m - 110, sEnd: totalLength_m - 10, lateralCenter_m: 3.5, lateralHalfWidth_m: 7.5, signText: 'STOPP 2 · MÅL' },
  ];

  return {
    id: 'kaj-till-kund-se',
    name: 'Från kaj till kund (3,4 km)',
    totalLength_m,
    roadWidth_m: 8.6,
    laneOffset_m: 2.15,
    step_m,
    samples,
    landmarks,
    bk4Bypass: {
      sStart: 1360,
      sEnd: 1760,
      lateralOffset_m: 13.5,
      width_m: 5.4,
    },
  };
}

export const SWEDISH_ROUTE: RouteDefinition = buildSwedishRoute();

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
  const onBk4Bypass = s >= bp.sStart && s <= bp.sEnd && lateralOffset_m >= 6.5;
  const onBk2Bridge = s >= 1470 && s <= 1630 && !onBk4Bypass;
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

export interface FlyingInspectionResult {
  passed: boolean;
  /** Juridisk axel-/boggi-/bruttostatus för kvarvarande gods vid kontrollplatsen */
  axleLegalStatus: 'ok' | 'near' | 'over' | 'indeterminate';
  /** Eventuell överlastavgift enligt lag (1972:435) [kr] */
  overloadFee_kr: number;
  /** Är kvarvarande last fortsatt säkrad (förstängd/surrad) enligt TSFS 2017:25? */
  securingOk: boolean;
  securingNote: string;
  /** HCT-status (längd & > 64 t krav) om tillämpligt */
  hctOk: boolean;
  findings: string[];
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
  extraTrainOverKg?: number;
  frictionId?: string;
  bodyStrength?: BodyStrength;
  securingResultOverride?: SecuringResult;
}): FlyingInspectionResult {
  const ev = p.currentAnalysis.evaluation;
  const techOver = ev?.technical === 'over';
  const axleLegalStatus = techOver ? 'over' : ev ? ev.legal : 'indeterminate';
  const feeObj = ev ? overloadFee(p.vehicle, ev, p.lifted) : null;
  let overloadFee_kr = feeObj?.total ?? 0;

  const findings: string[] = [];
  if (ev?.legal === 'over' || techOver) {
    const overChecks = ev!.checks.filter((c) => c.category !== 'advisory' && c.status === 'over');
    for (const c of overChecks) {
      findings.push(`Överlast: ${c.label} (${Math.round(c.value.nominal).toLocaleString('sv-SE')} kg > ${Math.round(c.limit ?? 0).toLocaleString('sv-SE')} kg)`);
    }
  } else if (axleLegalStatus === 'indeterminate') {
    findings.push('Laglighet kan inte fastställas (uppgift saknas i profilen).');
  }

  if (p.extraTrainOverKg && p.extraTrainOverKg > 1) {
    findings.push(`Fordonstågets bruttovikt överskriden med ${Math.round(p.extraTrainOverKg).toLocaleString('sv-SE')} kg.`);
    if (overloadFee_kr === 0) {
      overloadFee_kr = Math.max(2000, Math.round(p.extraTrainOverKg / 100) * 200);
    }
  }

  // Lastsäkringskontroll (TSFS 2017:25): bara om gods finns kvar på bilen
  const loadedRem = p.remainingItems.filter((i) => i.loaded);
  let securingOk = true;
  let securingNote = 'Inget kvarvarande gods på bilflaket.';
  if (loadedRem.length > 0 && p.vehicle.category !== 'tractor') {
    const sec =
      p.securingResultOverride ??
      securingAnalysis(loadedRem, cargoSpaceOf(p.vehicle), {
        mu: frictionOption(p.frictionId ?? 'sawn-ply').mu,
        body: p.bodyStrength ?? 'XL',
        payload_kg: p.vehicle.weights.payloadMax_kg,
      });
    const openDirs = (['forward', 'backward', 'left', 'right'] as const).filter((d) => sec.needs[d] > 0);
    if (sec.tipping > 0) {
      securingOk = false;
      securingNote = `${sec.tipping} kvarvarande kolli riskerar att tippa efter delavlastning.`;
      findings.push(`TSFS 2017:25: ${securingNote}`);
    } else if (sec.needs.forward > 0) {
      securingOk = false;
      securingNote = `${sec.needs.forward} kvarvarande kolli saknar förstängning framåt (0,8 g).`;
      findings.push(`TSFS 2017:25: ${securingNote}`);
    } else if (openDirs.length > 0) {
      securingNote = `Kvarvarande gods kräver surrning i ${openDirs.length} riktning(ar) efter delavlastning – säkra vid kundgården.`;
    } else {
      securingNote = 'Kvarvarande gods är fullt förstängt och stabilt enligt TSFS 2017:25.';
    }
  }

  let hctOk = true;
  if (p.hctResult && p.hctResult.status === 'over') {
    hctOk = false;
    for (const c of p.hctResult.checks.filter((x) => x.status === 'over')) {
      findings.push(`HCT/Längd: ${c.label} – ${c.message}`);
    }
  }

  const passed = axleLegalStatus !== 'over' && !(p.extraTrainOverKg && p.extraTrainOverKg > 1) && securingOk && hctOk;
  return {
    passed,
    axleLegalStatus,
    overloadFee_kr,
    securingOk,
    securingNote,
    hctOk,
    findings,
  };
}

export interface RouteViolation {
  s: number;
  kind: 'speeding' | 'bk2_bridge' | 'ai_collision' | 'cargo_shift' | 'blocked_stop1';
  message: string;
}

export interface RouteRunState {
  active: boolean;
  /** Nuvarande projektion på rutten */
  s: number;
  maxS: number;
  lateralOffset_m: number;
  elapsed_s: number;
  distanceDriven_m: number;
  /** Uppskattad förbrukning [liter diesel / kg LNG-ekv.] och CO₂ [kg] */
  fuelUsed_l: number;
  peakBrakeTemp_C: number;
  peakRollRatio: number;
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
}

export function initRouteRunState(hasStop1Cargo: boolean): RouteRunState {
  return {
    active: true,
    s: 0,
    maxS: 0,
    lateralOffset_m: SWEDISH_ROUTE.laneOffset_m,
    elapsed_s: 0,
    distanceDriven_m: 0,
    fuelUsed_l: 0,
    peakBrakeTemp_C: 60,
    peakRollRatio: 0,
    hasStop1Cargo,
    stop1Done: !hasStop1Cargo,
    stop1Outcome: null,
    inspectionDone: false,
    inspectionResult: null,
    bk2ViolationLogged: false,
    completed: false,
    violations: [],
    speedViolationCooldown_s: 0,
  };
}

export interface RouteReport {
  routeName: string;
  passed: boolean;
  stars: 0 | 1 | 2 | 3;
  distance_km: number;
  elapsed_s: number;
  avgSpeed_kmh: number;
  fuelUsed_l: number;
  fuelPer100km_l: number;
  fuelPerTonKm_l: number;
  co2_kg: number;
  peakBrakeTemp_C: number;
  peakRollRatio: number;
  stop1Done: boolean;
  inspection: FlyingInspectionResult | null;
  violations: RouteViolation[];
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
  const fuelPer100km_l = (st.fuelUsed_l / distKm) * 100;
  const tonKm = Math.max(0.5, avgPayloadTon) * distKm;
  const fuelPerTonKm_l = st.fuelUsed_l / tonKm;
  const co2_kg = st.fuelUsed_l * 2.68; // standard diesel kg CO₂/l

  const hasCritical =
    st.violations.some((v) => v.kind === 'bk2_bridge' || v.kind === 'ai_collision') ||
    (st.inspectionResult != null && !st.inspectionResult.passed) ||
    (st.hasStop1Cargo && !st.stop1Done);

  const minorCount = st.violations.filter((v) => v.kind === 'speeding' || v.kind === 'blocked_stop1' || v.kind === 'cargo_shift').length;
  const passed = !hasCritical;
  const stars: 0 | 1 | 2 | 3 = !passed
    ? 0
    : minorCount === 0 && st.peakBrakeTemp_C < 320 && st.peakRollRatio < 0.72
      ? 3
      : minorCount <= 1 && st.peakBrakeTemp_C < 420
        ? 2
        : 1;

  const summary = !passed
    ? 'Transporten underkändes vid kontroll eller brorestriktion – se anmärkningar nedan.'
    : stars === 3
      ? 'Mönstergill leverans från kaj till kund: laglig hela vägen, säkrad last och mjuk körning!'
      : 'Leveransen slutförd och godkänd vid flygande kontroll.';

  return {
    routeName: route.name,
    passed,
    stars,
    distance_km: Math.round(distKm * 100) / 100,
    elapsed_s: Math.round(st.elapsed_s),
    avgSpeed_kmh: Math.round(avgSpeed_kmh * 10) / 10,
    fuelUsed_l: Math.round(st.fuelUsed_l * 100) / 100,
    fuelPer100km_l: Math.round(fuelPer100km_l * 10) / 10,
    fuelPerTonKm_l: Math.round(fuelPerTonKm_l * 1000) / 1000,
    co2_kg: Math.round(co2_kg * 10) / 10,
    peakBrakeTemp_C: Math.round(st.peakBrakeTemp_C),
    peakRollRatio: Math.round(st.peakRollRatio * 100) / 100,
    stop1Done: st.stop1Done,
    inspection: st.inspectionResult,
    violations: [...st.violations],
    summary,
  };
}
