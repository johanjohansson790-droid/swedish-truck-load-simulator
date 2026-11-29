/**
 * Väglag och körgränser ur fysikmotorns kvasistatiska fall.
 *
 *  Startförmåga i backe: största lutning θ där friktionsbegränsad drivkraft räcker för att starta:
 *      μ_väg · N_driv(θ) · g ≥ m · g · (sin θ + C_rr · cos θ)
 *    N_driv(θ) kommer ur fysikmotorn med lutningen θ (cos θ och lastöverföringen bakåt från tyngdpunktens höjd).
 *    Effekten och utväxlingen antas räcka (krypfart); det är däckens grepp som prövas.
 *  Stoppsträcka: s = v·t_r + v²/(2·μ·g). Ideala bromsar (alla hjul bromsar vid friktionsgränsen, ABS) – en
 *    NEDRE gräns för stoppsträckan.
 *  Kurvgräns: v = √(a·R) för tre gränser – sladd (μ_väg·g), tippning (stel kropp, övre gräns ur stability.ts) och
 *    osäkrat gods som glider eller tippar på flaket. Den lägsta styr.
 *
 * Friktionstalen för vägbanan och reaktionstiden är UPPSKATTADE typvärden. De varierar med däck, mönsterdjup,
 * temperatur, fart och vattenfilm och används inte i laglighetsbedömningen.
 */
import { analyze, type AnalyzeOptions } from '../analysis';
import type { CargoItem } from '../cargo/types';
import { footprint } from '../cargo/types';
import type { VehicleProfile } from '../vehicles/types';
import { DRIVE_DEFAULTS } from './longitudinal';
import { tipArm, type SecuringResult } from './securing';
import { G } from './units';

export type RoadSurface = 'dry' | 'wet' | 'snow' | 'ice';

export const ROAD: Record<RoadSurface, { label: string; mu: number }> = {
  dry: { label: 'Torr asfalt', mu: 0.8 },
  wet: { label: 'Våt asfalt', mu: 0.5 },
  snow: { label: 'Packad snö', mu: 0.25 },
  ice: { label: 'Is', mu: 0.1 },
};
export const ROAD_NOTE = 'Uppskattade typvärden för däck mot vägbana. Verkligt grepp varierar med däck, temperatur och fart.';

export const ROAD_DEFAULTS = {
  /** Reaktionstid inklusive bromsens ansättning [s] (uppskattad) */
  reaction_s: 1.0,
} as const;

type Opts = Pick<AnalyzeOptions, 'roadClass' | 'lifted'>;

export interface StoppingDistance {
  speed_kmh: number;
  reaction_m: number;
  /** Bromssträcka [m], Infinity om bilen inte kan stanna (backen brantare än greppet) */
  braking_m: number;
  total_m: number;
  /** Retardation [m/s²] */
  decel: number;
}

/**
 * Stoppsträcka i backe. slopePct > 0 = nedförsbacke (100·tan θ). Retardationen blir g·(μ·cos θ − sin θ) nedför och
 * g·(μ·cos θ + sin θ) uppför – greppet minskar med cos θ och tyngdkraften verkar längs vägen.
 */
export function stoppingDistance(speed_kmh: number, mu: number, reaction_s: number = ROAD_DEFAULTS.reaction_s, slopePct = 0): StoppingDistance {
  const v = speed_kmh / 3.6;
  const th = Math.atan(slopePct / 100);
  const decel = G * (mu * Math.cos(th) - Math.sin(th));
  const reaction_m = v * reaction_s;
  const braking_m = decel > 1e-9 ? (v * v) / (2 * decel) : Infinity;
  return { speed_kmh, reaction_m, braking_m, total_m: reaction_m + braking_m, decel };
}

/**
 * Inbromsning i kurva (friktionscirkeln): däcken ger högst μ·g totalt. Kurvan tar a_y = v²/R, så den största
 * retardationen blir √((μ·g)² − a_y²). null om kurvan redan kräver mer än greppet (sladd).
 */
export function brakingInCurve(speed_kmh: number, radius: number, mu: number): { ay: number; ax: number; share: number } | null {
  const v = speed_kmh / 3.6;
  const ay = (v * v) / radius;
  const lim = mu * G;
  if (ay > lim + 1e-12) return null;
  const ax = Math.sqrt(Math.max(0, lim * lim - ay * ay));
  return { ay, ax, share: ax / lim };
}

export interface Startability {
  /** Största lutning [%] (100·tan θ) där bilen kan starta, null om den inte kan fastställas */
  maxGradePct: number | null;
  /** Vad som begränsar: drivhjulens grepp, eller att någon axel avlastas helt (fysikmotorn ger ingen giltig lösning) */
  limitedBy: 'grip' | 'wheelLift' | null;
  /** Drivaxeltryck på plan mark [kg] */
  driveLoad: number;
  /** Drivaxelns andel av bruttovikten på plan mark */
  driveShare: number;
}

