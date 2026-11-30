/**
 * Handräknade verifieringstester för däckpunktering (enkelhjul fram vs. dubbelmontage bak)
 * i både ren fysik (src/physics/tyres.ts) och 4-DOF realtidskörning (src/physics/drive.ts).
 */
import { describe, expect, it } from 'vitest';
import {
  analyzeBlowout,
  BLOWOUT_MODEL,
  computeBlowoutEffects,
  TYRE_COMPLIANCE_MODEL,
} from '../src/physics/tyres';
import { stepDrive, type DriveCarParams, type DriveInput, type DriveState } from '../src/physics/drive';

const g = 9.80665;

describe('Däckpunktering – handräknade krafter och moment (computeBlowoutEffects)', () => {
  it('none eller ogiltiga indata ger neutral effekt (0 drag, 0 moment, skalor = 1)', () => {
    const z1 = computeBlowoutEffects('none', 4500, 2.05, false, 20);
    expect(z1.dragForce_N).toBe(0);
    expect(z1.yawTorque_Nm).toBe(0);
    expect(z1.rollTorque_Nm).toBe(0);
    expect(z1.steeringPull_Nm).toBe(0);
    expect(z1.frontCorneringScale).toBe(1);
    expect(z1.frontGripScale).toBe(1);
    expect(z1.rearCorneringScale).toBe(1);
    expect(z1.rearGripScale).toBe(1);
    expect(z1.wheelDrop_m).toBe(0);

    const z2 = computeBlowoutEffects('FR', 0, 2.05, false, 20);
    expect(z2.dragForce_N).toBe(0);
    expect(z2.wheel).toBe('none');
  });

  it('framhjul enkelmontage (FR, 4 500 kg, T = 2,05 m, 20 m/s): exakt ΔF_x, M_z, C_α-tapp, lutning och rattdrag', () => {
    const load = 4500;
    const track = 2.05;
    const v = 20;
    const eff = computeBlowoutEffects('FR', load, track, false, v);

    const dCrr = BLOWOUT_MODEL.flatSingleCrr - BLOWOUT_MODEL.normalCrr; // 0,24 − 0,0065 = 0,2335
    const expectedDrag = dCrr * load * g * Math.tanh(v / 0.5); // ≈ 10 304,34 N
    const expectedYaw = -expectedDrag * (track / 2); // ≈ −10 561,95 Nm (drar åt höger)
    const expectedRoll = load * g * BLOWOUT_MODEL.singleDrop_m * 3.8; // > 0 (lutar åt höger)
    const expectedSteerPull =
      -expectedDrag * BLOWOUT_MODEL.kingpinScrubRadius_m * TYRE_COMPLIANCE_MODEL.steeringTorqueToHandwheel * 2.2;

    expect(eff.isFront).toBe(true);
    expect(eff.dragForce_N).toBeCloseTo(expectedDrag, 3);
    expect(eff.yawTorque_Nm).toBeCloseTo(expectedYaw, 3);
    expect(eff.yawTorque_Nm).toBeLessThan(-10_000);
    expect(eff.rollTorque_Nm).toBeCloseTo(expectedRoll, 3);
    expect(eff.rollTorque_Nm).toBeGreaterThan(0);
    expect(eff.steeringPull_Nm).toBeCloseTo(expectedSteerPull, 4);
    expect(eff.steeringPull_Nm).toBeLessThan(0);
    const expectedDefl = -(expectedDrag * BLOWOUT_MODEL.kingpinScrubRadius_m) / BLOWOUT_MODEL.kingpinComplianceStiffness_NmPerRad;
    expect(eff.steerDeflection_rad).toBeCloseTo(expectedDefl, 5);
    expect(eff.frontCorneringScale).toBeCloseTo(0.5 * (1 + BLOWOUT_MODEL.singleCorneringRemain), 9); // 0,61
    expect(eff.frontGripScale).toBeCloseTo(0.5 * (1 + BLOWOUT_MODEL.singleGripRemain), 9); // 0,64
    expect(eff.rearCorneringScale).toBe(1);
    expect(eff.rearGripScale).toBe(1);
    expect(eff.wheelDrop_m).toBeCloseTo(0.13, 6);
  });

  it('vänster framhjul (FL) ger exakt motsatta tecken på gir-, krängnings- och rattmoment jämfört med FR', () => {
    const fl = computeBlowoutEffects('FL', 4500, 2.05, false, 20);
    const fr = computeBlowoutEffects('FR', 4500, 2.05, false, 20);
    expect(fl.dragForce_N).toBeCloseTo(fr.dragForce_N, 6);
    expect(fl.yawTorque_Nm).toBeCloseTo(-fr.yawTorque_Nm, 6);
    expect(fl.rollTorque_Nm).toBeCloseTo(-fr.rollTorque_Nm, 6);
    expect(fl.steeringPull_Nm).toBeCloseTo(-fr.steeringPull_Nm, 6);
    expect(fl.steerDeflection_rad).toBeCloseTo(-fr.steerDeflection_rad, 6);
    expect(fl.yawTorque_Nm).toBeGreaterThan(0); // drar nosen åt vänster
    expect(fl.rollTorque_Nm).toBeLessThan(0); // lutar åt vänster
  });

  it('drivhjul dubbelmontage (RR, 5 500 kg, T = 1,83 m): dramatiskt lägre sidodrag, mer kvarvarande grepp och 0 rattdrag', () => {
    const load = 5500;
    const track = 1.83;
    const eff = computeBlowoutEffects('RR', load, track, true, 20);

    const dCrr = BLOWOUT_MODEL.flatTwinCrr - BLOWOUT_MODEL.normalCrr; // 0,085 − 0,0065 = 0,0785
    const expectedDrag = dCrr * load * g; // ≈ 4 234,02 N
    const expectedYaw = -expectedDrag * (track / 2); // ≈ −3 874,13 Nm

    expect(eff.isFront).toBe(false);
    expect(eff.dragForce_N).toBeCloseTo(expectedDrag, 2);
    expect(eff.yawTorque_Nm).toBeCloseTo(expectedYaw, 2);
    expect(eff.steeringPull_Nm).toBe(0);
    expect(eff.steerDeflection_rad).toBe(0);
    expect(eff.frontCorneringScale).toBe(1);
    expect(eff.frontGripScale).toBe(1);
    expect(eff.rearCorneringScale).toBeCloseTo(0.5 * (1 + BLOWOUT_MODEL.twinCorneringRemain), 9); // 0,84
    expect(eff.rearGripScale).toBeCloseTo(0.5 * (1 + BLOWOUT_MODEL.twinGripRemain), 9); // 0,87
    expect(eff.wheelDrop_m).toBeCloseTo(0.035, 6);
  });

  it('stillastående fordon (v = 0) har 0 drag och 0 girmoment men bibehåller statisk hjulsänkning och lutning', () => {
    const eff = computeBlowoutEffects('FR', 4200, 2.05, false, 0);
    expect(eff.dragForce_N).toBe(0);
    expect(eff.yawTorque_Nm).toBe(0);
    expect(eff.steeringPull_Nm).toBe(0);
    expect(eff.steerDeflection_rad).toBe(0);
    expect(eff.wheelDrop_m).toBeCloseTo(0.13, 6);
    expect(eff.rollTorque_Nm).toBeGreaterThan(0);
  });
});

