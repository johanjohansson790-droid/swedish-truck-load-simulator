import { describe, expect, it } from 'vitest';
import { boxesOverlap, canPlace, checkPlacement, clampToSpace, snapCm } from '../src/cargo/collision';
import { defaultScenarioEAO533, itemsToLoads, makePallet } from '../src/cargo/scenario';
import { footprint } from '../src/cargo/types';
import { EAO533 } from '../src/vehicles/profiles/EAO533';
import { validateProfile } from '../src/vehicles/adapter';

const space = { length: 7.4, width: 2.5, height: null };

describe('Kollisionskontroll', () => {
  it('pallar som rör varandra kolliderar inte', () => {
    const a = makePallet('EUR', 500, 0, 0);
    const b = makePallet('EUR', 500, 1.2, 0);
    expect(boxesOverlap(a, b)).toBe(false);
  });
  it('1 cm överlapp är kollision', () => {
    const a = makePallet('EUR', 500, 0, 0);
    const b = makePallet('EUR', 500, 1.19, 0);
    expect(boxesOverlap(a, b)).toBe(true);
    expect(checkPlacement([a, b], space).some((p) => p.kind === 'collision')).toBe(true);
  });
  it('rotation 90° byter fotavtryck', () => {
    const a = { ...makePallet('EUR', 500, 0, 0), rotated: true };
    const f = footprint(a);
    expect(f.u1 - f.u0).toBeCloseTo(0.8);
    expect(f.v1 - f.v0).toBeCloseTo(1.2);
  });
  it('utanför lastutrymmet upptäcks', () => {
    const a = makePallet('EUR', 500, 6.3, 0);
    expect(checkPlacement([a], space)[0]!.kind).toBe('out_of_bounds');
  });
  it('lossade kollin ignoreras', () => {
    const a = makePallet('EUR', 500, 0, 0);
    const b = { ...makePallet('EUR', 500, 0, 0), loaded: false };
    expect(checkPlacement([a, b], space)).toHaveLength(0);
  });
  it('staplat gods utan underlag flaggas; på icke stapelbart flaggas', () => {
    const a = makePallet('EUR', 500, 0, 0);
    const b = { ...makePallet('EUR', 300, 0, 0), w: 1.2 };
    const probs = checkPlacement([a, b], space);
    expect(probs.some((p) => p.kind === 'on_non_stackable')).toBe(true);
    const c = { ...makePallet('EUR', 300, 3, 0), w: 1.2 };
    expect(checkPlacement([c], space).some((p) => p.kind === 'unsupported')).toBe(true);
  });
  it('canPlace och clampToSpace', () => {
    const a = makePallet('EUR', 500, 0, 0);
    const b = makePallet('EUR', 500, 2, 0);
    expect(canPlace(b, 0.5, 0, [a, b], space)).toBe(false);
    expect(canPlace(b, 1.2, 0, [a, b], space)).toBe(true);
    expect(clampToSpace(b, 9, -1, space)).toEqual({ u: 6.2, v: 0 });
  });
  it('centimeterfästning', () => {
    expect(snapCm(1.23456)).toBe(1.23);
  });
});

describe('Första lastscenariot', () => {
  const s = defaultScenarioEAO533();
  it('13 pallar, 11 700 kg, inga kollisioner', () => {
    expect(s.items).toHaveLength(13);
    expect(s.items.reduce((a, i) => a + i.mass, 0)).toBe(11700);
    expect(checkPlacement(s.items, space)).toHaveLength(0);
  });
  it('punktlaster: tyngdpunkt 3 675,77 mm bakom framaxeln, symmetriskt i sidled', () => {
    const loads = itemsToLoads(EAO533, s.items);
    const W = loads.reduce((a, l) => a + l.forceN, 0);
    expect(loads.reduce((a, l) => a + l.forceN * l.x, 0) / W).toBeCloseTo(3.675769, 5);
    expect(Math.abs(loads.reduce((a, l) => a + l.forceN * l.y, 0) / W)).toBeLessThan(1e-9);
  });
  it('EAO533-profilen är konsistent', () => {
    expect(validateProfile(EAO533)).toEqual([]);
    // Geometrikontroll: framstam + lastlängd = A3 + bakre överhäng
    expect(EAO533.cargoSpace.front_mm + EAO533.cargoSpace.length_mm).toBe(6055 + EAO533.rearOverhang_mm!);
    expect(EAO533.weights.grossTechnical_kg! - EAO533.weights.kerb_kg).toBe(EAO533.weights.payloadMax_kg);
  });
});
