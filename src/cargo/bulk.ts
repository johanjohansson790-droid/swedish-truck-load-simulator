/**
 * Snabbåtgärder på hela lasten. Alla funktioner är rena (returnerar ny lista) och ändrar
 * aldrig fysiken – resultatet analyseras som vanligt.
 */
import type { VehicleProfile } from '../vehicles/types';
import { layoutRows, packRows, type Orientation } from './packing';
import { cargoSpaceOf, makePallet } from './scenario';
import { footprint, type CargoItem, type CargoKind } from './types';

export type FillResult = { ok: true; items: CargoItem[] } | { ok: false; error: string; max: number };

/**
 * Skapa `count` pallar av en typ, packade i rader mot framstammen, centrerade i sidled.
 * Returnerar fel (och högsta antal som får plats) om de inte ryms.
 */
export function fillPallets(v: VehicleProfile, kind: CargoKind, count: number, massEach: number, orientation: Orientation): FillResult {
  const space = cargoSpaceOf(v);
  const n = Math.max(0, Math.floor(count));
  const fits = (k: number) => {
    const pallets = Array.from({ length: k }, (_, i) => makePallet(kind, massEach, 0, 0, `Pall ${i + 1}`));
    const rows = packRows(pallets, orientation, space.width);
    if (!rows) return null;
    const length = rows.reduce((s, r) => s + r.depth, 0);
    return length <= space.length + 1e-9 ? layoutRows(rows, 0, space.width) : null;
  };
  const items = fits(n);
  if (items) return { ok: true, items };
  let max = n;
  while (max > 0 && !fits(max)) max--;
  return {
    ok: false,
    max,
    error: `${n} pallar får inte plats ${orientation === 'length' ? 'längsgående' : 'tvärgående'} – högst ${max}.`,
  };
}

/** Sätt samma vikt på alla lastade kollin. */
export function setAllMass(items: CargoItem[], mass: number): CargoItem[] {
  const m = Math.max(0, mass);
  return items.map((i) => (i.loaded ? { ...i, mass: m } : i));
}

/** Fördela en totalvikt jämnt över alla lastade kollin (avrundat till hela kg, resten på de första). */
export function distributeTotal(items: CargoItem[], total: number): CargoItem[] {
  const loaded = items.filter((i) => i.loaded);
  if (!loaded.length) return items;
  const t = Math.max(0, Math.round(total));
  const each = Math.floor(t / loaded.length);
  let rest = t - each * loaded.length;
  return items.map((i) => {
    if (!i.loaded) return i;
    const extra = rest > 0 ? 1 : 0;
    rest -= extra;
    return { ...i, mass: each + extra };
  });
}

/**
 * Numrera lossningsstopp rad för rad bakifrån: raden närmast bakdörren blir stopp 1.
 * Kollin räknas till samma rad om deras främre kant ligger inom 5 cm från varandra.
 */
export function stopsByRowFromRear(items: CargoItem[]): CargoItem[] {
  const loaded = items.filter((i) => i.loaded);
  const fronts = [...new Set(loaded.map((i) => Math.round(footprint(i).u0 * 100)))].sort((a, b) => b - a);
  const rows: number[] = [];
  for (const f of fronts) if (!rows.some((r) => Math.abs(r - f) <= 5)) rows.push(f);
  const stopOf = (i: CargoItem) => {
    const f = Math.round(footprint(i).u0 * 100);
    return rows.findIndex((r) => Math.abs(r - f) <= 5) + 1;
  };
  return items.map((i) => (i.loaded ? { ...i, stop: stopOf(i) } : i));
}

export function clearStops(items: CargoItem[]): CargoItem[] {
  return items.map((i) => ({ ...i, stop: null }));
}
