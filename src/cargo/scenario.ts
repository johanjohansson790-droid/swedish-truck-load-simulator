import type { PointLoad } from '../physics/types';
import type { HctPresetId } from '../physics/multiArticulation';
import type { PowertrainOverride } from '../physics/powertrain';
import { kgToN, mmToM } from '../physics/units';
import type { ChassisLabState } from '../vehicles/chassisLab';
import type { VehicleProfile } from '../vehicles/types';
import { PALLET_TYPES, itemCog, type CargoItem, type CargoKind } from './types';
import type { Space } from './collision';
import type { DoubleDeckConfig } from './doubleDeck';
import type { ThermoWallConfig } from './thermoWall';

export type RoadClass = 'BK1' | 'BK2' | 'BK3' | 'BK4';

export interface Scenario {
  schemaVersion: 1;
  id: string;
  name: string;
  vehicleId: string;
  roadClass: RoadClass;
  liftedAxles: string[];
  items: CargoItem[];
  notes: string;
  updatedAt: string;
  /** Tillkopplat lastbart typsläp (ekipagelastning). Saknas/null = solobil. */
  trailerId?: 'box12' | 'box18' | 'full32' | 'full38' | null;
  /** Kollin i släpets lastutrymme (u/v/w i släpets koordinater) samt släpets kollin på kajen */
  trailerItems?: CargoItem[];
  /** Tillkopplat vändskive-/HCT-ekipage (semi136, nordic27, bdouble32, adouble34). */
  hctPresetId?: HctPresetId | null;
  /** Kollin per lastbar enhet i HCT-ekipaget (t.ex. { S1: [...], S2: [...] }) */
  hctUnitItems?: Record<string, CargoItem[]>;
  /** Dragkrokens läge bakom A1 [m] (spelpremiss när fordonsprofilen saknar uppmätt läge) */
  couplingPos_m?: number | null;
  /** Chassi- & axellabb (icke-förstörande axel- och axelgruppsflytt i fritt läge) */
  chassisLab?: ChassisLabState;
  /** Dubbla lastplan (bomplan) på dragbil resp. tillkopplat släp */
  doubleDeck?: DoubleDeckConfig | null;
  trailerDoubleDeck?: DoubleDeckConfig | null;
  /** Flyttbar 2-zons kyl-/värmemellanvägg på dragbil resp. släp */
  thermoWall?: ThermoWallConfig | null;
  trailerThermoWall?: ThermoWallConfig | null;
  /** Aktiv luftfjädring / kajhöjdsreglering (ECAS) vid kajen [mm] (−90..+110 mm) */
  ecasOffset_mm?: number;
  /** Drivlinelabb (icke-förstörande motor-/växellåds-/bakaxelexperiment i fritt läge) */
  powertrainLab?: PowertrainOverride;
}

/** Golvhöjd som används när profilen saknar uppgift (påverkar endast kvasistatiska fall). */
export const DEFAULT_FLOOR_HEIGHT_M = 1.2;

export function cargoSpaceOf(v: VehicleProfile): Space {
  return {
    length: mmToM(v.cargoSpace.length_mm),
    width: mmToM(v.cargoSpace.width_mm),
    height: v.cargoSpace.height_mm === null ? null : mmToM(v.cargoSpace.height_mm),
  };
}

/** Omvandla lastade kollin till punktlaster i fordonskoordinater (SI). */
export function itemsToLoads(v: VehicleProfile, items: CargoItem[]): PointLoad[] {
  const x0 = mmToM(v.cargoSpace.front_mm);
  const halfW = mmToM(v.cargoSpace.width_mm) / 2;
  const floor = v.cargoSpace.floorHeight_mm === null ? DEFAULT_FLOOR_HEIGHT_M : mmToM(v.cargoSpace.floorHeight_mm);
  return items
    .filter((i) => i.loaded)
    .map((i) => {
      const c = itemCog(i);
      return { id: i.id, forceN: kgToN(i.mass), x: x0 + c.u, y: halfW - c.v, z: floor + c.w };
    });
}

let counter = 0;
export function newId(prefix = 'p'): string {
  counter += 1;
  return `${prefix}${Date.now().toString(36)}${counter.toString(36)}`;
}

