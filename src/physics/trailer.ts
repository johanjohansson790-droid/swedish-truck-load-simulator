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

export type TrailerPresetId = 'none' | 'box12' | 'box18' | 'full32' | 'full38';
export type TrailerKind = 'center_axle' | 'full_trailer';
export type TrailerLoadPreset = 'balanced' | 'front' | 'rear' | 'high';

export interface TrailerLoadPresetMeta {
  id: TrailerLoadPreset;
  label: string;
  short: string;
  /** Relativ tyngdpunktsförskjutning av nyttolasten längs skåpet (− framåt, + bakåt) */
  shiftRatio: number;
  /** Extra tyngdpunktshöjd [m] för topptungt gods */
  cogHeightDelta_m: number;
  note: string;
}

export const TRAILER_LOAD_PRESETS: Record<TrailerLoadPreset, TrailerLoadPresetMeta> = {
  balanced: {
    id: 'balanced',
    label: 'Balanserad last',
    short: 'Mitt',
    shiftRatio: 0,
    cogHeightDelta_m: 0,
    note: 'Jämnt fördelad last i släpets skåp – balanserade axeltryck och förutsägbar följsamhet.',
  },
  front: {
    id: 'front',
    label: 'Framtungt släp',
    short: 'Fram',
    shiftRatio: -0.18,
    cogHeightDelta_m: 0,
    note: 'Tungt lastat fram i släpet – överlastar den korta dollyboggin och höjer led-1-pisksnärten (RWA) på fullsläp, eller ger för hög stödlast S på centralaxelkärra.',
  },
  rear: {
    id: 'rear',
    label: 'Baktungt släp',
    short: 'Bak',
    shiftRatio: 0.18,
    cogHeightDelta_m: 0,
    note: 'Tungt lastat bak i släpet – överlastar trippel-/bakboggin på fullsläp och ger negativ lyftande stödlast samt kraftigt ökad pisksnärt (RWA) på centralaxelkärra!',
  },
  high: {
    id: 'high',
    label: 'Topptungt släp (+0,48 m TP)',
    short: 'Hög TP',
    shiftRatio: 0,
    cogHeightDelta_m: 0.48,
    note: 'Högt staplat gods i släpet – sänker krängningsfrekvens och tippgräns kraftigt i kurvor och rondell.',
  },
};

export interface TrailerSpec {
  id: Exclude<TrailerPresetId, 'none'>;
  /** Släptyp: 1-leds centralaxelkärra ('center_axle') eller 2-leds vändskivesläp med styrbar dolly ('full_trailer') */
  kind?: TrailerKind;
  label: string;
  short: string;
  /** Släpets totala massa (exkl. stödlasten som bärs av dragbilen, eller inkl. – här total massa i rörelse) [kg] */
  mass_kg: number;
  /** Statisk stödlast på dragkroken [kg] (0 för vändskivesläp / full_trailer) */
  couplingLoad_kg: number;
  /** Avstånd från kopplingsögla till axelgruppens centrum L_t [m] (för full_trailer: totalt avstånd dragkrok → bakboggi) */
  hitchToAxle_m: number;
  /** Avstånd från kopplingsögla till släpets tyngdpunkt c_t [m] */
  hitchToCog_m: number;
  /** För 2-leds full_trailer: avstånd dragkrok → främre dollyboggi/vändkrans L_d [m] */
  dollyHitchToAxle_m?: number;
  /** För 2-leds full_trailer: axelavstånd vändkrans → bakre boggi/trippelboggi L_w [m] */
  turntableToRearAxle_m?: number;
  /** För 2-leds full_trailer: andel av totalmassan som bärs av främre dollyboggin (0–1) */
  frontAxleShare?: number;
  /** Antal axlar i släpets bakre axelgrupp (2 = boggi, 3 = trippelboggi för 5-axligt BK4-fullsläp) */
  rearBogieAxles?: 2 | 3;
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
  /** Sammanlagd krängstyvhet [Nm/rad] och krängdämpning [Nms/rad] för släpets luftfjädring */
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
  source: 'Antagna typsläp: 2-axliga centralaxelkärror, 4-axligt 24 m och 5-axligt 25,25 m BK4-vändskivesläp (UMTRI / SAE J2179 ledfordonsmodell, ej registrerade profiler)',
} as const;

export const TRAILER_PRESETS: Record<Exclude<TrailerPresetId, 'none'>, TrailerSpec> = {
  box12: {
    id: 'box12',
    kind: 'center_axle',
    label: '2-axlig skåpkärra 12 t (typsläp)',
    short: 'Släp 12 t',
    mass_kg: 12_000,
    couplingLoad_kg: 1_000,
    hitchToAxle_m: 5.4,
    hitchToCog_m: 4.95,
    rearBogieAxles: 2,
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
    rollStiffness_NmPerRad: 1_450_000,
    rollDamping_NmsPerRad: 98_000,
    extraAeroArea_m2: 2.2,
    note: 'Typsläp (antagna provdata): 12 t centralaxelkärra med 1 000 kg stödlast på kroken.',
  },
  box18: {
    id: 'box18',
    kind: 'center_axle',
    label: 'Tung skåpkärra 18 t (hög TP, typsläp)',
    short: 'Släp 18 t',
    mass_kg: 18_000,
    couplingLoad_kg: 1_000,
    hitchToAxle_m: 5.6,
    hitchToCog_m: 5.29,
    rearBogieAxles: 2,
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
    rollStiffness_NmPerRad: 1_950_000,
    rollDamping_NmsPerRad: 160_000,
    extraAeroArea_m2: 2.6,
    note: 'Typsläp (antagna provdata): 18 t tung centralaxelkärra med hög tyngdpunkt – tydlig bakåtförstärkning (RWA) i älgtest.',
  },
  full32: {
    id: 'full32',
    kind: 'full_trailer',
    label: '4-axligt vändskivesläp 32 t (24 m typsläp)',
    short: 'Fullsläp 32 t',
    mass_kg: 32_000,
    couplingLoad_kg: 0,
    hitchToAxle_m: 10.6,
    hitchToCog_m: 7.024,
    dollyHitchToAxle_m: 3.15,
    turntableToRearAxle_m: 7.45,
    frontAxleShare: 0.48,
    rearBogieAxles: 2,
    boxLength_m: 12.2,
    boxWidth_m: 2.55,
    boxHeight_m: 4.15,
    floorHeight_m: 1.22,
    drawbarLength_m: 2.05,
    bogieSpread_m: 1.36,
    trackWidth_m: 2.04,
    twinTyres: false,
    cogHeight_m: 2.05,
    rollAxisHeight_m: 0.72,
    izz_kgm2: 390_000,
    ixx_kgm2: 92_000,
    rollStiffness_NmPerRad: 3_500_000,
    rollDamping_NmsPerRad: 285_000,
    extraAeroArea_m2: 3.4,
    note: 'Typsläp (antagna provdata, ej registrerad profil): 32 t svenskt 4-axligt vändskivesläp (2-axlig dolly + 2-axlig bakboggi, 24 m / ~55–60 t ekipage, 0 kg stödlast på kroken).',
  },
  full38: {
    id: 'full38',
    kind: 'full_trailer',
    label: '5-axligt BK4-fullsläp 38 t (25,25 m typsläp)',
    short: 'BK4 38 t',
    mass_kg: 38_000,
    couplingLoad_kg: 0,
    hitchToAxle_m: 11.5,
    hitchToCog_m: 7.993,
    dollyHitchToAxle_m: 3.15,
    turntableToRearAxle_m: 8.35,
    frontAxleShare: 0.42,
    rearBogieAxles: 3,
    boxLength_m: 13.6,
    boxWidth_m: 2.55,
    boxHeight_m: 4.15,
    floorHeight_m: 1.22,
    drawbarLength_m: 2.05,
    bogieSpread_m: 1.32,
    trackWidth_m: 2.04,
    twinTyres: false,
    cogHeight_m: 2.08,
    rollAxisHeight_m: 0.72,
    izz_kgm2: 560_000,
    ixx_kgm2: 115_000,
    rollStiffness_NmPerRad: 4_300_000,
    rollDamping_NmsPerRad: 360_000,
    extraAeroArea_m2: 3.8,
    note: 'Typsläp (antagna provdata, ej registrerad profil): 38 t svenskt 5-axligt BK4-vändskivesläp (2-axlig dolly + 3-axlig trippelboggi bak, 13,6 m skåp → 25,25 m / ~64 t BK4-tågvikt, 0 kg stödlast på kroken).',
  },
};

export interface TrailerAxleLoadBreakdown {
  preset: TrailerLoadPreset;
  /** Totalt axeltryck på främre dollyboggin [kg] (0 för centralaxelkärra) */
  frontGroup_kg: number;
  /** Antal axlar i främre dollyboggin (0 eller 2) */
  frontAxles: number;
  /** Referensgräns för främre boggi på BK1/BK4 [kg] (18 000 kg vid 1,3–1,8 m) */
  frontGroupLimit_kg: number | null;
  /** Totalt axeltryck på bakre boggi / trippelboggi [kg] */
  rearGroup_kg: number;
  /** Antal axlar i bakre axelgrupp (2 eller 3) */
  rearAxles: number;
  /** Referensgräns för bakre boggi/trippel på BK1/BK4 [kg] (18 000 kg för 2-axlig boggi, 24 000 kg för 3-axlig trippel 2,64 m) */
  rearGroupLimit_kg: number;
  /** Statisk stödlast S på dragkroken [kg] (0 för fullsläp; negativ = lyftande dragkrok vid baktung kärra!) */
  couplingLoad_kg: number;
  /** Om någon axelgrupp eller stödlast överskrider typgränsen */
  overloaded: boolean;
  /** Svensk sammanfattning av eventuell obalans/överlast på släpet */
  warning: string | null;
}

export interface TrailerState {
  /** Släpets (skåpets) kurs i världskoordinater [rad] */
  heading: number;
  /** Släpets (skåpets) girhastighet [rad/s] */
  yawRate: number;
  /** För 2-leds full_trailer: styrbara främre dollyns kurs [rad] och girhastighet [rad/s] */
  dollyHeading?: number;
  dollyYawRate?: number;
  /** Släpets dynamiska krängningsvinkel [rad] (>0 = lutar åt höger) */
  roll: number;
  rollRate: number;
  /** Kopplingspunktens (dragkrokens) världsläge [m] */
  hitchX: number;
  hitchZ: number;
  /** För 2-leds full_trailer: vändkransens världsläge [m] */
  turntableX?: number;
  turntableZ?: number;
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
  /** Däckens relaxerade slipvinklar (främre dolly resp. bakboggi) och föregående dragstångstecken (för kopplingsklonk) */
  alphaFrontEff?: number;
  alphaRearEff?: number;
  prevDrawbarSign?: -1 | 0 | 1;
  /** Hystereslåsning och mjuk övergång (0–1) för pneumatisk vändkrans-/dollyspärr */
  dollyLockedLatched?: boolean;
  dollyLockBlend?: number;
}

