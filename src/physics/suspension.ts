/**
 * Vertikal fjädringsdynamik (2-DOF kvartsbil / 3-axlig heave-modell), ISO 8608-vägprofiler (klass A–C),
 * kontinuerlig vägbulegeometri samt dynamisk axellastvariation (DLC) & vägslitagefaktor enligt Eisenmann / OECD DIVINE.
 *
 * Alla fjäder-, dämpar- och ofjädrade axelmassor är UPPSKATTADE typvärden för tung europeisk 6×2-lastbil
 * (parabelbladfjäder fram + luftfjädring bak; källor: Gillespie "Fundamentals of Vehicle Dynamics",
 * Cebon "Handbook of Vehicle-Road Interaction", ISO 8608:2016 samt OECD DIVINE 1998).
 * Modulen har noll beroenden mot Three.js och påverkar aldrig statisk laglighetskontroll.
 */
import { TYRE_COMPLIANCE_MODEL } from './tyres';
import { G } from './units';

export type IsoRoadClass = 'A' | 'B' | 'C';

export interface IsoRoadClassSpec {
  id: IsoRoadClass;
  label: string;
  short: string;
  /** Geometriskt medelvärde av vägojämnhetens PSD vid referensvågtal n_0 = 0,1 cykel/m, G_d(n_0) [10⁻⁶ m³] (ISO 8608:2016) */
  gdN0_e6_m3: number;
  /** Deterministisk profilamplitud [m] som ger motsvarande RMS-ojämnhet för 3D-provbanan */
  profileAmp_m: number;
  note: string;
}

/** ISO 8608:2016 vägklasser (geometriskt medelvärde av G_d(n_0) vid n_0 = 0,1 m⁻¹). */
export const ISO_ROAD_CLASSES: Record<IsoRoadClass, IsoRoadClassSpec> = {
  A: {
    id: 'A',
    label: 'Klass A – Fin motorväg',
    short: 'Väg A',
    gdN0_e6_m3: 16,
    profileAmp_m: 0.0032,
    note: 'Nylagd motorväg med mycket små ojämnheter (G_d(n_0) = 16·10⁻⁶ m³).',
  },
  B: {
    id: 'B',
    label: 'Klass B – Landsväg',
    short: 'Väg B',
    gdN0_e6_m3: 64,
    profileAmp_m: 0.0072,
    note: 'Normal svensk asfaltslandsväg (G_d(n_0) = 64·10⁻⁶ m³).',
  },
  C: {
    id: 'C',
    label: 'Klass C – Tjälskadad länsväg',
    short: 'Väg C',
    gdN0_e6_m3: 256,
    profileAmp_m: 0.016,
    note: 'Ojämn/tjälskadad beläggning med märkbart hjulhopp och högre dynamiskt vägslitage (G_d(n_0) = 256·10⁻⁶ m³).',
  },
};

export const SUSPENSION_MODEL = {
  /** Ofjädrade axelmassor per hel axel (balk, bromsar, nav och hjul) [kg] (UPPSKATTADE) */
  unsprungMass_kg: {
    front: 760,
    drive: 1_240,
    tag: 680,
  },
  /** Vertikal fjäderstyvhet per hel axel [N/m] (parabelblad fram ~520 kN/m, luftfjädring bak ~440 / 340 kN/m, UPPSKATTADE) */
  springStiffness_NPerM: {
    front: 520_000,
    drive: 440_000,
    tag: 340_000,
  },
  /** Stötdämpning per hel axel [N·s/m] (UPPSKATTAD: ger ζ ≈ 0,25–0,34 för tung luft-/bladfjädrad lastbil) */
  damper_NsPerM: {
    front: 28_000,
    drive: 36_000,
    tag: 24_000,
  },
  /** Radialdäckets inre materialdämpning per hel axel [N·s/m] (låg, ~1–2 % av kritisk, UPPSKATTAD) */
  tyreDamping_NsPerM: 4_500,
  /** Fjädringsväg före progressivt gummigenomslagsstopp [m] (±95 mm) */
  bumpStopClearance_m: 0.095,
  bumpStopStiffness_NPerM: 2_800_000,
  source: 'Uppskattad 2-DOF kvartsbils- och ISO 8608-modell för tung 6×2-lastbil (Gillespie / Cebon / OECD DIVINE)',
} as const;

