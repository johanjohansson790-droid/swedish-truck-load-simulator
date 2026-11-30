/**
 * Vätskeskvalp i delvis fyllda tankar / IBC-behållare (Housners ekvivalenta pendelmodell & fri-yta-effekt).
 *
 * En delvis fylld vätsketank (t.ex. 60 % fylld 1 000 l IBC utan skvalpskott) ger två mekaniska effekter på
 * fordonets stabilitet:
 *  1. Statisk/kvasistatisk fri-yta-effekt (Free-Surface Effect): vätskeytans lutning i kurva flyttar vätskans
 *     tyngdpunkt utåt, vilket motsvarar en virtuell tyngdpunktshöjning Δz_fs = B_t² / (12·h_f) för vätskan.
 *     På hela fordonet ger det ett bidrag Δz_ekipage = Σ (m_liq · Δz_fs) / M_tot.
 *  2. Dynamisk 1:a skvalpmod (Housner 1963 / NASA SP-106): en konvektiv delmassa m_1 svänger med egenfrekvens
 *       ω_1 = √((π·g / B_t) · tanh(π·h_f / B_t))
 *     och låg vätskedämpning (ζ ≈ 0,06). För en 1 000 l IBC (B_t ≈ 0,96 m, 60 % fylld) ligger f_1 runt 0,88 Hz –
 *     nära lastbilens egen krängningsfrekvens – och skickar en fördröjd skvalpkraft tillbaka in i chassit!
 *
 * Vid ≥ 98 % fyllnad eller ≤ 5 % fyllnad finns ingen verksam fri skvalpyta (m_1 → 0, Δz_fs → 0).
 */
import { footprint, type CargoItem } from '../cargo/types';
import { G } from './units';

export const SLOSH_MODEL = {
  /** Standard egenvikt för 1 000 l IBC-bur + pall [kg] */
  ibcTare_kg: 60,
  /** Väggtjocklek + burmarginal som dras från yttermåttet för inre tankmått [m] */
  wallInset_m: 0.04,
  /** Pallhöjd under själva tanken [m] */
  palletBase_m: 0.16,
  /** Låg viskös vätskedämpning i slät plast-IBC utan skvalpskott (vatten/kemikalier) */
  dampingRatio: 0.06,
  source: 'Housner (1963) / NASA SP-106 mekanisk skvalpmodell för rektangulär tank med fri yta',
} as const;

export interface TankSloshParams {
  id: string;
  /** Vätskemassa [kg] (exkl. bur/pall) */
  liquidMass_kg: number;
  /** Fyllnadsgrad (0–1) */
  fill: number;
  /** Inre tanklängd (längs u) och tankbredd (längs v) [m] */
  innerL_m: number;
  innerB_m: number;
  /** Vätskedjup h_f [m] */
  depth_m: number;
  /** Konvektiv (skvalpande) delmassa i sidled m_1y och längsled m_1x [kg] */
  m1y_kg: number;
  m1x_kg: number;
  /** Egenfrekvens [rad/s] och [Hz] i sidled resp. längsled */
  omegaY_rad: number;
  omegaX_rad: number;
  freqY_Hz: number;
  /** Max fysisk tyngdpunktsförskjutning för konvektiv massa i sidled resp. längsled [m] */
  maxDispY_m: number;
  maxDispX_m: number;
  /** Statisk/kvasistatisk virtuell tyngdpunktshöjning för denna tank Δz_fs = B_t²/(12·h_f) [m] */
  freeSurfaceRiseY_m: number;
  /** Höjd över krängaxeln där skvalpkraften angriper [m] */
  armAboveRollAxis_m: number;
}

export interface SloshSummary {
  /** Antal lastade kollin med fri skvalpande vätskeyta */
  tankCount: number;
  /** Total vätskemassa [kg] och sammanlagd skvalpande (konvektiv) delmassa i sidled [kg] */
  totalLiquid_kg: number;
  totalSloshMassY_kg: number;
  /** Ekipagets virtuella tyngdpunktshöjning p.g.a. fri vätskeyta [m] */
  virtualCogRise_m: number;
  /** Lägsta (mest kritiska) skvalpegenfrekvensen i sidled [Hz], null om inga vätsketankar finns */
  lowestFreqY_Hz: number | null;
  tanks: TankSloshParams[];
}

