import { describe, expect, it } from 'vitest';
import {
  evaluateCouplingAlignment,
  parkTrailerFromState,
  VBG_COUPLING_MODEL,
} from '../src/physics/couplingDock';
import { DRIVE_TEST, stepDrive, type DriveCarParams, type DriveState } from '../src/physics/drive';
import { initTrailerState, stepTrailer, TRAILER_PRESETS } from '../src/physics/trailer';
import {
  applyTractionAssist,
  effectiveTagSteered,
  evaluateTrailerAxleLift,
  TRAILER_AXLE_LIFT_MODEL,
  TRACTION_ASSIST_MODEL,
} from '../src/physics/tractionAssist';

const baseParams: DriveCarParams = {
  mass_kg: 24_000,
  power_kW: 345,
  driveLoad_kg: 10_000,
  driveLoadPerAx: 320,
  frontLoad_kg: 7_500,
  frontLoadPerAx: -480,
  rearNonDrivenLoad_kg: 6_500,
  rearNonDrivenLoadPerAx: 160,
  wheelbase: 5.15,
  mu: 0.78,
  frontArea: 9.8,
  rolloverAy: 5.5,
  wheelLiftAy: 4.5,
  cargoAy: null,
  cargoAx: null,
  engineBrake_kW: 340,
  chassis: {
    a_m: 3.1,
    b_m: 2.05,
    izz_kgm2: 145_000,
    ixx_kgm2: 24_000,
    iyy_kgm2: 155_000,
    rollArm_m: 1.05,
    cogHeight_m: 1.75,
    cogY_m: 0,
    rollStiffness_NmPerRad: 1_250_000,
    frontRollStiffnessShare: 0.34,
    rollDamping_NmsPerRad: 75_000,
    frontTrack_m: 2.04,
    rearTrack_m: 1.84,
    frontTwin: false,
    driveTwin: true,
    tagTwin: false,
    tagSteered: true,
    scrubArm_kgm: 0,
  },
};

describe('Fysisk VBG-koppling på gården (couplingDock.ts)', () => {
  it('parkerar släpet exakt och utvärderar VBG-fångsttrattens gränser & riktningstips', () => {
    const spec = TRAILER_PRESETS.box12;
    const trSt = initTrailerState(-20, 0, 0, 4.5, spec);
    const parked = parkTrailerFromState('box12', spec, trSt);
    expect(parked.eyeX).toBeCloseTo(trSt.hitchX, 5);
    expect(parked.eyeZ).toBeCloseTo(trSt.hitchZ, 5);

    // Exakt inne i VBG-tratten i krypfart → kan låsa!
    const exact = evaluateCouplingAlignment(parked.eyeX - 0.12, parked.eyeZ + 0.04, 0.05, -0.5, parked);
    expect(exact.canLatch).toBe(true);
    expect(Math.abs(exact.latErr_m)).toBeLessThanOrEqual(VBG_COUPLING_MODEL.maxLatError_m);
    expect(exact.hint).toContain('VBG-tratten');

    // För långt fram (3,5 m) → nekas med avståndsguide
    const far = evaluateCouplingAlignment(parked.eyeX - 3.5, parked.eyeZ, 0, -0.5, parked);
    expect(far.canLatch).toBe(false);
    expect(far.dist_m).toBeCloseTo(3.5, 3);
    expect(far.hint).toContain('Backa');

    // För stor sidoförskjutning (0,45 m > 0,18 m) → nekas
    const offSide = evaluateCouplingAlignment(parked.eyeX - 0.1, parked.eyeZ + 0.45, 0, -0.4, parked);
    expect(offSide.canLatch).toBe(false);
    expect(Math.abs(offSide.latErr_m)).toBeGreaterThan(VBG_COUPLING_MODEL.maxLatError_m);

    // För hög backfart (3,0 m/s = 10,8 km/h > 5,5 km/h) → nekas
    const fast = evaluateCouplingAlignment(parked.eyeX - 0.1, parked.eyeZ, 0, -3.0, parked);
    expect(fast.canLatch).toBe(false);
    expect(fast.speed_kmh).toBeGreaterThan(VBG_COUPLING_MODEL.maxApproachSpeed_kmh);
    expect(fast.hint).toContain('För hög fart');
  });
});

