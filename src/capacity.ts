/**
 * Lastkapacitet längs lastutrymmet.
 *
 * För varje längsposition u (lastens tyngdpunkt, mätt från framstammen, mitt i bredd) beräknas hur mycket
 * ytterligare last [kg] som kan läggas där innan någon viktgräns nås, och vilken gräns som då begränsar.
 *
 * Metod (se docs/FYSIK.md, "Lastkapacitet"):
 *  1. Varje gräns i ger en linjär övre gräns m_i = marginal_i / k_i(u), där k_i(u) är hur många kg av en
 *     tillskottslast vid u som hamnar på den kontrollerade storheten (axel, boggi, brutto). Om en axel
 *     avlastas (k < 0) ger "axeln får inte lyfta" gränsen R/|k|.
 *  2. m_lin = min_i m_i är en övre gräns (gränser kan bara bli strängare när lasten ökar, t.ex. om villkoret
 *     "ingen axel över 9,5 t" upphör att gälla).
 *  3. Resultatet verifieras med fullständig utvärdering (fysikmotor + regelverk) vid m_lin/2 och m_lin,
 *     och vid behov söks gränsen exakt med intervallhalvering (1 kg upplösning).
 *
 * Beräkningen använder nominella värden (inga osäkerhetsband) och en punktlast på centrumlinjen.
 * Den tar inte hänsyn till om golvytan vid positionen är ledig.
 */
import { DEFAULT_FLOOR_HEIGHT_M, itemsToLoads, type RoadClass } from './cargo/scenario';
import type { CargoItem } from './cargo/types';
import { failingChecks, fastEvaluate, isAllowed, isLimitCheck, type FastEval } from './fastEval';
import { PhysicsInputError, solveAxleLoads } from './physics/solver';
import type { PointLoad } from './physics/types';
import { kgToN, mmToM, nToKg } from './physics/units';
import type { Check } from './regulations/evaluate';
import { profileToRigidUnit } from './vehicles/adapter';
import type { VehicleProfile } from './vehicles/types';

export interface LimitRef {
  id: string;
  /** Kort namn, t.ex. "A1 axeltryck", "Boggitryck", "Bruttovikt", "Totalvikt (teknisk)" */
  label: string;
  /** Gränsvärde [kg], null för fysikaliska gränser */
  limit: number | null;
}

export interface CapacityPoint {
  /** Position [m] från framstammen */
  u: number;
  /** Ytterligare last som ryms med tyngdpunkt vid u [kg] (avrundat nedåt) */
  kg: number;
  /** Gränsen som begränsar, null om ingen känd gräns nås inom maxKg */
  limitedBy: LimitRef | null;
}

export interface CapacityResult {
  points: CapacityPoint[];
  /** Är nuvarande lastfall tillåtet? Om inte är kapaciteten 0 överallt. */
  baseAllowed: boolean;
  /** Vad som redan överskrids/inte kan fastställas, om baseAllowed är false */
  baseProblems: string[];
  /** Gränser som saknar värde (tekniska) och därför inte ingår */
  ignored: string[];
  best: CapacityPoint | null;
}

export interface CapacityOptions {
  roadClass: RoadClass;
  lifted: string[];
  /** Steg mellan positioner [m] (standard 0,1) */
  stepM?: number;
  /** Ta med fordonets tekniska gränser (standard true) */
  includeTechnical?: boolean;
  /** Övre sökgräns [kg] (standard 40 000) */
  maxKg?: number;
  /** Ytterligare punktlaster (t.ex. vertikal stödlast S på dragkopplingen) */
  extraLoads?: PointLoad[];
}

