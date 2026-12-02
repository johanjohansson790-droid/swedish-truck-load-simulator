/**
 * Smarta, fysikaliskt förankrade förarkontroller och förarassistenter för tung lastbil och släp.
 *
 * Modulen ligger som ett rent, deterministiskt lager mellan spelarens råinmatning
 * (tangentbord, musstyrning, Web Gamepad / USB-ratt & pedaler, pekskärm) och `stepDrive` / `stepTrailer`:
 *  - Hastighetsadaptiv styrning med Volvo Dynamic Steering (VDS)-karaktär: fullt 40° hjulutslag vid
 *    krypkörning/rondell (< 25 km/h), mjukt hastighetsbegränsat utslag i landsvägsfart (undviker
 *    övermättad "tangentbordssladd" och gör motstyrning i älgtest omedelbar) samt valbar
 *    back-ratthållning i låg fart så man slipper "pump-knacka" under släpbackning.
 *  - Progressiv gas- och bromspedal (S-ramp vid finmanövrering, omedelbar 100 % vid Skift/Mellanslag),
 *    äkta kopplingskryp (Idle Creep ~3,8 km/h med Auto-Hold efter stopp) och automatisk
 *    2,5 s Backstartshjälp (Hill-Hold) i motlut.
 *  - 3-stegs VEB+-rattspak (0 / 1 / 2 / 3) med automatisk bromsblandning vid lätt fotbroms.
 *  - Farthållare & Utförsfarthållare (I-Cruise + Downhill Cruise) som PI-reglerar gasen uppför
 *    och automatiskt kopplar in VEB+ steg 1–3 + mjuk släpsträckning i utförslut.
 *  - Web Gamepad / USB-ratt-tolk (`pollGamepadInput`) och prediktiv 3D-spårprognos (`predictVehicleTrajectory`)
 *    för både ensam bil, centralaxelkärra och 2-leds 24/25,25 m fullsläp (med/utan dollyspärr).
 *
 * OBS: Påverkar uteslutande körsimuleringen – ändrar aldrig fordonsregistrets data eller lagkrav.
 */
import { DRIVE_TEST, forwardVector } from './drive';
import { TRAILER_MODEL, type TrailerKind } from './trailer';

export type VebStage = 0 | 1 | 2 | 3;
export type InputSourceKind = 'keyboard' | 'mouse' | 'gamepad' | 'touch';

export const VEB_STAGE_FRACTIONS: Record<VebStage, number> = {
  0: 0,
  1: 0.35,
  2: 0.7,
  3: 1.0,
};

export interface GamepadFrameInput {
  /** Steglös styrning −1 (höger) … +1 (vänster) */
  steer: number;
  /** Steglös gas 0…1 */
  throttle: number;
  /** Steglös broms 0…1 */
  brake: number;
  /** Om enheten ser ut som en dedikerad USB-ratt (linjär kurva) snarare än handkontroll */
  isWheel: boolean;
  /** Enhetsnamn för HUD-indikator */
  label: string;
  /** Kantdetekterade knapptryck (rising edge sedan förra bildrutan) */
  edges: {
    shiftUp: boolean;
    shiftDown: boolean;
    toggleReverse: boolean;
    cycleVeb: boolean;
    toggleCruise: boolean;
    toggleDollyLock: boolean;
    cycleCam: boolean;
  };
  /** Hållna knappar */
  stretchBrake: boolean;
}

export interface RawDriverInput {
  /** Tangentbordsstyrning: +1 = vänster (A/←), −1 = höger (D/→), 0 = släppt */
  keySteer: number;
  keyThrottle: boolean;
  keyBrake: boolean;
  /** Skift eller Mellanslag: ger omedelbar 100 % broms / full styrrespons (för bromsprov & nödmanöver) */
  panicModifier: boolean;
  /** Aktiv musstyrning (Musratt) och dess normaliserade utslag −1 (höger) … +1 (vänster) */
  mouseSteerActive: boolean;
  mouseSteerNorm: number;
  /** Pekskärm (iPad/mobil): analog rattregel (−1…+1) eller digitala knappar */
  touchSteerAnalog: number | null;
  touchSteerDigital: number;
  touchThrottle: boolean;
  touchBrake: boolean;
  touchRetarderHold: boolean;
  /** Eventuell aktiv handkontroll / USB-ratt */
  gamepad: GamepadFrameInput | null;
  /** Valt steg på VEB+-spaken (0–3) */
  vebStage: VebStage;
  /** Snabbknapp för att centrera ratten direkt (t.ex. i backhållningsläge eller musratt) */
  centerSteerNow?: boolean;
  /** Aktuellt fordons- och vägtillstånd */
  reverse: boolean;
  v_ms: number;
  currentSteer_rad: number;
  wheelbase_m: number;
  gradePct: number;
  steeringFeel_Nm: number;
  springBrakeActive: boolean;
}

