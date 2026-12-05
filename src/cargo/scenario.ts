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
  /** Tillkopplat lastbart typsläp (ekipagelastning) eller bas-preset för egen släpprofil. Saknas/null = solobil. */
  trailerId?: 'box12' | 'box18' | 'full32' | 'full38' | null;
  /** Id för tillkopplad egen släpprofil (sparad lokalt i stls.customTrailers.v1). Saknas/null = inbyggt typsläp. */
  customTrailerId?: string | null;
  /** Kollin i släpets lastutrymme (u/v/w i släpets koordinater) samt släpets kollin på kajen */
  trailerItems?: CargoItem[];
  /** Tillkopplat vändskive-/HCT-ekipage (semi136, nordic27, bdouble32, adouble34). */
  hctPresetId?: HctPresetId | null;
  /** Egna påhängsvagnar per lastbar HCT-enhetsplats (t.ex. { S1: 'SMX34A', S2: 'SMX99B' }). */
  customSemiIds?: Record<string, string> | null;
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

const VALID_ROAD_CLASSES = new Set<RoadClass>(['BK1', 'BK2', 'BK3', 'BK4']);
const VALID_TRAILER_IDS = new Set(['box12', 'box18', 'full32', 'full38']);
const VALID_CARGO_KINDS = new Set<string>([...PALLET_TYPES.map((p) => p.kind), 'colli']);
const VALID_HCT_IDS = new Set<HctPresetId>(['semi136', 'nordic27', 'bdouble32', 'adouble34']);

const isFiniteNum = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);

function sanitizeCargoItem(raw: unknown): CargoItem | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Record<string, unknown>;
  if (typeof o.id !== 'string' || !o.id.trim()) return null;
  if (!isFiniteNum(o.mass) || o.mass <= 0) return null;
  if (!isFiniteNum(o.length) || o.length <= 0 || !isFiniteNum(o.width) || o.width <= 0 || !isFiniteNum(o.height) || o.height <= 0) {
    return null;
  }
  const kind = typeof o.kind === 'string' && VALID_CARGO_KINDS.has(o.kind) ? (o.kind as CargoKind) : 'colli';
  const u = isFiniteNum(o.u) ? o.u : 0;
  const v = isFiniteNum(o.v) ? o.v : 0;
  const w = isFiniteNum(o.w) ? Math.max(0, o.w) : 0;
  const cogHeight = isFiniteNum(o.cogHeight) && o.cogHeight >= 0 ? o.cogHeight : o.height / 2;
  const stop = o.stop === null || o.stop === undefined ? null : isFiniteNum(o.stop) && o.stop >= 1 ? Math.round(o.stop) : null;
  return {
    ...(o as unknown as CargoItem),
    id: o.id,
    name: typeof o.name === 'string' && o.name.trim() ? o.name : 'Kolli',
    kind,
    length: o.length,
    width: o.width,
    height: o.height,
    mass: o.mass,
    cogHeight,
    cogOffsetU: isFiniteNum(o.cogOffsetU) ? o.cogOffsetU : 0,
    cogOffsetV: isFiniteNum(o.cogOffsetV) ? o.cogOffsetV : 0,
    rotated: Boolean(o.rotated),
    u,
    v,
    w,
    loaded: Boolean(o.loaded),
    stop,
    fixed: Boolean(o.fixed),
    stackable: Boolean(o.stackable),
  };
}

export interface SanitizeScenarioResult {
  scenario: Scenario | null;
  warnings: string[];
  droppedItems: number;
}

/**
 * Defensiv validering och sanering av ett scenario från localStorage eller JSON-import.
 * Skyddar mot korrupta fält, okända fordons-ID:n, borttagna HCT-förval eller ogiltiga kollin.
 */
