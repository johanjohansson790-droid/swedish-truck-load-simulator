/**
 * Chassi- & axellabb: ren beräkningsmodul för flyttbara axlar och axelgrupper.
 *
 * Principer:
 *  - Icke-förstörande: inbyggda Transportstyrelsen-verifierade fordonsprofiler ändras aldrig;
 *    justeringar lagras som ett överlagrat scenariolager (`ChassisLabState`) och kan återställas med ett klick.
 *  - Exakt Newtonsk tomviktsjämvikt: när axlar flyttas delas tomvikten upp i fjädrad chassi-/skåpmassa
 *    (som ligger kvar i ramens koordinatsystem) och ofjädrad axelmassa (som flyttar med varje axel).
 *    Total tjänstevikt Σ tare_kg bevaras exakt och nya statiska tomviktsreaktioner löses i de nya axellägena.
 *  - Fysisk däckfrigång: inga två intilliggande axlar kan flyttas närmare än `MIN_AXLE_CLEARANCE_MM` (1 020 mm).
 *  - Tydlig proveniens: alla påverkade mått och tomvikter märks som experimentvärden (`calculated`/`preliminary`)
 *    med avvikelse i mm från originalchassit.
 */
import { solveAxleLoads } from '../physics/solver';
import { TRAILER_PRESETS, type TrailerPresetId, type TrailerSpec } from '../physics/trailer';
import { kgToN, nToKg } from '../physics/units';
import { profileToRigidUnit } from './adapter';
import type { Provenance, VehicleProfile } from './types';

export type LoadableTrailerKey = Exclude<TrailerPresetId, 'none'>;

/** Minsta fysiska centrumavstånd mellan två intilliggande fysiska axlar [mm] (för Ø ~1,00 m lastbilsdäck). */
export const MIN_AXLE_CLEARANCE_MM = 1020;

/**
 * Kortaste tillåtna avstånd [mm] från främre axelgruppen till första bakaxeln (kortaste realistiska hjulbas för en
 * tung treaxlig skåpbil). Hindrar orimliga 1,8 m-hjulbaser där lastens tyngdpunkt hamnar bakom bakboggin.
 */
export const MIN_FRONT_TO_REAR_GROUP_MM = 3300;

/** Lag (2001:559) om vägtrafikdefinitioner 2 §: två axlar < 2,0 m = boggi; ≥ 2,0 m = två enkelaxlar. */
export const LEGAL_BOGIE_MAX_SPACING_M = 2.0;

/** Lag (2001:559) om vägtrafikdefinitioner 2 §: tre axlar med ytteravstånd < 5,0 m = trippelaxel. */
export const LEGAL_TRIPLE_MAX_SPACING_M = 5.0;

/** Schabloniserad ofjädrad massa per komplett axelpaket (balk, nav, bromsar, däck & fälg) [kg]. */
export const UNSPRUNG_AXLE_MASS_KG = {
  driven: 950,
  nonDriven: 680,
} as const;

export interface TruckChassisOverride {
  /** Ny längsposition [mm] per axel-id i chassits fasta ramkoordinater (origo = original A1 = 0 mm). */
  axlePositions_mm?: Record<string, number>;
  /** Överskrivning av medstyrning på icke-drivande stödaxel (t.ex. A3 medstyrande vs stel). */
  steeredOverride?: Record<string, boolean>;
  /** Skjutbar vändskiva: ny längsposition [mm] bakom A1 (gäller dragbil med coupling.kind === 'fifth_wheel'). */
  fifthWheelPos_mm?: number;
}

export interface TrailerChassisOverride {
  /** Centralaxelsläp: avstånd kopplingsögla → boggicentrum [m]. */
  hitchToAxle_m?: number;
  /** Fullsläp: avstånd kopplingsögla → främre dollycentrum / vändkrans L_d [m]. */
  dollyHitchToAxle_m?: number;
  /** Fullsläp: avstånd kopplingsögla → bakre boggi-/trippelcentrum (L_d + L_w) [m]. */
  rearAxleCenter_m?: number;
  /** Inbördes axelavstånd inom boggi eller per steg i trippel [m]. */
  bogieSpread_m?: number;
}

export interface ChassisLabState {
  truck?: TruckChassisOverride;
  trailer?: Partial<Record<LoadableTrailerKey, TrailerChassisOverride>>;
}

export type ChassisPresetId =
  | 'original'
  | 'short_city'
  | 'long_wheelbase'
  | 'tight_bogie'
  | 'wide_bogie_20t'
  | 'split_single_2m'
  | 'rigid_tag';

export interface ChassisPreset {
  id: ChassisPresetId;
  label: string;
  short: string;
  description: string;
}

export const CHASSIS_PRESETS: ChassisPreset[] = [
  {
    id: 'original',
    label: 'Original registerchassi',
    short: 'Original',
    description: 'Återställer alla axlar och styrfunktioner till fordonets originalprofil.',
  },
  {
    id: 'short_city',
    label: 'Kort stadsbil (−850 mm boggi)',
    short: 'Kort hjulbas',
    description: 'Skjuter bakboggin framåt för snäv vändradie, ökat baköverhäng och lättare framaxel.',
  },
  {
    id: 'long_wheelbase',
    label: 'Lång hjulbas (+750 mm boggi)',
    short: 'Lång hjulbas',
    description: 'Skjuter bakboggin bakåt för högre bruttotabellgräns, kortare överhäng och mer framaxeltryck.',
  },
  {
    id: 'tight_bogie',
    label: 'Tät boggi (1,15 m · 16 t)',
    short: 'Tät 1,15 m',
    description: 'Minskar boggispridningen under 1,30 m – juridisk boggigräns sjunker till 16 t (BK1/BK4).',
  },
  {
    id: 'wide_bogie_20t',
    label: 'Bred boggi (1,85 m · 20 t)',
    short: 'Bred 1,85 m',
    description: 'Ökar boggispridningen över 1,80 m – juridisk boggigräns höjs till 20 t i BK1/BK4.',
  },
  {
    id: 'split_single_2m',
    label: 'Delad 2,05 m (två enkelaxlar)',
    short: 'Enkelaxlar ≥2 m',
    description: 'Särar bakaxlarna till ≥ 2,0 m – räknas juridiskt som två skilda enkelaxlar (ej boggi) enligt 2001:559.',
  },
  {
    id: 'rigid_tag',
    label: 'Stel stödaxel (ej medstyrande)',
    short: 'Stel boggi',
    description: 'Låser stödaxelns medstyrning så båda bakaxlarna är stela – ger kraftig boggiskrubb i sväng.',
  },
];

