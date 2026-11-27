/**
 * Fysikmotorns tester. Förväntade värden är OBEROENDE HANDBERÄKNINGAR (se kommentarer),
 * inte resultat från motorn själv. Egenskapstester (jämvikt) körs på slumpade lastfall.
 */
import { describe, expect, it } from 'vitest';
import { solveAxleLoads, liftTransfer, PhysicsInputError, sharesAt } from '../src/physics/solver';
import type { RigidUnit } from '../src/physics/types';
import { mulberry32 } from '../src/physics/uncertainty';
import { G } from '../src/physics/units';
import { kg, load, N, threeAxle, twoAxle } from './helpers';

const loadOf = (r: ReturnType<typeof solveAxleLoads>, id: string) => kg(r.axles.find((a) => a.id === id)!.loadN);

describe('Tvåaxlig balk – grundläggande statik', () => {
  it('10 000 kg på 2,0 m av 5,0 m: R_bak = 10000·2/5 = 4 000 kg, R_fram = 6 000 kg', () => {
    const r = solveAxleLoads(twoAxle(5), [load('a', 10000, 2)]);
    expect(loadOf(r, 'F')).toBeCloseTo(6000, 6);
    expect(loadOf(r, 'R')).toBeCloseTo(4000, 6);
  });
  it('last rakt över framaxeln → allt på framaxeln', () => {
    const r = solveAxleLoads(twoAxle(5), [load('a', 3000, 0)]);
    expect(loadOf(r, 'F')).toBeCloseTo(3000, 6);
    expect(loadOf(r, 'R')).toBeCloseTo(0, 6);
  });
  it('last bakom bakaxeln (överhäng): 1 000 kg på 6,0 m av 5,0 m → R_bak 1 200, R_fram −200 (orimligt)', () => {
    const r = solveAxleLoads(twoAxle(5), [load('a', 1000, 6)]);
    expect(loadOf(r, 'R')).toBeCloseTo(1200, 6);
    expect(loadOf(r, 'F')).toBeCloseTo(-200, 6);
    expect(r.valid).toBe(false);
    expect(r.issues.some((i) => i.code === 'NEGATIVE_REACTION' && i.axleId === 'F')).toBe(true);
  });
  it('ingen last och ingen tomvikt → noll överallt', () => {
    const r = solveAxleLoads(twoAxle(5), []);
    expect(r.totalN).toBe(0);
    expect(r.cargoCog).toBeNull();
  });
});

