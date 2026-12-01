/**
 * Realtidsfysik för körbar 3D-motviktstruck och elektrisk låglyftare vid lastkajen (ren TS, noll Three.js-beroende).
 *
 * Modellerar:
 *  - Bakhjulsstyrning enligt exakt Ackermann-kinematik (r = −v · tan(δ_bak) / L): bakvagnen svänger ut i kurva
 *    precis som en riktig lager- och terminaltruck (vändradie ≈ 1,8 m vid maxstyrning).
 *  - Gaffelhöjd (0,05–2,60 m på motviktstruck; 0,06–0,22 m på låglyftare) och masthöjd.
 *  - Verklig framåt-tippgräns kring framaxeln (motviktsjämvikt med dynamisk inbromsning):
 *      M_tipp  = m_last · g · d_last + m_last · a_broms · z_last
 *      M_mot   = m_truck · g · x_mot − m_truck · a_broms · z_truck
 *      tipRatio = M_tipp / M_mot
 *    Högt lyft tung last (t.ex. 2 400 kg stålcoil) + hård bromsning får bakhjulen att lätta (rearWheelLift = true)
 *    och vid tipRatio ≥ 1,0 tippar trucken framåt!
 */
import { G } from './units';

export type ForkliftKind = 'counterbalance' | 'pallet_jack';

export interface ForkliftSpec {
  kind: ForkliftKind;
  label: string;
  /** Egenvikt inkl. batteri och motvikt [kg] */
  mass_kg: number;
  /** Hjulbas mellan fram- och bakaxel [m] */
  wheelbase_m: number;
  /** Avstånd från framaxeln bakåt till truckens egen tyngdpunkt [m] */
  cogBehindFront_m: number;
  /** Truckens egen tyngdpunktshöjd [m] */
  cogHeight_m: number;
  /** Avstånd från framaxeln framåt till gaffelns lastcentrum [m] */
  forkCenterAheadFront_m: number;
  /** Avstånd från truckens origo (framaxeln) framåt till gaffelspetsarna [m] */
  forkTipOffset_m: number;
  /** Avstånd från framaxeln till gaffelns mitt (där pallens centrum vilar) [m] */
  forkLoadOffset_m: number;
  /** Yttermått för kollisionskontroll [m] */
  halfWidth_m: number;
  rearOverhang_m: number;
  /** Maxhastighet framåt/bakåt [m/s] */
  maxSpeed_mps: number;
  maxSteer_rad: number;
  minForkY_m: number;
  maxForkY_m: number;
  liftSpeed_mps: number;
  /** Nominell lyftkapacitet vid 500 mm lastcentrum [kg] */
  ratedCapacity_kg: number;
}

/** Antagna typdata (spelmodeller för motviktstruck 3,0 t och elektrisk låglyftare 2,2 t). */
export const FORKLIFT_SPECS: Record<ForkliftKind, ForkliftSpec> = {
  counterbalance: {
    kind: 'counterbalance',
    label: 'Motviktstruck 3,0 t',
    mass_kg: 4_350,
    wheelbase_m: 1.55,
    cogBehindFront_m: 0.92,
    cogHeight_m: 0.72,
    forkCenterAheadFront_m: 0.95,
    forkTipOffset_m: 2.25,
    forkLoadOffset_m: 1.66,
    halfWidth_m: 0.62,
    rearOverhang_m: 2.02,
    maxSpeed_mps: 3.8,
    maxSteer_rad: (62 * Math.PI) / 180,
    minForkY_m: 0.05,
    maxForkY_m: 2.55,
    liftSpeed_mps: 0.65,
    ratedCapacity_kg: 3_000,
  },
  pallet_jack: {
    kind: 'pallet_jack',
    label: 'El-pallyft 2,2 t',
    mass_kg: 680,
    wheelbase_m: 1.24,
    cogBehindFront_m: 0.85,
    cogHeight_m: 0.42,
    forkCenterAheadFront_m: 0.62,
    forkTipOffset_m: 1.22,
    forkLoadOffset_m: 0.62,
    halfWidth_m: 0.39,
    rearOverhang_m: 0.85,
    maxSpeed_mps: 2.0,
    maxSteer_rad: (72 * Math.PI) / 180,
    minForkY_m: 0.05,
    maxForkY_m: 0.22,
    liftSpeed_mps: 0.3,
    ratedCapacity_kg: 2_200,
  },
};

