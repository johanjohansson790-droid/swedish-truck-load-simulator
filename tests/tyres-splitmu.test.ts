/**
 * Handräknade enhetstester för däckens radialfjädring, kontaktyta, pneumatiskt eftersprång (styrkänsla),
 * analytisk Split-μ-stabilitet, 4-DOF Split-μ-bromsning (EBS GMA/ESC vs av) samt mekanisk diffspärr (DLC).
 */
import { describe, expect, it } from 'vitest';
import { stepDrive, type DriveCarParams, type DriveState } from '../src/physics/drive';
import {
  analyzeSplitMu,
  computeSteeringFeelTorque,
  computeTyreDeflection,
  pacejkaLateralForce,
  roadMicroElevation,
} from '../src/physics/tyres';
import { G } from '../src/physics/units';

const TEST_TRUCK_4DOF: DriveCarParams = {
  mass_kg: 21_500,
  power_kW: 345,
  driveLoad_kg: 8_400,
  driveLoadPerAx: 420,
  frontLoad_kg: 7_800,
  frontLoadPerAx: -520,
  rearNonDrivenLoad_kg: 5_300,
  rearNonDrivenLoadPerAx: 100,
  wheelbase: 5.15,
  mu: 0.8,
  frontArea: 9.8,
  rolloverAy: 4.5,
  wheelLiftAy: 3.9,
  cargoAy: null,
  cargoAx: null,
  engineBrake_kW: 327,
  chassis: {
    a_m: 3.15,
    b_m: 2.0,
    izz_kgm2: 145_000,
    ixx_kgm2: 32_000,
    iyy_kgm2: 138_000,
    rollArm_m: 1.05,
    cogHeight_m: 1.78,
    cogY_m: 0,
    rollStiffness_NmPerRad: 1_150_000,
    frontRollStiffnessShare: 0.36,
    rollDamping_NmsPerRad: 95_000,
    frontTrack_m: 2.05,
    rearTrack_m: 1.83,
    frontTwin: false,
    driveTwin: true,
    tagTwin: false,
    tagSteered: false,
    scrubArm_kgm: 2_800,
  },
};

