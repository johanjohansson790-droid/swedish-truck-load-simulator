/**
 * Testsvit för v2.12.0:
 *  - Egna återanvändbara godsmallar (src/cargo/cargoPresets.ts)
 *  - Fraktsedel-/CSV-/Excel-import & CSV-export (src/cargo/orderImport.ts)
 *  - Smart Hel-ekipagefördelare Bil+Släp & HCT (src/optimizer/trainOptimizer.ts)
 *  - Atomär applyTrainSplit + 1-stegs undo (src/state/store.ts)
 *  - Bakåtkompatibel Åkeribackup med customCargoPresets (src/state/fleetBackup.ts)
 *  - UI SSR-rendering för OrderImportModal, CargoPresetsBar, TrainOptimizerView, OptimizerPanel & DockBar
 */
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  cargoItemToPresetDraft,
  createCustomCargoPreset,
  formatCargoPresetSummary,
  presetToCargoItem,
  sanitizeStoredCargoPresets,
  updateCustomCargoPreset,
  validateCargoPresetDraft,
} from '../src/cargo/cargoPresets';
import {
  exportCargoItemsToCsv,
  parseLocaleNumber,
  parseOrderCsvText,
  SAMPLE_ORDERS,
} from '../src/cargo/orderImport';
import { defaultScenarioFor, makePallet } from '../src/cargo/scenario';
import { optimizeTrainSplit } from '../src/optimizer/trainOptimizer';
import {
  exportFleetBackupJson,
  mergeFleetBackup,
  parseFleetBackupJson,
} from '../src/state/fleetBackup';
import { initHistory, reducer } from '../src/state/store';
import { CargoPresetsBar } from '../src/ui/components/CargoPresetsBar';
import { DockBar } from '../src/ui/components/DockBar';
import { OptimizerPanel } from '../src/ui/components/OptimizerPanel';
import { OrderImportModal } from '../src/ui/components/OrderImportModal';
import { TrainOptimizerView } from '../src/ui/components/TrainOptimizerView';
import { CMO123 } from '../src/vehicles/profiles/CMO123';
import { TYP_DRAGBIL_6X4 } from '../src/vehicles/profiles/TYP_DRAGBIL_6X4';
import { BUILTIN_PROFILES } from '../src/vehicles/registry';

describe('v2.12.0 – Egna godsmallar (cargoPresets.ts)', () => {
  it('validerar rimlighetsgränser och avvisar ogiltiga mått/TP-höjd', () => {
    const errs = validateCargoPresetDraft({
      name: '   ',
      kind: 'EUR',
      length_mm: 50,
      width_mm: 3000,
      height_mm: 1000,
      mass_kg: -5,
      cogHeight_mm: 1500,
      stackable: false,
    });
    expect(errs.length).toBeGreaterThanOrEqual(4);
  });

  it('konverterar markerade kollin (inkl. frys, IBC och stålcoil med okänd klosshöjd null) utan förlust', () => {
    const coil = {
      ...makePallet('COIL', 2600, 0, 0, 'Stålcoil SSAB'),
      wedgeHeight_mm: null as number | null,
      tempZone: 'frozen' as const,
      stackable: false,
    };
    const draft = cargoItemToPresetDraft(coil);
    expect(draft.wedgeHeight_mm).toBeNull();
    expect(draft.tempZone).toBe('frozen');

    const preset = createCustomCargoPreset(draft);
    expect(preset.wedgeHeight_mm).toBeNull();
    expect(formatCargoPresetSummary(preset)).toContain('Frys');

    const spawned = presetToCargoItem(preset, { index: 2, loaded: false, stop: 3 });
    expect(spawned.name).toBe('Stålcoil SSAB #2');
    expect(spawned.mass).toBe(2600);
    expect(spawned.wedgeHeight_mm).toBeNull();
    expect(spawned.tempZone).toBe('frozen');
    expect(spawned.stop).toBe(3);
    expect(spawned.loaded).toBe(false);

    const updated = updateCustomCargoPreset(preset, { ...draft, name: 'Stålcoil 3t', mass_kg: 3000 });
    expect(updated.id).toBe(preset.id);
    expect(updated.createdAt).toBe(preset.createdAt);
    expect(updated.mass_kg).toBe(3000);

    const sanitized = sanitizeStoredCargoPresets([
      updated,
      updated, // dubblett-id ska bort
      { bad: true },
      { ...updated, id: 'bad_cog', cogHeight_mm: 99999 },
    ]);
    expect(sanitized).toHaveLength(1);
    expect(sanitized[0]!.id).toBe(updated.id);
  });
});

