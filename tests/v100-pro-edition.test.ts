/**
 * Handräknade verifieringstester för v1.0.0 ("Proffsutgåvan"):
 *  1. Rullande cylindriskt gods & klossning/stålvagga (TSFS 2017:25 8 §): rolling.ts, securing.ts, lashing.ts, cargoDynamics.ts
 *  2. Flakmeter (LDM), EUR-pallplatser och volymutnyttjande: ldm.ts
 *  3. Ekipagelastning (dragbil + lastbart typsläp vid Kajport B): trailerUnit.ts & store.ts
 *  4. Körbar 3D-motviktstruck & el-pallyft (bakhjulsstyrd Ackermann + framåt-tippgräns): forklift.ts
 *  5. Körprov #12 (Släpbackning Kajport B / Släpficka B3) + kollisionsfrihet mot alla byggnader och 11 övriga banor
 *  6. Uppdrag 22–24 & utökad rapport (report.ts)
 */
import { describe, expect, it } from 'vitest';
import { analyze } from '../src/analysis';
import { combineUtilization, deckUtilization, EUR_LDM, eurSlots } from '../src/cargo/ldm';
import { cargoSpaceOf, defaultScenarioCMO123, makePallet } from '../src/cargo/scenario';
import {
  initDrivingTests,
  stepDrivingTests,
  TRACK_PRESETS,
  TRAILER_DOCK_ZONE,
  updateTrackRecord,
  type TrackTelemetrySample,
} from '../src/game/drivingTests';
import { MISSIONS, missionItems, missionScenario, missionState, missionTrailerItems } from '../src/game/missions';
import { initCargoDyn, stepCargoDyn } from '../src/physics/cargoDynamics';
import {
  FORKLIFT_SPECS,
  forkliftForwardTipRatio,
  initForkliftState,
  stepForklift,
} from '../src/physics/forklift';
import { lashingPlan } from '../src/physics/lashing';
import {
  isRolling,
  itemRollThreshold,
  minWedgeHeight_mm,
  ROLLING_RESISTANCE,
  rollingChecks,
  wedgeRollThreshold,
} from '../src/physics/rolling';
import { securingAnalysis } from '../src/physics/securing';
import { G } from '../src/physics/units';
import { formatLoadReport } from '../src/report';
import { initHistory, reducer } from '../src/state/store';
import { analyzeEkipage, LOADABLE_TRAILERS, trailerProfile } from '../src/trailerUnit';
import { YARD_BUILDINGS } from '../src/ui/three/models';
import { unloadingPlan } from '../src/unloading';
import { CMO123 } from '../src/vehicles/profiles/CMO123';

const S = (p: Partial<TrackTelemetrySample> = {}): TrackTelemetrySample => ({
  frontX: 0,
  frontZ: 0,
  v: 0,
  ay: 0,
  rollDeg: 0,
  betaDeg: 0,
  brakeInput: 0,
  brakeTemp_C: 40,
  wheelLift: false,
  tipped: false,
  conesKnocked: 0,
  shiftedCount: 0,
  tippedCargoCount: 0,
  ...p,
});

