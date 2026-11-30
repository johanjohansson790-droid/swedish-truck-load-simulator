/**
 * Tvåvägskopplad realtidsfysik för centralaxel-skåpkärra (2-axligt typsläp) + analytisk inskärning och
 * bakåtförstärkning (Rearward Amplification, RWA).
 *
 * OBS: De inbyggda typsläpen (12 t och 18 t) är antagna spel-/beräkningsekipage för provkörning och dynamikanalys,
 * INTE verifierade registerdata för något enskilt registrerat släpfordon.
 *
 * Modellen använder:
 *  - Exakt momentjämvikt kring dragkroken (Steiners sats I_H = I_zz,t + m_t·c_t²):
 *      I_H · ṙ_t = −L_t · F_y,t + m_t · c_t · a_h,t_lat − M_scrub,t
 *    vilket naturligt ger äkta bakåtförstärkning (RWA ≈ 1,3–2,0× i älgtest) och backningsinstabilitet (knäckning).
 *  - Fiala/tanh-däckkrafter med sidolastkänslighet och friktionsellips vid EBS-inbromsning.
 *  - Egen 1-DOF krängningspendel (P-delta) för släpet med dynamiska vänster-/högerhjulslaster, hjullyft och vältning.
 *  - Kraftåterkoppling (längs-, sido- och girmoment) tillbaka till dragbilens dragkrok i 4-DOF-modellen.
 */
import { axleCorneringStiffness } from './inertia';
import { brakeFadeFactor, DRIVE_TEST, forwardVector, type LiveAxleWheels } from './drive';
import {
  stepTrailerPneumatics,
  TRAILER_PNEUMATIC_MODEL,
  type TrailerBrakeMode,
} from './pneumatics';
import { computeHydroplaningSpeed, computeTyreDeflection, hydroplaningGripFactor } from './tyres';
import { G } from './units';

export type TrailerPresetId = 'none' | 'box12' | 'box18';

export interface TrailerSpec {
  id: Exclude<TrailerPresetId, 'none'>;
  label: string;
  short: string;
  /** Släpets totala massa (exkl. stödlasten som bärs av dragbilen, eller inkl. – här total massa i rörelse) [kg] */
  mass_kg: number;
  /** Statisk stödlast på dragkroken [kg] */
  couplingLoad_kg: number;
  /** Avstånd från kopplingsögla till axelgruppens centrum L_t [m] */
  hitchToAxle_m: number;
  /** Avstånd från kopplingsögla till släpets tyngdpunkt c_t [m] */
  hitchToCog_m: number;
  /** Total skåplängd [m], skåpbredd [m], totalhöjd [m] och golvhöjd [m] (för 3D-modell och luftmotstånd) */
  boxLength_m: number;
  boxWidth_m: number;
  boxHeight_m: number;
  floorHeight_m: number;
  /** Avstånd från kopplingsögla till skåpets framvägg (dragstångslängd) [m] */
  drawbarLength_m: number;
  /** Axelavstånd inom släpets boggi [m] */
  bogieSpread_m: number;
  /** Spårvidd [m] och dubbelmontage */
  trackWidth_m: number;
  twinTyres: boolean;
  /** Tyngdpunktshöjd [m] och krängaxelhöjd [m] */
  cogHeight_m: number;
  rollAxisHeight_m: number;
  /** Girtröghet kring egen tyngdpunkt [kg·m²], krängningströghet kring krängaxeln [kg·m²] */
  izz_kgm2: number;
  ixx_kgm2: number;
  /** Sammanlagd krängstyvhet [Nm/rad] och krängdämpning [Nms/rad] för släpets 2-axliga luftfjädring */
  rollStiffness_NmPerRad: number;
  rollDamping_NmsPerRad: number;
  /** Extra luftmotståndsyta bakom skåpbilen (lä-reducerad) [m²] */
  extraAeroArea_m2: number;
  note: string;
}

