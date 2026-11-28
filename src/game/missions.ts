/**
 * Uppdrag och poäng. Ren logik utan grafik: samma fysikmotor och regelverk som resten av appen avgör
 * om ett uppdrag är klarat. Spelreglerna gör aldrig fysiken mildare, och en laglighet som inte kan
 * fastställas ger aldrig godkänt eller poäng.
 */
import type { Analysis } from '../analysis';
import { makePallet, type RoadClass, type Scenario } from '../cargo/scenario';
import type { CargoItem, CargoKind } from '../cargo/types';
import { unloadOrderOk } from '../optimizer/optimize';
import type { CheckStatus } from '../regulations/evaluate';
import type { UnloadPlan } from '../unloading';
import { overallStatus, tightest } from '../ui/components/limits';

export type Difficulty = 'Lätt' | 'Medel' | 'Svår';

export interface CargoSpec {
  kind: CargoKind;
  mass: number;
  count: number;
  /** Lossningsstopp (1 = lossas först), null = följer med hela rundan */
  stop?: number | null;
  name?: string;
}

export interface Mission {
  id: string;
  title: string;
  difficulty: Difficulty;
  /** Kort uppdragsbeskrivning (följesedel) */
  briefing: string;
  /** Tips som visas i uppdragsrutan */
  tip: string;
  vehicleId: string;
  roadClass: RoadClass;
  lifted: string[];
  /** Får spelaren lyfta/sänka stödaxeln? */
  liftLocked: boolean;
  cargo: CargoSpec[];
  goals: {
    /** Allt gods måste lastas */
    allLoaded?: boolean;
    /** Minsta lastvikt [kg] (spelaren väljer vilka kollin) */
    minPayload_kg?: number;
    /** Minsta relativa marginal till närmaste axel-/boggi-/bruttogräns (t.ex. 0,03 = 3 %) */
    minMargin?: number;
    /** Lossningsordningen ska följas och lasten vara laglig efter varje stopp */
    unloadOrder?: boolean;
  };
  /** Referenstid [s] och referensantal drag för full tids- och dragpoäng */
  parSeconds: number;
  parMoves: number;
}

/** Gods i följesedelsform → kollin på kajen (deterministiska id:n). */
export function missionItems(m: Mission): CargoItem[] {
  const out: CargoItem[] = [];
  let n = 1;
  for (const c of m.cargo)
    for (let k = 0; k < c.count; k++) {
      const p = makePallet(c.kind, c.mass, 0, 0, c.name ? `${c.name} ${k + 1}` : `Pall ${n}`);
      out.push({ ...p, id: `${m.id}-${n}`, loaded: false, stop: c.stop ?? null });
      n++;
    }
  return out;
}

export function missionScenario(m: Mission): Scenario {
  return {
    schemaVersion: 1,
    id: `mission-${m.id}`,
    name: m.title,
    vehicleId: m.vehicleId,
    roadClass: m.roadClass,
    liftedAxles: [...m.lifted],
    items: missionItems(m),
    notes: m.briefing,
    updatedAt: new Date(0).toISOString(),
  };
}

