/**
 * Provkörning på gården: realtidsfysik för en lastbil som spelaren kör själv.
 *
 * Stöder två nivåer med gemensamt gränssnitt:
 *  1. Grundmodell (utan `chassis`): kvasistatisk längs- och tvågruppers friktionscirkelmodell (för snabba
 *     enhetskontroller mot analytisk handräkning).
 *  2. Full 4-DOF fordonsdynamik (när `chassis` anges från inertia.ts, alltid aktiv i 3D-provkörningen):
 *     - 2-DOF dynamisk sidodynamik (v_y, girhastighet r) med Fiala/tanh-däckkraftskurvor per axel, däckens
 *       lastkänslighet vid sidolastöverföring, boggiskrubbmoment, äkta driftvinkel β och fungerande motstyrning
 *       (countersteer) vid bakvagnssladd. Vid krypfart (< 1,5 m/s) och backning blandas mjukt mot ren Ackermann.
 *     - 1-DOF 2:a ordningens krängningspendel (I_xx·φ̈ + c_φ·φ̇ + k_φ·φ = M·h_s·(a_y·cosφ + g·sinφ) + M_asym + M_imp)
 *       med P-delta-avstyvning, realtids 4/6-hjulslaster (vänster/höger per axel), hjullyft vid N_inre → 0 och
 *       dynamisk tippning vid undanmanöver-översläng (älgtest).
 *     - 1-DOF 2:a ordningens nigningsoscillator (I_yy·θ̈) med bromsdykning, accelerationssättning och guppimpuls.
 *     - 12-stegs automatlåda (I-Shift-modell) med utväxlingar, växlingspaus, motorvarvtal (RPM) och varvtalsberoende
 *       VEB+-motorbroms ur profilens `engineBrakeCurve`.
 *     - Realtids termisk färdbromsmodell (`brakeTemp_C`) med bromsfading över 320 °C (VEB+ värmer inte färdbromsarna).
 *     - Tvåvägskoppling från `cargoDynamics.ts`: glidande/tippande osäkrat gods förskjuter tyngdpunkten (Δx_G, Δy_G)
 *       och ger väggslagimpulser direkt in i krängning, nigning, hjullaster och tippgräns.
 *
 * Koordinater som i 3D-scenen: X bakåt (bilen står med fronten mot −X), Z åt vänster. Kursvinkeln h = 0 betyder
 * färd mot −X; framåtriktningen är (−cos h, sin h). Positionen avser den effektiva bakaxeln (girningscentrum).
 */
import { axleCorneringStiffness, CHASSIS_MODEL } from './inertia';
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
  /** Hur fort ratten vrids [rad/s hjulvinkel] (servostyrning: ~0,3 s för ±10° undanmanöver) */
  steerRate: 1.05,
  /** Högsta fart framåt [m/s] (90 km/h) och bakåt [m/s] */
  vMax: 25,
  vReverse: 2.5,
  /** Total utväxling per växel 1–12 (I-Shift 12-steg × bakaxel ~2,64, uppskattat typvärde) */
  gearRatios: [39.4, 31.0, 24.1, 18.9, 14.8, 11.7, 9.2, 7.2, 5.6, 4.4, 3.4, 2.64] as readonly number[],
  /** Antagen drivhjulsradie [m] (315/70 R22,5 = 0,506 m) */
  wheelRadius_m: 0.506,
  /** Färdbromsens termiska kapacitet [J/K] (~180 kg skivor/trummor × 460 J/(kg·K), uppskattat) */
  brakeThermalCap_JPerK: 82_800,
  /** Omgivningstemperatur [°C] och fading-tröskel [°C] */
  ambientTemp_C: 20,
  brakeFadeStart_C: 320,
  brakeFadeMax_C: 650,
} as const;

export interface DriveChassisParams {
  /** Avstånd från A1 till TP (a) och från TP till bakre effektiva axel (b) [m] */
  a_m: number;
  b_m: number;
  /** Tröghetsmoment [kg·m²] från inertia.ts */
  izz_kgm2: number;
  ixx_kgm2: number;
  iyy_kgm2: number;
  /** Krängningshävarm h_s = z_G − z_r [m] och tyngdpunktshöjd z_G [m] */
  rollArm_m: number;
  cogHeight_m: number;
  /** Statisk sidoförskjutning y_G [m] (+ = vänster, − = höger) */
  cogY_m: number;
  /** Krängstyvhet k_φ [Nm/rad], främre andel (0–1) och krängningsdämpning c_φ [Nms/rad] */
  rollStiffness_NmPerRad: number;
  frontRollStiffnessShare: number;
  rollDamping_NmsPerRad: number;
  /** Spårvidder [m] */
  frontTrack_m: number;
  rearTrack_m: number;
  /** Dubbelmontage (styr däckens lastkänslighet) */
  frontTwin: boolean;
  driveTwin: boolean;
  tagTwin: boolean;
  /** Medstyrande bakaxel A3? */
  tagSteered: boolean;
  /** Boggiskrubb-viktarm Σ N_i·|x_i − x_piv| [kg·m] (0 vid medstyrande eller 1 bakaxel) */
  scrubArm_kgm: number;
  /** Motorbromskurva (rpm → kW) för varvtalsberoende VEB+ */
  engineBrakeCurve?: { rpm: number; kW: number }[] | null;
}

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
  /** Full 4-DOF chassiparametrar (valfri – när den anges aktiveras dynamiska slipvinklar, krängningspendel, växellåda och bromsvärme) */
  chassis?: DriveChassisParams;
}

