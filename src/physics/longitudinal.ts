/**
 * Längsgående fordonsdynamik för körning på gården (spelets körning till vågen).
 *
 * Drivkraft  F = min(η·P / v, μ·N_driv)            (effekt- respektive friktionsbegränsad)
 * Motstånd   F_r = C_rr · m · g                      (rullmotstånd; luftmotstånd försumbart < 30 km/h)
 * Acceleration a = min(a_komfort, (F − F_r) / m)
 * Inbromsning med konstant retardation b till stillastående exakt vid målet.
 *
 * Effekt P och massor kommer ur fordonsprofilen/analysen. η, μ och C_rr är UPPSKATTADE typvärden
 * (se DRIVE_DEFAULTS) och används bara för animationen – aldrig för laglighetsbedömningen.
 */
import { G } from './units';

export const DRIVE_DEFAULTS = {
  /** Drivlinans verkningsgrad (uppskattad) */
  eta: 0.9,
  /** Friktionstal däck–torr asfalt (uppskattat) */
  mu: 0.8,
  /** Rullmotståndskoefficient lastbilsdäck (uppskattad) */
  crr: 0.007,
  /** Bekväm acceleration på gården [m/s²] */
  aComfort: 1.0,
  /** Högsta fart på gården [m/s] (≈ 18 km/h) */
  vMax: 5,
  /** Inbromsning [m/s²] */
  brake: 1.8,
  /** Effekt om profilen saknar uppgift [kW] (uppskattad) */
  powerFallback_kW: 300,
} as const;

export interface DriveParams {
  mass_kg: number;
  power_kW: number;
  /** Normalkraft på drivande axlar [kg] */
  driveLoad_kg: number;
  eta?: number;
  mu?: number;
  crr?: number;
  aComfort?: number;
  vMax?: number;
  brake?: number;
}

const p = (d: DriveParams) => ({ ...DRIVE_DEFAULTS, ...d });

/** Friktionsbegränsad drivkraft [N] */
export const tractionLimitN = (d: DriveParams) => p(d).mu * d.driveLoad_kg * G;

/** Möjlig acceleration [m/s²] vid farten v (utan komforttak). */
export function availableAccel(v: number, d: DriveParams): number {
  const q = p(d);
  const powerForce = (q.eta * q.power_kW * 1000) / Math.max(v, 0.5);
  const drive = Math.min(powerForce, tractionLimitN(d));
  return (drive - q.crr * d.mass_kg * G) / d.mass_kg;
}

export interface MotionSample {
  t: number;
  x: number;
  v: number;
  a: number;
}

/**
 * Rörelse från stillastående över sträckan `distance` [m] till stillastående. Integreras med steget dt.
 * Inbromsningen börjar när bromssträckan v²/(2b) når kvarvarande sträcka; sista steget justeras så att
 * fordonet stannar exakt vid målet.
 */
export function motionProfile(distance: number, d: DriveParams, dt = 0.02): MotionSample[] {
  const q = p(d);
  const out: MotionSample[] = [{ t: 0, x: 0, v: 0, a: 0 }];
  if (distance <= 0) return out;
  let t = 0;
  let x = 0;
  let v = 0;
  for (let k = 0; k < 100000; k++) {
    const rest = distance - x;
    let a: number;
    if (v * v / (2 * q.brake) >= rest - 1e-9 && v > 0) a = -q.brake;
    else a = Math.max(0, Math.min(q.aComfort, availableAccel(v, d)));
    if (v >= q.vMax && a > 0) a = 0;
    let nv = Math.min(q.vMax, Math.max(0, v + a * dt));
    let nx = x + ((v + nv) / 2) * dt;
    t += dt;
    if (nx >= distance || (a < 0 && nv === 0)) {
      nx = distance;
      nv = 0;
      out.push({ t, x: nx, v: nv, a });
      break;
    }
    x = nx;
    v = nv;
    out.push({ t, x, v, a });
  }
  return out;
}

/** Läge vid tiden t (linjär interpolation i profilen). */
export function sampleAt(profile: MotionSample[], t: number): MotionSample {
  if (t <= 0) return profile[0]!;
  const last = profile[profile.length - 1]!;
  if (t >= last.t) return last;
  let lo = 0;
  let hi = profile.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (profile[mid]!.t <= t) lo = mid;
    else hi = mid;
  }
  const a = profile[lo]!;
  const b = profile[hi]!;
  const f = (t - a.t) / (b.t - a.t);
  return { t, x: a.x + (b.x - a.x) * f, v: a.v + (b.v - a.v) * f, a: b.a };
}
