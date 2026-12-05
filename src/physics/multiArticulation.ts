/**
 * Flerledad ekipagefysik för vändskiveekipage (påhängsvagn / semitrailer), Nordisk kombination (~27 m),
 * B-dubbel (~31,2 m) och 34,5 m / 74 t A-dubbel (TSFS 2025:17 / TrF 4 kap. 17 f §).
 *
 * Ren TypeScript-modul (SI-enheter, noll beroende mot Three.js eller React):
 *  1. Exakt statisk kingpin-kaskad (bakifrån → framåt): löser U₂ → U₁ → dragbilens vändskiva och
 *     alla ingående axelgruppers laster (inkl. dollyboggins momentfördelning och oberoende momentkontroll < 1e-6 Nm).
 *  2. Analytisk vändcirkelkontroll för motordrivet fordon (TrF 4 kap. 17 § 10: 12,5 / 5,3 m) samt informativ flerledad svepbredd.
 *  3. Stabil 1–3-leds realtidsstegare (2×2 ABA N-enhetsmodell) för provkörning och ruttläge med fysikalisk RWA,
 *     lutningskraft per enhet, LTR/post-lyft-vältning, mjuk knäckstoppsdämpning och full kraftåterkoppling
 *     (längs-, sido-, lateral kopplingsmassa och girmoment) till dragfordonet.
 *
 * OBS: Samtliga inbyggda HCT-/semitrailer-enheter nedan är antagna typfordon (status: 'estimated'),
 * INTE registrerade fordon.
 */
import type { EmsCombinationKind } from '../regulations/hct';
import { DRIVE_TEST } from './drive';
import { axleCorneringStiffness } from './inertia';
import type { TrailerBrakeMode } from './pneumatics';
import {
  computeHydroplaningSpeed,
  computeTyreDeflection,
  hydroplaningGripFactor,
  pacejkaLateralForce,
} from './tyres';
import { G } from './units';
import { computeWindForces } from './wind';

export type HctPresetId = 'semi136' | 'nordic27' | 'bdouble32' | 'adouble34';

export interface ArticulatedUnitSpec {
  id: string;
  label: string;
  kind: 'semi_trailer' | 'dolly' | 'link_trailer';
  /** Avstånd från enhetens främre kopplingspunkt (kingpin eller dragögla) till egen axelgrupps mitt [m] */
  hitchToAxle_m: number;
  /** Avstånd från främre kopplingspunkt till ev. bakre kopplingspunkt (vändskiva/VBG-krok) för nästa enhet [m]; null på sista enheten */
  hitchToRearCoupling_m: number | null;
  /** Avstånd från främre kopplingspunkt till skåpets framkant (positivt = framkant framför kingpin) [m] */
  frontOverhangFromHitch_m: number;
  /** Utvändig skåplängd [m] (0 för ren dolly) */
  boxLength_m: number;
  /** Utvändig skåpbredd [m] */
  boxWidth_m: number;
  /** Totalhöjd [m] */
  height_m: number;
  /** Golvhöjd [m] */
  floorHeight_m: number;
  /** Tjänstevikt [kg] */
  tare_kg: number;
  /** Tomviktens tyngdpunkt bakom främre kopplingspunkt [m] */
  tareCogFromHitch_m: number;
  /** Antal axlar i bakre axelgruppen (2 = boggi, 3 = trippelaxel) */
  axleCount: 2 | 3;
  /** Inbördes axelavstånd inom axelgruppen [m] */
  axleSpread_m: number;
  /** Spårvidd [m] */
  trackWidth_m: number;
  /** Om kopplingen framåt bär vertikal last (true för påhängsvagn/link på vändskiva; false för dolly på dragkrok) */
  transfersVerticalForward: boolean;
  /** Om påbyggnaden är temperaturkontrollerad (2,60 m-undantag i TrF 4 kap. 17 § 9 / 17 f § 7; false = standard ≤ 2,55 m) */
  isTemperatureControlled?: boolean | null;
  /** Är första axeln i axelgruppen lyftbar från förarplatsen under färd (TSFS 2025:17 16 § / 34 §)? */
  liftableFirstAxle?: boolean | null;
  /** Är sista axeln medspårande eller aktivt styrd upp till 30 km/h (TSFS 2025:17 13 § / 25 § / 33 §)? */
  steeredLastAxleUpTo30kmh?: boolean | null;
}

export interface HctPresetSpec {
  id: HctPresetId;
  combinationKind: EmsCombinationKind;
  label: string;
  short: string;
  /** Kräver vändskivedragbil ('tractor') eller skåpbil med dragkrok ('rigid_truck') */
  requiredTractorCategory: 'tractor' | 'rigid_truck';
  /** Nominell totallängd inkl. typiskt dragfordon [m] */
  nominalTotalLength_m: number;
  /** Sammanlagd lastlängd bakom förarhytten (för TrF 4 kap. 17 § 6 / 17 f § 5) [m] */
  nominalCargoLength_m: number;
  /** Ingående kopplade enheter i ordning framifrån → bakåt (1–3 st) */
  units: readonly ArticulatedUnitSpec[];
  note: string;
}

/**
 * Antagen 3-axlig bakre/enkel påhängsvagn (status: 'estimated'):
 *  - kingpin → 1:a axel = 7,70 − 1,31 = 6,39 m (≥ 6,2 m enligt TSFS 2025:17 17, 26 och 35 §§);
 *  - kingpin → bakkant = 13,55 − 1,55 = 12,00 m (≤ 12,0 m enligt TrF 4 kap. 17 § 4 / 17 f § 3);
 *  - kingpin → framhörn = sqrt(1,55² + 1,275²) = 2,007 m (≤ 2,04 m enligt TrF 4 kap. 17 § 5 / 17 f § 4).
 */
const SEMI_136_REAR_UNIT = (id: string, label: string): ArticulatedUnitSpec => ({
  id,
  label,
  kind: 'semi_trailer',
  hitchToAxle_m: 7.7,
  hitchToRearCoupling_m: null,
  frontOverhangFromHitch_m: 1.55,
  boxLength_m: 13.55,
  boxWidth_m: 2.55,
  height_m: 4.15,
  floorHeight_m: 1.32,
  tare_kg: 7600,
  tareCogFromHitch_m: 6.1,
  axleCount: 3,
  axleSpread_m: 1.31,
  trackWidth_m: 2.04,
  transfersVerticalForward: true,
  isTemperatureControlled: false,
  liftableFirstAxle: false,
  steeredLastAxleUpTo30kmh: false,
});

/**
 * Antagen 3-axlig främre påhängsvagn för A-dubbel enligt TSFS 2025:17 13–16 §§ (status: 'estimated'):
 *  - 13 §: sista axeln medspårande/aktivt styrd upp till 30 km/h;
 *  - 14 §: kingpin → 1:a axel = 8,40 − 1,31 = 7,09 m (≥ 7,0 m);
 *  - 15 §: sista axel (9,71 m) → bygelkoppling (11,05 m) = 1,34 m (≤ 1,4 m);
 *  - 16 §: första axeln lyftbar från förarplatsen under färd;
 *  - TrF 4 kap. 17 f § 3–4: kingpin → bakkant 12,00 m (≤ 12,0 m), hörnradie fram 2,007 m (≤ 2,04 m).
 */
const SEMI_136_FRONT_UNIT = (id: string, label: string): ArticulatedUnitSpec => ({
  id,
  label,
  kind: 'semi_trailer',
  hitchToAxle_m: 8.4,
  hitchToRearCoupling_m: 11.05,
  frontOverhangFromHitch_m: 1.55,
  boxLength_m: 13.55,
  boxWidth_m: 2.55,
  height_m: 4.15,
  floorHeight_m: 1.32,
  tare_kg: 7600,
  tareCogFromHitch_m: 6.4,
  axleCount: 3,
  axleSpread_m: 1.31,
  trackWidth_m: 2.04,
  transfersVerticalForward: true,
  isTemperatureControlled: false,
  liftableFirstAxle: true,
  steeredLastAxleUpTo30kmh: true,
});

