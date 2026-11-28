/**
 * Radpackning av kollin tvärs lastutrymmet. Används av optimeraren och av snabbfyllning.
 */
import type { CargoItem } from './types';

export type Orientation = 'length' | 'cross';

export interface Row {
  items: CargoItem[];
  depth: number;
}

export function dims(i: CargoItem, rotated: boolean) {
  return { du: rotated ? i.width : i.length, dv: rotated ? i.length : i.width };
}

/** Packa i rader tvärs lastutrymmet. Returnerar null om något kolli inte får plats i bredd. */
export function packRows(items: CargoItem[], orientation: Orientation, width: number): Row[] | null {
  const rows: Row[] = [];
  let cur: CargoItem[] = [];
  let usedV = 0;
  let curStop: number | null | undefined = undefined;
  for (const it of items) {
    // Prova vald orientering först, annars den andra.
    let rotated = orientation === 'cross';
    let d = dims(it, rotated);
    if (d.dv > width + 1e-9) {
      rotated = !rotated;
      d = dims(it, rotated);
      if (d.dv > width + 1e-9) return null;
    }
    // Ny rad om bredden tar slut eller om stopp byts (rader blandar inte stopp → enklare lossning)
    if (cur.length && (usedV + d.dv > width + 1e-9 || it.stop !== curStop)) {
      rows.push({ items: cur, depth: Math.max(...cur.map((c) => dims(c, c.rotated).du)) });
      cur = [];
      usedV = 0;
    }
    cur.push({ ...it, rotated });
    usedV += d.dv;
    curStop = it.stop;
  }
  if (cur.length) rows.push({ items: cur, depth: Math.max(...cur.map((c) => dims(c, c.rotated).du)) });
  return rows;
}

/** Placera rader från u = offset. Inom varje rad: tyngst i mitten, centrerad i sidled. */
export function layoutRows(rows: Row[], offset: number, width: number): CargoItem[] {
  const out: CargoItem[] = [];
  let u = offset;
  for (const r of rows) {
    const sorted = [...r.items].sort((a, b) => b.mass - a.mass);
    const order: CargoItem[] = [];
    sorted.forEach((it, k) => (k % 2 === 0 ? order.push(it) : order.unshift(it)));
    const total = order.reduce((s, it) => s + dims(it, it.rotated).dv, 0);
    let v = (width - total) / 2;
    for (const it of order) {
      out.push({ ...it, u: round(u), v: round(v), w: 0 });
      v += dims(it, it.rotated).dv;
    }
    u += r.depth;
  }
  return out;
}

export const round = (m: number) => Math.round(m * 1e4) / 1e4;

