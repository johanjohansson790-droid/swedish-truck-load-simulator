import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { Measurement } from '../src/calibration/calibration';
import { makePallet, type Scenario } from '../src/cargo/scenario';
import type { CargoItem } from '../src/cargo/types';
import { optimize } from '../src/optimizer/optimize';
import { HCT_PRESETS } from '../src/physics/multiArticulation';
import { exportFleetBackupJson, mergeFleetBackup, parseFleetBackupJson } from '../src/state/fleetBackup';
import { hctUnitProfile, trailerProfile } from '../src/trailerUnit';
import { OptimizerPanel } from '../src/ui/components/OptimizerPanel';
import { TrailerBuilderForm } from '../src/ui/components/TrailerBuilderForm';
import { TrailerProfilesPanel } from '../src/ui/components/TrailerProfilesPanel';
import { TrailerSideProfileSvg } from '../src/ui/components/TrailerSideProfileSvg';
import { createCustomVehicleProfile, defaultDraftForTemplate } from '../src/vehicles/builder';
import { CMO123 } from '../src/vehicles/profiles/CMO123';
import { BUILTIN_PROFILES } from '../src/vehicles/registry';
import {
  createCustomTrailerProfile,
  customTrailerToDraft,
  customTrailerToProfile,
  defaultTrailerDraftForTemplate,
  updateCustomTrailerProfile,
  type CustomTrailerProfile,
} from '../src/vehicles/trailerBuilder';

function makeCustomTrailer(
  template: 'center_axle_2' | 'full_trailer_4' | 'full_trailer_5',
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
  return res.trailer!;
}

