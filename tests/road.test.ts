/**
 * Väglag: stoppsträcka, startförmåga i backe (med lastöverföring ur fysikmotorn), stödaxelns dragkraftshjälp och
 * kurvgränser – mot handräkning.
 */
import { describe, expect, it } from 'vitest';
import { analyze } from '../src/analysis';
import { defaultScenarioFor, makePallet } from '../src/cargo/scenario';
import type { CargoItem } from '../src/cargo/types';
import {
  brakingInCurve,
  cargoDirectionLimit,
  cargoForwardLimit,
  cargoLateralLimit,
  cruiseEnergyBudget,
  curveLimit,
  downhillAuxBrakeHold,
  downhillBrakePower,
  downhillHoldSpeed,
  ROAD,
  roadWearEsal,
  startability,
  stoppingDistance,
  tractionComparison,
  uphillBalanceSpeed,
} from '../src/physics/road';
import { combinedWheelLoads } from '../src/physics/stability';
import { securingAnalysis } from '../src/physics/securing';
import { CMO123 } from '../src/vehicles/profiles/CMO123';

const g = 9.80665;
const o = { roadClass: 'BK1' as const, lifted: [] as string[] };
const P = (id: string, u: number, v: number, extra: Partial<CargoItem> = {}): CargoItem => ({ ...makePallet('EUR', 700, u, v, id), id, ...extra });

describe('Stoppsträcka', () => {
  it('80 km/h på torr asfalt (μ 0,8), reaktionstid 1,0 s: 22,2 + 31,5 = 53,7 m', () => {
    const s = stoppingDistance(80, ROAD.dry.mu);
    const v = 80 / 3.6;
    expect(s.reaction_m).toBeCloseTo(v, 9);
    expect(s.braking_m).toBeCloseTo((v * v) / (2 * 0.8 * g), 9);
    expect(s.total_m).toBeCloseTo(53.7, 1);
  });
  it('bromssträckan växer med 1/μ: is (0,1) ger 8 gånger torr asfalt', () => {
    expect(stoppingDistance(50, ROAD.ice.mu).braking_m / stoppingDistance(50, ROAD.dry.mu).braking_m).toBeCloseTo(8, 9);
  });
});

describe('Startförmåga i backe', () => {
  it('vid den beräknade lutningen är drivkraften lika med backmotståndet (residual ≈ 0)', () => {
    const items = Array.from({ length: 6 }, (_, k) => P(`P${k}`, k * 1.2, 0.025 + (k % 3) * 0.8));
    const mu = ROAD.snow.mu;
    const s = startability(CMO123, items, o, mu);
    const theta = Math.atan(s.maxGradePct! / 100);
    const a = analyze(CMO123, items, { ...o, samples: 0, quasiStatic: { gradeRad: theta, ax: 0, ay: 0 } });
    const drive = a.axles.find((x) => x.id === 'A2')!.load;
    const m = analyze(CMO123, items, { ...o, samples: 0 }).gross.nominal;
    expect(mu * drive - m * (Math.sin(theta) + 0.007 * Math.cos(theta))).toBeCloseTo(0, 0);
  });

  it('utan lastöverföring vore sin θ ≈ μ·andel − C_rr; med den är lutningen något större (drivaxeln bakom tyngdpunkten)', () => {
    const s = startability(CMO123, [], o, ROAD.ice.mu);
    const approx = Math.asin(ROAD.ice.mu * s.driveShare - 0.007);
    expect(s.maxGradePct!).toBeGreaterThan(100 * Math.tan(approx) - 1e-6);
    expect(s.maxGradePct!).toBeLessThan(100 * Math.tan(approx) + 1.5);
  });

  it('halare väg → mindre backe; stödaxeln upplyft ger mer drivaxeltryck och större backe', () => {
    const items = Array.from({ length: 8 }, (_, k) => P(`P${k}`, Math.floor(k / 2) * 1.2 + 2.4, 0.425 + (k % 2) * 0.8));
    const dry = startability(CMO123, items, o, ROAD.dry.mu);
    const ice = startability(CMO123, items, o, ROAD.ice.mu);
    expect(ice.maxGradePct!).toBeLessThan(dry.maxGradePct!);
    const t = tractionComparison(CMO123, items, o, ROAD.ice.mu);
    expect(t.tagLifted).not.toBeNull();
    expect(t.tagLifted!.axle).toBe('A3');
    expect(t.tagLifted!.driveLoad).toBeGreaterThan(t.normal.driveLoad);
    expect(t.tagLifted!.maxGradePct!).toBeGreaterThan(t.normal.maxGradePct!);
  });

  it('fullt lastad CMO123 med stödaxeln uppe på torr asfalt: framaxeln avlastas helt innan greppet tar slut', () => {
    const items = defaultScenarioFor(CMO123.id).items;
    const t = tractionComparison(CMO123, items, o, ROAD.dry.mu);
    expect(t.normal.limitedBy).toBe('grip');
    expect(t.tagLifted!.limitedBy).toBe('wheelLift');
    expect(t.tagLifted!.legal).toBe('over'); // A2 får över 22 t – dragkraftshjälpen är inte laglig här
    // Precis under gränsen har A1 kvar last, en bit över är lösningen ogiltig
    const theta = Math.atan(t.tagLifted!.maxGradePct! / 100);
    const a = analyze(CMO123, items, { ...o, lifted: ['A3'], samples: 0, quasiStatic: { gradeRad: theta * 0.98, ax: 0, ay: 0 } });
    expect(a.axles.find((x) => x.id === 'A1')!.load).toBeGreaterThan(0);
  });

  it('stödaxeln redan låst uppe → ingen jämförelse', () => {
    expect(tractionComparison(CMO123, [], { ...o, lifted: ['A3'] }, 0.5).tagLifted).toBeNull();
  });
});

