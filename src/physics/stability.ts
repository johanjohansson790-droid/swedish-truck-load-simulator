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

type Opts = Pick<AnalyzeOptions, 'roadClass' | 'lifted'>;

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
