/**
 * Automatisk lastplanering. Genererar kandidatplaner (radpackning × orientering ×
 * sortering × förskjutning), utvärderar varje plan med fysikmotor + regelverk och
 * väljer de bästa planerna enligt olika mål. Optimeraren ändrar aldrig fysiken –
 * den anropar samma analys som gränssnittet.
 */
import { analyze, type Analysis } from '../analysis';
import { boxesOverlap } from '../cargo/collision';
import { cargoSpaceOf } from '../cargo/scenario';
import type { RoadClass } from '../cargo/scenario';
import type { CargoItem } from '../cargo/types';
import type { VehicleProfile } from '../vehicles/types';

export type Orientation = 'length' | 'cross';
export type SortStrategy = 'asis' | 'heavyFront' | 'heavyRear' | 'heavyMiddle';

export interface PlanMetrics {
  /** Minsta marginal (kg) till axel-/gruppgräns (juridisk eller känd teknisk) */
  minAxleMarginKg: number;
  /** Minsta relativa marginal (andel av gränsen) */
  minRelMargin: number;
  overloadKg: number;
  steerShare: number;
  driveShare: number;
  lateralOffsetMm: number;
  frontGapMm: number;
  rearGapMm: number;
  unloadOrderOk: boolean;
}

export interface Plan {
  id: string;
  title: string;
  description: string;
  items: CargoItem[];
  analysis: Analysis;
  metrics: PlanMetrics;
  pros: string[];
  cons: string[];
  params: { orientation: Orientation; sort: SortStrategy; offset: number; partialRowFirst: boolean };
}

export interface OptimizeInput {
  vehicle: VehicleProfile;
  items: CargoItem[];
  roadClass: RoadClass;
  lifted: string[];
  /** Steg för förskjutningssökning [m] */
  offsetStep?: number;
  minSteerShare?: number;
  minDriveShare?: number;
}

interface Row {
  items: CargoItem[];
  depth: number;
}

function dims(i: CargoItem, rotated: boolean) {
  return { du: rotated ? i.width : i.length, dv: rotated ? i.length : i.width };
}

function sortItems(items: CargoItem[], s: SortStrategy): CargoItem[] {
  // Lossningsordning först: högst stoppnummer (lossas sist) längst fram.
  const stopKey = (i: CargoItem) => -(i.stop ?? 0);
  const arr = [...items];
  const byMass = (a: CargoItem, b: CargoItem) => b.mass - a.mass;
  if (s === 'heavyFront') arr.sort(byMass);
  else if (s === 'heavyRear') arr.sort((a, b) => -byMass(a, b));
  else if (s === 'heavyMiddle') {
    arr.sort(byMass);
    const out: CargoItem[] = [];
    arr.forEach((it, k) => (k % 2 === 0 ? out.push(it) : out.unshift(it)));
    arr.splice(0, arr.length, ...out);
  }
  // Stabil sortering på stopp (behåller viktordningen inom samma stopp)
  return arr.map((it, k) => ({ it, k })).sort((a, b) => stopKey(a.it) - stopKey(b.it) || a.k - b.k).map((o) => o.it);
}

/** Packa i rader tvärs lastutrymmet. Returnerar null om något kolli inte får plats i bredd. */
export function packRows(items: CargoItem[], orientation: Orientation, width: number): Row[] | null {
  const rows: Row[] = [];
  let cur: CargoItem[] = [];
  let usedV = 0;
  let curStop: number | null | undefined = undefined;
  for (const it of items) {
    // Prova vald orientering först, annars den andra.
    let rotated = orientation === 'cross';
    let d = dims(it, rotated);
    if (d.dv > width + 1e-9) {
      rotated = !rotated;
      d = dims(it, rotated);
      if (d.dv > width + 1e-9) return null;
    }
    // Ny rad om bredden tar slut eller om stopp byts (rader blandar inte stopp → enklare lossning)
    if (cur.length && (usedV + d.dv > width + 1e-9 || it.stop !== curStop)) {
      rows.push({ items: cur, depth: Math.max(...cur.map((c) => dims(c, c.rotated).du)) });
      cur = [];
      usedV = 0;
    }
    cur.push({ ...it, rotated });
    usedV += d.dv;
    curStop = it.stop;
  }
  if (cur.length) rows.push({ items: cur, depth: Math.max(...cur.map((c) => dims(c, c.rotated).du)) });
  return rows;
}

