import { describe, expect, it } from 'vitest';
import { analyze } from '../src/analysis';
import { canPlace, checkPlacement } from '../src/cargo/collision';
import {
  defaultDoubleDeck,
  DOUBLE_DECK_MODEL,
  doubleDeckBeamLoads,
  doubleDeckClearanceUnder,
  doubleDeckSectionLoads,
  sectionCountForLength,
} from '../src/cargo/doubleDeck';
import { cargoSpaceOf, defaultScenarioCMO123, makePallet } from '../src/cargo/scenario';
import {
  defaultThermoWall,
  THERMO_WALL_MODEL,
  thermoWallLoad,
  thermoWallSpan,
  zoneAtU,
} from '../src/cargo/thermoWall';
import {
  DOCK_LEVEL_MODEL,
  evaluateDockLevel,
  idealEcasOffsetMm,
  stepEcasAutoLevel,
} from '../src/physics/dockLeveling';
import { securingAnalysis } from '../src/physics/securing';
import { nToKg } from '../src/physics/units';
import { initHistory, reducer } from '../src/state/store';
import { BUILTIN_PROFILES } from '../src/vehicles/registry';

const CMO123 = BUILTIN_PROFILES.find((v) => v.id === 'CMO123')!;

describe('Dubbla lastplan (Bomplan / Plan 2)', () => {
  const space = cargoSpaceOf(CMO123);

  it('beräknar antal 1,25 m-sektioner, bomvikter (34 kg/sektion) och frihöjd korrekt', () => {
    const nSec = sectionCountForLength(space.length);
    expect(nSec).toBeGreaterThanOrEqual(5);
    const dd = { ...defaultDoubleDeck(space.length, true), deckHeight_m: 1.4 };
    expect(doubleDeckClearanceUnder(dd)).toBeCloseTo(1.4 - DOUBLE_DECK_MODEL.beamThickness_m, 6);

    const loads = doubleDeckBeamLoads(CMO123, dd);
    expect(loads).toHaveLength(nSec);
    const totalBeamMass = loads.reduce((s, l) => s + nToKg(l.forceN), 0);
    expect(totalBeamMass).toBeCloseTo(nSec * DOUBLE_DECK_MODEL.beamPairMass_kg, 4);

    // Avaktiverar halva skåpet → bara 3 sektioner = 102 kg
    const halfDd = { ...dd, sections: [0, 1, 2] };
    expect(doubleDeckBeamLoads(CMO123, halfDd).reduce((s, l) => s + nToKg(l.forceN), 0)).toBeCloseTo(3 * 34, 4);
  });

  it('tillåter pall på Plan 2 på aktiva bommar utan underliggande pall men stoppar saknat bomstöd, låg frihöjd och sektionsöverlast', () => {
    const dd = {
      enabled: true,
      deckHeight_m: 1.4,
      sections: [0, 1],
    };

    // Pall på Plan 2 i sektion 0 (aktiv, höjd 1,10 m → 1,40 + 1,10 = 2,50 ≤ 2,70 m): OK!
    const upperOk = { ...makePallet('EUR', 700, 0.05, 0.1, 'Plan2-OK'), w: 1.4, height: 1.1 };
    expect(canPlace(upperOk, 0.05, 0.1, [], space, false, { doubleDeck: dd })).toBe(true);

    // Pall på Plan 2 i sektion 3 (inaktiv → saknar bommar): nekas!
    const upperNoBeams = { ...makePallet('EUR', 700, 4.0, 0.1, 'Plan2-Tom'), w: 1.4, height: 1.1 };
    const probsNoBeams = checkPlacement([upperNoBeams], space, { doubleDeck: dd });
    expect(probsNoBeams.some((p) => p.kind === 'deck_unsupported')).toBe(true);

    // Pall på Plan 1 under aktiv bom som är 1,40 m hög (> frihöjd 1,33 m): nekas!
    const tallLower = { ...makePallet('EUR', 600, 0.05, 0.1, 'Hög-Golv'), w: 0, height: 1.4 };
    const probsLow = checkPlacement([tallLower], space, { doubleDeck: dd });
    expect(probsLow.some((p) => p.kind === 'beam_clearance')).toBe(true);

    // Pall på Plan 2 som slår i taket (1,40 + 1,45 = 2,85 > 2,70 m): nekas!
    const tallUpper = { ...makePallet('EUR', 400, 0.05, 0.1, 'Hög-Plan2'), w: 1.4, height: 1.45 };
    const probsRoof = checkPlacement([tallUpper], space, { doubleDeck: dd });
    expect(probsRoof.some((p) => p.kind === 'roof_clearance')).toBe(true);

    // Överlastad bomsektion: 3 × 700 kg = 2 100 kg > 1 800 kg i sektion 0
    const p1 = { ...makePallet('EUR', 700, 0.02, 0.02, 'P1'), w: 1.4, height: 1.0 };
    const p2 = { ...makePallet('EUR', 700, 0.02, 0.85, 'P2'), w: 1.4, height: 1.0 };
    const p3 = { ...makePallet('EUR', 700, 0.02, 1.68, 'P3'), w: 1.4, height: 1.0 };
    const secLoads = doubleDeckSectionLoads([p1, p2, p3], space.length, dd);
    expect(secLoads[0]!.over).toBe(true);
    expect(secLoads[0]!.mass_kg).toBeGreaterThan(DOUBLE_DECK_MODEL.defaultMaxSectionLoad_kg);
    const probsOver = checkPlacement([p1, p2, p3], space, { doubleDeck: dd });
    expect(probsOver.some((p) => p.kind === 'section_overload')).toBe(true);
  });

  it('räknar in bomvikter (34 kg/sektion) och höjd tyngdpunkt exakt i analyze()', () => {
    const dd = { ...defaultDoubleDeck(space.length, true), deckHeight_m: 1.4 };
    const pFloor = { ...makePallet('EUR', 1000, 1.0, 0.85, 'Golv'), w: 0, height: 1.0, cogHeight: 0.5 };
    const pUpper = { ...makePallet('EUR', 1000, 1.0, 0.85, 'Plan2'), w: 1.4, height: 1.0, cogHeight: 0.5 };

    const aBase = analyze(CMO123, [pFloor], { roadClass: 'BK1', lifted: [], samples: 0 });
    const aWithDdFloor = analyze(CMO123, [pFloor], { roadClass: 'BK1', lifted: [], samples: 0, doubleDeck: dd });
    const aWithDdUpper = analyze(CMO123, [pUpper], { roadClass: 'BK1', lifted: [], samples: 0, doubleDeck: dd });

    const expectedBeamKg = dd.sections.length * DOUBLE_DECK_MODEL.beamPairMass_kg;
    expect(aWithDdFloor.gross.nominal - aBase.gross.nominal).toBeCloseTo(expectedBeamKg, 2);
    // Pall (1 000 kg) på Plan 2 (+1 400 mm) medan bommarna (expectedBeamKg) ligger kvar på sin bomhöjd:
    // Δz_G = (1000 / (1000 + expectedBeamKg)) · 1 400 mm
    const expectedDeltaCogZ_mm = (1000 / (1000 + expectedBeamKg)) * 1400;
    expect(aWithDdUpper.cargoCog!.z - aWithDdFloor.cargoCog!.z).toBeCloseTo(expectedDeltaCogZ_mm, 1);
  });
});

