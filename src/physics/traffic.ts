/**
 * Deterministisk IDM AI-trafik (Intelligent Driver Model) längs ruttens körfält.
 *
 * Ren TypeScript-modul utan Three.js- eller React-beroenden:
 *  - Medtrafik i höger körfält (s ökar, +laneOffset) och mötande trafik i vänster körfält (s minskar, −laneOffset).
 *  - IDM-acceleration (Treiber et al., 2000) anpassar farten efter både framförvarande AI-fordon,
 *    vägsträckans hastighetsgräns och spelarens lastbil/34,5 m-fordonståg.
 *  - Bromsljus tänds automatiskt vid retardation < −0,6 m/s².
 *  - Orienterad kollisionskontroll mot spelarens ekipage (dragbil + ev. släp/HCT-enheter).
 */
import { routeWorldPoint, sampleRouteAt, type RouteDefinition } from '../game/route';

export type TrafficDensity = 'none' | 'normal' | 'dense';
export type AiVehicleKind = 'car' | 'van' | 'truck';

export interface AiVehicle {
  id: string;
  kind: AiVehicleKind;
  label: string;
  /** +1 = medtrafik (s ökar, höger fil), −1 = mötande trafik (s minskar, vänster fil) */
  direction: 1 | -1;
  /** Båglängdsposition längs rutten [m] */
  s: number;
  /** Sidoförskjutning från mittlinjen [m] */
  lateralOffset_m: number;
  /** Fart framåt i egen körriktning [m/s] */
  speed_ms: number;
  /** Önskad maxfart som kvot av skyltad hastighetsgräns (t.ex. 0,92–1,03) */
  speedFactor: number;
  /** Nuvarande acceleration [m/s²] */
  accel_ms2: number;
  /** Längd [m], bredd [m], höjd [m] */
  length_m: number;
  width_m: number;
  height_m: number;
  /** Färgkod (hex) för 3D-instansiering */
  colorHex: number;
  /** Bromsljus aktiva */
  brakeLights: boolean;
  /** Världskoordinater (uppdateras varje steg) */
  x: number;
  y: number;
  z: number;
  /** Kurs [rad] enligt DriveState-konventionen */
  heading: number;
  /** G2: Verklig backlutning i fordonets körriktning [rad] (+ uppför, − utför) */
  pitchRad: number;
}

export interface TrafficPlayerObstacle {
  /** Spelarens främre position längs rutten [m] */
  sFront: number;
  /** Spelarens bakre ände längs rutten [m] (t.ex. sFront − 34,5 m för A-dubbel) */
  sRear: number;
  /** Spelarens sidoförskjutning [m] (+ höger, − vänster) */
  lateralOffset_m: number;
  /** Spelarens nuvarande fart längs rutten [m/s] */
  speed_ms: number;
  /** Spelarens aktiva världspunkter för kollisionskontroll (dragbil + ev. släpcenter) */
  worldBoxes: readonly { x: number; z: number; halfLen: number; halfWid: number; heading: number }[];
}

export interface TrafficCollision {
  vehicleId: string;
  label: string;
  relativeSpeed_kmh: number;
}

export interface TrafficState {
  density: TrafficDensity;
  vehicles: AiVehicle[];
  collisionCooldown_s: number;
}

const ARCHETYPES: Record<AiVehicleKind, { length_m: number; width_m: number; height_m: number; maxAccel: number; comfDecel: number; colors: number[]; name: string }> = {
  car: { length_m: 4.55, width_m: 1.84, height_m: 1.48, maxAccel: 2.1, comfDecel: 2.4, colors: [0x2a4d69, 0x7b2d26, 0x3f6250, 0xd8dce3, 0x454b54, 0xc79232], name: 'Personbil' },
  van: { length_m: 5.8, width_m: 2.04, height_m: 2.45, maxAccel: 1.5, comfDecel: 2.0, colors: [0xe6eaef, 0x2f5482, 0xc84b31], name: 'Skåpbil' },
  truck: { length_m: 10.4, width_m: 2.55, height_m: 3.7, maxAccel: 0.9, comfDecel: 1.6, colors: [0x1f3a5c, 0x8b2c2c, 0x2d5a3c], name: 'Mötande lastbil' },
};

