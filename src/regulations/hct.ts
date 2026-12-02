/**
 * Svenska längd- och HCT-bestämmelser (upp till 34,5 m / 74 ton).
 *
 * PRIMÄRKÄLLOR:
 *  1. Trafikförordning (1998:1276) 4 kap. 15, 17, 17 e och 17 f §§ (hämtad 2026-12-02 från riksdagen.se).
 *     Ordagrant utdrag: docs/sources/trafikforordningen_4kap_langd_utdrag_2026-12-02.txt
 *  2. Transportstyrelsens föreskrifter och allmänna råd (TSFS 2025:17) om tekniska krav på fordonståg
 *     med längd över 25,25 meter (ikraft 2025-04-15; ersatte TSFS 2023:42).
 *     Utdrag: docs/sources/tsfs_2025_17_hct_utdrag_2026-12-02.txt
 *
 * Saknas en fordonsuppgift (t.ex. totallängd, bredd eller motoreffekt över 64 ton) blir resultatet
 * 'indeterminate' ("kan inte fastställas") – aldrig ett falskt godkännande.
 */
import type { RoadClass } from '../cargo/scenario';
import { worst, type CheckStatus } from './evaluate';
import { SFS_VERSION, type RuleSource } from './se-data';

export type HctRouteAllowance = 'standard_24m' | 'ems1_2525m' | 'hct_345m';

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
const TSFS_HCT_URL = 'https://www.transportstyrelsen.se/sv/vagar/lagar-och-regler/tsfs/tsfs-202517/';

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

/** Lagstadgade längd-, bredd- och vändcirkelgränser enligt TrF 4 kap. 15, 17, 17 e och 17 f §§. */
export const TRF_LENGTH_LIMITS = {
  /** Grundgräns för fordon eller fordonståg enligt 4 kap. 17 § första stycket första meningen [m] */
  standard_m: 24.0,
  /** Europeiskt modulsystem (EMS1) enligt 4 kap. 17 § första stycket andra meningen [m] */
  ems1_m: 25.25,
  /** Utpekat vägnät för långa fordonståg (EMS2/HCT) enligt 4 kap. 17 f § [m] */
  hct_m: 34.5,
  /** Största längd för ingående motordrivet fordon i 25,25 m och 34,5 m fordonståg [m] */
  maxMotorVehicle_m: 12.0,
  /** Största längd för släpvagn utom påhängsvagn i 25,25 m och 34,5 m fordonståg [m] */
  maxNonSemiTrailer_m: 12.0,
  /** Största avstånd kopplingstapp (kingpin) → bakkant på påhängsvagn [m] */
  maxKingpinToRear_m: 12.0,
  /** Största horisontella avstånd kopplingstapp → framkant på påhängsvagn [m] */
  maxKingpinToFront_m: 2.04,
  /** Sammanlagd lastlängd bakom förarhytten i 25,25 m fordonståg (17 § 6) [m] */
  ems1MaxCargoLength_m: 21.86,
  /** Yttre avstånd lastutrymmets framkant → bakkant i 25,25 m fordonståg (17 § 7) [m] */
  ems1MaxOuterCargoSpan_m: 22.9,
  /** Sammanlagd lastlängd bakom förarhytten i 34,5 m fordonståg (17 f § 5) [m] */
  hctMaxCargoLength_m: 29.25,
  /** Största fordonsbredd för vanlig påbyggnad i modulsystemet (17 § 8 / 17 f § 6) [m] */
  maxWidthStandard_m: 2.55,
  /** Största bredd för temperaturkontrollerad påbyggnad (15 § / 17 § 9 / 17 f § 7) [m] */
  maxWidthThermo_m: 2.6,
  /** Vändcirkelkrav: yttre radie [m] (17 § 10 / 17 e § 3) */
  turnCircleOuter_m: 12.5,
  /** Vändcirkelkrav: inre radie [m] (17 § 10 / 17 e § 3) */
  turnCircleInner_m: 5.3,
  source17: trfSrc('4 kap. 17 §'),
  source17e: trfSrc('4 kap. 17 e §'),
  source17f: trfSrc('4 kap. 17 f §'),
  source15: trfSrc('4 kap. 15 §'),
} as const;

/** Tekniska krav för fordonståg > 25,25 m upp till 34,5 m enligt TSFS 2025:17. */
export const TSFS_2025_17_HCT = {
  /** Bruttoviktsgräns över vilken dragfordonet måste ha minst 2 drivaxlar och ≥ 310 kW [kg] */
  heavyGrossThreshold_kg: 64_000,
  /** Minsta antal drivande axlar på lastbilen/dragbilen när tågvikt > 64 ton */
  minDrivenAxlesOver64t: 2,
  /** Minsta motoreffekt [kW] på lastbilen/dragbilen när tågvikt > 64 ton */
  minEnginePowerOver64t_kW: 310,
  /** Max avstånd kopplingstapp → bakkant på link-påhängsvagn i B-dubbel [m] */
  maxBdoubleLinkLength_m: 12.0,
  /** Tillåtna kombinationstyper för längd > 25,25 m enligt TSFS 2025:17 */
  allowedOver2525m: ['a_double', 'ab_double', 'b_double', 'c_double', 'nordic_combination'] as readonly EmsCombinationKind[],
  source: tsfsSrc('12 § m.fl.'),
} as const;