export interface ForkliftState {
  kind: ForkliftKind;
  /** Position i världskoordinater (truckens framaxel / gaffelbas) [m] */
  x: number;
  y: number;
  z: number;
  /** Kurs [rad]: heading = 0 betyder framåt längs −x (samma konvention som lastbilen) */
  heading: number;
  /** Längshastighet [m/s] (+ framåt mot gafflarna, − bakåt) */
  v: number;
  /** Bakhjulens styrvinkel [rad] (+ = vänstersväng vid körning framåt) */
  steer: number;
  /** Gaffelhöjd över truckens markplan [m] */
  forkHeight_m: number;
  /** Id på buret kolli och vilken enhet det tillhör ('truck' | 'trailer'), null om gafflarna är tomma */
  carriedId: string | null;
  carriedUnit: 'truck' | 'trailer' | null;
  /** Ackumulerad hjulrullning [m] */
  travelled: number;
  /** Framåtlutning vid hög last/bromsning [rad] */
  pitchRad: number;
  tippedForward: boolean;
}

export interface ForkliftInput {
  /** −1 (backa) … +1 (kör framåt mot gafflarna) */
  drive: number;
  /** −1 (höger) … +1 (vänster) */
  steer: number;
  /** −1 (sänk gafflar) … +1 (höj gafflar) */
  lift: number;
  /** Hård broms / stopp */
  brake?: boolean;
  /** Massa på buret kolli [kg] (0 om tomt) */
  carriedMass_kg: number;
  /** Buret kollis tyngdpunktshöjd över gaffeln [m] */
  carriedCogH_m?: number;
  /** Markhöjd under truckens hjul [m] (t.ex. 0 på gården, floorY på kajen, ramp mellan dem) */
  groundY_m: number;
}

export interface ForkliftOutput {
  state: ForkliftState;
  ax_mps2: number;
  /** Andel av framåt-tippgränsen kring framaxeln (≥ 0,85 varning, ≥ 1,0 bakhjulslyft/tippning) */
  tipRatio: number;
  rearWheelLift: boolean;
  overloadWarning: boolean;
  /** Världskoordinater för gaffelns lastcentrum (där kollit vilar) */
  forkWorld: { x: number; y: number; z: number };
}

const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x));

/** Framåtriktning i XZ-planet (samma konvention som drive.ts: heading = 0 → (−1, 0)). */
export const forkliftForward = (heading: number): [number, number] => [-Math.cos(heading), Math.sin(heading)];

/** Världsposition för gaffelns lastcentrum givet truckens tillstånd. */
export function forkLoadWorldPos(s: ForkliftState): { x: number; y: number; z: number } {
  const sp = FORKLIFT_SPECS[s.kind];
  const [fx, fz] = forkliftForward(s.heading);
  return {
    x: s.x + fx * sp.forkLoadOffset_m,
    y: s.y + s.forkHeight_m,
    z: s.z + fz * sp.forkLoadOffset_m,
  };
}

/** Skapa utgångstillstånd för trucken. */
export function initForkliftState(
  kind: ForkliftKind,
  x: number,
  y: number,
  z: number,
  heading = 0,
): ForkliftState {
  const sp = FORKLIFT_SPECS[kind];
  return {
    kind,
    x,
    y,
    z,
    heading,
    v: 0,
    steer: 0,
    forkHeight_m: sp.minForkY_m + 0.04,
    carriedId: null,
    carriedUnit: null,
    travelled: 0,
    pitchRad: 0,
    tippedForward: false,
  };
}

/**
 * Beräkna framåt-tippkvot kring framaxeln (statisk + dynamisk bromsöverföring).
 * Ren momentjämvikt kring framaxeln A_f:
 *   M_stabiliserande = m_truck · g · x_mot − m_truck · a_broms · z_truck
 *   M_tippande       = m_last  · g · d_last + m_last  · a_broms · z_last
 */
export function forkliftForwardTipRatio(
  spec: ForkliftSpec,
  carriedMass_kg: number,
  forkHeight_m: number,
  decel_mps2: number,
  carriedCogH_m = 0.6,
): number {
  if (carriedMass_kg <= 0) return 0;
  const decel = Math.max(0, decel_mps2);
  const zLast = forkHeight_m + carriedCogH_m;
  const mTip = carriedMass_kg * (G * spec.forkCenterAheadFront_m + decel * zLast);
  const mResist = Math.max(100, spec.mass_kg * (G * spec.cogBehindFront_m - decel * spec.cogHeight_m));
  return mTip / mResist;
}

