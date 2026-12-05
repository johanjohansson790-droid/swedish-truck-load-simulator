import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { cargoSpaceOf, makePallet, sanitizeScenario, type Scenario } from '../src/cargo/scenario';
import type { CargoItem } from '../src/cargo/types';
import { evaluateBridgeCrossing, evaluateRouteInspection } from '../src/game/route';
import { buildTestDriveSpec } from '../src/game/testDriveBuilder';
import { lashingPlan } from '../src/physics/lashing';
import { resolvePowertrain } from '../src/physics/powertrain';
import { securingAnalysis } from '../src/physics/securing';
import { formatLoadReport } from '../src/report';
import { initHistory, reducer } from '../src/state/store';
import { analyzeEkipage, LOADABLE_TRAILERS, weighEkipage } from '../src/trailerUnit';
import { AdvancedVehicleModal } from '../src/ui/components/AdvancedVehicleModal';
import { PrintLoadSheet } from '../src/ui/components/PrintLoadSheet';
import { buildTruck, Cache, disposeTruckModel, truckGeometry } from '../src/ui/three/models';
import { buildTrailer } from '../src/ui/three/trailerModels';
import { validateProfile } from '../src/vehicles/adapter';
import { CMO123 } from '../src/vehicles/profiles/CMO123';
import { BUILTIN_PROFILES } from '../src/vehicles/registry';
import {
  createCustomTrailerProfile,
  CUSTOM_TRAILER_TEMPLATES,
  customTrailerToProfile,
  customTrailerToSpec,
  defaultTrailerDraftForTemplate,
  duplicateBuiltinTrailerAsCustom,
  duplicateCustomTrailer,
  exportCustomTrailerJson,
  parseCustomTrailerJson,
  sanitizeStoredCustomTrailers,
  type CustomTrailerProfile,
  type CustomTrailerTemplateId,
} from '../src/vehicles/trailerBuilder';

function makeStubCanvas() {
  const noop = () => {};
  const grad = { addColorStop: noop };
  const ctx = {
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    font: '',
    textAlign: 'left',
    textBaseline: 'alphabetic',
    globalAlpha: 1,
    fillRect: noop,
    strokeRect: noop,
    clearRect: noop,
    beginPath: noop,
    closePath: noop,
    moveTo: noop,
    lineTo: noop,
    arc: noop,
    ellipse: noop,
    rect: noop,
    roundRect: noop,
    fill: noop,
    stroke: noop,
    fillText: noop,
    strokeText: noop,
    save: noop,
    restore: noop,
    translate: noop,
    rotate: noop,
    scale: noop,
    setLineDash: noop,
    measureText: (t: string) => ({ width: t.length * 8 }),
    createLinearGradient: () => grad,
    createRadialGradient: () => grad,
    createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4), width: w, height: h }),
    getImageData: (_x: number, _y: number, w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4), width: w, height: h }),
    putImageData: noop,
  };
  return { width: 64, height: 64, getContext: () => ctx };
}

function makeTrailerSample(
  template: CustomTrailerTemplateId,
  reg: string,
  overrides: Partial<ReturnType<typeof defaultTrailerDraftForTemplate>> = {},
): CustomTrailerProfile {
  const res = createCustomTrailerProfile(
    {
      ...defaultTrailerDraftForTemplate(template),
      registration: reg,
      make: 'Kilafors',
      model: template === 'center_axle_2' ? 'SK-18' : template === 'full_trailer_4' ? 'K4-24' : 'K5-BK4',
      ...overrides,
    },
    [],
  );
  expect(res.errors).toEqual([]);
  expect(res.trailer).not.toBeNull();
  return res.trailer!;
}

