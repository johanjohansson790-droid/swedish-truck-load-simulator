/**
 * Regressionstester för v2.3.1 – samtliga funktionella rättelser från helhetsgranskningen
 * i docs/GRANSKNING.md (punkterna 1, 2, 3, 6, 7, 8, 9, 10, 11, 18 och 19).
 */
import { describe, expect, it } from 'vitest';
import { analyze } from '../src/analysis';
import { makePallet, sanitizeScenario } from '../src/cargo/scenario';
import { MISSIONS, missionHctUnitItems, missionState } from '../src/game/missions';
import { buildRouteReport, evaluateRouteInspection, initRouteRunState } from '../src/game/route';
import { mergeWeighings, overloadFee, weigh } from '../src/game/weighing';
import { evaluateCombination, trailerGrossTableLimit } from '../src/regulations/combination';
import { areLegalRulesVerified, evaluate } from '../src/regulations/evaluate';
import { analyzeEkipage, analyzeHctCombination, trailerProfile, weighEkipage, weighHctCombination } from '../src/trailerUnit';
import { unloadingPlan } from '../src/unloading';
import { CMO123 } from '../src/vehicles/profiles/CMO123';
import { EAO533 } from '../src/vehicles/profiles/EAO533';
import { TYP_DRAGBIL_6X4 } from '../src/vehicles/profiles/TYP_DRAGBIL_6X4';
import { BUILTIN_PROFILES, filterStorableVehicles, resolveStoredVehicles } from '../src/vehicles/registry';
import type { VehicleProfile } from '../src/vehicles/types';

const mission = (id: string) => MISSIONS.find((m) => m.id === id)!;

describe('v2.3.1 Granskningspunkt 1: Uppdrag godkänner aldrig obestämd (indeterminate) laglighet eller HCT', () => {
  it('m28 underkänner HCT-målet utan uttryckliga uppdragspremisser men godkänner när premisser + laglig last uppfylls', () => {
    const m28 = mission('m28');
    expect(m28.hctPremises).toBeTruthy();
    const unitItems = missionHctUnitItems(m28);
    const loadedUnitItems = {
      S1: (unitItems.S1 ?? []).map((it, k) => ({ ...it, loaded: true, u: 2.0 + Math.floor(k / 3) * 1.2, v: 0.05 + (k % 3) * 0.8 })),
      S2: (unitItems.S2 ?? []).map((it, k) => ({ ...it, loaded: true, u: 2.0 + Math.floor(k / 3) * 1.2, v: 0.05 + (k % 3) * 0.8 })),
    };

    // Utan uppdragspremisser: ESC/EBS okända → hct.status === 'indeterminate' → HCT-målet får ALDRIG vara done!
    const hctNoPrem = analyzeHctCombination({
      tractor: TYP_DRAGBIL_6X4,
      tractorItems: [],
      presetId: m28.hctPresetId!,
      unitItems: loadedUnitItems,
      roadClass: m28.roadClass,
      routeAllowance: 'hct_345m',
      lifted: [],
      samples: 0,
      equipmentPremises: null,
    });
    expect(hctNoPrem.hct.status).toBe('indeterminate');
    const stNoPrem = missionState(
      m28,
      TYP_DRAGBIL_6X4,
      [],
      hctNoPrem.tractorAnalysis,
      unloadingPlan(TYP_DRAGBIL_6X4, [], { roadClass: m28.roadClass, lifted: [] }),
      [],
      null,
      undefined,
      hctNoPrem,
      loadedUnitItems,
    );
    expect(stNoPrem.objectives.find((o) => o.id === 'hctLegal')?.done).toBe(false);
    expect(stNoPrem.passed).toBe(false);

    // Med m28:s uttryckliga spelpremisser: HCT-målet blir fastställt godkänt
    const hctWithPrem = analyzeHctCombination({
      tractor: TYP_DRAGBIL_6X4,
      tractorItems: [],
      presetId: m28.hctPresetId!,
      unitItems: loadedUnitItems,
      roadClass: m28.roadClass,
      routeAllowance: 'hct_345m',
      lifted: [],
      samples: 0,
      equipmentPremises: m28.hctPremises!,
    });
    expect(['ok', 'near']).toContain(hctWithPrem.hct.status);
    const stWithPrem = missionState(
      m28,
      TYP_DRAGBIL_6X4,
      [],
      hctWithPrem.tractorAnalysis,
      unloadingPlan(TYP_DRAGBIL_6X4, [], { roadClass: m28.roadClass, lifted: [] }),
      [],
      null,
      undefined,
      hctWithPrem,
      loadedUnitItems,
    );
    expect(stWithPrem.objectives.find((o) => o.id === 'hctLegal')?.done).toBe(true);
    expect(stWithPrem.passed).toBe(true);
  });

  it('bil + släp-uppdrag godkänner aldrig combination.legal === indeterminate', () => {
    const m23 = mission('m23');
    const truckItems = [makePallet('EUR', 500, 0, 0.8, 'P1')];
    const trailerItems = [makePallet('EUR', 500, 2.0, 0.8, 'S1')];
    const { truckAnalysis, ekipage } = analyzeEkipage({
      truck: CMO123,
      truckItems,
      trailerId: m23.trailerId!,
      trailerItems,
      roadClass: m23.roadClass,
      lifted: [],
      samples: 0,
    });
    const indetEkipage = {
      ...ekipage,
      combination: { ...ekipage.combination, legal: 'indeterminate' as const },
    };
    const st = missionState(
      m23,
      CMO123,
      truckItems,
      truckAnalysis,
      unloadingPlan(CMO123, truckItems, { roadClass: m23.roadClass, lifted: [] }),
      [],
      indetEkipage,
      trailerItems,
    );
    expect(st.objectives.find((o) => o.id === 'trailerLegal')?.done).toBe(false);
    expect(st.passed).toBe(false);
  });
});

