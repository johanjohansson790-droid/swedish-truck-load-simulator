import type { RigidUnit, PointLoad, SupportGroup } from '../src/physics/types';
import { G } from '../src/physics/units';

export const kg = (n: number) => n / G;
export const N = (kgv: number) => kgv * G;

/** Tvåaxlig balk (fram x=0, bak x=L), tomvikt 0 */
export function twoAxle(L: number, track: number | null = null): RigidUnit {
  return {
    axles: [
      { id: 'F', x: 0, driven: false, liftable: false, trackWidth: track },
      { id: 'R', x: L, driven: true, liftable: false, trackWidth: track },
    ],
    distribution: {
      kind: 'groups',
      groups: [
        { id: 'f', axleIds: ['F'], share: { kind: 'fixed', shares: { F: 1 } }, shareBasis: 'increment' },
        { id: 'r', axleIds: ['R'], share: { kind: 'fixed', shares: { R: 1 } }, shareBasis: 'increment' },
      ],
    },
    tare: { axleLoadsN: { F: 0, R: 0 }, measuredWithLifted: [], cogY: 0, cogZ: 0 },
  };
}

/** EAO533-liknande geometri (A1 0, A2 4,700, A3 6,055) */
export function threeAxle(
  shareA2 = 0.6,
  tareKg: [number, number, number] = [0, 0, 0],
  bogie?: Partial<SupportGroup>,
): RigidUnit {
  return {
    axles: [
      { id: 'A1', x: 0, driven: false, liftable: false, trackWidth: 2.0 },
      { id: 'A2', x: 4.7, driven: true, liftable: false, trackWidth: 1.8 },
      { id: 'A3', x: 6.055, driven: false, liftable: true, trackWidth: 2.0 },
    ],
    distribution: {
      kind: 'groups',
      groups: [
        { id: 'front', axleIds: ['A1'], share: { kind: 'fixed', shares: { A1: 1 } }, shareBasis: 'increment' },
        {
          id: 'bogie',
          axleIds: ['A2', 'A3'],
          share: { kind: 'fixed', shares: { A2: shareA2, A3: 1 - shareA2 } },
          shareBasis: 'increment',
          ...bogie,
        },
      ],
    },
    tare: {
      axleLoadsN: { A1: N(tareKg[0]), A2: N(tareKg[1]), A3: N(tareKg[2]) },
      measuredWithLifted: [],
      cogY: 0,
      cogZ: 1.0,
    },
  };
}

export const load = (id: string, kgv: number, x: number, y = 0, z = 0): PointLoad => ({ id, forceN: N(kgv), x, y, z });
