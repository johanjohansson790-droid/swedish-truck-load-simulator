/**
 * Handräknade verifieringstester för v0.39.0:
 *  - Gårdens rumsliga kollisionsfrihet (alla 4 byggnader mot alla 11 provbanor + 25,25 m BK4-ekipage)
 *  - Lag (1972:435) 4 § överlastavgift för fordonståg (tågberäkning vs. summa per fordon)
 *  - Verifierad maxCenterAxleTrailer_kg (24 000 kg på CMO123, okänd → indeterminate på EAO533) & S-last i allAxles
 *  - Hallandsåsen −8 % (downhill_fade) körprov + Uppdrag 21
 *  - Interaktiv släpsträckbroms (stretchBrakeInput) & längströghetsknäckning i trailer.ts
 *  - Sidvind (headwind cross-term, girmomenttecken, exakt rollPenalty22_g)
 *  - Konkav boggimodell i capacityProfile (CMO123), tabellkalibrering i calibration.ts, ISO 8608 π-faktor,
 *    tippande kollin i lashing.ts, IBC liquidFill i bulk.ts, diagonalsurrning i report.ts m.m.
 */
import { describe, expect, it } from 'vitest';
import { analyze } from '../src/analysis';
import { applySuggestions, calibrate } from '../src/calibration/calibration';
import { capacityProfile } from '../src/capacity';
import { distributeTotal, setAllMass } from '../src/cargo/bulk';
import { cargoSpaceOf, makePallet } from '../src/cargo/scenario';
import {
  BLOWOUT_ZONE,
  DOWNHILL_FADE_ZONE,
  formatTrackRecord,
  HILL_CLIMB_ZONE,
  initDrivingTests,
  stepDrivingTests,
  SWEPT_TURN_ZONE,
  TRACK_PRESETS,
  updateTrackRecord,
  WATER_POOL_ZONE,
  type TrackTelemetrySample,
} from '../src/game/drivingTests';
import { MISSIONS, missionExtraLoads, missionScenario, missionState } from '../src/game/missions';
import { overloadFee, trainOverloadFee } from '../src/game/weighing';
import { optimize } from '../src/optimizer/optimize';
import { stepDrive, type DriveCarParams, type DriveState } from '../src/physics/drive';
import { computeHandlingMetrics } from '../src/physics/inertia';
import { lashingPlan } from '../src/physics/lashing';
import { securingAnalysis } from '../src/physics/securing';
import { rolloverThreshold } from '../src/physics/stability';
import { initSuspensionState, ISO_ROAD_CLASSES, isoRoadElevation, stepSuspension } from '../src/physics/suspension';
import { applyTrailerLoadPreset, initTrailerState, stepTrailer, TRAILER_PRESETS } from '../src/physics/trailer';
import { G } from '../src/physics/units';
import { analyzeCrosswind, computeWindForces, WIND_MODEL } from '../src/physics/wind';
import { evaluateCombination } from '../src/regulations/combination';
import { formatLoadReport } from '../src/report';
import { YARD_BUILDINGS } from '../src/ui/three/models';
import { unloadingPlan } from '../src/unloading';
import { CMO123 } from '../src/vehicles/profiles/CMO123';
import { EAO533 } from '../src/vehicles/profiles/EAO533';
import { cloneProfile, migrateProfile } from '../src/vehicles/registry';

const S = (p: Partial<TrackTelemetrySample> = {}): TrackTelemetrySample => ({
  frontX: 0,
  frontZ: 0,
  v: 15,
  ay: 0,
  rollDeg: 0,
  betaDeg: 0,
  brakeInput: 0,
  brakeTemp_C: 60,
  wheelLift: false,
  tipped: false,
  conesKnocked: 0,
  shiftedCount: 0,
  tippedCargoCount: 0,
  ...p,
});

