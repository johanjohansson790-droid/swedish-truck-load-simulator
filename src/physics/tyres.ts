/**
 * Däckmekanik för tunga lastbilsdäck (radialfjädring, kontaktyta, pneumatiskt eftersprång / styrkänsla),
 * analytisk Split-μ-stabilitet (asymmetrisk friktion vänster/höger hjulspår + diffspärr) samt
 * deterministisk vägprofil (ISO 8608 klass A–B).
 *
 * Alla styvhets- och eftersprångsvärden är UPPSKATTADE typvärden för tunga lastbilsradialdäck
 * (385/55 R22,5 enkelmontage ~8,5 bar och 315/70 R22,5 tvillingmontage ~8,0 bar; källor: Gillespie
 * "Fundamentals of Vehicle Dynamics", ETRTO / UMTRI tunga däckdata samt ISO 8608).
 * Modulen har noll beroenden mot Three.js och påverkar aldrig laglighetsbedömningen.
 */
import { G } from './units';

export const TYRE_COMPLIANCE_MODEL = {
  /** Vertikal radialstyvhet för ett enkelmonterat breddäck (t.ex. 385/55 R22,5 vid ~8,5 bar) [N/m] (UPPSKATTAD) */
  singleVerticalStiffness_NPerM: 980_000,
  /** Vertikal radialstyvhet för ett tvillingmonterat hjulpar på en sida (2 × 315/70 R22,5 vid ~8,0 bar) [N/m] (UPPSKATTAD) */
  twinVerticalStiffness_NPerM: 1_720_000,
  /** Högsta fysikaliska nedfjädringskvot δ_z / R innan fälghorn/genomslagsstopp tar vid */
  maxDeflectionRatio: 0.16,
  /** Nominell mönsterbredd enkelhjul [m] (385 mm → effektivt ~0,32 m) och tvillingpar [m] (2 × 0,26 m) */
  singleEffectiveWidth_m: 0.32,
  twinEffectiveWidth_m: 0.52,
  /** Pneumatiskt eftersprång i rakt läge t_p0 [m] (~55 mm för 22,5"-däck, UPPSKATTAT) */
  pneumaticTrail0_m: 0.055,
  /** Mekaniskt spindelbultseftersprång (caster trail) [m] (kvarstår delvis även vid däckmättnad, UPPSKATTAT) */
  casterTrail_m: 0.018,
  /** Effektiv reduktionsfaktor från spindelbultsmoment till förarens rattkrans (servostyrning × styrutväxling, UPPSKATTAD) */
  steeringTorqueToHandwheel: 0.0032,
  /** ASR elektronisk bromsdiff-faktor på Split-μ (bromsar spinnande lågfriktionshjul, UPPSKATTAD) */
  asrSplitMuTransferFactor: 0.35,
  /** Högsta fart där mekanisk diffspärr (DLC) är inkopplad innan automatisk urkoppling [m/s] (30 km/h) */
  diffLockMaxSpeed_ms: 30 / 3.6,
} as const;

export interface TyreDimensions {
  diameter: number;
  width: number;
}

/** Däckdiameter och bredd [m] ur en dimension som "385/55 R22,5". null om den inte kan tolkas. */
export function parseTyreSize(size: string | null | undefined): TyreDimensions | null {
  const m = size?.match(/(\d{3})\/(\d{2})\s*R\s*(\d{2}(?:[.,]\d)?)/);
  if (!m) return null;
  const width = Number(m[1]) / 1000;
  const ratio = Number(m[2]) / 100;
  const rim = Number(m[3]!.replace(',', '.')) * 0.0254;
  return { diameter: rim + 2 * width * ratio, width };
}

export interface TyreDeflectionResult {
  /** Vertikal nedfjädring δ_z [m] */
  deflection_m: number;
  /** Belastad rullradie R_load = R − δ_z [m] */
  loadedRadius_m: number;
  /** Kontaktytans kordalängd L_c = 2·√(2·R·δ_z − δ_z²) [m] */
  contactLength_m: number;
  /** Uppskattad kontaktyta A_c = L_c · w_eff [m²] */
  contactArea_m2: number;
  /** Medelkontakttryck mot vägbanan p_mean = F_z / A_c [kPa] */
  meanPressure_kPa: number;
  /** Dimensionslös nedfjädringskvot δ_z / R ∈ [0, maxDeflectionRatio] (driver 3D-däckbuktning) */
  squishRatio: number;
}

