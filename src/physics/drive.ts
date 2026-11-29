/**
 * Provkörning på gården: realtidsfysik för en lastbil som spelaren kör själv.
 *
 * Längsled (samma modell som körningen till vågen, src/physics/longitudinal.ts):
 *   drivkraft  min(η·P / v, μ_eff·N_driv·g)·gaspådrag
 *   μ_eff      μ·√(1 − (a_y / (μ·g))²). Kurvan tar av drivaxelns grepp (friktionscirkeln). a_y är den vid
 *              stegets början, samma som bromsens friktionscirkel. Rakt fram är μ_eff = μ.
 *   N_driv     N_statisk + k·a_x, där k = driveLoadPerAx [kg per m/s²]. Gränsen löses analytiskt så att
 *              greppet och accelerationen hör ihop. Saknas k används den statiska lasten. Vid backning
 *              används gränsen utan lastöverföring (försiktigt: den räknas inte till bilens fördel).
 *   hjulspinn  när gaspådragets effektkraft överstiger drivaxelns grepp.
 *   motstånd   C_rr·m·g + ½·ρ·C_d·A·v²
 *   broms      ≤ μ·g (ABS antas hålla hjulen vid friktionsgränsen), i kurva högst √((μ·g)² − a_y²) (friktionscirkeln)
 *   hjälpbroms min(P_hjälpbroms / v, μ_eff·N_driv·g) – verkar bara via drivaxeln. Inbromsning avlastar drivaxeln,
 *              så den gränsen räknas med a_x från motstånd, färdbroms och hjälpbroms tillsammans.
 * Sidled (kinematisk cykelmodell, rimlig vid låga sidoaccelerationer):
 *   girhastighet r = v·tan δ / L, sidoacceleration a_y = v·r
 *   Om a_y skulle överstiga μ·g glider bilen utåt (understyrning): r begränsas till μ·g / v.
 * Bedömningar varje steg (ingen förenkling åt det milda hållet):
 *   - tippning när |a_y| ≥ tippgränsen i aktuell kurvriktning (vänster-/högerkurva kan skilja vid sidoförskjuten last)
 *   - hjullyft när |a_y| ≥ hjullyftgränsen (om känd)
 *   - osäkrat gods glider eller tippar när |a_y| (åt den sida tröghetskraften verkar), inbromsningen eller deras
 *     kombinerade belastning (friktionsellips) överstiger gränsen
 *
 * Koordinater som i 3D-scenen: X bakåt (bilen står med fronten mot −X), Z åt vänster. Kursvinkeln h = 0 betyder
 * färd mot −X; framåtriktningen är (−cos h, sin h). Positionen avser den effektiva bakaxeln (girningscentrum).
 */
import { G } from './units';

export const DRIVE_TEST = {
  /** Luftens densitet [kg/m³] */
  rho: 1.2,
  /** Luftmotståndskoefficient (UPPSKATTAD, skåpbil) */
  cd: 0.6,
  /** Drivlinans verkningsgrad (uppskattad, samma som longitudinal.ts) */
  eta: 0.9,
  /** Rullmotstånd (uppskattat) */
  crr: 0.007,
  /** Största hjulvinkel fram [rad] (ANTAGANDE ≈ 40°, styrgeometrin är okänd) */
  maxSteer: (40 * Math.PI) / 180,
  /** Hur fort ratten vrids [rad/s hjulvinkel] */
  steerRate: 0.7,
  /** Högsta fart framåt [m/s] (90 km/h) och bakåt [m/s] */
  vMax: 25,
  vReverse: 2.5,
} as const;

