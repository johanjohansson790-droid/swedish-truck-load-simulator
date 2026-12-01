/**
 * Dubbla lastplan (Bomplan / Dubbeldäcksskenor, NTM/Bussbygg-stil) för lastbil och släp.
 *
 * Ren TypeScript-modul (noll UI-/3D-beroenden).
 * OBS – proveniens: bomvikt, balktjocklek och max sektionslast är UPPSKATTADE typvärden (`status: 'estimated'`)
 * för europeiska dubbellastplansskåp, INTE verifierade registeruppgifter.
 *
 * Fysik:
 *  - Varje aktiv bomsektion väger `beamPairMass_kg` (34 kg) på höjd `floorY + deckHeight_m - beamThickness_m / 2`
 *    och läggs in som verklig punktlast (`PointLoad`) i axeltrycks- och krängningsberäkningen.
 *  - Gods på Plan 2 (`w ≈ deckHeight_m`) kräver minst 80 % överlapp mot aktiva bomsektioner (inget krav på
 *    stapelbar underpall!), medan gods på Plan 1 under en aktiv sektion måste klara frihöjden `deckHeight_m - beamThickness_m`.
 */
import { DEFAULT_FLOOR_HEIGHT_M } from './scenario';
import { EPS, type Space } from './collision';
import { footprint, type CargoItem } from './types';
import type { PointLoad } from '../physics/types';
import { kgToN, mmToM } from '../physics/units';
import type { VehicleProfile } from '../vehicles/types';

export const DOUBLE_DECK_MODEL = {
  /** Längd per bomsektion [m] (motsvarar 1 EUR-pallrad + spel) */
  sectionLength_m: 1.25,
  /** Aluminiumbalkens bygghöjd [m] */
  beamThickness_m: 0.07,
  /** Uppskattad egenvikt per monterat bompar (2 balkar + ändbeslag) [kg] */
  beamPairMass_kg: 34,
  /** Typisk maxlast per sektion (3 EUR-pallar à 600 kg) [kg] */
  defaultMaxSectionLoad_kg: 1800,
  /** Lägsta och högsta valbara bomhöjd (överyta Plan 2 över flakgolv) [m] */
  minHeight_m: 1.15,
  maxHeight_m: 1.68,
  defaultHeight_m: 1.35,
  /** Minsta andel av kollits u-längd som måste vila på aktiva bomsektioner */
  minSupportFraction: 0.8,
  /** Typisk invändig takhöjd när profilen saknar `cargoSpace.height_mm` [m] */
  fallbackInteriorHeight_m: 2.7,
  source: 'Uppskattade typvärden för dubbla lastplan i skåp (NTM/Bussbygg, status: estimated)',
} as const;

export interface DoubleDeckConfig {
  enabled: boolean;
  /** Höjd från flakgolv till Plan 2:s lastplan (överyta på bommarna) [m] */
  deckHeight_m: number;
  /** Aktiva 0-indexerade sektioner längs u */
  sections: number[];
  /** Max tillåten last per sektion [kg] (standard 1 800 kg) */
  maxSectionLoad_kg?: number;
}

export interface DeckSectionSpan {
  index: number;
  u0: number;
  u1: number;
}

export interface DeckSectionLoad extends DeckSectionSpan {
  mass_kg: number;
  limit_kg: number;
  over: boolean;
}

export interface DoubleDeckProblem {
  itemId?: string;
  sectionIndex?: number;
  kind: 'beam_clearance' | 'roof_clearance' | 'deck_unsupported' | 'section_overload';
  message: string;
}

export function sectionCountForLength(length_m: number): number {
  return Math.max(1, Math.floor((length_m + 0.05) / DOUBLE_DECK_MODEL.sectionLength_m));
}

export function sectionSpan(sectionIdx: number, length_m: number): DeckSectionSpan {
  const u0 = sectionIdx * DOUBLE_DECK_MODEL.sectionLength_m;
  const u1 = Math.min(length_m, (sectionIdx + 1) * DOUBLE_DECK_MODEL.sectionLength_m);
  return { index: sectionIdx, u0, u1 };
}

export function clampDeckHeight(h_m: number): number {
  return Math.round(Math.min(DOUBLE_DECK_MODEL.maxHeight_m, Math.max(DOUBLE_DECK_MODEL.minHeight_m, h_m)) * 100) / 100;
}

export function defaultDoubleDeck(length_m: number, enabled = false): DoubleDeckConfig {
  const n = sectionCountForLength(length_m);
  return {
    enabled,
    deckHeight_m: DOUBLE_DECK_MODEL.defaultHeight_m,
    sections: Array.from({ length: n }, (_, k) => k),
    maxSectionLoad_kg: DOUBLE_DECK_MODEL.defaultMaxSectionLoad_kg,
  };
}

export function activeDeckSpans(cfg: DoubleDeckConfig | null | undefined, length_m: number): DeckSectionSpan[] {
  if (!cfg?.enabled || !cfg.sections.length) return [];
  const maxN = sectionCountForLength(length_m);
  const uniq = [...new Set(cfg.sections)].filter((k) => Number.isInteger(k) && k >= 0 && k < maxN).sort((a, b) => a - b);
  return uniq.map((k) => sectionSpan(k, length_m)).filter((s) => s.u1 - s.u0 > 0.15);
}

/** Fri höjd [m] under monterade bommar på Plan 1. */
export function doubleDeckClearanceUnder(cfg: DoubleDeckConfig): number {
  return Math.max(0.5, cfg.deckHeight_m - DOUBLE_DECK_MODEL.beamThickness_m);
}