const DOLLY_2AX_UNIT: ArticulatedUnitSpec = {
  id: 'D1',
  label: '2-axlig dolly (HCT)',
  kind: 'dolly',
  hitchToAxle_m: 4.35,
  hitchToRearCoupling_m: 4.35, // vändskivan sitter rakt över dollyboggins centrum → S_dragögla ≈ 0
  frontOverhangFromHitch_m: 0,
  boxLength_m: 0,
  boxWidth_m: 2.5,
  height_m: 1.25,
  floorHeight_m: 1.22,
  tare_kg: 2400,
  tareCogFromHitch_m: 4.15,
  axleCount: 2,
  axleSpread_m: 1.36,
  trackWidth_m: 2.04,
  transfersVerticalForward: false,
  isTemperatureControlled: false,
};

const DOLLY_NORDIC_UNIT: ArticulatedUnitSpec = {
  ...DOLLY_2AX_UNIT,
  label: '2-axlig långdolly (HCT)',
  hitchToAxle_m: 4.55,
  hitchToRearCoupling_m: 4.55,
  tare_kg: 2550,
  tareCogFromHitch_m: 4.35,
};

/**
 * Antagen 3-axlig link-påhängsvagn för B-dubbel enligt TSFS 2025:17 2 § och 33–34 §§ (status: 'estimated'):
 *  - 2 §: kingpin → bakre kopplingsanordning/bakkant 8,45 m (≤ 12,0 m);
 *  - 33 §: 3 axlar, sista axeln medspårande/aktivt styrd upp till 30 km/h;
 *  - 34 §: kingpin → 1:a axel = 7,05 − 1,31 = 5,74 m (< 7,0 m) → 1:a axeln lyftbar;
 *  - Bakre vändskivan vid 8,45 m (över 3:e axeln vid 8,36 m) ger alltid positiv kingpin-last U > 0 på dragbilen
 *    även vid tom link + 27 t bakre semitrailer.
 */
const LINK_TRAILER_UNIT: ArticulatedUnitSpec = {
  id: 'L1',
  label: 'Link-påhängsvagn (7,8 m)',
  kind: 'link_trailer',
  hitchToAxle_m: 7.05,
  hitchToRearCoupling_m: 8.45,
  frontOverhangFromHitch_m: 1.55,
  boxLength_m: 7.8,
  boxWidth_m: 2.55,
  height_m: 4.15,
  floorHeight_m: 1.32,
  tare_kg: 6200,
  tareCogFromHitch_m: 4.5,
  axleCount: 3,
  axleSpread_m: 1.31,
  trackWidth_m: 2.04,
  transfersVerticalForward: true,
  isTemperatureControlled: false,
  liftableFirstAxle: true,
  steeredLastAxleUpTo30kmh: true,
};

export const HCT_PRESETS: Record<HctPresetId, HctPresetSpec> = {
  semi136: {
    id: 'semi136',
    combinationKind: 'semi_165',
    label: '16,9 m Påhängsvagn (3-axlig semitrailer)',
    short: 'Semi 16,9 m',
    requiredTractorCategory: 'tractor',
    nominalTotalLength_m: 16.92,
    nominalCargoLength_m: 13.55,
    units: [SEMI_136_REAR_UNIT('S1', 'Påhängsvagn 13,55 m')],
    note: '6-axligt semitrailerekipage med 6×4-tandemdragbil (~16,9 m, nationellt tillåtet ≤ 24,0 m enligt TrF 4 kap. 17 §; internationellt 4 kap. 14 § 5 har 16,5 m). Antaget typfordon.',
  },
  nordic27: {
    id: 'nordic27',
    combinationKind: 'nordic_combination',
    label: '26,2 m Nordisk kombination (Skåpbil + Långdolly + Semitrailer)',
    short: 'Nordisk 26,2 m',
    requiredTractorCategory: 'rigid_truck',
    nominalTotalLength_m: 26.18,
    nominalCargoLength_m: 20.9,
    units: [DOLLY_NORDIC_UNIT, SEMI_136_REAR_UNIT('S1', 'Påhängsvagn 13,55 m')],
    note: 'TSFS 2025:17 Nordisk kombination (> 25,25 m; 20,9 LDM / 51 EUR). Med 6×2-bil max 64 t enligt TSFS 2025:17 12 §. Antaget typfordon.',
  },
  bdouble32: {
    id: 'bdouble32',
    combinationKind: 'b_double',
    label: '25,4 m B-dubbel (Dragbil + Link + Semitrailer)',
    short: 'B-dubbel 25,4 m',
    requiredTractorCategory: 'tractor',
    nominalTotalLength_m: 25.37,
    nominalCargoLength_m: 21.35,
    units: [LINK_TRAILER_UNIT, SEMI_136_REAR_UNIT('S2', 'Bakre påhängsvagn 13,55 m')],
    note: 'TSFS 2025:17 B-dubbel (9 axlar, 21,35 LDM, 2-leds backning). Upp till 74 t i BK4 med 6×4 (≥ 310 kW). Antaget typfordon.',
  },
  adouble34: {
    id: 'adouble34',
    combinationKind: 'a_double',
    label: '32,3 m A-dubbel HCT (Dragbil + Semi + Dolly + Semi, 74 t)',
    short: 'A-dubbel 32,3 m',
    requiredTractorCategory: 'tractor',
    nominalTotalLength_m: 32.32,
    nominalCargoLength_m: 27.1,
    units: [
      SEMI_136_FRONT_UNIT('S1', 'Främre påhängsvagn 13,55 m'),
      DOLLY_2AX_UNIT,
      SEMI_136_REAR_UNIT('S2', 'Bakre påhängsvagn 13,55 m'),
    ],
    note: 'Svenskt HCT-flaggskepp enligt TSFS 2025:17 (11 axlar, 27,1 LDM / 66 EUR-platser, ≤ 34,5 m / 74 t). Kräver 6×4 (≥ 2 drivaxlar) & ≥ 310 kW över 64 t. Antaget typfordon.',
  },
};

export interface UnitPayloadInput {
  /** Nyttolast på denna enhet [kg] (0 för dolly) */
  payload_kg: number;
  /** Nyttolastens tyngdpunkt bakom enhetens främre kopplingspunkt [m] */
  payloadCogFromHitch_m: number;
}

export interface UnitCascadeLoad {
  unitId: string;
  label: string;
  ownGross_kg: number;
  /** Vertikal last mottagen bakifrån (t.ex. kingpin-last på dolly eller link-trailer) [kg] */
  receivedFromRear_kg: number;
  /** Vertikal last överförd framåt till framförvarande enhet (kingpin-last U eller dolly-stödlast) [kg] */
  transferredForward_kg: number;
  /** Sammanlagd axelgruppslast på denna enhets axlar [kg] */
  axleGroupLoad_kg: number;
  /** Jämt fördelad last per enskild axel i gruppen [kg] */
  perAxleLoads_kg: number[];
}

export interface KingpinCascadeResult {
  units: UnitCascadeLoad[];
  /** Vertikal last på dragfordonets koppling (vändskivelast U eller dragkrokslast S) [kg] */
  tractorCouplingLoad_kg: number;
  /** Sammanlagd massa på samtliga kopplade enheter [kg] */
  trailedTotalMass_kg: number;
  /** Summan av alla axelgruppslaster på de kopplade enheterna + tractorCouplingLoad_kg */
  balanceCheck_kg: number;
  /** Oberoende momentjämviktskontroll per enhet kring dess främre koppling x = 0 [Nm] */
  unitMomentResiduals_Nm: number[];
  /** Största absoluta momentresidual över samtliga enheter [Nm] (< 1e-6 Nm vid exakt jämvikt) */
  maxMomentResidual_Nm: number;
  /** Fysikaliskt fel: någon kopplingspunkt får negativ (lyftande) vertikal last U < 0 */
  hasNegativeCouplingLoad: boolean;
}