export const MISSIONS: Mission[] = [
  {
    id: 'm1',
    title: 'Första lasset',
    difficulty: 'Lätt',
    briefing: '8 EUR-pallar à 600 kg till grossisten. Lasta allt utan överlast.',
    tip: 'Dra pallarna från kajen upp på flaket. Siffrorna vid hjulen visar axeltrycket.',
    vehicleId: 'CMO123',
    roadClass: 'BK1',
    lifted: [],
    liftLocked: false,
    cargo: [{ kind: 'EUR', mass: 600, count: 8 }],
    goals: { allLoaded: true },
    parSeconds: 90,
    parMoves: 8,
  },
  {
    id: 'm2',
    title: 'Stödaxeln uppe',
    difficulty: 'Lätt',
    briefing: '6 EUR-pallar à 500 kg. Kunden vill att stödaxeln är upplyft hela vägen.',
    tip: 'Med stödaxeln uppe bär drivaxeln allt bakåt. Lägg lasten långt fram.',
    vehicleId: 'CMO123',
    roadClass: 'BK1',
    lifted: ['A3'],
    liftLocked: true,
    cargo: [{ kind: 'EUR', mass: 500, count: 6 }],
    goals: { allLoaded: true },
    parSeconds: 90,
    parMoves: 6,
  },
  {
    id: 'm3',
    title: 'Tungt och lätt',
    difficulty: 'Medel',
    briefing: '6 tunga pallar à 1 100 kg och 8 lätta à 300 kg. Minst 8 % marginal till varje gräns.',
    tip: 'Hur tunga pallar placeras avgör fördelningen mellan framaxel och boggi.',
    vehicleId: 'CMO123',
    roadClass: 'BK1',
    lifted: [],
    liftLocked: false,
    cargo: [
      { kind: 'EUR', mass: 1100, count: 6, name: 'Tung' },
      { kind: 'EUR', mass: 300, count: 8, name: 'Lätt' },
    ],
    goals: { allLoaded: true, minMargin: 0.08 },
    parSeconds: 180,
    parMoves: 14,
  },
  {
    id: 'm4',
    title: 'Två stopp',
    difficulty: 'Medel',
    briefing: '6 pallar till stopp 1 och 6 till stopp 2, à 800 kg. Stopp 1 lossas först – bakifrån.',
    tip: 'Gods till stopp 1 ska stå längst bak. När det är lossat flyttas tyngdpunkten framåt – håll koll på framaxeln.',
    vehicleId: 'CMO123',
    roadClass: 'BK1',
    lifted: [],
    liftLocked: false,
    cargo: [
      { kind: 'EUR', mass: 800, count: 6, stop: 1, name: 'Stopp 1' },
      { kind: 'EUR', mass: 800, count: 6, stop: 2, name: 'Stopp 2' },
    ],
    goals: { allLoaded: true, unloadOrder: true },
    parSeconds: 240,
    parMoves: 12,
  },
  {
    id: 'm5',
    title: 'Fullt flak',
    difficulty: 'Svår',
    briefing: '18 EUR-pallar – 6 tunga à 1 100 kg och 12 lätta à 500 kg. Flaket blir fullt. Lasta allt utan överlast.',
    tip: 'När flaket är fullt kan lasten inte flyttas – bara ordningen avgör. Var hamnar de tunga pallarna?',
    vehicleId: 'CMO123',
    roadClass: 'BK1',
    lifted: [],
    liftLocked: false,
    cargo: [
      { kind: 'EUR', mass: 1100, count: 6, name: 'Tung' },
      { kind: 'EUR', mass: 500, count: 12, name: 'Lätt' },
    ],
    goals: { allLoaded: true },
    parSeconds: 240,
    parMoves: 18,
  },
  {
    id: 'm6',
    title: 'Bärighetsklass 2',
    difficulty: 'Svår',
    briefing: 'Vägen är BK2. Lasta minst 8 000 kg av godset på kajen utan överlast – resten får stå kvar.',
    tip: 'BK2 har lägre gränser för axlar, boggi och bruttovikt. Välj pallar och placering med omsorg.',
    vehicleId: 'CMO123',
    roadClass: 'BK2',
    lifted: [],
    liftLocked: false,
    cargo: [
      { kind: 'EUR', mass: 900, count: 6, name: 'Tung' },
      { kind: 'EUR', mass: 450, count: 8, name: 'Lätt' },
    ],
    goals: { minPayload_kg: 8000 },
    parSeconds: 240,
    parMoves: 12,
  },
];

export interface Objective {
  id: string;
  text: string;
  done: boolean;
  /** Visas när målet inte är uppfyllt */
  detail?: string;
}

export interface MissionState {
  objectives: Objective[];
  passed: boolean;
  /** Minsta relativa marginal till någon känd gräns (null om okänd) */
  margin: number | null;
  status: CheckStatus;
}

const pct = (x: number) => `${(x * 100).toLocaleString('sv-SE', { maximumFractionDigits: 1 })} %`;
const kg = (x: number) => `${Math.round(x).toLocaleString('sv-SE')} kg`;

