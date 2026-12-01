/**
 * Analys-orkestrering: gods → punktlaster → fysikmotor → osäkerhet → regelverk.
 * Det här är den enda modul som kopplar ihop fysik, fordonsdatabas och regelverk.
 */
import { checkPlacement, type PlacementProblem } from './cargo/collision';
import { doubleDeckBeamLoads, type DoubleDeckConfig } from './cargo/doubleDeck';
import { cargoSpaceOf, itemsToLoads, type RoadClass } from './cargo/scenario';
import { thermoWallLoad, type ThermoWallConfig } from './cargo/thermoWall';
import type { CargoItem } from './cargo/types';
import { solveAxleLoads, PhysicsInputError } from './physics/solver';
import type { PhysicsIssue, PointLoad, QuasiStaticCase, SolveResult } from './physics/types';
import { monteCarlo, sym } from './physics/uncertainty';
import { kgToN, nToKg } from './physics/units';
import { evaluate, type Evaluation, type Range } from './regulations/evaluate';
import { profileToRigidUnit, type ProfileOverrides } from './vehicles/adapter';
import type { AxleGroupProfile, ShareModelProfile, VehicleProfile } from './vehicles/types';

export interface AxleKg {
  id: string;
  label: string;
  lifted: boolean;
  load: number;
  tare: number;
  cargo: number;
  left: number | null;
  right: number | null;
  range: Range;
}

export interface Analysis {
  ok: boolean;
  solve: SolveResult | null;
  axles: AxleKg[];
  gross: Range;
  payload: number;
  /** Tyngdpunkt [mm] i fordonskoordinater */
  cog: { x: number; y: number; z: number } | null;
  cargoCog: { x: number; y: number; z: number } | null;
  /** Effektivt belastningscentrum för boggin [mm] och teoretiskt axelavstånd [mm] */
  bogieEffectiveX: number | null;
  theoreticalWheelbase: number | null;
  evaluation: Evaluation | null;
  issues: PhysicsIssue[];
  placement: PlacementProblem[];
  /** Kvarvarande lastkapacitet [kg] till närmaste begränsande gräns (juridisk + teknisk), null om okänd */
  remainingCapacity: { kg: number | null; limitedBy: string | null };
  mcInvalidFraction: number;
  /**
   * Andel av Monte Carlo-stickproven där någon känd gräns (juridisk eller teknisk) överskrids – dvs. sannolikheten
   * att en vägning visar överlast, givet profilens osäkerheter. null om Monte Carlo inte körts.
   */
  overRisk: number | null;
}

export interface AnalyzeOptions {
  roadClass: RoadClass;
  lifted: string[];
  quasiStatic?: QuasiStaticCase;
  /** Antal Monte Carlo-stickprov (0 = av) */
  samples?: number;
  seed?: number;
  overrides?: ProfileOverrides;
  /** Beräkna band från boggiandelens osäkerhet (standard true). Optimeraren stänger av det för fart. */
  shareBands?: boolean;
  /** Ytterligare punktlaster i fordonskoordinater (t.ex. vertikal stödlast S på dragkopplingen) */
  extraLoads?: PointLoad[];
  /** Dubbla lastplan (bomplan) – lägger in bommarnas vikt som punktlaster och kontrollerar Plan 1/2 */
  doubleDeck?: DoubleDeckConfig | null;
  /** 2-zons mellanvägg – lägger in väggens 65 kg punktlast och kontrollerar zoner/kollision */
  thermoWall?: ThermoWallConfig | null;
}

/** Förskjut andelen för gruppens första axel med `delta` (fast eller tabellmodell). null om ej tillämpligt. */
export function shiftShare(g: AxleGroupProfile, delta: number): ShareModelProfile | null {
  if (g.axleIds.length !== 2) return null;
  const [a, b] = g.axleIds as [string, string];
  const sh = (x: number | undefined) => {
    const s = Math.min(1, Math.max(0, (x ?? 0.5) + delta));
    return { [a]: s, [b]: 1 - s };
  };
  if (g.share.kind === 'fixed') return { kind: 'fixed', shares: sh(g.share.shares?.[a]) };
  return { kind: 'table', points: (g.share.points ?? []).map((p) => ({ groupLoad_kg: p.groupLoad_kg, shares: sh(p.shares[a]) })) };
}