describe('Kurvgräns v = √(a·R)', () => {
  it('R 50 m, torr asfalt: sladd vid √(0,8·g·50) = 19,8 m/s = 71,3 km/h; tippning 0,4 g styr om den är lägre', () => {
    const c = curveLimit(50, { roadMu: 0.8, rolloverAy: 0.4 * g, cargoAy: null });
    expect(c.skid_kmh).toBeCloseTo(Math.sqrt(0.8 * g * 50) * 3.6, 9);
    expect(c.rollover_kmh!).toBeCloseTo(Math.sqrt(0.4 * g * 50) * 3.6, 9);
    expect(c.limitedBy).toBe('rollover');
    expect(c.limit_kmh).toBe(c.rollover_kmh);
  });
  it('osäkrat gods (μ 0,2) styr före tippning och sladd', () => {
    const c = curveLimit(100, { roadMu: 0.8, rolloverAy: 0.6 * g, cargoAy: 0.2 * g });
    expect(c.limitedBy).toBe('cargo');
    expect(c.limit_kmh!).toBeCloseTo(Math.sqrt(0.2 * g * 100) * 3.6, 9);
  });
  it('på is styr sladden', () => {
    expect(curveLimit(100, { roadMu: 0.1, rolloverAy: 0.6 * g, cargoAy: 0.2 * g }).limitedBy).toBe('skid');
  });
  it('okänd tippgräns → kan inte fastställas', () => {
    const c = curveLimit(100, { roadMu: 0.8, rolloverAy: null, cargoAy: null });
    expect(c.limit_kmh).toBeNull();
    expect(c.limitedBy).toBeNull();
  });
});

describe('Godsets sidogräns', () => {
  const space = { length: 7.35, width: 2.45, height: null };
  it('pall utan stöd i sidled glider vid μ·g; blockerade rader räknas inte', () => {
    const items = [P('L', 0, 0.025), P('M', 0, 0.825), P('R', 0, 1.625), P('X', 3, 0.8)];
    const sec = securingAnalysis(items, space, { mu: 0.3 });
    const c = cargoLateralLimit(items, sec)!;
    expect(c.id).toBe('X');
    expect(c.reason).toBe('slide');
    expect(c.ay).toBeCloseTo(0.3 * 9.80665, 6);
    expect(cargoLateralLimit(items, sec, new Set(['X']))).toBeNull();
  });
  it('hög last tippar före den glider: g·b/d = g·0,4/1,0 < 0,6·g', () => {
    const items = [P('X', 3, 0.8, { height: 2.0, cogHeight: 1.0 })];
    const sec = securingAnalysis(items, space, { mu: 0.6 });
    const c = cargoLateralLimit(items, sec)!;
    expect(c.reason).toBe('tip');
    expect(c.ay).toBeCloseTo((9.80665 * 0.4) / 1.0, 6);
  });
});

