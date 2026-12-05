/**
 * Applikationstillstånd med ångra/gör om. Ren reducer (testbar utan React).
 */
import type { DoubleDeckConfig } from '../cargo/doubleDeck';
import type { RoadClass, Scenario } from '../cargo/scenario';
import type { ThermoWallConfig } from '../cargo/thermoWall';
import type { CargoItem } from '../cargo/types';
import type { HctPresetId } from '../physics/multiArticulation';
import { hasPowertrainOverride, type PowertrainOverride } from '../physics/powertrain';
import type { LoadableTrailerKey, TrailerChassisOverride, TruckChassisOverride } from '../vehicles/chassisLab';

export interface DocState {
  scenario: Scenario;
}

export interface HistoryState {
  past: Scenario[];
  present: Scenario;
  future: Scenario[];
  selectedId: string | null;
}

export type UnitKind = 'truck' | 'trailer';

export type Action =
  | { type: 'select'; id: string | null }
  | { type: 'updateItem'; id: string; patch: Partial<CargoItem> }
  | { type: 'addItem'; item: CargoItem }
  | { type: 'removeItem'; id: string }
  | { type: 'setItems'; items: CargoItem[] }
  | { type: 'setTrailer'; trailerId: Scenario['trailerId']; customTrailerId?: string | null; trailerItems?: CargoItem[] }
  | { type: 'updateTrailerItem'; id: string; patch: Partial<CargoItem> }
  | { type: 'addTrailerItem'; item: CargoItem }
  | { type: 'removeTrailerItem'; id: string }
  | { type: 'setTrailerItems'; items: CargoItem[] }
  | {
      type: 'setHctPreset';
      presetId: HctPresetId | null;
      customSemiIds?: Record<string, string> | null;
      unitItems?: Record<string, CargoItem[]>;
    }
  | { type: 'setHctSlotSemi'; slotId: string; semiId: string | null }
  | { type: 'updateHctUnitItem'; unitId: string; id: string; patch: Partial<CargoItem> }
  | { type: 'addHctUnitItem'; unitId: string; item: CargoItem }
  | { type: 'removeHctUnitItem'; unitId: string; id: string }
  | { type: 'setHctUnitItems'; unitId: string; items: CargoItem[] }
  | {
      type: 'applyTrainSplit';
      truckItems?: CargoItem[];
      trailerItems?: CargoItem[];
      hctUnitItems?: Record<string, CargoItem[]>;
    }
  | { type: 'moveItemUnit'; id: string; from: UnitKind; to: UnitKind; patch?: Partial<CargoItem> }
  | { type: 'moveItemAnyUnit'; id: string; fromUnit: string; toUnit: string; patch?: Partial<CargoItem> }
  | { type: 'setCouplingPos'; couplingPos_m: number | null }
  | { type: 'setTruckChassis'; override: TruckChassisOverride | undefined; replace?: boolean }
  | { type: 'setTrailerChassis'; trailerId: LoadableTrailerKey; override: TrailerChassisOverride | undefined; replace?: boolean }
  | { type: 'resetChassisLab'; scope?: 'all' | 'truck' | LoadableTrailerKey }
  | { type: 'setDoubleDeck'; unit: UnitKind; config: DoubleDeckConfig | null; replace?: boolean }
  | { type: 'setThermoWall'; unit: UnitKind; config: ThermoWallConfig | null; replace?: boolean }
  | { type: 'setEcasOffset'; offset_mm: number; replace?: boolean }
  | { type: 'setPowertrainLab'; override: PowertrainOverride | undefined; replace?: boolean }
  | { type: 'setRoadClass'; roadClass: RoadClass }
  | { type: 'toggleLift'; axleId: string }
  | { type: 'setName'; name: string }
  | { type: 'load'; scenario: Scenario }
  /** Ladda utan ångrahistorik (byte mellan uppdrag och fritt läge) */
  | { type: 'reset'; scenario: Scenario }
  | { type: 'undo' }
  | { type: 'redo' };

const HISTORY_LIMIT = 200;

export function initHistory(s: Scenario): HistoryState {
  return { past: [], present: s, future: [], selectedId: null };
}