export interface TrailerOutput {
  /** Relativ ledvinkel vid dragkroken (centralaxel: θ_släp − θ_bil; full_trailer: dollyns ψ_1 = θ_dolly − θ_bil) [rad] och [grader] */
  articulationRad: number;
  articulationDeg: number;
  /** Främre ledens (dollyns) vinkel ψ_1 vid dragkroken [rad] och [grader] */
  dollyArticulationRad: number;
  dollyArticulationDeg: number;
  /** Bakre ledens (vändkransens) vinkel ψ_2 = θ_släp − θ_dolly [rad] och [grader] (0 för centralaxel) */
  turntableArticulationRad: number;
  turntableArticulationDeg: number;
  /** Vändkransens världsläge [m] (samma som dragkroken för centralaxel) */
  turntableX: number;
  turntableZ: number;
  /** Släpets sidoacceleration vid tyngdpunkten [m/s²] */
  ay: number;
  /** Släpets krängningsvinkel [rad] och [grader] */
  rollRad: number;
  rollDeg: number;
  /** Släpets andel av egen tippgräns (0–1+) */
  rollRatio: number;
  /** Släpets hjullaster (summa vänster / höger över släpets axlar) [kg] */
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
  /** Skenbar lateral dragkroksmassa [kg] samt icke-tröghetsandel av sidokraft/girmoment för stabil 2×2-koppling mot drive.ts */
  hitchLatMass_kg: number;
  hitchLatForceNonInertial_N: number;
  hitchYawTorqueNonInertial_Nm: number;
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
  /** Dynamisk vertikal kraft nedåt på dragkroken vid inbromsning/acc. på centralaxelsläp [N] (0 på ledad dragstång) */
  hitchVertForce_N: number;
  /** Om pneumatisk vändkrans-/dollyspärr aktivt låser ψ_2 ≈ 0 vid lågfartsbackning (< 15 km/h) */
  dollyLockedActive: boolean;
  /** Sant i det steg dragstången slår igenom kopplingsglappet mellan drag och påskjutning */
  couplingClunk: boolean;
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
const smoothstep = (e0: number, e1: number, x: number) => {
  const t = clamp((x - e0) / Math.max(1e-6, e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
};

/**
 * Tillämpar ett lastfördelningsläge ('balanced' | 'front' | 'rear' | 'high') på ett typsläp med exakt
 * statisk balkjämvikt (tyngdpunktssatsen med antagen egenvikt 30 % för fullsläp, 34 % för centralaxelkärra).
 */
export function applyTrailerLoadPreset(base: TrailerSpec, preset: TrailerLoadPreset): TrailerSpec {
  if (preset === 'balanced') return base;
  const meta = TRAILER_LOAD_PRESETS[preset];
  const isFull = base.kind === 'full_trailer';
  const tareShare = isFull ? 0.3 : 0.34;
  const cargoShare = 1 - tareShare;
  const deltaCog_m = cargoShare * meta.shiftRatio * base.boxLength_m;

  const cogHeight_m = base.cogHeight_m + meta.cogHeightDelta_m;
  const hArm0 = Math.max(0.2, base.cogHeight_m - base.rollAxisHeight_m);
  const hArm1 = Math.max(0.2, cogHeight_m - base.rollAxisHeight_m);
  const ixx_kgm2 = base.ixx_kgm2 * (1 + 0.68 * ((hArm1 * hArm1) / (hArm0 * hArm0) - 1));

  if (isFull) {
    const ld = base.dollyHitchToAxle_m ?? 3.15;
    const lw = base.turntableToRearAxle_m ?? 7.45;
    const c0 = lw * (1 - (base.frontAxleShare ?? 0.48));
    const cNew = clamp(c0 + deltaCog_m, lw * 0.2, lw * 0.82);
    const frontAxleShare = clamp(1 - cNew / lw, 0.18, 0.8);
    // Förskjuten last mot någon ände ökar girtrögheten enligt Steiners sats (m_cargo · Δx²)
    const cargoMass = base.mass_kg * cargoShare;
    const izz_kgm2 = base.izz_kgm2 + cargoMass * deltaCog_m * deltaCog_m;
    return {
      ...base,
      frontAxleShare,
      hitchToCog_m: ld + cNew,
      cogHeight_m,
      ixx_kgm2,
      izz_kgm2,
    };
  }

  // Centralaxelkärra: jämvikt kring dragkrok (x = 0) och centralaxelboggi (x = hitchToAxle_m)
  const lt = base.hitchToAxle_m;
  const cNew = clamp(base.hitchToCog_m + deltaCog_m, lt * 0.65, lt * 1.08);
  const couplingLoad_kg = Math.round(base.mass_kg * (1 - cNew / lt));
  const cargoMass = base.mass_kg * cargoShare;
  const izz_kgm2 = base.izz_kgm2 + cargoMass * deltaCog_m * deltaCog_m;
  return {
    ...base,
    hitchToCog_m: cNew,
    couplingLoad_kg,
    cogHeight_m,
    ixx_kgm2,
    izz_kgm2,
  };
}

/** Referensgräns för 2-axlig boggi / två enkelaxlar (BK1/BK4) utifrån axelavstånd [m]. */
function trailerBogieRefLimitKg(spread_m: number): number {
  if (spread_m < 1.0) return 11_500;
  if (spread_m < 1.3) return 16_000;
  if (spread_m < 1.8) return 18_000;
  return 20_000;
}

/** Referensgräns för 3-axlig trippelaxel (BK1/BK4) utifrån ytteravstånd [m]. */
function trailerTripleRefLimitKg(outerSpan_m: number): number {
  if (outerSpan_m < 2.6) return 21_000;
  if (outerSpan_m < 4.4) return 24_000;
  if (outerSpan_m < 4.7) return 25_000;
  return 26_000;
}

/**
 * Statisk axel- och boggilastfördelning på släpet enligt exakt balkjämvikt, inkl. kontroll mot svenska
 * BK1/BK4-typgränser utifrån aktuellt axelavstånd inom boggi/trippel.
 */
export function computeTrailerAxleLoads(
  base: TrailerSpec,
  preset: TrailerLoadPreset = 'balanced',
): TrailerAxleLoadBreakdown {
  const eff = applyTrailerLoadPreset(base, preset);
  const isFull = eff.kind === 'full_trailer';
  const rearAxles = eff.rearBogieAxles ?? 2;
  const rearGroupLimit_kg =
    rearAxles >= 3 ? trailerTripleRefLimitKg(eff.bogieSpread_m * 2) : trailerBogieRefLimitKg(eff.bogieSpread_m);

  if (isFull) {
    const fShare = eff.frontAxleShare ?? 0.48;
    const frontGroup_kg = eff.mass_kg * fShare;
    const rearGroup_kg = eff.mass_kg * (1 - fShare);
    const frontGroupLimit_kg = trailerBogieRefLimitKg(eff.bogieSpread_m);
    const frontOver = frontGroup_kg > frontGroupLimit_kg + 1;
    const rearOver = rearGroup_kg > rearGroupLimit_kg + 1;
    const warning = frontOver
      ? `Dollyboggi överlastad (${Math.round(frontGroup_kg).toLocaleString('sv-SE')} > ${frontGroupLimit_kg.toLocaleString('sv-SE')} kg)`
      : rearOver
        ? `${rearAxles >= 3 ? 'Trippelboggi' : 'Bakboggi'} överlastad (${Math.round(rearGroup_kg).toLocaleString('sv-SE')} > ${rearGroupLimit_kg.toLocaleString('sv-SE')} kg)`
        : null;
    return {
      preset,
      frontGroup_kg,
      frontAxles: 2,
      frontGroupLimit_kg,
      rearGroup_kg,
      rearAxles,
      rearGroupLimit_kg,
      couplingLoad_kg: 0,
      overloaded: frontOver || rearOver,
      warning,
    };
  }

  const couplingLoad_kg = eff.couplingLoad_kg;
  const rearGroup_kg = eff.mass_kg - couplingLoad_kg;
  const rearOver = rearGroup_kg > rearGroupLimit_kg + 1;
  const badCoupling = couplingLoad_kg < 0 || couplingLoad_kg > 1500;
  const warning =
    couplingLoad_kg < 0
      ? `Negativ stödlast (${Math.round(couplingLoad_kg)} kg) – släpkärran lyfter dragkroken och pendlar!`
      : couplingLoad_kg > 1500
        ? `Hög stödlast på kroken (${Math.round(couplingLoad_kg).toLocaleString('sv-SE')} kg > 1 500 kg)`
        : rearOver
          ? `Kärrboggi överlastad (${Math.round(rearGroup_kg).toLocaleString('sv-SE')} > ${rearGroupLimit_kg.toLocaleString('sv-SE')} kg)`
          : null;
  return {
    preset,
    frontGroup_kg: 0,
    frontAxles: 0,
    frontGroupLimit_kg: null,
    rearGroup_kg,
    rearAxles,
    rearGroupLimit_kg,
    couplingLoad_kg,
    overloaded: rearOver || badCoupling,
    warning,
  };
}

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
 * Exakt 2-leds geometrisk inskärning (off-tracking) för ett 4- eller 5-axligt vändskivesläp (fullsläp med dolly)
 * i en stadig kurva med radie R [m]:
 *   R_H = √(R² + d_oh²),  R_D = √(R_H² − L_d²),  R_T = √(R_D² − L_w²),  ΔR = R − R_T
 * där L_d är avståndet dragkrok → dolly/vändkrans och L_w är avståndet vändkrans → bakboggi/trippelboggi.
 */
export function fullTrailerOffTracking(
  radius_m: number,
  truckRearOverhang_m: number,
  dollyHitchToAxle_m: number,
  turntableToRearAxle_m: number,
): { dollyRadius_m: number; rearRadius_m: number; offTracking_m: number } {
  const rhSq = radius_m * radius_m + truckRearOverhang_m * truckRearOverhang_m;
  const rdSq = Math.max(0, rhSq - dollyHitchToAxle_m * dollyHitchToAxle_m);
  const rtSq = Math.max(0, rdSq - turntableToRearAxle_m * turntableToRearAxle_m);
  const dollyRadius_m = Math.sqrt(rdSq);
  const rearRadius_m = Math.sqrt(rtSq);
  return {
    dollyRadius_m,
    rearRadius_m,
    offTracking_m: Math.max(0, radius_m - rearRadius_m),
  };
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
  const isFull = spec.kind === 'full_trailer';
  const ld = spec.dollyHitchToAxle_m ?? 3.15;
  const lw = spec.turntableToRearAxle_m ?? 7.45;
  const rearAxles = spec.rearBogieAxles ?? 2;
  const offTrackingR16_m = isFull
    ? fullTrailerOffTracking(16, dOh, ld, lw).offTracking_m
    : trailerOffTracking(16, dOh, spec.hitchToAxle_m);
  const offTrackingR25_m = isFull
    ? fullTrailerOffTracking(25, dOh, ld, lw).offTracking_m
    : trailerOffTracking(25, dOh, spec.hitchToAxle_m);

  // Släpets P-delta-avstyvade krängningsfrekvens
  const hArm = Math.max(0.2, spec.cogHeight_m - spec.rollAxisHeight_m);
  const kEff = Math.max(100_000, spec.rollStiffness_NmPerRad - spec.mass_kg * G * hArm);
  const rollFreq_Hz = Math.sqrt(kEff / Math.max(1000, spec.ixx_kgm2)) / (2 * Math.PI);

  // Frekvensrespons för 1- eller 2-leds ledoscillator vid f = 0,5 Hz (ω = π rad/s, SAE J2179)
  const rwaAt = (v_ms: number): number => {
    const axleLoad = Math.max(1000, spec.mass_kg - spec.couplingLoad_kg);
    const w = Math.PI;
    const vSafe = Math.max(4, v_ms);
    const hitchAmp = Math.hypot(1, (w * dOh) / vSafe);

    if (isFull) {
      const fShare = spec.frontAxleShare ?? 0.48;
      const mFront = axleLoad * fShare;
      const mRear = axleLoad * (1 - fShare);
      // Led 1 (dolly): punktmassan som vilar på vändkransen (mFront) på dragstångens hävarm L_d
      const caD = axleCorneringStiffness(mFront / 2, spec.twinTyres) * 2;
      const iD = Math.max(12_000, mFront * ld * ld + 12_000);
      const wn2D = (caD * ld) / iD;
      const dampD = (caD * ld * ld) / (iD * vSafe);
      const gainDolly = wn2D / Math.max(1e-3, Math.hypot(wn2D - w * w, dampD * w));

      // Led 2 (skåpvagn kring vändkransen): Steiners sats I_TT = I_zz + m·c² med faktisk TP-position cRear
      const cRear = clamp(spec.hitchToCog_m - ld, lw * 0.18, lw * 0.85);
      const caR = axleCorneringStiffness(mRear / rearAxles, spec.twinTyres) * rearAxles;
      const iTT = spec.izz_kgm2 + spec.mass_kg * cRear * cRear;
      const wn2R = (caR * lw) / iTT;
      const dampR = (caR * lw * lw) / (iTT * vSafe);
      const gainRear =
        Math.hypot(wn2R, dampR * w * (1 - cRear / lw)) /
        Math.max(1e-3, Math.hypot(wn2R - w * w, dampR * w));
      // Kaskadförstärkning genom två leder (dragkrok → dolly → vändkrans → bakboggi/trippelboggi)
      return clamp(hitchAmp * gainDolly * gainRear, 1.0, 3.2);
    }

    const ca = axleCorneringStiffness(axleLoad / rearAxles, spec.twinTyres) * rearAxles;
    const iH = spec.izz_kgm2 + spec.mass_kg * spec.hitchToCog_m * spec.hitchToCog_m;
    const wn2 = (ca * spec.hitchToAxle_m) / iH;
    const damp = (ca * spec.hitchToAxle_m * spec.hitchToAxle_m) / (iH * vSafe);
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
  spec?: TrailerSpec,
): TrailerState {
  const [fx, fz] = forwardVector(truckHeading);
  const hitchX = truckX - hitchBehindCog_m * fx;
  const hitchZ = truckZ - hitchBehindCog_m * fz;
  const ld = spec?.kind === 'full_trailer' ? (spec.dollyHitchToAxle_m ?? 3.15) : 0;
  return {
    heading: truckHeading,
    yawRate: 0,
    dollyHeading: truckHeading,
    dollyYawRate: 0,
    roll: 0,
    rollRate: 0,
    hitchX,
    hitchZ,
    turntableX: hitchX - ld * fx,
    turntableZ: hitchZ - ld * fz,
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
  /** Separat släpsträckbroms ("släpbromsventil" / trolley valve, 0–1) – sträcker ut ekipaget i kurva/nedförsbacke */
  stretchBrakeInput?: number;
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
  /** Pneumatisk dolly-/vändkransspärr begärd (låser ψ_2 → 0 på 2-leds fullsläp under 15 km/h vid backning) */
  dollyLocked?: boolean;
  /** Faktor på släpets rullmotstånd (t.ex. 0,90 när lyftbar släpaxel T1/B1 är upplyft); standard 1 */
  crrFactor?: number;
}

/**
 * Stega släpets realtidsfysik ett delsteg `dt` [s] och beräkna dragkrokskrafterna som skickas tillbaka
 * till dragbilen. Stöder både 1-leds centralaxel-skåpkärra (`center_axle`) och 2-leds 4-axligt
 * svenskt vändskivesläp med styrbar dolly (`full_trailer`).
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
  const isFull = spec.kind === 'full_trailer';
  const rearAxles = spec.rearBogieAxles ?? 2;
  const totalAxles = isFull ? 2 + rearAxles : rearAxles;

  if (dt <= 1e-6) {
    const prevDollyHeading0 = isFull ? (prev.dollyHeading ?? prev.heading) : prev.heading;
    const psi10 = wrapAngle(prevDollyHeading0 - trk.heading);
    const psi20 = isFull ? wrapAngle(prev.heading - prevDollyHeading0) : 0;
    const prevTemp0 = prev.brakeTemp_C ?? 40;
    const air0 = prev.airPressure_bar ?? TRAILER_PNEUMATIC_MODEL.nominalTank_bar;
    return {
      state: { ...prev, hitchX, hitchZ },
      out: {
        articulationRad: psi10,
        articulationDeg: (psi10 * 180) / Math.PI,
        dollyArticulationRad: psi10,
        dollyArticulationDeg: (psi10 * 180) / Math.PI,
        turntableArticulationRad: psi20,
        turntableArticulationDeg: (psi20 * 180) / Math.PI,
        turntableX: prev.turntableX ?? hitchX,
        turntableZ: prev.turntableZ ?? hitchZ,
        ay: 0,
        rollRad: prev.roll,
        rollDeg: (prev.roll * 180) / Math.PI,
        rollRatio: 0,
        wheelLoads: { left_kg: axleLoad_kg / 2, right_kg: axleLoad_kg / 2 },
        wheelLift: false,
        tipped: false,
        skidding: false,
        jackknifeWarn: Math.abs(psi10) >= TRAILER_MODEL.jackknifeWarn_rad || Math.abs(psi20) >= TRAILER_MODEL.jackknifeWarn_rad,
        jackknife: false,
        rwaRatio: null,
        hitchLongForce_N: 0,
        hitchHoldForce_N: 0,
        hitchLatForce_N: 0,
        hitchYawTorque_Nm: 0,
        hitchLatMass_kg: 0,
        hitchLatForceNonInertial_N: 0,
        hitchYawTorqueNonInertial_Nm: 0,
        brakeTemp_C: prevTemp0,
        brakeFade: brakeFadeFactor(prevTemp0),
        airPressure_bar: air0,
        emergencyBrakeActive: false,
        hydroplaning: false,
        couplingCompressive_kN: 0,
        hitchVertForce_N: 0,
        dollyLockedActive: Boolean(prev.dollyLockedLatched),
        couplingClunk: false,
      },
    };
  }

  // Dragkrokens hastighet och acceleration i dragbilens lokala ram
  const vHf = trk.v;
  const vHl = trk.vy - trk.hitchBehindCog_m * trk.yawRate;
  const aHf = trk.ax + trk.hitchBehindCog_m * trk.yawRate * trk.yawRate;
  const aHl = trk.ay - trk.hitchBehindCog_m * trk.yawAcc;

  // Relativ ledvinkel vid dragkroken (centralaxel: θ_släp − θ_bil; full_trailer: θ_dolly − θ_bil)
  const prevDollyHeading = isFull ? (prev.dollyHeading ?? prev.heading) : prev.heading;
  let psi1 = wrapAngle(prevDollyHeading - trk.heading);
  const cosP1 = Math.cos(psi1);
  const sinP1 = Math.sin(psi1);
  const vDLong = vHf * cosP1 + vHl * sinP1;
  const vDLatHitch = -vHf * sinP1 + vHl * cosP1;
  const aDLong = aHf * cosP1 + aHl * sinP1;
  const aDLatHitch = -aHf * sinP1 + aHl * cosP1;

  // Släpets egna 2-lednings tryckluftsbroms (DUOMATIC röd matning + gul styrning)
  let airPressure_bar: number = prev.airPressure_bar ?? TRAILER_PNEUMATIC_MODEL.nominalTank_bar;
  let brakeChamber = prev.brakeChamber ?? 0;
  let emergencyBrakeActive = false;
  // Släpsträckbroms (H): moduleras som verklig Volvo Stretch Brake (~38 % bromstryck) så dragstången sträcks med >92 % bibehållet sidogrepp
  const stretchCmd = 0.38 * clamp(trk.stretchBrakeInput ?? 0, 0, 1);
  let effBrakeCmd: number;
  if (trk.usePneumatics) {
    const rawBrakeCmd = clamp(Math.max(trk.brakeInput, stretchCmd), 0, 1);
    const pneu = stepTrailerPneumatics(
      { tankPressure_bar: airPressure_bar, chamberDemand: brakeChamber },
      rawBrakeCmd,
      trk.supplyPressure_bar ?? TRAILER_PNEUMATIC_MODEL.nominalTank_bar,
      trk.brakeMode ?? 'ebs',
      dt,
    );
    airPressure_bar = pneu.state.tankPressure_bar;
    brakeChamber = pneu.state.chamberDemand;
    emergencyBrakeActive = pneu.emergencyBrakeActive;
    effBrakeCmd = pneu.effectiveBrake;
  } else {
    // Första ordningens EBS-tryckramp (τ = 0,075 s) även i förenklat läge så RSP-/färdbroms inte ger steg-hopp i dragkrokskraft
    const svcTarget = clamp(trk.brakeInput, 0, 1);
    const svcAlpha = dt > 0 ? 1 - Math.exp(-dt / 0.075) : 1;
    brakeChamber = clamp(brakeChamber + (svcTarget - brakeChamber) * svcAlpha, 0, 1);
    effBrakeCmd = clamp(Math.max(brakeChamber, stretchCmd), 0, 1);
  }

  // Släpets termiska bromsfading (> 320 °C)
  const prevTemp = prev.brakeTemp_C ?? 40;
  const brakeFade = brakeFadeFactor(prevTemp);

  // Vattenplaning på släpets axlar
  const waterDepth = trk.waterDepth_mm ?? 0;
  let muEff = trk.mu;
  let hydroplaning = false;
  if (waterDepth > 0 && Math.abs(vDLong) > 1.5) {
    const perWheelSideKg = axleLoad_kg / (totalAxles * 2);
    const defl = computeTyreDeflection(perWheelSideKg, 0.49, spec.twinTyres);
    const vp = computeHydroplaningSpeed(defl.meanPressure_kPa, trk.treadDepth_mm ?? 10, waterDepth);
    const hg = hydroplaningGripFactor(vDLong, vp?.criticalSpeed_kmh ?? null, waterDepth);
    muEff = trk.mu * hg.gripScale;
    hydroplaning = hg.hydroplaning;
  }

  // Släpets bromskraft (inkl. termisk fading & vattenplaning; axleLoad_kg innehåller redan cosG!) och rull-/luftmotstånd
  const brakeF = effBrakeCmd * brakeFade * muEff * G * axleLoad_kg;
  const resistF =
    TRAILER_MODEL.crr * (trk.crrFactor ?? 1) * spec.mass_kg * G * cosG +
    0.5 * TRAILER_MODEL.rho * TRAILER_MODEL.cd * spec.extraAeroArea_m2 * vDLong * vDLong;
  const gradeF = spec.mass_kg * G * sinG;

  // Uppdatera släpets egen bromstemperatur (4-/5-axligt fullsläp har motsvarande större bromskapacitet än 2-axlig kärra)
  const spdT = Math.abs(vDLong);
  const heatW = brakeF * spdT;
  const thermScale = totalAxles >= 5 ? 2.25 : isFull ? 1.85 : 1.0;
  const coolW = (32 + 10.5 * spdT) * thermScale * (prevTemp - DRIVE_TEST.ambientTemp_C);
  const brakeTemp_C = clamp(
    prevTemp + ((heatW - coolW) / (TRAILER_PNEUMATIC_MODEL.trailerBrakeThermalCap_JPerK * thermScale)) * dt,
    DRIVE_TEST.ambientTemp_C,
    800,
  );

  // Nuvarande krängningstillstånd → vänster/höger hjullaster (för lastkänslighet)
  let roll = prev.roll;
  let rollRate = prev.rollRate;
  const hArm = Math.max(0.2, spec.cogHeight_m - spec.rollAxisHeight_m);
  const calcLoads = (phi: number, phiDot: number, ayT: number) => {
    const mElastic = spec.rollStiffness_NmPerRad * phi;
    const mSusp = mElastic + spec.rollDamping_NmsPerRad * phiDot;
    const mUnsprung = axleLoad_kg * ayT * spec.rollAxisHeight_m;
    const mTot = mSusp + mUnsprung;
    const dN = mTot / Math.max(0.5, G * spec.trackWidth_m);
    const rawL = axleLoad_kg / 2 - dN;
    const rawR = axleLoad_kg / 2 + dN;
    const mRestore = (axleLoad_kg * G * spec.trackWidth_m) / 2;
    return {
      left_kg: clamp(rawL, 0, axleLoad_kg),
      right_kg: clamp(rawR, 0, axleLoad_kg),
      wheelLift: rawL <= 0 || rawR <= 0,
      rollRatio: mRestore > 1 ? Math.abs(mElastic + mUnsprung) / mRestore : 0,
    };
  };

  let dollyHeading = prevDollyHeading;
  let rD = isFull ? (prev.dollyYawRate ?? prev.yawRate) : prev.yawRate;
  let heading = prev.heading;
  let rT = prev.yawRate;
  let fyT = 0;
  let skidding = false;
  let ayT = 0;
  let jackknife = false;
  let jackknifeWarn = false;
  let psi2 = 0;
  let turntableX = hitchX;
  let turntableZ = hitchZ;
  let vTLong = vDLong;
  let aTLong = aDLong;
  let kRearForMass = 0;
  let mDollySelf = 0;
  let mBoxFull = spec.mass_kg;
  let fRearLong_N = 0;
  let fDollyLong_N = 0;
  let alphaFrontEff = prev.alphaFrontEff;
  let alphaRearEff = prev.alphaRearEff;
  let dollyLockedActive = false;
  let dollyLockedLatched = false;
  let dollyLockBlend = prev.dollyLockBlend ?? 0;
  let bLock = 0;
  let fullBranchData: {
    ld: number;
    cRear: number;
    lockW: number;
    rDDot_L: number;
    aTLong_L: number;
    ayT_L: number;
    fyDolly_L: number;
    fyT_L: number;
    cosP2Pre_L: number;
    sinP2Pre_L: number;
    psi2Out_L: number;
    kDolly_L: number;
    d_rDDot_L: number;
    d_rDDotDLat_L: number;
    rDDot_U: number;
    aTLong_U: number;
    ayT_U: number;
    fyDolly_U: number;
    fyT_U: number;
    cosP2Pre_U: number;
    sinP2Pre_U: number;
    psi2Out_U: number;
    kDolly_U: number;
    d_rDDot_U: number;
    d_rDDotDLat_U: number;
    kRear_U: number;
    jkPen1_U: number;
    jkPen2_U: number;
    wR_U: number;
  } | null = null;
  const jkSoftStart = TRAILER_MODEL.maxArticulation_rad - (4 * Math.PI) / 180;
  const jkMinCloseRate = 0.035;

  if (isFull) {
    // =========================================================================
    // 2-LEDS FULLSLÄP (STYRBAR 2-AXLIG DOLLY + VÄNDKRANS + 2-/3-AXLIG SKÅPVAGN)
    // =========================================================================
    const ld = spec.dollyHitchToAxle_m ?? 3.15;
    const lw = spec.turntableToRearAxle_m ?? 7.45;
    const frontShare = spec.frontAxleShare ?? 0.48;
    const frontLoad_kg = axleLoad_kg * frontShare;
    const rearLoad_kg = axleLoad_kg * (1 - frontShare);
    const dollyOwnShare = 0.06;
    mDollySelf = spec.mass_kg * dollyOwnShare;
    mBoxFull = spec.mass_kg - mDollySelf;
    const mDollyEff = spec.mass_kg * frontShare;
    const cRear = clamp((lw * (1 - frontShare)) / (1 - dollyOwnShare), lw * 0.15, lw * 0.92);

    const wl0 = calcLoads(roll, rollRate, prev.yawRate * vDLong);
    const sumL = wl0.left_kg + wl0.right_kg;
    const asym = sumL > 1 ? Math.abs(wl0.right_kg - wl0.left_kg) / sumL : 0;
    const gripFac = Math.max(0.76, 1 - 0.18 * asym * asym);

    // --- LED 1 & 2 hålls 100 % åtskilda mellan låst (_L) och olåst (_U) över hela dollyLockBlend ---
    const prevPsi2Early = wrapAngle(prev.heading - prevDollyHeading);
    const prevLatched = Boolean(prev.dollyLockedLatched);
    const canLockDolly =
      Boolean(trk.dollyLocked) &&
      (prevLatched
        ? Math.abs(trk.v) < 4.55 && Math.abs(prevPsi2Early) <= (18 * Math.PI) / 180
        : Math.abs(trk.v) < 3.95 && Math.abs(prevPsi2Early) <= (15 * Math.PI) / 180);
    dollyLockedLatched = canLockDolly;
    dollyLockedActive = canLockDolly;
    const targetLockBlend = canLockDolly ? 1 : 0;
    const prevLockBlend = prev.dollyLockBlend ?? targetLockBlend;
    const lockStep = dt / 0.25;
    dollyLockBlend =
      prevLockBlend < targetLockBlend
        ? Math.min(targetLockBlend, prevLockBlend + lockStep)
        : Math.max(targetLockBlend, prevLockBlend - lockStep);
    bLock = smoothstep(0, 1, dollyLockBlend);

    const hasKinVel = Math.abs(trk.v) > 1e-4 || Math.abs(trk.yawRate) > 1e-4;
    const lEffKinLocked =
      (frontShare * ld * ld + (1 - frontShare) * (ld + lw) * (ld + lw)) /
      Math.max(0.5, frontShare * ld + (1 - frontShare) * (ld + lw));
    const rDKinLocked = hasKinVel ? clamp(vDLatHitch / lEffKinLocked, -2.5, 2.5) : 0;
    const rDKinUnlocked = hasKinVel ? clamp(vDLatHitch / ld, -2.5, 2.5) : 0;

    const rD0 = rD;
    const alphaFront0 = alphaFrontEff;
    const alphaRear0 = alphaRearEff;
    const windLatFull = trk.windLatForce_N ?? 0;
    const wD = vDLong >= 2.4 ? 1 : vDLong >= 1.0 ? smoothstep(1.0, 2.4, vDLong) : 0;
    const lockW = wD;

    const capD = muEff * gripFac * frontLoad_kg * G;
    const brakeFD = brakeF * frontShare;
    const fyMaxD = Math.sqrt(Math.max(0, capD * capD - Math.min(capD * 0.92, brakeFD) ** 2));
    const caD = axleCorneringStiffness(frontLoad_kg / 2, spec.twinTyres) * 2 * gripFac;
    const scrubArmD = frontLoad_kg * (spec.bogieSpread_m / 2);

    // === LÅST GREN (_L): dolly + skåpvagn som EN sammanhållen stel 1-ledsenhet kring dragkroken ===
    let dollyHeading_L = prevDollyHeading;
    let rD_L = rD0;
    let rDDot_L = 0;
    let fyDollyDyn_L = 0;
    let fyDolly_L = 0;
    let fyTDyn_L = 0;
    let fyT_L = 0;
    let alphaFront_L = alphaFront0;
    let alphaRear_L = alphaRear0;
    let skid_L = false;
    let kDolly_L = 1;
    let d_rDDot_L = 0;
    let d_rDDotDLat_L = 0;
    let jkPen1_L = 0;
    let jackknife_L = false;
    let heading_L = prev.heading;
    let rT_L = rD0;
    let vTLong_L = vDLong;
    let aTLong_L = aDLong;
    let ayT_L = 0;
    let cosP2Pre_L = Math.cos(prevPsi2Early);
    let sinP2Pre_L = Math.sin(prevPsi2Early);
    let psi2Out_L = prevPsi2Early;

    if (bLock > 0) {
      if (vDLong >= 1.0) {
        const cDolly = 0.6 * ld;
        const cBox = ld + cRear;
        const mArmLocked = mDollySelf * cDolly + mBoxFull * cBox;
        const iHLocked = Math.max(
          20_000,
          12_000 + mDollySelf * cDolly * cDolly + 0.55 * spec.izz_kgm2 + mBoxFull * cBox * cBox,
        );
        const capR = muEff * gripFac * rearLoad_kg * G;
        const brakeFR = brakeF * (1 - frontShare);
        const fyMaxR = Math.sqrt(Math.max(0, capR * capR - Math.min(capR * 0.92, brakeFR) ** 2));
        const caR = axleCorneringStiffness(rearLoad_kg / rearAxles, spec.twinTyres) * rearAxles * gripFac;
        const scrubArmR = rearAxles >= 3 ? (2 / 3) * rearLoad_kg * spec.bogieSpread_m : rearLoad_kg * (spec.bogieSpread_m / 2);
        const windCpTt = Math.max(1.5, spec.boxLength_m * 0.5 - (ld - spec.drawbarLength_m));
        const mWindLocked = -(ld + windCpTt) * windLatFull;

        const sub = 2;
        const h = dt / sub;
        for (let k = 0; k < sub; k++) {
          const vxL = Math.max(1.5, vDLong);
          const vDLatAxle = vDLatHitch - ld * rD_L;
          const alphaDRaw = -Math.atan2(vDLatAxle, vxL);
          const tauD = DRIVE_TEST.tyreRelaxationLength_m / Math.max(2.0, vxL);
          const blendD = h > 0 ? 1 - Math.exp(-h / Math.max(0.008, tauD)) : 1;
          alphaFront_L = alphaFront_L === undefined ? alphaDRaw : alphaFront_L + (alphaDRaw - alphaFront_L) * blendD;
          const fyD = fyMaxD > 1 ? fyMaxD * Math.tanh((caD * alphaFront_L) / fyMaxD) : 0;

          const vRearLat = vDLatHitch - (ld + lw) * rD_L;
          const alphaRRaw = -Math.atan2(vRearLat, vxL);
          alphaRear_L = alphaRear_L === undefined ? alphaRRaw : alphaRear_L + (alphaRRaw - alphaRear_L) * blendD;
          const fyR = fyMaxR > 1 ? fyMaxR * Math.tanh((caR * alphaRear_L) / fyMaxR) : 0;

          const mScrubD = -Math.tanh(rD_L * 4) * muEff * G * scrubArmD;
          const mScrubR = -Math.tanh(rD_L * 4) * muEff * G * scrubArmR;
          const psi1Dot = rD_L - trk.yawRate;
          const mTsmD = trk.escEnabled && Math.abs(psi1Dot) > 0.14 && vDLong > 7 ? clamp(-psi1Dot * 110_000, -140_000, 140_000) : 0;
          rDDot_L = (-ld * fyD - (ld + lw) * fyR + mArmLocked * aDLatHitch + mScrubD + mScrubR + mTsmD + mWindLocked) / iHLocked;
          rD_L = clamp(rD_L + rDDot_L * h, -2.5, 2.5);
          fyDollyDyn_L = fyD;
          fyTDyn_L = fyR;
          if ((fyMaxD > 1 && Math.abs(fyD) / fyMaxD > 0.88) || (fyMaxR > 1 && Math.abs(fyR) / fyMaxR > 0.88)) skid_L = true;
        }
        if (vDLong < 2.4) {
          rD_L = lockW * rD_L + (1 - lockW) * rDKinLocked;
          rDDot_L = lockW * rDDot_L;
        }
        kDolly_L = lockW * (1 - (ld * mArmLocked) / iHLocked) + (1 - lockW);
        d_rDDotDLat_L = lockW * (mArmLocked / iHLocked);
        d_rDDot_L = d_rDDotDLat_L * cosP1;
      } else {
        rD_L = rDKinLocked;
        alphaFront_L = 0;
        alphaRear_L = 0;
      }

      const psi1Tent_L = wrapAngle(prevDollyHeading + rD_L * dt - trk.heading);
      const rel1_L = rD_L - trk.yawRate;
      const closeRate1_L = Math.sign(psi1Tent_L) * rel1_L;
      const geoPen1_L =
        Math.abs(psi1Tent_L) > jkSoftStart
          ? smoothstep(jkSoftStart, TRAILER_MODEL.maxArticulation_rad, Math.abs(psi1Tent_L))
          : 0;
      if (geoPen1_L > 0) {
        if (closeRate1_L > jkMinCloseRate) {
          const rDCap_L = trk.yawRate + Math.sign(rel1_L) * jkMinCloseRate;
          const dampBlend = vDLong < 1.0 ? geoPen1_L : dt > 0 ? 1 - Math.exp(-dt * 28 * geoPen1_L) : 1;
          rD_L = rD_L + (rDCap_L - rD_L) * dampBlend;
        }
        const pen1_L = geoPen1_L * smoothstep(-0.12, 0.0, closeRate1_L);
        rDDot_L = (1 - pen1_L) * rDDot_L + pen1_L * trk.yawAcc;
        kDolly_L = (1 - pen1_L) * kDolly_L + pen1_L;
        d_rDDot_L = (1 - pen1_L) * d_rDDot_L;
        d_rDDotDLat_L = (1 - pen1_L) * d_rDDotDLat_L;
        jkPen1_L = pen1_L;
      }

      dollyHeading_L = wrapAngle(prevDollyHeading + rD_L * dt);
      const psi1_L = wrapAngle(dollyHeading_L - trk.heading);
      if (Math.abs(psi1_L) >= TRAILER_MODEL.maxArticulation_rad) {
        jackknife_L = true;
        jkPen1_L = 1;
        dollyHeading_L = wrapAngle(trk.heading + Math.sign(psi1_L) * TRAILER_MODEL.maxArticulation_rad);
        rD_L = trk.yawRate;
        rDDot_L = trk.yawAcc;
        kDolly_L = 1;
        d_rDDot_L = 0;
        d_rDDotDLat_L = 0;
      }

      // Lågfartsblandning (1,0–2,4 m/s) utförs exakt EN gång efter jackknife-begränsning
      if (vDLong >= 1.0) {
        const rDEffKin_L = jkPen1_L * rD_L + (1 - jkPen1_L) * rDKinLocked;
        fyDolly_L = lockW * fyDollyDyn_L + (1 - lockW) * (mDollyEff * (vDLong * rDEffKin_L));
      } else {
        fyDolly_L = mDollyEff * (vDLong * rD_L);
      }

      const vTtLatD_L = vDLatHitch - ld * rD_L;
      const aTtLongD_L = aDLong + ld * rD_L * rD_L;
      const aTtLatD_L = aDLatHitch - ld * rDDot_L;
      const psi2Pre_L = wrapAngle(prev.heading - dollyHeading_L);
      cosP2Pre_L = Math.cos(psi2Pre_L);
      sinP2Pre_L = Math.sin(psi2Pre_L);
      vTLong_L = vDLong * cosP2Pre_L + vTtLatD_L * sinP2Pre_L;
      aTLong_L = aTtLongD_L * cosP2Pre_L + aTtLatD_L * sinP2Pre_L;
      const aTLatTt_L = -aTtLongD_L * sinP2Pre_L + aTtLatD_L * cosP2Pre_L;

      const nextPsi2_L = prevPsi2Early * Math.exp(-dt * 11.0);
      heading_L = wrapAngle(dollyHeading_L + nextPsi2_L);
      psi2Out_L = wrapAngle(heading_L - dollyHeading_L);
      rT_L = rD_L;
      if (vDLong >= 1.0) {
        const rDEffKin_L = jkPen1_L * rD_L + (1 - jkPen1_L) * rDKinLocked;
        const ayKin_L = vTLong_L * rDEffKin_L;
        ayT_L = lockW * (aTLatTt_L - cRear * rDDot_L) + (1 - lockW) * ayKin_L;
        fyT_L = lockW * fyTDyn_L + (1 - lockW) * ((cRear / lw) * mBoxFull * ayKin_L - 0.5 * windLatFull);
      } else {
        ayT_L = vTLong_L * rT_L;
        fyT_L = (cRear / lw) * mBoxFull * ayT_L - 0.5 * windLatFull;
      }
    }

    // === OLÅST GREN (_U): fri dolly (LED 1) + fritt vändkranssläp (LED 2) ===
    let dollyHeading_U = prevDollyHeading;
    let rD_U = rD0;
    let rDDot_U = 0;
    let fyDollyDyn_U = 0;
    let fyDolly_U = 0;
    let alphaFront_U = alphaFront0;
    let skid_U = false;
    let kDolly_U = 1;
    let d_rDDot_U = 0;
    let d_rDDotDLat_U = 0;
    let jkPen1_U = 0;
    let jackknife_U = false;
    let heading_U = prev.heading;
    let rT_U = prev.yawRate;
    let vTLong_U = vDLong;
    let aTLong_U = aDLong;
    let ayT_U = 0;
    let fyTDyn_U = 0;
    let fyT_U = 0;
    let alphaRear_U = alphaRear0;
    let kRear_U = 0;
    let jkPen2_U = 0;
    let wR_U = 0;
    let skidR_U = false;
    let cosP2Pre_U = Math.cos(prevPsi2Early);
    let sinP2Pre_U = Math.sin(prevPsi2Early);
    let psi2Out_U = prevPsi2Early;

    if (bLock < 1) {
      if (vDLong >= 1.0) {
        const iHD = Math.max(14_000, mDollyEff * ld * ld + 12_000);
        const sub = 2;
        const h = dt / sub;
        for (let k = 0; k < sub; k++) {
          const vxD = Math.max(1.5, vDLong);
          const vDLatAxle = vDLatHitch - ld * rD_U;
          const alphaDRaw = -Math.atan2(vDLatAxle, vxD);
          const tauD = DRIVE_TEST.tyreRelaxationLength_m / Math.max(2.0, vxD);
          const blendD = h > 0 ? 1 - Math.exp(-h / Math.max(0.008, tauD)) : 1;
          alphaFront_U = alphaFront_U === undefined ? alphaDRaw : alphaFront_U + (alphaDRaw - alphaFront_U) * blendD;
          const fyD = fyMaxD > 1 ? fyMaxD * Math.tanh((caD * alphaFront_U) / fyMaxD) : 0;
          const mScrubD = -Math.tanh(rD_U * 4) * muEff * G * scrubArmD;
          const psi1Dot = rD_U - trk.yawRate;
          const mTsmD = trk.escEnabled && Math.abs(psi1Dot) > 0.14 && vDLong > 7 ? clamp(-psi1Dot * 110_000, -140_000, 140_000) : 0;
          rDDot_U = (-ld * fyD + mDollyEff * ld * aDLatHitch + mScrubD + mTsmD) / iHD;
          rD_U = clamp(rD_U + rDDot_U * h, -2.5, 2.5);
          fyDollyDyn_U = fyD;
          if (fyMaxD > 1 && Math.abs(fyD) / fyMaxD > 0.88) skid_U = true;
        }
        if (vDLong < 2.4) {
          rD_U = wD * rD_U + (1 - wD) * rDKinUnlocked;
          rDDot_U = wD * rDDot_U;
        }
        kDolly_U = wD * clamp(1 - (mDollyEff * ld * ld) / iHD, 0, 1) + (1 - wD);
        d_rDDotDLat_U = wD * ((mDollyEff * ld) / iHD);
        d_rDDot_U = d_rDDotDLat_U * cosP1;
      } else {
        rD_U = rDKinUnlocked;
        alphaFront_U = 0;
      }

      const psi1Tent_U = wrapAngle(prevDollyHeading + rD_U * dt - trk.heading);
      const rel1_U = rD_U - trk.yawRate;
      const closeRate1_U = Math.sign(psi1Tent_U) * rel1_U;
      const geoPen1_U =
        Math.abs(psi1Tent_U) > jkSoftStart
          ? smoothstep(jkSoftStart, TRAILER_MODEL.maxArticulation_rad, Math.abs(psi1Tent_U))
          : 0;
      if (geoPen1_U > 0) {
        if (closeRate1_U > jkMinCloseRate) {
          const rDCap_U = trk.yawRate + Math.sign(rel1_U) * jkMinCloseRate;
          const dampBlend = vDLong < 1.0 ? geoPen1_U : dt > 0 ? 1 - Math.exp(-dt * 28 * geoPen1_U) : 1;
          rD_U = rD_U + (rDCap_U - rD_U) * dampBlend;
        }
        const pen1_U = geoPen1_U * smoothstep(-0.12, 0.0, closeRate1_U);
        rDDot_U = (1 - pen1_U) * rDDot_U + pen1_U * trk.yawAcc;
        kDolly_U = (1 - pen1_U) * kDolly_U + pen1_U;
        d_rDDot_U = (1 - pen1_U) * d_rDDot_U;
        d_rDDotDLat_U = (1 - pen1_U) * d_rDDotDLat_U;
        jkPen1_U = pen1_U;
      }

      dollyHeading_U = wrapAngle(prevDollyHeading + rD_U * dt);
      const psi1_U = wrapAngle(dollyHeading_U - trk.heading);
      if (Math.abs(psi1_U) >= TRAILER_MODEL.maxArticulation_rad) {
        jackknife_U = true;
        jkPen1_U = 1;
        dollyHeading_U = wrapAngle(trk.heading + Math.sign(psi1_U) * TRAILER_MODEL.maxArticulation_rad);
        rD_U = trk.yawRate;
        rDDot_U = trk.yawAcc;
        kDolly_U = 1;
        d_rDDot_U = 0;
        d_rDDotDLat_U = 0;
      }

      // Lågfartsblandning (1,0–2,4 m/s) utförs exakt EN gång efter jackknife-begränsning
      if (vDLong >= 1.0) {
        const rDEffKin_U = jkPen1_U * rD_U + (1 - jkPen1_U) * rDKinUnlocked;
        fyDolly_U = wD * fyDollyDyn_U + (1 - wD) * (mDollyEff * (vDLong * rDEffKin_U));
      } else {
        fyDolly_U = mDollyEff * (vDLong * rD_U);
      }

      const vTtLatD_U = vDLatHitch - ld * rD_U;
      const aTtLongD_U = aDLong + ld * rD_U * rD_U;
      const aTtLatD_U = aDLatHitch - ld * rDDot_U;
      const psi2Pre_U = wrapAngle(prev.heading - dollyHeading_U);
      cosP2Pre_U = Math.cos(psi2Pre_U);
      sinP2Pre_U = Math.sin(psi2Pre_U);
      vTLong_U = vDLong * cosP2Pre_U + vTtLatD_U * sinP2Pre_U;
      const vTLatTt_U = -vDLong * sinP2Pre_U + vTtLatD_U * cosP2Pre_U;
      aTLong_U = aTtLongD_U * cosP2Pre_U + aTtLatD_U * sinP2Pre_U;
      const aTLatTt_U = -aTtLongD_U * sinP2Pre_U + aTtLatD_U * cosP2Pre_U;

      let rTDot_U = 0;
      const rTKin_U = Math.abs(vTLong_U) > 1e-4 || Math.abs(vTLatTt_U) > 1e-4 ? clamp(vTLatTt_U / lw, -2.5, 2.5) : 0;
      wR_U = vTLong_U >= 2.4 ? 1 : vTLong_U >= 1.0 ? smoothstep(1.0, 2.4, vTLong_U) : 0;
      if (vTLong_U >= 1.0) {
        const capR = muEff * gripFac * rearLoad_kg * G;
        const brakeFR = brakeF * (1 - frontShare);
        const fyMaxR = Math.sqrt(Math.max(0, capR * capR - Math.min(capR * 0.92, brakeFR) ** 2));
        const caR = axleCorneringStiffness(rearLoad_kg / rearAxles, spec.twinTyres) * rearAxles * gripFac;
        const iTT = 0.55 * spec.izz_kgm2 + mBoxFull * cRear * cRear;
        // Exakt Coulomb-skrubbarm: 2-axlig boggi = N·(s/2), symmetrisk 3-axlig trippelboggi = (2/3)·N·s
        const scrubArmR = rearAxles >= 3 ? (2 / 3) * rearLoad_kg * spec.bogieSpread_m : rearLoad_kg * (spec.bogieSpread_m / 2);
        const windCpTt = Math.max(1.5, spec.boxLength_m * 0.5 - (ld - spec.drawbarLength_m));
        const mWindTt = -windCpTt * windLatFull;

        const sub = 2;
        const h = dt / sub;
        for (let k = 0; k < sub; k++) {
          const vxR = Math.max(1.5, vTLong_U);
          const vRearLat = vTLatTt_U - lw * rT_U;
          const alphaRRaw = -Math.atan2(vRearLat, vxR);
          const tauR = DRIVE_TEST.tyreRelaxationLength_m / Math.max(2.0, vxR);
          const blendR = h > 0 ? 1 - Math.exp(-h / Math.max(0.008, tauR)) : 1;
          alphaRear_U = alphaRear_U === undefined ? alphaRRaw : alphaRear_U + (alphaRRaw - alphaRear_U) * blendR;
          const fyR = fyMaxR > 1 ? fyMaxR * Math.tanh((caR * alphaRear_U) / fyMaxR) : 0;
          const mScrubR = -Math.tanh(rT_U * 4) * muEff * G * scrubArmR;
          const psi2Dot = rT_U - rD_U;
          const mTsmR = trk.escEnabled && Math.abs(psi2Dot) > 0.12 && vTLong_U > 7 ? clamp(-psi2Dot * 210_000, -260_000, 260_000) : 0;
          rTDot_U = (-lw * fyR + mBoxFull * cRear * aTLatTt_U + mScrubR + mTsmR + mWindTt) / Math.max(5000, iTT);
          rT_U = clamp(rT_U + rTDot_U * h, -2.5, 2.5);
          fyTDyn_U = fyR;
          if (fyMaxR > 1 && Math.abs(fyR) / fyMaxR > 0.88) skidR_U = true;
        }
        ayT_U = aTLatTt_U - cRear * rTDot_U;
        if (vTLong_U < 2.4) {
          const ayKin = vTLong_U * rTKin_U;
          rT_U = wR_U * rT_U + (1 - wR_U) * rTKin_U;
          ayT_U = wR_U * ayT_U + (1 - wR_U) * ayKin;
        }
        kRear_U = wR_U * clamp(1 - (mBoxFull * cRear * cRear) / Math.max(5000, iTT), 0, 1);
      } else {
        rT_U = rTKin_U;
        ayT_U = vTLong_U * rT_U;
        alphaRear_U = 0;
        kRear_U = 0;
      }

      const psi2Tent_U = wrapAngle(prev.heading + rT_U * dt - dollyHeading_U);
      const rel2_U = rT_U - rD_U;
      const closeRate2_U = Math.sign(psi2Tent_U) * rel2_U;
      const geoPen2_U =
        Math.abs(psi2Tent_U) > jkSoftStart
          ? smoothstep(jkSoftStart, TRAILER_MODEL.maxArticulation_rad, Math.abs(psi2Tent_U))
          : 0;
      if (geoPen2_U > 0) {
        if (closeRate2_U > jkMinCloseRate) {
          const rTCap_U = rD_U + Math.sign(rel2_U) * jkMinCloseRate;
          const dampBlend = vTLong_U < 1.0 ? geoPen2_U : dt > 0 ? 1 - Math.exp(-dt * 28 * geoPen2_U) : 1;
          rT_U = rT_U + (rTCap_U - rT_U) * dampBlend;
        }
        const pen2_U = geoPen2_U * smoothstep(-0.12, 0.0, closeRate2_U);
        if (vTLong_U >= 1.0) {
          const ayLocked2_U = wR_U * (aTLatTt_U - cRear * rDDot_U) + (1 - wR_U) * (vTLong_U * rT_U);
          ayT_U = (1 - pen2_U) * ayT_U + pen2_U * ayLocked2_U;
          kRear_U = (1 - pen2_U) * kRear_U + pen2_U * wR_U;
          jkPen2_U = pen2_U;
        } else {
          ayT_U = vTLong_U * rT_U;
          kRear_U = 0;
        }
      }

      heading_U = wrapAngle(prev.heading + rT_U * dt);
      psi2Out_U = wrapAngle(heading_U - dollyHeading_U);
      if (Math.abs(psi2Out_U) >= TRAILER_MODEL.maxArticulation_rad) {
        jackknife_U = true;
        jkPen2_U = 1;
        psi2Out_U = Math.sign(psi2Out_U) * TRAILER_MODEL.maxArticulation_rad;
        heading_U = wrapAngle(dollyHeading_U + psi2Out_U);
        rT_U = rD_U;
        if (vTLong_U >= 1.0) {
          const ayKinLocked = vTLong_U * rT_U;
          ayT_U = wR_U * (aTLatTt_U - cRear * rDDot_U) + (1 - wR_U) * ayKinLocked;
          kRear_U = wR_U;
        } else {
          ayT_U = vTLong_U * rT_U;
          kRear_U = 0;
        }
      }

      // Lågfartsblandning (1,0–2,4 m/s) för bakvagnens sidokraft utförs exakt EN gång efter jackknife-begränsning
      if (vTLong_U >= 1.0) {
        const rTEffKin_U = jkPen2_U * rT_U + (1 - jkPen2_U) * rTKin_U;
        const ayKin_U = vTLong_U * rTEffKin_U;
        fyT_U = wR_U * fyTDyn_U + (1 - wR_U) * ((cRear / lw) * mBoxFull * ayKin_U - 0.5 * windLatFull);
      } else {
        fyT_U = (cRear / lw) * mBoxFull * (vTLong_U * rT_U) - 0.5 * windLatFull;
      }
    }

    // === SAMMANVÄGNING AV FÄRDIGA GRENRESULTAT (_L / _U) ===
    rD = bLock >= 1 ? rD_L : bLock <= 0 ? rD_U : bLock * rD_L + (1 - bLock) * rD_U;
    dollyHeading =
      bLock >= 1 ? dollyHeading_L : bLock <= 0 ? dollyHeading_U : wrapAngle(dollyHeading_U + bLock * wrapAngle(dollyHeading_L - dollyHeading_U));
    psi1 = wrapAngle(dollyHeading - trk.heading);
    const [dfx, dfz] = forwardVector(dollyHeading);
    turntableX = hitchX - ld * dfx;
    turntableZ = hitchZ - ld * dfz;

    rT = bLock >= 1 ? rT_L : bLock <= 0 ? rT_U : bLock * rT_L + (1 - bLock) * rT_U;
    heading = bLock >= 1 ? heading_L : bLock <= 0 ? heading_U : wrapAngle(heading_U + bLock * wrapAngle(heading_L - heading_U));
    psi2 = wrapAngle(heading - dollyHeading);
    vTLong = bLock >= 1 ? vTLong_L : bLock <= 0 ? vTLong_U : bLock * vTLong_L + (1 - bLock) * vTLong_U;
    aTLong = bLock >= 1 ? aTLong_L : bLock <= 0 ? aTLong_U : bLock * aTLong_L + (1 - bLock) * aTLong_U;
    ayT = bLock >= 1 ? ayT_L : bLock <= 0 ? ayT_U : bLock * ayT_L + (1 - bLock) * ayT_U;
    fyT = bLock >= 1 ? fyT_L : bLock <= 0 ? fyT_U : bLock * fyT_L + (1 - bLock) * fyT_U;
    alphaFrontEff =
      bLock >= 1 ? alphaFront_L : bLock <= 0 ? alphaFront_U : (alphaFront_L ?? 0) * bLock + (alphaFront_U ?? 0) * (1 - bLock);
    alphaRearEff =
      bLock >= 1 ? alphaRear_L : bLock <= 0 ? alphaRear_U : (alphaRear_L ?? 0) * bLock + (alphaRear_U ?? 0) * (1 - bLock);
    if ((bLock >= 0.5 && skid_L) || (bLock < 0.5 && (skid_U || skidR_U))) skidding = true;
    jackknife = bLock >= 0.5 ? jackknife_L : jackknife_U;
    jackknifeWarn = Math.abs(psi1) >= TRAILER_MODEL.jackknifeWarn_rad || Math.abs(psi2) >= TRAILER_MODEL.jackknifeWarn_rad;

    fullBranchData = {
      ld,
      cRear,
      lockW,
      rDDot_L,
      aTLong_L,
      ayT_L,
      fyDolly_L,
      fyT_L,
      cosP2Pre_L,
      sinP2Pre_L,
      psi2Out_L,
      kDolly_L,
      d_rDDot_L,
      d_rDDotDLat_L,
      rDDot_U,
      aTLong_U,
      ayT_U,
      fyDolly_U,
      fyT_U,
      cosP2Pre_U,
      sinP2Pre_U,
      psi2Out_U,
      kDolly_U,
      d_rDDot_U,
      d_rDDotDLat_U,
      kRear_U,
      jkPen1_U,
      jkPen2_U,
      wR_U,
    };
  } else {
    // =========================================================================
    // 1-LEDS CENTRALAXELKÄRRA (MED DÄCKRELAXATION & MJUK LÅGFARTSÖVERGÅNG)
    // =========================================================================
    let rTDot = 0;
    let fyTDynC = 0;
    let jkPenC = 0;
    const rTKin = Math.abs(trk.v) > 1e-4 || Math.abs(trk.yawRate) > 1e-4 ? clamp(vDLatHitch / spec.hitchToAxle_m, -2.5, 2.5) : 0;
    const wC = vDLong >= 2.4 ? 1 : vDLong >= 1.0 ? smoothstep(1.0, 2.4, vDLong) : 0;
    const windLatC = trk.windLatForce_N ?? 0;
    const windCpDistC = spec.drawbarLength_m + spec.boxLength_m * 0.5;
    if (vDLong >= 1.0) {
      const wl0 = calcLoads(roll, rollRate, prev.yawRate * vDLong);
      const sumL = wl0.left_kg + wl0.right_kg;
      const asym = sumL > 1 ? Math.abs(wl0.right_kg - wl0.left_kg) / sumL : 0;
      const gripFac = Math.max(0.76, 1 - 0.18 * asym * asym);

      const capT = muEff * gripFac * axleLoad_kg * G;
      const fyMax = Math.sqrt(Math.max(0, capT * capT - Math.min(capT * 0.92, brakeF) ** 2));
      const caT = axleCorneringStiffness(axleLoad_kg / 2, spec.twinTyres) * 2 * gripFac;
      const iH = spec.izz_kgm2 + spec.mass_kg * spec.hitchToCog_m * spec.hitchToCog_m;

      const scrubArm = axleLoad_kg * (spec.bogieSpread_m / 2);
      const mWindHitch = -windCpDistC * windLatC;

      const sub = 2;
      const h = dt / sub;
      for (let k = 0; k < sub; k++) {
        const vxC = Math.max(1.5, vDLong);
        const vAxleLat = vDLatHitch - spec.hitchToAxle_m * rT;
        const alphaRaw = -Math.atan2(vAxleLat, vxC);
        const tauC = DRIVE_TEST.tyreRelaxationLength_m / Math.max(2.0, vxC);
        const blendC = h > 0 ? 1 - Math.exp(-h / Math.max(0.008, tauC)) : 1;
        alphaRearEff = alphaRearEff === undefined ? alphaRaw : alphaRearEff + (alphaRaw - alphaRearEff) * blendC;
        const fy = fyMax > 1 ? fyMax * Math.tanh((caT * alphaRearEff) / fyMax) : 0;
        const mScrub = -Math.tanh(rT * 4) * muEff * G * scrubArm;
        const psiDot = rT - trk.yawRate;
        const mTsm = trk.escEnabled && Math.abs(psiDot) > 0.12 && vDLong > 7 ? clamp(-psiDot * 140_000, -180_000, 180_000) : 0;
        rTDot = (-spec.hitchToAxle_m * fy + spec.mass_kg * spec.hitchToCog_m * aDLatHitch + mScrub + mTsm + mWindHitch) / Math.max(2000, iH);
        rT = clamp(rT + rTDot * h, -2.5, 2.5);
        fyTDynC = fy;
        if (fyMax > 1 && Math.abs(fy) / fyMax > 0.88) skidding = true;
      }
      ayT = aDLatHitch - spec.hitchToCog_m * rTDot;
      if (vDLong < 2.4) {
        const ayKin = vDLong * rTKin;
        rT = wC * rT + (1 - wC) * rTKin;
        ayT = wC * ayT + (1 - wC) * ayKin;
      }
      kRearForMass = wC * clamp(1 - (spec.mass_kg * spec.hitchToCog_m * spec.hitchToCog_m) / Math.max(2000, iH), 0, 1);
    } else {
      rT = rTKin;
      ayT = vDLong * rT;
      alphaRearEff = 0;
      kRearForMass = 0;
    }

    const psi1TentativeC = wrapAngle(prev.heading + rT * dt - trk.heading);
    const relC = rT - trk.yawRate;
    const closeRateC = Math.sign(psi1TentativeC) * relC;
    const geoPenC =
      Math.abs(psi1TentativeC) > jkSoftStart
        ? smoothstep(jkSoftStart, TRAILER_MODEL.maxArticulation_rad, Math.abs(psi1TentativeC))
        : 0;
    if (geoPenC > 0) {
      if (closeRateC > jkMinCloseRate) {
        const rTCap = trk.yawRate + Math.sign(relC) * jkMinCloseRate;
        const dampBlend = vDLong < 1.0 ? geoPenC : dt > 0 ? 1 - Math.exp(-dt * 28 * geoPenC) : 1;
        rT = rT + (rTCap - rT) * dampBlend;
      }
      const penC = geoPenC * smoothstep(-0.12, 0.0, closeRateC);
      if (vDLong >= 1.0) {
        const ayLockedC = wC * (aDLatHitch - spec.hitchToCog_m * trk.yawAcc) + (1 - wC) * (vDLong * rT);
        ayT = (1 - penC) * ayT + penC * ayLockedC;
        kRearForMass = (1 - penC) * kRearForMass + penC * wC;
        jkPenC = penC;
      } else {
        ayT = vDLong * rT;
        kRearForMass = 0;
      }
    }

    heading = wrapAngle(prev.heading + rT * dt);
    psi1 = wrapAngle(heading - trk.heading);
    if (Math.abs(psi1) >= TRAILER_MODEL.maxArticulation_rad) {
      jackknife = true;
      jkPenC = 1;
      psi1 = Math.sign(psi1) * TRAILER_MODEL.maxArticulation_rad;
      heading = wrapAngle(trk.heading + psi1);
      rT = trk.yawRate;
      const rTDotEff = trk.yawAcc;
      if (vDLong >= 1.0) {
        const ayKinLocked = vDLong * rT;
        ayT = wC * (aDLatHitch - spec.hitchToCog_m * rTDotEff) + (1 - wC) * ayKinLocked;
        kRearForMass = wC;
      } else {
        ayT = vDLong * rT;
        kRearForMass = 0;
      }
    }
    // Lågfartsblandning (1,0–2,4 m/s) för centralaxelsläp utförs exakt EN gång efter jackknife-begränsning
    if (vDLong >= 1.0) {
      const rTEffKinC = jkPenC * rT + (1 - jkPenC) * rTKin;
      const ayKinC = vDLong * rTEffKinC;
      fyT =
        wC * fyTDynC +
        (1 - wC) * ((spec.hitchToCog_m / spec.hitchToAxle_m) * spec.mass_kg * ayKinC - (windCpDistC / spec.hitchToAxle_m) * windLatC);
    } else {
      fyT = (spec.hitchToCog_m / spec.hitchToAxle_m) * spec.mass_kg * (vDLong * rT) - (windCpDistC / spec.hitchToAxle_m) * windLatC;
    }
    dollyHeading = heading;
    rD = rT;
    jackknifeWarn = Math.abs(psi1) >= TRAILER_MODEL.jackknifeWarn_rad;
  }

  // Släpets 1-DOF krängningspendel (P-delta + eventuell sidvind på skåpet + post-lyft-tippning kring ytterhjulen)
  const mUnsprungRoll = axleLoad_kg * ayT * spec.rollAxisHeight_m;
  const mRestoreRoll = (axleLoad_kg * G * spec.trackWidth_m) / 2;
  const mGroundElastic = spec.rollStiffness_NmPerRad * roll + mUnsprungRoll;
  const isFullLift = mRestoreRoll > 1 && Math.abs(mGroundElastic) > mRestoreRoll;
  const rollSuspRestore = isFullLift
    ? Math.sign(mGroundElastic) * Math.max(0, mRestoreRoll * Math.cos(roll)) -
      axleLoad_kg * G * spec.rollAxisHeight_m * Math.sin(roll) -
      mUnsprungRoll * Math.cos(roll)
    : spec.rollStiffness_NmPerRad * roll;
  const rollDampEff = (isFullLift ? 0.4 * spec.rollDamping_NmsPerRad : spec.rollDamping_NmsPerRad) * rollRate;
  const mRoll =
    spec.mass_kg * hArm * (ayT * Math.cos(roll) + G * Math.sin(roll)) +
    (trk.windRollTorque_Nm ?? 0) -
    rollSuspRestore -
    rollDampEff;
  rollRate = clamp(rollRate + (mRoll / Math.max(500, spec.ixx_kgm2)) * dt, -3.5, 3.5);
  roll = clamp(roll + rollRate * dt, -0.6, 0.6);

  const wl = calcLoads(roll, rollRate, ayT);
  const tipped = (wl.rollRatio >= 1.0 && Math.abs(roll) >= 0.21 && roll * rollRate >= 0) || Math.abs(roll) >= 0.30;

  // Krafter som släpet skickar tillbaka på dragbilens dragkrok (roterade via främre ledvinkeln ψ_1).
  // fTLongOnTruck saknar −m_t·a_t,long eftersom drive.ts adderar externalMass_kg till mLong i längsled;
  // i sidled ger dock den faktiska dragstångskraften fDrawbarLong_N = −m_t·a_t,long + fTLongOnTruck
  // påskjutande knäckkraft (+F_push·sin ψ_1) vid fördröjd/överhettad släpbroms och sträckande stabilisering vid släpsträckbroms!
  // Vid krypstopp (|vTLong| < 0,15 m/s) rampar rullmotståndet mjukt ned mot noll medan ansatt broms övergår till statisk hållkraft
  // mot retardationströghet, lutning och vind så att bromskraften inte klipper tvärt vid stillastående.
  const velRamp = clamp(vTLong / 0.15, -1, 1);
  const sVel = Math.abs(velRamp);
  const windLong = trk.windLongForce_N ?? 0;
  const fResistApplied = velRamp * resistF;
  const fBrkKin = Math.sign(vTLong) * brakeF;
  const fBrkStatic = clamp(-spec.mass_kg * aTLong - gradeF + windLong - fResistApplied, -brakeF, brakeF);
  const fBrkApplied = sVel * fBrkKin + (1 - sVel) * fBrkStatic;
  const fHoldApplied = fResistApplied + fBrkApplied;
  const fTLongOnTruck = -gradeF + windLong - fHoldApplied;
  const cosOut = Math.cos(psi1);
  const sinOut = Math.sin(psi1);
  const hitchLatLim = spec.mass_kg * G * 0.65;
  const windLatAll = trk.windLatForce_N ?? 0;

  let fDrawbarLong_N: number;
  let rawHitchLat: number;
  let rawHitchLatNoHl: number;
  let hitchLongForce_N: number;
  let hitchLatMassLinear: number;

  const softClampLat = (x: number, lim: number): { val: number; deriv: number } => {
    const axAbs = Math.abs(x);
    const knee = lim * 0.9;
    if (axAbs <= knee) return { val: x, deriv: 1 };
    const span = Math.max(1, lim - knee);
    const th = Math.tanh((axAbs - knee) / span);
    return {
      val: Math.sign(x) * (knee + span * th),
      deriv: Math.max(0, 1 - th * th),
    };
  };

  // Utvärdering direkt vid ax = 0 (för hitchLongForce_N) och vid aHl = 0 (för hitchLatForceNonInertial_N)
  // undviker den linjära tangentextrapoleringens −g''(x)·x-spikar över olinjär softClampLat-mättnad.
  const aHf0 = trk.hitchBehindCog_m * trk.yawRate * trk.yawRate;
  const aDLongNoAx = aHf0 * cosP1 + aHl * sinP1;
  const aDLatHitchNoAx = -aHf0 * sinP1 + aHl * cosP1;
  const aDLongNoHl = aHf * cosP1;
  const aDLatHitchNoHl = -aHf * sinP1;

  if (isFull && fullBranchData) {
    // Exakt 2-kropps Newtonsk kraftöverföring per gren (_L och _U) + ren sammanvägning via bLock
    const fb = fullBranchData;
    const fShare = spec.frontAxleShare ?? 0.48;
    const fRearLong = (-gradeF - fHoldApplied) * (1 - fShare) + windLong;
    const fDollyLong = (-gradeF - fHoldApplied) * fShare;
    fRearLong_N = fRearLong;
    fDollyLong_N = fDollyLong;
    const latLim = spec.mass_kg * G * 0.6;
    const d_aDLong = sinP1;
    const d_aDLat = cosP1;
    const cosP2Out_L = Math.cos(fb.psi2Out_L);
    const sinP2Out_L = Math.sin(fb.psi2Out_L);
    const cosP2Out_U = Math.cos(fb.psi2Out_U);
    const sinP2Out_U = Math.sin(fb.psi2Out_U);

    const evalFullHitch = (aDLongIn: number, aDLatIn: number) => {
      const dDLong = aDLongIn - aDLong;
      const dDLat = aDLatIn - aDLatHitch;
      let fDollyLongD_L = 0;
      let fDollyLatD_L = 0;
      let boxDeriv_L = 1;
      let dollyDeriv_L = 1;
      if (bLock > 0) {
        const d_rDDot = fb.d_rDDotDLat_L * dDLat;
        const rDDot_in = fb.rDDot_L + d_rDDot;
        const d_aTtLatD = dDLat - fb.ld * d_rDDot;
        const d_aTLong = dDLong * fb.cosP2Pre_L + d_aTtLatD * fb.sinP2Pre_L;
        const d_aTLatTt = -dDLong * fb.sinP2Pre_L + d_aTtLatD * fb.cosP2Pre_L;
        const aTLong_in = fb.aTLong_L + d_aTLong;
        const ayT_in = vDLong >= 1.0 ? fb.ayT_L + fb.lockW * (d_aTLatTt - fb.cRear * d_rDDot) : fb.ayT_L;

        const fBoxLongT_L = -mBoxFull * aTLong_in + fRearLong;
        const boxLatSat_L = softClampLat(-(mBoxFull * ayT_in - fb.fyT_L - windLatAll), latLim);
        boxDeriv_L = boxLatSat_L.deriv;
        const fBoxLongD_L = fBoxLongT_L * cosP2Out_L - boxLatSat_L.val * sinP2Out_L;
        const fBoxLatD_L = fBoxLongT_L * sinP2Out_L + boxLatSat_L.val * cosP2Out_L;

        const aDollyCgLat_L = aDLatIn - 0.6 * fb.ld * rDDot_in;
        fDollyLongD_L = -mDollySelf * aDLongIn + fDollyLong + fBoxLongD_L;
        const dollyLatSat_L = softClampLat(-(mDollySelf * aDollyCgLat_L - fb.fyDolly_L) + fBoxLatD_L, latLim);
        fDollyLatD_L = dollyLatSat_L.val;
        dollyDeriv_L = dollyLatSat_L.deriv;
      }

      let fDollyLongD_U = 0;
      let fDollyLatD_U = 0;
      let boxDeriv_U = 1;
      let dollyDeriv_U = 1;
      if (bLock < 1) {
        const d_rDDot = fb.d_rDDotDLat_U * dDLat;
        const d_aTtLatD = dDLat - fb.ld * d_rDDot;
        const d_aTLong = dDLong * fb.cosP2Pre_U + d_aTtLatD * fb.sinP2Pre_U;
        const d_aTLatTt = -dDLong * fb.sinP2Pre_U + d_aTtLatD * fb.cosP2Pre_U;
        const aTLong_in = fb.aTLong_U + d_aTLong;
        const ayT_in = fb.ayT_U + fb.kRear_U * d_aTLatTt - fb.jkPen2_U * fb.wR_U * fb.cRear * d_rDDot;

        const fBoxLongT_U = -mBoxFull * aTLong_in + fRearLong;
        const boxLatSat_U = softClampLat(-(mBoxFull * ayT_in - fb.fyT_U - windLatAll), latLim);
        boxDeriv_U = boxLatSat_U.deriv;
        const fBoxLongD_U = fBoxLongT_U * cosP2Out_U - boxLatSat_U.val * sinP2Out_U;
        const fBoxLatD_U = fBoxLongT_U * sinP2Out_U + boxLatSat_U.val * cosP2Out_U;

        const aDollyCgLat_U = aDLatIn - 0.6 * fb.ld * (fb.jkPen1_U * trk.yawAcc + fb.d_rDDotDLat_U * aDLatIn);
        fDollyLongD_U = -mDollySelf * aDLongIn + fDollyLong + fBoxLongD_U;
        const dollyLatSat_U = softClampLat(-(mDollySelf * aDollyCgLat_U - fb.fyDolly_U) + fBoxLatD_U, latLim);
        fDollyLatD_U = dollyLatSat_U.val;
        dollyDeriv_U = dollyLatSat_U.deriv;
      }

      const fDollyLongD = bLock >= 1 ? fDollyLongD_L : bLock <= 0 ? fDollyLongD_U : bLock * fDollyLongD_L + (1 - bLock) * fDollyLongD_U;
      const fDollyLatD = bLock >= 1 ? fDollyLatD_L : bLock <= 0 ? fDollyLatD_U : bLock * fDollyLatD_L + (1 - bLock) * fDollyLatD_U;
      return {
        fDollyLongD,
        fDollyLatD,
        rawLat: fDollyLongD * sinOut + fDollyLatD * cosOut,
        boxDeriv_L,
        dollyDeriv_L,
        boxDeriv_U,
        dollyDeriv_U,
      };
    };

    const actualEval = evalFullHitch(aDLong, aDLatHitch);
    const noAxEval = evalFullHitch(aDLongNoAx, aDLatHitchNoAx);
    const noHlEval = evalFullHitch(aDLongNoHl, aDLatHitchNoHl);

    let hitchLatMass_L = 0;
    if (bLock > 0) {
      const d_aTtLatD_L = fb.kDolly_L * cosP1;
      const d_aTLong_L = d_aDLong * cosP2Out_L + d_aTtLatD_L * sinP2Out_L;
      const d_aTLatTt_L = -d_aDLong * sinP2Out_L + d_aTtLatD_L * cosP2Out_L;
      const d_ayT_L = fb.lockW * (d_aTLatTt_L - fb.cRear * fb.d_rDDot_L);
      const neg_d_fBoxLongT_L = mBoxFull * d_aTLong_L;
      const neg_d_fBoxLatT_L = mBoxFull * d_ayT_L * actualEval.boxDeriv_L;
      const neg_d_fBoxLongD_L = neg_d_fBoxLongT_L * cosP2Out_L - neg_d_fBoxLatT_L * sinP2Out_L;
      const neg_d_fBoxLatD_L = neg_d_fBoxLongT_L * sinP2Out_L + neg_d_fBoxLatT_L * cosP2Out_L;
      const neg_d_fDollyLongD_L = mDollySelf * d_aDLong + neg_d_fBoxLongD_L;
      const neg_d_fDollyLatD_L = (mDollySelf * (d_aDLat - 0.6 * fb.ld * fb.d_rDDot_L) + neg_d_fBoxLatD_L) * actualEval.dollyDeriv_L;
      hitchLatMass_L = Math.max(0, neg_d_fDollyLongD_L * sinOut + neg_d_fDollyLatD_L * cosOut);
    }

    let hitchLatMass_U = 0;
    if (bLock < 1) {
      const d_aTtLatD_U = fb.kDolly_U * cosP1;
      const d_aTLong_U = d_aDLong * cosP2Out_U + d_aTtLatD_U * sinP2Out_U;
      const d_aTLatTt_U = -d_aDLong * sinP2Out_U + d_aTtLatD_U * cosP2Out_U;
      const d_ayT_U = fb.kRear_U * d_aTLatTt_U - fb.jkPen2_U * fb.wR_U * fb.cRear * fb.d_rDDot_U;
      const neg_d_fBoxLongT_U = mBoxFull * d_aTLong_U;
      const neg_d_fBoxLatT_U = mBoxFull * d_ayT_U * actualEval.boxDeriv_U;
      const neg_d_fBoxLongD_U = neg_d_fBoxLongT_U * cosP2Out_U - neg_d_fBoxLatT_U * sinP2Out_U;
      const neg_d_fBoxLatD_U = neg_d_fBoxLongT_U * sinP2Out_U + neg_d_fBoxLatT_U * cosP2Out_U;
      const neg_d_fDollyLongD_U = mDollySelf * d_aDLong + neg_d_fBoxLongD_U;
      const neg_d_fDollyLatD_U = (mDollySelf * (d_aDLat - 0.6 * fb.ld * fb.d_rDDot_U) + neg_d_fBoxLatD_U) * actualEval.dollyDeriv_U;
      hitchLatMass_U = Math.max(0, neg_d_fDollyLongD_U * sinOut + neg_d_fDollyLatD_U * cosOut);
    }

    hitchLatMassLinear = bLock >= 1 ? hitchLatMass_L : bLock <= 0 ? hitchLatMass_U : bLock * hitchLatMass_L + (1 - bLock) * hitchLatMass_U;
    fDrawbarLong_N = actualEval.fDollyLongD;
    rawHitchLat = actualEval.rawLat;
    rawHitchLatNoHl = noHlEval.rawLat;
    hitchLongForce_N = fTLongOnTruck * cosOut - noAxEval.fDollyLatD * sinOut;
    void fRearLong_N;
    void fDollyLong_N;
  } else {
    const latLimC = spec.mass_kg * G * 0.6;
    const evalCenterHitch = (aDLongIn: number, aDLatIn: number) => {
      const ayTIn = ayT + kRearForMass * (aDLatIn - aDLatHitch);
      const drawbarLongIn = -spec.mass_kg * aDLongIn + fTLongOnTruck;
      const latSatIn = softClampLat(-(spec.mass_kg * ayTIn - fyT - windLatAll), latLimC);
      return {
        drawbarLong: drawbarLongIn,
        fTLat: latSatIn.val,
        latDeriv: latSatIn.deriv,
        rawLat: drawbarLongIn * sinOut + latSatIn.val * cosOut,
      };
    };
    const actualC = evalCenterHitch(aDLong, aDLatHitch);
    const noAxC = evalCenterHitch(aDLongNoAx, aDLatHitchNoAx);
    const noHlC = evalCenterHitch(aDLongNoHl, aDLatHitchNoHl);
    fDrawbarLong_N = actualC.drawbarLong;
    hitchLongForce_N = fTLongOnTruck * cosOut - noAxC.fTLat * sinOut;
    rawHitchLat = actualC.rawLat;
    rawHitchLatNoHl = noHlC.rawLat;
    hitchLatMassLinear = Math.max(0, spec.mass_kg * (sinP1 * sinOut + kRearForMass * actualC.latDeriv * cosP1 * cosOut));
  }

  const couplingCompressive_kN = fDrawbarLong_N / 1000;
  // Dynamisk vertikal nigningslast på dragkroken (centralaxelsläps stela dragstång trycker ned kroken vid broms; ledad fullsläpsstång = 0 N)
  const hitchVertForce_N = isFull
    ? 0
    : clamp(
        (spec.mass_kg * -aTLong * spec.cogHeight_m + fDrawbarLong_N * 0.82) / Math.max(2.5, spec.hitchToAxle_m),
        -15_000,
        24_000,
      );
  const prevSign: -1 | 0 | 1 = prev.prevDrawbarSign ?? 0;
  const nextDrawbarSign: -1 | 0 | 1 =
    Math.abs(couplingCompressive_kN) >= 3.2 ? (couplingCompressive_kN > 0 ? 1 : -1) : prevSign;
  const couplingClunk =
    prevSign !== 0 && nextDrawbarSign !== 0 && nextDrawbarSign !== prevSign && Math.abs(vTLong) > 0.35;
  const satActual = softClampLat(rawHitchLat, hitchLatLim);
  const satNoHl = softClampLat(rawHitchLatNoHl, hitchLatLim);
  const hitchLatForce_N = satActual.val;
  const hitchYawTorque_Nm = -trk.hitchBehindCog_m * hitchLatForce_N;
  const hitchLatForceNonInertial_N = satNoHl.val;
  const hitchYawTorqueNonInertial_Nm = -trk.hitchBehindCog_m * hitchLatForceNonInertial_N;
  const hitchLatMassDeriv = hitchLatMassLinear * satActual.deriv;
  const hitchLatMassSecant = Math.abs(aHl) > 1e-4 ? Math.max(0, (satNoHl.val - satActual.val) / aHl) : hitchLatMassDeriv;
  const wSecant = smoothstep(0.02, 0.12, Math.abs(aHl));
  const hitchLatMass_kg = (1 - wSecant) * hitchLatMassDeriv + wSecant * hitchLatMassSecant;

  // Glidande toppvärden (avklingar långsamt över ~2,2 s) för att visa aktuell RWA-kvot under älgtest/slalom
  const decay = Math.exp(-dt / 2.2);
  const peakTruckAy = Math.max(prev.peakTruckAy * decay, Math.abs(trk.ay));
  const peakTrailerAy = Math.max(prev.peakTrailerAy * decay, Math.abs(ayT));
  const rwaRatio = peakTruckAy >= 0.6 ? clamp(peakTrailerAy / peakTruckAy, 0.5, 3.8) : null;

  return {
    state: {
      heading,
      yawRate: rT,
      dollyHeading,
      dollyYawRate: rD,
      roll,
      rollRate,
      hitchX,
      hitchZ,
      turntableX,
      turntableZ,
      travelled: prev.travelled + vTLong * dt,
      peakTruckAy,
      peakTrailerAy,
      brakeTemp_C,
      airPressure_bar,
      brakeChamber,
      alphaFrontEff,
      alphaRearEff,
      prevDrawbarSign: nextDrawbarSign,
      dollyLockedLatched,
      dollyLockBlend,
    },
    out: {
      articulationRad: psi1,
      articulationDeg: (psi1 * 180) / Math.PI,
      dollyArticulationRad: psi1,
      dollyArticulationDeg: (psi1 * 180) / Math.PI,
      turntableArticulationRad: psi2,
      turntableArticulationDeg: (psi2 * 180) / Math.PI,
      turntableX,
      turntableZ,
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
      hitchLatMass_kg,
      hitchLatForceNonInertial_N,
      hitchYawTorqueNonInertial_Nm,
      brakeTemp_C,
      brakeFade,
      airPressure_bar,
      emergencyBrakeActive,
      hydroplaning,
      couplingCompressive_kN,
      hitchVertForce_N,
      dollyLockedActive,
      couplingClunk,
    },
  };
}