describe('1. Rullande cylindriskt gods & klossning (TSFS 2017:25 8 §)', () => {
  it('handräknad klosströskel c_rull = √(2Rh − h²)/(R − h) och minWedgeHeight_mm', () => {
    // R = 0,60 m, h = 0,132 m → √(0,1584 − 0,017424) / 0,468 = √0,140976 / 0,468 = 0,80229 ≥ 0,80
    expect(wedgeRollThreshold(0.6, 132)).toBeCloseTo(0.80229, 4);
    expect(wedgeRollThreshold(0.6, 132)).toBeGreaterThanOrEqual(0.8);
    // R = 0,60 m, h = 0,130 m → √(0,156 − 0,0169) / 0,470 = 0,79353 < 0,80
    expect(wedgeRollThreshold(0.6, 130)).toBeCloseTo(0.79353, 4);
    expect(wedgeRollThreshold(0.6, 130)).toBeLessThan(0.8);
    expect(minWedgeHeight_mm(0.6, 0.8)).toBe(132);
    expect(wedgeRollThreshold(0.6, 0)).toBe(ROLLING_RESISTANCE);
  });

  it('stålvagga (tan θ) och okänd klosshöjd (null → kan inte fastställas)', () => {
    const coil = makePallet('COIL', 2400, 1.2, 0.6);
    expect(isRolling(coil)).toBe(true);
    expect(itemRollThreshold({ ...coil, wedgeHeight_mm: 0, cradleAngle_deg: 39 })).toBeCloseTo(Math.tan((39 * Math.PI) / 180), 4);
    expect(itemRollThreshold({ ...coil, wedgeHeight_mm: 0, cradleAngle_deg: 39 })!).toBeGreaterThan(0.8);
    expect(itemRollThreshold({ ...coil, wedgeHeight_mm: 0, cradleAngle_deg: 38 })!).toBeLessThan(0.8);
    // Okänd klosshöjd får aldrig godkännas som klossad!
    expect(itemRollThreshold({ ...coil, wedgeHeight_mm: null, cradleAngle_deg: 0 })).toBeNull();
  });

  it('glidfriktion (även μ = 0,6 gummimatta) hindrar inte rullning; 140 mm kloss ger wedged och 0 band', () => {
    const space = cargoSpaceOf(CMO123);
    const bareCoil = { ...makePallet('COIL', 2400, 1.5, 0.02), wedgeHeight_mm: 0, cradleAngle_deg: 0 };
    const bareCoil2 = { ...makePallet('COIL', 2400, 1.5, 1.22), id: 'c2', wedgeHeight_mm: 0, cradleAngle_deg: 0 };
    const secBare = securingAnalysis([bareCoil, bareCoil2], space, { mu: 0.6, body: 'XL', payload_kg: CMO123.weights.payloadMax_kg });
    expect(secBare.rolling).toBe(2);
    expect(secBare.items[0]!.status.forward).toBe('needs');
    expect(secBare.items[0]!.status.backward).toBe('needs');
    // Överfallssurrning mot rullmotstånd μ_rull = 0,01 kräver orimligt många (> 100) band
    const planBare = lashingPlan([bareCoil, bareCoil2], space, secBare, { stf_daN: 500 });
    expect(planBare.total).toBeGreaterThan(100);

    // Klossad 140 mm (c_rull ≈ 0,838 ≥ 0,80) → 'wedged' i båda rullriktningarna och 0 spännband!
    const wedged = [bareCoil, bareCoil2].map((c) => ({ ...c, wedgeHeight_mm: 140 }));
    const secWedged = securingAnalysis(wedged, space, { mu: 0.6, body: 'XL', payload_kg: CMO123.weights.payloadMax_kg });
    expect(secWedged.items[0]!.status.forward).toBe('wedged');
    expect(secWedged.items[0]!.status.backward).toBe('wedged');
    expect(secWedged.needs.forward).toBe(0);
    expect(secWedged.needs.backward).toBe(0);
    const planWedged = lashingPlan(wedged, space, secWedged, { stf_daN: 500 });
    expect(planWedged.total).toBe(0);

    // Okänd klosshöjd → rollUnknown > 0 och rollingChecks ok === null
    const unk = [{ ...bareCoil, wedgeHeight_mm: null }];
    const secUnk = securingAnalysis(unk, space, { mu: 0.6, body: 'XL', payload_kg: CMO123.weights.payloadMax_kg });
    expect(secUnk.rollUnknown).toBe(1);
    expect(rollingChecks(unk)[0]!.ok).toBeNull();
  });

  it('cargoDynamics.ts: oklossad coil rullar med stel cylindertröghet a = ⅔(a − 0,01g) och vrider rollAngleRad; klossad 140 mm ligger still', () => {
    const space = cargoSpaceOf(CMO123);
    const coilBare = { ...makePallet('COIL', 2400, 3.0, 0.6), id: 'coil-bare', wedgeHeight_mm: 0 };
    const coilWedged = { ...makePallet('COIL', 2400, 3.0, 0.6), id: 'coil-wedged', wedgeHeight_mm: 140 };

    let dynBare = initCargoDyn({
      items: [coilBare],
      space,
      mu: 0.6,
      lashed: new Set(),
      barU: null,
      floorHeight_m: 1.15,
      rollAxisHeight_m: 0.7,
      totalVehicleMass_kg: 16_000,
    });
    let dynWedged = initCargoDyn({
      items: [coilWedged],
      space,
      mu: 0.6,
      lashed: new Set(),
      barU: null,
      floorHeight_m: 1.15,
      rollAxisHeight_m: 0.7,
      totalVehicleMass_kg: 16_000,
    });
    const brakeAx = -0.4 * G; // 0,40 g inbromsning framåt
    // Stega 0,50 s i 5 ms-steg
    for (let k = 0; k < 100; k++) {
      dynBare = stepCargoDyn(dynBare, { ax: brakeAx, ay: 0, rollRad: 0, pitchRad: 0 }, 0.005).state;
      dynWedged = stepCargoDyn(dynWedged, { ax: brakeAx, ay: 0, rollRad: 0, pitchRad: 0 }, 0.005).state;
    }
    const itBare = dynBare.items[0]!;
    const itWedged = dynWedged.items[0]!;
    // Analytiskt: a_roll = (2/3) * (0,40 − 0,01) * g ≈ 2,550 m/s² → s = ½ a t² ≈ 0,319 m på 0,5 s, θ = −s / R ≈ −0,53 rad
    const expectedDist = 0.5 * ((2 / 3) * (0.4 - ROLLING_RESISTANCE) * G) * 0.5 * 0.5;
    expect(3.0 - itBare.u).toBeCloseTo(expectedDist, 2);
    expect(itBare.rollAngleRad).toBeCloseTo(-(3.0 - itBare.u) / 0.6, 2);
    expect(dynBare.shiftedCount).toBe(1);

    // Klossad 140 mm (tröskel 0,838 g > 0,40 g) rör sig 0 mm!
    expect(itWedged.u).toBeCloseTo(3.0, 5);
    expect(itWedged.rollAngleRad).toBe(0);
    expect(dynWedged.shiftedCount).toBe(0);
  });
});

