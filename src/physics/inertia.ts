/**
 * 3D-tröghetstensor, krängningspendel och chassihantering ur fordonets geometri och varje enskilt placerat kolli.
 *
 * Kopplar direkt samman hur lasten placeras (längs, i sidled, i höjd och sammanhållet vs utspritt) med hur
 * lastbilen beter sig fysikaliskt:
 *   - Girtröghetsmoment I_zz (Parallellaxelsatsen / Steiners sats): styr hur snabbt bilen reagerar på rattutslag
 *     och hur kraftigt bakvagnen pendlar vid filbyte (polaritetskvot κ_z = I_zz / (M·a·b)).
 *   - Krängningströghetsmoment I_xx kring krängaxeln och gravitationsavstyvning (P-delta-effekt):
 *       k_φ,eff = k_φ − M·g·h_s,   f_φ = (1/2π)·√(k_φ,eff / I_xx),   ζ_φ = c_φ / (2·√(k_φ,eff·I_xx))
 *     Högre last både ökar I_xx och sänker k_φ,eff → lägre egenfrekvens, lägre dämpning och större översläng i
 *     snabb dubbel undanmanöver (älgtest).
 *   - Däckens lastkänslighet (load sensitivity) och understyrningsgradient K_us [°/g] (SAE J670):
 *       K_us = W_f/C_αf − W_r/C_αr
 *     Tung baklast eller upplyft stödaxel ökar normallasten per däck bak → lägre C_α per ton bak → lägre K_us
 *     (mindre understyrningsmarginal, mer överstyrningsbenägen).
 *
 * OBS: Fjädringsstyvheter, dämpning, tröghetsradier och däckens kurvstyvhet är uppskattade typvärden för tunga
 * europeiska lastbilar (UMTRI/Gillespie), INTE verifierade registeruppgifter – de påverkar aldrig laglighetskontrollen.
 */
import type { Analysis } from '../analysis';
import { DEFAULT_FLOOR_HEIGHT_M } from '../cargo/scenario';
import { footprint, itemCog, type CargoItem } from '../cargo/types';
import type { VehicleProfile } from '../vehicles/types';
import { G, mmToM } from './units';

export const CHASSIS_MODEL = {
  /** Tom bils tröghetsradie för krängning (del av fordonets yttermått, skåp + ram) */
  tareRollRadius_m: 1.15,
  /** Tom bils tröghetsradie för nigning/gir som andel av fordonets totallängd */
  tareLengthGyrationRatio: 0.28,
  /** Standardhöjd på krängaxeln över mark [m] om profilens dynamics.rollAxisHeight_mm saknas */
  defaultRollAxisHeight_m: 0.72,
  /** Uppskattad krängstyvhet per axelroll [Nm/rad] (fjädring + krängningshämmare + däck i serie → ~5,5–6,6 °/g lastad) */
  rollStiffness_NmPerRad: {
    front: 380_000,
    drive: 960_000,
    tag: 340_000,
  },
  /** Uppskattad krängningsdämpning per axelroll [Nms/rad] (stötdämpare → dämpkvot ζ_φ ≈ 0,28–0,35) */
  rollDamping_NmsPerRad: {
    front: 36_000,
    drive: 84_000,
    tag: 32_000,
  },
  /** Uppskattad nigningsstyvhet och dämpning (total fjädring fram+bak) */
  pitchStiffness_NmPerRad: 4_800_000,
  pitchDamping_NmsPerRad: 320_000,
  /** Däckens sidostyvhet (22,5" lastbilsradialdäck, UMTRI/Gillespie): normerad grundstyvhet [rad⁻¹] och lastkänslighet vid N_ref */
  tyre: {
    single: { c0: 8.8, refLoad_kg: 8000, loadSensitivity: 0.24 },
    twin: { c0: 10.2, refLoad_kg: 11500, loadSensitivity: 0.22 },
  },
  source: 'Uppskattade chassiparametrar för tung 22,5"-skåpbil (UMTRI/Gillespie); inga verifierade fordonsdata',
} as const;

