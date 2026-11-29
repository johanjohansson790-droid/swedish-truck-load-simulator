/**
 * Realtidsfysik för varje enskilt kolli i lastutrymmet under provkörning, med tvåvägskoppling till fordonet.
 *
 * Varje placerat kolli simuleras på skåpets golv i det krängande och nigande koordinatsystemet:
 *   - Koordinater som i CargoItem: u längs flaket (0 = framstam, length = bak), v i sidled (0 = vänster, width = höger).
 *   - Drivande accelerationer på fritt gods:
 *       a_u = a_x − g·sin θ           (inbromsning a_x < 0 driver mot u = 0, framstammen)
 *       a_v = a_y·cos φ + g·sin φ     (vänsterkurva a_y > 0 och högerlutning φ > 0 driver mot v = width, höger vägg)
 *       g_n = max(0,1, g·cos φ − a_y·sin φ)
 *   - Surrade kollin (`lashed`) hålls fast upp till sin surrningsgräns; osurrade kollin hålls bara av golvfriktion
 *     μ_golv·g_n och fysiska kollisioner mot grannkollin, väggar och eventuell spärrbalk.
 *   - Kollision mot skåpvägg ger en verklig impuls J = m·Δv som matar tillbaka en krängningsimpuls J_φ = J_v·h_c
 *     respektive nigningsimpuls J_θ till fordonets 4-DOF-chassi, plus ett hörbart slagljud.
 *   - Förskjutna och tippade kollin flyttar ekipagets tyngdpunkt (Δx_G, Δy_G) i realtid tillbaka in i fordonsmodellen,
 *     vilket ändrar axeltryck, snedlutning och tippgräns under resten av körningen.
 */
import type { Space } from '../cargo/collision';
import { footprint, type CargoItem } from '../cargo/types';
import { G } from './units';

export interface DynamicCargoItem {
  id: string;
  mass: number;
  lu: number;
  lv: number;
  height: number;
  cogHeight: number;
  /** Ursprunglig position [m] (för att räkna ut total förskjutning) */
  u0: number;
  v0: number;
  w: number;
  /** Aktuell position [m] */
  u: number;
  v: number;
  /** Aktuell glidhastighet relativt skåpgolvet [m/s] */
  vu: number;
  vv: number;
  /** Tippvinkel i sidled [rad] (>0 = tippad mot höger vägg +v, <0 = mot vänster vägg −v) */
  tiltRad: number;
  tiltRate: number;
  /** true om kollit är surrat enligt surrningsplanen eller fast monterat */
  secured: boolean;
  /** Halva tippbasen i sidled [m] */
  tipArmV: number;
  /** Höjd över krängaxeln för kollits tyngdpunkt [m] */
  armAboveRollAxis: number;
  /** true om kollit flyttat sig ≥ 3 cm eller börjat tippa */
  shifted: boolean;
  /** true om kollit tippat (|tiltRad| ≥ 0,20 rad ≈ 11°) */
  tipped: boolean;
}

export interface CargoDynState {
  items: DynamicCargoItem[];
  space: Space;
  /** Golvets friktionstal μ */
  mu: number;
  /** Bakre spärrbalkens längsläge u [m], null om ingen spärrbalk finns */
  barU: number | null;
  /** Total massa för hela fordonet + last [kg] (för att skala tyngdpunktsförflyttningen) */
  totalVehicleMass_kg: number;
  /** Antal kollin som förskjutits ≥ 3 cm */
  shiftedCount: number;
  /** Antal kollin som tippat */
  tippedCount: number;
  /** Samlad tyngdpunktsförflyttning på hela ekipaget: +x bakåt, +y åt vänster [m] */
  cogShiftX_m: number;
  cogShiftY_m: number;
  /** Största uppmätta slagkraft mot skåpvägg under körningen [N] */
  maxImpactForce_N: number;
}

export interface CargoDynStepOut {
  state: CargoDynState;
  /** Krängningsimpuls på karossen i detta steg [N·m·s] (>0 = trycker karossen åt höger) */
  rollImpulse_Nms: number;
  /** Nigningsimpuls på karossen i detta steg [N·m·s] (>0 = nos dyker framåt) */
  pitchImpulse_Nms: number;
  /** Största kollisionskraft mot vägg i detta steg [N] (för ljud och HUD-varning) */
  impactForce_N: number;
  /** true om något kolli aktivt glider just nu */
  anySliding: boolean;
  /** Dominerande glidriktning just nu, null om stilla */
  slideDir: 'left' | 'right' | 'forward' | 'backward' | null;
}

const RESTITUTION = 0.08;
const SHIFT_EPS = 0.03;

