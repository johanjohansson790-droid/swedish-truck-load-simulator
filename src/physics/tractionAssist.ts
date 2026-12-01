/**
 * Nordiska axel- och framkomlighetsfunktioner vid körning:
 *  1. Boggipress / Traktionshjälp (ECAS Load Transfer ≤ 30 km/h, EU nr 1230/2012 bilaga I del B):
 *     Avlastar stödaxeln A3 partiellt och överför upp till +30 % av drivaxelns lagliga gräns till drivaxeln A2
 *     för ökat fäste i motlut på snö/is, utan att stödaxeln lyfts från marken. Regleras mjukt tillbaka vid 26–30 km/h.
 *  2. Släpets lyftbara framaxel (T1 på 2-axlig centralaxelkärra / B1 på bakboggi eller 3-axlig trippel):
 *     Minskar rullmotstånd och boggiskrubb i snäva svängar/rondeller vid lätt eller tomt släp.
 *  3. Backlås på medstyrande stödaxel A3: låser styrningen rakt vid backning kloss mot kaj.
 *
 * Ren TypeScript-modul (noll 3D-/UI-beroenden).
 */
import type { TrailerSpec } from './trailer';

export const TRACTION_ASSIST_MODEL = {
  /** Högsta fart där boggipress/traktionshjälp tillåts [km/h] (EU nr 1230/2012) */
  maxSpeed_kmh: 30,
  /** Fart där avtrappningen tillbaka mot normal lastfördelning börjar [km/h] */
  fadeStart_kmh: 26,
  /** Tillåtet temporärt tillskott över drivaxelns ordinarie laggräns (1,30 × 11,5 t = 14,95 t) */
  maxOverloadFactor: 1.3,
  /** Ordinarie drivaxelgräns BK1/BK4 [kg] */
  defaultLegalDriveLimit_kg: 11_500,
  /** Minsta kvarvarande kontakttryck på stödaxeln under boggipress (hjulen hålls kvar i marken) [kg] */
  minTagResidual_kg: 1_200,
  source: 'Kommissionens förordning (EU) nr 1230/2012 bilaga I del B (traktionshjälp ≤ 30 km/h, +30 % drivaxeltryck)',
} as const;

export interface TractionAssistResult {
  driveLoad_kg: number;
  tagLoad_kg: number;
  /** Överförd massa från stödaxel A3 → drivaxel A2 [kg] */
  transfer_kg: number;
  /** true när boggipress aktivt överför vikt */
  activeNow: boolean;
  /** Fartbaserad avtrappningsfaktor (1 vid ≤ 26 km/h → 0 vid ≥ 30 km/h) */
  fadeFactor: number;
}

/**
 * Beräkna effektiv drivaxel- och stödaxellast när boggipress (traktionshjälp) är aktiverad.
 * Summan `driveLoad_kg + tagLoad_kg` bevaras exakt.
 */
