/**
 * Fysikalisk drivlinemodul för tunga lastbilar (ren TypeScript, noll UI-/3D-beroenden).
 *
 * Modellerar:
 *  - Motorspecifika vridmoments-, effekt- och motorbromskurvor (VEB+/avgasbroms/retarder)
 *    med distinkt karaktär för rak 6:a diesel, rak 6:a LNG (HPDI) och 16 l V8 diesel.
 *  - Separerad växellåda (12-stegs direktväxel AT2612-typ vs 12-stegs överväxel GRSO925R-typ)
 *    × slutväxel (bakaxelutväxling) × faktisk däckrullradie ur drivaxelns däckdimension.
 *  - Split- och range-växlingstider (0,15 s halvsteg vs 0,34 s range-skifte 6 ↔ 7) samt
 *    effektiv rotationsmasstilläggsfaktor γ_m(g) från svänghjul och hjultröghet.
 *  - Torrlamellkoppling med slirning, friktionsvärme (clutchTemp_C) och överhettningsskydd.
 *  - Motortermik (kylvätska med 87 °C termostat + visko-kylfläkt 96/91 °C hysteres, oljetemp,
 *    oljetryck, EGT avgastemperatur) och 2D BSFC-förbrukningskarta med fuel cut-off för diesel/LNG/AdBlue.
 *  - Analytiska diagramfunktioner: motordiagram, sågtandsdiagram (km/h vs RPM) samt
 *    dragkrafts- och backtagningsdiagram vid aktuell bruttovikt.
 *
 * Käll- och proveniensdisciplin:
 *  Verifierade profilfält ändras aldrig; när bakaxelutväxling, vridmoment eller däckdimension saknas
 *  i en profil härleds tydligt redovisade typvärden med `status: 'estimated'`.
 */
import type { ProvenanceStatus, VehicleProfile } from '../vehicles/types';
import { parseTyreSize } from './tyres';
import { G } from './units';

export type EngineArchitecture = 'inline6_diesel' | 'inline6_lng_hpdi' | 'v8_diesel';
export type FuelKind = 'diesel' | 'lng';
export type GearboxFamily = 'direct_12' | 'overdrive_12';
export type EnginePresetId =
  | 'volvo_g13_460_lng'
  | 'volvo_d13_500_tc'
  | 'scania_dc16_520_v8'
  | 'scania_dc16_730_v8';

/** Icke-förstörande drivlineexperiment i Fritt läge (lagras på Scenario, rör aldrig registerprofilen). */
export interface PowertrainOverride {
  enginePresetId?: EnginePresetId | null;
  customPower_kW?: number | null;
  customTorque_Nm?: number | null;
  gearboxFamily?: GearboxFamily | null;
  rearAxleRatio?: number | null;
}

export interface EnginePreset {
  id: EnginePresetId;
  label: string;
  shortLabel: string;
  architecture: EngineArchitecture;
  cylinders: 6 | 8;
  displacement_l: number;
  fuelKind: FuelKind;
  power_kW: number;
  torque_Nm: number;
  engineBrake_kW: number;
  auxBrakeLabel: string;
  peakTorqueLow_rpm: number;
  peakTorqueHigh_rpm: number;
  ratedPower_rpm: number;
  redline_rpm: number;
  idle_rpm: number;
  minBsfc_gPerKwh: number;
  flywheelInertia_kgm2: number;
  engineBrakeCurve?: { rpm: number; kW: number }[];
  note: string;
}

export const ENGINE_PRESETS: Record<EnginePresetId, EnginePreset> = {
  volvo_g13_460_lng: {
    id: 'volvo_g13_460_lng',
    label: '13 l 460 LNG (HPDI Rak-6)',
    shortLabel: '13 l 460 LNG',
    architecture: 'inline6_lng_hpdi',
    cylinders: 6,
    displacement_l: 12.8,
    fuelKind: 'lng',
    power_kW: 345,
    torque_Nm: 2300,
    engineBrake_kW: 327,
    auxBrakeLabel: 'VEB+',
    peakTorqueLow_rpm: 1050,
    peakTorqueHigh_rpm: 1400,
    ratedPower_rpm: 1800,
    redline_rpm: 2300,
    idle_rpm: 600,
    minBsfc_gPerKwh: 193,
    flywheelInertia_kgm2: 2.95,
    engineBrakeCurve: [
      { rpm: 2100, kW: 327 },
      { rpm: 2300, kW: 357 },
    ],
    note: 'Referenskurva för 12,8 l rak sexa med HPDI flytande gas (LNG + tänddiesel). Typvärden (uppskattade).',
  },
  volvo_d13_500_tc: {
    id: 'volvo_d13_500_tc',
    label: '13 l 500 Turbo Compound (Diesel Rak-6)',
    shortLabel: '13 l 500 TC',
    architecture: 'inline6_diesel',
    cylinders: 6,
    displacement_l: 12.8,
    fuelKind: 'diesel',
    power_kW: 368,
    torque_Nm: 2800,
    engineBrake_kW: 375,
    auxBrakeLabel: 'VEB+',
    peakTorqueLow_rpm: 900,
    peakTorqueHigh_rpm: 1250,
    ratedPower_rpm: 1650,
    redline_rpm: 2250,
    idle_rpm: 600,
    minBsfc_gPerKwh: 186,
    flywheelInertia_kgm2: 3.1,
    engineBrakeCurve: [
      { rpm: 1800, kW: 270 },
      { rpm: 2100, kW: 345 },
      { rpm: 2300, kW: 375 },
    ],
    note: 'Referenskurva för 12,8 l Turbo Compound-diesel med högt lågvarvsvrid och låg BSFC. Typvärden (uppskattade).',
  },
  scania_dc16_520_v8: {
    id: 'scania_dc16_520_v8',
    label: '16,4 l V8 520 (Diesel 90° V8)',
    shortLabel: '16 l V8 520',
    architecture: 'v8_diesel',
    cylinders: 8,
    displacement_l: 16.35,
    fuelKind: 'diesel',
    power_kW: 382,
    torque_Nm: 2700,
    engineBrake_kW: 320,
    auxBrakeLabel: 'Avgasbroms / Retarder',
    peakTorqueLow_rpm: 1000,
    peakTorqueHigh_rpm: 1350,
    ratedPower_rpm: 1900,
    redline_rpm: 2350,
    idle_rpm: 580,
    minBsfc_gPerKwh: 191,
    flywheelInertia_kgm2: 3.35,
    note: 'Referenskurva för 16,35 l Euro VI V8-diesel (2 700 Nm @ 1 000–1 350 rpm). Typvärden (uppskattade).',
  },
  scania_dc16_730_v8: {
    id: 'scania_dc16_730_v8',
    label: '16,4 l V8 730 (Tungdragare Diesel V8)',
    shortLabel: '16 l V8 730',
    architecture: 'v8_diesel',
    cylinders: 8,
    displacement_l: 16.35,
    fuelKind: 'diesel',
    power_kW: 537,
    torque_Nm: 3500,
    engineBrake_kW: 410,
    auxBrakeLabel: 'Retarder R4100D',
    peakTorqueLow_rpm: 1000,
    peakTorqueHigh_rpm: 1400,
    ratedPower_rpm: 1900,
    redline_rpm: 2350,
    idle_rpm: 580,
    minBsfc_gPerKwh: 192,
    flywheelInertia_kgm2: 3.55,
    engineBrakeCurve: [
      { rpm: 1800, kW: 320 },
      { rpm: 2100, kW: 380 },
      { rpm: 2300, kW: 410 },
    ],
    note: 'Referenskurva för tung 16,4 l V8-diesel för 60–74 t fordonståg. Typvärden (uppskattade).',
  },
};

export const ENGINE_PRESET_LIST: EnginePreset[] = Object.values(ENGINE_PRESETS);

export interface GearboxFamilySpec {
  id: GearboxFamily;
  label: string;
  shortLabel: string;
  /** Utväxling för växel 1–12 i växellådan (utan bakaxelutväxling) */
  forwardRatios: readonly number[];
  /** Krypväxel C1 (gear === 0) */
  crawlerFwdRatio: number;
  /** Backväxlar R1 (gear === -1) och R2 (gear === -2) samt krypback RC1 (gear === -3) */
  reverseRatios: readonly [number, number];
  crawlerRevRatio: number;
  /** Växelnummer (1–12) som är mekanisk direktväxel (1,00:1, högst verkningsgrad 0,97) */
  directGear: number;
  /** Rekommenderad typisk bakaxelutväxling om profilen saknar värde */
  defaultRearAxleRatio: number;
}