describe('2. Flakmeter (LDM), EUR-pallplatser och volym (ldm.ts)', () => {
  it('18 EUR-pallar ger exakt 7,20 LDM och staplat kolli (w > 0) ökar inte golv-LDM', () => {
    const space = cargoSpaceOf(CMO123); // 7,35 × 2,45 m → 18 EUR-platser
    expect(EUR_LDM).toBeCloseTo(0.4, 6);
    expect(eurSlots(space)).toBe(18);
    const eurs = Array.from({ length: 18 }, (_, k) =>
      makePallet('EUR', 500, Math.floor(k / 3) * 1.2, 0.02 + (k % 3) * 0.8),
    );
    const stacked = { ...makePallet('EUR', 400, 0, 0.02), w: 1.2 };
    const u18 = deckUtilization(eurs, space, CMO123.weights.payloadMax_kg);
    const u19 = deckUtilization([...eurs, stacked], space, CMO123.weights.payloadMax_kg);
    expect(u18.floorLdm).toBeCloseTo(7.2, 5);
    expect(u18.eurEquivalents).toBeCloseTo(18.0, 5);
    expect(u19.floorLdm).toBeCloseTo(7.2, 5); // staplat tar 0 extra golv-LDM!
    expect(u19.payload_kg).toBe(u18.payload_kg + 400);
    expect(u19.volume_m3).toBeGreaterThan(u18.volume_m3);

    const comb = combineUtilization([u18, u18]);
    expect(comb.floorLdm).toBeCloseTo(14.4, 5);
    expect(comb.eurSlots).toBe(36);
  });
});