describe('Backe och friktionscirkel', () => {
  it('stoppsträcka 80 km/h i 8 % nedförsbacke, μ 0,5: a = g(0,5·cos θ − sin θ)', () => {
    const th = Math.atan(0.08);
    const a = g * (0.5 * Math.cos(th) - Math.sin(th));
    const s = stoppingDistance(80, 0.5, 1.0, 8);
    expect(s.decel).toBeCloseTo(a, 12);
    expect(s.braking_m).toBeCloseTo((80 / 3.6) ** 2 / (2 * a), 9);
    expect(stoppingDistance(80, 0.5, 1.0, -8).braking_m).toBeLessThan(stoppingDistance(80, 0.5).braking_m);
  });
  it('på is i 12 % nedförsbacke räcker inte greppet: bilen kan inte stanna', () => {
    expect(stoppingDistance(30, 0.1, 1.0, 12).braking_m).toBe(Infinity);
  });
  it('broms i kurva: 70 km/h, R 100 m, μ 0,8 → a_y 3,78, a_x = √((0,8g)² − a_y²)', () => {
    const r = brakingInCurve(70, 100, 0.8)!;
    const ay = (70 / 3.6) ** 2 / 100;
    expect(r.ay).toBeCloseTo(ay, 12);
    expect(r.ax).toBeCloseTo(Math.sqrt((0.8 * g) ** 2 - ay * ay), 12);
    expect(brakingInCurve(70, 25, 0.5)).toBeNull(); // 15,1 m/s² > 4,9 → sladd
  });
});

describe('Kombinerad inbromsning och kurva', () => {
  it('kurvan flyttar last mellan sidorna men inte mellan axlarna; totalen bevaras', () => {
    const items = Array.from({ length: 9 }, (_, k) => P(`P${k}`, Math.floor(k / 3) * 1.2, 0.025 + (k % 3) * 0.8));
    const base = combinedWheelLoads(CMO123, items, o, 0, 0);
    const bx = combinedWheelLoads(CMO123, items, o, 3, 0);
    const both = combinedWheelLoads(CMO123, items, o, 3, 2);
    // Inte linjärt: sidomomentet fördelas efter axlarnas vertikallast, som ändras vid inbromsning.
    for (const ax of ['A1', 'A2', 'A3']) {
      const per = (w: typeof both.wheels) => w.filter((x) => x.axle === ax).reduce((s, x) => s + x.kg, 0);
      expect(per(both.wheels)).toBeCloseTo(per(bx.wheels), 6);
    }
    const sum = (w: typeof base.wheels) => w.reduce((s, x) => s + x.kg, 0);
    expect(sum(both.wheels)).toBeCloseTo(sum(base.wheels), 6);
    // Vänsterkurva + inbromsning: högra framhjulet tyngst, vänstra bakre lättast
    expect(both.min!.side).toBe('left');
  });
});