export const GEARBOX_FAMILIES: Record<GearboxFamily, GearboxFamilySpec> = {
  direct_12: {
    id: 'direct_12',
    label: '12-stegs Direktväxel (I-Shift AT2612-typ)',
    shortLabel: '12-stegs Direkt',
    forwardRatios: [14.94, 11.73, 9.04, 7.09, 5.54, 4.35, 3.44, 2.7, 2.08, 1.63, 1.27, 1.0],
    crawlerFwdRatio: 32.04,
    reverseRatios: [13.15, 4.77],
    crawlerRevRatio: 32.04,
    directGear: 12,
    defaultRearAxleRatio: 2.64,
  },
  overdrive_12: {
    id: 'overdrive_12',
    label: '12-stegs Överväxel (ATO2612 / GRSO925R-typ)',
    shortLabel: '12-stegs Överväxel',
    forwardRatios: [9.16, 7.33, 5.82, 4.66, 3.72, 3.0, 2.44, 1.96, 1.55, 1.24, 1.0, 0.8],
    crawlerFwdRatio: 13.28,
    reverseRatios: [11.77, 3.95],
    crawlerRevRatio: 14.77,
    directGear: 11,
    defaultRearAxleRatio: 3.08,
  },
};

export const POWERTRAIN_CONSTANTS = {
  /** Luftens densitet [kg/m³] */
  rhoAir: 1.2,
  /** Verkningsgrad direktväxel (1,00:1) resp. övriga växlar och kryp/back */
  etaDirect: 0.97,
  etaIndirect: 0.955,
  etaCrawlerOrRev: 0.93,
  /** Standard däckdiameter [m] när drivaxeln saknar dimension (315/70 R22,5) */
  defaultTyreDiameter_m: 1.0125,
  /** Dynamisk rullradiefaktor r_rull / R_fri för tungt radialdäck */
  rollingRadiusFactor: 0.975,
  /** Samlad roterande tröghet i hjul + nav + bromsskivor för en 3-axlig lastbil [kg·m²] */
  wheelInertia_kgm2: 115,
  /** Växlingstider [s]: split-halvsteg, huvudväxel, range-skifte (6 ↔ 7) */
  shiftTimeSplit_s: 0.15,
  shiftTimeMain_s: 0.21,
  shiftTimeRange_s: 0.34,
  /** Kopplingens termiska kapacitet [J/K] (~31 kg tryckplatta + svänghjulsyta × 460 J/(kg·K)) */
  clutchThermalCap_JPerK: 14_500,
  clutchWarnTemp_C: 220,
  clutchDerateStart_C: 360,
  clutchMaxTemp_C: 480,
  /** Motorblock + kylvätskas effektiva termiska kapacitet [J/K] */
  coolantThermalCap_JPerK: 95_000,
  thermostatNominal_C: 87,
  fanOnTemp_C: 96,
  fanOffTemp_C: 91,
  /** Bränsleegenskaper */
  dieselDensity_kgPerL: 0.835,
  dieselLhv_MJPerKg: 42.8,
  lngLhv_MJPerKg: 49.0,
  /** HPDI LNG: andel av bränsleenergin från LNG resp. tänddiesel */
  hpdiLngEnergyShare: 0.92,
  hpdiPilotDieselShare: 0.08,
  /** Euro VI SCR AdBlue-dosering som andel av dieselekvivalent volym */
  adBlueRatioDiesel: 0.055,
  adBlueRatioLng: 0.045,
} as const;

export interface FieldProvenanceTag {
  status: ProvenanceStatus;
  note: string;
}

export interface ResolvedPowertrainSpec {
  engineLabel: string;
  architecture: EngineArchitecture;
  cylinders: 6 | 8;
  displacement_l: number;
  fuelKind: FuelKind;
  power_kW: number;
  torque_Nm: number;
  engineBrake_kW: number | null;
  auxBrakeLabel: string;
  engineBrakeCurve: { rpm: number; kW: number }[] | null;
  peakTorqueLow_rpm: number;
  peakTorqueHigh_rpm: number;
  ratedPower_rpm: number;
  redline_rpm: number;
  idle_rpm: number;
  minBsfc_gPerKwh: number;
  flywheelInertia_kgm2: number;
  gearboxFamily: GearboxFamily;
  gearboxLabel: string;
  /** Växellådsutväxling 1–12 */
  gearboxRatios: readonly number[];
  /** Total utväxling (låda × bakaxel) för växel 1–12 */
  totalRatios: readonly number[];
  crawlerFwdGearboxRatio: number;
  crawlerFwdTotalRatio: number;
  reverseGearboxRatios: readonly [number, number];
  reverseTotalRatios: readonly [number, number];
  crawlerRevGearboxRatio: number;
  crawlerRevTotalRatio: number;
  directGear: number;
  rearAxleLabel: string;
  rearAxleRatio: number;
  /** Däckdimension på drivaxeln, fri radie och effektiv rullradie [m] */
  driveTyreSize: string | null;
  freeTyreRadius_m: number;
  rollingRadius_m: number;
  revsPerKm: number;
  fuelTank_l: number | null;
  adBlueTank_l: number | null;
  /** true om Drivlinelabbet (override) ändrat någon parameter */
  isLabModified: boolean;
  /** Tydlig proveniens per drivlineparameter */
  provenance: {
    power_kW: FieldProvenanceTag;
    torque_Nm: FieldProvenanceTag;
    gearbox: FieldProvenanceTag;
    rearAxleRatio: FieldProvenanceTag;
    rollingRadius: FieldProvenanceTag;
    bsfcAndThermal: FieldProvenanceTag;
  };
}

const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));

/** Härled drivhjulsradie och rullradie ur profilens drivaxel (eller typvärde 315/70 R22,5). */
export function resolveDriveTyreRadius(vehicle: VehicleProfile): {
  driveTyreSize: string | null;
  freeTyreRadius_m: number;
  rollingRadius_m: number;
  revsPerKm: number;
  provenance: FieldProvenanceTag;
} {
  const driveAxle = vehicle.axles.find((a) => a.driven) ?? vehicle.axles[1] ?? vehicle.axles[0];
  const rawSize = driveAxle?.tyre?.size ?? null;
  const parsed = parseTyreSize(rawSize);
  const freeTyreRadius_m = parsed ? parsed.diameter / 2 : POWERTRAIN_CONSTANTS.defaultTyreDiameter_m / 2;
  const rollingRadius_m = freeTyreRadius_m * POWERTRAIN_CONSTANTS.rollingRadiusFactor;
  const revsPerKm = 1000 / (2 * Math.PI * rollingRadius_m);
  return {
    driveTyreSize: rawSize,
    freeTyreRadius_m,
    rollingRadius_m,
    revsPerKm,
    provenance: parsed
      ? {
          status: 'calculated',
          note: `Beräknad ur drivaxelns däckdimension (${rawSize}): r_rull ≈ 0,975 · R_fri = ${(rollingRadius_m * 1000).toFixed(0)} mm.`,
        }
      : {
          status: 'estimated',
          note: `Typvärde 315/70 R22,5 (drivaxelns däckdimension saknas i profilen): r_rull ≈ ${(rollingRadius_m * 1000).toFixed(0)} mm.`,
        },
  };
}

/** Identifiera motortyp ur profilens motortext. */
function detectArchitecture(engineText: string | null, power_kW: number): {
  architecture: EngineArchitecture;
  cylinders: 6 | 8;
  displacement_l: number;
  fuelKind: FuelKind;
} {
  const txt = (engineText ?? '').toLowerCase();
  const isV8 = /\bv8\b|16[.,]\d|dc16/.test(txt);
  const isLng = /\blng\b|\bgas\b|hpdi|biogas|cng/.test(txt);
  const dispMatch = txt.match(/(\d{1,2}[.,]\d{1,2})\s*l/) ?? txt.match(/(\d{2})\s?(\d{3})\s*cm/);
  let displacement_l = isV8 ? 16.35 : 12.8;
  if (dispMatch) {
    if (dispMatch[2]) displacement_l = Number(`${dispMatch[1]}${dispMatch[2]}`) / 1000;
    else displacement_l = Number(dispMatch[1]!.replace(',', '.'));
  } else if (power_kW >= 460) {
    displacement_l = 16.0;
  }
  if (isV8) {
    return { architecture: 'v8_diesel', cylinders: 8, displacement_l, fuelKind: isLng ? 'lng' : 'diesel' };
  }
  if (isLng) {
    return { architecture: 'inline6_lng_hpdi', cylinders: 6, displacement_l, fuelKind: 'lng' };
  }
  return { architecture: 'inline6_diesel', cylinders: 6, displacement_l, fuelKind: 'diesel' };
}