describe('v2.3.1 Granskningspunkt 2: Polisens kontroll respekterar spelarens säkring och godkänner aldrig indeterminate', () => {
  it('standardläget antar försiktigt μ 0,2 & okänd kaross (aldrig sågat trä 0,45 / XL) och returnerar ej passed', () => {
    const p1 = makePallet('EUR', 800, 0, 0.825, 'P1');
    const resDefault = evaluateRouteInspection({
      vehicle: CMO123,
      remainingTruckItems: [p1],
      roadClass: 'BK1',
      lifted: [],
    });
    expect(resDefault.passed).toBe(false);
    expect(resDefault.verdict).not.toBe('passed');

    // Med spelarens aktiva inställningar (EN 12642 kod L + surrning monterad) blir samma last godkänd
    const resSecured = evaluateRouteInspection({
      vehicle: CMO123,
      remainingTruckItems: [p1],
      roadClass: 'BK1',
      lifted: [],
      securing: {
        frictionId: 'none',
        body: 'L',
        lashOn: true,
        stf_daN: 500,
      },
    });
    expect(resSecured.passed).toBe(true);
    expect(resSecured.verdict).toBe('passed');
    expect(resSecured.securingStatus).toBe('ok');

    // Överbelastad surrningspunkt i golvet (TSFS 2017:25 15 §) ska underkännas
    const resWeakAnchor = evaluateRouteInspection({
      vehicle: CMO123,
      remainingTruckItems: [p1],
      roadClass: 'BK1',
      lifted: [],
      securing: {
        frictionId: 'none',
        body: 'L',
        lashOn: true,
        stf_daN: 500,
        anchorLc_daN: 100, // alldeles för svag golvögla (< 500 daN)
      },
    });
    expect(resWeakAnchor.passed).toBe(false);
    expect(resWeakAnchor.verdict).toBe('failed');
    expect(resWeakAnchor.securingStatus).toBe('over');
  });

  it('fritt HCT-läge med okänd ESC/EBS ger verdict indeterminate och ärlig rapporttext (aldrig "laglig hela vägen")', () => {
    const s1 = [makePallet('EUR', 800, 3.0, 0.8, 'S1-1')];
    const s2 = [makePallet('EUR', 800, 3.0, 0.8, 'S2-1')];
    const resIndet = evaluateRouteInspection({
      vehicle: TYP_DRAGBIL_6X4,
      remainingTruckItems: [],
      roadClass: 'BK4',
      lifted: [],
      hct: {
        presetId: 'adouble34',
        unitItems: { S1: s1, S2: s2 },
        routeAllowance: 'hct_345m',
        equipmentPremises: null,
      },
    });
    expect(resIndet.hctStatus).toBe('indeterminate');
    expect(resIndet.verdict).toBe('indeterminate');
    expect(resIndet.passed).toBe(false);

    const run = initRouteRunState(false, 'diesel');
    run.distanceDriven_m = 3400;
    run.elapsed_s = 220;
    run.inspectionDone = true;
    run.inspectionResult = resIndet;
    const report = buildRouteReport(run, 1.6);
    expect(report.summary).toMatch(/kan inte fastställas/i);
    expect(report.summary).not.toMatch(/laglig hela vägen/i);

    // Med uttryckliga utrustningspremisser godkänns samma lagliga HCT-tåg
    const resPrem = evaluateRouteInspection({
      vehicle: TYP_DRAGBIL_6X4,
      remainingTruckItems: [],
      roadClass: 'BK4',
      lifted: [],
      hct: {
        presetId: 'adouble34',
        unitItems: { S1: s1, S2: s2 },
        routeAllowance: 'hct_345m',
        equipmentPremises: {
          hasEsc: true,
          hasEbs: true,
          isTemperatureControlled: true,
          couplingMeetsTsfs2019_127: true,
        },
      },
    });
    expect(['ok', 'near']).toContain(resPrem.hctStatus);
    expect(resPrem.verdict).toBe('passed');
    expect(resPrem.passed).toBe(true);
  });
});