export interface DriverAssistConfig {
  /** Håll kvar styrvinkeln mjukt vid släppt tangent under backning i låg fart (< 9 km/h) */
  reverseHoldSteer: boolean;
  /** Kopplingskryp (~3,8 km/h) när bromsen släpps efter igångsättning, med Auto-Hold vid fullt stopp */
  idleCreep: boolean;
  /** Automatisk 2,5 s Backstartshjälp (Hill-Hold) i motlut ≥ 1,8 % */
  hillHold: boolean;
  /** Mjuk fotbroms blandar först in VEB+ för att skona skivbromsarna termiskt */
  autoBrakeBlending: boolean;
  /** Aktiv farthållare + utförsfarthållare (I-Cruise) */
  cruiseEnabled: boolean;
  /** Målfart för farthållare [km/h] (15–90 km/h) */
  cruiseTarget_kmh: number;
}

export interface DriverControlState {
  /** Normaliserad målstyrvinkel −1…+1 (skalas med DRIVE_TEST.maxSteer i stepDrive) */
  steerNorm: number;
  /** Hur länge samma tangentbordsstyrriktning hållits inne [s] */
  keySteerHold_s: number;
  /** Progressiv pedalposition 0…1 */
  throttleRamp: number;
  brakeRamp: number;
  /** Återstående tid för Backstartshjälp (Hill-Hold) [s] */
  hillHoldTimer_s: number;
  /** Hur länge bilen stått helt stilla med nedtryckt broms [s] (aktiverar Auto-Hold efter 0,85 s) */
  stoppedWithBrake_s: number;
  /** Om kopplingskryp är armerat (armeras vid gas eller kort bromssläpp, avväpnas vid spårreset / Auto-Hold) */
  creepArmed: boolean;
  /** Integraltillstånd i farthållarens PI-regulator */
  cruiseIntegral: number;
  /** Om steglös pekskärmsratt hölls aktiv i föregående steg (centrerar direkt vid släpp) */
  wasTouchAnalog?: boolean;
  /** Senast aktiva inmatningskälla */
  activeSource: InputSourceKind;
}

export interface DriverControlOutput {
  /** Färdigbehandlad gas 0…1 till `stepDrive` */
  throttle: number;
  /** Färdigbehandlad färdbroms 0…1 till `stepDrive` */
  brake: number;
  /** Färdigbehandlat styrkommando −1…+1 till `stepDrive` */
  steer: number;
  /** Steglös VEB+-nivå 0…1 (från spaksteg 0–3, bromsblandning eller utförsfarthållare) */
  retarderLevel: number;
  /** Extra mjuk EBS-släpsträckning från utförsfarthållare i brant utförslut 0…1 */
  autoStretchBrake: number;
  /** Om Hill-Hold håller bromsen just nu */
  hillHoldActive: boolean;
  /** Om Auto-Hold / kopplingskryp är aktivt */
  creepActive: boolean;
  /** Om farthållaren bröts av fotbromsen i detta steg (så UI kan slå av cruiseEnabled) */
  cruiseCanceledByBrake: boolean;
  /** Om utförsfarthållaren aktivt motorbromsar i nedförsbacke */
  downhillCruiseBraking: boolean;
  /** Aktuell hastighetsadaptiv maxstyrvinkel [grader] (för telemetri/insyn) */
  maxSteerAuthority_deg: number;
  /** Senast aktiva inmatningskälla */
  activeSource: InputSourceKind;
}