function commit(h: HistoryState, next: Scenario, replace = false): HistoryState {
  if (next === h.present) return h;
  if (replace) {
    return {
      ...h,
      present: { ...next, updatedAt: new Date().toISOString() },
      future: [],
    };
  }
  return {
    ...h,
    past: [...h.past, h.present].slice(-HISTORY_LIMIT),
    present: { ...next, updatedAt: new Date().toISOString() },
    future: [],
  };
}

export function reducer(h: HistoryState, a: Action): HistoryState {
  const s = h.present;
  switch (a.type) {
    case 'select':
      return { ...h, selectedId: a.id };
    case 'updateItem':
      return commit(h, { ...s, items: s.items.map((i) => (i.id === a.id ? { ...i, ...a.patch } : i)) });
    case 'addItem':
      return { ...commit(h, { ...s, items: [...s.items, a.item] }), selectedId: a.item.id };
    case 'removeItem':
      return { ...commit(h, { ...s, items: s.items.filter((i) => i.id !== a.id) }), selectedId: null };
    case 'setItems':
      return commit(h, { ...s, items: a.items });
    case 'setTrailer': {
      const nextId = a.trailerId ?? null;
      const nextCustomId = nextId === null ? null : (a.customTrailerId ?? null);
      const nextTrailerItems =
        a.trailerItems !== undefined ? a.trailerItems : nextId === null ? [] : (s.trailerItems ?? []).map((i) => ({ ...i, loaded: false }));
      return {
        ...commit(h, {
          ...s,
          trailerId: nextId,
          customTrailerId: nextCustomId,
          trailerItems: nextTrailerItems,
          hctPresetId: null,
          customSemiIds: null,
        }),
        selectedId: null,
      };
    }
    case 'updateTrailerItem':
      return commit(h, { ...s, trailerItems: (s.trailerItems ?? []).map((i) => (i.id === a.id ? { ...i, ...a.patch } : i)) });
    case 'addTrailerItem':
      return { ...commit(h, { ...s, trailerItems: [...(s.trailerItems ?? []), a.item] }), selectedId: a.item.id };
    case 'removeTrailerItem':
      return { ...commit(h, { ...s, trailerItems: (s.trailerItems ?? []).filter((i) => i.id !== a.id) }), selectedId: null };
    case 'setTrailerItems':
      return commit(h, { ...s, trailerItems: a.items });
    case 'setHctPreset': {
      const nextPreset = a.presetId ?? null;
      const nextUnits = a.unitItems !== undefined ? a.unitItems : nextPreset === null ? {} : (s.hctUnitItems ?? {});
      const nextCustomSemis =
        nextPreset === null
          ? null
          : a.customSemiIds !== undefined
            ? a.customSemiIds
            : nextPreset === s.hctPresetId
              ? (s.customSemiIds ?? null)
              : null;
      return {
        ...commit(h, {
          ...s,
          hctPresetId: nextPreset,
          customSemiIds: nextCustomSemis,
          hctUnitItems: nextUnits,
          ...(nextPreset ? { trailerId: null, customTrailerId: null } : {}),
        }),
        selectedId: null,
      };
    }
    case 'setHctSlotSemi': {
      if (!s.hctPresetId) return h;
      const nextMap = { ...(s.customSemiIds ?? {}) };
      if (a.semiId) nextMap[a.slotId] = a.semiId;
      else delete nextMap[a.slotId];
      const cleaned = Object.keys(nextMap).length > 0 ? nextMap : null;
      return commit(h, { ...s, customSemiIds: cleaned });
    }
    case 'updateHctUnitItem': {
      const prevMap = s.hctUnitItems ?? {};
      const list = (prevMap[a.unitId] ?? []).map((i) => (i.id === a.id ? { ...i, ...a.patch } : i));
      return commit(h, { ...s, hctUnitItems: { ...prevMap, [a.unitId]: list } });
    }
    case 'addHctUnitItem': {
      const prevMap = s.hctUnitItems ?? {};
      const list = [...(prevMap[a.unitId] ?? []), a.item];
      return { ...commit(h, { ...s, hctUnitItems: { ...prevMap, [a.unitId]: list } }), selectedId: a.item.id };
    }
    case 'removeHctUnitItem': {
      const prevMap = s.hctUnitItems ?? {};
      const list = (prevMap[a.unitId] ?? []).filter((i) => i.id !== a.id);
      return { ...commit(h, { ...s, hctUnitItems: { ...prevMap, [a.unitId]: list } }), selectedId: null };
    }
    case 'setHctUnitItems': {
      const prevMap = s.hctUnitItems ?? {};
      return commit(h, { ...s, hctUnitItems: { ...prevMap, [a.unitId]: a.items } });
    }
    case 'applyTrainSplit': {
      const next: Scenario = {
        ...s,
        ...(a.truckItems !== undefined ? { items: a.truckItems } : {}),
        ...(a.trailerItems !== undefined ? { trailerItems: a.trailerItems } : {}),
        ...(a.hctUnitItems !== undefined ? { hctUnitItems: { ...(s.hctUnitItems ?? {}), ...a.hctUnitItems } } : {}),
      };
      return { ...commit(h, next), selectedId: null };
    }
    case 'moveItemUnit': {
      if (a.from === a.to) return h;
      const src = a.from === 'truck' ? s.items : (s.trailerItems ?? []);
      const found = src.find((i) => i.id === a.id);
      if (!found) return h;
      const moved: CargoItem = { ...found, loaded: false, u: 0, v: 0, w: 0, ...a.patch };
      if (a.from === 'truck') {
        return {
          ...commit(h, { ...s, items: s.items.filter((i) => i.id !== a.id), trailerItems: [...(s.trailerItems ?? []), moved] }),
          selectedId: moved.id,
        };
      }
      return {
        ...commit(h, { ...s, trailerItems: (s.trailerItems ?? []).filter((i) => i.id !== a.id), items: [...s.items, moved] }),
        selectedId: moved.id,
      };
    }
    case 'moveItemAnyUnit': {
      if (a.fromUnit === a.toUnit) return h;
      const getList = (uid: string): CargoItem[] =>
        uid === 'truck' ? s.items : uid === 'trailer' ? (s.trailerItems ?? []) : (s.hctUnitItems?.[uid] ?? []);
      const src = getList(a.fromUnit);
      const found = src.find((i) => i.id === a.id);
      if (!found) return h;
      const moved: CargoItem = { ...found, loaded: false, u: 0, v: 0, w: 0, ...a.patch };
      const setList = (base: Scenario, uid: string, list: CargoItem[]): Scenario =>
        uid === 'truck'
          ? { ...base, items: list }
          : uid === 'trailer'
            ? { ...base, trailerItems: list }
            : { ...base, hctUnitItems: { ...(base.hctUnitItems ?? {}), [uid]: list } };
      let next = setList(s, a.fromUnit, src.filter((i) => i.id !== a.id));
      next = setList(next, a.toUnit, [...getList(a.toUnit), moved]);
      return { ...commit(h, next), selectedId: moved.id };
    }
    case 'setCouplingPos':
      return commit(h, { ...s, couplingPos_m: a.couplingPos_m });
    case 'setTruckChassis': {
      const prevLab = s.chassisLab;
      const nextLab = { ...(prevLab ?? {}), truck: a.override };
      if (!nextLab.truck) delete nextLab.truck;
      const hasAny = Boolean(nextLab.truck || (nextLab.trailer && Object.keys(nextLab.trailer).length > 0));
      const nextScenario: Scenario = hasAny ? { ...s, chassisLab: nextLab } : (() => {
        const { chassisLab: _drop, ...rest } = s;
        return rest;
      })();
      return commit(h, nextScenario, Boolean(a.replace));
    }
    case 'setTrailerChassis': {
      const prevLab = s.chassisLab;
      const nextTr = { ...(prevLab?.trailer ?? {}) };
      if (a.override) nextTr[a.trailerId] = a.override;
      else delete nextTr[a.trailerId];
      const nextLab = { ...(prevLab ?? {}), ...(Object.keys(nextTr).length > 0 ? { trailer: nextTr } : {}) };
      if (Object.keys(nextTr).length === 0) delete nextLab.trailer;
      const hasAny = Boolean(nextLab.truck || (nextLab.trailer && Object.keys(nextLab.trailer).length > 0));
      const nextScenario: Scenario = hasAny ? { ...s, chassisLab: nextLab } : (() => {
        const { chassisLab: _drop, ...rest } = s;
        return rest;
      })();
      return commit(h, nextScenario, Boolean(a.replace));
    }
    case 'resetChassisLab': {
      if (!s.chassisLab) return h;
      const scope = a.scope ?? 'all';
      if (scope === 'all') {
        const { chassisLab: _drop, ...rest } = s;
        return commit(h, rest);
      }
      if (scope === 'truck') {
        const { truck: _drop, ...restLab } = s.chassisLab;
        const hasTrailer = Boolean(restLab.trailer && Object.keys(restLab.trailer).length > 0);
        if (!hasTrailer) {
          const { chassisLab: _d, ...rest } = s;
          return commit(h, rest);
        }
        return commit(h, { ...s, chassisLab: restLab });
      }
      const nextTr = { ...(s.chassisLab.trailer ?? {}) };
      delete nextTr[scope];
      const nextLab = { ...s.chassisLab, ...(Object.keys(nextTr).length > 0 ? { trailer: nextTr } : {}) };
      if (Object.keys(nextTr).length === 0) delete nextLab.trailer;
      const hasAny = Boolean(nextLab.truck || nextLab.trailer);
      if (!hasAny) {
        const { chassisLab: _d, ...rest } = s;
        return commit(h, rest);
      }
      return commit(h, { ...s, chassisLab: nextLab });
    }
    case 'setDoubleDeck':
      return commit(
        h,
        a.unit === 'truck' ? { ...s, doubleDeck: a.config } : { ...s, trailerDoubleDeck: a.config },
        Boolean(a.replace),
      );
    case 'setThermoWall':
      return commit(
        h,
        a.unit === 'truck' ? { ...s, thermoWall: a.config } : { ...s, trailerThermoWall: a.config },
        Boolean(a.replace),
      );
    case 'setEcasOffset':
      return commit(h, { ...s, ecasOffset_mm: a.offset_mm }, Boolean(a.replace));
    case 'setPowertrainLab': {
      if (hasPowertrainOverride(a.override)) {
        return commit(h, { ...s, powertrainLab: a.override }, Boolean(a.replace));
      }
      if (!s.powertrainLab) return h;
      const { powertrainLab: _drop, ...rest } = s;
      return commit(h, rest, Boolean(a.replace));
    }
    case 'setRoadClass':
      return commit(h, { ...s, roadClass: a.roadClass });
    case 'toggleLift':
      return commit(h, {
        ...s,
        liftedAxles: s.liftedAxles.includes(a.axleId) ? s.liftedAxles.filter((x) => x !== a.axleId) : [...s.liftedAxles, a.axleId],
      });
    case 'setName':
      return commit(h, { ...s, name: a.name });
    case 'load':
      return { past: [...h.past, h.present].slice(-HISTORY_LIMIT), present: a.scenario, future: [], selectedId: null };
    case 'reset':
      return initHistory(a.scenario);
    case 'undo': {
      const prev = h.past[h.past.length - 1];
      if (!prev) return h;
      return { ...h, past: h.past.slice(0, -1), present: prev, future: [h.present, ...h.future] };
    }
    case 'redo': {
      const next = h.future[0];
      if (!next) return h;
      return { ...h, past: [...h.past, h.present], present: next, future: h.future.slice(1) };
    }
  }
}

// ---------- Lagring (localStorage, robust mot blockerad lagring) ----------
export const KEYS = {
  current: 'stls.current.v1',
  scenarios: 'stls.scenarios.v1',
  vehicles: 'stls.vehicles.v1',
  customTrailers: 'stls.customTrailers.v1',
  customSemis: 'stls.customSemis.v1',
  cargoPresets: 'stls.cargoPresets.v1',
  measurements: 'stls.measurements.v1',
  defaultVehicle: 'stls.defaultVehicle.v1',
  missions: 'stls.missions.v1',
  trackRecords: 'stls.trackRecords.v1',
};

export function readJson<T>(key: string, fallback: T): T {
  try {
    const t = localStorage.getItem(key);
    return t ? (JSON.parse(t) as T) : fallback;
  } catch {
    return fallback;
  }
}

export function writeJson(key: string, value: unknown): boolean {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

export function downloadJson(filename: string, data: unknown): void {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