export interface DriveState {
  x: number;
  z: number;
  heading: number;
  /** Längsfart [m/s], negativ = backar */
  v: number;
  /** Hjulvinkel [rad], positiv = vänster */
  steer: number;
  /** 4-DOF-tillstånd (initieras automatiskt till 0 / grundvärden om utelämnade) */
  vy?: number;
  yawRate?: number;
  /** Dynamisk krängningsvinkel [rad] (>0 = lutar åt höger i vänsterkurva) */
  roll?: number;
  rollRate?: number;
  /** Dynamisk nigningsvinkel [rad] (>0 = nos dyker vid inbromsning) */
  pitch?: number;
  pitchRate?: number;
  /** Aktuell växel (1–12 framåt, −1 back) och motorvarvtal [rpm] */
  gear?: number;
  rpm?: number;
  shiftTimer?: number;
  /** Färdbromstemperatur [°C] */
  brakeTemp_C?: number;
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
  /** Ackumulerad tyngdpunktsförflyttning från förskjutet osäkrat gods [m] (+x bakåt, +y vänster) */
  cogShiftX_m?: number;
  cogShiftY_m?: number;
  /** Impulser på karossen under detta steg från kolliderande gods eller vägbulor [N·m·s] */
  rollImpulse_Nms?: number;
  pitchImpulse_Nms?: number;
}

export interface LiveAxleWheels {
  /** Vänster resp. höger hjulsidas dynamiska normalkraft [kg] (0 = hjulet har lyft från marken) */
  left_kg: number;
  right_kg: number;
}

export interface DriveOutput {
  /** Längsacceleration [m/s²] (positiv = ökar farten framåt) */
  ax: number;
  /** Sidoacceleration [m/s²] (positiv = vänsterkurva) */
  ay: number;
  /** Andel av tippgränsen (0–1+), null om okänd */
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
  /** Sladd-/driftvinkel [rad] (>0 i vänsterkurva vid understyrning, <0 i vänsterkurva vid överstyrning) */
  slipRad: number;
  /** Verklig driftvinkel β = atan2(v_y, v_x) [rad] */
  betaRad: number;
  /** Dynamisk krängningsvinkel [rad] (>0 = lutar åt höger) och nigning [rad] (>0 = nos dyker) */
  rollRad: number;
  pitchRad: number;
  /** Dynamisk last på framaxeln [kg], null om frontLoad_kg saknas */
  dynFront_kg: number | null;
  /** Dynamisk last på drivaxeln [kg] */
  dynDrive_kg: number;
  /** Dynamisk last på icke-driven bakaxel (stödaxel) [kg], null om rearNonDrivenLoad_kg saknas */
  dynRearNonDriven_kg: number | null;
  /** Dynamiska vänster-/högerhjulslaster per axelgrupp [kg] (för 4/6-hjuls telemetri och hjullyft) */
  wheelLoads: {
    front: LiveAxleWheels;
    drive: LiveAxleWheels;
    tag: LiveAxleWheels | null;
  };
  /** Framaxelsidans sidoaccelerationsgräns i steget [m/s²] */
  frontLatLimit_mps2: number;
  /** Bakgruppens sidoaccelerationsgräns i steget [m/s²] */
  rearLatLimit_mps2: number;
  /** Aktuell växel (1–12 eller −1 för back) och motorvarvtal [rpm] */
  gear: number;
  rpm: number;
  /** Färdbromsens temperatur [°C] och kvarvarande bromsverkan (1,0 = kall, 0,55 = kraftig fading) */
  brakeTemp_C: number;
  brakeFade: number;
}

const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x));

export const forwardVector = (h: number): [number, number] => [-Math.cos(h), Math.sin(h)];

/** Beräkna bromsfading-faktor (1,0 under 320 °C, linjärt ned till 0,55 vid 650 °C). */
export function brakeFadeFactor(temp_C: number): number {
  const { brakeFadeStart_C: lo, brakeFadeMax_C: hi } = DRIVE_TEST;
  if (temp_C <= lo) return 1;
  if (temp_C >= hi) return 0.55;
  return 1 - 0.45 * ((temp_C - lo) / (hi - lo));
}

