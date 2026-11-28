/**
 * Snabb utvärdering: fysikmotor + regelverk på nominella värden (ingen osäkerhetsanalys).
 * Används av kapacitetsprofilen och åtgärdsförslagen, som behöver hundratals utvärderingar.
 */
import type { RoadClass } from './cargo/scenario';
import { PhysicsInputError, solveAxleLoads } from './physics/solver';
import type { PointLoad, RigidUnit } from './physics/types';
import { nToKg } from './physics/units';
import { evaluate, type Check } from './regulations/evaluate';
import type { VehicleProfile } from './vehicles/types';

export interface FastEval {
  valid: boolean;
  checks: Check[];
  axleKg: Record<string, number>;
  grossKg: number;
}

export function fastEvaluate(v: VehicleProfile, unit: RigidUnit, loads: PointLoad[], o: { roadClass: RoadClass; lifted: string[] }): FastEval {
  let r;
  try {
    r = solveAxleLoads(unit, loads, { lifted: o.lifted });
  } catch (e) {
    if (e instanceof PhysicsInputError) return { valid: false, checks: [], axleKg: {}, grossKg: NaN };
    throw e;
  }
  const axleLoads: Record<string, { nominal: number; low: number; high: number }> = {};
  const axleKg: Record<string, number> = {};
  for (const a of r.axles) {
    const k = nToKg(a.loadN);
    axleKg[a.id] = k;
    axleLoads[a.id] = { nominal: k, low: k, high: k };
  }
  const g = nToKg(r.totalN);
  const c = nToKg(r.cargoN);
  const e = evaluate({
    vehicle: v,
    roadClass: o.roadClass,
    lifted: o.lifted,
    axleLoads,
    gross: { nominal: g, low: g, high: g },
    payload: { nominal: c, low: c, high: c },
    physicallyValid: r.valid,
  });
  return { valid: r.valid, checks: e.checks, axleKg, grossKg: g };
}

/** Kontroller som räknas som gränser (ej vägledande, ej minimikrav). */
export const isLimitCheck = (c: Check, includeTechnical: boolean) =>
  c.category !== 'advisory' && !c.isMinimum && (includeTechnical || c.category === 'legal');

/** Kontroller som gör lastfallet otillåtet. Okända tekniska gränser räknas inte (de redovisas separat). */
export function failingChecks(e: FastEval, includeTechnical: boolean): Check[] | 'invalid' {
  if (!e.valid) return 'invalid';
  return e.checks.filter(
    (c) =>
      isLimitCheck(c, includeTechnical) &&
      (c.id === 'physics' || (c.limit === null ? c.category === 'legal' : c.status === 'over' || c.status === 'indeterminate')),
  );
}

export function isAllowed(e: FastEval, includeTechnical: boolean): boolean {
  const f = failingChecks(e, includeTechnical);
  return f !== 'invalid' && f.length === 0;
}

/** Minsta relativa marginal bland axel- och gruppgränser (bruttovikt ingår inte – den beror inte på placering). */
export function minAxleMargin(e: FastEval, includeTechnical: boolean): number {
  let m = Infinity;
  for (const c of e.checks) {
    if (!isLimitCheck(c, includeTechnical) || c.limit === null || c.id.includes('gross') || c.id === 'physics') continue;
    m = Math.min(m, (c.limit - c.value.nominal) / c.limit);
  }
  return m;
}
