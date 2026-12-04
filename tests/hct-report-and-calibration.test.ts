import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  applySuggestions,
  calibrate,
  compare,
  exportMeasurementsJson,
  parseMeasurementsJson,
  type Measurement,
} from '../src/calibration/calibration';
import { cargoSpaceOf, makePallet } from '../src/cargo/scenario';
import { lashingPlan } from '../src/physics/lashing';
import { resolvePowertrain } from '../src/physics/powertrain';
import { securingAnalysis } from '../src/physics/securing';
import { formatLoadReport } from '../src/report';
import { analyzeHctCombination } from '../src/trailerUnit';
import { AdvancedVehicleModal } from '../src/ui/components/AdvancedVehicleModal';
import { CalibrationPanel } from '../src/ui/components/CalibrationPanel';
import { PrintLoadSheet } from '../src/ui/components/PrintLoadSheet';
import { createCustomVehicleProfile, defaultDraftForTemplate } from '../src/vehicles/builder';
import { CMO123 } from '../src/vehicles/profiles/CMO123';
import { EAO533 } from '../src/vehicles/profiles/EAO533';
import { TYP_DRAGBIL_6X4 } from '../src/vehicles/profiles/TYP_DRAGBIL_6X4';
import { BUILTIN_PROFILES } from '../src/vehicles/registry';
import type { VehicleProfile } from '../src/vehicles/types';

function buildHctSample(tractor: VehicleProfile) {
  const s1Items = [
    makePallet('EUR', 1200, 0.2, 0.1, 'S1-Pall-A'),
    makePallet('EUR', 1200, 1.5, 0.1, 'S1-Pall-B'),
  ];
  const s2Items = [
    makePallet('EUR', 1100, 0.3, 0.2, 'S2-Pall-C'),
  ];
  const hctUnitItems = { S1: s1Items, S2: s2Items };
  const hctAnalysis = analyzeHctCombination({
    tractor,
    tractorItems: [],
    presetId: 'adouble34',
    unitItems: hctUnitItems,
    roadClass: 'BK4',
    lifted: [],
    samples: 0,
  });
  return { hctAnalysis, hctUnitItems };
}