/** Identifiera växellådsfamilj (direktväxel vs överväxel) ur profilens växellådstext och ev. tågviktsklass. */
function detectGearboxFamily(
  gearboxText: string | null,
  maxTrain_kg: number | null,
): { family: GearboxFamily; detected: boolean; heavyTrainInferred: boolean } {
  const txt = (gearboxText ?? '').toLowerCase();
  if (/överväxel|overdrive|grso|ato|vt2514b|12tx.*o/.test(txt)) {
    return { family: 'overdrive_12', detected: true, heavyTrainInferred: false };
  }
  if (/direkt|at2612|at2412|at2812|grs905|grs895/.test(txt)) {
    return { family: 'direct_12', detected: true, heavyTrainInferred: false };
  }
  // Nordiska 60–65 t dragbilar (t.ex. CMO123 med 65 t tillåten tågvikt) levereras typiskt med 12-stegs överväxellåda (ATO2612-typ)
  if (maxTrain_kg != null && maxTrain_kg >= 60_000) {
    return { family: 'overdrive_12', detected: false, heavyTrainInferred: true };
  }
  return { family: 'direct_12', detected: false, heavyTrainInferred: false };
}

/** Kontrollera om ett Drivlinelabb-override innehåller någon aktiv ändring. */
export function hasPowertrainOverride(ov?: PowertrainOverride | null): boolean {
  if (!ov) return false;
  return Boolean(
    ov.enginePresetId ||
      (ov.customPower_kW != null && Number.isFinite(ov.customPower_kW)) ||
      (ov.customTorque_Nm != null && Number.isFinite(ov.customTorque_Nm)) ||
      ov.gearboxFamily ||
      (ov.rearAxleRatio != null && Number.isFinite(ov.rearAxleRatio)),
  );
}

/**
 * Bygg en komplett, fysikaliskt konsistent drivlinespecifikation ur en `VehicleProfile`
 * samt valfritt icke-förstörande `PowertrainOverride` (från Drivlinelabbet i Fritt läge).
 */
export function resolvePowertrain(
  vehicle: VehicleProfile,
  override?: PowertrainOverride | null,
): ResolvedPowertrainSpec {
  const pt = vehicle.powertrain;
  const preset = override?.enginePresetId ? ENGINE_PRESETS[override.enginePresetId] : null;
  const basePower_kW = pt?.power_kW ?? 340;
  const detected = detectArchitecture(pt?.engine ?? null, basePower_kW);

  const architecture: EngineArchitecture = preset ? preset.architecture : detected.architecture;
  const cylinders: 6 | 8 = preset ? preset.cylinders : detected.cylinders;
  const displacement_l = preset ? preset.displacement_l : detected.displacement_l;
  const fuelKind: FuelKind = preset ? preset.fuelKind : detected.fuelKind;

  const basePowerProv: ProvenanceStatus = vehicle.provenance['powertrain.power_kW']?.status
    ?? vehicle.provenance['powertrain']?.status
    ?? (pt?.power_kW != null ? 'preliminary' : 'estimated');
  const power_kW = clamp(
    override?.customPower_kW != null && Number.isFinite(override.customPower_kW)
      ? override.customPower_kW
      : preset
        ? preset.power_kW
        : basePower_kW,
    120,
    750,
  );

  // Vridmoment: använd override → preset → profilens torque_Nm → typvärde ur motortyp & effekt
  const estimatedTorqueFromPower = Math.round(
    architecture === 'v8_diesel'
      ? (power_kW * 1000) / ((1350 * 2 * Math.PI) / 60)
      : architecture === 'inline6_lng_hpdi'
        ? (power_kW * 1000) / ((1432 * 2 * Math.PI) / 60)
        : (power_kW * 1000) / ((1400 * 2 * Math.PI) / 60),
  );
  const torqueFromProfile = pt?.torque_Nm != null && pt.torque_Nm > 0 ? pt.torque_Nm : null;
  const torque_Nm = clamp(
    override?.customTorque_Nm != null && Number.isFinite(override.customTorque_Nm)
      ? override.customTorque_Nm
      : preset
        ? preset.torque_Nm
        : (torqueFromProfile ?? estimatedTorqueFromPower),
    600,
    4500,
  );

  const peakTorqueLow_rpm = preset
    ? preset.peakTorqueLow_rpm
    : architecture === 'v8_diesel'
      ? 1000
      : architecture === 'inline6_lng_hpdi'
        ? 1050
        : 950;
  const peakTorqueHigh_rpm = preset
    ? preset.peakTorqueHigh_rpm
    : architecture === 'v8_diesel'
      ? 1350
      : 1400;
  const ratedPower_rpm = preset
    ? preset.ratedPower_rpm
    : architecture === 'v8_diesel'
      ? 1900
      : 1800;
  const redline_rpm = preset ? preset.redline_rpm : architecture === 'v8_diesel' ? 2350 : 2300;
  const idle_rpm = preset ? preset.idle_rpm : architecture === 'v8_diesel' ? 580 : 600;
  const minBsfc_gPerKwh = preset
    ? preset.minBsfc_gPerKwh
    : architecture === 'v8_diesel'
      ? 191
      : architecture === 'inline6_lng_hpdi'
        ? 193
        : 190;
  const flywheelInertia_kgm2 = preset
    ? preset.flywheelInertia_kgm2
    : architecture === 'v8_diesel'
      ? 3.35
      : 2.95;

  const engineBrake_kW = preset ? preset.engineBrake_kW : (pt?.engineBrake_kW ?? null);
  const auxBrakeLabel = preset ? preset.auxBrakeLabel : (pt?.auxBrake ?? 'Motorbroms');
  const engineBrakeCurve = preset
    ? (preset.engineBrakeCurve ?? null)
    : (vehicle.dynamics?.engineBrakeCurve ?? null);
  const engineLabel = preset
    ? preset.label
    : (pt?.engine ?? `${displacement_l.toLocaleString('sv-SE', { maximumFractionDigits: 1 })} l ${cylinders === 8 ? 'V8' : 'Rak-6'}`);

  // Växellåda
  const detGb = detectGearboxFamily(pt?.gearbox ?? null, vehicle.coupling?.maxTrain_kg ?? null);
  const gearboxFamily: GearboxFamily = override?.gearboxFamily ?? detGb.family;
  const gbSpec = GEARBOX_FAMILIES[gearboxFamily];
  const gearboxLabel = override?.gearboxFamily
    ? `${gbSpec.label} (Drivlinelabb)`
    : pt?.gearbox
      ? `${pt.gearbox} · ${gbSpec.shortLabel}`
      : `${gbSpec.label} (typvärde)`;

  // Bakaxel / slutväxel
  const hasProfileRatio = pt?.rearAxleRatio != null && pt.rearAxleRatio > 1.5 && pt.rearAxleRatio < 6.5;
  const rearAxleRatio = clamp(
    override?.rearAxleRatio != null && Number.isFinite(override.rearAxleRatio)
      ? override.rearAxleRatio
      : hasProfileRatio
        ? pt!.rearAxleRatio!
        : gbSpec.defaultRearAxleRatio,
    2.1,
    5.5,
  );
  const rearAxleLabel = override?.rearAxleRatio
    ? `Experiment ${rearAxleRatio.toLocaleString('sv-SE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}:1`
    : pt?.rearAxle
      ? `${pt.rearAxle} (${rearAxleRatio.toLocaleString('sv-SE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}:1)`
      : `Typaxel ${rearAxleRatio.toLocaleString('sv-SE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}:1`;

  const tyre = resolveDriveTyreRadius(vehicle);
  const totalRatios = gbSpec.forwardRatios.map((r) => r * rearAxleRatio);
  const reverseTotalRatios: [number, number] = [
    gbSpec.reverseRatios[0] * rearAxleRatio,
    gbSpec.reverseRatios[1] * rearAxleRatio,
  ];
  const isLabModified = hasPowertrainOverride(override);

  const provBase = vehicle.provenance['powertrain']?.status ?? 'estimated';
  const torqueProvStatus: ProvenanceStatus =
    override?.customTorque_Nm != null || preset
      ? 'estimated'
      : torqueFromProfile !== null
        ? (vehicle.provenance['powertrain.torque_Nm']?.status ?? provBase)
        : 'estimated';

  return {
    engineLabel,
    architecture,
    cylinders,
    displacement_l,
    fuelKind,
    power_kW,
    torque_Nm,
    engineBrake_kW,
    auxBrakeLabel,
    engineBrakeCurve,
    peakTorqueLow_rpm,
    peakTorqueHigh_rpm,
    ratedPower_rpm,
    redline_rpm,
    idle_rpm,
    minBsfc_gPerKwh,
    flywheelInertia_kgm2,
    gearboxFamily,
    gearboxLabel,
    gearboxRatios: gbSpec.forwardRatios,
    totalRatios,
    crawlerFwdGearboxRatio: gbSpec.crawlerFwdRatio,
    crawlerFwdTotalRatio: gbSpec.crawlerFwdRatio * rearAxleRatio,
    reverseGearboxRatios: gbSpec.reverseRatios,
    reverseTotalRatios,
    crawlerRevGearboxRatio: gbSpec.crawlerRevRatio,
    crawlerRevTotalRatio: gbSpec.crawlerRevRatio * rearAxleRatio,
    directGear: gbSpec.directGear,
    rearAxleLabel,
    rearAxleRatio,
    driveTyreSize: tyre.driveTyreSize,
    freeTyreRadius_m: tyre.freeTyreRadius_m,
    rollingRadius_m: tyre.rollingRadius_m,
    revsPerKm: tyre.revsPerKm,
    fuelTank_l: pt?.fuelTank_l ?? null,
    adBlueTank_l: pt?.adBlueTank_l ?? null,
    isLabModified,
    provenance: {
      power_kW:
        override?.customPower_kW != null || preset
          ? { status: 'estimated', note: 'Från Drivlinelabbet (experiment, påverkar inte registerprofilen).' }
          : { status: basePowerProv, note: vehicle.provenance['powertrain']?.source ?? 'Fordonsprofil.' },
      torque_Nm:
        override?.customTorque_Nm != null || preset
          ? { status: 'estimated', note: 'Från Drivlinelabbet (experiment).' }
          : torqueFromProfile !== null
            ? { status: torqueProvStatus, note: vehicle.provenance['powertrain']?.source ?? 'Fordonsprofil.' }
            : { status: 'estimated', note: `Typvärde härlett ur ${power_kW} kW och motortyp (${torque_Nm} Nm saknas i registret).` },
      gearbox:
        override?.gearboxFamily
          ? { status: 'estimated', note: 'Vald i Drivlinelabbet.' }
          : detGb.detected
            ? { status: provBase, note: `Utväxlingsstege matchad mot profilens "${pt?.gearbox}".` }
            : detGb.heavyTrainInferred
              ? {
                  status: 'estimated',
                  note: 'Typisk 12-stegs överväxellåda (ATO2612-typ, uppskattat ur tillåten tågvikt ≥ 60 t; exakt växellådsmodell saknas i registret).',
                }
              : { status: 'estimated', note: 'Typisk 12-stegs direktväxellåda (exakt växellådsmodell saknas i registret).' },
      rearAxleRatio:
        override?.rearAxleRatio != null
          ? { status: 'estimated', note: 'Vald i Drivlinelabbet.' }
          : hasProfileRatio
            ? { status: vehicle.provenance['powertrain.rearAxleRatio']?.status ?? provBase, note: vehicle.provenance['powertrain']?.source ?? 'Fordonsprofil.' }
            : {
                status: 'estimated',
                note: `Typisk slutväxel ${gbSpec.defaultRearAxleRatio.toLocaleString('sv-SE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}:1 (saknas i registret).`,
              },
      rollingRadius: tyre.provenance,
      bsfcAndThermal: {
        status: 'estimated',
        note: 'Typisk Euro VI BSFC-, kopplings- och kylmodell (uppskattade ingenjörsvärden för tung lastbil).',
      },
    },
  };
}