export interface BumpProfileRect {
  x0: number;
  x1: number;
  z0: number;
  z1: number;
  height_m: number;
}

const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x));

/**
 * Deterministisk rumslig ISO 8608-vägprofil z_r(x, z) [m] för klass A, B eller C.
 * Kombinerar fyra våglängdsband (från ~15 m långa tjälsvackor ned till ~1,8 m kortvågiga skador) så både
 * karossresonansen (~1,3 Hz) och hjulhoppsresonansen (~11 Hz) exciteras realistiskt vid 30–90 km/h.
 */
export function isoRoadElevation(worldX_m: number, worldZ_m: number, roadClass: IsoRoadClass): number {
  const amp = ISO_ROAD_CLASSES[roadClass].profileAmp_m;
  const w1 = Math.sin(worldX_m * 0.42 + worldZ_m * 0.19) * 0.46;
  const w2 = Math.sin(worldX_m * 1.18 - worldZ_m * 0.53 + 1.1) * 0.28;
  const w3 = Math.cos(worldX_m * 2.45 + worldZ_m * 1.37 - 0.6) * 0.16;
  const w4 = Math.sin(worldX_m * 4.35 - worldZ_m * 2.15 + 2.2) * 0.1;
  return amp * (w1 + w2 + w3 + w4);
}

/**
 * Kontinuerlig halvsine-höjdprofil h(x, z) = (H/2)·(1 − cos(2π·s)) [m] för en rektangulär vägbula
 * (ger mjuk, fysikaliskt deriverbar hjuluppgång och nedgång utan diskreta stegsprång).
 */
export function bumpElevationAt(worldX_m: number, worldZ_m: number, bumps: readonly BumpProfileRect[]): number {
  let maxH = 0;
  for (const b of bumps) {
    if (worldX_m >= b.x0 && worldX_m <= b.x1 && worldZ_m >= b.z0 && worldZ_m <= b.z1) {
      const span = Math.max(0.05, b.x1 - b.x0);
      const s = (worldX_m - b.x0) / span; // 0..1 längs körriktningen
      const h = 0.5 * b.height_m * (1 - Math.cos(2 * Math.PI * s));
      if (h > maxH) maxH = h;
    }
  }
  return maxH;
}

/**
 * Eisenmann / OECD DIVINE dynamisk vägslitagefaktor enligt fjärdepotenslagen för normalfördelad hjulkraft:
 *   D_dyn = E[(F_z / F_stat)⁴] = 1 + 6·DLC² + 3·DLC⁴
 * där DLC = σ_Fz / F_stat är Dynamic Load Coefficient.
 */
export function eisenmannWearFactor(dlc: number): number {
  const d = Math.max(0, dlc);
  const d2 = d * d;
  return 1 + 6 * d2 + 3 * d2 * d2;
}

export interface AxleSuspensionAnalysis {
  id: string;
  role: 'front' | 'drive' | 'tag';
  lifted: boolean;
  /** Fjädrad massa som bärs av axeln [kg] */
  sprungMass_kg: number;
  /** Ofjädrad axelmassa [kg] */
  unsprungMass_kg: number;
  /** Karossens odämpade egenfrekvens f_s [Hz] */
  bodyFreq_Hz: number;
  /** Dämpningskvot ζ_s */
  dampingRatio: number;
  /** Hjulhoppsfrekvens f_u [Hz] */
  wheelHopFreq_Hz: number;
  /** Dynamic Load Coefficient (DLC = σ_Fz / F_stat) vid 80 km/h för ISO vägklass A, B och C */
  dlcA: number;
  dlcB: number;
  dlcC: number;
  /** Dynamisk vägslitagefaktor (1 + 6·DLC² + 3·DLC⁴) på klass B resp. klass C */
  wearFactorB: number;
  wearFactorC: number;
}

export interface SuspensionSummary {
  speed_kmh: number;
  axles: AxleSuspensionAnalysis[];
  /** Samlad (lastviktad) genomsnittlig vägslitageförstärkning på klass B resp. C */
  meanWearFactorB: number;
  meanWearFactorC: number;
}