export function limitRef(c: Check): LimitRef {
  const id = c.id;
  let label = c.label;
  if (id.startsWith('legal.axle.')) label = `${id.slice('legal.axle.'.length)} axeltryck`;
  else if (id.startsWith('legal.group.')) label = c.label.split(' ')[0] ?? 'Axelgrupp';
  else if (id.startsWith('legal.gross.')) label = 'Bruttovikt';
  else if (id === 'tech.gross') label = 'Totalvikt (teknisk)';
  else if (id.startsWith('tech.axle.')) label = `${id.slice('tech.axle.'.length)} tekniskt axeltryck`;
  else if (id.startsWith('tech.group.')) label = 'Tekniskt grupptryck';
  return { id, label, limit: c.limit };
}

export function capacityProfile(v: VehicleProfile, items: CargoItem[], o: CapacityOptions): CapacityResult {
  const includeTechnical = o.includeTechnical ?? true;
  const step = o.stepM ?? 0.1;
  const maxKg = o.maxKg ?? 40000;
  const unit = profileToRigidUnit(v);
  const lifted = o.lifted;
  const x0 = mmToM(v.cargoSpace.front_mm);
  const L = mmToM(v.cargoSpace.length_mm);
  const z = (v.cargoSpace.floorHeight_mm === null ? DEFAULT_FLOOR_HEIGHT_M : mmToM(v.cargoSpace.floorHeight_mm)) + 0.6;
  const empty: CapacityResult = { points: [], baseAllowed: false, baseProblems: [], ignored: [], best: null };

  let baseLoads: PointLoad[];
  try {
    baseLoads = o.extraLoads?.length ? [...itemsToLoads(v, items), ...o.extraLoads] : itemsToLoads(v, items);
  } catch {
    return { ...empty, baseProblems: ['Ogiltiga kollin.'] };
  }

  const ev = (u: number | null, kg: number): FastEval =>
    fastEvaluate(v, unit, u === null || kg <= 0 ? baseLoads : [...baseLoads, { id: '__probe__', forceN: kgToN(kg), x: x0 + u, y: 0, z }], {
      roadClass: o.roadClass,
      lifted,
    });
  const ok = (e: FastEval) => isAllowed(e, includeTechnical);

  const base = ev(null, 0);
  const ignored = base.checks.filter((c) => c.category === 'technical' && c.limit === null).map((c) => c.label);
  const positions: number[] = [];
  for (let k = 0; k * step < L - 1e-9; k++) positions.push(Math.round(k * step * 1000) / 1000);
  positions.push(L);

  if (!ok(base)) {
    const f = failingChecks(base, includeTechnical);
    const baseProblems =
      f === 'invalid' ? ['Lastfallet är fysikaliskt orimligt.'] : f.map((c) => `${limitRef(c).label}${c.status === 'indeterminate' ? ' (kan inte fastställas)' : ' (överskriden)'}`);
    return { points: positions.map((u) => ({ u, kg: 0, limitedBy: null })), baseAllowed: false, baseProblems, ignored, best: null };
  }

  const PROBE = 1000;
  // Snabb lutning: bara fysiklösningen (ingen regelutvärdering) för provlasten.
  const probeAxles = (u: number): Record<string, number> | null => {
    try {
      const r = solveAxleLoads(unit, [...baseLoads, { id: '__probe__', forceN: kgToN(PROBE), x: x0 + u, y: 0, z }], { lifted });
      const out: Record<string, number> = {};
      for (const a of r.axles) out[a.id] = nToKg(a.loadN);
      return out;
    } catch (e) {
      if (e instanceof PhysicsInputError) return null;
      throw e;
    }
  };
  const groupAxles = new Map(v.groups.map((g) => [g.id, g.axleIds.filter((id) => !lifted.includes(id))] as const));
  /** Hur många kg av provlasten som hamnar på den storhet kontrollen gäller (axel, grupp, brutto). */
  const checkSlope = (c: Check, d: Record<string, number>): number | null => {
    if (c.id.startsWith('legal.axle.') || c.id.startsWith('tech.axle.')) return d[c.id.split('.')[2]!] ?? null;
    if (c.id.startsWith('legal.group.') || c.id.startsWith('tech.group.'))
      return (groupAxles.get(c.id.split('.')[2]!) ?? []).reduce((s, id) => s + (d[id] ?? 0), 0);
    if (c.id.includes('gross')) return Object.values(d).reduce((s, x) => s + x, 0);
    return null;
  };
  const firstFailure = (e: FastEval): LimitRef | null => {
    const f = failingChecks(e, includeTechnical);
    if (f === 'invalid') return { id: 'physics', label: 'Axel lyfter (fysikaliskt orimligt)', limit: null };
    if (!f.length) return null;
    // Störst relativ överskridning först
    const rel = (c: Check) => (c.limit ? (c.value.nominal - c.limit) / c.limit : 0);
    return limitRef([...f].sort((a, b) => rel(b) - rel(a))[0]!);
  };

  const points: CapacityPoint[] = positions.map((u) => {
    // 1. Linjär övre gräns (lutningar ur en fysiklösning med provlast)
    const pa = probeAxles(u);
    let mLin = maxKg;
    let arg: LimitRef | null = null;
    const dAxle: Record<string, number> = {};
    if (pa) for (const [id, R] of Object.entries(base.axleKg)) dAxle[id] = ((pa[id] ?? R) - R) / PROBE;
    for (const c of base.checks) {
      if (!pa || !isLimitCheck(c, includeTechnical) || c.limit === null || c.id === 'physics') continue;
      const slope = checkSlope(c, dAxle);
      if (slope === null) continue;
      if (slope > 1e-9) {
        const b = (c.limit - c.value.nominal) / slope;
        if (b < mLin) {
          mLin = b;
          arg = limitRef(c);
        }
      }
    }
    for (const [id, R] of Object.entries(base.axleKg)) {
      if (lifted.includes(id) || !pa) continue;
      const slope = dAxle[id]!;
      if (slope < -1e-9) {
        const b = R / -slope;
        if (b < mLin) {
          mLin = b;
          arg = { id: `physics.${id}`, label: `${id} lyfter (fysikaliskt orimligt)`, limit: null };
        }
      }
    }
    mLin = Math.max(0, Math.floor(mLin + 1e-6));
    // 2. Verifiera mot fullständig utvärdering (fysik + regelverk) vid m_lin/2 och m_lin.
    // På lastberoende boggi (t.ex. CMO123 med konkav A2-kurva) kan lokal linjär lutning underskatta kapaciteten;
    // sök i så fall exponentiellt uppåt innan bisektion till 1 kg.
    let lo = 0;
    let hi: number | null = null;
    for (const k of [2, 4]) {
      const m = Math.floor((mLin * k) / 4);
      if (m <= lo) continue;
      if (ok(ev(u, m))) lo = m;
      else {
        hi = m;
        break;
      }
    }
    if (hi === null && lo < maxKg) {
      if (!ok(ev(u, lo + 1))) {
        hi = lo + 1;
      } else {
        lo = lo + 1;
        let stepUp = Math.max(500, Math.floor(lo * 0.25));
        while (lo < maxKg) {
          const probe = Math.min(maxKg, lo + stepUp);
          if (ok(ev(u, probe))) {
            lo = probe;
            stepUp *= 2;
          } else {
            hi = probe;
            break;
          }
        }
      }
    }
    if (hi === null) return { u, kg: lo, limitedBy: lo >= maxKg ? null : arg };
    // 3. Intervallhalvering till 1 kg
    while (hi - lo > 1) {
      const mid = Math.floor((lo + hi) / 2);
      if (ok(ev(u, mid))) lo = mid;
      else hi = mid;
    }
    return { u, kg: lo, limitedBy: firstFailure(ev(u, hi)) ?? arg };
  });

  const best = points.reduce<CapacityPoint | null>((b, p) => (!b || p.kg > b.kg ? p : b), null);
  return { points, baseAllowed: true, baseProblems: [], ignored, best };
}