export const TRAILER_MODEL = {
  /** Max fysisk ledvinkel innan dragstången tar emot i chassit [rad] (70°) */
  maxArticulation_rad: (70 * Math.PI) / 180,
  /** Varningsgräns för släpvikning/knäckning [rad] (45°) */
  jackknifeWarn_rad: (45 * Math.PI) / 180,
  crr: 0.0065,
  cd: 0.6,
  rho: 1.2,
  source: 'Antaget 2-axligt centralaxel-typsläp (UMTRI / SAE J2179 ledfordonsmodell, ej registrerad profil)',
} as const;

export const TRAILER_PRESETS: Record<Exclude<TrailerPresetId, 'none'>, TrailerSpec> = {
  box12: {
    id: 'box12',
    label: '2-axlig skåpkärra 12 t (typsläp)',
    short: 'Släp 12 t',
    mass_kg: 12_000,
    couplingLoad_kg: 1_000,
    hitchToAxle_m: 5.4,
    hitchToCog_m: 4.95,
    boxLength_m: 7.4,
    boxWidth_m: 2.55,
    boxHeight_m: 3.9,
    floorHeight_m: 1.18,
    drawbarLength_m: 1.9,
    bogieSpread_m: 1.36,
    trackWidth_m: 2.04,
    twinTyres: false,
    cogHeight_m: 1.72,
    rollAxisHeight_m: 0.72,
    izz_kgm2: 68_000,
    ixx_kgm2: 24_000,
    rollStiffness_NmPerRad: 1_150_000,
    rollDamping_NmsPerRad: 52_000,
    extraAeroArea_m2: 2.2,
    note: 'Typsläp (antagna provdata): 12 t centralaxelkärra med 1 000 kg stödlast på kroken.',
  },
  box18: {
    id: 'box18',
    label: 'Tung skåpkärra 18 t (hög TP, typsläp)',
    short: 'Släp 18 t',
    mass_kg: 18_000,
    couplingLoad_kg: 1_000,
    hitchToAxle_m: 5.6,
    hitchToCog_m: 5.29,
    boxLength_m: 7.8,
    boxWidth_m: 2.55,
    boxHeight_m: 4.05,
    floorHeight_m: 1.18,
    drawbarLength_m: 1.9,
    bogieSpread_m: 1.36,
    trackWidth_m: 2.04,
    twinTyres: true,
    cogHeight_m: 1.95,
    rollAxisHeight_m: 0.72,
    izz_kgm2: 112_000,
    ixx_kgm2: 46_000,
    rollStiffness_NmPerRad: 1_220_000,
    rollDamping_NmsPerRad: 56_000,
    extraAeroArea_m2: 2.6,
    note: 'Typsläp (antagna provdata): 18 t tung centralaxelkärra med hög tyngdpunkt – tydlig bakåtförstärkning (RWA) i älgtest.',
  },
};

export interface TrailerState {
  /** Släpets kurs i världskoordinater [rad] */
  heading: number;
  /** Släpets girhastighet [rad/s] */
  yawRate: number;
  /** Släpets dynamiska krängningsvinkel [rad] (>0 = lutar åt höger) */
  roll: number;
  rollRate: number;
  /** Kopplingspunktens (dragkrokens) världsläge [m] */
  hitchX: number;
  hitchZ: number;
  /** Tillryggalagd sträcka för släpets rullande hjul [m] */
  travelled: number;
  /** Högsta uppmätta bakåtförstärkning under manöver (glidande toppvärde) */
  peakTruckAy: number;
  peakTrailerAy: number;
  /** Släpets egna färdbromstemperatur [°C] (värms vid bromsning, ger fading > 320 °C) */
  brakeTemp_C?: number;
  /** Släpets egna lufttank [bar] och bromscylindertryck (0–1) via DUOMATIC röd/gul ledning */
  airPressure_bar?: number;
  brakeChamber?: number;
}

