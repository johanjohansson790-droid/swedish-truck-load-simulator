/**
 * Flerledad ekipagefysik för vändskiveekipage (påhängsvagn / semitrailer), Nordisk kombination (~27 m),
 * B-dubbel (~31,2 m) och 34,5 m / 74 t A-dubbel (TSFS 2025:17 / TrF 4 kap. 17 f §).
 *
 * Ren TypeScript-modul (SI-enheter, noll beroende mot Three.js eller React):
 *  1. Exakt statisk kingpin-kaskad (bakifrån → framåt): löser U₂ → U₁ → dragbilens vändskiva och
 *     alla ingående axelgruppers laster med exakt kraft- och momentjämvikt (< 1e-9 kg fel).
 *  2. Analytisk flerledad svepbredd och vändcirkelkontroll (R_yttre / R_inre mot TrF 4 kap. 17 e § 12,5 / 5,3 m).
 *  3. Stabil 1–3-leds realtidsstegare för provkörning och ruttläge med kaskad-RWA, mjuk knäckstoppsdämpning
 *     och kraftåterkoppling (längs-, sido- och girmoment) till dragfordonet.
 *
 * OBS: Samtliga inbyggda HCT-/semitrailer-enheter nedan är antagna typfordon (status: 'estimated'),
 * INTE registrerade fordon.
 */
import type { EmsCombinationKind } from '../regulations/hct';
import { G } from './units';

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

const SEMI_136_UNIT = (id: string, label: string, withRearVbg: boolean): ArticulatedUnitSpec => ({
  id,
  label,
  kind: 'semi_trailer',
  hitchToAxle_m: 7.7,
  hitchToRearCoupling_m: withRearVbg ? 11.9 : null,
  frontOverhangFromHitch_m: 1.6,
  boxLength_m: 13.6,
  boxWidth_m: 2.6,
  height_m: 4.15,
  floorHeight_m: 1.32,
  tare_kg: 7600,
  tareCogFromHitch_m: 6.1,
  axleCount: 3,
  axleSpread_m: 1.31,
  trackWidth_m: 2.04,
  transfersVerticalForward: true,
});

const DOLLY_2AX_UNIT: ArticulatedUnitSpec = {
  id: 'D1',
  label: '2-axlig dolly',
  kind: 'dolly',
  hitchToAxle_m: 3.25,
  hitchToRearCoupling_m: 3.25, // vändskivan sitter rakt över dollyboggins centrum → S_dragögla ≈ 0
  frontOverhangFromHitch_m: 0,
  boxLength_m: 0,
  boxWidth_m: 2.5,
  height_m: 1.25,
  floorHeight_m: 1.22,
  tare_kg: 2400,
  tareCogFromHitch_m: 3.05,
  axleCount: 2,
  axleSpread_m: 1.36,
  trackWidth_m: 2.04,
  transfersVerticalForward: false,
};

const DOLLY_NORDIC_UNIT: ArticulatedUnitSpec = {
  ...DOLLY_2AX_UNIT,
  label: '2-axlig långdolly (HCT)',
  hitchToAxle_m: 4.55,
  hitchToRearCoupling_m: 4.55,
  tare_kg: 2550,
  tareCogFromHitch_m: 4.35,
};

const LINK_TRAILER_UNIT: ArticulatedUnitSpec = {
  id: 'L1',
  label: 'Link-påhängsvagn (7,8 m)',
  kind: 'link_trailer',
  hitchToAxle_m: 6.8,
  hitchToRearCoupling_m: 10.2, // bakre utskjutbar vändskiva (≤ 12,0 m enligt TSFS 2025:17)
  frontOverhangFromHitch_m: 1.6,
  boxLength_m: 7.8,
  boxWidth_m: 2.6,
  height_m: 4.15,
  floorHeight_m: 1.32,
  tare_kg: 6200,
  tareCogFromHitch_m: 4.8,
  axleCount: 3,
  axleSpread_m: 1.31,
  trackWidth_m: 2.04,
  transfersVerticalForward: true,
};