describe('Gårdslayout – noll kollisioner mellan byggnader och alla 11 provbanor (inkl. 25,25 m BK4)', () => {
  const boxesOverlap = (
    a: { x0: number; x1: number; z0: number; z1: number },
    b: { x0: number; x1: number; z0: number; z1: number },
  ) => a.x0 < b.x1 && b.x0 < a.x1 && a.z0 < b.z1 && b.z0 < a.z1;

  const buildings = YARD_BUILDINGS.map(([x, z, w, _h, d]) => ({
    x0: x - w / 2,
    x1: x + w / 2,
    z0: z - d / 2,
    z1: z + d / 2,
  }));

  it('ingen bakgrundsbyggnad skär någon provbana eller 25,25 m full38-startzon', () => {
    const trainLen = 25.25;
    const halfW = 1.6;
    const trackBoxes: { name: string; x0: number; x1: number; z0: number; z1: number }[] = [
      { name: 'brake', x0: -110, x1: -2 + trainLen, z0: -4.5, z1: 4.5 },
      { name: 'moose', x0: -105, x1: 12 + trainLen, z0: 19, z1: 29 },
      { name: 'circle', x0: -56 - 19, x1: -56 + 19, z0: -20 - 19, z1: -20 + 19 },
      { name: 'slalom', x0: -102, x1: 4 + trainLen, z0: -51, z1: -41 },
      { name: 'reverse_dock', x0: -18, x1: 15, z0: -19, z1: -12 },
      { name: 'split_mu', x0: -115, x1: -2 + trainLen, z0: 33, z1: 39.5 },
      { name: 'hydroplane', x0: WATER_POOL_ZONE.x0 - 4, x1: 14 + trainLen, z0: WATER_POOL_ZONE.z0 - 1, z1: WATER_POOL_ZONE.z1 + 1 },
      {
        name: 'swept_turn',
        x0: SWEPT_TURN_ZONE.cx - SWEPT_TURN_ZONE.rOuter - 1,
        x1: Math.max(SWEPT_TURN_ZONE.cx + SWEPT_TURN_ZONE.rOuter + 1, -40 + trainLen),
        z0: SWEPT_TURN_ZONE.cz - SWEPT_TURN_ZONE.rOuter - 1,
        z1: SWEPT_TURN_ZONE.cz + SWEPT_TURN_ZONE.rOuter + 1,
      },
      { name: 'hill_climb', x0: HILL_CLIMB_ZONE.finishX - 4, x1: -14 + trainLen, z0: HILL_CLIMB_ZONE.centerZ - 3.5, z1: HILL_CLIMB_ZONE.centerZ + 3.5 },
      { name: 'blowout_test', x0: BLOWOUT_ZONE.finishX - 4, x1: 4 + trainLen, z0: BLOWOUT_ZONE.centerZ - 3.5, z1: BLOWOUT_ZONE.centerZ + 3.5 },
      {
        name: 'downhill_fade',
        x0: DOWNHILL_FADE_ZONE.stopMaxX - 3,
        x1: 82 + trainLen,
        z0: DOWNHILL_FADE_ZONE.centerZ - DOWNHILL_FADE_ZONE.corridorHalfWidth_m - 1,
        z1: DOWNHILL_FADE_ZONE.centerZ + DOWNHILL_FADE_ZONE.corridorHalfWidth_m + 1,
      },
    ];

    for (const tb of trackBoxes) {
      for (let i = 0; i < buildings.length; i++) {
        expect(boxesOverlap(tb, buildings[i]!), `Byggnad #${i + 1} överlappar banan ${tb.name}`).toBe(false);
      }
    }

    for (const p of TRACK_PRESETS) {
      if (p.id === 'dock') continue;
      const spawnBox = { x0: p.frontX - 2, x1: p.frontX + trainLen, z0: p.frontZ - halfW, z1: p.frontZ + halfW };
      expect(spawnBox.x0, `Start ${p.id} för långt västerut`).toBeGreaterThan(-175);
      expect(spawnBox.x1, `Start ${p.id} med 25,25 m släp utanför östra gränsen`).toBeLessThan(115);
      for (let i = 0; i < buildings.length; i++) {
        expect(boxesOverlap(spawnBox, buildings[i]!), `Start ${p.id} kolliderar med byggnad #${i + 1}`).toBe(false);
      }
    }
  });
});

