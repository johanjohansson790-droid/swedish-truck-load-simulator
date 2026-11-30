/**
 * Handräknade enhetstester för v0.35.0 fysikpelare:
 *  - NASA TN D-2056 / Horne vattenplaning (lastberoende kontakttryck + mönsterdjup) & däcktermik (`tyres.ts`, `drive.ts`)
 *  - ISO 8608 vägprofiler, 2-DOF kvartsbil, Eisenmann/OECD DIVINE dynamiskt vägslitage & realtidsfjädring (`suspension.ts`)
 *  - Släpets 2-lednings tryckluftsbroms (DUOMATIC), UNECE R13 bilaga 10 kompatibilitet & släpbromsfading (`pneumatics.ts`, `trailer.ts`)
 */
import { describe, expect, it } from 'vitest';
import { analyze } from '../src/analysis';
import { stepDrive, type DriveCarParams, type DriveState } from '../src/physics/drive';
import { computeHandlingMetrics } from '../src/physics/inertia';
import {
  analyzeBrakeCompatibility,
  initTrailerPneumatics,
  stepTrailerPneumatics,
  TRAILER_PNEUMATIC_MODEL,
} from '../src/physics/pneumatics';
import {
  analyzeSuspension,
  bumpElevationAt,
  eisenmannWearFactor,
  initSuspensionState,
  isoRoadElevation,
  stepSuspension,
  SUSPENSION_MODEL,
} from '../src/physics/suspension';
import { initTrailerState, stepTrailer, TRAILER_PRESETS } from '../src/physics/trailer';
import {
  analyzeHydroplaning,
  computeHydroplaningSpeed,
  computeTyreDeflection,
  hydroplaningGripFactor,
  stepTyreTemperature,
  TYRE_COMPLIANCE_MODEL,
} from '../src/physics/tyres';
import { G } from '../src/physics/units';
import { CMO123 } from '../src/vehicles/profiles/CMO123';

function cmo4DofParams(mu = 0.5): DriveCarParams {
  const an = analyze(CMO123, [], { roadClass: 'BK1', lifted: [], samples: 0 });
  const h = computeHandlingMetrics(CMO123, [], an, []);
  const a1 = an.axles[0]!.load;
  const a2 = an.axles[1]!.load;
  const a3 = an.axles[2]!.load;
  return {
    mass_kg: an.gross.nominal,
    power_kW: CMO123.powertrain!.power_kW!,
    driveLoad_kg: a2,
    frontLoad_kg: a1,
    rearNonDrivenLoad_kg: a3,
    wheelbase: h.mass.wheelbase_m,
    mu,
    frontArea: 9.8,
    rolloverAy: null,
    wheelLiftAy: null,
    cargoAy: null,
    cargoAx: null,
    engineBrake_kW: 327,
    chassis: {
      a_m: h.mass.a_m,
      b_m: h.mass.b_m,
      izz_kgm2: h.mass.izz_kgm2,
      ixx_kgm2: h.mass.ixx_kgm2,
      iyy_kgm2: h.mass.iyy_kgm2,
      rollArm_m: h.mass.rollArm_m,
      cogHeight_m: h.mass.cog.z,
      cogY_m: h.mass.cog.y,
      rollStiffness_NmPerRad: h.rollStiffness_NmPerRad,
      frontRollStiffnessShare: h.frontRollStiffnessShare,
      rollDamping_NmsPerRad: h.rollDamping_NmsPerRad,
      frontTrack_m: 2.05,
      rearTrack_m: 1.83,
      frontTwin: false,
      driveTwin: true,
      tagTwin: false,
      tagSteered: true,
      scrubArm_kgm: 0,
    },
  };
}