describe('v2.3.1 Granskningspunkt 3: Kontrollvägningen för HCT väger dragbil med kingpinlast, dolly och påhängsvagnar', () => {
  it('m28/m30-ekipage med tom dragbil och 60 t på S1+S2 avslöjar överlasten i weighHctCombination (aldrig tom dragbil)', () => {
    const makeDeck = (perKg: number) =>
      Array.from({ length: 10 }, (_, i) => makePallet('EUR', perKg, 1.0 + i * 1.15, 0.8, `P-${i + 1}`));
    const res = weighHctCombination({
      tractor: TYP_DRAGBIL_6X4,
      tractorItems: [],
      presetId: 'adouble34',
      unitItems: { S1: makeDeck(3000), S2: makeDeck(3000) },
      roadClass: 'BK4',
      routeAllowance: 'hct_345m',
      lifted: [],
      seed: 42,
    })!;
    expect(res).not.toBeNull();
    // Hela tåget väger ~87,6 t (dragbil 9,4 + S1 7,6+30 + dolly 3,0 + S2 7,6+30), INTE bara ~9,4 t!
    expect(res.trainGrossKg).toBeGreaterThan(80_000);
    expect(res.weighing.gross.kg).toBe(res.trainGrossKg);
    // Dragbilens drivboggi (A2+A3) bär kingpinlasten U från S1 (> 14 t, långt över tom ~4,5 t)
    const a2 = res.tractorReadings.find((a) => a.id === 'A2')!.kg;
    const a3 = res.tractorReadings.find((a) => a.id === 'A3')!.kg;
    expect(a2 + a3).toBeGreaterThan(14_000);
    // Dolly- och semitraileraxlar ingår i vågsedeln (3 dragbil + 3 S1 + 2 dolly + 3 S2 = 11 axlar)
    expect(res.weighing.axles.length).toBe(11);
    expect(res.weighing.over.length).toBeGreaterThan(0);
    expect(res.weighing.fee.total).toBeGreaterThanOrEqual(32_800);
  });
});