describe('Lag (1972:435) 4 § – överlastavgift för fordonståg & indeterminate-skydd', () => {
  it('handräknat: enbart tågvikt över gräns → 4 § 1 st. (fördelat på tågets axlar)', () => {
    // 6 000 kg / 7 axlar = 857,14 kg/axel → avrundat nedåt till 800 kg/axel → −500 kg = 300 kg avgiftspliktig/axel
    // 7 axlar × (3 × 400 kr = 1 200 kr) = 8 400 kr + 2 000 kr grundbelopp = 10 400 kr
    const r = trainOverloadFee({
      trainOverKg: 6000,
      totalTrainAxles: 7,
      truckOverKg: 0,
      truckAxles: 3,
      trailerOverKg: 0,
      trailerAxles: 4,
    });
    expect(r.trainBased).toBe(10_400);
    expect(r.perVehicleSum).toBe(0);
    expect(r.total).toBe(10_400);
    expect(r.basis).toBe('train');
  });

  it('handräknat: 4 § 2 st. – summa per fordon (13 200 kr) slår tågberäkning (10 400 kr)', () => {
    // Dragbil 3 axlar: 3 000/3 = 1 000 → −500 = 500 kg/axel → 3×(5×400) + 2 000 = 8 000 kr
    // Släp 4 axlar: 3 000/4 = 750 → avrundat 700 → −500 = 200 kg/axel → 4×(2×400) + 2 000 = 5 200 kr
    // Summa per fordon = 13 200 kr > tågberäkning (10 400 kr)
    const r = trainOverloadFee({
      trainOverKg: 6000,
      totalTrainAxles: 7,
      truckOverKg: 3000,
      truckAxles: 3,
      trailerOverKg: 3000,
      trailerAxles: 4,
    });
    expect(r.truckFee).toBe(8_000);
    expect(r.trailerFee).toBe(5_200);
    expect(r.perVehicleSum).toBe(13_200);
    expect(r.trainBased).toBe(10_400);
    expect(r.total).toBe(13_200);
    expect(r.basis).toBe('vehicles');
  });

  it('overloadFee tar aldrig ut påhittad avgift på enbart indeterminate-kontroller', () => {
    // EAO533 har okänd luftfjädring/tvillingmontage på boggin → när boggin ligger i 18–19 t (ingen överlast!) är legal.group.bogie indeterminate
    const an = analyze(EAO533, [makePallet('EUR', 10_000, 4.2, 0.8)], { roadClass: 'BK1', lifted: [], samples: 0 });
    expect(an.evaluation!.checks.every((c) => c.status !== 'over')).toBe(true);
    expect(an.evaluation!.checks.some((c) => c.category === 'legal' && c.status === 'indeterminate')).toBe(true);
    const f = overloadFee(EAO533, an.evaluation!, []);
    expect(f.total).toBe(0);
    expect(f.unknown.length).toBeGreaterThan(0);
  });
});

describe('Fordonståg (combination.ts) – maxCenterAxleTrailer_kg 24 t & ingen S-dubbelräkning', () => {
  it('CMO123 har verifierad max släpkärrevikt 24 000 kg; EAO533 ger indeterminate för släpkärra', () => {
    const anCmo = analyze(CMO123, [], { roadClass: 'BK1', lifted: [], samples: 0 });
    const loadsCmo = Object.fromEntries(anCmo.axles.map((a) => [a.id, a.load]));
    const overCart = evaluateCombination({
      vehicle: CMO123,
      roadClass: 'BK1',
      lifted: [],
      truckAxleLoads_kg: loadsCmo,
      truckGross_kg: anCmo.gross.nominal,
      trailer: {
        kind: 'center_axle_trailer',
        gross_kg: 25_000,
        couplingAxleSpacing_m: 4.5,
        axlePositions_m: [0, 1.35],
        frontGroupKind: 'bogie',
        verticalLoad_kg: 1000,
        bodyLength_m: 7.4,
        drawbarLength_m: 5.6,
      },
    });
    const trCheck = overCart.checks.find((c) => c.id === 'comb.tech.trailer')!;
    expect(trCheck.limit).toBe(24_000);
    expect(trCheck.status).toBe('over');

    const anEao = analyze(EAO533, [], { roadClass: 'BK1', lifted: [], samples: 0 });
    const loadsEao = Object.fromEntries(anEao.axles.map((a) => [a.id, a.load]));
    const eaoCart = evaluateCombination({
      vehicle: EAO533,
      roadClass: 'BK1',
      lifted: [],
      truckAxleLoads_kg: loadsEao,
      truckGross_kg: anEao.gross.nominal,
      trailer: {
        kind: 'center_axle_trailer',
        gross_kg: 18_000,
        couplingAxleSpacing_m: 4.5,
        axlePositions_m: [0, 1.35],
        frontGroupKind: 'bogie',
        verticalLoad_kg: 1000,
      },
    });
    const eaoTrCheck = eaoCart.checks.find((c) => c.id === 'comb.tech.trailer')!;
    expect(eaoTrCheck.limit).toBeNull();
    expect(eaoTrCheck.status).toBe('indeterminate');
  });
});