describe('Vattenplaning (NASA TN D-2056 / Horne) & däcktermik', () => {
  it('handräkning av kritisk vattenplaningshastighet v_p = 6,34·√p_kPa med mönster- & vattendjupskorrektion', () => {
    // p = 400 kPa, d = 10 mm, h_w = 2 mm → v_bas = 6,34·20 = 126,8 km/h, k = 0,58 + 0,42 − 0 = 1,00
    const r1 = computeHydroplaningSpeed(400, 10, 2)!;
    expect(r1.baseSpeed_kmh).toBeCloseTo(126.8, 5);
    expect(r1.treadFactor).toBeCloseTo(1.0, 5);
    expect(r1.criticalSpeed_kmh).toBeCloseTo(126.8, 5);

    // Slitet 2 mm däck i 6 mm stående vatten vid p = 400 kPa:
    // k = 0,58 + 0,042·2 − 0,035·(6 − 2) = 0,58 + 0,084 − 0,14 = 0,524 → v_p = 126,8 · 0,524 = 66,4432 km/h
    const r2 = computeHydroplaningSpeed(400, 2, 6)!;
    expect(r2.treadFactor).toBeCloseTo(0.524, 5);
    expect(r2.criticalSpeed_kmh).toBeCloseTo(126.8 * 0.524, 4);

    // Saknat / ogiltigt kontakttryck → null ("kan inte fastställas")
    expect(computeHydroplaningSpeed(null, 10, 6)).toBeNull();
    expect(computeHydroplaningSpeed(0, 10, 6)).toBeNull();

    // Lätt belastad axel (1 500 kg/sida) har lägre kontakttryck och vattenplanar tidigare än tungt lastad axel (4 500 kg/sida)
    const pLight = computeTyreDeflection(1500, 0.5, false).meanPressure_kPa;
    const pHeavy = computeTyreDeflection(4500, 0.5, false).meanPressure_kPa;
    const sum = analyzeHydroplaning(
      [
        { id: 'A1', twin: false, lifted: false, meanPressure_kPa: pHeavy },
        { id: 'A3', twin: false, lifted: false, meanPressure_kPa: pLight },
      ],
      6,
    );
    expect(sum.firstAxleId).toBe('A3');
    expect(sum.lowestWorn_kmh!).toBeLessThan(sum.axles[0]!.criticalWorn_kmh!);
  });

  it('hydroplaningGripFactor kollapsar grepp och eftersprång över v_p på 6 mm vatten men är 1,0 på torr väg', () => {
    expect(hydroplaningGripFactor(25, 70, 0)).toEqual({ gripScale: 1, planingRatio: 0, hydroplaning: false, trailScale: 1 });
    const planing = hydroplaningGripFactor(80 / 3.6, 68, 6);
    expect(planing.hydroplaning).toBe(true);
    expect(planing.gripScale).toBeLessThan(0.25);
    expect(planing.trailScale).toBeLessThan(0.12);

    // I 4-DOF-simuleringen på 6 mm vatten med slitna 2 mm däck vid 80 km/h tappar bilen grepp och rattmotstånd (steeringFeel_Nm)
    const p = cmo4DofParams(0.5);
    const s0: DriveState = { x: 0, z: 0, heading: 0, v: 22.2, steer: 0.08, vy: 0, yawRate: 0.12, gear: 11, rpm: 1400, tyreTemp_C: 45 };
    const dryLike = stepDrive(s0, { throttle: 0, brake: 1, steer: 0.25, reverse: false, waterDepth_mm: 0, treadDepth_mm: 10 }, p, 0.05).out;
    const hydro = stepDrive(s0, { throttle: 0, brake: 1, steer: 0.25, reverse: false, waterDepth_mm: 6, treadDepth_mm: 2 }, p, 0.05).out;
    expect(hydro.hydroplaning).toBe(true);
    expect(Math.abs(hydro.ax)).toBeLessThan(Math.abs(dryLike.ax) * 0.45);
    expect(Math.abs(hydro.steeringFeel_Nm)).toBeLessThan(Math.abs(dryLike.steeringFeel_Nm) * 0.35);
  });

  it('däcktermik: sladd värmer däcket, 6 mm vatten kyler snabbare och extrem temperatur sänker greppfaktorn', () => {
    let tDry = 30;
    let tWet = 75;
    for (let i = 0; i < 120; i++) {
      tDry = stepTyreTemperature(tDry, 20, 22_000, 0.8, 0, 20, 0.5).temp_C;
      tWet = stepTyreTemperature(tWet, 20, 22_000, 0, 6, 12, 0.5).temp_C;
    }
    expect(tDry).toBeGreaterThan(55);
    expect(tWet).toBeLessThan(40);
    const opt = stepTyreTemperature(60, 0, 20_000, 0, 0, 20, 0);
    const cold = stepTyreTemperature(0, 0, 20_000, 0, 0, 0, 0);
    const hot = stepTyreTemperature(135, 0, 20_000, 0, 0, 20, 0);
    expect(opt.thermalGripFactor).toBeCloseTo(1.0, 5);
    expect(cold.thermalGripFactor).toBeLessThan(0.97);
    expect(hot.thermalGripFactor).toBeLessThan(0.9);
  });
});

