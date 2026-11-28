/**
 * Lossningsförlopp: axeltryck och laglighet efter varje lossningsstopp.
 *
 * När gods lossas längst bak flyttas lastens tyngdpunkt framåt. Framaxeln kan då bli tyngre än vid
 * avgång, trots att fordonet blir lättare (se docs/FYSIK.md). Kollin utan stoppnummer antas ligga
 * kvar hela rundan.
 */
import { analyze, type Analysis } from './analysis';
import type { RoadClass } from './cargo/scenario';
import type { CargoItem } from './cargo/types';
import { worst, type CheckStatus } from './regulations/evaluate';
import type { VehicleProfile } from './vehicles/types';

export interface UnloadStep {
  /** null = avgång (allt lastat) */
  stop: number | null;
  label: string;
  /** Namn på kollin som lossas vid detta stopp */
  unloaded: string[];
  /** Antal kollin kvar efter stoppet */
  remaining: number;
  analysis: Analysis;
  /** Liftbara axlar som kan lyftas lagligt i detta läge */
  canLift: string[];
}

export interface UnloadPlan {
  steps: UnloadStep[];
  /** Sämsta juridiska status under hela rundan */
  worstLegal: CheckStatus;
  /** Steg där status är sämre än "nära gräns" */
  problems: { label: string; status: CheckStatus; checks: string[] }[];
}

export function unloadingPlan(v: VehicleProfile, items: CargoItem[], o: { roadClass: RoadClass; lifted: string[] }): UnloadPlan | null {
  const loaded = items.filter((i) => i.loaded);
  const stops = [...new Set(loaded.map((i) => i.stop).filter((s): s is number => s !== null))].sort((a, b) => a - b);
  if (stops.length === 0) return null;
  const liftable = v.axles.filter((a) => a.liftable && !o.lifted.includes(a.id)).map((a) => a.id);

  const step = (stop: number | null, label: string, remainingItems: CargoItem[], unloaded: string[]): UnloadStep => {
    const analysis = analyze(v, remainingItems, { roadClass: o.roadClass, lifted: o.lifted, samples: 0 });
    const canLift = liftable.filter((id) => {
      const a = analyze(v, remainingItems, { roadClass: o.roadClass, lifted: [...o.lifted, id], samples: 0 });
      return a.ok && (a.evaluation?.legal === 'ok' || a.evaluation?.legal === 'near');
    });
    return { stop, label, unloaded, remaining: remainingItems.length, analysis, canLift };
  };

  const steps: UnloadStep[] = [step(null, 'Avgång', loaded, [])];
  for (const s of stops) {
    const remaining = loaded.filter((i) => i.stop === null || i.stop > s);
    const now = loaded.filter((i) => i.stop === s).map((i) => i.name);
    steps.push(step(s, `Efter stopp ${s}`, remaining, now));
  }
  let worstLegal: CheckStatus = 'ok';
  const problems: UnloadPlan['problems'] = [];
  for (const st of steps) {
    const legal = st.analysis.evaluation?.legal ?? 'indeterminate';
    worstLegal = worst(worstLegal, legal);
    if (legal === 'over' || legal === 'indeterminate')
      problems.push({
        label: st.label,
        status: legal,
        checks: (st.analysis.evaluation?.checks ?? [])
          .filter((c) => c.category === 'legal' && c.status === legal)
          .map((c) => c.label.split(' (')[0]!),
      });
  }
  return { steps, worstLegal, problems };
}
