/**
 * Svenska längd-, bredd-, HCT- och > 64 t-bestämmelser (upp till 34,5 m / 74 ton).
 *
 * PRIMÄRKÄLLOR (ordagranna utdrag i docs/sources/):
 *  1. Trafikförordning (1998:1276) 4 kap. 15, 17 och 17 f §§ (hämtad 2026-12-02 från riksdagen.se).
 *     Utdrag: docs/sources/trafikforordningen_4kap_langd_utdrag_2026-12-02.txt
 *  2. Transportstyrelsens föreskrifter och allmänna råd (TSFS 2025:17) om tekniska krav på fordonståg
 *     med längd över 25,25 meter (ikraft 2025-04-15; ersatte TSFS 2023:42).
 *     Utdrag: docs/sources/tsfs_2025_17_hct_utdrag_2026-12-02.txt
 *  3. TSFS 2026:74 om ändring av 11 § (skyltning "Långt fordonståg" / "34 m EMS2", ikraft 2026-07-14).
 *     Utdrag: docs/sources/tsfs_2026_74_skylt_utdrag_2026-12-02.txt
 *  4. Transportstyrelsens föreskrifter och allmänna råd (TSFS 2018:40, konsoliderad t.o.m. TSFS 2023:44)
 *     om tekniska krav på fordonståg med bruttovikt över 64 ton och längd om högst 25,25 meter.
 *     Utdrag: docs/sources/tsfs_2018_40_over64t_utdrag_2026-12-02.txt
 *
 * Saknas en fordonsuppgift (t.ex. totallängd, temperaturkontroll för 2,56–2,60 m, ESC/EBS eller
 * motoreffekt/drivaxelandel över 64 ton) blir resultatet 'indeterminate' ("kan inte fastställas")
 * – aldrig ett falskt godkännande.
 */
import type { RoadClass } from '../cargo/scenario';
import { worst, type CheckStatus } from './evaluate';
import { SFS_VERSION, type RuleSource } from './se-data';

/**
 * Vägens längdtillåtelse:
 *  - 'public_road': allmän väg (TrF 4 kap. 17 §: 24,0 m generellt och upp till 25,25 m när villkoren 1–11 är uppfyllda;
 *    kräver INGET utpekat vägnät!).
 *  - 'hct_345m': väg/vägnät där väghållaren meddelat föreskrift upp till 34,5 m enligt TrF 4 kap. 17 f §.
 *  - 'local_max_24m': lokal trafikföreskrift med max 24,0 m (t.ex. spelpremiss vid bro; ej generell vägtyp).
 *  - 'standard_24m' / 'ems1_2525m': bakåtkompatibla alias ('standard_24m' = 24,0 m lokal begränsning, 'ems1_2525m' = 'public_road').
 */
export type HctRouteAllowance = 'public_road' | 'local_max_24m' | 'standard_24m' | 'ems1_2525m' | 'hct_345m';

export type EmsCombinationKind =
  | 'solo'
  | 'semi_165'
  | 'center_axle_train'
  | 'full_trailer_24_2525'
  | 'nordic_combination'
  | 'b_double'
  | 'a_double'
  | 'ab_double'
  | 'c_double';

const TRF_URL =
  'https://www.riksdagen.se/sv/dokument-och-lagar/dokument/svensk-forfattningssamling/trafikforordning-19981276_sfs-1998-1276/';
const TSFS_HCT_URL = 'https://www.transportstyrelsen.se/TSFS/TSFS%202025_17.pdf';
const TSFS_2026_74_URL = 'https://www.transportstyrelsen.se/TSFS/TSFS%202026_74.pdf';
const TSFS_2018_40_URL = 'https://www.transportstyrelsen.se/TSFS/TSFS%202018_40k.pdf';

const trfSrc = (ref: string): RuleSource => ({
  verification: 'primary',
  ref: `TrF ${ref}; ${SFS_VERSION}`,
  url: TRF_URL,
});

const tsfsSrc = (ref: string): RuleSource => ({
  verification: 'primary',
  ref: `TSFS 2025:17 ${ref} (ikraft 2025-04-15)`,
  url: TSFS_HCT_URL,
});

const tsfs2018Src = (ref: string): RuleSource => ({
  verification: 'primary',
  ref: `TSFS 2018:40 ${ref} (konsoliderad t.o.m. TSFS 2023:44)`,
  url: TSFS_2018_40_URL,
});

/** Lagstadgade längd-, bredd- och vändcirkelgränser enligt TrF 4 kap. 15, 17 och 17 f §§. */
export const TRF_LENGTH_LIMITS = {
  /** Grundgräns för fordon eller fordonståg enligt 4 kap. 17 § första stycket första meningen [m] */
  standard_m: 24.0,
  /** Europeiskt modulsystem (EMS1) på alla allmänna vägar enligt 4 kap. 17 § första stycket andra meningen [m] */
  ems1_m: 25.25,
  /** Utpekat vägnät för långa fordonståg (EMS2/HCT) enligt 4 kap. 17 f § [m] */
  hct_m: 34.5,
  /** Största längd för ingående motordrivet fordon i > 24–25,25 m (17 § 2) och > 25,25–34,5 m (17 f § 1) [m] */
  maxMotorVehicle_m: 12.0,
  /** Största längd för släpvagn utom påhängsvagn i > 24–25,25 m (17 § 3) och > 25,25–34,5 m (17 f § 2) [m] */
  maxNonSemiTrailer_m: 12.0,
  /** Största avstånd kopplingstapp (kingpin) → bakkant på påhängsvagn (17 § 4 / 17 f § 3) [m] */
  maxKingpinToRear_m: 12.0,
  /** Största horisontella avstånd kopplingstapp → varje punkt på framkanten av påhängsvagn (17 § 5 / 17 f § 4) [m] */
  maxKingpinToFront_m: 2.04,
  /** Sammanlagd lastlängd bakom förarhytten i > 24–25,25 m fordonståg (17 § 6) [m] */
  ems1MaxCargoLength_m: 21.86,
  /** Yttre avstånd lastutrymmets framkant → bakkant i > 24–25,25 m fordonståg (17 § 7) [m] */
  ems1MaxOuterCargoSpan_m: 22.9,
  /** Sammanlagd lastlängd bakom förarhytten i > 25,25–34,5 m fordonståg (17 f § 5) [m] */
  hctMaxCargoLength_m: 29.25,
  /** Största fordonsbredd för vanlig påbyggnad i > 24 m modulsystemet (17 § 8 / 17 f § 6) [m] */
  maxWidthStandard_m: 2.55,
  /** Största bredd för temperaturkontrollerad påbyggnad (17 § 9 / 17 f § 7) samt allmän breddgräns ≤ 24 m (15 §) [m] */
  maxWidthThermo_m: 2.6,
  /** Vändcirkelkrav för varje ingående motordrivet fordon (4 kap. 17 § 10): yttre radie [m] */
  turnCircleOuter_m: 12.5,
  /** Vändcirkelkrav för varje ingående motordrivet fordon (4 kap. 17 § 10): inre radie [m] */
  turnCircleInner_m: 5.3,
  source17: trfSrc('4 kap. 17 §'),
  source17_10: trfSrc('4 kap. 17 § 10'),
  source17f: trfSrc('4 kap. 17 f §'),
  source15: trfSrc('4 kap. 15 §'),
} as const;