/**
 * Exakt statisk kingpin-/kopplingskaskad (bakifrån → framåt) för 1–3 kopplade enheter.
 * Bevarar kraft- och momentjämvikt för varje enhet:
 *   U_fram = (m_own·(x_B − x_G) + U_bak·(x_B − x_R)) / x_B   (när transfersVerticalForward === true)
 *   R_axel = m_own + U_bak − U_fram
 */
export function solveKingpinCascade(
  units: readonly ArticulatedUnitSpec[],
  payloads: readonly UnitPayloadInput[],
): KingpinCascadeResult {
  const n = units.length;
  const results: UnitCascadeLoad[] = new Array(n);
  const unitMomentResiduals_Nm: number[] = new Array(n);
  let rearLoadComingIn_kg = 0;

  for (let i = n - 1; i >= 0; i--) {
    const u = units[i]!;
    const pl = payloads[i] ?? { payload_kg: 0, payloadCogFromHitch_m: u.tareCogFromHitch_m };
    const plMass = Math.max(0, pl.payload_kg);
    const ownMass = u.tare_kg + plMass;
    const ownMoment = u.tare_kg * u.tareCogFromHitch_m + plMass * pl.payloadCogFromHitch_m;
    const xG = ownMass > 1e-6 ? ownMoment / ownMass : u.tareCogFromHitch_m;
    const xB = Math.max(0.5, u.hitchToAxle_m);
    const xR = u.hitchToRearCoupling_m ?? xB;

    let forwardLoad = 0;
    if (u.transfersVerticalForward) {
      // Moment kring bakre axelgruppens centrum xB (kopplingen sitter vid x = 0):
      // U_fram * xB = ownMass * (xB - xG) + rearLoad * (xB - xR)
      forwardLoad = (ownMass * (xB - xG) + rearLoadComingIn_kg * (xB - xR)) / xB;
    } else {
      // Dolly på dragkrok: vändskivan sitter över boggimitten (xR = xB), dragstången tar bara egen obalans (nära 0)
      forwardLoad = 0;
    }

    const axleGroupLoad = ownMass + rearLoadComingIn_kg - forwardLoad;
    let perAxleLoads_kg: number[];
    if (!u.transfersVerticalForward && u.axleCount === 2) {
      // Ledad dragstång på 2-axlig dolly överför ingen vertikal stödlast (U = 0):
      // dragstångens lilla tyngdpunktsförskjutning framåt tas upp av dollyboggins fram- resp. bakaxel.
      const mAboutBogie = ownMass * (xG - xB) + rearLoadComingIn_kg * (xR - xB);
      const delta = mAboutBogie / Math.max(0.5, u.axleSpread_m);
      perAxleLoads_kg = [axleGroupLoad / 2 - delta, axleGroupLoad / 2 + delta];
    } else {
      const perAxle = axleGroupLoad / u.axleCount;
      perAxleLoads_kg = Array.from({ length: u.axleCount }, () => perAxle);
    }
    // Oberoende momentjämviktskontroll kring främre kopplingspunkten x = 0 med varje axels faktiska läge:
    // ΣM_0 = (m_tare·x_tare + m_last·x_last + U_bak·x_R − Σ(R_k·x_k))·g ska vara 0 Nm
    const axleMoment_kgm = perAxleLoads_kg.reduce(
      (sum, load, a) => sum + load * (xB + (a - (u.axleCount - 1) * 0.5) * u.axleSpread_m),
      0,
    );
    unitMomentResiduals_Nm[i] =
      (u.tare_kg * u.tareCogFromHitch_m + plMass * pl.payloadCogFromHitch_m + rearLoadComingIn_kg * xR - axleMoment_kgm) *
      G;
    results[i] = {
      unitId: u.id,
      label: u.label,
      ownGross_kg: ownMass,
      receivedFromRear_kg: rearLoadComingIn_kg,
      transferredForward_kg: forwardLoad,
      axleGroupLoad_kg: axleGroupLoad,
      perAxleLoads_kg,
    };
    rearLoadComingIn_kg = forwardLoad;
  }

  const trailedTotalMass_kg = results.reduce((s, r) => s + r.ownGross_kg, 0);
  const sumAxles = results.reduce((s, r) => s + r.axleGroupLoad_kg, 0);
  const maxMomentResidual_Nm = unitMomentResiduals_Nm.reduce((m, r) => Math.max(m, Math.abs(r)), 0);
  const hasNegativeCouplingLoad = results.some((r) => r.transferredForward_kg < -1e-3);
  return {
    units: results,
    tractorCouplingLoad_kg: rearLoadComingIn_kg,
    trailedTotalMass_kg,
    balanceCheck_kg: sumAxles + rearLoadComingIn_kg,
    unitMomentResiduals_Nm,
    maxMomentResidual_Nm,
    hasNegativeCouplingLoad,
  };
}

export interface MultiSweptPathResult {
  /** Yttre vändradie framhörn på dragfordonet [m] */
  outerRadius_m: number;
  /** Inre vändradie för enbart det motordrivna fordonet (TrF 4 kap. 17 § 10) [m] */
  motorVehicleInnerRadius_m: number;
  /** Klarar det motordrivna fordonet vändcirkeln 12,50 / 5,30 m enligt TrF 4 kap. 17 § 10? */
  motorVehiclePassesTrf17_10: boolean;
  /** Informativ inre vändradie för bakersta släpets innerhjul (steady-state kaskad; ej lagkrav i 17 § 10) [m] */
  innerRadius_m: number;
  /** Informativ total svepbredd för hela tåget R_yttre − R_inre [m] */
  sweptWidth_m: number;
  /** Informativ inskärning (off-tracking) från dragfordonets mittlinje till bakersta axelns mittlinje [m] */
  offTracking_m: number;
}

/**
 * Analytisk vändcirkelkontroll för det motordrivna fordonet (TrF 4 kap. 17 § 10: yttre 12,50 m / inre ≥ 5,30 m)
 * samt informativ flerledad inskärning och svepbredd för 1–3 kopplade enheter.
 */
export function multiJointSweptPath(
  tractorWheelbase_m: number,
  tractorFrontOverhang_m: number,
  tractorWidth_m: number,
  tractorHitchBehindRearAxle_m: number,
  units: readonly ArticulatedUnitSpec[],
  outerRadius_m = 12.5,
): MultiSweptPathResult {
  const halfB = tractorWidth_m / 2;
  const frontReach = tractorWheelbase_m + tractorFrontOverhang_m;
  // Lös framaxelns/bakaxelns mittlinjeradie R_0 ur R_yttre² = (R_0 + B/2)² + frontReach²
  const rSqBase = Math.max(0.25, outerRadius_m * outerRadius_m - frontReach * frontReach);
  const r0 = Math.max(1.0, Math.sqrt(rSqBase) - halfB);
  // TrF 4 kap. 17 § 10 gäller varje ingående motordrivet fordon (inte hela 34,5 m-tåget!)
  const motorVehicleInnerRadius_m = Math.max(0, r0 - halfB);
  const motorVehiclePassesTrf17_10 = outerRadius_m <= 12.501 && motorVehicleInnerRadius_m >= 5.3 - 1e-6;

  // Informativ kaskad över varje kopplingspunkt och axelavstånd (Western Highway Institute / Gillespie off-tracking):
  // R_{i+1}² = R_i² + d_hitch,i² − L_{i+1}²
  let rSq = r0 * r0 + tractorHitchBehindRearAxle_m * tractorHitchBehindRearAxle_m;
  let maxHalfW = halfB;
  for (const u of units) {
    maxHalfW = Math.max(maxHalfW, u.boxWidth_m / 2);
    const L = u.hitchToAxle_m;
    rSq = Math.max(0.25, rSq - L * L);
    if (u.hitchToRearCoupling_m !== null) {
      const rearOverhang = u.hitchToRearCoupling_m - L;
      rSq += rearOverhang * rearOverhang;
    }
  }
  const rLastCenter = Math.sqrt(rSq);
  const innerRadius_m = Math.max(0, rLastCenter - maxHalfW);
  const sweptWidth_m = Math.max(0, outerRadius_m - innerRadius_m);
  const offTracking_m = Math.max(0, r0 - rLastCenter);

  return {
    outerRadius_m,
    motorVehicleInnerRadius_m,
    motorVehiclePassesTrf17_10,
    innerRadius_m,
    sweptWidth_m,
    offTracking_m,
  };
}

