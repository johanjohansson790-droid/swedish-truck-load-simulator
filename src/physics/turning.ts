/**
 * Styrgeometri, Ackermann-vinklar, boggiskrubb och svepbredd ur fordonets registermått.
 *
 *  - Ackermann-geometri: cot|δ_yttre| − cot|δ_inre| = T_1 / L, med R = L / tan|δ|.
 *  - Medstyrande bakaxel: δ_axel = −sgn(δ_1) · atan((x_axel − x_piv) / R), så att alla styrda axlar och
 *    vridcentrumet har ett gemensamt momentant rotationscentrum utan sidglidning.
 *  - Boggiskrubb (två eller fler ostyrda bakaxlar i marken): vridcentrumet x_piv placeras på medianen av de
 *    ostyrda axlarnas normalkrafter, vilket minimerar skrubbmomentet M_skrubb = μ·g · Σ N_i·|x_i − x_piv|.
 *    För att svänga fordonet måste styraxeln A1 alstra sidokraften F_y,krav = M_skrubb / (x_piv − x_A1).
 *    Kvoten mot styraxelns sidogrepp μ·N_A1·g är oberoende av μ.
 *  - Svepbredd och bakutsväng: R_yttre = √((R + B/2)² + (x_piv + o_fram)²), R_inre = R − B/2 och
 *    Δ_bak = √((R + B/2)² + d_bak²) − (R + B/2), samt EU:s vändcirkelprov (yttre radie 12,50 m, inre ≥ 5,30 m,
 *    kommissionens förordning (EU) nr 1230/2012 bilaga I del C).
 *
 * Saknas någon fordonsuppgift (t.ex. längd, bredd, bakre överhäng eller om en bakaxel är medstyrande) returneras
 * null ("kan inte fastställas") – inga mått antas.
 */
import type { VehicleProfile } from '../vehicles/types';
import { G } from './units';

export interface AckermannResult {
  /** Vänster framhjuls styrvinkel [rad] (positiv = vänster) */
  leftRad: number;
  /** Höger framhjuls styrvinkel [rad] (positiv = vänster) */
  rightRad: number;
  /** Inre framhjuls belopp [rad] */
  innerRad: number;
  /** Yttre framhjuls belopp [rad] */
  outerRad: number;
  /** Kurvradie till bakre vridcentrums mittlinje [m] (Infinity rakt fram) */
  turnRadius_m: number;
}

/**
 * Kinematiska Ackermann-styrvinklar för vänster och höger framhjul givet mittlinjens styrvinkel `centerSteerRad`,
 * kinematiskt axelavstånd `wheelbase_m` (A1 → bakre vridcentrum) och spårvidd `trackWidth_m`.
 */
export function ackermannAngles(centerSteerRad: number, wheelbase_m: number, trackWidth_m: number): AckermannResult {
  if (Math.abs(centerSteerRad) < 1e-9 || !(wheelbase_m > 0)) {
    return { leftRad: 0, rightRad: 0, innerRad: 0, outerRad: 0, turnRadius_m: Infinity };
  }
  const sign = Math.sign(centerSteerRad);
  const R = wheelbase_m / Math.tan(Math.abs(centerSteerRad));
  const halfT = Math.max(0, trackWidth_m) / 2;
  const innerRad = Math.atan2(wheelbase_m, Math.max(0.05, R - halfT));
  const outerRad = Math.atan2(wheelbase_m, R + halfT);
  return {
    leftRad: sign > 0 ? innerRad : -outerRad,
    rightRad: sign > 0 ? outerRad : -innerRad,
    innerRad,
    outerRad,
    turnRadius_m: R,
  };
}

/**
 * Kinematisk styrvinkel [rad] för en medstyrande axel på läge `axleX_m` när bakre vridcentrum ligger vid `pivotX_m`,
 * kurvradien är `turnRadius_m` och framhjulen svänger åt `steerSign` (+1 = vänster, −1 = höger).
 * En axel bakom vridcentrumet (t.ex. medstyrande stödaxel A3) styr i motsatt riktning mot framhjulen.
 */
export function rearSteerAngle(turnRadius_m: number, pivotX_m: number, axleX_m: number, steerSign: number): number {
  if (!Number.isFinite(turnRadius_m) || turnRadius_m <= 1e-6 || steerSign === 0) return 0;
  return -Math.sign(steerSign) * Math.atan2(axleX_m - pivotX_m, turnRadius_m);
}

export interface TurningScrub {
  /** Momentant rotationscentrums längsläge bakom A1 [m] */
  pivotX_m: number;
  /** Kinematiskt axelavstånd x_piv − x_styr [m] */
  effectiveWheelbase_m: number;
  /** Antal ostyrda aktiva bakaxlar i marken */
  unsteeredRearCount: number;
  /** Boggiskrubbmoment vid tvär sväng [Nm] (0 om högst en ostyrd bakaxel är i marken) */
  scrubMoment_Nm: number;
  /** Erforderlig sidokraft på styraxeln för att övervinna boggiskrubben [N] */
  steerDemand_N: number;
  /** Tillgängligt sidogrepp på styraxeln μ·N_styr·g [N] */
  steerGrip_N: number;
  /** Andel av styraxelns sidogrepp som går åt till att vrida bakboggin (oberoende av μ; ≥ 1 = plogar rakt fram) */
  steerUsageRatio: number;
}