describe('2-zons isolerad mellanvägg & Termolast', () => {
  const space = cargoSpaceOf(CMO123);

  it('lägger till exakt 65 kg punktlast, upptäcker väggkollision & fel temperaturzon, samt ger formbundet stöd vid låsning', () => {
    const tw = {
      ...defaultThermoWall(space.length, true),
      u_m: 3.6,
      frontZone: 'frozen' as const,
      rearZone: 'chilled' as const,
      lockedInRails: true,
    };
    const loads = thermoWallLoad(CMO123, tw);
    expect(loads).toHaveLength(1);
    expect(nToKg(loads[0]!.forceN)).toBeCloseTo(THERMO_WALL_MODEL.mass_kg, 4); // 65 kg
    expect(zoneAtU(1.5, tw)).toBe('frozen');
    expect(zoneAtU(5.0, tw)).toBe('chilled');

    // Kollision rakt genom mellanväggen vid u = 3,6 m
    const across = makePallet('EUR', 500, 3.0, 0.5, 'ÖverVägg');
    expect(checkPlacement([across], space, { thermoWall: tw }).some((p) => p.kind === 'wall_collision')).toBe(true);

    // Frysvara placerad i bakre kylzonen → wrong_temp_zone
    const frozenInRear = { ...makePallet('EUR', 500, 4.5, 0.5, 'Glass'), tempZone: 'frozen' as const };
    expect(checkPlacement([frozenInRear], space, { thermoWall: tw }).some((p) => p.kind === 'wrong_temp_zone')).toBe(true);

    // Frysvara placerad i främre fryszonen → helt OK
    const frozenInFront = { ...makePallet('EUR', 500, 0.5, 0.5, 'GlassOK'), tempZone: 'frozen' as const };
    expect(checkPlacement([frozenInFront], space, { thermoWall: tw })).toHaveLength(0);

    // Formbundet stöd i securingAnalysis när mellanväggen är låst i sidoskenorna!
    const span = thermoWallSpan(tw);
    const againstBackOfWall = makePallet('EUR', 600, span.u1 + 0.01, 0.85, 'MotMellanvägg');
    const secNoWall = securingAnalysis([againstBackOfWall], space, { mu: 0.3, body: 'XL', payload_kg: 12000 });
    const secWithWall = securingAnalysis([againstBackOfWall], space, {
      mu: 0.3,
      body: 'XL',
      payload_kg: 12000,
      dividerSpan: span,
    });
    expect(secNoWall.items[0]!.status.forward).toBe('needs');
    expect(secWithWall.items[0]!.status.forward).toBe('blocked');

    // 65 kg punktlast ingår i analyze()
    const aNoTw = analyze(CMO123, [], { roadClass: 'BK1', lifted: [], samples: 0 });
    const aWithTw = analyze(CMO123, [], { roadClass: 'BK1', lifted: [], samples: 0, thermoWall: tw });
    expect(aWithTw.gross.nominal - aNoTw.gross.nominal).toBeCloseTo(65, 2);
  });
});

