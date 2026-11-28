/**
 * Åtgärdsförslag (flytta hela lasten). Förväntade värden: oberoende handberäkning (Python),
 * x_eff = 0,6·4,700 + 0,4·6,055 = 5,242 m, lastens tyngdpunkt 3,675769 m bakom A1 före förskjutning.
 */
import { describe, expect, it } from 'vitest';
import { analyze } from '../src/analysis';
import { defaultScenarioEAO533 } from '../src/cargo/scenario';
import { applyShift, shiftRemedy } from '../src/remedy';
import { cloneProfile } from '../src/vehicles/registry';
import { EAO533 } from '../src/vehicles/profiles/EAO533';

const items = defaultScenarioEAO533().items;
const twinAir = () => {
  const v = cloneProfile(EAO533);
  v.axles[1]!.twinTyres = true;
  v.axles[1]!.airSuspension = true;
  return v;
};

describe('Flytta hela lasten (verifierade gränser: A1 8 t tekniskt, boggi 19 t tekniskt)', () => {
  it('villkor okänt: minst 59 cm bakåt, högst 112 cm (boggi 18 t juridiskt), rekommenderat 75 cm', () => {
    // A1 ≤ 8 000 ⇒ x_last ≥ 5,242·(1 − 2 200/11 700) = 4,25632 m ⇒ förskjutning ≥ 0,5806 m → 59 cm
    // Boggi ≤ 18 000 ⇒ A1 ≥ 6 785 ⇒ x_last ≤ 4,80068 m ⇒ förskjutning ≤ 1,1249 m → 112 cm
    const r = shiftRemedy(EAO533, items, { roadClass: 'BK1', lifted: [] })!;
    expect(r.currentAllowed).toBe(false);
    expect(r.freeFront).toBe(0);
    expect(r.freeBack).toBeCloseTo(1.4, 9);
    expect(r.minimal!.shift).toBeCloseTo(0.59, 9);
    expect(r.range).toEqual({ min: 0.59, max: 1.12 });
    // Största minsta marginal: 4,649 % vid 75 cm (A1 7 621,8 kg mot 8 000)
    expect(r.recommended!.shift).toBeCloseTo(0.75, 9);
    expect(r.recommended!.axleKg.A1).toBeCloseTo(7621.8, 0);
    expect(r.recommended!.minMargin).toBeCloseTo(0.04649, 4);
    // Om framstammen sitter 10 cm längre fram (osäkerhet ±100 mm) krävs 69 cm
    expect(r.minimalIfFrontCloser).toBeCloseTo(0.69, 9);
    expect(r.unloadKg).toBeNull();
  });

  it('58 cm räcker inte (A1 8 001 kg), 59 cm räcker (7 979 kg) – kontroll mot huvudanalysen', () => {
    const a58 = analyze(EAO533, applyShift(items, 0.58), { roadClass: 'BK1', lifted: [], samples: 0 });
    const a59 = analyze(EAO533, applyShift(items, 0.59), { roadClass: 'BK1', lifted: [], samples: 0 });
    expect(a58.axles.find((a) => a.id === 'A1')!.load).toBeCloseTo(8001.2, 0);
    expect(a58.evaluation!.technical).toBe('over');
    expect(a59.axles.find((a) => a.id === 'A1')!.load).toBeCloseTo(7978.9, 0);
    expect(a59.evaluation!.technical).not.toBe('over');
    expect(a59.evaluation!.legal).not.toBe('over');
  });

  it('dubbelmontage + luftfjädring: boggi 19 t ⇒ hela lediga utrymmet (59–140 cm), rekommenderat 85 cm', () => {
    const r = shiftRemedy(twinAir(), items, { roadClass: 'BK1', lifted: [] })!;
    expect(r.range).toEqual({ min: 0.59, max: 1.4 });
    expect(r.recommended!.shift).toBeCloseTo(0.85, 9);
    expect(r.recommended!.axleKg.A1).toBeCloseTo(7398.6, 0);
  });

  it('redan tillåtet läge: inget minimalt förslag, intervallet innehåller nuvarande läge', () => {
    const r = shiftRemedy(EAO533, applyShift(items, 0.75), { roadClass: 'BK1', lifted: [] })!;
    expect(r.currentAllowed).toBe(true);
    expect(r.minimal).toBeNull();
    expect(r.range!.min).toBeLessThanOrEqual(0);
    expect(r.range!.max).toBeGreaterThanOrEqual(0);
  });

  it('bruttovikt över gränsen: förflyttning hjälper inte – avlasta 1 085 kg', () => {
    // 13 × 1 000 kg: 13 085 + 13 000 = 26 085 kg > 25 000 kg (treaxligt motorfordon, villkor okänt)
    const heavy = items.map((i) => ({ ...i, mass: 1000 }));
    const r = shiftRemedy(EAO533, heavy, { roadClass: 'BK1', lifted: [] })!;
    expect(r.range).toBeNull();
    expect(r.unloadKg).toBe(1085);
    expect(r.blocking.join()).toMatch(/Bruttovikt/);
  });

  it('applyShift flyttar bara lastade, olåsta kollin', () => {
    const mixed = items.map((i, k) => (k === 0 ? { ...i, fixed: true } : k === 1 ? { ...i, loaded: false } : i));
    const s = applyShift(mixed, 0.3);
    expect(s[0]!.u).toBe(mixed[0]!.u);
    expect(s[1]!.u).toBe(mixed[1]!.u);
    expect(s[2]!.u).toBeCloseTo(mixed[2]!.u + 0.3, 9);
  });
});

describe('Systematisk osäkerhet i framstammens läge', () => {
  it('±100 mm på framstammen breddar A1-bandet jämfört med ±0 mm', () => {
    const shifted = applyShift(items, 0.75);
    const wide = analyze(EAO533, shifted, { roadClass: 'BK1', lifted: [], samples: 300 });
    const v0 = cloneProfile(EAO533);
    v0.provenance['cargoSpace.front_mm'] = { ...v0.provenance['cargoSpace.front_mm']!, uncertainty: 0 };
    const narrow = analyze(v0, shifted, { roadClass: 'BK1', lifted: [], samples: 300 });
    const w = (a: typeof wide) => {
      const r = a.axles.find((x) => x.id === 'A1')!.range;
      return r.high - r.low;
    };
    // Lasten 11 700 kg × 0,1 m / 5,242 m ≈ 223 kg extra spridning på A1 (±), alltså klart bredare band
    expect(w(wide)).toBeGreaterThan(w(narrow) + 150);
  });
});