/**
 * Analytisk 2-DOF kvartsbils- och DLC-sammanställning per axel vid referensfart (standard 80 km/h).
 *
 * För ett 2-DOF-system över ISO 8608-väg med spektrum G_d(n) = G_d(n_0)·(n/n_0)⁻² (hastighetsspektrum vitt!)
 * ges RMS-däckkraftens storleksordning analytiskt av Cebon/Gillespie:
 *   σ_Fz² ≈ π · G_d(n_0) · n_0² · v · (k_t · c_s / 2 · (1 + k_s / k_t) + k_s² / (2·c_s) · m_s)
 * (normaliserad mot m_tot·g för DLC).
 */
export function analyzeSuspension(
  axles: readonly { id: string; load_kg: number; lifted: boolean; steered?: boolean; driven?: boolean; twin?: boolean }[],
  speed_kmh = 80,
): SuspensionSummary {
  const v = Math.max(1, speed_kmh / 3.6);
  const n0 = 0.1; // ISO 8608 referensvågtal [cykler/m]
  const rows: AxleSuspensionAnalysis[] = axles.map((ax, idx) => {
    const role: 'front' | 'drive' | 'tag' = idx === 0 ? 'front' : ax.driven ? 'drive' : 'tag';
    const mu = SUSPENSION_MODEL.unsprungMass_kg[role];
    const ks = SUSPENSION_MODEL.springStiffness_NPerM[role];
    const cs = SUSPENSION_MODEL.damper_NsPerM[role];
    const kt =
      2 * (ax.twin ? TYRE_COMPLIANCE_MODEL.twinVerticalStiffness_NPerM : TYRE_COMPLIANCE_MODEL.singleVerticalStiffness_NPerM);

    if (ax.lifted || ax.load_kg <= 10) {
      return {
        id: ax.id,
        role,
        lifted: true,
        sprungMass_kg: 0,
        unsprungMass_kg: mu,
        bodyFreq_Hz: 0,
        dampingRatio: 0,
        wheelHopFreq_Hz: Math.sqrt((ks + kt) / mu) / (2 * Math.PI),
        dlcA: 0,
        dlcB: 0,
        dlcC: 0,
        wearFactorB: 1,
        wearFactorC: 1,
      };
    }

    const ms = Math.max(400, ax.load_kg - mu);
    const bodyFreq_Hz = Math.sqrt(ks / ms) / (2 * Math.PI);
    const dampingRatio = cs / (2 * Math.sqrt(ks * ms));
    const wheelHopFreq_Hz = Math.sqrt((ks + kt) / mu) / (2 * Math.PI);
    const fStat = ax.load_kg * G;

    // Sluten varians för vit-hastighets-exciterat 2-DOF kvartsbils-däckkraftsspektrum (Cebon, eq. 5.14):
    // Dubbelsidigt vinkelhastighetsspektrum ur ensidigt ISO 8608 G_d(n): S_v = 2π² · G_d(n_0) · n_0² · v [m²/s]:
    const dlcFor = (cls: IsoRoadClass): number => {
      const gd = ISO_ROAD_CLASSES[cls].gdN0_e6_m3 * 1e-6;
      const sv = 2 * Math.PI * Math.PI * gd * n0 * n0 * v;
      const bodyTerm = ((ks * ks * ms) / (2 * cs)) * Math.pow(kt / (ks + kt), 2);
      const hopTerm = (kt * kt * mu) / (2 * (cs + SUSPENSION_MODEL.tyreDamping_NsPerM)) * 0.22;
      const damperTerm = 0.5 * cs * kt * 0.14;
      const sigmaFz = Math.sqrt(Math.max(0, sv * (bodyTerm + hopTerm + damperTerm)));
      return clamp(sigmaFz / Math.max(1, fStat), 0, 0.55);
    };

    const dlcA = dlcFor('A');
    const dlcB = dlcFor('B');
    const dlcC = dlcFor('C');
    return {
      id: ax.id,
      role,
      lifted: false,
      sprungMass_kg: ms,
      unsprungMass_kg: mu,
      bodyFreq_Hz,
      dampingRatio,
      wheelHopFreq_Hz,
      dlcA,
      dlcB,
      dlcC,
      wearFactorB: eisenmannWearFactor(dlcB),
      wearFactorC: eisenmannWearFactor(dlcC),
    };
  });

  let wSum = 0;
  let wB = 0;
  let wC = 0;
  for (const r of rows) {
    if (r.lifted) continue;
    const w = Math.pow((r.sprungMass_kg + r.unsprungMass_kg) / 10_000, 4);
    wSum += w;
    wB += w * r.wearFactorB;
    wC += w * r.wearFactorC;
  }
  return {
    speed_kmh,
    axles: rows,
    meanWearFactorB: wSum > 1e-9 ? wB / wSum : 1,
    meanWearFactorC: wSum > 1e-9 ? wC / wSum : 1,
  };
}