describe('v2.9.0 Egen Släpprofilbyggare & Registreringsbevis-guide för Släp', () => {
  const prevDoc = (globalThis as { document?: unknown }).document;
  beforeAll(() => {
    (globalThis as { document?: unknown }).document = {
      createElement: (tag: string) => (tag === 'canvas' ? makeStubCanvas() : {}),
    };
  });
  afterAll(() => {
    if (prevDoc === undefined) delete (globalThis as { document?: unknown }).document;
    else (globalThis as { document?: unknown }).document = prevDoc;
  });

  it('skapar giltiga släpprofiler för alla 3 svenska mallar och klarar ekipageanalys, kontrollvägning, provkörning, rutt & 3D utan NaN', () => {
    expect(CUSTOM_TRAILER_TEMPLATES.map((t) => t.id)).toEqual(['center_axle_2', 'full_trailer_4', 'full_trailer_5']);

    const expectedAxles: Record<CustomTrailerTemplateId, number> = {
      center_axle_2: 3, // K + T1 + T2
      full_trailer_4: 4, // D1 + D2 + B1 + B2
      full_trailer_5: 5, // D1 + D2 + B1 + B2 + B3
    };

    const cache = new Cache();

    for (const tpl of CUSTOM_TRAILER_TEMPLATES) {
      const ct = makeTrailerSample(tpl.id, `SLX${tpl.axleCount}A`);
      const prof = customTrailerToProfile(ct);
      expect(validateProfile(prof)).toEqual([]);
      expect(prof.axles.length).toBe(expectedAxles[tpl.id]);
      expect(prof.axles.reduce((s, a) => s + a.tare_kg, 0)).toBe(ct.kerb_kg);

      const truckItems: CargoItem[] = [
        makePallet('EUR', 900, 0.2, 0.1, 'Bil-Pall 1'),
        makePallet('EUR', 900, 1.4, 0.1, 'Bil-Pall 2'),
      ];
      const trailerItems: CargoItem[] = [
        makePallet('EUR', 1000, 1.0, 0.1, 'Släp-Pall 1'),
        makePallet('EUR', 1000, 2.4, 0.1, 'Släp-Pall 2'),
        makePallet('EUR', 1000, 3.8, 0.1, 'Släp-Pall 3'),
      ];

      for (const roadClass of ['BK1', 'BK4'] as const) {
        const { truckAnalysis, ekipage } = analyzeEkipage({
          truck: CMO123,
          truckItems,
          trailerId: ct.basePreset,
          trailerItems,
          roadClass,
          lifted: [],
          customTrailer: ct,
          samples: 0,
        });
        expect(ekipage.isCustomTrailer).toBe(true);
        expect(ekipage.customTrailerId).toBe(ct.id);
        expect(ekipage.trailerProfile.registration).toBe(ct.registration);
        expect(truckAnalysis.ok).toBe(true);
        expect(ekipage.trailerAnalysis.ok).toBe(true);
        expect(Number.isFinite(ekipage.combination.trainGross_kg)).toBe(true);
        expect(ekipage.loadedSpec.id).toBe(ct.basePreset);
        expect(ekipage.loadedSpec.short).toBe(ct.registration);
        expect(ekipage.loadedSpec.boxLength_m).toBeCloseTo(ct.boxLength_mm / 1000, 3);
      }

      const { ekipage } = analyzeEkipage({
        truck: CMO123,
        truckItems,
        trailerId: ct.basePreset,
        trailerItems,
        roadClass: 'BK4',
        lifted: [],
        customTrailer: ct,
        samples: 0,
      });

      // Kontrollvägning
      const weighed = weighEkipage({
        truck: CMO123,
        truckItems,
        trailerId: ct.basePreset,
        trailerItems,
        roadClass: 'BK4',
        lifted: [],
        customTrailer: ct,
        seed: 42,
      });
      expect(weighed).not.toBeNull();
      expect(weighed!.trainGrossKg).toBeGreaterThan(CMO123.weights.kerb_kg + ct.kerb_kg);

      // Provkörningsspec & ruttläge
      const scen: Scenario = {
        schemaVersion: 1,
        id: `sc-${ct.id}`,
        name: `Test ${ct.registration}`,
        vehicleId: CMO123.id,
        roadClass: 'BK4',
        liftedAxles: [],
        items: truckItems,
        trailerId: ct.basePreset,
        customTrailerId: ct.id,
        trailerItems,
        notes: '',
        updatedAt: '2026-12-05T00:00:00Z',
      };
      const sec = securingAnalysis(truckItems, cargoSpaceOf(CMO123), { mu: 0.3, body: 'XL' });
      const td = buildTestDriveSpec({
        driveId: 1,
        vehicle: CMO123,
        scenario: scen,
        resolvedPowertrain: resolvePowertrain(CMO123),
        lifted: [],
        roadMu: 0.8,
        cargoMu: 0.3,
        securing: sec,
        lashed: new Set<string>(),
        mission: null,
        missionExtras: [],
        ekipage,
        customTrailer: ct,
        hctAnalysis: null,
        hctPremises: null,
        routeMode: true,
        selectedRouteId: 'kaj_till_kund',
        routeEventsEnabled: false,
        routeSecuring: { frictionId: 'sawn-film', body: 'XL', lashOn: false },
        activeContract: null,
        fleetTreadDepth_mm: null,
      });
      expect(td.spec.routeCustomTrailer?.id).toBe(ct.id);
      expect(td.spec.loadedTrailerSpec?.short).toBe(ct.registration);

      // Polisens flygande kontroll & BK2-bro med egen släpprofil
      const insp = evaluateRouteInspection({
        vehicle: CMO123,
        remainingTruckItems: truckItems,
        roadClass: 'BK4',
        lifted: [],
        ekipage: {
          trailerId: ct.basePreset,
          trailerItems,
          customTrailer: ct,
        },
        securing: { frictionId: 'sawn-film', body: 'XL', lashOn: true },
      });
      expect(Number.isFinite(insp.gross_kg)).toBe(true);

      const bridge = evaluateBridgeCrossing({
        vehicle: CMO123,
        truckItems,
        lifted: [],
        localMaxLength_m: 24,
        ekipage: {
          trailerId: ct.basePreset,
          trailerItems,
          customTrailer: ct,
        },
      });
      expect(bridge.trainLength_m).not.toBeNull();
      expect(Number.isFinite(bridge.trainLength_m!)).toBe(true);

      // Headless 3D-byggnad (Kajport B buildTruck + Provkörning buildTrailer)
      const geo = truckGeometry(ekipage.trailerProfile);
      const dockModel = buildTruck(ekipage.trailerProfile, geo, cache);
      expect(dockModel.rig.children.length).toBeGreaterThan(0);
      disposeTruckModel(dockModel, cache);

      const driveModel = buildTrailer(ekipage.loadedSpec, cache);
      expect(driveModel.rig.children.length).toBeGreaterThan(0);
    }
    cache.dispose();
  });

  it('strikt proveniens: tomma valfria fält lämnas null/unknown/indeterminate och angivna gränser + dragögla flaggar överlast', () => {
    // 1. Alla valfria gränser tomma → strikt null & unknown/indeterminate
    const bare = makeTrailerSample('center_axle_2', 'BARE01');
    const bareProf = customTrailerToProfile(bare);
    expect(bareProf.weights.grossTechnical_kg).toBeNull();
    expect(bareProf.weights.payloadMax_kg).toBeNull();
    expect(bareProf.cargoSpace.height_mm).toBeNull();
    expect(bareProf.cargoSpace.floorHeight_mm).toBeNull();
    expect(bareProf.dimensions?.height_mm).toBeNull();
    expect(bareProf.axles.find((a) => a.id === 'T1')?.technicalMax_kg).toBeNull();
    expect(bareProf.axles.find((a) => a.id === 'T1')?.airSuspension).toBeNull();
    expect(bareProf.axles.find((a) => a.id === 'T1')?.twinTyres).toBeNull();
    expect(bareProf.groups[1]!.technicalMax_kg).toBeNull();
    expect(bareProf.provenance['weights.grossTechnical_kg']?.status).toBe('unknown');
    expect(bareProf.provenance['coupling.dcValue_kN']?.status).toBe('unknown');

    const { ekipage: bareEk } = analyzeEkipage({
      truck: CMO123,
      truckItems: [],
      trailerId: bare.basePreset,
      trailerItems: [makePallet('EUR', 1000, 3.0, 0.1, 'Pall 1')],
      roadClass: 'BK1',
      lifted: [],
      customTrailer: bare,
      samples: 0,
    });
    expect(bareEk.trailerAnalysis.evaluation?.technical).toBe('indeterminate');
    expect(bareEk.combination.checks.some((c) => c.id === 'comb.tech.trailerCoupling')).toBe(false);
    expect(bareEk.combination.checks.some((c) => c.id === 'comb.tech.trailerV')).toBe(false);
    expect(bareEk.combination.checks.some((c) => c.id === 'comb.tech.trailerVertical')).toBe(false);

    // 2. Angivna låga tekniska gränser & dragögla (Dc, V, maxVertical_kg) → flaggas skarpt som 'over'
    const rated = makeTrailerSample('center_axle_2', 'RATED1', {
      kerb_kg: 5000,
      grossTechnical_kg: 12000,
      techMaxPerAxle_kg: 6000,
      techMaxRearGroup_kg: 11000,
      couplingDc_kN: 45, // för lågt för ~15 t bil + ~14 t kärra
      couplingV_kN: 20, // för lågt för 7,8 m skåp
      maxVertical_kg: 600, // framtung last ger > 600 kg stödlast S
    });
    const heavyFront: CargoItem[] = [
      makePallet('EUR', 3000, 0.2, 0.1, 'Tung 1'),
      makePallet('EUR', 3000, 1.4, 0.1, 'Tung 2'),
      makePallet('EUR', 3500, 2.8, 0.1, 'Tung 3'),
    ];
    const { ekipage: ratedEk } = analyzeEkipage({
      truck: CMO123,
      truckItems: [makePallet('EUR', 4000, 2.0, 0.1, 'Bilgods')],
      trailerId: rated.basePreset,
      trailerItems: heavyFront,
      roadClass: 'BK1',
      lifted: [],
      customTrailer: rated,
      samples: 0,
    });
    expect(ratedEk.trailerAnalysis.evaluation?.technical).toBe('over');
    expect(ratedEk.trailerAnalysis.evaluation?.checks.find((c) => c.id === 'tech.gross')?.status).toBe('over');
    expect(ratedEk.trailerAnalysis.evaluation?.checks.find((c) => c.id === 'tech.group.boggi')?.status).toBe('over');
    expect(ratedEk.combination.checks.find((c) => c.id === 'comb.tech.trailerCoupling')?.status).toBe('over');
    expect(ratedEk.combination.checks.find((c) => c.id === 'comb.tech.trailerV')?.status).toBe('over');
    expect(ratedEk.combination.checks.find((c) => c.id === 'comb.tech.trailerVertical')?.status).toBe('over');

    // 3. Fullsläp med D-värde på dragöglan
    const fullRated = makeTrailerSample('full_trailer_4', 'FULL01', {
      couplingD_kN: 80, // för lågt för ~17 t bil + ~28 t fullsläp (kräver ~103 kN)
    });
    const { ekipage: fullEk } = analyzeEkipage({
      truck: CMO123,
      truckItems: [makePallet('EUR', 4000, 2.0, 0.1, 'Bilgods')],
      trailerId: fullRated.basePreset,
      trailerItems: Array.from({ length: 12 }, (_, k) => makePallet('EUR', 1600, 0.5 + k * 0.9, 0.1, `P${k}`)),
      roadClass: 'BK4',
      lifted: [],
      customTrailer: fullRated,
      samples: 0,
    });
    const dCheck = fullEk.combination.checks.find((c) => c.id === 'comb.tech.trailerCoupling');
    expect(dCheck?.status).toBe('over');
    expect(dCheck?.label).toContain('D');
  });

  it('duplicering av typsläp & egen släpprofil nedgraderar proveniens, nekar dubblett och muterar inte källan', () => {
    const existing: CustomTrailerProfile[] = [];
    for (const pid of LOADABLE_TRAILERS) {
      const reg = `DUP${pid.slice(-2).toUpperCase()}`;
      const res = duplicateBuiltinTrailerAsCustom(pid, reg, existing);
      expect(res.errors).toEqual([]);
      expect(res.trailer).not.toBeNull();
      expect(res.trailer!.grossTechnical_kg).toBeNull();
      expect(res.trailer!.couplingD_kN).toBeNull();
      expect(res.trailer!.airSuspension).toBeNull();
      existing.push(res.trailer!);
    }

    // Dubblett-regnr nekas
    const dupFail = duplicateBuiltinTrailerAsCustom('box18', 'dup18', existing);
    expect(dupFail.trailer).toBeNull();
    expect(dupFail.errors.some((e) => e.includes('DUP18'))).toBe(true);

    // Duplicera egen släpprofil med "verified"/"measured" → nedgraderas till preliminary utan att källan muteras
    const src = makeTrailerSample('full_trailer_4', 'ORIG01', { grossTechnical_kg: 32000 });
    src.provenance['weights.kerb_kg'] = { status: 'verified', source: 'Transportstyrelsen' };
    src.provenance['weights.grossTechnical_kg'] = { status: 'measured', source: 'Våg' };

    const dupOk = duplicateCustomTrailer(src, 'COPY02', [src]);
    expect(dupOk.errors).toEqual([]);
    expect(dupOk.trailer).not.toBeNull();
    expect(dupOk.trailer!.registration).toBe('COPY02');
    expect(dupOk.trailer!.provenance['weights.kerb_kg']?.status).toBe('preliminary');
    expect(dupOk.trailer!.provenance['weights.grossTechnical_kg']?.status).toBe('preliminary');
    // Källan förblir orörd
    expect(src.registration).toBe('ORIG01');
    expect(src.provenance['weights.kerb_kg']?.status).toBe('verified');
  });

  it('JSON export/import round-trip, felavvisning och defensiv sanitizeStoredCustomTrailers', () => {
    const orig = makeTrailerSample('full_trailer_5', 'EXP55A', {
      grossTechnical_kg: 42000,
      techMaxPerAxle_kg: 9000,
      techMaxFrontGroup_kg: 18000,
      techMaxRearGroup_kg: 24000,
      couplingD_kN: 190,
      airSuspension: true,
      tyreSize: '385/55 R22.5',
    });
    const json = exportCustomTrailerJson(orig);
    const imported = parseCustomTrailerJson(json, []);
    expect(imported.errors).toEqual([]);
    expect(imported.trailer).not.toBeNull();
    expect(imported.trailer!.registration).toBe('EXP55A');
    expect(imported.trailer!.grossTechnical_kg).toBe(42000);
    expect(imported.trailer!.couplingD_kN).toBe(190);
    expect(imported.trailer!.airSuspension).toBe(true);
    expect(imported.trailer!.tyreSize).toBe('385/55 R22.5');

    // Ogiltig JSON / fel schemaversion / orimliga mått avvisas
    expect(parseCustomTrailerJson('{trasig json', []).trailer).toBeNull();
    expect(parseCustomTrailerJson(JSON.stringify({ schemaVersion: 2 }), []).trailer).toBeNull();
    expect(
      createCustomTrailerProfile(
        { ...defaultTrailerDraftForTemplate('center_axle_2'), registration: 'BAD01', make: 'Test', model: 'X', bogieSpread_mm: 800 },
        [],
      ).trailer,
    ).toBeNull();
    expect(
      createCustomTrailerProfile(
        {
          ...defaultTrailerDraftForTemplate('center_axle_2'),
          registration: 'BAD02',
          make: 'Test',
          model: 'X',
          kerb_kg: 6000,
          grossTechnical_kg: 5000,
        },
        [],
      ).trailer,
    ).toBeNull();

    // sanitizeStoredCustomTrailers hoppar över korrupta poster men bevarar giltiga
    const cleaned = sanitizeStoredCustomTrailers([null, { schemaVersion: 99 }, orig, { bad: true }]);
    expect(cleaned).toHaveLength(1);
    expect(cleaned[0]!.id).toBe(orig.id);
  });

  it('sanitizeScenario och store-reducer hanterar customTrailerId säkert (kopplar bort okänt id med varning)', () => {
    const raw: Scenario = {
      schemaVersion: 1,
      id: 'sc-custom',
      name: 'Eget släp-scenario',
      vehicleId: 'CMO123',
      roadClass: 'BK1',
      liftedAxles: [],
      items: [],
      trailerId: 'box18',
      customTrailerId: 'SLX24A',
      trailerItems: [makePallet('EUR', 800, 0.5, 0.1, 'Släppall')],
      notes: '',
      updatedAt: '2026-12-05T00:00:00Z',
    };

    // Giltigt customTrailerId bevaras
    const okRes = sanitizeScenario(raw, { validVehicleIds: ['CMO123'], validCustomTrailerIds: ['SLX24A'] });
    expect(okRes.warnings).toEqual([]);
    expect(okRes.scenario?.trailerId).toBe('box18');
    expect(okRes.scenario?.customTrailerId).toBe('SLX24A');

    // Okänt customTrailerId kopplas bort säkert (faller ALDRIG tyst tillbaka till typsläp)
    const missingRes = sanitizeScenario(raw, { validVehicleIds: ['CMO123'], validCustomTrailerIds: [] });
    expect(missingRes.scenario?.trailerId).toBeNull();
    expect(missingRes.scenario?.customTrailerId).toBeNull();
    expect(missingRes.warnings.some((w) => w.includes('SLX24A'))).toBe(true);

    // Reducer setTrailer + setHctPreset rensar customTrailerId rent
    let h = initHistory({ ...raw, trailerId: null, customTrailerId: null });
    h = reducer(h, { type: 'setTrailer', trailerId: 'box18', customTrailerId: 'SLX24A' });
    expect(h.present.trailerId).toBe('box18');
    expect(h.present.customTrailerId).toBe('SLX24A');
    h = reducer(h, { type: 'setHctPreset', presetId: 'nordic27' });
    expect(h.present.trailerId).toBeNull();
    expect(h.present.customTrailerId).toBeNull();
  });

  it('formatLoadReport, PrintLoadSheet (SSR) och AdvancedVehicleModal Släpprofiler visar regnr och EGEN SLÄPPROFIL', () => {
    const ct = makeTrailerSample('center_axle_2', 'SLX24A', { grossTechnical_kg: 18000 });
    const truckItems = [makePallet('EUR', 900, 0.2, 0.1, 'Bil-1')];
    const trailerItems = [makePallet('EUR', 950, 0.8, 0.1, 'Släp-1')];

    const { truckAnalysis, ekipage } = analyzeEkipage({
      truck: CMO123,
      truckItems,
      trailerId: ct.basePreset,
      trailerItems,
      roadClass: 'BK1',
      lifted: [],
      customTrailer: ct,
      samples: 0,
    });
    const space = cargoSpaceOf(CMO123);
    const sec = securingAnalysis(truckItems, space, { mu: 0.3, body: 'XL' });
    const lash = lashingPlan(truckItems, space, sec, { stf_daN: 500 });

    const text = formatLoadReport({
      version: '2.9.0',
      scenarioName: 'Eget släp SLX24A',
      vehicle: CMO123,
      roadClass: 'BK1',
      lifted: [],
      items: truckItems,
      analysis: truckAnalysis,
      securing: sec,
      lashing: lash,
      stf_daN: 500,
      needsFrictionCertificate: false,
      unload: null,
      ekipage,
      trailerItems,
    });
    expect(text).toContain('SLX24A');
    expect(text).toContain('EGEN SLÄPPROFIL – SPARAD LOKALT');
    expect(text).not.toContain('ANTAGET TYPSLÄP – EJ REGISTRERAT FORDON');

    const html = renderToStaticMarkup(
      createElement(PrintLoadSheet, {
        version: '2.9.0',
        scenarioName: 'Eget släp SLX24A',
        vehicle: CMO123,
        roadClass: 'BK1',
        lifted: [],
        items: truckItems,
        analysis: truckAnalysis,
        securing: sec,
        lashing: lash,
        stf_daN: 500,
        needsFrictionCertificate: false,
        unload: null,
        ekipage,
        trailerItems,
        onClose: () => {},
      }),
    );
    expect(html).toContain('SLX24A');
    expect(html).toContain('EGEN SLÄPPROFIL – SPARAD LOKALT');
    expect(html).not.toContain('ANTAGET TYPSLÄP – EJ REGISTRERAT FORDON');

    // Jämför med inbyggt typsläp → behåller varningstexten
    const { truckAnalysis: btAn, ekipage: btEk } = analyzeEkipage({
      truck: CMO123,
      truckItems,
      trailerId: 'box18',
      trailerItems,
      roadClass: 'BK1',
      lifted: [],
      samples: 0,
    });
    const btText = formatLoadReport({
      version: '2.9.0',
      scenarioName: 'Typsläp',
      vehicle: CMO123,
      roadClass: 'BK1',
      lifted: [],
      items: truckItems,
      analysis: btAn,
      securing: sec,
      lashing: lash,
      stf_daN: 500,
      needsFrictionCertificate: false,
      unload: null,
      ekipage: btEk,
      trailerItems,
    });
    expect(btText).toContain('ANTAGET TYPSLÄP – EJ REGISTRERAT FORDON');

    // AdvancedVehicleModal på 5:e fliken 'trailers'
    const modalHtml = renderToStaticMarkup(
      createElement(AdvancedVehicleModal, {
        initialTab: 'trailers',
        baseVehicle: CMO123,
        vehicle: CMO123,
        vehicles: BUILTIN_PROFILES,
        customTrailers: [ct],
        activeCustomTrailerId: ct.id,
        resolvedPowertrain: resolvePowertrain(CMO123),
        onChangePowertrainLab: () => {},
        chassisLabModified: false,
        onResetChassisLab: () => {},
        grossMass_kg: 24000,
        driveLoad_kg: 9000,
        roadMu: 0.8,
        hasTrailer: true,
        lockedMission: false,
        items: truckItems,
        lifted: [],
        measurements: [],
        onUpdateVehicle: () => {},
        onImportVehicle: () => {},
        onResetVehicle: () => {},
        onAddMeasurement: () => {},
        onRemoveMeasurement: () => {},
      }),
    );
    expect(modalHtml).toContain('Släpprofiler (1)');
    expect(modalHtml).toContain('SLX24A');
    expect(modalHtml).toContain('Tillkopplat (Kaj B)');
    expect(modalHtml).toContain('Duplicera som eget släp');
  });

  it('Axellabb-override på egen släpprofil bevarar total tjänstevikt och anpassar boggispridningen', () => {
    const ct = makeTrailerSample('center_axle_2', 'LAB20A', { bogieSpread_mm: 1360 });
    const widened = customTrailerToProfile(ct, { bogieSpread_m: 1.85 });
    const t1 = widened.axles.find((a) => a.id === 'T1')!;
    const t2 = widened.axles.find((a) => a.id === 'T2')!;
    expect(t2.position_mm - t1.position_mm).toBe(1850);
    expect(widened.axles.reduce((s, a) => s + a.tare_kg, 0)).toBe(ct.kerb_kg);

    const spec = customTrailerToSpec(ct, { bogieSpread_m: 1.85 });
    expect(spec.bogieSpread_m).toBeCloseTo(1.85, 2);
  });
});