describe('Däckpunktering – analytisk sammanställning (analyzeBlowout)', () => {
  it('jämför enkelhjul fram mot dubbelmontage bak och returnerar null om spårvidder saknas', () => {
    const res = analyzeBlowout(7600, 10800, 2.05, 1.83, 5.3, false, true);
    expect(res).not.toBeNull();
    expect(res!.front.twin).toBe(false);
    expect(res!.drive.twin).toBe(true);
    expect(res!.front.wheelLoad_kg).toBeCloseTo(3800, 6);
    expect(res!.drive.wheelLoad_kg).toBeCloseTo(5400, 6);
    // Trots lägre axellast fram ger enkelhjul fram kraftigt större sidodrag, hjulsänkning och motstyrningsbehov!
    expect(res!.front.yawMoment_kNm).toBeGreaterThan(res!.drive.yawMoment_kNm * 2);
    expect(res!.front.countersteer_deg).toBeGreaterThan(res!.drive.countersteer_deg * 5);
    expect(res!.front.wheelDrop_mm).toBeCloseTo(130, 5);
    expect(res!.drive.wheelDrop_mm).toBeCloseTo(35, 5);

    // Saknade spårvidder → null ("kan inte fastställas"), hitta aldrig på data!
    expect(analyzeBlowout(7600, 10800, null, 1.83, 5.3)).toBeNull();
    expect(analyzeBlowout(7600, 10800, 2.05, null, 5.3)).toBeNull();
    expect(analyzeBlowout(50, 10800, 2.05, 1.83, 5.3)).toBeNull();
  });
});