describe('3. Ekipagelastning Bil + Släp (trailerUnit.ts & store.ts)', () => {
  it('alla 4 typsläp är explicit märkta som antagna (estimated), aldrig registrerade fordonsprofiler', () => {
    expect(LOADABLE_TRAILERS).toHaveLength(4);
    for (const tid of LOADABLE_TRAILERS) {
      const p = trailerProfile(tid);
      expect(p.provenance['weights.kerb_kg']?.status).toBe('estimated');
      expect(p.notes.join(' ').toLowerCase()).toContain('antaget typsläp');
    }
  });

  it('CMO123 + box18: framlast på centralaxelsläp höjer stödlast S och för över vikt till dragbilens boggi (hävstång)', () => {
    const truckItems = Array.from({ length: 6 }, (_, k) => makePallet('EUR', 800, Math.floor(k / 3) * 1.2, 0.02 + (k % 3) * 0.8));
    const frontLoadedTr = Array.from({ length: 6 }, (_, k) => makePallet('EUR', 1000, Math.floor(k / 3) * 1.2, 0.02 + (k % 3) * 0.8));
    const rearLoadedTr = Array.from({ length: 6 }, (_, k) => makePallet('EUR', 1000, 4.8 + Math.floor(k / 3) * 1.2, 0.02 + (k % 3) * 0.8));

    const rFront = analyzeEkipage({
      truck: CMO123,
      truckItems,
      trailerId: 'box18',
      trailerItems: frontLoadedTr,
      roadClass: 'BK1',
      lifted: [],
    });
    const rRear = analyzeEkipage({
      truck: CMO123,
      truckItems,
      trailerId: 'box18',
      trailerItems: rearLoadedTr,
      roadClass: 'BK1',
      lifted: [],
    });

    // Framlastat centralaxelsläp ger kraftigt positiv stödlast S som tynger dragbilens boggi och lättar A1
    expect(rFront.ekipage.couplingLoad_kg).toBeGreaterThan(2000);
    // Baklastat centralaxelsläp ger negativ (lyftande!) stödlast S < 0
    expect(rRear.ekipage.couplingLoad_kg).toBeLessThan(0);
    // Hävstång på dragbilen: A1 lättar och boggin tyngs när S ökar
    expect(rFront.truckAnalysis.axles[0]!.load).toBeLessThan(rRear.truckAnalysis.axles[0]!.load - 800);
    const bogieFront = rFront.truckAnalysis.axles[1]!.load + rFront.truckAnalysis.axles[2]!.load;
    const bogieRear = rRear.truckAnalysis.axles[1]!.load + rRear.truckAnalysis.axles[2]!.load;
    expect(bogieFront).toBeGreaterThan(bogieRear + 2500);
    // loadedSpec bär släpets verkliga lastade bruttovikt
    expect(rFront.ekipage.loadedSpec.mass_kg).toBeCloseTo(rFront.ekipage.trailerAnalysis.gross.nominal, 0);
  });

  it('CMO123 + full38 (BK4): S = 0, framlast överlastar 18 t dolly, balanserad last klarar alla BK4-gränser', () => {
    const truckItems = Array.from({ length: 12 }, (_, k) => makePallet('EUR', 900, Math.floor(k / 3) * 1.2, 0.025 + (k % 3) * 0.8));
    const trFront = Array.from({ length: 20 }, (_, k) => makePallet('EUR', 1100, Math.floor(k / 3) * 1.2, 0.025 + (k % 3) * 0.8));
    const trMid = Array.from({ length: 20 }, (_, k) => makePallet('EUR', 1100, 2.4 + Math.floor(k / 3) * 1.2, 0.025 + (k % 3) * 0.8));

    const bad = analyzeEkipage({ truck: CMO123, truckItems, trailerId: 'full38', trailerItems: trFront, roadClass: 'BK4', lifted: [] });
    const good = analyzeEkipage({ truck: CMO123, truckItems, trailerId: 'full38', trailerItems: trMid, roadClass: 'BK4', lifted: [] });

    expect(bad.ekipage.couplingLoad_kg).toBe(0);
    const badDolly = bad.ekipage.trailerAnalysis.axles.slice(0, 2).reduce((s, a) => s + a.load, 0);
    expect(badDolly).toBeGreaterThan(18_000);
    expect(bad.ekipage.trailerAnalysis.evaluation!.legal).toBe('over');

    const goodDolly = good.ekipage.trailerAnalysis.axles.slice(0, 2).reduce((s, a) => s + a.load, 0);
    const goodTriple = good.ekipage.trailerAnalysis.axles.slice(2, 5).reduce((s, a) => s + a.load, 0);
    expect(goodDolly).toBeLessThan(18_000);
    expect(goodTriple).toBeLessThan(24_000);
    expect(good.ekipage.trailerAnalysis.evaluation!.legal).toBe('ok');
    expect(good.ekipage.combination.legal).toBe('ok');
  });

  it('store.ts stöder setTrailer, addTrailerItem, moveItemUnit och ångra/gör om', () => {
    let h = initHistory(defaultScenarioCMO123());
    h = reducer(h, { type: 'setTrailer', trailerId: 'box18' });
    expect(h.present.trailerId).toBe('box18');
    const p = makePallet('COIL', 2400, 0, 0);
    h = reducer(h, { type: 'addTrailerItem', item: p });
    expect(h.present.trailerItems).toHaveLength(1);
    h = reducer(h, { type: 'moveItemUnit', id: p.id, from: 'trailer', to: 'truck' });
    expect(h.present.trailerItems).toHaveLength(0);
    expect(h.present.items.some((x) => x.id === p.id)).toBe(true);
    h = reducer(h, { type: 'undo' });
    expect(h.present.trailerItems).toHaveLength(1);
  });
});