describe('ECAS Boggipress, Släpets axellyft & Backlås A3 (tractionAssist.ts)', () => {
  it('bevarar total boggivikt exakt, begränsar till +30 % över 11,5 t och trappar av 26–30 km/h', () => {
    const rLow = applyTractionAssist(10_000, 6_500, 10, true);
    // Max på drivaxeln = 11 500 × 1,30 = 14 950 kg → kan ta +4 950 kg; A3 har 6 500 - 1 200 = 5 300 kg ledigt
    expect(rLow.transfer_kg).toBeCloseTo(4_950, 3);
    expect(rLow.driveLoad_kg).toBeCloseTo(14_950, 3);
    expect(rLow.tagLoad_kg).toBeCloseTo(1_550, 3);
    expect(rLow.driveLoad_kg + rLow.tagLoad_kg).toBeCloseTo(16_500, 6);
    expect(rLow.activeNow).toBe(true);

    // Mitt i avtrappningen vid 28 km/h → exakt 50 % överföring
    const rMid = applyTractionAssist(10_000, 6_500, 28, true);
    expect(rMid.fadeFactor).toBeCloseTo(0.5, 6);
    expect(rMid.transfer_kg).toBeCloseTo(4_950 * 0.5, 3);

    // Vid 30 km/h → helt avstängd (0 kg överföring)
    const rOff = applyTractionAssist(10_000, 6_500, 30, true);
    expect(rOff.transfer_kg).toBe(0);
    expect(rOff.activeNow).toBe(false);

    // Lätt stödaxel begränsas av minTagResidual_kg (1 200 kg kvar på A3)
    const rLightTag = applyTractionAssist(9_000, 2_000, 10, true);
    expect(rLightTag.tagLoad_kg).toBeCloseTo(TRACTION_ASSIST_MODEL.minTagResidual_kg, 3);
    expect(rLightTag.transfer_kg).toBeCloseTo(800, 3);
  });

  it('lyfter släpets 1:a bakaxel enbart när bakgruppen klarar vikten och sänker rullmotstånd/skrubb', () => {
    // 2-axlig lätt kärra (10 t totalt, 600 kg krok → 9,4 t bakgrupp ≤ 10 t): får lyfta T1!
    const lightBogie = { ...TRAILER_PRESETS.box12, mass_kg: 10_000, couplingLoad_kg: 600 };
    const evOk = evaluateTrailerAxleLift(lightBogie, 'auto');
    expect(evOk.lifted).toBe(true);
    expect(evOk.liftedRearLocalIndex).toBe(0);
    expect(evOk.effectiveSpec.bogieSpread_m).toBe(0);
    expect(evOk.crrFactor).toBe(TRAILER_AXLE_LIFT_MODEL.crrFactorBogie);

    // Tung 18 t kärra (17,2 t bakgrupp > 10 t): spärras trots 'up'!
    const heavyBogie = TRAILER_PRESETS.box18;
    const evBlocked = evaluateTrailerAxleLift(heavyBogie, 'up');
    expect(evBlocked.lifted).toBe(false);
    expect(evBlocked.allowedByWeight).toBe(false);
    expect(evBlocked.crrFactor).toBe(1);

    // 5-axligt BK4-fullsläp med lätt last (bakgrupp 15 t ≤ 18 t): får lyfta 1:a trippelaxeln!
    const lightTriple = { ...TRAILER_PRESETS.full38, mass_kg: 28_000 };
    const evTriple = evaluateTrailerAxleLift(lightTriple, 'up');
    expect(evTriple.lifted).toBe(true);
    expect(evTriple.crrFactor).toBe(TRAILER_AXLE_LIFT_MODEL.crrFactorTriple);
    expect(evTriple.effectiveSpec.bogieSpread_m).toBeLessThan(lightTriple.bogieSpread_m);

    // Backlås på medstyrande stödaxel A3
    expect(effectiveTagSteered(true, false, true)).toBe(true);
    expect(effectiveTagSteered(true, true, false)).toBe(true);
    expect(effectiveTagSteered(true, true, true)).toBe(false);
    expect(effectiveTagSteered(false, false, false)).toBe(false);
  });
});

