/**
 * Godsmodell. Positioner i lastutrymmets koordinater [m]:
 *   u: längs lastutrymmet från framväggen (framstam) och bakåt
 *   v: tvärs lastutrymmet från VÄNSTER innervägg (förarsidan) mot höger
 *   w: höjd över lastgolvet (underkant av kollit)
 * Rotation 0: kollits längd längs u. Rotation 90: längd längs v.
 */
export type CargoKind = 'EUR' | 'FIN' | 'HALF' | 'QUARTER' | 'IND' | 'IBC' | 'custom' | 'colli';

export interface CargoItem {
  id: string;
  name: string;
  kind: CargoKind;
  /** Mått [m] i rotation 0: length längs u, width längs v */
  length: number;
  width: number;
  height: number;
  /** Total massa inkl. lastbärare [kg] */
  mass: number;
  /** Tyngdpunktens höjd över kollits underkant [m] */
  cogHeight: number;
  /** Tyngdpunktens förskjutning från fotavtryckets centrum [m] (längs u, v efter rotation) */
  cogOffsetU: number;
  cogOffsetV: number;
  rotated: boolean;
  /** Fotavtryckets minsta hörn [m] */
  u: number;
  v: number;
  w: number;
  loaded: boolean;
  /** Lossningsordning: 1 = lossas först. null = ingen ordning */
  stop: number | null;
  /** Får kollit flyttas av optimeraren? */
  fixed: boolean;
  /** Får gods staplas ovanpå? */
  stackable: boolean;
  /** Fyllnadsgrad för vätskelast (0–1, t.ex. 0,6 = 60 % fylld IBC-tank). Saknas/null eller ≥ 0,98 = inget skvalp. */
  liquidFill?: number | null;
}

export interface PalletType {
  kind: CargoKind;
  name: string;
  length: number;
  width: number;
  /** Lastbärarens egenvikt [kg] (typvärde) */
  tare: number;
}

/** Vanliga lastbärare (nominella mått). Egenvikter är typvärden, kan variera. */
export const PALLET_TYPES: PalletType[] = [
  { kind: 'EUR', name: 'EUR-pall (EPAL 1)', length: 1.2, width: 0.8, tare: 25 },
  { kind: 'FIN', name: 'FIN-pall', length: 1.2, width: 1.0, tare: 30 },
  { kind: 'IND', name: 'Industripall', length: 1.2, width: 1.0, tare: 30 },
  { kind: 'IBC', name: 'IBC-tank 1 000 l (vätska)', length: 1.2, width: 1.0, tare: 60 },
  { kind: 'HALF', name: 'Halvpall', length: 0.8, width: 0.6, tare: 10 },
  { kind: 'QUARTER', name: 'Kvartspall', length: 0.6, width: 0.4, tare: 5 },
];

export interface Footprint {
  u0: number;
  v0: number;
  u1: number;
  v1: number;
}

export function footprint(i: CargoItem): Footprint {
  const lu = i.rotated ? i.width : i.length;
  const lv = i.rotated ? i.length : i.width;
  return { u0: i.u, v0: i.v, u1: i.u + lu, v1: i.v + lv };
}

/** Kollits tyngdpunkt i lastutrymmets koordinater */
export function itemCog(i: CargoItem): { u: number; v: number; w: number } {
  const f = footprint(i);
  return { u: (f.u0 + f.u1) / 2 + i.cogOffsetU, v: (f.v0 + f.v1) / 2 + i.cogOffsetV, w: i.w + i.cogHeight };
}