/**
 * Beräkna vertikal däcknedfjädring, belastad radie, kordalängd för kontaktytan och medelkontakttryck
 * för en hjulsida (enkelhjul eller tvillingmontage).
 */
export function computeTyreDeflection(
  wheelSideLoad_kg: number,
  unloadedRadius_m: number,
  isTwinSide: boolean,
  effectiveWidth_m?: number,
): TyreDeflectionResult {
  const R = Math.max(0.2, unloadedRadius_m);
  const fz_N = Math.max(0, wheelSideLoad_kg) * G;
  if (fz_N <= 1e-6) {
    return {
      deflection_m: 0,
      loadedRadius_m: R,
      contactLength_m: 0,
      contactArea_m2: 0,
      meanPressure_kPa: 0,
      squishRatio: 0,
    };
  }
  const stiffness = isTwinSide
    ? TYRE_COMPLIANCE_MODEL.twinVerticalStiffness_NPerM
    : TYRE_COMPLIANCE_MODEL.singleVerticalStiffness_NPerM;
  const maxDefl = R * TYRE_COMPLIANCE_MODEL.maxDeflectionRatio;
  const deflection_m = Math.min(maxDefl, fz_N / stiffness);
  const loadedRadius_m = R - deflection_m;
  const chordSq = Math.max(0, 2 * R * deflection_m - deflection_m * deflection_m);
  const contactLength_m = 2 * Math.sqrt(chordSq);
  const wEff =
    effectiveWidth_m ??
    (isTwinSide ? TYRE_COMPLIANCE_MODEL.twinEffectiveWidth_m : TYRE_COMPLIANCE_MODEL.singleEffectiveWidth_m);
  const contactArea_m2 = contactLength_m * wEff;
  const meanPressure_kPa = contactArea_m2 > 1e-6 ? fz_N / contactArea_m2 / 1000 : 0;
  return {
    deflection_m,
    loadedRadius_m,
    contactLength_m,
    contactArea_m2,
    meanPressure_kPa,
    squishRatio: deflection_m / R,
  };
}

/**
 * Självcentrerande styrmoment i ratten [Nm] ur framaxelns sidokraft F_y och slipvinkel α.
 *
 * Det pneumatiska eftersprånget t_p(α) = t_p0 · (1 − tanh(|α| / α_sat)) avtar mot noll när däckets
 * kontaktyta börjar glida i bakkant – precis som i verkligheten blir ratten märkbart "lätt/stum" precis
 * när framaxeln tappar greppet (understyrning / halka)!
 */
export function computeSteeringFeelTorque(
  frontLateralForce_N: number,
  frontSlipAngle_rad: number,
  saturationAngle_rad = 0.09,
): { kingpinTorque_Nm: number; handwheelTorque_Nm: number; pneumaticTrail_m: number } {
  const alphaAbs = Math.abs(frontSlipAngle_rad);
  const sat = Math.max(0.02, saturationAngle_rad);
  const pneumaticTrail_m = TYRE_COMPLIANCE_MODEL.pneumaticTrail0_m * (1 - Math.tanh(alphaAbs / sat));
  const totalTrail_m = pneumaticTrail_m + TYRE_COMPLIANCE_MODEL.casterTrail_m;
  const kingpinTorque_Nm = -frontLateralForce_N * totalTrail_m;
  const handwheelTorque_Nm = Math.max(
    -14,
    Math.min(14, kingpinTorque_Nm * TYRE_COMPLIANCE_MODEL.steeringTorqueToHandwheel),
  );
  return { kingpinTorque_Nm, handwheelTorque_Nm, pneumaticTrail_m };
}

export interface SplitMuSummary {
  muHigh: number;
  muLow: number;
  /** Största obalanserade bromsgirmoment vid full inbromsning på Split-μ utan GMA [kNm] */
  brakingYawMoment_kNm: number;
  /** Ungefärligt motstyrningsutslag på framhjulen för att hålla kursen vid Split-μ-bromsning [grader] */
  countersteerRequired_deg: number;
  /** Största startbara motlut [%] på Split-μ med öppen differential (begränsas av 2 · μ_låg) */
  startGradeOpenDiff_pct: number;
  /** Största startbara motlut [%] med elektronisk ASR-bromsdiff */
  startGradeAsr_pct: number;
  /** Största startbara motlut [%] med inkopplad mekanisk diffspärr (utnyttjar μ_hög + μ_låg fullt ut) */
  startGradeDiffLock_pct: number;
}

