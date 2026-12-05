import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { analyze } from '../src/analysis';
import { capacityProfile } from '../src/capacity';
import { deckUtilization } from '../src/cargo/ldm';
import { cargoSpaceOf, makePallet } from '../src/cargo/scenario';
import type { DoubleDeckConfig } from '../src/cargo/doubleDeck';
import type { ThermoWallConfig } from '../src/cargo/thermoWall';
import { captureLoadSnapshot, diffLoadSnapshots } from '../src/comparison';
import { computeDynamicsSummary, computeTrainCargoLimits } from '../src/physics/dynamicsSummary';
import {
  brakingInCurve,
  curveLimit,
  downhillAuxBrakeHold,
  startability,
  stoppingDistance,
  uphillBalanceSpeed,
} from '../src/physics/road';
import { securingAnalysis } from '../src/physics/securing';
import { brakingLoads, rolloverThreshold } from '../src/physics/stability';
import { G, kgToN } from '../src/physics/units';
import { analyzeEkipage, analyzeHctCombination, trailerProfile } from '../src/trailerUnit';
import { LoadCapacityChart } from '../src/ui/components/LoadCapacityChart';
import { LoadComparisonCard } from '../src/ui/components/LoadComparisonCard';
import { DynamicsPanel } from '../src/ui/components/PhysicsPanels';
import { CMO123 } from '../src/vehicles/profiles/CMO123';
import { TYP_DRAGBIL_6X4 } from '../src/vehicles/profiles/TYP_DRAGBIL_6X4';
import { duplicateBuiltinTrailerAsCustom } from '../src/vehicles/trailerBuilder';

describe('v2.14.0 Del 1 — capacityProfile med dubbeldäck, termovägg & kopplingsgränser S/U', () => {
  it('CMO123 tom bil ger positiv kapacitetskurva, och dubbeldäck + termovägg drar ner tilläggskapaciteten', () => {
    const base = capacityProfile(CMO123, [], { roadClass: 'BK1', lifted: [], stepM: 0.25 });
    expect(base.baseAllowed).toBe(true);
    expect(base.points.length).toBeGreaterThan(20);
    expect(base.best).not.toBeNull();
    expect(base.best!.kg).toBeGreaterThan(10_000);

    const doubleDeck: DoubleDeckConfig = {
      enabled: true,
      deckHeight_m: 1.35,
      sections: [0, 1, 2, 3, 4, 5], // 6 * 34 kg = 204 kg
      maxSectionLoad_kg: 1800,
    };
    const thermoWall: ThermoWallConfig = {
      enabled: true,
      u_m: 3.5,
      frontZone: 'frozen',
      rearZone: 'chilled',
      lockedInRails: true,
      ratedCapacity_daN: 1200,
    };
    const withEquip = capacityProfile(CMO123, [], {
      roadClass: 'BK1',
      lifted: [],
      stepM: 0.25,
      doubleDeck,
      thermoWall,
    });
    expect(withEquip.baseAllowed).toBe(true);
    // 6 bomsektioner (204 kg) + termovägg (65 kg) = 269 kg egenvikt → toppkapaciteten sjunker
    expect(withEquip.best!.kg).toBeLessThan(base.best!.kg - 150);
  });

  it('skåplös dragbil (category === "tractor") returnerar tom kapacitetskurva utan undantag', () => {
    const res = capacityProfile(TYP_DRAGBIL_6X4, [], { roadClass: 'BK4', lifted: [] });
    expect(res.points).toEqual([]);
    expect(res.best).toBeNull();
  });

  it('box18 centralaxelsläp med couplingBounds begränsas av stödlast S både längst fram (max) och längst bak (min)', () => {
    const box18 = trailerProfile('box18');
    const withoutBounds = capacityProfile(box18, [], { roadClass: 'BK1', lifted: [], stepM: 0.25 });
    const withBounds = capacityProfile(box18, [], {
      roadClass: 'BK1',
      lifted: [],
      stepM: 0.25,
      couplingBounds: { minKg: 50, maxKg: 1000 },
    });

    expect(withBounds.baseAllowed).toBe(true);
    const frontPt = withBounds.points.find((p) => p.u >= 0.45 && p.u <= 0.6)!;
    const frontNoBounds = withoutBounds.points.find((p) => p.u >= 0.45 && p.u <= 0.6)!;
    expect(frontPt.limitedBy?.id).toBe('coupling.max');
    expect(frontPt.kg).toBeLessThan(frontNoBounds.kg);

    const rearPt = withBounds.points[withBounds.points.length - 1]!;
    expect(rearPt.limitedBy?.id).toBe('coupling.min');
    expect(rearPt.kg).toBeLessThan(3000);
  });

  it('B-dubbel L1 med bakre kingpinlast (extraLoads) och kingpin-gränser (U) sänker kvarvarande kapacitet', () => {
    const hct = analyzeHctCombination({
      tractor: TYP_DRAGBIL_6X4,
      tractorItems: [],
      presetId: 'bdouble32',
      unitItems: {
        L1: [],
        S2: [makePallet('EUR', 12000, 4.0, 0.8, 'Tung S2-last')],
      },
      roadClass: 'BK4',
      lifted: [],
      samples: 0,
    });
    const l1 = hct.units.find((u) => u.spec.id === 'L1')!;
    const rearIn = hct.cascade.units[0]!.receivedFromRear_kg;
    expect(rearIn).toBeGreaterThan(2000);
    const extraLoads = [{ id: '__rear_kingpin', forceN: kgToN(rearIn), x: l1.spec.hitchToRearCoupling_m!, y: 0, z: 1.22 }];

    const noRear = capacityProfile(l1.profile!, [], {
      roadClass: 'BK4',
      lifted: [],
      stepM: 0.5,
      couplingBounds: { minKg: 500, maxKg: 18000 },
    });
    const withRear = capacityProfile(l1.profile!, [], {
      roadClass: 'BK4',
      lifted: [],
      stepM: 0.5,
      extraLoads,
      couplingBounds: { minKg: 500, maxKg: 18000 },
    });
    expect(withRear.baseAllowed).toBe(true);
    expect(withRear.best!.kg).toBeLessThan(noRear.best!.kg - 1500);
  });
});

