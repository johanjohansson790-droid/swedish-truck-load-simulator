/**
 * Flakmeter (LDM, lastmeter), pallplatser och volymutnyttjande – branschens planeringsmått.
 *
 *   LDM för ett golvkolli = längd · bredd / 2,40 m (standardflakets innerbredd). En EUR-pall (1,2 × 0,8 m) = 0,40 LDM.
 *   Staplat gods (w > 0) tar ingen extra golvyta och ökar därför inte golv-LDM.
 *   EUR-pallplatser i lastutrymmet = ⌊L / 1,2⌋ · ⌊B / 0,8⌋ (längsgående, tre i bredd vid B ≥ 2,40 m).
 *
 * Måtten är rena planeringsmått och påverkar aldrig laglighetsbedömningen.
 */
import type { Space } from './collision';
import { footprint, type CargoItem } from './types';

export const LDM_REFERENCE_WIDTH_M = 2.4;
export const EUR_LDM = (1.2 * 0.8) / LDM_REFERENCE_WIDTH_M;

export interface DeckUtilization {
  /** Golv-LDM för lastade golvkollin [m] */
  floorLdm: number;
  /** Lastutrymmets kapacitet i LDM (L · B / 2,40) */
  deckLdm: number;
  /** Längsta upptagna längd från framstammen (max u1) [m] */
  occupiedLength_m: number;
  deckLength_m: number;
  /** Golv-LDM uttryckt i EUR-pallekvivalenter (LDM / 0,40) */
  eurEquivalents: number;
  /** EUR-pallplatser i lastutrymmet (längsgående) */
  eurSlots: number;
  /** Skrymmande volym (yttermått) [m³] */
  volume_m3: number;
  /** Lastutrymmets volym [m³], null om höjden är okänd */
  deckVolume_m3: number | null;
  payload_kg: number;
  /** Fordonets/släpets högsta lastvikt [kg], null om okänd */
  maxPayload_kg: number | null;
  /** Andel av golvytan [0–1] */
  floorShare: number;
  /** Andel av högsta lastvikt [0–1], null om okänd */
  massShare: number | null;
  count: number;
}

export function eurSlots(space: Pick<Space, 'length' | 'width'>): number {
  return Math.floor(space.length / 1.2 + 1e-9) * Math.floor(space.width / 0.8 + 1e-9);
}

export function deckUtilization(items: CargoItem[], space: Space, maxPayload_kg: number | null = null): DeckUtilization {
  const loaded = items.filter((i) => i.loaded);
  let floorArea = 0;
  let occupied = 0;
  let volume = 0;
  let payload = 0;
  for (const it of loaded) {
    const f = footprint(it);
    const a = (f.u1 - f.u0) * (f.v1 - f.v0);
    if (it.w <= 1e-6) floorArea += a;
    occupied = Math.max(occupied, f.u1);
    volume += a * it.height;
    payload += it.mass;
  }
  const floorLdm = floorArea / LDM_REFERENCE_WIDTH_M;
  const deckLdm = (space.length * space.width) / LDM_REFERENCE_WIDTH_M;
  return {
    floorLdm,
    deckLdm,
    occupiedLength_m: occupied,
    deckLength_m: space.length,
    eurEquivalents: floorLdm / EUR_LDM,
    eurSlots: eurSlots(space),
    volume_m3: volume,
    deckVolume_m3: space.height === null ? null : space.length * space.width * space.height,
    payload_kg: payload,
    maxPayload_kg,
    floorShare: deckLdm > 0 ? floorLdm / deckLdm : 0,
    massShare: maxPayload_kg !== null && maxPayload_kg > 0 ? payload / maxPayload_kg : null,
    count: loaded.length,
  };
}

/** Summera flera lastbärare (bil + släp) till ett ekipage. */
export function combineUtilization(parts: DeckUtilization[]): DeckUtilization {
  const sum = (f: (d: DeckUtilization) => number) => parts.reduce((s, d) => s + f(d), 0);
  const deckLdm = sum((d) => d.deckLdm);
  const floorLdm = sum((d) => d.floorLdm);
  const payload = sum((d) => d.payload_kg);
  const maxKnown = parts.every((d) => d.maxPayload_kg !== null);
  const maxPayload = maxKnown ? sum((d) => d.maxPayload_kg!) : null;
  const volKnown = parts.every((d) => d.deckVolume_m3 !== null);
  return {
    floorLdm,
    deckLdm,
    occupiedLength_m: sum((d) => d.occupiedLength_m),
    deckLength_m: sum((d) => d.deckLength_m),
    eurEquivalents: floorLdm / EUR_LDM,
    eurSlots: sum((d) => d.eurSlots),
    volume_m3: sum((d) => d.volume_m3),
    deckVolume_m3: volKnown ? sum((d) => d.deckVolume_m3!) : null,
    payload_kg: payload,
    maxPayload_kg: maxPayload,
    floorShare: deckLdm > 0 ? floorLdm / deckLdm : 0,
    massShare: maxPayload !== null && maxPayload > 0 ? payload / maxPayload : null,
    count: sum((d) => d.count),
  };
}
