/**
 * 3D-modellens mått härleds ur fordonsprofilen (registeruppgifter) – kontrollerat mot handräkning.
 */
import { describe, expect, it } from 'vitest';
import { parseTyre, truckGeometry } from '../src/ui/three/models';
import { CMO123 } from '../src/vehicles/profiles/CMO123';
import { EAO533 } from '../src/vehicles/profiles/EAO533';

describe('Däckdimensioner', () => {
  it('385/55 R22,5: 22,5 × 25,4 mm + 2 × 385 × 0,55 = 571,5 + 423,5 = 995 mm', () => {
    const t = parseTyre('385/55 R22,5 (fälg 11,75")')!;
    expect(t.diameter).toBeCloseTo(0.995, 6);
    expect(t.width).toBeCloseTo(0.385, 6);
  });
  it('315/70 R22,5: 571,5 + 2 × 315 × 0,70 = 1 012,5 mm', () => {
    expect(parseTyre('315/70 R22,5 dubbelmontage (fälg 9,00")')!.diameter).toBeCloseTo(1.0125, 6);
  });
  it('okänd dimension → null', () => {
    expect(parseTyre(null)).toBeNull();
    expect(parseTyre('okänt')).toBeNull();
  });
});

describe('Fordonets mått i 3D', () => {
  it('CMO123: bakkant 6 170 + 2 506 = 8 676 mm, främre överhäng 9 901 − 8 676 = 1 225 mm, höjd 4 311 mm', () => {
    const g = truckGeometry(CMO123);
    expect(g.rearEnd).toBeCloseTo(8.676, 9);
    expect(g.frontOverhang).toBeCloseTo(1.225, 9);
    expect(g.extWidth).toBeCloseTo(2.59, 9);
    expect(g.boxTop).toBeCloseTo(4.311, 9);
    expect(g.wheels.map((w) => [w.id, w.twin, +(w.R * 2).toFixed(4)])).toEqual([
      ['A1', false, 0.995],
      ['A2', true, 1.0125],
      ['A3', false, 0.995],
    ]);
  });
  it('EAO533: främre överhäng 9 900 − 6 055 − 2 390 = 1 455 mm (som i profilens anteckning)', () => {
    expect(truckGeometry(EAO533).frontOverhang).toBeCloseTo(1.455, 9);
  });
});