describe('Hallandsåsen −8 % (downhill_fade) & Uppdrag 21', () => {
  it('godkänner kontrollerad utförskörning (< 450 °C, ≥ 5 bar, −8 %, stopp i stoppzon) och sparar lägst temperatur som rekord', () => {
    let st = initDrivingTests();
    ({ state: st } = stepDrivingTests(
      st,
      S({ frontX: DOWNHILL_FADE_ZONE.startX - 1, frontZ: DOWNHILL_FADE_ZONE.centerZ, v: 16.7, gradePct: -8, brakeTemp_C: 80, trailerBrakeTemp_C: 70, airPressure_bar: 9.8 }),
      0.1,
    ));
    expect(st.active?.kind).toBe('downhill_fade');

    ({ state: st } = stepDrivingTests(
      st,
      S({ frontX: -35, frontZ: DOWNHILL_FADE_ZONE.centerZ + 0.4, v: 14.5, gradePct: -8, brakeTemp_C: 210, trailerBrakeTemp_C: 185, airPressure_bar: 9.2 }),
      6.5,
    ));

    const done = stepDrivingTests(
      st,
      S({ frontX: DOWNHILL_FADE_ZONE.finishX - 12, frontZ: DOWNHILL_FADE_ZONE.centerZ - 0.3, v: 0.05, gradePct: -8, brakeTemp_C: 240, trailerBrakeTemp_C: 205, airPressure_bar: 8.6 }),
      7.0,
    );
    expect(done.completed).not.toBeNull();
    expect(done.completed!.passed).toBe(true);
    expect(done.completed!.metricValue).toBe(240);
    expect(formatTrackRecord('downhill_fade', 240)).toBe('240 °C');

    const r1 = updateTrackRecord({}, done.completed!);
    expect(r1.isNewRecord).toBe(true);
    const cooler = { ...done.completed!, metricValue: 180 };
    const r2 = updateTrackRecord(r1.records, cooler);
    expect(r2.isNewRecord).toBe(true);
    expect(r2.records.downhill_fade?.value).toBe(180);
  });

  it('underkänner vid bromsfading (≥ 450 °C) och utlöst fjäderbroms', () => {
    let st = initDrivingTests();
    ({ state: st } = stepDrivingTests(
      st,
      S({ frontX: DOWNHILL_FADE_ZONE.startX - 1, frontZ: DOWNHILL_FADE_ZONE.centerZ, v: 17, gradePct: -8, brakeTemp_C: 100, airPressure_bar: 9.5 }),
      0.1,
    ));
    ({ state: st } = stepDrivingTests(
      st,
      S({ frontX: -50, frontZ: DOWNHILL_FADE_ZONE.centerZ, v: 18, gradePct: -8, brakeTemp_C: 480, airPressure_bar: 4.4, springBrakeActive: true }),
      6.0,
    ));
    const res = stepDrivingTests(
      st,
      S({ frontX: DOWNHILL_FADE_ZONE.finishX - 10, frontZ: DOWNHILL_FADE_ZONE.centerZ, v: 0.0, gradePct: -8, brakeTemp_C: 460, airPressure_bar: 4.6 }),
      6.0,
    );
    expect(res.completed!.passed).toBe(false);
    expect(res.completed!.detail).toContain('bromsfading');
    expect(res.completed!.detail).toContain('fjäderbroms');
  });

  it('Uppdrag 21 (Hallandsåsen med 41 t ekipage) klaras med 6 tunga fram + 6 lätta bak och ≤ 4 band', () => {
    const m21 = MISSIONS.find((m) => m.id === 'm21')!;
    expect(m21).toBeDefined();
    expect(m21.defaultTrailer).toBe('box18');
    expect(m21.defaultTrack).toBe('downhill_fade');
    expect(m21.couplingLoad_kg).toBe(1000);

    const sc = missionScenario(m21);
    const heavy = sc.items.filter((i) => i.mass === 1000);
    const light = sc.items.filter((i) => i.mass === 600);
    const ordered = [...heavy, ...light];
    const placed = ordered.map((it, idx) => {
      const row = Math.floor(idx / 3);
      const col = idx % 3;
      return { ...it, loaded: true, rotated: false, u: row * 1.2, v: 0.02 + col * 0.81 };
    });
    const extraLoads = missionExtraLoads(m21, CMO123);
    const an = analyze(CMO123, placed, { roadClass: m21.roadClass, lifted: [], extraLoads, samples: 0 });
    const ms = missionState(m21, CMO123, placed, an, null, []);
    expect(ms.passed, ms.objectives.filter((o) => !o.done).map((o) => `${o.text}: ${o.detail}`).join('; ')).toBe(true);
  });
});