export function makePallet(kind: CargoKind, mass: number, u = 0, v = 0, name?: string): CargoItem {
  const t = PALLET_TYPES.find((p) => p.kind === kind) ?? PALLET_TYPES[0]!;
  const isIbc = kind === 'IBC';
  const fill = isIbc ? Math.max(0.15, Math.min(1, (mass - t.tare) / 1000)) : null;
  const height = t.height ?? (isIbc ? 1.16 : 1.2);
  const isCyl = t.radius !== undefined;
  const lying = isCyl && t.rollAxis !== undefined && t.rollAxis !== 'none';
  // Homogen cylinder: liggande → TP på radiehöjd; stående → halva höjden. Pallgods: TP på 0,6 m (antagande).
  const cogHeight = isIbc && fill !== null ? 0.16 + 0.5 * fill * 0.98 : isCyl ? (lying ? t.radius! : height / 2) : 0.6;
  return {
    id: newId(),
    name: name ?? t.name,
    kind: t.kind,
    length: t.length,
    width: t.width,
    height,
    mass,
    cogHeight,
    cogOffsetU: 0,
    cogOffsetV: 0,
    rotated: false,
    u,
    v,
    w: 0,
    loaded: true,
    stop: null,
    fixed: false,
    stackable: false,
    ...(isIbc ? { liquidFill: Math.round((fill ?? 0.6) * 100) / 100 } : {}),
    ...(isCyl ? { rollAxis: t.rollAxis ?? 'none', cylinderRadius_m: t.radius!, wedgeHeight_mm: 0, cradleAngle_deg: 0 } : {}),
  };
}

/**
 * Första lastscenariot: 13 EUR-pallar à 900 kg, längsgående (1 200 mm längs flaket),
 * 3 i bredd (3 × 800 = 2 400 mm), lastade mot framstammen. Rad 5 har en pall i mitten.
 */
export function defaultScenarioEAO533(): Scenario {
  const items: CargoItem[] = [];
  const width = 2.5;
  const lateralGap = (width - 3 * 0.8) / 2; // 0,05 m kvar på var sida
  let n = 1;
  for (let row = 0; row < 4; row++)
    for (let col = 0; col < 3; col++) {
      items.push(makePallet('EUR', 900, row * 1.2, lateralGap + col * 0.8, `Pall ${n++}`));
    }
  items.push(makePallet('EUR', 900, 4 * 1.2, (width - 0.8) / 2, `Pall ${n++}`));
  return {
    schemaVersion: 1,
    id: 'default-eao533',
    name: '13 EUR-pallar à 900 kg',
    vehicleId: 'EAO533',
    roadClass: 'BK1',
    liftedAxles: [],
    items,
    notes: '',
    updatedAt: new Date(0).toISOString(),
  };
}

/**
 * CMO123: 18 EUR-pallar, totalt 13 000 kg (722–723 kg per pall), längsgående 3 i bredd, 6 rader mot framstammen.
 */
export function defaultScenarioCMO123(): Scenario {
  const items: CargoItem[] = [];
  const width = 2.45;
  const gap = (width - 3 * 0.8) / 2;
  const total = 13000;
  const each = Math.floor(total / 18);
  let rest = total - each * 18;
  let n = 1;
  for (let row = 0; row < 6; row++)
    for (let col = 0; col < 3; col++) {
      const extra = rest > 0 ? 1 : 0;
      rest -= extra;
      items.push(makePallet('EUR', each + extra, row * 1.2, Math.round((gap + col * 0.8) * 1000) / 1000, `Pall ${n++}`));
    }
  return {
    schemaVersion: 1,
    id: 'default-cmo123',
    name: '18 EUR-pallar, totalt 13 000 kg',
    vehicleId: 'CMO123',
    roadClass: 'BK1',
    liftedAxles: [],
    items,
    notes: '',
    updatedAt: new Date(0).toISOString(),
  };
}

/** Grundscenario för ett fordon (om sådant finns), annars tomt. */
export function defaultScenarioFor(vehicleId: string): Scenario {
  if (vehicleId === 'CMO123') return defaultScenarioCMO123();
  if (vehicleId === 'EAO533') return defaultScenarioEAO533();
  return { schemaVersion: 1, id: `empty-${vehicleId}`, name: 'Tom last', vehicleId, roadClass: 'BK1', liftedAxles: [], items: [], notes: '', updatedAt: new Date(0).toISOString() };
}
