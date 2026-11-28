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
 *  3. Resultatet verifieras med fullständig utvärdering (fysikmotor + regelverk) i fyra punkter upp till
 *     m_lin, och vid behov söks gränsen exakt med intervallhalvering (1 kg upplösning).
 *
 * Beräkningen använder nominella värden (inga osäkerhetsband) och en punktlast på centrumlinjen.
 * Den tar inte hänsyn till om golvytan vid positionen är ledig.
 */
import { DEFAULT_FLOOR_HEIGHT_M, itemsToLoads, type RoadClass } from './cargo/scenario';
import type { CargoItem } from './cargo/types';
import { failingChecks, fastEvaluate, isAllowed, isLimitCheck, type FastEval } from './fastEval';
import type { PointLoad } from './physics/types';
import { kgToN, mmToM } from './physics/units';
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
    baseLoads = itemsToLoads(v, items);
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
  const firstFailure = (e: FastEval): LimitRef | null => {
    const f = failingChecks(e, includeTechnical);
    if (f === 'invalid') return { id: 'physics', label: 'Axel lyfter (fysikaliskt orimligt)', limit: null };
    if (!f.length) return null;
    // Störst relativ överskridning först
    const rel = (c: Check) => (c.limit ? (c.value.nominal - c.limit) / c.limit : 0);
    return limitRef([...f].sort((a, b) => rel(b) - rel(a))[0]!);
  };

  const points: CapacityPoint[] = positions.map((u) => {
    // 1. Linjär övre gräns
    const p = ev(u, PROBE);
    let mLin = maxKg;
    let arg: LimitRef | null = null;
    for (const c of base.checks) {
      if (!isLimitCheck(c, includeTechnical) || c.limit === null || c.id === 'physics') continue;
      const pc = p.checks.find((x) => x.id === c.id);
      if (!pc) continue;
      const slope = (pc.value.nominal - c.value.nominal) / PROBE;
      if (slope > 1e-9) {
        const b = (c.limit - c.value.nominal) / slope;
        if (b < mLin) {
          mLin = b;
          arg = limitRef(c);
        }
      }
    }
    for (const [id, R] of Object.entries(base.axleKg)) {
      if (lifted.includes(id)) continue;
      const slope = ((p.axleKg[id] ?? R) - R) / PROBE;
      if (slope < -1e-9) {
        const b = R / -slope;
        if (b < mLin) {
          mLin = b;
          arg = { id: `physics.${id}`, label: `${id} lyfter (fysikaliskt orimligt)`, limit: null };
        }
      }
    }
    mLin = Math.max(0, Math.floor(mLin + 1e-6));
    // 2. Verifiera mot fullständig utvärdering
    let lo = 0;
    let hi: number | null = null;
    for (let k = 1; k <= 4; k++) {
      const m = Math.floor((mLin * k) / 4);
      if (m <= lo) continue;
      if (ok(ev(u, m))) lo = m;
      else {
        hi = m;
        break;
      }
    }
    if (hi === null) return { u, kg: lo, limitedBy: mLin >= maxKg ? null : arg };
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
