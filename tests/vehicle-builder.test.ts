import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { analyze } from '../src/analysis';
import { cargoSpaceOf, makePallet, type Scenario } from '../src/cargo/scenario';
import type { CargoItem } from '../src/cargo/types';
import { buildTestDriveSpec } from '../src/game/testDriveBuilder';
import { resolvePowertrain } from '../src/physics/powertrain';
import { securingAnalysis } from '../src/physics/securing';
import { analyzeHctCombination } from '../src/trailerUnit';
import { hudItems } from '../src/ui/components/limits';
import { Cache, buildTruck, disposeTruckModel, truckGeometry } from '../src/ui/three/models';
import { validateProfile } from '../src/vehicles/adapter';
import {
  CUSTOM_VEHICLE_TEMPLATES,
  createCustomVehicleProfile,
  defaultDraftForTemplate,
  duplicateVehicleProfile,
  normalizeRegistration,
  type CustomVehicleTemplateId,
} from '../src/vehicles/builder';
import { CMO123 } from '../src/vehicles/profiles/CMO123';
import { EAO533 } from '../src/vehicles/profiles/EAO533';
import { TYP_DRAGBIL_6X4 } from '../src/vehicles/profiles/TYP_DRAGBIL_6X4';
import {
  BUILTIN_PROFILES,
  MANUAL_SOURCE,
  filterStorableVehicles,
  isBuiltinVehicleId,
  resolveStoredVehicles,
} from '../src/vehicles/registry';
import type { VehicleProfile } from '../src/vehicles/types';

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

function makeScenario(vehicle: VehicleProfile, items: CargoItem[]): Scenario {
  return {
    schemaVersion: 1,
    id: `test-${vehicle.id}`,
    name: `Test ${vehicle.registration}`,
    vehicleId: vehicle.id,
    roadClass: 'BK1',
    liftedAxles: [],
    items,
    notes: '',
    updatedAt: '2026-12-04T00:00:00Z',
  };
}

function buildTestDriveFor(vehicle: VehicleProfile, items: CargoItem[]) {
  const scenario = makeScenario(vehicle, items);
  const securing = securingAnalysis(items, cargoSpaceOf(vehicle), { mu: 0.3, body: 'XL' });
  return buildTestDriveSpec({
    driveId: 1,
    vehicle,
    scenario,
    resolvedPowertrain: resolvePowertrain(vehicle),
    lifted: [],
    roadMu: 0.8,
    cargoMu: 0.3,
    securing,
    lashed: new Set<string>(),
    mission: null,
    missionExtras: [],
    ekipage: null,
    hctAnalysis: null,
    hctPremises: null,
    selectedRouteId: 'kaj_till_kund',
    routeEventsEnabled: false,
    routeSecuring: {
      frictionId: 'sawn-film',
      body: 'XL',
      lashOn: false,
    },
    activeContract: null,
    fleetTreadDepth_mm: null,
  });
}