describe('Däckpunktering – 4-DOF realtidskörning (stepDrive)', () => {
  const P4: DriveCarParams = {
    mass_kg: 24000,
    power_kW: 345,
    driveLoad_kg: 10500,
    driveLoadPerAx: 420,
    frontLoad_kg: 7500,
    frontLoadPerAx: -650,
    rearNonDrivenLoad_kg: 6000,
    rearNonDrivenLoadPerAx: 230,
    wheelbase: 5.3,
    mu: 0.8,
    frontArea: 11.1,
    rolloverAy: null,
    wheelLiftAy: null,
    cargoAy: null,
    cargoAx: null,
    engineBrake_kW: 327,
    chassis: {
      a_m: 3.65,
      b_m: 1.65,
      izz_kgm2: 185000,
      ixx_kgm2: 42000,
      iyy_kgm2: 195000,
      rollArm_m: 0.95,
      cogHeight_m: 1.67,
      cogY_m: 0,
      rollStiffness_NmPerRad: 1_680_000,
      frontRollStiffnessShare: 0.23,
      rollDamping_NmsPerRad: 75_000,
      frontTrack_m: 2.05,
      rearTrack_m: 1.83,
      frontTwin: false,
      driveTwin: true,
      tagTwin: false,
      tagSteered: true,
      scrubArm_kgm: 0,
      engineBrakeCurve: [
        { rpm: 2100, kW: 327 },
        { rpm: 2300, kW: 357 },
      ],
    },
  };

  const I = (p: Partial<DriveInput> = {}): DriveInput => ({
    throttle: 0,
    brake: 0,
    steer: 0,
    reverse: false,
    escEnabled: false,
    ...p,
  });

  const sim = (blowout: DriveInput['blowout'], steer: number, brake = 0, duration_s = 1.6) => {
    let st: DriveState = { x: 0, z: 0, heading: 0, v: 20, steer: 0, gear: 12, rpm: 1350, tyreTemp_C: 45 };
    let out = stepDrive(st, I({ blowout, steer, brake }), P4, 0.01).out;
    for (let k = 0; k < Math.round(duration_s / 0.01); k++) {
      ({ state: st, out } = stepDrive(st, I({ blowout, steer, brake }), P4, 0.01));
    }
    return { st, out };
  };

  it('FR-punktering i 72 km/h utan motstyrning drar bilen åt höger, bromsar ned farten och värmer däcken snabbare', () => {
    const ok = sim('none', 0, 0, 1.8);
    const flat = sim('FR', 0, 0, 1.8);

    expect(Math.abs(ok.st.heading)).toBeLessThan(1e-6);
    expect(Math.abs(ok.st.z)).toBeLessThan(1e-6);

    // Höger frampunktering drar nosen åt höger (negativ heading → negativ z vid körning längs −X)
    expect(flat.st.heading).toBeLessThan(-0.12);
    expect(flat.st.z).toBeLessThan(-1.5);
    // Ökat rullmotstånd saktar ned lastbilen snabbare än helt däck
    expect(flat.st.v).toBeLessThan(ok.st.v - 0.5);
    // Högre glid-/hysteresenergi värmer däcken mer än normal rullning
    expect(flat.out.tyreTemp_C).toBeGreaterThan(ok.out.tyreTemp_C + 0.5);
    expect(flat.out.blowout).toBe('FR');
    expect(flat.out.blowoutYawTorque_Nm).toBeLessThan(-5000);
  });

  it('aktiv vänster motstyrning motverkar högerdraget, håller kursen rak och visar högerlutning mot det punkterade hjulet', () => {
    const noSteer = sim('FR', 0, 0, 1.8);
    const counter = sim('FR', 0.085, 0, 1.8);

    expect(Math.abs(counter.st.z)).toBeLessThan(Math.abs(noSteer.st.z) * 0.25);
    expect(Math.abs(counter.st.heading)).toBeLessThan(Math.abs(noSteer.st.heading) * 0.25);
    // När kursen hålls rak (utan högersvängens centrifugalkraft åt vänster) lutar chassit ned åt höger (+rollRad)
    expect(counter.out.rollRad).toBeGreaterThan(0.005);
  });

  it('panikbromsning under FR-punktering flyttar vikt framåt och förstärker det asymmetriska girmomentet (|M_z| ökar)', () => {
    const s0: DriveState = { x: 0, z: 0, heading: 0, v: 20, steer: 0, gear: 12, rpm: 1350 };
    const coast = stepDrive(s0, I({ blowout: 'FR', brake: 0 }), P4, 0.01).out;
    const hardBrake = stepDrive(s0, I({ blowout: 'FR', brake: 0.9 }), P4, 0.01).out;

    expect(hardBrake.dynFront_kg).not.toBeNull();
    expect(coast.dynFront_kg).not.toBeNull();
    expect(hardBrake.dynFront_kg!).toBeGreaterThan(coast.dynFront_kg! + 1000);
    expect(Math.abs(hardBrake.blowoutYawTorque_Nm)).toBeGreaterThan(Math.abs(coast.blowoutYawTorque_Nm) * 1.25);
  });

  it('drivhjulspunktering i dubbelmontage (RR) ger klart mindre kurs- och sidavvikelse än enkelhjul fram (FR)', () => {
    const fr = sim('FR', 0, 0, 1.8);
    const rr = sim('RR', 0, 0, 1.8);

    expect(Math.abs(rr.st.heading)).toBeLessThan(Math.abs(fr.st.heading) * 0.2);
    expect(Math.abs(rr.st.z)).toBeLessThan(Math.abs(fr.st.z) * 0.2);
    expect(Math.abs(rr.out.blowoutYawTorque_Nm)).toBeLessThan(Math.abs(fr.out.blowoutYawTorque_Nm) * 0.6);
  });
});