/** Skapa deterministiskt starttillstånd för AI-trafiken längs rutten. */
export function initTrafficState(route: RouteDefinition, density: TrafficDensity): TrafficState {
  if (density === 'none') {
    return { density, vehicles: [], collisionCooldown_s: 0 };
  }
  const perLane = density === 'dense' ? 7 : 4;
  const vehicles: AiVehicle[] = [];
  const total = route.totalLength_m;

  for (let laneIdx = 0; laneIdx < 2; laneIdx++) {
    const dir: 1 | -1 = laneIdx === 0 ? 1 : -1;
    const lat = dir * route.laneOffset_m;
    for (let k = 0; k < perLane; k++) {
      // Håll fri startzon 0..240 m i medtrafikfältet så spelaren inte spawnar in i en bil
      const sStart = dir === 1 ? 260 : 320;
      const span = total - 420;
      const s = sStart + (span * (k + 0.35)) / perLane;
      const kind: AiVehicleKind =
        dir === -1 && k % 3 === 1 ? 'truck' : k % 3 === 2 ? 'van' : 'car';
      const arch = ARCHETYPES[kind];
      const sp = sampleRouteAt(route, s);
      const pt = routeWorldPoint(route, s, lat);
      const speedFactor = kind === 'truck' ? 0.92 : 0.94 + ((k * 7 + laneIdx * 3) % 5) * 0.025;
      const v0 = (sp.speedLimit_kmh / 3.6) * speedFactor;
      const heading = dir === 1 ? pt.heading : wrapAngle(pt.heading + Math.PI);
      vehicles.push({
        id: `ai_${dir === 1 ? 'f' : 'o'}_${k}`,
        kind,
        label: arch.name,
        direction: dir,
        s,
        lateralOffset_m: lat,
        speed_ms: v0 * 0.85,
        speedFactor,
        accel_ms2: 0,
        length_m: arch.length_m,
        width_m: arch.width_m,
        height_m: arch.height_m,
        colorHex: arch.colors[(k + laneIdx * 2) % arch.colors.length]!,
        brakeLights: false,
        x: pt.x,
        y: pt.y,
        z: pt.z,
        heading,
        pitchRad: Math.atan(sp.gradePct / 100) * dir,
      });
    }
  }

  return { density, vehicles, collisionCooldown_s: 0 };
}

const wrapAngle = (a: number) => {
  let x = a;
  while (x > Math.PI) x -= 2 * Math.PI;
  while (x < -Math.PI) x += 2 * Math.PI;
  return x;
};

/** IDM-acceleration [m/s²] enligt Treiber, Hennecke & Helbing (2000). */
function idmAccel(
  v: number,
  v0: number,
  gap_m: number,
  deltaV: number,
  aMax: number,
  bComf: number,
  s0 = 4.0,
  T = 1.6,
): number {
  const safeV0 = Math.max(2.0, v0);
  const freeTerm = 1 - Math.pow(Math.max(0, v) / safeV0, 4);
  if (!Number.isFinite(gap_m) || gap_m > 180) {
    return aMax * freeTerm;
  }
  const sStar = s0 + Math.max(0, v * T + (v * deltaV) / (2 * Math.sqrt(aMax * bComf)));
  const effGap = Math.max(0.6, gap_m);
  const intTerm = (sStar / effGap) ** 2;
  return Math.max(-7.5, Math.min(aMax, aMax * (freeTerm - intTerm)));
}

