/**
 * Kalibrering mot verkliga mätningar (fordonsvåg, axelvåg, axellastindikator).
 *
 * Principer:
 *  – Mätningar ändrar aldrig profilen automatiskt; systemet FÖRESLÅR parametrar som
 *    användaren kan godkänna.
 *  – Varje förslag redovisas med osäkerhet och antal underliggande mätningar.
 *  – Våg-/mätfel beaktas: en avvikelse inom mätosäkerheten räknas inte som modellfel.
 */
import { analyze } from '../analysis';
import type { RoadClass } from '../cargo/scenario';
import type { CargoItem } from '../cargo/types';
import type { VehicleProfile } from '../vehicles/types';

export type ScaleType = 'axle_scale' | 'weighbridge_per_axle' | 'axle_load_indicator' | 'other';

export interface Measurement {
  id: string;
  vehicleId: string;
  date: string;
  description: string;
  scaleType: ScaleType;
  /** Mätosäkerhet per axelavläsning (±kg, ungefär 95 %) */
  uncertainty_kg: number;
  lifted: string[];
  /** Uppmätt axellast per axel [kg]. null = ej mätt */
  axleReadings: Record<string, number | null>;
  /** Uppmätt last för en hel axelgrupp (t.ex. boggin vägd på en gång) [kg], nyckel = grupp-id */
  groupReadings?: Record<string, number | null>;
  /** Lasten vid mättillfället (tom lista = tomvikt) */
  items: CargoItem[];
  notes: string;
}

/** Typiska osäkerheter (vägledande). Används som förval i gränssnittet. */
export const SCALE_DEFAULT_UNCERTAINTY: Record<ScaleType, number> = {
  axle_scale: 100,
  weighbridge_per_axle: 200,
  axle_load_indicator: 300,
  other: 300,
};

export interface AxleComparison {
  axleId: string;
  measured: number;
  simulated: number;
  deviationKg: number;
  deviationPct: number;
  /** true om |avvikelse| ≤ mätosäkerhet + modellens osäkerhetsbredd */
  withinUncertainty: boolean;
}

export interface Comparison {
  measurementId: string;
  axles: AxleComparison[];
  grossMeasured: number | null;
  grossSimulated: number;
  rmsKg: number;
}

export function compare(v: VehicleProfile, m: Measurement, roadClass: RoadClass = 'BK1'): Comparison {
  const a = analyze(v, m.items, { roadClass, lifted: m.lifted, samples: 0 });
  const axles: AxleComparison[] = [];
  for (const ax of a.axles) {
    const meas = m.axleReadings[ax.id];
    if (meas === null || meas === undefined || ax.lifted) continue;
    const dev = ax.load - meas;
    axles.push({
      axleId: ax.id,
      measured: meas,
      simulated: ax.load,
      deviationKg: dev,
      deviationPct: meas !== 0 ? (dev / meas) * 100 : NaN,
      withinUncertainty: Math.abs(dev) <= m.uncertainty_kg,
    });
  }
  // Grupper vägda som helhet (t.ex. hela boggin på en våg)
  const groupCovered = new Set<string>();
  for (const [gid, meas] of Object.entries(m.groupReadings ?? {})) {
    const g = v.groups.find((x) => x.id === gid);
    if (!g || typeof meas !== 'number') continue;
    const sim = a.axles.filter((x) => g.axleIds.includes(x.id)).reduce((s, x) => s + x.load, 0);
    const dev = sim - meas;
    g.axleIds.forEach((id) => groupCovered.add(id));
    axles.push({
      axleId: g.label,
      measured: meas,
      simulated: sim,
      deviationKg: dev,
      deviationPct: meas !== 0 ? (dev / meas) * 100 : NaN,
      withinUncertainty: Math.abs(dev) <= m.uncertainty_kg,
    });
  }
  const allMeasured = v.axles.every((x) => m.lifted.includes(x.id) || groupCovered.has(x.id) || typeof m.axleReadings[x.id] === 'number');
  const grossMeasured = allMeasured
    ? v.axles.reduce((s, x) => s + (m.lifted.includes(x.id) || groupCovered.has(x.id) ? 0 : (m.axleReadings[x.id] as number)), 0) +
      Object.values(m.groupReadings ?? {}).reduce<number>((s, x) => s + (typeof x === 'number' ? x : 0), 0)
    : null;
  const rms = axles.length ? Math.sqrt(axles.reduce((s, x) => s + x.deviationKg ** 2, 0) / axles.length) : NaN;
  return { measurementId: m.id, axles, grossMeasured, grossSimulated: a.gross.nominal, rmsKg: rms };
}

