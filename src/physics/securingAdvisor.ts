/**
 * Lastsäkrings-jämförare ("Vad sparar flest spännband?").
 *
 * Ren TypeScript-modul (noll React/Three.js):
 *  - Utvärderar ett fast, tydligt urval alternativa säkringsåtgärder genom den exakta
 *    TSFS 2017:25 / EN 12195-1-motorn (`securingAnalysis` + `lashingPlan`).
 *  - Hittar nunca/aldrig på genvägar eller försvagar regler: alternativ med μ > 0,20
 *    märks alltid med `needsCertificate: true` ("kräver intyg").
 */
import type { Space } from '../cargo/collision';
import type { CargoItem } from '../cargo/types';
import { lashingPlan } from './lashing';
import { DIRS, frictionOption, securingAnalysis, type BodyStrength } from './securing';

export interface SecuringAdvisorSettings {
  frictionId: string;
  body: BodyStrength;
  stf: number;
  topLc?: number | null;
  deformable: boolean;
  bar: boolean;
  barCount: number;
  barLc: number | null;
  loop: boolean;
  loopLc: number;
  direct?: boolean;
  directLc?: number;
  anchorLc?: number | null;
}

export interface SecuringOptionComparison {
  id: string;
  label: string;
  detail: string;
  bands: number;
  /** Negativt = färre band än nuvarande plan (t.ex. -6) */
  deltaBands: number;
  feasible: boolean;
  needsCertificate: boolean;
  wallOk: boolean | null;
  patch: Partial<SecuringAdvisorSettings>;
}

export interface SecuringAdvisorInput {
  items: CargoItem[];
  space: Space;
  settings: SecuringAdvisorSettings;
  payload_kg: number | null;
  dividerSpan?: { u0: number; u1: number } | null;
  dividerCapacity_daN?: number | null;
  deckHeight_m?: number | null;
}

function evalSettings(inp: SecuringAdvisorInput, s: SecuringAdvisorSettings) {
  const fr = frictionOption(s.frictionId);
  const sec = securingAnalysis(inp.items, inp.space, {
    mu: fr.mu,
    body: s.body,
    payload_kg: inp.payload_kg,
    bar: s.bar ? { count: s.barCount, capacity_daN: s.barLc } : null,
    dividerSpan: inp.dividerSpan ?? null,
    dividerCapacity_daN: inp.dividerCapacity_daN ?? null,
    deckHeight_m: inp.deckHeight_m ?? null,
  });
  const plan = lashingPlan(inp.items, inp.space, sec, {
    stf_daN: s.stf,
    lc_daN: s.topLc ?? null,
    deformable: s.deformable,
    loop: !s.direct && s.loop ? { lc_daN: s.loopLc } : null,
    direct: s.direct ? { lc_daN: s.directLc ?? 2000 } : null,
    anchorLc_daN: s.anchorLc ?? null,
  });
  const wallAnyBad = DIRS.some((d) => sec.walls[d].ok === false);
  const wallAnyUnknown = DIRS.some((d) => sec.walls[d].ok === null);
  const wallOk: boolean | null = wallAnyBad ? false : wallAnyUnknown ? null : true;
  return { sec, plan, fr, wallOk };
}

/**
 * Jämför konkreta förbättringsåtgärder mot nuvarande lastsäkringsinställningar.
 * Returnerar bara alternativ som faktiskt minskar antalet band (eller gör en ogenomförbar plan genomförbar),
 * sorterade efter störst besparing.
 */
export function compareSecuringOptions(inp: SecuringAdvisorInput): SecuringOptionComparison[] {
  const loadedCount = inp.items.filter((i) => i.loaded).length;
  if (loadedCount === 0) return [];

  const base = evalSettings(inp, inp.settings);
  if (base.plan.feasible && base.plan.total === 0) return [];

  const curBands = base.plan.feasible && Number.isFinite(base.plan.total) ? base.plan.total : Infinity;
  const candidates: Array<{
    id: string;
    label: string;
    detail: string;
    patch: Partial<SecuringAdvisorSettings>;
  }> = [];

  // 1. Friktionsmatta av gummi (μ = 0,60, kräver intyg enligt TSFS 2017:25 bilaga 1)
  if (base.fr.mu < 0.6 - 1e-6) {
    candidates.push({
      id: 'rubber',
      label: 'Friktionsmatta (gummi μ = 0,60)',
      detail: 'Kräver intyg och rena/torra ytor enligt bilaga 1',
      patch: { frictionId: 'rubber' },
    });
  }

  // 2. Spärrbalk bakom sista raden (2 balkar)
  if (!inp.settings.bar && base.sec.needs.backward > 0) {
    candidates.push({
      id: 'bar',
      label: 'Spärrbalk bakom sista raden (2 st)',
      detail: 'Förstänger sista raden bakåt – ange märkt kapacitet (daN) vid behov',
      patch: { bar: true, barCount: Math.max(2, inp.settings.barCount) },
    });
  }

  // 3. Grimma framåt (EN 12195-1 ekv. 35, avsnitt 6.2.4)
  if (!inp.settings.loop && !inp.settings.direct && base.sec.needs.forward > 0) {
    candidates.push({
      id: 'loop',
      label: 'Grimma framåt (LC 2 000 daN)',
      detail: 'Samverkan grimma + överfallssurrning enligt riktlinjerna 6.2.4',
      patch: { loop: true, loopLc: Math.max(2000, inp.settings.loopLc), direct: false },
    });
  }

  // 4. Diagonalsurrning (direktsurrning EN 12195-1, fungerar även vid μ = 0)
  if (!inp.settings.direct) {
    candidates.push({
      id: 'direct',
      label: 'Diagonalsurrning (LC 2 000 daN)',
      detail: '4 symmetriska diagonalband per kryss (EN 12195-1, fungerar även vid μ = 0)',
      patch: { direct: true, directLc: inp.settings.directLc ?? 2000, loop: false },
    });
  }

  // 5. Starkare spännband STF 500 daN
  if (!inp.settings.direct && inp.settings.stf < 500) {
    candidates.push({
      id: 'stf500',
      label: 'Spännband STF 500 daN',
      detail: 'Högre märkt förspänningskraft (erforderlig spännmekanism enligt etikett)',
      patch: { stf: 500 },
    });
  }

  const results: SecuringOptionComparison[] = [];
  for (const cand of candidates) {
    const nextSettings: SecuringAdvisorSettings = { ...inp.settings, ...cand.patch };
    const ev = evalSettings(inp, nextSettings);
    const nextBands = ev.plan.feasible && Number.isFinite(ev.plan.total) ? ev.plan.total : Infinity;
    const makesFeasible = !base.plan.feasible && ev.plan.feasible;
    const savesBands = Number.isFinite(curBands) && Number.isFinite(nextBands) && nextBands < curBands;
    if (!makesFeasible && !savesBands) continue;
    results.push({
      id: cand.id,
      label: cand.label,
      detail: cand.detail,
      bands: nextBands,
      deltaBands: Number.isFinite(curBands) && Number.isFinite(nextBands) ? nextBands - curBands : -nextBands,
      feasible: ev.plan.feasible,
      needsCertificate: ev.fr.needsCertificate,
      wallOk: ev.wallOk,
      patch: cand.patch,
    });
  }

  results.sort((a, b) => {
    if (a.bands !== b.bands) return a.bands - b.bands;
    // Vid lika antal band: föredra alternativ som inte kräver intyg
    if (a.needsCertificate !== b.needsCertificate) return a.needsCertificate ? 1 : -1;
    return a.id.localeCompare(b.id);
  });
  return results;
}