export interface MassProperties {
  /** Total massa (tom + last) [kg] */
  totalMass_kg: number;
  tareMass_kg: number;
  cargoMass_kg: number;
  /** 3D-tyngdpunkt [m] (x från A1 bakåt, y åt vänster från mittlinjen, z över mark) */
  cog: { x: number; y: number; z: number };
  /** Avstånd från A1 till TP (a) och från TP till bakre effektiv axel (b) [m] */
  a_m: number;
  b_m: number;
  wheelbase_m: number;
  /** Krängaxelns höjd över mark [m] och hävarmen h_s = max(0, z_G − z_r) [m] */
  rollAxisHeight_m: number;
  rollArm_m: number;
  /** Girtröghetsmoment kring TP [kg·m²] */
  izz_kgm2: number;
  /** Lastens bidrag till I_zz [kg·m²] */
  cargoIzz_kgm2: number;
  /** Krängningströghetsmoment kring krängaxeln (x, y_G, z_r) [kg·m²] */
  ixx_kgm2: number;
  /** Lastens bidrag till I_xx [kg·m²] */
  cargoIxx_kgm2: number;
  /** Nigningströghetsmoment kring TP [kg·m²] */
  iyy_kgm2: number;
  /**
   * Polaritetskvot (gyration ratio) κ_z = I_zz / (M·a·b).
   * < 0,95: koncentrerad mittlast (kvick girrespons); > 1,10: utspridd "hantellast" (trögare men pendlar längre).
   */
  gyrationRatio: number;
}

/**
 * Däckets sidostyvhet C_α [N/rad] för en axel med vertikal last `load_kg` (inklusive lastkänslighet).
 * Dubbelmonterade axlar har högre grundstyvhet och högre referenslast än enkelmonterade.
 */
export function axleCorneringStiffness(load_kg: number, twinTyres: boolean): number {
  const n = Math.max(0, load_kg);
  if (n <= 0) return 0;
  const spec = twinTyres ? CHASSIS_MODEL.tyre.twin : CHASSIS_MODEL.tyre.single;
  const factor = Math.max(0.35, 1 - spec.loadSensitivity * (n / spec.refLoad_kg));
  return spec.c0 * n * G * factor;
}

/**
 * Beräknar hela ekipagets (tom bil + alla lastade kollin) 3D-tyngdpunkt och tröghetstensor (I_xx, I_yy, I_zz)
 * med Steiners sats (parallellaxelsatsen). Ren deterministisk funktion utan sidokonstiga beroenden.
 */