/** Stega truckens kinematik, lyftmast och tippgräns ett tidssteg dt [s]. */
export function stepForklift(prev: ForkliftState, inp: ForkliftInput, dt: number): ForkliftOutput {
  const sp = FORKLIFT_SPECS[prev.kind];
  if (dt <= 1e-6) {
    const tipRatio0 = forkliftForwardTipRatio(sp, inp.carriedMass_kg, prev.forkHeight_m, 0, inp.carriedCogH_m);
    return {
      state: prev,
      ax_mps2: 0,
      tipRatio: tipRatio0,
      rearWheelLift: tipRatio0 >= 0.96,
      overloadWarning: inp.carriedMass_kg > sp.ratedCapacity_kg,
      forkWorld: forkLoadWorldPos(prev),
    };
  }

  // Smidig styrhastighet (bakhjulsstyrning)
  const targetSteer = clamp(inp.steer, -1, 1) * sp.maxSteer_rad;
  const steerRate = 3.2;
  const dSteer = targetSteer - prev.steer;
  const steer = prev.steer + Math.sign(dSteer) * Math.min(Math.abs(dSteer), steerRate * dt);

  // Maxfart sänks automatiskt med högt lyft last på motviktstrucken (verklig säkerhetspraxis), men hård broms kan ändå tippa
  const heightFactor = prev.kind === 'counterbalance' ? clamp(1 - Math.max(0, prev.forkHeight_m - 0.8) * 0.2, 0.55, 1) : 1;
  const vLim = sp.maxSpeed_mps * heightFactor;

  const drv = prev.tippedForward ? 0 : clamp(inp.drive, -1, 1);
  let targetV = drv * vLim;
  if (inp.brake) targetV = 0;
  const accelLim = inp.brake ? 5.2 : Math.abs(drv) > 0.05 ? 2.6 : 3.2;
  const dv = targetV - prev.v;
  const nv = prev.v + Math.sign(dv) * Math.min(Math.abs(dv), accelLim * dt);
  const ax = (nv - prev.v) / dt;

  // Bakhjulsstyrd Ackermann: i framåtkörning vrids fronten åt vänster (+heading) vid steer > 0,
  // medan bakvagnen svänger ut åt höger (vridcentrum ligger i linje med framaxeln!)
  const yawRate = Math.abs(steer) > 1e-5 ? (nv * Math.tan(steer)) / sp.wheelbase_m : 0;
  const heading = prev.heading + yawRate * dt;
  const hMid = 0.5 * (prev.heading + heading);
  const [fx, fz] = forkliftForward(hMid);
  const ds = 0.5 * (prev.v + nv) * dt;
  const x = prev.x + fx * ds;
  const z = prev.z + fz * ds;

  const liftCmd = prev.tippedForward ? 0 : clamp(inp.lift, -1, 1);
  const forkHeight_m = clamp(prev.forkHeight_m + liftCmd * sp.liftSpeed_mps * dt, sp.minForkY_m, sp.maxForkY_m);

  // Framåt-deceleration vid bromsning under framåtkörning (skapar tippmoment framåt kring framaxeln!)
  const fwdDecel = prev.v > 0.08 && ax < 0 ? -ax : 0;
  const tipRatio = forkliftForwardTipRatio(sp, inp.carriedMass_kg, forkHeight_m, fwdDecel, inp.carriedCogH_m);
  const rearWheelLift = tipRatio >= 0.92;
  const tippedForward = prev.tippedForward || (prev.kind === 'counterbalance' && tipRatio >= 1.15 && prev.forkHeight_m > 0.4);
  const targetPitch = tippedForward ? 0.24 : rearWheelLift ? Math.min(0.14, (tipRatio - 0.88) * 0.45) : clamp(tipRatio * 0.025, 0, 0.03);
  const pitchRad = prev.pitchRad + (targetPitch - prev.pitchRad) * Math.min(1, dt * 8);

  const state: ForkliftState = {
    ...prev,
    x,
    y: inp.groundY_m,
    z,
    heading,
    v: tippedForward ? 0 : nv,
    steer,
    forkHeight_m,
    travelled: prev.travelled + ds,
    pitchRad,
    tippedForward,
  };
  return {
    state,
    ax_mps2: ax,
    tipRatio,
    rearWheelLift,
    overloadWarning: inp.carriedMass_kg > sp.ratedCapacity_kg,
    forkWorld: forkLoadWorldPos(state),
  };
}