/** Verkningsgrad η(g) för aktuell växel (direktväxeln går rakt genom huvudaxeln och sparar ~1,5 procentenheter). */
export function gearEfficiency(spec: ResolvedPowertrainSpec, gear: number): number {
  if (gear === spec.directGear) return POWERTRAIN_CONSTANTS.etaDirect;
  if (gear >= 1 && gear <= spec.gearboxRatios.length) return POWERTRAIN_CONSTANTS.etaIndirect;
  return POWERTRAIN_CONSTANTS.etaCrawlerOrRev;
}

/** Växellådsutväxling och totalutväxling för växelkod (0 = C1, 1–12 = D1–D12, −1 = R1, −2 = R2, −3 = RC1). */
export function gearRatioInfo(spec: ResolvedPowertrainSpec, gear: number): {
  gearboxRatio: number;
  totalRatio: number;
  efficiency: number;
  range: 'low' | 'high' | 'crawler' | 'reverse';
  split: 'L' | 'H' | null;
  label: string;
} {
  if (gear === 0) {
    return {
      gearboxRatio: spec.crawlerFwdGearboxRatio,
      totalRatio: spec.crawlerFwdTotalRatio,
      efficiency: POWERTRAIN_CONSTANTS.etaCrawlerOrRev,
      range: 'crawler',
      split: null,
      label: 'C1',
    };
  }
  if (gear === -3) {
    return {
      gearboxRatio: spec.crawlerRevGearboxRatio,
      totalRatio: spec.crawlerRevTotalRatio,
      efficiency: POWERTRAIN_CONSTANTS.etaCrawlerOrRev,
      range: 'reverse',
      split: null,
      label: 'RC1',
    };
  }
  if (gear === -2) {
    return {
      gearboxRatio: spec.reverseGearboxRatios[1],
      totalRatio: spec.reverseTotalRatios[1],
      efficiency: POWERTRAIN_CONSTANTS.etaCrawlerOrRev,
      range: 'reverse',
      split: 'H',
      label: 'R2',
    };
  }
  if (gear < 0) {
    return {
      gearboxRatio: spec.reverseGearboxRatios[0],
      totalRatio: spec.reverseTotalRatios[0],
      efficiency: POWERTRAIN_CONSTANTS.etaCrawlerOrRev,
      range: 'reverse',
      split: 'L',
      label: 'R1',
    };
  }
  const idx = clamp(Math.round(gear), 1, spec.gearboxRatios.length) - 1;
  const gNum = idx + 1;
  return {
    gearboxRatio: spec.gearboxRatios[idx]!,
    totalRatio: spec.totalRatios[idx]!,
    efficiency: gearEfficiency(spec, gNum),
    range: gNum <= 6 ? 'low' : 'high',
    split: gNum % 2 === 1 ? 'L' : 'H',
    label: `${gNum}`,
  };
}

/**
 * Växlingstid [s] och om skiftet korsar låg-/hög-range (växel 6 ↔ 7).
 *  - Halvsteg (split inom samma par t.ex. 1↔2, 7↔8, 11↔12): 0,15 s
 *  - Huvudlådeväxling inom samma range (t.ex. 8↔9 eller skip-shift): 0,21 s
 *  - Range-skifte (passerar 6 ↔ 7): 0,34 s
 */
export function gearShiftTiming(fromGear: number, toGear: number): { duration_s: number; isRangeShift: boolean } {
  if (fromGear === toGear) return { duration_s: 0, isRangeShift: false };
  if (fromGear >= 1 && toGear >= 1) {
    const crossesRange = (fromGear <= 6 && toGear >= 7) || (fromGear >= 7 && toGear <= 6);
    if (crossesRange) {
      return { duration_s: POWERTRAIN_CONSTANTS.shiftTimeRange_s, isRangeShift: true };
    }
    const sameMainGear = Math.floor((fromGear - 1) / 2) === Math.floor((toGear - 1) / 2);
    if (sameMainGear) {
      return { duration_s: POWERTRAIN_CONSTANTS.shiftTimeSplit_s, isRangeShift: false };
    }
    return { duration_s: POWERTRAIN_CONSTANTS.shiftTimeMain_s, isRangeShift: false };
  }
  return { duration_s: POWERTRAIN_CONSTANTS.shiftTimeMain_s, isRangeShift: false };
}