export interface AxleBoundsMm {
  min_mm: number;
  max_mm: number;
}

export interface GroupShiftInfo {
  groupId: string;
  label: string;
  axleIds: string[];
  center_mm: number;
  baseCenter_mm: number;
  delta_mm: number;
  minDelta_mm: number;
  maxDelta_mm: number;
}

export interface GroupSpreadInfo {
  groupId: string;
  axleIds: string[];
  current_mm: number;
  base_mm: number;
  min_mm: number;
  max_mm: number;
  stepCount: number;
}

export interface TrailerChassisBounds {
  isFull: boolean;
  boxFront_m: number;
  boxRear_m: number;
  hitchToAxle?: { min: number; max: number; base: number };
  dollyHitchToAxle?: { min: number; max: number; base: number };
  rearAxleCenter?: { min: number; max: number; base: number };
  bogieSpread: { min: number; max: number; base: number };
}

function cloneVehicle(v: VehicleProfile): VehicleProfile {
  return JSON.parse(JSON.stringify(v)) as VehicleProfile;
}

/** Ramens bakre ändpunkt [mm] relativt originalets A1 = 0 mm. */
export function bodyRearEndMm(v: VehicleProfile): number {
  const real = v.axles.filter((a) => !a.coupling);
  const lastAxle = real.length ? Math.max(...real.map((a) => a.position_mm)) : 0;
  const cargoRear = v.cargoSpace.front_mm + v.cargoSpace.length_mm;
  if (v.rearOverhang_mm != null) return Math.max(cargoRear, lastAxle + v.rearOverhang_mm);
  return cargoRear;
}

/** Originalets tomviktstyngdpunkt [mm] och total tomvikt [kg]. */
function baseEmptyMetrics(base: VehicleProfile): { totalKg: number; cogMm: number; momentKgMm: number } {
  let totalKg = 0;
  let momentKgMm = 0;
  for (const a of base.axles) {
    totalKg += a.tare_kg;
    momentKgMm += a.tare_kg * a.position_mm;
  }
  return { totalKg, cogMm: totalKg > 0 ? momentKgMm / totalKg : 0, momentKgMm };
}

/** Ofjädrad axelmassa [kg] skalad så att den aldrig överstiger 45 % av fordonets totala tomvikt. */
function unsprungMassByAxle(base: VehicleProfile): Record<string, number> {
  const { totalKg } = baseEmptyMetrics(base);
  const raw: Record<string, number> = {};
  let sum = 0;
  for (const a of base.axles) {
    const m = a.coupling ? 0 : a.driven ? UNSPRUNG_AXLE_MASS_KG.driven : UNSPRUNG_AXLE_MASS_KG.nonDriven;
    raw[a.id] = m;
    sum += m;
  }
  const cap = totalKg * 0.45;
  const scale = sum > cap && sum > 0 ? cap / sum : 1;
  const out: Record<string, number> = {};
  for (const a of base.axles) out[a.id] = raw[a.id]! * scale;
  return out;
}

/** Aktuella axelpositioner [mm] givet basprofil och ev. override. */
export function truckAxlePositions(base: VehicleProfile, ov?: TruckChassisOverride | null): Record<string, number> {
  const out: Record<string, number> = {};
  for (const a of base.axles) {
    const raw = ov?.axlePositions_mm?.[a.id];
    out[a.id] = typeof raw === 'number' && Number.isFinite(raw) ? Math.round(raw) : a.position_mm;
  }
  return out;
}

/** Rensa bort nycklar som matchar originalet så att `undefined` returneras när inga ändringar finns. */
export function pruneTruckOverride(base: VehicleProfile, ov?: TruckChassisOverride | null): TruckChassisOverride | undefined {
  if (!ov) return undefined;
  const pos: Record<string, number> = {};
  if (ov.axlePositions_mm) {
    for (const a of base.axles) {
      const val = ov.axlePositions_mm[a.id];
      if (typeof val === 'number' && Number.isFinite(val)) {
        const r = Math.round(val);
        if (Math.abs(r - a.position_mm) >= 1) pos[a.id] = r;
      }
    }
  }
  const steered: Record<string, boolean> = {};
  if (ov.steeredOverride) {
    for (const a of base.axles) {
      const val = ov.steeredOverride[a.id];
      if (typeof val === 'boolean' && val !== a.steered) steered[a.id] = val;
    }
  }
  const hasPos = Object.keys(pos).length > 0;
  const hasSteer = Object.keys(steered).length > 0;
  let fifthWheelPos_mm: number | undefined;
  if (
    base.coupling?.kind === 'fifth_wheel' &&
    base.coupling.position_mm != null &&
    typeof ov.fifthWheelPos_mm === 'number' &&
    Number.isFinite(ov.fifthWheelPos_mm)
  ) {
    const r = Math.round(ov.fifthWheelPos_mm);
    if (Math.abs(r - base.coupling.position_mm) >= 1) fifthWheelPos_mm = r;
  }
  if (!hasPos && !hasSteer && fifthWheelPos_mm === undefined) return undefined;
  return {
    ...(hasPos ? { axlePositions_mm: pos } : {}),
    ...(hasSteer ? { steeredOverride: steered } : {}),
    ...(fifthWheelPos_mm !== undefined ? { fifthWheelPos_mm } : {}),
  };
}