describe('v2.12.0 – Fraktsedel-/CSV-/Excel-import & export (orderImport.ts)', () => {
  it('tolkar svensk decimalkomma, tusentalsmellanslag och direkt inklistrad Excel-tabb', () => {
    expect(parseLocaleNumber('1 250,5 kg')).toBeCloseTo(1250.5, 4);
    expect(parseLocaleNumber('1.200,25')).toBeCloseTo(1200.25, 4);

    const tsv = [
      'Namn\tTyp\tAntal\tTotalvikt\tLängd (m)\tBredd (mm)\tStopp\tStapelbar\tTempzon\tEnhet',
      'Kylpall Arla\tEUR\t4\t3 000\t1,2\t800\t1\tja\tkyl\tbil',
      'Skivpaket\tcolli\t2\t2 200\t2,4\t1200\t2\tnej\tnormal\tsläp',
    ].join('\n');

    const res = parseOrderCsvText(tsv);
    expect(res.delimiter).toBe('\t');
    expect(res.hasHeader).toBe(true);
    expect(res.errors).toHaveLength(0);
    expect(res.totalCount).toBe(6);
    expect(res.totalMass_kg).toBe(5200);
    expect(res.items[0]!.mass).toBe(750);
    expect(res.items[0]!.tempZone).toBe('chilled');
    expect(res.items[0]!.stackable).toBe(true);
    expect(res.unitHints[res.items[0]!.id]).toBe('truck');
    expect(res.items[4]!.length).toBeCloseTo(2.4, 3);
    expect(res.unitHints[res.items[4]!.id]).toBe('trailer');
  });

  it('parsar samtliga inbyggda SAMPLE_ORDERS felfritt och klarar CSV-export → återimport', () => {
    for (const s of SAMPLE_ORDERS) {
      const parsed = parseOrderCsvText(s.csv);
      expect(parsed.errors).toEqual([]);
      expect(parsed.totalCount).toBeGreaterThan(0);
      expect(parsed.totalMass_kg).toBeGreaterThan(0);
    }

    const first = parseOrderCsvText(SAMPLE_ORDERS[0]!.csv);
    const csvOut = exportCargoItemsToCsv(
      first.items.map((item, idx) => ({ item, unitTag: idx < 10 ? 'truck' : 'trailer' })),
    );
    expect(csvOut.startsWith('\uFEFF')).toBe(true);

    const roundTrip = parseOrderCsvText(csvOut);
    expect(roundTrip.errors).toEqual([]);
    expect(roundTrip.totalCount).toBe(first.totalCount);
    expect(roundTrip.totalMass_kg).toBe(first.totalMass_kg);
    expect(roundTrip.unitHints[roundTrip.items[0]!.id]).toBe('truck');
    expect(roundTrip.unitHints[roundTrip.items[15]!.id]).toBe('trailer');
  });

  it('rapporterar felrader tydligt utan att tappa övriga giltiga rader', () => {
    const csv = [
      'Namn;Typ;Antal;Vikt (kg);Stopp',
      'Godkänd pall;EUR;3;700;1',
      'Trasig rad;EUR;0;700;1',
      'Saknar vikt;FIN;2;;2',
      'Också godkänd;IND;2;850;2',
    ].join('\n');
    const res = parseOrderCsvText(csv);
    expect(res.totalCount).toBe(5);
    expect(res.rows.filter((r) => r.status === 'error')).toHaveLength(2);
    expect(res.errors.length).toBeGreaterThan(0);
  });
});