/**
 * Effektiv rotationsmasstilläggsfaktor γ_m(g) = 1 + (J_hjul + J_motor · i_tot² · η) / (m · r_rull²).
 * Beaktar att svänghjul och vevaxel måste varvas upp snabbare på låga växlar.
 */
export function rotationalInertiaFactor(
  spec: ResolvedPowertrainSpec,
  gear: number,
  totalMass_kg: number,
): number {
  const m = Math.max(4000, totalMass_kg);
  const info = gearRatioInfo(spec, gear);
  const denom = m * spec.rollingRadius_m * spec.rollingRadius_m;
  const num =
    POWERTRAIN_CONSTANTS.wheelInertia_kgm2 +
    spec.flywheelInertia_kgm2 * info.totalRatio * info.totalRatio * info.efficiency;
  return clamp(1 + num / Math.max(100, denom), 1.0, 8.0);
}

/**
 * Varvtalsberoende fullgas-vridmoment [Nm], effekt [kW] och ekonomibandsstatus
 * för en specifik motor (`ResolvedPowertrainSpec`).
 */
export function evaluateEngineAtRpm(
  spec: ResolvedPowertrainSpec,
  rpm: number,
): { torque_Nm: number; power_kW: number; maxTorque_Nm: number; inGreenBand: boolean } {
  if (!(spec.power_kW > 0) || !(spec.torque_Nm > 0)) {
    return { torque_Nm: 0, power_kW: 0, maxTorque_Nm: 0, inGreenBand: false };
  }
  const r = clamp(rpm, 500, spec.redline_rpm + 250);
  const omega = (r * 2 * Math.PI) / 60;
  const maxTorque_Nm = spec.torque_Nm;
  // Varvtal där konstant vridmoment T_max når märkeffekten P_rated:
  const powerKneeRpm = ((spec.power_kW * 1000) / maxTorque_Nm) * (60 / (2 * Math.PI));
  const plateauEnd = Math.min(spec.peakTorqueHigh_rpm, powerKneeRpm);

  let torque_Nm: number;
  if (r < spec.peakTorqueLow_rpm) {
    const lowFrac =
      spec.architecture === 'v8_diesel'
        ? 0.68
        : spec.architecture === 'inline6_lng_hpdi'
          ? 0.54
          : 0.6;
    const t = clamp((r - spec.idle_rpm) / Math.max(150, spec.peakTorqueLow_rpm - spec.idle_rpm), 0, 1);
    // V8 bygger bottenvrid snabbare; HPDI-LNG har mjukare S-kurva vid laddtrycksuppbyggnad
    const shaped =
      spec.architecture === 'v8_diesel'
        ? Math.pow(t, 0.72)
        : spec.architecture === 'inline6_lng_hpdi'
          ? t * t * (3 - 2 * t)
          : Math.pow(t, 0.88);
    torque_Nm = maxTorque_Nm * (lowFrac + (1 - lowFrac) * shaped);
  } else if (r <= plateauEnd) {
    torque_Nm = maxTorque_Nm;
  } else if (r <= spec.ratedPower_rpm) {
    if (powerKneeRpm <= spec.peakTorqueHigh_rpm + 25) {
      // Direkt övergång till konstant märkeffektband
      torque_Nm = Math.min(maxTorque_Nm, (spec.power_kW * 1000) / omega);
    } else {
      // T_max når ännu inte P_rated vid peakTorqueHigh_rpm → rampar upp effekten mjukt till P_rated vid ratedPower_rpm
      const pAtPlatEnd = (maxTorque_Nm * ((plateauEnd * 2 * Math.PI) / 60)) / 1000;
      const frac = clamp((r - plateauEnd) / Math.max(100, spec.ratedPower_rpm - plateauEnd), 0, 1);
      const pTarget_W = (pAtPlatEnd + (spec.power_kW - pAtPlatEnd) * Math.pow(frac, 0.75)) * 1000;
      torque_Nm = Math.min(maxTorque_Nm, pTarget_W / omega);
    }
  } else {
    // Regulatoravtrappning över märkeffektvarvtalet
    const span = Math.max(200, spec.redline_rpm + 120 - spec.ratedPower_rpm);
    const drop = clamp((r - spec.ratedPower_rpm) / span, 0, 1);
    const effPower_W = spec.power_kW * 1000 * (1 - 0.68 * drop * drop);
    torque_Nm = Math.min(maxTorque_Nm, effPower_W / omega);
  }

  return {
    torque_Nm,
    power_kW: (torque_Nm * omega) / 1000,
    maxTorque_Nm,
    inGreenBand: r >= spec.peakTorqueLow_rpm - 50 && r <= Math.max(spec.peakTorqueHigh_rpm, 1450),
  };
}

/**
 * Varvtalsberoende hjälpbroms / motorbromseffekt [kW] (VEB+ / avgasbroms / retarder).
 * Respekterar alltid profilens `engineBrakeCurve` när den finns.
 */
export function evaluateRetarderAtRpm(spec: ResolvedPowertrainSpec, rpm: number): number {
  const base_kW = spec.engineBrake_kW;
  if (base_kW == null || base_kW <= 0) return 0;
  const curve = spec.engineBrakeCurve;
  if (!curve || curve.length === 0) {
    // Typisk kompressions-/avgasbromskurva: svag på tomgång, full effekt 2 100–2 300 rpm
    const frac = clamp((rpm - 700) / 1400, 0.18, 1.06);
    return base_kW * (0.2 + 0.8 * Math.pow(frac, 1.15));
  }
  const sorted = [...curve].sort((a, b) => a.rpm - b.rpm);
  const lo = sorted[0]!;
  const hi = sorted[sorted.length - 1]!;
  if (rpm <= lo.rpm) {
    const f = clamp((rpm - 700) / Math.max(200, lo.rpm - 700), 0.18, 1);
    return lo.kW * (0.18 + 0.82 * Math.pow(f, 1.25));
  }
  if (rpm >= hi.rpm) return hi.kW;
  for (let i = 0; i < sorted.length - 1; i++) {
    const a = sorted[i]!;
    const b = sorted[i + 1]!;
    if (rpm >= a.rpm && rpm <= b.rpm) {
      const t = (rpm - a.rpm) / Math.max(1, b.rpm - a.rpm);
      return a.kW * (1 - t) + b.kW * t;
    }
  }
  return base_kW;
}

/**
 * Parasitära hjälpagregatsförluster [kW]:
 *  - `aux_kW`: extra effekt utöver ISO 1585 nettoeffekt när luftkompressor (~4 kW) eller visko-kylfläkt (~20 kW) slår till.
 *  - `friction_kW`: inre motorfriktion (FMEP + pumpförluster) vid släpp av gas i växel.
 */
export function evaluateParasiticLosses(
  spec: ResolvedPowertrainSpec,
  rpm: number,
  compressorOn: boolean,
  fanActive: boolean,
): { aux_kW: number; compressor_kW: number; fan_kW: number; friction_kW: number } {
  const r = clamp(rpm, 500, 2500);
  const compressor_kW = compressorOn ? 4.0 * clamp(r / 1200, 0.55, 1.35) : 0;
  const fan_kW = fanActive ? clamp(20.0 * Math.pow(r / 1800, 2.2), 4.0, 26.0) : 0;
  const friction_kW =
    (spec.displacement_l / 12.8) * (4.5 + 21.0 * Math.pow(clamp((r - 500) / 1750, 0, 1.15), 1.45));
  return {
    aux_kW: compressor_kW + fan_kW,
    compressor_kW,
    fan_kW,
    friction_kW,
  };
}

/**
 * 2D BSFC-karta [g/kWh] (dieselekvivalent bromsspecifik bränsleförbrukning) som funktion av
 * varvtal och relativ motorlast (0…1). Minimum (~186–193 g/kWh) i gröna bandet vid 65–85 % last.
 */