/** Placera rader från u = offset. Inom varje rad: tyngst i mitten, centrerad i sidled. */
export function layoutRows(rows: Row[], offset: number, width: number): CargoItem[] {
  const out: CargoItem[] = [];
  let u = offset;
  for (const r of rows) {
    const sorted = [...r.items].sort((a, b) => b.mass - a.mass);
    const order: CargoItem[] = [];
    sorted.forEach((it, k) => (k % 2 === 0 ? order.push(it) : order.unshift(it)));
    const total = order.reduce((s, it) => s + dims(it, it.rotated).dv, 0);
    let v = (width - total) / 2;
    for (const it of order) {
      out.push({ ...it, u: round(u), v: round(v), w: 0 });
      v += dims(it, it.rotated).dv;
    }
    u += r.depth;
  }
  return out;
}

const round = (m: number) => Math.round(m * 1e4) / 1e4;

export function planMetrics(v: VehicleProfile, a: Analysis, items: CargoItem[], spaceLength: number): PlanMetrics {
  let minAbs = Infinity;
  let minRel = Infinity;
  let over = 0;
  for (const c of a.evaluation?.checks ?? []) {
    if (c.category === 'advisory' || c.isMinimum || c.limit === null) continue;
    if (c.id.includes('gross')) continue; // bruttovikt oberoende av placering
    const m = c.limit - c.value.nominal;
    minAbs = Math.min(minAbs, m);
    minRel = Math.min(minRel, m / c.limit);
    if (m < 0) over += -m;
  }
  const loaded = items.filter((i) => i.loaded);
  const u0 = loaded.length ? Math.min(...loaded.map((i) => i.u)) : 0;
  const u1 = loaded.length ? Math.max(...loaded.map((i) => i.u + dims(i, i.rotated).du)) : 0;
  const sd = steerAndDrive(v, a);
  return {
    minAxleMarginKg: minAbs,
    minRelMargin: minRel,
    overloadKg: over,
    steerShare: sd.steer,
    driveShare: sd.drive,
    lateralOffsetMm: Math.abs(a.cog?.y ?? 0),
    frontGapMm: u0 * 1000,
    rearGapMm: (spaceLength - u1) * 1000,
    unloadOrderOk: unloadOrderOk(loaded),
  };
}

/**
 * Lossning bakifrån: kolli som lossas först (lågt stoppnummer) ska stå längre bak (större u)
 * än kolli som lossas senare, så att inget kolli blockeras av gods som ska lossas senare.
 */
export function unloadOrderOk(items: CargoItem[]): boolean {
  const withStop = items.filter((i) => i.stop !== null);
  for (const a of withStop)
    for (const b of withStop)
      if (a.stop! < b.stop! && a.u + dims(a, a.rotated).du <= b.u + 1e-6) return false;
  return true;
}

function steerAndDrive(v: VehicleProfile, a: Analysis) {
  const gross = a.gross.nominal || 1;
  const steer = a.axles.filter((x) => v.axles.find((y) => y.id === x.id)?.role === 'steer').reduce((s, x) => s + x.load, 0);
  const drive = a.axles.filter((x) => v.axles.find((y) => y.id === x.id)?.driven).reduce((s, x) => s + x.load, 0);
  return { steer: steer / gross, drive: drive / gross };
}

/** Sammanvägd poäng (högre = bättre) för målet "balanserad". */
export function balancedScore(m: PlanMetrics, minSteer: number, minDrive: number): number {
  return (
    m.minRelMargin * 100 -
    m.overloadKg * 1 -
    Math.max(0, minSteer - m.steerShare) * 500 -
    Math.max(0, minDrive - m.driveShare) * 500 -
    m.lateralOffsetMm / 20 -
    m.frontGapMm / 200 -
    (m.unloadOrderOk ? 0 : 1000)
  );
}

export function generateCandidates(inp: OptimizeInput): Plan[] {
  const v = inp.vehicle;
  const space = cargoSpaceOf(v);
  const fixed = inp.items.filter((i) => i.loaded && i.fixed);
  const movable = inp.items.filter((i) => i.loaded && !i.fixed);
  const unloaded = inp.items.filter((i) => !i.loaded);
  const step = inp.offsetStep ?? 0.1;
  const plans: Plan[] = [];
  const hasStops = movable.some((i) => i.stop !== null);
  for (const orientation of ['length', 'cross'] as Orientation[])
    for (const sort of ['asis', 'heavyFront', 'heavyRear', 'heavyMiddle'] as SortStrategy[])
      for (const partialRowFirst of hasStops ? [false] : [false, true]) {
        let rows = packRows(sortItems(movable, sort), orientation, space.width);
        if (!rows) continue;
        if (partialRowFirst) rows = [...rows].reverse();
        const blockLen = rows.reduce((s, r) => s + r.depth, 0);
        if (blockLen > space.length + 1e-9) continue;
        const free = space.length - blockLen;
        const nSteps = Math.max(0, Math.floor(free / step + 1e-9));
        const offsets = new Set<number>();
        for (let k = 0; k <= nSteps; k++) offsets.add(round(k * step));
        offsets.add(round(free));
        for (const offset of offsets) {
          const placed = layoutRows(rows, offset, space.width);
          if (placed.some((p) => fixed.some((f) => boxesOverlap(p, f)))) continue;
          const items = [...fixed, ...placed, ...unloaded];
          const a = analyze(v, items, { roadClass: inp.roadClass, lifted: inp.lifted, samples: 0 });
          if (!a.ok) continue;
          const m = planMetrics(v, a, items, space.length);
          plans.push({
            id: `${orientation}-${sort}-${partialRowFirst ? 'pf' : 'pl'}-${offset}`,
            title: '',
            description: '',
            items,
            analysis: a,
            metrics: m,
            pros: [],
            cons: [],
            params: { orientation, sort, offset, partialRowFirst },
          });
        }
      }
  return plans;
}