describe('I-Shift körlägen, Krypväxel C1/RC1, Boggipress i drive.ts & släp-crrFactor i trailer.ts', () => {
  it('krypväxel C1/RC1 begränsar farten strikt till ≤ 1,0 m/s (3,6 km/h) och väljer växel 0 / -3', () => {
    let st: DriveState = { x: 0, z: 0, heading: 0, v: 0, steer: 0, gear: 1, rpm: 650 };
    let lastOut = stepDrive(st, { throttle: 1, brake: 0, steer: 0, reverse: false, crawlerGear: true }, baseParams, 0.02).out;
    for (let i = 0; i < 150; i++) {
      const r = stepDrive(st, { throttle: 1, brake: 0, steer: 0, reverse: false, crawlerGear: true }, baseParams, 0.02);
      st = r.state;
      lastOut = r.out;
    }
    expect(lastOut.crawlerActive).toBe(true);
    expect(lastOut.gear).toBe(0);
    expect(st.v).toBeGreaterThan(0.95);
    expect(st.v).toBeLessThanOrEqual(DRIVE_TEST.vCrawlerMax + 1e-6);

    // Krypback RC1
    let stRev: DriveState = { x: 0, z: 0, heading: 0, v: 0, steer: 0, gear: -1, rpm: 650 };
    let revOut = stepDrive(stRev, { throttle: 1, brake: 0, steer: 0, reverse: true, crawlerGear: true }, baseParams, 0.02).out;
    for (let i = 0; i < 120; i++) {
      const r = stepDrive(stRev, { throttle: 1, brake: 0, steer: 0, reverse: true, crawlerGear: true }, baseParams, 0.02);
      stRev = r.state;
      revOut = r.out;
    }
    expect(revOut.gear).toBe(-3);
    expect(Math.abs(stRev.v)).toBeLessThanOrEqual(DRIVE_TEST.vCrawlerMax + 1e-6);
  });

  it('aktiverar I-Roll frirullning (650 rpm, lägre rullmotstånd) i Eco-läge i svag nedförsbacke', () => {
    const st: DriveState = { x: 0, z: 0, heading: 0, v: 18, steer: 0, gear: 11, rpm: 1200 };
    const eco = stepDrive(st, { throttle: 0, brake: 0, steer: 0, reverse: false, driveMode: 'eco', gradePct: -1.2 }, baseParams, 0.02);
    const std = stepDrive(st, { throttle: 0, brake: 0, steer: 0, reverse: false, driveMode: 'standard', gradePct: -1.2 }, baseParams, 0.02);
    expect(eco.out.iRollActive).toBe(true);
    expect(eco.out.rpm).toBe(650);
    expect(std.out.iRollActive).toBe(false);
    expect(eco.out.ax).toBeGreaterThan(std.out.ax); // rullar lättare med frikopplad drivlina!
  });

  it('boggipress i stepDrive ökar drivaxeltryck och ger bättre acceleration i halt motlut', () => {
    const icyParams: DriveCarParams = { ...baseParams, mu: 0.22 };
    const st: DriveState = { x: 0, z: 0, heading: 0, v: 1.5, steer: 0, gear: 2, rpm: 1100 };
    const withoutTa = stepDrive(st, { throttle: 1, brake: 0, steer: 0, reverse: false, gradePct: 4, tractionAssist: false }, icyParams, 0.02);
    const withTa = stepDrive(st, { throttle: 1, brake: 0, steer: 0, reverse: false, gradePct: 4, tractionAssist: true }, icyParams, 0.02);
    expect(withTa.out.tractionAssistActive).toBe(true);
    expect(withTa.out.tractionTransfer_kg).toBeGreaterThan(2000);
    expect(withTa.out.dynDrive_kg).toBeGreaterThan(withoutTa.out.dynDrive_kg + 2000);
    expect(withTa.out.ax).toBeGreaterThan(withoutTa.out.ax);
  });

  it('stepTrailer med upplyft släpaxel (crrFactor = 0,90) ger lägre rullmotståndskraft på dragkroken', () => {
    const spec = { ...TRAILER_PRESETS.box12, mass_kg: 10_000, couplingLoad_kg: 600 };
    const ts = initTrailerState(0, 0, 0, 4.0, spec);
    const trk = {
      x: 0,
      z: 0,
      heading: 0,
      v: 15,
      vy: 0,
      yawRate: 0,
      ax: 0,
      ay: 0,
      yawAcc: 0,
      hitchBehindCog_m: 4.0,
      brakeInput: 0,
      mu: 0.78,
      gradePct: 0,
      escEnabled: true,
    };
    const rDown = stepTrailer(ts, { ...trk, crrFactor: 1.0 }, spec, 0.02);
    const rUp = stepTrailer(ts, { ...trk, crrFactor: 0.9 }, spec, 0.02);
    // Mindre negativ (bromsande) längskraft på dragkroken när axeln är upplyft
    expect(rUp.out.hitchLongForce_N).toBeGreaterThan(rDown.out.hitchLongForce_N);
  });
});