const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x));
const smoothstep = (e0: number, e1: number, x: number) => {
  const t = clamp((x - e0) / Math.max(1e-6, e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
};
const wrapAngle = (a: number) => {
  let r = a;
  while (r > Math.PI) r -= 2 * Math.PI;
  while (r < -Math.PI) r += 2 * Math.PI;
  return r;
};

export function initDriverControlState(armHillHold = false): DriverControlState {
  return {
    steerNorm: 0,
    keySteerHold_s: 0,
    throttleRamp: 0,
    brakeRamp: 0,
    hillHoldTimer_s: armHillHold ? 2.5 : 0,
    stoppedWithBrake_s: 0,
    creepArmed: false,
    cruiseIntegral: 0,
    wasTouchAnalog: false,
    activeSource: 'keyboard',
  };
}

/**
 * Hastighetsadaptiv maxstyrfaktor ∈ [0.20, 1.0] av `DRIVE_TEST.maxSteer` (40°):
 *  - Ger 100 % fullt 40° hjulutslag i kryp-/gårdsfart (≤ ~23 km/h) och god marginal för 24 m-rondell.
 *  - Begränsar mjukt till realistisk tunglastbilskurva (~8°–13,5° i 50–90 km/h) så landsvägskörning
 *    ger kontrollerad sidoacceleration utan våldsamma ryck eller övermättade framhjul.
 */
export function computeSpeedSteerAuthority(speed_ms: number, wheelbase_m: number, panicModifier = false): number {
  const vAbs = Math.abs(speed_ms);
  const L = Math.max(3.2, wheelbase_m);
  const ayComfort = panicModifier ? 8.5 : 6.8;
  const slipMargin_rad = panicModifier ? 0.12 : 0.08;
  const maxRad = clamp(Math.atan((L * ayComfort) / Math.max(0.5, vAbs * vAbs)) + slipMargin_rad, 0.14, DRIVE_TEST.maxSteer);
  return clamp(maxRad / DRIVE_TEST.maxSteer, 0.20, 1.0);
}

/**
 * Stega det smarta förarkontrollagret med tidssteg `dt` [s].
 */
export function stepDriverControls(
  prev: DriverControlState,
  inp: RawDriverInput,
  cfg: DriverAssistConfig,
  dt: number,
): { state: DriverControlState; out: DriverControlOutput } {
  const h = clamp(dt, 0, 0.1);
  const speed = Math.abs(inp.v_ms);
  const speedKmh = speed * 3.6;
  const dir = inp.reverse ? -1 : 1;

  // --- 1. Avgör aktiv inmatningskälla ---
  let activeSource: InputSourceKind = prev.activeSource;
  const gp = inp.gamepad;
  const gpActive =
    gp !== null && (Math.abs(gp.steer) > 0.04 || gp.throttle > 0.03 || gp.brake > 0.03 || gp.stretchBrake);
  const touchActive =
    inp.touchSteerAnalog !== null || inp.touchSteerDigital !== 0 || inp.touchThrottle || inp.touchBrake || inp.touchRetarderHold;
  const kbActive = inp.keySteer !== 0 || inp.keyThrottle || inp.keyBrake;

  if (kbActive) activeSource = 'keyboard';
  else if (touchActive) activeSource = 'touch';
  else if (gpActive) activeSource = 'gamepad';
  else if (inp.mouseSteerActive) activeSource = 'mouse';

  // --- 2. Hastighetsadaptiv styrning (VDS + Back-ratthållning) ---
  const authority = computeSpeedSteerAuthority(speed, inp.wheelbase_m, inp.panicModifier);
  let steerNorm = prev.steerNorm;
  let keySteerHold_s = prev.keySteerHold_s;

  let wasTouchAnalog = Boolean(prev.wasTouchAnalog);
  if (inp.centerSteerNow) {
    steerNorm = 0;
    keySteerHold_s = 0;
    wasTouchAnalog = false;
  } else if (inp.touchSteerAnalog !== null) {
    // Steglös pekskärmsslider skalas mjukt med fartauktoriteten i hög fart
    steerNorm = clamp(inp.touchSteerAnalog, -1, 1) * authority;
    keySteerHold_s = 0;
    wasTouchAnalog = true;
  } else if (wasTouchAnalog && inp.keySteer === 0 && inp.touchSteerDigital === 0) {
    // När pekskärmens rattreglage släpps centrerar hjulen direkt tillsammans med reglageknoppen (fastnar aldrig i back!)
    steerNorm = 0;
    keySteerHold_s = 0;
    wasTouchAnalog = false;
  } else if (gp && inp.keySteer === 0 && inp.touchSteerDigital === 0 && (activeSource === 'gamepad' || Math.abs(gp.steer) > 0.04)) {
    // Hastighetsadaptiv fysisk styrgeometri även för USB-ratt/handkontroll och musratt (full 40° i låg fart, ~9°–10° i motorvägsfart)
    const gpAuth = gp.isWheel ? clamp(authority * 1.15, 0.24, 1.0) : clamp(authority * 1.08, 0.22, 1.0);
    steerNorm = clamp(gp.steer, -1, 1) * gpAuth;
    keySteerHold_s = 0;
  } else if (inp.mouseSteerActive && inp.keySteer === 0 && inp.touchSteerDigital === 0) {
    const msAuth = clamp(authority * 1.08, 0.22, 1.0);
    steerNorm = clamp(inp.mouseSteerNorm, -1, 1) * msAuth;
    keySteerHold_s = 0;
  } else {
    // Digital styrning (tangentbord A/D eller pekskärmsknappar ◀/▶)
    const dig = inp.keySteer !== 0 ? Math.sign(inp.keySteer) : Math.sign(inp.touchSteerDigital);
    if (dig !== 0) {
      const counterSteering = steerNorm * dig < -0.02;
      keySteerHold_s = counterSteering ? 0.12 : Math.min(2.0, keySteerHold_s + h);
      const prog = inp.panicModifier ? 1.0 : 0.28 + 0.72 * smoothstep(0, 0.28, keySteerHold_s);
      const counterBoost = counterSteering ? 1.55 : 1.0;
      const baseRate = 1.05; // normerade enheter/s (begränsas fysikaliskt av DRIVE_TEST.steerRate i stepDrive)
      const targetNorm = dig * authority;
      const maxDelta = baseRate * prog * counterBoost * h;
      steerNorm = clamp(steerNorm + clamp(targetNorm - steerNorm, -maxDelta, maxDelta), -authority, authority);
    } else {
      keySteerHold_s = 0;
      const inReverseLowSpeed = cfg.reverseHoldSteer && inp.reverse && speed < 2.5;
      if (inReverseLowSpeed) {
        // I backstyrningsläge under 9 km/h hålls rattvinkeln lugnt kvar (mycket svag återgång > 5 km/h)
        const gentleReturn = speed > 1.4 ? 0.08 * ((speed - 1.4) / 1.1) : 0;
        if (gentleReturn > 0) {
          const d = gentleReturn * h;
          steerNorm = Math.abs(steerNorm) <= d ? 0 : steerNorm - Math.sign(steerNorm) * d;
        }
      } else {
        // Fysikalisk självcentrering: skalar med rullhastighet och däckets självcentrerande moment
        const feelScale = speed > 2.5 ? clamp(0.38 + 0.62 * (Math.abs(inp.steeringFeel_Nm) / 9.5), 0.32, 1.25) : 0.85;
        const speedScale = 0.55 + 1.05 * clamp(speed / 12, 0, 1);
        const returnRate = 1.35 * feelScale * speedScale;
        const d = returnRate * h;
        steerNorm = Math.abs(steerNorm) <= d ? 0 : steerNorm - Math.sign(steerNorm) * d;
      }
    }
  }

  // --- 3. Progressiva pedaler (Gas & Broms) ---
  let throttleRamp = prev.throttleRamp;
  let brakeRamp = prev.brakeRamp;

  const digThrottle = inp.keyThrottle || inp.touchThrottle;
  const digBrake = inp.keyBrake || inp.touchBrake;

  if (digThrottle) {
    if (inp.panicModifier) {
      throttleRamp = 1;
    } else {
      // Mjuk smygfas 0 → 0,38 under ~0,18 s, därefter snabb ramp till full gas
      const rate = throttleRamp < 0.38 ? 2.1 : 3.6;
      throttleRamp = Math.min(1, throttleRamp + rate * h);
    }
  } else {
    throttleRamp = Math.max(0, throttleRamp - 6.5 * h);
  }

  if (digBrake) {
    if (inp.panicModifier) {
      brakeRamp = 1;
    } else {
      // Mjuk finbromsning i gårdsfart (< 15 km/h), snabbare ramp i landsvägsfart så S ger kort bromssträcka vid nödstopp
      const hwyBrakeBoost = 1 + 2.2 * smoothstep(4.0, 11.0, speed);
      const rate = (brakeRamp < 0.35 ? 1.85 : 4.2) * hwyBrakeBoost;
      brakeRamp = Math.min(1, brakeRamp + rate * h);
    }
  } else {
    brakeRamp = Math.max(0, brakeRamp - 7.5 * h);
  }

  const rawThrottle = clamp(Math.max(throttleRamp, gp ? gp.throttle : 0), 0, 1);
  const rawBrake = clamp(Math.max(brakeRamp, gp ? gp.brake : 0), 0, 1);
  const manualVeb = inp.touchRetarderHold ? 1.0 : VEB_STAGE_FRACTIONS[inp.vebStage];

  // --- 4. Farthållare & Utförsfarthållare (I-Cruise + Downhill Cruise) ---
  let cruiseIntegral = prev.cruiseIntegral;
  let cruiseCanceledByBrake = false;
  let cruiseThrottle = 0;
  let cruiseVebLevel = 0;
  let autoStretchBrake = 0;
  let downhillCruiseBraking = false;

  const cruiseAllowed = cfg.cruiseEnabled && !inp.reverse && !inp.springBrakeActive;
  if (cruiseAllowed && rawBrake > 0.06) {
    cruiseCanceledByBrake = true;
    cruiseIntegral = 0;
  } else if (cruiseAllowed) {
    const targetKmh = clamp(cfg.cruiseTarget_kmh, 15, 90);
    const errKmh = targetKmh - speedKmh;
    if (manualVeb > 0 && rawThrottle < 0.02) {
      // Manuell VEB+-spak eller hållen B-tangent bryter alltid farthållarens gaspådrag direkt!
      cruiseIntegral = 0;
    } else if (errKmh >= -1.0) {
      // PI-gaspådrag i motlut och på plan väg
      cruiseIntegral = clamp(cruiseIntegral + errKmh * 0.035 * h, -0.1, 0.75);
      cruiseThrottle = clamp(errKmh * 0.14 + cruiseIntegral, 0, 1);
    } else {
      // Överfart i nedförsbacke: stryp gasen och blanda in VEB+ steg 1 → 2 → 3 automatiskt!
      cruiseIntegral = Math.max(0, cruiseIntegral - 0.5 * h);
      const overKmh = -errKmh;
      downhillCruiseBraking = true;
      if (overKmh < 2.4) {
        cruiseVebLevel = 0.35;
      } else if (overKmh < 4.2) {
        cruiseVebLevel = 0.70;
      } else {
        cruiseVebLevel = 1.0;
        // Vid kraftig överfart med tungt släp läggs även mjuk EBS-släpsträckning på för att hålla ekipaget rakt
        if (overKmh > 5.8) {
          autoStretchBrake = clamp((overKmh - 5.8) * 0.08, 0, 0.28);
        }
      }
    }
  } else {
    cruiseIntegral = 0;
  }

  // --- 5. Backstartshjälp (Hill-Hold, 2,5 s) & Kopplingskryp (Idle Creep med Auto-Hold) ---
  const opposingGradePct = dir * inp.gradePct;
  let hillHoldTimer_s = prev.hillHoldTimer_s;
  let stoppedWithBrake_s = prev.stoppedWithBrake_s;
  let creepArmed = prev.creepArmed;

  if (speed < 0.08 && rawBrake > 0.15) {
    stoppedWithBrake_s = Math.min(5, stoppedWithBrake_s + h);
    const autoHoldDelay = inp.reverse ? 0.28 : 0.65;
    if (stoppedWithBrake_s >= autoHoldDelay) {
      // Auto-Hold aktiveras snabbt vid kajstopp (0,28 s i back / 0,65 s framåt) så bilen inte kryper in i stoppbalken!
      creepArmed = false;
    }
  } else {
    stoppedWithBrake_s = 0;
  }

  if (rawThrottle > 0.06) {
    creepArmed = true;
  }

  let hillHoldActive = false;
  let hillHoldBrake = 0;
  if (cfg.hillHold && opposingGradePct >= 1.8) {
    if (speed < 0.22 && rawBrake > 0.12) {
      hillHoldTimer_s = 2.5;
    } else if (hillHoldTimer_s > 0) {
      hillHoldTimer_s = Math.max(0, hillHoldTimer_s - h);
      const releaseThrottleThreshold = clamp(opposingGradePct / 22, 0.16, 0.58);
      if (rawThrottle >= releaseThrottleThreshold || speed > 0.65) {
        hillHoldTimer_s = 0;
      } else {
        hillHoldActive = true;
        hillHoldBrake = 0.68;
      }
    }
  } else {
    hillHoldTimer_s = 0;
  }

  // Kopplingskryp (Idle Creep ~3,8 km/h = 1,05 m/s) när kopplingen är armerad och både gas/broms släppts
  let creepThrottle = 0;
  let creepActive = false;
  if (
    cfg.idleCreep &&
    creepArmed &&
    !cruiseAllowed &&
    !hillHoldActive &&
    !inp.springBrakeActive &&
    rawBrake < 0.02 &&
    rawThrottle < 0.02 &&
    manualVeb === 0 &&
    opposingGradePct < 3.5
  ) {
    const creepTarget_ms = 1.05;
    if (speed < creepTarget_ms + 0.15) {
      creepThrottle = clamp((creepTarget_ms - speed) * 0.24 + Math.max(0, opposingGradePct) * 0.03, 0, 0.20);
      creepActive = creepThrottle > 0.005;
    }
  }

  // --- 6. 3-stegs VEB+ & Automatisk bromsblandning (C¹-kontinuerlig utan bromshopp) ---
  let blendedServiceBrake = rawBrake;
  let blendedVeb = Math.max(manualVeb, cruiseVebLevel);
  if (cfg.autoBrakeBlending && !inp.reverse && speed > 3.0 && rawBrake > 0.01 && !inp.panicModifier) {
    // Första delen av bromspedalen nyttjar VEB+ proportionellt så hjulbromsarna hålls svala i utförslut
    const blendVeb = clamp(rawBrake * 2.2, 0, 1.0);
    blendedVeb = Math.max(blendedVeb, blendVeb);
    // Mjuk, stegfri övergång 0,55 → 1,0 mellan 8 % och 32 % pedalväg (inget diskontinuerligt bromshopp!)
    const relief = 0.55 + 0.45 * smoothstep(0.08, 0.32, rawBrake);
    blendedServiceBrake = rawBrake * relief;
  }

  const finalBrake = clamp(Math.max(blendedServiceBrake, hillHoldBrake), 0, 1);
  const finalThrottle = finalBrake > 0.05 && !hillHoldActive ? 0 : clamp(Math.max(rawThrottle, cruiseThrottle, creepThrottle), 0, 1);

  return {
    state: {
      steerNorm,
      keySteerHold_s,
      throttleRamp,
      brakeRamp,
      hillHoldTimer_s,
      stoppedWithBrake_s,
      creepArmed,
      cruiseIntegral,
      wasTouchAnalog,
      activeSource,
    },
    out: {
      throttle: finalThrottle,
      brake: finalBrake,
      steer: steerNorm,
      retarderLevel: finalThrottle > 0.05 ? 0 : blendedVeb,
      autoStretchBrake,
      hillHoldActive,
      creepActive,
      cruiseCanceledByBrake,
      downhillCruiseBraking,
      maxSteerAuthority_deg: (authority * DRIVE_TEST.maxSteer * 180) / Math.PI,
      activeSource,
    },
  };
}

// ============================================================================
// WEB GAMEPAD / USB-RATT & PEDALER (navigator.getGamepads)
// ============================================================================

export interface GamepadEdgeTracker {
  prevButtons: boolean[];
}

export function initGamepadEdgeTracker(): GamepadEdgeTracker {
  return { prevButtons: [] };
}

function applyDeadzoneAndCurve(raw: number, deadzone: number, gamma: number): number {
  const a = Math.abs(raw);
  if (a <= deadzone) return 0;
  const norm = clamp((a - deadzone) / Math.max(1e-6, 1 - deadzone), 0, 1);
  return Math.sign(raw) * Math.pow(norm, gamma);
}

/**
 * Läser av första aktiva Web Gamepad / USB-ratt utan allokeringar om ingen kontroll är ansluten.
 * Vänster på spak/ratt ger raw < 0 i W3C Standard Gamepad → negeras till vår konvention (+1 = vänster).
 */
export function pollGamepadInput(
  tracker: GamepadEdgeTracker,
  gamepadsInput?: readonly (Gamepad | null)[] | null,
): GamepadFrameInput | null {
  let pads: readonly (Gamepad | null)[] | null | undefined = gamepadsInput;
  if (pads === undefined) {
    if (typeof navigator === 'undefined' || typeof navigator.getGamepads !== 'function') return null;
    try {
      pads = navigator.getGamepads();
    } catch {
      return null;
    }
  }
  if (!pads) return null;

  let gp: Gamepad | null = null;
  for (let i = 0; i < pads.length; i++) {
    const cand = pads[i];
    if (cand && cand.connected) {
      gp = cand;
      break;
    }
  }
  if (!gp) {
    tracker.prevButtons.length = 0;
    return null;
  }

  const idLower = (gp.id || '').toLowerCase();
  const isWheel =
    idLower.includes('wheel') ||
    idLower.includes('g29') ||
    idLower.includes('g920') ||
    idLower.includes('g923') ||
    idLower.includes('thrustmaster') ||
    idLower.includes('fanatec') ||
    idLower.includes('moza');

  const rawAxis0 = gp.axes[0] ?? 0;
  const steer = -applyDeadzoneAndCurve(rawAxis0, isWheel ? 0.015 : 0.075, isWheel ? 1.0 : 1.45);

  const btnVal = (idx: number) => gp!.buttons[idx]?.value ?? 0;
  const btnPressed = (idx: number) => Boolean(gp!.buttons[idx]?.pressed || btnVal(idx) > 0.55);

  // Standard Gamepad: buttons[7] = RT/R2 (gas), buttons[6] = LT/L2 (broms).
  // På många USB-rattar ligger gas/broms på axes[2]/axes[5] eller buttons[6]/[7]; vi tar högsta utslaget av standardtriggers.
  let throttle = clamp(btnVal(7), 0, 1);
  let brake = clamp(btnVal(6), 0, 1);
  if (isWheel && throttle < 0.02 && brake < 0.02 && gp.axes.length >= 3) {
    // Kombinerad/separat pedalaxel fallback (viloläge +1, fullt nedtryckt −1 på typiska HID-rattar, endast om rimlig)
    if (gp.axes.length >= 6 && Math.abs(gp.axes[2] ?? 0) <= 1.01 && Math.abs(gp.axes[5] ?? 0) <= 1.01) {
      const aGas = clamp((1 - (gp.axes[2] ?? 1)) * 0.5, 0, 1);
      const aBrk = clamp((1 - (gp.axes[5] ?? 1)) * 0.5, 0, 1);
      if (aGas > 0.04 || aBrk > 0.04) {
        throttle = Math.max(throttle, aGas);
        brake = Math.max(brake, aBrk);
      }
    }
  }

  const nBtns = gp.buttons.length;
  const rising = (idx: number) => {
    const nowP = btnPressed(idx);
    const wasP = tracker.prevButtons[idx] ?? false;
    return nowP && !wasP;
  };

  const edges = {
    shiftDown: rising(4), // LB / L1 / vänster paddel
    shiftUp: rising(5), // RB / R1 / höger paddel
    toggleReverse: rising(3), // Y / Triangle
    cycleVeb: rising(1), // B / Circle
    toggleCruise: rising(12), // D-pad Upp
    toggleDollyLock: rising(2), // X / Square
    cycleCam: rising(8) || rising(9), // View/Back eller Menu
  };

  const stretchBrake = btnPressed(0); // A / Cross

  tracker.prevButtons.length = nBtns;
  for (let i = 0; i < nBtns; i++) {
    tracker.prevButtons[i] = btnPressed(i);
  }

  return {
    steer,
    throttle,
    brake,
    isWheel,
    label: isWheel ? 'USB-ratt' : 'Handkontroll',
    edges,
    stretchBrake,
  };
}

// ============================================================================
// PREDIKTIV 3D-SPÅRPROGNOS FÖR BIL + 1-/2-LEDSSLÄP (SPÅRLINJER PÅ ASFALTEN)
// ============================================================================

export interface TrajectoryPoint {
  x: number;
  z: number;
}

export interface TrajectoryTrailerParams {
  kind: TrailerKind;
  /** Dragkrokens avstånd bakom dragbilens effektiva bakaxel [m] */
  hitchBehindRearAxle_m: number;
  hitchToAxle_m: number;
  dollyHitchToAxle_m?: number;
  turntableToRearAxle_m?: number;
  /** Avstånd från släpets referenspunkt (dragkrok eller vändkrans) till skåpets bakstam [m] */
  rearEndFromPivot_m: number;
  extWidth_m: number;
  dollyHeading_rad: number;
  trailerHeading_rad: number;
  dollyLocked: boolean;
}

export interface TrajectoryInput {
  /** Dragbilens framaxelläge i världen [m] */
  frontAxleX: number;
  frontAxleZ: number;
  heading_rad: number;
  wheelbase_m: number;
  frontOverhang_m: number;
  /** Avstånd från A1 till dragbilens bakstam [m] */
  truckRearEnd_m: number;
  truckWidth_m: number;
  steer_rad: number;
  reverse: boolean;
  trailer?: TrajectoryTrailerParams | null;
  /** Antal steg och steglängd [m] (standard 24 × 0,60 m = 14,4 m) */
  steps?: number;
  stepLength_m?: number;
}

export interface PredictedTrajectory {
  /** Främre yttre hörnsvep (vänster/höger) vid framåtkörning, eller bakre spårkorridor */
  frontLeft: TrajectoryPoint[];
  frontRight: TrajectoryPoint[];
  /** Ekipagets styrda bakände (bilens bakstam vid solo, annars släpets bakstam) – vänster, höger & mittlinje */
  rearLeft: TrajectoryPoint[];
  rearRight: TrajectoryPoint[];
  rearCenter: TrajectoryPoint[];
  /** Om släpet går in i knäckning längs den predikterade banan */
  willJackknife: boolean;
}

/**
 * Integrerar ekipagets kinematik `steps × stepLength_m` framåt eller bakåt med nuvarande rattutslag.
 * Används för att rita ut levande 3D-spårband på asfalten vid både rondellkörning och släpbackning.
 */
export function predictVehicleTrajectory(inp: TrajectoryInput): PredictedTrajectory {
  const steps = inp.steps ?? 24;
  const dsAbs = inp.stepLength_m ?? 0.6;
  const dir = inp.reverse ? -1 : 1;
  const ds = dir * dsAbs;
  const L = Math.max(2.5, inp.wheelbase_m);
  const tanSteer = Math.tan(clamp(inp.steer_rad, -DRIVE_TEST.maxSteer, DRIVE_TEST.maxSteer));

  // Starta i dragbilens effektiva bakaxel (avstånd L bakom A1 längs bilens axel)
  const [fx0, fz0] = forwardVector(inp.heading_rad);
  let rx = inp.frontAxleX - L * fx0;
  let rz = inp.frontAxleZ - L * fz0;
  let th = inp.heading_rad;

  const tr = inp.trailer ?? null;
  let thDolly = tr ? tr.dollyHeading_rad : th;
  let thTrailer = tr ? tr.trailerHeading_rad : th;
  let willJackknife = false;

  const frontLeft: TrajectoryPoint[] = [];
  const frontRight: TrajectoryPoint[] = [];
  const rearLeft: TrajectoryPoint[] = [];
  const rearRight: TrajectoryPoint[] = [];
  const rearCenter: TrajectoryPoint[] = [];

  const halfTruckW = inp.truckWidth_m * 0.5;
  const halfRearW = (tr ? tr.extWidth_m : inp.truckWidth_m) * 0.5;
  const rearOverhangTruck = Math.max(0.5, inp.truckRearEnd_m - L);

  for (let i = 0; i <= steps; i++) {
    const [fx, fz] = forwardVector(th);
    const lx = Math.sin(th);
    const lz = Math.cos(th);

    // Bilens främre hörn (framför A1 med frontOverhang_m)
    const noseX = rx + (L + inp.frontOverhang_m) * fx;
    const noseZ = rz + (L + inp.frontOverhang_m) * fz;
    frontLeft.push({ x: noseX + lx * halfTruckW, z: noseZ + lz * halfTruckW });
    frontRight.push({ x: noseX - lx * halfTruckW, z: noseZ - lz * halfTruckW });

    if (!tr) {
      const tailX = rx - rearOverhangTruck * fx;
      const tailZ = rz - rearOverhangTruck * fz;
      rearCenter.push({ x: tailX, z: tailZ });
      rearLeft.push({ x: tailX + lx * halfRearW, z: tailZ + lz * halfRearW });
      rearRight.push({ x: tailX - lx * halfRearW, z: tailZ - lz * halfRearW });
    } else {
      const hitchX = rx - tr.hitchBehindRearAxle_m * fx;
      const hitchZ = rz - tr.hitchBehindRearAxle_m * fz;
      const [tfx, tfz] = forwardVector(thTrailer);
      const tlx = Math.sin(thTrailer);
      const tlz = Math.cos(thTrailer);

      let pivX = hitchX;
      let pivZ = hitchZ;
      if (tr.kind === 'full_trailer' && tr.dollyHitchToAxle_m !== undefined) {
        const [dfx, dfz] = forwardVector(thDolly);
        pivX = hitchX - tr.dollyHitchToAxle_m * dfx;
        pivZ = hitchZ - tr.dollyHitchToAxle_m * dfz;
      }
      const tailX = pivX - tr.rearEndFromPivot_m * tfx;
      const tailZ = pivZ - tr.rearEndFromPivot_m * tfz;
      rearCenter.push({ x: tailX, z: tailZ });
      rearLeft.push({ x: tailX + tlx * halfRearW, z: tailZ + tlz * halfRearW });
      rearRight.push({ x: tailX - tlx * halfRearW, z: tailZ - tlz * halfRearW });
    }

    if (i === steps) break;

    // Stega kinematik ett litet bågsteg ds (Heun/mittpunkt på dragbilen + exakt ledkinematik)
    const dTh = (ds * tanSteer) / L;
    const thMid = th + 0.5 * dTh;
    const [fxM, fzM] = forwardVector(thMid);
    rx += fxM * ds;
    rz += fzM * ds;
    th = wrapAngle(th + dTh);

    if (tr) {
      const dHitch = tr.hitchBehindRearAxle_m;
      // Dragkrokens lokala hastigheter per båglängd (v_long = 1*dir, v_lat_hitch = −dHitch * (dTh/ds))
      const rPerDs = tanSteer / L; // dθ/ds med tecken via ds nedan
      const vHLong = ds;
      const vHLat = -dHitch * dTh;

      if (tr.kind === 'full_trailer' && tr.dollyHitchToAxle_m !== undefined && tr.turntableToRearAxle_m !== undefined) {
        const ld = Math.max(1.2, tr.dollyHitchToAxle_m);
        const lw = Math.max(2.5, tr.turntableToRearAxle_m);
        const psi2Pre = wrapAngle(thTrailer - thDolly);
        const lockEngaged = tr.dollyLocked && Math.abs(psi2Pre) <= (15 * Math.PI) / 180;
        const lEff = lockEngaged ? (0.48 * ld * ld + 0.52 * (ld + lw) * (ld + lw)) / (0.48 * ld + 0.52 * (ld + lw)) : ld;
        const psi1 = wrapAngle(thDolly - th);
        const vDLong = vHLong * Math.cos(psi1) + vHLat * Math.sin(psi1);
        const vDLat = -vHLong * Math.sin(psi1) + vHLat * Math.cos(psi1);
        const dThDolly = vDLat / lEff;
        thDolly = wrapAngle(thDolly + dThDolly);
        const psi1After = wrapAngle(thDolly - th);
        if (Math.abs(psi1After) >= TRAILER_MODEL.maxArticulation_rad * 0.96) {
          willJackknife = true;
          thDolly = wrapAngle(th + Math.sign(psi1After) * TRAILER_MODEL.maxArticulation_rad * 0.96);
        }

        if (lockEngaged) {
          // Pneumatisk vändkransspärr (≤ 15°, samma gräns som trailer.ts) låser ψ₂ → 0 kring stel ekvivalent axelarm lEff!
          thTrailer = wrapAngle(thDolly + psi2Pre * 0.65);
        } else {
          // Vändkransen sitter i dollyns axelcentrum (vTtLat_dolly = 0 eftersom vDLat − ld·(vDLat/ld) = 0!)
          const psi2 = wrapAngle(thTrailer - thDolly);
          const vTLatTt = -vDLong * Math.sin(psi2);
          const dThTrailer = vTLatTt / lw;
          thTrailer = wrapAngle(thTrailer + dThTrailer);
          const psi2After = wrapAngle(thTrailer - thDolly);
          if (Math.abs(psi2After) >= TRAILER_MODEL.maxArticulation_rad * 0.96) {
            willJackknife = true;
            thTrailer = wrapAngle(thDolly + Math.sign(psi2After) * TRAILER_MODEL.maxArticulation_rad * 0.96);
          }
        }
        void rPerDs;
      } else {
        const lt = Math.max(2.0, tr.hitchToAxle_m);
        const psi1 = wrapAngle(thTrailer - th);
        const vDLat = -vHLong * Math.sin(psi1) + vHLat * Math.cos(psi1);
        const dThTrailer = vDLat / lt;
        thTrailer = wrapAngle(thTrailer + dThTrailer);
        const psi1After = wrapAngle(thTrailer - th);
        if (Math.abs(psi1After) >= TRAILER_MODEL.maxArticulation_rad * 0.96) {
          willJackknife = true;
          thTrailer = wrapAngle(th + Math.sign(psi1After) * TRAILER_MODEL.maxArticulation_rad * 0.96);
        }
        thDolly = thTrailer;
      }
    }
  }

  return {
    frontLeft,
    frontRight,
    rearLeft,
    rearRight,
    rearCenter,
    willJackknife,
  };
}