/**
 * Analytisk sammanställning av Split-μ (t.ex. vänster hjulpar på bar asfalt μ = 0,8, höger hjulpar på iskant μ = 0,1)
 * för visning i Dynamikfliken.
 */
export function analyzeSplitMu(
  grossMass_kg: number,
  frontLoad_kg: number,
  driveLoad_kg: number,
  trackWidth_m: number | null,
  wheelbase_m: number,
  muHigh = 0.8,
  muLow = 0.1,
  crr = 0.007,
): SplitMuSummary | null {
  if (grossMass_kg <= 0 || driveLoad_kg <= 0 || trackWidth_m === null || trackWidth_m <= 0.5 || wheelbase_m <= 0.5) {
    return null;
  }
  const hi = Math.max(muHigh, muLow);
  const lo = Math.min(muHigh, muLow);
  // Vid full bromsning utan GMA bromsar högfriktionssidan med hi·(m·g/2) och lågfriktionssidan med lo·(m·g/2):
  // ΔF_x = 0,5·(hi − lo)·m·g på hävarmen T/2 → M_z = 0,25·(hi − lo)·m·g·T
  const brakingYawMoment_Nm = 0.25 * (hi - lo) * grossMass_kg * G * trackWidth_m;
  // För girmomentjämvikt krävs F_y,fram · a ≈ M_z (där a ≈ wheelbase · (1 − frontLoad/grossMass))
  const aEst_m = Math.max(1.2, wheelbase_m * (1 - Math.min(0.65, frontLoad_kg / grossMass_kg)));
  const maxFrontFy_N = 0.5 * (hi + lo) * Math.max(500, frontLoad_kg) * G;
  const reqRatio = Math.min(1.2, brakingYawMoment_Nm / Math.max(1, maxFrontFy_N * aEst_m));
  const countersteerRequired_deg = reqRatio * 11.5;

  // Startförmåga i uppförsbacke på plan normallast (sin θ + crr·cos θ ≈ tan θ + crr för måttliga lutningar, här exakt via atan2):
  const maxPctForTraction = (traction_N: number): number => {
    const ratio = traction_N / (grossMass_kg * G) - crr;
    if (ratio <= 0) return 0;
    const clamped = Math.min(0.65, ratio);
    return 100 * Math.tan(Math.asin(clamped));
  };
  const halfDrive_N = 0.5 * driveLoad_kg * G;
  const fOpen = 2 * lo * halfDrive_N;
  const fAsr = Math.min((hi + lo) * halfDrive_N, fOpen + TYRE_COMPLIANCE_MODEL.asrSplitMuTransferFactor * (hi - lo) * halfDrive_N);
  const fLock = (hi + lo) * halfDrive_N;

  return {
    muHigh: hi,
    muLow: lo,
    brakingYawMoment_kNm: brakingYawMoment_Nm / 1000,
    countersteerRequired_deg,
    startGradeOpenDiff_pct: maxPctForTraction(fOpen),
    startGradeAsr_pct: maxPctForTraction(fAsr),
    startGradeDiffLock_pct: maxPctForTraction(fLock),
  };
}

/**
 * Deterministisk rumslig mikro-vägprofil z_väg(x, z) [m] (ISO 8608 klass A–B asfalt, amplitud ±4,5 mm).
 * Ger subtil, hastighetsproportionell ojämnhet per hjulspår under körning utan slumptalsdrift.
 */
export function roadMicroElevation(worldX_m: number, worldZ_m: number): number {
  const w1 = Math.sin(worldX_m * 0.43 + worldZ_m * 0.19) * 0.0022;
  const w2 = Math.sin(worldX_m * 1.37 - worldZ_m * 0.61 + 1.1) * 0.0014;
  const w3 = Math.cos(worldX_m * 3.11 + worldZ_m * 1.73 - 0.5) * 0.0009;
  return w1 + w2 + w3;
}