export function hasTruckChassisOverride(base: VehicleProfile, ov?: TruckChassisOverride | null): boolean {
  return pruneTruckOverride(base, ov) !== undefined;
}

/**
 * Tillåtna fysiska gränser [mm] för varje enskild axel givet grannaxlarnas aktuella lägen,
 * chassiramen och stabilitetskravet att den tomma bilens tyngdpunkt alltid ligger mellan främre och bakre stödgrupp.
 */
export function truckAxleBounds(base: VehicleProfile, ov?: TruckChassisOverride | null): Record<string, AxleBoundsMm> {
  const pos = truckAxlePositions(base, ov);
  const sorted = [...base.axles].sort((a, b) => a.position_mm - b.position_mm);
  const rearEnd = bodyRearEndMm(base);
  const { cogMm } = baseEmptyMetrics(base);
  const frontGroup = base.groups[0];
  const rearGroup = base.groups[base.groups.length - 1];
  const frontIds = new Set(frontGroup?.axleIds ?? [sorted[0]!.id]);
  const rearIds = new Set(rearGroup?.axleIds ?? []);

  // Främre stödgrupps max så att tomt chassi inte tippar framåt, samt bakre stödgrupps min så att det inte tippar bakåt
  const frontStabilityMax = Math.round(cogMm - 450);
  const rearStabilityMin = Math.round(cogMm + 450);
  const maxRearAllowed = Math.max(rearEnd - 500, Math.max(...sorted.map((a) => a.position_mm)));

  const bounds: Record<string, AxleBoundsMm> = {};
  const frontPositions = sorted.filter((a) => frontIds.has(a.id)).map((a) => pos[a.id]!);
  const rearPositions = sorted.filter((a) => !frontIds.has(a.id)).map((a) => pos[a.id]!);
  const lastFrontPos = frontPositions.length ? Math.max(...frontPositions) : pos[sorted[0]!.id]!;
  const firstRearPos = rearPositions.length ? Math.min(...rearPositions) : Infinity;
  for (let i = 0; i < sorted.length; i++) {
    const a = sorted[i]!;
    const prev = i > 0 ? sorted[i - 1]! : null;
    const next = i + 1 < sorted.length ? sorted[i + 1]! : null;

    let min_mm = prev ? pos[prev.id]! + MIN_AXLE_CLEARANCE_MM : a.position_mm - 450;
    let max_mm = next ? pos[next.id]! - MIN_AXLE_CLEARANCE_MM : maxRearAllowed;

    if (frontIds.has(a.id)) {
      min_mm = Math.max(min_mm, a.position_mm - 450);
      max_mm = Math.min(max_mm, frontStabilityMax, a.position_mm + 1400, firstRearPos - MIN_FRONT_TO_REAR_GROUP_MM);
    } else {
      // Kortaste realistiska hjulbas: varje bakaxel minst MIN_FRONT_TO_REAR_GROUP_MM bakom främre axelgruppen
      min_mm = Math.max(min_mm, lastFrontPos + MIN_FRONT_TO_REAR_GROUP_MM);
    }
    if (rearIds.has(a.id) && rearIds.size === 1) {
      min_mm = Math.max(min_mm, rearStabilityMin);
    } else if (rearIds.has(a.id) && rearIds.size >= 2) {
      // Sista axeln i bakgruppen måste ligga tillräckligt långt bakom tom-TP så att bakgruppen behåller positiv hävarm
      if (i === sorted.length - 1) min_mm = Math.max(min_mm, rearStabilityMin);
    }

    // Säkerställ att nuvarande läge alltid ligger i intervallet (t.ex. om en anpassad profil har snäva originalmått)
    const cur = pos[a.id]!;
    if (min_mm > max_mm) {
      min_mm = Math.min(cur, a.position_mm);
      max_mm = Math.max(cur, a.position_mm);
    } else {
      min_mm = Math.min(min_mm, cur);
      max_mm = Math.max(max_mm, cur);
    }
    bounds[a.id] = { min_mm: Math.round(min_mm), max_mm: Math.round(max_mm) };
  }
  return bounds;
}

/** Beräkna gruppens mittpunkt och tillåten förskjutning Δ [mm] för hela axelgruppen som en enhet. */
export function truckGroupShiftInfo(
  base: VehicleProfile,
  ov: TruckChassisOverride | null | undefined,
  groupId: string,
): GroupShiftInfo | null {
  const g = base.groups.find((x) => x.id === groupId);
  if (!g || g.axleIds.length === 0) return null;
  const pos = truckAxlePositions(base, ov);
  const sortedAll = [...base.axles].sort((a, b) => a.position_mm - b.position_mm);
  const gAxles = g.axleIds
    .map((id) => base.axles.find((a) => a.id === id)!)
    .filter(Boolean)
    .sort((a, b) => a.position_mm - b.position_mm);
  if (!gAxles.length) return null;

  const firstId = gAxles[0]!.id;
  const lastId = gAxles[gAxles.length - 1]!.id;
  const firstIdx = sortedAll.findIndex((a) => a.id === firstId);
  const lastIdx = sortedAll.findIndex((a) => a.id === lastId);
  const prevOutside = firstIdx > 0 ? sortedAll[firstIdx - 1]! : null;
  const nextOutside = lastIdx + 1 < sortedAll.length ? sortedAll[lastIdx + 1]! : null;

  const rearEnd = bodyRearEndMm(base);
  const { cogMm } = baseEmptyMetrics(base);
  const maxRearAllowed = Math.max(rearEnd - 500, Math.max(...sortedAll.map((a) => a.position_mm)));

  const curFirst = pos[firstId]!;
  const curLast = pos[lastId]!;
  const baseFirst = gAxles[0]!.position_mm;
  const baseLast = gAxles[gAxles.length - 1]!.position_mm;
  const curCenter = Math.round((curFirst + curLast) / 2);
  const baseCenter = Math.round((baseFirst + baseLast) / 2);

  let minFirst = prevOutside ? pos[prevOutside.id]! + MIN_FRONT_TO_REAR_GROUP_MM : baseFirst - 450;
  let maxLast = nextOutside ? pos[nextOutside.id]! - MIN_FRONT_TO_REAR_GROUP_MM : maxRearAllowed;

  if (g.id === base.groups[0]?.id) {
    maxLast = Math.min(maxLast, Math.round(cogMm - 450), baseLast + 1400);
  } else if (g.id === base.groups[base.groups.length - 1]?.id) {
    // Gruppens centrum måste ligga bakom tom-TP med minst 450 mm marginal
    const halfSpan = (curLast - curFirst) / 2;
    minFirst = Math.max(minFirst, Math.round(cogMm + 450 - halfSpan));
  }

  const minDeltaFromCur = minFirst - curFirst;
  const maxDeltaFromCur = maxLast - curLast;
  const minDelta_mm = Math.round(Math.min(0, curCenter - baseCenter + minDeltaFromCur));
  const maxDelta_mm = Math.round(Math.max(0, curCenter - baseCenter + maxDeltaFromCur));

  return {
    groupId: g.id,
    label: g.label,
    axleIds: gAxles.map((a) => a.id),
    center_mm: curCenter,
    baseCenter_mm: baseCenter,
    delta_mm: curCenter - baseCenter,
    minDelta_mm,
    maxDelta_mm,
  };
}