describe('4. Körbar 3D-motviktstruck & el-pallyft (forklift.ts)', () => {
  it('handräknad framåt-tippgräns kring framaxeln: 2 400 kg coil lågt = säkert (0,57), högt under 4 m/s² broms = tippning (1,77)', () => {
    const sp = FORKLIFT_SPECS.counterbalance;
    // Stillastående vid h = 0,15 m: (2400 · 0,95) / (4350 · 0,92) = 2280 / 4002 = 0,5697
    const safe = forkliftForwardTipRatio(sp, 2400, 0.15, 0, 0.6);
    expect(safe).toBeCloseTo(2280 / 4002, 4);
    expect(safe).toBeLessThan(0.6);

    // Högt lyft (2,0 m + 0,6 m = 2,6 m) under 4,0 m/s² hård inbromsning:
    // M_tipp = 2400 · (9,80665·0,95 + 4·2,6) = 47 319,2 Nm
    // M_mot  = 4350 · (9,80665·0,92 − 4·0,72) = 26 718,1 Nm → kvot ≈ 1,771
    const tip = forkliftForwardTipRatio(sp, 2400, 2.0, 4.0, 0.6);
    const expected = (2400 * (G * 0.95 + 4.0 * 2.6)) / (4350 * (G * 0.92 - 4.0 * 0.72));
    expect(tip).toBeCloseTo(expected, 4);
    expect(tip).toBeGreaterThan(1.5);
  });

  it('bakhjulsstyrd Ackermann svänger mjukt, lyfter inom gränser och tippar vid hård inbromsning med hög tung last', () => {
    let st = initForkliftState('counterbalance', 10, 0, 0, 0);
    // Kör framåt + vänstersväng + lyft gafflarna till 2,2 m
    for (let k = 0; k < 200; k++) {
      st = stepForklift(st, { drive: 1, steer: 0.5, lift: 1, carriedMass_kg: 2400, carriedCogH_m: 0.6, groundY_m: 0 }, 0.02).state;
    }
    expect(st.heading).toBeGreaterThan(0.5);
    expect(st.forkHeight_m).toBeCloseTo(FORKLIFT_SPECS.counterbalance.maxForkY_m, 3);
    // Hård inbromsning med 2 400 kg i maxhöjd → bakhjul lyfter och trucken tippar framåt!
    let tipped = false;
    let rearLift = false;
    for (let k = 0; k < 40; k++) {
      const out = stepForklift(st, { drive: 0, steer: 0, lift: 0, brake: true, carriedMass_kg: 2400, carriedCogH_m: 0.6, groundY_m: 0 }, 0.02);
      st = out.state;
      if (out.rearWheelLift) rearLift = true;
      if (st.tippedForward) tipped = true;
    }
    expect(rearLift).toBe(true);
    expect(tipped).toBe(true);
  });
});