const driveLoadAt = (v: VehicleProfile, items: CargoItem[], o: Opts, theta: number) => {
  const a = analyze(v, items, { ...o, samples: 0, shareBands: false, quasiStatic: { gradeRad: theta, ax: 0, ay: 0 } });
  if (!a.ok || a.axles.some((x) => !x.lifted && x.load < 0)) return null;
  const driven = new Set(v.axles.filter((x) => x.driven).map((x) => x.id));
  return { drive: a.axles.filter((x) => driven.has(x.id) && !x.lifted).reduce((s, x) => s + x.load, 0), gross: a.gross.nominal };
};

/** Högsta lutning som prövas [rad] (≈ 84 %, under fysikmotorns gräns π/4) */
const THETA_MAX = 0.7;

export function startability(v: VehicleProfile, items: CargoItem[], o: Opts, mu: number, crr: number = DRIVE_DEFAULTS.crr): Startability {
  const flat = driveLoadAt(v, items, o, 0);
  if (!flat || flat.drive <= 0 || flat.gross <= 0) return { maxGradePct: null, limitedBy: null, driveLoad: flat?.drive ?? 0, driveShare: 0 };
  const m = flat.gross;
  const base = { driveLoad: flat.drive, driveShare: flat.drive / m };
  // f > 0: greppet räcker. null: någon axel avlastas helt (t.ex. framaxeln lyfter i brant backe) – räknas som gräns.
  const f = (theta: number): number | null => {
    const d = driveLoadAt(v, items, o, theta);
    return d === null ? null : mu * d.drive - m * (Math.sin(theta) + crr * Math.cos(theta));
  };
  const f0 = f(0);
  if (f0 === null || f0 <= 0) return { maxGradePct: 0, limitedBy: 'grip', ...base };
  const fhi = f(THETA_MAX);
  if (fhi !== null && fhi > 0) return { maxGradePct: 100 * Math.tan(THETA_MAX), limitedBy: null, ...base };
  let lo = 0;
  let hi = THETA_MAX;
  let liftAtHi = fhi === null;
  for (let k = 0; k < 22; k++) {
    const mid = (lo + hi) / 2;
    const fm = f(mid);
    if (fm !== null && fm > 0) lo = mid;
    else {
      hi = mid;
      liftAtHi = fm === null;
    }
  }
  return { maxGradePct: 100 * Math.tan(lo), limitedBy: liftAtHi ? 'wheelLift' : 'grip', ...base };
}

export interface TractionComparison {
  normal: Startability;
  /** Med stödaxeln upplyft (dragkraftshjälp), null om fordonet saknar lyftbar odriven axel */
  tagLifted: (Startability & { axle: string; legal: string; technical: string }) | null;
}

/** Startförmåga med stödaxeln nere respektive upplyft. */
export function tractionComparison(v: VehicleProfile, items: CargoItem[], o: Opts, mu: number): TractionComparison {
  const normal = startability(v, items, o, mu);
  const tag = v.axles.find((x) => x.liftable && !x.driven && !o.lifted.includes(x.id));
  if (!tag) return { normal, tagLifted: null };
  const lifted = [...o.lifted, tag.id];
  const s = startability(v, items, { ...o, lifted }, mu);
  const a = analyze(v, items, { ...o, lifted, samples: 0 });
  return { normal, tagLifted: { ...s, axle: tag.id, legal: a.evaluation?.legal ?? 'indeterminate', technical: a.evaluation?.technical ?? 'indeterminate' } };
}

/**
 * Sidoacceleration [m/s²] där osäkrat gods börjar glida (μ·g) eller tippa (g·b/d) på flaket. null om allt
 * gods är blockerat i sidled. Surrade kollin (`lashed`) räknas inte.
 */
export function cargoLateralLimit(items: CargoItem[], sec: SecuringResult, lashed: Set<string> = new Set()): { ay: number; reason: 'slide' | 'tip'; id: string } | null {
  let best: { ay: number; reason: 'slide' | 'tip'; id: string } | null = null;
  for (const r of sec.items) {
    if (lashed.has(r.id)) continue;
    const it = items.find((i) => i.id === r.id);
    if (!it) continue;
    const f = footprint(it);
    for (const d of ['left', 'right'] as const) {
      if (r.status[d] === 'blocked') continue;
      const slide = sec.mu * G;
      if (!best || slide < best.ay) best = { ay: slide, reason: 'slide', id: r.id };
      if (it.cogHeight > 0) {
        const tip = (G * tipArm(it, f, d)) / it.cogHeight;
        if (tip < best.ay) best = { ay: tip, reason: 'tip', id: r.id };
      }
    }
  }
  return best;
}

