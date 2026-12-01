/**
 * Gemensamma åtgärder på gods (används av verktygsrad, tangentbord och godspanel).
 * Alla förslag kontrolleras mot kollision och lastutrymmets gränser.
 */
import { canPlace, snapCm, type PlacementOptions } from '../../cargo/collision';
import { cargoSpaceOf } from '../../cargo/scenario';
import type { CargoItem } from '../../cargo/types';
import type { VehicleProfile } from '../../vehicles/types';

/**
 * Första lediga plats (framifrån, vänster→höger) på 5 cm raster. `accept` kan ställa extra krav,
 * t.ex. att kollit kan föras in genom en öppning (spelets åtkomstregel).
 * Respekterar valfria påbyggnadskrav (bomplan / 2-zons mellanvägg) via `placeOpts`.
 */
export function findFree(
  item: CargoItem,
  items: CargoItem[],
  v: VehicleProfile,
  accept?: (u: number, v: number) => boolean,
  placeOpts?: PlacementOptions,
): { u: number; v: number } | null {
  const sp = cargoSpaceOf(v);
  for (let u = 0; u <= sp.length; u += 0.05)
    for (let w = 0; w <= sp.width; w += 0.05) {
      if (!canPlace(item, u, w, items, sp, undefined, placeOpts)) continue;
      const pu = snapCm(u);
      const pv = snapCm(w);
      if (accept && !accept(pu, pv)) continue;
      return { u: pu, v: pv };
    }
  return null;
}

/**
 * Flytta ett kolli du/dv meter. Om hela steget inte går (vägg, 2-zons mellanvägg eller granne) flyttas det så långt
 * det går i 1 cm-steg. Returnerar null om det inte går att flytta alls.
 */
export function nudge(
  item: CargoItem,
  du: number,
  dv: number,
  items: CargoItem[],
  v: VehicleProfile,
  placeOpts?: PlacementOptions,
): { u: number; v: number } | null {
  const sp = cargoSpaceOf(v);
  const steps = Math.round(Math.max(Math.abs(du), Math.abs(dv)) * 100);
  if (steps === 0) return null;
  const su = du / steps;
  const sv = dv / steps;
  let best: { u: number; v: number } | null = null;
  for (let k = 1; k <= steps; k++) {
    const u = snapCm(item.u + su * k);
    const w = snapCm(item.v + sv * k);
    if (!canPlace(item, u, w, items, sp, undefined, placeOpts)) break;
    best = { u, v: w };
  }
  return best;
}

/** Rotera 90°. Om rotationen kolliderar provas samma mittpunkt, därefter närmaste lediga plats. */
export function rotate(
  item: CargoItem,
  items: CargoItem[],
  v: VehicleProfile,
  placeOpts?: PlacementOptions,
): Partial<CargoItem> | null {
  const sp = cargoSpaceOf(v);
  const rotated = !item.rotated;
  if (canPlace(item, item.u, item.v, items, sp, rotated, placeOpts)) return { rotated };
  // Behåll mittpunkten
  const cu = item.u + (item.rotated ? item.width : item.length) / 2;
  const cv = item.v + (item.rotated ? item.length : item.width) / 2;
  const nu = snapCm(cu - (rotated ? item.width : item.length) / 2);
  const nv = snapCm(cv - (rotated ? item.length : item.width) / 2);
  if (canPlace(item, nu, nv, items, sp, rotated, placeOpts)) return { rotated, u: nu, v: nv };
  const free = findFree({ ...item, rotated }, items, v, undefined, placeOpts);
  return free ? { rotated, ...free } : null;
}
