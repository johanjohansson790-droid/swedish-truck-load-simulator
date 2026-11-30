/**
 * Aerodynamisk sidvinds- och vindbymodell för höga skåplastbilar och släpkärrar.
 *
 * En 4 m hög skåpbil har ~32–38 m² sidoyta (och med 2-axlig skåpkärra över 60 m²!). Vid kraftig sidvind
 * på broar och öppna fält uppstår tre fysikaliska effekter:
 *  1. Sidokraft på karossen:
 *       F_y,vind = ½ · ρ · C_s(ψ_rel) · A_sida · V_rel²
 *     där V_rel är den vektoriella relativa vindhastigheten mellan vägvind och fartvind och ψ_rel är
 *     infallsvinkeln. För skåpkaross växer sidokraftskoefficienten C_s med sin(ψ_rel) upp mot ~1,25 vid rak sidvind.
 *  2. Direkt krängningsmoment kring krängaxeln:
 *       M_φ,vind = −F_y,vind · (z_cp − z_r)
 *     (OBS tecken: F_y,vind > 0 trycker bilen åt vänster +y, vilket lutar överdelen åt vänster → negativt φ i drive.ts!)
 *  3. Aerodynamiskt girmoment kring fordonets tyngdpunkt:
 *       M_z,vind = F_y,vind · (x_G − x_cp)
 *     (När x_cp ligger bakom tyngdpunkten x_G vrider en vindstöt från höger (+F_y åt vänster) bakändan åt vänster → nosen
 *      lovar upp mot vinden, s.k. weathercocking; ligger tyngdpunkten långt bak sker det omvända!)
 */
import { G } from './units';

export type WindPresetId = 'calm' | 'gale' | 'storm';

export interface WindPreset {
  id: WindPresetId;
  label: string;
  short: string;
  /** Medelvindhastighet [m/s] (tvärs huvudbanan i världens +Z-riktning, dvs. från höger mot vänster vid kurs 0) */
  meanSpeed_ms: number;
  /** Amplitud för turbulenta vindbyar [m/s] */
  gustAmp_ms: number;
  /** Vindriktning i världen [rad] (π/2 = blåser mot +Z, dvs. ren sidvind från höger vid heading = 0) */
  worldDir_rad: number;
}

export const WIND_MODEL = {
  rho: 1.22,
  /** Sidokraftskoefficient för rektangulärt skåp vid 90° sidvind (Hucho / SAE J1252 tunga skåpbilar) */
  cs90: 1.22,
  source: 'Aerodynamisk tvärkraftsmodell för skåplastbil (SAE J1252 / Hucho, uppskattade koefficienter)',
} as const;

export const WIND_PRESETS: Record<WindPresetId, WindPreset> = {
  calm: { id: 'calm', label: 'Lugnt (0 m/s)', short: 'Vind 0', meanSpeed_ms: 0, gustAmp_ms: 0, worldDir_rad: Math.PI / 2 },
  gale: { id: 'gale', label: 'Frisk kuling (14 m/s + byar)', short: 'Vind 14', meanSpeed_ms: 14, gustAmp_ms: 4.5, worldDir_rad: Math.PI / 2 },
  storm: { id: 'storm', label: 'Stormbyar på bro (21 m/s)', short: 'Storm 21', meanSpeed_ms: 21, gustAmp_ms: 7.0, worldDir_rad: Math.PI / 2 },
};

export interface BodyAeroGeom {
  /** Total sidoyta [m²] (längd × höjd) */
  sideArea_m2: number;
  /** Tryckcentrumets längsläge bakom A1 (eller kopplingsögla för släp) [m] */
  cpX_m: number;
  /** Tryckcentrumets höjd över mark [m] */
  cpZ_m: number;
}

