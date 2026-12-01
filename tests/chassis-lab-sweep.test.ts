/**
 * Sveptest för Chassi- & axellabbet: alla snabbval och alla reglage i sina ytterlägen, på båda dragbilarna och alla
 * fyra typsläpen. Kontrollerar att fysikens invarianter håller i varje läge (massa, moment, geometri, giltig analys).
 */
import { describe, expect, it } from 'vitest';
import { analyze } from '../src/analysis';
import { defaultScenarioCMO123, makePallet } from '../src/cargo/scenario';
import { overloadFee } from '../src/game/weighing';
import { computeHandlingMetrics } from '../src/physics/inertia';
import { computeTrailerAxleLoads, TRAILER_PRESETS } from '../src/physics/trailer';
import { LOADABLE_TRAILERS, trailerAxleLayout, trailerProfile, TRAILER_UNIT_DATA } from '../src/trailerUnit';
import { hudItems } from '../src/ui/components/limits';
import { truckGeometry } from '../src/ui/three/models';
import {
  applyTrailerSpecOverride,
  applyTruckChassisOverride,
  bodyRearEndMm,
  CHASSIS_PRESETS,
  MIN_AXLE_CLEARANCE_MM,
  MIN_FRONT_TO_REAR_GROUP_MM,
  moveTruckAxle,
  moveTruckGroupToDelta,
  pruneTrailerOverride,
  setTruckGroupSpread,
  trailerChassisBounds,
  truckAxleBounds,
  truckGroupShiftInfo,
  truckGroupSpreadInfo,
  truckPresetOverride,
  UNSPRUNG_AXLE_MASS_KG,
  type TrailerChassisOverride,
  type TruckChassisOverride,
} from '../src/vehicles/chassisLab';
import { CMO123 } from '../src/vehicles/profiles/CMO123';
import { EAO533 } from '../src/vehicles/profiles/EAO533';
import type { VehicleProfile } from '../src/vehicles/types';

const items = defaultScenarioCMO123().items;

function truckCases(base: VehicleProfile): [string, TruckChassisOverride | undefined][] {
  const cases: [string, TruckChassisOverride | undefined][] = [];
  for (const p of CHASSIS_PRESETS) cases.push([`snabbval ${p.id}`, truckPresetOverride(base, p.id)]);
  const bounds = truckAxleBounds(base, undefined);
  for (const a of base.axles) {
    cases.push([`${a.id} min`, moveTruckAxle(base, undefined, a.id, bounds[a.id]!.min_mm)]);
    cases.push([`${a.id} max`, moveTruckAxle(base, undefined, a.id, bounds[a.id]!.max_mm)]);
    cases.push([`${a.id} långt utanför (−20 m)`, moveTruckAxle(base, undefined, a.id, -20000)]);
    cases.push([`${a.id} långt utanför (+20 m)`, moveTruckAxle(base, undefined, a.id, 20000)]);
  }
  const shift = truckGroupShiftInfo(base, undefined, 'bogie')!;
  cases.push(['boggi helt fram', moveTruckGroupToDelta(base, undefined, 'bogie', shift.minDelta_mm)]);
  cases.push(['boggi helt bak', moveTruckGroupToDelta(base, undefined, 'bogie', shift.maxDelta_mm)]);
  const spread = truckGroupSpreadInfo(base, undefined, 'bogie')!;
  cases.push(['spridning min', setTruckGroupSpread(base, undefined, 'bogie', spread.min_mm)]);
  cases.push(['spridning max', setTruckGroupSpread(base, undefined, 'bogie', spread.max_mm)]);
  // Kombination: boggi helt bak + maximal spridning + A1 helt bak
  const combo1 = setTruckGroupSpread(base, moveTruckGroupToDelta(base, undefined, 'bogie', shift.maxDelta_mm), 'bogie', 99999);
  cases.push(['boggi bak + max spridning', combo1]);
  const a1b = truckAxleBounds(base, combo1);
  cases.push(['…+ A1 helt bak', moveTruckAxle(base, combo1, 'A1', a1b.A1!.max_mm)]);
  return cases;
}

