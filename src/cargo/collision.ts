/**
 * Kollisions- och gränskontroll (axeljusterade lådor). Kontakt (yta mot yta) är tillåten.
 */
import { footprint, type CargoItem } from './types';
import {
  checkDoubleDeckPlacement,
  isOnUpperDeck,
  type DoubleDeckConfig,
} from './doubleDeck';
import {
  checkThermoWall,
  clampThermoWallU,
  thermoWallSpan,
  type ThermoWallConfig,
} from './thermoWall';

export const EPS = 1e-6;

export interface Space {
  length: number;
  width: number;
  height: number | null;
}

export interface PlacementOptions {
  doubleDeck?: DoubleDeckConfig | null;
  thermoWall?: ThermoWallConfig | null;
}

export interface PlacementProblem {
  itemId: string;
  kind:
    | 'out_of_bounds'
    | 'collision'
    | 'unsupported'
    | 'on_non_stackable'
    | 'invalid_dimensions'
    | 'beam_clearance'
    | 'roof_clearance'
    | 'deck_unsupported'
    | 'section_overload'
    | 'wall_collision'
    | 'wrong_temp_zone';
  otherId?: string;
  message: string;
}

export function boxesOverlap(a: CargoItem, b: CargoItem): boolean {
  const fa = footprint(a);
  const fb = footprint(b);
  return (
    fa.u0 < fb.u1 - EPS &&
    fb.u0 < fa.u1 - EPS &&
    fa.v0 < fb.v1 - EPS &&
    fb.v0 < fa.v1 - EPS &&
    a.w < b.w + b.height - EPS &&
    b.w < a.w + a.height - EPS
  );
}

export function inBounds(i: CargoItem, s: Space): boolean {
  const f = footprint(i);
  return (
    f.u0 >= -EPS &&
    f.v0 >= -EPS &&
    f.u1 <= s.length + EPS &&
    f.v1 <= s.width + EPS &&
    i.w >= -EPS &&
    (s.height === null || i.w + i.height <= s.height + EPS)
  );
}

function footprintOverlapArea(a: CargoItem, b: CargoItem): number {
  const fa = footprint(a);
  const fb = footprint(b);
  const du = Math.min(fa.u1, fb.u1) - Math.max(fa.u0, fb.u0);
  const dv = Math.min(fa.v1, fb.v1) - Math.max(fa.v0, fb.v0);
  return du > EPS && dv > EPS ? du * dv : 0;
}

/** Kontrollera alla lastade kollin. Returnerar lista med problem (tom = OK). */
export function checkPlacement(items: CargoItem[], space: Space, opts?: PlacementOptions): PlacementProblem[] {
  const loaded = items.filter((i) => i.loaded);
  const out: PlacementProblem[] = [];
  for (const i of loaded) {
    if (!(i.length > 0 && i.width > 0 && i.height > 0) || !(i.mass >= 0) || !(i.cogHeight >= 0 && i.cogHeight <= i.height)) {
      out.push({ itemId: i.id, kind: 'invalid_dimensions', message: `${i.name}: ogiltiga mått, massa eller tyngdpunktshöjd.` });
    }
    if (!inBounds(i, space)) out.push({ itemId: i.id, kind: 'out_of_bounds', message: `${i.name} ligger utanför lastutrymmet.` });
  }
  for (let a = 0; a < loaded.length; a++)
    for (let b = a + 1; b < loaded.length; b++) {
      const ia = loaded[a]!;
      const ib = loaded[b]!;
      if (boxesOverlap(ia, ib))
        out.push({ itemId: ia.id, otherId: ib.id, kind: 'collision', message: `${ia.name} kolliderar med ${ib.name}.` });
    }
  // Staplat gods måste vila på något (minst 50 % av fotavtrycket understött), och underlaget måste vara stapelbart –
  // utom när kollit står på aktiverat bomplan (Plan 2), där bomstöd prövas av checkDoubleDeckPlacement nedan.
  for (const i of loaded) {
    if (i.w <= EPS) continue;
    if (isOnUpperDeck(i, opts?.doubleDeck)) continue;
    const f = footprint(i);
    const area = (f.u1 - f.u0) * (f.v1 - f.v0);
    let supported = 0;
    for (const o of loaded) {
      if (o === i) continue;
      if (Math.abs(o.w + o.height - i.w) > 0.005) continue;
      const ov = footprintOverlapArea(i, o);
      if (ov > 0) {
        supported += ov;
        if (!o.stackable)
          out.push({ itemId: i.id, otherId: o.id, kind: 'on_non_stackable', message: `${i.name} står på ${o.name}, som inte är stapelbart.` });
      }
    }
    if (supported < 0.5 * area)
      out.push({ itemId: i.id, kind: 'unsupported', message: `${i.name} saknar tillräckligt underlag (< 50 % av fotavtrycket).` });
  }
  if (opts?.doubleDeck?.enabled) {
    for (const p of checkDoubleDeckPlacement(items, space, opts.doubleDeck)) {
      out.push({ itemId: p.itemId ?? '__deck__', kind: p.kind, message: p.message });
    }
  }
  if (opts?.thermoWall?.enabled) {
    for (const p of checkThermoWall(items, space.length, opts.thermoWall)) {
      out.push({ itemId: p.itemId, kind: p.kind, message: p.message });
    }
  }
  return out;
}

/** Kan kollit placeras på (u, v) utan kollision/utanför? Används vid dra-och-släpp. */
export function canPlace(
  item: CargoItem,
  u: number,
  v: number,
  others: CargoItem[],
  space: Space,
  rotated = item.rotated,
  opts?: PlacementOptions,
): boolean {
  const probe = { ...item, u, v, rotated };
  if (!inBounds(probe, space)) return false;
  if (others.some((o) => o.loaded && o.id !== item.id && boxesOverlap(probe, o))) return false;
  if (opts?.thermoWall?.enabled) {
    const f = footprint(probe);
    const span = thermoWallSpan({ ...opts.thermoWall, u_m: clampThermoWallU(opts.thermoWall.u_m, space.length) });
    if (f.u0 < span.u1 - EPS && f.u1 > span.u0 + EPS) return false;
  }
  if (opts?.doubleDeck?.enabled) {
    const probs = checkDoubleDeckPlacement([probe], space, opts.doubleDeck).filter((p) => p.kind !== 'section_overload');
    if (probs.length > 0) return false;
  }
  return true;
}

/** Kläm in en position i lastutrymmet. */
export function clampToSpace(item: CargoItem, u: number, v: number, space: Space): { u: number; v: number } {
  const lu = item.rotated ? item.width : item.length;
  const lv = item.rotated ? item.length : item.width;
  return {
    u: Math.min(Math.max(0, u), Math.max(0, space.length - lu)),
    v: Math.min(Math.max(0, v), Math.max(0, space.width - lv)),
  };
}

/** Avrunda till närmaste centimeter. */
export const snapCm = (m: number): number => Math.round(m * 100) / 100;