export const HCT_COMBINATION_LABELS: Record<EmsCombinationKind, string> = {
  solo: 'Enskilt fordon',
  semi_165: 'Dragbil + påhängsvagn (16,5 m)',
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
  unit: 'm' | 'kg' | 'kW' | 'st';
  status: CheckStatus;
  message: string;
  source: string;
}

export interface HctEvaluationInput {
  combinationKind: EmsCombinationKind;
  routeAllowance: HctRouteAllowance;
  roadClass: RoadClass;
  totalLength_m: number | null;
  cargoLength_m?: number | null;
  width_m?: number | null;
  isTemperatureControlled?: boolean;
  trainGross_kg: number;
  drivenAxleCount: number;
  enginePower_kW: number | null;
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

/**
 * Pröva fordonstågets längd, bredd, lastlängd och HCT-krav (TrF 4 kap. 15, 17, 17 f §§ samt TSFS 2025:17).
 */
export function evaluateHct(inp: HctEvaluationInput): HctEvaluationResult {
  const maxAllowedLength_m =
    inp.routeAllowance === 'hct_345m'
      ? TRF_LENGTH_LIMITS.hct_m
      : inp.routeAllowance === 'ems1_2525m'
        ? TRF_LENGTH_LIMITS.ems1_m
        : TRF_LENGTH_LIMITS.standard_m;

  const checks: HctCheck[] = [];
  const isOver2525m = inp.totalLength_m !== null && inp.totalLength_m > TRF_LENGTH_LIMITS.ems1_m + 1e-6;

  // 1. Totallängd mot vägtyp (24,0 / 25,25 / 34,5 m)
  const lenStatus = maxStatus(inp.totalLength_m, maxAllowedLength_m);
  checks.push({
    id: 'hct.length.total',
    label: `Totallängd (${inp.routeAllowance === 'hct_345m' ? 'HCT-vägnät' : inp.routeAllowance === 'ems1_2525m' ? 'EMS1' : 'Allmän väg'})`,
    value: inp.totalLength_m,
    limit: maxAllowedLength_m,
    unit: 'm',
    status: lenStatus,
    message:
      inp.totalLength_m === null
        ? 'Fordonstågets totallängd saknas – kan inte fastställas.'
        : lenStatus === 'over'
          ? `Fordonståget (${inp.totalLength_m.toFixed(2).replace('.', ',')} m) överskrider tillåten längd ${maxAllowedLength_m.toFixed(2).replace('.', ',')} m på denna väg.`
          : '',
    source: inp.routeAllowance === 'hct_345m' ? TRF_LENGTH_LIMITS.source17f.ref : TRF_LENGTH_LIMITS.source17.ref,
  });

  // 2. Sammanlagd lastlängd bakom förarhytten (21,86 m för EMS1 resp. 29,25 m för 34,5 m HCT)
  if (inp.cargoLength_m !== undefined) {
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

  // 3. Fordonsbredd (2,55 m standard / 2,60 m temperaturkontrollerat)
  if (inp.width_m !== undefined) {
    const wLim = inp.isTemperatureControlled ? TRF_LENGTH_LIMITS.maxWidthThermo_m : TRF_LENGTH_LIMITS.maxWidthStandard_m;
    const wStatus = maxStatus(inp.width_m, wLim);
    checks.push({
      id: 'hct.width',
      label: `Fordonsbredd (${inp.isTemperatureControlled ? 'temp.-kontrollerat' : 'standard'})`,
      value: inp.width_m,
      limit: wLim,
      unit: 'm',
      status: wStatus,
      message:
        inp.width_m === null
          ? 'Fordonsbredd saknas – kan inte fastställas.'
          : wStatus === 'over'
            ? `Bredden överskrider ${wLim.toFixed(2).replace('.', ',')} m.`
            : '',
      source: TRF_LENGTH_LIMITS.source15.ref,
    });
  }

  // 4. Kombinationstyp & dragfordonskrav för fordonståg > 25,25 m (TSFS 2025:17)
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
        ? `${HCT_COMBINATION_LABELS[inp.combinationKind]} ingår i TSFS 2025:17.`
        : `${HCT_COMBINATION_LABELS[inp.combinationKind]} är inte tillåten som fordonståg över 25,25 m.`,
      source: TSFS_2025_17_HCT.source.ref,
    });

    // 12 §: Över 64 ton krävs minst två drivande axlar och minst 310 kW motoreffekt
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
          : `Endast ${inp.drivenAxleCount} drivande axel – TSFS 2025:17 kräver minst 2 drivande axlar när bruttovikten på ett > 25,25 m tåg överstiger 64 ton (t.ex. 6×4-dragbil).`,
        source: TSFS_2025_17_HCT.source.ref,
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
        source: TSFS_2025_17_HCT.source.ref,
      });
    }
  }

  let status: CheckStatus = 'ok';
  for (const c of checks) status = worst(status, c.status);
  return { status, maxAllowedLength_m, isOver2525m, checks };
}