export interface Suggestion {
  parameter: string;
  label: string;
  current: number;
  suggested: number;
  /** Standardosäkerhet för förslaget */
  standardError: number | null;
  basedOn: number;
  note: string;
}

export interface CalibrationReport {
  suggestions: Suggestion[];
  comparisons: Comparison[];
  reliability: 'ingen' | 'låg' | 'medel' | 'hög';
  reliabilityText: string;
}

const isEmpty = (m: Measurement) => m.items.filter((i) => i.loaded).length === 0;
const sameLifted = (a: string[], b: string[]) => a.length === b.length && a.every((x) => b.includes(x));
const clampShare = (s: number) => Math.max(0.01, Math.min(0.99, s));

/**
 * Föreslå tomvikt per axel ur tomviktsmätningar (vägt medelvärde, vikt 1/σ²)
 * och boggifördelning ur lastade mätningar (både fast andel och lastberoende tabellmodell som CMO123).
 */
export function calibrate(v: VehicleProfile, measurements: Measurement[]): CalibrationReport {
  const ms = measurements.filter(
    (m) => m.vehicleId === v.id && Object.values(m.axleReadings).some((val) => typeof val === 'number' && Number.isFinite(val)),
  );
  const suggestions: Suggestion[] = [];

  // --- Tomvikt per axel ---
  const empties = ms.filter((m) => isEmpty(m) && sameLifted(m.lifted, v.weights.tareMeasuredWithLifted));
  for (const ax of v.axles) {
    const obs = empties
      .map((m) => ({ val: m.axleReadings[ax.id], s: m.uncertainty_kg / 2 }))
      .filter((o): o is { val: number; s: number } => typeof o.val === 'number');
    if (!obs.length) continue;
    const w = obs.map((o) => 1 / Math.max(1, o.s) ** 2);
    const W = w.reduce((a, b) => a + b, 0);
    const mean = obs.reduce((s, o, k) => s + o.val * w[k]!, 0) / W;
    const se = Math.sqrt(1 / W);
    suggestions.push({
      parameter: `axles.${ax.id}.tare_kg`,
      label: `Tomvikt ${ax.id}`,
      current: ax.tare_kg,
      suggested: Math.round(mean),
      standardError: se,
      basedOn: obs.length,
      note: obs.length === 1 ? 'En mätning – upprepa för att bekräfta.' : `Vägt medel av ${obs.length} mätningar.`,
    });
  }

  // --- Boggifördelning (andel för gruppens första axel): fast basis 'increment' eller tabellmodell 'total' ---
  for (const g of v.groups) {
    if (g.axleIds.length !== 2) continue;
    const [a, b] = g.axleIds as [string, string];
    if (g.share.kind === 'fixed') {
      const tA = suggestions.find((s) => s.parameter === `axles.${a}.tare_kg`)?.suggested ?? v.axles.find((x) => x.id === a)!.tare_kg;
      const tB = suggestions.find((s) => s.parameter === `axles.${b}.tare_kg`)?.suggested ?? v.axles.find((x) => x.id === b)!.tare_kg;
      const obs: { share: number; weight: number; incr: number }[] = [];
      for (const m of ms) {
        if (isEmpty(m) || m.lifted.length) continue;
        const rA = m.axleReadings[a];
        const rB = m.axleReadings[b];
        if (typeof rA !== 'number' || typeof rB !== 'number') continue;
        const dA = rA - tA;
        const dB = rB - tB;
        const incr = dA + dB;
        if (incr < 1000) continue; // för litet tillskott → andelen blir för osäker
        // Osäkerhet i andelen ≈ σ·√2 / tillskott (felfortplantning, skyddad mot σ = 0)
        const sigma = (Math.max(1, m.uncertainty_kg / 2) * Math.SQRT2) / incr;
        obs.push({ share: dA / incr, weight: 1 / sigma ** 2, incr });
      }
      if (!obs.length) continue;
      const W = obs.reduce((s, o) => s + o.weight, 0);
      const mean = clampShare(obs.reduce((s, o) => s + o.share * o.weight, 0) / W);
      const se = Math.sqrt(1 / W);
      const spread = obs.length > 1 ? Math.max(...obs.map((o) => o.share)) - Math.min(...obs.map((o) => o.share)) : 0;
      suggestions.push({
        parameter: `groups.${g.id}.share.${a}`,
        label: `Boggiandel ${a} (av lasttillskott)`,
        current: g.share.shares?.[a] ?? NaN,
        suggested: Math.round(mean * 1000) / 1000,
        standardError: se,
        basedOn: obs.length,
        note:
          spread > 0.05
            ? `Andelen varierar ${(spread * 100).toFixed(1)} procentenheter mellan mätningar – fördelningen kan vara lastberoende (överväg tabellmodell).`
            : 'Konsistent mellan mätningar.',
      });
    } else if (g.share.kind === 'table' && g.shareBasis === 'total' && (g.share.points?.length ?? 0) >= 2) {
      const pts = [...g.share.points!].sort((x, y) => x.groupLoad_kg - y.groupLoad_kg);
      const lowPt = pts[0]!;
      const highPt = pts[pts.length - 1]!;
      const spanKg = highPt.groupLoad_kg - lowPt.groupLoad_kg;
      if (spanKg <= 500) continue;
      const obs: { groupLoad: number; share: number; weight: number }[] = [];
      for (const m of ms) {
        if (isEmpty(m) || m.lifted.length) continue;
        const rA = m.axleReadings[a];
        const rB = m.axleReadings[b];
        if (typeof rA !== 'number' || typeof rB !== 'number') continue;
        const groupLoad = rA + rB;
        if (groupLoad < lowPt.groupLoad_kg + 1500) continue;
        const sigma = (Math.max(1, m.uncertainty_kg / 2) * Math.SQRT2) / groupLoad;
        obs.push({ groupLoad, share: rA / groupLoad, weight: 1 / sigma ** 2 });
      }
      if (!obs.length) continue;
      // Vägd skattning av övre tabellpunkten (vid highPt.groupLoad_kg) förankrad vid tomviktsänden lowPt:
      // s(G) = s_low + (s_high − s_low)·(G − G_low)/(G_high − G_low) ⇒ s_high = s_low + (s − s_low)/t
      const sLow = lowPt.shares[a] ?? 0.75;
      let num = 0;
      let den = 0;
      for (const o of obs) {
        const t = Math.max(0.15, (o.groupLoad - lowPt.groupLoad_kg) / spanKg);
        const effW = o.weight * t * t;
        const estHigh = sLow + (o.share - sLow) / t;
        num += estHigh * effW;
        den += effW;
      }
      const sHigh = clampShare(num / Math.max(1e-9, den));
      const se = Math.sqrt(1 / Math.max(1e-9, den));
      suggestions.push({
        parameter: `groups.${g.id}.share.tableHigh.${a}`,
        label: `Boggiandel ${a} vid ${Math.round(highPt.groupLoad_kg / 1000)} t boggi (tabell)`,
        current: highPt.shares[a] ?? NaN,
        suggested: Math.round(sHigh * 1000) / 1000,
        standardError: se,
        basedOn: obs.length,
        note: `Kalibrerar övre punkten i boggins lastberoende tabell (${Math.round(lowPt.groupLoad_kg / 1000)}–${Math.round(highPt.groupLoad_kg / 1000)} t) utifrån ${obs.length} lastad(e) axelvägning(ar).`,
      });
    }
  }

  const comparisons = ms.map((m) => compare(v, m));
  const loadedCount = ms.filter((m) => !isEmpty(m)).length;
  const emptyCount = empties.length;
  let reliability: CalibrationReport['reliability'] = 'ingen';
  if (emptyCount >= 1 && loadedCount >= 3) reliability = 'hög';
  else if (emptyCount >= 1 && loadedCount >= 1) reliability = 'medel';
  else if (ms.length >= 1) reliability = 'låg';
  const measuredComps = comparisons.filter((c) => c.axles.some((a) => a.measured !== null));
  const allWithin =
    measuredComps.length > 0 && measuredComps.every((c) => c.axles.every((a) => a.measured === null || a.withinUncertainty));
  if (reliability === 'hög' && !allWithin) reliability = 'medel';
  const reliabilityText =
    reliability === 'ingen'
      ? 'Inga mätningar registrerade. Modellen bygger helt på preliminära/uppskattade värden.'
      : `${emptyCount} tomviktsmätning(ar), ${loadedCount} lastad(e) mätning(ar). ` +
        (allWithin ? 'Alla simulerade axellaster ligger inom mätosäkerheten.' : 'Minst en axel avviker mer än mätosäkerheten.');
  return { suggestions, comparisons, reliability, reliabilityText };
}

