import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { createElement } from 'react';
import { cargoSpaceOf, defaultScenarioCMO123, makePallet, sanitizeScenario } from '../src/cargo/scenario';
import { evaluateBridgeCrossing, evaluateRouteInspection } from '../src/game/route';
import { buildTestDriveSpec } from '../src/game/testDriveBuilder';
import { optimize } from '../src/optimizer/optimize';
import { lashingPlan } from '../src/physics/lashing';
import { initMultiArticulationState, stepMultiArticulation } from '../src/physics/multiArticulation';
import { resolvePowertrain } from '../src/physics/powertrain';
import { securingAnalysis } from '../src/physics/securing';
import { formatLoadReport } from '../src/report';
import { unloadingPlan } from '../src/unloading';
import { exportFleetBackupJson, mergeFleetBackup, parseFleetBackupJson } from '../src/state/fleetBackup';
import { initHistory, reducer } from '../src/state/store';
import { analyzeHctCombination, resolveHctUnits, weighHctCombination } from '../src/trailerUnit';
import { PrintLoadSheet } from '../src/ui/components/PrintLoadSheet';
import { SemiBuilderForm } from '../src/ui/components/SemiBuilderForm';
import { SemiSideProfileSvg } from '../src/ui/components/SemiSideProfileSvg';
import { TrailerProfilesPanel } from '../src/ui/components/TrailerProfilesPanel';
import { Cache } from '../src/ui/three/modelUtils';
import { buildHctUnits } from '../src/ui/three/trailerModels';
import { validateProfile } from '../src/vehicles/adapter';
import { CMO123 } from '../src/vehicles/profiles/CMO123';
import { TYP_DRAGBIL_6X4 } from '../src/vehicles/profiles/TYP_DRAGBIL_6X4';
import {
  computeSemiLegalGeometryHints,
  createCustomSemiProfile,
  customSemiToArticulatedSpec,
  customSemiToDraft,
  customSemiToProfile,
  defaultSemiDraftForTemplate,
  duplicateBuiltinSemiAsCustom,
  duplicateCustomSemi,
  exportCustomSemiJson,
  parseCustomSemiJson,
  sanitizeStoredCustomSemis,
  updateCustomSemiProfile,
} from '../src/vehicles/semiBuilder';

const noop = () => {};
function makeStubCanvas() {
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
    createLinearGradient: () => grad,
    createRadialGradient: () => grad,
  };
  return { width: 256, height: 256, getContext: () => ctx };
}

const origDoc = globalThis.document;
beforeAll(() => {
  if (typeof globalThis.document === 'undefined') {
    (globalThis as unknown as { document: unknown }).document = {
      createElement: () => makeStubCanvas(),
    };
  }
});
afterAll(() => {
  if (typeof origDoc === 'undefined') {
    delete (globalThis as unknown as { document?: unknown }).document;
  }
});

const makeCustomSemi3Ax = (reg = 'SMX34A', overrides: Partial<ReturnType<typeof defaultSemiDraftForTemplate>> = {}) => {
  const res = createCustomSemiProfile(
    {
      ...defaultSemiDraftForTemplate('semi_3ax_136'),
      registration: reg,
      make: 'Krone',
      model: 'Profi Liner',
      ...overrides,
    },
    [],
  );
  expect(res.errors).toEqual([]);
  expect(res.semi).not.toBeNull();
  return res.semi!;
};

