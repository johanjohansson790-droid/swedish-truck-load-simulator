import { describe, expect, it } from 'vitest';
import { evaluate, raisedCondition, type Range } from '../src/regulations/evaluate';
import { cloneProfile } from '../src/vehicles/registry';
import { EAO533 } from '../src/vehicles/profiles/EAO533';
import type { RoadClass } from '../src/cargo/scenario';

const R = (n: number, spread = 0): Range => ({ nominal: n, low: n - spread, high: n + spread });

function run(loads: [number, number, number], bk: RoadClass = 'BK1', opts: { twin?: boolean | null; air?: boolean | null; lifted?: string[]; techMax?: number | null } = {}) {
  const v = cloneProfile(EAO533);
  const a2 = v.axles.find((a) => a.id === 'A2')!;
  if (opts.twin !== undefined) a2.twinTyres = opts.twin;
  if (opts.air !== undefined) a2.airSuspension = opts.air;
  if (opts.techMax !== undefined) v.axles.forEach((a) => (a.technicalMax_kg = opts.techMax!));
  const gross = loads.reduce((a, b) => a + b, 0);
  return evaluate({
    vehicle: v,
    roadClass: bk,
    lifted: opts.lifted ?? [],
    axleLoads: { A1: R(loads[0]), A2: R(loads[1]), A3: R(loads[2]) },
    gross: R(gross),
    payload: R(gross - 13085),
    physicallyValid: true,
  });
}
const check = (e: ReturnType<typeof run>, id: string) => e.checks.find((c) => c.id === id)!;

describe('Axeltryck', () => {
  it('BK1: drivaxel 11 500 kg är tillåtet, 11 501 kg överlast', () => {
    expect(check(run([7000, 11500, 6000]), 'legal.axle.A2').status).not.toBe('over');
    expect(check(run([7000, 11501, 6000]), 'legal.axle.A2').status).toBe('over');
  });
  it('BK1: ej drivande axel 10 000 kg gräns', () => {
    expect(check(run([10000, 8000, 6000]), 'legal.axle.A1').limit).toBe(10000);
    expect(check(run([10001, 8000, 6000]), 'legal.axle.A1').status).toBe('over');
  });
  it('BK2 drivaxel 10 t, BK3 8 t', () => {
    expect(check(run([7000, 10500, 5000], 'BK2'), 'legal.axle.A2').status).toBe('over');
    expect(check(run([7000, 8100, 5000], 'BK3'), 'legal.axle.A2').status).toBe('over');
  });
  it('gul varning inom 3 % av gränsen', () => {
    expect(check(run([7000, 11300, 6000]), 'legal.axle.A2').status).toBe('near');
  });
});

describe('Boggitryck 1,355 m (intervallet 1,3–1,8 m)', () => {
  it('BK1: 17 900 kg med drivaxel > 9,5 t och okänt villkor → grundgräns 18 t, inom', () => {
    const c = check(run([7000, 9600, 8300]), 'legal.group.bogie');
    expect(c.limit).toBe(18000);
    expect(c.status).not.toBe('over');
  });
  it('BK1: 18 500 kg med okänt dubbelmontage/luftfjädring och drivaxel > 9,5 t → kan inte fastställas', () => {
    const c = check(run([6500, 10000, 8500]), 'legal.group.bogie');
    expect(c.status).toBe('indeterminate');
  });
  it('BK1: 18 500 kg med dubbelmontage + luftfjädring → 19 t gräns, inom', () => {
    const c = check(run([6500, 10000, 8500], 'BK1', { twin: true, air: true }), 'legal.group.bogie');
    expect(c.limit).toBe(19000);
    expect(c.status).not.toBe('over');
  });
  it('BK1: 18 500 kg utan dubbelmontage och drivaxel 10 t → överlast mot 18 t', () => {
    const c = check(run([6500, 10000, 8500], 'BK1', { twin: false, air: false }), 'legal.group.bogie');
    expect(c.status).toBe('over');
  });
  it('BK1: villkoret uppfyllt via drivaxel ≤ 9,5 t även när dubbelmontage är okänt', () => {
    const c = check(run([6500, 9400, 9100]), 'legal.group.bogie');
    expect(c.limit).toBe(19000);
  });
  it('BK1: 19 100 kg är överlast även med förhöjd gräns', () => {
    expect(check(run([6000, 10600, 8500], 'BK1', { twin: true, air: true }), 'legal.group.bogie').status).toBe('over');
  });
  it('BK2 16 t, BK3 12 t', () => {
    expect(check(run([7000, 8500, 7600], 'BK2'), 'legal.group.bogie').status).toBe('over');
    expect(check(run([7000, 6100, 6000], 'BK3'), 'legal.group.bogie').status).toBe('over');
  });
  it('upplyft stödaxel → ingen boggikontroll, bara axeltryck', () => {
    const e = run([7500, 11200, 0], 'BK1', { lifted: ['A3'] });
    expect(e.checks.find((c) => c.id === 'legal.group.bogie')).toBeUndefined();
    expect(check(e, 'legal.axle.A2').status).toBe('near');
  });
});