function shareExtreme(v: VehicleProfile, groupId: string, dir: 1 | -1): ShareModelProfile | null {
  const g = v.groups.find((x) => x.id === groupId)!;
  if (g.shareUncertainty <= 0) return null;
  return shiftShare(g, dir * g.shareUncertainty);
}

function solveSafe(v: VehicleProfile, loads: PointLoad[], o: AnalyzeOptions, ov?: ProfileOverrides) {
  try {
    return solveAxleLoads(profileToRigidUnit(v, ov ?? o.overrides), loads, { lifted: o.lifted, quasiStatic: o.quasiStatic });
  } catch (e) {
    if (e instanceof PhysicsInputError) return e;
    throw e;
  }
}

/**
 * Ett stickprov av "verkligheten" inom profilens osäkerheter: tomvikt per axel, axellägen, boggiandel,
 * lastutrymmets läge (systematiskt, samma för alla kollin) samt varje kollis massa och läge. Samma fördelningar
 * (likformiga ±u) som Monte Carlo-banden i analyze(). Används även av spelets kontrollvägning.
 * Ordningen på slumptalen är fast, så resultatet är reproducerbart för ett givet frö.
 */
export function perturbedSolve(v: VehicleProfile, loads: PointLoad[], o: AnalyzeOptions, rng: () => number): SolveResult | null {
  const u = v.uncertainty;
  const tareDelta: Record<string, number> = {};
  const axleOffset: Record<string, number> = {};
  for (let i = 0; i < v.axles.length; i++) {
    const a = v.axles[i]!;
    tareDelta[a.id] = sym(rng) * (v.provenance[`axles.${a.id}.tare_kg`]?.uncertainty ?? u.tarePerAxle_kg);
    axleOffset[a.id] = i === 0 ? 0 : sym(rng) * u.axlePosition_mm;
  }
  const shareOverride: Record<string, ShareModelProfile> = {};
  for (const g of v.groups) {
    if (g.shareUncertainty > 0) {
      const m = shiftShare(g, sym(rng) * g.shareUncertainty);
      if (m) shareOverride[g.id] = m;
    }
  }
  // Systematisk osäkerhet: lastutrymmets läge (framaxel → framstam) flyttar ALLA kollin lika mycket (inte externa kopplingslaster).
  const sysOffset = (sym(rng) * (v.provenance['cargoSpace.front_mm']?.uncertainty ?? 0)) / 1000;
  const pl = loads.map((l) => {
    const isExternal = l.id.startsWith('__');
    const dm = sym(rng) * u.cargoMassFraction;
    const dx = (sym(rng) * u.cargoPosition_mm) / 1000;
    return isExternal ? l : { ...l, forceN: l.forceN * (1 + dm), x: l.x + sysOffset + dx };
  });
  const r = solveSafe(v, pl, o, { ...o.overrides, tareDelta_kg: tareDelta, axleOffset_mm: axleOffset, shareOverride });
  return r instanceof PhysicsInputError ? null : r;
}

/** Överskrider en lösning någon känd juridisk eller teknisk gräns (utan osäkerhetsband)? */
export function exceedsAnyLimit(v: VehicleProfile, r: SolveResult, o: Pick<AnalyzeOptions, 'roadClass' | 'lifted'>): boolean {
  const axleLoads: Record<string, Range> = {};
  for (const a of r.axles) {
    const kg = nToKg(a.loadN);
    axleLoads[a.id] = { nominal: kg, low: kg, high: kg };
  }
  const g = nToKg(r.totalN);
  const c = nToKg(r.cargoN);
  const ev = evaluate({
    vehicle: v,
    roadClass: o.roadClass,
    lifted: o.lifted,
    axleLoads,
    gross: { nominal: g, low: g, high: g },
    payload: { nominal: c, low: c, high: c },
    physicallyValid: true,
  });
  return ev.checks.some((ch) => ch.category !== 'advisory' && !ch.isMinimum && ch.limit !== null && ch.status === 'over');
}

/**
 * Halva bredden [kg] av 95 %-intervallet för bruttovikten.
 * Varje tomvikt per axel och varje kollis massa antas oberoende och likformigt fördelad inom ±u
 * (varians u²/3). Summan approximeras som normalfördelad: ±1,96·√(Σ u²/3).
 */
export function grossHalfWidth(v: VehicleProfile, loads: PointLoad[]): number {
  let variance = 0;
  for (const a of v.axles) {
    const u = v.provenance[`axles.${a.id}.tare_kg`]?.uncertainty ?? v.uncertainty.tarePerAxle_kg;
    variance += (u * u) / 3;
  }
  for (const l of loads) {
    const u = nToKg(l.forceN) * v.uncertainty.cargoMassFraction;
    variance += (u * u) / 3;
  }
  return 1.96 * Math.sqrt(variance);
}