export interface WindForceResult {
  /** Momentan vindstyrka i världen [m/s] */
  windSpeed_ms: number;
  /** Sidokraft i fordonets lokala +y-riktning (åt vänster) [N] */
  latForce_N: number;
  /** Motvindskomponent längs framåtriktningen (+ = skjuter framåt, − = bromsande motvind) [N] */
  longForce_N: number;
  /** Krängningsmoment i drive.ts teckenkonvention (>0 = kränger åt höger, <0 = åt vänster) [Nm] */
  rollTorque_Nm: number;
  /** Girmoment kring tyngdpunkten (>0 = vrider nosen åt vänster) [Nm] */
  yawTorque_Nm: number;
}

/** Deterministisk, mjuk överlagring av två oharmoniska frekvenser (ger naturtrogna vindbyar utan slumpbrus). */
export function gustAtTime(mean_ms: number, gustAmp_ms: number, time_s: number): number {
  if (mean_ms <= 0 && gustAmp_ms <= 0) return 0;
  const wave = 0.62 * Math.sin(time_s * 1.15) + 0.38 * Math.sin(time_s * 2.73 + 1.1);
  return Math.max(0, mean_ms + gustAmp_ms * wave);
}

/**
 * Beräkna aerodynamiska vindkrafter och moment på en fordonskropp i rörelse.
 * - heading: kroppens kurs i världen [rad] (vid heading = 0 pekar framåt mot −X och vänster mot +Z)
 * - vForward: kroppens framåtfart [m/s]
 * - cogX_m: tyngdpunktens längsläge i samma referens som cpX_m [m]
 * - rollAxisZ_m: krängaxelns höjd över mark [m]
 */
export function computeWindForces(
  windSpeed_ms: number,
  windWorldDir_rad: number,
  heading: number,
  vForward: number,
  geom: BodyAeroGeom,
  cogX_m: number,
  rollAxisZ_m: number,
): WindForceResult {
  if (windSpeed_ms <= 1e-3 || geom.sideArea_m2 <= 0) {
    return { windSpeed_ms: 0, latForce_N: 0, longForce_N: 0, rollTorque_Nm: 0, yawTorque_Nm: 0 };
  }
  // Världsvektor för vinden: dir = 0 → (−1, 0), dir = π/2 → (0, +1) (samma konvention som forwardVector!)
  const wx = -Math.cos(windWorldDir_rad) * windSpeed_ms;
  const wz = Math.sin(windWorldDir_rad) * windSpeed_ms;

  // Fordonets enhetsvektorer: framåt f = (−cos h, sin h), vänster l = (sin h, cos h)
  const fx = -Math.cos(heading);
  const fz = Math.sin(heading);
  const lx = Math.sin(heading);
  const lz = Math.cos(heading);

  // Relativ luftflödeshastighet sedd från fordonet (luftens rörelse minus fordonets framåtrörelse; fartvindens rena
  // rakt-fram-motstånd räknas redan i drive.ts, så vi tar bara tvärkomponenten + eventuell med-/motvind från själva vinden)
  const vAirLat = wx * lx + wz * lz;
  const vAirLongOnly = wx * fx + wz * fz;
  const vAirRelLong = vAirLongOnly - vForward;
  const vRelSq = vAirRelLong * vAirRelLong + vAirLat * vAirLat;
  if (vRelSq < 1e-4) {
    return { windSpeed_ms, latForce_N: 0, longForce_N: 0, rollTorque_Nm: 0, yawTorque_Nm: 0 };
  }

  const vRel = Math.sqrt(vRelSq);
  const sinBeta = vAirLat / vRel; // sidvindsandel (−1..+1)
  // Koefficient för skåp: C_s(β) ≈ C_s90 · sin(β) · (0,75 + 0,25·|sin β|)
  const cs = WIND_MODEL.cs90 * sinBeta * (0.75 + 0.25 * Math.abs(sinBeta));
  const latForce_N = 0.5 * WIND_MODEL.rho * geom.sideArea_m2 * vRelSq * cs;

  // Extrakraft längs färdriktningen från verklig med-/motvind: Δ(v_rel|v_rel|) = v_rel|v_rel| + v_f|v_f| (0 vid ren sidvind)
  const frontShare = 0.28; // frontyta ≈ 28 % av skåpets sidoyta
  const deltaV2 = vAirRelLong * Math.abs(vAirRelLong) + vForward * Math.abs(vForward);
  const longForce_N = 0.5 * WIND_MODEL.rho * (geom.sideArea_m2 * frontShare) * 0.6 * deltaV2;

  // +latForce_N (åt vänster +y) lutar överdelen åt vänster → negativt rollTorque_Nm i drive.ts (+roll = lutning åt höger)
  const armZ = Math.max(0.1, geom.cpZ_m - rollAxisZ_m);
  const rollTorque_Nm = -latForce_N * armZ;

  // Positivt cpX_m är BAKOM referensen (A1): om tryckcentrum ligger bakom TP (cpX > cogX), ger +latForce (åt vänster)
  // ett negativt girmoment som vrider bakändan åt vänster och nosen åt höger (upp mot en vind från höger!)
  const yawTorque_Nm = -latForce_N * (geom.cpX_m - cogX_m);

  return { windSpeed_ms, latForce_N, longForce_N, rollTorque_Nm, yawTorque_Nm };
}