/** Tekniska krav för fordonståg > 25,25 m upp till 34,5 m enligt TSFS 2025:17 (samt skyltändring TSFS 2026:74). */
export const TSFS_2025_17_HCT = {
  /** 5 §: Minsta antal axlar på lastbilen resp. ingående släpvagnar */
  minTractorAxles: 3,
  minTrailerAxles: 2,
  /** 6 §: Högsta fart [km/h] där annan axel än framaxel får vara styrande */
  maxNonFrontSteerSpeed_kmh: 40,
  /** 12 §: Bruttoviktsgräns över vilken dragfordonet måste ha minst 2 drivaxlar och ≥ 310 kW [kg] */
  heavyGrossThreshold_kg: 64_000,
  minDrivenAxlesOver64t: 2,
  minEnginePowerOver64t_kW: 310,
  /** 2 §: Max avstånd kopplingstapp → bakkant på link-påhängsvagn i B-dubbel [m] */
  maxBdoubleLinkLength_m: 12.0,
  /** 14 §: A-dubbel främre påhängsvagn, minsta kingpin → 1:a axel [m] (2 axlar / 3 axlar) */
  aDoubleFrontSemi2AxMinKingpinToA1_m: 7.7,
  aDoubleFrontSemi3AxMinKingpinToA1_m: 7.0,
  /** 15 §: A-dubbel främre påhängsvagn, största sista axel → bygelkoppling [m] */
  aDoubleFrontSemiMaxLastAxleToCoupling_m: 1.4,
  /** 17, 26, 35 §§: Bakre påhängsvagn, minsta kingpin → 1:a axel [m] */
  rearSemiMinKingpinToA1_m: 6.2,
  /** 24, 38 §§: AB-/C-dubbel lastbil, största avstånd bygelkoppling → bakkant / sista axel → bygelkoppling [m] */
  truckMaxCouplingOverhang_m: 0.8,
  /** 34 §: B-dubbel link-påhängsvagn, gräns under vilken 1:a axeln måste vara lyftbar [m] */
  bDoubleLinkLiftThreshold_m: 7.0,
  /** 39–40 §§: C-dubbel släpkärror */
  cDoubleMinAxles: 3,
  cDoubleMaxHeight_m: 4.0,
  cDoubleMinEyeToAxleCenter_m: 6.6,
  cDoubleMaxCargoLength_m: 7.82,
  cDoubleFrontMaxAxleCenterToCoupling_m: 2.1,
  /** Kopplingsvärden: 19–22 §§ (A-dubbel), 37 § (B-dubbel) */
  aDoubleMinD_kN: 130,
  aDoubleRearMinDc_kN: 120,
  aDoubleRearMinV_kN: 32,
  bDoubleMinD_kN: 135,
  /** Tillåtna kombinationstyper för längd > 25,25 m enligt TSFS 2025:17 4 § */
  allowedOver2525m: ['a_double', 'ab_double', 'b_double', 'c_double', 'nordic_combination'] as readonly EmsCombinationKind[],
  source: tsfsSrc('12 § m.fl.'),
  signAmendment2026: {
    ref: 'TSFS 2026:74 (ändrar 11 § skyltning "34 m / EMS2", ikraft 2026-07-14)',
    url: TSFS_2026_74_URL,
  },
} as const;

/** Tekniska krav för fordonståg > 64 t och längd ≤ 25,25 m enligt TSFS 2018:40 (konsoliderad t.o.m. TSFS 2023:44). */
export const TSFS_2018_40 = {
  grossThreshold_kg: 64_000,
  maxLength_m: 25.25,
  /** 7 §: Statisk vältstabilitet enligt ECE-R111 */
  minTiltTable_deg: 19.6,
  minLateralAccel_ms2: 3.5,
  /** 8 §: Dynamisk stabilitet i 80 km/h (ISO 14791:2000) */
  maxRwa80: 2.4,
  minDamping80: 0.15,
  /** 9 §: Maximal spåravvikelse på rak väg (5 % tvärfall, ≥ 1 000 m) */
  maxStraightTrackingDev_m: 0.4,
  /** 10 §: Parkeringsbroms i 12 % lutning vid μ = 0,8 */
  parkingBrakeGrade_pct: 12,
  parkingBrakeMu: 0.8,
  /** 13 §: Motoreffekt: 5 kW/t t.o.m. 44 t + 2 kW/t för 44–64 t; minst 70 km/h i 1 % motlut */
  powerBase_kWPerT: 5,
  powerBaseCap_t: 44,
  powerExtra_kWPerT: 2,
  powerExtraCap_t: 64,
  minSpeed1PctGrade_kmh: 70,
  /** 14 §: Start i motlut: (EU) 1230/2012 vid μ = 0,8 eller ≥ 20 % av bruttovikten på drivande axlar */
  minDrivenAxleShare: 0.2,
  source: tsfs2018Src('1–14 §§'),
} as const;

export const HCT_COMBINATION_LABELS: Record<EmsCombinationKind, string> = {
  solo: 'Enskilt fordon',
  semi_165: 'Dragbil + påhängsvagn',
  center_axle_train: 'Lastbil + centralaxelkärra',
  full_trailer_24_2525: 'Lastbil + fullsläp (≤ 25,25 m)',
  nordic_combination: 'Nordisk kombination (lastbil + dolly + påhängsvagn)',
  b_double: 'B-dubbel (dragbil + link-trailer + påhängsvagn)',
  a_double: 'A-dubbel (dragbil + påhängsvagn + dolly + påhängsvagn)',
  ab_double: 'AB-dubbel (lastbil + dolly + link-trailer + påhängsvagn)',
  c_double: 'C-dubbel (lastbil + två centralaxelkärror)',
};

export interface HctCheck {
  id: string;
  label: string;
  value: number | null;
  limit: number | null;
  unit: 'm' | 'kg' | 'kW' | 'st' | 'kN' | 'm/s²' | '%' | '';
  status: CheckStatus;
  message: string;
  source: string;
}

export interface HctUnitGeometryInput {
  /** A-dubbel 13–16 §§ */
  frontSemiAxleCount?: number | null;
  frontSemiKingpinToFirstAxle_m?: number | null;
  frontSemiLastAxleToCoupling_m?: number | null;
  frontSemiLiftableFirstAxle?: boolean | null;
  frontSemiSteeredLastAxle?: boolean | null;
  /** A-/AB-/B-dubbel 17, 26, 35 §§ */
  rearSemiKingpinToFirstAxle_m?: number | null;
  /** B-dubbel / AB-dubbel 2, 25, 33–34 §§ */
  linkAxleCount?: number | null;
  linkKingpinToFirstAxle_m?: number | null;
  linkKingpinToRear_m?: number | null;
  linkLiftableFirstAxle?: boolean | null;
  linkSteeredLastAxle?: boolean | null;
  /** AB-/C-dubbel 24, 38 §§ */
  truckCouplingToRear_m?: number | null;
  truckLastAxleToCoupling_m?: number | null;
  /** C-dubbel 39–40 §§ */
  cartMinAxleCount?: number | null;
  cartMaxHeight_m?: number | null;
  cartMinEyeToAxleCenter_m?: number | null;
  cartMaxCargoLength_m?: number | null;
  frontCartAxleToCoupling_m?: number | null;
}

export interface HctEvaluationInput {
  combinationKind: EmsCombinationKind;
  routeAllowance: HctRouteAllowance;
  roadClass: RoadClass;
  totalLength_m: number | null;
  cargoLength_m?: number | null;
  /** Yttre avstånd lastutrymmets framkant → bakkant (TrF 4 kap. 17 § 7, endast > 24–25,25 m) */
  outerCargoSpan_m?: number | null;
  /** Ingående motordrivet fordons längd [m] (TrF 4 kap. 17 § 2 / 17 f § 1: ≤ 12,0 m) */
  motorVehicleLength_m?: number | null;
  /** Längd på ingående släpvagn utom påhängsvagn [m] (TrF 4 kap. 17 § 3 / 17 f § 2: ≤ 12,0 m) */
  nonSemiTrailerLength_m?: number | null;
  /** Största avstånd kopplingstapp → bakkant på ingående påhängsvagn [m] (17 § 4 / 17 f § 3: ≤ 12,0 m) */
  maxKingpinToRear_m?: number | null;
  /** Största horisontella radie kopplingstapp → framhörn på påhängsvagn [m] (17 § 5 / 17 f § 4: ≤ 2,04 m) */
  maxKingpinToFrontRadius_m?: number | null;
  width_m?: number | null;
  /** Explicit temperaturkontroll (true = tillåter 2,60 m, false = max 2,55 m i > 24 m tåg, null = okänt → indeterminate vid 2,56–2,60 m) */
  isTemperatureControlled?: boolean | null;
  trainGross_kg: number;
  drivenAxleCount: number;
  /** Total belastning på drivande axlar [kg] (för TSFS 2018:40 14 § ≥ 20 % av tågvikten) */
  drivenAxleLoad_kg?: number | null;
  enginePower_kW: number | null;
  /** TSFS 2025:17 generella krav (5, 6, 7, 9 §§) — undefined = ej efterfrågat, null = okänt i profil → indeterminate */
  tractorAxleCount?: number | null;
  minTrailerAxleCount?: number | null;
  /** Finns styrande axel utöver framaxel över 40 km/h (TSFS 2025:17 6 §)? false = OK, true = OVER, null = okänt */
  hasNonFrontSteerOver40?: boolean | null;
  /** Har fordon med ≤ 3 axlar stabilitetssystem ESC (TSFS 2025:17 7 §)? */
  hasEsc?: boolean | null;
  /** Har samtliga fordon EBS med ABS och bromsanpassning (TSFS 2025:17 9 §)? */
  hasEbs?: boolean | null;
  /** Dragfordonets kopplingsvärden [kN] (för TSFS 2025:17 19, 28, 37, 42, 44 §§) */
  tractorCouplingD_kN?: number | null;
  tractorCouplingDc_kN?: number | null;
  tractorCouplingV_kN?: number | null;
  /**
   * Uppdragspremiss (spelpremiss, aldrig påhittad fordonsdata): true om fordonstågets kopplingsanordningar
   * uttryckligen förutsätts uppfylla alternativet TSFS 2019:127 enligt TSFS 2025:17 18 / 36 / 43 §§.
   */
  couplingMeetsTsfs2019_127?: boolean | null;
  /** Detaljerad enhetsgeometri för TSFS 2025:17 13–17, 24–26, 33–35, 38–40 §§ */
  unitGeometry?: HctUnitGeometryInput;
  /** TSFS 2018:40 (> 64 t och ≤ 25,25 m): statisk/dynamisk stabilitet, parkeringsbroms och EU 1230/2012 backstart */
  staticStabilityAy_ms2?: number | null;
  tiltTableAngle_deg?: number | null;
  hasRollStabilitySystem?: boolean | null;
  rwa80?: number | null;
  parkingBrake12PctOk?: boolean | null;
  hillStartEu1230Ok?: boolean | null;
}