export interface CurveLimit {
  radius: number;
  skid_kmh: number;
  rollover_kmh: number | null;
  cargo_kmh: number | null;
  limit_kmh: number | null;
  limitedBy: 'skid' | 'rollover' | 'cargo' | null;
}

const kmh = (a: number, R: number) => Math.sqrt(Math.max(0, a) * R) * 3.6;

export function curveLimit(radius: number, p: { roadMu: number; rolloverAy: number | null; cargoAy: number | null }): CurveLimit {
  const skid_kmh = kmh(p.roadMu * G, radius);
  const rollover_kmh = p.rolloverAy === null ? null : kmh(p.rolloverAy, radius);
  const cargo_kmh = p.cargoAy === null ? null : kmh(p.cargoAy, radius);
  // Okänd tippgräns → gränsen kan inte fastställas
  if (rollover_kmh === null) return { radius, skid_kmh, rollover_kmh, cargo_kmh, limit_kmh: null, limitedBy: null };
  let limit_kmh = skid_kmh;
  let limitedBy: CurveLimit['limitedBy'] = 'skid';
  if (rollover_kmh < limit_kmh) {
    limit_kmh = rollover_kmh;
    limitedBy = 'rollover';
  }
  if (cargo_kmh !== null && cargo_kmh < limit_kmh) {
    limit_kmh = cargo_kmh;
    limitedBy = 'cargo';
  }
  return { radius, skid_kmh, rollover_kmh, cargo_kmh, limit_kmh, limitedBy };
}

/**
 * Fart som motorbromsen (och retardern) kan hålla i en nedförsbacke utan färdbroms: P = F·v med
 * F = m·g·(sin θ − C_rr·cos θ). Luftmotståndet räknas inte – det hjälper till, så värdet är en NEDRE gräns.
 * Infinity om rullmotståndet ensamt håller emot. null om effekten är okänd.
 */
export function downhillHoldSpeed(mass_kg: number, retard_kW: number | null, slopePct: number, crr: number = DRIVE_DEFAULTS.crr): number | null {
  if (retard_kW === null || !(retard_kW > 0) || !(mass_kg > 0)) return null;
  const th = Math.atan(slopePct / 100);
  const F = mass_kg * G * (Math.sin(th) - crr * Math.cos(th));
  if (F <= 1e-9) return Infinity;
  return ((retard_kW * 1000) / F) * 3.6;
}

export interface BrakeLimit {
  /** Största retardation utan att något hjul låser (utan ABS) [m/s²] */
  decel: number;
  /** Axeln som låser först */
  axle: string;
}

/**
 * Bromsning med fast bromskraftsfördelning s_i: axel i låser när s_i·m·a > μ·g·N_i(a), där N_i(a) är axellasten [kg]
 * med lastöverföringen ur fysikmotorn (inte linjär i a för boggin, därför bisektion). Ger största a och axeln som låser först.
 * null om fördelningen är okänd. Utan ABS-reglering – ABS/EBS håller hjulen vid gränsen men kan inte ge mer än μ·g.
 */
export function brakeLimit(v: VehicleProfile, items: CargoItem[], o: Opts, mu: number, shares: Record<string, number> | null): BrakeLimit | null {
  if (!shares || !(mu > 0)) return null;
  const base = analyze(v, items, { ...o, samples: 0, shareBands: false });
  if (!base.ok) return null;
  const m = base.gross.nominal;
  // Marginal per axel vid retardationen a: μ·g·N_i(a) − s_i·m·a (N_i ur fysikmotorn, inte linjär för boggin)
  const margins = (a: number): { id: string; r: number }[] | null => {
    const an = analyze(v, items, { ...o, samples: 0, shareBands: false, quasiStatic: { gradeRad: 0, ax: -a, ay: 0 } });
    if (!an.ok) return null;
    return an.axles.filter((x) => !x.lifted && (shares[x.id] ?? 0) > 0).map((x) => ({ id: x.id, r: mu * G * x.load - (shares[x.id] ?? 0) * m * a }));
  };
  const worst = (a: number) => {
    const ms = margins(a);
    return ms && ms.length ? ms.reduce((p, q) => (q.r < p.r ? q : p)) : null;
  };
  // Summan av andelarna är 1, så någon axel låser senast vid a = μ·g
  let lo = 0;
  let hi = mu * G * 1.0001;
  const top = worst(hi);
  if (!top) return null;
  if (top.r >= 0) return { decel: hi, axle: top.id };
  for (let k = 0; k < 40; k++) {
    const mid = (lo + hi) / 2;
    const w = worst(mid);
    if (w && w.r >= 0) lo = mid;
    else hi = mid;
  }
  return { decel: lo, axle: worst(hi)?.id ?? top.id };
}