export interface TrailerOutput {
  /** Relativ ledvinkel ψ = θ_släp − θ_bil [rad] och [grader] */
  articulationRad: number;
  articulationDeg: number;
  /** Släpets sidoacceleration vid tyngdpunkten [m/s²] */
  ay: number;
  /** Släpets krängningsvinkel [rad] och [grader] */
  rollRad: number;
  rollDeg: number;
  /** Släpets andel av egen tippgräns (0–1+) */
  rollRatio: number;
  /** Släpets hjullaster (summa vänster / höger över boggins två axlar) [kg] */
  wheelLoads: LiveAxleWheels;
  wheelLift: boolean;
  tipped: boolean;
  skidding: boolean;
  jackknifeWarn: boolean;
  jackknife: boolean;
  /** Momentan/nylig bakåtförstärkningskvot RWA = |a_y,släp| / |a_y,bil| (null vid rak körning) */
  rwaRatio: number | null;
  /** Krafter som släpet skickar tillbaka på dragbilens dragkrok (i dragbilens lokala ram) */
  hitchLongForce_N: number;
  /** Släpets bidrag till hållkraft vid stillastående i backe (rullmotstånd + EBS-broms) [N] */
  hitchHoldForce_N: number;
  hitchLatForce_N: number;
  hitchYawTorque_Nm: number;
  /** Släpets färdbromstemperatur [°C] och kvarvarande bromsverkan (1,0 = kall, ned till 0,55 vid fading) */
  brakeTemp_C: number;
  brakeFade: number;
  /** Släpets egna lufttank [bar] och om nödbroms via röda matningsledningen löst ut */
  airPressure_bar: number;
  emergencyBrakeActive: boolean;
  /** true om släpets boggi vattenplanar */
  hydroplaning: boolean;
  /** Påskjutande tryckkraft i dragstången [kN] (> 0 = släpet skjuter på dragbilen, < 0 = sträcker ekipaget) */
  couplingCompressive_kN: number;
}

export interface TrailerAnalytics {
  spec: TrailerSpec;
  /** Total tågvikt (bil + släp exkl. dubbelräknad stödlast) [kg] */
  combinationMass_kg: number;
  /** Inskärning (off-tracking) i R 16 m och R 25 m kurva [m] */
  offTrackingR16_m: number;
  offTrackingR25_m: number;
  /** Släpets krängningsfrekvens f_φ,t [Hz] */
  rollFreq_Hz: number;
  /** Uppskattad bakåtförstärkning (RWA) vid 0,5 Hz dubbel undanmanöver i 60 resp. 80 km/h */
  rwa60: number;
  rwa80: number;
}

const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x));

export function wrapAngle(a: number): number {
  let x = a;
  while (x > Math.PI) x -= 2 * Math.PI;
  while (x < -Math.PI) x += 2 * Math.PI;
  return x;
}

/**
 * Exakt geometrisk inskärning (off-tracking) för ett centralaxelsläp i en stadig kurva med radie R [m]:
 *   R_H = √(R² + d_oh²),  R_T = √(R_H² − L_t²),  ΔR = R − R_T
 * där d_oh är dragkrokens bakre överhäng bakom dragbilens vridpunkt (bakaxel/boggi).
 */
export function trailerOffTracking(radius_m: number, truckRearOverhang_m: number, hitchToAxle_m: number): number {
  const rhSq = radius_m * radius_m + truckRearOverhang_m * truckRearOverhang_m;
  const rtSq = Math.max(0, rhSq - hitchToAxle_m * hitchToAxle_m);
  return Math.max(0, radius_m - Math.sqrt(rtSq));
}

/**
 * Analytisk översikt av ledat ekipage (för Dynamikfliken): inskärning, släpets krängningsfrekvens och
 * beräknad bakåtförstärkning (RWA) vid dubbel undanmanöver (f = 0,5 Hz enligt SAE J2179).
 */