export function applyTractionAssist(
  driveLoad_kg: number,
  tagLoad_kg: number,
  speed_kmh: number,
  requested: boolean,
  legalDriveLimit_kg = TRACTION_ASSIST_MODEL.defaultLegalDriveLimit_kg,
): TractionAssistResult {
  if (!requested || tagLoad_kg <= TRACTION_ASSIST_MODEL.minTagResidual_kg + 1) {
    return { driveLoad_kg, tagLoad_kg, transfer_kg: 0, activeNow: false, fadeFactor: 0 };
  }
  const v = Math.abs(speed_kmh);
  if (v >= TRACTION_ASSIST_MODEL.maxSpeed_kmh) {
    return { driveLoad_kg, tagLoad_kg, transfer_kg: 0, activeNow: false, fadeFactor: 0 };
  }
  const fadeFactor =
    v <= TRACTION_ASSIST_MODEL.fadeStart_kmh
      ? 1
      : (TRACTION_ASSIST_MODEL.maxSpeed_kmh - v) /
        (TRACTION_ASSIST_MODEL.maxSpeed_kmh - TRACTION_ASSIST_MODEL.fadeStart_kmh);

  const maxDriveAllowed = legalDriveLimit_kg * TRACTION_ASSIST_MODEL.maxOverloadFactor;
  const maxByDriveCap = Math.max(0, maxDriveAllowed - driveLoad_kg);
  const maxByTagAvail = Math.max(0, tagLoad_kg - TRACTION_ASSIST_MODEL.minTagResidual_kg);
  const transfer_kg = Math.min(maxByDriveCap, maxByTagAvail) * fadeFactor;

  return {
    driveLoad_kg: driveLoad_kg + transfer_kg,
    tagLoad_kg: tagLoad_kg - transfer_kg,
    transfer_kg,
    activeNow: transfer_kg > 50,
    fadeFactor,
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Släpets lyftbara framaxel (T1 / B1)

export type TrailerAxleLiftMode = 'off' | 'auto' | 'up';

export const TRAILER_AXLE_LIFT_MODEL = {
  /** Max tillåten bakgruppslast för lyft av 1 axel i 2-axlig boggi (kvar 1 axel ≤ 10 t) [kg] */
  maxBogieLoadForLift_kg: 10_000,
  /** Max tillåten bakgruppslast för lyft av 1:a axeln i 3-axlig trippel (kvar 2 axlar ≤ 18 t) [kg] */
  maxTripleLoadForLift_kg: 18_000,
  /** Rullmotståndsreduktion när en släpaxel är upplyft */
  crrFactorBogie: 0.9,
  crrFactorTriple: 0.94,
  source: 'Typvärden för automatisk axellyft på 2- och 3-axliga släp (TrF 4 kap. 12 §, status: estimated)',
} as const;

export interface TrailerAxleLiftEval {
  /** true om främsta axeln i släpets bakgrupp faktiskt är upplyft */
  lifted: boolean;
  /** Index (0 = främsta axeln i bakgruppen) som lyfts i 3D-modellen */
  liftedRearLocalIndex: number | null;
  /** Tillåter vikten att axeln lyfts? */
  allowedByWeight: boolean;
  /** Justerad `TrailerSpec` för körfysiken (minskad boggiskrubb & skiftat axelcentrum) */
  effectiveSpec: TrailerSpec;
  /** Faktor på släpets rullmotstånd (1,0 = alla axlar nere) */
  crrFactor: number;
  note: string;
}

/**
 * Utvärdera släpets lyftbara 1:a bakaxel (`T1` på centralkärra / `B1` på fullsläp) utifrån aktuell grupplast.
 */
export function evaluateTrailerAxleLift(spec: TrailerSpec, mode: TrailerAxleLiftMode): TrailerAxleLiftEval {
  const isFull = spec.kind === 'full_trailer';
  const rearCount = spec.rearBogieAxles ?? 2;
  const rearGroup_kg = isFull
    ? spec.mass_kg * (1 - (spec.frontAxleShare ?? 0.48))
    : Math.max(0, spec.mass_kg - spec.couplingLoad_kg);
  const maxAllowed =
    rearCount >= 3 ? TRAILER_AXLE_LIFT_MODEL.maxTripleLoadForLift_kg : TRAILER_AXLE_LIFT_MODEL.maxBogieLoadForLift_kg;
  const allowedByWeight = rearGroup_kg <= maxAllowed + 1;
  const wantsLift = mode === 'up' || (mode === 'auto' && allowedByWeight);
  const lifted = wantsLift && allowedByWeight;

  if (!lifted) {
    return {
      lifted: false,
      liftedRearLocalIndex: null,
      allowedByWeight,
      effectiveSpec: spec,
      crrFactor: 1,
      note:
        wantsLift && !allowedByWeight
          ? `Släpaxel hålls nere – bakgrupp ${Math.round(rearGroup_kg).toLocaleString('sv-SE')} kg > ${maxAllowed.toLocaleString('sv-SE')} kg.`
          : 'Alla släpaxlar i marken.',
    };
  }

  // När främsta axeln i gruppen lyfts flyttas effektivt kontaktcentrum bakåt (+spread/2) och skrubben minskar
  const shift_m = spec.bogieSpread_m * 0.5;
  if (isFull) {
    const newLw = (spec.turntableToRearAxle_m ?? 7.45) + shift_m;
    const newSpread = rearCount >= 3 ? spec.bogieSpread_m * 0.6 : 0;
    return {
      lifted: true,
      liftedRearLocalIndex: 0,
      allowedByWeight,
      effectiveSpec: {
        ...spec,
        turntableToRearAxle_m: newLw,
        hitchToAxle_m: (spec.dollyHitchToAxle_m ?? 3.15) + newLw,
        bogieSpread_m: newSpread,
      },
      crrFactor: rearCount >= 3 ? TRAILER_AXLE_LIFT_MODEL.crrFactorTriple : TRAILER_AXLE_LIFT_MODEL.crrFactorBogie,
      note: `Släpets 1:a bakaxel lyft (minskad skrubb & rullmotstånd).`,
    };
  }

  return {
    lifted: true,
    liftedRearLocalIndex: 0,
    allowedByWeight,
    effectiveSpec: {
      ...spec,
      hitchToAxle_m: spec.hitchToAxle_m + shift_m,
      bogieSpread_m: 0,
    },
    crrFactor: TRAILER_AXLE_LIFT_MODEL.crrFactorBogie,
    note: 'Kärrans främre boggiaxel T1 lyft (0 Nm boggiskrubb).',
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Stödaxel-backlås (låser medstyrande stödaxel rakt vid backning)

export function effectiveTagSteered(tagSteered: boolean, reverse: boolean, tagReverseLock: boolean): boolean {
  if (!tagSteered) return false;
  return !(reverse && tagReverseLock);
}