describe('v2.3.1 Granskningspunkt 6 & 7: Överlastavgift för släpkärra (verkliga axlar) och bil + släp (en grundavgift + 4 §)', () => {
  it('punkt 6: dragöglan (K) räknas inte som axel i 3 §-avdraget för 2-axlig släpkärra (handräkning: 6 000 kr, inte 3 200 kr)', () => {
    const box18 = trailerProfile('box18');
    const ev = {
      legal: 'over' as const,
      technical: 'ok' as const,
      legalRulesVerified: true,
      summary: 'Test',
      checks: [
        {
          id: 'legal.gross.table',
          category: 'legal' as const,
          label: 'Släpkärrans bruttovikt på väg BK1',
          value: { nominal: 20_000, low: 20_000, high: 20_000 },
          limit: 18_000,
          status: 'over' as const,
          margin: -2_000,
          message: '',
        },
      ],
    };
    const fee = overloadFee(box18, ev, []);
    // Handräkning lag (1972:435) 3 § på 2 axlar (INTE 3 med dragöglan K!):
    //   2 000 / 2 = 1 000 kg/axel → −500 kg avdrag = 500 kg avgiftspliktig/axel → 5 × 400 = 2 000 kr/axel
    //   total = 2 000 (grundbelopp) + 2 × 2 000 = 6 000 kr
    expect(fee.grossBased).toBe(6_000);
    expect(fee.total).toBe(6_000);
    expect(fee.grossLines[0]!.label).toMatch(/av 2/);
  });

  it('punkt 7: mergeWeighings tar ut grundavgiften (2 000 kr) en enda gång enligt lag (1972:435) 2 § (10 000 kr, inte 12 000 kr)', () => {
    const wTruck = weigh(CMO123, [], { roadClass: 'BK1', lifted: [] }, 1)!;
    const wTrailer = weigh(trailerProfile('box18'), [], { roadClass: 'BK1', lifted: [] }, 2)!;
    expect(wTruck).not.toBeNull();
    expect(wTrailer).not.toBeNull();
    // Injicera exakt 2 000 kg överlast på en axel vardera (1 000 kg efter avdrag → 4 000 kr avgift per axel)
    wTruck.fee = {
      total: 6_000,
      axleBased: 6_000,
      grossBased: 0,
      basis: 'axle',
      axleLines: [{ label: 'Axel A1', overKg: 2_000, roundedKg: 2_000, deductionKg: 1_000, chargeableKg: 1_000, fee: 4_000 }],
      grossLines: [],
      unknown: [],
    };
    wTrailer.fee = {
      total: 6_000,
      axleBased: 6_000,
      grossBased: 0,
      basis: 'axle',
      axleLines: [{ label: 'Axel B1', overKg: 2_000, roundedKg: 2_000, deductionKg: 1_000, chargeableKg: 1_000, fee: 4_000 }],
      grossLines: [],
      unknown: [],
    };
    const merged = mergeWeighings(wTruck, wTrailer, {
      truckAxles: 3,
      trailerAxles: 2,
      trainOverKg: 0,
    });
    // Handräkning: 2 000 (en grundavgift) + 4 000 (A1) + 4 000 (B1) = 10 000 kr!
    expect(merged.fee.total).toBe(10_000);
    expect(merged.fee.axleBased).toBe(10_000);
  });

  it('punkt 7: weighEkipage prövar även 4 § fordonstågsvikt och ger en samlad avgift', () => {
    const truckItems = Array.from({ length: 12 }, (_, i) =>
      makePallet('EUR', 950, 0.2 + Math.floor(i / 2) * 1.15, 0.2 + (i % 2) * 1.1, `B-${i + 1}`),
    );
    const trailerItems = Array.from({ length: 16 }, (_, i) =>
      makePallet('EUR', 1500, 0.8 + Math.floor(i / 2) * 1.55, 0.2 + (i % 2) * 1.1, `S-${i + 1}`),
    );
    const res = weighEkipage({
      truck: CMO123,
      truckItems,
      trailerId: 'full38',
      trailerItems,
      roadClass: 'BK2',
      lifted: [],
      seed: 7,
    })!;
    expect(res).not.toBeNull();
    expect(res.trainGrossKg).toBeGreaterThan(51_400);
    expect(res.weighing.over.some((c) => c.id === 'comb.legal.gross' || /fordonståg|bruttovikt/i.test(c.label))).toBe(true);
    expect(res.weighing.fee.total).toBeGreaterThan(2_000);
  });
});