describe('2-DOF vertikal fjädring, ISO 8608 vägprofiler & Eisenmann vägslitage', () => {
  it('handräkning av Eisenmann/OECD DIVINE vägslitagefaktor D_dyn = 1 + 6·DLC² + 3·DLC⁴ och kvartsbilsfrekvenser', () => {
    expect(eisenmannWearFactor(0)).toBeCloseTo(1.0, 8);
    // DLC = 0,15 → 1 + 6·0,0225 + 3·0,00050625 = 1,13651875
    expect(eisenmannWearFactor(0.15)).toBeCloseTo(1 + 6 * 0.0225 + 3 * 0.0225 * 0.0225, 8);

    // Framaxellast 7 760 kg → m_u = 760 kg, m_s = 7 000 kg; k_s = 520 kN/m, k_t = 2·980 kN/m = 1 960 kN/m
    const res = analyzeSuspension([{ id: 'A1', load_kg: 7760, lifted: false, steered: true, driven: false, twin: false }], 80);
    const a1 = res.axles[0]!;
    expect(a1.bodyFreq_Hz).toBeCloseTo(Math.sqrt(SUSPENSION_MODEL.springStiffness_NPerM.front / 7000) / (2 * Math.PI), 5);
    expect(a1.wheelHopFreq_Hz).toBeCloseTo(
      Math.sqrt((SUSPENSION_MODEL.springStiffness_NPerM.front + 2 * TYRE_COMPLIANCE_MODEL.singleVerticalStiffness_NPerM) / 760) /
        (2 * Math.PI),
      5,
    );
    // ISO 8608 klass B har 4× högre G_d än klass A → √4 = 2× högre DLC; klass C har 4× högre än B → 2× högre DLC
    expect(a1.dlcB / a1.dlcA).toBeCloseTo(2.0, 3);
    expect(a1.dlcC).toBeGreaterThan(a1.dlcB);
    expect(a1.wearFactorC).toBeCloseTo(eisenmannWearFactor(a1.dlcC), 6);
  });

  it('kontinuerlig halvsine-vägbula och realtids 2-DOF-fjädring ger större DLC & lägre grepp på vägklass C än klass A', () => {
    const bumps = [{ x0: -60, x1: -58, z0: 6, z1: 11, height_m: 0.12 }];
    expect(bumpElevationAt(-59, 8.5, bumps)).toBeCloseTo(0.12, 6); // mitt på bulan = full höjd
    expect(bumpElevationAt(-60, 8.5, bumps)).toBeCloseTo(0, 6);
    expect(bumpElevationAt(-57, 8.5, bumps)).toBe(0);

    const runClass = (cls: 'A' | 'C') => {
      let st = initSuspensionState();
      let minGrip = 1;
      let maxDlc = 0;
      const v = 22; // ~80 km/h
      for (let i = 0; i < 400; i++) {
        const x = -i * v * 0.005;
        const out = stepSuspension(
          st,
          {
            frontLeftRoad_m: isoRoadElevation(x, 1, cls),
            frontRightRoad_m: isoRoadElevation(x, -1, cls),
            driveLeftRoad_m: isoRoadElevation(x + 4.7, 1, cls),
            driveRightRoad_m: isoRoadElevation(x + 4.7, -1, cls),
            tagLeftRoad_m: isoRoadElevation(x + 6.05, 1, cls),
            tagRightRoad_m: isoRoadElevation(x + 6.05, -1, cls),
            frontLoad_kg: 7200,
            driveLoad_kg: 10500,
            tagLoad_kg: 6300,
            a_m: 3.1,
            b_m: 2.1,
            frontTrack_m: 2.05,
            rearTrack_m: 1.83,
            frontTwin: false,
            driveTwin: true,
            tagTwin: false,
          },
          0.005,
        );
        st = out.state;
        minGrip = Math.min(minGrip, out.frontGripScale, out.rearGripScale);
        maxDlc = Math.max(maxDlc, out.dynamicLoadCoeff);
      }
      return { minGrip, maxDlc };
    };
    const rA = runClass('A');
    const rC = runClass('C');
    expect(rC.maxDlc).toBeGreaterThan(rA.maxDlc * 3);
    expect(rC.minGrip).toBeLessThan(rA.minGrip);
  });
});