describe('ECAS kajnivellering & automatisk återgång till körhöjd', () => {
  it('räknar ideal ECAS-justering, brygglutning, pallyftskraft och auto-återgång över 15 km/h', () => {
    expect(idealEcasOffsetMm(1.25)).toBe(-50); // 1,25 m flak sänks 50 mm till 1,20 m kaj
    const level = evaluateDockLevel(1.25, -50);
    expect(level.delta_mm).toBe(0);
    expect(level.status).toBe('level');
    expect(level.manualAllowed).toBe(true);

    // Extrem höjning +110 mm på 1,25 m flak → Δ = +160 mm → blockerad för manuell pallyft
    const steep = evaluateDockLevel(1.25, 110, { referenceMass_kg: 1000 });
    expect(steep.delta_mm).toBe(160);
    expect(steep.status).toBe('blocked');
    expect(steep.manualAllowed).toBe(false);
    expect(steep.manualPull_N).toBeGreaterThan(DOCK_LEVEL_MODEL.manualJackMaxForce_N * 2);

    // Under 15 km/h ligger ECAS-offset kvar; över 15 km/h återgår den mjukt mot 0 mm
    expect(stepEcasAutoLevel(-60, 10, 1.0)).toBe(-60);
    const after = stepEcasAutoLevel(-60, 20, 1.0);
    expect(Math.abs(after)).toBeLessThan(60);
    expect(stepEcasAutoLevel(-60, 25, 5.0)).toBe(0);
  });
});

describe('Store-reducer för påbyggnad & ECAS (inkl. ångra-sammanslagning)', () => {
  it('hanterar setDoubleDeck, setThermoWall och setEcasOffset med replace-flagga', () => {
    let h = initHistory(defaultScenarioCMO123());
    const dd = defaultDoubleDeck(7.3, true);
    h = reducer(h, { type: 'setDoubleDeck', unit: 'truck', config: dd });
    expect(h.present.doubleDeck?.enabled).toBe(true);
    expect(h.past).toHaveLength(1);

    // Reglage-dragning med replace=true ska inte spamma ångra-historiken
    h = reducer(h, { type: 'setDoubleDeck', unit: 'truck', config: { ...dd, deckHeight_m: 1.5 }, replace: true });
    expect(h.present.doubleDeck?.deckHeight_m).toBe(1.5);
    expect(h.past).toHaveLength(1);

    h = reducer(h, { type: 'setEcasOffset', offset_mm: -50 });
    expect(h.present.ecasOffset_mm).toBe(-50);
    h = reducer(h, { type: 'setEcasOffset', offset_mm: -40, replace: true });
    expect(h.present.ecasOffset_mm).toBe(-40);
    expect(h.past).toHaveLength(2);
  });
});