export function analyzeTrailerCombination(
  truckMass_kg: number,
  truckWheelbase_m: number,
  hitchBehindA1_m: number,
  spec: TrailerSpec,
): TrailerAnalytics {
  const dOh = Math.max(0, hitchBehindA1_m - truckWheelbase_m);
  const offTrackingR16_m = trailerOffTracking(16, dOh, spec.hitchToAxle_m);
  const offTrackingR25_m = trailerOffTracking(25, dOh, spec.hitchToAxle_m);

  // Släpets P-delta-avstyvade krängningsfrekvens
  const hArm = Math.max(0.2, spec.cogHeight_m - spec.rollAxisHeight_m);
  const kEff = Math.max(100_000, spec.rollStiffness_NmPerRad - spec.mass_kg * G * hArm);
  const rollFreq_Hz = Math.sqrt(kEff / Math.max(1000, spec.ixx_kgm2)) / (2 * Math.PI);

  // Frekvensrespons för 1-DOF ledoscillator (dragkrok → släpets tyngdpunkt) vid f = 0,5 Hz (ω = π rad/s)
  const rwaAt = (v_ms: number): number => {
    const axleLoad = Math.max(1000, spec.mass_kg - spec.couplingLoad_kg);
    const ca = axleCorneringStiffness(axleLoad / 2, spec.twinTyres) * 2; // 2 axlar
    const iH = spec.izz_kgm2 + spec.mass_kg * spec.hitchToCog_m * spec.hitchToCog_m;
    const w = Math.PI; // 0,5 Hz undanmanöver (2 s period, SAE J2179)
    // Överföringsfunktion H(jω) = (C_α·L_t + jω·(m_t·c_t·(L_t−c_t)/...)) förenklad ur exakt 2:a ordningens ledmodell:
    // ω_n² = C_α·L_t / I_H, 2ζω_n = C_α·L_t² / (I_H · v)
    const wn2 = (ca * spec.hitchToAxle_m) / iH;
    const damp = (ca * spec.hitchToAxle_m * spec.hitchToAxle_m) / (iH * Math.max(4, v_ms));
    // Dragkrokens egen förstärkning bakom bilens tyngdpunkt (1 + (d_oh / L_truck) vid 0,5 Hz)
    const hitchAmp = Math.hypot(1, (w * dOh) / Math.max(4, v_ms));
    // Relativ förstärkning genom släpets ledresonans
    const re = wn2 - w * w;
    const im = damp * w;
    const leadGain = wn2 / Math.max(1e-3, Math.hypot(re, im));
    return clamp(hitchAmp * leadGain, 1.0, 2.8);
  };

  return {
    spec,
    combinationMass_kg: truckMass_kg + spec.mass_kg,
    offTrackingR16_m,
    offTrackingR25_m,
    rollFreq_Hz,
    rwa60: rwaAt(60 / 3.6),
    rwa80: rwaAt(80 / 3.6),
  };
}

/** Skapa utgångstillstånd för släpet rakt bakom dragbilen. */
export function initTrailerState(
  truckX: number,
  truckZ: number,
  truckHeading: number,
  hitchBehindCog_m: number,
): TrailerState {
  const [fx, fz] = forwardVector(truckHeading);
  return {
    heading: truckHeading,
    yawRate: 0,
    roll: 0,
    rollRate: 0,
    hitchX: truckX - hitchBehindCog_m * fx,
    hitchZ: truckZ - hitchBehindCog_m * fz,
    travelled: 0,
    peakTruckAy: 0,
    peakTrailerAy: 0,
    brakeTemp_C: 40,
    airPressure_bar: TRAILER_PNEUMATIC_MODEL.nominalTank_bar,
    brakeChamber: 0,
  };
}