export interface HctEvaluationResult {
  status: CheckStatus;
  maxAllowedLength_m: number;
  isOver2525m: boolean;
  checks: HctCheck[];
}

const maxStatus = (value: number | null, limit: number, tol = 1e-6): CheckStatus => {
  if (value === null || !Number.isFinite(value)) return 'indeterminate';
  if (value > limit + tol) return 'over';
  if (limit - value < 0.02 * limit) return 'near';
  return 'ok';
};

const minStatus = (value: number | null, limit: number, tol = 1e-6): CheckStatus => {
  if (value === null || !Number.isFinite(value)) return 'indeterminate';
  if (value < limit - tol) return 'over';
  return 'ok';
};

/** Erforderlig motoreffekt [kW] enligt TSFS 2018:40 13 § (5 kW/t upp till 44 t + 2 kW/t för 44–64 t). */
export function requiredPowerTsfs2018_40_kW(trainGross_kg: number): number {
  const t = Math.max(0, trainGross_kg / 1000);
  const baseT = Math.min(t, TSFS_2018_40.powerBaseCap_t);
  const extraT = Math.max(0, Math.min(t, TSFS_2018_40.powerExtraCap_t) - TSFS_2018_40.powerBaseCap_t);
  return baseT * TSFS_2018_40.powerBase_kWPerT + extraT * TSFS_2018_40.powerExtra_kWPerT;
}

/**
 * Pröva fordonstågets längd, bredd, delmått, TSFS 2018:40 (> 64 t och ≤ 25,25 m)
 * samt TSFS 2025:17 (> 25,25 m upp till 34,5 m).
 */