describe('v2.14.0 Del 2 — Hel-ekipage dynamik (64–74 t fordonståg) & dynamicsSummary.ts', () => {
  it('handräknat fysikorakel: startability, downhillAuxBrakeHold och uphillBalanceSpeed med trainMass_kg 74 t vs solo', () => {
    // Simulera TYP_DRAGBIL_6X4 med 14 000 kg kingpinlast (~23 700 kg på dragbilen, ~16 800 kg på drivboggin)
    const kingpinExtra = [{ id: '__kp', forceN: kgToN(14_000), x: 3.15, y: 0, z: 1.22 }];
    const opts = { roadClass: 'BK4' as const, lifted: [] as string[], extraLoads: kingpinExtra };
    const roadMu = 0.8; // torr asfalt
    const trainGross = 74_000;

    // 1. Backtagning: med trainMass_kg = 74 t blir driveShare ≈ 16800 / 74000 ≈ 0,227 → maxGradePct ≈ 17–21 %
    // jämfört med solo (~23,7 t) där driveShare ≈ 0,71 → > 50 %
    const sSolo = startability(TYP_DRAGBIL_6X4, [], opts, roadMu);
    const sTrain = startability(TYP_DRAGBIL_6X4, [], opts, roadMu, undefined, trainGross);
    expect(sSolo.maxGradePct).not.toBeNull();
    expect(sTrain.maxGradePct).not.toBeNull();
    expect(sSolo.maxGradePct!).toBeGreaterThan(40);
    expect(sTrain.maxGradePct!).toBeLessThan(sSolo.maxGradePct! * 0.45);
    expect(sTrain.maxGradePct!).toBeGreaterThan(12);
    expect(sTrain.driveShare).toBeLessThan(0.3);

    // 2. Motorbroms VEB+ (375 kW i 6 % nedförsbacke):
    // Handräknat 74 t: F_slope = 74000 * 9.80665 * (sin(atan(0.06)) - 0.0065*cos(atan(0.06))) ≈ 38 710 N
    // v_hold = 375 000 / 38 710 * 3.6 ≈ 34.9 km/h (vs ~109 km/h för 23,7 t solo!)
    const hSolo = downhillAuxBrakeHold(TYP_DRAGBIL_6X4, [], opts, 375, 6, roadMu);
    const hTrain = downhillAuxBrakeHold(TYP_DRAGBIL_6X4, [], opts, 375, 6, roadMu, undefined, trainGross);
    expect(hSolo?.speed_kmh).not.toBeNull();
    expect(hTrain?.speed_kmh).not.toBeNull();
    expect(hSolo!.speed_kmh!).toBeGreaterThan(90);
    expect(hTrain!.speed_kmh!).toBeGreaterThan(30);
    expect(hTrain!.speed_kmh!).toBeLessThan(40);

    // 3. Uppförsbacke 6 % med TYP_DRAGBIL_6X4 (405 kW, η ≈ 0.88 → ~356 kW på hjulen):
    // Handräknat 74 t: F_base = 74000 * 9.80665 * (sin θ + 0.0065 cos θ) ≈ 48 160 N → v ≈ 356 400 / 48 160 * 3.6 ≈ 26.6 km/h
    const uSolo = uphillBalanceSpeed(TYP_DRAGBIL_6X4, [], opts, 6, roadMu);
    const uTrain = uphillBalanceSpeed(TYP_DRAGBIL_6X4, [], opts, 6, roadMu, { trainMass_kg: trainGross });
    expect(uSolo).not.toBeNull();
    expect(uTrain).not.toBeNull();
    expect(uSolo!.speed_kmh).toBeGreaterThan(60);
    expect(uTrain!.speed_kmh).toBeGreaterThan(22);
    expect(uTrain!.speed_kmh).toBeLessThan(33);
  });

  it('computeDynamicsSummary på 74 t HCT A-dubbel räknar på tågbruttovikten och beräknar trainWear ESAL', () => {
    const s1Items = [
      makePallet('EUR', 14_000, 3.0, 0.8, 'S1 fram'),
      makePallet('EUR', 14_000, 8.5, 0.8, 'S1 bak'),
    ];
    const s2Items = [
      makePallet('EUR', 12_000, 3.5, 0.8, 'S2 fram'),
      makePallet('EUR', 12_000, 8.5, 0.8, 'S2 bak'),
    ];
    const hct = analyzeHctCombination({
      tractor: TYP_DRAGBIL_6X4,
      tractorItems: [],
      presetId: 'adouble34',
      unitItems: { S1: s1Items, S2: s2Items },
      roadClass: 'BK4',
      lifted: [],
      samples: 0,
    });
    const heavyOpts = {
      roadClass: 'BK4' as const,
      lifted: [] as string[],
      extraLoads: hct.tractorCouplingLoads,
    };
    const rollover = rolloverThreshold(TYP_DRAGBIL_6X4, [], heavyOpts);

    const soloDyn = computeDynamicsSummary({
      vehicle: TYP_DRAGBIL_6X4,
      items: [],
      heavyOpts: { roadClass: 'BK4', lifted: [] },
      rollover: rolloverThreshold(TYP_DRAGBIL_6X4, [], { roadClass: 'BK4', lifted: [] }),
      rollEst: null,
      roadMu: 0.8,
      dynRpm: null,
    });

    const hctDyn = computeDynamicsSummary({
      vehicle: TYP_DRAGBIL_6X4,
      items: [],
      heavyOpts,
      rollover,
      rollEst: null,
      roadMu: 0.8,
      dynRpm: null,
      hctAnalysis: hct,
      hctUnitItems: { S1: s1Items, S2: s2Items },
    });

    expect(hctDyn.trainContext.kind).toBe('hct');
    expect(hctDyn.trainContext.gross_kg).toBeGreaterThan(60_000);
    expect(hctDyn.trainContext.totalAxles).toBeGreaterThanOrEqual(11);
    expect(hctDyn.trainContext.couplingText).toContain('U =');
    expect(hctDyn.trainWear).not.toBeNull();
    expect(hctDyn.trainWear!.totalEsal).toBeGreaterThan(hctDyn.wear.totalEsal);
    expect(hctDyn.energy).not.toBeNull();
    expect(soloDyn.energy).not.toBeNull();
    expect(hctDyn.energy!.wheelEnergy_kWhPer10km).toBeGreaterThan(soloDyn.energy!.wheelEnergy_kWhPer10km * 1.4);
    expect(hctDyn.thermal[0]!.r.required_kW).toBeGreaterThan(soloDyn.thermal[0]!.r.required_kW * 2);
  });

  it('computeDynamicsSummary på CMO123 + eget anpassat släp med IBC visar aktivt släp överst, trainWear och släp-skvalp', () => {
    const customRes = duplicateBuiltinTrailerAsCustom('full32', 'SLX24A', []);
    expect(customRes.trailer).not.toBeNull();
    const customTr = customRes.trailer!;
    const ibcOnTrailer = makePallet('IBC', 650, 2.5, 0.8, 'IBC halvfull');
    const truckPallet = makePallet('EUR', 2500, 2.5, 0.8, 'Bilpall');

    const ekPack = analyzeEkipage({
      truck: CMO123,
      truckItems: [truckPallet],
      trailerId: 'full32',
      customTrailer: customTr,
      trailerItems: [ibcOnTrailer],
      roadClass: 'BK4',
      lifted: [],
      samples: 0,
    });
    const heavyOpts = {
      roadClass: 'BK4' as const,
      lifted: [] as string[],
      extraLoads: ekPack.ekipage.couplingExtraLoads,
    };
    const rollover = rolloverThreshold(CMO123, [truckPallet], heavyOpts);

    const dyn = computeDynamicsSummary({
      vehicle: CMO123,
      items: [truckPallet],
      heavyOpts,
      rollover,
      rollEst: null,
      roadMu: 0.8,
      dynRpm: null,
      ekipage: ekPack.ekipage,
      activeCustomTrailer: customTr,
      trailerItems: [ibcOnTrailer],
    });

    expect(dyn.trainContext.kind).toBe('ekipage');
    expect(dyn.trainContext.label).toContain('SLX24A');
    expect(dyn.trailers[0]!.isActiveAttached).toBe(true);
    expect(dyn.trailers[0]!.spec.short).toContain('SLX24A');
    expect(dyn.brakeCompat[0]!.isActiveAttached).toBe(true);
    expect(dyn.trainWear).not.toBeNull();
    expect(dyn.trainWear!.totalEsal).toBeGreaterThan(dyn.wear.totalEsal);
    // Skvalptanken ligger enbart på släpet men fångas upp i hel-ekipagets skvalpanalys
    expect(dyn.slosh.tankCount).toBeGreaterThanOrEqual(1);
  });

  it('computeTrainCargoLimits fångar osäkrat gods i S1 på skåplös dragbil + HCT', () => {
    const loosePallet = makePallet('EUR', 1200, 5.0, 0.9, 'Osäkrad pall i S1');
    const hct = analyzeHctCombination({
      tractor: TYP_DRAGBIL_6X4,
      tractorItems: [],
      presetId: 'adouble34',
      unitItems: { S1: [loosePallet], S2: [] },
      roadClass: 'BK4',
      lifted: [],
      samples: 0,
    });
    const s1 = hct.units.find((u) => u.spec.id === 'S1')!;
    const s1Sec = securingAnalysis([loosePallet], cargoSpaceOf(s1.profile!), {
      mu: 0.3,
      body: 'unknown',
      payload_kg: s1.profile!.weights.payloadMax_kg,
    });
    const s2 = hct.units.find((u) => u.spec.id === 'S2')!;
    const s2Sec = securingAnalysis([], cargoSpaceOf(s2.profile!), {
      mu: 0.3,
      body: 'unknown',
      payload_kg: s2.profile!.weights.payloadMax_kg,
    });

    const limits = computeTrainCargoLimits([
      { unitId: 'S1', unitLabel: 'S1', items: [loosePallet], securing: s1Sec, lashed: new Set() },
      { unitId: 'S2', unitLabel: 'S2', items: [], securing: s2Sec, lashed: new Set() },
    ]);

    expect(limits.cargoAy).not.toBeNull();
    expect(limits.cargoAy!.unitLabel).toBe('S1');
    expect(limits.cargoAx).not.toBeNull();
    expect(limits.cargoAx!.unitLabel).toBe('S1');
  });
});