describe('v2.12.0 – Smart Hel-ekipagefördelare (trainOptimizer.ts)', () => {
  it('fördelar 24-palls dagligvaruorder lagligt över CMO123 + fullsläp full38 (BK1)', () => {
    const order = parseOrderCsvText(SAMPLE_ORDERS[0]!.csv);
    const res = optimizeTrainSplit({
      mode: 'ekipage',
      truck: CMO123,
      trailerId: 'full38',
      truckItems: [],
      trailerItems: [],
      incomingItems: order.items,
      replaceExisting: true,
      roadClass: 'BK1',
      lifted: [],
    });

    expect(res.evaluated).toBeGreaterThan(0);
    expect(res.plans.length).toBeGreaterThan(0);
    const best = res.plans[0]!;
    expect(best.summary.unplacedCount).toBe(0);
    expect(best.summary.weightsLegal).toBe(true);
    expect(best.summary.totalOverloadKg).toBeLessThanOrEqual(0.5);
    const totalPlaced =
      (best.unitItems.truck?.filter((i) => i.loaded).length ?? 0) +
      (best.unitItems.trailer?.filter((i) => i.loaded).length ?? 0);
    expect(totalPlaced).toBe(order.totalCount);
    expect(best.summary.unitSummaries[0]!.loadedCount).toBeGreaterThan(0);
    expect(best.summary.unitSummaries[1]!.loadedCount).toBeGreaterThan(0);
  });

  it('löser CMO123 + centralaxelsläp box18 bakifrån → framåt med positiv stödlast S återkopplad till dragbilen', () => {
    const items = Array.from({ length: 18 }, (_, k) =>
      makePallet('EUR', 750, 0, 0, `Kärra-order ${k + 1}`),
    );
    const res = optimizeTrainSplit({
      mode: 'ekipage',
      truck: CMO123,
      trailerId: 'box18',
      truckItems: items,
      trailerItems: [],
      roadClass: 'BK1',
      lifted: [],
    });

    expect(res.plans.length).toBeGreaterThan(0);
    const best = res.plans[0]!;
    expect(best.summary.unplacedCount).toBe(0);
    expect(best.summary.weightsLegal).toBe(true);
    expect(best.summary.couplingOk).toBe(true);
    expect(best.summary.couplingLoad_kg).not.toBeNull();
    expect(best.summary.couplingLoad_kg!).toBeGreaterThanOrEqual(50);
    expect(best.ekipageResult?.ekipage.couplingExtraLoads.length).toBeGreaterThan(0);
  });

  it('fördelar 48 EUR-pallar (28,8 t) över 34,5 m A-dubbel HCT (TYP_DRAGBIL_6X4 + adouble34) & B-dubbel (L1 + S2)', () => {
    const hctOrder = parseOrderCsvText(SAMPLE_ORDERS[2]!.csv);
    const resA = optimizeTrainSplit({
      mode: 'hct',
      tractor: TYP_DRAGBIL_6X4,
      presetId: 'adouble34',
      tractorItems: [],
      hctUnitItems: { S1: [], S2: [] },
      incomingItems: hctOrder.items,
      replaceExisting: true,
      roadClass: 'BK4',
      lifted: [],
    });
    expect(resA.plans.length).toBeGreaterThan(0);
    const bestA = resA.plans[0]!;
    expect(bestA.summary.unplacedCount).toBe(0);
    expect(bestA.summary.weightsLegal).toBe(true);
    expect(bestA.summary.driveShare).toBeGreaterThanOrEqual(0.2);
    expect(bestA.summary.couplingLoad_kg!).toBeGreaterThanOrEqual(500);
    // Ärlig proveniens: utan equipmentPremises förblir TSFS 2025:17-utrustning indeterminate
    expect(bestA.summary.legalStatus).toBe('indeterminate');

    // B-dubbel 32 m (L1 + S2 med bakre kingpin-kaskad S2 → L1)
    const bItems = Array.from({ length: 34 }, (_, k) =>
      makePallet('EUR', 750, 0, 0, `B-dubbel pall ${k + 1}`),
    );
    const resB = optimizeTrainSplit({
      mode: 'hct',
      tractor: TYP_DRAGBIL_6X4,
      presetId: 'bdouble32',
      tractorItems: [],
      hctUnitItems: { L1: [], S2: [] },
      incomingItems: bItems,
      replaceExisting: true,
      roadClass: 'BK4',
      lifted: [],
    });
    expect(resB.plans.length).toBeGreaterThan(0);
    const bestB = resB.plans[0]!;
    expect(bestB.summary.unplacedCount).toBe(0);
    expect(bestB.summary.weightsLegal).toBe(true);
    expect(bestB.unitItems.L1?.filter((i) => i.loaded).length ?? 0).toBeGreaterThan(0);
    expect(bestB.unitItems.S2?.filter((i) => i.loaded).length ?? 0).toBeGreaterThan(0);

    // Nordic 26 m (CMO123 + S1)
    const nordicItems = Array.from({ length: 24 }, (_, k) =>
      makePallet('EUR', 700, 0, 0, `Nordic pall ${k + 1}`),
    );
    const resN = optimizeTrainSplit({
      mode: 'hct',
      tractor: CMO123,
      presetId: 'nordic27',
      tractorItems: nordicItems,
      hctUnitItems: { S1: [] },
      roadClass: 'BK4',
      lifted: [],
    });
    expect(resN.plans.length).toBeGreaterThan(0);
    expect(resN.plans[0]!.summary.unplacedCount).toBe(0);
    expect(resN.plans[0]!.summary.weightsLegal).toBe(true);

    // Enkel semitrailer (semi136) har bara 1 lastbar enhet → tydligt besked
    const resSingle = optimizeTrainSplit({
      mode: 'hct',
      tractor: TYP_DRAGBIL_6X4,
      presetId: 'semi136',
      tractorItems: [],
      hctUnitItems: { S1: bItems.slice(0, 10) },
      roadClass: 'BK1',
      lifted: [],
    });
    expect(resSingle.plans).toHaveLength(0);
    expect(resSingle.message).toContain('en lastbar enhet');
  });

  it('flyttar aldrig låsta kollin (fixed: true) och lämnar ärligt överblivet gods på kajen vid överfull order', () => {
    const fixedItem = {
      ...makePallet('EUR', 1200, 0, 0.85, 'Låst specialmaskin'),
      fixed: true,
      loaded: true,
    };
    const movable = Array.from({ length: 14 }, (_, k) => makePallet('EUR', 700, 0, 0, `Fritt ${k + 1}`));
    const res = optimizeTrainSplit({
      mode: 'ekipage',
      truck: CMO123,
      trailerId: 'full38',
      truckItems: [fixedItem, ...movable],
      trailerItems: [],
      roadClass: 'BK1',
      lifted: [],
    });
    expect(res.plans.length).toBeGreaterThan(0);
    const placedFixed = res.plans[0]!.unitItems.truck?.find((i) => i.id === fixedItem.id);
    expect(placedFixed).toBeDefined();
    expect(placedFixed!.u).toBe(0);
    expect(placedFixed!.v).toBe(0.85);
    expect(placedFixed!.fixed).toBe(true);

    // Överfull order (55 EUR-pallar i CMO123 + box12) → inga borttappade kollin, unplacedCount > 0
    const huge = Array.from({ length: 55 }, (_, k) => makePallet('EUR', 300, 0, 0, `Volym ${k + 1}`));
    const resHuge = optimizeTrainSplit({
      mode: 'ekipage',
      truck: CMO123,
      trailerId: 'box12',
      truckItems: [],
      trailerItems: [],
      incomingItems: huge,
      replaceExisting: true,
      roadClass: 'BK1',
      lifted: [],
    });
    expect(resHuge.plans.length).toBeGreaterThan(0);
    const pHuge = resHuge.plans[0]!;
    expect(pHuge.summary.unplacedCount).toBeGreaterThan(0);
    const totalReturned = (pHuge.unitItems.truck?.length ?? 0) + (pHuge.unitItems.trailer?.length ?? 0);
    expect(totalReturned).toBe(55);
  });
});