export function sanitizeScenario(
  raw: unknown,
  opts?: {
    validVehicleIds?: readonly string[];
    validCustomTrailerIds?: readonly string[];
    validCustomSemiIds?: readonly string[];
    fallbackVehicleId?: string;
  },
): SanitizeScenarioResult {
  const warnings: string[] = [];
  if (!raw || typeof raw !== 'object') {
    return { scenario: null, warnings: ['Ogiltigt scenario (inte ett JSON-objekt).'], droppedItems: 0 };
  }
  const o = raw as Record<string, unknown>;
  if (o.schemaVersion !== 1 || !Array.isArray(o.items)) {
    return { scenario: null, warnings: ['Ogiltigt scenarioformat (kräver schemaVersion 1 och kollilista).'], droppedItems: 0 };
  }

  let droppedItems = 0;
  const cleanList = (arr: unknown): CargoItem[] => {
    if (!Array.isArray(arr)) return [];
    const out: CargoItem[] = [];
    for (const el of arr) {
      const it = sanitizeCargoItem(el);
      if (it) out.push(it);
      else droppedItems++;
    }
    return out;
  };

  const items = cleanList(o.items);
  if (droppedItems > 0) warnings.push(`${droppedItems} ogiltiga kollin hoppades över.`);

  let vehicleId = typeof o.vehicleId === 'string' && o.vehicleId.trim() ? o.vehicleId : (opts?.fallbackVehicleId ?? 'CMO123');
  if (opts?.validVehicleIds && opts.validVehicleIds.length > 0 && !opts.validVehicleIds.includes(vehicleId)) {
    const fb = opts.fallbackVehicleId ?? opts.validVehicleIds[0]!;
    warnings.push(`Okänt fordon "${vehicleId}" ersattes med ${fb}.`);
    vehicleId = fb;
  }

  let roadClass: RoadClass = 'BK1';
  if (typeof o.roadClass === 'string' && VALID_ROAD_CLASSES.has(o.roadClass as RoadClass)) {
    roadClass = o.roadClass as RoadClass;
  } else if (o.roadClass !== undefined) {
    warnings.push(`Okänd bärighetsklass "${String(o.roadClass)}" ersattes med BK1.`);
  }

  let trailerId: Scenario['trailerId'] = null;
  if (o.trailerId != null) {
    if (typeof o.trailerId === 'string' && VALID_TRAILER_IDS.has(o.trailerId)) {
      trailerId = o.trailerId as Scenario['trailerId'];
    } else {
      warnings.push(`Okänt släp "${String(o.trailerId)}" kopplades bort.`);
    }
  }

  let customTrailerId: string | null = null;
  if (o.customTrailerId != null) {
    if (typeof o.customTrailerId === 'string' && o.customTrailerId.trim()) {
      const cid = o.customTrailerId.trim();
      if (opts?.validCustomTrailerIds) {
        if (opts.validCustomTrailerIds.includes(cid)) {
          customTrailerId = cid;
        } else {
          warnings.push(`Okänd egen släpprofil "${cid}" kopplades bort.`);
          trailerId = null;
        }
      } else {
        customTrailerId = cid;
      }
    } else {
      warnings.push(`Okänd egen släpprofil "${String(o.customTrailerId)}" kopplades bort.`);
      trailerId = null;
    }
  }
  if (!trailerId) customTrailerId = null;

  let hctPresetId: HctPresetId | null = null;
  if (o.hctPresetId != null) {
    if (typeof o.hctPresetId === 'string' && VALID_HCT_IDS.has(o.hctPresetId as HctPresetId)) {
      hctPresetId = o.hctPresetId as HctPresetId;
    } else {
      warnings.push(`Okänt HCT-förval "${String(o.hctPresetId)}" kopplades bort.`);
    }
  }

  let customSemiIds: Record<string, string> | null = null;
  if (hctPresetId && o.customSemiIds && typeof o.customSemiIds === 'object' && !Array.isArray(o.customSemiIds)) {
    const cleaned: Record<string, string> = {};
    for (const [slot, val] of Object.entries(o.customSemiIds as Record<string, unknown>)) {
      if (typeof val !== 'string' || !val.trim()) continue;
      const sid = val.trim();
      if (opts?.validCustomSemiIds) {
        if (opts.validCustomSemiIds.includes(sid)) {
          cleaned[slot] = sid;
        } else {
          warnings.push(`Okänd egen påhängsvagn "${sid}" kopplades bort från ${slot}.`);
        }
      } else {
        cleaned[slot] = sid;
      }
    }
    if (Object.keys(cleaned).length > 0) customSemiIds = cleaned;
  }

  const liftedAxles = Array.isArray(o.liftedAxles) ? o.liftedAxles.filter((x): x is string => typeof x === 'string') : [];
  const trailerItems = Array.isArray(o.trailerItems) ? cleanList(o.trailerItems) : undefined;
  let hctUnitItems: Record<string, CargoItem[]> | undefined;
  if (o.hctUnitItems && typeof o.hctUnitItems === 'object' && !Array.isArray(o.hctUnitItems)) {
    hctUnitItems = {};
    for (const [k, v] of Object.entries(o.hctUnitItems as Record<string, unknown>)) {
      if (Array.isArray(v)) hctUnitItems[k] = cleanList(v);
    }
  }

  const scenario: Scenario = {
    ...(o as unknown as Scenario),
    schemaVersion: 1,
    id: typeof o.id === 'string' && o.id.trim() ? o.id : newId('sc'),
    name: typeof o.name === 'string' && o.name.trim() ? o.name : 'Importerat scenario',
    vehicleId,
    roadClass,
    liftedAxles,
    items,
    notes: typeof o.notes === 'string' ? o.notes : '',
    updatedAt: typeof o.updatedAt === 'string' ? o.updatedAt : new Date().toISOString(),
    trailerId,
    customTrailerId,
    ...(trailerItems !== undefined ? { trailerItems } : {}),
    hctPresetId,
    customSemiIds,
    ...(hctUnitItems !== undefined ? { hctUnitItems } : {}),
    couplingPos_m: isFiniteNum(o.couplingPos_m) ? o.couplingPos_m : null,
    ...(isFiniteNum(o.ecasOffset_mm) ? { ecasOffset_mm: o.ecasOffset_mm } : {}),
  };

  return { scenario, warnings, droppedItems };
}