describe('Treaxligt fordon (EAO533-geometri), boggi 60/40 på lasttillskott', () => {
  // Handberäkning: x_eff = 0,6·4,700 + 0,4·6,055 = 5,242 m
  it('1 000 kg på x = 3,0 m', () => {
    const r = solveAxleLoads(threeAxle(0.6), [load('a', 1000, 3)]);
    // R_boggi = 1000·3/5,242 = 572,3006 kg; R1 = 427,6994; R2 = 343,3804; R3 = 228,9203
    expect(loadOf(r, 'A1')).toBeCloseTo(427.6994, 3);
    expect(loadOf(r, 'A2')).toBeCloseTo(343.3804, 3);
    expect(loadOf(r, 'A3')).toBeCloseTo(228.9203, 3);
    expect(r.theoreticalWheelbase).toBeCloseTo(5.242, 9);
  });
  it('första lastscenariot: 13 EUR-pallar à 900 kg + preliminära tomvikter', () => {
    // Lastens tyngdpunkt: 1,045 + (3·(0,6+1,8+3,0+4,2) + 5,4)/13 = 3,675769 m
    // R_boggi,last = 11 700·3,675769/5,242 = 8 204,2160
    // A1 = 5800 + 11700 − 8204,2160 = 9 295,784; A2 = 4371 + 0,6·8204,216 = 9 293,530; A3 = 2914 + 0,4·8204,216 = 6 195,686
    const unit = threeAxle(0.6, [5800, 4371, 2914]);
    const loads = [] as ReturnType<typeof load>[];
    let k = 0;
    for (let row = 0; row < 4; row++) for (let c = 0; c < 3; c++) loads.push(load(`p${k++}`, 900, 1.045 + 0.6 + row * 1.2));
    loads.push(load('p12', 900, 1.045 + 5.4));
    const r = solveAxleLoads(unit, loads);
    expect(loadOf(r, 'A1')).toBeCloseTo(9295.784, 2);
    expect(loadOf(r, 'A2')).toBeCloseTo(9293.53, 2);
    expect(loadOf(r, 'A3')).toBeCloseTo(6195.686, 2);
    expect(kg(r.totalN)).toBeCloseTo(24785, 6);
  });
  it('upplyft stödaxel: tomvikt omfördelas statiskt på A1/A2', () => {
    // Tomviktens x = (4371·4,7 + 2914·6,055)/13085 = 2,918437 m → A2_tom = 13085·2,918437/4,7 = 8 125,10
    // Last 11 700 kg vid 3,675769 → A2_last = 11700·3,675769/4,7 = 9 150,32 → A2 = 17 275,42; A1 = 7 509,58
    const unit = threeAxle(0.6, [5800, 4371, 2914]);
    const r = solveAxleLoads(unit, [load('c', 11700, 3.675769230769)], { lifted: ['A3'] });
    expect(loadOf(r, 'A3')).toBe(0);
    expect(loadOf(r, 'A2')).toBeCloseTo(17275.42, 1);
    expect(loadOf(r, 'A1')).toBeCloseTo(7509.58, 1);
  });
  it('lastöverföring vid axellyft summerar till noll och flyttar last framåt', () => {
    const unit = threeAxle(0.6, [5800, 4371, 2914]);
    const t = liftTransfer(unit, [load('c', 11700, 3.675769230769)], 'A3');
    const sum = Object.values(t.deltaN).reduce((a, b) => a + b, 0);
    expect(Math.abs(sum)).toBeLessThan(1e-6);
    expect(t.deltaN.A3!).toBeLessThan(0);
    expect(t.deltaN.A2!).toBeGreaterThan(0);
    // Framaxeln avlastas inte vid lyft bakom drivaxeln? Jo: effektivt centrum flyttas framåt (5,242 → 4,7)
    // vilket ökar bakgruppens andel → framaxeln AVLASTAS.
    expect(t.deltaN.A1!).toBeLessThan(0);
  });
  it('icke lyftbar axel kan inte lyftas', () => {
    expect(() => solveAxleLoads(threeAxle(), [], { lifted: ['A2'] })).toThrow(PhysicsInputError);
  });
  it('olika boggifördelningar: 50/50 och 70/30 ger olika axellaster men samma A1 vid samma x_eff-förändring', () => {
    // 50/50: x_eff = 5,3775; 70/30: x_eff = 5,1065. 1000 kg vid 3,0:
    // 50/50: Rb = 557,880 → A2 = A3 = 278,940;  70/30: Rb = 587,489 → A2 = 411,242, A3 = 176,247
    const r5 = solveAxleLoads(threeAxle(0.5), [load('a', 1000, 3)]);
    const r7 = solveAxleLoads(threeAxle(0.7), [load('a', 1000, 3)]);
    expect(loadOf(r5, 'A2')).toBeCloseTo(278.94, 2);
    expect(loadOf(r5, 'A3')).toBeCloseTo(278.94, 2);
    expect(loadOf(r7, 'A2')).toBeCloseTo(411.242, 2);
    expect(loadOf(r7, 'A3')).toBeCloseTo(176.247, 2);
  });
});

describe('Lastberoende boggifördelning (tabell)', () => {
  const table: RigidUnit = threeAxle(0.6, [0, 0, 0], {
    share: {
      kind: 'table',
      points: [
        { groupLoadN: N(0), shares: { A2: 0.7, A3: 0.3 } },
        { groupLoadN: N(10000), shares: { A2: 0.5, A3: 0.5 } },
      ],
    },
  });
  it('interpolation av andelar', () => {
    const s = sharesAt((table.distribution as any).groups[1].share, ['A2', 'A3'], N(5000), new Set());
    expect(s.A2).toBeCloseTo(0.6, 12);
    const s2 = sharesAt((table.distribution as any).groups[1].share, ['A2', 'A3'], N(20000), new Set());
    expect(s2.A2).toBeCloseTo(0.5, 12);
  });
  it('fixpunktsiteration konvergerar och uppfyller jämvikt', () => {
    const r = solveAxleLoads(table, [load('a', 8000, 4), load('b', 3000, 6.5)]);
    expect(r.converged).toBe(true);
    const W = r.axles.reduce((s, a) => s + a.loadN, 0);
    const M = r.axles.reduce((s, a) => s + a.loadN * [0, 4.7, 6.055][['A1', 'A2', 'A3'].indexOf(a.id)]!, 0);
    expect(W).toBeCloseTo(N(11000), 4);
    expect(M).toBeCloseTo(N(8000 * 4 + 3000 * 6.5), 3);
    // Självkonsistens: använd andel = tabell(grupplast)
    const g = r.groups[1]!;
    const expectedShare = 0.7 - 0.2 * Math.min(1, kg(g.loadN) / 10000);
    expect(g.shares.A2).toBeCloseTo(expectedShare, 6);
  });
});