describe('v2.3.1 Granskningspunkt 8 & 9: BK1 släpvagnstabell (38 t vid 10 m) och släpkärrans bruttovikt exkl. stödlast S', () => {
  it('punkt 8: 10,0 m släp i BK1 har gräns 38 000 kg (inte 40 000 kg) i både evaluate och evaluateCombination', () => {
    expect(trailerGrossTableLimit('BK1', 10.0)).toBe(38_000);
    const full38 = trailerProfile('full38');
    const heavyItems = Array.from({ length: 12 }, (_, i) =>
      makePallet('EUR', 2500, 0.6 + Math.floor(i / 2) * 1.9, 0.2 + (i % 2) * 1.1, `T-${i + 1}`),
    );
    const { ekipage } = analyzeEkipage({
      truck: CMO123,
      truckItems: [],
      trailerId: 'full38',
      trailerItems: heavyItems,
      roadClass: 'BK1',
      lifted: [],
      samples: 0,
    });
    const evalCheck = ekipage.trailerAnalysis.evaluation!.checks.find((c) => c.id === 'legal.gross.table')!;
    const combCheck = ekipage.combination.checks.find((c) => c.id === 'comb.legal.trailerGross')!;
    expect(evalCheck.limit).toBe(38_000);
    expect(combCheck.limit).toBe(38_000);
    expect(full38.category).toBe('full_trailer');
  });

  it('punkt 9: släpkärrans juridiska bruttovikt på väg räknas exkl. stödlast S (lag 2001:559 2 §) i både evaluate och evaluateCombination', () => {
    const box18 = trailerProfile('box18');
    // Totalvikt 18 500 kg, stödlast S = +1 000 kg → hjulaxlar B1 + B2 = 17 500 kg ≤ 18 000 kg (BK1 tabell vid 1,36 m)
    const ev = evaluate({
      vehicle: box18,
      roadClass: 'BK1',
      lifted: [],
      axleLoads: {
        K: { nominal: 1_000, low: 1_000, high: 1_000 },
        T1: { nominal: 8_750, low: 8_750, high: 8_750 },
        T2: { nominal: 8_750, low: 8_750, high: 8_750 },
      },
      gross: { nominal: 18_500, low: 18_500, high: 18_500 },
      payload: { nominal: 12_500, low: 12_500, high: 12_500 },
      physicallyValid: true,
    });
    const grossTab = ev.checks.find((c) => c.id === 'legal.gross.table')!;
    expect(grossTab.value.nominal).toBe(17_500);
    expect(grossTab.limit).toBe(18_000);
    expect(grossTab.status).not.toBe('over');

    // Samma prövning via evaluateCombination
    const truckAn = analyze(CMO123, [], { roadClass: 'BK1', lifted: [], samples: 0 });
    const comb = evaluateCombination({
      vehicle: CMO123,
      roadClass: 'BK1',
      lifted: [],
      truckAxleLoads_kg: Object.fromEntries(truckAn.axles.map((a) => [a.id, a.load])),
      truckGross_kg: truckAn.gross.nominal,
      trailer: {
        kind: 'center_axle_trailer',
        gross_kg: 18_500,
        couplingAxleSpacing_m: 4.0,
        axlePositions_m: [0, 1.36],
        axleLoads_kg: [8_750, 8_750],
        frontGroupKind: 'bogie',
        verticalLoad_kg: 1_000,
      },
    });
    const combTrGross = comb.checks.find((c) => c.id === 'comb.legal.trailerGross')!;
    expect(combTrGross.value).toBe(17_500);
    expect(combTrGross.limit).toBe(18_000);
    expect(combTrGross.status).not.toBe('over');
  });
});