export function evaluateBsfc_gPerKwh(spec: ResolvedPowertrainSpec, rpm: number, loadFrac: number): number {
  const rOpt = 0.5 * (spec.peakTorqueLow_rpm + spec.peakTorqueHigh_rpm);
  const r = clamp(rpm, 550, 2450);
  const l = clamp(loadFrac, 0.05, 1.0);
  const rpmPenalty = 24 * Math.pow((r - rOpt) / 600, 2);
  const lowLoadPenalty = l < 0.72 ? 92 * Math.pow((0.72 - l) / 0.72, 2) : 0;
  const fullLoadPenalty = l > 0.9 ? 11 * Math.pow((l - 0.9) / 0.1, 2) : 0;
  return spec.minBsfc_gPerKwh + rpmPenalty + lowLoadPenalty + fullLoadPenalty;
}

export interface ClutchStepResult {
  clutchTemp_C: number;
  clutchSlipRatio: number;
  slipPower_kW: number;
  inputShaftRpm: number;
  clutchOverheatWarn: boolean;
  /** Momentbegränsningsfaktor ∈ [0,45, 1,0] vid svår överhettning (> 360 °C) */
  torqueLimitScale: number;
}

/**
 * Torrlamellkoppling med slirningsvärme och avsvalning:
 * Vid tung start i motlut på för hög växel blir Δω = |ω_motor − ω_in| stort under högt moment →
 * hög friktionseffekt P_slir = T · Δω som snabbt värmer tryckplattan (varning > 220 °C, skydd > 360 °C).
 * På krypväxel C1 kopplar kopplingen ihop redan vid gångfart → minimalt slir och låg temperatur.
 */
export function stepClutch(
  prevClutchTemp_C: number,
  engineRpm: number,
  wheelSpeed_ms: number,
  totalRatio: number,
  rollingRadius_m: number,
  transmittedTorque_Nm: number,
  throttle: number,
  iRollActive: boolean,
  ambientTemp_C: number,
  dt: number,
): ClutchStepResult {
  const spd = Math.abs(wheelSpeed_ms);
  const wheelRpm = (spd / (2 * Math.PI * Math.max(0.25, rollingRadius_m))) * 60;
  const inputShaftRpm = wheelRpm * Math.max(0.5, totalRatio);

  const lockupRpm = 780;
  let clutchSlipRatio = 0;
  let slipPower_W = 0;
  if (!iRollActive && throttle > 0.02 && inputShaftRpm < engineRpm - 15 && inputShaftRpm < lockupRpm) {
    const engageBlend = clamp((lockupRpm - inputShaftRpm) / 220, 0, 1);
    const deltaRpm = Math.max(0, engineRpm - inputShaftRpm) * engageBlend;
    clutchSlipRatio = clamp(deltaRpm / Math.max(550, engineRpm), 0, 1);
    const deltaOmega = (deltaRpm * 2 * Math.PI) / 60;
    slipPower_W = Math.max(0, transmittedTorque_Nm) * deltaOmega;
  }

  const cool_W = (38 + 4.5 * spd + 0.015 * engineRpm) * (prevClutchTemp_C - ambientTemp_C);
  const nextTemp = clamp(
    prevClutchTemp_C + ((slipPower_W - cool_W) / POWERTRAIN_CONSTANTS.clutchThermalCap_JPerK) * Math.max(0, dt),
    ambientTemp_C,
    POWERTRAIN_CONSTANTS.clutchMaxTemp_C,
  );
  const derateFrac = clamp(
    (nextTemp - POWERTRAIN_CONSTANTS.clutchDerateStart_C) /
      (POWERTRAIN_CONSTANTS.clutchMaxTemp_C - POWERTRAIN_CONSTANTS.clutchDerateStart_C),
    0,
    1,
  );
  return {
    clutchTemp_C: nextTemp,
    clutchSlipRatio,
    slipPower_kW: slipPower_W / 1000,
    inputShaftRpm,
    clutchOverheatWarn: nextTemp >= POWERTRAIN_CONSTANTS.clutchWarnTemp_C,
    torqueLimitScale: 1 - 0.55 * derateFrac,
  };
}

export interface EngineThermalState {
  coolantTemp_C: number;
  oilTemp_C: number;
  egt_C: number;
  fanActive: boolean;
}

export interface EngineThermalAndFuelOut {
  state: EngineThermalState;
  oilPressure_bar: number;
  bsfc_gPerKwh: number;
  fuelCutOff: boolean;
  /** Dieselflöde [l/h] (för LNG-bil = tänddiesel; för dieselbil = huvudbränsle) */
  dieselRate_lph: number;
  /** LNG-flöde [kg/h] (0 för dieselbil) */
  lngRate_kgph: number;
  /** AdBlue-flöde [l/h] */
  adBlueRate_lph: number;
  /** Momentanförbrukning i fordonets huvudenhet (l/100 km för diesel, kg/100 km för LNG), null vid krypfart < 3 km/h */
  fuelPer100km: number | null;
  /** Förbrukat under steget [l diesel, kg LNG, l AdBlue] */
  dDiesel_l: number;
  dLng_kg: number;
  dAdBlue_l: number;
  /** Momentan termisk verkningsgrad (0…0,47; 0 vid fuel cut-off) */
  instantThermalEff: number;
}

/**
 * Integrera motortermik (kylvätska, termostat, visko-kylfläkt med 96/91 °C hysteres, oljetemp,
 * oljetryck, avgastemp EGT) och momentan bränsle-/LNG-/AdBlue-förbrukning ur 2D BSFC-kartan.
 */