/** Takfaktor: när fyllnadsgraden närmar sig 100 % begränsar tanktaket den fria ytan mjukt till 0 vid ≥ 98 %. */
function freeSurfaceFactor(fill: number): number {
  if (fill <= 0.05 || fill >= 0.98) return 0;
  const lowRamp = Math.min(1, (fill - 0.05) / 0.1);
  const highRamp = Math.min(1, (0.98 - fill) / 0.18);
  return Math.max(0, Math.min(lowRamp, highRamp));
}

/** Beräkna Housner-skvalpparametrar för ett enskilt vätskekolli (null om inte skvalpande vätska). */
export function tankSloshParams(
  it: CargoItem,
  floorHeight_m = 1.2,
  rollAxisHeight_m = 0.72,
): TankSloshParams | null {
  if (!it.loaded || it.liquidFill == null) return null;
  const fill = Math.max(0, Math.min(1, it.liquidFill));
  const fsFac = freeSurfaceFactor(fill);
  const liquidMass_kg = Math.max(0, it.mass - (it.kind === 'IBC' ? SLOSH_MODEL.ibcTare_kg : 0));
  if (liquidMass_kg <= 1 || fsFac <= 1e-6) return null;

  const f = footprint(it);
  const innerL_m = Math.max(0.2, f.u1 - f.u0 - SLOSH_MODEL.wallInset_m);
  const innerB_m = Math.max(0.2, f.v1 - f.v0 - SLOSH_MODEL.wallInset_m);
  const tankH = Math.max(0.25, it.height - SLOSH_MODEL.palletBase_m);
  const depth_m = Math.max(0.05, fill * tankH);

  // Housner (1963) 1:a slosh-mod för rektangulär tank
  const thY = Math.tanh((Math.PI * depth_m) / innerB_m);
  const thX = Math.tanh((Math.PI * depth_m) / innerL_m);
  const omegaY_rad = Math.sqrt(((Math.PI * G) / innerB_m) * thY);
  const omegaX_rad = Math.sqrt(((Math.PI * G) / innerL_m) * thX);

  const coeff = 8 / Math.PI ** 3; // ≈ 0,25801
  const ratioY = Math.min(0.83, coeff * (innerB_m / depth_m) * thY) * fsFac;
  const ratioX = Math.min(0.83, coeff * (innerL_m / depth_m) * thX) * fsFac;

  const m1y_kg = liquidMass_kg * ratioY;
  const m1x_kg = liquidMass_kg * ratioX;
  const freeSurfaceRiseY_m = ((innerB_m * innerB_m) / (12 * depth_m)) * fsFac;
  // Maximal horisontell tyngdpunktsförskjutning för vätskan innan ytan når tankvägg/tak
  const maxDispY_m = innerB_m * 0.24 * fsFac;
  const maxDispX_m = innerL_m * 0.24 * fsFac;
  // Konvektiv massa angriper ca vid 65 % av vätskedjupet över tankbotten
  const armAboveRollAxis_m = Math.max(0.25, floorHeight_m + it.w + SLOSH_MODEL.palletBase_m + 0.65 * depth_m - rollAxisHeight_m);

  return {
    id: it.id,
    liquidMass_kg,
    fill,
    innerL_m,
    innerB_m,
    depth_m,
    m1y_kg,
    m1x_kg,
    omegaY_rad,
    omegaX_rad,
    freqY_Hz: omegaY_rad / (2 * Math.PI),
    maxDispY_m,
    maxDispX_m,
    freeSurfaceRiseY_m,
    armAboveRollAxis_m,
  };
}