/** Krängstyvhet för luftfjädrad påhängsvagn/link-trailer skalad med antal axlar [Nm/rad]. */
export function hctUnitRollStiffness_NmPerRad(axleCount: number): number {
  return 520_000 * Math.max(1, axleCount);
}

// ============================================================================
// 1–3-leds realtidsstegare för provkörning & ruttläge (Semi, Nordisk, B-dubbel, A-dubbel 34,5 m)
// ============================================================================

export interface ArticulatedUnitPose {
  id: string;
  /** Främre kopplingspunktens världskoordinat [m] */
  hitchX: number;
  hitchZ: number;
  /** Enhetens kurs [rad] (samma konvention som DriveState.heading: framåt = [−cos ψ, sin ψ]) */
  heading: number;
  /** Girhastighet [rad/s] */
  yawRate: number;
  /** Relativ ledvinkel mot föregående enhet [rad] */
  articulation_rad: number;
  /** Krängningsvinkel [rad] och krängningshastighet [rad/s] */
  roll: number;
  rollRate: number;
  /** Aktuell sidoacceleration vid enhetens tyngdpunkt [m/s²] */
  ay: number;
  /** Dynamisk krängningskvot (0–1+) */
  rollRatio: number;
  /** Filtrerad medelslipvinkel vid axelgruppen [rad] (däckrelaxation) */
  alphaEff?: number;
  /** Sidokraft från bakomvarande enhet på denna enhets bakre koppling (lokal ram, + vänster) [N] */
  rearLatFromChild_N?: number;
  /** P1: Bromscylindertryck (0–1, efter 2-lednings DUOMATIC-svälltid) */
  brakeChamber: number;
  /** P1: Bromsskivetemperatur [°C] (värms av färd-/sträckbroms, ej av dragbilens VEB+) */
  brakeTemp_C: number;
  /** P1: Termisk fadingfaktor (1,0 ≤ 320 °C, ned mot 0,35 vid överhettning) */
  brakeFade: number;
  /** P1: Medspårande/styrbar sista axelns styrvinkel [rad] (TSFS 2025:17 13/33 §§, ≤ 30 km/h) */
  steeredAxleAngle_rad: number;
}

export interface MultiArticulationState {
  presetId: HctPresetId;
  units: ArticulatedUnitPose[];
  /** Bakåtförstärkning (RWA = |ay_sista| / |ay_dragbil|) */
  rwaRatio: number;
  jackknifeWarn: boolean;
  jackknife: boolean;
  tipped: boolean;
}

export interface MultiArticulationStepInput {
  /** Dragfordonets aktuella kopplingspunkts världskoordinat [m] */
  hitchX: number;
  hitchZ: number;
  /** Dragfordonets kurs [rad], längsfart [m/s], sidoacc [m/s²] och girhastighet [rad/s] */
  tractorHeading: number;
  tractorSpeed_ms: number;
  tractorAy_ms2: number;
  tractorYawRate_rads: number;
  /** Dragfordonets sidohastighet [m/s], längsacc [m/s²] och giracc [rad/s²] (valfria, default 0) */
  tractorVy_ms?: number;
  tractorAx_ms2?: number;
  tractorYawAcc_rads2?: number;
  /** Avstånd från dragfordonets referenspunkt bakåt till kopplingen [m] (+ bakom, − framför) */
  hitchBehindRef_m?: number;
  /** Avstånd från dragfordonets tyngdpunkt bakåt till kopplingen [m] (hävarm för girmoment) */
  hitchBehindCog_m?: number;
  /** Tyngdpunktsavstånd bakom resp. enhets främre koppling [m] (valfritt, default tareCogFromHitch_m) */
  unitCogFromHitch_m?: readonly number[];
  /** Tyngdpunktshöjd över mark per enhet [m] (valfritt, används i krängningsmodellen) */
  unitCogHeight_m?: readonly number[];
  /** Väglutning [%] vid resp. enhets position (+ uppför, − utför; valfritt, default 0) */
  unitGradesPct?: readonly number[];
  /** Vertikal kopplingslast som redan ingår i dragbilens massa i stepDrive [kg] (för att undvika dubbelräkning av backkraft) */
  couplingIncludedInTruckMass_kg?: number;
  /** Bromskommando [0..1] och vägbanans friktion μ */
  brake: number;
  mu: number;
  /** Pneumatisk dollyspärr (≤ 15 km/h) för stabil backning */
  dollyLocked: boolean;
  /** P1: Släpsträckbroms [0..1] (bromsar enbart släpenheterna för att räta ut tåget) */
  stretchBrake?: number;
  /** P1: 2-lednings DUOMATIC-släpbromsläge ('ebs' snabb eller 'delayed' äldre ventil) */
  brakeMode?: TrailerBrakeMode;
  /** P1: Matartryck från dragbilens tryckluftssystem [bar] (< 4,5 bar → katastrof-/fjäderbroms) */
  supplyPressure_bar?: number;
  /** P1: Omgivande vindstyrka [m/s] och vindriktning i världen [rad] */
  windSpeed_ms?: number;
  windDir_rad?: number;
  /** P1: Vattendjup [mm] och mönsterdjup [mm] för vattenplaning på HCT-axlarna */
  waterDepth_mm?: number;
  treadDepth_mm?: number;
  /** P1: Omgivningstemperatur [°C] (standard 20 °C) */
  ambientTemp_C?: number;
}

export interface MultiArticulationStepOutput {
  state: MultiArticulationState;
  /** Icke-tröghetsbunden längskraft på dragfordonets koppling [N] (+ framåt i bilens ram) */
  hitchLongForce_N: number;
  /** Total hållkraft (rullmotstånd + broms) för statisk lutnings-/krypbalans i stepDrive [N] */
  hitchHoldForce_N: number;
  /** Total sidokraft som släpkedjan utövar på dragfordonets koppling [N] (+ vänster i bilens ram) */
  hitchLatForce_N: number;
  /** Icke-tröghetsbunden del av kopplingens sidokraft (utvärderad vid a_H,lat = 0) för stepDrive [N] */
  hitchLatForceNonInertial_N: number;
  /** Effektiv sidomassa (Jacobian −∂F_lat/∂a_H,lat) för stabil 4-DOF-koppling i stepDrive [kg] */
  hitchLatMass_kg: number;
  /** Icke-tröghetsbundet girmoment som släpkedjan utövar på dragfordonet kring CG [Nm] */
  hitchYawTorqueNonInertial_Nm: number;
  /** Max krängningshot (rollRatio) bland alla kopplade enheter → Trailer-RSP */
  maxRollThreat: number;
  /** Sammanlagd rullande massa bakom dragfordonet [kg] */
  trailedMass_kg: number;
}