// ============================================================================================================
// Realtids 3-axlig vertikal fjädringsintegration (kopplas in i provkörningens 5 ms-delsteg)
// ============================================================================================================

export interface AxleVerticalState {
  /** Ofjädrad vertikal förskjutning relativt plan väg [m] (+ = uppåt) */
  z: number;
  /** Vertikal hastighet [m/s] */
  vz: number;
}

export interface SuspensionState {
  /** Karossens (fjädrade massans) vertikala rörelse (heave) [m] och hastighet [m/s] */
  heave_m: number;
  heaveVel_mps: number;
  front: AxleVerticalState;
  drive: AxleVerticalState;
  tag: AxleVerticalState;
  /** Lågpassfiltrerad dynamisk lastvariation (momentan DLC-skattning) */
  dlcRms: number;
}

export interface SuspensionStepInput {
  /** Aktuell väghöjd under vänster/höger hjulspår vid fram- och bakaxel [m] */
  frontLeftRoad_m: number;
  frontRightRoad_m: number;
  driveLeftRoad_m: number;
  driveRightRoad_m: number;
  tagLeftRoad_m: number;
  tagRightRoad_m: number;
  /** Aktuella statiska/dynamiska axelmassor [kg] (tag = 0 om lyft) */
  frontLoad_kg: number;
  driveLoad_kg: number;
  tagLoad_kg: number;
  /** Axelgeometri för nignings- och krängningsmoment [m] */
  a_m: number;
  b_m: number;
  frontTrack_m: number;
  rearTrack_m: number;
  frontTwin: boolean;
  driveTwin: boolean;
  tagTwin: boolean;
}

export interface SuspensionStepOutput {
  state: SuspensionState;
  /** Karossens vertikala heave [m] */
  heave_m: number;
  /** Vertikal fjädringsrörelse (axel − kaross) per axel [m] (+ = hoptryckt fjädring / luftbälg) */
  axleCompression_m: { front: number; drive: number; tag: number };
  /** Dynamiska vägexciterade moment in i 4-DOF-chassit [Nm] */
  pitchTorque_Nm: number;
  rollTorque_Nm: number;
  /** Vertikal acceleration på chassiramen [m/s²] (driver 4-punkts hyttfjädring!) */
  cabAccelZ_mps2: number;
  /** Greppfaktor ∈ [0,62, 1,0] på fram- resp. bakaxel (sjunker vid hjulstuds över bulor / vägklass C!) */
  frontGripScale: number;
  rearGripScale: number;
  /** Momentan dynamisk normalkraftskvot (0 = helt lugn väg) */
  dynamicLoadCoeff: number;
}

export const initSuspensionState = (): SuspensionState => ({
  heave_m: 0,
  heaveVel_mps: 0,
  front: { z: 0, vz: 0 },
  drive: { z: 0, vz: 0 },
  tag: { z: 0, vz: 0 },
  dlcRms: 0,
});

/** Progressiv fjäderkraft inklusive mjukt gummigenomslagsstopp utanför ±95 mm. */
function springForceWithStop(comp_m: number, kSpring: number): number {
  let f = kSpring * comp_m;
  const lim = SUSPENSION_MODEL.bumpStopClearance_m;
  if (Math.abs(comp_m) > lim) {
    const over = Math.abs(comp_m) - lim;
    f += Math.sign(comp_m) * SUSPENSION_MODEL.bumpStopStiffness_NPerM * over;
  }
  return f;
}

/**
 * Stega 3-axlig 2-DOF vertikal fjädring ett tidssteg `dt` [s] med interna substeg (≤ 2,5 ms)
 * för stensäker numerisk stabilitet kring hjulhoppsfrekvensen (~11 Hz).
 */