describe('v2.14.0 Del 3 — Snabbjämförelse (src/comparison.ts)', () => {
  it('captureLoadSnapshot + diffLoadSnapshots beräknar exakta Δ per axel, bruttovikt, LDM och verdict på CMO123', () => {
    const sp = cargoSpaceOf(CMO123);
    const p1 = makePallet('EUR', 1000, 2.0, 0.8, 'Pall 1');
    const p2Front = makePallet('EUR', 1000, 0.5, 0.8, 'Pall 2 fram');

    const aRef = analyze(CMO123, [p1], { roadClass: 'BK1', lifted: [], samples: 0 });
    const uRef = deckUtilization([p1], sp, CMO123.weights.payloadMax_kg);
    const ref = captureLoadSnapshot({
      unitId: 'truck',
      unitLabel: 'Bil',
      vehicle: CMO123,
      analysis: aRef,
      utilization: uRef,
    });

    const aCur = analyze(CMO123, [p1, p2Front], { roadClass: 'BK1', lifted: [], samples: 0 });
    const uCur = deckUtilization([p1, p2Front], sp, CMO123.weights.payloadMax_kg);
    const cur = captureLoadSnapshot({
      unitId: 'truck',
      unitLabel: 'Bil',
      vehicle: CMO123,
      analysis: aCur,
      utilization: uCur,
    });

    const diff = diffLoadSnapshots(ref, cur);
    expect(diff.deltaGross_kg).toBe(1000);
    const sumAxleDelta = diff.axles.reduce((s, x) => s + x.deltaKg, 0);
    expect(Math.abs(sumAxleDelta - 1000)).toBeLessThanOrEqual(3);
    expect(diff.deltaLdm).toBeGreaterThan(0);
    expect(diff.deltaMinMargin_kg).toBeLessThan(0);
    expect(diff.verdict).toBe('worsened');

    // Omvänd ordning (avlastning) ger improved
    const reverse = diffLoadSnapshots(cur, ref);
    expect(reverse.deltaGross_kg).toBe(-1000);
    expect(reverse.verdict).toBe('improved');
  });

  it('fångar kopplingslast S (ekipage) och U (HCT) samt tågbruttovikt', () => {
    const trPallet1 = makePallet('EUR', 1000, 1.0, 0.8, 'Fram på kärra');
    const trPallet2 = makePallet('EUR', 1000, 4.5, 0.8, 'Bak på kärra');

    const ek1 = analyzeEkipage({
      truck: CMO123,
      truckItems: [],
      trailerId: 'box18',
      trailerItems: [trPallet1],
      roadClass: 'BK1',
      lifted: [],
      samples: 0,
    });
    const ek2 = analyzeEkipage({
      truck: CMO123,
      truckItems: [],
      trailerId: 'box18',
      trailerItems: [trPallet2],
      roadClass: 'BK1',
      lifted: [],
      samples: 0,
    });

    const spTr = cargoSpaceOf(ek1.ekipage.trailerProfile);
    const s1 = captureLoadSnapshot({
      unitId: 'trailer',
      unitLabel: 'Släp',
      vehicle: ek1.ekipage.trailerProfile,
      analysis: ek1.ekipage.trailerAnalysis,
      utilization: deckUtilization([trPallet1], spTr, ek1.ekipage.trailerProfile.weights.payloadMax_kg),
      trainGross_kg: ek1.ekipage.combination.trainGross_kg,
      couplingSymbol: 'S',
      couplingLoad_kg: ek1.ekipage.couplingLoad_kg,
    });
    const s2 = captureLoadSnapshot({
      unitId: 'trailer',
      unitLabel: 'Släp',
      vehicle: ek2.ekipage.trailerProfile,
      analysis: ek2.ekipage.trailerAnalysis,
      utilization: deckUtilization([trPallet2], spTr, ek2.ekipage.trailerProfile.weights.payloadMax_kg),
      trainGross_kg: ek2.ekipage.combination.trainGross_kg,
      couplingSymbol: 'S',
      couplingLoad_kg: ek2.ekipage.couplingLoad_kg,
    });

    const diff = diffLoadSnapshots(s1, s2);
    expect(s1.couplingSymbol).toBe('S');
    expect(diff.deltaCoupling_kg).not.toBeNull();
    // Flytt bakåt på centralaxelkärra minskar stödlast S
    expect(diff.deltaCoupling_kg!).toBeLessThan(-100);
    expect(diff.deltaTrainGross_kg).toBe(0);
  });
});

