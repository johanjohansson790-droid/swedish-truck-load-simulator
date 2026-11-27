import { describe, expect, it } from 'vitest';
import { defaultScenarioEAO533 } from '../src/cargo/scenario';
import { initHistory, reducer } from '../src/state/store';

describe('Ångra / gör om', () => {
  it('flytt → ångra → gör om', () => {
    const s0 = initHistory(defaultScenarioEAO533());
    const id = s0.present.items[12]!.id;
    const s1 = reducer(s0, { type: 'updateItem', id, patch: { u: 5.5 } });
    expect(s1.present.items[12]!.u).toBe(5.5);
    const s2 = reducer(s1, { type: 'undo' });
    expect(s2.present.items[12]!.u).toBeCloseTo(4.8);
    const s3 = reducer(s2, { type: 'redo' });
    expect(s3.present.items[12]!.u).toBe(5.5);
  });
  it('ny ändring efter ångra rensar gör om-historiken', () => {
    let h = initHistory(defaultScenarioEAO533());
    h = reducer(h, { type: 'toggleLift', axleId: 'A3' });
    h = reducer(h, { type: 'undo' });
    h = reducer(h, { type: 'setRoadClass', roadClass: 'BK2' });
    expect(h.future).toHaveLength(0);
    expect(h.present.liftedAxles).toEqual([]);
  });
  it('ångra utan historik är en no-op', () => {
    const h = initHistory(defaultScenarioEAO533());
    expect(reducer(h, { type: 'undo' })).toBe(h);
  });
});
