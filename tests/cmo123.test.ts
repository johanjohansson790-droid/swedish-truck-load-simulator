/**
 * CMO123 – Volvo FM 62TR 6×2. Förväntade värden: oberoende Python-beräkning med samma modell
 * (lastberoende boggiandel på hela boggilasten: 75 % vid 8,2 t → 60,5 % vid 19 t; fixpunkten löst med bisektion).
 */
import { describe, expect, it } from 'vitest';
import { analyze } from '../src/analysis';
import { compare, seedMeasurementsCMO123 } from '../src/calibration/calibration';
import { checkPlacement } from '../src/cargo/collision';
import { cargoSpaceOf, defaultScenarioCMO123, makePallet } from '../src/cargo/scenario';
import { shiftRemedy } from '../src/remedy';
import { validateProfile } from '../src/vehicles/adapter';
import { BUILTIN_PROFILES } from '../src/vehicles/registry';
import { CMO123 } from '../src/vehicles/profiles/CMO123';

const load = (a: ReturnType<typeof analyze>, id: string) => a.axles.find((x) => x.id === id)!.load;

describe('CMO123', () => {
  it('är standardfordon och har giltig profil med verifierade registervärden', () => {
    expect(BUILTIN_PROFILES[0]!.id).toBe('CMO123');
    expect(validateProfile(CMO123)).toEqual([]);
    expect(CMO123.axles[0]!.technicalMax_kg).toBe(9000);
    expect(CMO123.groups[1].technicalMax_kg).toBe(19000);
    // Geometri: 4 800 + 1 370 = 6 170 (registrets "framaxel–sista axel")
    expect(CMO123.axles[2]!.position_mm).toBe(6170);
    // Framstam (beräknad övre gräns) = 6 170 + 2 506 − 7 350 = 1 326 mm
    expect(CMO123.cargoSpace.front_mm).toBe(6170 + 2506 - 7350);
    // Modellens tomvikt = vägningen med stödaxeln nere minus godset: 13 340 kg
    expect(CMO123.axles.reduce((s, a) => s + a.tare_kg, 0)).toBe(13340);
  });

  it('vägvänlig fjädring + dubbelmontage på drivaxeln ⇒ 19 t boggi och 28 t brutto (BK1)', () => {
    const a = analyze(CMO123, [], { roadClass: 'BK1', lifted: [], samples: 0 });
    expect(a.evaluation!.checks.find((c) => c.id === 'legal.group.bogie')!.limit).toBe(19000);
    expect(a.evaluation!.checks.find((c) => c.id === 'legal.gross.axlecount')!.limit).toBe(28000);
    expect(a.evaluation!.checks.find((c) => c.id === 'legal.gross.table')!.limit).toBe(31000); // 6,170 m
  });

  it('tomvikt utan last återskapas exakt (uppmätt fördelning)', () => {
    const a = analyze(CMO123, [], { roadClass: 'BK1', lifted: [], samples: 0 });
    expect(load(a, 'A1')).toBeCloseTo(5147, 6);
    expect(load(a, 'A2')).toBeCloseTo(6148, 6);
    expect(load(a, 'A3')).toBeCloseTo(2045, 6);
  });

  it('vägningarna 2026-11-26 återskapas inom vågens osäkerhet (±100 kg)', () => {
    const cargo = { ...makePallet('EUR', 200, 0, 0.825, 'Gods'), kind: 'colli' as const, length: 0.8, width: 0.8, height: 0.5, cogHeight: 0.25 };
    const [up, down] = seedMeasurementsCMO123(cargo);
    const cUp = compare(CMO123, up!);
    const cDown = compare(CMO123, down!);
    // Uppe: modell A1 4 691,4 / A2 8 848,6 mot avläst 4 740 / 8 940
    expect(cUp.axles.find((x) => x.axleId === 'A1')!.simulated).toBeCloseTo(4691.4, 0);
    expect(cUp.axles.find((x) => x.axleId === 'A2')!.simulated).toBeCloseTo(8848.6, 0);
    // Nere: modell A1 5 281,6 / boggi 8 258,4 mot avläst 5 280 / 8 260
    expect(cDown.axles.find((x) => x.axleId === 'A1')!.simulated).toBeCloseTo(5281.6, 0);
    expect(cDown.axles.find((x) => x.axleId === 'Boggi (A2 + A3)')!.simulated).toBeCloseTo(8258.4, 0);
    for (const c of [cUp, cDown]) for (const x of c.axles) expect(x.withinUncertainty).toBe(true);
  });

  it('18 EUR-pallar (13 000 kg) mot framstammen: boggin över 19 t (handberäknat)', () => {
    const s = defaultScenarioCMO123();
    expect(s.items).toHaveLength(18);
    expect(s.items.reduce((a, i) => a + i.mass, 0)).toBe(13000);
    expect(checkPlacement(s.items, cargoSpaceOf(CMO123))).toEqual([]);
    const a = analyze(CMO123, s.items, { roadClass: 'BK1', lifted: [], samples: 0 });
    // Fixpunkt (bisektion): andel 0,605, boggi 19 875,9 · A1 6 464,15 · A2 12 028,26 · A3 7 847,58 · brutto 26 340
    expect(load(a, 'A1')).toBeCloseTo(6464.15, 1);
    expect(load(a, 'A2')).toBeCloseTo(12028.26, 1);
    expect(load(a, 'A3')).toBeCloseTo(7847.58, 1);
    expect(a.gross.nominal).toBeCloseTo(26340, 6);
    expect(a.evaluation!.checks.find((c) => c.id === 'tech.group.bogie')!.status).toBe('over');
    expect(a.evaluation!.legal).toBe('over');
  });

  it('åtgärd: ingen förflyttning räcker – lämna kvar minst 591 kg av bakersta raden', () => {
    const r = shiftRemedy(CMO123, defaultScenarioCMO123().items, { roadClass: 'BK1', lifted: [] })!;
    expect(r.range).toBeNull();
    expect(r.unloadKg).toBeNull();
    expect(r.removeFromRear!.kg).toBe(591);
    expect(r.removeFromRear!.items).toEqual(['Pall 16', 'Pall 17', 'Pall 18']);
  });
});