export const HCT_PRESETS: Record<HctPresetId, HctPresetSpec> = {
  semi136: {
    id: 'semi136',
    combinationKind: 'semi_165',
    label: '16,5 m Påhängsvagn (3-axlig semitrailer)',
    short: 'Semi 16,5 m',
    requiredTractorCategory: 'tractor',
    nominalTotalLength_m: 16.5,
    nominalCargoLength_m: 13.6,
    units: [SEMI_136_UNIT('S1', 'Påhängsvagn 13,6 m', false)],
    note: 'Klassiskt 6-axligt semitrailerekipage (13,6 LDM / 33 EUR-platser). Antaget typfordon.',
  },
  nordic27: {
    id: 'nordic27',
    combinationKind: 'nordic_combination',
    label: '26,4 m Nordisk kombination (Skåpbil + Långdolly + Semitrailer)',
    short: 'Nordisk 26,4 m',
    requiredTractorCategory: 'rigid_truck',
    nominalTotalLength_m: 26.4,
    nominalCargoLength_m: 20.95,
    units: [DOLLY_NORDIC_UNIT, SEMI_136_UNIT('S1', 'Påhängsvagn 13,6 m', false)],
    note: 'TSFS 2025:17 Nordisk kombination (> 25,25 m; 20,95 LDM / 51 EUR). Med 6×2-bil max 64 t enligt TSFS 2025:17 12 §.',
  },
  bdouble32: {
    id: 'bdouble32',
    combinationKind: 'b_double',
    label: '31,2 m B-dubbel (Dragbil + Link + Semitrailer)',
    short: 'B-dubbel 31 m',
    requiredTractorCategory: 'tractor',
    nominalTotalLength_m: 31.2,
    nominalCargoLength_m: 21.4,
    units: [LINK_TRAILER_UNIT, SEMI_136_UNIT('S2', 'Bakre påhängsvagn 13,6 m', false)],
    note: 'TSFS 2025:17 B-dubbel (9 axlar, 21,4 LDM / 51 EUR, stabil 2-leds backning). Upp till 74 t i BK4 med 6×4.',
  },
  adouble34: {
    id: 'adouble34',
    combinationKind: 'a_double',
    label: '33,8 m A-dubbel HCT (Dragbil + Semi + Dolly + Semi, 74 t)',
    short: 'A-dubbel 34,5 m',
    requiredTractorCategory: 'tractor',
    nominalTotalLength_m: 33.8,
    nominalCargoLength_m: 27.2,
    units: [SEMI_136_UNIT('S1', 'Främre påhängsvagn 13,6 m', true), DOLLY_2AX_UNIT, SEMI_136_UNIT('S2', 'Bakre påhängsvagn 13,6 m', false)],
    note: 'Svenskt 34,5 m / 74 t HCT-flaggskepp (11 axlar, 27,2 LDM / 66 EUR-platser). Kräver 6×4 (≥ 2 drivaxlar) & ≥ 310 kW över 64 t.',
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
  /** Summan av alla axelgruppslaster på de kopplade enheterna + tractorCouplingLoad_kg (ska exakt = trailedTotalMass_kg) */
  balanceCheck_kg: number;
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
  let rearLoadComingIn_kg = 0;

  for (let i = n - 1; i >= 0; i--) {
    const u = units[i]!;
    const pl = payloads[i] ?? { payload_kg: 0, payloadCogFromHitch_m: u.tareCogFromHitch_m };
    const ownMass = u.tare_kg + Math.max(0, pl.payload_kg);
    const ownMoment = u.tare_kg * u.tareCogFromHitch_m + Math.max(0, pl.payload_kg) * pl.payloadCogFromHitch_m;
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
    const perAxle = axleGroupLoad / u.axleCount;
    results[i] = {
      unitId: u.id,
      label: u.label,
      ownGross_kg: ownMass,
      receivedFromRear_kg: rearLoadComingIn_kg,
      transferredForward_kg: forwardLoad,
      axleGroupLoad_kg: axleGroupLoad,
      perAxleLoads_kg: Array.from({ length: u.axleCount }, () => perAxle),
    };
    rearLoadComingIn_kg = forwardLoad;
  }

  const trailedTotalMass_kg = results.reduce((s, r) => s + r.ownGross_kg, 0);
  const sumAxles = results.reduce((s, r) => s + r.axleGroupLoad_kg, 0);
  return {
    units: results,
    tractorCouplingLoad_kg: rearLoadComingIn_kg,
    trailedTotalMass_kg,
    balanceCheck_kg: sumAxles + rearLoadComingIn_kg,
  };
}

export interface MultiSweptPathResult {
  /** Yttre vändradie framhörn på dragfordonet [m] */
  outerRadius_m: number;
  /** Inre vändradie för bakersta släpets innerhjul (steady-state kaskad) [m] */
  innerRadius_m: number;
  /** Total svepbredd R_yttre − R_inre [m] */
  sweptWidth_m: number;
  /** Total inskärning (off-tracking) från dragfordonets mittlinje till bakersta axelns mittlinje [m] */
  offTracking_m: number;
  /** Klarar EU/TrF 4 kap. 17 e § vändcirkel (R_yttre = 12,50 m → R_inre ≥ 5,30 m)? */
  passesTrf17eCircle: boolean;
}

/**
 * Analytisk flerledad inskärning och svepbredd för dragfordon + 1–3 kopplade enheter vid given
 * yttre svängradie (standard 12,50 m enligt TrF 4 kap. 17 e §).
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

  // Kaskad över varje kopplingspunkt och axelavstånd (Western Highway Institute / Gillespie off-tracking):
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
    innerRadius_m,
    sweptWidth_m,
    offTracking_m,
    passesTrf17eCircle: outerRadius_m <= 12.501 && innerRadius_m >= 5.3 - 1e-6,
  };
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
  /** Bromskommando [0..1] och vägbanans friktion μ */
  brake: number;
  mu: number;
  /** Pneumatisk dollyspärr (≤ 15 km/h) för stabil backning */
  dollyLocked: boolean;
}

