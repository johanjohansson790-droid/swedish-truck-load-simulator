/**
 * Tippgräns (stel kropp) och lastöverföring vid inbromsning – mot handräkning.
 */
import { describe, expect, it } from 'vitest';
import { analyze } from '../src/analysis';
import { makePallet } from '../src/cargo/scenario';
import { brakingLoads, rolloverThreshold, torsionalRolloverThreshold } from '../src/physics/stability';
import { CMO123 } from '../src/vehicles/profiles/CMO123';

const g = 9.80665;
const o = { roadClass: 'BK1' as const, lifted: [] as string[] };

describe('Tippgräns i kurva (stel kropp)', () => {
  it('tom CMO123: tomviktens tyngdpunkt 1,0 m (antagen), symmetrisk → varje axel lyfter vid a_y = g·T/(2h); smalast spår (A2 1,83 m) först: 0,915 g', () => {
    const r = rolloverThreshold(CMO123, [], o);
    expect(r.leftTurn!).toBeCloseTo((g * 1.83) / (2 * 1.0), 6);
    expect(r.rightTurn!).toBeCloseTo((g * 1.83) / (2 * 1.0), 6);
    expect(r.leftAxle).toBe('A2');
    const a1 = r.axles.find((a) => a.id === 'A1')!;
    expect(a1.leftTurn!).toBeCloseTo((g * 2.05) / 2, 6);
  });

  it('last längs vänster vägg: högerkurva är kritisk (tröghetskraften åt vänster avlastar den lätta högersidan)', () => {
    const items = Array.from({ length: 6 }, (_, k) => ({ ...makePallet('EUR', 1000, k * 1.2, 0.0, `P${k}`), id: `P${k}` }));
    const r = rolloverThreshold(CMO123, items, o);
    expect(r.rightTurn!).toBeLessThan(r.leftTurn!);
    // och lägre än tomt eftersom tyngdpunkten blir högre
    expect(Math.min(r.leftTurn!, r.rightTurn!)).toBeLessThan((g * 1.83) / 2);
    expect(r.cogHeight!).toBeGreaterThan(1.0);
  });

  it('kontroll: vid den beräknade gränsen är inre hjulsidan på den kritiska axeln ≈ 0', () => {
    const items = Array.from({ length: 9 }, (_, k) => ({ ...makePallet('EUR', 800, Math.floor(k / 3) * 1.2, 0.025 + (k % 3) * 0.8, `P${k}`), id: `P${k}` }));
    const r = rolloverThreshold(CMO123, items, o);
    const a = analyze(CMO123, items, { ...o, samples: 0, quasiStatic: { gradeRad: 0, ax: 0, ay: r.leftTurn! } });
    const ax = a.axles.find((x) => x.id === r.leftAxle)!;
    expect(Math.abs(ax.left!)).toBeLessThan(1);
  });
});

describe('Inbromsning', () => {
  it('framaxeln ökar med m·a·h/L (tom bil, h = 1,0 m antagen, effektivt axelavstånd ur fysikmotorn)', () => {
    const still = analyze(CMO123, [], { ...o, samples: 0 });
    const brake = brakingLoads(CMO123, [], o, 4);
    const dA1 = brake.axles[0]!.load - still.axles[0]!.load;
    // Totalt tippande moment m·a·h ska tas upp som ΔA1 · (effektivt avstånd A1 → bakaxlarnas lastcentrum)
    const m = still.gross.nominal;
    const lever = (still.bogieEffectiveX ?? 0) / 1000;
    expect(dA1).toBeGreaterThan(0);
    expect(dA1 * lever).toBeCloseTo((m * 4 * 1.0) / g, -1);
    // Bruttovikten ändras inte
    expect(brake.gross.nominal).toBeCloseTo(still.gross.nominal, 6);
  });
});

describe('2-sektions torsionsmodell för chassiram & fjädring (torsionalRolloverThreshold)', () => {
  it('ger lägre första-hjullyftsgräns än stel kropp och mätbar ramvridning vid tung last, samt null vid okänd spårvidd', () => {
    const items = Array.from({ length: 9 }, (_, k) => ({
      ...makePallet('EUR', 1100, 2.4 + Math.floor(k / 3) * 1.2, 0.025 + (k % 3) * 0.8, `P${k}`),
      height: 1.8,
      cogHeight: 0.9,
      id: `P${k}`,
    }));
    const rigid = rolloverThreshold(CMO123, items, o);
    const torsSoft = torsionalRolloverThreshold(CMO123, items, o, 220_000);
    const torsDefault = torsionalRolloverThreshold(CMO123, items, o);

    expect(torsDefault.leftTurn!).toBeLessThan(rigid.leftTurn!);
    expect(torsDefault.reductionPct!).toBeGreaterThan(8);
    expect(torsDefault.twistAtLift_deg!).toBeGreaterThan(0.2);
    // Mjukare ram vrider sig fler grader mellan framaxel och bakboggi än styvare ram
    expect(torsSoft.twistAtLift_deg!).toBeGreaterThan(torsDefault.twistAtLift_deg!);

    // Saknas spårvidd på en aktiv axel ska svaret vara null ("kan inte fastställas")
    const noTrack = {
      ...CMO123,
      axles: CMO123.axles.map((a, idx) => (idx === 0 ? { ...a, trackWidth_mm: null } : a)),
    };
    const unk = torsionalRolloverThreshold(noTrack, items, o);
    expect(unk.leftTurn).toBeNull();
    expect(unk.rightTurn).toBeNull();
  });
});