/** Interpolera VEB+-effekt [kW] ur motorbromskurvan vid givet motorvarvtal. */
function retarderPowerAtRpm(base_kW: number | null | undefined, curve: { rpm: number; kW: number }[] | null | undefined, rpm: number): number {
  if (base_kW == null || base_kW <= 0) return 0;
  if (!curve || curve.length === 0) {
    // Typisk varvtalsskalning när bara märkeffekt finns: full effekt från 2 100 varv, svagare på låga varv
    return base_kW * clamp((rpm - 700) / 1400, 0.35, 1.05);
  }
  const sorted = [...curve].sort((a, b) => a.rpm - b.rpm);
  const lo = sorted[0]!;
  const hi = sorted[sorted.length - 1]!;
  if (rpm <= lo.rpm) {
    const f = clamp((rpm - 700) / Math.max(200, lo.rpm - 700), 0.35, 1);
    return lo.kW * f;
  }
  if (rpm >= hi.rpm) return hi.kW;
  for (let i = 0; i < sorted.length - 1; i++) {
    const a = sorted[i]!;
    const b = sorted[i + 1]!;
    if (rpm >= a.rpm && rpm <= b.rpm) {
      const t = (rpm - a.rpm) / Math.max(1, b.rpm - a.rpm);
      return a.kW * (1 - t) + b.kW * t;
    }
  }
  return base_kW;
}

/** Uppdatera 12-stegs automatlåda (I-Shift-modell) givet fart, gas och VEB+. */
function stepGearbox(
  prevGear: number,
  prevShiftTimer: number,
  v: number,
  throttle: number,
  retarder: boolean,
  reverse: boolean,
  dt: number,
): { gear: number; rpm: number; shiftTimer: number; torqueCut: number } {
  const spd = Math.abs(v);
  if (reverse) {
    const rpm = 650 + Math.min(1, spd / DRIVE_TEST.vReverse) * 850 + throttle * 150;
    return { gear: -1, rpm, shiftTimer: 0, torqueCut: 1 };
  }
  const ratios = DRIVE_TEST.gearRatios;
  let gear = clamp(Math.round(prevGear >= 1 ? prevGear : 1), 1, ratios.length);
  let shiftTimer = Math.max(0, prevShiftTimer - dt);
  const wheelRpm = (spd / (2 * Math.PI * DRIVE_TEST.wheelRadius_m)) * 60;
  let rpm = Math.max(650, wheelRpm * ratios[gear - 1]!);

  if (shiftTimer <= 0) {
    if (retarder && spd > 2) {
      // I-Shift Brake Program: växlar ned för högt motorvarvtal (~2 100–2 300 rpm) för stark VEB+
      if (gear > 1 && wheelRpm * ratios[gear - 2]! <= 2320 && rpm < 1850) {
        gear -= 1;
        shiftTimer = 0.16;
      } else if (gear < ratios.length && rpm > 2380) {
        gear += 1;
        shiftTimer = 0.14;
      }
    } else {
      const upRpm = throttle > 0.5 ? 1720 : 1380;
      const downRpm = throttle > 0.5 ? 1020 : 880;
      if (gear < ratios.length && rpm > upRpm) {
        gear += 1;
        shiftTimer = 0.22;
      } else if (gear > 1 && (spd < 0.8 || (rpm < downRpm && wheelRpm * ratios[gear - 2]! < 1680))) {
        gear = spd < 0.8 ? 1 : gear - 1;
        shiftTimer = spd < 0.8 ? 0 : 0.18;
      }
    }
  }
  rpm = clamp(Math.max(650, wheelRpm * ratios[gear - 1]!) + (spd < 1.2 ? throttle * 260 : 0), 650, 2450);
  const torqueCut = shiftTimer > 0 && !retarder ? 0.2 : 1;
  return { gear, rpm, shiftTimer, torqueCut };
}

/** Skala axelns sidogrepp med hänsyn till däckens lastkänslighet vid ojämn hjullast vänster/höger. */
function loadTransferGripFactor(left_kg: number, right_kg: number): number {
  const sum = left_kg + right_kg;
  if (sum <= 1e-6) return 0;
  const asym = Math.abs(right_kg - left_kg) / sum; // 0 = helt jämnt, 1 = ett hjul har lyft (100 % på ytterhjulet)
  return Math.max(0.76, 1 - 0.18 * asym * asym);
}