describe('v2.7.0 Fordonsprofilbyggare & duplicering', () => {
  const prevDoc = (globalThis as { document?: unknown }).document;
  beforeAll(() => {
    (globalThis as { document?: unknown }).document = {
      createElement: () => makeStubCanvas(),
    };
  });
  afterAll(() => {
    if (prevDoc === undefined) delete (globalThis as { document?: unknown }).document;
    else (globalThis as { document?: unknown }).document = prevDoc;
  });

  it('stöder alla 4 chassimallar (4×2, 6×2, 6×4, 6×4 dragbil) genom validering, analys, provkörning och 3D-bygge', () => {
    const cases: Array<{ template: CustomVehicleTemplateId; reg: string; make: string; model: string }> = [
      { template: '4x2_rigid', reg: 'EJM75C', make: 'Volvo', model: 'FE 320' },
      { template: '6x2_rigid', reg: 'TUN52A', make: 'Scania', model: 'R450' },
      { template: '6x4_rigid', reg: 'RJW454', make: 'Volvo', model: 'FMX 500' },
      { template: '6x4_tractor', reg: 'DNL393', make: 'Scania', model: 'S590' },
    ];
    expect(CUSTOM_VEHICLE_TEMPLATES.map((t) => t.id)).toEqual(cases.map((c) => c.template));

    const cache = new Cache();
    for (const c of cases) {
      const draft = {
        ...defaultDraftForTemplate(c.template),
        registration: c.reg,
        make: c.make,
        model: c.model,
      };
      const res = createCustomVehicleProfile(draft, BUILTIN_PROFILES);
      expect(res.errors).toEqual([]);
      expect(res.profile).not.toBeNull();
      const profile = res.profile!;
      expect(validateProfile(profile)).toEqual([]);

      const items: CargoItem[] =
        profile.category === 'tractor'
          ? []
          : [makePallet('EUR', 1800, 1.5, 0.2, 'Testpall')];

      for (const roadClass of ['BK1', 'BK4'] as const) {
        const a = analyze(profile, items, { roadClass, lifted: [], samples: 40 });
        expect(a.ok).toBe(true);
        expect(Number.isFinite(a.gross.nominal)).toBe(true);
        expect(a.axles.length).toBe(c.template === '4x2_rigid' ? 2 : 3);
        for (const ax of a.axles) {
          expect(Number.isFinite(ax.load)).toBe(true);
          expect(ax.load).toBeGreaterThan(0);
        }
        expect(a.cog).not.toBeNull();
        expect(Number.isFinite(a.cog!.x)).toBe(true);
        expect(Number.isFinite(a.cog!.z)).toBe(true);
      }

      const td = buildTestDriveFor(profile, items);
      expect(Number.isFinite(td.spec.params.mass_kg)).toBe(true);
      expect(Number.isFinite(td.spec.params.driveLoad_kg)).toBe(true);
      expect(Number.isFinite(td.spec.params.frontLoad_kg)).toBe(true);
      expect(Number.isFinite(td.spec.limF)).toBe(true);
      expect(Number.isFinite(td.spec.limR)).toBe(true);
      expect(td.spec.limF).toBeGreaterThan(0);
      expect(td.spec.limR).toBeGreaterThan(0);

      const geo = truckGeometry(profile);
      const truck = buildTruck(profile, geo, cache);
      expect(truck.rig.children.length).toBeGreaterThan(0);
      expect(truck.axles.length).toBe(c.template === '4x2_rigid' ? 2 : 3);
      disposeTruckModel(truck, cache);
    }
    cache.dispose();
  });

  it('4×2 skåpbil med tomma valfria fält lämnar okända gränser som null/indeterminate och visar 2 axlar utan Boggi i HUD', () => {
    const draft = {
      ...defaultDraftForTemplate('4x2_rigid'),
      registration: 'ejm 75c',
      make: 'Volvo',
      model: 'FE 320',
      kerb_kg: 8600,
      wheelbase_mm: 5200,
    };
    const res = createCustomVehicleProfile(draft, BUILTIN_PROFILES);
    expect(res.errors).toEqual([]);
    const p = res.profile!;

    expect(p.registration).toBe('EJM75C');
    expect(p.axleConfiguration).toBe('4×2');
    expect(p.axles).toHaveLength(2);
    expect(p.groups).toHaveLength(2);
    expect(p.groups[0].kind).toBe('single');
    expect(p.groups[1].kind).toBe('single');
    expect(p.groups[1].axleIds).toEqual(['A2']);

    // Noll påhittade tekniska gränser eller utrustningsval
    expect(p.weights.grossTechnical_kg).toBeNull();
    expect(p.weights.payloadMax_kg).toBeNull();
    expect(p.axles[0]!.technicalMax_kg).toBeNull();
    expect(p.axles[1]!.technicalMax_kg).toBeNull();
    expect(p.groups[1].technicalMax_kg).toBeNull();
    expect(p.dimensions).toBeNull();
    expect(p.powertrain).toBeNull();
    expect(p.coupling).toBeNull();
    expect(p.axles[0]!.airSuspension).toBeNull();
    expect(p.axles[1]!.twinTyres).toBeNull();
    expect(p.provenance['weights.grossTechnical_kg']?.status).toBe('unknown');
    expect(p.provenance['axles.A1.technicalMax_kg']?.status).toBe('unknown');
    expect(p.provenance['axles.A2.technicalMax_kg']?.status).toBe('unknown');

    // Tomviktsfördelning summerar exakt till kerb_kg och märks estimated
    expect(p.axles[0]!.tare_kg + p.axles[1]!.tare_kg).toBe(8600);
    expect(p.provenance['axles.A1.tare_kg']?.status).toBe('estimated');
    expect(p.provenance['axles.A2.tare_kg']?.status).toBe('estimated');

    // Regelutvärdering på BK1 & BK4: 18 t (bilaga 1 a) på BK1, bilaga 4-tabell på BK4, 10 t A1, 11,5 t A2, tekniska gränser indeterminate
    const cargo = [makePallet('EUR', 2400, 3.0, 0.2, 'Pall')];
    for (const roadClass of ['BK1', 'BK4'] as const) {
      const a = analyze(p, cargo, { roadClass, lifted: [], samples: 0 });
      expect(a.ok).toBe(true);
      const checks = a.evaluation!.checks;
      const legalGrossAxleCount = checks.find((c) => c.id === 'legal.gross.axlecount');
      const legalGrossTable = checks.find((c) => c.id === 'legal.gross.table');
      const legalA1 = checks.find((c) => c.id === 'legal.axle.A1');
      const legalA2 = checks.find((c) => c.id === 'legal.axle.A2');
      const techGross = checks.find((c) => c.id === 'tech.gross');
      const techA1 = checks.find((c) => c.id === 'tech.axle.A1');
      const techA2 = checks.find((c) => c.id === 'tech.axle.A2');

      if (roadClass === 'BK1') {
        expect(legalGrossAxleCount?.limit).toBe(18000);
      } else {
        expect(legalGrossTable?.limit).not.toBeNull();
        expect(legalGrossTable!.limit!).toBeGreaterThanOrEqual(18000);
      }
      expect(legalA1?.limit).toBe(10000);
      expect(legalA2?.limit).toBe(11500);
      expect(techGross?.limit).toBeNull();
      expect(techGross?.status).toBe('indeterminate');
      expect(techA1?.limit).toBeNull();
      expect(techA1?.status).toBe('indeterminate');
      expect(techA2?.limit).toBeNull();
      expect(techA2?.status).toBe('indeterminate');

      const itemsHud = hudItems(a);
      expect(itemsHud.map((h) => h.label)).toEqual(['A1', 'A2', 'Brutto']);
    }

    // Provkörningsgräns för 4×2 använder enkelaxel 11 500 kg (ej 19 000 kg boggi)
    const tdUnknown = buildTestDriveFor(p, cargo);
    expect(tdUnknown.spec.limR).toBe(11500);

    // Med angivet tekniskt max på A2 speglas det både på groups[1] och i provkörningen
    const pWithTech = createCustomVehicleProfile(
      { ...draft, registration: 'EJM76C', techMaxA2_kg: 13000 },
      BUILTIN_PROFILES,
    ).profile!;
    expect(pWithTech.groups[1].technicalMax_kg).toBe(13000);
    expect(pWithTech.provenance['axles.A2.technicalMax_kg']?.status).toBe('preliminary');
    expect(buildTestDriveFor(pWithTech, cargo).spec.limR).toBe(13000);
  });

  it('6×2 / 6×2*4 hanterar schablonfördelad vs uttrycklig axeltomvikt, medstyrande stödaxel och axellyft', () => {
    const autoTare = createCustomVehicleProfile(
      {
        ...defaultDraftForTemplate('6x2_rigid'),
        registration: 'TUN52A',
        make: 'Scania',
        model: 'R450',
        kerb_kg: 12750,
        tagSteered: true,
        tagLiftable: true,
      },
      BUILTIN_PROFILES,
    ).profile!;

    expect(autoTare.axleConfiguration).toBe('6×2*4');
    expect(autoTare.axles[2]!.steered).toBe(true);
    expect(autoTare.axles[2]!.liftable).toBe(true);
    expect(autoTare.axles.reduce((s, a) => s + a.tare_kg, 0)).toBe(12750);
    expect(autoTare.provenance['axles.A1.tare_kg']?.status).toBe('estimated');
    expect(autoTare.provenance['axles.A2.tare_kg']?.status).toBe('estimated');
    expect(autoTare.provenance['axles.A3.tare_kg']?.status).toBe('estimated');
    expect(autoTare.uncertainty.tarePerAxle_kg).toBe(350);

    // Lyft stödaxel fungerar i analysen
    const aLifted = analyze(autoTare, [], { roadClass: 'BK1', lifted: ['A3'], samples: 0 });
    expect(aLifted.ok).toBe(true);
    expect(aLifted.axles.find((x) => x.id === 'A3')?.lifted).toBe(true);
    expect(aLifted.axles.find((x) => x.id === 'A3')?.load).toBe(0);

    // Uttryckliga axeltomvikter → preliminary + MANUAL_SOURCE + snävare osäkerhet
    const explicitTare = createCustomVehicleProfile(
      {
        ...defaultDraftForTemplate('6x2_rigid'),
        registration: 'TUN53A',
        make: 'Scania',
        model: 'R450',
        kerb_kg: 12800,
        tareA1_kg: 5800,
        tareA2_kg: 4400,
        tareA3_kg: 2600,
      },
      BUILTIN_PROFILES,
    ).profile!;

    expect(explicitTare.axles.map((a) => a.tare_kg)).toEqual([5800, 4400, 2600]);
    expect(explicitTare.provenance['axles.A1.tare_kg']).toEqual({ status: 'preliminary', source: MANUAL_SOURCE });
    expect(explicitTare.provenance['axles.A2.tare_kg']).toEqual({ status: 'preliminary', source: MANUAL_SOURCE });
    expect(explicitTare.provenance['axles.A3.tare_kg']).toEqual({ status: 'preliminary', source: MANUAL_SOURCE });
    expect(explicitTare.uncertainty.tarePerAxle_kg).toBe(120);
  });

  it('6×4 dragbil får vändskivekoppling, två drivaxlar och fungerar med 34,5 m A-dubbel HCT', () => {
    const tractor = createCustomVehicleProfile(
      {
        ...defaultDraftForTemplate('6x4_tractor'),
        registration: 'AFG089',
        make: 'Volvo',
        model: 'FH16 750',
        power_kW: 552,
        torque_Nm: 3550,
        maxTrain_kg: 74000,
      },
      BUILTIN_PROFILES,
    ).profile!;

    expect(tractor.category).toBe('tractor');
    expect(tractor.axleConfiguration).toBe('6×4');
    expect(tractor.axles.filter((a) => a.driven).map((a) => a.id)).toEqual(['A2', 'A3']);
    expect(tractor.coupling?.kind).toBe('fifth_wheel');
    expect(tractor.coupling?.position_mm).toBe(3400 + Math.round(1370 / 2) - 450);
    expect(tractor.provenance['coupling.position_mm']?.status).toBe('estimated');
    expect(tractor.powertrain?.power_kW).toBe(552);
    expect(tractor.coupling?.maxTrain_kg).toBe(74000);

    const hct = analyzeHctCombination({
      tractor,
      tractorItems: [],
      presetId: 'adouble34',
      unitItems: {},
      roadClass: 'BK4',
      lifted: [],
      samples: 0,
    });
    expect(hct.tractorAnalysis.ok).toBe(true);
    expect(Number.isFinite(hct.totalLength_m)).toBe(true);
    expect(hct.totalLength_m).toBeGreaterThan(30);
    expect(hct.unitMasses_kg.length).toBe(3);
    expect(hct.unitMasses_kg.every((m) => Number.isFinite(m) && m > 0)).toBe(true);

    // Manuellt angivet vändskiveläge märks preliminary
    const customFw = createCustomVehicleProfile(
      {
        ...defaultDraftForTemplate('6x4_tractor'),
        registration: 'AFG090',
        make: 'Volvo',
        model: 'FH16 750',
        fifthWheelPos_mm: 3520,
      },
      BUILTIN_PROFILES,
    ).profile!;
    expect(customFw.coupling?.position_mm).toBe(3520);
    expect(customFw.provenance['coupling.position_mm']?.status).toBe('preliminary');
  });

  it('duplicateVehicleProfile nedgraderar all verified/measured-proveniens till preliminary, rensar VIN och lämnar originalet orört', () => {
    const origVin = CMO123.vin;
    const origMfg = CMO123.manufactured;
    const origVerifiedCount = Object.values(CMO123.provenance).filter((p) => p.status === 'verified').length;
    expect(origVerifiedCount).toBeGreaterThan(0);

    const res = duplicateVehicleProfile(CMO123, ' ejm-75c ', BUILTIN_PROFILES);
    expect(res.errors).toEqual([]);
    const copy = res.profile!;

    expect(copy.id).toBe('EJM75C');
    expect(copy.registration).toBe('EJM75C');
    expect(copy.revision).toBe(1);
    expect(copy.vin).toBeNull();
    expect(copy.manufactured).toBeNull();
    expect(validateProfile(copy)).toEqual([]);

    const remainingVerifiedOrMeasured = Object.entries(copy.provenance).filter(
      ([, p]) => p.status === 'verified' || p.status === 'measured',
    );
    expect(remainingVerifiedOrMeasured).toEqual([]);

    // Minst lika många poster nedgraderades till preliminary med hänvisning till källfordonet
    const downgraded = Object.values(copy.provenance).filter(
      (p) => p.status === 'preliminary' && (p.source ?? '').includes('CMO123'),
    );
    expect(downgraded.length).toBeGreaterThanOrEqual(origVerifiedCount);

    // CMO123 är helt omuterad
    expect(CMO123.vin).toBe(origVin);
    expect(CMO123.manufactured).toBe(origMfg);
    expect(Object.values(CMO123.provenance).filter((p) => p.status === 'verified').length).toBe(origVerifiedCount);
  });

  it('avvisar dubblettregistrering och ogiltiga mått/vikter samt skyddar inbyggda profiler', () => {
    expect(normalizeRegistration(' cmo-123 ')).toBe('CMO123');
    expect(normalizeRegistration('åäö 12')).toBe('ÅÄÖ12');

    // Dubblett mot inbyggd bil (även med små bokstäver/mellanslag)
    const dupBuiltIn = createCustomVehicleProfile(
      { ...defaultDraftForTemplate('6x2_rigid'), registration: 'cmo 123', make: 'Volvo', model: 'FH' },
      BUILTIN_PROFILES,
    );
    expect(dupBuiltIn.profile).toBeNull();
    expect(dupBuiltIn.errors.some((e) => e.includes('CMO123'))).toBe(true);

    const dupCopy = duplicateVehicleProfile(EAO533, 'eao-533', BUILTIN_PROFILES);
    expect(dupCopy.profile).toBeNull();
    expect(dupCopy.errors.some((e) => e.includes('EAO533'))).toBe(true);

    // Ogiltigt regnr, för kort axelavstånd, för tätt boggiaxelavstånd, för låg tjänstevikt
    const invalid = createCustomVehicleProfile(
      {
        ...defaultDraftForTemplate('6x2_rigid'),
        registration: 'A',
        make: '',
        model: '',
        wheelbase_mm: 1800,
        bogieSpacing_mm: 900,
        kerb_kg: 1000,
      },
      BUILTIN_PROFILES,
    );
    expect(invalid.profile).toBeNull();
    expect(invalid.errors.length).toBeGreaterThanOrEqual(5);

    const tooLongReg = duplicateVehicleProfile(CMO123, '123456789', BUILTIN_PROFILES);
    expect(tooLongReg.profile).toBeNull();
    expect(tooLongReg.errors.length).toBeGreaterThan(0);

    // Inbyggda profiler skyddas från radering
    expect(isBuiltinVehicleId(CMO123.id)).toBe(true);
    expect(isBuiltinVehicleId(EAO533.id)).toBe(true);
    expect(isBuiltinVehicleId(TYP_DRAGBIL_6X4.id)).toBe(true);
    expect(isBuiltinVehicleId('EJM75C')).toBe(false);
    expect(isBuiltinVehicleId('TUN52A')).toBe(false);
  });

  it('bevarar skapade egna fordonsprofiler i round-trip genom filterStorableVehicles och resolveStoredVehicles', () => {
    const created = createCustomVehicleProfile(
      { ...defaultDraftForTemplate('4x2_rigid'), registration: 'EJM75C', make: 'Volvo', model: 'FE 320' },
      BUILTIN_PROFILES,
    ).profile!;
    const combined = [...BUILTIN_PROFILES, created];

    const storable = filterStorableVehicles(combined, BUILTIN_PROFILES);
    // Oförändrade inbyggda profiler ska inte lagras, bara den nya egna profilen
    expect(storable.map((v) => v.id)).toEqual(['EJM75C']);

    const resolved = resolveStoredVehicles(storable, BUILTIN_PROFILES);
    expect(resolved.vehicles.map((v) => v.id)).toEqual([
      CMO123.id,
      EAO533.id,
      TYP_DRAGBIL_6X4.id,
      'EJM75C',
    ]);
    expect(resolved.vehicles.find((v) => v.id === 'EJM75C')?.axleConfiguration).toBe('4×2');
  });
});