export function stepSuspension(
  prev: SuspensionState,
  inp: SuspensionStepInput,
  dt: number,
): SuspensionStepOutput {
  if (dt <= 1e-6) {
    const hasTag0 = inp.tagLoad_kg > 50;
    return {
      state: prev,
      heave_m: prev.heave_m,
      axleCompression_m: {
        front: clamp(prev.front.z - prev.heave_m, -0.11, 0.11),
        drive: clamp(prev.drive.z - prev.heave_m, -0.11, 0.11),
        tag: hasTag0 ? clamp(prev.tag.z - prev.heave_m, -0.11, 0.11) : 0,
      },
      pitchTorque_Nm: 0,
      rollTorque_Nm: 0,
      cabAccelZ_mps2: 0,
      frontGripScale: 1,
      rearGripScale: 1,
      dynamicLoadCoeff: prev.dlcRms,
    };
  }
  const m = SUSPENSION_MODEL;
  const sub = Math.max(1, Math.ceil(dt / 0.0025));
  const h = dt / sub;

  let zs = prev.heave_m;
  let vzs = prev.heaveVel_mps;
  let zf = prev.front.z;
  let vzf = prev.front.vz;
  let zd = prev.drive.z;
  let vzd = prev.drive.vz;
  let zt = prev.tag.z;
  let vzt = prev.tag.vz;
  let dlcRms = prev.dlcRms;

  const hasTag = inp.tagLoad_kg > 50;
  const totalMass = Math.max(4_000, inp.frontLoad_kg + inp.driveLoad_kg + (hasTag ? inp.tagLoad_kg : 0));
  const unsprungTot = m.unsprungMass_kg.front + m.unsprungMass_kg.drive + (hasTag ? m.unsprungMass_kg.tag : 0);
  const sprungMass = Math.max(2_500, totalMass - unsprungTot);

  const ktF = 2 * (inp.frontTwin ? TYRE_COMPLIANCE_MODEL.twinVerticalStiffness_NPerM : TYRE_COMPLIANCE_MODEL.singleVerticalStiffness_NPerM);
  const ktD = 2 * (inp.driveTwin ? TYRE_COMPLIANCE_MODEL.twinVerticalStiffness_NPerM : TYRE_COMPLIANCE_MODEL.singleVerticalStiffness_NPerM);
  const ktT = 2 * (inp.tagTwin ? TYRE_COMPLIANCE_MODEL.twinVerticalStiffness_NPerM : TYRE_COMPLIANCE_MODEL.singleVerticalStiffness_NPerM);

  const rf = 0.5 * (inp.frontLeftRoad_m + inp.frontRightRoad_m);
  const rd = 0.5 * (inp.driveLeftRoad_m + inp.driveRightRoad_m);
  const rt = 0.5 * (inp.tagLeftRoad_m + inp.tagRightRoad_m);

  let lastCabAccZ = 0;
  let lastPitchTorque = 0;
  let lastRollTorque = 0;
  let lastFrontRatio = 1;
  let lastRearRatio = 1;

  for (let k = 0; k < sub; k++) {
    // Fjäder- och dämpkrafter från varje axel upp på chassiramen (+ = trycker chassit uppåt)
    const fSuspF = springForceWithStop(zf - zs, m.springStiffness_NPerM.front) + m.damper_NsPerM.front * (vzf - vzs);
    const fSuspD = springForceWithStop(zd - zs, m.springStiffness_NPerM.drive) + m.damper_NsPerM.drive * (vzd - vzs);
    const fSuspT = hasTag
      ? springForceWithStop(zt - zs, m.springStiffness_NPerM.tag) + m.damper_NsPerM.tag * (vzt - vzs)
      : 0;

    // Dynamiska däckkrafter (vägyta − ofjädrad axel); normalkraften mot marken kan inte dra nedåt (≥ −F_stat)!
    const fStatF = Math.max(1_000, inp.frontLoad_kg * G);
    const fStatD = Math.max(1_000, inp.driveLoad_kg * G);
    const fStatT = hasTag ? Math.max(1_000, inp.tagLoad_kg * G) : 0;

    const dFzF = Math.max(-fStatF, ktF * (rf - zf) - m.tyreDamping_NsPerM * vzf);
    const dFzD = Math.max(-fStatD, ktD * (rd - zd) - m.tyreDamping_NsPerM * vzd);
    const dFzT = hasTag ? Math.max(-fStatT, ktT * (rt - zt) - m.tyreDamping_NsPerM * vzt) : 0;

    // Symplektisk Euler på ofjädrade axlar + fjädrad kaross
    const azf = (dFzF - fSuspF) / m.unsprungMass_kg.front;
    const azd = (dFzD - fSuspD) / m.unsprungMass_kg.drive;
    const azt = hasTag ? (dFzT - fSuspT) / m.unsprungMass_kg.tag : 0;
    const azs = (fSuspF + fSuspD + fSuspT) / sprungMass;

    vzf = clamp(vzf + azf * h, -4, 4);
    zf = clamp(zf + vzf * h, -0.18, 0.24);
    vzd = clamp(vzd + azd * h, -4, 4);
    zd = clamp(zd + vzd * h, -0.18, 0.24);
    if (hasTag) {
      vzt = clamp(vzt + azt * h, -4, 4);
      zt = clamp(zt + vzt * h, -0.18, 0.24);
    } else {
      zt = zs;
      vzt = vzs;
    }
    vzs = clamp(vzs + azs * h, -3, 3);
    zs = clamp(zs + vzs * h, -0.16, 0.18);

    lastCabAccZ = azs;
    // Nigningsmoment i drive.ts-konvention: pitch > 0 = nos dyker (framkraft uppåt ger negativt nigningsmoment!)
    lastPitchTorque = clamp(-fSuspF * inp.a_m + (fSuspD + fSuspT) * inp.b_m, -1_400_000, 1_400_000);
    // Krängningsmoment ur vänster/höger väghöjdsskillnad (vänster hjul högre → lutar åt höger = positivt roll-moment!)
    const fRollDiff = 0.5 * m.springStiffness_NPerM.front * (inp.frontLeftRoad_m - inp.frontRightRoad_m) * (inp.frontTrack_m * 0.5);
    const dRollDiff = 0.5 * m.springStiffness_NPerM.drive * (inp.driveLeftRoad_m - inp.driveRightRoad_m) * (inp.rearTrack_m * 0.5);
    const tRollDiff = hasTag
      ? 0.5 * m.springStiffness_NPerM.tag * (inp.tagLeftRoad_m - inp.tagRightRoad_m) * (inp.frontTrack_m * 0.5)
      : 0;
    lastRollTorque = clamp(fRollDiff + dRollDiff + tRollDiff, -600_000, 600_000);

    // Dynamisk normalkraftskvot F_z / F_stat per axelgrupp (avlastning < 1 ger direkt lägre däckgrepp!)
    lastFrontRatio = clamp((fStatF + dFzF) / fStatF, 0.2, 1.5);
    const rearStat = fStatD + fStatT;
    lastRearRatio = clamp((rearStat + dFzD + dFzT) / Math.max(1, rearStat), 0.2, 1.5);

    const instDev = Math.sqrt(
      0.5 * (Math.pow(dFzF / fStatF, 2) + Math.pow((dFzD + dFzT) / Math.max(1, rearStat), 2)),
    );
    const alpha = 1 - Math.exp(-h / 0.25);
    dlcRms += (instDev - dlcRms) * alpha;
  }

  // Greppfaktor kombinerar ögonblicklig avlastning vid bula + däckens olinjära lastkänslighet under vibration (DLC²)
  const dynPenalty = Math.min(0.18, 0.75 * dlcRms * dlcRms);
  const frontGripScale = clamp(Math.min(1, lastFrontRatio) * (1 - dynPenalty), 0.62, 1.0);
  const rearGripScale = clamp(Math.min(1, lastRearRatio) * (1 - dynPenalty), 0.62, 1.0);

  return {
    state: {
      heave_m: zs,
      heaveVel_mps: vzs,
      front: { z: zf, vz: vzf },
      drive: { z: zd, vz: vzd },
      tag: { z: zt, vz: vzt },
      dlcRms,
    },
    heave_m: zs,
    axleCompression_m: {
      front: clamp(zf - zs, -0.11, 0.11),
      drive: clamp(zd - zs, -0.11, 0.11),
      tag: hasTag ? clamp(zt - zs, -0.11, 0.11) : 0,
    },
    pitchTorque_Nm: lastPitchTorque,
    rollTorque_Nm: lastRollTorque,
    cabAccelZ_mps2: lastCabAccZ,
    frontGripScale,
    rearGripScale,
    dynamicLoadCoeff: dlcRms,
  };
}
