/**
 * Fordonsdynamik ur fysikmotorns kvasistatiska fall:
 *  - Tippgräns i kurva: den sidoacceleration där första hjulsidan avlastas helt (hjullyft), för stel kropp.
 *    Fysikmotorn behandlar sidoacceleration som en förskjutning Δy = −z·a_y/g av varje last, så varje axels
 *    vänster-/högerlast är linjär i a_y. Gränsen fås exakt ur två lösningar (a_y = 0 och a_y = 1 m/s²).
 *    Fjädring, däckens eftergivlighet och ramens vridning sänker den verkliga tippgränsen – värdet är en
 *    ÖVRE gräns, inte ett säkerhetsbesked.
 *  - Axeltryck vid inbromsning (lastöverföring framåt).
 */
import { analyze, type Analysis, type AnalyzeOptions } from '../analysis';
import type { CargoItem } from '../cargo/types';
import type { VehicleProfile } from '../vehicles/types';
import { CHASSIS_MODEL } from './inertia';
import { G } from './units';

export interface RolloverAxle {
  id: string;
  /** Sidoacceleration [m/s²] då inre hjulsidan avlastas i vänsterkurva (last åt höger) resp. högerkurva */
  leftTurn: number | null;
  rightTurn: number | null;
}

export interface Rollover {
  /** Lägsta värdet över axlarna [m/s²], null om okänt (spårvidd saknas) */
  leftTurn: number | null;
  rightTurn: number | null;
  /** Axeln som lyfter först i respektive riktning */
  leftAxle: string | null;
  rightAxle: string | null;
  axles: RolloverAxle[];
  /** Tyngdpunktens höjd över mark för hela ekipaget [m] */
  cogHeight: number | null;
}

type Opts = Pick<AnalyzeOptions, 'roadClass' | 'lifted' | 'extraLoads'>;

/** Sidoacceleration där sidan med lasten `atZero` och lutningen `slope` (per m/s²) blir noll; null om den aldrig blir det. */
const zeroAt = (atZero: number, slope: number): number | null => (slope < -1e-9 ? -atZero / slope : null);

export function rolloverThreshold(v: VehicleProfile, items: CargoItem[], o: Opts): Rollover {
  const a0 = analyze(v, items, { ...o, samples: 0 });
  const a1 = analyze(v, items, { ...o, samples: 0, quasiStatic: { gradeRad: 0, ax: 0, ay: 1 } });
  const axles: RolloverAxle[] = a0.axles
    .filter((x) => !x.lifted)
    .map((x) => {
      const y = a1.axles.find((q) => q.id === x.id);
      if (x.left === null || x.right === null || !y || y.left === null || y.right === null) return { id: x.id, leftTurn: null, rightTurn: null };
      // Vänsterkurva (a_y > 0): tröghetskraften åt höger avlastar vänster sida.
      const leftTurn = zeroAt(x.left, y.left - x.left);
      // Högerkurva (a_y < 0): spegelvänt – höger sida avlastas när a_y = −högerlast/lutning.
      const rightTurn = zeroAt(x.right, -(y.right - x.right));
      return { id: x.id, leftTurn, rightTurn };
    });
  const min = (key: 'leftTurn' | 'rightTurn') => {
    let best: number | null = null;
    let axle: string | null = null;
    for (const a of axles) {
      const val = a[key];
      if (val === null) continue;
      if (best === null || val < best) {
        best = val;
        axle = a.id;
      }
    }
    // Okänd spårvidd på någon aktiv axel → kan inte fastställas
    if (axles.some((a) => a[key] === null)) return { best: null, axle: null };
    return { best, axle };
  };
  const l = min('leftTurn');
  const r = min('rightTurn');
  return { leftTurn: l.best, rightTurn: r.best, leftAxle: l.axle, rightAxle: r.axle, axles, cogHeight: a0.cog ? a0.cog.z / 1000 : null };
}

/** Axeltryck vid konstant inbromsning [m/s²] (positivt värde = retardation). */
export function brakingLoads(v: VehicleProfile, items: CargoItem[], o: Opts, decel: number): Analysis {
  return analyze(v, items, { ...o, samples: 0, quasiStatic: { gradeRad: 0, ax: -Math.abs(decel), ay: 0 } });
}

export const inG = (a: number) => a / G;

export interface WheelLoad {
  axle: string;
  side: 'left' | 'right';
  kg: number;
}

/**
 * Hjullaster vid samtidig inbromsning och kurvtagning (kvasistatiskt, stel kropp): decel > 0 = retardation,
 * ay > 0 = vänsterkurva. Fysikmotorn är linjär i a_x och a_y, så fallet är summan av de två separata fallen.
 * Returnerar hjullasterna och den lägsta (null om spårvidd saknas).
 */
