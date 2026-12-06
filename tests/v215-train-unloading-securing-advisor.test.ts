import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { cargoSpaceOf, makePallet } from '../src/cargo/scenario';
import { lashingPlan } from '../src/physics/lashing';
import { securingAnalysis } from '../src/physics/securing';
import { compareSecuringOptions, type SecuringAdvisorSettings } from '../src/physics/securingAdvisor';
import { formatLoadReport } from '../src/report';
import { analyzeEkipage, analyzeHctCombination } from '../src/trailerUnit';
import { autoNumberTrainStopsFromRear, trainUnloadingPlan } from '../src/trainUnloading';
import { PrintLoadSheet } from '../src/ui/components/PrintLoadSheet';
import { SecuringPanel } from '../src/ui/components/SecuringPanel';
import { UnloadingPanel } from '../src/ui/components/UnloadingPanel';
import { CMO123 } from '../src/vehicles/profiles/CMO123';
import { TYP_DRAGBIL_6X4 } from '../src/vehicles/profiles/TYP_DRAGBIL_6X4';

describe('v2.15.0 Del 1 — Kopplat hel-ekipage lossningsförlopp (src/trainUnloading.ts)', () => {
  it('CMO123 + box18: lossning bak på släpkärran ökar stödlast S in på dragbilen; lossning fram ger negativ S och ordningstips', () => {
    const truckP = makePallet('EUR', 1500, 3.0, 0.8, 'Bilpall');
    const trFront = { ...makePallet('EUR', 3000, 0.5, 0.8, 'Kärra fram'), stop: 2 };
    const trRear = { ...makePallet('EUR', 3000, 6.0, 0.8, 'Kärra bak'), stop: 1 };

    // Fall A: Bakre delen lossas först (stopp 1 bak, stopp 2 fram) → stödlast S stiger efter stopp 1
    const planGood = trainUnloadingPlan({
      kind: 'ekipage',
      truck: CMO123,
      truckItems: [truckP],
      trailerId: 'box18',
      trailerItems: [trFront, trRear],
      roadClass: 'BK1',
      lifted: [],
    });
    expect(planGood).not.toBeNull();
    expect(planGood!.steps).toHaveLength(3); // Avgång, Efter stopp 1, Efter stopp 2
    const dep = planGood!.steps[0]!;
    const after1 = planGood!.steps[1]!;
    expect(dep.couplingSymbol).toBe('S');
    expect(after1.couplingLoad_kg!).toBeGreaterThan(dep.couplingLoad_kg! + 300);
    // Oberoende kontroll mot analyzeEkipage med kvarvarande gods
    const indep = analyzeEkipage({
      truck: CMO123,
      truckItems: [truckP],
      trailerId: 'box18',
      trailerItems: [trFront],
      roadClass: 'BK1',
      lifted: [],
      samples: 0,
    });
    expect(Math.abs(after1.couplingLoad_kg! - indep.ekipage.couplingLoad_kg)).toBeLessThan(1);
    expect(after1.negativeCoupling).toBe(false);

    // Fall B: Främre delen lossas först (stopp 1 fram, stopp 2 bak) → negativ stödlast S < 0 & orderHints!
    const trFrontFirst = { ...trFront, stop: 1 };
    const trRearSecond = { ...trRear, stop: 2 };
    const planBad = trainUnloadingPlan({
      kind: 'ekipage',
      truck: CMO123,
      truckItems: [truckP],
      trailerId: 'box18',
      trailerItems: [trFrontFirst, trRearSecond],
      roadClass: 'BK1',
      lifted: [],
    });
    expect(planBad).not.toBeNull();
    const badAfter1 = planBad!.steps[1]!;
    expect(badAfter1.couplingLoad_kg!).toBeLessThan(0);
    expect(badAfter1.negativeCoupling).toBe(true);
    expect(planBad!.problems.some((p) => p.category === 'coupling')).toBe(true);
    expect(planBad!.orderHints.length).toBeGreaterThan(0);
  });

  it('TYP_DRAGBIL_6X4 + adouble34 (34,5 m HCT): lossning av S1 före fullastad S2 sänker U och drivaxelandelen jämfört med S2 först', () => {
    const s1Heavy = [
      { ...makePallet('EUR', 12_000, 2.5, 0.8, 'S1 fram'), stop: 1 },
      { ...makePallet('EUR', 10_000, 7.0, 0.8, 'S1 bak'), stop: 1 },
    ];
    const s2Heavy = [
      { ...makePallet('EUR', 12_000, 3.0, 0.8, 'S2 fram'), stop: 2 },
      { ...makePallet('EUR', 12_000, 8.0, 0.8, 'S2 bak'), stop: 2 },
    ];

    const planFrontFirst = trainUnloadingPlan({
      kind: 'hct',
      tractor: TYP_DRAGBIL_6X4,
      tractorItems: [],
      presetId: 'adouble34',
      unitItems: { S1: s1Heavy, S2: s2Heavy },
      roadClass: 'BK4',
      lifted: [],
    });
    expect(planFrontFirst).not.toBeNull();
    const afterS1 = planFrontFirst!.steps[1]!;
    expect(afterS1.couplingSymbol).toBe('U');
    expect(afterS1.driveShareOfTrain).toBeLessThan(0.2);

    // Omvänd ordning: S2 lossas på stopp 1, S1 på stopp 2 → betydligt högre drivaxelandel och U kvar
    const planRearFirst = trainUnloadingPlan({
      kind: 'hct',
      tractor: TYP_DRAGBIL_6X4,
      tractorItems: [],
      presetId: 'adouble34',
      unitItems: {
        S1: s1Heavy.map((i) => ({ ...i, stop: 2 })),
        S2: s2Heavy.map((i) => ({ ...i, stop: 1 })),
      },
      roadClass: 'BK4',
      lifted: [],
    });
    const afterS2 = planRearFirst!.steps[1]!;
    expect(afterS2.driveShareOfTrain).toBeGreaterThan(afterS1.driveShareOfTrain + 0.1);
    expect(afterS2.couplingLoad_kg!).toBeGreaterThan(afterS1.couplingLoad_kg! + 4000);
  });

  it('TYP_DRAGBIL_6X4 + bdouble32 (B-dubbel): lossning av S2 minskar bakre kingpinlast på L1 och uppdaterar tåget exakt', () => {
    const l1Item = { ...makePallet('EUR', 8000, 3.0, 0.8, 'L1 gods'), stop: 2 };
    const s2Item = { ...makePallet('EUR', 14_000, 2.5, 0.8, 'S2 gods'), stop: 1 };

    const plan = trainUnloadingPlan({
      kind: 'hct',
      tractor: TYP_DRAGBIL_6X4,
      tractorItems: [],
      presetId: 'bdouble32',
      unitItems: { L1: [l1Item], S2: [s2Item] },
      roadClass: 'BK4',
      lifted: [],
    });
    expect(plan).not.toBeNull();
    expect(plan!.steps).toHaveLength(3);
    const dep = plan!.steps[0]!;
    const afterS2 = plan!.steps[1]!;
    expect(afterS2.trainGross_kg).toBeLessThan(dep.trainGross_kg - 13_000);
    // L1 bär inte längre S2:s kingpinlast efter stopp 1 → L1:s bruttovikt sjunker kraftigt
    const l1Dep = dep.unitStatuses.find((u) => u.unitId === 'L1')!;
    const l1After = afterS2.unitStatuses.find((u) => u.unitId === 'L1')!;
    expect(l1After.gross_kg).toBeLessThan(l1Dep.gross_kg - 3000);
  });

  it('autoNumberTrainStopsFromRear numrerar bakre enheten först och därefter främre enheten i följd', () => {
    const s2 = [makePallet('EUR', 800, 1.0, 0.8, 'S2 fram'), makePallet('EUR', 800, 4.0, 0.8, 'S2 bak')];
    const s1 = [makePallet('EUR', 800, 1.0, 0.8, 'S1 fram'), makePallet('EUR', 800, 4.0, 0.8, 'S1 bak')];
    const res = autoNumberTrainStopsFromRear([
      { unitId: 'S2', items: s2 },
      { unitId: 'S1', items: s1 },
    ]);
    expect(res.S2!.find((i) => i.name === 'S2 bak')!.stop).toBe(1);
    expect(res.S2!.find((i) => i.name === 'S2 fram')!.stop).toBe(2);
    expect(res.S1!.find((i) => i.name === 'S1 bak')!.stop).toBe(3);
    expect(res.S1!.find((i) => i.name === 'S1 fram')!.stop).toBe(4);
  });
});

