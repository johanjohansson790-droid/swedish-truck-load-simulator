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
    rollStiffness_NmPerRad: 1_150_000,
    rollDamping_NmsPerRad: 52_000,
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
    rollStiffness_NmPerRad: 1_220_000,
    rollDamping_NmsPerRad: 56_000,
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
    rollStiffness_NmPerRad: 2_350_000,
    rollDamping_NmsPerRad: 110_000,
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
    rollStiffness_NmPerRad: 2_950_000,
    rollDamping_NmsPerRad: 135_000,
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
        dollyLockedActive: false,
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
  let effBrakeCmd = clamp(Math.max(trk.brakeInput, stretchCmd), 0, 1);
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

  let dollyHeading = prevDollyHeading;
  let rD = isFull ? (prev.dollyYawRate ?? prev.yawRate) : prev.yawRate;
  let heading = prev.heading;
  let rT = prev.yawRate;
  let fyT = 0;
  let fyDolly = 0;
  let skidding = false;
  let ayT = 0;
  let jackknife = false;
  let jackknifeWarn = false;
  let psi2 = 0;
  let turntableX = hitchX;
  let turntableZ = hitchZ;
  let vTLong = vDLong;
  let aTLong = aDLong;
  let mHitchLatLocal = 0;
  let alphaFrontEff = prev.alphaFrontEff;
  let alphaRearEff = prev.alphaRearEff;
  let dollyLockedActive = false;

  if (isFull) {
    // =========================================================================
    // 2-LEDS FULLSLÄP (STYRBAR 2-AXLIG DOLLY + VÄNDKRANS + 2-/3-AXLIG SKÅPVAGN)
    // =========================================================================
    const ld = spec.dollyHitchToAxle_m ?? 3.15;
    const lw = spec.turntableToRearAxle_m ?? 7.45;
    const frontShare = spec.frontAxleShare ?? 0.48;
    const frontLoad_kg = axleLoad_kg * frontShare;
    const rearLoad_kg = axleLoad_kg * (1 - frontShare);
    const mDollyEff = spec.mass_kg * frontShare;
    const mRearEff = spec.mass_kg - mDollyEff;
    const cRear = clamp(spec.hitchToCog_m - ld, lw * 0.18, lw * 0.85);

    const wl0 = calcLoads(roll, rollRate, prev.yawRate * vDLong);
    const sumL = wl0.left_kg + wl0.right_kg;
    const asym = sumL > 1 ? Math.abs(wl0.right_kg - wl0.left_kg) / sumL : 0;
    const gripFac = Math.max(0.76, 1 - 0.18 * asym * asym);

    // --- LED 1: Främre 2-axlig dolly kring dragkroken ---
    const prevPsi2Early = wrapAngle(prev.heading - prevDollyHeading);
    const canLockDolly = Boolean(trk.dollyLocked) && Math.abs(trk.v) < 4.2 && Math.abs(prevPsi2Early) <= (15 * Math.PI) / 180;
    const lEffKin = canLockDolly
      ? (frontShare * ld * ld + (1 - frontShare) * (ld + lw) * (ld + lw)) /
        Math.max(0.5, frontShare * ld + (1 - frontShare) * (ld + lw))
      : ld;
    let rDDot = 0;
    const rDKin = Math.abs(trk.v) > 1e-4 || Math.abs(trk.yawRate) > 1e-4 ? clamp(vDLatHitch / lEffKin, -2.5, 2.5) : 0;
    if (vDLong >= 1.0) {
      const capD = muEff * gripFac * frontLoad_kg * G;
      const brakeFD = brakeF * frontShare;
      const fyMaxD = Math.sqrt(Math.max(0, capD * capD - Math.min(capD * 0.92, brakeFD) ** 2));
      const caD = axleCorneringStiffness(frontLoad_kg / 2, spec.twinTyres) * 2 * gripFac;
      const iHD = Math.max(14_000, mDollyEff * ld * ld + 12_000);
      const scrubArmD = frontLoad_kg * (spec.bogieSpread_m / 2);
      const sub = 2;
      const h = dt / sub;
      for (let k = 0; k < sub; k++) {
        const vxD = Math.max(1.5, vDLong);
        const vDLatAxle = vDLatHitch - ld * rD;
        const alphaDRaw = -Math.atan2(vDLatAxle, vxD);
        const tauD = DRIVE_TEST.tyreRelaxationLength_m / Math.max(2.0, vxD);
        const blendD = h > 0 ? 1 - Math.exp(-h / Math.max(0.008, tauD)) : 1;
        alphaFrontEff = alphaFrontEff === undefined ? alphaDRaw : alphaFrontEff + (alphaDRaw - alphaFrontEff) * blendD;
        const fyD = fyMaxD > 1 ? fyMaxD * Math.tanh((caD * alphaFrontEff) / fyMaxD) : 0;
        const mScrubD = -Math.tanh(rD * 4) * muEff * G * scrubArmD;
        const psi1Dot = rD - trk.yawRate;
        const mTsmD = trk.escEnabled && Math.abs(psi1Dot) > 0.14 && vDLong > 7 ? clamp(-psi1Dot * 110_000, -140_000, 140_000) : 0;
        rDDot = (-ld * fyD + mDollyEff * ld * aDLatHitch + mScrubD + mTsmD) / iHD;
        rD = clamp(rD + rDDot * h, -2.5, 2.5);
        fyDolly = fyD;
        if (fyMaxD > 1 && Math.abs(fyD) / fyMaxD > 0.88) skidding = true;
      }
      if (vDLong < 2.4) {
        const wD = smoothstep(1.0, 2.4, vDLong);
        rD = wD * rD + (1 - wD) * rDKin;
        fyDolly = wD * fyDolly + (1 - wD) * (mDollyEff * (vDLong * rDKin));
      }
    } else {
      rD = rDKin;
      fyDolly = mDollyEff * (vDLong * rD);
      alphaFrontEff = 0;
    }

    dollyHeading = wrapAngle(prevDollyHeading + rD * dt);
    psi1 = wrapAngle(dollyHeading - trk.heading);
    if (Math.abs(psi1) >= TRAILER_MODEL.maxArticulation_rad) {
      jackknife = true;
      psi1 = Math.sign(psi1) * TRAILER_MODEL.maxArticulation_rad;
      dollyHeading = wrapAngle(trk.heading + psi1);
      rD = trk.yawRate;
    }

    // Vändkransens läge, hastighet och acceleration i dollyns lokala ram
    const [dfx, dfz] = forwardVector(dollyHeading);
    turntableX = hitchX - ld * dfx;
    turntableZ = hitchZ - ld * dfz;
    const vTtLongD = vDLong;
    const vTtLatD = vDLatHitch - ld * rD;
    const aTtLongD = aDLong + ld * rD * rD;
    const aTtLatD = aDLatHitch - ld * rDDot;

    // --- LED 2: Släpskåp med bakre 2- eller 3-axlig boggi/trippelboggi kring vändkransen ---
    const prevPsi2 = prevPsi2Early;
    psi2 = wrapAngle(prev.heading - dollyHeading);
    const cosP2 = Math.cos(psi2);
    const sinP2 = Math.sin(psi2);
    vTLong = vTtLongD * cosP2 + vTtLatD * sinP2;
    const vTLatTt = -vTtLongD * sinP2 + vTtLatD * cosP2;
    aTLong = aTtLongD * cosP2 + aTtLatD * sinP2;
    const aTLatTt = -aTtLongD * sinP2 + aTtLatD * cosP2;

    if (canLockDolly) {
      // Pneumatisk vändkransspärr aktiv (< 15 km/h): låser skåpet mot dollyn och centrerar ψ_2 → 0 utan släpfördröjning!
      dollyLockedActive = true;
      const nextPsi2 = prevPsi2 * Math.exp(-dt * 11.0);
      heading = wrapAngle(dollyHeading + nextPsi2);
      psi2 = nextPsi2;
      rT = rD;
      ayT = aTLatTt - cRear * rDDot;
      const windLat = trk.windLatForce_N ?? 0;
      fyT = (cRear / lw) * mRearEff * ayT - 0.5 * windLat;
      alphaRearEff = 0;
      const iHDForMass = Math.max(14_000, mDollyEff * ld * ld + 12_000);
      const kDolly = vDLong >= 1.5 ? clamp(1 - (mDollyEff * ld * ld) / iHDForMass, 0, 1) : 1;
      mHitchLatLocal = spec.mass_kg * kDolly * 0.65;
    } else {
      let rTDot = 0;
      const rTKin = Math.abs(vTLong) > 1e-4 || Math.abs(vTLatTt) > 1e-4 ? clamp(vTLatTt / lw, -2.5, 2.5) : 0;
      if (vTLong >= 1.0) {
        const capR = muEff * gripFac * rearLoad_kg * G;
        const brakeFR = brakeF * (1 - frontShare);
        const fyMaxR = Math.sqrt(Math.max(0, capR * capR - Math.min(capR * 0.92, brakeFR) ** 2));
        const caR = axleCorneringStiffness(rearLoad_kg / rearAxles, spec.twinTyres) * rearAxles * gripFac;
        const iTT = 0.55 * spec.izz_kgm2 + mRearEff * cRear * cRear;
        // Exakt Coulomb-skrubbarm: 2-axlig boggi = N·(s/2), symmetrisk 3-axlig trippelboggi = (2/3)·N·s
        const scrubArmR = rearAxles >= 3 ? (2 / 3) * rearLoad_kg * spec.bogieSpread_m : rearLoad_kg * (spec.bogieSpread_m / 2);
        const windLat = trk.windLatForce_N ?? 0;
        const windCpTt = Math.max(1.5, spec.boxLength_m * 0.5 - (ld - spec.drawbarLength_m));
        const mWindTt = -windCpTt * windLat;

        const sub = 2;
        const h = dt / sub;
        for (let k = 0; k < sub; k++) {
          const vxR = Math.max(1.5, vTLong);
          const vRearLat = vTLatTt - lw * rT;
          const alphaRRaw = -Math.atan2(vRearLat, vxR);
          const tauR = DRIVE_TEST.tyreRelaxationLength_m / Math.max(2.0, vxR);
          const blendR = h > 0 ? 1 - Math.exp(-h / Math.max(0.008, tauR)) : 1;
          alphaRearEff = alphaRearEff === undefined ? alphaRRaw : alphaRearEff + (alphaRRaw - alphaRearEff) * blendR;
          const fyR = fyMaxR > 1 ? fyMaxR * Math.tanh((caR * alphaRearEff) / fyMaxR) : 0;
          const mScrubR = -Math.tanh(rT * 4) * muEff * G * scrubArmR;
          const psi2Dot = rT - rD;
          const mTsmR = trk.escEnabled && Math.abs(psi2Dot) > 0.12 && vTLong > 7 ? clamp(-psi2Dot * 210_000, -260_000, 260_000) : 0;
          rTDot = (-lw * fyR + mRearEff * cRear * aTLatTt + mScrubR + mTsmR + mWindTt) / Math.max(5000, iTT);
          rT = clamp(rT + rTDot * h, -2.5, 2.5);
          fyT = fyR;
          if (fyMaxR > 1 && Math.abs(fyR) / fyMaxR > 0.88) skidding = true;
        }
        ayT = aTLatTt - cRear * rTDot;
        if (vTLong < 2.4) {
          const wR = smoothstep(1.0, 2.4, vTLong);
          const ayKin = vTLong * rTKin;
          rT = wR * rT + (1 - wR) * rTKin;
          ayT = wR * ayT + (1 - wR) * ayKin;
          fyT = wR * fyT + (1 - wR) * ((cRear / lw) * mRearEff * ayKin - 0.5 * windLat);
        }
        const iHDForMass = Math.max(14_000, mDollyEff * ld * ld + 12_000);
        const kDolly = vDLong >= 1.5 ? clamp(1 - (mDollyEff * ld * ld) / iHDForMass, 0, 1) : 1;
        const kRear = clamp(1 - (mRearEff * cRear * cRear) / Math.max(5000, iTT), 0, 1);
        mHitchLatLocal = spec.mass_kg * kDolly * Math.max(0, cosP2) * kRear;
      } else {
        rT = rTKin;
        ayT = vTLong * rT;
        const windLat = trk.windLatForce_N ?? 0;
        fyT = (cRear / lw) * mRearEff * ayT - 0.5 * windLat;
        alphaRearEff = 0;
      }

      heading = wrapAngle(prev.heading + rT * dt);
      psi2 = wrapAngle(heading - dollyHeading);
      if (Math.abs(psi2) >= TRAILER_MODEL.maxArticulation_rad) {
        jackknife = true;
        psi2 = Math.sign(psi2) * TRAILER_MODEL.maxArticulation_rad;
        heading = wrapAngle(dollyHeading + psi2);
        rT = rD;
      }
    }
    jackknifeWarn = Math.abs(psi1) >= TRAILER_MODEL.jackknifeWarn_rad || Math.abs(psi2) >= TRAILER_MODEL.jackknifeWarn_rad;
  } else {
    // =========================================================================
    // 1-LEDS CENTRALAXELKÄRRA (MED DÄCKRELAXATION & MJUK LÅGFARTSÖVERGÅNG)
    // =========================================================================
    let rTDot = 0;
    const rTKin = Math.abs(trk.v) > 1e-4 || Math.abs(trk.yawRate) > 1e-4 ? clamp(vDLatHitch / spec.hitchToAxle_m, -2.5, 2.5) : 0;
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
      const windLat = trk.windLatForce_N ?? 0;
      const windCpDist = spec.drawbarLength_m + spec.boxLength_m * 0.5;
      const mWindHitch = -windCpDist * windLat;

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
        fyT = fy;
        if (fyMax > 1 && Math.abs(fy) / fyMax > 0.88) skidding = true;
      }
      ayT = aDLatHitch - spec.hitchToCog_m * rTDot;
      if (vDLong < 2.4) {
        const wC = smoothstep(1.0, 2.4, vDLong);
        const ayKin = vDLong * rTKin;
        rT = wC * rT + (1 - wC) * rTKin;
        ayT = wC * ayT + (1 - wC) * ayKin;
        fyT =
          wC * fyT +
          (1 - wC) * ((spec.hitchToCog_m / spec.hitchToAxle_m) * spec.mass_kg * ayKin - (windCpDist / spec.hitchToAxle_m) * windLat);
      }
      mHitchLatLocal = spec.mass_kg * clamp(1 - (spec.mass_kg * spec.hitchToCog_m * spec.hitchToCog_m) / Math.max(2000, iH), 0, 1);
    } else {
      rT = rTKin;
      ayT = vDLong * rT;
      const windLat = trk.windLatForce_N ?? 0;
      const windCpDist = spec.drawbarLength_m + spec.boxLength_m * 0.5;
      fyT = (spec.hitchToCog_m / spec.hitchToAxle_m) * spec.mass_kg * ayT - (windCpDist / spec.hitchToAxle_m) * windLat;
      alphaRearEff = 0;
    }

    heading = wrapAngle(prev.heading + rT * dt);
    psi1 = wrapAngle(heading - trk.heading);
    if (Math.abs(psi1) >= TRAILER_MODEL.maxArticulation_rad) {
      jackknife = true;
      psi1 = Math.sign(psi1) * TRAILER_MODEL.maxArticulation_rad;
      heading = wrapAngle(trk.heading + psi1);
      rT = trk.yawRate;
    }
    dollyHeading = heading;
    rD = rT;
    jackknifeWarn = Math.abs(psi1) >= TRAILER_MODEL.jackknifeWarn_rad;
  }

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

  // Krafter som släpet skickar tillbaka på dragbilens dragkrok (roterade via främre ledvinkeln ψ_1).
  // fTLongOnTruck saknar −m_t·a_t,long eftersom drive.ts adderar externalMass_kg till mLong i längsled;
  // i sidled ger dock den faktiska dragstångskraften fDrawbarLong_N = −m_t·a_t,long + fTLongOnTruck
  // påskjutande knäckkraft (+F_push·sin ψ_1) vid fördröjd/överhettad släpbroms och sträckande stabilisering vid släpsträckbroms!
  const dirSign = Math.abs(vTLong) > 0.05 ? Math.sign(vTLong) : 0;
  const fTLongOnTruck = -gradeF + (trk.windLongForce_N ?? 0) - dirSign * (resistF + brakeF);
  const fDrawbarLong_N = -spec.mass_kg * aTLong + fTLongOnTruck;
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
  const windLatAll = trk.windLatForce_N ?? 0;
  const totalFyTrailer = isFull ? fyDolly + fyT * Math.cos(psi2) : fyT;
  const fTLatOnTruck = clamp(-(spec.mass_kg * ayT - totalFyTrailer - windLatAll), -spec.mass_kg * G * 0.6, spec.mass_kg * G * 0.6);
  const cosOut = Math.cos(psi1);
  const sinOut = Math.sin(psi1);
  const hitchLongForce_N = fTLongOnTruck * cosOut - fTLatOnTruck * sinOut;
  const hitchLatLim = spec.mass_kg * G * 0.65;
  const rawHitchLat = fDrawbarLong_N * sinOut + fTLatOnTruck * cosOut;
  const hitchLatForce_N = clamp(rawHitchLat, -hitchLatLim, hitchLatLim);
  const hitchYawTorque_Nm = -trk.hitchBehindCog_m * hitchLatForce_N;
  const hitchLatMass_kg = Math.max(0, mHitchLatLocal * cosP1 * cosOut + (isFull ? 0 : spec.mass_kg * sinP1 * sinOut));
  const hitchLatForceNonInertial_N = clamp(rawHitchLat + hitchLatMass_kg * aHl, -hitchLatLim, hitchLatLim);
  const hitchYawTorqueNonInertial_Nm = -trk.hitchBehindCog_m * hitchLatForceNonInertial_N;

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