export function combinedWheelLoads(v: VehicleProfile, items: CargoItem[], o: Opts, decel: number, ay: number): { analysis: Analysis; wheels: WheelLoad[]; min: WheelLoad | null } {
  const analysis = analyze(v, items, { ...o, samples: 0, quasiStatic: { gradeRad: 0, ax: -Math.abs(decel), ay } });
  const wheels: WheelLoad[] = [];
  for (const a of analysis.axles) {
    if (a.lifted || a.left === null || a.right === null) continue;
    wheels.push({ axle: a.id, side: 'left', kg: a.left }, { axle: a.id, side: 'right', kg: a.right });
  }
  const min = wheels.length ? wheels.reduce((m, w) => (w.kg < m.kg ? w : m)) : null;
  return { analysis, wheels, min };
}

/**
 * Tippgräns med krängning (kvasistatiskt): karossen kränger φ = R_φ·a_y/g kring en krängaxel på höjden h_r, så
 * tyngdpunkten flyttas utåt (h − h_r)·φ. Momentjämvikt kring yttre hjulet ger
 *     a_y/g = (T/2) / (h + (h − h_r)·R_φ)    [R_φ i rad per g]
 * Med den stela gränsen a_s = g·T/(2h) blir a_y = a_s · h / (h + (h − h_r)·R_φ).
 * Hela massan antas kränga (oavfjädrade delar ignoreras – ger en något lägre, försiktig gräns).
 */
export function rolloverWithRoll(rigid: number | null, cogHeight_m: number | null, rollRate_degPerG: number | null, rollAxisHeight_m: number | null): number | null {
  if (rigid === null || cogHeight_m === null || rollRate_degPerG === null || rollAxisHeight_m === null) return null;
  const h = cogHeight_m;
  const R = (rollRate_degPerG * Math.PI) / 180;
  return (rigid * h) / (h + Math.max(0, h - rollAxisHeight_m) * R);
}

export const FRAME_TORSION_MODEL = {
  /** Uppskattad vridstyvhet för chassiram + hjälpram mellan framaxel och bakboggi [Nm/rad] (UMTRI tunga skåpbilar) */
  torsionalStiffness_NmPerRad: 320_000,
  source: '2-sektions torsionsmodell för chassiram + fjädring (UMTRI / Winkler, uppskattade styvheter – ej registerdata)',
} as const;

export interface TorsionalRollover {
  /** Sidoacceleration [m/s²] vid första hjullyft inklusive fjädringskrängning, P-delta och ramvridning */
  leftTurn: number | null;
  rightTurn: number | null;
  leftAxle: string | null;
  rightAxle: string | null;
  /** Ramens vridvinkel |φ_bak − φ_fram| vid första hjullyft [°], null om okänd */
  twistAtLift_deg: number | null;
  /** Procentuell sänkning av tippgränsen jämfört med helt stel modell [%] */
  reductionPct: number | null;
}

/**
 * 2-sektions kvasistatisk tippgräns med fjädringskrängning, P-delta och ändlig ramvridstyvhet `K_frame` (UMTRI):
 *   (k_f,eff + K_frame)·φ_f − K_frame·φ_r = M_f,sprung(a_y)
 *   −K_frame·φ_f + (k_r,eff + K_frame)·φ_r = M_r,sprung(a_y)
 * Den betydligt styvare bakboggin tar en oproportionerligt stor andel av krängningsmomentet, medan ramens torsionsfjäder
 * `K_frame` låter bak- och framram vrida sig olika mycket beroende på var i skåpet lasten står.
 * Returnerar null om spårvidd saknas på någon aktiv axel ("kan inte fastställas").
 */
