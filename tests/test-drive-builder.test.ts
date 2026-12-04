import { describe, expect, it } from 'vitest';
import { cargoSpaceOf, defaultScenarioCMO123, defaultScenarioFor, makePallet, type Scenario } from '../src/cargo/scenario';
import { buildTestDriveSpec } from '../src/game/testDriveBuilder';
import { MISSIONS } from '../src/game/missions';
import { resolvePowertrain } from '../src/physics/powertrain';
import { ROAD } from '../src/physics/road';
import { securingAnalysis } from '../src/physics/securing';
import { analyzeEkipage, analyzeHctCombination } from '../src/trailerUnit';
import { BUILTIN_PROFILES } from '../src/vehicles/registry';

const CMO123 = BUILTIN_PROFILES.find((v) => v.id === 'CMO123' || v.registration === 'CMO123')!;
const TYP6X4 = BUILTIN_PROFILES.find((v) => v.id === 'TYP6X4' || v.registration === 'TYP6X4')!;

function baseInput(overrides: Partial<Parameters<typeof buildTestDriveSpec>[0]> = {}) {
  const vehicle = overrides.vehicle ?? CMO123;
  const scenario: Scenario = overrides.scenario ?? defaultScenarioCMO123();
  const lifted = overrides.lifted ?? scenario.liftedAxles;
  const securing = securingAnalysis(scenario.items, cargoSpaceOf(vehicle), { mu: 0.2, body: 'unknown' });
  return {
    driveId: 42,
    vehicle,
    scenario,
    resolvedPowertrain: resolvePowertrain(vehicle, null),
    lifted,
    roadMu: ROAD.dry.mu,
    cargoMu: 0.3,
    securing,
    lashed: new Set<string>(),
    mission: null,
    missionExtras: [],
    ekipage: null,
    hctAnalysis: null,
    hctPremises: null,
    routeMode: false,
    selectedRouteId: 'kaj_till_kund' as const,
    routeEventsEnabled: true,
    routeSecuring: {
      frictionId: 'none' as const,
      body: 'unknown' as const,
      lashOn: false,
      stf_daN: 250,
      lc_daN: null,
      deformable: false,
      bar: null,
      loop: null,
      direct: null,
      anchorLc_daN: null,
      thermoWall: null,
      doubleDeck: null,
    },
    activeContract: null,
    fleetTreadDepth_mm: 8.5,
    ...overrides,
  };
}

describe('buildTestDriveSpec', () => {
  it('bygger 4-DOF-parametrar och altLifted för CMO123 med lyftbar stödaxel A3', () => {
    const { spec, handling } = buildTestDriveSpec(baseInput());
    expect(spec.id).toBe(42);
    expect(spec.params.mass_kg).toBeGreaterThan(10_000);
    expect(spec.params.chassis).toBeDefined();
    expect(handling.rollGradient_degPerG).toBeGreaterThan(0);

    // CMO123 har lyftbar stödaxel A3 som ger två separata fysikuppsättningar
    expect(spec.altLifted).not.toBeNull();
    expect(spec.altLifted!.axleId).toBe('A3');
    expect(spec.altLifted!.initiallyLifted).toBe(false);
    expect(spec.altLifted!.paramsWhenLifted.driveLoad_kg).toBeGreaterThan(spec.altLifted!.paramsWhenDown.driveLoad_kg);
    expect(spec.altLifted!.paramsWhenLifted.wheelbase).not.toBe(spec.altLifted!.paramsWhenDown.wheelbase);
  });

  it('stänger av altLifted när ett uppdrag har liftLocked = true', () => {
    const lockedMission = MISSIONS.find((m) => m.liftLocked) ?? { ...MISSIONS[0]!, liftLocked: true };
    const { spec } = buildTestDriveSpec(baseInput({ mission: lockedMission }));
    expect(spec.altLifted).toBeNull();
  });

  it('inkluderar ekipage-kopplingslast och lastad släpspecifikation utan dubbelräkning', () => {
    const baseScen = defaultScenarioCMO123();
    const trailerItems = [
      makePallet('EUR', 1200, 1.0, 0.2, 'Släppall 1'),
      makePallet('EUR', 1200, 2.4, 0.2, 'Släppall 2'),
    ];
    const scenario: Scenario = { ...baseScen, trailerId: 'box18', trailerItems };
    const ekipageRes = analyzeEkipage({
      truck: CMO123,
      truckItems: scenario.items,
      trailerId: 'box18',
      trailerItems,
      roadClass: scenario.roadClass,
      lifted: scenario.liftedAxles,
    });
    expect(ekipageRes).not.toBeNull();
    const ekipage = ekipageRes!.ekipage;

    const { spec } = buildTestDriveSpec(baseInput({ scenario, ekipage }));
    expect(spec.defaultTrailer).toBe('box18');
    expect(spec.loadedTrailerSpec).toEqual(ekipage.loadedSpec);
    expect(spec.couplingIncludedInTruckMass_kg).toBe(Math.max(0, ekipage.couplingLoad_kg));
    expect(spec.routeTrailerId).toBe('box18');
  });

  it('konfigurerar HCT-ekipage (TYP6X4 + adouble34) och ruttläge med fleetTreadDepth_mm', () => {
    const unitItems = {
      S1: [makePallet('EUR', 1000, 2.0, 0.2, 'S1-1')],
      S2: [makePallet('EUR', 1000, 2.0, 0.2, 'S2-1')],
    };
    const scenario: Scenario = {
      ...defaultScenarioFor('TYP6X4'),
      roadClass: 'BK4',
      items: [],
      trailerId: null,
      hctPresetId: 'adouble34',
      hctUnitItems: unitItems,
    };
    const hctAnalysis = analyzeHctCombination({
      tractor: TYP6X4,
      tractorItems: [],
      presetId: 'adouble34',
      unitItems,
      roadClass: 'BK4',
      routeAllowance: 'hct_345m',
      lifted: [],
    });
    expect(hctAnalysis).not.toBeNull();

    const { spec } = buildTestDriveSpec(
      baseInput({
        vehicle: TYP6X4,
        scenario,
        hctAnalysis,
        routeMode: true,
        routeIdOverride: 'e4_hct',
        fleetTreadDepth_mm: 6.4,
      }),
    );
    expect(spec.defaultTrailer).toBe('none');
    expect(spec.loadedTrailerSpec).toBeNull();
    expect(spec.hctPresetId).toBe('adouble34');
    expect(spec.hctUnitMasses_kg?.length).toBeGreaterThanOrEqual(2);
    expect(spec.hctTotalLength_m).toBeGreaterThan(30);
    expect(spec.routeMode).toBe(true);
    expect(spec.routeId).toBe('e4_hct');
    expect(spec.fleetTreadDepth_mm).toBe(6.4);
  });
});