describe('v2.12.0 – Atomär applyTrainSplit & bakåtkompatibel Åkeribackup', () => {
  it('applyTrainSplit uppdaterar bil + släp i ett enda steg och rullar tillbaka allt i en undo', () => {
    const base = {
      ...defaultScenarioFor('CMO123'),
      trailerId: 'full38' as const,
      trailerItems: [makePallet('EUR', 500, 0, 0, 'Gammalt släpgods')],
    };
    const h0 = initHistory(base);
    const newTruck = [makePallet('EUR', 800, 0, 0, 'Ny bilpall')];
    const newTrailer = [makePallet('EUR', 900, 0, 0, 'Ny släppall')];
    const h1 = reducer(h0, { type: 'applyTrainSplit', truckItems: newTruck, trailerItems: newTrailer });

    expect(h1.past).toHaveLength(1);
    expect(h1.present.items).toHaveLength(1);
    expect(h1.present.items[0]!.name).toBe('Ny bilpall');
    expect(h1.present.trailerItems).toHaveLength(1);
    expect(h1.present.trailerItems![0]!.name).toBe('Ny släppall');

    const hUndo = reducer(h1, { type: 'undo' });
    expect(hUndo.present.items.length).toBe(base.items.length);
    expect(hUndo.present.trailerItems![0]!.name).toBe('Gammalt släpgods');
  });

  it('Åkeribackup är bakåtkompatibel med v2.11 (utan customCargoPresets) och rundresor + dubblettskyddar v2.12 godsmallar', () => {
    const legacyV211 = JSON.stringify({
      schemaVersion: 1,
      kind: 'stls-fleet-backup',
      appVersion: '2.11.0',
      exportedAt: '2026-12-05T10:00:00.000Z',
      customVehicles: [],
      customTrailers: [],
      customSemis: [],
      measurements: [],
      savedScenarios: [],
    });
    const parsedLegacy = parseFleetBackupJson(legacyV211, {
      existingVehicles: BUILTIN_PROFILES,
      existingTrailers: [],
      existingSemis: [],
    });
    expect(parsedLegacy.errors).toEqual([]);
    expect(parsedLegacy.backup?.customCargoPresets).toEqual([]);

    const preset = createCustomCargoPreset({
      name: 'Arla Kylpall 750 kg',
      kind: 'EUR',
      length_mm: 1200,
      width_mm: 800,
      height_mm: 1350,
      mass_kg: 750,
      cogHeight_mm: 650,
      stackable: false,
      tempZone: 'chilled',
    });

    const json = exportFleetBackupJson({
      appVersion: '2.12.0',
      vehicles: BUILTIN_PROFILES,
      customTrailers: [],
      customSemis: [],
      customCargoPresets: [preset],
      measurements: [],
      savedScenarios: [],
    });
    const parsed = parseFleetBackupJson(json, {
      existingVehicles: BUILTIN_PROFILES,
      existingTrailers: [],
      existingSemis: [],
    });
    expect(parsed.errors).toEqual([]);
    expect(parsed.backup?.customCargoPresets).toHaveLength(1);

    const m1 = mergeFleetBackup(
      { vehicles: BUILTIN_PROFILES, customTrailers: [], customSemis: [], customCargoPresets: [], measurements: [], savedScenarios: [] },
      parsed.backup!,
    );
    expect(m1.summary.addedCargoPresets).toBe(1);
    expect(m1.summary.skippedCargoPresets).toBe(0);
    expect(m1.nextCargoPresets).toHaveLength(1);

    // Återimport ska hoppa över dubbletten
    const m2 = mergeFleetBackup(
      { vehicles: BUILTIN_PROFILES, customTrailers: [], customSemis: [], customCargoPresets: m1.nextCargoPresets, measurements: [], savedScenarios: [] },
      parsed.backup!,
    );
    expect(m2.summary.addedCargoPresets).toBe(0);
    expect(m2.summary.skippedCargoPresets).toBe(1);
  });
});