describe('Riktningsberoende godsgäns, motorbromsgrepp och klätterfart (v0.24)', () => {
  const space = { length: 7.35, width: 2.45, height: null };

  it('pall mot vänster vägg är förstängd åt vänster men öppen åt höger; hög tvärställd pall tippar framåt före glidning', () => {
    const items = [P('V', 2, 0), P('H', 4, 0.8, { rotated: true, height: 2.0, cogHeight: 1.0 })];
    const sec = securingAnalysis(items, space, { mu: 0.6 });
    const onlyV = securingAnalysis([items[0]!], space, { mu: 0.2 });
    expect(cargoDirectionLimit([items[0]!], onlyV, 'left')).toBeNull();
    expect(cargoDirectionLimit([items[0]!], onlyV, 'right')!.accel).toBeCloseTo(0.2 * g, 6);
    // H har fotavtryck 0,8 m längs u (b_fram = 0,4 m) och d = 1,0 m => tippar vid 0,4·g < 0,6·g
    const fwd = cargoForwardLimit(items, sec)!;
    expect(fwd.id).toBe('H');
    expect(fwd.reason).toBe('tip');
    expect(fwd.ax).toBeCloseTo(0.4 * g, 6);
  });

  it('hjälpbroms i 8 % nedförsbacke: håller samma fart på torr asfalt men saknar drivgrepp på is (A2 avlastas framåt)', () => {
    const dry = downhillAuxBrakeHold(CMO123, [], o, 327, 8, ROAD.dry.mu)!;
    const m = analyze(CMO123, [], { ...o, samples: 0 }).gross.nominal;
    expect(dry.gripLimited).toBe(false);
    expect(dry.speed_kmh!).toBeCloseTo(downhillHoldSpeed(m, 327, 8)!, 9);
    const ice = downhillAuxBrakeHold(CMO123, [], o, 327, 8, ROAD.ice.mu)!;
    const flatA2 = analyze(CMO123, [], { ...o, samples: 0 }).axles.find((x) => x.id === 'A2')!.load;
    expect(ice.gripLimited).toBe(true);
    expect(ice.speed_kmh).toBeNull();
    // I nedförsbacke flyttas last framåt mot A1, så drivgreppet blir mindre än μ·N_A2(plan)·g
    expect(ice.driveGrip_N!).toBeLessThan(ROAD.ice.mu * flatA2 * g);
    expect(downhillAuxBrakeHold(CMO123, [], o, null, 8, ROAD.dry.mu)).toBeNull();
  });

  it('jämviktsfart i uppförsbacke: kraftbalans mot handräkning, fartspärr i svag lutning, greppgräns på is och null vid okänd data', () => {
    const items = defaultScenarioFor(CMO123.id).items;
    const up8 = uphillBalanceSpeed(CMO123, items, o, 8, ROAD.dry.mu)!;
    expect(up8.limitedBy).toBe('power');
    // Handkontroll av kraftjämvikten vid v*: η·P/v* = m·g·(sin θ + C_rr·cos θ) + ½·ρ·C_d·A·(v*)²
    const v = up8.speed_kmh / 3.6;
    const m = analyze(CMO123, items, { ...o, samples: 0 }).gross.nominal;
    const th = Math.atan(0.08);
    const area = 2.59 * 4.311;
    const fReq = m * g * (Math.sin(th) + 0.007 * Math.cos(th)) + 0.5 * 1.2 * 0.6 * area * v * v;
    expect((0.9 * 345000) / v).toBeCloseTo(fReq, 1);
    // Luftmotståndet gör jämviktsfarten lägre än modellen utan luftmotstånd (η·P / F_backe)
    const vNoAero = ((0.9 * 345000) / (m * g * (Math.sin(th) + 0.007 * Math.cos(th)))) * 3.6;
    expect(up8.speed_kmh).toBeLessThan(vNoAero);
    expect(up8.speed_kmh).toBeGreaterThan(45);

    // Tom bil i 1 % uppförsbacke når fartspärren 90 km/h
    expect(uphillBalanceSpeed(CMO123, [], o, 1, ROAD.dry.mu)).toEqual({ speed_kmh: 90, limitedBy: 'limiter' });
    // På is (μ 0,1): i 3 % klättrar tom bil men begränsas av drivgreppet när luftmotståndet växer; i 8 % räcker inte greppet alls
    const ice3 = uphillBalanceSpeed(CMO123, [], o, 3, ROAD.ice.mu)!;
    expect(ice3.limitedBy).toBe('grip');
    expect(ice3.speed_kmh).toBeGreaterThan(40);
    expect(ice3.speed_kmh).toBeLessThan(90);
    expect(uphillBalanceSpeed(CMO123, [], o, 8, ROAD.ice.mu)).toEqual({ speed_kmh: 0, limitedBy: 'grip' });
    // Saknad motoreffekt eller yttermått → kan inte fastställas (null)
    expect(uphillBalanceSpeed({ ...CMO123, powertrain: { ...CMO123.powertrain!, power_kW: null } }, [], o, 6, 0.8)).toBeNull();
    expect(uphillBalanceSpeed({ ...CMO123, dimensions: null }, [], o, 6, 0.8)).toBeNull();
  });

  it('termisk bromsbelastning i nedförsbacke (v0.25): handräknat behov, färdbromsvärme i kW/MJ, luftmotstånd och greppbegränsning', () => {
    const th = Math.atan(0.08);
    const fSlope = 25000 * g * (Math.sin(th) - 0.007 * Math.cos(th));
    // 25 t, 8 %, 80 km/h (22,222 m/s), VEB+ 327 kW, 6 km:
    const v80 = 80 / 3.6;
    const req80 = (fSlope * v80) / 1000;
    const t80 = downhillBrakePower(25000, 8, 80, { retard_kW: 327, frontArea_m2: 2.59 * 4.311, distance_km: 6 });
    expect(t80.required_kW).toBeCloseTo(req80, 6);
    expect(t80.serviceBrake_kW!).toBeCloseTo(req80 - 327, 6);
    expect(t80.serviceEnergy_MJ!).toBeCloseTo(((req80 - 327) * (6000 / v80)) / 1000, 6);
    expect(t80.requiredWithAero_kW!).toBeLessThan(t80.required_kW);
    expect(t80.auxGripCapped).toBe(false);

    // Vid VEB+:s jämviktsfart (~66 km/h) tar färdbromsen 0 kW / 0 MJ
    const vHold = downhillHoldSpeed(25000, 327, 8)!;
    const atHold = downhillBrakePower(25000, 8, vHold, { retard_kW: 327, distance_km: 6 });
    expect(atHold.serviceBrake_kW!).toBeCloseTo(0, 6);
    expect(atHold.serviceEnergy_MJ!).toBeCloseTo(0, 6);

    // På is: drivgreppet 9 800 N vid 60 km/h takar hjälpbromsen till 9 800·(60/3,6)/1000 ≈ 163,3 kW < 327 kW
    const onIce = downhillBrakePower(25000, 8, 60, { retard_kW: 327, driveGrip_N: 9800, distance_km: 6 });
    expect(onIce.auxGripCapped).toBe(true);
    expect(onIce.auxCovered_kW!).toBeCloseTo((9800 * (60 / 3.6)) / 1000, 6);
    expect(onIce.serviceBrake_kW!).toBeGreaterThan(100);

    // Okänd hjälpbroms → färdbromseffekt kan inte fastställas (null)
    expect(downhillBrakePower(25000, 8, 60, { retard_kW: null }).serviceBrake_kW).toBeNull();
  });

  it('transportenergi på hjulen vid 80 km/h och vägslitage enligt fjärdepotensregeln (v0.26)', () => {
    const v80 = 80 / 3.6;
    const area = 2.59 * 4.311;
    const fRoll = 0.007 * 26000 * g;
    const fAero = 0.5 * 1.2 * 0.6 * area * v80 * v80;
    const e = cruiseEnergyBudget(CMO123, 26000, 80, 0)!;
    expect(e.rollingForce_N).toBeCloseTo(fRoll, 4);
    expect(e.aeroForce_N).toBeCloseTo(fAero, 4);
    expect(e.wheelPower_kW).toBeCloseTo(((fRoll + fAero) * v80) / 1000, 4);
    expect(e.enginePower_kW).toBeCloseTo(e.wheelPower_kW / 0.9, 4);
    expect(e.wheelEnergy_MJPer10km).toBeCloseTo((fRoll + fAero) * 0.01, 6);
    expect(e.aeroShare!).toBeGreaterThan(0.5); // luftmotståndet dominerar vid 80 km/h på plan väg
    expect(cruiseEnergyBudget({ ...CMO123, dimensions: null }, 26000, 80, 0)).toBeNull();

    // Fjärdepotensregeln: 10 t på en axel = 1,0 ESAL; samma 16 t på en axel (6,5536) >> delat 8 + 8 t (2 · 0,4096 = 0,8192)
    expect(roadWearEsal([{ id: 'A1', load_kg: 10000 }]).totalEsal).toBeCloseTo(1, 9);
    const single16 = roadWearEsal([{ id: 'A2', load_kg: 16000 }, { id: 'A3', load_kg: 9999, lifted: true }]);
    const bogie88 = roadWearEsal([{ id: 'A2', load_kg: 8000 }, { id: 'A3', load_kg: 8000 }]);
    expect(single16.totalEsal).toBeCloseTo(1.6 ** 4, 9);
    expect(bogie88.totalEsal).toBeCloseTo(2 * 0.8 ** 4, 9);
    expect(single16.totalEsal / bogie88.totalEsal).toBeCloseTo(8, 9);
  });
});