describe('Elastisk modell', () => {
  it('tre lika fjädrar, 10 000 kg vid 3,0 m (handberäknat med 2×2-system)', () => {
    // Python/numpy oberoende: [4371,751; 3010,367; 2617,882]
    const unit: RigidUnit = { ...threeAxle(), distribution: { kind: 'elastic', springRates: { A1: 1e6, A2: 1e6, A3: 1e6 } } };
    const r = solveAxleLoads(unit, [load('a', 10000, 3)]);
    expect(loadOf(r, 'A1')).toBeCloseTo(4371.751, 2);
    expect(loadOf(r, 'A2')).toBeCloseTo(3010.367, 2);
    expect(loadOf(r, 'A3')).toBeCloseTo(2617.882, 2);
  });
  it('last långt bak → framaxeln släpper (aktiv mängd), ingen negativ reaktion', () => {
    const unit: RigidUnit = { ...threeAxle(), distribution: { kind: 'elastic', springRates: { A1: 1e6, A2: 1e6, A3: 1e6 } } };
    const r = solveAxleLoads(unit, [load('a', 10000, 5.9)]);
    expect(loadOf(r, 'A1')).toBeCloseTo(0, 6);
    // Kvar: A2, A3 → statiskt bestämt: A3 = 10000·(5,9−4,7)/1,355 = 8 856,09; A2 = 1 143,91
    expect(loadOf(r, 'A3')).toBeCloseTo(8856.089, 2);
    expect(loadOf(r, 'A2')).toBeCloseTo(1143.911, 2);
  });
});

describe('Lateral fördelning', () => {
  it('1 000 kg 0,5 m åt vänster mitt på tvåaxlig balk, spårvidd 2,0 m → vänster 375, höger 125 per axel', () => {
    const r = solveAxleLoads(twoAxle(5, 2.0), [load('a', 1000, 2.5, 0.5)]);
    for (const a of r.axles) {
      expect(kg(a.leftN!)).toBeCloseTo(375, 6);
      expect(kg(a.rightN!)).toBeCloseTo(125, 6);
    }
    expect(r.cargoCog!.y).toBeCloseTo(0.5, 12);
  });
  it('last utanför spårvidden → hjullyft flaggas', () => {
    const r = solveAxleLoads(twoAxle(5, 2.0), [load('a', 1000, 2.5, 1.5)]);
    expect(r.issues.some((i) => i.code === 'WHEEL_LIFT')).toBe(true);
    expect(r.valid).toBe(false);
  });
  it('okänd spårvidd → vänster/höger null och info-meddelande', () => {
    const r = solveAxleLoads(twoAxle(5, null), [load('a', 1000, 2.5, 0.2)]);
    expect(r.axles[0]!.leftN).toBeNull();
    expect(r.issues.some((i) => i.code === 'LATERAL_UNKNOWN')).toBe(true);
  });
});