export function computeMassProperties(v: VehicleProfile, items: CargoItem[], analysis: Analysis): MassProperties {
  const tareMass_kg = v.axles.reduce((s, a) => s + a.tare_kg, 0);
  const tareX =
    tareMass_kg > 0
      ? v.axles.reduce((s, a) => s + a.tare_kg * mmToM(a.position_mm), 0) / tareMass_kg
      : mmToM(v.axles.at(-1)!.position_mm) / 2;
  const tareY = mmToM(v.weights.tareCogLateral_mm);
  const tareZ = mmToM(v.weights.tareCogHeight_mm);

  const x0 = mmToM(v.cargoSpace.front_mm);
  const halfW = mmToM(v.cargoSpace.width_mm) / 2;
  const floorZ = v.cargoSpace.floorHeight_mm === null ? DEFAULT_FLOOR_HEIGHT_M : mmToM(v.cargoSpace.floorHeight_mm);

  const loaded = items.filter((i) => i.loaded && i.mass > 0);
  const cargoBodies = loaded.map((it) => {
    const f = footprint(it);
    const c = itemCog(it);
    return {
      mass: it.mass,
      x: x0 + c.u,
      y: halfW - c.v,
      z: floorZ + c.w,
      lu: f.u1 - f.u0,
      lv: f.v1 - f.v0,
      h: it.height,
    };
  });

  const cargoMass_kg = cargoBodies.reduce((s, b) => s + b.mass, 0);
  const totalMass_kg = Math.max(1, tareMass_kg + cargoMass_kg);

  const cogX = (tareMass_kg * tareX + cargoBodies.reduce((s, b) => s + b.mass * b.x, 0)) / totalMass_kg;
  const cogY = (tareMass_kg * tareY + cargoBodies.reduce((s, b) => s + b.mass * b.y, 0)) / totalMass_kg;
  const cogZ = (tareMass_kg * tareZ + cargoBodies.reduce((s, b) => s + b.mass * b.z, 0)) / totalMass_kg;

  const frontX = mmToM(v.axles[0]!.position_mm);
  const wheelbase_m = Math.max(1, (analysis.theoreticalWheelbase ?? v.axles.at(-1)!.position_mm) / 1000);
  const a_m = Math.max(0.2, Math.min(wheelbase_m - 0.2, cogX - frontX));
  const b_m = Math.max(0.2, wheelbase_m - a_m);

  const rollAxisHeight_m =
    v.dynamics?.rollAxisHeight_mm != null ? mmToM(v.dynamics.rollAxisHeight_mm) : CHASSIS_MODEL.defaultRollAxisHeight_m;
  const rollArm_m = Math.max(0.05, cogZ - rollAxisHeight_m);

  const vehLen_m = v.dimensions?.length_mm != null ? mmToM(v.dimensions.length_mm) : wheelbase_m + 3.5;
  const kLen = vehLen_m * CHASSIS_MODEL.tareLengthGyrationRatio;
  const kRoll = CHASSIS_MODEL.tareRollRadius_m;

  // Tom bil (egen tröghet + Steiners sats till gemensam TP resp. krängaxel)
  const tareIzz = tareMass_kg * (kLen * kLen + (tareX - cogX) ** 2 + (tareY - cogY) ** 2);
  const tareIyy = tareMass_kg * (kLen * kLen + (tareX - cogX) ** 2 + (tareZ - cogZ) ** 2);
  const tareIxx = tareMass_kg * (kRoll * kRoll + (tareY - cogY) ** 2 + (tareZ - rollAxisHeight_m) ** 2);

  // Varje kolli som homogen rätblockskropp (I = m·(a²+b²)/12) + Steiners sats
  let cargoIzz_kgm2 = 0;
  let cargoIyy_kgm2 = 0;
  let cargoIxx_kgm2 = 0;
  for (const b of cargoBodies) {
    cargoIzz_kgm2 += b.mass * ((b.lu * b.lu + b.lv * b.lv) / 12 + (b.x - cogX) ** 2 + (b.y - cogY) ** 2);
    cargoIyy_kgm2 += b.mass * ((b.lu * b.lu + b.h * b.h) / 12 + (b.x - cogX) ** 2 + (b.z - cogZ) ** 2);
    cargoIxx_kgm2 += b.mass * ((b.lv * b.lv + b.h * b.h) / 12 + (b.y - cogY) ** 2 + (b.z - rollAxisHeight_m) ** 2);
  }

  const izz_kgm2 = tareIzz + cargoIzz_kgm2;
  const iyy_kgm2 = tareIyy + cargoIyy_kgm2;
  const ixx_kgm2 = tareIxx + cargoIxx_kgm2;
  const gyrationRatio = izz_kgm2 / Math.max(1, totalMass_kg * a_m * b_m);

  return {
    totalMass_kg,
    tareMass_kg,
    cargoMass_kg,
    cog: { x: cogX, y: cogY, z: cogZ },
    a_m,
    b_m,
    wheelbase_m,
    rollAxisHeight_m,
    rollArm_m,
    izz_kgm2,
    cargoIzz_kgm2,
    ixx_kgm2,
    cargoIxx_kgm2,
    iyy_kgm2,
    gyrationRatio,
  };
}