export interface DriveCarParams {
  mass_kg: number;
  power_kW: number;
  /** Statisk last på drivande axlar [kg] */
  driveLoad_kg: number;
  /** Drivaxellastens förändring per m/s² längsacceleration (ur fysikmotorn, positiv = ökar vid acc. framåt) [kg/(m/s²)] */
  driveLoadPerAx?: number;
  /** Statisk framaxellast [kg] (valfri – ger live dynamiskt axeltryck och understyrning när framaxeln avlastas vid gas) */
  frontLoad_kg?: number;
  /** Framaxellastens förändring per m/s² längsacceleration [kg/(m/s²)] (negativ = minskar vid acc. framåt, ökar vid broms) */
  frontLoadPerAx?: number;
  /** Statisk last på icke-drivna bakaxlar (t.ex. stödaxel A3 nere; 0 när A3 är upplyft) [kg] (valfri – aktiverar tvågruppers sidogrepp) */
  rearNonDrivenLoad_kg?: number;
  /** Lastförändring på icke-drivna bakaxlar per m/s² längsacceleration [kg/(m/s²)] */
  rearNonDrivenLoadPerAx?: number;
  /** Effektivt axelavstånd (framaxel – girningscentrum) [m] */
  wheelbase: number;
  /** Friktionstal däck–väg */
  mu: number;
  /** Frontarea [m²] (ur bredd × höjd) */
  frontArea: number;
  /** Tippgräns [m/s²], null = okänd (gäller båda riktningar om riktningsfälten utelämnas) */
  rolloverAy: number | null;
  /** Tippgräns i vänsterkurva (a_y > 0) respektive högerkurva (a_y < 0) [m/s²] */
  rolloverLeftAy?: number | null;
  rolloverRightAy?: number | null;
  /** Sidoacceleration då första hjulet lyfter [m/s²], null = okänd */
  wheelLiftAy: number | null;
  /** Godsets gräns i sidled respektive vid inbromsning [m/s²], null = allt säkrat */
  cargoAy: number | null;
  /** Godsets gräns när tröghetskraften verkar åt vänster (högerkurva, a_y < 0) respektive åt höger (vänsterkurva, a_y > 0) [m/s²] */
  cargoLeftAy?: number | null;
  cargoRightAy?: number | null;
  cargoAx: number | null;
  /** Hjälpbromsens effekt (t.ex. VEB+) [kW], null/saknas = okänd → ingen hjälpbroms */
  engineBrake_kW?: number | null;
}

export interface DriveState {
  x: number;
  z: number;
  heading: number;
  /** Fart [m/s], negativ = backar */
  v: number;
  /** Hjulvinkel [rad], positiv = vänster */
  steer: number;
}

export interface DriveInput {
  /** 0–1 */
  throttle: number;
  /** 0–1 */
  brake: number;
  /** −1 (höger) … 1 (vänster) */
  steer: number;
  /** Backväxel */
  reverse: boolean;
  /** Hjälpbroms (motorbroms) */
  retarder?: boolean;
}

export interface DriveOutput {
  /** Längsacceleration [m/s²] (positiv = ökar farten framåt) */
  ax: number;
  /** Sidoacceleration [m/s²] (positiv = vänsterkurva) */
  ay: number;
  /** Andel av tippgränsen (|a_y| / gräns), null om okänd */
  rollRatio: number | null;
  /** Bilen glider (greppet räcker inte i kurvan) */
  skidding: boolean;
  /** Vilken axelgrupp som tappar sidogreppet först i kurvan ('understeer' = framaxeln plogar, 'oversteer' = bakvagnen kastar ut) */
  skidMode: 'none' | 'understeer' | 'oversteer';
  /** Drivhjulen spinner (effektkraften överstiger drivaxelns grepp) */
  wheelspin: boolean;
  wheelLift: boolean;
  tipped: boolean;
  /** Osäkrat gods glider i sidled ('left'/'right' = åt vilket håll) eller framåt */
  cargoSlide: 'left' | 'right' | 'forward' | null;
  /** Kurvradie [m] (Infinity rakt fram) */
  radius: number;
  /** Total utnyttjad andel av väglagets friktionscirkel (0 = stilla, 1 = vid gränsen μ·g) */
  gripUsage: number;
  /** true när hjälpbromsen (t.ex. VEB+) aktivt bromsar bilen */
  retarderActive: boolean;
  /** Illustrativ sladd-/understyrningsvinkel [rad] (>0 i vänsterkurva vid understyrning, <0 i vänsterkurva vid överstyrning) */
  slipRad: number;
  /** Dynamisk last på framaxeln [kg], null om frontLoad_kg saknas */
  dynFront_kg: number | null;
  /** Dynamisk last på drivaxeln [kg] */
  dynDrive_kg: number;
  /** Dynamisk last på icke-driven bakaxel (stödaxel) [kg], null om rearNonDrivenLoad_kg saknas */
  dynRearNonDriven_kg: number | null;
  /** Framaxelsidans sidoaccelerationsgräns i steget [m/s²] */
  frontLatLimit_mps2: number;
  /** Bakgruppens sidoaccelerationsgräns i steget [m/s²] */
  rearLatLimit_mps2: number;
}

