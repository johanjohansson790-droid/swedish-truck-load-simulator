/**
 * Åtgärdsförslag: hur långt kan – eller måste – hela lasten flyttas längs flaket för att alla kända gränser
 * (juridiska och tekniska) ska hållas?
 *
 * Alla lastade, olåsta kollin flyttas lika mycket (som när man skjuter in eller drar fram hela lasten).
 * Förskjutningar prövas i 1 cm-steg inom det lediga utrymmet, med fysikmotor + regelverk (nominella värden).
 * Bruttoviktsgränser påverkas inte av placering – då föreslås avlastning i stället.
 */
import { boxesOverlap, checkPlacement, snapCm } from './cargo/collision';
import { doubleDeckBeamLoads, type DoubleDeckConfig } from './cargo/doubleDeck';
import { cargoSpaceOf, itemsToLoads, type RoadClass } from './cargo/scenario';
import { thermoWallLoad, type ThermoWallConfig } from './cargo/thermoWall';
import { footprint, type CargoItem } from './cargo/types';
import { failingChecks, fastEvaluate, isAllowed, minAxleMargin, type FastEval } from './fastEval';
import type { PointLoad } from './physics/types';
import { profileToRigidUnit } from './vehicles/adapter';
import type { VehicleProfile } from './vehicles/types';

export interface ShiftOption {
  /** Förskjutning [m], positiv = bakåt (mot bakdörren) */
  shift: number;
  axleKg: Record<string, number>;
  grossKg: number;
  /** Minsta relativa marginal till axel-/grupp-gräns */
  minMargin: number;
}

export interface Remedy {
  currentAllowed: boolean;
  /** Ledigt utrymme för hela lasten [m] */
  freeFront: number;
  freeBack: number;
  /** Sammanhängande intervall av tillåtna förskjutningar [m] (närmast nuvarande läge), null om inget finns */
  range: { min: number; max: number } | null;
  /** Kortaste förflyttning som räcker (null om nuvarande läge redan är tillåtet) */
  minimal: ShiftOption | null;
  /** Förskjutningen med störst minsta marginal inom intervallet */
  recommended: ShiftOption | null;
  /** Kortaste förflyttning om framstammen sitter `frontUncertainty` längre fram än antaget (konservativt) */
  minimalIfFrontCloser: number | null;
  frontUncertainty: number;
  /** Om placering inte räcker: kg som måste lastas av för bruttoviktsgränsen */
  unloadKg: number | null;
  /** Gränser som inte kan klaras genom att flytta lasten */
  blocking: string[];
  /**
   * Om ingen förflyttning räcker och bruttovikten inte är problemet: minsta mängd [kg] att lämna kvar av
   * bakersta raden (proportionellt), och vilka kollin raden består av. null om inte heller det räcker.
   */
  removeFromRear: { kg: number; rowMass: number; items: string[] } | null;
}