export interface CrosswindSummary {
  sideArea_m2: number;
  /** Sidokraft vid 80 km/h och 15 m/s resp. 22 m/s rak sidvind [kN] */
  force15_kN: number;
  force22_kN: number;
  /** Minskning av tillgänglig sidoaccelerationsmarginal i läkurva [g] vid 22 m/s sidvind */
  rollPenalty22_g: number;
  /** Girbalans i sidvind: positiv = nosen lovar stabilt mot vinden, negativ = nosen trycks ur kurs med vinden */
  yawMomentPer15_kNm: number;
}

/** Sammanställning av fordonets sidvindskänslighet vid 80 km/h för Dynamikfliken. */
export function analyzeCrosswind(
  length_m: number,
  height_m: number,
  cpX_m: number,
  cogX_m: number,
  rollAxisZ_m: number,
  totalMass_kg: number,
  track_m: number,
  cogZ_m?: number,
): CrosswindSummary {
  const geom: BodyAeroGeom = {
    sideArea_m2: Math.max(8, length_m * height_m * 0.88),
    cpX_m,
    cpZ_m: height_m * 0.56,
  };
  const v80 = 80 / 3.6;
  const f15 = computeWindForces(15, Math.PI / 2, 0, v80, geom, cogX_m, rollAxisZ_m);
  const f22 = computeWindForces(22, Math.PI / 2, 0, v80, geom, cogX_m, rollAxisZ_m);
  // Vältande moment M_vind = |F_y| · z_cp motsvarar direkt en ekvivalent sidoacceleration Δa_y = M_vind / (M · h_G),
  // dvs. Δ(a_y/g) = |F_y · z_cp| / (M · g · h_G) [g].
  const hCog = Math.max(0.5, cogZ_m ?? Math.max(rollAxisZ_m + 0.8, height_m * 0.38));
  const rollPenalty22_g = (Math.abs(f22.latForce_N) * geom.cpZ_m) / Math.max(1, totalMass_kg * G * hCog);
  void track_m;
  return {
    sideArea_m2: geom.sideArea_m2,
    force15_kN: Math.abs(f15.latForce_N) / 1000,
    force22_kN: Math.abs(f22.latForce_N) / 1000,
    rollPenalty22_g,
    // Med vind från höger (+latForce) ger cpX > cogX ett negativt yawTorque_Nm (nosen vrids höger = lovar mot vinden).
    // Konvention i CrosswindSummary: positivt = nosen lovar stabilt mot vinden.
    yawMomentPer15_kNm: -f15.yawTorque_Nm / 1000,
  };
}
