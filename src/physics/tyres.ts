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

// ============================================================================================================
// Vattenplaning (hydroplaning) & däcktermik (NASA TN D-2056 / Horne 1963 + lastberoende kontakttryck)
// ============================================================================================================

export const HYDROPLANING_MODEL = {
  /**
   * NASA/Horne-koefficient för dynamisk vattenplaning: v_p,bas = 6,34 · √(p_kPa) [km/h]
   * (motsvarar klassiska 10,35 · √(p_psi) enligt Horne & Dreher, NASA TN D-2056, 1963).
   */
  nasaCoeff_kmhPerSqrtKpa: 6.34,
  /** Referensmönsterdjup nytt tungt lastbilsdäck [mm] och lagligt vinter-/sommarminimum [mm] */
  newTread_mm: 12.0,
  wornTread_mm: 2.0,
  /** Restfriktion när däcket helt rider på vattenkilen (v ≥ v_p) – andel av våtfriktionen (UPPSKATTAD) */
  fullPlaningGripScale: 0.14,
  /** Däckets termiska kapacitet per fordon [J/K] (~320 kg däckgummi × 1 900 J/(kg·K), halva volymen termiskt aktiv) */
  tyreThermalCap_JPerK: 304_000,
  /** Optimalt arbetsfönster för tungt däckgummi [°C] (UPPSKATTAT) */
  optimalTempLow_C: 40,
  optimalTempHigh_C: 85,
  source:
    'NASA TN D-2056 (Horne & Dreher, 1963: v_p = 6,34·√p_kPa) med uppskattad mönster- och vattendjupskorrektion för tunga lastbilsdäck',
} as const;

export interface HydroplaningSpeedResult {
  /** Kontakttryck använt i formeln [kPa] */
  pressure_kPa: number;
  /** Grundhastighet enligt NASA/Horne utan mönsterkorrektion: 6,34 · √(p_kPa) [km/h] */
  baseSpeed_kmh: number;
  /** Korrektionsfaktor för mönsterdjup och vattendjup ∈ [0,45, 1,08] */
  treadFactor: number;
  /** Kritisk vattenplaningshastighet v_p [km/h] */
  criticalSpeed_kmh: number;
}

/**
 * Beräkna kritisk hastighet för dynamisk vattenplaning [km/h] ur däckets faktiska medelkontakttryck p_mean [kPa],
 * mönsterdjup [mm] och stående vattendjup [mm].
 *
 * Returnerar `null` om kontakttrycket saknas eller är ≤ 0 (t.ex. lyft axel eller okända däckdata).
 * En lätt belastad axel (lågt kontakttryck) eller slitna däck (2 mm) vattenplanar långt tidigare än en fullastad axel!
 */
export function computeHydroplaningSpeed(
  meanPressure_kPa: number | null,
  treadDepth_mm = 10,
  waterDepth_mm = 6,
): HydroplaningSpeedResult | null {
  if (meanPressure_kPa === null || !Number.isFinite(meanPressure_kPa) || meanPressure_kPa <= 1) return null;
  const baseSpeed_kmh = HYDROPLANING_MODEL.nasaCoeff_kmhPerSqrtKpa * Math.sqrt(meanPressure_kPa);
  const d = Math.max(0, Math.min(14, treadDepth_mm));
  const hw = Math.max(0, waterDepth_mm);
  // 10 mm mönster i 2 mm vatten → 0,58 + 0,42 = 1,00; 2 mm slitet däck i 6 mm stående vatten → 0,58 + 0,084 − 0,14 = 0,524!
  const rawFac = 0.58 + 0.042 * Math.min(12, d) - 0.035 * Math.max(0, hw - 2.0);
  const treadFactor = Math.max(0.45, Math.min(1.08, rawFac));
  return {
    pressure_kPa: meanPressure_kPa,
    baseSpeed_kmh,
    treadFactor,
    criticalSpeed_kmh: baseSpeed_kmh * treadFactor,
  };
}

export interface HydroplaningGripOut {
  /** Multiplikator på däckets tillgängliga vägfriktion μ ∈ [0,14, 1,0] */
  gripScale: number;
  /** Andel av kritisk vattenplaningsfart v / v_p (0 på torr väg) */
  planingRatio: number;
  /** true när hydrodynamisk vattenkil tydligt lyfter kontaktytan (planingRatio ≥ 0,88 och vattendjup ≥ 2 mm) */
  hydroplaning: boolean;
  /** Reduktionsfaktor för pneumatiskt eftersprång (ratten tappar styrkänsla vid vattenplaning!) */
  trailScale: number;
}