describe('5. Körprov #12 (Släpbackning Kajport B) & gårdens kollisionsfrihet', () => {
  it('TRAILER_DOCK_ZONE och startläge för 25,25 m ekipage har noll överlapp med alla 4 byggnader', () => {
    const boxesOverlap = (
      a: { x0: number; x1: number; z0: number; z1: number },
      b: { x0: number; x1: number; z0: number; z1: number },
    ) => a.x0 < b.x1 && b.x0 < a.x1 && a.z0 < b.z1 && b.z0 < a.z1;
    const bayBox = {
      x0: TRAILER_DOCK_ZONE.entryX - 2,
      x1: TRAILER_DOCK_ZONE.stopX + 2,
      z0: TRAILER_DOCK_ZONE.centerZ - TRAILER_DOCK_ZONE.halfWidth_m - 1,
      z1: TRAILER_DOCK_ZONE.centerZ + TRAILER_DOCK_ZONE.halfWidth_m + 1,
    };
    const preset = TRACK_PRESETS.find((p) => p.id === 'trailer_dock')!;
    const spawnBox = { x0: preset.frontX - 2, x1: preset.frontX + 25.25, z0: preset.frontZ - 1.6, z1: preset.frontZ + 1.6 };
    for (const [x, z, w, _h, d] of YARD_BUILDINGS) {
      const bldg = { x0: x - w / 2, x1: x + w / 2, z0: z - d / 2, z1: z + d / 2 };
      expect(boxesOverlap(bayBox, bldg)).toBe(false);
      expect(boxesOverlap(spawnBox, bldg)).toBe(false);
    }
  });

  it('godkänner rak släpbackning i B3, underkänner solo (inget släp) och underkänner direkt vid fällkniv (> 65°)', () => {
    let st = initDrivingTests();
    ({ state: st } = stepDrivingTests(
      st,
      S({ rearX: 1.5, rearZ: TRAILER_DOCK_ZONE.centerZ + 0.2, rearHeadingRad: 0.03, v: -1.5, hasTrailer: true, articulationDeg: 14 }),
      0.5,
    ));
    expect(st.active?.kind).toBe('trailer_dock');
    const ok = stepDrivingTests(
      st,
      S({ rearX: 16.5, rearZ: TRAILER_DOCK_ZONE.centerZ - 0.15, rearHeadingRad: -0.04, v: 0, hasTrailer: true, articulationDeg: 8 }),
      9.0,
    );
    expect(ok.completed!.passed).toBe(true);
    expect(ok.completed!.headline).toContain('GODKÄND');
    expect(updateTrackRecord({}, ok.completed!).isNewRecord).toBe(true);

    // Fällkniv > 65° → omedelbart underkänt
    let stJack = initDrivingTests();
    ({ state: stJack } = stepDrivingTests(
      stJack,
      S({ rearX: 1.5, rearZ: TRAILER_DOCK_ZONE.centerZ, v: -1.2, hasTrailer: true, articulationDeg: 25 }),
      0.5,
    ));
    const jack = stepDrivingTests(
      stJack,
      S({ rearX: 6.0, rearZ: TRAILER_DOCK_ZONE.centerZ, v: -0.8, hasTrailer: true, articulationDeg: 70 }),
      2.0,
    );
    expect(jack.completed!.passed).toBe(false);
    expect(jack.completed!.headline).toContain('Fällkniv');

    // Utan påkopplat släp → underkänt
    let stSolo = initDrivingTests();
    ({ state: stSolo } = stepDrivingTests(
      stSolo,
      S({ rearX: 1.5, rearZ: TRAILER_DOCK_ZONE.centerZ, v: -1.2, hasTrailer: false }),
      0.5,
    ));
    const soloRes = stepDrivingTests(
      stSolo,
      S({ rearX: 16.0, rearZ: TRAILER_DOCK_ZONE.centerZ, rearHeadingRad: 0, v: 0, hasTrailer: false }),
      5.0,
    );
    expect(soloRes.completed!.passed).toBe(false);
    expect(soloRes.completed!.detail).toContain('inget släp');
  });
});