/** Beräkna nuvarande och tillåten inbördes boggispridning (yttre avstånd mellan första och sista axel i gruppen) [mm]. */
export function truckGroupSpreadInfo(
  base: VehicleProfile,
  ov: TruckChassisOverride | null | undefined,
  groupId: string,
): GroupSpreadInfo | null {
  const g = base.groups.find((x) => x.id === groupId);
  if (!g || g.axleIds.length < 2) return null;
  const pos = truckAxlePositions(base, ov);
  const sortedAll = [...base.axles].sort((a, b) => a.position_mm - b.position_mm);
  const gAxles = g.axleIds
    .map((id) => base.axles.find((a) => a.id === id)!)
    .filter(Boolean)
    .sort((a, b) => a.position_mm - b.position_mm);
  const stepCount = gAxles.length - 1;
  const firstIdx = sortedAll.findIndex((a) => a.id === gAxles[0]!.id);
  const lastIdx = sortedAll.findIndex((a) => a.id === gAxles[gAxles.length - 1]!.id);
  const prevOutside = firstIdx > 0 ? sortedAll[firstIdx - 1]! : null;
  const nextOutside = lastIdx + 1 < sortedAll.length ? sortedAll[lastIdx + 1]! : null;
  const rearEnd = bodyRearEndMm(base);
  const maxRearAllowed = Math.max(rearEnd - 500, Math.max(...sortedAll.map((a) => a.position_mm)));

  const minBound = prevOutside ? pos[prevOutside.id]! + MIN_FRONT_TO_REAR_GROUP_MM : -450;
  const maxBound = nextOutside ? pos[nextOutside.id]! - MIN_FRONT_TO_REAR_GROUP_MM : maxRearAllowed;
  const availableSpan = Math.max(MIN_AXLE_CLEARANCE_MM * stepCount, maxBound - minBound);
  const min_mm = MIN_AXLE_CLEARANCE_MM * stepCount;
  const max_mm = Math.min(stepCount === 1 ? 2400 : 5200, Math.round(availableSpan));
  const current_mm = Math.round(pos[gAxles[gAxles.length - 1]!.id]! - pos[gAxles[0]!.id]!);
  const base_mm = Math.round(gAxles[gAxles.length - 1]!.position_mm - gAxles[0]!.position_mm);

  return {
    groupId: g.id,
    axleIds: gAxles.map((a) => a.id),
    current_mm,
    base_mm,
    min_mm: Math.min(min_mm, current_mm),
    max_mm: Math.max(max_mm, current_mm),
    stepCount,
  };
}

/** Flytta en enskild axel till målposition [mm], avklippt mot grannaxlar och chassiramen. */
export function moveTruckAxle(
  base: VehicleProfile,
  current: TruckChassisOverride | undefined,
  axleId: string,
  target_mm: number,
): TruckChassisOverride | undefined {
  const bounds = truckAxleBounds(base, current);
  const b = bounds[axleId];
  if (!b) return pruneTruckOverride(base, current);
  const clamped = Math.round(Math.min(b.max_mm, Math.max(b.min_mm, target_mm)));
  const nextPos = { ...truckAxlePositions(base, current), [axleId]: clamped };
  return pruneTruckOverride(base, { ...current, axlePositions_mm: nextPos });
}

/** Flytta en hel axelgrupp till ny avvikelse `targetDelta_mm` från originalgruppens mittpunkt (bevarar intern boggispridning). */
export function moveTruckGroupToDelta(
  base: VehicleProfile,
  current: TruckChassisOverride | undefined,
  groupId: string,
  targetDelta_mm: number,
): TruckChassisOverride | undefined {
  const info = truckGroupShiftInfo(base, current, groupId);
  if (!info) return pruneTruckOverride(base, current);
  const clampedDelta = Math.round(Math.min(info.maxDelta_mm, Math.max(info.minDelta_mm, targetDelta_mm)));
  const shiftFromCur = clampedDelta - info.delta_mm;
  const pos = truckAxlePositions(base, current);
  for (const id of info.axleIds) pos[id] = Math.round(pos[id]! + shiftFromCur);
  return pruneTruckOverride(base, { ...current, axlePositions_mm: pos });
}