export function torsionalRolloverThreshold(
  v: VehicleProfile,
  items: CargoItem[],
  o: Opts,
  frameStiffness_NmPerRad: number = FRAME_TORSION_MODEL.torsionalStiffness_NmPerRad,
): TorsionalRollover {
  const rigid = rolloverThreshold(v, items, o);
  if (rigid.leftTurn === null || rigid.rightTurn === null) {
    return { leftTurn: null, rightTurn: null, leftAxle: null, rightAxle: null, twistAtLift_deg: null, reductionPct: null };
  }

  const a0 = analyze(v, items, { ...o, samples: 0 });
  const a1 = analyze(v, items, { ...o, samples: 0, quasiStatic: { gradeRad: 0, ax: 0, ay: 1 } });
  const active0 = a0.axles.filter((x) => !x.lifted);
  if (active0.length < 2) {
    return { leftTurn: null, rightTurn: null, leftAxle: null, rightAxle: null, twistAtLift_deg: null, reductionPct: null };
  }

  const frontIds = new Set(v.groups[0].axleIds);
  const perAxle = active0.map((x) => {
    const y = a1.axles.find((q) => q.id === x.id);
    const def = v.axles.find((q) => q.id === x.id);
    const track_m = def?.trackWidth_mm != null ? def.trackWidth_mm / 1000 : null;
    if (!y || x.left === null || y.left === null || track_m === null || track_m <= 0) return null;
    const m0 = (x.load / 2 - x.left) * G * track_m;
    const s = (x.left - y.left) * G * track_m;
    const isFront = frontIds.has(x.id);
    const kSusp = isFront
      ? CHASSIS_MODEL.rollStiffness_NmPerRad.front
      : def?.driven
        ? CHASSIS_MODEL.rollStiffness_NmPerRad.drive
        : CHASSIS_MODEL.rollStiffness_NmPerRad.tag;
    return { id: x.id, load_kg: x.load, track_m, m0, s, isFront, kSusp };
  });
  if (perAxle.some((p) => p === null)) {
    return { leftTurn: null, rightTurn: null, leftAxle: null, rightAxle: null, twistAtLift_deg: null, reductionPct: null };
  }
  const rows = perAxle as NonNullable<(typeof perAxle)[number]>[];

  const zR = v.dynamics?.rollAxisHeight_mm != null ? v.dynamics.rollAxisHeight_mm / 1000 : CHASSIS_MODEL.defaultRollAxisHeight_m;
  const zG = a0.cog ? a0.cog.z / 1000 : 1.5;
  const fu = Math.min(0.55, Math.max(0.1, zR / Math.max(0.3, zG)));
  const fs = 1 - fu;
  const hArm = Math.max(0, zG - zR);

  const frontRows = rows.filter((r) => r.isFront);
  const rearRows = rows.filter((r) => !r.isFront);
  const nFront = frontRows.reduce((acc, r) => acc + r.load_kg, 0);
  const nRear = rearRows.reduce((acc, r) => acc + r.load_kg, 0);
  const kF = frontRows.reduce((acc, r) => acc + r.kSusp, 0);
  const kR = rearRows.reduce((acc, r) => acc + r.kSusp, 0);

  const kFEff = Math.max(0.25 * kF, kF - nFront * G * hArm);
  const kREff = Math.max(0.25 * kR, kR - nRear * G * hArm);
  const K = Math.max(1_000, frameStiffness_NmPerRad);
  const det = (kFEff + K) * (kREff + K) - K * K;

  const solve2 = (mf: number, mr: number) => ({
    phiF: (mf * (kREff + K) + mr * K) / det,
    phiR: (mr * (kFEff + K) + mf * K) / det,
  });

  const m0F = fs * frontRows.reduce((acc, r) => acc + r.m0, 0);
  const m0R = fs * rearRows.reduce((acc, r) => acc + r.m0, 0);
  const sF = fs * frontRows.reduce((acc, r) => acc + r.s, 0);
  const sR = fs * rearRows.reduce((acc, r) => acc + r.s, 0);

  const phi0 = solve2(m0F, m0R);
  const phiS = solve2(sF, sR);

  let leftTurn: number | null = null;
  let rightTurn: number | null = null;
  let leftAxle: string | null = null;
  let rightAxle: string | null = null;

  for (const r of rows) {
    const p0 = r.isFront ? phi0.phiF : phi0.phiR;
    const pS = r.isFront ? phiS.phiF : phiS.phiR;
    const mGround0 = fu * r.m0 + r.kSusp * p0;
    const sGround = fu * r.s + r.kSusp * pS;
    const denom = G * r.track_m;
    const left0 = r.load_kg / 2 - mGround0 / denom;
    const right0 = r.load_kg / 2 + mGround0 / denom;
    const slope = -sGround / denom;
    const lt = zeroAt(left0, slope);
    const rt = zeroAt(right0, slope);
    if (lt !== null && (leftTurn === null || lt < leftTurn)) {
      leftTurn = lt;
      leftAxle = r.id;
    }
    if (rt !== null && (rightTurn === null || rt < rightTurn)) {
      rightTurn = rt;
      rightAxle = r.id;
    }
  }

  const minRigid = Math.min(rigid.leftTurn, rigid.rightTurn);
  const minTors = leftTurn !== null && rightTurn !== null ? Math.min(leftTurn, rightTurn) : null;
  // Tecken på sidoaccelerationen vid gränsen: vänsterkurva = +leftTurn, högerkurva = −rightTurn
  const signedAyAtLift =
    leftTurn !== null && rightTurn !== null ? (leftTurn <= rightTurn ? leftTurn : -rightTurn) : null;
  const twistAtLift_deg =
    signedAyAtLift !== null
      ? (Math.abs(phi0.phiR - phi0.phiF + (phiS.phiR - phiS.phiF) * signedAyAtLift) * 180) / Math.PI
      : null;
  const reductionPct = minTors !== null && minRigid > 1e-6 ? Math.max(0, ((minRigid - minTors) / minRigid) * 100) : null;

  return { leftTurn, rightTurn, leftAxle, rightAxle, twistAtLift_deg, reductionPct };
}