describe('v2.3.1 Granskningspunkt 10 & 11: Sanering av skadade scenarier & ofrysta inbyggda fordonsprofiler', () => {
  it('punkt 10: sanitizeScenario hanterar okänt hctPresetId, ogiltiga kollin och okänt vehicleId utan krasch', () => {
    const res = sanitizeScenario(
      {
        schemaVersion: 1,
        id: 'corrupt-1',
        name: 'Korrupt',
        vehicleId: 'FINNS_INTE',
        roadClass: 'BK99',
        liftedAxles: ['A3', 123],
        hctPresetId: 'borttaget_hct_forval',
        items: [makePallet('EUR', 500, 0, 0.8, 'OK-1'), { id: 'trasig', mass: NaN }, null],
      },
      { validVehicleIds: BUILTIN_PROFILES.map((v) => v.id), fallbackVehicleId: 'CMO123' },
    );
    expect(res.scenario).not.toBeNull();
    expect(res.scenario!.vehicleId).toBe('CMO123');
    expect(res.scenario!.roadClass).toBe('BK1');
    expect(res.scenario!.hctPresetId).toBeNull();
    expect(res.scenario!.items.length).toBe(1);
    expect(res.warnings.length).toBeGreaterThanOrEqual(3);

    // Helt fel schemaVersion avvisas rent
    expect(sanitizeScenario({ schemaVersion: 99, items: [] }, { validVehicleIds: ['CMO123'] }).scenario).toBeNull();
  });

  it('punkt 11: oförändrade inbyggda profiler sparas inte och gamla oförändrade kopior fryser aldrig framtida rättelser', () => {
    // 1. Oförändrade inbyggda profiler filtreras bort vid sparning
    expect(filterStorableVehicles(BUILTIN_PROFILES, BUILTIN_PROFILES)).toEqual([]);

    // 2. Användarändrad inbyggd profil sparas medan oförändrad filtreras bort
    const editedCmo: VehicleProfile = structuredClone(CMO123);
    editedCmo.axles[0]!.tare_kg = 6_150;
    editedCmo.provenance['axles.A1.tare_kg'] = { status: 'measured', source: 'Egen vägning' };
    const storable = filterStorableVehicles([editedCmo, EAO533], BUILTIN_PROFILES);
    expect(storable.map((v) => v.id)).toEqual(['CMO123']);

    // 3. En gammal sparad kopia av CMO123 med SAMMA revision men utan användarändringar får INTE skugga en uppdaterad inbyggd profil
    const staleStored = structuredClone(CMO123);
    staleStored.weights.grossTechnical_kg = 25_000;
    const updatedBuiltins = BUILTIN_PROFILES.map((v) => (v.id === 'CMO123' ? structuredClone(CMO123) : v));
    const resolved = resolveStoredVehicles([staleStored], updatedBuiltins);
    const cmoOut = resolved.vehicles.find((v) => v.id === 'CMO123')!;
    expect(cmoOut.weights.grossTechnical_kg).toBe(CMO123.weights.grossTechnical_kg);
    expect(resolved.shouldRewriteStorage).toBe(true);
  });
});

