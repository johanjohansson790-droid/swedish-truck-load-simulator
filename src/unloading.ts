/**
 * Lossningsförlopp: axeltryck och laglighet efter varje lossningsstopp.
 *
 * När gods lossas längst bak flyttas lastens tyngdpunkt framåt. Framaxeln kan då bli tyngre än vid
 * avgång, trots att fordonet blir lättare (se docs/FYSIK.md). Kollin utan stoppnummer antas ligga
 * kvar hela rundan.
 */
import { analyze, type Analysis } from './analysis';
import type { DoubleDeckConfig } from './cargo/doubleDeck';
import type { RoadClass } from './cargo/scenario';
import type { ThermoWallConfig } from './cargo/thermoWall';
import type { CargoItem } from './cargo/types';
import type { PointLoad } from './physics/types';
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
  /** Sämsta tekniska status under rundan (okända tekniska gränser räknas inte) */
  worstTechnical: CheckStatus;
  /** Steg med överlast eller obestämd laglighet (juridiskt), eller teknisk överlast */
  problems: { label: string; status: CheckStatus; category: 'legal' | 'technical'; checks: string[] }[];
}

export function unloadingPlan(
  v: VehicleProfile,
  items: CargoItem[],
  o: {
    roadClass: RoadClass;
    lifted: string[];
    extraLoads?: PointLoad[];
    doubleDeck?: DoubleDeckConfig | null;
    thermoWall?: ThermoWallConfig | null;
  },
): UnloadPlan | null {
  const loaded = items.filter((i) => i.loaded);
  const stops = [...new Set(loaded.map((i) => i.stop).filter((s): s is number => s !== null))].sort((a, b) => a - b);
  if (stops.length === 0) return null;
  const liftable = v.axles.filter((a) => a.liftable && !o.lifted.includes(a.id)).map((a) => a.id);
  const extraOpt = {
    ...(o.extraLoads?.length ? { extraLoads: o.extraLoads } : {}),
    ...(o.doubleDeck ? { doubleDeck: o.doubleDeck } : {}),
    ...(o.thermoWall ? { thermoWall: o.thermoWall } : {}),
  };

  const step = (stop: number | null, label: string, remainingItems: CargoItem[], unloaded: string[]): UnloadStep => {
    const analysis = analyze(v, remainingItems, { roadClass: o.roadClass, lifted: o.lifted, samples: 0, ...extraOpt });
    const canLift = liftable.filter((id) => {
      const a = analyze(v, remainingItems, { roadClass: o.roadClass, lifted: [...o.lifted, id], samples: 0, ...extraOpt });
      const techOver = (a.evaluation?.checks ?? []).some((c) => c.category === 'technical' && c.limit !== null && c.status === 'over');
      return a.ok && !techOver && (a.evaluation?.legal === 'ok' || a.evaluation?.legal === 'near');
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
  let worstTechnical: CheckStatus = 'ok';
  const problems: UnloadPlan['problems'] = [];
  for (const st of steps) {
    const checks = st.analysis.evaluation?.checks ?? [];
    const legal = st.analysis.evaluation?.legal ?? 'indeterminate';
    worstLegal = worst(worstLegal, legal);
    if (legal === 'over' || legal === 'indeterminate')
      problems.push({
        label: st.label,
        status: legal,
        category: 'legal',
        checks: checks.filter((c) => c.category === 'legal' && c.status === legal).map((c) => c.label.split(' (')[0]!),
      });
    const techOver = checks.filter((c) => c.category === 'technical' && c.limit !== null && c.status === 'over');
    for (const c of checks) if (c.category === 'technical' && c.limit !== null) worstTechnical = worst(worstTechnical, c.status);
    if (techOver.length)
      problems.push({ label: st.label, status: 'over', category: 'technical', checks: techOver.map((c) => c.label) });
  }
  return { steps, worstLegal, worstTechnical, problems };
}