function describe(p: Plan, minSteer: number, minDrive: number): Plan {
  const m = p.metrics;
  const pros: string[] = [];
  const cons: string[] = [];
  if (m.overloadKg > 0) cons.push(`Överlast på axel/grupp: ${Math.round(m.overloadKg)} kg.`);
  else pros.push(`Minsta marginal till axel-/boggigräns: ${Math.round(m.minAxleMarginKg)} kg (${(m.minRelMargin * 100).toFixed(1).replace('.', ',')} %).`);
  if (m.frontGapMm < 1) pros.push('Lasten står mot framstammen – blockering framåt ger enklare lastsäkring.');
  else cons.push(`Lucka mot framstammen ${Math.round(m.frontGapMm)} mm – kräver kompletterande lastsäkring framåt (t.ex. blockering/spärrbalk).`);
  if (m.steerShare < minSteer) cons.push(`Låg styraxellast (${(m.steerShare * 100).toFixed(1)} %).`);
  else pros.push(`Styraxelandel ${(m.steerShare * 100).toFixed(1).replace('.', ',')} %.`);
  if (m.driveShare < minDrive) cons.push(`Låg drivaxelandel (${(m.driveShare * 100).toFixed(1)} %) – sämre dragförmåga.`);
  else pros.push(`Drivaxelandel ${(m.driveShare * 100).toFixed(1).replace('.', ',')} %.`);
  if (m.lateralOffsetMm > 20) cons.push(`Lateral obalans: tyngdpunkt ${Math.round(m.lateralOffsetMm)} mm från centrumlinjen.`);
  if (!m.unloadOrderOk) cons.push('Lossningsordningen respekteras inte.');
  const orient = p.params.orientation === 'length' ? 'längsgående pallar' : 'tvärgående pallar';
  return { ...p, pros, cons, description: `${orient}, förskjutning ${Math.round(p.params.offset * 1000)} mm från framstammen` };
}

/**
 * Returnera upp till fyra alternativa planer med olika mål. Dubbletter tas bort.
 */
export function optimize(inp: OptimizeInput): { plans: Plan[]; evaluated: number; message: string } {
  const minSteer = inp.minSteerShare ?? 0.2;
  const minDrive = inp.minDriveShare ?? 0.25;
  const cands = generateCandidates(inp);
  if (cands.length === 0)
    return { plans: [], evaluated: 0, message: 'Ingen giltig placering hittades (godset får inte plats eller ger orimligt lastfall).' };
  const pick = (title: string, score: (p: Plan) => number, filter: (p: Plan) => boolean = () => true): Plan | null => {
    const pool = cands.filter(filter);
    if (!pool.length) return null;
    const best = pool.reduce((a, b) => (score(b) > score(a) ? b : a));
    return { ...describe(best, minSteer, minDrive), title };
  };
  const legal = (p: Plan) => p.metrics.overloadKg === 0;
  const out = [
    pick('Balanserad (största minsta marginal)', (p) => balancedScore(p.metrics, minSteer, minDrive)),
    pick('Mot framstammen (enklast lastsäkring)', (p) => balancedScore(p.metrics, minSteer, minDrive), (p) => p.metrics.frontGapMm < 1),
    pick('Max drivaxellast (dragförmåga)', (p) => p.metrics.driveShare * 100 + p.metrics.minRelMargin * 10, legal),
    pick('Max styraxellast (styrförmåga)', (p) => p.metrics.steerShare * 100 + p.metrics.minRelMargin * 10, legal),
  ].filter((p): p is Plan => p !== null);
  const uniq: Plan[] = [];
  for (const p of out) if (!uniq.some((q) => q.id === p.id)) uniq.push(p);
  return { plans: uniq, evaluated: cands.length, message: `${cands.length} kandidatplaner utvärderade.` };
}