describe('v2.12.0 – UI SSR-rendering', () => {
  it('renderar OrderImportModal, CargoPresetsBar, TrainOptimizerView, OptimizerPanel och DockBar utan fel', () => {
    const preset = createCustomCargoPreset({
      name: 'Byggskiva 2400×1200',
      kind: 'colli',
      length_mm: 2400,
      width_mm: 1200,
      height_mm: 900,
      mass_kg: 1100,
      cogHeight_mm: 450,
      stackable: false,
    });
    const items = [makePallet('EUR', 750, 0, 0, 'Testpall 1')];
    const trainInput = {
      mode: 'ekipage' as const,
      truck: CMO123,
      trailerId: 'full38' as const,
      truckItems: items,
      trailerItems: [],
      roadClass: 'BK1' as const,
      lifted: [],
    };

    const htmlOrder = renderToStaticMarkup(
      createElement(OrderImportModal, {
        activeUnitLabel: 'CMO123 (Dragbil)',
        exportEntries: items.map((item) => ({ item })),
        trainInput,
        onImportToDock: () => {},
        onImportAndLoadActive: () => {},
        onApplyTrainSplit: () => {},
        onClose: () => {},
      }),
    );
    expect(htmlOrder).toContain('Importera fraktsedel / orderlista');
    expect(htmlOrder).toContain('Fördela över hela ekipaget');

    const htmlPresets = renderToStaticMarkup(
      createElement(CargoPresetsBar, {
        presets: [preset],
        selectedItem: items[0]!,
        onSavePreset: () => {},
        onDeletePreset: () => {},
        onSpawnFromPreset: () => {},
      }),
    );
    expect(htmlPresets).toContain('Egna godsmallar (1)');
    expect(htmlPresets).toContain('Byggskiva 2400×1200');

    const htmlTrain = renderToStaticMarkup(
      createElement(TrainOptimizerView, {
        trainInput,
        onApplyPlan: () => {},
      }),
    );
    expect(htmlTrain).toContain('Smart hel-ekipagefördelare');

    const htmlOpt = renderToStaticMarkup(
      createElement(OptimizerPanel, {
        vehicle: CMO123,
        items,
        roadClass: 'BK1',
        lifted: [],
        unitLabel: 'CMO123 (Dragbil)',
        trainInput,
        onApply: () => {},
        onApplyTrainPlan: () => {},
      }),
    );
    expect(htmlOpt).toContain('Hela ekipaget (Auto-split)');

    const htmlDock = renderToStaticMarkup(
      createElement(DockBar, {
        vehicle: CMO123,
        items,
        onSetItems: () => {},
        cargoPresets: [preset],
        onOpenOrderImport: () => {},
      }),
    );
    expect(htmlDock).toContain('Egna godsmallar');
    expect(htmlDock).toContain('Order / CSV');
  });
});