describe('6. Uppdrag 22–24 & utökad rapport (report.ts)', () => {
  it('Uppdrag 22 (Stålcoilen från SSAB): oklossade coils underkänns, klossade 140 mm i mitten klarar med 0 band, okänd kloss ger ej godkänt', () => {
    const m22 = MISSIONS.find((m) => m.id === 'm22')!;
    const all = missionItems(m22);
    const coils = all.filter((i) => i.kind === 'COIL');
    const eurs = all.filter((i) => i.kind === 'EUR');
    const place = (wedgeMm: number | null) => [
      ...eurs.slice(0, 3).map((it, k) => ({ ...it, loaded: true, u: 0, v: 0.025 + k * 0.8 })),
      ...eurs.slice(3, 6).map((it, k) => ({ ...it, loaded: true, u: 1.2, v: 0.025 + k * 0.8 })),
      // Två 1,0 m breda stålcoils placerade symmetriskt kring flakets mitt (v = 0,225 och 1,225 → mitt = 1,225 m = W/2)
      ...coils.map((it, k) => ({ ...it, loaded: true, u: 2.4, v: 0.225 + k * 1.0, wedgeHeight_mm: wedgeMm })),
    ];

    const bare = place(0);
    expect(missionState(m22, CMO123, bare, analyze(CMO123, bare, { roadClass: 'BK1', lifted: [], samples: 0 }), null).passed).toBe(false);

    const unk = place(null);
    const stUnk = missionState(m22, CMO123, unk, analyze(CMO123, unk, { roadClass: 'BK1', lifted: [], samples: 0 }), null);
    expect(stUnk.passed).toBe(false);
    expect(stUnk.objectives.find((o) => o.id === 'secured')!.detail).toContain('kan inte fastställas');

    const okItems = place(140);
    const stOk = missionState(m22, CMO123, okItems, analyze(CMO123, okItems, { roadClass: 'BK1', lifted: [], samples: 0 }), null);
    expect(stOk.passed, stOk.objectives.filter((o) => !o.done).map((o) => `${o.text}: ${o.detail}`).join('; ')).toBe(true);
  });

  it('Uppdrag 23 (Fjärrtåget Göteborg–Luleå): kräver både dragbil och balanserat 38 t BK4-fullsläp', () => {
    const m23 = MISSIONS.find((m) => m.id === 'm23')!;
    const sc = missionScenario(m23);
    expect(sc.trailerId).toBe('full38');
    expect(sc.trailerItems).toHaveLength(20);
    const truckPlaced = sc.items.map((it, k) => ({ ...it, loaded: true, u: 0.6 + Math.floor(k / 3) * 1.2, v: 0.025 + (k % 3) * 0.8 }));
    const trBalanced = missionTrailerItems(m23).map((it, k) => ({ ...it, loaded: true, u: 2.4 + Math.floor(k / 3) * 1.2, v: 0.025 + (k % 3) * 0.8 }));

    const { truckAnalysis, ekipage } = analyzeEkipage({
      truck: CMO123,
      truckItems: truckPlaced,
      trailerId: 'full38',
      trailerItems: trBalanced,
      roadClass: 'BK4',
      lifted: [],
    });
    const stOk = missionState(m23, CMO123, truckPlaced, truckAnalysis, null, [], ekipage, trBalanced);
    expect(stOk.passed, stOk.objectives.filter((o) => !o.done).map((o) => `${o.text}: ${o.detail}`).join('; ')).toBe(true);

    // Rapport inkluderar LDM, rullande gods och ekipageavsnitt
    const trSec = securingAnalysis(truckPlaced, cargoSpaceOf(CMO123));
    const txt = formatLoadReport({
      version: '1.0.0',
      scenarioName: m23.title,
      vehicle: CMO123,
      roadClass: 'BK4',
      lifted: [],
      items: truckPlaced,
      analysis: truckAnalysis,
      securing: trSec,
      lashing: lashingPlan(truckPlaced, cargoSpaceOf(CMO123), trSec, { stf_daN: 500 }),
      stf_daN: 500,
      needsFrictionCertificate: false,
      unload: null,
      ekipage,
      trailerItems: trBalanced,
    });
    expect(txt).toContain('LDM');
    expect(txt).toContain('ANTAGET TYPSLÄP');
    expect(txt).toContain('4 kap. 13 §');
  });

  it('Uppdrag 24 (Kundlossning med motviktstruck): 4 stående pappersrullar (stopp 1 från vänster) + 6 terminalpallar (stopp 2 bakifrån)', () => {
    const m24 = MISSIONS.find((m) => m.id === 'm24')!;
    const all = missionItems(m24);
    const rolls = all.filter((i) => i.kind === 'ROLL_ST');
    const eurs = all.filter((i) => i.kind === 'EUR');
    // Stopp 1 längst fram i 2×2-block (alla nås i sekvens från vänster) + stopp 2 bakom i 2 rader om 3 (nås bakifrån)
    const placed = [
      ...rolls.map((it, k) => ({ ...it, loaded: true, u: Math.floor(k / 2) * 1.2, v: 0.025 + (k % 2) * 1.2 })),
      ...eurs.map((it, k) => ({ ...it, loaded: true, u: 2.4 + Math.floor(k / 3) * 1.2, v: 0.025 + (k % 3) * 0.8 })),
    ];
    const an = analyze(CMO123, placed, { roadClass: 'BK1', lifted: [], samples: 0 });
    const up = unloadingPlan(CMO123, placed, { roadClass: 'BK1', lifted: [] });
    const st = missionState(m24, CMO123, placed, an, up, []);
    expect(st.passed, st.objectives.filter((o) => !o.done).map((o) => `${o.text}: ${o.detail}`).join('; ')).toBe(true);
  });
});