export function stepEngineThermalAndFuel(
  prev: EngineThermalState,
  spec: ResolvedPowertrainSpec,
  rpm: number,
  enginePower_kW: number,
  auxParasitic_kW: number,
  retarderPower_kW: number,
  loadFrac: number,
  throttle: number,
  speed_ms: number,
  iRollActive: boolean,
  ambientTemp_C: number,
  dt: number,
): EngineThermalAndFuelOut {
  const spd = Math.abs(speed_ms);
  const speed_kmh = spd * 3.6;
  const safeDt = Math.max(0, dt);

  // Fuel cut-off: utrullning eller motorbroms i växel över 750 rpm utan gas
  const fuelCutOff = !iRollActive && throttle < 0.015 && spd > 1.5 && rpm > 750;
  const bsfc_gPerKwh = evaluateBsfc_gPerKwh(spec, rpm, loadFrac);

  let dieselRate_lph = 0;
  let lngRate_kgph = 0;
  let adBlueRate_lph = 0;
  let instantThermalEff = 0;

  if (!fuelCutOff) {
    const grossPower_kW = Math.max(0, enginePower_kW + auxParasitic_kW);
    const idleBaseKgph = (spec.displacement_l / 12.8) * 1.65 * clamp(rpm / 600, 0.9, 1.5);
    const dieselEqKgph = Math.max(idleBaseKgph, (bsfc_gPerKwh * grossPower_kW) / 1000);
    if (spec.fuelKind === 'lng') {
      const lhvRatio = POWERTRAIN_CONSTANTS.dieselLhv_MJPerKg / POWERTRAIN_CONSTANTS.lngLhv_MJPerKg;
      lngRate_kgph = dieselEqKgph * lhvRatio * POWERTRAIN_CONSTANTS.hpdiLngEnergyShare;
      dieselRate_lph =
        (dieselEqKgph * POWERTRAIN_CONSTANTS.hpdiPilotDieselShare) / POWERTRAIN_CONSTANTS.dieselDensity_kgPerL;
      adBlueRate_lph =
        (dieselEqKgph / POWERTRAIN_CONSTANTS.dieselDensity_kgPerL) * POWERTRAIN_CONSTANTS.adBlueRatioLng;
    } else {
      dieselRate_lph = dieselEqKgph / POWERTRAIN_CONSTANTS.dieselDensity_kgPerL;
      adBlueRate_lph = dieselRate_lph * POWERTRAIN_CONSTANTS.adBlueRatioDiesel;
    }
    instantThermalEff = grossPower_kW > 2 ? clamp(3600 / (bsfc_gPerKwh * POWERTRAIN_CONSTANTS.dieselLhv_MJPerKg), 0, 0.5) : 0;
  }

  const primaryRate = spec.fuelKind === 'lng' ? lngRate_kgph : dieselRate_lph;
  const fuelPer100km = speed_kmh >= 3.0 ? (primaryRate / speed_kmh) * 100 : null;

  // Kylvätsketermik med termostat (öppnar kring 84–94 °C) och visko-kylfläkt (96 °C till / 91 °C från)
  let fanActive = prev.fanActive;
  if (!fanActive && prev.coolantTemp_C >= POWERTRAIN_CONSTANTS.fanOnTemp_C) fanActive = true;
  else if (fanActive && prev.coolantTemp_C <= POWERTRAIN_CONSTANTS.fanOffTemp_C) fanActive = false;

  const heatToCoolant_W =
    (fuelCutOff ? 2_500 : 8_000 + 0.62 * Math.max(0, enginePower_kW + auxParasitic_kW) * 1000) +
    0.18 * Math.max(0, retarderPower_kW) * 1000;
  const thermostatOpen = clamp((prev.coolantTemp_C - 84) / 10, 0.055, 1.0);
  const radCool_W =
    thermostatOpen *
    (1_900 + 135 * spd + (fanActive ? 4_200 : 0)) *
    Math.max(0, prev.coolantTemp_C - ambientTemp_C);
  const coolantTemp_C = clamp(
    prev.coolantTemp_C + ((heatToCoolant_W - radCool_W) / POWERTRAIN_CONSTANTS.coolantThermalCap_JPerK) * safeDt,
    ambientTemp_C,
    118,
  );
  // Uppdatera hysteres även efter steget så omedelbar gränsövergång syns direkt
  if (!fanActive && coolantTemp_C >= POWERTRAIN_CONSTANTS.fanOnTemp_C) fanActive = true;
  else if (fanActive && coolantTemp_C <= POWERTRAIN_CONSTANTS.fanOffTemp_C) fanActive = false;

  // Oljetemperatur (följer kylvätska + skjuvningsvärme under last, τ ≈ 26 s)
  const oilTarget = coolantTemp_C + 5.5 + 17 * clamp(loadFrac, 0, 1) + (retarderPower_kW > 50 ? 4 : 0);
  const oilBlend = safeDt > 0 ? 1 - Math.exp(-safeDt / 26) : 0;
  const oilTemp_C = clamp(prev.oilTemp_C + (oilTarget - prev.oilTemp_C) * oilBlend, ambientTemp_C, 134);

  // Oljetryck [bar]: varvtals- och viskositetsberoende (~1,7 bar varm tomgång, ~4,4–4,9 bar marschvarv)
  const baseOilP = 1.45 + 3.55 * clamp((rpm - 550) / 1300, 0, 1);
  const viscFactor = clamp(1.18 - (oilTemp_C - 70) * 0.0045, 0.78, 1.3);
  const oilPressure_bar = clamp(baseOilP * viscFactor, 1.2, 5.8);

  // Avgastemperatur EGT [°C] (reagerar snabbt på bränslemängd/last, faller snabbt vid fuel cut-off)
  const egtTarget = fuelCutOff
    ? 125 + 25 * clamp((rpm - 700) / 1500, 0, 1)
    : 165 + 465 * clamp(loadFrac, 0, 1) * (0.76 + 0.24 * clamp((rpm - 700) / 1300, 0, 1));
  const egtBlend = safeDt > 0 ? 1 - Math.exp(-safeDt / 2.2) : 0;
  const egt_C = clamp(prev.egt_C + (egtTarget - prev.egt_C) * egtBlend, 95, 680);

  const dtHours = safeDt / 3600;
  return {
    state: { coolantTemp_C, oilTemp_C, egt_C, fanActive },
    oilPressure_bar,
    bsfc_gPerKwh,
    fuelCutOff,
    dieselRate_lph,
    lngRate_kgph,
    adBlueRate_lph,
    fuelPer100km,
    dDiesel_l: dieselRate_lph * dtHours,
    dLng_kg: lngRate_kgph * dtHours,
    dAdBlue_l: adBlueRate_lph * dtHours,
    instantThermalEff,
  };
}

// ============================================================================================================
// Analytiska diagramfunktioner för Avancerad Fordonsinfo- & Drivlinemeny
// ============================================================================================================

export interface EngineCurvePoint {
  rpm: number;
  torque_Nm: number;
  power_kW: number;
  retarder_kW: number;
  bsfcFull_gPerKwh: number;
  inGreenBand: boolean;
}

/** Sampla motor-, VEB+- och BSFC-kurvor (600–2 400 rpm) för SVG-diagram. */
export function computeEngineCurvePoints(spec: ResolvedPowertrainSpec, stepRpm = 50): EngineCurvePoint[] {
  const pts: EngineCurvePoint[] = [];
  for (let rpm = 600; rpm <= 2400; rpm += stepRpm) {
    const e = evaluateEngineAtRpm(spec, rpm);
    pts.push({
      rpm,
      torque_Nm: e.torque_Nm,
      power_kW: e.power_kW,
      retarder_kW: evaluateRetarderAtRpm(spec, rpm),
      bsfcFull_gPerKwh: evaluateBsfc_gPerKwh(spec, rpm, 0.8),
      inGreenBand: e.inGreenBand,
    });
  }
  return pts;
}

/** Konvertera motorvarvtal till fordonshastighet [km/h] på given totalutväxling och rullradie. */
export function speedAtRpm_kmh(rpm: number, totalRatio: number, rollingRadius_m: number): number {
  if (!(totalRatio > 0) || !(rollingRadius_m > 0)) return 0;
  const wheelRpm = rpm / totalRatio;
  const v_ms = (wheelRpm / 60) * 2 * Math.PI * rollingRadius_m;
  return v_ms * 3.6;
}

/** Konvertera fordonshastighet [km/h] till motorvarvtal [rpm] på given totalutväxling och rullradie. */
export function rpmAtSpeed(speed_kmh: number, totalRatio: number, rollingRadius_m: number): number {
  if (!(rollingRadius_m > 0)) return 0;
  const v_ms = Math.abs(speed_kmh) / 3.6;
  const wheelRpm = (v_ms / (2 * Math.PI * rollingRadius_m)) * 60;
  return wheelRpm * totalRatio;
}

export interface SawtoothGearRow {
  gear: number;
  label: string;
  gearboxRatio: number;
  totalRatio: number;
  efficiency: number;
  range: 'low' | 'high' | 'crawler';
  split: 'L' | 'H' | null;
  speedAtIdle_kmh: number;
  speedAtGreenLow_kmh: number;
  speedAtGreenHigh_kmh: number;
  speedAtRated_kmh: number;
  speedAtMax_kmh: number;
  rpmAt80_kmh: number;
}

export interface SawtoothChartResult {
  gears: SawtoothGearRow[];
  topGearRpmAt80_kmh: number;
  topGearRpmAt90_kmh: number;
  topGearInGreenAt80: boolean;
}

/** Sågtandsdiagram (hastighet vs varvtal för C1 och växel 1–12). */
export function computeSawtoothChart(spec: ResolvedPowertrainSpec): SawtoothChartResult {
  const gearList = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
  const gears: SawtoothGearRow[] = gearList.map((g) => {
    const info = gearRatioInfo(spec, g);
    return {
      gear: g,
      label: info.label,
      gearboxRatio: info.gearboxRatio,
      totalRatio: info.totalRatio,
      efficiency: info.efficiency,
      range: info.range === 'crawler' ? 'crawler' : info.range === 'low' ? 'low' : 'high',
      split: info.split,
      speedAtIdle_kmh: speedAtRpm_kmh(spec.idle_rpm, info.totalRatio, spec.rollingRadius_m),
      speedAtGreenLow_kmh: speedAtRpm_kmh(spec.peakTorqueLow_rpm, info.totalRatio, spec.rollingRadius_m),
      speedAtGreenHigh_kmh: speedAtRpm_kmh(spec.peakTorqueHigh_rpm, info.totalRatio, spec.rollingRadius_m),
      speedAtRated_kmh: speedAtRpm_kmh(spec.ratedPower_rpm, info.totalRatio, spec.rollingRadius_m),
      speedAtMax_kmh: speedAtRpm_kmh(spec.redline_rpm, info.totalRatio, spec.rollingRadius_m),
      rpmAt80_kmh: rpmAtSpeed(80, info.totalRatio, spec.rollingRadius_m),
    };
  });
  const top = gears[gears.length - 1]!;
  const topGearRpmAt80_kmh = top.rpmAt80_kmh;
  const topGearRpmAt90_kmh = rpmAtSpeed(90, top.totalRatio, spec.rollingRadius_m);
  const topGearInGreenAt80 =
    topGearRpmAt80_kmh >= spec.peakTorqueLow_rpm - 50 && topGearRpmAt80_kmh <= Math.max(spec.peakTorqueHigh_rpm, 1450);
  return { gears, topGearRpmAt80_kmh, topGearRpmAt90_kmh, topGearInGreenAt80 };
}