/** Applicera godkända förslag på en kopia av profilen. */
export function applySuggestions(v: VehicleProfile, sugg: Suggestion[], source: string): VehicleProfile {
  const p = JSON.parse(JSON.stringify(v)) as VehicleProfile;
  for (const s of sugg) {
    const tare = /^axles\.(.+)\.tare_kg$/.exec(s.parameter);
    const tableShare = /^groups\.(.+)\.share\.tableHigh\.(.+)$/.exec(s.parameter);
    const share = /^groups\.(.+)\.share\.(.+)$/.exec(s.parameter);
    if (tare) {
      const ax = p.axles.find((a) => a.id === tare[1]);
      if (!ax) continue;
      ax.tare_kg = Math.max(0, s.suggested);
      p.provenance[s.parameter] = { status: 'measured', source, uncertainty: s.standardError ? 2 * s.standardError : undefined, note: s.note };
    } else if (tableShare) {
      const g = p.groups.find((x) => x.id === tableShare[1]);
      if (!g || g.axleIds.length !== 2 || g.share.kind !== 'table' || !g.share.points?.length) continue;
      const [a, b] = g.axleIds as [string, string];
      const clamped = Math.round(clampShare(s.suggested) * 1000) / 1000;
      const sorted = [...g.share.points].sort((x, y) => x.groupLoad_kg - y.groupLoad_kg);
      const last = sorted[sorted.length - 1]!;
      last.shares = { [a]: clamped, [b]: Math.round((1 - clamped) * 1000) / 1000 };
      g.share = { kind: 'table', points: sorted };
      g.shareUncertainty = Math.min(0.25, Math.max(0.01, 2 * (s.standardError ?? 0.05)));
      p.provenance[`groups.${g.id}.share`] = { status: 'measured', source, uncertainty: g.shareUncertainty, note: s.note };
    } else if (share) {
      const g = p.groups.find((x) => x.id === share[1]);
      if (!g || g.axleIds.length !== 2) continue;
      const [a, b] = g.axleIds as [string, string];
      const clamped = Math.round(clampShare(s.suggested) * 1000) / 1000;
      g.share = { kind: 'fixed', shares: { [a]: clamped, [b]: Math.round((1 - clamped) * 1000) / 1000 } };
      g.shareUncertainty = Math.min(0.25, Math.max(0.01, 2 * (s.standardError ?? 0.05)));
      p.provenance[`groups.${g.id}.share`] = { status: 'measured', source, uncertainty: g.shareUncertainty, note: s.note };
    }
  }
  return p;
}