/** Ändra inbördes axelavstånd (ytteravstånd) inom en fleraxlig grupp kring gruppens mittpunkt (eller låst första axel). */
export function setTruckGroupSpread(
  base: VehicleProfile,
  current: TruckChassisOverride | undefined,
  groupId: string,
  targetSpread_mm: number,
  anchor: 'center' | 'first' = 'center',
): TruckChassisOverride | undefined {
  const info = truckGroupSpreadInfo(base, current, groupId);
  if (!info) return pruneTruckOverride(base, current);
  const spread = Math.round(Math.min(info.max_mm, Math.max(info.min_mm, targetSpread_mm)));
  const pos = truckAxlePositions(base, current);
  const sortedAll = [...base.axles].sort((a, b) => a.position_mm - b.position_mm);
  const firstIdx = sortedAll.findIndex((a) => a.id === info.axleIds[0]!);
  const lastIdx = sortedAll.findIndex((a) => a.id === info.axleIds[info.axleIds.length - 1]!);
  const prevOutside = firstIdx > 0 ? sortedAll[firstIdx - 1]! : null;
  const nextOutside = lastIdx + 1 < sortedAll.length ? sortedAll[lastIdx + 1]! : null;
  const rearEnd = bodyRearEndMm(base);
  const maxRearAllowed = Math.max(rearEnd - 500, Math.max(...sortedAll.map((a) => a.position_mm)));
  const minBound = prevOutside ? pos[prevOutside.id]! + MIN_FRONT_TO_REAR_GROUP_MM : -450;
  const maxBound = nextOutside ? pos[nextOutside.id]! - MIN_FRONT_TO_REAR_GROUP_MM : maxRearAllowed;

  const curFirst = pos[info.axleIds[0]!]!;
  const curLast = pos[info.axleIds[info.axleIds.length - 1]!]!;
  const center = (curFirst + curLast) / 2;

  let newFirst = anchor === 'first' ? curFirst : center - spread / 2;
  let newLast = newFirst + spread;
  if (newFirst < minBound) {
    newFirst = minBound;
    newLast = newFirst + spread;
  }
  if (newLast > maxBound) {
    newLast = maxBound;
    newFirst = Math.max(minBound, newLast - spread);
  }
  const actualSpread = newLast - newFirst;
  for (let i = 0; i < info.axleIds.length; i++) {
    const t = info.stepCount > 0 ? i / info.stepCount : 0;
    pos[info.axleIds[i]!] = Math.round(newFirst + actualSpread * t);
  }
  return pruneTruckOverride(base, { ...current, axlePositions_mm: pos });
}

/** Växla om en bakre icke-drivande axel (t.ex. stödaxel A3) är medstyrande eller stel. */
export function setTruckAxleSteered(
  base: VehicleProfile,
  current: TruckChassisOverride | undefined,
  axleId: string,
  steered: boolean,
): TruckChassisOverride | undefined {
  const nextSteered = { ...(current?.steeredOverride ?? {}), [axleId]: steered };
  return pruneTruckOverride(base, { ...current, steeredOverride: nextSteered });
}

export interface FifthWheelBoundsMm {
  min_mm: number;
  max_mm: number;
  base_mm: number;
  current_mm: number;
  /** Aktuellt läge framför (+) eller bakom (−) bakre axelgruppens centrum [mm] */
  leadAheadOfBogie_mm: number;
}

/**
 * Tillåtet slaglängdsintervall för skjutbar vändskiva [mm] bakom A1.
 * Returnerar null för fordon utan vändskiva (t.ex. skåpbil med dragkrok).
 */
export function fifthWheelBoundsMm(
  base: VehicleProfile,
  ov?: TruckChassisOverride | null,
): FifthWheelBoundsMm | null {
  if (base.coupling?.kind !== 'fifth_wheel' || base.coupling.position_mm == null) return null;
  const pos = truckAxlePositions(base, ov);
  const frontGroup = base.groups[0];
  const rearGroup = base.groups[base.groups.length - 1];
  const frontPos = (frontGroup?.axleIds ?? []).map((id) => pos[id]!).filter(Number.isFinite);
  const rearPos = (rearGroup?.axleIds ?? []).map((id) => pos[id]!).filter(Number.isFinite);
  if (!frontPos.length || !rearPos.length) return null;
  const frontMax = Math.max(...frontPos);
  const rearFirst = Math.min(...rearPos);
  const rearLast = Math.max(...rearPos);
  const rearCenter = Math.round((rearFirst + rearLast) / 2);
  const base_mm = Math.round(base.coupling.position_mm);
  const min_mm = Math.round(Math.min(base_mm, Math.max(frontMax + 2400, rearCenter - 900)));
  const max_mm = Math.round(Math.max(base_mm, Math.min(rearLast - 350, rearCenter + 250)));
  const rawCur =
    typeof ov?.fifthWheelPos_mm === 'number' && Number.isFinite(ov.fifthWheelPos_mm)
      ? Math.round(ov.fifthWheelPos_mm)
      : base_mm;
  const current_mm = Math.min(max_mm, Math.max(min_mm, rawCur));
  return {
    min_mm,
    max_mm,
    base_mm,
    current_mm,
    leadAheadOfBogie_mm: rearCenter - current_mm,
  };
}

/** Flytta skjutbar vändskiva till ny position [mm] bakom A1 (klipps mot fysiskt slaglängdsintervall). */
export function setTruckFifthWheelPos(
  base: VehicleProfile,
  current: TruckChassisOverride | undefined,
  target_mm: number,
): TruckChassisOverride | undefined {
  const b = fifthWheelBoundsMm(base, current);
  if (!b) return pruneTruckOverride(base, current);
  const clamped = Math.round(Math.min(b.max_mm, Math.max(b.min_mm, target_mm)));
  return pruneTruckOverride(base, { ...current, fifthWheelPos_mm: clamped });
}