export interface HandlingMetrics {
  mass: MassProperties;
  /** Sammanlagd krängstyvhet k_φ [Nm/rad] (fram + aktiva bakaxlar) */
  rollStiffness_NmPerRad: number;
  /** Effektiv krängstyvhet efter gravitationsavstyvning k_φ,eff = k_φ − M·g·h_s [Nm/rad] */
  effectiveRollStiffness_NmPerRad: number;
  /** Främre andel av krängstyvheten (0–1) */
  frontRollStiffnessShare: number;
  /** Sammanlagd krängningsdämpning c_φ [Nms/rad] */
  rollDamping_NmsPerRad: number;
  /** Krängningspendelns egenfrekvens f_φ [Hz] */
  rollFreq_Hz: number;
  /** Krängningspendelns dämpkvot ζ_φ (< 1 = underdämpad, lägre = gungigare) */
  rollDampingRatio: number;
  /** Statisk snedlutning vid stillastående p.g.a. sidoförskjuten last φ_0 [grader] (+ = lutar åt vänster) */
  staticRoll_deg: number;
  /** Dynamisk krängningsgradient R_φ [°/g] beräknad ur M, h_s och k_φ,eff */
  rollGradient_degPerG: number;
  /** Överslängsfaktor vid snabb dubbel undanmanöver (älgtest), ≥ 1,0 */
  doubleLaneOvershoot: number;
  /** Främre och bakre gruppens sammanlagda däcksidostyvhet [N/rad] */
  frontCorneringStiffness_NPerRad: number;
  rearCorneringStiffness_NPerRad: number;
  /** Understyrningsgradient K_us [°/g] (> 0 understyrd, ≈ 0 neutral, < 0 överstyrd) */
  understeerGradient_degPerG: number;
  /** Karaktäristisk fart v_char [km/h] (när K_us > 0) eller kritisk fart (när K_us < 0), null nära neutral */
  characteristicSpeed_kmh: number | null;
  /** Sammanfattande balansetikett på svenska */
  balanceLabel: 'Starkt understyrd' | 'Stabilt understyrd' | 'Neutral / livlig' | 'Överstyrningsbenägen';
  /** Om profilens egen dynamics.rollRate_degPerG användes för att kalibrera k_φ */
  rollSource: string;
}

/**
 * Beräknar krängningsoscillator, statisk snedlutning, däckens sidostyvhet och understyrningsgradient
 * för fordonet med den aktuella lasten och aktuella upplyfta axlar.
 */