export interface TrailerStepTruckInput {
  /** Dragbilens tyngdpunkt i världskoordinater [m] */
  x: number;
  z: number;
  heading: number;
  /** Dragbilens längsfart v, sidofart v_y (+vänster), girhastighet r (+vänster) */
  v: number;
  vy: number;
  yawRate: number;
  /** Dragbilens längs- och sidoacceleration samt giracceleration ṙ */
  ax: number;
  ay: number;
  yawAcc: number;
  /** Avstånd från dragbilens tyngdpunkt bakåt till dragkroken [m] */
  hitchBehindCog_m: number;
  /** Färdbromskommando 0–1 (släpet bromsar via EBS proportionellt med dragbilen!) */
  brakeInput: number;
  /** Väglagets friktionstall μ och väglutning [%] */
  mu: number;
  gradePct: number;
  /** ESC/RSP påsläppt (stabiliserar även släpets boggibroms vid häftig pendling) */
  escEnabled: boolean;
  /** Yttre aerodynamisk sidvind på släpets skåp i släpets lokala ram (+vänster, +framåt, krängmoment) */
  windLatForce_N?: number;
  windLongForce_N?: number;
  windRollTorque_Nm?: number;
  /** Aktivera släpets egna 2-lednings tryckluftskrets (röd matningsledning + gul styrledning) */
  usePneumatics?: boolean;
  /** Dragbilens matningstryck i röda ledningen [bar] (standard 10,5 bar) */
  supplyPressure_bar?: number;
  /** Bromssynkronisering: 'ebs' (snabb + predominance) eller 'delayed' (försenad ventil → påskjutning) */
  brakeMode?: TrailerBrakeMode;
  /** Stående vattendjup under släpets axlar [mm] och mönsterdjup [mm] (för vattenplaning) */
  waterDepth_mm?: number;
  treadDepth_mm?: number;
}

/**
 * Stega centralaxelsläpets 2-DOF + krängningspendel ett delsteg `dt` [s] och beräkna dragkrokskrafterna
 * som skickas tillbaka till dragbilen.
 */