describe('v2.11.0 – Egen Påhängsvagns- & Semitrailerbyggare för 16,5–34,5 m HCT', () => {
  it('bygger alla 3 mallar (3-axl semi, 2-axl city, 3-axl B-link) med exakt axeltara, 3D och flerledsfysik utan NaN', () => {
    const semi3 = makeCustomSemi3Ax('SMX34A');
    const semi2 = createCustomSemiProfile(
      {
        ...defaultSemiDraftForTemplate('semi_2ax_city'),
        registration: 'CTY22B',
        make: 'Schmitz',
        model: 'S.CS City',
      },
      [semi3],
    ).semi!;
    const link3 = createCustomSemiProfile(
      {
        ...defaultSemiDraftForTemplate('link_3ax'),
        registration: 'LNK33C',
        make: 'Närko',
        model: 'Link 7.8',
        liftableFirstAxle: true,
        steeredLastAxleUpTo30kmh: true,
      },
      [semi3, semi2],
    ).semi!;

    for (const [cs, expectedAxles] of [
      [semi3, 3],
      [semi2, 2],
      [link3, 3],
    ] as const) {
      const prof = customSemiToProfile(cs, 'S1');
      expect(validateProfile(prof)).toEqual([]);
      expect(prof.category).toBe('semi_trailer');
      const realAxles = prof.axles.filter((a) => !a.coupling);
      expect(realAxles).toHaveLength(expectedAxles);
      const tareSum = prof.axles.reduce((s, a) => s + a.tare_kg, 0);
      expect(tareSum).toBe(cs.kerb_kg);
    }

    // 2-axlig city-semi ger kortare totallängd i semi136 (~13,9 m istället för ~16,9 m)
    const pallets = Array.from({ length: 12 }, (_, k) =>
      makePallet('EUR', 900, 1.0 + Math.floor(k / 3) * 1.2, 0.05 + (k % 3) * 0.8, `Pall ${k + 1}`),
    );
    const cityAn = analyzeHctCombination({
      tractor: TYP_DRAGBIL_6X4,
      tractorItems: [],
      presetId: 'semi136',
      unitItems: { S1: pallets },
      roadClass: 'BK1',
      lifted: [],
      customSemis: { S1: semi2 },
    });
    expect(cityAn.hasCustomSemis).toBe(true);
    expect(cityAn.allUnitsCustom).toBe(true);
    expect(cityAn.customSemiRegs.S1).toBe('CTY22B');
    expect(cityAn.totalLength_m).toBeLessThan(15.0);
    expect(cityAn.resolvedUnits[0]!.axleCount).toBe(2);

    // B-dubbel med egen link L1 + egen bakre semi S2
    const bDoubleAn = analyzeHctCombination({
      tractor: TYP_DRAGBIL_6X4,
      tractorItems: [],
      presetId: 'bdouble32',
      unitItems: { L1: pallets.slice(0, 6), S2: pallets },
      roadClass: 'BK4',
      routeAllowance: 'hct_345m',
      lifted: [],
      customSemis: { L1: link3, S2: semi3 },
    });
    expect(bDoubleAn.hasCustomSemis).toBe(true);
    expect(bDoubleAn.allUnitsCustom).toBe(true);
    expect(bDoubleAn.customSemiRegs).toEqual({ L1: 'LNK33C', S2: 'SMX34A' });

    // Kontrollvägning, rutt-inspektion & BK2-bro
    const weighed = weighHctCombination({
      tractor: TYP_DRAGBIL_6X4,
      tractorItems: [],
      presetId: 'semi136',
      unitItems: { S1: pallets },
      roadClass: 'BK1',
      lifted: [],
      customSemis: { S1: semi2 },
      seed: 42,
    });
    expect(weighed).not.toBeNull();
    expect(weighed!.weighing.axles.some((a) => a.id === 'S1 B2')).toBe(true);
    expect(weighed!.weighing.axles.some((a) => a.id === 'S1 B3')).toBe(false);

    const insp = evaluateRouteInspection({
      vehicle: TYP_DRAGBIL_6X4,
      remainingTruckItems: [],
      roadClass: 'BK1',
      lifted: [],
      hct: { presetId: 'semi136', unitItems: { S1: pallets }, customSemis: { S1: semi2 } },
    });
    expect(insp.gross_kg).toBeGreaterThan(15000);

    const bridge = evaluateBridgeCrossing({
      vehicle: TYP_DRAGBIL_6X4,
      truckItems: [],
      lifted: [],
      localMaxLength_m: 16.0,
      hct: { presetId: 'semi136', unitItems: { S1: pallets }, customSemis: { S1: semi2 } },
    });
    expect(bridge.localLengthViolation).toBe(false);

    // 3D-bygge + flerledsfysik med egna customUnits
    const cache = new Cache();
    const model = buildHctUnits(cache, 'bdouble32', undefined, bDoubleAn.resolvedUnits);
    expect(model.units).toHaveLength(2);
    let mState = initMultiArticulationState('bdouble32', 0, 0, 0, bDoubleAn.resolvedUnits);
    for (let i = 0; i < 10; i++) {
      const step = stepMultiArticulation(
        mState,
        {
          hitchX: -i * 0.2,
          hitchZ: 0,
          tractorHeading: 0,
          tractorSpeed_ms: 12,
          tractorAy_ms2: 0.4,
          tractorYawRate_rads: 0.03,
          brake: 0,
          mu: 0.8,
          dollyLocked: false,
        },
        bDoubleAn.unitMasses_kg,
        0.02,
        bDoubleAn.resolvedUnits,
      );
      mState = step.state;
      expect(Number.isFinite(step.hitchLongForce_N)).toBe(true);
      expect(Number.isFinite(step.hitchLatForce_N)).toBe(true);
    }
    model.dispose();
  });

  it('upprätthåller strikt proveniens: tomma fält → null/indeterminate, 2,60 m kräver explicit temperaturkontroll och F.1/N-gränser utlöser skarp överlast', () => {
    const semiUnknown260 = makeCustomSemi3Ax('KYL60A', { boxWidth_mm: 2600, isTemperatureControlled: null });
    expect(semiUnknown260.grossTechnical_kg).toBeNull();
    expect(semiUnknown260.techMaxPerAxle_kg).toBeNull();
    expect(semiUnknown260.boxHeight_mm).toBeNull();
    expect(semiUnknown260.isTemperatureControlled).toBeNull();
    expect(semiUnknown260.provenance['weights.grossTechnical_kg']?.status).toBe('unknown');

    // Nordisk 26 m (> 24 m modulsystemet): bredd 2,60 m med okänd temperaturkontroll → indeterminate (aldrig ok!)
    const anUnknown = analyzeHctCombination({
      tractor: CMO123,
      tractorItems: [],
      presetId: 'nordic27',
      unitItems: { S1: [] },
      roadClass: 'BK4',
      routeAllowance: 'hct_345m',
      lifted: [],
      customSemis: { S1: semiUnknown260 },
    });
    expect(anUnknown.hasCustomSemis).toBe(true);
    expect(anUnknown.allUnitsCustom).toBe(false); // Dolly D1 är antaget typfordon!
    const widthCkUnknown = anUnknown.hct.checks.find((c) => c.id === 'hct.width');
    expect(widthCkUnknown?.status).toBe('indeterminate');

    // Med isTemperatureControlled: false på 2,55 m dragbil i A-dubbel → skarp 'over'
    const semiNoThermo = makeCustomSemi3Ax('KYL60B', { boxWidth_mm: 2600, isTemperatureControlled: false });
    const anNoThermo = analyzeHctCombination({
      tractor: TYP_DRAGBIL_6X4,
      tractorItems: [],
      presetId: 'adouble34',
      unitItems: { S1: [], S2: [] },
      roadClass: 'BK4',
      routeAllowance: 'hct_345m',
      lifted: [],
      customSemis: { S2: semiNoThermo },
    });
    expect(anNoThermo.hct.checks.find((c) => c.id === 'hct.width')?.status).toBe('over');

    // Med isTemperatureControlled: true på 2,55 m dragbil i A-dubbel → 'ok'
    const semiThermo = makeCustomSemi3Ax('KYL60C', { boxWidth_mm: 2600, isTemperatureControlled: true });
    const anThermo = analyzeHctCombination({
      tractor: TYP_DRAGBIL_6X4,
      tractorItems: [],
      presetId: 'adouble34',
      unitItems: { S1: [], S2: [] },
      roadClass: 'BK4',
      routeAllowance: 'hct_345m',
      lifted: [],
      customSemis: { S2: semiThermo },
    });
    expect(['ok', 'near']).toContain(anThermo.hct.checks.find((c) => c.id === 'hct.width')?.status);

    // Live-geometrikontroll flaggar kingpin → bakkant > 12,0 m & hörnradie > 2,04 m
    const badHints = computeSemiLegalGeometryHints({
      ...defaultSemiDraftForTemplate('semi_3ax_136'),
      boxLength_mm: 14200,
      frontOverhangFromHitch_mm: 1900,
      boxWidth_mm: 2550,
    });
    expect(badHints.kingpinToRearOk).toBe(false);
    expect(badHints.frontCornerRadiusOk).toBe(false);

    // Skarp teknisk överlast när F.1 sätts lågt
    const semiLowF1 = makeCustomSemi3Ax('LOW18A', { grossTechnical_kg: 18000, techMaxKingpin_kg: 6000 });
    const heavyPallets = Array.from({ length: 15 }, (_, k) =>
      makePallet('EUR', 1000, 1.0 + Math.floor(k / 3) * 1.2, 0.05 + (k % 3) * 0.8, `Pall ${k + 1}`),
    );
    const anOver = analyzeHctCombination({
      tractor: TYP_DRAGBIL_6X4,
      tractorItems: [],
      presetId: 'semi136',
      unitItems: { S1: heavyPallets },
      roadClass: 'BK1',
      lifted: [],
      customSemis: { S1: semiLowF1 },
    });
    expect(anOver.units[0]!.analysis!.evaluation!.technical).toBe('over');
  });

  it('stöder redigering (bevarat id), duplicering från typfordon (null-gränser) & egen profil (nedgraderad proveniens) samt JSON-roundtrip', () => {
    const s1 = makeCustomSemi3Ax('SMX34A');
    const s2 = makeCustomSemi3Ax('SMX99B');

    // Redigera SMX34A → bevarar id, avvisar krock med SMX99B
    const draft1 = customSemiToDraft(s1);
    const dupFail = updateCustomSemiProfile(s1.id, { ...draft1, registration: 'SMX99B' }, [s1, s2]);
    expect(dupFail.semi).toBeNull();
    expect(dupFail.errors.length).toBeGreaterThan(0);

    const updated = updateCustomSemiProfile(s1.id, { ...draft1, grossTechnical_kg: 39000 }, [s1, s2]);
    expect(updated.errors).toEqual([]);
    expect(updated.semi!.id).toBe(s1.id);
    expect(updated.semi!.grossTechnical_kg).toBe(39000);

    // Duplicera inbyggt typfordon → noll påhittade gränser/TSFS-flaggor
    const fromBuiltin = duplicateBuiltinSemiAsCustom('semi136_front', 'FRT11A', [s1]);
    expect(fromBuiltin.errors).toEqual([]);
    expect(fromBuiltin.semi!.grossTechnical_kg).toBeNull();
    expect(fromBuiltin.semi!.liftableFirstAxle).toBeNull();
    expect(fromBuiltin.semi!.steeredLastAxleUpTo30kmh).toBeNull();

    // Duplicera egen med 'verified'-proveniens → nedgraderas till 'preliminary'
    const verifiedSource = {
      ...s1,
      provenance: { ...s1.provenance, 'weights.kerb_kg': { status: 'verified' as const, source: 'Test' } },
    };
    const dupCustom = duplicateCustomSemi(verifiedSource, 'CPY77D', [s1]);
    expect(dupCustom.errors).toEqual([]);
    expect(dupCustom.semi!.provenance['weights.kerb_kg']?.status).toBe('preliminary');

    // JSON export / import / sanitize
    const json = exportCustomSemiJson(updated.semi!);
    const parsed = parseCustomSemiJson(json, []);
    expect(parsed.errors).toEqual([]);
    expect(parsed.semi!.registration).toBe('SMX34A');
    expect(parsed.semi!.grossTechnical_kg).toBe(39000);

    const sanitized = sanitizeStoredCustomSemis([updated.semi!, { bad: true }, null]);
    expect(sanitized).toHaveLength(1);
    expect(sanitized[0]!.id).toBe(s1.id);
  });

  it('hanterar scenario-sanering, setHctSlotSemi-reducer och bakåtkompatibel Åkeribackup (v2.10.0 ↔ v2.11.0)', () => {
    const semi = makeCustomSemi3Ax('SMX34A');
    const base = defaultScenarioCMO123();

    // Reducer setHctPreset + setHctSlotSemi
    let h = initHistory(base);
    h = reducer(h, { type: 'setHctPreset', presetId: 'adouble34', customSemiIds: { S1: semi.id } });
    expect(h.present.customSemiIds).toEqual({ S1: semi.id });
    h = reducer(h, { type: 'setHctSlotSemi', slotId: 'S2', semiId: semi.id });
    expect(h.present.customSemiIds).toEqual({ S1: semi.id, S2: semi.id });
    h = reducer(h, { type: 'setHctSlotSemi', slotId: 'S1', semiId: null });
    expect(h.present.customSemiIds).toEqual({ S2: semi.id });

    // sanitizeScenario: giltigt behålls, okänt rensas med varning
    const okScen = sanitizeScenario(
      { ...h.present, hctPresetId: 'semi136', customSemiIds: { S1: semi.id } },
      { validVehicleIds: ['CMO123'], validCustomSemiIds: [semi.id] },
    );
    expect(okScen.scenario?.customSemiIds).toEqual({ S1: semi.id });
    expect(okScen.warnings).toEqual([]);

    const badScen = sanitizeScenario(
      { ...h.present, hctPresetId: 'semi136', customSemiIds: { S1: 'MISSING99' } },
      { validVehicleIds: ['CMO123'], validCustomSemiIds: [semi.id] },
    );
    expect(badScen.scenario?.customSemiIds).toBeNull();
    expect(badScen.warnings.some((w) => w.includes('MISSING99'))).toBe(true);

    // FleetBackup v2.11.0 roundtrip inkl. customSemis
    const backupJson = exportFleetBackupJson({
      appVersion: '2.11.0',
      vehicles: [CMO123],
      customTrailers: [],
      customSemis: [semi],
      measurements: [],
      savedScenarios: [okScen.scenario!],
    });
    const parsed = parseFleetBackupJson(backupJson, { existingVehicles: [CMO123], existingTrailers: [], existingSemis: [] });
    expect(parsed.errors).toEqual([]);
    expect(parsed.backup?.customSemis).toHaveLength(1);
    const merged = mergeFleetBackup(
      { vehicles: [CMO123], customTrailers: [], customSemis: [], measurements: [], savedScenarios: [] },
      parsed.backup!,
      parsed.warnings,
    );
    expect(merged.summary.addedSemis).toBe(1);
    expect(merged.nextCustomSemis[0]!.registration).toBe('SMX34A');

    // Bakåtkompatibilitet: v2.10.0-backup utan customSemis-fältet importeras helt felfritt
    const legacyObj = JSON.parse(backupJson) as Record<string, unknown>;
    delete legacyObj.customSemis;
    legacyObj.savedScenarios = [];
    const parsedLegacy = parseFleetBackupJson(JSON.stringify(legacyObj), {
      existingVehicles: [CMO123],
      existingTrailers: [],
    });
    expect(parsedLegacy.errors).toEqual([]);
    expect(parsedLegacy.backup?.customSemis).toEqual([]);
  });

  it('renderar 2D-ritning, formulär, Släpprofiler-segment, .txt-rapport & A4-lastblad med ärlig proveniensmärkning', () => {
    const semi = makeCustomSemi3Ax('SMX34A', { boxWidth_mm: 2600, isTemperatureControlled: true });
    const pallets = Array.from({ length: 6 }, (_, k) =>
      makePallet('EUR', 900, 1.0 + Math.floor(k / 3) * 1.2, 0.05 + (k % 3) * 0.8, `Pall ${k + 1}`),
    );

    // 1. Ren egen semi (semi136) → EGEN PÅHÄNGSVAGN – SPARAD LOKALT
    const soloSemiAn = analyzeHctCombination({
      tractor: TYP_DRAGBIL_6X4,
      tractorItems: [],
      presetId: 'semi136',
      unitItems: { S1: pallets },
      roadClass: 'BK1',
      lifted: [],
      customSemis: { S1: semi },
    });
    const sec = securingAnalysis([], cargoSpaceOf(TYP_DRAGBIL_6X4), { mu: 0.3, body: 'XL' });
    const lashing = lashingPlan([], cargoSpaceOf(TYP_DRAGBIL_6X4), sec, { stf_daN: 500 });
    const unload = unloadingPlan(TYP_DRAGBIL_6X4, [], { roadClass: 'BK1', lifted: [] });
    const reportSolo = formatLoadReport({
      version: '2.11.0',
      scenarioName: 'Test Semi',
      vehicle: TYP_DRAGBIL_6X4,
      roadClass: 'BK1',
      lifted: [],
      items: [],
      analysis: soloSemiAn.tractorAnalysis,
      securing: sec,
      lashing,
      stf_daN: 500,
      needsFrictionCertificate: false,
      unload,
      hctAnalysis: soloSemiAn,
      hctUnitItems: { S1: pallets },
    });
    expect(reportSolo).toContain('SMX34A (EGEN PÅHÄNGSVAGN – SPARAD LOKALT)');
    expect(reportSolo).not.toContain('ANTAGNA TYPSLÄP – EJ REGISTRERADE FORDON');

    const sheetSolo = renderToStaticMarkup(
      createElement(PrintLoadSheet, {
        version: '2.11.0',
        scenarioName: 'Test Semi',
        vehicle: TYP_DRAGBIL_6X4,
        roadClass: 'BK1',
        lifted: [],
        items: [],
        analysis: soloSemiAn.tractorAnalysis,
        securing: sec,
        lashing,
        stf_daN: 500,
        needsFrictionCertificate: false,
        unload,
        hctAnalysis: soloSemiAn,
        hctUnitItems: { S1: pallets },
        onClose: () => {},
      }),
    );
    expect(sheetSolo).toContain('SMX34A (EGEN PÅHÄNGSVAGN – SPARAD LOKALT)');

    // 2. Hybrid (Nordisk 26 m: antagen dolly D1 + egen semi SMX34A) → EGEN PÅHÄNGSVAGN + ANTAGNA TYPENHETER
    const hybridAn = analyzeHctCombination({
      tractor: CMO123,
      tractorItems: [],
      presetId: 'nordic27',
      unitItems: { S1: pallets },
      roadClass: 'BK4',
      routeAllowance: 'hct_345m',
      lifted: [],
      customSemis: { S1: semi },
    });
    const reportHybrid = formatLoadReport({
      version: '2.11.0',
      scenarioName: 'Test Nordisk',
      vehicle: CMO123,
      roadClass: 'BK4',
      lifted: [],
      items: [],
      analysis: hybridAn.tractorAnalysis,
      securing: sec,
      lashing,
      stf_daN: 500,
      needsFrictionCertificate: false,
      unload,
      hctAnalysis: hybridAn,
      hctUnitItems: { S1: pallets },
    });
    expect(reportHybrid).toContain('EGEN PÅHÄNGSVAGN + ANTAGNA TYPENHETER');
    expect(reportHybrid).toContain('[EGEN · SMX34A]');
    expect(reportHybrid).toContain('[antaget typfordon]');

    // 3. UI SSR: 2D SVG, Formulär & Släpprofiler-panel
    const svgHtml = renderToStaticMarkup(createElement(SemiSideProfileSvg, { spec: semi }));
    expect(svgHtml).toContain('KP');
    expect(svgHtml).toContain('B1');
    expect(svgHtml).toContain('B3');
    expect(svgHtml).toContain('(ej angivet)');

    const formHtml = renderToStaticMarkup(
      createElement(SemiBuilderForm, {
        existingSemis: [semi],
        initialSemi: semi,
        onSave: () => {},
        onCancel: () => {},
      }),
    );
    expect(formHtml).toContain('Redigera egen påhängsvagn – SMX34A');
    expect(formHtml).toContain('Spara ändringar');

    const panelHtml = renderToStaticMarkup(
      createElement(TrailerProfilesPanel, {
        customTrailers: [],
        activeCustomTrailerId: null,
        canAttach: false,
        onCreateTrailer: () => {},
        onAttachTrailer: () => {},
        onDeleteTrailer: () => {},
        customSemis: [semi],
        initialSection: 'semi',
        isTractor: true,
        onAttachSemi: () => {},
      }),
    );
    expect(panelHtml).toContain('Påhängsvagnar / Semi (1)');
    expect(panelHtml).toContain('SMX34A');
    expect(panelHtml).toContain('Koppla som 16,9 m Semi');
  });

  it('optimerar pallplacering på egen 3-axlig påhängsvagn med positiv kingpinlast U och bygger TestDriveSpec', () => {
    const semi = makeCustomSemi3Ax('OPT88K');
    const prof = customSemiToProfile(semi, 'S1');
    const pallets = Array.from({ length: 12 }, (_, k) =>
      makePallet('EUR', 950, 0, 0, `Pall ${k + 1}`),
    );
    const optRes = optimize({
      vehicle: prof,
      items: pallets,
      roadClass: 'BK1',
      lifted: [],
      couplingBounds: { minKg: 500, maxKg: 14000 },
    });
    expect(optRes.plans.length).toBeGreaterThan(0);
    expect(optRes.plans[0]!.metrics.couplingKind).toBe('kingpin');
    expect(optRes.plans[0]!.metrics.couplingLoadKg).toBeGreaterThanOrEqual(500);

    // Kontrollera resolveHctUnits + buildTestDriveSpec
    const resolved = resolveHctUnits('semi136', { S1: semi });
    expect(resolved).toHaveLength(1);
    expect(resolved[0]!.label).toContain('OPT88K');
    expect(customSemiToArticulatedSpec(semi, 'S1').boxLength_m).toBeCloseTo(13.55, 2);

    const hctAn = analyzeHctCombination({
      tractor: TYP_DRAGBIL_6X4,
      tractorItems: [],
      presetId: 'semi136',
      unitItems: { S1: optRes.plans[0]!.items },
      roadClass: 'BK1',
      lifted: [],
      customSemis: { S1: semi },
    });
    const td = buildTestDriveSpec({
      driveId: 1,
      vehicle: TYP_DRAGBIL_6X4,
      scenario: {
        ...defaultScenarioCMO123(),
        vehicleId: TYP_DRAGBIL_6X4.id,
        items: [],
        hctPresetId: 'semi136',
        customSemiIds: { S1: semi.id },
        hctUnitItems: { S1: optRes.plans[0]!.items },
      },
      resolvedPowertrain: resolvePowertrain(TYP_DRAGBIL_6X4),
      lifted: [],
      roadMu: 0.8,
      cargoMu: 0.3,
      securing: securingAnalysis([], cargoSpaceOf(TYP_DRAGBIL_6X4), { mu: 0.3, body: 'XL' }),
      lashed: new Set(),
      mission: null,
      missionExtras: [],
      ekipage: null,
      customSemis: { S1: semi },
      hctAnalysis: hctAn,
      hctPremises: null,
      selectedRouteId: 'kaj_till_kund',
      routeEventsEnabled: false,
      routeSecuring: { frictionId: 'wood', body: 'XL', lashOn: false, stf_daN: 500, lc_daN: 2000, deformable: false, bar: null, loop: null },
      activeContract: null,
      fleetTreadDepth_mm: null,
    });
    expect(td.spec.hctUnitSpecs).toHaveLength(1);
    expect(td.spec.routeCustomSemis?.S1?.registration).toBe('OPT88K');
  });

  it('flaggar ärligt "kan inte fastställas" i TSFS 2025:17 15 § när egen S1 i A-dubbel saknar bakre kopplingsläge', () => {
    const semiNoRear = makeCustomSemi3Ax('ADB15A', { hitchToRearCoupling_mm: null });
    const an = analyzeHctCombination({
      tractor: TYP_DRAGBIL_6X4,
      tractorItems: [],
      presetId: 'adouble34',
      unitItems: { S1: [], S2: [] },
      roadClass: 'BK4',
      routeAllowance: 'hct_345m',
      lifted: [],
      customSemis: { S1: semiNoRear },
    });
    expect(an.hasCustomSemis).toBe(true);
    expect(an.allUnitsCustom).toBe(false);
    const ck15 = an.hct.checks.find((c) => c.id === 'tsfs2025.15.frontSemiLastAxleToCoupling');
    expect(ck15?.status).toBe('indeterminate');
    // 3D-fysiken faller trots det tillbaka på fysikaliskt kopplingsavstånd och ger 0 NaN
    const st0 = initMultiArticulationState('adouble34', 0, 0, 0, an.resolvedUnits);
    const step = stepMultiArticulation(
      st0,
      {
        hitchX: 0,
        hitchZ: 0,
        tractorHeading: 0,
        tractorSpeed_ms: 10,
        tractorAy_ms2: 0.2,
        tractorYawRate_rads: 0.01,
        brake: 0,
        mu: 0.8,
        dollyLocked: false,
      },
      an.unitMasses_kg,
      0.02,
      an.resolvedUnits,
    );
    expect(Number.isFinite(step.hitchLongForce_N)).toBe(true);
    expect(Number.isFinite(step.hitchLatForce_N)).toBe(true);
  });

  it('optimerar pallplacering även på egen 2-axlig city-påhängsvagn med positiv kingpinlast U', () => {
    const citySemi = createCustomSemiProfile(
      {
        ...defaultSemiDraftForTemplate('semi_2ax_city'),
        registration: 'CTY90M',
        make: 'Schmitz',
        model: 'S.CS City',
      },
      [],
    ).semi!;
    const prof = customSemiToProfile(citySemi, 'S1');
    const pallets = Array.from({ length: 8 }, (_, k) => makePallet('EUR', 900, 0, 0, `City ${k + 1}`));
    const res = optimize({
      vehicle: prof,
      items: pallets,
      roadClass: 'BK1',
      lifted: [],
      couplingBounds: { minKg: 500, maxKg: 12000 },
    });
    expect(res.plans.length).toBeGreaterThan(0);
    expect(res.plans[0]!.metrics.isTrailer).toBe(true);
    expect(res.plans[0]!.metrics.couplingKind).toBe('kingpin');
    expect(res.plans[0]!.metrics.couplingLoadKg).toBeGreaterThanOrEqual(500);
  });
});