/** Sammanställning av vätskeskvalp och fri-yta-effekt för hela fordonet (för Dynamikfliken och uppdrag). */
export function analyzeSlosh(
  items: CargoItem[],
  totalVehicleMass_kg: number,
  floorHeight_m = 1.2,
  rollAxisHeight_m = 0.72,
): SloshSummary {
  const tanks: TankSloshParams[] = [];
  for (const it of items) {
    const p = tankSloshParams(it, floorHeight_m, rollAxisHeight_m);
    if (p) tanks.push(p);
  }
  const totalLiquid_kg = tanks.reduce((s, t) => s + t.liquidMass_kg, 0);
  const totalSloshMassY_kg = tanks.reduce((s, t) => s + t.m1y_kg, 0);
  const virtualCogRise_m =
    totalVehicleMass_kg > 1
      ? tanks.reduce((s, t) => s + t.liquidMass_kg * t.freeSurfaceRiseY_m, 0) / totalVehicleMass_kg
      : 0;
  const lowestFreqY_Hz = tanks.length ? Math.min(...tanks.map((t) => t.freqY_Hz)) : null;
  return { tankCount: tanks.length, totalLiquid_kg, totalSloshMassY_kg, virtualCogRise_m, lowestFreqY_Hz, tanks };
}

export interface TankSloshState {
  params: TankSloshParams;
  /** Konvektiv förskjutning i sidled (+ = mot höger vägg +v) och längsled (+ = bakåt +u) [m] */
  qy: number;
  vqy: number;
  qx: number;
  vqx: number;
  /** Visuell lutningsvinkel på vätskeytan i sidled [rad] (>0 = högre på höger vägg) */
  surfaceTiltY_rad: number;
  /** Visuell lutningsvinkel i längsled [rad] (>0 = högre bak) */
  surfaceTiltX_rad: number;
}

export interface SloshSystemState {
  tanks: TankSloshState[];
  totalVehicleMass_kg: number;
  /** Dynamisk tyngdpunktsförflyttning från allt skvalp: +x bakåt, +y vänster [m] */
  cogShiftX_m: number;
  cogShiftY_m: number;
  /** Samlat krängningsmoment på karossen från skvalpande vätska [Nm] (>0 = kränger åt höger) */
  rollTorque_Nm: number;
  /** Samlat nigningsmoment på karossen från skvalpande vätska [Nm] (>0 = nos dyker framåt) */
  pitchTorque_Nm: number;
  /** Högsta relativa skvalpintensitet 0–1 (för HUD-varning) */
  peakIntensity: number;
}

export function initSloshSystem(
  items: CargoItem[],
  totalVehicleMass_kg: number,
  floorHeight_m = 1.2,
  rollAxisHeight_m = 0.72,
): SloshSystemState {
  const sum = analyzeSlosh(items, totalVehicleMass_kg, floorHeight_m, rollAxisHeight_m);
  return {
    tanks: sum.tanks.map((params) => ({
      params,
      qy: 0,
      vqy: 0,
      qx: 0,
      vqx: 0,
      surfaceTiltY_rad: 0,
      surfaceTiltX_rad: 0,
    })),
    totalVehicleMass_kg: Math.max(1, totalVehicleMass_kg),
    cogShiftX_m: 0,
    cogShiftY_m: 0,
    rollTorque_Nm: 0,
    pitchTorque_Nm: 0,
    peakIntensity: 0,
  };
}

/**
 * Stega Housners skvalposcillatorer ett tidssteg `dt`.
 * Matar tillbaka både skvalpande tyngdpunktsförskjutning (cogShiftX_m, cogShiftY_m) och direkt väggmoment
 * (rollTorque_Nm, pitchTorque_Nm) in i 4-DOF-fordonsmodellen!
 */