describe('v2.10.0 Redigerbara Släpprofiler, 2D-Släpritning, Smart Släp-/HCT-Optimerare & Åkeribackup', () => {
  it('customTrailerToDraft & updateCustomTrailerProfile bevarar id, tillåter eget regnr, nekar krock och klarar mallbyte', () => {
    const t1 = makeCustomTrailer('center_axle_2', 'SLX24A', { kerb_kg: 5200, boxLength_mm: 7800 });
    const t2 = makeCustomTrailer('full_trailer_4', 'SLX44B', { kerb_kg: 8600 });
    const list = [t1, t2];

    // 1. Redigera med samma regnr och ny F.1 + skåplängd + dragögla → behåller exakt samma id
    const draft = customTrailerToDraft(t1);
    expect(draft.registration).toBe('SLX24A');
    expect(draft.grossTechnical_kg).toBeNull();

    const updated = updateCustomTrailerProfile(
      t1.id,
      {
        ...draft,
        grossTechnical_kg: 18000,
        boxLength_mm: 7600,
        hitchToAxle_mm: 5800,
        couplingDc_kN: 120,
        maxVertical_kg: 1000,
      },
      list,
    );
    expect(updated.errors).toEqual([]);
    expect(updated.trailer).not.toBeNull();
    expect(updated.trailer!.id).toBe(t1.id);
    expect(updated.trailer!.registration).toBe('SLX24A');
    expect(updated.trailer!.grossTechnical_kg).toBe(18000);
    expect(updated.trailer!.boxLength_mm).toBe(7600);
    expect(updated.trailer!.couplingDc_kN).toBe(120);
    expect(updated.trailer!.maxVertical_kg).toBe(1000);
    expect(updated.trailer!.provenance['weights.grossTechnical_kg']?.status).toBe('preliminary');
    expect(updated.trailer!.provenance['cargoSpace.height_mm']?.status).toBe('unknown');

    // 2. Krock med annan profils regnr nekas
    const clash = updateCustomTrailerProfile(t1.id, { ...draft, registration: 'SLX44B' }, list);
    expect(clash.trailer).toBeNull();
    expect(clash.errors.some((e) => e.includes('SLX44B'))).toBe(true);

    // 3. Okänt existingId nekas
    const missing = updateCustomTrailerProfile('FINNS_EJ', draft, list);
    expect(missing.trailer).toBeNull();
    expect(missing.errors[0]).toContain('hittades inte');

    // 4. Mallbyte center_axle_2 → full_trailer_5 uppdaterar basePreset till full38 med bevarat id
    const switched = updateCustomTrailerProfile(
      t1.id,
      {
        ...defaultTrailerDraftForTemplate('full_trailer_5'),
        registration: 'SLX24A',
        make: 'Kilafors',
        model: 'K5-BK4',
      },
      list,
    );
    expect(switched.errors).toEqual([]);
    expect(switched.trailer!.id).toBe(t1.id);
    expect(switched.trailer!.template).toBe('full_trailer_5');
    expect(switched.trailer!.basePreset).toBe('full38');
  });

  it('TrailerSideProfileSvg renderar skalriktiga axlar och ärliga "(ej angivet)"-markeringar för alla 3 släpmallar', () => {
    const c2 = makeCustomTrailer('center_axle_2', 'SVG02A'); // boxHeight_mm === null
    const html2 = renderToStaticMarkup(createElement(TrailerSideProfileSvg, { spec: c2 }));
    expect(html2).toContain('SVG02A');
    expect(html2).toContain('>K<');
    expect(html2).toContain('>T1<');
    expect(html2).toContain('>T2<');
    expect(html2).toContain('(ej angivet)');
    expect(html2).toContain('2-axlig centralaxelkärra');

    const f4 = makeCustomTrailer('full_trailer_4', 'SVG04B', { boxHeight_mm: 4250, cargoHeight_mm: 2800 });
    const html4 = renderToStaticMarkup(createElement(TrailerSideProfileSvg, { spec: f4 }));
    expect(html4).toContain('>D1<');
    expect(html4).toContain('>D2<');
    expect(html4).toContain('>B1<');
    expect(html4).toContain('>B2<');
    expect(html4).toContain('Vändkrans');
    expect(html4).toMatch(/4[\s\u00a0]250 mm/);
    expect(html4).not.toContain('(ej angivet)');

    const f5 = makeCustomTrailer('full_trailer_5', 'SVG05C');
    const html5 = renderToStaticMarkup(createElement(TrailerSideProfileSvg, { spec: f5, compact: true }));
    expect(html5).toContain('>B3<');
    expect(html5).toContain('5-axligt 2+3 BK4-fullsläp');
  });

  it('TrailerProfilesPanel & TrailerBuilderForm (redigeringsläge) renderar Redigera-knapp, Spara ändringar och live 2D-ritning', () => {
    const ct = makeCustomTrailer('center_axle_2', 'EDIT1A');
    const panelHtml = renderToStaticMarkup(
      createElement(TrailerProfilesPanel, {
        customTrailers: [ct],
        activeCustomTrailerId: ct.id,
        canAttach: true,
        onCreateTrailer: () => {},
        onUpdateTrailer: () => {},
        onAttachTrailer: () => {},
        onDeleteTrailer: () => {},
      }),
    );
    expect(panelHtml).toContain('Redigera');
    expect(panelHtml).toContain('Dölj 2D-ritning'); // aktivt släp har 2D-ritningen öppen direkt
    expect(panelHtml).toContain('2D sidoprofil med mått för släp EDIT1A');

    const editFormHtml = renderToStaticMarkup(
      createElement(TrailerBuilderForm, {
        existingTrailers: [ct],
        canAttach: true,
        initialTrailer: ct,
        onCreated: () => {},
        onCancel: () => {},
      }),
    );
    expect(editFormHtml).toContain('Redigera släp – EDIT1A');
    expect(editFormHtml).toContain('Spara ändringar');
    expect(editFormHtml).toContain('Förhandsgranskning – 2D-sidoprofil');
    expect(editFormHtml).toContain('2D sidoprofil med mått för släp EDIT1A');
  });

  it('optimize() på centralaxelkärra (box18 & eget släp) saknar 0 %-styraxelvarning, undviker S < 0 och respekterar couplingBounds', () => {
    const ct = makeCustomTrailer('center_axle_2', 'OPT18A', { grossTechnical_kg: 18000, maxVertical_kg: 900 });
    const prof = customTrailerToProfile(ct);
    const pallets: CargoItem[] = [
      makePallet('EUR', 1200, 0.2, 0.1, 'P1'),
      makePallet('EUR', 1200, 1.5, 0.1, 'P2'),
      makePallet('EUR', 900, 2.8, 0.1, 'P3'),
      makePallet('EUR', 900, 4.1, 0.1, 'P4'),
      makePallet('EUR', 800, 5.4, 0.1, 'P5'),
    ];

    const res = optimize({
      vehicle: prof,
      items: pallets,
      roadClass: 'BK1',
      lifted: [],
      couplingBounds: { minKg: 50, maxKg: 900 },
    });
    expect(res.plans.length).toBeGreaterThan(0);

    for (const p of res.plans) {
      expect(p.metrics.isTrailer).toBe(true);
      expect(p.metrics.couplingKind).toBe('drawbar');
      expect(p.metrics.couplingLoadKg).not.toBeNull();
      expect(p.metrics.couplingLoadKg!).toBeGreaterThanOrEqual(50);
      expect(p.metrics.couplingLoadKg!).toBeLessThanOrEqual(900);
      // Aldrig falska styr-/drivaxelvarningar på ett släp
      expect(p.cons.some((c) => /styraxel|drivaxel/i.test(c))).toBe(false);
      expect(p.pros.some((c) => /styraxel|drivaxel/i.test(c))).toBe(false);
      expect(p.title).not.toContain('drivaxellast');
      expect(p.title).not.toContain('styraxellast');
    }
    expect(res.plans.some((p) => p.title.includes('stödlast S'))).toBe(true);

    // Även inbyggt typsläp box18 får släpanpassade planer
    const box18Res = optimize({
      vehicle: trailerProfile('box18'),
      items: pallets,
      roadClass: 'BK1',
      lifted: [],
      couplingBounds: { minKg: 50, maxKg: 1000 },
    });
    expect(box18Res.plans.length).toBeGreaterThan(0);
    expect(box18Res.plans.every((p) => (p.metrics.couplingLoadKg ?? -1) >= 50)).toBe(true);
  });

  it('optimize() på HCT-påhängsvagn (S1) ger kingpinlast U-mål och OptimizerPanel renderar enhetsrubrik utan 0 %-styraxel', () => {
    const s1Spec = HCT_PRESETS.adouble34.units[0]!;
    const s1Prof = hctUnitProfile(s1Spec);
    const pallets: CargoItem[] = Array.from({ length: 10 }, (_, k) =>
      makePallet('EUR', 1100, 0.2 + k * 0.9, 0.1, `Semi-P${k + 1}`),
    );

    const res = optimize({
      vehicle: s1Prof,
      items: pallets,
      roadClass: 'BK4',
      lifted: [],
      couplingBounds: { minKg: 500, maxKg: 18000 },
    });
    expect(res.plans.length).toBeGreaterThan(0);
    for (const p of res.plans) {
      expect(p.metrics.isTrailer).toBe(true);
      expect(p.metrics.couplingKind).toBe('kingpin');
      expect(p.metrics.couplingLoadKg).toBeGreaterThanOrEqual(500);
      expect(p.metrics.couplingLoadKg).toBeLessThanOrEqual(18000);
      expect(p.cons.some((c) => /styraxel|drivaxel/i.test(c))).toBe(false);
    }
    expect(res.plans.some((p) => p.title.includes('kingpinlast U'))).toBe(true);

    const optHtml = renderToStaticMarkup(
      createElement(OptimizerPanel, {
        vehicle: s1Prof,
        items: pallets,
        roadClass: 'BK4',
        lifted: [],
        couplingBounds: { minKg: 500, maxKg: 18000 },
        unitLabel: 'S1 – Främre påhängsvagn 13,55 m',
        onApply: () => {},
      }),
    );
    expect(optHtml).toContain('Automatisk lastplanering – S1 – Främre påhängsvagn 13,55 m');
  });

  it('optimize() på 5-axligt BK4-fullsläp (full38) räknar dolly/trippelbalans med couplingLoadKg === null', () => {
    const fullProf = trailerProfile('full38');
    const pallets: CargoItem[] = Array.from({ length: 10 }, (_, k) =>
      makePallet('EUR', 1500, 0.2 + k * 1.0, 0.1, `Full-P${k + 1}`),
    );

    const res = optimize({
      vehicle: fullProf,
      items: pallets,
      roadClass: 'BK4',
      lifted: [],
    });
    expect(res.plans.length).toBeGreaterThan(0);
    for (const p of res.plans) {
      expect(p.metrics.isTrailer).toBe(true);
      expect(p.metrics.couplingKind).toBeNull();
      expect(p.metrics.couplingLoadKg).toBeNull();
      expect(p.metrics.groupBalanceDiff).not.toBeNull();
      expect(p.cons.some((c) => /styraxel|drivaxel/i.test(c))).toBe(false);
    }
    const balanced = res.plans[0]!;
    expect(balanced.metrics.groupBalanceDiff!).toBeLessThan(0.08);
    expect(balanced.pros.some((t) => t.includes('Jämn fördelning mellan dolly och bakre axelgrupp'))).toBe(true);
  });

  it('Åkeribackup (fleetBackup.ts): full JSON round-trip med eget fordon, eget släp, boggivägning & länkat scenario + dubblettskydd', () => {
    const builtVeh = createCustomVehicleProfile(
      {
        ...defaultDraftForTemplate('4x2_rigid'),
        registration: 'EJM75C',
        make: 'Scania',
        model: 'P320',
      },
      BUILTIN_PROFILES,
    );
    expect(builtVeh.profile).not.toBeNull();
    const customVeh = builtVeh.profile!;

    const customTr = makeCustomTrailer('center_axle_2', 'SLX99K', {
      grossTechnical_kg: 18000,
      couplingDc_kN: 120,
    });

    const measCustom: Measurement = {
      id: 'm-ejm-1',
      vehicleId: customVeh.id,
      date: '2026-12-05',
      description: 'Tomvägd 4×2',
      scaleType: 'axle_scale',
      uncertainty_kg: 50,
      lifted: [],
      items: [],
      axleReadings: { A1: 4800, A2: 4100 },
      notes: 'Tomvägd 4×2',
    };
    const measCmoGroup: Measurement = {
      id: 'm-cmo-bogie-backup',
      vehicleId: CMO123.id,
      date: '2026-12-05',
      description: 'Hel boggi från Windows',
      scaleType: 'weighbridge_per_axle',
      uncertainty_kg: 50,
      lifted: [],
      items: [],
      axleReadings: { A1: 5250, A2: null, A3: null },
      groupReadings: { bogie: 8250 },
      notes: 'Hel boggi från Windows',
    };

    const scen: Scenario = {
      schemaVersion: 1,
      id: 's-backup-1',
      name: 'Nattlinje EJM75C + SLX99K',
      vehicleId: customVeh.id,
      roadClass: 'BK1',
      liftedAxles: [],
      items: [makePallet('EUR', 900, 0.2, 0.1, 'Bil-1')],
      trailerId: customTr.basePreset,
      customTrailerId: customTr.id,
      trailerItems: [makePallet('EUR', 1000, 0.5, 0.1, 'Släp-1')],
      notes: 'Flyttad till iPad',
      updatedAt: '2026-12-05T10:00:00Z',
    };

    const json = exportFleetBackupJson({
      appVersion: '2.10.0',
      vehicles: [...BUILTIN_PROFILES, customVeh],
      customTrailers: [customTr],
      measurements: [measCustom, measCmoGroup],
      savedScenarios: [scen],
    });

    // Exporten ska aldrig innehålla oförändrade inbyggda profiler
    const rawObj = JSON.parse(json) as { customVehicles: { id: string }[] };
    expect(rawObj.customVehicles.map((v) => v.id)).toEqual([customVeh.id]);

    // Import på en "ny enhet" (t.ex. iPad med bara inbyggda profiler)
    const parsed = parseFleetBackupJson(json, { existingVehicles: BUILTIN_PROFILES, existingTrailers: [] });
    expect(parsed.errors).toEqual([]);
    expect(parsed.backup).not.toBeNull();
    expect(parsed.backup!.customVehicles).toHaveLength(1);
    expect(parsed.backup!.customTrailers).toHaveLength(1);
    expect(parsed.backup!.measurements).toHaveLength(2);
    expect(parsed.backup!.savedScenarios).toHaveLength(1);
    // Scenariots länkar till både det nya fordonet och nya släpet i samma backup bevaras
    expect(parsed.backup!.savedScenarios[0]!.vehicleId).toBe(customVeh.id);
    expect(parsed.backup!.savedScenarios[0]!.customTrailerId).toBe(customTr.id);

    const merged1 = mergeFleetBackup(
      { vehicles: BUILTIN_PROFILES, customTrailers: [], measurements: [], savedScenarios: [] },
      parsed.backup!,
      parsed.warnings,
    );
    expect(merged1.summary.addedVehicles).toBe(1);
    expect(merged1.summary.addedTrailers).toBe(1);
    expect(merged1.summary.addedMeasurements).toBe(2);
    expect(merged1.summary.addedScenarios).toBe(1);
    expect(merged1.nextVehicles.some((v) => v.id === customVeh.id)).toBe(true);
    expect(merged1.nextCustomTrailers.some((t) => t.id === customTr.id)).toBe(true);

    // Dubbelimport ger 0 dubbletter (allt räknas som skipped)
    const merged2 = mergeFleetBackup(
      {
        vehicles: merged1.nextVehicles,
        customTrailers: merged1.nextCustomTrailers,
        measurements: merged1.nextMeasurements,
        savedScenarios: merged1.nextSavedScenarios,
      },
      parsed.backup!,
    );
    expect(merged2.summary.addedVehicles).toBe(0);
    expect(merged2.summary.skippedVehicles).toBe(1);
    expect(merged2.summary.addedTrailers).toBe(0);
    expect(merged2.summary.skippedTrailers).toBe(1);
    expect(merged2.summary.addedMeasurements).toBe(0);
    expect(merged2.summary.skippedMeasurements).toBe(2);
    expect(merged2.summary.addedScenarios).toBe(0);
    expect(merged2.summary.skippedScenarios).toBe(1);
  });

  it('Åkeribackup (fleetBackup.ts) skyddar inbyggda profiler CMO123/EAO533/TYP6X4 och avvisar trasig JSON/fel schema', () => {
    expect(parseFleetBackupJson('{trasig json', { existingVehicles: BUILTIN_PROFILES, existingTrailers: [] }).backup).toBeNull();
    expect(
      parseFleetBackupJson(JSON.stringify({ schemaVersion: 99, kind: 'stls-fleet-backup' }), {
        existingVehicles: BUILTIN_PROFILES,
        existingTrailers: [],
      }).backup,
    ).toBeNull();

    // Försök att smyga in en modifierad CMO123 i backupen → avvisas med varning, CMO123 orörd
    const tamperedCmo = { ...CMO123, weights: { ...CMO123.weights, kerb_kg: 9999 } };
    const hostile = JSON.stringify({
      schemaVersion: 1,
      kind: 'stls-fleet-backup',
      appVersion: '2.10.0',
      exportedAt: '2026-12-05T10:00:00Z',
      customVehicles: [tamperedCmo],
      customTrailers: [{ bad: true }],
      measurements: [{ vehicleId: 'OKAND_BIL', scaleType: 'axle_scale', uncertainty_kg: 50, axleReadings: {} }],
      savedScenarios: [null],
    });

    const parsed = parseFleetBackupJson(hostile, { existingVehicles: BUILTIN_PROFILES, existingTrailers: [] });
    expect(parsed.errors).toEqual([]);
    expect(parsed.backup).not.toBeNull();
    expect(parsed.backup!.customVehicles).toEqual([]);
    expect(parsed.backup!.customTrailers).toEqual([]);
    expect(parsed.backup!.measurements).toEqual([]);
    expect(parsed.backup!.savedScenarios).toEqual([]);
    expect(parsed.warnings.some((w) => w.includes('CMO123') && w.includes('skyddad'))).toBe(true);
    expect(parsed.warnings.length).toBeGreaterThanOrEqual(4);
  });
});