export function stepTrailer(
  prev: TrailerState,
  trk: TrailerStepTruckInput,
  spec: TrailerSpec,
  dt: number,
): { state: TrailerState; out: TrailerOutput } {
  const [fx, fz] = forwardVector(trk.heading);
  const hitchX = trk.x - trk.hitchBehindCog_m * fx;
  const hitchZ = trk.z - trk.hitchBehindCog_m * fz;

  const gradeRad = trk.gradePct !== 0 ? Math.atan(trk.gradePct / 100) : 0;
  const cosG = Math.cos(gradeRad);
  const sinG = Math.sin(gradeRad);
  const axleLoad_kg = Math.max(500, (spec.mass_kg - spec.couplingLoad_kg) * cosG);

  // Relativ ledvinkel ψ = θ_släp − θ_bil
  let psi = wrapAngle(prev.heading - trk.heading);
  const cosP = Math.cos(psi);
  const sinP = Math.sin(psi);

  // Dragkrokens hastighet i dragbilens ram → projicerad till släpets ram
  const vHf = trk.v;
  const vHl = trk.vy - trk.hitchBehindCog_m * trk.yawRate;
  const vTLong = vHf * cosP + vHl * sinP;
  const vTLatHitch = -vHf * sinP + vHl * cosP;

  // Dragkrokens acceleration i dragbilens ram → projicerad till släpets sidriktning (+vänster) och längsriktning
  const aHf = trk.ax + trk.hitchBehindCog_m * trk.yawRate * trk.yawRate;
  const aHl = trk.ay - trk.hitchBehindCog_m * trk.yawAcc;
  const aHLongT = aHf * cosP + aHl * sinP;
  const aHLatT = -aHf * sinP + aHl * cosP;

  // Släpets egna 2-lednings tryckluftsbroms (DUOMATIC röd matning + gul styrning)
  let airPressure_bar: number = prev.airPressure_bar ?? TRAILER_PNEUMATIC_MODEL.nominalTank_bar;
  let brakeChamber = prev.brakeChamber ?? 0;
  let emergencyBrakeActive = false;
  let effBrakeCmd = clamp(trk.brakeInput, 0, 1);
  if (trk.usePneumatics) {
    const pneu = stepTrailerPneumatics(
      { tankPressure_bar: airPressure_bar, chamberDemand: brakeChamber },
      effBrakeCmd,
      trk.supplyPressure_bar ?? TRAILER_PNEUMATIC_MODEL.nominalTank_bar,
      trk.brakeMode ?? 'ebs',
      dt,
    );
    airPressure_bar = pneu.state.tankPressure_bar;
    brakeChamber = pneu.state.chamberDemand;
    emergencyBrakeActive = pneu.emergencyBrakeActive;
    effBrakeCmd = pneu.effectiveBrake;
  }

  // Släpets termiska bromsfading (> 320 °C)
  const prevTemp = prev.brakeTemp_C ?? 40;
  const brakeFade = brakeFadeFactor(prevTemp);

  // Vattenplaning på släpets boggi (lättare släp / slitna däck tappar grepp tidigare i stående vatten)
  const waterDepth = trk.waterDepth_mm ?? 0;
  let muEff = trk.mu;
  let hydroplaning = false;
  if (waterDepth > 0 && Math.abs(vTLong) > 1.5) {
    const perWheelSideKg = axleLoad_kg / 4; // 2 axlar × 2 sidor
    const defl = computeTyreDeflection(perWheelSideKg, 0.49, spec.twinTyres);
    const vp = computeHydroplaningSpeed(defl.meanPressure_kPa, trk.treadDepth_mm ?? 10, waterDepth);
    const hg = hydroplaningGripFactor(vTLong, vp?.criticalSpeed_kmh ?? null, waterDepth);
    muEff = trk.mu * hg.gripScale;
    hydroplaning = hg.hydroplaning;
  }

  // Släpets bromskraft (inkl. termisk fading & vattenplaning) och rull-/luftmotstånd
  const brakeF = effBrakeCmd * brakeFade * muEff * G * cosG * axleLoad_kg;
  const resistF =
    TRAILER_MODEL.crr * spec.mass_kg * G * cosG +
    0.5 * TRAILER_MODEL.rho * TRAILER_MODEL.cd * spec.extraAeroArea_m2 * vTLong * vTLong;
  const gradeF = spec.mass_kg * G * sinG; // >0 uppför (drar bakåt), <0 nedför (skjuter på)

  // Uppdatera släpets egen bromstemperatur (2-axlig boggi värms vid färdbromsning och kyls av fartvind)
  const spdT = Math.abs(vTLong);
  const heatW = brakeF * spdT;
  const coolW = (32 + 10.5 * spdT) * (prevTemp - DRIVE_TEST.ambientTemp_C);
  const brakeTemp_C = clamp(
    prevTemp + ((heatW - coolW) / TRAILER_PNEUMATIC_MODEL.trailerBrakeThermalCap_JPerK) * dt,
    DRIVE_TEST.ambientTemp_C,
    800,
  );

  // Nuvarande krängningstillstånd → vänster/höger hjullaster (för lastkänslighet)
  let roll = prev.roll;
  let rollRate = prev.rollRate;
  const hArm = Math.max(0.2, spec.cogHeight_m - spec.rollAxisHeight_m);
  const calcLoads = (phi: number, phiDot: number, ayT: number) => {
    const mSusp = spec.rollStiffness_NmPerRad * phi + spec.rollDamping_NmsPerRad * phiDot;
    const mUnsprung = spec.mass_kg * ayT * spec.rollAxisHeight_m;
    const mTot = mSusp + mUnsprung;
    const dN = mTot / Math.max(0.5, G * spec.trackWidth_m);
    const rawL = axleLoad_kg / 2 - dN;
    const rawR = axleLoad_kg / 2 + dN;
    const mRestore = (axleLoad_kg * G * spec.trackWidth_m) / 2;
    return {
      left_kg: Math.max(0, rawL),
      right_kg: Math.max(0, rawR),
      wheelLift: rawL <= 0 || rawR <= 0,
      rollRatio: mRestore > 1 ? Math.abs(mTot) / mRestore : 0,
    };
  };

  let rT = prev.yawRate;
  let rTDot = 0;
  let fyT = 0;
  let skidding = false;
  let ayT = 0;

  // 2-DOF dynamisk släpdynamik vid körfart framåt ≥ 1,5 m/s; exakt kinematik vid krypfart & backning
  if (vTLong >= 1.5) {
    const wl0 = calcLoads(roll, rollRate, prev.yawRate * vTLong);
    const sumL = wl0.left_kg + wl0.right_kg;
    const asym = sumL > 1 ? Math.abs(wl0.right_kg - wl0.left_kg) / sumL : 0;
    const gripFac = Math.max(0.76, 1 - 0.18 * asym * asym);

    const capT = muEff * gripFac * axleLoad_kg * G;
    const fyMax = Math.sqrt(Math.max(0, capT * capT - Math.min(capT * 0.92, brakeF) ** 2));
    const caT = axleCorneringStiffness(axleLoad_kg / 2, spec.twinTyres) * 2 * gripFac;
    const iH = spec.izz_kgm2 + spec.mass_kg * spec.hitchToCog_m * spec.hitchToCog_m;

    // Boggiskrubb från släpets 2 ostyrda axlar (arm = bogieSpread / 2 per axel)
    const scrubArm = axleLoad_kg * (spec.bogieSpread_m / 2);
    const windLat = trk.windLatForce_N ?? 0;
    const windCpDist = spec.drawbarLength_m + spec.boxLength_m * 0.5;
    const mWindHitch = -windCpDist * windLat;

    const sub = 2;
    const h = dt / sub;
    for (let k = 0; k < sub; k++) {
      const vAxleLat = vTLatHitch - spec.hitchToAxle_m * rT;
      const alpha = -Math.atan2(vAxleLat, Math.max(1.5, vTLong));
      const fy = fyMax > 1 ? fyMax * Math.tanh((caT * alpha) / fyMax) : 0;
      const mScrub = -Math.tanh(rT * 4) * muEff * G * scrubArm;
      // Släpets egen EBS/ESC-dämpning vid kraftig pendling (TSM – Trailer Stability Mitigation)
      const psiDot = rT - trk.yawRate;
      const mTsm = trk.escEnabled && Math.abs(psiDot) > 0.12 && vTLong > 7 ? clamp(-psiDot * 140_000, -180_000, 180_000) : 0;
      rTDot = (-spec.hitchToAxle_m * fy + spec.mass_kg * spec.hitchToCog_m * aHLatT + mScrub + mTsm + mWindHitch) / Math.max(2000, iH);
      rT = clamp(rT + rTDot * h, -2.5, 2.5);
      fyT = fy;
      if (fyMax > 1 && Math.abs(fy) / fyMax > 0.88) skidding = true;
    }
    ayT = aHLatT - spec.hitchToCog_m * rTDot;
  } else {
    // Krypfart & backning: ren kinematisk ledekvation r_t = v_hitch_lat / L_t (ger äkta inskärning & backningsvikning!)
    rT = Math.abs(trk.v) > 1e-4 || Math.abs(trk.yawRate) > 1e-4 ? clamp(vTLatHitch / spec.hitchToAxle_m, -2.5, 2.5) : 0;
    ayT = vTLong * rT;
    const windLat = trk.windLatForce_N ?? 0;
    const windCpDist = spec.drawbarLength_m + spec.boxLength_m * 0.5;
    fyT = (spec.hitchToCog_m / spec.hitchToAxle_m) * spec.mass_kg * ayT - (windCpDist / spec.hitchToAxle_m) * windLat;
  }

  let heading = wrapAngle(prev.heading + rT * dt);
  psi = wrapAngle(heading - trk.heading);
  let jackknife = false;
  if (Math.abs(psi) >= TRAILER_MODEL.maxArticulation_rad) {
    jackknife = true;
    psi = Math.sign(psi) * TRAILER_MODEL.maxArticulation_rad;
    heading = wrapAngle(trk.heading + psi);
    rT = trk.yawRate;
  }
  const jackknifeWarn = Math.abs(psi) >= TRAILER_MODEL.jackknifeWarn_rad;

  // Släpets 1-DOF krängningspendel (P-delta + eventuell sidvind på skåpet)
  const mRoll =
    spec.mass_kg * hArm * (ayT * Math.cos(roll) + G * Math.sin(roll)) +
    (trk.windRollTorque_Nm ?? 0) -
    spec.rollStiffness_NmPerRad * roll -
    spec.rollDamping_NmsPerRad * rollRate;
  rollRate = clamp(rollRate + (mRoll / Math.max(500, spec.ixx_kgm2)) * dt, -3.5, 3.5);
  roll = clamp(roll + rollRate * dt, -0.6, 0.6);

  const wl = calcLoads(roll, rollRate, ayT);
  const tipped = wl.rollRatio >= 1.0 || Math.abs(roll) >= 0.24;

  // Krafter som släpet skickar tillbaka på dragbilens dragkrok:
  // Längsled: släpets rull-/luft-/backmotstånd + släpets EBS-broms + vind (släpmassans tröghet hanteras exakt via externalMass_kg!)
  const dirSign = Math.abs(vTLong) > 0.05 ? Math.sign(vTLong) : 0;
  const fTLongOnTruck = -gradeF + (trk.windLongForce_N ?? 0) - dirSign * (resistF + brakeF);
  // Verklig påskjutande kraft i dragstången [kN]: > 0 när släpets tröghet skjuter hårdare än släpets egen broms!
  const couplingCompressive_kN = (-spec.mass_kg * aHLongT + fTLongOnTruck) / 1000;
  // Sidled i släpets ram: F_hitch_on_trailer_lat = m_t·ay_t − fyT − windLat → på dragbilen är den motsatt!
  const windLatAll = trk.windLatForce_N ?? 0;
  const fTLatOnTruck = clamp(-(spec.mass_kg * ayT - fyT - windLatAll), -spec.mass_kg * G * 0.6, spec.mass_kg * G * 0.6);
  // Rotera tillbaka till dragbilens lokala ram (f, l) via ψ
  const hitchLongForce_N = fTLongOnTruck * cosP - fTLatOnTruck * sinP;
  const hitchLatForce_N = fTLongOnTruck * sinP + fTLatOnTruck * cosP;
  const hitchYawTorque_Nm = -trk.hitchBehindCog_m * hitchLatForce_N;

  // Glidande toppvärden (avklingar långsamt över ~2,5 s) för att visa aktuell RWA-kvot under älgtest/slalom
  const decay = Math.exp(-dt / 2.2);
  const peakTruckAy = Math.max(prev.peakTruckAy * decay, Math.abs(trk.ay));
  const peakTrailerAy = Math.max(prev.peakTrailerAy * decay, Math.abs(ayT));
  const rwaRatio = peakTruckAy >= 0.6 ? clamp(peakTrailerAy / peakTruckAy, 0.5, 3.5) : null;

  return {
    state: {
      heading,
      yawRate: rT,
      roll,
      rollRate,
      hitchX,
      hitchZ,
      travelled: prev.travelled + vTLong * dt,
      peakTruckAy,
      peakTrailerAy,
      brakeTemp_C,
      airPressure_bar,
      brakeChamber,
    },
    out: {
      articulationRad: psi,
      articulationDeg: (psi * 180) / Math.PI,
      ay: ayT,
      rollRad: roll,
      rollDeg: (roll * 180) / Math.PI,
      rollRatio: wl.rollRatio,
      wheelLoads: { left_kg: wl.left_kg, right_kg: wl.right_kg },
      wheelLift: wl.wheelLift,
      tipped,
      skidding: skidding || hydroplaning,
      jackknifeWarn,
      jackknife,
      rwaRatio,
      hitchLongForce_N,
      hitchHoldForce_N: resistF + brakeF,
      hitchLatForce_N,
      hitchYawTorque_Nm,
      brakeTemp_C,
      brakeFade,
      airPressure_bar,
      emergencyBrakeActive,
      hydroplaning,
      couplingCompressive_kN,
    },
  };
}