describe('Släpets 2-lednings pneumatik (DUOMATIC), UNECE R13 bilaga 10 & släpbromsfading', () => {
  it('handräkning av UNECE R13 bilaga 10 bromskompatibilitet: EBS sträcker dragstången medan fördröjd släpbroms skjuter på', () => {
    // 26 t bil + 18 t släp vid styrtryck p_m = 4,5 bar (norm = (4,5 − 0,5) / 6 = 2/3)
    const ebs = analyzeBrakeCompatibility(26_000, 18_000, 4.5, 'ebs')!;
    const expectedTruckZ = 0.55 * (4 / 6);
    const expectedTrZ = 0.58 * (4 / 6);
    const expectedCombZ = (26 * expectedTruckZ + 18 * expectedTrZ) / 44;
    const expectedTension = (18_000 * G * (expectedTrZ - expectedCombZ)) / 1000;
    expect(ebs.truckZ).toBeCloseTo(expectedTruckZ, 6);
    expect(ebs.trailerZ).toBeCloseTo(expectedTrZ, 6);
    expect(ebs.drawbarTension_kN).toBeCloseTo(expectedTension, 4);
    expect(ebs.drawbarTension_kN).toBeGreaterThan(0);
    expect(ebs.status).toBe('ok');

    const delayed = analyzeBrakeCompatibility(26_000, 18_000, 4.5, 'delayed')!;
    expect(delayed.drawbarTension_kN).toBeLessThan(-5);
    expect(delayed.status).toBe('push');

    expect(analyzeBrakeCompatibility(0, 18_000, 4.5, 'ebs')).toBeNull();
  });

  it('DUOMATIC svälltid (1 − e⁻¹), relänödventil vid brott på röda matningsledningen (< 4,5 bar), påskjutning & bromsfading på släpet', () => {
    const s0 = initTrailerPneumatics();
    const oneTauEbs = stepTrailerPneumatics(s0, 1, 10.5, 'ebs', TRAILER_PNEUMATIC_MODEL.ebsApplyTau_s);
    expect(oneTauEbs.state.chamberDemand).toBeCloseTo(1 - Math.exp(-1), 4);
    const oneTauDel = stepTrailerPneumatics(s0, 1, 10.5, 'delayed', TRAILER_PNEUMATIC_MODEL.ebsApplyTau_s);
    expect(oneTauDel.state.chamberDemand).toBeLessThan(oneTauEbs.state.chamberDemand * 0.65);

    // Tryckfall på röda ledningen (< 4,5 bar) → släpets relänödventil bromsar automatiskt även vid 0 fotbroms!
    let em = initTrailerPneumatics(9.5);
    let emOut = stepTrailerPneumatics(em, 0, 3.8, 'ebs', 0.25);
    for (let i = 0; i < 6; i++) {
      emOut = stepTrailerPneumatics(em, 0, 3.8, 'ebs', 0.25);
      em = emOut.state;
    }
    expect(emOut.emergencyBrakeActive).toBe(true);
    expect(emOut.effectiveBrake).toBeGreaterThan(0.5);

    // I stepTrailer ger fördröjd släpbroms större påskjutande dragstångskraft (couplingCompressive_kN) vid inbromsning än EBS
    const spec = TRAILER_PRESETS.box18;
    const ts0 = initTrailerState(0, 0, 0, 4.5);
    const trkIn = {
      x: 0,
      z: 0,
      heading: 0,
      v: 20,
      vy: 0,
      yawRate: 0,
      ax: -4.5,
      ay: 0,
      yawAcc: 0,
      hitchBehindCog_m: 4.5,
      brakeInput: 1.0,
      mu: 0.8,
      gradePct: 0,
      escEnabled: true,
      usePneumatics: true,
      supplyPressure_bar: 10.5,
    };
    const ebsStep = stepTrailer(ts0, { ...trkIn, brakeMode: 'ebs' }, spec, 0.15).out;
    const delStep = stepTrailer(ts0, { ...trkIn, brakeMode: 'delayed' }, spec, 0.15).out;
    expect(delStep.couplingCompressive_kN).toBeGreaterThan(ebsStep.couplingCompressive_kN + 12);

    // Långvarig färdbromsning i −8 % nedförsbacke överhettar släpets egna skivor över 320 °C → brakeFade < 1
    let hot = initTrailerState(0, 0, 0, 4.5);
    let hotOut = ebsStep;
    for (let i = 0; i < 400; i++) {
      const r = stepTrailer(hot, { ...trkIn, ax: 0, brakeInput: 0.65, gradePct: -8, brakeMode: 'ebs' }, spec, 0.1);
      hot = r.state;
      hotOut = r.out;
    }
    expect(hotOut.brakeTemp_C).toBeGreaterThan(340);
    expect(hotOut.brakeFade).toBeLessThan(1.0);

    // Släp med slitna 2 mm däck i 6 mm vattenbassäng vid 82 km/h vattenplanar
    const hydroTr = stepTrailer(
      ts0,
      { ...trkIn, v: 82 / 3.6, ax: 0, brakeInput: 0, mu: 0.5, waterDepth_mm: 6, treadDepth_mm: 2 },
      TRAILER_PRESETS.box12,
      0.05,
    ).out;
    expect(hydroTr.hydroplaning).toBe(true);
  });
});