/**
 * Vridcentrum och boggiskrubb vid snäv manövrering.
 * Returnerar null om styrbarheten (`steered`) är okänd på någon aktiv bakaxel när fler än en bakaxel är i marken.
 */
export function turningScrub(
  v: VehicleProfile,
  axleLoads_kg: Record<string, number>,
  lifted: string[],
  mu: number,
): TurningScrub | null {
  const active = v.axles.filter((a) => !lifted.includes(a.id)).sort((a, b) => a.position_mm - b.position_mm);
  if (active.length < 2) return null;
  const frontGroupIds = new Set(v.groups[0].axleIds);
  const steerAxles = active.filter((a) => frontGroupIds.has(a.id));
  const rearAxles = active.filter((a) => !frontGroupIds.has(a.id));
  if (!steerAxles.length || !rearAxles.length) return null;

  // Om det finns mer än en aktiv bakaxel och någon har okänd styrbarhet kan skrubben inte fastställas
  if (rearAxles.length > 1 && rearAxles.some((a) => a.steered === null)) return null;

  const unsteeredRear = rearAxles.filter((a) => a.steered === false);
  // Om alla bakaxlar vore styrda (ovanligt), fall tillbaka på första bakaxeln som referens
  const refRear = unsteeredRear.length > 0 ? unsteeredRear : [rearAxles[0]!];

  // Medianen av normalkrafterna minimerar Σ N_i · |x_i − x_piv| exakt (Coulomb-skrubb)
  const totalUnsteered_kg = refRear.reduce((s, a) => s + Math.max(0, axleLoads_kg[a.id] ?? 0), 0);
  let pivotX_m = refRear[0]!.position_mm / 1000;
  if (refRear.length > 1 && totalUnsteered_kg > 0) {
    const half = totalUnsteered_kg / 2;
    let acc = 0;
    for (let i = 0; i < refRear.length; i++) {
      const w = Math.max(0, axleLoads_kg[refRear[i]!.id] ?? 0);
      if (acc + w > half + 1e-9) {
        pivotX_m = refRear[i]!.position_mm / 1000;
        break;
      }
      if (Math.abs(acc + w - half) <= 1e-9 && i + 1 < refRear.length) {
        pivotX_m = (refRear[i]!.position_mm + refRear[i + 1]!.position_mm) / 2000;
        break;
      }
      acc += w;
    }
  }

  const steerLoad_kg = steerAxles.reduce((s, a) => s + Math.max(0, axleLoads_kg[a.id] ?? 0), 0);
  const steerX_m =
    steerLoad_kg > 0
      ? steerAxles.reduce((s, a) => s + (Math.max(0, axleLoads_kg[a.id] ?? 0) * a.position_mm) / 1000, 0) / steerLoad_kg
      : steerAxles[0]!.position_mm / 1000;
  const effectiveWheelbase_m = pivotX_m - steerX_m;
  if (!(effectiveWheelbase_m > 0)) return null;

  const weightedArm_kgm =
    unsteeredRear.length <= 1
      ? 0
      : unsteeredRear.reduce((s, a) => s + Math.max(0, axleLoads_kg[a.id] ?? 0) * Math.abs(a.position_mm / 1000 - pivotX_m), 0);

  const effMu = Math.max(0, mu);
  const scrubMoment_Nm = effMu * G * weightedArm_kgm;
  const steerDemand_N = scrubMoment_Nm / effectiveWheelbase_m;
  const steerGrip_N = effMu * steerLoad_kg * G;
  const steerUsageRatio =
    weightedArm_kgm <= 0
      ? 0
      : steerLoad_kg > 1e-6
        ? weightedArm_kgm / (steerLoad_kg * effectiveWheelbase_m)
        : Infinity;

  return {
    pivotX_m,
    effectiveWheelbase_m,
    unsteeredRearCount: unsteeredRear.length,
    scrubMoment_Nm,
    steerDemand_N,
    steerGrip_N,
    steerUsageRatio,
  };
}

export interface SweptPathResult {
  /** Kurvradie till bakre vridcentrums mittlinje [m] */
  turnRadius_m: number;
  /** Yttre radie (främre yttre karosshörn) [m] */
  outerRadius_m: number;
  /** Inre radie (inre karossida vid vridcentrum) [m] */
  innerRadius_m: number;
  /** Svepbredd (korridorbredd = R_yttre − R_inre) [m] */
  sweptWidth_m: number;
  /** Bakre yttre karosshörns utsväng utanför R + B/2 [m] */
  tailSwing_m: number;
  /** Erforderlig mittstyrvinkel på framaxeln [rad] */
  centerSteerRad: number;
  /** Erforderlig vinkel på inre framhjul [rad], null om framaxelns spårvidd saknas */
  innerWheelRad: number | null;
}