describe('v2.15.0 Del 2 — Lastsäkrings-jämförare (src/physics/securingAdvisor.ts)', () => {
  const space = cargoSpaceOf(CMO123);
  const baseSettings: SecuringAdvisorSettings = {
    frictionId: 'none', // μ = 0,20
    body: 'unknown',
    stf: 250,
    topLc: null,
    deformable: false,
    bar: false,
    barCount: 2,
    barLc: null,
    loop: false,
    loopLc: 2000,
    direct: false,
    directLc: 2000,
    anchorLc: null,
  };

  it('beräknar exakt bandbesparing för gummimatta, grimma, diagonalsurrning och STF 500 mot lashingPlan', () => {
    // 2 fristående pallar mitt på flaket (ej förstängda framåt/bakåt/sidled)
    const items = [
      makePallet('EUR', 1200, 2.5, 0.8, 'Pall A'),
      makePallet('EUR', 1200, 4.5, 0.8, 'Pall B'),
    ];
    const baseSec = securingAnalysis(items, space, { mu: 0.2, body: 'unknown', payload_kg: CMO123.weights.payloadMax_kg });
    const basePlan = lashingPlan(items, space, baseSec, { stf_daN: 250 });
    expect(basePlan.total).toBeGreaterThan(4);

    const opts = compareSecuringOptions({
      items,
      space,
      settings: baseSettings,
      payload_kg: CMO123.weights.payloadMax_kg,
    });
    expect(opts.length).toBeGreaterThanOrEqual(3);

    // Kontrollera att varje förslag matchar ett direkt anrop till lashingPlan (handräknad exakt paritet)
    const rubber = opts.find((o) => o.id === 'rubber');
    expect(rubber).toBeDefined();
    expect(rubber!.needsCertificate).toBe(true);
    expect(rubber!.deltaBands).toBeLessThan(0);
    const rubberSec = securingAnalysis(items, space, { mu: 0.6, body: 'unknown', payload_kg: CMO123.weights.payloadMax_kg });
    const rubberPlan = lashingPlan(items, space, rubberSec, { stf_daN: 250 });
    expect(rubber!.bands).toBe(rubberPlan.total);

    const stf500 = opts.find((o) => o.id === 'stf500');
    expect(stf500).toBeDefined();
    expect(stf500!.needsCertificate).toBe(false);
    const stf500Plan = lashingPlan(items, space, baseSec, { stf_daN: 500 });
    expect(stf500!.bands).toBe(stf500Plan.total);
  });

  it('returnerar tom lista när allt gods redan är helt förstängt (0 band)', () => {
    // 3 pallar tätt mot framstammen och sidoväggarna, enda glappet bakåt täckt av spärrbalk
    const p1 = makePallet('EUR', 600, 0, 0.0, 'Vänster');
    const p2 = makePallet('EUR', 600, 0, 0.83, 'Mitt');
    const p3 = makePallet('EUR', 600, 0, 1.66, 'Höger');
    const opts = compareSecuringOptions({
      items: [p1, p2, p3],
      space,
      settings: { ...baseSettings, bar: true, barCount: 2 },
      payload_kg: CMO123.weights.payloadMax_kg,
    });
    expect(opts).toEqual([]);
  });
});