/**
 * Fart- och vattendjupsberoende greppfaktor vid våt väg och stående vatten.
 * - `waterDepth_mm <= 0` → alltid 1,0 (torr väg, snö eller is).
 * - Tunn regnfilm (1–2 mm) ger måttlig viskös reduktion med farten.
 * - Djupare vattenpöl (≥ 3 mm) ger snabb hydrodynamisk kileffekt kring `criticalSpeed_kmh` så grepp och styrkänsla rasar.
 */
export function hydroplaningGripFactor(
  speed_ms: number,
  criticalSpeed_kmh: number | null,
  waterDepth_mm: number,
): HydroplaningGripOut {
  const hw = Math.max(0, waterDepth_mm);
  const vKmh = Math.abs(speed_ms) * 3.6;
  if (hw <= 1e-4 || criticalSpeed_kmh === null || criticalSpeed_kmh <= 1 || vKmh < 5) {
    return { gripScale: 1, planingRatio: 0, hydroplaning: false, trailScale: 1 };
  }
  const ratio = vKmh / criticalSpeed_kmh;
  // Viskös våtreduktion ökar gradvis med farten (~0–14 % upp till 0,72·v_p)
  const depthWeight = Math.min(1, hw / 3.0);
  const viscousDrop = Math.min(0.16, 0.16 * Math.pow(Math.min(1, ratio / 0.78), 1.4)) * (0.45 + 0.55 * depthWeight);

  // Hydrodynamisk kil vid vattendjup ≥ 1,5 mm när farten närmar sig och passerar v_p
  let dynamicDrop = 0;
  if (hw >= 1.5 && ratio > 0.72) {
    const t = Math.min(1, (ratio - 0.72) / 0.34); // 0 vid 0,72·v_p → 1 vid 1,06·v_p
    const smooth = t * t * (3 - 2 * t);
    const maxDyn = (1 - viscousDrop - HYDROPLANING_MODEL.fullPlaningGripScale) * Math.min(1, (hw - 1.2) / 3.3);
    dynamicDrop = maxDyn * smooth;
  }

  const gripScale = Math.max(HYDROPLANING_MODEL.fullPlaningGripScale, Math.min(1, 1 - viscousDrop - dynamicDrop));
  const hydroplaning = hw >= 2.0 && ratio >= 0.88;
  const trailScale = Math.max(0.08, gripScale * gripScale);
  return { gripScale, planingRatio: ratio, hydroplaning, trailScale };
}

export interface TyreThermalOut {
  /** Ny slitbane-/stomtemperatur [°C] */
  temp_C: number;
  /** Termisk greppmultiplikator (kallt ~0,95, optimalt 40–85 °C = 1,00, överhettat > 105 °C ned mot 0,86) */
  thermalGripFactor: number;
}

/**
 * 1-nods termisk däckmodell: rullmotståndshysteres + glidnings-/spinnenergi värmer däcket, medan fartvind
 * och eventuellt ytvatten kyler det.
 */