/** 2D-cirkel-/OBB-närmaste kollisionskontroll mellan ett AI-fordon och en spelarbox. */
function boxesOverlap(
  ax: number,
  az: number,
  aHalfL: number,
  aHalfW: number,
  aHeading: number,
  bx: number,
  bz: number,
  bHalfL: number,
  bHalfW: number,
  bHeading: number,
): boolean {
  // Snabb omslutande cirkelavvisning
  const rSum = Math.hypot(aHalfL, aHalfW) + Math.hypot(bHalfL, bHalfW);
  const dx = bx - ax;
  const dz = bz - az;
  if (dx * dx + dz * dz > rSum * rSum) return false;

  // SAT på de 4 axlarna
  const axes = [
    [-Math.cos(aHeading), Math.sin(aHeading)],
    [-Math.sin(aHeading), -Math.cos(aHeading)],
    [-Math.cos(bHeading), Math.sin(bHeading)],
    [-Math.sin(bHeading), -Math.cos(bHeading)],
  ] as const;
  const afx = -Math.cos(aHeading);
  const afz = Math.sin(aHeading);
  const arx = -afz;
  const arz = afx;
  const bfx = -Math.cos(bHeading);
  const bfz = Math.sin(bHeading);
  const brx = -bfz;
  const brz = bfx;

  for (const [ux, uz] of axes) {
    const dist = Math.abs(dx * ux + dz * uz);
    const projA = aHalfL * Math.abs(afx * ux + afz * uz) + aHalfW * Math.abs(arx * ux + arz * uz);
    const projB = bHalfL * Math.abs(bfx * ux + bfz * uz) + bHalfW * Math.abs(brx * ux + brz * uz);
    if (dist > projA + projB) return false;
  }
  return true;
}

/**
 * Stega AI-trafiken ett tidssteg `dt` med IDM och kolla kollision mot spelaren.
 * Returnerar ny `TrafficState` och ev. `collision` om sammanstötning skett.
 */