/** Står kollit på Plan 2 (bomplanet)? */
export function isOnUpperDeck(item: Pick<CargoItem, 'w'>, cfg: DoubleDeckConfig | null | undefined): boolean {
  return Boolean(cfg?.enabled && Math.abs(item.w - cfg.deckHeight_m) <= 0.02);
}

/** Andel (0–1) av kollits längd längs u som ligger över aktiva bomsektioner. */
export function deckSupportFraction(item: CargoItem, cfg: DoubleDeckConfig | null | undefined, length_m: number): number {
  const spans = activeDeckSpans(cfg, length_m);
  if (!spans.length) return 0;
  const f = footprint(item);
  const len = f.u1 - f.u0;
  if (!(len > EPS)) return 0;
  let covered = 0;
  for (const s of spans) {
    const ov = Math.min(f.u1, s.u1) - Math.max(f.u0, s.u0);
    if (ov > EPS) covered += ov;
  }
  return Math.min(1, covered / len);
}

/**
 * Punktlaster [N] för monterade bompar i fordonets koordinatsystem (SI).
 * Ingår i statisk axeltrycksjämvikt och höjer tom-/totaltyngdpunkten fysikaliskt korrekt.
 */
export function doubleDeckBeamLoads(v: VehicleProfile, cfg: DoubleDeckConfig | null | undefined): PointLoad[] {
  const spans = activeDeckSpans(cfg, mmToM(v.cargoSpace.length_mm));
  if (!spans.length || !cfg) return [];
  const x0 = mmToM(v.cargoSpace.front_mm);
  const floorY = v.cargoSpace.floorHeight_mm === null ? DEFAULT_FLOOR_HEIGHT_M : mmToM(v.cargoSpace.floorHeight_mm);
  const z = floorY + cfg.deckHeight_m - DOUBLE_DECK_MODEL.beamThickness_m / 2;
  const forceN = kgToN(DOUBLE_DECK_MODEL.beamPairMass_kg);
  return spans.map((s) => ({
    id: `__deck_beam_${s.index}`,
    forceN,
    x: x0 + (s.u0 + s.u1) / 2,
    y: 0,
    z,
  }));
}

/** Beräkna belastning [kg] per aktiv bomsektion från kollin placerade på Plan 2. */
export function doubleDeckSectionLoads(
  items: CargoItem[],
  length_m: number,
  cfg: DoubleDeckConfig | null | undefined,
): DeckSectionLoad[] {
  const spans = activeDeckSpans(cfg, length_m);
  if (!spans.length || !cfg) return [];
  const limit = cfg.maxSectionLoad_kg ?? DOUBLE_DECK_MODEL.defaultMaxSectionLoad_kg;
  const upper = items.filter((i) => i.loaded && isOnUpperDeck(i, cfg));
  return spans.map((s) => {
    let mass_kg = 0;
    for (const it of upper) {
      const f = footprint(it);
      const len = f.u1 - f.u0;
      if (!(len > EPS)) continue;
      const ov = Math.min(f.u1, s.u1) - Math.max(f.u0, s.u0);
      if (ov > EPS) mass_kg += it.mass * (ov / len);
    }
    return { ...s, mass_kg, limit_kg: limit, over: mass_kg > limit + 1e-3 };
  });
}

/** Kontrollera frihöjd under bommar, stöd på Plan 2, takhöjd och bärförmåga per sektion. */
export function checkDoubleDeckPlacement(
  items: CargoItem[],
  space: Space,
  cfg: DoubleDeckConfig | null | undefined,
): DoubleDeckProblem[] {
  const spans = activeDeckSpans(cfg, space.length);
  if (!spans.length || !cfg) return [];
  const out: DoubleDeckProblem[] = [];
  const underH = doubleDeckClearanceUnder(cfg);
  const roofH = space.height ?? DOUBLE_DECK_MODEL.fallbackInteriorHeight_m;
  const loaded = items.filter((i) => i.loaded);

  for (const it of loaded) {
    if (isOnUpperDeck(it, cfg)) {
      const frac = deckSupportFraction(it, cfg, space.length);
      if (frac < DOUBLE_DECK_MODEL.minSupportFraction - 1e-6) {
        out.push({
          itemId: it.id,
          kind: 'deck_unsupported',
          message: `${it.name} på Plan 2 saknar tillräckligt bomstöd (${Math.round(frac * 100)} % < 80 %).`,
        });
      }
      if (it.w + it.height > roofH + 0.005) {
        out.push({
          itemId: it.id,
          kind: 'roof_clearance',
          message: `${it.name} på Plan 2 slår i taket (${(it.w + it.height).toFixed(2)} m > ${roofH.toFixed(2)} m).`,
        });
      }
    } else if (it.w < cfg.deckHeight_m - 0.02) {
      // Plan 1: om kollit överlappar någon aktiv bomsektion måste det få plats under balken
      const f = footprint(it);
      const hitsBeamSection = spans.some((s) => Math.min(f.u1, s.u1) - Math.max(f.u0, s.u0) > 0.02);
      if (hitsBeamSection && it.w + it.height > underH + 0.005) {
        out.push({
          itemId: it.id,
          kind: 'beam_clearance',
          message: `${it.name} på Plan 1 (${(it.w + it.height).toFixed(2)} m) krockar med lastbommarna (fri höjd ${underH.toFixed(2)} m).`,
        });
      }
    }
  }

  for (const sec of doubleDeckSectionLoads(items, space.length, cfg)) {
    if (sec.over) {
      out.push({
        sectionIndex: sec.index,
        kind: 'section_overload',
        message: `Bomsektion ${sec.index + 1} (${sec.u0.toFixed(1)}–${sec.u1.toFixed(1)} m) överlastad: ${Math.round(sec.mass_kg)} kg > ${sec.limit_kg} kg.`,
      });
    }
  }
  return out;
}