export function evaluateHct(inp: HctEvaluationInput): HctEvaluationResult {
  // F12: På allmän väg ('public_road' / 'ems1_2525m') gäller 25,25 m enligt 4 kap. 17 § när villkoren 1–11 uppfylls.
  // Endast lokal trafikföreskrift ('local_max_24m' / 'standard_24m') begränsar till 24,0 m; 'hct_345m' ger 34,5 m (17 f §).
  const maxAllowedLength_m =
    inp.routeAllowance === 'hct_345m'
      ? TRF_LENGTH_LIMITS.hct_m
      : inp.routeAllowance === 'public_road' || inp.routeAllowance === 'ems1_2525m'
        ? TRF_LENGTH_LIMITS.ems1_m
        : TRF_LENGTH_LIMITS.standard_m;

  const checks: HctCheck[] = [];
  const isOver24m = inp.totalLength_m !== null && inp.totalLength_m > TRF_LENGTH_LIMITS.standard_m + 1e-6;
  const isOver2525m = inp.totalLength_m !== null && inp.totalLength_m > TRF_LENGTH_LIMITS.ems1_m + 1e-6;
  const isEms1Range = isOver24m && !isOver2525m;

  // 1. Totallängd mot tillåten längd (24,0 m lokal / 25,25 m allmän väg 17 § / 34,5 m HCT-vägnät 17 f §)
  const lenStatus = maxStatus(inp.totalLength_m, maxAllowedLength_m);
  const roadLabel =
    inp.routeAllowance === 'hct_345m'
      ? 'HCT-vägnät (17 f §)'
      : inp.routeAllowance === 'public_road' || inp.routeAllowance === 'ems1_2525m'
        ? 'Allmän väg (17 §)'
        : 'Lokal max 24 m';
  checks.push({
    id: 'hct.length.total',
    label: `Totallängd (${roadLabel})`,
    value: inp.totalLength_m,
    limit: maxAllowedLength_m,
    unit: 'm',
    status: lenStatus,
    message:
      inp.totalLength_m === null
        ? 'Fordonstågets totallängd saknas – kan inte fastställas.'
        : lenStatus === 'over'
          ? `Fordonståget (${inp.totalLength_m.toFixed(2).replace('.', ',')} m) överskrider tillåten längd ${maxAllowedLength_m.toFixed(2).replace('.', ',')} m.`
          : '',
    source: inp.routeAllowance === 'hct_345m' ? TRF_LENGTH_LIMITS.source17f.ref : TRF_LENGTH_LIMITS.source17.ref,
  });

  // 2. F13: Sammanlagd lastlängd bakom förarhytten — prövas ENDAST när totallängd > 24,0 m (17 § 6 resp. 17 f § 5)!
  if (inp.cargoLength_m !== undefined && isOver24m) {
    const cargoLim = isOver2525m ? TRF_LENGTH_LIMITS.hctMaxCargoLength_m : TRF_LENGTH_LIMITS.ems1MaxCargoLength_m;
    const cStatus = maxStatus(inp.cargoLength_m, cargoLim);
    checks.push({
      id: 'hct.length.cargo',
      label: `Sammanlagd lastlängd (${isOver2525m ? '17 f § 5' : '17 § 6'})`,
      value: inp.cargoLength_m,
      limit: cargoLim,
      unit: 'm',
      status: cStatus,
      message:
        inp.cargoLength_m === null
          ? 'Sammanlagd lastlängd saknas – kan inte fastställas.'
          : cStatus === 'over'
            ? `Lastlängden överskrider ${cargoLim.toFixed(2).replace('.', ',')} m.`
            : '',
      source: isOver2525m ? TRF_LENGTH_LIMITS.source17f.ref : TRF_LENGTH_LIMITS.source17.ref,
    });
  }

  // 2b. F13: Yttre lastavstånd 22,9 m (17 § 7, gäller ENDAST i > 24,0–25,25 m)
  if (inp.outerCargoSpan_m !== undefined && isEms1Range) {
    const oStatus = maxStatus(inp.outerCargoSpan_m, TRF_LENGTH_LIMITS.ems1MaxOuterCargoSpan_m);
    checks.push({
      id: 'hct.length.outerCargoSpan',
      label: 'Yttre avstånd lastutrymme (17 § 7)',
      value: inp.outerCargoSpan_m,
      limit: TRF_LENGTH_LIMITS.ems1MaxOuterCargoSpan_m,
      unit: 'm',
      status: oStatus,
      message:
        inp.outerCargoSpan_m === null
          ? 'Yttre avstånd för lastutrymmet saknas – kan inte fastställas.'
          : oStatus === 'over'
            ? `Yttre lastavstånd överskrider 22,9 m.`
            : '',
      source: TRF_LENGTH_LIMITS.source17.ref,
    });
  }

  // 2c. F13: Delmått i 17 § 2–5 (> 24–25,25 m) och 17 f § 1–4 (> 25,25–34,5 m)
  if (isOver24m) {
    const dimSrc = isOver2525m ? TRF_LENGTH_LIMITS.source17f.ref : TRF_LENGTH_LIMITS.source17.ref;
    if (inp.motorVehicleLength_m !== undefined) {
      const st = maxStatus(inp.motorVehicleLength_m, TRF_LENGTH_LIMITS.maxMotorVehicle_m);
      checks.push({
        id: 'hct.length.motorVehicle',
        label: `Motordrivet fordons längd (${isOver2525m ? '17 f § 1' : '17 § 2'})`,
        value: inp.motorVehicleLength_m,
        limit: TRF_LENGTH_LIMITS.maxMotorVehicle_m,
        unit: 'm',
        status: st,
        message: st === 'over' ? 'Ingående motordrivet fordon får vara högst 12,0 m.' : '',
        source: dimSrc,
      });
    }
    if (inp.nonSemiTrailerLength_m !== undefined) {
      const st = maxStatus(inp.nonSemiTrailerLength_m, TRF_LENGTH_LIMITS.maxNonSemiTrailer_m);
      checks.push({
        id: 'hct.length.nonSemiTrailer',
        label: `Släpvagnslängd utom påhängsvagn (${isOver2525m ? '17 f § 2' : '17 § 3'})`,
        value: inp.nonSemiTrailerLength_m,
        limit: TRF_LENGTH_LIMITS.maxNonSemiTrailer_m,
        unit: 'm',
        status: st,
        message: st === 'over' ? 'Ingående släpvagn (utom påhängsvagn) får vara högst 12,0 m.' : '',
        source: dimSrc,
      });
    }
    if (inp.maxKingpinToRear_m !== undefined) {
      const st = maxStatus(inp.maxKingpinToRear_m, TRF_LENGTH_LIMITS.maxKingpinToRear_m);
      checks.push({
        id: 'hct.length.kingpinToRear',
        label: `Kopplingstapp → bakkant påhängsvagn (${isOver2525m ? '17 f § 3' : '17 § 4'})`,
        value: inp.maxKingpinToRear_m,
        limit: TRF_LENGTH_LIMITS.maxKingpinToRear_m,
        unit: 'm',
        status: st,
        message: st === 'over' ? 'Avståndet kopplingstapp → bakkant överstiger 12,0 m.' : '',
        source: dimSrc,
      });
    }
    if (inp.maxKingpinToFrontRadius_m !== undefined) {
      const st = maxStatus(inp.maxKingpinToFrontRadius_m, TRF_LENGTH_LIMITS.maxKingpinToFront_m);
      checks.push({
        id: 'hct.length.kingpinToFront',
        label: `Kopplingstapp → framkant påhängsvagn (${isOver2525m ? '17 f § 4' : '17 § 5'})`,
        value: inp.maxKingpinToFrontRadius_m,
        limit: TRF_LENGTH_LIMITS.maxKingpinToFront_m,
        unit: 'm',
        status: st,
        message: st === 'over' ? 'Horisontellt avstånd kopplingstapp → framhörn överstiger 2,04 m.' : '',
        source: dimSrc,
      });
    }
  }

  // 3. F11: Fordonsbredd (≤ 24 m: 2,60 m per 15 §; > 24 m: 2,55 m standard, 2,60 m ENDAST temperaturkontrollerat per 17 § 8–9 / 17 f § 6–7)
  if (inp.width_m !== undefined) {
    if (!isOver24m) {
      const wLim = TRF_LENGTH_LIMITS.maxWidthThermo_m;
      const wStatus = maxStatus(inp.width_m, wLim);
      checks.push({
        id: 'hct.width',
        label: 'Fordonsbredd (allmän väg, 15 §)',
        value: inp.width_m,
        limit: wLim,
        unit: 'm',
        status: wStatus,
        message:
          inp.width_m === null
            ? 'Fordonsbredd saknas – kan inte fastställas.'
            : wStatus === 'over'
              ? 'Bredden överskrider 2,60 m.'
              : '',
        source: TRF_LENGTH_LIMITS.source15.ref,
      });
    } else {
      const wSrc = isOver2525m ? TRF_LENGTH_LIMITS.source17f.ref : TRF_LENGTH_LIMITS.source17.ref;
      const w = inp.width_m;
      let wStatus: CheckStatus;
      let wLim = inp.isTemperatureControlled === true ? TRF_LENGTH_LIMITS.maxWidthThermo_m : TRF_LENGTH_LIMITS.maxWidthStandard_m;
      let wMsg = '';
      if (w === null || !Number.isFinite(w)) {
        wStatus = 'indeterminate';
        wMsg = 'Fordonsbredd saknas – kan inte fastställas.';
      } else if (w > TRF_LENGTH_LIMITS.maxWidthThermo_m + 1e-6) {
        wStatus = 'over';
        wMsg = `Bredden (${w.toFixed(2).replace('.', ',')} m) överskrider högsta tillåtna 2,60 m.`;
      } else if (w > TRF_LENGTH_LIMITS.maxWidthStandard_m + 1e-6) {
        if (inp.isTemperatureControlled === true) {
          wLim = TRF_LENGTH_LIMITS.maxWidthThermo_m;
          wStatus = maxStatus(w, wLim);
        } else if (inp.isTemperatureControlled === false) {
          wLim = TRF_LENGTH_LIMITS.maxWidthStandard_m;
          wStatus = 'over';
          wMsg = `Bredd ${w.toFixed(2).replace('.', ',')} m kräver temperaturkontrollerad påbyggnad (max 2,55 m för vanlig kaross enligt ${isOver2525m ? '17 f § 6' : '17 § 8'}).`;
        } else {
          wLim = TRF_LENGTH_LIMITS.maxWidthStandard_m;
          wStatus = 'indeterminate';
          wMsg = `Bredd ${w.toFixed(2).replace('.', ',')} m (> 2,55 m): uppgift om temperaturkontrollerad påbyggnad saknas – kan inte fastställas.`;
        }
      } else {
        wStatus = maxStatus(w, wLim);
      }
      checks.push({
        id: 'hct.width',
        label: `Fordonsbredd (${inp.isTemperatureControlled === true ? 'temp.-kontrollerat' : inp.isTemperatureControlled === false ? 'standard' : 'temp.-kontroll okänd'})`,
        value: w,
        limit: wLim,
        unit: 'm',
        status: wStatus,
        message: wMsg,
        source: wSrc,
      });
    }
  }

  // 4. F14: TSFS 2018:40 – fordonståg med bruttovikt > 64 t och längd ≤ 25,25 m
  if (!isOver2525m && inp.trainGross_kg > TSFS_2018_40.grossThreshold_kg + 1e-6) {
    // 13 §: Motoreffekt 5 kW/t upp till 44 t + 2 kW/t för 44–64 t (= 260 kW vid 64 t)
    const reqKw = requiredPowerTsfs2018_40_kW(inp.trainGross_kg);
    const pwrSt = minStatus(inp.enginePower_kW, reqKw);
    checks.push({
      id: 'tsfs2018.13.power',
      label: 'Motoreffekt > 64 t (≤ 25,25 m, TSFS 2018:40 13 §)',
      value: inp.enginePower_kW,
      limit: reqKw,
      unit: 'kW',
      status: pwrSt,
      message:
        inp.enginePower_kW === null
          ? 'Motoreffekt saknas – 13 § kan inte fastställas.'
          : pwrSt === 'over'
            ? `Motoreffekt ${Math.round(inp.enginePower_kW)} kW understiger kravet ${Math.round(reqKw)} kW (5 kW/t t.o.m. 44 t + 2 kW/t 44–64 t).`
            : 'Dessutom krävs ≥ 70 km/h i 1 % motlut enligt 13 §.',
      source: tsfs2018Src('13 §').ref,
    });

    // 14 §: Start i motlut — drivaxlar ≥ 20 % av bruttovikt ELLER (EU) 1230/2012 vid μ = 0,8
    const driveShare =
      inp.drivenAxleLoad_kg != null && inp.trainGross_kg > 0
        ? inp.drivenAxleLoad_kg / inp.trainGross_kg
        : null;
    let startSt: CheckStatus;
    let startMsg: string;
    if (driveShare !== null && driveShare >= TSFS_2018_40.minDrivenAxleShare - 1e-6) {
      startSt = 'ok';
      startMsg = `Drivaxlarna bär ${(driveShare * 100).toFixed(1).replace('.', ',')} % (≥ 20 %) av tågvikten (14 § punkt 2).`;
    } else if (inp.hillStartEu1230Ok === true) {
      startSt = 'ok';
      startMsg = 'Uppfyller backstartskravet enligt (EU) 1230/2012 (14 § punkt 1).';
    } else if (inp.hillStartEu1230Ok === false && driveShare !== null && driveShare < TSFS_2018_40.minDrivenAxleShare) {
      startSt = 'over';
      startMsg = `Drivaxlarna bär endast ${(driveShare * 100).toFixed(1).replace('.', ',')} % (< 20 %) och uppfyller ej (EU) 1230/2012.`;
    } else {
      startSt = 'indeterminate';
      startMsg =
        driveShare !== null
          ? `Drivaxlarna bär ${(driveShare * 100).toFixed(1).replace('.', ',')} % (< 20 %, 14 § punkt 2 ej uppfylld); backstart enligt (EU) 1230/2012 (punkt 1) kan inte fastställas.`
          : 'Drivaxelandel och backstartsintyg (EU) 1230/2012 saknas – 14 § kan inte fastställas.';
    }
    checks.push({
      id: 'tsfs2018.14.hillStart',
      label: 'Start i motlut > 64 t (TSFS 2018:40 14 §)',
      value: driveShare !== null ? Math.round(driveShare * 1000) / 10 : null,
      limit: 20,
      unit: '%',
      status: startSt,
      message: startMsg,
      source: tsfs2018Src('14 §').ref,
    });

    // 7 §: Statisk stabilitet (≥ 3,5 m/s² eller ≥ 19,6° vridbord, eller vältstabilitetssystem)
    if (
      inp.staticStabilityAy_ms2 !== undefined ||
      inp.tiltTableAngle_deg !== undefined ||
      inp.hasRollStabilitySystem !== undefined
    ) {
      let st7: CheckStatus = 'indeterminate';
      let msg7 = 'Statisk vältstabilitet enligt ECE-R111 saknas – 7 § kan inte fastställas.';
      const ayOk = inp.staticStabilityAy_ms2 != null && inp.staticStabilityAy_ms2 >= TSFS_2018_40.minLateralAccel_ms2 - 1e-6;
      const tiltOk = inp.tiltTableAngle_deg != null && inp.tiltTableAngle_deg >= TSFS_2018_40.minTiltTable_deg - 1e-6;
      if (ayOk || tiltOk || inp.hasRollStabilitySystem === true) {
        st7 = 'ok';
        msg7 = '';
      } else if (
        (inp.staticStabilityAy_ms2 != null && !ayOk && inp.hasRollStabilitySystem === false) ||
        (inp.tiltTableAngle_deg != null && !tiltOk && inp.hasRollStabilitySystem === false)
      ) {
        st7 = 'over';
        msg7 = 'Understiger 3,5 m/s² (19,6° vridbord) och saknar stabilitetssystem mot vältning.';
      }
      checks.push({
        id: 'tsfs2018.7.staticStability',
        label: 'Statisk vältstabilitet > 64 t (TSFS 2018:40 7 §)',
        value: inp.staticStabilityAy_ms2 ?? null,
        limit: TSFS_2018_40.minLateralAccel_ms2,
        unit: 'm/s²',
        status: st7,
        message: msg7,
        source: tsfs2018Src('7 §').ref,
      });
    }

    // 8 §: Dynamisk stabilitet i 80 km/h (RWA ≤ 2,4)
    if (inp.rwa80 !== undefined) {
      const rwaSt = maxStatus(inp.rwa80, TSFS_2018_40.maxRwa80);
      checks.push({
        id: 'tsfs2018.8.rwa',
        label: 'Dynamisk bakåtförstärkning RWA i 80 km/h (TSFS 2018:40 8 §)',
        value: inp.rwa80,
        limit: TSFS_2018_40.maxRwa80,
        unit: '',
        status: rwaSt,
        message:
          inp.rwa80 === null
            ? 'ISO 14791 RWA i 80 km/h saknas – 8 § kan inte fastställas.'
            : rwaSt === 'over'
              ? `RWA ${inp.rwa80.toFixed(2).replace('.', ',')} överskrider gränsen 2,4.`
              : '',
        source: tsfs2018Src('8 §').ref,
      });
    }

    // 10 §: Parkeringsbroms i 12 % lutning vid μ = 0,8
    if (inp.parkingBrake12PctOk !== undefined) {
      const pkSt: CheckStatus =
        inp.parkingBrake12PctOk === true ? 'ok' : inp.parkingBrake12PctOk === false ? 'over' : 'indeterminate';
      checks.push({
        id: 'tsfs2018.10.parkingBrake',
        label: 'Parkeringsbroms i 12 % backe (TSFS 2018:40 10 §)',
        value: inp.parkingBrake12PctOk === true ? 12 : inp.parkingBrake12PctOk === false ? 0 : null,
        limit: 12,
        unit: '%',
        status: pkSt,
        message:
          pkSt === 'indeterminate'
            ? 'Parkeringsbromsens hållkraft för > 64 t i 12 % (μ = 0,8) saknas – 10 § kan inte fastställas.'
            : pkSt === 'over'
              ? 'Parkeringsbromsen håller ej fordonståget i 12 % lutning vid μ = 0,8.'
              : '',
        source: tsfs2018Src('10 §').ref,
      });
    }
  }

  // 5. Kombinationstyp & tekniska krav för fordonståg > 25,25 m (TSFS 2025:17 + TSFS 2026:74)
  if (isOver2525m) {
    const allowedCombo = TSFS_2025_17_HCT.allowedOver2525m.includes(inp.combinationKind);
    checks.push({
      id: 'hct.combination.kind',
      label: 'Godkänd HCT-kombination (> 25,25 m)',
      value: allowedCombo ? 1 : 0,
      limit: 1,
      unit: 'st',
      status: allowedCombo ? 'ok' : 'over',
      message: allowedCombo
        ? `${HCT_COMBINATION_LABELS[inp.combinationKind]} ingår i TSFS 2025:17 4 § (skyltkrav 11 §, ändrad genom TSFS 2026:74 fr.o.m. 2026-07-14).`
        : `${HCT_COMBINATION_LABELS[inp.combinationKind]} är inte tillåten som fordonståg över 25,25 m.`,
      source: tsfsSrc('4 §').ref,
    });

    // 5 §: Lastbilen ≥ 3 axlar, släpvagnar ≥ 2 axlar
    if (inp.tractorAxleCount !== undefined) {
      const st = minStatus(inp.tractorAxleCount, TSFS_2025_17_HCT.minTractorAxles);
      checks.push({
        id: 'tsfs2025.5.tractorAxles',
        label: 'Antal axlar på lastbilen (TSFS 2025:17 5 §)',
        value: inp.tractorAxleCount,
        limit: TSFS_2025_17_HCT.minTractorAxles,
        unit: 'st',
        status: st,
        message: st === 'over' ? 'Lastbilen ska ha minst 3 axlar.' : '',
        source: tsfsSrc('5 §').ref,
      });
    }
    if (inp.minTrailerAxleCount !== undefined) {
      const st = minStatus(inp.minTrailerAxleCount, TSFS_2025_17_HCT.minTrailerAxles);
      checks.push({
        id: 'tsfs2025.5.trailerAxles',
        label: 'Minsta axelantal per släpvagn (TSFS 2025:17 5 §)',
        value: inp.minTrailerAxleCount,
        limit: TSFS_2025_17_HCT.minTrailerAxles,
        unit: 'st',
        status: st,
        message: st === 'over' ? 'Varje ingående släpvagn ska ha minst 2 axlar.' : '',
        source: tsfsSrc('5 §').ref,
      });
    }

    // 6 §: Ingen axel utom lastbilens framaxel/framaxlar får vara styrande > 40 km/h
    if (inp.hasNonFrontSteerOver40 !== undefined) {
      const st: CheckStatus =
        inp.hasNonFrontSteerOver40 === false ? 'ok' : inp.hasNonFrontSteerOver40 === true ? 'over' : 'indeterminate';
      checks.push({
        id: 'tsfs2025.6.steerOver40',
        label: 'Styrande bak-/stödaxel > 40 km/h (TSFS 2025:17 6 §)',
        value: inp.hasNonFrontSteerOver40 === false ? 0 : inp.hasNonFrontSteerOver40 === true ? 1 : null,
        limit: 0,
        unit: 'st',
        status: st,
        message:
          st === 'over'
            ? 'Ingen axel utom lastbilens framaxel får vara styrande över 40 km/h.'
            : st === 'indeterminate'
              ? 'Medstyrande bak-/stödaxel finns: uppgift om hastighetslåsning över 40 km/h saknas – kan inte fastställas.'
              : '',
        source: tsfsSrc('6 §').ref,
      });
    }

    // 7 §: Stabilitetssystem ESC (ECE-R13 ändr. 11 tillägg 3)
    if (inp.hasEsc !== undefined) {
      const st: CheckStatus = inp.hasEsc === true ? 'ok' : inp.hasEsc === false ? 'over' : 'indeterminate';
      checks.push({
        id: 'tsfs2025.7.esc',
        label: 'Stabilitetssystem ESC (TSFS 2025:17 7 §)',
        value: inp.hasEsc === true ? 1 : inp.hasEsc === false ? 0 : null,
        limit: 1,
        unit: 'st',
        status: st,
        message:
          st === 'indeterminate'
            ? 'Uppgift om stabilitetssystem (ECE-R13 ändr. 11 tillägg 3) saknas – kan inte fastställas.'
            : st === 'over'
              ? 'Fordon med högst 3 axlar saknar föreskrivet stabilitetssystem (ESC).'
              : '',
        source: tsfsSrc('7 §').ref,
      });
    }

    // 9 §: EBS med ABS och automatisk bromsanpassning (ECE-R13 ändr. 11)
    if (inp.hasEbs !== undefined) {
      const st: CheckStatus = inp.hasEbs === true ? 'ok' : inp.hasEbs === false ? 'over' : 'indeterminate';
      checks.push({
        id: 'tsfs2025.9.ebs',
        label: 'Elektroniskt bromssystem EBS (TSFS 2025:17 9 §)',
        value: inp.hasEbs === true ? 1 : inp.hasEbs === false ? 0 : null,
        limit: 1,
        unit: 'st',
        status: st,
        message:
          st === 'indeterminate'
            ? 'Uppgift om EBS/ABS/automatisk bromsanpassning saknas – kan inte fastställas.'
            : st === 'over'
              ? 'Samtliga fordon ska ha EBS med ABS och automatisk bromsanpassning.'
              : '',
        source: tsfsSrc('9 §').ref,
      });
    }

    // 12 §: Över 64 ton krävs minst två drivande axlar och minst 310 kW motoreffekt.
    // Tolkningsnot (ägarbeslut 2026-12-04): 4 § anger 5–11 §§ som generella och 12–23 §§ under A-dubbel,
    // men i föreskriftens text står 12 § före rubriken "Särskilda villkor för A-dubbel kombination" och
    // talar om "lastbilen" (inte bara "dragbil"). Simulatorn tillämpar därför konservativt 12 § på alla
    // HCT-kombinationer > 25,25 m med bruttovikt > 64 t (inkl. nordisk kombination).
    if (inp.trainGross_kg > TSFS_2025_17_HCT.heavyGrossThreshold_kg + 1e-6) {
      const axlesOk = inp.drivenAxleCount >= TSFS_2025_17_HCT.minDrivenAxlesOver64t;
      checks.push({
        id: 'hct.over64t.drivenAxles',
        label: 'Drivande axlar vid > 64 t (HCT)',
        value: inp.drivenAxleCount,
        limit: TSFS_2025_17_HCT.minDrivenAxlesOver64t,
        unit: 'st',
        status: axlesOk ? 'ok' : 'over',
        message: axlesOk
          ? `${inp.drivenAxleCount} drivande axlar uppfyller kravet på minst 2 drivaxlar över 64 ton.`
          : `Endast ${inp.drivenAxleCount} drivande axel – TSFS 2025:17 12 § kräver minst 2 drivande axlar över 64 ton.`,
        source: tsfsSrc('12 §').ref,
      });

      const pwrStatus: CheckStatus =
        inp.enginePower_kW === null
          ? 'indeterminate'
          : inp.enginePower_kW >= TSFS_2025_17_HCT.minEnginePowerOver64t_kW - 1e-6
            ? 'ok'
            : 'over';
      checks.push({
        id: 'hct.over64t.power',
        label: 'Motoreffekt vid > 64 t (HCT)',
        value: inp.enginePower_kW,
        limit: TSFS_2025_17_HCT.minEnginePowerOver64t_kW,
        unit: 'kW',
        status: pwrStatus,
        message:
          inp.enginePower_kW === null
            ? 'Motoreffekt saknas i profilen – kravet 310 kW över 64 ton kan inte fastställas.'
            : pwrStatus === 'over'
              ? `Motoreffekt ${Math.round(inp.enginePower_kW)} kW understiger minimikravet 310 kW över 64 ton.`
              : '',
        source: tsfsSrc('12 §').ref,
      });
    }

    // Särskilda geometriska villkor per kombinationstyp (13–17, 24–26, 33–35, 38–40 §§)
    const geo = inp.unitGeometry;
    if (geo) {
      if (inp.combinationKind === 'a_double') {
        if (geo.frontSemiSteeredLastAxle !== undefined) {
          const st: CheckStatus =
            geo.frontSemiSteeredLastAxle === true ? 'ok' : geo.frontSemiSteeredLastAxle === false ? 'over' : 'indeterminate';
          checks.push({
            id: 'tsfs2025.13.frontSemiSteer',
            label: 'Främre semi sista axel styrd ≤ 30 km/h (TSFS 2025:17 13 §)',
            value: geo.frontSemiSteeredLastAxle === true ? 1 : geo.frontSemiSteeredLastAxle === false ? 0 : null,
            limit: 1,
            unit: 'st',
            status: st,
            message: st === 'over' ? 'Främre påhängsvagnens sista axel ska vara medspårande/aktivt styrd upp till 30 km/h.' : '',
            source: tsfsSrc('13 §').ref,
          });
        }
        if (geo.frontSemiKingpinToFirstAxle_m !== undefined) {
          const nAx = geo.frontSemiAxleCount ?? 3;
          const lim =
            nAx === 2
              ? TSFS_2025_17_HCT.aDoubleFrontSemi2AxMinKingpinToA1_m
              : TSFS_2025_17_HCT.aDoubleFrontSemi3AxMinKingpinToA1_m;
          const st = minStatus(geo.frontSemiKingpinToFirstAxle_m, lim);
          checks.push({
            id: 'tsfs2025.14.frontSemiKingpinToA1',
            label: `Främre semi kopplingstapp → 1:a axel (TSFS 2025:17 14 §)`,
            value: geo.frontSemiKingpinToFirstAxle_m,
            limit: lim,
            unit: 'm',
            status: st,
            message: st === 'over' ? `Avståndet understiger ${lim.toFixed(1).replace('.', ',')} m för ${nAx}-axlig främre påhängsvagn.` : '',
            source: tsfsSrc('14 §').ref,
          });
        }
        if (geo.frontSemiLastAxleToCoupling_m !== undefined) {
          const lim = TSFS_2025_17_HCT.aDoubleFrontSemiMaxLastAxleToCoupling_m;
          const st = maxStatus(geo.frontSemiLastAxleToCoupling_m, lim);
          checks.push({
            id: 'tsfs2025.15.frontSemiLastAxleToCoupling',
            label: 'Främre semi sista axel → bygelkoppling (TSFS 2025:17 15 §)',
            value: geo.frontSemiLastAxleToCoupling_m,
            limit: lim,
            unit: 'm',
            status: st,
            message: st === 'over' ? 'Avståndet sista axel → bygelkoppling får inte överstiga 1,4 m.' : '',
            source: tsfsSrc('15 §').ref,
          });
        }
        if ((geo.frontSemiAxleCount ?? 3) >= 3 && geo.frontSemiLiftableFirstAxle !== undefined) {
          const st: CheckStatus =
            geo.frontSemiLiftableFirstAxle === true ? 'ok' : geo.frontSemiLiftableFirstAxle === false ? 'over' : 'indeterminate';
          checks.push({
            id: 'tsfs2025.16.frontSemiLiftableA1',
            label: 'Främre semi (≥ 3 axlar) lyftbar 1:a axel (TSFS 2025:17 16 §)',
            value: geo.frontSemiLiftableFirstAxle === true ? 1 : geo.frontSemiLiftableFirstAxle === false ? 0 : null,
            limit: 1,
            unit: 'st',
            status: st,
            message: st === 'over' ? 'Främre påhängsvagn med minst 3 axlar ska ha lyftbar första axel.' : '',
            source: tsfsSrc('16 §').ref,
          });
        }
        if (geo.rearSemiKingpinToFirstAxle_m !== undefined) {
          const st = minStatus(geo.rearSemiKingpinToFirstAxle_m, TSFS_2025_17_HCT.rearSemiMinKingpinToA1_m);
          checks.push({
            id: 'tsfs2025.17.rearSemiKingpinToA1',
            label: 'Bakre semi kopplingstapp → 1:a axel (TSFS 2025:17 17 §)',
            value: geo.rearSemiKingpinToFirstAxle_m,
            limit: TSFS_2025_17_HCT.rearSemiMinKingpinToA1_m,
            unit: 'm',
            status: st,
            message: st === 'over' ? 'Avståndet kopplingstapp → 1:a axel på bakre påhängsvagn ska vara minst 6,2 m.' : '',
            source: tsfsSrc('17 §').ref,
          });
        }
      } else if (inp.combinationKind === 'ab_double') {
        if (geo.truckCouplingToRear_m !== undefined) {
          const st = maxStatus(geo.truckCouplingToRear_m, TSFS_2025_17_HCT.truckMaxCouplingOverhang_m);
          checks.push({
            id: 'tsfs2025.24.truckCouplingToRear',
            label: 'Lastbil bygelkoppling → bakkant (TSFS 2025:17 24 §)',
            value: geo.truckCouplingToRear_m,
            limit: TSFS_2025_17_HCT.truckMaxCouplingOverhang_m,
            unit: 'm',
            status: st,
            message: st === 'over' ? 'Avståndet bygelkoppling → bakkant på lastbilen får inte överstiga 0,8 m.' : '',
            source: tsfsSrc('24 §').ref,
          });
        }
        if (geo.linkSteeredLastAxle !== undefined) {
          const st: CheckStatus = geo.linkSteeredLastAxle === true ? 'ok' : geo.linkSteeredLastAxle === false ? 'over' : 'indeterminate';
          checks.push({
            id: 'tsfs2025.25.linkSteer',
            label: 'Link-påhängsvagn sista axel styrd ≤ 30 km/h (TSFS 2025:17 25 §)',
            value: geo.linkSteeredLastAxle === true ? 1 : geo.linkSteeredLastAxle === false ? 0 : null,
            limit: 1,
            unit: 'st',
            status: st,
            message: st === 'over' ? 'Link-påhängsvagnens sista axel ska vara medspårande/aktivt styrd upp till 30 km/h.' : '',
            source: tsfsSrc('25 §').ref,
          });
        }
        if (geo.rearSemiKingpinToFirstAxle_m !== undefined) {
          const st = minStatus(geo.rearSemiKingpinToFirstAxle_m, TSFS_2025_17_HCT.rearSemiMinKingpinToA1_m);
          checks.push({
            id: 'tsfs2025.26.rearSemiKingpinToA1',
            label: 'Bakre semi kopplingstapp → 1:a axel (TSFS 2025:17 26 §)',
            value: geo.rearSemiKingpinToFirstAxle_m,
            limit: TSFS_2025_17_HCT.rearSemiMinKingpinToA1_m,
            unit: 'm',
            status: st,
            message: st === 'over' ? 'Avståndet kopplingstapp → 1:a axel på bakre påhängsvagn ska vara minst 6,2 m.' : '',
            source: tsfsSrc('26 §').ref,
          });
        }
      } else if (inp.combinationKind === 'b_double') {
        if (geo.linkKingpinToRear_m !== undefined) {
          const st = maxStatus(geo.linkKingpinToRear_m, TSFS_2025_17_HCT.maxBdoubleLinkLength_m);
          checks.push({
            id: 'tsfs2025.2.linkLength',
            label: 'Link-påhängsvagn koppling → bakkant (TSFS 2025:17 2 §)',
            value: geo.linkKingpinToRear_m,
            limit: TSFS_2025_17_HCT.maxBdoubleLinkLength_m,
            unit: 'm',
            status: st,
            message: st === 'over' ? 'Link-påhängsvagnens avstånd främre koppling → bakkant får vara högst 12,0 m.' : '',
            source: tsfsSrc('2 §').ref,
          });
        }
        if (geo.linkAxleCount !== undefined) {
          const st = minStatus(geo.linkAxleCount, 3);
          checks.push({
            id: 'tsfs2025.33.linkAxles',
            label: 'Link-påhängsvagn antal axlar (TSFS 2025:17 33 §)',
            value: geo.linkAxleCount,
            limit: 3,
            unit: 'st',
            status: st,
            message: st === 'over' ? 'Link-påhängsvagn i B-dubbel ska ha minst 3 axlar.' : '',
            source: tsfsSrc('33 §').ref,
          });
        }
        if (geo.linkSteeredLastAxle !== undefined) {
          const st: CheckStatus = geo.linkSteeredLastAxle === true ? 'ok' : geo.linkSteeredLastAxle === false ? 'over' : 'indeterminate';
          checks.push({
            id: 'tsfs2025.33.linkSteer',
            label: 'Link-påhängsvagn sista axel styrd ≤ 30 km/h (TSFS 2025:17 33 §)',
            value: geo.linkSteeredLastAxle === true ? 1 : geo.linkSteeredLastAxle === false ? 0 : null,
            limit: 1,
            unit: 'st',
            status: st,
            message: st === 'over' ? 'Link-påhängsvagnens sista axel ska vara medspårande/aktivt styrd upp till 30 km/h.' : '',
            source: tsfsSrc('33 §').ref,
          });
        }
        if (
          geo.linkKingpinToFirstAxle_m != null &&
          geo.linkKingpinToFirstAxle_m < TSFS_2025_17_HCT.bDoubleLinkLiftThreshold_m - 1e-6
        ) {
          const st: CheckStatus =
            geo.linkLiftableFirstAxle === true ? 'ok' : geo.linkLiftableFirstAxle === false ? 'over' : 'indeterminate';
          checks.push({
            id: 'tsfs2025.34.linkLiftableA1',
            label: 'Link-påhängsvagn lyftbar 1:a axel vid < 7,0 m (TSFS 2025:17 34 §)',
            value: geo.linkLiftableFirstAxle === true ? 1 : geo.linkLiftableFirstAxle === false ? 0 : null,
            limit: 1,
            unit: 'st',
            status: st,
            message: st === 'over' ? 'När kopplingstapp → 1:a axel på link är < 7,0 m ska första axeln vara lyftbar.' : '',
            source: tsfsSrc('34 §').ref,
          });
        }
        if (geo.rearSemiKingpinToFirstAxle_m !== undefined) {
          const st = minStatus(geo.rearSemiKingpinToFirstAxle_m, TSFS_2025_17_HCT.rearSemiMinKingpinToA1_m);
          checks.push({
            id: 'tsfs2025.35.rearSemiKingpinToA1',
            label: 'Bakre semi kopplingstapp → 1:a axel (TSFS 2025:17 35 §)',
            value: geo.rearSemiKingpinToFirstAxle_m,
            limit: TSFS_2025_17_HCT.rearSemiMinKingpinToA1_m,
            unit: 'm',
            status: st,
            message: st === 'over' ? 'Avståndet kopplingstapp → 1:a axel på bakre påhängsvagn ska vara minst 6,2 m.' : '',
            source: tsfsSrc('35 §').ref,
          });
        }
      } else if (inp.combinationKind === 'c_double') {
        if (geo.truckLastAxleToCoupling_m !== undefined) {
          const st = maxStatus(geo.truckLastAxleToCoupling_m, TSFS_2025_17_HCT.truckMaxCouplingOverhang_m);
          checks.push({
            id: 'tsfs2025.38.truckLastAxleToCoupling',
            label: 'Lastbil sista axel → bygelkoppling (TSFS 2025:17 38 §)',
            value: geo.truckLastAxleToCoupling_m,
            limit: TSFS_2025_17_HCT.truckMaxCouplingOverhang_m,
            unit: 'm',
            status: st,
            message: st === 'over' ? 'Avståndet sista axel → bygelkoppling får inte överstiga 0,8 m.' : '',
            source: tsfsSrc('38 §').ref,
          });
        }
        if (geo.cartMinAxleCount !== undefined) {
          const st = minStatus(geo.cartMinAxleCount, TSFS_2025_17_HCT.cDoubleMinAxles);
          checks.push({
            id: 'tsfs2025.39.cartAxles',
            label: 'Släpkärror antal axlar (TSFS 2025:17 39 § 1)',
            value: geo.cartMinAxleCount,
            limit: TSFS_2025_17_HCT.cDoubleMinAxles,
            unit: 'st',
            status: st,
            message: st === 'over' ? 'Varje släpkärra i C-dubbel ska ha minst 3 dubbelmonterade axlar.' : '',
            source: tsfsSrc('39 §').ref,
          });
        }
        if (geo.cartMaxHeight_m !== undefined) {
          const st = maxStatus(geo.cartMaxHeight_m, TSFS_2025_17_HCT.cDoubleMaxHeight_m);
          checks.push({
            id: 'tsfs2025.39.cartHeight',
            label: 'Släpkärror max höjd (TSFS 2025:17 39 § 2)',
            value: geo.cartMaxHeight_m,
            limit: TSFS_2025_17_HCT.cDoubleMaxHeight_m,
            unit: 'm',
            status: st,
            message: st === 'over' ? 'Släpkärror i C-dubbel får ha en höjd på högst 4,0 m.' : '',
            source: tsfsSrc('39 §').ref,
          });
        }
        if (geo.cartMinEyeToAxleCenter_m !== undefined) {
          const st = minStatus(geo.cartMinEyeToAxleCenter_m, TSFS_2025_17_HCT.cDoubleMinEyeToAxleCenter_m);
          checks.push({
            id: 'tsfs2025.39.eyeToAxle',
            label: 'Släpkärror dragögla → axelmitt (TSFS 2025:17 39 § 3)',
            value: geo.cartMinEyeToAxleCenter_m,
            limit: TSFS_2025_17_HCT.cDoubleMinEyeToAxleCenter_m,
            unit: 'm',
            status: st,
            message: st === 'over' ? 'Avståndet dragstångsögla → axelgruppsmitt ska vara minst 6,6 m.' : '',
            source: tsfsSrc('39 §').ref,
          });
        }
        if (geo.cartMaxCargoLength_m !== undefined) {
          const st = maxStatus(geo.cartMaxCargoLength_m, TSFS_2025_17_HCT.cDoubleMaxCargoLength_m);
          checks.push({
            id: 'tsfs2025.39.cartCargoLength',
            label: 'Släpkärror max lastlängd (TSFS 2025:17 39 § 4)',
            value: geo.cartMaxCargoLength_m,
            limit: TSFS_2025_17_HCT.cDoubleMaxCargoLength_m,
            unit: 'm',
            status: st,
            message: st === 'over' ? 'Släpkärrans lastlängd får vara högst 7,82 m.' : '',
            source: tsfsSrc('39 §').ref,
          });
        }
        if (geo.frontCartAxleToCoupling_m !== undefined) {
          const st = maxStatus(geo.frontCartAxleToCoupling_m, TSFS_2025_17_HCT.cDoubleFrontMaxAxleCenterToCoupling_m);
          checks.push({
            id: 'tsfs2025.40.frontCartCoupling',
            label: 'Främre släpkärra axelmitt → bygelkoppling (TSFS 2025:17 40 §)',
            value: geo.frontCartAxleToCoupling_m,
            limit: TSFS_2025_17_HCT.cDoubleFrontMaxAxleCenterToCoupling_m,
            unit: 'm',
            status: st,
            message: st === 'over' ? 'Avståndet axelgruppsmitt → bygelkoppling får inte överstiga 2,1 m.' : '',
            source: tsfsSrc('40 §').ref,
          });
        }
      }
    }

    // Kopplingsvärdeskontroll för dragfordonet enligt 18–19 § (A-dubbel), 36–37 § (B-dubbel), 43–44 § (Nordisk)
    if (
      inp.tractorCouplingD_kN !== undefined ||
      inp.tractorCouplingDc_kN !== undefined ||
      inp.tractorCouplingV_kN !== undefined ||
      inp.couplingMeetsTsfs2019_127 !== undefined
    ) {
      const premise127 = inp.couplingMeetsTsfs2019_127 === true;
      if (inp.combinationKind === 'a_double') {
        const d = inp.tractorCouplingD_kN ?? null;
        const st: CheckStatus =
          premise127 || (d !== null && d >= TSFS_2025_17_HCT.aDoubleMinD_kN - 1e-6) ? 'ok' : 'indeterminate';
        checks.push({
          id: 'tsfs2025.19.tractorD',
          label: 'Dragbilens D-värde (TSFS 2025:17 18–19 §§)',
          value: d,
          limit: TSFS_2025_17_HCT.aDoubleMinD_kN,
          unit: 'kN',
          status: st,
          message:
            premise127 && (d === null || d < TSFS_2025_17_HCT.aDoubleMinD_kN - 1e-6)
              ? 'Spelpremiss: sammankopplingen förutsätts uppfylla TSFS 2019:127 / 18–19 §§.'
              : d === null
                ? 'Dragbilens D-värde saknas – 18–19 §§ (≥ 130 kN eller TSFS 2019:127) kan inte fastställas.'
                : st !== 'ok'
                  ? `D-värde ${d} kN < 130 kN (19 §); kontrollera alternativet TSFS 2019:127 enligt 18 §.`
                  : '',
          source: tsfsSrc('18–19 §§').ref,
        });
      } else if (inp.combinationKind === 'b_double') {
        const d = inp.tractorCouplingD_kN ?? null;
        const st: CheckStatus =
          premise127 || (d !== null && d >= TSFS_2025_17_HCT.bDoubleMinD_kN - 1e-6) ? 'ok' : 'indeterminate';
        checks.push({
          id: 'tsfs2025.37.tractorD',
          label: 'Dragbilens D-värde (TSFS 2025:17 36–37 §§)',
          value: d,
          limit: TSFS_2025_17_HCT.bDoubleMinD_kN,
          unit: 'kN',
          status: st,
          message:
            premise127 && (d === null || d < TSFS_2025_17_HCT.bDoubleMinD_kN - 1e-6)
              ? 'Spelpremiss: sammankopplingen förutsätts uppfylla TSFS 2019:127 / 36–37 §§.'
              : d === null
                ? 'Dragbilens D-värde saknas – 36–37 §§ (≥ 135 kN eller TSFS 2019:127) kan inte fastställas.'
                : st !== 'ok'
                  ? `D-värde ${d} kN < 135 kN (37 §); kontrollera alternativet TSFS 2019:127 enligt 36 §.`
                  : '',
          source: tsfsSrc('36–37 §§').ref,
        });
      } else if (inp.combinationKind === 'nordic_combination') {
        const d = inp.tractorCouplingD_kN ?? null;
        const dc = inp.tractorCouplingDc_kN ?? null;
        const vVal = inp.tractorCouplingV_kN ?? null;
        const gt64 = inp.trainGross_kg > 64_000 + 1e-6;
        const gt70 = inp.trainGross_kg > 70_000 + 1e-6;
        const dcPrimary = gt70 ? 182 : gt64 ? 172 : 156;
        const dcAlt = gt70 ? 140 : gt64 ? 150 : 130;
        const dAlt = gt70 ? 220 : gt64 ? 210 : 200;
        const vAlt = gt70 ? 75 : 50;
        const meets44 =
          (dc != null && vVal != null && dc >= dcPrimary - 1e-6 && vVal >= 30 - 1e-6) ||
          (dc != null && d != null && vVal != null && dc >= dcAlt - 1e-6 && d >= dAlt - 1e-6 && vVal >= vAlt - 1e-6);
        const st: CheckStatus = meets44 || premise127 ? 'ok' : 'indeterminate';
        checks.push({
          id: 'tsfs2025.44.tractorCoupling',
          label: 'Lastbilens DC-/D-/V-värde (TSFS 2025:17 43–44 §§)',
          value: dc,
          limit: dcPrimary,
          unit: 'kN',
          status: st,
          message: meets44
            ? ''
            : premise127
              ? 'Spelpremiss: sammankopplingen förutsätts uppfylla TSFS 2019:127 enligt 43 §.'
              : `Uppfyller ej schablonvärdena i 44 § (DC ≥ ${dcPrimary} kN & V ≥ 30 kN, eller DC ≥ ${dcAlt} / D ≥ ${dAlt} / V ≥ ${vAlt} kN) – prövning mot TSFS 2019:127 (43 §) kan inte fastställas utan släpets typgodkända värden.`,
          source: tsfsSrc('43–44 §§').ref,
        });
      }
    }
  }

  let status: CheckStatus = 'ok';
  for (const c of checks) status = worst(status, c.status);
  return { status, maxAllowedLength_m, isOver2525m, checks };
}
