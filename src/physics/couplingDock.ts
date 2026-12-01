/**
 * Fysisk till- och frånkoppling av släp vid VBG-dragkopplingen på gården.
 *
 * Ren TypeScript-modul (noll 3D-/UI-beroenden).
 * Beräknar exakt läges- och vinkelavvikelse mellan dragbilens VBG-kopplingsmunstycke och det parkerade släpets
 * dragögla samt avgör när fångsttratten automatiskt slår igen kopplingsbulten (med DUOMATIC-inkoppling).
 */
import { forwardVector } from './drive';
import type { TrailerPresetId, TrailerSpec, TrailerState } from './trailer';

export const VBG_COUPLING_MODEL = {
  /** Fångsttrattens halva sidobredd [m] (±18 cm) */
  maxLatError_m: 0.18,
  /** Längsintervall då dragöglan slår i bulten [m] (−0,12 = något förbi, +0,22 = strax framför) */
  minLongError_m: -0.14,
  maxLongError_m: 0.24,
  /** Högsta tillåtna vinkelskillnad mellan dragbil och släpets dragstång [°] */
  maxAngleError_deg: 24,
  /** Högsta tillåtna backhastighet för ren inkoppling [km/h] */
  maxApproachSpeed_kmh: 5.5,
  /** Avstånd där guidningen/VBG-radarn aktiveras [m] */
  guideRange_m: 12.0,
  source: 'Typmått för VBG 795 / automatisk dragkoppling med fångsttratt (status: estimated)',
} as const;

export interface ParkedTrailer {
  id: Exclude<TrailerPresetId, 'none'>;
  spec: TrailerSpec;
  /** Dragöglans världskoordinater [m] */
  eyeX: number;
  eyeZ: number;
  /** Dragstångens / dollyns kurs [rad] */
  dollyHeading: number;
  /** Skåpets kurs [rad] */
  heading: number;
  /** Vändkransens världsläge (för fullsläp) [m] */
  turntableX?: number;
  turntableZ?: number;
}

export interface CouplingAlignment {
  /** Totalt euklidiskt avstånd mellan VBG-krok och dragögla [m] */
  dist_m: number;
  /** Längdavstånd i dragbilens bakåtriktning (+ = backa närmare, − = kört förbi) [m] */
  longErr_m: number;
  /** Sidoavvikelse i dragbilens koordinater (+ = öglan ligger till vänster, − = till höger) [m] */
  latErr_m: number;
  /** Vinkelavvikelse mellan dragbil och dragstång [°] */
  angleErr_deg: number;
  /** Aktuell fart [km/h] */
  speed_kmh: number;
  /** Ligger dragbilen inom VBG-guidningszonen (< 12 m)? */
  inGuideRange: boolean;
  /** Uppfyller dragbilen alla krav för att VBG-bulten ska slå igen och låsa? */
  canLatch: boolean;
  /** Koncis svensk vägledning för föraren / VBG-kameran */
  hint: string;
}

function wrapAngle(a: number): number {
  let x = a;
  while (x > Math.PI) x -= Math.PI * 2;
  while (x < -Math.PI) x += Math.PI * 2;
  return x;
}

/** Skapa ett parkerat släp (med ansatt parkeringsbroms och nedfällda stödben) från aktivt `TrailerState`. */
export function parkTrailerFromState(
  id: Exclude<TrailerPresetId, 'none'>,
  spec: TrailerSpec,
  st: TrailerState,
): ParkedTrailer {
  return {
    id,
    spec,
    eyeX: st.hitchX,
    eyeZ: st.hitchZ,
    dollyHeading: st.dollyHeading ?? st.heading,
    heading: st.heading,
    turntableX: st.turntableX,
    turntableZ: st.turntableZ,
  };
}

/**
 * Beräkna exakt inriktning mellan dragbilens VBG-krok (`hitchX, hitchZ, truckHeading`) och ett parkerat släp.
 * Fordonets framåtriktning är `forwardVector(truckHeading) = (-cos h, sin h)`, så bakåt mot släpet är `(+cos h, -sin h)`
 * och vänster är `(+sin h, +cos h)`.
 */
export function evaluateCouplingAlignment(
  hitchX: number,
  hitchZ: number,
  truckHeading: number,
  truckSpeed_ms: number,
  parked: ParkedTrailer,
): CouplingAlignment {
  const [fx, fz] = forwardVector(truckHeading);
  // Bakåtvektor = -f, vänstervektor = (sin h, cos h)
  const bx = -fx;
  const bz = -fz;
  const lx = Math.sin(truckHeading);
  const lz = Math.cos(truckHeading);

  const dx = parked.eyeX - hitchX;
  const dz = parked.eyeZ - hitchZ;
  const dist_m = Math.hypot(dx, dz);
  const longErr_m = dx * bx + dz * bz;
  const latErr_m = dx * lx + dz * lz;
  const angleErr_deg = Math.abs((wrapAngle(parked.dollyHeading - truckHeading) * 180) / Math.PI);
  const speed_kmh = Math.abs(truckSpeed_ms) * 3.6;

  const m = VBG_COUPLING_MODEL;
  const inGuideRange = dist_m <= m.guideRange_m;
  const inFunnel =
    longErr_m >= m.minLongError_m &&
    longErr_m <= m.maxLongError_m &&
    Math.abs(latErr_m) <= m.maxLatError_m &&
    angleErr_deg <= m.maxAngleError_deg;
  const canLatch = inFunnel && speed_kmh <= m.maxApproachSpeed_kmh;

  let hint: string;
  if (canLatch) {
    hint = 'I VBG-tratten – tryck T (eller rulla sakta in) för att låsa!';
  } else if (inFunnel && speed_kmh > m.maxApproachSpeed_kmh) {
    hint = `För hög fart (${speed_kmh.toFixed(0)} km/h) – sakta ned under 5 km/h!`;
  } else if (longErr_m < m.minLongError_m) {
    hint = `Kört ${Math.round(Math.abs(longErr_m) * 100)} cm för långt – dra framåt.`;
  } else {
    const cmLat = Math.round(Math.abs(latErr_m) * 100);
    const side = cmLat < 4 ? 'rakt i linje' : latErr_m > 0 ? `${cmLat} cm åt vänster` : `${cmLat} cm åt höger`;
    const ang = angleErr_deg > m.maxAngleError_deg ? ` · vinkel ${Math.round(angleErr_deg)}°` : '';
    hint = `Backa ${longErr_m.toFixed(2).replace('.', ',')} m · ${side}${ang}`;
  }

  return {
    dist_m,
    longErr_m,
    latErr_m,
    angleErr_deg,
    speed_kmh,
    inGuideRange,
    canLatch,
    hint,
  };
}