export function stepTyreTemperature(
  prevTemp_C: number,
  speed_ms: number,
  totalLoad_kg: number,
  slipIntensity: number,
  waterDepth_mm: number,
  ambientTemp_C: number,
  dt: number,
): TyreThermalOut {
  const spd = Math.abs(speed_ms);
  const slip = Math.max(0, Math.min(1.5, slipIntensity));
  const hw = Math.max(0, waterDepth_mm);
  // Rullhysteres (~85 % av rullmotståndseffekten blir däckvärme) + friktionsarbete vid sladd/hjulspinn
  const rollHeat_W = 0.006 * Math.max(0, totalLoad_kg) * G * spd;
  const slipHeat_W = slip * Math.max(0, totalLoad_kg) * G * Math.max(0.8, spd) * 0.14;
  // Konvektiv luftkylning (8 lastbilsdäck ~18 m² → ~62 °C steady state i 72 km/h) + kraftig vattenkylning i regn/vattenpöl
  const coolCoeff = 60 + 28 * spd + Math.min(6, hw) * (65 + 32 * spd);
  const cool_W = coolCoeff * (prevTemp_C - ambientTemp_C);
  const nextTemp = Math.max(
    ambientTemp_C - 5,
    Math.min(145, prevTemp_C + ((rollHeat_W + slipHeat_W - cool_W) / HYDROPLANING_MODEL.tyreThermalCap_JPerK) * Math.max(0, dt)),
  );

  let thermalGripFactor = 1.0;
  if (nextTemp < HYDROPLANING_MODEL.optimalTempLow_C) {
    // Kallt gummi tappar upp till ~5 % grepp vid 0 °C
    const coldFrac = Math.min(1, (HYDROPLANING_MODEL.optimalTempLow_C - nextTemp) / 45);
    thermalGripFactor = 1 - 0.05 * coldFrac;
  } else if (nextTemp > HYDROPLANING_MODEL.optimalTempHigh_C) {
    // Överhettat gummi (> 85 °C → 140 °C) degraderar ned till 0,86×
    const hotFrac = Math.min(1, (nextTemp - HYDROPLANING_MODEL.optimalTempHigh_C) / 55);
    thermalGripFactor = 1 - 0.14 * hotFrac;
  }
  return { temp_C: nextTemp, thermalGripFactor };
}

export interface AxleHydroplaningRow {
  id: string;
  twin: boolean;
  lifted: boolean;
  meanPressure_kPa: number;
  /** Kritisk vattenplaningsfart vid 6 mm stående vatten med nya 12 mm däck [km/h], null om lyft/okänd */
  criticalNew_kmh: number | null;
  /** Kritisk vattenplaningsfart vid 6 mm stående vatten med slitna 2 mm däck [km/h], null om lyft/okänd */
  criticalWorn_kmh: number | null;
}

export interface HydroplaningSummary {
  waterDepth_mm: number;
  axles: AxleHydroplaningRow[];
  /** Lägsta kritiska fart med nya 12 mm resp. slitna 2 mm däck (blir null om ingen axel kan fastställas) */
  lowestNew_kmh: number | null;
  lowestWorn_kmh: number | null;
  /** Vilken axel som vattenplanar först */
  firstAxleId: string | null;
}

/** Analytisk sammanställning av vattenplaningsgräns per axel vid `waterDepth_mm` stående vatten (standard 6 mm). */
export function analyzeHydroplaning(
  axles: readonly { id: string; twin: boolean; lifted: boolean; meanPressure_kPa: number }[],
  waterDepth_mm = 6,
): HydroplaningSummary {
  const rows: AxleHydroplaningRow[] = axles.map((ax) => {
    if (ax.lifted || !(ax.meanPressure_kPa > 1)) {
      return {
        id: ax.id,
        twin: ax.twin,
        lifted: ax.lifted,
        meanPressure_kPa: ax.lifted ? 0 : ax.meanPressure_kPa,
        criticalNew_kmh: null,
        criticalWorn_kmh: null,
      };
    }
    const n = computeHydroplaningSpeed(ax.meanPressure_kPa, HYDROPLANING_MODEL.newTread_mm, waterDepth_mm);
    const w = computeHydroplaningSpeed(ax.meanPressure_kPa, HYDROPLANING_MODEL.wornTread_mm, waterDepth_mm);
    return {
      id: ax.id,
      twin: ax.twin,
      lifted: false,
      meanPressure_kPa: ax.meanPressure_kPa,
      criticalNew_kmh: n?.criticalSpeed_kmh ?? null,
      criticalWorn_kmh: w?.criticalSpeed_kmh ?? null,
    };
  });

  let lowestNew_kmh: number | null = null;
  let lowestWorn_kmh: number | null = null;
  let firstAxleId: string | null = null;
  for (const r of rows) {
    if (r.criticalNew_kmh !== null && (lowestNew_kmh === null || r.criticalNew_kmh < lowestNew_kmh)) {
      lowestNew_kmh = r.criticalNew_kmh;
    }
    if (r.criticalWorn_kmh !== null && (lowestWorn_kmh === null || r.criticalWorn_kmh < lowestWorn_kmh)) {
      lowestWorn_kmh = r.criticalWorn_kmh;
      firstAxleId = r.id;
    }
  }
  return { waterDepth_mm, axles: rows, lowestNew_kmh, lowestWorn_kmh, firstAxleId };
}

