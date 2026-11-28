/**
 * Längsgående dynamik (körning till vågen). Handräkning med G = 9,80665 m/s².
 */
import { describe, expect, it } from 'vitest';
import { availableAccel, motionProfile, sampleAt, tractionLimitN } from '../src/physics/longitudinal';

const g = 9.80665;

describe('Drivkraft', () => {
  it('effektbegränsad vid hög fart: a = (0,9·345 kW / 5 m/s − 0,007·m·g) / m', () => {
    const d = { mass_kg: 20000, power_kW: 345, driveLoad_kg: 11000 };
    // 0,9·345 000/5 = 62 100 N; friktion 0,8·11 000·g = 86 298 N → effekten begränsar
    const exp = (62100 - 0.007 * 20000 * g) / 20000;
    expect(availableAccel(5, d)).toBeCloseTo(exp, 9);
  });
  it('friktionsbegränsad vid låg fart: a = (0,8·N_driv·g − C_rr·m·g)/m', () => {
    const d = { mass_kg: 20000, power_kW: 345, driveLoad_kg: 6000 };
    expect(tractionLimitN(d)).toBeCloseTo(0.8 * 6000 * g, 6);
    const exp = (0.8 * 6000 * g - 0.007 * 20000 * g) / 20000;
    expect(availableAccel(1, d)).toBeCloseTo(exp, 9);
  });
  it('tyngre bil accelererar långsammare (samma effekt)', () => {
    const light = { mass_kg: 14000, power_kW: 345, driveLoad_kg: 9000 };
    const heavy = { mass_kg: 28000, power_kW: 345, driveLoad_kg: 11500 };
    expect(availableAccel(4, heavy)).toBeLessThan(availableAccel(4, light));
  });
});

describe('Rörelseprofil', () => {
  const d = { mass_kg: 20000, power_kW: 345, driveLoad_kg: 11000 };
  it('startar och stannar exakt vid målet, farten håller sig inom 0–vMax', () => {
    const p = motionProfile(16, d);
    const last = p[p.length - 1]!;
    expect(last.x).toBeCloseTo(16, 9);
    expect(last.v).toBe(0);
    expect(Math.max(...p.map((s) => s.v))).toBeLessThanOrEqual(5 + 1e-9);
    for (let k = 1; k < p.length; k++) expect(p[k]!.x).toBeGreaterThanOrEqual(p[k - 1]!.x);
  });
  it('kort sträcka: når aldrig toppfarten; tiden ≈ 2·√(s·(1/a + 1/b)/…) – kontroll mot analytisk triangelprofil', () => {
    // a = 1,0 (komfort), b = 1,8: v_peak = √(2s·a·b/(a+b)), t = v/a + v/b
    const s = 1.37;
    const vp = Math.sqrt((2 * s * 1.0 * 1.8) / 2.8);
    const p = motionProfile(s, d, 0.001);
    expect(Math.max(...p.map((x) => x.v))).toBeCloseTo(vp, 2);
    expect(p[p.length - 1]!.t).toBeCloseTo(vp / 1.0 + vp / 1.8, 1);
  });
  it.each([0.001, 1.37, 45])('behåller hastighet och sträcka genom bromsstarten på %s m', (distance) => {
    // Grovt tidssteg gör både farttak och bromsstart inne i ett steg synliga.
    const profile = motionProfile(distance, d, 0.73);
    const stop = profile.at(-1)!;
    expect(stop.x).toBeCloseTo(distance, 10);
    expect(stop.v).toBe(0);
    for (let i = 1; i < profile.length; i++) {
      const prev = profile[i - 1]!;
      const next = profile[i]!;
      const h = next.t - prev.t;
      expect(h).toBeGreaterThan(0);
      expect(next.v - prev.v).toBeCloseTo(next.a * h, 10);
      expect(next.x - prev.x).toBeCloseTo((prev.v + next.v) * h / 2, 10);
    }
    const startBrake = profile.at(-2)!;
    const mid = sampleAt(profile, (startBrake.t + stop.t) / 2);
    expect(mid.v).toBeCloseTo(startBrake.v / 2, 10);
    expect(stop.x - mid.x).toBeCloseTo((stop.x - startBrake.x) / 4, 10);
    expect(sampleAt(profile, stop.t).a).toBe(0);
  });
  it('står kvar om drivaxeln saknar grepp', () => {
    expect(motionProfile(10, { ...d, mu: 0 })).toEqual([{ t: 0, x: 0, v: 0, a: 0 }]);
  });
  it('sampleAt interpolerar och klämmer i ändarna', () => {
    const p = motionProfile(10, d);
    expect(sampleAt(p, -1).x).toBe(0);
    expect(sampleAt(p, 1e6).x).toBeCloseTo(10, 9);
    const mid = sampleAt(p, p[p.length - 1]!.t / 2);
    expect(mid.x).toBeGreaterThan(0);
    expect(mid.x).toBeLessThan(10);
  });
});