const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);
const smoothstep = (e0: number, e1: number, x: number) => {
  const t = clamp((x - e0) / Math.max(1e-6, e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
};
const wrapAngle = (a: number) => {
  let x = a;
  while (x > Math.PI) x -= 2 * Math.PI;
  while (x < -Math.PI) x += 2 * Math.PI;
  return x;
};

const physicalRearCoupling = (u: ArticulatedUnitSpec, hasChild: boolean): number | null => {
  if (u.hitchToRearCoupling_m !== null) return u.hitchToRearCoupling_m;
  if (!hasChild) return null;
  return Math.max(u.hitchToAxle_m, u.boxLength_m - u.frontOverhangFromHitch_m - 0.8);
};

/** Skapa rakt uppställt starttillstånd för ett 1–3-ledat HCT-/semitrailer-ekipage bakom dragfordonet. */
export function initMultiArticulationState(
  presetId: HctPresetId,
  tractorHitchX: number,
  tractorHitchZ: number,
  tractorHeading: number,
  customUnits?: readonly ArticulatedUnitSpec[],
): MultiArticulationState {
  const unitSpecs = customUnits && customUnits.length > 0 ? customUnits : HCT_PRESETS[presetId].units;
  const fx = -Math.cos(tractorHeading);
  const fz = Math.sin(tractorHeading);
  const poses: ArticulatedUnitPose[] = [];
  let hx = tractorHitchX;
  let hz = tractorHitchZ;
  for (let i = 0; i < unitSpecs.length; i++) {
    const u = unitSpecs[i]!;
    poses.push({
      id: u.id,
      hitchX: hx,
      hitchZ: hz,
      heading: tractorHeading,
      yawRate: 0,
      articulation_rad: 0,
      roll: 0,
      rollRate: 0,
      ay: 0,
      rollRatio: 0,
      alphaEff: 0,
      rearLatFromChild_N: 0,
      brakeChamber: 0,
      brakeTemp_C: 40,
      brakeFade: 1,
      steeredAxleAngle_rad: 0,
    });
    const rearC = physicalRearCoupling(u, i < unitSpecs.length - 1);
    if (rearC !== null) {
      hx -= fx * rearC;
      hz -= fz * rearC;
    }
  }
  return {
    presetId,
    units: poses,
    rwaRatio: 1,
    jackknifeWarn: false,
    jackknife: false,
    tipped: false,
  };
}

/**
 * Stega ett 1–3-ledat vändskive-/HCT-ekipage ett tidssteg `dt` med delstegning (h ≤ 1/180 s).
 *
 * Fysikalisk N-ledsmodell (i samma anda som `src/physics/trailer.ts`):
 *  - Integrerar absolut kurs per enhet (`heading += yawRate · h`) och härleder ledvinkel `ψ_i = heading_i − heading_{i−1}`.
 *  - Propagerar exakt icke-holonom kopplingshastighet och -acceleration framifrån → bakåt inklusive off-axle-geometri:
 *      V_{H,i+1} = V_{H,i} − c_i · r_i · n_i,   A_{H,i+1} = A_{H,i} + c_i · r_i² · f_i − c_i · ṙ_i · n_i.
 *  - Fysisk däcksidokraft per individuell axel i boggi/trippel med däckrelaxation och friktionsellips ger både
 *    naturlig axelgruppsskrubb och fysisk bakåtförstärkning (RWA) utan godtyckliga förstärkningskonstanter.
 *  - Bakåtpass (bakifrån → framåt) beräknar exakt kopplingskraft, girmoment och effektiv sidomassa (Jacobian)
 *    för stabil 4-DOF-koppling till dragfordonet.
 */
export function stepMultiArticulation(
  prev: MultiArticulationState,
  inp: MultiArticulationStepInput,
  unitMasses_kg: readonly number[],
  dt: number,
  customUnits?: readonly ArticulatedUnitSpec[],
): MultiArticulationStepOutput {
  const unitSpecs =
    customUnits && customUnits.length === prev.units.length ? customUnits : HCT_PRESETS[prev.presetId].units;
  const nUnits = unitSpecs.length;
  const totalDt = clamp(dt, 0, 0.05);
  const subSteps = Math.max(1, Math.ceil(totalDt / (1 / 180)));
  const h = totalDt / subSteps;

  const units = prev.units.map((u) => ({ ...u }));
  const maxArt = (70 * Math.PI) / 180;
  const warnArt = (45 * Math.PI) / 180;
  const jkSoftStart = (66 * Math.PI) / 180;
  const v0 = inp.tractorSpeed_ms;
  const vy0 = inp.tractorVy_ms ?? 0;
  const ax0 = inp.tractorAx_ms2 ?? 0;
  const ay0 = inp.tractorAy_ms2;
  const r0 = inp.tractorYawRate_rads;
  const yawAcc0 = inp.tractorYawAcc_rads2 ?? 0;
  const c0 = inp.hitchBehindRef_m ?? 0;
  const hitchBehindCog = inp.hitchBehindCog_m ?? c0;
  const mu = clamp(inp.mu, 0.08, 1.0);
  const brakeCmd = clamp(inp.brake, 0, 1);

  const masses: number[] = new Array(nUnits);
  const xGs: number[] = new Array(nUnits);
  const Ls: number[] = new Array(nUnits);
  const izzSelf: number[] = new Array(nUnits);
  let trailedMass_kg = 0;

  for (let i = 0; i < nUnits; i++) {
    const spec = unitSpecs[i]!;
    const m = Math.max(1200, unitMasses_kg[i] ?? spec.tare_kg);
    const L = Math.max(1.5, spec.hitchToAxle_m);
    const xG = clamp(inp.unitCogFromHitch_m?.[i] ?? spec.tareCogFromHitch_m, 0.2, L * 1.15);
    masses[i] = m;
    Ls[i] = L;
    xGs[i] = xG;
    trailedMass_kg += m;
    izzSelf[i] =
      spec.kind === 'dolly'
        ? Math.max(2500, m * 2.2)
        : Math.max(18_000, (m * (spec.boxLength_m * spec.boxLength_m + spec.boxWidth_m * spec.boxWidth_m)) / 12);
  }

  // Statisk axellastkaskad (bakifrån → framåt) så dollyns däck får verklig vertikal last inklusive bakre kingpin U
  const staticAxleLoads: number[] = new Array(nUnits);
  const staticRearVert: number[] = new Array(nUnits);
  let incomingVert = 0;
  for (let i = nUnits - 1; i >= 0; i--) {
    const spec = unitSpecs[i]!;
    const m = masses[i]!;
    const L = Ls[i]!;
    const xG = xGs[i]!;
    const c = physicalRearCoupling(spec, i < nUnits - 1) ?? L;
    staticRearVert[i] = incomingVert;
    const fwd = spec.transfersVerticalForward ? (m * (L - xG) + incomingVert * (L - c)) / L : 0;
    staticAxleLoads[i] = Math.max(m * 0.25, m + incomingVert - fwd);
    incomingVert = Math.max(0, fwd);
  }

  let hitchLongForce_N = 0;
  let hitchHoldForce_N = 0;
  let hitchLatForce_N = 0;
  let hitchLatForceNonInertial_N = 0;
  let hitchLatMass_kg = 0;
  let hitchYawTorqueNonInertial_Nm = 0;
  let maxRollThreat = 0;
  let jackknifeWarn = false;
  let jackknife = false;
  let tipped = prev.tipped;

  // Arbetsbuffertar per delsteg (undviker allokering i delstegsloopen)
  const vLongArr = new Float64Array(nUnits);
  const vLatHArr = new Float64Array(nUnits);
  const rKinArr = new Float64Array(nUnits);
  const wDynArr = new Float64Array(nUnits);
  const lockDollyArr = new Uint8Array(nUnits);
  const fyArr = new Float64Array(nUnits);
  const mTyreArr = new Float64Array(nUnits);
  const fRollArr = new Float64Array(nUnits);
  const fBrakeArr = new Float64Array(nUnits);
  const fGradeArr = new Float64Array(nUnits);
  const windLongArr = new Float64Array(nUnits);
  const windLatArr = new Float64Array(nUnits);
  const windRollTorqueArr = new Float64Array(nUnits);
  const psiPreArr = new Float64Array(nUnits);
  const rDot0Arr = new Float64Array(nUnits);
  const dRdLArr = new Float64Array(nUnits);
  const dRdYArr = new Float64Array(nUnits);
  const couplingInTruck_kg = Math.max(0, inp.couplingIncludedInTruckMass_kg ?? 0);
  const stretchBrakeCmd = clamp(inp.stretchBrake ?? 0, 0, 1);
  const brakeMode = inp.brakeMode ?? 'ebs';
  const supplyPressure_bar = inp.supplyPressure_bar ?? 9.5;
  const emergBrakeCmd = supplyPressure_bar < 4.5 ? 0.9 : 0;
  const windSpeed_ms = Math.max(0, inp.windSpeed_ms ?? 0);
  const windDir_rad = inp.windDir_rad ?? Math.PI / 2;
  const waterDepth_mm = Math.max(0, inp.waterDepth_mm ?? 0);
  const treadDepth_mm = clamp(inp.treadDepth_mm ?? 10, 1.6, 14);
  const ambientTemp_C = inp.ambientTemp_C ?? 20;

  // Förberäkna kritisk vattenplaningsfart per enhet när stående vatten ≥ 1,5 mm
  const unitHydroCrit_kmh: (number | null)[] = new Array(nUnits).fill(null);
  if (waterDepth_mm >= 1.5) {
    for (let i = 0; i < nUnits; i++) {
      const spec = unitSpecs[i]!;
      const sideLoad_kg = staticAxleLoads[i]! / (spec.axleCount * 2);
      const defl = computeTyreDeflection(sideLoad_kg, 0.5, false);
      const hp = computeHydroplaningSpeed(defl.meanPressure_kPa, treadDepth_mm, waterDepth_mm);
      unitHydroCrit_kmh[i] = hp?.criticalSpeed_kmh ?? null;
    }
  }

  // Dragbilens kopplingsacceleration i dragbilens ram
  const aHf0 = ax0 + c0 * r0 * r0;
  const aHl0 = ay0 - c0 * yawAcc0;

  for (let step = 0; step < subSteps; step++) {
    // Interpolera dragbilens kurs linjärt fram till inp.tractorHeading över delstegen
    const remTime = totalDt - (step + 1) * h;
    const trkHeadingStep = wrapAngle(inp.tractorHeading - r0 * remTime);
    const fxTrk = -Math.cos(trkHeadingStep);
    const fzTrk = Math.sin(trkHeadingStep);
    const nxTrk = Math.sin(trkHeadingStep);
    const nzTrk = Math.cos(trkHeadingStep);

    // 1. Framåtpass (hastigheter & däckkrafter per enhet)
    let vHx = v0 * fxTrk + (vy0 - c0 * r0) * nxTrk;
    let vHz = v0 * fzTrk + (vy0 - c0 * r0) * nzTrk;
    let parentHeadingPre = trkHeadingStep;

    for (let i = 0; i < nUnits; i++) {
      const spec = unitSpecs[i]!;
      const st = units[i]!;
      const m = masses[i]!;
      const L = Ls[i]!;
      const xG = xGs[i]!;
      const cRear = physicalRearCoupling(spec, i < nUnits - 1);
      const axleLoad = staticAxleLoads[i]!;

      const fxi = -Math.cos(st.heading);
      const fzi = Math.sin(st.heading);
      const nxi = Math.sin(st.heading);
      const nzi = Math.cos(st.heading);

      const vLong = vHx * fxi + vHz * fzi;
      const vLatH = vHx * nxi + vHz * nzi;
      vLongArr[i] = vLong;
      vLatHArr[i] = vLatH;

      const absVLong = Math.abs(vLong);
      const psiCur = wrapAngle(st.heading - parentHeadingPre);
      psiPreArr[i] = psiCur;

      const hasKinVel = absVLong > 1e-4 || Math.abs(vLatH) > 1e-4;
      const rKin = hasKinVel ? clamp(vLatH / L, -2.5, 2.5) : 0;
      rKinArr[i] = rKin;

      const vRamp = absVLong < 0.15 ? absVLong / 0.15 : 1;
      const effLongMass = i === 0 ? Math.max(0, m - couplingInTruck_kg) : m;
      const gradeRad = Math.atan((inp.unitGradesPct?.[i] ?? 0) / 100);
      const fRoll = effLongMass * G * 0.0065 * Math.cos(gradeRad) * vRamp;
      const fGrade = effLongMass * G * Math.sin(gradeRad);

      // P1: 2-lednings DUOMATIC-pneumatik (EBS snabb / fördröjd ventil) + släpsträckbroms + katastrofbroms < 4,5 bar
      const targetBrake = Math.max(brakeCmd, stretchBrakeCmd * 0.85, emergBrakeCmd);
      const tauBrake = brakeMode === 'delayed' ? 0.28 + 0.12 * i : 0.08 + 0.025 * i;
      const prevChamber = st.brakeChamber ?? 0;
      st.brakeChamber = clamp(prevChamber + (targetBrake - prevChamber) * (1 - Math.exp(-h / tauBrake)), 0, 1);

      // P1: Termisk bromsskivemodell och fading > 320 °C per släpenhet (värms ej av dragbilens VEB+)
      const prevTemp = st.brakeTemp_C ?? 40;
      const fade = prevTemp <= 320 ? 1 : clamp(1 - (prevTemp - 320) * 0.0018, 0.35, 1.0);
      st.brakeFade = fade;

      // P1: Vattenplaning per HCT-axelgrupp vid stående vatten ≥ 1,5 mm
      let hpGrip = 1;
      const critKmh = unitHydroCrit_kmh[i] ?? null;
      if (critKmh !== null) {
        hpGrip = hydroplaningGripFactor(absVLong, critKmh, waterDepth_mm).gripScale;
      }
      const effMu = mu * hpGrip;

      const fBrakeMax = axleLoad * G * Math.min(effMu, 0.65) * st.brakeChamber * fade;
      const fBrake = fBrakeMax * vRamp;
      const brakeHeat_W = fBrake * absVLong;
      const brakeCool_W = (95 + 14 * absVLong) * (prevTemp - ambientTemp_C);
      const cTh = Math.max(18_000, spec.axleCount * 22_000);
      st.brakeTemp_C = clamp(prevTemp + ((brakeHeat_W - brakeCool_W) / cTh) * h, ambientTemp_C, 720);

      fRollArr[i] = fRoll;
      fBrakeArr[i] = fBrake;
      fGradeArr[i] = fGrade;

      // P1: Medspårande/aktivt styrbar sista axel ≤ 30 km/h (TSFS 2025:17 13 § / 33 §)
      if (spec.steeredLastAxleUpTo30kmh === true && absVLong <= 30 / 3.6) {
        const steerFade = clamp(1 - Math.max(0, absVLong - 24 / 3.6) / (6 / 3.6), 0, 1);
        st.steeredAxleAngle_rad = clamp(psiCur * 0.22 * steerFade, -0.26, 0.26);
      } else {
        st.steeredAxleAngle_rad = 0;
      }

      const lockThisDolly = spec.kind === 'dolly' && inp.dollyLocked && absVLong < 4.2 && Math.abs(psiCur) < 0.35;
      lockDollyArr[i] = lockThisDolly ? 1 : 0;
      const wDyn = lockThisDolly ? 0 : vLong >= 2.4 ? 1 : vLong >= 1.0 ? smoothstep(1.0, 2.4, vLong) : 0;
      wDynArr[i] = wDyn;

      if (!lockThisDolly && vLong >= 1.0) {
        const vx = Math.max(1.5, vLong);
        const capAxle = (effMu * axleLoad * G) / spec.axleCount;
        const brkPerAxle = fBrakeMax / spec.axleCount;
        const fyMaxPerAxle = Math.sqrt(Math.max(0, capAxle * capAxle - Math.min(capAxle * 0.92, brkPerAxle) ** 2));
        const caPerAxle = axleCorneringStiffness(axleLoad / spec.axleCount, false) * hpGrip;

        // Relaxerad grupp-slipvinkel + geometrisk offset per individuell axel i boggi/trippel
        const vAxleCenterLat = vLatH - L * st.yawRate;
        const alphaCenterRaw = -Math.atan2(vAxleCenterLat, vx);
        const tauAlpha = DRIVE_TEST.tyreRelaxationLength_m / Math.max(2.0, vx);
        const blendA = h > 0 ? 1 - Math.exp(-h / Math.max(0.006, tauAlpha)) : 1;
        const alphaCenter = (st.alphaEff ?? alphaCenterRaw) + (alphaCenterRaw - (st.alphaEff ?? alphaCenterRaw)) * blendA;
        st.alphaEff = alphaCenter;

        let fyDyn = 0;
        let mTyreDyn = 0;
        const halfN = (spec.axleCount - 1) * 0.5;
        for (let a = 0; a < spec.axleCount; a++) {
          const dAx = (a - halfN) * spec.axleSpread_m;
          const steerAx = a === spec.axleCount - 1 ? st.steeredAxleAngle_rad : 0;
          const alphaAx = alphaCenter + (dAx * st.yawRate) / vx + steerAx;
          const fyAx = pacejkaLateralForce(alphaAx, caPerAxle, fyMaxPerAxle, effMu, capAxle);
          fyDyn += fyAx;
          mTyreDyn -= (L + dAx) * fyAx;
        }
        const ayKin = vLong * rKin;
        const fyKin = (xG / L) * m * ayKin;
        fyArr[i] = wDyn * fyDyn + (1 - wDyn) * fyKin;
        mTyreArr[i] = mTyreDyn;
      } else {
        st.alphaEff = 0;
        fyArr[i] = (xG / L) * m * (vLong * rKin);
        mTyreArr[i] = -L * fyArr[i]!;
      }

      // P1: Aerodynamisk sidvind per skåpenhet (utövar sidokraft, girmoment och direkt krängningsmoment)
      if (windSpeed_ms > 0.5 && spec.boxLength_m > 0) {
        const boxH = Math.max(2.0, spec.height_m - spec.floorHeight_m);
        const cpX = spec.boxLength_m * 0.5 - spec.frontOverhangFromHitch_m;
        const cpZ = spec.floorHeight_m + boxH * 0.5;
        const w = computeWindForces(
          windSpeed_ms,
          windDir_rad,
          st.heading,
          vLong,
          { sideArea_m2: spec.boxLength_m * boxH, cpX_m: cpX, cpZ_m: cpZ },
          xG,
          0.72,
        );
        fyArr[i] = fyArr[i]! + w.latForce_N;
        mTyreArr[i] = mTyreArr[i]! - cpX * w.latForce_N;
        windLongArr[i] = w.longForce_N;
        windLatArr[i] = w.latForce_N;
        windRollTorqueArr[i] = w.rollTorque_Nm;
      } else {
        windLongArr[i] = 0;
        windLatArr[i] = 0;
        windRollTorqueArr[i] = 0;
      }

      if (cRear !== null) {
        // Propagera kopplingshastighet till nästa enhet med nuvarande girhastighet
        const rForV = lockThisDolly || vLong < 1.0 ? rKin : st.yawRate;
        vHx = vHx - cRear * rForV * nxi;
        vHz = vHz - cRear * rForV * nzi;
      }
      parentHeadingPre = st.heading;
    }

    // 2. Exakt 2×2 Articulated-Body-bakåtpass (i = N−1 → 0): löser kopplade giraccelerationer utan fördröjning!
    let fc0L = 0;
    let fc0Y = 0;
    let mcLL = 0;
    let mcLY = 0;
    let mcYY = 0;
    let holdSum = 0;
    let nonInertialLongChild = 0;

    for (let i = nUnits - 1; i >= 0; i--) {
      const spec = unitSpecs[i]!;
      const st = units[i]!;
      const m = masses[i]!;
      const xG = xGs[i]!;
      const cRear = physicalRearCoupling(spec, i < nUnits - 1) ?? 0;
      const rCur = st.yawRate;
      const vLong = vLongArr[i]!;
      const dirSign = vLong >= 0 ? 1 : -1;
      const fHold = fRollArr[i]! + fBrakeArr[i]!;
      holdSum += fHold;
      const fExtLong = -fGradeArr[i]! - dirSign * fHold + windLongArr[i]!;

      // Absorbera centripetalaccelerationen cRear·r² vid bakre kopplingen i barnets kända kraftvektor
      const centRear = cRear * rCur * rCur;
      const fcL = fc0L - mcLL * centRear;
      const fcY = fc0Y - mcLY * centRear;

      const bL = cRear * mcLY;
      const bY = m * xG + cRear * mcYY;
      const iEff = Math.max(1500, izzSelf[i]! + m * xG * xG + cRear * cRear * mcYY);

      const wDyn = wDynArr[i]!;
      const rDot0 = wDyn > 0 ? (wDyn * (mTyreArr[i]! - cRear * fcY)) / iEff : 0;
      const dRdL = wDyn > 0 ? (wDyn * bL) / iEff : 0;
      const dRdY = wDyn > 0 ? (wDyn * bY) / iEff : 0;

      rDot0Arr[i] = rDot0;
      dRdLArr[i] = dRdL;
      dRdYArr[i] = dRdY;

      // Kraft på föräldern i enhet i:s lokala ram (vid a_H,i = 0) samt effektiv 2×2-massmatris
      const f0L = -m * xG * rCur * rCur + fExtLong + fcL + bL * rDot0;
      const f0Y = fyArr[i]! + fcY + bY * rDot0;
      const mSelfLL = Math.max(0, m + mcLL - bL * dRdL);
      const mSelfLY = mcLY - bL * dRdY;
      const mSelfYY = Math.max(0, m + mcYY - bY * dRdY);

      const cp = Math.cos(psiPreArr[i]!);
      const sp = Math.sin(psiPreArr[i]!);

      // Rotera upp till förälderns ram (i = 0 → dragbilens ram)
      fc0L = f0L * cp - f0Y * sp;
      fc0Y = f0L * sp + f0Y * cp;
      const nextLL = mSelfLL * cp * cp - 2 * mSelfLY * cp * sp + mSelfYY * sp * sp;
      const nextLY = (mSelfLL - mSelfYY) * cp * sp + mSelfLY * (cp * cp - sp * sp);
      const nextYY = mSelfLL * sp * sp + 2 * mSelfLY * cp * sp + mSelfYY * cp * cp;
      mcLL = Math.max(0, nextLL);
      mcLY = nextLY;
      mcYY = Math.max(0, nextYY);

      // Icke-tröghetsbunden längskraft för stepDrive (exkl. −m·a_long eftersom stepDrive adderar externalMass_kg)
      nonInertialLongChild = (fExtLong + nonInertialLongChild) * cp - f0Y * sp;
    }

    // 3. Framåtpass (exakt kopplad rDot_i, absolut kursintegration, krängning & positioner)
    let aLongP = aHf0;
    let aLatP = aHl0;
    let parentHitchX = inp.hitchX;
    let parentHitchZ = inp.hitchZ;
    let parentHeading = trkHeadingStep;
    let parentYawRate = r0;
    let parentYawAcc = yawAcc0;

    for (let i = 0; i < nUnits; i++) {
      const spec = unitSpecs[i]!;
      const st = units[i]!;
      const m = masses[i]!;
      const xG = xGs[i]!;
      const cRear = physicalRearCoupling(spec, i < nUnits - 1);
      const vLong = vLongArr[i]!;
      const absVLong = Math.abs(vLong);
      const wDyn = wDynArr[i]!;
      const lockThisDolly = lockDollyArr[i] === 1;

      st.hitchX = parentHitchX;
      st.hitchZ = parentHitchZ;

      const cp = Math.cos(psiPreArr[i]!);
      const sp = Math.sin(psiPreArr[i]!);
      const aL = aLongP * cp + aLatP * sp;
      const aY = -aLongP * sp + aLatP * cp;

      let rDot = 0;
      let rNext = st.yawRate;

      if (lockThisDolly) {
        rNext = clamp(parentYawRate - psiPreArr[i]! * 6.0, -2.5, 2.5);
        rDot = parentYawAcc;
      } else if (vLong >= 1.0) {
        rDot = clamp(rDot0Arr[i]! + dRdLArr[i]! * aL + dRdYArr[i]! * aY, -12, 12);
        rNext = clamp(st.yawRate + rDot * h, -2.5, 2.5);
        if (vLong < 2.4) {
          rNext = wDyn * rNext + (1 - wDyn) * rKinArr[i]!;
          rDot = wDyn * rDot;
        }
      } else {
        rNext = rKinArr[i]!;
        rDot = 0;
      }

      // Mjuk + hård knäckstoppsdämpning vid 66°–70° (endast absolut kursintegration!)
      const psiTent = wrapAngle(st.heading + rNext * h - parentHeading);
      const relR = rNext - parentYawRate;
      const closeRate = Math.sign(psiTent) * relR;
      const geoPen = Math.abs(psiTent) > jkSoftStart ? smoothstep(jkSoftStart, maxArt, Math.abs(psiTent)) : 0;
      if (geoPen > 0) {
        if (closeRate > 0.035) {
          const rCap = parentYawRate + Math.sign(relR) * 0.035;
          const damp = absVLong < 1.0 ? geoPen : 1 - Math.exp(-h * 28 * geoPen);
          rNext = rNext + (rCap - rNext) * damp;
        }
        const jkPen = geoPen * smoothstep(-0.12, 0.0, closeRate);
        rDot = (1 - jkPen) * rDot + jkPen * parentYawAcc;
      }

      // Integrera ABSOLUT kurs: heading += rNext · h (aldrig dubbel subtraktion av parentYawRate!)
      let nextHeading = wrapAngle(st.heading + rNext * h);
      let nextPsi = wrapAngle(nextHeading - parentHeading);
      if (Math.abs(nextPsi) >= maxArt) {
        nextPsi = Math.sign(nextPsi) * maxArt;
        nextHeading = wrapAngle(parentHeading + nextPsi);
        rNext = parentYawRate;
        rDot = parentYawAcc;
        jackknife = true;
      }
      if (Math.abs(nextPsi) > warnArt) jackknifeWarn = true;

      st.heading = nextHeading;
      st.yawRate = rNext;
      st.articulation_rad = nextPsi;

      // Enhetens faktiska sidoacceleration vid tyngdpunkten (utan godtycklig rwaBoost)
      const ayUnit = wDyn * (aY - xG * rDot) + (1 - wDyn) * (vLong * rNext);
      st.ay = clamp(ayUnit, -mu * G * 1.5, mu * G * 1.5);

      // F15: 1-DOF krängningspendel med verklig CG-höjd, axelantalsskalad krängstyvhet,
      // LTR-hjullyft och fysik efter lyft (inkl. Steiners tröghetsmoment kring ytterhjulslinjen)
      if (spec.kind !== 'dolly') {
        const zRoll = 0.72;
        const cogH = inp.unitCogHeight_m?.[i] ?? spec.floorHeight_m + 0.65;
        const rollArm = Math.max(0.35, cogH - zRoll);
        const halfT = spec.trackWidth_m * 0.5;
        const kRoll = hctUnitRollStiffness_NmPerRad(spec.axleCount);
        const cRoll = 48_000 * Math.max(1, spec.axleCount);
        const ixxRoll = Math.max(12_000, m * (0.45 + rollArm * rollArm));
        const mRestore = m * G * halfT;
        const mUnsprung = m * st.ay * zRoll - windLatArr[i]! * zRoll;
        const mGroundElastic = kRoll * st.roll + mUnsprung;
        const isFullLift = mRestore > 1 && Math.abs(mGroundElastic) > mRestore;
        const rollSuspRestore = isFullLift
          ? Math.sign(mGroundElastic) * Math.max(0, mRestore * Math.cos(st.roll)) -
            m * G * zRoll * Math.sin(st.roll) -
            mUnsprung * Math.cos(st.roll)
          : kRoll * st.roll;
        const rollDamp = (isFullLift ? 0.4 * cRoll : cRoll) * st.rollRate;
        const mRoll =
          m * rollArm * (st.ay * Math.cos(st.roll) + G * Math.sin(st.roll)) +
          windRollTorqueArr[i]! -
          rollSuspRestore -
          rollDamp;
        const iEff = isFullLift
          ? ixxRoll + m * Math.max(0, halfT * halfT + cogH * cogH - rollArm * rollArm)
          : ixxRoll;
        st.rollRate = clamp(st.rollRate + (mRoll / Math.max(500, iEff)) * h, -3.5, 3.5);
        st.roll = clamp(st.roll + st.rollRate * h, -0.6, 0.6);
        const ratio = mRestore > 1 ? Math.abs(kRoll * st.roll + mUnsprung) / mRestore : 0;
        st.rollRatio = ratio;
        if (step === subSteps - 1 && ratio > maxRollThreat) maxRollThreat = ratio;
        const tipAngleRad = clamp(Math.atan2(halfT, Math.max(0.5, cogH)) * 0.52, 0.22, 0.34);
        if (
          (ratio >= 1.0 && Math.abs(st.roll) >= tipAngleRad * 0.82 && st.roll * st.rollRate >= 0) ||
          Math.abs(st.roll) >= tipAngleRad
        ) {
          tipped = true;
        }
      } else {
        st.roll = 0;
        st.rollRate = 0;
        st.rollRatio = 0;
      }

      if (cRear !== null) {
        const fxNext = -Math.cos(st.heading);
        const fzNext = Math.sin(st.heading);
        parentHitchX = st.hitchX - fxNext * cRear;
        parentHitchZ = st.hitchZ - fzNext * cRear;
        aLongP = aL + cRear * rNext * rNext;
        aLatP = aY - cRear * rDot;
      }
      parentHeading = st.heading;
      parentYawRate = rNext;
      parentYawAcc = rDot;
    }

    if (step === subSteps - 1) {
      const latLim = trailedMass_kg * G * 0.65;
      const rawLatNoHl = fc0Y - mcLY * aHf0;
      const rawLatActual = rawLatNoHl - mcYY * aHl0;
      hitchHoldForce_N = holdSum;
      hitchLongForce_N = clamp(nonInertialLongChild, -trailedMass_kg * G, trailedMass_kg * G);
      hitchLatForce_N = clamp(rawLatActual, -latLim, latLim);
      hitchLatMass_kg = clamp(mcYY, 0, trailedMass_kg);
      hitchLatForceNonInertial_N = clamp(rawLatNoHl, -latLim, latLim);
      hitchYawTorqueNonInertial_Nm = -hitchBehindCog * hitchLatForceNonInertial_N;
    }
  }

  const lastAy = Math.abs(units[nUnits - 1]?.ay ?? 0);
  const trkAy = Math.abs(ay0);
  // S3: ren fysikalisk RWA-kvot utan godtycklig [0,5..2,8]-klampning
  const rwaRatio = trkAy > 0.4 && Number.isFinite(lastAy) ? lastAy / trkAy : 1;

  return {
    state: {
      presetId: prev.presetId,
      units,
      rwaRatio,
      jackknifeWarn,
      jackknife,
      tipped,
    },
    hitchLongForce_N,
    hitchHoldForce_N,
    hitchLatForce_N,
    hitchLatForceNonInertial_N,
    hitchLatMass_kg,
    hitchYawTorqueNonInertial_Nm,
    maxRollThreat,
    trailedMass_kg,
  };
}