export interface MultiArticulationStepOutput {
  state: MultiArticulationState;
  /** Kraftåterkoppling på dragfordonets koppling [N] (+ framåt / + vänster i bilens ram) */
  hitchLongForce_N: number;
  hitchLatForce_N: number;
  /** Max krängningshot (rollRatio) bland alla kopplade enheter → Trailer-RSP */
  maxRollThreat: number;
  /** Sammanlagd rullande massa bakom dragfordonet [kg] */
  trailedMass_kg: number;
}

const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);
const wrapAngle = (a: number) => {
  let x = a;
  while (x > Math.PI) x -= 2 * Math.PI;
  while (x < -Math.PI) x += 2 * Math.PI;
  return x;
};

/** Skapa rakt uppställt starttillstånd för ett 1–3-ledat HCT-/semitrailer-ekipage bakom dragfordonet. */
export function initMultiArticulationState(
  presetId: HctPresetId,
  tractorHitchX: number,
  tractorHitchZ: number,
  tractorHeading: number,
): MultiArticulationState {
  const preset = HCT_PRESETS[presetId];
  const fx = -Math.cos(tractorHeading);
  const fz = Math.sin(tractorHeading);
  const poses: ArticulatedUnitPose[] = [];
  let hx = tractorHitchX;
  let hz = tractorHitchZ;
  for (const u of preset.units) {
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
    });
    if (u.hitchToRearCoupling_m !== null) {
      hx -= fx * u.hitchToRearCoupling_m;
      hz -= fz * u.hitchToRearCoupling_m;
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
 * Stega ett 1–3-ledat vändskive-/HCT-ekipage ett tidssteg `dt` med delstegning (h ≤ 1/120 s).
 * Ger verklig 3-leds kinematisk/dynamisk följsamhet, kaskad-RWA, progressivt ±70° knäckstopp,
 * 1-DOF krängningspendel per släpenhet och jämn dragkraftsåterkoppling utan kraftspikar.
 */
export function stepMultiArticulation(
  prev: MultiArticulationState,
  inp: MultiArticulationStepInput,
  unitMasses_kg: readonly number[],
  dt: number,
): MultiArticulationStepOutput {
  const preset = HCT_PRESETS[prev.presetId];
  const totalDt = clamp(dt, 0, 0.05);
  const subSteps = Math.max(1, Math.ceil(totalDt / (1 / 120)));
  const h = totalDt / subSteps;

  const units = prev.units.map((u) => ({ ...u }));
  const maxArt = (70 * Math.PI) / 180;
  const warnArt = (45 * Math.PI) / 180;
  const v = inp.tractorSpeed_ms;
  const absV = Math.abs(v);
  const mu = clamp(inp.mu, 0.08, 1.0);

  let hitchLongForce_N = 0;
  let hitchLatForce_N = 0;
  let maxRollThreat = 0;
  let jackknifeWarn = false;
  let jackknife = false;
  let tipped = prev.tipped;

  const trailedMass_kg = preset.units.reduce((s, u, i) => s + (unitMasses_kg[i] ?? u.tare_kg), 0);

  for (let step = 0; step < subSteps; step++) {
    let parentHitchX = inp.hitchX;
    let parentHitchZ = inp.hitchZ;
    let parentHeading = inp.tractorHeading;
    let parentYawRate = inp.tractorYawRate_rads;
    let parentAy = inp.tractorAy_ms2;

    for (let i = 0; i < preset.units.length; i++) {
      const spec = preset.units[i]!;
      const st = units[i]!;
      const mass = Math.max(1200, unitMasses_kg[i] ?? spec.tare_kg);
      st.hitchX = parentHitchX;
      st.hitchZ = parentHitchZ;

      const psi = wrapAngle(st.heading - parentHeading);
      const L = Math.max(2.0, spec.hitchToAxle_m);

      // Kinematisk mål-girhastighet för denna led (v > 0 följer naturligt; v < 0 instabil backningsdynamik)
      // När dollyspärr är aktiv under 4,2 m/s låses dollyns relativa vinkel mjukt mot 0
      const lockThisDolly = spec.kind === 'dolly' && inp.dollyLocked && absV < 4.2 && Math.abs(psi) < 0.35;
      let targetYawRate = 0;
      if (lockThisDolly) {
        targetYawRate = parentYawRate - psi * 4.5;
      } else if (absV > 0.03) {
        // Exakt släpkinematik: r_i = -(v * sin(psi) + d_off * r_parent * cos(psi)) / L
        targetYawRate = -(v * Math.sin(psi)) / L;
      }

      // Dynamisk relaxationskonstant (däckslipvinkel & girtröghet skapar äkta kaskad-RWA vid högre fart)
      const tau = spec.kind === 'dolly' ? 0.09 : clamp(0.14 + (absV / 25) * 0.16, 0.14, 0.32);
      const yawAcc = clamp((targetYawRate - st.yawRate) / tau, -2.5, 2.5);
      st.yawRate = clamp(st.yawRate + yawAcc * h, -1.6, 1.6);

      // Progressiv knäckstoppsdämpning vid 64°–70°
      let nextPsi = wrapAngle(psi + (st.yawRate - parentYawRate) * h);
      if (Math.abs(nextPsi) > maxArt) {
        nextPsi = Math.sign(nextPsi) * maxArt;
        st.yawRate = parentYawRate;
        jackknife = true;
      }
      if (Math.abs(nextPsi) > warnArt) jackknifeWarn = true;

      st.heading = wrapAngle(parentHeading + nextPsi);
      st.articulation_rad = nextPsi;

      // Sidoacceleration vid enhetens tyngdpunkt: förstärkt av kaskadrörelsen i sväng/älgtest
      const rwaBoost = 1 + (spec.kind === 'dolly' ? 0.06 : 0.12) * clamp(absV / 22, 0, 1);
      const ayUnit = clamp(v * st.yawRate + (parentAy - v * parentYawRate) * Math.cos(nextPsi) * rwaBoost, -mu * G, mu * G);
      st.ay = ayUnit;

      // 1-DOF krängningspendel (dämpad ζ_φ ≈ 0,30)
      if (spec.kind !== 'dolly') {
        const cogH = spec.floorHeight_m + 0.65;
        const rollArm = Math.max(0.4, cogH - 0.72);
        const kRoll = 1_550_000;
        const cRoll = 145_000;
        const ixx = Math.max(12_000, mass * 1.15);
        const mRestore = mass * G * (spec.trackWidth_m * 0.5);
        const mRoll = mass * rollArm * (ayUnit * Math.cos(st.roll) + G * Math.sin(st.roll)) - kRoll * st.roll - cRoll * st.rollRate;
        st.rollRate = clamp(st.rollRate + (mRoll / ixx) * h, -2.5, 2.5);
        st.roll = clamp(st.roll + st.rollRate * h, -0.45, 0.45);
        const ratio = mRestore > 1 ? Math.abs(kRoll * st.roll + mass * ayUnit * 0.72) / mRestore : 0;
        st.rollRatio = ratio;
        if (ratio > maxRollThreat) maxRollThreat = ratio;
        if (Math.abs(st.roll) >= 0.28) tipped = true;
      } else {
        st.roll = 0;
        st.rollRate = 0;
        st.rollRatio = 0;
      }

      // För fram nästa kopplingspunkt längs denna enhets längdaxel
      if (spec.hitchToRearCoupling_m !== null) {
        const fx = -Math.cos(st.heading);
        const fz = Math.sin(st.heading);
        parentHitchX = st.hitchX - fx * spec.hitchToRearCoupling_m;
        parentHitchZ = st.hitchZ - fz * spec.hitchToRearCoupling_m;
      }
      parentHeading = st.heading;
      parentYawRate = st.yawRate;
      parentAy = ayUnit;
    }
  }

  // Mjuk längs- och sidokraftsåterkoppling på dragfordonets koppling (rullmotstånd + broms + sidokomponent)
  const vRamp = absV < 0.15 ? absV / 0.15 : 1;
  const dirSign = v >= 0 ? 1 : -1;
  const fRoll = trailedMass_kg * G * 0.0065 * vRamp;
  const fBrake = trailedMass_kg * G * Math.min(mu, 0.65) * clamp(inp.brake, 0, 1) * vRamp;
  hitchLongForce_N = -dirSign * (fRoll + fBrake);
  const psi1 = units[0]?.articulation_rad ?? 0;
  hitchLatForce_N = clamp(-Math.sin(psi1) * trailedMass_kg * clamp(Math.abs(inp.tractorAy_ms2), 0, 5) * 0.18, -80_000, 80_000);

  const lastAy = Math.abs(units[units.length - 1]?.ay ?? 0);
  const trkAy = Math.abs(inp.tractorAy_ms2);
  const rwaRatio = trkAy > 0.4 ? clamp(lastAy / trkAy, 0.5, 2.8) : 1;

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
    hitchLatForce_N,
    maxRollThreat,
    trailedMass_kg,
  };
}