/** Initiera realtids-lastfysiken från ett lastscenario inför provkörningen. */
export function initCargoDyn(p: {
  items: CargoItem[];
  space: Space;
  mu: number;
  lashed: Set<string>;
  barU?: number | null;
  floorHeight_m: number;
  rollAxisHeight_m: number;
  totalVehicleMass_kg: number;
}): CargoDynState {
  const dynItems: DynamicCargoItem[] = p.items
    .filter((i) => i.loaded && i.mass > 0)
    .map((it) => {
      const f = footprint(it);
      const lu = f.u1 - f.u0;
      const lv = f.v1 - f.v0;
      const cogV = lv / 2 + (it.rotated ? it.cogOffsetU : it.cogOffsetV);
      const tipArmV = Math.max(0.05, Math.min(cogV, lv - cogV));
      const armAboveRollAxis = Math.max(0.2, p.floorHeight_m + it.w + it.cogHeight - p.rollAxisHeight_m);
      return {
        id: it.id,
        mass: it.mass,
        lu,
        lv,
        height: it.height,
        cogHeight: it.cogHeight,
        u0: it.u,
        v0: it.v,
        w: it.w,
        u: it.u,
        v: it.v,
        vu: 0,
        vv: 0,
        tiltRad: 0,
        tiltRate: 0,
        secured: it.fixed || p.lashed.has(it.id),
        tipArmV,
        armAboveRollAxis,
        shifted: false,
        tipped: false,
      };
    });

  return {
    items: dynItems,
    space: p.space,
    mu: Math.max(0, p.mu),
    barU: p.barU ?? null,
    totalVehicleMass_kg: Math.max(1, p.totalVehicleMass_kg),
    shiftedCount: 0,
    tippedCount: 0,
    cogShiftX_m: 0,
    cogShiftY_m: 0,
    maxImpactForce_N: 0,
  };
}

/**
 * Stega lastfysiken ett tidssteg `dt` givet bilens acceleration (ax, ay) och lutning (rollRad, pitchRad).
 * - ax > 0: acceleration framåt (driver fritt gods mot +u bakåt)
 * - ay > 0: vänsterkurva (driver fritt gods mot +v höger)
 * - rollRad > 0: skåpet lutar åt höger (+v)
 * - pitchRad > 0: nosen dyker framåt (driver gods mot u = 0 framåt)
 */