describe('Kvasistatiskt (förberett för dynamik)', () => {
  it('inbromsning 0,5 g, h = 1,5 m: last flyttas fram 0,75 m', () => {
    // 10 000 kg vid 2,5 m av 5 m. Δx = h·a/g = 1,5·(−0,5) = −0,75 → x_eff 1,75 → R_bak = 3 500, R_fram = 6 500
    const r = solveAxleLoads(twoAxle(5), [load('a', 10000, 2.5, 0, 1.5)], {
      quasiStatic: { gradeRad: 0, ax: -0.5 * G, ay: 0 },
    });
    expect(loadOf(r, 'F')).toBeCloseTo(6500, 6);
    expect(loadOf(r, 'R')).toBeCloseTo(3500, 6);
  });
  it('uppförsbacke 10 %: normalkraft = mg·cosθ', () => {
    const th = Math.atan(0.1);
    const r = solveAxleLoads(twoAxle(5), [load('a', 10000, 2.5, 0, 0)], { quasiStatic: { gradeRad: th, ax: 0, ay: 0 } });
    expect(kg(r.totalN)).toBeCloseTo(10000 * Math.cos(th), 6);
  });
  it('nollfall identiskt med statiskt', () => {
    const a = solveAxleLoads(threeAxle(0.6, [5800, 4371, 2914]), [load('a', 5000, 4, 0.1, 1.5)]);
    const b = solveAxleLoads(threeAxle(0.6, [5800, 4371, 2914]), [load('a', 5000, 4, 0.1, 1.5)], {
      quasiStatic: { gradeRad: 0, ax: 0, ay: 0 },
    });
    a.axles.forEach((x, i) => expect(x.loadN).toBeCloseTo(b.axles[i]!.loadN, 9));
  });
});

describe('Felaktiga indata', () => {
  it.each([
    ['negativ massa', [load('a', -1, 2)]],
    ['NaN-position', [{ id: 'a', forceN: 100, x: NaN, y: 0, z: 0 }]],
    ['oändlig kraft', [{ id: 'a', forceN: Infinity, x: 1, y: 0, z: 0 }]],
  ])('%s kastar PhysicsInputError', (_n, loads) => {
    expect(() => solveAxleLoads(twoAxle(5), loads as any)).toThrow(PhysicsInputError);
  });
  it('andelar som inte summerar till 1 avvisas', () => {
    const u = threeAxle(0.6);
    (u.distribution as any).groups[1].share.shares = { A2: 0.6, A3: 0.5 };
    expect(() => solveAxleLoads(u, [])).toThrow(/summerar/);
  });
  it('saknad tomvikt för axel avvisas', () => {
    const u = threeAxle();
    delete (u.tare.axleLoadsN as any).A3;
    expect(() => solveAxleLoads(u, [])).toThrow(PhysicsInputError);
  });
});

describe('Egenskapstester: kraft- och momentjämvikt, massbalans (500 slumpade fall)', () => {
  const rng = mulberry32(42);
  const xs = { A1: 0, A2: 4.7, A3: 6.055 } as Record<string, number>;
  for (let t = 0; t < 500; t++) {
    const share = 0.3 + rng() * 0.5;
    const tare: [number, number, number] = [3000 + rng() * 4000, 2000 + rng() * 4000, 1000 + rng() * 3000];
    const n = 1 + Math.floor(rng() * 15);
    const loads = Array.from({ length: n }, (_, i) => load(`l${i}`, rng() * 2000, 1 + rng() * 7, (rng() - 0.5) * 2, rng() * 2));
    const lifted = rng() < 0.3 ? ['A3'] : [];
    it(`fall ${t}`, () => {
      const r = solveAxleLoads(threeAxle(share, tare), loads, { lifted });
      const sumR = r.axles.reduce((s, a) => s + a.loadN, 0);
      const W = N(tare[0] + tare[1] + tare[2]) + loads.reduce((s, l) => s + l.forceN, 0);
      // Massbalans / kraftjämvikt (1)
      expect(Math.abs(sumR - W) / W).toBeLessThan(1e-10);
      // Momentjämvikt kring framaxeln (2)
      const tareM = N(tare[1]) * 4.7 + N(tare[2]) * 6.055;
      const M = tareM + loads.reduce((s, l) => s + l.forceN * l.x, 0);
      const MR = r.axles.reduce((s, a) => s + a.loadN * xs[a.id]!, 0);
      expect(Math.abs(MR - M) / M).toBeLessThan(1e-10);
      // Lateral: Σ(vänster − höger)·s/2 = lateralt moment
      const lat = r.axles.filter((a) => !a.lifted).reduce((s, a) => s + ((a.leftN! - a.rightN!) * (a.id === 'A2' ? 1.8 : 2.0)) / 2, 0);
      const latExp = loads.reduce((s, l) => s + l.forceN * l.y, 0);
      expect(lat).toBeCloseTo(latExp, 4);
      // Lyft axel bär inget
      if (lifted.length) expect(r.axles.find((a) => a.id === 'A3')!.loadN).toBe(0);
    });
  }
});