describe('v2.14.0 SSR-röktest — LoadCapacityChart, LoadComparisonCard & DynamicsPanel', () => {
  it('renderar LoadCapacityChart i normalt, compact- och överlastläge', () => {
    const p = makePallet('EUR', 1200, 3.0, 0.8, 'Normal pall');
    const an = analyze(CMO123, [p], { roadClass: 'BK1', lifted: [], samples: 0 });
    const normalHtml = renderToStaticMarkup(
      createElement(LoadCapacityChart, {
        vehicle: CMO123,
        items: [p],
        options: { roadClass: 'BK1', lifted: [] },
        cargoCog: an.cargoCog,
      }),
    );
    expect(normalHtml).toContain('<svg');
    expect(normalHtml).toContain('Lastdiagram');
    expect(normalHtml).toContain('Visa kurva för tomt fordon');

    const compactHtml = renderToStaticMarkup(
      createElement(LoadCapacityChart, {
        compact: true,
        vehicle: CMO123,
        items: [p],
        options: { roadClass: 'BK1', lifted: [] },
        cargoCog: an.cargoCog,
      }),
    );
    expect(compactHtml).toContain('ps-cap-chart');
    expect(compactHtml).toContain('<svg');

    const heavyOver = makePallet('EUR', 25_000, 0.6, 0.8, 'Överlast');
    const overHtml = renderToStaticMarkup(
      createElement(LoadCapacityChart, {
        vehicle: CMO123,
        items: [heavyOver],
        options: { roadClass: 'BK1', lifted: [] },
      }),
    );
    expect(overHtml).toContain('ligger redan över/utanför gräns');
  });

  it('renderar LoadComparisonCard både före och efter sparat referensläge', () => {
    const sp = cargoSpaceOf(CMO123);
    const p1 = makePallet('EUR', 1000, 2.0, 0.8, 'Pall 1');
    const p2 = makePallet('EUR', 2500, 5.5, 0.8, 'Pall 2');
    const snap1 = captureLoadSnapshot({
      unitId: 'truck',
      unitLabel: 'Bil',
      vehicle: CMO123,
      analysis: analyze(CMO123, [p1], { roadClass: 'BK1', lifted: [], samples: 0 }),
      utilization: deckUtilization([p1], sp, CMO123.weights.payloadMax_kg),
    });
    const snap2 = captureLoadSnapshot({
      unitId: 'truck',
      unitLabel: 'Bil',
      vehicle: CMO123,
      analysis: analyze(CMO123, [p1, p2], { roadClass: 'BK1', lifted: [], samples: 0 }),
      utilization: deckUtilization([p1, p2], sp, CMO123.weights.payloadMax_kg),
    });

    const emptyHtml = renderToStaticMarkup(
      createElement(LoadComparisonCard, {
        reference: null,
        current: snap1,
        onCapture: () => {},
        onClear: () => {},
      }),
    );
    expect(emptyHtml).toContain('Spara referensläge');

    const activeHtml = renderToStaticMarkup(
      createElement(LoadComparisonCard, {
        reference: snap1,
        current: snap2,
        onCapture: () => {},
        onClear: () => {},
      }),
    );
    expect(activeHtml).toContain('Jämförelse mot referens');
    expect(activeHtml).toContain('Uppdatera');
    expect(activeHtml).toContain('Rensa');
    expect(activeHtml).toContain('A1');
  });

  it('renderar DynamicsPanel med HCT-fordonstågskontext och totalt tågviktsslitage', () => {
    const s1Items = [makePallet('EUR', 12_000, 4.0, 0.8, 'S1')];
    const hct = analyzeHctCombination({
      tractor: TYP_DRAGBIL_6X4,
      tractorItems: [],
      presetId: 'adouble34',
      unitItems: { S1: s1Items, S2: [] },
      roadClass: 'BK4',
      lifted: [],
      samples: 0,
    });
    const heavyOpts = { roadClass: 'BK4' as const, lifted: [] as string[], extraLoads: hct.tractorCouplingLoads };
    const rollover = rolloverThreshold(TYP_DRAGBIL_6X4, [], heavyOpts);
    const vehicleDyn = computeDynamicsSummary({
      vehicle: TYP_DRAGBIL_6X4,
      items: [],
      heavyOpts,
      rollover,
      rollEst: null,
      roadMu: 0.8,
      dynRpm: null,
      hctAnalysis: hct,
      hctUnitItems: { S1: s1Items, S2: [] },
    });

    const html = renderToStaticMarkup(
      createElement(DynamicsPanel, {
        analysis: hct.tractorAnalysis,
        rollover,
        braking: [0.3, 0.5, 0.8].map((gf) => ({ decel: gf * G, analysis: brakingLoads(TYP_DRAGBIL_6X4, [], heavyOpts, gf * G) })),
        road: 'dry',
        onRoad: () => {},
        traction: vehicleDyn.traction,
        curves: [25, 50, 100, 200].map((R) => curveLimit(R, { roadMu: 0.8, rolloverAy: 4.0, cargoAy: null })),
        stopping: [50, 80].map((s) => stoppingDistance(s, 0.8, undefined, 0)),
        slope: 0,
        onSlope: () => {},
        curveBraking: [{ speed: 70, radius: 100, r: brakingInCurve(70, 100, 0.8) }],
        combined: null,
        vehicleDyn,
        onDynAdj: () => {},
        cargoAy: { ay: 2.94, reason: 'slide', id: 'p1', unitLabel: 'S1' },
        cargoAx: { ax: 2.94, reason: 'slide', id: 'p1', unitLabel: 'S1' },
      }),
    );

    expect(html).toContain('Hela HCT-fordonståget');
    expect(html).toContain('Totalt vägslitage hela tåget');
    expect(html).toContain('(S1)');
  });
});