describe('v2.3.1 Granskningspunkt 18 & 19: areLegalRulesVerified och alternativt bränsle (Bilaga 1/2)', () => {
  it('punkt 18: areLegalRulesVerified blir false om någon juridisk kontroll saknar källa', () => {
    const baseEv = analyze(CMO123, [], { roadClass: 'BK1', lifted: [], samples: 0 }).evaluation!;
    expect(baseEv.legalRulesVerified).toBe(true);
    expect(areLegalRulesVerified(baseEv.checks)).toBe(true);

    const firstLegalIdx = baseEv.checks.findIndex((c) => c.category === 'legal');
    expect(firstLegalIdx).toBeGreaterThanOrEqual(0);
    const missingSrcChecks = baseEv.checks.map((c, idx) => (idx === firstLegalIdx ? { ...c, source: undefined } : c));
    expect(areLegalRulesVerified(missingSrcChecks)).toBe(false);
  });

  it('punkt 19: alternativt bränsle (+1 t) och utsläppsfri drift (+2 t) gäller för bilaga 1 a/c och bilaga 2 a men höjer inte bilaga 1 d (28 t)', () => {
    const make2Axle = (extra: number | null, zeroEmission: boolean): VehicleProfile => {
      const v: VehicleProfile = structuredClone(CMO123);
      v.axles = [v.axles[0]!, v.axles[1]!];
      v.groups = [v.groups[0], { ...v.groups[1], axleIds: ['A2'] }];
      v.powertrain = { ...v.powertrain!, alternativeFuelExtra_kg: extra, zeroEmission };
      return v;
    };

    const evalCap = (v: VehicleProfile, roadClass: 'BK1' | 'BK2', gross: number) =>
      evaluate({
        vehicle: v,
        roadClass,
        lifted: [],
        axleLoads: Object.fromEntries(
          v.axles.map((a) => [a.id, { nominal: gross / v.axles.length, low: gross / v.axles.length, high: gross / v.axles.length }]),
        ),
        gross: { nominal: gross, low: gross, high: gross },
        payload: { nominal: 6_000, low: 6_000, high: 6_000 },
        physicallyValid: true,
      }).checks.find((c) => c.id === 'legal.gross.axlecount')!;

    // 2-axlig BK1 & BK2: 18 t + min(extra, 1 t) alt. bränsle; + min(extra, 2 t) utsläppsfri
    expect(evalCap(make2Axle(1_500, false), 'BK1', 18_500).limit).toBe(19_000);
    expect(evalCap(make2Axle(1_500, false), 'BK2', 18_500).limit).toBe(19_000);
    expect(evalCap(make2Axle(650, false), 'BK1', 18_500).limit).toBe(18_650);
    expect(evalCap(make2Axle(2_400, true), 'BK1', 19_500).limit).toBe(20_000);
    expect(evalCap(make2Axle(2_400, true), 'BK2', 19_500).limit).toBe(20_000);

    // 3-axlig BK1 utan luftfjädring/villkor (bilaga 1 c = 25 t → 26 t alt. bränsle / 27 t utsläppsfri)
    const noAir3: VehicleProfile = structuredClone(CMO123);
    noAir3.axles.forEach((a) => {
      a.airSuspension = false;
      a.twinTyres = false;
    });
    noAir3.powertrain = { ...noAir3.powertrain!, alternativeFuelExtra_kg: 1_200, zeroEmission: false };
    expect(evalCap(noAir3, 'BK1', 25_500).limit).toBe(26_000);
    noAir3.powertrain = { ...noAir3.powertrain!, alternativeFuelExtra_kg: 2_200, zeroEmission: true };
    expect(evalCap(noAir3, 'BK1', 26_500).limit).toBe(27_000);

    // 3-axlig BK1 MED luftfjädring + tvillingmontage (bilaga 1 d = 28 t): får INTE höjas över 28 t!
    const air3: VehicleProfile = structuredClone(CMO123);
    air3.powertrain = { ...air3.powertrain!, alternativeFuelExtra_kg: 2_000, zeroEmission: true };
    expect(evalCap(air3, 'BK1', 27_500).limit).toBe(28_000);

    // CMO123 & EAO533 har inga påhittade tillägg
    expect(CMO123.powertrain?.alternativeFuelExtra_kg).toBeUndefined();
    expect(EAO533.powertrain?.alternativeFuelExtra_kg).toBeUndefined();
  });
});
