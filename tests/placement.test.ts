/**
 * Bästa plats för ett kolli. Förväntat värde: oberoende handberäkning (x_eff = 5,242 m).
 */
import { describe, expect, it } from 'vitest';
import { analyze } from '../src/analysis';
import { checkPlacement } from '../src/cargo/collision';
import { cargoSpaceOf, defaultScenarioCMO123, defaultScenarioEAO533, makePallet } from '../src/cargo/scenario';
import { bestPlacement } from '../src/placement';
import { applyShift } from '../src/remedy';
import { EAO533 } from '../src/vehicles/profiles/EAO533';
import { CMO123 } from '../src/vehicles/profiles/CMO123';

const o = { roadClass: 'BK1' as const, lifted: [] as string[] };

describe('Bästa plats', () => {
  it('tom EAO533 + en EUR-pall 900 kg: roterad längst bak (A1 tekniskt avgör, marginal 33,5 %)', () => {
    // Roterad (0,8 m längs flaket) vid u = 6,6: x = 1,045 + 7,0 = 8,045 m
    // A1 = 5 800 + 900·(1 − 8,045/5,242) = 5 318,75 kg → (8 000 − 5 318,75)/8 000 = 0,33516
    // (Ej roterad längst bak: x = 7,845 → marginal 0,33087 – sämre.)
    const p0 = { ...makePallet('EUR', 900, 0, 0, 'Ny'), loaded: false };
    const r = bestPlacement(EAO533, [p0], p0.id, o)!;
    expect(r.allowed).toBe(true);
    expect(r.rotated).toBe(true);
    expect(r.u).toBeCloseTo(6.6, 9);
    expect(r.v).toBe(0);
    expect(r.margin).toBeCloseTo(0.33516, 4);
  });

  it('resultatet är kollisionsfritt och minst lika bra som alla andra kompakta lägen (oberoende kontroll)', () => {
    const items = applyShift(defaultScenarioEAO533().items, 0.75).map((i, k) => (k === 12 ? { ...i, loaded: false } : i));
    const id = items[12]!.id;
    const r = bestPlacement(EAO533, items, id, o)!;
    const placed = items.map((i) => (i.id === id ? { ...i, u: r.u, v: r.v, rotated: r.rotated, loaded: true } : i));
    expect(checkPlacement(placed, cargoSpaceOf(EAO533))).toEqual([]);
    const a = analyze(EAO533, placed, { ...o, samples: 0 });
    expect(a.evaluation!.legal).not.toBe('over');
    expect(a.evaluation!.technical).not.toBe('over');
    // Jämför mot ett grovt rutnät av alla lediga lägen kant i kant med framstammen/väggarna
    for (const u of [0, 1.2, 2.4, 3.6, 4.8, 6.0, 6.2])
      for (const v of [0, 0.85, 1.7]) {
        const t = items.map((i) => (i.id === id ? { ...i, u, v, rotated: false, loaded: true } : i));
        if (checkPlacement(t, cargoSpaceOf(EAO533)).length) continue;
        const b = analyze(EAO533, t, { ...o, samples: 0 });
        const m = Math.min(
          ...b.evaluation!.checks.filter((c) => c.limit !== null && c.category !== 'advisory' && !c.isMinimum && !c.id.includes('gross')).map((c) => (c.limit! - c.value.nominal) / c.limit!),
        );
        expect(r.margin).toBeGreaterThanOrEqual(m - 1e-9);
      }
  });

  it('ingen tillåten plats: väljer minst dåliga läge och flaggar det', () => {
    const items = defaultScenarioCMO123().items.map((i, k) => (k === 17 ? { ...i, loaded: false } : i));
    const r = bestPlacement(CMO123, items, items[17]!.id, o)!;
    expect(r).not.toBeNull();
    expect(r.allowed).toBe(false);
  });

  it('kollit får inte plats alls → null', () => {
    const big = { ...makePallet('EUR', 500, 0, 0, 'Stor'), kind: 'colli' as const, length: 8, width: 3, height: 1, loaded: false };
    expect(bestPlacement(EAO533, [big], big.id, o)).toBeNull();
  });
});