export function analyze(v: VehicleProfile, items: CargoItem[], o: AnalyzeOptions): Analysis {
  const placement = checkPlacement(items, cargoSpaceOf(v), {
    doubleDeck: o.doubleDeck,
    thermoWall: o.thermoWall,
  });
  const bodyExtras = [...doubleDeckBeamLoads(v, o.doubleDeck), ...thermoWallLoad(v, o.thermoWall)];
  const allExtras = o.extraLoads?.length ? [...o.extraLoads, ...bodyExtras] : bodyExtras;
  const loads = allExtras.length ? [...itemsToLoads(v, items), ...allExtras] : itemsToLoads(v, items);
  const res = solveSafe(v, loads, o);
  const empty: Analysis = {
    ok: false,
    solve: null,
    axles: [],
    gross: { nominal: 0, low: 0, high: 0 },
    payload: 0,
    cog: null,
    cargoCog: null,
    bogieEffectiveX: null,
    theoreticalWheelbase: null,
    evaluation: null,
    issues: [],
    placement,
    remainingCapacity: { kg: null, limitedBy: null },
    mcInvalidFraction: 0,
    overRisk: null,
  };
  if (res instanceof PhysicsInputError) return { ...empty, issues: res.issues };

  // --- Osäkerhet: boggiandelens ytterlägen + Monte Carlo ---
  const low: Record<string, number> = {};
  const high: Record<string, number> = {};
  for (const a of res.axles) {
    low[a.id] = nToKg(a.loadN);
    high[a.id] = nToKg(a.loadN);
  }
  for (const g of o.shareBands === false ? [] : v.groups)
    for (const dir of [1, -1] as const) {
      const sh = shareExtreme(v, g.id, dir);
      if (!sh) continue;
      const r = solveSafe(v, loads, o, { ...o.overrides, shareOverride: { ...o.overrides?.shareOverride, [g.id]: sh } });
      if (r instanceof PhysicsInputError) continue;
      for (const a of r.axles) {
        low[a.id] = Math.min(low[a.id]!, nToKg(a.loadN));
        high[a.id] = Math.max(high[a.id]!, nToKg(a.loadN));
      }
    }
  let mcInvalidFraction = 0;
  let overRisk: number | null = null;
  const n = o.samples ?? 200;
  if (n > 0) {
    const mc = monteCarlo(n, o.seed ?? 20141, (rng) => {
      const r = perturbedSolve(v, loads, o, rng);
      if (!r || !r.valid) return null;
      const out: Record<string, number> = {};
      for (const a of r.axles) out[a.id] = nToKg(a.loadN);
      out.__gross = nToKg(r.totalN);
      out.__over = exceedsAnyLimit(v, r, o) ? 1 : 0;
      return out;
    });
    mcInvalidFraction = mc.invalid / n;
    overRisk = mc.stats.__over ? mc.stats.__over.mean : null;
    for (const a of res.axles) {
      const s = mc.stats[a.id];
      if (!s) continue;
      low[a.id] = Math.min(low[a.id]!, s.p025);
      high[a.id] = Math.max(high[a.id]!, s.p975);
    }
  }

  const axles: AxleKg[] = res.axles.map((a) => ({
    id: a.id,
    label: v.axles.find((x) => x.id === a.id)!.label,
    lifted: a.lifted,
    load: nToKg(a.loadN),
    tare: nToKg(a.tareN),
    cargo: nToKg(a.cargoN),
    left: a.leftN === null ? null : nToKg(a.leftN),
    right: a.rightN === null ? null : nToKg(a.rightN),
    range: { nominal: nToKg(a.loadN), low: low[a.id]!, high: high[a.id]! },
  }));
  const grossNom = nToKg(res.totalN);
  // Bruttovikt beror inte på boggimodellen; osäkerhet kommer från tomvikt per axel och varje kollis massa.
  // Samma fördelningar som Monte Carlo-analysen (oberoende, likformiga ±u ⇒ varians u²/3), kombinerade
  // som 95 %-intervall (±1,96 σ) – konsekvent med axlarnas 2,5–97,5-percentiler.
  const grossHalf = grossHalfWidth(v, loads);
  const gross: Range = { nominal: grossNom, low: grossNom - grossHalf, high: grossNom + grossHalf };
  const axleLoads: Record<string, Range> = {};
  for (const a of axles) axleLoads[a.id] = a.range;

  const evaluation = evaluate({
    vehicle: v,
    roadClass: o.roadClass,
    lifted: o.lifted,
    axleLoads,
    gross,
    payload: { nominal: nToKg(res.cargoN), low: nToKg(res.cargoN), high: nToKg(res.cargoN) },
    physicallyValid: res.valid,
  });

  // Kvarvarande lastkapacitet: minsta (gräns − värde) bland max-kontroller för bruttovikt.
  // (Axelgränser beror på var lasten placeras och redovisas som marginaler per axel.)
  let remaining: number | null = null;
  let limitedBy: string | null = null;
  for (const c of evaluation.checks) {
    if (c.isMinimum || c.category === 'advisory' || !c.id.includes('gross')) continue;
    if (c.limit === null) continue;
    const m = c.limit - c.value.nominal;
    if (remaining === null || m < remaining) {
      remaining = m;
      limitedBy = c.label;
    }
  }

  const bogie = res.groups[1];
  const mm = (m: number) => m * 1000;
  return {
    ok: res.valid,
    solve: res,
    axles,
    gross,
    payload: nToKg(res.cargoN),
    cog: { x: mm(res.cog.x), y: mm(res.cog.y), z: mm(res.cog.z) },
    cargoCog: res.cargoCog ? { x: mm(res.cargoCog.x), y: mm(res.cargoCog.y), z: mm(res.cargoCog.z) } : null,
    bogieEffectiveX: bogie ? mm(bogie.effectiveX) : null,
    theoreticalWheelbase: res.theoreticalWheelbase === null ? null : mm(res.theoreticalWheelbase),
    evaluation,
    issues: res.issues,
    placement,
    remainingCapacity: { kg: remaining, limitedBy },
    mcInvalidFraction,
    overRisk,
  };
}

