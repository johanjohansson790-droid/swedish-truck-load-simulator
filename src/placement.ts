/**
 * Bästa plats för ett kolli: prövar kompakta kandidatlägen (mot väggar och kant i kant med andra kollin,
 * båda orienteringarna) och väljer det tillåtna läge som ger störst minsta marginal till axel- och gruppgränser
 * (juridiska och kända tekniska). Vid lika marginal föredras fler kontaktytor (kompakt last) och läge längre fram.
 */
import { canPlace, snapCm } from './cargo/collision';
import { doubleDeckBeamLoads, type DoubleDeckConfig } from './cargo/doubleDeck';
import { cargoSpaceOf, itemsToLoads, type RoadClass } from './cargo/scenario';
import { clampThermoWallU, thermoWallLoad, thermoWallSpan, type ThermoWallConfig } from './cargo/thermoWall';
import { footprint, type CargoItem } from './cargo/types';
import { fastEvaluate, isAllowed, minAxleMargin } from './fastEval';
import type { PointLoad } from './physics/types';
import { profileToRigidUnit } from './vehicles/adapter';
import type { VehicleProfile } from './vehicles/types';

export interface Placement {
  u: number;
  v: number;
  rotated: boolean;
  /** Klarar alla kända gränser */
  allowed: boolean;
  /** Minsta relativa marginal till axel-/gruppgräns i detta läge */
  margin: number;
}

const EPS = 1e-6;

export function bestPlacement(
  v: VehicleProfile,
  items: CargoItem[],
  itemId: string,
  o: {
    roadClass: RoadClass;
    lifted: string[];
    extraLoads?: PointLoad[];
    doubleDeck?: DoubleDeckConfig | null;
    thermoWall?: ThermoWallConfig | null;
  },
  /** Extra villkor för ett läge, t.ex. att kollit kan föras in genom en öppning (spelets åtkomstregel) */
  accept?: (u: number, v: number, rotated: boolean) => boolean,
): Placement | null {
  const item = items.find((i) => i.id === itemId);
  if (!item) return null;
  const space = cargoSpaceOf(v);
  const unit = profileToRigidUnit(v);
  const others = items.filter((i) => i.loaded && i.id !== itemId);
  const placeOpts = { doubleDeck: o.doubleDeck, thermoWall: o.thermoWall };
  const equipLoads: PointLoad[] = [
    ...(o.extraLoads ?? []),
    ...doubleDeckBeamLoads(v, o.doubleDeck),
    ...thermoWallLoad(v, o.thermoWall),
  ];
  const wallSpan = o.thermoWall?.enabled
    ? thermoWallSpan({ ...o.thermoWall, u_m: clampThermoWallU(o.thermoWall.u_m, space.length) })
    : null;
  let best: (Placement & { contacts: number }) | null = null;

  for (const rotated of [false, true]) {
    const probe = { ...item, rotated, loaded: true };
    const f0 = footprint({ ...probe, u: 0, v: 0 });
    const lu = f0.u1 - f0.u0;
    const lv = f0.v1 - f0.v0;
    if (lu > space.length + EPS || lv > space.width + EPS) continue;
    const us = new Set<number>([0, snapCm(space.length - lu)]);
    if (wallSpan) {
      // Lägg till kandidatlägen direkt dikt framför och bakom en 2-zons mellanvägg
      us.add(snapCm(Math.max(0, wallSpan.u0 - lu)));
      us.add(snapCm(Math.min(space.length - lu, wallSpan.u1)));
    }
    const vs = new Set<number>([0, snapCm(space.width - lv), snapCm((space.width - lv) / 2)]);
    for (const o2 of others) {
      const g = footprint(o2);
      us.add(snapCm(g.u1));
      us.add(snapCm(g.u0 - lu));
      us.add(snapCm(g.u0));
      vs.add(snapCm(g.v1));
      vs.add(snapCm(g.v0 - lv));
      vs.add(snapCm(g.v0));
    }
    for (const u of us)
      for (const w of vs) {
        if (!canPlace(probe, u, w, others, space, rotated, placeOpts)) continue;
        if (accept && !accept(u, w, rotated)) continue;
        const placed = { ...probe, u, v: w };
        const baseL = itemsToLoads(v, [...others, placed]);
        const e = fastEvaluate(v, unit, equipLoads.length ? [...baseL, ...equipLoads] : baseL, o);
        const allowed = isAllowed(e, true);
        const margin = minAxleMargin(e, true);
        // Kontaktytor: väggar och grannar kant i kant (kompakt, lättare att lastsäkra)
        const fp = footprint(placed);
        let contacts = 0;
        if (fp.u0 < EPS) contacts++;
        if (fp.v0 < EPS) contacts++;
        if (Math.abs(fp.v1 - space.width) < 0.01) contacts++;
        for (const o2 of others) {
          const g = footprint(o2);
          const overlapV = Math.min(fp.v1, g.v1) - Math.max(fp.v0, g.v0) > 0.05;
          const overlapU = Math.min(fp.u1, g.u1) - Math.max(fp.u0, g.u0) > 0.05;
          if (overlapV && (Math.abs(fp.u0 - g.u1) < 0.01 || Math.abs(fp.u1 - g.u0) < 0.01)) contacts++;
          if (overlapU && (Math.abs(fp.v0 - g.v1) < 0.01 || Math.abs(fp.v1 - g.v0) < 0.01)) contacts++;
        }
        const cand = { u, v: w, rotated, allowed, margin, contacts };
        const better =
          !best ||
          (cand.allowed && !best.allowed) ||
          (cand.allowed === best.allowed &&
            (cand.margin > best.margin + 1e-6 ||
              (Math.abs(cand.margin - best.margin) <= 1e-6 && (cand.contacts > best.contacts || (cand.contacts === best.contacts && cand.u < best.u - EPS)))));
        if (better) best = cand;
      }
  }
  if (!best) return null;
  const { contacts: _c, ...p } = best;
  void _c;
  return p;
}