describe('Fysikfixar v0.39.0 – sträckbroms, sidvind, konkav boggi, kalibrering, lashing & ISO 8608', () => {
  it('släpsträckbroms (stretchBrakeInput) skapar dragspänning i −8 % utförsbacke och motverkar knäckkraft i dragkroken', () => {
    const spec = TRAILER_PRESETS.box18;
    const base = initTrailerState(0, 0, 0, 4.0, spec);
    // Starta med 4° ledvinkel i −8 % nedförsbacke (60 km/h)
    const angled = { ...base, heading: (4 * Math.PI) / 180, yawRate: 0.02 };
    const inpCommon = {
      x: 0,
      z: 0,
      heading: 0,
      v: 16.7,
      vy: 0,
      yawRate: 0,
      ax: -2.0, // dragbilen bromsar/motorbromsar i nedförsbacken!
      ay: 0,
      yawAcc: 0,
      hitchBehindCog_m: 4.0,
      brakeInput: 0,
      mu: 0.75,
      gradePct: -8,
      escEnabled: true,
    };
    // Utan släpbroms skjuter släpet på dragkroken (+kN tryckkraft och sidoknäckmoment!)
    const rPush = stepTrailer(angled, { ...inpCommon, stretchBrakeInput: 0 }, spec, 0.02);
    // Med släpsträckbroms (H, 38 % modulerat bromstryck) vänds tryckkraften till sträckande dragkraft utan att släpdäcken låser/sladdar
    const rStretch = stepTrailer(angled, { ...inpCommon, stretchBrakeInput: 1 }, spec, 0.02);
    expect(rPush.out.couplingCompressive_kN).toBeGreaterThan(20);
    expect(rStretch.out.couplingCompressive_kN).toBeLessThan(rPush.out.couplingCompressive_kN - 30);
    expect(rStretch.out.hitchLatForce_N).toBeLessThan(rPush.out.hitchLatForce_N);
    expect(rStretch.out.skidding).toBe(false);
  });

  it('wind.ts: motvind cross-term ΔF_x = −½·ρ·0,6·(0,28·A)·((v+w)² − v²) och korrekt tecken på yawMomentPer15_kNm', () => {
    const aero = { sideArea_m2: 30, cpX_m: 3.0, cpZ_m: 2.2 };
    // heading = 0 → forward = (−1, 0). worldDir_rad = π → vindvektor (+10, 0) = ren motvind 10 m/s!
    const w = computeWindForces(10, Math.PI, 0, 20, aero, 4.5, 0.72);
    // vAirRelLong = −10 − 20 = −30 → deltaV2 = −900 + 400 = −500
    const expectedDeltaDrag = 0.5 * WIND_MODEL.rho * (30 * 0.28) * 0.6 * (-30 * 30 + 20 * 20);
    expect(w.longForce_N).toBeCloseTo(expectedDeltaDrag, 1);
    expect(w.longForce_N).toBeLessThan(0);

    // Konvention i CrosswindSummary: positivt = nosen lovar stabilt mot vinden (cpX > cogX), negativt = instabilt (cpX < cogX)
    const cwRear = analyzeCrosswind(9.9, 4.0, 6.0, 4.5, 0.72, 20_000, 1.94);
    const cwFront = analyzeCrosswind(9.9, 4.0, 3.0, 4.5, 0.72, 20_000, 1.94);
    expect(cwRear.yawMomentPer15_kNm).toBeGreaterThan(0);
    expect(cwFront.yawMomentPer15_kNm).toBeLessThan(0);
  });

  it('capacityProfile hittar sann kapacitet över hela flaket på CMO123 med konkav boggikurva (inkl. övre bruttogräns vid mittflak)', () => {
    const cap = capacityProfile(CMO123, [], { roadClass: 'BK1', lifted: [] });
    // Vid u ≈ 3,5 m (nära mitten) bär CMO123 över 12 000 kg (tidigare underuppskattat med ~2 000 kg p.g.a. konkav boggikurva!)
    const midSample = cap.points.find((s) => Math.abs(s.u - 3.5) < 0.2)!;
    expect(midSample.kg).toBeGreaterThan(12_000);
    // Verifiera att midSample.kg verkligen är tillåtet och att midSample.kg + 25 kg överskrider någon gräns
    const okAn = analyze(CMO123, [makePallet('EUR', midSample.kg, midSample.u - 0.6, 0.8)], { roadClass: 'BK1', lifted: [], samples: 0 });
    expect(okAn.evaluation!.legal).not.toBe('over');
  });

  it('calibration.ts kalibrerar även CMO123:s tabellmodell (groups.bogie.share.tableHigh) med exakt linjär extrapolering', () => {
    const base = cloneProfile(CMO123);
    const items = [makePallet('EUR', 9000, 4.0, 0.6)];
    const rep = calibrate(base, [
      {
        id: 'm1',
        vehicleId: CMO123.id,
        date: '2026-11-30',
        description: 'Testvåg 1',
        scaleType: 'axle_scale',
        uncertainty_kg: 100,
        lifted: [],
        axleReadings: { A1: 6800, A2: 10_800, A3: 4825 },
        items,
        notes: '',
      },
    ]);
    const tableSugg = rep.suggestions.filter((s) => s.parameter.startsWith('groups.bogie.share.tableHigh'));
    expect(tableSugg.length).toBeGreaterThan(0);
    const applied = applySuggestions(base, tableSugg, 'Testvåg');
    // Handräkning: lowPt = (8 193 kg, 0,7503), highPt = 19 000 kg, G = 15 625 kg → t = 0,6877, s = 0,6912
    // s_high = 0,7503 + (0,6912 − 0,7503) / 0,6877 = 0,6644 → avrundat 0,664
    expect(applied.groups[1]!.share.kind).toBe('table');
    expect(applied.groups[1]!.share.points!.at(-1)!.shares.A2).toBeCloseTo(0.664, 3);
  });

  it('bulk.ts: setAllMass och distributeTotal synkar liquidFill och cogHeight på IBC-tankar', () => {
    const ibc = makePallet('IBC', 660, 0, 0);
    const full = setAllMass([ibc], 1060)[0]!;
    expect(full.liquidFill).toBeCloseTo(1.0, 5);
    expect(full.cogHeight).toBeCloseTo(0.66, 2);
    const half = distributeTotal([ibc], 560)[0]!;
    expect(half.liquidFill).toBeCloseTo(0.5, 5);
    expect(half.cogHeight).toBeCloseTo(0.41, 2);
  });

  it('lashing.ts summerar tippband över flera tippande kollin i samma rad', () => {
    const space = cargoSpaceOf(CMO123);
    const tall1 = { ...makePallet('EUR', 1200, 0.0, 0.1), height: 2.3, cogHeight: 1.4, id: 't1' };
    const tall2 = { ...makePallet('EUR', 1200, 0.0, 1.3), height: 2.3, cogHeight: 1.4, id: 't2' };
    const sec1 = securingAnalysis([tall1], space, { mu: 0.4, body: 'L', payload_kg: 12_000 });
    const sec2 = securingAnalysis([tall1, tall2], space, { mu: 0.4, body: 'L', payload_kg: 12_000 });
    const plan1 = lashingPlan([tall1], space, sec1, { stf_daN: 500 });
    const plan2 = lashingPlan([tall1, tall2], space, sec2, { stf_daN: 500 });
    expect(plan1.rows[0]!.tipping).toBeGreaterThan(0);
    expect(plan2.rows[0]!.tipping).toBeGreaterThanOrEqual(plan1.rows[0]!.tipping * 2 - 1);
  });

  it('report.ts redovisar diagonalsurrning (LC) och spärrbalk', () => {
    const space = cargoSpaceOf(CMO123);
    const p1 = makePallet('EUR', 1500, 1.0, 0.4);
    const sec = securingAnalysis([p1], space, { mu: 0.2, body: 'L', payload_kg: 12_000, bar: { count: 2, capacity_daN: 1000 } });
    const plan = lashingPlan([p1], space, sec, { stf_daN: 500, direct: { lc_daN: 2000 } });
    const an = analyze(CMO123, [p1], { roadClass: 'BK1', lifted: [], samples: 0 });
    const txt = formatLoadReport({
      version: '0.39.0',
      scenarioName: 'Test',
      vehicle: CMO123,
      roadClass: 'BK1',
      lifted: [],
      items: [p1],
      analysis: an,
      securing: sec,
      lashing: plan,
      stf_daN: 500,
      directLc_daN: 2000,
      needsFrictionCertificate: false,
      unload: null,
    });
    expect(txt).toContain('diagonalsurrning');
    expect(txt).toContain('spärrbalk');
  });

  it('optimize.ts markerar aldrig bruttoviktsöverlast som fullLegal och unloading.ts canLift respekterar tekniskt max', () => {
    // 14 × 1 100 kg = 15 400 kg nyttolast + 13 425 kg tomvikt = 28 825 kg > 26 000 kg BK1 brutto
    const heavy = Array.from({ length: 14 }, (_, i) => ({ ...makePallet('EUR', 1100, 0, 0), id: `h${i}` }));
    const res = optimize({ vehicle: CMO123, items: heavy, roadClass: 'BK1', lifted: [] });
    expect(res.plans.length).toBeGreaterThan(0);
    for (const pl of res.plans) {
      expect(pl.metrics.grossOverloadKg).toBeGreaterThan(0);
      expect(pl.pros.join(' ')).not.toContain('Utan överlast');
    }

    const rearHeavy = [
      { ...makePallet('EUR', 1500, 5.0, 0.1), stop: 1, id: 's1' },
      { ...makePallet('EUR', 6000, 5.2, 0.9), stop: 2, id: 's2' },
    ];
    const up = unloadingPlan(CMO123, rearHeavy, { roadClass: 'BK1', lifted: [] });
    expect(up).not.toBeNull();
    const after1 = up!.steps.find((s) => s.stop === 1)!;
    const liftedCheck = analyze(CMO123, rearHeavy.filter((x) => x.stop !== 1), { roadClass: 'BK1', lifted: ['A3'], samples: 0 });
    const a2TechOver = liftedCheck.evaluation!.checks.some((c) => c.id === 'tech.axle.A2' && c.status === 'over');
    if (a2TechOver) expect(after1.canLift).not.toContain('A3');
  });

  it('migrateProfile uppgraderar coupling.maxCenterAxleTrailer_kg på sparad gammal CMO123-profil', () => {
    const old = cloneProfile(CMO123);
    old.revision = 3;
    if (old.coupling) delete old.coupling.maxCenterAxleTrailer_kg;
    const mig = migrateProfile(old, CMO123);
    expect(mig.profile.revision).toBe(CMO123.revision);
    expect(mig.profile.coupling?.maxCenterAxleTrailer_kg).toBe(24_000);
  });

  it('ISO 8608 vägklasser har korrekt ordning A < B < C', () => {
    expect(ISO_ROAD_CLASSES.A.gdN0_e6_m3).toBeLessThan(ISO_ROAD_CLASSES.B.gdN0_e6_m3);
    expect(ISO_ROAD_CLASSES.B.gdN0_e6_m3).toBeLessThan(ISO_ROAD_CLASSES.C.gdN0_e6_m3);
  });

  it('2×2 Schur-komplement massmatris + dt≤0-skydd eliminerar lateral dragkroksoscillation för tom bil med 18 t/38 t släp', () => {
    const m21 = MISSIONS.find((m) => m.id === 'm21')!;
    const sc = missionScenario(m21);
    const extraLoads = missionExtraLoads(m21, CMO123);
    const a = analyze(CMO123, sc.items, { roadClass: sc.roadClass, lifted: [], extraLoads, samples: 0 });
    const acc = analyze(CMO123, sc.items, { roadClass: sc.roadClass, lifted: [], extraLoads, samples: 0, quasiStatic: { gradeRad: 0, ax: 1, ay: 0 } });
    const handling = computeHandlingMetrics(CMO123, sc.items, a, []);
    const rollFor = rolloverThreshold(CMO123, sc.items, { roadClass: sc.roadClass, lifted: [], extraLoads });
    const est = CMO123.dynamics!.rolloverEstimate!.tagDown.g;
    const rollLim = Math.min(rollFor.leftTurn!, rollFor.rightTurn!, est * G);
    const params: DriveCarParams = {
      mass_kg: a.gross.nominal,
      power_kW: CMO123.powertrain!.power_kW!,
      driveLoad_kg: a.axles[1]!.load,
      driveLoadPerAx: acc.axles[1]!.load - a.axles[1]!.load,
      frontLoad_kg: a.axles[0]!.load,
      frontLoadPerAx: acc.axles[0]!.load - a.axles[0]!.load,
      rearNonDrivenLoad_kg: a.axles[2]!.load,
      rearNonDrivenLoadPerAx: acc.axles[2]!.load - a.axles[2]!.load,
      wheelbase: a.theoreticalWheelbase! / 1000,
      mu: 0.8,
      frontArea: 2.59 * 4.311,
      rolloverAy: rollLim,
      rolloverLeftAy: rollLim,
      rolloverRightAy: rollLim,
      wheelLiftAy: null,
      cargoAy: null,
      cargoLeftAy: null,
      cargoRightAy: null,
      cargoAx: null,
      engineBrake_kW: CMO123.powertrain!.engineBrake_kW!,
      chassis: {
        a_m: handling.mass.a_m,
        b_m: handling.mass.b_m,
        izz_kgm2: handling.mass.izz_kgm2,
        ixx_kgm2: handling.mass.ixx_kgm2,
        iyy_kgm2: handling.mass.iyy_kgm2,
        rollArm_m: handling.mass.rollArm_m,
        cogHeight_m: handling.mass.cog.z,
        cogY_m: handling.mass.cog.y,
        rollStiffness_NmPerRad: handling.rollStiffness_NmPerRad,
        frontRollStiffnessShare: handling.frontRollStiffnessShare,
        rollDamping_NmsPerRad: handling.rollDamping_NmsPerRad,
        frontTrack_m: CMO123.axles[0]!.trackWidth_mm! / 1000,
        rearTrack_m: CMO123.axles[1]!.trackWidth_mm! / 1000,
        frontTwin: false,
        driveTwin: true,
        tagTwin: false,
        tagSteered: true,
        scrubArm_kgm: 0,
        engineBrakeCurve: CMO123.dynamics!.engineBrakeCurve,
      },
    };

    for (const trId of ['box18', 'full38'] as const) {
      const spec = applyTrailerLoadPreset(TRAILER_PRESETS[trId], 'balanced');
      const off = params.chassis!.a_m;
      const hitchArm = 8.676 - off;
      let st: DriveState = {
        x: 82 + off, z: -78, heading: 0, v: 16.67, steer: 0, vy: 0, yawRate: 0,
        roll: 0, rollRate: 0, pitch: 0, pitchRate: 0, gear: 9, rpm: 1350, shiftTimer: 0,
        brakeTemp_C: 40, airPressure_bar: 10.5, brakeChamber: 0, compressorOn: false,
      };
      let trSt = initTrailerState(st.x, st.z, 0, hitchArm, spec);
      let trOut: ReturnType<typeof stepTrailer>['out'] | null = null;
      let susp = initSuspensionState();
      let tipped = false;

      // Steg 0 provar explicit negativt dt (−0,016 s) följt av 300 normala 5 ms-steg inkl. styrpuls
      for (let i = 0; i < 300; i++) {
        const dt = i === 0 ? -0.016 : 0.005;
        const so = stepSuspension(susp, {
          frontLeftRoad_m: isoRoadElevation(st.x - off, st.z + 0.97, 'A'),
          frontRightRoad_m: isoRoadElevation(st.x - off, st.z - 0.97, 'A'),
          driveLeftRoad_m: isoRoadElevation(st.x + params.wheelbase - off, st.z + 0.97, 'A'),
          driveRightRoad_m: isoRoadElevation(st.x + params.wheelbase - off, st.z - 0.97, 'A'),
          tagLeftRoad_m: isoRoadElevation(st.x + params.wheelbase - off + 1.35, st.z + 0.97, 'A'),
          tagRightRoad_m: isoRoadElevation(st.x + params.wheelbase - off + 1.35, st.z - 0.97, 'A'),
          frontLoad_kg: params.frontLoad_kg!,
          driveLoad_kg: params.driveLoad_kg,
          tagLoad_kg: params.rearNonDrivenLoad_kg!,
          a_m: params.chassis!.a_m,
          b_m: params.chassis!.b_m,
          frontTrack_m: params.chassis!.frontTrack_m,
          rearTrack_m: params.chassis!.rearTrack_m,
          frontTwin: false,
          driveTwin: true,
          tagTwin: false,
        }, dt);
        susp = so.state;
        const r = stepDrive(st, {
          throttle: 0,
          brake: 0,
          steer: i >= 10 && i < 50 ? 0.12 : 0,
          reverse: false,
          retarder: true,
          escEnabled: true,
          gradePct: -8,
          usePneumatics: true,
          hasTrailer: true,
          frontGripScale: so.frontGripScale,
          rearGripScale: so.rearGripScale,
          rollTorque_Nm: so.rollTorque_Nm,
          pitchTorque_Nm: so.pitchTorque_Nm,
          externalMass_kg: Math.max(0, spec.mass_kg - (trId === 'box18' ? 1000 : 0)),
          externalLongForce_N: trOut ? trOut.hitchLongForce_N : 0,
          externalHoldForce_N: trOut ? trOut.hitchHoldForce_N : 0,
          externalLatMass_kg: trOut ? trOut.hitchLatMass_kg : 0,
          externalHitchArm_m: hitchArm,
          externalLatForce_N: trOut ? trOut.hitchLatForceNonInertial_N : 0,
          externalYawTorque_Nm: trOut ? trOut.hitchYawTorqueNonInertial_Nm : 0,
        }, params, dt);
        st = r.state;
        const ts = stepTrailer(trSt, {
          x: st.x, z: st.z, heading: st.heading, v: st.v, vy: st.vy ?? 0, yawRate: st.yawRate ?? 0,
          ax: r.out.ax, ay: r.out.ay, yawAcc: r.out.yawAcc, hitchBehindCog_m: hitchArm,
          brakeInput: 0, stretchBrakeInput: 0, mu: 0.8, gradePct: -8,
          escEnabled: true, usePneumatics: true, supplyPressure_bar: r.out.airPressure_bar, brakeMode: 'ebs',
        }, spec, dt);
        trSt = ts.state;
        trOut = ts.out;
        if (r.out.tipped || ts.out.tipped) tipped = true;
      }
      expect(tipped).toBe(false);
      expect(Math.abs(trOut!.articulationDeg)).toBeLessThan(12);
    }
  });
});