export function stepTraffic(
  prev: TrafficState,
  route: RouteDefinition,
  player: TrafficPlayerObstacle | null,
  dt: number,
): { state: TrafficState; collision: TrafficCollision | null } {
  if (prev.vehicles.length === 0 || dt <= 0) {
    return { state: prev, collision: null };
  }
  const h = Math.min(0.05, dt);
  const total = route.totalLength_m;
  const nextVehicles = prev.vehicles.map((v) => ({ ...v }));

  // Beräkna IDM-acceleration för varje fordon mot närmaste ledare i samma körfält (+ spelaren)
  for (let i = 0; i < nextVehicles.length; i++) {
    const v = nextVehicles[i]!;
    const arch = ARCHETYPES[v.kind];
    const sp = sampleRouteAt(route, v.s);
    const desiredV = (sp.speedLimit_kmh / 3.6) * v.speedFactor;

    let minGap = Infinity;
    let leadSpeed = desiredV;

    // 1. Övriga AI-fordon i samma körriktning
    for (let j = 0; j < prev.vehicles.length; j++) {
      if (i === j) continue;
      const o = prev.vehicles[j]!;
      if (o.direction !== v.direction) continue;
      const rawDist = v.direction === 1 ? o.s - v.s : v.s - o.s;
      if (rawDist > 0) {
        const gap = rawDist - 0.5 * (v.length_m + o.length_m);
        if (gap < minGap) {
          minGap = gap;
          leadSpeed = o.speed_ms;
        }
      }
    }

    // 2. Spelarens ekipage (om spelaren inkräktar på detta AI-fordons körfält)
    if (player) {
      const sameLane = Math.abs(player.lateralOffset_m - v.lateralOffset_m) < 2.25;
      if (sameLane) {
        if (v.direction === 1) {
          // Medtrafik bakom spelarens bakände (sRear)
          const gap = player.sRear - (v.s + 0.5 * v.length_m);
          if (gap > -2.0 && gap < minGap) {
            minGap = Math.max(0.5, gap);
            leadSpeed = Math.max(0, player.speed_ms);
          }
        } else {
          // Mötande trafik om spelaren hamnat över i vänster körfält: nödbromsa!
          const gap = (v.s - 0.5 * v.length_m) - player.sFront;
          if (gap > 0 && gap < minGap) {
            minGap = Math.max(0.5, gap);
            leadSpeed = -Math.max(0, player.speed_ms);
          }
        }
      }
    }

    const deltaV = v.speed_ms - leadSpeed;
    const acc = idmAccel(v.speed_ms, desiredV, minGap, deltaV, arch.maxAccel, arch.comfDecel);
    v.accel_ms2 = acc;
    v.speed_ms = Math.max(0, Math.min(desiredV * 1.15, v.speed_ms + acc * h));
    v.brakeLights = acc < -0.6 || v.speed_ms < 0.8;

    // Avancera längs rutten med säker återcirkulation helt utanför spelarens fordonståg och andra AI-fordon
    v.s += v.direction * v.speed_ms * h;
    const isClearRecircPos = (sCand: number, dir: 1 | -1): boolean => {
      if (player) {
        // Håll 45 m säkerhetszon både framför och bakom hela spelarens tåg (inkl. svängande 34,5 m släp)
        if (sCand >= player.sRear - 45 && sCand <= player.sFront + 45) return false;
      }
      for (let k = 0; k < nextVehicles.length; k++) {
        if (k === i) continue;
        // Använd redan uppdaterade positioner för k < i och föregående stegs för k > i
        const other = k < i ? nextVehicles[k]! : prev.vehicles[k]!;
        if (other.direction !== dir) continue;
        if (Math.abs(sCand - other.s) < 35) return false;
      }
      return true;
    };

    if (v.direction === 1 && v.s > total - 40) {
      let placed = false;
      for (let sCand = 60; sCand <= total - 240; sCand += 35) {
        if (isClearRecircPos(sCand, 1)) {
          v.s = sCand;
          v.speed_ms = Math.min(v.speed_ms, 10);
          placed = true;
          break;
        }
      }
      if (!placed) {
        // Ingen fri lucka just nu: vänta stilla vid vägänden tills lucka öppnas
        v.s = total - 38;
        v.speed_ms = 0;
      }
    } else if (v.direction === -1 && v.s < 80) {
      let placed = false;
      for (let sCand = total - 80; sCand >= 240; sCand -= 35) {
        if (isClearRecircPos(sCand, -1)) {
          v.s = sCand;
          v.speed_ms = Math.min(v.speed_ms, 11);
          placed = true;
          break;
        }
      }
      if (!placed) {
        v.s = 78;
        v.speed_ms = 0;
      }
    }

    const pt = routeWorldPoint(route, v.s, v.lateralOffset_m);
    const spEnd = sampleRouteAt(route, v.s);
    v.x = pt.x;
    v.y = pt.y;
    v.z = pt.z;
    v.heading = v.direction === 1 ? pt.heading : wrapAngle(pt.heading + Math.PI);
    v.pitchRad = Math.atan(spEnd.gradePct / 100) * v.direction;
  }

  // 3. Kollisionskontroll mot spelaren
  let cooldown = Math.max(0, prev.collisionCooldown_s - h);
  let collision: TrafficCollision | null = null;
  if (player && cooldown <= 0) {
    for (const v of nextVehicles) {
      for (const box of player.worldBoxes) {
        if (
          boxesOverlap(
            v.x,
            v.z,
            v.length_m * 0.48,
            v.width_m * 0.48,
            v.heading,
            box.x,
            box.z,
            box.halfLen,
            box.halfWid,
            box.heading,
          )
        ) {
          const relSpeed =
            v.direction === 1 ? Math.abs(player.speed_ms - v.speed_ms) : Math.abs(player.speed_ms + v.speed_ms);
          collision = {
            vehicleId: v.id,
            label: v.label,
            relativeSpeed_kmh: Math.round(relSpeed * 3.6),
          };
          cooldown = 3.0;
          break;
        }
      }
      if (collision) break;
    }
  }

  return {
    state: { density: prev.density, vehicles: nextVehicles, collisionCooldown_s: cooldown },
    collision,
  };
}
