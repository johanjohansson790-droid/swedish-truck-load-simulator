import { describe, expect, it } from 'vitest';
import { analyze } from '../src/analysis';
import { createCustomCargoPreset, updateCustomCargoPreset } from '../src/cargo/cargoPresets';
import { checkPlacement } from '../src/cargo/collision';
import { defaultDoubleDeck, type DoubleDeckConfig } from '../src/cargo/doubleDeck';
import { exportCargoItemsToCsv, parseOrderCsvText } from '../src/cargo/orderImport';
import { cargoSpaceOf, defaultScenarioFor, makePallet } from '../src/cargo/scenario';
import { defaultThermoWall, thermoWallSpan, type ThermoWallConfig } from '../src/cargo/thermoWall';
import { optimize } from '../src/optimizer/optimize';
import { optimizeTrainSplit } from '../src/optimizer/trainOptimizer';
import { lashingPlan } from '../src/physics/lashing';
import { securingAnalysis } from '../src/physics/securing';
import { shiftRemedy } from '../src/remedy';
import { formatLoadReport, type UnitSecuringSummary } from '../src/report';
import { initHistory, reducer } from '../src/state/store';
import { analyzeEkipage, analyzeHctCombination, hctUnitProfile, resolveHctUnits, trailerProfile } from '../src/trailerUnit';
import { unloadingPlan } from '../src/unloading';
import { CMO123 } from '../src/vehicles/profiles/CMO123';
import { TYP_DRAGBIL_6X4 } from '../src/vehicles/profiles/TYP_DRAGBIL_6X4';