describe('Däckens radialfjädring, kordalängd för kontaktyta & styrkänsla (tyres.ts)', () => {
  it('stämmer mot handräkning: 4 500 kg enkelhjul (R = 0,4975 m) → δ_z = 45,03 mm, L_c = 413,7 mm', () => {
    // Handräkning:
    // F_z = 4 500 · 9,80665 = 44 129,925 N
    // δ_z = 44 129,925 / 980 000 = 0,0450305 m
    // L_c = 2 · √(2 · 0,4975 · 0,0450305 − 0,0450305²) = 2 · √(0,0448054 − 0,00202775) = 0,413655 m
    const single = computeTyreDeflection(4500, 0.4975, false);
    expect(single.deflection_m).toBeCloseTo(0.0450305, 6);
    expect(single.loadedRadius_m).toBeCloseTo(0.4975 - 0.0450305, 6);
    expect(single.contactLength_m).toBeCloseTo(0.413655, 5);
    expect(single.meanPressure_kPa).toBeCloseTo(44_129.925 / (0.413655 * 0.32) / 1000, 2);

    // Tvillinghjul på en sida med samma last (1 720 kN/m) fjädrar ned mindre än enkelhjul
    const twin = computeTyreDeflection(4500, 0.50625, true);
    expect(twin.deflection_m).toBeCloseTo((4500 * G) / 1_720_000, 6);
    expect(twin.deflection_m).toBeLessThan(single.deflection_m);

    // Upplyft hjul (0 kg) ger exakt 0 nedfjädring och obelastad radie
    const lifted = computeTyreDeflection(0, 0.4975, false);
    expect(lifted.deflection_m).toBe(0);
    expect(lifted.loadedRadius_m).toBeCloseTo(0.4975, 8);
    expect(lifted.squishRatio).toBe(0);
  });

  it('pneumatiskt eftersprång avtar vid hög slipvinkel så ratten tappar motstånd vid begynnande understyrning', () => {
    const grip = computeSteeringFeelTorque(18_000, 0.02, 0.09);
    const sliding = computeSteeringFeelTorque(18_000, 0.25, 0.09);
    expect(grip.pneumaticTrail_m).toBeGreaterThan(0.04);
    expect(sliding.pneumaticTrail_m).toBeLessThan(0.005);
    // Vid samma sidokraft ger begynnande framvagnsglidning påtagligt lägre rattmoment
    expect(Math.abs(sliding.handwheelTorque_Nm)).toBeLessThan(Math.abs(grip.handwheelTorque_Nm) * 0.4);
    // Motverkar styrutslaget: positiv F_y (vänsterkurva) ger negativt självcentrerande moment
    expect(grip.handwheelTorque_Nm).toBeLessThan(0);
  });

  it('analyzeSplitMu: handräknat girmoment M_z = 0,25·(μ_H − μ_L)·m·g·T, diffspärr > ASR > öppen diff och null vid okänd spårvidd', () => {
    // m = 20 000 kg, T = 2,0 m, μ = 0,8 / 0,1 → M_z = 0,25 · 0,7 · 20 000 · 9,80665 · 2,0 = 68 646,55 Nm = 68,647 kNm
    const s = analyzeSplitMu(20_000, 7_500, 8_000, 2.0, 5.0, 0.8, 0.1)!;
    expect(s).not.toBeNull();
    expect(s.brakingYawMoment_kNm).toBeCloseTo(68.64655, 4);
    expect(s.startGradeDiffLock_pct).toBeGreaterThan(s.startGradeAsr_pct);
    expect(s.startGradeAsr_pct).toBeGreaterThan(s.startGradeOpenDiff_pct);

    // Okänd spårvidd → null ("kan inte fastställas")
    expect(analyzeSplitMu(20_000, 7_500, 8_000, null, 5.0, 0.8, 0.1)).toBeNull();

    // Deterministisk ISO 8608 vägprofil hålls inom ±5 mm
    expect(Math.abs(roadMicroElevation(-42.3, 18.7))).toBeLessThan(0.005);
  });

  it('P2 orakel: pacejkaLateralForce bevarar exakt linjär kurvstyvhet C_α, når grepptopp fyMax och tappar kontrollerat i sladd', () => {
    const ca = 450_000;
    const fyDry = 50_000;
    const fyIce = 6_250;

    // 1. Exakt linjär lutning dFy/dα|_{0} = C_α (±0,5 %)
    expect(pacejkaLateralForce(0.002, ca, fyDry, 0.8) / 0.002).toBeGreaterThan(ca * 0.995);
    expect(pacejkaLateralForce(0.002, ca, fyDry, 0.8) / 0.002).toBeLessThan(ca * 1.005);
    expect(pacejkaLateralForce(0.002, ca, fyIce, 0.1) / 0.002).toBeGreaterThan(ca * 0.99);

    // 2. Udda funktion och noll vid fyMax <= 0
    expect(pacejkaLateralForce(-0.12, ca, fyDry, 0.8)).toBeCloseTo(-pacejkaLateralForce(0.12, ca, fyDry, 0.8), 6);
    expect(pacejkaLateralForce(0.1, ca, 0, 0.8)).toBe(0);

    // 3. Tydlig grepptopp ≈ fyMax och balanserat post-peak-tapp i utbruten sladd
    let peakDry = 0;
    let peakIce = 0;
    for (let a = 0.005; a <= 0.55; a += 0.005) {
      peakDry = Math.max(peakDry, pacejkaLateralForce(a, ca, fyDry, 0.8));
      peakIce = Math.max(peakIce, pacejkaLateralForce(a, ca, fyIce, 0.1));
    }
    expect(peakDry).toBeGreaterThan(fyDry * 0.99);
    expect(peakDry).toBeLessThanOrEqual(fyDry * 1.001);
    expect(peakIce).toBeGreaterThan(fyIce * 0.99);

    const slideDry = pacejkaLateralForce(1.0, ca, fyDry, 0.8);
    expect(slideDry).toBeLessThan(fyDry * 0.98);
    expect(slideDry).toBeGreaterThan(fyDry * 0.88);

    const fyWet = fyDry * 0.625;
    const slideWet = pacejkaLateralForce(0.55, ca, fyWet, 0.5);
    expect(slideWet).toBeLessThan(fyWet * 0.98);
    expect(slideWet).toBeGreaterThan(fyWet * 0.86);

    const slideIce = pacejkaLateralForce(0.35, ca, fyIce, 0.1);
    expect(slideIce).toBeLessThan(fyIce * 0.87);
    expect(slideIce).toBeGreaterThan(fyIce * 0.78);

    // 4. Kombinerad slip (RSP-/ABS-bromsning): normalisering mot pureCap hindrar falsk sladdkollaps vid liten slipvinkel
    const brakedSmall = pacejkaLateralForce(0.06, ca, fyDry * 0.25, 0.8, fyDry);
    expect(brakedSmall).toBeGreaterThan(0);
    expect(brakedSmall).toBeLessThan(fyDry * 0.25);
  });
});