export function computeHandlingMetrics(
  v: VehicleProfile,
  items: CargoItem[],
  analysis: Analysis,
  lifted: string[],
): HandlingMetrics {
  const mass = computeMassProperties(v, items, analysis);
  const liftedSet = new Set(lifted);
  const frontGroupIds = new Set(v.groups[0].axleIds);

  let kFront = 0;
  let kRear = 0;
  let cRoll = 0;
  let cAlphaFront = 0;
  let cAlphaRear = 0;
  let frontLoad_kg = 0;
  let rearLoad_kg = 0;

  for (const ax of v.axles) {
    if (liftedSet.has(ax.id)) continue;
    const res = analysis.axles.find((x) => x.id === ax.id);
    const load_kg = Math.max(0, res?.load ?? ax.tare_kg);
    const twin = ax.twinTyres === true;
    const ca = axleCorneringStiffness(load_kg, twin);
    if (frontGroupIds.has(ax.id)) {
      kFront += CHASSIS_MODEL.rollStiffness_NmPerRad.front;
      cRoll += CHASSIS_MODEL.rollDamping_NmsPerRad.front;
      cAlphaFront += ca;
      frontLoad_kg += load_kg;
    } else if (ax.driven) {
      kRear += CHASSIS_MODEL.rollStiffness_NmPerRad.drive;
      cRoll += CHASSIS_MODEL.rollDamping_NmsPerRad.drive;
      cAlphaRear += ca;
      rearLoad_kg += load_kg;
    } else {
      kRear += CHASSIS_MODEL.rollStiffness_NmPerRad.tag;
      cRoll += CHASSIS_MODEL.rollDamping_NmsPerRad.tag;
      cAlphaRear += ca;
      rearLoad_kg += load_kg;
    }
  }

  let kRoll = Math.max(200_000, kFront + kRear);
  let rollSource = 'fysikmodell (lastens M, h och aktiva axlar)';
  const mgh = mass.totalMass_kg * G * mass.rollArm_m;

  // Om profilen själv anger en uppmätt/vald krängningsgradient kalibrerar vi total k_φ mot den
  if (v.dynamics?.rollRate_degPerG != null && v.dynamics.rollRate_degPerG > 0.2) {
    const rRad = (v.dynamics.rollRate_degPerG * Math.PI) / 180;
    const kCal = mgh / rRad + mgh;
    const scale = kCal / kRoll;
    kFront *= scale;
    kRear *= scale;
    kRoll = kCal;
    rollSource = `profilens ${v.dynamics.rollRate_degPerG.toLocaleString('sv-SE')} °/g`;
  }

  const frontRollStiffnessShare = kFront / Math.max(1, kFront + kRear);
  // P-delta-avstyvning: k_φ,eff = k_φ − M·g·h_s (golv på 10 % av k_φ för numerisk säkerhet)
  const effectiveRollStiffness_NmPerRad = Math.max(kRoll * 0.1, kRoll - mgh);
  const omegaRoll = Math.sqrt(effectiveRollStiffness_NmPerRad / Math.max(500, mass.ixx_kgm2));
  const rollFreq_Hz = omegaRoll / (2 * Math.PI);
  const rollDampingRatio = Math.min(1.5, cRoll / (2 * Math.sqrt(effectiveRollStiffness_NmPerRad * Math.max(500, mass.ixx_kgm2))));

  const rollGradientRadPerG = mgh / effectiveRollStiffness_NmPerRad;
  const rollGradient_degPerG = (rollGradientRadPerG * 180) / Math.PI;
  // Statisk snedlutning vid stillastående: y > 0 (last åt vänster) → lutar åt vänster (+)
  const staticRollRad = (mass.totalMass_kg * G * mass.cog.y) / effectiveRollStiffness_NmPerRad;
  const staticRoll_deg = (staticRollRad * 180) / Math.PI;

  // Översläng vid snabb dubbel undanmanöver (motfasimpuls med realistisk ratthastighet: dämpad del av harmonisk topp)
  const z = Math.min(0.95, Math.max(0.08, rollDampingRatio));
  const stepOvershoot = Math.exp((-Math.PI * z) / Math.sqrt(1 - z * z));
  // I en dubbel sväng förstärks svängningen men begränsas av ändlig svängtid → praktisk faktor 1 + 0,55·översläng
  const doubleLaneOvershoot = 1 + 0.55 * stepOvershoot;

  // Understyrningsgradient K_us [rad/g → °/g] enligt SAE J670
  const wf = frontLoad_kg * G;
  const wr = rearLoad_kg * G;
  const kusRadPerG = (cAlphaFront > 1 ? wf / cAlphaFront : 0) - (cAlphaRear > 1 ? wr / cAlphaRear : 0);
  const understeerGradient_degPerG = (kusRadPerG * 180) / Math.PI;

  let characteristicSpeed_kmh: number | null = null;
  if (Math.abs(kusRadPerG) > 0.004) {
    const vSq = (G * mass.wheelbase_m) / Math.abs(kusRadPerG);
    characteristicSpeed_kmh = Math.sqrt(vSq) * 3.6;
  }

  const balanceLabel: HandlingMetrics['balanceLabel'] =
    understeerGradient_degPerG >= 2.8
      ? 'Starkt understyrd'
      : understeerGradient_degPerG >= 0.8
        ? 'Stabilt understyrd'
        : understeerGradient_degPerG >= -0.3
          ? 'Neutral / livlig'
          : 'Överstyrningsbenägen';

  return {
    mass,
    rollStiffness_NmPerRad: kRoll,
    effectiveRollStiffness_NmPerRad,
    frontRollStiffnessShare,
    rollDamping_NmsPerRad: cRoll,
    rollFreq_Hz,
    rollDampingRatio,
    staticRoll_deg,
    rollGradient_degPerG,
    doubleLaneOvershoot,
    frontCorneringStiffness_NPerRad: cAlphaFront,
    rearCorneringStiffness_NPerRad: cAlphaRear,
    understeerGradient_degPerG,
    characteristicSpeed_kmh,
    balanceLabel,
    rollSource,
  };
}