export interface TractiveGearRow {
  gear: number;
  label: string;
  totalRatio: number;
  efficiency: number;
  peakForce_kN: number;
  /** Max motlut som motorn orkar dra på denna växel vid aktuell bruttovikt [%] */
  engineMaxGrade_pct: number;
  /** Max motlut med hänsyn till drivaxelns grepp (om driveLoad_kg anges) [%] */
  effectiveMaxGrade_pct: number;
  speedAtGreenLow_kmh: number;
  speedAtRated_kmh: number;
  speedAtMax_kmh: number;
  /** Samplad dragkraftskurva (hastighet → kN) för diagramritning */
  points: { speed_kmh: number; force_kN: number }[];
}

export interface GradeBalancePoint {
  gradePct: number;
  balanceSpeed_kmh: number;
  gearLabel: string;
  rpm: number;
}

export interface TractiveEffortChartResult {
  grossMass_kg: number;
  gripLimit_kN: number | null;
  gears: TractiveGearRow[];
  /** Motståndskurvor [kN] per hastighet (0..90 km/h) vid 0 %, 4 %, 6 %, 8 % och 10 % lutning */
  resistances: Record<number, { speed_kmh: number; force_kN: number }[]>;
  /** Jämviktsfart på plan väg och i motlut (+4 %, +6 %, +8 %, +10 %) */
  gradeBalances: GradeBalancePoint[];
  /** Startförmåga [%] på krypväxel C1 resp. ettan D1 */
  startGradeC1_pct: number;
  startGradeD1_pct: number;
}

function solveGradePct(force_N: number, grossMass_kg: number, crr: number): number {
  const mg = Math.max(1, grossMass_kg * G);
  const ratio = force_N / mg;
  if (ratio <= crr) return 0;
  // Lös sin(θ) + crr·cos(θ) = ratio exakt via vinkeladdition: √(1+crr²)·sin(θ + atan(crr)) = ratio
  const amp = Math.hypot(1, crr);
  const s = clamp(ratio / amp, -0.98, 0.98);
  const theta = Math.asin(s) - Math.atan(crr);
  if (theta <= 0) return 0;
  return Math.min(80, Math.tan(theta) * 100);
}

/**
 * Dragkrafts- och backtagningsdiagram per växel vid aktuell lastad bruttovikt (inkl. ev. släp!).
 */
export function computeTractiveEffortChart(
  spec: ResolvedPowertrainSpec,
  grossMass_kg: number,
  options?: { crr?: number; cd?: number; frontArea_m2?: number; driveLoad_kg?: number | null; mu?: number },
): TractiveEffortChartResult {
  const m = Math.max(4000, grossMass_kg);
  const crr = options?.crr ?? 0.007;
  const cd = options?.cd ?? 0.6;
  const frontArea = options?.frontArea_m2 ?? 10.2;
  const mu = options?.mu ?? 0.8;
  const gripLimit_N =
    options?.driveLoad_kg != null && options.driveLoad_kg > 0 ? options.driveLoad_kg * G * mu : null;

  const gearList = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
  const gears: TractiveGearRow[] = gearList.map((g) => {
    const info = gearRatioInfo(spec, g);
    const peakForce_N = (spec.torque_Nm * info.totalRatio * info.efficiency) / spec.rollingRadius_m;
    const engineMaxGrade_pct = solveGradePct(peakForce_N, m, crr);
    const effForce_N = gripLimit_N != null ? Math.min(peakForce_N, gripLimit_N) : peakForce_N;
    const effectiveMaxGrade_pct = solveGradePct(effForce_N, m, crr);

    const points: { speed_kmh: number; force_kN: number }[] = [];
    for (let rpm = spec.idle_rpm; rpm <= spec.redline_rpm; rpm += 100) {
      const spd = speedAtRpm_kmh(rpm, info.totalRatio, spec.rollingRadius_m);
      if (spd > 95) break;
      const eng = evaluateEngineAtRpm(spec, rpm);
      const f_kN = (eng.torque_Nm * info.totalRatio * info.efficiency) / spec.rollingRadius_m / 1000;
      points.push({ speed_kmh: spd, force_kN: f_kN });
    }
    return {
      gear: g,
      label: info.label,
      totalRatio: info.totalRatio,
      efficiency: info.efficiency,
      peakForce_kN: peakForce_N / 1000,
      engineMaxGrade_pct,
      effectiveMaxGrade_pct,
      speedAtGreenLow_kmh: speedAtRpm_kmh(spec.peakTorqueLow_rpm, info.totalRatio, spec.rollingRadius_m),
      speedAtRated_kmh: speedAtRpm_kmh(spec.ratedPower_rpm, info.totalRatio, spec.rollingRadius_m),
      speedAtMax_kmh: speedAtRpm_kmh(spec.redline_rpm, info.totalRatio, spec.rollingRadius_m),
      points,
    };
  });

  const resistAt = (speed_kmh: number, gradePct: number): number => {
    const v = speed_kmh / 3.6;
    const theta = Math.atan(gradePct / 100);
    return (
      m * G * (Math.sin(theta) + crr * Math.cos(theta)) +
      0.5 * POWERTRAIN_CONSTANTS.rhoAir * cd * frontArea * v * v
    );
  };

  const gradesForResist = [0, 4, 6, 8, 10];
  const resistances: Record<number, { speed_kmh: number; force_kN: number }[]> = {};
  for (const gp of gradesForResist) {
    const arr: { speed_kmh: number; force_kN: number }[] = [];
    for (let s = 0; s <= 90; s += 5) {
      arr.push({ speed_kmh: s, force_kN: resistAt(s, gp) / 1000 });
    }
    resistances[gp] = arr;
  }

  // Beräkna exakt jämviktsfart (högsta fart där någon växel 1–12 ger dragkraft ≥ motstånd inom motorvarvtal ≤ redline)
  const gradeBalances: GradeBalancePoint[] = [4, 6, 8, 10].map((gradePct) => {
    let bestSpeed = 0;
    let bestGearLabel = '–';
    let bestRpm = spec.idle_rpm;
    for (let spd = 90; spd >= 2; spd -= 0.5) {
      const fNeed_N = resistAt(spd, gradePct);
      let found = false;
      // Välj högsta växel som klarar lutningen vid denna fart inom varvtalsgränsen
      for (let g = 12; g >= 1; g--) {
        const info = gearRatioInfo(spec, g);
        const rpm = rpmAtSpeed(spd, info.totalRatio, spec.rollingRadius_m);
        if (rpm < spec.idle_rpm + 150 || rpm > spec.redline_rpm) continue;
        const eng = evaluateEngineAtRpm(spec, rpm);
        let fAvail_N = (eng.torque_Nm * info.totalRatio * info.efficiency) / spec.rollingRadius_m;
        if (gripLimit_N != null) fAvail_N = Math.min(fAvail_N, gripLimit_N);
        if (fAvail_N >= fNeed_N) {
          bestSpeed = spd;
          bestGearLabel = `D${g}`;
          bestRpm = Math.round(rpm);
          found = true;
          break;
        }
      }
      if (found) break;
    }
    return { gradePct, balanceSpeed_kmh: bestSpeed, gearLabel: bestGearLabel, rpm: bestRpm };
  });

  const c1 = gears[0]!;
  const d1 = gears[1]!;
  return {
    grossMass_kg: m,
    gripLimit_kN: gripLimit_N != null ? gripLimit_N / 1000 : null,
    gears,
    resistances,
    gradeBalances,
    startGradeC1_pct: c1.effectiveMaxGrade_pct,
    startGradeD1_pct: d1.effectiveMaxGrade_pct,
  };
}