/** Bygg färdigt experimentsnabbval för dragbilens chassi. */
export function truckPresetOverride(base: VehicleProfile, presetId: ChassisPresetId): TruckChassisOverride | undefined {
  if (presetId === 'original') return undefined;
  const rearGroup = base.groups[base.groups.length - 1];
  const tagAxle = base.axles.find((a) => a.role === 'tag' || (!a.driven && a.id !== base.axles[0]?.id));
  if (!rearGroup) return undefined;

  switch (presetId) {
    case 'short_city':
      return moveTruckGroupToDelta(base, undefined, rearGroup.id, -850);
    case 'long_wheelbase':
      return moveTruckGroupToDelta(base, undefined, rearGroup.id, 750);
    case 'tight_bogie':
      return setTruckGroupSpread(base, undefined, rearGroup.id, 1150, 'center');
    case 'wide_bogie_20t':
      return setTruckGroupSpread(base, undefined, rearGroup.id, 1850, 'center');
    case 'split_single_2m':
      return setTruckGroupSpread(base, undefined, rearGroup.id, 2050, 'center');
    case 'rigid_tag':
      return tagAxle ? setTruckAxleSteered(base, undefined, tagAxle.id, false) : undefined;
  }
}

/**
 * Tillämpa chassi- och axeländringar på en fordonsprofil (icke-förstörande).
 * Räknar om statiska tomvikter per axel med exakt Newtonsk kraft- och momentjämvikt
 * (fast fjädrad ram-/skåpmassa + flyttbara ofjädrade axlar) och märker påverkad proveniens.
 */
