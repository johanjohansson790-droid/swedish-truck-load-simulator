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
  it('BK1: drivaxel ≤ 9,5 t räcker INTE när dubbelmontage är okänt (TrF 4 kap. 12 § 2 d kräver dubbelmontage) → kan inte fastställas', () => {
    const c = check(run([6500, 9400, 9100]), 'legal.group.bogie');
    expect(c.status).toBe('indeterminate');
  });
  it('BK1: dubbelmontage + alla boggiaxlar ≤ 9,5 t (luftfjädring okänd) → 19 t', () => {
    const c = check(run([6500, 9400, 9100], 'BK1', { twin: true }), 'legal.group.bogie');
    expect(c.limit).toBe(19000);
    expect(c.status).not.toBe('over');
  });
  it('BK2 och BK3 boggi 1,0–1,3 m: 16 t resp. 12 t (bilaga verifierad)', async () => {
    const { BOGIE_BANDS } = await import('../src/regulations/se-data');
    const b = BOGIE_BANDS.find((x) => x.from === 1.0)!;
    expect(b.limit.BK2).toBe(16000);
    expect(b.limit.BK3).toBe(12000);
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
  it('28 t med dubbelmontage + luftfjädring (bilaga 1 d)', () => {
    const c = check(run([9000, 11000, 7500], 'BK1', { twin: true, air: true }), 'legal.gross.axlecount');
    expect(c.limit).toBe(28000);
    expect(c.status).not.toBe('over');
  });
  it('BK3 tabell 6,055 m → 17,5 t (bilaga 3, 6,0–6,4 m)', () => {
    const e = run([6000, 6000, 5000], 'BK3');
    expect(check(e, 'legal.gross.table').limit).toBe(17500);
  });
  it('BK2 tabell 6,055 m → 24,2 t; ingen axelantalsgräns för treaxlig bil i BK2', () => {
    const e = run([8000, 9000, 7000], 'BK2');
    expect(check(e, 'legal.gross.table').limit).toBe(24200);
    expect(e.checks.find((c) => c.id === 'legal.gross.axlecount')).toBeUndefined();
  });
  it('BK4 tabell 6,055 m → 31 t och ingen axelantalsgräns (bilaga 4 saknar sådan)', () => {
    const e = run([8000, 9000, 7000], 'BK4');
    expect(check(e, 'legal.gross.table').limit).toBe(31000);
    expect(e.checks.find((c) => c.id === 'legal.gross.axlecount')).toBeUndefined();
  });
  it('bruttoviktstabeller – gränsfall (bandgränser är inklusive nedre, exklusive övre)', async () => {
    const { grossTableLimit } = await import('../src/regulations/se-data');
    expect(grossTableLimit('BK1', 5.999).limit).toBe(30000);
    expect(grossTableLimit('BK1', 6.0).limit).toBe(31000);
    expect(grossTableLimit('BK1', 20.2).limit).toBe(64000);
    expect(grossTableLimit('BK2', 11.4).limit).toBe(38000);
    expect(grossTableLimit('BK2', 18.5).limit).toBe(51400);
    expect(grossTableLimit('BK3', 1.5).limit).toBe(12000);
    expect(grossTableLimit('BK3', 21.9).limit).toBe(37000);
    expect(grossTableLimit('BK3', 22.0).limit).toBe(37500);
    expect(grossTableLimit('BK3', 22.45).limit).toBe(38000);
    expect(grossTableLimit('BK4', 20.2).limit).toBe(74000);
    expect(grossTableLimit('BK4', 10.3).limit).toBe(50000);
  });
  it('lyft stödaxel → tvåaxlig gräns 18 t tillämpas konservativt', () => {
    const c = check(run([7500, 11200, 0], 'BK1', { lifted: ['A3'] }), 'legal.gross.axlecount');
    expect(c.limit).toBe(18000);
    expect(c.status).toBe('over');
  });
});

describe('Juridiskt vs tekniskt', () => {
  it('saknade tekniska axellaster → teknisk status kan inte fastställas', () => {
    const e = run([8000, 9000, 7000], 'BK1', { techMax: null });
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
  it('regeldata är verifierade mot författningstext (primärkälla)', () => {
    expect(run([8000, 9000, 7000]).legalRulesVerified).toBe(true);
  });
});

describe('Verifierade tekniska gränser för EAO533', () => {
  it('framaxel 8 000 kg (registret): 9 296 kg är teknisk överlast men juridiskt inom 10 t', () => {
    const e = run([9296, 9294, 6196]);
    const t = check(e, 'tech.axle.A1');
    expect(t.limit).toBe(8000);
    expect(t.status).toBe('over');
    expect(check(e, 'legal.axle.A1').status).not.toBe('over');
    expect(e.technical).toBe('over');
  });
  it('bakboggi 19 000 kg (registret) kontrolleras som grupp', () => {
    const t = check(run([6000, 11000, 8100]), 'tech.group.bogie');
    expect(t.limit).toBe(19000);
    expect(t.status).toBe('over');
  });
  it('modellvärden från Scanias chassiblad markeras som preliminära gränser', () => {
    const t = check(run([7000, 9000, 6000]), 'tech.axle.A3');
    expect(t.limit).toBe(7500);
    expect(String(t.source)).toMatch(/PRELIMINÄR/);
    expect(t.message).toMatch(/inte kontrollerad mot registret/);
    expect(String(check(run([7000, 9000, 6000]), 'tech.axle.A1').source)).not.toMatch(/PRELIMINÄR/);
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
  it('lätta axlar men okänt dubbelmontage → null', () => {
    expect(raisedCondition(v, [], { A1: R(0), A2: R(9000), A3: R(0) })).toBeNull();
  });
  it('dubbelmontage + alla axlar ≤ 9,5 t → true; framaxel 9,6 t → null om luftfjädring okänd', () => {
    const w = cloneProfile(EAO533);
    w.axles[1]!.twinTyres = true;
    expect(raisedCondition(w, [], { A1: R(9000), A2: R(9000), A3: R(6000) })).toBe(true);
    expect(raisedCondition(w, [], { A1: R(9600), A2: R(9000), A3: R(6000) })).toBeNull();
  });
  it('utan dubbelmontage → false', () => {
    const w = cloneProfile(EAO533);
    w.axles[1]!.twinTyres = false;
    expect(raisedCondition(w, [], { A1: R(0), A2: R(9000), A3: R(0) })).toBe(false);
  });
});