describe('v2.13.0: HCT-/Släp-paritet, Hel-ekipage Lastsäkring & Termo-/Plan 2-Optimerare', () => {
  describe('1. store.ts — moveItemAnyUnit (S1↔S2, truck↔S1, truck↔trailer) + undo/redo', () => {
    it('flyttar kolli mellan HCT-enheter S1 ↔ S2 atomiskt med fungerande undo/redo', () => {
      const p1 = makePallet('EUR', 900, 1.5, 0.2, 'S1 Pall 1');
      const p2 = makePallet('EUR', 850, 1.5, 0.2, 'S2 Pall 1');
      const base = {
        ...defaultScenarioFor('TYP6X4'),
        items: [],
        hctPresetId: 'adouble34' as const,
        hctUnitItems: { S1: [p1], S2: [p2] },
      };
      let h = initHistory(base);
      h = reducer(h, { type: 'moveItemAnyUnit', id: p1.id, fromUnit: 'S1', toUnit: 'S2' });
      expect(h.present.hctUnitItems?.S1).toHaveLength(0);
      expect(h.present.hctUnitItems?.S2).toHaveLength(2);
      const moved = h.present.hctUnitItems!.S2!.find((i) => i.id === p1.id)!;
      expect(moved.loaded).toBe(false);
      expect(moved.u).toBe(0);

      // Ångra återställer exakt
      h = reducer(h, { type: 'undo' });
      expect(h.present.hctUnitItems?.S1).toHaveLength(1);
      expect(h.present.hctUnitItems?.S2).toHaveLength(1);
      expect(h.present.hctUnitItems!.S1![0]!.loaded).toBe(true);

      // Gör om flyttar igen
      h = reducer(h, { type: 'redo' });
      expect(h.present.hctUnitItems?.S1).toHaveLength(0);
      expect(h.present.hctUnitItems?.S2).toHaveLength(2);
    });

    it('flyttar kolli mellan dragbil (truck) och påhängsvagn S1 i nordic27', () => {
      const pTruck = makePallet('EUR', 750, 1.2, 0.2, 'Bilpall');
      const base = {
        ...defaultScenarioFor('CMO123'),
        items: [pTruck],
        hctPresetId: 'nordic27' as const,
        hctUnitItems: { S1: [] },
      };
      let h = initHistory(base);
      h = reducer(h, { type: 'moveItemAnyUnit', id: pTruck.id, fromUnit: 'truck', toUnit: 'S1' });
      expect(h.present.items).toHaveLength(0);
      expect(h.present.hctUnitItems?.S1).toHaveLength(1);
      expect(h.present.hctUnitItems?.S1?.[0]?.loaded).toBe(false);

      // Tillbaka till truck
      h = reducer(h, { type: 'moveItemAnyUnit', id: pTruck.id, fromUnit: 'S1', toUnit: 'truck' });
      expect(h.present.items).toHaveLength(1);
      expect(h.present.hctUnitItems?.S1).toHaveLength(0);
    });
  });

  describe('2. remedy.ts — shiftRemedy med thermoWall, couplingBounds & HCT-enhet', () => {
    it('flyttar aldrig gods genom en aktiv termovägg vid åtgärdsförslag', () => {
      const tw: ThermoWallConfig = {
        ...defaultThermoWall(CMO123.cargoSpace.length_mm / 1000, true),
        u_m: 3.6,
      };
      // Tunga pallar långt fram så framaxeln blir överbelastad
      const items = Array.from({ length: 6 }, (_, i) =>
        makePallet('EUR', 2200, 0.05 + Math.floor(i / 2) * 1.2, 0.1 + (i % 2) * 0.9, `Fram ${i + 1}`),
      );
      const rem = shiftRemedy(CMO123, items, { roadClass: 'BK1', lifted: [], thermoWall: tw });
      const chosen = rem?.recommended ?? rem?.minimal ?? null;
      if (chosen) {
        const shifted = items.map((it) => (it.loaded ? { ...it, u: it.u + chosen.shift } : it));
        const probs = checkPlacement(shifted, cargoSpaceOf(CMO123), { thermoWall: tw }).filter(
          (m) => m.kind !== 'invalid_dimensions',
        );
        expect(probs).toHaveLength(0);
      }
    });

    it('respekterar couplingBounds (positiv stödlast S) på centralaxelsläp', () => {
      const tr = trailerProfile('box18');
      // Pallar längst bak ger negativ/låg stödlast S eller bakre överlast
      const items = Array.from({ length: 8 }, (_, i) =>
        makePallet('EUR', 1400, 3.8 + Math.floor(i / 3) * 1.2, 0.05 + (i % 3) * 0.8, `Släp ${i + 1}`),
      );
      const rem = shiftRemedy(tr, items, {
        roadClass: 'BK1',
        lifted: [],
        couplingBounds: { minKg: 50, maxKg: 1000 },
      });
      const chosen = rem?.recommended ?? rem?.minimal ?? null;
      if (chosen) {
        const shifted = items.map((it) => (it.loaded ? { ...it, u: it.u + chosen.shift } : it));
        const an = analyze(tr, shifted, { roadClass: 'BK1', lifted: [], samples: 0 });
        const k = an.axles.find((a) => a.id === 'K');
        expect(k?.load ?? 0).toBeGreaterThanOrEqual(50);
        expect(k?.load ?? 0).toBeLessThanOrEqual(1000);
      }
    });
  });

  describe('3. report.ts — Hel-ekipage lastsäkring för Bil+Släp och skåplös Dragbil+HCT', () => {
    it('redovisar både dragbilens och släpets TSFS 2017:25-lastsäkring i textrapporten', () => {
      const truckItems = [makePallet('EUR', 900, 0.5, 0.2, 'Bilpall')];
      const trailerItems = [makePallet('ROLL_LY', 1400, 2.0, 0.5, 'Släprulle')];
      const res = analyzeEkipage({
        truck: CMO123,
        truckItems,
        trailerId: 'box18',
        trailerItems,
        roadClass: 'BK1',
        lifted: [],
        samples: 0,
      });
      const truckSec = securingAnalysis(truckItems, cargoSpaceOf(CMO123), { mu: 0.3, body: 'XL' });
      const truckLash = lashingPlan(truckItems, cargoSpaceOf(CMO123), truckSec, { stf_daN: 250 });
      const trSpace = cargoSpaceOf(res.ekipage.trailerProfile);
      const trSec = securingAnalysis(trailerItems, trSpace, { mu: 0.3, body: 'XL' });
      const trLash = lashingPlan(trailerItems, trSpace, trSec, { stf_daN: 250 });
      const trailerSecuring: UnitSecuringSummary = {
        unitId: 'trailer',
        label: res.ekipage.trailerProfile.model,
        items: trailerItems,
        securing: trSec,
        lashing: trLash,
        unload: unloadingPlan(res.ekipage.trailerProfile, trailerItems, { roadClass: 'BK1', lifted: [] }),
      };

      const txt = formatLoadReport({
        version: '2.13.0',
        scenarioName: 'Bil + Släp Test',
        vehicle: CMO123,
        roadClass: 'BK1',
        lifted: [],
        items: truckItems,
        analysis: res.truckAnalysis,
        securing: truckSec,
        lashing: truckLash,
        stf_daN: 250,
        needsFrictionCertificate: false,
        unload: unloadingPlan(CMO123, truckItems, { roadClass: 'BK1', lifted: [] }),
        trailerSecuring,
        ekipage: res.ekipage,
        trailerItems,
      });

      expect(txt).toContain(`Lastsäkring – ${res.ekipage.trailerProfile.model}`);
      expect(txt).toContain('Rullande 8 § Släprulle');
    });

    it('summerar HCT-enheternas spännband i sektion 3 när dragbilen är skåplös (TYP6X4 + A-dubbel)', () => {
      const s1Items = [makePallet('EUR', 1000, 3.0, 0.8, 'S1 Fristående'), makePallet('ROLL_LY', 1200, 6.0, 0.8, 'S1 Rulle')];
      const s2Items = [makePallet('EUR', 1000, 4.0, 0.8, 'S2 Fristående')];
      const hct = analyzeHctCombination({
        tractor: TYP_DRAGBIL_6X4,
        tractorItems: [],
        presetId: 'adouble34',
        unitItems: { S1: s1Items, S2: s2Items },
        roadClass: 'BK4',
        routeAllowance: 'hct_345m',
        lifted: [],
        samples: 0,
      });

      const emptySec = securingAnalysis([], cargoSpaceOf(TYP_DRAGBIL_6X4), { mu: 0.3, body: 'XL' });
      const emptyLash = lashingPlan([], cargoSpaceOf(TYP_DRAGBIL_6X4), emptySec, { stf_daN: 250 });

      const hctUnitSecurings: UnitSecuringSummary[] = hct.units
        .filter((u) => u.profile !== null)
        .map((u) => {
          const list = u.spec.id === 'S1' ? s1Items : s2Items;
          const sp = cargoSpaceOf(u.profile!);
          const sec = securingAnalysis(list, sp, { mu: 0.3, body: 'XL' });
          const lash = lashingPlan(list, sp, sec, { stf_daN: 250 });
          return {
            unitId: u.spec.id,
            label: `${u.spec.id} – ${u.spec.label}`,
            items: list,
            securing: sec,
            lashing: lash,
            unload: unloadingPlan(u.profile!, list, { roadClass: 'BK4', lifted: [] }),
          };
        });

      const expectedTotal = hctUnitSecurings.reduce((s, u) => s + u.lashing.total, 0);
      expect(expectedTotal).toBeGreaterThan(0);

      const txt = formatLoadReport({
        version: '2.13.0',
        scenarioName: 'HCT A-dubbel Test',
        vehicle: TYP_DRAGBIL_6X4,
        roadClass: 'BK4',
        lifted: [],
        items: [],
        analysis: hct.tractorAnalysis,
        securing: emptySec,
        lashing: emptyLash,
        stf_daN: 250,
        needsFrictionCertificate: false,
        unload: unloadingPlan(TYP_DRAGBIL_6X4, [], { roadClass: 'BK4', lifted: [] }),
        hctUnitSecurings,
        hctAnalysis: hct,
        hctUnitItems: { S1: s1Items, S2: s2Items },
      });

      expect(txt).toContain(`Samlad surrningsplan (HCT): Totalt ${expectedTotal} spännband`);
      expect(txt).toContain('Lastsäkring – S1 –');
      expect(txt).toContain('Lastsäkring – S2 –');
      expect(txt).toContain('Rullande 8 § S1 Rulle');
    });
  });

  describe('4. optimize.ts — Termovägg & Plan 2 (Dubbeldäck)', () => {
    it('respekterar aktiv termovägg och separerar frys/kyl i respektive temperaturzon', () => {
      const tw: ThermoWallConfig = {
        ...defaultThermoWall(CMO123.cargoSpace.length_mm / 1000, true),
        u_m: 3.7,
        frontZone: 'frozen',
        rearZone: 'chilled',
      };
      const items = [
        ...Array.from({ length: 4 }, (_, i) => ({
          ...makePallet('EUR', 700, 0, 0, `Frys ${i + 1}`),
          tempZone: 'frozen' as const,
        })),
        ...Array.from({ length: 4 }, (_, i) => ({
          ...makePallet('EUR', 650, 0, 0, `Kyl ${i + 1}`),
          tempZone: 'chilled' as const,
        })),
      ];

      const res = optimize({
        vehicle: CMO123,
        items,
        roadClass: 'BK1',
        lifted: [],
        thermoWall: tw,
      });

      expect(res.plans.length).toBeGreaterThan(0);
      const span = thermoWallSpan(tw);
      for (const plan of res.plans) {
        const probs = checkPlacement(plan.items, cargoSpaceOf(CMO123), { thermoWall: tw }).filter(
          (m) => m.kind !== 'invalid_dimensions',
        );
        expect(probs).toHaveLength(0);
        for (const it of plan.items.filter((x) => x.loaded)) {
          const lu = it.rotated ? it.width : it.length;
          const overlapsWall = it.u < span.u1 - 1e-4 && it.u + lu > span.u0 + 1e-4;
          expect(overlapsWall).toBe(false);
        }
      }
      // Minst en plan ska ha separerat frys fram och kyl bak
      const hasZoneSplit = res.plans.some((p) => {
        const frozenFront = p.items.filter((i) => i.tempZone === 'frozen').every((i) => i.u + (i.rotated ? i.width : i.length) <= span.u0 + 1e-3);
        const chilledRear = p.items.filter((i) => i.tempZone === 'chilled').every((i) => i.u >= span.u1 - 1e-3);
        return frozenFront && chilledRear;
      });
      expect(hasZoneSplit).toBe(true);
    });

    it('använder Plan 2 (dubbeldäck) när kolliantalet inte ryms enbart på golvet', () => {
      const dd: DoubleDeckConfig = defaultDoubleDeck(CMO123.cargoSpace.length_mm / 1000, true);
      // CMO123 rymmer 18 EUR på golvet; 22 låga pallar (1,10 m höga) kräver Plan 2!
      const items = Array.from({ length: 22 }, (_, i) => ({
        ...makePallet('EUR', 420, 0, 0, `Dubbeldäck ${i + 1}`),
        height: 1.1,
        cogHeight: 0.55,
      }));
      const res = optimize({
        vehicle: CMO123,
        items,
        roadClass: 'BK1',
        lifted: [],
        doubleDeck: dd,
      });

      expect(res.plans.length).toBeGreaterThan(0);
      const plan2 = res.plans.find((p) => p.items.some((i) => i.loaded && i.w > 0.05));
      expect(plan2).toBeDefined();
      const probs = checkPlacement(plan2!.items, cargoSpaceOf(CMO123), { doubleDeck: dd }).filter(
        (m) => m.kind !== 'invalid_dimensions',
      );
      expect(probs).toHaveLength(0);
      expect(plan2!.items.filter((i) => i.loaded)).toHaveLength(22);
    });
  });

  describe('5. trainOptimizer.ts — Hel-ekipagefördelare med termovägg', () => {
    it('respekterar aktiv termovägg på dragbilen vid auto-split Bil + Släp', () => {
      const tw: ThermoWallConfig = {
        ...defaultThermoWall(CMO123.cargoSpace.length_mm / 1000, true),
        u_m: 3.6,
        frontZone: 'frozen',
        rearZone: 'chilled',
      };
      const incoming = Array.from({ length: 16 }, (_, i) => ({
        ...makePallet('EUR', 650, 0, 0, `Order ${i + 1}`),
        tempZone: i < 8 ? ('frozen' as const) : ('chilled' as const),
      }));
      const res = optimizeTrainSplit({
        mode: 'ekipage',
        truck: CMO123,
        trailerId: 'box18',
        truckItems: [],
        trailerItems: [],
        roadClass: 'BK1',
        lifted: [],
        truckThermoWall: tw,
        incomingItems: incoming,
        replaceExisting: true,
      });
      expect(res.plans.length).toBeGreaterThan(0);
      const best = res.plans[0]!;
      const truckProbs = checkPlacement(best.unitItems.truck ?? [], cargoSpaceOf(CMO123), {
        thermoWall: tw,
      }).filter((m) => m.kind !== 'invalid_dimensions');
      expect(truckProbs).toHaveLength(0);
    });
  });

  describe('6. CSV Enhet-rundresa & Redigera egen godsmall', () => {
    it('bevarar Enhet-kolumnen vid export → import för Bil + Släp och HCT S1/S2', () => {
      const pA = makePallet('EUR', 750, 0.5, 0.2, 'Bilgods');
      const pB = makePallet('FIN', 680, 1.0, 0.2, 'Släpgods');
      const csv = exportCargoItemsToCsv([
        { item: pA, unitTag: 'truck' },
        { item: pB, unitTag: 'trailer' },
      ]);
      const parsed = parseOrderCsvText(csv);
      expect(parsed.items).toHaveLength(2);
      expect(Object.values(parsed.unitHints)).toEqual(['truck', 'trailer']);

      const s1Spec = resolveHctUnits('adouble34').find((u) => u.id === 'S1')!;
      const s1Prof = hctUnitProfile(s1Spec);
      expect(s1Prof).not.toBeNull();
      const csvHct = exportCargoItemsToCsv([
        { item: pA, unitTag: 'S1' },
        { item: pB, unitTag: 'S2' },
      ]);
      const parsedHct = parseOrderCsvText(csvHct);
      expect(Object.values(parsedHct.unitHints)).toEqual(['S1', 'S2']);
    });

    it('uppdaterar befintlig egen godsmall med bibehållet id och createdAt', () => {
      const orig = createCustomCargoPreset({
        name: 'Arla Kylpall',
        kind: 'EUR',
        length_mm: 1200,
        width_mm: 800,
        height_mm: 1200,
        mass_kg: 720,
        cogHeight_mm: 600,
        stackable: false,
        tempZone: 'chilled',
      });
      const updated = updateCustomCargoPreset(orig, {
        name: 'Arla Kylpall Tung',
        kind: 'EUR',
        length_mm: 1200,
        width_mm: 800,
        height_mm: 1400,
        mass_kg: 880,
        cogHeight_mm: 700,
        stackable: true,
        tempZone: 'frozen',
      });
      expect(updated.id).toBe(orig.id);
      expect(updated.createdAt).toBe(orig.createdAt);
      expect(updated.name).toBe('Arla Kylpall Tung');
      expect(updated.mass_kg).toBe(880);
      expect(updated.tempZone).toBe('frozen');
    });
  });
});