/** Målen och om de är uppfyllda just nu. */
export function missionState(m: Mission, items: CargoItem[], a: Analysis, unload: UnloadPlan | null): MissionState {
  const loaded = items.filter((i) => i.loaded);
  const { status, techOver } = overallStatus(a.evaluation);
  const tight = tightest(a.evaluation);
  const margin = tight ? tight.margin : null;
  const obj: Objective[] = [];

  if (m.goals.allLoaded) {
    const left = items.length - loaded.length;
    obj.push({ id: 'all', text: `Lasta alla ${items.length} kollin`, done: left === 0, detail: left ? `${left} kvar på kajen` : undefined });
  }
  if (m.goals.minPayload_kg !== undefined) {
    const p = loaded.reduce((s, i) => s + i.mass, 0);
    obj.push({ id: 'payload', text: `Lasta minst ${kg(m.goals.minPayload_kg)}`, done: p >= m.goals.minPayload_kg, detail: `${kg(p)} lastat` });
  }
  const placementOk = a.placement.length === 0;
  const legalOk = a.ok && placementOk && !techOver && (status === 'ok' || status === 'near');
  obj.push({
    id: 'legal',
    text: 'Ingen överlast',
    done: legalOk && loaded.length > 0,
    detail: !placementOk
      ? 'kollision eller utanför flaket'
      : status === 'indeterminate'
        ? 'kan inte fastställas – uppgift saknas'
        : status === 'over' || techOver
          ? 'en gräns överskrids'
          : undefined,
  });
  if (m.goals.minMargin !== undefined) {
    obj.push({
      id: 'margin',
      text: `Minst ${pct(m.goals.minMargin)} marginal till varje gräns`,
      done: margin !== null && margin >= m.goals.minMargin - 1e-9 && legalOk,
      detail: margin === null ? 'kan inte fastställas' : `minsta marginal ${pct(margin)}`,
    });
  }
  if (m.goals.unloadOrder) {
    const orderOk = unloadOrderOk(loaded);
    obj.push({ id: 'order', text: 'Stopp 1 lastat bakom stopp 2', done: orderOk && loaded.length > 0, detail: orderOk ? undefined : 'gods blockeras vid lossning' });
    const stepsOk = !!unload && unload.problems.length === 0;
    obj.push({
      id: 'steps',
      text: 'Laglig efter varje lossningsstopp',
      done: stepsOk,
      detail: !unload ? 'inga stopp lastade' : unload.problems.map((p) => p.label).join(', ') || undefined,
    });
  }
  return { objectives: obj, passed: obj.every((o) => o.done), margin, status };
}

export interface ScoreInput {
  passed: boolean;
  margin: number | null;
  seconds: number;
  moves: number;
  /** Antal gånger spelaren tog hjälp (★ Bästa plats, åtgärdsförslag) */
  hints: number;
}

export interface Score {
  total: number;
  stars: 0 | 1 | 2 | 3;
  parts: { label: string; points: number }[];
}

export const SCORE = {
  base: 500,
  /** Poäng per procentenhet marginal, högst marginMax */
  perMarginPct: 30,
  marginMax: 300,
  timeMax: 200,
  /** Avdrag per drag över referens, högst moveMax */
  perExtraMove: 10,
  moveMax: 150,
  perHint: 100,
  twoStars: 750,
  threeStars: 900,
} as const;

/**
 * Poäng (högst 1 000):
 *   grund 500 om uppdraget är klarat, annars 0 totalt
 * + marginal: 30 poäng per procentenhet till närmaste gräns, högst 300
 * + tid: 200 inom referenstiden, sedan linjärt ned till 0 vid tre gånger referenstiden
 * − drag över referens: 10 per drag, högst 150
 * − hjälp: 100 per gång
 * Stjärnor: 1 = klarat, 2 = minst 750, 3 = minst 900. Totalen blir aldrig negativ.
 */
export function scoreMission(m: Mission, s: ScoreInput): Score {
  if (!s.passed || s.margin === null) return { total: 0, stars: 0, parts: [{ label: 'Uppdraget inte klarat', points: 0 }] };
  const marginPts = Math.min(SCORE.marginMax, Math.round(Math.max(0, s.margin) * 100 * SCORE.perMarginPct));
  const t = Math.max(0, s.seconds);
  const timePts = t <= m.parSeconds ? SCORE.timeMax : Math.max(0, Math.round(SCORE.timeMax * (1 - (t - m.parSeconds) / (2 * m.parSeconds))));
  const movePen = Math.min(SCORE.moveMax, Math.max(0, s.moves - m.parMoves) * SCORE.perExtraMove);
  const hintPen = s.hints * SCORE.perHint;
  const parts = [
    { label: 'Klarat', points: SCORE.base },
    { label: 'Marginal', points: marginPts },
    { label: 'Tid', points: timePts },
  ];
  if (movePen) parts.push({ label: 'Extra drag', points: -movePen });
  if (hintPen) parts.push({ label: 'Hjälp', points: -hintPen });
  const total = Math.max(0, parts.reduce((a, p) => a + p.points, 0));
  const stars = total >= SCORE.threeStars ? 3 : total >= SCORE.twoStars ? 2 : 1;
  return { total, stars, parts };
}

export interface MissionRecord {
  best: number;
  stars: number;
}

/** Uppdatera bästa resultat (sparas per uppdrag). */
export function recordResult(prev: Record<string, MissionRecord>, id: string, s: Score): Record<string, MissionRecord> {
  const p = prev[id];
  if (p && p.best >= s.total) return prev;
  return { ...prev, [id]: { best: s.total, stars: Math.max(s.stars, p?.stars ?? 0) } };
}
