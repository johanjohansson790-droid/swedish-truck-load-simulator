/**
 * Aktiv luftfjädring vid lastkaj (ECAS – Electronically Controlled Air Suspension) & kajbryggans geometri.
 *
 * Ren TypeScript-modul (noll UI-/3D-beroenden).
 * Modellerar höjdjustering av chassit (−90..+110 mm) mot en lastkaj (standard 1,20 m), kajläppens lutning α
 * och dragkraften för manuell respektive elektrisk pallyft:
 *   sin(α) = Δh / L_läpp
 *   F_drag = m · g · (sin|α| + c_rr · cos(α))
 *
 * Liksom verklig Volvo ECS / Scania ELC återgår luftfjädringen automatiskt till normal körhöjd (0 mm) över 15 km/h.
 */
import { G } from './units';

export const DOCK_LEVEL_MODEL = {
  /** Svensk standardkajhöjd [m] */
  dockHeight_m: 1.2,
  /** Övergångsläppens längd mellan kaj och flakgolv [m] */
  lipLength_m: 0.85,
  /** ECAS-justeringsmån [mm] (negativ = sänk chassi, positiv = höj chassi) */
  minOffset_mm: -90,
  maxOffset_mm: 110,
  /** Max säker höjdskillnad för manuell pallyft utan omjustering [mm] (~6,4° lutning) */
  maxManualStep_mm: 85,
  /** Max fysisk arbetsvinkel för kajläppen [mm] (~11,5° lutning) */
  maxElectricStep_mm: 165,
  /** Typisk max drag-/skjutkraft med manuell handpallyft [N] (~34 kgf) */
  manualJackMaxForce_N: 340,
  /** Typisk dragkraft för elektrisk pallyft (ståstaplare) [N] */
  electricJackMaxForce_N: 1500,
  /** Rullmotståndskoefficient för polyuretanhjul på stålläpp */
  jackCrr: 0.018,
  /** Fart [km/h] där ECAS automatiskt återgår till normal körhöjd (0 mm) */
  autoRideHeightSpeed_kmh: 15,
  source: 'Uppskattade ECAS- och kajbryggdata (Volvo ECS / SS-EN 1398 lastbryggor, status: estimated)',
} as const;

export type DockLevelGrade = 'level' | 'sloped' | 'blocked';

export interface DockLevelStatus {
  /** Flakgolvets effektiva höjd över mark med ECAS-justering [m] */
  effectiveFloor_m: number;
  /** Höjdskillnad flakgolv − kajhöjd [mm] (+ = flak högre än kaj, − = flak lägre än kaj) */
  delta_mm: number;
  /** Kajläppens lutningsvinkel [rad] och [°] */
  slopeRad: number;
  slopeDeg: number;
  /** Lutning [%] */
  slopePct: number;
  /** Erforderlig dragkraft uppför bryggan för angiven referenspall [N] */
  manualPull_N: number;
  /** Klarar manuell pallyft övergången säkert? */
  manualAllowed: boolean;
  /** Klarar elektrisk pallyft / gaffeltruck övergången? */
  electricAllowed: boolean;
  /** Samlad nivåstatus */
  status: DockLevelGrade;
  /** Svensk instruktion/varning (null om i nivå) */
  warning: string | null;
}

export function clampEcasOffsetMm(offset_mm: number): number {
  return Math.round(Math.min(DOCK_LEVEL_MODEL.maxOffset_mm, Math.max(DOCK_LEVEL_MODEL.minOffset_mm, offset_mm)));
}

/** Rekommenderad ECAS-justering [mm] för att få flakgolvet helt i nivå med kajen. */
export function idealEcasOffsetMm(baseFloorHeight_m: number, dockHeight_m = DOCK_LEVEL_MODEL.dockHeight_m): number {
  return clampEcasOffsetMm((dockHeight_m - baseFloorHeight_m) * 1000);
}

/**
 * Beräkna kajbryggans vinkel och pallyftskraft vid aktuell flak- och ECAS-höjd.
 */
export function evaluateDockLevel(
  baseFloorHeight_m: number,
  ecasOffset_mm: number,
  opts?: { dockHeight_m?: number; referenceMass_kg?: number },
): DockLevelStatus {
  const dockH = opts?.dockHeight_m ?? DOCK_LEVEL_MODEL.dockHeight_m;
  const refMass = opts?.referenceMass_kg ?? 700;
  const clampedMm = clampEcasOffsetMm(ecasOffset_mm);
  const effectiveFloor_m = baseFloorHeight_m + clampedMm / 1000;
  const delta_m = effectiveFloor_m - dockH;
  const delta_mm = Math.round(delta_m * 1000);
  const sinA = Math.max(-0.5, Math.min(0.5, delta_m / DOCK_LEVEL_MODEL.lipLength_m));
  const slopeRad = Math.asin(sinA);
  const slopeDeg = (slopeRad * 180) / Math.PI;
  const slopePct = Math.tan(slopeRad) * 100;

  const absSin = Math.abs(sinA);
  const cosA = Math.cos(slopeRad);
  const manualPull_N = refMass * G * (absSin + DOCK_LEVEL_MODEL.jackCrr * cosA);

  const absDelta = Math.abs(delta_mm);
  const manualAllowed = absDelta <= DOCK_LEVEL_MODEL.maxManualStep_mm && manualPull_N <= DOCK_LEVEL_MODEL.manualJackMaxForce_N * 2.2;
  const electricAllowed = absDelta <= DOCK_LEVEL_MODEL.maxElectricStep_mm;

  const status: DockLevelGrade = absDelta <= 25 ? 'level' : manualAllowed ? 'sloped' : 'blocked';
  const dirText = delta_mm > 0 ? 'högre' : 'lägre';
  const warning =
    status === 'level'
      ? null
      : status === 'sloped'
        ? `Flaket ligger ${absDelta} mm ${dirText} än kajen (brygglutning ${Math.abs(slopePct).toFixed(1).replace('.', ',')} %). Justera ECAS för jämn lastning.`
        : `För brant kajbrygga (${absDelta} mm ${dirText} än kajen, ${Math.abs(slopePct).toFixed(1).replace('.', ',')} %): nivellera luftfjädringen (ECAS) innan tung pallyftslastning!`;

  return {
    effectiveFloor_m,
    delta_mm,
    slopeRad,
    slopeDeg,
    slopePct,
    manualPull_N,
    manualAllowed,
    electricAllowed,
    status,
    warning,
  };
}

/** Återför ECAS-nivån mjukt mot 0 mm när fordonet kör snabbare än `autoRideHeightSpeed_kmh`. */
export function stepEcasAutoLevel(currentOffset_mm: number, speed_kmh: number, dt_s: number): number {
  if (Math.abs(currentOffset_mm) < 0.5) return 0;
  if (Math.abs(speed_kmh) < DOCK_LEVEL_MODEL.autoRideHeightSpeed_kmh) return currentOffset_mm;
  const rate_mmPerS = 45;
  const step = rate_mmPerS * Math.max(0, dt_s);
  return Math.abs(currentOffset_mm) <= step ? 0 : currentOffset_mm - Math.sign(currentOffset_mm) * step;
}