export function applyTruckChassisOverride(base: VehicleProfile, override?: TruckChassisOverride | null): VehicleProfile {
  const clean = pruneTruckOverride(base, override);
  const out = cloneVehicle(base);
  if (!clean) return out;

  const basePositions = Object.fromEntries(base.axles.map((a) => [a.id, a.position_mm]));
  const baseRearEnd = bodyRearEndMm(base);
  const { totalKg: baseTotalTare, momentKgMm: baseMomentKgMm } = baseEmptyMetrics(base);
  const unsprung = unsprungMassByAxle(base);

  // 1. Applicera positioner i strikt stigande ordning med fysisk däckfrigång
  const posMovedIds = new Set<string>();
  const sorted = [...out.axles].sort((a, b) => a.position_mm - b.position_mm);
  for (let i = 0; i < sorted.length; i++) {
    const ax = sorted[i]!;
    const target = clean.axlePositions_mm?.[ax.id];
    if (typeof target === 'number' && Number.isFinite(target)) {
      let clamped = Math.round(target);
      if (i > 0) clamped = Math.max(clamped, sorted[i - 1]!.position_mm + MIN_AXLE_CLEARANCE_MM);
      if (Math.abs(clamped - ax.position_mm) >= 1) {
        ax.position_mm = clamped;
        posMovedIds.add(ax.id);
      }
    }
  }

  // 2. Applicera ev. styrbarhetsändring på stödaxel
  if (clean.steeredOverride) {
    for (const ax of out.axles) {
      const st = clean.steeredOverride[ax.id];
      if (typeof st === 'boolean' && st !== ax.steered) {
        ax.steered = st;
        out.provenance[`axles.${ax.id}.steered`] = {
          status: 'preliminary',
          source: 'Axellabb (experimentläge)',
          note: st ? 'Ändrad till medstyrande axel i Axellabbet (ej registervärde).' : 'Låst till stel axel i Axellabbet (ej registervärde).',
        };
      }
    }
  }

  // 3. Om någon axel flyttats: räkna om statiska tomviktsreaktioner och bakre överhäng
  if (posMovedIds.size > 0) {
    let newMomentKgMm = baseMomentKgMm;
    for (const ax of out.axles) {
      const dxMm = ax.position_mm - basePositions[ax.id]!;
      newMomentKgMm += (unsprung[ax.id] ?? 0) * dxMm;
    }
    const newCogM = baseTotalTare > 0 ? newMomentKgMm / baseTotalTare / 1000 : 0;

    // Lös statisk tomviktsjämvikt vid de nya axellägena med samma fördelningsmodell (grupp-/tabellmodell)
    const zeroTareProfile = cloneVehicle(out);
    for (const ax of zeroTareProfile.axles) ax.tare_kg = 0;
    const unit = profileToRigidUnit(zeroTareProfile);
    const cogY = (out.weights.tareCogLateral_mm ?? 0) / 1000;
    const cogZ = (out.weights.tareCogHeight_mm ?? 1000) / 1000;

    try {
      const sol = solveAxleLoads(
        unit,
        [{ id: '__chassis_lab_tare__', forceN: kgToN(baseTotalTare), x: newCogM, y: cogY, z: cogZ }],
        { lifted: out.weights.tareMeasuredWithLifted },
      );
      if (sol.valid) {
        const rawKg = out.axles.map((ax) => {
          const r = sol.axles.find((x) => x.id === ax.id);
          return Math.max(0, r ? nToKg(r.loadN) : 0);
        });
        const rounded = rawKg.map((x) => Math.round(x));
        const targetSum = Math.round(baseTotalTare);
        const diff = targetSum - rounded.reduce((s, x) => s + x, 0);
        if (diff !== 0) {
          let heaviestIdx = 0;
          for (let i = 1; i < rounded.length; i++) if (rounded[i]! > rounded[heaviestIdx]!) heaviestIdx = i;
          rounded[heaviestIdx] = Math.max(0, rounded[heaviestIdx]! + diff);
        }
        for (let i = 0; i < out.axles.length; i++) {
          const ax = out.axles[i]!;
          ax.tare_kg = rounded[i]!;
          out.provenance[`axles.${ax.id}.tare_kg`] = {
            status: 'calculated',
            source: 'Axellabb (omräknad tomviktsjämvikt)',
            note: 'Beräknad ur originalchassits tomviktstyngdpunkt (fast ram/skåp + flyttbar ofjädrad axelmassa). Ej uppmätt registervärde.',
            uncertainty: base.provenance[`axles.${ax.id}.tare_kg`]?.uncertainty ?? base.uncertainty.tarePerAxle_kg,
          };
        }
      }
    } catch {
      // Skulle ytterlighetsgeometri fallera, behåll oförändrad tomvikt (bättre än krasch)
    }

    // Uppdatera bakre överhäng så att skåp, ram och bakstam står helt stilla medan axlarna glider inunder
    const realAxles = out.axles.filter((a) => !a.coupling);
    const newLastAxleMm = realAxles.length ? Math.max(...realAxles.map((a) => a.position_mm)) : 0;
    out.rearOverhang_mm = Math.max(0, Math.round(baseRearEnd - newLastAxleMm));

    for (const ax of out.axles) {
      if (!posMovedIds.has(ax.id)) continue;
      const dx = ax.position_mm - basePositions[ax.id]!;
      const sign = dx > 0 ? '+' : '';
      const prov: Provenance = {
        status: 'preliminary',
        source: 'Axellabb (experimentläge)',
        note: `Flyttad ${sign}${dx} mm från originalchassi (${basePositions[ax.id]} mm → ${ax.position_mm} mm). Ej registervärde.`,
        uncertainty: base.uncertainty.axlePosition_mm,
      };
      out.provenance[`axles.${ax.id}.position_mm`] = prov;
    }
    out.provenance.rearOverhang_mm = {
      status: 'calculated',
      source: 'Axellabb (experimentläge)',
      note: 'Omräknat bakre överhäng vid oförändrad skåp- och ramlängd.',
    };
  }

  // 4. Skjutbar vändskiva (på dragbil med coupling.kind === 'fifth_wheel')
  if (clean.fifthWheelPos_mm !== undefined && out.coupling?.kind === 'fifth_wheel' && base.coupling?.position_mm != null) {
    const fwBounds = fifthWheelBoundsMm(base, clean);
    const nextPos = fwBounds ? fwBounds.current_mm : Math.round(clean.fifthWheelPos_mm);
    const dx = nextPos - base.coupling.position_mm;
    if (Math.abs(dx) >= 1) {
      out.coupling.position_mm = nextPos;
      const sign = dx > 0 ? '+' : '';
      out.provenance['coupling.position_mm'] = {
        status: 'preliminary',
        source: 'Axellabb (skjutbar vändskiva)',
        note: `Vändskiva flyttad ${sign}${dx} mm (${base.coupling.position_mm} mm → ${nextPos} mm bakom A1).`,
      };
    }
  }

  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// Släpets axel- och chassigränser

/** Minsta avstånd [m] från släpets sista axel till skåpets bakkant (hjulet får aldrig sticka ut bakom skåpet). */
const TRAILER_REAR_AXLE_MARGIN_M = 0.8;
/** Minsta avstånd [m] från dragöglan till släpets första verkliga axel (dragstång/dollyram). */
const TRAILER_FRONT_AXLE_MIN_M = 1.2;

/**
 * Tillåtna gränser för släpets axelparametrar. Gränserna för gruppernas lägen beror på inbördes axelavstånd
 * (`spread_m`, standard = aktuellt/typvärde) så att ytteraxlarna alltid hamnar inom skåpet och dragstången.
 */
export function trailerChassisBounds(
  id: LoadableTrailerKey,
  spread_m?: number,
  baseSpec?: TrailerSpec | null,
): TrailerChassisBounds {
  const sp = baseSpec ?? TRAILER_PRESETS[id];
  const isFull = sp.kind === 'full_trailer';
  const boxFront_m = sp.drawbarLength_m;
  const boxRear_m = sp.drawbarLength_m + sp.boxLength_m;
  const rearCount = sp.rearBogieAxles ?? 2;
  const spreadMax = isFull && rearCount >= 3 ? 1.75 : 2.25;
  const spreadLo = Math.min(1.02, sp.bogieSpread_m);
  const spreadHi = Math.max(spreadMax, sp.bogieSpread_m);
  const s = Math.min(spreadHi, Math.max(spreadLo, spread_m ?? sp.bogieSpread_m));
  const rearHalf = rearCount >= 3 ? s : s / 2;

  if (isFull) {
    const baseLd = sp.dollyHitchToAxle_m ?? 3.15;
    const baseLw = sp.turntableToRearAxle_m ?? 7.45;
    const baseRear = r2(baseLd + baseLw);
    const rawLdMin = ceil2(Math.max(2.3, TRAILER_FRONT_AXLE_MIN_M + s / 2));
    const rawLdMax = floor2(Math.min(5.2, baseRear - 3.6));
    const rawRearMin = ceil2(Math.max(7.2, baseLd + 3.8));
    const rawRearMax = floor2(boxRear_m - TRAILER_REAR_AXLE_MARGIN_M - rearHalf);
    return {
      isFull: true,
      boxFront_m,
      boxRear_m,
      dollyHitchToAxle: {
        min: Math.min(baseLd, rawLdMin),
        max: Math.max(baseLd, rawLdMax),
        base: baseLd,
      },
      rearAxleCenter: {
        min: Math.min(baseRear, rawRearMin),
        max: Math.max(baseRear, rawRearMax),
        base: baseRear,
      },
      bogieSpread: {
        min: spreadLo,
        max: spreadHi,
        base: sp.bogieSpread_m,
      },
    };
  }

  const rawHtaMin = ceil2(Math.max(3.4, boxFront_m + 1.5, TRAILER_FRONT_AXLE_MIN_M + s / 2));
  const rawHtaMax = floor2(boxRear_m - TRAILER_REAR_AXLE_MARGIN_M - s / 2);
  return {
    isFull: false,
    boxFront_m,
    boxRear_m,
    hitchToAxle: {
      min: Math.min(sp.hitchToAxle_m, rawHtaMin),
      max: Math.max(sp.hitchToAxle_m, rawHtaMax),
      base: sp.hitchToAxle_m,
    },
    bogieSpread: {
      min: spreadLo,
      max: spreadHi,
      base: sp.bogieSpread_m,
    },
  };
}

const r2 = (v: number) => Math.round(v * 100) / 100;
/** Avrunda nedåt/uppåt till hela cm (gränser får aldrig avrundas ut ur det tillåtna området). */
const floor2 = (v: number) => Math.floor(v * 100 + 1e-9) / 100;
const ceil2 = (v: number) => Math.ceil(v * 100 - 1e-9) / 100;
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

export function pruneTrailerOverride(
  id: LoadableTrailerKey,
  ov?: TrailerChassisOverride | null,
  baseSpec?: TrailerSpec | null,
): TrailerChassisOverride | undefined {
  if (!ov) return undefined;
  const b0 = trailerChassisBounds(id, undefined, baseSpec);
  let spread = b0.bogieSpread.base;
  if (typeof ov.bogieSpread_m === 'number' && Number.isFinite(ov.bogieSpread_m)) {
    spread = r2(clamp(ov.bogieSpread_m, b0.bogieSpread.min, b0.bogieSpread.max));
  }
  // Gränser för gruppernas lägen vid den valda spridningen
  const b = trailerChassisBounds(id, spread, baseSpec);
  const out: TrailerChassisOverride = {};
  if (b.isFull) {
    let ld = b.dollyHitchToAxle!.base;
    let rear = b.rearAxleCenter!.base;
    if (typeof ov.dollyHitchToAxle_m === 'number' && Number.isFinite(ov.dollyHitchToAxle_m)) ld = ov.dollyHitchToAxle_m;
    if (typeof ov.rearAxleCenter_m === 'number' && Number.isFinite(ov.rearAxleCenter_m)) rear = ov.rearAxleCenter_m;
    ld = r2(clamp(ld, b.dollyHitchToAxle!.min, b.dollyHitchToAxle!.max));
    rear = r2(clamp(rear, b.rearAxleCenter!.min, b.rearAxleCenter!.max));
    // Garantera minst 3,2 m mellan dollycentrum och bakre boggicentrum (däckfrigång + vändkrans)
    const minSep = Math.max(3.2, spread * 1.8 + 1.1);
    if (rear - ld < minSep) rear = r2(Math.min(b.rearAxleCenter!.max, ld + minSep));
    if (rear - ld < minSep) ld = r2(Math.max(b.dollyHitchToAxle!.min, rear - minSep));

    if (Math.abs(ld - b.dollyHitchToAxle!.base) >= 0.005) out.dollyHitchToAxle_m = ld;
    if (Math.abs(rear - b.rearAxleCenter!.base) >= 0.005) out.rearAxleCenter_m = rear;
    if (Math.abs(spread - b.bogieSpread.base) >= 0.005) out.bogieSpread_m = spread;
  } else {
    let hta = b.hitchToAxle!.base;
    if (typeof ov.hitchToAxle_m === 'number' && Number.isFinite(ov.hitchToAxle_m)) hta = ov.hitchToAxle_m;
    hta = r2(clamp(hta, b.hitchToAxle!.min, b.hitchToAxle!.max));
    if (Math.abs(hta - b.hitchToAxle!.base) >= 0.005) out.hitchToAxle_m = hta;
    if (Math.abs(spread - b.bogieSpread.base) >= 0.005) out.bogieSpread_m = spread;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

export function hasTrailerChassisOverride(
  id: LoadableTrailerKey,
  ov?: TrailerChassisOverride | null,
  baseSpec?: TrailerSpec | null,
): boolean {
  return pruneTrailerOverride(id, ov, baseSpec) !== undefined;
}

export function hasAnyChassisOverride(
  base: VehicleProfile,
  lab?: ChassisLabState | null,
  trailerId?: LoadableTrailerKey | null,
  baseTrailerSpec?: TrailerSpec | null,
): boolean {
  if (!lab) return false;
  if (hasTruckChassisOverride(base, lab.truck)) return true;
  if (trailerId && hasTrailerChassisOverride(trailerId, lab.trailer?.[trailerId], baseTrailerSpec)) return true;
  return false;
}

/**
 * Applicera axel-/chassiändring på en `TrailerSpec` (används av provkörning, 3D-släp och släpprofil).
 * Skåpet och tyngdpunkten `hitchToCog_m` står kvar på plats, så statisk stödlast S resp. dollyandel
 * uppdateras automatiskt efter den nya axelgeometrin.
 */
export function applyTrailerSpecOverride(base: TrailerSpec, ov?: TrailerChassisOverride | null): TrailerSpec {
  const clean = pruneTrailerOverride(base.id, ov, base);
  if (!clean) return base;

  const isFull = base.kind === 'full_trailer';
  const bogieSpread_m = clean.bogieSpread_m ?? base.bogieSpread_m;

  if (isFull) {
    const ld = clean.dollyHitchToAxle_m ?? base.dollyHitchToAxle_m ?? 3.15;
    const baseRear = (base.dollyHitchToAxle_m ?? 3.15) + (base.turntableToRearAxle_m ?? 7.45);
    const rearCenter = clean.rearAxleCenter_m ?? baseRear;
    const lw = Math.max(3.0, r2(rearCenter - ld));
    // Momentjämvikt kring bakboggi: frontShare = (rearCenter − c_t) / lw
    const frontAxleShare = clamp((rearCenter - base.hitchToCog_m) / lw, 0.12, 0.88);
    return {
      ...base,
      dollyHitchToAxle_m: ld,
      turntableToRearAxle_m: lw,
      hitchToAxle_m: r2(ld + lw),
      bogieSpread_m,
      frontAxleShare,
      note: `${base.note} (Axellabb: dolly ${ld.toFixed(2)} m, bakboggi ${rearCenter.toFixed(2)} m, spridning ${bogieSpread_m.toFixed(2)} m.)`,
    };
  }

  const hitchToAxle_m = clean.hitchToAxle_m ?? base.hitchToAxle_m;
  // Momentjämvikt kring centralboggi: S = m · (1 − c_t / L_t)
  const couplingLoad_kg = Math.round(base.mass_kg * (1 - base.hitchToCog_m / hitchToAxle_m));
  return {
    ...base,
    hitchToAxle_m,
    bogieSpread_m,
    couplingLoad_kg,
    note: `${base.note} (Axellabb: boggi ${hitchToAxle_m.toFixed(2)} m, spridning ${bogieSpread_m.toFixed(2)} m.)`,
  };
}