describe('v2.8.0 HCT-lastblad, textrapport, vågprotokoll 2.0 & 2D-fordonskort', () => {
  it('formatLoadReport inkluderar komplett HCT-sektion, vändskivelast U, TSFS 2025:17 och S1/S2-kollin för både TYP6X4 och egen dragbil', () => {
    const customTractor = createCustomVehicleProfile(
      {
        ...defaultDraftForTemplate('6x4_tractor'),
        registration: 'AFG089',
        make: 'Scania',
        model: 'S660',
        power_kW: 485,
      },
      BUILTIN_PROFILES,
    ).profile!;

    for (const tractor of [TYP_DRAGBIL_6X4, customTractor]) {
      const { hctAnalysis, hctUnitItems } = buildHctSample(tractor);
      const space = cargoSpaceOf(tractor);
      const sec = securingAnalysis([], space, { mu: 0.2, body: 'unknown' });
      const lash = lashingPlan([], space, sec, { stf_daN: 500 });

      const text = formatLoadReport({
        version: '2.8.0',
        scenarioName: `HCT-test ${tractor.registration}`,
        vehicle: tractor,
        roadClass: 'BK4',
        lifted: [],
        items: [],
        analysis: hctAnalysis.tractorAnalysis,
        securing: sec,
        lashing: lash,
        stf_daN: 500,
        needsFrictionCertificate: false,
        unload: null,
        hctAnalysis,
        hctUnitItems,
      });

      expect(text).toContain('LASTSIMULATOR v2.8.0');
      expect(text).toContain('Ekipage:');
      expect(text).toContain('Samlad tågvikt');
      expect(text).toContain('vändskivelast U =');
      expect(text).toContain('4. DRAGBIL – VÄNDSKIVEKOPPLING');
      expect(text).toContain('5. HCT- & VÄNDSKIVEEKIPAGE (ANTAGNA TYPSLÄP – EJ REGISTRERADE FORDON)');
      expect(text).toContain('Enheter & kingpin-kaskad:');
      expect(text).toContain('TSFS 2025:17');
      expect(text).toContain('TrF 4 kap. 17 § 10');
      expect(text).toContain('kan inte fastställas');
      expect(text).toContain('S1-Pall-A');
      expect(text).toContain('S1-Pall-B');
      expect(text).toContain('S2-Pall-C');
      expect(text).not.toContain('4. PLACERADE KOLLIN – DRAGBIL');
    }
  });

  it('PrintLoadSheet renderar dragbil+vändskiva, S1/S2-ritningar och HCT-regeltabell utan tomt dragbilsskåp', () => {
    const { hctAnalysis, hctUnitItems } = buildHctSample(TYP_DRAGBIL_6X4);
    const space = cargoSpaceOf(TYP_DRAGBIL_6X4);
    const sec = securingAnalysis([], space, { mu: 0.2, body: 'unknown' });
    const lash = lashingPlan([], space, sec, { stf_daN: 500 });

    const html = renderToStaticMarkup(
      createElement(PrintLoadSheet, {
        version: '2.8.0',
        scenarioName: '34,5 m A-dubbel',
        vehicle: TYP_DRAGBIL_6X4,
        roadClass: 'BK4',
        lifted: [],
        items: [],
        analysis: hctAnalysis.tractorAnalysis,
        securing: sec,
        lashing: lash,
        stf_daN: 500,
        needsFrictionCertificate: false,
        unload: null,
        hctAnalysis,
        hctUnitItems,
        onClose: () => undefined,
      }),
    );

    expect(html).toContain('1. Dragbil &amp; Vändskivekoppling – TYP6X4');
    expect(html).not.toContain('1. Lastplan ovanifrån – TYP6X4');
    expect(html).toContain('5. HCT- &amp; Vändskiveekipage (ANTAGNA TYPSLÄP – EJ REGISTRERADE FORDON)');
    expect(html).toContain('Lastplan S1');
    expect(html).toContain('Lastplan S2');
    expect(html).toContain('Enhet &amp; Kingpin-kaskad');
    expect(html).toContain('TSFS 2025:17');
    expect(html).toContain('Samlad tågvikt');
  });

  it('VehicleSideProfileSvg ritar vändskiva på dragbilar och märker okända yttermått som (ej angivet)', () => {
    const renderCard = (v: VehicleProfile) =>
      renderToStaticMarkup(
        createElement(AdvancedVehicleModal, {
          baseVehicle: v,
          vehicle: v,
          vehicles: [v],
          resolvedPowertrain: resolvePowertrain(v),
          onChangePowertrainLab: () => undefined,
          chassisLabModified: false,
          onResetChassisLab: () => undefined,
          grossMass_kg: v.weights.kerb_kg,
          driveLoad_kg: 5000,
          roadMu: 0.8,
          hasTrailer: false,
          lockedMission: false,
          items: [],
          lifted: [],
          measurements: [],
          onUpdateVehicle: () => undefined,
          onImportVehicle: () => undefined,
          onResetVehicle: () => undefined,
          onAddMeasurement: () => undefined,
          onRemoveMeasurement: () => undefined,
        }),
      );

    // Dragbil (TYP6X4): visar vändskiva, inte skåp/Lastutrymme
    const tractorHtml = renderCard(TYP_DRAGBIL_6X4);
    expect(tractorHtml).toContain('Vändskiva');
    expect(tractorHtml).toContain('bakom A1');
    expect(tractorHtml).not.toContain('Lastutrymme 1,00 m');

    // Egen 4×2 utan angivna yttermått: märks tydligt (ej angivet)
    const custom4x2 = createCustomVehicleProfile(
      {
        ...defaultDraftForTemplate('4x2_rigid'),
        registration: 'EJM75C',
        make: 'Volvo',
        model: 'FE 320',
      },
      BUILTIN_PROFILES,
    ).profile!;
    const rigidUnknownHtml = renderCard(custom4x2);
    expect(rigidUnknownHtml).toContain('Lastutrymme');
    expect(rigidUnknownHtml).toContain('(ej angivet)');

    // CMO123 med kända yttermått: exakta mått, ingen (ej angivet)
    const cmoHtml = renderCard(CMO123);
    expect(cmoHtml).toContain('Lastutrymme');
    expect(cmoHtml).not.toContain('(ej angivet)');
  });

  it('CalibrationPanel visar hel boggivägning för 6×2 men döljer boggifältet för 4×2', () => {
    const custom4x2 = createCustomVehicleProfile(
      {
        ...defaultDraftForTemplate('4x2_rigid'),
        registration: 'EJM75C',
        make: 'Volvo',
        model: 'FE 320',
      },
      BUILTIN_PROFILES,
    ).profile!;

    const cmoHtml = renderToStaticMarkup(
      createElement(CalibrationPanel, {
        vehicle: CMO123,
        items: [],
        lifted: [],
        measurements: [],
        onAddMeasurement: () => undefined,
        onRemoveMeasurement: () => undefined,
        onApplyProfile: () => undefined,
      }),
    );
    expect(cmoHtml).toContain('Hela boggin vägd samlat (kg)');
    expect(cmoHtml).toContain('Exportera vågprotokoll (JSON)');
    expect(cmoHtml).toContain('Importera vågprotokoll');

    const rigid4x2Html = renderToStaticMarkup(
      createElement(CalibrationPanel, {
        vehicle: custom4x2,
        items: [],
        lifted: [],
        measurements: [],
        onAddMeasurement: () => undefined,
        onRemoveMeasurement: () => undefined,
        onApplyProfile: () => undefined,
      }),
    );
    expect(rigid4x2Html).not.toContain('Hela boggin vägd samlat');
    expect(rigid4x2Html).toContain('2-axliga fordon (4×2)');
  });

  it('calibrate och compare stöder hel boggivägning (groupReadings) inklusive mätningar utan enskilda boggiaxlars värden', () => {
    const mOnlyBogie: Measurement = {
      id: 'm-bogie-only',
      vehicleId: CMO123.id,
      date: '2026-12-04',
      description: 'Endast hel boggi vägd',
      scaleType: 'weighbridge_per_axle',
      uncertainty_kg: 150,
      lifted: [],
      axleReadings: { A1: null, A2: null, A3: null },
      groupReadings: { bogie: 8100 },
      items: [],
      notes: '',
    };
    const mFrontAndBogie: Measurement = {
      id: 'm-front-bogie',
      vehicleId: CMO123.id,
      date: '2026-12-04',
      description: 'Framaxel + hel boggi',
      scaleType: 'weighbridge_per_axle',
      uncertainty_kg: 150,
      lifted: [],
      axleReadings: { A1: 5280, A2: null, A3: null },
      groupReadings: { bogie: 8260 },
      items: [],
      notes: '',
    };

    const rep = calibrate(CMO123, [mOnlyBogie, mFrontAndBogie]);
    expect(rep.comparisons).toHaveLength(2);
    const cOnly = rep.comparisons.find((c) => c.measurementId === 'm-bogie-only')!;
    expect(cOnly.axles).toHaveLength(1);
    expect(cOnly.axles[0]!.measured).toBe(8100);
    expect(Number.isFinite(cOnly.rmsKg)).toBe(true);
    expect(cOnly.grossMeasured).toBeNull();

    const cBoth = compare(CMO123, mFrontAndBogie);
    expect(cBoth.grossMeasured).toBe(13540);
    expect(cBoth.axles.map((a) => a.measured)).toEqual([5280, 8260]);
  });

  it('4×2-tomviktskalibrering och JSON-protokoll export/import fungerar med strikt validering', () => {
    const custom4x2 = createCustomVehicleProfile(
      {
        ...defaultDraftForTemplate('4x2_rigid'),
        registration: 'EJM75C',
        make: 'Volvo',
        model: 'FE 320',
        kerb_kg: 8800,
      },
      BUILTIN_PROFILES,
    ).profile!;

    const m1: Measurement = {
      id: 'm-4x2-1',
      vehicleId: custom4x2.id,
      date: '2026-12-01',
      description: 'Tomvikt våg 1',
      scaleType: 'axle_scale',
      uncertainty_kg: 100,
      lifted: [],
      axleReadings: { A1: 4920, A2: 3900 },
      items: [],
      notes: '',
    };
    const m2: Measurement = {
      id: 'm-4x2-2',
      vehicleId: custom4x2.id,
      date: '2026-12-02',
      description: 'Tomvikt våg 2',
      scaleType: 'axle_scale',
      uncertainty_kg: 100,
      lifted: [],
      axleReadings: { A1: 4960, A2: 3940 },
      items: [],
      notes: '',
    };

    const rep = calibrate(custom4x2, [m1, m2]);
    expect(rep.suggestions.map((s) => s.parameter)).toEqual(['axles.A1.tare_kg', 'axles.A2.tare_kg']);
    expect(rep.suggestions[0]!.suggested).toBe(4940);
    expect(rep.suggestions[1]!.suggested).toBe(3920);

    const updated = applySuggestions(custom4x2, rep.suggestions, 'Kalibrering 2026-12-04');
    expect(updated.axles[0]!.tare_kg).toBe(4940);
    expect(updated.axles[1]!.tare_kg).toBe(3920);
    expect(updated.provenance['axles.A1.tare_kg']?.status).toBe('measured');
    expect(updated.provenance['axles.A2.tare_kg']?.status).toBe('measured');

    // JSON export + import round-trip (inkl. groupReadings på CMO123)
    const cmoMeas: Measurement = {
      id: 'm-rt-1',
      vehicleId: CMO123.id,
      date: '2026-12-04',
      description: 'Roundtrip',
      scaleType: 'weighbridge_per_axle',
      uncertainty_kg: 120,
      lifted: [],
      axleReadings: { A1: 5200, A2: null, A3: null },
      groupReadings: { bogie: 8200 },
      items: [],
      notes: 'OK',
    };
    const json = exportMeasurementsJson([cmoMeas, m1], CMO123);
    const parsed = parseMeasurementsJson(json, CMO123);
    expect(parsed.errors).toEqual([]);
    expect(parsed.measurements).toHaveLength(1);
    expect(parsed.measurements[0]!.groupReadings).toEqual({ bogie: 8200 });
    expect(parsed.measurements[0]!.axleReadings.A1).toBe(5200);

    // Avvisa fel fordon
    const wrongVehicle = parseMeasurementsJson(json, EAO533);
    expect(wrongVehicle.measurements).toEqual([]);
    expect(wrongVehicle.errors.some((e) => e.includes('CMO123'))).toBe(true);

    // Avvisa ogiltig JSON, negativ axelvikt och mätning helt utan värden
    expect(parseMeasurementsJson('{trasig', CMO123).errors.length).toBeGreaterThan(0);
    const negRes = parseMeasurementsJson(
      JSON.stringify([{ id: 'x', vehicleId: CMO123.id, date: '2026-12-04', description: '', scaleType: 'axle_scale', uncertainty_kg: 100, lifted: [], axleReadings: { A1: -50 }, items: [], notes: '' }]),
      CMO123,
    );
    expect(negRes.errors.length).toBeGreaterThan(0);
    const emptyRes = parseMeasurementsJson(
      JSON.stringify([{ id: 'y', vehicleId: CMO123.id, date: '2026-12-04', description: '', scaleType: 'axle_scale', uncertainty_kg: 100, lifted: [], axleReadings: { A1: null, A2: null, A3: null }, items: [], notes: '' }]),
      CMO123,
    );
    expect(emptyRes.errors.length).toBeGreaterThan(0);
  });
});
