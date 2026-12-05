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
import { tipArm, type Dir, type SecuringResult } from './securing';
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
  /** Luftens densitet [kg/m³] (samma som drive.ts) */
  rho: 1.2,
  /** Luftmotståndskoefficient för skåplastbil (uppskattad, samma som drive.ts) */
  cd: 0.6,
  /** Lagstadgad fartspärr för tung lastbil [km/h] */
  speedLimiter_kmh: 90,
} as const;

type Opts = Pick<AnalyzeOptions, 'roadClass' | 'lifted' | 'extraLoads'>;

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

export function startability(
  v: VehicleProfile,
  items: CargoItem[],
  o: Opts,
  mu: number,
  crr: number = DRIVE_DEFAULTS.crr,
  trainMass_kg?: number,
): Startability {
  const flat = driveLoadAt(v, items, o, 0);
  if (!flat || flat.drive <= 0 || flat.gross <= 0) return { maxGradePct: null, limitedBy: null, driveLoad: flat?.drive ?? 0, driveShare: 0 };
  const m = trainMass_kg != null && trainMass_kg > 0 ? trainMass_kg : flat.gross;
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
export function tractionComparison(
  v: VehicleProfile,
  items: CargoItem[],
  o: Opts,
  mu: number,
  trainMass_kg?: number,
): TractionComparison {
  const normal = startability(v, items, o, mu, undefined, trainMass_kg);
  const tag = v.axles.find((x) => x.liftable && !x.driven && !o.lifted.includes(x.id));
  if (!tag) return { normal, tagLifted: null };
  const lifted = [...o.lifted, tag.id];
  const s = startability(v, items, { ...o, lifted }, mu, undefined, trainMass_kg);
  const a = analyze(v, items, { ...o, lifted, samples: 0 });
  return { normal, tagLifted: { ...s, axle: tag.id, legal: a.evaluation?.legal ?? 'indeterminate', technical: a.evaluation?.technical ?? 'indeterminate' } };
}

export interface CargoAccelLimit {
  accel: number;
  reason: 'slide' | 'tip';
  id: string;
}

/**
 * Acceleration [m/s²] där osäkrat gods börjar glida (μ·g) eller tippa (g·b/d, EN 12195-1 ekv. 3) i en given riktning.
 * null om allt gods är förstängt i riktningen eller surrat (`lashed`).
 */
export function cargoDirectionLimit(
  items: CargoItem[],
  sec: SecuringResult,
  dir: Dir,
  lashed: Set<string> = new Set(),
): CargoAccelLimit | null {
  let best: CargoAccelLimit | null = null;
  for (const r of sec.items) {
    if (lashed.has(r.id) || r.status[dir] === 'blocked') continue;
    const it = items.find((i) => i.id === r.id);
    if (!it) continue;
    const f = footprint(it);
    const slide = sec.mu * G;
    if (!best || slide < best.accel) best = { accel: slide, reason: 'slide', id: r.id };
    if (it.cogHeight > 0) {
      const tip = (G * tipArm(it, f, dir)) / it.cogHeight;
      if (tip < best.accel) best = { accel: tip, reason: 'tip', id: r.id };
    }
  }
  return best;
}

/**
 * Retardation [m/s²] vid inbromsning där osäkrat gods börjar glida (μ·g) eller tippa framåt (g·b_fram/d).
 * null om allt gods är förstängt framåt eller surrat.
 */
export function cargoForwardLimit(
  items: CargoItem[],
  sec: SecuringResult,
  lashed: Set<string> = new Set(),
): { ax: number; reason: 'slide' | 'tip'; id: string } | null {
  const r = cargoDirectionLimit(items, sec, 'forward', lashed);
  return r ? { ax: r.accel, reason: r.reason, id: r.id } : null;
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

export interface AuxBrakeHold {
  /** Jämviktsfart [km/h] (Infinity om rullmotståndet räcker), null om drivgreppet inte räcker */
  speed_kmh: number | null;
  /** true om drivaxelns friktion mot vägen inte kan överföra backkraften utan att drivhjulen tappar greppet */
  gripLimited: boolean;
  /** Tillgänglig bromskraft på drivande axlar i nedförsbacken μ_väg·N_driv(−θ)·g [N], null om ogiltig lösning */
  driveGrip_N: number | null;
  /** Nedåtriktad kraft m·g·(sin θ − C_rr·cos θ) [N] */
  slopeForce_N: number;
}

/**
 * Hjälpbroms (motorbroms/retarder) i nedförsbacke med kvasistatisk lastöverföring framåt (gradeRad = −θ) och kontroll
 * av drivaxelns grepp: hjälpbromsen verkar bara via drivaxeln, som avlastas i nedförsbacke. Om backkraften överstiger
 * μ_väg·N_driv(−θ)·g räcker inte drivgreppet för att hålla bilen med enbart hjälpbroms. null om effekten är okänd.
 */
export function downhillAuxBrakeHold(
  v: VehicleProfile,
  items: CargoItem[],
  o: Opts,
  retard_kW: number | null,
  slopePct: number,
  mu: number,
  crr: number = DRIVE_DEFAULTS.crr,
  trainMass_kg?: number,
): AuxBrakeHold | null {
  if (retard_kW === null || !(retard_kW > 0)) return null;
  const flat = driveLoadAt(v, items, o, 0);
  if (!flat || flat.gross <= 0) return null;
  const m = trainMass_kg != null && trainMass_kg > 0 ? trainMass_kg : flat.gross;
  const th = Math.atan(slopePct / 100);
  const down = driveLoadAt(v, items, o, -th);
  const slopeForce_N = Math.max(0, m * G * (Math.sin(th) - crr * Math.cos(th)));
  if (!down) return { speed_kmh: null, gripLimited: true, driveGrip_N: null, slopeForce_N };
  const driveGrip_N = mu * down.drive * G;
  if (slopeForce_N <= 1e-9) return { speed_kmh: Infinity, gripLimited: false, driveGrip_N, slopeForce_N: 0 };
  if (driveGrip_N + 1e-6 < slopeForce_N) return { speed_kmh: null, gripLimited: true, driveGrip_N, slopeForce_N };
  return { speed_kmh: ((retard_kW * 1000) / slopeForce_N) * 3.6, gripLimited: false, driveGrip_N, slopeForce_N };
}

export interface DownhillThermal {
  /** Kontinuerligt bromseffektbehov utan luftmotstånd [kW] (konservativ övre gräns) */
  required_kW: number;
  /** Kontinuerligt bromseffektbehov med luftmotstånd avdraget [kW], null om frontarea saknas */
  requiredWithAero_kW: number | null;
  /** Effekt som hjälpbromsen täcker [kW] (begränsat av drivgreppet om driveGrip_N ges), null om hjälpbroms saknas */
  auxCovered_kW: number | null;
  /** Kvarvarande kontinuerlig värmeeffekt i färdbromsarna [kW], null om hjälpbroms saknas */
  serviceBrake_kW: number | null;
  /** Total värmeenergi i färdbromsarna över angiven backlängd [MJ], null om hjälpbroms saknas */
  serviceEnergy_MJ: number | null;
  /** true om hjälpbromsens bromskraft takas av drivaxelns grepp på väglaget */
  auxGripCapped: boolean;
}

/**
 * Kontinuerlig bromseffekt och termisk energi i färdbromsarna vid nedförsbacke med konstant fart:
 *   P_behov = max(0, m·g·(sin θ − C_rr·cos θ)·v)
 *   P_färdbroms = max(0, P_behov − min(P_hjälpbroms, F_drivgrepp·v))
 *   E_färdbroms = P_färdbroms · (sträcka / v)  [MJ]
 * Luftmotståndet dras bara av i det separata fältet `requiredWithAero_kW`; `serviceBrake_kW` räknas konservativt.
 */
export function downhillBrakePower(
  mass_kg: number,
  slopePct: number,
  speed_kmh: number,
  opts: {
    retard_kW?: number | null;
    driveGrip_N?: number | null;
    frontArea_m2?: number | null;
    distance_km?: number;
    crr?: number;
    rho?: number;
    cd?: number;
  } = {},
): DownhillThermal {
  const v = Math.max(0, speed_kmh / 3.6);
  const th = Math.atan(slopePct / 100);
  const crr = opts.crr ?? DRIVE_DEFAULTS.crr;
  const rho = opts.rho ?? ROAD_DEFAULTS.rho;
  const cd = opts.cd ?? ROAD_DEFAULTS.cd;
  const dist_m = (opts.distance_km ?? 6) * 1000;
  const fSlope = Math.max(0, mass_kg * G * (Math.sin(th) - crr * Math.cos(th)));
  const required_kW = (fSlope * v) / 1000;
  const requiredWithAero_kW =
    opts.frontArea_m2 != null && opts.frontArea_m2 > 0
      ? Math.max(0, required_kW - (0.5 * rho * cd * opts.frontArea_m2 * v * v * v) / 1000)
      : null;
  const retard = opts.retard_kW ?? null;
  if (retard === null || !(retard > 0)) {
    return { required_kW, requiredWithAero_kW, auxCovered_kW: null, serviceBrake_kW: null, serviceEnergy_MJ: null, auxGripCapped: false };
  }
  const gripCap_kW = opts.driveGrip_N != null ? (Math.max(0, opts.driveGrip_N) * v) / 1000 : Infinity;
  const auxGripCapped = gripCap_kW < retard - 1e-6 && gripCap_kW < required_kW - 1e-6;
  const auxMax_kW = Math.min(retard, gripCap_kW);
  const auxCovered_kW = Math.min(required_kW, auxMax_kW);
  const serviceBrake_kW = Math.max(0, required_kW - auxMax_kW);
  const time_s = v > 1e-6 ? dist_m / v : 0;
  const serviceEnergy_MJ = (serviceBrake_kW * time_s) / 1000;
  return { required_kW, requiredWithAero_kW, auxCovered_kW, serviceBrake_kW, serviceEnergy_MJ, auxGripCapped };
}

export interface UphillSpeed {
  /** Högsta jämviktsfart [km/h] i uppförsbacken (0 om bilen inte kan klättra på greppet) */
  speed_kmh: number;
  /** Vad som begränsar: motoreffekt, drivaxelns grepp, att en axel avlastas helt, eller fartspärren */
  limitedBy: 'power' | 'grip' | 'wheelLift' | 'limiter';
}

/**
 * Högsta jämviktsfart i uppförsbacke (slopePct > 0) där drivkraften min(η·P/v, μ_väg·N_driv(θ)·g) balanserar
 * tyngdkraftens komposant, rullmotståndet och luftmotståndet:
 *     min(η·P / v, μ_väg·N_driv(θ)·g) = m·g·(sin θ + C_rr·cos θ) + ½·ρ·C_d·A·v²
 * Motoreffekt P och frontarea A = bredd × höjd tas ur fordonsprofilen; saknas någon av dem returneras null
 * ("kan inte fastställas"). η, C_rr och C_d är uppskattade typvärden.
 */
export function uphillBalanceSpeed(
  v: VehicleProfile,
  items: CargoItem[],
  o: Opts,
  slopePct: number,
  mu: number,
  cfg: { eta?: number; crr?: number; rho?: number; cd?: number; maxSpeed_kmh?: number; trainMass_kg?: number } = {},
): UphillSpeed | null {
  const power_kW = v.powertrain?.power_kW ?? null;
  const w_mm = v.dimensions?.width_mm ?? null;
  const h_mm = v.dimensions?.height_mm ?? null;
  if (power_kW === null || !(power_kW > 0) || w_mm === null || h_mm === null || !(w_mm > 0) || !(h_mm > 0)) return null;
  const flat = driveLoadAt(v, items, o, 0);
  if (!flat || flat.gross <= 0) return null;
  const eta = cfg.eta ?? DRIVE_DEFAULTS.eta;
  const crr = cfg.crr ?? DRIVE_DEFAULTS.crr;
  const rho = cfg.rho ?? ROAD_DEFAULTS.rho;
  const cd = cfg.cd ?? ROAD_DEFAULTS.cd;
  const maxSpeed_kmh = cfg.maxSpeed_kmh ?? ROAD_DEFAULTS.speedLimiter_kmh;
  const m = cfg.trainMass_kg != null && cfg.trainMass_kg > 0 ? cfg.trainMass_kg : flat.gross;
  const th = Math.atan(slopePct / 100);
  const up = driveLoadAt(v, items, o, th);
  if (!up) return { speed_kmh: 0, limitedBy: 'wheelLift' };
  const fBase = m * G * (Math.sin(th) + crr * Math.cos(th));
  const fGrip = mu * up.drive * G;
  if (fGrip < fBase) return { speed_kmh: 0, limitedBy: 'grip' };
  const area = (w_mm / 1000) * (h_mm / 1000);
  const kAero = 0.5 * rho * cd * area;
  const pWheel = eta * power_kW * 1000;
  const vCap = maxSpeed_kmh / 3.6;
  const net = (vel: number) => Math.min(pWheel / Math.max(vel, 1e-9), fGrip) - (fBase + kAero * vel * vel);
  if (net(vCap) >= 0) return { speed_kmh: maxSpeed_kmh, limitedBy: 'limiter' };
  let lo = 0;
  let hi = vCap;
  for (let k = 0; k < 50; k++) {
    const mid = (lo + hi) / 2;
    if (net(mid) >= 0) lo = mid;
    else hi = mid;
  }
  const limitedBy = fGrip < pWheel / Math.max(lo, 1e-9) - 1e-3 ? 'grip' : 'power';
  return { speed_kmh: lo * 3.6, limitedBy };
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
  // Normalisera bromsandelarna över de axlar som faktiskt ligger i marken (om t.ex. stödaxeln är lyft)
  const activeShareSum = base.axles.filter((x) => !x.lifted).reduce((s, x) => s + Math.max(0, shares[x.id] ?? 0), 0);
  if (!(activeShareSum > 1e-9)) return null;
  // Marginal per axel vid retardationen a: μ·g·N_i(a) − s_i·m·a (N_i ur fysikmotorn, inte linjär för boggin)
  const margins = (a: number): { id: string; r: number }[] | null => {
    const an = analyze(v, items, { ...o, samples: 0, shareBands: false, quasiStatic: { gradeRad: 0, ax: -a, ay: 0 } });
    if (!an.ok) return null;
    return an.axles
      .filter((x) => !x.lifted && (shares[x.id] ?? 0) > 0)
      .map((x) => ({ id: x.id, r: mu * G * x.load - ((shares[x.id] ?? 0) / activeShareSum) * m * a }));
  };
  const worst = (a: number) => {
    const ms = margins(a);
    return ms && ms.length ? ms.reduce((p, q) => (q.r < p.r ? q : p)) : null;
  };
  // Summan av andelarna är 1, så någon axel låser senast vid a = μ·g
  const at0 = worst(0);
  if (!at0) return null;
  let lo = 0;
  let hi = mu * G * 1.0001;
  const top = worst(hi);
  if (top && top.r >= 0) return { decel: hi, axle: top.id };
  let lastFailAxle = top?.id ?? at0.id;
  for (let k = 0; k < 40; k++) {
    const mid = (lo + hi) / 2;
    const w = worst(mid);
    if (w && w.r >= 0) lo = mid;
    else {
      hi = mid;
      if (w) lastFailAxle = w.id;
    }
  }
  return { decel: lo, axle: worst(hi)?.id ?? lastFailAxle };
}

export interface CruiseEnergyBudget {
  speed_kmh: number;
  slopePct: number;
  /** Rullmotstånd C_rr·m·g·cos θ [N] */
  rollingForce_N: number;
  /** Luftmotstånd ½·ρ·C_d·A·v² [N] */
  aeroForce_N: number;
  /** Lutningsmotstånd m·g·sin θ [N] (negativt i nedförsbacke) */
  gradeForce_N: number;
  /** Erforderlig dragkraft på drivhjulen max(0, F_rull + F_luft + F_backe) [N] */
  tractiveForce_N: number;
  /** Effekt på drivhjulen [kW] */
  wheelPower_kW: number;
  /** Erforderlig motoreffekt (wheelPower_kW / η) [kW] */
  enginePower_kW: number;
  /** Utnyttjad andel av registrerad motoreffekt (0–1+), null om motoreffekt saknas */
  engineLoadShare: number | null;
  /** Mekaniskt transportarbete på hjulen per mil (10 km) [MJ] */
  wheelEnergy_MJPer10km: number;
  /** Mekaniskt transportarbete på hjulen per mil (10 km) [kWh] */
  wheelEnergy_kWhPer10km: number;
  /** Luftmotståndets andel av totalt motstånd på plan/uppförs väg (0–1), null om tractiveForce_N = 0 eller nedför */
  aeroShare: number | null;
}

/**
 * Mekaniskt dragkrafts-, effekt- och transportarbetesbehov vid jämn fart [km/h] och lutning [%] (positiv = uppför).
 * Använder fordonets yttermått (bredd × höjd) för frontarean; saknas yttermått returneras null ("kan inte fastställas").
 * C_rr, C_d och η är uppskattade typvärden; ingen motorspecifik bränsle-/gasförbrukning antas.
 */
export function cruiseEnergyBudget(
  v: VehicleProfile,
  mass_kg: number,
  speed_kmh: number,
  slopePct = 0,
  cfg: { eta?: number; crr?: number; rho?: number; cd?: number } = {},
): CruiseEnergyBudget | null {
  const w_mm = v.dimensions?.width_mm ?? null;
  const h_mm = v.dimensions?.height_mm ?? null;
  if (w_mm === null || h_mm === null || !(w_mm > 0) || !(h_mm > 0) || !(mass_kg > 0) || speed_kmh < 0) return null;
  const eta = cfg.eta ?? DRIVE_DEFAULTS.eta;
  const crr = cfg.crr ?? DRIVE_DEFAULTS.crr;
  const rho = cfg.rho ?? ROAD_DEFAULTS.rho;
  const cd = cfg.cd ?? ROAD_DEFAULTS.cd;
  const vel = speed_kmh / 3.6;
  const th = Math.atan(slopePct / 100);
  const area_m2 = (w_mm / 1000) * (h_mm / 1000);
  const rollingForce_N = crr * mass_kg * G * Math.cos(th);
  const aeroForce_N = 0.5 * rho * cd * area_m2 * vel * vel;
  const gradeForce_N = mass_kg * G * Math.sin(th);
  const tractiveForce_N = Math.max(0, rollingForce_N + aeroForce_N + gradeForce_N);
  const wheelPower_kW = (tractiveForce_N * vel) / 1000;
  const enginePower_kW = eta > 0 ? wheelPower_kW / eta : wheelPower_kW;
  const pMax = v.powertrain?.power_kW ?? null;
  const engineLoadShare = pMax !== null && pMax > 0 ? enginePower_kW / pMax : null;
  const wheelEnergy_MJPer10km = (tractiveForce_N * 10000) / 1e6;
  const wheelEnergy_kWhPer10km = wheelEnergy_MJPer10km / 3.6;
  const aeroShare = tractiveForce_N > 1e-9 && gradeForce_N >= -1e-9 ? aeroForce_N / tractiveForce_N : null;
  return {
    speed_kmh,
    slopePct,
    rollingForce_N,
    aeroForce_N,
    gradeForce_N,
    tractiveForce_N,
    wheelPower_kW,
    enginePower_kW,
    engineLoadShare,
    wheelEnergy_MJPer10km,
    wheelEnergy_kWhPer10km,
    aeroShare,
  };
}

export interface RoadWearEsal {
  /** Referensaxel [kg] (standard 10 000 kg = 10 ton) */
  refAxle_kg: number;
  /** Fjärdepotensbidrag (N_i / N_ref)^4 per aktiv axel */
  perAxle: { id: string; load_kg: number; esal: number }[];
  /** Summa ekvivalenta standardaxlar Σ (N_i / N_ref)^4 */
  totalEsal: number;
  /** Axeln med störst vägslitagebidrag */
  dominantAxle: string | null;
}

/**
 * Relativt vägslitage enligt fjärdepotensregeln ur AASHO Road Test: E = Σ (N_i / N_ref)^4 med 10-tons referensaxel.
 * Illustrativ vägteknisk tumregel som visar varför boggi- och stödaxlar skonar vägen jämfört med högt enkelaxeltryck;
 * ingår inte i någon laglighetsbedömning.
 */
export function roadWearEsal(
  axles: { id: string; load_kg: number; lifted?: boolean }[],
  refAxle_kg = 10000,
): RoadWearEsal {
  const ref = Math.max(1, refAxle_kg);
  const perAxle = axles
    .filter((a) => !a.lifted)
    .map((a) => {
      const load_kg = Math.max(0, a.load_kg);
      const r = load_kg / ref;
      return { id: a.id, load_kg, esal: r * r * r * r };
    });
  const totalEsal = perAxle.reduce((s, a) => s + a.esal, 0);
  const dominantAxle = perAxle.length ? perAxle.reduce((m, a) => (a.esal > m.esal ? a : m)).id : null;
  return { refAxle_kg: ref, perAxle, totalEsal, dominantAxle };
}