describe.each([
  ['CMO123', CMO123],
  ['EAO533', EAO533],
])('Sveptest dragbil %s', (_name, base) => {
  const baseTare = base.axles.reduce((s, a) => s + a.tare_kg, 0);
  const baseMoment = base.axles.reduce((s, a) => s + a.tare_kg * a.position_mm, 0);
  const baseGeo = truckGeometry(base);

  it.each(truckCases(base))('%s: massa, moment, geometri och analys håller', (_label, ov) => {
    const v = applyTruckChassisOverride(base, ov);

    // 1. Total tjänstevikt exakt bevarad
    expect(v.axles.reduce((s, a) => s + a.tare_kg, 0)).toBe(baseTare);

    // 2. Momentjämvikt: tom-TP flyttas endast av den ofjädrade axelmassan (avrundning till hela kg → < 3 mm)
    let expectedMoment = baseMoment;
    for (let i = 0; i < v.axles.length; i++) {
      const m = base.axles[i]!.driven ? UNSPRUNG_AXLE_MASS_KG.driven : UNSPRUNG_AXLE_MASS_KG.nonDriven;
      expectedMoment += m * (v.axles[i]!.position_mm - base.axles[i]!.position_mm);
    }
    const cogNow = v.axles.reduce((s, a) => s + a.tare_kg * a.position_mm, 0) / baseTare;
    expect(Math.abs(cogNow - expectedMoment / baseTare)).toBeLessThan(3);

    // 3. Axlarna i ordning med fysisk däckfrigång, inga negativa tomvikter
    for (let i = 1; i < v.axles.length; i++) {
      expect(v.axles[i]!.position_mm - v.axles[i - 1]!.position_mm).toBeGreaterThanOrEqual(MIN_AXLE_CLEARANCE_MM);
    }
    for (const a of v.axles) expect(a.tare_kg).toBeGreaterThan(0);

    // 4. Skåp, ram och bakstam står still → 3D-scenen behöver aldrig byggas om
    expect(v.axles.at(-1)!.position_mm + (v.rearOverhang_mm ?? 0)).toBe(bodyRearEndMm(base));
    const geo = truckGeometry(v);
    expect(geo.rearEnd).toBeCloseTo(baseGeo.rearEnd, 6);
    expect(geo.front).toBeCloseTo(baseGeo.front, 6);
    expect(v.rearOverhang_mm!).toBeGreaterThanOrEqual(500);

    // 5. Tom och lastad bil ger giltig, ändlig analys och körbara dynamikmått
    const empty = analyze(v, [], { roadClass: 'BK1', lifted: [], samples: 0 });
    expect(empty.ok).toBe(true);
    const loaded = analyze(v, items, { roadClass: 'BK1', lifted: [], samples: 0 });
    expect(loaded.solve).not.toBeNull();
    for (const ax of loaded.axles) expect(Number.isFinite(ax.load)).toBe(true);
    const h = computeHandlingMetrics(v, items, loaded, []);
    expect(Number.isFinite(h.understeerGradient_degPerG)).toBe(true);
    expect(h.mass.a_m).toBeGreaterThan(0);
    expect(h.mass.b_m).toBeGreaterThan(0);
    if (loaded.ok) {
      // a_m mäts från verkliga A1 (inte från ursprungliga nollpunkten); inertia.ts klämmer avsiktligt så att b_m ≥ 0,2 m
      const raw = h.mass.cog.x - v.axles[0]!.position_mm / 1000;
      const expected = Math.max(0.2, Math.min(h.mass.wheelbase_m - 0.2, raw));
      expect(h.mass.a_m).toBeCloseTo(expected, 6);
    } else {
      // Enda tillåtna orsaken: lastens tyngdpunkt hamnar bakom bakboggin så att framaxeln lyfter (fysikaliskt korrekt flaggning)
      expect(loaded.issues.some((i) => i.code === 'NEGATIVE_REACTION' && i.axleId === v.axles[0]!.id)).toBe(true);
      expect(loaded.cog!.x).toBeGreaterThan(v.axles[1]!.position_mm);
    }
    // Kortaste hjulbas A1 → första bakaxel
    expect(v.axles[1]!.position_mm - v.axles[0]!.position_mm).toBeGreaterThanOrEqual(MIN_FRONT_TO_REAR_GROUP_MM);
  });
});

function trailerCases(id: (typeof LOADABLE_TRAILERS)[number]): [string, TrailerChassisOverride | undefined][] {
  const b = trailerChassisBounds(id);
  const c: [string, TrailerChassisOverride | undefined][] = [
    ['original', undefined],
    ['spridning min', { bogieSpread_m: b.bogieSpread.min }],
    ['spridning max', { bogieSpread_m: b.bogieSpread.max }],
  ];
  if (b.isFull) {
    c.push(['dolly min', { dollyHitchToAxle_m: 0 }]);
    c.push(['dolly max', { dollyHitchToAxle_m: 99 }]);
    c.push(['bakgrupp min', { rearAxleCenter_m: 0 }]);
    c.push(['bakgrupp max', { rearAxleCenter_m: 99 }]);
    c.push(['bakgrupp max + spridning max', { rearAxleCenter_m: 99, bogieSpread_m: 99 }]);
    c.push(['dolly max + bakgrupp min (krock)', { dollyHitchToAxle_m: 99, rearAxleCenter_m: 0, bogieSpread_m: 99 }]);
  } else {
    c.push(['boggi helt fram', { hitchToAxle_m: 0 }]);
    c.push(['boggi helt bak', { hitchToAxle_m: 99 }]);
    c.push(['boggi helt bak + spridning max', { hitchToAxle_m: 99, bogieSpread_m: 99 }]);
    c.push(['boggi helt fram + spridning max', { hitchToAxle_m: 0, bogieSpread_m: 99 }]);
  }
  return c;
}