describe('v2.15.0 Del 3 — Rapport & SSR-röktest (UnloadingPanel, SecuringPanel, PrintLoadSheet)', () => {
  it('UnloadingPanel renderar hel-ekipage lossningstabell med U, Drivandel och ordningstips', () => {
    const s1 = [{ ...makePallet('EUR', 12_000, 3.0, 0.8, 'S1'), stop: 1 }];
    const s2 = [{ ...makePallet('EUR', 12_000, 3.0, 0.8, 'S2'), stop: 2 }];
    const trainPlan = trainUnloadingPlan({
      kind: 'hct',
      tractor: TYP_DRAGBIL_6X4,
      tractorItems: [],
      presetId: 'adouble34',
      unitItems: { S1: s1, S2: s2 },
      roadClass: 'BK4',
      lifted: [],
    });
    const html = renderToStaticMarkup(
      createElement(UnloadingPanel, {
        vehicle: TYP_DRAGBIL_6X4,
        plan: null,
        trainPlan,
        onAutoStops: () => {},
        onAutoStopsAll: () => {},
      }),
    );
    expect(html).toContain('Hela HCT-fordonståget');
    expect(html).toContain('Kingpin U');
    expect(html).toContain('Drivandel');
    expect(html).toContain('Efter stopp 1');
  });

  it('SecuringPanel visar hel-ekipage bandöversikt och jämförelsetabell (och döljer Använd i låst uppdragsläge)', () => {
    const sp = cargoSpaceOf(CMO123);
    const items = [makePallet('EUR', 1200, 2.5, 0.8, 'Pall A')];
    const sec = securingAnalysis(items, sp, { mu: 0.2, body: 'unknown', payload_kg: CMO123.weights.payloadMax_kg });
    const plan = lashingPlan(items, sp, sec, { stf_daN: 250 });
    const settings = {
      frictionId: 'none',
      body: 'unknown' as const,
      stf: 250,
      deformable: false,
      lashOn: false,
      bar: false,
      barCount: 2,
      barLc: null,
      loop: false,
      loopLc: 2000,
    };

    const freeHtml = renderToStaticMarkup(
      createElement(SecuringPanel, {
        result: sec,
        plan,
        settings,
        onSettings: () => {},
        show3d: false,
        onShow3d: () => {},
        onBrakeTest: () => {},
        onCurveTest: () => {},
        busy: false,
        payload: CMO123.weights.payloadMax_kg,
        items,
        space: sp,
        trainSecuringUnits: [
          { unitId: 'truck', label: 'CMO123', items, securing: sec, lashing: plan },
          { unitId: 'trailer', label: 'Släp', items, securing: sec, lashing: plan },
        ],
      }),
    );
    expect(freeHtml).toContain('Hela fordonståget');
    expect(freeHtml).toContain('Så kan du minska antalet band');
    expect(freeHtml).toContain('Använd');

    const lockedHtml = renderToStaticMarkup(
      createElement(SecuringPanel, {
        result: sec,
        plan,
        settings,
        onSettings: () => {},
        show3d: false,
        onShow3d: () => {},
        onBrakeTest: () => {},
        onCurveTest: () => {},
        busy: false,
        payload: CMO123.weights.payloadMax_kg,
        items,
        space: sp,
        locked: 'Uppdragets förutsättningar låsta.',
      }),
    );
    expect(lockedHtml).not.toContain('Så kan du minska antalet band');
  });

  it('PrintLoadSheet & formatLoadReport inkluderar hel-ekipage lossning i avsnitt 4/sektion 2 samt .ps-cap-chart för släp och HCT S1/S2', () => {
    const trItems = [{ ...makePallet('EUR', 1500, 2.0, 0.8, 'Släppall'), stop: 1 }];
    const ekPack = analyzeEkipage({
      truck: CMO123,
      truckItems: [],
      trailerId: 'box18',
      trailerItems: trItems,
      roadClass: 'BK1',
      lifted: [],
      samples: 0,
    });
    const ekTrainUnload = trainUnloadingPlan({
      kind: 'ekipage',
      truck: CMO123,
      truckItems: [],
      trailerId: 'box18',
      trailerItems: trItems,
      roadClass: 'BK1',
      lifted: [],
    });
    const sec0 = securingAnalysis([], cargoSpaceOf(CMO123), { mu: 0.2, body: 'unknown', payload_kg: CMO123.weights.payloadMax_kg });
    const lash0 = lashingPlan([], cargoSpaceOf(CMO123), sec0, { stf_daN: 250 });

    const txt = formatLoadReport({
      version: '2.15.0',
      scenarioName: 'Ekipage-test',
      vehicle: CMO123,
      roadClass: 'BK1',
      lifted: [],
      items: [],
      analysis: ekPack.truckAnalysis,
      securing: sec0,
      lashing: lash0,
      stf_daN: 250,
      needsFrictionCertificate: false,
      unload: null,
      trainUnload: ekTrainUnload,
      ekipage: ekPack.ekipage,
      trailerItems: trItems,
    });
    expect(txt).toContain('2. LOSSNINGSFÖRLOPP – HELA FORDONSTÅGET');
    expect(txt).toContain('Efter stopp 1');

    const ekHtml = renderToStaticMarkup(
      createElement(PrintLoadSheet, {
        version: '2.15.0',
        scenarioName: 'Ekipage-test',
        vehicle: CMO123,
        roadClass: 'BK1',
        lifted: [],
        items: [],
        analysis: ekPack.truckAnalysis,
        securing: sec0,
        lashing: lash0,
        stf_daN: 250,
        needsFrictionCertificate: false,
        unload: null,
        trainUnload: ekTrainUnload,
        ekipage: ekPack.ekipage,
        trailerItems: trItems,
        onClose: () => {},
      }),
    );
    expect(ekHtml).toContain('4. Lossningsförlopp per stopp – hela fordonståget');
    expect(ekHtml).toContain('Lastdiagram släp');

    // HCT A-dubbel: .ps-cap-chart för både S1 och S2
    const s1Items = [{ ...makePallet('EUR', 4000, 3.0, 0.8, 'S1'), stop: 2 }];
    const s2Items = [{ ...makePallet('EUR', 4000, 3.0, 0.8, 'S2'), stop: 1 }];
    const hct = analyzeHctCombination({
      tractor: TYP_DRAGBIL_6X4,
      tractorItems: [],
      presetId: 'adouble34',
      unitItems: { S1: s1Items, S2: s2Items },
      roadClass: 'BK4',
      lifted: [],
      samples: 0,
    });
    const hctUnload = trainUnloadingPlan({
      kind: 'hct',
      tractor: TYP_DRAGBIL_6X4,
      tractorItems: [],
      presetId: 'adouble34',
      unitItems: { S1: s1Items, S2: s2Items },
      roadClass: 'BK4',
      lifted: [],
    });
    const hctHtml = renderToStaticMarkup(
      createElement(PrintLoadSheet, {
        version: '2.15.0',
        scenarioName: 'HCT-test',
        vehicle: TYP_DRAGBIL_6X4,
        roadClass: 'BK4',
        lifted: [],
        items: [],
        analysis: hct.tractorAnalysis,
        securing: sec0,
        lashing: lash0,
        stf_daN: 250,
        needsFrictionCertificate: false,
        unload: null,
        trainUnload: hctUnload,
        hctAnalysis: hct,
        hctUnitItems: { S1: s1Items, S2: s2Items },
        onClose: () => {},
      }),
    );
    expect(hctHtml).toContain('4. Lossningsförlopp per stopp – hela fordonståget');
    expect(hctHtml).toContain('Lastdiagram S1');
    expect(hctHtml).toContain('Lastdiagram S2');
    expect((hctHtml.match(/ps-cap-chart/g) ?? []).length).toBe(2);
  });
});