const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x));

export const forwardVector = (h: number): [number, number] => [-Math.cos(h), Math.sin(h)];

export function stepDrive(s: DriveState, inp: DriveInput, p: DriveCarParams, dt: number): { state: DriveState; out: DriveOutput } {
  const q = DRIVE_TEST;
  const m = p.mass_kg;
  // Ratt: hjulvinkeln följer spelaren med begränsad hastighet
  const target = clamp(inp.steer, -1, 1) * q.maxSteer;
  const steer = s.steer + clamp(target - s.steer, -q.steerRate * dt, q.steerRate * dt);
  // Längsled
  const v = s.v;
  const speed = Math.abs(v);
  const dir = inp.reverse ? -1 : 1;
  const resist = q.crr * m * G + 0.5 * q.rho * q.cd * p.frontArea * v * v;
  const lim = p.mu * G;
  // Sidled vid nuvarande fart: kurvan tar a_y av greppet (högst μ·g, annars sladd)
  const yaw = (vel: number) => (Math.abs(steer) > 1e-6 ? (vel * Math.tan(steer)) / p.wheelbase : 0);
  let skidding = false;
  let ay0 = v * yaw(v);
  if (Math.abs(ay0) > lim && speed > 0.1) {
    ay0 = Math.sign(ay0) * lim;
    skidding = true;
  }
  // Friktionscirkeln: det som blir kvar av greppet får bromsningen
  const availBrakeA = Math.sqrt(Math.max(0, lim * lim - ay0 * ay0));
  const brakeIn = clamp(inp.brake, 0, 1);
  const brakeF = brakeIn * lim * m;
  if (brakeIn > 0 && speed > 0.1 && brakeIn * lim > availBrakeA + 1e-6) skidding = true;
  // Friktionscirkel på drivaxeln. a_y är sidoaccelerationen vid ingången till steget (ay0): den utgående
  // a_y beror på den nya farten och kan inte användas här utan att greppet och kraften blir ett ekvationssystem.
  const latRatio = lim > 1e-9 ? Math.min(1, Math.abs(ay0) / lim) : 0;
  const muEff = p.mu * Math.sqrt(Math.max(0, 1 - latRatio * latRatio));
  // Dynamisk drivaxellast: N = N₀ + k·a_x, med μ_eff i stället för μ. Vid gaspådrag framåt löses
  // a_x = (F − motstånd)/m tillsammans med F = μ_eff·N·g. Vid backning ingen lastöverföring.
  // Hjälpbromsen löses med a_x = −(motstånd + färdbroms + F)/m.
  const kDrive = p.driveLoadPerAx ?? 0;
  const tractionLong = muEff * p.driveLoad_kg * G;
  const cAcc = (muEff * kDrive * G) / m;
  const tractionDrive = dir === 1 ? (cAcc < 0.9 ? Math.max(0, (tractionLong - cAcc * resist) / (1 - cAcc)) : tractionLong) : tractionLong;
  const cBrk = (muEff * kDrive * G) / m;
  const tractionRetarder = Math.abs(1 + cBrk) > 1e-6 ? Math.max(0, (tractionLong - cBrk * (resist + brakeF)) / (1 + cBrk)) : tractionLong;
  const powerForce = (q.eta * p.power_kW * 1000) / Math.max(speed, 1);
  const throttleIn = clamp(inp.throttle, 0, 1);
  const drive = throttleIn * Math.min(powerForce, tractionDrive);
  const wheelspin = throttleIn > 0 && powerForce * throttleIn > tractionDrive + 1e-3;
  // Hjälpbroms: P/v, men bara så mycket drivaxelns grepp tål med lastöverföringen inräknad
  const ebk = p.engineBrake_kW ?? null;
  const retarderF = inp.retarder && ebk !== null && ebk > 0 && v > 0.5 ? Math.min((ebk * 1000) / Math.max(speed, 1), tractionRetarder) : 0;
  const totalBrakeF = Math.min(brakeF + retarderF, availBrakeA * m);
  // Krafter längs färdriktningen: drivkraft åt vald växel, motstånd och broms mot rörelsen
  let nv: number;
  if (speed > 1e-3) {
    nv = v + ((dir * drive - Math.sign(v) * (resist + totalBrakeF)) / m) * dt;
    // Broms och motstånd kan stoppa bilen men inte vända den; bara drivkraften åt rätt håll kan det
    if (Math.sign(nv) !== Math.sign(v) && !(drive > 0 && Math.sign(nv) === dir)) nv = 0;
  } else {
    const net = drive - resist - totalBrakeF;
    nv = net > 0 ? (dir * net * dt) / m : 0;
  }
  nv = clamp(nv, -q.vReverse, q.vMax);
  const ax = (nv - v) / dt;
  // Sidled vid den nya farten: tvågruppers friktionscirkel (framaxel vs. bakgrupp = drivaxel + stödaxel) när både
  // frontLoad_kg och rearNonDrivenLoad_kg är angivna, annars enaxlig framaxelfaktor.
  const dynFront_kg = p.frontLoad_kg !== undefined ? Math.max(0, p.frontLoad_kg + (p.frontLoadPerAx ?? 0) * ax) : null;
  const dynDrive_kg = Math.max(0, p.driveLoad_kg + kDrive * ax);
  const dynRearNonDriven_kg =
    p.rearNonDrivenLoad_kg !== undefined ? Math.max(0, p.rearNonDrivenLoad_kg + (p.rearNonDrivenLoadPerAx ?? 0) * ax) : null;

  let frontLatLimit_mps2 = lim;
  let rearLatLimit_mps2 = lim;
  if (
    dynFront_kg !== null &&
    dynRearNonDriven_kg !== null &&
    p.frontLoad_kg !== undefined &&
    p.rearNonDrivenLoad_kg !== undefined &&
    p.frontLoad_kg + p.driveLoad_kg + p.rearNonDrivenLoad_kg > 1e-6
  ) {
    const nFront0 = p.frontLoad_kg;
    const nRear0 = p.driveLoad_kg + p.rearNonDrivenLoad_kg;
    const nDynTot = dynFront_kg + dynDrive_kg + dynRearNonDriven_kg;
    const appliedServiceBrakeF = Math.max(0, totalBrakeF - retarderF);
    const fxFront = nDynTot > 1e-6 ? appliedServiceBrakeF * (dynFront_kg / nDynTot) : 0;
    const fxTag = nDynTot > 1e-6 ? appliedServiceBrakeF * (dynRearNonDriven_kg / nDynTot) : 0;
    const fxDriveBrk = nDynTot > 1e-6 ? appliedServiceBrakeF * (dynDrive_kg / nDynTot) : 0;
    const fxDrive = dir * drive - (speed > 1e-3 ? Math.sign(v) : 1) * (retarderF + fxDriveBrk);

    const capFront = p.mu * dynFront_kg * G;
    const fyFrontMax = Math.sqrt(Math.max(0, capFront * capFront - Math.min(capFront, Math.abs(fxFront)) ** 2));

    const capDrive = p.mu * dynDrive_kg * G;
    const fyDriveMax = Math.sqrt(Math.max(0, capDrive * capDrive - Math.min(capDrive, Math.abs(fxDrive)) ** 2));

    const capTag = p.mu * dynRearNonDriven_kg * G;
    const fyTagMax = Math.sqrt(Math.max(0, capTag * capTag - Math.min(capTag, Math.abs(fxTag)) ** 2));

    frontLatLimit_mps2 = nFront0 > 1e-6 ? fyFrontMax / nFront0 : lim;
    rearLatLimit_mps2 = nRear0 > 1e-6 ? (fyDriveMax + fyTagMax) / nRear0 : lim;
  } else {
    const frontGripFactor =
      dynFront_kg !== null && p.frontLoad_kg !== undefined && p.frontLoad_kg > 1e-6 && ax > 0
        ? Math.min(1, dynFront_kg / p.frontLoad_kg)
        : 1;
    frontLatLimit_mps2 = lim * frontGripFactor;
    rearLatLimit_mps2 = lim;
  }

  const latLim = Math.min(lim, frontLatLimit_mps2, rearLatLimit_mps2);
  let r = yaw(nv);
  let ay = nv * r;
  let slipRad = 0;
  let skidMode: DriveOutput['skidMode'] = 'none';
  if (Math.abs(ay) > latLim && Math.abs(nv) > 0.1) {
    const excess = Math.abs(ay) - latLim;
    const rearFirst = rearLatLimit_mps2 < frontLatLimit_mps2 - 1e-6;
    skidMode = rearFirst ? 'oversteer' : 'understeer';
    const mag = Math.min(0.28, (excess / Math.max(lim, 1)) * 0.25);
    slipRad = (rearFirst ? -1 : 1) * Math.sign(ay) * mag;
    r = (Math.sign(r) * latLim) / Math.abs(nv);
    ay = nv * r;
    skidding = true;
  } else if (skidding) {
    skidMode = rearLatLimit_mps2 < frontLatLimit_mps2 - 1e-6 ? 'oversteer' : 'understeer';
  }
  const heading = s.heading + r * dt;
  const [fx, fz] = forwardVector((s.heading + heading) / 2);
  const ds = ((v + nv) / 2) * dt;
  const state: DriveState = { x: s.x + fx * ds, z: s.z + fz * ds, heading, v: nv, steer };
  const aTireX =
    Math.abs(v) < 1e-3 && Math.abs(nv) < 1e-3
      ? 0
      : (dir * drive - (speed > 1e-3 ? Math.sign(v) * totalBrakeF : totalBrakeF)) / m;
  const gripUsage = lim > 1e-9 ? Math.hypot(aTireX, ay) / lim : 0;
  const retarderActive = retarderF > 1;
  const aay = Math.abs(ay);
  const baseRoll =
    p.rolloverAy ?? (p.rolloverLeftAy != null && p.rolloverRightAy != null ? Math.min(p.rolloverLeftAy, p.rolloverRightAy) : null);
  const effRoll =
    ay > 1e-9
      ? p.rolloverLeftAy !== undefined
        ? p.rolloverLeftAy
        : p.rolloverAy
      : ay < -1e-9
        ? p.rolloverRightAy !== undefined
          ? p.rolloverRightAy
          : p.rolloverAy
        : baseRoll;
  const rollRatio = effRoll ? aay / effRoll : null;
  const tipped = effRoll !== null && aay >= effRoll;
  const wheelLift = p.wheelLiftAy !== null && aay >= p.wheelLiftAy;
  // Gods: i en vänsterkurva (a_y > 0) verkar tröghetskraften åt höger; i en högerkurva (a_y < 0) åt vänster
  const effCargoAy =
    ay > 1e-9
      ? p.cargoRightAy !== undefined
        ? p.cargoRightAy
        : p.cargoAy
      : ay < -1e-9
        ? p.cargoLeftAy !== undefined
          ? p.cargoLeftAy
          : p.cargoAy
        : p.cargoAy;
  let cargoSlide: DriveOutput['cargoSlide'] = null;
  const brakeA = nv > 0 ? Math.max(0, -ax) : 0;
  if (effCargoAy !== null && aay > effCargoAy) {
    cargoSlide = ay > 0 ? 'right' : 'left';
  } else if (p.cargoAx !== null && brakeA > p.cargoAx) {
    cargoSlide = 'forward';
  } else if (
    effCargoAy !== null &&
    p.cargoAx !== null &&
    effCargoAy > 1e-9 &&
    p.cargoAx > 1e-9 &&
    aay > 0 &&
    brakeA > 0
  ) {
    // Friktionsellips vid samtidig kurva och inbromsning: (|a_y|/gräns_y)² + (a_broms/gräns_x)² > 1
    const ry = aay / effCargoAy;
    const rx = brakeA / p.cargoAx;
    if (ry * ry + rx * rx > 1) {
      cargoSlide = ry >= rx ? (ay > 0 ? 'right' : 'left') : 'forward';
    }
  }
  return {
    state,
    out: {
      ax,
      ay,
      rollRatio,
      skidding,
      skidMode,
      wheelspin,
      wheelLift,
      tipped,
      cargoSlide,
      radius: Math.abs(steer) > 1e-6 ? p.wheelbase / Math.tan(Math.abs(steer)) : Infinity,
      gripUsage,
      retarderActive,
      slipRad,
      dynFront_kg,
      dynDrive_kg,
      dynRearNonDriven_kg,
      frontLatLimit_mps2,
      rearLatLimit_mps2,
    },
  };
}