/**
 * Användarens vägningar av CMO123 2026-11-26 (för jämförelse i kalibreringsfliken).
 * 200 kg gods låg längst fram på flaket; exakt läge okänt (antaget: tyngdpunkt 0,4 m från framstammen).
 */
export function seedMeasurementsCMO123(cargo: CargoItem): Measurement[] {
  const common = {
    vehicleId: 'CMO123',
    date: '2026-11-26',
    scaleType: 'weighbridge_per_axle' as const,
    uncertainty_kg: 100,
    items: [cargo],
    notes: 'Fram och bak vägda var för sig. Serierna skiljer 140 kg i summa trots samma gods – vågens osäkerhet ≈ ±100 kg.',
  };
  return [
    {
      ...common,
      id: 'cmo123-2026-11-26-uppe',
      description: 'Stödaxel uppe, 200 kg gods längst fram',
      lifted: ['A3'],
      axleReadings: { A1: 4740, A2: 8940, A3: null },
    },
    {
      ...common,
      id: 'cmo123-2026-11-26-nere',
      description: 'Stödaxel nere, 200 kg gods längst fram (boggin vägd som helhet)',
      lifted: [],
      axleReadings: { A1: 5280, A2: null, A3: null },
      groupReadings: { bogie: 8260 },
    },
  ];
}