export interface CouplingTransferResult {
  /** Analys utan stödlast */
  base: Analysis;
  /** Analys med vertikal stödlast S på dragkopplingen */
  coupled: Analysis;
  /** Kopplingspunktens längsläge bakom A1 [m] */
  couplingX_m: number;
  /** Förändring per axel [kg] (negativ på framaxeln vid koppling bakom boggin, summa = +S) */
  deltaAxles_kg: Record<string, number>;
  /** Styraxelandel av bruttovikten med stödlast S (varnas under 20 %) */
  steerShare: number;
}

/**
 * Vertikal stödlast S [kg] på dragkopplingen (t.ex. släpkärra): löser om dragbilens axeltryck och regelutvärdering
 * med punktlasten S vid kopplingens längsläge `couplingPos_m` (eller `v.coupling.position_mm` om angivet i profilen).
 * Returnerar null ("kan inte fastställas") om kopplingspunktens läge saknas.
 */
export function analyzeWithCouplingLoad(
  v: VehicleProfile,
  items: CargoItem[],
  o: Pick<AnalyzeOptions, 'roadClass' | 'lifted'>,
  verticalLoad_kg: number,
  couplingPos_m?: number | null,
): CouplingTransferResult | null {
  const pos_m = couplingPos_m ?? (v.coupling?.position_mm != null ? v.coupling.position_mm / 1000 : null);
  if (pos_m === null || !Number.isFinite(pos_m) || pos_m <= 0) return null;
  const sKg = Math.max(0, verticalLoad_kg);
  const base = analyze(v, items, { ...o, samples: 0 });
  const coupled =
    sKg > 0
      ? analyze(v, items, {
          ...o,
          samples: 0,
          extraLoads: [{ id: '__coupling_S', forceN: kgToN(sKg), x: pos_m, y: 0, z: 0.8 }],
        })
      : base;
  const deltaAxles_kg: Record<string, number> = {};
  for (const a of coupled.axles) {
    const b = base.axles.find((x) => x.id === a.id)?.load ?? 0;
    deltaAxles_kg[a.id] = a.load - b;
  }
  const frontIds = new Set(v.groups[0].axleIds);
  const steerLoad = coupled.axles.filter((a) => !a.lifted && frontIds.has(a.id)).reduce((s, a) => s + a.load, 0);
  const steerShare = coupled.gross.nominal > 0 ? steerLoad / coupled.gross.nominal : 0;
  return { base, coupled, couplingX_m: pos_m, deltaAxles_kg, steerShare };
}