function bodyGeometry(v: VehicleProfile) {
  const len_mm = v.dimensions?.length_mm ?? null;
  const wid_mm = v.dimensions?.width_mm ?? null;
  const rearOh_mm = v.rearOverhang_mm ?? null;
  if (len_mm === null || wid_mm === null || rearOh_mm === null || !(len_mm > 0) || !(wid_mm > 0) || rearOh_mm < 0) return null;
  const lastPhysicalAxle_mm = Math.max(...v.axles.map((a) => a.position_mm));
  const frontOverhang_m = (len_mm - lastPhysicalAxle_mm - rearOh_mm) / 1000;
  const rearEndX_m = (lastPhysicalAxle_mm + rearOh_mm) / 1000;
  return {
    width_m: wid_mm / 1000,
    frontOverhang_m,
    rearEndX_m,
    frontTrack_m: v.axles[0]?.trackWidth_mm != null ? v.axles[0].trackWidth_mm / 1000 : null,
  };
}

/**
 * Svepbredd, yttre/inre radie och bakutsväng vid en given kurvradie `turnRadius_m` till vridcentrumets mittlinje.
 * Returnerar null om yttermått, bakre överhäng eller vridcentrum inte kan fastställas, eller om R ≤ B/2.
 */
export function sweptPathAtRadius(
  v: VehicleProfile,
  axleLoads_kg: Record<string, number>,
  lifted: string[],
  turnRadius_m: number,
): SweptPathResult | null {
  const geom = bodyGeometry(v);
  const scrub = turningScrub(v, axleLoads_kg, lifted, 0.8);
  if (!geom || !scrub) return null;
  const halfW = geom.width_m / 2;
  if (!(turnRadius_m > halfW)) return null;
  const dFront = scrub.pivotX_m + geom.frontOverhang_m;
  const dRear = Math.max(0, geom.rearEndX_m - scrub.pivotX_m);
  const outerBase = turnRadius_m + halfW;
  const outerRadius_m = Math.hypot(outerBase, dFront);
  const innerRadius_m = turnRadius_m - halfW;
  const sweptWidth_m = outerRadius_m - innerRadius_m;
  const tailSwing_m = Math.hypot(outerBase, dRear) - outerBase;
  const centerSteerRad = Math.atan2(scrub.effectiveWheelbase_m, turnRadius_m);
  const innerWheelRad =
    geom.frontTrack_m !== null
      ? ackermannAngles(centerSteerRad, scrub.effectiveWheelbase_m, geom.frontTrack_m).innerRad
      : null;
  return {
    turnRadius_m,
    outerRadius_m,
    innerRadius_m,
    sweptWidth_m,
    tailSwing_m,
    centerSteerRad,
    innerWheelRad,
  };
}

export const EU_TURNING_CIRCLE = {
  outerRadius_m: 12.5,
  minInnerRadius_m: 5.3,
  source: 'Kommissionens förordning (EU) nr 1230/2012 bilaga I del C (vändcirkel 12,50 / 5,30 m)',
} as const;

export interface EuTurningCheck extends SweptPathResult {
  /** true om inre radien är minst 5,30 m när yttre hörnet följer 12,50 m */
  passesCorridor: boolean;
  /** Marginal till inre cirkeln 5,30 m [m] (positiv = klarar) */
  innerMargin_m: number;
}

/**
 * EU-vändcirkelprov (yttre radie 12,50 m, inre radie minst 5,30 m): löser exakt den kurvradie R där främre yttre
 * karosshörnet följer R_yttre = 12,50 m och kontrollerar att inre radien R − B/2 ≥ 5,30 m.
 * Returnerar null om fordonets yttermått eller vridcentrum saknas.
 */
export function euTurningCircle(
  v: VehicleProfile,
  axleLoads_kg: Record<string, number>,
  lifted: string[],
): EuTurningCheck | null {
  const geom = bodyGeometry(v);
  const scrub = turningScrub(v, axleLoads_kg, lifted, 0.8);
  if (!geom || !scrub) return null;
  const dFront = scrub.pivotX_m + geom.frontOverhang_m;
  const rOuter = EU_TURNING_CIRCLE.outerRadius_m;
  if (dFront >= rOuter) return null;
  const outerBase = Math.sqrt(rOuter * rOuter - dFront * dFront);
  const R = outerBase - geom.width_m / 2;
  const sp = sweptPathAtRadius(v, axleLoads_kg, lifted, R);
  if (!sp) return null;
  const innerMargin_m = sp.innerRadius_m - EU_TURNING_CIRCLE.minInnerRadius_m;
  return {
    ...sp,
    passesCorridor: innerMargin_m >= -1e-9,
    innerMargin_m,
  };
}