describe.each(LOADABLE_TRAILERS.map((id) => [id] as const))('Sveptest typsläp %s', (id) => {
  const sp = TRAILER_PRESETS[id];
  const boxRear = sp.drawbarLength_m + sp.boxLength_m;
  const baseProf = trailerProfile(id);
  const baseEnd = baseProf.axles.at(-1)!.position_mm + (baseProf.rearOverhang_mm ?? 0);

  it.each(trailerCases(id))('%s: axlar inom skåpet, massa bevarad och giltig analys', (_label, raw) => {
    const ov = pruneTrailerOverride(id, raw);
    const lay = trailerAxleLayout(id, ov);
    const real = lay.axles.filter((a) => !a.coupling);

    // Hjulen alltid under skåpet/dragstången – aldrig utstickande bakom bakkanten
    expect(real[0]!.xFromHitch).toBeGreaterThanOrEqual(1.2 - 1e-6);
    expect(real.at(-1)!.xFromHitch).toBeLessThanOrEqual(boxRear - 0.8 + 1e-6);
    for (let i = 1; i < real.length; i++) expect(real[i]!.xFromHitch - real[i - 1]!.xFromHitch).toBeGreaterThanOrEqual(1.02 - 1e-6);

    const prof = trailerProfile(id, ov);
    // Skåpet står still (bakkant och framvägg oförändrade)
    expect(prof.axles.at(-1)!.position_mm + (prof.rearOverhang_mm ?? 0)).toBe(baseEnd);
    expect(prof.cargoSpace.front_mm).toBe(baseProf.cargoSpace.front_mm);
    // Total tomvikt bevarad (avrundning per axel)
    const tareSum = prof.axles.reduce((s, a) => s + a.tare_kg, 0);
    expect(Math.abs(tareSum - TRAILER_UNIT_DATA[id].tare_kg)).toBeLessThanOrEqual(prof.axles.length);

    // Fysik och laggränser är ändliga i varje läge
    const eff = applyTrailerSpecOverride(sp, ov);
    const loads = computeTrailerAxleLoads(eff, 'balanced');
    expect(Number.isFinite(loads.rearGroup_kg)).toBe(true);
    expect(Number.isFinite(loads.couplingLoad_kg)).toBe(true);
    if (eff.kind === 'full_trailer') {
      expect(eff.frontAxleShare!).toBeGreaterThan(0.1);
      expect(eff.frontAxleShare!).toBeLessThan(0.9);
    }

    const trItems = [makePallet('EUR', 800, 1.0, 0.8), makePallet('EUR', 800, sp.boxLength_m / 2, 0.8)];
    const a = analyze(prof, trItems, { roadClass: 'BK1', lifted: [], samples: 0 });
    expect(a.solve).not.toBeNull();
    for (const ax of a.axles) expect(Number.isFinite(ax.load)).toBe(true);
    // Fullsläp: alltid fysikaliskt giltig. Centralaxelsläp: ogiltig endast om stödlasten S blir negativ (flaggas).
    if (eff.kind === 'full_trailer') expect(a.ok).toBe(true);
    else if (!a.ok) expect(a.axles.find((x) => x.id === 'K')!.load).toBeLessThan(0);
  });
});

describe('Konsumenter av "två enkelaxlar" (≥ 2,0 m)', () => {
  const split = applyTruckChassisOverride(CMO123, truckPresetOverride(CMO123, 'split_single_2m'));
  const an = analyze(split, items, { roadClass: 'BK1', lifted: [], samples: 0 });

  it('överlastavgiften rapporterar inte boggin som "kan inte fastställas"', () => {
    const fee = overloadFee(split, an.evaluation!, []);
    expect(fee.unknown.some((u) => u.startsWith('Boggitryck'))).toBe(false);
  });

  it('HUD/3D-skyltar visar ingen boggigräns för två enkelaxlar men vanliga axeltryck finns kvar', () => {
    const hud = hudItems(an);
    expect(hud.some((h) => h.key === 'legal.group.bogie')).toBe(false);
    expect(hud.find((h) => h.key === 'A2')!.gov.limit).toBe(11500);
    expect(hud.find((h) => h.key === 'A3')!.gov.limit).toBe(10000);
  });

  it('EAO533 utan kända tekniska gränser per grupp ger samma beteende', () => {
    const v = applyTruckChassisOverride(EAO533, truckPresetOverride(EAO533, 'split_single_2m'));
    const a = analyze(v, items, { roadClass: 'BK1', lifted: [], samples: 0 });
    const grp = a.evaluation!.checks.find((c) => c.id === 'legal.group.bogie')!;
    expect(grp.category).toBe('advisory');
    expect(grp.status).toBe('ok');
    // Inga juridiska gruppkontroller kvar som kan bli "kan inte fastställas" för de två enkelaxlarna
    expect(a.evaluation!.checks.some((c) => c.category === 'legal' && c.id.startsWith('legal.group.'))).toBe(false);
    // Varje enkelaxel prövas mot sin egen axeltrycksgräns
    expect(a.evaluation!.checks.find((c) => c.id === 'legal.axle.A2')!.limit).toBe(11500);
    expect(a.evaluation!.checks.find((c) => c.id === 'legal.axle.A3')!.limit).toBe(10000);
  });
});