export function stepDrive(s: DriveState, inp: DriveInput, p: DriveCarParams, dt: number): { state: DriveState; out: DriveOutput } {
  const q = DRIVE_TEST;
  const m = p.mass_kg;
  const ch = p.chassis;

  // Ratt: hjulvinkeln följer spelaren med begränsad hastighet
  const target = clamp(inp.steer, -1, 1) * q.maxSteer;
  const steer = s.steer + clamp(target - s.steer, -q.steerRate * dt, q.steerRate * dt);

  const v = s.v;
  const speed = Math.abs(v);
  const dir = inp.reverse ? -1 : 1;
  const throttleIn = clamp(inp.throttle, 0, 1);
  const brakeIn = clamp(inp.brake, 0, 1);
  const resist = q.crr * m * G + 0.5 * q.rho * q.cd * p.frontArea * v * v;
  const lim = p.mu * G;

  // Växellåda + termisk broms (aktiv i 4-DOF-läget; utan `chassis` behålls exakt enkel modell)
  const prevTemp = s.brakeTemp_C ?? 40;
  const fade = ch ? brakeFadeFactor(prevTemp) : 1;
  const gb = ch
    ? stepGearbox(s.gear ?? 1, s.shiftTimer ?? 0, v, throttleIn, !!inp.retarder, inp.reverse, dt)
    : { gear: inp.reverse ? -1 : 1, rpm: 650 + Math.min(1, speed / 25) * 1100, shiftTimer: 0, torqueCut: 1 };

  // Eventuell tyngdpunktsförskjutning från glidande osäkrat gods (påverkar statiska axellaster i realtid)
  const cogShiftX = inp.cogShiftX_m ?? 0;
  const cogShiftY = inp.cogShiftY_m ?? 0;
  const shiftDeltaFront = ch ? (-m * cogShiftX) / Math.max(1, p.wheelbase) : 0;
  const baseFront = p.frontLoad_kg !== undefined ? Math.max(0, p.frontLoad_kg + shiftDeltaFront) : undefined;
  const rearTotal0 = p.driveLoad_kg + (p.rearNonDrivenLoad_kg ?? 0);
  const driveShareOfRear = rearTotal0 > 1e-6 ? p.driveLoad_kg / rearTotal0 : 1;
  const baseDrive = Math.max(0, p.driveLoad_kg - shiftDeltaFront * driveShareOfRear);
  const baseTag =
    p.rearNonDrivenLoad_kg !== undefined ? Math.max(0, p.rearNonDrivenLoad_kg - shiftDeltaFront * (1 - driveShareOfRear)) : undefined;

  // Ingående sidoacceleration för driv- och bromsfriktionscirkeln
  const yawKin = (vel: number) => (Math.abs(steer) > 1e-6 ? (vel * Math.tan(steer)) / p.wheelbase : 0);
  let skidding = false;
  let ay0 = ch && speed >= 1.5 ? v * (s.yawRate ?? yawKin(v)) : v * yawKin(v);
  if (Math.abs(ay0) > lim && speed > 0.1) {
    ay0 = Math.sign(ay0) * lim;
    skidding = true;
  }

  // Friktionscirkel för färdbroms + termisk fading (i 4-DOF-läget)
  const availBrakeA = Math.sqrt(Math.max(0, lim * lim - ay0 * ay0));
  const brakeF = brakeIn * fade * lim * m;
  if (brakeIn > 0 && speed > 0.1 && brakeIn * fade * lim > availBrakeA + 1e-6) skidding = true;

  // Friktionscirkel på drivaxeln
  const latRatio = lim > 1e-9 ? Math.min(1, Math.abs(ay0) / lim) : 0;
  const muEff = p.mu * Math.sqrt(Math.max(0, 1 - latRatio * latRatio));
  const kDrive = p.driveLoadPerAx ?? 0;
  const tractionLong = muEff * baseDrive * G;
  const cAcc = (muEff * kDrive * G) / m;
  const tractionDrive = dir === 1 ? (cAcc < 0.9 ? Math.max(0, (tractionLong - cAcc * resist) / (1 - cAcc)) : tractionLong) : tractionLong;
  const cBrk = (muEff * kDrive * G) / m;
  const tractionRetarder = Math.abs(1 + cBrk) > 1e-6 ? Math.max(0, (tractionLong - cBrk * (resist + brakeF)) / (1 + cBrk)) : tractionLong;

  // Motorns dragkraft: i 4-DOF används både effektkurva och växlingspaus (och toppvridmomenttak på 1:an)
  const rawPowerForce = (q.eta * p.power_kW * 1000) / Math.max(speed, 1);
  const powerForce = ch ? Math.min(rawPowerForce, (2500 * q.eta * q.gearRatios[Math.max(0, gb.gear - 1)]!) / q.wheelRadius_m) * gb.torqueCut : rawPowerForce;
  const drive = throttleIn * Math.min(powerForce, tractionDrive);
  const wheelspin = throttleIn > 0 && powerForce * throttleIn > tractionDrive + 1e-3;

  // Hjälpbroms (VEB+): varvtalsberoende i 4-DOF, annars fast engineBrake_kW
  const ebk = ch ? retarderPowerAtRpm(p.engineBrake_kW, ch.engineBrakeCurve, gb.rpm) : (p.engineBrake_kW ?? 0);
  const retarderF = inp.retarder && ebk > 0 && v > 0.5 ? Math.min((ebk * 1000) / Math.max(speed, 1), tractionRetarder) : 0;
  const totalBrakeF = Math.min(brakeF + retarderF, availBrakeA * m);
  const appliedServiceBrakeF = Math.max(0, totalBrakeF - retarderF);

  // Uppdatera bromstemperatur (bara färdbromsen värmer skivor/trummor – VEB+ avlastar termiskt!)
  let brakeTemp_C = prevTemp;
  if (ch) {
    const heatW = appliedServiceBrakeF * speed;
    const coolW = (45 + 14 * speed) * (prevTemp - q.ambientTemp_C);
    brakeTemp_C = clamp(prevTemp + ((heatW - coolW) / q.brakeThermalCap_JPerK) * dt, q.ambientTemp_C, 800);
  }

  // Integrera längsfart
  let nv: number;
  if (speed > 1e-3) {
    nv = v + ((dir * drive - Math.sign(v) * (resist + totalBrakeF)) / m) * dt;
    if (Math.sign(nv) !== Math.sign(v) && !(drive > 0 && Math.sign(nv) === dir)) nv = 0;
  } else {
    const net = drive - resist - totalBrakeF;
    nv = net > 0 ? (dir * net * dt) / m : 0;
  }
  nv = clamp(nv, -q.vReverse, q.vMax);
  const ax = (nv - v) / dt;

  // Dynamiska axellaster ur längsaccelerationen
  const dynFront_kg = baseFront !== undefined ? Math.max(0, baseFront + (p.frontLoadPerAx ?? 0) * ax) : null;
  const dynDrive_kg = Math.max(0, baseDrive + kDrive * ax);
  const dynRearNonDriven_kg = baseTag !== undefined ? Math.max(0, baseTag + (p.rearNonDrivenLoadPerAx ?? 0) * ax) : null;

  // ==================== GREN A: FULL 4-DOF CHASSI- & DÄCKDYNAMIK ====================
  if (ch) {
    const nFront = dynFront_kg ?? m * (ch.b_m / Math.max(1, p.wheelbase));
    const nDrive = dynDrive_kg;
    const nTag = dynRearNonDriven_kg ?? 0;
    const nDynTot = Math.max(1, nFront + nDrive + nTag);

    const aEff = clamp(ch.a_m + cogShiftX, 0.4, p.wheelbase - 0.4);
    const bEff = Math.max(0.4, p.wheelbase - aEff);
    const cogYEff = ch.cogY_m + cogShiftY;

    // Längskrafter per axel (för däckens friktionsellips)
    const fxFront = appliedServiceBrakeF * (nFront / nDynTot);
    const fxTag = appliedServiceBrakeF * (nTag / nDynTot);
    const fxDriveBrk = appliedServiceBrakeF * (nDrive / nDynTot);
    const fxDrive = dir * drive - (speed > 1e-3 ? Math.sign(v) : 1) * (retarderF + fxDriveBrk);

    // Nuvarande krängningstillstånd och hjullaster (för däckens lastkänslighet)
    let roll = s.roll ?? 0;
    let rollRate = s.rollRate ?? 0;
    let pitch = s.pitch ?? 0;
    let pitchRate = s.pitchRate ?? 0;
    let vy = s.vy ?? 0;
    let r = s.yawRate ?? 0;

    // Lägg på externa impulser (från kolliderande osäkrat gods eller farthinder)
    if (inp.rollImpulse_Nms) rollRate += inp.rollImpulse_Nms / Math.max(500, ch.ixx_kgm2);
    if (inp.pitchImpulse_Nms) pitchRate += inp.pitchImpulse_Nms / Math.max(1000, ch.iyy_kgm2);

    const computeWheelLoads = (phi: number, phiDot: number, ayCur: number) => {
      const mSusp = ch.rollStiffness_NmPerRad * phi + ch.rollDamping_NmsPerRad * phiDot;
      const mUnsprung = m * ayCur * Math.max(0, ch.cogHeight_m - ch.rollArm_m);
      const mFront = mSusp * ch.frontRollStiffnessShare + mUnsprung * (nFront / nDynTot);
      const mRearTot = mSusp * (1 - ch.frontRollStiffnessShare) + mUnsprung * ((nDrive + nTag) / nDynTot);
      const rearTagShare = nTag > 1 ? CHASSIS_MODEL.rollStiffness_NmPerRad.tag / (CHASSIS_MODEL.rollStiffness_NmPerRad.drive + CHASSIS_MODEL.rollStiffness_NmPerRad.tag) : 0;
      const mDrive = mRearTot * (1 - rearTagShare);
      const mTag = mRearTot * rearTagShare;

      const split = (n: number, momentNm: number, track: number): { rawLeft: number; rawRight: number; left_kg: number; right_kg: number } => {
        const dN = momentNm / Math.max(0.5, G * track);
        const rawLeft = n / 2 - dN;
        const rawRight = n / 2 + dN;
        return { rawLeft, rawRight, left_kg: Math.max(0, rawLeft), right_kg: Math.max(0, rawRight) };
      };
      const fl = split(nFront, mFront, ch.frontTrack_m);
      const dr = split(nDrive, mDrive, ch.rearTrack_m);
      const tg = nTag > 1 ? split(nTag, mTag, ch.frontTrack_m) : null;
      const mRestore = (nFront * ch.frontTrack_m + nDrive * ch.rearTrack_m + nTag * ch.frontTrack_m) * (G / 2);
      const mOverturn = Math.abs(mSusp + mUnsprung);
      const anyLift = fl.rawLeft <= 0 || fl.rawRight <= 0 || dr.rawLeft <= 0 || dr.rawRight <= 0 || (tg !== null && (tg.rawLeft <= 0 || tg.rawRight <= 0));
      return { fl, dr, tg, mRestore, mOverturn, anyLift };
    };

    let ay = 0;
    let frontLatLimit_mps2 = lim;
    let rearLatLimit_mps2 = lim;
    let skidMode: DriveOutput['skidMode'] = 'none';

    const wl0 = computeWheelLoads(roll, rollRate, ay0);

    // 2-DOF dynamisk sidodynamik för körfart framåt ≥ 1,5 m/s; mjuk övergång till ren kinematik vid krypfart/backning
    if (nv >= 1.5) {
      const subSteps = 2;
      const h = dt / subSteps;
      let lastSatF = 0;
      let lastSatR = 0;

      const gFront = loadTransferGripFactor(wl0.fl.left_kg, wl0.fl.right_kg);
      const gDrive = loadTransferGripFactor(wl0.dr.left_kg, wl0.dr.right_kg);
      const gTag = wl0.tg ? loadTransferGripFactor(wl0.tg.left_kg, wl0.tg.right_kg) : 1;

      const capF = p.mu * gFront * nFront * G;
      const fyFMax = Math.sqrt(Math.max(0, capF * capF - Math.min(capF, Math.abs(fxFront)) ** 2));
      const capD = p.mu * gDrive * nDrive * G;
      const fyDMax = Math.sqrt(Math.max(0, capD * capD - Math.min(capD, Math.abs(fxDrive)) ** 2));
      const capT = p.mu * gTag * nTag * G;
      const fyTMax = Math.sqrt(Math.max(0, capT * capT - Math.min(capT, Math.abs(fxTag)) ** 2));
      const fyRMax = fyDMax + fyTMax;

      const caFront = axleCorneringStiffness(nFront, ch.frontTwin) * gFront;
      const caRear = axleCorneringStiffness(nDrive, ch.driveTwin) * gDrive + (nTag > 1 ? axleCorneringStiffness(nTag, ch.tagTwin) * gTag : 0);

      // Medstyrande stödaxel hjälper i låg fart (< 40 km/h) och låser mjukt i rakt läge vid landsvägsfart
      const tagSteerFade = ch.tagSteered && nTag > 1 ? clamp(1 - (nv - 5) / 7, 0, 1) : 0;
      const rearSteerEff = -steer * 0.14 * tagSteerFade * (nTag / Math.max(1, nDrive + nTag));

      const nFront0 = baseFront ?? nFront;
      const nRear0 = Math.max(1, baseDrive + (baseTag ?? 0));
      frontLatLimit_mps2 = nFront0 > 1e-6 ? fyFMax / nFront0 : lim;
      rearLatLimit_mps2 = nRear0 > 1e-6 ? fyRMax / nRear0 : lim;

      for (let k = 0; k < subSteps; k++) {
        const vx = Math.max(1.5, nv);
        const alphaF = steer - Math.atan2(vy + aEff * r, vx);
        const alphaR = rearSteerEff - Math.atan2(vy - bEff * r, vx);

        const fyF = fyFMax > 1 ? fyFMax * Math.tanh((caFront * alphaF) / fyFMax) : 0;
        const fyR = fyRMax > 1 ? fyRMax * Math.tanh((caRear * alphaR) / fyRMax) : 0;

        // Boggiskrubb bromsar girningen om fordonet har ostyrda fleraxlade bakboggier
        const mScrub = ch.scrubArm_kgm > 0 ? -Math.tanh(r * 4) * p.mu * G * ch.scrubArm_kgm : 0;

        const cosD = Math.cos(steer);
        const ayStep = (fyF * cosD + fyR) / m;
        const vyDot = ayStep - vx * r;
        const rDot = (aEff * fyF * cosD - bEff * fyR + mScrub) / Math.max(2000, ch.izz_kgm2);

        vy = clamp(vy + vyDot * h, -12, 12);
        r = clamp(r + rDot * h, -2.5, 2.5);
        ay = ayStep;
        lastSatF = fyFMax > 1 ? Math.abs(fyF) / fyFMax : 0;
        lastSatR = fyRMax > 1 ? Math.abs(fyR) / fyRMax : 0;
      }

      if (lastSatF > 0.88 || lastSatR > 0.88) {
        skidding = true;
        skidMode = lastSatR > lastSatF + 0.03 ? 'oversteer' : 'understeer';
      } else if (skidding) {
        skidMode = rearLatLimit_mps2 < frontLatLimit_mps2 - 1e-6 ? 'oversteer' : 'understeer';
      }
    } else {
      // Krypfart eller backning: ren Ackermann-kinematik utan lågfartssingularitet.
      // (st.x, st.z) är tyngdpunkten (avstånd b framför bakaxeln), så bakaxel utan sidglidning ger vy = b·r.
      r = yawKin(nv);
      ay = nv * r;
      vy = bEff * r;
      frontLatLimit_mps2 = lim;
      rearLatLimit_mps2 = lim;
    }

    // 1-DOF Krängningsoscillator (P-delta + asymmetrisk last + sidoacceleration)
    const mAsym = -m * G * cogYEff; // y > 0 (vänster) → negativt moment → lutar åt vänster (−)
    const mRoll =
      m * ch.rollArm_m * (ay * Math.cos(roll) + G * Math.sin(roll)) +
      mAsym -
      ch.rollStiffness_NmPerRad * roll -
      ch.rollDamping_NmsPerRad * rollRate;
    const rollAcc = mRoll / Math.max(500, ch.ixx_kgm2);
    rollRate = clamp(rollRate + rollAcc * dt, -3.5, 3.5);
    roll = clamp(roll + rollRate * dt, -0.6, 0.6);

    // 1-DOF Nigningsoscillator (bromsdykning, gaslyft, väggsmäll, gupp)
    const mPitch =
      m * ch.cogHeight_m * -ax -
      CHASSIS_MODEL.pitchStiffness_NmPerRad * pitch -
      CHASSIS_MODEL.pitchDamping_NmsPerRad * pitchRate;
    const pitchAcc = mPitch / Math.max(1000, ch.iyy_kgm2);
    pitchRate = clamp(pitchRate + pitchAcc * dt, -2.5, 2.5);
    pitch = clamp(pitch + pitchRate * dt, -0.2, 0.2);

    // Slutliga dynamiska hjullaster och dynamisk tippkontroll
    const wl = computeWheelLoads(roll, rollRate, ay);
    const dynRollRatio = wl.mRestore > 1 ? wl.mOverturn / wl.mRestore : 0;

    // Jämför även mot eventuell konservativ extern/statisk tippgräns (så vi aldrig är mildare)
    const aay = Math.abs(ay);
    const baseRollLim =
      p.rolloverAy ?? (p.rolloverLeftAy != null && p.rolloverRightAy != null ? Math.min(p.rolloverLeftAy, p.rolloverRightAy) : null);
    const effRollLim =
      ay > 1e-9
        ? p.rolloverLeftAy !== undefined
          ? p.rolloverLeftAy
          : p.rolloverAy
        : ay < -1e-9
          ? p.rolloverRightAy !== undefined
            ? p.rolloverRightAy
            : p.rolloverAy
          : baseRollLim;
    const staticRollRatio = effRollLim ? aay / effRollLim : null;
    const rollRatio = staticRollRatio !== null ? Math.max(dynRollRatio, staticRollRatio) : dynRollRatio;
    const wheelLift = wl.anyLift || (p.wheelLiftAy !== null && aay >= p.wheelLiftAy);
    const tipped = rollRatio >= 1.0 || Math.abs(roll) >= 0.36;

    // Integrera läge i världskoordinater (inklusive verklig sidohastighet vy!)
    const heading = s.heading + r * dt;
    const hMid = (s.heading + heading) / 2;
    const [fx, fz] = forwardVector(hMid);
    // Vänster-vektor (vinkelrätt mot framåtriktningen (−cos h, sin h) åt vänster i XZ-planet är (sin h, cos h))
    const lx = Math.sin(hMid);
    const lz = Math.cos(hMid);
    const vxMid = (v + nv) / 2;
    const state: DriveState = {
      x: s.x + (fx * vxMid + lx * vy) * dt,
      z: s.z + (fz * vxMid + lz * vy) * dt,
      heading,
      v: nv,
      steer,
      vy,
      yawRate: r,
      roll,
      rollRate,
      pitch,
      pitchRate,
      gear: gb.gear,
      rpm: gb.rpm,
      shiftTimer: gb.shiftTimer,
      brakeTemp_C,
    };

    const betaRad = Math.abs(nv) > 0.5 ? Math.atan2(vy, Math.abs(nv)) : 0;
    const slipRad = clamp(betaRad, -0.45, 0.45);
    const aTireX =
      Math.abs(v) < 1e-3 && Math.abs(nv) < 1e-3
        ? 0
        : (dir * drive - (speed > 1e-3 ? Math.sign(v) * totalBrakeF : totalBrakeF)) / m;
    const gripUsage = lim > 1e-9 ? Math.hypot(aTireX, ay) / lim : 0;

    // Godskontroll (kvar som backup-flagga även när cargoDynamics körs separat)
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
    if (effCargoAy !== null && aay > effCargoAy) cargoSlide = ay > 0 ? 'right' : 'left';
    else if (p.cargoAx !== null && brakeA > p.cargoAx) cargoSlide = 'forward';
    else if (effCargoAy !== null && p.cargoAx !== null && effCargoAy > 1e-9 && p.cargoAx > 1e-9 && aay > 0 && brakeA > 0) {
      const ry = aay / effCargoAy;
      const rx = brakeA / p.cargoAx;
      if (ry * ry + rx * rx > 1) cargoSlide = ry >= rx ? (ay > 0 ? 'right' : 'left') : 'forward';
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
        radius: Math.abs(r) > 1e-4 ? Math.abs(nv / r) : Math.abs(steer) > 1e-6 ? p.wheelbase / Math.tan(Math.abs(steer)) : Infinity,
        gripUsage,
        retarderActive: retarderF > 1,
        slipRad,
        betaRad,
        rollRad: roll,
        pitchRad: pitch,
        dynFront_kg: nFront,
        dynDrive_kg: nDrive,
        dynRearNonDriven_kg: baseTag !== undefined ? nTag : null,
        wheelLoads: {
          front: { left_kg: wl.fl.left_kg, right_kg: wl.fl.right_kg },
          drive: { left_kg: wl.dr.left_kg, right_kg: wl.dr.right_kg },
          tag: wl.tg ? { left_kg: wl.tg.left_kg, right_kg: wl.tg.right_kg } : null,
        },
        frontLatLimit_mps2,
        rearLatLimit_mps2,
        gear: gb.gear,
        rpm: gb.rpm,
        brakeTemp_C,
        brakeFade: fade,
      },
    };
  }

  // ==================== GREN B: BAKÅTKOMPATIBEL GRUNDMODELL (UTAN `chassis`) ====================
  let frontLatLimit_mps2 = lim;
  let rearLatLimit_mps2 = lim;
  if (
    dynFront_kg !== null &&
    dynRearNonDriven_kg !== null &&
    baseFront !== undefined &&
    baseTag !== undefined &&
    baseFront + baseDrive + baseTag > 1e-6
  ) {
    const nFront0 = baseFront;
    const nRear0 = baseDrive + baseTag;
    const nDynTot = dynFront_kg + dynDrive_kg + dynRearNonDriven_kg;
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
      dynFront_kg !== null && baseFront !== undefined && baseFront > 1e-6 && ax > 0
        ? Math.min(1, dynFront_kg / baseFront)
        : 1;
    frontLatLimit_mps2 = lim * frontGripFactor;
    rearLatLimit_mps2 = lim;
  }

  const latLim = Math.min(lim, frontLatLimit_mps2, rearLatLimit_mps2);
  let r = yawKin(nv);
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
    const ry = aay / effCargoAy;
    const rx = brakeA / p.cargoAx;
    if (ry * ry + rx * rx > 1) {
      cargoSlide = ry >= rx ? (ay > 0 ? 'right' : 'left') : 'forward';
    }
  }
  const fHalf = (dynFront_kg ?? m * 0.35) / 2;
  const dHalf = dynDrive_kg / 2;
  const tHalf = dynRearNonDriven_kg !== null ? dynRearNonDriven_kg / 2 : null;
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
      betaRad: 0,
      rollRad: 0,
      pitchRad: 0,
      dynFront_kg,
      dynDrive_kg,
      dynRearNonDriven_kg,
      wheelLoads: {
        front: { left_kg: fHalf, right_kg: fHalf },
        drive: { left_kg: dHalf, right_kg: dHalf },
        tag: tHalf !== null ? { left_kg: tHalf, right_kg: tHalf } : null,
      },
      frontLatLimit_mps2,
      rearLatLimit_mps2,
      gear: gb.gear,
      rpm: gb.rpm,
      brakeTemp_C,
      brakeFade: 1,
    },
  };
}
