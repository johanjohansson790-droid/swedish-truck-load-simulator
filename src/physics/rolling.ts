/**
 * Rullande cylindriskt gods (liggande pappersrullar, stålcoils, kabeltrummor) och klossning enligt
 * TSFS 2017:25 8 § allmänt råd: "Rullande gods bör vara säkrat med klossar eller annan lämplig utrustning för att
 * förhindra rullning" (docs/sources/tsfs_2017_25_lastsakring_utdrag_2026-11-28.txt).
 *
 * Överrullning över en stum kilkloss (stel kropp, samma momentjämvikt som EN 12195-1 ekv. 3 i EU:s riktlinjer
 * avsnitt 6.2.5): cylindern med radie R vilar mot klossens kant på höjden h. Kanten är tippunkt.
 *   b = √(2·R·h − h²)   (horisontellt avstånd tyngdpunkt → kant)
 *   d = R − h           (vertikalt avstånd tyngdpunkt → kant)
 *   cylindern rullar inte över klossen så länge c ≤ b/d  (c_z = 1)
 * För en vagga med anliggningsvinkel θ (mot horisontalplanet) gäller motsvarande c ≤ tan θ.
 *
 * Klossarna antas sitta på båda sidor om cylindern och vara fixerade mot golvet (spikade eller på friktionsmatta).
 * Utan kloss rullar cylindern redan vid rullmotståndet (ROLLING_RESISTANCE, uppskattat). Klossad med okänd höjd ger
 * null ("kan inte fastställas"), aldrig ett optimistiskt antagande.
 */
import type { CargoItem, RollAxis } from '../cargo/types';

/** Uppskattat rullmotstånd för cylinder av stål/papper mot trägolv (spelantagande, påverkar inte laglighet). */
export const ROLLING_RESISTANCE = 0.01;

export type RollDirection = 'longitudinal' | 'lateral' | 'none';

/** Cylinderaxelns effektiva riktning i lastutrymmet efter ev. rotation. */
export function effectiveRollAxis(it: Pick<CargoItem, 'rollAxis' | 'rotated' | 'cylinderRadius_m'>): RollAxis {
  const ax = it.rollAxis ?? 'none';
  if (ax === 'none' || !(it.cylinderRadius_m != null && it.cylinderRadius_m > 0)) return 'none';
  if (!it.rotated) return ax;
  return ax === 'u' ? 'v' : 'u';
}

/** Rullriktning: axel tvärs flaket ('v') → rullar längs flaket; axel längs flaket ('u') → rullar i sidled. */
export function rollDirection(it: Pick<CargoItem, 'rollAxis' | 'rotated' | 'cylinderRadius_m'>): RollDirection {
  const ax = effectiveRollAxis(it);
  return ax === 'v' ? 'longitudinal' : ax === 'u' ? 'lateral' : 'none';
}

export const isRolling = (it: Pick<CargoItem, 'rollAxis' | 'rotated' | 'cylinderRadius_m'>): boolean => rollDirection(it) !== 'none';

/** Rullar kollit i riktningen d? */
export function rollsIn(it: CargoItem, d: 'forward' | 'backward' | 'left' | 'right'): boolean {
  const r = rollDirection(it);
  if (r === 'longitudinal') return d === 'forward' || d === 'backward';
  if (r === 'lateral') return d === 'left' || d === 'right';
  return false;
}

/**
 * Accelerationsgräns c [g] innan cylindern rullar över klossen/vaggan.
 *  - h = 0 (ingen kloss) och ingen vagga → ROLLING_RESISTANCE
 *  - h ≥ R → Infinity (klossen är minst lika hög som tyngdpunkten)
 *  - wedgeHeight_mm === null (klossad, okänd höjd) utan vagga → null
 *  - med vagga: max(tan θ, klossens gräns)
 */
export function wedgeRollThreshold(radius_m: number, wedgeHeight_mm: number | null | undefined, cradleAngle_deg?: number | null): number | null {
  if (!(radius_m > 0)) return null;
  const cradle = cradleAngle_deg != null && cradleAngle_deg > 0 ? Math.tan((Math.min(cradleAngle_deg, 89.9) * Math.PI) / 180) : 0;
  if (wedgeHeight_mm === null) return cradle > 0 ? cradle : null;
  const h = Math.max(0, (wedgeHeight_mm ?? 0) / 1000);
  let wedge: number;
  if (h <= 0) wedge = ROLLING_RESISTANCE;
  else if (h >= radius_m) wedge = Infinity;
  else wedge = Math.sqrt(2 * radius_m * h - h * h) / (radius_m - h);
  return Math.max(wedge, cradle);
}

/** Lägsta klosshöjd [mm, uppåt avrundat] som klarar kravet c (c_z = 1): h = R·(1 − 1/√(1 + c²)). */
export function minWedgeHeight_mm(radius_m: number, c: number): number | null {
  if (!(radius_m > 0) || !(c > 0)) return null;
  return Math.ceil(radius_m * (1 - 1 / Math.sqrt(1 + c * c)) * 1000 - 1e-9);
}

/** Rullgräns för ett kolli (null för icke-rullande eller okänd klosshöjd). */
export function itemRollThreshold(it: CargoItem): number | null {
  if (!isRolling(it)) return null;
  return wedgeRollThreshold(it.cylinderRadius_m!, it.wedgeHeight_mm, it.cradleAngle_deg);
}

export interface RollingCheck {
  id: string;
  name: string;
  direction: RollDirection;
  radius_m: number;
  /** Klossens höjd [mm] (0 = oklossad, null = okänd) */
  wedgeHeight_mm: number | null;
  cradleAngle_deg: number;
  /** Rullgräns [g], null = kan inte fastställas */
  threshold_g: number | null;
  /** Krav [g] i rullriktningen: 0,8 framåt (längs) eller 0,5 i sidled (TSFS 2017:25 7 §) */
  required_g: number;
  /** true = klossningen ensam klarar kravet, false = räcker inte, null = kan inte fastställas */
  ok: boolean | null;
  /** Lägsta klosshöjd [mm] som klarar kravet */
  minWedge_mm: number | null;
}

/** Klossningskontroll för allt lastat rullande gods. */
export function rollingChecks(items: CargoItem[]): RollingCheck[] {
  return items
    .filter((i) => i.loaded && isRolling(i))
    .map((it) => {
      const dir = rollDirection(it);
      const required_g = dir === 'longitudinal' ? 0.8 : 0.5;
      const thr = itemRollThreshold(it);
      const r = it.cylinderRadius_m!;
      return {
        id: it.id,
        name: it.name,
        direction: dir,
        radius_m: r,
        wedgeHeight_mm: it.wedgeHeight_mm === null ? null : Math.max(0, it.wedgeHeight_mm ?? 0),
        cradleAngle_deg: Math.max(0, it.cradleAngle_deg ?? 0),
        threshold_g: thr,
        required_g,
        ok: thr === null ? null : thr >= required_g - 1e-9,
        minWedge_mm: minWedgeHeight_mm(r, required_g),
      };
    });
}