export function shiftRemedy(
  v: VehicleProfile,
  items: CargoItem[],
  o: {
    roadClass: RoadClass;
    lifted: string[];
    includeTechnical?: boolean;
    extraLoads?: PointLoad[];
    doubleDeck?: DoubleDeckConfig | null;
    thermoWall?: ThermoWallConfig | null;
    couplingBounds?: { minKg?: number; maxKg?: number | null };
  },
): Remedy | null {
  const includeTechnical = o.includeTechnical ?? true;
  const space = cargoSpaceOf(v);
  const movable = items.filter((i) => i.loaded && !i.fixed);
  const fixed = items.filter((i) => i.loaded && i.fixed);
  if (!movable.length) return null;
  const unit = profileToRigidUnit(v);
  const cargoLoads = itemsToLoads(v, items);
  const equipLoads: PointLoad[] = [
    ...doubleDeckBeamLoads(v, o.doubleDeck),
    ...thermoWallLoad(v, o.thermoWall),
  ];
  const extraLoads = [...(o.extraLoads ?? []), ...equipLoads];
  const movableIds = new Set(movable.map((i) => i.id));
  const frontUnc = (v.provenance['cargoSpace.front_mm']?.uncertainty ?? 0) / 1000;
  const hasCouplingAxle = v.axles.some((a) => a.coupling);
  const hasEquipCheck = Boolean(o.thermoWall?.enabled || o.doubleDeck?.enabled);

  const freeFront = snapCm(Math.max(0, Math.min(...movable.map((i) => footprint(i).u0))));
  const freeBack = snapCm(Math.max(0, space.length - Math.max(...movable.map((i) => footprint(i).u1))));

  const evalShift = (s: number, extra = 0): FastEval => {
    const shifted: PointLoad[] = cargoLoads.map((l) => (movableIds.has(l.id) ? { ...l, x: l.x + s + extra } : { ...l, x: l.x + extra }));
    return fastEvaluate(v, unit, extraLoads.length ? [...shifted, ...extraLoads] : shifted, o);
  };
  const collides = (s: number) => {
    if (fixed.length > 0 && movable.some((m) => fixed.some((f) => boxesOverlap({ ...m, u: m.u + s }, f)))) {
      return true;
    }
    if (hasEquipCheck && s !== 0) {
      const shiftedItems = items.map((i) => (i.loaded && !i.fixed ? { ...i, u: snapCm(i.u + s) } : i));
      const probs = checkPlacement(shiftedItems, space, { doubleDeck: o.doubleDeck, thermoWall: o.thermoWall });
      if (probs.some((p) => p.kind !== 'invalid_dimensions')) return true;
    }
    return false;
  };
  const couplingOk = (e: FastEval): boolean => {
    if (!hasCouplingAxle || !o.couplingBounds) return true;
    const kLoad = e.axleKg.K;
    if (kLoad === undefined) return true;
    if (o.couplingBounds.minKg !== undefined && kLoad < o.couplingBounds.minKg) return false;
    if (o.couplingBounds.maxKg != null && kLoad > o.couplingBounds.maxKg) return false;
    return true;
  };

  // Alla förskjutningar i hela cm inom ledigt utrymme
  const shifts: number[] = [];
  for (let c = -Math.round(freeFront * 100); c <= Math.round(freeBack * 100); c++) shifts.push(c / 100);
  const results = shifts.map((s) => {
    const e = collides(s) ? null : evalShift(s);
    return { s, e, ok: e ? isAllowed(e, includeTechnical) && couplingOk(e) : false };
  });
  const at0 = results.find((r) => r.s === 0)!;
  const currentAllowed = at0.ok;
  const toOption = (r: { s: number; e: FastEval | null }): ShiftOption => ({
    shift: r.s,
    axleKg: r.e!.axleKg,
    grossKg: r.e!.grossKg,
    minMargin: minAxleMargin(r.e!, includeTechnical),
  });

  // Bruttoviktsgränser kan inte lösas med förskjutning
  const base = at0.e ?? evalShift(0);
  const f0 = failingChecks(base, includeTechnical);
  const grossFails = f0 === 'invalid' ? [] : f0.filter((c) => c.id.includes('gross'));
  let unloadKg: number | null = null;
  if (grossFails.length) unloadKg = Math.ceil(Math.max(...grossFails.map((c) => c.value.nominal - (c.limit ?? c.value.nominal))));

  // Närmaste tillåtna förskjutning och dess sammanhängande intervall
  const allowedIdx = results.map((r, i) => (r.ok ? i : -1)).filter((i) => i >= 0);
  if (!allowedIdx.length) {
    const blocking =
      f0 === 'invalid'
        ? ['Fysikaliskt orimligt lastfall']
        : f0.map((c) => `${c.label.split(' (')[0]} (${c.status === 'indeterminate' ? 'kan inte fastställas' : 'överskriden'})`);
    // Lämna kvar gods från bakersta raden? (Hjälper mot för tung boggi/bakaxel, inte mot bruttovikt.)
    let removeFromRear: Remedy['removeFromRear'] = null;
    if (unloadKg === null) {
      const loaded = items.filter((i) => i.loaded);
      const maxU0 = Math.max(...loaded.map((i) => footprint(i).u0));
      const row = loaded.filter((i) => footprint(i).u0 >= maxU0 - 0.05);
      const rowMass = row.reduce((a, i) => a + i.mass, 0);
      const ids = new Set(row.map((i) => i.id));
      const evalRemove = (kg: number) => {
        const f = rowMass > 0 ? Math.max(0, 1 - kg / rowMass) : 1;
        const scaled = cargoLoads.map((l) => (ids.has(l.id) ? { ...l, forceN: l.forceN * f } : l));
        return fastEvaluate(v, unit, extraLoads.length ? [...scaled, ...extraLoads] : scaled, o);
      };
      if (rowMass > 0 && isAllowed(evalRemove(rowMass), includeTechnical)) {
        let lo = 0;
        let hi = Math.ceil(rowMass);
        while (hi - lo > 1) {
          const mid = Math.floor((lo + hi) / 2);
          if (isAllowed(evalRemove(mid), includeTechnical)) hi = mid;
          else lo = mid;
        }
        removeFromRear = { kg: hi, rowMass, items: row.map((i) => i.name) };
      }
    }
    return {
      currentAllowed,
      freeFront,
      freeBack,
      range: null,
      minimal: null,
      recommended: null,
      minimalIfFrontCloser: null,
      frontUncertainty: frontUnc,
      unloadKg,
      blocking,
      removeFromRear,
    };
  }
  const i0 = results.indexOf(at0);
  const nearest = allowedIdx.reduce((b, i) => (Math.abs(i - i0) < Math.abs(b - i0) ? i : b), allowedIdx[0]!);
  let lo = nearest;
  let hi = nearest;
  while (lo > 0 && results[lo - 1]!.ok) lo--;
  while (hi < results.length - 1 && results[hi + 1]!.ok) hi++;
  let best = lo;
  for (let i = lo; i <= hi; i++) {
    const m = minAxleMargin(results[i]!.e!, includeTechnical);
    const mb = minAxleMargin(results[best]!.e!, includeTechnical);
    if (m > mb + 1e-9 || (Math.abs(m - mb) <= 1e-9 && Math.abs(results[i]!.s) < Math.abs(results[best]!.s))) best = i;
  }

  // Konservativt: framstammen sitter frontUnc längre fram (all last frontUnc närmare framaxeln)
  let minimalIfFrontCloser: number | null = null;
  if (!currentAllowed && frontUnc > 0) {
    const dir = Math.sign(results[nearest]!.s) || 1;
    for (const r of dir > 0 ? results.filter((x) => x.s >= 0) : [...results.filter((x) => x.s <= 0)].reverse()) {
      if (collides(r.s)) continue;
      if (isAllowed(evalShift(r.s, -frontUnc), includeTechnical)) {
        minimalIfFrontCloser = r.s;
        break;
      }
    }
  }

  return {
    currentAllowed,
    freeFront,
    freeBack,
    range: { min: results[lo]!.s, max: results[hi]!.s },
    minimal: currentAllowed ? null : toOption(results[nearest]!),
    recommended: toOption(results[best]!),
    minimalIfFrontCloser,
    frontUncertainty: frontUnc,
    unloadKg,
    blocking: [],
    removeFromRear: null,
  };
}

/** Flytta alla lastade, olåsta kollin `shift` meter (positiv = bakåt). */
export function applyShift(items: CargoItem[], shift: number): CargoItem[] {
  return items.map((i) => (i.loaded && !i.fixed ? { ...i, u: snapCm(i.u + shift) } : i));
}
