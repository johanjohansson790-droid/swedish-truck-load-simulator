/**
 * Flyttbar 2-zons isolerad mellanvägg (skiljevägg i takskena) & temperaturzoner för FNA/FRC-skåp.
 *
 * Ren TypeScript-modul (noll UI-/3D-beroenden).
 * OBS – proveniens: väggvikt (65 kg), tjocklek (8 cm) och låskraft i skena (800 daN) är UPPSKATTADE typvärden
 * (`status: 'estimated'`) för isolerade skåpbilar som CMO123 (karosskod BA/04).
 */
import { DEFAULT_FLOOR_HEIGHT_M } from './scenario';
import { EPS } from './collision';
import { footprint, type CargoItem, type TempZone } from './types';
import type { PointLoad } from '../physics/types';
import { kgToN, mmToM } from '../physics/units';
import type { VehicleProfile } from '../vehicles/types';

export const THERMO_WALL_MODEL = {
  /** Skiljeväggens isolerade tjocklek [m] */
  thickness_m: 0.08,
  /** Uppskattad egenvikt för isolerad skiljevägg inkl. tätningar & takvagn [kg] */
  mass_kg: 65,
  /** Relativ tyngdpunktshöjd i skåpet (0–1 av skåphöjden) */
  cogHeightRel: 0.52,
  /** Låskraft för fastlåst mellanvägg i sidoväggsskenor [daN] (typvärde, 800 daN = 8 000 N) */
  blockingCapacity_daN: 800,
  /** Minsta avstånd från framstam respektive bakdörrar [m] */
  minMargin_m: 0.9,
  source: 'Uppskattade typvärden för 2-zons skiljevägg i FRC/FNA-skåp (status: estimated)',
} as const;

export interface TempZoneMeta {
  id: TempZone;
  label: string;
  short: string;
  tempText: string;
  color: string;
}

export const TEMP_ZONES: Record<TempZone, TempZoneMeta> = {
  frozen: { id: 'frozen', label: 'Frys (−20 °C)', short: 'Frys', tempText: '−20 °C', color: '#38bdf8' },
  chilled: { id: 'chilled', label: 'Kyl (+4 °C)', short: 'Kyl', tempText: '+4 °C', color: '#34d399' },
  ambient: { id: 'ambient', label: 'Torr / Omgivning', short: 'Torr', tempText: '+10 °C', color: '#94a3b8' },
  heated: { id: 'heated', label: 'Värme (+18 °C)', short: 'Värme', tempText: '+18 °C', color: '#fb923c' },
};

export interface ThermoWallConfig {
  enabled: boolean;
  /** Skiljeväggens centrumposition längs lastutrymmet från framstammen [m] */
  u_m: number;
  /** Temperaturzon i främre utrymmet (u < u_m) */
  frontZone: TempZone;
  /** Temperaturzon i bakre utrymmet (u > u_m) */
  rearZone: TempZone;
  /** Låst i sidoväggarnas skenor (ger förstängningsstöd i securing.ts) */
  lockedInRails: boolean;
  /** Märkt låskapacitet enligt väggens/skenans typskylt [daN], null/utelämnad = okänd (använder typvärde 800 daN) */
  ratedCapacity_daN?: number | null;
}

export interface ThermoProblem {
  itemId: string;
  kind: 'wall_collision' | 'wrong_temp_zone';
  message: string;
}

export function clampThermoWallU(u_m: number, length_m: number): number {
  const lo = Math.min(THERMO_WALL_MODEL.minMargin_m, length_m * 0.25);
  const hi = Math.max(lo, length_m - THERMO_WALL_MODEL.minMargin_m);
  return Math.round(Math.min(hi, Math.max(lo, u_m)) * 100) / 100;
}

export function defaultThermoWall(length_m: number, enabled = false): ThermoWallConfig {
  return {
    enabled,
    u_m: clampThermoWallU(length_m * 0.5, length_m),
    frontZone: 'frozen',
    rearZone: 'chilled',
    lockedInRails: true,
  };
}

export function thermoWallSpan(cfg: ThermoWallConfig): { u0: number; u1: number } {
  const half = THERMO_WALL_MODEL.thickness_m / 2;
  return { u0: cfg.u_m - half, u1: cfg.u_m + half };
}

/** Vilken temperaturzon som gäller vid längdkoordinat `uCenter` [m]. */
export function zoneAtU(uCenter: number, cfg: ThermoWallConfig): TempZone {
  return uCenter <= cfg.u_m ? cfg.frontZone : cfg.rearZone;
}

/** Mellanväggens punktlast [N] i fordonets koordinater (påverkar axeltryck och tyngdpunkt). */
export function thermoWallLoad(v: VehicleProfile, cfg: ThermoWallConfig | null | undefined): PointLoad[] {
  if (!cfg?.enabled) return [];
  const x0 = mmToM(v.cargoSpace.front_mm);
  const floorY = v.cargoSpace.floorHeight_mm === null ? DEFAULT_FLOOR_HEIGHT_M : mmToM(v.cargoSpace.floorHeight_mm);
  const boxH = v.cargoSpace.height_mm !== null ? mmToM(v.cargoSpace.height_mm) : 2.6;
  const u = clampThermoWallU(cfg.u_m, mmToM(v.cargoSpace.length_mm));
  return [
    {
      id: '__thermo_wall__',
      forceN: kgToN(THERMO_WALL_MODEL.mass_kg),
      x: x0 + u,
      y: 0,
      z: floorY + boxH * THERMO_WALL_MODEL.cogHeightRel,
    },
  ];
}

/** Kontrollera väggkollision samt att kollin med temperaturkrav står i rätt zon. */
export function checkThermoWall(
  items: CargoItem[],
  length_m: number,
  cfg: ThermoWallConfig | null | undefined,
): ThermoProblem[] {
  if (!cfg?.enabled) return [];
  const clamped = { ...cfg, u_m: clampThermoWallU(cfg.u_m, length_m) };
  const span = thermoWallSpan(clamped);
  const out: ThermoProblem[] = [];

  for (const it of items) {
    if (!it.loaded) continue;
    const f = footprint(it);
    if (f.u0 < span.u1 - EPS && f.u1 > span.u0 + EPS) {
      out.push({
        itemId: it.id,
        kind: 'wall_collision',
        message: `${it.name} krockar med skiljeväggen vid u = ${clamped.u_m.toFixed(2).replace('.', ',')} m.`,
      });
      continue;
    }
    if (it.tempZone && it.tempZone !== 'ambient') {
      const uMid = (f.u0 + f.u1) / 2;
      const actual = zoneAtU(uMid, clamped);
      if (actual !== it.tempZone) {
        out.push({
          itemId: it.id,
          kind: 'wrong_temp_zone',
          message: `${it.name} kräver ${TEMP_ZONES[it.tempZone].label}, men står i ${TEMP_ZONES[actual].label}.`,
        });
      }
    }
  }
  return out;
}