export function stepCargoDyn(
  prev: CargoDynState,
  motion: { ax: number; ay: number; rollRad: number; pitchRad: number },
  dt: number,
): CargoDynStepOut {
  if (prev.items.length === 0 || dt <= 0) {
    return { state: prev, rollImpulse_Nms: 0, pitchImpulse_Nms: 0, impactForce_N: 0, anySliding: false, slideDir: null };
  }

  const cosPhi = Math.cos(motion.rollRad);
  const sinPhi = Math.sin(motion.rollRad);
  const sinTh = Math.sin(motion.pitchRad);

  // Drivande tröghets- + gravitationsacceleration i skåpgolvets plan
  const auDrive = motion.ax - G * sinTh;
  const avDrive = motion.ay * cosPhi + G * sinPhi;
  const gn = Math.max(0.1, G * cosPhi - motion.ay * sinPhi);
  const fricA = prev.mu * gn;
  const driveMag = Math.hypot(auDrive, avDrive);

  const items = prev.items.map((it) => ({ ...it }));
  let rollImpulse_Nms = 0;
  let pitchImpulse_Nms = 0;
  let impactForce_N = 0;

  // 1. Integrera glidning och tippning för varje osurrat kolli
  for (const it of items) {
    if (it.secured) {
      it.vu = 0;
      it.vv = 0;
      continue;
    }
    const spd = Math.hypot(it.vu, it.vv);
    if (spd > 1e-4) {
      // Kinetisk Coulomb-friktion mot rörelseriktningen
      const fx = (-fricA * it.vu) / spd;
      const fy = (-fricA * it.vv) / spd;
      const nvu = it.vu + (auDrive + fx) * dt;
      const nvv = it.vv + (avDrive + fy) * dt;
      // Förhindra att friktionen ensam vänder riktningen när drivkraften understiger friktionen
      if (driveMag <= fricA && nvu * it.vu + nvv * it.vv <= 0) {
        it.vu = 0;
        it.vv = 0;
      } else {
        it.vu = nvu;
        it.vv = nvv;
      }
    } else if (driveMag > fricA + 1e-6) {
      // Statisk friktion övervunnen → börjar accelerera i drivkraftens riktning
      const excess = driveMag - fricA;
      it.vu += ((auDrive / driveMag) * excess) * dt;
      it.vv += ((avDrive / driveMag) * excess) * dt;
    }
    it.u += it.vu * dt;
    it.v += it.vv * dt;

    // 1b. Tippning i sidled för högt osurrat gods (EN 12195-1: b / d)
    // Kollit tippar bara om sidokraften överstiger stabilitetskvoten (g_n·b/d) OCH det har fritt utrymme åt den sidan
    const tipThreshold = gn * (it.tipArmV / Math.max(0.05, it.cogHeight));
    const maxTiltRight = Math.min(1.18, Math.atan2(Math.max(0, prev.space.width - (it.v + it.lv)), Math.max(0.2, it.height * 0.7)));
    const maxTiltLeft = Math.min(1.18, Math.atan2(Math.max(0, it.v), Math.max(0.2, it.height * 0.7)));

    if (Math.abs(it.tiltRad) > 1e-4 || Math.abs(avDrive) > tipThreshold + 0.05) {
      const sign = it.tiltRad !== 0 ? Math.sign(it.tiltRad) : Math.sign(avDrive);
      const maxAngle = sign > 0 ? maxTiltRight : maxTiltLeft;
      if (maxAngle > 0.04) {
        // Effektiv återställande arm minskar när kollit lutar mot tippunkten
        const tiltAbs = Math.abs(it.tiltRad);
        const effArm = it.tipArmV * Math.cos(tiltAbs) - it.cogHeight * Math.sin(tiltAbs);
        const tipMomentPerMass = sign * avDrive * it.cogHeight * Math.cos(tiltAbs) - gn * effArm;
        const iPivot = (it.lv * it.lv + it.height * it.height) / 12 + it.tipArmV * it.tipArmV + it.cogHeight * it.cogHeight;
        const alphaTip = (sign * tipMomentPerMass) / Math.max(0.1, iPivot);
        it.tiltRate += alphaTip * dt;
        it.tiltRate *= Math.exp(-1.5 * dt);
        it.tiltRad += it.tiltRate * dt;
        // Stopp mot golv (0) eller grannvägg (maxAngle)
        if (sign > 0) {
          if (it.tiltRad < 0) {
            it.tiltRad = 0;
            it.tiltRate = 0;
          } else if (it.tiltRad > maxAngle) {
            const jTip = it.mass * Math.abs(it.tiltRate) * it.cogHeight;
            rollImpulse_Nms += jTip * it.armAboveRollAxis * 0.5;
            impactForce_N = Math.max(impactForce_N, jTip / Math.max(dt, 0.005));
            it.tiltRad = maxAngle;
            it.tiltRate = 0;
          }
        } else {
          if (it.tiltRad > 0) {
            it.tiltRad = 0;
            it.tiltRate = 0;
          } else if (it.tiltRad < -maxAngle) {
            const jTip = it.mass * Math.abs(it.tiltRate) * it.cogHeight;
            rollImpulse_Nms -= jTip * it.armAboveRollAxis * 0.5;
            impactForce_N = Math.max(impactForce_N, jTip / Math.max(dt, 0.005));
            it.tiltRad = -maxAngle;
            it.tiltRate = 0;
          }
        }
      }
    }
  }

  // 2. Lösa kollisioner pall-mot-pall (2 iterationer för stabila kedjor av 3–6 pallar) och pall-mot-vägg
  const maxU = prev.barU !== null ? Math.min(prev.space.length, prev.barU) : prev.space.length;
  for (let iter = 0; iter < 2; iter++) {
    // Pall-mot-pall (samma höjdlager)
    for (let i = 0; i < items.length; i++) {
      const a = items[i]!;
      for (let j = i + 1; j < items.length; j++) {
        const b = items[j]!;
        // Kontrollera höjdöverlapp
        if (a.w + a.height <= b.w + 1e-4 || b.w + b.height <= a.w + 1e-4) continue;
        const ou = Math.min(a.u + a.lu, b.u + b.lu) - Math.max(a.u, b.u);
        const ov = Math.min(a.v + a.lv, b.v + b.lv) - Math.max(a.v, b.v);
        if (ou <= 1e-6 || ov <= 1e-6) continue;
        const invA = a.secured ? 0 : 1 / a.mass;
        const invB = b.secured ? 0 : 1 / b.mass;
        const invSum = invA + invB;
        if (invSum <= 0) continue;

        if (ou < ov) {
          // Separera längs u
          const dir = a.u + a.lu / 2 <= b.u + b.lu / 2 ? 1 : -1; // b ligger i +dir från a
          a.u -= dir * ou * (invA / invSum);
          b.u += dir * ou * (invB / invSum);
          const relV = (b.vu - a.vu) * dir;
          if (relV < 0) {
            const jImp = (-(1 + RESTITUTION) * relV) / invSum;
            a.vu -= dir * jImp * invA;
            b.vu += dir * jImp * invB;
          }
        } else {
          // Separera längs v
          const dir = a.v + a.lv / 2 <= b.v + b.lv / 2 ? 1 : -1;
          a.v -= dir * ov * (invA / invSum);
          b.v += dir * ov * (invB / invSum);
          const relV = (b.vv - a.vv) * dir;
          if (relV < 0) {
            const jImp = (-(1 + RESTITUTION) * relV) / invSum;
            a.vv -= dir * jImp * invA;
            b.vv += dir * jImp * invB;
          }
        }
      }
    }

    // Pall-mot-vägg (framstam, bakvägg/spärrbalk, vänster- och högervägg) + impulser tillbaka till chassit
    for (const it of items) {
      if (it.u < 0) {
        it.u = 0;
        if (it.vu < 0) {
          const dv = -(1 + RESTITUTION) * it.vu;
          const jU = it.mass * dv; // > 0 (kollit stoppas från -u → kraft på framstammen framåt)
          pitchImpulse_Nms += jU * it.armAboveRollAxis;
          impactForce_N = Math.max(impactForce_N, jU / Math.max(dt, 0.005));
          it.vu = -it.vu * RESTITUTION;
        }
      } else if (it.u + it.lu > maxU) {
        it.u = Math.max(0, maxU - it.lu);
        if (it.vu > 0) {
          const dv = (1 + RESTITUTION) * it.vu;
          const jU = it.mass * dv;
          pitchImpulse_Nms -= jU * it.armAboveRollAxis;
          impactForce_N = Math.max(impactForce_N, jU / Math.max(dt, 0.005));
          it.vu = -it.vu * RESTITUTION;
        }
      }

      if (it.v < 0) {
        it.v = 0;
        if (it.vv < 0) {
          const dv = -(1 + RESTITUTION) * it.vv;
          const jV = it.mass * dv; // smäll mot vänster vägg → kränger skåpet åt vänster (−)
          rollImpulse_Nms -= jV * it.armAboveRollAxis;
          impactForce_N = Math.max(impactForce_N, jV / Math.max(dt, 0.005));
          it.vv = -it.vv * RESTITUTION;
        }
      } else if (it.v + it.lv > prev.space.width) {
        it.v = Math.max(0, prev.space.width - it.lv);
        if (it.vv > 0) {
          const dv = (1 + RESTITUTION) * it.vv;
          const jV = it.mass * dv; // smäll mot höger vägg → kränger skåpet åt höger (+)
          rollImpulse_Nms += jV * it.armAboveRollAxis;
          impactForce_N = Math.max(impactForce_N, jV / Math.max(dt, 0.005));
          it.vv = -it.vv * RESTITUTION;
        }
      }
    }
  }

  // 3. Summera förskjutning, tippade kollin och resulterande tyngdpunktsförflyttning för hela fordonet
  let shiftedCount = 0;
  let tippedCount = 0;
  let sumMu = 0;
  let sumMv = 0;
  let maxSpd = 0;
  let domU = 0;
  let domV = 0;

  for (const it of items) {
    const du = it.u - it.u0;
    const dv = it.v - it.v0 + it.cogHeight * Math.sin(it.tiltRad);
    if (Math.hypot(du, dv) >= SHIFT_EPS || Math.abs(it.tiltRad) >= 0.08) it.shifted = true;
    if (Math.abs(it.tiltRad) >= 0.2) it.tipped = true;
    if (it.shifted) shiftedCount++;
    if (it.tipped) tippedCount++;
    sumMu += it.mass * du;
    sumMv += it.mass * dv;
    const sp = Math.hypot(it.vu, it.vv);
    if (sp > maxSpd) {
      maxSpd = sp;
      domU = it.vu;
      domV = it.vv;
    }
  }

  const anySliding = maxSpd > 0.05;
  let slideDir: CargoDynStepOut['slideDir'] = null;
  if (anySliding) {
    if (Math.abs(domV) >= Math.abs(domU)) slideDir = domV > 0 ? 'right' : 'left';
    else slideDir = domU < 0 ? 'forward' : 'backward';
  }

  const state: CargoDynState = {
    ...prev,
    items,
    shiftedCount,
    tippedCount,
    cogShiftX_m: sumMu === 0 ? 0 : sumMu / prev.totalVehicleMass_kg,
    // +v är åt höger, medan fordonets +y är åt vänster
    cogShiftY_m: sumMv === 0 ? 0 : -sumMv / prev.totalVehicleMass_kg,
    maxImpactForce_N: Math.max(prev.maxImpactForce_N, impactForce_N),
  };

  return { state, rollImpulse_Nms, pitchImpulse_Nms, impactForce_N, anySliding, slideDir };
}