export function stepSloshSystem(
  prev: SloshSystemState,
  motion: { ax: number; ay: number; rollRad: number; pitchRad: number },
  dt: number,
): SloshSystemState {
  if (prev.tanks.length === 0 || dt <= 0) return prev;
  const avDrive = motion.ay * Math.cos(motion.rollRad) + G * Math.sin(motion.rollRad);
  const auDrive = motion.ax - G * Math.sin(motion.pitchRad);
  const zeta = SLOSH_MODEL.dampingRatio;

  let sumMx = 0;
  let sumMy = 0;
  let rollTorque_Nm = 0;
  let pitchTorque_Nm = 0;
  let peakIntensity = 0;

  const tanks = prev.tanks.map((ts) => {
    const p = ts.params;
    // Sidled: q̈_y + 2ζω q̇_y + ω² q_y = a_v,drive
    const accY = avDrive - 2 * zeta * p.omegaY_rad * ts.vqy - p.omegaY_rad * p.omegaY_rad * ts.qy;
    let vqy = ts.vqy + accY * dt;
    let qy = ts.qy + vqy * dt;
    if (qy > p.maxDispY_m) {
      qy = p.maxDispY_m;
      if (vqy > 0) vqy *= -0.15;
    } else if (qy < -p.maxDispY_m) {
      qy = -p.maxDispY_m;
      if (vqy < 0) vqy *= -0.15;
    }

    // Längsled: q̈_x + 2ζω q̇_x + ω² q_x = a_u,drive
    const accX = auDrive - 2 * zeta * p.omegaX_rad * ts.vqx - p.omegaX_rad * p.omegaX_rad * ts.qx;
    let vqx = ts.vqx + accX * dt;
    let qx = ts.qx + vqx * dt;
    if (qx > p.maxDispX_m) {
      qx = p.maxDispX_m;
      if (vqx > 0) vqx *= -0.15;
    } else if (qx < -p.maxDispX_m) {
      qx = -p.maxDispX_m;
      if (vqx < 0) vqx *= -0.15;
    }

    // Dynamisk skvalpkraft som överförs till tankväggen (utöver den stela massans tröghetskraft).
    // När vätskan trycks stumt mot tankväggen (q = ±maxDisp i samma riktning som a_drive) återgår den till stel kraft (överskott = 0).
    const pinnedY =
      (qy >= p.maxDispY_m - 1e-6 && avDrive > 0 && Math.abs(vqy) < 0.05) ||
      (qy <= -p.maxDispY_m + 1e-6 && avDrive < 0 && Math.abs(vqy) < 0.05);
    const pinnedX =
      (qx >= p.maxDispX_m - 1e-6 && auDrive > 0 && Math.abs(vqx) < 0.05) ||
      (qx <= -p.maxDispX_m + 1e-6 && auDrive < 0 && Math.abs(vqx) < 0.05);
    const fWallY = pinnedY ? 0 : p.m1y_kg * (p.omegaY_rad * p.omegaY_rad * qy + 2 * zeta * p.omegaY_rad * vqy - avDrive);
    const fWallX = pinnedX ? 0 : p.m1x_kg * (p.omegaX_rad * p.omegaX_rad * qx + 2 * zeta * p.omegaX_rad * vqx - auDrive);

    rollTorque_Nm += fWallY * p.armAboveRollAxis_m;
    pitchTorque_Nm -= fWallX * p.armAboveRollAxis_m;
    sumMx += p.m1x_kg * qx;
    sumMy += p.m1y_kg * qy;

    const inten = Math.max(
      p.maxDispY_m > 1e-4 ? Math.abs(qy) / p.maxDispY_m : 0,
      p.maxDispX_m > 1e-4 ? Math.abs(qx) / p.maxDispX_m : 0,
    );
    if (inten > peakIntensity) peakIntensity = inten;

    // Synlig vinkel för den blå vätskeytan i 3D-tanken
    const surfaceTiltY_rad = Math.atan2(qy * 2.4, p.innerB_m);
    const surfaceTiltX_rad = Math.atan2(qx * 2.4, p.innerL_m);

    return { params: p, qy, vqy, qx, vqx, surfaceTiltY_rad, surfaceTiltX_rad };
  });

  return {
    tanks,
    totalVehicleMass_kg: prev.totalVehicleMass_kg,
    cogShiftX_m: sumMx === 0 ? 0 : sumMx / prev.totalVehicleMass_kg,
    // +v (höger) är −y i fordonskoordinater
    cogShiftY_m: sumMy === 0 ? 0 : -sumMy / prev.totalVehicleMass_kg,
    rollTorque_Nm,
    pitchTorque_Nm,
    peakIntensity,
  };
}