describe('Bruttovikt', () => {
  it('BK1 tabell 6,055 m → 31 t', () => {
    expect(check(run([8000, 9000, 7000]), 'legal.gross.table').limit).toBe(31000);
  });
  it('treaxligt motorfordon: 25 t utan villkor; 25 500 kg med okänt villkor och drivaxel > 9,5 t → kan inte fastställas', () => {
    expect(check(run([8000, 10000, 7500]), 'legal.gross.axlecount').status).toBe('indeterminate');
  });
  it('26 t med dubbelmontage + luftfjädring', () => {
    const c = check(run([8000, 10500, 7500], 'BK1', { twin: true, air: true }), 'legal.gross.axlecount');
    expect(c.limit).toBe(26000);
    expect(c.status).not.toBe('over');
  });
  it('BK3 saknar tabellvärde → kan inte fastställas (aldrig felaktigt godkänd)', () => {
    const e = run([6000, 6000, 5000], 'BK3');
    expect(check(e, 'legal.gross.table').status).toBe('indeterminate');
    expect(e.legal).not.toBe('ok');
  });
  it('BK4 använder BK1-tabellen som konservativ undre gräns', () => {
    const c = check(run([8000, 9000, 7000], 'BK4'), 'legal.gross.table');
    expect(c.limit).toBe(31000);
    expect((c.source as any).verification).toBe('derived');
  });
});

describe('Juridiskt vs tekniskt', () => {
  it('saknade tekniska axellaster → teknisk status kan inte fastställas', () => {
    const e = run([8000, 9000, 7000]);
    expect(e.technical).toBe('indeterminate');
  });
  it('kända tekniska axellaster → teknisk status OK; juridisk status separat', () => {
    const e = run([8000, 9000, 7000], 'BK1', { techMax: 12000 });
    expect(e.technical).toBe('ok');
    expect(e.legal).toBe('ok');
  });
  it('teknisk överlast påverkar inte juridisk status', () => {
    const e = run([8000, 9000, 7000], 'BK1', { techMax: 8500 });
    expect(e.technical).toBe('over');
    expect(e.legal).toBe('ok');
  });
  it('regeldata markeras som ej primärverifierade', () => {
    expect(run([8000, 9000, 7000]).legalRulesVerified).toBe(false);
  });
});

describe('Osäkerhetsband', () => {
  it('nominellt inom gräns men övre band över → near', () => {
    const v = cloneProfile(EAO533);
    const e = evaluate({
      vehicle: v,
      roadClass: 'BK1',
      lifted: [],
      axleLoads: { A1: R(9500, 600), A2: R(9000), A3: R(6000) },
      gross: R(24500),
      payload: R(11415),
      physicallyValid: true,
    });
    expect(e.checks.find((c) => c.id === 'legal.axle.A1')!.status).toBe('near');
  });
});

describe('Förhöjningsvillkor (tre-värd logik)', () => {
  const v = cloneProfile(EAO533);
  it('okänt + tung drivaxel → null', () => {
    expect(raisedCondition(v, [], { A1: R(0), A2: R(10000), A3: R(0) })).toBeNull();
  });
  it('lätt drivaxel → true', () => {
    expect(raisedCondition(v, [], { A1: R(0), A2: R(9000), A3: R(0) })).toBe(true);
  });
});