describe('4-DOF Split-μ-bromsning & mekanisk differentialspärr (drive.ts)', () => {
  it('Split-μ nödbroms (vänster asfalt 0,8 / höger blankis 0,1): vrider nosen åt vänster mot högfriktionssidan; EBS GMA + ESC dämpar girningen kraftigt', () => {
    const runSplitBrake = (escEnabled: boolean) => {
      let st: DriveState = { x: 0, z: 36, heading: 0, v: 16.0, steer: 0, gear: 8 };
      let absTriggered = false;
      for (let i = 0; i < 300; i++) {
        const res = stepDrive(
          st,
          { throttle: 0, brake: 1, steer: 0, reverse: false, escEnabled, muLeft: 0.8, muRight: 0.1 },
          TEST_TRUCK_4DOF,
          0.01,
        );
        st = res.state;
        if (res.out.absActive) absTriggered = true;
        if (st.v <= 0.1) break;
      }
      return { st, absTriggered };
    };

    const raw = runSplitBrake(false);
    const esc = runSplitBrake(true);

    expect(raw.absTriggered).toBe(true);
    // Vänster hjul bromsar mycket hårdare än höger på is → positiv kursändring (vrider åt vänster, +heading)!
    expect(raw.st.heading).toBeGreaterThan(0.18);
    // Med EBS GMA + ESC aktivt hålls kursavvikelsen dramatiskt mindre
    expect(Math.abs(esc.st.heading)).toBeLessThan(raw.st.heading * 0.45);
  });

  it('Split-μ start i 6 % uppförsbacke (μ 0,8 / 0,1): öppen differential rullar inte upp, men mekanisk diffspärr accelererar och kopplas ur > 30 km/h', () => {
    // I 6 % motlut krävs ~6,7 % dragkraft av bruttovikten (21 500 kg → ~14,1 kN).
    // Öppen diff utan ASR ger högst 2 · 0,1 · (8 400 / 2) · g ≈ 8,2 kN < 14,1 kN → bilen kommer inte upp!
    // Låst mekanisk diffspärr ger (0,8 + 0,1) · (8 400 / 2) · g ≈ 37,1 kN > 14,1 kN → startar starkt!
    let openSt: DriveState = { x: 0, z: 36, heading: 0, v: 0, steer: 0, gear: 1 };
    let lockSt: DriveState = { x: 0, z: 36, heading: 0, v: 0, steer: 0, gear: 1 };
    for (let i = 0; i < 200; i++) {
      openSt = stepDrive(
        openSt,
        { throttle: 1, brake: 0, steer: 0, reverse: false, escEnabled: false, gradePct: 6, muLeft: 0.8, muRight: 0.1, diffLock: false },
        TEST_TRUCK_4DOF,
        0.01,
      ).state;
      lockSt = stepDrive(
        lockSt,
        { throttle: 1, brake: 0, steer: 0, reverse: false, escEnabled: false, gradePct: 6, muLeft: 0.8, muRight: 0.1, diffLock: true },
        TEST_TRUCK_4DOF,
        0.01,
      ).state;
    }
    expect(openSt.v).toBeLessThanOrEqual(0);
    expect(lockSt.v).toBeGreaterThan(1.5);

    // Över 30 km/h (8,33 m/s) kopplas diffspärren automatiskt ur för att skydda bakaxeln
    const fast = stepDrive(
      { x: 0, z: 0, heading: 0, v: 12.0, steer: 0, gear: 7 },
      { throttle: 0.5, brake: 0, steer: 0, reverse: false, diffLock: true },
      TEST_TRUCK_4DOF,
      0.01,
    );
    expect(fast.out.diffLockActive).toBe(false);
  });
});
